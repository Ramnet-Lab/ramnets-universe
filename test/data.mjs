// Data layer checks, plain node. Run: node test/data.mjs
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { bodyParams, moonParams, planSystem, scoreArchetypes, ARCHETYPES } from '../src/data/seed.js';
import { indexGraph } from '../src/data/galaxy.js';

import { MILLER_REPO } from '../src/data/special.js';
import { World } from '../src/world/World.js';
import { EarthClock, formatTod } from '../src/flight/earthClock.js';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { circularClockRate } from '../src/physics/orbits.js';
import { circularOrbitState, cpuParams } from '../src/physics/kerrCPU.js';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const home = JSON.parse( await readFile( join( root, 'public/data/home.json' ), 'utf8' ) );
const graph = JSON.parse( await readFile( join( root, 'public/data/graph.json' ), 'utf8' ) );

let failed = 0;

function check( name, ok, extra ) {

	if ( ! ok ) failed ++;
	console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( extra ? ' (' + extra + ')' : '' ) );

}

const repos = home.repos;
const forks = repos.filter( ( r ) => r.fork );
const planets = repos.filter( ( r ) => ! r.fork );

check( 'home repo count is 30', repos.length === 30, String( repos.length ) );
check( 'planets + forks = total', planets.length + forks.length === repos.length, planets.length + ' + ' + forks.length );
check( 'sorted by pushed desc', repos.every( ( r, i ) => i === 0 || new Date( repos[ i - 1 ].pushed ) >= new Date( r.pushed ) ) );

const [ planPlanets, planForks ] = planSystem( planets, forks );
const pp = planets.map( ( r, i ) => bodyParams( r, i, 'planet', planets.length, planPlanets[ i ] ) );
const fp = forks.map( ( r, i ) => bodyParams( r, i, 'fork', forks.length, planForks[ i ] ) );

check( 'planet orbits on the ladder: from 14 M, each 1.4 - 1.8 x the last, under 16000 M', pp[ 0 ].orbitRadius >= 14 && pp.every( ( p, i ) => p.orbitRadius <= 16000 * 1.000001 && ( ! i || ( p.orbitRadius / pp[ i - 1 ].orbitRadius >= 1.4 - 1e-9 && p.orbitRadius / pp[ i - 1 ].orbitRadius <= 1.8 + 1e-9 ) ) ) );
check( 'fork orbits beyond the planets', fp.every( ( p ) => p.orbitRadius > 1.2 * pp[ pp.length - 1 ].orbitRadius ) );
check( 'bodies inside r 26 have |tilt| >= 0.18', pp.concat( fp ).every( ( p ) => p.orbitRadius >= 26 || Math.abs( p.orbitTilt ) >= 0.18 ) );
check( 'planets inside r 22 clear the disk by 3', pp.every( ( p ) => p.orbitRadius >= 22 || Math.abs( p.orbitRadius * Math.sin( p.orbitTilt ) ) >= 3 ) );
const count = ( list, a ) => list.filter( ( p ) => p.surface === a ).length;
const cap = ( n ) => Math.ceil( n / ARCHETYPES.length );
check( 'every body has a known archetype', pp.concat( fp ).every( ( p ) => ARCHETYPES.includes( p.surface ) ) );
check( 'forks are not all one look', new Set( fp.map( ( p ) => p.surface ) ).size >= 6, [ ...new Set( fp.map( ( p ) => p.surface ) ) ].join( ',' ) );
check( 'planets are not all one look', new Set( pp.map( ( p ) => p.surface ) ).size >= 8, [ ...new Set( pp.map( ( p ) => p.surface ) ) ].join( ',' ) );
check( 'at most ceil( n / 12 ) of one archetype per group', ARCHETYPES.every( ( a ) => count( pp, a ) <= cap( pp.length ) && count( fp, a ) <= cap( fp.length ) ) );
check( 'at most one terran in the system', count( pp, 'terran' ) + count( fp, 'terran' ) <= 1 );
const kw = ( name, description, language ) => scoreArchetypes( { name, description, language, topics: [] } );
const top = ( sc ) => Object.keys( sc ).sort( ( a, b ) => sc[ b ] - sc[ a ] )[ 0 ];
check( 'keywords pick the archetype', top( kw( 'PCAP_HELL', '' ) ) === 'lava' && top( kw( 'x', 'Terrain horizon analysis tool' ) ) === 'desert' && top( kw( 'KCX', 'Player-driven commodities exchange' ) ) === 'gas' && top( kw( 'x', 'SoTA open-source TTS' ) ) === 'iceGiant' && top( kw( 'x', 'Open source 3D printed Robotic Actuator' ) ) === 'barren' );
check( 'language is only the fallback', top( kw( 'zzz', '', 'Rust' ) ) === 'lava' && top( kw( 'forge-x', '', 'Python' ) ) === 'lava' );
check( 'rings only on gas and ice giants', pp.concat( fp ).every( ( p ) => ! p.ring || p.surface === 'gas' || p.surface === 'iceGiant' ) );
check( 'ring flags decode to radii in range', pp.concat( fp ).filter( ( p ) => p.ring ).every( ( p ) => ( p.flags & 1 ) === 1 && Math.abs( 1.4 + 0.4 * ( ( p.flags >> 1 ) & 15 ) / 15 - p.ringInner ) < 1e-9 && Math.abs( 2 + 0.6 * ( ( p.flags >> 5 ) & 15 ) / 15 - p.ringOuter ) < 1e-9 && p.ringInner >= 1.4 && p.ringInner <= 1.8 && p.ringOuter >= 2 && p.ringOuter <= 2.6 && Math.abs( p.reach - p.radius * p.ringOuter ) < 1e-9 ) );
const starred = { name: 'zz-gas', description: 'LLM model', stars: 1, language: 'Python' };
check( 'a starred giant has a ring', bodyParams( starred, 0, 'planet', 1, { surface: 'gas', hue: 0.5 } ).ring === true );
const hues = pp.map( ( p ) => p.hue );
check( 'palette positions are spread', hues.every( ( h, i ) => hues.every( ( g, j ) => i === j || Math.abs( h - g ) > 0.01 ) ) );
check( 'same archetype, different palette position', ARCHETYPES.every( ( a ) => { const h = pp.filter( ( p ) => p.surface === a ).map( ( p ) => p.hue ); return h.every( ( x, i ) => h.every( ( y, j ) => i === j || Math.min( Math.abs( x - y ), 1 - Math.abs( x - y ) ) >= 0.15 ) ); } ) );
check( 'seed and radius finite', pp.concat( fp ).every( ( p ) => Number.isFinite( p.seed ) && Number.isFinite( p.radius ) && p.radius > 0 ) );
check( 'phase and hue ranges', pp.concat( fp ).every( ( p ) => p.orbitPhase >= 0 && p.orbitPhase < Math.PI * 2 && p.hue >= 0 && p.hue < 1 ) );
check( 'planet radius in [0.45, 1.6]', pp.every( ( p ) => p.radius >= 0.45 && p.radius <= 1.6 ) );
check( 'fork radius in [0.25, 0.45]', fp.every( ( p ) => p.radius >= 0.25 && p.radius <= 0.45 ) );
check( 'deterministic', bodyParams( planets[ 0 ], 0, 'planet', planets.length ).seed === pp[ 0 ].seed );

const m = moonParams( 'main', 1, 1 );
check( 'moonParams shape', Number.isFinite( m.seed ) && m.radius >= 0.12 && m.radius <= 0.22 && Math.abs( m.orbitRadius - 2.9 ) < 1e-9 );

const g = indexGraph( graph );
const worldData = {
	trace: { params: new Map(), bodyBuffer: { write() {} } },
	starfield: { seed: 0, setSeed() {} }, galaxy: g,
	home: { ...home, repos: repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) ), specials: [ MILLER_REPO ] }
};
const world = new World( worldData );
const water = world.bodies.find( ( b ) => b.repo?.special );
check( 'Drowned-Hour has its fixed water surface and close orbit', water?.repo.name === 'Drowned-Hour' && water.params.surface === 'water' && water.params.orbitRadius === 2.05 && water.radius === 0.21 );
check( 'the extra world keeps repo counts, indices and default sizes intact', world.repoTotal === repos.length && world.bodies[ repos.length ] === water && pp.every( ( p, i ) => world.bodies[ i ].radius === p.radius && world.bodies[ i ].params.orbitRadius === p.orbitRadius ) );

const spin = cpuParams.spin, r = water.params.orbitRadius;
const initial = water.position.clone();
world.update( 0, Math.PI * ( r ** 1.5 + spin ) );
check( 'Drowned-Hour crosses half its orbit in half a Kerr period', water.position.clone().add( initial ).length() < 1e-10 );
const rate = circularClockRate( r, spin );
const start = new Date( 2026, 0, 1, 23, 59, 59 );
const clock = new EarthClock( start );
const flight = new ShipFlight( {} );
Object.assign( flight.s, circularOrbitState( r, spin ) ); // Start on the exact prograde orbit in the ship integrator's chart.
for ( let i = 0; i < 240; i ++ ) {

	flight.update( 1 / 240, {} );
	clock.advance( 1 / 240, flight.dtdtau );

}
const now = start.getTime() + 1000;
const earthElapsed = clock.earth( now ) - clock.ship( start );
check( 'one ship second near Drowned-Hour advances Earth by 3.13727 seconds', spin === 0.94 && Math.abs( rate - 0.31874807 ) < 1e-8 && Math.abs( rate * earthElapsed - 1 ) < 1e-5 && formatTod( clock.ship( now ) ) === '1d 00:00:00', earthElapsed.toFixed( 6 ) );
const lead = clock.lead;
flight.respawn();
clock.advance( 1, 1 );
check( 'leaving the orbit keeps the accumulated lead', Math.abs( clock.earth( now + 1000 ) - clock.ship( now + 1000 ) - lead ) < 1e-9 );
clock.advance( 1, 2, 5 );
check( 'time warp scales both clocks and keeps the dilation ratio', clock.warpLead === 4 && Math.abs( clock.lead - lead - 5 ) < 1e-9 && clock.ratio === 2 );

const real = new World( { ...worldData, realScale: true } );
const sized = real.bodies.filter( ( b ) => b.repo && ! b.repo.special );
const rocky = sized.filter( ( b ) => b.kind === 'planet' && b.params.cls === 'rocky' ).map( ( b ) => b.params.earthRadii );
check( 'real scale covers rocky worlds, ice giants and gas giants', Math.abs( Math.min( ...rocky ) - 0.4 ) < 1e-9 && Math.abs( Math.max( ...rocky ) - 1.6 ) < 1e-9 && sized.some( ( b ) => b.params.cls === 'gas' && b.params.earthRadii >= 9 && b.params.earthRadii <= 10 ) && sized.some( ( b ) => b.params.cls === 'ice' && b.params.earthRadii >= 3.5 && b.params.earthRadii <= 4 ) );
check( 'adjacent real-scale orbits clear both surfaces and rings', sized.every( ( b, i ) => sized.slice( i + 1 ).every( ( q ) => Math.abs( b.params.orbitRadius - q.params.orbitRadius ) > b.reach + q.reach ) ) );
real.setSystem( 'torvalds' );
check( 'the water world belongs only to the home system', ! real.bodies.some( ( b ) => b.repo?.special ) && real.setSystem( 'Ramnet-Lab' ) && real.bodies.filter( ( b ) => b.repo?.special ).length === 1 );

check( 'graph accounts > 1000', g.accounts.size > 1000, String( g.accounts.size ) );
check( 'communities indexed', g.communities.size > 0, String( g.communities.size ) );

const sys = g.system( 'Ramnet-Lab' );
check( 'system(Ramnet-Lab) has planets', sys && sys.planets.length > 0, sys ? String( sys.planets.length ) : '' );
check( 'system(Ramnet-Lab) has wormholes', sys && sys.wormholes.length > 0 && sys.wormholes.length <= 8, sys ? String( sys.wormholes.length ) : '' );
check( 'planets carry starred and moons', sys && sys.planets.every( ( p ) => typeof p.starred === 'boolean' && Array.isArray( p.moons ) ) );
check( 'wormholes sorted by followers', sys && sys.wormholes.every( ( l, i ) => i === 0 || g.accounts.get( sys.wormholes[ i - 1 ] ).fw >= g.accounts.get( l ).fw ) );
check( 'uncharted capped at 4', sys && sys.uncharted.length <= 4 );
check( 'system(unknown) is null', g.system( 'no-such-login-xyz' ) === null );

const hits = g.search( 'ramnet' );
check( 'search finds Ramnet-Lab first, max 20', hits.length > 0 && hits.length <= 20 && hits[ 0 ].login === 'Ramnet-Lab' );

process.exit( failed ? 1 : 0 );
