// Review screenshots of the two racks in the starboard systems bay: ghzgod's GHZ-01 and, beside it in the next bay aft, the owner's
// RAMNET-01 ( the same screen in the site's orange ). Both faces side by side, each straight on, a RAMNET-01 unit hovered and open,
// and both canvases. OUT=/path ( default /tmp/ramnetrack ), TEST_PORT, QS=&scale=1.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5443 ), out = process.env.OUT || '/tmp/ramnetrack', QS = process.env.QS || '';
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

		window.open = () => null;
		__app.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		__app.flight.update = () => {};
		__app.ship.position.set( 0, 4, 40 );
		__app.ship.lookAt( __app.ship.position.clone().set( 0, 0, 0 ) );
		__app.setHolo( false );
		__app.cockpit.setWalking( true ); __app.ui.setWalking( true ); __app.ui.setKeys( false );

	} );
	await page.waitForFunction( () => __app.cockpit.screens.ghz.loads >= 1 && __app.cockpit.screens.ramnet.loads >= 1, null, { timeout: 20000 } );
	await page.waitForTimeout( 2500 );
	const Q = await page.evaluate( () => Object.fromEntries( [ 'ghz', 'ramnet' ].map( ( k ) => [ k, __app.cockpit.quads[ k ].center.toArray() ] ) ) );
	// feet at a distance d in front of the wall ( -X ), at z, looking at a point on the wall
	const look = ( feet, t ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( ...f );
		const d = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? c._walk.eye : 0 ) );
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, t ] );
	const floor = await page.evaluate( () => __app.cockpit._walk.floor );
	const shot = async ( name ) => { await page.waitForTimeout( 900 ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	const x = Q.ghz[ 0 ], y = Q.ghz[ 1 ], zm = ( Q.ghz[ 2 ] + Q.ramnet[ 2 ] ) / 2;
	await look( [ x - 1.25, floor, zm ], [ x, y + 0.25, zm ] ); await shot( 'both_face' );
	await look( [ x - 1.0, floor, Q.ghz[ 2 ] - 1.3 ], [ x, y + 0.1, zm ] ); await shot( 'both_angle' );
	await look( [ x - 1.3, floor, Q.ramnet[ 2 ] ], [ x, y + 0.1, Q.ramnet[ 2 ] ] ); await shot( 'ramnet_face' );
	// a unit hovered, then opened
	await page.evaluate( () => __app.cockpit.screens.ramnet.loading ); // the live read settled: no data swap closes the panel mid-shot
	const key = await page.evaluate( () => 'srv:' + __app.cockpit.screens.ramnet.data.servers[ 0 ].id );
	const uv = await page.evaluate( ( k ) => __app.cockpit.screens.ramnet.uvOf( k ), key );
	const p = [ x, y + ( 0.5 - uv[ 1 ] ) * 2.12, Q.ramnet[ 2 ] + ( uv[ 0 ] - 0.5 ) * 0.9 ];
	await look( [ x - 0.8, floor, p[ 2 ] ], p );
	await page.evaluate( () => { const c = __app.cockpit; c.pointerMove( innerWidth / 2, innerHeight / 2, innerWidth, innerHeight ); } );
	await shot( 'ramnet_hover' );
	console.log( 'hovered', await page.evaluate( () => __app.cockpit.screens.ramnet.hoverKey ) );
	await page.evaluate( () => { const c = __app.cockpit, w = innerWidth, h = innerHeight; c.pointerDown( w / 2, h / 2, w, h ); const r = c.pointerUp( w / 2, h / 2, w, h ); __app._cockpitAction( r.action ); } );
	const panel = await page.evaluate( () => __app.cockpit.screens.ramnet.panel?.key );
	if ( panel !== key ) throw new Error( `the unit's panel did not open: ${ panel }` );
	await look( [ x - 1.3, floor, Q.ramnet[ 2 ] ], [ x, y + 0.25, Q.ramnet[ 2 ] ] ); await shot( 'ramnet_detail' );
	console.log( 'panel', panel );
	for ( const k of [ 'ghz', 'ramnet' ] ) {

		await page.evaluate( ( k ) => { const s = __app.cockpit.screens[ k ]; s.panel = null; s.hoverKey = null; s.hovered = null; s.dirty = true; s.draw(); }, k );
		const png = await page.evaluate( ( k ) => __app.cockpit.screens[ k ].canvas.toDataURL( 'image/png' ), k );
		await writeFile( `${ out }/${ k }_canvas.png`, Buffer.from( png.split( ',' )[ 1 ], 'base64' ) );

	}
	console.log( 'sources', await page.evaluate( () => [ 'ghz', 'ramnet' ].map( ( k ) => __app.cockpit.screens[ k ].data.source ).join( ' ' ) ) );

} finally {

	await browser.close();
	await server.close();

}
