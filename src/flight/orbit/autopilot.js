// The autopilot: flies a transfer to a target body ( departure burn, a mid-course correction, the capture burn, a slow approach until
// the ship holds station inside the body's capture radius ), or executes one planned maneuver node. It only commands: each frame
// update() returns { aim ( world direction for the nose ), throttle 0..1, afterburner } and the app turns the craft and fires the
// engine through the flight model, so every burn is the flight's own. The plans come from the orbit worker ( transfer.js ), asked
// through solve( type, args ) -> Promise.
//
// A burn starts at its planned proper time once the nose is within ALIGN of the burn direction ( later if the turn is not done ), and
// stops when the engine has delivered its delta-v along that direction ( the flight's own count, ShipFlight.dvVec ). The last frame of
// a burn throttles down to deliver exactly what is left.

import { captureRadius, aimPositionAt, aimVelocityAt, targetPlanet, AIM_LAG } from './bodies.js';
import { relativeTo } from './predict.js';
import { thrustAt, norm, len, dot, sub, relativeSpeed, insertionBurn } from './sim.js';
import { LEAD } from './transfer.js';

const ALIGN = Math.cos( 2.5 * Math.PI / 180 );
// the mid-course corrections: these fractions of the way from the departure burn to arrival ( the second matters on the long
// transfers out to a wormhole's ring )
const CORRECT_AT = [ 0.45, 0.9 ];
const CORRECT_MIN = 0.0015; // c: a smaller correction is not flown, unless over the time left it would move the arrival by
const CORRECT_DRIFT = 0.25; // this many capture radii
const CAPTURE_DONE = 0.003; // c: the capture burn stops below this relative speed
const APPROACH_SPEED = 0.008; // c: the closing speed of the final approach, at most
const THROAT_SPEED = 0.05; // c: the same into a wormhole: its throat is the destination ( the jump ), nothing to hold station on
const APPROACH_DEAD = 0.002; // c: a smaller velocity error is not corrected during the approach
const HOLD = 0.25; // capture radii from the aim point: the approach is over
const NEAR = 5; // capture radii: a transfer asked for this close skips the plan ( the approach plans again past 8 )

export class Autopilot {

	constructor( { solve, timeRate = 10 } ) {

		this.solve = solve;
		this.timeRate = timeRate;
		this.phase = 'off';
		this.text = '';
		this._token = 0;

	}

	get active() {

		return this.phase !== 'off' && this.phase !== 'done' && this.phase !== 'failed';

	}

	// fly a transfer to the body ( a plain descriptor, bodies.js )
	startTransfer( target ) {

		this._reset( 'transfer' );
		this.target = target;
		this.phase = 'plan';
		this._plan = null;

	}

	// execute a predicted node: { startTau, dir, dv }
	startNode( node ) {

		this._reset( 'node' );
		this.phase = 'burn';
		this._burn = { label: 'node burn', startTau: node.startTau, dir: node.dir, dv: node.dv, left: node.dv, next: 'done' };

	}

	cancel( reason = 'cancelled' ) {

		if ( ! this.active ) return false;
		this._token ++;
		this.phase = 'off';
		this.text = `Autopilot off: ${ reason }`;
		this.cancelled = reason;
		return true;

	}

	clear() {

		this._token ++;
		this.phase = 'off';
		this.text = '';
		this.target = null;
		this._burn = null;

	}

	_reset( kind ) {

		this._token ++;
		this.kind = kind;
		this._burn = null;
		this._plan = null;
		this._asked = false;
		this._corrected = 0;
		this._coastFrom = null;
		this.arrived = false;
		this.cancelled = null;
		this.dvSpent = 0;
		this.text = '';

	}

	// ctx: { flight, timeM, spin, nose ( world unit ), dt }. Returns the command, or null when the autopilot is not flying.
	update( ctx ) {

		if ( ! this.active ) return null;
		const f = ctx.flight;
		if ( f.state !== 'flying' ) { this.cancel( 'the flight ended' ); return null; }
		const dvNow = f.dvVec;
		const delivered = this._lastDv && this._burn ? dot( [ dvNow[ 0 ] - this._lastDv[ 0 ], dvNow[ 1 ] - this._lastDv[ 1 ], dvNow[ 2 ] - this._lastDv[ 2 ] ], this._burn.dir ) : 0;
		this._lastDv = [ ...dvNow ];
		const cmd = { aim: null, throttle: 0, afterburner: true };
		const secs = ( tau ) => Math.max( 0, ( tau - f.s.tau ) / this.timeRate );
		const name = this.target ? this.target.name : '';
		const planet = this.target && targetPlanet( f.field, this.target );

		switch ( this.phase ) {

			case 'plan': {

				// already close ( well inside where the approach gives up and plans again ): no transfer, match its motion and close in
				if ( ! this._asked && relativeTo( f.s, this.target, ctx.timeM, ctx.spin, planet ).dist < NEAR * captureRadius( this.target ) ) { this.phase = 'capture'; break; }
				this.text = `Autopilot: plotting a transfer to ${ name }`;
				if ( ! this._asked ) this._ask( 'transfer', { state: snap( f.s ), target: this.target, timeM0: ctx.timeM, spin: ctx.spin }, ( p ) => {

					if ( ! p ) { this.phase = 'failed'; this.text = `Autopilot: no transfer to ${ name } found from this orbit`; return; }
					this._plan = p;
					this._burn = { label: 'departure burn', startTau: p.depTau, dir: norm( p.dv ), dv: p.dv1, left: p.dv1, next: 'coast' };
					this.phase = 'burn';

				} );
				break;

			}

			case 'burn': {

				const b = this._burn;
				if ( f.s.tau >= b.startTau - 0.5 ) b.left -= Math.max( 0, delivered );
				this.dvSpent += Math.max( 0, delivered );
				cmd.aim = b.dir;
				const A = thrustAt( f.s.P, true );
				if ( b.left <= 1e-5 ) { this._burnDone( b ); cmd.throttle = 0; break; }
				const aligned = dot( ctx.nose, b.dir ) >= ALIGN;
				if ( f.s.tau >= b.startTau && aligned ) {

					cmd.throttle = Math.min( 1, b.left / ( A * Math.max( 1e-3, ctx.dt * this.timeRate ) ) );
					this.text = `Autopilot: ${ b.label }, ${ fmtDv( b.left ) } left`;

				} else if ( f.s.tau >= b.startTau ) this.text = `Autopilot: turning to the ${ b.label }`;
				else this.text = `Autopilot: ${ b.label } in ${ fmtS( secs( b.startTau ) ) }, ${ fmtDv( b.dv ) }${ aligned ? '' : ', turning' }`;
				break;

			}

			case 'coast': {

				const p = this._plan;
				if ( this._coastFrom == null ) this._coastFrom = f.s.tau;
				const tArr = p.arrTau;
				this.text = `Autopilot: coasting to ${ name }, arrival in ${ fmtS( secs( tArr ) ) }`;
				if ( this._corrected < CORRECT_AT.length && f.s.tau >= this._coastFrom + CORRECT_AT[ this._corrected ] * ( tArr - this._coastFrom ) && ! this._asked ) {

					const left = p.arrW - ctx.timeM;
					this._ask( 'correct', { state: snap( f.s ), target: this.target, timeM0: ctx.timeM, arrW: p.arrW, lead: LEAD * 0.5, spin: ctx.spin }, ( c ) => {

						this._corrected ++;
						if ( c ) p.arrTau = c.arrTau;
						if ( c && ( c.dv1 >= CORRECT_MIN || c.dv1 * left > CORRECT_DRIFT * captureRadius( this.target ) ) ) {

							this._burn = { label: 'mid-course correction', startTau: c.depTau, dir: norm( c.dv ), dv: c.dv1, left: c.dv1, next: 'coast' };
							this.phase = 'burn';

						}

					} );

				}

				// the capture burn is centred on the arrival
				const rel = relativeTo( f.s, this.target, ctx.timeM, ctx.spin, planet );
				const dur = this._capDur = ( planet ? rel.speed : relativeSpeed( rel.ob, aimVelocityAt( this.target, ctx.timeM, ctx.spin ) ) ) / thrustAt( f.s.P, true );
				// Turn before arrival so the ship can brake as soon as it reaches the rendezvous.
				if ( planet && f.s.tau >= tArr - dur / 2 - LEAD ) cmd.aim = norm( rel.relVel );
				if ( f.s.tau >= tArr - dur / 2 ) this.phase = 'capture';
				// a coast that has gone well past the arrival without getting close: plan again
				if ( f.s.tau > tArr + 200 ) this.phase = 'plan', this._asked = false;
				break;

			}

			case 'capture':
			case 'approach': {

				const rel = relativeTo( f.s, this.target, ctx.timeM, ctx.spin, planet );
				const capR = captureRadius( this.target );
				const A = thrustAt( f.s.P, true );
				const step = A * Math.max( 1e-3, ctx.dt * this.timeRate );
				// Finish a planet rendezvous at the planned stand-off distance on the ship's current side of the surface.
				const aimV = planet ? rel.targetVel : aimVelocityAt( this.target, ctx.timeM, ctx.spin );
				const to = planet ? rel.toTarget.map( ( x ) => x * ( 1 - AIM_LAG * capR / rel.dist ) ) : sub( aimPositionAt( this.target, ctx.timeM, ctx.spin ), rel.ob.pos );
				const d = len( to );
				const relAim = relativeSpeed( rel.ob, aimV );
				let need = sub( aimV, rel.ob.vel ); // world
				if ( this.phase === 'approach' ) {

					// close on the aim point at a speed that falls with the distance
					const close = this.target.to ? Math.min( THROAT_SPEED, d / 30 ) : Math.min( APPROACH_SPEED, d / 150 );
					const n = norm( to );
					need = [ 0, 1, 2 ].map( ( i ) => need[ i ] + close * n[ i ] );
					if ( d < HOLD * capR && relAim < CAPTURE_DONE ) {

						if ( planet ) {

							const dv = insertionBurn( planet, rel ), magnitude = len( dv );
							this._burn = { label: 'orbit insertion', startTau: f.s.tau, dir: norm( dv ), dv: magnitude, left: magnitude, next: 'arrived' };
							this.phase = 'burn';

						} else { this.phase = 'done'; this.arrived = true; this.text = `Autopilot: in ${ name }'s orbit, trailing it by ${ rel.dist.toFixed( 1 ) } M`; }
						break;

					}
					if ( rel.dist > 8 * capR ) { this.phase = 'plan'; this._asked = false; this._corrected = 0; break; }

				}

				const m = len( need );
				const done = this.phase === 'capture' ? relAim < CAPTURE_DONE : m < APPROACH_DEAD;
				if ( done ) {

					if ( this.phase === 'capture' ) this.phase = 'approach';
					this.text = `Autopilot: closing on ${ name }, ${ rel.dist.toFixed( 1 ) } M`;
					break;

				}

				const dir = norm( need );
				cmd.aim = dir;
				this._burn = { dir };
				this.dvSpent += Math.max( 0, delivered );
				if ( dot( ctx.nose, dir ) >= ALIGN ) cmd.throttle = Math.min( 1, m / step );
				this.text = this.phase === 'capture' ? `Autopilot: capture burn, ${ fmtDv( relAim ) } to match` : `Autopilot: closing on ${ name }, ${ rel.dist.toFixed( 1 ) } M`;
				break;

			}

		}

		return cmd;

	}

	// the proper time of the next thing the autopilot must not skip under time warp ( warp.js ): a burn's start, the mid-course
	// correction, the capture; now while it plans, waits for the worker or burns; null when it is not flying
	nextEventTau( f ) {

		if ( ! this.active ) return null;
		const now = f.s.tau;
		if ( this._asked || this.phase === 'plan' || this.phase === 'capture' || this.phase === 'approach' ) return now;
		if ( this.phase === 'burn' ) return this._burn ? this._burn.startTau : now;
		if ( this.phase === 'coast' && this._plan ) {

			const p = this._plan, from = this._coastFrom ?? now;
			const corr = this._corrected >= CORRECT_AT.length ? Infinity : from + CORRECT_AT[ this._corrected ] * ( p.arrTau - from );
			return Math.min( corr, p.arrTau - ( this._capDur || 0 ) / 2 - LEAD );

		}

		return now;

	}

	_burnDone( b ) {

		this._burn = null;
		if ( b.next === 'coast' ) {

			this.phase = 'coast';
			if ( b.label === 'departure burn' ) this._coastFrom = null; // the correction's timing runs from the departure
			this._asked = false;

		} else {

			this.phase = 'done';
			this.arrived = b.next === 'arrived';
			this.text = this.arrived ? `Autopilot: orbit insertion at ${ this.target.name } complete` : 'Autopilot: node burn complete';

		}

	}

	// one outstanding worker job; its answer is dropped if the autopilot was cancelled or restarted meanwhile
	_ask( type, args, then ) {

		this._asked = true;
		const token = this._token;
		this.solve( type, args ).then( ( r ) => {

			if ( token !== this._token ) return;
			this._asked = false;
			then( r );

		}, () => {

			if ( token !== this._token ) return;
			this.phase = 'failed';
			this.text = 'Autopilot: the plan could not be computed';

		} );

	}

}

export const snap = ( s ) => ( { P: [ ...s.P ], p: [ ...s.p ], pt: s.pt, t: s.t, tau: s.tau } );
export const fmtDv = ( v ) => `${ Math.max( 0, v ).toFixed( 3 ) } c`;
export function fmtS( s ) {

	if ( ! Number.isFinite( s ) ) return '--';
	if ( s < 60 ) return `${ Math.ceil( s ) } s`;
	const m = Math.floor( s / 60 );
	return `${ m } m ${ String( Math.floor( s - 60 * m ) ).padStart( 2, '0' ) } s`;

}
