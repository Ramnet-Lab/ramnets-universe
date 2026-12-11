// The planets' field: pull( T, P ) sums each planet's Newtonian pull at a world point and time, and answers the navigation questions of
// that moment: which body's frame the ship is in, which body is nearest, whether the ship touched a surface. The flight does not feel the
// pull yet ( our ShipFlight has no hook for it, and the orbit game's predictor would not know of it ): navigation reads the frames, the
// events and the surfaces only. A flight that wants the gravity applies the returned magnitude along `acc` as a kick after every substep.
//
//   field.pull( T, Pworld )   Newtonian magnitude sum m / d^2 ( G = 1 ), the unit direction in field.acc; sets hit
//   field.hit                 index of the body whose surface the ship is inside, or -1
//   field.frame / field.near  body index of the frame the ship is in ( d < frame radius ), nearest body; -1 for none
//   field.rel                 ship position relative to the frame body ( the near body when no frame ), field.dist its length
//   field.nearRel / nearDist  ship position relative to the nearest body, and its length ( the frame body can be another, larger one )
//   field.sweep( p0, T0 )     the first body whose surface the straight step from ( p0, T0 ) to the last pull passes through, or -1
//   field.T / field.pos       the time and world position of the last pull
//
// Bodies farther than PULL_RANGE are not summed ( the pull there is under 3e-7 ); their orbit radius is the cheap cull.
import { orbitPosition, orbitVelocity } from './bodies.js';

export const PULL_RANGE = 25;

export class PlanetField {

	constructor( model ) {

		this.bodies = model.bodies;
		this.acc = [ 0, 0, 1 ];
		this.hit = - 1;
		this.cap = Infinity;
		this.frame = - 1;
		this.near = - 1;
		this.rel = [ 0, 0, 0 ];
		this.dist = Infinity;
		this.nearRel = [ 0, 0, 0 ];
		this.nearDist = Infinity;
		this._s = [ 0, 0, 0 ];
		this.T = 0;
		this.pos = [ 0, 0, 0 ];
		this._b = [ 0, 0, 0 ];

	}

	pull( T, P ) {

		const bodies = this.bodies, b = this._b;
		const rs = Math.hypot( P[ 0 ], P[ 1 ], P[ 2 ] );
		let ax = 0, ay = 0, az = 0, hit = - 1, frame = - 1, near = - 1, nearD = Infinity, frameK = Infinity, gap = Infinity;
		let fx = 0, fy = 0, fz = 0, nx = 0, ny = 0, nz = 0;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const o = bodies[ i ];
			const reach = Math.max( PULL_RANGE, o.frame ); // the cutoff is the pull's: a light planet far out has a frame wider than it
			if ( Math.abs( rs - o.r ) > reach ) continue;
			orbitPosition( o.r, o.phase, o.tilt, o.omega, T, b );
			const dx = b[ 0 ] - P[ 0 ], dy = b[ 1 ] - P[ 1 ], dz = b[ 2 ] - P[ 2 ];
			const d = Math.hypot( dx, dy, dz );
			if ( d > reach ) continue;
			if ( d < o.radius ) hit = i;
			if ( d - o.radius < gap ) gap = d - o.radius;
			if ( d < nearD ) { nearD = d; near = i; nx = - dx; ny = - dy; nz = - dz; }
			if ( d < o.frame && d / o.frame < frameK ) { frameK = d / o.frame; frame = i; fx = - dx; fy = - dy; fz = - dz; }
			if ( d > PULL_RANGE ) continue;
			const k = o.mass / ( d * d * d ); // m / d^2 along the unit ( dx, dy, dz ) / d
			ax += dx * k; ay += dy * k; az += dz * k;

		}

		const a = Math.hypot( ax, ay, az );
		if ( a > 0 ) { this.acc[ 0 ] = ax / a; this.acc[ 1 ] = ay / a; this.acc[ 2 ] = az / a; }
		this.hit = hit;
		this.cap = Math.max( 0.02, gap ); // the largest substep that cannot carry a 0.5 c ship through a surface unseen
		this.frame = frame;
		this.near = near;
		const rel = this.rel;
		if ( frame >= 0 ) { rel[ 0 ] = fx; rel[ 1 ] = fy; rel[ 2 ] = fz; this.dist = frameK * bodies[ frame ].frame; }
		else if ( near >= 0 ) { rel[ 0 ] = nx; rel[ 1 ] = ny; rel[ 2 ] = nz; this.dist = nearD; }
		else { rel[ 0 ] = P[ 0 ]; rel[ 1 ] = P[ 1 ]; rel[ 2 ] = P[ 2 ]; this.dist = rs; }
		this.nearRel[ 0 ] = nx; this.nearRel[ 1 ] = ny; this.nearRel[ 2 ] = nz;
		this.nearDist = nearD;
		this.T = T;
		this.pos[ 0 ] = P[ 0 ]; this.pos[ 1 ] = P[ 1 ]; this.pos[ 2 ] = P[ 2 ];
		return a;

	}

	// a fast ship can cross a small planet between two samples: the step as a straight line relative to each body ( from its position then
	// to its position now ), its closest point against the surface
	sweep( p0, T0 ) {

		const b = this._s, p1 = this.pos, T1 = this.T;
		for ( let i = 0; i < this.bodies.length; i ++ ) {

			const o = this.bodies[ i ];
			this.position( i, T0, b );
			const ax = p0[ 0 ] - b[ 0 ], ay = p0[ 1 ] - b[ 1 ], az = p0[ 2 ] - b[ 2 ];
			this.position( i, T1, b );
			const dx = p1[ 0 ] - b[ 0 ] - ax, dy = p1[ 1 ] - b[ 1 ] - ay, dz = p1[ 2 ] - b[ 2 ] - az;
			const l2 = dx * dx + dy * dy + dz * dz;
			const u = l2 > 0 ? Math.min( 1, Math.max( 0, - ( ax * dx + ay * dy + az * dz ) / l2 ) ) : 0;
			if ( Math.hypot( ax + dx * u, ay + dy * u, az + dz * u ) < o.radius ) return i;

		}

		return - 1;

	}

	reason( i ) {

		return 'Crashed into ' + ( this.bodies[ i ] ? this.bodies[ i ].name : 'a planet' );

	}

	position( i, T, out ) {

		const o = this.bodies[ i ];
		return orbitPosition( o.r, o.phase, o.tilt, o.omega, T, out );

	}

	velocity( i, T, out ) {

		const o = this.bodies[ i ];
		return orbitVelocity( o.r, o.phase, o.tilt, o.omega, T, out );

	}

}
