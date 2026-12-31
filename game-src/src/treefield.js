// All trees of the city pack (LiDAR canopy model + OSM), drawn with instancing and three levels of detail.
// Deciduous trees are procedural branching structures (bare in winter, leafy in summer), conifers are
// tiers of jagged, drooping needle skirts (spruce, fir) or a pine's clumps on a long trunk. Trunks and branches are solid and landable; leaves are not. Collision / landing queries
// are analytic (capsules) so no per-tree meshes or BVHs are needed.
import {
	InstancedMesh, MeshStandardMaterial, CylinderGeometry, IcosahedronGeometry, Group, Matrix4, Vector3, Quaternion, Color,
	Float32BufferAttribute, DynamicDrawUsage, BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const UP = new Vector3( 0, 1, 0 );
const PH = 10, PCROWN = 3.2, PCOL = 1.5; // prototype height / crown radius (metres); crown radius of the columnar prototypes
const N_BROAD = 5, N_CONIF = 3, N_COL = 2;

function rng( seed ) {

	let a = seed >>> 0;
	return () => {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

function limb( a, b, r0, r1, seg ) {

	const d = new Vector3().subVectors( b, a );
	const len = d.length();
	const g = new CylinderGeometry( r1, r0, len, seg, 1, true );
	g.deleteAttribute( 'uv' );
	g.applyMatrix4( new Matrix4().compose( new Vector3().addVectors( a, b ).multiplyScalar( 0.5 ), new Quaternion().setFromUnitVectors( UP, d.normalize() ), new Vector3( 1, 1, 1 ) ) );
	return g;

}

function paint( g, color ) {

	const n = g.attributes.position.count;
	const c = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) {

		c[ i * 3 ] = color.r; c[ i * 3 + 1 ] = color.g; c[ i * 3 + 2 ] = color.b;

	}
	g.setAttribute( 'color', new Float32BufferAttribute( c, 3 ) );
	return g;

}

function randomPerp( d, r ) {

	const t = Math.abs( d.y ) < 0.9 ? UP : new Vector3( 1, 0, 0 );
	const a = new Vector3().crossVectors( d, t ).normalize();
	const b = new Vector3().crossVectors( d, a ).normalize();
	const ang = r() * Math.PI * 2;
	return a.multiplyScalar( Math.cos( ang ) ).addScaledVector( b, Math.sin( ang ) );

}

/** Builds the branching skeleton of one broadleaf tree: returns segments with their depth and the tips. */
function skeleton( seed ) {

	const r = rng( seed * 7919 + 13 );
	const segs = [];
	const tips = [];
	const trunkH = PH * ( 0.30 + r() * 0.12 );
	const trunkR = 0.20 + r() * 0.05;
	const lean = new Vector3( ( r() - 0.5 ) * 0.5, 0, ( r() - 0.5 ) * 0.5 );
	const mid = new Vector3( lean.x * 0.4, trunkH * 0.5, lean.z * 0.4 );
	const top = new Vector3( lean.x, trunkH, lean.z );
	segs.push( { a: new Vector3(), b: mid, r0: trunkR, r1: trunkR * 0.82, depth: 9 } );
	segs.push( { a: mid, b: top, r0: trunkR * 0.82, r1: trunkR * 0.6, depth: 9 } );
	const grow = ( start, dir, len, rad, depth ) => {

		const bend = randomPerp( dir, r ).multiplyScalar( 0.18 * r() );
		const d2 = dir.clone().add( bend ).normalize();
		const end = start.clone().addScaledVector( d2, len );
		segs.push( { a: start, b: end, r0: rad, r1: rad * 0.72, depth } );
		if ( depth === 0 ) {

			tips.push( end.clone() );
			return;

		}
		const n = depth === 3 ? 2 : r() < 0.35 ? 3 : 2;
		for ( let i = 0; i < n; i ++ ) {

			const ang = 0.38 + r() * 0.42;
			const axis = randomPerp( d2, r );
			const nd = d2.clone().multiplyScalar( Math.cos( ang ) ).addScaledVector( axis, Math.sin( ang ) );
			nd.y += 0.14; nd.normalize();
			grow( end, nd, len * ( 0.70 + r() * 0.12 ), rad * 0.66, depth - 1 );

		}

	};
	const nMain = 4 + Math.floor( r() * 3 );
	const az0 = r() * 6.28;
	for ( let i = 0; i < nMain; i ++ ) {

		const az = az0 + i * 2.399 + ( r() - 0.5 ) * 0.5;
		const tilt = 0.5 + r() * 0.35;
		const dir = new Vector3( Math.cos( az ) * Math.sin( tilt ), Math.cos( tilt ), Math.sin( az ) * Math.sin( tilt ) ).normalize();
		grow( top, dir, PH * ( 0.22 + r() * 0.1 ), trunkR * 0.5, 3 );

	}
	return { segs, tips, trunkH, top };

}

function makeBroad( seed ) {

	const sk = skeleton( seed );
	const r = rng( seed * 31 + 7 );
	const bark = new Color( 0x4a372b ), barkLight = new Color( 0x5d4a3b );
	const lods = [];
	for ( const [ maxDepth, sides ] of [ [ 3, 5 ], [ 1, 4 ], [ 0, 3 ] ] ) {

		const geos = [];
		for ( const s of sk.segs ) {

			// depth counts down to the tips; keep the trunk, plus segments with depth >= (3 - maxDepth)
			if ( s.depth !== 9 && s.depth < 3 - maxDepth ) continue;
			const rad0 = s.r0 * ( maxDepth < 3 ? 1.25 : 1 ), rad1 = s.r1 * ( maxDepth < 3 ? 1.25 : 1 );
			geos.push( paint( limb( s.a, s.b, Math.max( rad0, 0.025 ), Math.max( rad1, 0.02 ), sides ), s.depth === 9 ? bark : barkLight ) );

		}
		lods.push( mergeGeometries( geos ) );

	}
	// foliage
	const leafLods = [];
	const leafTints = [ new Color( 0x6c9f49 ), new Color( 0x5d9444 ), new Color( 0x78a854 ), new Color( 0x538a40 ) ];
	for ( const [ detail, stride, scale ] of [ [ 1, 1, 1 ], [ 0, 2, 1.35 ], [ 0, 4, 2.0 ] ] ) {

		const blobs = [];
		let k = 0;
		for ( const tip of sk.tips ) {

			if ( ( k ++ % stride ) !== 0 ) continue;
			const g = new IcosahedronGeometry( ( 0.95 + r() * 0.5 ) * scale, detail );
			g.deleteAttribute( 'uv' );
			g.scale( 1, 0.82, 1 );
			g.translate( tip.x, tip.y + 0.2, tip.z );
			blobs.push( paint( g, leafTints[ Math.floor( r() * leafTints.length ) ] ) );

		}
		// inner filler
		for ( let i = 0; i < 4 / stride + 1; i ++ ) {

			const g = new IcosahedronGeometry( ( 1.5 + r() ) * scale, detail );
			g.deleteAttribute( 'uv' );
			g.translate( ( r() - 0.5 ) * 3, sk.trunkH + 1.2 + r() * 3.0, ( r() - 0.5 ) * 3 );
			blobs.push( paint( g, leafTints[ Math.floor( r() * leafTints.length ) ] ) );

		}
		leafLods.push( mergeGeometries( blobs ) );

	}
	const segs = sk.segs.map( s => ( { a: s.a, b: s.b, r: ( s.r0 + s.r1 ) / 2 } ) );
	return { bark: lods, leaf: leafLods, segs, conifer: false };

}

/**
 * One tier of a conifer: a skirt of needled branches, as a star-shaped cone whose n branch tips hang down below the notches between
 * them, closed underneath by a darker shallow cone (so the tree is solid seen from below, where a bird often is). With `ridge`, each
 * branch is a raised ridge (rising from the trunk, then drooping to its tip) with a valley to the next. Facets shade from a light
 * top and light fresh tips to dark notches; the colours are per vertex, the facets flat-shaded.
 */
function skirt( { x = 0, z = 0, y, h, R, n, droop, notch, rot, col, r, under = true, light = 1.16, ridge = 0, belly = 0 } ) {

	const pos = [], cols = [];
	const rim = [];
	for ( let i = 0; i < 2 * n; i ++ ) {

		const tip = i % 2 === 0;
		const a = rot + i / ( 2 * n ) * Math.PI * 2 + ( r() - 0.5 ) * ( tip ? 0.18 : 0.05 );
		const rr = tip ? R * ( 0.86 + r() * 0.26 ) : R * notch;
		const yy = tip ? y - droop * R * ( 0.75 + r() * 0.5 ) : y + 0.05 * R;
		rim.push( [ x + Math.cos( a ) * rr, yy, z + Math.sin( a ) * rr, tip ] );

	}
	// underneath: hollow like the skirt of a spruce branch tier, or (belly) bulging down like a pine's needle cloud
	const top = [ x, y + h, z ], bot = [ x, belly ? y - belly * R : y + Math.min( h * 0.3, R * 0.25 ), z ];
	const cTop = col.clone().multiplyScalar( light ), cNotch = col.clone().multiplyScalar( 0.58 );
	const cTip = col.clone().multiplyScalar( 1.3 ).add( new Color( 0.02, 0.03, 0 ) ), cMid = col.clone().multiplyScalar( 1.04 );
	const cUnder = col.clone().multiplyScalar( 0.4 ), cCore = col.clone().multiplyScalar( 0.24 );
	const put = ( p, c ) => {

		pos.push( p[ 0 ], p[ 1 ], p[ 2 ] );
		cols.push( c.r, c.g, c.b );

	};
	const N2 = 2 * n;
	if ( ridge > 0 ) {

		// the ridge of branch i: from the top over a raised point part-way out, down to its tip
		const mid = [];
		for ( let i = 0; i < n; i ++ ) {

			const t = rim[ 2 * i ];
			mid.push( [ top[ 0 ] + ( t[ 0 ] - top[ 0 ] ) * 0.45, top[ 1 ] + ( t[ 1 ] - top[ 1 ] ) * 0.45 + ridge * R * 0.3, top[ 2 ] + ( t[ 2 ] - top[ 2 ] ) * 0.45 ] );

		}
		for ( let i = 0; i < n; i ++ ) {

			const m0 = mid[ i ], m1 = mid[ ( i + 1 ) % n ];
			const tip = rim[ 2 * i ], nA = rim[ ( 2 * i - 1 + N2 ) % N2 ], nB = rim[ 2 * i + 1 ];
			put( top, cTop ); put( m1, cMid ); put( m0, cMid );
			put( m0, cMid ); put( tip, cTip ); put( nA, cNotch );
			put( m0, cMid ); put( nB, cNotch ); put( tip, cTip );
			put( m0, cMid ); put( m1, cMid ); put( nB, cNotch );

		}

	} else {

		for ( let i = 0; i < N2; i ++ ) {

			const p = rim[ i ], q = rim[ ( i + 1 ) % N2 ];
			put( top, cTop ); put( q, q[ 3 ] ? cTip : cNotch ); put( p, p[ 3 ] ? cTip : cNotch );

		}

	}
	if ( under ) {

		for ( let i = 0; i < N2; i ++ ) {

			const p = rim[ i ], q = rim[ ( i + 1 ) % N2 ];
			put( bot, cCore ); put( p, cUnder ); put( q, cUnder );

		}

	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'color', new Float32BufferAttribute( cols, 3 ) );
	g.computeVertexNormals();
	return g;

}

// conifer kinds, by variant: Norway spruce (narrow, drooping tiers down to near the ground), silver fir (flatter, more level tiers,
// darker), Scots pine (a long bare trunk, orange above, and a flat-topped crown of needle clumps)
const CONIFERS = [
	{ kind: 'spruce', col: 0x335e3e, tiers: 11, base: 0.1, droop: 0.34, notch: 0.58, hk: 2.6, shape: 1.0, ridge: 0.55 },
	{ kind: 'fir', col: 0x2a5343, tiers: 9, base: 0.15, droop: 0.15, notch: 0.66, hk: 2.1, shape: 0.88, ridge: 0.35 },
	{ kind: 'pine', col: 0x3f6545 },
];

function makeConifer( seed ) {

	const spec = CONIFERS[ ( seed - 1 ) % CONIFERS.length ];
	return spec.kind === 'pine' ? makePine( seed, spec ) : makeSpruce( seed, spec );

}

function makeSpruce( seed, spec ) {

	const bark = new Color( 0x4b3a2e );
	const barkG = paint( limb( new Vector3(), new Vector3( 0, PH * 0.55, 0 ), 0.23, 0.1, 6 ), bark );
	const barkS = paint( limb( new Vector3(), new Vector3( 0, PH * 0.4, 0 ), 0.24, 0.12, 4 ), bark );
	const base = PH * spec.base, topY = PH * 0.9;
	const build = ( tiers, tipK, under, ridge ) => {

		const r = rng( seed * 101 + 5 ); // the same tree at every level of detail
		const parts = [];
		const step = ( topY - base ) / tiers;
		for ( let i = 0; i < tiers; i ++ ) {

			const f = i / tiers;
			const R = PCROWN * 1.04 * Math.pow( 1 - f, spec.shape ) * ( 0.93 + r() * 0.14 ) + 0.22;
			const y = base + i * step + ( r() - 0.5 ) * step * 0.25;
			const last = i === tiers - 1;
			const h = last ? PH - y : step * spec.hk + R * 0.2;
			const n = Math.max( 5, Math.round( ( 4 + R * 2.4 ) * tipK ) );
			const tone = new Color( spec.col ).multiplyScalar( 0.9 + f * 0.22 + ( r() - 0.5 ) * 0.08 );
			parts.push( skirt( {
				x: ( r() - 0.5 ) * 0.1 * R, z: ( r() - 0.5 ) * 0.1 * R, y, h, R, n, droop: spec.droop * ( 1.15 - f * 0.5 ), notch: spec.notch,
				rot: r() * Math.PI * 2, col: tone, r, under, ridge,
			} ) );

		}
		return mergeGeometries( parts );

	};
	const full = build( spec.tiers, 1, true, spec.ridge );
	const simple = build( Math.ceil( spec.tiers * 0.55 ), 0.6, true, 0 );
	const tiny = build( 2, 0.45, true, 0 );
	return { bark: [ barkG, barkS, barkS ], leaf: [ full, simple, tiny ], segs: [ { a: new Vector3(), b: new Vector3( 0, PH * 0.45, 0 ), r: 0.17 } ], conifer: true };

}

function makePine( seed, spec ) {

	const r0 = rng( seed * 977 + 13 );
	const barkLow = new Color( 0x5b4a3e ), barkHigh = new Color( 0x8a5a3e );
	const trunkTop = PH * 0.8, split = PH * 0.38;
	// the crown: clumps around a flat dome, the trunk leaning a little
	const lean = new Vector3( ( r0() - 0.5 ) * 0.5, 0, ( r0() - 0.5 ) * 0.5 );
	// a flat-topped crown: a big central cloud, a ring of side clouds at the ends of the upper branches, a few lower ones
	const clumps = [ { x: lean.x, z: lean.z, y: PH * 0.86, R: 1.9 } ];
	const k = 7;
	for ( let i = 0; i < k; i ++ ) {

		const a = i / k * Math.PI * 2 + r0() * 0.5;
		const d = 1.7 + r0() * 0.5;
		clumps.push( { x: lean.x * 0.85 + Math.cos( a ) * d, z: lean.z * 0.85 + Math.sin( a ) * d, y: PH * ( 0.72 + r0() * 0.1 ), R: 1.2 + r0() * 0.4 } );

	}
	for ( let i = 0; i < 3; i ++ ) {

		const a = i / 3 * Math.PI * 2 + r0() * 1.5;
		const d = 1.2 + r0() * 0.9;
		clumps.push( { x: lean.x * 0.6 + Math.cos( a ) * d, z: lean.z * 0.6 + Math.sin( a ) * d, y: PH * ( 0.6 + r0() * 0.06 ), R: 0.95 + r0() * 0.3 } );

	}
	const trunkTopV = new Vector3( lean.x, trunkTop, lean.z );
	const splitV = new Vector3( lean.x * 0.45, split, lean.z * 0.45 );
	const barkParts = ( sides, branches ) => {

		const g = [
			paint( limb( new Vector3(), splitV, 0.21, 0.16, sides ), barkLow ),
			paint( limb( splitV, trunkTopV, 0.16, 0.07, sides ), barkHigh ),
		];
		if ( branches ) {

			for ( const c of clumps.slice( 1 ) ) {

				const from = new Vector3().lerpVectors( splitV, trunkTopV, clamp01( ( c.y - 1.1 - split ) / ( trunkTop - split ) ) );
				g.push( paint( limb( from, new Vector3( c.x * 0.8, c.y - 0.1, c.z * 0.8 ), 0.07, 0.035, 4 ), barkHigh ) );

			}

		}
		return mergeGeometries( g );

	};
	const build = ( list, tipK ) => {

		const r = rng( seed * 31 + 3 );
		// each cloud: a low dome of tufts (ridged), its rim drooping a little, closed underneath
		return mergeGeometries( list.map( ( c, i ) => skirt( {
			x: c.x, z: c.z, y: c.y, h: c.R * 0.42, R: c.R, n: Math.max( 5, Math.round( ( 4 + c.R * 2.6 ) * tipK ) ), droop: 0.07, notch: 0.76,
			rot: r() * Math.PI * 2, col: new Color( spec.col ).multiplyScalar( 0.88 + r() * 0.2 + ( i === 0 ? 0.08 : 0 ) ), r, light: 1.25, ridge: tipK >= 1 ? 0.8 : 0, belly: 0.3,
		} ) ) );

	};
	const full = build( clumps, 1 );
	const simple = build( [ clumps[ 0 ], clumps[ 1 ], clumps[ 3 ], clumps[ 5 ], clumps[ 7 ] ].map( c => ( { ...c, R: c.R * 1.25 } ) ), 0.6 );
	const tiny = build( [ { x: lean.x, z: lean.z, y: PH * 0.72, R: PCROWN * 0.95 } ], 0.5 );
	return {
		bark: [ barkParts( 6, true ), barkParts( 4, false ), barkParts( 3, false ) ], leaf: [ full, simple, tiny ],
		segs: [ { a: new Vector3(), b: splitV.clone(), r: 0.18 }, { a: splitV.clone(), b: trunkTopV.clone(), r: 0.12 } ], conifer: true,
	};

}

function clamp01( v ) {

	return v < 0 ? 0 : v > 1 ? 1 : v;

}

/** Fastigiate (columnar) broadleaf such as the Lombardy poplars along the yard: a leader to the top, short branches climbing steeply along it. */
function makeColumnar( seed ) {

	const r = rng( seed * 4241 + 3 );
	const segs = [], tips = [];
	const trunkR = 0.17;
	const leader = [ new Vector3() ];
	const nL = 6;
	for ( let i = 1; i <= nL; i ++ ) leader.push( new Vector3( ( r() - 0.5 ) * 0.22, PH * 0.97 * i / nL, ( r() - 0.5 ) * 0.22 ) );
	for ( let i = 0; i < nL; i ++ ) segs.push( { a: leader[ i ], b: leader[ i + 1 ], r0: trunkR * ( 1 - 0.8 * i / nL ), r1: trunkR * ( 1 - 0.8 * ( i + 1 ) / nL ), depth: 9 } );
	tips.push( leader[ nL ].clone() );
	const leaderAt = y => {

		const f = Math.min( nL - 1e-6, Math.max( 0, y / ( PH * 0.97 ) * nL ) ), i = Math.floor( f );
		return leader[ i ].clone().lerp( leader[ i + 1 ], f - i );

	};
	for ( let y = PH * 0.1; y < PH * 0.9; y += PH * ( 0.04 + r() * 0.03 ) ) {

		const f = y / PH;
		const az = r() * Math.PI * 2, tilt = 0.2 + r() * 0.22; // from the vertical
		const len = PH * ( 0.09 + 0.17 * Math.sin( Math.PI * Math.min( 1, f / 0.95 ) ) ) * ( 0.8 + r() * 0.4 );
		const dir = new Vector3( Math.cos( az ) * Math.sin( tilt ), Math.cos( tilt ), Math.sin( az ) * Math.sin( tilt ) );
		const a = leaderAt( y ), b = a.clone().addScaledVector( dir, len );
		segs.push( { a, b, r0: 0.06 * ( 1 - f * 0.5 ), r1: 0.03, depth: 2 } );
		tips.push( b.clone() );
		for ( let k = 0; k < 2; k ++ ) {

			const m = a.clone().lerp( b, 0.4 + r() * 0.45 );
			const d2 = dir.clone().addScaledVector( randomPerp( dir, r ), 0.55 );
			d2.y = Math.abs( d2.y ) + 0.35;
			d2.normalize();
			const e = m.clone().addScaledVector( d2, len * 0.38 );
			segs.push( { a: m, b: e, r0: 0.028, r1: 0.016, depth: 0 } );
			tips.push( e );

		}

	}
	const bark = new Color( 0x55483d ), barkLight = new Color( 0x6a5c4e );
	const lods = [];
	for ( const [ maxDepth, sides ] of [ [ 3, 5 ], [ 1, 4 ], [ 0, 3 ] ] ) {

		const geos = [];
		for ( const s of segs ) {

			if ( s.depth !== 9 && s.depth < 3 - maxDepth ) continue;
			const k = maxDepth < 3 ? 1.3 : 1;
			geos.push( paint( limb( s.a, s.b, Math.max( s.r0 * k, 0.02 ), Math.max( s.r1 * k, 0.016 ), sides ), s.depth === 9 ? bark : barkLight ) );

		}
		lods.push( mergeGeometries( geos ) );

	}
	const tints = [ new Color( 0x6a9a47 ), new Color( 0x5c8f43 ), new Color( 0x75a452 ) ];
	const leafLods = [];
	for ( const [ detail, stride, scale ] of [ [ 1, 1, 1 ], [ 0, 2, 1.35 ], [ 0, 4, 1.9 ] ] ) {

		const blobs = [];
		tips.forEach( ( tip, k ) => {

			if ( k % stride ) return;
			const g = new IcosahedronGeometry( ( 0.45 + r() * 0.3 ) * scale, detail );
			g.deleteAttribute( 'uv' );
			g.scale( 1, 1.5, 1 );
			g.translate( tip.x, tip.y, tip.z );
			blobs.push( paint( g, tints[ Math.floor( r() * tints.length ) ] ) );

		} );
		leafLods.push( mergeGeometries( blobs ) );

	}
	return { bark: lods, leaf: leafLods, segs: segs.map( s => ( { a: s.a, b: s.b, r: ( s.r0 + s.r1 ) / 2 } ) ), conifer: false };

}

export class TreeField {

	constructor( scene, trees, { season = 'auto', lodScale = 1 } = {} ) {

		this.scene = scene;
		// a tree: [x, z, ground y, height, crown radius, conifer, -] from the pack; the measured near-field trees (nearfield.js) add
		// [crown semi-axis a, semi-axis b, angle of a, crown base, columnar]
		this.trees = trees.map( ( t, i ) => {

			const h = t[ 5 ] ? 1 : 0;
			const rnd = rng( i * 2654435761 + 17 );
			const ell = t.length >= 12, col = ell && ! h && !! t[ 11 ];
			const o = {
				x: t[ 0 ], z: t[ 1 ], gy: t[ 2 ], h: Math.max( 3, t[ 3 ] ), crown: t[ 4 ], conifer: !! h, columnar: col, rot: ell ? - t[ 9 ] : rnd() * Math.PI * 2,
				variant: h ? Math.floor( rnd() * N_CONIF ) : col ? Math.floor( rnd() * N_COL ) : Math.floor( rnd() * N_BROAD ), tint: 0.9 + rnd() * 0.2, id: i,
			};
			if ( ell ) { o.ra = t[ 7 ]; o.rb = t[ 8 ]; }
			return o;

		} );
		for ( const t of this.trees ) {

			t.sy = t.h / PH;
			if ( t.ra ) {

				// measured crown ellipse (the prototype's x axis turned onto the major axis)
				const pc = t.columnar ? PCOL : PCROWN;
				t.sx = Math.min( 2.8, Math.max( 0.3, t.ra / pc ) );
				t.sz = Math.min( 2.8, Math.max( 0.3, t.rb / pc ) );

			} else t.sx = t.sz = Math.min( 2.2, Math.max( 0.55, t.crown / PCROWN ) );
			if ( t.conifer ) { t.sx = Math.min( t.sx, t.sy * 1.1 ); t.sz = Math.min( t.sz, t.sy * 1.1 ); }
			t.sxz = ( t.sx + t.sz ) / 2;
			t.proto = t.conifer ? N_BROAD + t.variant : t.columnar ? N_BROAD + N_CONIF + t.variant : t.variant;

		}
		this.group = new Group();
		this.group.name = 'trees';
		scene.add( this.group );
		this.lodScale = lodScale;
		this.protos = [];
		for ( let i = 0; i < N_BROAD; i ++ ) this.protos.push( makeBroad( i + 1 ) );
		for ( let i = 0; i < N_CONIF; i ++ ) this.protos.push( makeConifer( i + 1 ) );
		for ( let i = 0; i < N_COL; i ++ ) this.protos.push( makeColumnar( i + 1 ) );
		this.barkMat = new MeshStandardMaterial( { color: 0xffffff, vertexColors: true, roughness: 1, flatShading: true } );
		this.leafMat = new MeshStandardMaterial( { color: 0xffffff, vertexColors: true, roughness: 0.95, flatShading: true } );
		this.time = { value: 0 };
		this.leafMat.onBeforeCompile = shader => {

			shader.uniforms.uTime = this.time;
			shader.vertexShader = shader.vertexShader
				.replace( '#include <common>', '#include <common>\nuniform float uTime;' )
				.replace( '#include <begin_vertex>', `#include <begin_vertex>
					float sw = max( position.y, 0.0 ) * 0.01;
					transformed.x += sin( uTime * 1.3 + position.y * 0.8 + position.z * 0.5 ) * sw;
					transformed.z += cos( uTime * 1.0 + position.y * 0.6 + position.x * 0.5 ) * sw;` );

		};
		this.winter = season === 'winter' || ( season === 'auto' && [ 10, 11, 0, 1, 2 ].includes( new Date().getMonth() ) );

		// instanced meshes: [proto][lod] -> { bark, leaf }
		this.meshes = [];
		const counts = this.protos.map( ( _, p ) => this.trees.filter( t => t.proto === p ).length );
		this.protos.forEach( ( proto, p ) => {

			const per = [];
			for ( let l = 0; l < 3; l ++ ) {

				const bark = new InstancedMesh( proto.bark[ l ], this.barkMat, Math.max( 1, counts[ p ] ) );
				bark.instanceMatrix.setUsage( DynamicDrawUsage );
				bark.frustumCulled = false;
				bark.castShadow = l === 0;
				bark.receiveShadow = true;
				bark.count = 0;
				const leaf = new InstancedMesh( proto.leaf[ l ], this.leafMat, Math.max( 1, counts[ p ] ) );
				leaf.instanceMatrix.setUsage( DynamicDrawUsage );
				leaf.setColorAt( 0, new Color( 1, 1, 1 ) );
				leaf.frustumCulled = false;
				leaf.castShadow = l === 0;
				leaf.receiveShadow = true;
				leaf.count = 0;
				this.group.add( bark, leaf );
				per.push( { bark, leaf } );

			}
			this.meshes.push( per );

		} );
		// spatial hash for the analytic queries
		this.cell = 12;
		this.hash = new Map();
		for ( const t of this.trees ) {

			const k = this._key( Math.floor( t.x / this.cell ), Math.floor( t.z / this.cell ) );
			if ( ! this.hash.has( k ) ) this.hash.set( k, [] );
			this.hash.get( k ).push( t );

		}
		this._segCache = new Map();
		this._last = new Vector3( 1e9, 0, 1e9 );
		this._m = new Matrix4(); this._q = new Quaternion(); this._s = new Vector3(); this._p = new Vector3(); this._c = new Color();

	}

	_key( i, j ) {

		return i * 100003 + j;

	}

	setSeason( s ) {

		const w = s === 'winter' || ( s === 'auto' && [ 10, 11, 0, 1, 2 ].includes( new Date().getMonth() ) );
		if ( w !== this.winter ) {

			this.winter = w;
			this._last.set( 1e9, 0, 1e9 );

		}

	}

	update( dt, focus ) {

		this.time.value += dt;
		if ( focus.distanceToSquared( this._last ) < 100 && ! this._dirty ) return;
		this._last.copy( focus );
		this._dirty = false;
		const d0 = 60 * this.lodScale, d1 = 230 * this.lodScale;
		const idx = this.meshes.map( per => per.map( () => ( { n: 0 } ) ) );
		const tint = new Color();
		for ( const t of this.trees ) {

			const d = Math.hypot( t.x - focus.x, t.z - focus.z );
			const lod = d < d0 ? 0 : d < d1 ? 1 : 2;
			const p = t.proto;
			const m = this.meshes[ p ][ lod ];
			const n = idx[ p ][ lod ].n ++;
			this._q.setFromAxisAngle( UP, t.rot );
			this._s.set( t.sx, t.sy, t.sz );
			this._p.set( t.x, t.gy, t.z );
			this._m.compose( this._p, this._q, this._s );
			m.bark.setMatrixAt( n, this._m );
			m.leaf.setMatrixAt( n, this._m );
			if ( ! this.winter || t.conifer ) {

				tint.setRGB( t.tint, t.tint * ( 0.95 + 0.1 * ( t.id % 3 ) / 3 ), t.tint );
				m.leaf.setColorAt( n, tint );

			}

		}
		for ( let p = 0; p < this.meshes.length; p ++ ) {

			for ( let l = 0; l < 3; l ++ ) {

				const m = this.meshes[ p ][ l ];
				const n = idx[ p ][ l ].n;
				m.bark.count = n;
				m.leaf.count = this.protos[ p ].conifer || ! this.winter ? n : 0;
				m.bark.instanceMatrix.needsUpdate = true;
				m.leaf.instanceMatrix.needsUpdate = true;
				if ( m.leaf.instanceColor ) m.leaf.instanceColor.needsUpdate = true;

			}

		}

	}

	// ---------------------------------------------------------------- analytic queries

	_segments( t ) {

		let s = this._segCache.get( t.id );
		if ( s ) return s;
		const proto = this.protos[ t.proto ];
		const cos = Math.cos( t.rot ), sin = Math.sin( t.rot );
		// scale (sx, sy, sz) first, then the turn about y: as the instance matrix
		const tr = v => new Vector3( v.x * t.sx * cos + v.z * t.sz * sin + t.x, v.y * t.sy + t.gy, - v.x * t.sx * sin + v.z * t.sz * cos + t.z );
		const rs = ( t.sxz + t.sy ) / 2;
		s = proto.segs.map( g => ( { a: tr( g.a ), b: tr( g.b ), r: g.r * rs } ) );
		if ( this._segCache.size > 400 ) this._segCache.clear();
		this._segCache.set( t.id, s );
		return s;

	}

	_near( x, z, r, out = [] ) {

		const c = this.cell;
		for ( let i = Math.floor( ( x - r ) / c ); i <= Math.floor( ( x + r ) / c ); i ++ ) {

			for ( let j = Math.floor( ( z - r ) / c ); j <= Math.floor( ( z + r ) / c ); j ++ ) {

				const l = this.hash.get( this._key( i, j ) );
				if ( l ) for ( const t of l ) out.push( t );

			}

		}
		return out;

	}

	/** Landing assist: nearest branch in front of / below the bird. */
	findPerch( pos, fwd, maxDist = 3.5 ) {

		let best = null, bestScore = Infinity;
		const ab = new Vector3(), ap = new Vector3(), q = new Vector3(), dir = new Vector3();
		for ( const t of this._near( pos.x, pos.z, maxDist + 6 ) ) {

			if ( pos.y > t.gy + t.h + maxDist || pos.y < t.gy - maxDist ) continue;
			for ( const s of this._segments( t ) ) {

				if ( s.r < 0.02 ) continue;
				ab.subVectors( s.b, s.a );
				ap.subVectors( pos, s.a );
				const u = Math.min( 1, Math.max( 0, ap.dot( ab ) / ( ab.lengthSq() || 1 ) ) );
				q.copy( s.a ).addScaledVector( ab, u );
				const d = q.distanceTo( pos );
				if ( d > maxDist ) continue;
				dir.subVectors( q, pos ).normalize();
				const ahead = dir.dot( fwd );
				if ( ahead < - 0.2 && d > 0.6 ) continue;
				const score = d - ahead * 0.8 + ( s.r < 0.035 ? 0.5 : 0 );
				if ( score < bestScore ) {

					bestScore = score;
					best = { point: q.clone().addScaledVector( UP, s.r ), normal: UP.clone(), distance: d };

				}

			}

		}
		return best;

	}

	/**
	 * Distance from p to the nearest trunk or branch surface (negative inside one), looked for up to maxD; maxD when there is none.
	 * minR: ignore twigs thinner than this.
	 */
	clearance( p, maxD, minR = 0 ) {

		let best = maxD;
		const s1 = this._cv1 || ( this._cv1 = new Vector3() ), w = this._cv2 || ( this._cv2 = new Vector3() );
		for ( const t of this._near( p.x, p.z, 7 + maxD, [] ) ) {

			const rr = ( t.ra || t.crown ) * 1.4 + 1 + maxD;
			if ( ( p.x - t.x ) ** 2 + ( p.z - t.z ) ** 2 > rr * rr ) continue;
			for ( const s of this._segments( t ) ) {

				if ( s.r < minR ) continue;
				s1.subVectors( s.b, s.a );
				w.subVectors( p, s.a );
				const cc = s1.dot( s1 ), v = cc > 0 ? Math.min( 1, Math.max( 0, w.dot( s1 ) / cc ) ) : 0;
				const d = w.addScaledVector( s1, - v ).length() - s.r;
				if ( d < best ) best = d;

			}

		}
		return best;

	}

	/** Ray vs. trunks and branches (capsules). Returns { point, normal, distance } or null. minR: ignore twigs thinner than this. */
	raycast( origin, dir, far, minR = 0 ) {

		const reach = Math.min( far, 120 );
		const cand = new Set();
		for ( let s = 0; s <= reach; s += 6 ) this._near( origin.x + dir.x * s, origin.z + dir.z * s, 7, [] ).forEach( t => cand.add( t ) );
		if ( reach % 6 ) this._near( origin.x + dir.x * reach, origin.z + dir.z * reach, 7, [] ).forEach( t => cand.add( t ) );
		let best = null;
		const w = new Vector3(), s1 = new Vector3(), pc = new Vector3(), qc = new Vector3();
		for ( const t of cand ) {

			// bounding cylinder reject
			const dx = origin.x - t.x, dz = origin.z - t.z;
			const rr = ( t.ra || t.crown ) * 1.4 + 1;
			const a = dir.x * dir.x + dir.z * dir.z;
			if ( a > 1e-6 ) {

				const b = 2 * ( dx * dir.x + dz * dir.z ), c = dx * dx + dz * dz - rr * rr;
				const disc = b * b - 4 * a * c;
				if ( disc < 0 ) continue;

			} else if ( dx * dx + dz * dz > rr * rr ) continue;
			for ( const s of this._segments( t ) ) {

				if ( s.r < minR ) continue;
				// closest points between the ray (origin + dir * u) and the segment (a + (b-a) * v)
				s1.subVectors( s.b, s.a );
				w.subVectors( origin, s.a );
				const bb = dir.dot( s1 ), cc = s1.dot( s1 ), dd = dir.dot( w ), ee = s1.dot( w );
				const den = cc - bb * bb;
				let u, v;
				if ( den < 1e-9 ) {

					u = 0; v = cc > 0 ? Math.min( 1, Math.max( 0, ee / cc ) ) : 0;

				} else {

					u = ( bb * ee - cc * dd ) / den;
					v = ( bb * u + ee ) / cc;
					v = Math.min( 1, Math.max( 0, v ) );
					u = Math.max( 0, bb * v - dd );

				}
				pc.copy( origin ).addScaledVector( dir, u );
				qc.copy( s.a ).addScaledVector( s1, v );
				const dist = pc.distanceTo( qc );
				if ( dist > s.r ) continue;
				const tHit = u - Math.sqrt( Math.max( 0, s.r * s.r - dist * dist ) );
				if ( tHit < 0 || tHit > far ) continue;
				if ( ! best || tHit < best.distance ) {

					const point = origin.clone().addScaledVector( dir, tHit );
					const normal = point.clone().sub( qc ).normalize();
					if ( normal.lengthSq() < 0.5 ) normal.copy( dir ).negate();
					best = { point, normal, distance: tHit };

				}

			}

		}
		return best;

	}

	randomBranchPoint( center, radius = 200 ) {

		const list = this._near( center.x, center.z, radius ).filter( t => ! t.conifer );
		if ( ! list.length ) return null;
		const t = list[ Math.floor( Math.random() * list.length ) ];
		const segs = this._segments( t ).filter( s => s.r >= 0.03 && s.a.y > t.gy + 2 );
		if ( ! segs.length ) return null;
		const s = segs[ Math.floor( Math.random() * segs.length ) ];
		return new Vector3().lerpVectors( s.a, s.b, Math.random() ).addScaledVector( UP, s.r + 0.01 );

	}

	dispose() {

		this.scene.remove( this.group );
		for ( const per of this.meshes ) for ( const m of per ) {

			m.bark.dispose(); m.leaf.dispose();

		}
		for ( const p of this.protos ) {

			for ( const g of new Set( [ ...p.bark, ...p.leaf ] ) ) g.dispose();

		}
		this.barkMat.dispose();
		this.leafMat.dispose();

	}

}
