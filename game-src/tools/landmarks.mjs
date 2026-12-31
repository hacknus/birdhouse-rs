// Landmark buildings: the buildings of the surroundings of the birdhouse that have a documented appearance get their
// own facade style in the shader (src/facade.js, kinds 10+). Everything here comes from public sources:
//   - Bauinventar der Stadt Bern, inventory sheets (descriptions + photographs) for Hochschulstrasse 4 and 6 and Sidlerstrasse 5
//   - the University of Bern's architecture pages for the ExWi (core building by Hans and Gret Reinhard 1959-63: light limestone, steel and glass,
//     courtyard type; the later "Kragenbau" 1972-74 wraps around it) and its published photograph of the building
//   - photographs of the Bern railway station facade (Atelier 5, 2003) and of the University main building (Wikimedia Commons)
// Buildings are identified by their federal building id (EGID, as delivered by swissBUILDINGS3D) or, where the 3D model carries
// no EGID, by an address point (looked up with the swisstopo address search) that must lie within `maxDist` metres of a wall.
//
// style: 0 University main building   1 Hochschulstrasse 6   2 Exact Sciences   3 railway station / Postparc glass front
//        4 Gesellschaftsstrasse 6 (exposed-aggregate office block; the window grid is shared with the birdhouse code in src/g6.js)
// storeyH: height of one drawn storey (m); the facade shader divides the wall height by it
// flat: the roof is flat, so the wall runs up to the top of the model; otherwise the walls run up to the eave height measured in
//       the 3D model (DACH_MIN) and everything above is mansard roof. The `storeys` storeys end at the eave; anything below
//       that is a plinth (the buildings stand on sloping ground).
// levelFromTop: the lowest `storeyH * storeys` metres below the roof are the facade, whatever is below is a concrete plinth
//       (the Exact Sciences institute is built into the slope: the model reaches down to the railway tracks)
export const LANDMARKS = [
	{ name: 'Universität Bern, Hauptgebäude (Hochschulstrasse 4)', egid: 2243571, style: 0, bay: 3.7, storeyH: 5.4, storeys: 3 },
	{ name: 'Verwaltungsgebäude Hochschulstrasse 6', egid: 1232152, style: 1, bay: 3.5, storeyH: 5.2, storeys: 3 },
	{ name: 'Exakte Wissenschaften "ExWi" (Sidlerstrasse 5)', egid: 1232153, style: 2, bay: 3.6, storeyH: 3.6, storeys: 4, flat: true, levelFromTop: true },
	// no EGID in the 3D model: the building is the one whose footprint is nearest to the map pin (3 m from its NE wall)
	{ name: 'Gesellschaftsstrasse 6', point: { lat: 46.952145, lon: 7.437876, maxDist: 12, footprint: true }, style: 4, bay: 2.4, storeyH: 3.76, storeys: 4, flat: true },
	{ name: 'Bahnhof Bern / Postparc (Bahnhofplatz 10)', point: { lat: 46.94858169555664, lon: 7.440043926239014, maxDist: 30 }, style: 3, bay: 4.5, storeyH: 3.8, flat: true },
];

/** Marks the matching buildings in place: b.landmark = { style, bay, storeyH, storeys, flat, levelFromTop }. */
export function applyLandmarks( buildings, k, frame, ellipsoidH ) {

	const found = [];
	for ( const lm of LANDMARKS ) {

		let b = null;
		if ( lm.egid ) b = buildings.find( q => q.egid === lm.egid );
		if ( ! b && lm.point ) {

			const p = frame.geodeticToLocal( lm.point.lat, lm.point.lon, ellipsoidH );
			let best = lm.point.maxDist;
			for ( const q of buildings ) {

				const T = q.tris;
				for ( let i = 0; i < T.length; i += 9 ) {

					if ( lm.point.footprint ) {

						// distance from the point to the triangle seen from above (0 inside)
						const d = triDist2D( p.x, p.z, T[ i ], T[ i + 2 ], T[ i + 3 ], T[ i + 5 ], T[ i + 6 ], T[ i + 8 ] );
						if ( d < best ) { best = d; b = q; }
						continue;

					}

					// distance from the point to the triangle's footprint (vertices and edge mid-points are enough at 30 m)
					for ( let c = 0; c < 3; c ++ ) {

						const x = T[ i + c * 3 ], z = T[ i + c * 3 + 2 ];
						const d = Math.hypot( x - p.x, z - p.z );
						if ( d < best ) { best = d; b = q; }

					}

				}

			}

		}
		if ( ! b ) {

			console.warn( `landmark not found: ${lm.name}` );
			continue;

		}
		// the storey layout is resolved in stage-pack.mjs, which knows the eave height measured in the 3D model
		b.landmark = { style: lm.style, bay: lm.bay, storeyH: lm.storeyH, storeys: lm.storeys, flat: !! lm.flat, levelFromTop: !! lm.levelFromTop, name: lm.name };
		found.push( lm.name );

	}
	return found;

}

function segDist2D( px, pz, ax, az, bx, bz ) {

	const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
	const t = l2 > 0 ? Math.max( 0, Math.min( 1, ( ( px - ax ) * dx + ( pz - az ) * dz ) / l2 ) ) : 0;
	return Math.hypot( px - ( ax + t * dx ), pz - ( az + t * dz ) );

}

function triDist2D( px, pz, ax, az, bx, bz, cx, cz ) {

	const s1 = ( bx - ax ) * ( pz - az ) - ( bz - az ) * ( px - ax );
	const s2 = ( cx - bx ) * ( pz - bz ) - ( cz - bz ) * ( px - bx );
	const s3 = ( ax - cx ) * ( pz - cz ) - ( az - cz ) * ( px - cx );
	if ( ( s1 >= 0 && s2 >= 0 && s3 >= 0 ) || ( s1 <= 0 && s2 <= 0 && s3 <= 0 ) ) return 0;
	return Math.min( segDist2D( px, pz, ax, az, bx, bz ), segDist2D( px, pz, bx, bz, cx, cz ), segDist2D( px, pz, cx, cz, ax, az ) );

}
