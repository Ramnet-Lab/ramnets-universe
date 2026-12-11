// The orbit game on the main thread: the live predicted orbit, the target, one maneuver node, the autopilot and the light goal ( an
// encounter, then a capture into the target's orbit, logged with the time and delta-v it took ). The heavy work ( predictions,
// transfer searches ) runs in the orbit worker; per frame this costs a few relative-velocity evaluations.
//
// Keys ( ship views, in the pilot seat, never during the opening, a jump or a text field; on foot the cartography table's buttons
// and the NAV screen do the same through action() ):
//   T          autopilot: transfer to the target ( again: cancel )
//   N          place a maneuver node at the next periapsis / apoapsis ( again: the one after )
//   X          delete the node
//   V          pick the node's handle: prograde, normal, radial
//   = / -      push the picked handle up / down ( held: faster )
//   B          autopilot: fly the node's burn
// Any flight key ( W S Shift, the arrows, A D ) takes the controls back from the autopilot. A node starts with no delta-v: = / - ( or
// the NAV screen's - / + buttons ) give it one before B can fly it; T needs no node, only a target.
//
// The target is the selected body ( a click, the WORLDS screen, a NAV pick ): a planet, a fork or a moon. It stays until another is
// selected, the system changes or the ship starts again.
//
// The game and its autopilot run in any ship view while flying, wherever the pilot is: seated, at the science station or walking
// the cabin. Only the keys need the seat ( the app passes no input elsewhere ); the plan, the predicted path and the autopilot are one
// state, worked the same from the NAV screen, the cartography table, the holo card and Mars.
//
// update( dt, ctx ) per frame, ctx: { active, input, timeM, spin, nose, world, selected, nameOf( index ) }.
// After it: command ( { aim, throttle, afterburner } or null: the autopilot's ), view ( what the NAV and FLIGHT screens draw ).

import { OrbitClient } from './client.js';
import { Autopilot, snap, fmtDv, fmtS } from './autopilot.js';
import { bodyDesc, bodyOrbit, bodyPositionAt, captureRadius, CAPTURE_SPEED, aimVelocityAt, targetPlanet } from './bodies.js';
import { relativeTo } from './predict.js';
import { relativeSpeed, dot, len } from './sim.js';
import { TIME_RATE } from '../ShipFlight.js';

export const ORBIT_KEYS = { transfer: 'KeyT', node: 'KeyN', del: 'KeyX', axis: 'KeyV', up: [ 'Equal', 'NumpadAdd' ], down: [ 'Minus', 'NumpadSubtract' ], burn: 'KeyB' };
const CANCEL_KEYS = [ 'KeyW', 'KeyS', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD' ];
export const AXES = [ 'prograde', 'normal', 'radial' ];
const STEP = 0.002; // c per press of = / -
const RATE = 0.03; // c per second, held
const PREDICT_EVERY = 0.4; // s between predictions while coasting
const PREDICT_BURNING = 0.08; // s, while the engine fires or a node is edited ( the NAV path follows a burn at about 10 Hz )
const NODE_LEAD = 20; // M: a node goes at least this far ahead
const MESSAGE_S = 9;
const LOG_KEY = 'ru.orbitLog';

export class OrbitGame {

	constructor( { flight, timeRate = TIME_RATE, worker = true, client = null } ) {

		this.flight = flight;
		this.timeRate = timeRate;
		this.client = client || new OrbitClient( { worker } );
		this.autopilot = new Autopilot( { solve: ( type, args ) => this._run( type, args ), timeRate } );
		this.target = null;
		this.node = null; // { tau, dv: [ pro, nor, rad ], afterburner, left, startTau }
		this.axis = 0;
		this.prediction = null;
		this.command = null;
		this.message = null; // { text, kind, until }
		this.log = loadLog();
		this.mission = null; // { name, tau0, dv0, done }
		this.active = false;
		this._t = 0;
		this._lastPredict = - Infinity;
		this._busy = false;
		this._predId = 0;
		this._dirty = true;
		this._epoch = flight.epoch;
		this._held = 0;
		this._lastDv = [ ...flight.dvVec ];
		this.view = { active: false };

	}

	// R: nodes and the autopilot go; the target stays, its mission starts again
	reset() {

		this.autopilot.clear();
		this.node = null;
		this._burnAsk = false;
		this.prediction = null;
		this.command = null;
		this._dirty = true;
		this._epoch = this.flight.epoch;
		this._lastDv = [ ...this.flight.dvVec ];
		if ( this.target ) this._startMission();

	}

	setTarget( desc ) {

		if ( desc && this.target && desc.index === this.target.index && desc.kind === this.target.kind && desc.login === this.target.login && desc.name === this.target.name ) return;
		if ( this.autopilot.active && this.autopilot.kind === 'transfer' ) this.autopilot.cancel( 'new target' );
		this.target = desc;
		this.targetOrbit = null;
		this._dirty = true;
		if ( desc ) this._startMission(); else this.mission = null;

	}

	_startMission() {

		const f = this.flight;
		this.mission = { name: this.target.name, tau0: f.s.tau, dv0: f.dvTotal, done: false, encounter: false };

	}

	say( text, kind = 'info', s = MESSAGE_S ) {

		this.message = { text, kind, until: this._t + s };

	}

	update( dt, ctx ) {

		const f = this.flight;
		this._t += dt;
		if ( this.message && this._t > this.message.until ) this.message = null;
		if ( f.epoch !== this._epoch ) this.reset(); // a new flight state ( reset, respawn, a jump ): plans on the old one are void
		this.active = !! ctx.active && f.state === 'flying';

		// the target follows the selection; another system's bodies are not this one's
		if ( this.target && ctx.world && ctx.world.login !== this.target.login ) this.setTarget( null );
		if ( ctx.world && ctx.selected >= 0 && ! ctx.world.isPrologue ) {

			const b = ctx.world.bodies[ ctx.selected ];
			if ( b && ( ! this.target || this.target.index !== ctx.selected || this.target.kind !== b.kind ) ) {

				const d = bodyDesc( ctx.world, ctx.selected, ctx.nameOf ? ctx.nameOf( ctx.selected ) : '' );
				if ( d ) this.setTarget( d );

			}

		}

		if ( ! this.active ) {

			if ( this.autopilot.cancel( ctx.reason || 'the orbit computer is off' ) ) this.say( this.autopilot.text, 'warn' );
			this.command = null;

		} else this._keys( dt, ctx );

		this._nodeTrack( ctx );
		this.command = this.autopilot.update( { flight: f, timeM: ctx.timeM, spin: ctx.spin, nose: ctx.nose, dt: dt * ( ctx.warp || 1 ) } );
		if ( this.autopilot.phase === 'done' && this.autopilot.kind === 'node' ) { this.node = null; this._dirty = true; this.autopilot.clear(); this.say( 'Node burn complete', 'info', 4 ); }
		if ( this.autopilot.phase === 'failed' ) { this.say( this.autopilot.text, 'warn' ); this.autopilot.clear(); }
		this._goal( ctx );
		if ( this.active ) this._predict( ctx ); else { this.prediction = null; this._dirty = true; this._burnAsk = false; } // off: nothing drawn, nothing planned
		if ( this._burnAsk && ( ! this.node || ( this.autopilot.active && this.autopilot.kind === 'node' ) ) ) this._burnAsk = false;
		if ( this._burnAsk && ! this._dirty && ! this._busy ) this.executeNode(); // B pressed while the node's plan was being redone
		this._view( ctx );

	}

	_keys( dt, ctx ) {

		const inp = ctx.input, ap = this.autopilot;
		if ( ap.active && CANCEL_KEYS.some( ( k ) => inp.down( k ) || inp.hit( k ) ) ) { ap.cancel( 'pilot input' ); this.say( 'Autopilot off: you have the controls', 'warn', 4 ); }

		if ( inp.hit( ORBIT_KEYS.transfer ) ) {

			this._transfer();

		}

		if ( inp.hit( ORBIT_KEYS.node ) ) this.placeNode( true );
		if ( inp.hit( ORBIT_KEYS.del ) && this.node ) { this.node = null; if ( ap.active && ap.kind === 'node' ) ap.cancel( 'node deleted' ); this._dirty = true; }
		if ( inp.hit( ORBIT_KEYS.axis ) ) this.axis = ( this.axis + 1 ) % 3;
		const up = ORBIT_KEYS.up.some( ( k ) => inp.down( k ) ), dn = ORBIT_KEYS.down.some( ( k ) => inp.down( k ) );
		const hitUp = ORBIT_KEYS.up.some( ( k ) => inp.hit( k ) ), hitDn = ORBIT_KEYS.down.some( ( k ) => inp.hit( k ) );
		if ( this.node && ( up || dn || hitUp || hitDn ) ) { // a tap shorter than a frame still counts

			const sgn = up || hitUp ? 1 : - 1;
			this._held += dt;
			const d = hitUp || hitDn ? sgn * STEP : this._held > 0.3 ? sgn * RATE * Math.min( 3, this._held ) * dt : 0;
			if ( d ) this.adjustNode( this.axis, d );

		} else {

			if ( ! this.node && ( hitUp || hitDn ) ) this.say( 'No maneuver node: N places one, then = / - set its delta-v', 'warn', 5 );
			this._held = 0;

		}

		if ( inp.hit( ORBIT_KEYS.burn ) ) {

			if ( ap.active && ap.kind === 'node' ) { ap.cancel( 'cancelled' ); this.say( 'Autopilot off', 'warn', 4 ); } else this.executeNode();

		}

	}

	// a NAV screen button or a click on the path ( Cockpit -> App._cockpitAction ), a cartography table button or a pick on its path
	// ( App._holoTableAct ): the same as the keys
	action( a ) {

		if ( ! this.active ) return;
		const ap = this.autopilot;
		switch ( a.op ) {

			case 'transfer': this._transfer(); break;
			case 'node': this.placeNode( true ); break;
			case 'del': if ( this.node ) { this.node = null; if ( ap.active && ap.kind === 'node' ) ap.cancel( 'node deleted' ); this._dirty = true; } break;
			case 'burn': if ( ap.active && ap.kind === 'node' ) { ap.cancel( 'cancelled' ); this.say( 'Autopilot off', 'warn', 4 ); } else this.executeNode(); break;
			case 'axis': this.axis = a.axis; break;
			case 'adj':
				if ( ! this.node && ! this.placeNode( true ) ) break;
				this.axis = a.axis;
				this.adjustNode( a.axis, a.sign * STEP * 5 );
				break;
			case 'nodeAt': {

				const pr = this.prediction;
				if ( ! pr ) break;
				if ( ap.active && ap.kind === 'transfer' ) { this.say( 'The autopilot is flying a transfer: T or XFER cancels it first', 'warn', 5 ); break; }
				const tau = pr.base.tau[ Math.max( 0, Math.min( pr.base.n - 1, a.index ) ) ];
				if ( tau < this.flight.s.tau + NODE_LEAD ) { this.say( 'Too close: place the node further along the path', 'warn', 4 ); break; }
				this.node = { tau, dv: this.node ? this.node.dv : [ 0, 0, 0 ], afterburner: true, left: null };
				this._nodeKind = null;
				this._dirty = true;
				break;

			}

		}

	}

	_transfer() {

		const ap = this.autopilot;
		if ( ap.active && ap.kind === 'transfer' ) { ap.cancel( 'cancelled' ); this.say( 'Autopilot off', 'warn', 4 ); } else if ( ! this.target ) this.say( 'Pick a target first: click a planet, or choose one on the WORLDS screen', 'warn' );
		else { ap.startTransfer( this.target ); this.node = null; this._dirty = true; }

	}

	// a node at the next periapsis or apoapsis of the live prediction ( again: the one after that ); on a near-circular orbit, a quarter
	// revolution ahead. tell: say why when it cannot ( a key or a button, not a test )
	placeNode( tell = false ) {

		const f = this.flight, pr = this.prediction;
		if ( ! pr ) { if ( tell ) this.say( 'The orbit is still being predicted: try again in a moment', 'warn', 4 ); return false; }
		if ( this.autopilot.active && this.autopilot.kind === 'transfer' ) { if ( tell ) this.say( 'The autopilot is flying a transfer: T or XFER cancels it first', 'warn', 5 ); return false; }
		const now = f.s.tau + NODE_LEAD;
		const aps = pr.base.apsides.filter( ( a ) => a.tau > now );
		let tau;
		if ( aps.length ) {

			const after = this.node ? aps.find( ( a ) => a.tau > this.node.tau + 1 ) : null;
			tau = ( after || aps[ 0 ] ).tau;
			this._nodeKind = ( after || aps[ 0 ] ).kind;

		} else {

			const T = Number.isFinite( pr.base.period ) ? pr.base.period : 2 * Math.PI * Math.pow( f.radiusM, 1.5 );
			tau = ( this.node ? this.node.tau : f.s.tau ) + T / 4;
			if ( tau < now ) tau = now;
			this._nodeKind = null;

		}

		this.node = { tau, dv: this.node ? this.node.dv : [ 0, 0, 0 ], afterburner: true, left: null };
		this._dirty = true;
		return true;

	}

	adjustNode( axis, d ) {

		if ( ! this.node ) return;
		this.node.dv[ axis ] = Math.round( ( this.node.dv[ axis ] + d ) * 1e5 ) / 1e5;
		this.node.left = null;
		this._dirty = true;

	}

	executeNode() {

		const pn = this.prediction && this.prediction.node;
		if ( ! this.node ) { this.say( 'No maneuver node to fly: N or NODE places one ( T flies a transfer without one )', 'warn', 6 ); return false; }
		if ( ! ( Math.hypot( ...this.node.dv ) > 1e-5 ) ) { this.say( 'The node has no burn yet: = / - ( or the NAV - / + buttons ) set its delta-v, then B', 'warn', 7 ); return false; }
		if ( ! pn || this._dirty || this._busy ) { this._burnAsk = true; this.say( 'Planning the burn', 'info', 2 ); return true; } // flown once the prediction is in ( update )
		this._burnAsk = false;
		this.autopilot.startNode( { startTau: pn.startTau, dir: pn.dir, dv: this.node.burning && this.node.left != null ? this.node.left : pn.dv } );
		return true;

	}

	// the pilot's own burn on a node: delta-v delivered along the node's direction counts down what is left; done or long past, it goes
	_nodeTrack() {

		const f = this.flight, n = this.node, pn = this.prediction && this.prediction.node;
		const d = f.dvVec, last = this._lastDv;
		const delta = [ d[ 0 ] - last[ 0 ], d[ 1 ] - last[ 1 ], d[ 2 ] - last[ 2 ] ];
		this._lastDv = [ ...d ];
		if ( ! n || ! pn || ( this.autopilot.active && this.autopilot.kind === 'node' ) ) return;
		if ( n.left == null || ! n.burning ) n.left = pn.dv; // follows the latest plan until the burn starts ( an edit's old plan is stale )
		if ( f.s.tau >= pn.startTau - 5 * this.timeRate ) {

			const got = dot( delta, pn.dir );
			if ( got > 0 ) { n.left -= got; n.burning = true; this._dirty = true; }

		}

		if ( n.burning && n.left <= 5e-4 ) { this.node = null; this._dirty = true; this.say( 'Node burn complete', 'info', 4 ); return; }
		if ( f.s.tau > n.tau + Math.max( 100, 2 * pn.dur ) && ! n.burning ) { this.node = null; this._dirty = true; this.say( 'The maneuver node passed', 'warn', 4 ); }

	}

	// the light goal: an encounter ( within the capture radius ), then a capture ( there, slow against the body's orbit ), logged once a
	// mission with its time and delta-v
	_goal( ctx ) {

		const f = this.flight, m = this.mission, t = this.target;
		this.rel = null;
		if ( ! t || ! m || f.state !== 'flying' ) return;
		const planet = targetPlanet( f.field, t );
		const rel = relativeTo( f.s, t, ctx.timeM, ctx.spin, planet );
		rel.speedAim = planet ? rel.speed : relativeSpeed( rel.ob, aimVelocityAt( t, ctx.timeM, ctx.spin ) );
		this.rel = rel;
		const capR = captureRadius( t );
		if ( m.done ) return;
		if ( ! m.encounter && rel.dist < capR ) { m.encounter = true; this.say( `Encounter: ${ t.name }, ${ rel.dist.toFixed( 1 ) } M`, 'info', 5 ); }
		if ( rel.dist < capR && Math.min( rel.speed, rel.speedAim ) < CAPTURE_SPEED ) {

			m.done = true;
			const secs = ( f.s.tau - m.tau0 ) / this.timeRate, dv = f.dvTotal - m.dv0;
			const entry = { name: t.name, login: t.login, seconds: Math.round( secs * 10 ) / 10, dv: Math.round( dv * 1e4 ) / 1e4, autopilot: this.autopilot.kind === 'transfer' && ( this.autopilot.active || this.autopilot.arrived ), at: Date.now() };
			this.log.unshift( entry );
			this.log.length = Math.min( this.log.length, 20 );
			saveLog( this.log );
			this.lastSuccess = entry;
			this.say( `Captured into ${ t.name }'s orbit: ${ fmtS( secs ) }, delta-v ${ fmtDv( dv ) }`, 'success', 12 );

		}

	}

	_run( type, args ) {

		return this.client.run( type, { ...args, model: this.flight.field?.model } );

	}

	_predict( ctx ) {

		const f = this.flight;
		if ( this._busy || f.state !== 'flying' ) return;
		const thrusting = ( this.command && this.command.throttle > 0 ) || len( [ f.dvVec[ 0 ] - ( this._predDv || [ 0, 0, 0 ] )[ 0 ], f.dvVec[ 1 ] - ( this._predDv || [ 0, 0, 0 ] )[ 1 ], f.dvVec[ 2 ] - ( this._predDv || [ 0, 0, 0 ] )[ 2 ] ] ) > 1e-6;
		const every = thrusting || this._dirty ? PREDICT_BURNING : PREDICT_EVERY;
		if ( this._t - this._lastPredict < every ) return;
		this._lastPredict = this._t;
		this._dirty = false;
		this._predDv = [ ...f.dvVec ];
		const nodes = [];
		const ap = this.autopilot;
		if ( ap.active && ap._burn && ap._burn.startTau != null ) nodes.push( { tau: ap._burn.startTau, startTau: ap._burn.startTau, world: ap._burn.dir.map( ( x ) => x * Math.max( 0, ap._burn.left ) ), afterburner: true, auto: true } );
		else if ( this.node ) {

			const n = this.node, k = n.burning && n.left != null && this.prediction && this.prediction.node ? Math.max( 0, n.left ) / Math.max( 1e-9, this.prediction.node.dv ) : 1;
			nodes.push( { tau: n.burning ? Math.max( f.s.tau, n.tau ) : n.tau, dv: n.dv.map( ( x ) => x * Math.min( 1, k ) ), afterburner: n.afterburner } );

		}

		const epoch = f.epoch, field = f.field, timeM0 = ctx.timeM;
		this._busy = true;
		this._run( 'predict', { state: snap( f.s ), nodes, target: this.target, timeM0, spin: ctx.spin } ).then( ( r ) => {

			this._busy = false;
			if ( epoch !== f.epoch || field !== f.field ) return;
			r.timeM0 = timeM0;
			r.id = ++ this._predId;
			r.auto = nodes.length && nodes[ 0 ].auto;
			this.prediction = r;
			if ( r.node && this.node && ! r.auto ) this.node.startTau = r.node.startTau;

		}, () => { this._busy = false; } );

	}

	// what the screens draw. Positions are world ( outgoing chart ) points; times are ship seconds from now
	_view( ctx ) {

		const f = this.flight, pr = this.prediction, ap = this.autopilot, t = this.target;
		const v = this.view;
		const now = f.s.tau;
		const secs = ( tau ) => ( tau - now ) / this.timeRate;
		v.active = this.active;
		v.ship = f.positionOut;
		v.rHorizon = f.rHorizon; v.rIsco = f.rIsco;
		v.axis = AXES[ this.axis ];
		v.path = pr ? pr.base.pts : null;
		v.pathId = pr ? pr.id : 0;
		v.plan = pr && pr.plan ? pr.plan.pts : null;
		v.planAuto = !! ( pr && pr.auto );
		const B = pr ? pr.base : null;
		v.orbit = B ? { rPeri: B.rPeri, rApo: B.rApo, ecc: B.ecc, periodS: B.period / this.timeRate, fate: B.fate, isco: B.isco, apsides: B.apsides.filter( ( a ) => a.tau > now ).slice( 0, 4 ).map( ( a ) => ( { kind: a.kind, pos: a.pos, r: a.r, inS: secs( a.tau ) } ) ) } : null;
		const P = pr && pr.plan;
		v.planOrbit = P ? { rPeri: P.rPeri, rApo: P.rApo, ecc: P.ecc, periodS: P.period / this.timeRate, fate: P.fate, isco: P.isco, apsides: P.apsides.slice( 0, 4 ).map( ( a ) => ( { kind: a.kind, pos: a.pos, r: a.r, inS: secs( a.tau ) } ) ) } : null;
		if ( t ) {

			if ( ! this.targetOrbit || this._t - ( this._orbitT || 0 ) > 2 ) { this.targetOrbit = bodyOrbit( t, ctx.timeM, ctx.spin ); this._orbitT = this._t; }
			v.target = { name: t.name, pos: bodyPositionAt( t, ctx.timeM, ctx.spin ), orbit: this.targetOrbit, captureRadius: captureRadius( t ), dist: this.rel ? this.rel.dist : NaN, relSpeed: this.rel ? Math.min( this.rel.speed, this.rel.speedAim ) : NaN };
			const c = ( P && P.closest ) || ( B && B.closest );
			v.closest = c ? { shipPos: c.shipPos, targetPos: c.targetPos, dist: c.dist, inS: secs( c.tau ), encounter: c.encounter, planned: !! ( P && P.closest ) } : null;

		} else { v.target = null; v.closest = null; }

		const n = this.node, pn = pr && pr.node;
		if ( n && pn && ! v.planAuto ) {

			const align = Math.acos( Math.max( - 1, Math.min( 1, dot( ctx.nose || [ 0, 0, - 1 ], pn.dir ) ) ) ) * 180 / Math.PI;
			v.node = { pos: pn.pos, dir: pn.dir, dv: [ ...n.dv ], total: pn.dv, left: n.left ?? pn.dv, inS: secs( pn.startTau ), burnS: pn.dur / this.timeRate, alignDeg: align, kind: this._nodeKind, auto: ap.active && ap.kind === 'node' };

		} else if ( pn && v.planAuto ) v.node = { pos: pn.pos, dir: pn.dir, dv: null, total: pn.dv, left: ap._burn ? ap._burn.left : 0, inS: secs( pn.startTau ), burnS: pn.dur / this.timeRate, alignDeg: Math.acos( Math.max( - 1, Math.min( 1, dot( ctx.nose || [ 0, 0, - 1 ], pn.dir ) ) ) ) * 180 / Math.PI, kind: null, auto: true };
		else v.node = null;

		v.autopilot = ap.active ? { phase: ap.phase, kind: ap.kind, text: ap.text } : null;
		v.message = this.message;
		v.log = this.log;
		v.status = this.statusLine();

	}

	// one line for the FLIGHT screen: the autopilot, else the burn guide, else the encounter, else the orbit's fate
	statusLine() {

		const v = this.view, ap = this.autopilot;
		if ( this.message && this.message.kind === 'success' ) return this.message.text;
		if ( ap.active ) return ap.text;
		if ( this.message ) return this.message.text;
		const n = v.node;
		if ( n ) {

			if ( n.dv && ! ( Math.hypot( ...n.dv ) > 1e-5 ) ) return `Node in ${ fmtS( n.inS ) }: = / - set its delta-v ( V: axis )`;
			if ( n.inS > 0 ) return `Node ${ fmtS( n.inS ) }: ${ fmtDv( n.left ) }, align ${ n.alignDeg.toFixed( 0 ) }°, B autopilot`;
			return `Burn now: ${ fmtDv( n.left ) } left, align ${ n.alignDeg.toFixed( 0 ) }°`;

		}

		const o = v.orbit;
		if ( o && o.fate === 'impact' ) return 'Warning: this orbit hits a planet';
		if ( v.closest && v.closest.encounter ) return `Encounter with ${ v.target.name } in ${ fmtS( v.closest.inS ) }`;
		if ( o && o.fate === 'plunge' ) return this.flight.rSurface > 0 ? 'Warning: this orbit hits the star' : 'Warning: this orbit falls through the horizon';
		if ( o && o.fate === 'escape' ) return 'Escape trajectory: unbound';
		if ( o && o.isco ) return 'Warning: the orbit dips inside the ISCO';
		if ( v.target ) return `Target ${ v.target.name } ${ v.target.dist.toFixed( 0 ) } M: T auto transfer, N node`;
		return v.active ? 'N plans a maneuver node; click a planet to target it' : '';

	}

}

function loadLog() {

	try { const v = JSON.parse( localStorage.getItem( LOG_KEY ) || '[]' ); return Array.isArray( v ) ? v.slice( 0, 20 ) : []; } catch { return []; }

}

function saveLog( log ) {

	try { localStorage.setItem( LOG_KEY, JSON.stringify( log ) ); } catch { /* private window: the log lives for this visit */ }

}
