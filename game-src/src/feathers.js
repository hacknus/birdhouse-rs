// Nest feathers: a small procedural alpha-cut feather texture (grayscale + alpha) for the lining of the nest cup in the birdhouse.
import { DataTexture, RGBAFormat, UnsignedByteType, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter, MathUtils } from 'three';

const sstep = ( x, a, b ) => MathUtils.smoothstep( x, a, b );

function rng( seed ) {

	let a = seed >>> 0;
	return () => {

		a = ( a + 0x6D2B79F5 ) >>> 0;
		let t = a;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}

// --------------------------------------------------------------------------------------------- feather textures
// grayscale + alpha. v runs from the base (0) to the tip (1), u across the vane, the rachis at u = 0.5.
export function featherTexture( kind ) {

	const W = 64, H = 160;
	const data = new Uint8Array( W * H * 4 );
	const rand = rng( kind === 'contour' ? 11 : 23 );
	const fray = new Float32Array( H ).map( () => rand() );
	for ( let row = 0; row < H; row ++ ) {

		const v = ( row + 0.5 ) / H; // row 0 is the base
		// half width (0..0.5) as a function of the distance from the base
		let hw;
		if ( kind === 'contour' ) {

			hw = 0.5 * Math.pow( Math.sin( Math.PI * Math.min( 1, v * 0.96 + 0.02 ) ), 0.55 );
			hw *= v < 0.12 ? 0.35 + v * 5 : 1;
			if ( v > 0.8 ) hw *= 1 - 0.1 * ( v - 0.8 ) * 5 * fray[ row ];

		} else {

			const rise = sstep( v, 0.0, 0.3 );
			hw = 0.5 * ( 0.28 + 0.72 * rise ) * Math.pow( 1 - Math.pow( v, 4.2 ), 0.55 );

		}
		for ( let px = 0; px < W; px ++ ) {

			const u = ( px + 0.5 ) / W - 0.5, au = Math.abs( u );
			const i = ( row * W + px ) * 4;
			const edge = ( hw - au ) * W;
			// barbs: lines running outward and towards the tip
			const along = v * H - au * W * 1.15;
			const barb = 0.5 + 0.5 * Math.sin( along * 2.1 );
			let g = 0.95 + 0.05 * barb - 0.1 * sstep( au / Math.max( hw, 0.01 ), 0.7, 1.0 ) + 0.03 * ( rand() - 0.5 );
			if ( au < 0.012 ) g = kind === 'contour' ? 0.82 : 0.6; // rachis
			else if ( au < 0.028 ) g *= 0.95;
			const gb = Math.max( 0, Math.min( 255, g * 255 ) );
			// colour stays defined outside the vane too, so filtering never darkens the edges
			data[ i ] = data[ i + 1 ] = data[ i + 2 ] = edge <= 0 || hw <= 0.01 ? 235 : gb;
			data[ i + 3 ] = edge <= 0 || hw <= 0.01 ? 0 : Math.min( 255, edge * 255 );

		}

	}
	const t = new DataTexture( data, W, H, RGBAFormat, UnsignedByteType );
	t.colorSpace = SRGBColorSpace;
	t.generateMipmaps = true;
	t.minFilter = LinearMipmapLinearFilter;
	t.magFilter = LinearFilter;
	t.anisotropy = 4;
	t.needsUpdate = true;
	return t;

}
