// The orbit game ( src/flight/orbit ), run by test/run.mjs ( node test/run.mjs orbit ).
//   predict    the predicted path is the flight's own: after 200 M of flying, the flight and the prediction agree to 1e-4 M; the
//              orbit's readouts ( periapsis, apoapsis, eccentricity ) are right for the circular home orbit; a plunge and an escape are
//              called as such
//   node       the node's frame is orthonormal ( prograde along the velocity ); a finite burn delivers the delta-v asked; the planned
//              path after a prograde node matches what the flight does when the pilot flies that burn by hand
//   transfer   from the home orbit the autopilot, flown closed loop on the flight model, reaches an encounter ( inside the capture
//              radius, matched to under 0.01 c ) with planets inside, outside and above the home orbit, within the 0.5 c cap
//   cancel     the autopilot lets go on a flight key and on cancel(), and its command is gone
//   app        in the real app: nothing during the opening ( no prediction, T does nothing ); after it the NAV plot carries the
//              predicted path, a selected planet becomes the target, T starts the transfer and W cancels it, R clears it, the NAV
//              buttons work, and the game's main-thread cost stays under 1 ms per frame
import * as K from '../src/physics/kerrCPU.js';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { trajectory, predict, relativeTo } from '../src/flight/orbit/predict.js';
import { clone, coastTo, worldPos, frame, burn, dot, len, nodeVector, relativeSpeed } from '../src/flight/orbit/sim.js';
import { solveTransfer, correction } from '../src/flight/orbit/transfer.js';
import { Autopilot } from '../src/flight/orbit/autopilot.js';
import { captureRadius, CAPTURE_SPEED, aimVelocityAt } from '../src/flight/orbit/bodies.js';

const checks = []; window.__checks = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const SPIN = 0.94;

function predictCase() {

	K.setSpinCPU( SPIN );
	const f = new ShipFlight( {} );
	const s0 = clone( f.s );
	const t0 = performance.now();
	const tr = trajectory( s0, {} );
	const ms = performance.now() - t0;
	for ( let i = 0; i < 2000; i ++ ) f.update( 0.01, {} ); // 200 M of ship time at the flight's own steps
	const s1 = clone( s0 );
	coastTo( s1, f.s.tau );
	const a = worldPos( s1 ), b = worldPos( f.s ), d = Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] );
	check( 'predict: matches the flight after 200 M', d < 1e-4, `${ d.toExponential( 2 ) } M` );
	check( 'predict: home orbit is a bound near-circle', tr.fate === 'orbit' && tr.ecc < 0.05 && Math.abs( tr.rPeri - 40 ) < 2 && Math.abs( tr.rApo - 40 ) < 2, `fate ${ tr.fate } e ${ tr.ecc.toFixed( 3 ) } Pe ${ tr.rPeri.toFixed( 2 ) } Ap ${ tr.rApo.toFixed( 2 ) }` );
	check( 'predict: costs a worker a few ms, not a frame budget', ms < 60, `${ ms.toFixed( 1 ) } ms, ${ tr.n } points` );

	// a big retrograde kick falls in; a big prograde one leaves
	const fr = frame( f.s );
	const sp = clone( f.s ); burn( sp, fr.pro.map( ( x ) => - x ), 0.14 );
	const tp = trajectory( sp, {} );
	check( 'predict: a retrograde kick is a plunge', tp.fate === 'plunge', tp.fate );
	const se = clone( f.s ); burn( se, fr.pro, 0.2 );
	const te = trajectory( se, {} );
	check( 'predict: a prograde kick to 0.36 c escapes', te.fate === 'escape', te.fate );

}

function nodeCase() {

	K.setSpinCPU( SPIN );
	const f = new ShipFlight( {} );
	const fr = frame( f.s );
	const orth = Math.max( Math.abs( dot( fr.pro, fr.nor ) ), Math.abs( dot( fr.pro, fr.rad ) ), Math.abs( dot( fr.nor, fr.rad ) ), Math.abs( len( fr.pro ) - 1 ), Math.abs( len( fr.nor ) - 1 ), Math.abs( len( fr.rad ) - 1 ) );
	check( 'node: the prograde / normal / radial frame is orthonormal', orth < 1e-9, orth.toExponential( 2 ) );
	const nv = nodeVector( f.s, [ 0.03, 0.01, - 0.02 ] );
	check( 'node: the delta-v vector has the asked size', Math.abs( nv.dv - Math.hypot( 0.03, 0.01, 0.02 ) ) < 1e-12, nv.dv );

	const s = clone( f.s );
	const res = burn( s, fr.pro, 0.03 );
	check( 'node: a finite burn delivers the delta-v asked', Math.abs( res.applied - 0.03 ) < 1e-6, `${ res.applied }` );

	// plan a prograde node 60 M ahead, then fly it by hand ( nose on the node's direction, full throttle with the afterburner,
	// starting at its start and stopping on the delivered delta-v ) and compare the apoapsis
	const tau = f.s.tau + 60;
	const pr = predict( { state: f.s, nodes: [ { tau, dv: [ 0.04, 0, 0 ], afterburner: true } ] } );
	const plan = pr.plan;
	let left = 0.04;
	for ( let i = 0; i < 200000 && left > 1e-6; i ++ ) {

		const on = f.s.tau >= pr.node.startTau;
		const dv0 = f.dvTotal;
		f.update( 0.01, { forward: pr.node.dir, throttle: on ? Math.min( 1, left / 0.002 ) : 0, afterburner: on } );
		if ( on ) left -= f.dvTotal - dv0;

	}

	const flown = trajectory( f.s, {} );
	const err = Math.abs( flown.rApo - plan.rApo ) / plan.rApo;
	check( 'node: the planned path matches the hand-flown burn', err < 0.03 && plan.rApo > 45, `plan Ap ${ plan.rApo.toFixed( 2 ) } flown ${ flown.rApo.toFixed( 2 ) } ( ${ ( err * 100 ).toFixed( 2 ) } % )` );

}

async function transferCase( tgt ) {

	K.setSpinCPU( SPIN );
	const f = new ShipFlight( {} );
	const ap = new Autopilot( { solve: async ( type, args ) => type === 'transfer' ? solveTransfer( args ) : correction( args ), timeRate: 10 } );
	ap.startTransfer( tgt );
	let timeM = 0, nose = [ 0, 0, - 1 ], gMax = 0;
	const dt = 1 / 20;
	for ( let i = 0; i < 20 * 60 * 10 && ap.active; i ++ ) {

		const cmd = ap.update( { flight: f, timeM, spin: SPIN, nose, dt } );
		await null;
		if ( cmd && cmd.aim ) nose = cmd.aim;
		f.update( dt, { forward: nose, throttle: cmd ? cmd.throttle : 0, afterburner: cmd ? cmd.afterburner : false } );
		timeM += dt * 10 * f.dtdtau;
		gMax = Math.max( gMax, f.speedC || 0 );
		if ( i % 200 === 0 ) await wait( 0 );

	}

	const r = relativeTo( f.s, tgt, timeM, SPIN );
	r.speedAim = relativeSpeed( r.ob, aimVelocityAt( tgt, timeM, SPIN ) );
	const ok = ap.phase === 'done' && r.dist < captureRadius( tgt ) && Math.min( r.speed, r.speedAim ) < CAPTURE_SPEED;
	check( `transfer: reaches ${ tgt.name } ( r ${ tgt.orbitRadius }, tilt ${ tgt.orbitTilt } )`, ok && gMax <= 0.5 + 1e-6, `${ ap.phase } dist ${ r.dist.toFixed( 2 ) } / ${ captureRadius( tgt ).toFixed( 1 ) } rel ${ Math.min( r.speed, r.speedAim ).toFixed( 4 ) } c dv ${ f.dvTotal.toFixed( 3 ) } c, ${ ( f.s.tau / 10 ).toFixed( 0 ) } s, max ${ gMax.toFixed( 3 ) } c` );

}

async function cancelCase() {

	K.setSpinCPU( SPIN );
	const f = new ShipFlight( {} );
	const ap = new Autopilot( { solve: async ( type, args ) => solveTransfer( args ), timeRate: 10 } );
	const tgt = { kind: 'planet', name: 'C', radius: 1, orbitRadius: 26, orbitPhase: 1, orbitTilt: 0.2 };
	ap.startTransfer( tgt );
	let cmd = null;
	for ( let i = 0; i < 400 && ap.phase === 'plan'; i ++ ) { cmd = ap.update( { flight: f, timeM: 0, spin: SPIN, nose: [ 0, 0, - 1 ], dt: 0.05 } ); await wait( 0 ); }
	check( 'cancel: the autopilot plans and commands', ap.active && ap.phase === 'burn' && !! cmd, ap.phase );
	ap.cancel( 'pilot input' );
	const after = ap.update( { flight: f, timeM: 0, spin: SPIN, nose: [ 0, 0, - 1 ], dt: 0.05 } );
	check( 'cancel: off after cancel, no command', ! ap.active && ! after, ap.phase );

}

// the real app in a frame
async function appCase() {

	const fr = document.createElement( 'iframe' );
	fr.src = '/index.html?mode=cockpit&scale=0.5&dpr=1';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );
	if ( ! app ) { check( 'app: boots', false ); return; }
	const W = fr.contentWindow, o = app.orbit;
	const key = ( code, hold = 60 ) => { W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code.startsWith( 'Key' ) ? code.slice( 3 ).toLowerCase() : code, bubbles: true } ) ); setTimeout( () => W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code, key: code, bubbles: true } ) ), hold ); };

	if ( app._prologue ) {

		await wait( 1500 );
		key( 'KeyT' );
		await wait( 600 );
		check( 'app: off during the opening', ! o.active && ! o.view.active && ! o.prediction && ! o.autopilot.active && ! o.command, `active ${ o.active } prediction ${ !! o.prediction }` );
		app.skipPrologue();

	} else check( 'app: off during the opening', false, 'no opening played' );

	await until( () => ! app._prologue && ! app._travel && app.flight.state === 'flying', 30000 );
	if ( app.cockpit.walking ) app.setWalking( false );
	const pr = await until( () => o.active && o.prediction, 20000 );
	await wait( 300 );
	check( 'app: a prediction after the opening', !! pr && o.view.path && o.view.path.length > 30, pr ? `${ pr.base.n } points ${ pr.base.fate }` : 'none' );
	await until( () => app.cockpit.screens.nav.orbit, 5000 );
	check( 'app: the NAV plot draws the orbit', !! app.cockpit.screens.nav.orbit && !! app.cockpit.screens.nav._path, '' );

	// a planet picked becomes the target
	const idx = app.world.bodies.findIndex( ( b ) => b.kind === 'planet' && b.repo );
	app.selectByName( app._bodyName( app.world.bodies[ idx ] ) );
	await until( () => o.target, 3000 );
	check( 'app: the selected planet is the target', o.target && o.target.index === idx, o.target ? o.target.name : 'none' );
	await until( () => o.view.closest, 5000 );
	check( 'app: closest approach shown', !! o.view.closest && Number.isFinite( o.view.closest.dist ), o.view.closest ? `${ o.view.closest.dist.toFixed( 1 ) } M` : '' );

	// T: the transfer starts and plans; W takes back the controls
	key( 'KeyT' );
	const planned = await until( () => o.autopilot.active && o.autopilot.phase !== 'plan' && o.command, 15000 );
	check( 'app: T starts the autopilot transfer', !! planned, `${ o.autopilot.phase } ${ o.autopilot.text }` );
	check( 'app: the FLIGHT screen shows the autopilot', app.cockpit.screens.flight.f.status === 'AUTOPILOT' || !! app.cockpit.screens.flight.f.orbitLine, app.cockpit.screens.flight.f.orbitLine );
	key( 'KeyW', 100 );
	await wait( 400 );
	check( 'app: W cancels the autopilot', ! o.autopilot.active && ! o.command, o.autopilot.phase );

	// node through the NAV buttons ( the same actions a click sends ), R clears it
	app._cockpitAction( { type: 'orbit', op: 'node' } );
	app._cockpitAction( { type: 'orbit', op: 'adj', axis: 0, sign: 1 } );
	await until( () => o.view.node && o.view.plan, 5000 );
	check( 'app: a node from the NAV buttons, with a planned path', !! o.node && o.node.dv[ 0 ] > 0 && !! o.view.plan, o.node ? o.node.dv.join( ',' ) : '' );
	key( 'KeyR' ); // R asks first; Enter resets
	await wait( 300 );
	key( 'Enter' );
	await wait( 600 );
	check( 'app: R clears the node and the autopilot', ! o.node && ! o.autopilot.active, '' );

	// main-thread cost: the game's update and the feed's share
	let n = 0, ms = 0;
	const upd = o.update.bind( o );
	o.update = ( ...a ) => { const t = performance.now(); const r = upd( ...a ); ms += performance.now() - t; n ++; return r; };
	await wait( 3000 );
	o.update = upd;
	const per = ms / Math.max( 1, n );
	check( 'app: orbit game costs under 1 ms a frame on the main thread', per < 1 && n > 20, `${ per.toFixed( 3 ) } ms over ${ n } frames` );

	fr.remove();

}

try {

	predictCase();
	nodeCase();
	await cancelCase();
	for ( const t of [
		{ kind: 'planet', name: 'inner', radius: 1, orbitRadius: 20, orbitPhase: 2, orbitTilt: 0.3 },
		{ kind: 'planet', name: 'outer', radius: 1.2, orbitRadius: 46, orbitPhase: 0.5, orbitTilt: 0.1 },
		{ kind: 'planet', name: 'fork', radius: 1, orbitRadius: 60, orbitPhase: 4, orbitTilt: 0.5 },
	] ) await transferCase( t );
	await appCase();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
