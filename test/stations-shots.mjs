// Review screenshots of the crew stations ( src/cockpit/Stations.js ): the pilot's view ( nothing of them forward ), standing on the
// bridge looking aft and to both sides, walking up to a position, seated at each one, each screen zoomed, and a phone seated at one.
// OUT=/path ( default /tmp/stations ), TEST_PORT, QS=&scale=1, PROPS=0 hides the bridge dressing ( BridgeProps ) still on the
// aft wall before the bridge-life branch moves it.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5447 ), out = process.env.OUT || '/tmp/stations', QS = process.env.QS || '';
const ONLY = process.env.ONLY ? process.env.ONLY.split( ',' ) : null;
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
// hull metres to the eye frame ( ShipGeometry SEAT )
const E = ( [ x, y, z ] ) => [ x, y - 0.71, z + 3.4 ];

async function session( viewport, fn ) {

	const page = await browser.newPage( { viewport } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( 'console', m.text() ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( ( props ) => { __app.setHolo( false ); __app.ui.setKeys( false, false ); if ( props === '0' ) for ( const k of [ 'bridge_props', 'bridge_leds', 'bridge_decals' ] ) if ( __app.ship.parts[ k ] ) __app.ship.parts[ k ].visible = false; }, process.env.PROPS || '1' );
	await page.waitForTimeout( 2000 );
	const shot = async ( name, ms = 1200 ) => { if ( ONLY && ! ONLY.some( ( o ) => name.startsWith( o ) ) ) return; await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	const head = ( yawDeg, pitchDeg = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ yawDeg, pitchDeg ] );
	const look = ( feetHull, targetHull ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( f[ 0 ], - 1.66, f[ 2 ] );
		const d = [ t[ 0 ] - f[ 0 ], t[ 1 ] - ( - 1.66 + 1.65 ), t[ 2 ] - f[ 2 ] ];
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ E( feetHull ), E( targetHull ) ] );
	await fn( { page, shot, head, look } );
	await page.close();

}

// pane contrast from the seat: in the main pane's middle ( the box below, 1440 x 900 ), the bright content's luminance ( 99th percentile )
// over the field's ( 20th ). The science station's seated pane measures 5.9 this way ( /private/tmp/st-science-shots/v7/seated.png,
// its EO/IR pane ) and the browser's 4.6 to 5.0: every crew pane holds at least the science one's
const SCIENCE_CONTRAST = 5.9, BOX = { left: 330, top: 200, width: 780, height: 340 };
const contrasts = [];
async function contrast( file ) {

	const { default: sharp } = await import( 'sharp' );
	const px = Array.from( await sharp( file ).extract( BOX ).greyscale().raw().toBuffer() ).sort( ( a, b ) => a - b );
	const q = ( f ) => px[ Math.floor( f * ( px.length - 1 ) ) ];
	return q( 0.99 ) / Math.max( 1, q( 0.2 ) );

}

try {

	await session( { width: 1440, height: 900 }, async ( { page, shot, head, look } ) => {

		await shot( 'pilot_forward' );
		await head( 95, - 5 ); await shot( 'pilot_port95' );
		await head( - 95, - 5 ); await shot( 'pilot_stbd95' );
		await head( 0 );
		await page.evaluate( () => { __app.setWalking( true ); } );
		await look( [ 0, 0, 1.6 ], [ - 6.5, 0.1, 5.74 ] ); await shot( 'stand_aft_port', 2500 );
		await look( [ 0, 0, 1.6 ], [ 6.5, 0.1, 5.74 ] ); await shot( 'stand_aft_stbd' );
		await look( [ 0, 0, - 1.5 ], [ 0, 0, 5.74 ] ); await shot( 'stand_aft_centre' );
		await look( [ - 5.5, 0, - 1.5 ], [ - 11, - 0.2, 3.5 ] ); await shot( 'stand_port_corner' );
		await look( [ 6, 0, - 2.5 ], [ 11, - 0.3, 2.5 ] ); await shot( 'stand_stbd_glass' );
		await look( [ 5.6, 0, 2.6 ], [ 5.6, 0.2, 5.74 ] ); await shot( 'walk_comms', 2500 );
		await look( [ - 3, 0, 0.5 ], [ - 11, - 0.5, 5.5 ] ); await shot( 'stand_port_long' );
		for ( const k of [ 'eng', 'nav', 'comms', 'survey', 'archive' ] ) {

			await page.evaluate( ( key ) => { __app.setWalking( false, 'crew:' + key ); }, k );
			await shot( 'seated_' + k, 2500 );
			if ( ! ONLY || ONLY.some( ( o ) => ( 'seated_' + k ).startsWith( o ) ) ) contrasts.push( [ k, await contrast( `${ out }/seated_${ k }.png` ) ] );
			await head( 0, 12 ); await shot( 'seated_' + k + '_up', 900 ); await head( 0, - 25 ); await shot( 'seated_' + k + '_pad', 900 ); await head( 0 );
			await page.evaluate( ( key ) => __app.cockpit.zoomTo( 'crew_' + key + '_' + __app.cockpit.crew.deck.stations[ key ].config.panes[ 0 ].id ), k ); await shot( 'zoom_' + k, 2600 );
			await page.evaluate( () => __app.cockpit.zoomTo( null ) ); await page.waitForTimeout( 1400 );
			await page.evaluate( () => { __app.setWalking( true ); } );

		}

		for ( const [ k, c ] of contrasts ) console.log( `${ c >= SCIENCE_CONTRAST ? 'PASS' : 'FAIL' } seated ${ k }: pane contrast ${ c.toFixed( 2 ) } ( science ${ SCIENCE_CONTRAST } )` );
		console.log( 'station', await page.evaluate( () => __app.cockpit.station ), 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );

	} );

	if ( ! ONLY || ONLY.some( ( o ) => o.startsWith( 'phone' ) ) ) await session( { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, async ( { page, shot } ) => {

		await shot( 'phone_pilot' );
		await page.evaluate( () => { __app.setWalking( true ); __app.setWalking( false, 'crew:comms' ); } );
		await shot( 'phone_comms', 2500 );
		await page.evaluate( () => __app.cockpit.zoomTo( 'crew_comms_' + __app.cockpit.crew.deck.stations.comms.config.panes[ 0 ].id ) ); await shot( 'phone_comms_zoom', 2600 );

	} );

} finally {

	await browser.close();
	await server.close();

}
