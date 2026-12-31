// Minimal PNG reader / writer (8-bit, non-interlaced; colour types 0, 2, 3, 4, 6) for the orthophoto stage: no dependencies.
import zlib from 'node:zlib';

export function decodePng( buf ) {

	const b = Buffer.from( buf );
	if ( b.readUInt32BE( 0 ) !== 0x89504e47 ) throw new Error( 'not a PNG' );
	let pos = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0, plte = null, trns = null;
	const idat = [];
	while ( pos < b.length ) {

		const len = b.readUInt32BE( pos ), type = b.toString( 'latin1', pos + 4, pos + 8 ), data = b.subarray( pos + 8, pos + 8 + len );
		if ( type === 'IHDR' ) { w = data.readUInt32BE( 0 ); h = data.readUInt32BE( 4 ); depth = data[ 8 ]; ctype = data[ 9 ]; interlace = data[ 12 ]; }
		else if ( type === 'PLTE' ) plte = data;
		else if ( type === 'tRNS' ) trns = data;
		else if ( type === 'IDAT' ) idat.push( data );
		else if ( type === 'IEND' ) break;
		pos += 12 + len;

	}
	if ( depth !== 8 || interlace ) throw new Error( `unsupported PNG (depth ${depth}, interlace ${interlace})` );
	const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ ctype ];
	const raw = zlib.inflateSync( Buffer.concat( idat ) );
	const stride = w * ch, out = new Uint8Array( w * h * 4 );
	let prev = new Uint8Array( stride ), cur = new Uint8Array( stride );
	let p = 0;
	for ( let y = 0; y < h; y ++ ) {

		const f = raw[ p ++ ];
		for ( let i = 0; i < stride; i ++ ) {

			const x = raw[ p ++ ], a = i >= ch ? cur[ i - ch ] : 0, up = prev[ i ], c = i >= ch ? prev[ i - ch ] : 0;
			let v;
			if ( f === 0 ) v = x;
			else if ( f === 1 ) v = x + a;
			else if ( f === 2 ) v = x + up;
			else if ( f === 3 ) v = x + ( ( a + up ) >> 1 );
			else {

				const pp = a + up - c, pa = Math.abs( pp - a ), pb = Math.abs( pp - up ), pc = Math.abs( pp - c );
				v = x + ( pa <= pb && pa <= pc ? a : pb <= pc ? up : c );

			}
			cur[ i ] = v & 255;

		}
		for ( let x = 0; x < w; x ++ ) {

			const o = ( y * w + x ) * 4;
			if ( ctype === 6 ) { out[ o ] = cur[ x * 4 ]; out[ o + 1 ] = cur[ x * 4 + 1 ]; out[ o + 2 ] = cur[ x * 4 + 2 ]; out[ o + 3 ] = cur[ x * 4 + 3 ]; }
			else if ( ctype === 2 ) { out[ o ] = cur[ x * 3 ]; out[ o + 1 ] = cur[ x * 3 + 1 ]; out[ o + 2 ] = cur[ x * 3 + 2 ]; out[ o + 3 ] = 255; }
			else if ( ctype === 0 ) { out[ o ] = out[ o + 1 ] = out[ o + 2 ] = cur[ x ]; out[ o + 3 ] = 255; }
			else if ( ctype === 4 ) { out[ o ] = out[ o + 1 ] = out[ o + 2 ] = cur[ x * 2 ]; out[ o + 3 ] = cur[ x * 2 + 1 ]; }
			else { const i = cur[ x ]; out[ o ] = plte[ i * 3 ]; out[ o + 1 ] = plte[ i * 3 + 1 ]; out[ o + 2 ] = plte[ i * 3 + 2 ]; out[ o + 3 ] = trns && i < trns.length ? trns[ i ] : 255; }

		}
		[ prev, cur ] = [ cur, prev ];

	}
	return { w, h, data: out };

}

const CRC = ( () => { const t = new Uint32Array( 256 ); for ( let n = 0; n < 256; n ++ ) { let c = n; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xedb88320 ^ ( c >>> 1 ) : c >>> 1; t[ n ] = c >>> 0; } return t; } )();
function crc32( buf ) { let c = 0xffffffff; for ( let i = 0; i < buf.length; i ++ ) c = CRC[ ( c ^ buf[ i ] ) & 255 ] ^ ( c >>> 8 ); return ( c ^ 0xffffffff ) >>> 0; }

/** RGBA (Uint8Array, w*h*4) -> PNG buffer; used for debug overlays */
export function encodePng( w, h, rgba ) {

	const raw = Buffer.alloc( ( w * 4 + 1 ) * h );
	for ( let y = 0; y < h; y ++ ) { raw[ y * ( w * 4 + 1 ) ] = 0; Buffer.from( rgba.buffer, rgba.byteOffset + y * w * 4, w * 4 ).copy( raw, y * ( w * 4 + 1 ) + 1 ); }
	const chunk = ( type, data ) => { const len = Buffer.alloc( 4 ); len.writeUInt32BE( data.length ); const td = Buffer.concat( [ Buffer.from( type, 'latin1' ), data ] ); const crc = Buffer.alloc( 4 ); crc.writeUInt32BE( crc32( td ) ); return Buffer.concat( [ len, td, crc ] ); };
	const ihdr = Buffer.alloc( 13 ); ihdr.writeUInt32BE( w, 0 ); ihdr.writeUInt32BE( h, 4 ); ihdr[ 8 ] = 8; ihdr[ 9 ] = 6;
	return Buffer.concat( [ Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] ), chunk( 'IHDR', ihdr ), chunk( 'IDAT', zlib.deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}
