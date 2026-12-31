// Builds the "city pack" used by the game: accurate geometry derived from open data.
//   terrain      swissALTI3D (2 m DTM)
//   buildings    swissBUILDINGS3D (roof / wall geometry, per-building ids, eave heights)
//   trees        swissSURFACE3D LiDAR canopy model + OpenStreetMap trees
//   bridges      OSM bridge ways + LiDAR deck heights
//   ground       OSM landuse / roads / paths / water / rails (drawn at runtime)
// Usage: node tools/build-city.mjs     (CITY_RADIUS=650 by default; downloads are cached in .cache/)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { OUT, R, RT, FAR, HOUSE, frame, log } from './common.mjs';
import { buildDtmGrids, STEP, FAR_STEP } from './stage-dtm.mjs';
import { buildFar } from './stage-far.mjs';
import { buildWater } from './stage-water.mjs';
import { loadBuildings, calibrateVertical } from './stage-buildings.mjs';
import { loadOsm, processOsm } from './stage-osm.mjs';
import { loadDsmGrid, detectTrees, bridgeCorridors } from './stage-dsm.mjs';
import { packBuildings } from './stage-pack.mjs';
import { applyLandmarks } from './landmarks.mjs';
import { sampleRoofColours } from './stage-ortho.mjs';
import { buildStreets } from './stage-streets.mjs';
import { classifyBridges, buildDecks } from './stage-bridges.mjs';

const t0 = Date.now();
const dtm = await buildDtmGrids();
const buildings = await loadBuildings();
const k = calibrateVertical( buildings );

const far = await buildFar();
const wat = buildWater( dtm.near, RT, far.waterPolys );
const n = dtm.near.n;
const osm = processOsm( await loadOsm() );
const bedY = new Float32Array( n * n ); // river beds carved, local y
for ( let i = 0; i < bedY.length; i ++ ) bedY[ i ] = wat.bed[ i ] + k;
const waterDepthAt = q => Number.isNaN( wat.level[ q ] ) ? 0 : wat.level[ q ] - wat.bed[ q ];
const grid = await loadDsmGrid( dtm.mosaic, k );
{

	// bridge classification needs the terrain / water surface before the streets are carved
	const sy0 = Float32Array.from( bedY );
	for ( let i = 0; i < sy0.length; i ++ ) if ( ! Number.isNaN( wat.level[ i ] ) ) sy0[ i ] = Math.max( sy0[ i ], wat.level[ i ] + k );
	const at0 = ( x, z ) => {

		const fx = ( x + RT ) / STEP, fz = ( z + RT ) / STEP;
		const i = Math.min( n - 2, Math.max( 0, Math.floor( fx ) ) ), j = Math.min( n - 2, Math.max( 0, Math.floor( fz ) ) );
		const a = fx - i, b = fz - j;
		return ( sy0[ j * n + i ] * ( 1 - a ) + sy0[ j * n + i + 1 ] * a ) * ( 1 - b ) + ( sy0[ ( j + 1 ) * n + i ] * ( 1 - a ) + sy0[ ( j + 1 ) * n + i + 1 ] * a ) * b;

	};
	classifyBridges( osm, grid, at0 );

}
// streets: smooth street height field (terrain is carved to it) + all street geometry
const streets = buildStreets( { osm, near: dtm.near, bedY, k, waterDepth: waterDepthAt } );
const ty = streets.terrainOut; // final terrain (streets carved), local y
const sy = new Float32Array( n * n ); // walkable / visible surface: terrain or water level
for ( let i = 0; i < ty.length; i ++ ) sy[ i ] = Number.isNaN( wat.level[ i ] ) ? ty[ i ] : Math.max( ty[ i ], wat.level[ i ] + k );
const terrainY = ( x, z ) => {

	const fx = ( x + RT ) / STEP, fz = ( z + RT ) / STEP;
	const i = Math.min( n - 2, Math.max( 0, Math.floor( fx ) ) ), j = Math.min( n - 2, Math.max( 0, Math.floor( fz ) ) );
	const a = fx - i, b = fz - j;
	return ( sy[ j * n + i ] * ( 1 - a ) + sy[ j * n + i + 1 ] * a ) * ( 1 - b ) + ( sy[ ( j + 1 ) * n + i ] * ( 1 - a ) + sy[ ( j + 1 ) * n + i + 1 ] * a ) * b;

};
log( 'terrain y at birdhouse:', terrainY( 0, 0 ).toFixed( 2 ) );

const corridors = bridgeCorridors( osm );
const treesAll = detectTrees( grid, buildings, osm, corridors );
// crowns that overhang the river are not trees standing in the water
const waterDepth = ( x, z ) => {

	const i = Math.round( ( x + RT ) / STEP ), j = Math.round( ( z + RT ) / STEP );
	if ( i < 0 || j < 0 || i >= n || j >= n ) return 0;
	const l = wat.level[ j * n + i ];
	return Number.isNaN( l ) ? 0 : l - wat.bed[ j * n + i ];

};
const trees = treesAll.filter( t => waterDepth( t.x, t.z ) < 0.4 );
log( `trees in water removed: ${treesAll.length - trees.length}` );
const streetY = ( x, z ) => {

	const fx = ( x + RT ) / STEP, fz = ( z + RT ) / STEP;
	const i = Math.min( n - 2, Math.max( 0, Math.floor( fx ) ) ), j = Math.min( n - 2, Math.max( 0, Math.floor( fz ) ) );
	const a = fx - i, b = fz - j, h = streets.hr;
	return ( h[ j * n + i ] * ( 1 - a ) + h[ j * n + i + 1 ] * a ) * ( 1 - b ) + ( h[ ( j + 1 ) * n + i ] * ( 1 - a ) + h[ ( j + 1 ) * n + i + 1 ] * a ) * b;

};
const bridges = buildDecks( osm, streetY, terrainY );
log( 'landmark buildings:', applyLandmarks( buildings, k, frame, HOUSE.ellipsoidH ).join( '; ' ) );
await sampleRoofColours( buildings ); // real roof colours from the swisstopo orthophoto
const pack = packBuildings( buildings, k, terrainY, R );
// street geometry: concatenate per-cell arrays
const sCells = [];
let sv = 0, si = 0;
for ( const c of streets.cells.map.values() ) {

	const [ cx, cz ] = c.key.split( ',' ).map( Number );
	sCells.push( { cx, cz, v0: sv, vn: c.pos.length / 3, i0: si, in: c.idx.length, c } );
	sv += c.pos.length / 3; si += c.idx.length;

}
const sPos = new Float32Array( sv * 3 ), sCol = new Uint8Array( sv * 3 ), sIdx = new Uint32Array( si );
for ( const e of sCells ) {

	sPos.set( e.c.pos, e.v0 * 3 ); sCol.set( e.c.col, e.v0 * 3 );
	sIdx.set( e.c.idx, e.i0 );

}
log( `street geometry: ${sCells.length} cells, ${sv} vertices, ${si / 3} triangles` );

// ---- write
const bin = path.join( OUT, 'city.bin' );
const parts = [];
const layout = {};
let off = 0;
function add( name, arr ) {

	const pad = ( 4 - ( off % 4 ) ) % 4;
	if ( pad ) {

		parts.push( Buffer.alloc( pad ) ); off += pad;

	}
	layout[ name ] = { offset: off, length: arr.length, type: arr.constructor.name };
	const b = Buffer.from( arr.buffer, arr.byteOffset, arr.byteLength );
	parts.push( b ); off += b.length;

}
const terrain16 = new Int16Array( n * n ), wl16 = new Int16Array( n * n );
for ( let i = 0; i < ty.length; i ++ ) {

	terrain16[ i ] = Math.round( ty[ i ] * 100 );
	wl16[ i ] = Number.isNaN( wat.level[ i ] ) ? - 32768 : Math.round( ( wat.level[ i ] + k ) * 100 );

}
add( 'terrain', terrain16 );
add( 'waterLevel', wl16 );
const far16 = new Int16Array( dtm.far.n * dtm.far.n );
for ( let i = 0; i < far16.length; i ++ ) far16[ i ] = Math.round( ( dtm.far.heights[ i ] + k ) * 100 );
add( 'farTerrain', far16 );
add( 'farClass', far.cls );
add( 'groundClass', streets.gclass );
// visible ground minus terrain grid (see stage-streets.mjs), in 5 mm steps with a 4 cm bias (the terrain mesh is drawn 4 cm low): part of the walkable surface
const surfOff8 = new Uint8Array( n * n );
for ( let i = 0; i < surfOff8.length; i ++ ) surfOff8[ i ] = Math.max( 0, Math.min( 255, Math.round( ( streets.surfOff[ i ] + 0.04 ) * 200 ) ) );
add( 'surfOff', surfOff8 );
add( 'paved', streets.paved );
add( 's_pos', sPos );
add( 's_col', sCol );
add( 's_idx', sIdx );
for ( const [ name, arr ] of Object.entries( pack.arrays ) ) add( 'b_' + name, arr );
const binBuf = Buffer.concat( parts );
fs.writeFileSync( bin, binBuf );
fs.writeFileSync( bin + '.gz', zlib.gzipSync( binBuf, { level: 9 } ) ); // this is what the game downloads

const r1 = v => Math.round( v * 10 ) / 10;
const json = {
	version: 1,
	generated: new Date().toISOString(),
	region: { half: R, terrainHalf: RT, terrainStep: STEP, terrainN: n, farHalf: FAR, farStep: FAR_STEP, farN: dtm.far.n, verticalOffset: k },
	house: { lat: HOUSE.lat, lon: HOUSE.lon, groundY: r1( terrainY( 0, 0 ) ) },
	attribution: [ '© swisstopo (swissALTI3D, swissBUILDINGS3D, swissSURFACE3D) – Open Government Data', '© OpenStreetMap contributors (ODbL)' ],
	layout,
	streets: { cell: 200, cells: sCells.map( e => ( { cx: e.cx, cz: e.cz, v0: e.v0, vn: e.vn, i0: e.i0, in: e.in } ) ), vertexCount: sv, indexCount: si },
	buildings: { meta: pack.meta, cells: pack.cells, qp: pack.qp, vertexCount: pack.vertexCount, indexCount: pack.indexCount },
	trees: trees.map( t => [ t.x, t.z, r1( t.gy ), t.h, t.crown, t.leaf === 'n' ? 1 : 0, t.species || '' ] ),
	bridges,
	osm: {
		areas: osm.areas, roads: osm.roads.map( r => ( { ...r, name: undefined } ) ), rails: osm.rails, waterways: osm.waterways.concat( far.rivers.map( p => ( { k: 'river', w: 40, pts: p.flat() } ) ) ), bridgeAreas: osm.bridges,
		footprints: osm.footprints, lamps: osm.lamps, benches: osm.benches, fountains: osm.fountains, crossings: osm.crossings, walls: osm.walls, busStops: osm.busStops,
	},
};
fs.writeFileSync( path.join( OUT, 'city.json' ), JSON.stringify( json ) );
log( `done in ${( ( Date.now() - t0 ) / 1000 ).toFixed( 0 )} s: city.bin ${( off / 1e6 ).toFixed( 1 )} MB, city.json ${( fs.statSync( path.join( OUT, 'city.json' ) ).size / 1e6 ).toFixed( 1 )} MB` );
