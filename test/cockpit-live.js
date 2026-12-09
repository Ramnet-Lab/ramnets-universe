// The cockpit's live screens and the screen zoom, run by test/run.mjs ( node test/run.mjs cockpit-live ). Each case boots the real app
// in a frame:
//   live      flight, clocks, nav and galaxy change on their own; the values are finite and right ( galaxy total, system, selection,
//             course ); the screens' cost per frame stays under 1 ms; respawn, pause and resume, and explore -> cockpit keep the
//             clocks running forward
//   zoom      a real click on each screen zooms onto it: the screen sits beyond the camera's near plane ( it used to be clipped away
//             and the view went black ), the zoomed screen still repaints, Esc goes back to the seat and the seat's near plane
//   glass     the planet card is projected on the windshield glass in the cockpit, moves with the head, stays clickable; flat in explore
//   phone     on a 390 x 844 view the zoomed screen prints at a readable scale and pans with a drag
//   travel    during a jump no screen prints garbage; after it the worlds, nav and galaxy screens show the new system
//   embed     the embedded cockpit ( ?embed=1 ) runs the same live screens after ramnet:resume
//   opening   the screens print no garbage while the opening plays in the cockpit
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
	const inside = ( x, y ) => { let c = false; for ( let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2 ) { const xi = poly[ i ], yi = poly[ i + 1 ], xj = poly[ j ], yj = poly[ j + 1 ]; if ( ( yi > y ) !== ( yj > y ) && x < ( xj - xi ) * ( y - yi ) / ( yj - yi ) + xi ) c = ! c; } return c; };
	const b0 = box();
	const onGlass = app.holo.el.classList.contains( 'glass' ) && /matrix3d/.test( card.style.transform ) && inside( b0[ 0 ] + 4, b0[ 1 ] + 4 ) && inside( b0[ 2 ] - 4, b0[ 3 ] - 4 ) && app.holo.el.style.clipPath.startsWith( 'polygon' );
	check( 'glass: in the cockpit the planet card is projected on the windshield glass, inside it', onGlass, `glass ${ app.holo.el.classList.contains( 'glass' ) }, box ${ b0.map( Math.round ) }` );
	const rects = app._cockpitRects();
	const offDash = ! rects.some( ( r ) => r[ 0 ] < b0[ 2 ] - 8 && r[ 2 ] > b0[ 0 ] + 8 && r[ 1 ] < b0[ 3 ] - 8 && r[ 3 ] > b0[ 1 ] + 8 );
	check( 'glass: the card keeps off the dashboard screens', offDash, `card ${ b0.map( Math.round ) }, screens ${ JSON.stringify( rects.map( ( r ) => r.map( Math.round ) ) ) }` );
	ck.yawT = 0.3; ck.pitchT = 0.08;
	await wait( 1000 );
	const b1 = box();
	const sh = ( b1[ 3 ] - b1[ 1 ] ) / ( b0[ 3 ] - b0[ 1 ] );
	check( 'glass: the card moves with the glass when the head turns', b1[ 0 ] - b0[ 0 ] > 100 && Math.abs( b1[ 1 ] - b0[ 1 ] ) > 5 && ! card.hidden, `left ${ Math.round( b0[ 0 ] ) } -> ${ Math.round( b1[ 0 ] ) }, top ${ Math.round( b0[ 1 ] ) } -> ${ Math.round( b1[ 1 ] ) }, height x${ sh.toFixed( 2 ) }` );
	ck.yawT = 0; ck.pitchT = 0;
	await wait( 900 );
	const x = card.querySelector( '.hc-x' ).getBoundingClientRect();
	const hit = W.document.elementFromPoint( ( x.left + x.right ) / 2, ( x.top + x.bottom ) / 2 );
	const link = card.querySelector( '.hc-links a' ), lr = link && link.getBoundingClientRect();
	const hitLink = lr && W.document.elementFromPoint( ( lr.left + lr.right ) / 2, ( lr.top + lr.bottom ) / 2 );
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
	const scale = q.w / dist * ( W.innerHeight / 2 / th ) / ck.screens.worlds.canvas.width; // css px per canvas px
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
	fr.remove();

}

try {

	await live();
	await zoom();
	await glass();
	await phone();
	await travel();
	await embed();
	await opening();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
