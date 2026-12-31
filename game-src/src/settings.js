// Persistent settings / progress (localStorage). Everything user-tunable lives here.
const SETTINGS_KEY = 'birdgame.settings.v1';
const PROGRESS_KEY = 'birdgame.progress.v1';
const PLACEMENT_KEY = 'birdgame.birdhouse.placement.v1';

export const DEFAULT_KEYS = {
	forward: 'KeyW',
	back: 'KeyS',
	left: 'KeyA',
	right: 'KeyD',
	flap: 'Space', // a burst of wingbeats / take off
	turbo: 'ShiftLeft', // fast flight, after eating a worm
	sing: 'KeyP',
	interact: 'KeyE',
	catchFood: 'KeyF',
	camera: 'KeyC',
	marker: 'KeyH',
};

export const DEFAULT_SETTINGS = {
	quality: 'medium', // low | medium | high
	mouseSensitivity: 1.0,
	invertY: false,
	fov: 80,
	volume: 0.6,
	assistedFlight: true,
	hud: true,
	minimap: true,
	cameraMode: 'third', // first | third
	thirdPersonDistance: 0.7,
	timeOfDay: 'real', // 'real' or hour 0..24
	season: 'auto', // auto (by date) | summer | winter
	renderDistance: 1200, // metres
	showMarker: true,
	startInBirdhouse: true, // spawn inside the box every time; off = resume where you left off
	keys: { ...DEFAULT_KEYS },
};

export const QUALITY = {
	low: { pixelRatio: 0.75, shadows: false, shadowSize: 1024, errorTarget: 24, foodCount: 0.5, antialias: false, groundTex: 2048, treeLod: 0.6, trains: 5 },
	medium: { pixelRatio: 1.0, shadows: true, shadowSize: 2048, errorTarget: 14, foodCount: 1, antialias: true, groundTex: 4096, treeLod: 1, trains: 8 },
	high: { pixelRatio: Math.min( 2, window.devicePixelRatio || 1 ), shadows: true, shadowSize: 4096, errorTarget: 6, foodCount: 1.5, antialias: true, groundTex: 4096, treeLod: 1.5, trains: 10 },
};

function read( key, fallback ) {

	try {

		const raw = localStorage.getItem( key );
		return raw ? JSON.parse( raw ) : fallback;

	} catch ( e ) {

		return fallback;

	}

}

function write( key, value ) {

	try {

		localStorage.setItem( key, JSON.stringify( value ) );

	} catch ( e ) { /* storage full / disabled */ }

}

export function loadSettings() {

	const saved = read( SETTINGS_KEY, {} );
	return { ...DEFAULT_SETTINGS, ...saved, keys: { ...DEFAULT_KEYS, ...( saved.keys || {} ) } };

}

export function saveSettings( s ) {

	write( SETTINGS_KEY, s );

}

export const DEFAULT_PROGRESS = { delivered: 0, collectedTotal: 0, energy: 1, lastState: null };

export function loadProgress() {

	return { ...DEFAULT_PROGRESS, ...read( PROGRESS_KEY, {} ) };

}

export function saveProgress( p ) {

	write( PROGRESS_KEY, p );

}

export function loadPlacementOverride() {

	return read( PLACEMENT_KEY, null );

}

export function savePlacementOverride( p ) {

	if ( p === null ) {

		try {

			localStorage.removeItem( PLACEMENT_KEY );

		} catch ( e ) { /* ignore */ }
		return;

	}
	write( PLACEMENT_KEY, p );

}
