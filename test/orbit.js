// The orbit game ( src/flight/orbit ), run by test/run.mjs ( node test/run.mjs orbit ).
//   predict    the predicted path is the flight's own: after 200 M of flying, the flight and the prediction agree to 1e-4 M; the
//              orbit's readouts ( periapsis, apoapsis, eccentricity ) are right for the circular home orbit; a plunge and an escape are
//              called as such
//   node       the node's frame is orthonormal ( prograde along the velocity ); a finite burn delivers the delta-v asked; the planned
//              path after a prograde node matches what the flight does when the pilot flies that burn by hand
//   transfer   from the home orbit the autopilot, flown closed loop on the flight model, reaches an encounter ( inside the capture
//              radius, matched to under 0.01 c ) with planets inside, outside and above the home orbit, within the 0.5 c cap
//   wormhole   the transfer out to a wormhole's ring ( 48k and 59k M ) converges, and the autopilot under auto-warp flies into its throat
//   cancel     the autopilot lets go on a flight key and on cancel(), and its command is gone
//   app        in the real app: nothing during the opening ( no prediction, T does nothing ); after it the NAV plot carries the
//              predicted path, a selected planet becomes the target, T starts the transfer and W cancels it, R clears it, the NAV
//              buttons work, and the game's main-thread cost stays under 1 ms per frame
//   card       the holo card's nav computer: "Add to nav computer & autopilot" targets the card's planet and starts the real-time
//              transfer ( the button shows it engaged ), again cancels it, a flight key cancels it; on foot the button engages with the
//              pilot left standing, standing up does not cancel it, and the centre dot's click under pointer lock works the button; the Warp button is
//              there only with the time warp's auto toggle ( app.timeWarp.setAuto or orbit.setAutoWarp ) and turns it on
import * as K from '../src/physics/kerrCPU.js';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { trajectory, predict, relativeTo } from '../src/flight/orbit/predict.js';
import { clone, coastTo, worldPos, frame, burn, dot, len, nodeVector, relativeSpeed } from '../src/flight/orbit/sim.js';
import { solveTransfer, correction } from '../src/flight/orbit/transfer.js';
import { Autopilot } from '../src/flight/orbit/autopilot.js';
import { warpFor } from '../src/flight/orbit/warp.js';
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

// a wormhole on its ring ( 48k to 59k M out ): the transfer converges, and the autopilot under auto-warp ( up to x1000, a simulated
// wall clock at 30 frames a second ) flies into the throat ( within the app's trigger, 1.5 throat radii ). Reports the wall time.
async function wormholeCase( tgt ) {

	K.setSpinCPU( SPIN );
	const f = new ShipFlight( {} );
	const ap = new Autopilot( { solve: async ( type, args ) => type === 'transfer' ? solveTransfer( args ) : correction( args ), timeRate: 10 } );
	ap.startTransfer( tgt );
	let timeM = 0, nose = [ 0, 0, - 1 ], wall = 0, minD = Infinity, wMax = 1, corr = 0;
	const dt = 1 / 30, phases = [];
	for ( let i = 0; i < 30 * 3600 && ap.active; i ++ ) {

		const cmd = ap.update( { flight: f, timeM, spin: SPIN, nose, dt } );
		await null;
		if ( cmd && cmd.aim ) nose = cmd.aim;
		if ( phases[ phases.length - 1 ] !== ap.phase ) phases.push( ap.phase );
		if ( ap._burn && ap._burn.label === 'mid-course correction' && phases[ phases.length - 1 ] === 'burn' && ap._burn.left === ap._burn.dv ) corr ++;
		f.warp = warpFor( { level: 1, auto: true, autopilot: ap, flight: f, timeRate: 10, nodeInS: Infinity, encounterInS: Infinity, thrusting: !! ( cmd && cmd.throttle ) } );
		f.update( dt, { forward: nose, throttle: cmd ? cmd.throttle : 0, afterburner: cmd ? cmd.afterburner : false } );
		timeM += dt * 10 * f.warpNow * f.dtdtau; wall += dt;
		wMax = Math.max( wMax, f.warpNow );
		const d = relativeTo( f.s, tgt, timeM, SPIN ).dist;
		minD = Math.min( minD, d );
		if ( d < 1.5 * tgt.radius ) break;
		if ( i % 300 === 0 ) await wait( 0 );

	}

	window.__wormholeWall = window.__wormholeWall || [];
	window.__wormholeWall.push( { r: tgt.orbitRadius, wallS: Math.round( wall ), dv: f.dvTotal } );
	check( `wormhole: the autopilot under auto-warp flies into the throat of a wormhole at r ${ tgt.orbitRadius } M`, minD < 1.5 * tgt.radius && wMax === 1000,
		`closest ${ minD.toFixed( 2 ) } M, ${ ( wall / 60 ).toFixed( 1 ) } min of wall time at up to x${ wMax }, dv ${ f.dvTotal.toFixed( 3 ) } c, phases ${ phases.join( ',' ) }` );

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
	await until( () => app.cockpit.screens.flight.f.status === 'AUTOPILOT' || app.cockpit.screens.flight.f.orbitLine, 1000 ); // the feed refreshes at 15 Hz
	check( 'app: the FLIGHT screen shows the autopilot', app.cockpit.screens.flight.f.status === 'AUTOPILOT' || !! app.cockpit.screens.flight.f.orbitLine, app.cockpit.screens.flight.f.orbitLine );
	key( 'KeyW', 100 );
	await wait( 400 );
	check( 'app: W cancels the autopilot', ! o.autopilot.active && ! o.command, o.autopilot.phase );

	// a first-time pilot's node: N places it with no burn yet, and the hint says how to give it one; B on it says so too, rather than
	// that there is no node; a tap of = ( shorter than a frame ) adds delta-v; B then flies it and W takes the controls back
	o.node = null;
	o.message = null;
	await wait( 200 );
	key( 'KeyN' );
	await until( () => o.view.node, 3000 );
	await wait( 100 );
	check( 'app: N places a node, and the hint says = / - set its burn', !! o.node && /= \/ - set/.test( o.view.status ), o.view.status );
	key( 'KeyB' );
	await wait( 200 );
	check( 'app: B on a node with no burn says how to set one ( not that there is no node )', !! o.node && ! o.autopilot.active && /no burn yet/.test( o.message && o.message.text ), o.message && o.message.text );
	key( 'Equal', 0 ); // keydown and keyup in the same tick
	await wait( 200 );
	check( 'app: a quick tap of = adds prograde delta-v', o.node && o.node.dv[ 0 ] > 0, o.node && o.node.dv.join( ',' ) );
	key( 'KeyB' );
	const flying = await until( () => o.autopilot.active && o.autopilot.kind === 'node', 3000 );
	await wait( 500 );
	check( 'app: B then flies the node burn ( the whole of it: not done on an old plan )', !! flying && o.autopilot.active && o.autopilot._burn && o.autopilot._burn.left > 0.0015, `${ o.autopilot.kind } ${ o.autopilot.phase } ${ o.autopilot._burn && o.autopilot._burn.left } ${ o.message && o.message.text }` );
	key( 'KeyA', 0 );
	await wait( 300 );
	check( 'app: a tap of A ( roll ) cancels the node autopilot', ! o.autopilot.active, o.autopilot.phase );
	o.node = null;

	// the real layout: mouse clicks through the cockpit's picking ( the head pose at the seat, then zoomed ) on the NAV screen's NODE
	// button and on the predicted path
	const ck = app.cockpit, nav = ck.screens.nav, cv = app.engine.canvas;
	const toXY = ( name, u, v ) => {

		const q = ck.quads[ name ], P = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const w = W.innerWidth, h = W.innerHeight, f = ( h / 2 ) / ck.th;
		P.sub( ck.eye ).applyQuaternion( ck.headQuat.clone().invert() );
		return [ w / 2 + P.x / - P.z * f, h / 2 - P.y / - P.z * f ];

	};
	const click = async ( name, u, v ) => {

		const [ x, y ] = toXY( name, u, v ), r = cv.getBoundingClientRect();
		const ev = ( t ) => cv.dispatchEvent( new W.PointerEvent( t, { clientX: r.left + x, clientY: r.top + y, button: 0, pointerType: 'mouse', isPrimary: true, bubbles: true } ) );
		ev( 'pointermove' ); ev( 'pointerdown' ); ev( 'pointerup' );
		await wait( 300 );

	};
	const NB = { u: ( 3 + 11 ) * 4 / nav.width, v: ( 28 + 4 ) * 4 / nav.height }; // the NODE button's middle ( plot units * 4 / canvas px )
	ck.zoomTo( null );
	await until( () => ck.zoomK <= 0, 4000 );
	await wait( 300 );
	await click( 'nav', NB.u, NB.v );
	check( 'app: a click on NODE from the seat places a node ( and zooms the NAV screen )', !! o.node && ck.zoomName === 'nav', `node ${ !! o.node } zoom ${ ck.zoomName }` );
	o.node = null;
	await until( () => ck.zoomK >= 1, 4000 );
	await wait( 300 );
	await click( 'nav', NB.u, NB.v );
	check( 'app: a click on NODE on the zoomed NAV screen places a node', !! o.node, '' );
	o.node = null;
	await wait( 300 );
	// a sample of the path a third of the way along where the click reaches the path ( not a button or a marker )
	const P = nav._path, n2 = P.length / 2;
	let pi = - 1;
	const sel0 = nav.selected;
	for ( let i = Math.floor( n2 / 3 ); i < n2 && pi < 0; i ++ ) { const h = nav.hit( P[ i * 2 ] * 4 / nav.width, P[ i * 2 + 1 ] * 4 / nav.height, { zoomed: true } ); if ( h && h.op === 'nodeAt' ) pi = i; }
	nav.setSelected( sel0 ); // the scan's hit() on a marker would have selected it on the plot
	await click( 'nav', P[ pi * 2 ] * 4 / nav.width, P[ pi * 2 + 1 ] * 4 / nav.height );
	check( 'app: a click on the predicted path places a node there', !! o.node && o.node.tau > app.flight.s.tau + 20, o.node ? `${ ( o.node.tau - app.flight.s.tau ).toFixed( 0 ) } M ahead` : 'none' );
	o.node = null;

	// the NAV plot's zoom: the wheel ( or a trackpad's two-finger scroll, a pinch ) over the NAV screen changes its scale, within its
	// limits; elsewhere it does not; markers and the path still pick at another scale; FIT frames the predicted path
	const wheelAt = ( name, u, v, deltaY, extra = {} ) => {

		const [ x, y ] = toXY( name, u, v ), r = cv.getBoundingClientRect();
		const e = new W.WheelEvent( 'wheel', { clientX: r.left + x, clientY: r.top + y, deltaY, deltaMode: 0, bubbles: true, cancelable: true, ...extra } );
		cv.dispatchEvent( e );
		return e.defaultPrevented;

	};
	const s0 = nav.rOutT;
	const taken = wheelAt( 'nav', 0.5, 0.5, 200 );
	check( 'nav zoom: the wheel over NAV zooms out, and is taken ( no page scroll )', nav.rOutT > s0 * 1.2 && taken, `${ s0 } -> ${ nav.rOutT.toFixed( 1 ) } M, prevented ${ taken }` );
	const s1 = nav.rOutT;
	wheelAt( 'nav', 0.5, 0.5, 3, { deltaMode: 1 } ); // a Firefox mouse wheel: lines
	check( 'nav zoom: a wheel in lines zooms as in px', nav.rOutT > s1 * 1.05, `${ s1.toFixed( 1 ) } -> ${ nav.rOutT.toFixed( 1 ) }` );
	const s2 = nav.rOutT;
	wheelAt( 'nav', 0.5, 0.5, - 10, { ctrlKey: true } ); // a pinch apart
	check( 'nav zoom: a trackpad pinch zooms in', nav.rOutT < s2, `${ s2.toFixed( 1 ) } -> ${ nav.rOutT.toFixed( 1 ) }` );
	for ( let i = 0; i < 80; i ++ ) wheelAt( 'nav', 0.5, 0.5, 400 );
	const hi = nav.rOutT;
	for ( let i = 0; i < 120; i ++ ) wheelAt( 'nav', 0.5, 0.5, - 400 );
	const lo = nav.rOutT;
	check( 'nav zoom: stays within its limits', hi <= 100000 && hi > 50000 && lo >= 6 && lo < 7, `${ lo } .. ${ hi } M` );
	nav.setScale( 40 );
	const ft = ck.screens.flight.throttleUV( 0.5 );
	const s3 = nav.rOutT;
	wheelAt( 'flight', ft.u, 0.6, 300 );
	check( 'nav zoom: the wheel over another screen leaves the NAV scale', nav.rOutT === s3, `${ s3 } -> ${ nav.rOutT }` );
	nav.setScale( 400 );
	await until( () => nav.rOut === 400, 3000 );
	await wait( 200 );
	const mk = nav.bodies.find( ( b ) => b.name && b.r > 10 ), muv = mk && nav.markerUV( mk.name );
	const picked = muv && nav.bodyAt( muv.u, muv.v, {} );
	check( 'nav zoom: markers still pick at 400 M', !! picked && picked.name === mk.name, mk ? `${ mk.name } -> ${ picked && picked.name }` : 'no marker' );
	o.node = null;
	{

		const P = nav._path, n2 = P.length / 2, sel = nav.selected;
		let pi = - 1;
		for ( let i = Math.floor( n2 / 3 ); i < n2 && pi < 0; i ++ ) { const h = nav.hit( P[ i * 2 ] * 4 / nav.width, P[ i * 2 + 1 ] * 4 / nav.height, { zoomed: true } ); if ( h && h.op === 'nodeAt' ) pi = i; }
		nav.setSelected( sel );
		if ( pi >= 0 ) await click( 'nav', P[ pi * 2 ] * 4 / nav.width, P[ pi * 2 + 1 ] * 4 / nav.height );
		check( 'nav zoom: a click on the path at 400 M places a node', !! o.node, `sample ${ pi }` );
		o.node = null;

	}

	nav.setScale( 8000, true );
	await wait( 200 );
	await click( 'nav', ( 228 + 12.5 ) * 4 / nav.width, ( 48 + 4 ) * 4 / nav.height ); // FIT
	await until( () => nav.rOut === nav.rOutT, 4000 );
	let maxR = 0;
	const pth = o.view.path;
	for ( let i = 0; i < pth.length; i += 3 ) maxR = Math.max( maxR, Math.hypot( pth[ i ], pth[ i + 2 ] ) );
	check( 'nav zoom: FIT frames the predicted path and the target', nav.rOut >= maxR && nav.rOut < maxR * 1.6 && ( ! o.view.target || nav.rOut >= Math.hypot( o.view.target.pos[ 0 ], o.view.target.pos[ 2 ] ) ), `path out to ${ maxR.toFixed( 1 ) } M, scale ${ nav.rOut.toFixed( 1 ) } M` );
	nav.setScale( 40, true );

	// the throttle: W / S thrust at the set level ( 10 % to start ), [ / ] step it, Caps Lock a tenth, Shift full; a click on the FLIGHT
	// screen's bar sets it; the NAV prediction follows the burn. Reverse thrust ( S ) measures it: prograde would meet the cruise cap
	o.autopilot.cancel( 'test' );
	const dvRate = async ( code, ms ) => { const d0 = app.flight.dvTotal, t0 = performance.now(); W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code.slice( 3 ).toLowerCase(), bubbles: true } ) ); await wait( ms ); W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code, key: code.slice( 3 ).toLowerCase(), bubbles: true } ) ); const t1 = performance.now(); await wait( 100 ); return ( app.flight.dvTotal - d0 ) / ( t1 - t0 ) * 1000; };
	check( 'app: the throttle starts at 10 %', Math.abs( app.throttleLevel - 0.1 ) < 1e-9 && app.cockpit.screens.flight.f.throttle === 0.1, `${ app.throttleLevel } screen ${ app.cockpit.screens.flight.f.throttle }` );
	app.setThrottle( 0.02 );
	const p0 = o._predId;
	const r2 = await dvRate( 'KeyS', 1000 );
	const preds = o._predId - p0;
	check( 'app: the predicted orbit refreshes several times a second while thrusting', preds >= 4, `${ preds } predictions in 1.1 s` );
	app.setThrottle( 0.08 );
	const r8 = await dvRate( 'KeyS', 1000 );
	check( 'app: thrust scales with the throttle ( 8 % about 4x 2 %, 2 % near 0.01 c/s )', r2 > 0.006 && r2 < 0.014 && r8 / r2 > 3 && r8 / r2 < 5, `${ r2.toExponential( 2 ) } vs ${ r8.toExponential( 2 ) } c/s` );
	app.setThrottle( 0.1 );
	key( 'BracketRight' ); await wait( 120 ); key( 'BracketRight' ); await wait( 120 );
	check( 'app: ] steps the throttle up ( 10 -> 25 -> 50 % )', Math.abs( app.throttleLevel - 0.5 ) < 1e-9, app.throttleLevel );
	W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code: 'KeyW', key: 'W', modifierCapsLock: true, bubbles: true } ) );
	await wait( 150 );
	const fine = app.thrustCmd.level;
	W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code: 'KeyW', key: 'W', modifierCapsLock: false, bubbles: true } ) );
	await wait( 200 );
	check( 'app: Caps Lock fires at a tenth of the setting', Math.abs( fine - 0.05 ) < 1e-9 && app.cockpit.screens.flight.f.fine === false, fine );
	const d0 = app.flight.dvTotal;
	key( 'KeyS', 0 );
	await wait( 400 );
	const pulse = app.flight.dvTotal - d0, full = app.throttleLevel * 0.5; // c per second at the setting
	check( 'app: a tap of S gives a short pulse at the setting ( about 0.15 s )', pulse > full * 0.1 && pulse < full * 0.3, `${ pulse.toExponential( 2 ) } c at ${ app.throttleLevel }` );
	key( 'BracketLeft' ); await wait( 120 );
	check( 'app: [ steps it down', Math.abs( app.throttleLevel - 0.25 ) < 1e-9, app.throttleLevel );
	const fs = ck.screens.flight, tu = fs.throttleUV( 0.5 );
	await click( 'flight', tu.u, tu.v );
	check( 'app: a click on the FLIGHT screen bar sets the throttle', Math.abs( app.throttleLevel - 0.5 ) < 1e-9, app.throttleLevel );
	check( 'app: the throttle is kept for the visit', W.sessionStorage.getItem( 'ru.throttle' ) === '0.5', W.sessionStorage.getItem( 'ru.throttle' ) );
	ck.zoomTo( null );
	app.setThrottle( 0.1 );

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

async function cardCase() {

	const fr = document.createElement( 'iframe' );
	fr.src = '/index.html?mode=cockpit&prologue=0&scale=0.5&dpr=1';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && ! a._prologue && a.flight.state === 'flying' && a; } );
	if ( ! app ) { check( 'card: boots', false ); return; }
	const W = fr.contentWindow, o = app.orbit, ap = o.autopilot, card = app.holo.card;
	const key = ( code, hold = 60 ) => { W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code, bubbles: true } ) ); setTimeout( () => W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code, key: code, bubbles: true } ) ), hold ); };
	const idx = app.world.bodies.findIndex( ( b ) => b.kind === 'planet' && b.repo );
	const name = app._bodyName( app.world.bodies[ idx ] );
	app.selectByName( name );
	await until( () => ! card.hidden && card.querySelector( '.hc-auto' ), 5000 );
	const btn = () => card.querySelector( '.hc-auto' );
	const warpApi = !! app._warpApi();
	check( 'card: the card carries the autopilot button, and Warp only with the time warp\'s auto toggle', !! btn() && !! card.querySelector( '.hc-warp' ) === warpApi, `auto ${ !! btn() }, warp button ${ !! card.querySelector( '.hc-warp' ) }, warp api ${ warpApi }` );

	btn().click();
	const on = await until( () => ap.active && ap.kind === 'transfer' && o.target && o.target.index === idx, 5000 );
	await wait( 200 );
	check( 'card: the button targets the card\'s planet and starts the real-time transfer', !! on && ! app._navWarp, `${ ap.kind } ${ ap.phase } target ${ o.target && o.target.name } warp ${ app._navWarp }` );
	check( 'card: the button shows the autopilot engaged, with its line', btn().classList.contains( 'on' ) && /engaged/i.test( btn().textContent ) && ! card.querySelector( '.hc-nst' ).hidden, `${ btn().textContent } | ${ card.querySelector( '.hc-nst' ).textContent }` );
	btn().click();
	await wait( 300 );
	check( 'card: the engaged button cancels it', ! ap.active && ! btn().classList.contains( 'on' ), `${ ap.active } ${ btn().textContent }` );
	btn().click();
	await until( () => ap.active, 3000 );
	key( 'KeyW', 100 );
	await wait( 400 );
	check( 'card: a flight key takes the controls back', ! ap.active && ! btn().classList.contains( 'on' ), ap.phase );

	// on foot: the button engages and the pilot stays on foot; seated, standing up does not cancel it
	app.setWalking( true );
	await wait( 300 );
	const walked = app.cockpit.walking;
	btn().click();
	const standing = await until( () => app.cockpit.walking && ap.active && ap.kind === 'transfer', 5000 );
	await wait( 800 );
	check( 'card: on foot the button engages with the pilot left standing', walked && !! standing && app.cockpit.walking && ap.active, `walked ${ walked } walking ${ app.cockpit.walking } ap ${ ap.active } ${ ap.text }` );
	app.setWalking( false );
	await wait( 300 );
	app.setWalking( true );
	await wait( 800 );
	check( 'card: sitting down and standing up again leave the autopilot flying', app.cockpit.walking && ap.active && ap.kind === 'transfer', `walking ${ app.cockpit.walking } ap ${ ap.active } ${ ap.text }` );
	btn().click();
	await wait( 300 );

	// on foot under pointer lock: the centre dot aimed at the button, a click on the canvas works it
	app.setWalking( true );
	app.input.locked = true; // headless: no real pointer lock
	await wait( 200 );
	const ck = app.cockpit;
	for ( let k = 0; k < 12; k ++ ) {

		const r = btn().getBoundingClientRect(), f = ( W.innerHeight / 2 ) / Math.tan( app.camera.fov * Math.PI / 360 );
		const dx = ( r.left + r.right ) / 2 - W.innerWidth / 2, dy = ( r.top + r.bottom ) / 2 - W.innerHeight / 2;
		if ( Math.hypot( dx, dy ) < 2 ) break;
		ck.walkYaw -= Math.atan( dx / f ); ck.walkPitch -= Math.atan( dy / f );
		await wait( 120 );

	}
	await wait( 200 );
	const aimed = btn().classList.contains( 'aim' );
	const cv = app.engine.canvas, ev = ( t ) => cv.dispatchEvent( new W.PointerEvent( t, { clientX: 5, clientY: 5, button: 0, pointerType: 'mouse', isPrimary: true, bubbles: true } ) );
	ev( 'pointerdown' ); ev( 'pointerup' );
	const dot = await until( () => ck.walking && ap.active && ap.kind === 'transfer', 5000 );
	check( 'card: on foot the centre dot on the button glows it, and a click there engages ( still on foot )', aimed && !! dot, `aim ${ aimed } walking ${ ck.walking } ap ${ ap.active }` );
	app.input.locked = false;
	btn().click();
	await wait( 300 );

	// warp ( app.timeWarp, the time-warp system's API ): Warp turns its auto mode on and flies the transfer; again cancels and puts the
	// pilot's own auto setting back; the plain button flies in real time ( auto off ) even when the pilot had auto on
	const tw = app.timeWarp;
	app.selectByName( null ); await wait( 200 ); app.selectByName( name );
	await until( () => ! card.hidden && card.querySelector( '.hc-warp' ), 3000 );
	const wb = card.querySelector( '.hc-warp' );
	tw.setAuto( false );
	wb && wb.click();
	await until( () => ap.active, 3000 );
	await wait( 200 );
	check( 'card: Warp starts the transfer with the auto warp on', !! wb && ap.active && app._navWarp && tw.auto === true && wb.classList.contains( 'on' ), `button ${ !! wb } ap ${ ap.active } warp ${ app._navWarp } auto ${ tw.auto }` );
	wb && wb.click();
	await wait( 300 );
	check( 'card: Warp again cancels, and the auto warp goes back off', ! ap.active && tw.auto === false && ! app._navWarp, `ap ${ ap.active } auto ${ tw.auto }` );
	tw.setAuto( true );
	btn().click();
	await until( () => ap.active, 3000 );
	await wait( 200 );
	check( 'card: the plain button flies in real time ( auto warp off while it flies )', ap.active && tw.auto === false, `ap ${ ap.active } auto ${ tw.auto }` );
	btn().click();
	await wait( 300 );
	check( 'card: its cancel puts the pilot\'s own auto warp back', ! ap.active && tw.auto === true, `ap ${ ap.active } auto ${ tw.auto }` );
	tw.setAuto( false );

	// from explore: the button boards the cockpit and engages
	app.setMode( 'explore' );
	await wait( 400 );
	app.selectByName( name );
	await until( () => ! card.hidden && btn(), 3000 );
	btn().click();
	const boarded = await until( () => app.mode === 'cockpit' && ap.active && ap.kind === 'transfer', 5000 );
	check( 'card: from explore the button boards the cockpit and engages', !! boarded, `mode ${ app.mode } ap ${ ap.active }` );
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
	for ( const t of [
		{ kind: 'wormhole', name: 'ring-in', to: 'a', radius: 3, orbitRadius: 48000, orbitPhase: 2, orbitTilt: 0.3 },
		{ kind: 'wormhole', name: 'ring-out', to: 'b', radius: 3, orbitRadius: 59000, orbitPhase: 5, orbitTilt: - 0.4 },
	] ) await wormholeCase( t );
	await appCase();
	await cardCase();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
