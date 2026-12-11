// The flight with navigation idle is the recorded one: the scripted flight of test/nav_scenario.js, run on the current ShipFlight, equals
// test/fixtures/nav_golden.json bit for bit. Usage: node test/nav_golden.mjs ( --write records a new golden, only when the flight model
// itself changed on purpose ). In node, as the golden was: Chrome's math library differs in the last digits, so test/nav.js checks it to 1e-7.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { runScenario } from './nav_scenario.js';

const file = fileURLToPath( new URL( './fixtures/nav_golden.json', import.meta.url ) );
const out = runScenario( ShipFlight );
if ( process.argv.includes( '--write' ) ) { fs.writeFileSync( file, JSON.stringify( out ) ); console.log( `wrote ${ out.length } samples` ); process.exit( 0 ); }
const golden = JSON.parse( fs.readFileSync( file, 'utf8' ) );
let bad = 0;
out.forEach( ( row, i ) => row.forEach( ( v, j ) => { if ( ! Object.is( v, golden[ i ] && golden[ i ][ j ] ) ) bad ++; } ) );
const ok = out.length === golden.length && bad === 0;
console.log( `${ ok ? 'PASS' : 'FAIL' } navigation idle is bit-identical to nav_golden.json: ${ out.length } samples, ${ bad } differing values` );
process.exit( ok ? 0 : 1 );
