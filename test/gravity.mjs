// Planet gravity on the live geodesic, the two force integrators and a closed-loop transfer.
// The moving-planet flyby and its two predicted paths are pinned separately in nav_golden.mjs.
import assert from 'node:assert/strict';
import * as K from '../src/physics/kerrCPU.js';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { dot4 } from '../src/flight/charts.js';
import { buildTetrad } from '../src/flight/tetrad.js';
import { PlanetField } from '../src/nav/field.js';
import { predict } from '../src/nav/predict.js';
import { buildNavModel, orbitOmega } from '../src/nav/bodies.js';
import { burn, clone, gravityFor, observe, tOut } from '../src/flight/orbit/sim.js';
import { OrbitGame } from '../src/flight/orbit/OrbitGame.js';
import { runJob } from '../src/flight/orbit/jobs.js';
import { bodyDesc, captureRadius } from '../src/flight/orbit/bodies.js';
import { warpFor } from '../src/flight/orbit/warp.js';
import { AutoSteer } from '../src/flight/orbit/steer.js';
import { Quaternion, Vector3 } from '../src/engine/math/index.js';

const spin = 0.94;
K.setSpinCPU( spin );
const body = { index: 4, name: 'Kepler', r: 4000, phase: 0, tilt: 0, omega: 0, mass: 2e-4, radius: 0.4, frame: 4 };
const model = { spin, bodies: [ body ] };

// Use a freely falling observer at the endpoint of the same unforced step. Its orthonormal
// spatial legs measure just the planet's kick, including its direction, in the local rest frame.
{
	const f = new ShipFlight( { field: new PlanetField( model ) } ), ref = new ShipFlight();
	const pose = { world: [ body.r, 10, 0 ], observer: 'static' };
	const h = 0.1;
	for ( const ship of [ f, ref ] ) { ship.setPose( pose ); ship.advanceProper( h ); }
	const free = observe( ref.s ), pulled = observe( f.s );
	const g = K.metric( free.Pout ), basis = buildTetrad( free.Pout, free.u, [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ], K.cpuParams );
	const gamma = - dot4( g, basis.e0, pulled.u );
	const acc = [ basis.e1, basis.e2, basis.e3 ].map( ( e ) => dot4( g, e, pulled.u ) / ( gamma * h ) );
	const expected = body.mass / 10 ** 2;
	assert.ok( Math.abs( acc[ 1 ] / expected + 1 ) < 0.01 && Math.hypot( acc[ 0 ], acc[ 2 ] ) < 0.01 * expected );
	assert.equal( f.dvTotal, 0 );
	console.log( 'PASS local acceleration at 10 M:', acc[ 1 ], 'expected', - expected );
}

{
	const two = { spin, bodies: [ { ...body, r: 500 }, body ] };
	const f = new ShipFlight( { field: new PlanetField( two ) } );
	f.setPose( { world: [ body.r, 1, 0 ], observer: 'static' } );
	for ( let i = 0; i < 1000 && f.state === 'flying'; i ++ ) f.update( 0.05 );
	assert.equal( f.state, 'lost' );
	assert.equal( f.lostCause, 'planet' );
	assert.equal( f.lostBody, body.name );
	assert.equal( f.crash, 1 );
	const impact = clone( f.s );
	f.update( 0.1, { forward: [ 1, 0, 0 ], throttle: 1 } );
	assert.deepEqual( f.s, impact );
	f.respawn();
	assert.equal( f.crash, - 1 );
	assert.equal( f.lostBody, null );
	console.log( 'PASS fall from rest, impact on the second body, frozen wreck and respawn' );
}

{
	const field = new PlanetField( { spin, bodies: [ { ...body, r: 12.8 } ] } );
	const f = new ShipFlight( { field } );
	f.setPose( { world: [ 12, 0, 0 ], observer: 'static' } );
	field.sample( f.s, 0 );
	assert.equal( field.hit, - 1 );
	const start = clone( f.s );
	assert.equal( f.escapeForecast(), 'none' );
	assert.equal( field.hit, 0, 'The forecast actually reached the surface.' );
	assert.deepEqual( f.s, start );
	assert.equal( f.state, 'flying' );
	assert.equal( f.crash, - 1 );
	assert.equal( f.lostCause, null );
	f.update( 0.01 );
	assert.equal( f.state, 'flying' );
	console.log( 'PASS escape forecast collides without losing the live ship' );
}

{
	const f = new ShipFlight( { field: new PlanetField( model ) } );
	f.setPose( { world: [ body.r - 40, 0, 0 ], beta: 0.995, dir: [ 1, 0, 0 ] } );
	const request = { model, spin, state: f.s, timeOffset: 0, timeM0: 0 };
	const nav = predict( request ), orbit = runJob( 'predict', request ).base;
	f.warp = 50;
	f.update( 0.05 );
	assert.equal( f.lostCause, 'planet' );
	assert.equal( f.lostBody, body.name );
	assert.equal( nav.end, 'impact' );
	assert.equal( orbit.fate, 'impact' );
	assert.ok( Math.abs( nav.events.at( - 1 ).tau - f.s.tau ) < 1e-6 && Math.abs( orbit.tau.at( - 1 ) - f.s.tau ) < 1e-6 );
	console.log( 'PASS relativistic rails and both predictors reach the same outer planet surface' );
}

{
	const field = new PlanetField( { spin, bodies: [ { ...body, omega: orbitOmega( body.r, spin ) } ] } );
	const f = new ShipFlight( { field } ), d = 2, speed = Math.sqrt( body.mass / d );
	const v = field.velocity( 0, 0, [] );
	v[ 1 ] += speed;
	f.setPose( { world: [ body.r + d, 0, 0 ], dir: v, beta: Math.hypot( ...v ) } );
	f.syncWorldTime( 0 ); f.warp = 50;
	let angle = 0, previous = 0, spread = 0;
	for ( let i = 0; i < 300 && angle < 2 * Math.PI; i ++ ) {

		f.update( 0.01 );
		const [ x, y ] = field.nearRel, a = Math.atan2( y, x );
		angle += Math.atan2( Math.sin( a - previous ), Math.cos( a - previous ) );
		previous = a;
		spread = Math.max( spread, Math.abs( field.nearDist - d ) );

	}
	assert.equal( f.state, 'flying' );
	assert.ok( angle >= 2 * Math.PI && spread < 0.02 * d );
	console.log( 'PASS full orbit about a moving planet; maximum radial drift in M:', spread.toPrecision( 3 ) );
}

{
	const f = new ShipFlight( { field: new PlanetField( model ) } );
	f.setPose( { world: [ body.r, 1.5, 0 ], observer: 'static' } );
	f.syncWorldTime( 97 );
	const s = clone( f.s ), dir = [ 1, 0, 0 ], gravity = gravityFor( { model, state: s, timeM0: 97 } );
	const b = burn( s, dir, 0.05, { afterburner: false, gravity } );
	f.advanceProper( b.tau, { forward: dir, throttle: 1 } );
	for ( const key of [ 'P', 'p' ] ) assert.ok( Math.hypot( ...s[ key ].map( ( x, k ) => x - f.s[ key ][ k ] ) ) < 1e-12 );
	assert.ok( Math.abs( b.applied - f.dvTotal ) < 1e-12 );
	console.log( 'PASS orbit worker burn matches live thrust and gravity; only engine delta-v is logged' );
}

async function transfer( planet, timeM0, nearby = false ) {

	const world = { login: 'test', bodies: [ planet ] };
	const model = buildNavModel( world, spin );
	const f = new ShipFlight( { field: new PlanetField( model ) } );
	if ( nearby ) {

		// Start ahead of the planet, with the old trailing rendezvous point on the far side of the surface.
		const p = f.field.position( 0, timeM0, [] ), v = f.field.velocity( 0, timeM0, [] ), speed = Math.hypot( ...v );
		f.setPose( { world: p.map( ( x, k ) => x + 2.4 * v[ k ] / speed ), dir: v, beta: speed } );

	}
	const jobs = [];
	const game = new OrbitGame( { flight: f, client: { async run( type, args ) {

		assert.equal( args.model, model );
		jobs.push( type );
		return runJob( type, structuredClone( args ) );

	} } } );
	const target = bodyDesc( world, 0, planet.repo.name ), ap = game.autopilot;
	game.setTarget( target ); ap.startTransfer( target );
	const q = new Quaternion(), nose = new Vector3(), steer = new AutoSteer(), dt = 0.05;
	const forward = () => nose.set( 0, 0, - 1 ).applyQuaternion( q ).toArray();
	let minDist = Infinity;
	for ( let i = 0; i < 18000 && ap.active && f.state === 'flying'; i ++ ) {

		const timeM = timeM0 + tOut( f.s );
		f.syncWorldTime( timeM );
		const cmd = ap.update( { flight: f, timeM, spin, nose: forward(), dt: dt * f.warpNow } );
		await null;
		if ( cmd?.aim ) steer.update( q, cmd.aim, dt );
		f.warp = warpFor( { auto: true, autopilot: ap, flight: f, timeRate: f.timeRate, nodeInS: Infinity, encounterInS: Infinity, thrusting: !! cmd?.throttle } );
		f.update( dt, { forward: forward(), throttle: cmd?.throttle || 0, afterburner: !! cmd?.afterburner } );
		game._goal( { timeM: timeM0 + tOut( f.s ), spin } );
		minDist = Math.min( minDist, game.rel?.dist ?? Infinity );

	}
	if ( ! nearby ) assert.ok( jobs.includes( 'transfer' ) && jobs.includes( 'correct' ) );
	assert.ok( ap.arrived && game.mission.encounter && game.mission.done );
	assert.ok( minDist > target.radius && game.rel.dist < captureRadius( target ) );
	assert.equal( f.state, 'flying' );
	const period = 2 * Math.PI * Math.sqrt( game.rel.dist ** 3 / model.bodies[ 0 ].mass );
	const end = f.s.tau + period;
	f.warp = 50;
	const frames = Math.ceil( period / ( 0.01 * f.timeRate * f.warp ) ) + 1;
	for ( let i = 0; i < frames && f.s.tau < end && f.state === 'flying'; i ++ ) f.update( 0.01 );
	assert.equal( f.state, 'flying', 'The unpowered ship must clear the target after orbit insertion.' );
	assert.ok( f.s.tau >= end );
	console.log( `PASS ${ target.name } ${ nearby ? 'near-side approach' : 'transfer and corrections' } and unpowered coast after insertion; surface clearance in M:`, ( minDist - target.radius ).toFixed( 3 ) );

}

const gaia = { index: 0, kind: 'planet', repo: { name: 'Gaia', stars: 1000 }, radius: 0.8, params: { orbitRadius: 65, orbitPhase: 1, orbitTilt: 0.1 } };
await transfer( gaia, 153 );
await transfer( gaia, 153, true );
// On this outer orbit a transfer aimed behind the planet hits its surface before the rendezvous.
await transfer( { index: 0, kind: 'planet', repo: { name: 'Iris', stars: 0 }, radius: 0.5, params: { orbitRadius: 819, orbitPhase: 1.77, orbitTilt: 0.21 } }, 0 );
