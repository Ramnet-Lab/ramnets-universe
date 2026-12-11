// Orbital navigation tests, run in headless Chrome by test/run.mjs (node test/run.mjs nav). CPU only: the prediction ( our coasting
// stepper and our thrust kick ), the sphere of influence, the maneuver node and its burn, the warp stops, the holds, the idle identity
// against the recorded flight, the worker's main-thread cost.
import * as K from '../src/physics/kerrCPU.js';
import { ShipFlight, kickState, TIME_RATE } from '../src/flight/ShipFlight.js';
import { pointToOut } from '../src/flight/charts.js';
import { predict, STRIDE } from '../src/nav/predict.js';
import { Predictor } from '../src/nav/Predictor.js';
import { OrbitGame } from '../src/flight/orbit/OrbitGame.js';
import { soiRadius, frameRadius, bodyMass, orbitOmega, buildNavModel, SOI_FLOOR_RADII, MASS_LO, MASS_HI } from '../src/nav/bodies.js';
import { PlanetField } from '../src/nav/field.js';
import { shipMotion, makeMotion } from '../src/nav/frame.js';
import { warpAllowed } from '../src/nav/warp.js';
import { Hold, HOLDS } from '../src/nav/hold.js';
import { Nav } from '../src/nav/Nav.js';
import { NavOverlay } from '../src/nav/NavOverlay.js';
import { Quaternion } from '../src/engine/math/index.js';
import { runScenario } from './nav_scenario.js';

const checks = []; window.__checks = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const fmt = ( v, d = 5 ) => Number( v ).toPrecision( d );

const A = K.cpuParams.spin, op = K.cpuParams;
const EMPTY = { spin: A, bodies: [] };
const rOf = ( pts, o ) => K.radius( K.toKS( [ pts[ o ], pts[ o + 1 ], pts[ o + 2 ] ] ), op ); // Boyer-Lindquist radius of a slot 0 path point

const circular = ( r, extra = {} ) => ( { id: 1, state: K.circularOrbitState( r, A, 0, 'in' ), timeOffset: 0, model: EMPTY, spin: A, node: null, ...extra } );
const simAt = ( r ) => { const f = new ShipFlight(); const s = f.s, q = K.circularOrbitState( r, A, 0, 'in' ); s.P = q.P.slice(); s.p = q.p.slice(); s.pt = q.pt; s.t = 0; s.tau = 0; return f; };

try {

	// ------------------------------------------------------------------ 1. navigation idle: the flight is the recorded one
	{

		const golden = await ( await fetch( './fixtures/nav_golden.json' ) ).json();
		const now = JSON.parse( JSON.stringify( runScenario( ShipFlight ) ) );
		let worst = 0, names = true;
		for ( let i = 0; i < golden.length; i ++ ) for ( let j = 0; j < golden[ i ].length; j ++ ) {

			const g = golden[ i ][ j ], v = now[ i ] && now[ i ][ j ];
			if ( typeof g === 'string' ) names = names && g === v;
			else worst = Math.max( worst, Math.abs( g - v ) / Math.max( 1, Math.abs( g ) ) );

		}

		check( 'navigation idle matches nav_golden.json ( 1e-7 here, bit for bit in node )', now.length === golden.length && names && worst < 1e-7, `${ now.length } samples, worst relative difference ${ worst.toExponential( 2 ) }, state names equal ${ names }` );

	}

	// ------------------------------------------------------------------ 2. a circular orbit stays circular
	{

		const r0 = 12, res = predict( circular( r0 ) );
		let worst = 0;
		for ( let i = 0; i < res.count; i ++ ) worst = Math.max( worst, Math.abs( rOf( res.points, i * STRIDE ) / r0 - 1 ) );
		check( 'circular orbit holds within 1 % over 3 revolutions', res.end === 'revs' && worst < 0.01, `end ${ res.end }, ${ res.count } points, worst |r/r0 - 1| ${ fmt( worst, 3 ) }` );

	}

	// ------------------------------------------------------------------ 3. the predicted apsides are the flight's own extrema
	{

		const f = new ShipFlight();
		f.setPose( { world: [ 25, 0, 0 ], beta: 0.2, dir: [ 0, 0, 1 ] } );
		const q = { P: f.s.P.slice(), p: f.s.p.slice(), pt: f.s.pt, t: f.s.t, tau: 0 };
		const res = predict( { id: 1, state: q, timeOffset: 0, model: EMPTY, spin: A, node: null, revs: 2 } );
		const peri = res.events.find( ( e ) => e.kind === 'periapsis' ), apo = res.events.find( ( e ) => e.kind === 'apoapsis' );
		const ref = new ShipFlight(); ref.s = { P: q.P.slice(), p: q.p.slice(), pt: q.pt, t: q.t, tau: 0 };
		const rs = [];
		for ( let i = 0; i < 15000; i ++ ) { ref.advanceProper( 0.05 ); rs.push( K.radius( ref.s.P, K.shipParams ) ); }
		let iMin = - 1, iMax = - 1;
		for ( let i = 1; i < rs.length - 1 && iMax < 0; i ++ ) {

			if ( iMin < 0 && rs[ i ] < rs[ i - 1 ] && rs[ i ] <= rs[ i + 1 ] ) iMin = i;
			else if ( iMin >= 0 && rs[ i ] > rs[ i - 1 ] && rs[ i ] >= rs[ i + 1 ] ) iMax = i;

		}

		check( 'periapsis matches the flight\'s integrated minimum', peri && iMin > 0 && Math.abs( peri.dist / rs[ iMin ] - 1 ) < 0.005, peri ? `predicted ${ fmt( peri.dist ) } M, flown ${ iMin > 0 ? fmt( rs[ iMin ] ) : 'none' } M` : 'no periapsis event' );
		check( 'apoapsis matches the flight\'s integrated maximum', apo && iMax > 0 && Math.abs( apo.dist / rs[ iMax ] - 1 ) < 0.005, apo ? `predicted ${ fmt( apo.dist ) } M, flown ${ iMax > 0 ? fmt( rs[ iMax ] ) : 'none' } M` : 'no apoapsis event' );

	}

	// ------------------------------------------------------------------ 4. sphere of influence
	{

		let worst = 0;
		for ( const [ a, m ] of [ [ 20, MASS_LO ], [ 35, 1e-4 ], [ 60, MASS_HI ], [ 12, 5e-5 ] ] ) worst = Math.max( worst, Math.abs( soiRadius( a, m ) / ( a * Math.pow( m, 0.4 ) ) - 1 ) );
		check( 'SOI radius is a ( m / M )^( 2 / 5 )', worst < 1e-12, `worst relative error ${ worst.toExponential( 1 ) }` );
		const soi = soiRadius( 40, 1e-4 ), small = frameRadius( soi, 1.5 );
		check( 'the working frame is at least 5 planet radii, the mass ladder is in range', small === Math.max( soi, SOI_FLOOR_RADII * 1.5 ) && bodyMass( 0 ) === MASS_LO && Math.abs( bodyMass( 1000 ) / MASS_HI - 1 ) < 1e-9, `soi ${ fmt( soi ) } M, frame for radius 1.5 ${ fmt( small ) } M` );

		const r = 40, mass = 1e-4, rad = 0.6, s = soiRadius( r, mass ), fr = frameRadius( s, rad );
		const body = { index: 0, name: 'P', r, phase: 0, tilt: 0, omega: orbitOmega( r, A ), mass, radius: rad, soi: s, frame: fr };
		const q = K.circularOrbitState( r + 0.7 * fr, A, 0, 'in' );
		const res = predict( { id: 1, state: q, timeOffset: 0, model: { spin: A, bodies: [ body ] }, spin: A, node: null, revs: 1 } );
		const evs = res.events.filter( ( e ) => e.kind === 'soi-in' || e.kind === 'soi-out' );
		check( 'the prediction crosses the sphere at the frame radius', evs.length > 0 && evs.every( ( e ) => Math.abs( e.dist / fr - 1 ) < 0.01 ), `${ evs.length } crossings at ${ evs.map( ( e ) => fmt( e.dist, 4 ) ).join( ', ' ) } M, frame ${ fmt( fr, 4 ) } M` );

		// the opening's bodies and the fixed ones carry no frame
		const w = { bodies: [ { kind: 'planet', index: 0, repo: { name: 'a', stars: 1 }, params: { orbitRadius: 30, orbitPhase: 0, orbitTilt: 0 }, radius: 0.5 },
			{ kind: 'prologue', index: 1, params: { orbitRadius: 20 }, radius: 1 }, { kind: 'planet', index: 2, prologue: true, params: { orbitRadius: 25 }, radius: 1 }, { kind: 'wormhole', index: 3, params: {}, radius: 1 } ] };
		const m = buildNavModel( w, A );
		check( 'the nav model takes the orbiting planets only', m.bodies.length === 1 && m.bodies[ 0 ].index === 0, `${ m.bodies.length } bodies` );

	}

	// ------------------------------------------------------------------ 5. a prograde node raises the opposite apsis, as our own kick does
	// ( at 40 M: the circular speed is under the main engine's 0.2 c cap, which the flight and so the prediction keep to )
	{

		const r0 = 40, dv = 0.015;
		const res = predict( circular( r0, { node: { tau: 30, dv: [ dv, 0, 0 ] }, revs: 2 } ) );
		const post = res.events.filter( ( e ) => e.branch === 1 );
		const apo = post.find( ( e ) => e.kind === 'apoapsis' ), pre = res.events.filter( ( e ) => e.branch === 0 && ( e.kind === 'apoapsis' || e.kind === 'periapsis' ) );
		const ref = simAt( r0 );
		ref.advanceProper( 30 );
		const at30 = { P: ref.s.P.slice(), p: ref.s.p.slice(), pt: ref.s.pt, t: ref.s.t, tau: ref.s.tau };
		const o0 = pointToOut( ref.s.t, ref.s.P, K.shipParams ).P;
		ref.advanceProper( 0.05 );
		const o1 = pointToOut( ref.s.t, ref.s.P, K.shipParams ).P, w = K.fromKS( o1.map( ( c, i ) => c - o0[ i ] ) ), wl = Math.hypot( ...w );
		ref.s = at30;
		kickState( ref.s, dv, w.map( ( c ) => c / wl ), Infinity );
		let prev = K.radius( ref.s.P, K.shipParams ), refApo = NaN;
		for ( let i = 0; i < 80000; i ++ ) { ref.advanceProper( 0.1 ); const r = K.radius( ref.s.P, K.shipParams ); if ( r < prev && prev > 1.05 * r0 ) { refApo = prev; break; } prev = r; }
		check( 'a prograde node raises the apoapsis as the flight\'s own kick does', !! res.node && !! apo && pre.length === 0 && apo.dist > 1.1 * r0 && Math.abs( apo.dist / refApo - 1 ) < 0.015,
			`apoapsis ${ apo ? fmt( apo.dist ) : 'none' } M ( kicked and flown: ${ fmt( refApo ) } ), nothing before the burn ${ pre.length === 0 }` );

	}

	// ------------------------------------------------------------------ 6. a burn under way stays in the prediction
	{

		const f = simAt( 15 );
		f.advanceProper( 50 );
		const node = { tau: 30, dv: [ 0.01, 0, 0 ], total0: 0.02 };
		const fake = { flight: f, node, model: EMPTY, _rev: 0 };
		const req = Nav.prototype._request.call( fake );
		const res = predict( { id: 1, ...req, revs: 1 } );
		const idle = Nav.prototype._request.call( { ...fake, node: { tau: 30, dv: [ 0.01, 0, 0 ] } } ); // never begun, its window long over
		check( 'a burn under way past its node time stays in the prediction', req.node && req.node.tau > f.s.tau && !! res.node && idle.node.tau === 30, `node ${ req.node && fmt( req.node.tau - f.s.tau, 2 ) } M ahead, in the result ${ !! res.node }` );

	}

	// ------------------------------------------------------------------ 7. a node burn inside 25 M delivers its delta-v ( past the cruise cap: ShipFlight.maneuver )
	{

		const f = simAt( 15 ), dv = 0.01, DT = 1 / 60; // circular speed at 15 M is about 0.26 c, over the main engine's 0.2 c cap
		const node = { tau: 20, dv: [ dv, 0, 0 ], rev: 0 };
		const fake = { enabled: true, node, hold: { mode: 'maneuver', error: 0 }, flight: f, result: { node: { rev: 0 } }, _pending: null, deleteNode() { this.node = null; } };
		for ( const k of [ '_nodeInfo', '_burnTick', '_settle' ] ) fake[ k ] = Nav.prototype[ k ];
		const speed0 = f.speedC;
		let prev = f.positionOut.slice(), fwd = null, frames = 0, burning = 0;
		f.update( DT, {} );
		while ( fake.node && frames < 3000 ) {

			const p = f.positionOut, d = p.map( ( x, i ) => x - prev[ i ] ), l = Math.hypot( ...d );
			fwd = d.map( ( x ) => x / l ); // prograde: last frame's motion
			prev = p.slice();
			fake._settle();
			if ( ! fake.node ) break;
			const th = Nav.prototype.throttle.call( fake, DT );
			if ( th > 0 ) burning ++;
			f.update( DT, th ? { forward: fwd, throttle: th } : {} );
			frames ++;

		}

		check( 'a prograde node burn inside 25 M delivers its delta-v past the cruise cap, then ends', ! fake.node && Math.abs( f.dvTotal / dv - 1 ) < 0.02 && f.speedC > speed0 + 0.5 * dv && f.maneuver === false,
			`delivered ${ fmt( f.dvTotal ) } of ${ dv } c over ${ burning } frames, speed ${ fmt( speed0, 4 ) } to ${ fmt( f.speedC, 4 ) } c, node ${ fake.node ? 'left' : 'done' }` );

		// an edit not yet predicted holds the engine
		const g = { ...fake, node: { tau: 0, dv: [ 0.01, 0, 0 ], rev: 3 }, result: { node: { rev: 2 } }, flight: Object.assign( simAt( 15 ), {} ) };
		g.node.tau = g.flight.s.tau + 0.1;
		const held = Nav.prototype.throttle.call( g, DT );
		check( 'a node edited since its prediction does not burn', held === 0, `throttle ${ held }` );

	}

	// ------------------------------------------------------------------ 7e. the model follows the navigation bodies, not the world's count
	{

		const planet = ( index, r ) => ( { index, kind: 'planet', radius: 0.5, repo: { name: 'P' + index, stars: 10 }, params: { orbitRadius: r, orbitPhase: index, orbitTilt: 0 } } );
		const world = ( bodies, login = 'a' ) => ( { login, _moonStart: bodies.length, bodies } );
		const four = [ planet( 0, 30 ), planet( 1, 45 ), planet( 2, 60 ), planet( 3, 80 ) ];
		const fake = { app: { world: world( four ) }, motion: makeMotion(), predictor: { clear() {} }, map: { focus: 0 }, node: null, _key: '', _sig: '' };
		Nav.prototype._syncModel.call( fake );
		fake.node = { tau: 5, dv: [ 0.01, 0, 0 ] };
		// a focus adds moons: the world's count changes ( and the cheap key ), the planets do not
		fake.app.world = { ...world( four ), _moonStart: 4, bodies: [ ...four, { index: 4, kind: 'moon', radius: 0.1, params: {} } ] };
		Nav.prototype._syncModel.call( fake );
		const kept = !! fake.node;
		// Explore leaves motion.frame on the old model; a jump to a system with one planet rebuilds it
		fake.motion.frame = 3;
		fake.app.world = world( [ planet( 0, 30 ) ], 'b' );
		Nav.prototype._syncModel.call( fake );
		let threw = null;
		try {

			const ov = { nav: { model: fake.model, map: { active: true, focusBody: () => - 1 }, motion: fake.motion }, emph: new Set(), offsets: new Float32Array( 64 ), _q: [ 0, 0, 0 ], project: ( x, y, z, q ) => { q[ 0 ] = x; q[ 1 ] = y; return true; } };
			NavOverlay.prototype._emphasis.call( ov, null );
			ov.emph.add( 3 ); // a stale index all the same
			NavOverlay.prototype._soiRings.call( ov, { screen() {} }, { matrixWorld: { elements: [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] } } );

		} catch ( e ) { threw = e.message; }
		check( 'a moon added by a focus keeps the node; a rebuilt model resets the frame and a stale index draws nothing', kept && ! fake.node && fake.motion.frame === - 1 && fake.model.bodies.length === 1 && ! threw,
			`node kept ${ kept }, frame ${ fake.motion.frame }, bodies ${ fake.model.bodies.length }, ${ threw || 'no throw' }` );

	}

	// ------------------------------------------------------------------ 7f. a replacement node never matches the old node's prediction
	{

		const f = simAt( 30 );
		const fake = { flight: f, model: EMPTY, _rev: 0, node: { tau: 50, dv: [ 0.01, 0, 0 ] } };
		const a = Nav.prototype._request.call( fake );
		fake.result = { node: { rev: a.node.rev } }; // the old node's prediction, still cached
		const oldOk = !! Nav.prototype._nodeInfo.call( fake );
		fake.node = { tau: 50, dv: [ - 0.01, 0, 0 ] }; // deleted and placed again
		const b = Nav.prototype._request.call( fake );
		check( 'a new node gets a revision the old prediction cannot match', oldOk && b.node.rev > a.node.rev && ! Nav.prototype._nodeInfo.call( fake ), `old rev ${ a.node.rev }, new rev ${ b.node.rev }` );

	}

	// ------------------------------------------------------------------ 7g. a fast step through a small planet is an impact
	{

		const r = 40, rad = 0.5, mass = 1e-4, soi = soiRadius( r, mass );
		const field = new PlanetField( { spin: A, bodies: [ { index: 0, name: 'P', r, phase: 0, tilt: 0, omega: 0, mass, radius: rad, soi, frame: frameRadius( soi, rad ) } ] } );
		const c = field.position( 0, 0, [ 0, 0, 0 ] );
		field.pull( 0, [ c[ 0 ] - 1, c[ 1 ], c[ 2 ] ] );
		const p0 = field.pos.slice(), hit0 = field.hit;
		field.pull( 0.01, [ c[ 0 ] + 1, c[ 1 ], c[ 2 ] ] ); // 2 M in 0.01 M of time: past light, the planet's 1 M width in between
		const across = field.sweep( p0, 0 ), beside = ( () => { field.pull( 0.01, [ c[ 0 ] + 1, c[ 1 ] + 2, c[ 2 ] ] ); return field.sweep( [ c[ 0 ] - 1, c[ 1 ] + 2, c[ 2 ] ], 0 ); } )();
		check( 'a step across a small planet between samples is caught, one beside it is not', hit0 < 0 && across === 0 && beside === - 1, `samples inside ${ hit0 }, across ${ across }, beside ${ beside }` );

	}

	// ------------------------------------------------------------------ 7b. a wide bound orbit is no escape
	{

		const res = predict( circular( 400, { revs: 1 } ) );
		check( 'a circular orbit at 400 M predicts a revolution, not an escape', res.end !== 'escape' && res.count > 50, `end ${ res.end }, ${ res.count } points` );

	}

	// ------------------------------------------------------------------ 7c. a far, light planet's frame reaches past the pull's 25 M cutoff
	{

		const r = 4000, mass = MASS_LO, rad = 0.5, soi = soiRadius( r, mass ), fr = frameRadius( soi, rad );
		const field = new PlanetField( { spin: A, bodies: [ { index: 0, name: 'P', r, phase: 0, tilt: 0, omega: orbitOmega( r, A ), mass, radius: rad, soi, frame: fr } ] } );
		const f = simAt( r + 30 ), m = shipMotion( f.s, field, 0, makeMotion() );
		check( 'a ship 30 M from a light planet at 4000 M is inside its frame', fr > 30 && m.frame === 0, `frame ${ fmt( fr, 3 ) } M, motion frame ${ m.frame }` );

	}

	// ------------------------------------------------------------------ 7d. a click between two far samples places a node on the segment
	{

		const pts = new Float32Array( 2 * STRIDE );
		pts.set( [ 0, 0, 0, 0, 0, 10, 0 ], 0 );
		pts.set( [ 100, 0, 0, 0, 0, 20, 0 ], STRIDE );
		const ov = { _world: ( slot, p, w ) => { w[ 0 ] = p[ 0 ]; w[ 1 ] = p[ 1 ]; w[ 2 ] = p[ 2 ]; }, project: ( x, y, z, q ) => { q[ 0 ] = x; q[ 1 ] = y; return true; } };
		const fake = { result: { points: pts, count: 2, nodeAt: - 1 }, flight: { state: 'flying', s: { tau: 0 } }, overlay: ov, node: null, predictor: { refresh() {} } };
		Nav.prototype._placeNode.call( fake, 50, 3 );
		check( 'a click on a long drawn segment places the node at the interpolated time', fake.node && Math.abs( fake.node.tau - 15 ) < 1e-6, `node tau ${ fake.node ? fmt( fake.node.tau ) : 'none' }` );

	}

	// ------------------------------------------------------------------ 8. warp stops
	{

		const rH = 1.3, base = { warp: 100, r: 40, rHorizon: rH, events: [], tau: 0, burn: null, timeRate: TIME_RATE };
		const near = warpAllowed( { ...base, r: 2 * rH } ), clear = warpAllowed( base );
		const soi = warpAllowed( { ...base, events: [ { kind: 'soi-in', tau: 50 } ] } ), farSoi = warpAllowed( { ...base, events: [ { kind: 'soi-in', tau: 1e5 } ] } );
		const burn = warpAllowed( { ...base, burn: { start: 30, end: 60 } } ), burned = warpAllowed( { ...base, tau: 100, burn: { start: 30, end: 60 } } );
		check( 'warp stops near the hole, before a sphere and around a burn, and nowhere else', near === 1 && clear === 100 && soi === 1 && farSoi === 100 && burn === 1 && burned === 100, `near ${ near }, clear ${ clear }, soi ahead ${ soi }, soi far ${ farSoi }, burn ahead ${ burn }, burn over ${ burned }` );

	}

	// ------------------------------------------------------------------ 9. holds
	{

		const h = new Hold();
		h.set( 'prograde' );
		const on = h.mode;
		h.set( 'prograde' );
		const off = h.mode;
		h.set( 'maneuver' );
		h.error = 0.01;
		h.setWant( null );
		const none = h.aim( false, new Quaternion() );
		h.set( 'prograde' );
		h.setWant( [ 1, 0, 0 ] );
		const aim = h.aim( false, new Quaternion() );
		const keys = HOLDS.map( ( x ) => ( x.shift ? 'Shift+' : '' ) + x.key );
		check( 'a hold toggles, aims at its direction, and leaves no stale angle with nothing to aim at', on === 'prograde' && off === 'off' && none === null && h.error > 1.5 && Math.abs( Math.PI / 2 - h.error ) < 1e-9 && aim && Math.abs( aim[ 0 ] - 1 ) < 1e-9 && new Set( keys ).size === keys.length,
			`toggle ${ on } / ${ off }, aim ${ aim && aim.map( ( v ) => fmt( v, 3 ) ) }, error ${ fmt( h.error, 4 ) }, keys ${ keys.join( ' ' ) }` );

	}

	// ------------------------------------------------------------------ 9b. ShipControl's assist hook: rates that turn the nose onto the hold
	{

		const rates = ( dir, steering = false ) => {

			const hold = new Hold();
			hold.set( 'prograde' );
			hold.setWant( dir );
			const fake = { app: { engine: { frame: 1 }, mode: 'chase', ship: { quaternion: new Quaternion() }, orbit: null }, flight: { state: 'flying' }, enabled: true, hold };
			const tgt = { x: 0, y: 0, z: 0 };
			Nav.prototype.assist.call( fake, 1 / 60, steering, tgt );
			return tgt;

		};
		const up = rates( [ 0, 1, 0 ] ), left = rates( [ - 1, 0, 0 ] ), near = rates( [ 0, 0.001, - 1 ] ), pilot = rates( [ 0, 1, 0 ], true );
		check( 'the hold hook pitches up to a mark above, yaws left to one on the left, eases near it and yields to the pilot', up.x > 0.1 && Math.abs( up.y ) < 1e-9 && left.y > 0.1 && Math.abs( left.x ) < 1e-9 && near.x > 0 && near.x < 0.01 && pilot.x === 0 && pilot.y === 0,
			`up ${ fmt( up.x, 3 ) } / ${ fmt( up.y, 3 ) }, left ${ fmt( left.x, 3 ) } / ${ fmt( left.y, 3 ) }, near ${ fmt( near.x, 3 ) } rad/s, steering ${ pilot.x } / ${ pilot.y }` );

	}

	// ------------------------------------------------------------------ 10. the frame: outside every sphere the motion is about the hole
	{

		const r = 40, mass = 1e-4, rad = 0.6, soi = soiRadius( r, mass ), fr = frameRadius( soi, rad );
		const field = new PlanetField( { spin: A, bodies: [ { index: 0, name: 'P', r, phase: 0, tilt: 0, omega: orbitOmega( r, A ), mass, radius: rad, soi, frame: fr } ] } );
		const f = simAt( r + 1.6 * fr ), m = shipMotion( f.s, field, 0, makeMotion() );
		const pos = K.fromKS( pointToOut( f.s.t, f.s.P, K.shipParams ).P );
		const dRel = Math.hypot( m.rel[ 0 ] - pos[ 0 ], m.rel[ 1 ] - pos[ 1 ], m.rel[ 2 ] - pos[ 2 ] );
		const g = simAt( r ), mg = shipMotion( g.s, field, 0, makeMotion() );
		check( 'the motion is about the hole outside every sphere and about the planet inside', m.frame === - 1 && dRel < 1e-9 && mg.frame === 0 && Math.hypot( ...mg.rel ) < fr, `outside: frame ${ m.frame }, |rel - position| ${ dRel.toExponential( 1 ) }; on the planet's orbit: frame ${ mg.frame }, ${ fmt( Math.hypot( ...mg.rel ), 3 ) } M from it` );

	}

	// Both real module workers must see the moving body at the clock time of the live ship.
	{

		const r = 800, timeM0 = 317;
		const model = { spin: A, bodies: [ { index: 0, name: 'Iris', r, phase: 0.2, tilt: 0.1, omega: orbitOmega( r, A ), mass: 2e-4, radius: 0.4, frame: 3 } ] };
		const field = new PlanetField( model ), f = new ShipFlight( { field } );
		const p = field.position( 0, timeM0, [] ), v = field.velocity( 0, timeM0, [] );
		f.setPose( { world: [ p[ 0 ], p[ 1 ] + 1, p[ 2 ] ], dir: v, beta: Math.hypot( ...v ) } );
		f.syncWorldTime( timeM0 );
		const orbit = new OrbitGame( { flight: f } ), nav = new Predictor();
		const navResult = new Promise( ( done ) => { nav.onResult = done; } );
		nav.tick( performance.now(), () => ( { state: f.s, model, spin: A, timeOffset: f.timeOffset } ) );
		const [ n, o ] = await Promise.all( [ navResult, orbit._run( 'predict', { state: f.s, timeM0, spin: A } ) ] );
		const workers = !! nav.worker && !! orbit.client.worker;
		nav.dispose(); orbit.client.dispose();
		for ( let i = 0; i < 1300 && f.state === 'flying'; i ++ ) f.update( 0.01 );
		const impact = n.events.find( ( e ) => e.kind === 'impact' ), tau = f.s.tau;
		check( 'both workers and the live ship reach the moving surface at the same time', workers && f.lostBody === 'Iris' && impact?.name === f.lostBody && o.base.fate === 'impact' && Math.abs( impact.tau - tau ) < 0.1 && Math.abs( o.base.tau.at( - 1 ) - tau ) < 0.1,
			`impact proper time in M: live ${ fmt( tau ) }, nav ${ fmt( impact?.tau ) }, orbit ${ fmt( o.base.tau.at( - 1 ) ) }` );

	}

	// ------------------------------------------------------------------ 11. the worker costs the main thread under 0.3 ms a frame
	{

		const body = ( i ) => { const r = 20 + 9 * i; return { index: i, name: 'P' + i, r, phase: i, tilt: 0.05 * i, omega: orbitOmega( r, A ), mass: 5e-5, radius: 0.5, soi: soiRadius( r, 5e-5 ), frame: frameRadius( soiRadius( r, 5e-5 ), 0.5 ) }; };
		const model = { spin: A, bodies: [ 0, 1, 2, 3, 4, 5 ].map( body ) };
		const f = simAt( 22 );
		let busy = 0, frames = 0, worst = 0, results = 0;
		const p = new Predictor( { onResult: () => { results ++; } } );
		const build = () => ( { state: { P: f.s.P.slice(), p: f.s.p.slice(), pt: f.s.pt, t: f.s.t, tau: f.s.tau }, timeOffset: 0, model, spin: A, node: { tau: 60, dv: [ 0.01, 0, 0 ] } } );
		const t0 = performance.now();
		await new Promise( ( done ) => {

			const frame = () => {

				const t = performance.now();
				p.tick( t, build );
				const dt = performance.now() - t;
				busy += dt; worst = Math.max( worst, dt ); frames ++;
				if ( t - t0 > 4000 ) done(); else requestAnimationFrame( frame );

			};

			requestAnimationFrame( frame );

		} );

		p.dispose();
		const per = busy / frames;
		check( 'prediction costs the main thread under 0.3 ms a frame', !! p.worker && results >= 8 && per < 0.3, `${ p.worker ? 'worker' : 'main thread fallback' }, ${ frames } frames, mean ${ fmt( per, 3 ) } ms, worst ${ fmt( worst, 3 ) } ms; ${ results } predictions` );

	}

	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
