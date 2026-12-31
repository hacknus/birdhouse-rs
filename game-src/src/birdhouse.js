// The birdhouse: a real 3D object attached to the facade, with a modelled interior,
// an open entrance hole and analytic collision that lets the bird pass through it.
//
// Birdhouse-local frame: origin = centre of the back face at mid height,
// +X = right (seen from outside), +Y = up, +Z = out of the wall (entrance side).
import {
	Group, Mesh, InstancedMesh, BoxGeometry, CylinderGeometry, TorusGeometry, MeshStandardMaterial, Shape, Path, ExtrudeGeometry, CanvasTexture,
	ShapeGeometry, SphereGeometry,
	RepeatWrapping, SRGBColorSpace, LatheGeometry, Vector2, Vector3, Quaternion, Matrix4,
	PointLight, PlaneGeometry, DoubleSide, Color, Euler, MathUtils, Sprite, SpriteMaterial, AdditiveBlending,
} from 'three';
import { LocalFrame } from './geo.js';
import { featherTexture } from './feathers.js';
import { BIRD } from './birdmodel.js';
import { G6, boxU, boxAboveFloor, topFloorY } from './g6.js';

/** boards: `n` planks across one texture period, with seams, grain, knots and per-board tone */
function woodTexture( base = '#a9835a', seed = 1, { boards = 4, vertical = true, seams = true, lines = 46, knots = true, grain = 1 } = {} ) {

	const S = 512;
	const c = document.createElement( 'canvas' );
	c.width = c.height = S;
	const g = c.getContext( '2d' );
	let s = seed * 9301;
	const rnd = () => ( s = ( s * 9301 + 49297 ) % 233280 ) / 233280;
	const baseCol = new Color( base );
	const bw = S / boards;
	for ( let b = 0; b < boards; b ++ ) {

		const tone = 0.9 + rnd() * 0.2;
		g.fillStyle = `rgb(${Math.min( 255, baseCol.r * 255 * tone ) | 0},${Math.min( 255, baseCol.g * 255 * tone ) | 0},${Math.min( 255, baseCol.b * 255 * tone ) | 0})`;
		g.fillRect( vertical ? b * bw : 0, vertical ? 0 : b * bw, vertical ? bw : S, vertical ? S : bw );
		// grain: long wavy lines along the board
		for ( let i = 0; i < lines; i ++ ) {

			const o = ( b + rnd() ) * bw;
			g.strokeStyle = grain < 1 ? `rgba(${150 + rnd() * 40},${100 + rnd() * 30},${45},${( 0.05 + rnd() * 0.16 ) * grain})` : `rgba(${55 + rnd() * 40},${35 + rnd() * 25},${15},${0.06 + rnd() * 0.16})`;
			g.lineWidth = 0.4 + rnd() * 1.6;
			g.beginPath();
			const ph = rnd() * 6;
			for ( let q = 0; q <= S; q += 16 ) {

				// whole periods over the texture, so the grain tiles without a seam
				const w = Math.sin( q * Math.PI * 2 * 3 / S + ph ) * 2.2 + Math.sin( q * Math.PI * 2 * 8 / S + ph * 2 ) * 0.8;
				if ( vertical ) g.lineTo( o + w, q ); else g.lineTo( q, o + w );

			}
			g.stroke();

		}
		// a knot
		if ( knots && rnd() > 0.45 ) {

			const kx = vertical ? ( b + 0.3 + rnd() * 0.4 ) * bw : rnd() * S, ky = vertical ? rnd() * S : ( b + 0.3 + rnd() * 0.4 ) * bw;
			for ( let r = 9; r > 1; r -= 2 ) {

				g.strokeStyle = `rgba(70,42,20,${0.18 + ( 9 - r ) * 0.03})`;
				g.lineWidth = 1.2;
				g.beginPath();
				g.ellipse( kx, ky, r * ( vertical ? 0.7 : 1.4 ), r * ( vertical ? 1.4 : 0.7 ), 0, 0, Math.PI * 2 );
				g.stroke();

			}

		}
		// seam between boards
		g.fillStyle = 'rgba(30,18,8,0.55)';
		if ( seams ) {

			if ( vertical ) g.fillRect( b * bw - 1, 0, 2.5, S ); else g.fillRect( 0, b * bw - 1, S, 2.5 );

		}

	}
	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 8;
	return t;

}

function mossTexture() {

	const c = document.createElement( 'canvas' );
	c.width = c.height = 256;
	const g = c.getContext( '2d' );
	g.fillStyle = '#586a2b';
	g.fillRect( 0, 0, 256, 256 );
	for ( let i = 0; i < 2600; i ++ ) {

		const l = 24 + Math.random() * 34;
		g.fillStyle = `hsla(${62 + Math.random() * 50},${30 + Math.random() * 30}%,${l}%,0.6)`;
		g.fillRect( Math.random() * 256, Math.random() * 256, 1 + Math.random() * 4, 1 + Math.random() * 4 );

	}
	for ( let i = 0; i < 420; i ++ ) {

		g.strokeStyle = `rgba(${140 + Math.random() * 90},${115 + Math.random() * 70},${70 + Math.random() * 30},0.55)`;
		g.lineWidth = 0.6 + Math.random() * 0.6;
		g.beginPath();
		const x = Math.random() * 256, y = Math.random() * 256;
		g.moveTo( x, y );
		g.quadraticCurveTo( x + ( Math.random() - 0.5 ) * 20, y + ( Math.random() - 0.5 ) * 20, x + ( Math.random() - 0.5 ) * 30, y + ( Math.random() - 0.5 ) * 30 );
		g.stroke();

	}
	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 4;
	return t;

}

/**
 * Print on the front panel of the owner's box (public/outside.jpg): the maker's round mark with a bird and the "VOGELWARTE.CH" line
 * near the bottom, and the dark slot of the latch. Positions are fractions of the panel measured on the photograph. w, h: panel in metres.
 */
function frontPrintTexture( w, h ) {

	const ppm = 2400, cw = Math.round( w * ppm ), ch = Math.round( h * ppm );
	const c = document.createElement( 'canvas' );
	c.width = cw; c.height = ch;
	const g = c.getContext( '2d' );
	g.clearRect( 0, 0, cw, ch );
	const X = u => u * cw, Y = v => ( 1 - v ) * ch; // u from the left edge, v from the bottom edge
	// latch slot, cut up from the bottom edge
	g.fillStyle = 'rgba(52,34,18,0.92)';
	g.fillRect( X( 0.58 ) - 0.0048 * ppm, Y( 0.124 ), 0.0096 * ppm, Y( 0 ) - Y( 0.124 ) );
	// round mark with a bird flying towards the viewer
	const r = 0.017 * ppm, cx = X( 0.23 ), cy = Y( 0.21 );
	g.fillStyle = '#38393c';
	g.beginPath(); g.arc( cx, cy, r, 0, Math.PI * 2 ); g.fill();
	g.fillStyle = '#e9e6de';
	g.beginPath();
	g.moveTo( cx, cy - r * 0.38 );
	g.bezierCurveTo( cx - r * 0.25, cy - r * 0.5, cx - r * 0.55, cy - r * 0.42, cx - r * 0.78, cy - r * 0.08 );
	g.bezierCurveTo( cx - r * 0.5, cy - r * 0.08, cx - r * 0.3, cy + r * 0.05, cx - r * 0.12, cy + r * 0.2 );
	g.lineTo( cx - r * 0.2, cy + r * 0.62 );
	g.lineTo( cx, cy + r * 0.45 );
	g.lineTo( cx + r * 0.2, cy + r * 0.62 );
	g.lineTo( cx + r * 0.12, cy + r * 0.2 );
	g.bezierCurveTo( cx + r * 0.3, cy + r * 0.05, cx + r * 0.5, cy - r * 0.08, cx + r * 0.78, cy - r * 0.08 );
	g.bezierCurveTo( cx + r * 0.55, cy - r * 0.42, cx + r * 0.25, cy - r * 0.5, cx, cy - r * 0.38 );
	g.fill();
	g.beginPath(); g.arc( cx, cy - r * 0.48, r * 0.13, 0, Math.PI * 2 ); g.fill(); // head
	// the line of text, condensed to the length it has on the box
	const txt = 'VOGELWARTE.CH', fs = 0.0105 * ppm;
	g.font = `600 ${fs}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
	const tw = g.measureText( txt ).width, want = X( 0.97 ) - X( 0.415 );
	g.save();
	g.translate( X( 0.415 ), Y( 0.21 ) + fs * 0.36 );
	g.scale( want / tw, 1 );
	g.fillStyle = '#2f3033';
	g.fillText( txt, 0, 0 );
	g.restore();
	const t = new CanvasTexture( c );
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 8;
	return t;

}

/** BoxGeometry whose UVs are in metres (times k), so the plank texture keeps the same board width on every face */
function metricBox( w, h, d, k ) {

	const g = new BoxGeometry( w, h, d );
	const uv = g.attributes.uv;
	const dims = [ [ d, h ], [ d, h ], [ w, d ], [ w, d ], [ w, h ], [ w, h ] ]; // +x -x +y -y +z -z
	for ( let f = 0; f < 6; f ++ ) for ( let i = 0; i < 4; i ++ ) {

		const q = f * 4 + i;
		uv.setXY( q, uv.getX( q ) * dims[ f ][ 0 ] * k, uv.getY( q ) * dims[ f ][ 1 ] * k );

	}
	return g;

}

// nest bowl: height of the walkable lining above the floor as a function of the distance from the nest centre
const NR = 1.12, NH = 0.92; // nest cup scale: wide and shallow enough that a sitting bird's folded wings clear the rim
const NEST_PROFILE = [ [ 0, 0.0135 ], [ 0.02, 0.0145 ], [ 0.04, 0.022 ], [ 0.052, 0.036 ], [ 0.060, 0.045 ], [ 0.0615, 0.0475 ], [ 0.0675, 0.0445 ], [ 0.0705, 0.034 ], [ 0.0715, 0 ] ]
	.map( p => [ p[ 0 ] * NR, p[ 1 ] * NH ] );
// [offset along the heading (+ = towards the neck), radius, height of the bird above its centre, follows the head] of the three discs that make up its footprint
const BODY_DISCS = BIRD.DISCS;
const HEAD_REACH = BIRD.HEAD_REACH, HEAD_LEAD = BIRD.HEAD_LEAD; // head disc centre: this far from the neck pivot along the head direction
function nestHeight( r ) {

	if ( r >= NEST_PROFILE[ NEST_PROFILE.length - 1 ][ 0 ] ) return 0;
	for ( let i = 1; i < NEST_PROFILE.length; i ++ ) {

		if ( r <= NEST_PROFILE[ i ][ 0 ] ) {

			const a = NEST_PROFILE[ i - 1 ], b = NEST_PROFILE[ i ];
			return a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * ( r - a[ 0 ] ) / ( b[ 0 ] - a[ 0 ] );

		}

	}
	return 0;

}

export class Birdhouse {

	constructor( config ) {

		this.config = config;
		const d = config.dimensions;
		this.W = d.widthM;
		this.H = d.heightM;
		this.D = d.depthM;
		this.t = d.wallThicknessM ?? 0.015;
		this.holeR = d.entranceDiameterM / 2;
		this.holeY = - this.H / 2 + ( d.entranceCenterFromBottomM ?? 0.23 );
		this.group = new Group();
		this.group.name = 'birdhouse';
		this.colliders = new Group(); // raycast-able copy of the shell for landing / camera probes
		this.matrixInv = new Matrix4();
		this._tmp = new Vector3();
		this._build();

	}

	_build() {

		const { W, H, D, t, holeR, holeY } = this;
		const K = 1 / 0.28; // metres -> texture periods
		const lean = 0.1; // the roof pitches down towards the entrance
		const rise = D * Math.tan( lean ); this.lean = lean; this.rise = rise; // how much higher the back wall is than the front
		// pale untreated spruce/pine boards, one board per panel, fine grain running down the panel (public/outside.jpg, birdie_anflug.jpg)
		const pine = ( base, seed, o = {} ) => woodTexture( base, seed, { boards: 1, seams: false, lines: 110, knots: false, grain: 0.55, ...o } );
		const woodTex = pine( '#e4d4b0', 3 );
		const wood = new MeshStandardMaterial( { map: woodTex, roughness: 0.82 } );
		const woodInner = new MeshStandardMaterial( { map: pine( '#eadcbc', 11 ), roughness: 0.92 } );
		const woodRoof = new MeshStandardMaterial( { map: pine( '#e0cda4', 7, { vertical: false } ), roughness: 0.85 } );
		const batten = new MeshStandardMaterial( { map: pine( '#d4b27e', 5, { grain: 0.9 } ), roughness: 0.9 } );
		const zinc = new MeshStandardMaterial( { color: 0xc9ccd0, roughness: 0.28, metalness: 0.9 } ); // screws, eye bolt
		const mossMap = mossTexture();
		const moss = new MeshStandardMaterial( { map: mossMap, roughness: 1, side: DoubleSide } );
		const printTex = frontPrintTexture( W - 2 * t, H - 0.006 );
		const print = new MeshStandardMaterial( { map: printTex, transparent: true, depthWrite: false, roughness: 0.8 } );
		this.materials = [ wood, woodInner, woodRoof, batten, zinc, moss, print ];
		this.textures = [ woodTex, woodInner.map, woodRoof.map, batten.map, mossMap, printTex ];
		const add = ( geo, mat, x, y, z, name, parent = this.group ) => {

			const m = new Mesh( geo, mat );
			m.position.set( x, y, z );
			m.castShadow = m.receiveShadow = true;
			m.name = name;
			parent.add( m );
			return m;

		};

		// ---- shell. Side walls are trapezoids reaching the front: full height at the front, higher at the back, so the lid has its slope
		const sideShape = new Shape();
		sideShape.moveTo( 0, - H / 2 );
		sideShape.lineTo( D, - H / 2 );
		sideShape.lineTo( D, H / 2 );
		sideShape.lineTo( 0, H / 2 + rise );
		sideShape.lineTo( 0, - H / 2 );
		for ( const side of [ - 1, 1 ] ) {

			const geo = new ExtrudeGeometry( sideShape, { depth: t, bevelEnabled: false } );
			const uv = geo.attributes.uv;
			for ( let i = 0; i < uv.count; i ++ ) uv.setXY( i, uv.getX( i ) * K, uv.getY( i ) * K );
			geo.rotateY( - Math.PI / 2 ); // (u, v, w) -> (x = -w, y = v, z = u)
			geo.translate( side < 0 ? - W / 2 + t : W / 2, 0, 0 );
			add( geo, side < 0 ? woodInner : wood, 0, 0, 0, side < 0 ? 'wallL' : 'wallR' );

		}
		add( metricBox( W - 2 * t, H + rise, t, K ), woodInner, 0, rise / 2, t / 2, 'back' );
		add( metricBox( W - 2 * t, t, D - 2 * t, K ), woodInner, 0, - H / 2 + t / 2, D / 2, 'floor' );

		// front panel set in between the side walls, 2 mm back, with a real circular opening and a gap under the lid for air
		const fw = W - 2 * t, fh = H - 0.006;
		const shape = new Shape();
		shape.moveTo( - fw / 2, - H / 2 );
		shape.lineTo( fw / 2, - H / 2 );
		shape.lineTo( fw / 2, - H / 2 + fh );
		shape.lineTo( - fw / 2, - H / 2 + fh );
		shape.lineTo( - fw / 2, - H / 2 );
		const hole = new Path();
		hole.absarc( 0, holeY, holeR, 0, Math.PI * 2, true );
		shape.holes.push( hole );
		const frontGeo = new ExtrudeGeometry( shape, { depth: t, bevelEnabled: false, curveSegments: 40 } );
		const fuv = frontGeo.attributes.uv;
		for ( let i = 0; i < fuv.count; i ++ ) fuv.setXY( i, fuv.getX( i ) * K, fuv.getY( i ) * K );
		add( frontGeo, wood, 0, 0, D - t - 0.002, 'front' );
		const printM = add( new PlaneGeometry( fw, fh ), print, 0, - H / 2 + fh / 2, D - 0.0016, 'print' );
		printM.castShadow = false;
		printM.raycast = () => {};
		// the latch: a screw eye standing in the slot near the bottom of the panel
		const eyeX = - fw / 2 + 0.58 * fw, eyeY = - H / 2 + 0.08 * fh;
		const shank = new CylinderGeometry( 0.0022, 0.0022, 0.012, 8 );
		shank.rotateX( Math.PI / 2 );
		add( shank, zinc, eyeX, eyeY, D + 0.002, 'eyeShank' );
		const eye = add( new TorusGeometry( 0.0062, 0.0016, 8, 20 ), zinc, eyeX, eyeY, D + 0.014, 'eye' );
		eye.rotation.y = Math.PI / 2;

		// lid: one thick board pivoting on the front top edge, 5 cm over the front, flush with the back
		const roof = new Group();
		roof.position.set( 0, H / 2, D );
		roof.rotation.x = lean;
		roof.name = 'roof';
		this.group.add( roof );
		this.roof = roof;
		const RT = 0.022, over = 0.05;
		const slab = new Mesh( metricBox( W + 0.03, RT, D + over, K ), woodRoof );
		slab.position.set( 0, RT / 2, ( over - D ) / 2 );
		slab.castShadow = slab.receiveShadow = true;
		roof.add( slab );

		// ---- screws in the side walls (as on the photographs) and two in the lid
		const screwGeo = new CylinderGeometry( 0.0034, 0.0034, 0.0014, 10 );
		screwGeo.rotateZ( Math.PI / 2 );
		const screws = [];
		for ( const sx of [ - 1, 1 ] ) for ( const [ y, z ] of [ [ H / 2 - 0.035, D - 0.03 ], [ H / 2 - 0.02, 0.035 ], [ 0, D * 0.5 ], [ - H / 2 + 0.03, D - 0.03 ], [ - H / 2 + 0.03, 0.035 ] ] ) screws.push( [ sx * ( W / 2 + 0.0006 ), y, z ] );
		const screwMesh = new InstancedMesh( screwGeo, zinc, screws.length );
		screws.forEach( ( p, i ) => screwMesh.setMatrixAt( i, new Matrix4().makeTranslation( p[ 0 ], p[ 1 ], p[ 2 ] ) ) );
		screwMesh.castShadow = true;
		this.group.add( screwMesh );
		const roofScrewGeo = new CylinderGeometry( 0.0034, 0.0034, 0.0014, 10 );
		for ( const sx of [ - 1, 1 ] ) add( roofScrewGeo, zinc, sx * ( W / 2 - 0.02 ), RT + 0.0007, - 0.045, 'roofScrew', roof );

		// ---- the mounting batten screwed to the back: it runs from above the lid down past the floor and holds the box in the window
		const bTop = H / 2 + rise + 0.1, bBot = - H / 2 - 0.5;
		add( metricBox( 0.044, bTop - bBot, 0.022, K ), batten, 0, ( bTop + bBot ) / 2, - 0.011, 'batten' );

		this._buildElectronics( { roof, RT, add, zinc } );

		// ---- inside: climbing grooves for the fledglings, cut into the back of the front panel
		const grooveMat = new MeshStandardMaterial( { color: 0x6d5030, roughness: 1 } );
		this.materials.push( grooveMat );
		const gGeo = new BoxGeometry( W - 2 * t - 0.03, 0.0022, 0.0016 );
		for ( let i = 0; i < 6; i ++ ) {

			const y = holeY - holeR - 0.014 - i * 0.017;
			if ( y < - H / 2 + t + 0.03 ) break;
			add( gGeo, grooveMat, 0, y, D - t - 0.0008, 'groove' );

		}

		this._buildNest( moss );

		// dim warm interior light so the inside stays readable
		this.light = new PointLight( 0xffddaa, 0.05, 0.6, 2 );
		this.light.position.set( 0, H * 0.18, D * 0.5 );
		this.group.add( this.light );

		// marker ring around the entrance (H toggles the large beacon in game.js)
		this.entranceLocal = new Vector3( 0, holeY, D );

	}

	/** a soft round spot for the LED glow sprites */
	_glowTexture() {

		const c = document.createElement( 'canvas' );
		c.width = c.height = 32;
		const g = c.getContext( '2d' );
		const r = g.createRadialGradient( 16, 16, 0, 16, 16, 16 );
		r.addColorStop( 0, 'rgba(255,255,255,1)' );
		r.addColorStop( 0.25, 'rgba(255,255,255,0.55)' );
		r.addColorStop( 1, 'rgba(255,255,255,0)' );
		g.fillStyle = r;
		g.fillRect( 0, 0, 32, 32 );
		const t = new CanvasTexture( c );
		t.colorSpace = SRGBColorSpace;
		return t;

	}

	_setLeds() {

		for ( const l of this.leds || [] ) {

			l.m.emissiveIntensity = l.on ? 2.2 : 0;
			l.glow.material.opacity = l.on ? 1 : 0;
			l.glow.visible = !! l.on;

		}

	}

	/**
	 * Blink the Pi's green activity LED: a short flash (60 ms) or a short burst of them every 0.3-1.4 s, like the stream writing its
	 * segments; the red power LED stays on.
	 */
	update( dt ) {

		if ( ! this.leds ) return;
		const act = this.leds[ 1 ];
		this._ledT += dt;
		if ( act.on ) {

			if ( this._ledT >= 0.06 ) {

				act.on = 0; this._ledT = 0;
				this._ledNext = this._ledLeft > 0 ? 0.08 : 0.3 + Math.random() * 1.1;

			}

		} else if ( this._ledT >= this._ledNext ) {

			act.on = 1; this._ledT = 0;
			this._ledLeft = this._ledLeft > 0 ? this._ledLeft - 1 : ( Math.random() < 0.35 ? 1 + Math.floor( Math.random() * 3 ) : 0 );

		}
		this._setLeds();

	}

	/**
	 * The electronics of the owner's box (public/electronics.jpg, final_2.jpg, inside.jpg, birdie_anflug.jpg): a clear IP enclosure with
	 * the Raspberry Pi on the back of the lid, and under the lid, looking down into the box, the camera module with its two IR lamps in an
	 * oval slot, the radar board, two sensor boards, the PIR sensor, a cardboard cable clip and the wires; a grey cable runs down the back.
	 * Sizes are estimates from the photographs. Everything under the lid stays within 7 mm of it (ceilingY() keeps the bird below that).
	 */
	_buildElectronics( { roof, RT, add, zinc } ) {

		const { W, H, D, t } = this;
		const mat = ( color, o = {} ) => {

			const m = new MeshStandardMaterial( { color, roughness: 0.6, ...o } );
			this.materials.push( m );
			return m;

		};
		const grey = mat( 0xd3d4d2, { roughness: 0.55 } ), clear = mat( 0xe8f0f4, { roughness: 0.08, transparent: true, opacity: 0.28, depthWrite: false } );
		const pcbGreen = mat( 0x2f7d45, { roughness: 0.5 } ), pcbBlack = mat( 0x18191b, { roughness: 0.45 } ), pcbBlue = mat( 0x1d4f9c, { roughness: 0.45 } );
		const white = mat( 0xf2f2ee, { roughness: 0.5 } ), orange = mat( 0xe9772a, { roughness: 0.55 } ), black = mat( 0x0d0e10, { roughness: 0.35 } );
		const lensM = mat( 0x223044, { roughness: 0.05, metalness: 0.3 } ), ledGlass = mat( 0xdfe3e6, { roughness: 0.1, transparent: true, opacity: 0.75 } );
		const card = mat( 0xc7a77a, { roughness: 0.95 } ), cable = mat( 0x8f9294, { roughness: 0.7 } );
		const wireCols = [ 0xd63c2f, 0x2f6fd6, 0x2f9f4a, 0xe6c22c, 0xf2f2f2, 0x8a5a2b ].map( c => mat( c, { roughness: 0.6 } ) );
		const box = ( w, h, d, m, x, y, z, parent = roof, name = '' ) => {

			const b = add( new BoxGeometry( w, h, d ), m, x, y, z, name, parent );
			b.castShadow = false;
			return b;

		};
		const wire = ( a, b, m, r = 0.0006, parent = roof ) => {

			const va = new Vector3( ...a ), vb = new Vector3( ...b ), mid = va.clone().add( vb ).multiplyScalar( 0.5 );
			const len = va.distanceTo( vb );
			const g = new CylinderGeometry( r, r, len, 5 );
			const w = add( g, m, mid.x, mid.y, mid.z, 'wire', parent );
			w.quaternion.setFromUnitVectors( new Vector3( 0, 1, 0 ), vb.clone().sub( va ).normalize() );
			w.castShadow = false;
			return w;

		};
		// roof-local z of a depth in the box frame (the lid pivots on the front top edge)
		const rz = zBox => zBox - D;

		// ---- on the lid, at the back: clear enclosure (grey base with keyhole flanges, transparent lid) with the Pi inside
		const ez = rz( 0.012 + 0.085 ), ey = RT;
		box( 0.07, 0.004, 0.21, grey, 0, ey + 0.002, ez, roof, 'flange' );
		box( 0.11, 0.02, 0.17, grey, 0, ey + 0.004 + 0.01, ez, roof, 'enclosureBase' );
		const lid = box( 0.11, 0.044, 0.17, clear, 0, ey + 0.024 + 0.022, ez, roof, 'enclosureLid' );
		lid.renderOrder = 3;
		box( 0.056, 0.0016, 0.085, pcbGreen, - 0.012, ey + 0.026, ez + 0.02, roof, 'pi' );
		box( 0.016, 0.014, 0.018, mat( 0xb9bcbf, { metalness: 0.6, roughness: 0.35 } ), - 0.03, ey + 0.033, ez + 0.058, roof ); // USB/Ethernet block
		// the Pi's status LEDs at the far end of the board: red power (steady), green activity (blinks: SD card / stream writes). The
		// chips are 2 mm; a small additive glow makes them readable from the chase camera, through the clear lid.
		this.leds = [];
		const glowTex = this._glowTexture();
		for ( const [ name, col, dx, gs ] of [ [ 'ledPwr', 0xff2a1a, - 0.001, 0.011 ], [ 'ledAct', 0x2aff4a, 0.011, 0.022 ] ] ) {

			const m = mat( 0x151515, { roughness: 0.3, emissive: col, emissiveIntensity: 0 } );
			box( 0.0022, 0.0012, 0.0014, m, dx, ey + 0.0274, ez - 0.019, roof, name );
			const glow = new Sprite( new SpriteMaterial( { map: glowTex, color: col, blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 } ) );
			this.materials.push( glow.material );
			glow.scale.setScalar( gs );
			glow.position.set( dx, ey + 0.0285, ez - 0.019 );
			glow.renderOrder = 4; // after the clear lid
			glow.name = name + 'Glow';
			glow.raycast = () => {}; // light only: never hit by the collision / camera rays through the box
			roof.add( glow );
			this.leds.push( { m, glow, on: name === 'ledPwr' ? 1 : 0, steady: name === 'ledPwr' } );

		}
		this._ledT = 0; this._ledNext = 0.4; this._ledLeft = 0;
		this._setLeds();
		const band = add( new CylinderGeometry( 0.021, 0.021, 0.016, 24, 1, true ), white, 0.022, ey + 0.045, ez - 0.035, 'ribbon', roof );
		band.rotation.z = Math.PI / 2;
		band.material = white;
		for ( let i = 0; i < 3; i ++ ) wire( [ - 0.03 + i * 0.006, ey + 0.028, ez - 0.02 ], [ 0.02 + i * 0.004, ey + 0.05, ez - 0.06 ], wireCols[ ( i + 3 ) % 6 ], 0.0008 );
		// the grey cable leaves the enclosure at the back and runs down beside the batten
		wire( [ 0.035, ey + 0.012, rz( 0.004 ) ], [ 0.035, ey + 0.012, rz( - 0.008 ) ], cable, 0.0032 );
		wire( [ 0.035, H / 2 + this.rise + 0.03, - 0.008 ], [ 0.035, - H / 2 - 0.35, - 0.008 ], cable, 0.0032, this.group );

		// ---- under the lid: the oval slot with the camera module and its two IR lamps, the camera looking straight down
		const sx = - 0.01, sz = rz( 0.07 );
		const slot = new Shape();
		slot.absarc( - 0.034, 0, 0.019, Math.PI / 2, Math.PI * 1.5, false );
		slot.absarc( 0.034, 0, 0.019, - Math.PI / 2, Math.PI / 2, false );
		const sg = new ShapeGeometry( slot, 16 );
		sg.rotateX( Math.PI / 2 ); // shape normal +z -> -y (facing down into the box)
		add( sg, mat( 0x101112, { roughness: 1 } ), sx, - 0.0004, sz, 'slot', roof );
		box( 0.09, 0.0016, 0.022, pcbBlack, sx, - 0.0012, sz, roof, 'camBoard' );
		box( 0.026, 0.005, 0.024, orange, sx, - 0.0036, sz, roof, 'camHolder' );
		const lens = add( new CylinderGeometry( 0.0055, 0.0055, 0.004, 16 ), black, sx, - 0.0076, sz, 'lens', roof );
		lens.castShadow = false;
		add( new CylinderGeometry( 0.0036, 0.0036, 0.0006, 16 ), lensM, sx, - 0.0098, sz, 'lensGlass', roof );
		for ( const dx of [ - 0.034, 0.034 ] ) {

			add( new CylinderGeometry( 0.0105, 0.0105, 0.0055, 18 ), black, sx + dx, - 0.003, sz, 'irLamp', roof );
			const dome = add( new SphereGeometry( 0.0088, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2 ), ledGlass, sx + dx, - 0.0057, sz, 'irDome', roof );
			dome.scale.y = 0.35;

		}
		// boards screwed to the lid: radar, humidity / temperature, air sensor; a cardboard clip holding the wires
		const by = - 0.0009;
		box( 0.034, 0.0016, 0.034, pcbBlack, 0.0, by, rz( 0.118 ), roof, 'radar' );
		box( 0.004, 0.0045, 0.03, white, 0.019, by - 0.002, rz( 0.118 ), roof );
		box( 0.009, 0.001, 0.009, mat( 0x3a4a3e ), 0.0, by - 0.0012, rz( 0.118 ), roof );
		box( 0.025, 0.0016, 0.025, pcbBlack, 0.046, by, rz( 0.168 ), roof, 'sht45' );
		for ( const dz of [ - 0.008, 0.008 ] ) box( 0.006, 0.004, 0.005, white, 0.056, by - 0.0024, rz( 0.168 ) + dz, roof );
		box( 0.026, 0.0016, 0.015, pcbBlue, - 0.042, by, rz( 0.142 ), roof, 'airSensor' );
		box( 0.007, 0.0025, 0.007, white, - 0.046, by - 0.0018, rz( 0.142 ), roof );
		box( 0.022, 0.001, 0.03, card, 0.03, - 0.0006, rz( 0.1 ), roof, 'clip' );
		for ( const dz of [ - 0.011, 0.011 ] ) add( new CylinderGeometry( 0.0028, 0.0028, 0.0012, 10 ), black, 0.03, - 0.0012, rz( 0.1 ) + dz, 'screw', roof );
		const wy = - 0.0018;
		for ( let i = 0; i < 6; i ++ ) {

			const o = ( i - 2.5 ) * 0.0016;
			wire( [ 0.018, wy, rz( 0.118 ) + o ], [ 0.03 + o, wy, rz( 0.1 ) ], wireCols[ i ] );
			wire( [ 0.03 + o, wy, rz( 0.1 ) ], [ sx + 0.012 + o, wy, sz + 0.012 ], wireCols[ i ] );

		}
		for ( let i = 0; i < 4; i ++ ) wire( [ 0.019, wy, rz( 0.13 ) + i * 0.0016 ], [ 0.044, wy, rz( 0.156 ) + i * 0.0016 ], wireCols[ ( i + 1 ) % 6 ] );
		for ( let i = 0; i < 4; i ++ ) wire( [ - 0.029, wy, rz( 0.142 ) + i * 0.0016 ], [ - 0.017, wy, rz( 0.118 ) + i * 0.0016 ], wireCols[ ( i + 2 ) % 6 ] );
		// PIR sensor on its blue board, near the front left corner under the lid (inside.jpg)
		box( 0.032, 0.0016, 0.024, pcbBlue, - W / 2 + t + 0.02, by, rz( D - t - 0.02 ), roof, 'pirBoard' );
		const pir = add( new SphereGeometry( 0.0115, 8, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2 ), white, - W / 2 + t + 0.02, - 0.0017, rz( D - t - 0.02 ), 'pir', roof );
		pir.scale.y = 0.55;
		pir.castShadow = false;
		void zinc;

	}

	/** nest cup: a bowl of moss with a rim of woven grass and a lining of feathers and hair; its profile drives surfaceY() */
	_buildNest( moss ) {

		const { H, D, t } = this;
		const floorTop = - H / 2 + t;
		const cx = 0, cz = D * 0.5;
		this.nestZ = cz;
		this.floorTop = floorTop;
		// bowl: closed profile (outside bottom -> rim -> inside lining), displaced a little so it is not a perfect lathe
		const prof = [
			[ 0.0001, 0.0006 ], [ 0.04 * NR, 0.0012 ], [ 0.058 * NR, 0.007 * NH ], [ 0.068 * NR, 0.02 * NH ], ...NEST_PROFILE.slice( 5, 8 ).reverse(),
			...NEST_PROFILE.slice( 0, 5 ).reverse().map( p => [ p[ 0 ] + 0.0001, p[ 1 ] ] ),
		].map( p => new Vector2( p[ 0 ], p[ 1 ] ) );
		const geo = new LatheGeometry( prof, 40 );
		const pos = geo.attributes.position;
		for ( let i = 0; i < pos.count; i ++ ) {

			const x = pos.getX( i ), y = pos.getY( i ), z = pos.getZ( i );
			const n = Math.sin( x * 310 + z * 170 ) * Math.sin( z * 260 - y * 90 + 1.3 );
			const k = 1 + n * 0.035;
			pos.setXYZ( i, x * k, y + n * 0.0012, z * k );

		}
		geo.computeVertexNormals();
		const uv = geo.attributes.uv;
		for ( let i = 0; i < uv.count; i ++ ) uv.setXY( i, uv.getX( i ) * 4, uv.getY( i ) * 2 );
		const bowl = new Mesh( geo, moss );
		bowl.position.set( cx, floorTop, cz );
		bowl.receiveShadow = true;
		bowl.name = 'nest';
		this.group.add( bowl );

		// woven rim: strands lying along the circle, a few tucked outwards
		const strandGeo = new CylinderGeometry( 0.0007, 0.0013, 0.034, 5, 1 );
		strandGeo.rotateZ( Math.PI / 2 ); // along x
		const mat = new MeshStandardMaterial( { color: 0xffffff, roughness: 1 } );
		this.materials.push( mat );
		const strandCols = [ 0xa8935c, 0x74823c, 0x8d7048, 0xbaa97a, 0x5e6b30, 0x967c52 ];
		const N = 260;
		const strands = new InstancedMesh( strandGeo, mat, N );
		const rnd = ( () => { let a = 5; return () => ( a = ( a * 16807 ) % 2147483647 ) / 2147483647; } )();
		const m = new Matrix4(), q = new Quaternion(), e = new Euler(), sc = new Vector3( 1, 1, 1 ), p = new Vector3(), col = new Color();
		for ( let i = 0; i < N; i ++ ) {

			const a = rnd() * Math.PI * 2;
			const band = rnd(); // 0 = outer wall of the bowl, 1 = rim top
			const r = ( 0.0705 - band * 0.009 - ( band > 0.8 ? 0.004 : 0 ) ) * NR + rnd() * 0.002 - 0.0009;
			const y = ( 0.022 + band * 0.025 ) * NH + ( rnd() - 0.5 ) * 0.004;
			// tangent direction, tilted a little
			e.set( ( rnd() - 0.5 ) * 0.9, - a + Math.PI / 2 + ( rnd() - 0.5 ) * 0.7, ( rnd() - 0.5 ) * 0.5, 'YXZ' );
			q.setFromEuler( e );
			p.set( cx + Math.cos( a ) * r, floorTop + y, cz + Math.sin( a ) * r );
			sc.set( 0.75 + rnd() * 0.5, 0.8 + rnd() * 0.8, 0.8 + rnd() * 0.8 );
			m.compose( p, q, sc );
			strands.setMatrixAt( i, m );
			strands.setColorAt( i, col.set( strandCols[ ( rnd() * strandCols.length ) | 0 ] ).multiplyScalar( 0.85 + rnd() * 0.3 ) );

		}
		strands.castShadow = strands.receiveShadow = true;
		strands.frustumCulled = false;
		strands.raycast = () => {}; // decoration: never a landing surface or a camera obstacle
		this.group.add( strands );

		// lining: feathers (white / cream / grey) lying in the cup, and a little hair
		this._featherTex = featherTexture( 'contour' );
		const cardMat = new MeshStandardMaterial( { color: 0xffffff, map: this._featherTex, alphaTest: 0.45, side: DoubleSide, roughness: 0.95 } );
		this.materials.push( cardMat );
		const cardGeo = new PlaneGeometry( 1, 1 ).translate( 0, 0.5, 0 );
		const NF = 64;
		const feathers = new InstancedMesh( cardGeo, cardMat, NF );
		const featherCols = [ 0xf4f1ea, 0xe9e4d6, 0xcfcac0, 0xb7b0a4, 0xf8f6f0 ];
		for ( let i = 0; i < NF; i ++ ) {

			const a = rnd() * Math.PI * 2, r = Math.sqrt( rnd() ) * 0.056;
			const y = nestHeight( r ) + 0.0012 + rnd() * 0.0016;
			// slope of the lining under the feather, so it lies on the surface
			const slope = Math.atan2( nestHeight( r + 0.004 ) - nestHeight( Math.max( 0, r - 0.004 ) ), 0.008 );
			// card local +Y = along the feather, +Z = its normal: lie flat (normal up) then follow the slope towards the rim
			e.set( - Math.PI / 2 + ( rnd() - 0.5 ) * 0.25, a + Math.PI / 2 + ( rnd() - 0.5 ) * 2.4, 0, 'YXZ' );
			q.setFromEuler( e );
			const tilt = new Quaternion().setFromAxisAngle( new Vector3( Math.cos( a ), 0, Math.sin( a ) ).cross( new Vector3( 0, 1, 0 ) ).normalize(), - slope );
			q.premultiply( tilt );
			p.set( cx + Math.cos( a ) * r, floorTop + y, cz + Math.sin( a ) * r );
			const len = 0.020 + rnd() * 0.010;
			sc.set( len * 0.32, len, 1 );
			m.compose( p, q, sc );
			feathers.setMatrixAt( i, m );
			feathers.setColorAt( i, col.set( featherCols[ ( rnd() * featherCols.length ) | 0 ] ) );

		}
		feathers.frustumCulled = false;
		feathers.receiveShadow = true;
		feathers.raycast = () => {};
		this.group.add( feathers );
		// the walkable height of the nest lining (feet rest on it)
		this.nestSurface = floorTop + nestHeight( 0 );
		this.stand = BIRD.STAND; // body centre above the surface when standing (the toes hang 49 mm under the model origin)
		this.nestY = this.nestSurface + this.stand;

	}

	/** height of the floor / nest lining under (x, z) in the box frame */
	surfaceY( x, z ) {

		const r = Math.hypot( x, z - this.nestZ );
		return this.floorTop + nestHeight( r );

	}

	/**
	 * Keeps the whole bird (torso, head, tail, folded wings) inside the box. `pos` is the body centre in the box frame and the
	 * bird looks along (fx, fz). The footprint is three discs - torso, head, tail - checked against the side walls, the back wall
	 * and the sloped ceiling. The front panel is handled by collide() so the bird can still leave through the hole.
	 * Returns true if anything was moved.
	 */
	clampBody( pos, vel, fx, fz, hx = fx, hz = fz, perched = 1 ) {

		const { W, D, t, holeY } = this;
		const minX = - W / 2 + t, maxX = W / 2 - t, minZ = t;
		let moved = false;
		// facing the hole and lined up with it: the bird squeezes through, so the front panel does not stop its discs
		const aligned = fz > 0.7 && Math.hypot( pos.x, pos.y - holeY ) < 0.02;
		for ( const [ off, R, up, head ] of BODY_DISCS ) {

			// the head turns on its neck: its disc follows the head direction (hx, hz), the rest follows the body (fx, fz)
			const lead = head ? off + HEAD_LEAD * ( 1 - perched ) : off;
			const ox = head ? fx * lead + hx * HEAD_REACH : fx * off, oz = head ? fz * lead + hz * HEAD_REACH : fz * off;
			const px = pos.x + ox, pz = pos.z + oz;
			if ( pz > D - t + 0.004 ) continue; // already in the opening: leaving
			const cx = MathUtils.clamp( px, minX + R, maxX - R ), cz = MathUtils.clamp( pz, minZ + R, aligned ? Infinity : D - t - R );
			if ( cx !== px ) { pos.x += cx - px; if ( vel.x * ( cx - px ) < 0 ) vel.x = 0; moved = true; }
			if ( cz !== pz ) { pos.z += cz - pz; if ( vel.z * ( cz - pz ) < 0 ) vel.z = 0; moved = true; }
			// sloped ceiling above this disc
			const ceil = this.ceilingY( pos.z + oz ) - up;
			if ( pos.y > ceil ) { pos.y = ceil; if ( vel.y > 0 ) vel.y = 0; moved = true; }

		}
		return moved;

	}

	/** underside of the lid at depth z (box frame) */
	ceilingY( z ) {

		return this.H / 2 + ( this.D - z ) * Math.tan( this.lean ) - 0.007; // 7 mm: the camera, lamps and boards under the lid

	}

	/** Place the birdhouse: world position + orientation (wall normal = +Z). */
	setTransform( position, quaternion ) {

		this.group.position.copy( position );
		this.group.quaternion.copy( quaternion );
		this.group.updateMatrixWorld( true );
		this.matrixInv.copy( this.group.matrixWorld ).invert();

	}

	get entranceWorld() {

		return this.entranceLocal.clone().applyMatrix4( this.group.matrixWorld );

	}

	/** World direction pointing out of the entrance. */
	get outwardWorld() {

		return new Vector3( 0, 0, 1 ).transformDirection( this.group.matrixWorld );

	}

	toLocal( p, target = new Vector3() ) {

		return target.copy( p ).applyMatrix4( this.matrixInv );

	}

	toWorld( p, target = new Vector3() ) {

		return target.copy( p ).applyMatrix4( this.group.matrixWorld );

	}

	isInside( localPos ) {

		const { W, H, D, t } = this;
		return Math.abs( localPos.x ) < W / 2 - t && localPos.y > - H / 2 + t && localPos.y < this.ceilingY( localPos.z ) && localPos.z > t && localPos.z < D - t;

	}

	/**
	 * Sphere (radius r) vs birdhouse shell, resolved in the birdhouse frame.
	 * plate: true = the front panel is solid (a sphere buried in it leaves through the nearer face), 'inside' = same but
	 * always back into the box, false = ignore the panel. Mutates posLocal and velLocal; returns { hit, inside }.
	 */
	collide( posLocal, velLocal, r, plate = true ) {

		const { W, H, D, t, holeR, holeY } = this;
		let hit = false;
		const push = ( nx, ny, nz, pen ) => {

			posLocal.x += nx * pen;
			posLocal.y += ny * pen;
			posLocal.z += nz * pen;
			const vn = velLocal.x * nx + velLocal.y * ny + velLocal.z * nz;
			if ( vn < 0 ) velLocal.addScaledVector( new Vector3( nx, ny, nz ), - vn );
			hit = true;

		};
		const boxes = [
			// [minX, maxX, minY, maxY, minZ, maxZ]
			[ - W / 2, W / 2, - H / 2, - H / 2 + t, 0, D ], // floor
			[ - W / 2, - W / 2 + t, - H / 2, H / 2, 0, D ], // left
			[ W / 2 - t, W / 2, - H / 2, H / 2, 0, D ], // right
			[ - W / 2, W / 2, - H / 2, H / 2 + this.rise, - 0.02, t ], // back
		];
		for ( const b of boxes ) {

			const cx = Math.min( Math.max( posLocal.x, b[ 0 ] ), b[ 1 ] );
			const cy = Math.min( Math.max( posLocal.y, b[ 2 ] ), b[ 3 ] );
			const cz = Math.min( Math.max( posLocal.z, b[ 4 ] ), b[ 5 ] );
			let dx = posLocal.x - cx, dy = posLocal.y - cy, dz = posLocal.z - cz;
			const dist = Math.hypot( dx, dy, dz );
			if ( dist < r ) {

				if ( dist > 1e-6 ) {

					push( dx / dist, dy / dist, dz / dist, r - dist );

				} else {

					// centre inside the box: push out along the axis of least penetration
					const opts = [
						[ - 1, 0, 0, posLocal.x - b[ 0 ] ], [ 1, 0, 0, b[ 1 ] - posLocal.x ],
						[ 0, - 1, 0, posLocal.y - b[ 2 ] ], [ 0, 1, 0, b[ 3 ] - posLocal.y ],
						[ 0, 0, - 1, posLocal.z - b[ 4 ] ], [ 0, 0, 1, b[ 5 ] - posLocal.z ],
					].sort( ( a, c ) => a[ 3 ] - c[ 3 ] )[ 0 ];
					push( opts[ 0 ], opts[ 1 ], opts[ 2 ], opts[ 3 ] + r );

				}

			}

		}

		// lid: an oriented slab hinged on the front top edge (box test in the lid's own frame)
		{

			const th = this.lean, c = Math.cos( th ), sn = Math.sin( th );
			const ry = posLocal.y - H / 2, rz = posLocal.z - D;
			const ly = ry * c + rz * sn, lz = - ry * sn + rz * c; // box frame -> lid frame
			const cx = Math.min( Math.max( posLocal.x, - W / 2 - 0.02 ), W / 2 + 0.02 );
			const cy = Math.min( Math.max( ly, 0 ), 0.017 );
			const cz = Math.min( Math.max( lz, - D ), 0.03 );
			const dx = posLocal.x - cx, dy = ly - cy, dz = lz - cz;
			const dist = Math.hypot( dx, dy, dz );
			if ( dist < r ) {

				let nx = dx, ny = dy, nz = dz, pen = r - dist;
				if ( dist > 1e-6 ) { nx /= dist; ny /= dist; nz /= dist; } else { nx = 0; ny = 1; nz = 0; pen = r + 0.017 - ly; }
				// lid frame -> box frame
				push( nx, ny * c - nz * sn, ny * sn + nz * c, pen );

			}

		}

		// front panel (solid minus the entrance cylinder)
		const z0 = D - t, z1 = D;
		if ( plate && Math.abs( posLocal.x ) < W / 2 + r && Math.abs( posLocal.y ) < H / 2 + r && posLocal.z > z0 - r && posLocal.z < z1 + r ) {

			const hx = posLocal.x, hy = posLocal.y - holeY;
			const rad = Math.hypot( hx, hy );
			const dz = posLocal.z < z0 ? z0 - posLocal.z : posLocal.z > z1 ? posLocal.z - z1 : 0;
			if ( rad < holeR ) {

				// in front of / inside the opening: only the rim can touch the sphere.
				// Nearest rim point sits on the hole circle at the plate face (or inside the bore).
				const dzSigned = posLocal.z < z0 ? posLocal.z - z0 : posLocal.z > z1 ? posLocal.z - z1 : 0;
				const radial = rad - holeR; // negative: from the rim towards the axis
				const rimDist = Math.hypot( radial, dzSigned );
				if ( rimDist < r ) {

					const ux = rad > 1e-6 ? hx / rad : 1, uy = rad > 1e-6 ? hy / rad : 0;
					const vx = radial * ux, vy = radial * uy;
					const l = rimDist || 1;
					push( vx / l, vy / l, dzSigned / l, r - rimDist );

				}

			} else if ( dz < r ) {

				const inPlate = Math.abs( posLocal.x ) < W / 2 && Math.abs( posLocal.y ) < H / 2;
				if ( inPlate ) {

					if ( posLocal.z >= z0 && posLocal.z <= z1 ) {

						// centre is inside the plate: eject through the nearer face
						const out = plate === 'inside' ? false : posLocal.z - z0 > z1 - posLocal.z; // a probe that belongs to the inside is always returned there
						push( 0, 0, out ? 1 : - 1, ( out ? z1 - posLocal.z : posLocal.z - z0 ) + r );

					} else {

						push( 0, 0, posLocal.z > z1 ? 1 : - 1, r - dz );

					}

				}

			}

		}

		return { hit, inside: this.isInside( posLocal ) };

	}

	/**
	 * Gentle guidance towards the entrance axis when the bird is lined up with it.
	 * Returns how strongly the funnel acted (0..1) - used to keep the entrance
	 * forgiving without teleporting the player.
	 */
	funnel( posLocal, velLocal, dt ) {

		const { D, holeY } = this;
		const dz = posLocal.z - D; // >0 in front of the plate
		const inward = velLocal.z < - 0.15;
		const outward = velLocal.z > 0.15;
		if ( ! inward && ! outward ) return 0;
		if ( inward && ( dz < - 0.04 || dz > 0.45 ) ) return 0;
		if ( outward && ( dz < - 0.22 || dz > 0.06 ) ) return 0;
		const ox = posLocal.x, oy = posLocal.y - holeY;
		const off = Math.hypot( ox, oy );
		const dist = Math.abs( dz );
		const reach = 0.04 + Math.min( dist, 0.4 ) * 0.45; // wider capture further from the plate
		if ( off > reach || off < 1e-4 ) return 0;
		// shrink the lateral offset smoothly while the bird is travelling through the opening line
		const k = Math.min( 1, ( 8 + 28 * ( 1 - Math.min( dist, 0.45 ) / 0.45 ) ) * dt );
		const nudge = off * k * 0.9;
		posLocal.x -= ox / off * nudge;
		posLocal.y -= oy / off * nudge;
		velLocal.x *= ( 1 - k * 0.6 );
		velLocal.y *= ( 1 - k * 0.6 );
		return 1 - off / reach;

	}

	dispose() {

		const seen = new Set();
		this.group.traverse( o => {

			if ( o.geometry && ! seen.has( o.geometry ) ) {

				seen.add( o.geometry );
				o.geometry.dispose();

			}
			if ( o.isInstancedMesh ) o.dispose();

		} );
		for ( const m of this.materials ) {

			m.map?.dispose();
			m.dispose();

		}
		for ( const tx of this.textures ) tx.dispose();
		this._featherTex?.dispose();

	}

}

/**
 * The office of Gesellschaftsstrasse 6 for a ray hit on its long NE wall: floor under the mullion the box hangs on, on the wall plane,
 * and the wall orientation. null for every other wall.
 */
function officeAt( hit ) {

	const w = hit.wall;
	if ( ! w || w.kind !== G6.KIND || w.length < 30 ) return null;
	const up = new Vector3( 0, 1, 0 );
	const normal = hit.normal.clone().setY( 0 ).normalize();
	const right = new Vector3().crossVectors( up, normal ).normalize();
	// u runs from the right end of the wall towards the left, so moving right means smaller u
	const position = hit.point.clone().addScaledVector( right, w.u - boxU() );
	position.y = topFloorY( w );
	const quaternion = new Quaternion().setFromRotationMatrix( new Matrix4().makeBasis( right, up, normal ) );
	return { position, quaternion };

}

/**
 * Compute the placement transform from config (+ optional editor override) and the
 * loaded world. Returns { position: Vector3, quaternion: Quaternion, snapped: bool, info }.
 */
export function resolvePlacement( config, world, frame, override ) {

	const out = { snapped: false, info: '' };
	const saved = override || config.placementOverride;
	if ( saved && ( saved.geodetic || saved.position ) && saved.quaternion ) {

		// geodetic position is preferred: it stays valid if the local origin is ever moved
		out.position = saved.geodetic
			? frame.geodeticToLocal( saved.geodetic.lat, saved.geodetic.lon, saved.geodetic.hEllipsoid )
			: new Vector3().fromArray( saved.position );
		out.quaternion = new Quaternion().fromArray( saved.quaternion );
		// the office belongs to the building, not to the box: find it from the wall in front of the saved box
		const sn = new Vector3( 0, 0, 1 ).applyQuaternion( out.quaternion );
		const sh = world.raycast( out.position.clone().addScaledVector( sn, 1.5 ), sn.clone().negate(), 4, [ 'buildings' ] );
		if ( sh ) out.office = officeAt( sh );
		out.info = override ? 'placement: saved editor transform (browser)' : 'placement: placementOverride from birdhouse_config.json';
		return out;

	}

	const m = config.mounting;
	const nominal = frame.geodeticToLocal( config.location.lat, config.location.lon, frame.h );
	nominal.y = world.groundY + ( m.heightAboveTerrainM ?? 10 );
	let normal = LocalFrame.directionOfAzimuth( m.entranceAzimuthDeg ?? 0 );
	let pos = nominal.clone();

	if ( m.snapToFacade !== false ) {

		// The configured point (a map pin) may lie anywhere on or inside the building. Walk a
		// ray start outwards along the facade direction until a ray cast back towards the
		// building hits a roughly facade-facing wall; that is the exterior wall in front of the pin.
		for ( const dist of [ 2, 4, 7, 10, 14, 20 ] ) {

			const start = nominal.clone().addScaledVector( normal, dist );
			const hit = world.raycast( start, normal.clone().negate(), dist + 25, [ 'buildings' ] );
			if ( ! hit ) continue;
			const hn = hit.normal.clone();
			if ( Math.abs( hn.y ) > 0.5 ) continue; // roof / floor, not a wall
			hn.y = 0;
			hn.normalize();
			if ( hn.dot( normal ) < 0.6 ) continue; // wall facing the wrong way
			normal = hn;
			pos = hit.point.clone();
			pos.y = nominal.y;
			const office = officeAt( hit );
			if ( office ) {

				// the facade of Gesellschaftsstrasse 6 is known down to the pane: hang the box on the mullion between the 11th and 12th
				// pane from the right, as described by the owner, at the height where it hangs in the photographs
				out.office = office;
				pos = office.position.clone().addScaledVector( new Vector3( 0, 1, 0 ), boxAboveFloor() );
				// the box is screwed to a 22 mm batten that stands on the window frame (public/final.jpg): its back is 12 mm in front of
				// the facade plane, the batten reaches back to the mullion
				pos.addScaledVector( normal, 0.012 );
				out.topFloorY = pos.y;

			} else if ( m.topFloor && hit.wall ) {

				// centre of the window row of the top storey (window geometry: see facade.js)
				const wl = hit.wall;
				const wh = wl.storeyHeight * ( 0.5 + 0.1 * wl.h2 );
				pos.y = wl.baseY + ( wl.storeys - 1 ) * wl.storeyHeight + wl.storeyHeight * 0.27 + wh / 2;
				out.topFloorY = pos.y;

			}
			if ( hit.wall ) out.facade = hit.wall;
			out.snapped = true;
			out.info = `snapped to facade (normal azimuth ${LocalFrame.azimuthOf( normal ).toFixed( 1 )}°, pin was ${( dist - hit.distance ).toFixed( 1 )} m behind the wall)`;
			if ( hit.wall ) out.info += `; wall has ${hit.wall.bays} window bays, the pin is ${hit.wall.fromStart.toFixed( 2 )} bays from the right edge seen from outside (${hit.wall.storeys} storeys)`;
			break;

		}
		if ( ! out.snapped ) out.info = 'no facade geometry found at the configured location - using nominal position';

	}

	// wall frame: out = normal, up = +Y, right = up x out
	const up = new Vector3( 0, 1, 0 );
	const right = new Vector3().crossVectors( up, normal ).normalize();
	const o = m.localOffsetM || { x: 0, y: 0, z: 0 };
	pos.addScaledVector( right, o.x || 0 ).addScaledVector( up, o.y || 0 ).addScaledVector( normal, ( o.z || 0 ) + ( m.wallOffsetM || 0 ) );
	const basis = new Matrix4().makeBasis( right, up, normal );
	const q = new Quaternion().setFromRotationMatrix( basis );
	if ( out.office ) out.info += `; office behind the window found (${G6.OFFICE_PANES} panes, the box on the mullion ${boxU().toFixed( 2 )} m from the right end)`;
	const r = m.rotationDeg || {};
	const extra = new Quaternion().setFromEuler( new Euler( ( r.pitch || 0 ) * Math.PI / 180, ( r.yaw || 0 ) * Math.PI / 180, ( r.roll || 0 ) * Math.PI / 180, 'YXZ' ) );
	q.multiply( extra );
	out.position = pos;
	out.quaternion = q;
	return out;

}
