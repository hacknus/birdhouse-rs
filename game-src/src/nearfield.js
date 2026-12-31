// The near field around the birdhouse, measured by the swissSURFACE3D LiDAR flight of 17 March 2023 (tools/stage-nearfield.mjs,
// data in data/nearfield.json) and drawn with the materials of the photos in docs/images:
//   - the yard along the north-east side of Gesellschaftsstrasse 6: concrete pavers on the drive, grass pavers with yellow bay lines
//     on the parking strip (bays at the angle the measured cars stand at), the other OSM parking areas in the near field
//   - the cars and vans that stood in the yard and along the streets during the flight (oriented boxes from the returns)
//   - the bike shelter north-west of the yard, garden fences
//   - hedges and shrubs: rounded blobs that follow the measured shrub height (solid: the bird can sit on a hedge)
//   - the trees: nearTrees() swaps the pack's canopy-model trees for the individually measured crowns (elliptic, evergreen or bare,
//     columnar poplars), which the TreeField draws
import {
	Group, Mesh, BufferGeometry, Float32BufferAttribute, MeshStandardMaterial, CanvasTexture, RepeatWrapping, SRGBColorSpace, Color,
	Vector2, Vector3, ShapeUtils, BoxGeometry, CylinderGeometry, IcosahedronGeometry, TorusGeometry, Matrix4,
	Quaternion, DoubleSide, Raycaster, Box3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import DATA from './data/nearfield.json';
import { buildVehicle, carStyle, mergeBuckets } from './cars.js';

export const NEAR_RADIUS = DATA.radius;
const LOT_AXIS = Math.atan2( 0.6445, 0.7646 ); // the yard runs along the north-east wall of Gesellschaftsstrasse 6
const LIFT = 0.02; // paving drawn over the street layer

function rng( seed ) {

	let a = seed >>> 0;
	return () => {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

/** The pack trees outside the near field plus the measured ones inside (TreeField format, extended with the crown ellipse). */
export function nearTrees( pack ) {

	const R = NEAR_RADIUS - 2;
	const inside = ( x, z ) => Math.abs( x ) <= R && Math.abs( z ) <= R;
	const keep = pack.filter( t => ! inside( t[ 0 ], t[ 1 ] ) );
	for ( const [ x, z, gy, h, a, b, th, base, ev, col ] of DATA.trees ) {

		if ( ! inside( x, z ) ) continue;
		// [x, z, ground, height, crown radius, conifer, -, crown semi-axes a / b, major-axis angle, crown base, columnar]
		keep.push( [ x, z, gy, h, Math.sqrt( a * b ), ev, 0, a, b, th, base, col ] );

	}
	return keep;

}

function paint( g, c ) {

	const n = g.attributes.position.count, a = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) { a[ i * 3 ] = c.r; a[ i * 3 + 1 ] = c.g; a[ i * 3 + 2 ] = c.b; }
	g.setAttribute( 'color', new Float32BufferAttribute( a, 3 ) );
	return g;

}

function clean( g ) {

	const n = g.index ? g.toNonIndexed() : g;
	for ( const k of Object.keys( n.attributes ) ) if ( ! [ 'position', 'normal', 'color' ].includes( k ) ) n.deleteAttribute( k );
	if ( ! n.attributes.normal ) n.computeVertexNormals();
	return n;

}

// ------------------------------------------------------------------------------------------------ surface patterns (drawn, not photos)

function paverTexture() {

	// rectangular concrete pavers 20 x 10 cm in running bond, as on the drive in the photos: 2 m tile
	const S = 512, c = document.createElement( 'canvas' );
	c.width = c.height = S;
	const g = c.getContext( '2d' );
	const r = rng( 11 );
	g.fillStyle = '#6f6d68';
	g.fillRect( 0, 0, S, S );
	const bw = S / 10, bh = S / 20, j = 2;
	for ( let row = 0; row < 20; row ++ ) {

		const off = row % 2 ? bw / 2 : 0;
		for ( let k = - 1; k < 11; k ++ ) {

			const v = 140 + Math.floor( r() * 26 ), mo = r() < 0.08 ? 12 : 0;
			g.fillStyle = `rgb(${v - 2 - mo},${v - 1},${v - 6 - mo})`;
			g.fillRect( k * bw + off + j / 2, row * bh + j / 2, bw - j, bh - j );

		}

	}
	// a little moss in the joints
	g.fillStyle = 'rgba(86,100,60,0.35)';
	for ( let i = 0; i < 260; i ++ ) g.fillRect( Math.floor( r() * S ), Math.floor( r() * 20 ) * bh - 1, 3 + r() * 10, 2 );
	return c;

}

function grassPaverTexture() {

	// grass pavers: a grid of concrete ribs with square cells full of moss and grass (photos of the parking strip): 0.96 m tile
	const S = 512, n = 8, c = document.createElement( 'canvas' );
	c.width = c.height = S;
	const g = c.getContext( '2d' );
	const r = rng( 23 );
	g.fillStyle = '#8d8b84';
	g.fillRect( 0, 0, S, S );
	const cell = S / n, rib = cell * 0.3;
	for ( let i = 0; i < n; i ++ ) for ( let k = 0; k < n; k ++ ) {

		const v = r();
		const col = v < 0.15 ? [ 92, 86, 64 ] : v < 0.6 ? [ 88, 108, 58 ] : [ 104, 120, 66 ];
		const d = Math.floor( r() * 18 ) - 9;
		g.fillStyle = `rgb(${col[ 0 ] + d},${col[ 1 ] + d},${col[ 2 ] + d})`;
		const x = i * cell + rib / 2, y = k * cell + rib / 2, w = cell - rib;
		g.fillRect( x, y, w, w );
		// blades
		g.fillStyle = `rgba(${130 + d},${150 + d},${80},0.6)`;
		for ( let b = 0; b < 5; b ++ ) g.fillRect( x + r() * w, y + r() * w, 2, 2 + r() * 5 );

	}
	// stains on the concrete
	for ( let i = 0; i < 40; i ++ ) {

		g.fillStyle = `rgba(60,60,50,${0.05 + r() * 0.08})`;
		g.beginPath(); g.arc( r() * S, r() * S, 6 + r() * 30, 0, Math.PI * 2 ); g.fill();

	}
	return c;

}

function meshTexture() {

	// chain-link wire mesh for the shelter sides and fences: diamond pattern with transparency
	const S = 128, c = document.createElement( 'canvas' );
	c.width = c.height = S;
	const g = c.getContext( '2d' );
	g.clearRect( 0, 0, S, S );
	g.strokeStyle = 'rgba(150,156,152,1)';
	g.lineWidth = 3;
	const n = 4, s = S / n;
	for ( let i = - n; i <= 2 * n; i ++ ) {

		g.beginPath(); g.moveTo( i * s, 0 ); g.lineTo( i * s + S, S ); g.stroke();
		g.beginPath(); g.moveTo( i * s, S ); g.lineTo( i * s + S, 0 ); g.stroke();

	}
	return c;

}

function litterTexture() {

	// the bed under the shrub belt: dark soil with fallen leaves and a few ivy leaves (1.5 m tile)
	const S = 256, c = document.createElement( 'canvas' );
	c.width = c.height = S;
	const g = c.getContext( '2d' );
	const r = rng( 77 );
	g.fillStyle = '#463a2c'; g.fillRect( 0, 0, S, S );
	for ( let i = 0; i < 900; i ++ ) {

		const v = r();
		g.fillStyle = v < 0.45 ? `rgba(${110 + r() * 50},${70 + r() * 30},${30 + r() * 20},0.85)` : v < 0.7 ? `rgba(${70 + r() * 30},${55 + r() * 20},${35},0.8)` : v < 0.85 ? `rgba(${40},${70 + r() * 30},${35},0.9)` : 'rgba(30,24,18,0.7)';
		g.save(); g.translate( r() * S, r() * S ); g.rotate( r() * Math.PI );
		g.beginPath(); g.ellipse( 0, 0, 2 + r() * 4, 1 + r() * 2, 0, 0, Math.PI * 2 ); g.fill(); g.restore();

	}
	return c;

}

function signTexture() {

	// a small white plate with a no-parking roundel and two lines of (illegible) text, as on the yard fence
	const c = document.createElement( 'canvas' );
	c.width = 128; c.height = 96;
	const g = c.getContext( '2d' );
	g.fillStyle = '#f2f2ee'; g.fillRect( 0, 0, 128, 96 );
	g.strokeStyle = '#555'; g.lineWidth = 3; g.strokeRect( 2, 2, 124, 92 );
	g.fillStyle = '#c4161c'; g.beginPath(); g.arc( 34, 48, 24, 0, Math.PI * 2 ); g.fill();
	g.fillStyle = '#1f4e9c'; g.beginPath(); g.arc( 34, 48, 17, 0, Math.PI * 2 ); g.fill();
	g.strokeStyle = '#c4161c'; g.lineWidth = 6; g.beginPath(); g.moveTo( 22, 36 ); g.lineTo( 46, 60 ); g.stroke();
	g.fillStyle = '#333';
	for ( const [ y, w ] of [ [ 34, 52 ], [ 46, 44 ], [ 58, 50 ] ] ) g.fillRect( 66, y, w, 5 );
	return c;

}

// ------------------------------------------------------------------------------------------------ draping flat shapes on the ground

/** triangles (2D, x/z) refined until no edge is longer than maxEdge, then lifted onto the drawn ground */
function drape( tris, ground, { maxEdge = 0.8, lift = LIFT, uvAxis = 0, tile = 1 } = {} ) {

	const out = [];
	const split = ( a, b, c, depth ) => {

		const ab = Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ] ), bc = Math.hypot( b[ 0 ] - c[ 0 ], b[ 1 ] - c[ 1 ] ), ca = Math.hypot( c[ 0 ] - a[ 0 ], c[ 1 ] - a[ 1 ] );
		const m = Math.max( ab, bc, ca );
		if ( m <= maxEdge || depth > 12 ) { out.push( a, b, c ); return; }
		if ( m === ab ) { const p = [ ( a[ 0 ] + b[ 0 ] ) / 2, ( a[ 1 ] + b[ 1 ] ) / 2 ]; split( a, p, c, depth + 1 ); split( p, b, c, depth + 1 ); }
		else if ( m === bc ) { const p = [ ( b[ 0 ] + c[ 0 ] ) / 2, ( b[ 1 ] + c[ 1 ] ) / 2 ]; split( a, b, p, depth + 1 ); split( a, p, c, depth + 1 ); }
		else { const p = [ ( c[ 0 ] + a[ 0 ] ) / 2, ( c[ 1 ] + a[ 1 ] ) / 2 ]; split( a, b, p, depth + 1 ); split( p, b, c, depth + 1 ); }

	};
	for ( const [ a, b, c ] of tris ) split( a, b, c, 0 );
	const cache = new Map();
	const yAt = ( x, z ) => {

		const k = Math.round( x * 100 ) + ':' + Math.round( z * 100 );
		// the highest drawn surface close by: a kerb or the edge of a street layer must not poke through between the vertices
		if ( ! cache.has( k ) ) {

			let y = ground( x, z );
			for ( const [ a, b ] of [ [ 0.35, 0 ], [ - 0.35, 0 ], [ 0, 0.35 ], [ 0, - 0.35 ] ] ) y = Math.max( y, Math.min( y + 0.2, ground( x + a, z + b ) ) );
			cache.set( k, y + lift );

		}
		return cache.get( k );

	};
	const pos = new Float32Array( out.length * 3 ), uv = new Float32Array( out.length * 2 );
	const cs = Math.cos( uvAxis ), sn = Math.sin( uvAxis );
	for ( let i = 0; i < out.length; i += 3 ) {

		// keep the winding facing up
		let [ a, b, c ] = [ out[ i ], out[ i + 1 ], out[ i + 2 ] ];
		const cross = ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] );
		if ( cross > 0 ) [ b, c ] = [ c, b ];
		[ a, b, c ].forEach( ( p, k ) => {

			const j = i + k;
			pos[ j * 3 ] = p[ 0 ]; pos[ j * 3 + 1 ] = yAt( p[ 0 ], p[ 1 ] ); pos[ j * 3 + 2 ] = p[ 1 ];
			uv[ j * 2 ] = ( p[ 0 ] * cs + p[ 1 ] * sn ) / tile; uv[ j * 2 + 1 ] = ( - p[ 0 ] * sn + p[ 1 ] * cs ) / tile;

		} );

	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( uv, 2 ) );
	g.computeVertexNormals();
	return g;

}

function polygonTris( flat ) {

	const pts = [];
	for ( let i = 0; i + 1 < flat.length; i += 2 ) pts.push( new Vector2( flat[ i ], flat[ i + 1 ] ) );
	if ( pts.length > 2 && pts[ 0 ].distanceTo( pts[ pts.length - 1 ] ) < 0.01 ) pts.pop();
	if ( pts.length < 3 ) return [];
	const idx = ShapeUtils.triangulateShape( pts, [] );
	return idx.map( t => t.map( i => [ pts[ i ].x, pts[ i ].y ] ) );

}

function ribbonTris( flat, w ) {

	const tris = [];
	const P = [];
	for ( let i = 0; i + 1 < flat.length; i += 2 ) P.push( [ flat[ i ], flat[ i + 1 ] ] );
	const off = ( i, s ) => {

		// mitred offset at vertex i
		const a = P[ Math.max( 0, i - 1 ) ], b = P[ i ], c = P[ Math.min( P.length - 1, i + 1 ) ];
		const n1 = i > 0 ? norm( a, b ) : norm( b, c ), n2 = i < P.length - 1 ? norm( b, c ) : norm( a, b );
		let nx = n1[ 0 ] + n2[ 0 ], nz = n1[ 1 ] + n2[ 1 ];
		const l = Math.hypot( nx, nz ) || 1;
		nx /= l; nz /= l;
		const k = Math.min( 2.5, 1 / Math.max( 0.4, nx * n1[ 0 ] + nz * n1[ 1 ] ) );
		return [ b[ 0 ] + nx * s * k, b[ 1 ] + nz * s * k ];

	};
	const norm = ( a, b ) => { const dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ], l = Math.hypot( dx, dz ) || 1; return [ - dz / l, dx / l ]; };
	for ( let i = 0; i + 1 < P.length; i ++ ) {

		const l0 = off( i, w / 2 ), r0 = off( i, - w / 2 ), l1 = off( i + 1, w / 2 ), r1 = off( i + 1, - w / 2 );
		tris.push( [ l0, r0, r1 ], [ l0, r1, l1 ] );

	}
	return tris;

}

/** clip the segment p + t d (t in [t0, t1]) to a convex polygon; returns [ta, tb] or null */
function clipConvex( poly, p, d, t0, t1 ) {

	let area = 0;
	for ( let i = 0; i < poly.length; i ++ ) { const a = poly[ i ], b = poly[ ( i + 1 ) % poly.length ]; area += a[ 0 ] * b[ 1 ] - b[ 0 ] * a[ 1 ]; }
	const sgn = Math.sign( area ) || 1;
	for ( let i = 0; i < poly.length; i ++ ) {

		const a = poly[ i ], b = poly[ ( i + 1 ) % poly.length ];
		// inside: cross(b - a, x - a) * sgn >= 0
		const ex = b[ 0 ] - a[ 0 ], ez = b[ 1 ] - a[ 1 ];
		const f0 = ( ex * ( p[ 1 ] - a[ 1 ] ) - ez * ( p[ 0 ] - a[ 0 ] ) ) * sgn, fd = ( ex * d[ 1 ] - ez * d[ 0 ] ) * sgn;
		if ( Math.abs( fd ) < 1e-9 ) { if ( f0 < 0 ) return null; continue; }
		const t = - f0 / fd;
		if ( fd > 0 ) t0 = Math.max( t0, t ); else t1 = Math.min( t1, t );
		if ( t0 >= t1 ) return null;

	}
	return [ t0, t1 ];

}

// ------------------------------------------------------------------------------------------------ vehicles

// common car colours in Switzerland (white, black, greys and silver dominate), vans mostly white
const CAR_COLOURS = [ 0xeef0f0, 0xeef0f0, 0xe4e6e6, 0x16181b, 0x16181b, 0x23272b, 0x8f969c, 0x6b7177, 0xb7bcc0, 0xa9aeb3, 0x22406e, 0x2f5a8c, 0x8a1c20, 0x2e3b31, 0x6d5f4e ];
const VAN_COLOURS = [ 0xf1f2f2, 0xf1f2f2, 0xf1f2f2, 0xdfe1e1, 0x2b4a7a, 0xb8bdc2 ];

function box( w, h, d, x, y, z, color ) {

	const g = new BoxGeometry( w, h, d );
	g.translate( x, y, z );
	return paint( clean( g ), color );

}

// ------------------------------------------------------------------------------------------------

export class NearField {

	constructor( world ) {

		this.world = world;
		this.group = new Group();
		this.group.name = 'nearfield';
		this.solids = [];
		this.disposables = [];
		this._coll = [];
		this.ground = ( x, z ) => {

			const h = world.heightAt( x, z );
			const gh = world.groundHit?.( x, z, h + 3, 8 );
			let y = gh ? gh.point.y : h;
			// once the yard is paved, things stand on the pavers
			const ly = this._lotMesh ? this.groundY( x, z, y + 0.5, 0.8 ) : NaN;
			if ( ly > y ) y = ly;
			return y;

		};
		this.cover = []; // footprints (bushes, vehicles, shelters) where nothing should be placed on the ground
		this._blobs = []; this._boxes = []; // the solid volumes: hedge prisms, vehicle bodies (insideSolid)
		this._camBoxes = []; // the drawn extent of every car (chase camera)
		this._extraBushes = []; // the shrub belt along the yard edge ([x, z, ground, height, radius, tint set])
		this._lot();
		this._lotGround();
		this._vehicles();
		this._shelters();
		this._fences();
		this._yardEdge();
		this._bushes();
		this._buildCollision();

	}

	_tex( canvas, repeat = true ) {

		const t = new CanvasTexture( canvas );
		t.colorSpace = SRGBColorSpace;
		if ( repeat ) t.wrapS = t.wrapT = RepeatWrapping;
		t.anisotropy = 4;
		this.disposables.push( t );
		return t;

	}

	_mat( opts ) {

		const m = new MeshStandardMaterial( { roughness: 0.92, ...opts } );
		this.disposables.push( m );
		return m;

	}

	_mesh( g, m, { shadow = true, name = '' } = {} ) {

		g.computeBoundingSphere();
		const mesh = new Mesh( g, m );
		mesh.name = name;
		if ( this._paving ) this._paving.push( g );
		mesh.castShadow = shadow;
		mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false;
		this.group.add( mesh );
		this.disposables.push( g );
		return mesh;

	}

	/** collision geometry (world positions) */
	_solid( g ) {

		const n = g.index ? g.toNonIndexed() : g.clone();
		const s = new BufferGeometry();
		s.setAttribute( 'position', n.attributes.position );
		this._coll.push( s );

	}

	_buildCollision() {

		if ( ! this._coll.length ) return;
		const g = mergeGeometries( this._coll, false );
		for ( const c of this._coll ) c.dispose();
		this._coll.length = 0;
		g.computeVertexNormals();
		g.setIndex( Array.from( { length: g.attributes.position.count }, ( _, i ) => i ) );
		g.computeBoundingSphere();
		g.computeBoundsTree?.();
		const m = new Mesh( g, this.world.collideMat );
		m.name = 'nearfieldCollision';
		m.matrixAutoUpdate = false;
		m.updateMatrixWorld( true );
		this.solids.push( m );
		this.disposables.push( g );

	}

	// ---------------------------------------------------------------- yard and parking
	_lot() {

		this._paving = []; // the draped surfaces, also the ground the bird stands on (groundY)
		const ground = this.ground;
		const near = flat => { for ( let i = 0; i < flat.length; i += 2 ) if ( Math.hypot( flat[ i ], flat[ i + 1 ] ) < 40 ) return true; return false; };
		const grass = this._mat( { map: this._tex( grassPaverTexture() ), polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } );
		const pavers = this._mat( { map: this._tex( paverTexture() ), polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } );
		const lineMat = this._mat( { color: 0xd8b64a, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: - 4, polygonOffsetUnits: - 4 } );
		// the drive along the wall (OSM service way; its paved width measured in the LiDAR ground returns: 3.6 m)
		const driveTris = [];
		for ( const d of DATA.drives ) if ( near( d.pts ) ) driveTris.push( ...ribbonTris( d.pts, 3.6 ) );
		if ( driveTris.length ) this._mesh( drape( driveTris, ground, { uvAxis: LOT_AXIS, tile: 2 } ), pavers, { shadow: false, name: 'drive' } );
		// the parking areas: grass pavers in the yard, plain pavers elsewhere
		const yardTris = [], otherTris = [];
		for ( const p of DATA.parking ) ( near( p ) ? yardTris : otherTris ).push( ...polygonTris( p ) );
		if ( yardTris.length ) this._mesh( drape( yardTris, ground, { uvAxis: LOT_AXIS, tile: 0.96, lift: LIFT + 0.004 } ), grass, { shadow: false, name: 'grassPavers' } );
		if ( otherTris.length ) this._mesh( drape( otherTris, ground, { uvAxis: LOT_AXIS, tile: 2 } ), pavers, { shadow: false, name: 'parking' } );
		// the bed under the shrub belt beyond the yard fence (see _yardEdge): soil and leaf litter, as deep as the belt reaches
		const E = DATA.edge;
		if ( E ) {

			const UX = Math.cos( LOT_AXIS ), UZ = Math.sin( LOT_AXIS );
			const at = ( u, e ) => { const d = E.da + E.db * u - e; return [ u * UX - d * UZ, u * UZ + d * UX ]; };
			const depth = new Map();
			for ( const [ u, n, , , e90, drop ] of E.st ) if ( u > - 20 && u < 54 ) depth.set( Math.floor( u ), n >= 8 ? ( drop < - 1.5 ? 1.3 : Math.min( 5, Math.max( 1.6, e90 + 0.6 ) ) ) : 1.0 );
			const tris = [];
			for ( let u = - 20; u < 53; u ++ ) {

				// smooth the far side over three stations
				const dd = k => [ - 1, 0, 1 ].reduce( ( a, t ) => a + ( depth.get( k + t ) ?? 1 ), 0 ) / 3;
				const a0 = at( u, 0.5 ), a1 = at( u + 1, 0.5 ), b0 = at( u, dd( u ) ), b1 = at( u + 1, dd( u + 1 ) );
				tris.push( [ a0, a1, b1 ], [ a0, b1, b0 ] );

			}
			const bed = this._mat( { map: this._tex( litterTexture() ), roughness: 1, polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } );
			this._mesh( drape( tris, ground, { uvAxis: LOT_AXIS, tile: 1.5, lift: 0.012, maxEdge: 0.7 } ), bed, { shadow: false, name: 'shrubBed' } );

		}
		// bay lines on the long strip: parallel to the cars parked in it, spaced for 2.5 m bays, phased so the cars stand between them
		const strip = DATA.parking.map( p => {

			const pts = [];
			for ( let i = 0; i + 1 < p.length; i += 2 ) pts.push( [ p[ i ], p[ i + 1 ] ] );
			if ( pts.length > 3 && Math.hypot( pts[ 0 ][ 0 ] - pts[ pts.length - 1 ][ 0 ], pts[ 0 ][ 1 ] - pts[ pts.length - 1 ][ 1 ] ) < 0.01 ) pts.pop();
			let area = 0;
			for ( let i = 0; i < pts.length; i ++ ) { const a = pts[ i ], b = pts[ ( i + 1 ) % pts.length ]; area += ( a[ 0 ] * b[ 1 ] - b[ 0 ] * a[ 1 ] ) / 2; }
			return { pts, area: Math.abs( area ) };

		} ).filter( p => p.pts.length === 4 && near( p.pts.flat() ) ).sort( ( a, b ) => b.area - a.area )[ 0 ];
		if ( strip ) {

			const inStrip = ( x, z ) => clipConvex( strip.pts, [ x, z ], [ 1, 0 ], - 1e-3, 1e-3 ) !== null;
			const cars = DATA.cars.filter( c => inStrip( c[ 1 ], c[ 2 ] ) );
			let th = 0;
			if ( cars.length ) {

				// mean axis (mod pi)
				let sx = 0, sz = 0;
				for ( const c of cars ) { sx += Math.cos( 2 * c[ 7 ] ); sz += Math.sin( 2 * c[ 7 ] ); }
				th = Math.atan2( sz, sx ) / 2;

			} else th = LOT_AXIS + Math.PI / 2;
			const ux = Math.cos( LOT_AXIS ), uz = Math.sin( LOT_AXIS );
			const ang = Math.abs( Math.sin( th - LOT_AXIS ) );
			if ( ang > 0.4 ) {

				const pitch = 2.5 / ang, dx = Math.cos( th ), dz = Math.sin( th );
				// phase: cars in the middle of their bays
				let cs = 0, sn = 0;
				for ( const c of cars ) { const u = c[ 1 ] * ux + c[ 2 ] * uz; cs += Math.cos( 2 * Math.PI * u / pitch ); sn += Math.sin( 2 * Math.PI * u / pitch ); }
				const phase = cars.length ? Math.atan2( sn, cs ) / ( 2 * Math.PI ) * pitch + pitch / 2 : 0;
				const us = strip.pts.map( p => p[ 0 ] * ux + p[ 1 ] * uz );
				const lineTris = [];
				for ( let u = Math.floor( ( Math.min( ...us ) - 8 - phase ) / pitch ) * pitch + phase; u < Math.max( ...us ) + 8; u += pitch ) {

					// the line through the point at u on the strip's centre line
					const cx = strip.pts.reduce( ( s, p ) => s + p[ 0 ], 0 ) / 4, cz = strip.pts.reduce( ( s, p ) => s + p[ 1 ], 0 ) / 4;
					const v = - cx * uz + cz * ux;
					const p0 = [ u * ux - v * uz, u * uz + v * ux ];
					const t = clipConvex( strip.pts, p0, [ dx, dz ], - 12, 12 );
					if ( ! t || t[ 1 ] - t[ 0 ] < 2 ) continue;
					const a = [ p0[ 0 ] + dx * ( t[ 0 ] + 0.25 ), p0[ 1 ] + dz * ( t[ 0 ] + 0.25 ) ], b = [ p0[ 0 ] + dx * ( t[ 1 ] - 0.25 ), p0[ 1 ] + dz * ( t[ 1 ] - 0.25 ) ];
					lineTris.push( ...ribbonTris( [ ...a, ...b ], 0.1 ) );

				}
				if ( lineTris.length ) this._mesh( drape( lineTris, ground, { lift: LIFT + 0.008, maxEdge: 1.0 } ), lineMat, { shadow: false, name: 'bayLines' } );

			}

		}

	}

	/** one ray-cast mesh of the paving drawn in _lot (the pavers lie up to ~20 cm above the street layer they are draped over) */
	_lotGround() {

		const parts = ( this._paving || [] ).map( g => { const s = new BufferGeometry(); s.setAttribute( 'position', g.attributes.position ); return s; } );
		this._paving = null;
		if ( ! parts.length ) return;
		const g = mergeGeometries( parts, false );
		g.setIndex( Array.from( { length: g.attributes.position.count }, ( _, i ) => i ) );
		g.computeBoundingBox();
		g.computeBoundingSphere();
		g.computeBoundsTree?.();
		this._lotBox = g.boundingBox.clone();
		this._lotMesh = new Mesh( g, this._mat( { side: DoubleSide } ) );
		this._lotMesh.matrixAutoUpdate = false;
		this._lotMesh.updateMatrixWorld( true );
		this._rc = new Raycaster();
		this._rc.firstHitOnly = true;
		this._down = new Vector3( 0, - 1, 0 );
		this._o = new Vector3();
		this.disposables.push( g );

	}

	/** the top of the yard paving under (x, z), searching down from fromY over far; NaN where there is none */
	groundY( x, z, fromY, far = 4 ) {

		const b = this._lotBox;
		if ( ! b || x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z || fromY < b.min.y ) return NaN;
		this._rc.set( this._o.set( x, fromY, z ), this._down );
		this._rc.near = 0; this._rc.far = far;
		const h = this._rc.intersectObject( this._lotMesh, false )[ 0 ];
		return h ? h.point.y : NaN;

	}

	// ---------------------------------------------------------------- cars and vans
	_vehicles() {

		const all = [];
		const m4 = new Matrix4(), q = new Quaternion(), UP = new Vector3( 0, 1, 0 );
		DATA.cars.forEach( ( c, i ) => {

			const [ van, x, z, , L0, W0, H0, th ] = c;
			const r = rng( 7001 + i * 31 );
			const kind = van ? 'van' : 'car';
			const L = Math.min( kind === 'van' ? 6.4 : 5.0, Math.max( kind === 'van' ? 4.8 : 3.8, L0 ) );
			const W = Math.min( kind === 'van' ? 2.15 : 1.9, Math.max( 1.65, W0 ) );
			const H = Math.min( kind === 'van' ? 2.75 : 1.7, Math.max( kind === 'van' ? 1.95 : 1.38, H0 ) );
			const col = ( kind === 'van' ? VAN_COLOURS : CAR_COLOURS )[ Math.floor( r() * ( kind === 'van' ? VAN_COLOURS : CAR_COLOURS ).length ) ];
			const parts = buildVehicle( carStyle( van, L, H, r ), L, W, H, col, r );
			// which end is the front is not measured: nose towards the drive for the yard, random elsewhere
			const yaw = - th + ( r() < 0.5 ? Math.PI : 0 );
			// stand on the lowest wheel contact (the ground may slope a little)
			const cs = Math.cos( - yaw ), sn = Math.sin( - yaw );
			let gy = Infinity;
			for ( const [ a, b ] of [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ] ) {

				const lx = a * ( L / 2 - 0.8 ), lz = b * ( W / 2 - 0.14 );
				gy = Math.min( gy, this.ground( x + lx * cs - lz * sn, z + lx * sn + lz * cs ) );

			}
			q.setFromAxisAngle( UP, yaw );
			m4.compose( new Vector3( x, gy, z ), q, new Vector3( 1, 1, 1 ) );
			// the drawn extent (mirrors, bumpers, the body overhanging the wheels) for the chase camera: it keeps out of this box down
			// to the ground, so it can neither sit in a car nor look up into its underside
			{

				let x0 = Infinity, y1 = - Infinity, z0 = Infinity, x1 = - Infinity, z1 = - Infinity;
				for ( const g of Object.values( parts ) ) {

					g.computeBoundingBox();
					const bb = g.boundingBox;
					x0 = Math.min( x0, bb.min.x ); x1 = Math.max( x1, bb.max.x ); z0 = Math.min( z0, bb.min.z ); z1 = Math.max( z1, bb.max.z ); y1 = Math.max( y1, bb.max.y );

				}
				// up to 0.75 m: under every bonnet and roof, so a bird perched on the car is never inside it; above it the drawn meshes
				// themselves keep the camera out
				const yt = Math.min( y1, 0.75 );
				this._camBoxes.push( { inv: m4.clone().invert(), m: m4.clone(), min: [ x0, - 0.4, z0 ], max: [ x1, yt, z1 ], c: new Vector3( ( x0 + x1 ) / 2, ( yt - 0.4 ) / 2, ( z0 + z1 ) / 2 ).applyMatrix4( m4 ), r: Math.hypot( x1 - x0, yt + 0.4, z1 - z0 ) / 2 + 0.1 } );

			}
			for ( const g of Object.values( parts ) ) g.applyMatrix4( m4 );
			all.push( parts );
			// collision: body and cabin boxes
			// down to the ground: with a gap under the body, the standing probe (from 30 cm up) caught the underside
			const top1 = kind === 'van' ? H : 0.98;
			const b1 = new BoxGeometry( L, top1 + 0.5, W );
			b1.translate( 0, ( top1 - 0.5 ) / 2, 0 );
			b1.applyMatrix4( m4 );
			this._solid( b1 );
			b1.dispose();
			this._boxes.push( { x, z, yaw, hl: L / 2, hw: W / 2, y0: gy - 0.15, y1: gy + top1 } );
			if ( kind !== 'van' ) {

				const b2 = new BoxGeometry( L * 0.5, H - 0.98, W - 0.2 );
				b2.translate( - L * 0.05, 0.98 + ( H - 0.98 ) / 2, 0 );
				b2.applyMatrix4( m4 );
				this._solid( b2 );
				b2.dispose();

			}
			this.cover.push( { x, z, r: Math.max( L, W ) / 2 + 0.3 } );

		} );
		if ( all.length ) {

			const B = mergeBuckets( all );
			const mats = {
				paint: { vertexColors: true, roughness: 0.32, metalness: 0.2 },
				glass: { vertexColors: true, roughness: 0.08, metalness: 0.1 },
				trim: { vertexColors: true, roughness: 0.6, metalness: 0 },
				dark: { vertexColors: true, roughness: 0.85, metalness: 0 },
				metal: { vertexColors: true, roughness: 0.35, metalness: 0.6 },
				light: { vertexColors: true, roughness: 0.25, metalness: 0, emissive: 0x111111 },
			};
			for ( const [ k, g ] of Object.entries( B ) ) this._mesh( g, this._mat( mats[ k ] ), { name: 'vehicles_' + k } );

		}

	}

	// ---------------------------------------------------------------- the bike shelter (steel posts, a sloping roof, wire-mesh sides)
	_shelters() {

		const steel = new Color( 0x6d7378 ), roof = new Color( 0x8c9196 ), tyre = new Color( 0x1c1c1c ), frameCols = [ 0x2d4f86, 0x9b2226, 0x2f2f2f, 0x5a7d3a, 0xb8b8b8 ];
		const parts = [], meshParts = [];
		const meshMat = this._mat( { map: this._tex( meshTexture() ), alphaTest: 0.5, side: DoubleSide, roughness: 0.6, metalness: 0.4 } );
		DATA.shelters.forEach( ( s, si ) => {

			const [ x, z, , L, W, H, th ] = s;
			if ( Math.hypot( x, z ) > 30 ) return; // only the one in the photos; other roofs on posts are not identified
			const r = rng( 9000 + si );
			const gy = this.ground( x, z );
			const m4 = new Matrix4().compose( new Vector3( x, gy, z ), new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), - th ), new Vector3( 1, 1, 1 ) );
			const local = [];
			const hl = L / 2, hw = W / 2, hHi = H, hLo = H - 0.3;
			// posts along both long sides
			const nPost = Math.max( 2, Math.round( L / 2.4 ) + 1 );
			for ( let k = 0; k < nPost; k ++ ) {

				const px = - hl + 0.1 + ( L - 0.2 ) * k / ( nPost - 1 );
				local.push( box( 0.08, hHi, 0.08, px, hHi / 2, - hw + 0.15, steel ), box( 0.08, hLo, 0.08, px, hLo / 2, hw - 0.15, steel ) );

			}
			// roof sheet sloping to the front (+z), with a fascia
			const rg = new BoxGeometry( L + 0.3, 0.06, W + 0.2 );
			const slope = Math.atan2( hHi - hLo, W - 0.3 );
			rg.rotateX( slope );
			rg.translate( 0, ( hHi + hLo ) / 2 + 0.03, 0 );
			local.push( paint( clean( rg ), roof ) );
			// bike stands and bikes
			const nb = Math.max( 2, Math.floor( L / 0.75 ) - 1 );
			for ( let k = 0; k < nb; k ++ ) {

				const px = - hl + 0.6 + ( L - 1.2 ) * k / Math.max( 1, nb - 1 );
				local.push( box( 0.04, 0.75, 0.04, px, 0.375, - hw + 0.9, steel ), box( 0.04, 0.04, 0.5, px, 0.75, - hw + 1.15, steel ) );
				if ( r() < 0.7 ) {

					const fc = new Color( frameCols[ Math.floor( r() * frameCols.length ) ] );
					for ( const wz of [ - hw + 0.75, - hw + 1.85 ] ) {

						const t = new TorusGeometry( 0.33, 0.025, 4, 14 );
						t.rotateY( Math.PI / 2 );
						t.translate( px + 0.06, 0.34, wz );
						local.push( paint( clean( t ), tyre ) );

					}
					local.push( box( 0.03, 0.03, 1.1, px + 0.06, 0.62, - hw + 1.3, fc ), box( 0.03, 0.5, 0.03, px + 0.06, 0.5, - hw + 1.05, fc ), box( 0.45, 0.03, 0.03, px + 0.06, 1.0, - hw + 1.75, steel ) );

				}

			}
			for ( const g of local ) { g.applyMatrix4( m4 ); parts.push( g ); }
			// wire mesh on the back and the two ends
			const quads = [ [ [ - hl, - hw + 0.15 ], [ hl, - hw + 0.15 ], hHi - 0.25 ], [ [ - hl + 0.1, - hw + 0.15 ], [ - hl + 0.1, hw - 0.15 ], hLo - 0.25 ], [ [ hl - 0.1, - hw + 0.15 ], [ hl - 0.1, hw - 0.15 ], hLo - 0.25 ] ];
			for ( const [ a, b, top ] of quads ) {

				const len = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] );
				const pos = [ a[ 0 ], 0.1, a[ 1 ], b[ 0 ], 0.1, b[ 1 ], b[ 0 ], top, b[ 1 ], a[ 0 ], 0.1, a[ 1 ], b[ 0 ], top, b[ 1 ], a[ 0 ], top, a[ 1 ] ];
				const uv = [ 0, 0, len / 0.25, 0, len / 0.25, ( top - 0.1 ) / 0.25, 0, 0, len / 0.25, ( top - 0.1 ) / 0.25, 0, ( top - 0.1 ) / 0.25 ];
				const g = new BufferGeometry();
				g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
				g.setAttribute( 'uv', new Float32BufferAttribute( uv, 2 ) );
				g.computeVertexNormals();
				g.applyMatrix4( m4 );
				meshParts.push( g );
				this._solid( g );

			}
			// collision: the roof and the posts' row
			const rc = new BoxGeometry( L + 0.3, 0.1, W + 0.2 );
			rc.rotateX( slope );
			rc.translate( 0, ( hHi + hLo ) / 2 + 0.03, 0 );
			rc.applyMatrix4( m4 );
			this._solid( rc );
			rc.dispose();
			this.cover.push( { x, z, r: Math.hypot( hl, hw ) } );

		} );
		if ( parts.length ) {

			const g = mergeGeometries( parts, false );
			for ( const p of parts ) p.dispose();
			this._mesh( g, this._mat( { vertexColors: true, roughness: 0.6, metalness: 0.3, flatShading: true } ), { name: 'shelter' } );

		}
		if ( meshParts.length ) {

			const g = mergeGeometries( meshParts, false );
			for ( const p of meshParts ) p.dispose();
			this._mesh( g, meshMat, { shadow: false, name: 'shelterMesh' } );

		}

	}

	// ---------------------------------------------------------------- garden fences (posts, rails, wire mesh)
	_fences() {

		const steel = new Color( 0x5f6569 );
		const parts = [], meshParts = [];
		for ( const [ ax, az, bx, bz, ga, gb, h0 ] of DATA.fences ) {

			const h = Math.min( 2.2, Math.max( 0.9, h0 ) );
			const len = Math.hypot( bx - ax, bz - az );
			const n = Math.max( 1, Math.round( len / 2.5 ) );
			for ( let k = 0; k <= n; k ++ ) {

				const x = ax + ( bx - ax ) * k / n, z = az + ( bz - az ) * k / n, y = this.ground( x, z );
				parts.push( box( 0.06, h, 0.06, x, y + h / 2, z, steel ) );

			}
			const y0a = this.ground( ax, az ), y0b = this.ground( bx, bz );
			const pos = [ ax, y0a + 0.05, az, bx, y0b + 0.05, bz, bx, y0b + h, bz, ax, y0a + 0.05, az, bx, y0b + h, bz, ax, y0a + h, az ];
			const uv = [ 0, 0, len / 0.25, 0, len / 0.25, h / 0.25, 0, 0, len / 0.25, h / 0.25, 0, h / 0.25 ];
			const g = new BufferGeometry();
			g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
			g.setAttribute( 'uv', new Float32BufferAttribute( uv, 2 ) );
			g.computeVertexNormals();
			meshParts.push( g );
			this._solid( g );
			// top rail
			const rail = new BoxGeometry( len, 0.04, 0.04 );
			rail.applyMatrix4( new Matrix4().compose( new Vector3( ( ax + bx ) / 2, ( y0a + y0b ) / 2 + h, ( az + bz ) / 2 ), new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), - Math.atan2( bz - az, bx - ax ) ), new Vector3( 1, 1, 1 ) ) );
			parts.push( paint( clean( rail ), steel ) );

		}
		if ( parts.length ) {

			const g = mergeGeometries( parts, false );
			for ( const p of parts ) p.dispose();
			this._mesh( g, this._mat( { vertexColors: true, roughness: 0.6, metalness: 0.3, flatShading: true } ), { name: 'fencePosts' } );

		}
		if ( meshParts.length ) {

			const g = mergeGeometries( meshParts, false );
			for ( const p of meshParts ) p.dispose();
			this._mesh( g, this._mat( { map: this._tex( meshTexture() ), alphaTest: 0.5, side: DoubleSide, roughness: 0.6, metalness: 0.4 } ), { shadow: false, name: 'fenceMesh' } );

		}

	}

	// ---------------------------------------------------------------- the north-east edge of the yard (photos + LiDAR stations)
	/**
	 * Along the north-east edge of the parking strip, as in the photos: a steel guardrail (W-beam on posts), a chain-link fence with
	 * no-parking signs, and behind it the belt of dense shrubs under the poplars. The belt follows the LiDAR stations of the stage tool
	 * (shrub returns per metre, height, how far the belt reaches); where the returns are sparse the belt has its gaps.
	 */
	_yardEdge() {

		const E = DATA.edge;
		if ( ! E ) return;
		const UX = Math.cos( LOT_AXIS ), UZ = Math.sin( LOT_AXIS );
		const at = ( u, e ) => { const d = E.da + E.db * u - e; return [ u * UX - d * UZ, u * UZ + d * UX ]; }; // e: offset beyond the edge
		const yaw = - Math.atan2( UZ, UX ); // rotation that lays local +x along the yard axis
		const steel = new Color( 0xa7adb1 ), post = new Color( 0x4a5150 ), parts = [];
		const ground = this.ground;
		// guardrail: W-beam, top at 0.75 m, posts every 2 m (from the bike shelter to the far end of the strip)
		{

			const prof = [ [ 0, - 0.155 ], [ 0.07, - 0.1 ], [ 0.035, - 0.03 ], [ 0.035, 0.03 ], [ 0.07, 0.1 ], [ 0, 0.155 ] ]; // [towards the lot, up]
			const pos = [], col = [];
			const U0 = - 9, U1 = 52, e = 0.12, yc = 0.6;
			// a rail runs straight over the small bumps of the ground: its height follows the ground averaged over 4 m
			const gRail = u => { let s = 0, n = 0; for ( let t = - 2; t <= 2; t += 0.5 ) { const [ x, z ] = at( u + t, e ); s += ground( x, z ); n ++; } return s / n; };
			// the lot lies on the +d side: d grows towards G6, so "towards the lot" is (-UZ, UX)
			const ringAt = u => { const [ x, z ] = at( u, e ), g = gRail( u ); return prof.map( ( [ n, y ] ) => [ x - UZ * n, g + yc + y, z + UX * n ] ); };
			let prev = ringAt( U0 );
			for ( let u = U0 + 1; u <= U1 + 1e-6; u += 1 ) {

				const cur = ringAt( u );
				for ( let k = 0; k + 1 < prof.length; k ++ ) {

					const a = prev[ k ], b = prev[ k + 1 ], c = cur[ k + 1 ], d = cur[ k ];
					pos.push( ...a, ...b, ...c, ...a, ...c, ...d );

				}
				prev = cur;

			}
			const g = new BufferGeometry();
			g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
			g.computeVertexNormals();
			paint( g, steel );
			parts.push( g );
			for ( let u = U0; u <= U1 + 1e-6; u += 2 ) {

				const [ x, z ] = at( u, e - 0.06 ), gy = Math.min( ground( x, z ), gRail( u ) ) - 0.1, top = gRail( u ) + 0.78;
				const b = box( 0.1, top - gy, 0.06, 0, 0, 0, post );
				b.applyMatrix4( new Matrix4().compose( new Vector3( x, ( gy + top ) / 2, z ), new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), yaw ), new Vector3( 1, 1, 1 ) ) );
				parts.push( b );

			}
			// collision: the rail as a thin wall, 2 m pieces down into the ground (the bird can sit on it)
			for ( let u = U0; u < U1; u += 2 ) {

				const [ x, z ] = at( u + 1, e ), gy = gRail( u + 1 );
				const b = new BoxGeometry( 2.02, 0.76 + 0.5, 0.1 );
				b.translate( 0, ( 0.76 - 0.5 ) / 2, 0 );
				b.applyMatrix4( new Matrix4().compose( new Vector3( x, gy, z ), new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), yaw ), new Vector3( 1, 1, 1 ) ) );
				this._solid( b );
				b.dispose();

			}

		}
		// chain-link fence 1.75 m, 0.45 m beyond the edge, posts every 2.5 m, a top rail, small white no-parking signs facing the lot
		const meshParts = [], signParts = [];
		{

			const U0 = - 20, U1 = 53, e = 0.45, H = 1.75;
			// the fence stands at the top of the bank: where the ground already falls away 0.45 m beyond the edge (the terrain mesh
			// runs smoothly down the bank and the ramp), its top stays 1.75 m above the lot's edge and the mesh reaches down to the ground
			const base = ( u, g ) => { const [ x, z ] = at( u, - 0.3 ); return Math.max( g, ground( x, z ) - 0.25 ); };
			for ( let u = U0; u < U1 - 1e-6; u += 2.5 ) {

				const u1 = Math.min( U1, u + 2.5 );
				const [ ax, az ] = at( u, e ), [ bx, bz ] = at( u1, e );
				const ga = ground( ax, az ), gb = ground( bx, bz ), len = Math.hypot( bx - ax, bz - az );
				const ta = base( u, ga ) + H, tb = base( u1, gb ) + H;
				const q = [ ax, ga + 0.04, az, bx, gb + 0.04, bz, bx, tb, bz, ax, ga + 0.04, az, bx, tb, bz, ax, ta, az ];
				const uv = [ 0, ( ga + 0.04 - ta ) / 0.25 + H / 0.25, len / 0.25, ( gb + 0.04 - tb ) / 0.25 + H / 0.25, len / 0.25, H / 0.25, 0, ( ga + 0.04 - ta ) / 0.25 + H / 0.25, len / 0.25, H / 0.25, 0, H / 0.25 ];
				const g = new BufferGeometry();
				g.setAttribute( 'position', new Float32BufferAttribute( q, 3 ) );
				g.setAttribute( 'uv', new Float32BufferAttribute( uv, 2 ) );
				g.computeVertexNormals();
				meshParts.push( g );
				this._solid( g );
				const pc = new CylinderGeometry( 0.025, 0.025, ta + 0.05 - ga, 6 );
				pc.translate( ax, ( ga + ta + 0.05 ) / 2, az );
				parts.push( paint( clean( pc ), post ) );
				const rail = new CylinderGeometry( 0.018, 0.018, Math.hypot( len, tb - ta ), 5 );
				rail.rotateZ( Math.PI / 2 + Math.atan2( tb - ta, len ) );
				rail.applyMatrix4( new Matrix4().compose( new Vector3( ( ax + bx ) / 2, ( ta + tb ) / 2, ( az + bz ) / 2 ), new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), - Math.atan2( bz - az, bx - ax ) ), new Vector3( 1, 1, 1 ) ) );
				parts.push( paint( clean( rail ), post ) );

			}
			const [ ex, ez ] = at( U1, e ), ge = ground( ex, ez ), te = base( U1, ge ) + H, pe = new CylinderGeometry( 0.025, 0.025, te + 0.05 - ge, 6 );
			pe.translate( ex, ( ge + te + 0.05 ) / 2, ez );
			parts.push( paint( clean( pe ), post ) );
			for ( let u = U0 + 4; u < U1 - 2; u += 7.5 ) {

				const [ x, z ] = at( u, e - 0.02 ), gy = base( u, ground( x, z ) );
				const sg = new BufferGeometry();
				const w = 0.21, h = 0.15;
				const ox = UX * w, oz = UZ * w; // along the fence
				const y0 = gy + 1.15 - h, y1 = gy + 1.15 + h;
				sg.setAttribute( 'position', new Float32BufferAttribute( [ x - ox, y0, z - oz, x + ox, y0, z + oz, x + ox, y1, z + oz, x - ox, y0, z - oz, x + ox, y1, z + oz, x - ox, y1, z - oz ], 3 ) );
				sg.setAttribute( 'uv', new Float32BufferAttribute( [ 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 ], 2 ) );
				sg.computeVertexNormals();
				signParts.push( sg );

			}

		}
		if ( parts.length ) {

			const g = mergeGeometries( parts, false );
			for ( const p of parts ) p.dispose();
			this._mesh( g, this._mat( { vertexColors: true, roughness: 0.45, metalness: 0.55, side: DoubleSide } ), { name: 'yardEdgeSteel' } );

		}
		if ( meshParts.length ) {

			const g = mergeGeometries( meshParts, false );
			for ( const p of meshParts ) p.dispose();
			this._mesh( g, this._mat( { map: this._tex( meshTexture() ), alphaTest: 0.5, side: DoubleSide, roughness: 0.6, metalness: 0.4 } ), { shadow: false, name: 'yardEdgeFence' } );

		}
		if ( signParts.length ) {

			const g = mergeGeometries( signParts, false );
			for ( const p of signParts ) p.dispose();
			this._mesh( g, this._mat( { map: this._tex( signTexture(), false ), roughness: 0.5, side: DoubleSide } ), { shadow: false, name: 'yardEdgeSigns' } );

		}
		// the shrub belt: one or two rows of blobs per station with shrub returns, as deep and high as measured (the 90th percentile
		// includes the lowest poplar branches, so the shrubs take 80 % of it, 1.2-3.9 m); along the ramp only the planter strip at its top
		const r = rng( 4471 );
		for ( const [ u, n, h90, e10, e90, drop ] of E.st ) {

			if ( n < 8 || h90 < 1 || u < - 19 || u > 53 ) continue;
			const ramp = drop < - 1.5;
			let e0 = Math.max( 0.85, e10 ), e1 = Math.min( 4.6, Math.max( e0 + 0.8, e90 ) );
			if ( ramp ) e1 = Math.min( e1, 1.6 );
			const rows = e1 - e0 > 2.2 ? 2 : 1;
			const hh = Math.min( ramp ? 2.6 : 3.9, Math.max( 1.2, 0.8 * h90 ) );
			const [ x0, z0 ] = at( u, 0.3 );
			const gEdge = ground( x0, z0 );
			for ( let k = 0; k < rows; k ++ ) {

				const e = e0 + ( k + 0.5 ) * ( e1 - e0 ) / rows + ( r() - 0.5 ) * 0.3;
				const rh = Math.min( 1.6, Math.max( 0.6, ( e1 - e0 ) / ( 2 * rows ) + 0.45 + r() * 0.2 ) );
				const [ x, z ] = at( u + ( r() - 0.5 ) * 0.5, e );
				const gy = ramp ? gEdge : Math.max( ground( x, z ), gEdge - 1.2 );
				this._extraBushes.push( [ x, z, gy, hh * ( 0.85 + 0.25 * r() ) * ( k ? 1 : 0.9 ), rh, 1 ] );

			}

		}

	}

	// ---------------------------------------------------------------- hedges and shrubs
	_bushes() {

		const tintSets = [
			[ 0x3c6634, 0x467238, 0x527c3f, 0x35592f, 0x4d6e36 ].map( c => new Color( c ) ),
			// the evergreen belt along the yard edge (yew, laurel, ivy): darker
			[ 0x2c4a27, 0x33532c, 0x284224, 0x3b5a2f, 0x2f5030 ].map( c => new Color( c ) ),
		];
		const protos = [ new IcosahedronGeometry( 1, 1 ), new IcosahedronGeometry( 1, 2 ) ];
		const parts = [], prisms = [];
		const hash = ( x, y, z ) => { const s = Math.sin( x * 127.1 + y * 311.7 + z * 74.7 ) * 43758.5453; return s - Math.floor( s ); };
		const all = DATA.bushes.map( b => [ b[ 0 ], b[ 1 ], null, b[ 3 ], b[ 4 ], 0 ] ).concat( this._extraBushes );
		all.forEach( ( [ x, z, gy0, h, rh, set ], i ) => {

			const r = rng( 3301 + i * 17 );
			const gy = gy0 ?? this.ground( x, z );
			const ry = Math.max( 0.28, h / 2 );
			const cy = gy + h - ry;
			const proto = protos[ rh > 0.85 ? 1 : 0 ], pp = proto.attributes.position;
			const pos = new Float32Array( pp.count * 3 ), col = new Float32Array( pp.count * 3 );
			const tints = tintSets[ set || 0 ];
			const tint = tints[ Math.floor( r() * tints.length ) ];
			const rot = r() * Math.PI * 2, cs = Math.cos( rot ), sn = Math.sin( rot );
			for ( let k = 0; k < pp.count; k ++ ) {

				const vx = pp.getX( k ), vy = pp.getY( k ), vz = pp.getZ( k );
				// lumpy surface: the same offset for the shared corners of neighbouring faces
				const j = 0.8 + 0.34 * hash( vx * 3.1 + i, vy * 3.1, vz * 3.1 );
				const lx = vx * cs - vz * sn, lz = vx * sn + vz * cs;
				pos[ k * 3 ] = x + lx * rh * j;
				pos[ k * 3 + 1 ] = Math.max( gy - 0.05, cy + vy * ry * j );
				pos[ k * 3 + 2 ] = z + lz * rh * j;
				const shade = 0.62 + 0.38 * ( vy + 1 ) / 2 + ( hash( vx + i * 0.37, vy, vz ) - 0.5 ) * 0.12;
				col[ k * 3 ] = tint.r * shade; col[ k * 3 + 1 ] = tint.g * shade; col[ k * 3 + 2 ] = tint.b * shade;

			}
			const g = new BufferGeometry();
			g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
			g.setAttribute( 'color', new Float32BufferAttribute( col, 3 ) );
			g.computeVertexNormals();
			parts.push( g );
			this.cover.push( { x, z, r: rh * 0.95 } );
			// collision: an upright octagonal prism inside the blob, from below the ground to a little under its crown; vertical walls
			// stop a walking bird (the rounded underside of a blob let it slip in), the flat top is a perch
			const top = gy + h - 0.2 * ry, pr = rh * 0.78;
			// (half a metre into the ground: a bird skimming the terrain mesh, a few cm under the drawn ground, must still meet the wall)
			const pg = new CylinderGeometry( pr, pr, top - gy + 0.5, 8, 1, false );
			pg.translate( x, ( top + gy - 0.5 ) / 2, z );
			prisms.push( pg );
			this._blobs.push( [ x, z, gy - 0.2, top, pr, rh, gy ] );

		} );
		for ( const p of protos ) p.dispose();
		if ( ! parts.length ) return;
		const g = mergeGeometries( parts, false );
		for ( const p of parts ) p.dispose();
		this._mesh( g, this._mat( { vertexColors: true, roughness: 0.95, flatShading: true } ), { name: 'bushes' } );
		for ( const pg of prisms ) { this._solid( pg ); pg.dispose(); }

	}

	/**
	 * A place for a worm in the bushes in front of the birdhouse (the hedges and the shrub belt on its north-east side, up to 45 m
	 * out): on the ground at the foot of a shrub, under the overhang of its foliage but just outside its collision prism, so a bird
	 * hopping along the hedge can reach it. rand: () => [0, 1). Returns { point, normal } or null.
	 */
	wormSpot( rand, from = null ) {

		if ( ! this._front ) {

			const o = from || { x: - 1.9, z: 2.0 }; // the birdhouse (its outward side is the yard, north-east: -d)
			const ox = Math.sin( LOT_AXIS ), oz = - Math.cos( LOT_AXIS );
			this._front = this._blobs.filter( b => {

				const dx = b[ 0 ] - o.x, dz = b[ 1 ] - o.z;
				return Math.hypot( dx, dz ) < 45 && dx * ox + dz * oz > 1 && b[ 3 ] - b[ 6 ] > 0.6;

			} );

		}
		const F = this._front;
		if ( ! F.length ) return null;
		const V = new Vector3();
		for ( let k = 0; k < 10; k ++ ) {

			const [ x, z, , , pr, rh, gy ] = F[ Math.floor( rand() * F.length ) ];
			const r0 = pr * 0.9239 + 0.06, r1 = Math.max( r0 + 0.02, Math.min( rh * 0.9, r0 + 0.2 ) );
			const a = rand() * Math.PI * 2, d = r0 + rand() * ( r1 - r0 );
			const px = x + Math.cos( a ) * d, pz = z + Math.sin( a ) * d;
			const g = this.world.groundHit( px, pz, gy + 1, 3 );
			if ( ! g || g.normal.y < 0.85 ) continue;
			// not inside the neighbouring shrubs or a car, and room for a bird beside it
			if ( this.insideSolid( V.set( px, g.point.y + 0.05, pz ) ) ) continue;
			if ( this.insideSolid( V.set( x + Math.cos( a ) * ( d + 0.08 ), g.point.y + 0.05, z + Math.sin( a ) * ( d + 0.08 ) ) ) ) continue;
			return { point: g.point, normal: g.normal };

		}
		return null;

	}

	/** signed distance from p to the drawn box of the nearest car (negative inside), up to maxD (chase camera) */
	cameraBoxClearance( p, maxD ) {

		let best = maxD;
		const l = this._cbl || ( this._cbl = new Vector3() );
		for ( const b of this._camBoxes ) {

			if ( b.c.distanceTo( p ) > b.r + best ) continue;
			l.copy( p ).applyMatrix4( b.inv );
			const dx = Math.max( b.min[ 0 ] - l.x, l.x - b.max[ 0 ] ), dy = Math.max( b.min[ 1 ] - l.y, l.y - b.max[ 1 ] ), dz = Math.max( b.min[ 2 ] - l.z, l.z - b.max[ 2 ] );
			const out = Math.hypot( Math.max( dx, 0 ), Math.max( dy, 0 ), Math.max( dz, 0 ) );
			const d = out > 0 ? out : Math.max( dx, dy, dz );
			if ( d < best ) best = d;

		}
		return best;

	}

	/** distance along a ray to where it enters the drawn box of a car (null if it does not within far; rays from inside a box are not stopped) */
	cameraBoxRay( origin, dir, far ) {

		let best = null;
		const o = this._cbo || ( this._cbo = new Vector3() ), d = this._cbd || ( this._cbd = new Vector3() );
		for ( const b of this._camBoxes ) {

			// segment vs. bounding sphere
			o.copy( b.c ).sub( origin );
			const t0 = Math.max( 0, Math.min( far, o.dot( dir ) ) );
			if ( o.addScaledVector( dir, - t0 ).lengthSq() > b.r * b.r ) continue;
			o.copy( origin ).applyMatrix4( b.inv );
			d.copy( dir ).transformDirection( b.inv );
			let tn = - Infinity, tf = Infinity, inside = true;
			for ( let a = 0; a < 3; a ++ ) {

				const oa = a === 0 ? o.x : a === 1 ? o.y : o.z, da = a === 0 ? d.x : a === 1 ? d.y : d.z;
				if ( oa < b.min[ a ] || oa > b.max[ a ] ) inside = false;
				if ( Math.abs( da ) < 1e-9 ) { if ( oa < b.min[ a ] || oa > b.max[ a ] ) { tn = Infinity; break; } continue; }
				let ta = ( b.min[ a ] - oa ) / da, tb = ( b.max[ a ] - oa ) / da;
				if ( ta > tb ) { const t = ta; ta = tb; tb = t; }
				tn = Math.max( tn, ta ); tf = Math.min( tf, tb );

			}
			if ( inside || tn > tf || tn < 0 || tn > far ) continue;
			if ( best === null || tn < best ) best = tn;

		}
		return best;

	}

	/** is p inside a hedge prism or a vehicle body (collision checks and tests)? */
	insideSolid( p ) {

		if ( ! this._bgrid ) {

			// 4 m buckets of the prisms
			this._bgrid = new Map();
			for ( const b of this._blobs ) {

				const [ x, z, , , r ] = b;
				for ( let i = Math.floor( ( x - r ) / 4 ); i <= Math.floor( ( x + r ) / 4 ); i ++ ) for ( let j = Math.floor( ( z - r ) / 4 ); j <= Math.floor( ( z + r ) / 4 ); j ++ ) {

					const k = i * 10007 + j;
					if ( ! this._bgrid.has( k ) ) this._bgrid.set( k, [] );
					this._bgrid.get( k ).push( b );

				}

			}

		}
		if ( Math.abs( p.x ) > NEAR_RADIUS + 8 || Math.abs( p.z ) > NEAR_RADIUS + 8 ) return null;
		for ( const [ x, z, y0, y1, r ] of this._bgrid.get( Math.floor( p.x / 4 ) * 10007 + Math.floor( p.z / 4 ) ) || [] ) {

			// the octagon's flat sides lie at r cos(pi / 8)
			if ( p.y > y0 + 0.1 && p.y < y1 - 0.03 && ( p.x - x ) ** 2 + ( p.z - z ) ** 2 < ( r * 0.9239 - 0.03 ) ** 2 ) return 'bush';

		}
		for ( const b of this._boxes ) {

			if ( p.y < b.y0 + 0.03 || p.y > b.y1 - 0.03 ) continue;
			const c = Math.cos( b.yaw ), s = Math.sin( b.yaw ), dx = p.x - b.x, dz = p.z - b.z;
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			if ( Math.abs( lx ) < b.hl - 0.03 && Math.abs( lz ) < b.hw - 0.03 ) return 'vehicle';

		}
		return null;

	}

	/** is (x, z) under a bush, a vehicle or a shelter (nothing should lie on the ground there)? */
	covered( x, z ) {

		if ( ! this._hash ) {

			this._hash = new Map();
			for ( const c of this.cover ) {

				for ( let i = Math.floor( ( c.x - c.r ) / 4 ); i <= Math.floor( ( c.x + c.r ) / 4 ); i ++ ) for ( let j = Math.floor( ( c.z - c.r ) / 4 ); j <= Math.floor( ( c.z + c.r ) / 4 ); j ++ ) {

					const k = i * 10007 + j;
					if ( ! this._hash.has( k ) ) this._hash.set( k, [] );
					this._hash.get( k ).push( c );

				}

			}

		}
		const l = this._hash.get( Math.floor( x / 4 ) * 10007 + Math.floor( z / 4 ) );
		return !! l && l.some( c => ( c.x - x ) ** 2 + ( c.z - z ) ** 2 < c.r * c.r );

	}

	dispose() {

		this.group.removeFromParent();
		for ( const d of this.disposables ) d.dispose?.();
		for ( const s of this.solids ) s.geometry.disposeBoundsTree?.();
		this.disposables.length = 0;

	}

}
