// The opening scene, run by test/run.mjs ( node test/run.mjs prologue ). Each case boots the real app in a frame:
//   explore    the opening's own body set far out, the light boost, the drift, the dive, the arrival at the home start pose
//   cockpit    the same in the first-person view: the craft follows the script, the flight model is respawned at home
//   skip       Esc during the drift lands home at once
//   embed      this page plays the host: nothing plays before ramnet:resume, then start / dive or ramnet:skip / done and
//              ramnet:arrived; a pick on an opening body posts no host card; ?prologue=0 answers done right after ready
const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const HOME = 'Ramnet-Lab';

function boot( src ) {

	const fr = document.createElement( 'iframe' );
	fr.allow = 'autoplay';
	fr.src = src;
	document.body.appendChild( fr );
	return fr;

}

// the closest the camera ( or craft ) comes to the giant's surface and to its moons, sampled every 50 ms until fn() holds
async function watchPath( app, eye, done, ms ) {

	const P = app.world.prologue;
	const G = P.giant.position;
	let minGiant = Infinity, minMoon = Infinity, steps = 0;
	const fpsSamples = [];
	const t0 = performance.now();
	let f0 = app.engine.frame;
	while ( ! done() && performance.now() - t0 < ms ) {

		if ( app.world.isPrologue ) {

			const p = eye();
			minGiant = Math.min( minGiant, Math.hypot( p.x - G[ 0 ], p.y - G[ 1 ], p.z - G[ 2 ] ) - P.giant.radius );
			for ( const b of app.world.bodies ) if ( b.kind === 'moon' ) minMoon = Math.min( minMoon, b.position.distanceTo( p ) - b.radius );

		}

		steps ++;
		await wait( 50 );
		if ( steps % 20 === 0 ) { const f1 = app.engine.frame; fpsSamples.push( ( f1 - f0 ) ); f0 = f1; }

	}

	return { minGiant, minMoon, fps: fpsSamples.length ? fpsSamples.reduce( ( a, b ) => a + b, 0 ) / fpsSamples.length : 0 };

}

async function explore() {

	const fr = boot( '/index.html?mode=explore&scale=0.5&dpr=1' );
	const app = await until( () => fr.contentWindow.__app && fr.contentWindow.__app.engine.frame > 2 && fr.contentWindow.__app );
	if ( ! app ) throw new Error( 'explore: app did not start' );
	const w = app.world;
	check( 'explore: opens in the opening scene', w.isPrologue && w.login !== HOME, `login ${ w.login }, phase ${ app.prologuePhase }` );
	const kinds = w.bodies.map( ( b ) => b.kind ).join( ',' );
	check( 'explore: its own body set ( giant, wormhole home, two moons, no home planets )', kinds === 'prologue,wormhole,moon,moon' && w.bodies[ 1 ].login === HOME, kinds );
	const prm = app.trace.params.fields;
	check( 'explore: broad phase spans only the far shell', prm.bodyRMin.value > 80000 && prm.bodyRMax.value < 120000, `r ${ prm.bodyRMin.value.toFixed( 0 ) } .. ${ prm.bodyRMax.value.toFixed( 0 ) }` );
	// irradiance at the giant's centre from the 16 disk lights: like a planet at r = 16 ( 2200 / 256 = 8.6 )
	const lp = prm.lightPos.value, lc = prm.lightCol.value, G = w.prologue.giant.position;
	let irr = 0;
	for ( let k = 0; k < 16; k ++ ) {

		const get = ( a, i ) => ( a[ k ] && a[ k ].x !== undefined ? [ a[ k ].x, a[ k ].y, a[ k ].z ][ i ] : a[ k * 4 + i ] );
		const d2 = ( get( lp, 0 ) - G[ 0 ] ) ** 2 + ( get( lp, 1 ) - G[ 1 ] ) ** 2 + ( get( lp, 2 ) - G[ 2 ] ) ** 2;
		irr += ( get( lc, 0 ) + get( lc, 1 ) + get( lc, 2 ) ) / 3 / d2;

	}
	check( 'explore: the disk light is boosted to reach the giant', irr > 2 && irr < 12, `mean irradiance ${ irr.toFixed( 2 ) } ( a planet at r 16: about 8.6 )` );
	check( 'explore: skip button shown', ! app.ui.$.skip.hidden, `hidden ${ app.ui.$.skip.hidden }` );
	await until( () => app.prologuePhase === 'drift', 30000 );
	check( 'explore: the drift starts at the reveal', app.prologuePhase === 'drift', `phase ${ app.prologuePhase }, revealed ${ app.revealed }` );
	const c0 = app.camera.position.clone();
	const worm = w.bodies[ 1 ].position.clone();
	const d0 = c0.distanceTo( worm );
	await wait( 4000 );
	const d1 = app.camera.position.distanceTo( worm );
	check( 'explore: the camera drifts toward the wormhole', d1 < d0 - 2, `distance ${ d0.toFixed( 1 ) } -> ${ d1.toFixed( 1 ) }` );
	const path = await watchPath( app, () => app.camera.position, () => ! app._prologue, 60000 );
	check( 'explore: the path keeps clear of the giant and the moons', path.minGiant > 20 && path.minMoon > 20, `closest: giant surface ${ path.minGiant.toFixed( 1 ) } M, moon ${ path.minMoon.toFixed( 1 ) } M` );
	check( 'explore: frames keep coming during the opening', path.fps > 5, `about ${ path.fps.toFixed( 0 ) } frames per s headless, gpu ${ ( app.gpuMs ?? 0 ).toFixed( 1 ) } ms` );
	check( 'explore: arrives home through the usual dive', ! app._prologue && w.login === HOME && ! w.isPrologue && app.travelPhases.join( ',' ) === 'dive,throat,emerge,done', `login ${ w.login }, phases ${ app.travelPhases.join( ',' ) }` );
	await wait( 200 ); // input.enabled follows on the next frame
	const p = app.camera.position;
	check( 'explore: at the home start pose', Math.abs( p.x ) < 0.01 && Math.abs( p.y - 6 ) < 0.01 && Math.abs( p.z - 38 ) < 0.01 && app.mode === 'explore', `camera ${ p.x.toFixed( 2 ) }, ${ p.y.toFixed( 2 ) }, ${ p.z.toFixed( 2 ) }` );
	check( 'explore: home bodies back, skip hidden, input on', w.bodies.some( ( b ) => b.kind === 'planet' ) && app.ui.$.skip.hidden && app.input.enabled, `bodies ${ w.bodies.length }, skip hidden ${ app.ui.$.skip.hidden }, input ${ app.input.enabled }` );
	check( 'explore: no jump logged for the opening', app._jumps.length === 0, `jumps ${ app._jumps.join( ';' ) }` );
	fr.remove();

}

async function cockpit() {

	const fr = boot( '/index.html?mode=cockpit&scale=0.5&dpr=1' );
	const app = await until( () => fr.contentWindow.__app && fr.contentWindow.__app.engine.frame > 2 && fr.contentWindow.__app );
	if ( ! app ) throw new Error( 'cockpit: app did not start' );
	await until( () => app.prologuePhase === 'drift', 30000 );
	const P = app.world.prologue;
	const c = P.camera;
	const s0 = app.ship.position;
	check( 'cockpit: the craft starts at the opening pose', app.mode === 'cockpit' && Math.hypot( s0.x - c[ 0 ], s0.y - c[ 1 ], s0.z - c[ 2 ] ) < 30, `mode ${ app.mode }, craft r ${ s0.length().toFixed( 0 ) }` );
	check( 'cockpit: the flight model is far out and at rest', app.flight.radiusM > 1400 && app.flight.speedC < 0.01 && app.flight.state === 'flying', `r ${ app.flight.radiusM.toFixed( 0 ) }, speed ${ app.flight.speedC.toFixed( 3 ) }c, ${ app.flight.state }` );
	const t = app.flight.tetradAt( [ s0.x, s0.y, s0.z ] );
	const finite = t && [ t.e0, t.e1, t.e2, t.e3 ].every( ( v ) => v && Array.from( v ).every( Number.isFinite ) );
	check( 'cockpit: the camera tetrad is finite far out', finite, finite ? 'ok' : JSON.stringify( t ) );
	const path = await watchPath( app, () => app.ship.position, () => ! app._prologue, 60000 );
	check( 'cockpit: the craft keeps clear of the giant and the moons', path.minGiant > 20 && path.minMoon > 20, `closest: giant surface ${ path.minGiant.toFixed( 1 ) } M, moon ${ path.minMoon.toFixed( 1 ) } M` );
	const p = app.ship.position;
	check( 'cockpit: arrives home in the cockpit at the start pose', app.world.login === HOME && app.mode === 'cockpit' && Math.abs( p.z - 40 ) < 0.01 && Math.abs( p.y - 4 ) < 0.01, `login ${ app.world.login }, mode ${ app.mode }, craft ${ p.x.toFixed( 2 ) }, ${ p.y.toFixed( 2 ) }, ${ p.z.toFixed( 2 ) }` );
	await wait( 1000 );
	const f = app.flight;
	check( 'cockpit: the flight model flies again from the home start', f.state === 'flying' && Math.abs( f.radiusM - 40.2 ) < 2 && Math.hypot( f.positionOut[ 0 ] - p.x, f.positionOut[ 1 ] - p.y, f.positionOut[ 2 ] - p.z ) < 2, `r ${ f.radiusM.toFixed( 2 ) }, state ${ f.state }` );
	fr.remove();

}

async function skip() {

	const fr = boot( '/index.html?mode=chase&scale=0.5&dpr=1' );
	const app = await until( () => fr.contentWindow.__app && fr.contentWindow.__app.engine.frame > 2 && fr.contentWindow.__app );
	if ( ! app ) throw new Error( 'skip: app did not start' );
	await until( () => app.prologuePhase === 'drift', 30000 );
	await wait( 1500 );
	fr.contentWindow.dispatchEvent( new KeyboardEvent( 'keydown', { code: 'Escape', key: 'Escape', bubbles: true } ) );
	await wait( 200 );
	const p = app.ship.position;
	check( 'skip: Esc lands home at once in chase', ! app._prologue && app.world.login === HOME && app.mode === 'chase' && Math.abs( p.z - 40 ) < 0.01, `login ${ app.world.login }, mode ${ app.mode }, phases ${ app.travelPhases.join( ',' ) }, craft z ${ p.z.toFixed( 2 ) }` );
	check( 'skip: the skip button is gone', app.ui.$.skip.hidden, `hidden ${ app.ui.$.skip.hidden }` );
	// a skip during the dive also lands home
	fr.remove();
	const fr2 = boot( '/index.html?mode=explore&scale=0.5&dpr=1' );
	const a2 = await until( () => fr2.contentWindow.__app && fr2.contentWindow.__app.engine.frame > 2 && fr2.contentWindow.__app );
	await until( () => a2.prologuePhase === 'drift', 30000 );
	a2._prologue.t = 15.9; // near the end of the drift
	await until( () => a2._travel && a2._travel.prologue, 5000 );
	await wait( 400 );
	a2.ui.$.skip.click();
	await wait( 200 );
	check( 'skip: the button during the dive lands home', ! a2._prologue && ! a2._travel && a2.world.login === HOME && Math.abs( a2.camera.position.z - 38 ) < 0.01, `login ${ a2.world.login }, phases ${ a2.travelPhases.join( ',' ) }` );
	await wait( 300 );
	check( 'skip: fov back to normal after a skipped dive', Math.abs( a2.camera.fov - 60 ) < 1e-6, `fov ${ a2.camera.fov }` );
	fr2.remove();

}

async function embed() {

	const msgs = [];
	let fr = boot( '/index.html?embed=1&mode=cockpit&scale=0.5&dpr=1' );
	const onMsg = ( e ) => { if ( e.source === fr.contentWindow && e.data && e.data.type ) msgs.push( e.data ); };
	window.addEventListener( 'message', onMsg );
	const send = ( d ) => fr.contentWindow.postMessage( d, location.origin );
	const has = ( type, extra = () => true ) => msgs.find( ( m ) => m.type === type && extra( m ) );
	await until( () => has( 'ramnet:ready' ), 90000 );
	const app = fr.contentWindow.__app;
	await wait( 1500 );
	check( 'embed: the opening waits for ramnet:resume', app.prologuePhase === 'wait' && ! has( 'ramnet:prologue' ), `phase ${ app.prologuePhase }, messages ${ msgs.map( ( m ) => m.type ).join( ',' ) }` );
	// a pick on the giant: nothing selected, no host card
	app.pickAt = async () => 0;
	await app._sceneTap( 100, 100, false );
	check( 'embed: a pick on an opening body selects nothing and posts no card', app.selected === - 1 && ! has( 'ramnet:selected' ), `selected ${ app.selected }` );
	send( { type: 'ramnet:resume' } );
	const st = await until( () => has( 'ramnet:prologue', ( m ) => m.phase === 'start' ), 5000 );
	check( 'embed: ramnet:resume starts it ( ramnet:prologue start )', st && app.prologuePhase === 'drift', `phase ${ app.prologuePhase }` );
	send( { type: 'ramnet:pause' } );
	await wait( 300 );
	const tp = app._prologue.t;
	await wait( 600 );
	const frozen = app._prologue.t === tp;
	send( { type: 'ramnet:resume' } );
	await wait( 400 );
	check( 'embed: ramnet:pause freezes the drift, resume carries on', frozen && app._prologue.t > tp && msgs.filter( ( m ) => m.phase === 'start' ).length === 1, `t ${ tp.toFixed( 2 ) } held ${ frozen }, now ${ app._prologue.t.toFixed( 2 ) }` );
	app._prologue.t = 15.5;
	const dv = await until( () => has( 'ramnet:prologue', ( m ) => m.phase === 'dive' ), 5000 );
	check( 'embed: ramnet:prologue dive when the dive begins', dv && app._travel && app._travel.prologue, `travel ${ app._travel && app._travel.phase }` );
	const dn = await until( () => has( 'ramnet:prologue', ( m ) => m.phase === 'done' ), 15000 );
	const ar = has( 'ramnet:arrived' );
	check( 'embed: done then ramnet:arrived {login:null} on arrival', dn && ! dn.skipped && ar && ar.login === null && msgs.indexOf( dn ) < msgs.indexOf( ar ), msgs.map( ( m ) => m.type + ( m.phase ? ':' + m.phase : '' ) ).join( ',' ) );
	const n = msgs.length;
	send( { type: 'ramnet:skip' } );
	await wait( 300 );
	check( 'embed: ramnet:skip after the opening is a no-op', msgs.length === n, `new messages ${ msgs.slice( n ).map( ( m ) => m.type ).join( ',' ) }` );
	fr.remove();

	// ramnet:skip during the drift
	msgs.length = 0;
	fr = boot( '/index.html?embed=1&mode=explore&scale=0.5&dpr=1' );
	await until( () => has( 'ramnet:ready' ), 90000 );
	const a2 = fr.contentWindow.__app;
	send( { type: 'ramnet:resume' } );
	await until( () => a2.prologuePhase === 'drift', 5000 );
	send( { type: 'ramnet:skip' } );
	const sk = await until( () => has( 'ramnet:prologue', ( m ) => m.phase === 'done' ), 5000 );
	const ar2 = has( 'ramnet:arrived' );
	check( 'embed: ramnet:skip ends it ( done, skipped ) and arrives home', sk && sk.skipped === true && ar2 && ar2.login === null && a2.world.login === HOME, msgs.map( ( m ) => m.type + ( m.phase ? ':' + m.phase : '' ) + ( m.skipped ? '+skipped' : '' ) ).join( ',' ) );
	fr.remove();

	// ramnet:travel during the drift: the opening ends, then the jump runs
	msgs.length = 0;
	fr = boot( '/index.html?embed=1&mode=explore&scale=0.5&dpr=1' );
	await until( () => has( 'ramnet:ready' ), 90000 );
	const a3 = fr.contentWindow.__app;
	send( { type: 'ramnet:resume' } );
	await until( () => a3.prologuePhase === 'drift', 5000 );
	const hole = a3.galaxy.system( HOME ).wormholes.find( ( l ) => a3.world.hasSystem( l ) );
	send( { type: 'ramnet:travel', login: hole } );
	const ar3 = await until( () => has( 'ramnet:arrived', ( m ) => m.login === hole ), 20000 );
	check( 'embed: ramnet:travel during the opening skips it, then jumps', ar3 && has( 'ramnet:prologue', ( m ) => m.phase === 'done' && m.skipped ) && a3.world.login === hole, msgs.map( ( m ) => m.type + ( m.phase ? ':' + m.phase : '' ) + ( m.login ? ':' + m.login : '' ) ).join( ',' ) );
	fr.remove();

	// ?prologue=0: done ( skipped ) right after ready
	msgs.length = 0;
	fr = boot( '/index.html?embed=1&mode=explore&prologue=0&scale=0.5&dpr=1' );
	await until( () => has( 'ramnet:ready' ), 90000 );
	await wait( 200 );
	const ri = msgs.findIndex( ( m ) => m.type === 'ramnet:ready' ), di = msgs.findIndex( ( m ) => m.type === 'ramnet:prologue' );
	check( 'embed: ?prologue=0 answers done ( skipped ) right after ready', di === ri + 1 && msgs[ di ].phase === 'done' && msgs[ di ].skipped === true && fr.contentWindow.__app.world.login === HOME, msgs.map( ( m ) => m.type + ( m.phase ? ':' + m.phase : '' ) ).join( ',' ) );
	fr.remove();
	window.removeEventListener( 'message', onMsg );

}

try {

	await explore();
	await cockpit();
	await skip();
	await embed();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
