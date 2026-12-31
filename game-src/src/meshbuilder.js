// Tiny flat-shaded mesh builder (positions / normals / vertex colours) for bridges, walls, props.
import { BufferGeometry, Float32BufferAttribute, Color, Vector3 } from 'three';

export class MeshBuilder {

	constructor() {

		this.pos = [];
		this.nor = [];
		this.col = [];
		this._c = new Color();
		this._a = new Vector3(); this._b = new Vector3(); this._n = new Vector3();

	}

	_color( c ) {

		return this._c.set( c );

	}

	/** quad a,b,c,d counter-clockwise seen from the outside */
	quad( a, b, c, d, color ) {

		this.tri( a, b, c, color );
		this.tri( a, c, d, color );

	}

	tri( a, b, c, color ) {

		this._a.subVectors( b, a );
		this._b.subVectors( c, a );
		this._n.crossVectors( this._a, this._b );
		const l = this._n.length();
		if ( l < 1e-9 ) return;
		this._n.multiplyScalar( 1 / l );
		const col = this._color( color );
		for ( const p of [ a, b, c ] ) {

			this.pos.push( p.x, p.y, p.z );
			this.nor.push( this._n.x, this._n.y, this._n.z );
			this.col.push( col.r, col.g, col.b );

		}

	}

	/** box from 8 corner points given as origin + three edge vectors (right-handed: ex x ey = ez) */
	box( o, ex, ey, ez, color, { skipBottom = false } = {} ) {

		const p = ( i, j, k ) => o.clone().addScaledVector( ex, i ).addScaledVector( ey, j ).addScaledVector( ez, k );
		const v000 = p( 0, 0, 0 ), v100 = p( 1, 0, 0 ), v010 = p( 0, 1, 0 ), v110 = p( 1, 1, 0 ), v001 = p( 0, 0, 1 ), v101 = p( 1, 0, 1 ), v011 = p( 0, 1, 1 ), v111 = p( 1, 1, 1 );
		this.quad( v001, v101, v111, v011, color ); // +z
		this.quad( v100, v000, v010, v110, color ); // -z
		this.quad( v101, v100, v110, v111, color ); // +x
		this.quad( v000, v001, v011, v010, color ); // -x
		this.quad( v010, v011, v111, v110, color ); // +y
		if ( ! skipBottom ) this.quad( v000, v100, v101, v001, color ); // -y

	}

	build() {

		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( this.pos, 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( this.nor, 3 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( this.col, 3 ) );
		return g;

	}

	get empty() {

		return this.pos.length === 0;

	}

}
