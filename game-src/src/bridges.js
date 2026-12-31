// Bridges. The decks come from the city pack: a centre line whose height was measured in the LiDAR surface
// model and pinned to the street at the ends (tools/stage-bridges.mjs). Everything below the deck is generated
// here from the real terrain, following how such structures are built:
//   - where a river runs under the deck there is ONE arch from bank to bank (the Aare bridges have no piers in the
//     water): a stone-faced closed spandrel for road bridges, an open concrete arch with slender columns for the
//     railway viaduct;
//   - on land the deck stands on arches between piers (low crossings only get piers);
//   - the parallel tracks of a railway viaduct are one structure with one deck, ballast and rails per track.
import { Vector3, MathUtils } from 'three';
import { MeshBuilder } from './meshbuilder.js';

const C = {
	asphalt: 0x6c6f76, sidewalk: 0xcdc8bb, stone: 0xb9ad98, stoneDark: 0x9c917e, parapet: 0xc2b9a6, concrete: 0xb2aca1, concreteDark: 0x938d83,
	ballast: 0x8b857c, steel: 0x5b5e64, path: 0xd2c6a5, marking: 0xe9e6dc,
};
const PEDESTRIAN = [ 'footway', 'path', 'cycleway', 'steps', 'pedestrian' ];

export function buildBridges( bridges, terrainY, waterAt ) {

	const b = new MeshBuilder();
	const wet = ( x, z ) => {

		const w = waterAt ? waterAt( x, z ) : NaN;
		return w === w && w - terrainY( x, z ) > 0.25 ? w : NaN;

	};
	for ( const br of bridges ) {

		if ( br.pts.length < 2 ) continue;
		const st = stations( br );
		if ( br.kind !== 'road' ) tracks( b, st, br );
		if ( br.member !== undefined || br.tracksOnly ) continue;
		structure( b, st, br, terrainY, wet );

	}
	return b.empty ? null : b.build();

}

function stations( br ) {

	const pts = br.pts.map( p => new Vector3( p[ 0 ], p[ 1 ], p[ 2 ] ) );
	let s = 0;
	return pts.map( ( p, i ) => {

		const a = pts[ Math.max( 0, i - 1 ) ], c = pts[ Math.min( pts.length - 1, i + 1 ) ];
		const t = new Vector3( c.x - a.x, 0, c.z - a.z ).normalize();
		if ( i > 0 ) s += p.distanceTo( pts[ i - 1 ] );
		return { p, t, n: new Vector3( - t.z, 0, t.x ), s, i };

	} );

}

/** ballast bed and two steel rails along one track (members of a group draw their own track on the shared deck) */
function tracks( b, st, br ) {

	const flush = br.tracksOnly || br.kind === 'tram'; // trams run in the road surface
	const topY = flush ? 0.03 : 0.0;
	const bedH = flush ? 0 : 0.34;
	const at = ( s, lat, dy ) => new Vector3( s.p.x + s.n.x * lat, s.p.y + dy, s.p.z + s.n.z * lat );
	for ( let i = 0; i + 1 < st.length; i ++ ) {

		const s0 = st[ i ], s1 = st[ i + 1 ];
		if ( bedH ) {

			// trapezoid ballast prism
			const bw = 2.35, tw = 1.7;
			b.quad( at( s0, - tw, bedH ), at( s1, - tw, bedH ), at( s1, tw, bedH ), at( s0, tw, bedH ), C.ballast );
			b.quad( at( s0, tw, bedH ), at( s1, tw, bedH ), at( s1, bw, 0 ), at( s0, bw, 0 ), C.ballast );
			b.quad( at( s1, - tw, bedH ), at( s0, - tw, bedH ), at( s0, - bw, 0 ), at( s1, - bw, 0 ), C.ballast );

		}
		for ( const sgn of [ - 1, 1 ] ) {

			const l = sgn * 0.72;
			const y0 = bedH + topY, hgt = 0.16, hw = 0.045;
			b.quad( at( s0, l - hw, y0 + hgt ), at( s1, l - hw, y0 + hgt ), at( s1, l + hw, y0 + hgt ), at( s0, l + hw, y0 + hgt ), C.steel );
			b.quad( at( s0, l - hw, y0 ), at( s1, l - hw, y0 ), at( s1, l - hw, y0 + hgt ), at( s0, l - hw, y0 + hgt ), C.steel );
			b.quad( at( s1, l + hw, y0 ), at( s0, l + hw, y0 ), at( s0, l + hw, y0 + hgt ), at( s1, l + hw, y0 + hgt ), C.steel );

		}

	}

}

function structure( b, st, br, terrainY, wetAt ) {

	const n = st.length;
	const isRoad = br.kind === 'road' && ! PEDESTRIAN.includes( br.k );
	const isRail = br.kind !== 'road';
	const defaultHw = Math.max( 1.2, br.w / 2 );
	const lo = st.map( ( _, i ) => br.ext ? br.ext[ i ][ 0 ] : - defaultHw );
	const hi = st.map( ( _, i ) => br.ext ? br.ext[ i ][ 1 ] : defaultHw );
	const width = i => hi[ i ] - lo[ i ];
	const maxW = Math.max( ...st.map( ( _, i ) => width( i ) ) );
	const sw = isRoad && br.w > 6.5 ? 1.8 : 0;
	const thick = isRoad ? ( br.w > 12 ? 1.1 : 0.9 ) : isRail ? ( maxW > 10 ? 1.7 : 1.1 ) : 0.55;
	const parapetH = isRoad ? 1.05 : isRail ? 1.0 : 1.0;
	const at = ( i, lat, dy ) => new Vector3( st[ i ].p.x + st[ i ].n.x * lat, st[ i ].p.y + dy, st[ i ].p.z + st[ i ].n.z * lat );

	// ------------------------------------------------------------------ deck
	for ( let i = 0; i + 1 < n; i ++ ) {

		const i1 = i + 1;
		if ( isRail ) {

			b.quad( at( i, lo[ i ], 0 ), at( i1, lo[ i1 ], 0 ), at( i1, hi[ i1 ], 0 ), at( i, hi[ i ], 0 ), C.concrete );

		} else {

			b.quad( at( i, lo[ i ] + sw, 0 ), at( i1, lo[ i1 ] + sw, 0 ), at( i1, hi[ i1 ] - sw, 0 ), at( i, hi[ i ] - sw, 0 ), isRoad ? C.asphalt : C.path );
			if ( sw > 0 ) {

				const kerb = 0.14;
				b.quad( at( i1, hi[ i1 ] - sw, kerb ), at( i, hi[ i ] - sw, kerb ), at( i, hi[ i ], kerb ), at( i1, hi[ i1 ], kerb ), C.sidewalk );
				b.quad( at( i, lo[ i ], kerb ), at( i1, lo[ i1 ], kerb ), at( i1, lo[ i1 ] + sw, kerb ), at( i, lo[ i ] + sw, kerb ), C.sidewalk );
				b.quad( at( i, hi[ i ] - sw, 0 ), at( i1, hi[ i1 ] - sw, 0 ), at( i1, hi[ i1 ] - sw, kerb ), at( i, hi[ i ] - sw, kerb ), C.stoneDark );
				b.quad( at( i1, lo[ i1 ] + sw, 0 ), at( i, lo[ i ] + sw, 0 ), at( i, lo[ i ] + sw, kerb ), at( i1, lo[ i1 ] + sw, kerb ), C.stoneDark );

			}

		}
		// underside
		b.quad( at( i, hi[ i ], - thick ), at( i1, hi[ i1 ], - thick ), at( i1, lo[ i1 ], - thick ), at( i, lo[ i ], - thick ), C.concreteDark );
		for ( const sgn of [ 1, - 1 ] ) {

			const L = sgn > 0 ? hi : lo, lat0 = L[ i ], lat1 = L[ i1 ];
			// fascia beam
			const f = isRail ? C.concrete : C.stone;
			if ( sgn > 0 ) b.quad( at( i, lat0, - thick ), at( i1, lat1, - thick ), at( i1, lat1, 0 ), at( i, lat0, 0 ), f );
			else b.quad( at( i1, lat1, - thick ), at( i, lat0, - thick ), at( i, lat0, 0 ), at( i1, lat1, 0 ), f );
			// parapet: outer face, inner face, cap
			const pt = 0.3, base = sw > 0 ? 0.14 : 0;
			const o0 = at( i, lat0, parapetH ), o1 = at( i1, lat1, parapetH );
			const q0 = at( i, lat0 - sgn * pt, parapetH ), q1 = at( i1, lat1 - sgn * pt, parapetH );
			if ( sgn > 0 ) {

				b.quad( at( i, lat0, 0 ), at( i1, lat1, 0 ), o1, o0, C.parapet );
				b.quad( at( i1, lat1 - pt, base ), at( i, lat0 - pt, base ), q0, q1, C.parapet );
				b.quad( o0, o1, q1, q0, C.stone );

			} else {

				b.quad( at( i1, lat1, 0 ), at( i, lat0, 0 ), o0, o1, C.parapet );
				b.quad( at( i, lat0 + pt, base ), at( i1, lat1 + pt, base ), q1, q0, C.parapet );
				b.quad( o1, o0, q0, q1, C.stone );

			}

		}

	}
	if ( isRoad && br.w >= 6 ) {

		// dashed centre line
		for ( let s = 4; s < st[ n - 1 ].s - 6; s += 9 ) {

			const f0 = frameAt( st, s ), f1 = frameAt( st, s + 3 );
			const o = ( f, l ) => new Vector3( f.p.x + f.n.x * l, f.p.y + 0.02, f.p.z + f.n.z * l );
			b.quad( o( f0, - 0.07 ), o( f1, - 0.07 ), o( f1, 0.07 ), o( f0, 0.07 ), C.marking );

		}

	}

	// ------------------------------------------------------------------ what carries the deck
	const length = st[ n - 1 ].s;
	const ground = d => { const f = frameAt( st, d ); return terrainY( f.p.x, f.p.z ); };
	const deckBottom = d => frameAt( st, d ).p.y - thick;
	const latOf = d => { const f = frameAt( st, d ); return [ MathUtils.lerp( lo[ f.i0 ], lo[ f.i1 ], f.f ), MathUtils.lerp( hi[ f.i0 ], hi[ f.i1 ], f.f ) ]; };
	const ctx = { b, st, br, thick, isRail, isRoad, ground, deckBottom, latOf, length, terrainY };
	// river crossings: wet stretches under the deck
	const wetFlag = st.map( s => wetAt( s.p.x, s.p.z ) );
	const runs = [];
	for ( let i = 0; i < n; i ++ ) {

		if ( wetFlag[ i ] !== wetFlag[ i ] ) continue;
		const last = runs[ runs.length - 1 ];
		if ( last && i - last.i1 <= 4 ) { last.i1 = i; last.level = Math.max( last.level, wetFlag[ i ] ); } else runs.push( { i0: i, i1: i, level: wetFlag[ i ] } );

	}
	const segments = []; // land stretches that still need supports
	let cursor = 0;
	for ( const run of runs ) {

		if ( st[ run.i1 ].s - st[ run.i0 ].s < 8 ) continue; // a ditch, not a river
		// springing points: on the banks, where the ground has climbed above the water
		const bottomMid = deckBottom( ( st[ run.i0 ].s + st[ run.i1 ].s ) / 2 );
		const spring = MathUtils.clamp( ( bottomMid - run.level ) * 0.22, 1.2, 9 );
		let ia = run.i0, ib = run.i1;
		while ( ia > 0 && terrainY( st[ ia ].p.x, st[ ia ].p.z ) < run.level + spring ) ia --;
		while ( ib < n - 1 && terrainY( st[ ib ].p.x, st[ ib ].p.z ) < run.level + spring ) ib ++;
		const sa = Math.max( st[ ia ].s, cursor ), sb = st[ ib ].s;
		if ( sb - sa < 14 ) continue;
		if ( sa - cursor > 1 ) segments.push( [ cursor, sa ] );
		mainArch( ctx, sa, sb, run.level );
		cursor = sb;

	}
	if ( length - cursor > 1 ) segments.push( [ cursor, length ] );
	for ( const [ d0, d1 ] of segments ) landSpans( ctx, d0, d1 );
	// abutments where the deck leaves the ground high up and nothing continues
	[ 0, 1 ].forEach( e => {

		if ( br.joined && br.joined[ e ] ) return;
		const d = e ? length : 0;
		const g = ground( d );
		const f = frameAt( st, d );
		if ( f.p.y - thick - g > 1.0 ) block( ctx, e ? d - 1.4 : d + 1.4, 2.8, g - 0.6, f.p.y - thick, C.stoneDark );

	} );

}

/** interpolated frame at distance d along the deck */
function frameAt( st, d ) {

	let i = 1;
	while ( i < st.length - 1 && st[ i ].s < d ) i ++;
	const a = st[ i - 1 ], c = st[ i ];
	const f = MathUtils.clamp( ( d - a.s ) / ( c.s - a.s || 1 ), 0, 1 );
	return { p: a.p.clone().lerp( c.p, f ), t: a.t.clone().lerp( c.t, f ).normalize(), n: a.n.clone().lerp( c.n, f ).normalize(), i0: i - 1, i1: i, f };

}

/** a box across the deck, centred at distance d, `len` long, from y0 to y1; covers the lateral fraction a..b of the deck width (centred `mid` shrinks it symmetrically) */
function block( ctx, d, len, y0, y1, color, { a = 0, b = 1, inset = 0, mid = 1 } = {} ) {

	if ( y1 - y0 < 0.1 ) return;
	const f = frameAt( ctx.st, d );
	const [ w0, w1 ] = ctx.latOf( d );
	let l0 = w0 + ( w1 - w0 ) * a, l1 = w0 + ( w1 - w0 ) * b;
	if ( mid < 1 ) { const c = ( l0 + l1 ) / 2, hw = ( l1 - l0 ) / 2 * mid; l0 = c - hw; l1 = c + hw; }
	l0 += inset; l1 -= inset;
	const o = new Vector3( f.p.x + f.n.x * l0 - f.t.x * len / 2, y0, f.p.z + f.n.z * l0 - f.t.z * len / 2 );
	const ex = f.n.clone().multiplyScalar( l1 - l0 ), ey = new Vector3( 0, y1 - y0, 0 ), ez = f.t.clone().multiplyScalar( len );
	if ( new Vector3().crossVectors( ex, ey ).dot( ez ) < 0 ) { o.add( ez ); ez.multiplyScalar( - 1 ); }
	ctx.b.box( o, ex, ey, ez, color, { skipBottom: true } );

}

/** a pier (a solid wall for stocky ones, two legs with a cross beam when it is tall) */
function pier( ctx, d, len, gy, top ) {

	const h = top - gy;
	if ( h < 0.6 ) return;
	if ( h > 13 ) {

		// tall pier: two legs tied together by a cross beam under the deck
		block( ctx, d, len, gy, top - 1.6, C.concrete, { a: 0.06, b: 0.36 } );
		block( ctx, d, len, gy, top - 1.6, C.concrete, { a: 0.64, b: 0.94 } );
		block( ctx, d, len, top - 1.6, top, C.concrete, { a: 0.02, b: 0.98 } );
		return;

	}
	block( ctx, d, len, gy, top, C.stone, { inset: 0.15 } );

}

/** one arch from distance sa to sb, with solid (closed) or open spandrel above it */
function archBetween( ctx, sa, sb, ya, yb, crownY, ringT, open, level = NaN ) {

	const { b, st, ground, deckBottom, latOf } = ctx;
	const steps = Math.max( 6, Math.round( ( sb - sa ) / 1.4 ) );
	const archY = t => MathUtils.lerp( ya, yb, t ) + 4 * t * ( 1 - t ) * ( crownY - ( ya + yb ) / 2 );
	const pt = k => {

		const d = MathUtils.lerp( sa, sb, k / steps );
		const f = frameAt( st, d );
		const [ l0, l1 ] = latOf( d );
		return { d, f, l0, l1, y: archY( k / steps ), g: ground( d ), bot: deckBottom( d ) };

	};
	const P = [];
	for ( let k = 0; k <= steps; k ++ ) P.push( pt( k ) );
	const at = ( q, lat, y ) => new Vector3( q.f.p.x + q.f.n.x * lat, y, q.f.p.z + q.f.n.z * lat );
	const wRing = open ? Math.min( ( P[ steps >> 1 ].l1 - P[ steps >> 1 ].l0 ) * 0.62, 11 ) : 0;
	for ( let k = 0; k < steps; k ++ ) {

		const p = P[ k ], q = P[ k + 1 ];
		if ( open ) {

			// the arch is a solid concrete rib: soffit, two sides, top
			const c0 = ( p.l0 + p.l1 ) / 2, c1 = ( q.l0 + q.l1 ) / 2;
			const a0 = c0 - wRing / 2, a1 = c0 + wRing / 2, e0 = c1 - wRing / 2, e1 = c1 + wRing / 2;
			const topP = Math.min( p.y + ringT, p.bot ), topQ = Math.min( q.y + ringT, q.bot );
			b.quad( at( p, a1, p.y ), at( q, e1, q.y ), at( q, e0, q.y ), at( p, a0, p.y ), C.concreteDark );
			b.quad( at( p, a0, p.y ), at( q, e0, q.y ), at( q, e0, topQ ), at( p, a0, topP ), C.concrete );
			b.quad( at( q, e1, q.y ), at( p, a1, p.y ), at( p, a1, topP ), at( q, e1, topQ ), C.concrete );
			b.quad( at( p, a0, topP ), at( q, e0, topQ ), at( q, e1, topQ ), at( p, a1, topP ), C.concrete );

		} else {

			// closed spandrel: stone faced wall above the ring band, soffit below
			const ringP = Math.min( p.y + ringT, p.bot ), ringQ = Math.min( q.y + ringT, q.bot );
			const gp = Math.max( p.y, p.g - 0.3 ), gq = Math.max( q.y, q.g - 0.3 );
			if ( p.y > p.g + 0.05 || q.y > q.g + 0.05 ) b.quad( at( p, p.l1, p.y ), at( q, q.l1, q.y ), at( q, q.l0, q.y ), at( p, p.l0, p.y ), C.stoneDark ); // soffit
			for ( const sgn of [ 1, - 1 ] ) {

				const lp = sgn > 0 ? p.l1 : p.l0, lq = sgn > 0 ? q.l1 : q.l0;
				const quad = ( y0p, y0q, y1p, y1q, col ) => {

					if ( y1p - y0p < 0.02 && y1q - y0q < 0.02 ) return;
					if ( sgn > 0 ) b.quad( at( p, lp, y0p ), at( q, lq, y0q ), at( q, lq, y1q ), at( p, lp, y1p ), col );
					else b.quad( at( q, lq, y0q ), at( p, lp, y0p ), at( p, lp, y1p ), at( q, lq, y1q ), col );

				};
				quad( gp, gq, Math.max( gp, ringP ), Math.max( gq, ringQ ), C.stoneDark ); // arch ring band (voussoirs)
				quad( Math.max( gp, ringP ), Math.max( gq, ringQ ), Math.max( gp, p.bot ), Math.max( gq, q.bot ), C.stone ); // spandrel wall

			}

		}

	}
	if ( open ) {

		// slender columns from the rib up to the deck
		const L = sb - sa, count = Math.max( 2, Math.round( L / 15 ) );
		for ( let c = 1; c < count; c ++ ) {

			const t = c / count, d = MathUtils.lerp( sa, sb, t );
			const top = deckBottom( d ), base = archY( t ) + ringT * 0.5;
			if ( top - base < 1.0 ) continue;
			block( ctx, d, 1.5, base, top, C.concrete, { mid: 0.62 } );
			// cross wall: the columns are pairs, tied together just under the deck
			block( ctx, d, 1.5, top - 1.4, top, C.concrete, { mid: 0.95 } );

		}

	}

}

/** the single big arch over a river: from bank to bank, no piers in the water */
function mainArch( ctx, sa, sb, level ) {

	const { ground, deckBottom, isRail } = ctx;
	const L = sb - sa;
	const ya = ground( sa ) - 0.4, yb = ground( sb ) - 0.4;
	const ringT = MathUtils.clamp( L * 0.018, 0.9, 2.8 );
	const bottomMid = deckBottom( ( sa + sb ) / 2 );
	const open = isRail && L > 60;
	const crown = bottomMid - ( open ? ringT * 0.9 : ringT + 0.35 );
	// the crown can never sit below the springing line
	const crownY = Math.max( crown, ( ya + yb ) / 2 + 1 );
	archBetween( ctx, sa, sb, ya, yb, crownY, ringT, open, level );
	// springing blocks on the banks
	for ( const [ d, y ] of [ [ sa, ya ], [ sb, yb ] ] ) block( ctx, d, 4.0, y - 2.5, y + 1.8, C.stoneDark, { mid: open ? 0.7 : 1 } );

}

/** supports on land: arches between piers where the deck is high, piers only for low crossings */
function landSpans( ctx, d0, d1 ) {

	const { st, ground, deckBottom, thick, isRail } = ctx;
	if ( d1 - d0 < 6 ) return;
	let maxClear = 0;
	for ( let d = d0; d <= d1; d += 2 ) maxClear = Math.max( maxClear, deckBottom( d ) - ground( d ) );
	if ( maxClear < 2.2 ) return;
	const target = maxClear > 6 ? ( isRail ? 26 : 20 ) : 26;
	const spans = Math.max( 1, Math.round( ( d1 - d0 ) / target ) );
	const span = ( d1 - d0 ) / spans;
	const pierD = maxClear > 6 ? 2.4 : 1.6;
	const arches = maxClear > 6 && span >= 14;
	for ( let s = 1; s < spans; s ++ ) {

		const d = d0 + s * span;
		pier( ctx, d, pierD, ground( d ) - 0.6, deckBottom( d ) );

	}
	if ( ! arches ) return;
	for ( let s = 0; s < spans; s ++ ) {

		const a = d0 + s * span + ( s > 0 ? pierD / 2 : 0 ), c = d0 + ( s + 1 ) * span - ( s < spans - 1 ? pierD / 2 : 0 );
		const r = ( c - a ) / 2;
		const mid = ( a + c ) / 2;
		const crown = deckBottom( mid ) - 0.9 - thick * 0.0;
		const spring = crown - r * 0.8;
		archBetween( ctx, a, c, spring, spring, crown, 0.8, false );

	}

}
