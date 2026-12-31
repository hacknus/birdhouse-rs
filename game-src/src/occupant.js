// The man in the office behind the birdhouse: a stylised, jointed figure (curly dark hair, short full beard, a plaid shirt) sitting at
// the desk beside the window pane that can be opened, watching a cartoon on his monitor. When the bird sings at the window three times
// (office.hearSong) he stands up, walks to the window, pulls the sash open, steps back and waves at the bird from then on.
//
// Joints are plain groups (no skinning): pelvis -> spine -> neck -> head, shoulder -> elbow -> hand, hip -> knee -> ankle. Limbs hang
// along local -Y; the figure faces local +Z (its left is +X). The hands use a two-bone IK (typing, the window handle), everything else
// is posed directly. Coordinates are those of the office frame (office.js), y = 0 on the floor.
import {
	Group, Mesh, CapsuleGeometry, SphereGeometry, IcosahedronGeometry, BoxGeometry, CylinderGeometry, LatheGeometry, MeshStandardMaterial,
	CanvasTexture, RepeatWrapping, SRGBColorSpace, Vector2, Vector3, Quaternion, MathUtils,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const clamp = MathUtils.clamp;
const smooth = t => t * t * ( 3 - 2 * t );
const DOWN = new Vector3( 0, - 1, 0 );
const L_UP = 0.29, L_FORE = 0.25, L_GRIP = 0.07; // upper arm, forearm, wrist -> palm
const L_THIGH = 0.45, L_SHIN = 0.44, ANKLE = 0.08;
const HIP_Y = L_THIGH + L_SHIN + ANKLE; // hip joints above the floor when standing straight

// poses: pelvis height, spine lean (+ forward), hip / knee flexion (hip - = thigh forward, knee + = shin back), shoulders [x, z], elbows
const SIT = { y: 0.56, lean: 0.12, hipL: - 1.52, hipR: - 1.52, kneeL: 1.42, kneeR: 1.42, shL: [ - 0.45, 0.12 ], shR: [ - 0.45, - 0.12 ], elL: - 1.0, elR: - 1.0, elzR: 0 };
const STAND = { y: HIP_Y - 0.005, lean: 0.02, hipL: 0, hipR: 0, kneeL: 0.04, kneeR: 0.04, shL: [ 0.04, 0.1 ], shR: [ 0.04, - 0.1 ], elL: - 0.18, elR: - 0.18, elzR: 0 };

function lerpPose( a, b, t ) {

	const o = {};
	for ( const k of Object.keys( a ) ) o[ k ] = Array.isArray( a[ k ] ) ? a[ k ].map( ( v, i ) => v + ( b[ k ][ i ] - v ) * t ) : a[ k ] + ( b[ k ] - a[ k ] ) * t;
	return o;

}

function walkPose( base, phase, amt ) {

	const s = Math.sin( phase ), c = Math.cos( phase );
	const p = lerpPose( base, base, 0 );
	p.hipL += - 0.36 * s * amt;
	p.hipR += 0.36 * s * amt;
	p.kneeL += 0.6 * Math.max( 0, c ) * amt;
	p.kneeR += 0.6 * Math.max( 0, - c ) * amt;
	p.shL[ 0 ] += 0.28 * s * amt;
	p.shR[ 0 ] += - 0.28 * s * amt;
	p.y -= 0.025 * Math.abs( s ) * amt;
	return p;

}

/** navy plaid with red / pink and purple bands and thin white lines (the shirt in the photograph) */
function plaidTexture() {

	const N = 128;
	const c = document.createElement( 'canvas' );
	c.width = c.height = N;
	const g = c.getContext( '2d' );
	g.fillStyle = '#26365c';
	g.fillRect( 0, 0, N, N );
	const bands = [ [ 6, 22, 'rgba(178,64,92,0.62)' ], [ 40, 8, 'rgba(112,78,150,0.55)' ], [ 70, 26, 'rgba(178,64,92,0.62)' ], [ 104, 6, 'rgba(36,52,96,0.6)' ] ];
	for ( const [ o, w, col ] of bands ) {

		g.fillStyle = col;
		g.fillRect( o, 0, w, N );
		g.fillRect( 0, o, N, w );

	}
	g.fillStyle = 'rgba(235,235,245,0.55)';
	for ( const o of [ 31, 96 ] ) {

		g.fillRect( o, 0, 2, N );
		g.fillRect( 0, o, N, 2 );

	}
	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 4;
	return t;

}

export class Occupant {

	/**
	 * seat {x, z, yaw}: where he sits (facing yaw); keyboard / screen: office-frame points; handleSpot / waveSpot {x, z, yaw}: where he
	 * stands to open the window and to wave; office: for the sash (setSash, handlePos, hinge).
	 */
	constructor( { seat, keyboard, screen, handleSpot, waveSpot, office } ) {

		this.seat = seat;
		this.keyboard = keyboard;
		this.screen = screen;
		this.handleSpot = handleSpot;
		this.waveSpot = waveSpot;
		this.office = office;
		this.root = new Group();
		this.root.name = 'occupant';
		this.colliders = [];
		this.materials = [];
		this._build();
		this.act = 'work';
		this.t = 0;
		this.time = Math.random() * 10;
		this.heardT = 0;
		this.onOpen = null;
		this._v = new Vector3();
		this._v2 = new Vector3();
		this._q = new Quaternion();
		this._q2 = new Quaternion();
		this.head.rotation.order = 'YXZ';
		this._place( seat.x, seat.z, seat.yaw );
		this._pose( SIT );

	}

	_mat( color, o = {} ) {

		const m = new MeshStandardMaterial( { color, roughness: 0.8, ...o } );
		this.materials.push( m );
		return m;

	}

	_mesh( geo, mat, parent, x = 0, y = 0, z = 0 ) {

		const m = new Mesh( geo, mat );
		m.position.set( x, y, z );
		m.castShadow = true;
		m.receiveShadow = true;
		parent.add( m );
		return m;

	}

	/** an invisible box that the bird collides with, carried by a joint */
	_collider( parent, w, h, d, x, y, z ) {

		const m = new Mesh( new BoxGeometry( w, h, d ), this._hidden || ( this._hidden = this._mat( 0xffffff ) ) );
		m.position.set( x, y, z );
		m.visible = false; // not drawn; rays still hit it (Raycaster ignores visibility)
		m.name = 'occupant';
		parent.add( m );
		this.colliders.push( m );

	}

	_build() {

		const skin = this._mat( 0xd4a68a, { roughness: 0.7 } ), hair = this._mat( 0x17110e, { roughness: 0.9 } ), beard = this._mat( 0x241a14, { roughness: 0.95 } );
		const plaid = plaidTexture();
		this.textures = [ plaid ];
		const shirt = this._mat( 0xffffff, { map: plaid, roughness: 0.9 } ), jeans = this._mat( 0x2c3a52, { roughness: 0.9 } );
		const shoe = this._mat( 0x3b2f29, { roughness: 0.7 } ), sole = this._mat( 0xe9e6df, { roughness: 0.8 } );
		const white = this._mat( 0xf4f1ea, { roughness: 0.4 } ), iris = this._mat( 0x2a1a12, { roughness: 0.3 } ), lip = this._mat( 0xa0645a, { roughness: 0.6 } );

		// pelvis (at the hip joints) and the trouser seat
		const pelvis = this.pelvis = new Group();
		this.root.add( pelvis );
		const hips = this._mesh( new SphereGeometry( 0.165, 18, 12 ), jeans, pelvis, 0, 0.03, 0 );
		hips.scale.set( 1, 0.62, 0.68 );
		const belt = this._mesh( new CylinderGeometry( 0.158, 0.162, 0.04, 20 ), this._mat( 0x2a2420, { roughness: 0.5 } ), pelvis, 0, 0.1, 0 );
		belt.scale.z = 0.68;

		// spine and chest (a lathe: waist -> chest -> shoulders), the shirt plaid wrapped round it
		const spine = this.spine = new Group();
		spine.position.y = 0.11;
		pelvis.add( spine );
		const prof = [ [ 0.001, - 0.02 ], [ 0.152, - 0.02 ], [ 0.158, 0.06 ], [ 0.175, 0.2 ], [ 0.182, 0.29 ], [ 0.165, 0.34 ], [ 0.11, 0.375 ], [ 0.055, 0.39 ], [ 0.001, 0.392 ] ].map( ( [ r, y ] ) => new Vector2( r, y ) );
		const torsoG = new LatheGeometry( prof, 22 );
		const uv = torsoG.attributes.uv;
		for ( let i = 0; i < uv.count; i ++ ) uv.setXY( i, uv.getX( i ) * 4, uv.getY( i ) * 2.2 );
		const torso = this._mesh( torsoG, shirt, spine );
		torso.scale.z = 0.66;
		// shirt buttons placket and collar
		this._mesh( new BoxGeometry( 0.018, 0.3, 0.006 ), this._mat( 0x23314f ), spine, 0, 0.2, 0.121 );
		const collar = this._mesh( new CylinderGeometry( 0.062, 0.07, 0.04, 16, 1, true ), shirt, spine, 0, 0.395, 0.004 );
		collar.scale.z = 0.9;
		this._collider( spine, 0.38, 0.42, 0.26, 0, 0.19, 0 );

		// neck and head
		const neck = this.neck = new Group();
		neck.position.y = 0.37;
		spine.add( neck );
		this._mesh( new CylinderGeometry( 0.047, 0.052, 0.12, 14 ), skin, neck, 0, 0.05, 0.005 );
		const head = this.head = new Group();
		head.position.set( 0, 0.115, 0.01 );
		neck.add( head );
		const skull = this._mesh( new SphereGeometry( 0.096, 24, 18 ), skin, head, 0, 0.0, 0 );
		skull.scale.set( 0.9, 1.1, 1.0 );
		this._collider( head, 0.22, 0.3, 0.24, 0, 0.02, 0 );
		// ears, nose, eyes, thick eyebrows
		for ( const sx of [ - 1, 1 ] ) {

			const ear = this._mesh( new SphereGeometry( 0.024, 10, 8 ), skin, head, sx * 0.086, - 0.004, - 0.004 );
			ear.scale.set( 0.45, 1, 0.75 );
			const eye = this._mesh( new SphereGeometry( 0.0115, 10, 8 ), white, head, sx * 0.032, 0.014, 0.083 );
			eye.scale.set( 1.15, 0.75, 0.6 );
			this._mesh( new SphereGeometry( 0.0068, 8, 6 ), iris, head, sx * 0.032, 0.014, 0.0905 );
			const brow = this._mesh( new BoxGeometry( 0.038, 0.009, 0.012 ), hair, head, sx * 0.033, 0.035, 0.087 );
			brow.rotation.z = sx * - 0.12;

		}
		const nose = this._mesh( new SphereGeometry( 0.016, 12, 10 ), skin, head, 0, - 0.008, 0.096 );
		nose.scale.set( 0.85, 1.35, 1.05 );
		// short full beard: the lower part of a shell round jaw and chin, a moustache, the lips in between
		const bg = new SphereGeometry( 0.1, 24, 14, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48 );
		const bd = this._mesh( bg, beard, head, 0, 0.0, 0.006 );
		bd.scale.set( 0.92, 1.18, 1.0 );
		const must = this._mesh( new SphereGeometry( 0.03, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5 ), beard, head, 0, - 0.035, 0.088 );
		must.scale.set( 1.25, 0.45, 0.5 );
		must.rotation.x = Math.PI;
		const mouth = this._mesh( new SphereGeometry( 0.016, 12, 8 ), lip, head, 0, - 0.049, 0.094 );
		mouth.scale.set( 1.3, 0.38, 0.4 );
		// voluminous curly hair: many small lumpy balls over the top, sides and back, a few curls over the forehead
		const curls = [];
		let s = 7;
		const rnd = () => {

			s = ( s * 16807 ) % 2147483647;
			return s / 2147483647;

		};
		for ( let i = 0; i < 150; i ++ ) {

			const u = rnd(), v = rnd();
			const th = Math.acos( 1 - 2 * u ), ph = v * Math.PI * 2;
			const dx = Math.sin( th ) * Math.cos( ph ), dy = Math.cos( th ), dz = Math.sin( th ) * Math.sin( ph );
			if ( dy < - 0.2 ) continue; // not under the ears
			if ( dz > 0.35 && dy < 0.5 ) continue; // keep the face free
			if ( dy < 0.15 && dz > - 0.2 && Math.abs( dx ) > 0.55 && dz > 0.05 ) continue; // in front of the ears
			const r = 0.024 + rnd() * 0.016;
			const R = 0.098 + ( dy > 0.3 ? 0.012 : 0 ) + rnd() * 0.008;
			const g = new IcosahedronGeometry( r, 1 );
			g.translate( dx * R * 0.98, dy * R * 1.08 + 0.022, dz * R * 1.02 - 0.006 );
			curls.push( g );

		}
		for ( let i = 0; i < 7; i ++ ) {

			const g = new IcosahedronGeometry( 0.02 + rnd() * 0.008, 1 );
			g.translate( - 0.06 + i * 0.02, 0.078 - Math.abs( i - 3 ) * 0.004, 0.076 - Math.abs( i - 3 ) * 0.006 );
			curls.push( g );

		}
		this._mesh( mergeGeometries( curls ), hair, head );
		for ( const g of curls ) g.dispose();

		// arms: shoulder -> elbow -> hand; sleeves in the plaid
		const arm = ( side ) => {

			const sh = new Group();
			sh.position.set( side * 0.19, 0.335, - 0.005 );
			spine.add( sh );
			this._mesh( new SphereGeometry( 0.058, 14, 10 ), shirt, sh, 0, - 0.01, 0 );
			this._mesh( new CapsuleGeometry( 0.05, L_UP - 0.06, 4, 12 ), shirt, sh, 0, - L_UP / 2, 0 );
			const el = new Group();
			el.position.y = - L_UP;
			sh.add( el );
			this._mesh( new CapsuleGeometry( 0.042, L_FORE - 0.06, 4, 12 ), shirt, el, 0, - L_FORE / 2 + 0.01, 0 );
			const hand = new Group();
			hand.position.y = - L_FORE;
			el.add( hand );
			const palm = this._mesh( new BoxGeometry( 0.075, 0.1, 0.03 ), skin, hand, 0, - 0.05, 0 );
			palm.geometry.translate( 0, 0, 0 );
			const fingers = this._mesh( new CapsuleGeometry( 0.016, 0.05, 3, 8 ), skin, hand, 0, - 0.115, 0.002 );
			fingers.scale.set( 2.2, 1, 0.9 );
			this._mesh( new CapsuleGeometry( 0.012, 0.035, 3, 6 ), skin, hand, - side * 0.042, - 0.06, 0.012 ).rotation.z = side * 0.5; // thumb
			this._collider( sh, 0.11, L_UP, 0.11, 0, - L_UP / 2, 0 );
			return { sh, el, hand, side };

		};
		this.armL = arm( 1 );
		this.armR = arm( - 1 );

		// legs: hip -> knee -> ankle; jeans and brown shoes with pale soles
		const leg = ( side ) => {

			const hip = new Group();
			hip.position.set( side * 0.09, 0, 0 );
			pelvis.add( hip );
			this._mesh( new CapsuleGeometry( 0.074, L_THIGH - 0.08, 4, 12 ), jeans, hip, 0, - L_THIGH / 2, 0 );
			const knee = new Group();
			knee.position.y = - L_THIGH;
			hip.add( knee );
			this._mesh( new CapsuleGeometry( 0.058, L_SHIN - 0.06, 4, 12 ), jeans, knee, 0, - L_SHIN / 2, - 0.005 );
			const ankle = new Group();
			ankle.position.y = - L_SHIN;
			knee.add( ankle );
			const foot = this._mesh( new BoxGeometry( 0.1, 0.07, 0.27 ), shoe, ankle, 0, - ANKLE + 0.045, 0.06 );
			foot.geometry.translate( 0, 0, 0 );
			this._mesh( new BoxGeometry( 0.105, 0.022, 0.28 ), sole, ankle, 0, - ANKLE + 0.011, 0.06 );
			this._collider( hip, 0.15, L_THIGH, 0.15, 0, - L_THIGH / 2, 0 );
			this._collider( knee, 0.12, L_SHIN, 0.12, 0, - L_SHIN / 2, 0 );
			return { hip, knee, ankle };

		};
		this.legL = leg( 1 );
		this.legR = leg( - 1 );

	}

	_place( x, z, yaw ) {

		this.root.position.set( x, 0, z );
		this.root.rotation.y = yaw;

	}

	_pose( p ) {

		this.pelvis.position.y = p.y;
		this.spine.rotation.x = p.lean;
		for ( const [ L, h, k ] of [ [ this.legL, p.hipL, p.kneeL ], [ this.legR, p.hipR, p.kneeR ] ] ) {

			L.hip.rotation.set( h, 0, 0 );
			L.knee.rotation.set( k, 0, 0 );
			L.ankle.rotation.set( - ( h + k ), 0, 0 );

		}
		this.armL.sh.rotation.set( p.shL[ 0 ], 0, p.shL[ 1 ] );
		this.armR.sh.rotation.set( p.shR[ 0 ], 0, p.shR[ 1 ] );
		this.armL.el.rotation.set( p.elL, 0, 0 );
		this.armR.el.rotation.set( p.elR, 0, p.elzR || 0 );
		this.armL.hand.rotation.set( 0, 0, 0 );
		this.armR.hand.rotation.set( 0, 0, 0 );

	}

	/** two-bone IK: put the palm of `arm` at `target` (office frame), blended over the current pose by w */
	_reach( arm, target, w ) {

		if ( w <= 0 ) return;
		this.root.updateMatrixWorld( true );
		const parentGroup = this.root.parent;
		const t = this._v.copy( target );
		if ( parentGroup ) parentGroup.localToWorld( t );
		this.spine.worldToLocal( t ); // spine frame
		const d = t.sub( arm.sh.position ); // shoulder -> target
		const L2 = L_FORE + L_GRIP;
		const len = clamp( d.length(), Math.abs( L_UP - L2 ) + 0.02, L_UP + L2 - 0.005 );
		const dn = d.normalize();
		const a = Math.acos( clamp( ( L_UP * L_UP + len * len - L2 * L2 ) / ( 2 * L_UP * len ), - 1, 1 ) );
		// elbows point down, out and a little back
		const pole = this._v2.set( arm.side * 0.45, - 1, - 0.35 );
		pole.addScaledVector( dn, - pole.dot( dn ) ).normalize();
		const u = dn.clone().multiplyScalar( Math.cos( a ) ).addScaledVector( pole, Math.sin( a ) );
		const f = dn.clone().multiplyScalar( len ).addScaledVector( u, - L_UP ).normalize();
		const qS = this._q.setFromUnitVectors( DOWN, u );
		const fl = f.applyQuaternion( this._q2.copy( qS ).invert() );
		const qE = new Quaternion().setFromUnitVectors( DOWN, fl );
		arm.sh.quaternion.slerp( qS, w );
		arm.el.quaternion.slerp( qE, w );

	}

	/** the bird sang at the window: look up for a moment */
	hear() {

		this.heardT = 2.2;

	}

	/** start the walk to the window; cb() when it is open */
	goOpen( cb ) {

		if ( this.act !== 'work' ) return;
		this.onOpen = cb;
		this.act = 'stand';
		this.t = 0;

	}

	skipTo( act ) {

		if ( act === 'wave' ) {

			this.act = 'wave';
			this.t = 0;
			this._place( this.waveSpot.x, this.waveSpot.z, this.waveSpot.yaw );

		}

	}

	_headLook( dir, yaw, k ) {

		// dir: office-frame direction from the head; yaw: body yaw
		let rel = Math.atan2( dir.x, dir.z ) - yaw;
		rel = ( ( rel + Math.PI ) % ( 2 * Math.PI ) + 2 * Math.PI ) % ( 2 * Math.PI ) - Math.PI;
		const pitch = - Math.atan2( dir.y, Math.hypot( dir.x, dir.z ) );
		this.head.rotation.y += ( clamp( rel, - 1.1, 1.1 ) - this.head.rotation.y ) * k;
		this.head.rotation.x += ( clamp( pitch, - 0.6, 0.5 ) - this.head.rotation.x ) * k;

	}

	/** dt in s; bird: the bird in the office frame (or null) */
	update( dt, bird ) {

		this.time += dt;
		this.t += dt;
		this.heardT = Math.max( 0, this.heardT - dt );
		const k = Math.min( 1, dt * 5 );
		const st = this.seat, hs = this.handleSpot, ws = this.waveSpot, off = this.office;
		const stood = { x: st.x + 0.1, z: st.z + 0.36 }; // just in front of the chair, towards the window
		const headPos = ( this._hp || ( this._hp = new Vector3() ) ).set( this.root.position.x, 1.66, this.root.position.z );
		let look = null; // office-frame direction to look at

		switch ( this.act ) {

			case 'work': {

				this._place( st.x, st.z, st.yaw );
				this._pose( SIT );
				// typing: the hands on the keyboard, a little patter; now and then a glance at the window when the bird sings
				const kb = this.keyboard, side = new Vector3( 0, 0, 1 ); // keyboard runs along z
				for ( const arm of [ this.armL, this.armR ] ) {

					const ph = this.time * 9 + ( arm.side > 0 ? 0 : 1.7 );
					const tap = Math.max( 0, Math.sin( ph ) ) * 0.012 * ( Math.sin( this.time * 0.7 ) > - 0.3 ? 1 : 0 );
					// his left (+X local) is -Z here (he faces +X): left hand at -z
					const tg = new Vector3( kb.x - 0.02, kb.y + 0.015 + tap, kb.z + side.z * ( - arm.side ) * 0.13 );
					this._reach( arm, tg, 1 );

				}
				if ( this.heardT > 0 ) look = new Vector3( 0, 0.3, 1 ); // towards the window
				else look = new Vector3().copy( this.screen ).sub( headPos.set( st.x + 0.08, 1.2, st.z ) );
				this._headLook( look, st.yaw, k );
				return;

			}
			case 'stand': {

				const T = 1.4, e = smooth( clamp( this.t / T, 0, 1 ) );
				this._place( st.x + ( stood.x - st.x ) * e, st.z + ( stood.z - st.z ) * e, st.yaw * ( 1 - e ) + hs.yaw * e );
				this._pose( lerpPose( SIT, STAND, e ) );
				if ( e < 0.5 ) {

					const kb = this.keyboard;
					for ( const arm of [ this.armL, this.armR ] ) this._reach( arm, new Vector3( kb.x - 0.02, kb.y + 0.02, kb.z - arm.side * 0.13 ), 1 - e * 2 );

				}
				look = new Vector3( 0, 0.2, 1 );
				this._headLook( look, this.root.rotation.y, k );
				if ( this.t >= T ) { this.act = 'walk'; this.t = 0; }
				return;

			}
			case 'walk': {

				const dist = Math.hypot( hs.x - stood.x, hs.z - stood.z ), T = dist / 0.75, e = clamp( this.t / T, 0, 1 );
				this._place( stood.x + ( hs.x - stood.x ) * e, stood.z + ( hs.z - stood.z ) * e, hs.yaw );
				this._pose( walkPose( STAND, e * dist / 1.2 * Math.PI * 2, Math.sin( e * Math.PI ) ** 0.5 ) );
				this._headLook( new Vector3( 0, 0.4, 1 ), hs.yaw, k );
				if ( this.t >= T ) { this.act = 'reach'; this.t = 0; }
				return;

			}
			case 'reach': {

				const T = 0.8, e = smooth( clamp( this.t / T, 0, 1 ) );
				this._place( hs.x, hs.z, hs.yaw );
				const p = lerpPose( STAND, STAND, 0 );
				p.lean = 0.02 + 0.12 * e;
				this._pose( p );
				const h = off.handlePos( new Vector3() );
				this._reach( this.armL, h, e );
				this._headLook( h.clone().sub( headPos ), hs.yaw, k );
				if ( this.t >= T ) { this.act = 'pull'; this.t = 0; }
				return;

			}
			case 'pull': {

				// pull the leaf towards him while stepping back out of its way
				const T = 2.2, e = smooth( clamp( this.t / T, 0, 1 ) );
				off.setSash( 0.63 * e );
				const z = hs.z + ( ws.z - hs.z ) * e, x = hs.x + ( ws.x - hs.x ) * e;
				this._place( x, z, hs.yaw );
				const p = walkPose( STAND, - e * Math.abs( ws.z - hs.z ) / 1.2 * Math.PI * 2, 0.5 * Math.sin( e * Math.PI ) );
				p.lean = 0.14 - 0.1 * e;
				this._pose( p );
				const h = off.handlePos( new Vector3() );
				this._reach( this.armL, h, 1 );
				this._headLook( h.clone().sub( headPos ), hs.yaw, k );
				if ( this.t >= T ) { this.act = 'swing'; this.t = 0; }
				return;

			}
			case 'swing': {

				// let go: the leaf swings on until it is open
				const T = 0.9, e = clamp( this.t / T, 0, 1 );
				off.setSash( 0.63 + 0.37 * ( 1 - ( 1 - e ) ** 3 ) );
				this._place( ws.x, ws.z, ws.yaw );
				const p = lerpPose( STAND, STAND, 0 );
				p.lean = 0.04;
				this._pose( p );
				this._reach( this.armL, off.handlePos( new Vector3() ), 1 - smooth( clamp( e * 1.6, 0, 1 ) ) );
				this._headLook( new Vector3( 0, 0.1, 1 ), ws.yaw, k );
				if ( this.t >= T ) {

					this.act = 'wave';
					this.t = 0;
					off.setSash( 1 );
					this.onOpen?.();
					this.onOpen = null;

				}
				return;

			}
			case 'wave': {

				// from now on: waving out of the open window (3 s), a short rest, again; he follows the bird with his eyes
				this._place( ws.x, ws.z, ws.yaw );
				const cyc = this.t % 4.8, waving = cyc < 3.2;
				const up = waving ? smooth( clamp( cyc / 0.4, 0, 1 ) ) * smooth( clamp( ( 3.2 - cyc ) / 0.4, 0, 1 ) ) : 0;
				const p = lerpPose( STAND, STAND, 0 );
				p.y -= 0.004 * Math.sin( this.time * 1.3 );
				p.lean = 0.02 + 0.015 * Math.sin( this.time * 0.9 );
				// right arm up and out, forearm upright, swinging from side to side
				p.shR = [ - 0.6 * up + STAND.shR[ 0 ] * ( 1 - up ), STAND.shR[ 1 ] + ( - 1.95 - STAND.shR[ 1 ] ) * up ]; // up, out and towards the window
				p.elR = STAND.elR * ( 1 - up );
				p.elzR = ( - 1.15 + 0.42 * Math.sin( this.time * 2 * Math.PI * 2.1 ) ) * up;
				this._pose( p );
				this.armR.hand.rotation.set( 0, 0, 0.25 * Math.sin( this.time * 2 * Math.PI * 2.1 - 0.6 ) * up );
				if ( bird && Math.hypot( bird.x - ws.x, bird.z - ws.z ) < 25 ) look = bird.clone().sub( headPos );
				else look = new Vector3( 0.15 * Math.sin( this.time * 0.4 ), 0.15, 1 );
				this._headLook( look, ws.yaw, k );
				return;

			}

		}

	}

	dispose() {

		this.root.traverse( o => o.geometry?.dispose() );
		for ( const m of this.materials ) m.dispose();
		for ( const t of this.textures ) t.dispose();

	}

}
