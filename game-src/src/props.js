// Street furniture: lamp posts (they light up at night), benches, fountains, walls and hedges.
import {
	InstancedMesh, MeshStandardMaterial, CylinderGeometry, BoxGeometry, Matrix4, Quaternion, Vector3, Group, Mesh, Points, BufferGeometry,
	Float32BufferAttribute, PointsMaterial, CanvasTexture, AdditiveBlending, CircleGeometry, Color,
} from 'three';
import { MeshBuilder } from './meshbuilder.js';
import { GROUND_CLASS } from './ground.js';

const UP = new Vector3( 0, 1, 0 );

export class Props {

	constructor( scene, city, world ) {

		this.scene = scene;
		this.group = new Group();
		this.group.name = 'props';
		scene.add( this.group );
		this.solid = new Group(); // walls: take part in collision
		this.disposables = [];
		const ty = ( x, z ) => world.heightAt( x, z );
		const free = ( x, z ) => world.groundClassAt( x, z ) !== GROUND_CLASS.building;

		// ---- lamps: OSM lamps plus generated ones along streets
		const lamps = city.osm.lamps.map( l => [ l[ 0 ], l[ 1 ] ] ).filter( l => free( l[ 0 ], l[ 1 ] ) );
		const lampClasses = new Set( [ 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian' ] );
		for ( const r of city.osm.roads ) {

			if ( r.bridge || ! lampClasses.has( r.k ) ) continue;
			const off = r.w / 2 + ( r.k === 'living_street' || r.k === 'residential' ? 2.0 : 2.6 );
			let carry = 12, side = 1;
			for ( let i = 0; i + 3 < r.pts.length; i += 2 ) {

				const ax = r.pts[ i ], az = r.pts[ i + 1 ], bx = r.pts[ i + 2 ], bz = r.pts[ i + 3 ];
				const len = Math.hypot( bx - ax, bz - az );
				if ( len < 0.5 ) continue;
				const nx = - ( bz - az ) / len, nz = ( bx - ax ) / len;
				for ( let d = carry; d < len; d += 34 ) {

					const x = ax + ( bx - ax ) * d / len + nx * off * side, z = az + ( bz - az ) * d / len + nz * off * side;
					side = - side;
					if ( Math.abs( x ) > city.region.half - 5 || Math.abs( z ) > city.region.half - 5 ) continue;
					if ( ! free( x, z ) || [ GROUND_CLASS.water, GROUND_CLASS.road ].includes( world.groundClassAt( x, z ) ) && false ) continue;
					if ( lamps.some( l => Math.hypot( l[ 0 ] - x, l[ 1 ] - z ) < 14 ) ) continue;
					lamps.push( [ x, z ] );

				}
				carry = ( carry + ( Math.ceil( ( len - carry ) / 34 ) ) * 34 ) - len;
				if ( carry < 0 ) carry = 0;

			}

		}
		lamps.length = Math.min( lamps.length, 1400 );
		this.lampPositions = lamps;
		const poleMat = new MeshStandardMaterial( { color: 0x2c2e35, roughness: 0.7, metalness: 0.2 } );
		this.lampHeadMat = new MeshStandardMaterial( { color: 0xfff2d0, emissive: 0xffc977, emissiveIntensity: 0.0, roughness: 0.6 } );
		const pole = new InstancedMesh( new CylinderGeometry( 0.05, 0.08, 4.6, 6 ).translate( 0, 2.3, 0 ), poleMat, lamps.length );
		const head = new InstancedMesh( new BoxGeometry( 0.34, 0.5, 0.34 ).translate( 0, 4.85, 0 ), this.lampHeadMat, lamps.length );
		const m = new Matrix4();
		const glow = [];
		lamps.forEach( ( l, i ) => {

			const y = ty( l[ 0 ], l[ 1 ] );
			m.makeTranslation( l[ 0 ], y, l[ 1 ] );
			pole.setMatrixAt( i, m );
			head.setMatrixAt( i, m );
			glow.push( l[ 0 ], y + 4.85, l[ 1 ] );

		} );
		pole.castShadow = true;
		pole.frustumCulled = false; head.frustumCulled = false;
		this.group.add( pole, head );
		this.disposables.push( pole.geometry, head.geometry, poleMat, this.lampHeadMat );
		const cv = document.createElement( 'canvas' );
		cv.width = cv.height = 64;
		const cx = cv.getContext( '2d' );
		const gr = cx.createRadialGradient( 32, 32, 0, 32, 32, 32 );
		gr.addColorStop( 0, 'rgba(255,225,160,1)' ); gr.addColorStop( 0.25, 'rgba(255,200,120,0.45)' ); gr.addColorStop( 1, 'rgba(255,190,100,0)' );
		cx.fillStyle = gr; cx.fillRect( 0, 0, 64, 64 );
		this.glowTex = new CanvasTexture( cv );
		const gg = new BufferGeometry();
		gg.setAttribute( 'position', new Float32BufferAttribute( glow, 3 ) );
		this.glowMat = new PointsMaterial( { map: this.glowTex, size: 7, sizeAttenuation: true, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 } );
		this.glow = new Points( gg, this.glowMat );
		this.glow.frustumCulled = false;
		this.group.add( this.glow );
		this.disposables.push( gg, this.glowMat, this.glowTex );

		// ---- benches
		const benches = city.osm.benches.filter( b => free( b[ 0 ], b[ 1 ] ) );
		const wood = new MeshStandardMaterial( { color: 0x6a4b33, roughness: 0.9 } );
		const bg = new MeshBuilder();
		const o = new Vector3( - 0.8, 0.42, - 0.2 );
		bg.box( o, new Vector3( 1.6, 0, 0 ), new Vector3( 0, 0.06, 0 ), new Vector3( 0, 0, 0.45 ), 0x7a5a3f );
		bg.box( new Vector3( - 0.8, 0.5, - 0.2 ), new Vector3( 1.6, 0, 0 ), new Vector3( 0, 0.4, 0 ), new Vector3( 0, 0, 0.05 ), 0x7a5a3f );
		for ( const sx of [ - 0.65, 0.65 ] ) bg.box( new Vector3( sx - 0.03, 0, - 0.15 ), new Vector3( 0.06, 0, 0 ), new Vector3( 0, 0.42, 0 ), new Vector3( 0, 0, 0.35 ), 0x30333a );
		const benchGeo = bg.build();
		const benchMat = new MeshStandardMaterial( { vertexColors: true, roughness: 0.9 } );
		const bi = new InstancedMesh( benchGeo, benchMat, Math.max( 1, benches.length ) );
		const q = new Quaternion();
		benches.forEach( ( b, i ) => {

			const yaw = b[ 2 ] ? - b[ 2 ] * Math.PI / 180 : ( ( b[ 0 ] * 12.9898 + b[ 1 ] * 78.233 ) % 6.28 );
			q.setFromAxisAngle( UP, yaw );
			m.compose( new Vector3( b[ 0 ], ty( b[ 0 ], b[ 1 ] ), b[ 1 ] ), q, new Vector3( 1, 1, 1 ) );
			bi.setMatrixAt( i, m );

		} );
		bi.count = benches.length;
		bi.castShadow = true;
		bi.frustumCulled = false;
		this.group.add( bi );
		this.disposables.push( benchGeo, benchMat, wood );

		// ---- fountains
		const fb = new MeshBuilder();
		for ( const f of city.osm.fountains ) {

			if ( ! f[ 2 ] ) continue;
			const y = ty( f[ 0 ], f[ 1 ] );
			const basin = new CylinderGeometry( 1.7, 1.8, 0.55, 20 ).translate( f[ 0 ], y + 0.27, f[ 1 ] );
			const water = new CylinderGeometry( 1.5, 1.5, 0.05, 20 ).translate( f[ 0 ], y + 0.5, f[ 1 ] );
			const col = new CylinderGeometry( 0.25, 0.35, 1.5, 10 ).translate( f[ 0 ], y + 1.1, f[ 1 ] );
			this._addGeo( fb, basin, 0xbdb5a3 ); this._addGeo( fb, water, 0x6fb0d0 ); this._addGeo( fb, col, 0xbdb5a3 );

		}
		if ( ! fb.empty ) {

			const mesh = new Mesh( fb.build(), new MeshStandardMaterial( { vertexColors: true, roughness: 0.8 } ) );
			mesh.castShadow = mesh.receiveShadow = true;
			this.group.add( mesh );
			this.disposables.push( mesh.geometry, mesh.material );

		}

		// ---- walls and hedges (solid)
		const wb = new MeshBuilder();
		const H = { wall: 1.3, retaining_wall: 1.6, city_wall: 3.5, hedge: 1.2 }, COL = { wall: 0xb3a58f, retaining_wall: 0x9d927f, city_wall: 0xa89c86, hedge: 0x58854a };
		for ( const w of city.osm.walls ) {

			if ( ! H[ w.k ] ) continue;
			const h = H[ w.k ], t = w.k === 'hedge' ? 0.8 : 0.35;
			for ( let i = 0; i + 3 < w.pts.length; i += 2 ) {

				const ax = w.pts[ i ], az = w.pts[ i + 1 ], bx = w.pts[ i + 2 ], bz = w.pts[ i + 3 ];
				const len = Math.hypot( bx - ax, bz - az );
				if ( len < 0.3 ) continue;
				const steps = Math.max( 1, Math.ceil( len / 3 ) );
				const dx = ( bx - ax ) / len, dz = ( bz - az ) / len;
				for ( let s = 0; s < steps; s ++ ) {

					const x0 = ax + ( bx - ax ) * s / steps, z0 = az + ( bz - az ) * s / steps;
					const x1 = ax + ( bx - ax ) * ( s + 1 ) / steps, z1 = az + ( bz - az ) * ( s + 1 ) / steps;
					const y0 = ty( x0, z0 ) - 0.3, y1 = ty( x1, z1 ) - 0.3;
					const y = Math.min( y0, y1 );
					const o2 = new Vector3( x0 - dz * t / 2, y, z0 + dx * t / 2 );
					const ex = new Vector3( dz * t, 0, - dx * t ), ey = new Vector3( 0, h + 0.3 + Math.abs( y1 - y0 ) * 0.5, 0 ), ez = new Vector3( x1 - x0, 0, z1 - z0 );
					if ( new Vector3().crossVectors( ex, ey ).dot( ez ) < 0 ) {

						o2.add( ez ); ez.multiplyScalar( - 1 );

					}
					wb.box( o2, ex, ey, ez, COL[ w.k ], { skipBottom: true } );

				}

			}

		}
		if ( ! wb.empty ) {

			const mesh = new Mesh( wb.build(), new MeshStandardMaterial( { vertexColors: true, roughness: 0.95 } ) );
			mesh.castShadow = mesh.receiveShadow = true;
			mesh.geometry.computeBoundsTree?.();
			this.solid.add( mesh );
			this.group.add( mesh );
			this.disposables.push( mesh.geometry, mesh.material );

		}

	}

	_addGeo( builder, geo, color ) {

		const p = geo.attributes.position, n = geo.attributes.normal, idx = geo.index;
		const c = new Color( color );
		const tri = ( i, j, k ) => {

			for ( const a of [ i, j, k ] ) {

				builder.pos.push( p.getX( a ), p.getY( a ), p.getZ( a ) );
				builder.nor.push( n.getX( a ), n.getY( a ), n.getZ( a ) );
				builder.col.push( c.r, c.g, c.b );

			}

		};
		if ( idx ) for ( let i = 0; i < idx.count; i += 3 ) tri( idx.getX( i ), idx.getX( i + 1 ), idx.getX( i + 2 ) );
		else for ( let i = 0; i < p.count; i += 3 ) tri( i, i + 1, i + 2 );
		geo.dispose();

	}

	setNight( n ) {

		this.lampHeadMat.emissiveIntensity = 2.2 * n;
		this.glowMat.opacity = 0.9 * n;

	}

	dispose() {

		this.scene.remove( this.group );
		for ( const d of this.disposables ) d.dispose?.();

	}

}
