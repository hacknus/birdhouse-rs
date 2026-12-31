// Trains: three-car FLIRT multiple units (the RABe 523 model by hotdoghans, Sketchfab, CC BY 4.0; converted by tools/train/) driving
// on the railway lines of the city pack. Each train runs along one line (trackgraph.js): from a buffer stop it reverses after a
// dwell, at the edge of the map it runs on off the map, waits there and comes back. The cars hang on their pivots (the cab bogie
// and the shared Jakobs bogies at the joints), so they follow the curves; a train stops for the one ahead on the same track.
// Steel rails are drawn along the ground tracks (the ground layer only has the ballast bed); bridges draw their own.
//
// For the bird and the chase camera every car is an oriented box (pushOut / cameraRay / clearance).
import {
	BufferGeometry, BufferAttribute, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3, Matrix4,
} from 'three';
import trainBin from './models/rabe523.bin';
import { buildTrackGraph, buildLines } from './trackgraph.js';

// distances from the nose of the train (m): cab bogie, joint 1, joint 2, rear cab bogie, tail
const PIVOTS = [ 3.558, 21.176, 39.172, 56.79 ];
const LENGTH = 60.35;
const CAR_HALF_W = 1.42, CAR_H = 3.8;
const RAIL_ON_DECK = 0.5; // bridges.js: ballast bed 0.34 + rail 0.16 above the deck line
const RAIL_ON_GROUND = 0.2; // above the drawn ballast bed
const CLIP = 1180; // the detailed terrain ends at 1280 m
const MAX_SPEED = 17, ACCEL = 0.7, BRAKE = 0.9;

/** decode src/models/rabe523.bin (tools/train/pack-train.mjs) into {name: BufferGeometry} */
function decodeCars( bytes ) {

	const buf = bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength );
	const dv = new DataView( buf );
	if ( dv.getUint32( 0, true ) !== 0x314e5254 ) throw new Error( 'bad train model' );
	const nCars = dv.getUint32( 4, true ), nPal = dv.getUint32( 8, true );
	const pal = [];
	for ( let i = 0; i < nPal; i ++ ) pal.push( [ 0, 1, 2 ].map( k => dv.getFloat32( 12 + i * 12 + k * 4, true ) ) );
	let o = 12 + nPal * 12;
	const pad = n => ( 4 - ( n % 4 ) ) % 4;
	const out = {};
	for ( let c = 0; c < nCars; c ++ ) {

		let name = '';
		for ( let i = 0; i < 16; i ++ ) { const ch = dv.getUint8( o + i ); if ( ch ) name += String.fromCharCode( ch ); }
		const mn = [ 0, 1, 2 ].map( k => dv.getFloat32( o + 16 + k * 4, true ) );
		const ext = [ 0, 1, 2 ].map( k => dv.getFloat32( o + 28 + k * 4, true ) );
		const nv = dv.getUint32( o + 40, true ), ni = dv.getUint32( o + 44, true ), ib = dv.getUint32( o + 48, true );
		o += 52;
		const qp = new Int16Array( buf, o, nv * 3 ); o += nv * 6 + pad( nv * 6 );
		const ci = new Uint8Array( buf, o, nv ); o += nv + pad( nv );
		const idx = ib === 2 ? new Uint16Array( buf, o, ni ) : new Uint32Array( buf, o, ni ); o += ni * ib + pad( ni * ib );
		const pos = new Float32Array( nv * 3 ), col = new Float32Array( nv * 3 );
		for ( let i = 0; i < nv; i ++ ) {

			for ( let k = 0; k < 3; k ++ ) pos[ i * 3 + k ] = mn[ k ] + ( qp[ i * 3 + k ] + 32768 ) / 65535 * ext[ k ];
			const p = pal[ ci[ i ] ];
			col[ i * 3 ] = p[ 0 ]; col[ i * 3 + 1 ] = p[ 1 ]; col[ i * 3 + 2 ] = p[ 2 ];

		}
		const g = new BufferGeometry();
		g.setAttribute( 'position', new BufferAttribute( pos, 3 ) );
		g.setAttribute( 'color', new BufferAttribute( col, 3 ) );
		g.setIndex( new BufferAttribute( ib === 2 ? new Uint16Array( idx ) : new Uint32Array( idx ), 1 ) );
		g.computeVertexNormals();
		g.computeBoundingSphere();
		out[ name ] = g;

	}
	return out;

}

/** clip a polyline [x, z, ...] (with per-vertex flags) to |x|, |z| <= lim: the longest inside piece, and whether each end was cut */
function clipLine( pts, flags, lim ) {

	const inside = i => Math.abs( pts[ i * 2 ] ) <= lim && Math.abs( pts[ i * 2 + 1 ] ) <= lim;
	const n = pts.length / 2;
	let best = null, start = - 1;
	for ( let i = 0; i <= n; i ++ ) {

		if ( i < n && inside( i ) ) { if ( start < 0 ) start = i; continue; }
		if ( start >= 0 ) {

			if ( ! best || i - start > best[ 1 ] - best[ 0 ] ) best = [ start, i ];
			start = - 1;

		}

	}
	if ( ! best ) return null;
	const [ a, b ] = best;
	return { pts: pts.slice( a * 2, b * 2 ), flags: flags.slice( a, b ), cutStart: a > 0, cutEnd: b < n };

}

export class Trains {

	/**
	 * @param world the World (streets, terrain and bridges are built)
	 * @param city  the city pack
	 */
	constructor( world, city, { count = 8, seed = 3 } = {} ) {

		this.world = world;
		this.group = new Group();
		this.group.name = 'trains';
		this.trains = [];
		this._rnd = ( s => () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647 )( seed * 7919 + 1 );
		const rails = city.osm?.rails || [];
		this._bridgeIndex( city.bridges || [] );
		const graph = buildTrackGraph( rails, city.region.half );
		this.graph = graph;
		this._buildRails( graph );
		// lines: clipped to the detailed terrain, resampled every 2.5 m with smoothed rail heights
		this.lines = [];
		for ( const l of buildLines( graph, { count: 18 } ) ) {

			const c = clipLine( l.pts, l.bridge, CLIP );
			if ( ! c || c.pts.length < 8 ) continue;
			const line = this._sampleLine( c.pts, c.flags );
			if ( line.len < 400 ) continue;
			line.openStart = l.openStart || c.cutStart;
			line.openEnd = l.openEnd || c.cutEnd;
			this.lines.push( line );

		}
		if ( ! this.lines.length ) return;
		const geos = decodeCars( trainBin );
		this.geos = geos;
		this.material = new MeshStandardMaterial( { vertexColors: true, roughness: 0.45, metalness: 0.05 } );
		const halfEnd = ( PIVOTS[ 1 ] - PIVOTS[ 0 ] ) / 2, halfMid = ( PIVOTS[ 2 ] - PIVOTS[ 1 ] ) / 2;
		// car boxes (local frame: origin between the pivots, +z towards the car's own front)
		// down to the ballast: a bird between the rails is in the way too
		this._carBox = {
			end: { min: [ - CAR_HALF_W, - 0.35, - halfEnd - 0.2 ], max: [ CAR_HALF_W, CAR_H, halfEnd + 3.65 ] },
			mid: { min: [ - CAR_HALF_W, - 0.35, - halfMid - 0.2 ], max: [ CAR_HALF_W, CAR_H, halfMid + 0.2 ] },
		};
		for ( let i = 0; i < count; i ++ ) this._spawn( i, count );

	}

	// ------------------------------------------------------------------------------------------------ heights

	_bridgeIndex( bridges ) {

		const cell = 20, map = new Map();
		const segs = [];
		for ( const b of bridges ) {

			if ( b.kind === 'road' ) continue;
			const flush = b.kind === 'tram';
			for ( let i = 0; i + 1 < b.pts.length; i ++ ) {

				const a = b.pts[ i ], c = b.pts[ i + 1 ];
				const s = { ax: a[ 0 ], ay: a[ 1 ], az: a[ 2 ], bx: c[ 0 ], by: c[ 1 ], bz: c[ 2 ], top: flush ? 0.03 + 0.16 : RAIL_ON_DECK };
				segs.push( s );
				const x0 = Math.floor( Math.min( a[ 0 ], c[ 0 ] ) / cell ), x1 = Math.floor( Math.max( a[ 0 ], c[ 0 ] ) / cell );
				const z0 = Math.floor( Math.min( a[ 2 ], c[ 2 ] ) / cell ), z1 = Math.floor( Math.max( a[ 2 ], c[ 2 ] ) / cell );
				for ( let x = x0; x <= x1; x ++ ) for ( let z = z0; z <= z1; z ++ ) {

					const k = x + ',' + z;
					if ( ! map.has( k ) ) map.set( k, [] );
					map.get( k ).push( s );

				}

			}

		}
		this._bcell = cell;
		this._bmap = map;

	}

	/** rail top on a rail bridge near (x, z) (within 3.5 m of its centre line), or NaN */
	_bridgeRailY( x, z ) {

		const list = this._bmap.get( Math.floor( x / this._bcell ) + ',' + Math.floor( z / this._bcell ) );
		if ( ! list ) return NaN;
		let best = 3.5, y = NaN;
		for ( const s of list ) {

			const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1;
			const t = Math.max( 0, Math.min( 1, ( ( x - s.ax ) * dx + ( z - s.az ) * dz ) / l2 ) );
			const d = Math.hypot( x - s.ax - dx * t, z - s.az - dz * t );
			if ( d < best ) { best = d; y = s.ay + ( s.by - s.ay ) * t + s.top; }

		}
		return y;

	}

	/** rail top on the ground: the drawn ballast bed (street layers), else the terrain mesh */
	_groundRailY( x, z ) {

		const w = this.world, t = w.terrain;
		if ( ! t ) return 0;
		const h = t.heightAt( x, z );
		let y = w.streets ? w.streets.groundY( x, z, h + 2.5, 6 ) : NaN;
		if ( y !== y ) y = t.meshAt( x, z );
		if ( y !== y ) y = h;
		return y + RAIL_ON_GROUND;

	}

	_railY( x, z, bridge ) {

		if ( bridge ) {

			const y = this._bridgeRailY( x, z );
			if ( y === y ) return y;

		}
		return this._groundRailY( x, z );

	}

	/** resample a clipped line every 2.5 m: positions with smoothed heights, cumulative length, unit directions */
	_sampleLine( pts, flags ) {

		const STEP = 2.5;
		const xs = [], zs = [], fl = [];
		for ( let i = 0; i + 1 < pts.length / 2; i ++ ) {

			const ax = pts[ i * 2 ], az = pts[ i * 2 + 1 ], bx = pts[ i * 2 + 2 ], bz = pts[ i * 2 + 3 ];
			const L = Math.hypot( bx - ax, bz - az ), n = Math.max( 1, Math.ceil( L / STEP ) );
			const f = flags[ i ] && flags[ i + 1 ] ? flags[ i ] : 0; // a segment is on the bridge when both its ends are
			for ( let k = 0; k < n; k ++ ) { xs.push( ax + ( bx - ax ) * k / n ); zs.push( az + ( bz - az ) * k / n ); fl.push( f ); }

		}
		xs.push( pts[ pts.length - 2 ] ); zs.push( pts[ pts.length - 1 ] ); fl.push( flags[ flags.length - 1 ] );
		const n = xs.length;
		const raw = xs.map( ( x, i ) => this._railY( x, zs[ i ], fl[ i ] ) );
		let ys = raw.slice();
		// smooth the ground parts (paving bumps, kerbs of level crossings); bridge decks are smooth already. Never below the ground:
		// at a change of slope the average would sink the rails into it.
		for ( let pass = 0; pass < 3; pass ++ ) {

			const next = ys.slice();
			for ( let i = 0; i < n; i ++ ) {

				if ( fl[ i ] ) continue;
				let s = 0, c = 0;
				for ( let k = Math.max( 0, i - 3 ); k <= Math.min( n - 1, i + 3 ); k ++ ) { s += ys[ k ]; c ++; }
				next[ i ] = s / c;

			}
			ys = next.map( ( y, i ) => Math.max( y, raw[ i ] - 0.04 ) );

		}
		const P = new Float32Array( n * 3 ), S = new Float32Array( n );
		for ( let i = 0; i < n; i ++ ) {

			P[ i * 3 ] = xs[ i ]; P[ i * 3 + 1 ] = ys[ i ]; P[ i * 3 + 2 ] = zs[ i ];
			if ( i ) S[ i ] = S[ i - 1 ] + Math.hypot( xs[ i ] - xs[ i - 1 ], ys[ i ] - ys[ i - 1 ], zs[ i ] - zs[ i - 1 ] );

		}
		return { P, S, n, len: S[ n - 1 ] };

	}

	/** point at arc length s on a line (extrapolated straight on beyond its ends) */
	_at( line, s, out ) {

		const { P, S, n } = line;
		let i;
		if ( s <= 0 ) i = 0;
		else if ( s >= S[ n - 1 ] ) i = n - 2;
		else {

			let lo = 0, hi = n - 1;
			while ( hi - lo > 1 ) { const m = ( lo + hi ) >> 1; if ( S[ m ] <= s ) lo = m; else hi = m; }
			i = lo;

		}
		const t = ( s - S[ i ] ) / ( ( S[ i + 1 ] - S[ i ] ) || 1 );
		out.set( P[ i * 3 ] + ( P[ i * 3 + 3 ] - P[ i * 3 ] ) * t, P[ i * 3 + 1 ] + ( P[ i * 3 + 4 ] - P[ i * 3 + 1 ] ) * t, P[ i * 3 + 2 ] + ( P[ i * 3 + 5 ] - P[ i * 3 + 2 ] ) * t );
		if ( s < 0 || s > S[ n - 1 ] ) out.y = s < 0 ? P[ 1 ] : P[ ( n - 1 ) * 3 + 1 ];
		return out;

	}

	// ------------------------------------------------------------------------------------------------ rails

	/** two steel rails along every ground track edge (top and inner face), at the trains' rail height */
	_buildRails( graph ) {

		const pos = [], nor = [];
		const GAUGE = 0.7175, HW = 0.035, H = 0.15;
		for ( const e of graph.edges ) {

			if ( e.bridge ) continue;
			const p = e.pts, n = p.length / 2;
			if ( Math.abs( p[ 0 ] ) > CLIP && Math.abs( p[ p.length - 2 ] ) > CLIP ) continue;
			// resample at 3 m
			const xs = [], zs = [];
			for ( let i = 0; i + 1 < n; i ++ ) {

				const ax = p[ i * 2 ], az = p[ i * 2 + 1 ], bx = p[ i * 2 + 2 ], bz = p[ i * 2 + 3 ];
				const k = Math.max( 1, Math.ceil( Math.hypot( bx - ax, bz - az ) / 3 ) );
				for ( let j = 0; j < k; j ++ ) { xs.push( ax + ( bx - ax ) * j / k ); zs.push( az + ( bz - az ) * j / k ); }

			}
			xs.push( p[ p.length - 2 ] ); zs.push( p[ p.length - 1 ] );
			const m = xs.length;
			if ( m < 2 ) continue;
			let ys = xs.map( ( x, i ) => Math.abs( x ) > CLIP || Math.abs( zs[ i ] ) > CLIP ? NaN : this._groundRailY( x, zs[ i ] ) );
			const sm = ys.slice();
			for ( let i = 0; i < m; i ++ ) {

				let s = 0, c = 0;
				for ( let k = Math.max( 0, i - 2 ); k <= Math.min( m - 1, i + 2 ); k ++ ) if ( ys[ k ] === ys[ k ] ) { s += ys[ k ]; c ++; }
				sm[ i ] = c ? Math.max( s / c, ys[ i ] - 0.04 ) : NaN;

			}
			ys = sm;
			for ( let i = 0; i + 1 < m; i ++ ) {

				if ( ys[ i ] !== ys[ i ] || ys[ i + 1 ] !== ys[ i + 1 ] ) continue;
				const dx = xs[ i + 1 ] - xs[ i ], dz = zs[ i + 1 ] - zs[ i ], l = Math.hypot( dx, dz ) || 1;
				const nx = - dz / l, nz = dx / l;
				for ( const sg of [ - 1, 1 ] ) {

					const o = sg * GAUGE;
					const q = ( j, lat, dy ) => [ xs[ j ] + nx * ( o + lat ), ys[ j ] + dy, zs[ j ] + nz * ( o + lat ) ];
					const a = q( i, - HW, 0 ), b = q( i + 1, - HW, 0 ), c = q( i + 1, HW, 0 ), d = q( i, HW, 0 );
					pos.push( ...a, ...b, ...c, ...a, ...c, ...d );
					for ( let k = 0; k < 6; k ++ ) nor.push( 0, 1, 0 );
					// the inner face (towards the track centre), down to the bed
					const inner = - sg;
					const e0 = q( i, inner * HW, 0 ), e1 = q( i + 1, inner * HW, 0 ), f1 = q( i + 1, inner * HW, - H ), f0 = q( i, inner * HW, - H );
					const fx = nx * inner, fz = nz * inner;
					if ( inner > 0 ) pos.push( ...e0, ...f1, ...e1, ...e0, ...f0, ...f1 ); else pos.push( ...e0, ...e1, ...f1, ...e0, ...f1, ...f0 );
					for ( let k = 0; k < 6; k ++ ) nor.push( fx, 0, fz );

				}

			}

		}
		if ( ! pos.length ) return;
		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( nor, 3 ) );
		g.computeBoundingSphere();
		const m = new Mesh( g, new MeshStandardMaterial( { color: 0x8a8580, roughness: 0.35, metalness: 0.7 } ) );
		m.name = 'groundRails';
		m.receiveShadow = true;
		this.group.add( m );
		this.railMesh = m;

	}

	// ------------------------------------------------------------------------------------------------ trains

	_spawn( i, count ) {

		const line = this.lines[ i % this.lines.length ];
		const rnd = this._rnd;
		const group = new Group();
		group.name = 'train' + i;
		const cars = [];
		for ( const [ kind, flip ] of [ [ 'end', false ], [ 'mid', false ], [ 'end', true ] ] ) {

			const m = new Mesh( this.geos[ kind ], this.material );
			m.castShadow = true;
			m.receiveShadow = true;
			m.matrixAutoUpdate = false;
			m.name = 'trainCar';
			group.add( m );
			cars.push( { mesh: m, kind, flip, inv: new Matrix4(), c: new Vector3(), r: 0 } );

		}
		this.group.add( group );
		const t = {
			line, group, cars,
			dir: rnd() < 0.5 ? 1 : - 1,
			s: 0, v: 0, vmax: MAX_SPEED * ( 0.75 + 0.25 * rnd() ),
			state: 'run', wait: 0, blocked: 0,
		};
		// spread along the line, nose inside it
		t.s = LENGTH + ( line.len - 2 * LENGTH ) * ( ( i + 0.5 ) / count + 0.15 * ( rnd() - 0.5 ) );
		t.s = Math.max( LENGTH, Math.min( line.len - 5, t.s ) );
		if ( t.dir < 0 ) t.s = Math.max( 5, Math.min( line.len - LENGTH, t.s ) );
		t.v = t.vmax * 0.8;
		this.trains.push( t );
		this._place( t );

	}

	/** the arc length where the nose stops at this end (buffer stop) or where the whole train has left the map (open end) */
	_endS( t ) {

		const L = t.line.len;
		if ( t.dir > 0 ) return t.line.openEnd ? L + LENGTH + 30 : L - 6;
		return t.line.openStart ? - LENGTH - 30 : 6;

	}

	update( dt ) {

		if ( ! this.trains.length || dt <= 0 ) return;
		dt = Math.min( dt, 0.1 );
		for ( const t of this.trains ) {

			if ( t.state === 'wait' ) {

				t.wait -= dt;
				if ( t.wait <= 0 ) {

					// back the other way (a reversing unit, or the next train coming in from off the map): the old tail is the new nose
					t.s -= t.dir * LENGTH;
					t.dir = - t.dir;
					t.state = 'run';
					t.v = 0;
					t.blocked = 0;
					t.group.visible = true;

				} else continue;

			}
			const end = this._endS( t );
			const toEnd = ( end - t.s ) * t.dir;
			// braking curve to the end, and to the train ahead on the same track
			let vWant = Math.min( t.vmax, Math.sqrt( Math.max( 0, 2 * BRAKE * ( toEnd - 1 ) ) ) );
			const gap = this._gapAhead( t );
			// a train coming the other way brakes too: each gets half the gap
			if ( gap < Infinity ) vWant = Math.min( vWant, Math.sqrt( Math.max( 0, 2 * BRAKE * ( ( this._oncoming ? gap / 2 : gap ) - 22 ) ) ) );
			if ( t.v < vWant ) t.v = Math.min( vWant, t.v + ACCEL * dt );
			else t.v = Math.max( vWant, t.v - BRAKE * 1.6 * dt );
			t.s += t.v * dt * t.dir;
			if ( gap < 60 && t.v < 0.05 ) {

				// standing behind / facing another train: after a while give way by turning back (not both at once: the waiting times
				// differ by train)
				t.blocked += dt;
				if ( t.blocked > 18 + 9 * ( this.trains.indexOf( t ) % 4 ) ) { t.state = 'wait'; t.wait = 4; }

			} else t.blocked = 0;
			if ( toEnd <= 1.2 && t.v < 0.3 ) {

				const open = t.dir > 0 ? t.line.openEnd : t.line.openStart;
				t.state = 'wait';
				t.wait = open ? 15 + 40 * this._rnd() : 25 + 30 * this._rnd();
				if ( open ) t.group.visible = false;

			}
			this._place( t );

		}

	}

	/**
	 * Free track ahead of the nose (m) to the nearest car of another train on our track, or Infinity; this._oncoming tells whether
	 * that train is coming towards us.
	 */
	_gapAhead( t ) {

		let best = Infinity;
		this._oncoming = false;
		const p = this._v1 || ( this._v1 = new Vector3() ), q = this._v7 || ( this._v7 = new Vector3() );
		const reach = Math.min( 320, 60 + t.v * 14 );
		for ( const o of this.trains ) {

			if ( o === t || ! o.group.visible ) continue;
			// skip trains far away (both noses more than the reach plus a train length apart)
			this._at( t.line, t.s, q );
			if ( o.cars[ 1 ].c.distanceTo( q ) > reach + LENGTH ) continue;
			// sample points ahead along our line, find the first one inside one of its car boxes (widened a little)
			for ( let d = 2; d <= reach && d < best; d += d < 30 ? 4 : 10 ) {

				this._at( t.line, t.s + d * t.dir, p );
				if ( this._insideTrain( o, p, 0.4 ) ) {

					best = d;
					// coming our way: its nose (direction of travel) points back at us
					this._at( o.line, o.s, q );
					const fx = q.x - o.cars[ 1 ].c.x, fz = q.z - o.cars[ 1 ].c.z;
					this._at( t.line, t.s + ( d + 5 ) * t.dir, q );
					this._at( t.line, t.s + d * t.dir, p );
					this._oncoming = fx * ( q.x - p.x ) + fz * ( q.z - p.z ) < 0;
					break;

				}

			}

		}
		return best;

	}

	_insideTrain( t, p, grow ) {

		const l = this._v2 || ( this._v2 = new Vector3() );
		for ( const c of t.cars ) {

			if ( c.c.distanceToSquared( p ) > ( c.r + grow ) ** 2 ) continue;
			l.copy( p ).applyMatrix4( c.inv );
			const b = this._carBox[ c.kind ];
			if ( l.x > b.min[ 0 ] - grow && l.x < b.max[ 0 ] + grow && l.z > b.min[ 2 ] - grow && l.z < b.max[ 2 ] + grow && l.y > - 1 && l.y < CAR_H + 1 ) return true;

		}
		return false;

	}

	_place( t ) {

		const A = this._a || ( this._a = new Vector3() ), B = this._b || ( this._b = new Vector3() );
		const f = this._f || ( this._f = new Vector3() ), x = this._x || ( this._x = new Vector3() ), y = this._y || ( this._y = new Vector3() );
		const UP = this._up || ( this._up = new Vector3( 0, 1, 0 ) );
		const pairs = [ [ 0, 1 ], [ 1, 2 ], [ 2, 3 ] ];
		t.cars.forEach( ( c, k ) => {

			const [ i0, i1 ] = pairs[ k ];
			this._at( t.line, t.s - t.dir * PIVOTS[ i0 ], A );
			this._at( t.line, t.s - t.dir * PIVOTS[ i1 ], B );
			f.copy( A ).sub( B ).normalize();
			if ( c.flip ) f.negate();
			x.crossVectors( UP, f ).normalize();
			y.crossVectors( f, x );
			const m = c.mesh.matrix;
			m.makeBasis( x, y, f );
			m.setPosition( ( A.x + B.x ) / 2, ( A.y + B.y ) / 2, ( A.z + B.z ) / 2 );
			c.mesh.matrixWorldNeedsUpdate = true;
			c.inv.copy( m ).invert();
			const b = this._carBox[ c.kind ];
			c.c.set( 0, CAR_H / 2, ( b.min[ 2 ] + b.max[ 2 ] ) / 2 ).applyMatrix4( m );
			c.r = Math.hypot( CAR_HALF_W, CAR_H / 2, ( b.max[ 2 ] - b.min[ 2 ] ) / 2 );

		} );

	}

	// ------------------------------------------------------------------------------------------------ queries

	/** signed distance from p to the nearest car box (negative inside), up to maxD */
	clearance( p, maxD ) {

		let best = maxD;
		const l = this._v3 || ( this._v3 = new Vector3() );
		for ( const t of this.trains ) {

			if ( ! t.group.visible ) continue;
			for ( const c of t.cars ) {

				if ( c.c.distanceTo( p ) > c.r + best ) continue;
				l.copy( p ).applyMatrix4( c.inv );
				const b = this._carBox[ c.kind ];
				const dx = Math.max( b.min[ 0 ] - l.x, l.x - b.max[ 0 ] ), dy = Math.max( b.min[ 1 ] - l.y, l.y - b.max[ 1 ] ), dz = Math.max( b.min[ 2 ] - l.z, l.z - b.max[ 2 ] );
				const out = Math.hypot( Math.max( dx, 0 ), Math.max( dy, 0 ), Math.max( dz, 0 ) );
				const d = out > 0 ? out : Math.max( dx, dy, dz );
				if ( d < best ) best = d;

			}

		}
		return best;

	}

	/** distance along a ray to where it enters a car box (null if none within far; rays starting inside a box are not stopped) */
	cameraRay( origin, dir, far ) {

		let best = null;
		const o = this._v4 || ( this._v4 = new Vector3() ), d = this._v5 || ( this._v5 = new Vector3() );
		for ( const t of this.trains ) {

			if ( ! t.group.visible ) continue;
			for ( const c of t.cars ) {

				o.copy( c.c ).sub( origin );
				const t0 = Math.max( 0, Math.min( far, o.dot( dir ) ) );
				if ( o.addScaledVector( dir, - t0 ).lengthSq() > c.r * c.r ) continue;
				o.copy( origin ).applyMatrix4( c.inv );
				d.copy( dir ).transformDirection( c.inv );
				const b = this._carBox[ c.kind ];
				let tn = - Infinity, tf = Infinity, inside = true, miss = false;
				for ( let a = 0; a < 3; a ++ ) {

					const oa = a === 0 ? o.x : a === 1 ? o.y : o.z, da = a === 0 ? d.x : a === 1 ? d.y : d.z;
					if ( oa < b.min[ a ] || oa > b.max[ a ] ) inside = false;
					if ( Math.abs( da ) < 1e-9 ) { if ( oa < b.min[ a ] || oa > b.max[ a ] ) { miss = true; break; } continue; }
					let ta = ( b.min[ a ] - oa ) / da, tb = ( b.max[ a ] - oa ) / da;
					if ( ta > tb ) { const s = ta; ta = tb; tb = s; }
					tn = Math.max( tn, ta ); tf = Math.min( tf, tb );

				}
				if ( miss || inside || tn > tf || tn < 0 || tn > far ) continue;
				if ( best === null || tn < best ) best = tn;

			}

		}
		return best;

	}

	/**
	 * Keep a sphere (centre p, radius r) out of every car: pushed out through the nearest face. Returns the push normal and the
	 * car's velocity (so a bird on the track is shoved along), or null.
	 */
	pushOut( p, r ) {

		const l = this._v6 || ( this._v6 = new Vector3() );
		for ( const t of this.trains ) {

			if ( ! t.group.visible ) continue;
			for ( const c of t.cars ) {

				if ( c.c.distanceTo( p ) > c.r + r ) continue;
				l.copy( p ).applyMatrix4( c.inv );
				const b = this._carBox[ c.kind ];
				const pen = [ l.x - ( b.min[ 0 ] - r ), b.max[ 0 ] + r - l.x, l.y - ( b.min[ 1 ] - r ), b.max[ 1 ] + r - l.y, l.z - ( b.min[ 2 ] - r ), b.max[ 2 ] + r - l.z ];
				if ( pen.some( v => v <= 0 ) ) continue;
				let k = 0;
				for ( let j = 1; j < 6; j ++ ) if ( pen[ j ] < pen[ k ] && j !== 2 ) k = j; // never out through the floor
				if ( k === 2 ) k = 3;
				const axis = k >> 1, sgn = k & 1 ? 1 : - 1;
				if ( axis === 0 ) l.x += sgn * pen[ k ]; else if ( axis === 1 ) l.y += sgn * pen[ k ]; else l.z += sgn * pen[ k ];
				p.copy( l.applyMatrix4( c.mesh.matrix ) );
				const n = new Vector3( axis === 0 ? sgn : 0, axis === 1 ? sgn : 0, axis === 2 ? sgn : 0 ).transformDirection( c.mesh.matrix );
				// the car's +z is its own front: the direction of travel, except for the rear (turned) car
				const vel = new Vector3( 0, 0, c.flip ? - 1 : 1 ).transformDirection( c.mesh.matrix ).multiplyScalar( t.v );
				return { normal: n, velocity: vel };

			}

		}
		return null;

	}

	dispose() {

		this.group.traverse( o => { if ( o.geometry && o.name !== 'trainCar' ) o.geometry.dispose(); } );
		for ( const g of Object.values( this.geos || {} ) ) g.dispose();
		this.material?.dispose();
		this.railMesh?.material.dispose();

	}

}

