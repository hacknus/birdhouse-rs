// Food: earthworms (ground), caterpillars (tree canopies) and flying insects.
// Spawn points are validated against the real geodata: terrain for worms, vegetation
// surfaces for caterpillars, and (when available) OpenStreetMap habitat polygons
// (grass, parks, gardens, woods) so food appears in plausible places.
import {
	Group, Mesh, SphereGeometry, MeshStandardMaterial, Color, Vector3, Sprite, SpriteMaterial,
	CanvasTexture, AdditiveBlending, BoxGeometry, MathUtils,
} from 'three';

const OSM_KEY = 'birdgame.osm.habitat.v1';
const OSM_TTL = 7 * 24 * 3600 * 1000;

function glowTexture() {

	const c = document.createElement( 'canvas' );
	c.width = c.height = 64;
	const g = c.getContext( '2d' );
	const gr = g.createRadialGradient( 32, 32, 0, 32, 32, 32 );
	gr.addColorStop( 0, 'rgba(255,240,160,1)' );
	gr.addColorStop( 0.25, 'rgba(255,220,120,0.55)' );
	gr.addColorStop( 1, 'rgba(255,200,80,0)' );
	g.fillStyle = gr;
	g.fillRect( 0, 0, 64, 64 );
	return new CanvasTexture( c );

}

function pointInPoly( x, z, poly ) {

	let inside = false;
	for ( let i = 0, j = poly.pts.length - 1; i < poly.pts.length; j = i ++ ) {

		const [ xi, zi ] = poly.pts[ i ], [ xj, zj ] = poly.pts[ j ];
		if ( ( zi > z ) !== ( zj > z ) && x < ( xj - xi ) * ( z - zi ) / ( zj - zi ) + xi ) inside = ! inside;

	}
	return inside;

}

export class FoodManager {

	constructor( { scene, world, frame, config, quality, onStatus } ) {

		this.scene = scene;
		this.world = world;
		this.frame = frame;
		this.config = config;
		this.onStatus = onStatus || ( () => {} );
		this.group = new Group();
		this.group.name = 'food';
		scene.add( this.group );
		this.items = [];
		this.habitat = { grass: [], wood: [] };
		this.habitatLoaded = false;
		this.habitatInfo = 'OSM habitat data: not loaded (food spawns on any suitable terrain)';
		this.t = 0;
		this.radius = 170;
		this.setQuality( quality );
		this.disposed = false;

		this.wormMat = new MeshStandardMaterial( { color: new Color( 0xc77a6a ), roughness: 0.55 } );
		this.wormMat2 = new MeshStandardMaterial( { color: new Color( 0xa65e55 ), roughness: 0.6 } );
		this.catMat = new MeshStandardMaterial( { color: new Color( 0x8fd13b ), roughness: 0.6 } );
		this.catMat2 = new MeshStandardMaterial( { color: new Color( 0x4e8a1e ), roughness: 0.7 } );
		this.flyMat = new MeshStandardMaterial( { color: new Color( 0x202020 ), roughness: 0.4 } );
		this.wingMat = new MeshStandardMaterial( { color: 0xdde8ff, transparent: true, opacity: 0.55, roughness: 0.2 } );
		this.segGeo = new SphereGeometry( 1, 8, 6 );
		this.flyGeo = new SphereGeometry( 1, 8, 6 );
		this.wingGeo = new BoxGeometry( 1, 0.05, 0.5 );
		this.glowTex = glowTexture();
		this.glowMat = new SpriteMaterial( {
			map: this.glowTex, blending: AdditiveBlending, depthTest: false, transparent: true,
			sizeAttenuation: false, opacity: 0.8,
		} );

		this.habitatInfo = 'habitat: ground classes of the city pack (OpenStreetMap landuse)';

	}

	setQuality( q ) {

		const s = q.foodCount;
		this.target = { worm: Math.round( 36 * s ), caterpillar: Math.round( 18 * s ), insect: Math.round( 14 * s ) };
		this.targetBush = Math.max( 3, Math.round( 6 * s ) ); // worms at the foot of the hedges in front of the birdhouse

	}

	// ----- OSM habitat -----

	async _loadHabitat() {

		const { lat, lon } = this.config.location;
		try {

			const cached = JSON.parse( localStorage.getItem( OSM_KEY ) || 'null' );
			if ( cached && Date.now() - cached.t < OSM_TTL && Math.abs( cached.lat - lat ) < 1e-5 && Math.abs( cached.lon - lon ) < 1e-5 ) {

				this._ingestOsm( cached.data, true );
				return;

			}

		} catch ( e ) { /* ignore */ }
		const dLat = 0.0105, dLon = dLat / Math.cos( lat * Math.PI / 180 );
		const bbox = `${lat - dLat},${lon - dLon},${lat + dLat},${lon + dLon}`;
		const q = `[out:json][timeout:25];(`
			+ `way["landuse"~"^(grass|meadow|forest|orchard|allotments|village_green|recreation_ground|cemetery|flowerbed)$"](${bbox});`
			+ `way["leisure"~"^(park|garden|pitch|playground|dog_park)$"](${bbox});`
			+ `way["natural"~"^(grassland|wood|scrub|heath)$"](${bbox});`
			+ `);out geom;`;
		try {

			const ctl = new AbortController();
			const timer = setTimeout( () => ctl.abort(), 20000 );
			const res = await fetch( 'https://overpass-api.de/api/interpreter', {
				method: 'POST', body: 'data=' + encodeURIComponent( q ), signal: ctl.signal,
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			} );
			clearTimeout( timer );
			if ( ! res.ok ) throw new Error( 'Overpass HTTP ' + res.status );
			const data = await res.json();
			if ( this.disposed ) return;
			try {

				localStorage.setItem( OSM_KEY, JSON.stringify( { t: Date.now(), lat, lon, data } ) );

			} catch ( e ) { /* too large for storage: fine */ }
			this._ingestOsm( data, false );

		} catch ( e ) {

			console.warn( '[birdgame] OSM habitat data unavailable, using terrain only:', e.message || e );
			this.habitatLoaded = false;

		}

	}

	_ingestOsm( data, cached ) {

		const grass = [], wood = [];
		for ( const el of data.elements || [] ) {

			if ( el.type !== 'way' || ! el.geometry || el.geometry.length < 4 ) continue;
			const t = el.tags || {};
			const pts = el.geometry.map( g => {

				const v = this.frame.geodeticToLocal( g.lat, g.lon, this.frame.h );
				return [ v.x, v.z ];

			} );
			let minX = 1e9, maxX = - 1e9, minZ = 1e9, maxZ = - 1e9;
			for ( const [ x, z ] of pts ) {

				minX = Math.min( minX, x ); maxX = Math.max( maxX, x );
				minZ = Math.min( minZ, z ); maxZ = Math.max( maxZ, z );

			}
			const poly = { pts, minX, maxX, minZ, maxZ };
			const isWood = t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub' || t.landuse === 'orchard' || t.leisure === 'park' || t.leisure === 'garden';
			const isGrass = [ 'grass', 'meadow', 'village_green', 'recreation_ground', 'cemetery', 'flowerbed', 'allotments' ].includes( t.landuse )
				|| [ 'park', 'garden', 'pitch', 'dog_park', 'playground' ].includes( t.leisure ) || [ 'grassland', 'heath' ].includes( t.natural );
			if ( isGrass ) grass.push( poly );
			if ( isWood ) wood.push( poly );

		}
		this.habitat = { grass, wood };
		this.habitatLoaded = grass.length + wood.length > 0;
		this.habitatInfo = `OSM habitat polygons: ${grass.length} grass/garden, ${wood.length} wood/park${cached ? ' (cached)' : ''}`;
		this.onStatus( 'habitat', this.habitatInfo );

	}

	_inHabitat( list, x, z ) {

		for ( const p of list ) {

			if ( x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ ) continue;
			if ( pointInPoly( x, z, p ) ) return true;

		}
		return false;

	}

	// ----- spawning -----

	_count( kind ) {

		let n = 0;
		for ( const i of this.items ) if ( i.kind === kind && ! i.bush ) n ++; // the bush worms have their own target
		return n;

	}

	_randomXZ() {

		// denser close to the birdhouse so the first foraging trips are short
		const u = Math.random();
		const r = 6 + ( this.radius - 6 ) * u * u;
		const a = Math.random() * Math.PI * 2;
		return [ Math.cos( a ) * r, Math.sin( a ) * r ];

	}

	_spawnWorm() {

		const [ x, z ] = this._randomXZ();
		const world = this.world;
		if ( ! [ 1, 2 ].includes( world.groundClassAt( x, z ) ) ) return false; // grass / park only
		if ( world.nearfield?.covered( x, z ) ) return false; // not inside a hedge or under a parked car
		// on the ground as it is drawn (the height grid is a few cm off on grass), lying along the surface
		const ground = world.groundHit( x, z, ( world.placeTop ? world.placeTop( x, z ) : world.heightAt( x, z ) ) + 3, 6 );
		if ( ! ground || ground.normal.y < 0.88 ) return false;
		const g = this._makeWorm();
		g.position.copy( ground.point ).addScaledVector( ground.normal, 0.0015 );
		g.quaternion.setFromUnitVectors( new Vector3( 0, 1, 0 ), ground.normal );
		g.rotateY( Math.random() * Math.PI * 2 );
		this._add( { kind: 'worm', group: g, phase: Math.random() * 10, home: g.position.clone() } );
		return true;

	}

	/** a worm in the bushes in front of the birdhouse (see NearField.wormSpot) */
	_spawnBushWorm() {

		const s = this.world.nearfield?.wormSpot( Math.random );
		if ( ! s ) return false;
		const g = this._makeWorm();
		g.position.copy( s.point ).addScaledVector( s.normal, 0.0015 );
		g.quaternion.setFromUnitVectors( new Vector3( 0, 1, 0 ), s.normal );
		g.rotateY( Math.random() * Math.PI * 2 );
		this._add( { kind: 'worm', bush: true, group: g, phase: Math.random() * 10, home: g.position.clone() } );
		return true;

	}

	_spawnCaterpillar() {

		const bp = this.trees ? this.trees.randomBranchPoint( this.world.houseCenter || new Vector3(), this.radius ) : null;
		if ( ! bp ) return false;
		const g = this._makeCaterpillar();
		g.position.copy( bp );
		g.rotation.y = Math.random() * Math.PI * 2;
		this._add( { kind: 'caterpillar', group: g, phase: Math.random() * 10, home: g.position.clone() } );
		return true;

	}

	_spawnInsect() {

		const [ x, z ] = this._randomXZ();
		const world = this.world;
		if ( ! [ 1, 2, 3 ].includes( world.groundClassAt( x, z ) ) ) return false;
		const g = this._makeInsect();
		const anchor = new Vector3( x, ( world.placeTop ? world.placeTop( x, z ) : world.heightAt( x, z ) ) + 0.8 + Math.random() * 1.8, z );
		g.position.copy( anchor );
		this._add( { kind: 'insect', group: g, phase: Math.random() * 10, home: anchor, r: 0.5 + Math.random() * 1.2 } );
		return true;

	}

	_add( item ) {

		item.glow = new Sprite( this.glowMat );
		item.glow.scale.setScalar( 0.018 );
		item.glow.position.set( 0, item.kind === 'insect' ? 0.02 : 0.015, 0 );
		item.group.add( item.glow );
		this.group.add( item.group );
		this.items.push( item );

	}

	_makeWorm() {

		const g = new Group();
		g.userData.segs = [];
		for ( let i = 0; i < 10; i ++ ) {

			const m = new Mesh( this.segGeo, i % 2 ? this.wormMat : this.wormMat2 );
			const r = 0.0026 * ( 1 - Math.abs( i - 4.5 ) / 14 );
			m.scale.set( r, r, r * 1.25 );
			m.castShadow = false;
			g.add( m );
			g.userData.segs.push( m );

		}
		return g;

	}

	_makeCaterpillar() {

		const g = new Group();
		g.userData.segs = [];
		for ( let i = 0; i < 9; i ++ ) {

			const m = new Mesh( this.segGeo, i % 2 ? this.catMat : this.catMat2 );
			const r = 0.0042 * ( i === 0 ? 1.15 : 1 - i * 0.03 );
			m.scale.setScalar( r );
			g.add( m );
			g.userData.segs.push( m );

		}
		return g;

	}

	_makeInsect() {

		const g = new Group();
		const body = new Mesh( this.flyGeo, this.flyMat );
		body.scale.set( 0.0025, 0.0025, 0.005 );
		g.add( body );
		g.userData.wings = [];
		for ( const s of [ - 1, 1 ] ) {

			const w = new Mesh( this.wingGeo, this.wingMat );
			w.scale.set( 0.007, 1, 0.006 );
			w.position.set( s * 0.0035, 0.002, 0 );
			g.add( w );
			g.userData.wings.push( w );

		}
		return g;

	}

	// ----- per-frame -----

	update( dt, playerPos ) {

		this.t += dt;
		if ( this.world.ready && ! this.world.testMode ) {

			// a few validated spawn attempts per frame until the targets are met
			for ( let k = 0; k < 3; k ++ ) {

				if ( this.items.filter( i => i.bush ).length < this.targetBush ) this._spawnBushWorm();
				for ( const kind of [ 'worm', 'caterpillar', 'insect' ] ) {

					if ( this._count( kind ) >= this.target[ kind ] ) continue;
					if ( kind === 'worm' ) this._spawnWorm();
					else if ( kind === 'caterpillar' ) this._spawnCaterpillar();
					else this._spawnInsect();

				}

			}

		} else if ( this.world.ready && this.world.testMode ) {

			this._spawnTest();

		}

		for ( const it of this.items ) {

			const d2 = it.group.position.distanceToSquared( playerPos );
			it.glow.visible = d2 < 45 * 45 && d2 > 0.5 * 0.5;
			if ( d2 > 60 * 60 ) continue; // only animate nearby food
			const t = this.t + it.phase;
			if ( it.kind === 'worm' || it.kind === 'caterpillar' ) {

				const segs = it.group.userData.segs;
				const n = segs.length;
				const step = it.kind === 'worm' ? 0.0048 : 0.0046;
				const wave = it.kind === 'worm' ? 0.0042 : 0.0016;
				for ( let i = 0; i < n; i ++ ) {

					const s = i * step;
					const w = Math.sin( t * ( it.kind === 'worm' ? 2.2 : 3.2 ) - i * 0.9 ) * wave;
					segs[ i ].position.set( w, it.kind === 'caterpillar' ? 0.0025 + Math.max( 0, Math.sin( t * 3.2 - i * 0.9 ) ) * 0.0015 : 0.0018, s - n * step * 0.5 );

				}

			} else {

				const r = it.r;
				it.group.position.set(
					it.home.x + Math.cos( t * 0.9 ) * r + Math.sin( t * 2.3 ) * r * 0.2,
					it.home.y + Math.sin( t * 1.7 ) * 0.25,
					it.home.z + Math.sin( t * 0.9 ) * r,
				);
				it.group.rotation.y = - t * 0.9;
				for ( const w of it.group.userData.wings ) w.rotation.z = Math.sin( t * 90 ) * 0.9;
				// shy: drift away when the player comes close
				const d = Math.sqrt( it.group.position.distanceToSquared( playerPos ) );
				if ( d < 2.5 ) {

					const away = it.group.position.clone().sub( playerPos ).setY( 0 ).normalize();
					it.home.addScaledVector( away, dt * 0.9 );

				}

			}

		}

	}

	_spawnTest() {

		// test environment: scatter food on the flat plane (clearly not real habitat)
		if ( this._testSpawned ) return;
		this._testSpawned = true;
		for ( let i = 0; i < this.target.worm; i ++ ) {

			const [ x, z ] = this._randomXZ();
			const g = this._makeWorm();
			g.position.set( x, 0.002, z );
			g.rotation.y = Math.random() * 6.28;
			this._add( { kind: 'worm', group: g, phase: Math.random() * 10, home: g.position.clone() } );

		}
		for ( let i = 0; i < this.target.insect; i ++ ) {

			const [ x, z ] = this._randomXZ();
			const g = this._makeInsect();
			const anchor = new Vector3( x, 1.5 + Math.random(), z );
			g.position.copy( anchor );
			this._add( { kind: 'insect', group: g, phase: Math.random() * 10, home: anchor, r: 0.8 } );

		}

	}

	/** Closest catchable item in front of the beak. */
	catchNear( head, dir, radius, airborne ) {

		let best = null, bestD = radius;
		for ( const it of this.items ) {

			if ( airborne && it.kind !== 'insect' ) continue;
			const to = it.group.position.clone().sub( head );
			const d = to.length();
			if ( d > bestD ) continue;
			if ( d > 0.03 && to.normalize().dot( dir ) < 0.2 ) continue;
			best = it;
			bestD = d;

		}
		return best;

	}

	nearest( pos, kinds = null ) {

		let best = null, bd = Infinity;
		for ( const it of this.items ) {

			if ( kinds && ! kinds.includes( it.kind ) ) continue;
			const d = it.group.position.distanceTo( pos );
			if ( d < bd ) {

				bd = d;
				best = it;

			}

		}
		return best ? { item: best, distance: bd } : null;

	}

	remove( item ) {

		const i = this.items.indexOf( item );
		if ( i >= 0 ) this.items.splice( i, 1 );
		this.group.remove( item.group );

	}

	dispose() {

		this.disposed = true;
		this.scene.remove( this.group );
		for ( const m of [ this.wormMat, this.wormMat2, this.catMat, this.catMat2, this.flyMat, this.wingMat, this.glowMat ] ) m.dispose();
		for ( const g of [ this.segGeo, this.flyGeo, this.wingGeo ] ) g.dispose();
		this.glowTex.dispose();
		this.items.length = 0;

	}

}
