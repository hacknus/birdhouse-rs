// Shared helpers for the city-pack build tools (Node >= 20).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fromArrayBuffer, fromUrl } from 'geotiff';
import { LocalFrame, wgs84ToLv95 } from '../src/geo.js';

export const HERE = path.dirname( fileURLToPath( import.meta.url ) );
export const CACHE = path.join( HERE, '..', '.cache' );
export const OUT = path.join( HERE, '..', '..', 'assets', 'game', 'city' );
export const UA = { 'user-agent': 'birdhouse-game-build/1.0 (open data city pack)' };
fs.mkdirSync( CACHE, { recursive: true } );
fs.mkdirSync( OUT, { recursive: true } );

const cfg = JSON.parse( fs.readFileSync( path.join( HERE, '..', '..', 'assets', 'game', 'birdhouse_config.json' ), 'utf8' ) );
export const HOUSE = { lat: cfg.location.lat, lon: cfg.location.lon, ellipsoidH: cfg.localOrigin.ellipsoidHeightM };
export const R = Number( process.env.CITY_RADIUS || 1050 ); // half-size of the detailed square region (buildings, trees, streets) in metres
export const RT = Math.ceil( ( R + 200 ) / 64 ) * 64; // half-size of the 2 m terrain grid (a multiple of the 128 m terrain chunk)
export const FAR = Number( process.env.CITY_FAR || 4000 ); // half-size of the coarse terrain ring
export const frame = new LocalFrame( HOUSE.lat, HOUSE.lon, HOUSE.ellipsoidH );

export function log( ...a ) {

	console.log( new Date().toISOString().slice( 11, 19 ), ...a );

}

export async function cachedFetch( url, { json = false, init = {}, key = null } = {} ) {

	const name = ( key || crypto.createHash( 'sha1' ).update( url + JSON.stringify( init.body || '' ) ).digest( 'hex' ) ) + ( json ? '.json' : '.bin' );
	const file = path.join( CACHE, name );
	if ( fs.existsSync( file ) ) {

		const b = fs.readFileSync( file );
		return json ? JSON.parse( b.toString( 'utf8' ) ) : new Uint8Array( b );

	}
	for ( let attempt = 0; attempt < 4; attempt ++ ) {

		const res = await fetch( url, { ...init, headers: { ...UA, ...( init.headers || {} ) } } );
		if ( res.ok ) {

			const buf = new Uint8Array( await res.arrayBuffer() );
			fs.writeFileSync( file, buf );
			return json ? JSON.parse( Buffer.from( buf ).toString( 'utf8' ) ) : buf;

		}
		if ( res.status === 429 || res.status >= 500 ) {

			await new Promise( r => setTimeout( r, 4000 * ( attempt + 1 ) ) );
			continue;

		}
		throw new Error( `${res.status} ${url}` );

	}
	throw new Error( `giving up on ${url}` );

}

/** local (x east, z south) -> LV95 [E, N] */
export function localToLv95( x, z ) {

	const g = frame.localToGeodetic( { x, y: 0, z } );
	const r = wgs84ToLv95( g.lat, g.lon );
	return [ r.e, r.n ];

}

/** affine approximation local -> LV95 (accurate to a few cm over 1.5 km); returns {toLv(x,z), toLocal(E,N)} */
export function makeAffine() {

	const o = localToLv95( 0, 0 ), e = localToLv95( 1000, 0 ), n = localToLv95( 0, - 1000 );
	// E = o.E + a*x + b*(-z) ; N = o.N + c*x + d*(-z)
	const a = ( e[ 0 ] - o[ 0 ] ) / 1000, c = ( e[ 1 ] - o[ 1 ] ) / 1000;
	const b = ( n[ 0 ] - o[ 0 ] ) / 1000, d = ( n[ 1 ] - o[ 1 ] ) / 1000;
	const det = a * d - b * c;
	return {
		origin: o,
		toLv: ( x, z ) => [ o[ 0 ] + a * x + b * - z, o[ 1 ] + c * x + d * - z ],
		toLocal: ( E, N ) => {

			const dE = E - o[ 0 ], dN = N - o[ 1 ];
			const x = ( d * dE - b * dN ) / det, y = ( - c * dE + a * dN ) / det;
			return [ x, - y ];

		},
	};

}

/** STAC lookup of 1 km tiles that cover the square [-radius, radius] around the origin (paged). */
export async function stacTiles( collection, gsd, affine, radius = R ) {

	const corners = [ [ - radius, - radius ], [ radius, - radius ], [ - radius, radius ], [ radius, radius ] ].map( ( [ x, z ] ) => {

		const g = frame.localToGeodetic( { x, y: 0, z } );
		return [ g.lon, g.lat ];

	} );
	const bbox = [ Math.min( ...corners.map( c => c[ 0 ] ) ), Math.min( ...corners.map( c => c[ 1 ] ) ), Math.max( ...corners.map( c => c[ 0 ] ) ), Math.max( ...corners.map( c => c[ 1 ] ) ) ];
	let url = `https://data.geo.admin.ch/api/stac/v0.9/collections/${collection}/items?bbox=${bbox.map( v => v.toFixed( 5 ) ).join( ',' )}&limit=100`;
	const features = [];
	for ( let page = 0; url && page < 20; page ++ ) {

		const j = await cachedFetch( url, { json: true } );
		features.push( ...j.features );
		const next = ( j.links || [] ).find( l => l.rel === 'next' );
		url = next ? next.href : null;

	}
	const out = [];
	for ( const f of features ) {

		const asset = Object.entries( f.assets ).find( ( [ k, a ] ) => k.endsWith( '.tif' ) && Number( a[ 'eo:gsd' ] ) === gsd );
		if ( ! asset ) continue;
		const m = f.id.match( /(\d{4})-(\d{4})$/ );
		out.push( { id: f.id, href: asset[ 1 ].href, e0: Number( m[ 1 ] ) * 1000, n0: Number( m[ 2 ] ) * 1000, year: Number( f.id.match( /_(\d{4})_/ )[ 1 ] ) } );

	}
	// several vintages of the same km tile: keep the newest
	const best = new Map();
	for ( const t of out ) {

		const k = `${t.e0},${t.n0}`;
		if ( ! best.has( k ) || best.get( k ).year < t.year ) best.set( k, t );

	}
	return [ ...best.values() ];

}

/** A mosaic of 1 km GeoTIFF tiles (LV95) with bilinear sampling. */
export class Mosaic {

	constructor( gsd ) {

		this.gsd = gsd;
		this.tiles = new Map(); // key "e0,n0" -> {data,w,h}

	}

	add( e0, n0, data, w, h ) {

		this.tiles.set( `${e0},${n0}`, { data, w, h } );

	}

	/** nearest-pixel value at LV95 coordinates, NaN when missing */
	at( E, N ) {

		const e0 = Math.floor( E / 1000 ) * 1000, n0 = Math.floor( N / 1000 ) * 1000;
		const t = this.tiles.get( `${e0},${n0}` );
		if ( ! t ) return NaN;
		// raster rows run north -> south; pixel (0,0) is the top-left corner (e0, n0+1000)
		const px = ( E - e0 ) / this.gsd - 0.5, py = ( n0 + 1000 - N ) / this.gsd - 0.5;
		const ix = Math.min( t.w - 1, Math.max( 0, Math.round( px ) ) ), iy = Math.min( t.h - 1, Math.max( 0, Math.round( py ) ) );
		return t.data[ iy * t.w + ix ];

	}

	bilinear( E, N ) {

		const g = this.gsd;
		const e0 = Math.floor( E / 1000 ) * 1000, n0 = Math.floor( N / 1000 ) * 1000;
		const t = this.tiles.get( `${e0},${n0}` );
		if ( ! t ) return NaN;
		const px = ( E - e0 ) / g - 0.5, py = ( n0 + 1000 - N ) / g - 0.5;
		const x0 = Math.floor( px ), y0 = Math.floor( py );
		const fx = px - x0, fy = py - y0;
		const get = ( x, y ) => t.data[ Math.min( t.h - 1, Math.max( 0, y ) ) * t.w + Math.min( t.w - 1, Math.max( 0, x ) ) ];
		const a = get( x0, y0 ), b = get( x0 + 1, y0 ), c = get( x0, y0 + 1 ), d = get( x0 + 1, y0 + 1 );
		return ( a * ( 1 - fx ) + b * fx ) * ( 1 - fy ) + ( c * ( 1 - fx ) + d * fx ) * fy;

	}

}

export async function loadGeoTiffFull( href ) {

	const buf = await cachedFetch( href );
	const tiff = await fromArrayBuffer( buf.buffer.slice( buf.byteOffset, buf.byteOffset + buf.byteLength ) );
	const img = await tiff.getImage();
	const [ data ] = await img.readRasters( { interleave: false } );
	return { data: Float32Array.from( data ), w: img.getWidth(), h: img.getHeight() };

}

export { fromUrl };
