// Public, deliberately narrow interface used by the Dioxus page (window.BirdGame).
// Everything else (physics, rendering, audio, input) lives inside Game and never
// touches Dioxus reactive state.
import { Game } from './game.js';
import { loadSettings, saveSettings, DEFAULT_SETTINGS, DEFAULT_KEYS } from './settings.js';

let current = null;

const api = {
	version: '0.1.0',

	/** mount( containerElement, { birdhouseConfig, emit(event, payload), dev } ) */
	mount( container, opts ) {

		if ( current ) current.dispose();
		current = new Game( container, opts );
		return current;

	},
	dispose() {

		if ( current ) {

			current.dispose();
			current = null;

		}

	},
	isMounted() {

		return !! current && ! current.disposed;

	},
	start() {

		return current ? current.start() : false;

	},
	pause() {

		current?.pause();

	},
	toggleCamera() {

		current?.toggleCamera();

	},
	setSettings( patch ) {

		if ( current ) return current.setSettings( patch );
		const s = { ...loadSettings(), ...patch };
		saveSettings( s );
		return s;

	},
	getSettings() {

		return current ? current.settings : loadSettings();

	},
	resetKeys() {

		return this.setSettings( { keys: { ...DEFAULT_KEYS } } );

	},
	setDevMode( on ) {

		current?.setDevMode( on );

	},
	defaults: { settings: DEFAULT_SETTINGS, keys: DEFAULT_KEYS },
	get game() {

		return current;

	},
};

window.BirdGame = api;
export default api;
