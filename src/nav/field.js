// The flight and both predictors sample the same moving planets. limitStep samples the start of a step.
// applyStep samples its end, checks for a surface crossing and applies the pull after the engine kick.
//
//   field.pull( T, Pworld )   Newtonian magnitude sum m / d^2 ( G = 1 ), the unit direction in field.acc; sets hit
//   field.hit                 index of the body whose surface the ship is inside, or -1
//   field.frame / field.near  body index of the frame the ship is in ( d < frame radius ), nearest body; -1 for none
//   field.rel                 ship position relative to the frame body ( the near body when no frame ), field.dist its length
//   field.nearRel / nearDist  ship position relative to the nearest body, and its length ( the frame body can be another, larger one )
//   field.sweep( p0, T0 )     the first body whose surface the straight step from ( p0, T0 ) to the last pull passes through, or -1
//   field.T / field.pos       the time and world position of the last pull
//   field.outerRadius         beyond this radius an escaping ship has cleared every planet's pull and frame
//
// Bodies farther than PULL_RANGE are not summed ( the pull there is under 3e-7 ); their orbit radius is the cheap cull.
import { orbitPosition, orbitVelocity } from './bodies.js';
import { fromKS, shipTimeRate } from '../physics/kerrCPU.js';
import { pointToOut } from '../flight/charts.js';
import { kickState, GAMMA_MAX } from '../flight/ShipFlight.js';

export const PULL_RANGE = 25;

export class PlanetField {

	constructor( model ) {

		this.model = model;
		this.bodies = model.bodies;
		this.outerRadius = this.bodies.reduce( ( r, b ) => Math.max( r, b.r + Math.max( PULL_RANGE, b.frame ) ), 0 );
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

	pull( T, P, lookAhead = 0 ) {

		const bodies = this.bodies, b = this._b;
		const rs = Math.hypot( P[ 0 ], P[ 1 ], P[ 2 ] );
		let ax = 0, ay = 0, az = 0, hit = - 1, frame = - 1, near = - 1, nearD = Infinity, frameK = Infinity, gap = Infinity;
		let fx = 0, fy = 0, fz = 0, nx = 0, ny = 0, nz = 0, approach = Infinity;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const o = bodies[ i ];
			const reach = Math.max( PULL_RANGE, o.frame ); // the cutoff is the pull's: a light planet far out has a frame wider than it
			if ( Math.abs( rs - o.r ) > reach + lookAhead ) continue;
			orbitPosition( o.r, o.phase, o.tilt, o.omega, T, b );
			const dx = b[ 0 ] - P[ 0 ], dy = b[ 1 ] - P[ 1 ], dz = b[ 2 ] - P[ 2 ];
			const d = Math.hypot( dx, dy, dz );
			approach = Math.min( approach, d );
			if ( d > reach ) continue;
			if ( d <= o.radius ) hit = i;
			if ( d - o.radius < gap ) gap = d - o.radius;
			if ( d < nearD ) { nearD = d; near = i; nx = - dx; ny = - dy; nz = - dz; }
			if ( d < o.frame && d / o.frame < frameK ) { frameK = d / o.frame; frame = i; fx = - dx; fy = - dy; fz = - dz; }
			if ( d > PULL_RANGE || d === 0 ) continue;
			const k = o.mass / ( d * d * d ); // m / d^2 along the unit ( dx, dy, dz ) / d
			ax += dx * k; ay += dy * k; az += dz * k;

		}

		const a = Math.hypot( ax, ay, az );
		if ( a > 0 ) { this.acc[ 0 ] = ax / a; this.acc[ 1 ] = ay / a; this.acc[ 2 ] = az / a; }
		this.hit = hit;
		this._approach = approach;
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

	sample( s, timeOffset, lookAhead = 0 ) {

		const o = pointToOut( s.t, s.P );
		return this.pull( o.t + timeOffset, fromKS( o.P ), lookAhead );

	}

	limitStep( s, h, timeOffset ) {

		// On the outer rails one step can span the whole pull range. Allow for both the ship and
		// planet moving, including the distance a relativistic ship covers per unit of proper time.
		const rate = 2 * Math.max( 1, shipTimeRate( s.P, s.p, s.pt ) );
		this.sample( s, timeOffset, rate * h );
		const d = this._approach;
		// In range, resolve the change in force over a pass by covering at most a quarter of the separation.
		const travel = Math.max( d - PULL_RANGE, 0.25 * d, 0.02 );
		const step = Math.min( h, this.cap, travel / rate );
		this._sweep = this.cap <= Math.max( 0.02, rate * step );
		return step;

	}

	applyStep( s, h, timeOffset ) {

		const startHit = this.hit, T = this.T, start = this._sweep ? this.pos.slice() : null;
		const a = this.sample( s, timeOffset );
		if ( startHit >= 0 ) this.hit = startHit;
		else if ( this.hit < 0 && start ) this.hit = this.sweep( start, T );
		if ( a > 0 ) kickState( s, a * h, this.acc, GAMMA_MAX );
		return this.hit;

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
			if ( Math.hypot( ax + dx * u, ay + dy * u, az + dz * u ) <= o.radius ) return i;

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
