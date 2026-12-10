// Review screenshots of the science station on the bridge: the pilot's forward view ( the station must not intrude ), the pilot's
// head turned to starboard, walking up to it, seated at it, a zoomed screen, the dish model close up. OUT=/path ( default
// /tmp/science ), TEST_PORT, QS=&scale=1.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5443 ), out = process.env.OUT || '/tmp/science', QS = process.env.QS || '';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	await page.evaluate( () => { __app.setHolo( false ); } );
	await page.waitForTimeout( 2500 );
	const shot = async ( name, ms = 1200 ) => { await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	const head = ( yawDeg, pitchDeg = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ yawDeg, pitchDeg ] );
	await shot( 'pilot_forward' );
	await head( - 60 ); await shot( 'pilot_starboard60' );
	await head( - 85, - 8 ); await shot( 'pilot_starboard85' );
	await head( 0 );
	const look = ( feet, target ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( ...f );
		const d = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, target ] );
	await page.evaluate( () => { __app.setWalking( true ); } );
	await look( [ 0.9, - 1.66, 2.6 ], [ 3.6, - 0.75, - 0.2 ] ); await shot( 'walk_approach', 2500 );
	await look( [ 1.4, - 1.66, - 1.6 ], [ 3.5, - 0.8, 0.2 ] ); await shot( 'walk_side' );
	await look( [ 2.99, - 1.66, 1.43 ], [ 3.75, - 0.4, - 0.3 ] ); await shot( 'walk_behind' );
	await page.evaluate( () => { __app.setWalking( false ); } );
	console.log( 'station', await page.evaluate( () => __app.cockpit.station ), 'deck', await page.evaluate( () => __app.science && ( __app.science.standby ? 'standby' : 'ScienceDeck' ) ) );
	await shot( 'seated', 2000 );
	await head( 40, - 10 ); await shot( 'seated_left' );
	await head( - 45, - 20 ); await shot( 'seated_right_dish' );
	await head( 0, - 28 ); await shot( 'seated_target' );
	await head( 0, - 45 ); await shot( 'seated_pad' );
	await head( - 47, - 4 ); await shot( 'seated_radio' );
	await head( 0 );
	await page.evaluate( () => __app.cockpit.zoomTo( 'sci_eoir' ) ); await shot( 'zoom_eoir', 2200 );
	await page.evaluate( () => __app.cockpit.zoomTo( 'sci_spectrum' ) ); await shot( 'zoom_spectrum', 2400 );
	await page.evaluate( () => __app.cockpit.zoomTo( null ) );
	await page.waitForTimeout( 1500 );
	console.log( 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );

} finally {

	await browser.close();
	await server.close();

}
