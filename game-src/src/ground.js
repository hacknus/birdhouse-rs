// Draws the stylised ground (landuse, roads, paths, water, rails, crossings) from OpenStreetMap
// data onto a canvas that is draped over the terrain. Flat colours, no photos.

export const PALETTE = {
	urban: '#b5ab99', plaza: '#cfc2a2', grass: '#88ae64', park: '#7ca45d', garden: '#8eb468', forest: '#5d8d4d', scrub: '#6f9650',
	cemetery: '#85a169', sand: '#dccb95', pitch: '#6ba960', playground: '#cc9b7c', parking: '#9a9da3', farmland: '#c4c37d', rail_yard: '#8d887d',
	water: '#5f9fc3', waterEdge: '#4b86ab', asphalt: '#5d6068', asphaltMinor: '#676a71', sidewalk: '#c9bfa9', curb: '#988f7e', path: '#d2c6a5', cycleway: '#c99480',
	steps: '#e0d8c4', ballast: '#8c867b', rail: '#4d4a47', marking: '#e9e8e2', building: '#a39d90',
};

// ids for the class mask (what is on the ground at a point)
export const GROUND_CLASS = { none: 0, grass: 1, park: 2, forest: 3, water: 4, road: 5, path: 6, plaza: 7, other: 8, building: 9 };
const AREA_CLASS = { grass: 'grass', farmland: 'grass', park: 'park', garden: 'park', cemetery: 'park', forest: 'forest', scrub: 'forest', water: 'water', plaza: 'plaza', pitch: 'grass', playground: 'other', sand: 'other', parking: 'road', rail_yard: 'other', urban: 'none' };
const AREA_ORDER = [ 'urban', 'farmland', 'grass', 'park', 'garden', 'cemetery', 'forest', 'scrub', 'sand', 'pitch', 'playground', 'parking', 'plaza', 'rail_yard' ]; // water is real geometry (water.js), not painted
const ROAD_RANK = { motorway: 9, trunk: 9, primary: 8, secondary: 7, tertiary: 6, unclassified: 5, residential: 5, living_street: 4, service: 3, pedestrian: 3, track: 2, cycleway: 2, footway: 1, path: 1, bridleway: 1, steps: 1 };
const PEDESTRIAN = new Set( [ 'footway', 'path', 'steps', 'cycleway', 'bridleway', 'track', 'pedestrian' ] );

export function drawGround( ctx, S, R, osm, footprints, { mask = false } = {} ) {

	const k = S / ( 2 * R );
	const px = x => ( x + R ) * k, py = z => ( z + R ) * k;
	const col = name => {

		if ( ! mask ) return PALETTE[ name ] || '#ff00ff';
		const cls = { road: 'road', asphalt: 'road', asphaltMinor: 'road', sidewalk: 'road', curb: 'road', path: 'path', cycleway: 'path', steps: 'path', plaza: 'plaza', water: 'water', waterEdge: 'water', building: 'building' }[ name ] || AREA_CLASS[ name ] || 'none';
		return `rgb(${GROUND_CLASS[ cls ]},0,0)`;

	};
	ctx.save();
	if ( mask ) ctx.imageSmoothingEnabled = false;
	ctx.fillStyle = col( 'urban' );
	ctx.fillRect( 0, 0, S, S );

	const ringPath = ( rings ) => {

		const p = new Path2D();
		for ( const r of rings ) {

			const pts = r.pts;
			p.moveTo( px( pts[ 0 ] ), py( pts[ 1 ] ) );
			for ( let i = 2; i < pts.length; i += 2 ) p.lineTo( px( pts[ i ] ), py( pts[ i + 1 ] ) );
			p.closePath();

		}
		return p;

	};
	for ( const kind of AREA_ORDER ) {

		ctx.fillStyle = col( kind );
		for ( const a of osm.areas ) if ( a.k === kind ) ctx.fill( ringPath( a.rings ), 'evenodd' );

	}
	// footprints (ground below the buildings, also courtyards)
	ctx.fillStyle = col( 'building' );
	for ( const f of footprints ) {

		ctx.beginPath();
		ctx.moveTo( px( f[ 0 ] ), py( f[ 1 ] ) );
		for ( let i = 2; i < f.length; i += 2 ) ctx.lineTo( px( f[ i ] ), py( f[ i + 1 ] ) );
		ctx.closePath();
		ctx.fill();

	}
	const strokeLine = ( pts, width, color, cap = 'round', dash = null ) => {

		ctx.beginPath();
		ctx.moveTo( px( pts[ 0 ] ), py( pts[ 1 ] ) );
		for ( let i = 2; i < pts.length; i += 2 ) ctx.lineTo( px( pts[ i ] ), py( pts[ i + 1 ] ) );
		ctx.lineWidth = Math.max( mask ? 1.5 : 1, width * k );
		ctx.strokeStyle = color;
		ctx.lineCap = cap;
		ctx.lineJoin = 'round';
		ctx.setLineDash( dash ? dash.map( d => d * k ) : [] );
		ctx.stroke();

	};
	for ( const r of osm.rails ) {

		if ( r.bridge || r.k === 'platform' ) continue;
		strokeLine( r.pts, 3.6, col( 'ballast' ) );

	}
	const roads = osm.roads.filter( r => ! r.bridge ).sort( ( a, b ) => ( ROAD_RANK[ a.k ] || 3 ) - ( ROAD_RANK[ b.k ] || 3 ) );
	// casings: kerb + pavement for roads
	for ( const r of roads ) if ( ! PEDESTRIAN.has( r.k ) ) {

		const sw = r.sidewalk === 'no' || r.k === 'service' ? 0.4 : r.k === 'living_street' || r.k === 'residential' ? 1.8 : 2.4;
		strokeLine( r.pts, r.w + sw * 2 + 0.35, col( 'curb' ), 'butt' );

	}
	for ( const r of roads ) if ( ! PEDESTRIAN.has( r.k ) ) {

		const sw = r.sidewalk === 'no' || r.k === 'service' ? 0.4 : r.k === 'living_street' || r.k === 'residential' ? 1.8 : 2.4;
		strokeLine( r.pts, r.w + sw * 2, col( 'sidewalk' ), 'butt' );

	}
	for ( const r of roads ) if ( ! PEDESTRIAN.has( r.k ) ) strokeLine( r.pts, r.w, r.k === 'service' || r.k === 'living_street' ? col( 'asphaltMinor' ) : col( 'asphalt' ) );
	for ( const r of roads ) if ( r.k === 'pedestrian' ) strokeLine( r.pts, r.w, col( 'plaza' ) );
	for ( const r of roads ) if ( PEDESTRIAN.has( r.k ) && r.k !== 'pedestrian' ) strokeLine( r.pts, r.w, r.k === 'cycleway' ? col( 'cycleway' ) : r.k === 'steps' ? col( 'steps' ) : col( 'path' ) );
	if ( ! mask ) {

		for ( const r of roads ) {

			if ( PEDESTRIAN.has( r.k ) || r.k === 'service' || r.w < 5.5 ) continue;
			strokeLine( r.pts, 0.18, PALETTE.marking, 'butt', [ 3, 4.5 ] );

		}
		// zebra crossings
		ctx.setLineDash( [] );
		for ( const [ x, z ] of osm.crossings ) {

			let best = null, bd = 7;
			for ( const r of roads ) {

				if ( PEDESTRIAN.has( r.k ) ) continue;
				for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

					const ax = r.pts[ i ], az = r.pts[ i + 1 ], bx = r.pts[ i + 2 ], bz = r.pts[ i + 3 ];
					const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
					const t = Math.max( 0, Math.min( 1, ( ( x - ax ) * dx + ( z - az ) * dz ) / l2 ) );
					const d = Math.hypot( x - ax - t * dx, z - az - t * dz );
					if ( d < bd ) {

						bd = d; best = { dx: dx / Math.sqrt( l2 ), dz: dz / Math.sqrt( l2 ), w: r.w };

					}

				}

			}
			if ( ! best ) continue;
			const nx = - best.dz, nz = best.dx;
			ctx.strokeStyle = PALETTE.marking;
			ctx.lineWidth = 0.5 * k;
			ctx.lineCap = 'butt';
			for ( let s = - 2; s <= 2; s ++ ) {

				const cx = x + best.dx * s * 0.9, cz = z + best.dz * s * 0.9;
				ctx.beginPath();
				ctx.moveTo( px( cx - nx * best.w * 0.5 ), py( cz - nz * best.w * 0.5 ) );
				ctx.lineTo( px( cx + nx * best.w * 0.5 ), py( cz + nz * best.w * 0.5 ) );
				ctx.stroke();

			}

		}

	}
	ctx.restore();

}

/** Reads the class mask canvas into a Uint8Array grid (size x size). */
export function readMask( ctx, size ) {

	const d = ctx.getImageData( 0, 0, size, size ).data;
	const out = new Uint8Array( size * size );
	for ( let i = 0; i < out.length; i ++ ) out[ i ] = d[ i * 4 ];
	return out;

}
