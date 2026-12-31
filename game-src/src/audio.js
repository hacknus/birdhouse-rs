// Procedural spatial audio (Web Audio): wind, wingbeats, city ambience and synthesised
// tit calls from fixed positions in the surrounding trees. No audio files are shipped,
// so there are no licensing issues; replace with recorded samples later if desired.
import { Vector3 } from 'three';

function noiseBuffer( ctx, seconds = 2, brown = false ) {

	const buf = ctx.createBuffer( 1, ctx.sampleRate * seconds, ctx.sampleRate );
	const d = buf.getChannelData( 0 );
	let last = 0;
	for ( let i = 0; i < d.length; i ++ ) {

		const w = Math.random() * 2 - 1;
		if ( brown ) {

			last = ( last + 0.02 * w ) / 1.02;
			d[ i ] = last * 3.5;

		} else d[ i ] = w;

	}
	return buf;

}

export class GameAudio {

	constructor() {

		this.ctx = null;
		this.volume = 0.6;
		this.birds = [];
		this.timers = [];
		this._flapAcc = 0;
		this._started = false;

	}

	start() {

		if ( this._started ) {

			this.ctx?.resume?.();
			return;

		}
		const AC = window.AudioContext || window.webkitAudioContext;
		if ( ! AC ) return;
		this._started = true;
		const ctx = this.ctx = new AC();
		this.master = ctx.createGain();
		this.master.gain.value = this.volume;
		this.master.connect( ctx.destination );

		// wind: band-passed noise whose level / pitch follows airspeed
		this.wind = ctx.createBufferSource();
		this.wind.buffer = noiseBuffer( ctx, 3 );
		this.wind.loop = true;
		this.windFilter = ctx.createBiquadFilter();
		this.windFilter.type = 'bandpass';
		this.windFilter.frequency.value = 500;
		this.windFilter.Q.value = 0.7;
		this.windGain = ctx.createGain();
		this.windGain.gain.value = 0;
		this.wind.connect( this.windFilter ).connect( this.windGain ).connect( this.master );
		this.wind.start();

		// city ambience: low brown noise
		this.city = ctx.createBufferSource();
		this.city.buffer = noiseBuffer( ctx, 4, true );
		this.city.loop = true;
		const lp = ctx.createBiquadFilter();
		lp.type = 'lowpass';
		lp.frequency.value = 380;
		this.cityGain = ctx.createGain();
		this.cityGain.gain.value = 0.18;
		this.city.connect( lp ).connect( this.cityGain ).connect( this.master );
		this.city.start();

		// wingbeat noise burst source
		this.flapBuf = noiseBuffer( ctx, 0.2 );

		// calling birds in the surrounding trees
		this._noiseOnce = noiseBuffer( ctx, 0.5 );
		const spots = [ [ 18, 10, - 22 ], [ - 26, 12, 14 ], [ 9, 9, 35 ], [ - 40, 14, - 30 ], [ 55, 11, 5 ] ];
		for ( const s of spots ) {

			const p = ctx.createPanner();
			p.panningModel = 'HRTF';
			p.distanceModel = 'inverse';
			p.refDistance = 4;
			p.rolloffFactor = 1.2;
			p.positionX.value = s[ 0 ]; p.positionY.value = s[ 1 ]; p.positionZ.value = s[ 2 ];
			p.connect( this.master );
			this.birds.push( { panner: p, pos: new Vector3( ...s ) } );

		}
		this._scheduleCalls();

	}

	_scheduleCalls() {

		const next = () => {

			if ( ! this.ctx || this.ctx.state === 'closed' ) return;
			const b = this.birds[ Math.floor( Math.random() * this.birds.length ) ];
			this._call( b.panner );
			this.timers.push( setTimeout( next, 1200 + Math.random() * 4200 ) );

		};
		this.timers.push( setTimeout( next, 800 ) );

	}

	/** the player's own song (P): three "tea-cher" phrases, not spatialised */
	song() {

		if ( ! this.ctx ) return;
		if ( ! this.songGain ) {

			this.songGain = this.ctx.createGain();
			this.songGain.gain.value = 1.6;
			this.songGain.connect( this.master );

		}
		this._call( this.songGain, 3, 3600 );

	}

	/** "tea-cher, tea-cher" style two note phrase of a great tit. */
	_call( dest, nPhrases = 0, baseF = 0 ) {

		const ctx = this.ctx;
		const t0 = ctx.currentTime + 0.02;
		const phrases = nPhrases || 2 + Math.floor( Math.random() * 3 );
		const base = baseF || 3300 + Math.random() * 500;
		for ( let i = 0; i < phrases; i ++ ) {

			for ( let n = 0; n < 2; n ++ ) {

				const t = t0 + i * 0.42 + n * 0.17;
				const o = ctx.createOscillator();
				o.type = 'sine';
				const f0 = n === 0 ? base * 0.78 : base;
				o.frequency.setValueAtTime( f0, t );
				o.frequency.exponentialRampToValueAtTime( f0 * ( n === 0 ? 1.12 : 0.92 ), t + 0.12 );
				const g = ctx.createGain();
				g.gain.setValueAtTime( 0, t );
				g.gain.linearRampToValueAtTime( 0.16, t + 0.02 );
				g.gain.exponentialRampToValueAtTime( 0.0008, t + 0.14 );
				o.connect( g ).connect( dest );
				o.start( t );
				o.stop( t + 0.16 );

			}

		}

	}

	setVolume( v ) {

		this.volume = v;
		if ( this.master ) this.master.gain.setTargetAtTime( v, this.ctx.currentTime, 0.05 );

	}

	/** Called every frame. */
	update( dt, { speed, flapping, flapHz, listener, forward, up, indoors } ) {

		if ( ! this.ctx ) return;
		const ctx = this.ctx;
		const L = ctx.listener;
		if ( L.positionX ) {

			L.positionX.value = listener.x; L.positionY.value = listener.y; L.positionZ.value = listener.z;
			L.forwardX.value = forward.x; L.forwardY.value = forward.y; L.forwardZ.value = forward.z;
			L.upX.value = up.x; L.upY.value = up.y; L.upZ.value = up.z;

		}
		const w = Math.min( 1, speed / 14 );
		const target = indoors ? 0.01 : w * w * 0.5;
		this.windGain.gain.setTargetAtTime( target, ctx.currentTime, 0.1 );
		this.windFilter.frequency.setTargetAtTime( 300 + w * 1400, ctx.currentTime, 0.1 );
		this.cityGain.gain.setTargetAtTime( indoors ? 0.05 : 0.16, ctx.currentTime, 0.3 );

		if ( flapping && flapHz > 0 && ! indoors ) {

			this._flapAcc += dt * flapHz;
			while ( this._flapAcc >= 1 ) {

				this._flapAcc -= 1;
				const src = ctx.createBufferSource();
				src.buffer = this.flapBuf;
				const f = ctx.createBiquadFilter();
				f.type = 'bandpass';
				f.frequency.value = 900 + Math.random() * 500;
				f.Q.value = 1.2;
				const g = ctx.createGain();
				const t = ctx.currentTime;
				g.gain.setValueAtTime( 0.0001, t );
				g.gain.linearRampToValueAtTime( 0.07, t + 0.012 );
				g.gain.exponentialRampToValueAtTime( 0.0001, t + 0.07 );
				src.connect( f ).connect( g ).connect( this.master );
				src.start( t );
				src.stop( t + 0.08 );

			}

		}

	}

	suspend() {

		this.ctx?.suspend?.();

	}

	resume() {

		this.ctx?.resume?.();

	}

	chime( kind = 'collect' ) {

		if ( ! this.ctx ) return;
		const ctx = this.ctx, t = ctx.currentTime;
		const notes = kind === 'deliver' ? [ 660, 880, 1320 ] : [ 880, 1175 ];
		notes.forEach( ( f, i ) => {

			const o = ctx.createOscillator();
			o.type = 'triangle';
			o.frequency.value = f;
			const g = ctx.createGain();
			g.gain.setValueAtTime( 0.0001, t + i * 0.09 );
			g.gain.linearRampToValueAtTime( 0.12, t + i * 0.09 + 0.01 );
			g.gain.exponentialRampToValueAtTime( 0.0001, t + i * 0.09 + 0.22 );
			o.connect( g ).connect( this.master );
			o.start( t + i * 0.09 );
			o.stop( t + i * 0.09 + 0.25 );

		} );

	}

	dispose() {

		for ( const t of this.timers ) clearTimeout( t );
		this.timers.length = 0;
		try {

			this.wind?.stop();
			this.city?.stop();

		} catch ( e ) { /* already stopped */ }
		this.ctx?.close?.();
		this.ctx = null;
		this._started = false;

	}

}
