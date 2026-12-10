// The crew stations round the aft perimeter ( src/cockpit/Stations.js, layout STATIONS, src/cockpit/stations/* ), run by test/run.mjs
// ( node test/run.mjs stations ).
//   layout    five positions, each screen its canvas aspect and facing its seated eye; the desk within its triangle budget, below the
//             window sill, aft of the forward glass, clear of the door; its walk boxes keep off the helm, Mars, the chart table, the
//             science station, the holo-browser desk's spot and the orrery; the cabin lights carry its task lights
//   data      events normalised; a licence file matched to SPDX; the comms fetch is one request at a time, cached, rate-limit aware
//   app       no screens until someone stands up; then all five mount, paint and join the crisp overlay; a walker gets to a position
//             from the helm; F there sits at it, facing its screen; the flight keys are off; the screen repaints; a click works it and
//             the lens zooms onto it; the screens work the app ( auto warp, the comms tabs, survey selects a world, archive steps
//             through them ); the mission log holds the system; F stands up behind the stool on open floor
import { STATIONS, stationPose, stationQuads } from '../src/cockpit/layout.js';
import { buildStations, stationObstacles } from '../src/cockpit/Stations.js';
import { CABIN_WALK, SEAT } from '../src/ship/ShipGeometry.js';
import { PROP_OBSTACLES } from '../src/ship/BridgeProps.js';
import { cabinLightList } from '../src/cockpit/CabinLights.js';
import { normalizeEvent, byTime, spdxOf, events, setFetch, onData, _resetForTests } from '../src/cockpit/stations/data.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const f3 = ( v ) => v.toArray().map( ( x ) => x.toFixed( 2 ) ).join( ', ' );
const TRI_BUDGET = 9000;

async function run() {

	// ---- layout ----
	const Q = stationQuads(), S = STATIONS;
	{

		const bad = [];
		for ( const st of S.list ) {

			const p = stationPose( st ), q = Q[ 'crew_' + st.key ], eye = p.eye.clone().sub( SEAT );
			const to = eye.clone().sub( q.center ).normalize();
			if ( Math.abs( q.w / q.h - S.canvas[ 0 ] / S.canvas[ 1 ] ) > 1e-6 || to.dot( q.normal ) < 0.9 || Math.abs( q.right.dot( q.normal ) ) > 1e-9 ) bad.push( st.key + ' ' + to.dot( q.normal ).toFixed( 2 ) );

		}
		check( 'layout: five screens, each its canvas aspect, facing its seated eye', ! bad.length && Object.keys( Q ).length === 5, bad.join( ',' ) || Object.keys( Q ).join( ',' ) );

		const g = buildStations(), pos = [ g.desk, g.leds ].flatMap( ( m ) => Array.from( m.getAttribute( 'position' ).array ) );
		let maxY = - 9, minZ = 99, minAftX = 99;
		for ( let i = 0; i < pos.length; i += 3 ) {

			const x = pos[ i ] + SEAT.x, y = pos[ i + 1 ] + SEAT.y, z = pos[ i + 2 ] + SEAT.z;
			maxY = Math.max( maxY, y ); minZ = Math.min( minZ, z );
			if ( z > 4.5 ) minAftX = Math.min( minAftX, Math.abs( x ) );

		}
		check( `layout: the desk within its triangle budget ( ${ TRI_BUDGET } )`, g.triangles <= TRI_BUDGET, `${ g.triangles } ( desk ${ g.deskTris }, leds ${ g.ledTris } )` );
		check( 'layout: nothing above hull y 1.0, forward of hull z -0.7, or within the aft door ( |x| < 2 )', maxY < 1.0 && minZ > - 0.7 && minAftX >= 2.0, `top ${ maxY.toFixed( 2 ) }, fore ${ minZ.toFixed( 2 ) }, door ${ minAftX.toFixed( 2 ) }` );

		// walk boxes ( eye frame ): against the helm, Mars, the table ( the first four ), the science station ( ShipGeometry's last two ),
		// and hull spots kept for others: the holo-browser desk ( port of the seat ) and the orrery
		const mine = stationObstacles(), same = ( a, b ) => a.min.every( ( v, i ) => Math.abs( v - b.min[ i ] ) < 1e-9 ) && a.max.every( ( v, i ) => Math.abs( v - b.max[ i ] ) < 1e-9 );
		const base = CABIN_WALK.obstacles.filter( ( o ) => ! PROP_OBSTACLES.includes( o ) && ! mine.some( ( m ) => same( m, o ) ) );
		const hull = ( x0, z0, x1, z1 ) => ( { min: [ x0 - SEAT.x, 0, z0 - SEAT.z ], max: [ x1 - SEAT.x, 0, z1 - SEAT.z ] } );
		const keep = { helm: base[ 0 ], helm2: base[ 1 ], mars: base[ 2 ], table: base[ 3 ], sciDesk: base[ base.length - 2 ], sciChair: base[ base.length - 1 ], browser: hull( - 4.95, - 4.35, - 1.85, - 1.6 ), orrery: hull( - 4.3, 2.4, - 3.1, 3.6 ), door: hull( - 0.87, 3.0, 0.87, 5.74 ) };
		const hit = ( a, b ) => a.min[ 0 ] < b.max[ 0 ] && a.max[ 0 ] > b.min[ 0 ] && a.min[ 2 ] < b.max[ 2 ] && a.max[ 2 ] > b.min[ 2 ];
		const clash = Object.entries( keep ).filter( ( [ , k ] ) => mine.some( ( m ) => hit( m, k ) ) ).map( ( [ n ] ) => n );
		const registered = mine.every( ( m ) => CABIN_WALK.obstacles.some( ( o ) => same( m, o ) ) );
		check( 'layout: its walk boxes are registered and keep off the helm, Mars, the table, science, the browser desk, the orrery, the door', registered && ! clash.length, clash.join( ',' ) || `${ mine.length } boxes` );

		const L = cabinLightList(), task = S.list.filter( ( st ) => { const p = stationPose( st ).quad.center.clone().sub( SEAT ); return L.some( ( l ) => l.kind === 'practical' && Math.hypot( l.mid[ 0 ] - p.x, l.mid[ 2 ] - p.z ) < 0.6 ); } );
		check( 'layout: the cabin lights carry a task light at each position', task.length === S.list.length, `${ task.length } of ${ S.list.length }` );

	}

	// ---- data ----
	{

		const e = normalizeEvent( { type: 'PushEvent', repo: { name: 'acme/rocket' }, actor: { login: 'ada' }, created_at: '2026-01-02T03:04:05Z', payload: { ref: 'refs/heads/main', size: 2, head: 'abc', commits: [ { message: 'first' }, { message: 'Fix the valve\n\nbody' } ] } } );
		check( 'data: a push event reads as its last commit line, its repo and branch', e.kind === 'push' && e.name === 'rocket' && e.text === 'Fix the valve' && e.ref === 'main' && e.url.endsWith( '/commit/abc' ) && e.at === Date.parse( '2026-01-02T03:04:05Z' ), JSON.stringify( e ) );
		const r = normalizeEvent( { type: 'PullRequestEvent', repo: { name: 'a/b' }, created_at: '2026-01-01T00:00:00Z', payload: { action: 'closed', number: 7, pull_request: { merged: true, title: 'Add', html_url: 'u' } } } );
		check( 'data: a merged pull request says merged', r.kind === 'pr' && r.text === 'merged #7 Add', r.text );
		check( 'data: licence files match their SPDX ids', spdxOf( 'MIT License\n\nPermission is hereby granted, free of charge' ) === 'MIT' && spdxOf( 'Apache License\nVersion 2.0, January 2004' ) === 'Apache-2.0' && spdxOf( 'GNU GENERAL PUBLIC LICENSE\n   Version 3' ) === 'GPL-3.0' && spdxOf( 'my own terms' ) === 'custom', '' );

		const t = ( h ) => new Date( Date.UTC( 2026, 0, 2, h ) ).toISOString();
		const mix = [ 3, 9, 1, 12, 5 ].map( ( h ) => ( { type: 'PushEvent', repo: { name: 'a/b' }, created_at: t( h ), payload: { ref: 'refs/heads/main', size: 1 } } ) );
		const sorted = byTime( mix.map( normalizeEvent ) ).map( ( e ) => new Date( e.at ).getUTCHours() );
		check( 'data: signals come newest first by the event\'s created_at', sorted.join() === '12,9,5,3,1', sorted.join() );

		_resetForTests();
		const calls = [];
		let open = 0, maxOpen = 0;
		const hdr = ( left ) => ( { get: ( k ) => k === 'x-ratelimit-remaining' ? String( left ) : k === 'x-ratelimit-reset' ? String( Math.round( Date.now() / 1000 ) + 600 ) : null } );
		setFetch( async ( url ) => {

			calls.push( url ); open ++; maxOpen = Math.max( maxOpen, open );
			await wait( 30 ); open --;
			return { ok: true, status: 200, headers: hdr( url.includes( 'bob' ) ? 3 : 50 ), json: async () => [ { type: 'WatchEvent', repo: { name: 'x/y' }, created_at: '2026-01-01T00:00:00Z', payload: {} }, { type: 'ForkEvent', repo: { name: 'x/y' }, created_at: '2026-01-03T00:00:00Z', payload: {} } ] };

		} );
		let done = 0;
		onData( () => done ++ );
		events( 'ann' ); events( 'bob' ); events( 'ann' );
		await until( () => done >= 2, 3000 );
		const a = events( 'ann' );
		check( 'data: events fetch one account at a time, once each, and cache', calls.length === 2 && maxOpen === 1 && a.status === 'ok' && a.list.length === 2 && a.list[ 0 ].kind === 'fork' && a.list[ 1 ].kind === 'star' && /ru-stations-v1/.test( Object.keys( localStorage ).join( ',' ) ), `${ calls.length } calls, ${ maxOpen } at once, ${ a.status }` );
		events( 'cid' );
		await wait( 200 );
		check( 'data: a spent rate limit stops further asks ( the last few calls are left to the app )', calls.length === 2 && events( 'cid' ).status === 'rate limited', `${ calls.length } calls, ${ events( 'cid' ).status }` );
		_resetForTests();
		setFetch( ( ...x ) => fetch( ...x ) );

	}

	// ---- app ----
	// the home account's signals cached out of time order ( as the API can page them ), so COMMS has rows to order without the network
	{

		const ev = [ 5, 20, 1, 14, 9 ].map( ( h ) => normalizeEvent( { type: 'PushEvent', repo: { name: 'Ramnet-Lab/x' }, created_at: new Date( Date.UTC( 2026, 0, 3, h ) ).toISOString(), payload: { ref: 'refs/heads/main', size: 1 } } ) );
		localStorage.setItem( 'ru-stations-v1', JSON.stringify( { 'ev:Ramnet-Lab': { v: ev, t: Date.now() } } ) );

	}
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit;
	app.setHolo( false );
	const key = ( code, down ) => W.dispatchEvent( new W.KeyboardEvent( down ? 'keydown' : 'keyup', { code, bubbles: true } ) );
	const items0 = app.post.screens.items.length;
	await wait( 800 );
	check( 'app: the desk is in the cabin, no station screens before anyone stands', app.ship.parts.crew_desk && app.ship.parts.crew_leds && ! c.keys.some( ( k ) => k.startsWith( 'crew_' ) ), c.keys.join( ',' ) );

	app.setWalking( true );
	await until( () => c.crew.deck && c.keys.filter( ( k ) => k.startsWith( 'crew_' ) ).length === 5, 20000 );
	check( 'app: standing up mounts the five station screens and the crisp overlay takes them', c.crew.deck && S.list.every( ( st ) => c.meshes[ 'crew_' + st.key ] && c.tex[ 'crew_' + st.key ] ) && app.post.screens.items.length === items0 + 5, `overlay ${ items0 } -> ${ app.post.screens.items.length }` );
	await until( () => S.list.every( ( st ) => c.last[ 'crew_' + st.key ] >= 0 ), 5000 );
	check( 'app: each screen paints a first picture, near or not', S.list.every( ( st ) => c.last[ 'crew_' + st.key ] >= 0 ), S.list.map( ( st ) => c.last[ 'crew_' + st.key ] ).join( ',' ) );

	// a walker gets from the helm's stand-up spot to the comms position ( in front of its stool )
	const pose = c.crew.poses.comms, goal = [ pose.base.x - pose.forward.x * 0.75, pose.base.z - pose.forward.z * 0.75 ];
	{

		let reached = true;
		for ( const [ x, z ] of [ [ - 1.3, 1.4 ], [ 2.4, 1.4 ], [ 2.4, 5.2 ], goal ] ) {

			for ( let i = 0; i < 2400 && Math.hypot( c.feet.x - x, c.feet.z - z ) > 0.045; i ++ ) { c.walkYaw = Math.atan2( c.feet.x - x, c.feet.z - z ); c.walkStep( 1 / 60, 1, 0, false, 0, 0 ); }
			reached &&= Math.hypot( c.feet.x - x, c.feet.z - z ) < 0.05;

		}
		check( 'app: a walker reaches the comms position from the helm', reached, f3( c.feet ) );

	}
	await wait( 300 );
	check( 'app: on foot there its screen runs, the far ones sleep', c.crew.isNear( 'comms' ) && c.crew.deck.screens.comms.active && ! c.crew.deck.screens.nav.active, `comms ${ c.crew.deck.screens.comms.active } nav ${ c.crew.deck.screens.nav.active }` );

	app.setWalking( false );
	await wait( 400 );
	check( 'app: F there sits at the position', c.station === 'crew:comms' && ! c.walking && c.eye.distanceTo( pose.eye ) < 1e-6 && app.atCrew, `${ c.station } ${ f3( c.eye ) }` );
	{

		const v = c.quads.crew_comms.center.clone().sub( c.eye ).normalize().applyQuaternion( c.headQuat.clone().invert() );
		check( 'app: seated, the view faces its screen', v.z < - 0.95, `${ v.x.toFixed( 2 ) } ${ v.y.toFixed( 2 ) } ${ v.z.toFixed( 2 ) }` );

	}

	{

		const lvl = app.throttleLevel;
		key( 'KeyW', true );
		await wait( 400 );
		const thr = app.thrustCmd.throttle;
		key( 'KeyW', false );
		check( 'app: W does not fire the engines at a crew position', thr === 0 && app.throttleLevel === lvl, `throttle ${ thr }` );

	}

	{

		const s = c.screens.crew_comms, paint = s.paint.bind( s );
		let n = 0;
		s.paint = ( ctx ) => { n ++; paint( ctx ); };
		await wait( 1500 );
		s.paint = paint;
		check( 'app: its screen repaints while seated', n > 0, n + ' paints' );

	}

	// a click on the screen's middle goes to it, and the lens zooms onto it
	{

		const s = c.screens.crew_comms, hitFn = s.hit.bind( s ), got = [];
		s.hit = ( u, v, o ) => { got.push( [ u, v ] ); return hitFn( u, v, o ); };
		const v = c.quads.crew_comms.center.clone().sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() ), f = W.innerHeight / 2 / c.th;
		const x = W.innerWidth / 2 + v.x / - v.z * f, y = W.innerHeight / 2 - v.y / - v.z * f, w = W.innerWidth, h = W.innerHeight;
		c.pointerMove( x, y, w, h );
		c.pointerDown( x, y, w, h );
		c.pointerUp( x, y, w, h );
		await until( () => c.zoomK >= 1, 4000 );
		s.hit = hitFn;
		check( 'app: a click works the screen under it and zooms onto it', got.length === 1 && Math.abs( got[ 0 ][ 0 ] - 0.5 ) < 0.03 && Math.abs( got[ 0 ][ 1 ] - 0.5 ) < 0.03 && c.zoomName === 'crew_comms', `${ JSON.stringify( got[ 0 ] ) } ${ c.zoomName }` );
		c.escape();
		await until( () => c.zoomName === null, 4000 );

	}

	// the screens work the app
	{

		const d = c.crew.deck.screens, press = ( s, id ) => s.press( s.button( id ) );
		d.eng.draw(); d.comms.draw(); d.survey.draw(); d.archive.draw(); d.nav.draw();
		const aw = app.autoWarp;
		const r1 = press( d.eng, 'warp' );
		check( 'app: ENGINEERING switches auto warp', app.autoWarp === ! aw && r1.op === 'autowarp', `${ aw } -> ${ app.autoWarp }` );
		app.autoWarp = aw;
		{

			const rows = ( d.comms.dirty = true, d.comms.draw(), d.comms.rows.filter( ( r ) => r.id.startsWith( 'ev:' ) ).map( ( r ) => r.data.at ) );
			check( 'app: COMMS lists its signals newest first', rows.length >= 5 && rows.every( ( v, i ) => ! i || v <= rows[ i - 1 ] ), `${ rows.length } rows` );

		}
		press( d.comms, 'tab:release' );
		check( 'app: COMMS filters by kind', d.comms.tab === 'release', d.comms.tab );
		d.comms.tab = 'all';
		const row = d.survey.rows.find( ( r ) => r.id.startsWith( 'b:' ) && r.data.b.repo );
		const sr = row ? d.survey.pick( row ) : null;
		check( 'app: SURVEY selects the world picked', row && app.selected === row.data.b.index && sr.op === 'select', row ? `${ row.data.name } sel ${ app.selected }` : 'no rows' );
		const before = d.archive.current();
		press( d.archive, 'next' );
		check( 'app: ARCHIVE steps to the next world ( and selects it )', d.archive.current() && d.archive.current() !== before, `${ before && before.repo.name } -> ${ d.archive.current() && d.archive.current().repo.name }` );
		check( 'app: the mission log holds the system the ship is in', JSON.parse( W.localStorage.getItem( 'ru-stations-log-v1' ) || '[]' ).some( ( e ) => e.login === app.world.login ), app.world.login );
		app.selectByName( null );

	}

	app.setWalking( true );
	const inBox = CABIN_WALK.obstacles.some( ( o ) => c.feet.x > o.min[ 0 ] && c.feet.x < o.max[ 0 ] && c.feet.z > o.min[ 2 ] && c.feet.z < o.max[ 2 ] );
	check( 'app: F stands up behind the stool on open floor', c.walking && c._floorAt( c.feet.x, c.feet.z ) && ! inBox && Math.hypot( c.feet.x - pose.base.x, c.feet.z - pose.base.z ) < 1.0, f3( c.feet ) );
	check( 'app: the screens cost little ( cockpit screen ms )', c.ms < 4, c.ms.toFixed( 3 ) + ' ms' );
	app.setWalking( false, 'helm' );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
