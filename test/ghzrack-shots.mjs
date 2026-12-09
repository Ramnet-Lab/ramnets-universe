// Review screenshots of ghzgod's rack in the aft systems bay: walking up, the face straight on, hover and the open detail panel,
// plus the rack canvas itself. OUT=/path ( default /tmp/ghzrack ), TEST_PORT, QS=&scale=1.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5442 ), out = process.env.OUT || '/tmp/ghzrack', QS = process.env.QS || '';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	await page.evaluate( () => {

		window.__opened = []; window.open = ( u ) => { window.__opened.push( u ); return null; };
		__app.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		__app.flight.update = () => {};
		__app.ship.position.set( 0, 4, 40 );
		__app.ship.lookAt( __app.ship.position.clone().set( 0, 0, 0 ) );
		__app.setHolo( false );
		__app.cockpit.setWalking( true ); __app.ui.setWalking( true );

	} );
	await page.waitForFunction( () => __app.cockpit.screens.ghz.loads >= 1, null, { timeout: 20000 } );
	await page.waitForTimeout( 2500 );
	const look = ( feet, target ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( ...f );
		const d = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, target ] );
	const shot = async ( name ) => { await page.waitForTimeout( 900 ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	// the rack's centre in cockpit space: hull ( 1.757, 0.26, 3.85 ) minus the seat ( 0, 0.71, -3.4 )
	await look( [ -0.2, -1.66, 4.2 ], [ 1.75, -0.6, 7.25 ] ); await shot( 'ghz_approach' );
	await look( [ 0.15, -1.66, 7.25 ], [ 1.75, -0.45, 7.25 ] ); await shot( 'ghz_face' );
	await look( [ 0.75, -1.66, 7.25 ], [ 1.75, -0.12, 7.25 ] ); await shot( 'ghz_near' );
	// aim the centre dot at a unit, hover, click
	const aim = async ( key ) => {

		const uv = await page.evaluate( ( k ) => __app.cockpit.screens.ghz.uvOf( k ), key );
		const q = { cx: 1.757, cy: -0.45, cz: 7.25 };
		const p = [ q.cx, q.cy + ( 0.5 - uv[ 1 ] ) * 2.12, q.cz + ( uv[ 0 ] - 0.5 ) * 0.9 ];
		await look( [ 0.95, -1.66, p[ 2 ] ], p );
		await page.evaluate( () => { const c = __app.cockpit; c.pointerMove( innerWidth / 2, innerHeight / 2, innerWidth, innerHeight ); } );

	};
	await aim( 'srv:gw' ); await shot( 'ghz_hover' );
	console.log( 'hovered', await page.evaluate( () => __app.cockpit.screens.ghz.hoverKey ) );
	await page.evaluate( () => { const c = __app.cockpit, w = innerWidth, h = innerHeight; c.pointerDown( w / 2, h / 2, w, h ); const r = c.pointerUp( w / 2, h / 2, w, h ); __app._cockpitAction( r.action ); } );
	await look( [ 0.35, -1.66, 7.25 ], [ 1.75, -0.2, 7.25 ] ); await shot( 'ghz_detail' );
	console.log( 'panel', await page.evaluate( () => __app.cockpit.screens.ghz.panel?.key ) );
	const png = await page.evaluate( () => __app.cockpit.screens.ghz.canvas.toDataURL( 'image/png' ) );
	await writeFile( `${ out }/ghz_canvas.png`, Buffer.from( png.split( ',' )[ 1 ], 'base64' ) );
	console.log( 'source', await page.evaluate( () => __app.cockpit.screens.ghz.data.source ), 'ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );

} finally {

	await browser.close();
	await server.close();

}
