// Small raster helpers shared by the build stages (grids are row-major, row = z, col = x).

/** Even-odd polygon fill. rings = array of [[x,z],...]; the grid has samples at x = -half + i*step. Calls set(idx). */
export function fillRings( rings, n, half, step, set ) {

	// bucket the edges by the grid rows they cross (so that the cost does not depend on rows x edges)
	const rowsOf = new Map();
	const edges = [];
	for ( const r of rings ) {

		for ( let q = 0, m = r.length; q < m; q ++ ) {

			const a = r[ q ], b = r[ ( q + 1 ) % m ];
			if ( a[ 1 ] === b[ 1 ] ) continue;
			const zlo = Math.min( a[ 1 ], b[ 1 ] ), zhi = Math.max( a[ 1 ], b[ 1 ] );
			const j0 = Math.max( 0, Math.ceil( ( zlo + half ) / step ) ), j1 = Math.min( n - 1, Math.ceil( ( zhi + half ) / step ) - 1 );
			if ( j1 < j0 ) continue;
			const id = edges.length / 2;
			edges.push( a, b );
			for ( let j = j0; j <= j1; j ++ ) {

				let l = rowsOf.get( j );
				if ( ! l ) rowsOf.set( j, l = [] );
				l.push( id );

			}

		}

	}
	const xs = [];
	for ( const [ j, list ] of rowsOf ) {

		const z = - half + j * step;
		xs.length = 0;
		for ( const id of list ) {

			const a = edges[ id * 2 ], b = edges[ id * 2 + 1 ];
			if ( ( a[ 1 ] <= z ) === ( b[ 1 ] <= z ) ) continue;
			xs.push( a[ 0 ] + ( z - a[ 1 ] ) / ( b[ 1 ] - a[ 1 ] ) * ( b[ 0 ] - a[ 0 ] ) );

		}
		xs.sort( ( p, q ) => p - q );
		for ( let q = 0; q + 1 < xs.length; q += 2 ) {

			const i0 = Math.max( 0, Math.ceil( ( xs[ q ] + half ) / step ) ), i1 = Math.min( n - 1, Math.floor( ( xs[ q + 1 ] + half ) / step ) );
			for ( let i = i0; i <= i1; i ++ ) set( j * n + i );

		}

	}

}

/** Chamfer distance (in cells) from every set cell to the nearest unset cell (0 outside the mask). */
export function distanceInside( mask, n ) {

	const d = new Float32Array( n * n );
	const INF = 1e6;
	for ( let i = 0; i < d.length; i ++ ) d[ i ] = mask[ i ] ? INF : 0;
	const S2 = Math.SQRT2;
	for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

		const k = j * n + i;
		if ( ! d[ k ] ) continue;
		let v = d[ k ];
		if ( i > 0 ) v = Math.min( v, d[ k - 1 ] + 1 );
		if ( j > 0 ) {

			v = Math.min( v, d[ k - n ] + 1 );
			if ( i > 0 ) v = Math.min( v, d[ k - n - 1 ] + S2 );
			if ( i < n - 1 ) v = Math.min( v, d[ k - n + 1 ] + S2 );

		}
		d[ k ] = v;

	}
	for ( let j = n - 1; j >= 0; j -- ) for ( let i = n - 1; i >= 0; i -- ) {

		const k = j * n + i;
		if ( ! d[ k ] ) continue;
		let v = d[ k ];
		if ( i < n - 1 ) v = Math.min( v, d[ k + 1 ] + 1 );
		if ( j < n - 1 ) {

			v = Math.min( v, d[ k + n ] + 1 );
			if ( i < n - 1 ) v = Math.min( v, d[ k + n + 1 ] + S2 );
			if ( i > 0 ) v = Math.min( v, d[ k + n - 1 ] + S2 );

		}
		d[ k ] = v;

	}
	// cells on the grid border count as touching "outside" only if they are unset: keep as is
	return d;

}

/** 4-connected components of a mask: returns { id: Int32Array (0 = none), count, sizes } */
export function components( mask, n ) {

	const id = new Int32Array( n * n );
	const sizes = [ 0 ];
	let count = 0;
	const stack = [];
	for ( let s = 0; s < mask.length; s ++ ) {

		if ( ! mask[ s ] || id[ s ] ) continue;
		count ++;
		let size = 0;
		stack.push( s ); id[ s ] = count;
		while ( stack.length ) {

			const k = stack.pop();
			size ++;
			const i = k % n, j = ( k - i ) / n;
			if ( i > 0 && mask[ k - 1 ] && ! id[ k - 1 ] ) { id[ k - 1 ] = count; stack.push( k - 1 ); }
			if ( i < n - 1 && mask[ k + 1 ] && ! id[ k + 1 ] ) { id[ k + 1 ] = count; stack.push( k + 1 ); }
			if ( j > 0 && mask[ k - n ] && ! id[ k - n ] ) { id[ k - n ] = count; stack.push( k - n ); }
			if ( j < n - 1 && mask[ k + n ] && ! id[ k + n ] ) { id[ k + n ] = count; stack.push( k + n ); }

		}
		sizes.push( size );

	}
	return { id, count, sizes };

}
