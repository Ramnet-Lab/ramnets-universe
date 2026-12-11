// Where an orbiting body is at any world time: the same circular-orbit model as World._place ( a Kerr circular rate
// Omega = 1 / ( r^1.5 + a ) on an inclined plane, moons at a small Newtonian rate about their planet ), from a plain descriptor
// so a Web Worker can evaluate it. World time is App.timeM: the outgoing chart's coordinate time, up to a constant.

import { orbitPosition, orbitVelocity } from '../../nav/bodies.js';

const MOON_RATE = 0.5; // World.js

// a plain descriptor of world.bodies[ i ] ( null for one the orbit game cannot target: the opening's bodies ). A wormhole orbits on
// its ring like a planet ( to: the account it leads to ); flying into its throat takes the jump
export function bodyDesc( world, i, name = '' ) {

	const b = world.bodies[ i ];
	if ( ! b || b.prologue || b.fixed ) return null;
	const p = b.params;
	const d = { index: i, kind: b.kind, name, radius: b.radius, orbitRadius: p.orbitRadius, orbitPhase: p.orbitPhase, orbitTilt: p.orbitTilt, login: world.login };
	if ( b.kind === 'wormhole' ) d.to = b.login;
	if ( b.kind === 'moon' ) {

		const parent = bodyDesc( world, b.parent );
		if ( ! parent ) return null;
		d.moon = { phase: p.phase, orbitRadius: p.orbitRadius };
		d.parent = parent;

	}

	return d;

}

export function bodyPositionAt( d, t, spin, out = [ 0, 0, 0 ], planet = null ) {

	if ( planet ) return orbitPosition( planet.r, planet.phase, planet.tilt, planet.omega, t, out );

	if ( d.moon ) {

		bodyPositionAt( d.parent, t, spin, out );
		const m = d.moon;
		const th = m.phase + MOON_RATE * t / Math.pow( m.orbitRadius, 1.5 );
		out[ 0 ] += m.orbitRadius * Math.cos( th );
		out[ 1 ] += 0.25 * m.orbitRadius * Math.sin( th );
		out[ 2 ] -= m.orbitRadius * Math.sin( th );
		return out;

	}

	const omega = 1 / ( Math.pow( d.orbitRadius, 1.5 ) + spin );
	return orbitPosition( d.orbitRadius, d.orbitPhase, d.orbitTilt, omega, t, out );

}

// World coordinate velocity dX/dt, analytic for a body in the gravity model.
export function bodyVelocityAt( d, t, spin, planet = null ) {

	if ( planet ) return orbitVelocity( planet.r, planet.phase, planet.tilt, planet.omega, t, [ 0, 0, 0 ] );

	const h = 0.05;
	const a = bodyPositionAt( d, t + h, spin ), b = bodyPositionAt( d, t - h, spin );
	return [ ( a[ 0 ] - b[ 0 ] ) / ( 2 * h ), ( a[ 1 ] - b[ 1 ] ) / ( 2 * h ), ( a[ 2 ] - b[ 2 ] ) / ( 2 * h ) ];

}

// the body's period in world time ( the planet's own; a moon's about its planet )
export function bodyPeriod( d, spin ) {

	if ( d.moon ) return 2 * Math.PI * Math.pow( d.moon.orbitRadius, 1.5 ) / MOON_RATE;
	return 2 * Math.PI * ( Math.pow( d.orbitRadius, 1.5 ) + spin );

}

// within this distance ( M, centre to centre ) of the body the ship has an encounter; slow enough there, it is captured
export const captureRadius = ( d ) => Math.max( 2.5, 4 * d.radius );
export const CAPTURE_SPEED = 0.01; // c, relative

// A transfer to a gravitating planet approaches above its orbit plane. A ship overtaken by the planet can reach that
// point without crossing the surface. The point has the planet's velocity, since the orbit pole is fixed.
// Without gravity the ship meets the body on its orbit, trailing it. Wormholes are aimed at dead on to take the jump.
export const AIM_LAG = 0.5;
// Targets carry the world's index. The gravity model has only planets and forks.
export const targetPlanet = ( field, target ) => field?.bodies.find( ( b ) => b.index === target.index );
function aimLag( d, t, spin ) {

	if ( d.to ) return 0;
	const v = bodyVelocityAt( d, t, spin );
	return AIM_LAG * captureRadius( d ) / ( Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] ) || 1 );

}

export function aimPositionAt( d, t, spin, planet = null ) {

	if ( planet ) {

		const p = bodyPositionAt( d, t, spin, [], planet ), offset = AIM_LAG * captureRadius( d );
		p[ 1 ] += offset * Math.cos( planet.tilt );
		p[ 2 ] += offset * Math.sin( planet.tilt );
		return p;

	}

	const k = aimLag( d, t, spin );
	if ( ! d.moon ) return bodyPositionAt( d, t - k, spin );
	const p = bodyPositionAt( d, t, spin ), v = bodyVelocityAt( d, t, spin );
	return [ p[ 0 ] - k * v[ 0 ], p[ 1 ] - k * v[ 1 ], p[ 2 ] - k * v[ 2 ] ];

}

export function aimVelocityAt( d, t, spin, planet = null ) {

	return bodyVelocityAt( d, planet || d.moon ? t : t - aimLag( d, t, spin ), spin, planet );

}

// the body's own orbit as world points ( one revolution, n points ) for the NAV plot
export function bodyOrbit( d, t, spin, n = 96 ) {

	const T = bodyPeriod( d, spin ), out = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) {

		const p = bodyPositionAt( d, t + T * i / n, spin );
		out[ i * 3 ] = p[ 0 ]; out[ i * 3 + 1 ] = p[ 1 ]; out[ i * 3 + 2 ] = p[ 2 ];

	}

	return out;

}
