// Packs the two car meshes exported by tools/train/convert.py (Blender) into the compact binary the game embeds
// (src/models/rabe523.bin): int16 positions per car (min + extent in the header), one palette index per vertex, uint16 / uint32
// indices; normals are recomputed at load. The source model: "RABe523" by hotdoghans (Sketchfab), CC BY 4.0.
//   blender -b --factory-startup --python tools/train/convert.py -- ../docs/train_cad/rabe523.glb /tmp/rabe.glb 0.25
//   node tools/train/pack-train.mjs /tmp/rabe.glb src/models/rabe523.bin
import { NodeIO } from '@gltf-transform/core';
import fs from 'fs';

const [ src, out ] = process.argv.slice( 2 );
const doc = await new NodeIO().read( src );
const palette = [], palKey = new Map();
const cars = [];
for ( const node of doc.getRoot().listNodes() ) {

	const mesh = node.getMesh();
	if ( ! mesh ) continue;
	const prim = mesh.listPrimitives()[ 0 ];
	const pos = prim.getAttribute( 'POSITION' ), col = prim.getAttribute( 'COLOR_0' ), idx = prim.getIndices();
	const n = pos.getCount();
	const mn = [ Infinity, Infinity, Infinity ], mx = [ - Infinity, - Infinity, - Infinity ], v = [ 0, 0, 0, 0 ];
	for ( let i = 0; i < n; i ++ ) {

		pos.getElement( i, v );
		for ( let k = 0; k < 3; k ++ ) { mn[ k ] = Math.min( mn[ k ], v[ k ] ); mx[ k ] = Math.max( mx[ k ], v[ k ] ); }

	}
	const ext = mx.map( ( m, k ) => Math.max( 1e-6, m - mn[ k ] ) );
	const qp = new Int16Array( n * 3 ), ci = new Uint8Array( n );
	for ( let i = 0; i < n; i ++ ) {

		pos.getElement( i, v );
		for ( let k = 0; k < 3; k ++ ) qp[ i * 3 + k ] = Math.round( ( v[ k ] - mn[ k ] ) / ext[ k ] * 65535 ) - 32768;
		col.getElement( i, v );
		const key = v.slice( 0, 3 ).map( c => c.toFixed( 3 ) ).join( ',' );
		if ( ! palKey.has( key ) ) { palKey.set( key, palette.length ); palette.push( v.slice( 0, 3 ) ); }
		ci[ i ] = palKey.get( key );

	}
	const ia = idx.getArray();
	cars.push( { name: node.getName(), mn, ext, qp, ci, idx: n < 65536 ? Uint16Array.from( ia ) : Uint32Array.from( ia ) } );
	console.log( node.getName(), 'verts', n, 'tris', ia.length / 3 );

}
if ( palette.length > 255 ) throw new Error( 'palette too large' );
const pad4 = b => ( 4 - ( b % 4 ) ) % 4;
const parts = [];
const head = new DataView( new ArrayBuffer( 12 + palette.length * 12 ) );
head.setUint32( 0, 0x314e5254, true ); // 'TRN1'
head.setUint32( 4, cars.length, true );
head.setUint32( 8, palette.length, true );
palette.forEach( ( c, i ) => c.forEach( ( x, k ) => head.setFloat32( 12 + i * 12 + k * 4, x, true ) ) );
parts.push( new Uint8Array( head.buffer ) );
for ( const c of cars ) {

	const h = new DataView( new ArrayBuffer( 16 + 24 + 12 ) );
	const nm = Buffer.from( c.name.padEnd( 16, '\0' ).slice( 0, 16 ), 'ascii' );
	for ( let i = 0; i < 16; i ++ ) h.setUint8( i, nm[ i ] );
	c.mn.forEach( ( x, k ) => h.setFloat32( 16 + k * 4, x, true ) );
	c.ext.forEach( ( x, k ) => h.setFloat32( 28 + k * 4, x, true ) );
	h.setUint32( 40, c.ci.length, true );
	h.setUint32( 44, c.idx.length, true );
	h.setUint32( 48, c.idx.BYTES_PER_ELEMENT, true );
	parts.push( new Uint8Array( h.buffer ) );
	for ( const a of [ c.qp, c.ci, c.idx ] ) {

		const b = new Uint8Array( a.buffer, a.byteOffset, a.byteLength );
		parts.push( b, new Uint8Array( pad4( b.byteLength ) ) );

	}

}
const total = parts.reduce( ( s, p ) => s + p.byteLength, 0 );
const buf = Buffer.concat( parts.map( p => Buffer.from( p.buffer, p.byteOffset, p.byteLength ) ), total );
fs.writeFileSync( out, buf );
console.log( 'wrote', out, buf.length, 'bytes, palette', palette.length );
