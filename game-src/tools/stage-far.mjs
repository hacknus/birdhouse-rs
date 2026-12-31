// Stage 2b: land cover for the whole 8 km surroundings (OSM) -> coarse class grid for the far terrain,
// plus the water polygons and river centre lines used to build the detailed water near the birdhouse.
import { frame, FAR, cachedFetch, log } from './common.mjs';
import { FAR_STEP } from './stage-dtm.mjs';
import { ringsOf, lineOf } from './stage-osm.mjs';
import { fillRings } from './raster.mjs';

export const FAR_CLASS = { open: 0, urban: 1, forest: 2, water: 3, farmland: 4, green: 5 };

async function loadFarOsm() {

	const F = FAR + 200;
	const pts = [ [ - F, - F ], [ F, - F ], [ - F, F ], [ F, F ] ].map( ( [ x, z ] ) => frame.localToGeodetic( { x, y: 0, z } ) );
	const bb = [ Math.min( ...pts.map( p => p.lat ) ), Math.min( ...pts.map( p => p.lon ) ), Math.max( ...pts.map( p => p.lat ) ), Math.max( ...pts.map( p => p.lon ) ) ].map( v => v.toFixed( 5 ) ).join( ',' );
	const q = `[out:json][timeout:240];
(
 way["natural"~"^(water|wood)$"](${bb});
 relation["natural"~"^(water|wood)$"](${bb});
 way["landuse"~"^(forest|residential|industrial|commercial|retail|farmland|meadow|grass|cemetery|allotments|orchard|vineyard|railway|construction|recreation_ground|village_green)$"](${bb});
 relation["landuse"~"^(forest|residential|industrial|commercial|retail|farmland|meadow|grass|cemetery|allotments|orchard|vineyard)$"](${bb});
 way["leisure"~"^(park|garden|pitch|golf_course|sports_centre)$"](${bb});
 way["waterway"="river"](${bb});
);
out geom;`;
	const j = await cachedFetch( 'https://overpass-api.de/api/interpreter', {
		json: true, key: 'osm-farcover-' + bb,
		init: { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent( q ) },
	} );
	return j.elements;

}

function coverClass( t ) {

	if ( t.natural === 'water' ) return { c: FAR_CLASS.water, pr: 9 };
	if ( t.natural === 'wood' || t.landuse === 'forest' ) return { c: FAR_CLASS.forest, pr: 8 };
	if ( [ 'residential', 'industrial', 'commercial', 'retail', 'construction', 'railway' ].includes( t.landuse ) ) return { c: FAR_CLASS.urban, pr: 5 };
	if ( [ 'farmland', 'orchard', 'vineyard' ].includes( t.landuse ) ) return { c: FAR_CLASS.farmland, pr: 2 };
	if ( [ 'grass', 'meadow', 'village_green', 'recreation_ground', 'cemetery', 'allotments' ].includes( t.landuse ) || t.leisure ) return { c: FAR_CLASS.green, pr: t.leisure ? 6 : 3 };
	return null;

}

/** returns { cls: Uint8Array (FAR grid), n, waterPolys: [{rings}], rivers: [[x,z]...] } */
export async function buildFar() {

	const els = await loadFarOsm();
	const n = Math.round( 2 * FAR / FAR_STEP ) + 1;
	const cls = new Uint8Array( n * n );
	const items = [];
	const waterPolys = [], rivers = [];
	for ( const el of els ) {

		const t = el.tags || {};
		if ( t.waterway === 'river' && el.type === 'way' ) {

			rivers.push( lineOf( el ) );
			continue;

		}
		const cc = coverClass( t );
		if ( ! cc ) continue;
		const rings = ringsOf( el ).map( r => r.pts );
		if ( ! rings.length ) continue;
		items.push( { ...cc, rings } );
		if ( cc.c === FAR_CLASS.water ) waterPolys.push( { rings, tags: t } );

	}
	items.sort( ( a, b ) => a.pr - b.pr );
	for ( const it of items ) fillRings( it.rings, n, FAR, FAR_STEP, k => { cls[ k ] = it.c; } );
	const hist = [ 0, 0, 0, 0, 0, 0 ];
	for ( const v of cls ) hist[ v ] ++;
	log( `far cover: ${items.length} areas, ${waterPolys.length} water bodies, ${rivers.length} river ways; classes`, hist.join( '/' ) );
	return { cls, n, waterPolys, rivers };

}
