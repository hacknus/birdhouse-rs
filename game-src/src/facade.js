// Procedural facades and roofs for the LiDAR/swisstopo building geometry, in the flat-colour
// "tiny city" style: every building gets its own plaster colour, bay rhythm, storeys, window
// type (rectangular / arched / ribbon / shop), cornices, plinth, quoins, roof colour; windows
// light up at night. Everything is derived from per-vertex wall data baked by tools/build-city.mjs:
//   aWall = (u along the wall, wall length, height above ground, eave height)   [metres]
//   aBld  = (bay width, hash 1, hash 2, kind)
//   kind: 0 house, 1 open building, 2 church, 3 high-rise, 4+ other, 10+ landmark styles

import { G6 } from './g6.js';

// uOp*: an oriented box (centre + w=1 | right + half width | up + half height | normal + half depth) in which wall fragments are
// discarded: the window opening of the office behind the birdhouse (src/office.js); w=0 = off
export const facadeUniforms = {
	uNight: { value: 0 }, uTime: { value: 0 },
	uOpC: { value: [ 0, 0, 0, 0 ] }, uOpR: { value: [ 1, 0, 0, 0 ] }, uOpU: { value: [ 0, 1, 0, 0 ] }, uOpN: { value: [ 0, 0, 1, 0 ] },
};
const F = v => Number( v ).toFixed( 4 );
const G6_DEFS = `
#define G6_PITCH ${F( G6.PITCH )}
#define G6_END ${F( G6.END )}
#define G6_END_L ${F( G6.END_L )}
#define G6_POST_NARROW ${F( G6.POST_NARROW )}
#define G6_POST_WIDE ${F( G6.POST_WIDE )}
#define G6_FRAME ${F( G6.FRAME )}
#define G6_SILL ${F( G6.SILL )}
#define G6_WIN_H ${F( G6.WIN_H )}
`;

const VERT_DECL = `
attribute vec4 aWall;
attribute vec4 aBld;
attribute vec4 aTint;      // measured roof colour (rgb, a = 1 when measured)
varying vec2 vUV;          // (u along the wall, height above ground): interpolated
flat varying vec4 vFlat;   // (wall length, eave height, unused, unused): constant per face
flat varying vec4 vBld;    // per building constants; flat, because hashing an interpolated float amplifies rounding noise
flat varying vec4 vTint;
varying vec3 vWN;
varying vec3 vWP;
`;

const FRAG_DECL = G6_DEFS + `
varying vec2 vUV;
flat varying vec4 vFlat;
flat varying vec4 vBld;
flat varying vec4 vTint;
varying vec3 vWN;
varying vec3 vWP;
uniform float uNight;
uniform vec4 uOpC;
uniform vec4 uOpR;
uniform vec4 uOpU;
uniform vec4 uOpN;
float fHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float fHash3( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
// signed distance (positive inside) of a window opening: width w, height h, bottom at y = 0, optional round arch
float winD( vec2 p, float w, float h, float arch ) {
	float dx = w * 0.5 - abs( p.x );
	float d = min( dx, min( p.y, h - p.y ) );
	if ( arch > 0.5 ) {
		float r = w * 0.5;
		float cy = h - r;
		if ( p.y > cy ) d = min( d, r - length( vec2( p.x, p.y - cy ) ) );
	}
	return d;
}
float boxD( vec2 p, vec2 lo, vec2 hi ) {
	return min( min( p.x - lo.x, hi.x - p.x ), min( p.y - lo.y, hi.y - p.y ) );
}

// ---------------------------------------------------------------- landmark buildings (kind 10+, see tools/landmarks.mjs)
//   style 0 University main building (1903): rusticated ground floor, pilasters, red-framed windows, mansard with dormers
//   style 1 Hochschulstrasse 6 (1877): banded ground floor, hoods and pediments, lisenes, mansard with dormers
//   style 2 Institute of Exact Sciences, ExWi (1959-63): limestone piers, ribbon windows over grey-green spandrels, glazed ground floor under a slab
//   style 3 railway station / Postparc: glazed curtain wall over a columned shop-front storey
//   style 4 Gesellschaftsstrasse 6: dark exposed-aggregate concrete, ribbon of tall panes in three-pane offices (grid: src/g6.js)
vec3 lmAverage( float s ) {
	if ( s < 0.5 ) return vec3( 0.74, 0.71, 0.62 );
	if ( s < 1.5 ) return vec3( 0.73, 0.70, 0.61 );
	if ( s < 2.5 ) return vec3( 0.60, 0.58, 0.54 );
	if ( s < 3.5 ) return vec3( 0.30, 0.40, 0.44 );
	return vec3( 0.27, 0.26, 0.245 );
}
float lmStoreyH( float s ) { return s < 0.5 ? 5.4 : s < 1.5 ? 5.2 : s < 2.5 ? 3.6 : s < 3.5 ? 3.8 : 3.76; }
float vNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( fHash( i ), fHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( fHash( i + vec2( 0.0, 1.0 ) ), fHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// exposed-aggregate concrete: grey cement paste with light and dark pebbles; the pebbles fade out when a pixel covers more than ~2 cm
vec3 g6Concrete( vec2 p, float aa ) {
	float k = 1.0 - smoothstep( 0.006, 0.03, aa );
	vec2 q = p * 90.0, c = floor( q );
	float a = fHash( c ), b = fHash( c + 17.3 ), d = fHash( c + 5.1 );
	vec2 f = fract( q ) - 0.5 - 0.3 * vec2( b - 0.5, d - 0.5 );
	float peb = smoothstep( 0.3 + 0.12 * a, 0.16 + 0.12 * a, length( f ) ); // round pebbles, ~1 cm
	vec3 cem = vec3( 0.235, 0.224, 0.21 ) * ( 0.92 + 0.16 * b );
	vec3 stone = mix( vec3( 0.14, 0.133, 0.127 ), vec3( 0.37, 0.35, 0.32 ), step( 0.5, d ) ) * ( 0.8 + 0.4 * a );
	vec3 col = mix( stone, cem, peb );
	col = mix( cem * 1.06, col, k ); // far away only the average is left
	col *= 0.94 + 0.1 * vNoise( p * vec2( 0.5, 0.8 ) ); // slow mottling from the casting and the weather
	return col;
}
// glass of the office windows: sky with the dark branches of the trees in front of the building mirrored in it
vec3 g6Glass( vec2 q, vec2 wp, float rnd, float wh ) {
	vec3 sky = mix( vec3( 0.17, 0.22, 0.31 ), vec3( 0.34, 0.42, 0.54 ), clamp( q.y / wh, 0.0, 1.0 ) );
	float tr = 0.4 * vNoise( wp * vec2( 4.0, 4.5 ) ) + 0.35 * vNoise( wp * vec2( 11.0, 12.5 ) + 3.0 ) + 0.25 * vNoise( wp * vec2( 27.0, 30.0 ) + 7.0 );
	return mix( sky, vec3( 0.075, 0.07, 0.07 ), smoothstep( 0.3, 0.7, tr ) * 0.62 ) * ( 0.85 + 0.25 * rnd );
}
// 1 on lines that repeat every 'period' metres, with half-width w
float lmLine( float x, float period, float w, float aa ) {
	float f = fract( x / period );
	return smoothstep( w + aa, w - aa, min( f, 1.0 - f ) * period );
}
// window: opening q = (x from the axis, y from the sill), frame ring, glass with sky gradient, optional glazing bars
void lmGlazing( inout vec3 col, inout float glow, vec2 q, float ww, float wh, float arch, vec3 frameCol, float frameW, float rnd, float aa, float bars ) {
	float d0 = winD( q, ww, wh, arch );
	float fr = smoothstep( -aa, aa, d0 );
	float gl = smoothstep( -aa, aa, d0 - frameW );
	col = mix( col, frameCol * ( 0.82 + 0.18 * smoothstep( 0.0, 0.15, d0 ) ), fr );
	vec3 g = mix( vec3( 0.12, 0.16, 0.23 ), vec3( 0.50, 0.60, 0.70 ), clamp( q.y / max( wh, 0.1 ) * 0.9 + 0.1, 0.0, 1.0 ) ) * ( 0.85 + 0.3 * rnd );
	g *= 0.86 + 0.14 * smoothstep( 0.0, 0.4, d0 - frameW );
	float bar = bars * max( smoothstep( 0.03 + aa, 0.03 - aa, abs( q.x ) ), smoothstep( 0.028 + aa, 0.028 - aa, abs( q.y - wh * 0.64 ) ) );
	col = mix( col, mix( g, frameCol, bar ), gl );
	glow = max( glow, gl * ( 1.0 - bar ) * step( 0.55, rnd ) );
}
void lmWall( inout vec3 col, inout float glow, float u, float v, float L, float eave, float off, float lmk, float bayT, float h1, float aa ) {
	float eaveE = eave - off, v2 = v - off;
	if ( v2 < 0.0 ) {
		// concrete plinth of a building that is built into the slope
		col = vec3( 0.58, 0.58, 0.55 ) * ( 0.94 + 0.08 * fHash( floor( vec2( u * 1.6, v ) ) ) );
		col *= 1.0 - 0.18 * lmLine( v, 1.2, 0.02, aa );
		return;
	}
	float sh = lmStoreyH( lmk );
	float nF = max( 1.0, floor( eaveE / sh + 0.5 ) );
	float fh = eaveE / nF;
	float nB = max( 1.0, floor( L / bayT + 0.5 ) );
	float bw = L / nB;
	float cu = u / bw;
	float bayId = floor( cu );
	float row = floor( v2 / fh );
	vec2 p = vec2( ( fract( cu ) - 0.5 ) * bw, v2 - row * fh );
	float rnd = fHash( vec2( bayId * 1.7 + h1 * 31.0, row * 3.1 + lmk ) );
	vec3 lite = vec3( 0.89, 0.86, 0.78 );
	if ( v2 > eaveE + 0.12 ) {
		float t = v2 - eaveE;
		if ( lmk < 1.5 ) {
			// mansard roof, steep part: slate with a dormer in every bay
			col = vec3( 0.26, 0.28, 0.33 ) * ( 0.92 + 0.12 * fHash( vec2( floor( u * 3.0 ), floor( t * 3.0 ) ) ) );
			col *= 1.0 - 0.18 * lmLine( t, 0.38, 0.02, aa );
			vec2 q = vec2( p.x, t - 0.7 );
			col = mix( col, lite * 0.95, smoothstep( -aa, aa, boxD( q, vec2( -0.8, -0.15 ), vec2( 0.8, 2.0 ) ) ) );
			lmGlazing( col, glow, q, 1.0, 1.7, 1.0, vec3( 0.90, 0.87, 0.80 ), 0.09, rnd, aa, 1.0 );
		} else if ( lmk > 3.5 ) {
			col = g6Concrete( vec2( u, v2 ), aa ); // roof structures of the office block: the same concrete
		} else {
			col = vec3( 0.60, 0.61, 0.60 );
		}
		return;
	}
	if ( lmk < 0.5 ) {
		// ---- University main building
		vec3 ash = vec3( 0.80, 0.77, 0.67 );
		col = ash * ( 0.95 + 0.07 * fHash( floor( vec2( u * 1.1, v2 * 1.1 ) ) ) );
		if ( row < 0.5 ) {
			float course = floor( v2 / 0.6 );
			col = vec3( 0.66, 0.63, 0.56 ) * ( 0.93 + 0.09 * fHash( floor( vec2( u * 0.9 + course * 0.37, course ) ) ) );
			col *= 1.0 - 0.30 * max( lmLine( v2, 0.6, 0.02, aa ), lmLine( u + course * 0.55, 1.1, 0.02, aa ) );
		} else {
			col *= 1.0 - 0.07 * lmLine( v2, 0.75, 0.012, aa );
			col = mix( col, lite, step( bw * 0.5 - 0.32, abs( p.x ) ) * 0.9 );
		}
		if ( row < 0.5 && p.y > fh - 0.35 ) col = lite * 0.97;
		if ( row > nF - 1.5 && p.y > fh - 0.75 ) col = lite * ( p.y > fh - 0.3 ? 1.0 : 0.9 );
		vec3 frame = vec3( 0.40, 0.15, 0.11 );
		if ( row < 0.5 ) {
			lmGlazing( col, glow, vec2( p.x, p.y - 1.1 ), 1.35, 3.0, 1.0, frame, 0.10, rnd, aa, 1.0 );
		} else {
			float wy = 1.05, wh = fh - 2.3;
			vec2 q = vec2( p.x, p.y - wy );
			if ( row < 1.5 ) {
				float baluster = 0.86 + 0.12 * step( 0.5, fract( q.x * 6.0 ) );
				col = mix( col, lite * baluster, smoothstep( -aa, aa, boxD( q, vec2( -0.95, -0.9 ), vec2( 0.95, -0.12 ) ) ) );
			}
			col = mix( col, lite, smoothstep( -aa, aa, boxD( q, vec2( -1.0, wh + 0.02 ), vec2( 1.0, wh + 0.40 ) ) ) );
			col = mix( col, lite, smoothstep( -aa, aa, boxD( q, vec2( -0.95, -0.14 ), vec2( 0.95, 0.03 ) ) ) );
			lmGlazing( col, glow, q, 1.5, wh, 0.0, frame, 0.10, rnd, aa, 1.0 );
		}
	} else if ( lmk < 1.5 ) {
		// ---- Hochschulstrasse 6
		vec3 pl = vec3( 0.77, 0.74, 0.65 );
		col = pl * ( 0.96 + 0.05 * fHash( floor( vec2( u * 0.8, v2 * 0.8 ) ) ) );
		if ( row < 0.5 ) {
			col = vec3( 0.70, 0.66, 0.57 ) * ( 0.94 + 0.08 * fHash( floor( vec2( u * 1.1, v2 * 1.7 ) ) ) );
			col *= 1.0 - 0.28 * lmLine( v2, 0.6, 0.02, aa );
		}
		float bnd = bayId + step( 0.0, p.x );
		col = mix( col, lite * 0.97, step( 0.5, row ) * ( 1.0 - step( 0.5, abs( mod( bnd, 4.0 ) ) ) ) * step( bw * 0.5 - 0.26, abs( p.x ) ) );
		col = mix( col, lite * 0.97, step( fh - 0.3, p.y ) * 0.9 );
		if ( row > nF - 1.5 && p.y > fh - 0.8 ) col = lite * ( p.y > fh - 0.35 ? 1.0 : 0.88 );
		vec3 frame = vec3( 0.91, 0.89, 0.83 );
		if ( row < 0.5 ) {
			lmGlazing( col, glow, vec2( p.x, p.y - 1.0 ), 1.2, 2.7, 1.0, frame, 0.09, rnd, aa, 1.0 );
		} else {
			float wy = 0.95, wh = row < 1.5 ? 2.9 : 2.6;
			vec2 q = vec2( p.x, p.y - wy );
			if ( row < 1.5 ) {
				// first floor: alternating triangular and straight window hoods
				float tri = min( wh + 0.05 + 0.55 * ( 1.0 - abs( q.x ) / 0.95 ) - q.y, q.y - ( wh + 0.05 ) );
				float hood = mod( bayId, 2.0 ) < 0.5 ? min( tri, 0.95 - abs( q.x ) ) : boxD( q, vec2( -0.95, wh + 0.03 ), vec2( 0.95, wh + 0.32 ) );
				col = mix( col, lite, smoothstep( -aa, aa, hood ) );
			} else {
				col = mix( col, lite, smoothstep( -aa, aa, boxD( q, vec2( -0.85, wh + 0.03 ), vec2( 0.85, wh + 0.26 ) ) ) );
			}
			col = mix( col, lite, smoothstep( -aa, aa, boxD( q, vec2( -0.85, -0.13 ), vec2( 0.85, 0.03 ) ) ) );
			lmGlazing( col, glow, q, 1.2, wh, 0.0, frame, 0.09, rnd, aa, 1.0 );
		}
	} else if ( lmk < 2.5 ) {
		// ---- Institute of Exact Sciences (ExWi; Hans and Gret Reinhard, 1959-63). From photographs of the building: board-formed
		// pale concrete (panel joints, tie holes) with closed end piers; upper floors have a ribbon of two-light windows (white frames,
		// silver venetian blinds) over a thin blue-grey sill strip and a plain concrete band; a pale slab edge closes each storey.
		// Ground floor: glazing under a projecting slab. See docs/game.md for the sources.
		vec3 conc = vec3( 0.60, 0.58, 0.53 ), slabC = vec3( 0.80, 0.79, 0.75 ), blue = vec3( 0.40, 0.47, 0.53 );
		float mot = 0.93 + 0.10 * vNoise( vec2( u, v2 ) * vec2( 0.8, 1.3 ) ) + 0.035 * fHash( floor( vec2( u, v2 ) * 16.0 ) );
		col = conc * mot;
		col *= 1.0 - 0.16 * max( lmLine( u, 2.4, 0.006, aa ), lmLine( v2, 1.2, 0.006, aa ) );
		vec2 th = vec2( ( fract( u / 1.2 + 0.25 ) - 0.5 ) * 1.2, ( fract( v2 / 0.6 + 0.25 ) - 0.5 ) * 0.6 );
		col *= 1.0 - 0.38 * ( 1.0 - smoothstep( 0.02, 0.08, aa ) ) * smoothstep( 0.028 + aa, 0.028 - aa, length( th ) );
		float pierA = L > 12.0 ? 1.4 : 0.9, pierB = L > 12.0 ? 4.4 : 0.9;
		if ( u > pierA && u < L - pierB ) {
			float y = p.y;
			float un = 1.5, unit = floor( ( u - pierA ) / un );
			float xc = ( u - pierA ) - ( unit + 0.5 ) * un;
			float pr = fHash( vec2( unit + h1 * 17.0, row ) );
			if ( row < 0.5 ) {
				float glBot = 0.4, glTop = fh - 0.55;
				float inG = smoothstep( -aa, aa, min( y - glBot, glTop - y ) );
				vec3 g = mix( vec3( 0.07, 0.10, 0.13 ), vec3( 0.40, 0.50, 0.58 ), clamp( ( y - glBot ) / ( glTop - glBot ) * 0.8 + 0.1 * pr, 0.0, 1.0 ) ) * ( 0.8 + 0.4 * pr );
				g *= 1.0 - 0.4 * smoothstep( glTop - 1.3, glTop, y ); // in the shadow of the canopy
				float blindG = step( 0.62, pr ) * step( glTop - 0.5 - 1.6 * pr, y );
				g = mix( g, vec3( 0.66, 0.68, 0.69 ) * ( 0.9 + 0.1 * step( 0.5, fract( y / 0.05 ) ) ), blindG );
				col = mix( col, vec3( 0.46, 0.46, 0.44 ), smoothstep( aa, -aa, y - glBot ) ); // concrete plinth under the glass wall
				col = mix( col, g, inG );
				col = mix( col, vec3( 0.20, 0.21, 0.22 ), inG * lmLine( u, 1.5, 0.04, aa ) );
				col = mix( col, slabC, smoothstep( -aa, aa, y - ( fh - 0.5 ) ) ); // the projecting slab
				glow = inG * ( 1.0 - blindG ) * step( 0.55, fHash( vec2( floor( u / 3.0 ) + h1 * 7.0, 11.0 ) ) );
			} else {
				float sp0 = 1.30, sp1 = 1.62, wTop = fh - 0.28;
				if ( y > wTop ) col = slabC;
				col = mix( col, blue, smoothstep( -aa, aa, min( y - sp0, sp1 - y ) ) );
				float inX = 0.75 - abs( xc ), inY = min( y - sp1, wTop - y );
				col = mix( col, vec3( 0.88, 0.88, 0.86 ), smoothstep( -aa, aa, min( inX, inY ) ) ); // white frame
				float lc = xc < 0.0 ? xc + 0.375 : xc - 0.375;
				float inG = smoothstep( -aa, aa, min( 0.375 - abs( lc ) - 0.04, inY - 0.045 ) ); // two lights per unit
				vec3 g = mix( vec3( 0.15, 0.19, 0.25 ), vec3( 0.52, 0.60, 0.68 ), clamp( ( y - sp1 ) / ( wTop - sp1 ) * 0.9 + 0.2 * pr - 0.1, 0.0, 1.0 ) ) * ( 0.82 + 0.3 * pr );
				float blind = step( 0.64, fHash( vec2( unit * 1.9 + h1 * 5.0, row + ( xc < 0.0 ? 0.0 : 0.5 ) ) ) );
				float drop = 0.3 + 0.65 * fHash( vec2( unit + 9.0, row * 2.0 + h1 * 3.0 ) );
				float inBl = blind * step( wTop - drop * ( wTop - sp1 ), y );
				g = mix( g, vec3( 0.64, 0.66, 0.67 ) * ( 0.88 + 0.12 * step( 0.5, fract( y / 0.05 ) ) ), inBl );
				col = mix( col, g, inG );
				glow = inG * ( 1.0 - inBl ) * step( 0.62, fHash( vec2( floor( u / 2.4 ) + h1 * 7.0, row + 5.0 ) ) );
			}
		}
	} else if ( lmk < 3.5 ) {
		// ---- railway station / Postparc
		if ( row < 0.5 ) {
			vec3 dk = vec3( 0.10, 0.13, 0.16 ) * ( 0.9 + 0.4 * fHash( vec2( floor( u / 3.5 ), 2.0 ) ) );
			float colm = step( abs( mod( u + 3.5, 7.0 ) - 3.5 ), 0.4 );
			col = mix( dk, vec3( 0.62, 0.63, 0.63 ), colm );
			col = mix( col, vec3( 0.55, 0.62, 0.66 ), 0.35 * smoothstep( 0.4, fh, p.y ) * ( 1.0 - colm ) );
			glow = ( 1.0 - colm ) * step( 0.35, fHash( vec2( floor( u / 3.5 ) + h1 * 9.0, 3.0 ) ) ) * step( 0.4, p.y ) * step( p.y, fh - 0.4 );
		} else {
			float pan = 1.5;
			float rr = fHash( vec2( floor( u / pan ) + h1 * 13.0, row ) );
			float mull = max( lmLine( u, pan, 0.03, aa ), step( fh - 0.06, p.y ) + step( p.y, 0.06 ) );
			vec3 g = mix( vec3( 0.11, 0.20, 0.24 ), vec3( 0.55, 0.68, 0.74 ), clamp( 0.2 + 0.55 * v2 / eaveE + 0.3 * rr, 0.0, 1.0 ) );
			float spand = smoothstep( 0.9 + aa, 0.9 - aa, p.y );
			g = mix( g, vec3( 0.20, 0.27, 0.28 ), spand );
			col = mix( g, vec3( 0.70, 0.72, 0.72 ), clamp( mull, 0.0, 1.0 ) );
			glow = ( 1.0 - clamp( mull, 0.0, 1.0 ) ) * ( 1.0 - spand ) * step( 0.7, rr );
		}
		if ( v2 > eaveE - 0.8 ) col = mix( col, vec3( 0.72, 0.73, 0.72 ), step( eaveE - 0.8, v2 ) ); // parapet
	} else {
		// ---- Gesellschaftsstrasse 6 (grid and measurements: src/g6.js, photographs in docs/images)
		col = g6Concrete( vec2( u, v2 ), aa );
		col *= 1.0 - 0.16 * lmLine( v2, fh, 0.008, aa ) * step( L, 16.0 ); // panel joints of the plain end walls, at every floor line
		float y = p.y;
		float y0 = row < 0.5 ? 0.42 : G6_SILL, y1 = y0 + ( row < 0.5 ? 1.2 : G6_WIN_H );
		vec3 alu = vec3( 0.66, 0.68, 0.69 );
		float P = G6_PITCH, x = u - G6_END;
		float nP = floor( ( L - G6_END - G6_END_L ) / P );
		float rnd2 = fHash( vec2( floor( x / P ) * 1.3 + h1 * 29.0, row * 7.1 + 2.0 ) );
		bool ribbon = L > 16.0 && x > 0.0 && x < nP * P;
		float xc = x - ( floor( x / P ) + 0.5 ) * P, xl = -P * 0.5, xr = P * 0.5;
		if ( ribbon ) {
			float k = floor( x / P );
			// posts: a wide one after every third pane (boundary 1, 4, 7 ... counted from the right end), narrow mullions between
			xl += k < 0.5 ? 0.0 : ( abs( mod( k, 3.0 ) - 1.0 ) < 0.5 ? G6_POST_WIDE : G6_POST_NARROW ) * 0.5;
			xr -= ( k + 1.0 > nP - 0.5 ) ? 0.0 : ( abs( mod( k + 1.0, 3.0 ) - 1.0 ) < 0.5 ? G6_POST_WIDE : G6_POST_NARROW ) * 0.5;
		} else if ( L <= 16.0 ) {
			// end walls: one column of single windows near the corner
			x = u - L * 0.8; xc = x; xl = -0.55; xr = 0.55; ribbon = row > 0.5 && abs( x ) < 0.6;
			y0 = 0.95; y1 = 2.3;
		}
		if ( ribbon ) {
			float inX = min( xc - xl, xr - xc ), inY = min( y - y0, y1 - y );
			col = mix( col, alu, smoothstep( -aa, aa, min( inX, inY ) ) );
			float gl = smoothstep( -aa, aa, min( inX, inY ) - G6_FRAME );
			float wh = y1 - y0;
			float hasBlind = step( 0.8, rnd2 );
			float bl = ( 0.35 + 0.6 * fHash( vec2( rnd2 * 91.0, row ) ) ) * wh;
			float inBl = hasBlind * step( y1 - bl, y );
			vec3 g = g6Glass( vec2( xc, y - y0 ), vec2( u, v2 ), rnd2, wh );
			g = mix( g, vec3( 0.56, 0.57, 0.56 ) * ( 0.86 + 0.14 * step( 0.5, fract( y / 0.05 ) ) ), inBl );
			col = mix( col, g, gl );
			col = mix( col, alu, gl * smoothstep( 0.02 + aa, 0.02 - aa, abs( y - ( y1 - 0.42 ) ) ) ); // transom of the tilt-and-turn sashes
			glow = gl * ( 1.0 - inBl ) * step( 0.82, fHash( vec2( rnd2 * 13.0, row + 3.0 ) ) ) * ( 0.26 + 0.2 * smoothstep( y0, y1, y ) ); // dim warm, brighter towards the ceiling lamps; full strength washed out to flat white
		}
		if ( L > 16.0 && x > 0.0 && x < nP * P ) {
			// aluminium sill along the whole ribbon, and the shadow it throws on the concrete
			col = mix( col, alu * 0.85, smoothstep( -aa, aa, min( y - ( y0 - 0.07 ), y0 - y ) ) );
			col *= 1.0 - 0.28 * step( y, y0 - 0.07 ) * smoothstep( y0 - 0.45, y0 - 0.07, y );
		}
		if ( v2 > eaveE - 0.13 ) col = mix( col, vec3( 0.42, 0.43, 0.44 ), smoothstep( -aa, aa, v2 - ( eaveE - 0.13 ) ) ); // metal coping
	}
}
`;

const FRAG_MAIN = `
float bgGlow = 0.0;
// derivatives must be taken in uniform control flow, so do it before any branching
float fwU = fwidth( vUV.x ), fwV = fwidth( vUV.y ), fwSlope = fwidth( vWP.y * 2.8 );
if ( uOpC.w > 0.5 ) {
	// the window opening of the office: no wall here, the 3D office behind it (src/office.js) shows through
	vec3 od = vWP - uOpC.xyz;
	if ( abs( dot( od, uOpR.xyz ) ) < uOpR.w && abs( dot( od, uOpU.xyz ) ) < uOpU.w && abs( dot( od, uOpN.xyz ) ) < uOpN.w ) discard;
}
{
	// exact face normal from screen-space derivatives: the baked vertices are welded across roof planes, so vertex normals blur the facets
	vec3 wn = normalize( cross( dFdx( vWP ), dFdy( vWP ) ) );
	float h1 = vBld.y, h2 = vBld.z, kind = vBld.w;
	if ( abs( wn.y ) > 0.35 ) {
		// ------------------------------------------------ roof
		vec3 roof;
		float pick = h1;
		// measured roof colour from the orthophoto (the photo is already lit: lift it a little so it survives our own lighting)
		bool measured = vTint.w > 0.5 && ( kind < 9.5 || kind > 11.5 );
		vec3 meas = pow( vTint.rgb, vec3( 2.2 ) ) * 1.6;
		meas = min( vec3( 1.0 ), mix( vec3( dot( meas, vec3( 0.2126, 0.7152, 0.0722 ) ) ), meas, 1.2 ) ); // the orthophoto is a little hazy: slightly more chroma
		if ( wn.y > 0.992 ) {
			roof = mix( vec3( 0.60, 0.60, 0.61 ), vec3( 0.50, 0.51, 0.53 ), h2 ) * ( 0.97 + 0.05 * fHash( floor( vWP.xz * 0.3 ) ) );
			if ( measured ) roof = meas * ( 0.96 + 0.07 * fHash( floor( vWP.xz * 0.3 ) ) );
		} else {
			if ( kind > 9.5 && kind < 11.5 ) roof = vec3( 0.27, 0.29, 0.34 ) * 1.25; // landmark: dark slate (mansard and domes)
			else if ( pick < 0.38 ) roof = vec3( 0.66, 0.33, 0.25 );       // terracotta
			else if ( pick < 0.62 ) roof = vec3( 0.53, 0.28, 0.23 );  // brown red
			else if ( pick < 0.86 ) roof = vec3( 0.30, 0.35, 0.46 );  // slate blue
			else roof = vec3( 0.34, 0.37, 0.43 );                     // grey slate
			if ( kind < 9.5 || kind > 11.5 ) roof *= 0.92 + 0.16 * h2;
			if ( measured ) roof = meas * ( 0.95 + 0.1 * h2 );
			float slope = vWP.y * 2.8 + dot( vWP.xz, normalize( wn.xz + 1e-4 ) ) * 0.0;
			float fw = fwSlope;
			float row = smoothstep( 0.0, 0.14 + fw, fract( slope ) );
			roof *= mix( 0.87, 1.0, mix( row, 0.55, smoothstep( 0.12, 0.4, fw ) ) );
		}
		diffuseColor.rgb = roof;
	} else {
		// ------------------------------------------------ wall
		float u = vUV.x, L = vFlat.x, v = vUV.y - 5.0, eave = vFlat.y;
		float bayT = vBld.x;
		// plaster palette per building
		vec3 plaster;
		float pc = h1;
		if ( pc < 0.16 ) plaster = vec3( 0.86, 0.76, 0.58 );        // sandstone
		else if ( pc < 0.30 ) plaster = vec3( 0.91, 0.86, 0.72 );   // cream
		else if ( pc < 0.42 ) plaster = vec3( 0.89, 0.72, 0.58 );   // salmon
		else if ( pc < 0.52 ) plaster = vec3( 0.93, 0.80, 0.52 );   // ochre yellow
		else if ( pc < 0.62 ) plaster = vec3( 0.78, 0.82, 0.70 );   // sage
		else if ( pc < 0.72 ) plaster = vec3( 0.82, 0.77, 0.70 );   // warm grey
		else if ( pc < 0.82 ) plaster = vec3( 0.72, 0.75, 0.67 );   // grey-green molasse sandstone (Bern)
		else if ( pc < 0.92 ) plaster = vec3( 0.88, 0.62, 0.52 );   // terracotta pink
		else plaster = vec3( 0.80, 0.70, 0.62 );
		if ( kind > 1.5 && kind < 2.5 ) plaster = vec3( 0.80, 0.72, 0.58 ); // church: sandstone
		bool lm = kind > 9.5;
		if ( lm ) plaster = lmAverage( kind - 10.0 );
		bool modern = ( kind > 2.5 && kind < 3.5 ) || ( ! lm && h2 > 0.86 );
		bool church = kind > 1.5 && kind < 2.5;
		if ( modern ) plaster = mix( vec3( 0.80, 0.80, 0.78 ), plaster, 0.25 );
		vec3 stone = mix( plaster, vec3( 0.93, 0.90, 0.82 ), 0.7 );
		vec3 dark = plaster * 0.62;
		vec3 col = plaster * ( 0.97 + 0.05 * fHash( floor( vec2( u, v ) * 4.0 ) ) );

		float nB = max( 1.0, floor( L / bayT + 0.5 ) );
		float bw = L / nB;
		float nF = max( 1.0, floor( eave / ( church ? 6.0 : 3.1 ) + 0.5 ) );
		float fh = eave / nF;
		float cu = u / bw, cv = v / fh;
		vec2 cell = vec2( floor( cu ), floor( cv ) );
		float fwx = fwU / bw, fwy = fwV / fh;
		vec2 p = vec2( ( fract( cu ) - 0.5 ) * bw, fract( cv ) * fh );
		float aa = min( max( fwU, fwV ), 0.5 ) * 0.7 + 1e-4;
		float rnd = fHash( cell + vec2( h1 * 91.0, h2 * 57.0 ) );
		bool wide = L > 2.2 && eave > 2.2;
		bool top = v > eave + 0.25;
		float ground = step( cell.y, 0.5 );
		float shop = step( 0.62, h2 ) * ground * ( modern ? 0.0 : 1.0 );
		float arched = step( 0.52, fHash( vec2( h1 * 13.0, 5.0 ) ) );
		float shutters = step( 0.62, fHash( vec2( h2 * 17.0, 9.0 ) ) );

		if ( lm ) {
			float aaL = min( max( fwU, fwV ), 0.5 ) * 0.7 + 1e-4;
			lmWall( col, bgGlow, u, v, L, eave, h2 * 32.0, kind - 10.0, bayT, h1, aaL );
		} else {
		// base architecture
		// plinth
		if ( v < 0.9 ) col = mix( col, dark * 1.05, smoothstep( 0.9 + aa, 0.9 - aa, v ) );
		// quoins at the wall ends
		float qe = min( u, L - u );
		if ( ! modern && L > 3.0 && qe < 0.42 && ! top ) col = mix( col, stone, smoothstep( 0.42 + aa, 0.42 - aa, qe ) );
		// string courses between storeys and the eave cornice
		if ( ! modern && cell.y > 0.5 && p.y < 0.16 && ! top ) col = mix( col, stone, smoothstep( 0.16 + aa, 0.16 - aa, p.y ) );
		float ce = v - eave;
		if ( ce > -0.28 && ce < 0.18 ) col = mix( col, ce > 0.0 ? stone * 0.9 : stone, smoothstep( -0.28, -0.28 + aa * 2.0, ce ) * smoothstep( 0.18 + aa, 0.18 - aa, ce ) );
		float under = smoothstep( 0.9, 0.0, eave + 0.2 - v );
		if ( ce < -0.28 && ce > -0.9 ) col *= 0.93 + 0.07 * smoothstep( -0.9, -0.28, ce );

		if ( wide && ! top && L > 1.8 && v > 0.0 ) {
			if ( church ) {
				// tall pointed-arch windows in the nave / tower walls
				float cw = 2.6 + 0.0, nb = max( 1.0, floor( L / 5.0 + 0.5 ) ), bw2 = L / nb;
				vec2 q = vec2( ( fract( u / bw2 ) - 0.5 ) * bw2, v - 2.5 );
				float d = winD( q, 1.5, 4.2, 1.0 );
				float m = smoothstep( -aa, aa, d );
				col = mix( col, stone, smoothstep( -aa, aa, d + 0.18 ) );
				vec3 gl = mix( vec3( 0.16, 0.20, 0.30 ), vec3( 0.42, 0.52, 0.66 ), clamp( q.y / 4.0 + 0.4, 0.0, 1.0 ) );
				col = mix( col, gl, m );
				bgGlow = m * step( 0.45, fHash( vec2( floor( u / bw2 ), h1 ) ) );
			} else if ( modern ) {
				// ribbon windows: continuous glazing between thin piers
				float pier = 0.28;
				float bandD = min( p.y - fh * 0.22, fh * 0.80 - p.y );
				float pierD = abs( p.x ) - ( bw * 0.5 - pier );
				float d = min( bandD, -pierD );
				if ( ground > 0.5 && rnd > 0.55 ) d = min( p.y - 0.15, fh * 0.9 - p.y );
				float m = smoothstep( -aa, aa, d );
				float fr = smoothstep( -aa, aa, d + 0.07 );
				col = mix( col, stone * 0.8, fr );
				vec3 gl = mix( vec3( 0.14, 0.20, 0.28 ), vec3( 0.55, 0.68, 0.78 ), clamp( p.y / fh, 0.0, 1.0 ) );
				col = mix( col, gl, m );
				bgGlow = m * step( 0.5, fHash( cell + vec2( 3.0, h1 * 40.0 ) ) );
			} else {
				float ww = clamp( bw * 0.46, 0.75, 1.5 );
				float wh = fh * ( 0.5 + 0.1 * h2 );
				float wy = fh * 0.27;
				float doorBay = ( ground > 0.5 && fHash( vec2( floor( cu ), h1 * 20.0 ) ) > 0.82 ) ? 1.0 : 0.0;
				if ( shop > 0.5 ) { ww = clamp( bw * 0.78, 1.2, 3.4 ); wh = fh * 0.62; wy = fh * 0.16; }
				if ( doorBay > 0.5 ) { ww = 1.15; wh = min( fh * 0.74, 2.4 ); wy = 0.0; }
				vec2 q = vec2( p.x, p.y - wy );
				float ar = ( arched > 0.5 || ground > 0.5 && shop > 0.5 || doorBay > 0.5 ) ? 1.0 : 0.0;
				float d = winD( q, ww, wh, ar );
				// hood / lintel + sill + shutters
				float hood = boxD( q, vec2( - ww * 0.5 - 0.12, wh - 0.05 ), vec2( ww * 0.5 + 0.12, wh + 0.2 ) );
				if ( ar < 0.5 && cell.y > 0.5 && arched < 0.5 ) col = mix( col, stone, smoothstep( -aa, aa, hood ) );
				float sill = boxD( q, vec2( - ww * 0.5 - 0.1, - 0.14 ), vec2( ww * 0.5 + 0.1, 0.02 ) );
				if ( doorBay < 0.5 ) col = mix( col, stone, smoothstep( -aa, aa, sill ) );
				if ( shutters > 0.5 && shop < 0.5 && doorBay < 0.5 && bw > 2.4 ) {
					float sh = max( boxD( q, vec2( ww * 0.5 + 0.06, 0.0 ), vec2( ww * 0.5 + 0.06 + ww * 0.42, wh ) ), boxD( q, vec2( - ww * 0.5 - 0.06 - ww * 0.42, 0.0 ), vec2( - ww * 0.5 - 0.06, wh ) ) );
					vec3 shc = h1 > 0.5 ? vec3( 0.25, 0.42, 0.30 ) : vec3( 0.55, 0.27, 0.20 );
					col = mix( col, shc * ( 0.9 + 0.2 * rnd ), smoothstep( -aa, aa, sh ) );
				}
				// frame, then glass
				float frame = smoothstep( -aa, aa, d );
				col = mix( col, mix( stone, vec3( 0.96, 0.95, 0.92 ), 0.5 ), frame );
				float gm = smoothstep( -aa, aa, d - 0.09 );
				vec3 gl = mix( vec3( 0.14, 0.19, 0.27 ), vec3( 0.46, 0.60, 0.72 ), clamp( q.y / max( wh, 0.1 ) * 0.9 + 0.1, 0.0, 1.0 ) );
				// mullions / transom
				float mull = 0.0;
				if ( doorBay < 0.5 ) {
					mull = max( smoothstep( 0.035 + aa, 0.035 - aa, abs( q.x ) ) * step( 1.1, ww ), smoothstep( 0.03 + aa, 0.03 - aa, abs( q.y - wh * 0.66 ) ) * step( 1.2, wh ) );
				} else {
					gl = vec3( 0.30, 0.19, 0.12 ); // timber door
				}
				// inset shading
				gl *= 0.85 + 0.15 * smoothstep( 0.0, 0.5, d );
				// curtains / blinds
				float blind = step( 0.7, fHash( cell + vec2( 7.0, h2 * 30.0 ) ) ) * step( 0.0, q.y - wh * 0.45 ) * 0.55;
				gl = mix( gl, vec3( 0.86, 0.83, 0.76 ), blind * 0.5 );
				col = mix( col, mix( gl, stone, mull ), gm );
				bgGlow = gm * ( 1.0 - mull ) * step( 0.5, fHash( cell + vec2( 11.0, h1 * 50.0 ) ) ) * ( doorBay > 0.5 ? 0.0 : 1.0 );
			}
		}
		}
		// far away the window grid is smaller than a pixel: fade to an average facade colour
		float fade = smoothstep( 0.35, 0.9, max( fwx, fwy ) );
		col = mix( col, mix( plaster, vec3( 0.34, 0.42, 0.52 ), 0.28 ), fade );
		bgGlow *= 1.0 - fade;
		// ambient occlusion near the ground and under the eaves
		col *= mix( 0.8, 1.0, smoothstep( 0.0, 2.0, v ) );
		diffuseColor.rgb = col;
	}
}
`;

export function createFacadeMaterial( THREE ) {

	const mat = new THREE.MeshStandardMaterial( { color: 0xffffff, roughness: 0.93, metalness: 0, flatShading: true } );
	mat.onBeforeCompile = shader => {

		shader.uniforms.uNight = facadeUniforms.uNight;
		for ( const k of [ 'uOpC', 'uOpR', 'uOpU', 'uOpN' ] ) shader.uniforms[ k ] = facadeUniforms[ k ];
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\n' + VERT_DECL )
			.replace( '#include <begin_vertex>', '#include <begin_vertex>\n vUV = aWall.xz; vFlat = vec4( aWall.yw, 0.0, 0.0 ); vBld = aBld; vTint = aTint; vWN = normal; vWP = position;' );
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', '#include <common>\n' + FRAG_DECL )
			.replace( '#include <color_fragment>', '#include <color_fragment>\n' + FRAG_MAIN )
			.replace( '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3( 1.0, 0.78, 0.45 ) * bgGlow * uNight * 1.7;' );

	};
	mat.customProgramCacheKey = () => 'birdgame-facade-v7';
	return mat;

}
