// Geodesy helpers: WGS84 <-> ECEF <-> local East/Up/South game frame, and the
// swisstopo approximate WGS84 <-> LV95 (CH1903+) conversion.
//
// Local game frame (metres): +X = east, +Y = up, +Z = south (so north = -Z and
// the frame is right handed, as Three.js expects).
import { Matrix4, Vector3 } from 'three';

const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = F * ( 2 - F );
const rad = Math.PI / 180;

export function geodeticToEcef( latDeg, lonDeg, h = 0 ) {

	const lat = latDeg * rad, lon = lonDeg * rad;
	const sl = Math.sin( lat ), cl = Math.cos( lat );
	const n = A / Math.sqrt( 1 - E2 * sl * sl );
	return new Vector3(
		( n + h ) * cl * Math.cos( lon ),
		( n + h ) * cl * Math.sin( lon ),
		( n * ( 1 - E2 ) + h ) * sl,
	);

}

export function ecefToGeodetic( x, y, z ) {

	const p = Math.hypot( x, y );
	let lat = Math.atan2( z, p * ( 1 - E2 ) );
	let h = 0;
	for ( let i = 0; i < 6; i ++ ) {

		const sl = Math.sin( lat );
		const n = A / Math.sqrt( 1 - E2 * sl * sl );
		h = p / Math.cos( lat ) - n;
		lat = Math.atan2( z, p * ( 1 - E2 * n / ( n + h ) ) );

	}
	return { lat: lat / rad, lon: Math.atan2( y, x ) / rad, h };

}

/** Local East/Up/South tangent frame anchored at a geographic origin. */
export class LocalFrame {

	constructor( latDeg, lonDeg, hEllipsoid = 0 ) {

		this.lat = latDeg;
		this.lon = lonDeg;
		this.h = hEllipsoid;
		const lat = latDeg * rad, lon = lonDeg * rad;
		const sl = Math.sin( lat ), cl = Math.cos( lat ), so = Math.sin( lon ), co = Math.cos( lon );
		this.east = new Vector3( - so, co, 0 );
		this.north = new Vector3( - sl * co, - sl * so, cl );
		this.up = new Vector3( cl * co, cl * so, sl );
		this.originEcef = geodeticToEcef( latDeg, lonDeg, hEllipsoid );

		// ECEF -> local (x=east, y=up, z=south)
		const s = this.north.clone().negate();
		const o = this.originEcef;
		const m = new Matrix4().set(
			this.east.x, this.east.y, this.east.z, - this.east.dot( o ),
			this.up.x, this.up.y, this.up.z, - this.up.dot( o ),
			s.x, s.y, s.z, - s.dot( o ),
			0, 0, 0, 1,
		);
		this.ecefToLocalMatrix = m;
		this.localToEcefMatrix = m.clone().invert();

	}

	ecefToLocal( v, target = new Vector3() ) {

		return target.copy( v ).applyMatrix4( this.ecefToLocalMatrix );

	}

	localToEcef( v, target = new Vector3() ) {

		return target.copy( v ).applyMatrix4( this.localToEcefMatrix );

	}

	geodeticToLocal( lat, lon, h = this.h, target = new Vector3() ) {

		return this.ecefToLocal( geodeticToEcef( lat, lon, h ), target );

	}

	localToGeodetic( v ) {

		const e = this.localToEcef( v );
		return ecefToGeodetic( e.x, e.y, e.z );

	}

	/** Compass azimuth (deg, clockwise from true north) of a local horizontal direction. */
	static azimuthOf( dir ) {

		const az = Math.atan2( dir.x, - dir.z ) / rad;
		return ( az + 360 ) % 360;

	}

	/** Local horizontal unit vector for a compass azimuth. */
	static directionOfAzimuth( azDeg, target = new Vector3() ) {

		const a = azDeg * rad;
		return target.set( Math.sin( a ), 0, - Math.cos( a ) );

	}

}

// swisstopo "approximate formulas" for WGS84 <-> LV95, accuracy about 1 m.
export function wgs84ToLv95( latDeg, lonDeg ) {

	const p = ( latDeg * 3600 - 169028.66 ) / 10000;
	const l = ( lonDeg * 3600 - 26782.5 ) / 10000;
	const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l;
	const n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p;
	return { e, n };

}

export function lv95ToWgs84( e, n ) {

	const y = ( e - 2600000 ) / 1e6;
	const x = ( n - 1200000 ) / 1e6;
	const l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
	const p = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x * x * x;
	return { lat: p * 100 / 36, lon: l * 100 / 36 };

}

// Web-Mercator slippy tile helpers (used by the minimap).
export function lonLatToTile( lon, lat, z ) {

	const n = 2 ** z;
	const x = ( lon + 180 ) / 360 * n;
	const r = lat * rad;
	const y = ( 1 - Math.log( Math.tan( r ) + 1 / Math.cos( r ) ) / Math.PI ) / 2 * n;
	return { x, y };

}
