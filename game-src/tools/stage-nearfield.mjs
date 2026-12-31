#!/usr/bin/env node
// Near field around the birdhouse from the classified swissSURFACE3D point cloud (LiDAR 2023, ~15-20 pts/m²):
//   trees   individual crowns (marker-controlled watershed on the vegetation canopy model): position, height, elliptic crown,
//           crown base, evergreen / bare from how far the pulses reach the ground through the crown (the flight is leaf-off)
//   bushes  hedges and shrubs below tree size, packed with rounded blobs that follow the measured shrub height
//   objects unclassified returns 0.3-4 m above the ground: parked cars and vans (oriented boxes), fences / railings (polylines)
//   lot     the OSM parking areas and the service drive along Gesellschaftsstrasse 6 (surfaces as in the photos)
// Output: src/data/nearfield.json (bundled into bird_game.js; nothing is added to the city pack).
//   node tools/stage-nearfield.mjs [--report]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeAffine, cachedFetch, log } from './common.mjs';
import { readLasZip } from './lidar.mjs';
import { measureTrees, pca, quantile } from './lidar-trees.mjs';

const HERE = path.dirname( fileURLToPath( import.meta.url ) );
const OUT = path.join( HERE, '..', 'src', 'data', 'nearfield.json' );
const CITY = path.join( HERE, '..', '..', 'assets', 'game', 'city', 'city.json' );
export const NEAR_R = 70; // half size of the near-field square (m, local frame)
const CELL = 0.5;
const K = - 589.06; // pack datum: local y = LN02 height + K (calibrated on roofs, region.verticalOffset)
const TILES = [ '2599-1200', '2600-1200', '2599-1199', '2600-1199' ];
const REPORT = process.argv.includes( '--report' );

const r1 = v => Math.round( v * 10 ) / 10, r2 = v => Math.round( v * 100 ) / 100, r3 = v => Math.round( v * 1000 ) / 1000;


function extent( xs, zs, mx, mz, th ) {

	const ux = Math.cos( th ), uz = Math.sin( th );
	let u0 = Infinity, u1 = - Infinity, v0 = Infinity, v1 = - Infinity;
	for ( let i = 0; i < xs.length; i ++ ) {

		const dx = xs[ i ] - mx, dz = zs[ i ] - mz;
		const u = dx * ux + dz * uz, v = - dx * uz + dz * ux;
		if ( u < u0 ) u0 = u; if ( u > u1 ) u1 = u; if ( v < v0 ) v0 = v; if ( v > v1 ) v1 = v;

	}
	return { u0, u1, v0, v1, cx: mx + ux * ( u0 + u1 ) / 2 - uz * ( v0 + v1 ) / 2, cz: mz + uz * ( u0 + u1 ) / 2 + ux * ( v0 + v1 ) / 2 };

}


async function main() {

	const af = makeAffine();
	const [ E0, N0 ] = af.origin;
	const pad = NEAR_R * 1.5 + 6;
	const box = { e0: E0 - pad, e1: E0 + pad, n0: N0 - pad, n1: N0 + pad };
	// ---------------------------------------------------------------- points (local frame)
	const X = [], Z = [], Y = [], C = [];
	for ( const t of TILES ) {

		const e = Number( t.slice( 0, 4 ) ) * 1000, n = Number( t.slice( 5 ) ) * 1000;
		if ( e > box.e1 || e + 1000 < box.e0 || n > box.n1 || n + 1000 < box.n0 ) continue;
		log( 'LiDAR tile', t );
		const buf = await cachedFetch( `https://data.geo.admin.ch/ch.swisstopo.swisssurface3d/swisssurface3d_2023_${t}/swisssurface3d_2023_${t}_2056_5728.las.zip` );
		const r = readLasZip( buf, box );
		for ( let i = 0; i < r.n; i ++ ) {

			const [ x, z ] = af.toLocal( r.E[ i ], r.N[ i ] );
			if ( Math.abs( x ) > NEAR_R + 4 || Math.abs( z ) > NEAR_R + 4 ) continue;
			X.push( x ); Z.push( z ); Y.push( r.H[ i ] + K ); C.push( r.cls[ i ] );

		}

	}
	const NP = X.length;
	log( 'points', NP );
	// ---------------------------------------------------------------- 0.5 m grids
	const H0 = NEAR_R + 4, N = Math.round( 2 * H0 / CELL );
	const cellOf = ( x, z ) => {

		const i = Math.floor( ( x + H0 ) / CELL ), j = Math.floor( ( z + H0 ) / CELL );
		return i < 0 || j < 0 || i >= N || j >= N ? - 1 : j * N + i;

	};
	const gS = new Float64Array( N * N ), gN = new Uint16Array( N * N ), bN = new Uint16Array( N * N ), allN = new Uint16Array( N * N );
	for ( let p = 0; p < NP; p ++ ) {

		const c = cellOf( X[ p ], Z[ p ] );
		if ( c < 0 ) continue;
		allN[ c ] ++;
		if ( C[ p ] === 2 ) { gS[ c ] += Y[ p ]; gN[ c ] ++; }
		if ( C[ p ] === 6 ) bN[ c ] ++;

	}
	// DTM: mean ground return per cell, gaps (buildings, dense crowns) filled by diffusion from the measured cells
	const dtm = new Float32Array( N * N ).fill( NaN );
	for ( let c = 0; c < N * N; c ++ ) if ( gN[ c ] ) dtm[ c ] = gS[ c ] / gN[ c ];
	for ( let it = 0; it < 400; it ++ ) {

		let left = 0;
		const nx = dtm.slice();
		for ( let j = 0; j < N; j ++ ) for ( let i = 0; i < N; i ++ ) {

			const c = j * N + i;
			if ( dtm[ c ] === dtm[ c ] ) continue;
			let s = 0, n = 0;
			if ( i > 0 && dtm[ c - 1 ] === dtm[ c - 1 ] ) { s += dtm[ c - 1 ]; n ++; }
			if ( i < N - 1 && dtm[ c + 1 ] === dtm[ c + 1 ] ) { s += dtm[ c + 1 ]; n ++; }
			if ( j > 0 && dtm[ c - N ] === dtm[ c - N ] ) { s += dtm[ c - N ]; n ++; }
			if ( j < N - 1 && dtm[ c + N ] === dtm[ c + N ] ) { s += dtm[ c + N ]; n ++; }
			if ( n ) nx[ c ] = s / n; else left ++;

		}
		dtm.set( nx );
		if ( ! left ) break;

	}
	const ground = ( x, z ) => { // bilinear
		const fi = ( x + H0 ) / CELL - 0.5, fj = ( z + H0 ) / CELL - 0.5;
		const i = Math.max( 0, Math.min( N - 2, Math.floor( fi ) ) ), j = Math.max( 0, Math.min( N - 2, Math.floor( fj ) ) );
		const u = Math.min( 1, Math.max( 0, fi - i ) ), v = Math.min( 1, Math.max( 0, fj - j ) );
		const c = j * N + i;
		return ( dtm[ c ] * ( 1 - u ) + dtm[ c + 1 ] * u ) * ( 1 - v ) + ( dtm[ c + N ] * ( 1 - u ) + dtm[ c + N + 1 ] * u ) * v;

	};
	const HAG = new Float32Array( NP );
	for ( let p = 0; p < NP; p ++ ) HAG[ p ] = Y[ p ] - ground( X[ p ], Z[ p ] );
	const { trees, treeCell, veg, vegN, bld, lab } = measureTrees( { N, CELL, x0: - H0, z0: - H0, NP, X, Z, C, HAG, cellOf, gN, allN, bN, ground } );
	log( 'trees', trees.length, 'evergreen', trees.filter( t => t.ev ).length, 'columnar', trees.filter( t => t.col ).length );
	// ---------------------------------------------------------------- bushes: shrub cells packed with blobs, tallest first
	const shrub = new Float32Array( N * N );
	for ( let c = 0; c < N * N; c ++ ) if ( ! treeCell[ c ] && ! bld[ c ] && vegN[ c ] >= 2 && veg[ c ] >= 0.35 ) shrub[ c ] = Math.min( 5.5, veg[ c ] );
	// drop single specks (a lone 0.5 m cell is a sign post or noise in the class)
	for ( let j = 1; j < N - 1; j ++ ) for ( let i = 1; i < N - 1; i ++ ) {

		const c = j * N + i;
		if ( ! shrub[ c ] ) continue;
		let nb = 0;
		for ( let a = - 1; a <= 1; a ++ ) for ( let b = - 1; b <= 1; b ++ ) if ( ( a || b ) && shrub[ c + a * N + b ] ) nb ++;
		if ( nb < 2 ) shrub[ c ] = - 1;

	}
	const order = [];
	for ( let c = 0; c < N * N; c ++ ) if ( shrub[ c ] > 0 ) order.push( c );
	order.sort( ( p, q ) => shrub[ q ] - shrub[ p ] );
	const covered = new Uint8Array( N * N );
	const bushes = [];
	for ( const c of order ) {

		if ( covered[ c ] ) continue;
		const i = c % N, j = ( c / N ) | 0;
		// local height: 80th percentile of the 3x3 shrub tops
		const hs = [];
		for ( let a = - 1; a <= 1; a ++ ) for ( let b = - 1; b <= 1; b ++ ) { const v = shrub[ c + a * N + b ]; if ( v > 0 ) hs.push( v ); }
		const h = quantile( hs, 0.8 );
		const rh = Math.min( 1.7, Math.max( 0.45, 0.42 * h + 0.3 ) );
		const x = - H0 + ( i + 0.5 ) * CELL, z = - H0 + ( j + 0.5 ) * CELL;
		bushes.push( [ r2( x ), r2( z ), r2( ground( x, z ) ), r2( h ), r2( rh ) ] );
		const rc = Math.ceil( rh / CELL );
		for ( let a = - rc; a <= rc; a ++ ) for ( let b = - rc; b <= rc; b ++ ) {

			const ii = i + b, jj = j + a;
			if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
			if ( ( a * a + b * b ) * CELL * CELL <= ( rh * 0.72 ) ** 2 ) covered[ jj * N + ii ] = 1;

		}

	}
	log( 'bush blobs', bushes.length );
	// ---------------------------------------------------------------- unclassified objects: cars, vans, fences
	const OC = 0.25, ON = Math.round( 2 * H0 / OC );
	const occ = new Int32Array( ON * ON ).fill( - 1 );
	const objPts = [];
	for ( let p = 0; p < NP; p ++ ) {

		if ( C[ p ] !== 1 || HAG[ p ] < 0.3 || HAG[ p ] > 4.2 ) continue;
		const c = cellOf( X[ p ], Z[ p ] );
		if ( c < 0 || bld[ c ] ) continue;
		const i = Math.floor( ( X[ p ] + H0 ) / OC ), j = Math.floor( ( Z[ p ] + H0 ) / OC );
		if ( i < 0 || j < 0 || i >= ON || j >= ON ) continue;
		objPts.push( p );
		occ[ j * ON + i ] = 0;

	}
	// connected components (8-neighbourhood, gaps of one cell bridged)
	const comp = new Int32Array( ON * ON ).fill( - 1 );
	let nComp = 0;
	for ( let c0 = 0; c0 < ON * ON; c0 ++ ) {

		if ( occ[ c0 ] < 0 || comp[ c0 ] >= 0 ) continue;
		const st = [ c0 ];
		comp[ c0 ] = nComp;
		while ( st.length ) {

			const c = st.pop(), i = c % ON, j = ( c / ON ) | 0;
			for ( let a = - 2; a <= 2; a ++ ) for ( let b = - 2; b <= 2; b ++ ) {

				const ii = i + b, jj = j + a;
				if ( ii < 0 || jj < 0 || ii >= ON || jj >= ON ) continue;
				const cc = jj * ON + ii;
				if ( occ[ cc ] < 0 || comp[ cc ] >= 0 ) continue;
				comp[ cc ] = nComp;
				st.push( cc );

			}

		}
		nComp ++;

	}
	const groups = Array.from( { length: nComp }, () => ( { xs: [], zs: [], hs: [] } ) );
	for ( const p of objPts ) {

		const i = Math.floor( ( X[ p ] + H0 ) / OC ), j = Math.floor( ( Z[ p ] + H0 ) / OC );
		const g = groups[ comp[ j * ON + i ] ];
		g.xs.push( X[ p ] ); g.zs.push( Z[ p ] ); g.hs.push( HAG[ p ] );

	}
	const cars = [], fences = [], other = [], shelters = [];
	const fencePieces = ( g, depth = 0 ) => {

		// straight pieces: split a bent run at its middle until each piece is straight within 0.35 m
		const P = pca( g.xs, g.zs );
		const ex = extent( g.xs, g.zs, P.mx, P.mz, P.th );
		const wid = ex.v1 - ex.v0;
		if ( wid > 0.7 && depth < 5 && g.xs.length > 30 ) {

			const ux = Math.cos( P.th ), uz = Math.sin( P.th );
			const A = { xs: [], zs: [], hs: [] }, B = { xs: [], zs: [], hs: [] };
			g.xs.forEach( ( x, i ) => { const u = ( x - P.mx ) * ux + ( g.zs[ i ] - P.mz ) * uz; const t = u < 0 ? A : B; t.xs.push( x ); t.zs.push( g.zs[ i ] ); t.hs.push( g.hs[ i ] ); } );
			return [ ...fencePieces( A, depth + 1 ), ...fencePieces( B, depth + 1 ) ];

		}
		const ux = Math.cos( P.th ), uz = Math.sin( P.th );
		const vmid = ( ex.v0 + ex.v1 ) / 2;
		const p0 = [ P.mx + ux * ex.u0 - uz * vmid, P.mz + uz * ex.u0 + ux * vmid ], p1 = [ P.mx + ux * ex.u1 - uz * vmid, P.mz + uz * ex.u1 + ux * vmid ];
		return [ { p0, p1, h: quantile( g.hs, 0.95 ), n: g.xs.length } ];

	};
	// a vehicle from an oriented box, or null
	const vehicle = ( rec ) => {

		const { L, W, H, n, dens } = rec;
		if ( n < 25 || dens < 3 ) return null;
		if ( L >= 3.2 && L <= 5.8 && W >= 1.3 && W <= 2.4 && H >= 1.05 && H <= 2.1 ) return 'car';
		if ( L >= 4.4 && L <= 7.6 && W >= 1.7 && W <= 2.7 && H > 2.1 && H <= 3.3 ) return 'van';
		return null;

	};
	const boxOf = ( xs, zs, hs, th = null ) => {

		const P = pca( xs, zs );
		if ( th !== null ) P.th = th;
		const ex = extent( xs, zs, P.mx, P.mz, P.th );
		const L = ex.u1 - ex.u0, W = ex.v1 - ex.v0;
		return { x: r2( ex.cx ), z: r2( ex.cz ), L: r2( L ), W: r2( W ), H: r2( quantile( hs, 0.97 ) ), th: r3( P.th ), n: xs.length, dens: r1( xs.length / Math.max( 0.5, L * W ) ) };

	};
	// cars parked side by side come out as one blob: cut it where the returns thin out along the row
	const splitRow = ( g ) => {

		const P = pca( g.xs, g.zs );
		const ux = Math.cos( P.th ), uz = Math.sin( P.th );
		const us = g.xs.map( ( x, i ) => ( x - P.mx ) * ux + ( g.zs[ i ] - P.mz ) * uz );
		const u0 = Math.min( ...us ), nb = Math.ceil( ( Math.max( ...us ) - u0 ) / 0.25 ) + 1;
		const hist = new Float32Array( nb );
		us.forEach( u => hist[ Math.floor( ( u - u0 ) / 0.25 ) ] ++ );
		const smh = hist.map( ( v, i ) => ( ( hist[ i - 1 ] || 0 ) + 2 * v + ( hist[ i + 1 ] || 0 ) ) / 4 );
		const med = quantile( [ ...smh ].filter( v => v > 0 ), 0.5 );
		const cuts = [];
		for ( let i = 3; i < nb - 3; i ++ ) if ( smh[ i ] < 0.3 * med && smh[ i ] <= smh[ i - 1 ] && smh[ i ] <= smh[ i + 1 ] && ( ! cuts.length || i - cuts[ cuts.length - 1 ] > 5 ) ) cuts.push( i );
		const span = Math.max( ...us ) - u0;
		let edges = [ - Infinity, ...cuts.map( i => u0 + ( i + 0.5 ) * 0.25 ), Infinity ];
		if ( ! cuts.length ) {

			// no clear gaps (cars parked tight): cut the row at the usual pitch, nose-in (2.6 m) or parallel (5.2 m)
			const P2 = pca( g.xs, g.zs ), wid = 4 * Math.sqrt( P2.l2 );
			const pitch = wid > 3.2 ? 2.6 : 5.2, n = Math.max( 1, Math.round( span / pitch ) );
			edges = [ - Infinity ];
			for ( let k = 1; k < n; k ++ ) edges.push( u0 + span * k / n );
			edges.push( Infinity );

		}
		const out = [];
		let best = null;
		for ( let k = 0; k + 1 < edges.length; k ++ ) {

			const xs = [], zs = [], hs = [];
			us.forEach( ( u, i ) => { if ( u >= edges[ k ] && u < edges[ k + 1 ] ) { xs.push( g.xs[ i ] ); zs.push( g.zs[ i ] ); hs.push( g.hs[ i ] ); } } );
			if ( xs.length < 12 ) continue;
			// the piece's own axis, else across the row (nose-in) or along it (parallel parking)
			const own = boxOf( xs, zs, hs ), across = boxOf( xs, zs, hs, P.th + Math.PI / 2 ), along = boxOf( xs, zs, hs, P.th );
			// a piece cut from a tight row carries a strip of its neighbours: allow it up to 3.1 m wide and keep a car's width
			const rowKind = b => b.n >= 25 && b.L >= 3.2 && b.L <= 5.8 && b.W >= 1.3 && b.W <= 3.1 && b.H >= 1.05 && b.H <= 2.1 ? 'car'
				: b.n >= 25 && b.L >= 4.4 && b.L <= 7.6 && b.W >= 1.7 && b.W <= 3.1 && b.H > 2.1 && b.H <= 3.3 ? 'van' : null;
			const pick = [ own, across, along ].find( b => vehicle( b ) ) || [ own, across, along ].find( b => rowKind( b ) );
			if ( pick ) {

				const kind = vehicle( pick ) || rowKind( pick );
				out.push( { ...pick, W: Math.min( pick.W, kind === 'van' ? 2.25 : 1.85 ), kind } );
				if ( ! best || own.dens > best.dens ) best = own;

			}

		}
		// cars in one row are parked parallel: all take the axis of the best-measured (densest) one
		if ( out.length > 1 ) for ( const o of out ) o.th = best.th;
		return out;

	};
	const nearBuilding = ( x, z, r ) => {

		const c0 = cellOf( x, z );
		if ( c0 < 0 ) return false;
		const i0 = c0 % N, j0 = ( c0 / N ) | 0, rc = Math.ceil( r / CELL );
		for ( let a = - rc; a <= rc; a ++ ) for ( let b = - rc; b <= rc; b ++ ) {

			const i = i0 + b, j = j0 + a;
			if ( i >= 0 && j >= 0 && i < N && j < N && bN[ j * N + i ] >= 2 && ( a * a + b * b ) * CELL * CELL <= r * r ) return true;

		}
		return false;

	};
	for ( const g of groups ) {

		if ( g.xs.length < 12 ) continue;
		const P = pca( g.xs, g.zs );
		const ex = extent( g.xs, g.zs, P.mx, P.mz, P.th );
		const L = ex.u1 - ex.u0, W = ex.v1 - ex.v0, Hh = quantile( g.hs, 0.97 ), dens = g.xs.length / Math.max( 0.5, L * W );
		const rec = { x: r2( ex.cx ), z: r2( ex.cz ), L: r2( L ), W: r2( W ), H: r2( Hh ), th: r3( P.th ), n: g.xs.length, dens: r1( dens ) };
		// a vehicle stands on level ground (the railings of a ramp make car-sized blobs too)
		const flat = ( b ) => { const ux = Math.cos( b.th ) * b.L / 2, uz = Math.sin( b.th ) * b.L / 2, vx = - Math.sin( b.th ) * b.W / 2, vz = Math.cos( b.th ) * b.W / 2;
			const gs = [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ].map( ( [ p, q ] ) => ground( b.x + p * ux + q * vx, b.z + p * uz + q * vz ) );
			return Math.max( ...gs ) - Math.min( ...gs ) < 0.5; };
		const kind = vehicle( rec ) && flat( rec ) ? vehicle( rec ) : null;
		if ( kind ) cars.push( { ...rec, kind } );
		// a roof on posts (the bike shelter): dense returns, a few metres long, about 2.5 m high
		else if ( L >= 4 && L <= 9.5 && W >= 2.5 && W <= 5.5 && Hh >= 2.0 && Hh <= 3.2 && dens >= 6 ) shelters.push( { ...rec, gy: r2( ground( rec.x, rec.z ) ) } );
		else if ( L > 5.8 && W >= 1.3 && W <= 6.2 && Hh >= 1.05 && Hh <= 3.3 && dens >= 3 && splitRow( g ).filter( flat ).length ) cars.push( ...splitRow( g ).filter( flat ) );
		else if ( L >= 2.0 && ( W <= 0.9 || L / W > 4 ) ) {

			for ( const f of fencePieces( g ) ) {

				const len = Math.hypot( f.p1[ 0 ] - f.p0[ 0 ], f.p1[ 1 ] - f.p0[ 1 ] );
				if ( len < 1.2 || ! Number.isFinite( f.h ) ) continue;
				const ga = ground( ...f.p0 ), gb = ground( ...f.p1 );
				// railings at building bases are part of the building models; the railings of ramps and stairs step down with them
				if ( Math.abs( ga - gb ) > 0.8 || f.h > 2.6 || nearBuilding( ( f.p0[ 0 ] + f.p1[ 0 ] ) / 2, ( f.p0[ 1 ] + f.p1[ 1 ] ) / 2, 2.2 ) ) continue;
				fences.push( { a: f.p0.map( r2 ), b: f.p1.map( r2 ), h: r2( f.h ), ga: r2( ground( ...f.p0 ) ), gb: r2( ground( ...f.p1 ) ), n: f.n } );

			}

		} else other.push( rec );

	}
	for ( const c of cars ) c.gy = r2( ground( c.x, c.z ) );
	log( 'cars', cars.filter( c => c.kind === 'car' ).length, 'vans', cars.filter( c => c.kind === 'van' ).length, 'fence pieces', fences.length, 'other objects', other.length );
	// ---------------------------------------------------------------- lot: OSM parking areas and service drives in the near field
	const city = JSON.parse( fs.readFileSync( CITY, 'utf8' ) );
	const inside = pts => { for ( let i = 0; i < pts.length; i += 2 ) if ( Math.abs( pts[ i ] ) < NEAR_R - 2 && Math.abs( pts[ i + 1 ] ) < NEAR_R - 2 ) return true; return false; };
	const parking = city.osm.areas.filter( a => a.k === 'parking' && a.rings.some( r => r.role === 'outer' && inside( r.pts ) ) ).map( a => a.rings.find( r => r.role === 'outer' ).pts.map( r2 ) );
	const drives = city.osm.roads.filter( r => r.k === 'service' && inside( r.pts ) ).map( r => ( { w: r.w, pts: r.pts.map( r2 ) } ) );
	// ---------------------------------------------------------------- the north-east edge of the yard's parking strip
	// Beyond the strip (photos G6_Northeast, G6_view_in_west_dir): a steel guardrail, a chain-link fence and a belt of dense, mostly
	// evergreen shrubs under the poplars, with gaps (a lawn behind the bike shelter) and a ramp down to a garage further south-east.
	// The tree watershed puts this understorey into the poplar crowns, so it is measured here directly: 1 m stations along the edge,
	// vegetation returns 0.3-5.5 m above the ground within 0.3-5 m beyond the edge.
	const UX = 0.7646, UZ = 0.6445; // the yard's axis (along the north-east wall of G6); d across it, positive towards G6
	const toUD = ( x, z ) => [ x * UX + z * UZ, - x * UZ + z * UX ];
	const yardPolys = parking.filter( p => { for ( let i = 0; i < p.length; i += 2 ) if ( Math.hypot( p[ i ], p[ i + 1 ] ) < 40 ) return true; return false; } );
	const corners = [];
	for ( const p of yardPolys ) for ( let i = 0; i < p.length; i += 2 ) corners.push( toUD( p[ i ], p[ i + 1 ] ) );
	const dMin = Math.min( ...corners.map( c => c[ 1 ] ) );
	const outer = corners.filter( c => c[ 1 ] < dMin + 0.8 );
	// least-squares line d = da + db u through the outer corners
	const mu = outer.reduce( ( a, c ) => a + c[ 0 ], 0 ) / outer.length, md = outer.reduce( ( a, c ) => a + c[ 1 ], 0 ) / outer.length;
	let suu = 0, sud = 0;
	for ( const [ u, d ] of outer ) { suu += ( u - mu ) ** 2; sud += ( u - mu ) * ( d - md ); }
	const db = suu > 1e-6 ? sud / suu : 0, da = md - db * mu;
	const eu0 = Math.floor( Math.min( ...corners.map( c => c[ 0 ] ) ) ) - 6, eu1 = Math.ceil( Math.max( ...corners.map( c => c[ 0 ] ) ) );
	const st = new Map();
	for ( let p = 0; p < NP; p ++ ) {

		const [ u, d ] = toUD( X[ p ], Z[ p ] );
		if ( u < eu0 || u > eu1 + 1 ) continue;
		const e = da + db * u - d; // beyond the edge
		if ( e < 0.3 || e > 5 ) continue;
		const k = Math.floor( u - eu0 );
		if ( ! st.has( k ) ) st.set( k, { v: [], e: [], g: [] } );
		const o = st.get( k );
		if ( C[ p ] === 3 && HAG[ p ] > 0.3 && HAG[ p ] < 5.5 ) { o.v.push( HAG[ p ] ); o.e.push( e ); }
		if ( C[ p ] === 2 && e < 3.5 ) o.g.push( Y[ p ] );

	}
	const stations = [];
	for ( let k = 0; k <= eu1 - eu0; k ++ ) {

		const o = st.get( k ) || { v: [], e: [], g: [] };
		const u = eu0 + k + 0.5;
		const gEdge = ground( ...( ( d ) => [ u * UX - d * UZ, u * UZ + d * UX ] )( da + db * u - 0.5 ) );
		stations.push( [ r1( u ), o.v.length, r2( quantile( o.v, 0.9 ) || 0 ), r2( quantile( o.e, 0.1 ) || 0 ), r2( quantile( o.e, 0.9 ) || 0 ),
			r2( ( o.g.length ? quantile( o.g, 0.2 ) : gEdge ) - gEdge ) ] );

	}
	log( 'yard edge: d =', da.toFixed( 2 ), '+', db.toFixed( 4 ), 'u, u', eu0, '..', eu1, 'shrub stations', stations.filter( s => s[ 1 ] >= 8 ).length, 'of', stations.length );
	// ground under the lot (to check the street layer against the LiDAR terrain)
	const out = {
		note: 'swissSURFACE3D 2023 point cloud (c) swisstopo; OSM (c) OpenStreetMap contributors. Generated by tools/stage-nearfield.mjs',
		radius: NEAR_R,
		trees: trees.map( t => [ t.x, t.z, t.gy, t.h, t.a, t.b, t.th, t.base, t.ev, t.col ] ),
		bushes,
		cars: cars.map( c => [ c.kind === 'van' ? 1 : 0, c.x, c.z, c.gy, c.L, c.W, c.H, c.th ] ),
		fences: fences.map( f => [ ...f.a, ...f.b, f.ga, f.gb, f.h ] ),
		shelters: shelters.map( o => [ o.x, o.z, o.gy, o.L, o.W, o.H, o.th ] ),
		parking, drives,
		// yard edge: d = da + db u (u along the yard axis, d across); stations [u, veg returns, shrub height p90, offset p10, offset p90, ground drop]
		edge: { da: r3( da ), db: r3( db ), u0: eu0, u1: eu1, st: stations },
	};
	fs.mkdirSync( path.dirname( OUT ), { recursive: true } );
	fs.writeFileSync( OUT, JSON.stringify( out ) );
	log( 'wrote', OUT, ( fs.statSync( OUT ).size / 1024 ).toFixed( 0 ), 'KiB' );
	if ( REPORT ) {

		const near = ( o, r = 45 ) => Math.hypot( o.x, o.z ) < r;
		console.log( 'TREES (<45 m)' ); for ( const t of trees.filter( t => near( t ) ).sort( ( p, q ) => q.h - p.h ) ) console.log( ' ', JSON.stringify( t ) );
		console.log( 'CARS' ); for ( const c of cars ) console.log( ' ', JSON.stringify( c ) );
		console.log( 'FENCES (<45 m)' ); for ( const f of fences.filter( f => Math.hypot( ( f.a[ 0 ] + f.b[ 0 ] ) / 2, ( f.a[ 1 ] + f.b[ 1 ] ) / 2 ) < 45 ) ) console.log( ' ', JSON.stringify( f ) );
		console.log( 'SHELTERS' ); for ( const o of shelters ) console.log( ' ', JSON.stringify( o ) );
		console.log( 'OTHER (<45 m)' ); for ( const o of other.filter( o => near( o ) ) ) console.log( ' ', JSON.stringify( o ) );
		// diagnostic raster: trees (labels), bushes, objects
		const { encodePng } = await import( './png.mjs' );
		const img = new Uint8Array( N * N * 4 );
		const hue = k => [ 80 + ( k * 97 ) % 175, 80 + ( k * 57 ) % 175, 80 + ( k * 31 ) % 175 ];
		for ( let c = 0; c < N * N; c ++ ) {

			let col = bld[ c ] ? [ 120, 40, 40 ] : gN[ c ] ? [ 40, 40, 40 ] : [ 0, 0, 0 ];
			if ( treeCell[ c ] ) col = hue( lab[ c ] );
			else if ( shrub[ c ] > 0 ) col = [ 30, 200, 30 ];
			img.set( [ ...col, 255 ], c * 4 );

		}
		for ( const p of objPts ) { const c = cellOf( X[ p ], Z[ p ] ); img.set( [ 255, 0, 255, 255 ], c * 4 ); }
		for ( const t of trees ) { const c = cellOf( t.x, t.z ); img.set( t.ev ? [ 0, 90, 255, 255 ] : [ 255, 255, 255, 255 ], c * 4 ); }
		fs.writeFileSync( process.env.REPORT_PNG || '/dev/null', encodePng( N, N, img ) );

	}

}

main().catch( e => { console.error( e ); process.exit( 1 ); } );
