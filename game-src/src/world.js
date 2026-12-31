// World: the "city pack" (built by tools/build-city.mjs from swisstopo LiDAR / buildings / terrain and
// OpenStreetMap) turned into a stylised, flat-coloured 3D city: terrain with a drawn ground texture,
// buildings with procedural facades, bridges, trees, street furniture and water. Also offers the ray
// queries (terrain / buildings / trees) used for collision, landing and placement.
import {
	Group, Raycaster, Vector3, Mesh, BufferGeometry, BufferAttribute, Float32BufferAttribute, MeshStandardMaterial, CanvasTexture, SRGBColorSpace,
	PlaneGeometry, Shape, ShapeGeometry, Vector2, DoubleSide, ShapeUtils, LinearMipmapLinearFilter, Color, MeshBasicMaterial, Matrix4, Ray, MathUtils,
} from 'three';
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { GROUND_CLASS } from './ground.js';
import { Streets } from './streets.js';
import { createFacadeMaterial, facadeUniforms } from './facade.js';
import { buildBridges } from './bridges.js';
import { TreeField } from './treefield.js';
import { NearField, nearTrees } from './nearfield.js';
import { Schanze } from './schanze.js';
import { Props } from './props.js';
import { Terrain } from './terrain.js';
import { Water } from './water.js';
import { Office } from './office.js';
import { Landmarks3D, extractWalls } from './landmarks3d.js';
import { Trains } from './trains.js';

BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
Mesh.prototype.raycast = acceleratedRaycast;

export const GEODATA = {
	attribution: '© swisstopo (swissALTI3D, swissBUILDINGS3D, swissSURFACE3D LiDAR, SWISSIMAGE roof colours) – Open Government Data; © OpenStreetMap contributors (ODbL); Great tit by Animundo (animundo.app), CC BY 4.0; RABe 523 train by hotdoghans (Sketchfab), CC BY 4.0',
};

const tick = () => new Promise( r => setTimeout( r, 0 ) );

export class World {

	constructor( { scene, camera, renderer, frame, quality, onStatus, urls, season } ) {

		this.scene = scene;
		this.camera = camera;
		this.renderer = renderer;
		this.frame = frame;
		this.quality = quality;
		this.onStatus = onStatus || ( () => {} );
		this.urls = urls;
		this.season = season || 'auto';
		this.root = new Group();
		this.root.name = 'world';
		scene.add( this.root );
		this.raycaster = new Raycaster();
		this.raycaster.firstHitOnly = true;
		this.groundY = 0;
		this.groundKnown = false;
		this.testMode = false;
		this.disposed = false;
		this.loadStatus = 'Loading the city…';
		this.error = null;
		this.tilesLoaded = { terrain: 0, buildings: 0, vegetation: 0 };
		this.failed = { terrain: false, buildings: false, vegetation: false };
		this.solids = []; // meshes for the 'buildings' ray layer
		this.office = null; // the 3D office behind the birdhouse window (office.js); part of the 'buildings' ray layer
		this.carve = null; // the window opening cut out of the facade wall, so rays and drawing pass through it
		this._rv = new Vector3();
		this._cv = new Vector3();
		this.night = 0;
		this.trees = null;
		this._load().catch( e => {

			console.error( '[birdgame] city load failed', e );
			this.error = String( e && e.message || e );
			this.failed.terrain = true;
			this.onStatus( 'error', this.error );

		} );

	}

	get ready() {

		return this.groundKnown && this.loadStatus === '' && ! this.error;

	}

	async _load() {

		const get = async ( url, type ) => {

			const res = await fetch( url );
			if ( ! res.ok ) throw new Error( `Could not load ${url} (${res.status}). Build the city pack with: cd game-src && node tools/build-city.mjs` );
			if ( type === 'json' ) return res.json();
			if ( url.split( '?' )[ 0 ].endsWith( '.gz' ) ) {

				// the binary part is stored gzip-compressed (60 MB -> about 30 MB); inflate it in the browser
				if ( typeof DecompressionStream === 'undefined' ) throw new Error( 'This browser cannot unpack the city model (no DecompressionStream).' );
				return new Response( res.body.pipeThrough( new DecompressionStream( 'gzip' ) ) ).arrayBuffer();

			}
			return res.arrayBuffer();

		};
		this.loadStatus = 'Downloading the city model…';
		const [ city, bin ] = await Promise.all( [ get( this.urls.json, 'json' ), get( this.urls.bin, 'bin' ) ] );
		if ( this.disposed ) return;
		this.city = city;
		const L = city.layout;
		const arr = name => {

			const l = L[ name ];
			return new globalThis[ l.type ]( bin, l.offset, l.length );

		};
		const R = city.region.half;
		this.R = R;

		// ------------------------------------------------------------ terrain
		this.loadStatus = 'Building terrain…';
		await tick();
		this.terrain = new Terrain( this.root, city, arr );
		this.RT = this.terrain.RT;
		this.groundY = this.heightAt( 0, 0 );
		this.tilesLoaded.terrain = 1;

		// ------------------------------------------------------------ streets (real geometry) + ground class raster
		this.loadStatus = 'Laying out streets…';
		await tick();
		const osm = city.osm;
		this.streets = new Streets( this.root, city, arr );
		this.gclass = arr( 'groundClass' );
		this.groundKnown = true;
		this.onStatus( 'terrain-ready' );

		// ------------------------------------------------------------ buildings
		this.loadStatus = 'Raising buildings…';
		await tick();
		await this._buildBuildings( city, arr );
		if ( this._lm.g6 || this._lm.exwi ) {

			this.loadStatus = 'Modelling Gesellschaftsstrasse 6 and ExWi…';
			await tick();
			this.landmarks = new Landmarks3D( this, this._lm );
			this.root.add( this.landmarks.group );
			if ( this.landmarks.solid ) this.solids.push( this.landmarks.solid );

		}
		this.tilesLoaded.buildings = 1;

		// ------------------------------------------------------------ bridges, water, props, trees
		this.loadStatus = 'Building bridges and water…';
		await tick();
		const bg = buildBridges( city.bridges, ( x, z ) => this.terrain.bedAt( x, z ), ( x, z ) => this.terrain.waterLevelAt( x, z ) );
		if ( bg ) {

			const m = new Mesh( bg, new MeshStandardMaterial( { vertexColors: true, roughness: 0.9, side: DoubleSide } ) );
			m.castShadow = m.receiveShadow = true;
			bg.computeBoundsTree();
			this.root.add( m );
			this.solids.push( m );
			this.bridgeMesh = m;

		}
		this.water = new Water( this.root, this.terrain, osm.waterways || [] );
		this.loadStatus = 'Planting trees…';
		await tick();
		this.props = new Props( this.root, city, this );
		for ( const m of this.props.solid.children ) this.solids.push( m );
		// the LiDAR-measured near field around the birdhouse: yard, parked cars, bike shelter, hedges; its trees replace the pack's there
		try {

			this.nearfield = new NearField( this );
			this.root.add( this.nearfield.group );
			for ( const m of this.nearfield.solids ) this.solids.push( m );

		} catch ( e ) {

			console.warn( 'near field not built', e );
			this.nearfield = null;

		}
		// the Grosse Schanze and the terrace in front of the ExWi: the park on the station roof (in the pack only a flat roof)
		try {

			this.schanze = new Schanze( this );
			this.root.add( this.schanze.group );
			for ( const m of this.schanze.solids ) this.solids.push( m );

		} catch ( e ) {

			console.warn( 'Grosse Schanze not built', e );
			this.schanze = null;

		}
		// trains on the railway lines (and steel rails along the ground tracks)
		try {

			this.loadStatus = 'Putting trains on the tracks…';
			await tick();
			this.trains = new Trains( this, city, { count: this.quality.trains ?? 8 } );
			this.root.add( this.trains.group );

		} catch ( e ) {

			console.warn( 'trains not built', e );
			this.trains = null;

		}
		let treeList = this.nearfield ? nearTrees( city.trees ) : city.trees;
		if ( this.schanze ) treeList = this.schanze.trees( treeList );
		this.trees = new TreeField( this.root, treeList, { season: this.season, lodScale: this.quality.treeLod || 1 } );
		this.tilesLoaded.vegetation = 1;
		this.loadStatus = '';
		this.onStatus( 'city-ready' );

	}

	// ---------------------------------------------------------------------------- buildings

	async _buildBuildings( city, arr ) {

		const B = city.buildings;
		const qp = B.qp;
		const pi = arr( 'b_pos' ), wu = arr( 'b_wu' ), wl = arr( 'b_wl' ), vr = arr( 'b_vr' ), ev = arr( 'b_ev' ), bid = arr( 'b_bid' ), idx = arr( 'b_idx' );
		const nv = B.vertexCount;
		const pos = new Float32Array( nv * 3 );
		for ( let i = 0; i < pos.length; i ++ ) pos[ i ] = pi[ i ] * qp;
		const wall = new Float32Array( nv * 4 ), bld = new Float32Array( nv * 4 ), tint = new Uint8Array( nv * 4 );
		const meta = B.meta;
		const bh = ( s ) => { const v = Math.sin( s * 12.9898 ) * 43758.5453; return v - Math.floor( v ); };
		const per = meta.map( ( m, i ) => {

			const h1 = bh( i * 1.31 + ( m.egid % 977 ) * 0.01 ), h2 = bh( i * 2.17 + 3.3 );
			const bay = 2.3 + 0.9 * bh( i * 0.73 + 1.1 );
			// landmark buildings (kind >= 10): documented bay width; h2 carries the height of the concrete plinth (m / 32)
			if ( m.kind >= 10 ) return [ m.bay, h1, Math.min( 1, ( m.off || 0 ) / 32 ), m.kind ];
			return [ m.kind === 2 ? 5.0 : bay, h1, h2, m.kind ];

		} );
		this.buildingBay = per.map( p => p[ 0 ] );
		this._bid = bid; // building index per vertex (collision: which building a hit belongs to)
		// the two buildings modelled in 3D (landmarks3d.js): Gesellschaftsstrasse 6 keeps its pack walls as the collision surface (the
		// office and the birdhouse placement measure on them) but they are not drawn; the ExWi pack mesh is dropped completely (its roof
		// box and the cores rising out of its roof are in no photograph) and replaced by the model's own collision
		const lmG6 = meta.findIndex( m => m.kind === 14 ), lmEx = meta.findIndex( m => m.kind === 12 );
		this._lm = { g6: lmG6 >= 0 ? { walls: extractWalls( pos, idx, bid, wu, wl, lmG6 ), meta: meta[ lmG6 ] } : null, exwi: lmEx >= 0 };
		// measured roof colour (orthophoto, tools/stage-ortho.mjs): rgb + 255 as the "measured" flag; 0 = use the procedural palette
		const roofTint = meta.map( m => m.roof === undefined ? [ 0, 0, 0, 0 ] : [ ( m.roof >> 16 ) & 255, ( m.roof >> 8 ) & 255, m.roof & 255, 255 ] );
		for ( let i = 0; i < nv; i ++ ) {

			wall[ i * 4 ] = wu[ i ] / 100; wall[ i * 4 + 1 ] = wl[ i ] / 100; wall[ i * 4 + 2 ] = vr[ i ] / 100; wall[ i * 4 + 3 ] = ev[ i ] / 100;
			const p = per[ bid[ i ] ];
			bld[ i * 4 ] = p[ 0 ]; bld[ i * 4 + 1 ] = p[ 1 ]; bld[ i * 4 + 2 ] = p[ 2 ]; bld[ i * 4 + 3 ] = p[ 3 ];
			tint.set( roofTint[ bid[ i ] ], i * 4 );

		}
		// flat normals (every vertex belongs to one planar face group)
		const nor = new Float32Array( nv * 3 );
		const A = new Vector3(), Bv = new Vector3(), Cv = new Vector3(), e1 = new Vector3(), e2 = new Vector3();
		for ( let t = 0; t < idx.length; t += 3 ) {

			const a = idx[ t ], b = idx[ t + 1 ], c = idx[ t + 2 ];
			A.set( pos[ a * 3 ], pos[ a * 3 + 1 ], pos[ a * 3 + 2 ] );
			Bv.set( pos[ b * 3 ], pos[ b * 3 + 1 ], pos[ b * 3 + 2 ] );
			Cv.set( pos[ c * 3 ], pos[ c * 3 + 1 ], pos[ c * 3 + 2 ] );
			e1.subVectors( Bv, A ); e2.subVectors( Cv, A ); e1.cross( e2 );
			for ( const v of [ a, b, c ] ) {

				nor[ v * 3 ] += e1.x; nor[ v * 3 + 1 ] += e1.y; nor[ v * 3 + 2 ] += e1.z;

			}

		}
		for ( let i = 0; i < nv; i ++ ) {

			const l = Math.hypot( nor[ i * 3 ], nor[ i * 3 + 1 ], nor[ i * 3 + 2 ] ) || 1;
			nor[ i * 3 ] /= l; nor[ i * 3 + 1 ] /= l; nor[ i * 3 + 2 ] /= l;

		}
		const aPos = new BufferAttribute( pos, 3 ), aNor = new BufferAttribute( nor, 3 ), aWall = new BufferAttribute( wall, 4 ), aBld = new BufferAttribute( bld, 4 ), aTint = new BufferAttribute( tint, 4, true );
		this.facadeMat = createFacadeMaterial( THREE );
		// collision uses its own meshes (same geometry and BVH, not drawn) with a two-sided material: the swisstopo shells are open
		// underneath (floors and eave soffits are not drawn), so a front-side-only ray test let the bird slip in from below or
		// from behind a face and then fly around inside a building
		this.collideMat = new MeshBasicMaterial( { side: DoubleSide } );
		this.buildingGroup = new Group();
		let done = 0;
		const cellGeometry = ix => {

			const g = new BufferGeometry();
			g.setAttribute( 'position', aPos );
			g.setAttribute( 'normal', aNor );
			g.setAttribute( 'aWall', aWall );
			g.setAttribute( 'aBld', aBld );
			g.setAttribute( 'aTint', aTint );
			g.setIndex( new BufferAttribute( ix, 1 ) );
			g.computeBoundingSphere();
			g.computeBoundsTree();
			return g;

		};
		for ( const c of B.cells ) {

			const raw = idx.slice( c.start, c.start + c.count );
			let rIx = raw, cIx = raw;
			if ( lmG6 >= 0 || lmEx >= 0 ) {

				const r = [], k = [];
				for ( let t = 0; t < raw.length; t += 3 ) {

					const a = raw[ t ], b = bid[ a ];
					if ( b === lmEx ) continue;
					const tri = [ raw[ t ], raw[ t + 1 ], raw[ t + 2 ] ];
					k.push( ...tri );
					if ( ! ( b === lmG6 && Math.abs( nor[ a * 3 + 1 ] ) < 0.35 ) ) r.push( ...tri );

				}
				if ( r.length !== raw.length ) rIx = Uint32Array.from( r );
				if ( k.length !== raw.length ) cIx = Uint32Array.from( k );

			}
			const g = cellGeometry( rIx );
			const gc = cIx === rIx ? g : cellGeometry( cIx );
			const m = new Mesh( g, this.facadeMat );
			m.castShadow = m.receiveShadow = true;
			this.buildingGroup.add( m );
			const cm = new Mesh( gc, this.collideMat );
			cm.matrixAutoUpdate = false;
			cm.updateMatrixWorld( true );
			this.solids.push( cm );
			if ( ++ done % 6 === 0 ) {

				this.loadStatus = `Raising buildings… ${Math.round( 100 * done / B.cells.length )} %`;
				await tick();

			}

		}
		this.root.add( this.buildingGroup );

	}

	// ---------------------------------------------------------------------------- queries

	/** height of whatever a bird can stand on / hit: terrain or the water surface */
	heightAt( x, z ) {

		return this.terrain ? this.terrain.heightAt( x, z ) : 0;

	}

	waterLevelAt( x, z ) {

		return this.terrain ? this.terrain.waterLevelAt( x, z ) : NaN;

	}

	/**
	 * The ground exactly as it is drawn (street, park and grass layers; the terrain mesh where nothing is drawn), as a ray hit.
	 * heightAt() is the 2 m height grid: a few cm off on grass and more on steep ground, so standing and placing use this.
	 */
	groundHit( x, z, fromY, far = 4 ) {

		if ( ! this.terrain ) return null;
		let y = this.streets ? this.streets.groundY( x, z, fromY, far ) : NaN;
		if ( y !== y ) {

			// nothing drawn on top: the terrain mesh itself, or the water surface
			y = this.terrain.meshAt( x, z );
			if ( y > fromY || y < fromY - far ) y = NaN;

		}
		// the yard paving of the near field and the park on the station roof lie over the street layer
		const ny = this.overlayY( x, z, fromY, far );
		if ( ny === ny && ! ( ny <= y ) ) y = ny;
		if ( y !== y ) return null;
		return { point: new Vector3( x, y, z ), normal: this._terrainNormal( x, z ), distance: fromY - y, layer: 'terrain', object: this.terrain.group };

	}

	/** top of the ground at (x, z) for something at height y: exact (as drawn) when it is near the ground, the height grid when far above it */
	surfaceY( x, z, y ) {

		const h = this.heightAt( x, z );
		if ( ! this.streets || y - h > 2.5 ) return h;
		const top = Math.max( y, h ) + 1;
		let e = this.streets.groundY( x, z, top, top - h + 2 );
		// nothing drawn on top: the terrain mesh as drawn (as groundHit; the grid can lie a few decimetres above it next to paving)
		if ( e !== e ) e = this.terrain.meshAt( x, z );
		const ny = this.overlayY( x, z, top, top - h + 2 );
		if ( ny > e ) e = ny;
		return e === e ? e : h;

	}

	/** the highest overlay ground (near-field paving, the park on the station roof) under (x, z) seen from fromY, or NaN */
	overlayY( x, z, fromY, far ) {

		let y = this.nearfield ? this.nearfield.groundY( x, z, fromY, far ) : NaN;
		const s = this.schanze ? this.schanze.groundY( x, z, fromY, far ) : NaN;
		if ( s === s && ! ( s <= y ) ) y = s;
		return y;

	}

	/** top of the ground where something is placed from above: the park on the station roof lies far above the height grid there */
	placeTop( x, z ) {

		const h = this.heightAt( x, z ), s = this.schanze ? this.schanze.topAt( x, z ) : NaN;
		return s > h ? s : h;

	}

	groundClassAt( x, z ) {

		if ( ! this.gclass ) return 0;
		const t = this.terrain, n = t.n;
		const i = Math.round( ( x + t.RT ) / t.step ), j = Math.round( ( z + t.RT ) / t.step );
		if ( i < 0 || j < 0 || i >= n || j >= n ) return 0;
		const wl = t.waterLevelAt( x, z );
		if ( wl === wl && wl - t.bedAt( x, z ) > 0.12 ) return GROUND_CLASS.water;
		return this.gclass[ j * n + i ];

	}

	_terrainNormal( x, z ) {

		const e = 1.0;
		const nx = this.heightAt( x - e, z ) - this.heightAt( x + e, z ), nz = this.heightAt( x, z - e ) - this.heightAt( x, z + e );
		return new Vector3( nx, 2 * e, nz ).normalize();

	}

	_rayTerrain( o, d, far ) {

		if ( ! this.terrain ) return null;
		let t = 0;
		let gap = o.y - this.heightAt( o.x, o.z );
		if ( gap < 0 ) return null;
		const hz = Math.hypot( d.x, d.z );
		const close = Math.max( 0, - d.y ) + 3 * hz;
		if ( close < 1e-6 ) return null;
		let n = 0;
		while ( t < far && n ++ < 4000 ) {

			const step = Math.max( 0.15, gap / close * 0.9 );
			const t2 = Math.min( far, t + step );
			const y = o.y + d.y * t2, h = this.heightAt( o.x + d.x * t2, o.z + d.z * t2 );
			if ( y <= h ) {

				let lo = t, hi = t2;
				for ( let k = 0; k < 14; k ++ ) {

					const mid = ( lo + hi ) / 2;
					if ( o.y + d.y * mid <= this.heightAt( o.x + d.x * mid, o.z + d.z * mid ) ) hi = mid; else lo = mid;

				}
				const p = o.clone().addScaledVector( d, hi );
				const normal = this._terrainNormal( p.x, p.z );
				if ( normal.dot( d ) > 0 ) normal.negate();
				return { point: p, normal, distance: hi, layer: 'terrain', object: this.terrain.group };

			}
			gap = y - h;
			t = t2;
			if ( t >= far ) break;

		}
		return null;

	}

	/** Closest hit among the requested layers. dir must be normalised. */
	raycast( origin, dir, far = 100, layers = [ 'terrain', 'buildings', 'trees' ] ) {

		let best = null;
		const take = h => {

			if ( h && ( ! best || h.distance < best.distance ) ) best = h;

		};
		for ( const l of layers ) {

			if ( l === 'terrain' ) take( this._rayTerrain( origin, dir, far ) );
			else if ( l === 'buildings' && this.solids.length ) {

				const rc = this.raycaster;
				const farB = best ? Math.min( far, best.distance ) : far;
				let travelled = 0, h = null;
				for ( let it = 0; it < 3; it ++ ) {

					rc.set( it ? this._rv : origin, dir );
					rc.near = 0; rc.far = farB - travelled;
					let hits;
					try {

						hits = rc.intersectObjects( this.solids, false );

					} catch ( e ) {

						hits = [];

					}
					h = hits[ 0 ] || null;
					if ( ! h || ! this._inCarve( h.point ) ) break;
					// the hit is in the window opening that has been cut out of the wall: carry on behind it
					travelled += h.distance + 0.02;
					this._rv.copy( h.point ).addScaledVector( dir, 0.02 );
					h = null;

				}
				if ( h ) {

					const normal = h.face ? h.face.normal.clone().transformDirection( h.object.matrixWorld ) : new Vector3( 0, 1, 0 );
					if ( normal.dot( dir ) > 0 ) normal.negate();
					const res = { point: h.point.clone(), normal, distance: h.distance + travelled, layer: 'buildings', object: h.object };
					const g = h.object.geometry;
					if ( g.attributes.aWall && h.face ) res.wall = this._wallInfo( g, h );
					take( res );

				}
				if ( this.office ) take( this.office.raycast( origin, dir, best ? Math.min( far, best.distance ) : far ) );

			} else if ( l === 'trees' && this.trees && far <= 400 ) {

				const h = this.trees.raycast( origin, dir, best ? Math.min( far, best.distance ) : far );
				if ( h ) take( { ...h, layer: 'trees', object: this.trees.group } );

			}

		}
		return best;

	}

	/**
	 * Keep a sphere (centre p, radius r) clear of the building surfaces: moves p out along the direction from the closest surface
	 * point, up to three times (corners). Rays alone let a bird that slides along a wall at a grazing angle creep closer every
	 * step until it ends up behind the face. Returns true when p was moved; `normalOut` receives the last push direction.
	 * skipUp: ignore surfaces facing up (the roof / ground a standing bird stands on).
	 */
	pushOut( p, r, { skipUp = false, normalOut = null } = {} ) {

		let moved = false;
		const d = this._pd || ( this._pd = new Vector3() );
		for ( let it = 0; it < 3; it ++ ) {

			const best = this._closest( p, r );
			if ( ! best ) break;
			if ( this.carve && this._inCarve( best ) ) break; // the window opening cut out of the facade (attachOffice)
			const n = this._faceNormal( best.g, best.fi );
			if ( skipUp && n.y > 0.6 ) break;
			d.copy( p ).sub( best );
			const len = d.length();
			if ( len > 1e-6 ) d.divideScalar( len );
			else d.copy( n ); // exactly on the surface: leave along the face normal
			// walls face outwards (stage-pack keeps the outward copy of every face): a point just behind a wall belongs in front of it.
			// Roof faces are open sheets (eaves have no soffit), so a point under one simply moves away from it.
			if ( Math.abs( n.y ) < 0.35 && d.dot( n ) < 0 ) d.copy( n );
			p.copy( best ).addScaledVector( d, r * 1.002 );
			if ( normalOut ) normalOut.copy( d );
			moved = true;

		}
		return moved;

	}

	/**
	 * Last line of defence, once per frame: did the move from `a` to `b` pass through the front of a wall (a crack in a source mesh,
	 * two buildings sharing a wall, ...)? Then put b back in front of that wall and return its outward normal, else null.
	 */
	guardWallCrossing( a, b, r ) {

		const dir = this._gd || ( this._gd = new Vector3() );
		dir.copy( b ).sub( a );
		const L = dir.length();
		if ( L < 1e-5 ) return null;
		dir.divideScalar( L );
		const rc = this.raycaster;
		rc.set( a, dir );
		rc.near = 0; rc.far = L + r;
		let hits;
		try {

			hits = rc.intersectObjects( this.solids, false );

		} catch ( e ) {

			return null;

		}
		for ( const h of hits ) {

			if ( ! h.face || ( this.carve && this._inCarve( h.point ) ) ) continue;
			const n = h.face.normal;
			if ( Math.abs( n.y ) >= 0.35 || n.dot( dir ) >= 0 ) continue; // roofs, and walls left from behind
			b.copy( h.point ).addScaledVector( n, r * 1.5 );
			return n.clone();

		}
		return null;

	}

	/** more drawn objects the chase camera keeps out of (the birdhouse, ...) */
	addCameraRoot( obj ) {

		( this._camRoots || ( this._camRoots = [] ) ).push( obj );
		this._camSet = null;

	}

	/**
	 * The meshes the chase camera must stay out of, as they are drawn (the collision proxies are smaller or simpler: car bodies are boxes,
	 * hedges are prisms, the office walls only answer rays): the near field (cars, hedges, shelter, fence), the park on the station roof,
	 * the office (room, furniture, the man), the birdhouse. Each gets a BVH; instanced and skinned meshes are left out.
	 */
	_cameraSet() {

		if ( this._camSet ) return this._camSet;
		const list = [];
		const add = root => root && root.traverse( o => {

			if ( ! o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || ! o.geometry?.attributes?.position ) return;
			if ( o.geometry.attributes.position.count < 3 ) return;
			if ( ! o.geometry.boundsTree ) o.geometry.computeBoundsTree();
			if ( ! o.geometry.boundingSphere ) o.geometry.computeBoundingSphere();
			list.push( o );

		} );
		add( this.nearfield?.group );
		add( this.schanze?.group );
		add( this.office?.group );
		// G6 and the ExWi as modelled: their window recesses, ledges and sills stand in front of the collision walls (the pack's planes)
		add( this.landmarks?.group );
		for ( const r of this._camRoots || [] ) add( r );
		this._camSet = list;
		return list;

	}

	/** world-space bounding sphere of a camera-set mesh (o._cs), cached for meshes that do not move */
	_camSphere( o ) {

		const c = o._cs || ( o._cs = { c: new Vector3(), r: 0, m: new Matrix4().set( 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ) } );
		if ( ! c.m.equals( o.matrixWorld ) ) {

			const bs = o.geometry.boundingSphere;
			c.m.copy( o.matrixWorld );
			c.c.copy( bs.center ).applyMatrix4( o.matrixWorld );
			c.r = bs.radius * o.matrixWorld.getMaxScaleOnAxis();
			c.inv = c.inv || new Matrix4();
			c.inv.copy( o.matrixWorld ).invert();
			c.s = o.matrixWorld.getMaxScaleOnAxis();

		}
		return c;

	}

	/**
	 * Distance along a ray to the first thing the chase camera must not pass: buildings and terrain, trunks and thick branches, every
	 * drawn mesh of the camera set (both faces) and the trains. null when nothing is hit within far.
	 */
	cameraRay( origin, dir, far ) {

		let best = far;
		const h = this.raycast( origin, dir, far, [ 'terrain', 'buildings' ] );
		if ( h ) best = Math.min( best, h.distance );
		const t = this.trees && this.trees.raycast( origin, dir, best, 0.06 );
		if ( t ) best = Math.min( best, t.distance );
		const ray = this._cray || ( this._cray = new Ray() ), o2 = this._co2 || ( this._co2 = new Vector3() );
		for ( const m of this._cameraSet() ) {

			if ( ! m.visible && ! m.userData.cameraSolid ) continue;
			const cs = this._camSphere( m );
			// sphere vs. segment
			o2.copy( cs.c ).sub( origin );
			const along = MathUtils.clamp( o2.dot( dir ), 0, best );
			if ( o2.addScaledVector( dir, - along ).lengthSq() > cs.r * cs.r ) continue;
			ray.origin.copy( origin ).applyMatrix4( cs.inv );
			ray.direction.copy( dir ).transformDirection( cs.inv );
			const hit = m.geometry.boundsTree.raycastFirst( ray, DoubleSide, 0, best / cs.s * 1.0001 );
			if ( hit ) {

				const d = hit.point.applyMatrix4( m.matrixWorld ).distanceTo( origin );
				if ( d < best ) best = d;

			}

		}
		const cb = this.nearfield?.cameraBoxRay( origin, dir, best );
		if ( cb != null && cb < best ) best = cb;
		const tr = this.trains?.cameraRay( origin, dir, best );
		if ( tr != null && tr < best ) best = tr;
		return best < far ? best : null;

	}

	/**
	 * Distance from p to the nearest surface the chase camera must keep off (the same set as cameraRay), up to maxD. `away` (optional
	 * Vector3) receives the direction from the nearest surface point towards p (for the building / drawn surfaces; zero if none).
	 */
	cameraClearance( p, maxD, away = null ) {

		let best = maxD;
		if ( away ) away.set( 0, 0, 0 );
		const c = this._closest( p, best );
		if ( c ) {

			best = Math.min( best, c.dist );
			if ( away ) away.copy( p ).sub( c );

		}
		if ( this.trees ) best = Math.min( best, this.trees.clearance( p, best ) );
		const lp = this._clp || ( this._clp = new Vector3() ), tgt = this._clt || ( this._clt = {} );
		for ( const m of this._cameraSet() ) {

			if ( ! m.visible && ! m.userData.cameraSolid ) continue;
			const cs = this._camSphere( m );
			if ( cs.c.distanceTo( p ) > cs.r + best ) continue;
			lp.copy( p ).applyMatrix4( cs.inv );
			const r = m.geometry.boundsTree.closestPointToPoint( lp, tgt, 0, best / cs.s );
			if ( r && r.distance * cs.s < best ) {

				best = r.distance * cs.s;
				if ( away ) away.copy( p ).sub( r.point.applyMatrix4( m.matrixWorld ) );

			}

		}
		const cb = this.nearfield?.cameraBoxClearance( p, best );
		if ( cb != null && cb < best ) best = Math.max( 0, cb );
		const tr = this.trains?.clearance( p, best );
		if ( tr != null && tr < best ) best = Math.max( 0, tr );
		return best;

	}

	/** Closest point on any building surface within maxD of p (Vector3 with .g geometry and .fi face index), or null. */
	_closest( p, maxD ) {

		const cp = this._cp || ( this._cp = {} );
		let best = null, bestD = maxD;
		for ( const m of this.solids ) {

			const g = m.geometry, bs = g.boundingSphere;
			if ( ! g.boundsTree || bs.center.distanceTo( p ) > bs.radius + maxD ) continue;
			const t = g.boundsTree.closestPointToPoint( p, cp, 0, bestD );
			if ( t && t.distance < bestD ) {

				bestD = t.distance;
				best = best || ( this._cb || ( this._cb = new Vector3() ) );
				best.copy( t.point );
				best.fi = t.faceIndex; best.g = g; best.dist = t.distance;

			}

		}
		return best;

	}

	_faceNormal( g, fi ) {

		const ix = g.index.array, P = g.attributes.position.array;
		const a = ix[ fi * 3 ] * 3, b = ix[ fi * 3 + 1 ] * 3, c = ix[ fi * 3 + 2 ] * 3;
		const ux = P[ b ] - P[ a ], uy = P[ b + 1 ] - P[ a + 1 ], uz = P[ b + 2 ] - P[ a + 2 ];
		const vx = P[ c ] - P[ a ], vy = P[ c + 1 ] - P[ a + 1 ], vz = P[ c + 2 ] - P[ a + 2 ];
		const n = this._fn || ( this._fn = new Vector3() );
		return n.set( uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx ).normalize();

	}

	/** Is this point inside the window opening that was cut out of the facade (see attachOffice)? */
	_inCarve( p ) {

		const c = this.carve;
		if ( ! c ) return false;
		const d = this._cv.copy( p ).sub( c.centre );
		return Math.abs( d.dot( c.right ) ) < c.hx && Math.abs( d.dot( c.up ) ) < c.hy && Math.abs( d.dot( c.normal ) ) < c.hz;

	}

	/** Build the office behind the birdhouse window: `position` = floor on the outer wall plane below the birdhouse mullion. */
	attachOffice( position, quaternion ) {

		this.detachOffice();
		const office = new Office();
		office.setTransform( position, quaternion );
		office.setNight( this.night );
		this.root.add( office.group );
		this.office = office;
		this._camSet = null; // the chase camera's obstacle set takes the office in
		this.landmarks?.setOffice( true );
		const c = this.carve = office.carve();
		const u = facadeUniforms;
		u.uOpC.value = [ c.centre.x, c.centre.y, c.centre.z, 1 ];
		u.uOpR.value = [ c.right.x, c.right.y, c.right.z, c.hx ];
		u.uOpU.value = [ c.up.x, c.up.y, c.up.z, c.hy ];
		u.uOpN.value = [ c.normal.x, c.normal.y, c.normal.z, c.hz ];
		return office;

	}

	detachOffice() {

		facadeUniforms.uOpC.value = [ 0, 0, 0, 0 ];
		this.landmarks?.setOffice( false );
		if ( ! this.office ) return;
		this.root.remove( this.office.group );
		this.office.dispose();
		this.office = null;
		this.carve = null;

	}

	/** Which wall bay a hit point belongs to (matches the window grid drawn by the facade shader). */
	_wallInfo( g, h ) {

		const w = g.attributes.aWall, b = g.attributes.aBld;
		const L = w.getY( h.face.a );
		if ( L < 0.5 ) return null;
		const pos = g.attributes.position;
		const n = h.face.normal;
		const hl = Math.hypot( n.x, n.z ) || 1;
		const tx = - n.z / hl, tz = n.x / hl;
		const ua = w.getX( h.face.a ) + ( ( h.point.x - pos.getX( h.face.a ) ) * tx + ( h.point.z - pos.getZ( h.face.a ) ) * tz );
		const bay = b.getX( h.face.a );
		const nB = Math.max( 1, Math.floor( L / bay + 0.5 ) );
		const bw = L / nB;
		const eave = w.getW( h.face.a );
		const baseY = pos.getY( h.face.a ) - ( w.getZ( h.face.a ) - 5 );
		const kind = b.getW( h.face.a );
		const nF = kind === 14 ? 4 : Math.max( 1, Math.floor( eave / 3.1 + 0.5 ) ); // 14 = Gesellschaftsstrasse 6 (g6.js): four storeys of 3.76 m
		return { u: ua, length: L, bays: nB, bayWidth: bw, fromStart: ua / bw, tangent: [ tx, tz ], baseY, eave, storeys: nF, storeyHeight: eave / nF, h2: b.getZ( h.face.a ), kind };

	}

	terrainHeight( x, z ) {

		return this.terrain ? this.heightAt( x, z ) : null;

	}

	setNight( n ) {

		this.night = n;
		facadeUniforms.uNight.value = n;
		this.props?.setNight( n );
		this.office?.setNight( n );
		this.landmarks?.setNight( n );

	}

	setSeason( s ) {

		this.season = s;
		this.trees?.setSeason( s );

	}

	update( dt = 0.016, focus = null ) {

		if ( this.disposed ) return;
		if ( this.trees && focus ) this.trees.update( dt, focus );
		if ( this.terrain && focus ) this.terrain.update( focus, 6 );
		this.water?.update( dt );
		this.trains?.update( dt );

	}

	resize() {}

	setErrorTarget( q ) {

		this.quality = q;
		if ( this.trees ) this.trees.lodScale = q.treeLod || 1;

	}

	dispose() {

		this.disposed = true;
		this.detachOffice();
		this.trees?.dispose();
		this.nearfield?.dispose();
		this.schanze?.dispose();
		this.trains?.dispose();
		this.props?.dispose();
		this.terrain?.dispose();
		this.streets?.dispose();
		this.water?.dispose();
		this.scene.remove( this.root );
		this.root.traverse( o => {

			if ( o.geometry ) {

				o.geometry.disposeBoundsTree?.();
				o.geometry.dispose();

			}

		} );
		for ( const m of this.solids ) {

			// collision-only geometry (cells holding a landmark, the landmark model's collision) is not under the root
			if ( m.parent ) continue;
			m.geometry.disposeBoundsTree?.();
			m.geometry.dispose();

		}
		this.landmarks?.dispose();
		for ( const m of [ this.facadeMat, this.collideMat ] ) m?.dispose();
		this.solids.length = 0;
		this.groundTex?.dispose();

	}

}
