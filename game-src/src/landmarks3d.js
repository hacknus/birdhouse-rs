// Gesellschaftsstrasse 6 (G6, with the birdhouse) and the Institute of Exact Sciences (ExWi, Sidlerstrasse 5) as real 3D buildings:
// recessed windows with frames, glass and blinds between concrete bands, sills, posts, copings, entrances with stairs and canopies, and
// what stands on the roofs. The city pack draws every other building with the flat facade shader (facade.js); for these two the pack
// walls are not drawn (world.js) and this module draws them instead.
//
// Sources (estimates good to some decimetres, not survey data):
//   - footprints and heights: the swisstopo building model in the city pack. G6 is built on the pack's wall planes at run time (its pack
//     walls also stay the collision surface, and the office / birdhouse placement measure on them). ExWi is built from the plan
//     coordinates below: the pack's ExWi has a 3.4 m roof box and cores rising 4 m out of the roof that no photograph shows.
//   - window grid of G6: src/g6.js (shared with the office and the birdhouse); ExWi rows, window units, the north entrance and the roof
//     features: the owner's photographs (docs/images/exwi_*.JPG, G6_*.JPG, g6_*.JPG), measured on the photos against the 46 m facades.
//   - roof features: positions from the swisstopo LiDAR surface model (swissSURFACE3D 0.5 m; tools/roofscan.mjs): the G6 roof box, the
//     big ExWi dish near the south corner, the second dish on the south-west side; sizes and the rest from the photographs. The antenna
//     mast on G6 is too thin for the LiDAR: it is put on the roof box, the only structure on that roof.
//   - the sunken courtyards along the ExWi south-west and south-east faces and the slab along the south-east face: LiDAR (surface vs
//     bare ground). The faces of the lower storeys and of the low wing are not photographed: they continue the photographed pattern.
import {
	BoxGeometry, PlaneGeometry, CylinderGeometry, SphereGeometry, TorusGeometry, LatheGeometry, TubeGeometry, ShapeGeometry, Shape,
	CatmullRomCurve3, BufferGeometry, Float32BufferAttribute, Mesh, Group, MeshStandardMaterial, CanvasTexture, RepeatWrapping,
	SRGBColorSpace, DoubleSide, Vector2, Vector3, Quaternion, Matrix4,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G6 } from './g6.js';

const UP = new Vector3( 0, 1, 0 );

function rng( seed ) {

	let a = seed | 0;
	return () => {

		a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

// ------------------------------------------------------------------------------------------------ textures (canvas, generated)

function tex( w, h, draw ) {

	const c = document.createElement( 'canvas' );
	c.width = w; c.height = h;
	draw( c.getContext( '2d' ), w, h );
	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 8;
	return t;

}

function blotches( g, w, h, n, rnd, cols, rMin, rMax, alpha ) {

	for ( let i = 0; i < n; i ++ ) {

		const x = rnd() * w, y = rnd() * h, r = rMin + rnd() * ( rMax - rMin );
		const gr = g.createRadialGradient( x, y, 0, x, y, r );
		const c = cols[ Math.floor( rnd() * cols.length ) ];
		gr.addColorStop( 0, `rgba(${c},${alpha})` );
		gr.addColorStop( 1, `rgba(${c},0)` );
		g.fillStyle = gr;
		// draw wrapped so the tile repeats without seams
		for ( const ox of [ - w, 0, w ] ) for ( const oy of [ - h, 0, h ] ) {

			if ( x + ox + r < 0 || x + ox - r > w || y + oy + r < 0 || y + oy - r > h ) continue;
			g.save(); g.translate( ox, oy ); g.fillRect( x - r, y - r, 2 * r, 2 * r ); g.restore();

		}

	}

}

/** G6: dark exposed-aggregate concrete (cement paste with light and dark pebbles), 1 m tile */
function aggregateTexture() {

	return tex( 512, 512, ( g, w, h ) => {

		const rnd = rng( 61 );
		g.fillStyle = '#79797a';
		g.fillRect( 0, 0, w, h );
		blotches( g, w, h, 40, rnd, [ '60,58,54', '150,146,140' ], 40, 160, 0.12 );
		for ( let i = 0; i < 16000; i ++ ) {

			const x = rnd() * w, y = rnd() * h, r = 0.8 + rnd() * 2.4;
			const k = rnd();
			g.fillStyle = k < 0.35 ? `rgb(${150 + rnd() * 50},${146 + rnd() * 48},${138 + rnd() * 44})` : k < 0.65 ? `rgb(${40 + rnd() * 22},${38 + rnd() * 20},${35 + rnd() * 18})` : `rgb(${95 + rnd() * 30},${92 + rnd() * 28},${86 + rnd() * 26})`;
			g.beginPath(); g.arc( x, y, r, 0, Math.PI * 2 ); g.fill();

		}

	} );

}

/** ExWi: pale board-formed concrete: large formwork panels (2.4 x 1.2 m, staggered) with their tie holes, mottled; 2.4 m tile */
function boardTexture() {

	return tex( 1024, 1024, ( g, w, h ) => {

		const rnd = rng( 23 );
		g.fillStyle = '#c9c3b4';
		g.fillRect( 0, 0, w, h );
		blotches( g, w, h, 160, rnd, [ '150,144,130', '214,209,196', '176,168,150' ], 30, 200, 0.18 );
		// faint vertical rain streaks
		for ( let i = 0; i < 90; i ++ ) {

			const x = rnd() * w;
			g.fillStyle = `rgba(110,104,92,${0.03 + rnd() * 0.05})`;
			g.fillRect( x, rnd() * h * 0.5, 1 + rnd() * 4, 60 + rnd() * 300 );

		}
		const px = w / 2.4; // px per metre
		g.strokeStyle = 'rgba(120,114,100,0.55)';
		g.lineWidth = 2;
		for ( let r = 0; r < 2; r ++ ) {

			const y = r * 1.2 * px;
			g.beginPath(); g.moveTo( 0, y + 1 ); g.lineTo( w, y + 1 ); g.stroke();
			const x0 = r === 0 ? 0 : w / 2;
			g.beginPath(); g.moveTo( x0 + 1, y ); g.lineTo( x0 + 1, y + 1.2 * px ); g.stroke();
			// tie holes: 3 x 2 per panel
			for ( let i = 0; i < 3; i ++ ) for ( let j = 0; j < 2; j ++ ) {

				const hx = ( x0 + ( 0.3 + i * 0.9 ) * px ) % w, hy = y + ( 0.3 + j * 0.6 ) * px;
				g.fillStyle = 'rgba(205,200,188,0.9)';
				g.beginPath(); g.arc( hx, hy, 6, 0, Math.PI * 2 ); g.fill();
				g.fillStyle = 'rgba(70,66,58,0.85)';
				g.beginPath(); g.arc( hx, hy, 3.4, 0, Math.PI * 2 ); g.fill();

			}

		}

	} );

}

/** glass: the sky mirrored, brighter towards the top, with the dark shapes of the trees in front of the buildings; v = 0..1 per pane */
function glassTexture() {

	return tex( 512, 256, ( g, w, h ) => {

		const rnd = rng( 7 );
		const gr = g.createLinearGradient( 0, h, 0, 0 );
		gr.addColorStop( 0, '#202833' );
		gr.addColorStop( 0.45, '#3d4b5c' );
		gr.addColorStop( 1, '#8193a6' );
		g.fillStyle = gr;
		g.fillRect( 0, 0, w, h );
		blotches( g, w, h, 30, rnd, [ '20,22,24', '150,170,190' ], 20, 70, 0.25 );
		g.strokeStyle = 'rgba(18,18,18,0.45)';
		for ( let i = 0; i < 60; i ++ ) {

			let x = rnd() * w, y = h, a = - Math.PI / 2 + ( rnd() - 0.5 ) * 0.6;
			g.lineWidth = 1 + rnd() * 3;
			g.beginPath(); g.moveTo( x, y );
			for ( let k = 0; k < 12; k ++ ) {

				x += Math.cos( a ) * 14; y += Math.sin( a ) * 14; a += ( rnd() - 0.5 ) * 0.7;
				g.lineTo( x, y );

			}
			g.stroke();

		}

	} );

}

function slatTexture( base, line, period ) {

	return tex( 64, 64, ( g, w, h ) => {

		g.fillStyle = base;
		g.fillRect( 0, 0, w, h );
		g.fillStyle = line;
		for ( let y = 0; y < h; y += period ) g.fillRect( 0, y, w, 1.5 );

	} );

}

function noiseTexture( base, cols, n, seed, size = 256, rMax = 2.2 ) {

	return tex( size, size, ( g, w, h ) => {

		const rnd = rng( seed );
		g.fillStyle = base;
		g.fillRect( 0, 0, w, h );
		blotches( g, w, h, 30, rnd, cols.map( c => c.join( ',' ) ), 10, 60, 0.3 );
		for ( let i = 0; i < n; i ++ ) {

			const c = cols[ Math.floor( rnd() * cols.length ) ];
			g.fillStyle = `rgb(${c[ 0 ]},${c[ 1 ]},${c[ 2 ]})`;
			g.beginPath(); g.arc( rnd() * w, rnd() * h, 0.6 + rnd() * rMax, 0, Math.PI * 2 ); g.fill();

		}

	} );

}

/** brushwood / heather mats used as screens on the ExWi roof terrace */
function brushTexture() {

	return tex( 256, 256, ( g, w, h ) => {

		const rnd = rng( 5 );
		g.fillStyle = '#5f5446';
		g.fillRect( 0, 0, w, h );
		for ( let i = 0; i < 2600; i ++ ) {

			const x = rnd() * w, len = 20 + rnd() * 90, y = rnd() * h;
			g.strokeStyle = [ 'rgba(130,118,98,0.7)', 'rgba(60,50,40,0.7)', 'rgba(160,150,130,0.6)', 'rgba(90,80,64,0.7)' ][ Math.floor( rnd() * 4 ) ];
			g.lineWidth = 0.6 + rnd() * 1.4;
			g.beginPath(); g.moveTo( x, y ); g.lineTo( x + ( rnd() - 0.5 ) * 8, y + len ); g.stroke();

		}

	} );

}

function signTexture( draw, w = 128, h = 128 ) {

	const t = tex( w, h, draw );
	t.wrapS = t.wrapT = 1001; // ClampToEdge
	return t;

}

// ------------------------------------------------------------------------------------------------ geometry kit

/** Collects world-space geometry per material key and merges it into one mesh per material; plus the collision geometry. */
class Kit {

	constructor( metric ) {

		this.parts = new Map();
		this.coll = [];
		this.metric = metric; // key -> texture tile size (m): those get UVs from the world position
		this.count = 0;

	}

	add( key, g, keepUV = false ) {

		if ( this.metric[ key ] && ! keepUV ) metricUV( g, this.metric[ key ] );
		if ( ! this.parts.has( key ) ) this.parts.set( key, [] );
		this.parts.get( key ).push( prep( g ) );
		this.count ++;

	}

	solid( g ) {

		const p = g.index ? g.toNonIndexed() : g.clone();
		const s = new BufferGeometry();
		s.setAttribute( 'position', p.attributes.position );
		this.coll.push( s );

	}

	build( materials, group, { shadows = true } = {} ) {

		const meshes = [];
		for ( const [ key, list ] of this.parts ) {

			const g = mergeGeometries( list, false );
			for ( const l of list ) l.dispose();
			if ( ! g ) continue;
			g.computeBoundingSphere();
			const m = new Mesh( g, materials[ key ] );
			m.name = key;
			m.castShadow = shadows && ! materials[ key ].transparent;
			m.receiveShadow = true;
			m.matrixAutoUpdate = false;
			group.add( m );
			meshes.push( m );

		}
		this.parts.clear();
		return meshes;

	}

	buildCollision() {

		if ( ! this.coll.length ) return null;
		const g = mergeGeometries( this.coll, false );
		for ( const c of this.coll ) c.dispose();
		this.coll.length = 0;
		g.computeVertexNormals();
		g.setIndex( Array.from( { length: g.attributes.position.count }, ( _, i ) => i ) ); // world._faceNormal reads faces through the index
		g.computeBoundingSphere();
		g.computeBoundsTree();
		return g;

	}

}

function prep( g ) {

	let n = g.index ? g.toNonIndexed() : g;
	if ( n !== g ) g.dispose();
	for ( const k of Object.keys( n.attributes ) ) if ( k !== 'position' && k !== 'normal' && k !== 'uv' ) n.deleteAttribute( k );
	if ( ! n.attributes.normal ) n.computeVertexNormals();
	if ( ! n.attributes.uv ) n.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( n.attributes.position.count * 2 ), 2 ) );
	n.clearGroups();
	n.morphAttributes = {};
	return n;

}

/** UVs from the world position: top/bottom faces (x, z), others (along the face, y); size = metres per texture tile */
function metricUV( g, size ) {

	const p = g.attributes.position, n = g.attributes.normal;
	const uv = new Float32Array( p.count * 2 );
	for ( let i = 0; i < p.count; i ++ ) {

		const nx = n.getX( i ), ny = n.getY( i ), nz = n.getZ( i );
		if ( Math.abs( ny ) > 0.7 ) {

			uv[ i * 2 ] = p.getX( i ) / size; uv[ i * 2 + 1 ] = p.getZ( i ) / size;

		} else {

			const hl = Math.hypot( nx, nz ) || 1;
			uv[ i * 2 ] = ( p.getX( i ) * - nz + p.getZ( i ) * nx ) / hl / size; uv[ i * 2 + 1 ] = p.getY( i ) / size;

		}

	}
	g.setAttribute( 'uv', new Float32BufferAttribute( uv, 2 ) );

}

/**
 * A vertical face in plan: A = left end, B = right end seen from outside; s runs from A to B, w out of the face (outward normal n),
 * y is the world height. Boxes and panes are placed in (s, y, w).
 */
class Face {

	constructor( A, B ) {

		this.A = A; this.B = B;
		const dx = B[ 0 ] - A[ 0 ], dz = B[ 1 ] - A[ 1 ];
		this.L = Math.hypot( dx, dz );
		this.r = [ dx / this.L, dz / this.L ];
		this.n = [ - this.r[ 1 ], this.r[ 0 ] ];
		this.q = new Quaternion().setFromRotationMatrix( new Matrix4().makeBasis( new Vector3( this.r[ 0 ], 0, this.r[ 1 ] ), UP, new Vector3( this.n[ 0 ], 0, this.n[ 1 ] ) ) );

	}

	p( s, y, w ) {

		return new Vector3( this.A[ 0 ] + this.r[ 0 ] * s + this.n[ 0 ] * w, y, this.A[ 1 ] + this.r[ 1 ] * s + this.n[ 1 ] * w );

	}

	xz( s, w ) {

		return [ this.A[ 0 ] + this.r[ 0 ] * s + this.n[ 0 ] * w, this.A[ 1 ] + this.r[ 1 ] * s + this.n[ 1 ] * w ];

	}

	box( kit, key, s0, s1, y0, y1, w0, w1, solid = false ) {

		if ( s1 - s0 < 1e-3 || y1 - y0 < 1e-3 || w1 - w0 < 1e-3 ) return;
		const g = new BoxGeometry( s1 - s0, y1 - y0, w1 - w0 );
		g.applyQuaternion( this.q );
		const c = this.p( ( s0 + s1 ) / 2, ( y0 + y1 ) / 2, ( w0 + w1 ) / 2 );
		g.translate( c.x, c.y, c.z );
		if ( solid ) kit.solid( g );
		kit.add( key, g );

	}

	/** a box that only collides (closes a window recess in front of glass and blinds, so the camera never ends up behind them) */
	solidBox( kit, s0, s1, y0, y1, w0, w1 ) {

		if ( s1 - s0 < 1e-3 || y1 - y0 < 1e-3 || w1 - w0 < 1e-3 ) return;
		const g = new BoxGeometry( s1 - s0, y1 - y0, w1 - w0 );
		g.applyQuaternion( this.q );
		const c = this.p( ( s0 + s1 ) / 2, ( y0 + y1 ) / 2, ( w0 + w1 ) / 2 );
		g.translate( c.x, c.y, c.z );
		kit.solid( g );
		g.dispose();

	}

	/** glass or blind: a plane facing outwards; u follows the facade (4 m per texture), v runs 0..1 over the pane */
	pane( kit, key, s0, s1, y0, y1, w, tile = true ) {

		if ( s1 - s0 < 0.01 || y1 - y0 < 0.01 ) return;
		const g = new PlaneGeometry( s1 - s0, y1 - y0 );
		const uv = g.attributes.uv;
		if ( tile ) for ( let i = 0; i < uv.count; i ++ ) uv.setX( i, ( s0 + uv.getX( i ) * ( s1 - s0 ) + this.A[ 0 ] * 0.37 ) / 4 );
		g.applyQuaternion( this.q );
		const c = this.p( ( s0 + s1 ) / 2, ( y0 + y1 ) / 2, w );
		g.translate( c.x, c.y, c.z );
		kit.add( key, g, true );

	}

	/** a cylinder (post, pipe) standing at (s, w) from y0 to y1 */
	post( kit, key, s, w, y0, y1, r, seg = 8, solid = false ) {

		const g = new CylinderGeometry( r, r, y1 - y0, seg );
		const c = this.p( s, ( y0 + y1 ) / 2, w );
		g.translate( c.x, c.y, c.z );
		if ( solid ) kit.solid( g );
		kit.add( key, g );

	}

	/** a horizontal tube between two (s, y, w) points */
	rail( kit, key, a, b, r, seg = 6, solid = false ) {

		const pa = this.p( ...a ), pb = this.p( ...b );
		railXYZ( kit, key, pa, pb, r, seg, solid );

	}

}

function railXYZ( kit, key, pa, pb, r, seg = 6, solid = false ) {

	const d = pb.clone().sub( pa ), L = d.length();
	if ( L < 1e-3 ) return;
	const g = new CylinderGeometry( r, r, L, seg );
	g.applyQuaternion( new Quaternion().setFromUnitVectors( UP, d.normalize() ) );
	const c = pa.clone().add( pb ).multiplyScalar( 0.5 );
	g.translate( c.x, c.y, c.z );
	if ( solid ) kit.solid( new BoxGeometry( 0.06, 0.06, L ).applyQuaternion( new Quaternion().setFromUnitVectors( new Vector3( 0, 0, 1 ), pb.clone().sub( pa ).normalize() ) ).translate( c.x, c.y, c.z ) );
	kit.add( key, g );

}

/**
 * Fill the rectangle s0..s1 x y0..y1 (depth w0..w1) with boxes, leaving the rectangular openings `holes` ({s0, s1, y0, y1}) free.
 * The face is cut into vertical strips at every hole edge; each strip gets the boxes between the holes that cover it.
 */
function wallWithOpenings( kit, face, key, s0, s1, y0, y1, w0, w1, holes, solid = false ) {

	const xs = new Set( [ s0, s1 ] );
	for ( const h of holes ) { if ( h.s0 > s0 && h.s0 < s1 ) xs.add( h.s0 ); if ( h.s1 > s0 && h.s1 < s1 ) xs.add( h.s1 ); }
	const cuts = [ ...xs ].sort( ( a, b ) => a - b );
	let pending = null; // merge neighbouring strips with the same vertical pattern
	const flush = () => {

		if ( ! pending ) return;
		for ( const [ ya, yb ] of pending.spans ) face.box( kit, key, pending.a, pending.b, ya, yb, w0, w1, solid );
		pending = null;

	};
	for ( let i = 0; i < cuts.length - 1; i ++ ) {

		const a = cuts[ i ], b = cuts[ i + 1 ], m = ( a + b ) / 2;
		const cover = holes.filter( h => h.s0 <= m && h.s1 >= m ).sort( ( p, q ) => p.y0 - q.y0 );
		const spans = [];
		let y = y0;
		for ( const h of cover ) {

			if ( h.y0 > y + 1e-4 ) spans.push( [ y, Math.min( h.y0, y1 ) ] );
			y = Math.max( y, h.y1 );

		}
		if ( y < y1 - 1e-4 ) spans.push( [ y, y1 ] );
		const sig = spans.map( s => s.join( ',' ) ).join( ';' );
		if ( pending && pending.sig === sig && Math.abs( pending.b - a ) < 1e-6 ) pending.b = b;
		else { flush(); pending = { a, b, spans, sig }; }

	}
	flush();

}

/** a prism over a plan polygon ([x, z] points) from y0 to y1; returns its faces (outward) */
function polygonFaces( poly ) {

	let area = 0;
	for ( let i = 0; i < poly.length; i ++ ) {

		const a = poly[ i ], b = poly[ ( i + 1 ) % poly.length ];
		area += a[ 0 ] * b[ 1 ] - b[ 0 ] * a[ 1 ];

	}
	const faces = [];
	for ( let i = 0; i < poly.length; i ++ ) {

		const a = poly[ i ], b = poly[ ( i + 1 ) % poly.length ];
		const dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ];
		const out = area > 0 ? [ dz, - dx ] : [ - dz, dx ];
		let f = new Face( a, b );
		if ( f.n[ 0 ] * out[ 0 ] + f.n[ 1 ] * out[ 1 ] < 0 ) f = new Face( b, a );
		faces.push( f );

	}
	return faces;

}

function polygonTop( kit, key, poly, y, solid = false ) {

	const shape = new Shape( poly.map( p => new Vector2( p[ 0 ], - p[ 1 ] ) ) );
	const g = new ShapeGeometry( shape );
	g.rotateX( - Math.PI / 2 );
	g.translate( 0, y, 0 );
	if ( solid ) kit.solid( g );
	kit.add( key, g );

}

/** a parabolic dish: centre of the rim at c, looking along dir (unit), diameter D, depth d */
function dish( kit, key, c, dir, D, d, { rim = 0.03, rimKey = key, feed = 'steel', feedLen = 0.55 } = {} ) {

	const pts = [];
	for ( let i = 0; i <= 10; i ++ ) {

		const r = ( i / 10 ) * D / 2;
		pts.push( new Vector2( Math.max( r, 0.001 ), d * ( r / ( D / 2 ) ) ** 2 - d ) );

	}
	const g = new LatheGeometry( pts, 28 );
	const q = new Quaternion().setFromUnitVectors( UP, dir );
	g.applyQuaternion( q );
	g.translate( c.x, c.y, c.z );
	kit.add( key, g );
	const ring = new TorusGeometry( D / 2, rim, 6, 36 );
	ring.rotateX( Math.PI / 2 );
	ring.applyQuaternion( q );
	ring.translate( c.x, c.y, c.z );
	kit.add( rimKey, ring );
	// feed on three struts
	const focus = c.clone().addScaledVector( dir, feedLen * D );
	for ( let i = 0; i < 3; i ++ ) {

		const a = i / 3 * Math.PI * 2;
		const side = new Vector3( Math.cos( a ), 0, Math.sin( a ) ).applyQuaternion( q );
		railXYZ( kit, feed, c.clone().addScaledVector( side, D * 0.42 ).addScaledVector( dir, - d * 0.25 ), focus, D * 0.008 + 0.006, 5 );

	}
	const hub = new CylinderGeometry( D * 0.05, D * 0.05, D * 0.12, 10 );
	hub.applyQuaternion( q );
	const hp = focus.clone().addScaledVector( dir, - D * 0.04 );
	hub.translate( hp.x, hp.y, hp.z );
	kit.add( feed, hub );
	return c.clone().addScaledVector( dir, - d ); // the back of the dish

}

/** pointing direction from azimuth (deg, from north, clockwise) and elevation (deg) */
const aim = ( az, el ) => {

	const a = az * Math.PI / 180, e = el * Math.PI / 180;
	return new Vector3( Math.sin( a ) * Math.cos( e ), Math.sin( e ), - Math.cos( a ) * Math.cos( e ) );

};

// ------------------------------------------------------------------------------------------------ wall groups of a pack building

/**
 * The walls of one building of the city pack, grouped like stage-pack.mjs groups them (same orientation and plane, contiguous along the
 * wall). Each: outward normal n, u direction t (u is what the pack bakes into aWall.x, measured from the right end seen from outside),
 * O = the plan point where u = 0, L = the pack's wall length, d = plane offset, y0/y1 = lowest/highest vertex.
 */
export function extractWalls( pos, idx, bid, wu, wl, target ) {

	const groups = new Map();
	for ( let t = 0; t < idx.length; t += 3 ) {

		const a = idx[ t ];
		if ( bid[ a ] !== target ) continue;
		const b = idx[ t + 1 ], c = idx[ t + 2 ];
		const ux = pos[ b * 3 ] - pos[ a * 3 ], uy = pos[ b * 3 + 1 ] - pos[ a * 3 + 1 ], uz = pos[ b * 3 + 2 ] - pos[ a * 3 + 2 ];
		const vx = pos[ c * 3 ] - pos[ a * 3 ], vy = pos[ c * 3 + 1 ] - pos[ a * 3 + 1 ], vz = pos[ c * 3 + 2 ] - pos[ a * 3 + 2 ];
		const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
		const l = Math.hypot( nx, ny, nz );
		if ( l < 1e-6 || Math.abs( ny / l ) >= 0.35 ) continue;
		const hl = Math.hypot( nx, nz ), hx = nx / hl, hz = nz / hl;
		const ang = Math.round( Math.atan2( hz, hx ) * 180 / Math.PI * 2 );
		const d = hx * pos[ a * 3 ] + hz * pos[ a * 3 + 2 ];
		const key = `${ang},${Math.round( d / 0.2 )},${wl[ a ]}`;
		let g = groups.get( key );
		if ( ! g ) {

			const tx = - hz, tz = hx, ua = wu[ a ] / 100;
			g = { n: [ hx, hz ], t: [ tx, tz ], L: wl[ a ] / 100, O: [ pos[ a * 3 ] - tx * ua, pos[ a * 3 + 2 ] - tz * ua ], d, y0: Infinity, y1: - Infinity, area: 0 };
			groups.set( key, g );

		}
		for ( const v of [ a, b, c ] ) { g.y0 = Math.min( g.y0, pos[ v * 3 + 1 ] ); g.y1 = Math.max( g.y1, pos[ v * 3 + 1 ] ); }
		g.area += l / 2;

	}
	return [ ...groups.values() ];

}

// ------------------------------------------------------------------------------------------------ Gesellschaftsstrasse 6

const P = G6.PITCH, FR = G6.FRAME, WT = G6.WALL_T;

/**
 * A ribbon facade of G6: concrete piers at both ends, a concrete band between the window rows, and in every row a ribbon of tall panes:
 * light-grey posts (a wide one after every third pane, counted from the right end), an aluminium frame, glass 12 cm behind the facade,
 * the transom of the tilt-and-turn sash, sometimes a blind, and an aluminium sill. `hole`: the office behind the birdhouse brings its own
 * window (office.js), so these panes go to the `fill` kit, which is only drawn when there is no office.
 */
function g6Ribbon( K, Fk, f, o ) {

	const { L, yb, fh, rows, yMin, yTop, end, endL, hole, rnd, wide } = o;
	const nP = Math.floor( ( L - end - endL ) / P + 1e-6 );
	if ( nP < 1 ) { f.box( K, 'g6c', 0, L, yMin, yTop, - WT, 0 ); return; }
	const S = u => L - u; // s (from the left end) of a u (from the right end)
	const uR = end + nP * P;
	f.box( K, 'g6c', S( end ), S( 0 ), yMin, yTop, - WT, 0 );
	f.box( K, 'g6c', 0, S( uR ), yMin, yTop, - WT, 0 );
	const pw = k => ( k <= 0 || k >= nP ) ? 0 : ( ( k % 3 === wide ) ? G6.POST_WIDE : G6.POST_NARROW );
	let prev = yMin;
	for ( const r of rows ) {

		const fy = yb + r * fh;
		const wy0 = fy + ( r === 0 ? 0.42 : G6.SILL ), wy1 = fy + ( r === 0 ? 1.62 : G6.SILL + G6.WIN_H );
		const inHole = hole && hole.row === r;
		const hu0 = inHole ? end + hole.k0 * P - G6.POST_WIDE / 2 : 0, hu1 = inHole ? end + ( hole.k1 + 1 ) * P + G6.POST_WIDE / 2 : 0;
		f.box( K, 'g6c', S( uR ), S( end ), prev, wy0 - 0.04, - WT, 0 );
		// aluminium sill along the ribbon
		if ( inHole ) {

			f.box( K, 'alu', S( uR ), S( hu1 ), wy0 - 0.04, wy0, - WT, 0.025, true );
			f.box( Fk, 'alu', S( hu1 ), S( hu0 ), wy0 - 0.04, wy0, - WT, 0.025 );
			f.solidBox( K, S( hu1 ), S( hu0 ), wy0 - 0.04, wy0, - WT, 0.025 );
			f.box( K, 'alu', S( hu0 ), S( end ), wy0 - 0.04, wy0, - WT, 0.025, true );

		} else f.box( K, 'alu', S( uR ), S( end ), wy0 - 0.04, wy0, - WT, 0.025, true );
		for ( let k = 0; k < nP; k ++ ) {

			const tgt = inHole && k >= hole.k0 && k <= hole.k1 ? Fk : K;
			const u0 = end + k * P, u1 = u0 + P;
			if ( k >= 1 ) {

				const tp = inHole && k >= hole.k0 && k <= hole.k1 + 1 ? Fk : K;
				f.box( tp, 'post', S( u0 + pw( k ) / 2 ), S( u0 - pw( k ) / 2 ), wy0, wy1, - WT, - 0.012 );

			}
			const o0 = u0 + pw( k ) / 2, o1 = u1 - pw( k + 1 ) / 2; // the opening between the posts (u)
			// frame: a plate behind the glass that shows as the frame around it, plus the transom bar in front
			f.box( tgt, 'alu', S( o1 ), S( o0 ), wy0, wy1, - 0.17, - 0.125 );
			if ( r > 0 ) f.box( tgt, 'alu', S( o1 - FR ), S( o0 + FR ), wy1 - 0.432, wy1 - 0.408, - 0.125, - 0.095 );
			const lit = rnd() < 0.16;
			f.pane( tgt, lit ? 'glassLit' : 'glass', S( o1 - FR ), S( o0 + FR ), wy0 + FR, wy1 - FR, - 0.12 );
			if ( rnd() < 0.2 ) {

				const drop = ( 0.3 + 0.65 * rnd() ) * ( wy1 - wy0 - 2 * FR );
				f.pane( tgt, 'blind', S( o1 - FR ) + 0.01, S( o0 + FR ) - 0.01, wy1 - FR - drop, wy1 - FR, - 0.105 );

			}

		}
		prev = wy1;
		if ( inHole && r === rows[ rows.length - 1 ] ) {

			// the office's own head piece fills [head, head + 0.1] behind the facade plane: leave it its room (no coplanar faces)
			f.box( K, 'g6c', S( uR ), S( hu1 ), prev, yTop, - WT, 0 );
			f.box( K, 'g6c', S( hu1 ), S( hu0 ), prev + 0.1, yTop, - WT, 0 );
			f.box( K, 'g6c', S( hu1 ), S( hu0 ), prev, prev + 0.1, - 0.02, 0 );
			f.box( K, 'g6c', S( hu0 ), S( end ), prev, yTop, - WT, 0 );
			prev = yTop;

		}

	}
	if ( prev < yTop ) f.box( K, 'g6c', S( uR ), S( end ), prev, yTop, - WT, 0 );

}

/** a window in a plain wall: frame plate, two lights with a mullion, glass, aluminium sill. The wall must leave [y0 - 0.04, y1] open. */
function smallWindow( K, f, s0, s1, y0, y1, rnd, { lights = 2, depth = 0.1 } = {} ) {

	f.box( K, 'alu', s0, s1, y0 - 0.04, y0, - 0.16, 0.03, true );
	f.box( K, 'alu', s0, s1, y0, y1, - depth - 0.05, - depth - 0.01 );
	const lw = ( s1 - s0 ) / lights;
	for ( let i = 0; i < lights; i ++ ) {

		const a = s0 + i * lw, b = a + lw;
		f.pane( K, rnd() < 0.2 ? 'glassLit' : 'glass', a + 0.05, b - 0.05, y0 + 0.05, y1 - 0.05, - depth );
		if ( i > 0 ) f.box( K, 'alu', a - 0.025, a + 0.025, y0, y1, - depth - 0.01, - depth + 0.03 );

	}

}

function buildG6( K, Fk, walls, meta, ground, office ) {

	const rnd = rng( 1928 );
	const yb = meta.base, top = meta.top, fh = meta.eave / G6.STOREYS;
	const azOf = n => ( Math.atan2( n[ 0 ], - n[ 1 ] ) * 180 / Math.PI + 360 ) % 360;
	const mains = [];
	for ( const w of walls.filter( w => w.y1 - w.y0 > 1 && w.L > 0.25 ).sort( ( a, b ) => b.area - a.area ) ) {

		// the pack's triangles of one wall can fall into neighbouring half-degree groups: same plane, same extent -> one wall
		const twin = mains.find( m => m.n[ 0 ] * w.n[ 0 ] + m.n[ 1 ] * w.n[ 1 ] > 0.998 && Math.abs( m.d - w.d ) < 0.15 && Math.abs( m.L - w.L ) < 0.1 && Math.hypot( m.O[ 0 ] - w.O[ 0 ], m.O[ 1 ] - w.O[ 1 ] ) < 0.2 );
		if ( twin ) { twin.y0 = Math.min( twin.y0, w.y0 ); twin.y1 = Math.max( twin.y1, w.y1 ); continue; }
		mains.push( { ...w } );

	}
	const bands = walls.filter( w => w.y1 - w.y0 <= 1 );
	const info = { faces: [] };
	let ne = null, nw = null;
	for ( const w of mains ) {

		const f = new Face( [ w.O[ 0 ] + w.t[ 0 ] * w.L, w.O[ 1 ] + w.t[ 1 ] * w.L ], w.O );
		const L = w.L, az = azOf( w.n );
		let gmin = Infinity;
		for ( let s = 0; s <= L + 1e-6; s += Math.max( 0.5, L / 12 ) ) gmin = Math.min( gmin, ground( ...f.xz( s, 1.0 ) ) );
		const yMin = w.y0 > gmin + 0.5 ? w.y0 : Math.min( yb, gmin - 0.7 ); // walls standing on a lower roof start there
		const head = r => yb + r * fh + ( r === 0 ? 1.62 : G6.SILL + G6.WIN_H );
		const visible = rr => rr.filter( r => head( r ) > Math.max( gmin - 0.3, w.y0 ) ); // basement windows below the drawn ground: not built
		const yTop = w.y1;
		const band = bands.find( b => b.n[ 0 ] * w.n[ 0 ] + b.n[ 1 ] * w.n[ 1 ] > 0.999 && b.y0 > yTop - 0.4 && b.d - w.d > 0.05 && b.d - w.d < 0.6 );
		const over = band ? band.d - w.d : 0;
		const annex = yTop < top - 4;
		if ( L > 25 ) {

			const isNE = Math.abs( az - 40 ) < 20 && L > 30;
			g6Ribbon( K, Fk, f, { L, yb, fh, rows: visible( [ 0, 1, 2, 3 ] ), yMin, yTop, end: G6.END, endL: G6.END_L, wide: 1, rnd,
				hole: isNE && office ? { row: 3, k0: G6.BOX_PANE - 1, k1: G6.BOX_PANE + G6.OFFICE_PANES - 2 } : null } );
			if ( isNE ) ne = { f, L, gmin };

		} else if ( annex && L > 5 ) {

			// the two-storey wing at the south-east end: the same ribbon, centred
			const nP = Math.floor( ( L - 1.0 ) / P ), end = ( L - nP * P ) / 2;
			g6Ribbon( K, Fk, f, { L, yb, fh, rows: visible( [ 0, 1 ] ), yMin, yTop, end, endL: end, wide: 0, rnd, hole: null } );

		} else if ( L > 8 ) {

			// plain end walls (panel joints at the floor lines) with one column of windows (the staircase); the north-west one has
			// the side entrance under a cantilevered concrete canopy (photographs G6_Northeast, G6_Northwest)
			const isNW = Math.abs( az - 310 ) < 25;
			const sc = 0.55 * L;
			const holes = [], wins = [];
			for ( const r of [ 1, 2, 3 ] ) {

				const fy = yb + r * fh, y0 = fy + 0.95, y1 = fy + 2.3;
				if ( y0 < w.y0 + 0.3 ) continue;
				if ( isNW && r === 1 ) continue;
				holes.push( { s0: sc - 0.55, s1: sc + 0.55, y0: y0 - 0.04, y1 } );
				wins.push( [ sc - 0.55, sc + 0.55, y0, y1 ] );

			}
			let door = null;
			if ( isNW ) {

				const fy = yb + fh;
				const g = ground( ...f.xz( sc, 1.5 ) );
				const dy = Math.max( fy, g + 0.03 );
				door = { sc, dy, g };
				holes.push( { s0: sc - 0.5, s1: sc + 0.5, y0: dy, y1: dy + 2.25 } );
				holes.push( { s0: sc + 0.8, s1: sc + 1.7, y0: dy + 1.0 - 0.04, y1: dy + 2.1 } );
				wins.push( [ sc + 0.8, sc + 1.7, dy + 1.0, dy + 2.1 ] );
				nw = { f, L, door };

			}
			// 16 cm deep: at the north corner the end wall stands 26 cm proud of the long wall, and a deeper box would poke out there
			wallWithOpenings( K, f, 'g6c', 0, L, yMin, yTop, - 0.16, 0, holes );
			for ( const wd of wins ) smallWindow( K, f, wd[ 0 ], wd[ 1 ], wd[ 2 ], wd[ 3 ], rnd );
			for ( let r = 1; r < G6.STOREYS; r ++ ) {

				const y = yb + r * fh;
				if ( y < w.y0 + 0.1 || y > yTop - 0.1 ) continue;
				if ( door && Math.abs( y - door.dy ) < 0.05 ) {

					f.box( K, 'joint', 0, door.sc - 0.5, y - 0.01, y + 0.01, - 0.004, 0.002 );
					f.box( K, 'joint', door.sc + 0.5, L, y - 0.01, y + 0.01, - 0.004, 0.002 );

				} else f.box( K, 'joint', 0, L, y - 0.01, y + 0.01, - 0.004, 0.002 );

			}
			if ( door ) g6SideEntrance( K, f, L, door, rnd );

		} else {

			// short pieces at the corners: a skin on the pack's plane (a full-depth box would poke out past the neighbouring walls)
			f.box( K, 'g6c', 0, L, yMin, yTop, L < 2.5 ? - 0.02 : - WT, 0 );

		}
		// metal coping on the wall head (on the north-east side over the 26 cm the roof slab overhangs)
		f.box( K, 'coping', L < 2.5 ? 0 : - 0.02, L < 2.5 ? L : L + 0.02, yTop - 0.1, Math.max( yTop, annex ? yTop : top ) + 0.06, L < 2.5 ? - 0.02 : - 0.32, 0.05 + over, true );
		info.faces.push( { az: Math.round( az ), L: + L.toFixed( 2 ), annex } );

	}
	if ( ne ) g6Lightwell( K, ne.f, ne.L, ground );
	g6Roof( K, meta, mains, ne );
	return info;

}

/** side entrance on the north-west end wall: door with a side light, landing, the cantilevered canopy, the concrete stair wall */
function g6SideEntrance( K, f, L, door, rnd ) {

	const { sc, dy, g } = door;
	// door: aluminium frame, dark glass leaf, handle
	f.box( K, 'alu', sc - 0.5, sc + 0.5, dy, dy + 2.25, - 0.2, - 0.14 );
	f.pane( K, 'door', sc - 0.42, sc + 0.42, dy + 0.06, dy + 2.17, - 0.135 );
	f.box( K, 'stainless', sc + 0.28, sc + 0.32, dy + 0.95, dy + 1.15, - 0.135, - 0.08 );
	void rnd;
	// landing in front of the door, a step down to the ground when the door is above it
	const ly = dy;
	if ( ly - g > 0.04 ) f.box( K, 'g6s', sc - 1.0, sc + 1.9, g - 0.4, ly, 0, 1.6, true );
	if ( ly - g > 0.25 ) f.box( K, 'g6s', sc - 1.0, sc + 1.9, g - 0.4, ( ly + g ) / 2, 1.6, 1.95, true );
	// canopy: a thick slab cantilevered from the wall, deeper beam with an upstand at its outer edge
	const c0 = sc - 0.9, c1 = sc + 2.0, y0 = dy + 2.6;
	f.box( K, 'g6s', c0, c1, y0 + 0.15, y0 + 0.45, 0, 2.3, true );
	f.box( K, 'g6s', c0, c1, y0, y0 + 0.7, 2.3, 2.85, true );
	f.box( K, 'g6s', c0, c0 + 0.25, y0 + 0.45, y0 + 0.7, 0, 2.3, true );
	f.box( K, 'g6s', c1 - 0.25, c1, y0 + 0.45, y0 + 0.7, 0, 2.3, true );
	// solid concrete wall along the north side of the landing and the stair down to the courtyard
	f.box( K, 'g6s', c0 - 0.6, c0 - 0.4, g - 0.5, dy + 1.0, 0, 3.4, true );
	f.box( K, 'g6s', 0, c0 - 0.4, g - 0.5, dy + 1.0, 3.2, 3.4, true );

}

/** the railing around the lightwell of the basement windows along the north-east wall */
function g6Lightwell( K, f, L, ground ) {

	const w = 1.35;
	const at = s => ground( ...f.xz( s, w ) );
	for ( let s = 0.4; s < L - 0.3; s += 1.6 ) {

		const g = at( s );
		f.box( K, 'steel', s - 0.025, s + 0.025, g - 0.1, g + 1.0, w - 0.025, w + 0.025, true );

	}
	for ( let s = 0.4; s < L - 0.4; s += 0.8 ) {

		const g0 = at( s ), g1 = at( Math.min( L - 0.4, s + 0.8 ) );
		f.rail( K, 'steel', [ s, g0 + 1.0, w ], [ Math.min( L - 0.4, s + 0.8 ), g1 + 1.0, w ], 0.022, 6, true );
		f.rail( K, 'steel', [ s, g0 + 0.12, w ], [ Math.min( L - 0.4, s + 0.8 ), g1 + 0.12, w ], 0.015, 5 );

	}
	for ( let s = 0.5; s < L - 0.4; s += 0.12 ) {

		const g = at( s );
		f.box( K, 'steel', s - 0.006, s + 0.006, g + 0.12, g + 1.0, w - 0.006, w + 0.006 );

	}
	for ( let s = 0.4; s < L - 0.4; s += 2 ) {

		const g0 = at( s );
		f.box( K, 'g6s', s, Math.min( L - 0.4, s + 2 ), g0 - 0.3, g0 + 0.08, w - 0.12, w + 0.12, true );

	}

}

/** on the flat roof: the box measured in the LiDAR surface (3.2 m square, 2.1 m high) and the antenna mast on it */
function g6Roof( K, meta, mains, ne ) {

	const top = meta.top;
	const c = [ 4.57, 13.74 ];
	const f0 = ne ? ne.f : new Face( [ c[ 0 ] - 1, c[ 1 ] ], [ c[ 0 ] + 1, c[ 1 ] ] );
	// a face through the box centre, parallel to the north-east wall
	const f = new Face( [ c[ 0 ] - f0.r[ 0 ] * 1.6, c[ 1 ] - f0.r[ 1 ] * 1.6 ], [ c[ 0 ] + f0.r[ 0 ] * 1.6, c[ 1 ] + f0.r[ 1 ] * 1.6 ] );
	const h = 2.1;
	f.box( K, 'louvre', 0, 3.2, top - 0.1, top + h - 0.12, - 1.6, 1.6, true );
	f.box( K, 'coping', - 0.05, 3.25, top + h - 0.12, top + h, - 1.65, 1.65, true );
	// mast with three panel antennas and a whip
	const mb = top + h, mt = mb + 3.6;
	f.post( K, 'steel', 1.9, - 0.4, mb, mt, 0.045, 10, true );
	f.post( K, 'steel', 1.9, - 0.4, mt, mt + 1.2, 0.012, 6 );
	for ( let i = 0; i < 3; i ++ ) {

		const a = i * Math.PI * 2 / 3 + 0.3;
		const s = 1.9 + Math.cos( a ) * 0.16, w = - 0.4 + Math.sin( a ) * 0.16;
		const g = new BoxGeometry( 0.26, 1.25, 0.09 );
		g.rotateY( - a + Math.PI / 2 );
		g.applyQuaternion( f.q );
		const p = f.p( s, mt - 0.8, w );
		g.translate( p.x, p.y, p.z );
		K.add( 'paint', g );

	}
	f.rail( K, 'steel', [ 1.9, mb + 1.0, - 0.4 ], [ 1.9 + 0.9, mb + 0.05, - 0.4 ], 0.02 );
	void mains;

}

// ------------------------------------------------------------------------------------------------ ExWi

// plan corners of the main block (outer face; from the pack's walls), top of the parapet and roof deck (pack, LiDAR -15.5 / -16.0)
const EXW = {
	W: [ 36.30, 98.20 ], N: [ 66.68, 63.27 ], E: [ 101.54, 93.62 ], S: [ 71.30, 128.40 ],
	top: - 15.6, deck: - 16.05,
	// low wing to the south-west (green roof with skylight domes) and the link at the south corner, both up to -27.44 (pack)
	wing: [ [ 21.30, 116.75 ], [ 36.30, 98.20 ], [ 49.88, 109.87 ], [ 42.02, 118.90 ], [ 90.37, 161.0 ], [ 82.59, 169.98 ] ],
	link: [ [ 65.43, 123.36 ], [ 71.26, 128.42 ], [ 63.72, 137.27 ], [ 57.59, 132.37 ] ],
	wingTop: - 27.44,
};

/**
 * One ExWi facade. Rows (measured on the north and south photographs against the 46 m facade, relative to the parapet top T):
 * second floor windows T-3.3..T-1.4, first floor T-6.8..T-4.8, ground floor T-11.1..T-8.4 (taller), each over a blue-grey metal strip
 * 0.5 m high; the parapet is the 1.4 m band above the top row. White two-light window units of ~1.7 m. Lower storeys (towards the
 * sunken courtyards) continue the pattern every 3.5 m.
 */
function exRows( T, gf ) {

	return [
		{ y0: T - 3.3, y1: T - 1.4, strip: 0.5 },
		{ y0: T - 6.8, y1: T - 4.8, strip: 0.5 },
		{ y0: gf[ 0 ], y1: gf[ 1 ], strip: 0.6 },
		{ y0: T - 12.4 - 3.5 + 1.0, y1: T - 12.4 - 3.5 + 3.0, strip: 0.45, lower: true },
		{ y0: T - 12.4 - 7.0 + 1.0, y1: T - 12.4 - 7.0 + 3.0, strip: 0.45, lower: true },
	];

}

/** window units in a row opening s0..s1: blue strip, sill flashing, white posts, two lights per unit with frames, glass, blinds */
function exRibbon( K, f, s0, s1, row, rnd, { unit = 1.7, depth = 0.35 } = {} ) {

	const { y0, y1, strip } = row;
	f.solidBox( K, s0, s1, y0, y1, - 0.2, - 0.085 ); // in front of glass, blinds and mullions
	f.box( K, 'blue', s0, s1, y0 - strip, y0 - 0.03, - depth, - 0.015, true );
	f.box( K, 'white', s0, s1, y0 - 0.03, y0, - depth, 0.03, true );
	const n = Math.max( 1, Math.round( ( s1 - s0 ) / unit ) ), uw = ( s1 - s0 ) / n;
	for ( let j = 0; j <= n; j ++ ) {

		const s = s0 + j * uw;
		f.box( K, 'white', Math.max( s0, s - 0.05 ), Math.min( s1, s + 0.05 ), y0, y1, - depth, - 0.04, true );

	}
	for ( let j = 0; j < n; j ++ ) {

		const a = s0 + j * uw + 0.05, b = a + uw - 0.1, m = ( a + b ) / 2;
		f.box( K, 'white', a, b, y0, y1, - 0.2, - 0.16 ); // frame plate behind the lights
		f.box( K, 'white', m - 0.03, m + 0.03, y0, y1, - 0.16, - 0.09 ); // centre mullion
		for ( const [ la, lb ] of [ [ a, m - 0.03 ], [ m + 0.03, b ] ] ) {

			const lit = rnd() < 0.14;
			f.pane( K, lit ? 'glassLit' : 'glass', la + 0.05, lb - 0.05, y0 + 0.06, y1 - 0.06, - 0.15 );
			if ( rnd() < 0.38 ) {

				const drop = ( rnd() < 0.5 ? 1 : 0.25 + 0.7 * rnd() ) * ( y1 - y0 - 0.12 );
				f.pane( K, 'blind', la + 0.06, lb - 0.06, y1 - 0.06 - drop, y1 - 0.06, - 0.13 );

			}

		}

	}

}

function buildExWi( K, ground, deep ) {

	const rnd = rng( 1232153 );
	const T = EXW.top;
	const { W, N, E, S } = EXW;
	const faces = {
		NW: new Face( N, W ), NE: new Face( E, N ), SE: new Face( S, E ), SW: new Face( W, S ),
	};
	const gfTall = [ T - 11.1, T - 8.4 ], gfLow = [ T - 10.6, T - 8.4 ];
	const cfg = {
		NW: { r0: 7.8, r1: 1.3, gf: gfTall, pipes: [ 2.6 ] },
		NE: { r0: 2.0, r1: 2.0, gf: gfTall, pipes: [ 0.4 ] },
		SE: { r0: 6.8, r1: 1.0, gf: null, pipes: [ 0.3 ] },
		SW: { r0: 3.5, r1: 2.4, gf: gfLow, pipes: [ 0.4, 45.6 ] },
	};
	const D = 0.35; // wall depth
	const out = {};
	for ( const [ name, f ] of Object.entries( faces ) ) {

		const c = cfg[ name ], L = f.L;
		let gmin = Infinity, gbot = Infinity;
		for ( let s = 0; s <= L; s += 0.5 ) {

			const g = ground( ...f.xz( s, 1.5 ) );
			gmin = Math.min( gmin, g );
			gbot = Math.min( gbot, g, ground( ...f.xz( s, 0.2 ) ), ground( ...f.xz( s, - 1.0 ) ) );

		}
		const yMin = gbot - 1.5; // well into the ground everywhere: no gap to fly under
		const rows = exRows( T, c.gf || gfTall ).filter( r => ! r.lower || r.y0 - r.strip > gmin + 0.2 );
		const rs0 = c.r0, rs1 = L - c.r1;
		const holes = [];
		const entrance = name === 'NW' ? exEntrancePlan( f, ground ) : null;
		for ( const r of rows ) {

			if ( name === 'SE' && r === rows[ 2 ] ) continue; // glazed ground floor under the slab (below)
			if ( entrance && r.y0 === c.gf[ 0 ] ) {

				holes.push( { s0: rs0, s1: entrance.e0, y0: r.y0 - r.strip, y1: r.y1 } );
				holes.push( { s0: entrance.e1, s1: rs1, y0: r.y0 - r.strip, y1: r.y1 } );
				holes.push( { s0: entrance.e0, s1: entrance.e1, y0: entrance.floor, y1: entrance.soffit } );

			} else holes.push( { s0: rs0, s1: rs1, y0: r.y0 - r.strip, y1: r.y1 } );

		}
		let se = null;
		if ( name === 'SE' ) {

			se = { g0: 6.8, g1: L - 0.6, floor: T - 12.4, head: T - 8.4 };
			holes.push( { s0: se.g0, s1: se.g1, y0: se.floor, y1: se.head } );

		}
		wallWithOpenings( K, f, 'exc', 0, L, yMin, T, - D, 0, holes, true );
		// the back of the wall (closes the window recesses; the collision surface): open where the entrance doors and the glazed
		// ground floor sit deeper than the windows
		const deep = [];
		if ( entrance ) deep.push( { s0: entrance.e0, s1: entrance.e1, y0: entrance.floor, y1: entrance.soffit } );
		if ( se ) deep.push( { s0: se.g0, s1: se.g1, y0: se.floor, y1: se.head } );
		wallWithOpenings( K, f, 'exc', 0, L, yMin, T, - D - 0.3, - D, deep, true );
		for ( const h of deep ) f.box( K, 'exc', h.s0, h.s1, h.y0, h.y1, - D - 0.5, - D - 0.3, true ); // behind the doors
		for ( const r of rows ) {

			if ( name === 'SE' && r === rows[ 2 ] ) continue;
			if ( entrance && r.y0 === c.gf[ 0 ] ) {

				exRibbon( K, f, rs0, entrance.e0, r, rnd );
				exRibbon( K, f, entrance.e1, rs1, r, rnd );

			} else exRibbon( K, f, rs0, rs1, r, rnd );

		}
		f.box( K, 'coping', - 0.03, L + 0.03, T - 0.06, T + 0.05, - D - 0.06, 0.05, true );
		for ( const s of c.pipes ) f.post( K, 'coping', s, 0.09, gmin - 0.2, T - 0.25, 0.055, 10, true );
		if ( entrance ) exEntrance( K, f, entrance, rnd );
		if ( se ) exSouthEast( K, f, se, rnd, ground );
		out[ name ] = { L: + L.toFixed( 2 ), gmin: + gmin.toFixed( 2 ), rows: rows.length };

	}
	// roof deck (gravel) inside the parapet
	const fNW = faces.NW, depth = faces.SW.L;
	fNW.box( K, 'gravel', D, fNW.L - D, EXW.deck - 0.3, EXW.deck, - depth + D, - D, true );
	exRoof( K, rnd );
	exAttic( K, rnd );
	exWing( K, ground, rnd );
	exForecourt( K, faces.NW, ground, rnd, deep );
	return out;

}

/** the north entrance as photographed (exwi_northside): positions along the facade from its left (north) end */
function exEntrancePlan( f, ground ) {

	const g = ground( ...f.xz( 33.5, 4.0 ) );
	const steps = 5, rise = 0.17;
	const F = g + steps * rise;
	// the canopy's soffit is level with the heads of the ground floor windows (photograph), 4.4 m over the landing
	return { e0: 29.9, e1: 34.8, c0: 29.7, c1: 37.4, floor: F, soffit: Math.max( F + 3.2, EXW.top - 8.4 ), g, steps, rise, run: 0.34, landing: 1.45 };

}

/**
 * Canopy on two slim round posts, recessed glass doors with the yellow "EX WI" sign, the beige panel with the number 5, a glass wind
 * screen with bird stickers on the right, five steps across the whole width with handrails at both sides, a planter wall on the right.
 */
function exEntrance( K, f, e, rnd ) {

	const { e0, e1, c0, c1, floor: F, soffit: SO, g, steps, rise, run, landing } = e;
	const rec = 0.55; // the doors sit back from the facade
	// recess: reveals and soffit
	f.box( K, 'exc', e0, e0 + 0.12, F, SO, - rec, 0, true );
	f.box( K, 'exc', e1 - 0.12, e1, F, SO, - rec, 0, true );
	f.box( K, 'canopy', e0, e1, SO - 0.05, SO, - rec, 0, true );
	// doors: aluminium frame with two leaves, side lights and a fanlight up to the soffit; the sign on the left side light
	const d0 = e0 + 0.12, d1 = 33.2;
	f.box( K, 'alu', d0, d1, F, SO - 0.05, - rec - 0.06, - rec, true );
	const lights = [ [ d0, d0 + 0.75 ], [ d0 + 0.75, d0 + 1.65 ], [ d0 + 1.65, d0 + 2.55 ], [ d0 + 2.55, d1 ] ];
	for ( const [ a, b ] of lights ) {

		f.pane( K, 'door', a + 0.05, b - 0.05, F + 0.05, F + 2.45, - rec + 0.005 );
		f.pane( K, 'glass', a + 0.05, b - 0.05, F + 2.55, SO - 0.1, - rec + 0.005 );
		f.box( K, 'alu', a - 0.03, a + 0.03, F, SO - 0.05, - rec, - rec + 0.04 );

	}
	f.box( K, 'alu', d0, d1, F + 2.45, F + 2.55, - rec, - rec + 0.04 );
	f.box( K, 'paint', d0 + 0.25, d0 + 0.45, F + 2.62, F + 2.68, - rec + 0.01, - rec + 0.05 ); // the lamp
	for ( const x of [ d0 + 1.2, d0 + 2.1 ] ) f.box( K, 'stainless', x - 0.015, x + 0.015, F + 0.8, F + 1.5, - rec + 0.01, - rec + 0.06 );
	f.pane( K, 'signExwi', d0 + 0.12, d0 + 0.62, F + 1.45, F + 1.95, - rec + 0.012, false );
	// the panel with the house number and the intercom
	f.box( K, 'panel', d1, e1 - 0.12, F + 1.0, SO - 0.05, - rec - 0.05, - rec + 0.02, true );
	f.box( K, 'canopy', d1, e1 - 0.12, F, F + 1.0, - rec - 0.05, - rec + 0.08, true );
	f.pane( K, 'sign5', d1 + 0.15, d1 + 0.45, F + 2.0, F + 2.3, - rec + 0.025, false );
	f.box( K, 'steel', d1 + 0.55, d1 + 0.75, F + 1.25, F + 1.55, - rec + 0.02, - rec + 0.06 );
	f.box( K, 'steel', d1 + 0.2, d1 + 0.9, F + 1.75, F + 1.8, - rec + 0.02, - rec + 0.05 );
	// landing and steps (each step a solid block down to below the ground)
	const sw0 = c0 + 0.1, sw1 = c1 - 0.5;
	f.box( K, 'step', sw0, sw1, g - 0.4, F, - rec, landing, true );
	for ( let i = 0; i < steps - 1; i ++ ) {

		const top = F - ( i + 1 ) * rise;
		f.box( K, 'step', sw0, sw1, g - 0.4, top, landing + i * run, landing + ( i + 1 ) * run, true );

	}
	const stairEnd = landing + ( steps - 1 ) * run;
	// handrails: posts and a sloping stainless rail at both sides of the stair, and along the landing
	for ( const s of [ sw0 + 0.12, sw1 - 0.12 ] ) {

		const pts = [ [ s, F + 0.95, 0.3 ], [ s, F + 0.95, landing ], [ s, g + 0.95, stairEnd + 0.15 ] ];
		f.rail( K, 'stainless', pts[ 0 ], pts[ 1 ], 0.022, 8, true );
		f.rail( K, 'stainless', pts[ 1 ], pts[ 2 ], 0.022, 8, true );
		f.post( K, 'stainless', s, 0.3, F, F + 0.95, 0.02 );
		f.post( K, 'stainless', s, landing, F, F + 0.95, 0.02 );
		f.post( K, 'stainless', s, stairEnd + 0.15, g, g + 0.95, 0.02 );

	}
	// canopy: thin slab with a fascia, on two slim posts standing at the foot of the stair
	const cd = stairEnd + 0.35, cy = SO;
	f.box( K, 'canopy', c0, c1, cy, cy + 0.12, 0, cd, true );
	f.box( K, 'canopy', c0, c1, cy + 0.12, cy + 0.5, cd - 0.08, cd, true ); // fascia
	f.box( K, 'canopy', c0, c0 + 0.08, cy + 0.12, cy + 0.5, 0, cd - 0.08, true );
	f.box( K, 'canopy', c1 - 0.08, c1, cy + 0.12, cy + 0.5, 0, cd - 0.08, true );
	f.box( K, 'coping', c0, c1, cy + 0.12, cy + 0.14, 0, cd - 0.08 );
	for ( const s of [ 31.1, 37.0 ] ) f.post( K, 'canopy', s, cd - 0.25, g, cy, 0.055, 10, true );
	// glass wind screen on the right, from the facade to the right post, with black bird stickers
	f.box( K, 'steel', c1 - 0.45, c1 - 0.4, F, cy, 0, 0.05 );
	const sg = new PlaneGeometry( cd - 0.3, cy - F - 0.1 );
	const q = new Quaternion().setFromAxisAngle( UP, Math.PI / 2 ).premultiply( f.q );
	sg.applyQuaternion( q );
	const sp = f.p( c1 - 0.42, ( F + cy ) / 2, ( cd - 0.3 ) / 2 + 0.05 );
	sg.translate( sp.x, sp.y, sp.z );
	K.add( 'screenGlass', sg, true );
	for ( let i = 0; i < 9; i ++ ) {

		const st = new BoxGeometry( 0.006, 0.09, 0.16 );
		st.rotateX( ( rnd() - 0.5 ) * 1.2 );
		st.applyQuaternion( f.q );
		const p = f.p( c1 - 0.42, F + 0.5 + rnd() * 2.2, 0.3 + rnd() * ( cd - 0.7 ) );
		st.translate( p.x, p.y, p.z );
		K.add( 'paintDark', st );

	}
	// low planter wall beside the stair on the right
	f.box( K, 'exc', c1 - 0.45, c1 + 2.2, g - 0.3, F - 0.1, landing - 0.2, stairEnd + 0.5, true );
	f.box( K, 'soil', c1 - 0.3, c1 + 2.05, F - 0.12, F - 0.08, landing - 0.05, stairEnd + 0.35 );

}

/** south-east: the glazed ground floor on a gallery under a thin projecting slab, a roller shutter and a door with the sign */
function exSouthEast( K, f, se, rnd, ground ) {

	const { g0, g1, floor: F, head: Hd } = se;
	// curtain wall: dark frames every ~1.7 m, a transom, glass
	f.box( K, 'aluDark', g0, g1, F, Hd, - 0.42, - 0.36, true );
	f.box( K, 'shutter', g0, g0 + 2.7, F, Hd - 0.3, - 0.36, - 0.3 );
	const n = Math.round( ( g1 - g0 - 2.7 ) / 1.7 ), uw = ( g1 - g0 - 2.7 ) / n;
	for ( let j = 0; j < n; j ++ ) {

		const a = g0 + 2.7 + j * uw, b = a + uw;
		f.box( K, 'aluDark', a - 0.04, a + 0.04, F, Hd, - 0.36, - 0.28 );
		f.box( K, 'aluDark', a, b, F + 2.6, F + 2.66, - 0.36, - 0.3 );
		f.pane( K, j === 1 ? 'door' : ( rnd() < 0.2 ? 'glassLit' : 'glass' ), a + 0.05, b - 0.05, F + 0.05, F + 2.58, - 0.35 );
		f.pane( K, 'glass', a + 0.05, b - 0.05, F + 2.68, Hd - 0.05, - 0.35 );

	}
	f.pane( K, 'signExwi', g0 + 2.7 + uw + 0.15, g0 + 2.7 + uw + 0.6, F + 1.4, F + 1.85, - 0.34, false );
	// slab over the gallery (its thin white edge runs past the east corner) and the gallery itself with its parapet
	f.box( K, 'canopy', g0 - 0.3, f.L + 1.6, Hd, Hd + 0.36, 0, 2.6, true );
	f.box( K, 'step', g0 - 0.3, f.L, F - 0.35, F, - 0.35, 2.4, true );
	f.box( K, 'exc', g0 - 0.3, f.L, F, F + 0.95, 2.2, 2.4, true );
	f.rail( K, 'stainless', [ g0 - 0.3, F + 1.05, 2.3 ], [ f.L, F + 1.05, 2.3 ], 0.025, 8, true );
	// where the sunken courtyard lies in front, the gallery stands on round concrete pillars
	for ( let s = g0 + 1.0; s < f.L - 0.5; s += 5.2 ) {

		const g = ground( ...f.xz( s, 1.8 ) );
		if ( g < F - 0.8 ) f.post( K, 'exc', s, 1.8, g - 0.3, F - 0.35, 0.22, 12, true );

	}

}

/** a point on the main roof: a from the south-west face (towards north-east), b from the north-west face (towards south-east) */
function exRoofPoint( a, b ) {

	const { W, N, S } = EXW;
	const La = Math.hypot( N[ 0 ] - W[ 0 ], N[ 1 ] - W[ 1 ] ), Lb = Math.hypot( S[ 0 ] - W[ 0 ], S[ 1 ] - W[ 1 ] );
	const ua = [ ( N[ 0 ] - W[ 0 ] ) / La, ( N[ 1 ] - W[ 1 ] ) / La ], ub = [ ( S[ 0 ] - W[ 0 ] ) / Lb, ( S[ 1 ] - W[ 1 ] ) / Lb ];
	return [ W[ 0 ] + ua[ 0 ] * a + ub[ 0 ] * b, W[ 1 ] + ua[ 1 ] * a + ub[ 1 ] * b ];

}

/**
 * The roof as photographed: a free-standing guardrail with curved braces set back from the north-west edge; a terrace at the west corner
 * screened with brushwood mats, a grey plant box with louvres, a dark triangular panel and a small dish; a low railing along the other
 * edges; the big white dish near the south corner (LiDAR: 3 m blob there), a second white dish on the south-west side (LiDAR), a black
 * dish near the east end of the south-east edge and a small mast with rod antennas (photographs).
 */
function exRoof( K, rnd ) {

	const dk = EXW.deck;
	const { W, N, S } = EXW;
	const fa = new Face( W, N ); // s = a (from the south-west face towards north-east), w = b (from the north-west face)
	const La = fa.L, Lb = Math.hypot( S[ 0 ] - W[ 0 ], S[ 1 ] - W[ 1 ] );
	const at = ( a, b, y ) => fa.p( a, y, b ); // the face's outward normal points from the north-west edge into the roof
	// --- guardrail behind the north-west edge
	const b0 = 2.0, g0 = 13.1, g1 = 35.6;
	for ( let a = g0; a <= g1 + 1e-6; a += ( g1 - g0 ) / 8 ) {

		railXYZ( K, 'steel', at( a, b0, dk ), at( a, b0, dk + 1.2 ), 0.024, 6, true );
		// curved brace from the top of the post down to the deck
		const pts = [];
		for ( let i = 0; i <= 6; i ++ ) {

			const t = i / 6 * Math.PI / 2;
			pts.push( at( a + 0.75 * Math.sin( t ), b0 + 0.05, dk + 1.2 * Math.cos( t ) ) );

		}
		const tube = new TubeGeometry( new CatmullRomCurve3( pts ), 8, 0.02, 5, false );
		K.add( 'steel', tube );
		const foot = at( a + 0.75, b0 + 0.05, dk + 0.06 );
		K.add( 'stone', new BoxGeometry( 0.3, 0.12, 0.5 ).applyQuaternion( fa.q ).translate( foot.x, foot.y, foot.z ) );

	}
	for ( const h of [ 1.2, 0.62 ] ) railXYZ( K, 'steel', at( g0, b0, dk + h ), at( g1, b0, dk + h ), 0.022, 6, h > 1 );
	// folding end section at the north end
	for ( let i = 0; i <= 5; i ++ ) railXYZ( K, 'steel', at( g1 + 0.2 + i * 0.18, b0 - i * 0.12, dk ), at( g1 + 0.2 + i * 0.18, b0 - i * 0.12, dk + 1.1 - i * 0.12 ), 0.012, 5 );
	// --- low railing along the north-east, south-east and south-west edges (not around the screened terrace)
	const edge = 0.45;
	const runs = [
		[ [ La - edge, 1.0 ], [ La - edge, Lb - 1.0 ] ], // north-east
		[ [ 1.0, Lb - edge ], [ La - 1.0, Lb - edge ] ], // south-east
		[ [ edge, 13.0 ], [ edge, Lb - 1.0 ] ], // south-west
	];
	for ( const [ p0, p1 ] of runs ) {

		const len = Math.hypot( p1[ 0 ] - p0[ 0 ], p1[ 1 ] - p0[ 1 ] ), n = Math.ceil( len / 2.5 );
		for ( let i = 0; i <= n; i ++ ) {

			const a = p0[ 0 ] + ( p1[ 0 ] - p0[ 0 ] ) * i / n, b = p0[ 1 ] + ( p1[ 1 ] - p0[ 1 ] ) * i / n;
			railXYZ( K, 'steel', at( a, b, dk ), at( a, b, dk + 1.05 ), 0.018, 5 );

		}
		railXYZ( K, 'steel', at( p0[ 0 ], p0[ 1 ], dk + 1.05 ), at( p1[ 0 ], p1[ 1 ], dk + 1.05 ), 0.02, 6, true );
		railXYZ( K, 'steel', at( p0[ 0 ], p0[ 1 ], dk + 0.55 ), at( p1[ 0 ], p1[ 1 ], dk + 0.55 ), 0.014, 5 );

	}
	// --- terrace at the west corner: brushwood screens on a light frame, grey plant box, dark triangular panel, small dish
	const screen = ( a0, b0_, a1, b1, h ) => {

		const p = at( a0, b0_, 0 ), q = at( a1, b1, 0 );
		const fs = new Face( [ p.x, p.z ], [ q.x, q.z ] );
		fs.box( K, 'screen', 0, fs.L, dk + 0.1, dk + h, - 0.03, 0.03, true );
		for ( let s = 0; s <= fs.L + 1e-6; s += fs.L / Math.max( 1, Math.round( fs.L / 2.4 ) ) ) fs.post( K, 'steel', s, 0.05, dk, dk + h + 0.05, 0.022 );

	};
	screen( 4.7, 0.75, 7.4, 0.75, 1.85 );
	screen( 7.5, 0.75, 11.3, 0.75, 0.95 );
	screen( 0.75, 0.6, 0.75, 12.5, 1.6 );
	{

		const p = at( 3.95, 1.4, 0 );
		const fb = new Face( [ p.x - fa.r[ 0 ] * 0.85, p.z - fa.r[ 1 ] * 0.85 ], [ p.x + fa.r[ 0 ] * 0.85, p.z + fa.r[ 1 ] * 0.85 ] );
		fb.box( K, 'louvre', 0, 1.7, dk, dk + 1.75, - 0.75, 0.75, true );
		fb.box( K, 'coping', - 0.03, 1.73, dk + 1.75, dk + 1.82, - 0.78, 0.78 );

	}
	{

		// the dark triangle (a sail-like panel with white dots) on a post
		const base = at( 11.4, 1.0, dk ), apex = at( 12.3, 1.0, dk + 1.95 ), b2 = at( 12.6, 1.0, dk );
		const g = new BufferGeometry();
		const v = [ base, b2, apex ];
		g.setAttribute( 'position', new Float32BufferAttribute( v.flatMap( p => [ p.x, p.y, p.z ] ), 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( [ 0, 1, 2 ].flatMap( () => [ - fa.n[ 0 ], 0, - fa.n[ 1 ] ] ), 3 ) );
		g.setAttribute( 'uv', new Float32BufferAttribute( [ 0, 0, 1, 0, 0.6, 1 ], 2 ) );
		K.add( 'sail', g, true );
		railXYZ( K, 'steel', at( 12.6, 1.05, dk ), at( 12.3, 1.05, dk + 2.0 ), 0.02, 5 );

	}
	const small = ( a, b, D, az, el, key, mast ) => {

		const c = at( a, b, dk + mast );
		railXYZ( K, 'steel', at( a, b, dk ), c, 0.035, 8, true );
		dish( K, key, c.clone().addScaledVector( aim( az, el ), D * 0.12 ), aim( az, el ), D, D * 0.12, { rim: D * 0.012 } );

	};
	small( 11.0, 1.6, 0.7, 175, 34, 'dishW', 0.9 );
	// --- dishes: big white one near the south corner (3 m, perforated rim, on a steel frame), white one on the south-west side,
	// black one near the east end of the south-east edge, all pointing roughly south at the geostationary arc
	{

		const a = 8.5, b = 42.5, D = 3.0;
		const dir = aim( 180, 34 );
		const c = at( a, b, dk + 2.1 );
		const back = dish( K, 'dishW', c, dir, D, 0.42, { rim: 0.09, feedLen: 0.45 } );
		// dark perforations around the rim
		const q = new Quaternion().setFromUnitVectors( UP, dir );
		for ( let i = 0; i < 28; i ++ ) {

			const t = i / 28 * Math.PI * 2;
			const p = new Vector3( Math.cos( t ) * D * 0.465, 0.01, Math.sin( t ) * D * 0.465 ).applyQuaternion( q ).add( c );
			K.add( 'paintDark', new SphereGeometry( 0.045, 6, 4 ).translate( p.x, p.y, p.z ) );

		}
		// pedestal: a box and a steel frame up to the back of the dish
		const fp = new Face( [ at( a - 0.8, b, 0 ).x, at( a - 0.8, b, 0 ).z ], [ at( a + 0.8, b, 0 ).x, at( a + 0.8, b, 0 ).z ] );
		fp.box( K, 'louvre', 0, 1.6, dk, dk + 0.9, - 0.6, 0.6, true );
		railXYZ( K, 'steel', at( a, b, dk + 0.9 ), back, 0.09, 10, true );
		for ( const da of [ - 0.6, 0.6 ] ) railXYZ( K, 'steel', at( a + da, b + 0.4, dk + 0.9 ), back.clone().addScaledVector( new Vector3( fa.r[ 0 ], 0, fa.r[ 1 ] ), da * 0.5 ), 0.035, 6 );

	}
	small( 6.4, 20.0, 1.35, 160, 35, 'dishW', 1.3 ); // in front of the set-back storey (exAttic)
	small( 37.0, 44.2, 1.1, 172, 33, 'dishB', 1.2 );
	// small mast with a box, rod antennas next to the big dish
	railXYZ( K, 'steel', at( 14.0, 45.2, dk ), at( 14.0, 45.2, dk + 2.6 ), 0.03, 6, true );
	K.add( 'paint', new BoxGeometry( 0.18, 0.3, 0.12 ).applyQuaternion( fa.q ).translate( ...at( 14.0, 45.05, dk + 1.9 ).toArray() ) );
	for ( const [ a, b, h ] of [ [ 10.8, 44.8, 1.8 ], [ 6.4, 44.6, 1.5 ], [ 3.0, 43.9, 1.2 ] ] ) railXYZ( K, 'steel', at( a, b, dk ), at( a, b, dk + h ), 0.012, 5 );
	void rnd;

}

/** a flat quad p0 p1 p2 p3 (counter-clockwise seen from the side it faces), uv 0..1 */
function quad( kit, key, p0, p1, p2, p3, solid = false ) {

	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( [ p0, p1, p2, p0, p2, p3 ].flatMap( p => [ p.x, p.y, p.z ] ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( [ 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 ], 2 ) );
	g.computeVertexNormals();
	if ( solid ) kit.solid( g );
	kit.add( key, g, true );

}

/**
 * The set-back top storey in the middle of the roof. Not visible in the owner's ground-level photographs (it stands 4-7 m behind the
 * parapet); outline and heights from the LiDAR surface model (swissSURFACE3D, 1 m cells, tools/roofscan.mjs-style scan): a north strip
 * 3.4 m above the roof deck, the main part 2.75 m, a 3.75 m block along the south-east side, a raised middle (3.2 m) between two glazed
 * lantern ridges that reach 4.5-5 m, a plant room of over 5 m and a 2 m annex at the north corner. The walls continue the building's
 * pattern (board-formed concrete, a band of white two-light windows with blinds over the blue-grey strip); that is an assumption.
 * Plan coordinates (a, b) as in exRoof: a from the west corner towards north (along the north-west face), b towards south.
 */
function exAttic( K, rnd ) {

	const dk = EXW.deck;
	const P = ( a, b ) => exRoofPoint( a, b );
	const D = 0.3;
	// block: [a0, a1, b0, b1, height above the deck, windows on the sides NW, NE, SE, SW (s ranges in a / b, or true / false)]
	const blocks = [
		{ a0: 5.5, a1: 37.6, b0: 3.8, b1: 9.8, h: 3.4, win: { NW: true, NE: false, SE: [ 5.5, 8.8 ], SW: true } },
		{ a0: 8.8, a1: 37.6, b0: 9.8, b1: 33.6, h: 2.75, win: { NW: null, NE: [ 14.0, 33.6 ], SE: null, SW: true } },
		{ a0: 8.8, a1: 37.6, b0: 33.6, b1: 39.3, h: 3.75, win: { NW: false, NE: true, SE: true, SW: true } },
		{ a0: 21.0, a1: 28.5, b0: 14.0, b1: 33.6, h: 3.2, win: { NW: false, NE: false, SE: null, SW: false } },
		{ a0: 37.6, a1: 41.3, b0: 3.8, b1: 14.0, h: 2.0, win: { NW: false, NE: false, SE: false, SW: null } },
	];
	for ( const bl of blocks ) {

		const top = dk + bl.h;
		const poly = [ P( bl.a0, bl.b0 ), P( bl.a1, bl.b0 ), P( bl.a1, bl.b1 ), P( bl.a0, bl.b1 ) ];
		const faces = polygonFaces( poly ); // edges: NW (b0), NE (a1), SE (b1), SW (a0)
		const names = [ 'NW', 'NE', 'SE', 'SW' ];
		faces.forEach( ( f, i ) => {

			const w = bl.win[ names[ i ] ];
			if ( w === null ) return; // against a higher or equal block: hidden
			// s on this face from its A end; map a / b ranges for partial window runs
			const holes = [], row = { y0: dk + 0.95, y1: top - 0.55, strip: 0.35 };
			let runs = [];
			if ( w === true ) runs = [ [ 0.9, f.L - 0.9 ] ];
			else if ( Array.isArray( w ) ) {

				// a run given in plan coordinates along the edge: find s of its ends
				const along = names[ i ] === 'NW' || names[ i ] === 'SE';
				const e0 = along ? P( w[ 0 ], names[ i ] === 'NW' ? bl.b0 : bl.b1 ) : P( names[ i ] === 'NE' ? bl.a1 : bl.a0, w[ 0 ] );
				const e1 = along ? P( w[ 1 ], names[ i ] === 'NW' ? bl.b0 : bl.b1 ) : P( names[ i ] === 'NE' ? bl.a1 : bl.a0, w[ 1 ] );
				const sOf = q => ( q[ 0 ] - f.A[ 0 ] ) * f.r[ 0 ] + ( q[ 1 ] - f.A[ 1 ] ) * f.r[ 1 ];
				const s0 = Math.max( 0.9, Math.min( sOf( e0 ), sOf( e1 ) ) ), s1 = Math.min( f.L - 0.9, Math.max( sOf( e0 ), sOf( e1 ) ) );
				if ( s1 - s0 > 1.5 ) runs = [ [ s0, s1 ] ];

			}
			if ( row.y1 - row.y0 < 0.9 ) runs = [];
			for ( const [ s0, s1 ] of runs ) holes.push( { s0, s1, y0: row.y0 - row.strip, y1: row.y1 } );
			wallWithOpenings( K, f, 'exc', 0, f.L, dk - 0.05, top, - D, 0, holes, true );
			f.box( K, 'exc', 0.02, f.L - 0.02, dk - 0.05, top, - D - 0.25, - D, true ); // back of the window recesses
			for ( const [ s0, s1 ] of runs ) exRibbon( K, f, s0, s1, row, rnd, { unit: 1.7, depth: D } );
			f.box( K, 'coping', - 0.03, f.L + 0.03, top - 0.05, top + 0.05, - D - 0.06, 0.05, true );

		} );
		polygonTop( K, 'gravel', poly, top - 0.04, true );

	}
	// two glazed lantern ridges running from north-west to south-east, on an upstand over the main roof
	for ( const [ aL, aR ] of [ [ 17.0, 21.0 ], [ 28.5, 32.5 ] ] ) {

		const b0 = 14.0, b1 = 33.6, base = dk + 2.75, eave = dk + 3.3, ridge = dk + 4.8, am = ( aL + aR ) / 2;
		const p = ( a, b, y ) => { const q = P( a, b ); return new Vector3( q[ 0 ], y, q[ 1 ] ); };
		const poly = [ P( aL, b0 ), P( aR, b0 ), P( aR, b1 ), P( aL, b1 ) ];
		for ( const f of polygonFaces( poly ) ) {

			f.box( K, 'exc', 0, f.L, base - 0.05, eave, - 0.25, 0, true );
			f.box( K, 'coping', - 0.03, f.L + 0.03, eave - 0.04, eave + 0.04, - 0.3, 0.05, true );

		}
		// slopes (glass), gable ends (white panels), glazing bars, ridge cap
		const n = 14;
		for ( let i = 0; i < n; i ++ ) {

			const ba = b0 + ( b1 - b0 ) * i / n, bb = b0 + ( b1 - b0 ) * ( i + 1 ) / n;
			quad( K, 'glass', p( aL, ba, eave ), p( aL, bb, eave ), p( am, bb, ridge ), p( am, ba, ridge ), true );
			quad( K, 'glass', p( aR, bb, eave ), p( aR, ba, eave ), p( am, ba, ridge ), p( am, bb, ridge ), true );

		}
		for ( let i = 0; i <= n; i ++ ) {

			const b = b0 + ( b1 - b0 ) * i / n;
			railXYZ( K, 'white', p( aL, b, eave + 0.03 ), p( am, b, ridge + 0.03 ), 0.025, 4 );
			railXYZ( K, 'white', p( aR, b, eave + 0.03 ), p( am, b, ridge + 0.03 ), 0.025, 4 );

		}
		railXYZ( K, 'coping', p( am, b0 - 0.05, ridge + 0.04 ), p( am, b1 + 0.05, ridge + 0.04 ), 0.06, 6, true );
		for ( const b of [ b0, b1 ] ) {

			const v = [ p( aL, b, eave ), p( aR, b, eave ), p( am, b, ridge ) ];
			for ( const order of [ [ 0, 1, 2 ], [ 0, 2, 1 ] ] ) { // both sides

				const g = new BufferGeometry();
				g.setAttribute( 'position', new Float32BufferAttribute( order.flatMap( i => [ v[ i ].x, v[ i ].y, v[ i ].z ] ), 3 ) );
				g.computeVertexNormals();
				if ( order[ 1 ] === 1 ) K.solid( g );
				K.add( 'white', g );

			}

		}

	}
	// plant room on the main roof (louvred, > 5 m above the deck in the LiDAR)
	{

		const poly = [ P( 9.2, 14.0 ), P( 14.6, 14.0 ), P( 14.6, 18.0 ), P( 9.2, 18.0 ) ];
		const top = dk + 5.1;
		for ( const f of polygonFaces( poly ) ) {

			f.box( K, 'louvre', 0, f.L, dk + 2.7, top - 0.25, - 0.2, 0, true );
			f.box( K, 'exc', 0, f.L, top - 0.25, top, - 0.2, 0.02, true );
			f.box( K, 'coping', - 0.03, f.L + 0.03, top - 0.03, top + 0.05, - 0.25, 0.05, true );

		}
		polygonTop( K, 'gravel', poly, top - 0.04, true );

	}
	// roof hatches and vents on the storey's roofs
	for ( const [ a, b, h ] of [ [ 24.5, 20.0, 3.2 ], [ 25.0, 29.5, 3.2 ], [ 15.0, 36.5, 3.75 ], [ 35.0, 25.0, 2.75 ], [ 12.0, 6.5, 3.4 ] ] ) {

		const q = P( a, b ), y = dk + h;
		const f = new Face( q, [ q[ 0 ] + 1, q[ 1 ] ] );
		f.box( K, 'coping', - 0.35, 0.35, y - 0.05, y + 0.45, - 0.35, 0.35, true );

	}

}

/** the low wing (south-west) and the link at the south corner: concrete with a band of windows, green roof with skylight domes */
function exWing( K, ground, rnd ) {

	const top = EXW.wingTop;
	for ( const [ poly, domes ] of [ [ EXW.wing, true ], [ EXW.link, false ] ] ) {

		const faces = polygonFaces( poly );
		for ( const f of faces ) {

			let gmin = Infinity, gbot = Infinity;
			for ( let s = 0; s <= f.L; s += 0.5 ) {

				const g = ground( ...f.xz( s, 1.2 ) );
				gmin = Math.min( gmin, g );
				gbot = Math.min( gbot, g, ground( ...f.xz( s, 0.2 ) ), ground( ...f.xz( s, - 1.0 ) ) );

			}
			// skip the faces that lie against the main block (they are inside it)
			if ( f.L < 0.3 || insideMain( f.xz( f.L / 2, 0.5 ) ) ) continue;
			const yMin = gbot - 1.5;
			const rows = [];
			for ( let y = top - 1.6; y - 2.0 > gmin + 0.6; y -= 3.5 ) rows.push( { y0: y - 2.0, y1: y, strip: 0.45 } );
			const r0 = 1.5, r1 = f.L - 1.5;
			const holes = f.L > 6 ? rows.map( r => ( { s0: r0, s1: r1, y0: r.y0 - r.strip, y1: r.y1 } ) ) : [];
			wallWithOpenings( K, f, 'exc', 0, f.L, yMin, top + 0.35, - 0.35, 0, holes, true );
			f.box( K, 'exc', 0, f.L, yMin, top + 0.35, - 0.65, - 0.35, true );
			if ( f.L > 6 ) for ( const r of rows ) exRibbon( K, f, r0, r1, r, rnd );
			f.box( K, 'coping', - 0.02, f.L + 0.02, top + 0.3, top + 0.4, - 0.4, 0.04, true );

		}
		polygonTop( K, 'sedum', poly, top + 0.05, true );
		if ( domes ) {

			for ( const [ a, b ] of [ [ - 6.0, 6.5 ], [ - 6.0, 11.5 ], [ - 15.0, 30.0 ], [ - 15.0, 38.0 ], [ - 15.0, 46.0 ], [ - 15.0, 54.0 ] ] ) {

				const p = exRoofPoint( a, b );
				const fd = new Face( [ p[ 0 ] - 0.7, p[ 1 ] ], [ p[ 0 ] + 0.7, p[ 1 ] ] );
				fd.box( K, 'exc', 0, 1.4, top, top + 0.3, - 0.7, 0.7, true );
				const dome = new SphereGeometry( 0.62, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2 );
				dome.scale( 1, 0.45, 1 );
				dome.translate( p[ 0 ], top + 0.3, p[ 1 ] );
				K.add( 'dome', dome );

			}

		}

	}

}

function insideMain( p ) {

	const { W, N, S } = EXW;
	const La = Math.hypot( N[ 0 ] - W[ 0 ], N[ 1 ] - W[ 1 ] ), Lb = Math.hypot( S[ 0 ] - W[ 0 ], S[ 1 ] - W[ 1 ] );
	const dx = p[ 0 ] - W[ 0 ], dz = p[ 1 ] - W[ 1 ];
	const a = ( dx * ( N[ 0 ] - W[ 0 ] ) + dz * ( N[ 1 ] - W[ 1 ] ) ) / La, b = ( dx * ( S[ 0 ] - W[ 0 ] ) + dz * ( S[ 1 ] - W[ 1 ] ) ) / Lb;
	return a > - 0.2 && a < La + 0.2 && b > - 0.2 && b < Lb + 0.2;

}

/** forecourt in front of the north entrance: the low oval concrete planters with shrubs and the railing along the facade base */
function exForecourt( K, f, ground, rnd, deep ) {

	const oval = ( s, w, rx, rz, h ) => {

		const g0 = ground( ...f.xz( s, w ) );
		const shape = new Shape();
		shape.absellipse( 0, 0, rx, rz, 0, Math.PI * 2, false, 0 );
		const pts = shape.getPoints( 32 );
		// wall of the planter: a band of boxes around the ellipse
		for ( let i = 0; i < pts.length - 1; i ++ ) {

			const a = pts[ i ], b = pts[ i + 1 ];
			const pa = f.xz( s + a.x, w + a.y ), pb = f.xz( s + b.x, w + b.y );
			const fs = new Face( pa, pb );
			fs.box( K, 'exc', - 0.02, fs.L + 0.02, g0 - 0.3, g0 + h, - 0.25, 0, true );

		}
		// soil and shrubs
		const soil = new Shape( pts.map( p => { const q = f.xz( s + p.x * 0.97, w + p.y * 0.95 ); return new Vector2( q[ 0 ], - q[ 1 ] ); } ) );
		const sg = new ShapeGeometry( soil );
		sg.rotateX( - Math.PI / 2 );
		sg.translate( 0, g0 + h - 0.12, 0 );
		K.solid( sg ); // the bird lands on the soil and cannot fly below it
		K.add( 'soil', sg );
		for ( let i = 0; i < Math.round( rx * rz * 0.5 ); i ++ ) {

			const t = rnd() * Math.PI * 2, rr = Math.sqrt( rnd() ) * 0.8;
			const p = f.p( s + Math.cos( t ) * rx * rr, g0 + h, w + Math.sin( t ) * rz * rr );
			const r = 0.25 + rnd() * 0.35;
			const b = new SphereGeometry( r, 7, 5 );
			b.scale( 1, 0.75, 1 );
			b.translate( p.x, p.y - 0.05 + r * 0.4, p.z );
			K.add( 'shrub', b );

		}

	};
	oval( 24.0, 9.5, 6.2, 1.8, 0.55 );
	oval( 4.8, 5.5, 4.8, 1.0, 0.55 );
	// the strip between the facade and the low fence (photograph: shrubs and gravel at the level of the forecourt). The terrain model
	// has a narrow trench there (a light well, under the paving as it is drawn): the bed closes it so nothing ends up under the paving.
	for ( const [ s0, s1 ] of [ [ 0.2, 29.6 ], [ 37.5, f.L - 0.2 ] ] ) {

		for ( let a = s0; a < s1 - 1e-6; a += 1.0 ) {

			const b = Math.min( s1, a + 1.0 );
			let top = - Infinity, bot = Infinity;
			for ( const s of [ a, ( a + b ) / 2, b ] ) {

				top = Math.max( top, ground( ...f.xz( s, 1.2 ) ) );
				for ( const w of [ 0.1, 0.45, 0.8 ] ) bot = Math.min( bot, deep( ...f.xz( s, w ) ) );

			}
			f.box( K, 'gravel', a, b, Math.min( bot, top ) - 0.4, top + 0.025, 0, 0.82, true );

		}

	}
	// railing along the base of the facade (left and right of the entrance)
	for ( const [ s0, s1 ] of [ [ 7.8, 29.4 ], [ 38.2, f.L - 1.3 ] ] ) {

		for ( let s = s0; s <= s1 + 1e-6; s += ( s1 - s0 ) / Math.round( ( s1 - s0 ) / 1.8 ) ) {

			const g = ground( ...f.xz( s, 0.8 ) );
			f.box( K, 'steel', s - 0.02, s + 0.02, g - 0.1, g + 0.85, 0.78, 0.82 );

		}
		const g0 = ground( ...f.xz( s0, 0.8 ) ), g1 = ground( ...f.xz( s1, 0.8 ) );
		f.rail( K, 'steel', [ s0, g0 + 0.85, 0.8 ], [ s1, g1 + 0.85, 0.8 ], 0.02, 6, true );
		for ( let s = s0 + 0.12; s < s1; s += 0.13 ) {

			const g = ground( ...f.xz( s, 0.8 ) );
			f.box( K, 'steel', s - 0.006, s + 0.006, g + 0.05, g + 0.85, 0.794, 0.806 );

		}

	}

}

// ------------------------------------------------------------------------------------------------ public

export class Landmarks3D {

	/**
	 * world: the World (terrain must be loaded). g6: { walls (extractWalls), meta } or null; exwi: true when the ExWi pack mesh was
	 * dropped and has to be built here.
	 */
	constructor( world, { g6 = null, exwi = false } = {} ) {

		this.group = new Group();
		this.group.name = 'landmarks3d';
		this.fill = new Group(); // G6 panes where the office is (drawn only without the office)
		this.fill.name = 'officeFill';
		this.group.add( this.fill );
		// the ground as it is drawn (streets, paths, grass; World.groundHit), not the 2 m height grid: steps and kerbs stand on it
		const ground = ( x, z ) => {

			const h = world.heightAt( x, z );
			const gh = world.groundHit?.( x, z, h + 3, 8 );
			return gh ? gh.point.y : h;

		};
		this.textures = [];
		const T = t => { this.textures.push( t ); return t; };
		const std = o => new MeshStandardMaterial( { roughness: 0.85, metalness: 0, ...o } );
		const glassMap = T( glassTexture() );
		const boardMap = T( boardTexture() );
		const signExwi = T( signTexture( ( g, w, h ) => {

			g.fillStyle = '#f1d21c'; g.fillRect( 0, 0, w, h );
			g.fillStyle = '#111'; g.font = 'bold 50px Arial, Helvetica, sans-serif'; g.textBaseline = 'alphabetic';
			g.fillText( 'EX', 14, 58 ); g.fillText( 'WI', 14, 112 );

		} ) );
		const sign5 = T( signTexture( ( g, w, h ) => {

			g.fillStyle = '#d9d3c3'; g.fillRect( 0, 0, w, h );
			g.fillStyle = '#1a1a1a'; g.font = 'bold 96px Arial, Helvetica, sans-serif'; g.fillText( '5', 36, 104 );

		} ) );
		const sailMap = T( signTexture( ( g, w, h ) => {

			g.fillStyle = '#23262b'; g.fillRect( 0, 0, w, h );
			const rnd = rng( 3 );
			g.fillStyle = '#e8e8e8';
			for ( let i = 0; i < 26; i ++ ) { g.beginPath(); g.arc( rnd() * w, rnd() * h, 2 + rnd() * 3, 0, Math.PI * 2 ); g.fill(); }

		} ) );
		this.materials = {
			g6c: std( { map: T( aggregateTexture() ), roughness: 0.96 } ),
			joint: std( { color: 0x1c1b1a, roughness: 1 } ),
			exc: std( { map: boardMap, roughness: 0.92 } ),
			g6s: std( { map: boardMap, color: 0x9b9a98, roughness: 0.95 } ),
			panel: std( { color: 0xd8d1c0, roughness: 0.8 } ),
			alu: std( { color: 0xaeb2b5, roughness: 0.42, metalness: 0.5 } ),
			aluDark: std( { color: 0x4b5055, roughness: 0.45, metalness: 0.5 } ),
			post: std( { color: 0xbfc2c4, roughness: 0.5, metalness: 0.3 } ),
			white: std( { color: 0xebebe6, roughness: 0.5 } ),
			glass: std( { map: glassMap, roughness: 0.12, metalness: 0.3 } ),
			glassLit: std( { map: glassMap, roughness: 0.12, metalness: 0.3, emissive: 0xffd49a, emissiveIntensity: 0 } ),
			door: std( { map: glassMap, color: 0x8a96a2, roughness: 0.15, metalness: 0.3 } ),
			blind: std( { map: T( slatTexture( '#b4b7b9', '#7e8284', 5 ) ), roughness: 0.6, metalness: 0.25 } ),
			shutter: std( { map: T( slatTexture( '#c3c6c8', '#94989b', 6 ) ), roughness: 0.6, metalness: 0.2 } ),
			louvre: std( { map: T( slatTexture( '#8c9194', '#5c6064', 8 ) ), roughness: 0.6, metalness: 0.3 } ),
			steel: std( { color: 0x50555a, roughness: 0.55, metalness: 0.55 } ),
			stainless: std( { color: 0xc9ccce, roughness: 0.3, metalness: 0.85 } ),
			blue: std( { color: 0x6f7e8c, roughness: 0.55, metalness: 0.2 } ),
			coping: std( { color: 0x707376, roughness: 0.45, metalness: 0.55 } ),
			canopy: std( { color: 0xdcddd9, roughness: 0.7 } ),
			step: std( { map: T( noiseTexture( '#a9a59c', [ [ 150, 146, 138 ], [ 190, 186, 178 ], [ 120, 117, 110 ] ], 3000, 9 ) ), roughness: 0.95 } ),
			stone: std( { color: 0x9b978f, roughness: 0.95 } ),
			sedum: std( { map: T( noiseTexture( '#6d7c43', [ [ 140, 155, 82 ], [ 88, 104, 54 ], [ 150, 120, 80 ], [ 112, 92, 60 ] ], 9000, 13, 512, 3 ) ), roughness: 1 } ),
			gravel: std( { map: T( noiseTexture( '#a19b90', [ [ 170, 165, 156 ], [ 130, 125, 117 ], [ 190, 186, 178 ] ], 7000, 17 ) ), roughness: 1 } ),
			soil: std( { color: 0x4a3d30, roughness: 1 } ),
			shrub: std( { color: 0x4f6a3a, roughness: 1, flatShading: true } ),
			screen: std( { map: T( brushTexture() ), roughness: 1 } ),
			dishW: std( { color: 0xeeeeea, roughness: 0.45, side: DoubleSide } ),
			dishB: std( { color: 0x202225, roughness: 0.5, side: DoubleSide } ),
			paint: std( { color: 0xe6e6e2, roughness: 0.5 } ),
			paintDark: std( { color: 0x1d1f22, roughness: 0.6 } ),
			sail: std( { map: sailMap, roughness: 0.7, side: DoubleSide } ),
			dome: std( { color: 0xf3f5f2, roughness: 0.25, transparent: true, opacity: 0.85 } ),
			screenGlass: std( { color: 0xcfdde4, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, side: DoubleSide, depthWrite: false } ),
			signExwi: std( { map: signExwi, roughness: 0.5 } ),
			sign5: std( { map: sign5, roughness: 0.6 } ),
		};
		const metric = { g6c: 1.0, exc: 2.4, g6s: 2.4, step: 1.2, sedum: 2.0, gravel: 1.5, screen: 1.0, louvre: 0.6, shutter: 0.6 };
		const K = new Kit( metric ), Fk = new Kit( metric );
		this.info = {};
		if ( g6 ) this.info.g6 = buildG6( K, Fk, g6.walls, g6.meta, ground, true );
		// the lowest ground anywhere (the terrain mesh can dip below the drawn paving)
		const deep = ( x, z ) => Math.min( world.heightAt( x, z ), world.terrain?.meshAt?.( x, z ) ?? Infinity, ground( x, z ) );
		if ( exwi ) this.info.exwi = buildExWi( K, ground, deep );
		this.parts = K.count + Fk.count;
		this.meshes = K.build( this.materials, this.group );
		this.fillMeshes = Fk.build( this.materials, this.fill );
		this.fill.visible = true;
		this.collision = K.buildCollision();
		this.solid = null;
		if ( this.collision ) {

			this.solid = new Mesh( this.collision, world.collideMat );
			this.solid.name = 'landmarks3dCollision';
			this.solid.matrixAutoUpdate = false;
			this.solid.updateMatrixWorld( true );

		}

	}

	/** the office brings its own window for the three panes behind the birdhouse */
	setOffice( present ) {

		this.fill.visible = ! present;

	}

	setNight( n ) {

		this.materials.glassLit.emissiveIntensity = 0.95 * n;

	}

	dispose() {

		for ( const m of [ ...this.meshes, ...this.fillMeshes ] ) m.geometry.dispose();
		if ( this.collision ) { this.collision.disposeBoundsTree?.(); this.collision.dispose(); }
		for ( const m of Object.values( this.materials ) ) m.dispose();
		for ( const t of this.textures ) t.dispose();

	}

}
