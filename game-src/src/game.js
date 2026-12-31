// Game orchestrator: owns the renderer, the independent render/physics loop, the camera
// rig and the lifecycle (everything created here is released in dispose()).
import {
	WebGLRenderer, Scene, PerspectiveCamera, Vector3, Quaternion, Euler, MathUtils, Matrix4,
	Sprite, SpriteMaterial, CanvasTexture, Clock, PCFSoftShadowMap, SRGBColorSpace,
} from 'three';
import { LocalFrame } from './geo.js';
import { loadSettings, saveSettings, loadProgress, saveProgress, loadPlacementOverride, QUALITY, DEFAULT_KEYS } from './settings.js';
import { World, GEODATA } from './world.js';
import { Birdhouse, resolvePlacement } from './birdhouse.js';
import { ModelBirdRig } from './birdmodel.js';
import { Player, dirFromYawPitch } from './player.js';
import { FoodManager } from './food.js';
import { Atmosphere } from './sky.js';
import { GameAudio } from './audio.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { PlacementEditor } from './editor.js';

const clamp = MathUtils.clamp;
const UP_V = new Vector3( 0, 1, 0 );

function ringTexture() {

	const c = document.createElement( 'canvas' );
	c.width = c.height = 64;
	const g = c.getContext( '2d' );
	g.strokeStyle = '#ffd84a';
	g.lineWidth = 6;
	g.beginPath();
	g.arc( 32, 32, 22, 0, Math.PI * 2 );
	g.stroke();
	g.fillStyle = 'rgba(255,216,74,.9)';
	g.beginPath();
	g.arc( 32, 32, 5, 0, Math.PI * 2 );
	g.fill();
	return new CanvasTexture( c );

}

export class Game {

	constructor( container, opts = {} ) {

		this.container = container;
		this.opts = opts;
		this.emit = opts.emit || ( () => {} );
		this.config = JSON.parse( JSON.stringify( opts.birdhouseConfig ) );
		this.settings = loadSettings();
		this.progress = loadProgress();
		this.state = 'loading'; // loading | ready | playing | paused
		this.disposed = false;
		this.devMode = !! opts.dev;
		this.camBlend = this.settings.cameraMode === 'first' ? 0 : 1;
		this.time = 0;
		this._raf = 0;
		this._saveTimer = 0;
		this._statTimer = 0;
		this.spawned = false;
		this.placementStart = 0;

		if ( getComputedStyle( container ).position === 'static' ) container.style.position = 'relative';
		container.style.overflow = 'hidden';
		container.style.background = '#0b1118';

		const quality = this.quality = QUALITY[ this.settings.quality ] || QUALITY.medium;
		const canvas = document.createElement( 'canvas' );
		canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none';
		canvas.tabIndex = 0;
		container.appendChild( canvas );
		this.renderer = new WebGLRenderer( { canvas, antialias: quality.antialias, powerPreference: 'high-performance', logarithmicDepthBuffer: true } );
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.shadowMap.enabled = quality.shadows;
		this.renderer.shadowMap.type = PCFSoftShadowMap;
		this.renderer.setPixelRatio( quality.pixelRatio );

		this.scene = new Scene();
		this.camera = new PerspectiveCamera( this.settings.fov, 1, 0.01, 4000 );
		this.scene.add( this.camera );
		this.frame = new LocalFrame( this.config.location.lat, this.config.location.lon, this.config.localOrigin?.ellipsoidHeightM ?? 589 );

		this.atmosphere = new Atmosphere( this.scene, this.renderer, {
			lat: this.config.location.lat, lon: this.config.location.lon,
			shadowSize: quality.shadowSize, shadows: quality.shadows, renderDistance: this.settings.renderDistance,
		} );
		this.atmosphere.setTime( this.settings.timeOfDay );

		this.world = new World( {
			scene: this.scene, camera: this.camera, renderer: this.renderer, frame: this.frame, quality,
			onStatus: ( k, msg ) => this._onWorldStatus( k, msg ),
			urls: opts.cityUrls || { json: 'city/city.json', bin: 'city/city.bin.gz' }, season: this.settings.season,
		} );
		this.birdhouse = new Birdhouse( this.config );
		this.birdhouse.group.visible = false;
		this.scene.add( this.birdhouse.group );

		this.rig = new ModelBirdRig();
		this.rig.root.visible = false;
		this.scene.add( this.rig.root );

		this.input = new Input( canvas, () => this.settings.keys, {
			onLockChange: locked => this._onLockChange( locked ),
			alwaysListen: false,
		} );
		this.audio = new GameAudio();
		this.audio.volume = this.settings.volume;

		this.food = new FoodManager( { scene: this.scene, world: this.world, frame: this.frame, config: this.config, quality, onStatus: ( k, m ) => this._onWorldStatus( k, m ) } );
		this.hud = new Hud( container, {
			frame: this.frame, houseLatLon: this.config.location, attribution: GEODATA.attribution,
		} );
		this.hud.setVisible( this.settings.hud, this.settings.minimap );
		// phones / tablets: on-screen stick and buttons instead of keyboard + pointer lock
		this.touchMode = isTouchDevice();
		if ( this.touchMode ) {

			this.touch = new TouchControls( container, this.input, {
				onPause: () => this.pause(), onCamera: () => this.toggleCamera(), getTurbo: () => this.player?.turbo ?? 0,
				getMode: () => this.player?.mode, getPitch: () => this.player?.lookPitch ?? 0,
				sensitivity: () => this.settings.mouseSensitivity, invertY: () => this.settings.invertY, onMessage: m => this.hud.toast( m ),
			} );
			this.hud.setTouch( true );

		}

		this.player = new Player( {
			rig: this.rig, world: this.world, birdhouse: this.birdhouse, input: this.input, settings: this.settings, food: this.food,
			events: {
				onCollect: item => {

					this.hud.toast( item.kind === 'worm' ? 'Worm caught!' : item.kind === 'caterpillar' ? 'Caterpillar caught!' : 'Insect caught!' );
					this.audio.chime( 'collect' );
					this.progress.collectedTotal ++;

				},
				onDeliver: n => {

					this.progress.delivered += n;
					this.hud.toast( `Delivered ${n} food to the nest!  (${this.progress.delivered} total)` );
					this.audio.chime( 'deliver' );
					this._saveProgress();

				},
				onEat: () => {

					this.hud.toast( `Worm eaten!  Turbo ${Math.round( this.player.turbo )} s – hold ${this._keyLabel( this.settings.keys.turbo )}` );
					this.audio.chime( 'collect' );
					this.progress.collectedTotal ++;

				},
				onSing: pos => {

					this.audio.song();
					const o = this.world.office;
					const r = o ? o.hearSong( pos ) : null;
					if ( r === 'woken' ) this.hud.toast( 'He heard you!  He is opening the window', 3500 );
					else if ( r === 'counted' ) this.hud.toast( o.songCount === 1 ? '♪  Someone in the office looks up…' : '♪  He is listening – once more!' );

				},
				onEnterHouse: () => this.hud.toast( 'Home sweet home' ),
				onLeaveHouse: () => {},
			},
		} );
		this.player.energy = this.progress.energy;

		// house marker (H): screen-space ring that stays visible at any distance
		this.markerTex = ringTexture();
		this.marker = new Sprite( new SpriteMaterial( { map: this.markerTex, depthTest: false, transparent: true, sizeAttenuation: false, fog: false } ) );
		this.marker.scale.setScalar( 0.05 );
		this.marker.renderOrder = 999;
		this.marker.visible = false;
		this.scene.add( this.marker );

		this.editor = new PlacementEditor( this );

		this._ro = new ResizeObserver( () => this._resize() );
		this._ro.observe( container );
		this._resize();
		this.clock = new Clock();

		this.hud.setLoading( 'Streaming swisstopo 3D terrain, buildings and trees around the birdhouse…' );
		this._raf = requestAnimationFrame( () => this._loop() );
		window.addEventListener( 'beforeunload', this._onUnload = () => this._saveProgress() );
		document.addEventListener( 'visibilitychange', this._onVis = () => {

			if ( document.hidden && this.state === 'playing' ) this.pause();

		} );

	}

	// ----- lifecycle helpers -----

	get canvas() {

		return this.renderer.domElement;

	}

	_resize() {

		if ( this.disposed ) return;
		const w = Math.max( 2, this.container.clientWidth ), h = Math.max( 2, this.container.clientHeight );
		this.renderer.setSize( w, h, false );
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.world.resize();

	}

	_hookTrees() {

		if ( this.world.trees && this.player.trees !== this.world.trees ) {

			this.player.trees = this.world.trees;
			this.food.trees = this.world.trees;

		}

	}

	_applyNight() {

		const el = this.atmosphere.elevation / ( Math.PI / 180 );
		const night = 1 - Math.min( 1, Math.max( 0, ( el + 7 ) / 9 ) );
		this.world.setNight( night );

	}

	_onWorldStatus( kind, msg ) {

		if ( kind === 'error' ) {

			this.emit( 'error', { message: msg } );
			this.hud.setLoading( 'Could not load the city: ' + msg );
			return;

		}

		if ( kind === 'test-environment' ) {

			this.hud.setTestBanner( 'TEST ENVIRONMENT – the real swisstopo geodata could not be loaded (' + msg + '). This is NOT Bern.' );
			this.emit( 'warning', { kind, message: msg } );

		}

	}

	_onLockChange( locked ) {

		if ( this.disposed ) return;
		if ( locked ) {

			if ( this.state === 'paused' || this.state === 'ready' ) this.state = 'playing';
			this.audio.start();
			this.audio.resume();
			this.emit( 'resumed', {} );

		} else if ( this.state === 'playing' ) {

			this.state = 'paused';
			this.audio.suspend();
			this._saveProgress();
			this.emit( 'paused', {} );

		}

	}

	// ----- public controls -----

	/** Must be called from a user gesture (click) so pointer lock / audio are allowed. */
	start() {

		if ( this.state === 'loading' ) return false;
		this.canvas.focus();
		if ( this.touchMode ) {

			// no pointer lock on a touch screen: play with the overlay (full screen where the browser allows it, else the page's own)
			this._goFullscreen();
			this.input.touchActive = true;
			this.touch.show( true );
			this._onLockChange( true );
			return true;

		}
		this.input.lock();
		this.audio.start();
		return true;

	}

	pause() {

		if ( this.touchMode ) {

			this.input.touchActive = false;
			this.touch.show( false );
			this._onLockChange( false );
			return;

		}
		this.input.unlock();

	}

	/** phones: fullscreen and landscape where the browser allows it (Android; iPhone Safari has no element fullscreen) */
	_goFullscreen() {

		const el = this.container.parentElement || this.container;
		if ( document.fullscreenElement || ! el.requestFullscreen ) return;
		try {

			el.requestFullscreen( { navigationUI: 'hide' } ).then( () => screen.orientation?.lock?.( 'landscape' ).catch( () => {} ) ).catch( () => {} );

		} catch ( e ) { /* not allowed */ }

	}

	toggleCamera() {

		this.setSettings( { cameraMode: this.settings.cameraMode === 'first' ? 'third' : 'first' } );

	}

	setSettings( patch ) {

		Object.assign( this.settings, patch );
		if ( patch.keys ) this.settings.keys = { ...DEFAULT_KEYS, ...patch.keys };
		saveSettings( this.settings );
		if ( 'fov' in patch ) {

			this.camera.fov = this.settings.fov;
			this.camera.updateProjectionMatrix();

		}
		if ( 'quality' in patch ) {

			const q = this.quality = QUALITY[ this.settings.quality ] || QUALITY.medium;
			this.renderer.setPixelRatio( q.pixelRatio );
			this.renderer.shadowMap.enabled = q.shadows;
			this.atmosphere.setShadows( q.shadows, q.shadowSize );
			this.world.setErrorTarget( q );
			this.food.setQuality( q );
			this._resize();

		}
		if ( 'volume' in patch ) this.audio.setVolume( this.settings.volume );
		if ( 'hud' in patch || 'minimap' in patch ) this.hud.setVisible( this.settings.hud, this.settings.minimap );
		if ( 'timeOfDay' in patch ) this.atmosphere.setTime( this.settings.timeOfDay );
		if ( 'season' in patch ) this.world.setSeason( this.settings.season );
		if ( 'showMarker' in patch ) this.marker.visible = !! this.settings.showMarker && this.spawned;
		if ( 'renderDistance' in patch && this.scene.fog ) this.scene.fog.density = 1 / ( this.settings.renderDistance * 0.9 );
		this.emit( 'settings', { settings: this.settings } );
		return this.settings;

	}

	setDevMode( on ) {

		this.devMode = !! on;
		if ( this.devMode ) {

			if ( this.spawned ) this.editor.enable();

		} else this.editor.disable();

	}

	// ----- birdhouse management -----

	rebuildBirdhouse() {

		const old = this.birdhouse;
		const pos = old.group.position.clone(), q = old.group.quaternion.clone();
		this.scene.remove( old.group );
		old.dispose();
		this.birdhouse = new Birdhouse( this.config );
		this.scene.add( this.birdhouse.group );
		this.birdhouse.setTransform( pos, q );
		this.player.birdhouse = this.birdhouse;
		this.afterBirdhouseMoved();

	}

	afterBirdhouseMoved() {

		const e = this.birdhouse.entranceWorld;
		this.marker.position.copy( e );

	}

	_tryFinishSetup() {

		const w = this.world;
		if ( ! w.ready ) {

			this.hud.setLoading( w.loadStatus || 'Loading…' );

			return;

		}
		if ( ! this.placementStart ) this.placementStart = performance.now();
		const override = loadPlacementOverride();
		const placement = resolvePlacement( this.config, w, this.frame, override );
		const waited = performance.now() - this.placementStart;
		// wait a little for the building tiles so we can snap to the real facade
		const needSnap = ! override && ! this.config.placementOverride && this.config.mounting.snapToFacade !== false && ! w.testMode;
		if ( needSnap && ! placement.snapped && waited < 0 ) {

			const t = w.tilesLoaded;
			this.hud.setLoading( `Locating the facade… building tiles ${t.buildings}` );
			return;

		}
		this.birdhouse.setTransform( placement.position, placement.quaternion );
		this.birdhouse.group.visible = true;
		if ( placement.office && this.config.office?.enabled !== false ) this.world.attachOffice( placement.office.position, placement.office.quaternion );
		if ( ! this._camHouse ) {

			this._camHouse = true;
			this.world.addCameraRoot?.( this.birdhouse.group ); // the chase camera keeps out of the box's boards too

		} else this.world._camSet = null; // re-collected (the office may have been attached)
		this.placementInfo = placement.info;
		console.info( '[birdgame]', placement.info, w.testMode ? '(TEST ENVIRONMENT)' : '' );
		this.afterBirdhouseMoved();
		this.marker.visible = !! this.settings.showMarker;

		const saved = this.progress.lastState;
		const wantInside = this.settings.startInBirdhouse !== false || ! saved || saved.inside || Math.hypot( saved.pos[ 0 ] - placement.position.x, saved.pos[ 2 ] - placement.position.z ) > 1500;
		this.rig.root.visible = true;
		if ( wantInside ) this.player.spawnAtEntrance();
		else this.player.spawnNear( saved.pos );
		this.spawned = true;
		this.state = 'ready';
		this.hud.setLoading( '', true );
		this.emit( 'ready', { info: placement.info, testEnvironment: w.testMode, snapped: placement.snapped, touch: this.touchMode } );
		this.emit( 'settings', { settings: this.settings } );
		if ( this.devMode ) this.editor.enable();

	}

	// ----- per frame -----

	_loop() {

		if ( this.disposed ) return;
		this._raf = requestAnimationFrame( () => this._loop() );
		const dt = Math.min( 0.05, this.clock.getDelta() );
		this.time += dt;

		if ( ! this.spawned ) {

			// while the city loads, show it from above the birdhouse
			this.camera.position.set( 30, this.world.groundY + 40, 60 );
			this.camera.lookAt( 0, this.world.groundY + 10, 0 );
			this.camera.updateMatrixWorld( true );
			this.world.update( dt, this.camera.position );
			this._applyNight();
			this._tryFinishSetup();
			this.atmosphere.update( this.camera.position );
			this.renderer.render( this.scene, this.camera );
			return;

		}

		const playing = this.state === 'playing';
		if ( playing ) this._handleActions();
		if ( playing ) this.touch?.update( dt );
		if ( this.editor.active ) {

			this.editor.update( dt );

		} else if ( playing ) {

			this.player.update( dt );
			this.world.office?.update( dt, this.camera.position, this.player.pos );
			this.food.update( dt, this.player.pos );
			this._autoSave( dt );

		} else {

			this.food.update( dt * 0.0, this.player.pos );

		}
		if ( ! this.editor.active ) this._updateCamera( dt );
		this.birdhouse.update?.( dt ); // the Pi's blinking LED
		this._hookTrees();
		this.world.update( dt, this.editor.active ? this.camera.position : this.player.pos );
		this.atmosphere.update( this.editor.active ? this.camera.position : this.player.pos );
		this._applyNight();

		const p = this.player;
		if ( playing && ! this.editor.active ) {

			this.audio.update( dt, {
				speed: p.speed, flapping: p.flapping, flapHz: p.pose.flapHz,
				listener: this.camera.position,
				forward: new Vector3( 0, 0, - 1 ).applyQuaternion( this.camera.quaternion ),
				up: new Vector3( 0, 1, 0 ).applyQuaternion( this.camera.quaternion ),
				indoors: p.mode === 'inside' || p.mode === 'sleeping',
			} );
			if ( p.message ) {

				this.hud.toast( p.message );
				p.message = null;

			}

		}
		const hp = this.editor.active ? this.camera.position : p.pos, w = this.world;
		const moving = ! this.editor.active && ( p.mode === 'flying' || p.mode === 'landing' );
		this.hud.update( {
			camMode: this.settings.cameraMode, carry: p.carrying, delivered: this.progress.delivered, energy: p.energy, stamina: p.stamina, turbo: p.turbo, flapCharge: p.flapCharge, flapLocked: p._flapLocked, turboOn: p.turboOn,
			agl: w.terrain ? hp.y - this._groundBelow( hp ) : undefined,
			asl: w.city?.region ? hp.y - w.city.region.verticalOffset : undefined,
			speed: moving ? p.vel.length() : 0, vSpeed: moving ? p.vel.y : 0,
			playerPos: hp,
			headingYaw: this.editor.active ? this.editor.camYaw : ( p.mode === 'flying' ? p.yaw : p.lookYaw ),
			housePos: this.birdhouse.group.position, groundY: this.world.groundY, hint: this._hint(),
		}, performance.now() );

		this._statTimer += dt;
		if ( this._statTimer > 1 ) {

			this._statTimer = 0;
			this.emit( 'stats', { delivered: this.progress.delivered, carrying: p.carrying, mode: p.mode, fps: Math.round( 1 / Math.max( dt, 1e-3 ) ) } );

		}
		this.input.endFrame();
		this.renderer.render( this.scene, this.camera );

	}

	_hint() {

		const p = this.player;
		if ( this.state !== 'playing' || this.editor.active ) return '';
		if ( p.hint ) return this.touchMode ? p.hint.replace( /^E:/, 'Land:' ).replace( 'press any movement key', 'move the stick' ) : p.hint;
		const k = this.settings.keys;
		// on a touch screen the buttons' names instead of the keys
		const TOUCH = { [ k.flap ]: 'Flap', [ k.interact ]: 'Land', [ k.catchFood ]: 'Food', [ k.turbo ]: 'Turbo', [ k.sing ]: 'Sing' };
		const label = c => this.touchMode ? ( TOUCH[ c ] || 'stick' ) : this._keyLabel( c );
		const wasd = this.touchMode ? 'stick' : `${label( k.forward )}${label( k.left )}${label( k.back )}${label( k.right )}`;
		const o = this.world.office;
		if ( o && o.windowState === 'closed' && p.mode !== 'inside' && p.mode !== 'sleeping' && o.distanceTo( p.pos ) < 6 ) return `${label( k.sing )}: sing – three times, and the man in the office may open the window`;
		if ( p.mode === 'flying' ) {

			const turbo = p.turbo > 0 ? ` · ${label( k.turbo )}: turbo (${Math.ceil( p.turbo )} s)` : '';
			const nf = this.food.nearest( p.pos );
			if ( nf && nf.distance < 25 ) return `Food nearby (${nf.distance.toFixed( 0 )} m) – ${label( k.interact )} to land, ${label( k.catchFood )} to catch${turbo}`;
			if ( this.touchMode ) return `Flap: flap up · stick: steer, + Flap forward: fly forward · Land: land${turbo}`;
			return `${label( k.flap )}: flap up · ${label( k.flap )} + ${wasd}: flap that way · ${label( k.interact )}: land${turbo}`;

		}
		if ( p.mode === 'landed' ) {

			const nf = this.food.nearest( p.pos, [ 'worm', 'caterpillar' ] );
			if ( nf && nf.distance < 0.3 ) return `${label( k.catchFood )}: ${nf.item.kind === 'worm' ? 'eat the worm (turbo)' : 'catch the ' + nf.item.kind}`;
			return `${wasd}: hop · ${label( k.flap )}: take off · ${label( k.sing )}: sing`;

		}
		return '';

	}

	_keyLabel( c ) {

		return ( c || '' ).replace( 'Key', '' ).replace( 'Digit', '' ).replace( 'ShiftLeft', 'Shift' ).replace( 'ShiftRight', 'Shift' );

	}

	_handleActions() {

		const inp = this.input;
		if ( inp.pressed( 'camera' ) ) this.toggleCamera();
		if ( inp.pressed( 'marker' ) ) this.setSettings( { showMarker: ! this.settings.showMarker } );
		const w = inp.consumeWheel();
		if ( w ) this.setSettings( { thirdPersonDistance: clamp( this.settings.thirdPersonDistance + w * 0.08, 0.25, 3 ) } );

	}

	_updateCamera( dt ) {

		const p = this.player;
		const cam = this.camera;
		const want = this.settings.cameraMode === 'first' ? 0 : 1;
		this.camBlend += clamp( want - this.camBlend, - dt / 0.35, dt / 0.35 );
		const blend = this.camBlend * this.camBlend * ( 3 - 2 * this.camBlend );

		// view direction: the mouse aim (responsive) in flight, the head direction otherwise
		const yaw = p.lookYaw, pitch = p.lookPitch;
		const look = dirFromYawPitch( yaw, pitch );
		const target = p.pos.clone();
		target.y += 0.025;

		// first-person position: at the eyes
		const head = this.rig.headWorld( new Vector3() );
		const fpPos = head.clone().addScaledVector( look, 0.012 );
		fpPos.y += 0.006;
		if ( p.mode === 'flying' && p.flapping ) fpPos.y += Math.sin( this.time * 60 ) * 0.0006; // faint wing-beat bob

		// third-person: orbit behind the bird, shortened by obstacles
		const dist = this.settings.thirdPersonDistance;
		const tpDir = look.clone().negate();
		const probeFrom = target.clone();
		const inBox = p.mode === 'inside' || p.mode === 'sleeping';
		// free distance behind the bird (buildings, terrain, everything drawn near the box, trains, the birdhouse), keeping 8 cm from it
		const free = ( dir ) => {

			let f = dist;
			const h = this.world.cameraRay ? this.world.cameraRay( probeFrom, dir, dist + 0.1 ) : this.world.raycast( probeFrom, dir, dist + 0.1, [ 'terrain', 'buildings' ] )?.distance;
			if ( h != null ) f = Math.min( f, h - 0.08 );
			const hh = this._houseRay( probeFrom, dir, dist + 0.1 );
			if ( hh !== null ) f = Math.min( f, hh - 0.03 );
			return f;

		};
		let d = free( tpDir );
		let swing = 0;
		this._camSwing = this._camSwing || 0;
		if ( ! inBox && d < 0.3 ) {

			// back against a wall (perched on a facade, hovering at a window): there is no room behind the bird, so the camera would
			// sit in its back or in the wall. Swing it up and to the sides instead, keeping the one with the most room.
			const side = new Vector3( - tpDir.z, 0, tpDir.x ).normalize();
			let bestD = d, bestDir = null;
			for ( const [ up, sd ] of [ [ 0.6, 0 ], [ 1.2, 0 ], [ 0.5, 0.8 ], [ 0.5, - 0.8 ], [ 2.5, 0 ], [ 0.2, 1.4 ], [ 0.2, - 1.4 ] ] ) {

				const c = tpDir.clone().addScaledVector( UP_V, up ).addScaledVector( side, sd ).normalize();
				const f = free( c );
				if ( f > bestD + 0.05 ) {

					bestD = f; bestDir = c;

				}

			}
			if ( bestDir ) {

				tpDir.copy( bestDir );
				d = bestD;
				swing = 1;

			}

		}
		this._camSwing += clamp( swing - this._camSwing, - dt / 0.4, dt / 0.4 );
		d = Math.max( 0.02, d );
		if ( inBox ) {

			// inside the 17 cm box the chase camera would end up in the bird's own tail: lift it above and behind instead,
			// keeping a clear 12 cm from the bird and 3 cm from every wall
			const need = 0.12;
			let avail = ( this._houseRay( probeFrom, tpDir, dist + 0.1 ) ?? dist ) - 0.03;
			if ( avail < need ) {

				tpDir.y += 0.9;
				tpDir.normalize();
				avail = ( this._houseRay( probeFrom, tpDir, dist + 0.1 ) ?? dist ) - 0.03;

			}
			d = MathUtils.clamp( avail, 0.07, dist );

		}
		const tpPos = target.clone().addScaledVector( tpDir, d );
		if ( ! inBox ) tpPos.y += 0.06 * Math.min( 1, d / dist );

		// never let the chase camera sink into the terrain
		const floor = this.world.terrain ? this.world.surfaceY( tpPos.x, tpPos.z, tpPos.y ) : null;
		if ( floor !== null && tpPos.y < floor + 0.04 ) tpPos.y = floor + 0.04;
		const desired = fpPos.clone().lerp( tpPos, blend );
		if ( this._camInit && blend > 0.99 ) {

			cam.position.lerp( desired, 1 - Math.exp( - dt * 16 ) );

		} else {

			cam.position.copy( desired );

		}
		this._camInit = true;
		if ( ! inBox && blend > 0.3 ) this._clearCamera( cam.position, target );

		let q = new Quaternion().setFromEuler( new Euler( pitch, yaw, 0, 'YXZ' ) );
		if ( inBox && blend > 0.01 ) {

			// the lifted camera looks at the bird
			const m = new Matrix4().lookAt( tpPos, target.clone().addScaledVector( look, 0.02 ), new Vector3( 0, 1, 0 ) );
			q = q.slerp( new Quaternion().setFromRotationMatrix( m ), blend );

		}
		if ( ! inBox && this._camSwing > 0.01 && blend > 0.01 ) {

			// swung camera (no room behind the bird): look at the bird and a little past it
			const m = new Matrix4().lookAt( cam.position, target.clone().addScaledVector( look, 0.25 ), UP_V );
			q = q.slerp( new Quaternion().setFromRotationMatrix( m ), this._camSwing * blend );

		}
		// bank the first-person view with the bird
		if ( p.mode === 'flying' ) q.multiply( new Quaternion().setFromAxisAngle( new Vector3( 0, 0, 1 ), - p.roll * 0.35 * ( 1 - blend ) ) );
		cam.quaternion.slerp( q, 1 - Math.exp( - dt * 22 ) );
		cam.fov = this.settings.fov;
		cam.near = inBox ? 0.004 : 0.01;
		this.rig.root.visible = blend > 0.12;
		if ( p.mode === 'sleeping' ) cam.fov = this.settings.fov * 0.85;
		cam.updateProjectionMatrix();
		cam.updateMatrixWorld( true );

	}

	/**
	 * The smoothed chase camera lags behind the bird and can cut through a corner or a wall on its way. After smoothing: the line of
	 * sight from the bird must not pass through anything drawn (buildings, terrain, cars, hedges, the office, fences, the park's
	 * furniture, trunks, trains, the birdhouse: World.cameraRay, both faces), and the lens keeps CAM_CLEAR from every such surface
	 * (World.cameraClearance), so the near plane (1 cm; its corners reach 1.8 cm) never cuts into an object.
	 */
	_clearCamera( pos, target ) {

		const w = this.world, CAM_CLEAR = 0.045;
		const to = this._ct || ( this._ct = new Vector3() );
		const sight = () => {

			to.copy( pos ).sub( target );
			const L = to.length();
			if ( L < 1e-4 ) return;
			to.divideScalar( L );
			const h = w.cameraRay ? w.cameraRay( target, to, L + CAM_CLEAR ) : w.raycast( target, to, L + 0.04, [ 'terrain', 'buildings' ] )?.distance;
			if ( h != null ) pos.copy( target ).addScaledVector( to, Math.max( 0.015, h - CAM_CLEAR ) );

		};
		sight();
		// keep the lens off the building surfaces; that push can cross a thin part or a corner, so the line of sight is checked once more
		if ( w.pushOut?.( pos, 0.03 ) ) sight();
		// in a corner or a slot the lens can still be closer to a surface than the near plane: pull it in towards the bird until it
		// is clear. The bird itself keeps 3 cm off the collision surfaces but can be closer to what is drawn (in under a hedge, beside
		// a car's mirror): then the lens needs only a little less than the bird has.
		const clear = ( p, away ) => w.cameraClearance ? w.cameraClearance( p, CAM_CLEAR, away ) : ( w._closest?.( p, 0.018 ) ? 0 : CAM_CLEAR );
		if ( clear( pos ) < CAM_CLEAR - 1e-4 ) {

			const need = Math.max( 0.012, Math.min( CAM_CLEAR, clear( target ) - 0.002 ) );
			const a = this._ca || ( this._ca = new Vector3() );
			let lo = 0, hi = 1;
			for ( let k = 0; k < 7; k ++ ) {

				const m = ( lo + hi ) / 2;
				a.lerpVectors( target, pos, m );
				if ( clear( a ) < need ) hi = m; else lo = m;

			}
			pos.lerpVectors( target, pos, lo );
			// the bird itself hugs a drawn surface (a window ledge in front of the collision wall): there is no clear spot on the line to
			// it, so step the lens away from the nearest surface instead (a few times, for corners), keeping the bird in sight
			const away = this._caw || ( this._caw = new Vector3() );
			for ( let k = 0; k < 3; k ++ ) {

				const c = clear( pos, away );
				if ( c >= 0.02 || away.lengthSq() < 1e-10 ) break;
				pos.addScaledVector( away.normalize(), 0.03 - c );

			}

		}
		const floor = this.world.terrain ? this.world.surfaceY( pos.x, pos.z, pos.y ) : null;
		if ( floor !== null && pos.y < floor + 0.03 ) pos.y = floor + 0.03;

	}

	/** the ground under a point (terrain, streets, the yard, the park on the station roof; not roofs or trees): for the altitude */
	_groundBelow( p ) {

		const w = this.world;
		let g = w.surfaceY( p.x, p.z, p.y );
		const t = w.placeTop ? w.placeTop( p.x, p.z ) : - Infinity;
		if ( t > g && t < p.y + 0.3 ) g = t;
		return g;

	}

	_houseRay( origin, dir, far ) {

		const rc = this.world.raycaster;
		rc.set( origin, dir );
		rc.far = far;
		const hits = rc.intersectObject( this.birdhouse.group, true );
		return hits.length ? hits[ 0 ].distance : null;

	}

	_autoSave( dt ) {

		this._saveTimer += dt;
		if ( this._saveTimer > 6 ) {

			this._saveTimer = 0;
			this._saveProgress();

		}

	}

	_saveProgress() {

		if ( ! this.spawned ) return;
		this.progress.energy = this.player.energy;
		this.progress.lastState = this.player.snapshot();
		saveProgress( this.progress );

	}

	// ----- teardown -----

	dispose() {

		if ( this.disposed ) return;
		this.disposed = true;
		cancelAnimationFrame( this._raf );
		this._saveProgress();
		window.removeEventListener( 'beforeunload', this._onUnload );
		document.removeEventListener( 'visibilitychange', this._onVis );
		this._ro.disconnect();
		this.editor.dispose();
		this.input.dispose();
		this.touch?.dispose();
		this.audio.dispose();
		this.hud.dispose();
		this.food.dispose();
		this.world.dispose();
		this.atmosphere.dispose();
		this.birdhouse.dispose();
		this.rig.dispose();
		this.markerTex.dispose();
		this.marker.material.dispose();
		this.scene.traverse( o => {

			if ( o.geometry ) o.geometry.dispose?.();

		} );
		this.renderer.dispose();
		this.renderer.forceContextLoss();
		this.renderer.domElement.remove();
		this.emit( 'disposed', {} );

	}

}
