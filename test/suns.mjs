// The centre of every system ( seed.js centerOf, World.center ) and flight around a star. Plain node: node test/suns.mjs
//   centres    the home account keeps its hole; a stable 5 % of other accounts keep one ( a hash of the login, the same every run );
//              every other account has a star; a star's radius grows with followers and stays between its bounds, its light and
//              temperature grow with deployments ( dp, or the planets marked dep ); a hole's disk grows with followers
//   world      World builds each system with that centre: the star mode, the light ring on the star, rSurface for the flight
//   flight     in a star system the default orbit stays bound and clear of the star; a dive into the star ends at its surface
//              ( state lost, cause star, warning 'star' on the way ); the predicted path of a falling orbit ends at the surface
//              ( fate plunge ), and the autopilot transfer still reaches a planet
import * as K from '../src/physics/kerrCPU.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { centerOf, isHoleLogin, STAR_R, HOLE_SHARE } from '../src/data/seed.js';
import { World } from '../src/world/World.js';
import { indexGraph } from '../src/data/galaxy.js';
import { ShipFlight } from '../src/flight/ShipFlight.js';
import { trajectory, relativeTo } from '../src/flight/orbit/predict.js';
import { clone, frame, burn, relativeSpeed } from '../src/flight/orbit/sim.js';
import { solveTransfer, correction } from '../src/flight/orbit/transfer.js';
import { Autopilot } from '../src/flight/orbit/autopilot.js';
import { captureRadius, CAPTURE_SPEED, aimVelocityAt } from '../src/flight/orbit/bodies.js';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
let failed = 0;
const report = ( name, ok, extra ) => { console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( extra ? ' (' + extra + ')' : '' ) ); if ( ! ok ) failed ++; };
const mono = ( xs ) => xs.every( ( x, i ) => i === 0 || x >= xs[ i - 1 ] );

// ---- centres
let seed = 7;
const rnd = () => ( seed = ( Math.imul( seed, 1664525 ) + 1013904223 ) >>> 0 ) / 4294967296;
const logins = Array.from( { length: 40000 }, ( _, i ) => 'user' + Math.floor( rnd() * 1e9 ).toString( 36 ) + '-' + i );
const holes = logins.filter( isHoleLogin ).length / logins.length;
report( 'about 5 % of systems keep a black hole', Math.abs( holes - HOLE_SHARE ) < 0.004, `${ ( 100 * holes ).toFixed( 2 ) } % of ${ logins.length }` );
report( 'the same answer every time', logins.slice( 0, 2000 ).every( ( l ) => isHoleLogin( l ) === isHoleLogin( l ) && centerOf( l, { fw: 3 } ).kind === centerOf( l, { fw: 900, dp: 4 } ).kind ) );
const home = centerOf( 'Ramnet-Lab', { fw: 7 } );
report( 'Ramnet-Lab is a hole, as today', home.kind === 'hole' && home.home && home.diskOut === 22 && home.lum === 1 );
const star = logins.find( ( l ) => ! isHoleLogin( l ) ), hole = logins.find( isHoleLogin );
const FW = [ 0, 1, 10, 100, 1000, 10000, 100000, 300000, 3e6 ];
const radii = FW.map( ( fw ) => centerOf( star, { fw } ).radius );
report( 'star size grows with followers, within bounds', mono( radii ) && radii[ 0 ] === STAR_R[ 0 ] && radii.at( - 1 ) === STAR_R[ 1 ] && radii[ 4 ] > radii[ 2 ], radii.map( ( r ) => r.toFixed( 2 ) ).join( ' ' ) );
const DP = [ 0, 1, 2, 5, 10, 30, 60, 500 ];
const lums = DP.map( ( dp ) => centerOf( star, { fw: 50, dp } ).lum ), temps = DP.map( ( dp ) => centerOf( star, { fw: 50, dp } ).temp );
report( 'star brightness and temperature grow with deployments', mono( lums ) && mono( temps ) && lums.at( - 1 ) > 3 * lums[ 0 ], `lum ${ lums.map( ( v ) => v.toFixed( 2 ) ).join( ' ' ) }, T ${ temps.map( Math.round ).join( ' ' ) }` );
const unknown = centerOf( star, { fw: 50 } );
report( 'no deployment count: a modest default', unknown.dp === null && unknown.lum === 1 && unknown.temp > temps[ 0 ] && unknown.temp < temps.at( - 1 ) );
const viaRepos = centerOf( star, { fw: 50 }, [ { dep: 1 }, { dep: 0 }, { dep: 1 }, {} ] );
report( 'deployed repos counted from the planets when dp is missing', viaRepos.dp === 2 );
const disks = FW.map( ( fw ) => centerOf( hole, { fw } ).diskOut ), dl = DP.map( ( dp ) => centerOf( hole, { fw: 50, dp } ).lum );
report( 'a hole\'s disk grows with followers, its light with deployments', mono( disks ) && disks[ 0 ] >= 14 && disks.at( - 1 ) <= 30 && mono( dl ), `disk ${ disks.map( ( v ) => v.toFixed( 1 ) ).join( ' ' ) }` );

// ---- World
const graph = JSON.parse( await readFile( join( root, 'public/data/graph.json' ), 'utf8' ) );
const snap = JSON.parse( await readFile( join( root, 'public/data/home.json' ), 'utf8' ) );
const galaxy = indexGraph( graph );
const params = new Map();
const trace = { params: { set: ( k, v ) => params.set( k, v ), get: ( k ) => params.get( k ) }, bodyBuffer: { write() {} } };
const starfield = { seed: 1, setSeed() {} };
const world = new World( { trace, starfield, home: { account: snap.account, repos: snap.repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) ) }, galaxy } );
report( 'World: home is the hole', world.center.kind === 'hole' && params.get( 'starMode' ) === 0 && ! K.cpuParams.rSurface );
const starLogin = [ ...galaxy.accounts.keys() ].find( ( l ) => l !== 'Ramnet-Lab' && ! isHoleLogin( l ) && galaxy.system( l ).planets.length > 3 );
world.setSystem( starLogin );
world.update( 0, 10 );
const minOrbit = Math.min( ...world.bodies.filter( ( b ) => b.kind !== 'moon' ).map( ( b ) => b.position.length() - ( b.reach ?? b.radius ) ) );
report( 'World: a star system', world.center.kind === 'star' && params.get( 'starMode' ) === 1 && K.shipParams.rSurface === world.center.radius && minOrbit > world.center.radius + 1, `${ starLogin } R ${ world.center.radius.toFixed( 2 ) }, nearest body surface ${ minOrbit.toFixed( 2 ) } M` );
const lp = params.get( 'lightPos' );
let lr = 0;
for ( let i = 0; i < lp.length; i += 4 ) lr = Math.max( lr, Math.hypot( lp[ i ], lp[ i + 1 ], lp[ i + 2 ] ) );
report( 'World: the lights sit inside the star', lr < world.center.radius, lr.toFixed( 2 ) );
const holeLogin = [ ...galaxy.accounts.keys() ].find( ( l ) => l !== 'Ramnet-Lab' && isHoleLogin( l ) && galaxy.system( l ).planets.length > 3 );
world.setSystem( holeLogin );
report( 'World: a 5 % hole system', world.center.kind === 'hole' && params.get( 'starMode' ) === 0 && K.cpuParams.rDiskOut === world.center.diskOut && ! K.shipParams.rSurface, `${ holeLogin } disk ${ world.center.diskOut.toFixed( 1 ) }` );
world.setSystem( 'Ramnet-Lab' );
report( 'World: back home, the disk is 22 M again', K.cpuParams.rDiskOut === 22 && ! K.shipParams.rSurface );

// ---- flight around a star
world.setSystem( starLogin );
const RS = world.center.radius, SPIN = K.cpuParams.spin;
{

	const f = new ShipFlight( {} );
	let rMin = Infinity;
	for ( let i = 0; i < 4000; i ++ ) { f.update( 0.02, {} ); rMin = Math.min( rMin, f.radiusM ); }
	report( 'flight: the start orbit stays bound and clear of the star', f.state === 'flying' && rMin > 30, `r ${ rMin.toFixed( 2 ) } .. ${ f.radiusM.toFixed( 2 ) }` );

}

{

	const f = new ShipFlight( {} );
	f.setPose( { world: [ 0, 0, 20 ], beta: 0, dir: [ 0, 0, - 1 ] } );
	let warned = false, rMin = Infinity, i = 0;
	for ( ; i < 3000 && f.state === 'flying'; i ++ ) { f.update( 0.02, { forward: [ 0, 0, - 1 ], throttle: 1 } ); warned ||= f.warn === 'star'; rMin = Math.min( rMin, f.radiusM ); }
	report( 'flight: a dive into the star ends at its surface', f.state === 'lost' && f.lostCause === 'star' && warned && rMin > RS * 0.97, `${ f.state } ${ f.lostCause } after ${ ( i * 0.02 ).toFixed( 1 ) } s, r min ${ rMin.toFixed( 3 ) } vs R ${ RS.toFixed( 3 ) }` );
	f.respawn();
	report( 'flight: respawn clears it', f.state === 'flying' && f.lostCause === null );

}

{

	const f = new ShipFlight( {} );
	const fr = frame( f.s );
	const s = clone( f.s ); burn( s, fr.pro.map( ( x ) => - x ), 0.14 );
	const tp = trajectory( s, {} );
	report( 'predict: a retrograde kick hits the star', tp.fate === 'plunge' && tp.rMin >= RS * 0.97, `${ tp.fate }, r min ${ tp.rMin.toFixed( 2 ) }` );
	const tr = trajectory( clone( f.s ), {} );
	report( 'predict: the start orbit is a near-circle', tr.fate === 'orbit' && tr.ecc < 0.05, `e ${ tr.ecc.toFixed( 3 ) }` );

}

{

	const tgt = { kind: 'planet', name: 'inner', radius: 1, orbitRadius: 20, orbitPhase: 2, orbitTilt: 0.3 };
	const f = new ShipFlight( {} );
	const ap = new Autopilot( { solve: async ( type, args ) => type === 'transfer' ? solveTransfer( args ) : correction( args ), timeRate: 10 } );
	ap.startTransfer( tgt );
	let timeM = 0, nose = [ 0, 0, - 1 ], rMin = Infinity;
	const dt = 1 / 20;
	for ( let i = 0; i < 20 * 60 * 10 && ap.active; i ++ ) {

		const cmd = ap.update( { flight: f, timeM, spin: SPIN, nose, dt } );
		await null;
		if ( cmd && cmd.aim ) nose = cmd.aim;
		f.update( dt, { forward: nose, throttle: cmd ? cmd.throttle : 0, afterburner: cmd ? cmd.afterburner : false } );
		timeM += dt * 10 * f.dtdtau;
		rMin = Math.min( rMin, f.radiusM );
		if ( i % 200 === 0 ) await new Promise( ( r ) => setTimeout( r, 0 ) );

	}

	const r = relativeTo( f.s, tgt, timeM, SPIN );
	r.speedAim = relativeSpeed( r.ob, aimVelocityAt( tgt, timeM, SPIN ) );
	report( 'autopilot: a transfer in a star system reaches its planet', ap.phase === 'done' && r.dist < captureRadius( tgt ) && Math.min( r.speed, r.speedAim ) < CAPTURE_SPEED && rMin > RS, `${ ap.phase } dist ${ r.dist.toFixed( 2 ) }, ${ ( f.s.tau / 10 ).toFixed( 0 ) } s, r min ${ rMin.toFixed( 2 ) }` );

}

console.log( failed ? `\n${ failed } failed` : '\nall passed' );
process.exit( failed ? 1 : 0 );
