// Streets: roads, kerbs, sidewalks, paths, plazas, parks, rails and markings are real (draped) geometry baked by
// tools/stage-streets.mjs, one mesh per 200 m cell, flat vertex colours.
import { Mesh, BufferGeometry, BufferAttribute, MeshStandardMaterial, Group, Raycaster, Vector3 } from 'three';

const _rc = new Raycaster(), _o = new Vector3(), _down = new Vector3( 0, - 1, 0 );

const LIN = new Float32Array( 256 );
for ( let i = 0; i < 256; i ++ ) {

	const c = i / 255;
	LIN[ i ] = c <= 0.04045 ? c / 12.92 : Math.pow( ( c + 0.055 ) / 1.055, 2.4 );

}

export class Streets {

	constructor( root, city, arr ) {

		const S = city.streets;
		this.group = new Group();
		this.group.name = 'streets';
		this.material = new MeshStandardMaterial( { vertexColors: true, roughness: 0.96, metalness: 0 } );
		const pos = arr( 's_pos' ), col = arr( 's_col' ), idx = arr( 's_idx' );
		this.triangles = 0;
		for ( const c of S.cells ) {

			const g = new BufferGeometry();
			g.setAttribute( 'position', new BufferAttribute( pos.subarray( c.v0 * 3, ( c.v0 + c.vn ) * 3 ), 3 ) );
			const f = new Float32Array( c.vn * 3 );
			for ( let i = 0; i < f.length; i ++ ) f[ i ] = LIN[ col[ c.v0 * 3 + i ] ];
			g.setAttribute( 'color', new BufferAttribute( f, 3 ) );
			g.setIndex( new BufferAttribute( idx.subarray( c.i0, c.i0 + c.in ), 1 ) );
			g.computeVertexNormals();
			g.computeBoundingSphere();
			const m = new Mesh( g, this.material );
			m.receiveShadow = true;
			m.matrixAutoUpdate = false;
			this.group.add( m );
			this.triangles += c.in / 3;

		}
		root.add( this.group );

	}

	/**
	 * Exact height of the drawn street / park / grass surface at (x, z), looking down from fromY (NaN: nothing is drawn there).
	 * Only up-facing triangles count (kerb faces and walls are not ground). A bounds tree is built lazily per 200 m cell.
	 */
	groundY( x, z, fromY, far = 4 ) {

		_o.set( x, fromY, z );
		_rc.set( _o, _down );
		_rc.near = 0;
		_rc.far = far;
		let best = NaN;
		for ( const m of this.group.children ) {

			const g = m.geometry;
			if ( ! g.boundingBox ) g.computeBoundingBox();
			const bb = g.boundingBox;
			if ( x < bb.min.x || x > bb.max.x || z < bb.min.z || z > bb.max.z ) continue;
			if ( ! g.boundsTree ) g.computeBoundsTree();
			for ( const h of _rc.intersectObject( m, false ) ) {

				if ( h.face && h.face.normal.y > 0.5 ) {

					if ( ! ( h.point.y <= best ) ) best = h.point.y;
					break;

				}

			}

		}
		return best;

	}

	dispose() {

		for ( const m of this.group.children ) {

			m.geometry.disposeBoundsTree?.();
			m.geometry.dispose();

		}
		this.material.dispose();

	}

}
