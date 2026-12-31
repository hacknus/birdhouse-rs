// The great tit. Armature and clips: "Great tit" by Animundo (animundo.app), CC BY 4.0. The mesh is our own, built in Blender on that
// armature by tools/bird/make_bird.py (smooth body and head with a painted plumage texture, feather cards for wings and tail, bill, eyes,
// legs) and merged into the original file by tools/bird/merge_bird.mjs; see assets/game/LICENSES.md.
// It is embedded in the bundle (src/models/great_tit.glb) and posed procedurally from the keyed poses of the artist's own clips:
//   idle  = upright perch (wings folded), fly = horizontal flight (legs tucked), eat = head dipped.
// The wing feathers carry a morph target "folded" that lays them along the flank; it follows the wing spread.
// Everything the game controls (flap rate and amplitude, wing spread, head look direction, peck, hop, stance, roll) is mapped to bones,
// so the same pose interface as before drives it. The model is real size: 13 cm bill to tail perched, 25 cm wingspan.
import { Group, Quaternion, Vector3, MathUtils, MeshStandardMaterial, AnimationMixer, DoubleSide } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import glb from './models/great_tit.glb';

/** Metres, measured on the perched pose. The rig origin is the body centre; forward is -Z. */
export const BIRD = {
	STAND: 0.05, // body centre above the surface when standing (the toes hang 49 mm under it)
	HEAD_PROBE: 0.05, // the bill, ahead of the body centre (43 mm perched, 65 mm in the horizontal flight pose, where the head only moves forward; the probe also has a radius)
	TAIL_PROBE: - 0.085, // the tail, 8.5 cm behind it (tip at 8.7 cm)
	TOES: [ 0.013, 0.005, - 0.003 ], // where the feet reach along the heading
	TOE_SIDE: 0.012,
	TAIL_UNDER: [ 0.03, 0.06, 0.09 ], // distances behind the body centre where the underside of the tail has to clear the floor
	TAIL_CLEAR: 0.03, // body centre above the floor for that
	HEAD_REACH: 0.013, // head disc centre: this far from the neck pivot along the head direction (the bill tip is 27 mm from the pivot)
	HEAD_LEAD: 0.022, // the neck pivot sits this much further forward in the horizontal (flying) pose than in the perched one (14 mm ahead of the body centre)
	// [offset along the heading, radius, height above the body centre, follows the head] of the discs that make up the footprint
	DISCS: [ [ 0.008, 0.04, 0.036, false ], [ 0.014, 0.02, 0.06, true ], [ - 0.052, 0.022, 0.0, false ], [ - 0.082, 0.03, 0.0, false ] ],
};
const BODY_Y = { stand: 0.049, fly: 0.028 }; // height of the body centre in the model for the two poses
const X = new Vector3( 1, 0, 0 ), Y = new Vector3( 0, 1, 0 );
const _q = new Quaternion(), _q2 = new Quaternion(), _qb = new Quaternion(), _qh = new Quaternion(), _v = new Vector3();
const clamp = MathUtils.clamp;
const PECK_BEND = 0.8, PECK_DIP = 2.0, PECK_LIFT = 0.0151; // a peck: how far the trunk bends over the feet, how far the head dips, and the lift that keeps the toes on the ground

export class ModelBirdRig {

	constructor() {

		this.root = new Group(); // placed / oriented by the controller
		this.root.name = 'great-tit';
		this.pivot = new Group(); // roll lives here so root stays gameplay-clean
		this.root.add( this.pivot );
		this.holder = new Group(); // the model faces +Z, the game faces -Z
		this.holder.rotation.y = Math.PI;
		this.pivot.add( this.holder );
		// plumage of the body and head in vertex colours; wings and tail are feather cards with an alpha cut-out (alpha to coverage
		// smooths their outline where the renderer has MSAA); glossy eyes
		this.material = new MeshStandardMaterial( { vertexColors: true, roughness: 0.86, metalness: 0 } );
		this.featherMaterial = new MeshStandardMaterial( { roughness: 0.72, metalness: 0, side: DoubleSide, alphaTest: 0.5, alphaToCoverage: true } );
		this.featherMaterial.onBeforeCompile = sh => { // the undersides of wing and tail are paler

			sh.fragmentShader = sh.fragmentShader.replace( '#include <map_fragment>', '#include <map_fragment>\n\tif ( ! gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.6, 0.62, 0.64 ), 0.35 );' );

		};
		this.eyeMaterial = new MeshStandardMaterial( { color: 0x050404, roughness: 0.1, metalness: 0 } );
		this.materials = [ this.material, this.featherMaterial, this.eyeMaterial ];
		this.ready = false;
		this.phase = 0;
		this._s = { spread: 0, flap: 0, tail: 0, legs: 1 };
		this._head = new Vector3();
		this._eye = new Vector3( 0, 0.01, 0.01 );
		this.bones = {};
		new GLTFLoader().parse( glb.buffer.slice( glb.byteOffset, glb.byteOffset + glb.byteLength ), '', g => this._init( g ), e => console.error( '[birdgame] bird model failed', e ) );

	}

	_init( gltf ) {

		const model = gltf.scene;
		this.holder.add( model );
		let mesh = null, eyes = null;
		this.meshes = [];
		this._fold = []; // [ mesh, morph index ] of the wing feathers: 1 = folded along the flank, 0 = spread
		model.traverse( o => {

			if ( o.isBone ) this.bones[ o.name ] = o;
			if ( o.isSkinnedMesh ) {

				// one skinned mesh per material of the file, all on the same skeleton
				const name = o.material.name || '';
				if ( /feather/.test( name ) ) {

					if ( ! this.featherMaterial.map ) { this.featherMaterial.map = o.material.map; o.material.map = null; }

				}
				else if ( ! /eye/.test( name ) && o.material.map && ! this.material.map ) {

					// the plumage of body and head as a texture (the original model had vertex colours)
					this.material.map = o.material.map; o.material.map = null;
					this.material.vertexColors = false;

				}
				o.material.map?.dispose();
				o.material.dispose();
				o.material = /feather/.test( name ) ? this.featherMaterial : /eye/.test( name ) ? this.eyeMaterial : this.material;
				if ( o.material === this.eyeMaterial ) eyes = o;
				else if ( o.material === this.material ) mesh = mesh || o;
				o.frustumCulled = false; // the bind-pose bounds do not follow the animated wings
				o.castShadow = true;
				this.meshes.push( o );
				if ( o.morphTargetDictionary?.folded !== undefined ) this._fold.push( [ o, o.morphTargetDictionary.folded ] );

			}

		} );
		this.mesh = mesh || this.meshes[ 0 ];
		const names = [ 'root', 'body', 'head', 'tail', 'leg_l', 'leg_r', 'wing_l', 'wing_r' ];
		const snap = () => { const o = {}; for ( const n of names ) o[ n ] = { q: this.bones[ n ].quaternion.clone(), p: this.bones[ n ].position.clone(), s: this.bones[ n ].scale.clone() }; return o; };
		this.rest = snap(); // node default: the spread-wing flight pose of the wings, the perched pose of everything else
		const mixer = new AnimationMixer( model );
		const pose = ( clip, t ) => {

			mixer.stopAllAction();
			const a = mixer.clipAction( gltf.animations.find( c => c.name === clip ) );
			a.reset().play();
			a.time = t;
			a.paused = true;
			mixer.update( 0 );
			return snap();

		};
		this.idle = pose( 'idle', 0 );
		this.fly = pose( 'fly', 0 );
		const eat = pose( 'eat', 0.3 );
		this.eatHead = this.idle.head.q.clone().invert().multiply( eat.head.q ); // the head dip, in the head's own frame
		// the flap is a swing about one axis per wing: read it off a quarter of the clip
		const quarter = pose( 'fly', gltf.animations.find( c => c.name === 'fly' ).duration / 4 );
		this.flap = {};
		for ( const w of [ 'wing_l', 'wing_r' ] ) {

			const rel = this.rest[ w ].q.clone().invert().multiply( quarter[ w ].q );
			const s = Math.sqrt( 1 - rel.w * rel.w ) || 1;
			this.flap[ w ] = { axis: new Vector3( rel.x, rel.y, rel.z ).divideScalar( s ).multiplyScalar( rel.w < 0 ? - 1 : 1 ), amp: 2 * Math.acos( Math.min( 1, Math.abs( rel.w ) ) ) };

		}
		mixer.stopAllAction();
		mixer.uncacheRoot( model );
		// the eyes: between the two eyeballs (or, without them, the head's centre a little forward and up), in the head bone's frame
		const src = eyes || this.mesh;
		const idx = src.skeleton.bones.indexOf( this.bones.head );
		const pos = src.geometry.attributes.position, si = src.geometry.attributes.skinIndex, sw = src.geometry.attributes.skinWeight;
		const c = new Vector3(), v = new Vector3();
		let n = 0;
		for ( let i = 0; i < pos.count; i ++ ) {

			let w = 0;
			for ( let k = 0; k < 4; k ++ ) if ( si.getComponent( i, k ) === idx ) w = sw.getComponent( i, k );
			if ( w < 0.5 ) continue;
			c.add( v.fromBufferAttribute( pos, i ).applyMatrix4( src.bindMatrix ) );
			n ++;

		}
		c.divideScalar( Math.max( 1, n ) ).add( eyes ? _v.set( 0, 0.001, 0 ) : _v.set( 0, 0.004, 0.012 ) ); // bind pose: upright, facing +Z
		this._eye.copy( c ).applyMatrix4( src.skeleton.boneInverses[ idx ] );
		this.ready = true;
		this.update( 0, { flapHz: 0, flapAmp: 0, spread: 0, tailFan: 0, legsDown: 1, stance: 1, headYaw: 0, headPitch: 0, peck: 0, hop: 0, roll: 0, dive: 0 } );

	}

	update( dt, pose ) {

		if ( ! this.ready ) return;
		const k = 1 - Math.exp( - dt * 14 );
		const s = this._s;
		s.spread += ( pose.spread - s.spread ) * k;
		s.flap += ( pose.flapAmp - s.flap ) * k;
		s.tail += ( pose.tailFan - s.tail ) * k;
		s.legs += ( pose.legsDown - s.legs ) * k;
		this.phase += dt * pose.flapHz * Math.PI * 2;
		const sinP = Math.sin( this.phase );
		const B = this.bones, I = this.idle, Fl = this.fly;
		const F = 1 - clamp( pose.stance || 0, 0, 1 ); // 0 perched, 1 in flight
		const hop = pose.hop || 0, peck = pose.peck || 0;

		// the trunk: perched <-> horizontal
		for ( const n of [ 'root', 'body' ] ) {

			B[ n ].position.lerpVectors( I[ n ].p, Fl[ n ].p, F );
			B[ n ].quaternion.slerpQuaternions( I[ n ].q, Fl[ n ].q, F );

		}
		const bend = hop * 0.22 + peck * PECK_BEND;
		B.body.quaternion.multiply( _q.setFromAxisAngle( X, bend ) ); // leaning into the hop, bending down to the ground

		// head: look direction relative to the body (yaw about the body's vertical, pitch about its lateral axis), plus the peck dip
		B.head.quaternion.slerpQuaternions( I.head.q, Fl.head.q, F );
		B.head.quaternion.multiply( _q.identity().slerp( this.eatHead, peck * PECK_DIP ) );
		// look direction: yaw about the rig's vertical, pitch about its lateral axis - not about the (tilted) body bone's own axes, so the
		// beak swings where the collision model expects it: head = Qb^-1 * (yaw * pitch) * Qb * head
		B.body.updateWorldMatrix( true, false );
		this.holder.updateWorldMatrix( true, false );
		B.body.getWorldQuaternion( _qb ).premultiply( this.holder.getWorldQuaternion( _qh ).invert() ); // the body bone in the model frame
		_q.setFromAxisAngle( X, - ( pose.headPitch || 0 ) );
		_q2.setFromAxisAngle( Y, pose.headYaw || 0 );
		_q2.multiply( _q ).premultiply( _qb.clone().invert() ).multiply( _qb );
		B.head.quaternion.premultiply( _q2 );

		// tail: follows the trunk; fans up when braking, flicks in a hop
		B.tail.quaternion.slerpQuaternions( I.tail.q, Fl.tail.q, F );
		B.tail.scale.lerpVectors( I.tail.s, Fl.tail.s, clamp( F * 0.6 + s.tail, 0, 1 ) ); // the tail spreads in flight and when braking
		B.tail.quaternion.multiply( _q.setFromAxisAngle( X, - s.tail * 0.5 + hop * 0.3 + peck * 0.25 ) );

		// legs: hanging when perched, tucked back in flight (and for the hole), extended in a hop
		const tuck = clamp( 1 - s.legs + hop * 0.35, 0, 1 );
		for ( const n of [ 'leg_l', 'leg_r' ] ) {

			B[ n ].quaternion.slerpQuaternions( I[ n ].q, Fl[ n ].q, tuck );
			B[ n ].quaternion.premultiply( _q.setFromAxisAngle( X, - bend * ( 1 - tuck ) ) ); // the feet stay planted while the body bends over them

		}

		// wings: folded against the flank <-> spread, flapping about their own axis
		const amp = ( s.flap * 0.9 + 0.05 ) * this.flap.wing_l.amp;
		const theta = amp * sinP * clamp( s.spread * 1.6, 0, 1 ) + ( pose.dive || 0 ) * 0.5;
		const sp = clamp( s.spread, 0, 1 ) ** 2; // the first part of the spread barely lifts the wings off the flank (the small flutter in the box)
		for ( const w of [ 'wing_l', 'wing_r' ] ) {

			_q.copy( this.rest[ w ].q ).multiply( _q2.setFromAxisAngle( this.flap[ w ].axis, theta ) ); // spread, mid-stroke
			B[ w ].quaternion.slerpQuaternions( I[ w ].q, _q, sp );
			B[ w ].scale.lerpVectors( I[ w ].s, this.rest[ w ].s, sp ); // the folded wing is also drawn shorter and narrower

		}
		const fold = 1 - clamp( sp * 1.6, 0, 1 ); // the feathers slide from the folded wing into the spread one
		for ( const [ m, i ] of this._fold ) m.morphTargetInfluences[ i ] = fold;

		// attitude and height: the body centre stays on the rig origin in both poses
		this.pivot.rotation.z = - ( pose.roll || 0 );
		const bob = pose.flapHz > 0 ? Math.sin( this.phase * 2 ) * 0.0015 * s.flap : 0;
		this.holder.position.y = - MathUtils.lerp( BODY_Y.stand, BODY_Y.fly, F ) + bob + hop * 0.012 + peck * PECK_LIFT;

	}

	/** the eyes, in world space */
	headWorld( target = this._head ) {

		if ( ! this.ready ) return target.setFromMatrixPosition( this.root.matrixWorld );
		this.bones.head.updateWorldMatrix( true, false );
		return target.copy( this._eye ).applyMatrix4( this.bones.head.matrixWorld );

	}

	setVisible( v ) {

		this.root.visible = v;

	}

	dispose() {

		this.root.traverse( o => { if ( o.geometry ) o.geometry.dispose(); } );
		this.mesh?.skeleton?.dispose();
		this.featherMaterial.map?.dispose();
		this.material.map?.dispose();
		for ( const m of this.materials ) m.dispose();

	}

}
