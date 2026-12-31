// Parked cars and vans for the near field: a lofted body (cross-sections along the length) with rounded plan corners, wheel arches
// cut into the body, a greenhouse with tumblehome (windscreen, side windows with pillars, rear window), wheels with rims, lights,
// grille, bumpers, number plates and mirrors. Shapes: hatchback, saloon, estate, SUV and a panel van like the one in the yard.
// Everything in the vehicle's own frame: +x to the front, y up, z across, the tyres standing on y = 0.
import { BufferGeometry, Float32BufferAttribute, CylinderGeometry, BoxGeometry, Color } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const GLASS = new Color( 0x44566a ), SEAL = new Color( 0x141516 );
const TYRE = new Color( 0x18191b ), TRIM = new Color( 0x232527 ), PLATE = new Color( 0xf2f2ee );
const HEAD = new Color( 0xe8ecef ), TAIL = new Color( 0xb0181c ), INDIC = new Color( 0xe08a1c );

/** the side / top silhouette of one body style, scaled to L x W x H */
function shape( style, L, W, H, r ) {

	const h = L / 2;
	const s = { L, W, H, style, wheelR: 0.31, clear: 0.2 };
	if ( style === 'van' ) {

		Object.assign( s, { wheelR: 0.34, clear: 0.28, belt: 1.12, nose: 0.98, tail: 1.12, xA0: h - 0.72, xA1: h - 1.42, xC1: - h + 0.02, xC0: - h + 0.01,
			roof: H, tumble: 0.05, side: [ h - 2.35, h - 1.45 ], bPillar: null, rearGlass: false, wf: h - 0.9, wr: - h + 1.05, flatEnds: true } );

	} else if ( style === 'suv' ) {

		Object.assign( s, { wheelR: 0.34, clear: 0.24, belt: 1.0, nose: 0.86, tail: 0.98, xA0: h - 1.05, xA1: h - 1.75, xC1: - h + 0.35, xC0: - h + 0.12,
			roof: H, tumble: 0.14, side: [ - h + 0.5, h - 1.8 ], bPillar: 0.05 * L, rearGlass: true, wf: h - 0.88, wr: - h + 0.9 } );

	} else {

		const belt = Math.min( 0.94, H - 0.5 );
		const hood = style === 'hatch' ? 0.25 * L : 0.27 * L;
		const xA0 = h - hood, xA1 = xA0 - ( 0.62 + 0.2 * ( H - 1.35 ) );
		let xC1, xC0, tail;
		if ( style === 'saloon' ) { xC1 = - h + 0.3 * L; xC0 = - h + 0.13 * L; tail = belt - 0.04; }
		else if ( style === 'estate' ) { xC1 = - h + 0.22; xC0 = - h + 0.06; tail = belt; }
		else { xC1 = - h + 0.42; xC0 = - h + 0.08; tail = belt; } // hatchback
		Object.assign( s, { belt, nose: belt - 0.24, tail, xA0, xA1, xC1, xC0, roof: H, tumble: 0.17, side: [ xC1 + ( style === 'saloon' ? 0.08 : 0.12 ), xA1 - 0.03 ],
			bPillar: ( xA1 + Math.max( xC1, - h + 0.25 * L ) ) / 2 + 0.05, rearGlass: true, wf: h - 0.82, wr: - h + ( style === 'hatch' ? 0.62 : 0.8 ) } );

	}
	void r;
	return s;

}

/** lower body: top edge (bonnet, belt, boot) along x */
function bodyTop( s, x ) {

	const h = s.L / 2;
	if ( x > s.xA0 ) {

		const t = ( x - s.xA0 ) / ( h - s.xA0 );
		return s.belt - ( s.belt - s.nose ) * Math.pow( t, s.flatEnds ? 2.2 : 1.5 ) - ( s.flatEnds ? 0 : 0.06 * Math.pow( Math.max( 0, ( t - 0.85 ) / 0.15 ), 2 ) );

	}
	if ( x < s.xC0 ) {

		const t = ( s.xC0 - x ) / ( s.xC0 + h );
		return s.belt - ( s.belt - s.tail ) * t - 0.05 * Math.pow( Math.max( 0, ( t - 0.8 ) / 0.2 ), 2 );

	}
	return s.belt;

}

/** lower body: bottom edge, with the wheel arches */
function bodyBottom( s, x ) {

	const h = s.L / 2;
	let y = s.clear + 0.06 * Math.pow( Math.max( 0, ( Math.abs( x ) - ( h - 0.35 ) ) / 0.35 ), 2 );
	for ( const wx of [ s.wf, s.wr ] ) {

		const Ra = s.wheelR + 0.07, d = x - wx;
		if ( Math.abs( d ) < Ra ) y = Math.max( y, s.wheelR + Math.sqrt( Ra * Ra - d * d ) * 0.98 );

	}
	return y;

}

/** half width in plan: rounded corners, the nose a little narrower */
function halfWidth( s, x ) {

	const h = s.L / 2, t = Math.abs( x ) / h;
	const k = s.flatEnds ? 0.06 : x > 0 ? 0.16 : 0.12;
	return s.W / 2 * ( 1 - k * Math.pow( Math.max( 0, ( t - 0.7 ) / 0.3 ), 2.2 ) );

}

/** greenhouse: roof line between the rear window base (xC0) and the windscreen base (xA0) */
function roofLine( s, x ) {

	if ( x >= s.xA1 ) { const t = ( x - s.xA1 ) / Math.max( 1e-3, s.xA0 - s.xA1 ); return s.roof - ( s.roof - s.belt ) * t + 0.03 * Math.sin( Math.PI * t ); }
	if ( x <= s.xC1 ) { const t = ( s.xC1 - x ) / Math.max( 1e-3, s.xC1 - s.xC0 ); return s.roof - ( s.roof - s.belt ) * t + 0.02 * Math.sin( Math.PI * t ); }
	return s.roof + 0.025 * Math.sin( Math.PI * ( x - s.xC1 ) / Math.max( 1e-3, s.xA1 - s.xC1 ) );

}

/**
 * Loft: rings (arrays of [y, z] for the right half, z >= 0) at stations x; mirrored to the left. faceKind(x0, x1, k) names the bucket
 * of the quad between ring points k and k + 1 (k counted on the right half). Smooth normals from the indexed grid, then the faces are
 * sorted into buckets (non-indexed, so colours can change sharply at a pillar).
 */
function loft( xs, ringAt, faceKind, out, capEnds ) {

	const half = ringAt( xs[ 0 ] ).length;
	const ring = x => { const r = ringAt( x ); const m = r.slice().reverse().map( ( [ y, z ] ) => [ y, - z ] ); return r.concat( m.slice( 1 ) ); }; // closed over the top
	const R = ring( xs[ 0 ] ).length;
	const pos = [];
	for ( const x of xs ) for ( const [ y, z ] of ring( x ) ) pos.push( x, y, z );
	const idx = [], kinds = [];
	for ( let i = 0; i + 1 < xs.length; i ++ ) for ( let k = 0; k + 1 < R; k ++ ) {

		const a = i * R + k, b = a + 1, c = a + R + 1, d = a + R;
		const kk = k < half - 1 ? k : R - 2 - k; // mirrored index on the left half
		const kind = faceKind( xs[ i ], xs[ i + 1 ], kk );
		idx.push( a, d, c, a, c, b ); kinds.push( kind, kind );

	}
	if ( capEnds ) {

		// fans at both ends, from the ring's centroid
		for ( const [ i, flip ] of [ [ 0, true ], [ xs.length - 1, false ] ] ) {

			let cy = 0;
			for ( let k = 0; k < R; k ++ ) cy += pos[ ( i * R + k ) * 3 + 1 ];
			const c = pos.length / 3;
			pos.push( xs[ i ] + ( flip ? - 0.01 : 0.01 ), cy / R, 0 );
			for ( let k = 0; k + 1 < R; k ++ ) { const a = i * R + k, b = a + 1; if ( flip ) idx.push( c, b, a ); else idx.push( c, a, b ); kinds.push( capEnds ); }

		}

	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
	g.setIndex( idx );
	g.computeVertexNormals();
	const P = g.attributes.position, N = g.attributes.normal;
	for ( let t = 0; t < idx.length / 3; t ++ ) {

		const b = out[ kinds[ t ] ] || ( out[ kinds[ t ] ] = { p: [], n: [] } );
		for ( let v = 0; v < 3; v ++ ) { const j = idx[ t * 3 + v ]; b.p.push( P.getX( j ), P.getY( j ), P.getZ( j ) ); b.n.push( N.getX( j ), N.getY( j ), N.getZ( j ) ); }

	}
	g.dispose();

}

function stations( s, from, to, extra ) {

	const xs = new Set();
	const n = Math.max( 2, Math.ceil( ( to - from ) / 0.09 ) );
	for ( let i = 0; i <= n; i ++ ) xs.add( +( from + ( to - from ) * i / n ).toFixed( 4 ) );
	for ( const x of extra ) if ( x > from + 0.005 && x < to - 0.005 ) xs.add( +x.toFixed( 4 ) );
	return [ ...xs ].sort( ( a, b ) => a - b );

}

function solid( g, colour, bucket, out ) {

	const n = g.index ? g.toNonIndexed() : g;
	if ( n !== g ) g.dispose();
	n.computeVertexNormals();
	const b = out[ bucket ] || ( out[ bucket ] = { p: [], n: [], c: [] } );
	const P = n.attributes.position, Nn = n.attributes.normal;
	for ( let i = 0; i < P.count; i ++ ) { b.p.push( P.getX( i ), P.getY( i ), P.getZ( i ) ); b.n.push( Nn.getX( i ), Nn.getY( i ), Nn.getZ( i ) ); ( b.c || ( b.c = [] ) ).push( colour.r, colour.g, colour.b ); }
	n.dispose();

}

/** body style for a measured box: vans by their class, SUVs by height, then by length */
export function carStyle( van, L, H, r ) {

	if ( van ) return 'van';
	if ( H > 1.62 ) return 'suv';
	if ( L < 4.15 ) return 'hatch';
	return r() < 0.55 ? 'estate' : 'saloon';

}

/**
 * One vehicle. Returns { paint, glass, trim, dark, metal, light } BufferGeometries (position, normal, color) in the vehicle frame.
 */
export function buildVehicle( style, L, W, H, colour, r ) {

	const s = shape( style, L, W, H, r );
	const h = L / 2, out = {};
	const paintC = new Color( colour ), under = new Color( colour ).multiplyScalar( 0.25 );
	// ---- lower body: ring from the underside centre round the side to the bonnet / belt / boot centre
	const xsB = stations( s, - h, h, [ s.xA0, s.xC0, s.wf - s.wheelR - 0.07, s.wf + s.wheelR + 0.07, s.wr - s.wheelR - 0.07, s.wr + s.wheelR + 0.07,
		...[ - 0.25, - 0.12, 0, 0.12, 0.25 ].flatMap( d => [ s.wf + d, s.wr + d ] ) ] );
	const lowerRing = x => {

		const hw = halfWidth( s, x ), yb = bodyBottom( s, x ), yt = Math.max( yb + 0.12, bodyTop( s, x ) );
		const sh = Math.min( 0.07, ( yt - yb ) * 0.3 );
		return [ [ yb, 0 ], [ yb, hw * 0.9 ], [ yb + 0.035, hw - 0.01 ], [ yb + ( yt - yb ) * 0.45, hw ], [ yt - sh, hw - 0.01 ], [ yt - 0.01, hw - 0.07 ], [ yt + 0.012, hw * 0.55 ], [ yt + 0.02, 0 ] ];

	};
	loft( xsB, lowerRing, ( x0, x1, k ) => k === 0 ? 'under' : 'paint', out, 'paint' );
	// ---- greenhouse
	const xsG = stations( s, s.xC0, s.xA0, [ s.xA1, s.xC1, s.side[ 0 ], s.side[ 1 ], ...( s.bPillar !== null ? [ s.bPillar - 0.05, s.bPillar + 0.05 ] : [] ) ] );
	const greenRing = x => {

		const hw = halfWidth( s, x ) - 0.035, yr = Math.max( s.belt + 0.005, roofLine( s, x ) ), hr = Math.max( 0.1, hw - s.tumble * Math.min( 1, ( yr - s.belt ) / 0.4 ) );
		const hs = hr + ( hw - hr ) * 0.06 / Math.max( 0.06, yr - s.belt );
		const ring = [ [ s.belt - 0.02, hw ], [ s.belt + 0.015, hw - 0.004 ], [ yr - 0.085, hs ], [ yr - 0.05, hr ], [ yr - 0.005, hr - 0.07 ], [ yr + 0.012, hr * 0.5 ], [ yr + 0.018, 0 ] ];
		// near the ends of the greenhouse the roof comes down to the belt: keep the ring's heights increasing (no folded faces)
		for ( let k = 1; k < ring.length; k ++ ) ring[ k ][ 0 ] = Math.max( ring[ k ][ 0 ], ring[ k - 1 ][ 0 ] + 0.002 );
		return ring;

	};
	loft( xsG, greenRing, ( x0, x1, k ) => {

		const xm = ( x0 + x1 ) / 2;
		if ( k === 0 || k === 2 ) return style === 'van' && k === 0 ? 'paint' : 'seal'; // rubber seals: along the belt and under the roof edge
		if ( k === 1 ) {

			// side: windows between the pillars
			const bp = s.bPillar !== null && Math.abs( xm - s.bPillar ) < 0.05;
			if ( xm > s.side[ 0 ] && xm < s.side[ 1 ] && ! bp ) return 'glass';
			return bp ? 'pillar' : 'paint';

		}
		if ( k > 3 && xm > s.xA1 + 0.02 ) return 'glass'; // windscreen
		if ( k === 3 && xm > s.xA1 + 0.02 ) return 'seal';
		if ( xm < s.xC1 - 0.02 ) return k === 3 ? 'seal' : s.rearGlass ? 'glass' : 'paint'; // rear window / tailgate
		return 'paint'; // roof

	}, out, null );
	// ---- wheels: tyre, rim, hub
	for ( const wx of [ s.wf, s.wr ] ) for ( const sz of [ - 1, 1 ] ) {

		const z = sz * ( W / 2 - 0.13 );
		const t = new CylinderGeometry( s.wheelR, s.wheelR, 0.21, 18 ); t.rotateX( Math.PI / 2 ); t.translate( wx, s.wheelR, z ); solid( t, TYRE, 'dark', out );
		const m = new CylinderGeometry( s.wheelR * 0.62, s.wheelR * 0.62, 0.214, 14 ); m.rotateX( Math.PI / 2 ); m.translate( wx, s.wheelR, z ); solid( m, new Color( style === 'van' ? 0x3a3d40 : 0xaeb4ba ), 'metal', out );
		const c = new CylinderGeometry( s.wheelR * 0.18, s.wheelR * 0.18, 0.218, 8 ); c.rotateX( Math.PI / 2 ); c.translate( wx, s.wheelR, z ); solid( c, new Color( 0x55595d ), 'metal', out );
		for ( let k = 0; k < 5; k ++ ) {

			const sp = new BoxGeometry( 0.035, s.wheelR * 0.5, 0.216 ); sp.translate( 0, s.wheelR * 0.33, 0 ); sp.rotateZ( k * Math.PI * 2 / 5 + wx ); sp.translate( wx, s.wheelR, z );
			solid( sp, new Color( 0x7d8388 ), 'metal', out );

		}

	}
	// ---- bumpers, grille, plates, lights, mirrors
	const hwF = halfWidth( s, h - 0.05 ), hwR = halfWidth( s, - h + 0.05 );
	const yN = bodyTop( s, h - 0.05 ), yT = bodyTop( s, - h + 0.05 );
	solid( box( 0.1, 0.17, hwF * 2 - 0.04, h - 0.02, s.clear + 0.16, 0 ), style === 'van' ? TRIM : new Color( colour ).multiplyScalar( 0.85 ), style === 'van' ? 'dark' : 'paint2', out );
	solid( box( 0.1, 0.17, hwR * 2 - 0.04, - h + 0.02, s.clear + 0.16, 0 ), style === 'van' ? TRIM : new Color( colour ).multiplyScalar( 0.85 ), style === 'van' ? 'dark' : 'paint2', out );
	const gH = Math.max( 0.08, Math.min( 0.2, yN - s.clear - 0.3 ) );
	solid( box( 0.03, gH, Math.min( 0.9, hwF * 1.1 ), h + 0.005, s.clear + 0.28 + gH / 2, 0 ), TRIM, 'dark', out ); // grille
	solid( box( 0.02, 0.11, 0.5, h + 0.04, s.clear + 0.16, 0 ), PLATE, 'light', out );
	solid( box( 0.02, 0.11, 0.3, - h - 0.04, s.clear + 0.34, 0 ), PLATE, 'light', out );
	for ( const sz of [ - 1, 1 ] ) {

		solid( box( 0.06, 0.08, Math.min( 0.34, hwF * 0.42 ), h - 0.04, yN - 0.09, sz * ( hwF - Math.min( 0.34, hwF * 0.42 ) / 2 - 0.06 ) ), HEAD, 'light', out );
		solid( box( 0.05, 0.04, 0.08, h - 0.03, yN - 0.15, sz * ( hwF - 0.1 ) ), INDIC, 'light', out );
		const tw = style === 'van' ? 0.12 : 0.28, th = style === 'van' ? 0.32 : 0.1;
		solid( box( 0.05, th, tw, - h + 0.01, ( style === 'van' ? 0.95 : yT - 0.08 ), sz * ( hwR - tw / 2 - 0.05 ) ), TAIL, 'light', out );
		// mirror at the base of the windscreen pillar
		const mx = s.xA0 - 0.12, hwM = halfWidth( s, mx );
		solid( box( 0.1, 0.09, 0.15, mx, s.belt + 0.08, sz * ( hwM + 0.06 ) ), style === 'van' ? TRIM : paintC, style === 'van' ? 'dark' : 'paint2', out );

	}
	if ( style === 'van' ) {

		// rear doors and the sliding door: seams; a step under the rear doors
		for ( const z of [ 0 ] ) solid( box( 0.02, H - s.clear - 0.3, 0.02, - h - 0.006, ( H + s.clear ) / 2, z ), TRIM, 'dark', out );
		solid( box( 0.25, 0.06, W - 0.4, - h - 0.05, s.clear + 0.02, 0 ), TRIM, 'dark', out );
		for ( const sz of [ - 1, 1 ] ) solid( box( 0.02, H - s.clear - 0.45, 0.012, s.side[ 0 ] - 0.45, ( H + s.clear ) / 2 - 0.05, sz * ( W / 2 - 0.028 ) ), TRIM, 'dark', out );

	}
	// ---- assemble buckets
	const colours = { paint: paintC, under, pillar: new Color( 0x1c1d1f ), glass: GLASS, seal: SEAL };
	const res = {};
	const merge = ( names, key ) => {

		const p = [], n = [], c = [];
		for ( const nm of names ) {

			const b = out[ nm ];
			if ( ! b ) continue;
			for ( const v of b.p ) p.push( v );
			for ( const v of b.n ) n.push( v );
			if ( b.c ) for ( const v of b.c ) c.push( v ); else { const col = colours[ nm ]; for ( let i = 0; i < b.p.length / 3; i ++ ) c.push( col.r, col.g, col.b ); }

		}
		if ( ! p.length ) return;
		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( p, 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( n, 3 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( c, 3 ) );
		res[ key ] = g;

	};
	merge( [ 'paint', 'under', 'paint2' ], 'paint' );
	merge( [ 'pillar', 'seal' ], 'trim' );
	merge( [ 'glass' ], 'glass' );
	merge( [ 'dark' ], 'dark' );
	merge( [ 'metal' ], 'metal' );
	merge( [ 'light' ], 'light' );
	return res;

}

function box( w, hgt, d, x, y, z ) {

	const g = new BoxGeometry( w, hgt, d );
	g.translate( x, y, z );
	return g;

}

/** merge the per-car buckets of many vehicles: { key: BufferGeometry } */
export function mergeBuckets( list ) {

	const res = {};
	for ( const key of [ 'paint', 'glass', 'trim', 'dark', 'metal', 'light' ] ) {

		const gs = list.map( v => v[ key ] ).filter( Boolean );
		if ( gs.length ) res[ key ] = mergeGeometries( gs, false );
		for ( const g of gs ) g.dispose();

	}
	return res;

}
