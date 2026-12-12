// The main viewer list over the galaxy screen: node test/viewer-holo.mjs [outDir]
//   Seated in the Asterline: the bar is there above the galaxy screen and says Clear; a pass through a screen's own MAIN VIEWER tab
//   shows on it; the list button opens the list ( every screen the viewer takes, a Clear row first, ten rows shown ); the wheel, the
//   page buttons and a touch tap scroll it to its last row; a click on a row puts that screen on the main viewer, a click on the one
//   shown clears it, the Clear row clears it; Escape folds it, and it folds by itself after the pointer leaves; a wheel over the
//   folded bar goes on to the page. On foot the E prompt names it and E opens it. The Ranger has no main viewer and no list. Then
//   embedded ( ?embed=1 ) and phone views. No page errors. Screenshots ( vh_*.png ) go to outDir.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.DEV_PORT || process.env.TEST_PORT || 5321 );
const out = process.argv[ 2 ] || '/tmp/viewer-holo-shots';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ] } );
let fails = 0;
const ok = ( c, msg ) => { console.log( `${ c ? 'ok  ' : 'FAIL' } ${ msg }` ); if ( ! c ) fails ++; };
const shoot = async ( page, name ) => { const p = `${ out }/vh_${ name }.png`; await page.screenshot( { path: p } ); console.log( `shot ${ name }: ${ p }` ); };
const SC_STUB = `window.SC = { Widget: Object.assign( () => ( { bind() {}, unbind() {}, play() {}, pause() {}, setVolume() {}, load( u, o ) { if ( o && o.callback ) setTimeout( o.callback, 0 ); } } ),
	{ Events: { READY: 'ready', PLAY: 'play', PAUSE: 'pause', FINISH: 'finish', ERROR: 'error' } } ) };`;

async function open( query, viewport = { width: 1440, height: 900 }, touch = false ) {

	const page = await ( await browser.newContext( { viewport, colorScheme: 'dark', hasTouch: touch, isMobile: touch } ) ).newPage();
	await page.route( /^https:\/\/w\.soundcloud\.com\//, ( r ) => r.fulfill( /api\.js/.test( r.request().url() ) ? { contentType: 'text/javascript', body: SC_STUB } : { contentType: 'text/html', body: '<html></html>' } ) );
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => { console.log( `[exception] ${ e.message }` ); fails ++; } );
	page.on( 'console', ( m ) => { if ( /WGSL error/i.test( m.text() ) ) { console.log( `[console] ${ m.text() }` ); fails ++; } } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1${ query }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.cockpit.music && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => {

		__app.ui.setKeys?.( false, false );
		window.__vh = {
			// css px of a control of the list ( or of u, v on it ) for the cockpit's head pose now
			at( k, uv ) {

				const c = __app.cockpit, m = c.viewerList, [ u, v ] = uv || m.uvOf( k ), W = innerWidth, H = innerHeight;
				const d = m.pointAt( u, v ).sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
				return [ ( d.x / - d.z / ( c.th * W / H ) + 1 ) / 2 * W, ( 1 - d.y / - d.z / c.th ) / 2 * H ];

			},
			// turn the seated head onto the bar, or the open list's middle
			look( k ) { const c = __app.cockpit, m = c.viewerList, p = m.pointAt( ...m.uvOf( k || ( m.open ? 'row:' + ( m.screen.scroll + 5 ) : 'title' ) ) ).sub( c.eye ); c.yawT = c.yaw = Math.atan2( - p.x, - p.z ); c.pitchT = c.pitch = Math.atan2( p.y, Math.hypot( p.x, p.z ) ); },
			inView( k ) { const [ x, y ] = this.at( k ); return x > 0 && x < innerWidth && y > 0 && y < innerHeight; },
		};

	} );
	return page;

}

const touchTap = ( page, x, y ) => page.evaluate( ( [ x, y ] ) => {

	const c = document.querySelector( 'canvas' ), o = { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1, bubbles: true };
	c.dispatchEvent( new PointerEvent( 'pointerdown', o ) ); c.dispatchEvent( new PointerEvent( 'pointerup', { ...o, buttons: 0 } ) );

}, [ x, y ] );
const click = async ( page, k ) => { const [ x, y ] = await page.evaluate( ( k ) => __vh.at( k ), k ); await page.mouse.move( x, y ); await page.waitForTimeout( 80 ); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout( 250 ); };
const state = ( page ) => page.evaluate( () => { const m = __app.cockpit.viewerList, s = m.screen; return { src: __app.cockpit.viewer.source, shown: s.source, open: s.open, scroll: s.scroll, n: s.items.length, hov: s.hov, items: s.items }; } );

async function controls( page, name ) {

	await page.evaluate( () => __vh.look() );
	await page.waitForTimeout( 900 );
	ok( await page.evaluate( () => __vh.inView( 'title' ) && __app.cockpit.viewerList.pane.material.visible ), `${ name }: the bar is in view above the galaxy screen` );
	ok( await page.evaluate( () => { const c = __app.cockpit, q = c.quads.galaxy, s = c.viewerList.screen, m = c.viewerList.pointAt( 0.5, ( s.barY + s.bar ) / s.height ); return m.clone().sub( q.center ).dot( q.up ) > q.h / 2; } ), `${ name }: its foot stands above the galaxy screen's top edge` );
	ok( await page.evaluate( () => { const c = __app.cockpit; return c.viewerList.pointAt( 0.5, 0.5 ).x > 0 && c.music.pointAt( 0.5, 0.5 ).x < 0; } ), `${ name }: it stands on the right wing, the music bar on the left` );
	// the science deck mounts on its own: its rows are in before the count is taken
	ok( await page.waitForFunction( () => __app.cockpit.viewerList.screen.items.includes( 'sci_spectrum' ), null, { timeout: 30000 } ).then( () => true, () => false ), `${ name }: the science screens are in the list` );
	let s = await state( page );
	const want = await page.evaluate( () => Object.keys( __app.cockpit.screens ).filter( ( k ) => __app.cockpit.tex[ k ] && ! /(^|_)(pad|keys)$/.test( k ) && k !== 'mars' ) );
	ok( s.items[ 0 ] === null && s.items.length === want.length + 1 && want.every( ( k ) => s.items.includes( k ) ), `${ name }: the list holds Clear and every screen the viewer takes ( ${ s.n - 1 } screens )` );
	ok( s.n > 11, `${ name }: more screens than the window shows ( ${ s.n } rows )` );
	ok( ! s.src && ! s.shown, `${ name }: the viewer starts clear, the bar says so` );
	await shoot( page, name + '_folded' );

	// a pass through a screen's own MAIN VIEWER tab shows on the bar
	await page.evaluate( () => __app.cockpit.viewer.act( 'worlds' ) );
	await page.waitForTimeout( 300 );
	ok( ( await state( page ) ).shown === 'worlds', `${ name }: a pass by the worlds screen's tab shows on the bar` );

	// hover lights the list button, with the hand
	const [ hx, hy ] = await page.evaluate( () => __vh.at( 'list' ) );
	await page.mouse.move( hx, hy ); await page.waitForTimeout( 300 );
	const cur = await page.evaluate( () => document.querySelector( 'canvas' ).style.cursor );
	ok( ( await state( page ) ).hov === 'list' && cur === 'pointer', `${ name }: hover lights the list button, hand cursor ( ${ cur } )` );
	ok( await page.evaluate( () => { const [ x, y ] = __vh.at( 'title' ); return __app.cockpit.wheel( x, y, 120, innerWidth, innerHeight ) === false; } ), `${ name }: a wheel over the folded bar goes on to the page` );

	// open
	await click( page, 'list' );
	await page.waitForTimeout( 500 );
	s = await state( page );
	ok( s.open === 1, `${ name }: the list button opens the list` );
	await page.evaluate( () => __vh.look() );
	await page.waitForTimeout( 600 );
	ok( await page.evaluate( () => __vh.inView( 'row:' + __app.cockpit.viewerList.screen.scroll ) && __vh.inView( 'row:' + ( __app.cockpit.viewerList.screen.scroll + 9 ) ) ), `${ name }: all ten rows in view` );
	ok( await page.evaluate( () => __app.cockpit.viewerList.screen.at( ...[ 0.3 * 760, __app.cockpit.viewerList.uvOf( 'row:' + ( __app.cockpit.viewerList.screen.scroll + 9 ) )[ 1 ] * __app.cockpit.viewerList.screen.height ] ) !== null ), `${ name }: the tenth row picks` );
	const crew = await page.waitForFunction( () => __app.cockpit.crew.deck && __app.cockpit.viewerList.screen.items.some( ( k ) => k && k.startsWith( 'crew_' ) ), null, { timeout: 30000 } ).then( () => true, () => false );
	ok( crew, `${ name }: opening the list brings the crew stations' screens in` );
	s = await state( page );
	console.log( '     rows: ' + s.items.join( ' ' ) );
	const all = await page.evaluate( () => Object.keys( __app.cockpit.screens ).filter( ( k ) => __app.cockpit.tex[ k ] && ! /(^|_)(pad|keys)$/.test( k ) && k !== 'mars' ) );
	ok( s.items.length === all.length + 1 && all.every( ( k ) => s.items.includes( k ) ), `${ name }: then every screen the viewer takes ( ${ s.n - 1 } )` );
	await page.mouse.move( ...await page.evaluate( () => __vh.at( 'row:' + ( __app.cockpit.viewerList.screen.scroll + 2 ) ) ) );
	await page.waitForTimeout( 400 );
	await shoot( page, name + '_expanded' );

	// the current one is marked and its row clicks clear; a row passes its screen
	const iW = s.items.indexOf( 'worlds' );
	ok( iW >= 0, `${ name }: worlds is in the list ( row ${ iW } )` );
	await click( page, 'row:2' );
	s = await state( page );
	ok( s.src === s.items[ 2 ] && s.shown === s.src, `${ name }: a click on row 2 puts ${ s.items[ 2 ] } on the main viewer ( ${ s.src } )` );
	ok( await page.evaluate( ( k ) => __app.cockpit.viewer.tabs[ k ] && __app.cockpit.viewer.tabs[ k ].row === 2, s.items[ 2 ] ), `${ name }: its own tab says ON VIEWER` );
	await click( page, 'row:2' );
	s = await state( page );
	ok( ! s.src && ! s.shown, `${ name }: a click on the screen shown clears the viewer` );
	await click( page, 'row:3' );
	ok( ( await state( page ) ).src === s.items[ 3 ], `${ name }: row 3 passes ${ s.items[ 3 ] }` );
	await click( page, 'row:0' );
	ok( ! ( await state( page ) ).src, `${ name }: the Clear row clears it` );

	// the GHZ rack, picked before anyone has stood up: woken, so the picture is not blank
	const iG = ( await state( page ) ).items.indexOf( 'ghz' );
	ok( iG > 0 && iG < 10 && await page.evaluate( () => ! __app.cockpit.screens.ghz.awake ), `${ name }: the GHZ rack is listed and still asleep ( row ${ iG } )` );
	await click( page, 'row:' + iG );
	ok( await page.evaluate( () => __app.cockpit.viewer.source === 'ghz' && __app.cockpit.screens.ghz.awake ), `${ name }: picking the GHZ rack wakes it` );
	await click( page, 'row:0' );

	// opening, only the part of the list drawn picks: the Clear row's place is empty glass until the list has opened that far
	ok( await page.evaluate( () => {

		const m = __app.cockpit.viewerList, s = m.screen, W = innerWidth, H = innerHeight, o = s.open, sc = s.scroll;
		s.scroll = 0; s.open = 0.6;
		const [ x, y ] = __vh.at( 'row:0' ), [ x9, y9 ] = __vh.at( 'row:9' ), half = m.pick( x, y, W, H, 1e9 ), low = m.pick( x9, y9, W, H, 1e9 );
		s.open = 1;
		const full = m.pick( x, y, W, H, 1e9 );
		s.open = o; s.scroll = sc;
		return ! half && !! low && !! full;

	} ), `${ name }: while it opens, the hidden top rows do not pick, the drawn ones do` );

	// scroll: the wheel, the down button ( touch ), to the last row
	const [ rx, ry ] = await page.evaluate( () => __vh.at( 'row:' + ( __app.cockpit.viewerList.screen.scroll + 4 ) ) );
	await page.mouse.move( rx, ry ); await page.waitForTimeout( 100 );
	await page.mouse.wheel( 0, 120 ); await page.waitForTimeout( 300 );
	const sc1 = ( await state( page ) ).scroll;
	ok( sc1 === 1, `${ name }: the wheel scrolls the list ( 0 -> ${ sc1 } )` );
	const hv = ( await state( page ) ).hov;
	ok( hv === 'row:5', `${ name }: the row now under the pointer lights after the scroll ( ${ hv } )` );
	const yaw0 = await page.evaluate( () => __app.cockpit.yaw );
	for ( let i = 0; i < 30 && ( await state( page ) ).scroll < ( await state( page ) ).n - 10; i ++ ) { await touchTap( page, ...await page.evaluate( () => __vh.at( 'down' ) ) ); await page.waitForTimeout( 120 ); }
	s = await state( page );
	ok( s.scroll === s.n - 10 && await page.evaluate( ( y ) => Math.abs( __app.cockpit.yaw - y ) < 1e-3, yaw0 ), `${ name }: touch taps on down page it to the end ( scroll ${ s.scroll } of ${ s.n - 10 } ), the view stays` );
	await page.mouse.move( ...await page.evaluate( () => __vh.at( 'row:' + ( __app.cockpit.viewerList.screen.items.length - 1 ) ) ) );
	await page.waitForTimeout( 300 );
	await shoot( page, name + '_scrolled' );
	const last = s.n - 1;
	await click( page, 'row:' + last );
	s = await state( page );
	ok( s.src === s.items[ last ], `${ name }: the last row ( ${ s.items[ last ] } ) goes on the main viewer` );
	await click( page, 'up' );
	ok( ( await state( page ) ).scroll === Math.max( 0, s.n - 10 - 9 ), `${ name }: up pages it back` );
	// folding puts the shown row in view when it opens again
	await page.keyboard.press( 'Escape' );
	await page.waitForTimeout( 500 );
	ok( ( await state( page ) ).open === 0 && await page.evaluate( () => ! __app.cockpit.walking && __app.cockpit.zoomName === null && !! __app.cockpit.viewer.source ), `${ name }: Escape folds the list, nothing else` );
	await click( page, 'title' );
	await page.waitForTimeout( 400 );
	s = await state( page );
	ok( s.open === 1 && s.items.indexOf( s.src ) >= s.scroll && s.items.indexOf( s.src ) < s.scroll + 10, `${ name }: the title opens it, the shown row in view` );
	await page.mouse.move( 700, 300 );
	await page.waitForTimeout( 5500 );
	ok( ( await state( page ) ).open === 0, `${ name }: the list folds after the pointer leaves it` );
	await page.evaluate( () => __app.cockpit.viewer.clear() );

}

async function onFoot( page, name ) {

	await page.evaluate( () => __app.setWalking( true ) );
	await page.waitForTimeout( 800 );
	await page.evaluate( () => {

		const c = __app.cockpit, m = c.viewerList, p = m.pointAt( ...m.uvOf( 'list' ) ), want = p.clone().addScaledVector( m.quad.normal, 1.2 );
		c.feet.x += want.x - c.eye.x; c.feet.z += want.z - c.eye.z;

	} );
	await page.waitForTimeout( 500 );
	await page.evaluate( () => { const c = __app.cockpit, m = c.viewerList, d = m.pointAt( ...m.uvOf( 'list' ) ).sub( c.eye ); c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.atan2( d.y, Math.hypot( d.x, d.z ) ); } );
	await page.waitForTimeout( 500 );
	const t = await page.evaluate( () => __app._interactTarget() );
	ok( t && t.text === 'Use main viewer list', `${ name }: on foot the prompt names it ( ${ t && t.text } )` );
	await page.keyboard.press( 'KeyE' );
	await page.waitForTimeout( 500 );
	ok( ( await state( page ) ).open === 1, `${ name }: E opens the list under the centre dot` );
	await shoot( page, name + '_onfoot' );
	await page.keyboard.press( 'Escape' );
	await page.waitForTimeout( 400 );
	ok( ( await state( page ) ).open === 0, `${ name }: Escape folds it on foot` );
	// opened with E, then the walker steps aside: off the centre dot, the list folds by itself
	await page.keyboard.press( 'KeyE' );
	await page.waitForTimeout( 500 );
	ok( ( await state( page ) ).open === 1, `${ name }: E opens it again` );
	await page.evaluate( () => { const c = __app.cockpit, r = c.viewerList.quad.right; c.feet.x -= r.x * 1.5; c.feet.z -= r.z * 1.5; } );
	await page.waitForTimeout( 5500 );
	ok( ( await state( page ) ).open === 0 && await page.evaluate( () => ! __app.cockpit.viewerList.hovered ), `${ name }: stepped off it, the list folds after a few seconds` );
	await page.evaluate( () => __app.setWalking( false ) );
	await page.waitForTimeout( 600 );

}

try {

	let page = await open( '' );
	await page.waitForTimeout( 1500 );
	await controls( page, 'asterline' );
	await onFoot( page, 'asterline' );
	await page.close();

	// the Ranger: no main viewer, so no list; its music bar stays
	page = await open( '&ship=ranger' );
	await page.waitForTimeout( 1500 );
	ok( await page.evaluate( () => __app.shipChoice.current === 'ranger' && ! __app.cockpit.viewerList && __app.cockpit.music.ok ), 'ranger: no main viewer, no list; the music bar is there' );
	await shoot( page, 'ranger' );
	await page.close();

	// embedded
	page = await open( '&embed=1' );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __vh.look() );
	await page.waitForTimeout( 600 );
	await click( page, 'list' );
	await page.waitForTimeout( 400 );
	await page.evaluate( () => __vh.look() );
	await page.waitForTimeout( 400 );
	await click( page, 'row:1' );
	let s = await state( page );
	ok( s.open === 1 && s.src === s.items[ 1 ], `embed: the list opens and row 1 goes on the viewer ( ${ s.src } )` );
	await shoot( page, 'embed' );
	await page.close();

	// phones: tap the list button, page down, tap a row
	for ( const [ w, h ] of [ [ 390, 844 ], [ 844, 390 ] ] ) {

		page = await open( '', { width: w, height: h }, true );
		await page.waitForTimeout( 2000 );
		await page.evaluate( () => __vh.look() );
		await page.waitForTimeout( 900 );
		await shoot( page, `phone_${ w }x${ h }` );
		await page.touchscreen.tap( ...await page.evaluate( () => __vh.at( 'list' ) ) );
		// the first open also loads the crew stations ( their screens join the list ): a slow phone frame or two
		const opened = await page.waitForFunction( () => __app.cockpit.viewerList.screen.open === 1, null, { timeout: 5000 } ).then( () => true, () => false );
		ok( opened, `phone ${ w }x${ h }: a tap opens the list ( ${ JSON.stringify( await page.evaluate( () => [ __app.cockpit.viewerList.want, __app.cockpit.viewerList.screen.open ] ) ) } )` );
		await page.evaluate( () => __vh.look() );
		await page.waitForTimeout( 600 );
		await page.touchscreen.tap( ...await page.evaluate( () => __vh.at( 'down' ) ) );
		await page.waitForTimeout( 300 );
		s = await state( page );
		ok( s.scroll > 0, `phone ${ w }x${ h }: a tap on down scrolls it ( ${ s.scroll } )` );
		await page.touchscreen.tap( ...await page.evaluate( () => __vh.at( 'row:' + ( __app.cockpit.viewerList.screen.scroll + 1 ) ) ) );
		await page.waitForTimeout( 300 );
		s = await state( page );
		ok( !! s.src && s.src === s.items[ s.scroll + 1 ], `phone ${ w }x${ h }: a tap on a row passes ${ s.src }` );
		await shoot( page, `phone_${ w }x${ h }_list` );
		await page.close();

	}

} catch ( e ) {

	console.log( 'FAIL', e.message );
	fails ++;

} finally {

	await browser.close();
	await server.close();

}
console.log( fails ? `${ fails } failure(s)` : 'all ok' );
process.exit( fails ? 1 : 0 );
