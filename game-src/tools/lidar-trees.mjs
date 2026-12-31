// Individual trees from a classified LiDAR point cloud (swissSURFACE3D), shared by the near field and the Grosse Schanze stages:
// a vegetation canopy model on a square grid, seeds by height-dependent non-maximum suppression, a marker-controlled watershed
// (priority flood), and per crown: position, height, elliptic crown, crown base, evergreen / bare (leaf-off penetration), columnar.

const r1 = v => Math.round( v * 10 ) / 10, r2 = v => Math.round( v * 100 ) / 100, r3 = v => Math.round( v * 1000 ) / 1000;

export function pca( xs, zs ) {

	const n = xs.length;
	let mx = 0, mz = 0;
	for ( let i = 0; i < n; i ++ ) { mx += xs[ i ]; mz += zs[ i ]; }
	mx /= n; mz /= n;
	let sxx = 0, szz = 0, sxz = 0;
	for ( let i = 0; i < n; i ++ ) { const dx = xs[ i ] - mx, dz = zs[ i ] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
	sxx /= n; szz /= n; sxz /= n;
	const tr = sxx + szz, det = sxx * szz - sxz * sxz, disc = Math.sqrt( Math.max( 0, tr * tr / 4 - det ) );
	const l1 = tr / 2 + disc, l2 = Math.max( 0, tr / 2 - disc );
	const th = 0.5 * Math.atan2( 2 * sxz, sxx - szz ); // direction of the major axis (angle from +x towards +z)
	return { mx, mz, l1, l2, th };

}

export function quantile( arr, q ) {

	if ( ! arr.length ) return NaN;
	const s = Float64Array.from( arr ).sort();
	return s[ Math.min( s.length - 1, Math.max( 0, Math.floor( q * ( s.length - 1 ) ) ) ) ];

}

/**
 * ctx: { N, CELL, x0, z0 (grid origin, local frame), NP, X, Z, C (point arrays), HAG (height above ground per point), cellOf( x, z ),
 *        gN, allN, bN (per cell: ground / all / building returns), ground( x, z ) }
 * returns { trees, treeCell, veg, vegN, bld, lab }
 */
export function measureTrees( ctx ) {

	const { N, CELL, x0, z0, NP, X, Z, C, HAG, cellOf, gN, allN, bN, ground } = ctx;
	// building mask (roof returns), grown by one cell so wall fringes count as building
	const bld = new Uint8Array( N * N );
	for ( let j = 1; j < N - 1; j ++ ) for ( let i = 1; i < N - 1; i ++ ) {

		const c = j * N + i;
		if ( bN[ c ] >= 2 ) for ( let a = - 1; a <= 1; a ++ ) for ( let b = - 1; b <= 1; b ++ ) bld[ c + a * N + b ] = 1;

	}
	// vegetation canopy model
	const veg = new Float32Array( N * N ), vegN = new Uint16Array( N * N );
	for ( let p = 0; p < NP; p ++ ) {

		if ( C[ p ] !== 3 ) continue;
		const c = cellOf( X[ p ], Z[ p ] );
		if ( c < 0 ) continue;
		vegN[ c ] ++;
		if ( HAG[ p ] > veg[ c ] ) veg[ c ] = HAG[ p ];

	}
	for ( let c = 0; c < N * N; c ++ ) if ( vegN[ c ] < 1 || bld[ c ] && veg[ c ] < 8 ) veg[ c ] = 0; // vegetation on roofs / facade fringes
	// a 3x3 smoothed copy for the crown tops (fills the gaps between the twigs of bare crowns)
	const sm = new Float32Array( N * N );
	for ( let j = 1; j < N - 1; j ++ ) for ( let i = 1; i < N - 1; i ++ ) {

		let s = 0, w = 0;
		for ( let a = - 1; a <= 1; a ++ ) for ( let b = - 1; b <= 1; b ++ ) {

			const v = veg[ ( j + a ) * N + i + b ];
			const ww = a === 0 && b === 0 ? 4 : a === 0 || b === 0 ? 2 : 1;
			s += v * ww; w += ww;

		}
		sm[ j * N + i ] = Math.max( veg[ j * N + i ] * 0.6, s / w );

	}
	// ---------------------------------------------------------------- trees: seeds (non-maximum suppression) + watershed
	const cand = [];
	for ( let j = 2; j < N - 2; j ++ ) for ( let i = 2; i < N - 2; i ++ ) {

		const h = sm[ j * N + i ];
		if ( h < 4.5 ) continue;
		let top = true;
		for ( let a = - 2; a <= 2 && top; a ++ ) for ( let b = - 2; b <= 2; b ++ ) if ( sm[ ( j + a ) * N + i + b ] > h ) { top = false; break; }
		if ( top ) cand.push( { i, j, h } );

	}
	cand.sort( ( a, b ) => b.h - a.h );
	const seeds = [];
	for ( const s of cand ) {

		const rad = Math.min( 4.8, Math.max( 2.2, 1.0 + 0.16 * s.h ) ) / CELL;
		if ( seeds.some( t => ( t.i - s.i ) ** 2 + ( t.j - s.j ) ** 2 < Math.max( rad, Math.min( 4.8, Math.max( 2.2, 1.0 + 0.16 * t.h ) ) / CELL ) ** 2 ) ) continue;
		seeds.push( s );

	}
	const lab = new Int32Array( N * N ).fill( - 1 );
	{

		// priority flood from the seeds, highest canopy first; a cell joins the crown it is reached from if it is not higher
		// than that crown's apex and lies within a height-dependent reach of it
		const heap = [];
		const push = ( c, k, h ) => { heap.push( [ h, c, k ] ); let i = heap.length - 1; while ( i > 0 ) { const p = ( i - 1 ) >> 1; if ( heap[ p ][ 0 ] >= heap[ i ][ 0 ] ) break; [ heap[ p ], heap[ i ] ] = [ heap[ i ], heap[ p ] ]; i = p; } };
		const pop = () => { const top = heap[ 0 ], last = heap.pop(); if ( heap.length ) { heap[ 0 ] = last; let i = 0; for ( ;; ) { const l = 2 * i + 1, r = l + 1; let m = i; if ( l < heap.length && heap[ l ][ 0 ] > heap[ m ][ 0 ] ) m = l; if ( r < heap.length && heap[ r ][ 0 ] > heap[ m ][ 0 ] ) m = r; if ( m === i ) break; [ heap[ m ], heap[ i ] ] = [ heap[ i ], heap[ m ] ]; i = m; } } return top; };
		seeds.forEach( ( s, k ) => { const c = s.j * N + s.i; lab[ c ] = k; push( c, k, s.h ); } );
		while ( heap.length ) {

			const [ , c, k ] = pop();
			const i = c % N, j = ( c / N ) | 0, s = seeds[ k ];
			const reach = Math.min( 11, Math.max( 3, 0.45 * s.h + 1.5 ) ) / CELL;
			for ( const [ a, b ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ], [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ] ) {

				const ii = i + a, jj = j + b;
				if ( ii < 0 || jj < 0 || ii >= N || jj >= N ) continue;
				const cc = jj * N + ii;
				if ( lab[ cc ] >= 0 || sm[ cc ] < Math.max( 2.0, s.h * 0.22 ) || sm[ cc ] > s.h + 0.3 ) continue;
				if ( ( ii - s.i ) ** 2 + ( jj - s.j ) ** 2 > reach * reach ) continue;
				lab[ cc ] = k;
				push( cc, k, sm[ cc ] );

			}

		}

	}
	// crown statistics
	const segs = seeds.map( s => ( { s, xs: [], zs: [], cells: 0, all: 0, gnd: 0, vegPts: [], apexX: 0, apexZ: 0, apex: 0 } ) );
	for ( let c = 0; c < N * N; c ++ ) {

		const k = lab[ c ];
		if ( k < 0 ) continue;
		const g = segs[ k ], i = c % N, j = ( c / N ) | 0;
		g.xs.push( x0 + ( i + 0.5 ) * CELL ); g.zs.push( z0 + ( j + 0.5 ) * CELL );
		g.cells ++; g.all += allN[ c ]; g.gnd += gN[ c ];
		if ( veg[ c ] > g.apex ) { g.apex = veg[ c ]; g.apexX = x0 + ( i + 0.5 ) * CELL; g.apexZ = z0 + ( j + 0.5 ) * CELL; }

	}
	for ( let p = 0; p < NP; p ++ ) {

		if ( C[ p ] !== 3 ) continue;
		const c = cellOf( X[ p ], Z[ p ] );
		if ( c >= 0 && lab[ c ] >= 0 ) { const g = segs[ lab[ c ] ]; g.vegPts.push( HAG[ p ] ); ( g.vp || ( g.vp = [] ) ).push( X[ p ], Z[ p ], HAG[ p ] ); }

	}
	const trees = [];
	const treeCell = new Uint8Array( N * N );
	segs.forEach( ( g, k ) => {

		const area = g.cells * CELL * CELL;
		if ( g.apex < 4.5 || area < 3 ) return;
		const P = pca( g.xs, g.zs );
		// crown radii: 2 sigma of the cell cloud along the two axes (a filled disc of radius r has sigma = r / 2)
		let a = 2 * Math.sqrt( P.l1 ) + CELL / 2, b = 2 * Math.sqrt( P.l2 ) + CELL / 2;
		const rEq = Math.sqrt( area / Math.PI );
		const fix = rEq / Math.sqrt( a * b ); // keep the measured area
		a *= fix; b *= fix;
		const hv = g.vegPts.filter( h => h > 1.2 );
		const base = quantile( hv, 0.08 );
		// leaf-off flight: pulses through a bare crown reach the ground, an evergreen crown stops them
		const pen = g.gnd / Math.max( 1, g.all );
		const tall = g.apex / Math.max( 1, 2 * Math.sqrt( a * b ) );
		const x = P.mx * 0.5 + g.apexX * 0.5, z = P.mz * 0.5 + g.apexZ * 0.5; // trunk between the crown centre and the apex
		// crown profile: horizontal spread of the returns in the lower and the upper part of the crown
		const H = g.apex, band = ( f0, f1 ) => { const ds = []; for ( let q = 0; q < g.vp.length; q += 3 ) { const hh = g.vp[ q + 2 ]; if ( hh >= f0 * H && hh < f1 * H ) ds.push( Math.hypot( g.vp[ q ] - x, g.vp[ q + 1 ] - z ) ); } return ds.length >= 6 ? quantile( ds, 0.85 ) : NaN; };
		const rLow = band( 0.3, 0.55 ), rMid = band( 0.55, 0.75 ), rTop = band( 0.78, 0.93 );
		const cone = rTop / Math.max( 0.5, Math.max( rLow, rMid ) );
		const t = {
			x: r2( x ), z: r2( z ), gy: r2( ground( x, z ) ), h: r1( quantile( g.vegPts, 0.995 ) ), a: r2( a ), b: r2( b ), th: r3( P.th ),
			base: r1( Math.min( g.apex * 0.6, Math.max( 1.2, base ) ) ), pen: r2( pen ), cone: r2( cone ), rl: r1( rLow ), rm: r1( rMid ), rt: r1( rTop ),
			// evergreen: a crown the pulses hardly get through, or a pointed (conical) crown that still stops most of them
			ev: pen < 0.06 || ( pen < 0.24 && cone < 0.55 && tall > 1.5 ) ? 1 : 0,
			// columnar (fastigiate, e.g. the Lombardy poplars along the yard): tall and narrow without a pointed top
			col: g.apex >= 12 && tall > 2.8 && ! ( pen < 0.24 && cone < 0.55 ) ? 1 : 0, area: r1( area ),
		};
		if ( ! Number.isFinite( t.h ) || t.h < 4.5 ) return;
		trees.push( t );
		for ( let c = 0; c < N * N; c ++ ) if ( lab[ c ] === k ) treeCell[ c ] = 1;

	} );
	return { trees, treeCell, veg, vegN, bld, lab };

}
