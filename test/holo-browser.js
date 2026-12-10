// The holo browser's desk on the bridge ( layout HOLO_BROWSER, src/cockpit/HoloBrowser.js ), run by test/run.mjs ( node test/run.mjs
// holo-browser ). GitHub is mocked ( test/holo-browser-mock.mjs ): the client's fetch is swapped before anything is asked.
//   layout    the pane faces the seated eye and keeps its canvas' aspect, the keyboard lies flat on the desk top under the operator's
//             hands; the pane is in view from the seat at rest, the keys a glance down; from the helm the desk is abeam to port, past Mars; its walk
//             boxes keep off the helm, Mars, the chart table and the science station, and out of the aft perimeter consoles' band
//   app       nothing is fetched before the first approach; F beside the desk sits there ( F elsewhere still sits at the helm ); the
//             flight keys are off there; the real keys type into the address bar and light the desk key; Enter opens the page; a
//             tap on a desk key types it; a click on a link opens it in the hologram, Open on github.com opens a real tab; the wheel
//             scrolls; Esc stands up behind the chair; on foot the keys are the walker's again
import { HOLO_BROWSER, browserQuads, browserSeat, MARS, DEG, SCIENCE_STATION } from '../src/cockpit/layout.js';
import { CABIN_WALK } from '../src/ship/ShipGeometry.js';
import { browserObstacles } from '../src/cockpit/HoloBrowser.js';
import { ghMock } from './holo-browser-mock.mjs';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const f3 = ( v ) => v.toArray().map( ( x ) => x.toFixed( 2 ) ).join( ', ' );

async function run() {

	// ---- layout ----
	const Q = browserQuads(), seat = browserSeat(), B = HOLO_BROWSER;
	{

		const p = Q.web_pane, k = Q.web_keys, [ cw, ch ] = B.canvas.pane, [ kw, kh ] = B.canvas.keys;
		const to = seat.eye.clone().sub( p.center ).normalize();
		check( 'layout: the pane keeps its canvas\' aspect and faces the seated eye ( within the 7 degree tilt below the eye )', Math.abs( p.w / p.h - cw / ch ) < 1e-6 && to.dot( p.normal ) > 0.99, to.dot( p.normal ).toFixed( 4 ) );
		check( 'layout: the keyboard lies flat on the desk top, in front of the seat, its aspect kept', Math.abs( k.normal.y - 1 ) < 1e-9 && Math.abs( k.center.y - ( B.base.y + B.deskY + 0.002 ) ) < 1e-6 && Math.abs( k.w / k.h - kw / kh ) < 1e-6 && k.center.clone().sub( seat.eye ).setY( 0 ).length() < 0.8, f3( k.center ) );
		const th = Math.tan( 40 * DEG ), a = 16 / 9, out = [];
		for ( const [ name, q ] of Object.entries( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const v = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ).sub( seat.eye );
			const pitch = name === 'web_pane' ? B.pitch : - 40 * DEG; // the keys a glance down
			const yaw = seat.yaw, x = v.x * Math.cos( yaw ) - v.z * Math.sin( yaw ), z0 = v.x * Math.sin( yaw ) + v.z * Math.cos( yaw );
			const y = v.y * Math.cos( - pitch ) - z0 * Math.sin( - pitch ), z = v.y * Math.sin( - pitch ) + z0 * Math.cos( - pitch ); // undo the rest pitch
			if ( z >= 0 || Math.abs( x / - z ) > th * a * 0.98 || Math.abs( y / - z ) > th * 1.02 ) out.push( name );

		}
		check( 'layout: the whole pane in view from the seat at rest, the keys with the head bowed to 40 degrees', ! out.length, out.join( ',' ) );
		let maxYaw = - 180;
		for ( const q of Object.values( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p2 = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			maxYaw = Math.max( maxYaw, Math.atan2( p2.x, - p2.z ) / DEG );

		}
		const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) / DEG;
		check( 'layout: from the helm the desk is abeam to port ( over 60 degrees off the bow, clear of Mars )', maxYaw < - 60 && Math.abs( maxYaw ) > Math.abs( marsYaw ) + 20, `nearest ${ maxYaw.toFixed( 1 ) } deg, Mars ${ marsYaw.toFixed( 1 ) }` );
		const ob = CABIN_WALK.obstacles, mine = browserObstacles(), hit = ( a, b ) => a.min[ 0 ] < b.max[ 0 ] && a.max[ 0 ] > b.min[ 0 ] && a.min[ 2 ] < b.max[ 2 ] && a.max[ 2 ] > b.min[ 2 ];
		check( 'layout: the desk\'s walk boxes are registered and keep off the helm, Mars and the chart table', mine.every( ( m ) => ob.some( ( o ) => o.min[ 0 ] === m.min[ 0 ] && o.max[ 2 ] === m.max[ 2 ] ) ) && mine.every( ( m ) => ! [ 0, 1, 2, 3 ].some( ( i ) => hit( m, ob[ i ] ) ) ),
			mine.map( ( b ) => [ b.min[ 0 ], b.min[ 2 ], b.max[ 0 ], b.max[ 2 ] ].map( ( x ) => x.toFixed( 2 ) ).join( ' ' ) ).join( ' | ' ) );
		const sci = SCIENCE_STATION.base;
		check( 'layout: the desk mirrors the science station across the helm', Math.abs( B.base.x + sci.x ) < 0.01 && Math.abs( B.base.z - sci.z ) < 0.01, `${ f3( B.base ) } vs ${ f3( sci ) }` );

	}

	// ---- app ----
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.holoBrowser && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit, ui = app.ui.el, hb = app.holoBrowser, pane = hb.pane;
	app.setHolo( false );
	// GitHub mocked: no network, ever
	const urls = [];
	hb.gh.fetch = async ( url ) => { urls.push( url ); const a = ghMock( url ); return new W.Response( a.body, { status: a.status, headers: a.headers } ); };
	hb.gh.clear();
	const opened = [];
	W.open = ( u, t, f ) => { opened.push( [ u, t, f ] ); return null; };
	// at the page's body, as a real key ( dispatched at the window itself, the window's listeners would run in their order of
	// registration, not capture first )
	const key = ( k, code, down = true, o = {} ) => W.document.body.dispatchEvent( new W.KeyboardEvent( down ? 'keydown' : 'keyup', { key: k, code, bubbles: true, cancelable: true, ...o } ) );
	await wait( 800 );
	check( 'app: the desk, chair, beam and hologram meshes are on the bridge; the two canvases are cockpit screens', hb.meshes.length >= 3 && c.meshes.web_pane && c.meshes.web_keys && c.tex.web_pane && app.post.holo.meshes.includes( c.meshes.web_pane ) && app.post.holo.meshes.includes( hb.beam ), `${ hb.meshes.length } meshes, ${ hb.triangles } triangles` );
	check( 'app: nothing is fetched before anyone comes near the desk', ! pane.started && urls.length === 0 && hb.gh.calls === 0, urls.join( ' ' ) );

	// F away from the desk sits at the helm
	app.setWalking( true );
	app.setWalking( false );
	check( 'app: F away from the desk still sits at the helm', c.station === 'helm', c.station );

	// a walker gets from the helm's stand-up spot to behind the desk's chair
	app.setWalking( true );
	let stand;
	{

		const back = [ - Math.sin( B.yaw ), Math.cos( B.yaw ) ];
		const goal = [ B.base.x + back[ 0 ] * 0.95, B.base.z + back[ 1 ] * 0.95 ];
		let reached = true;
		for ( const [ x, z ] of [ [ - 1.3, 1.4 ], goal ] ) {

			for ( let i = 0; i < 2400 && Math.hypot( c.feet.x - x, c.feet.z - z ) > 0.045; i ++ ) { c.walkYaw = Math.atan2( c.feet.x - x, c.feet.z - z ); c.walkStep( 1 / 60, 1, 0, false, 0, 0 ); }
			reached &&= Math.hypot( c.feet.x - x, c.feet.z - z ) < 0.05;

		}
		check( 'app: a walker reaches the desk from the helm', reached, f3( c.feet ) );
		stand = c.feet.clone();

	}
	// keys typed on foot stay the walker's
	key( 'a', 'KeyA' ); key( 'a', 'KeyA', false );
	check( 'app: on foot the keys are not taken by the browser', ! pane.addr.focus, pane.addr.text );
	await until( () => pane.started && pane.tab && pane.tab.page, 20000 );
	check( 'app: near the desk the browser opens on the ship\'s account ( mocked GitHub )', pane.started && pane.tab.page && /Ramnet/i.test( pane.tab.page.title ) && urls.every( ( u ) => /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test( u ) ), `${ pane.tab.page && pane.tab.page.title } ${ urls.length } calls` );

	// F beside the desk sits there
	app.setWalking( false );
	await wait( 400 );
	check( 'app: F beside the desk sits in its chair', c.station === 'browser' && ! c.walking && c.eye.distanceTo( seat.eye ) < 1e-6 && app.atBrowser && ! app.atScience, `${ c.station } eye ${ f3( c.eye ) }` );
	{

		const d = Q.web_pane.center.clone().sub( c.eye ).normalize().applyQuaternion( c.headQuat.clone().invert() );
		check( 'app: seated, the view faces the pane', d.z < - 0.9 && Math.abs( d.x ) < 0.15, f3( d ) );

	}
	check( 'app: the note and the legend say how the desk works', ui.dataset.sci === 'on' && /Holo browser/.test( ui.querySelector( '.scinote' ).textContent ) && /type into the browser/.test( ui.querySelector( '.hotkeys' ).textContent ), ui.querySelector( '.scinote' ).textContent );

	// flight keys off: W types, the engines stay quiet
	{

		const lvl = app.throttleLevel;
		pane.addr.focus = false;
		key( 'w', 'KeyW' ); key( 'ShiftLeft', 'ShiftLeft' );
		await wait( 400 );
		const thr = app.thrustCmd.throttle, ab = app.thrustCmd.afterburner;
		key( 'w', 'KeyW', false ); key( 'ShiftLeft', 'ShiftLeft', false );
		check( 'app: W and Shift do not fire the engines at the desk', thr === 0 && ! ab && app.throttleLevel === lvl, `throttle ${ thr }, afterburner ${ ab }` );
		check( 'app: a letter typed with the address bar closed starts a new address', pane.addr.focus && pane.addr.text === 'w', JSON.stringify( pane.addr ) );

	}

	// the real keyboard types the address, the desk key lights, Enter opens
	{

		key( 'l', 'KeyL', true, { ctrlKey: true } );
		check( 'app: Ctrl+L selects the address bar', pane.addr.focus && pane.addr.all, JSON.stringify( pane.addr ) );
		for ( const ch of 'Ramnet-Lab/ramnets-universe' ) key( ch, ch === '/' ? 'Slash' : ch === '-' ? 'Minus' : /[a-z]/i.test( ch ) ? 'Key' + ch.toUpperCase() : 'Digit' + ch, true, { shiftKey: /[A-Z]/.test( ch ) } );
		check( 'app: the real keys type into the address bar and light the desk keys', pane.addr.text === 'Ramnet-Lab/ramnets-universe' && hb.keys.lit.has( 'KeyE' ), `${ pane.addr.text }` );
		const ev = new W.KeyboardEvent( 'keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true } );
		W.document.body.dispatchEvent( ev );
		check( 'app: the key events are kept from the game ( default prevented )', ev.defaultPrevented );
		await until( () => pane.tab.page && pane.tab.page.route.kind === 'repo', 10000 );
		check( 'app: Enter opens the repository', pane.tab.page && pane.tab.page.route.kind === 'repo' && pane.route.repo === 'ramnets-universe' && ! pane.addr.focus, pane.tab.page && pane.tab.page.title );

	}

	// a tap on a desk key types it ( the keyboard's own hit )
	{

		const kb = hb.keys, kq = kb.keys.find( ( k ) => k.code === 'KeyG' );
		pane.focusAddress();
		const r = kb.hit( ( kq.x + kq.w / 2 ) / kb.width, ( kq.y + kq.h / 2 ) / kb.height );
		check( 'app: a tap on the desk\'s G key types g', r && r.web && pane.addr.text === 'g' && kb.lit.has( 'KeyG' ), JSON.stringify( pane.addr ) );
		pane.addr.focus = false;

	}

	// clicks through the cockpit's picking: centre of a canvas point on screen
	const at = ( k, u, v ) => {

		const q = c.quads[ k ];
		const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const d = p.sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
		const f = W.innerHeight / 2 / c.th;
		return [ W.innerWidth / 2 + d.x / - d.z * f, W.innerHeight / 2 - d.y / - d.z * f ];

	};
	const click = ( k, u, v ) => { const [ x, y ] = at( k, u, v ), w = W.innerWidth, h = W.innerHeight; c.pointerMove( x, y, w, h ); c.pointerDown( x, y, w, h ); const r = c.pointerUp( x, y, w, h ); if ( r.browser ) hb.act( r.browser ); return r; };
	await wait( 600 );
	{

		// Open on github.com: the button at the toolbar's right end
		const r = click( 'web_pane', ( 1536 - 150 ) / B.canvas.pane[ 0 ], 75 / B.canvas.pane[ 1 ] );
		check( 'app: Open on github.com opens the real page in a new tab ( no opener )', r.browser && opened.length === 1 && opened[ 0 ][ 0 ] === 'https://github.com/Ramnet-Lab/ramnets-universe' && /noopener/.test( opened[ 0 ][ 2 ] ), JSON.stringify( opened ) + ' ' + JSON.stringify( r ) );
		check( 'app: a click on the pane neither zooms nor flies', c.zoomName !== 'web_pane' && r.action === null, `${ c.zoomName }` );

	}
	{

		// the first file row ( a folder ) in the repo's file list
		const hits = pane.lay.hits.filter( ( h ) => h.act && h.act.route && h.act.route.kind === 'tree' );
		const h = hits[ 0 ], TOP = 46 + 58;
		const r = click( 'web_pane', ( h.x + 40 ) / B.canvas.pane[ 0 ], ( TOP + h.y + h.h / 2 - pane.tab.scroll ) / B.canvas.pane[ 1 ] );
		await until( () => pane.tab.page && pane.tab.page.route.kind === 'tree', 8000 );
		check( 'app: a click on a folder opens it in the hologram', pane.tab.page.route.kind === 'tree' && r.browser, pane.tab.page && pane.tab.page.title );
		pane.back();
		await until( () => pane.tab.page && pane.tab.page.route.kind === 'repo', 8000 );
		check( 'app: Back returns to the repository', pane.route.kind === 'repo' );

	}
	{

		await wait( 300 );
		pane.draw();
		const s0 = pane.tab.scroll, [ x, y ] = at( 'web_pane', 0.5, 0.6 );
		const used = c.wheel( x, y, 300, W.innerWidth, W.innerHeight, { px: 300 } );
		check( 'app: the wheel over the pane scrolls the page', used && pane.tab.scroll > s0, `${ s0 } -> ${ pane.tab.scroll }` );

	}
	check( 'app: no other host was ever asked, and every API answer came through the cache-aware client', urls.every( ( u ) => /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test( u ) ) && hb.gh.calls === urls.length, `${ urls.length } urls, ${ hb.gh.calls } calls` );

	// Esc stands up behind the chair; then the keys are the walker's again
	key( 'Escape', 'Escape' );
	await wait( 200 );
	check( 'app: Esc stands up behind the desk\'s chair on open floor', c.walking && c._floorAt( c.feet.x, c.feet.z ) && c.feet.distanceTo( stand ) < 0.1 && ui.dataset.sci === 'off', `${ f3( c.feet ) } note ${ ui.dataset.sci }` );
	const t0 = pane.addr.text;
	key( 'q', 'KeyQ' ); key( 'q', 'KeyQ', false );
	check( 'app: standing, the keys are not typed into the browser', pane.addr.text === t0 && ! pane.addr.focus );
	app.setWalking( false, 'helm' );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
