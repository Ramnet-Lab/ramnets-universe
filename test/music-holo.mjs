// The music bar over the flight screen: node test/music-holo.mjs [outDir]
//   Seated in the Asterline: the bar is there above the flight screen; play / pause toggles the music and the Sound menu agrees;
//   next and back step through TRACKS in order and wrap; the title opens the track list, a click there plays that track, the wheel
//   scrolls it, its page buttons page it ( a touch tap too ), Escape folds it; hover lights a button; a touch tap works; a wheel over
//   the folded bar goes on to the page. On foot the E prompt names it and E works the button under the centre dot. Then the Ranger
//   ( ?ship=ranger: its list keeps the flight screen's crisp redraw off, it hides on leaving the cockpit ), embedded ( ?embed=1 ) and
//   phone views, and a SoundCloud that will not load ( the audio moves on by itself, the Sound menu and the bar follow ). The
//   SoundCloud widget is stubbed elsewhere ( silent, never failing ), so the playlist order does not hang on the network. No page
//   errors. Screenshots ( mh_*.png ) go to outDir.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.DEV_PORT || process.env.TEST_PORT || 5321 );
const out = process.argv[ 2 ] || '/tmp/music-holo-shots';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ] } );
let fails = 0;
const ok = ( c, msg ) => { console.log( `${ c ? 'ok  ' : 'FAIL' } ${ msg }` ); if ( ! c ) fails ++; };
const shoot = async ( page, name ) => { const p = `${ out }/mh_${ name }.png`; await page.screenshot( { path: p } ); console.log( `shot ${ name }: ${ p }` ); };

// the SoundCloud widget: 'stub' ( its api answers, its player never plays nor fails ) or 'blocked' ( the api script will not load )
const SC_STUB = `window.SC = { Widget: Object.assign( () => ( { bind() {}, unbind() {}, play() {}, pause() {}, setVolume() {}, load( u, o ) { if ( o && o.callback ) setTimeout( o.callback, 0 ); } } ),
	{ Events: { READY: 'ready', PLAY: 'play', PAUSE: 'pause', FINISH: 'finish', ERROR: 'error' } } ) };`;

async function open( query, viewport = { width: 1440, height: 900 }, touch = false, sc = 'stub' ) {

	const page = await ( await browser.newContext( { viewport, colorScheme: 'dark', hasTouch: touch, isMobile: touch } ) ).newPage();
	await page.route( /^https:\/\/w\.soundcloud\.com\//, ( r ) => sc === 'blocked' ? r.abort()
		: r.fulfill( /api\.js/.test( r.request().url() ) ? { contentType: 'text/javascript', body: SC_STUB } : { contentType: 'text/html', body: '<html></html>' } ) );
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => { console.log( `[exception] ${ e.message }` ); fails ++; } );
	page.on( 'console', ( m ) => { if ( /WGSL error/i.test( m.text() ) ) { console.log( `[console] ${ m.text() }` ); fails ++; } } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1${ query }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.cockpit.music && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => {

		__app.ui.setKeys?.( false, false );
		// css px of a music bar control ( or of u, v on it ) for the cockpit's head pose now
		window.__mh = {
			at( k, uv ) {

				const c = __app.cockpit, m = c.music, [ u, v ] = uv || m.uvOf( k ), W = innerWidth, H = innerHeight;
				const d = m.pointAt( u, v ).sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
				return [ ( d.x / - d.z / ( c.th * W / H ) + 1 ) / 2 * W, ( 1 - d.y / - d.z / c.th ) / 2 * H ];

			},
			// turn the seated head onto the bar ( the left wing pod is out of a narrow view )
			look() { const c = __app.cockpit, p = c.music.pointAt( ...c.music.uvOf( c.music.open ? 'row:' + c.music.screen.scroll : 'title' ) ).sub( c.eye ); c.yawT = c.yaw = Math.atan2( - p.x, - p.z ); c.pitchT = c.pitch = Math.atan2( p.y, Math.hypot( p.x, p.z ) ); },
			key: () => __app.audio.trackKey,
			keys: () => Object.keys( __app.audio.constructor.TRACKS || {} ),
		};

	} );
	return page;

}

const touchTap = ( page, x, y ) => page.evaluate( ( [ x, y ] ) => {

	const c = document.querySelector( 'canvas' ), o = { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1, bubbles: true };
	c.dispatchEvent( new PointerEvent( 'pointerdown', o ) ); c.dispatchEvent( new PointerEvent( 'pointerup', { ...o, buttons: 0 } ) );

}, [ x, y ] );
const click = async ( page, k ) => { const [ x, y ] = await page.evaluate( ( k ) => __mh.at( k ), k ); await page.mouse.move( x, y ); await page.waitForTimeout( 80 ); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout( 250 ); };
const state = ( page ) => page.evaluate( () => ( { key: __app.audio.trackKey, wanted: __app.audio.musicWanted, playing: __app.audio.musicPlaying, bar: __app.cockpit.music.screen.s.playing, barKey: __app.cockpit.music.screen.s.key, ui: __app.ui.track, uiOn: __app.ui.musicOn, pressed: __app.ui.el.querySelector( '[data-track][aria-pressed=true]' )?.dataset.track, open: __app.cockpit.music.screen.open, hov: __app.cockpit.music.screen.hov } ) );
const KEYS = [ 'day_one', 'stay', 'mountains', 'no_time_for_caution', 'detach', 'cornfield_chase', 'immersed', 'mirage', 'eternal_hope', 'sc_main', 'sc_alt1', 'sc_alt2' ];

// the controls, seated in a ship: play / pause, next / back, the list, hover, wheel, touch, Escape
async function controls( page, name ) {

	await page.evaluate( () => __mh.look() );
	await page.waitForTimeout( 900 );
	const vis = await page.evaluate( () => { const [ x, y ] = __mh.at( 'play' ); return x > 0 && x < innerWidth && y > 0 && y < innerHeight && __app.cockpit.music.pane.material.visible; } );
	ok( vis, `${ name }: the bar is in view above the flight screen` );
	const above = await page.evaluate( () => { const c = __app.cockpit, q = c.quads.flight, s = c.music.screen, m = c.music.pointAt( 0.5, ( s.barY + 128 ) / s.height ); return m.clone().sub( q.center ).dot( q.up ) > q.h / 2; } );
	ok( above, `${ name }: its foot stands above the flight screen's top edge` );

	// play / pause, from what the bar shows: silent, a press plays; playing, a press pauses
	const heard = () => page.waitForFunction( () => __app.audio.musicPlaying && __app.cockpit.music.screen.s.playing, null, { timeout: 8000 } ).then( () => true, () => false );
	let s1 = await state( page );
	if ( ! s1.bar ) { await click( page, 'play' ); s1 = await state( page ); ok( s1.wanted && s1.uiOn, `${ name }: play on a silent bar asks for the music, the Sound menu agrees` ); }
	ok( await heard(), `${ name }: the music plays and the bar says so` );
	await click( page, 'play' );
	s1 = await state( page );
	ok( ! s1.wanted && ! s1.playing && ! s1.uiOn && ! s1.bar, `${ name }: pause stops it, the Sound menu shows Off` );
	await click( page, 'play' );
	s1 = await state( page );
	ok( s1.wanted && s1.uiOn && await heard(), `${ name }: play starts it again` );

	// next and back, in TRACKS order, wrapping
	await page.evaluate( () => { __app.ui.setTrack( 'eternal_hope' ); __app._onTrack( 'eternal_hope' ); } );
	await click( page, 'next' );
	await page.waitForTimeout( 300 );
	s1 = await state( page );
	ok( s1.key === 'sc_main' && s1.ui === 'sc_main' && s1.pressed === 'sc_main', `${ name }: next goes eternal_hope -> sc_main, the Sound menu agrees ( ${ s1.key } ${ s1.ui } ${ s1.pressed } )` );
	// the stubbed widget never plays: asked for, silent, and the bar says that rather than NOW PLAYING
	ok( s1.wanted && ! s1.playing && ! s1.bar && await page.evaluate( () => __app.cockpit.music.screen.s.wanted ), `${ name }: a silent track shows as not playing ( wanted ${ s1.wanted }, playing ${ s1.playing }, bar ${ s1.bar } )` );
	await click( page, 'next' ); await click( page, 'next' ); await click( page, 'next' );
	s1 = await state( page );
	ok( s1.key === 'day_one' && s1.pressed === 'day_one', `${ name }: next wraps to day_one ( ${ s1.key } )` );
	await click( page, 'back' );
	s1 = await state( page );
	ok( s1.key === 'sc_alt2' && s1.pressed === 'sc_alt2', `${ name }: back wraps to sc_alt2 ( ${ s1.key } )` );
	await click( page, 'back' );
	ok( ( await state( page ) ).key === 'sc_alt1', `${ name }: back again to sc_alt1` );
	// the Sound menu's pick shows on the bar
	await page.evaluate( () => __app.ui.el.querySelector( '[data-track=mountains]' ).click() );
	await page.waitForTimeout( 300 );
	ok( await page.evaluate( () => __app.cockpit.music.screen.s.key === 'mountains' ), `${ name }: a pick in the Sound menu shows on the bar` );

	// hover lights a button, with the hand
	const [ hx, hy ] = await page.evaluate( () => __mh.at( 'next' ) );
	await page.mouse.move( hx, hy );
	await page.waitForTimeout( 300 );
	const cur = await page.evaluate( () => document.querySelector( 'canvas' ).style.cursor );
	ok( ( await state( page ) ).hov === 'next' && cur === 'pointer', `${ name }: hover lights next, hand cursor ( ${ cur } )` );
	await shoot( page, name + '_hover' );

	// a wheel over the folded bar is not taken ( the host page may scroll )
	ok( await page.evaluate( () => { const [ x, y ] = __mh.at( 'title' ); return __app.cockpit.wheel( x, y, 120, innerWidth, innerHeight ) === false; } ), `${ name }: a wheel over the folded bar goes on to the page` );

	// the list
	await click( page, 'title' );
	await page.waitForTimeout( 500 );
	ok( ( await state( page ) ).open === 1, `${ name }: the title opens the track list` );
	const sc0 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
	const [ rx, ry ] = await page.evaluate( () => __mh.at( 'row:' + __app.cockpit.music.screen.scroll ) );
	await page.mouse.move( rx, ry ); await page.waitForTimeout( 100 );
	await page.mouse.wheel( 0, 120 ); await page.waitForTimeout( 300 );
	const sc1 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
	ok( sc1 === sc0 + 1, `${ name }: the wheel scrolls the list ( ${ sc0 } -> ${ sc1 } )` );
	await page.waitForTimeout( 300 );
	// the page buttons: a touch tap on down pages the list, a click on up back
	const [ dx, dy ] = await page.evaluate( () => __mh.at( 'down' ) );
	const yaw0 = await page.evaluate( () => __app.cockpit.yaw );
	await touchTap( page, dx, dy ); await page.waitForTimeout( 300 );
	const sc2 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
	ok( sc2 > sc1 && await page.evaluate( ( y ) => Math.abs( __app.cockpit.yaw - y ) < 1e-3, yaw0 ), `${ name }: a touch tap on the list's down button pages it ( ${ sc1 } -> ${ sc2 } ), the view stays` );
	await click( page, 'up' );
	const sc3 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
	ok( sc3 < sc2, `${ name }: up pages it back ( ${ sc2 } -> ${ sc3 } )` );
	if ( name === 'ranger' ) ok( await page.evaluate( () => { const c = __app.cockpit, it = __app.post.screens.items.find( ( i ) => i.mesh === c.meshes.flight ); return !! it && !! it.cut; } ), `${ name }: the open list keeps the flight screen's crisp redraw off where it covers it` );
	await page.mouse.move( ...await page.evaluate( () => __mh.at( 'row:' + ( __app.cockpit.music.screen.scroll + 1 ) ) ) );
	await page.waitForTimeout( 400 );
	await shoot( page, name + '_list' );
	const pickRow = await page.evaluate( () => __app.cockpit.music.screen.scroll + 2 );
	await click( page, 'row:' + pickRow );
	s1 = await state( page );
	ok( s1.key === KEYS[ pickRow ] && s1.pressed === KEYS[ pickRow ] && s1.wanted, `${ name }: a click on row ${ pickRow } plays ${ KEYS[ pickRow ] } ( ${ s1.key } )` );
	await page.keyboard.press( 'Escape' );
	await page.waitForTimeout( 500 );
	s1 = await state( page );
	ok( s1.open === 0 && await page.evaluate( () => ! __app.cockpit.walking && __app.cockpit.zoomName === null ), `${ name }: Escape folds the list, nothing else` );
	// the open list folds by itself a few seconds after the pointer leaves
	await click( page, 'list' );
	await page.mouse.move( 700, 300 );
	await page.waitForTimeout( 5500 );
	ok( ( await state( page ) ).open === 0, `${ name }: the list folds after the pointer leaves it` );

	// a touch tap on next
	const k0 = ( await state( page ) ).key;
	const [ tx, ty ] = await page.evaluate( () => __mh.at( 'next' ) );
	await touchTap( page, tx, ty );
	await page.waitForTimeout( 250 );
	const k1 = ( await state( page ) ).key;
	ok( KEYS.indexOf( k1 ) === ( KEYS.indexOf( k0 ) + 1 ) % KEYS.length && await page.evaluate( () => __app.cockpit.zoomName === null ), `${ name }: a touch tap on next ( ${ k0 } -> ${ k1 } ), no zoom` );

}

// on foot: walk up, the prompt says Use music, and E works the button under the centre dot
async function onFoot( page, name ) {

	await page.evaluate( () => __app.setWalking( true ) );
	await page.waitForTimeout( 800 );
	// stand 1.2 m before the play button, square to the bar, and look at it
	await page.evaluate( () => {

		const c = __app.cockpit, m = c.music, p = m.pointAt( ...m.uvOf( 'play' ) ), n = m.quad.normal;
		const want = p.clone().addScaledVector( n, 1.2 );
		c.feet.x += want.x - c.eye.x; c.feet.z += want.z - c.eye.z;

	} );
	await page.waitForTimeout( 500 );
	await page.evaluate( () => {

		const c = __app.cockpit, m = c.music, p = m.pointAt( ...m.uvOf( 'play' ) ), d = p.sub( c.eye );
		c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.atan2( d.y, Math.hypot( d.x, d.z ) );

	} );
	await page.waitForTimeout( 500 );
	const t = await page.evaluate( () => __app._interactTarget() );
	ok( t && t.text === 'Use music', `${ name }: on foot the prompt names it ( ${ t && t.text } )` );
	const w0 = await page.evaluate( () => __app.audio.musicWanted );
	await page.keyboard.press( 'KeyE' );
	await page.waitForTimeout( 400 );
	const w1 = await page.evaluate( () => __app.audio.musicWanted );
	ok( w1 !== w0 && await page.evaluate( () => __app.ui.musicOn ) === w1, `${ name }: E works play / pause under the centre dot ( ${ w0 } -> ${ w1 } )` );
	await shoot( page, name + '_onfoot' );
	if ( ! w1 ) await page.keyboard.press( 'KeyE' );
	await page.evaluate( () => __app.setWalking( false ) );
	await page.waitForTimeout( 600 );

}

try {

	// the Asterline, seated at 1440 x 900
	let page = await open( '' );
	await page.waitForTimeout( 1500 );
	await shoot( page, 'seat' );
	await controls( page, 'asterline' );
	await page.evaluate( () => { const c = __app.cockpit; c.yawT = c.yaw = 0; c.pitchT = c.pitch = 0; } );
	await page.waitForTimeout( 1200 );
	await shoot( page, 'seat_after' );
	await onFoot( page, 'asterline' );
	await page.close();

	// the Ranger
	page = await open( '&ship=ranger' );
	await page.waitForTimeout( 1500 );
	ok( await page.evaluate( () => __app.shipChoice.current === 'ranger' && !! __app.cockpit.music && __app.cockpit.music.ok ), 'ranger: the music bar is mounted on its flight screen' );
	await shoot( page, 'ranger_seat' );
	await controls( page, 'ranger' );
	await onFoot( page, 'ranger' );
	await page.evaluate( () => __app.setMode( 'chase' ) );
	await page.waitForTimeout( 800 );
	ok( await page.evaluate( () => __app.cockpit.music.meshes.every( ( m ) => ! m.material.visible ) ), 'ranger: the bar hides on leaving the cockpit' );
	await shoot( page, 'ranger_chase' );
	await page.close();

	// embedded: the same bar; the host's pause and resume stop and restart the music
	page = await open( '&embed=1' );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __mh.look() );
	await page.waitForTimeout( 600 );
	await click( page, 'play' );
	await page.waitForTimeout( 600 );
	if ( ! await page.evaluate( () => __app.audio.musicWanted ) ) await click( page, 'play' );
	ok( await page.evaluate( () => __app.audio.musicWanted && __app.ui.musicOn ), 'embed: the bar plays the music' );
	await click( page, 'next' );
	ok( await page.evaluate( () => __app.cockpit.music.screen.s.key === __app.ui.track ), 'embed: next agrees with the Sound menu' );
	await page.evaluate( () => __app.setPaused( true ) );
	ok( await page.evaluate( () => ! __app.audio.musicWanted ), 'embed: ramnet:pause stops the music' );
	await page.evaluate( () => __app.setPaused( false ) );
	ok( await page.evaluate( () => __app.audio.musicWanted ), 'embed: ramnet:resume restarts it' );
	await shoot( page, 'embed' );
	await page.close();

	// SoundCloud blocked: a SoundCloud track that will not load moves on by itself to a hosted one; the Sound menu and the bar follow
	page = await open( '', undefined, false, 'blocked' );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __mh.look() );
	await page.waitForTimeout( 600 );
	if ( ! await page.evaluate( () => __app.audio.musicWanted ) ) await click( page, 'play' );
	await page.evaluate( () => { __app.ui.setTrack( 'eternal_hope' ); __app._onTrack( 'eternal_hope' ); } );
	await click( page, 'next' );
	const fb = await page.waitForFunction( () => __app.audio.trackKey === 'day_one', null, { timeout: 15000 } ).then( () => true, () => false );
	await page.waitForTimeout( 400 );
	const sf = await state( page );
	ok( fb && sf.ui === 'day_one' && sf.pressed === 'day_one' && sf.barKey === 'day_one', `fallback: sc_main fails, the audio moves to day_one; Sound menu ${ sf.ui } / ${ sf.pressed }, bar ${ sf.barKey }` );
	await page.evaluate( () => { __app.ui.setTrack( 'eternal_hope' ); __app._onTrack( 'eternal_hope' ); } );
	await click( page, 'next' );
	ok( ( await state( page ) ).key === 'day_one', 'fallback: next then passes the SoundCloud tracks by' );
	await page.close();

	// phones: the seated view as it opens, then turned onto the bar
	for ( const [ w, h ] of [ [ 390, 844 ], [ 844, 390 ] ] ) {

		page = await open( '', { width: w, height: h }, true );
		await page.waitForTimeout( 2000 );
		await shoot( page, `phone_${ w }x${ h }` );
		const inView = await page.evaluate( () => { const [ x, y ] = __mh.at( 'play' ); return x > 0 && x < innerWidth && y > 0 && y < innerHeight; } );
		console.log( `     ${ w }x${ h }: bar in the seated view at rest: ${ inView }` );
		await page.evaluate( () => __mh.look() );
		await page.waitForTimeout( 900 );
		const k0 = await page.evaluate( () => __app.audio.trackKey );
		const [ tx, ty ] = await page.evaluate( () => __mh.at( 'next' ) );
		await page.touchscreen.tap( tx, ty );
		await page.waitForTimeout( 300 );
		ok( await page.evaluate( ( k0 ) => __app.audio.trackKey !== k0, k0 ), `phone ${ w }x${ h }: a tap on next works with the view turned onto the bar` );
		await shoot( page, `phone_${ w }x${ h }_bar` );
		await page.touchscreen.tap( ...await page.evaluate( () => __mh.at( 'title' ) ) );
		await page.waitForTimeout( 500 );
		const p0 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
		await page.touchscreen.tap( ...await page.evaluate( () => __mh.at( 'down' ) ) );
		await page.waitForTimeout( 300 );
		const p1 = await page.evaluate( () => __app.cockpit.music.screen.scroll );
		ok( p1 > p0, `phone ${ w }x${ h }: a tap on the list's down button scrolls it ( ${ p0 } -> ${ p1 } )` );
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
