// The flight with navigation idle is the recorded one: the scripted flight of test/nav_scenario.js, run on the current ShipFlight, equals
// test/fixtures/nav_golden.json bit for bit. Usage: node test/nav_golden.mjs ( --write records a new golden, only when the flight model
// itself changed on purpose ). In node, as the golden was: Chrome's math library differs in the last digits, so test/nav.js checks it to 1e-7.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { runScenario } from './nav_scenario.js';
import assert from 'node:assert/strict';
import { setSpinCPU } from '../src/physics/kerrCPU.js';
import { PlanetField } from '../src/nav/field.js';
import { predict, STRIDE } from '../src/nav/predict.js';
import { predict as orbitPredict } from '../src/flight/orbit/predict.js';

const file = fileURLToPath( new URL( './fixtures/nav_golden.json', import.meta.url ) );
const out = runScenario( ShipFlight );
if ( process.argv.includes( '--write' ) ) { fs.writeFileSync( file, JSON.stringify( out ) ); console.log( `wrote ${ out.length } samples` ); process.exit( 0 ); }
const golden = JSON.parse( fs.readFileSync( file, 'utf8' ) );
let bad = 0;
out.forEach( ( row, i ) => row.forEach( ( v, j ) => { if ( ! Object.is( v, golden[ i ] && golden[ i ][ j ] ) ) bad ++; } ) );
const ok = out.length === golden.length && bad === 0;
console.log( `${ ok ? 'PASS' : 'FAIL' } navigation idle is bit-identical to nav_golden.json: ${ out.length } samples, ${ bad } differing values` );
assert.ok( ok );

// A moving planet of 0.0002 M, with a 0.4 M radius. Start off its orbital plane, 813 M into
// the world's clock. These are the warp-1 world positions every 40 M of ship proper time.
const flyby = [
	[ 173.254837841, 4.646551388, - 34.375328119 ],
	[ 174.280923223, 4.926262362, - 37.289521613 ],
	[ 175.316779742, 5.148564577, - 40.194752032 ],
	[ 176.302978331, 5.184405111, - 43.096174468 ],
	[ 177.160025147, 5.148916959, - 45.989420436 ],
	[ 177.937637355, 5.104998033, - 48.871087097 ],
];
const spin = 0.94, timeM0 = 813;
setSpinCPU( spin );
const model = { spin, bodies: [ { name: 'Kepler', r: 180, radius: 0.4, phase: - 0.16, omega: 1 / ( 180 ** 1.5 + spin ), tilt: 0.1, frame: 3, mass: 2e-4 } ] };
const field = new PlanetField( model );
const centre = field.position( 0, timeM0, [] ), v = field.velocity( 0, timeM0, [] );
const dir = [ v[ 0 ] + 0.04, v[ 1 ], v[ 2 ] ];
const pose = { world: [ centre[ 0 ] - 5, centre[ 1 ] + 1.2, centre[ 2 ] ], dir, beta: Math.hypot( ...dir ) };
const flight = new ShipFlight( { field } ), rails = new ShipFlight( { field: new PlanetField( model ) } ), off = new ShipFlight();
for ( const f of [ flight, rails, off ] ) { f.setPose( pose ); f.syncWorldTime( timeM0 ); }
rails.warp = 50;

const nav = predict( { state: flight.s, model, spin, timeOffset: flight.timeOffset, steps: 2200 } );
const orbit = orbitPredict( { state: flight.s, model, spin, timeM0 } ).base;
const path = [];
for ( let i = 0; i < nav.points.length; i += STRIDE ) {

	const [ x, y, z, slot, T, tau ] = nav.points.subarray( i, i + STRIDE );
	const origin = slot ? field.position( slot - 1, T, [] ) : [ 0, 0, 0 ];
	path.push( { tau, pos: [ x + origin[ 0 ], y + origin[ 1 ], z + origin[ 2 ] ] } );

}
const orbitPath = Array.from( orbit.tau, ( tau, i ) => ( { tau, pos: orbit.pts.subarray( 3 * i, 3 * i + 3 ) } ) );
const distance = ( a, b ) => Math.hypot( ...a.map( ( x, k ) => x - b[ k ] ) );
function positionAt( points, tau ) {

	const i = points.findIndex( ( p ) => p.tau >= tau );
	assert.ok( i > 0, 'Prediction must cover the whole pass.' );
	const a = points[ i - 1 ], b = points[ i ], w = ( tau - a.tau ) / ( b.tau - a.tau );
	return Array.from( a.pos, ( x, k ) => x + w * ( b.pos[ k ] - x ) );

}

let navError = 0, orbitError = 0, warpError = 0, closest = Infinity;
for ( let i = 1; i <= 2400; i ++ ) {

	flight.update( 0.01 ); off.update( 0.01 );
	closest = Math.min( closest, field.nearDist );
	if ( i % 50 !== 0 ) continue;
	rails.update( 0.01 );
	const tau = i / 10, p = flight.positionOut;
	if ( i % 400 === 0 ) assert.ok( distance( p, flyby[ i / 400 - 1 ] ) < 2e-7, 'Flyby golden at ' + tau );
	navError = Math.max( navError, distance( p, positionAt( path, tau ) ) );
	orbitError = Math.max( orbitError, distance( p, positionAt( orbitPath, tau ) ) );
	warpError = Math.max( warpError, distance( p, rails.positionOut ) );

}
// Coarse coasts split a changing force at different times, and the plotted positions are Float32.
// 0.002 M is half a percent of this planet's radius, against a deflection of more than 1 M.
assert.ok( closest > 0.4 && closest < 1.2 && distance( flight.positionOut, off.positionOut ) > 1 );
assert.equal( flight.state, 'flying' );
assert.equal( rails.warpNow, 50 );
assert.ok( Math.max( navError, orbitError, warpError ) < 0.002 );
console.log( `PASS gravity flyby golden; max position error in M: nav ${ navError.toPrecision( 3 ) }, orbit ${ orbitError.toPrecision( 3 ) }, warp 50 ${ warpError.toPrecision( 3 ) } (limit 0.002)` );
