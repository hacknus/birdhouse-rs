// Stage 5: streets as real geometry (no map texture).
//   1. all road / path / plaza / park polygons are built with polygon booleans (Clipper) into one planar partition:
//      carriageways, sidewalks (the strip beside the road up to the facade), footpaths, plazas, parks ...
//   2. a smooth "street height field" is derived from the terrain under those polygons, so that roads are smooth and connect
//      at junctions; the terrain is carved to it (and raised 13 cm under sidewalks, which is what the bird collides with),
//   3. every polygon is triangulated (earcut), draped on the height field and coloured; kerbs, lane markings, zebra crossings,
//      rails are added as extra thin geometry.
import ClipperLib from 'clipper-lib';
import earcut from 'earcut';
import { R, RT, log } from './common.mjs';
import { STEP } from './stage-dtm.mjs';
import { fillRings } from './raster.mjs';

const SC = 100; // clipper units per metre
const KERB = 0.13;
const CELL = 200;

const COL = {
	asphalt: 0x5d6068, asphaltMinor: 0x6a6d74, service: 0x777a80, cobble: 0xb5a98f, cycleway: 0xa86a58, path: 0xcfc3a3, steps: 0xe0d8c4, track: 0xb49b72,
	sidewalk: 0xc9bfa9, kerb: 0xa39c8c, plaza: 0xcfc2a2, parking: 0x8f9298, marking: 0xe9e8e2, zebra: 0xecebe5, ballast: 0x8c867b, rail: 0x4d4a47,
	grass: 0x88ae64, park: 0x7ca45d, garden: 0x8eb468, forest: 0x5d8d4d, scrub: 0x6f9650, cemetery: 0x85a169, sand: 0xdccb95, pitch: 0x6ba960,
	playground: 0xcc9b7c, farmland: 0xc4c37d, rail_yard: 0x8d887d,
};
const VEHICLE = new Set( [ 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'road' ] );
const SIDEWALK_W = { primary: 2.6, secondary: 2.5, tertiary: 2.2, unclassified: 1.8, residential: 2.0, road: 1.6 };

// ---------------------------------------------------------------------------- clipper helpers
const path = flat => {

	const a = [];
	for ( let i = 0; i < flat.length; i += 2 ) a.push( { X: Math.round( flat[ i ] * SC ), Y: Math.round( flat[ i + 1 ] * SC ) } );
	return a;

};
const ringPath = pts => path( pts.flat ? pts.flat() : pts ); // [[x,z]...] or flat
const exec = ( type, subj, clip, fill = ClipperLib.PolyFillType.pftNonZero ) => {

	const c = new ClipperLib.Clipper();
	c.AddPaths( subj, ClipperLib.PolyType.ptSubject, true );
	if ( clip ) c.AddPaths( clip, ClipperLib.PolyType.ptClip, true );
	const out = new ClipperLib.Paths();
	c.Execute( type, out, fill, fill );
	return out;

};
const union = ( a, b ) => exec( ClipperLib.ClipType.ctUnion, a, b );
const diff = ( a, b ) => ( b && b.length ? exec( ClipperLib.ClipType.ctDifference, a, b ) : a );
const inter = ( a, b ) => exec( ClipperLib.ClipType.ctIntersection, a, b );
const simplify = a => ClipperLib.Clipper.SimplifyPolygons( a, ClipperLib.PolyFillType.pftNonZero );
function buffer( lines, half, endType = ClipperLib.EndType.etOpenRound ) {

	const co = new ClipperLib.ClipperOffset( 2, 0.04 * SC );
	for ( const l of lines ) if ( l.length >= 4 ) co.AddPath( path( l ), ClipperLib.JoinType.jtRound, endType );
	const out = new ClipperLib.Paths();
	co.Execute( out, half * SC );
	return out;

}
function offsetPolys( polys, d ) {

	const co = new ClipperLib.ClipperOffset( 2, 0.04 * SC );
	co.AddPaths( polys, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon );
	const out = new ClipperLib.Paths();
	co.Execute( out, d * SC );
	return out;

}
function toTree( paths ) {

	const c = new ClipperLib.Clipper();
	c.AddPaths( paths, ClipperLib.PolyType.ptSubject, true );
	const tree = new ClipperLib.PolyTree();
	c.Execute( ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero );
	return tree;

}
function* polygons( paths ) {

	const tree = toTree( paths );
	const stack = [ ...tree.Childs() ];
	while ( stack.length ) {

		const nd = stack.pop();
		const contour = nd.Contour();
		if ( ! nd.IsHole() ) yield { outer: contour, holes: nd.Childs().map( h => h.Contour() ) };
		for ( const h of nd.Childs() ) for ( const c of h.Childs() ) stack.push( c );

	}

}
const flatten = ( paths ) => paths.map( p => p.map( q => [ q.X / SC, q.Y / SC ] ) );

// ---------------------------------------------------------------------------- mesh builder
class Cells {

	constructor() {

		this.map = new Map();

	}

	get( x, z ) {

		const key = `${Math.floor( ( x + R ) / CELL )},${Math.floor( ( z + R ) / CELL )}`;
		let b = this.map.get( key );
		if ( ! b ) this.map.set( key, b = { key, pos: [], col: [], idx: [], v: new Map() } );
		return b;

	}

	vert( b, x, y, z, c ) {

		const k = `${Math.round( x * 100 )},${Math.round( y * 100 )},${Math.round( z * 100 )},${c}`;
		let i = b.v.get( k );
		if ( i === undefined ) {

			i = b.pos.length / 3;
			b.pos.push( x, y, z );
			b.col.push( ( c >> 16 ) & 255, ( c >> 8 ) & 255, c & 255 );
			b.v.set( k, i );

		}
		return i;

	}

	/** triangle with 3 points [x,y,z]; winding is fixed so that the face normal points along `up` (default +y) */
	tri( p0, p1, p2, c, nrm = null ) {

		const b = this.get( ( p0[ 0 ] + p1[ 0 ] + p2[ 0 ] ) / 3, ( p0[ 2 ] + p1[ 2 ] + p2[ 2 ] ) / 3 );
		const ux = p1[ 0 ] - p0[ 0 ], uy = p1[ 1 ] - p0[ 1 ], uz = p1[ 2 ] - p0[ 2 ], vx = p2[ 0 ] - p0[ 0 ], vy = p2[ 1 ] - p0[ 1 ], vz = p2[ 2 ] - p0[ 2 ];
		const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
		const want = nrm || [ 0, 1, 0 ];
		let a = p0, bb = p1, cc = p2;
		if ( nx * want[ 0 ] + ny * want[ 1 ] + nz * want[ 2 ] < 0 ) { bb = p2; cc = p1; }
		const i0 = this.vert( b, a[ 0 ], a[ 1 ], a[ 2 ], c ), i1 = this.vert( b, bb[ 0 ], bb[ 1 ], bb[ 2 ], c ), i2 = this.vert( b, cc[ 0 ], cc[ 1 ], cc[ 2 ], c );
		if ( i0 !== i1 && i1 !== i2 && i0 !== i2 ) b.idx.push( i0, i1, i2 );

	}

	quad( a, b, c, d, col, nrm ) {

		this.tri( a, b, c, col, nrm ); this.tri( a, c, d, col, nrm );

	}

}

// ---------------------------------------------------------------------------- polygon -> draped triangles
function densify( ring, maxLen ) {

	const out = [];
	for ( let i = 0; i < ring.length; i ++ ) {

		const a = ring[ i ], b = ring[ ( i + 1 ) % ring.length ];
		out.push( a );
		const l = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] );
		const k = Math.floor( l / maxLen );
		for ( let q = 1; q <= k; q ++ ) {

			const t = q / ( k + 1 );
			out.push( [ a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * t, a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * t ] );

		}

	}
	return out;

}

/** does the height field leave the bilinear fit of the tile's corners by more than FIT_TOL anywhere on its edges or in the middle? */
function rough( h, x0, z0, size ) {

	const x1 = x0 + size, z1 = z0 + size, xm = x0 + size / 2, zm = z0 + size / 2;
	const a = h( x0, z0 ), b = h( x1, z0 ), c = h( x0, z1 ), d = h( x1, z1 );
	if ( ! ( Number.isFinite( a ) && Number.isFinite( b ) && Number.isFinite( c ) && Number.isFinite( d ) ) ) return false;
	const q = ( u, v ) => ( a * ( 1 - u ) + b * u ) * ( 1 - v ) + ( c * ( 1 - u ) + d * u ) * v;
	// every terrain grid node inside the tile (2 m apart) against the flat fit of its corners
	const tol = fitTol( Math.hypot( xm, zm ) ), k = size / MIN_TILE;
	for ( let j = 0; j <= k; j ++ ) for ( let i = 0; i <= k; i ++ ) {

		if ( Math.abs( h( x0 + i * MIN_TILE, z0 + j * MIN_TILE ) - q( i / k, j / k ) ) > tol ) return true;

	}
	return false;

}

function triangulate( poly ) {

	const flat = [];
	const holeIdx = [];
	for ( const q of poly.outer ) flat.push( q.X / SC, q.Y / SC );
	for ( const h of poly.holes ) {

		holeIdx.push( flat.length / 2 );
		for ( const q of h ) flat.push( q.X / SC, q.Y / SC );

	}
	return { flat, tris: earcut( flat, holeIdx, 2 ) };

}

const TILE = 8, MIN_TILE = 2;
// allowed deviation of a flat tile from the height field: tight where the bird forages, loose in the far city
const fitTol = d => d < 150 ? 0.03 : d < 400 ? 0.08 : 0.3;
/**
 * Recursively cut polygons (Clipper paths) along an aligned grid until each piece fits in one TILE x TILE cell.
 * A piece is cut further (down to 2 m, the terrain grid) where a flat fit of its corners would leave the height field
 * by more than fitTol(distance from the birdhouse): steep valley sides and terraces, so the drawn ground is the ground the bird stands on.
 * `h(x, z)` is the draped height of the layer.
 */
function cutIntoTiles( paths, emit, h, x0 = - 2048, z0 = - 2048, size = 4096 ) {

	if ( ! paths.length ) return;
	if ( size <= MIN_TILE ) {

		// one terrain cell: cut it along the terrain mesh's own diagonal, so every piece lies exactly in one terrain triangle
		const P = ( x, z ) => ( { X: x * SC, Y: z * SC } ), x1 = x0 + size, z1 = z0 + size;
		for ( const tri of [ [ P( x0, z0 ), P( x1, z0 ), P( x0, z1 ) ], [ P( x1, z0 ), P( x1, z1 ), P( x0, z1 ) ] ] ) {

			const piece = inter( paths, [ tri ] );
			if ( piece.length ) emit( piece );

		}
		return;

	}
	if ( size <= TILE && ! rough( h, x0, z0, size ) ) { emit( paths ); return; }
	const half = size / 2;
	// bounding box of the paths: skip empty halves cheaply
	let minx = Infinity, maxx = - Infinity, minz = Infinity, maxz = - Infinity;
	for ( const p of paths ) for ( const q of p ) {

		if ( q.X < minx ) minx = q.X; if ( q.X > maxx ) maxx = q.X;
		if ( q.Y < minz ) minz = q.Y; if ( q.Y > maxz ) maxz = q.Y;

	}
	const rect = ( ax, az, bx, bz ) => [ [ { X: ax * SC, Y: az * SC }, { X: bx * SC, Y: az * SC }, { X: bx * SC, Y: bz * SC }, { X: ax * SC, Y: bz * SC } ] ];
	for ( const [ ax, az ] of [ [ x0, z0 ], [ x0 + half, z0 ], [ x0, z0 + half ], [ x0 + half, z0 + half ] ] ) {

		if ( maxx < ax * SC || minx > ( ax + half ) * SC || maxz < az * SC || minz > ( az + half ) * SC ) continue;
		const inside = minx >= ax * SC && maxx <= ( ax + half ) * SC && minz >= az * SC && maxz <= ( az + half ) * SC;
		cutIntoTiles( inside ? paths : inter( paths, rect( ax, az, ax + half, az + half ) ), emit, h, ax, az, half );

	}

}

// ---------------------------------------------------------------------------- main
export function buildStreets( { osm, near, bedY, k, waterDepth } ) {

	const t0 = Date.now();
	const n = near.n;
	const box = [ [ - R - 10, - R - 10 ], [ R + 10, - R - 10 ], [ R + 10, R + 10 ], [ - R - 10, R + 10 ] ].map( p => ( { X: p[ 0 ] * SC, Y: p[ 1 ] * SC } ) );
	const clipBox = a => inter( a, [ box ] );

	// ---- footprints
	const foot = simplify( osm.footprints.map( f => path( f ) ) );
	// building proximity (to decide where roads have pavements)
	const nearHash = new Set();
	for ( const f of osm.footprints ) for ( let i = 0; i < f.length; i += 2 ) nearHash.add( `${Math.floor( f[ i ] / 25 )},${Math.floor( f[ i + 1 ] / 25 )}` );
	const nearBuilding = ( x, z ) => {

		const cx = Math.floor( x / 25 ), cz = Math.floor( z / 25 );
		for ( let dz = - 1; dz <= 1; dz ++ ) for ( let dx = - 1; dx <= 1; dx ++ ) if ( nearHash.has( `${cx + dx},${cz + dz}` ) ) return true;
		return false;

	};

	// ---- carriageways
	const roads = osm.roads.filter( r => ! r.bridge && r.pts.length >= 4 );
	const veh = roads.filter( r => VEHICLE.has( r.k ) );
	const byWidth = ( list, f ) => {

		const g = new Map();
		for ( const r of list ) {

			const w = Math.round( f( r ) * 4 ) / 4;
			if ( ! g.has( w ) ) g.set( w, [] );
			g.get( w ).push( r.pts );

		}
		return g;

	};
	const bufferGroups = ( list, f ) => {

		let all = [];
		for ( const [ w, lines ] of byWidth( list, f ) ) all = all.concat( buffer( lines, w / 2 ) );
		return all;

	};
	const asphaltRoads = veh.filter( r => ! [ 'living_street' ].includes( r.k ) && r.surface !== 'cobblestone' && r.surface !== 'sett' && r.surface !== 'paving_stones' );
	const cobbleRoads = veh.filter( r => ! asphaltRoads.includes( r ) );
	const serviceRoads = asphaltRoads.filter( r => r.k === 'service' );
	const mainRoads = asphaltRoads.filter( r => r.k !== 'service' );
	const Rmain = union( bufferGroups( mainRoads, r => r.w ), null );
	const Rserv = union( bufferGroups( serviceRoads, r => r.w ), null );
	const Rcob = union( bufferGroups( cobbleRoads, r => r.w ), null );
	const Rall = simplify( union( union( Rmain, Rserv ), Rcob ) );
	log( `streets: ${veh.length} vehicle ways -> ${Rall.length} road polygons` );

	// ---- sidewalks
	const swWays = veh.filter( r => {

		if ( r.sidewalk === 'no' || r.sidewalk === 'none' || r.sidewalk === 'separate' ) return false;
		if ( ! SIDEWALK_W[ r.k ] ) return /^(both|left|right|yes)$/.test( r.sidewalk );
		if ( /^(both|left|right|yes)$/.test( r.sidewalk ) ) return true;
		let hits = 0, tot = 0;
		for ( let i = 0; i < r.pts.length; i += 2 ) { tot ++; if ( nearBuilding( r.pts[ i ], r.pts[ i + 1 ] ) ) hits ++; }
		return hits / tot > 0.3;

	} );
	const swWidth = r => r.w / 2 + ( SIDEWALK_W[ r.k ] || 1.8 );
	const Sstrip = union( bufferGroups( swWays, r => swWidth( r ) * 2 ), null );
	const gapWays = swWays.filter( r => [ 'primary', 'secondary', 'tertiary', 'residential', 'unclassified' ].includes( r.k ) );
	const Gnear = bufferGroups( gapWays, r => r.w + 10 );
	const Gfoot = offsetPolys( foot, 3 );
	const Sgap = inter( Gnear, Gfoot );
	// separately mapped sidewalks
	const sidewalkWays = roads.filter( r => r.footway === 'sidewalk' );
	const Sways = bufferGroups( sidewalkWays, r => Math.max( 1.6, r.w ) );
	let S = simplify( union( union( Sstrip, Sgap ), Sways ) );
	S = diff( diff( S, Rall ), foot );

	// ---- paths, plazas, parking, rails
	const pedKinds = { footway: 'path', path: 'path', steps: 'steps', pedestrian: 'cobble', cycleway: 'cycleway', track: 'track', bridleway: 'track' };
	const pedRoads = roads.filter( r => pedKinds[ r.k ] && r.footway !== 'sidewalk' );
	const layers = []; // [colour, polygons, y offset]
	const occupied = union( union( Rall, S ), foot );
	// overlapping layers (a path across a park...) are separated by small height offsets instead of by more booleans
	const addLayer = ( name, polys, off ) => {

		const p = clipBox( simplify( diff( polys, occupied ) ) );
		if ( ! p.length ) return;
		layers.push( { name, polys: p, off } );
		log( `  layer ${name}: ${p.length} polygons` );

	};
	const pedGroups = {};
	for ( const r of pedRoads ) ( pedGroups[ pedKinds[ r.k ] ] = pedGroups[ pedKinds[ r.k ] ] || [] ).push( r );
	const areaKinds = ( kind ) => osm.areas.filter( a => a.k === kind );
	const areaPolys = ( kind ) => {

		let all = [];
		for ( const a of areaKinds( kind ) ) {

			const rings = a.rings.map( r => path( r.pts ) );
			all = all.concat( exec( ClipperLib.ClipType.ctUnion, rings, null, ClipperLib.PolyFillType.pftEvenOdd ) );

		}
		return simplify( all );

	};
	// roads themselves
	layers.push( { name: 'asphalt', polys: clipBox( Rmain ), off: 0 } );
	layers.push( { name: 'service', polys: clipBox( diff( Rserv, Rmain ) ), off: 0 } );
	layers.push( { name: 'cobble', polys: clipBox( diff( diff( Rcob, Rmain ), Rserv ) ), off: 0 } );
	layers.push( { name: 'sidewalk', polys: clipBox( S ), off: KERB } );
	for ( const [ kind, list ] of Object.entries( pedGroups ) ) addLayer( kind, bufferGroups( list, r => Math.max( 1.2, r.w ) ), 0.02 );
	addLayer( 'plaza', areaPolys( 'plaza' ), 0.01 );
	addLayer( 'parking', areaPolys( 'parking' ), 0.01 );
	addLayer( 'rail_yard', areaPolys( 'rail_yard' ), 0.03 );
	// rails: ballast under non-tram tracks
	const rails = osm.rails.filter( r => ! r.bridge && r.pts.length >= 4 );
	const ballastWays = rails.filter( r => r.k === 'rail' || r.k === 'light_rail' || r.k === 'narrow_gauge' );
	const ballast = ballastWays.length ? bufferGroups( ballastWays, () => 3.8 ) : [];
	if ( ballast.length ) addLayer( 'ballast', ballast, 0.05 );
	const landOrder = [ 'sand', 'pitch', 'playground', 'cemetery', 'garden', 'park', 'scrub', 'forest', 'grass', 'farmland' ];
	// a track always lies on its ballast bed, also where a grass or scrub area is mapped across the railway (the trains' rails sit on it)
	landOrder.forEach( ( kind, rank ) => addLayer( kind, diff( areaPolys( kind ), ballast ), 0.05 + rank * 0.004 ) );
	log( `streets: polygon layers done (${Date.now() - t0} ms)` );

	// ---- street height field: smooth terrain under every paved polygon
	const half = RT, step = STEP;
	const paved = new Uint8Array( n * n );
	const pavedPolys = layers.filter( l => [ 'asphalt', 'service', 'cobble', 'sidewalk', 'path', 'steps', 'cycleway', 'track', 'plaza', 'parking' ].includes( l.name ) );
	for ( const l of pavedPolys ) fillRings( flatten( l.polys ), n, half, step, q => { paved[ q ] = 1; } );
	const valid = new Uint8Array( n * n );
	const DIL = 2;
	for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

		if ( ! paved[ j * n + i ] ) continue;
		for ( let dj = - DIL; dj <= DIL; dj ++ ) for ( let di = - DIL; di <= DIL; di ++ ) {

			const ii = i + di, jj = j + dj;
			if ( ii >= 0 && jj >= 0 && ii < n && jj < n ) valid[ jj * n + ii ] = 1;

		}

	}
	let hr = new Float32Array( n * n );
	for ( let q = 0; q < hr.length; q ++ ) hr[ q ] = bedY[ q ];
	const RAD = 2, PASSES = 5;
	for ( let pass = 0; pass < PASSES; pass ++ ) {

		const sv = new Float32Array( n * n ), sc = new Float32Array( n * n );
		for ( let j = 0; j < n; j ++ ) {

			const row = j * n;
			for ( let i = 0; i < n; i ++ ) {

				let s = 0, c = 0;
				for ( let d = Math.max( 0, i - RAD ), e = Math.min( n - 1, i + RAD ); d <= e; d ++ ) if ( valid[ row + d ] ) { s += hr[ row + d ]; c ++; }
				sv[ row + i ] = s; sc[ row + i ] = c;

			}

		}
		const next = new Float32Array( hr );
		for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

			const q = j * n + i;
			if ( ! valid[ q ] ) continue;
			let s = 0, c = 0;
			for ( let d = Math.max( 0, j - RAD ), e = Math.min( n - 1, j + RAD ); d <= e; d ++ ) { s += sv[ d * n + i ]; c += sc[ d * n + i ]; }
			if ( c > 0.5 ) next[ q ] = s / c;

		}
		hr = next;

	}
	const sidewalkCover = new Float32Array( n * n );
	{

		// coverage of each terrain cell by sidewalk polygons (4 x 4 sub samples)
		const sub = 4, sn = ( n - 1 ) * sub + 1, ss = step / sub;
		const mask = new Uint8Array( sn * sn );
		fillRings( flatten( clipBox( S ) ), sn, half, ss, q => { mask[ q ] = 1; } );
		for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

			let c = 0, t = 0;
			for ( let dj = - 2; dj < 2; dj ++ ) for ( let di = - 2; di < 2; di ++ ) {

				const ii = i * sub + di, jj = j * sub + dj;
				if ( ii < 0 || jj < 0 || ii >= sn || jj >= sn ) continue;
				t ++; if ( mask[ jj * sn + ii ] ) c ++;

			}
			sidewalkCover[ j * n + i ] = t ? c / t : 0;

		}

	}
	// final terrain: carved to the street field under paved polygons, +KERB where sidewalk covers
	const terrainOut = Float32Array.from( bedY );
	let carved = 0;
	for ( let q = 0; q < terrainOut.length; q ++ ) {

		if ( ! paved[ q ] && sidewalkCover[ q ] < 0.2 ) continue;
		if ( waterDepth( q ) > 0.05 ) continue;
		terrainOut[ q ] = hr[ q ] + KERB * Math.min( 1, Math.max( 0, ( sidewalkCover[ q ] - 0.2 ) / 0.5 ) );
		carved ++;

	}
	// shoulders: terrain right beside a paved polygon may not rise above it (it would poke through the street edge as a saw tooth)
	{

		const ring = new Uint8Array( n * n );
		for ( let j = 1; j < n - 1; j ++ ) for ( let i = 1; i < n - 1; i ++ ) {

			const q = j * n + i;
			if ( paved[ q ] ) continue;
			let near = 0;
			for ( let dj = - 2; dj <= 2 && ! near; dj ++ ) for ( let di = - 2; di <= 2; di ++ ) {

				const m = ( j + dj ) * n + i + di;
				if ( ! paved[ m ] ) continue;
				const d = Math.max( Math.abs( di ), Math.abs( dj ) );
				if ( ! near || d < near ) near = d;

			}
			if ( near ) ring[ q ] = near;

		}
		for ( let q = 0; q < ring.length; q ++ ) {

			if ( ! ring[ q ] || sidewalkCover[ q ] >= 0.2 || waterDepth( q ) > 0.05 ) continue;
			terrainOut[ q ] = Math.min( terrainOut[ q ], hr[ q ] + ( ring[ q ] === 1 ? - 0.03 : 0.35 ) );

		}

	}
	log( `streets: height field carved on ${carved} terrain cells` );

	const sample = ( arr, x, z ) => {

		const fx = Math.min( n - 1.001, Math.max( 0, ( x + half ) / step ) ), fz = Math.min( n - 1.001, Math.max( 0, ( z + half ) / step ) );
		const i = Math.floor( fx ), j = Math.floor( fz ), a = fx - i, b = fz - j;
		// the terrain mesh splits every 2 m cell along its anti-diagonal (a,c,b / b,c,d): sample exactly that surface
		const h00 = arr[ j * n + i ], h10 = arr[ j * n + i + 1 ], h01 = arr[ ( j + 1 ) * n + i ], h11 = arr[ ( j + 1 ) * n + i + 1 ];
		return a + b <= 1 ? h00 + ( h10 - h00 ) * a + ( h01 - h00 ) * b : h11 + ( h01 - h11 ) * ( 1 - a ) + ( h10 - h11 ) * ( 1 - b );

	};
	const hStreet = ( x, z ) => sample( hr, x, z );
	const hGround = ( x, z ) => sample( terrainOut, x, z );

	// ---- triangles
	const cells = new Cells();
	const colorOf = name => COL[ { asphalt: 'asphalt', service: 'service', cobble: 'cobble', sidewalk: 'sidewalk', path: 'path', steps: 'steps', cycleway: 'cycleway', track: 'track', plaza: 'plaza', parking: 'parking', rail_yard: 'rail_yard', ballast: 'ballast' }[ name ] || name ];
	const onStreet = new Set( [ 'asphalt', 'service', 'cobble', 'sidewalk', 'path', 'steps', 'cycleway', 'track', 'plaza', 'parking' ] );
	let triCount = 0;
	// top of the drawn street / park / grass surface at every terrain grid node (rasterised from the triangles that are emitted)
	const topY = new Float32Array( n * n ).fill( - Infinity );
	const raster = ( A, B, C ) => {

		const minI = Math.max( 0, Math.ceil( ( Math.min( A[ 0 ], B[ 0 ], C[ 0 ] ) + half ) / step ) ), maxI = Math.min( n - 1, Math.floor( ( Math.max( A[ 0 ], B[ 0 ], C[ 0 ] ) + half ) / step ) );
		const minJ = Math.max( 0, Math.ceil( ( Math.min( A[ 2 ], B[ 2 ], C[ 2 ] ) + half ) / step ) ), maxJ = Math.min( n - 1, Math.floor( ( Math.max( A[ 2 ], B[ 2 ], C[ 2 ] ) + half ) / step ) );
		if ( minI > maxI || minJ > maxJ ) return;
		const d = ( B[ 2 ] - C[ 2 ] ) * ( A[ 0 ] - C[ 0 ] ) + ( C[ 0 ] - B[ 0 ] ) * ( A[ 2 ] - C[ 2 ] );
		if ( Math.abs( d ) < 1e-9 ) return;
		for ( let j = minJ; j <= maxJ; j ++ ) for ( let i = minI; i <= maxI; i ++ ) {

			const x = - half + i * step, z = - half + j * step;
			const u = ( ( B[ 2 ] - C[ 2 ] ) * ( x - C[ 0 ] ) + ( C[ 0 ] - B[ 0 ] ) * ( z - C[ 2 ] ) ) / d;
			const v = ( ( C[ 2 ] - A[ 2 ] ) * ( x - C[ 0 ] ) + ( A[ 0 ] - C[ 0 ] ) * ( z - C[ 2 ] ) ) / d;
			if ( u < - 1e-6 || v < - 1e-6 || u + v > 1 + 1e-6 ) continue;
			const y = u * A[ 1 ] + v * B[ 1 ] + ( 1 - u - v ) * C[ 1 ];
			if ( y > topY[ j * n + i ] ) topY[ j * n + i ] = y;

		}

	};
	for ( const l of layers ) {

		const col = colorOf( l.name );
		const street = onStreet.has( l.name );
		const h = ( x, z ) => ( street ? hStreet( x, z ) : hGround( x, z ) ) + ( l.name === 'sidewalk' ? KERB : l.off );
		log( `  meshing ${l.name} (${Date.now() - t0} ms)` );
		cutIntoTiles( l.polys, piece => {

			for ( const poly of polygons( piece ) ) {

				const { flat, tris } = triangulate( poly );
				const p = q => [ flat[ q * 2 ], h( flat[ q * 2 ], flat[ q * 2 + 1 ] ), flat[ q * 2 + 1 ] ];
				for ( let i = 0; i < tris.length; i += 3 ) {

					const a = tris[ i ], b = tris[ i + 1 ], c = tris[ i + 2 ];
					const cx = ( flat[ a * 2 ] + flat[ b * 2 ] + flat[ c * 2 ] ) / 3, cz = ( flat[ a * 2 + 1 ] + flat[ b * 2 + 1 ] + flat[ c * 2 + 1 ] ) / 3;
					if ( Math.abs( cx ) > R + 8 || Math.abs( cz ) > R + 8 ) continue;
					if ( waterDepth( Math.round( ( cz + half ) / step ) * n + Math.round( ( cx + half ) / step ) ) > 0.2 ) continue;
					const A = p( a ), B = p( b ), C = p( c );
					cells.tri( A, B, C, col );
					raster( A, B, C );
					triCount ++;

				}

			}

		}, h );

	}
	// ---- kerbs: edges of sidewalk polygons that lie on a road boundary
	const roadEdges = new Map(); // spatial hash of road boundary segments
	const eh = ( x, z ) => `${Math.floor( x / 8 )},${Math.floor( z / 8 )}`;
	const rr = flatten( Rall );
	for ( const ring of rr ) for ( let i = 0; i < ring.length; i ++ ) {

		const a = ring[ i ], b = ring[ ( i + 1 ) % ring.length ];
		for ( let cx = Math.floor( Math.min( a[ 0 ], b[ 0 ] ) / 8 ); cx <= Math.floor( Math.max( a[ 0 ], b[ 0 ] ) / 8 ); cx ++ ) for ( let cz = Math.floor( Math.min( a[ 1 ], b[ 1 ] ) / 8 ); cz <= Math.floor( Math.max( a[ 1 ], b[ 1 ] ) / 8 ); cz ++ ) {

			const key = `${cx},${cz}`;
			if ( ! roadEdges.has( key ) ) roadEdges.set( key, [] );
			roadEdges.get( key ).push( [ a, b ] );

		}

	}
	const distToRoad = ( x, z ) => {

		let best = 1e9;
		const l = roadEdges.get( eh( x, z ) );
		if ( ! l ) return best;
		for ( const [ a, b ] of l ) {

			const dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ], L2 = dx * dx + dz * dz;
			const t = L2 ? Math.max( 0, Math.min( 1, ( ( x - a[ 0 ] ) * dx + ( z - a[ 1 ] ) * dz ) / L2 ) ) : 0;
			const d = Math.hypot( x - ( a[ 0 ] + dx * t ), z - ( a[ 1 ] + dz * t ) );
			if ( d < best ) best = d;

		}
		return best;

	};
	let kerbs = 0;
	const swLayer = layers.find( l => l.name === 'sidewalk' );
	if ( swLayer ) for ( const ring of flatten( swLayer.polys ) ) {

		for ( let i = 0; i < ring.length; i ++ ) {

			const a = ring[ i ], b = ring[ ( i + 1 ) % ring.length ];
			const len = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] );
			if ( len < 0.05 ) continue;
			const segs = Math.max( 1, Math.ceil( len / 4 ) );
			for ( let s = 0; s < segs; s ++ ) {

				const t0 = s / segs, t1 = ( s + 1 ) / segs;
				const x0 = a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * t0, z0 = a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * t0, x1 = a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * t1, z1 = a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * t1;
				if ( distToRoad( ( x0 + x1 ) / 2, ( z0 + z1 ) / 2 ) > 0.06 || distToRoad( x0, z0 ) > 0.06 || distToRoad( x1, z1 ) > 0.06 ) continue;
				const y0 = hStreet( x0, z0 ), y1 = hStreet( x1, z1 );
				// the sidewalk polygon is wound with its fill on the left in clipper space; the kerb faces the road, i.e. to the right
				const dx = ( x1 - x0 ) / ( len / segs ), dz = ( z1 - z0 ) / ( len / segs );
				const nrm = [ dz, 0, - dx ];
				cells.quad( [ x0, y0, z0 ], [ x1, y1, z1 ], [ x1, y1 + KERB, z1 ], [ x0, y0 + KERB, z0 ], COL.kerb, nrm );
				kerbs ++;

			}

		}

	}
	// ---- markings: dashed centre lines, zebra crossings
	const degree = new Map();
	const nk = ( x, z ) => `${Math.round( x )},${Math.round( z )}`;
	for ( const r of veh ) for ( const idx of [ 0, r.pts.length - 2 ] ) degree.set( nk( r.pts[ idx ], r.pts[ idx + 1 ] ), ( degree.get( nk( r.pts[ idx ], r.pts[ idx + 1 ] ) ) || 0 ) + 1 );
	const nearJunction = ( x, z ) => {

		for ( let dz = - 1; dz <= 1; dz ++ ) for ( let dx = - 1; dx <= 1; dx ++ ) if ( ( degree.get( nk( x + dx * 8, z + dz * 8 ) ) || 0 ) >= 3 ) return true;
		return false;

	};
	let dashes = 0;
	const lineQuad = ( x0, z0, x1, z1, hw, off, col ) => {

		const dx = x1 - x0, dz = z1 - z0, l = Math.hypot( dx, dz );
		if ( l < 0.05 ) return;
		const nx = - dz / l * hw, nz = dx / l * hw;
		const p = ( x, z ) => [ x, hStreet( x, z ) + off, z ];
		cells.quad( p( x0 + nx, z0 + nz ), p( x1 + nx, z1 + nz ), p( x1 - nx, z1 - nz ), p( x0 - nx, z0 - nz ), col );

	};
	for ( const r of veh ) {

		if ( r.oneway && r.w < 6.5 ) continue;
		if ( r.w < 5.4 || [ 'service', 'living_street' ].includes( r.k ) ) continue;
		let dist = 0;
		for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

			const x0 = r.pts[ i ], z0 = r.pts[ i + 1 ], x1 = r.pts[ i + 2 ], z1 = r.pts[ i + 3 ];
			const l = Math.hypot( x1 - x0, z1 - z0 );
			for ( let t = 0; t < l; ) {

				const phase = ( dist + t ) % 9;
				const seg = phase < 3 ? Math.min( 3 - phase, l - t ) : Math.min( 9 - phase, l - t );
				if ( phase < 3 ) {

					const ax = x0 + ( x1 - x0 ) * t / l, az = z0 + ( z1 - z0 ) * t / l, bx = x0 + ( x1 - x0 ) * ( t + seg ) / l, bz = z0 + ( z1 - z0 ) * ( t + seg ) / l;
					if ( ! nearJunction( ax, az ) && Math.abs( ax ) < R && Math.abs( az ) < R ) { lineQuad( ax, az, bx, bz, 0.06, 0.012, COL.marking ); dashes ++; }

				}
				t += Math.max( seg, 0.01 );

			}
			dist += l;

		}

	}
	let zebras = 0;
	{

		// nearest vehicle road segment to each crossing node
		const segHash = new Map();
		for ( const r of veh ) for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

			const key = `${Math.floor( r.pts[ i ] / 20 )},${Math.floor( r.pts[ i + 1 ] / 20 )}`;
			if ( ! segHash.has( key ) ) segHash.set( key, [] );
			segHash.get( key ).push( [ r.pts[ i ], r.pts[ i + 1 ], r.pts[ i + 2 ], r.pts[ i + 3 ], r.w ] );

		}
		for ( const [ cx, cz ] of osm.crossings ) {

			let best = null, bd = 7;
			for ( let dz = - 1; dz <= 1; dz ++ ) for ( let dx = - 1; dx <= 1; dx ++ ) for ( const s of segHash.get( `${Math.floor( cx / 20 ) + dx},${Math.floor( cz / 20 ) + dz}` ) || [] ) {

				const ex = s[ 2 ] - s[ 0 ], ez = s[ 3 ] - s[ 1 ], L2 = ex * ex + ez * ez;
				const t = L2 ? Math.max( 0, Math.min( 1, ( ( cx - s[ 0 ] ) * ex + ( cz - s[ 1 ] ) * ez ) / L2 ) ) : 0;
				const d = Math.hypot( cx - ( s[ 0 ] + ex * t ), cz - ( s[ 1 ] + ez * t ) );
				if ( d < bd ) { bd = d; best = { tx: ex / Math.sqrt( L2 ), tz: ez / Math.sqrt( L2 ), w: s[ 4 ], px: s[ 0 ] + ex * t, pz: s[ 1 ] + ez * t }; }

			}
			if ( ! best || Math.abs( cx ) > R || Math.abs( cz ) > R ) continue;
			const { tx, tz, w, px, pz } = best;
			const nx = - tz, nz = tx; // across the road
			const bars = Math.max( 3, Math.floor( w / 1.0 ) );
			for ( let b = 0; b < bars; b ++ ) {

				const s = ( b - ( bars - 1 ) / 2 ) * ( w / bars );
				const mx = px + nx * s, mz = pz + nz * s;
				lineQuad( mx - tx * 1.5, mz - tz * 1.5, mx + tx * 1.5, mz + tz * 1.5, 0.25, 0.012, COL.zebra );

			}
			zebras ++;

		}

	}
	// ---- rails: two thin rail strips along every track (flat quads)
	let railQuads = 0;
	for ( const r of rails ) {

		if ( r.k === 'platform' ) continue;
		const tram = r.k === 'tram';
		for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

			const x0 = r.pts[ i ], z0 = r.pts[ i + 1 ], x1 = r.pts[ i + 2 ], z1 = r.pts[ i + 3 ];
			const l = Math.hypot( x1 - x0, z1 - z0 );
			if ( l < 0.1 || Math.abs( x0 ) > R || Math.abs( z0 ) > R ) continue;
			const nx = - ( z1 - z0 ) / l * 0.7175, nz = ( x1 - x0 ) / l * 0.7175;
			const base = tram ? 0.02 : 0.1;
			const hh = tram ? hStreet : hGround;
			for ( const sgn of [ - 1, 1 ] ) {

				const ax = x0 + nx * sgn, az = z0 + nz * sgn, bx = x1 + nx * sgn, bz = z1 + nz * sgn;
				const ex = - ( z1 - z0 ) / l * 0.04, ez = ( x1 - x0 ) / l * 0.04;
				const P = ( x, z ) => [ x, ( Number.isFinite( hh( x, z ) ) ? hh( x, z ) : 0 ) + base, z ];
				cells.quad( P( ax + ex, az + ez ), P( bx + ex, bz + ez ), P( bx - ex, bz - ez ), P( ax - ex, az - ez ), COL.rail );
				railQuads ++;

			}

		}

	}
	// ---- ground class raster for gameplay (food spawning etc.): ids as GROUND_CLASS in src/ground.js
	const gclass = new Uint8Array( n * n );
	const CLS = { forest: 3, scrub: 3, grass: 1, farmland: 1, pitch: 1, park: 2, garden: 2, cemetery: 2, sand: 8, playground: 8, rail_yard: 8, ballast: 8, parking: 5, asphalt: 5, service: 5, cobble: 5, sidewalk: 7, path: 6, steps: 6, cycleway: 6, track: 6, plaza: 7 };
	for ( const l of layers ) fillRings( flatten( l.polys ), n, half, step, q => { gclass[ q ] = CLS[ l.name ] || 0; } );
	fillRings( foot.map( p => p.map( q => [ q.X / SC, q.Y / SC ] ) ), n, half, step, q => { gclass[ q ] = 9; } );
	// ---- how far the drawn ground lies above the terrain grid at every node: baked into the walkable surface, so the bird stands on
	// what is drawn (heightAt in terrain.js).
	// visible surface minus terrain grid: the drawn layer where there is one, else the terrain mesh, which is drawn 4 cm below the grid
	const surfOff = new Float32Array( n * n );
	for ( let q = 0; q < surfOff.length; q ++ ) surfOff[ q ] = topY[ q ] > - Infinity ? Math.max( topY[ q ] - terrainOut[ q ], - 0.04 ) : - 0.04;
	log( `streets: ${triCount} surface triangles, ${kerbs} kerb segments, ${dashes} dashes, ${zebras} zebra crossings, ${railQuads} rail quads (${Date.now() - t0} ms)` );

	return { hr, terrainOut, cells, gclass, paved, surfOff };

}
