// Stage 5: turn per-building triangle lists into the compact, indexed building mesh of the city pack.
import { log } from './common.mjs';

const QP = 0.04; // position quantisation (m)
const kindIndex = { 'Gebaeude Einzelhaus': 0, 'Offenes Gebaeude': 1, 'Sakrales Gebaeude': 2, 'Hochhaus': 3, 'Treibhaus': 4, 'Lagertank': 5, 'Hochkamin': 6, 'Mauer gross': 7, 'Im Bau': 8, 'Unterirdisches Gebaeude': 9 };

export function packBuildings( buildings, k, terrainY, R ) {

	const keys = new Map();
	const pos = [], wu = [], wl = [], vr = [], ev = [], bidA = [];
	const cellIdx = new Map(); // spatial cell -> index list
	const CELL = 200;
	const meta = [];
	let tris = 0;

	const q16 = ( v, s ) => Math.max( 0, Math.min( 65535, Math.round( v * s ) ) );

	for ( let bi = 0; bi < buildings.length; bi ++ ) {

		const b = buildings[ bi ];
		const T = b.tris;
		let baseY = Infinity, topY = - Infinity, cx = 0, cz = 0;
		for ( let i = 0; i < T.length; i += 3 ) {

			baseY = Math.min( baseY, T[ i + 1 ] ); topY = Math.max( topY, T[ i + 1 ] ); cx += T[ i ]; cz += T[ i + 2 ];

		}
		cx /= T.length / 3; cz /= T.length / 3;
		// lowest ground under the building: wall bottoms are carried down below it (see addVertex)
		let minT = Infinity;
		for ( let i = 0; i < T.length; i += 3 ) minT = Math.min( minT, terrainY( T[ i ], T[ i + 2 ] ) );
		const lm = b.landmark; // documented landmark: its own facade style, storey layout and bay rhythm (tools/landmarks.mjs)
		// facades start at the ground: the meshes reach ~3.4 m below it (see calibrateVertical), and windows counted from the mesh bottom
		// would start underground. Landmarks keep the mesh bottom: their storey layout is documented from the roof down (G6 has a basement
		// storey with lightwells, which is what the mesh bottom is).
		const baseF = lm ? baseY : Math.max( baseY, Math.min( minT, topY - 2.5 ) );
		let eave = Number.isFinite( b.dmin ) ? b.dmin + k - baseF : ( topY - baseF ) * 0.8;
		if ( ! ( eave > 1.5 ) ) eave = Math.max( 2, ( topY - baseF ) * 0.85 );
		eave = Math.min( eave, topY - baseF + 0.01 );
		let off = 0;
		if ( lm ) {

			const total = topY - baseY, facade = lm.storeyH * lm.storeys;
			if ( lm.flat ) eave = total; // the wall runs up to the flat roof
			off = lm.flat && ! lm.levelFromTop ? 0 : Math.max( 0, eave - facade ); // below this: plinth
			off = Math.round( off * 100 ) / 100;

		}
		const m = { kind: lm ? 10 + lm.style : kindIndex[ b.kind ] ?? 0, base: Math.round( baseF * 100 ) / 100, eave: Math.round( eave * 100 ) / 100, top: Math.round( topY * 100 ) / 100, egid: b.egid || 0, h: Math.round( ( b.height || ( topY - baseY ) ) * 10 ) / 10 };
		if ( lm ) { m.bay = lm.bay; m.off = off; m.name = lm.name; }
		if ( b.roofRgb !== undefined ) m.roof = b.roofRgb; // measured roof colour (sRGB 0xRRGGBB), see stage-ortho.mjs
		meta.push( m );

		// classify triangles (the source contains exact duplicates, some with flipped winding: keep the outward one)
		const walls = [], roofs = [];
		const dedupe = new Map();
		for ( let t = 0; t < T.length; t += 9 ) {

			const ux = T[ t + 3 ] - T[ t ], uy = T[ t + 4 ] - T[ t + 1 ], uz = T[ t + 5 ] - T[ t + 2 ];
			const vx = T[ t + 6 ] - T[ t ], vy = T[ t + 7 ] - T[ t + 1 ], vz = T[ t + 8 ] - T[ t + 2 ];
			let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
			const l = Math.hypot( nx, ny, nz );
			if ( l < 1e-6 ) continue;
			nx /= l; ny /= l; nz /= l;
			if ( ny < - 0.6 ) continue; // floors
			const vk = [ 0, 1, 2 ].map( c => `${Math.round( T[ t + c * 3 ] * 50 )},${Math.round( T[ t + c * 3 + 1 ] * 50 )},${Math.round( T[ t + c * 3 + 2 ] * 50 )}` ).sort().join( '|' );
			const outward = nx * ( ( T[ t ] + T[ t + 3 ] + T[ t + 6 ] ) / 3 - cx ) + ny * ( ( T[ t + 1 ] + T[ t + 4 ] + T[ t + 7 ] ) / 3 - ( baseY + topY ) / 2 ) + nz * ( ( T[ t + 2 ] + T[ t + 5 ] + T[ t + 8 ] ) / 3 - cz );
			const prev = dedupe.get( vk );
			if ( prev && prev.outward >= outward ) continue;
			dedupe.set( vk, { t, nx, ny, nz, outward } );

		}
		for ( const w of dedupe.values() ) ( Math.abs( w.ny ) < 0.35 ? walls : roofs ).push( w );
		// wall groups: same orientation + plane, merged along the wall direction
		const groups = new Map();
		for ( const w of walls ) {

			const hl = Math.hypot( w.nx, w.nz ) || 1;
			const hx = w.nx / hl, hz = w.nz / hl;
			const ang = Math.round( Math.atan2( hz, hx ) * 180 / Math.PI * 2 );
			const d = hx * T[ w.t ] + hz * T[ w.t + 2 ];
			const key = `${ang},${Math.round( d / 0.2 )}`;
			const tx = - hz, tz = hx;
			let umin = Infinity, umax = - Infinity;
			for ( let c = 0; c < 3; c ++ ) {

				const u = T[ w.t + c * 3 ] * tx + T[ w.t + c * 3 + 2 ] * tz;
				umin = Math.min( umin, u ); umax = Math.max( umax, u );

			}
			w.tx = tx; w.tz = tz; w.umin = umin; w.umax = umax;
			if ( ! groups.has( key ) ) groups.set( key, [] );
			groups.get( key ).push( w );

		}
		for ( const list of groups.values() ) {

			list.sort( ( a, b2 ) => a.umin - b2.umin );
			let cur = null;
			for ( const w of list ) {

				if ( ! cur || w.umin > cur.max + 0.05 ) {

					cur = { min: w.umin, max: w.umax, members: [ w ] };
					cur.id = cur;

				} else {

					cur.max = Math.max( cur.max, w.umax ); cur.members.push( w );

				}
				w.group = cur;

			}

		}
		const addVertex = ( t, c, nx, ny, nz, wall ) => {

			let x = T[ t + c * 3 ], y = T[ t + c * 3 + 1 ], z = T[ t + c * 3 + 2 ];
			// skirt: every wall vertex at or near the ground goes down below the lowest ground under the building. Only lowering the
			// vertices at the building's base level left the bottom of walls on a slope (and over dips between two vertices) floating
			// up to half a metre above the drawn ground, and the bird could fly or hop in underneath.
			if ( wall && ( y < baseY + 0.3 || y < terrainY( x, z ) + 0.8 ) ) y = Math.min( y, minT - 0.6 );
			const ix = Math.round( x / QP ), iy = Math.round( y / QP ), iz = Math.round( z / QP );
			const u = wall ? Math.round( ( ( x * wall.tx + z * wall.tz ) - wall.group.min ) * 100 ) : 0;
			const L = wall ? Math.round( ( wall.group.max - wall.group.min ) * 100 ) : 0;
			const key = `${ix},${iy},${iz},${Math.round( nx * 20 )},${Math.round( ny * 20 )},${Math.round( nz * 20 )},${u},${L},${bi}`;
			let id = keys.get( key );
			if ( id === undefined ) {

				id = pos.length / 3;
				keys.set( key, id );
				pos.push( ix, iy, iz );
				wu.push( Math.min( 65535, Math.max( 0, u ) ) );
				wl.push( Math.min( 65535, L ) );
				vr.push( q16( Math.max( y - baseF, - 4.99 ) + 5, 100 ) ); // height above the facade base, +5 m headroom for the skirt
				ev.push( q16( eave, 100 ) );
				bidA.push( bi );

			}
			return id;

		};
		for ( const [ list, isWall ] of [ [ walls, true ], [ roofs, false ] ] ) {

			for ( const w of list ) {

				const ids = [ 0, 1, 2 ].map( c => addVertex( w.t, c, w.nx, w.ny, w.nz, isWall ? w : null ) );
				const cell = `${Math.floor( ( cx + R ) / CELL )},${Math.floor( ( cz + R ) / CELL )}`;
				if ( ! cellIdx.has( cell ) ) cellIdx.set( cell, [] );
				cellIdx.get( cell ).push( ...ids );
				tris ++;

			}

		}

	}
	const cells = [];
	let total = 0;
	for ( const [ cell, idx ] of cellIdx ) {

		cells.push( { cell, count: idx.length, idx } );
		total += idx.length;

	}
	const idxAll = new Uint32Array( total );
	let o = 0;
	const cellMeta = cells.map( c => {

		idxAll.set( c.idx, o );
		const m = { cell: c.cell, start: o, count: c.count };
		o += c.count;
		return m;

	} );
	log( `building mesh: ${meta.length} buildings, ${pos.length / 3} vertices, ${tris} triangles, ${cells.length} cells` );
	return {
		meta, cells: cellMeta, qp: QP, vertexCount: pos.length / 3, indexCount: total,
		arrays: { pos: Int16Array.from( pos ), wu: Uint16Array.from( wu ), wl: Uint16Array.from( wl ), vr: Uint16Array.from( vr ), ev: Uint16Array.from( ev ), bid: Uint16Array.from( bidA ), idx: idxAll },
	};

}
