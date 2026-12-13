// Lounge film screen shots: node test/lounge-screen-shots.mjs [outDir] [tag]      ( BROWSER=firefox for Firefox; RELAY=ws://... )
//   The crew lounge's film screen in the running app: standing in the lounge, seated on the sofa with YouTube's home up, a film
//   playing and filling the screen by itself, Esc out of full screen and then up, the end seats' views, and the walk-up prompt from inside the lounge and from the corridor behind its wall ( never through the wall ).
//   RELAY points the screen at a relay ( a local one: cd ../holo-relay && PORT=8790 HOST=127.0.0.1 node src/server.js ); without
//   it the screen shows its offline card. Saved as <outDir>/lounge_<tag>_<view>.png. Firefox on macOS needs a window ( headful ).
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const FF = process.env.BROWSER === 'firefox';
const PORT = Number( process.env.TEST_PORT || ( FF ? 5217 : 5216 ) );
const out = process.argv[ 2 ] || '/tmp/lounge-shots';
const tag = ( process.argv[ 3 ] || 'now' ) + ( FF ? '_ff' : '' );
const RELAY = process.env.RELAY || '';
const FILM = process.env.FILM || 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = FF
	? await puppeteer.launch( { browser: 'firefox', executablePath: process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox', headless: false,
		extraPrefsFirefox: { 'dom.webgpu.enabled': true, 'gfx.webgpu.ignore-blocklist': true }, defaultViewport: { width: 1440, height: 900 } } )
	: await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
		args: [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ], defaultViewport: { width: 1440, height: 900 } } );
const settle = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
let failed = 0;
const pass = ( ok, what, detail = '' ) => { console.log( `${ ok ? 'PASS' : 'FAIL' } ${ what }${ detail ? ': ' + detail : '' }` ); if ( ! ok ) failed ++; };

try {

	const page = await browser.newPage();
	page.on( 'pageerror', ( e ) => { const t = String( e.message || e ); if ( ! /Cross-Origin Request Blocked/.test( t ) ) console.log( `[exception] ${ t }` ); } );
	page.on( 'console', ( m ) => { if ( /WGSL error|pipeline.*failed|WebGPU:|device lost/i.test( m.text() ) ) console.log( `[gpu] ${ m.text() }` ); } );
	await page.bringToFront();
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio${ RELAY ? '&relay=' + encodeURIComponent( RELAY ) : '' }`, { waitUntil: 'load', timeout: 120000 } );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60 && window.__app.loungeScreen, { timeout: 180000, polling: 500 } );
	await page.evaluate( () => { const a = __app; a.adaptive = false; a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } ); a.flight.update = () => {}; a.ship.position.set( 0, 4, 40 ); a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) ); a.setHolo( false ); a.ui.setKeys?.( false, false ); } );
	const shoot = async ( name ) => { const p = `${ out }/lounge_${ tag }_${ name }.png`; await page.screenshot( { path: p } ); console.log( `${ name }: ${ p }` ); };
	// on foot at hull ( x, z ), the eye 1.65 over the floor, looking at hull target
	const stand = ( feet, target ) => page.evaluate( ( [ feet, target ] ) => {

		const a = __app, c = a.cockpit;
		if ( ! c.walking ) { a.setWalking( true ); }
		c.feet.set( feet[ 0 ], c._walk.floor ?? - 1.66, feet[ 1 ] + 3.4 );
		for ( let i = 0; i < 240; i ++ ) a.ship.updateDoors?.( 1 / 60, c.feet );
		const d = [ target[ 0 ] - feet[ 0 ], target[ 1 ] - 0.71 - ( ( c._walk.floor ?? - 1.66 ) + 1.65 ), target[ 2 ] - feet[ 1 ] ];
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, target ] );
	// seated: the angle ( degrees ) between the head's resting view and the picture's centre
	const facing = () => page.evaluate( () => {

		const c = __app.cockpit, L = __app.loungeScreen, q = L.quad, V = c.eye.constructor;
		const centre = q.center.clone().addScaledVector( q.up, q.h / 2 - q.w * 540 / 960 / 2 ); // the picture's centre, above the strip
		const fwd = new V( 0, 0, - 1 ).applyQuaternion( c.headQuat ), to = centre.sub( c.eye ).normalize();
		return Math.acos( Math.min( 1, fwd.dot( to ) ) ) * 180 / Math.PI;

	} );
	// sit in the named sofa seat: stand at its base, F
	const sitIn = async ( name ) => {

		const b = await page.evaluate( ( n ) => { const s = __app.cockpit.seatSpecs[ n ]; return [ s.base.x, s.base.z - 3.4 ]; }, name );
		await stand( [ b[ 0 ] + 0.6, b[ 1 ] ], [ - 1.6, 0.45, b[ 1 ] ] );
		await page.evaluate( () => __app.setWalking( false ) );
		await settle( 1500 );
		return page.evaluate( () => __app.cockpit.station );

	};
	const state = () => page.evaluate( () => { const L = __app.loungeScreen, R = L.relay; return { state: R.state, live: R.live, mode: R.mode, url: R.page && R.page.url, title: R.page && R.page.title, media: R.media, view: L.screen.view, frames: R.framesIn ?? null, here: L.here, seated: L.seated }; } );

	// standing in the lounge by the garden, the screen and the sofa in view
	await stand( [ - 3.2, 6.7 ], [ - 1.6, 0.45, 9.6 ] );
	await settle( RELAY ? 9000 : 2500 );
	let s = await state();
	pass( s.here && ( ! RELAY || s.live ), 'in the lounge the screen\'s link is up', JSON.stringify( s ) );
	await shoot( 'standing' );
	const prompt = await page.evaluate( () => { const c = __app.cockpit; c._updateHead?.( 0 ); return c.interactTarget( innerWidth, innerHeight ); } );
	// sit on the sofa's middle seat with F beside it
	await stand( [ - 2.95, 10.0 ], [ - 1.6, 0.45, 9.1 ] );
	await page.evaluate( () => __app.setWalking( false ) );
	await settle( 2500 );
	s = await state();
	pass( s.seated && await page.evaluate( () => __app.cockpit.station === 'lounge2' && __app.atLounge && __app.ui._sciKind === 'lounge' ), 'F in front of the middle cushion sits there, the legend is the lounge\'s', JSON.stringify( s ) );
	let a = await facing();
	pass( a < 2, 'from the middle seat the head rests facing the picture\'s centre', a.toFixed( 2 ) + ' deg' );
	await shoot( 'sofa_home' );
	if ( RELAY ) {

		await page.evaluate( ( u ) => __app.loungeScreen.relay.nav( u ), FILM );
		await page.waitForFunction( () => { const m = __app.loungeScreen.relay.media; return m && m.full && m.time > 1; }, { timeout: 30000, polling: 500 } ).catch( () => {} );
		await settle( 2500 );
		s = await state();
		pass( s.live && /watch/.test( s.url || '' ) && s.media && s.media.time > 1, 'a film plays on the screen', JSON.stringify( s ) );
		pass( s.media && s.media.full === true, 'the film fills the screen by itself', JSON.stringify( s.media ) );
		await shoot( 'sofa_full' );
		// YouTube's own keys from the real keyboard: k pauses
		await page.keyboard.press( 'k' );
		await settle( 3500 );
		s = await state();
		pass( s.media && s.media.paused === true, 'k on the real keyboard pauses the film', JSON.stringify( s.media ) );
		await page.keyboard.press( 'k' );
		await settle( 1500 );
		// Esc leaves the film's full screen and stays seated
		await page.keyboard.press( 'Escape' );
		await settle( 3500 );
		s = await state();
		pass( s.media && s.media.full === false && s.seated && await page.evaluate( () => ! __app.cockpit.walking ), 'Esc first leaves full screen, still seated', JSON.stringify( s.media ) );
		await shoot( 'sofa_film' );

	}
	// Ctrl C while seated, through the page's real listeners ( the lounge's capture listener, then the ship's Input ): from the scene
	// and from a focused interface button it copies but never becomes the ship's C ( which would cycle the camera out of the cockpit )
	const ctrlC = await page.evaluate( () => {

		const a = __app, out = {};
		for ( const [ name, el ] of [ [ 'scene', a.engine.canvas ], [ 'button', document.querySelector( '.ru-ui button' ) ] ] ) {

			if ( ! el ) { out[ name ] = 'none'; continue; }
			if ( name === 'button' ) el.focus();
			a.input.pressed.delete( 'KeyC' );
			el.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'c', code: 'KeyC', ctrlKey: true, bubbles: true, cancelable: true } ) );
			out[ name ] = a.input.pressed.has( 'KeyC' ) ? 'ship key' : 'kept out';
			el.dispatchEvent( new KeyboardEvent( 'keyup', { key: 'c', code: 'KeyC', ctrlKey: true, bubbles: true } ) );
			if ( name === 'button' ) el.blur();

		}
		return out;

	} );
	await page.keyboard.down( 'Control' ); await page.keyboard.press( 'c' ); await page.keyboard.up( 'Control' );
	await settle( 600 );
	pass( ctrlC.scene === 'kept out' && ctrlC.button === 'kept out' && await page.evaluate( () => __app.mode === 'cockpit' && ! __app.cockpit.walking ), 'Ctrl C while seated ( from the scene, and from a focused button ) is never the ship\'s C', JSON.stringify( ctrlC ) );
	// stand up ( Esc ) and walk out into the corridor behind the screen's wall, looking at the wall: no prompt through it
	await page.keyboard.press( 'Escape' );
	await settle( 800 );
	pass( await page.evaluate( () => __app.cockpit.walking ), 'Esc stands up from the sofa' );
	// the sofa's end seats: each head rests facing the picture's centre
	for ( const n of [ 'lounge0', 'lounge4' ] ) {

		const st = await sitIn( n );
		a = await facing();
		pass( st === n && a < 2, `F beside ${ n } sits there, the head resting on the picture's centre`, `${ st } ${ a.toFixed( 2 ) } deg` );
		await shoot( 'seat_' + n );
		await page.keyboard.press( 'Escape' );
		// stood up before the next move ( a slow browser's late Esc would otherwise stand up after it, back in the lounge )
		const stood = await page.waitForFunction( () => __app.cockpit.walking, { timeout: 10000, polling: 100 } ).then( () => true, () => false );
		pass( stood, 'Esc stands up from ' + n );
		await settle( 300 );

	}
	await stand( [ - 0.5, 9.1 ], [ - 2.6, 0.45, 9.1 ] );
	// the eye has followed the feet into the corridor ( after standing up it eases over from the seat; a slow or throttled browser takes longer )
	const arrived = await page.waitForFunction( () => { const c = __app.cockpit; return Math.hypot( c.eye.x - c.feet.x, c.eye.z - c.feet.z ) < 0.3; }, { timeout: 15000, polling: 100 } ).then( () => true, () => false );
	pass( arrived, 'standing in the corridor, the eye is at the feet' );
	await settle( 500 );
	const through = await page.evaluate( () => { const c = __app.cockpit; return { t: c.interactTarget( innerWidth, innerHeight ), walking: c.walking, station: c.station, eye: [ c.eye.x, c.eye.y + 0.71, c.eye.z - 3.4 ].map( ( v ) => + v.toFixed( 2 ) ), feet: [ c.feet.x, c.feet.z - 3.4 ].map( ( v ) => + v.toFixed( 2 ) ) }; } );
	pass( ! through.t || through.t.key !== 'tv_screen', 'from the corridor the screen is not picked through its wall', JSON.stringify( through ) );
	await stand( [ - 2.6, 9.1 ], [ - 1.6, 0.45, 9.1 ] );
	await settle( 1500 );
	const close = await page.evaluate( () => { const c = __app.cockpit; return c.interactTarget( innerWidth, innerHeight ); } );
	pass( close && close.key === 'tv_screen' && close.text === 'Use YouTube', 'in front of the screen the prompt says Use YouTube', JSON.stringify( [ close, prompt ] ) );
	await shoot( 'close' );
	s = await state();
	console.log( 'last state', JSON.stringify( s ) );

} catch ( e ) {

	pass( false, 'run', e.stack || e.message );

}

await browser.close();
await server.close();
process.exit( failed ? 1 : 0 );
