// The cockpit's live screens and the screen zoom, run by test/run.mjs ( node test/run.mjs cockpit-live ). Each case boots the real app
// in a frame:
//   live      flight, clocks, nav and galaxy change on their own; the values are finite and right ( galaxy total, system, selection,
//             course ); the screens' cost per frame stays under 1 ms; respawn, pause and resume, and explore -> cockpit keep the
//             clocks running forward
//   zoom      a real click on each screen zooms onto it: the screen sits beyond the camera's near plane ( it used to be clipped away
//             and the view went black ), the zoomed screen still repaints, Esc goes back to the seat and the seat's near plane
//   midzoom   every screen, at two aspect ratios ( 1440 x 900 and 1920 x 900, the site's stage ): frame by frame through the zoom
//             animation the screen's four corners stay in front of the camera's near plane, the eye stays clear of the screen's
//             bezel, and the screen's pixels in the rendered frame carry its lettering ( the brightest at least 25 / 255 ) ( it went blank mid-move, and cut through the panel )
//   glass     the planet card is projected on the glass in the cockpit, wholly on the pane starboard of the centre pane ( none of it on
//             the centre pane ), moves with the head, stays clickable; flat in explore
//   phone     on a 390 x 844 view the zoomed screen prints at a readable scale and pans with a drag
//   travel    during a jump no screen prints garbage; after it the worlds, nav and galaxy screens show the new system
//   embed     the embedded cockpit ( ?embed=1 ) runs the same live screens after ramnet:resume
//   opening   the screens print no garbage while the opening plays in the cockpit; the NAV plot answers no pointer then
//   navpick   the NAV plot's markers: hovering one rings and names it on the plot ( and from the seat shows the holo HUD's popup ),
//             a click from the seat zooms and selects, on the zoomed plot a click selects as a click on the planet does ( the
//             app's selection, the worlds list, the card ) and a click on the empty plot clears it; on a phone a tap selects once
//             zoomed and a drag still pans; embedded, a NAV click posts ramnet:selected
import * as SHIP_GEO from '../src/ship/ShipGeometry.js';
import { projectCabin } from '../src/hud/HoloHud.js';
const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const BAD = /NaN|Infinity|undefined/;

function boot( src, w, h ) {

	const fr = document.createElement( 'iframe' );
	fr.allow = 'autoplay';
	fr.src = src;
	if ( w ) { fr.style.width = w + 'px'; fr.style.height = h + 'px'; fr.style.right = 'auto'; fr.style.bottom = 'auto'; }
	document.body.appendChild( fr );
	return fr;

}

async function start( fr ) {

	return until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );

}

function pointer( app, type, x, y, buttons = 0, pointerType = 'mouse' ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.PointerEvent( type, { clientX: x, clientY: y, button: 0, buttons, pointerType, pointerId: 1, isPrimary: true, bubbles: true } ) );

}

async function click( app, x, y ) {

	pointer( app, 'pointerdown', x, y, 1 );
	await wait( 30 );
	pointer( app, 'pointerup', x, y, 0 );

}

function key( app, code ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code === 'Escape' ? 'Escape' : code, bubbles: true } ) );
	setTimeout( () => W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code, key: code, bubbles: true } ) ), 40 );

}

// everything the screens print, as text
function printed( app ) {

	const s = app.cockpit.screens;
	return { flight: s.flight.key, clocks: s.clocks.ship + ' ' + s.clocks.outside + ' ' + s.clocks.dilation, nav: s.nav.readout + ' ' + s.nav.system + ' ' + s.nav.course + ' ' + s.nav.selected, galaxy: JSON.stringify( s.galaxy.g ) };

}

const secs = ( str ) => { const m = /(?:(\d+)d )?(\d+):(\d+):(\d+)(?:\.(\d))?/.exec( str ); return m ? ( + ( m[ 1 ] || 0 ) ) * 86400 + m[ 2 ] * 3600 + m[ 3 ] * 60 + ( + m[ 4 ] ) + ( + ( m[ 5 ] || 0 ) ) / 10 : NaN; };

// a screen's centre in the view, turning the head toward it when it is off the view
async function screenXY( app, k ) {

	const W = app.engine.canvas.ownerDocument.defaultView, ck = app.cockpit;
	let xy = ck.screenCenter( k, W.innerWidth, W.innerHeight );
	if ( ! xy ) { const q = ck.quads[ k ]; ck.yawT = Math.atan2( - q.center.x, - q.center.z ); await wait( 900 ); xy = ck.screenCenter( k, W.innerWidth, W.innerHeight ); }
	return xy;

}

// css px of a point ( u, v ) on a screen for the current head pose, or null when behind the eye
function screenUV( app, k, u, v ) {

	const W = app.engine.canvas.ownerDocument.defaultView, ck = app.cockpit, q = ck.quads[ k ];
	const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h ).sub( ck.eye ).applyQuaternion( ck.headQuat.clone().invert() );
	if ( p.z > - 1e-3 ) return null;
	const f = W.innerHeight / 2 / ck.th;
	return [ W.innerWidth / 2 + p.x / - p.z * f, W.innerHeight / 2 - p.y / - p.z * f ];

}

// the NAV marker farthest from its neighbours ( and from the craft ), skipping some: a clean target for the pointer
function loneMarker( nav, skip = [] ) {

	let best = null, bd = - 1;
	for ( const b of nav.bodies ) {

		if ( skip.includes( b.name ) || b.worm ) continue;
		const m = nav.markerUV( b.name );
		let d = Infinity;
		for ( const o of nav.bodies ) if ( o !== b ) { const n = nav.markerUV( o.name ); d = Math.min( d, Math.hypot( ( m.u - n.u ) * nav.width, ( m.v - n.v ) * nav.height ) ); }
		if ( d > bd ) { bd = d; best = b.name; }

	}

	return best;

}

const selName = ( app ) => app.selected >= 0 ? app._bodyName( app.world.bodies[ app.selected ] ) : null;

async function navpick() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'navpick: app did not start' );
	app.adaptive = false;
	const ck = app.cockpit, s = ck.screens, nav = s.nav, cv = app.engine.canvas;
	fr.contentWindow.__resetFlight();
	await wait( 600 );
	await screenXY( app, 'nav' );
	await until( () => nav.pickable && nav.bodies.length > 1, 5000 );

	// from the seat: hover a marker, the plot rings and names it, the holo HUD shows its popup, the cursor is a hand
	const a = loneMarker( nav );
	let m = nav.markerUV( a ), xy = screenUV( app, 'nav', m.u, m.v );
	pointer( app, 'pointermove', xy[ 0 ], xy[ 1 ] );
	await wait( 250 );
	const pop = app.holo.pop;
	check( 'navpick: from the seat, hovering a NAV marker names it on the plot and in the holo popup', nav.hoverBody && nav.hoverBody.name === a && ! pop.hidden && pop.textContent.includes( a ) && cv.style.cursor === 'pointer',
		`hover ${ nav.hoverBody && nav.hoverBody.name }, popup ${ pop.hidden ? 'hidden' : pop.textContent }, cursor ${ cv.style.cursor }` );

	// a click on it from the seat zooms onto NAV and selects the planet
	m = nav.markerUV( a ); xy = screenUV( app, 'nav', m.u, m.v );
	await click( app, xy[ 0 ], xy[ 1 ] );
	await until( () => ck.zoomK >= 1, 4000 );
	await wait( 400 );
	check( 'navpick: a click on a NAV marker from the seat zooms onto NAV and selects it', ck.zoomName === 'nav' && selName( app ) === a && nav.selected === a && s.worlds.sel === a && app._cardName === a,
		`zoom ${ ck.zoomName }, app ${ selName( app ) }, nav ${ nav.selected }, worlds ${ s.worlds.sel }, card ${ app._cardName }` );

	// zoomed: hover another marker, then the empty plot ( hand, then plain cursor )
	const b = loneMarker( nav, [ a ] );
	m = nav.markerUV( b ); xy = screenUV( app, 'nav', m.u, m.v );
	pointer( app, 'pointermove', xy[ 0 ], xy[ 1 ] );
	await wait( 150 );
	const hov = nav.hoverBody && nav.hoverBody.name, cur = cv.style.cursor;
	const exy = screenUV( app, 'nav', 0.5, 0.06 ); // the header: on the screen, no marker
	pointer( app, 'pointermove', exy[ 0 ], exy[ 1 ] );
	await wait( 150 );
	check( 'navpick: zoomed, hovering a marker names it and shows the hand, elsewhere the plain cursor', hov === b && cur === 'pointer' && ! nav.hoverBody && cv.style.cursor === 'default', `hover ${ hov } ${ cur }, off ${ nav.hoverBody && nav.hoverBody.name } ${ cv.style.cursor }` );

	// zoomed: a click selects it, the same state as a click on the planet ( selectByName )
	m = nav.markerUV( b ); xy = screenUV( app, 'nav', m.u, m.v );
	await click( app, xy[ 0 ], xy[ 1 ] );
	await wait( 500 );
	const got = { app: selName( app ), nav: nav.selected, worlds: s.worlds.sel, card: app._cardName, ui: app.ui.selected, zoom: ck.zoomName };
	app.selectByName( null ); await wait( 100 );
	app.selectByName( b ); await wait( 500 );
	const ref = { app: selName( app ), nav: nav.selected, worlds: s.worlds.sel, card: app._cardName, ui: app.ui.selected, zoom: ck.zoomName };
	check( 'navpick: zoomed, a click on a marker selects it as a click on the planet does, and keeps the zoom', got.app === b && JSON.stringify( got ) === JSON.stringify( ref ), `${ JSON.stringify( got ) } vs ${ JSON.stringify( ref ) }` );

	// zoomed: a click on the empty plot clears the selection, as a click on nothing in the view
	let empty = null;
	for ( const [ u, v ] of [ [ 0.2, 0.25 ], [ 0.8, 0.25 ], [ 0.2, 0.33 ], [ 0.8, 0.33 ], [ 0.12, 0.5 ], [ 0.88, 0.5 ] ] ) if ( nav.onPlot( u, v ) && ! nav.bodyAt( u, v, { px: 1 } ) ) { empty = [ u, v ]; break; }
	if ( empty ) {

		xy = screenUV( app, 'nav', empty[ 0 ], empty[ 1 ] );
		await click( app, xy[ 0 ], xy[ 1 ] );
		await wait( 400 );

	}

	check( 'navpick: zoomed, a click on the empty plot clears the selection and keeps the zoom', empty && app.selected < 0 && ! app._cardName && ck.zoomName === 'nav', `spot ${ empty }, selected ${ app.selected }, zoom ${ ck.zoomName }` );
	key( app, 'Escape' );
	await until( () => ck.zoomName === null, 4000 );
	fr.remove();

	// a phone: the first tap zooms, a tap on a marker selects, a drag pans and selects nothing
	const pf = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5', 390, 844 );
	const pa = await start( pf );
	if ( ! pa ) throw new Error( 'navpick: phone app did not start' );
	pa.adaptive = false;
	const pk = pa.cockpit, pn = pk.screens.nav;
	pf.contentWindow.__resetFlight();
	await wait( 500 );
	const pxy = await screenXY( pa, 'nav' );
	const tap = async ( x, y ) => { pointer( pa, 'pointerdown', x, y, 1, 'touch' ); await wait( 30 ); pointer( pa, 'pointerup', x, y, 0, 'touch' ); };
	await until( () => pn.pickable && pn.bodies.length > 1, 5000 );
	await tap( pxy[ 0 ], pxy[ 1 ] );
	await until( () => pk.zoomK >= 1, 4000 );
	await wait( 300 );
	const c = loneMarker( pn );
	let pm = pn.markerUV( c ), pp = screenUV( pa, 'nav', pm.u, pm.v );
	const W = pf.contentWindow;
	if ( pp[ 0 ] < 10 || pp[ 0 ] > W.innerWidth - 10 ) {

		// off the view on the panned screen: pan there first ( the content follows the finger )
		const dx = Math.max( - 300, Math.min( 300, W.innerWidth / 2 - pp[ 0 ] ) );
		pointer( pa, 'pointerdown', 195, 420, 1, 'touch' );
		for ( let i = 1; i <= 10; i ++ ) { pointer( pa, 'pointermove', 195 + dx * i / 10, 420, 1, 'touch' ); await wait( 16 ); }
		pointer( pa, 'pointerup', 195 + dx, 420, 0, 'touch' );
		await wait( 300 );
		pm = pn.markerUV( c ); pp = screenUV( pa, 'nav', pm.u, pm.v );

	}

	pa.selectByName( null );
	await wait( 100 );
	await tap( pp[ 0 ], pp[ 1 ] );
	await wait( 500 );
	check( 'navpick phone: once zoomed, a tap on a NAV marker selects it', pk.zoomName === 'nav' && selName( pa ) === c && pn.selected === c, `zoom ${ pk.zoomName }, selected ${ selName( pa ) }, want ${ c } at ${ pp.map( Math.round ) }` );
	const p0 = pk.zoomPan;
	pa.selectByName( null );
	await wait( 100 );
	pm = pn.markerUV( c ); pp = screenUV( pa, 'nav', pm.u, pm.v );
	const dir = p0 > - pk.zoomPanMax + 0.01 ? 1 : - 1; // drag toward the side with room to pan
	pointer( pa, 'pointerdown', pp[ 0 ], pp[ 1 ], 1, 'touch' );
	for ( let i = 1; i <= 8; i ++ ) { pointer( pa, 'pointermove', pp[ 0 ] + dir * i * 20, pp[ 1 ], 1, 'touch' ); await wait( 16 ); }
	pointer( pa, 'pointerup', pp[ 0 ] + dir * 160, pp[ 1 ], 0, 'touch' );
	await wait( 300 );
	check( 'navpick phone: a drag that starts on a marker pans and selects nothing', pk.zoomPan !== p0 && pa.selected < 0 && pk.zoomName === 'nav', `pan ${ p0.toFixed( 3 ) } -> ${ pk.zoomPan.toFixed( 3 ) } of ${ pk.zoomPanMax.toFixed( 3 ) }, selected ${ selName( pa ) }` );
	pf.remove();

}

async function live() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'live: app did not start' );
	app.adaptive = false;
	const s = app.cockpit.screens;
	await wait( 600 );
	const a = printed( app ), ta = secs( s.clocks.ship );
	const navA = JSON.stringify( s.nav.ship );
	await wait( 1500 );
	const b = printed( app ), tb = secs( s.clocks.ship );
	check( 'live: the clocks tick ( tenths ) and the dilation shows', tb > ta && tb - ta < 4 && /^dt|x\d/.test( s.clocks.dilation ) && s.clocks.outside.startsWith( '+' ), `${ a.clocks } -> ${ b.clocks }` );
	check( 'live: the flight screen changes as the craft moves', a.flight !== b.flight && ! BAD.test( b.flight ) && /\d\.\d{3} c/.test( b.flight ), `${ a.flight } -> ${ b.flight }` );
	check( 'live: the craft moves on the nav plot', JSON.stringify( s.nav.ship ) !== navA && Number.isFinite( s.nav.ship.heading ), `${ navA } -> ${ JSON.stringify( s.nav.ship ) }` );
	const g = s.galaxy.g, gx = app.galaxy;
	check( 'live: the galaxy screen shows the live count, the system and its wormholes', g.systems === ( gx.total || gx.accounts.size ) && g.system === app.world.login && g.wormholes === app.world.bodies.filter( ( x ) => x.kind === 'wormhole' && ! x.prologue ).length, b.galaxy );
	const cost = app._ckFeed.ms + app.cockpit.ms;
	check( 'live: the feed, paints and uploads cost under 1 ms per frame', cost < 1, `feed ${ app._ckFeed.ms.toFixed( 3 ) } ms, screens ${ app.cockpit.ms.toFixed( 3 ) } ms` );

	// selection from the app ( the holo HUD, the site ) reaches the worlds list and the nav plot
	const planets = app.world.bodies.filter( ( x ) => x.kind === 'planet' );
	const pick = planets[ Math.min( 4, planets.length - 1 ) ].repo.name;
	app.selectByName( pick );
	await wait( 500 );
	check( 'live: a selection in the app highlights the planet on the worlds and nav screens', s.worlds.sel === pick && s.nav.selected === pick && s.flight.f.target === pick, `worlds ${ s.worlds.sel }, nav ${ s.nav.selected }, target ${ s.flight.f.target }` );
	// and a click on a worlds row selects in the app
	const other = planets[ Math.min( 6, planets.length - 1 ) ].repo.name;
	const rc = s.worlds.rowCenter( other );
	app._cockpitAction( s.worlds.hit( rc.u, rc.v ) );
	await wait( 400 );
	check( 'live: a worlds row click selects the planet in the app', app.selected >= 0 && app._bodyName( app.world.bodies[ app.selected ] ) === other && s.nav.selected === other, `app ${ app.selected >= 0 ? app._bodyName( app.world.bodies[ app.selected ] ) : 'none' }` );
	app._cockpitAction( { type: 'fly', name: other } );
	await wait( 400 );
	check( 'live: Fly there lays in the course on nav, worlds and flight', s.nav.course === other && s.worlds.course === other && s.flight.f.target === other && /\d/.test( s.nav.readout ), `nav ${ s.nav.course } "${ s.nav.readout }", worlds ${ s.worlds.course }` );

	// respawn, pause and resume, explore -> cockpit: the clocks keep going forward, nothing prints garbage
	const t1 = secs( s.clocks.ship );
	window.__resetFlight = fr.contentWindow.__resetFlight;
	fr.contentWindow.__resetFlight();
	await wait( 600 );
	const t2 = secs( s.clocks.ship );
	check( 'live: a respawn does not wind the ship clock back', t2 >= t1, `${ t1 } -> ${ t2 }` );
	app.setPaused( true );
	await wait( 800 );
	const tp = secs( s.clocks.ship );
	app.setPaused( false );
	await wait( 800 );
	const tr = secs( s.clocks.ship ), pr = printed( app );
	check( 'live: after pause and resume the clocks run on, with sane values', tr > tp && tr - tp < 3 && ! BAD.test( JSON.stringify( pr ) ), `${ tp } -> ${ tr }, ${ pr.flight }` );
	app.setMode( 'explore' );
	await wait( 800 );
	app.setMode( 'cockpit' );
	await wait( 700 );
	const pe = printed( app ), te = secs( s.clocks.ship );
	check( 'live: explore -> cockpit keeps sane, current values', te >= tr && ! BAD.test( JSON.stringify( pe ) ) && /FLYING/.test( pe.flight ), `${ te }, ${ pe.flight }` );
	fr.remove();

}

async function zoom() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'zoom: app did not start' );
	app.adaptive = false;
	const ck = app.cockpit, W = fr.contentWindow;
	await wait( 400 );
	for ( const k of [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ] ) {

		fr.contentWindow.__resetFlight(); // keep clear of the hole for the whole run
		const xy = await screenXY( app, k );
		if ( ! xy ) { check( `zoom ${ k }: on the view`, false, 'not on screen' ); continue; }
		// over a screen, never a planet behind it: the click is the screen's ( a worlds click lands on a row and still zooms )
		await click( app, xy[ 0 ], xy[ 1 ] );
		await until( () => ck.zoomK >= 1, 4000 );
		await wait( 200 );
		const q = ck.quads[ k ];
		const dist = ck.eye.clone().sub( q.center ).dot( q.normal ); // ship metres, eye to the screen's plane
		const nearM = app.camera.near * 300;
		const inView = ck.screenCenter( k, W.innerWidth, W.innerHeight );
		const before = ck.last[ k ];
		await wait( 700 );
		const clear = app.ui.el.dataset.zoom === 'on' && W.getComputedStyle( app.ui.el.querySelector( '.hotkeys' ) ).opacity === '0' && ! app.holoShown;
		const repaint = k === 'clocks' || k === 'flight' || k === 'nav' ? ck.last[ k ] > before : true;
		check( `zoom ${ k }: the screen is in front of the near plane and fills the view`, ck.zoomName === k && nearM < dist * 0.9 && inView && Math.abs( inView[ 1 ] - W.innerHeight / 2 ) < W.innerHeight * 0.1 && repaint && clear,
			`legend and holo HUD off ${ clear }, eye ${ ( dist * 100 ).toFixed( 1 ) } cm from the screen, near ${ ( nearM * 100 ).toFixed( 1 ) } cm, centre ${ inView ? inView.map( Math.round ) : 'off' }, repaint ${ repaint }` );
		key( app, 'Escape' );
		await until( () => ck.zoomName === null, 4000 );
		ck.yawT = 0;
		await wait( 300 );
		const back = app.ui.el.dataset.zoom === 'off' && app.holoShown;
		check( `zoom ${ k }: Esc goes back to the seat, its near plane, the legend and the holo HUD`, back && ck.zoomName === null && Math.abs( app.camera.near * 300 - 0.12 ) < 1e-6 && app.mode === 'cockpit', `back ${ back }, zoom ${ ck.zoomName }, near ${ ( app.camera.near * 300 ).toFixed( 3 ) } m, mode ${ app.mode }` );

	}

	// the holo HUD keeps its lines off the zoomed screen
	const xy = await screenXY( app, 'flight' );
	await click( app, xy[ 0 ], xy[ 1 ] );
	await until( () => ck.zoomK >= 1, 4000 );
	await wait( 300 );
	const rects = app._cockpitRects();
	const cover = rects.some( ( r ) => r[ 0 ] <= W.innerWidth * 0.3 && r[ 2 ] >= W.innerWidth * 0.7 && r[ 1 ] <= W.innerHeight * 0.3 && r[ 3 ] >= W.innerHeight * 0.7 );
	check( 'zoom: the zoomed screen is kept clear of the holo HUD lines', cover, JSON.stringify( rects.map( ( r ) => r.map( Math.round ) ) ) );
	key( app, 'Escape' );
	await until( () => ck.zoomName === null, 4000 );

	// the galaxy screen zooms on a click; its open chart line opens the chart
	const gxy = await screenXY( app, 'galaxy' );
	await click( app, gxy[ 0 ], gxy[ 1 ] );
	await until( () => ck.zoomK >= 1, 4000 );
	const gq = ck.quads.galaxy, gh = W.innerHeight / 2 / Math.tan( app.camera.fov * Math.PI / 360 );
	const gc = ck.screenCenter( 'galaxy', W.innerWidth, W.innerHeight );
	const gd = ck.eye.clone().sub( gq.center ).dot( gq.normal );
	await click( app, gc[ 0 ] - 0.3 * gq.w / gd * gh, gc[ 1 ] + 0.4 * gq.h / gd * gh ); // u 0.2, v 0.9
	await wait( 400 );
	check( 'zoom: on the zoomed galaxy screen, the open chart line opens the chart', app.clockPaused === true, `clockPaused ${ app.clockPaused }` );
	app.ui._toggleGalaxy( false );
	fr.remove();

}

// the planet card: on the windshield glass in the cockpit ( a matrix3d onto a fixed patch of glass ), a flat card in explore
// one frame stepped by hand into a texture we read back ( the engine's own loop is stopped )
async function midzoomAt( w, h ) {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5&dpr=1', w, h );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'midzoom: app did not start' );
	const W = fr.contentWindow, ck = app.cockpit, cam = app.camera;
	const { Texture } = await W.eval( "import( '/src/engine/gpu/Texture.js' )" );
	const { GPU } = await W.eval( "import( '/src/engine/gpu/GPU.js' )" );
	const { readTexture } = await W.eval( "import( '/src/engine/gpu/Readback.js' )" );
	app.engine.stop();
	app.adaptive = false;
	await wait( 200 );
	const out = new Texture( { label: 'midzoom out', width: w, height: h, format: app.post.outputFormat, usage: [ 'sample', 'render', 'copySrc' ] } );
	app.post.outputTexture = out;
	app.post.outputSize = { width: w, height: h };
	const bgra = app.post.outputFormat.startsWith( 'bgra' );
	const step = async ( n ) => { for ( let i = 0; i < n; i ++ ) { app._frame( 1 / 60 ); await GPU.queue.onSubmittedWorkDone(); } };
	const v = new cam.position.constructor();
	await step( 20 );

	for ( const k of [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ] ) {

		W.__resetFlight();
		let xy = ck.screenCenter( k, w, h );
		if ( ! xy ) { const d = ck.quads[ k ].center.clone().sub( ck.eye ); ck.yawT = Math.atan2( - d.x, - d.z ); ck.pitchT = Math.min( 0.87, Math.atan2( d.y, Math.hypot( d.x, d.z ) ) ); await step( 60 ); xy = ck.screenCenter( k, w, h ); }
		if ( ! xy ) { check( `midzoom ${ w }x${ h } ${ k }: on the view`, false, 'not on screen' ); continue; }
		await click( app, xy[ 0 ], xy[ 1 ] );
		const q = ck.quads[ k ], mesh = ck.meshes[ k ];
		const series = [];
		let minGap = Infinity, minEye = Infinity, dimmest = Infinity, at = '', samples = 0;
		for ( let f = 0; f < 90 && ! ( ck.zoomK >= 1 && f > 75 ); f ++ ) {

			await step( 1 );
			// geometry, exactly as the renderer had it this frame: each corner's depth past the near plane ( ship metres )
			cam.updateMatrixWorld();
			const inv = cam.matrixWorld.clone().invert();
			mesh.updateWorldMatrix( true, false );
			const pts = [];
			for ( const [ su, sv ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

				v.copy( q.center ).addScaledVector( q.right, su * q.w / 2 ).addScaledVector( q.up, sv * q.h / 2 );
				mesh.localToWorld( v );
				const c = v.clone().applyMatrix4( inv );
				minGap = Math.min( minGap, ( - c.z - cam.near ) * 300 );
				v.project( cam );
				pts.push( [ ( v.x * 0.5 + 0.5 ) * w, ( 0.5 - v.y * 0.5 ) * h ] );

			}

			minEye = Math.min( minEye, ck.eye.clone().sub( q.center ).dot( q.normal ) - cam.near * 300 );
			if ( f % 3 !== 0 && ck.zoomK < 1 ) continue;
			// pixels: the middle 60 % of the screen's projected box, clipped to the view, must carry its lit content
			const xs = pts.map( ( p ) => p[ 0 ] ), ys = pts.map( ( p ) => p[ 1 ] );
			let x0 = Math.min( ...xs ), x1 = Math.max( ...xs ), y0 = Math.min( ...ys ), y1 = Math.max( ...ys );
			const cx = ( x0 + x1 ) / 2, cy = ( y0 + y1 ) / 2;
			x0 = Math.max( 0, Math.round( cx - ( cx - x0 ) * 0.6 ) ); x1 = Math.min( w - 1, Math.round( cx + ( x1 - cx ) * 0.6 ) );
			y0 = Math.max( 0, Math.round( cy - ( cy - y0 ) * 0.6 ) ); y1 = Math.min( h - 1, Math.round( cy + ( y1 - cy ) * 0.6 ) );
			if ( x1 - x0 < 8 || y1 - y0 < 8 ) continue;
			const px = new Uint8Array( ( await readTexture( out ) ).data );
			const row = px.length / h;
			let top = 0;
			const sx = Math.max( 1, ( x1 - x0 ) >> 6 ), sy = Math.max( 1, ( y1 - y0 ) >> 6 );
			for ( let y = y0; y <= y1; y += sy ) for ( let x = x0; x <= x1; x += sx ) {

				const i = y * row + x * 4, r = px[ bgra ? i + 2 : i ], g = px[ i + 1 ], b = px[ bgra ? i : i + 2 ];
				const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
				if ( l > top ) top = l;

			}

			samples ++;
			series.push( ck.zoomK.toFixed( 2 ) + ':' + Math.round( top ) );
			if ( top < dimmest ) { dimmest = top; at = `k ${ ck.zoomK.toFixed( 2 ) }`; }

		}

		check( `midzoom ${ w }x${ h } ${ k }: through the whole zoom the screen stays in front of the near plane, the eye clear of its bezel, its content drawn`,
			ck.zoomName === k && ck.zoomK >= 1 && minGap > 0 && minEye > 0.02 && samples >= 10 && dimmest >= 25,
			`nearest corner ${ ( minGap * 100 ).toFixed( 1 ) } cm past the near plane, eye ${ ( minEye * 100 ).toFixed( 1 ) } cm out beyond near, dimmest frame's brightest screen pixel ${ Math.round( dimmest ) } / 255 ( ${ at } ), ${ samples } samples${ dimmest >= 25 ? '' : ', series ' + series.join( ' ' ) }` );
		key( app, 'Escape' );
		for ( let i = 0; i < 120 && ck.zoomName !== null; i ++ ) await step( 1 );
		ck.yawT = 0; ck.pitchT = 0;
		await step( 50 );

	}

	fr.remove();

}

async function midzoom() {

	await midzoomAt( 1440, 900 );
	await midzoomAt( 1920, 900 );

}

async function glass() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'glass: app did not start' );
	app.adaptive = false;
	const ck = app.cockpit, W = fr.contentWindow, card = app.holo.card;
	await wait( 400 );
	const planets = app.world.bodies.filter( ( x ) => x.kind === 'planet' );
	app.selectByName( planets[ Math.min( 3, planets.length - 1 ) ].repo.name );
	await until( () => ! card.hidden && /matrix3d/.test( card.style.transform ), 5000 );
	await wait( 800 );
	const box = () => { const r = card.getBoundingClientRect(); return [ r.left, r.top, r.right, r.bottom ]; };
	const poly = ck.windowPolygon( W.innerWidth, W.innerHeight, app.camera.fov );
	const inside = ( x, y ) => app.cockpit.constructor.inWindow( poly, x, y );
	const b0 = box();
	const onGlass = app.holo.el.classList.contains( 'glass' ) && /matrix3d/.test( card.style.transform ) && inside( b0[ 0 ] + 8, b0[ 3 ] - 8 ) && inside( ( b0[ 0 ] + b0[ 2 ] ) / 2, b0[ 3 ] - 8 ) && app.holo.el.style.clipPath.startsWith( 'path' );
	check( 'glass: in the cockpit the planet card is projected on the glass, its foot on the forward window', onGlass, `glass ${ app.holo.el.classList.contains( 'glass' ) }, box ${ b0.map( Math.round ) }` );
	// the card's patch lies on the pane starboard of the centre pane ( cockpitWindows index 1 ), wholly, and nowhere on the centre
	// ( front ) pane
	const wins = SHIP_GEO.cockpitWindows(), fov = app.camera.fov;
	const paneOf = ( i ) => projectCabin( wins.find( ( w ) => w.index === i ).pts, ck, W.innerWidth, W.innerHeight, fov, [] );
	const star = paneOf( 1 ), front = paneOf( 0 ), q = app.holo._quad, corners = [ 0, 2, 4, 6 ].map( ( k ) => [ q[ k ], q[ k + 1 ] ] );
	const inPane = ( p, x, y ) => p && app.cockpit.constructor.inWindow( [ p ], x, y );
	const onStar = corners.every( ( c ) => inPane( star, c[ 0 ], c[ 1 ] ) ) && inPane( star, ( b0[ 0 ] + b0[ 2 ] ) / 2, ( b0[ 1 ] + b0[ 3 ] ) / 2 );
	const offFront = ! corners.some( ( c ) => inPane( front, c[ 0 ], c[ 1 ] ) ) && ! inPane( front, ( b0[ 0 ] + b0[ 2 ] ) / 2, ( b0[ 1 ] + b0[ 3 ] ) / 2 );
	check( 'glass: the card lies wholly on the pane starboard of the centre pane, none of it on the centre pane', app.holo.pane && onStar && offFront && b0[ 2 ] < W.innerWidth - 8,
		`pane ${ app.holo.pane }, quad ${ q.map( Math.round ) }, starboard pane ${ star && star.map( Math.round ) }, centre pane ${ front && front.map( Math.round ) }` );
	const sw = Math.max( star[ 0 ], star[ 2 ], star[ 4 ], star[ 6 ] ) - Math.min( star[ 0 ], star[ 2 ], star[ 4 ], star[ 6 ] );
	check( 'glass: the card fills most of that pane\'s width ( fitted to it )', ( b0[ 2 ] - b0[ 0 ] ) > 0.6 * sw, `card ${ Math.round( b0[ 2 ] - b0[ 0 ] ) } px of the pane's ${ Math.round( sw ) } px` );
	const rects = app._cockpitRects();
	const offDash = ! rects.some( ( r ) => r[ 0 ] < b0[ 2 ] - 8 && r[ 2 ] > b0[ 0 ] + 8 && r[ 1 ] < b0[ 3 ] - 8 && r[ 3 ] > b0[ 1 ] + 8 );
	check( 'glass: the card keeps off the dashboard screens', offDash, `card ${ b0.map( Math.round ) }, screens ${ JSON.stringify( rects.map( ( r ) => r.map( Math.round ) ) ) }` );
	ck.yawT = 0.3; ck.pitchT = 0.08;
	await wait( 1000 );
	const b1 = box();
	const sh = ( b1[ 3 ] - b1[ 1 ] ) / ( b0[ 3 ] - b0[ 1 ] );
	// Asterline's tall front pane places the card higher: yaw and pitch partly cancel its vertical
	// displacement. Require vertical movement plus perspective scale change, not the old cabin's 5 px.
	check( 'glass: the card moves with the glass when the head turns', b1[ 0 ] - b0[ 0 ] > 100 && Math.abs( b1[ 1 ] - b0[ 1 ] ) > 1 && Math.abs( sh - 1 ) > 0.02 && ! card.hidden, `left ${ Math.round( b0[ 0 ] ) } -> ${ Math.round( b1[ 0 ] ) }, top ${ Math.round( b0[ 1 ] ) } -> ${ Math.round( b1[ 1 ] ) }, height x${ sh.toFixed( 2 ) }` );
	ck.yawT = 0; ck.pitchT = 0;
	await wait( 900 );
	const x = card.querySelector( '.hc-x' ).getBoundingClientRect();
	const hit = W.document.elementFromPoint( ( x.left + x.right ) / 2, ( x.top + x.bottom ) / 2 );
	const link = card.querySelector( '.hc-links a' ), lr = link && link.getBoundingClientRect();
	const hitLink = lr && W.document.elementFromPoint( ( lr.left + lr.right ) / 2, ( lr.top + lr.bottom ) / 2 );
	check( 'glass: the card shows all of its content ( its patch is fitted to its full height )', card.scrollHeight <= card.offsetHeight + 1, `content ${ card.scrollHeight } px, card ${ card.offsetHeight } px` );
	check( 'glass: the projected close control and links are under the pointer where they are drawn', hit && hit.closest( '.hc-x' ) && ( ! link || ( hitLink && hitLink.closest( 'a' ) === link ) ), `close ${ hit ? hit.className : 'none' }, link ${ hitLink ? hitLink.tagName : 'none' }` );
	hit.closest( '.hc-x' ).click();
	await wait( 300 );
	check( 'glass: the projected close control closes the card', card.hidden && app.selected < 0, `hidden ${ card.hidden }, selected ${ app.selected }` );
	app.selectByName( planets[ Math.min( 3, planets.length - 1 ) ].repo.name );
	await until( () => ! card.hidden, 4000 );
	key( app, 'Escape' );
	await wait( 300 );
	check( 'glass: Esc closes the card on the glass', card.hidden, `hidden ${ card.hidden }` );
	app.setMode( 'explore' );
	await wait( 500 );
	app.selectByName( planets[ Math.min( 3, planets.length - 1 ) ].repo.name );
	await until( () => ! card.hidden, 4000 );
	await wait( 500 );
	check( 'glass: in explore the card is the flat card again', ! card.hidden && ! app.holo.el.classList.contains( 'glass' ) && ! /matrix3d/.test( card.style.transform ) && ! app.holo.el.style.clipPath, `glass ${ app.holo.el.classList.contains( 'glass' ) }, transform "${ card.style.transform }"` );
	fr.remove();

}

async function phone() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5', 390, 844 );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'phone: app did not start' );
	app.adaptive = false;
	const ck = app.cockpit, W = fr.contentWindow;
	await wait( 400 );
	const xy = await screenXY( app, 'worlds' );
	pointer( app, 'pointerdown', xy[ 0 ], xy[ 1 ], 1, 'touch' );
	await wait( 30 );
	pointer( app, 'pointerup', xy[ 0 ], xy[ 1 ], 0, 'touch' );
	await until( () => ck.zoomK >= 1, 4000 );
	await wait( 200 );
	const q = ck.quads.worlds;
	const dist = ck.eye.clone().sub( q.center ).dot( q.normal );
	const th = Math.tan( app.camera.fov * Math.PI / 360 );
	const scale = q.w / dist * ( W.innerHeight / 2 / th ) / ck.screens.worlds.width; // css px per canvas ( layout ) px
	check( 'phone: the zoomed worlds screen prints at a readable scale', ck.zoomName === 'worlds' && scale >= 0.6, `${ scale.toFixed( 2 ) } css px per canvas px ( 13.8 px text -> ${ ( 13.8 * scale ).toFixed( 1 ) } css px )` );
	const p0 = ck.zoomPan;
	pointer( app, 'pointerdown', 300, 420, 1, 'touch' );
	for ( let i = 1; i <= 8; i ++ ) { pointer( app, 'pointermove', 300 - i * 25, 420, 1, 'touch' ); await wait( 16 ); }
	pointer( app, 'pointerup', 100, 420, 0, 'touch' );
	await wait( 300 );
	check( 'phone: a drag pans along the zoomed screen and keeps the zoom', ck.zoomPan > p0 && ck.zoomName === 'worlds', `pan ${ p0.toFixed( 3 ) } -> ${ ck.zoomPan.toFixed( 3 ) } m of ${ ck.zoomPanMax.toFixed( 3 ) }` );
	fr.remove();

}

async function travel() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'travel: app did not start' );
	app.adaptive = false;
	const s = app.cockpit.screens;
	await wait( 400 );
	const dest = app.world.bodies.find( ( b ) => b.kind === 'wormhole' && app.world.hasSystem( b.login ) ).login;
	app.travel( dest );
	let bad = '', statuses = new Set(), clocks = [];
	await until( () => {

		const p = printed( app );
		if ( BAD.test( JSON.stringify( p ) ) ) bad = JSON.stringify( p );
		statuses.add( s.flight.f.status );
		clocks.push( secs( s.clocks.ship ) );
		return ! app._travel;

	}, 90000 );
	await wait( 900 );
	const mono = clocks.every( ( v, i ) => i === 0 || v >= clocks[ i - 1 ] );
	check( 'travel: no garbage printed during the jump, the clocks keep running', ! bad && mono && clocks.at( - 1 ) > clocks[ 0 ] && statuses.has( 'WORMHOLE' ), bad || `statuses ${ [ ...statuses ].join( ',' ) }, clocks ${ clocks[ 0 ] } -> ${ clocks.at( - 1 ) }` );
	const names = app.world.bodies.filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).map( ( b ) => b.repo.name ).sort().join( ',' );
	check( 'travel: worlds, nav and galaxy show the new system', app.world.login === dest && s.worlds.worlds.map( ( w ) => w.name ).sort().join( ',' ) === names && s.nav.system === dest && s.galaxy.g.system === dest && /FLYING/.test( s.flight.key ),
		`${ dest }: worlds ${ s.worlds.worlds.length }, nav ${ s.nav.system }, galaxy ${ s.galaxy.g.system }, ${ s.flight.f.status }` );
	const nav = s.nav, t = loneMarker( nav ), tm = t && nav.markerUV( t );
	const act = tm && nav.hit( tm.u, tm.v, { zoomed: true, px: 1 } );
	app._cockpitAction( act );
	await wait( 400 );
	check( 'travel: the NAV plot picks the new system\'s planets', nav.pickable && nav.bodies.filter( ( b ) => ! b.worm ).length === names.split( ',' ).length && t && names.split( ',' ).includes( t ) && selName( app ) === t, `pick ${ t }, selected ${ selName( app ) }, markers ${ nav.bodies.length }` );
	fr.remove();

}

async function embed() {

	const msgs = [];
	window.addEventListener( 'message', ( e ) => msgs.push( e.data || {} ) );
	const fr = boot( '/index.html?embed=1&mode=cockpit&prologue=0&scale=0.5' );
	const send = ( d ) => fr.contentWindow.postMessage( d, location.origin );
	await until( () => msgs.some( ( m ) => m.type === 'ramnet:ready' ) );
	send( { type: 'ramnet:resume' } );
	const app = await start( fr );
	if ( ! app ) throw new Error( 'embed: app did not start' );
	app.adaptive = false;
	const s = app.cockpit.screens;
	await wait( 500 );
	const a = printed( app );
	await wait( 1500 );
	const b = printed( app );
	check( 'embed: the cockpit screens run live', a.clocks !== b.clocks && a.flight !== b.flight && ! BAD.test( JSON.stringify( b ) ), `${ a.clocks } -> ${ b.clocks }` );
	const xy = await screenXY( app, 'flight' );
	await click( app, xy[ 0 ], xy[ 1 ] );
	await until( () => app.cockpit.zoomK >= 1, 4000 );
	const q = app.cockpit.quads.flight, dist = app.cockpit.eye.clone().sub( q.center ).dot( q.normal );
	check( 'embed: a zoomed screen sits in front of the near plane', app.cockpit.zoomName === 'flight' && app.camera.near * 300 < dist * 0.9, `eye ${ ( dist * 100 ).toFixed( 1 ) } cm, near ${ ( app.camera.near * 30000 ).toFixed( 1 ) } cm` );
	key( app, 'Escape' );
	await until( () => app.cockpit.zoomName === null, 4000 );
	app.cockpit.yawT = 0;
	await wait( 400 );
	const nav = s.nav, nxy = await screenXY( app, 'nav' );
	await click( app, nxy[ 0 ], nxy[ 1 ] );
	await until( () => app.cockpit.zoomK >= 1 && nav.pickable, 4000 );
	await wait( 300 );
	const pick = loneMarker( nav, [ selName( app ) ] ), m = nav.markerUV( pick ), mxy = screenUV( app, 'nav', m.u, m.v );
	const n0 = msgs.length;
	await click( app, mxy[ 0 ], mxy[ 1 ] );
	await until( () => msgs.slice( n0 ).some( ( x ) => x.type === 'ramnet:selected' ), 3000 );
	const sel = msgs.slice( n0 ).find( ( x ) => x.type === 'ramnet:selected' );
	check( 'embed: a click on a NAV marker selects the planet and posts ramnet:selected to the host', sel && sel.repo === pick && selName( app ) === pick, `posted ${ sel ? sel.repo : 'nothing' }, want ${ pick }, app ${ selName( app ) }` );
	fr.remove();

}

async function opening() {

	const fr = boot( '/index.html?mode=cockpit&scale=0.5' );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'opening: app did not start' );
	let bad = '', seen = 0;
	await until( () => {

		if ( app.cockpit && app.mode === 'cockpit' && app._prologue ) {

			seen ++;
			const p = printed( app );
			if ( BAD.test( JSON.stringify( p ) ) ) bad = JSON.stringify( p );

		}

		return seen > 40;

	}, 15000 );
	check( 'opening: the screens print no garbage while the opening plays', seen > 0 && ! bad, bad || `${ seen } samples, ${ app.cockpit ? app.cockpit.screens.flight.f.status : 'no cockpit' }` );
	const nav = app.cockpit && app.cockpit.screens.nav;
	check( 'opening: the NAV plot answers no pointer while the opening plays', nav && ( ! app._prologue || ( ! nav.pickable && ! nav.hit( 0.5, 0.5, { zoomed: true } ) ) ), `pickable ${ nav && nav.pickable }, prologue ${ !! app._prologue }` );
	fr.remove();

}

try {

	await live();
	await zoom();
	await midzoom();
	await glass();
	await phone();
	await navpick();
	await travel();
	await embed();
	await opening();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
