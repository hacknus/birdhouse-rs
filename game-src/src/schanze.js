// The Grosse Schanze: the park terrace on the roof of the railway station and its car park, in front of the university main building,
// and the paved terrace in front of the ExWi, measured from the swissSURFACE3D point cloud and laid out after OpenStreetMap
// (tools/stage-schanze.mjs -> data/schanze.json). In the city pack this is the flat roof of one building, with the park drawn on the
// rails under it; here the park is draped on the measured terrace surface (never below the pack's roof):
//   - the paved terrace, the lawn, the playground, the plazas, a basin, the paths and steps (OSM, clipped to the roof park)
//   - the parapet along every drop (to the car park deck, the bus terminal, the tracks and the courtyards by the ExWi), as high as
//     the point cloud shows it (about 0.6-1.3 m; where the rim is not resolved, 1 m)
//   - the six oval raised features of the terrace in front of the ExWi (skylights or planters, the orthophoto does not tell which):
//     concrete rims with a glass top, at their measured size and height
//   - benches: bench-like objects in the point cloud (long, narrow, seat to backrest height; OSM has none on the terrace)
//   - the Haller monument: a figure on a pedestal at its measured position and height (the figure itself is generic)
//   - the trees standing on the terrace (individual crowns from the point cloud), which the pack does not have
// The park surface is also ground (groundY: the bird stands and the worms lie on it) and a collision surface.
import {
	Group, Mesh, BufferGeometry, Float32BufferAttribute, MeshStandardMaterial, Color, Vector2, Vector3, ShapeUtils, BoxGeometry,
	CylinderGeometry, SphereGeometry, LatheGeometry, Matrix4, Quaternion, Raycaster, DoubleSide,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import DATA from './data/schanze.json';

const LIFT = 0.035; // the park above the measured surface / the pack's roof
// colours as the city pack's street layer (tools/stage-streets.mjs), so the terrace joins the park drawn on the natural ground
const LAYERS = [
	[ 'base', 0xbdb9b0, 0.07 ], // the paved terrace and the promenade: light concrete paving, mottled (the layers are a partition: nothing overlaps)
	[ 'grass', 0x88ae64, 0.06 ],
	[ 'playground', 0xcc9b7c, 0.04 ],
	[ 'plaza', 0xcfc2a2, 0.04 ],
	[ 'water', 0x5d7f8f, 0.02 ],
	[ 'path', 0xcfc3a3, 0.04 ],
	[ 'steps', 0xe0d8c4, 0.03 ],
];
const UP = new Vector3( 0, 1, 0 ), DOWN = new Vector3( 0, - 1, 0 );

function rng( seed ) {

	let s = seed >>> 0;
	return () => { s = ( s * 1664525 + 1013904223 ) >>> 0; return s / 4294967296; };

}

function paint( g, c ) {

	const n = g.attributes.position.count, a = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) { a[ i * 3 ] = c.r; a[ i * 3 + 1 ] = c.g; a[ i * 3 + 2 ] = c.b; }
	g.setAttribute( 'color', new Float32BufferAttribute( a, 3 ) );
	return g;

}

function clean( g ) {

	const n = g.index ? g.toNonIndexed() : g;
	if ( n !== g ) g.dispose();
	for ( const k of Object.keys( n.attributes ) ) if ( ! [ 'position', 'normal', 'color' ].includes( k ) ) n.deleteAttribute( k );
	if ( ! n.attributes.normal ) n.computeVertexNormals();
	return n;

}

/** the park mask (0.5 m cells) and the level grid (2 m) of the stage */
class Terrace {

	constructor( D ) {

		this.x0 = D.x0; this.z0 = D.z0; this.cell = D.cell; this.n = D.n;
		const m = this.mask = new Uint8Array( D.n * D.n );
		D.mask.rows.forEach( ( row, k ) => {

			const j = D.mask.j0 + k;
			for ( let q = 0; q < row.length; q += 2 ) m.fill( 1, j * D.n + row[ q ], j * D.n + row[ q ] + row[ q + 1 ] );

		} );
		const bin = atob( D.grid.data ), lv = new Int8Array( bin.length );
		for ( let i = 0; i < bin.length; i ++ ) lv[ i ] = ( bin.charCodeAt( i ) << 24 ) >> 24;
		this.lv = lv; this.ng = D.grid.n; this.gc = D.cell * D.grid.g; this.step = D.grid.step; this.level = D.level;

	}

	inside( x, z ) {

		const i = Math.floor( ( x - this.x0 ) / this.cell ), j = Math.floor( ( z - this.z0 ) / this.cell );
		return i >= 0 && j >= 0 && i < this.n && j < this.n && this.mask[ j * this.n + i ] === 1;

	}

	/** within r of the park (for the trees at its edge) */
	near( x, z, r ) {

		for ( let a = - r; a <= r; a += this.cell ) for ( let b = - r; b <= r; b += this.cell ) if ( this.inside( x + a, z + b ) ) return true;
		return false;

	}

	levelAt( x, z ) {

		const n = this.ng, fi = ( x - this.x0 ) / this.gc - 0.5, fj = ( z - this.z0 ) / this.gc - 0.5;
		const i = Math.max( 0, Math.min( n - 2, Math.floor( fi ) ) ), j = Math.max( 0, Math.min( n - 2, Math.floor( fj ) ) );
		const u = Math.min( 1, Math.max( 0, fi - i ) ), v = Math.min( 1, Math.max( 0, fj - j ) ), c = j * n + i, L = this.lv;
		const h = ( L[ c ] * ( 1 - u ) + L[ c + 1 ] * u ) * ( 1 - v ) + ( L[ c + n ] * ( 1 - u ) + L[ c + n + 1 ] * u ) * v;
		return this.level + h * this.step;

	}

}

export class Schanze {

	constructor( world ) {

		this.world = world;
		this.group = new Group();
		this.group.name = 'schanze';
		this.solids = [];
		this.disposables = [];
		this._coll = [];
		this.T = new Terrace( DATA );
		this._surf = new Map();
		this._layout();
		this._parapets();
		this._ovals();
		this._benches();
		this._monument();
		this._buildCollision();
		// from here on the world's rays see this park's own solids: the construction probes answer from their caches only
		this._frozen = true;

	}

	/**
	 * The park surface (no lift): the measured terrace, never below what the pack draws there: its roof, or the ground. Next to the
	 * roof's edge on the natural ground the surface stays at the roof's height for 1.5 m and then ramps down to the ground over 2.5 m,
	 * so the edge of the pack's roof (up to 0.8 m above the natural lawn) is buried under the park.
	 */
	surf( x, z ) {

		const k = Math.round( x * 20 ) + ':' + Math.round( z * 20 );
		let y = this._surf.get( k );
		if ( y !== undefined ) return y;
		const w = this.world, lv = this.T.levelAt( x, z );
		const g = w.groundHit( x, z, lv + 2.2, 4 ), gy = g ? g.point.y : - Infinity;
		const r = this._roofAt( x, z );
		if ( r === r ) y = Math.max( lv, r, gy );
		else {

			// the natural ground beside the roof: the nearest roof cell within 4 m
			let best = Infinity, ry = NaN;
			const ci = Math.floor( x ), cj = Math.floor( z );
			for ( let b = - 4; b <= 4; b ++ ) for ( let a = - 4; a <= 4; a ++ ) {

				const yy = this._roofCell( ci + a, cj + b );
				if ( yy !== yy ) continue;
				const d = Math.hypot( ci + a + 0.5 - x, cj + b + 0.5 - z ) - 0.5;
				if ( d < best ) { best = d; ry = yy; }

			}
			const base = gy > - Infinity ? gy : lv;
			if ( ry === ry && ry > base ) y = best <= 1.5 ? ry : best >= 4 ? base : ry - ( ry - base ) * ( best - 1.5 ) / 2.5;
			else y = base;

		}
		this._surf.set( k, y );
		return y;

	}

	/** the pack's roof under the terrace in the 1 m cell of (x, z), NaN where there is none */
	_roofAt( x, z ) {

		return this._roofCell( Math.floor( x ), Math.floor( z ) );

	}

	/** no pack roof under the terrace in this 1 m cell, and more than 2 m of open air below it */
	_openBelow( i, j ) {

		if ( this._roofCell( i, j ) === this._roofCell( i, j ) ) return false;
		const m = this._open || ( this._open = new Map() ), k = i * 100003 + j;
		let v = m.get( k );
		if ( v === undefined && this._frozen ) return false;
		if ( v === undefined ) {

			const x = i + 0.5, z = j + 0.5, top = this.surf( x, z ), w = this.world;
			const st = w.streets ? w.streets.groundY( x, z, top - 0.2, 40 ) : NaN, tm = w.terrain ? w.terrain.meshAt( x, z ) : NaN;
			const below = Math.max( st === st ? st : - Infinity, tm === tm ? tm : - Infinity );
			v = top - below > 2;
			m.set( k, v );

		}
		return v;

	}

	_roofCell( i, j ) {

		const m = this._roofs || ( this._roofs = new Map() ), k = i * 100003 + j;
		let y = m.get( k );
		if ( y === undefined && this._frozen ) return NaN;
		if ( y === undefined ) {

			const x = i + 0.5, z = j + 0.5, lv = this.T.levelAt( x, z );
			// from just above the measured level, so roofs well above it (the pavilion) are not taken (the pack's roof lies up to
			// 1.3 m above the measured terrace in front of the ExWi, 0.8 m on parts of the lawn)
			// only the pack's roofs: the ExWi model's entrance plinth (0.5 m above the pack roof next to its north facade) is drawn by
			// the model itself; draped onto, it would leave the park's edge hovering over the roof there
			const o = this._o || ( this._o = new Vector3() ), lm = this.world.landmarks?.solid;
			let h = null, oy = lv + 2.2, far = 4;
			for ( let it = 0; it < 4; it ++ ) {

				h = this.world.raycast( o.set( x, oy, z ), DOWN, far, [ 'buildings' ] );
				if ( ! h || ! lm || h.object !== lm ) break;
				far -= oy - ( h.point.y - 0.02 ); oy = h.point.y - 0.02; h = null;
				if ( far <= 0 ) break;

			}
			y = h && h.point.y < lv + 2.2 && h.point.y > lv - 1.5 ? h.point.y : NaN;
			m.set( k, y );

		}
		return y;

	}

	_mat( opts ) {

		const m = new MeshStandardMaterial( { roughness: 0.9, ...opts } );
		this.disposables.push( m );
		return m;

	}

	_mesh( g, m, { shadow = true, receive = true, name = '' } = {} ) {

		g.computeBoundingSphere();
		const mesh = new Mesh( g, m );
		mesh.name = name;
		mesh.castShadow = shadow;
		mesh.receiveShadow = receive;
		mesh.matrixAutoUpdate = false;
		this.group.add( mesh );
		this.disposables.push( g );
		return mesh;

	}

	_solid( g ) {

		const n = g.index ? g.toNonIndexed() : g.clone();
		const s = new BufferGeometry();
		s.setAttribute( 'position', n.attributes.position );
		if ( n !== g ) n.dispose?.();
		this._coll.push( s );

	}

	_buildCollision() {

		if ( ! this._coll.length ) return;
		const g = mergeGeometries( this._coll, false );
		for ( const c of this._coll ) c.dispose();
		this._coll.length = 0;
		g.computeVertexNormals();
		g.setIndex( Array.from( { length: g.attributes.position.count }, ( _, i ) => i ) );
		g.computeBoundingSphere();
		g.computeBoundsTree?.();
		const m = new Mesh( g, this.world.collideMat );
		m.name = 'schanzeCollision';
		m.matrixAutoUpdate = false;
		m.updateMatrixWorld( true );
		this.solids.push( m );
		this.disposables.push( g );

	}

	// ---------------------------------------------------------------- the park surface
	_layout() {

		const L = DATA.layout || {};
		const drawn = [];
		LAYERS.forEach( ( [ name, hex, jitter ], k ) => {

			const pieces = L[ name ];
			if ( ! pieces ) return;
			const tris = [];
			for ( const piece of pieces ) {

				const rings = piece.map( flat => { const pts = []; for ( let i = 0; i + 1 < flat.length; i += 2 ) pts.push( new Vector2( flat[ i ], flat[ i + 1 ] ) ); return pts; } );
				const [ outer, ...holes ] = rings;
				if ( outer.length < 3 ) continue;
				const all = outer.concat( ...holes );
				for ( const t of ShapeUtils.triangulateShape( outer, holes ) ) tris.push( t.map( i => [ all[ i ].x, all[ i ].y ] ) );

			}
			const g = this._drape( tris, LIFT + k * 0.002, new Color( hex ), jitter, 2.5, 1000 + k );
			const m = this._mat( { vertexColors: true, roughness: name === 'water' ? 0.2 : 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: - 1 - k, polygonOffsetUnits: - 2 - 2 * k } );
			this._mesh( g, m, { shadow: false, name: 'schanze_' + name } );
			drawn.push( g );

		} );
		// where the terrace reaches past the pack's roof over open space (thin bands along the ExWi courtyards and a few corners, ~2 %
		// of it), it gets an underside 0.4 m down: seen from below it is a slab, and a bird coming up from a courtyard hits it
		if ( drawn.length ) {

			const under = [];
			for ( const d of drawn ) {

				const P = d.attributes.position.array;
				for ( let t = 0; t < P.length; t += 9 ) {

					// any corner or the centre over open air (the drape's triangles are up to 2.5 m long: the centre alone leaves holes)
					const cx = ( P[ t ] + P[ t + 3 ] + P[ t + 6 ] ) / 3, cz = ( P[ t + 2 ] + P[ t + 5 ] + P[ t + 8 ] ) / 3;
					if ( ! this._openBelow( Math.floor( cx ), Math.floor( cz ) ) && ! this._openBelow( Math.floor( P[ t ] ), Math.floor( P[ t + 2 ] ) ) &&
						! this._openBelow( Math.floor( P[ t + 3 ] ), Math.floor( P[ t + 5 ] ) ) && ! this._openBelow( Math.floor( P[ t + 6 ] ), Math.floor( P[ t + 8 ] ) ) ) continue;
					// flipped (down-facing), 0.4 m lower
					under.push( P[ t ], P[ t + 1 ] - 0.4, P[ t + 2 ], P[ t + 6 ], P[ t + 7 ] - 0.4, P[ t + 8 ], P[ t + 3 ], P[ t + 4 ] - 0.4, P[ t + 5 ] );

				}

			}
			if ( under.length ) {

				const g = new BufferGeometry();
				g.setAttribute( 'position', new Float32BufferAttribute( under, 3 ) );
				g.computeVertexNormals();
				paint( g, new Color( 0x8d8a83 ) );
				this._mesh( g, this._mat( { vertexColors: true, roughness: 0.95 } ), { shadow: false, name: 'schanzeUnderside' } );
				this._solid( g );

			}

		}
		// the layers together cover the terrace: the ground (groundY) and a collision surface (the bird does not sink to the pack's roof)
		if ( drawn.length ) {

			const g = new BufferGeometry();
			const all = mergeGeometries( drawn.map( d => { const b = new BufferGeometry(); b.setAttribute( 'position', d.attributes.position ); return b; } ), false );
			g.setAttribute( 'position', all.attributes.position );
			g.setIndex( Array.from( { length: g.attributes.position.count }, ( _, i ) => i ) );
			g.computeBoundingBox();
			g.computeBoundsTree?.();
			this._groundMesh = new Mesh( g, new MeshStandardMaterial( { side: DoubleSide } ) );
			this._groundMesh.matrixAutoUpdate = false;
			this._groundMesh.updateMatrixWorld( true );
			this.disposables.push( g, this._groundMesh.material );
			this._rc = new Raycaster();
			this._rc.firstHitOnly = true;
			this._solid( g );

		}

	}

	/** triangles in the plan [[x, z] x 3] -> draped geometry (split to maxEdge, up-facing, mottled vertex colour) */
	_drape( tris, lift, colour, jitter, maxEdge, seed ) {

		const out = [];
		const split = ( a, b, c, d ) => {

			const ab = Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ] ), bc = Math.hypot( b[ 0 ] - c[ 0 ], b[ 1 ] - c[ 1 ] ), ca = Math.hypot( c[ 0 ] - a[ 0 ], c[ 1 ] - a[ 1 ] );
			const m = Math.max( ab, bc, ca );
			if ( m <= maxEdge || d > 14 ) { out.push( a, b, c ); return; }
			if ( m === ab ) { const p = [ ( a[ 0 ] + b[ 0 ] ) / 2, ( a[ 1 ] + b[ 1 ] ) / 2 ]; split( a, p, c, d + 1 ); split( p, b, c, d + 1 ); }
			else if ( m === bc ) { const p = [ ( b[ 0 ] + c[ 0 ] ) / 2, ( b[ 1 ] + c[ 1 ] ) / 2 ]; split( a, b, p, d + 1 ); split( a, p, c, d + 1 ); }
			else { const p = [ ( c[ 0 ] + a[ 0 ] ) / 2, ( c[ 1 ] + a[ 1 ] ) / 2 ]; split( a, b, p, d + 1 ); split( p, b, c, d + 1 ); }

		};
		for ( const [ a, b, c ] of tris ) split( a, b, c, 0 );
		const pos = new Float32Array( out.length * 3 ), col = new Float32Array( out.length * 3 );
		const hash = ( x, z ) => { const s = Math.sin( x * 12.9898 + z * 78.233 + seed ) * 43758.5453; return s - Math.floor( s ); };
		for ( let t = 0; t < out.length; t += 3 ) {

			// up-facing: in the plan (x, z) a clockwise triangle has its normal up
			let [ a, b, c ] = [ out[ t ], out[ t + 1 ], out[ t + 2 ] ];
			if ( ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] ) > 0 ) [ b, c ] = [ c, b ];
			[ a, b, c ].forEach( ( p, v ) => {

				const i = ( t + v ) * 3;
				pos[ i ] = p[ 0 ]; pos[ i + 1 ] = this.surf( p[ 0 ], p[ 1 ] ) + lift; pos[ i + 2 ] = p[ 1 ];
				const j = 1 - jitter + 2 * jitter * hash( Math.round( p[ 0 ] * 2 ), Math.round( p[ 1 ] * 2 ) );
				col[ i ] = colour.r * j; col[ i + 1 ] = colour.g * j; col[ i + 2 ] = colour.b * j;

			} );

		}
		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( col, 3 ) );
		g.computeVertexNormals();
		return g;

	}

	/** the park surface as drawn under (x, z), looking down from fromY (NaN outside the terrace) */
	groundY( x, z, fromY, far = 4 ) {

		if ( ! this._groundMesh || ! this.T.inside( x, z ) ) return NaN;
		const rc = this._rc;
		rc.set( this._o2 ? this._o2.set( x, fromY, z ) : ( this._o2 = new Vector3( x, fromY, z ) ), DOWN );
		rc.near = 0; rc.far = far;
		const h = rc.intersectObject( this._groundMesh, false )[ 0 ];
		return h ? h.point.y : NaN;

	}

	/** top of the park as drawn at (x, z) (NaN outside): where food is placed from above */
	topAt( x, z ) {

		return this.T.inside( x, z ) ? this.groundY( x, z, this.T.levelAt( x, z ) + 4, 8 ) : NaN;

	}

	// ---------------------------------------------------------------- parapets
	_parapets() {

		const concrete = new Color( 0xb9b4a8 ), coping = new Color( 0xcdc8bc );
		const parts = [];
		for ( const e of DATA.edges || [] ) {

			const P = [];
			for ( let i = 0; i + 2 < e.length; i += 3 ) P.push( [ e[ i ], e[ i + 1 ], e[ i + 2 ] ] );
			if ( P.length < 2 ) continue;
			const wall = this._strip( P, 0.14, - 0.35, p => p[ 2 ] - 0.05, concrete );
			const cap = this._strip( P, 0.2, p => p[ 2 ] - 0.05, p => p[ 2 ], coping );
			parts.push( wall, cap );
			this._solid( wall );
			this._solid( cap );

		}
		if ( ! parts.length ) return;
		const g = mergeGeometries( parts, false );
		for ( const p of parts ) p.dispose();
		this._mesh( g, this._mat( { vertexColors: true, roughness: 0.85 } ), { name: 'schanzeParapet' } );

	}

	/**
	 * A wall along the polyline P ([x, z, h] with h above the park surface), half thickness t, from y0 to y1 above the surface (numbers
	 * or functions of the vertex). Mitred joints, closed ends.
	 */
	_strip( P, t, y0, y1, colour ) {

		const n = P.length, L = [], R = [];
		for ( let i = 0; i < n; i ++ ) {

			const a = P[ Math.max( 0, i - 1 ) ], b = P[ i ], c = P[ Math.min( n - 1, i + 1 ) ];
			const nrm = ( p, q ) => { const dx = q[ 0 ] - p[ 0 ], dz = q[ 1 ] - p[ 1 ], l = Math.hypot( dx, dz ) || 1; return [ - dz / l, dx / l ]; };
			const n1 = i > 0 ? nrm( a, b ) : nrm( b, c ), n2 = i < n - 1 ? nrm( b, c ) : nrm( a, b );
			let nx = n1[ 0 ] + n2[ 0 ], nz = n1[ 1 ] + n2[ 1 ];
			const l = Math.hypot( nx, nz ) || 1;
			nx /= l; nz /= l;
			const k = Math.min( 2, 1 / Math.max( 0.5, nx * n1[ 0 ] + nz * n1[ 1 ] ) );
			const s = this.surf( b[ 0 ], b[ 1 ] );
			const lo = s + ( typeof y0 === 'function' ? y0( b ) : y0 ), hi = s + ( typeof y1 === 'function' ? y1( b ) : y1 );
			L.push( [ b[ 0 ] + nx * t * k, b[ 1 ] + nz * t * k, lo, hi ] );
			R.push( [ b[ 0 ] - nx * t * k, b[ 1 ] - nz * t * k, lo, hi ] );

		}
		const pos = [];
		const quad = ( a, b, c, d ) => pos.push( ...a, ...b, ...c, ...a, ...c, ...d );
		for ( let i = 0; i + 1 < n; i ++ ) {

			const l0 = L[ i ], l1 = L[ i + 1 ], r0 = R[ i ], r1 = R[ i + 1 ];
			quad( [ l0[ 0 ], l0[ 2 ], l0[ 1 ] ], [ l1[ 0 ], l1[ 2 ], l1[ 1 ] ], [ l1[ 0 ], l1[ 3 ], l1[ 1 ] ], [ l0[ 0 ], l0[ 3 ], l0[ 1 ] ] ); // left face
			quad( [ r1[ 0 ], r1[ 2 ], r1[ 1 ] ], [ r0[ 0 ], r0[ 2 ], r0[ 1 ] ], [ r0[ 0 ], r0[ 3 ], r0[ 1 ] ], [ r1[ 0 ], r1[ 3 ], r1[ 1 ] ] ); // right face
			quad( [ l0[ 0 ], l0[ 3 ], l0[ 1 ] ], [ l1[ 0 ], l1[ 3 ], l1[ 1 ] ], [ r1[ 0 ], r1[ 3 ], r1[ 1 ] ], [ r0[ 0 ], r0[ 3 ], r0[ 1 ] ] ); // top
			quad( [ r0[ 0 ], r0[ 2 ], r0[ 1 ] ], [ r1[ 0 ], r1[ 2 ], r1[ 1 ] ], [ l1[ 0 ], l1[ 2 ], l1[ 1 ] ], [ l0[ 0 ], l0[ 2 ], l0[ 1 ] ] ); // bottom

		}
		for ( const [ i, s ] of [ [ 0, 1 ], [ n - 1, - 1 ] ] ) {

			const l = L[ i ], r = R[ i ];
			const a = [ l[ 0 ], l[ 2 ], l[ 1 ] ], b = [ r[ 0 ], r[ 2 ], r[ 1 ] ], c = [ r[ 0 ], r[ 3 ], r[ 1 ] ], d = [ l[ 0 ], l[ 3 ], l[ 1 ] ];
			if ( s > 0 ) quad( b, a, d, c ); else quad( a, b, c, d );

		}
		// make every face point away from the wall's middle line (the winding above depends on the side the polyline turns to)
		const g = new BufferGeometry();
		const arr = new Float32Array( pos );
		for ( let f = 0; f < arr.length; f += 9 ) {

			const ax = arr[ f ], ay = arr[ f + 1 ], az = arr[ f + 2 ], bx = arr[ f + 3 ], by = arr[ f + 4 ], bz = arr[ f + 5 ], cx = arr[ f + 6 ], cy = arr[ f + 7 ], cz = arr[ f + 8 ];
			const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
			const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
			const mx = ( ax + bx + cx ) / 3, my = ( ay + by + cy ) / 3, mz = ( az + bz + cz ) / 3;
			// the nearest point of the middle line (a vertex is close enough for the sign) and its mid height
			let best = 0, bd = Infinity;
			for ( let i = 0; i < n; i ++ ) { const d = ( P[ i ][ 0 ] - mx ) ** 2 + ( P[ i ][ 1 ] - mz ) ** 2; if ( d < bd ) { bd = d; best = i; } }
			const cyMid = ( L[ best ][ 2 ] + L[ best ][ 3 ] ) / 2;
			// at the two ends the reference point moves a little into the wall, so the end caps point outwards along the line
			let rx = P[ best ][ 0 ], rz = P[ best ][ 1 ];
			if ( best === 0 || best === n - 1 ) { const o = P[ best === 0 ? 1 : n - 2 ]; rx += ( o[ 0 ] - rx ) * 0.02; rz += ( o[ 1 ] - rz ) * 0.02; }
			const ox = mx - rx, oy = my - cyMid, oz = mz - rz;
			if ( nx * ox + ny * oy + nz * oz < 0 ) { arr[ f + 3 ] = cx; arr[ f + 4 ] = cy; arr[ f + 5 ] = cz; arr[ f + 6 ] = bx; arr[ f + 7 ] = by; arr[ f + 8 ] = bz; }

		}
		g.setAttribute( 'position', new Float32BufferAttribute( arr, 3 ) );
		g.computeVertexNormals();
		return paint( g, colour );

	}

	// ---------------------------------------------------------------- the oval features in front of the ExWi
	_ovals() {

		const rim = new Color( 0xc2beb4 ), glassC = new Color( 0x7f97a3 );
		const parts = [], glass = [];
		const S = 40;
		for ( const [ x, z, Lo, Wo, th, h ] of DATA.ovals || [] ) {

			const a = Lo / 2, b = Wo / 2, cs = Math.cos( th ), sn = Math.sin( th );
			const pt = ( k, inset ) => { const t = k / S * Math.PI * 2, u = Math.cos( t ) * ( a - inset ), v = Math.sin( t ) * ( b - inset ); return [ x + u * cs - v * sn, z + u * sn + v * cs ]; };
			const s0 = this.surf( x, z ), top = s0 + h, base = s0 - 0.3, inner = top - 0.07;
			const pos = [], gpos = [];
			const quad = ( p, q, r, s ) => pos.push( ...p, ...q, ...r, ...p, ...r, ...s );
			for ( let k = 0; k < S; k ++ ) {

				const o0 = pt( k, 0 ), o1 = pt( k + 1, 0 ), i0 = pt( k, 0.28 ), i1 = pt( k + 1, 0.28 );
				quad( [ o0[ 0 ], base, o0[ 1 ] ], [ o0[ 0 ], top, o0[ 1 ] ], [ o1[ 0 ], top, o1[ 1 ] ], [ o1[ 0 ], base, o1[ 1 ] ] ); // outer wall
				quad( [ o0[ 0 ], top, o0[ 1 ] ], [ i0[ 0 ], top, i0[ 1 ] ], [ i1[ 0 ], top, i1[ 1 ] ], [ o1[ 0 ], top, o1[ 1 ] ] ); // rim top
				quad( [ i0[ 0 ], top, i0[ 1 ] ], [ i0[ 0 ], inner, i0[ 1 ] ], [ i1[ 0 ], inner, i1[ 1 ] ], [ i1[ 0 ], top, i1[ 1 ] ] ); // inner wall
				gpos.push( x, inner, z, i1[ 0 ], inner, i1[ 1 ], i0[ 0 ], inner, i0[ 1 ] ); // the glass

			}
			const g = new BufferGeometry();
			g.setAttribute( 'position', new Float32BufferAttribute( this._outward( pos, x, ( base + top ) / 2, z ), 3 ) );
			g.computeVertexNormals();
			parts.push( paint( g, rim ) );
			const gg = new BufferGeometry();
			gg.setAttribute( 'position', new Float32BufferAttribute( this._outward( gpos, x, inner - 1, z ), 3 ) );
			gg.computeVertexNormals();
			glass.push( paint( gg, glassC ) );
			// collision: the prism with its top
			const cpos = pos.slice();
			cpos.push( ...gpos );
			const cg = new BufferGeometry();
			cg.setAttribute( 'position', new Float32BufferAttribute( cpos, 3 ) );
			this._solid( cg );
			cg.dispose();

		}
		if ( parts.length ) { const g = mergeGeometries( parts, false ); for ( const p of parts ) p.dispose(); this._mesh( g, this._mat( { vertexColors: true, roughness: 0.8, side: DoubleSide } ), { name: 'schanzeOvals' } ); }
		if ( glass.length ) { const g = mergeGeometries( glass, false ); for ( const p of glass ) p.dispose(); this._mesh( g, this._mat( { vertexColors: true, roughness: 0.12, metalness: 0.3 } ), { shadow: false, name: 'schanzeOvalGlass' } ); }

	}

	/** flip triangles of a flat position list so their normals point away from (cx, cy, cz) */
	_outward( pos, cx, cy, cz ) {

		const a = Float32Array.from( pos );
		for ( let f = 0; f < a.length; f += 9 ) {

			const ux = a[ f + 3 ] - a[ f ], uy = a[ f + 4 ] - a[ f + 1 ], uz = a[ f + 5 ] - a[ f + 2 ], vx = a[ f + 6 ] - a[ f ], vy = a[ f + 7 ] - a[ f + 1 ], vz = a[ f + 8 ] - a[ f + 2 ];
			const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
			const ox = ( a[ f ] + a[ f + 3 ] + a[ f + 6 ] ) / 3 - cx, oy = ( a[ f + 1 ] + a[ f + 4 ] + a[ f + 7 ] ) / 3 - cy, oz = ( a[ f + 2 ] + a[ f + 5 ] + a[ f + 8 ] ) / 3 - cz;
			if ( nx * ox + ny * oy + nz * oz < 0 ) for ( let q = 0; q < 3; q ++ ) { const t = a[ f + 3 + q ]; a[ f + 3 + q ] = a[ f + 6 + q ]; a[ f + 6 + q ] = t; }

		}
		return a;

	}

	// ---------------------------------------------------------------- benches (backless: which side a backrest would be on is not measured)
	_benches() {

		const wood = new Color( 0x8a6a48 ), steel = new Color( 0x45494c );
		const parts = [];
		const m4 = new Matrix4(), q = new Quaternion();
		for ( const [ x, z, th, Lb ] of DATA.benches || [] ) {

			const L = Math.max( 1.6, Math.min( 4, Lb || 1.8 ) ), s = this.surf( x, z ) + LIFT;
			q.setFromAxisAngle( UP, - th );
			m4.compose( new Vector3( x, s, z ), q, new Vector3( 1, 1, 1 ) );
			const local = [];
			for ( let k = 0; k < 4; k ++ ) { const b = new BoxGeometry( L, 0.035, 0.1 ); b.translate( 0, 0.44, - 0.18 + k * 0.12 ); local.push( paint( clean( b ), wood ) ); }
			const nLeg = L > 2.6 ? 3 : 2;
			for ( let k = 0; k < nLeg; k ++ ) {

				const lx = - L / 2 + 0.25 + k * ( L - 0.5 ) / ( nLeg - 1 );
				const leg = new BoxGeometry( 0.07, 0.42, 0.42 ); leg.translate( lx, 0.21, 0 ); local.push( paint( clean( leg ), steel ) );

			}
			for ( const g of local ) { g.applyMatrix4( m4 ); parts.push( g ); }
			const c = new BoxGeometry( L, 0.46 + 0.3, 0.48 ); c.translate( 0, ( 0.46 - 0.3 ) / 2, 0 ); c.applyMatrix4( m4 );
			this._solid( c );
			c.dispose();

		}
		if ( ! parts.length ) return;
		const g = mergeGeometries( parts, false );
		for ( const p of parts ) p.dispose();
		this._mesh( g, this._mat( { vertexColors: true, roughness: 0.75 } ), { name: 'schanzeBenches' } );

	}

	// ---------------------------------------------------------------- the Haller monument
	_monument() {

		const M = DATA.monument;
		if ( ! M ) return;
		const granite = new Color( 0x8f8b84 ), bronze = new Color( 0x4d5b4b );
		const s = this.surf( M.x, M.z ) + LIFT, H = Math.max( 3.5, M.h );
		const fig = Math.min( 2.8, H * 0.48 ), ped = H - fig;
		const parts = [];
		const box = ( w, h, d, y, c ) => { const b = new BoxGeometry( w, h, d ); b.translate( M.x, s + y + h / 2, M.z ); return paint( clean( b ), c ); };
		parts.push( box( 2.6, 0.3, 2.6, 0, granite ), box( 2.1, 0.25, 2.1, 0.3, granite ) );
		parts.push( box( 1.5, ped - 0.85, 1.5, 0.55, granite ), box( 1.85, 0.22, 1.85, ped - 0.3, granite ), box( 1.6, 0.08, 1.6, ped - 0.08, granite ) );
		// a standing figure in a long coat: lathe body, head, a slight forward lean
		const prof = [ [ 0.0, 0 ], [ 0.42, 0 ], [ 0.4, 0.15 ], [ 0.36, 0.5 ], [ 0.3, 0.95 ], [ 0.27, 1.25 ], [ 0.31, 1.55 ], [ 0.3, 1.75 ], [ 0.17, 1.9 ], [ 0.08, 1.95 ], [ 0, 1.96 ] ].map( ( [ r, y ] ) => new Vector2( r * fig / 2.6, y * fig / 2.6 ) );
		const body = new LatheGeometry( prof, 14 );
		body.translate( 0, 0, 0 );
		const head = new SphereGeometry( 0.15 * fig / 2.6, 12, 9 ); head.translate( 0, 2.1 * fig / 2.6, 0.02 );
		const arm = new CylinderGeometry( 0.07 * fig / 2.6, 0.08 * fig / 2.6, 0.75 * fig / 2.6, 8 ); arm.rotateX( 0.5 ); arm.translate( 0.28 * fig / 2.6, 1.35 * fig / 2.6, 0.15 * fig / 2.6 );
		const arm2 = new CylinderGeometry( 0.07 * fig / 2.6, 0.08 * fig / 2.6, 0.75 * fig / 2.6, 8 ); arm2.rotateZ( - 0.15 ); arm2.translate( - 0.3 * fig / 2.6, 1.3 * fig / 2.6, 0 );
		for ( const g of [ body, head, arm, arm2 ] ) {

			const c = paint( clean( g ), bronze );
			c.rotateX( 0.04 );
			c.translate( M.x, s + ped, M.z );
			parts.push( c );

		}
		const g = mergeGeometries( parts, false );
		for ( const p of parts ) p.dispose();
		this._mesh( g, this._mat( { vertexColors: true, roughness: 0.55, metalness: 0.15 } ), { name: 'schanzeMonument' } );
		const c1 = new BoxGeometry( 2.6, ped + 0.3, 2.6 ); c1.translate( M.x, s + ( ped - 0.3 ) / 2, M.z ); this._solid( c1 ); c1.dispose();
		const c2 = new CylinderGeometry( 0.38 * fig / 2.6, 0.42 * fig / 2.6, fig * 0.85, 8 ); c2.translate( M.x, s + ped + fig * 0.425, M.z ); this._solid( c2 ); c2.dispose();

	}

	// ---------------------------------------------------------------- trees
	/** the pack's tree list with the measured trees of the terrace (standing on the park surface) instead of any there */
	trees( pack ) {

		const T = this.T;
		const keep = pack.filter( t => ! T.inside( t[ 0 ], t[ 1 ] ) );
		for ( const [ x, z, , h, a, b, th, base, ev, col ] of DATA.trees || [] ) {

			const y = this.groundY( x, z, this.T.levelAt( x, z ) + 4, 8 );
			keep.push( [ x, z, y === y ? y : this.surf( x, z ), h, Math.sqrt( a * b ), ev, 0, a, b, th, base, col ] );

		}
		return keep;

	}

	dispose() {

		this.group.removeFromParent();
		for ( const d of this.disposables ) d.dispose?.();
		for ( const s of this.solids ) s.geometry.disposeBoundsTree?.();
		this._groundMesh?.geometry.disposeBoundsTree?.();
		this.disposables.length = 0;

	}

}
