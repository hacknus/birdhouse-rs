// Stage 3: OpenStreetMap vector data (Overpass) -> compact local-frame features.
import { frame, R, log, cachedFetch } from './common.mjs';

const ENDPOINTS = [ 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter' ];

function bboxLatLon() {

	const pts = [ [ - R, - R ], [ R, - R ], [ - R, R ], [ R, R ] ].map( ( [ x, z ] ) => frame.localToGeodetic( { x, y: 0, z } ) );
	const pad = 0.0004;
	return [ Math.min( ...pts.map( p => p.lat ) ) - pad, Math.min( ...pts.map( p => p.lon ) ) - pad, Math.max( ...pts.map( p => p.lat ) ) + pad, Math.max( ...pts.map( p => p.lon ) ) + pad ];

}

const ROAD_WIDTH = { motorway: 12, trunk: 10, primary: 9, secondary: 8, tertiary: 7, unclassified: 6, residential: 6, living_street: 5, service: 4, pedestrian: 6, track: 3, footway: 2, path: 1.5, cycleway: 2.2, steps: 2, bridleway: 2, busway: 4, road: 5 };

export async function loadOsm() {

	const bb = bboxLatLon().join( ',' );
	const q = `[out:json][timeout:180];
(
  way["highway"](${bb});
  way["railway"~"^(rail|tram|light_rail|narrow_gauge|platform)$"](${bb});
  way["waterway"~"^(river|stream|canal)$"](${bb});
  way["natural"~"^(water|wood|scrub|grassland|wetland|sand|bare_rock|beach|tree_row)$"](${bb});
  relation["natural"~"^(water|wood)$"](${bb});
  way["landuse"](${bb});
  relation["landuse"](${bb});
  way["leisure"~"^(park|garden|pitch|playground|sports_centre|swimming_pool|track|common|dog_park)$"](${bb});
  relation["leisure"~"^(park|garden)$"](${bb});
  way["man_made"~"^(bridge|pier|embankment)$"](${bb});
  way["amenity"~"^(parking|fountain|grave_yard)$"](${bb});
  way["building"](${bb});
  way["barrier"~"^(wall|fence|hedge|retaining_wall|city_wall)$"](${bb});
  node["natural"="tree"](${bb});
  node["highway"~"^(street_lamp|crossing|bus_stop)$"](${bb});
  node["amenity"~"^(bench|fountain|waste_basket|drinking_water)$"](${bb});
  node["leisure"="picnic_table"](${bb});
);
out geom;`;
	let json = null;
	for ( const ep of ENDPOINTS ) {

		try {

			log( 'Overpass', ep );
			json = await cachedFetch( ep, { json: true, init: { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent( q ) }, key: 'osm-' + bb } );
			break;

		} catch ( e ) {

			log( 'Overpass failed:', e.message );

		}

	}
	if ( ! json ) throw new Error( 'Overpass unavailable' );
	return json.elements;

}

const r1 = v => Math.round( v * 10 ) / 10;
export const toLocal = ( lat, lon ) => {

	const p = frame.geodeticToLocal( lat, lon, frame.h );
	return [ r1( p.x ), r1( p.z ) ];

};

function inRegion( pts ) {

	const m = R + 60;
	return pts.some( ( [ x, z ] ) => Math.abs( x ) <= m && Math.abs( z ) <= m );

}

export function lineOf( el ) {

	return ( el.geometry || [] ).map( g => toLocal( g.lat, g.lon ) );

}

export function ringsOf( el ) {

	if ( el.type === 'way' ) {

		const l = lineOf( el );
		return l.length >= 3 ? [ { role: 'outer', pts: l } ] : [];

	}
	const rings = [];
	// stitch member ways into closed rings
	for ( const role of [ 'outer', 'inner' ] ) {

		const segs = ( el.members || [] ).filter( m => m.type === 'way' && m.role === role && m.geometry ).map( m => m.geometry.map( g => toLocal( g.lat, g.lon ) ) );
		while ( segs.length ) {

			let cur = segs.pop();
			let grew = true;
			while ( grew ) {

				grew = false;
				const a = cur[ 0 ], b = cur[ cur.length - 1 ];
				if ( a[ 0 ] === b[ 0 ] && a[ 1 ] === b[ 1 ] && cur.length > 3 ) break;
				for ( let i = 0; i < segs.length; i ++ ) {

					const s = segs[ i ];
					const sa = s[ 0 ], sb = s[ s.length - 1 ];
					const same = ( p, q ) => p[ 0 ] === q[ 0 ] && p[ 1 ] === q[ 1 ];
					if ( same( b, sa ) ) cur = cur.concat( s.slice( 1 ) );
					else if ( same( b, sb ) ) cur = cur.concat( s.slice( 0, - 1 ).reverse() );
					else if ( same( a, sb ) ) cur = s.concat( cur.slice( 1 ) );
					else if ( same( a, sa ) ) cur = s.slice( 1 ).reverse().concat( cur );
					else continue;
					segs.splice( i, 1 );
					grew = true;
					break;

				}

			}
			if ( cur.length >= 3 ) rings.push( { role, pts: cur } );

		}

	}
	return rings;

}

function areaKind( t ) {

	if ( t.natural === 'water' || t.landuse === 'reservoir' || t.leisure === 'swimming_pool' ) return 'water';
	if ( t.natural === 'wood' || t.landuse === 'forest' ) return 'forest';
	if ( t.natural === 'scrub' || t.natural === 'wetland' ) return 'scrub';
	if ( t.natural === 'sand' || t.natural === 'beach' || t.natural === 'bare_rock' ) return 'sand';
	if ( t.leisure === 'pitch' || t.leisure === 'track' || t.leisure === 'sports_centre' ) return 'pitch';
	if ( t.leisure === 'playground' ) return 'playground';
	if ( t.leisure === 'garden' || t.landuse === 'allotments' ) return 'garden';
	if ( t.leisure === 'park' || t.leisure === 'common' || t.leisure === 'dog_park' ) return 'park';
	if ( t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'village_green' || t.landuse === 'recreation_ground' || t.natural === 'grassland' ) return 'grass';
	if ( t.landuse === 'cemetery' || t.amenity === 'grave_yard' ) return 'cemetery';
	if ( t.landuse === 'farmland' || t.landuse === 'orchard' || t.landuse === 'vineyard' ) return 'farmland';
	if ( t.amenity === 'parking' ) return 'parking';
	if ( t.landuse === 'railway' ) return 'rail_yard';
	if ( t.landuse === 'residential' || t.landuse === 'commercial' || t.landuse === 'retail' || t.landuse === 'industrial' || t.landuse === 'construction' || t.landuse === 'education' ) return 'urban';
	return null;

}

export function processOsm( elements ) {

	const areas = [], roads = [], rails = [], waterways = [], bridges = [], trees = [], lamps = [], benches = [], fountains = [], crossings = [], walls = [], footprints = [], busStops = [];
	for ( const el of elements ) {

		const t = el.tags || {};
		if ( el.type === 'node' ) {

			const [ x, z ] = toLocal( el.lat, el.lon );
			if ( Math.abs( x ) > R + 20 || Math.abs( z ) > R + 20 ) continue;
			if ( t.natural === 'tree' ) trees.push( { x, z, leaf: t.leaf_type || '', species: t.species || t[ 'species:de' ] || t.genus || '', h: parseFloat( t.height ) || 0, circ: parseFloat( t.circumference ) || 0 } );
			else if ( t.highway === 'street_lamp' ) lamps.push( [ x, z ] );
			else if ( t.highway === 'crossing' ) crossings.push( [ x, z ] );
			else if ( t.highway === 'bus_stop' ) busStops.push( [ x, z ] );
			else if ( t.amenity === 'bench' || t.leisure === 'picnic_table' ) benches.push( [ x, z, parseFloat( t.direction ) || 0 ] );
			else if ( t.amenity === 'fountain' || t.amenity === 'drinking_water' ) fountains.push( [ x, z, t.amenity === 'fountain' ? 1 : 0 ] );
			continue;

		}
		if ( t.building && el.type === 'way' ) {

			const l = lineOf( el );
			if ( l.length >= 3 && inRegion( l ) ) footprints.push( l.flat() );
			continue;

		}
		if ( t.barrier && el.type === 'way' ) {

			const l = lineOf( el );
			if ( l.length >= 2 && inRegion( l ) ) walls.push( { k: t.barrier, pts: l.flat() } );
			continue;

		}
		if ( t.highway && el.type === 'way' ) {

			const l = lineOf( el );
			if ( l.length < 2 || ! inRegion( l ) ) continue;
			if ( t.highway === 'proposed' || t.highway === 'construction' ) continue;
			if ( t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage' ) continue;
			if ( t.area === 'yes' && t.highway !== 'pedestrian' ) { /* pedestrian squares drawn below as area */ }
			const k = t.highway.replace( /_link$/, '' );
			const w = parseFloat( t.width ) || ( t.lanes ? Math.max( 3, parseInt( t.lanes ) * 3 ) : 0 ) || ROAD_WIDTH[ k ] || 4;
			const isArea = t.area === 'yes' || ( ( t.highway === 'pedestrian' || t.highway === 'footway' ) && l.length > 3 && l[ 0 ][ 0 ] === l[ l.length - 1 ][ 0 ] && l[ 0 ][ 1 ] === l[ l.length - 1 ][ 1 ] && t.area !== 'no' && ( t.area === 'yes' ) );
			if ( isArea ) {

				areas.push( { k: 'plaza', rings: [ { role: 'outer', pts: l.flat() } ] } );
				continue;

			}
			const bridge = t.bridge && t.bridge !== 'no' ? ( parseInt( t.layer ) || 1 ) : 0;
			roads.push( { k, w, pts: l.flat(), bridge, name: t.name || '', oneway: t.oneway === 'yes' ? 1 : 0, lanes: parseInt( t.lanes ) || 0, surface: t.surface || '', sidewalk: t.sidewalk || '', footway: t.footway || '', tram: t.tram || '' } );
			continue;

		}
		if ( t.railway && el.type === 'way' ) {

			const l = lineOf( el );
			if ( l.length < 2 || ! inRegion( l ) ) continue;
			if ( t.tunnel && t.tunnel !== 'no' ) continue;
			rails.push( { k: t.railway, pts: l.flat(), bridge: t.bridge && t.bridge !== 'no' ? ( parseInt( t.layer ) || 1 ) : 0 } );
			continue;

		}
		if ( t.waterway && el.type === 'way' ) {

			const l = lineOf( el );
			if ( l.length < 2 || ! inRegion( l ) ) continue;
			if ( t.tunnel && t.tunnel !== 'no' ) continue;
			waterways.push( { k: t.waterway, w: parseFloat( t.width ) || ( t.waterway === 'river' ? 40 : 3 ), pts: l.flat() } );
			continue;

		}
		if ( t.man_made === 'bridge' ) {

			for ( const ring of ringsOf( el ) ) if ( ring.role === 'outer' && inRegion( ring.pts ) ) bridges.push( { k: 'area', pts: ring.pts.flat(), name: t.name || '' } );
			continue;

		}
		const k = areaKind( t );
		if ( k ) {

			const rings = ringsOf( el ).filter( r => inRegion( r.pts ) || r.role === 'inner' );
			if ( rings.length ) areas.push( { k, rings: rings.map( r => ( { role: r.role, pts: r.pts.flat() } ) ) } );

		}

	}
	log( `OSM: areas ${areas.length}, roads ${roads.length} (bridges ${roads.filter( r => r.bridge ).length}), rails ${rails.length}, waterways ${waterways.length}, bridge areas ${bridges.length}, footprints ${footprints.length}, trees ${trees.length}, lamps ${lamps.length}, benches ${benches.length}, fountains ${fountains.length}, crossings ${crossings.length}` );
	return { areas, roads, rails, waterways, bridges, trees, lamps, benches, fountains, crossings, walls, footprints, busStops };

}
