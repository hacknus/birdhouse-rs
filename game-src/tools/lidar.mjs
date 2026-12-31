// Streaming reader for the swissSURFACE3D point cloud (classified LiDAR, LAS 1.4 inside a zip, one 1 km tile per file).
// The zip is inflated on the fly and only the points inside a box are kept, so a 600 MB LAS never has to sit on disk or in memory.
import zlib from 'zlib';

/** byte offset of the (single) member's data and its compression method */
function zipMember( buf ) {

	const dv = new DataView( buf.buffer, buf.byteOffset, buf.byteLength );
	if ( dv.getUint32( 0, true ) !== 0x04034b50 ) throw new Error( 'not a zip file' );
	const method = dv.getUint16( 8, true );
	const nameLen = dv.getUint16( 26, true ), extraLen = dv.getUint16( 28, true );
	return { start: 30 + nameLen + extraLen, method };

}

function parseHeader( b ) {

	const dv = new DataView( b.buffer, b.byteOffset, b.byteLength );
	if ( String.fromCharCode( b[ 0 ], b[ 1 ], b[ 2 ], b[ 3 ] ) !== 'LASF' ) throw new Error( 'not a LAS file' );
	const minor = b[ 25 ];
	const h = {
		minor,
		offset: dv.getUint32( 96, true ),
		format: b[ 104 ] & 0x3f,
		recLen: dv.getUint16( 105, true ),
		count: dv.getUint32( 107, true ),
		scale: [ dv.getFloat64( 131, true ), dv.getFloat64( 139, true ), dv.getFloat64( 147, true ) ],
		off: [ dv.getFloat64( 155, true ), dv.getFloat64( 163, true ), dv.getFloat64( 171, true ) ],
	};
	if ( minor >= 4 && h.count === 0 ) h.count = Number( dv.getBigUint64( 247, true ) );
	return h;

}

/**
 * Read the points of a zipped LAS tile that fall in the LV95 box [e0, e1] x [n0, n1].
 * Returns { header, n, E, N, H (Float64Array, LV95 / LN02), cls, ret (return number << 4 | number of returns), intensity, rgb (or null) }.
 */
export function readLasZip( zipBuf, box ) {

	const { start, method } = zipMember( zipBuf );
	if ( method !== 8 && method !== 0 ) throw new Error( `zip method ${method} not supported` );
	const data = zipBuf.subarray( start );
	const raw = method === 0 ? data : zlib.inflateRawSync( data, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 2 ** 32 - 1 } );
	const h = parseHeader( raw );
	const modern = h.format >= 6;
	const clsAt = modern ? 16 : 15, retAt = 14;
	const rgbAt = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 }[ h.format ];
	const dv = new DataView( raw.buffer, raw.byteOffset, raw.byteLength );
	const cap = 1 << 20;
	let E = new Float64Array( cap ), N = new Float64Array( cap ), H = new Float64Array( cap );
	let cls = new Uint8Array( cap ), ret = new Uint8Array( cap ), inten = new Uint16Array( cap ), rgb = rgbAt ? new Uint8Array( cap * 3 ) : null;
	let n = 0;
	const grow = () => {

		const c2 = E.length * 2;
		const g = ( A, k = 1 ) => { const B = new A.constructor( c2 * k ); B.set( A ); return B; };
		E = g( E ); N = g( N ); H = g( H ); cls = g( cls ); ret = g( ret ); inten = g( inten ); if ( rgb ) rgb = g( rgb, 3 );

	};
	const [ sx, sy, sz ] = h.scale, [ ox, oy, oz ] = h.off;
	const total = Math.min( h.count, Math.floor( ( raw.length - h.offset ) / h.recLen ) );
	for ( let i = 0; i < total; i ++ ) {

		const p = h.offset + i * h.recLen;
		const e = dv.getInt32( p, true ) * sx + ox;
		if ( e < box.e0 || e > box.e1 ) continue;
		const nn = dv.getInt32( p + 4, true ) * sy + oy;
		if ( nn < box.n0 || nn > box.n1 ) continue;
		if ( n >= E.length ) grow();
		E[ n ] = e; N[ n ] = nn; H[ n ] = dv.getInt32( p + 8, true ) * sz + oz;
		inten[ n ] = dv.getUint16( p + 12, true );
		const rb = raw[ p + retAt ];
		ret[ n ] = modern ? ( ( rb & 15 ) << 4 ) | ( rb >> 4 ) : ( ( rb & 7 ) << 4 ) | ( ( rb >> 3 ) & 7 );
		cls[ n ] = modern ? raw[ p + clsAt ] : raw[ p + clsAt ] & 31;
		if ( rgb ) for ( let k = 0; k < 3; k ++ ) rgb[ n * 3 + k ] = dv.getUint16( p + rgbAt + k * 2, true ) >> 8;
		n ++;

	}
	return { header: h, n, E: E.subarray( 0, n ), N: N.subarray( 0, n ), H: H.subarray( 0, n ), cls: cls.subarray( 0, n ), ret: ret.subarray( 0, n ), intensity: inten.subarray( 0, n ), rgb: rgb ? rgb.subarray( 0, n * 3 ) : null };

}
