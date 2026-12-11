// Relativistic flight model of the ship. G = c = M = 1, f64.
//
// The ship is a timelike body in Kerr: position P and covariant momentum ( p, pt ) in the INGOING
// Kerr-Schild chart (regular across the future horizon, the one a falling ship crosses), integrated by RK4
// on the geodesic Hamiltonian H = -1/2 with an engine 4-force on top. Everything the renderer needs is
// converted to the OUTGOING chart ( charts.js ): the chart the photons are traced in.
//
//   proper time  tau   advances dtWall * TIME_RATE * warp per wall second
//   coordinate   t     the outgoing-chart time, the distant observer's clock; world time advances by dtdtau per tau
//
// Engine: each substep u += A dtau e with e the unit spacelike vector orthogonal to u along the commanded
// nose direction ( built in the outgoing chart, where the app's directions live, and pulled back ), then u is
// renormalised so g( u, u ) = -1.

import * as K from '../physics/kerrCPU.js';
import { pointToOut, pointToIn, jacobianToOut, invert4, mulMV, dot4, uFromState, stateFromU, zamoU, zamoGamma } from './charts.js';
import { buildTetrad, boostTetrad, viewTetrad } from './tetrad.js';
import { tideReadouts, tideFade, TAU_LOST } from './tide.js';
import { zamoOrbitalSpeed } from '../physics/orbits.js';

const sp = K.shipParams, op = K.cpuParams;

export const TIME_RATE = 10; // M per wall second, the same constant as App.js
export const THRUST = 0.05; // c per M at full throttle
export const AFTERBURNER = 15; // multiplier: 0.75 c/M, above the hover threshold at 1.1 r_photon ( ZAMO rest, a = 0.9 ), about 0.65 c/M
// the afterburner pushes with the full AFTERBURNER only deep in the well, where getting out needs it ( inside BOOST_NEAR M the main
// engine alone cannot escape ). In open space it is BOOST times the main engine, so its speed builds over about half a second instead
// of a single frame. Smoothstep between BOOST_NEAR and BOOST_FAR.
export const BOOST = 2;
export const BOOST_NEAR = 6;
export const BOOST_FAR = 12;
export const START_WORLD = [ 0, 4, 40 ];
const CROSS_R = 1.02; // x r+: crossing starts, the outgoing chart is singular below
const WARN_HORIZON = 1.15;
const WARN_STAR = 1.35; // x the star's radius: the 'star' warning
// A star system ( World centre 'star' ): kerrCPU's parameter sets carry the star's radius as rSurface ( 0 for a hole ). Outside it the
// ship follows the same Kerr exterior as the planets ( at the star's low spin and r > 3 M: Newtonian gravity with small corrections );
// reaching the surface ends the flight at once ( state 'lost', lostCause 'star' ), as the horizon does for a hole.
export const surfaceRadius = () => sp.rSurface || 0;
// where a path ends: the star's surface, or just outside the horizon ( the crossing starts there )
export const failRadius = () => Math.max( CROSS_R * op.rHorizon, surfaceRadius() );
// Time warp: warp ( set by the app each frame, 1 by default ) multiplies the proper time a frame advances. Under thrust it is held to
// PHYSICS_WARP, flown on the flight's own substeps; coasting above that rides the rails: the orbit game's own coasting step ( coastH,
// about 200 a revolution, the same integrator as the prediction ), so a warped coast follows the predicted path. Off 'flying' it is 1.
export const WARP_LEVELS = [ 1, 2, 5, 10, 50, 100, 1000 ];
export const PHYSICS_WARP = 4;
// the coasting step at P: a small fraction of the local orbital time r^1.5, and of r ( a radial fall ), never below 0.02 M. Far out
// that is a quarter of r: a few thousand steps a revolution of an outer planet's orbit
export function coastH( P ) {

	const r = K.radius( P, sp );
	return Math.max( 0.02, Math.min( 0.03 * r * Math.sqrt( r ), 0.25 * r ) );

}

const CROSS_SECONDS = 1.2;
const DTDTAU_MAX = 50;
const R_STOP = 0.3; // below this the integration freezes ( ring singularity )
const MAX_SUBSTEPS = 4000;
export const GAMMA_MAX = 20; // a thrust kick that would take the ZAMO Lorentz factor past this is not applied
// the main engine ( W, S ) holds a cruise speed of 0.2 c relative to the local ZAMO: above it, a kick that would speed the craft up is
// skipped. Faster, the aberration squeezes the view ahead into a shrinking cone and flying forward reads as backing away. The
// afterburner ( Shift ) holds 0.5 c: it climbs out of a deep well by pushing against gravity, not by racing to a huge Lorentz factor
// ( past about 0.5 c the aberrated, Doppler-shifted view swings too fast to read ). Gravity is not capped: a fall still gathers speed.
export const BETA_CRUISE = 0.2;
export const GAMMA_CRUISE = 1 / Math.sqrt( 1 - BETA_CRUISE * BETA_CRUISE );
export const BETA_AFTERBURNER = 0.5;
export const BETA_BOOST = BETA_AFTERBURNER; // the afterburner's speed cap under its older name
export const GAMMA_AFTERBURNER = 1 / Math.sqrt( 1 - BETA_AFTERBURNER * BETA_AFTERBURNER );
// Each drive level raises the speed ceiling by the same factor in Lorentz gamma.
export function warpGamma( level ) {

	const i = Math.max( 0, WARP_LEVELS.indexOf( level ) );
	return GAMMA_CRUISE * ( GAMMA_MAX / GAMMA_CRUISE ) ** ( i / ( WARP_LEVELS.length - 1 ) );

}

const FORECAST_NEAR = 15; // M: the escape forecast exists only this close to the hole
const FORECAST_EVERY = 250; // ms between forecast recomputes
const FORECAST_TAU = 300; // M of proper time before a burn that has not failed counts as escaped

const norm3 = ( v ) => {

	const x = v.x ?? v[ 0 ], y = v.y ?? v[ 1 ], z = v.z ?? v[ 2 ];
	const l = Math.hypot( x, y, z ) || 1;
	return [ x / l, y / l, z / l ];

};

const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];

// ship axes in world space: right, up, back (a right-handed triad: right x up = back)
export function shipBasis( forward, up = [ 0, 1, 0 ] ) {

	const back = norm3( forward ).map( ( x ) => - x );
	let right = cross( norm3( up ), back );
	if ( Math.hypot( ...right ) < 1e-6 ) right = cross( [ 0, 0, 1 ], back );
	right = norm3( right );
	return [ right, norm3( cross( back, right ) ), back ];

}

const finiteState = ( s ) => Number.isFinite( s.pt ) && Number.isFinite( s.t ) && s.P.every( Number.isFinite ) && s.p.every( Number.isFinite );
const save = ( to, from ) => {

	for ( let i = 0; i < 3; i ++ ) { to.P[ i ] = from.P[ i ]; to.p[ i ] = from.p[ i ]; }
	to.pt = from.pt; to.t = from.t; to.tau = from.tau;

};

// the flight's substep at P ( ingoing chart ): the same rule everywhere the ship is integrated with thrust
export function flightSubstep( P ) {

	return Math.min( 0.1, Math.max( 0.004, 0.1 * K.stepSize( P, 1, sp ) ) );

}

// the afterburner's thrust multiplier at P ( ingoing chart ): `full` inside BOOST_NEAR, BOOST beyond BOOST_FAR
export function afterburnerGain( P, full = AFTERBURNER ) {

	const r = K.radius( P, sp );
	const t = r > BOOST_NEAR ? Math.min( 1, ( r - BOOST_NEAR ) / ( BOOST_FAR - BOOST_NEAR ) ) : 0;
	return full + ( BOOST - full ) * t * t * ( 3 - 2 * t );

}

// u += dv e on the state s ( mutated ), e the unit spacelike vector orthogonal to u along the world direction fwd. Skipped when it would
// raise the ZAMO Lorentz factor past cap ( GAMMA_AFTERBURNER for the afterburner, GAMMA_CRUISE for the main engine, GAMMA_MAX when none
// is given; a kick that lowers it always applies ). Returns whether it applied. Shared by the flight and the orbit predictor.
export function kickState( s, dv, fwd, cap = GAMMA_MAX ) {

	return appliedKick( s, dv, fwd, cap ) !== 0;

}

// Warp kicks can exceed unit rapidity in one substep. A Lorentz boost keeps the
// velocity timelike, and fitting the kick to the cap keeps the burn log accurate.
function appliedKick( s, dv, fwd, cap, drive = false ) {

	const Jf = jacobianToOut( s.P, sp );
	const o = pointToOut( 0, s.P, sp );
	const uIn = uFromState( s.P, s.p, s.pt, sp );
	const uOut = mulMV( Jf, uIn );
	const g = K.metric( o.P, op );
	const k = K.toKS( fwd );
	const n = [ 0, k[ 0 ], k[ 1 ], k[ 2 ] ];
	const c = dot4( g, uOut, n );
	const v = n.map( ( x, i ) => x + c * uOut[ i ] );
	const vn = Math.sqrt( dot4( g, v, v ) );
	if ( ! ( vn > 1e-9 ) ) return 0;
	const eIn = mulMV( invert4( Jf ), v.map( ( x ) => x / vn ) );
	const kicked = ( d ) => {

		const along = drive ? Math.sinh( d ) : d, rest = drive ? Math.cosh( d ) : 1;
		return stateFromU( s.P, uIn.map( ( x, i ) => rest * x + along * eIn[ i ] ), sp );

	};
	let st = kicked( dv );
	const gNew = zamoGamma( s.P, st.p, st.pt, sp );
	if ( ! Number.isFinite( gNew ) ) return 0;
	if ( gNew > cap ) {

		const g0 = zamoGamma( s.P, s.p, s.pt, sp );
		if ( gNew > g0 ) {

			if ( ! drive || g0 >= cap ) return 0;
			let lo = 0, hi = dv;
			for ( let i = 0; i < 16; i ++ ) {

				const mid = ( lo + hi ) * 0.5;
				const candidate = kicked( mid );
				if ( zamoGamma( s.P, candidate.p, candidate.pt, sp ) <= cap ) { lo = mid; st = candidate; }
				else hi = mid;

			}

			if ( ! lo ) return 0;
			dv = lo;

		}

	}
	s.p = st.p;
	s.pt = st.pt;
	return dv;

}

export class ShipFlight {

	constructor( { startWorld = START_WORLD, timeRate = TIME_RATE, field = null } = {} ) {

		this.timeRate = timeRate;
		this.warp = 1; // time warp asked for ( WARP_LEVELS ); warpNow: the one the last update ran at
		this.warpNow = 1;
		this.thrust = THRUST;
		this.afterburner = AFTERBURNER;
		this.field = field;
		this.startWorld = startWorld;
		this.reset();

	}

	// the start: a prograde orbit at the start radius, so a ship left alone circles the hole instead of falling in. The ZAMO there is
	// boosted to the circular orbital speed along the azimuthal direction ( world +x at the default start ); the nose still faces the hole.
	reset( startWorld = this.startWorld ) {

		const P = K.toKS( startWorld );
		const rho = Math.hypot( P[ 0 ], P[ 1 ] );
		const r = K.radius( P, op );
		this.setPose( { world: startWorld, beta: zamoOrbitalSpeed( r, op.spin ), dir: K.fromKS( [ - P[ 1 ] / rho, P[ 0 ] / rho, 0 ] ), observer: 'zamo' } );
		this.forward = [ 0, 0, - 1 ];
		this._outputs();

	}

	// finish setting a new state: clocks, outputs
	_begin() {

		const o = pointToOut( this.s.t, this.s.P, sp );
		this.t0 = o.t;
		this.s.tau = 0;
		this.state = 'flying';
		this.epoch = ( this.epoch || 0 ) + 1; // a new state ( reset, respawn, setPose ): plans built on the old one are void
		this.warpLevel = 1; // Active forward drive multiplier, independent of orbital time warp.
		this.dvTotal = 0; // delta-v the engines delivered since this state began ( c )
		this.maneuver = false; // set by orbital navigation ( src/nav ) before a frame's update: that frame's thrust is a node burn, held to GAMMA_MAX, not the cruise cap ( as the prediction applies it ); one call only
		this.dvVec = [ 0, 0, 0 ]; // the same as a world vector
		this.crossT = 0; // seconds into the crossing
		this.lostT = 0; // seconds since lost
		this.crash = - 1;
		this.lostCause = null;
		this.lostBody = null;
		this.timeOffset = 0;
		this.stretchT = 0; // ship proper seconds since the horizon crossing ( the 'stretching' phase clock )
		this.fade = 1;
		this.dtdtau = 1;
		this._basis = shipBasis( [ 0, 0, - 1 ] );
		this._frozen = null; // { Pout, uout } at 1.02 r+
		this._fc = null; // escape forecast: the last finished answer
		this._fcJob = null; // the forecast being integrated, a slice per frame
		this.forward = [ 0, 0, - 1 ];
		this.up = [ 0, 1, 0 ];
		this._outputs();

	}

	respawn() {

		this.reset();

	}

	// place the ship ( tests, screenshots ): world position of the OUTGOING chart, a ZAMO observer
	// boosted to speed beta ( fraction of c, measured by the ZAMO ) along the world direction dir
	setPose( { world, beta = 0, dir = [ 0, 0, - 1 ], observer = 'zamo' } ) {

		const Pout = K.toKS( world );
		const u0 = observer === 'static' ? [ 1, 0, 0, 0 ] : zamoU( Pout, op );
		const t = buildTetrad( Pout, u0, [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ], op );
		const d = norm3( dir );
		const gam = 1 / Math.sqrt( 1 - beta * beta );
		const leg = [ t.e1, t.e2, t.e3 ];
		const uOut = [ 0, 1, 2, 3 ].map( ( i ) => gam * ( t.e0[ i ] + beta * ( d[ 0 ] * leg[ 0 ][ i ] + d[ 1 ] * leg[ 1 ][ i ] + d[ 2 ] * leg[ 2 ][ i ] ) ) );
		const Pin = pointToIn( 0, Pout, sp );
		const uIn = mulMV( invert4( jacobianToOut( Pin.P, sp ) ), uOut );
		this.s = stateFromU( Pin.P, uIn, sp );
		this.s.t = Pin.t;
		this._begin();
		this.forward = d;
		this._outputs();

	}

	// advance by proper time dtau ( M ). controls: { forward, throttle -1..1, afterburner }, world axes. A negative throttle
	// pushes along -forward ( reverse thrust ). Thrust is applied only when the state is 'flying' unless opts.force.
	// A step that leaves a non-finite state is undone: the last finite state stays. Returns this.
	advanceProper( dtau, controls = null, { force = false, rails = false } = {} ) {

		const s = this.s;
		let A = 0, fwd = null, cap = GAMMA_MAX, drive = 1;
		if ( controls && ( this.state === 'flying' || force ) && controls.throttle ) {

			const th = Math.max( - 1, Math.min( 1, controls.throttle ) );
			drive = th > 0 && ! controls.afterburner && ! this.maneuver ? controls.warp || 1 : 1;
			A = this.thrust * Math.abs( th ) * ( controls.afterburner ? this._afterburnerGain( s.P ) : drive );
			fwd = norm3( controls.forward ).map( ( x ) => x * Math.sign( th ) );
			cap = controls.afterburner ? GAMMA_AFTERBURNER : this.maneuver ? GAMMA_MAX : drive > 1 ? warpGamma( drive ) : GAMMA_CRUISE;

		}

		if ( ! rails ) this.maneuver = false;

		const good = this._good || ( this._good = { P: [ 0, 0, 0 ], p: [ 0, 0, 0 ], pt: 0, t: 0, tau: 0 } );
		save( good, s );
		let left = dtau, n = 0;
		while ( left > 1e-12 && this.crash < 0 && n ++ < MAX_SUBSTEPS ) {

			const r = K.radius( s.P, sp );
			if ( r < Math.max( R_STOP, rails ? failRadius() : surfaceRadius() ) || ! Number.isFinite( r ) ) break;
			let h = Math.min( left, rails ? coastH( s.P ) : flightSubstep( s.P ) );
			if ( this.field ) h = this.field.limitStep( s, h, this.timeOffset );
			const hit = this._substep( s, h, A, fwd, cap, drive > 1 );
			if ( ! finiteState( s ) ) { save( s, good ); break; }
			if ( hit >= 0 && this.state === 'flying' ) {

				// Only the live flight commits a loss. Forecasts use the same substep on their own state.
				this.crash = hit;
				this.lostBody = this.field.bodies[ hit ].name;
				this.lostCause = 'planet';
				this.lostT = 0;
				this.state = 'lost';

			}
			save( good, s );
			left -= h;

		}

		return this;

	}

	// coast ( no thrust ) by dtau on the rails: the prediction's step ( coastH ). A step that leaves a non-finite state is undone
	coastProper( dtau ) {

		return this.advanceProper( dtau, null, { rails: true } );

	}

	syncWorldTime( timeM ) {

		this.timeOffset = timeM - pointToOut( this.s.t, this.s.P, sp ).t;

	}

	// the afterburner's thrust multiplier at P ( ingoing chart ): AFTERBURNER inside BOOST_NEAR, BOOST beyond BOOST_FAR
	_afterburnerGain( P ) {

		return afterburnerGain( P, this.afterburner );

	}

	// The engine log counts only thrust. The planets kick the ship at the same endpoint, after the engine.
	_substep( s, h, A, fwd, cap = GAMMA_MAX, drive = false, timeOffset = this.timeOffset ) {

		K.shipStep( s, null, h, sp );
		const dv = A > 0 ? this._kick( s, A * h, fwd, cap, drive ) : 0;
		if ( dv && s === this.s ) {

			// delta-v the engines delivered ( c ), total and as a world vector: the orbit game's burn guide and log read it
			this.dvTotal += dv;
			for ( let i = 0; i < 3; i ++ ) this.dvVec[ i ] += dv * fwd[ i ];

		}
		return this.field ? this.field.applyStep( s, h, timeOffset ) : - 1;

	}

	// The orbit predictor can apply an impulse through the same kick as the flight.
	_kick( s, dv, fwd, cap = GAMMA_MAX, drive = false ) {

		return appliedKick( s, dv, fwd, cap, drive );

	}

	// Can a full burn straight away from the hole get out? 'free': the main engine alone; 'afterburner': only with it;
	// 'none': no return. A clone of the state is integrated with full thrust along the world direction from the hole to
	// the ship ( main engine first, then the afterburner from the same start ) until r passes max( 1.5 r, r + 10 ) while
	// moving out ( escaped ), falls below 1.02 r+ ( failed ) or FORECAST_TAU of proper time pass ( escaped if r grew ).
	// Beyond FORECAST_NEAR M it is 'free'. A fresh forecast starts at most every FORECAST_EVERY ms; the integration runs
	// in slices of budgetMs per call ( the frame loop passes about 1 ms: a full forecast can cost 10 ms ), and the last
	// finished answer is returned meanwhile ( null before the first one ). No budget: it finishes in this call.
	escapeForecast( budgetMs = Infinity ) {

		const r0 = K.radius( this.s.P, sp );
		if ( this.state !== 'flying' ) return 'none';
		if ( r0 >= FORECAST_NEAR ) { this._fcJob = null; return 'free'; }
		const clock = () => ( typeof performance !== 'undefined' ? performance.now() : Date.now() );
		const t0 = clock();
		if ( ! this._fcJob && ( ! this._fc || t0 - this._fcAt >= FORECAST_EVERY ) ) {

			const start = { P: [ ...this.s.P ], p: [ ...this.s.p ], pt: this.s.pt, t: this.s.t, tau: 0 };
			this._fcJob = { start, c: null, ab: false, tau: 0, r: r0, r0, rGoal: Math.max( 1.5 * r0, r0 + 10 ), rFail: failRadius(),
				timeOffset: this.timeOffset, out: this.positionOut ? norm3( this.positionOut ) : [ 0, 0, 1 ] };

		}

		const j = this._fcJob;
		if ( ! j ) return this._fc;
		let n = 0;
		for ( ;; ) {

			if ( ! j.c ) { j.c = { ...j.start, P: [ ...j.start.P ], p: [ ...j.start.p ] }; j.tau = 0; j.r = j.r0; }
			// one burn step; verdict: true escaped, false failed, null still going
			let verdict = null;
			if ( j.tau >= FORECAST_TAU ) verdict = j.r > j.r0;
			else {

				let h = Math.min( 0.25, Math.max( 0.01, 0.12 * K.stepSize( j.c.P, 1, sp ) ) );
				if ( this.field ) h = this.field.limitStep( j.c, h, j.timeOffset );
				const hit = this._substep( j.c, h, this.thrust * ( j.ab ? this._afterburnerGain( j.c.P ) : 1 ), j.out, j.ab ? GAMMA_AFTERBURNER : GAMMA_CRUISE, false, j.timeOffset );
				j.tau += h;
				const rn = finiteState( j.c ) ? K.radius( j.c.P, sp ) : NaN;
				if ( hit >= 0 || ! ( rn >= j.rFail ) ) verdict = false;
				else if ( rn > j.rGoal && rn > j.r ) verdict = true;
				j.r = rn;

			}

			if ( verdict !== null ) {

				if ( verdict || j.ab ) {

					this._fc = verdict ? ( j.ab ? 'afterburner' : 'free' ) : 'none';
					this._fcAt = clock();
					this._fcJob = null;
					return this._fc;

				}

				j.ab = true; // the main engine fails: try the afterburner from the same start
				j.c = null;

			}

			if ( ( ++ n & 31 ) === 0 && clock() - t0 >= budgetMs ) return this._fc;

		}

	}

	// per frame. ctl: { forward, up, throttle -1..1 ( negative: reverse ), afterburner }
	update( dtWall, ctl = {} ) {

		dtWall = Math.min( Math.max( dtWall, 0 ), 0.1 );
		if ( ctl.forward ) {

			this.forward = norm3( ctl.forward );
			if ( ctl.up ) this.up = norm3( ctl.up );

		}

		const wasLost = this.state === 'lost';
		const thrusting = !! ( ctl.forward && ctl.throttle );
		let w = this.state === 'flying' ? Math.max( 1, this.warp || 1 ) : 1;
		if ( thrusting ) w = Math.min( w, PHYSICS_WARP );
		this.warpNow = w; // the warp this frame actually ran at
		if ( w > PHYSICS_WARP ) this.coastProper( dtWall * this.timeRate * w );
		else this.advanceProper( dtWall * this.timeRate * w, ctl.forward ? { forward: this.forward, throttle: ctl.throttle || 0, afterburner: !! ctl.afterburner, warp: this.warpLevel } : null );
		const r = K.radius( this.s.P, sp );
		const rS = surfaceRadius();
		if ( this.state === 'flying' && rS > 0 && r <= rS * 1.001 ) {

			// into the star: no crossing, no stretch, gone at once
			this.state = 'lost';
			this.lostCause = 'star';
			this.lostT = 0;

		} else if ( this.state === 'flying' && r <= CROSS_R * this.rHorizon ) {

			this.state = 'crossing';
			this.crossT = 0;

		} else if ( this.state === 'crossing' ) {

			// nothing stretches outside the horizon: the stretch starts the frame the ship is inside r+
			this.crossT += dtWall;
			if ( r < this.rHorizon ) {

				this.state = 'stretching';
				this.stretchT = 0;

			} else if ( this.crossT >= CROSS_SECONDS ) this.state = 'lost';

		} else if ( this.state === 'stretching' ) {

			// proper time: tau advances dtWall * timeRate in M, which is dtWall in ship seconds
			this.crossT += dtWall;
			this.stretchT += dtWall;
			if ( this.stretchT >= TAU_LOST ) this.state = 'lost';

		} else if ( wasLost ) this.lostT += dtWall;

		this._outputs();
		return this;

	}

	get rSurface() {

		return surfaceRadius();

	}

	get rHorizon() {

		return op.rHorizon;

	}

	// tetrad of the ship at an arbitrary world point near it ( the chase camera ), same 4-velocity, legs
	// re-orthonormalised there. During the crossing it carries the visual collapse ( see _outputs ).
	tetradAt( world ) {

		const fz = this._frozen;
		if ( ! fz ) return this.cameraTetrad;
		const P = world ? K.toKS( world ) : fz.Pout;
		if ( this.state === 'flying' ) return viewTetrad( P, fz.uout, this._basis, op ); // see viewTetrad: no backwards look on a burn
		const t = this._collapse( buildTetrad( P, fz.uout, this._basis, op ) );
		return t;

	}

	// VISUAL APPROXIMATION, not physics: while the ship is crossing, the camera is held at its last converted pose
	// ( the outgoing chart is singular at the horizon ) and boosted toward the ship's back with a growing speed, so
	// the aberration crowds the outside sky into a shrinking ring before the fade reaches black.
	_collapse( t ) {

		const x = Math.min( 1, this.crossT / CROSS_SECONDS );
		const b = 0.995 * x * x;
		const back = this._basis[ 2 ];
		return boostTetrad( t, back.map( ( c ) => c * b ) );

	}

	_outputs() {

		const s = this.s, a = sp.spin;
		const r = K.radius( s.P, sp );
		const rH = op.rHorizon;
		this.radiusM = r;
		this.rPhoton = 2 * ( 1 + Math.cos( 2 / 3 * Math.acos( - a ) ) );
		this.rIsco = op.rIsco;
		this.tau = s.tau;
		this.shipClock = s.tau / this.timeRate;
		const rS = surfaceRadius();
		this.warn = rS > 0 ? ( r < WARN_STAR * rS ? 'star' : 'none' ) : r < WARN_HORIZON * rH ? 'horizon' : r < this.rPhoton ? 'photon' : 'none';
		const gam = zamoGamma( s.P, s.p, s.pt, sp );
		this.speedC = Number.isFinite( gam ) && gam > 1 ? Math.sqrt( 1 - 1 / ( gam * gam ) ) : 0;
		const rate = K.shipTimeRate( s.P, s.p, s.pt, sp );

		if ( r > CROSS_R * rH && ( this.state === 'flying' || this.crash >= 0 ) ) {

			const o = pointToOut( s.t, s.P, sp );
			const u = uFromState( s.P, s.p, s.pt, sp );
			const uOut = mulMV( jacobianToOut( s.P, sp ), u );
			this._basis = shipBasis( this.forward, this.up );
			this._frozen = { Pout: o.P, uout: uOut };
			this.tOut = o.t - this.t0;
			this.positionOut = K.fromKS( o.P );
			this.cameraTetrad = buildTetrad( o.P, uOut, this._basis, op );
			// dt_out / dtau = dt_in / dtau - ( 4 r / Delta ) dr / dtau
			const e = 1e-5, uu = u;
			const rp = K.radius( [ s.P[ 0 ] + e * uu[ 1 ], s.P[ 1 ] + e * uu[ 2 ], s.P[ 2 ] + e * uu[ 3 ] ], sp );
			const rm = K.radius( [ s.P[ 0 ] - e * uu[ 1 ], s.P[ 1 ] - e * uu[ 2 ], s.P[ 2 ] - e * uu[ 3 ] ], sp );
			const drdtau = ( rp - rm ) / ( 2 * e );
			const Delta = r * r - 2 * r + a * a;
			const v = rate - 4 * r / Delta * drdtau;
			this.dtdtau = Number.isFinite( v ) ? Math.min( DTDTAU_MAX, Math.max( 0, v ) ) : DTDTAU_MAX;
			this.fade = this.crash >= 0 ? 0 : 1;

		} else {

			// crossing / lost: pose and tetrad stay at the last converted state; the outside clock races
			this.dtdtau = DTDTAU_MAX;
			if ( this.state === 'flying' ) this.dtdtau = Math.min( DTDTAU_MAX, Math.max( 0, rate ) );
			this.fade = this.state === 'lost' ? 0 : this.state === 'stretching' ? tideFade( this.stretchT ) : 1; // stays 1 through the crossing
			if ( this._frozen ) this.cameraTetrad = this.state === 'flying' ? this.cameraTetrad : this._collapse( buildTetrad( this._frozen.Pout, this._frozen.uout, this._basis, op ) );

		}

		this.outsideClock = ( this.tOut ?? 0 ) / this.timeRate;
		// tidal readouts and the vertex-shader uniforms ( see tide.js ): zero stretch until the horizon is behind the ship
		const phase = this.state === 'stretching' ? 'stretching' : this.state === 'lost' ? 'gone' : 'outside';
		this.tide = tideReadouts( phase, phase === 'gone' ? TAU_LOST : this.stretchT, r, rH );

	}

}
