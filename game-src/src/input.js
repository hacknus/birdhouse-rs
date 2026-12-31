// Keyboard + mouse input with configurable key bindings and pointer lock, plus virtual buttons and a look channel for the touch
// controls (touch.js). A binding to one of the paired modifier keys accepts both of them (Shift: left and right Shift).
const TWIN = {
	ShiftLeft: 'ShiftRight', ShiftRight: 'ShiftLeft', ControlLeft: 'ControlRight', ControlRight: 'ControlLeft',
	AltLeft: 'AltRight', AltRight: 'AltLeft', MetaLeft: 'MetaRight', MetaRight: 'MetaLeft',
};

export class Input {

	constructor( element, getKeys, hooks = {} ) {

		this.el = element;
		this.getKeys = getKeys;
		this.hooks = hooks; // { onLockChange(locked), onAction(action) }
		this.down = new Set();
		this.just = new Set();
		this.virt = new Set(); // actions held on the touch overlay
		this.virtJust = new Set();
		this.lookYaw = 0; // radians of view turn from the touch / tilt controls, consumed by the player
		this.lookPitch = 0;
		this.touchActive = false; // playing with the touch controls (no pointer lock): keys are listened to as well
		this.mdx = 0;
		this.mdy = 0;
		this.wheel = 0;
		this.locked = false;
		this.enabled = true;
		this._bound = [];
		this._on( window, 'keydown', e => this._key( e, true ) );
		this._on( window, 'keyup', e => this._key( e, false ) );
		this._on( window, 'blur', () => {

			this.down.clear();
			this.virt.clear();

		} );
		this._on( document, 'mousemove', e => {

			if ( this.locked ) {

				this.mdx += e.movementX;
				this.mdy += e.movementY;

			}

		} );
		this._on( document, 'pointerlockchange', () => {

			this.locked = document.pointerLockElement === this.el;
			if ( ! this.locked ) this.down.clear();
			this.hooks.onLockChange?.( this.locked );

		} );
		this._on( document, 'pointerlockerror', () => this.hooks.onLockError?.() );
		this._on( this.el, 'wheel', e => {

			if ( this.locked ) {

				this.wheel += Math.sign( e.deltaY );
				e.preventDefault();

			}

		}, { passive: false } );
		this._on( this.el, 'contextmenu', e => e.preventDefault() );

	}

	_on( target, type, fn, opts ) {

		target.addEventListener( type, fn, opts );
		this._bound.push( [ target, type, fn, opts ] );

	}

	_key( e, isDown ) {

		if ( ! this.enabled ) return;
		const tag = ( e.target && e.target.tagName ) || '';
		if ( tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ) return;
		if ( ! this.locked && ! this.touchActive && ! this.hooks.alwaysListen ) return;
		if ( isDown ) {

			if ( ! e.repeat ) this.just.add( e.code );
			this.down.add( e.code );
			if ( e.code === 'Space' || e.code.startsWith( 'Arrow' ) ) e.preventDefault();

		} else {

			this.down.delete( e.code );

		}

	}

	isDown( action ) {

		if ( this.virt.has( action ) ) return true;
		const k = this.getKeys()[ action ];
		if ( ! k ) return false;
		return this.down.has( k ) || ( TWIN[ k ] !== undefined && this.down.has( TWIN[ k ] ) );

	}

	/** True once per key press. */
	pressed( action ) {

		if ( this.virtJust.has( action ) ) {

			this.virtJust.delete( action );
			return true;

		}
		const k = this.getKeys()[ action ];
		if ( ! k ) return false;
		for ( const c of [ k, TWIN[ k ] ] ) {

			if ( c && this.just.has( c ) ) {

				this.just.delete( c );
				return true;

			}

		}
		return false;

	}

	/** a touch button: hold (down = true / false) an action as if its key were held */
	setVirtual( action, down ) {

		if ( down ) {

			if ( ! this.virt.has( action ) ) this.virtJust.add( action );
			this.virt.add( action );

		} else this.virt.delete( action );

	}

	/** turn the view by radians (touch drag, phone tilt) */
	addLook( dyaw, dpitch ) {

		this.lookYaw += dyaw;
		this.lookPitch += dpitch;

	}

	consumeLook() {

		const r = { yaw: this.lookYaw, pitch: this.lookPitch };
		this.lookYaw = this.lookPitch = 0;
		return r;

	}

	consumeMouse() {

		const r = { dx: this.mdx, dy: this.mdy };
		this.mdx = this.mdy = 0;
		return r;

	}

	consumeWheel() {

		const w = this.wheel;
		this.wheel = 0;
		return w;

	}

	endFrame() {

		this.just.clear();
		this.virtJust.clear();

	}

	lock() {

		try {

			const p = this.el.requestPointerLock?.( { unadjustedMovement: true } );
			if ( p && p.catch ) p.catch( () => this.el.requestPointerLock?.() );

		} catch ( e ) {

			this.el.requestPointerLock?.();

		}

	}

	unlock() {

		if ( document.pointerLockElement === this.el ) document.exitPointerLock();

	}

	dispose() {

		for ( const [ t, type, fn, opts ] of this._bound ) t.removeEventListener( type, fn, opts );
		this._bound.length = 0;
		this.unlock();

	}

}
