// Stage 2: swissBUILDINGS3D (3D Tiles / b3dm / Draco) -> per-building triangle lists in the local frame.
import { Vector3, Matrix4 } from 'three';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression, EXTMeshoptCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder } from 'meshoptimizer';
import { collectLeaves } from './tiles3d.mjs';
import { frame, HOUSE, R, log, cachedFetch } from './common.mjs';
import { geodeticToEcef } from '../src/geo.js';

const TILESET = 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';

export async function loadBuildings() {

	const c = geodeticToEcef( HOUSE.lat, HOUSE.lon, HOUSE.ellipsoidH );
	const urls = await collectLeaves( TILESET, [ c.x, c.y, c.z ], R * 1.45 + 120, log );
	const io = new NodeIO().registerExtensions( [ KHRDracoMeshCompression, EXTMeshoptCompression ] )
		.registerDependencies( { 'draco3d.decoder': await draco3d.createDecoderModule(), 'meshopt.decoder': MeshoptDecoder } );
	const m = frame.ecefToLocalMatrix;
	const seen = new Set();
	const out = [];
	const v = new Vector3();
	let ti = 0;
	for ( const url of urls ) {

		ti ++;
		if ( ti % 40 === 0 ) log( `tiles ${ti}/${urls.length}` );
		const buf = await cachedFetch( url );
		const dv = new DataView( buf.buffer, buf.byteOffset, buf.byteLength );
		const ftj = dv.getUint32( 12, true ), ftb = dv.getUint32( 16, true ), btj = dv.getUint32( 20, true ), btb = dv.getUint32( 24, true );
		const dec = new TextDecoder();
		const ft = JSON.parse( dec.decode( buf.subarray( 28, 28 + ftj ) ).trim() );
		const bt = JSON.parse( dec.decode( buf.subarray( 28 + ftj + ftb, 28 + ftj + ftb + btj ) ).trim() );
		const doc = await io.readBinary( buf.slice( 28 + ftj + ftb + btj + btb ) );
		const rtc = ft.RTC_CENTER || [ 0, 0, 0 ];
		const perBuilding = new Map();
		for ( const node of doc.getRoot().listNodes() ) {

			const mesh = node.getMesh();
			if ( ! mesh ) continue;
			const nm = new Matrix4().fromArray( node.getWorldMatrix() );
			for ( const prim of mesh.listPrimitives() ) {

				const pos = prim.getAttribute( 'POSITION' ), bid = prim.getAttribute( '_BATCHID' ), idx = prim.getIndices();
				if ( ! pos || ! bid || ! idx ) continue;
				const P = [];
				for ( let i = 0; i < pos.getCount(); i ++ ) {

					const a = pos.getElement( i, [ 0, 0, 0 ] );
					v.set( a[ 0 ], a[ 1 ], a[ 2 ] ).applyMatrix4( nm );
					// glTF is Y-up, 3D Tiles are Z-up: (x, y, z) -> (x, -z, y)
					v.set( v.x + rtc[ 0 ], - v.z + rtc[ 1 ], v.y + rtc[ 2 ] );
					v.applyMatrix4( m );
					P.push( v.x, v.y, v.z );

				}
				const ind = idx.getArray();
				for ( let t = 0; t < ind.length; t += 3 ) {

					const b = bid.getScalar( ind[ t ] );
					let arr = perBuilding.get( b );
					if ( ! arr ) perBuilding.set( b, arr = [] );
					for ( let k = 0; k < 3; k ++ ) {

						const q = ind[ t + k ] * 3;
						arr.push( P[ q ], P[ q + 1 ], P[ q + 2 ] );

					}

				}

			}

		}
		for ( const [ b, tris ] of perBuilding ) {

			const uuid = bt.UUID?.[ b ] ?? `${url}#${b}`;
			if ( seen.has( uuid ) ) continue;
			let cx = 0, cz = 0;
			for ( let i = 0; i < tris.length; i += 3 ) {

				cx += tris[ i ]; cz += tris[ i + 2 ];

			}
			cx /= tris.length / 3; cz /= tris.length / 3;
			if ( Math.abs( cx ) > R || Math.abs( cz ) > R || Math.hypot( cx, cz ) > R * 1.08 ) continue;
			seen.add( uuid );
			out.push( {
				uuid, egid: bt.EGID?.[ b ], kind: bt.OBJEKTART?.[ b ], gel: bt.GELAENDEPUNKT?.[ b ], dmin: bt.DACH_MIN?.[ b ], dmax: bt.DACH_MAX?.[ b ],
				height: bt.GESAMTHOEHE?.[ b ], name: bt.NAME_KOMPLETT?.[ b ], tris: Float32Array.from( tris ),
			} );

		}

	}
	log( `buildings: ${out.length}, triangles: ${out.reduce( ( s, b ) => s + b.tris.length / 9, 0 )}` );
	return out;

}

/**
 * Vertical offset between local y and orthometric height (LN02): y_local = H + k.
 * Calibrated on the roofs: the highest vertex of each mesh against its documented roof height (DACH_MAX) agrees to a few
 * centimetres (IQR ~5 cm). The lowest vertex against the documented ground point (GELAENDEPUNKT) does not: the swisstopo meshes are
 * extruded below the ground (by ~3.4 m in the median), so calibrating on it put the whole terrain 3.4 m too low under every building.
 * Falls back to the ground point when no roof heights are available.
 */
export function calibrateVertical( buildings ) {

	const roof = [], ground = [];
	for ( const b of buildings ) {

		let mn = Infinity, mx = - Infinity;
		for ( let i = 1; i < b.tris.length; i += 3 ) { mn = Math.min( mn, b.tris[ i ] ); mx = Math.max( mx, b.tris[ i ] ); }
		if ( Number.isFinite( b.dmax ) ) roof.push( mx - b.dmax );
		if ( Number.isFinite( b.gel ) ) ground.push( mn - b.gel );

	}
	const stats = a => {

		a.sort( ( x, y ) => x - y );
		return { med: a[ a.length >> 1 ], q1: a[ a.length >> 2 ], q3: a[ ( a.length * 3 ) >> 2 ], n: a.length };

	};
	const use = roof.length >= 20 ? roof : ground;
	const s = stats( use );
	log( `vertical offset k = ${s.med.toFixed( 2 )} from ${use === roof ? 'roof heights' : 'ground points'} (IQR ${s.q1.toFixed( 2 )}..${s.q3.toFixed( 2 )}, n=${s.n})` );
	if ( use === roof && ground.length ) {

		const g = stats( ground );
		log( `  (mesh bottoms lie ${( s.med - g.med ).toFixed( 2 )} m below the documented ground in the median: extruded below the terrain)` );

	}
	return s.med;

}
