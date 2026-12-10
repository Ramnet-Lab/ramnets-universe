// Review screenshots of the holo browser desk ( port of the helm ): the pilot's forward view, the pilot's head turned to port,
// walking up to it, seated at it, typing, a repo, a file. GitHub is mocked ( test/holo-browser-mock.mjs ): no network.
// OUT=/path ( default /tmp/holo-browser ), TEST_PORT, QS=&scale=1, VW, VH ( viewport ), PHONE=1, ONLY=prefix ( the shots to save ).
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ghMock } from './holo-browser-mock.mjs';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5447 ), out = process.env.OUT || '/tmp/holo-browser', QS = process.env.QS || '';
const VW = Number( process.env.VW || 1440 ), VH = Number( process.env.VH || 900 ), ONLY = process.env.ONLY || '';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( process.env.PHONE ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: VW, height: VH } } ); // PHONE=1: a phone held sideways
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( 'console', m.text().slice( 0, 200 ) ); } );
	await page.route( /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//, ( r ) => { const a = ghMock( r.request().url() ); r.fulfill( { status: a.status, body: a.body, headers: a.headers } ); } );
	await page.addInitScript( () => { try { localStorage.removeItem( 'ru-holo-gh-v1' ); } catch {} } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); } );
	await page.waitForTimeout( 2500 );
	const shot = async ( name, ms = 1200 ) => { if ( ONLY && ! name.startsWith( ONLY ) ) return; await page.waitForTimeout( ms ); if ( process.env.EXPOSURE ) console.log( name, 'exposure', await page.evaluate( async () => { const { readBuffer } = await import( '/src/engine/gpu/Readback.js' ); return new Float32Array( await readBuffer( __app.post.exposure, 4 ) )[ 0 ].toFixed( 3 ); } ) ); await page.screenshot( { path: `${ out }/${ name }.png`, timeout: 120000 } ); };
	const head = ( yawDeg, pitchDeg = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ yawDeg, pitchDeg ] );
	await shot( 'pilot_forward' );
	await head( 60 ); await shot( 'pilot_port60' );
	await head( 85, - 8 ); await shot( 'pilot_port85' );
	await head( 0 );
	const look = ( feet, target ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( ...f );
		const d = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, target ] );
	await page.evaluate( () => { __app.setWalking( true ); } );
	await look( [ - 0.9, - 1.66, 2.6 ], [ - 3.6, - 0.6, - 0.4 ] ); await shot( 'walk_approach', 3000 );
	await look( [ - 1.2, - 1.66, - 1.5 ], [ - 3.6, - 0.5, - 0.2 ] ); await shot( 'walk_side' );
	await look( [ 0.5, - 1.66, 3.5 ], [ - 4, - 0.6, 3.5 ] ); await shot( 'walk_aft_port' );
	await look( [ - 2.6, - 1.66, 1.6 ], [ - 3.8, - 0.4, - 0.6 ] ); await shot( 'walk_behind' );
	await look( [ - 2.6, - 1.66, 1.6 ], [ 3, - 0.6, 5 ] ); await shot( 'walk_aft_from_desk' );
	await look( [ - 3.4, - 1.66, 1.45 ], [ - 3.6, - 0.5, - 0.2 ] );
	await page.evaluate( () => { __app.setWalking( false ); } );
	console.log( 'station', await page.evaluate( () => __app.cockpit.station ) );
	await shot( 'seated', 3500 );
	await head( 0, 12 ); await shot( 'seated_pane' );
	await head( 0, - 25 ); await shot( 'seated_keys' );
	await head( 0 );
	// type an address on the real keyboard
	await page.keyboard.press( 'Control+l' );
	await page.keyboard.type( 'ramnet-lab/ramnets-universe' );
	await shot( 'seated_typing', 400 );
	await page.keyboard.press( 'Enter' );
	await head( 0, 12 ); await shot( 'seated_repo', 2500 );
	await page.evaluate( () => __app.cockpit.zoomTo( 'web_pane' ) ); await shot( 'zoom_repo', 2500 );
	await page.evaluate( () => __app.cockpit.screens.web_pane.scrollBy( 700 ) ); await shot( 'zoom_readme', 800 );
	await page.evaluate( () => __app.cockpit.screens.web_pane.navigate( 'github.com/Ramnet-Lab/ramnets-universe/blob/main/src/App.js' ) ); await shot( 'zoom_file', 2000 );
	await page.evaluate( () => __app.cockpit.screens.web_pane.navigate( 'Ramnet-Lab/ramnets-universe/issues' ) ); await shot( 'zoom_issues', 2000 );
	await page.evaluate( () => __app.cockpit.screens.web_pane.navigate( 'github.com/Ramnet-Lab' ) ); await shot( 'zoom_user', 2000 );
	await page.evaluate( () => __app.cockpit.zoomTo( null ) );
	await page.waitForTimeout( 1500 );
	console.log( 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ), 'tris', await page.evaluate( () => __app.holoBrowser.triangles ), 'api calls', await page.evaluate( () => __app.holoBrowser.gh.calls ) );

} finally {

	await browser.close();
	await server.close();

}
