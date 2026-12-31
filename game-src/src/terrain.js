// Terrain: a 2 m height field around the birdhouse (carved river beds included) plus a 16 m ring out to 4 km, so the valley
// sides and the hills around Bern are real. Rendered as chunks with distance LOD and skirts (no cracks). Flat colours per
// vertex (land cover class, steepness); the near city region additionally gets the street map canvas from ground.js.
import { Group, Mesh, BufferGeometry, BufferAttribute, MeshStandardMaterial, Color, MathUtils } from 'three';

const NONE = - 32768;
export const FAR_CLASS = { open: 0, urban: 1, forest: 2, water: 3, farmland: 4, green: 5 };
const CLASS_COLOR = [ '#9aaf6c', '#b2a794', '#55854a', '#5f9fc3', '#c2bf7e', '#86ab63' ].map( c => new Color( c ) );
const BED_COLOR = new Color( '#8a846f' ), ROCK = new Color( '#8d8774' ), CITY_GROUND = new Color( '#bdb6a6' );

const NEAR_LODS = [ { stride: 1, dist: 280 }, { stride: 2, dist: 560 }, { stride: 4, dist: 950 }, { stride: 8, dist: Infinity } ];
const FAR_LODS = [ { stride: 1, dist: 2300 }, { stride: 2, dist: Infinity } ];

/** Builds one chunk of a regular grid as an indexed mesh with skirts on every open border. */
function buildChunk( { H, colorAt, dropAt, half, step, n, gi0, gj0, quads, stride, solid } ) {

	// grid indices run gi0 .. gi0+quads (inclusive) in steps of `stride`
	const q = quads / stride;
	const vn = ( q + 1 ) * ( q + 1 );
	const pos = [], nor = [], col = [], drp = [], idx = [];
	const nrm = ( gi, gj ) => {

		const e = Math.max( 1, stride >> 1 );
		const a = H( gi - e, gj ), b = H( gi + e, gj ), c = H( gi, gj - e ), d = H( gi, gj + e );
		const nx = ( a - b ) / ( 2 * e * step ), nz = ( c - d ) / ( 2 * e * step );
		const l = Math.hypot( nx, 1, nz );
		return [ nx / l, 1 / l, nz / l ];

	};
	const tmp = new Color();
	const pushV = ( gi, gj, drop ) => {

		const x = - half + gi * step, z = - half + gj * step, y = H( gi, gj );
		const nn = nrm( gi, gj );
		pos.push( x, y - drop, z ); nor.push( nn[ 0 ], nn[ 1 ], nn[ 2 ] );
		colorAt( x, z, nn[ 1 ], y, tmp );
		col.push( tmp.r, tmp.g, tmp.b );
		drp.push( dropAt ? dropAt( gi, gj ) : 0 );

	};
	for ( let j = 0; j <= q; j ++ ) for ( let i = 0; i <= q; i ++ ) pushV( gi0 + i * stride, gj0 + j * stride, 0 );
	const vi = ( i, j ) => j * ( q + 1 ) + i;
	const present = new Uint8Array( q * q );
	for ( let j = 0; j < q; j ++ ) for ( let i = 0; i < q; i ++ ) {

		const gi = gi0 + i * stride, gj = gj0 + j * stride;
		if ( solid && ! solid( gi, gj, stride ) ) continue;
		present[ j * q + i ] = 1;
		const a = vi( i, j ), b = vi( i + 1, j ), c = vi( i, j + 1 ), d = vi( i + 1, j + 1 );
		idx.push( a, c, b, b, c, d );

	}
	// skirts: wherever a present quad has no present neighbour (other chunk, hole, edge of the world)
	const skirtDrop = 4 + stride * step * 0.9;
	const has = ( i, j ) => i >= 0 && j >= 0 && i < q && j < q && present[ j * q + i ] === 1;
	const sk = ( a, b, ) => {

		// a, b: vertex indices along the open edge (order gives outward facing)
		const base = pos.length / 3;
		for ( const v of [ a, b ] ) {

			pos.push( pos[ v * 3 ], pos[ v * 3 + 1 ] - skirtDrop, pos[ v * 3 + 2 ] );
			nor.push( nor[ v * 3 ], nor[ v * 3 + 1 ], nor[ v * 3 + 2 ] );
			col.push( col[ v * 3 ], col[ v * 3 + 1 ], col[ v * 3 + 2 ] );
			drp.push( drp[ v ] );

		}
		idx.push( a, base, b, b, base, base + 1 );
		idx.push( a, b, base, b, base + 1, base ); // double sided without a material flag

	};
	for ( let j = 0; j < q; j ++ ) for ( let i = 0; i < q; i ++ ) {

		if ( ! present[ j * q + i ] ) continue;
		const gi = gi0 + i * stride, gj = gj0 + j * stride;
		const open = ( di, dj ) => {

			if ( has( i + di, j + dj ) ) return false;
			if ( i + di >= 0 && j + dj >= 0 && i + di < q && j + dj < q ) return true; // hole inside the chunk
			// neighbour in another chunk: open unless it is a solid quad of the same chunk grid (never the case)
			return true;

		};
		if ( open( 0, - 1 ) ) sk( vi( i, j ), vi( i + 1, j ) );
		if ( open( 0, 1 ) ) sk( vi( i + 1, j + 1 ), vi( i, j + 1 ) );
		if ( open( - 1, 0 ) ) sk( vi( i, j + 1 ), vi( i, j ) );
		if ( open( 1, 0 ) ) sk( vi( i + 1, j ), vi( i + 1, j + 1 ) );

	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( new Float32Array( pos ), 3 ) );
	g.setAttribute( 'normal', new BufferAttribute( new Float32Array( nor ), 3 ) );
	g.setAttribute( 'gcol', new BufferAttribute( new Float32Array( col ), 3 ) );
	g.setAttribute( 'gdrop', new BufferAttribute( new Float32Array( drp ), 1 ) );
	g.setIndex( new BufferAttribute( new Uint32Array( idx ), 1 ) );
	g.computeBoundingSphere();
	return g;

}

export class Terrain {

	constructor( root, city, arr, { onUpdateMaterial } = {} ) {

		const rg = city.region;
		this.RT = rg.terrainHalf; this.step = rg.terrainStep; this.n = rg.terrainN;
		this.FAR = rg.farHalf; this.fstep = rg.farStep; this.fn = rg.farN;
		this.R = rg.half;
		const t16 = arr( 'terrain' ), w16 = arr( 'waterLevel' ), f16 = arr( 'farTerrain' );
		this.farClass = arr( 'farClass' );
		const n = this.n, fn = this.fn;
		this.hf = new Float32Array( n * n );
		this.wl = new Float32Array( n * n );
		for ( let i = 0; i < t16.length; i ++ ) {

			this.hf[ i ] = t16[ i ] / 100;
			this.wl[ i ] = w16[ i ] === NONE ? - 1e4 : w16[ i ] / 100;

		}
		// what is drawn (street / park / grass layers, else the terrain mesh 4 cm below the grid) relative to the grid: that is the surface to stand on
		this.so = new Float32Array( n * n );
		if ( city.layout.surfOff ) {

			const so8 = arr( 'surfOff' );
			for ( let i = 0; i < so8.length; i ++ ) this.so[ i ] = so8[ i ] / 200 - 0.04;

		}
		// terrain under / right beside street polygons is drawn lower, so the (coarser) street geometry never z-fights with it
		const pv = arr( 'paved' );
		this.drop = new Float32Array( n * n );
		for ( let j = 1; j < n - 1; j ++ ) for ( let i = 1; i < n - 1; i ++ ) {

			const k = j * n + i;
			if ( pv[ k ] ) this.drop[ k ] = 0.3;
			else if ( pv[ k - 1 ] || pv[ k + 1 ] || pv[ k - n ] || pv[ k + n ] || pv[ k - n - 1 ] || pv[ k - n + 1 ] || pv[ k + n - 1 ] || pv[ k + n + 1 ] ) this.drop[ k ] = 0.15;

		}
		this.fh = new Float32Array( fn * fn );
		for ( let i = 0; i < f16.length; i ++ ) this.fh[ i ] = f16[ i ] / 100;

		this.group = new Group();
		this.group.name = 'terrain';
		root.add( this.group );
		this.material = new MeshStandardMaterial( { color: 0xffffff, roughness: 1, metalness: 0 } );
		this._patchMaterial();

		const q = 64;
		this.nearChunks = [];
		const nq = n - 1;
		const H = ( gi, gj ) => this.hf[ Math.min( n - 1, Math.max( 0, gj ) ) * n + Math.min( n - 1, Math.max( 0, gi ) ) ];
		this._nearH = H;
		for ( let cj = 0; cj < nq; cj += q ) for ( let ci = 0; ci < nq; ci += q ) {

			const mesh = new Mesh( new BufferGeometry(), this.material );
			mesh.receiveShadow = true;
			mesh.frustumCulled = true;
			const cx = - this.RT + ( ci + q / 2 ) * this.step, cz = - this.RT + ( cj + q / 2 ) * this.step;
			mesh.userData = { kind: 'near', gi0: ci, gj0: cj, quads: q, cx, cz, lod: - 1 };
			this.group.add( mesh );
			this.nearChunks.push( mesh );

		}
		// far ring: skip every quad that lies inside the 2 m grid
		const fq = 20, fnq = fn - 1;
		const Hf = ( gi, gj ) => this.fh[ Math.min( fn - 1, Math.max( 0, gj ) ) * fn + Math.min( fn - 1, Math.max( 0, gi ) ) ];
		this._farH = Hf;
		this.farChunks = [];
		for ( let cj = 0; cj < fnq; cj += fq ) for ( let ci = 0; ci < fnq; ci += fq ) {

			const x0 = - this.FAR + ci * this.fstep, z0 = - this.FAR + cj * this.fstep, w = fq * this.fstep;
			if ( x0 >= - this.RT && x0 + w <= this.RT && z0 >= - this.RT && z0 + w <= this.RT ) continue; // entirely covered
			const mesh = new Mesh( new BufferGeometry(), this.material );
			mesh.receiveShadow = false;
			mesh.userData = { kind: 'far', gi0: ci, gj0: cj, quads: fq, cx: x0 + w / 2, cz: z0 + w / 2, lod: - 1 };
			this.group.add( mesh );
			this.farChunks.push( mesh );

		}
		this.update( { x: 0, z: 0 }, 1e9 );

	}

	_patchMaterial() {

		this.material.onBeforeCompile = sh => {

			sh.vertexShader = sh.vertexShader
				.replace( '#include <common>', '#include <common>\nattribute vec3 gcol;\nattribute float gdrop;\nvarying vec3 vGcol;' )
				// the terrain is drawn 4 cm below the street geometry (which is placed exactly at the collision height)
				.replace( '#include <begin_vertex>', '#include <begin_vertex>\nvGcol = gcol; transformed.y -= 0.04 + gdrop;' );
			sh.fragmentShader = sh.fragmentShader
				.replace( '#include <common>', '#include <common>\nvarying vec3 vGcol;' )
				.replace( '#include <map_fragment>', 'diffuseColor.rgb = vGcol;' );

		};
		this.material.customProgramCacheKey = () => 'terrain-v3';

	}

	// ---------------------------------------------------------------- colours

	_classColor( x, z, out ) {

		// bilinear blend of the four surrounding 16 m land-cover cells
		const fx = ( x + this.FAR ) / this.fstep, fz = ( z + this.FAR ) / this.fstep;
		const i = Math.max( 0, Math.min( this.fn - 2, Math.floor( fx ) ) ), j = Math.max( 0, Math.min( this.fn - 2, Math.floor( fz ) ) );
		const a = MathUtils.clamp( fx - i, 0, 1 ), b = MathUtils.clamp( fz - j, 0, 1 );
		const c = ( ii, jj ) => CLASS_COLOR[ this.farClass[ jj * this.fn + ii ] ];
		const c00 = c( i, j ), c10 = c( i + 1, j ), c01 = c( i, j + 1 ), c11 = c( i + 1, j + 1 );
		out.r = ( c00.r * ( 1 - a ) + c10.r * a ) * ( 1 - b ) + ( c01.r * ( 1 - a ) + c11.r * a ) * b;
		out.g = ( c00.g * ( 1 - a ) + c10.g * a ) * ( 1 - b ) + ( c01.g * ( 1 - a ) + c11.g * a ) * b;
		out.b = ( c00.b * ( 1 - a ) + c10.b * a ) * ( 1 - b ) + ( c01.b * ( 1 - a ) + c11.b * a ) * b;
		return this.farClass[ ( j + Math.round( b ) ) * this.fn + i + Math.round( a ) ];

	}

	_colorAt( x, z, ny, y, out, nearField ) {

		const cls = this._classColor( x, z, out );
		if ( nearField ) {

			// inside the detailed city the ground between buildings is one warm stone colour (parks, paths, roads are real geometry on top);
			// further out it fades into the land cover colours
			const edge = Math.max( Math.abs( x ), Math.abs( z ) );
			const t = MathUtils.smoothstep( edge, this.R - 40, this.R + 220 );
			if ( cls === FAR_CLASS.water ) out.copy( BED_COLOR );
			else out.lerp( CITY_GROUND, 1 - t );

		}
		const steep = MathUtils.smoothstep( ny, 0.9, 0.62 ); // 0 flat .. 1 steep
		if ( steep > 0 && cls !== FAR_CLASS.water && cls !== FAR_CLASS.forest ) out.lerp( ROCK, steep * 0.6 );
		else if ( steep > 0 && cls === FAR_CLASS.forest ) out.multiplyScalar( 1 - steep * 0.25 );

	}

	// ---------------------------------------------------------------- LOD

	update( focus, budget = 8 ) {

		const fx = focus.x, fz = focus.z;
		let rebuilt = 0;
		const handle = ( mesh, lods ) => {

			const u = mesh.userData;
			const d = Math.max( 0, Math.hypot( u.cx - fx, u.cz - fz ) - u.quads * ( u.kind === 'near' ? this.step : this.fstep ) * 0.7 );
			let lod = lods.length - 1;
			for ( let k = 0; k < lods.length; k ++ ) if ( d < lods[ k ].dist ) { lod = k; break; }
			// hysteresis: keep the finer level until clearly outside
			if ( u.lod >= 0 && lod > u.lod && d < lods[ u.lod ].dist * 1.08 ) lod = u.lod;
			if ( lod === u.lod ) return;
			if ( rebuilt >= budget ) return;
			rebuilt ++;
			mesh.geometry.dispose();
			if ( u.kind === 'near' ) {

				mesh.geometry = buildChunk( {
					H: this._nearH, colorAt: ( x, z, ny, y, o ) => this._colorAt( x, z, ny, y, o, true ),
					half: this.RT, step: this.step, n: this.n, gi0: u.gi0, gj0: u.gj0, quads: u.quads, stride: lods[ lod ].stride,
					dropAt: ( gi, gj ) => this.drop[ Math.min( this.n - 1, Math.max( 0, gj ) ) * this.n + Math.min( this.n - 1, Math.max( 0, gi ) ) ],
				} );

			} else {

				const RT = this.RT, FAR = this.FAR, fs = this.fstep;
				mesh.geometry = buildChunk( {
					H: this._farH, colorAt: ( x, z, ny, y, o ) => this._colorAt( x, z, ny, y, o, false ),
					half: FAR, step: fs, n: this.fn, gi0: u.gi0, gj0: u.gj0, quads: u.quads, stride: lods[ lod ].stride,
					solid: ( gi, gj, st ) => {

						const x0 = - FAR + gi * fs, z0 = - FAR + gj * fs, w = st * fs;
						return ! ( x0 >= - RT && x0 + w <= RT && z0 >= - RT && z0 + w <= RT );

					},
				} );

			}
			u.lod = lod;

		};
		for ( const m of this.nearChunks ) handle( m, NEAR_LODS );
		for ( const m of this.farChunks ) handle( m, FAR_LODS );

	}

	// ---------------------------------------------------------------- queries

	_bil( arr, n, half, step, x, z ) {

		const fx = Math.min( n - 1.001, Math.max( 0, ( x + half ) / step ) ), fz = Math.min( n - 1.001, Math.max( 0, ( z + half ) / step ) );
		const i = Math.floor( fx ), j = Math.floor( fz ), a = fx - i, b = fz - j;
		return ( arr[ j * n + i ] * ( 1 - a ) + arr[ j * n + i + 1 ] * a ) * ( 1 - b ) + ( arr[ ( j + 1 ) * n + i ] * ( 1 - a ) + arr[ ( j + 1 ) * n + i + 1 ] * a ) * b;

	}

	inNear( x, z ) {

		return Math.abs( x ) <= this.RT && Math.abs( z ) <= this.RT;

	}

	/** carved terrain (river bed), far field outside the 2 m grid */
	bedAt( x, z ) {

		if ( this.inNear( x, z ) ) return this._bil( this.hf, this.n, this.RT, this.step, x, z );
		return this._bil( this.fh, this.fn, this.FAR, this.fstep, x, z );

	}

	/** highest of the drawn ground (terrain + the layers on it) and the water surface, i.e. what a bird can stand on / collide with */
	heightAt( x, z ) {

		if ( ! this.inNear( x, z ) ) return this._bil( this.fh, this.fn, this.FAR, this.fstep, x, z );
		const n = this.n, s = this.step;
		const fx = Math.min( n - 1.001, Math.max( 0, ( x + this.RT ) / s ) ), fz = Math.min( n - 1.001, Math.max( 0, ( z + this.RT ) / s ) );
		const i = Math.floor( fx ), j = Math.floor( fz ), a = fx - i, b = fz - j;
		const h = this.hf, w = this.wl, so = this.so;
		const k = j * n + i;
		const at = q => Math.max( h[ q ] + so[ q ], w[ q ] );
		// the same triangles as the terrain mesh (buildChunk: a,c,b / b,c,d), not a bilinear patch
		const h00 = at( k ), h10 = at( k + 1 ), h01 = at( k + n ), h11 = at( k + n + 1 );
		return a + b <= 1 ? h00 + ( h10 - h00 ) * a + ( h01 - h00 ) * b : h11 + ( h01 - h11 ) * ( 1 - a ) + ( h10 - h11 ) * ( 1 - b );

	}

	/** the terrain mesh exactly as drawn (its own triangles, the 4 cm shader offset and the drop beside street polygons); the water surface where there is water */
	meshAt( x, z ) {

		if ( ! this.inNear( x, z ) ) return this.heightAt( x, z );
		const n = this.n, s = this.step;
		const fx = Math.min( n - 1.001, Math.max( 0, ( x + this.RT ) / s ) ), fz = Math.min( n - 1.001, Math.max( 0, ( z + this.RT ) / s ) );
		const i = Math.floor( fx ), j = Math.floor( fz ), a = fx - i, b = fz - j, k = j * n + i;
		const tri = arr => a + b <= 1 ? arr[ k ] + ( arr[ k + 1 ] - arr[ k ] ) * a + ( arr[ k + n ] - arr[ k ] ) * b : arr[ k + n + 1 ] + ( arr[ k + n ] - arr[ k + n + 1 ] ) * ( 1 - a ) + ( arr[ k + 1 ] - arr[ k + n + 1 ] ) * ( 1 - b );
		const wl = this.waterLevelAt( x, z ), y = tri( this.hf ) - 0.04 - tri( this.drop );
		return wl === wl && wl > y ? wl : y;

	}

	/** water surface height, or NaN when there is no water here */
	waterLevelAt( x, z ) {

		if ( ! this.inNear( x, z ) ) return NaN;
		const n = this.n, s = this.step;
		const i = Math.round( MathUtils.clamp( ( x + this.RT ) / s, 0, n - 1 ) ), j = Math.round( MathUtils.clamp( ( z + this.RT ) / s, 0, n - 1 ) );
		const v = this.wl[ j * n + i ];
		return v < - 9000 ? NaN : v;

	}

	dispose() {

		for ( const m of this.group.children ) m.geometry.dispose();
		this.material.dispose();

	}

}
