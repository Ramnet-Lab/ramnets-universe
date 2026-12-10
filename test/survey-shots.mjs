// Review shots of the survey station ( src/cockpit/stations/SurveyScreen.js on the crew desk, src/cockpit/Stations.js ) in the live
// app: seated ( ahead, each wing, down at the pad ), after a few pad actions, each pane zoomed, standing behind the stool, from the
// helm looking aft, and each canvas flat. OUT=/path ( default /tmp/survey-shots ), TEST_PORT.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5448 ), out = process.env.OUT || '/tmp/survey-shots';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const E = ( [ x, y, z ] ) => [ x, y - 0.71, z + 3.4 ]; // hull metres to the eye frame ( ShipGeometry SEAT )

try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /Failed to load resource/.test( m.text() ) ) console.log( 'console', m.text() ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); __app.ui.setKeys( false, false ); } );
	await page.waitForTimeout( 1500 );
	const shot = async ( name, ms = 1500 ) => { await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png`, timeout: 120000 } ); };
	const look = ( feetHull, targetHull ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( f[ 0 ], - 1.66, f[ 2 ] );
		const d = [ t[ 0 ] - f[ 0 ], t[ 1 ] - ( - 1.66 + 1.65 ), t[ 2 ] - f[ 2 ] ];
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ E( feetHull ), E( targetHull ) ] );
	const head = ( dYaw, pitch ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = c._ry + y * Math.PI / 180; if ( p != null ) c.pitch = c.pitchT = p * Math.PI / 180; }, [ dYaw, pitch ] );
	const keys = ( ...codes ) => page.evaluate( ( cs ) => { for ( const code of cs ) document.body.dispatchEvent( new KeyboardEvent( 'keydown', { code, key: code, bubbles: true } ) ); }, codes );

	// standing: behind the stool, and from the helm looking aft to starboard
	await page.evaluate( () => __app.setWalking( true ) );
	await look( [ 8.7, 0, 2.9 ], [ 8.7, 0.1, 5.74 ] ); await shot( 'stand_behind', 3000 );
	await look( [ 0, 0, - 1.5 ], [ 8.7, 0, 5.74 ] ); await shot( 'from_helm' );

	// seated
	await page.evaluate( () => __app.setWalking( false, 'crew:survey' ) );
	await page.waitForTimeout( 2500 );
	await page.evaluate( () => { const c = __app.cockpit; c._ry = c.yaw; } );
	await shot( 'seated', 500 );
	await keys( 'ArrowDown', 'ArrowDown', 'ArrowDown' ); await keys( 'Space' );
	await shot( 'seated_target', 1200 );
	await head( 0, - 42 ); await shot( 'seated_pad' );
	await head( 48, - 8 ); await shot( 'seated_left' );
	await head( - 48, - 8 ); await shot( 'seated_right' );
	await head( 0, - 10 );
	await keys( 'KeyS', 'Equal' ); await shot( 'seated_sweep', 2000 );
	console.log( 'station', await page.evaluate( () => __app.cockpit.station ), 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );
	for ( const id of [ 'scan', 'target', 'anomalies', 'pad' ] ) {

		await page.evaluate( ( k ) => __app.cockpit.zoomTo( k ), 'crew_survey_' + id ); await shot( 'zoom_' + id, 2600 );
		await page.evaluate( () => __app.cockpit.zoomTo( null ) ); await page.waitForTimeout( 1400 );

	}

} finally {

	await browser.close();
	await server.close();

}
