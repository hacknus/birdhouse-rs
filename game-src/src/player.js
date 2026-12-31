// Player controller: flight model, landing / perching, hopping, birdhouse entry, food.
//
// Flight comes in bursts, as a tit flies: holding Space flaps the wings for at most a second, then the bird has to coast for about a
// second while the wings recharge (the charge refills as fast as it drains). The wingbeats are a force limited by the flight muscles'
// strength and power: they carry the weight and push straight up (Space alone) or along W / A / S / D relative to the view (W along
// the view direction, its pitch included), strongest from a standstill. The bird keeps its momentum after a burst: it coasts on up in a
// parabola, the wings fold for a short dip and then open into a glide. Every second of flapping costs wing power, which comes
// back only while perched, standing or in the box, so a bird cannot stay up for ever. W alone tucks the wings and dives, S spreads them
// and brakes. A worm is eaten on the spot and gives turbo: hold Shift for continuous fast flapping flight, with no limit on the
// wingbeats and no cost, until it is used up. P sings.
//
// Gameplay state machine (mode):
//   flying   free flight (assisted or "realistic" handling)
//   landing  short scripted flare onto a chosen surface (never teleports > a few metres)
//   landed   standing / hopping on a surface (ground, roof edge, branch top, ...)
//   inside   inside the birdhouse (slow, gravity-driven mini flight in the box)
//   sleeping resting in the nest
import { Vector3, Quaternion, Euler, MathUtils, Matrix4 } from 'three';
import { BIRD } from './birdmodel.js';

const G = 9.81;
const R_WORLD = 0.03; // collision radius vs. buildings / terrain
const STAND = BIRD.STAND; // body centre height above the surface when standing
const R_HOUSE = 0.008; // collision radius vs. the birdhouse shell (a tit squeezes through 30 mm)
const R_TAIL = 0.006;
const HEAD_PROBE = BIRD.HEAD_PROBE; // distance of the head / tail probes from the body centre along the heading
const TAIL_PROBE = BIRD.TAIL_PROBE;
const UP = new Vector3( 0, 1, 0 );
const UP_G = new Vector3( 0, G, 0 ); // the wings' force that carries the weight (per kg)
// flapping: at most `max` s in one go, then `recharge` s of coasting refill the wingbeat charge (it refills at the rate it drains, so
// the bird flaps at most half the time); a tap flaps for `tap` s. The beating wings are a force, not a speed: they make at most `force`
// times the body weight (so straight up a net 2.2 g at first, as in a take-off) and at most `power` W per kg of bird (the push fades
// as the bird gets faster, and lifting the weight costs power too), and they drag `drag` per m/s of speed. A burst straight up from a
// hover climbs about 7 m and coasts up to about 11 m - from the parking lot one burst reaches the box, 10 m up. Along the view the
// bird flies at most `cruise` m/s (faster, the wings brake). Lift across the flight path bends
// the course onto the aim within about 1 / `turn` s, with at most `turnShare` of the force the weight leaves (the rest always pushes
// along the path: a bird steering hard, or pressed against a hedge, still climbs). A level course is flown with the aim tilted up by `lift` (the burst makes up for
// the height the coast loses); the first burst after a take-off climbs out at 30 deg at least (`climbOut`: its sine). `cost`: wing power per
// second of flapping (a full bar is 16 s of flapping, about half a minute of flight)
const FLAP = { max: 1.0, recharge: 1.0, tap: 0.22, force: 3.2, power: 150, drag: 0.03, lift: 0.1, climbOut: 0.5, turn: 8, turnShare: 0.6, cruise: 12, cost: 1 / 16 };
// after flapping the wings fold for `time` s (a short parabolic dip, as in the bounding flight of a tit); body drag (per m/s of speed,
// per s); the fraction of the turn rate the folded wings give
const BOUND = { time: 0.25, drag: 0.012, steer: 0.35 };
// open wings: lift ~ (speed / v)^2 (at most 1.3 g), lift-to-drag ratio of a tit's short round wings, and their drag against falling
// when slow (a parachute: about 3.5 m/s sink, 2.5 m/s with S)
const GLIDE = { v: 7, ld: 3.2, para: 1.25 };
const RECHARGE = { rest: 0.3 }; // wing power per second perched / standing / in the box; none in the air
// turbo: seconds per worm (unused turbo fades slowly); continuous wingbeats with more force and power and swept wings (less drag):
// about 19 m/s level, 15 m/s straight up
const TURBO = { perWorm: 8, max: 20, force: 3.8, power: 260, drag: 0.02, cruise: 19, fade: 0.08 };
const SONG = 1.15; // s
const FLARE = { decel: 13, skid: 22 }; // m/s^2: braking of a landing flare, and of the short skid when the bird touches down unflared

const clamp = MathUtils.clamp;

function approachAngle( cur, target, maxStep ) {

	let d = ( ( target - cur + Math.PI ) % ( 2 * Math.PI ) + 2 * Math.PI ) % ( 2 * Math.PI ) - Math.PI;
	d = clamp( d, - maxStep, maxStep );
	return cur + d;

}

export function dirFromYawPitch( yaw, pitch, target = new Vector3() ) {

	const cp = Math.cos( pitch );
	return target.set( - Math.sin( yaw ) * cp, Math.sin( pitch ), - Math.cos( yaw ) * cp );

}

export class Player {

	constructor( { rig, world, birdhouse, input, settings, food, events } ) {

		this.rig = rig;
		this.world = world;
		this.birdhouse = birdhouse;
		this.input = input;
		this.settings = settings; // live reference, mutated by game.setSettings
		this.food = food;
		this.events = events || {};

		this.pos = new Vector3();
		this.vel = new Vector3();
		this.mode = 'flying';
		this.yaw = 0; // heading of the body (0 = facing north = -Z)
		this.pitch = 0;
		this.roll = 0;
		this.lookYaw = 0;
		this.lookPitch = 0;
		this.speed = 0;
		this.carrying = 0;
		this.carriedTypes = [];
		this.energy = 1;
		this.stamina = 1; // wing power for bursts
		this.flapCharge = 1; // the wingbeat charge: 1 = a full second of flapping
		this._flapLocked = false; // emptied: coast until it is full again
		this._flapTap = 0;
		this._sinceFlap = 9;
		this.turbo = 0; // seconds of turbo left
		this.turboOn = false;
		this.singT = 0;
		this.surfaceNormal = new Vector3( 0, 1, 0 );
		this.hopT = 0;
		this.hopping = false;
		this.peckT = 0;
		this.flapping = false;
		this.gliding = false;
		this.nearHouse = false;
		this.landing = null;
		this.sleeping = false;
		this.hint = '';
		this.message = null;
		this._q = new Quaternion();
		this._v = new Vector3();
		this._v2 = new Vector3();
		this._lv = new Vector3();
		this._lp = new Vector3();
		this._pp = new Vector3();
		this._yawRate = 0;
		this.pose = {
			flapHz: 0, flapAmp: 0, spread: 0, tailFan: 0, legsDown: 0, roll: 0, pitch: 0,
			headYaw: 0, headPitch: 0, peck: 0, hop: 0, dive: 0, stance: 0, beak: 0,
		};

	}

	// ----- spawning -----

	spawnAtEntrance() {

		const bh = this.birdhouse;
		const out = bh.outwardWorld;
		// start perched just inside the box, facing the exit
		this.enterInside( true );
		this.yaw = this.lookYaw = Math.atan2( - out.x, - out.z );
		this.lookPitch = 0;

	}

	spawnNear( savedPos ) {

		this.pos.fromArray( savedPos );
		this.vel.set( 0, 0, 0 );
		this.mode = 'flying';

	}

	// ----- helpers -----

	get headingDir() {

		return dirFromYawPitch( this.yaw, this.pitch );

	}

	_collideWorld( delta, layers = [ 'terrain', 'buildings', 'trees' ] ) {

		const len = delta.length();
		if ( len < 1e-7 ) return null;
		const dir = this._v2.copy( delta ).divideScalar( len );
		const hit = this.world.raycast( this.pos, dir, len + R_WORLD, layers );
		if ( ! hit ) {

			this.pos.add( delta );
			return null;

		}
		const allowed = Math.max( 0, hit.distance - R_WORLD );
		this.pos.addScaledVector( dir, allowed );
		const n = hit.normal;
		const vn = this.vel.dot( n );
		if ( vn < 0 ) this.vel.addScaledVector( n, - vn * 1.0 );
		// slide the remainder along the surface (single iteration is enough at these speeds)
		const rest = len - allowed;
		if ( rest > 1e-5 ) {

			const slide = delta.clone().multiplyScalar( rest / len );
			slide.addScaledVector( n, - slide.dot( n ) );
			const sl = slide.length();
			if ( sl > 1e-6 ) {

				const sd = slide.clone().divideScalar( sl );
				const h2 = this.world.raycast( this.pos, sd, sl + R_WORLD, layers );
				if ( ! h2 ) this.pos.add( slide );
				else this.pos.addScaledVector( sd, Math.max( 0, h2.distance - R_WORLD ) );

			}

		}
		this.pos.addScaledVector( n, 0.002 );
		return hit;

	}

	/**
	 * Sphere clearance against buildings for the body and the bill: rays along the motion stop the bird at a wall, this keeps it
	 * from creeping closer when it slides along a wall at a grazing angle (which ended behind the face) and keeps the bill - 5 cm
	 * ahead of the body centre, where the first-person camera sits - out of the wall.
	 */
	_keepClear() {

		const w = this.world;
		if ( ! w.pushOut ) return;
		const pn = this._pn || ( this._pn = new Vector3() );
		if ( w.pushOut( this.pos, R_WORLD, { normalOut: pn } ) ) {

			const vn = this.vel.dot( pn );
			if ( vn < 0 ) this.vel.addScaledVector( pn, - vn );

		}
		const head = this._hp || ( this._hp = new Vector3() );
		head.copy( this.pos ).addScaledVector( this.headingDir, HEAD_PROBE - 0.01 );
		const before = this._hb || ( this._hb = new Vector3() );
		before.copy( head );
		if ( w.pushOut( head, 0.018, { normalOut: pn } ) ) {

			this.pos.add( head.sub( before ) );
			const vn = this.vel.dot( pn );
			if ( vn < 0 ) this.vel.addScaledVector( pn, - vn );

		}

	}

	_collideHouse( r = R_HOUSE ) {

		const bh = this.birdhouse;
		bh.toLocal( this.pos, this._lp );
		// quick reject: only when within ~1 m of the box
		if ( this._lp.lengthSq() > 1.6 ) return { hit: false, inside: false };
		this._lv.copy( this.vel ).transformDirection( bh.matrixInv ).multiplyScalar( this.vel.length() );
		const res = bh.collide( this._lp, this._lv, r );
		// the head and the tail are tested separately: the bird is longer than the box is wide
		const fwd = dirFromYawPitch( this.yaw, this.pitch, this._v2 ).transformDirection( bh.matrixInv );
		for ( const off of [ HEAD_PROBE, TAIL_PROBE ] ) {

			this._pp.copy( this._lp ).addScaledVector( fwd, off );
			const x0 = this._pp.x, y0 = this._pp.y, z0 = this._pp.z;
			const r2 = bh.collide( this._pp, this._lv, off > 0 ? r : R_TAIL );
			if ( r2.hit ) {

				this._lp.x += this._pp.x - x0;
				this._lp.y += this._pp.y - y0;
				this._lp.z += this._pp.z - z0;
				res.hit = true;

			}

		}
		if ( this._tunnel( this._lp, this._lv, fwd.x, fwd.y, fwd.z ) ) res.hit = true;
		if ( res.hit ) {

			bh.toWorld( this._lp, this.pos );
			this.vel.copy( this._lv ).transformDirection( bh.group.matrixWorld ).multiplyScalar( this._lv.length() );

		}
		// "inside" once the tail has followed the body through the opening, or at least lines up with it (the tunnel constraint above
		// keeps a bird that spans the panel on the entrance axis, so it can come in the rest of the way from there)
		this._pp.copy( this._lp ).addScaledVector( fwd, TAIL_PROBE );
		res.inside = res.inside && ( this._pp.z < bh.D - bh.t - 0.004 || Math.hypot( this._pp.x, this._pp.y - bh.holeY ) < bh.holeR );
		return res;

	}

	/** 0..1: how far the bird is through the entrance (lined up with the hole and within reach of the panel) */
	_squeezeAmount() {

		const bh = this.birdhouse;
		if ( this.pos.distanceToSquared( bh.group.position ) > 0.36 ) return 0;
		const l = bh.toLocal( this.pos, this._pp );
		const dz = Math.abs( l.z - ( bh.D - bh.t / 2 ) );
		const off = Math.hypot( l.x, l.y - bh.holeY );
		const along = Math.abs( dirFromYawPitch( this.yaw, this.pitch, this._v ).transformDirection( bh.matrixInv ).z );
		const sm = MathUtils.smoothstep;
		return ( 1 - sm( dz, 0.09, 0.13 ) ) * ( 1 - sm( off, 0.012, 0.03 ) ) * sm( along, 0.4, 0.7 );

	}

	_nearEntrance() {

		const e = this.birdhouse.entranceWorld;
		return this.pos.distanceTo( e );

	}

	// ----- main update -----

	update( dt ) {

		this._clock = ( this._clock || 0 ) + dt;
		const inp = this.input;
		const { dx, dy } = inp.consumeMouse();
		const sens = 0.0022 * this.settings.mouseSensitivity;
		this.lookYaw -= dx * sens;
		this.lookPitch -= dy * sens * ( this.settings.invertY ? - 1 : 1 );
		const tl = inp.consumeLook?.();
		if ( tl ) {

			this.lookYaw += tl.yaw;
			this.lookPitch += tl.pitch;

		}
		this.lookPitch = clamp( this.lookPitch, - 1.45, 1.45 );

		this.hint = '';
		if ( inp.pressed( 'catchFood' ) ) this._tryCatch();
		if ( inp.pressed( 'sing' ) && this.singT <= 0 && this.mode !== 'sleeping' ) {

			this.singT = SONG;
			this.events.onSing?.( this.pos.clone() );

		}
		this.singT = Math.max( 0, this.singT - dt );

		( this._framePos || ( this._framePos = new Vector3() ) ).copy( this.pos ); // for the wall-crossing guard
		switch ( this.mode ) {

			case 'flying': this._updateFlying( dt ); break;
			case 'landing': this._updateLanding( dt ); break;
			case 'landed': this._updateLanded( dt ); break;
			case 'inside': this._updateInside( dt ); break;
			case 'sleeping': this._updateSleeping( dt ); break;

		}
		// a passing train: out of its way, knocked into the air along with it
		if ( this.mode !== 'inside' && this.mode !== 'sleeping' && this.world.trains ) {

			const hit = this.world.trains.pushOut( this.pos, R_WORLD + 0.02 );
			if ( hit ) {

				if ( this.mode !== 'flying' ) {

					this.mode = 'flying';
					this.landing = null;
					this.message = 'Watch out – a train!';

				}
				const vn = this.vel.dot( hit.normal );
				if ( vn < 0 ) this.vel.addScaledVector( hit.normal, - vn );
				this.vel.addScaledVector( hit.normal, 1.5 );
				// carried along a little by the train
				this.vel.lerp( this._v.copy( hit.velocity ).add( this.vel ), 0.15 );

			}

		}

		this.energy = clamp( this.energy - ( this.flapping ? 0.004 : 0.0004 ) * dt * 10 * 0.1, 0, 1 );
		// wing power comes back only at rest (perched, standing, in the box), never in the air; unused turbo slowly wears off
		const resting = this.mode !== 'flying' && this.mode !== 'landing';
		if ( resting ) {

			this.stamina = clamp( this.stamina + RECHARGE.rest * dt, 0, 1 );
			this.flapCharge = 1;
			this._flapLocked = false;

		}
		if ( ! this.turboOn ) this.turbo = Math.max( 0, this.turbo - TURBO.fade * dt );
		this._applyRig( dt );

	}

	// ----- flying -----

	_updateFlying( dt ) {

		const inp = this.input;
		const assisted = this.settings.assistedFlight;
		const backKey = inp.isDown( 'back' );
		this._carried = false; // set when the wingbeats carry the weight this frame
		this._sinceTakeOff = ( this._sinceTakeOff ?? 9 ) + dt;
		const fwdKey = inp.isDown( 'forward' );
		const strafe = ( inp.isDown( 'right' ) ? 1 : 0 ) - ( inp.isDown( 'left' ) ? 1 : 0 );
		// with Space held (or pressed a moment ago) W / A / S / D aim the wingbeats, also while the wings recharge; without it W tucks
		// the wings and dives, A / D steer
		const flapHeld0 = inp.isDown( 'flap' );
		this._sinceFlapKey = flapHeld0 ? 0 : ( this._sinceFlapKey ?? 9 ) + dt;
		const aiming = this._sinceFlapKey < 0.6;
		const diveKey = fwdKey && ! aiming;
		this._diving = diveKey; // for the wing pose

		// Space held: flap (a tap flaps briefly); the wingbeat charge allows a second in one go, then a second of coasting
		const flapHeld = inp.isDown( 'flap' );
		if ( inp.pressed( 'flap' ) ) this._flapTap = FLAP.tap;
		this._flapTap = Math.max( 0, this._flapTap - dt );
		const turboKey = inp.isDown( 'turbo' );
		if ( inp.pressed( 'turbo' ) && this.turbo <= 0 ) this.message = 'No turbo – eat a worm first';
		this.turboOn = turboKey && this.turbo > 0;
		if ( this.turboOn ) this.turbo = Math.max( 0, this.turbo - dt );
		const wantFlap = flapHeld || this._flapTap > 0;
		if ( this.flapCharge <= 0 ) this._flapLocked = true;
		if ( this._flapLocked && this.flapCharge >= 1 ) this._flapLocked = false;
		const outOfBreath = this.stamina <= 0;
		const flapNow = ! this.turboOn && wantFlap && ! this._flapLocked && ! outOfBreath;
		if ( wantFlap && ! flapNow && ! this.turboOn ) {

			if ( outOfBreath ) this._outOfBreath();
			else this.hint = 'Wings tired – coasting a moment to recharge';

		}
		if ( flapNow ) {

			this.flapCharge = Math.max( 0, this.flapCharge - dt / FLAP.max );
			this.stamina = Math.max( 0, this.stamina - FLAP.cost * dt );
			this._sinceFlap = 0;

		} else {

			this.flapCharge = Math.min( 1, this.flapCharge + dt / FLAP.recharge );
			if ( ! this.turboOn ) this._sinceFlap += dt;
			else this._sinceFlap = 0;

		}
		this.flapping = flapNow || this.turboOn;

		// where the wingbeats push: W along the view (its pitch included), S back, A / D sideways; none of them: straight up
		const vyaw = this.lookYaw;
		const look = dirFromYawPitch( this.lookYaw, this.lookPitch, this._v3 || ( this._v3 = new Vector3() ) );
		const thrust = this._v4 || ( this._v4 = new Vector3() );
		thrust.set( 0, 0, 0 );
		if ( aiming ) {

			if ( fwdKey ) thrust.add( look );
			if ( backKey ) thrust.x += Math.sin( vyaw ), thrust.z += Math.cos( vyaw );
			if ( strafe ) thrust.x += strafe * Math.cos( vyaw ), thrust.z -= strafe * Math.sin( vyaw );

		}
		const directional = thrust.lengthSq() > 1e-6;
		if ( directional ) thrust.normalize();

		// heading follows the mouse aim with a limited turn rate; flapping straight up the body rises steeply
		const turnRate = assisted ? 5.5 : 3.4;
		let aimPitch = this.lookPitch;
		if ( this.flapping && ! directional && ( flapHeld || this._flapTap > 0 ) ) aimPitch = 0.75;
		else if ( diveKey && ! this.flapping ) aimPitch = Math.min( aimPitch, - 0.5 );
		const prevYaw = this.yaw;
		this.yaw = approachAngle( this.yaw, this.lookYaw, turnRate * dt );
		this.pitch += clamp( aimPitch - this.pitch, - 3.2 * dt, 3.2 * dt );
		if ( strafe !== 0 && ! aiming ) {

			// without Space, A / D steer left / right by shifting the aim too, so the mouse and keys agree
			const steer = - strafe * 1.7 * dt;
			this.yaw += steer;
			this.lookYaw += steer;

		}
		const yawRate = ( this.yaw - prevYaw ) / Math.max( dt, 1e-4 );
		this._yawRate += ( yawRate - this._yawRate ) * Math.min( 1, dt * 8 );

		const fwd = dirFromYawPitch( this.yaw, this.pitch, this._v );
		const speed = this.vel.length();
		const tired = this.energy < 0.12 ? 0.75 : 1;
		// coasting: wings folded for a short dip after the wingbeats, then open (at once when holding S)
		this.gliding = ! this.flapping && ! diveKey && ( backKey || this._sinceFlap > BOUND.time );
		this.vel.y -= G * dt;
		const aim = this._v5 || ( this._v5 = new Vector3() );
		this._wingPushed = false; // set when the wings pushed this frame (this._wingPush, m/s^2, beyond carrying the weight)
		if ( this.flapping ) {

			// the wingbeats are a force: they carry the weight and push the bird along the keys (turbo without Space: along the view;
			// Space alone: straight up), limited by the force and the power the flight muscles can give
			const turbo = this.turboOn;
			const K = turbo ? TURBO : FLAP;
			if ( directional || ( turbo && ! wantFlap ) ) {

				aim.copy( directional ? thrust : look );
				if ( ! turbo && aim.y > - 0.5 ) aim.y += FLAP.lift;
				aim.normalize();
				// the burst after a take-off climbs out at least FLAP.climbOut (sin of the angle) above the horizon
				if ( ! turbo && this._sinceTakeOff < FLAP.max + 0.1 && aim.y < FLAP.climbOut ) {

					const h = Math.hypot( aim.x, aim.z );
					if ( h > 1e-6 ) aim.set( aim.x / h * Math.sqrt( 1 - FLAP.climbOut ** 2 ), FLAP.climbOut, aim.z / h * Math.sqrt( 1 - FLAP.climbOut ** 2 ) );

				}

			} else aim.set( 0, 1, 0 );
			this._flapPush( aim, K.cruise, Math.max( 1.05, K.force * tired ) * G, K.power * tired, dt );
			this._carried = true;
			this.vel.multiplyScalar( Math.max( 0, 1 - ( BOUND.drag + K.drag ) * speed * dt ) );

		} else if ( this.gliding ) {

			// wings open: lift across the flight path, drag along it (L/D of a tit), stalls when slow and parachutes; S spreads wings and
			// tail wide. Gliding at up to ~45 deg the wings lift fully; dropping or rising (nearly) straight they give no lift, they only
			// brake (and the parachute below takes over)
			const s2 = this.vel.length();
			const hf = s2 > 0.1 ? Math.hypot( this.vel.x, this.vel.z ) / s2 : 0;
			const L = G * clamp( ( s2 / GLIDE.v ) ** 2, 0, 1.3 ) * clamp( ( hf - 0.25 ) / 0.45, 0, 1 ) * ( backKey ? 1.25 : 1 );
			this.vel.addScaledVector( this._liftDir( s2 ), L * dt );
			if ( s2 > 0.1 ) this.vel.multiplyScalar( Math.max( 0, 1 - ( L / GLIDE.ld + ( backKey ? 0.3 * s2 * s2 : 0 ) + BOUND.drag * s2 * s2 ) / s2 * dt ) );
			// slow, the open wings parachute (no lift without airspeed, but drag against the fall)
			const slow = 1 - clamp( Math.hypot( this.vel.x, this.vel.z ) / GLIDE.v, 0, 1 );
			if ( this.vel.y < 0 ) this.vel.y = Math.min( 0, this.vel.y + GLIDE.para * slow * ( backKey ? 1.6 : 1 ) * this.vel.y * this.vel.y * dt );

		} else {

			// the dip: wings folded, a ballistic arc with a little body drag; W tucks in and dives (steering the fall)
			this.vel.multiplyScalar( Math.max( 0, 1 - BOUND.drag * speed * dt ) );
			if ( diveKey ) this.vel.addScaledVector( fwd, 5 * dt );

		}

		// coasting, the velocity follows the heading: only sideways in a glide (the lift decides the sink), weakly in the dip; a dive
		// follows it fully. Flapping, the thrust itself sets the course.
		const s3 = this.vel.length();
		if ( s3 > 0.8 && ! this.flapping ) {

			const steer = ( assisted ? 6 : 2.2 ) * ( diveKey ? 1 : this.gliding ? 0.8 : BOUND.steer );
			const vy = this.vel.y;
			const cur = this._lv.copy( this.vel ).divideScalar( s3 );
			cur.lerp( fwd, Math.min( 1, steer * dt * clamp( s3 / 4, 0.3, 1 ) ) ).normalize();
			this.vel.copy( cur ).multiplyScalar( s3 );
			if ( ! diveKey ) {

				// turn the horizontal part only, keeping the horizontal speed
				const h0 = Math.sqrt( Math.max( 0, s3 * s3 - vy * vy ) ), hx = this.vel.x, hz = this.vel.z, hl = Math.hypot( hx, hz );
				if ( hl > 1e-4 ) { this.vel.x = hx / hl * h0; this.vel.z = hz / hl * h0; }
				this.vel.y = vy;

			}

		}

		// assisted approach to the birdhouse entrance: flare to a safe speed when lined up with it
		this._houseApproachAssist( dt );

		// coasting down onto the ground (or a roof, a car, a hedge top): flare and land where the glide meets it, as a bird does,
		// instead of skidding along it. Wingbeats (Space, turbo) skim; Space during the flare flies on. Space held through the recharge
		// means "keep flying": no flare then (only touching a surface still sets the bird down)
		if ( ! this.flapping && ! this.input.isDown( 'flap' ) && this._autoFlare() ) return;

		// integrate with collisions (world rays, then the analytic birdhouse shell)
		const steps = Math.max( 1, Math.ceil( this.vel.length() * dt / 0.01 ) );
		const sub = dt / steps;
		let touchedGround = null;
		for ( let i = 0; i < steps; i ++ ) {

			const hit = this._collideWorld( this._v.copy( this.vel ).multiplyScalar( sub ) );
			if ( hit && hit.normal.y > 0.7 ) touchedGround = hit;
			this._keepClear();
			if ( this.nearHouse ) {

				const bh = this.birdhouse;
				bh.toLocal( this.pos, this._lp );
				this._lv.copy( this.vel ).transformDirection( bh.matrixInv ).multiplyScalar( this.vel.length() );
				bh.funnel( this._lp, this._lv, sub );
				bh.toWorld( this._lp, this.pos );
				this.vel.copy( this._lv ).transformDirection( bh.group.matrixWorld ).multiplyScalar( this._lv.length() );
				const res = this._collideHouse();
				if ( res.inside ) {

					this.enterInside();
					return;

				}

			}

		}

		// the terrain ray meets the terrain mesh, which can lie a few cm under the drawn paving: never end the frame under what is drawn
		if ( touchedGround && touchedGround.layer === 'terrain' ) {

			const f = this.world.surfaceY( this.pos.x, this.pos.z, this.pos.y );
			if ( this.pos.y < f + 0.02 ) this.pos.y = f + 0.02;

		}
		// touching gentle ground at low speed, or at any speed without wingbeats, is a landing (a short skid when it comes in fast)
		if ( touchedGround && ( this.vel.length() < 4.5 || ! this.flapping ) ) {

			this._touchDown( touchedGround.point, touchedGround.normal, touchedGround.layer );
			return;

		}

		const gn = this.world.guardWallCrossing?.( this._framePos, this.pos, R_WORLD );
		if ( gn ) {

			const vn = this.vel.dot( gn );
			if ( vn < 0 ) this.vel.addScaledVector( gn, - vn );

		}
		// the hedges and parked cars of the near field are closed volumes: a frame that ends inside one (a squeeze into the corner
		// between two overlapping hedge prisms) is undone
		if ( this.world.nearfield?.insideSolid( this.pos ) && ! this.world.nearfield.insideSolid( this._framePos ) ) {

			this.pos.copy( this._framePos );
			this.vel.multiplyScalar( - 0.15 );

		}

		// keep the bird above the terrain even if a ray missed (thin skirts etc.)
		const floor = this.world.terrain ? this.world.surfaceY( this.pos.x, this.pos.z, this.pos.y ) : null;
		if ( floor !== null && this.pos.y < floor + 0.02 ) {

			this.pos.y = floor + 0.02;
			if ( this.vel.y < 0 ) this.vel.y = 0;
			if ( ! this.flapping ) {

				this._touchDown( this._v.set( this.pos.x, floor, this.pos.z ), this.world._terrainNormal( this.pos.x, this.pos.z ), 'terrain' );
				return;

			}

		}

		// E: land / perch
		if ( this.input.pressed( 'interact' ) ) this._tryLand();

		this.speed = this.vel.length();

	}

	/** out of wing power: no wingbeats until the bird has rested (throttled message) */
	_outOfBreath() {

		if ( ! this._breathMsgT || this._clock - this._breathMsgT > 2.5 ) {

			this.message = 'Out of breath – glide down and perch to get your wing power back';
			this._breathMsgT = this._clock;

		}

	}

	/**
	 * One frame of wingbeats (gravity is already applied). The wings make a force per kg F = g up + p + a t, t along the flight path:
	 *  - they carry the weight;
	 *  - p, lift across the path, bends the course towards `aim` (as a bird pulls up at the end of each bound). It does no work, so
	 *    it costs no power, only force;
	 *  - a, the push along the path, speeds the bird up towards `cruise`; it is power-limited: F . v = g vy + a |v| <= power, so the
	 *    push is strongest from a standstill and fades with speed, and the energy (speed and height) grows by at most `power` W/kg.
	 * |F| <= fmax all along. A bird climbing faster than its power allows is slowed down by gravity, as it should be.
	 */
	_flapPush( aim, cruise, fmax, power, dt ) {

		const v = this.vel, s = v.length();
		const t = this._wingT || ( this._wingT = new Vector3() );
		if ( s > 0.3 ) t.copy( v ).divideScalar( s ); else t.copy( aim );
		const e = this._wingE || ( this._wingE = new Vector3() );
		e.copy( aim ).multiplyScalar( cruise ).sub( v );
		const ePar = e.dot( t );
		// lift across the path, towards the aim (time constant ~ 1 / TURN), at most what the force leaves after the weight
		const p = this._wingP || ( this._wingP = new Vector3() );
		p.copy( e ).addScaledVector( t, - ePar ).multiplyScalar( FLAP.turn );
		const pCap = FLAP.turnShare * Math.sqrt( Math.max( 0, fmax * fmax - G * G ) );
		if ( p.lengthSq() > pCap * pCap ) p.setLength( pCap );
		const pp = p.lengthSq();
		if ( pp > 1e-8 ) {

			const B = this._wingB || ( this._wingB = new Vector3() );
			if ( B.copy( p ).add( UP_G ).length() > fmax ) {

				const k = ( - G * p.y + Math.sqrt( G * G * p.y * p.y - pp * ( G * G - fmax * fmax ) ) ) / pp;
				p.multiplyScalar( clamp( k, 0, 1 ) );

			}

		}
		// the push along the path: within the force that is left, and within the power
		const by = G + p.y, bt = by * t.y + p.x * t.x + p.z * t.z; // (g up + p) . t
		const bb = p.x * p.x + by * by + p.z * p.z;
		const disc = Math.sqrt( Math.max( 0, bt * bt - bb + fmax * fmax ) );
		const aMin = - bt - disc, aMax = - bt + disc;
		let a;
		if ( ePar > 0 ) a = s > 0.3 ? Math.min( aMax, ( power - G * v.y ) / s ) : aMax;
		else a = ePar * 3; // faster than wanted: the wings brake
		a = clamp( a, aMin, aMax );
		const push = this._wingPush || ( this._wingPush = new Vector3() );
		push.copy( p ).addScaledVector( t, a );
		v.y += G * dt;
		v.addScaledVector( push, dt );
		this._wingPushed = true;

	}

	/** unit vector across the velocity, upwards (the direction of wing lift) */
	_liftDir( s ) {

		const liftDir = this._v2.copy( UP );
		if ( s > 0.1 ) {

			const vd = this._lv.copy( this.vel ).divideScalar( s );
			liftDir.addScaledVector( vd, - UP.dot( vd ) );
			if ( liftDir.lengthSq() > 1e-6 ) liftDir.normalize(); else liftDir.copy( UP );

		}
		return liftDir;

	}

	/**
	 * While coasting and sinking: follow the glide path ahead for the braking distance of a flare. Where it meets walkable ground
	 * (terrain, the drawn streets and paths, roofs, the near field's cars and hedge tops), start a landing that keeps the incoming
	 * velocity and eases to a stop there. Not near the birdhouse entrance (its own approach assist) and not onto water.
	 */
	_autoFlare() {

		const s = this.vel.length();
		if ( s < 0.25 || this.vel.y > - 0.05 ) return false;
		if ( this.birdhouse && this.pos.distanceTo( this.birdhouse.entranceWorld ) < 2.5 ) return false;
		const w = this.world;
		const reach = Math.min( 14, s * s / ( 2 * FLARE.decel ) + 0.3 + 0.06 * s );
		const dir = ( this._fd || ( this._fd = new Vector3() ) ).copy( this.vel ).divideScalar( s );
		// far above everything: nothing to do (the terrain grid is cheap; drawn ground is at most ~1.6 m above it)
		const endY = this.pos.y + dir.y * reach;
		if ( Math.min( this.pos.y, endY ) - Math.max( w.heightAt( this.pos.x, this.pos.z ), w.heightAt( this.pos.x + dir.x * reach, this.pos.z + dir.z * reach ) ) > 2.2 + reach ) {

			// still check roofs / solids below a long glide
			const hb = w.raycast( this.pos, dir, reach, [ 'buildings' ] );
			if ( ! hb || hb.normal.y < 0.7 ) return false;
			this._beginLanding( hb.point, hb.normal, hb.layer, true );
			return true;

		}
		let hit = w.raycast( this.pos, dir, reach, [ 'terrain', 'buildings', 'trees' ] );
		if ( hit && hit.layer === 'trees' ) return false; // branches: perch with E
		// the drawn ground (streets and paths can lie above the 2 m grid the terrain ray sees)
		const lim = hit ? hit.distance : reach;
		const p = this._lp2 || ( this._lp2 = new Vector3() );
		for ( let t = 0.25; t < lim; t += 0.4 ) {

			p.copy( this.pos ).addScaledVector( dir, t );
			if ( p.y - w.heightAt( p.x, p.z ) > 1.8 ) continue;
			const fy = w.surfaceY( p.x, p.z, p.y );
			if ( p.y < fy + 0.04 ) {

				hit = { point: new Vector3( p.x, fy, p.z ), normal: w._terrainNormal( p.x, p.z ), distance: t, layer: 'terrain' };
				break;

			}

		}
		if ( ! hit || hit.normal.y < 0.7 ) return false;
		const wl = w.waterLevelAt?.( hit.point.x, hit.point.z );
		if ( hit.layer === 'terrain' && wl === wl && wl > hit.point.y + 0.03 ) return false;
		this._beginLanding( hit.point, hit.normal, hit.layer, true );
		return true;

	}

	/** the bird met the ground without a flare: a short skid along it (stopped by walls), then it stands */
	_touchDown( point, normal, layer ) {

		const t = this._v2.copy( this.vel ).addScaledVector( normal, - this.vel.dot( normal ) );
		const s = t.length();
		let d = Math.min( 1.0, s * s / ( 2 * FLARE.skid ) );
		const target = point.clone();
		if ( d > 0.04 ) {

			t.divideScalar( s );
			const o = point.clone().addScaledVector( normal, 0.05 );
			const h = this.world.raycast( o, t, d + 0.06, [ 'buildings', 'trees' ] );
			if ( h ) d = Math.max( 0, h.distance - 0.07 );
			target.addScaledVector( t, d );
			if ( layer === 'terrain' ) {

				const g = this.world.groundHit( target.x, target.z, target.y + 0.4, 1.0 );
				if ( g ) target.y = g.point.y;

			}

		}
		if ( d > 0.04 ) this._beginLanding( target, normal, layer, true );
		else this._beginLanded( point, normal, layer, true );

	}

	_houseApproachAssist( dt ) {

		const bh = this.birdhouse;
		const e = bh.entranceWorld;
		const dist = this.pos.distanceTo( e );
		this.nearHouse = dist < 1.2;
		if ( ! this.nearHouse ) return;
		const out = bh.outwardWorld;
		const toE = this._v.copy( e ).sub( this.pos );
		const inFront = toE.dot( out ) < 0.02; // we are on the outer side of the plate (entrance direction)
		void inFront;
		const heading = this.headingDir;
		const toEn = toE.clone().normalize();
		const facing = heading.dot( toEn );
		const side = toE.dot( out ); // negative when the entrance is "behind" the outward normal
		// assisted: lined up in plan is enough, from up to ~45 deg above or below the hole (a glide in sinks a little on the way)
		const assisted = this.settings.assistedFlight;
		const hl = Math.hypot( heading.x, heading.z ) * Math.hypot( toEn.x, toEn.z );
		const facingH = hl > 1e-6 ? ( heading.x * toEn.x + heading.z * toEn.z ) / hl : 0;
		const lined = facing > 0.82 || ( assisted && facingH > 0.9 && Math.abs( toEn.y ) < 0.7 );
		if ( lined && side < 0 && dist < ( assisted ? 1.2 : 0.9 ) ) {

			// the final approach: a tit flutters onto the hole, beating its wings to brake and hold its height. Gravity is carried,
			// the flight path bends onto the entrance, and the speed eases down, never below a gliding minimum.
			this.flapping = true;
			this.gliding = false;
			if ( ! this._carried ) this.vel.y += G * dt;
			this._carried = true;
			// the wingbeats here only brake and hold the height: take back this frame's push of the player's own bursts, which would
			// lift a bird over the hole
			if ( this._wingPushed ) {

				this.vel.addScaledVector( this._wingPush, - dt );
				this._wingPushed = false;

			}
			// steer for a point on the hole's axis that slides in to the hole as the bird closes in: the last decimetres run along the
			// axis, so a bird coming down steeply from above (or in from the side) levels out in front of the hole instead of hitting
			// the plate with its body at an angle
			const s = this.vel.length();
			const along = Math.max( 0, - side ); // in front of the plate, along the axis
			const want = ( this._aimPt || ( this._aimPt = new Vector3() ) ).copy( e ).addScaledVector( out, along * 0.6 ).sub( this.pos );
			if ( want.lengthSq() < 1e-8 ) want.copy( toE );
			want.normalize();
			if ( s > 0.3 ) {

				const cur = this._lv.copy( this.vel ).divideScalar( s );
				cur.lerp( want, Math.min( 1, ( this.settings.assistedFlight ? 6 : 3.5 ) * dt ) ).normalize();
				this.vel.copy( cur ).multiplyScalar( s );

			} else this.vel.copy( want ).multiplyScalar( 0.3 ); // stalled at the plate: come on again
			const cap = Math.max( 1.6, dist * 3.2 );
			if ( s > cap ) this.vel.multiplyScalar( Math.max( cap / s, 1 - 6 * dt ) );
			else if ( s < 1.2 ) this.vel.multiplyScalar( Math.min( 1.2 / Math.max( this.vel.length(), 0.05 ), 1 + 4 * dt ) ); // keep coming on
			// the body lines up with the flight path (whatever the camera looks at)
			const vl = this.vel.length();
			if ( vl > 0.1 ) {

				this.pitch = approachAngle( this.pitch, Math.asin( clamp( this.vel.y / vl, - 1, 1 ) ), 9 * dt );
				this.yaw = approachAngle( this.yaw, Math.atan2( - this.vel.x, - this.vel.z ), 9 * dt );

			}
			this.hint = 'Entrance ahead – keep lined up';

		}

	}

	// ----- landing -----

	_tryLand() {

		const fwd = this.headingDir;
		const down = new Vector3( 0, - 1, 0 );
		const fd = fwd.clone().add( down ).normalize();
		const probes = [ fwd, fd, down, fwd.clone().multiplyScalar( 0.6 ).add( down.clone().multiplyScalar( 0.4 ) ).normalize() ];
		let best = null;
		// include the birdhouse shell (front ledge / roof) as landing surface
		for ( const d of probes ) {

			const h = this.world.raycast( this.pos, d, 3.5 );
			const bh = this._houseProbe( d, 3.5 );
			for ( const c of [ h, bh ] ) {

				if ( ! c ) continue;
				// prefer walkable surfaces, otherwise cling to walls
				const score = c.distance - ( c.normal.y > 0.5 ? 1.2 : 0 );
				if ( ! best || score < best.score ) best = { ...c, score };

			}

		}
		const perch = this.trees ? this.trees.findPerch( this.pos, fwd ) : null;
		if ( perch && ( ! best || perch.distance < best.distance + 1.0 ) ) best = { ...perch, score: 0 };
		if ( ! best ) {

			this.message = 'Nothing to land on nearby';
			return;

		}
		this._beginLanding( best.point, best.normal, best.layer );

	}

	_houseProbe( dir, far ) {

		const rc = this.world.raycaster;
		rc.set( this.pos, dir );
		rc.far = far;
		const hits = rc.intersectObject( this.birdhouse.group, true );
		const h = hits[ 0 ];
		if ( ! h || ! h.face ) return null;
		const n = h.face.normal.clone().transformDirection( h.object.matrixWorld );
		if ( n.dot( dir ) > 0 ) n.negate();
		return { point: h.point.clone(), normal: n, distance: h.distance };

	}

	/** the exact drawn ground under a point that was found on the terrain grid (see World.groundHit); other surfaces are left alone */
	_refineGround( point, normal, layer ) {

		if ( layer !== 'terrain' || normal.y < 0.7 ) return point;
		// a street or path can be drawn up to a metre and more above the 2 m height grid (embankments, ramps): the flight rays only see
		// the grid, so coming down from above, land on the drawn surface instead of under it
		const top = Math.min( this.pos.y, point.y + 1.6 );
		if ( top > point.y + 0.5 ) {

			const up = this.world.groundHit( point.x, point.z, top, top - point.y + 0.1 );
			if ( up && up.point.y > point.y + 0.5 && this.pos.y > up.point.y + 0.02 ) return up.point;

		}
		const gh = this.world.groundHit( point.x, point.z, point.y + 0.5, 1.5 );
		return gh && Math.abs( gh.point.y - point.y ) < 0.6 ? gh.point : point;

	}

	/**
	 * Scripted approach onto a surface. E-landings ease from rest onto the target; `glide` landings (the automatic flare) keep the
	 * incoming velocity and brake to a stop at the target (cubic Hermite curve, end velocity 0; with the duration 1.5 x distance /
	 * speed the braking starts smoothly and never overshoots).
	 */
	_beginLanding( point, normal, layer, glide = false ) {

		point = this._refineGround( point, normal, layer );
		const to = point.clone().addScaledVector( normal, STAND );
		const dist = this.pos.distanceTo( to );
		let dur = clamp( dist / 3.2, 0.35, 1.1 );
		if ( glide ) dur = clamp( 1.5 * dist / Math.max( 0.6, this.vel.length() ), 0.12, 1.1 );
		this.landing = {
			t: 0, dur, from: this.pos.clone(), vFrom: this.vel.clone(), glide,
			to, normal: normal.clone(), layer,
		};
		this.mode = 'landing';

	}

	_updateLanding( dt ) {

		const L = this.landing;
		if ( L.glide && this.input.pressed( 'flap' ) && this.stamina > 0 && ! this._flapLocked ) {

			// Space during the flare: fly on instead of landing
			this.mode = 'flying';
			this.vel.y = Math.max( this.vel.y, 0.5 );
			this._flapTap = FLAP.tap;
			this.flapping = true;
			return;

		}
		L.t = Math.min( L.dur, L.t + dt );
		const u = L.t / L.dur;
		if ( L.glide ) {

			// cubic Hermite from (from, vFrom) to (to, 0)
			const u2 = u * u, u3 = u2 * u, D = L.dur;
			const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = - 2 * u3 + 3 * u2;
			this.pos.copy( L.from ).multiplyScalar( h00 ).addScaledVector( L.vFrom, h10 * D ).addScaledVector( L.to, h01 );
			const d00 = 6 * u2 - 6 * u, d10 = 3 * u2 - 4 * u + 1;
			this.vel.copy( L.from ).sub( L.to ).multiplyScalar( d00 / D ).addScaledVector( L.vFrom, d10 );
			// the curve leaves along the glide; when the touchdown point was moved up onto drawn ground (a path above the height grid),
			// it would cut under that ground on the way: keep it above
			if ( L.layer === 'terrain' ) {

				const fy = this.world.surfaceY( this.pos.x, this.pos.z, this.pos.y ) + STAND;
				if ( this.pos.y < fy ) this.pos.y = fy;

			}

		} else {

			const e = u * u * ( 3 - 2 * u );
			this.pos.lerpVectors( L.from, L.to, e );
			this.vel.copy( L.to ).sub( L.from ).multiplyScalar( ( 6 * u * ( 1 - u ) ) / L.dur );

		}
		this.speed = this.vel.length();
		const dir = this._v.copy( L.to ).sub( L.from );
		dir.y = 0;
		if ( dir.lengthSq() > 1e-4 ) this.yaw = approachAngle( this.yaw, Math.atan2( - dir.x, - dir.z ), 8 * dt );
		this.pitch += ( 0.5 - this.pitch ) * Math.min( 1, 6 * dt ); // flare: nose up
		this.flapping = true;
		if ( L.t >= L.dur ) this._beginLanded( L.to.clone().addScaledVector( L.normal, - STAND ), L.normal, L.layer, L.glide );

	}

	_beginLanded( point, normal, layer, auto = false ) {

		point = this._refineGround( point, normal, layer );
		// after an automatic landing the keys still held from the flight (W to dive, A / D to steer) do not walk the bird on:
		// each one counts again once it has been released
		const inp = this.input;
		this._heldOnLand = auto ? { forward: inp.isDown( 'forward' ), back: inp.isDown( 'back' ), left: inp.isDown( 'left' ), right: inp.isDown( 'right' ) } : null;
		this.mode = 'landed';
		this.pos.copy( point ).addScaledVector( normal, STAND );
		this.vel.set( 0, 0, 0 );
		this.surfaceNormal.copy( normal );
		this.pitch = 0;
		this.roll = 0;
		this.lookYaw = this.yaw;
		this.lookPitch = 0;
		this.hopT = 0;
		this.flapping = false;
		this.events.onLand?.( point, normal );

	}

	// ----- landed (standing, hopping, pecking) -----

	_updateLanded( dt ) {

		const inp = this.input;
		const n = this.surfaceNormal;
		const hk = this._heldOnLand;
		if ( hk ) for ( const k in hk ) if ( hk[ k ] && ! inp.isDown( k ) ) hk[ k ] = false;
		const key = k => inp.isDown( k ) && ! ( hk && hk[ k ] );
		const fKey = key( 'forward' ), bKey = key( 'back' );
		const rKey = key( 'right' ), lKey = key( 'left' );
		const mx = ( rKey ? 1 : 0 ) - ( lKey ? 1 : 0 );
		const my = ( fKey ? 1 : 0 ) - ( bKey ? 1 : 0 );
		const moving = mx !== 0 || my !== 0;

		// camera-relative move direction on the surface
		const fwdLook = this._v.set( - Math.sin( this.lookYaw ), 0, - Math.cos( this.lookYaw ) );
		const rightLook = this._v2.set( Math.cos( this.lookYaw ), 0, - Math.sin( this.lookYaw ) );
		const move = new Vector3().addScaledVector( fwdLook, my ).addScaledVector( rightLook, mx );
		// project onto the surface plane
		move.addScaledVector( n, - move.dot( n ) );
		if ( move.lengthSq() > 1e-6 ) move.normalize();

		if ( moving ) {

			const target = Math.atan2( - move.x, - move.z );
			this.yaw = approachAngle( this.yaw, target, 9 * dt );

		} else {

			// body turns to follow the head when it is looking far to the side
			const rel = ( ( this.lookYaw - this.yaw + Math.PI ) % ( 2 * Math.PI ) + 2 * Math.PI ) % ( 2 * Math.PI ) - Math.PI;
			if ( Math.abs( rel ) > 1.1 ) this.yaw = approachAngle( this.yaw, this.lookYaw, 5 * dt );

		}

		// hop cycle
		const hopPeriod = 0.26;
		if ( moving ) {

			this.hopT += dt / hopPeriod;
			if ( this.hopT >= 1 ) this.hopT -= 1;
			this.hopping = true;
			const speed = 0.85 * ( inp.isDown( 'turbo' ) ? 1.5 : 1 );
			// forward progress mostly while airborne
			const advance = speed * dt * ( 0.35 + 0.65 * Math.sin( this.hopT * Math.PI ) ) * 1.6;
			this._moveOnSurface( move, advance );

		} else {

			this.hopping = false;
			this.hopT = 0;

		}

		// peck animation timer
		if ( this.peckT > 0 ) this.peckT = Math.max( 0, this.peckT - dt * 3.2 );

		// stick to the surface; walking off an edge turns into a fall
		// on ground-like surfaces probe straight down: probing along a tilted normal started up to 7 cm to the side, which near a
		// wall could be behind it, and the bird then snapped onto the ground inside the building
		const pn = n.y > 0.7 ? UP : n;
		const probeUp = pn.clone().multiplyScalar( 0.3 );
		const origin = this.pos.clone().add( probeUp );
		// surfaces first without the terrain: the 2 m height grid can lie above a low step or kerb that stands on the drawn ground, and
		// a terrain hit in front of it hid the step, so the bird stood on the drawn ground inside the step
		let hit = this.world.raycast( origin, pn.clone().negate(), 0.6, [ 'buildings', 'vegetation', 'trees' ] ) || this._houseProbeAt( origin, pn.clone().negate(), 0.6 );
		if ( ! hit && pn !== UP ) hit = this.world.raycast( origin, pn.clone().negate(), 0.6, [ 'terrain' ] );
		if ( pn === UP && ( ! hit || hit.layer !== 'birdhouse' ) ) {

			// stand on the ground as it is drawn, not on the 2 m height grid it was derived from, unless a surface lies above it
			const gh = this.world.groundHit( this.pos.x, this.pos.z, this.pos.y + 0.3, 0.7 );
			if ( gh && ( ! hit || gh.point.y > hit.point.y + 0.005 ) ) {

				hit = gh;
				// the bird is longer than a ground triangle is flat: stand on the highest ground under head, tail and sides, so no
				// part of it sinks into a crease (lift limited to 6 cm, a wall or a kerb is not something to climb by standing)
				const sy = Math.sin( this.yaw ), cy = Math.cos( this.yaw );
				let top = gh.point.y;
				for ( const [ a, l ] of [ [ 0.05, 0 ], [ - 0.07, 0 ], [ 0, 0.035 ], [ 0, - 0.035 ] ] ) {

					const x = this.pos.x - sy * a + cy * l, z = this.pos.z - cy * a - sy * l;
					const g2 = this.world.groundHit( x, z, this.pos.y + 0.3, 0.7 );
					if ( g2 ) top = Math.max( top, Math.min( g2.point.y, gh.point.y + 0.06 ) );

				}
				gh.point.y = top;

			}
			if ( ! hit ) hit = this.world.raycast( origin, pn.clone().negate(), 0.6, [ 'terrain' ] );

		}
		if ( hit ) {

			// on ground-like surfaces the body sits straight above the probed point: offsetting it along a tilted normal moved the next
			// probe sideways by STAND x the tilt, and the standing bird crept downhill a few millimetres every frame
			if ( pn === UP ) this.pos.set( hit.point.x, hit.point.y + STAND, hit.point.z );
			else this.pos.copy( hit.point ).addScaledVector( hit.normal, STAND );
			this.surfaceNormal.lerp( hit.normal, Math.min( 1, 10 * dt ) ).normalize();
			if ( hit.layer !== 'birdhouse' && ! hit.office ) {

				this.world.pushOut?.( this.pos, 0.035, { skipUp: true } );
				this.world.guardWallCrossing?.( this._framePos, this.pos, 0.035 );
				if ( this.world.nearfield?.insideSolid( this.pos ) && ! this.world.nearfield.insideSolid( this._framePos ) ) this.pos.copy( this._framePos );

			}

		} else {

			this.mode = 'flying';
			this.vel.set( 0, - 0.5, 0 );
			this.pitch = - 0.2;
			return;

		}

		this.nearHouse = this._nearEntrance() < 1.2;
		const bh = this.birdhouse;
		if ( this.nearHouse ) {

			const res = this._collideHouse();
			if ( res.inside ) {

				this.enterInside();
				return;

			}

		}

		if ( inp.pressed( 'flap' ) || inp.pressed( 'interact' ) && false ) this._takeOff();
		else if ( inp.pressed( 'interact' ) ) {

			// E while standing: hop into the entrance if it is right here, otherwise nothing
			if ( this._nearEntrance() < 0.4 ) this._tryEnterFromLanding();

		}
		const d = this._nearEntrance();
		if ( d < 0.5 ) this.hint = 'E: hop into the birdhouse';
		this.speed = moving ? 0.85 : 0;

		void bh;

	}

	_houseProbeAt( origin, dir, far ) {

		const rc = this.world.raycaster;
		rc.set( origin, dir );
		rc.far = far;
		const hits = rc.intersectObject( this.birdhouse.group, true );
		const h = hits[ 0 ];
		if ( ! h || ! h.face ) return null;
		const nn = h.face.normal.clone().transformDirection( h.object.matrixWorld );
		if ( nn.dot( dir ) > 0 ) nn.negate();
		return { point: h.point.clone(), normal: nn, distance: h.distance };

	}

	_moveOnSurface( dir, dist ) {

		if ( dist <= 0 || dir.lengthSq() < 1e-6 ) return;
		// obstacle check at body height (walls, birdhouse ledge, ...)
		const o = this.pos.clone().addScaledVector( this.surfaceNormal, 0.03 );
		// walls first, on their own: with the terrain in the same query, rising ground just in front of a wall was the closest hit,
		// counted as walkable, and the bird hopped straight through the wall behind it
		const R_WALK = 0.04;
		const wall = this.world.raycast( o, dir, dist + R_WALK, [ 'buildings', 'trees' ] );
		if ( wall && wall.normal.y < 0.6 ) {

			const go = wall.distance - R_WALK;
			if ( go > 0 ) this.pos.addScaledVector( dir, Math.min( dist, go ) );
			return;

		}
		const step = this.world.raycast( o, dir, dist + 0.025, [ 'terrain' ] );
		if ( step && step.normal.y < 0.6 ) return; // a kerb / step too steep to hop up
		this.pos.addScaledVector( dir, dist );

	}

	_takeOff() {

		if ( this.stamina <= 0 ) {

			this._outOfBreath();
			return;

		}
		this.mode = 'flying';
		const up = this.surfaceNormal.clone();
		this.yaw = this.lookYaw;
		this.pitch = Math.max( 0.25, this.lookPitch );
		// a jump into the first wingbeat: straight up, or forwards along the view with W held
		this.vel.copy( up ).multiplyScalar( 2.2 );
		if ( this.input.isDown( 'forward' ) ) this.vel.addScaledVector( dirFromYawPitch( this.lookYaw, Math.max( this.lookPitch, 0.1 ) ), 3 );
		this.pos.addScaledVector( up, 0.03 );
		this.flapping = true;
		this._flapTap = FLAP.tap;
		this._sinceFlap = 0;
		this._sinceTakeOff = 0;
		this.events.onTakeOff?.();

	}

	_tryEnterFromLanding() {

		// short assisted hop: launch towards the entrance with a low, controlled speed
		const e = this.birdhouse.entranceWorld;
		const toE = e.clone().sub( this.pos );
		const d = toE.length();
		if ( d > 0.45 ) return;
		this.mode = 'flying';
		this.vel.copy( toE ).normalize().multiplyScalar( 1.6 );
		this.yaw = Math.atan2( - toE.x, - toE.z );
		this.pitch = Math.asin( clamp( toE.y / d, - 1, 1 ) );
		this.lookYaw = this.yaw;
		this.lookPitch = this.pitch;
		this.flapping = true;

	}

	// ----- inside the birdhouse -----

	enterInside( silent = false ) {

		const bh = this.birdhouse;
		this.mode = 'inside';
		if ( silent ) {

			const l = new Vector3( 0, bh.nestY, bh.nestZ + 0.02 );
			bh.toWorld( l, this.pos );
			this.vel.set( 0, 0, 0 );

		}
		this.vel.multiplyScalar( 0.2 );
		this.pitch = 0;
		this.roll = 0;
		this.flapping = false;
		const out = bh.outwardWorld;
		this.yaw = this.lookYaw = Math.atan2( - out.x, - out.z );
		this.lookPitch = 0;
		if ( ! silent ) {

			this._deliver();
			this.events.onEnterHouse?.();

		}

	}

	/**
	 * While the bird spans the front panel (head on one side of it, tail on the other) the body has to cross the panel inside the
	 * entrance bore. The head, centre and tail probes are single points, so a stalled bird could otherwise sag until its body cut through
	 * the solid part of the panel below the hole. The whole bird is shifted so that the crossing point stays in the bore.
	 * (dx, dy, dz) is the unit heading in the box frame. Returns true when it acted.
	 */
	_tunnel( lp, lv, dx, dy, dz ) {

		const bh = this.birdhouse, zc = bh.D - bh.t / 2;
		const hz = lp.z + dz * HEAD_PROBE, tz = lp.z + dz * TAIL_PROBE;
		if ( ( hz - zc ) * ( tz - zc ) >= 0 || Math.abs( hz - tz ) < 1e-4 ) return false;
		const a = TAIL_PROBE + ( zc - tz ) / ( hz - tz ) * ( HEAD_PROBE - TAIL_PROBE ); // distance of the crossing point from the centre
		const ox = lp.x + dx * a, oy = lp.y + dy * a - bh.holeY;
		const rad = Math.hypot( ox, oy ), allowed = Math.max( 0, bh.holeR - R_TAIL );
		if ( rad <= allowed ) return false;
		const k = ( rad - allowed ) / rad;
		lp.x -= ox * k;
		lp.y -= oy * k;
		// no velocity away from the axis
		const nx = - ox / rad, ny = - oy / rad, vn = lv.x * nx + lv.y * ny;
		if ( vn < 0 ) { lv.x -= vn * nx; lv.y -= vn * ny; }
		return true;

	}

	/** Collide a point of the bird's body (a given distance along its heading, + = head) with the box and carry the whole bird along. */
	_probe( lp, lv, fx, fz, off, r ) {

		const px = lp.x + fx * off, pz = lp.z + fz * off;
		this._pp.set( px, lp.y + ( off > 0 ? 0.012 : - 0.004 ), pz );
		const x0 = this._pp.x, y0 = this._pp.y, z0 = this._pp.z;
		const res = this.birdhouse.collide( this._pp, lv, r, 'inside' );
		if ( res.hit ) {

			lp.x += this._pp.x - x0;
			lp.y += this._pp.y - y0;
			lp.z += this._pp.z - z0;

		}

	}

	_deliver() {

		if ( this.carrying > 0 ) {

			const n = this.carrying;
			this.carrying = 0;
			this.carriedTypes.length = 0;
			this.energy = clamp( this.energy + 0.1 * n, 0, 1 );
			this.events.onDeliver?.( n );

		}

	}

	_updateInside( dt ) {

		const inp = this.input;
		const bh = this.birdhouse;
		const fKey = inp.isDown( 'forward' ) - inp.isDown( 'back' );
		const mx = ( inp.isDown( 'right' ) ? 1 : 0 ) - ( inp.isDown( 'left' ) ? 1 : 0 );
		const my = ( inp.isDown( 'forward' ) ? 1 : 0 ) - ( inp.isDown( 'back' ) ? 1 : 0 );
		void fKey;
		// movement in the horizontal plane relative to where the bird is looking
		const fwd = this._v.set( - Math.sin( this.lookYaw ), 0, - Math.cos( this.lookYaw ) );
		const right = this._v2.set( Math.cos( this.lookYaw ), 0, - Math.sin( this.lookYaw ) );
		const acc = new Vector3().addScaledVector( fwd, my * 1.8 ).addScaledVector( right, mx * 1.8 );
		this.vel.addScaledVector( acc, dt * 2.2 );
		// small gravity + flap (the box is tiny: the bird mostly hops / flutters)
		this.vel.y -= 5.5 * dt;
		this.flapping = inp.isDown( 'flap' );
		if ( this.flapping ) this.vel.y += 12 * dt;
		this.vel.multiplyScalar( Math.max( 0, 1 - 3.0 * dt ) );
		const maxV = 1.4;
		if ( this.vel.length() > maxV ) this.vel.setLength( maxV );
		if ( my !== 0 || mx !== 0 ) this.yaw = approachAngle( this.yaw, Math.atan2( - ( fwd.x * my + right.x * mx ), - ( fwd.z * my + right.z * mx ) ), 8 * dt );

		// Assisted exit: holding "forward" while looking out of the entrance lines the bird up
		// with the hole (the hole is well above the nest, so this replaces fiddly flapping).
		let exitAssist = false;
		if ( this.settings.assistedFlight && my > 0 ) {

			const outL = this._lv.set( 0, 0, 1 );
			const lookL = dirFromYawPitch( this.lookYaw, 0, this._v ).transformDirection( bh.matrixInv );
			if ( lookL.dot( outL ) > 0.45 ) exitAssist = true;

		}
		const steps = Math.max( 1, Math.ceil( this.vel.length() * dt / 0.004 ) );
		// heading in the box frame: the rig's forward axis (-Z) rotated by the bird's yaw
		const hd = this._v.set( - Math.sin( this.yaw ), 0, - Math.cos( this.yaw ) ).transformDirection( bh.matrixInv );
		let fx = hd.x, fz = hd.z;
		const fl = Math.hypot( fx, fz ) || 1;
		fx /= fl; fz /= fl;
		// the head turns on its neck towards where the bird looks; the same smoothing as _applyRig, run first so that the
		// collision below uses the head direction that will actually be drawn this frame
		{

			const rel = ( ( this.lookYaw - this.yaw + Math.PI ) % ( 2 * Math.PI ) + 2 * Math.PI ) % ( 2 * Math.PI ) - Math.PI;
			const kk = Math.min( 1, dt * 10 );
			this.pose.headYaw += ( clamp( rel, - 1.2, 1.2 ) - this.pose.headYaw ) * kk;
			this.pose.headPitch += ( clamp( this.lookPitch, - 0.8, 0.8 ) - this.pose.headPitch ) * kk;
			this._headDone = true;

		}
		// direction of the head: the body heading turned by the neck
		const hy = this.yaw + this.pose.headYaw;
		const hd2 = this._v.set( - Math.sin( hy ), 0, - Math.cos( hy ) ).transformDirection( bh.matrixInv );
		const hl = Math.hypot( hd2.x, hd2.z ) || 1;
		const hfx = hd2.x / hl, hfz = hd2.z / hl;
		for ( let i = 0; i < steps; i ++ ) {

			this.pos.addScaledVector( this.vel, dt / steps );
			bh.toLocal( this.pos, this._lp );
			this._lv.copy( this.vel ).transformDirection( bh.matrixInv ).multiplyScalar( this.vel.length() );
			if ( exitAssist ) {

				const sub = dt / steps;
				this._lv.y += clamp( ( bh.holeY - this._lp.y ) * 36, - 3, 3 ) * sub * 4;
				this._lv.x += clamp( - this._lp.x * 36, - 3, 3 ) * sub * 4;
				if ( this._lv.z < 0.35 ) this._lv.z += 2.5 * sub * 4;

			}
			// The bird is longer than the hole is wide, so the opening is tested with the head and the tail rather than with the
			// body centre: the head leads the way out, the tail follows, and neither can pass through the solid part of the panel.
			bh.funnel( this._lp, this._lv, dt / steps );
			this._probe( this._lp, this._lv, fx, fz, HEAD_PROBE, R_HOUSE );
			this._probe( this._lp, this._lv, fx, fz, 0, R_HOUSE );
			this._probe( this._lp, this._lv, fx, fz, TAIL_PROBE, R_TAIL );
			this._tunnel( this._lp, this._lv, fx, 0, fz );
			// side walls / back wall / ceiling against the whole footprint
			bh.clampBody( this._lp, this._lv, fx, fz, hfx, hfz, this.pose.stance );
			// stand on the floor / nest lining: the feet, and the underside of the tail
			const nz = this._lp.z;
			let floorY = - Infinity;
			// toes: a 3 x 3 patch under the feet (they reach 13 mm ahead of and 3 mm behind the body origin, 12 mm to each side)
			for ( const o of BIRD.TOES ) for ( const l of [ - BIRD.TOE_SIDE, 0, BIRD.TOE_SIDE ] ) {

				floorY = Math.max( floorY, bh.surfaceY( this._lp.x + fx * o - fz * l, nz + fz * o + fx * l ) + bh.stand );

			}
			for ( const o of BIRD.TAIL_UNDER ) floorY = Math.max( floorY, bh.surfaceY( this._lp.x - fx * o, nz - fz * o ) + BIRD.TAIL_CLEAR ); // under the tail
			if ( this._lp.z < bh.D - bh.t && this._lp.y < floorY ) {

				this._lp.y = floorY;
				if ( this._lv.y < 0 ) this._lv.y = 0;

			}
			bh.toWorld( this._lp, this.pos );
			this.vel.copy( this._lv ).transformDirection( bh.group.matrixWorld ).multiplyScalar( this._lv.length() );

		}

		bh.toLocal( this.pos, this._lp );
		if ( this._lp.z > bh.D + 0.004 ) {

			// we left through the opening
			this.mode = 'flying';
			const out = bh.outwardWorld;
			if ( this.vel.dot( out ) < 1.5 ) this.vel.addScaledVector( out, 1.5 - this.vel.dot( out ) );
			this.pitch = 0;
			this.events.onLeaveHouse?.();
			return;

		}

		const onFloor = this._lp.y <= bh.surfaceY( this._lp.x, this._lp.z ) + bh.stand + 0.006;
		this.hint = this.sleeping ? '' : 'E: rest / sleep · leave through the entrance hole';
		if ( inp.pressed( 'interact' ) && onFloor ) {

			this.mode = 'sleeping';
			this.sleeping = true;
			this.vel.set( 0, 0, 0 );
			this.events.onSleep?.( true );

		}
		this.speed = this.vel.length();

	}

	_updateSleeping( dt ) {

		this.hint = 'Resting…  press any movement key to wake up';
		this.energy = clamp( this.energy + dt * 0.04, 0, 1 );
		const inp = this.input;
		if ( inp.isDown( 'forward' ) || inp.isDown( 'back' ) || inp.isDown( 'left' ) || inp.isDown( 'right' ) || inp.isDown( 'flap' ) || inp.pressed( 'interact' ) ) {

			this.mode = 'inside';
			this.sleeping = false;
			this.events.onSleep?.( false );

		}
		this.speed = 0;
		this.flapping = false;

	}

	// ----- food -----

	_tryCatch() {

		if ( ! this.food ) return;
		if ( this.mode === 'flying' && this.vel.length() > 9 ) return;
		const head = this.rig.headWorld( new Vector3() );
		const dir = this.mode === 'flying' ? this.headingDir : dirFromYawPitch( this.yaw, 0 );
		const item = this.food.catchNear( head, dir, this.mode === 'flying' ? 0.35 : 0.2, this.mode === 'flying' );
		this.peckT = 1;
		if ( item && item.kind === 'worm' ) {

			// a worm is eaten on the spot: energy and turbo
			this.food.remove( item );
			this.turbo = Math.min( TURBO.max, this.turbo + TURBO.perWorm );
			this.energy = clamp( this.energy + 0.08, 0, 1 );
			this.events.onEat?.( item );
			return;

		}
		if ( item ) {

			if ( this.carrying >= 3 ) {

				this.message = 'Beak is full – deliver your food first';
				return;

			}
			this.carrying ++;
			this.carriedTypes.push( item.kind );
			this.food.remove( item );
			this.events.onCollect?.( item );

		}

	}

	// ----- rig -----

	_applyRig( dt ) {

		const rig = this.rig;
		const p = this.pose;
		const speed = this.speed;
		let target = { flapHz: 0, flapAmp: 0, spread: 0, tailFan: 0, legsDown: 1, dive: 0 };
		const k = Math.min( 1, dt * 10 );

		if ( this.mode === 'flying' || this.mode === 'landing' ) {

			const diveKey = !! this._diving && this.mode === 'flying' && ! this.flapping;
			const braking = this.input.isDown( 'back' ) || this.mode === 'landing';
			if ( diveKey && speed > 6 ) {

				target = { flapHz: 0, flapAmp: 0, spread: 0.12, tailFan: 0.1, legsDown: 0, dive: 1 };

			} else if ( this.flapping || braking ) {

				const hz = braking ? 14 : this.turboOn ? 19 : clamp( 12 + speed * 0.4, 13, 18 );
				target = { flapHz: hz, flapAmp: braking ? 1 : this.turboOn ? 1 : 0.85, spread: 1, tailFan: braking ? 1 : 0.15, legsDown: this.mode === 'landing' ? 1 : 0, dive: 0 };

			} else if ( this.gliding || speed < 3 ) {

				// gliding down (or slow): wings open and still, a small shimmer, tail spread
				target = { flapHz: 0.0, flapAmp: 0.05, spread: 1, tailFan: 0.35, legsDown: 0, dive: 0 };

			} else {

				// the bound between bursts: wings folded against the body, as in the bounding flight of a tit
				target = { flapHz: 0.0, flapAmp: 0, spread: 0.1, tailFan: 0.05, legsDown: 0, dive: 0.2 };

			}

			// bank into turns
			const bank = clamp( - this._yawRate * 0.28, - 0.95, 0.95 );
			this.roll += ( bank - this.roll ) * Math.min( 1, dt * 6 );

		} else if ( this.mode === 'inside' ) {

			// the box is 17 cm wide: the wings stay (almost) folded, a flap is a quick whirr against the body
			target = { flapHz: this.flapping ? 20 : 0, flapAmp: this.flapping ? 0.35 : 0, spread: this.flapping ? 0.28 : 0.04, tailFan: 0, legsDown: 1, dive: 0 };
			this.roll += ( 0 - this.roll ) * Math.min( 1, dt * 6 );
			this.pitch += ( 0 - this.pitch ) * Math.min( 1, dt * 10 );

		} else {

			this.roll += ( 0 - this.roll ) * Math.min( 1, dt * 8 );

		}

		const squeeze = this._squeezeAmount();
		target.legsDown = Math.min( target.legsDown, 1 - squeeze ); // legs tucked while passing through the hole
		for ( const key of Object.keys( target ) ) p[ key ] = target[ key ];
		p.roll = this.roll;
		p.pitch = this.pitch;
		const hopArc = this.hopping ? Math.sin( this.hopT * Math.PI ) : 0;
		p.hop = this.mode === 'landed' ? hopArc : 0;
		let stanceT = this.mode === 'landed' ? 1 : 0;
		if ( this.mode === 'inside' || this.mode === 'sleeping' ) {

			const bh = this.birdhouse;
			const grounded = this._lp.y <= bh.surfaceY( this._lp.x, this._lp.z ) + bh.stand + 0.02 && this.vel.y < 0.3;
			stanceT = grounded ? 1 : 0.3;

		}
		p.stance += ( stanceT - p.stance ) * Math.min( 1, dt * 12 );
		p.peck = this.peckT > 0 ? Math.sin( ( 1 - this.peckT ) * Math.PI ) : 0;
		if ( this.mode === 'sleeping' ) {

			p.peck = 0.45; // head tucked down
			p.headYaw = 0.0;

		} else if ( this.mode === 'landed' || this.mode === 'inside' ) {

			// head follows the look direction relative to the body
			if ( this._headDone && this.mode === 'inside' ) {

				this._headDone = false; // already smoothed by _updateInside this frame

			} else {

				const rel = ( ( this.lookYaw - this.yaw + Math.PI ) % ( 2 * Math.PI ) + 2 * Math.PI ) % ( 2 * Math.PI ) - Math.PI;
				p.headYaw += ( clamp( rel, - 1.2, 1.2 ) - p.headYaw ) * k;
				p.headPitch += ( clamp( this.lookPitch, - 0.8, 0.8 ) - p.headPitch ) * k;

			}

		} else {

			p.headYaw *= 1 - k;
			p.headPitch *= 1 - k;

		}
		if ( this.singT > 0 && ( this.mode === 'landed' || this.mode === 'inside' ) ) {

			// singing: head up, a fast trill in the throat
			const e = Math.min( 1, ( SONG - this.singT ) * 6, this.singT * 6 );
			p.headPitch += ( - 0.45 - p.headPitch ) * e;
			p.headPitch += Math.sin( performance.now() * 0.06 ) * 0.04 * e;

		}
		if ( this.mode === 'landed' && ! this.hopping && this.peckT === 0 ) {

			// idle: occasionally glance around
			const t = performance.now() / 1000;
			p.headYaw += Math.sin( t * 0.9 ) * 0.25 * ( Math.sin( t * 0.31 ) > 0.6 ? 1 : 0 ) * 0.1;

		}
		rig.update( dt, p );
		// squeezing through the 30 mm entrance: the bird gets slimmer while it is in the hole
		const sc = 1 - 0.55 * squeeze;
		rig.root.scale.set( sc, sc, 1 );

		// orientation: yaw about Y, pitch about X, plus surface alignment when landed
		const q = this._q;
		if ( this.mode === 'landed' ) {

			const n = this.surfaceNormal;
			const align = new Quaternion().setFromUnitVectors( UP, n );
			const yawQ = new Quaternion().setFromAxisAngle( UP, this.yaw );
			q.copy( align ).multiply( yawQ );

		} else {

			q.setFromEuler( new Euler( this.mode === 'sleeping' ? 0 : this.pitch, this.yaw, 0, 'YXZ' ) );

		}
		rig.root.quaternion.copy( q );
		rig.root.position.copy( this.pos );
		if ( this.mode === 'landed' || this.mode === 'sleeping' || this.mode === 'inside' ) rig.root.position.addScaledVector( this.surfaceNormal, - 0.0 );
		rig.root.updateMatrixWorld( true );

	}

	// ----- persistence -----

	snapshot() {

		return { pos: this.pos.toArray(), inside: this.mode === 'inside' || this.mode === 'sleeping' };

	}

}
