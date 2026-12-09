// The geometric orbit layout and time warp. Plain node: node test/orbits.mjs [quick]
//   spacing    every system's planets sit on a geometric ladder ( each orbit 1.4 - 1.8 x the one inside it ), the innermost clear of
//              the centre ( a hole's ISCO and photon orbit, a star's surface ), the forks beyond the planets and the wormholes beyond
//              everything; the World places them there; the opening scene starts well outside the home system
//   periods    a planet's model rate ( World, bodies.js ) matches the ship integrator's circular orbit at that radius
//   warp       the levels and the caps near events; a coast under warp x100 and x1000 follows the predicted path
//   transfer   from the start orbit the autopilot, flown with auto-warp, reaches home planets near and far ( arrival times printed,
//              in world seconds and in wall seconds at the warp it ran )
import * as K from '../src/physics/kerrCPU.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { orbitLayout, centerOf, ORBIT_Q, R_INNER, prologueParams } from '../src/data/seed.js';
import { World } from '../src/world/World.js';
import { indexGraph } from '../src/data/galaxy.js';
import { ShipFlight, WARP_LEVELS, PHYSICS_WARP } from '../src/flight/ShipFlight.js';
import { trajectory, relativeTo } from '../src/flight/orbit/predict.js';
import { clone, coastTo, worldPos, relativeSpeed } from '../src/flight/orbit/sim.js';
import { solveTransfer, correction } from '../src/flight/orbit/transfer.js';
import { Autopilot } from '../src/flight/orbit/autopilot.js';
import { captureRadius, CAPTURE_SPEED, aimVelocityAt, bodyDesc, bodyPositionAt, bodyPeriod } from '../src/flight/orbit/bodies.js';
import { warpFor, capFor, LOOK_S } from '../src/flight/orbit/warp.js';
import { zamoOrbitalSpeed } from '../src/physics/orbits.js';

const quick = process.argv.includes( 'quick' );
const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
let failed = 0;
const report = ( name, ok, extra ) => { console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( extra ? ' (' + extra + ')' : '' ) ); if ( ! ok ) failed ++; };

// ---- spacing
const graph = JSON.parse( await readFile( join( root, 'public/data/graph.json' ), 'utf8' ) );
const snap = JSON.parse( await readFile( join( root, 'public/data/home.json' ), 'utf8' ) );
const galaxy = indexGraph( graph );
let worst = [ Infinity, 0 ], innerOk = true, orderOk = true, maxOuter = 0, maxWorm = 0;
for ( const login of galaxy.accounts.keys() ) {

	const c = centerOf( login, galaxy.accounts.get( login ) );
	const n = login === 'Ramnet-Lab' ? 15 : 16, nf = login === 'Ramnet-Lab' ? 15 : 0;
	const L = orbitLayout( login, n, nf, c );
	for ( let i = 1; i < n; i ++ ) { const q = L.planets[ i ] / L.planets[ i - 1 ]; worst = [ Math.min( worst[ 0 ], q ), Math.max( worst[ 1 ], q ) ]; }
	const rMin = c.kind === 'star' ? Math.max( R_INNER, 2 * c.radius + 2 ) : R_INNER;
	innerOk &&= L.planets[ 0 ] >= rMin && L.planets[ 0 ] > c.radius + 6;
	orderOk &&= ( ! nf || L.forks[ 0 ] > 1.2 * L.planets.at( - 1 ) ) && L.wormholes[ 0 ] > 1.3 * L.outer;
	maxOuter = Math.max( maxOuter, L.outer ); maxWorm = Math.max( maxWorm, L.wormholes[ 1 ] );

}

report( 'each orbit 1.4 - 1.8 x the one inside it', worst[ 0 ] >= ORBIT_Q[ 0 ] - 1e-9 && worst[ 1 ] <= ORBIT_Q[ 1 ] + 1e-9, `ratios ${ worst[ 0 ].toFixed( 3 ) } .. ${ worst[ 1 ].toFixed( 3 ) } over ${ galaxy.accounts.size } systems` );
report( 'the innermost orbit clears the centre', innerOk, `holes from ${ R_INNER } M ( ISCO <= 9 M ), stars from 2 R + 2` );
report( 'forks beyond the planets, wormholes beyond everything', orderOk, `outermost orbit up to ${ maxOuter.toFixed( 0 ) } M, wormholes up to ${ maxWorm.toFixed( 0 ) } M` );
report( 'the same layout every time', JSON.stringify( orbitLayout( 'torvalds', 16 ) ) === JSON.stringify( orbitLayout( 'torvalds', 16 ) ) );
const many = orbitLayout( 'someone', 24 );
report( 'a system of 24 planets stays under 16000 M', many.planets.at( - 1 ) <= 16000 * 1.001, `${ many.planets.at( - 1 ).toFixed( 0 ) } M, ratio ${ many.ratio.toFixed( 3 ) }` );

const params = new Map();
const trace = { params: { set: ( k, v ) => params.set( k, v ), get: ( k ) => params.get( k ) }, bodyBuffer: { write() {} } };
const world = new World( { trace, starfield: { seed: 1, setSeed() {} }, home: { account: snap.account, repos: snap.repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) ) }, galaxy } );
const homeL = world.layout;
const placed = world.bodies.filter( ( b ) => b.kind === 'planet' ).map( ( b ) => b.params.orbitRadius );
report( 'World places the home planets on the ladder', placed.every( ( r, i ) => Math.abs( r - homeL.planets[ i ] ) < 1e-9 ) && world.bodies.filter( ( b ) => b.kind === 'wormhole' ).every( ( b ) => b.params.orbitRadius >= homeL.wormholes[ 0 ] - 1e-9 ), `${ placed.length } planets ${ placed[ 0 ].toFixed( 1 ) } .. ${ placed.at( - 1 ).toFixed( 0 ) } M, forks to ${ homeL.forks.at( - 1 ).toFixed( 0 ) }, wormholes ${ homeL.wormholes.map( ( r ) => r.toFixed( 0 ) ).join( ' .. ' ) } M` );
const P = prologueParams();
const pr = [ P.camera, P.giant.position, P.wormhole.position ].map( ( p ) => Math.hypot( ...p ) );
report( 'the opening starts well outside the home system', Math.min( ...pr ) > 1.5 * homeL.wormholes[ 1 ], `opening at ${ Math.min( ...pr ).toFixed( 0 ) } .. ${ Math.max( ...pr ).toFixed( 0 ) } M, home wormholes to ${ homeL.wormholes[ 1 ].toFixed( 0 ) } M` );

// ---- periods: a ship on the circular orbit of a far planet keeps pace with it
world.setSystem( 'Ramnet-Lab' );
const SPIN = K.cpuParams.spin;
for ( const k of [ 4, 9, 13 ] ) {

	const d = bodyDesc( world, world.bodies.findIndex( ( b ) => b.kind === 'planet' && b.params.orbitRadius === homeL.planets[ k ] ), 'p' );
	const r = d.orbitRadius;
	const f = new ShipFlight( {} );
	const T = bodyPeriod( d, SPIN );
	f.setPose( { world: [ r, 0, 0 ], beta: zamoOrbitalSpeed( r, SPIN ), dir: [ 0, 0, - 1 ] } );
	// the flight on the rails over a quarter of the model's period at warp 1000: the angle it sweeps against the model's
	f.warp = 1000;
	let frames = 0;
	const p0 = worldPos( f.s ), a0 = Math.atan2( - p0[ 2 ], p0[ 0 ] );
	while ( frames < 200000 && f.outsideClock * 10 < T / 4 ) { f.update( 1 / 60, {} ); frames ++; }
	const pw = worldPos( f.s );
	const swept = ( ( Math.atan2( - pw[ 2 ], pw[ 0 ] ) - a0 ) + 4 * Math.PI ) % ( 2 * Math.PI );
	const want = 2 * Math.PI * f.outsideClock * 10 / T;
	const err = Math.abs( swept - want ) / want, dr = Math.abs( Math.hypot( ...pw ) - r ) / r;
	report( `period at r ${ r.toFixed( 0 ) } M matches the integrator`, err < 2e-3 && dr < 1e-3, `model period ${ T.toExponential( 3 ) } M; at warp 1000 the ship swept ${ swept.toFixed( 5 ) } rad vs ${ want.toFixed( 5 ) } ( ${ ( err * 100 ).toFixed( 3 ) } % ), r off ${ ( dr * 100 ).toFixed( 4 ) } %, ${ frames } frames` );

}

// ---- warp
report( 'warp levels', WARP_LEVELS.join( ' ' ) === '1 2 5 10 50 100 1000' && PHYSICS_WARP === 4 && capFor( 0 ) === 1 && capFor( 3 * LOOK_S ) === 2 && capFor( 1e9 ) === 1000 );
{

	const f = new ShipFlight( {} );
	const base = { flight: f, timeRate: 10, autopilot: null };
	const ok = warpFor( { ...base, level: 100 } ) === 100 && warpFor( { ...base, level: 100, thrusting: true } ) === PHYSICS_WARP && warpFor( { ...base, level: 1000, nodeInS: 40 } ) === 10 && warpFor( { ...base, level: 1000, nodeInS: 1 } ) === 1 && warpFor( { ...base, level: 50, blocked: true } ) === 1 && warpFor( { ...base, auto: true, level: 1, nodeInS: 1e6 } ) === 1000 && warpFor( { ...base, auto: true, level: 2 } ) === 2;
	report( 'warp caps: thrust x4, near a node, blocked, auto', ok );

}

for ( const W of [ 100, 1000 ] ) {

	const f = new ShipFlight( {} );
	f.setPose( { world: [ 0, 0, 40 ], beta: 1.2 * zamoOrbitalSpeed( 40, SPIN ), dir: [ 1, 0.1, 0 ] } );
	const s0 = clone( f.s );
	f.warp = W;
	for ( let i = 0; i < 600; i ++ ) f.update( 1 / 60, {} );
	const s1 = clone( s0 );
	coastTo( s1, f.s.tau );
	const a = worldPos( s1 ), b = worldPos( f.s ), d = Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] );
	report( `a coast at warp x${ W } follows the prediction`, f.warpNow === W && d < 1e-3 * Math.hypot( ...a ), `${ ( f.s.tau - s0.tau ).toFixed( 0 ) } M of proper time in 10 s, off by ${ d.toExponential( 2 ) } M at r ${ Math.hypot( ...a ).toFixed( 0 ) }` );
	const g = new ShipFlight( {} );
	g.warp = W;
	g.update( 1 / 60, { forward: [ 0, 0, - 1 ], throttle: 1 } );
	report( `thrust holds warp x${ W } to x${ PHYSICS_WARP }`, g.warpNow === PHYSICS_WARP );

}

// ---- transfer with auto-warp
async function transferCase( d, label ) {

	const f = new ShipFlight( {} );
	const ap = new Autopilot( { solve: async ( type, args ) => type === 'transfer' ? solveTransfer( args ) : correction( args ), timeRate: 10 } );
	ap.startTransfer( d );
	let timeM = 0, nose = [ 0, 0, - 1 ], wall = 0, wMax = 1;
	const dt = 1 / 30;
	for ( let i = 0; i < 30 * 60 * 20 && ap.active; i ++ ) {

		const cmd = ap.update( { flight: f, timeM, spin: SPIN, nose, dt } );
		await null;
		if ( cmd && cmd.aim ) nose = cmd.aim;
		f.warp = warpFor( { flight: f, autopilot: ap, auto: true, level: 1, timeRate: 10, thrusting: !! ( cmd && cmd.throttle ) } );
		f.update( dt, { forward: nose, throttle: cmd ? cmd.throttle : 0, afterburner: cmd ? cmd.afterburner : false } );
		timeM += dt * 10 * f.warpNow * f.dtdtau;
		wall += dt;
		wMax = Math.max( wMax, f.warpNow );
		if ( i % 300 === 0 ) await new Promise( ( r ) => setTimeout( r, 0 ) );

	}

	const r = relativeTo( f.s, d, timeM, SPIN );
	r.speedAim = relativeSpeed( r.ob, aimVelocityAt( d, timeM, SPIN ) );
	const ok = ap.phase === 'done' && r.dist < captureRadius( d ) && Math.min( r.speed, r.speedAim ) < CAPTURE_SPEED;
	report( `auto-warp transfer reaches ${ label } ( r ${ d.orbitRadius.toFixed( 0 ) } M )`, ok, `${ ap.phase } dist ${ r.dist.toFixed( 2 ) } / ${ captureRadius( d ).toFixed( 1 ) }, dv ${ f.dvTotal.toFixed( 3 ) } c, world ${ ( timeM / 10 ).toFixed( 0 ) } s, wall ${ wall.toFixed( 0 ) } s, top warp x${ wMax }` );

}

const homePlanet = ( k ) => bodyDesc( world, world.bodies.findIndex( ( b ) => b.kind === 'planet' && b.params.orbitRadius === homeL.planets[ k ] ), `planet ${ k + 1 }` );
for ( const k of quick ? [ 1, 6 ] : [ 0, 2, 6, 10 ] ) await transferCase( homePlanet( k ), `home planet ${ k + 1 }` );

console.log( failed ? `\n${ failed } failed` : '\nall passed' );
process.exit( failed ? 1 : 0 );
