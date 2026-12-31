// The office behind the birdhouse: three window panes wide, ~6 m deep, on the top floor of Gesellschaftsstrasse 6. The facade wall of the
// city model is closed, so the shader cuts the three window openings out of it (facade.js, uOp*) and this module supplies everything
// that is seen through them: window frames and glass, the leftmost pane (closed at the start; the man at the desk beside it opens it
// when the bird sings at the window three times, see occupant.js), and the room with its furniture.
//
// What is documented and what is not: the window grid, the three-pane office, its width and its ~6 m depth come from the owner's
// description and photographs (see g6.js); the furniture layout (desks, chairs, cupboard, shelf, whiteboard, door) follows the owner's
// floor-plan sketch (docs/office_footprint.png). Colours and the look of the furniture are generic; there is no photograph of the inside.
//
// Office frame: origin = floor, on the outer wall plane, below the mullion the birdhouse hangs on; +X right (seen from outside),
// +Y up, +Z out of the wall (the same orientation as the birdhouse frame). Pane 11 is x in [0, P], pane 12 [-P, 0], pane 13 [-2P, -P].
import {
	Group, Mesh, BoxGeometry, PlaneGeometry, CylinderGeometry, SphereGeometry, MeshStandardMaterial, PointLight, CanvasTexture, RepeatWrapping,
	SRGBColorSpace, DoubleSide, Vector3, Raycaster, MeshBasicMaterial,
} from 'three';
import { G6 } from './g6.js';
import { Occupant } from './occupant.js';

const P = G6.PITCH;
const X0 = - 2 * P, X1 = P; // centre lines of the two wide posts that bound the office
const T = G6.WALL_T;
const ZF = - T, ZB = - T - G6.OFFICE_DEPTH; // inner face of the facade wall, inner face of the back wall
const XI0 = X0 + 0.06, XI1 = X1 - 0.06; // inner faces of the partitions
const H = G6.CEIL;
const SILL = G6.SILL, HEAD = G6.SILL + G6.WIN_H;
const ZG = - 0.12; // glass plane
const ZP0 = - 0.012; // front of the posts and mullions (the birdhouse hangs against them)
const SASH_OPEN = Math.PI / 2 - 0.06; // the open sash lies (almost) along the left partition
const CHIRPS = 3, CHIRP_WINDOW = 12; // this many songs within this many seconds near the office wake the man up
const HEAR_DIST = 20; // m from the office (its window wall and room): a tit's song carries, also from the trees outside

/** A simple cartoon on the monitor beside the window: a yellow submarine cruising past bubbles, fish and swaying weed. */
function drawSubmarine( g, w, h, t ) {

	const sea = g.createLinearGradient( 0, 0, 0, h );
	sea.addColorStop( 0, '#2a9fd6' );
	sea.addColorStop( 0.7, '#145f9e' );
	sea.addColorStop( 1, '#0b3b6b' );
	g.fillStyle = sea;
	g.fillRect( 0, 0, w, h );
	// light rays from the surface
	g.fillStyle = 'rgba(255,255,255,0.07)';
	for ( let i = 0; i < 4; i ++ ) {

		const x = ( i * 83 + t * 6 ) % ( w + 80 ) - 40;
		g.beginPath(); g.moveTo( x, 0 ); g.lineTo( x + 26, 0 ); g.lineTo( x + 70, h ); g.lineTo( x + 30, h ); g.fill();

	}
	// sand and weed
	g.fillStyle = '#d8c27a';
	g.beginPath(); g.moveTo( 0, h );
	for ( let x = 0; x <= w; x += 16 ) g.lineTo( x, h - 12 - 4 * Math.sin( x * 0.05 ) );
	g.lineTo( w, h ); g.fill();
	g.strokeStyle = '#2f8f4e';
	g.lineWidth = 3;
	g.lineCap = 'round';
	for ( let i = 0; i < 7; i ++ ) {

		const x0 = 14 + i * 37;
		g.beginPath(); g.moveTo( x0, h - 10 );
		for ( let k = 1; k <= 5; k ++ ) g.lineTo( x0 + Math.sin( t * 1.6 + i + k * 0.7 ) * 3 * k * 0.5, h - 10 - k * 7 );
		g.stroke();

	}
	// fish going the other way
	for ( let i = 0; i < 3; i ++ ) {

		const x = w - ( ( t * ( 22 + i * 7 ) + i * 90 ) % ( w + 40 ) ) + 20, y = 30 + i * 26 + Math.sin( t * 2 + i ) * 3;
		g.fillStyle = [ '#ff8a3d', '#f25c8c', '#ffd23f' ][ i ];
		g.beginPath(); g.ellipse( x, y, 8, 4.5, 0, 0, Math.PI * 2 ); g.fill();
		g.beginPath(); g.moveTo( x + 7, y ); g.lineTo( x + 13, y - 4 ); g.lineTo( x + 13, y + 4 ); g.fill();

	}
	// the submarine
	const sx = ( t * 28 + 150 ) % ( w + 160 ) - 80, sy = h * 0.47 + Math.sin( t * 1.3 ) * 5;
	g.save();
	g.translate( sx, sy );
	g.rotate( Math.sin( t * 1.3 + 0.8 ) * 0.04 );
	g.fillStyle = '#ffd400';
	g.strokeStyle = '#7a5a00';
	g.lineWidth = 1.5;
	g.beginPath(); g.ellipse( 0, 0, 38, 15, 0, 0, Math.PI * 2 ); g.fill(); g.stroke(); // hull
	g.beginPath(); g.rect( - 10, - 26, 22, 13 ); g.fill(); g.stroke(); // tower
	g.beginPath(); g.moveTo( 4, - 26 ); g.lineTo( 4, - 36 ); g.lineTo( 14, - 36 ); g.stroke(); // periscope
	g.fillStyle = '#ffe866';
	g.beginPath(); g.ellipse( - 4, - 6, 30, 5, 0, Math.PI, Math.PI * 2 ); g.fill(); // highlight
	for ( let i = 0; i < 3; i ++ ) {

		g.fillStyle = '#5fc8ff';
		g.beginPath(); g.arc( - 16 + i * 14, 1, 4.2, 0, Math.PI * 2 ); g.fill(); g.stroke();

	}
	// propeller
	g.fillStyle = '#b08a00';
	const pr = Math.abs( Math.sin( t * 18 ) ) * 9 + 2;
	g.fillRect( - 44, - pr / 2, 5, pr );
	g.restore();
	// bubbles
	g.strokeStyle = 'rgba(255,255,255,0.75)';
	g.lineWidth = 1;
	for ( let i = 0; i < 14; i ++ ) {

		const age = ( t * 0.9 + i * 0.37 ) % 3.2;
		const bx = sx - 46 - i * 3 + Math.sin( age * 5 + i ) * 3, by = sy - age * 22;
		g.beginPath(); g.arc( bx, by, 1.5 + ( i % 3 ), 0, Math.PI * 2 ); g.stroke();

	}
	// player bar
	g.fillStyle = 'rgba(0,0,0,0.45)';
	g.fillRect( 0, h - 6, w, 6 );
	g.fillStyle = '#ff3b3b';
	g.fillRect( 0, h - 6, w * ( ( t % 180 ) / 180 ), 6 );

}

/** the other monitor: an editor with some code */
function codeTexture() {

	const c = document.createElement( 'canvas' );
	c.width = 256; c.height = 138;
	const g = c.getContext( '2d' );
	g.fillStyle = '#1e2229';
	g.fillRect( 0, 0, 256, 138 );
	g.fillStyle = '#2b313b';
	g.fillRect( 0, 0, 40, 138 );
	g.fillRect( 0, 0, 256, 9 );
	const cols = [ '#c678dd', '#61afef', '#98c379', '#e5c07b', '#abb2bf', '#e06c75' ];
	let r = 7;
	for ( let y = 15; y < 134; y += 6 ) {

		let x = 46 + ( ( y * 7 ) % 4 ) * 6;
		const n = 1 + ( ( y * 13 ) % 5 );
		for ( let k = 0; k < n; k ++ ) {

			r = ( r * 1103515245 + 12345 ) & 0x7fffffff;
			const len = 8 + r % 34;
			g.fillStyle = cols[ ( r >> 8 ) % cols.length ];
			g.fillRect( x, y, len, 3 );
			x += len + 5;
			if ( x > 240 ) break;

		}

	}
	const t = new CanvasTexture( c );
	t.colorSpace = SRGBColorSpace;
	return t;

}

/** "CHI'N" written across the whiteboard with a blue marker (hand-drawn strokes, so it looks the same on every system) */
function whiteboardTexture() {

	const W = 1024, Hh = 384;
	const c = document.createElement( 'canvas' );
	c.width = W; c.height = Hh;
	const g = c.getContext( '2d' );
	g.clearRect( 0, 0, W, Hh );
	let seed = 11;
	const j = ( a ) => {

		seed = ( seed * 16807 ) % 2147483647;
		return ( seed / 2147483647 - 0.5 ) * a;

	};
	// letters in a box of 1 x 1 (y down), drawn as polylines
	const C = [];
	for ( let i = 0; i <= 18; i ++ ) {

		const a = ( 0.28 + i / 18 * 1.44 ) * Math.PI;
		C.push( [ 0.5 + 0.47 * Math.cos( a ), 0.5 - 0.5 * Math.sin( a ) ] );

	}
	const glyphs = [
		{ w: 0.85, strokes: [ C ] },
		{ w: 0.85, strokes: [ [ [ 0.05, 0 ], [ 0.05, 1 ] ], [ [ 0.8, 0 ], [ 0.8, 1 ] ], [ [ 0.05, 0.5 ], [ 0.8, 0.48 ] ] ] },
		{ w: 0.35, strokes: [ [ [ 0.17, 0 ], [ 0.17, 1 ] ], [ [ 0, 0 ], [ 0.35, 0 ] ], [ [ 0, 1 ], [ 0.35, 1 ] ] ] },
		{ w: 0.22, strokes: [ [ [ 0.12, - 0.02 ], [ 0.08, 0.24 ] ] ] },
		{ w: 0.85, strokes: [ [ [ 0.05, 1 ], [ 0.05, 0 ], [ 0.8, 1 ], [ 0.8, 0 ] ] ] },
	];
	const gap = 0.22, total = glyphs.reduce( ( a, gl ) => a + gl.w, 0 ) + gap * ( glyphs.length - 1 );
	const hh = Hh * 0.62, scale = Math.min( hh, W * 0.88 / total );
	let x = ( W - total * scale ) / 2;
	const y0 = ( Hh - scale ) / 2;
	g.strokeStyle = '#1d4fc9';
	g.lineCap = g.lineJoin = 'round';
	g.lineWidth = scale * 0.085;
	for ( const gl of glyphs ) {

		for ( const st of gl.strokes ) {

			g.beginPath();
			st.forEach( ( [ u, v ], i ) => {

				const px = x + u * scale + j( 5 ), py = y0 + v * scale + j( 5 ) + ( x / W ) * 14; // the line drifts down a little, as by hand
				if ( i ) g.lineTo( px, py ); else g.moveTo( px, py );

			} );
			g.stroke();

		}
		x += ( gl.w + gap ) * scale;

	}
	const t = new CanvasTexture( c );
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 4;
	return t;

}

function gridTexture( base, line, cells, size = 256, noise = 10 ) {

	const c = document.createElement( 'canvas' );
	c.width = c.height = size;
	const g = c.getContext( '2d' );
	g.fillStyle = base;
	g.fillRect( 0, 0, size, size );
	for ( let i = 0; i < 1800; i ++ ) {

		g.fillStyle = `rgba(${Math.random() < 0.5 ? 0 : 255},${Math.random() < 0.5 ? 0 : 255},${Math.random() < 0.5 ? 0 : 255},${Math.random() * noise / 255})`;
		g.fillRect( Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2 );

	}
	g.strokeStyle = line;
	g.lineWidth = 2;
	const s = size / cells;
	for ( let i = 0; i <= cells; i ++ ) {

		g.beginPath(); g.moveTo( i * s, 0 ); g.lineTo( i * s, size ); g.stroke();
		g.beginPath(); g.moveTo( 0, i * s ); g.lineTo( size, i * s ); g.stroke();

	}
	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 4;
	return t;

}

export class Office {

	constructor() {

		this.group = new Group();
		this.group.name = 'office';
		this.solids = []; // everything a bird can hit or land on
		this.materials = [];
		this.textures = [];
		this._rc = new Raycaster();
		this._centre = new Vector3();
		this.lamps = [];
		this.windowState = 'closed'; // closed -> opening -> open
		this._chirps = [];
		this._clock = 0;
		this._vidAcc = 1;
		this._build();
		// the opening that the shader cuts out of the facade wall, in the office frame: three panes, from sill to head
		this.carveLocal = { cx: ( X0 + X1 ) / 2, cy: ( SILL + HEAD ) / 2, cz: 0, hx: ( X1 - X0 ) / 2, hy: ( HEAD - SILL ) / 2, hz: 0.45 };
		this.setNight( 0 );

	}

	_mat( color, o = {} ) {

		const m = new MeshStandardMaterial( { color, roughness: 0.85, metalness: 0, ...o } );
		this.materials.push( m );
		return m;

	}

	_box( x0, x1, y0, y1, z0, z1, mat, { solid = true, parent = this.group, name = '' } = {} ) {

		const m = new Mesh( new BoxGeometry( x1 - x0, y1 - y0, z1 - z0 ), mat );
		m.position.set( ( x0 + x1 ) / 2, ( y0 + y1 ) / 2, ( z0 + z1 ) / 2 );
		m.name = name;
		m.receiveShadow = true;
		parent.add( m );
		if ( solid ) this.solids.push( m );
		return m;

	}

	/** a quad that faces `normal` (one of +-x, +-y, +-z): the inner surface of the room */
	_face( x0, x1, y0, y1, z0, z1, axis, sign, mat, name ) {

		let w, h;
		const m = new Mesh( new PlaneGeometry( 1, 1 ), mat );
		if ( axis === 'y' ) { w = x1 - x0; h = z1 - z0; m.rotation.x = sign > 0 ? - Math.PI / 2 : Math.PI / 2; }
		else if ( axis === 'x' ) { w = z1 - z0; h = y1 - y0; m.rotation.y = sign > 0 ? Math.PI / 2 : - Math.PI / 2; }
		else { w = x1 - x0; h = y1 - y0; m.rotation.y = sign > 0 ? 0 : Math.PI; }
		m.scale.set( w, h, 1 );
		m.position.set( ( x0 + x1 ) / 2, ( y0 + y1 ) / 2, ( z0 + z1 ) / 2 );
		m.name = name;
		m.receiveShadow = true;
		this.group.add( m );
		this.solids.push( m );
		return m;

	}

	_build() {

		const white = this._mat( 0xe8e6df ), concrete = this._mat( 0x6b6a66, { roughness: 0.95 } ), alu = this._mat( 0xb7bcc0, { roughness: 0.5, metalness: 0.25 } );
		const post = this._mat( 0xb9bbbb, { roughness: 0.6, metalness: 0.2 } );
		const floorTex = gridTexture( '#6f7468', 'rgba(0,0,0,0.35)', 2, 256, 26 );
		floorTex.repeat.set( ( XI1 - XI0 ) / 1.0, G6.OFFICE_DEPTH / 1.0 ); // 2 x 2 tiles of 0.5 m per texture period of 1 m
		const ceilTex = gridTexture( '#efeee9', 'rgba(60,60,60,0.45)', 2, 256, 8 );
		ceilTex.repeat.set( ( XI1 - XI0 ) / 1.2, G6.OFFICE_DEPTH / 1.2 );
		this.textures.push( floorTex, ceilTex );
		const floorM = this._mat( 0xffffff, { map: floorTex, roughness: 0.7 } ), ceilM = this._mat( 0xffffff, { map: ceilTex, roughness: 0.95 } );
		const glassM = this._mat( 0x86a2b8, { roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: DoubleSide } );
		const lampM = this._mat( 0xfff4dc, { emissive: 0xfff0d0, emissiveIntensity: 1, roughness: 0.5 } );
		this.lampMat = lampM;

		// ---- the room: inner surfaces facing inwards (a ray from inside hits them), so the bird can land on them and cannot fly through them
		this._face( XI0, XI1, 0, 0, ZB, ZF, 'y', 1, floorM, 'floor' );
		this._face( XI0, XI1, H, H, ZB, ZF, 'y', - 1, ceilM, 'ceiling' );
		this._face( XI0, XI0, 0, H, ZB, ZF, 'x', 1, white, 'wallL' );
		this._face( XI1, XI1, 0, H, ZB, ZF, 'x', - 1, white, 'wallR' );
		this._face( XI0, XI1, 0, H, ZB, ZB, 'z', 1, white, 'back' );
		// front (facade) wall seen from inside: below the sill and above the head; the pane region is the window
		this._face( XI0, XI1, 0, SILL, ZF, ZF, 'z', - 1, white, 'frontLow' );
		this._face( XI0, XI1, HEAD, H, ZF, ZF, 'z', - 1, white, 'frontHigh' );

		// ---- window: sill, head, the posts (wide at the ends, narrow between the panes), frames, glass, the open sash
		// outside: sill plate of aluminium, concrete reveal below the glass and above it (the glass sits 12 cm behind the facade)
		this._box( X0, X1, SILL - 0.04, SILL, ZG - 0.02, 0.025, alu, { name: 'sillOut' } );
		this._box( X0, X1, HEAD, HEAD + 0.1, ZF, - 0.02, concrete, { name: 'head' } ); // closes the opening above the glass (its underside is the soffit)
		// inside: the deep inner sill (a shelf for the bird) and the radiator under it
		this._box( X0 + 0.08, X1 - 0.08, SILL - 0.05, SILL, ZF - 0.02, ZG, white, { name: 'sillIn' } );
		const rad = this._mat( 0xf2f2ef, { roughness: 0.5 } );
		this._box( X0 + 0.25, X1 - 0.25, 0.15, 0.62, ZF - 0.1, ZF, rad, { name: 'radiator' } );
		const ribM = this._mat( 0xd8d8d4 );
		for ( let i = 0; i < 10; i ++ ) this._box( X0 + 0.27 + i * ( ( X1 - X0 - 0.54 ) / 10 ), X0 + 0.27 + i * ( ( X1 - X0 - 0.54 ) / 10 ) + 0.012, 0.17, 0.6, ZF - 0.105, ZF - 0.1, ribM, { solid: false } );
		// posts: wide ones on the office boundary (x = X0, X1), narrow mullions on the pane boundaries (x = -P, 0)
		const wp = G6.POST_WIDE / 2, np = G6.POST_NARROW / 2;
		this._box( X1 - wp, X1 + wp, SILL, HEAD, ZF, ZP0, post, { name: 'postR' } );
		this._box( X0 - wp, X0 + wp, SILL, HEAD, ZF, ZP0, post, { name: 'postL' } );
		this._box( - np, np, SILL, HEAD, ZG - 0.05, ZP0, alu, { name: 'mullionBox' } ); // the mullion the birdhouse hangs on
		this._box( - P - np, - P + np, SILL, HEAD, ZG - 0.05, ZP0, alu, { name: 'mullionOpen' } );
		// the closed panes (11 and 12): head and sill rails, a transom, glass
		const fr = G6.FRAME;
		for ( const [ xa, xb ] of [ [ np, X1 - wp ], [ - P + np, - np ] ] ) {

			this._box( xa, xb, HEAD - fr, HEAD, ZG - 0.04, ZG + 0.04, alu, { name: 'railTop' } );
			this._box( xa, xb, SILL, SILL + fr, ZG - 0.04, ZG + 0.04, alu, { name: 'railBottom' } );
			this._box( xa, xb, HEAD - 0.42 - 0.012, HEAD - 0.42 + 0.012, ZG - 0.03, ZG + 0.03, alu, { name: 'transom' } );
			const g = new Mesh( new PlaneGeometry( xb - xa, G6.WIN_H - 2 * fr ), glassM );
			g.position.set( ( xa + xb ) / 2, ( SILL + HEAD ) / 2, ZG );
			g.renderOrder = 2;
			g.name = 'glass';
			this.group.add( g );
			this.solids.push( g );

		}
		// pane 13, the open one: frame in the opening, the sash swung 90 degrees into the room, hinged at the left post
		const xa = X0 + wp, xb = - P - np; // opening between the wide post and the mullion
		this._box( xa, xb, HEAD - fr, HEAD, ZG - 0.04, ZG + 0.04, alu, { name: 'railTop' } );
		this._box( xa, xb, SILL, SILL + fr, ZG - 0.04, ZG + 0.04, alu, { name: 'railBottom' } );
		const sash = new Group();
		sash.name = 'sash';
		const sw = xb - xa - 0.01, sh = G6.WIN_H - 2 * fr - 0.01, sd = 0.05, sf = 0.05; // leaf width, height, thickness, frame width
		const leaf = ( x0, x1, y0, y1, z0, z1, mat ) => this._box( x0, x1, y0, y1, z0, z1, mat, { parent: sash } );
		leaf( 0, sw, 0, sf, 0, sd, alu );
		leaf( 0, sw, sh - sf, sh, 0, sd, alu );
		leaf( 0, sf, 0, sh, 0, sd, alu );
		leaf( sw - sf, sw, 0, sh, 0, sd, alu );
		leaf( 0, sw, sh * 0.58 - 0.012, sh * 0.58 + 0.012, sd * 0.2, sd * 0.8, alu );
		const lg = new Mesh( new PlaneGeometry( sw - 2 * sf, sh - 2 * sf ), glassM );
		lg.position.set( sw / 2, sh / 2, sd / 2 );
		lg.renderOrder = 2;
		sash.add( lg );
		this.solids.push( lg );
		// hinge on the left edge of the opening; closed at the start. Opened (SASH_OPEN, almost 90 degrees inwards) the leaf lies along the
		// left partition: local +x (along the leaf) -> world -z (into the room), local +z (thickness) -> world +x
		sash.position.set( xa + 0.004, SILL + fr + 0.005, ZG - 0.02 );
		sash.rotation.y = 0;
		this.group.add( sash );
		this.sash = sash;
		this.sashAngle = 0;
		// where the man grabs the handle (sash frame) and where the leaf turns about (office frame)
		this.handleLocal = new Vector3( sw - sf / 2, sh * 0.28, - 0.035 ); // on the room side of the leaf
		this.hinge = sash.position.clone();
		// handle on the sash
		const hd = new Mesh( new BoxGeometry( 0.02, 0.1, 0.03 ), alu );
		hd.position.set( sw - sf / 2, sh * 0.28, - 0.012 );
		sash.add( hd );

		// ---- the camera housing seen through the glass next to the birdhouse in the owner's photograph (dark case on the inner frame)
		const dark = this._mat( 0x1c1d1f, { roughness: 0.55 } );
		this._box( 0.07, 0.2, HEAD - 0.17, HEAD - 0.06, ZG - 0.075, ZG - 0.015, dark, { name: 'piCase' } );

		// ---- furniture, laid out after the owner's floor-plan sketch (docs/office_footprint.png): two desk blocks against the window wall,
		// a chair on the outer side of each, a whiteboard on the right-hand wall (seen from outside), a cupboard standing out from the
		// left-hand wall, a long shelf along the back wall and the door in its left-hand corner. The sketch is not to scale: its
		// positions are used as fractions of the room (3 panes wide, 6 m deep, as described by the owner).
		// Plan -> office frame: the sketch is drawn looking down with the windows at the top, so its left is +X (right seen from outside).
		const W = XI1 - XI0, DEP = ZF - ZB;
		const px = ( v ) => XI1 - ( v - 52 ) / 598 * W; // sketch x (pixels) -> office x
		const pz = ( v ) => ZF - ( v - 82 ) / 916 * DEP; // sketch y (pixels) -> office z
		const wood = this._mat( 0xb08d63, { roughness: 0.7 } ), top = this._mat( 0xd9d5c8, { roughness: 0.6 } ), metal = this._mat( 0x777b7e, { roughness: 0.5, metalness: 0.5 } );
		const screen = this._mat( 0x0e1218, { roughness: 0.25, emissive: 0x14202c, emissiveIntensity: 0.6 } ), black = this._mat( 0x222427 );
		const deskBlock = ( x0, x1, z0, z1 ) => {

			// two 1.2 m tables pushed together: top, a frame and four legs each
			this._box( x0, x1, 0.71, 0.74, z1, z0, top, { name: 'desk' } );
			const zm = ( z0 + z1 ) / 2;
			for ( const [ za, zb ] of [ [ z0, zm ], [ zm, z1 ] ] ) {

				for ( const x of [ x0 + 0.03, x1 - 0.06 ] ) for ( const z of [ za - 0.03, zb + 0.06 ] ) this._box( x, x + 0.03, 0, 0.71, z - 0.03, z, metal );
				this._box( x0 + 0.03, x1 - 0.03, 0.64, 0.71, Math.min( za, zb ) + 0.02, Math.min( za, zb ) + 0.04, metal, { solid: false } );

			}

		};
		const monitor = ( x, z, ry, map = null ) => {

			const g = new Group();
			g.position.set( x, 0.74, z );
			g.rotation.y = ry;
			this.group.add( g );
			this._box( - 0.12, 0.12, 0, 0.012, - 0.09, 0.09, black, { parent: g, solid: false } );
			this._box( - 0.015, 0.015, 0, 0.17, - 0.015, 0.015, black, { parent: g, solid: false } );
			this._box( - 0.27, 0.27, 0.15, 0.46, 0.0, 0.03, black, { parent: g } );
			const sc = this._box( - 0.25, 0.25, 0.17, 0.44, 0.031, 0.033, screen, { parent: g, solid: false } );
			sc.castShadow = false;
			if ( map ) {

				// the picture: unlit, a little in front of the glass
				const pm = new MeshBasicMaterial( { map, toneMapped: false } );
				this.materials.push( pm );
				const pic = new Mesh( new PlaneGeometry( 0.49, 0.265 ), pm );
				pic.position.set( 0, 0.305, 0.0335 );
				g.add( pic );

			}
			this._box( - 0.22, 0.22, 0, 0.018, 0.2, 0.36, black, { parent: g } ); // keyboard

		};
		const cloth = this._mat( 0x39424c, { roughness: 0.95 } );
		const chair = ( x, z, ry ) => {

			const g = new Group();
			g.position.set( x, 0, z );
			g.rotation.y = ry;
			this.group.add( g );
			this._box( - 0.23, 0.23, 0.44, 0.5, - 0.23, 0.23, cloth, { parent: g, name: 'seat' } );
			this._box( - 0.22, 0.22, 0.52, 0.98, - 0.27, - 0.21, cloth, { parent: g, name: 'chairBack' } );
			this._box( - 0.02, 0.02, 0.1, 0.44, - 0.02, 0.02, black, { parent: g } );
			for ( let i = 0; i < 5; i ++ ) {

				const lg = new Group(); // five-star base
				lg.rotation.y = i / 5 * Math.PI * 2;
				g.add( lg );
				this._box( - 0.015, 0.015, 0.05, 0.08, 0, 0.3, black, { parent: lg, solid: false } );

			}

		};
		const dz0 = ZF - 0.14, dz1 = pz( 471 ); // desks start in front of the radiator
		deskBlock( px( 342 ), px( 176 ), dz0, dz1 );
		deskBlock( px( 527 ), px( 361 ), dz0, dz1 );
		const chairZ = pz( 282 );
		// monitors on the inner side of each block, facing the chair on its outer side
		const code = codeTexture();
		const vc = document.createElement( 'canvas' );
		vc.width = 256; vc.height = 138;
		this._vid = { canvas: vc, g: vc.getContext( '2d' ), tex: new CanvasTexture( vc ) };
		this._vid.tex.colorSpace = SRGBColorSpace;
		this.textures.push( code, this._vid.tex );
		drawSubmarine( this._vid.g, vc.width, vc.height, 0 );
		monitor( px( 300 ), chairZ, Math.PI / 2, code ); // block on the +X side: its chair is at +X, so the screen (local +z) faces +X
		// the PC beside the window that opens: the yellow submarine is on
		monitor( px( 403 ), chairZ, - Math.PI / 2, this._vid.tex );
		chair( px( 110 ), chairZ, - Math.PI / 2 ); // the sitter faces local +z: -X, towards the desk
		chair( px( 593 ), chairZ, Math.PI / 2 );
		// the man at the desk beside the window that opens, watching the submarine; keyboard 0.2-0.36 m in front of his monitor
		this._seat = { x: px( 593 ), z: chairZ, keyboard: new Vector3( px( 403 ) - 0.28, 0.76, chairZ ), screen: new Vector3( px( 403 ) - 0.03, 1.05, chairZ ) };
		// a mug and some paper
		this._box( px( 230 ), px( 216 ), 0.74, 0.82, pz( 160 ) - 0.07, pz( 160 ), this._mat( 0xc4452f ), { solid: false } );
		this._box( px( 470 ), px( 420 ), 0.74, 0.745, pz( 380 ) - 0.3, pz( 380 ), this._mat( 0xf4f4ef ), { solid: false } );

		// cupboard standing out from the left-hand wall (seen from outside), with two doors and handles
		const cupM = this._mat( 0xd8d4ca, { roughness: 0.6 } );
		const cx0 = XI0, cx1 = px( 326 ), cz0 = pz( 772 ), cz1 = pz( 663 );
		const cupH = 1.2;
		this._box( cx0, cx1, 0.02, cupH, cz0, cz1, cupM, { name: 'cupboard' } );
		this._box( cx0, cx1, 0, 0.06, cz0 + 0.03, cz1 - 0.03, black, { solid: false } );
		for ( const zf of [ cz0, cz1 ] ) {

			const s = zf === cz0 ? - 1 : 1;
			this._box( ( cx0 + cx1 ) / 2 - 0.004, ( cx0 + cx1 ) / 2 + 0.004, 0.08, cupH - 0.04, zf + s * 0.0, zf + s * 0.004, black, { solid: false } );
			for ( const hx of [ ( cx0 + cx1 ) / 2 - 0.05, ( cx0 + cx1 ) / 2 + 0.05 ] ) this._box( hx - 0.008, hx + 0.008, 0.8, 1.0, zf + s * 0.004, zf + s * 0.025, metal, { solid: false } );

		}

		// long open shelf along the back wall, from the right-hand wall to the door
		const shelfZ0 = ZB, shelfZ1 = ZB + 0.42, sx0 = px( 475 ), sx1 = XI1;
		const nb = Math.max( 2, Math.round( ( sx1 - sx0 ) / 0.8 ) );
		for ( let i = 0; i <= nb; i ++ ) {

			const x = sx0 + ( sx1 - sx0 - 0.02 ) * i / nb;
			this._box( x, x + 0.02, 0, 2.05, shelfZ0, shelfZ1, metal, { name: 'shelfSide' } );

		}
		const spine = [ 0x2f5d8a, 0xb23a31, 0x3e7d4f, 0xd0a63a, 0x6b5b95, 0x555a60, 0xe0ddd3 ];
		const spineM = spine.map( c => this._mat( c ) );
		for ( let i = 0; i < 6; i ++ ) {

			const y = 0.04 + i * 0.4;
			this._box( sx0, sx1, y, y + 0.02, shelfZ0, shelfZ1, metal, { name: 'shelf' } );
			if ( i < 5 ) {

				let x = sx0 + 0.04;
				let k = 0;
				while ( x < sx1 - 0.08 ) {

					const w = 0.04 + ( ( i * 7 + k * 3 ) % 3 ) * 0.01, h = 0.26 + ( ( i + k ) % 4 ) * 0.03;
					if ( ( i * 5 + k ) % 11 === 3 ) {

						// a file box instead of books
						this._box( x, x + 0.09, y + 0.02, y + 0.33, shelfZ0 + 0.06, shelfZ1 - 0.03, spineM[ 6 ], { solid: false } );
						x += 0.1;

					} else {

						this._box( x, x + w, y + 0.02, y + 0.02 + h, shelfZ0 + 0.06, shelfZ1 - 0.04, spineM[ ( i + k ) % 6 ], { solid: false } );
						x += w + 0.004;

					}
					k ++;
					if ( k % 7 === 6 ) x += 0.1;

				}

			}

		}

		// door in the back wall, in the corner at the left-hand wall (seen from outside)
		const doorM = this._mat( 0x9a7b55, { roughness: 0.6 } );
		const dx0 = XI0 + 0.06, dx1 = px( 475 ) - 0.04;
		this._box( dx0, dx1, 0, 2.1, ZB, ZB + 0.045, doorM, { name: 'door' } );
		this._box( dx0 - 0.03, dx0, 0, 2.14, ZB, ZB + 0.05, alu, { solid: false } );
		this._box( dx1, dx1 + 0.03, 0, 2.14, ZB, ZB + 0.05, alu, { solid: false } );
		this._box( dx0 - 0.03, dx1 + 0.03, 2.1, 2.14, ZB, ZB + 0.05, alu, { solid: false } );
		this._box( dx1 - 0.14, dx1 - 0.06, 1.0, 1.016, ZB + 0.045, ZB + 0.1, metal, { solid: false } );

		// whiteboard on the right-hand wall (seen from outside)
		const wz0 = pz( 870 ), wz1 = pz( 565 );
		this._box( XI1 - 0.025, XI1, 0.95, 2.0, wz0, wz1, this._mat( 0xfafaf7, { roughness: 0.25 } ), { name: 'whiteboard' } );
		const wbTex = whiteboardTexture();
		this.textures.push( wbTex );
		const ink = new Mesh( new PlaneGeometry( Math.abs( wz1 - wz0 ) - 0.04, 1.0 ), this._mat( 0xffffff, { map: wbTex, transparent: true, roughness: 0.3, depthWrite: false } ) );
		ink.position.set( XI1 - 0.0265, 1.475, ( wz0 + wz1 ) / 2 );
		ink.rotation.y = - Math.PI / 2; // faces -X, into the room; the writing runs towards +Z (left to right for someone facing the board)
		this.group.add( ink );
		this._box( XI1 - 0.03, XI1, 0.92, 0.95, wz0 - 0.02, wz1 + 0.02, alu, { solid: false } );
		for ( const [ c, dz ] of [ [ 0x2a5bd7, 0.1 ], [ 0xd23b2b, 0.18 ], [ 0x222222, 0.26 ] ] ) this._box( XI1 - 0.05, XI1 - 0.03, 0.95, 0.965, wz1 - dz - 0.1, wz1 - dz, this._mat( c ), { solid: false } );

		// a plant on the inner sill
		const pot = this._mat( 0xb5543a ), leaf1 = this._mat( 0x4a7a3a, { roughness: 0.9 } );
		const pg = new Group();
		pg.position.set( - P * 0.5, SILL, ZF + 0.06 );
		this.group.add( pg );
		const potM = new Mesh( new CylinderGeometry( 0.065, 0.05, 0.12, 14 ), pot );
		potM.position.y = 0.06;
		pg.add( potM );
		this.solids.push( potM );
		for ( let i = 0; i < 6; i ++ ) {

			const a = i / 6 * Math.PI * 2, l = new Mesh( new SphereGeometry( 0.06, 8, 6 ), leaf1 );
			l.scale.set( 0.7, 1.9, 0.5 );
			l.position.set( Math.cos( a ) * 0.04, 0.22, Math.sin( a ) * 0.04 );
			l.rotation.set( Math.sin( a ) * 0.5, 0, - Math.cos( a ) * 0.5 );
			pg.add( l );

		}
		void wood;

		// ---- light: two ceiling panels and the lights that make them useful (the facade shadows the sun out of the room)
		for ( const z of [ ZF - 1.4, ZF - 4.0 ] ) {

			const xc = ( XI0 + XI1 ) / 2;
			this._box( xc - 0.3, xc + 0.3, H - 0.012, H, z - 0.6, z + 0.6, lampM, { solid: false, name: 'lamp' } );
			const l = new PointLight( 0xfff0dd, 3.5, 7.5, 1.7 );
			l.position.set( xc, H - 0.25, z );
			this.group.add( l );
			this.lamps.push( l );

		}

		// ---- the man in the office (occupant.js): sits at the desk beside the closed pane; opens it when the bird sings at the window
		const st = this._seat;
		this.occupant = new Occupant( {
			seat: { x: st.x - 0.02, z: st.z, yaw: Math.PI / 2 }, keyboard: st.keyboard, screen: st.screen,
			// in the aisle between the left partition and the desk: at the window to reach the handle, then back out of the leaf's way
			handleSpot: { x: XI0 + 0.48, z: ZF - 0.22, yaw: 0 }, waveSpot: { x: XI0 + 0.5, z: ZF - 0.85, yaw: 0 },
			office: this,
		} );
		this.group.add( this.occupant.root );
		for ( const c of this.occupant.colliders ) this.solids.push( c );

	}

	/** swing the sash: 0 = closed, 1 = open */
	setSash( f ) {

		this.sashAngle = Math.max( 0, Math.min( 1, f ) ) * SASH_OPEN;
		this.sash.rotation.y = this.sashAngle;
		this.sash.updateMatrixWorld( true );

	}

	/** the handle in the office frame, for the man's hand */
	handlePos( target = new Vector3() ) {

		return target.copy( this.handleLocal ).applyMatrix4( this.sash.matrix );

	}

	get songCount() {

		return this._chirps.length;

	}

	/** centre of the three panes on the facade (world) */
	get windowCentre() {

		return this._wc || ( this._wc = new Vector3( - P / 2, SILL + G6.WIN_H / 2, 0 ).applyMatrix4( this.group.matrixWorld ) );

	}

	get isOpen() {

		return this.windowState === 'open';

	}

	/** open at once (settings / tests) */
	openWindow() {

		this.windowState = 'open';
		this.setSash( 1 );
		this.occupant.skipTo( 'wave' );

	}

	/** the bird sang at `worldPos`; returns 'counted' when it was near enough to be heard, 'woken' on the third song, else null */
	hearSong( worldPos ) {

		if ( this.windowState !== 'closed' ) return null;
		if ( this.distanceTo( worldPos ) > HEAR_DIST ) return null;
		this._chirps = this._chirps.filter( t => this._clock - t < CHIRP_WINDOW );
		this._chirps.push( this._clock );
		this.occupant.hear();
		if ( this._chirps.length >= CHIRPS ) {

			this.windowState = 'opening';
			this.occupant.goOpen( () => {

				this.windowState = 'open';

			} );
			return 'woken';

		}
		return 'counted';

	}

	/** distance (m) from a world point to the office: its room box, from the facade's outer face to the back wall */
	distanceTo( worldPos ) {

		const l = this.group.worldToLocal( ( this._v || ( this._v = new Vector3() ) ).copy( worldPos ) );
		const dx = Math.max( XI0 - l.x, 0, l.x - XI1 ), dy = Math.max( - l.y, 0, l.y - H ), dz = Math.max( ZB - l.z, 0, l.z );
		return Math.hypot( dx, dy, dz );

	}

	/** per frame: the cartoon on the screen (only drawn when someone is near enough to see it) and the man */
	update( dt, viewer, birdWorld ) {

		this._clock += dt;
		const near = viewer ? viewer.distanceTo( this._centre ) < 30 : true;
		if ( near ) {

			this._vidAcc += dt;
			if ( this._vidAcc > 1 / 15 ) {

				this._vidAcc = 0;
				drawSubmarine( this._vid.g, this._vid.canvas.width, this._vid.canvas.height, this._clock );
				this._vid.tex.needsUpdate = true;

			}
			const bl = birdWorld ? this.group.worldToLocal( ( this._bl || ( this._bl = new Vector3() ) ).copy( birdWorld ) ) : null;
			this.occupant.update( dt, bl );

		}

	}

	/** Place the office: the position is the floor on the outer wall plane below the birdhouse mullion. */
	setTransform( position, quaternion ) {

		this.group.position.copy( position );
		this.group.quaternion.copy( quaternion );
		this.group.updateMatrixWorld( true );
		this._centre.set( - P / 2, 1.3, - 3.2 ).applyMatrix4( this.group.matrixWorld );
		this._wc = null;

	}

	/** the cut-out for the facade shader and the collision queries, in world coordinates */
	carve() {

		const c = this.carveLocal, m = this.group.matrixWorld;
		const centre = new Vector3( c.cx, c.cy, c.cz ).applyMatrix4( m );
		const axis = ( x, y, z ) => new Vector3( x, y, z ).transformDirection( m );
		return { centre, right: axis( 1, 0, 0 ), up: axis( 0, 1, 0 ), normal: axis( 0, 0, 1 ), hx: c.hx, hy: c.hy, hz: c.hz };

	}

	/** Closest hit of a ray with the office (world coordinates), same shape as World.raycast results; null when far or missed. */
	raycast( origin, dir, far ) {

		if ( origin.distanceTo( this._centre ) > far + 8 ) return null;
		const rc = this._rc;
		rc.set( origin, dir );
		rc.near = 0; rc.far = far;
		const hits = rc.intersectObjects( this.solids, false );
		const h = hits[ 0 ];
		if ( ! h ) return null;
		const normal = h.face.normal.clone().transformDirection( h.object.matrixWorld );
		if ( normal.dot( dir ) > 0 ) normal.negate();
		return { point: h.point.clone(), normal, distance: h.distance, layer: 'buildings', object: h.object, office: true };

	}

	/** true when a world point is inside the room (for the HUD) */
	contains( p ) {

		const l = this.group.worldToLocal( p.clone() );
		return l.x > XI0 && l.x < XI1 && l.z > ZB && l.z < ZF && l.y > 0 && l.y < H;

	}

	setNight( n ) {

		this.lampMat.emissiveIntensity = 0.55 + 1.1 * n;
		for ( const l of this.lamps ) l.intensity = 2.8 + 2.2 * n;

	}

	dispose() {

		const seen = new Set();
		this.group.traverse( o => {

			if ( o.geometry && ! seen.has( o.geometry ) ) { seen.add( o.geometry ); o.geometry.dispose(); }

		} );
		for ( const m of this.materials ) m.dispose();
		for ( const t of this.textures ) t.dispose();
		this.occupant?.dispose();

	}

}
