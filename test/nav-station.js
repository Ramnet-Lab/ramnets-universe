// The navigation station ( src/cockpit/stations/NavigationScreen.js ), run by test/run.mjs ( node test/run.mjs nav-station ), against a
// stand-in app: no WebGPU, no network.
//   layout   every pane inside the bay, over the desk top by the clearance, short of the bulkhead, facing the eye; the panes apart in
//            the seated view; text big enough to read from the chair; the pad on the glass top, inside the desk, its keys apart
//   paint    each pane and the pad paints, with a course, without one, in transit, with an empty log, at every page
//   actions  every pad key, every real key, the pane buttons and a log row work the app's public calls ( and only them ), dimmed keys
//            do nothing, the pad always answers a tap, a repaint is cheap and happens only while active
// ?view=1 lays the three canvases out flat on the page for a look ( test/nav-station-shots.mjs ).
import { config, NavigationStation, KEYMAP, PAD_IDS, LOG_ROWS } from '../src/cockpit/stations/NavigationScreen.js';
import { logVisit, _resetForTests, setFetch, account } from '../src/cockpit/stations/data.js';
import { GH_RELAY } from '../src/data/gh.js';
import { paneQuad } from '../src/cockpit/layout.js';
import { Vector3 } from '../src/engine/index.js';

const checks = [];
const check = ( name, pass, detail = '' ) => checks.push( { name, pass: !! pass, detail: String( detail ) } );
window.__checks = checks;
const DEG = Math.PI / 180;

// the crew desk contract's seated geometry ( metres about the eye: x right, y up, z forward )
const G = { glassNear: 0.6, glassFar: 1.19, deskFront: 0.54, deskTop: - 0.68, bulkhead: 1.44, bay: 1.3, clear: 0.08, wall: 0.05 };

// a fake app: records every public call
function fakeApp() {

	const calls = [];
	const bodies = [ { kind: 'star', name: 'sun' }, { kind: 'planet', repo: { name: 'alpha' } }, { kind: 'fork', repo: { name: 'beta' } }, { kind: 'wormhole', login: 'gate' }, { kind: 'wormhole', login: 'Ramnet-Lab', prologue: true }, { kind: 'moon', branch: 'm1' } ];
	const app = {
		calls, galaxy: { root: 'Ramnet-Lab' }, world: { login: 'here-sys', bodies }, course: null, courseSystem: null, courseRoute: null, courseDirect: false, courseLoading: false, _travel: false, jumpOk: true,
		_ckFeed: { dist: 12.34, bearing: 27, closing: 0.012, flightQ: { orbitLine: 'orbit in 40 s' } },
		orbit: { view: { autopilot: null, status: '' } },
		setCourse( n, silent ) { calls.push( [ 'setCourse', n, !! silent ] ); this.course = n; },
		setCourseSystem( l, silent ) { calls.push( [ 'setCourseSystem', l, !! silent ] ); this.courseSystem = l; this.courseRoute = l ? [ this.world.login, 'hop-1', 'hop-2', l ] : null; },
		canJump( l ) { return this.jumpOk && !! l && !! this.world && l !== this.world.login; },
		anomalies: { jump: ( l ) => { calls.push( [ 'jump', l ] ); return true; } },
	};
	return app;

}

// a pane's corners as the framework mounts it ( layout.js paneQuad: a side pane hinged on the main one faces its own way ), about an
// eye at the origin looking down +z with +x on its right
const POSE = { eye: new Vector3(), forward: new Vector3( 0, 0, 1 ), right: new Vector3( 1, 0, 0 ) };
function paneCorners( p ) {

	const q = paneQuad( POSE, p ), out = [];
	for ( const sx of [ - 1, 1 ] ) for ( const sy of [ - 1, 1 ] ) out.push( q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ).toArray() );
	return { c: q.center.toArray(), h: q.h, n: q.normal.toArray(), out };

}

function layout() {

	const yawSpans = [];
	for ( const p of config.panes ) {

		const { c, n, out } = paneCorners( p );
		const bad = out.filter( ( q ) => Math.abs( q[ 0 ] ) > G.bay || q[ 2 ] > G.bulkhead - G.wall || q[ 1 ] < G.deskTop + G.clear );
		check( `layout: pane ${ p.id } in the bay, over the desk by ${ G.clear } m, short of the bulkhead`, ! bad.length, JSON.stringify( out.map( ( q ) => q.map( ( v ) => v.toFixed( 2 ) ) ) ) );
		// it faces the eye: a hinged side pane turns at most 30 degrees off the line to it ( the framework's checkConfig )
		const dl = Math.hypot( ...c ), facing = - ( n[ 0 ] * c[ 0 ] + n[ 1 ] * c[ 1 ] + n[ 2 ] * c[ 2 ] ) / dl;
		check( `layout: pane ${ p.id } faces the seated eye ( ${ facing.toFixed( 3 ) } )`, facing >= Math.cos( 30 * DEG ) - 1e-9 );
		const az = out.map( ( q ) => Math.atan2( q[ 0 ], q[ 2 ] ) / DEG );
		yawSpans.push( [ p.id, Math.min( ...az ), Math.max( ...az ) ] );
		// the smallest lettering ( 14 px ) subtends at least 0.75 degrees from the chair
		const px = p.w / p.canvas[ 0 ] / p.dist;
		check( `layout: pane ${ p.id } text readable from the chair ( 14 px = ${ ( 14 * px / DEG ).toFixed( 2 ) }° )`, 14 * px >= 0.75 * DEG );
		check( `layout: pane ${ p.id } within the seated head's turn`, Math.abs( p.yaw ) <= 70 );

	}

	yawSpans.sort( ( a, b ) => a[ 1 ] - b[ 1 ] );
	let apart = true;
	// hinged panes meet at the hinge: no more overlap than the framework's checkConfig allows ( 0.5 degrees )
	for ( let i = 1; i < yawSpans.length; i ++ ) if ( yawSpans[ i - 1 ][ 2 ] - yawSpans[ i ][ 1 ] > 0.5 ) apart = false;
	check( 'layout: the panes do not overlap in the seated view', apart, JSON.stringify( yawSpans.map( ( s ) => s.map( ( v ) => typeof v === 'number' ? v.toFixed( 1 ) : v ) ) ) );
	const route = config.panes.find( ( p ) => p.id === 'route' );
	check( 'layout: the route chart is straight ahead', route && route.yaw === 0 );

	const P = config.pad, ph = P.w * P.canvas[ 1 ] / P.canvas[ 0 ];
	check( 'layout: the pad lies on the glass top ( behind the desk front, short of the bulkhead )', P.reach - ph / 2 >= G.glassNear && P.reach + ph / 2 <= G.glassFar && Math.abs( P.x ) + P.w / 2 <= G.bay, `${ ( P.reach - ph / 2 ).toFixed( 2 ) }..${ ( P.reach + ph / 2 ).toFixed( 2 ) }` );
	// the pad below the route pane's bottom edge in the view ( it never hides the chart )
	const { out } = paneCorners( route ), bottom = Math.min( ...out.map( ( q ) => Math.atan2( q[ 1 ], q[ 2 ] ) ) ), padTop = Math.atan2( G.deskTop, P.reach + ph / 2 );
	// the projector rail's lit lens ( Stations.js RAIL: 0.065 m over the top, just behind the glass ) stays under the route pane's edge
	const rail = Math.atan2( G.deskTop + 0.065, G.glassFar + 0.02 );
	check( 'layout: the route pane clears the projector rail in the seated view', bottom > rail + 1.5 * DEG, `${ ( bottom / DEG ).toFixed( 1 ) }° vs rail ${ ( rail / DEG ).toFixed( 1 ) }°` );
	check( 'layout: the pad sits below the route pane in the seated view', padTop < bottom - 2 * DEG, `${ ( padTop / DEG ).toFixed( 1 ) }° vs ${ ( bottom / DEG ).toFixed( 1 ) }°` );

	const st = new NavigationStation( { app: fakeApp() }, 1 ), keys = st.screens.pad.keys;
	let overlap = null;
	for ( let i = 0; i < keys.length; i ++ ) for ( let j = i + 1; j < keys.length; j ++ ) {

		const a = keys[ i ], b = keys[ j ];
		if ( a.x < b.x + b.w + 6 && b.x < a.x + a.w + 6 && a.y < b.y + b.h + 6 && b.y < a.y + a.h + 6 ) overlap = a.id + '/' + b.id;

	}

	check( 'layout: the pad keys stand apart and inside the pad', ! overlap && keys.every( ( k ) => k.x >= 20 && k.y >= 70 && k.x + k.w <= P.canvas[ 0 ] - 20 && k.y + k.h <= P.canvas[ 1 ] - 20 ), overlap || '' );
	// a pad key spans at least 14 mm ( a fingertip on the desk )
	const mm = Math.min( ...keys.map( ( k ) => Math.min( k.w, k.h ) ) ) * P.w / P.canvas[ 0 ] * 1000;
	check( `layout: the smallest pad key is ${ mm.toFixed( 0 ) } mm`, mm >= 14 );

}

const at = ( s, k ) => s.hit( ( k.x + k.w / 2 ) / s.width, ( k.y + k.h / 2 ) / s.height );

function actions() {

	_resetForTests();
	for ( const l of [ 'old-1', 'old-2', 'Ramnet-Lab' ] ) logVisit( l, { kind: 'star', worlds: 3 } );
	for ( let i = 0; i < 14; i ++ ) logVisit( 'sys-' + i, { kind: i % 3 ? 'star' : 'hole', worlds: i } );
	logVisit( 'here-sys', { kind: 'star', worlds: 4 } );
	const app = fakeApp(), st = new NavigationStation( { app }, 1 ), pad = st.screens.pad, key = ( id ) => pad.keys.find( ( k ) => k.act === id );
	const last = () => app.calls[ app.calls.length - 1 ];
	const press = ( id ) => { app.calls.length = 0; return at( pad, key( id ) ); };

	check( 'pad: every key is on the pad', [ 'jump', 'home', 'clear', 'up', 'down', 'left', 'right', 'plot', 'layin', 'pgup', 'pgdn' ].every( ( id ) => PAD_IDS.includes( id ) ) );
	check( 'pad: a tap off the keys still answers ( no zoom )', !! pad.hit( 0.01, 0.01 ) );

	// log cursor: the first row is here ( plot does nothing ), down walks, plot lays the galaxy course
	st.cursor = 0;
	let a = press( 'plot' );
	check( 'pad PLOT: nothing to plot to the system the ship is in', ! app.calls.length && a && a.nav, JSON.stringify( a ) );
	a = press( 'down' );
	check( 'pad ▼: the log cursor walks down', st.cursor === 1 && a.op === 'cursor' );
	a = press( 'plot' );
	check( 'pad PLOT: a galaxy course to the log row', a.op === 'course-system' && last()[ 0 ] === 'setCourseSystem' && last()[ 1 ] === 'sys-13', JSON.stringify( app.calls ) );
	press( 'up' );
	check( 'pad ▲: the log cursor walks up', st.cursor === 0 );
	press( 'up' );
	check( 'pad ▲: stops at the top', st.cursor === 0 && ! st.enabled().up );
	a = press( 'pgdn' );
	check( 'pad PAGE ▶: the next page', st.cursor === LOG_ROWS && st.logPage() === 1 && a.op === 'page' );
	const lastPage = Math.ceil( st.model().log.length / LOG_ROWS ) - 1;
	for ( let i = 0; i < lastPage + 2; i ++ ) press( 'pgdn' );
	check( 'pad PAGE ▶: stops at the last page', lastPage >= 1 && st.logPage() === lastPage && ! st.enabled().pgdn, lastPage );
	press( 'pgup' );
	check( 'pad PAGE ◀: the page before', st.logPage() === lastPage - 1 );
	for ( let i = 0; i < lastPage + 2; i ++ ) press( 'pgup' );
	check( 'pad PAGE ◀: stops at the first page', st.cursor === 0 && ! st.enabled().pgup );
	for ( let i = 0; i < 40; i ++ ) press( 'down' );
	check( 'pad ▼: stops at the bottom', st.cursor === 17 && ! st.enabled().down, st.cursor );

	// in-system targets: only worlds, forks and wormholes; left / right walk and wrap; LAY IN sets the course
	st.target();
	check( 'targets: worlds, forks and wormholes only, by the names setCourse takes ( no prologue throat )', st.targets().map( ( b ) => b.name ).join() === 'alpha,beta,gate' );
	press( 'right' );
	check( 'pad ▶: the next target', st.target().name === 'beta' );
	press( 'right' ); press( 'right' );
	check( 'pad ▶: wraps round', st.target().name === 'alpha' );
	a = press( 'left' );
	check( 'pad ◀: the target before, wrapping', st.target().name === 'gate' && a.op === 'target' && ! app.calls.length );
	a = press( 'layin' );
	check( 'pad LAY IN: the in-system course', a.op === 'course' && last()[ 0 ] === 'setCourse' && last()[ 1 ] === 'gate' && app.course === 'gate' );
	check( 'pad LAY IN: dims once laid in', ! st.enabled().layin );

	// jump: the next hop when it can, not when it cannot
	app.setCourseSystem( 'far-sys' );
	app.jumpOk = false;
	a = press( 'jump' );
	check( 'pad JUMP: nothing while the hop cannot be jumped', ! app.calls.length && ! st.enabled().jump );
	app.jumpOk = true;
	a = press( 'jump' );
	check( 'pad JUMP: the next hop of the route', a.op === 'jump' && last()[ 0 ] === 'jump' && last()[ 1 ] === 'hop-1', JSON.stringify( app.calls ) );
	app.courseDirect = true;
	press( 'jump' );
	check( 'pad JUMP: a direct course jumps to the destination', last()[ 1 ] === 'far-sys' );
	app.courseDirect = false;

	a = press( 'home' );
	check( 'pad HOME: a galaxy course home', a.op === 'course-system' && last()[ 1 ] === 'Ramnet-Lab' );
	a = press( 'clear' );
	check( 'pad CLEAR: drops both courses, quietly', a.op === 'clear' && app.calls.some( ( c ) => c[ 0 ] === 'setCourse' && c[ 1 ] === null && c[ 2 ] ) && app.calls.some( ( c ) => c[ 0 ] === 'setCourseSystem' && c[ 1 ] === null && c[ 2 ] ) );
	check( 'pad CLEAR: dims with nothing to clear', ! st.enabled().clear );
	app.world.login = 'Ramnet-Lab';
	check( 'pad HOME: dims at home', ! st.enabled().home );
	app.world.login = 'here-sys';

	// the real keyboard while seated
	const real = {};
	for ( const [ code, id ] of Object.entries( KEYMAP ) ) {

		st.cursor = 3; app.course = null; app.courseSystem = 'far-sys'; app.courseRoute = [ 'here-sys', 'hop-1', 'far-sys' ]; app.calls.length = 0; pad.lit.clear();
		const ok = st.key( { code, key: '' } );
		const k = pad.keys.find( ( q ) => q.act === id );
		real[ code ] = ok && pad.lit.has( k.id );

	}

	check( 'real keys: each one works the station and lights its pad key', Object.values( real ).every( Boolean ), JSON.stringify( real ) );
	check( 'real keys: H J Backspace Enter Space do what the pad does', ( () => {

		const r = [];
		st.cursor = 3; app.calls.length = 0; st.key( { code: 'Enter' } ); r.push( last()[ 0 ] === 'setCourseSystem' );
		app.calls.length = 0; st.key( { code: 'KeyJ' } ); r.push( last() && last()[ 0 ] === 'jump' );
		app.calls.length = 0; st.key( { code: 'KeyH' } ); r.push( last()[ 1 ] === 'Ramnet-Lab' );
		app.calls.length = 0; st.key( { code: 'Space' } ); r.push( last()[ 0 ] === 'setCourse' );
		app.calls.length = 0; st.key( { code: 'Backspace' } ); r.push( app.calls.length === 2 );
		return r.every( Boolean );

	} )() );
	check( 'real keys: others pass through ( Esc, letters, with ctrl )', ! st.key( { code: 'Escape' } ) && ! st.key( { code: 'KeyQ' } ) && ! st.key( { code: 'KeyJ', ctrlKey: true } ) );

	// the panes' own buttons and rows
	const route = st.screens.route, log = st.screens.log;
	app.course = null; app.courseSystem = 'far-sys';
	route.draw(); log.draw();
	const area = ( s, id ) => s.hits.find( ( h ) => h.id === id );
	app.calls.length = 0;
	a = route.hit( ( area( route, 'clear' ).x + 4 ) / route.width, ( area( route, 'clear' ).y + 4 ) / route.height );
	check( 'route pane: CLEAR button', a && a.op === 'clear' );
	route.dirty = true; route.draw();
	check( 'route pane: JUMP button dims with no course', area( route, 'jump' ).data.disabled );
	check( 'route pane: a click on the chart answers null ( the cockpit zooms )', route.hit( 0.7, 0.4 ) === null );
	log.dirty = true; log.draw();
	const row = log.hits.find( ( h ) => h.id === 'log:2' );
	app.calls.length = 0;
	a = log.hit( ( row.x + 30 ) / log.width, ( row.y + 20 ) / log.height );
	check( 'log pane: a row plots a galaxy course to it', a.op === 'course-system' && last()[ 1 ] === row.data.e.login && st.cursor === 2 );
	const here = log.hits.find( ( h ) => h.data && h.data.e && h.data.e.login === 'here-sys' );
	app.calls.length = 0;
	a = log.hit( ( here.x + 30 ) / log.width, ( here.y + 20 ) / log.height );
	check( 'log pane: the row of the system the ship is in only moves the cursor', a.op === 'cursor' && ! app.calls.length );
	log.wheel( 1 );
	check( 'log pane: the wheel walks the cursor', st.cursor === 1 );
	log.dirty = true; log.draw();
	const pg = area( log, 'pgdn' );
	log.hit( ( pg.x + 8 ) / log.width, ( pg.y + 8 ) / log.height );
	check( 'log pane: page buttons', st.logPage() === 1 );

	// the repaint cadence: nothing while inactive; while active the route at a few hertz, the log once a second
	st.setActive( false );
	for ( const k in st.screens ) st.screens[ k ].dirty = false;
	st.update( 0.5 );
	check( 'cadence: an idle station never repaints', ! Object.values( st.screens ).some( ( s ) => s.dirty ) );
	st.setActive( true );
	for ( const k in st.screens ) st.screens[ k ].draw();
	let routeN = 0, logN = 0;
	for ( let i = 0; i < 120; i ++ ) { st.update( 1 / 60 ); for ( const k in st.screens ) st.screens[ k ].update( 1 / 60 ); if ( st.screens.route.draw() ) routeN ++; if ( st.screens.log.draw() ) logN ++; }
	check( `cadence: in 2 s active the route repaints ${ routeN }x, the log ${ logN }x`, routeN <= 10 && routeN >= 6 && logN <= 3 );

}

function paints() {

	const app = fakeApp(), st = new NavigationStation( { app }, 1 );
	const cases = {
		'no course': () => {},
		'in-system course': () => { app.course = 'alpha'; },
		'galaxy course, long': () => { app.courseSystem = 'far'; app.courseRoute = [ 'here-sys', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'far' ]; },
		'direct jump': () => { app.courseDirect = true; app.courseRoute = [ 'here-sys', 'far' ]; },
		'loading route': () => { app.courseLoading = true; },
		'in transit': () => { app._travel = true; },
		'autopilot': () => { app.orbit.view = { autopilot: { kind: 'orbit' }, status: 'holding orbit round alpha' }; },
		'no world': () => { app.world = null; },
	};
	for ( const [ name, set ] of Object.entries( cases ) ) {

		set();
		st.error = null;
		for ( const k in st.screens ) { st.screens[ k ].dirty = true; st.screens[ k ].draw(); }
		check( `paint: ${ name }`, ! st.error, st.error );

	}

	_resetForTests();
	const empty = new NavigationStation( { app: fakeApp() }, 1 );
	for ( const k in empty.screens ) empty.screens[ k ].draw();
	check( 'paint: an empty log', ! empty.error, empty.error );
	// the panes wear the holo kit's field ( the browser pane's tint ), translucent, never opaque
	const a = empty.screens.route.ctx.getImageData( 400, 400, 1, 1 ).data[ 3 ];
	check( 'paint: the panes lay the kit\'s translucent field', a > 40 && a < 200, a );
	check( 'pad: a holo kit KeyPad ( lights by key code )', typeof empty.screens.pad.light === 'function' && empty.screens.pad.byId.has( 'KeyJ' ) );

}

async function view() {

	_resetForTests();
	for ( let i = 0; i < 16; i ++ ) logVisit( [ 'torvalds', 'gaearon', 'sindresorhus', 'Ramnet-Lab', 'tj', 'yyx990803', 'addyosmani', 'mrdoob', 'karpathy', 'antirez', 'kentcdodds', 'getify', 'octocat', 'dhh', 'jashkenas', 'here-sys' ][ i ], { kind: i % 4 ? 'star' : 'hole', worlds: 3 + i * 2 } );
	const app = fakeApp();
	app.course = 'gate'; app.courseSystem = 'karpathy'; app.courseRoute = [ 'here-sys', 'mrdoob', 'addyosmani', 'karpathy' ];
	app.orbit.view = { autopilot: { kind: 'course' }, status: 'flying to gate · 12.3 M' };
	const st = new NavigationStation( { app }, 1.5 );
	st.setActive( true ); st.cursor = 2;
	const q = new URLSearchParams( location.search );
	if ( q.get( 'empty' ) ) { app.course = null; app.courseSystem = null; app.orbit.view = { autopilot: null, status: '' }; }
	document.body.style.background = '#02070b';
	const wrap = document.createElement( 'div' );
	wrap.style.cssText = 'display:grid;grid-template-columns:auto auto;gap:16px;padding:16px;align-items:start';
	document.body.appendChild( wrap );
	const s = st.screens;
	for ( const k of [ 'route', 'log', 'pad' ] ) { const c = s[ k ].canvas; c.style.width = ( s[ k ].width * ( k === 'log' ? 0.6 : 0.62 ) ) + 'px'; c.style.mixBlendMode = 'screen'; wrap.appendChild( c ); }
	const tick = () => { st.update( 1 / 30 ); for ( const k in s ) s[ k ].update( 1 / 30 ); for ( const k in s ) s[ k ].draw(); requestAnimationFrame( tick ); };
	tick();
	await new Promise( ( r ) => setTimeout( r, 600 ) );
	window.__view = st;

}

// the account's live record ( data.account, read through the relay on entering a system ): the route sheet and the log row show its
// repositories, stars and followers instead of only the worlds charted
async function accounts() {

	const reads = [];
	setFetch( async ( url ) => {

		reads.push( url );
		const ok = ( body ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => body } );
		const path = url.startsWith( GH_RELAY ) ? url.slice( GH_RELAY.length ) : '';
		if ( path === 'users/here-sys' ) return ok( { login: 'here-sys', followers: 236552, following: 8, public_repos: 63 } );
		if ( path.startsWith( 'users/here-sys/repos?' ) ) return ok( [ { name: 'a', full_name: 'here-sys/a', stargazers_count: 900, forks_count: 3, pushed_at: '2026-01-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z' } ] );
		return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ) };

	} );
	const app = fakeApp(), st = new NavigationStation( { app }, 1 );
	logVisit( 'here-sys', { kind: 'star', worlds: 2 } );
	account( 'here-sys' );
	for ( let i = 0; i < 100 && account( 'here-sys', { peek: true } ).status !== 'ok'; i ++ ) await new Promise( ( r ) => setTimeout( r, 10 ) );
	st.cursor = 0;
	const texts = [];
	for ( const k of [ 'route', 'log' ] ) { const s = st.screens[ k ], f = s.ctx.fillText.bind( s.ctx ); s.ctx.fillText = ( t, ...a ) => { texts.push( String( t ) ); return f( t, ...a ); }; s.dirty = true; s.draw(); }
	const all = texts.join( ' | ' );
	check( 'account: read through the relay ( profile, repositories, starred )', reads.length === 3 && reads.every( ( u ) => u.startsWith( GH_RELAY ) ), reads.join( ' ' ) );
	check( 'account: the route sheet shows the system\'s repositories, stars and followers', /here-sys · 63 repos · ★ 900 · 237k followers/.test( all ), all.slice( 0, 400 ) );
	check( 'account: its log row shows them too', /^63 repos · ★ 900 · 1 visit$/m.test( texts.join( '\n' ) ), all.slice( - 400 ) );

}

const q = new URLSearchParams( location.search );
try {

	if ( q.get( 'view' ) ) await view();
	else { layout(); actions(); paints(); await accounts(); }

} catch ( e ) { check( 'no exception', false, e.stack ); }
window.__result = { checks };
