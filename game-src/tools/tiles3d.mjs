// Minimal 3D Tiles 1.1 walker (OBB boxes in ECEF) used by the build tools.
export const BASE_UA = { 'user-agent': 'birdhouse-game-build/1.0' };

function obbDistance( box, p ) {

	const c = box.slice( 0, 3 );
	const ax = [ box.slice( 3, 6 ), box.slice( 6, 9 ), box.slice( 9, 12 ) ];
	const d = [ p[ 0 ] - c[ 0 ], p[ 1 ] - c[ 1 ], p[ 2 ] - c[ 2 ] ];
	let s = 0;
	for ( const a of ax ) {

		const len = Math.hypot( ...a );
		const t = ( d[ 0 ] * a[ 0 ] + d[ 1 ] * a[ 1 ] + d[ 2 ] * a[ 2 ] ) / len;
		const over = Math.abs( t ) - len;
		if ( over > 0 ) s += over * over;

	}
	return Math.sqrt( s );

}

/** Collect leaf content URIs of tiles within `radius` metres of the ECEF point. */
function toGeo( P ) {

	const a = 6378137, f = 1 / 298.257223563, e2 = f * ( 2 - f );
	const lon = Math.atan2( P[ 1 ], P[ 0 ] );
	const p = Math.hypot( P[ 0 ], P[ 1 ] );
	let lat = Math.atan2( P[ 2 ], p * ( 1 - e2 ) ), h = 0;
	for ( let i = 0; i < 6; i ++ ) {

		const N = a / Math.sqrt( 1 - e2 * Math.sin( lat ) ** 2 );
		h = p / Math.cos( lat ) - N;
		lat = Math.atan2( P[ 2 ], p * ( 1 - e2 * N / ( N + h ) ) );

	}
	return [ lon, lat, h ];

}

/** true when the tile's bounding volume may be within `radius` of the point */
function near( bv, P, radius ) {

	if ( bv.box ) return obbDistance( bv.box, P ) <= radius;
	if ( bv.sphere ) return Math.hypot( P[ 0 ] - bv.sphere[ 0 ], P[ 1 ] - bv.sphere[ 1 ], P[ 2 ] - bv.sphere[ 2 ] ) <= bv.sphere[ 3 ] + radius;
	if ( bv.region ) {

		const [ w, s, e, n ] = bv.region;
		const [ lon, lat ] = toGeo( P );
		const dLat = radius / 6371000, dLon = radius / ( 6371000 * Math.cos( lat ) );
		return lon >= w - dLon && lon <= e + dLon && lat >= s - dLat && lat <= n + dLat;

	}
	return true;

}

export async function collectLeaves( rootUrl, centerEcef, radius, log = () => {} ) {

	const out = [];
	async function walkTileset( url ) {

		const res = await fetch( url, { headers: BASE_UA } );
		if ( ! res.ok ) throw new Error( `${res.status} ${url}` );
		const ts = await res.json();
		const base = url.slice( 0, url.lastIndexOf( '/' ) + 1 );
		await walk( ts.root, base );

	}
	async function walk( tile, base ) {

		const bv = tile.boundingVolume;
		if ( bv && ! near( bv, centerEcef, radius ) ) return;
		const uri = tile.content?.uri;
		const kids = tile.children || [];
		if ( uri && uri.endsWith( '.json' ) ) {

			await walkTileset( new URL( uri, base ).href );
			return;

		}
		// ADD refinement: every level carries its own (non-duplicated) content, keep all of it
		if ( uri ) out.push( new URL( uri, base ).href );
		for ( const k of kids ) await walk( k, base );

	}
	await walkTileset( rootUrl );
	log( `collected ${out.length} tiles` );
	return out;

}
