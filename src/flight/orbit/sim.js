// The orbit game's integrator: the flight's own geodesic step ( kerrCPU shipStep, RK4 in the ingoing Kerr-Schild chart ) and the
// flight's own engine kick ( ShipFlight kickState, with its speed caps ), so a predicted path is what the flight would fly. Coasting
// uses bigger steps than the frame loop ( adaptive in r, about 200 a revolution ); a burn uses the flight's own substep and thrust.
// Pure functions on plain states { P, p, pt, t, tau } ( ingoing chart, f64 ), safe in a Web Worker.
//
// World vectors are the app's world axes in the OUTGOING chart ( where the renderer, the planets and the ship's drawn pose live ).

import * as K from '../../physics/kerrCPU.js';
import { pointToOut, jacobianToOut, mulMV, uFromState, dot4 } from '../charts.js';
import { kickState, afterburnerGain, flightSubstep, failRadius, THRUST, GAMMA_CRUISE, GAMMA_AFTERBURNER } from '../ShipFlight.js';
export { failRadius };

export const sp = K.shipParams, op = K.cpuParams;
export const CROSS_R = 1.02; // x r+: below this the flight starts the crossing ( a plunge )

export const clone = ( s ) => ( { P: [ s.P[ 0 ], s.P[ 1 ], s.P[ 2 ] ], p: [ s.p[ 0 ], s.p[ 1 ], s.p[ 2 ] ], pt: s.pt, t: s.t, tau: s.tau } );
export const finite = ( s ) => Number.isFinite( s.pt ) && Number.isFinite( s.t ) && s.P.every( Number.isFinite ) && s.p.every( Number.isFinite );
export const norm = ( v ) => { const l = Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] ) || 1; return [ v[ 0 ] / l, v[ 1 ] / l, v[ 2 ] / l ]; };
export const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
export const dot = ( a, b ) => a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];
export const sub = ( a, b ) => [ a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] ];
export const len = ( v ) => Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] );

export const radius = ( s ) => K.radius( s.P, sp );

// the coasting step at P: a small fraction of the local orbital time r^1.5, and of r ( a radial fall ), never below 0.02 M
export function coastH( P ) {

	const r = K.radius( P, sp );
	return Math.max( 0.02, Math.min( 0.03 * r * Math.sqrt( r ), 0.25 * r, 25 ) );

}

// one coasting step ( at most hMax ); returns the step taken
export function coastStep( s, hMax = Infinity ) {

	const h = Math.min( hMax, coastH( s.P ) );
	K.shipStep( s, null, h, sp );
	return h;

}

// coast to proper time tau ( exactly )
export function coastTo( s, tau ) {

	let n = 0;
	while ( s.tau < tau - 1e-9 && n ++ < 100000 ) {

		coastStep( s, tau - s.tau );
		if ( ! finite( s ) || K.radius( s.P, sp ) < failRadius() ) return false;

	}

	return true;

}

// outgoing-chart time of a state ( the distant observer's clock: the planets' clock, up to a constant )
export const tOut = ( s ) => pointToOut( s.t, s.P, sp ).t;

// world position ( outgoing chart )
export function worldPos( s ) {

	return K.fromKS( pointToOut( 0, s.P, sp ).P );

}

// position, coordinate velocity dX/dt ( world, outgoing chart ), the outgoing 4-velocity and the outgoing time
export function observe( s ) {

	const o = pointToOut( s.t, s.P, sp );
	const u = mulMV( jacobianToOut( s.P, sp ), uFromState( s.P, s.p, s.pt, sp ) );
	return { pos: K.fromKS( o.P ), vel: K.fromKS( [ u[ 1 ] / u[ 0 ], u[ 2 ] / u[ 0 ], u[ 3 ] / u[ 0 ] ] ), u, Pout: o.P, tOut: o.t };

}

// the maneuver frame at a state ( world unit vectors ): prograde along the velocity, normal along r x v ( the orbit's pole ),
// radial out of the hole and orthogonal to both
export function frame( s ) {

	const ob = observe( s );
	const pro = norm( ob.vel );
	const nor = norm( cross( ob.pos, ob.vel ) );
	const rad = norm( cross( pro, nor ) );
	return { pro, nor, rad, pos: ob.pos, vel: ob.vel, ob };

}

// a node's delta-v ( prograde, normal, radial; c ) as a world direction and magnitude at the state
export function nodeVector( s, dv ) {

	const f = frame( s );
	const w = [ 0, 1, 2 ].map( ( i ) => dv[ 0 ] * f.pro[ i ] + dv[ 1 ] * f.nor[ i ] + dv[ 2 ] * f.rad[ i ] );
	const m = len( w );
	return { dir: m > 0 ? norm( w ) : f.pro, dv: m, frame: f };

}

// the engine's thrust at P ( c per M of proper time ) with or without the afterburner
export const thrustAt = ( P, afterburner ) => THRUST * ( afterburner ? afterburnerGain( P ) : 1 );

// A finite burn as the flight flies it: flight substeps, the engine kicking along the fixed world direction dir with the flight's speed
// cap, until dv ( c ) is delivered or maxTau passes ( a capped engine delivers nothing ). Returns { applied, tau }.
export function burn( s, dir, dv, { afterburner = true, maxTau = 400 } = {} ) {

	const cap = afterburner ? GAMMA_AFTERBURNER : GAMMA_CRUISE;
	let applied = 0, spent = 0;
	while ( applied < dv - 1e-12 && spent < maxTau ) {

		const A = thrustAt( s.P, afterburner );
		const h = flightSubstep( s.P );
		K.shipStep( s, null, h, sp );
		spent += h;
		const k = Math.min( A * h, dv - applied );
		if ( kickState( s, k, dir, cap ) ) applied += k;
		if ( ! finite( s ) || K.radius( s.P, sp ) < failRadius() ) break;

	}

	return { applied, tau: spent };

}

// proper relative speed ( c ) of the ship against a body moving with world coordinate velocity V at the ship ( outgoing chart )
export function relativeSpeed( ob, V ) {

	const g = K.metric( ob.Pout, op );
	const k = K.toKS( V );
	const ut = [ 1, k[ 0 ], k[ 1 ], k[ 2 ] ];
	const n = - dot4( g, ut, ut );
	if ( ! ( n > 0 ) ) return 1;
	const gam = - dot4( g, ob.u, ut ) / Math.sqrt( n );
	return gam > 1 ? Math.sqrt( 1 - 1 / ( gam * gam ) ) : 0;

}
