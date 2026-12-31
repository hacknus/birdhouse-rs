// Stage: real roof colours from SWISSIMAGE (swisstopo's 10 cm orthophoto, Open Government Data).
// The orthophoto is only used as a measuring instrument: for every building the pixels that fall on its roof faces (taken from the
// swissBUILDINGS3D triangles) are reduced to one robust colour (trimmed in luminance: shadows, chimneys, skylights and the brightest
// speckle drop out; trees overhanging a roof are removed by a vegetation test unless the roof itself is green). No pixel of the
// image is stored or shipped, only one colour per building.
import { makeAffine, cachedFetch, log, R } from './common.mjs';
import { decodePng } from './png.mjs';

const RES = 0.5; // metres per pixel
const TILE_PX = 1024;

const toLin = c => ( c /= 255, c <= 0.04045 ? c / 12.92 : Math.pow( ( c + 0.055 ) / 1.055, 2.4 ) );
const toSrgb = l => Math.round( 255 * ( l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow( l, 1 / 2.4 ) - 0.055 ) );

async function loadMosaic( A ) {

	// bounding box of the detailed square in LV95 (the local frame is aligned with true north, LV95 is not exactly)
	const half = R + 40;
	const corners = [ [ - half, - half ], [ half, - half ], [ - half, half ], [ half, half ] ].map( ( [ x, z ] ) => A.toLv( x, z ) );
	const e0 = Math.floor( Math.min( ...corners.map( c => c[ 0 ] ) ) ), e1 = Math.ceil( Math.max( ...corners.map( c => c[ 0 ] ) ) );
	const n0 = Math.floor( Math.min( ...corners.map( c => c[ 1 ] ) ) ), n1 = Math.ceil( Math.max( ...corners.map( c => c[ 1 ] ) ) );
	const W = Math.ceil( ( e1 - e0 ) / RES ), H = Math.ceil( ( n1 - n0 ) / RES );
	const rgb = new Uint8Array( W * H * 3 );
	const span = TILE_PX * RES;
	let tiles = 0, total = Math.ceil( ( e1 - e0 ) / span ) * Math.ceil( ( n1 - n0 ) / span );
	for ( let te = e0; te < e1; te += span ) {

		for ( let tn = n0; tn < n1; tn += span ) {

			const bbox = [ te, tn, te + span, tn + span ];
			const url = `https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.swissimage&STYLES=&CRS=EPSG:2056&BBOX=${bbox.join( ',' )}&WIDTH=${TILE_PX}&HEIGHT=${TILE_PX}&FORMAT=image/png`;
			const img = decodePng( await cachedFetch( url ) );
			const px0 = Math.round( ( te - e0 ) / RES ), py0 = Math.round( ( n1 - ( tn + span ) ) / RES );
			for ( let y = 0; y < img.h; y ++ ) {

				const Y = py0 + y;
				if ( Y < 0 || Y >= H ) continue;
				for ( let x = 0; x < img.w; x ++ ) {

					const X = px0 + x;
					if ( X < 0 || X >= W ) continue;
					const o = ( y * img.w + x ) * 4, d = ( Y * W + X ) * 3;
					rgb[ d ] = img.data[ o ]; rgb[ d + 1 ] = img.data[ o + 1 ]; rgb[ d + 2 ] = img.data[ o + 2 ];

				}

			}
			if ( ++ tiles % 5 === 0 ) log( `orthophoto tiles ${tiles}/${total}` );

		}

	}
	return { rgb, W, H, e0, n1 };

}

/** Sets b.roofRgb (0xRRGGBB, sRGB) on every building whose roof is seen well enough in the orthophoto. */
export async function sampleRoofColours( buildings ) {

	const A = makeAffine();
	const M = await loadMosaic( A );
	const toPix = ( x, z ) => { const [ E, N ] = A.toLv( x, z ); return [ ( E - M.e0 ) / RES, ( M.n1 - N ) / RES ]; };
	let have = 0, flat = 0;
	const stats = { r: 0, g: 0, b: 0 };
	for ( const b of buildings ) {

		const T = b.tris, S = []; // S: r, g, b triples
		for ( let t = 0; t < T.length; t += 9 ) {

			const ux = T[ t + 3 ] - T[ t ], uy = T[ t + 4 ] - T[ t + 1 ], uz = T[ t + 5 ] - T[ t + 2 ];
			const vx = T[ t + 6 ] - T[ t ], vy = T[ t + 7 ] - T[ t + 1 ], vz = T[ t + 8 ] - T[ t + 2 ];
			const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
			if ( ny / ( Math.hypot( nx, ny, nz ) || 1 ) < 0.3 ) continue; // roof faces only
			const P = [ 0, 1, 2 ].map( c => toPix( T[ t + c * 3 ], T[ t + c * 3 + 2 ] ) );
			const x0 = Math.max( 0, Math.floor( Math.min( P[ 0 ][ 0 ], P[ 1 ][ 0 ], P[ 2 ][ 0 ] ) ) ), x1 = Math.min( M.W - 1, Math.ceil( Math.max( P[ 0 ][ 0 ], P[ 1 ][ 0 ], P[ 2 ][ 0 ] ) ) );
			const y0 = Math.max( 0, Math.floor( Math.min( P[ 0 ][ 1 ], P[ 1 ][ 1 ], P[ 2 ][ 1 ] ) ) ), y1 = Math.min( M.H - 1, Math.ceil( Math.max( P[ 0 ][ 1 ], P[ 1 ][ 1 ], P[ 2 ][ 1 ] ) ) );
			const d = ( P[ 1 ][ 0 ] - P[ 0 ][ 0 ] ) * ( P[ 2 ][ 1 ] - P[ 0 ][ 1 ] ) - ( P[ 2 ][ 0 ] - P[ 0 ][ 0 ] ) * ( P[ 1 ][ 1 ] - P[ 0 ][ 1 ] );
			if ( Math.abs( d ) < 1e-6 ) continue;
			for ( let y = y0; y <= y1; y ++ ) {

				for ( let x = x0; x <= x1; x ++ ) {

					const px = x + 0.5, py = y + 0.5;
					const l1 = ( ( px - P[ 0 ][ 0 ] ) * ( P[ 2 ][ 1 ] - P[ 0 ][ 1 ] ) - ( P[ 2 ][ 0 ] - P[ 0 ][ 0 ] ) * ( py - P[ 0 ][ 1 ] ) ) / d;
					const l2 = ( ( P[ 1 ][ 0 ] - P[ 0 ][ 0 ] ) * ( py - P[ 0 ][ 1 ] ) - ( px - P[ 0 ][ 0 ] ) * ( P[ 1 ][ 1 ] - P[ 0 ][ 1 ] ) ) / d;
					if ( l1 < 0 || l2 < 0 || l1 + l2 > 1 ) continue;
					const o = ( y * M.W + x ) * 3;
					S.push( M.rgb[ o ], M.rgb[ o + 1 ], M.rgb[ o + 2 ] );

				}

			}

		}
		let n = S.length / 3;
		if ( n < 12 ) continue; // under 3 m^2 of roof: leave it to the procedural palette
		let idx = Array.from( { length: n }, ( _, i ) => i );
		// vegetation (trees over the roof) unless most of the roof is green
		const isVeg = i => S[ i * 3 + 1 ] > S[ i * 3 ] * 1.06 && S[ i * 3 + 1 ] > S[ i * 3 + 2 ] * 1.12;
		const veg = idx.filter( isVeg ).length;
		if ( veg / n < 0.65 && n - veg >= 12 ) idx = idx.filter( i => ! isVeg( i ) );
		const lum = i => 0.2126 * S[ i * 3 ] + 0.7152 * S[ i * 3 + 1 ] + 0.0722 * S[ i * 3 + 2 ];
		idx.sort( ( p, q ) => lum( p ) - lum( q ) );
		const lo = Math.floor( idx.length * 0.3 ), hi = Math.max( lo + 1, Math.ceil( idx.length * 0.9 ) );
		let r = 0, g = 0, bl = 0;
		for ( let k = lo; k < hi; k ++ ) { const i = idx[ k ]; r += toLin( S[ i * 3 ] ); g += toLin( S[ i * 3 + 1 ] ); bl += toLin( S[ i * 3 + 2 ] ); }
		const m = hi - lo;
		const R8 = toSrgb( r / m ), G8 = toSrgb( g / m ), B8 = toSrgb( bl / m );
		b.roofRgb = ( R8 << 16 ) | ( G8 << 8 ) | B8;
		have ++;
		stats.r += R8; stats.g += G8; stats.b += B8;

	}
	log( `roof colours: ${have}/${buildings.length} buildings (mean ${Math.round( stats.r / have )},${Math.round( stats.g / have )},${Math.round( stats.b / have )})` );

}
