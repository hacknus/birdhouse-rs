// Developer-only birdhouse placement editor (enable with ?dev=1 on the game page, or
// BirdGame.setDevMode(true)). Fly a free camera around the building, click the exterior
// wall (ray-cast against the real building mesh), fine-tune, then export / save the JSON.
import { Vector3, Quaternion, Matrix4, Euler } from 'three';
import { LocalFrame, wgs84ToLv95 } from './geo.js';
import { savePlacementOverride } from './settings.js';

const deg = Math.PI / 180;

export class PlacementEditor {

	constructor( game ) {

		this.game = game;
		this.active = false;
		this.base = null; // { point, normal }
		this.edit = { right: 0, up: 0, out: 0, yaw: 0, pitch: 0, roll: 0 };
		this.camYaw = 0;
		this.camPitch = 0;
		this.speed = 6;
		this.panel = null;
		this._onClick = e => {

			if ( ! this.active || ! this.game.input.locked || e.button !== 0 ) return;
			this.pick();

		};
		game.renderer.domElement.addEventListener( 'mousedown', this._onClick );

	}

	enable() {

		if ( this.active ) return;
		const g = this.game;
		this.active = true;
		g.player.rig.setVisible( false );
		this.camYaw = g.player.lookYaw;
		this.camPitch = 0;
		const house = g.birdhouse.group.position;
		g.camera.position.copy( house ).addScaledVector( g.birdhouse.outwardWorld, 4 );
		g.hud.setCrosshair( true );
		this._buildPanel();
		// start from the current transform so the editor is non-destructive
		const q = g.birdhouse.group.quaternion;
		const n = g.birdhouse.outwardWorld;
		this.base = { point: g.birdhouse.group.position.clone(), normal: n.clone() };
		this.edit = { right: 0, up: 0, out: 0, yaw: 0, pitch: 0, roll: 0 };
		void q;
		this.refreshPanel();
		g.hud.toast( 'Placement editor: click the facade to place the birdhouse', 3500 );

	}

	disable() {

		if ( ! this.active ) return;
		this.active = false;
		this.game.player.rig.setVisible( true );
		this.game.hud.setCrosshair( false );
		this.game.hud.devInfo( '' );
		this.panel?.remove();
		this.panel = null;

	}

	update( dt ) {

		if ( ! this.active ) return;
		const g = this.game, inp = g.input, cam = g.camera;
		const { dx, dy } = inp.consumeMouse();
		this.camYaw -= dx * 0.0022;
		this.camPitch = Math.max( - 1.5, Math.min( 1.5, this.camPitch - dy * 0.0022 ) );
		cam.quaternion.setFromEuler( new Euler( this.camPitch, this.camYaw, 0, 'YXZ' ) );
		const k = inp.down;
		const f = ( k.has( 'KeyW' ) ? 1 : 0 ) - ( k.has( 'KeyS' ) ? 1 : 0 );
		const r = ( k.has( 'KeyD' ) ? 1 : 0 ) - ( k.has( 'KeyA' ) ? 1 : 0 );
		const u = ( k.has( 'KeyE' ) || k.has( 'Space' ) ? 1 : 0 ) - ( k.has( 'KeyQ' ) || k.has( 'ControlLeft' ) ? 1 : 0 );
		const v = new Vector3( r, u, - f );
		if ( v.lengthSq() > 0 ) {

			v.normalize();
			const sp = this.speed * ( k.has( 'ShiftLeft' ) ? 3 : 0.5 );
			const dir = v.clone().applyQuaternion( cam.quaternion );
			cam.position.addScaledVector( dir, sp * dt );

		}
		g.hud.devInfo( 'EDITOR  WASD fly · Q/E down/up · Shift fast · click wall = place' );

	}

	pick() {

		const g = this.game;
		const dir = new Vector3( 0, 0, - 1 ).applyQuaternion( g.camera.quaternion );
		const hit = g.world.raycast( g.camera.position.clone(), dir, 400, [ 'buildings' ] );
		if ( ! hit ) {

			g.hud.toast( 'No building surface under the crosshair' );
			return;

		}
		const n = hit.normal.clone();
		const horizontal = Math.abs( n.y ) < 0.5;
		if ( ! horizontal ) {

			g.hud.toast( 'That is a roof / ground surface – aim at a vertical wall' );
			return;

		}
		n.y = 0;
		n.normalize();
		this.base = { point: hit.point.clone(), normal: n };
		this.edit.right = this.edit.up = this.edit.out = 0;
		this.apply();
		this.refreshPanel();

	}

	transform() {

		const { point, normal } = this.base;
		const up = new Vector3( 0, 1, 0 );
		const right = new Vector3().crossVectors( up, normal ).normalize();
		const e = this.edit;
		const pos = point.clone().addScaledVector( right, e.right ).addScaledVector( up, e.up ).addScaledVector( normal, e.out );
		const q = new Quaternion().setFromRotationMatrix( new Matrix4().makeBasis( right, up, normal ) );
		q.multiply( new Quaternion().setFromEuler( new Euler( e.pitch * deg, e.yaw * deg, e.roll * deg, 'YXZ' ) ) );
		return { pos, q };

	}

	apply() {

		const { pos, q } = this.transform();
		this.game.birdhouse.setTransform( pos, q );
		this.game.afterBirdhouseMoved();

	}

	exportJson() {

		const g = this.game;
		const { pos, q } = this.transform();
		const geo = g.frame.localToGeodetic( pos );
		const lv95 = wgs84ToLv95( geo.lat, geo.lon );
		const n = new Vector3( 0, 0, 1 ).applyQuaternion( q );
		const c = g.config;
		const groundAtHouse = g.world.terrainHeight( pos.x, pos.z, pos.y + 50 );
		return {
			schemaVersion: 1,
			exportedAt: new Date().toISOString(),
			location: { lat: +geo.lat.toFixed( 7 ), lon: +geo.lon.toFixed( 7 ) },
			lv95: { e: +lv95.e.toFixed( 2 ), n: +lv95.n.toFixed( 2 ) },
			mounting: {
				...c.mounting,
				entranceAzimuthDeg: +LocalFrame.azimuthOf( n ).toFixed( 2 ),
				heightAboveTerrainM: groundAtHouse !== null ? +( pos.y - groundAtHouse ).toFixed( 2 ) : c.mounting.heightAboveTerrainM,
				heightIsEstimate: false,
				azimuthIsEstimate: false,
				snapToFacade: false,
			},
			dimensions: { ...c.dimensions },
			placementOverride: {
				geodetic: { lat: geo.lat, lon: geo.lon, hEllipsoid: geo.h },
				quaternion: q.toArray(),
				position: pos.toArray(),
				originFrame: { lat: g.frame.lat, lon: g.frame.lon, hEllipsoidM: g.frame.h },
			},
		};

	}

	save() {

		const j = this.exportJson();
		savePlacementOverride( j.placementOverride );
		this.game.hud.toast( 'Placement saved in this browser – it is loaded automatically' );

	}

	_buildPanel() {

		const p = this.panel = document.createElement( 'div' );
		p.style.cssText = 'position:absolute;right:12px;top:12px;width:300px;max-height:92%;overflow:auto;background:rgba(12,18,26,.88);color:#fff;font:12px/1.4 system-ui;padding:10px;border-radius:10px;pointer-events:auto;z-index:5';
		p.innerHTML = `<b style="font-size:14px">Birdhouse placement (dev)</b>
			<div data-k="info" style="margin:6px 0;opacity:.85;white-space:pre"></div>
			<div data-k="fields"></div>
			<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
				<button data-a="save">Save in browser</button><button data-a="copy">Copy JSON</button>
				<button data-a="download">Download JSON</button><button data-a="reset">Reset saved</button></div>
			<div style="opacity:.7;margin-top:6px">Click the wall to set the anchor, then fine-tune. Paste the exported <i>placementOverride</i> into assets/game/birdhouse_config.json to make it permanent.</div>`;
		this.game.container.appendChild( p );
		const fields = p.querySelector( '[data-k="fields"]' );
		const defs = [
			[ 'right', 'offset right (m)', 0.01 ], [ 'up', 'offset up (m)', 0.01 ], [ 'out', 'offset out of wall (m)', 0.005 ],
			[ 'yaw', 'yaw (°)', 1 ], [ 'pitch', 'pitch (°)', 1 ], [ 'roll', 'roll (°)', 1 ],
		];
		for ( const [ key, label, step ] of defs ) {

			const row = document.createElement( 'label' );
			row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin:2px 0';
			row.innerHTML = `<span>${label}</span><input type="number" step="${step}" style="width:90px">`;
			const input = row.querySelector( 'input' );
			input.addEventListener( 'input', () => {

				this.edit[ key ] = parseFloat( input.value ) || 0;
				this.apply();
				this.refreshPanel( true );

			} );
			input.dataset.key = key;
			fields.appendChild( row );

		}
		const dims = [ [ 'widthM', 'width (m)' ], [ 'heightM', 'height (m)' ], [ 'depthM', 'depth (m)' ], [ 'entranceDiameterM', 'entrance Ø (m)' ], [ 'entranceCenterFromBottomM', 'entrance height from bottom (m)' ] ];
		for ( const [ key, label ] of dims ) {

			const row = document.createElement( 'label' );
			row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin:2px 0';
			row.innerHTML = `<span>${label}</span><input type="number" step="0.005" style="width:90px" value="${this.game.config.dimensions[ key ]}">`;
			row.querySelector( 'input' ).addEventListener( 'change', e => {

				const v = parseFloat( e.target.value );
				if ( v > 0 ) {

					this.game.config.dimensions[ key ] = v;
					this.game.rebuildBirdhouse();
					this.apply();

				}

			} );
			fields.appendChild( row );

		}
		p.querySelectorAll( 'button' ).forEach( b => {

			b.style.cssText = 'padding:4px 8px;border-radius:6px;border:0;background:#2e6fda;color:#fff;cursor:pointer';
			b.addEventListener( 'click', async () => {

				const a = b.dataset.a;
				if ( a === 'save' ) this.save();
				else if ( a === 'reset' ) {

					savePlacementOverride( null );
					this.game.hud.toast( 'Saved placement removed (reload to use the config file)' );

				} else {

					const text = JSON.stringify( this.exportJson(), null, 2 );
					if ( a === 'copy' ) {

						try {

							await navigator.clipboard.writeText( text );
							this.game.hud.toast( 'JSON copied' );

						} catch ( e ) {

							console.log( text );
							this.game.hud.toast( 'Clipboard blocked – JSON printed to console' );

						}

					} else {

						const url = URL.createObjectURL( new Blob( [ text ], { type: 'application/json' } ) );
						const el = document.createElement( 'a' );
						el.href = url;
						el.download = 'birdhouse_placement.json';
						el.click();
						setTimeout( () => URL.revokeObjectURL( url ), 1000 );

					}

				}

			} );

		} );

	}

	refreshPanel( keepInputs = false ) {

		if ( ! this.panel ) return;
		if ( ! keepInputs ) {

			for ( const input of this.panel.querySelectorAll( 'input[data-key]' ) ) input.value = ( this.edit[ input.dataset.key ] ?? 0 ).toFixed( 3 );

		}
		const g = this.game;
		const { pos, q } = this.transform();
		const geo = g.frame.localToGeodetic( pos );
		const lv = wgs84ToLv95( geo.lat, geo.lon );
		const n = new Vector3( 0, 0, 1 ).applyQuaternion( q );
		const ground = g.world.terrainHeight( pos.x, pos.z, pos.y + 50 );
		this.panel.querySelector( '[data-k="info"]' ).textContent =
			`WGS84  ${geo.lat.toFixed( 7 )}, ${geo.lon.toFixed( 7 )}\n` +
			`LV95   E ${lv.e.toFixed( 1 )}  N ${lv.n.toFixed( 1 )}\n` +
			`h(ellipsoid) ${geo.h.toFixed( 2 )} m   above terrain ${ground === null ? '?' : ( pos.y - ground ).toFixed( 2 )} m\n` +
			`local  x ${pos.x.toFixed( 3 )}  y ${pos.y.toFixed( 3 )}  z ${pos.z.toFixed( 3 )}\n` +
			`entrance azimuth ${LocalFrame.azimuthOf( n ).toFixed( 1 )}° (true north)`;

	}

	dispose() {

		this.game.renderer.domElement.removeEventListener( 'mousedown', this._onClick );
		this.disable();

	}

}
