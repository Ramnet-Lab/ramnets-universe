// Transfer to a target body, found against the real integrator ( shoot and correct ).
//
// 1. The ship's coasting path is sampled over the next revolution and a half: each sample is a departure candidate ( at least LEAD M of
//    proper time ahead, so the craft can turn to the burn ).
// 2. For each departure and a few flight times around the Hohmann time, a Newtonian Lambert arc ( universal variables, M = 1 ) from the
//    ship to where the body will be gives a first guess of the burn and a cost estimate ( departure + arrival delta-v, plus a little for
//    the time it all takes ).
// 3. The best few are shot with the flight's own burn and geodesic: Newton's method on the burn's world delta-v vector, finite
//    differences for the Jacobian, until the ship arrives within MISS M of the rendezvous point ( bodies.js aimPositionAt ) at the
//    arrival time. The arrival burn is the relative speed there. The cheapest converged one is the plan.
//
// correction() re-shoots from a later state for the same arrival time ( a mid-course correction ), starting from no burn.
// Times: proper time tau ( the ship's ), world time ( App.timeM, the planets' clock ) = timeM0 + tOut( s ) - tOut( s0 ).

import * as K from '../../physics/kerrCPU.js';
import { clone, finite, coastStep, coastH, coastTo, gravityFor, tOut, observe, burn, sp, op, CROSS_R, failRadius, norm, len, sub, dot, cross } from './sim.js';
import { trajectory } from './predict.js';
import { bodyPositionAt, aimPositionAt, aimVelocityAt, targetPlanet } from './bodies.js';
import { relativeSpeed } from './sim.js';

export const LEAD = 40; // M of proper time before the departure burn ( 4 s ): time to turn the craft
const MISS = 0.15; // M: a shot this close to the body has converged
const TOF_MUL = [ 0.55, 0.7, 0.85, 1, 1.15 ];
const TIME_COST = 0.02; // c of delta-v that waiting and flying for one Hohmann time of this transfer is worth ( at home, near 0.02 c per 1000 M )
const REFINE = 4; // candidates shot with the integrator
// Newton's finite-difference step ( c ) and iterations. Small: a transfer out to a wormhole's ring ( 50k M, a Hohmann time of 1e7 M )
// turns 1e-4 c into thousands of M of miss, past where the miss is linear in the burn
const FD = 1e-6, ITERS = 16;

// ---------------------------------------------------------------------------------- Lambert ( Newtonian, mu = 1 )

const stumpC = ( z ) => z > 1e-6 ? ( 1 - Math.cos( Math.sqrt( z ) ) ) / z : z < - 1e-6 ? ( Math.cosh( Math.sqrt( - z ) ) - 1 ) / ( - z ) : 0.5 - z / 24;
const stumpS = ( z ) => {

	if ( z > 1e-6 ) { const s = Math.sqrt( z ); return ( s - Math.sin( s ) ) / ( s * s * s ); }
	if ( z < - 1e-6 ) { const s = Math.sqrt( - z ); return ( Math.sinh( s ) - s ) / ( s * s * s ); }
	return 1 / 6 - z / 120;

};

// velocities at r1 and r2 of the single-revolution arc taking time T, going round the same way as the pole h
export function lambert( r1v, r2v, T, h ) {

	const r1 = len( r1v ), r2 = len( r2v );
	const c = Math.max( - 1, Math.min( 1, dot( r1v, r2v ) / ( r1 * r2 ) ) );
	let dnu = Math.acos( c );
	if ( dot( cross( r1v, r2v ), h ) < 0 ) dnu = 2 * Math.PI - dnu;
	const A = Math.sin( dnu ) * Math.sqrt( r1 * r2 / ( 1 - c ) );
	if ( ! ( Math.abs( A ) > 1e-6 ) ) return null;
	const y = ( z ) => r1 + r2 + A * ( z * stumpS( z ) - 1 ) / Math.sqrt( stumpC( z ) );
	const F = ( z ) => { const yz = y( z ); return yz < 0 ? NaN : Math.pow( yz / stumpC( z ), 1.5 ) * stumpS( z ) + A * Math.sqrt( yz ) - T; };
	// bisection on z over the single-revolution range; the lower end moves up until y > 0
	let lo = - 4 * Math.PI * Math.PI, hi = 4 * Math.PI * Math.PI * 0.999;
	while ( ! ( F( lo ) < 0 ) && lo < hi ) lo = lo < - 1 ? lo / 2 : lo + 0.1;
	if ( ! ( F( lo ) < 0 ) || ! ( F( hi ) > 0 ) ) return null;
	for ( let k = 0; k < 80; k ++ ) {

		const m = 0.5 * ( lo + hi );
		if ( F( m ) < 0 ) lo = m; else hi = m;

	}

	const z = 0.5 * ( lo + hi ), yz = y( z );
	const f = 1 - yz / r1, g = A * Math.sqrt( yz ), gd = 1 - yz / r2;
	return { v1: [ 0, 1, 2 ].map( ( i ) => ( r2v[ i ] - f * r1v[ i ] ) / g ), v2: [ 0, 1, 2 ].map( ( i ) => ( gd * r2v[ i ] - r1v[ i ] ) / g ) };

}

// ---------------------------------------------------------------------------------- shooting

// coast s ( mutated ) until its outgoing time reaches tGoal ( absolute ); false on a plunge
function coastToOut( s, tGoal, gravity ) {

	let t = tOut( s ), rate = K.shipTimeRate( s.P, s.p, s.pt, sp ), n = 0;
	const rFail = failRadius();
	while ( t < tGoal - 1e-4 && n ++ < 20000 ) {

		const h = Math.min( coastH( s.P ), Math.max( 1e-3, ( tGoal - t ) / Math.max( rate, 1e-3 ) ) );
		const t1 = t;
		const taken = coastStep( s, h, gravity );
		if ( gravity?.field.hit >= 0 || ! finite( s ) || K.radius( s.P, sp ) < rFail ) return false;
		t = tOut( s );
		rate = ( t - t1 ) / taken;

	}

	return t >= tGoal - 1e-4;

}

// burn x ( world delta-v vector, c ) from the state, coast to world time arrW; the miss vector ( ship - body ) and the arrival state
function shoot( sd, x, ctx, arrW ) {

	const s = clone( sd );
	const m = len( x );
	if ( m > 1e-9 && burn( s, norm( x ), m, { afterburner: true, gravity: ctx.gravity } ).hit >= 0 ) return null;
	if ( ! finite( s ) ) return null;
	const goal = ctx.t0 + ( arrW - ctx.timeM0 );
	if ( ! coastToOut( s, goal, ctx.gravity ) ) return null;
	const ob = observe( s );
	const tw = ctx.timeM0 + ob.tOut - ctx.t0; // the world time the state actually reached
	const q = aimPositionAt( ctx.target, tw, ctx.spin, ctx.planet );
	return { miss: sub( ob.pos, q ), state: s, ob, tw };

}

function solve3( J, b ) {

	const det = ( m ) => m[ 0 ][ 0 ] * ( m[ 1 ][ 1 ] * m[ 2 ][ 2 ] - m[ 1 ][ 2 ] * m[ 2 ][ 1 ] ) - m[ 0 ][ 1 ] * ( m[ 1 ][ 0 ] * m[ 2 ][ 2 ] - m[ 1 ][ 2 ] * m[ 2 ][ 0 ] ) + m[ 0 ][ 2 ] * ( m[ 1 ][ 0 ] * m[ 2 ][ 1 ] - m[ 1 ][ 1 ] * m[ 2 ][ 0 ] );
	const D = det( J );
	if ( ! ( Math.abs( D ) > 1e-300 ) ) return null;
	return [ 0, 1, 2 ].map( ( c ) => det( J.map( ( row, i ) => row.map( ( v, j ) => ( j === c ? b[ i ] : v ) ) ) ) / D );

}

// Newton on the burn vector: the departure state sd, a first guess x0, the arrival world time
function newton( sd, x0, ctx, arrW, iters = ITERS ) {

	let x = [ ...x0 ];
	let r = shoot( sd, x, ctx, arrW );
	if ( ! r ) return null;
	for ( let it = 0; it < iters; it ++ ) {

		if ( len( r.miss ) < MISS ) break;
		const d = FD, J = [ [ 0, 0, 0 ], [ 0, 0, 0 ], [ 0, 0, 0 ] ];
		for ( let k = 0; k < 3; k ++ ) {

			const xk = [ ...x ];
			xk[ k ] += d;
			const rk = shoot( sd, xk, ctx, arrW );
			if ( ! rk ) return null;
			for ( let i = 0; i < 3; i ++ ) J[ i ][ k ] = ( rk.miss[ i ] - r.miss[ i ] ) / d;

		}

		const step = solve3( J, r.miss.map( ( v ) => - v ) );
		if ( ! step ) return null;
		const sl = len( step ), lim = Math.max( 0.02, 0.5 * len( x ) );
		const k = sl > lim ? lim / sl : 1;
		// a step that makes the miss worse is halved, twice at most
		let tried = null;
		for ( let h = k, tries = 0; tries < 3; h *= 0.5, tries ++ ) {

			const xn = x.map( ( v, i ) => v + h * step[ i ] );
			const rn = shoot( sd, xn, ctx, arrW );
			if ( rn && ( len( rn.miss ) < len( r.miss ) || tries === 2 ) ) { tried = { x: xn, r: rn }; break; }

		}

		if ( ! tried ) return null;
		x = tried.x; r = tried.r;

	}

	if ( len( r.miss ) >= MISS ) return null;
	const V = aimVelocityAt( ctx.target, r.tw, ctx.spin, ctx.planet );
	return { x, dv1: len( x ), miss: len( r.miss ), dv2: relativeSpeed( r.ob, V ), arrTau: r.state.tau, arrW: r.tw };

}

// args: { state, target, timeM0, spin } -> plan { depTau, depW, dv: world vector, dv1, dv2, arrTau, arrW, tof, cost } or null
export function solveTransfer( args ) {

	const { state, target, timeM0 } = args;
	const spin = args.spin ?? op.spin;
	const t0 = tOut( state );
	const gravity = gravityFor( args );
	const planet = targetPlanet( gravity?.field, target );
	const ctx = { target, timeM0, t0, spin, gravity, planet };
	const path = trajectory( state, { revs: 1.5, keep: true, maxSteps: 900, gravity } );
	const rT = target.moon ? len( bodyPositionAt( target, timeM0, spin ) ) : target.orbitRadius;
	const tCost = TIME_COST / ( Math.PI * Math.pow( 0.5 * ( len( observe( state ).pos ) + rT ), 1.5 ) ); // per M
	const cands = [];
	const step = Math.max( 1, Math.floor( path.n / 36 ) );
	for ( let i = 0; i < path.n; i += step ) {

		const sd = path.states[ i ];
		if ( sd.tau - state.tau < LEAD ) continue;
		const ob = observe( sd );
		const depW = timeM0 + path.tOut[ i ];
		const r1 = len( ob.pos );
		const h = norm( cross( ob.pos, ob.vel ) );
		const Th = Math.PI * Math.pow( 0.5 * ( r1 + rT ), 1.5 );
		for ( const m of TOF_MUL ) {

			const T = Th * m;
			const q = aimPositionAt( target, depW + T, spin, planet );
			const L = lambert( ob.pos, q, T, h );
			if ( ! L ) continue;
			const dv1 = len( sub( L.v1, ob.vel ) );
			const dv2 = len( sub( aimVelocityAt( target, depW + T, spin, planet ), L.v2 ) );
			if ( dv1 > 0.45 ) continue;
			cands.push( { sd, depW, T, guess: sub( L.v1, ob.vel ), est: dv1 + dv2 + tCost * ( depW - timeM0 + T ) } );

		}

	}

	cands.sort( ( a, b ) => a.est - b.est );
	let best = null;
	for ( const c of cands.slice( 0, REFINE ) ) {

		const n = newton( c.sd, c.guess, ctx, c.depW + c.T );
		if ( ! n ) continue;
		const cost = n.dv1 + n.dv2 + tCost * ( n.arrW - timeM0 );
		if ( ! best || cost < best.cost ) best = { depTau: c.sd.tau, depW: c.depW, dv: n.x, dv1: n.dv1, dv2: n.dv2, arrTau: n.arrTau, arrW: n.arrW, tof: c.T, miss: n.miss, cost, est: c.est };

	}

	return best;

}

// a mid-course correction from the state for the same arrival world time: { dv: world vector, dv1, miss, arrTau } or null
// args: { state, target, timeM0, arrW, lead }: the burn starts lead M of proper time after the state ( time to turn the craft )
export function correction( args ) {

	const { target, arrW, lead = 0 } = args;
	const spin = args.spin ?? op.spin;
	const s = clone( args.state ), ta = tOut( s );
	const gravity = gravityFor( args );
	if ( lead > 0 && ! coastTo( s, s.tau + lead, gravity ) ) return null;
	const t0 = tOut( s ), timeM0 = args.timeM0 + t0 - ta;
	const ctx = { target, timeM0, t0, spin, gravity, planet: targetPlanet( gravity?.field, target ) };
	if ( arrW - timeM0 < 20 ) return null;
	const n = newton( s, observeGuess( s ), ctx, arrW, 8 );
	return n ? { depTau: s.tau, dv: n.x, dv1: n.dv1, dv2: n.dv2, miss: n.miss, arrTau: n.arrTau, arrW: n.arrW } : null;

}

// a tiny prograde burn: Newton needs a direction to start from
function observeGuess( s ) {

	const v = norm( observe( s ).vel );
	return v.map( ( x ) => x * 1e-4 );

}
