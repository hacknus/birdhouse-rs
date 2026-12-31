// Water surface: a mesh at the local river / pond level (from the city pack) whose edge is decided in the fragment shader by the
// water depth (level minus the carved river bed), so the shore always follows the terrain: foam in the shallows, darker where deep,
// ripples that drift along the river's flow direction.
import { Mesh, BufferGeometry, BufferAttribute, MeshStandardMaterial, DataTexture, RedFormat, UnsignedByteType, LinearFilter, ClampToEdgeWrapping } from 'three';

const NONE = - 1e4;

export class Water {

	constructor( root, terrain, waterways ) {

		this.terrain = terrain;
		const { n, RT, step, hf, wl } = terrain;
		// depth texture (0.05 m per step, up to 12.7 m)
		const d = new Uint8Array( n * n );
		for ( let k = 0; k < d.length; k ++ ) if ( wl[ k ] > NONE ) d[ k ] = Math.max( 0, Math.min( 255, Math.round( ( wl[ k ] - hf[ k ] ) / 0.05 ) ) );
		this.depthTex = new DataTexture( d, n, n, RedFormat, UnsignedByteType );
		this.depthTex.magFilter = this.depthTex.minFilter = LinearFilter;
		this.depthTex.wrapS = this.depthTex.wrapT = ClampToEdgeWrapping;
		this.depthTex.generateMipmaps = false;
		this.depthTex.needsUpdate = true;

		// surface grid at 2 cells (4 m)
		const C = 2, q = Math.floor( ( n - 1 ) / C );
		const levelAt = ( gi, gj ) => {

			let s = 0, c = 0;
			for ( let dj = - C; dj <= C; dj ++ ) for ( let di = - C; di <= C; di ++ ) {

				const i = gi + di, j = gj + dj;
				if ( i < 0 || j < 0 || i >= n || j >= n ) continue;
				const v = wl[ j * n + i ];
				if ( v > NONE ) { s += v; c ++; }

			}
			return c ? s / c : NONE;

		};
		const vid = new Int32Array( ( q + 1 ) * ( q + 1 ) ).fill( - 1 );
		const pos = [], idx = [];
		const getV = ( I, J ) => {

			const k = J * ( q + 1 ) + I;
			if ( vid[ k ] >= 0 ) return vid[ k ];
			const gi = I * C, gj = J * C;
			const lv = levelAt( gi, gj );
			pos.push( - RT + gi * step, lv + 0.03, - RT + gj * step );
			return ( vid[ k ] = pos.length / 3 - 1 );

		};
		for ( let J = 0; J < q; J ++ ) for ( let I = 0; I < q; I ++ ) {

			let wet = false;
			for ( let dj = 0; dj <= C && ! wet; dj ++ ) for ( let di = 0; di <= C; di ++ ) {

				if ( wl[ ( J * C + dj ) * n + I * C + di ] > NONE ) { wet = true; break; }

			}
			if ( ! wet ) continue;
			const a = getV( I, J ), b = getV( I + 1, J ), c = getV( I, J + 1 ), e = getV( I + 1, J + 1 );
			idx.push( a, c, b, b, c, e );

		}
		this.cells = idx.length / 6;
		if ( ! idx.length ) return;
		// flow direction per vertex: tangent of the nearest river segment (OSM ways run downstream)
		const segs = [];
		for ( const w of waterways ) {

			if ( w.k !== 'river' && w.k !== 'stream' && w.k !== 'canal' ) continue;
			for ( let i = 0; i + 3 < w.pts.length; i += 2 ) {

				const x0 = w.pts[ i ], z0 = w.pts[ i + 1 ], x1 = w.pts[ i + 2 ], z1 = w.pts[ i + 3 ];
				if ( Math.max( Math.abs( x0 ), Math.abs( z0 ) ) > RT + 300 ) continue;
				const l = Math.hypot( x1 - x0, z1 - z0 );
				if ( l > 0.1 ) segs.push( [ x0, z0, x1, z1, ( x1 - x0 ) / l, ( z1 - z0 ) / l, l ] );

			}

		}
		const nv = pos.length / 3;
		const flow = new Float32Array( nv * 2 );
		for ( let v = 0; v < nv; v ++ ) {

			const px = pos[ v * 3 ], pz = pos[ v * 3 + 2 ];
			let best = 1e9, bx = 0, bz = 0;
			for ( const s of segs ) {

				const t = Math.max( 0, Math.min( s[ 6 ], ( px - s[ 0 ] ) * s[ 4 ] + ( pz - s[ 1 ] ) * s[ 5 ] ) );
				const dx = px - ( s[ 0 ] + s[ 4 ] * t ), dz = pz - ( s[ 1 ] + s[ 5 ] * t );
				const dd = dx * dx + dz * dz;
				if ( dd < best ) { best = dd; bx = s[ 4 ]; bz = s[ 5 ]; }

			}
			if ( best < 120 * 120 ) { flow[ v * 2 ] = bx; flow[ v * 2 + 1 ] = bz; }

		}
		const g = new BufferGeometry();
		g.setAttribute( 'position', new BufferAttribute( new Float32Array( pos ), 3 ) );
		g.setAttribute( 'flow', new BufferAttribute( flow, 2 ) );
		g.setIndex( new BufferAttribute( new Uint32Array( idx ), 1 ) );
		g.computeBoundingSphere();
		g.computeBoundingBox();
		this.uniforms = {
			uDepth: { value: this.depthTex }, uTime: { value: 0 }, uRT: { value: RT }, uStep: { value: step }, uN: { value: n }, uNight: { value: 0 },
		};
		this.material = new MeshStandardMaterial( { color: 0x4d93b8, roughness: 0.18, metalness: 0.05, transparent: true, depthWrite: false } );
		const u = this.uniforms;
		this.material.onBeforeCompile = sh => {

			Object.assign( sh.uniforms, u );
			sh.vertexShader = sh.vertexShader
				.replace( '#include <common>', '#include <common>\nattribute vec2 flow;\nvarying vec2 vFlow;\nvarying vec3 vWp;' )
				.replace( '#include <begin_vertex>', '#include <begin_vertex>\nvFlow = flow; vWp = position;' );
			sh.fragmentShader = sh.fragmentShader
				.replace( '#include <common>', `#include <common>
					uniform sampler2D uDepth; uniform float uTime, uRT, uStep, uN, uNight;
					varying vec2 vFlow; varying vec3 vWp;
					float wh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
					float wn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
						return mix( mix( wh( i ), wh( i + vec2( 1, 0 ) ), f.x ), mix( wh( i + vec2( 0, 1 ) ), wh( i + vec2( 1, 1 ) ), f.x ), f.y ); }` )
				.replace( '#include <map_fragment>', `
					vec2 duv = ( ( vWp.xz + uRT ) / uStep + 0.5 ) / uN;
					float depth = texture2D( uDepth, duv ).r * 12.75;
					vec2 fdir = dot( vFlow, vFlow ) > 0.01 ? normalize( vFlow ) : vec2( 0.8, 0.3 );
					float speed = dot( vFlow, vFlow ) > 0.01 ? 1.6 : 0.25;
					vec2 adv = vWp.xz - fdir * uTime * speed;
					float rip = wn( adv * vec2( 0.9 ) ) * 0.6 + wn( adv * 2.3 + 7.0 ) * 0.4;
					vec3 shallow = vec3( 0.30, 0.58, 0.68 ), deep = vec3( 0.07, 0.25, 0.40 );
					vec3 wc = mix( shallow, deep, smoothstep( 0.15, 2.2, depth ) ) * ( 0.9 + 0.2 * rip );
					float foam = ( 1.0 - smoothstep( 0.04, 0.55, depth ) ) * smoothstep( 0.35, 0.75, wn( adv * 3.1 + uTime * 0.2 ) );
					wc = mix( wc, vec3( 0.92, 0.96, 0.98 ), foam * 0.85 );
					diffuseColor.rgb = wc;
					diffuseColor.a = smoothstep( 0.015, 0.3, depth ) * mix( 0.9, 0.68, 1.0 - smoothstep( 0.0, 1.2, depth ) );
					if ( diffuseColor.a < 0.01 ) discard;` )
				.replace( '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
					{
						vec2 a2 = vWp.xz - fdir * uTime * speed;
						float e = 0.07;
						float h0 = wn( a2 * 1.7 ) + 0.5 * wn( a2 * 4.1 + 3.0 );
						float hx = wn( ( a2 + vec2( e, 0.0 ) ) * 1.7 ) + 0.5 * wn( ( a2 + vec2( e, 0.0 ) ) * 4.1 + 3.0 );
						float hz = wn( ( a2 + vec2( 0.0, e ) ) * 1.7 ) + 0.5 * wn( ( a2 + vec2( 0.0, e ) ) * 4.1 + 3.0 );
						vec3 pn = normalize( vec3( - ( hx - h0 ) / e * 0.10, 1.0, - ( hz - h0 ) / e * 0.10 ) );
						normal = normalize( ( viewMatrix * vec4( pn, 0.0 ) ).xyz );
					}` );

		};
		this.material.customProgramCacheKey = () => 'water-v1';
		this.mesh = new Mesh( g, this.material );
		this.mesh.renderOrder = 2;
		this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
		this.mesh.name = 'water';
		root.add( this.mesh );

	}

	update( dt ) {

		if ( this.uniforms ) this.uniforms.uTime.value += dt;

	}

	dispose() {

		this.mesh?.geometry.dispose();
		this.material?.dispose();
		this.depthTex.dispose();

	}

}
