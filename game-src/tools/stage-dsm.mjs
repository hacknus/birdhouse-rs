// Stage 4: swissSURFACE3D LiDAR surface model -> tree inventory + bridge deck heights.
import { R, log, makeAffine, stacTiles, Mosaic, loadGeoTiffFull } from './common.mjs';

export const DSM_STEP = 1; // metres

export async function loadDsmGrid( dtmMosaic, k ) {

	const affine = makeAffine();
	const tiles = await stacTiles( 'ch.swisstopo.swisssurface3d-raster', 0.5, affine );
	const mos = new Mosaic( 0.5 );
	for ( const t of tiles ) {

		log( 'DSM tile', t.id );
		const r = await loadGeoTiffFull( t.href );
		mos.add( t.e0, t.n0, r.data, r.w, r.h );

	}
	const n = 2 * R / DSM_STEP + 1;
	const dsm = new Float32Array( n * n ), ndsm = new Float32Array( n * n );
	for ( let j = 0; j < n; j ++ ) {

		for ( let i = 0; i < n; i ++ ) {

			const x = - R + i * DSM_STEP, z = - R + j * DSM_STEP;
			const [ E, N ] = affine.toLv( x, z );
			// max of 4 samples of the 0.5 m raster inside the 1 m cell
			let m = - Infinity;
			for ( const [ dx, dn ] of [ [ - 0.25, - 0.25 ], [ 0.25, - 0.25 ], [ - 0.25, 0.25 ], [ 0.25, 0.25 ] ] ) {

				const v = mos.at( E + dx, N + dn );
				if ( Number.isFinite( v ) && v > - 100 && v > m ) m = v;

			}
			const ground = dtmMosaic.bilinear( E, N );
			const idx = j * n + i;
			if ( m === - Infinity || ! Number.isFinite( ground ) ) {

				dsm[ idx ] = NaN; ndsm[ idx ] = 0;

			} else {

				dsm[ idx ] = m + k; // local y
				ndsm[ idx ] = m - ground;

			}

		}

	}
	return { n, dsm, ndsm, affine };

}

function rasterizeTriangles( n, tris, step, mask ) {

	for ( let t = 0; t < tris.length; t += 9 ) {

		const ax = tris[ t ], az = tris[ t + 2 ], bx = tris[ t + 3 ], bz = tris[ t + 5 ], cx = tris[ t + 6 ], cz = tris[ t + 8 ];
		const minx = Math.max( 0, Math.floor( ( Math.min( ax, bx, cx ) + R ) / step ) ), maxx = Math.min( n - 1, Math.ceil( ( Math.max( ax, bx, cx ) + R ) / step ) );
		const minz = Math.max( 0, Math.floor( ( Math.min( az, bz, cz ) + R ) / step ) ), maxz = Math.min( n - 1, Math.ceil( ( Math.max( az, bz, cz ) + R ) / step ) );
		const d = ( bz - cz ) * ( ax - cx ) + ( cx - bx ) * ( az - cz );
		if ( Math.abs( d ) < 1e-6 ) continue;
		for ( let j = minz; j <= maxz; j ++ ) {

			for ( let i = minx; i <= maxx; i ++ ) {

				const px = - R + i * step, pz = - R + j * step;
				const l1 = ( ( bz - cz ) * ( px - cx ) + ( cx - bx ) * ( pz - cz ) ) / d;
				const l2 = ( ( cz - az ) * ( px - cx ) + ( ax - cx ) * ( pz - cz ) ) / d;
				if ( l1 >= - 0.1 && l2 >= - 0.1 && 1 - l1 - l2 >= - 0.1 ) mask[ j * n + i ] = 1;

			}

		}

	}

}

function polyMask( n, pts, step, mask, grow = 0 ) {

	// even-odd fill of a closed ring (flat [x,z,...]) with optional growth in metres
	let minz = Infinity, maxz = - Infinity;
	for ( let i = 1; i < pts.length; i += 2 ) {

		minz = Math.min( minz, pts[ i ] ); maxz = Math.max( maxz, pts[ i ] );

	}
	for ( let j = Math.max( 0, Math.floor( ( minz + R ) / step ) ); j <= Math.min( n - 1, Math.ceil( ( maxz + R ) / step ) ); j ++ ) {

		const z = - R + j * step;
		const xs = [];
		for ( let a = 0, b = pts.length - 2; a < pts.length; b = a, a += 2 ) {

			const z1 = pts[ a + 1 ], z2 = pts[ b + 1 ];
			if ( ( z1 > z ) !== ( z2 > z ) ) xs.push( pts[ a ] + ( z - z1 ) / ( z2 - z1 ) * ( pts[ b ] - pts[ a ] ) );

		}
		xs.sort( ( p, q ) => p - q );
		for ( let q = 0; q + 1 < xs.length; q += 2 ) {

			for ( let i = Math.max( 0, Math.floor( ( xs[ q ] - grow + R ) / step ) ); i <= Math.min( n - 1, Math.ceil( ( xs[ q + 1 ] + grow + R ) / step ) ); i ++ ) mask[ j * n + i ] = 1;

		}

	}

}

function dilate( n, src, r ) {

	const out = new Uint8Array( src );
	for ( let j = 0; j < n; j ++ ) {

		for ( let i = 0; i < n; i ++ ) {

			if ( ! src[ j * n + i ] ) continue;
			for ( let dj = - r; dj <= r; dj ++ ) for ( let di = - r; di <= r; di ++ ) {

				const jj = j + dj, ii = i + di;
				if ( jj >= 0 && jj < n && ii >= 0 && ii < n ) out[ jj * n + ii ] = 1;

			}

		}

	}
	return out;

}

export function detectTrees( grid, buildings, osm, bridgeCorridors ) {

	const { n, ndsm } = grid;
	const step = DSM_STEP;
	const solid = new Uint8Array( n * n );
	for ( const b of buildings ) rasterizeTriangles( n, b.tris, step, solid );
	for ( const f of osm.footprints ) polyMask( n, f, step, solid );
	const blocked = dilate( n, solid, 1 );
	for ( const c of bridgeCorridors ) polyMask( n, c, step, blocked );
	for ( const a of osm.areas ) if ( a.k === 'water' ) for ( const r of a.rings ) if ( r.role === 'outer' ) polyMask( n, r.pts, step, blocked );

	const veg = new Float32Array( n * n );
	for ( let i = 0; i < n * n; i ++ ) veg[ i ] = ! blocked[ i ] && ndsm[ i ] > 2.0 && ndsm[ i ] < 45 ? ndsm[ i ] : 0;
	// 3x3 smoothing
	const sm = new Float32Array( n * n );
	for ( let j = 1; j < n - 1; j ++ ) for ( let i = 1; i < n - 1; i ++ ) {

		let s = 0, c = 0;
		for ( let dj = - 1; dj <= 1; dj ++ ) for ( let di = - 1; di <= 1; di ++ ) {

			const v = veg[ ( j + dj ) * n + i + di ];
			s += v; if ( v > 0 ) c ++;

		}
		sm[ j * n + i ] = c >= 4 ? s / 9 + 0.0 : 0;

	}
	// local maxima
	const cand = [];
	const W = 2;
	for ( let j = W; j < n - W; j ++ ) for ( let i = W; i < n - W; i ++ ) {

		const h = sm[ j * n + i ];
		if ( h < 2.8 ) continue;
		let isMax = true;
		for ( let dj = - W; dj <= W && isMax; dj ++ ) for ( let di = - W; di <= W; di ++ ) {

			if ( ( dj || di ) && sm[ ( j + dj ) * n + i + di ] > h ) {

				isMax = false; break;

			}

		}
		if ( isMax ) cand.push( { i, j, h } );

	}
	cand.sort( ( a, b ) => b.h - a.h );
	const taken = [];
	const grid2 = new Map();
	const key = ( x, y ) => `${Math.floor( x / 6 )},${Math.floor( y / 6 )}`;
	const trees = [];
	for ( const c of cand ) {

		const x = - R + c.i * step, z = - R + c.j * step;
		const minD = Math.max( 2.2, 0.22 * c.h );
		let ok = true;
		for ( let gx = - 1; gx <= 1 && ok; gx ++ ) for ( let gz = - 1; gz <= 1 && ok; gz ++ ) {

			for ( const t of grid2.get( `${Math.floor( x / 6 ) + gx},${Math.floor( z / 6 ) + gz}` ) || [] ) if ( Math.hypot( t.x - x, t.z - z ) < Math.max( minD, 0.22 * t.h ) ) {

				ok = false; break;

			}

		}
		if ( ! ok ) continue;
		// crown radius: walk in 8 directions until the canopy drops below half the height
		let rs = 0;
		for ( let a = 0; a < 8; a ++ ) {

			const dx = Math.cos( a * Math.PI / 4 ), dz = Math.sin( a * Math.PI / 4 );
			let r = 0;
			while ( r < 9 ) {

				const ii = Math.round( c.i + dx * ( r + 1 ) / step ), jj = Math.round( c.j + dz * ( r + 1 ) / step );
				if ( ii < 0 || jj < 0 || ii >= n || jj >= n || veg[ jj * n + ii ] < c.h * 0.45 ) break;
				r ++;

			}
			rs += r + 0.5;

		}
		const crown = Math.min( 8, Math.max( 1.2, rs / 8 ) );
		const y = grid.dsm[ c.j * n + c.i ] - ndsm[ c.j * n + c.i ]; // ground (local y)
		const t = { x: Math.round( x * 10 ) / 10, z: Math.round( z * 10 ) / 10, h: Math.round( c.h * 10 ) / 10, crown: Math.round( crown * 10 ) / 10, gy: y, leaf: '' };
		trees.push( t );
		const kk = key( x, z );
		if ( ! grid2.has( kk ) ) grid2.set( kk, [] );
		grid2.get( kk ).push( { x, z, h: c.h } );

	}
	// merge OSM trees (species / leaf type) or add the ones the LiDAR missed
	let matched = 0, added = 0;
	for ( const o of osm.trees ) {

		let best = null, bd = 3.5;
		for ( const t of trees ) {

			if ( Math.abs( t.x - o.x ) > bd || Math.abs( t.z - o.z ) > bd ) continue;
			const d = Math.hypot( t.x - o.x, t.z - o.z );
			if ( d < bd ) {

				bd = d; best = t;

			}

		}
		if ( best ) {

			matched ++;
			best.leaf = best.leaf || o.leaf; best.species = best.species || o.species;

		} else {

			const i = Math.round( ( o.x + R ) / step ), j = Math.round( ( o.z + R ) / step );
			if ( i < 0 || j < 0 || i >= n || j >= n || solid[ j * n + i ] ) continue;
			const gy = grid.dsm[ j * n + i ] - ndsm[ j * n + i ];
			if ( ! Number.isFinite( gy ) ) continue;
			added ++;
			trees.push( { x: o.x, z: o.z, h: o.h || 9, crown: 2.6, gy, leaf: o.leaf, species: o.species } );

		}

	}
	for ( const t of trees ) {

		if ( ! t.leaf ) t.leaf = /picea|abies|pinus|taxus|cedrus|larix|pine|spruce|fir|thuja|juniper|conifer/i.test( t.species || '' ) || t.h / t.crown > 5.2 ? 'needleleaved' : 'broadleaved';
		t.leaf = t.leaf.startsWith( 'n' ) ? 'n' : 'b';

	}
	log( `trees: ${trees.length} (LiDAR ${trees.length - added}, OSM-only ${added}, OSM matched ${matched})` );
	return trees;

}

function bilinearGrid( grid, x, z ) {

	const { n, dsm } = grid;
	const fx = ( x + R ) / DSM_STEP, fz = ( z + R ) / DSM_STEP;
	const i = Math.min( n - 2, Math.max( 0, Math.floor( fx ) ) ), j = Math.min( n - 2, Math.max( 0, Math.floor( fz ) ) );
	return dsm[ j * n + i ];

}

/** Deck centreline with heights for each OSM bridge way; returns bridge objects. */
export function buildBridges( grid, osm, terrainY ) {

	const out = [];
	const segs = [];
	const ways = [ ...osm.roads.filter( r => r.bridge ).map( r => ( { ...r, kind: 'road' } ) ), ...osm.rails.filter( r => r.bridge ).map( r => ( { ...r, kind: 'rail', w: 5 } ) ) ];
	// main roads first so footways / cycleways on the same structure can be dropped
	const rank = r => ( r.kind === 'rail' ? 0 : { motorway: 0, trunk: 0, primary: 0, secondary: 1, tertiary: 1, residential: 2, unclassified: 2, living_street: 2, service: 3, pedestrian: 3, cycleway: 4, footway: 5, path: 5, steps: 6 }[ r.k ] ?? 3 );
	ways.sort( ( a, b ) => rank( a ) - rank( b ) );
	const dist2seg = ( px, pz, ax, az, bx, bz ) => {

		const dx = bx - ax, dz = bz - az;
		const t = Math.max( 0, Math.min( 1, ( ( px - ax ) * dx + ( pz - az ) * dz ) / ( dx * dx + dz * dz || 1 ) ) );
		return Math.hypot( px - ax - t * dx, pz - az - t * dz );

	};
	for ( const w of ways ) {

		if ( w.k === 'steps' ) continue;
		// densify
		const pts = [];
		for ( let i = 0; i + 3 < w.pts.length; i += 2 ) {

			const ax = w.pts[ i ], az = w.pts[ i + 1 ], bx = w.pts[ i + 2 ], bz = w.pts[ i + 3 ];
			const len = Math.hypot( bx - ax, bz - az );
			const m = Math.max( 1, Math.ceil( len / 3 ) );
			for ( let s = 0; s < m; s ++ ) pts.push( [ ax + ( bx - ax ) * s / m, az + ( bz - az ) * s / m ] );

		}
		pts.push( [ w.pts[ w.pts.length - 2 ], w.pts[ w.pts.length - 1 ] ] );
		if ( pts.length < 2 ) continue;
		const mid = pts[ pts.length >> 1 ];
		if ( Math.abs( mid[ 0 ] ) > R || Math.abs( mid[ 1 ] ) > R ) continue;
		// skip narrow ways that run along an already known, wider deck
		let covered = 0;
		for ( const p of pts ) if ( segs.some( s => dist2seg( p[ 0 ], p[ 1 ], s.ax, s.az, s.bx, s.bz ) < s.w / 2 + 3 ) ) covered ++;
		if ( covered / pts.length > 0.6 ) continue;
		const half = Math.max( 0.8, w.w / 2 - 0.4 );
		// deck height: median of the LiDAR surface across the carriageway, then a running median along the way
		const raw = pts.map( ( p, i ) => {

			const a = pts[ Math.max( 0, i - 1 ) ], b = pts[ Math.min( pts.length - 1, i + 1 ) ];
			let dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ];
			const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
			const vals = [];
			for ( let s = - 2; s <= 2; s ++ ) {

				const v = bilinearGrid( grid, p[ 0 ] - dz * half * s / 2, p[ 1 ] + dx * half * s / 2 );
				if ( Number.isFinite( v ) ) vals.push( v );

			}
			vals.sort( ( x, y ) => x - y );
			return vals.length ? vals[ vals.length >> 1 ] : NaN;

		} );
		const ys = raw.map( ( v, i ) => {

			const win = [];
			for ( let d = - 3; d <= 3; d ++ ) {

				const q = raw[ i + d ];
				if ( Number.isFinite( q ) ) win.push( q );

			}
			win.sort( ( x, y ) => x - y );
			return win.length ? win[ win.length >> 1 ] : terrainY( pts[ i ][ 0 ], pts[ i ][ 1 ] );

		} );
		// a deck is never below the terrain, and the ends meet the ground
		for ( let i = 0; i < ys.length; i ++ ) ys[ i ] = Math.max( ys[ i ], terrainY( pts[ i ][ 0 ], pts[ i ][ 1 ] ) + 0.1 );
		ys[ 0 ] = Math.min( ys[ 0 ], terrainY( pts[ 0 ][ 0 ], pts[ 0 ][ 1 ] ) + 0.3 ) < ys[ 0 ] - 3 ? ys[ 0 ] : ys[ 0 ];
		const under = Math.max( ...pts.map( ( p, i ) => ys[ i ] - terrainY( p[ 0 ], p[ 1 ] ) ) );
		out.push( { k: w.k, kind: w.kind, w: w.w, name: w.name || '', pts: pts.map( ( p, i ) => [ Math.round( p[ 0 ] * 10 ) / 10, Math.round( ys[ i ] * 100 ) / 100, Math.round( p[ 1 ] * 10 ) / 10 ] ), clearance: Math.round( under * 10 ) / 10 } );
		for ( let i = 0; i + 1 < pts.length; i += 1 ) segs.push( { ax: pts[ i ][ 0 ], az: pts[ i ][ 1 ], bx: pts[ i + 1 ][ 0 ], bz: pts[ i + 1 ][ 1 ], w: w.w } );

	}
	log( `bridges: ${out.length} decks (` + out.map( b => b.name || b.k ).filter( ( v, i, a ) => a.indexOf( v ) === i ).slice( 0, 12 ).join( ', ' ) + ')' );
	return out;

}

export function bridgeCorridors( osm, extra = 2 ) {

	const polys = [];
	for ( const r of [ ...osm.roads, ...osm.rails ] ) {

		if ( ! r.bridge ) continue;
		const w = ( r.w || 5 ) / 2 + extra;
		for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

			const ax = r.pts[ i ], az = r.pts[ i + 1 ], bx = r.pts[ i + 2 ], bz = r.pts[ i + 3 ];
			const l = Math.hypot( bx - ax, bz - az ) || 1, nx = - ( bz - az ) / l * w, nz = ( bx - ax ) / l * w;
			polys.push( [ ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz ] );

		}

	}
	for ( const b of osm.bridges ) polys.push( b.pts );
	return polys;

}
