import { BufferGeometry, Float32BufferAttribute, Vector3, Matrix4 } from '../engine/index.js';

const _a = new Vector3();
const _b = new Vector3();
const _n = new Vector3();

// A triangle soup with position, normal, uv and a per-vertex colour channel (a free parameter block the cockpit
// materials read: variant, brightness, phase). Non-indexed, like the rest of the craft's geometry.
export class Soup {

	constructor() {

		this.p = [];
		this.n = [];
		this.uv = [];
		this.c = [];
		// panel mode: flat faces carry their own coordinates, uv = metres from a corner and colour g, b = the face size
		// ( dashMaterial reads them as SurfCtx.panel ); anything that is not a flat box face gets size 0
		this.panel = false;

	}

	get count() {

		return this.p.length / 3;

	}

	vert( p, n, u, v, c ) {

		this.p.push( p.x, p.y, p.z );
		this.n.push( n.x, n.y, n.z );
		this.uv.push( u, v );
		this.c.push( c[ 0 ], c[ 1 ], c[ 2 ] );

	}

	// one triangle; winding is fixed so the geometric normal agrees with the given normal of vertex a (or `facing`)
	tri( a, b, c, na, nb, nc, uva, uvb, uvc, col, facing = null ) {

		_a.subVectors( b, a );
		_b.subVectors( c, a );
		_n.crossVectors( _a, _b );
		const ref = facing || na;
		if ( _n.dot( ref ) < 0 ) {

			this.vert( a, na, uva[ 0 ], uva[ 1 ], col );
			this.vert( c, nc, uvc[ 0 ], uvc[ 1 ], col );
			this.vert( b, nb, uvb[ 0 ], uvb[ 1 ], col );

		} else {

			this.vert( a, na, uva[ 0 ], uva[ 1 ], col );
			this.vert( b, nb, uvb[ 0 ], uvb[ 1 ], col );
			this.vert( c, nc, uvc[ 0 ], uvc[ 1 ], col );

		}

	}

	// flat quad a b c d (any consistent order), normal n
	quad( a, b, c, d, n, col, uv = null ) {

		if ( ! uv && this.panel ) {

			const w = a.distanceTo( b ), h = a.distanceTo( d );
			uv = [ [ 0, 0 ], [ w, 0 ], [ w, h ], [ 0, h ] ];
			col = [ col[ 0 ], w, h ];

		}
		uv = uv || [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 1 ] ];

		this.tri( a, b, c, n, n, n, uv[ 0 ], uv[ 1 ], uv[ 2 ], col );
		this.tri( a, c, d, n, n, n, uv[ 0 ], uv[ 2 ], uv[ 3 ], col );

	}

	// oriented box: centre, axes (unit), half extents; colour per face via col( face ) with face in 0..5 (+r -r +u -u +f -f)
	box( c, r, u, f, hx, hy, hz, col, skip = 0 ) {

		const dirs = [ [ r, u, f, hx, hy, hz ], [ u, f, r, hy, hz, hx ], [ f, r, u, hz, hx, hy ] ];
		let face = 0;
		for ( const [ n, s, t, hn, hs, ht ] of dirs ) {

			for ( const sign of [ 1, - 1 ] ) {

				if ( ! ( skip & ( 1 << face ) ) ) {

					const nn = n.clone().multiplyScalar( sign );
					const o = c.clone().addScaledVector( nn, hn );
					const p0 = o.clone().addScaledVector( s, - hs ).addScaledVector( t, - ht );
					const p1 = o.clone().addScaledVector( s, hs ).addScaledVector( t, - ht );
					const p2 = o.clone().addScaledVector( s, hs ).addScaledVector( t, ht );
					const p3 = o.clone().addScaledVector( s, - hs ).addScaledVector( t, ht );
					this.quad( p0, p1, p2, p3, nn, typeof col === 'function' ? col( face ) : col );

				}

				face ++;

			}

		}

	}

	// append an indexed three-style geometry, optionally transformed by a matrix, with a constant colour block
	addGeometry( g, col, matrix = null ) {

		const geo = matrix ? g.clone().applyMatrix4( matrix ) : g;
		const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
		const idx = geo.index;
		const count = idx ? idx.count : pos.count;
		const va = new Vector3(), vb = new Vector3(), vc = new Vector3(), na = new Vector3(), nb = new Vector3(), nc = new Vector3();
		// panel mode, box-like geometry only: each face's coordinates from its local axis-aligned extent ( the matrices
		// here are rigid, so local metres are world metres )
		let box = null;
		if ( this.panel && /Box/.test( g.type || '' ) ) {

			g.computeBoundingBox();
			box = g.boundingBox;

		}
		const lp = g.attributes.position, ln = g.attributes.normal, mn = new Vector3(), lpa = new Vector3();
		const panelOf = ( ia, ib, ic ) => {

			mn.set( 0, 0, 0 );
			for ( const k of [ ia, ib, ic ] ) mn.x += ln.getX( k ), mn.y += ln.getY( k ), mn.z += ln.getZ( k );
			const ax = [ Math.abs( mn.x ), Math.abs( mn.y ), Math.abs( mn.z ) ];
			const k = ax[ 0 ] >= ax[ 1 ] && ax[ 0 ] >= ax[ 2 ] ? 0 : ax[ 1 ] >= ax[ 2 ] ? 1 : 2, o = ( k + 1 ) % 3, q = ( k + 2 ) % 3;
			const lo = box.min.toArray(), hi = box.max.toArray();
			const uvOf = ( i ) => { lpa.fromBufferAttribute( lp, i ); const a = lpa.toArray(); return [ a[ o ] - lo[ o ], a[ q ] - lo[ q ] ]; };
			return { uv: [ uvOf( ia ), uvOf( ib ), uvOf( ic ) ], col: [ col[ 0 ], hi[ o ] - lo[ o ], hi[ q ] - lo[ q ] ] };

		};
		for ( let i = 0; i < count; i += 3 ) {

			const ia = idx ? idx.getX( i ) : i, ib = idx ? idx.getX( i + 1 ) : i + 1, ic = idx ? idx.getX( i + 2 ) : i + 2;
			va.fromBufferAttribute( pos, ia ); vb.fromBufferAttribute( pos, ib ); vc.fromBufferAttribute( pos, ic );
			na.fromBufferAttribute( nor, ia ); nb.fromBufferAttribute( nor, ib ); nc.fromBufferAttribute( nor, ic );
			const ua = uv ? [ uv.getX( ia ), uv.getY( ia ) ] : [ 0, 0 ], ub = uv ? [ uv.getX( ib ), uv.getY( ib ) ] : [ 0, 0 ], uc = uv ? [ uv.getX( ic ), uv.getY( ic ) ] : [ 0, 0 ];
			if ( box ) { const pf = panelOf( ia, ib, ic ); this.tri( va, vb, vc, na, nb, nc, ...pf.uv, pf.col ); continue; }
			this.tri( va, vb, vc, na, nb, nc, ua, ub, uc, this.panel ? [ col[ 0 ], 0, 0 ] : col );

		}

	}

	append( other ) {

		for ( const k of [ 'p', 'n', 'uv', 'c' ] ) for ( const x of other[ k ] ) this[ k ].push( x );

	}

	toGeometry() {

		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( this.p ), 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( this.n ), 3 ) );
		g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( this.uv ), 2 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( this.c ), 3 ) );
		g.userData.keepUV = true;
		return g;

	}

}

export function basisMatrix( right, up, back, pos ) {

	return new Matrix4().makeBasis( right, up, back ).setPosition( pos );

}
