#!/usr/bin/env node
// The Grosse Schanze: the park terrace on the roof of the railway station and its car park, in front of the university main building.
// In the city pack the terrace is the flat roof of one swissBUILDINGS3D building (about -28.4), and the street layer drapes the park
// (lawn, paths, plazas) on the terrain under it (the rail level, about -49), where it is hidden. This stage measures the roof park
// from the classified swissSURFACE3D point cloud (the returns from the roof lawn are classified as building) and clips the OSM layout
// of the park to it:
//   mask     0.5 m cells of the roof park, as runs per row
//   level    the park surface on a 2 m grid (the lowest roof returns, smoothed: the terrace is not flat, about -27.9 at the main
//            building, -29.1 in the middle of the lawn)
//   edges    the parapet along the drops (to the car park deck and the bus terminal): polylines with the top of the wall
//   layout   OSM grass / playground / plazas / paths / steps, clipped to the mask (Clipper)
//   benches  OSM benches on the terrace; monument: position and height of the Haller monument from the point cloud
//   trees    individual crowns (tools/lidar-trees.mjs) standing on the park surface
// Output: src/data/schanze.json (bundled into bird_game.js).
//   node tools/stage-schanze.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ClipperLib from 'clipper-lib';
import { makeAffine, cachedFetch, log } from './common.mjs';
import { readLasZip } from './lidar.mjs';
import { measureTrees, quantile } from './lidar-trees.mjs';

const HERE = path.dirname( fileURLToPath( import.meta.url ) );
const OUT = path.join( HERE, '..', 'src', 'data', 'schanze.json' );
const CITY = path.join( HERE, '..', '..', 'assets', 'game', 'city', 'city.json' );
const K = - 589.06; // pack datum (as in stage-nearfield)
const TILES = [ '2599-1199', '2600-1199', '2599-1200', '2600-1200' ];
const X0 = - 50, Z0 = 50, SIZE = 330, CELL = 0.5, N = SIZE / CELL;
const LEVEL = - 28.4, BAND = [ - 30.8, - 26.6 ]; // the roof park lies in this band; the car park deck (-40) and the rails (-49) far below
const SEED = [ 60, 240 ]; // in the middle of the lawn
const MONUMENT = [ 73, 216 ]; // the Haller monument (orthophoto): a statue on a pedestal in a small paved square
const SC = 100; // Clipper works in integer centimetres
// the ExWi (built by src/landmarks3d.js: main block, the low wing with its green roof and the link at the south corner) has roofs in
// the park band; they are not part of the terrace
const EXWI = [
	[ [ 36.30, 98.20 ], [ 66.68, 63.27 ], [ 101.54, 93.62 ], [ 71.30, 128.40 ] ],
	[ [ 21.30, 116.75 ], [ 36.30, 98.20 ], [ 49.88, 109.87 ], [ 42.02, 118.90 ], [ 90.37, 161.0 ], [ 82.59, 169.98 ] ],
	[ [ 65.43, 123.36 ], [ 71.26, 128.42 ], [ 63.72, 137.27 ], [ 57.59, 132.37 ] ],
];
const inPoly = ( x, z, P ) => { let c = false; for ( let i = 0, j = P.length - 1; i < P.length; j = i ++ ) { const [ xi, zi ] = P[ i ], [ xj, zj ] = P[ j ]; if ( ( zi > z ) !== ( zj > z ) && x < ( xj - xi ) * ( z - zi ) / ( zj - zi ) + xi ) c = ! c; } return c; };
const DEBUG = process.argv.includes( '--debug' );
const r1 = v => Math.round( v * 10 ) / 10, r2 = v => Math.round( v * 100 ) / 100;

// ---------------------------------------------------------------------------- clipper helpers (as in stage-streets)
const cpath = flat => { const a = []; for ( let i = 0; i < flat.length; i += 2 ) a.push( { X: Math.round( flat[ i ] * SC ), Y: Math.round( flat[ i + 1 ] * SC ) } ); return a; };
const exec = ( type, subj, clip ) => {

	const c = new ClipperLib.Clipper();
	c.AddPaths( subj, ClipperLib.PolyType.ptSubject, true );
	if ( clip ) c.AddPaths( clip, ClipperLib.PolyType.ptClip, true );
	const out = new ClipperLib.Paths();
	c.Execute( type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero );
	return out;

};
const union = a => exec( ClipperLib.ClipType.ctUnion, a, null );
const inter = ( a, b ) => exec( ClipperLib.ClipType.ctIntersection, a, b );
const diff = ( a, b ) => ( b.length ? exec( ClipperLib.ClipType.ctDifference, a, b ) : a );
function offset( polys, d, open = false ) {

	const co = new ClipperLib.ClipperOffset( 2, 0.04 * SC );
	if ( open ) for ( const l of polys ) co.AddPath( l, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound );
	else co.AddPaths( polys, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon );
	const out = new ClipperLib.Paths();
	co.Execute( out, d * SC );
	return out;

}
/** polygons with holes: [[outer flat], [hole flat], ...] per piece, from a set of paths */
function pieces( paths, minArea = 0.5 ) {

	const c = new ClipperLib.Clipper();
	c.AddPaths( ClipperLib.Clipper.CleanPolygons( paths, 0.05 * SC ), ClipperLib.PolyType.ptSubject, true );
	const tree = new ClipperLib.PolyTree();
	c.Execute( ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero );
	const out = [];
	const flat = p => p.flatMap( q => [ r1( q.X / SC ), r1( q.Y / SC ) ] );
	const walk = node => {

		for ( const ch of node.Childs() ) {

			if ( ch.IsHole() ) { walk( ch ); continue; }
			const outer = ch.Contour();
			if ( Math.abs( ClipperLib.Clipper.Area( outer ) ) / ( SC * SC ) < minArea ) { for ( const h of ch.Childs() ) walk( h ); continue; }
			const piece = [ flat( outer ) ];
			for ( const h of ch.Childs() ) { if ( Math.abs( ClipperLib.Clipper.Area( h.Contour() ) ) / ( SC * SC ) >= 0.3 ) piece.push( flat( h.Contour() ) ); walk( h ); }
			out.push( piece );

		}

	};
	walk( tree );
	return out;

}

async function main() {

	const af = makeAffine();
	const [ E0, N0 ] = af.origin;
	const box = { e0: E0 + X0 - 2, e1: E0 + X0 + SIZE + 2, n0: N0 - Z0 - SIZE - 2, n1: N0 - Z0 + 2 };
	// ---------------------------------------------------------------- points
	const X = [], Z = [], Y = [], C = [];
	for ( const t of TILES ) {

		const e = Number( t.slice( 0, 4 ) ) * 1000, n = Number( t.slice( 5 ) ) * 1000;
		if ( e > box.e1 || e + 1000 < box.e0 || n > box.n1 || n + 1000 < box.n0 ) continue;
		log( 'LiDAR tile', t );
		const buf = await cachedFetch( `https://data.geo.admin.ch/ch.swisstopo.swisssurface3d/swisssurface3d_2023_${t}/swisssurface3d_2023_${t}_2056_5728.las.zip` );
		const r = readLasZip( buf, box );
		for ( let i = 0; i < r.n; i ++ ) {

			const [ x, z ] = af.toLocal( r.E[ i ], r.N[ i ] );
			if ( x < X0 || z < Z0 || x >= X0 + SIZE || z >= Z0 + SIZE ) continue;
			X.push( x ); Z.push( z ); Y.push( r.H[ i ] + K ); C.push( r.cls[ i ] );

		}

	}
	const NP = X.length;
	log( 'points', NP );
	const cellOf = ( x, z ) => {

		const i = Math.floor( ( x - X0 ) / CELL ), j = Math.floor( ( z - Z0 ) / CELL );
		return i < 0 || j < 0 || i >= N || j >= N ? - 1 : j * N + i;

	};
	const NN = N * N;
	const allN = new Uint16Array( NN ), gN = new Uint16Array( NN ), n6 = new Uint16Array( NN ), gS = new Float64Array( NN );
	const low6 = new Float32Array( NN ).fill( Infinity ), lowAny = new Float32Array( NN ).fill( Infinity ), rim = new Float32Array( NN ).fill( - Infinity );
	for ( let p = 0; p < NP; p ++ ) {

		const c = cellOf( X[ p ], Z[ p ] );
		if ( c < 0 ) continue;
		allN[ c ] ++;
		const y = Y[ p ], k = C[ p ];
		if ( k === 2 ) { gN[ c ] ++; gS[ c ] += y; }
		if ( k === 6 ) { n6[ c ] ++; if ( y < low6[ c ] ) low6[ c ] = y; }
		if ( k === 1 || k === 2 || k === 6 ) { if ( y < lowAny[ c ] ) lowAny[ c ] = y; }
		if ( ( k === 1 || k === 6 ) && y > BAND[ 0 ] && y < BAND[ 1 ] + 1.6 && y > rim[ c ] ) rim[ c ] = y;

	}
	// ---------------------------------------------------------------- the roof park: roof returns in the park band, closed, the component of the lawn
	let m = new Uint8Array( NN );
	for ( let c = 0; c < NN; c ++ ) if ( n6[ c ] && low6[ c ] > BAND[ 0 ] && low6[ c ] < BAND[ 1 ] ) m[ c ] = 1;
	const exwi = new Uint8Array( NN );
	for ( let c = 0; c < NN; c ++ ) {

		const x = X0 + ( c % N + 0.5 ) * CELL, z = Z0 + ( ( c / N ) | 0 ) * CELL + CELL / 2;
		if ( EXWI.some( P => inPoly( x, z, P ) ) ) { exwi[ c ] = 1; m[ c ] = 0; }

	}
	const morph = ( src, r, dil ) => { // square structuring element, separable
		const a = new Uint8Array( NN ), b = new Uint8Array( NN );
		for ( let j = 0; j < N; j ++ ) for ( let i = 0; i < N; i ++ ) {

			let v = dil ? 0 : 1;
			for ( let t = - r; t <= r; t ++ ) { const ii = i + t; const s = ii < 0 || ii >= N ? 0 : src[ j * N + ii ]; if ( dil ? s : ! s ) { v = dil ? 1 : 0; break; } }
			a[ j * N + i ] = v;

		}
		for ( let j = 0; j < N; j ++ ) for ( let i = 0; i < N; i ++ ) {

			let v = dil ? 0 : 1;
			for ( let t = - r; t <= r; t ++ ) { const jj = j + t; const s = jj < 0 || jj >= N ? 0 : a[ jj * N + i ]; if ( dil ? s : ! s ) { v = dil ? 1 : 0; break; } }
			b[ j * N + i ] = v;

		}
		return b;

	};
	m = morph( morph( m, 3, true ), 3, false );
	for ( let c = 0; c < NN; c ++ ) if ( exwi[ c ] ) m[ c ] = 0;
	const flood = ( src, seeds, pass ) => {

		const out = new Uint8Array( NN ), st = [ ...seeds ];
		for ( const s of st ) out[ s ] = 1;
		while ( st.length ) {

			const c = st.pop(), i = c % N, j = ( c / N ) | 0;
			for ( const [ a, b ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				const ii = i + a, jj = j + b;
				if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
				const q = jj * N + ii;
				if ( ! out[ q ] && pass( src[ q ], q ) ) { out[ q ] = 1; st.push( q ); }

			}

		}
		return out;

	};
	const seed = cellOf( ...SEED );
	if ( ! m[ seed ] ) throw new Error( 'the seed in the lawn is not on the roof park' );
	let park = flood( m, [ seed ], v => v === 1 );
	// fill small holes (under evergreen crowns, benches, people), keep the big ones (the pavilion)
	{

		const outside = new Uint8Array( NN ), lab = new Int32Array( NN ).fill( - 1 );
		let nl = 0;
		for ( let c = 0; c < NN; c ++ ) {

			if ( park[ c ] || lab[ c ] >= 0 ) continue;
			const comp = [ c ], st = [ c ];
			lab[ c ] = nl;
			let border = false;
			while ( st.length ) {

				const q = st.pop(), i = q % N, j = ( q / N ) | 0;
				if ( i === 0 || j === 0 || i === N - 1 || j === N - 1 ) border = true;
				for ( const [ a, b ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

					const ii = i + a, jj = j + b;
					if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
					const w = jj * N + ii;
					if ( ! park[ w ] && lab[ w ] < 0 ) { lab[ w ] = nl; st.push( w ); comp.push( w ); }

				}

			}
			if ( ! border && comp.length < 400 ) for ( const q of comp ) outside[ q ] = 1;
			nl ++;

		}
		for ( let c = 0; c < NN; c ++ ) if ( outside[ c ] ) park[ c ] = 1;

	}
	let area = 0;
	for ( let c = 0; c < NN; c ++ ) area += park[ c ];
	if ( DEBUG ) {

		// 1 m raster of the lowest roof / ground return relative to LEVEL (cm), the park mask and the ExWi, for plots
		const M = N / 2, lowD = new Int16Array( M * M ), pk = new Uint8Array( M * M );
		for ( let J = 0; J < M; J ++ ) for ( let I = 0; I < M; I ++ ) {

			let lo = Infinity, p = 0;
			for ( let b = 0; b < 2; b ++ ) for ( let a = 0; a < 2; a ++ ) { const c = ( J * 2 + b ) * N + I * 2 + a; lo = Math.min( lo, lowAny[ c ] ); p |= park[ c ] | exwi[ c ] << 1; }
			lowD[ J * M + I ] = lo === Infinity ? - 32768 : Math.round( ( lo - LEVEL ) * 100 );
			pk[ J * M + I ] = p;

		}
		fs.writeFileSync( process.env.DBG || '/dev/null', JSON.stringify( { X0, Z0, M, low: Buffer.from( lowD.buffer ).toString( 'base64' ), pk: Buffer.from( pk ).toString( 'base64' ) } ) );

	}
	log( 'roof park', ( area * CELL * CELL ).toFixed( 0 ), 'm2' );
	// ---------------------------------------------------------------- park surface on a 2 m grid
	const G = 4, NG = N / G, lvl = new Float32Array( NG * NG ).fill( NaN );
	for ( let J = 0; J < NG; J ++ ) for ( let I = 0; I < NG; I ++ ) {

		const v = [];
		for ( let b = 0; b < G; b ++ ) for ( let a = 0; a < G; a ++ ) {

			const c = ( J * G + b ) * N + I * G + a;
			if ( park[ c ] && low6[ c ] > BAND[ 0 ] && low6[ c ] < BAND[ 1 ] ) v.push( low6[ c ] );

		}
		if ( v.length >= 3 ) lvl[ J * NG + I ] = quantile( v, 0.3 );

	}
	// fill (diffusion), then a 3x3 smoothing
	for ( let it = 0; it < 300; it ++ ) {

		let left = 0;
		const nx = lvl.slice();
		for ( let J = 0; J < NG; J ++ ) for ( let I = 0; I < NG; I ++ ) {

			const c = J * NG + I;
			if ( lvl[ c ] === lvl[ c ] ) continue;
			let s = 0, n = 0;
			for ( const [ a, b ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				const I2 = I + a, J2 = J + b;
				if ( I2 < 0 || J2 < 0 || I2 >= NG || J2 >= NG ) continue;
				const v = lvl[ J2 * NG + I2 ];
				if ( v === v ) { s += v; n ++; }

			}
			if ( n ) nx[ c ] = s / n; else left ++;

		}
		lvl.set( nx );
		if ( ! left ) break;

	}
	const lvs = lvl.slice();
	for ( let J = 1; J < NG - 1; J ++ ) for ( let I = 1; I < NG - 1; I ++ ) {

		let s = 0;
		for ( let b = - 1; b <= 1; b ++ ) for ( let a = - 1; a <= 1; a ++ ) s += lvl[ ( J + b ) * NG + I + a ];
		lvs[ J * NG + I ] = s / 9;

	}
	const levelAt = ( x, z ) => {

		const fi = ( x - X0 ) / ( CELL * G ) - 0.5, fj = ( z - Z0 ) / ( CELL * G ) - 0.5;
		const i = Math.max( 0, Math.min( NG - 2, Math.floor( fi ) ) ), j = Math.max( 0, Math.min( NG - 2, Math.floor( fj ) ) );
		const u = Math.min( 1, Math.max( 0, fi - i ) ), v = Math.min( 1, Math.max( 0, fj - j ) ), c = j * NG + i;
		return ( lvs[ c ] * ( 1 - u ) + lvs[ c + 1 ] * u ) * ( 1 - v ) + ( lvs[ c + NG ] * ( 1 - u ) + lvs[ c + NG + 1 ] * u ) * v;

	};
	// ---------------------------------------------------------------- parapet: the outer strip of the park where it drops by more than 3 m
	const edgeCells = [];
	for ( let j = 1; j < N - 1; j ++ ) for ( let i = 1; i < N - 1; i ++ ) {

		const c = j * N + i;
		if ( ! park[ c ] ) continue;
		let boundary = false;
		for ( let b = - 1; b <= 1 && ! boundary; b ++ ) for ( let a = - 1; a <= 1; a ++ ) if ( ! park[ c + b * N + a ] ) { boundary = true; break; }
		if ( ! boundary ) continue;
		const x = X0 + ( i + 0.5 ) * CELL, z = Z0 + ( j + 0.5 ) * CELL, lv = levelAt( x, z );
		let drop = false;
		for ( let b = - 8; b <= 8 && ! drop; b ++ ) for ( let a = - 8; a <= 8; a ++ ) {

			const ii = i + a, jj = j + b;
			if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
			const q = jj * N + ii;
			if ( ! park[ q ] && ! exwi[ q ] && lowAny[ q ] < lv - 3 ) { drop = true; break; }

		}
		if ( drop ) edgeCells.push( { x, z, i, j, top: rim[ c ], lv } );

	}
	if ( DEBUG ) log( 'edge cells', edgeCells.length );
	// chain the strip into polylines: walk from one end, one vertex per metre (the mean of the strip cells around it)
	const edges = [];
	{

		const key = ( i, j ) => j * N + i, byCell = new Map( edgeCells.map( e => [ key( e.i, e.j ), e ] ) );
		const seen = new Set();
		const near = ( x, z, r ) => {

			const out = [], ri = Math.ceil( r / CELL ), i0 = Math.floor( ( x - X0 ) / CELL ), j0 = Math.floor( ( z - Z0 ) / CELL );
			for ( let b = - ri; b <= ri; b ++ ) for ( let a = - ri; a <= ri; a ++ ) { const e = byCell.get( key( i0 + a, j0 + b ) ); if ( e && Math.hypot( e.x - x, e.z - z ) <= r ) out.push( e ); }
			return out;

		};
		for ( const start of edgeCells ) {

			if ( seen.has( start ) ) continue;
			// the component
			const comp = [ start ], st = [ start ];
			seen.add( start );
			while ( st.length ) { const e = st.pop(); for ( const f of near( e.x, e.z, 1.3 ) ) if ( ! seen.has( f ) ) { seen.add( f ); comp.push( f ); st.push( f ); } }
			if ( DEBUG ) log( 'edge component', comp.length, 'cells from', start.x.toFixed( 1 ), start.z.toFixed( 1 ) );
			if ( comp.length < 16 ) continue;
			// walks from an end (the unused cell farthest from an arbitrary unused one), repeated until the component is used up
			const used = new Set(), lines = [];
			for ( let guard = 0; guard < 60; guard ++ ) {

				const rest = comp.filter( e => ! used.has( e ) );
				if ( rest.length < 12 ) break;
				let A = rest[ 0 ], best = - 1;
				for ( const e of rest ) { const d = Math.hypot( e.x - rest[ 0 ].x, e.z - rest[ 0 ].z ); if ( d > best ) { best = d; A = e; } }
				const line = [];
				let cur = A;
				while ( cur ) {

					const around = near( cur.x, cur.z, 0.9 ).filter( e => ! used.has( e ) );
					if ( ! around.length ) around.push( cur );
					for ( const e of around ) used.add( e );
					const mx = around.reduce( ( s2, e ) => s2 + e.x, 0 ) / around.length, mz = around.reduce( ( s2, e ) => s2 + e.z, 0 ) / around.length;
					const tops = around.map( e => e.top ).filter( v => v > - Infinity );
					line.push( [ mx, mz, tops.length ? quantile( tops, 0.8 ) : NaN ] );
					let nxt = null, nd = Infinity;
					for ( const e of near( cur.x, cur.z, 3.0 ) ) { if ( used.has( e ) ) continue; const d = Math.hypot( e.x - cur.x, e.z - cur.z ); if ( d < nd ) { nd = d; nxt = e; } }
					cur = nxt;

				}
				if ( DEBUG ) log( '  walk', line.length, 'vertices, used', used.size, 'of', comp.length );
				if ( line.length >= 6 ) lines.push( line );

			}
			for ( const line of lines ) {

			// smooth (3-point), then drop vertices that lie on a straight run (0.12 m)
			const sm = line.map( ( p, k ) => { if ( k === 0 || k === line.length - 1 ) return p; const a = line[ k - 1 ], b = line[ k + 1 ]; return [ ( a[ 0 ] + p[ 0 ] * 2 + b[ 0 ] ) / 4, ( a[ 1 ] + p[ 1 ] * 2 + b[ 1 ] ) / 4, p[ 2 ] ]; } );
			const keep = new Uint8Array( sm.length );
			const dp = ( a, b ) => {

				let md = 0, mk = - 1;
				const [ ax, az ] = sm[ a ], [ bx, bz ] = sm[ b ], L = Math.hypot( bx - ax, bz - az ) || 1;
				for ( let k = a + 1; k < b; k ++ ) { const d = Math.abs( ( bx - ax ) * ( az - sm[ k ][ 1 ] ) - ( ax - sm[ k ][ 0 ] ) * ( bz - az ) ) / L; if ( d > md ) { md = d; mk = k; } }
				if ( md > 0.12 ) { keep[ mk ] = 1; dp( a, mk ); dp( mk, b ); }

			};
			keep[ 0 ] = keep[ sm.length - 1 ] = 1;
			dp( 0, sm.length - 1 );
			// wall top per vertex: the measured rim, as height above the park surface (0.8-1.3 m; a missing or low rim: 1.0 m)
			const pts = [];
			for ( let k = 0; k < sm.length; k ++ ) {

				if ( ! keep[ k ] ) continue;
				const [ x, z ] = sm[ k ], lv = levelAt( x, z );
				// the rim over a few metres around the vertex
				const tops = [];
				for ( let q = Math.max( 0, k - 2 ); q <= Math.min( sm.length - 1, k + 2 ); q ++ ) if ( sm[ q ][ 2 ] === sm[ q ][ 2 ] ) tops.push( sm[ q ][ 2 ] - levelAt( sm[ q ][ 0 ], sm[ q ][ 1 ] ) );
				const h = tops.length ? quantile( tops, 0.5 ) : NaN;
				pts.push( r1( x ), r1( z ), r2( h >= 0.6 && h <= 1.5 ? h : 1.0 ) );

			}
			edges.push( pts );

			}

		}

	}
	log( 'parapet', edges.length, 'polylines,', edges.reduce( ( s, e ) => s + e.length / 3, 0 ), 'vertices' );
	// ---------------------------------------------------------------- the drawn terrace: the roof park and a 4 m fringe on the natural
	// ground next to it at park level (the overlay ramps down there from the pack's roof, whose edge would show otherwise); never over
	// a drop or onto the ExWi
	const ext = park.slice();
	{

		let front = [];
		for ( let c = 0; c < NN; c ++ ) if ( park[ c ] ) front.push( c );
		for ( let step = 0; step < 8; step ++ ) {

			const next = [];
			for ( const c of front ) {

				const i = c % N, j = ( c / N ) | 0;
				for ( const [ a, b ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

					const ii = i + a, jj = j + b;
					if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
					const q = jj * N + ii;
					if ( ext[ q ] || exwi[ q ] ) continue;
					const lv = levelAt( X0 + ( ii + 0.5 ) * CELL, Z0 + ( jj + 0.5 ) * CELL );
					if ( ! ( lowAny[ q ] > lv - 1.2 && lowAny[ q ] < lv + 1.0 ) ) continue;
					ext[ q ] = 2;
					next.push( q );

				}

			}
			front = next;

		}
		let n2 = 0;
		for ( let c = 0; c < NN; c ++ ) if ( ext[ c ] === 2 ) n2 ++;
		log( 'fringe on the natural ground', ( n2 * CELL * CELL ).toFixed( 0 ), 'm2' );

	}
	// ---------------------------------------------------------------- OSM layout clipped to the drawn terrace
	const city = JSON.parse( fs.readFileSync( CITY, 'utf8' ) );
	const rects = [];
	for ( let j = 0; j < N; j ++ ) {

		let i = 0;
		while ( i < N ) {

			if ( ! ext[ j * N + i ] ) { i ++; continue; }
			const i0 = i;
			while ( i < N && ext[ j * N + i ] ) i ++;
			const x0 = X0 + i0 * CELL, x1 = X0 + i * CELL, z0 = Z0 + j * CELL, z1 = z0 + CELL;
			rects.push( cpath( [ x0, z0, x1, z0, x1, z1, x0, z1 ] ) );

		}

	}
	// a little rounding of the cell stairs (close then open by 0.3 m)
	let maskP = union( rects );
	maskP = offset( offset( maskP, 0.3 ), - 0.3 );
	maskP = ClipperLib.Clipper.CleanPolygons( maskP, 0.2 * SC );
	const inBox = pts => { for ( let i = 0; i < pts.length; i += 2 ) if ( pts[ i ] > X0 && pts[ i ] < X0 + SIZE && pts[ i + 1 ] > Z0 && pts[ i + 1 ] < Z0 + SIZE ) return true; return false; };
	const areas = k => city.osm.areas.filter( a => k.includes( a.k ) ).flatMap( a => a.rings.filter( r => inBox( r.pts ) ).map( r => ( { role: r.role, p: cpath( r.pts ) } ) ) );
	const areaPolys = k => { const rs = areas( k ); const outer = union( rs.filter( r => r.role !== 'inner' ).map( r => r.p ) ); return diff( outer, union( rs.filter( r => r.role === 'inner' ).map( r => r.p ) ) ); };
	const PED = { footway: 'path', path: 'path', pedestrian: 'path', cycleway: 'path', steps: 'steps' };
	const roads = city.osm.roads.filter( r => PED[ r.k ] && r.footway !== 'sidewalk' && inBox( r.pts ) && ! r.bridge );
	const ribbons = kind => {

		const out = [];
		for ( const r of roads.filter( r => PED[ r.k ] === kind ) ) out.push( ...offset( [ cpath( r.pts ) ], Math.max( 0.8, ( r.w || 2 ) / 2 ), true ) );
		return union( out );

	};
	// the OSM lawn also covers the square south-west of the pavilion, which is paved (orthophoto): the lawn ends at the line from the
	// pavilion's west corner along the lawn's south-west edge
	const LAWN_SIDE = ( () => {

		const A = [ 19, 279 ], B = [ - 12, 272 ], d = [ B[ 0 ] - A[ 0 ], B[ 1 ] - A[ 1 ] ], l = Math.hypot( ...d ), n = [ - d[ 1 ] / l * 600, d[ 0 ] / l * 600 ];
		return cpath( [ A[ 0 ] - d[ 0 ] * 10, A[ 1 ] - d[ 1 ] * 10, A[ 0 ] + d[ 0 ] * 10, A[ 1 ] + d[ 1 ] * 10, A[ 0 ] + d[ 0 ] * 10 + n[ 0 ], A[ 1 ] + d[ 1 ] * 10 + n[ 1 ], A[ 0 ] - d[ 0 ] * 10 + n[ 0 ], A[ 1 ] - d[ 1 ] * 10 + n[ 1 ] ] );

	} )();
	// a planar partition (as the street layer of the pack): each layer minus everything drawn above it, so no layer can show through
	const layout = {};
	const order = [
		[ 'steps', ribbons( 'steps' ) ], [ 'path', ribbons( 'path' ) ], [ 'water', areaPolys( [ 'water' ] ) ], [ 'plaza', areaPolys( [ 'plaza' ] ) ],
		[ 'playground', areaPolys( [ 'playground', 'sand' ] ) ], [ 'grass', inter( areaPolys( [ 'grass', 'park', 'garden' ] ), [ LAWN_SIDE ] ) ], [ 'base', maskP ],
	];
	let above = [];
	for ( const [ name, polys ] of order ) {

		const mine = inter( polys, maskP ), own = diff( mine, above );
		const p = pieces( own );
		if ( p.length ) layout[ name ] = p;
		above = union( above.concat( mine ) );

	}
	for ( const [ k, v ] of Object.entries( layout ) ) log( 'layout', k, v.length, 'pieces', v.reduce( ( s, p ) => s + p.reduce( ( t, r ) => t + r.length / 2, 0 ), 0 ), 'vertices' );
	// ---------------------------------------------------------------- benches: OSM, turned along the nearest path, facing it
	const inPark = ( x, z ) => { const c = cellOf( x, z ); return c >= 0 && park[ c ] === 1; };
	const segs = [];
	for ( const r of roads ) for ( let i = 0; i + 3 < r.pts.length; i += 2 ) segs.push( [ r.pts[ i ], r.pts[ i + 1 ], r.pts[ i + 2 ], r.pts[ i + 3 ] ] );
	for ( const e of edges ) for ( let i = 0; i + 5 < e.length; i += 3 ) segs.push( [ e[ i ], e[ i + 1 ], e[ i + 3 ], e[ i + 4 ] ] );
	const benches = [];
	for ( const [ x, z ] of city.osm.benches ) {

		if ( ! inPark( x, z ) ) continue;
		let best = null, bd = Infinity;
		for ( const [ ax, az, bx, bz ] of segs ) {

			const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = Math.max( 0, Math.min( 1, ( ( x - ax ) * dx + ( z - az ) * dz ) / L2 ) );
			const px = ax + dx * t, pz = az + dz * t, d = Math.hypot( x - px, z - pz );
			if ( d < bd ) { bd = d; best = [ px, pz, dx, dz ]; }

		}
		// yaw: the seat faces the nearest path (or turns its back to the parapet)
		let yaw = 0;
		if ( best ) { const [ px, pz ] = best; yaw = Math.atan2( px - x, pz - z ); }
		benches.push( [ r1( x ), r1( z ), r2( yaw ) ] );

	}
	log( 'benches', benches.length );
	// ---------------------------------------------------------------- raised features of the terrace: oval skylights / planters, benches
	// park cells clearly above the park surface (roof returns), grouped; oriented extents by PCA
	const raised = [], ovals = [], objBenches = [];
	{

		const up = new Uint8Array( NN ), objN = new Uint16Array( NN ), objTop = new Float32Array( NN ).fill( - Infinity );
		for ( let c = 0; c < NN; c ++ ) {

			if ( ! park[ c ] || ! n6[ c ] ) continue;
			const x = X0 + ( c % N + 0.5 ) * CELL, z = Z0 + ( ( c / N ) | 0 ) * CELL + CELL / 2;
			if ( low6[ c ] > levelAt( x, z ) + 0.22 ) up[ c ] = 1;

		}
		// low objects (class 1 / 6 returns 0.3-1.2 m above the park, nothing above them): bench candidates
		const hi = new Uint8Array( NN );
		for ( let p = 0; p < NP; p ++ ) {

			const c = cellOf( X[ p ], Z[ p ] );
			if ( c < 0 || ! park[ c ] ) continue;
			const hh = Y[ p ] - levelAt( X[ p ], Z[ p ] );
			if ( hh > 1.35 && C[ p ] !== 3 ) hi[ c ] = 1;
			if ( ( C[ p ] === 1 || C[ p ] === 6 ) && hh > 0.3 && hh < 1.2 ) { objN[ c ] ++; if ( hh > objTop[ c ] ) objTop[ c ] = hh; }

		}
		const groups = ( mask ) => {

			const seen = new Uint8Array( NN ), out = [];
			for ( let c = 0; c < NN; c ++ ) {

				if ( ! mask[ c ] || seen[ c ] ) continue;
				const st = [ c ], cells = [ c ];
				seen[ c ] = 1;
				while ( st.length ) {

					const q = st.pop(), i = q % N, j = ( q / N ) | 0;
					for ( let b = - 1; b <= 1; b ++ ) for ( let a = - 1; a <= 1; a ++ ) {

						const ii = i + a, jj = j + b;
						if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
						const w = jj * N + ii;
						if ( mask[ w ] && ! seen[ w ] ) { seen[ w ] = 1; st.push( w ); cells.push( w ); }

					}

				}
				out.push( cells );

			}
			return out;

		};
		const shape = cells => {

			const xs = cells.map( c => X0 + ( c % N + 0.5 ) * CELL ), zs = cells.map( c => Z0 + ( ( c / N ) | 0 ) * CELL + CELL / 2 );
			const mx = xs.reduce( ( a, b ) => a + b, 0 ) / xs.length, mz = zs.reduce( ( a, b ) => a + b, 0 ) / zs.length;
			let sxx = 0, szz = 0, sxz = 0;
			for ( let k = 0; k < xs.length; k ++ ) { const dx = xs[ k ] - mx, dz = zs[ k ] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
			const th = 0.5 * Math.atan2( 2 * sxz, sxx - szz ), ux = Math.cos( th ), uz = Math.sin( th );
			let u0 = Infinity, u1 = - Infinity, v0 = Infinity, v1 = - Infinity;
			for ( let k = 0; k < xs.length; k ++ ) { const dx = xs[ k ] - mx, dz = zs[ k ] - mz, u = dx * ux + dz * uz, v = - dx * uz + dz * ux; u0 = Math.min( u0, u ); u1 = Math.max( u1, u ); v0 = Math.min( v0, v ); v1 = Math.max( v1, v ); }
			return { mx: mx + ux * ( u0 + u1 ) / 2 - uz * ( v0 + v1 ) / 2, mz: mz + uz * ( u0 + u1 ) / 2 + ux * ( v0 + v1 ) / 2, L: u1 - u0 + CELL, W: v1 - v0 + CELL, th, area: cells.length * CELL * CELL };

		};
		for ( const cells of groups( up ) ) {

			if ( cells.length * CELL * CELL < 6 ) continue;
			const sh = shape( cells );
			const hs = cells.map( c => low6[ c ] - levelAt( X0 + ( c % N + 0.5 ) * CELL, Z0 + ( ( c / N ) | 0 ) * CELL + CELL / 2 ) );
			const fill = sh.area / ( sh.L * sh.W );
			raised.push( { kind: 'raised', x: r1( sh.mx ), z: r1( sh.mz ), L: r1( sh.L ), W: r1( sh.W ), th: Math.round( sh.th * 1000 ) / 1000, h: r2( quantile( hs, 0.7 ) ), fill: r2( fill ), area: r1( sh.area ) } );

		}
		const bm = new Uint8Array( NN );
		for ( let c = 0; c < NN; c ++ ) if ( objN[ c ] >= 1 && ! hi[ c ] && ! up[ c ] ) bm[ c ] = 1;
		for ( const cells of groups( bm ) ) {

			const sh = shape( cells );
			if ( sh.L < 1.4 || sh.L > 6 || sh.W > 1.3 || cells.length < 3 ) continue;
			const tops = cells.map( c => objTop[ c ] );
			raised.push( { kind: 'bench?', x: r1( sh.mx ), z: r1( sh.mz ), L: r1( sh.L ), W: r1( sh.W ), th: Math.round( sh.th * 1000 ) / 1000, h: r2( quantile( tops, 0.8 ) ) } );

		}
		if ( DEBUG ) for ( const r of raised ) log( JSON.stringify( r ) );
		log( 'raised features', raised.filter( r => r.kind === 'raised' ).length, 'bench candidates', raised.filter( r => r.kind !== 'raised' ).length );
		// the oval features of the terrace in front of the ExWi: ~10 x 3.5 m, 0.5 m high, elliptic (filling ~ pi/4 of their box)
		for ( const r of raised ) if ( r.kind === 'raised' && r.L >= 8 && r.L <= 13 && r.W >= 2.5 && r.W <= 4.6 && r.fill >= 0.5 && r.h >= 0.3 && r.h <= 0.8 ) ovals.push( [ r.x, r.z, r.L, r.W, r.th, r.h ] );
		// bench-like objects: long, narrow, seat to backrest height, not among the tables of the restaurant terrace
		for ( const r of raised ) if ( r.kind === 'bench?' && r.L >= 1.6 && r.L <= 5.5 && r.W >= 0.45 && r.W <= 1.0 && r.h >= 0.4 && r.h <= 0.95 && ! ( r.x > 14 && r.x < 50 && r.z > 278 && r.z < 312 ) ) objBenches.push( [ r.x, r.z, r2( r.th ), Math.min( 4, r.L ) ] );
		log( 'ovals', ovals.length, 'benches from the point cloud', objBenches.length );

	}
	// ---------------------------------------------------------------- the monument: returns well above the park within 4 m of the square's centre
	let monument = null;
	{

		const [ mx0, mz0 ] = MONUMENT, lv = levelAt( mx0, mz0 );
		let sx = 0, sz = 0, n = 0, top = - Infinity;
		const tall = [];
		for ( let p = 0; p < NP; p ++ ) {

			if ( C[ p ] === 3 || C[ p ] === 2 ) continue;
			const dx = X[ p ] - mx0, dz = Z[ p ] - mz0;
			if ( dx * dx + dz * dz > 16 || Y[ p ] < lv + 1.0 || Y[ p ] > lv + 12 ) continue;
			sx += X[ p ]; sz += Z[ p ]; n ++; tall.push( Y[ p ] - lv );
			if ( Y[ p ] > top ) top = Y[ p ];

		}
		if ( n >= 5 ) monument = { x: r1( sx / n ), z: r1( sz / n ), gy: r2( lv ), h: r2( quantile( tall, 0.98 ) ), n };
		log( 'monument', JSON.stringify( monument ) );

	}
	// ---------------------------------------------------------------- trees: the roof returns of the park count as ground
	const ground = new Float32Array( NN ).fill( NaN );
	for ( let c = 0; c < NN; c ++ ) {

		const i = c % N, j = ( c / N ) | 0;
		if ( park[ c ] ) ground[ c ] = levelAt( X0 + ( i + 0.5 ) * CELL, Z0 + ( j + 0.5 ) * CELL );
		else if ( gN[ c ] ) ground[ c ] = gS[ c ] / gN[ c ];

	}
	for ( let it = 0; it < 400; it ++ ) {

		let left = 0;
		const nx = ground.slice();
		for ( let j = 0; j < N; j ++ ) for ( let i = 0; i < N; i ++ ) {

			const c = j * N + i;
			if ( ground[ c ] === ground[ c ] ) continue;
			let s = 0, n = 0;
			if ( i > 0 && ground[ c - 1 ] === ground[ c - 1 ] ) { s += ground[ c - 1 ]; n ++; }
			if ( i < N - 1 && ground[ c + 1 ] === ground[ c + 1 ] ) { s += ground[ c + 1 ]; n ++; }
			if ( j > 0 && ground[ c - N ] === ground[ c - N ] ) { s += ground[ c - N ]; n ++; }
			if ( j < N - 1 && ground[ c + N ] === ground[ c + N ] ) { s += ground[ c + N ]; n ++; }
			if ( n ) nx[ c ] = s / n; else left ++;

		}
		ground.set( nx );
		if ( ! left ) break;

	}
	const groundAt = ( x, z ) => {

		const fi = ( x - X0 ) / CELL - 0.5, fj = ( z - Z0 ) / CELL - 0.5;
		const i = Math.max( 0, Math.min( N - 2, Math.floor( fi ) ) ), j = Math.max( 0, Math.min( N - 2, Math.floor( fj ) ) );
		const u = Math.min( 1, Math.max( 0, fi - i ) ), v = Math.min( 1, Math.max( 0, fj - j ) ), c = j * N + i;
		return ( ground[ c ] * ( 1 - u ) + ground[ c + 1 ] * u ) * ( 1 - v ) + ( ground[ c + N ] * ( 1 - u ) + ground[ c + N + 1 ] * u ) * v;

	};
	const C2 = Uint8Array.from( C ), gN2 = Uint16Array.from( gN ), bN2 = Uint16Array.from( n6 );
	for ( let p = 0; p < NP; p ++ ) {

		if ( C[ p ] !== 6 ) continue;
		const c = cellOf( X[ p ], Z[ p ] );
		if ( c >= 0 && park[ c ] && Y[ p ] < groundAt( X[ p ], Z[ p ] ) + 0.4 ) { C2[ p ] = 2; gN2[ c ] ++; bN2[ c ] --; }

	}
	const HAG = new Float32Array( NP );
	for ( let p = 0; p < NP; p ++ ) HAG[ p ] = Y[ p ] - groundAt( X[ p ], Z[ p ] );
	const { trees } = measureTrees( { N, CELL, x0: X0, z0: Z0, NP, X, Z, C: C2, HAG, cellOf, gN: gN2, allN, bN: bN2, ground: groundAt } );
	// the trees standing on the terrace (the others are in the pack already)
	let onPark = trees.filter( t => { const c = cellOf( t.x, t.z ); return c >= 0 && ext[ c ]; } );
	// the leaf-off crowns of the big trees on the lawn break up into several watershed basins: merge a crown into a taller neighbour
	// when it lies well inside the neighbour's reach and is nearly as tall (one crown with several leaders)
	{

		onPark.sort( ( p, q ) => q.h - p.h );
		const kept = [];
		for ( const t of onPark ) {

			const rt = Math.sqrt( t.a * t.b );
			let host = null;
			for ( const k of kept ) {

				const rk = Math.sqrt( k.a * k.b ), d = Math.hypot( k.x - t.x, k.z - t.z );
				if ( d < 0.75 * ( rk + rt ) && t.h > 0.72 * k.h && d < 6.5 ) { host = k; break; }

			}
			if ( ! host ) { kept.push( { ...t } ); continue; }
			// grow the host's crown to cover the merged one (as a circle; keeps the host's elongation)
			const d = Math.hypot( host.x - t.x, host.z - t.z ), need = d + 0.7 * rt, rh = Math.sqrt( host.a * host.b );
			if ( need > rh ) { const f = need / rh; host.a = r2( host.a * f ); host.b = r2( host.b * f ); }
			host.base = Math.min( host.base, t.base );

		}
		log( 'trees on the terrace', onPark.length, 'after merging split crowns', kept.length );
		onPark = kept;

	}
	log( 'trees', trees.length, 'on the terrace', onPark.length, 'evergreen', onPark.filter( t => t.ev ).length );
	// ---------------------------------------------------------------- output
	const runs = [];
	let jMin = N, jMax = - 1;
	for ( let j = 0; j < N; j ++ ) {

		const row = [];
		let i = 0;
		while ( i < N ) {

			if ( ! ext[ j * N + i ] ) { i ++; continue; }
			const i0 = i;
			while ( i < N && ext[ j * N + i ] ) i ++;
			row.push( i0, i - i0 );

		}
		if ( row.length ) { jMin = Math.min( jMin, j ); jMax = Math.max( jMax, j ); }
		runs.push( row );

	}
	// the level grid as 2 cm steps around LEVEL (Int8, base64), over the rows / columns of the mask
	const lv8 = new Int8Array( NG * NG );
	for ( let c = 0; c < NG * NG; c ++ ) lv8[ c ] = Math.max( - 127, Math.min( 127, Math.round( ( lvs[ c ] - LEVEL ) / 0.02 ) ) );
	const out = {
		note: 'swissSURFACE3D 2023 point cloud (c) swisstopo; OSM (c) OpenStreetMap contributors. Generated by tools/stage-schanze.mjs',
		x0: X0, z0: Z0, cell: CELL, n: N, level: LEVEL,
		mask: { j0: jMin, rows: runs.slice( jMin, jMax + 1 ) },
		grid: { g: G, n: NG, step: 0.02, data: Buffer.from( lv8.buffer ).toString( 'base64' ) },
		edges, layout, benches: benches.concat( objBenches ), monument, ovals,
		trees: onPark.map( t => [ t.x, t.z, t.gy, t.h, t.a, t.b, t.th, t.base, t.ev, t.col ] ),
	};
	fs.writeFileSync( OUT, JSON.stringify( out ) );
	log( 'wrote', OUT, ( fs.statSync( OUT ).size / 1024 ).toFixed( 0 ), 'KiB' );

}

main().catch( e => { console.error( e ); process.exit( 1 ); } );
