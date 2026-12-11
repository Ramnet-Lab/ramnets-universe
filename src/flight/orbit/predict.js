// The predicted path: the ship's state integrated forward with the flight's own geodesic step ( sim.js ), so the drawn orbit is the
// one the ship flies. Kerr orbits do not close ( the periapsis precesses, an inclined orbit's plane turns ), so the path runs for a
// number of revolutions or a proper-time horizon, not one closed ellipse. Readouts: periapsis / apoapsis radii and markers, the radial
// period, an eccentricity ( ra - rp ) / ( ra + rp ), the fate ( 'orbit', 'plunge' at the central body, 'impact' on a planet, 'escape'
// when unbound and leaving ), whether the path dips inside the ISCO, and, against a target body, the closest approach on both paths.
//
// A maneuver node ( { tau, dv: [ prograde, normal, radial ] c, afterburner }, or { tau, startTau, world: delta-v as a world vector }:
// an autopilot burn ) branches a planned path at its proper time: the burn is
// the flight's finite burn, centred on the node.

import * as K from '../../physics/kerrCPU.js';
import { pointToOut } from '../charts.js';
import { clone, finite, coastStep, coastTo, gravityFor, tOut, worldPos, nodeVector, frame, burn, thrustAt, observe, relativeSpeed, sp, op, CROSS_R, failRadius, len, sub, norm } from './sim.js';
import { bodyPositionAt, bodyVelocityAt, captureRadius, targetPlanet } from './bodies.js';

const TAU2 = Math.PI * 2;
export const PREDICT_REVS = 2.5;
const MAX_STEPS = 2400;
const MAX_TAU = 12000; // M

// integrate a coasting path from s ( not mutated ). opts: { revs, maxTau, maxSteps, target, timeM0, tOut0, keep }
// keep: also return the sample states ( the transfer search departs from them )
export function trajectory( s0, opts = {} ) {

	const s = clone( s0 );
	const E = - s.pt;
	// a bound orbit is followed for its revolutions however long they take ( a Newtonian period from the energy: an outer
	// planet's orbit lasts millions of M ); an unbound one ends as an escape once well past where it started
	const aN = E < 1 ? 1 / ( 2 * ( 1 - E ) ) : Infinity;
	const revs = opts.revs ?? PREDICT_REVS, maxSteps = opts.maxSteps ?? MAX_STEPS;
	const maxTau = opts.maxTau ?? Math.min( 1e10, Math.max( MAX_TAU, ( revs + 0.5 ) * TAU2 * Math.pow( aN, 1.5 ) ) );
	const rH = op.rHorizon, rFail = failRadius();
	const r0 = K.radius( s.P, sp );
	const rEsc = Math.max( 300, 4 * r0, E < 1 ? 4 * aN : 0, opts.gravity?.field.outerRadius || 0 );
	const pts = new Float32Array( ( maxSteps + 1 ) * 3 ), taus = new Float64Array( maxSteps + 1 ), touts = new Float64Array( maxSteps + 1 ), rs = new Float64Array( maxSteps + 1 );
	const states = opts.keep ? [] : null;
	const t0 = opts.tOut0 ?? tOut( s );
	let n = 0, phi = 0, prev = null, fate = opts.impact ? 'impact' : 'orbit', rMin = Infinity;
	const push = () => {

		const w = pointToOut( s.t, s.P, sp ), o = K.fromKS( w.P );
		pts[ n * 3 ] = o[ 0 ]; pts[ n * 3 + 1 ] = o[ 1 ]; pts[ n * 3 + 2 ] = o[ 2 ];
		taus[ n ] = s.tau; touts[ n ] = w.t - t0; rs[ n ] = K.radius( s.P, sp );
		if ( states ) states.push( clone( s ) );
		if ( prev ) {

			const c = ( o[ 0 ] * prev[ 0 ] + o[ 1 ] * prev[ 1 ] + o[ 2 ] * prev[ 2 ] ) / ( Math.hypot( ...o ) * Math.hypot( ...prev ) );
			phi += Math.acos( Math.max( - 1, Math.min( 1, c ) ) );

		}

		prev = o;
		rMin = Math.min( rMin, rs[ n ] );
		n ++;

	};

	push();
	while ( fate === 'orbit' && n <= maxSteps && s.tau - s0.tau < maxTau && phi < revs * TAU2 ) {

		coastStep( s, Infinity, opts.gravity );
		const r = finite( s ) ? K.radius( s.P, sp ) : NaN;
		if ( ! ( r >= rFail ) ) { fate = 'plunge'; break; }
		push();
		if ( opts.gravity?.field.hit >= 0 ) { fate = 'impact'; break; }
		if ( r > rEsc && ( ! opts.gravity || - s.pt >= 1 ) ) { fate = 'escape'; break; }

	}

	// unbound and on its way out: an escape, even if the horizon cuts the drawing short
	const unbound = opts.gravity ? - s.pt >= 1 && opts.gravity.field.near < 0 : E >= 1;
	if ( fate === 'orbit' && unbound && n > 1 && rs[ n - 1 ] > rs[ n - 2 ] ) fate = 'escape';
	const out = { n, pts: pts.slice( 0, n * 3 ), tau: taus.slice( 0, n ), tOut: touts.slice( 0, n ), r: rs.slice( 0, n ), fate, rMin, energy: E, revs: phi / TAU2, states };
	apsides( out );
	out.isco = rMin < op.rIsco;
	if ( opts.target ) out.closest = closest( out, opts.target, opts.timeM0 ?? 0, op.spin, targetPlanet( opts.gravity?.field, opts.target ) );
	return out;

}

// periapses and apoapses: local minima and maxima of r over the samples, refined by a parabola through the three around each
function apsides( tr ) {

	const list = [];
	const r = tr.r;
	for ( let i = 1; i < tr.n - 1; i ++ ) {

		const lo = r[ i ] < r[ i - 1 ] && r[ i ] <= r[ i + 1 ], hi = r[ i ] > r[ i - 1 ] && r[ i ] >= r[ i + 1 ];
		if ( ! lo && ! hi ) continue;
		const d = r[ i - 1 ] - 2 * r[ i ] + r[ i + 1 ];
		const x = Math.abs( d ) > 1e-15 ? Math.max( - 1, Math.min( 1, 0.5 * ( r[ i - 1 ] - r[ i + 1 ] ) / d ) ) : 0;
		const rv = r[ i ] - 0.25 * ( r[ i - 1 ] - r[ i + 1 ] ) * x;
		const j = x < 0 ? i - 1 : i + 1, w = Math.abs( x );
		const at = ( a ) => a[ i ] + ( a[ j ] - a[ i ] ) * w;
		list.push( { kind: lo ? 'peri' : 'apo', i, r: rv, tau: at( tr.tau ), tOut: at( tr.tOut ), pos: [ 0, 1, 2 ].map( ( k ) => tr.pts[ i * 3 + k ] + ( tr.pts[ j * 3 + k ] - tr.pts[ i * 3 + k ] ) * w ) } );

	}

	// a near-circular orbit's r ripples with the integrator's noise: keep extrema that differ from their neighbours by a real margin
	const real = list.filter( ( a, k ) => {

		const b = list[ k + 1 ] || list[ k - 1 ];
		return ! b || Math.abs( a.r - b.r ) > 1e-4 * a.r;

	} );
	tr.apsides = real;
	const peri = real.filter( ( a ) => a.kind === 'peri' ), apo = real.filter( ( a ) => a.kind === 'apo' );
	tr.rPeri = peri.length ? peri[ 0 ].r : tr.n ? Math.min( ...tr.r ) : NaN;
	tr.rApo = tr.fate === 'escape' ? Infinity : apo.length ? apo[ 0 ].r : tr.n ? Math.max( ...tr.r ) : NaN;
	tr.ecc = Number.isFinite( tr.rApo ) ? ( tr.rApo - tr.rPeri ) / ( tr.rApo + tr.rPeri ) : 1;
	const same = peri.length > 1 ? peri : apo;
	tr.period = same.length > 1 ? same[ 1 ].tau - same[ 0 ].tau : NaN; // radial period, proper time
	tr.periodOut = same.length > 1 ? same[ 1 ].tOut - same[ 0 ].tOut : NaN; // the same on the distant clock

}

// the closest approach to a target body along the path: the minimum sample, refined between its neighbours against the body's exact
// place at each instant; the first sample inside the capture radius is the encounter
export function closest( tr, target, timeM0, spin = op.spin, planet = null ) {

	let best = Infinity, bi = - 1, enc = - 1;
	const capR = captureRadius( target ), q = [ 0, 0, 0 ];
	for ( let i = 0; i < tr.n; i ++ ) {

		bodyPositionAt( target, timeM0 + tr.tOut[ i ], spin, q, planet );
		const d = Math.hypot( tr.pts[ i * 3 ] - q[ 0 ], tr.pts[ i * 3 + 1 ] - q[ 1 ], tr.pts[ i * 3 + 2 ] - q[ 2 ] );
		if ( d < best ) { best = d; bi = i; }
		if ( enc < 0 && d < capR ) enc = i;

	}

	if ( bi < 0 ) return null;
	// refine on the two segments around the minimum
	let res = { i: bi, w: 0, dist: best };
	for ( const j of [ bi - 1, bi + 1 ] ) {

		if ( j < 0 || j >= tr.n ) continue;
		for ( let k = 1; k < 16; k ++ ) {

			const w = k / 16;
			const t = tr.tOut[ bi ] + ( tr.tOut[ j ] - tr.tOut[ bi ] ) * w;
			bodyPositionAt( target, timeM0 + t, spin, q, planet );
			const p = [ 0, 1, 2 ].map( ( c ) => tr.pts[ bi * 3 + c ] + ( tr.pts[ j * 3 + c ] - tr.pts[ bi * 3 + c ] ) * w );
			const d = Math.hypot( p[ 0 ] - q[ 0 ], p[ 1 ] - q[ 1 ], p[ 2 ] - q[ 2 ] );
			if ( d < res.dist ) res = { i: bi, j, w, dist: d };

		}

	}

	const j = res.j ?? bi, w = res.w;
	const lerp = ( a ) => a[ bi ] + ( a[ j ] - a[ bi ] ) * w;
	const t = lerp( tr.tOut );
	return {
		dist: res.dist, i: bi, tau: lerp( tr.tau ), tOut: t,
		shipPos: [ 0, 1, 2 ].map( ( c ) => tr.pts[ bi * 3 + c ] + ( tr.pts[ j * 3 + c ] - tr.pts[ bi * 3 + c ] ) * w ),
		targetPos: bodyPositionAt( target, timeM0 + t, spin, [], planet ),
		encounter: enc >= 0, encounterTau: enc >= 0 ? tr.tau[ enc ] : NaN, captureRadius: capR,
	};

}

// The live prediction: the coasting path from the ship's state and, with a node ahead, the planned path that branches at the node.
// args: { state, nodes: [ node ], target: desc | null, timeM0, revs }. The node's own record gets { pos, dir, dv, dur, startTau } back.
export function predict( args ) {

	const { state, target = null, timeM0 = 0 } = args;
	const t0 = tOut( state );
	const gravity = gravityFor( args );
	const opts = { revs: args.revs, target, timeM0, tOut0: t0, gravity };
	const base = trajectory( state, opts );
	const out = { base, plan: null, node: null, t0 };
	const node = ( args.nodes || [] ).find( ( n ) => n.tau >= state.tau - 1e-6 );
	if ( ! node ) return out;
	const s = clone( state );
	// the burn is centred on the node ( or starts at node.startTau when given ): start half its length early, never before now
	const v0 = clone( state );
	if ( ! coastTo( v0, Math.max( state.tau, node.tau ), gravity ) ) return out;
	const nv = node.world ? { dir: norm( node.world ), dv: len( node.world ), frame: frame( v0 ) } : nodeVector( v0, node.dv );
	const A = thrustAt( v0.P, node.afterburner !== false );
	const dur = nv.dv / A;
	const startTau = Math.max( state.tau, node.startTau ?? node.tau - dur / 2 );
	if ( ! coastTo( s, startTau, gravity ) ) return out;
	const pos = worldPos( v0 );
	const startOut = tOut( s ) - t0;
	const b = burn( s, nv.dir, nv.dv, { afterburner: node.afterburner !== false, gravity } );
	const plan = trajectory( s, { ...opts, impact: b.hit >= 0 } );
	out.plan = plan;
	out.node = { tau: node.tau, startTau, startOut, pos, dir: nv.dir, dv: nv.dv, applied: b.applied, dur, frame: { pro: nv.frame.pro, nor: nv.frame.nor, rad: nv.frame.rad } };
	return out;

}

// the relative speed of the ship's state against a target body at world time timeM ( c )
export function relativeTo( state, target, timeM, spin = op.spin, planet = null ) {

	const ob = observe( state );
	const q = bodyPositionAt( target, timeM, spin, [], planet );
	const V = bodyVelocityAt( target, timeM, spin, planet );
	return { dist: len( sub( ob.pos, q ) ), speed: relativeSpeed( ob, V ), relVel: sub( V, ob.vel ), toTarget: sub( q, ob.pos ), ob, targetPos: q, targetVel: V };

}
