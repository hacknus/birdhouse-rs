// Touch controls for phones and tablets.
//
// - A floating analog stick for the left thumb: put the thumb down anywhere on the left part of the screen and the stick appears
//   under it (it also follows the thumb when it slides past the rim, so reversing is quick). A dead zone in the middle and a soft
//   response curve. In the air it steers like a flight game: sideways turns the bird (a turn rate that grows with the deflection; the
//   camera swings round with it), forward / back are W / S: with Flap held the wingbeats push forward / back (Flap alone: straight
//   up), without Flap forward tucks the wings and dives, back opens them and glides. On the ground and in the box it hops in that
//   direction (W / A / S / D). Flying forward, a steep view straightens itself to within 20 degrees of level.
// - Buttons for flap, turbo, land / perch (E), catch food (F) and sing; pause and camera.
// - Drag anywhere else to look around.
// - While playing the page must not zoom, scroll or open the long-press menu. iOS Safari ignores user-scalable=no and, for double tap
//   and pinch, partly also touch-action, so those gestures are cancelled on the touch events themselves; the controls run on pointer
//   events, which still arrive. The game also covers the whole screen (above the page header) until it is paused.
const STICK = { dead: 0.14, travel: 0.72, turn: 2.3, curve: 1.4, fwd: 0.35, back: 0.45, walk: 0.38, zoneX: 0.45, zoneY: 0.3 };
const LEVEL = { pitch: 0.35, rate: 0.8, afterDrag: 0.8 };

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
.bgt-stick{position:absolute;left:18px;bottom:18px;width:128px;height:128px;border-radius:50%;pointer-events:auto;touch-action:none;opacity:.55;
	background:radial-gradient(circle,rgba(255,255,255,.07),rgba(16,24,34,.38));border:2px solid rgba(255,255,255,.4);transition:opacity .15s}
.bgt-stick.live{opacity:1;transition:none}
.bgt-knob{position:absolute;left:50%;top:50%;width:54px;height:54px;margin:-27px;border-radius:50%;background:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.8);box-shadow:0 2px 6px rgba(0,0,0,.35)}
.bgt-look{position:absolute;inset:0;pointer-events:auto;touch-action:none}
@media (orientation:portrait){
	.bgt-pause,.bgt-cam{right:auto;left:12px;top:auto}
	.bgt-pause{bottom:212px}.bgt-cam{bottom:260px}
	.bgt-sing{right:28px;bottom:200px}
}
.bgt-fs{position:fixed!important;left:0!important;top:0!important;right:0!important;bottom:0!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;z-index:2147483000!important}
.bgt-fs,.bgt-fs *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none}
html.bgt-playing,html.bgt-playing body{overflow:hidden!important;overscroll-behavior:none!important}
`;

const ICON = {
	flap: '<svg viewBox="0 0 24 24"><path d="M2 14c4-1 7-4 10-9 1 4 1 7-1 10 3-1 6-1 11 0-4 3-9 5-14 4-2 0-4-2-6-5z" fill="#fff"/></svg>',
	turbo: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6z" fill="#ffd23f"/></svg>',
	land: '<svg viewBox="0 0 24 24"><path d="M12 3v11m-5-4 5 5 5-5M4 20h16" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	food: '<svg viewBox="0 0 24 24"><path d="M4 16c2-6 5 2 8-3s5-6 8-2" stroke="#ffb0a0" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
	sing: '<svg viewBox="0 0 24 24"><path d="M9 18V5l10-2v13" stroke="#fff" stroke-width="2" fill="none"/><circle cx="6.5" cy="18" r="2.5" fill="#fff"/><circle cx="16.5" cy="16" r="2.5" fill="#fff"/></svg>',
};
const LOCKED_VIEWPORT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no';

export function isTouchDevice() {

	try {

		const q = new URLSearchParams( location.search );
		if ( q.has( 'touch' ) ) return q.get( 'touch' ) !== '0';
		return window.matchMedia( '(pointer: coarse)' ).matches && navigator.maxTouchPoints > 0;

	} catch ( e ) {

		return false;

	}

}

/** stick deflection past the dead zone, 0..1, on a soft curve */
function shaped( v ) {

	const a = Math.abs( v );
	return a <= STICK.dead ? 0 : Math.pow( ( a - STICK.dead ) / ( 1 - STICK.dead ), STICK.curve );

}

export class TouchControls {

	/** input: Input; hooks: { onPause(), onCamera(), getTurbo() -> seconds, getMode() -> player mode, getPitch() -> view pitch } */
	constructor( container, input, hooks = {} ) {

		this.input = input;
		this.hooks = hooks;
		this.active = false;
		// the page's frame around the game (#birdgame-shell): it covers the screen while playing
		const frame = container.parentElement;
		this.shell = frame && frame !== document.body && frame !== document.documentElement ? frame : container;
		this._bound = [];
		this._touches = 0;
		this._pointers = new Set(); // fingers down (pointer events come before the touch events, and Pause acts on pointerdown)
		this._lastDrag = - 1e9;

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
			<div class="bgt-btn sq bgt-cam" data-x="cam" aria-label="Camera"><svg viewBox="0 0 24 24" style="width:62%;height:62%"><path d="M3 8h4l2-3h6l2 3h4v11H3z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="#fff" stroke-width="2"/></svg></div>`;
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

		// the floating stick
		const stick = this.stickEl = this.q( '.bgt-stick' ), knob = this.q( '.bgt-knob' );
		this.stick = { x: 0, y: 0, pid: undefined, cx: 0, cy: 0 };
		const place = () => {

			const box = root.getBoundingClientRect(), R = stick.offsetWidth / 2;
			stick.style.left = `${( this.stick.cx - box.left - R ).toFixed( 1 )}px`;
			stick.style.top = `${( this.stick.cy - box.top - R ).toFixed( 1 )}px`;
			stick.style.bottom = 'auto';

		};
		const stickMove = e => {

			const s = this.stick, R = stick.offsetWidth / 2, reach = R * STICK.travel;
			let dx = e.clientX - s.cx, dy = e.clientY - s.cy;
			const l = Math.hypot( dx, dy );
			if ( l > reach ) {

				// past the rim the base follows the thumb
				s.cx += dx * ( 1 - reach / l );
				s.cy += dy * ( 1 - reach / l );
				dx *= reach / l;
				dy *= reach / l;
				place();

			}
			s.x = dx / reach;
			s.y = dy / reach;
			knob.style.transform = `translate(${dx.toFixed( 1 )}px,${dy.toFixed( 1 )}px)`;
			this._applyStick();

		};
		const stickStart = e => {

			const s = this.stick, box = root.getBoundingClientRect(), R = stick.offsetWidth / 2;
			s.pid = e.pointerId;
			// the base appears under the thumb, kept on screen
			s.cx = Math.min( Math.max( e.clientX, box.left + R + 4 ), box.right - R - 4 );
			s.cy = Math.min( Math.max( e.clientY, box.top + R + 4 ), box.bottom - R - 4 );
			place();
			stick.classList.add( 'live' );
			stickMove( e );

		};
		const stickEnd = e => {

			if ( e && e.pointerId !== this.stick.pid ) return;
			this.stick.pid = undefined;
			this.stick.x = this.stick.y = 0;
			knob.style.transform = '';
			stick.style.left = stick.style.top = stick.style.bottom = '';
			stick.classList.remove( 'live' );
			this._applyStick();

		};
		this._on( stick, 'pointerdown', e => {

			e.preventDefault();
			if ( this.stick.pid !== undefined ) return;
			try { stick.setPointerCapture( e.pointerId ); } catch ( err ) { /* */ }
			stickStart( e );

		} );
		this._on( stick, 'pointermove', e => {

			if ( e.pointerId === this.stick.pid ) stickMove( e );

		} );
		this._on( stick, 'pointerup', stickEnd );
		this._on( stick, 'pointercancel', stickEnd );
		this._stickEnd = () => stickEnd( { pointerId: this.stick.pid } );

		// the free screen: the left part starts the stick, the rest drags the view
		const look = this.q( '.bgt-look' );
		this.drag = new Map();
		this._on( look, 'pointerdown', e => {

			e.preventDefault();
			const box = root.getBoundingClientRect();
			const inZone = e.clientX - box.left < box.width * STICK.zoneX && e.clientY - box.top > box.height * STICK.zoneY;
			if ( inZone && this.stick.pid === undefined ) {

				try { stick.setPointerCapture( e.pointerId ); } catch ( err ) { /* */ }
				stickStart( e );
				return;

			}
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
			this._lastDrag = performance.now();

		} );
		const lookEnd = e => this.drag.delete( e.pointerId );
		this._on( look, 'pointerup', lookEnd );
		this._on( look, 'pointercancel', lookEnd );
		this._on( window, 'blur', () => { this.releaseAll(); this._pointers.clear(); } );
		const popt = { capture: true };
		this._on( document, 'pointerdown', e => { if ( e.pointerType !== 'mouse' ) this._pointers.add( e.pointerId ); }, popt );
		const pUp = e => this._pointers.delete( e.pointerId );
		this._on( document, 'pointerup', pUp, popt );
		this._on( document, 'pointercancel', pUp, popt );

		// no page zoom, scroll, text selection or long-press menu while playing (see the header)
		const guard = e => { if ( this._guarding() && e.cancelable ) e.preventDefault(); };
		const opt = { passive: false, capture: true };
		this._on( document, 'touchstart', e => {

			this._touches = e.touches.length;
			if ( this._guarding() && this.shell.contains( e.target ) && e.cancelable ) e.preventDefault();

		}, opt );
		this._on( document, 'touchmove', guard, opt );
		const touchEnd = e => {

			this._touches = e.touches.length;
			// also the finger that paused the game: no click from it lands on the menu that just opened
			if ( this._guarding() && e.cancelable ) e.preventDefault();
			if ( this._releasing && e.touches.length === 0 ) this._releasing = false;

		};
		this._on( document, 'touchend', touchEnd, opt );
		this._on( document, 'touchcancel', touchEnd, opt );
		for ( const t of [ 'gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'contextmenu', 'selectstart' ] ) this._on( document, t, guard, opt );

	}

	_on( t, type, fn, opts ) {

		t.addEventListener( type, fn, opts );
		this._bound.push( [ t, type, fn, opts ] );

	}

	_guarding() {

		return this.active || this._releasing;

	}

	_inAir() {

		const m = this.hooks.getMode?.();
		return m === 'flying' || m === 'landing';

	}

	/** the stick as movement keys: in the air forward / back only (sideways turns, see update); on the ground all four */
	_applyStick() {

		const { x, y } = this.stick;
		const air = this._inAir();
		this.input.setVirtual( 'forward', y < - ( air ? STICK.fwd : STICK.walk ) );
		this.input.setVirtual( 'back', y > ( air ? STICK.back : STICK.walk ) );
		this.input.setVirtual( 'left', ! air && x < - STICK.walk );
		this.input.setVirtual( 'right', ! air && x > STICK.walk );

	}

	releaseAll() {

		for ( const el of this.root.querySelectorAll( '[data-a]' ) ) el._release?.();
		this._stickEnd?.();
		this.drag.clear();

	}

	show( on ) {

		const was = this.active;
		this.active = on;
		this.root.classList.toggle( 'on', on );
		if ( ! on ) this.releaseAll();
		if ( on === was ) return;
		this.shell.classList.toggle( 'bgt-fs', on );
		document.documentElement.classList.toggle( 'bgt-playing', on );
		this._lockViewport( on );
		if ( on ) {

			window.scrollTo( 0, 0 );
			this._releasing = false;

		} else if ( this._touches > 0 || this._pointers.size > 0 ) {

			this._releasing = true; // until the last finger is lifted
			clearTimeout( this._relT );
			this._relT = setTimeout( () => { this._releasing = false; }, 1500 );

		}

	}

	/**
	 * While playing: a viewport that does not zoom (honoured by Android; on iOS it also brings an already zoomed page back to scale 1).
	 * The page's own viewport comes back on pause, so the rest of the site stays zoomable.
	 */
	_lockViewport( on ) {

		let m = document.querySelector( 'meta[name="viewport"]' );
		if ( on ) {

			if ( ! m ) {

				m = document.createElement( 'meta' );
				m.name = 'viewport';
				document.head.appendChild( m );
				this._vpCreated = true;

			}
			if ( this._vpOrig === undefined ) this._vpOrig = m.getAttribute( 'content' );
			m.setAttribute( 'content', LOCKED_VIEWPORT );
			this._vpMeta = m;

		} else if ( this._vpMeta ) {

			if ( this._vpCreated ) this._vpMeta.remove();
			else this._vpMeta.setAttribute( 'content', this._vpOrig ?? 'width=device-width, initial-scale=1' );
			this._vpMeta = null;
			this._vpOrig = undefined;
			this._vpCreated = false;

		}

	}

	/** per frame: stick -> turn and movement keys, a steep view levelled when flying forward, zoom watchdog, turbo button state */
	update( dt ) {

		if ( ! this.active ) return;
		const tb = this.hooks.getTurbo?.() ?? 0;
		const turboBtn = this.q( '.bgt-turbo' );
		turboBtn.classList.toggle( 'dim', tb <= 0 );
		turboBtn.classList.toggle( 'ready', tb > 0 );

		// still zoomed in (a gesture got through, or the page was zoomed before play): set the viewport again, which resets it
		const vv = window.visualViewport;
		this._zoomT = Math.max( 0, ( this._zoomT ?? 0 ) - dt );
		if ( vv && vv.scale > 1.02 && this._zoomT <= 0 && this._vpMeta ) {

			this._zoomT = 1;
			this._vpFlip = ! this._vpFlip;
			this._vpMeta.setAttribute( 'content', this._vpFlip ? LOCKED_VIEWPORT.replace( 'maximum-scale=1', 'maximum-scale=1.0' ) : LOCKED_VIEWPORT );
			window.scrollTo( 0, 0 );

		}

		this._applyStick(); // the mode can change under a held stick (take-off, touch-down)
		if ( this.stick.pid === undefined || ! this._inAir() ) return;
		const { x, y } = this.stick;
		const turn = shaped( x );
		if ( turn > 0 ) this.input.addLook( - Math.sign( x ) * STICK.turn * turn * dt, 0 );
		if ( y < - STICK.fwd && performance.now() - this._lastDrag > LEVEL.afterDrag * 1000 ) {

			const p = this.hooks.getPitch?.() ?? 0, over = Math.abs( p ) - LEVEL.pitch;
			if ( over > 0 ) this.input.addLook( 0, - Math.sign( p ) * Math.min( over, LEVEL.rate * dt ) );

		}

	}

	dispose() {

		clearTimeout( this._relT );
		this.show( false );
		this._releasing = false;
		for ( const [ t, type, fn, opts ] of this._bound ) t.removeEventListener( type, fn, opts );
		this._bound.length = 0;
		this.root.remove();
		this.style.remove();

	}

}
