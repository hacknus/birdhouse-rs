// The railway network of the city pack (OSM railway=rail ways, tunnels already dropped) as a graph of track edges, and long
// continuous "lines" through it for the trains: from a track end (a buffer stop or the edge of the map) along the straightest
// continuation at every switch. Pure data, no three.js (tests run it in node).

const KEY = ( x, z ) => `${Math.round( x * 20 )},${Math.round( z * 20 )}`;

/**
 * @param rails city.osm.rails ([{k, pts: [x, z, ...], bridge}])
 * @param half  half the side of the map (m); track ends within EDGE of it count as open (the line runs on off the map)
 */
export function buildTrackGraph( rails, half, { kinds = [ 'rail' ], edge = 40 } = {} ) {

	const ways = rails.filter( r => kinds.includes( r.k ) && r.pts.length >= 4 );
	// vertices shared by ways (junctions) or ending a way are graph nodes
	const count = new Map();
	for ( const w of ways ) {

		const n = w.pts.length / 2;
		for ( let i = 0; i < n; i ++ ) {

			const k = KEY( w.pts[ i * 2 ], w.pts[ i * 2 + 1 ] );
			count.set( k, ( count.get( k ) || 0 ) + ( i === 0 || i === n - 1 ? 2 : 1 ) );

		}

	}
	const nodes = new Map(); // key -> {x, z, edges: [{e, end: 0|1}]}
	const node = ( x, z ) => {

		const k = KEY( x, z );
		let nd = nodes.get( k );
		if ( ! nd ) { nd = { x, z, edges: [], key: k }; nodes.set( k, nd ); }
		return nd;

	};
	const edges = [];
	for ( const w of ways ) {

		const n = w.pts.length / 2;
		let cur = [ w.pts[ 0 ], w.pts[ 1 ] ];
		for ( let i = 1; i < n; i ++ ) {

			const x = w.pts[ i * 2 ], z = w.pts[ i * 2 + 1 ];
			cur.push( x, z );
			if ( i === n - 1 || count.get( KEY( x, z ) ) >= 2 ) {

				const a = node( cur[ 0 ], cur[ 1 ] ), b = node( x, z );
				if ( cur.length >= 4 && a !== b ) {

					const e = { pts: cur, bridge: w.bridge || 0, a, b, len: 0 };
					for ( let j = 2; j < cur.length; j += 2 ) e.len += Math.hypot( cur[ j ] - cur[ j - 2 ], cur[ j + 1 ] - cur[ j - 1 ] );
					edges.push( e );
					a.edges.push( { e, end: 0 } );
					b.edges.push( { e, end: 1 } );

				}
				cur = [ x, z ];

			}

		}

	}
	const open = nd => Math.abs( nd.x ) > half - edge || Math.abs( nd.z ) > half - edge;
	return { nodes, edges, open };

}

/** unit direction of an edge leaving its end `end` (0: from a, 1: from b), measured over the first few metres */
function leave( e, end ) {

	const p = e.pts, n = p.length / 2;
	let i0 = end === 0 ? 0 : n - 1;
	const step = end === 0 ? 1 : - 1;
	const x0 = p[ i0 * 2 ], z0 = p[ i0 * 2 + 1 ];
	let i = i0 + step, dx = 0, dz = 0;
	while ( i >= 0 && i < n ) {

		dx = p[ i * 2 ] - x0; dz = p[ i * 2 + 1 ] - z0;
		if ( dx * dx + dz * dz > 36 ) break;
		i += step;

	}
	const l = Math.hypot( dx, dz ) || 1;
	return [ dx / l, dz / l ];

}

/**
 * Walk from edge e (entered at its end `from`) along the straightest continuation (turn under maxTurn rad at a switch) until a
 * track end or a loop. Returns [{e, rev}] in travel order.
 */
function walk( e, from, maxTurn, used, rnd ) {

	const out = [];
	const seen = new Set();
	let cur = e, rev = from === 1;
	for ( let guard = 0; guard < 4000; guard ++ ) {

		out.push( { e: cur, rev } );
		seen.add( cur );
		const endNode = rev ? cur.a : cur.b;
		const inDir = leave( cur, rev ? 0 : 1 ); // pointing back along the edge from its exit end
		let best = null, bestTurn = maxTurn;
		const cands = [];
		for ( const { e: c, end } of endNode.edges ) {

			if ( c === cur || seen.has( c ) ) continue;
			const d = leave( c, end );
			// straight on: the new edge leaves opposite to where the old one came from
			const turn = Math.acos( Math.max( - 1, Math.min( 1, - ( d[ 0 ] * inDir[ 0 ] + d[ 1 ] * inDir[ 1 ] ) ) ) );
			if ( turn < maxTurn ) cands.push( { c, end, turn } );

		}
		if ( ! cands.length ) break;
		// mostly the straightest, sometimes a diverging route (so the trains spread over the station tracks)
		cands.sort( ( p, q ) => p.turn - q.turn );
		best = cands.length > 1 && rnd && rnd() < 0.35 ? cands[ 1 ] : cands[ 0 ];
		void bestTurn;
		cur = best.c;
		rev = best.end === 1;
		if ( used ) used.add( cur );

	}
	return out;

}

/** flatten a walk into one polyline [x, z, ...] with per-vertex bridge flags */
function flatten( segs ) {

	const pts = [], bridge = [];
	for ( const { e, rev } of segs ) {

		const n = e.pts.length / 2;
		for ( let k = 0; k < n; k ++ ) {

			const i = rev ? n - 1 - k : k;
			if ( pts.length && k === 0 ) continue; // shared node
			pts.push( e.pts[ i * 2 ], e.pts[ i * 2 + 1 ] );
			bridge.push( e.bridge );

		}

	}
	return { pts, bridge };

}

/**
 * Long lines for the trains: walks from every open track end (where the main lines leave the map) and from buffer stops, both
 * ways, deduplicated; the longest first.
 */
export function buildLines( graph, { maxTurn = 0.42, minLen = 350, count = 24, seed = 7 } = {} ) {

	let s = seed;
	const rnd = () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647;
	const starts = [];
	for ( const nd of graph.nodes.values() ) if ( nd.edges.length === 1 ) starts.push( nd );
	const lines = [];
	const sig = new Set();
	for ( let pass = 0; pass < 3; pass ++ ) for ( const nd of starts ) {

		const { e, end } = nd.edges[ 0 ];
		const segs = walk( e, end, maxTurn, null, pass ? rnd : null );
		let len = 0;
		for ( const g of segs ) len += g.e.len;
		if ( len < minLen ) continue;
		const last = segs[ segs.length - 1 ];
		const endNode = last.rev ? last.e.a : last.e.b;
		// the same pair of ends over the same edges is one line
		const key = segs.map( g => graph.edges.indexOf( g.e ) ).sort( ( a, b ) => a - b ).join( ',' );
		if ( sig.has( key ) ) continue;
		sig.add( key );
		const { pts, bridge } = flatten( segs );
		lines.push( { pts, bridge, len, openStart: graph.open( nd ), openEnd: graph.open( endNode ), edges: segs.map( g => g.e ) } );

	}
	lines.sort( ( a, b ) => b.len - a.len );
	// prefer lines that share little with the ones already taken
	const taken = [], usedEdges = new Map();
	for ( const l of lines ) {

		let shared = 0;
		for ( const e of l.edges ) if ( usedEdges.has( e ) ) shared += e.len;
		if ( shared > 0.8 * l.len ) continue;
		taken.push( l );
		for ( const e of l.edges ) usedEdges.set( e, 1 );
		if ( taken.length >= count ) break;

	}
	return taken;

}
