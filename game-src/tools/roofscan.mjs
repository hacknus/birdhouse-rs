// Dev tool: what stands on the roofs of the two modelled landmarks (Gesellschaftsstrasse 6, ExWi)? Samples the swissSURFACE3D LiDAR
// surface model (0.5 m, cached by the city build) over each roof, writes a colour height image per building (5 m grid, 1 m contours) and lists the blobs
// that rise above the roof (antennas, dishes, plant rooms). The result is copied by hand into src/landmarks3d.js (ROOF_FEATURES).
//   node tools/roofscan.mjs OUTDIR
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { makeAffine, stacTiles, Mosaic, loadGeoTiffFull, log } from './common.mjs';

function png( w, h, raw ) {

	const crcT = new Int32Array( 256 ).map( ( _, n ) => { let c = n; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xedb88320 ^ ( c >>> 1 ) : c >>> 1; return c; } );
	const crc = b => { let c = - 1; for ( const x of b ) c = crcT[ ( c ^ x ) & 255 ] ^ ( c >>> 8 ); return ( c ^ - 1 ) >>> 0; };
	const chunk = ( type, data ) => {

		const len = Buffer.alloc( 4 ); len.writeUInt32BE( data.length );
		const td = Buffer.concat( [ Buffer.from( type ), data ] );
		const c = Buffer.alloc( 4 ); c.writeUInt32BE( crc( td ) );
		return Buffer.concat( [ len, td, c ] );

	};
	const ih = Buffer.alloc( 13 ); ih.writeUInt32BE( w, 0 ); ih.writeUInt32BE( h, 4 ); ih[ 8 ] = 8; ih[ 9 ] = 2;
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', ih ), chunk( 'IDAT', zlib.deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}

const OUT = process.argv[ 2 ] || '.';
const affine = makeAffine();
const tiles = await stacTiles( 'ch.swisstopo.swisssurface3d-raster', 0.5, affine, 250 );
const mos = new Mosaic( 0.5 );
for ( const t of tiles ) {

	const r = await loadGeoTiffFull( t.href );
	mos.add( t.e0, t.n0, r.data, r.w, r.h );

}
// local bounding boxes of the two buildings in the city pack (x east, z south), and the roof bands (local y) that blobs must stand on
const BUILDINGS = {
	g6: { box: [ - 24, 24, - 11, 33 ], roofY: - 18.4, bands: [ [ - 19.2, - 17.6 ], [ - 25.3, - 23.7 ] ] },
	exwi: { box: [ 16, 108, 58, 176 ], roofY: - 16, bands: [ [ - 28.3, - 26.7 ], [ - 17, - 11.5 ] ] },
};
const STEP = 0.5;
// calibration: the middle of the G6 roof (12.25 m deep between its NE and SW walls, 33 m long) is the flat roof at y -18.4 of the pack
const nNE = [ Math.cos( - 50 * Math.PI / 180 ), Math.sin( - 50 * Math.PI / 180 ) ], tNE = [ - nNE[ 1 ], nNE[ 0 ] ];
const calib = [];
for ( let a = - 3; a <= 3; a += 0.5 ) for ( let u = - 6; u <= 14; u += 0.5 ) {

	const x = nNE[ 0 ] * ( - 9.1 + a ) + tNE[ 0 ] * u, z = nNE[ 1 ] * ( - 9.1 + a ) + tNE[ 1 ] * u;
	calib.push( mos.at( ...affine.toLv( x, z ) ) );

}
calib.sort( ( a, c ) => a - c );
const k = - 18.4 - calib[ calib.length >> 1 ];
const res = {};
for ( const [ name, b ] of Object.entries( BUILDINGS ) ) {

	const [ x0, x1, z0, z1 ] = b.box;
	const nx = Math.round( ( x1 - x0 ) / STEP ) + 1, nz = Math.round( ( z1 - z0 ) / STEP ) + 1;
	const h = new Float32Array( nx * nz );
	for ( let j = 0; j < nz; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		const [ E, N ] = affine.toLv( x0 + i * STEP, z0 + j * STEP );
		h[ j * nx + i ] = mos.at( E, N ) + k;

	}
	const hist = new Map();
	for ( const v of h ) if ( Number.isFinite( v ) ) { const q = Math.round( v * 4 ) / 4; hist.set( q, ( hist.get( q ) || 0 ) + 1 ); }
	const peaks = [ ...hist.entries() ].sort( ( a, c ) => c[ 1 ] - a[ 1 ] ).slice( 0, 12 ).map( ( [ v, n ] ) => [ v, n * STEP * STEP ] );
	// image, 4 px per cell, heights coloured over [-34, -4]; the PNG is written by hand (no image library in the toolchain)
	const S = 4, W = nx * S, H = nz * S;
	const raw = Buffer.alloc( ( W * 3 + 1 ) * H );
	for ( let y = 0; y < H; y ++ ) {

		raw[ y * ( W * 3 + 1 ) ] = 0;
		for ( let x = 0; x < W; x ++ ) {

			const v = h[ Math.floor( y / S ) * nx + Math.floor( x / S ) ];
			const t = Number.isFinite( v ) ? Math.max( 0, Math.min( 1, ( v + 34 ) / 30 ) ) : 0;
			const o = y * ( W * 3 + 1 ) + 1 + x * 3;
			// banded colour ramp: 1 m contours
			const band = Number.isFinite( v ) && ( ( v * 2 ) % 2 + 2 ) % 2 < 0.12 ? 0.75 : 1;
			raw[ o ] = 255 * Math.min( 1, t * 2 ) * band; raw[ o + 1 ] = 255 * t * band; raw[ o + 2 ] = 255 * Math.max( 0, 1 - t * 2 ) * band;
			if ( x % ( 10 * S / STEP / 2 ) === 0 || y % ( 10 * S / STEP / 2 ) === 0 ) raw[ o ] = raw[ o + 1 ] = raw[ o + 2 ] = 255; // 5 m grid

		}

	}
	fs.writeFileSync( path.join( OUT, `${name}.png` ), png( W, H, raw ) );
	// relief of the roof: hillshade (light from the north-west) tinted by height above the roof, 8 px per cell
	if ( b.roofY !== undefined ) {

		const S2 = 8, W2 = nx * S2, H2 = nz * S2;
		const raw2 = Buffer.alloc( ( W2 * 3 + 1 ) * H2 );
		const at = ( i, j ) => h[ Math.min( nz - 1, Math.max( 0, j ) ) * nx + Math.min( nx - 1, Math.max( 0, i ) ) ];
		for ( let y = 0; y < H2; y ++ ) {

			raw2[ y * ( W2 * 3 + 1 ) ] = 0;
			for ( let x = 0; x < W2; x ++ ) {

				const i = Math.floor( x / S2 ), j = Math.floor( y / S2 );
				const dx = ( at( i + 1, j ) - at( i - 1, j ) ) / ( 2 * STEP ), dz = ( at( i, j + 1 ) - at( i, j - 1 ) ) / ( 2 * STEP );
				const nl = Math.hypot( dx, dz, 1 );
				const shade = Math.max( 0, ( dx * 0.6 + dz * 0.6 + 1 ) / nl / 1.5 ); // light from -x,-z (north-west)
				const rel = at( i, j ) - b.roofY;
				const o = y * ( W2 * 3 + 1 ) + 1 + x * 3;
				const t = Math.max( 0, Math.min( 1, rel / 4 ) );
				let r = 255 * shade, g = 255 * shade, bl = 255 * shade;
				if ( rel > 0.3 ) { r = Math.min( 255, r * 0.5 + 255 * t ); g *= 0.6; bl *= 0.4; } // above the roof: red
				if ( rel < - 0.6 ) { r *= 0.35; g *= 0.45; bl = Math.min( 255, bl * 0.6 + 90 ); } // below the roof: blue
				if ( x % ( 5 / STEP * S2 ) === 0 || y % ( 5 / STEP * S2 ) === 0 ) { r = 0; g = 200; bl = 0; } // 5 m grid
				raw2[ o ] = r; raw2[ o + 1 ] = g; raw2[ o + 2 ] = bl;

			}

		}
		fs.writeFileSync( path.join( OUT, `${name}_relief.png` ), png( W2, H2, raw2 ) );

	}
	res[ name ] = { nx, nz, x0, z0, peaks, h, bands: b.bands };

}
log( 'k (local y = LN02 + k):', k.toFixed( 2 ) );
// blobs: cells higher than the 3x3 m neighbourhood median by more than 0.6 m, connected, smaller than 40 m^2
for ( const [ name, r ] of Object.entries( res ) ) {

	const { nx, nz, h } = r;
	const W = 6; // half window in cells (3 m)
	const base = new Float32Array( nx * nz );
	for ( let j = 0; j < nz; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		const vals = [];
		for ( let dj = - W; dj <= W; dj += 2 ) for ( let di = - W; di <= W; di += 2 ) {

			const ii = i + di, jj = j + dj;
			if ( ii >= 0 && jj >= 0 && ii < nx && jj < nz && Number.isFinite( h[ jj * nx + ii ] ) ) vals.push( h[ jj * nx + ii ] );

		}
		vals.sort( ( a, c ) => a - c );
		base[ j * nx + i ] = vals.length ? vals[ Math.floor( vals.length / 2 ) ] : NaN;

	}
	const seen = new Uint8Array( nx * nz );
	const blobs = [];
	for ( let s = 0; s < nx * nz; s ++ ) {

		if ( seen[ s ] || ! ( h[ s ] - base[ s ] > 0.6 ) || ! r.bands.some( ( [ a, c ] ) => base[ s ] > a && base[ s ] < c ) ) continue;
		const stack = [ s ], cells = [];
		seen[ s ] = 1;
		while ( stack.length ) {

			const c = stack.pop();
			cells.push( c );
			const ci = c % nx, cj = ( c - ci ) / nx;
			for ( const [ di, dj ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				const ii = ci + di, jj = cj + dj;
				if ( ii < 0 || jj < 0 || ii >= nx || jj >= nz ) continue;
				const q = jj * nx + ii;
				if ( ! seen[ q ] && h[ q ] - base[ q ] > 0.4 ) { seen[ q ] = 1; stack.push( q ); }

			}

		}
		const area = cells.length * STEP * STEP;
		if ( area > 40 ) continue;
		let sx = 0, sz = 0, top = - Infinity, foot = 0;
		let mi = Infinity, ma = - Infinity, mj = Infinity, mb = - Infinity;
		for ( const c of cells ) {

			const ci = c % nx, cj = ( c - ci ) / nx;
			sx += ci; sz += cj; top = Math.max( top, h[ c ] ); foot += base[ c ];
			mi = Math.min( mi, ci ); ma = Math.max( ma, ci ); mj = Math.min( mj, cj ); mb = Math.max( mb, cj );

		}
		foot /= cells.length;
		blobs.push( {
			x: + ( r.x0 + sx / cells.length * STEP ).toFixed( 2 ), z: + ( r.z0 + sz / cells.length * STEP ).toFixed( 2 ),
			area, sizeX: ( ma - mi + 1 ) * STEP, sizeZ: ( mb - mj + 1 ) * STEP,
			baseY: + foot.toFixed( 2 ), topY: + top.toFixed( 2 ), rise: + ( top - foot ).toFixed( 2 ),
		} );

	}
	blobs.sort( ( a, c ) => c.rise - a.rise );
	console.log( name, 'levels (y, m^2):', JSON.stringify( r.peaks.slice( 0, 8 ) ) );
	for ( const bl of blobs.filter( b => b.area >= 0.5 || b.rise > 1 ) ) console.log( '  ', JSON.stringify( bl ) );

}
