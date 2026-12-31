// Stage 1: terrain (swissALTI3D, 2 m) resampled to the local frame:
//   near grid  2 m   over [-RT, RT]   (detailed city, streets, water)
//   far grid  16 m   over [-FAR, FAR] (valley sides and hills around Bern, shown with distance fog)
import { R, RT, FAR, log, makeAffine, stacTiles, Mosaic, loadGeoTiffFull } from './common.mjs';

export const STEP = 2; // metres between near height samples
export const FAR_STEP = 16;

export async function loadDtm() {

	const affine = makeAffine();
	const tiles = await stacTiles( 'ch.swisstopo.swissalti3d', 2, affine, FAR + 600 );
	log( 'DTM tiles:', tiles.length );
	const mos = new Mosaic( 2 );
	let k = 0;
	for ( const t of tiles ) {

		const r = await loadGeoTiffFull( t.href );
		mos.add( t.e0, t.n0, r.data, r.w, r.h );
		if ( ++ k % 20 === 0 ) log( `DTM tiles ${k}/${tiles.length}` );

	}
	return { mos, affine };

}

function sampleGrid( mos, affine, half, step, tap = 0 ) {

	const n = Math.round( ( 2 * half ) / step ) + 1;
	const heights = new Float32Array( n * n ); // orthometric LN02 metres, row = z (south ->), col = x (east ->)
	let missing = 0;
	const offs = tap ? [ [ - tap, - tap ], [ tap, - tap ], [ - tap, tap ], [ tap, tap ], [ 0, 0 ] ] : [ [ 0, 0 ] ];
	for ( let j = 0; j < n; j ++ ) {

		for ( let i = 0; i < n; i ++ ) {

			const x = - half + i * step, z = - half + j * step;
			let sum = 0, cnt = 0;
			for ( const [ ox, oz ] of offs ) {

				const [ E, N ] = affine.toLv( x + ox, z + oz );
				const h = mos.bilinear( E, N );
				if ( Number.isFinite( h ) && h > - 100 ) {

					sum += h; cnt ++;

				}

			}
			if ( cnt ) heights[ j * n + i ] = sum / cnt;
			else {

				heights[ j * n + i ] = NaN; missing ++;

			}

		}

	}
	if ( missing ) {

		log( `DTM missing samples (step ${step}):`, missing );
		// fill from the nearest valid sample in the previous cells
		for ( let k = 0; k < heights.length; k ++ ) if ( Number.isNaN( heights[ k ] ) ) heights[ k ] = heights[ k - 1 ] ?? heights[ k + 1 ] ?? 540;

	}
	return { n, heights };

}

export async function buildDtmGrids() {

	const { mos, affine } = await loadDtm();
	const near = sampleGrid( mos, affine, RT, STEP );
	const far = sampleGrid( mos, affine, FAR, FAR_STEP, 5 );
	return { near, far, affine, mosaic: mos, n: near.n };

}
