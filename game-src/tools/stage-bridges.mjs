// Stage 6: bridges. A bridge is a piece of road / rail graph that is lifted off the ground:
//   classify   OSM ways tagged bridge=* are checked against the LiDAR surface model: real structures stay bridges,
//              culverts and walls become ordinary ground roads, tiny elevated bits are dropped;
//   profile    the deck is a smooth vertical curve pinned to the height of the street at both ends (so it always connects
//              to the road), following the LiDAR deck height (lower envelope, spikes removed) in between.
import { R, log } from './common.mjs';
import { DSM_STEP } from './stage-dsm.mjs';

const dsmAt = ( grid, x, z ) => {

	const fx = ( x + R ) / DSM_STEP, fz = ( z + R ) / DSM_STEP;
	const i = Math.round( fx ), j = Math.round( fz );
	if ( i < 0 || j < 0 || i >= grid.n || j >= grid.n ) return NaN;
	return grid.dsm[ j * grid.n + i ];

};

function stationsOf( pts, step ) {

	const out = [];
	let s = 0;
	for ( let i = 0; i + 3 < pts.length; i += 2 ) {

		const ax = pts[ i ], az = pts[ i + 1 ], bx = pts[ i + 2 ], bz = pts[ i + 3 ];
		const len = Math.hypot( bx - ax, bz - az );
		const m = Math.max( 1, Math.ceil( len / step ) );
		for ( let q = 0; q < m; q ++ ) out.push( { x: ax + ( bx - ax ) * q / m, z: az + ( bz - az ) * q / m, s: s + len * q / m } );
		s += len;

	}
	out.push( { x: pts[ pts.length - 2 ], z: pts[ pts.length - 1 ], s } );
	for ( let i = 0; i < out.length; i ++ ) {

		const a = out[ Math.max( 0, i - 1 ) ], b = out[ Math.min( out.length - 1, i + 1 ) ];
		const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot( dx, dz ) || 1;
		out[ i ].tx = dx / l; out[ i ].tz = dz / l;

	}
	return out;

}

const percentile = ( arr, p ) => {

	const v = arr.filter( Number.isFinite ).sort( ( a, b ) => a - b );
	return v.length ? v[ Math.min( v.length - 1, Math.floor( v.length * p ) ) ] : NaN;

};

function medianFilter( a, r ) {

	return a.map( ( _, i ) => {

		const w = [];
		for ( let d = - r; d <= r; d ++ ) if ( Number.isFinite( a[ i + d ] ) ) w.push( a[ i + d ] );
		w.sort( ( x, y ) => x - y );
		return w.length ? w[ w.length >> 1 ] : NaN;

	} );

}

/** Marks every bridge-tagged way as decision = 'bridge' | 'ground' | 'drop'; ground ways lose their bridge flag. */
export function classifyBridges( osm, grid, surfAt ) {

	const stat = { bridge: 0, ground: 0, drop: 0 };
	for ( const list of [ osm.roads, osm.rails ] ) {

		for ( const w of list ) {

			if ( ! w.bridge ) continue;
			const rail = list === osm.rails;
			const width = rail ? 5 : w.w;
			const st = stationsOf( w.pts, 2.5 );
			const len = st[ st.length - 1 ].s;
			const mid = st[ st.length >> 1 ];
			if ( Math.abs( mid.x ) > R - 6 || Math.abs( mid.z ) > R - 6 ) { w.decision = 'drop'; stat.drop ++; continue; }
			const hw = Math.max( 0.8, width / 2 - 0.3 );
			const deck = st.map( p => {

				const vals = [];
				for ( let q = - 2; q <= 2; q ++ ) vals.push( dsmAt( grid, p.x - p.tz * hw * 0.6 * q / 2, p.z + p.tx * hw * 0.6 * q / 2 ) );
				return percentile( vals, 0.3 );

			} );
			const clean = medianFilter( deck, 4 );
			const clear = clean.map( ( d, i ) => d - surfAt( st[ i ].x, st[ i ].z ) );
			const valid = clear.filter( Number.isFinite );
			const maxClear = valid.length ? Math.max( ...valid ) : 0;
			const meanClear = valid.length ? valid.reduce( ( a, b ) => a + b, 0 ) / valid.length : 0;
			w.series = { st, deck: clean, maxClear, meanClear, len };
			if ( len < 8 ) w.decision = maxClear > 2 ? 'drop' : 'ground';
			else if ( maxClear < 1.8 || valid.length < st.length * 0.4 ) w.decision = 'ground';
			else w.decision = 'bridge';
			stat[ w.decision ] ++;
			if ( w.decision !== 'bridge' ) w.bridge = 0;

		}
		const kept = list.filter( w => w.decision !== 'drop' );
		list.length = 0; list.push( ...kept );

	}
	log( `bridges classified: ${stat.bridge} bridges, ${stat.ground} ways turned into ground roads, ${stat.drop} dropped` );

}

function smoothResidual( r, sigma ) {

	const n = r.length, out = new Array( n ).fill( 0 );
	const rad = Math.ceil( sigma * 3 );
	for ( let i = 0; i < n; i ++ ) {

		let s = 0, wsum = 0;
		for ( let d = - rad; d <= rad; d ++ ) {

			const j = Math.min( n - 1, Math.max( 0, i + d ) ), w = Math.exp( - d * d / ( 2 * sigma * sigma ) );
			s += r[ j ] * w; wsum += w;

		}
		out[ i ] = s / wsum;

	}
	return out;

}

/** Deck centre lines for the ways classified as bridges; `streetY(x,z)` gives the road height where a deck meets the street. */
export function buildDecks( osm, streetY, surfAt ) {

	const ways = [ ...osm.roads.filter( r => r.decision === 'bridge' ).map( r => ( { ...r, kind: 'road' } ) ), ...osm.rails.filter( r => r.decision === 'bridge' ).map( r => ( { ...r, kind: r.k === 'tram' ? 'tram' : 'rail', w: 5 } ) ) ];
	const rank = r => ( r.kind === 'tram' ? 8 : r.kind === 'road' ? ( { motorway: 0, trunk: 0, primary: 0, secondary: 1, tertiary: 1, residential: 2, unclassified: 2, living_street: 2, service: 3, pedestrian: 3, cycleway: 4, footway: 5, path: 5, steps: 6 }[ r.k ] ?? 3 ) : 0 );
	ways.sort( ( a, b ) => rank( a ) - rank( b ) || b.series.len - a.series.len );
	const key = ( x, z ) => Math.round( x ) + ',' + Math.round( z );
	// decks that share an end point continue into each other (a viaduct made of several OSM ways)
	const endCount = new Map();
	for ( const w of ways ) {

		const st = w.series.st;
		for ( const e of [ st[ 0 ], st[ st.length - 1 ] ] ) endCount.set( key( e.x, e.z ), ( endCount.get( key( e.x, e.z ) ) || 0 ) + 1 );

	}
	const dist2seg = ( px, pz, ax, az, bx, bz ) => {

		const dx = bx - ax, dz = bz - az;
		const t = Math.max( 0, Math.min( 1, ( ( px - ax ) * dx + ( pz - az ) * dz ) / ( dx * dx + dz * dz || 1 ) ) );
		return Math.hypot( px - ax - t * dx, pz - az - t * dz );

	};
	const distToLine = ( p, st ) => {

		let best = Infinity;
		for ( let i = 0; i + 1 < st.length; i ++ ) best = Math.min( best, dist2seg( p.x, p.z, st[ i ].x, st[ i ].z, st[ i + 1 ].x, st[ i + 1 ].z ) );
		return best;

	};
	const out = [];
	const covering = []; // wide decks, to skip narrow ways running along them
	for ( const w of ways ) {

		if ( w.k === 'steps' ) continue;
		const { st, deck, len } = w.series;
		const n = st.length;
		const ds = len / Math.max( 1, n - 1 );
		// ---- member of a parallel group (the four tracks of a viaduct share one structure)
		let axisIdx = - 1, follow = null;
		if ( w.kind === 'tram' ) {

			// tram rails that lie inside a road deck are just rails on that road
			let covered = 0, host = null;
			for ( const p of st ) { const c = covering.find( c => distToLine( p, c.st ) < c.w / 2 + 2 ); if ( c ) { covered ++; host = host || c; } }
			if ( covered / n > 0.6 ) follow = host;

		}
		if ( follow ) {

			out.push( { k: w.k, kind: w.kind, w: w.w, name: '', maxGrade: 0, ys: st.map( () => 0 ), st, joined: [ true, true ], clearance: 0, tracksOnly: true, follow: follow.rec } );
			continue;

		}
		if ( w.kind !== 'road' ) {

			for ( let a = 0; a < out.length && axisIdx < 0; a ++ ) {

				const A = out[ a ];
				if ( A.kind !== w.kind || A.member !== undefined ) continue;
				let near = 0;
				for ( const p of st ) if ( distToLine( p, A.st ) < 18 ) near ++;
				const ta = A.st[ A.st.length >> 1 ], tb = st[ n >> 1 ];
				if ( near / n > 0.7 && Math.abs( ta.tx * tb.tx + ta.tz * tb.tz ) > 0.85 ) axisIdx = a;

			}

		} else {

			let covered = 0;
			for ( const p of st ) if ( covering.some( c => distToLine( p, c.st ) < c.w / 2 + 3 ) ) covered ++;
			if ( covered / n > 0.6 ) continue;

		}
		// ---- profile: the measured deck (lower envelope of the LiDAR surface, spikes removed) is the truth; the ends are pinned to the street
		let d = deck.slice();
		const valid = d.map( Number.isFinite );
		if ( ! valid.some( Boolean ) ) d = st.map( ( p, i ) => streetY( st[ 0 ].x, st[ 0 ].z ) + ( streetY( st[ n - 1 ].x, st[ n - 1 ].z ) - streetY( st[ 0 ].x, st[ 0 ].z ) ) * ( len ? p.s / len : 0 ) );
		for ( let i = 0; i < n; i ++ ) if ( ! Number.isFinite( d[ i ] ) ) {

			let a = i - 1, b = i + 1;
			while ( a >= 0 && ! Number.isFinite( d[ a ] ) ) a --;
			while ( b < n && ! Number.isFinite( d[ b ] ) ) b ++;
			d[ i ] = a >= 0 && b < n ? d[ a ] + ( d[ b ] - d[ a ] ) * ( i - a ) / ( b - a ) : a >= 0 ? d[ a ] : d[ b ];

		}
		const sigma = ( w.kind === 'road' ? 5 : 12 ) / Math.max( 0.5, ds );
		let ys = gaussian( d, sigma );
		const joined = [ endCount.get( key( st[ 0 ].x, st[ 0 ].z ) ) > 1, endCount.get( key( st[ n - 1 ].x, st[ n - 1 ].z ) ) > 1 ];
		for ( const [ e, idx, dir ] of [ [ 0, 0, 1 ], [ 1, n - 1, - 1 ] ] ) {

			if ( joined[ e ] ) continue; // continues into another deck at the same height
			const pin = streetY( st[ idx ].x, st[ idx ].z );
			const taper = ( w.kind === 'road' ? 18 : 30 );
			for ( let i = 0; i < n; i ++ ) {

				const dd = ( i - idx ) * dir * ds;
				if ( dd < 0 || dd > taper ) continue;
				const t = dd / taper, f = t * t * ( 3 - 2 * t );
				ys[ i ] = pin + ( ys[ i ] - pin ) * f;

			}

		}
		ys = limitGrade( ys, ds, w.kind === 'road' ? 0.1 : 0.03 );
		// never below the ground (except where the deck meets the street)
		for ( let i = 0; i < n; i ++ ) {

			const toEnd = Math.min( i, n - 1 - i ) * ds;
			if ( toEnd > 6 ) ys[ i ] = Math.max( ys[ i ], surfAt( st[ i ].x, st[ i ].z ) + 0.3 );

		}
		let maxGrade = 0;
		for ( let i = 1; i < n; i ++ ) maxGrade = Math.max( maxGrade, Math.abs( ys[ i ] - ys[ i - 1 ] ) / Math.max( 0.5, st[ i ].s - st[ i - 1 ].s ) );
		const clearance = Math.max( ...st.map( ( p, i ) => ys[ i ] - surfAt( p.x, p.z ) ) );
		const rec = { k: w.k, kind: w.kind, w: w.w, name: w.name || '', maxGrade: Math.round( maxGrade * 1000 ) / 1000, ys, st, joined, clearance: Math.round( clearance * 10 ) / 10 };
		if ( axisIdx >= 0 ) rec.member = axisIdx; else if ( w.kind === 'road' ) covering.push( { st, w: w.w, rec } );
		out.push( rec );

	}
	// ---- continuity: decks that meet end to end get the same height there
	const ends = new Map();
	out.forEach( ( r, ri ) => r.tracksOnly || [ 0, 1 ].forEach( e => {

		const p = r.st[ e ? r.st.length - 1 : 0 ];
		const kk = key( p.x, p.z );
		if ( ! ends.has( kk ) ) ends.set( kk, [] );
		ends.get( kk ).push( { r, e } );

	} ) );
	for ( const list of ends.values() ) {

		if ( list.length < 2 ) continue;
		const ys = list.map( ( { r, e } ) => r.ys[ e ? r.ys.length - 1 : 0 ] );
		const mean = ys.reduce( ( a, b ) => a + b, 0 ) / ys.length;
		list.forEach( ( { r, e }, i ) => {

			const delta = mean - ys[ i ];
			const n = r.ys.length, ds = r.st[ n - 1 ].s / Math.max( 1, n - 1 ), span = r.kind === 'road' ? 20 : 40;
			for ( let q = 0; q < n; q ++ ) {

				const dd = ( e ? n - 1 - q : q ) * ds;
				if ( dd > span ) continue;
				const t = 1 - dd / span;
				r.ys[ q ] += delta * t * t * ( 3 - 2 * t );

			}

		} );

	}
	// tram rails on a road follow that road's deck exactly
	for ( const r of out ) {

		if ( ! r.tracksOnly ) continue;
		const h = r.follow;
		r.ys = r.st.map( p => {

			let best = 0, bd = Infinity;
			h.st.forEach( ( q, j ) => { const dd = Math.hypot( q.x - p.x, q.z - p.z ); if ( dd < bd ) { bd = dd; best = j; } } );
			return h.ys[ best ];

		} );

	}
	// ---- lateral extent of a parallel group, measured on its axis deck
	const res = out.map( r => ( {
		k: r.k, kind: r.kind, w: r.w, name: r.name, maxGrade: r.maxGrade, clearance: r.clearance, joined: r.joined, tracksOnly: r.tracksOnly ? 1 : undefined,
		pts: r.st.map( ( p, i ) => [ Math.round( p.x * 10 ) / 10, Math.round( r.ys[ i ] * 100 ) / 100, Math.round( p.z * 10 ) / 10 ] ),
	} ) );
	out.forEach( ( r, ri ) => {

		if ( r.member !== undefined ) {

			res[ ri ].member = r.member;
			return;

		}
		if ( r.tracksOnly ) return;
		const members = out.filter( m => m.member === ri );
		if ( ! members.length ) return;
		const half = r.w / 2 + 0.2;
		const ext = r.st.map( p => {

			let lo = - half, hi = half;
			for ( const m of members ) {

				let best = null, bd = 30;
				for ( const q of m.st ) {

					const dd = Math.hypot( q.x - p.x, q.z - p.z );
					if ( dd < bd ) { bd = dd; best = q; }

				}
				if ( ! best ) continue;
				// left normal of the axis tangent is ( -tz, tx )
				const lat = ( best.x - p.x ) * - p.tz + ( best.z - p.z ) * p.tx;
				lo = Math.min( lo, lat - half ); hi = Math.max( hi, lat + half );

			}
			return [ lo, hi ];

		} );
		for ( let pass = 0; pass < 3; pass ++ ) for ( let i = 0; i < ext.length; i ++ ) {

			const a = ext[ Math.max( 0, i - 2 ) ], c = ext[ Math.min( ext.length - 1, i + 2 ) ];
			ext[ i ] = [ Math.min( ext[ i ][ 0 ], ( a[ 0 ] + c[ 0 ] ) / 2 ), Math.max( ext[ i ][ 1 ], ( a[ 1 ] + c[ 1 ] ) / 2 ) ];

		}
		res[ ri ].ext = ext.map( e => [ Math.round( e[ 0 ] * 10 ) / 10, Math.round( e[ 1 ] * 10 ) / 10 ] );

	} );
	log( `bridge decks: ${res.length} (${res.filter( r => r.member !== undefined ).length} of them tracks of a parallel group) (` + res.map( b => b.name || b.k ).filter( ( v, i, a ) => a.indexOf( v ) === i ).slice( 0, 14 ).join( ', ' ) + ')' );
	return res;

}

function gaussian( a, sigma ) {

	const n = a.length, rad = Math.max( 1, Math.ceil( sigma * 3 ) ), out = new Array( n );
	for ( let i = 0; i < n; i ++ ) {

		let s = 0, wsum = 0;
		for ( let d = - rad; d <= rad; d ++ ) {

			// edge-extend, so the ends keep their measured height
			const j = Math.min( n - 1, Math.max( 0, i + d ) ), wgt = Math.exp( - d * d / ( 2 * sigma * sigma ) );
			s += a[ j ] * wgt; wsum += wgt;

		}
		out[ i ] = s / wsum;

	}
	return out;

}

/** Clamps the slope of a height profile in both directions (a deck cannot climb like terrain) and averages the two results. */
function limitGrade( y, ds, g ) {

	const n = y.length, a = y.slice(), b = y.slice(), step = g * ds;
	for ( let i = 1; i < n; i ++ ) a[ i ] = Math.min( a[ i - 1 ] + step, Math.max( a[ i - 1 ] - step, a[ i ] ) );
	for ( let i = n - 2; i >= 0; i -- ) b[ i ] = Math.min( b[ i + 1 ] + step, Math.max( b[ i + 1 ] - step, b[ i ] ) );
	return y.map( ( _, i ) => ( a[ i ] + b[ i ] ) / 2 );

}
