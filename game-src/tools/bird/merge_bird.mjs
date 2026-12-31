// Puts the mesh that tools/bird/make_bird.py exported into the original model file, leaving its skeleton, skin (inverse bind
// matrices), node defaults and the six clips exactly as they are (the game reads its poses from them, see src/birdmodel.js).
//   node tools/bird/merge_bird.mjs src/models/great_tit_animundo.glb /tmp/new_raw.glb src/models/great_tit.glb
// The joints of the new mesh are matched by bone name; the attributes are packed (colours and weights as normalized bytes, uv as
// normalized shorts) to keep the file small.
import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';

const [ OLD, NEW, OUT ] = process.argv.slice( 2 );
const io = new NodeIO().registerExtensions( [ EXTTextureWebP, KHRMeshQuantization ] );
const A = await io.read( OLD ), B = await io.read( NEW );
const aRoot = A.getRoot(), bRoot = B.getRoot();
const aNode = aRoot.listNodes().find( n => n.getMesh() && n.getSkin() );
const bNode = bRoot.listNodes().find( n => n.getMesh() && n.getSkin() );
const aJoints = aNode.getSkin().listJoints().map( j => j.getName() );
const bJoints = bNode.getSkin().listJoints().map( j => j.getName() );
const remap = bJoints.map( n => aJoints.indexOf( n ) );
if ( remap.some( i => i < 0 ) ) throw new Error( 'joint names differ: ' + bJoints.join() + ' vs ' + aJoints.join() );
const near = ( a, b ) => a.every( ( v, i ) => Math.abs( v - b[ i ] ) < 1e-5 );
for ( const n of [ 'getTranslation', 'getRotation', 'getScale' ] ) if ( ! near( aNode[ n ](), bNode[ n ]() ) ) throw new Error( 'mesh node transform differs: ' + n );
// the bind pose of both files has to be the same for the positions to fit the old inverse bind matrices
// (Blender may re-orient the bone frames, so only the joint origins are compared: the translation of the inverted matrix)
const aIBM = aNode.getSkin().getInverseBindMatrices().getArray(), bIBM = bNode.getSkin().getInverseBindMatrices().getArray();
function origin( m, j ) {

	// m is column-major; for a rigid matrix [R t] the inverse translation is -R^T t
	const o = 16 * j, R = ( r, c ) => m[ o + c * 4 + r ], t = [ m[ o + 12 ], m[ o + 13 ], m[ o + 14 ] ];
	return [ 0, 1, 2 ].map( c => - ( R( 0, c ) * t[ 0 ] + R( 1, c ) * t[ 1 ] + R( 2, c ) * t[ 2 ] ) );

}
let worst = 0;
for ( let j = 0; j < bJoints.length; j ++ ) {

	const pa = origin( aIBM, remap[ j ] ), pb = origin( bIBM, j );
	worst = Math.max( worst, Math.hypot( pa[ 0 ] - pb[ 0 ], pa[ 1 ] - pb[ 1 ], pa[ 2 ] - pb[ 2 ] ) );

}
if ( worst > 2e-4 ) throw new Error( 'bind pose differs: joint origins up to ' + worst.toFixed( 5 ) + ' m apart' );

const aMesh = aNode.getMesh();
const buffer = aRoot.listBuffers()[ 0 ];
for ( const p of aMesh.listPrimitives() ) {

	for ( const acc of p.listAttributes() ) acc.dispose();
	p.getIndices()?.dispose();
	const m = p.getMaterial();
	aMesh.removePrimitive( p );
	p.dispose();
	if ( m && m.listParents().length <= 1 ) m.dispose();

}

function packed( sem, acc ) {

	const arr = acc.getArray(), type = acc.getType();
	const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[ type ];
	if ( sem === 'JOINTS_0' ) return { type, arr: Uint8Array.from( arr, v => remap[ v ] ), norm: false };
	if ( sem === 'WEIGHTS_0' ) {

		// normalized bytes, rounded so that every vertex sums to exactly 255
		const out = new Uint8Array( arr.length );
		const n = acc.getNormalized() ? ( arr instanceof Uint8Array ? 255 : arr instanceof Uint16Array ? 65535 : 1 ) : 1;
		for ( let i = 0; i < arr.length; i += 4 ) {

			const w = [ 0, 1, 2, 3 ].map( k => arr[ i + k ] / n );
			const s = w.reduce( ( a, b ) => a + b, 0 ) || 1;
			const q = w.map( x => Math.round( x / s * 255 ) );
			let d = 255 - q.reduce( ( a, b ) => a + b, 0 );
			const big = q.indexOf( Math.max( ...q ) );
			q[ big ] += d;
			for ( let k = 0; k < 4; k ++ ) out[ i + k ] = q[ k ];

		}
		return { type, arr: out, norm: true };

	}
	if ( sem === 'COLOR_0' ) {

		// linear colour, three normalized bytes would band in the dark plumage: normalized shorts
		const src = acc.getNormalized() ? Array.from( arr, v => v / ( arr instanceof Uint8Array ? 255 : 65535 ) ) : arr;
		const out = new Uint16Array( ( arr.length / comps ) * 3 );
		for ( let i = 0, j = 0; i < src.length; i += comps, j += 3 ) for ( let k = 0; k < 3; k ++ ) out[ j + k ] = Math.round( Math.min( 1, Math.max( 0, src[ i + k ] ) ) * 65535 );
		return { type: 'VEC3', arr: out, norm: true };

	}
	if ( sem === 'NORMAL' ) return { type, arr: Int8Array.from( arr, v => Math.round( Math.max( - 1, Math.min( 1, v ) ) * 127 ) ), norm: true }; // KHR_mesh_quantization
	if ( sem === 'TEXCOORD_0' && ! acc.getNormalized() ) return { type, arr: Uint16Array.from( arr, v => Math.round( Math.min( 1, Math.max( 0, v ) ) * 65535 ) ), norm: true };
	return { type, arr: arr.slice(), norm: acc.getNormalized() };

}

A.createExtension( KHRMeshQuantization ).setRequired( true );
if ( bRoot.listTextures().some( t => t.getMimeType() === 'image/webp' ) ) A.createExtension( EXTTextureWebP ).setRequired( true );
const textures = new Map();
function copyTexture( t ) {

	if ( ! t ) return null;
	if ( textures.has( t ) ) return textures.get( t );
	const n = A.createTexture( t.getName() ).setImage( t.getImage() ).setMimeType( t.getMimeType() ).setURI( '' );
	textures.set( t, n );
	return n;

}
const materials = new Map();
function copyMaterial( m ) {

	if ( materials.has( m ) ) return materials.get( m );
	const n = A.createMaterial( m.getName() )
		.setBaseColorFactor( m.getBaseColorFactor() ).setRoughnessFactor( m.getRoughnessFactor() ).setMetallicFactor( m.getMetallicFactor() )
		.setDoubleSided( m.getDoubleSided() ).setAlphaMode( m.getAlphaMode() ).setAlphaCutoff( m.getAlphaCutoff() );
	const tex = copyTexture( m.getBaseColorTexture() );
	if ( tex ) n.setBaseColorTexture( tex );
	if ( m.getName() === 'bird_feathers' ) n.setAlphaMode( 'MASK' ).setAlphaCutoff( 0.5 ).setDoubleSided( true );
	materials.set( m, n );
	return n;

}

let verts = 0, tris = 0;
// the feather cards carry the morph target "folded" (the wings laid along the flank): they go into a mesh of their own on the same
// skin, so the body needs no empty targets
const bMesh = bNode.getMesh();
const targetNames = bMesh.getExtras()?.targetNames || [];
let featherMesh = null;
for ( const bp of bMesh.listPrimitives() ) {

	const prim = A.createPrimitive();
	for ( const sem of bp.listSemantics() ) {

		const { type, arr, norm } = packed( sem, bp.getAttribute( sem ) );
		prim.setAttribute( sem, A.createAccessor().setType( type ).setArray( arr ).setNormalized( norm ).setBuffer( buffer ) );

	}
	const ix = bp.getIndices().getArray();
	const n = bp.getAttribute( 'POSITION' ).getCount();
	prim.setIndices( A.createAccessor().setType( 'SCALAR' ).setArray( n < 65536 ? Uint16Array.from( ix ) : Uint32Array.from( ix ) ).setBuffer( buffer ) );
	prim.setMaterial( copyMaterial( bp.getMaterial() ) );
	const targets = bp.listTargets();
	const moving = targets.some( t => t.getAttribute( 'POSITION' )?.getArray().some( v => Math.abs( v ) > 1e-7 ) );
	if ( moving ) {

		for ( const t of targets ) {

			const nt = A.createPrimitiveTarget( t.getName() );
			for ( const sem of t.listSemantics() ) nt.setAttribute( sem, A.createAccessor().setType( 'VEC3' ).setArray( t.getAttribute( sem ).getArray().slice() ).setBuffer( buffer ) );
			prim.addTarget( nt );

		}
		if ( ! featherMesh ) featherMesh = A.createMesh( 'great_tit_feathers' ).setWeights( targets.map( () => 0 ) ).setExtras( { targetNames } );
		featherMesh.addPrimitive( prim );

	} else aMesh.addPrimitive( prim );
	verts += n; tris += ix.length / 3;

}
if ( featherMesh ) {

	const node = A.createNode( 'great_tit_feathers' ).setMesh( featherMesh ).setSkin( aNode.getSkin() )
		.setTranslation( aNode.getTranslation() ).setRotation( aNode.getRotation() ).setScale( aNode.getScale() );
	const parent = aNode.getParentNode();
	if ( parent ) parent.addChild( node ); else for ( const s of aRoot.listScenes() ) if ( s.listChildren().includes( aNode ) ) s.addChild( node );

}
// the stray icosphere mesh of the original file (no node uses it)
for ( const m of aRoot.listMeshes() ) if ( m !== aMesh && ! m.listParents().some( p => p.propertyType === 'Node' ) ) {

	for ( const p of m.listPrimitives() ) { for ( const acc of p.listAttributes() ) acc.dispose(); p.getIndices()?.dispose(); p.dispose(); }
	m.dispose();

}
aRoot.getAsset().generator = 'birdhouse-rs tools/bird (Blender 4.3 + glTF-Transform); model "Great tit" by Animundo, CC BY 4.0, mesh rebuilt';
await io.write( OUT, A );
console.log( `merged: ${ verts } vertices, ${ tris } triangles, morph targets [${ targetNames }] on ${ featherMesh ? 'the feathers' : 'nothing' }, joints ${ bJoints.join( ',' ) } -> ${ remap.join( ',' ) }` );
