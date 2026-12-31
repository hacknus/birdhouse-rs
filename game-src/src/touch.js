// Touch controls for phones and tablets: an on-screen stick (W / A / S / D: hop, and the direction of the wingbeats), buttons for
// flap, turbo, land / perch, catch food and sing, and the view turned by tilting the device (accelerometer / device orientation) or
// by dragging a finger across the free screen.
//
// Tilt steering, held in landscape like a steering wheel: rolling the device turns the view left / right (a turn rate, so the bird can
// turn all the way round without the player turning round), leaning the top away looks down, towards you looks up (relative to how
// the device was held when play started or the tilt was recalibrated).
const D2R = Math.PI / 180;

const CSS = `
.bgt-root{position:absolute;inset:0;pointer-events:none;display:none;font-family:system-ui,-apple-system,Segoe UI,sans-serif;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;z-index:6}
.bgt-root.on{display:block}
.bgt-btn{position:absolute;pointer-events:auto;touch-action:none;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;
	color:#fff;font-weight:600;font-size:12px;line-height:1.1;text-shadow:0 1px 2px rgba(0,0,0,.7);background:rgba(16,24,34,.42);border:2px solid rgba(255,255,255,.5);
	backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);box-shadow:0 2px 8px rgba(0,0,0,.3);transition:background .08s,transform .08s}
.bgt-btn svg{width:46%;height:46%;margin-bottom:1px}
.bgt-btn.down{background:rgba(233,197,43,.55);transform:scale(.94)}
.bgt-btn.dim{opacity:.4}
.bgt-btn.sq{border-radius:12px;font-size:18px}
.bgt-flap{right:16px;bottom:16px;width:92px;height:92px;font-size:14px}
.bgt-turbo{right:122px;bottom:12px;width:62px;height:62px}
.bgt-turbo.ready{border-color:#ffb43c;background:rgba(255,122,26,.35)}
.bgt-food{right:120px;bottom:90px;width:60px;height:60px}
.bgt-land{right:28px;bottom:122px;width:66px;height:66px}
.bgt-sing{right:194px;bottom:84px;width:50px;height:50px;font-size:11px}
.bgt-pause{right:132px;top:10px;width:42px;height:42px}
.bgt-cam{right:132px;top:58px;width:42px;height:42px}
.bgt-tilt{right:132px;top:106px;width:42px;height:42px;font-size:10px}
.bgt-tilt.off{opacity:.45}
.bgt-stick{position:absolute;left:18px;bottom:18px;width:128px;height:128px;border-radius:50%;pointer-events:auto;touch-action:none;
	background:radial-gradient(circle,rgba(255,255,255,.07),rgba(16,24,34,.38));border:2px solid rgba(255,255,255,.4)}
.bgt-knob{position:absolute;left:50%;top:50%;width:54px;height:54px;margin:-27px;border-radius:50%;background:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.8);box-shadow:0 2px 6px rgba(0,0,0,.35)}
.bgt-look{position:absolute;inset:0;pointer-events:auto;touch-action:none}
@media (orientation:portrait){
	.bgt-pause,.bgt-cam,.bgt-tilt{right:auto;left:12px;top:auto}
	.bgt-pause{bottom:212px}.bgt-cam{bottom:260px}.bgt-tilt{bottom:308px}
	.bgt-sing{right:28px;bottom:200px}
}
`;

const ICON = {
	flap: '<svg viewBox="0 0 24 24"><path d="M2 14c4-1 7-4 10-9 1 4 1 7-1 10 3-1 6-1 11 0-4 3-9 5-14 4-2 0-4-2-6-5z" fill="#fff"/></svg>',
	turbo: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6z" fill="#ffd23f"/></svg>',
	land: '<svg viewBox="0 0 24 24"><path d="M12 3v11m-5-4 5 5 5-5M4 20h16" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	food: '<svg viewBox="0 0 24 24"><path d="M4 16c2-6 5 2 8-3s5-6 8-2" stroke="#ffb0a0" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
	sing: '<svg viewBox="0 0 24 24"><path d="M9 18V5l10-2v13" stroke="#fff" stroke-width="2" fill="none"/><circle cx="6.5" cy="18" r="2.5" fill="#fff"/><circle cx="16.5" cy="16" r="2.5" fill="#fff"/></svg>',
};

export function isTouchDevice() {

	try {

		const q = new URLSearchParams( location.search );
		if ( q.has( 'touch' ) ) return q.get( 'touch' ) !== '0';
		return window.matchMedia( '(pointer: coarse)' ).matches && navigator.maxTouchPoints > 0;

	} catch ( e ) {

		return false;

	}

}

export class TouchControls {

	/** input: Input; hooks: { onPause(), onCamera(), getTurbo() -> seconds } */
	constructor( container, input, hooks = {} ) {

		this.input = input;
		this.hooks = hooks;
		this.active = false;
		this.tiltOn = true;
		this.tilt = { have: false, listening: false, roll: 0, lean: 0, neutral: null, lastLean: null };
		this._bound = [];

		const style = document.createElement( 'style' );
		style.textContent = CSS;
		document.head.appendChild( style );
		this.style = style;

		const root = this.root = document.createElement( 'div' );
		root.className = 'bgt-root';
		root.innerHTML = `
			<div class="bgt-look"></div>
			<div class="bgt-stick"><div class="bgt-knob"></div></div>
			<div class="bgt-btn bgt-flap" data-a="flap">${ICON.flap}Flap</div>
			<div class="bgt-btn bgt-turbo dim" data-a="turbo">${ICON.turbo}Turbo</div>
			<div class="bgt-btn bgt-food" data-a="catchFood">${ICON.food}Food</div>
			<div class="bgt-btn bgt-land" data-a="interact">${ICON.land}Land</div>
			<div class="bgt-btn bgt-sing" data-a="sing">${ICON.sing}Sing</div>
			<div class="bgt-btn sq bgt-pause" data-x="pause" aria-label="Pause"><svg viewBox="0 0 24 24" style="width:50%;height:50%"><rect x="5" y="4" width="5" height="16" rx="1" fill="#fff"/><rect x="14" y="4" width="5" height="16" rx="1" fill="#fff"/></svg></div>
			<div class="bgt-btn sq bgt-cam" data-x="cam" aria-label="Camera"><svg viewBox="0 0 24 24" style="width:62%;height:62%"><path d="M3 8h4l2-3h6l2 3h4v11H3z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="#fff" stroke-width="2"/></svg></div>
			<div class="bgt-btn sq bgt-tilt" data-x="tilt" aria-label="Tilt steering">TILT</div>`;
		container.appendChild( root );
		this.q = sel => root.querySelector( sel );

		// action buttons: held while touched (multi-touch: each finger is its own pointer)
		for ( const el of root.querySelectorAll( '[data-a]' ) ) {

			const action = el.dataset.a;
			const up = e => {

				if ( e && el._pid !== undefined && e.pointerId !== el._pid ) return;
				el._pid = undefined;
				el.classList.remove( 'down' );
				this.input.setVirtual( action, false );

			};
			this._on( el, 'pointerdown', e => {

				e.preventDefault();
				el._pid = e.pointerId;
				try { el.setPointerCapture( e.pointerId ); } catch ( err ) { /* old browsers */ }
				el.classList.add( 'down' );
				this.input.setVirtual( action, true );
				navigator.vibrate?.( 8 );

			} );
			this._on( el, 'pointerup', up );
			this._on( el, 'pointercancel', up );
			this._on( el, 'lostpointercapture', up );
			el._release = () => up();

		}
		this._on( this.q( '[data-x="pause"]' ), 'pointerdown', e => {

			e.preventDefault();
			this.hooks.onPause?.();

		} );
		this._on( this.q( '[data-x="cam"]' ), 'pointerdown', e => {

			e.preventDefault();
			this.hooks.onCamera?.();

		} );
		this._on( this.q( '[data-x="tilt"]' ), 'pointerdown', e => {

			e.preventDefault();
			// tap: switch tilt steering off, or on (asking for permission where needed, and recalibrating)
			if ( this.tiltOn && this.tilt.have ) this.setTilt( false );
			else this.setTilt( true );

		} );

		// the stick
		const stick = this.q( '.bgt-stick' ), knob = this.q( '.bgt-knob' );
		this.stick = { x: 0, y: 0, pid: undefined };
		const stickMove = e => {

			const r = stick.getBoundingClientRect();
			const R = r.width / 2;
			let x = ( e.clientX - r.left - R ) / ( R * 0.72 ), y = ( e.clientY - r.top - R ) / ( R * 0.72 );
			const l = Math.hypot( x, y );
			if ( l > 1 ) { x /= l; y /= l; }
			this.stick.x = x;
			this.stick.y = y;
			knob.style.transform = `translate(${( x * R * 0.72 ).toFixed( 1 )}px,${( y * R * 0.72 ).toFixed( 1 )}px)`;
			this._applyStick();

		};
		const stickEnd = e => {

			if ( e && e.pointerId !== this.stick.pid ) return;
			this.stick.pid = undefined;
			this.stick.x = this.stick.y = 0;
			knob.style.transform = '';
			this._applyStick();

		};
		this._on( stick, 'pointerdown', e => {

			e.preventDefault();
			this.stick.pid = e.pointerId;
			try { stick.setPointerCapture( e.pointerId ); } catch ( err ) { /* */ }
			stickMove( e );

		} );
		this._on( stick, 'pointermove', e => {

			if ( e.pointerId === this.stick.pid ) stickMove( e );

		} );
		this._on( stick, 'pointerup', stickEnd );
		this._on( stick, 'pointercancel', stickEnd );
		this._stickEnd = () => stickEnd( { pointerId: this.stick.pid } );

		// drag on the free screen: look around
		const look = this.q( '.bgt-look' );
		this.drag = new Map();
		this._on( look, 'pointerdown', e => {

			e.preventDefault();
			this.drag.set( e.pointerId, { x: e.clientX, y: e.clientY } );
			try { look.setPointerCapture( e.pointerId ); } catch ( err ) { /* */ }

		} );
		this._on( look, 'pointermove', e => {

			const d = this.drag.get( e.pointerId );
			if ( ! d ) return;
			const k = 0.0058 * ( this.hooks.sensitivity?.() ?? 1 );
			this.input.addLook( - ( e.clientX - d.x ) * k, - ( e.clientY - d.y ) * k * ( this.hooks.invertY?.() ? - 1 : 1 ) );
			d.x = e.clientX;
			d.y = e.clientY;

		} );
		const lookEnd = e => this.drag.delete( e.pointerId );
		this._on( look, 'pointerup', lookEnd );
		this._on( look, 'pointercancel', lookEnd );
		// no page zoom / scroll / long-press menu while playing
		this._on( root, 'touchmove', e => e.preventDefault(), { passive: false } );
		this._on( root, 'contextmenu', e => e.preventDefault() );
		this._on( window, 'blur', () => this.releaseAll() );

		this._onOrient = e => this._orientation( e );

	}

	_on( t, type, fn, opts ) {

		t.addEventListener( type, fn, opts );
		this._bound.push( [ t, type, fn, opts ] );

	}

	/** the stick as the four movement keys (a dead zone in the middle, diagonals allowed) */
	_applyStick() {

		const { x, y } = this.stick, T = 0.38;
		this.input.setVirtual( 'forward', y < - T );
		this.input.setVirtual( 'back', y > T );
		this.input.setVirtual( 'left', x < - T );
		this.input.setVirtual( 'right', x > T );

	}

	releaseAll() {

		for ( const el of this.root.querySelectorAll( '[data-a]' ) ) el._release?.();
		this._stickEnd?.();
		this.drag.clear();

	}

	show( on ) {

		this.active = on;
		this.root.classList.toggle( 'on', on );
		if ( ! on ) this.releaseAll();

	}

	/** switch tilt steering on / off; on: asks for the sensor permission (iOS, from a tap) and takes the current pose as neutral */
	async setTilt( on ) {

		this.tiltOn = on;
		this.q( '.bgt-tilt' ).classList.toggle( 'off', ! on );
		if ( ! on ) return false;
		this.tilt.neutral = null;
		this.tilt.lastLean = null;
		if ( this.tilt.have ) return true;
		const D = window.DeviceOrientationEvent;
		if ( ! D ) {

			this.tiltOn = false;
			this.q( '.bgt-tilt' ).classList.add( 'off' );
			return false;

		}
		// listen first: some browsers deliver the events without asking (and some refuse the request but deliver them anyway)
		if ( ! this.tilt.listening ) {

			window.addEventListener( 'deviceorientation', this._onOrient );
			this.tilt.listening = true;

		}
		let asked = true;
		if ( typeof D.requestPermission === 'function' ) {

			// iOS (and newer Chrome): must be called from the tap that started the game or the TILT button
			try {

				asked = ( await D.requestPermission() ) === 'granted';

			} catch ( e ) {

				asked = false;

			}

		}
		clearTimeout( this._tiltCheck );
		this._tiltCheck = setTimeout( () => {

			if ( this.tilt.have || ! this.active ) return;
			this.tiltOn = false;
			this.q( '.bgt-tilt' ).classList.add( 'off' );
			this.hooks.onMessage?.( asked ? 'No motion sensor – drag on the screen to look around' : 'Tilt steering needs motion access – tap TILT to allow it, or drag on the screen to look around' );

		}, 1500 );
		return true;

	}

	_screenAngle() {

		if ( typeof window.orientation === 'number' ) return window.orientation;
		return screen.orientation?.angle ?? 0;

	}

	_orientation( e ) {

		if ( e.beta === null || e.gamma === null || e.beta === undefined ) return;
		const b = e.beta * D2R, g = e.gamma * D2R;
		// gravity in the device frame (from the W3C rotation Z(alpha) X(beta) Y(gamma); alpha drops out), then in the screen frame
		const dx = Math.sin( g ) * Math.cos( b ), dy = - Math.sin( b ), dz = - Math.cos( g ) * Math.cos( b );
		const a = this._screenAngle() * D2R, ca = Math.cos( a ), sa = Math.sin( a );
		const sx = dx * ca - dy * sa, sy = dx * sa + dy * ca, sz = dz;
		const h = Math.hypot( sx, sy );
		// roll: the steering-wheel angle of the screen; lean: how far the screen leans back from upright
		const roll = Math.atan2( sx, - sy );
		const lean = Math.atan2( - sz, h );
		const t = this.tilt;
		const k = t.have ? 0.35 : 1; // a little smoothing of sensor noise
		t.roll += ( roll - t.roll ) * k;
		t.lean += ( lean - t.lean ) * k;
		t.flat = h < 0.35; // lying (almost) flat: the roll is meaningless
		t.have = true;

	}

	/** per frame: tilt -> view turn; also keeps the turbo button state current */
	update( dt ) {

		if ( ! this.active ) return;
		const tb = this.hooks.getTurbo?.() ?? 0;
		const turboBtn = this.q( '.bgt-turbo' );
		turboBtn.classList.toggle( 'dim', tb <= 0 );
		turboBtn.classList.toggle( 'ready', tb > 0 );
		const t = this.tilt;
		if ( ! this.tiltOn || ! t.have ) return;
		if ( t.neutral === null ) {

			t.neutral = t.lean;
			t.lastLean = t.lean;
			return;

		}
		// roll beyond a dead zone: turn (up to ~125 deg/s)
		if ( ! t.flat ) {

			const dead = 5 * D2R, r = Math.abs( t.roll ) - dead;
			if ( r > 0 ) this.input.addLook( - Math.sign( t.roll ) * Math.min( 2.2, r * 3.2 ) * dt, 0 );

		}
		// lean: look down when the top tips away, up when it comes towards you (relative changes, so dragging still works)
		const d = t.lean - t.lastLean;
		t.lastLean = t.lean;
		if ( Math.abs( d ) < 0.9 ) this.input.addLook( 0, - d * 1.4 ); // (a bigger jump is a flip of the sensor angles, not a motion)

	}

	dispose() {

		clearTimeout( this._tiltCheck );
		this.releaseAll();
		window.removeEventListener( 'deviceorientation', this._onOrient );
		for ( const [ t, type, fn, opts ] of this._bound ) t.removeEventListener( type, fn, opts );
		this._bound.length = 0;
		this.root.remove();
		this.style.remove();

	}

}
