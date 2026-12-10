// Where Mars can stand and how he gets there: a clearance grid over the cabin floor, built once from CABIN_WALK ( the
// pressure-hull boundary, walls, furniture, stations, desks, chairs and props ), and A* over it, string-pulled to straight
// legs ( Mars walks straight legs joined by turns in place, see MarsGait ). Eye-frame metres like CABIN_WALK.
// Doors count as open for planning; MarsBody opens them on the way. Nothing here runs per frame.

import { DOORS } from '../ship/ShipDoors.js';

const CELL = 0.1;
const SQ2 = Math.SQRT2;

export class MarsNav {

	// walk: CABIN_WALK ( areas, boundary, extension, obstacles grown by walk.radius ), seat: the hull->eye offset ( SEAT ),
	// radius: Mars' clearance from his centre, skip: obstacles left out ( his own dock box ), extra: Map of obstacle -> metres
	// more ( a box that undersizes what it stands for )
	// more ( a box that undersizes what it stands for ), boxes: more obstacles, in the same form as walk.obstacles
	constructor( walk, { seat, radius = 0.5, skip = [], extra = null, boxes = [] } = {} ) {

		this.walk = walk;
		this.seat = seat;
		this.R = radius;
		this.skip = skip;
		this.extra = extra;
		this.boxes = boxes;
		let x0 = Infinity, z0 = Infinity, x1 = - Infinity, z1 = - Infinity;
		for ( const a of walk.areas ) { x0 = Math.min( x0, a.min[ 0 ] ); z0 = Math.min( z0, a.min[ 2 ] ); x1 = Math.max( x1, a.max[ 0 ] ); z1 = Math.max( z1, a.max[ 2 ] ); }
		this.x0 = x0; this.z0 = z0;
		this.nx = Math.ceil( ( x1 - x0 ) / CELL ) + 1; this.nz = Math.ceil( ( z1 - z0 ) / CELL ) + 1;
		const N = this.nx * this.nz;
		this.blocked = new Uint8Array( N );
		this.g = new Float32Array( N );
		this.from = new Int32Array( N );
		this.seen = new Uint32Array( N ); // search stamp per cell
		this.closed = new Uint32Array( N );
		this.stamp = 0;
		this.heap = new Int32Array( N * 2 ); this.heapF = new Float32Array( N * 2 ); this.hn = 0;
		this.doors = DOORS.map( ( d ) => ( { name: d.name, x: d.x - seat.x, z: d.z - seat.z, axis: d.axis, width: d.width } ) );
		this._build();

	}

	ix( x ) { return Math.round( ( x - this.x0 ) / CELL ); }
	iz( z ) { return Math.round( ( z - this.z0 ) / CELL ); }
	cx( i ) { return this.x0 + i * CELL; }
	cz( j ) { return this.z0 + j * CELL; }

	_build() {

		const w = this.walk, B = this.blocked, nx = this.nx, nz = this.nz, R = this.R, grow = R - ( w.radius ?? 0.23 );
		B.fill( 1 );
		// the floor: inside an area box
		for ( const a of w.areas ) this._fillBox( a.min[ 0 ], a.min[ 2 ], a.max[ 0 ], a.max[ 2 ], 0 );
		// outside the hull boundary ( a polygon, except over the aft extension ), or within R of it
		const P = w.boundary, ext = w.extension;
		if ( P ) {

			const xs = [];
			for ( let j = 0; j < nz; j ++ ) {

				const z = this.cz( j );
				xs.length = 0;
				for ( let k = 0; k < P.length; k ++ ) {

					const a = P[ k ], b = P[ ( k + 1 ) % P.length ];
					if ( ( a[ 1 ] > z ) !== ( b[ 1 ] > z ) ) xs.push( a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * ( z - a[ 1 ] ) / ( b[ 1 ] - a[ 1 ] ) );

				}

				xs.sort( ( p, q ) => p - q );
				for ( let i = 0; i < nx; i ++ ) {

					const x = this.cx( i );
					if ( ext && x >= ext.min[ 0 ] && x <= ext.max[ 0 ] && z >= ext.min[ 2 ] && z <= ext.max[ 2 ] ) continue;
					let inside = false;
					for ( const c of xs ) if ( x > c ) inside = ! inside;
					if ( ! inside ) B[ j * nx + i ] = 1;

				}

			}

			for ( let k = 0; k < P.length; k ++ ) this._capsule( P[ k ], P[ ( k + 1 ) % P.length ], R, ext );

		}

		// walls, furniture, stations, props: their boxes are grown by the walker's radius already; grow them to Mars'
		for ( const b of [ ...( w.obstacles || [] ), ...this.boxes ] ) {

			if ( this.skip.includes( b ) ) continue;
			const e = grow + ( this.extra?.get( b ) || 0 );
			this._fillBox( b.min[ 0 ] - e, b.min[ 2 ] - e, b.max[ 0 ] + e, b.max[ 2 ] + e, 1 );

		}

	}

	_fillBox( x0, z0, x1, z1, v ) {

		const i0 = Math.max( 0, Math.ceil( ( x0 - this.x0 ) / CELL ) ), i1 = Math.min( this.nx - 1, Math.floor( ( x1 - this.x0 ) / CELL ) );
		const j0 = Math.max( 0, Math.ceil( ( z0 - this.z0 ) / CELL ) ), j1 = Math.min( this.nz - 1, Math.floor( ( z1 - this.z0 ) / CELL ) );
		for ( let j = j0; j <= j1; j ++ ) this.blocked.fill( v, j * this.nx + i0, j * this.nx + i1 + 1 );

	}

	// every cell within r of the segment a b ( outside the extension box )
	_capsule( a, b, r, ext ) {

		const i0 = Math.max( 0, Math.floor( ( Math.min( a[ 0 ], b[ 0 ] ) - r - this.x0 ) / CELL ) ), i1 = Math.min( this.nx - 1, Math.ceil( ( Math.max( a[ 0 ], b[ 0 ] ) + r - this.x0 ) / CELL ) );
		const j0 = Math.max( 0, Math.floor( ( Math.min( a[ 1 ], b[ 1 ] ) - r - this.z0 ) / CELL ) ), j1 = Math.min( this.nz - 1, Math.ceil( ( Math.max( a[ 1 ], b[ 1 ] ) + r - this.z0 ) / CELL ) );
		const dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ], l2 = dx * dx + dz * dz || 1;
		for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const x = this.cx( i ), z = this.cz( j );
			if ( ext && x >= ext.min[ 0 ] && x <= ext.max[ 0 ] && z >= ext.min[ 2 ] && z <= ext.max[ 2 ] ) continue;
			const t = Math.max( 0, Math.min( 1, ( ( x - a[ 0 ] ) * dx + ( z - a[ 1 ] ) * dz ) / l2 ) );
			if ( Math.hypot( x - a[ 0 ] - t * dx, z - a[ 1 ] - t * dz ) < r ) this.blocked[ j * this.nx + i ] = 1;

		}

	}

	// free for Mars' centre ( avoid: an extra disc { x, z, r } that counts as blocked, the player )
	free( x, z, avoid = null ) {

		const i = this.ix( x ), j = this.iz( z );
		if ( i < 0 || j < 0 || i >= this.nx || j >= this.nz || this.blocked[ j * this.nx + i ] ) return false;
		return ! avoid || Math.hypot( x - avoid.x, z - avoid.z ) >= avoid.r;

	}

	_freeCell( c, avoid ) {

		if ( this.blocked[ c ] ) return false;
		if ( ! avoid ) return true;
		const i = c % this.nx, j = ( c - i ) / this.nx;
		return Math.hypot( this.cx( i ) - avoid.x, this.cz( j ) - avoid.z ) >= avoid.r;

	}

	// the free cell nearest ( x, z ), within maxR metres, as [ x, z ], or null
	nearestFree( x, z, maxR = 2, avoid = null ) {

		const i0 = this.ix( x ), j0 = this.iz( z ), n = Math.ceil( maxR / CELL );
		let best = null, bd = Infinity;
		for ( let dj = - n; dj <= n; dj ++ ) for ( let di = - n; di <= n; di ++ ) {

			const i = i0 + di, j = j0 + dj;
			if ( i < 0 || j < 0 || i >= this.nx || j >= this.nz ) continue;
			const d = di * di + dj * dj;
			if ( d >= bd || ! this._freeCell( j * this.nx + i, avoid ) ) continue;
			bd = d; best = [ this.cx( i ), this.cz( j ) ];

		}

		return best;

	}

	// a straight leg whose every sample, every 5 cm, is free
	lineFree( ax, az, bx, bz, avoid = null ) {

		const n = Math.max( 1, Math.ceil( Math.hypot( bx - ax, bz - az ) / 0.05 ) );
		for ( let k = 0; k <= n; k ++ ) if ( ! this.free( ax + ( bx - ax ) * k / n, az + ( bz - az ) * k / n, avoid ) ) return false;
		return true;

	}

	// A* from a to b, string-pulled: [ [ x, z ], ... ] from a ( exactly ) to b ( exactly, if free ), or null.
	// a may sit off the grid's free cells ( a dock tucked against the console ): the search starts from the nearest free cell.
	path( ax, az, bx, bz, avoid = null ) {

		const nx = this.nx;
		const s = this._snap( ax, az, avoid ), t = this._snap( bx, bz, avoid );
		if ( s < 0 || t < 0 ) return null;
		const stamp = ++ this.stamp;
		const ti = t % nx, tj = ( t - ti ) / nx;
		const H = ( c ) => { const i = c % nx, j = ( c - i ) / nx, dx = Math.abs( i - ti ), dz = Math.abs( j - tj ); return ( dx + dz + ( SQ2 - 2 ) * Math.min( dx, dz ) ) * CELL; };
		this.hn = 0;
		this.seen[ s ] = stamp; this.g[ s ] = 0; this.from[ s ] = - 1;
		this._push( s, H( s ) );
		let found = false;
		while ( this.hn ) {

			const c = this._pop();
			if ( this.closed[ c ] === stamp ) continue;
			this.closed[ c ] = stamp;
			if ( c === t ) { found = true; break; }
			const ci = c % nx, cj = ( c - ci ) / nx;
			for ( let dj = - 1; dj <= 1; dj ++ ) for ( let di = - 1; di <= 1; di ++ ) {

				if ( ! di && ! dj ) continue;
				const i = ci + di, j = cj + dj;
				if ( i < 0 || j < 0 || i >= nx || j >= this.nz ) continue;
				const n = j * nx + i;
				if ( this.closed[ n ] === stamp || ! this._freeCell( n, avoid ) ) continue;
				if ( di && dj && ( ! this._freeCell( cj * nx + i, avoid ) || ! this._freeCell( j * nx + ci, avoid ) ) ) continue; // no corner cutting
				const gn = this.g[ c ] + ( di && dj ? SQ2 : 1 ) * CELL;
				if ( this.seen[ n ] === stamp && gn >= this.g[ n ] ) continue;
				this.seen[ n ] = stamp; this.g[ n ] = gn; this.from[ n ] = c;
				this._push( n, gn + H( n ) );

			}

		}

		if ( ! found ) return null;
		const cells = [];
		for ( let c = t; c >= 0; c = this.from[ c ] ) cells.push( c );
		cells.reverse();
		const pts = cells.map( ( c ) => { const i = c % nx; return [ this.cx( i ), this.cz( ( c - i ) / nx ) ]; } );
		pts[ 0 ] = [ ax, az ];
		const end = pts[ pts.length - 1 ];
		// a goal off the free cells ( the dock, tucked against the console ) is reached by one short last leg from the nearest
		if ( this.free( bx, bz, avoid ) ) pts[ pts.length - 1 ] = [ bx, bz ];
		const out = this._pull( pts, avoid );
		if ( ! this.free( bx, bz, avoid ) && Math.hypot( bx - end[ 0 ], bz - end[ 1 ] ) < 0.6 ) out.push( [ bx, bz ] );
		return out;

	}

	_snap( x, z, avoid ) {

		const p = this.free( x, z, avoid ) ? [ x, z ] : this.nearestFree( x, z, 1.2, avoid );
		return p ? this.iz( p[ 1 ] ) * this.nx + this.ix( p[ 0 ] ) : - 1;

	}

	// string pulling: from each corner, jump to the farthest later point in clear sight
	_pull( pts, avoid ) {

		const out = [ pts[ 0 ] ];
		let i = 0;
		while ( i < pts.length - 1 ) {

			let j = pts.length - 1;
			while ( j > i + 1 && ! this.lineFree( pts[ i ][ 0 ], pts[ i ][ 1 ], pts[ j ][ 0 ], pts[ j ][ 1 ], avoid ) ) j --;
			out.push( pts[ j ] );
			i = j;

		}

		return out;

	}

	_push( c, f ) {

		let k = this.hn ++;
		while ( k > 0 ) { const p = ( k - 1 ) >> 1; if ( this.heapF[ p ] <= f ) break; this.heap[ k ] = this.heap[ p ]; this.heapF[ k ] = this.heapF[ p ]; k = p; }
		this.heap[ k ] = c; this.heapF[ k ] = f;

	}

	_pop() {

		const top = this.heap[ 0 ], c = this.heap[ -- this.hn ], f = this.heapF[ this.hn ];
		let k = 0;
		for ( ;; ) {

			let m = 2 * k + 1;
			if ( m >= this.hn ) break;
			if ( m + 1 < this.hn && this.heapF[ m + 1 ] < this.heapF[ m ] ) m ++;
			if ( this.heapF[ m ] >= f ) break;
			this.heap[ k ] = this.heap[ m ]; this.heapF[ k ] = this.heapF[ m ]; k = m;

		}

		this.heap[ k ] = c; this.heapF[ k ] = f;
		return top;

	}

	// the door ( index ) a leg from a to b passes through, nearest a, and how far along the leg its threshold is ( m ), or null
	doorOn( ax, az, bx, bz ) {

		let best = null;
		const L = Math.hypot( bx - ax, bz - az );
		this.doors.forEach( ( d, i ) => {

			// the threshold line: across the door's axis at its position
			const ua = d.axis === 'z' ? az - d.z : ax - d.x, ub = d.axis === 'z' ? bz - d.z : bx - d.x;
			if ( ( ua > 0 ) === ( ub > 0 ) || ua === ub ) return;
			const t = ua / ( ua - ub ), x = ax + ( bx - ax ) * t, z = az + ( bz - az ) * t;
			const across = d.axis === 'z' ? x - d.x : z - d.z;
			if ( Math.abs( across ) > d.width / 2 ) return;
			if ( ! best || t * L < best.at ) best = { i, at: t * L };

		} );

		return best;

	}

}
