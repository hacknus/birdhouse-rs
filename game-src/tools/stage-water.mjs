// Stage 2c: water. The swissALTI3D terrain stores rivers and lakes as a flat *water surface* (no river bed), so
//  1. the OSM water polygons are rasterised onto the 2 m terrain grid,
//  2. cells that are clearly not water (terrain well above the local water level) are dropped,
//  3. the water level is estimated from the terrain inside each water body and smoothed along the river,
//  4. a river bed is carved below the level (deeper away from the shore),
// so that the game can draw a real water surface whose shoreline is decided by the terrain itself.
import { log } from './common.mjs';
import { STEP } from './stage-dtm.mjs';
import { fillRings, distanceInside, components } from './raster.mjs';

const NONE = - 32768;

function boxSmooth( val, valid, n, r, passes ) {

	// masked box average, separable, normalised by the number of valid cells in the window
	let cur = Float32Array.from( val );
	for ( let pass = 0; pass < passes; pass ++ ) {

		const sv = new Float32Array( n * n ), sc = new Float32Array( n * n );
		for ( let j = 0; j < n; j ++ ) {

			const row = j * n;
			for ( let i = 0; i < n; i ++ ) {

				let s = 0, c = 0;
				for ( let d = Math.max( 0, i - r ), e = Math.min( n - 1, i + r ); d <= e; d ++ ) if ( valid[ row + d ] ) { s += cur[ row + d ]; c ++; }
				sv[ row + i ] = s; sc[ row + i ] = c;

			}

		}
		const next = new Float32Array( cur );
		for ( let j = 0; j < n; j ++ ) {

			for ( let i = 0; i < n; i ++ ) {

				const k = j * n + i;
				if ( ! valid[ k ] ) continue;
				let s = 0, c = 0;
				for ( let d = Math.max( 0, j - r ), e = Math.min( n - 1, j + r ); d <= e; d ++ ) { s += sv[ d * n + i ]; c += sc[ d * n + i ]; }
				if ( c > 0.5 ) next[ k ] = s / c;

			}

		}
		cur = next;

	}
	return cur;

}

/**
 * @param near   {n, heights} orthometric DTM on the 2 m grid, half-size RT
 * @param waterPolys [{rings:[[x,z]...]}] in local metres
 * @returns {{ bed: Float32Array, level: Float32Array (NaN = no water), stats }}
 */
export function buildWater( near, RT, waterPolys ) {

	const { n, heights } = near;
	const raw = new Uint8Array( n * n );
	for ( const wp of waterPolys ) {

		const m = new Uint8Array( n * n );
		fillRings( wp.rings, n, RT, STEP, k => { m[ k ] = 1; } );
		for ( let k = 0; k < m.length; k ++ ) if ( m[ k ] ) raw[ k ] = 1;

	}
	// 1. rough per-body level from the terrain inside
	const dist0 = distanceInside( raw, n );
	const comp0 = components( raw, n );
	const medians = new Float32Array( comp0.count + 1 );
	for ( let c = 1; c <= comp0.count; c ++ ) {

		const vals = [];
		for ( let k = 0; k < raw.length; k ++ ) if ( comp0.id[ k ] === c && dist0[ k ] >= 2.5 ) vals.push( heights[ k ] );
		if ( ! vals.length ) for ( let k = 0; k < raw.length; k ++ ) if ( comp0.id[ k ] === c ) vals.push( heights[ k ] );
		vals.sort( ( a, b ) => a - b );
		medians[ c ] = vals.length ? vals[ Math.floor( vals.length * 0.35 ) ] : NaN;

	}
	// 2. a level field that follows the river. swissALTI3D stores each stretch of a river as a flat surface, but the Aare falls several
	// metres across the region and steps at the weirs, so one level per body is wrong (it left the whole stretch along the Marzili,
	// 3.5 m above the body's median, as dry bed). Reference levels per 64 m block: the 35 % quantile of the interior cells; a cell seeds
	// the level when it lies within 1.5 m of the reference of its own block or of a neighbouring one (so both sides of a weir do).
	const B = 32, nb = Math.ceil( n / B );
	const ref = new Float32Array( nb * nb ).fill( NaN );
	{

		const lists = new Map();
		for ( let k = 0; k < raw.length; k ++ ) {

			if ( ! raw[ k ] || dist0[ k ] < 2.5 ) continue;
			const i = k % n, j = ( k - i ) / n, b = Math.floor( j / B ) * nb + Math.floor( i / B );
			let l = lists.get( b );
			if ( ! l ) lists.set( b, l = [] );
			l.push( heights[ k ] );

		}
		for ( const [ b, l ] of lists ) {

			if ( l.length < 12 ) continue;
			l.sort( ( a, c ) => a - c );
			ref[ b ] = l[ Math.floor( l.length * 0.35 ) ];

		}

	}
	const nearRef = ( k, h, tol ) => {

		const i = k % n, j = ( k - i ) / n, bi = Math.floor( i / B ), bj = Math.floor( j / B );
		let any = false;
		for ( let dj = - 1; dj <= 1; dj ++ ) for ( let di = - 1; di <= 1; di ++ ) {

			const a = bi + di, c = bj + dj;
			if ( a < 0 || c < 0 || a >= nb || c >= nb ) continue;
			const r = ref[ c * nb + a ];
			if ( r !== r ) continue;
			any = true;
			if ( Math.abs( h - r ) < tol ) return 1;

		}
		return any ? 0 : - 1; // -1: no reference around (small bodies): fall back to the body's median

	};
	const level = new Float32Array( n * n ).fill( NaN );
	const seed = new Uint8Array( n * n );
	for ( let k = 0; k < raw.length; k ++ ) {

		const c = comp0.id[ k ];
		if ( ! c || dist0[ k ] < 2.5 ) continue;
		const nr = nearRef( k, heights[ k ], 1.5 );
		if ( nr === 1 || ( nr === - 1 && Math.abs( heights[ k ] - medians[ c ] ) < 2.5 ) ) {

			level[ k ] = heights[ k ]; seed[ k ] = 1;

		}

	}
	// propagate seeds to the rest of the body (breadth-first), then smooth along the flow
	const queue = [];
	for ( let k = 0; k < seed.length; k ++ ) if ( seed[ k ] ) queue.push( k );
	for ( let h = 0; h < queue.length; h ++ ) {

		const k = queue[ h ];
		const i = k % n, j = ( k - i ) / n;
		for ( const q of [ i > 0 ? k - 1 : - 1, i < n - 1 ? k + 1 : - 1, j > 0 ? k - n : - 1, j < n - 1 ? k + n : - 1 ] ) {

			if ( q < 0 || ! raw[ q ] || seed[ q ] ) continue;
			level[ q ] = level[ k ]; seed[ q ] = 1; queue.push( q );

		}

	}
	for ( let k = 0; k < raw.length; k ++ ) if ( raw[ k ] && Number.isNaN( level[ k ] ) ) level[ k ] = medians[ comp0.id[ k ] ];
	const smooth = boxSmooth( level.map( v => Number.isNaN( v ) ? 0 : v ), raw, n, 6, 5 );
	// 3. the actual water: polygon cells whose terrain is not clearly above the level (steep banks inside the polygon are land)
	const water = new Uint8Array( n * n );
	for ( let k = 0; k < raw.length; k ++ ) if ( raw[ k ] && heights[ k ] <= smooth[ k ] + 0.9 ) water[ k ] = 1;
	// drop specks
	const comp = components( water, n );
	for ( let k = 0; k < water.length; k ++ ) if ( water[ k ] && comp.sizes[ comp.id[ k ] ] < 8 ) water[ k ] = 0;
	const comp2 = components( water, n );
	const dist = distanceInside( water, n );
	// 4. carve the bed
	const bed = Float32Array.from( heights );
	const wl = new Float32Array( n * n ).fill( NaN );
	let nWater = 0, deepest = 0;
	for ( let k = 0; k < water.length; k ++ ) {

		if ( ! water[ k ] ) continue;
		nWater ++;
		const area = comp2.sizes[ comp2.id[ k ] ] * STEP * STEP;
		const maxDepth = area > 15000 ? 2.6 : area > 1500 ? 1.4 : 0.6;
		const depth = Math.min( maxDepth, 0.3 + 0.5 * dist[ k ] * STEP );
		bed[ k ] = smooth[ k ] - depth;
		wl[ k ] = smooth[ k ];
		if ( depth > deepest ) deepest = depth;

	}
	// the surface extends one cell beyond the carved cells so that it meets the banks without a gap
	const wl2 = Float32Array.from( wl );
	for ( let j = 1; j < n - 1; j ++ ) for ( let i = 1; i < n - 1; i ++ ) {

		const k = j * n + i;
		if ( ! Number.isNaN( wl[ k ] ) ) continue;
		let s = 0, c = 0;
		for ( const q of [ k - 1, k + 1, k - n, k + n ] ) if ( ! Number.isNaN( wl[ q ] ) ) { s += wl[ q ]; c ++; }
		if ( c ) wl2[ k ] = s / c;

	}
	log( `water: ${waterPolys.length} OSM bodies -> ${comp2.count} wet regions, ${nWater} cells (${( nWater * STEP * STEP / 1e4 ).toFixed( 1 )} ha), deepest bed ${deepest.toFixed( 1 )} m` );
	return { bed, level: wl2, water };

}
