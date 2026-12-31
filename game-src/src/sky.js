// Sky, sun position (real astronomy for Bern) and lighting.
import {
	DirectionalLight, HemisphereLight, Color, Vector3, FogExp2, MathUtils, Group,
} from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

const rad = Math.PI / 180;

/** Sun azimuth (rad, clockwise from north) and elevation (rad) - NOAA low-precision formulas. */
export function sunPosition( date, latDeg, lonDeg ) {

	const start = Date.UTC( date.getUTCFullYear(), 0, 0 );
	const n = Math.floor( ( date.getTime() - start ) / 86400000 );
	const hoursUtc = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
	const B = 2 * Math.PI * ( n - 81 ) / 364;
	const eot = 9.87 * Math.sin( 2 * B ) - 7.53 * Math.cos( B ) - 1.5 * Math.sin( B ); // minutes
	const decl = 23.44 * rad * Math.sin( 2 * Math.PI * ( 284 + n ) / 365 );
	const solarTime = hoursUtc + lonDeg / 15 + eot / 60;
	const H = ( solarTime - 12 ) * 15 * rad;
	const lat = latDeg * rad;
	const sinEl = Math.sin( lat ) * Math.sin( decl ) + Math.cos( lat ) * Math.cos( decl ) * Math.cos( H );
	const el = Math.asin( MathUtils.clamp( sinEl, - 1, 1 ) );
	const az = Math.atan2( Math.sin( H ), Math.cos( H ) * Math.sin( lat ) - Math.tan( decl ) * Math.cos( lat ) ) + Math.PI;
	return { azimuth: az, elevation: el };

}

export class Atmosphere {

	constructor( scene, renderer, { lat, lon, shadowSize = 2048, shadows = true, renderDistance = 1500 } ) {

		this.scene = scene;
		this.renderer = renderer;
		this.lat = lat;
		this.lon = lon;
		this.group = new Group();
		scene.add( this.group );

		this.sky = new Sky();
		this.sky.scale.setScalar( 4000 );
		this.group.add( this.sky );
		const u = this.sky.material.uniforms;
		u.turbidity.value = 4;
		u.rayleigh.value = 1.6;
		u.mieCoefficient.value = 0.004;
		u.mieDirectionalG.value = 0.82;

		this.sun = new DirectionalLight( 0xffffff, 3 );
		this.sun.castShadow = shadows;
		this.sun.shadow.mapSize.set( shadowSize, shadowSize );
		const cam = this.sun.shadow.camera;
		const R = 40;
		cam.left = - R; cam.right = R; cam.top = R; cam.bottom = - R; cam.near = 1; cam.far = 400;
		this.sun.shadow.bias = - 0.0004;
		this.sun.shadow.normalBias = 0.05;
		this.group.add( this.sun, this.sun.target );
		this.hemi = new HemisphereLight( 0xd2e0f0, 0x8d7f68, 0.9 );
		this.group.add( this.hemi );

		scene.fog = new FogExp2( 0xbfd4e6, 1 / ( renderDistance * 0.9 ) );
		this.dirToSun = new Vector3( 0, 1, 0 );
		this.elevation = 0.5;
		this.renderer.toneMapping = 4; // ACESFilmicToneMapping
		this._timeSetting = 'real';

	}

	setShadows( enabled, size ) {

		this.sun.castShadow = enabled;
		if ( this.sun.shadow.mapSize.x !== size ) {

			this.sun.shadow.mapSize.set( size, size );
			this.sun.shadow.map?.dispose();
			this.sun.shadow.map = null;

		}

	}

	setTime( setting ) {

		this._timeSetting = setting;

	}

	currentDate() {

		if ( this._timeSetting === 'real' || this._timeSetting == null ) return new Date();
		const d = new Date();
		const h = Number( this._timeSetting );
		d.setHours( Math.floor( h ), Math.round( ( h % 1 ) * 60 ), 0, 0 );
		return d;

	}

	update( focus ) {

		const { azimuth, elevation } = sunPosition( this.currentDate(), this.lat, this.lon );
		this.elevation = elevation;
		const ce = Math.cos( elevation );
		this.dirToSun.set( Math.sin( azimuth ) * ce, Math.sin( elevation ), - Math.cos( azimuth ) * ce ).normalize();
		this.sky.material.uniforms.sunPosition.value.copy( this.dirToSun );
		this.sky.position.copy( focus );

		const day = MathUtils.smoothstep( elevation / rad, - 4, 8 ); // 0 night .. 1 day
		const golden = 1 - MathUtils.smoothstep( elevation / rad, 2, 25 );
		const sunColor = new Color( 0xfff2dd ).lerp( new Color( 0xff9d54 ), golden * day );
		// by night the directional light becomes a cool moon light so the city stays readable
		const moon = elevation / rad < - 2;
		this.lightDir = moon ? new Vector3( - this.dirToSun.x, Math.max( 0.55, - this.dirToSun.y ), - this.dirToSun.z ).normalize() : this.dirToSun;
		this.sun.color.copy( moon ? new Color( 0x9fb4e6 ) : sunColor );
		this.sun.intensity = moon ? 0.95 : 3.2 * day * MathUtils.clamp( Math.sin( Math.max( elevation, 0.02 ) ) * 1.6, 0.25, 1 ) + 0.95 * ( 1 - day );
		this.hemi.intensity = 0.7 + 0.8 * day;
		this.hemi.color.set( 0xe9ecf3 ).lerp( new Color( 0x56689c ), 1 - day );
		this.hemi.groundColor.set( 0xb3a78f ).lerp( new Color( 0x2c2f44 ), 1 - day );
		this.renderer.toneMappingExposure = 0.95 + 0.2 * ( 1 - day );

		// the sun's shadow frustum follows the player (snapped to texels to avoid shimmer)
		const size = this.sun.shadow.mapSize.x || 2048;
		const texel = 80 / size;
		const f = new Vector3( Math.round( focus.x / texel ) * texel, Math.round( focus.y / texel ) * texel, Math.round( focus.z / texel ) * texel );
		this.sun.target.position.copy( f );
		this.sun.position.copy( f ).addScaledVector( this.lightDir, 200 );
		this.sun.target.updateMatrixWorld();

		const fogDay = new Color( 0xbed3e6 ), fogNight = new Color( 0x141b2e ), fogGold = new Color( 0xe9b58a );
		const fog = fogNight.clone().lerp( fogDay.clone().lerp( fogGold, golden * 0.6 ), day );
		this.scene.fog.color.copy( fog );
		this.scene.background = null;

	}

	dispose() {

		this.scene.remove( this.group );
		this.sky.geometry.dispose();
		this.sky.material.dispose();
		this.sun.shadow.map?.dispose();
		this.scene.fog = null;

	}

}
