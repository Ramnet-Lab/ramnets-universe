// Main viewer review shots: node test/main-viewer-shots.mjs [outDir] [tag]
//   From the pilot seat: idle, the lens overhead ( idle and projecting ), the projection opening, each source on the viewer; walking
//   the bridge with the viewer on; and the tabs on the consoles. Saved as <outDir>/mv_<tag>_<view>.png. VIEWS=a,b limits the views.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5347 );
const out = process.argv[ 2 ] || '/tmp/main-viewer-shots';
const tag = process.argv[ 3 ] || 'now';
const ONLY = ( process.env.VIEWS || '' ).split( ',' ).filter( Boolean );
const want = ( n ) => ! ONLY.length || ONLY.some( ( o ) => n.startsWith( o ) );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const shoot = async ( page, name ) => { const p = `${ out }/mv_${ tag }_${ name }.png`; await page.screenshot( { path: p } ); console.log( `${ name }: ${ p }` ); };

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( /WGSL error|pipeline.*failed|WebGPU:|error/i.test( m.text() ) ) console.log( `[console] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __app.ui.setKeys?.( false, false ) );
	const look = ( y, p ) => page.evaluate( ( [ y, p ] ) => { __app.cockpit.yawT = y; __app.cockpit.pitchT = p; }, [ y, p ] );
	// the crew stations and the science deck mount on the first stand-up: walk once round so every screen exists
	await page.evaluate( () => __app.cockpit.setWalking( true ) );
	await page.waitForFunction( () => __app.cockpit.crew.deck && Object.keys( __app.cockpit.screens ).some( ( k ) => k.startsWith( 'crew_' ) ), null, { timeout: 60000 } );
	await page.waitForTimeout( 6000 ); // the science deck comes up a few seconds in
	await page.evaluate( () => __app.setWalking( false ) );
	await page.waitForTimeout( 1200 );

	if ( want( 'seated_idle' ) ) await shoot( page, 'seated_idle' );
	if ( want( 'lens' ) ) { await look( 0, 0.75 ); await page.waitForTimeout( 1500 ); await shoot( page, 'lens_idle' ); }
	await look( 0, 0 );
	await page.evaluate( () => __app.cockpit.viewer.pass( 'nav' ) );
	if ( want( 'open' ) ) { await page.waitForTimeout( 250 ); await shoot( page, 'open_beam' ); await page.waitForTimeout( 300 ); await shoot( page, 'open_resolve' ); }
	await page.waitForTimeout( 1500 );
	if ( want( 'lens' ) ) { await look( 0, 0.75 ); await page.waitForTimeout( 1500 ); await shoot( page, 'lens_on' ); await look( 0, 0.3 ); await page.waitForTimeout( 1500 ); await shoot( page, 'lens_beam' ); await look( 0, 0 ); await page.waitForTimeout( 1200 ); }
	const keys = await page.evaluate( () => Object.keys( __app.cockpit.viewer.tabs ).filter( ( k ) => k !== '__clear' ) );
	console.log( 'sources:', keys.join( ' ' ) );
	for ( const k of keys ) {

		if ( ! want( 'src_' + k ) && ! want( 'src' ) ) continue;
		await page.evaluate( ( k ) => __app.cockpit.viewer.pass( k ), k );
		await page.waitForTimeout( 1800 );
		await shoot( page, 'src_' + k );

	}
	if ( want( 'disk' ) ) {

		// the ship turned toward the black hole, its bright disk behind the picture
		await page.evaluate( () => {

			const a = __app, V = a.ship.position.constructor, R = 60, u = [ 0.6, 0.18, 0.78 ], l = Math.hypot( ...u ), pos = u.map( ( x ) => x / l * R );
			a.clockPaused = true;
			const F = a.flight;
			F.setPose( { world: pos, beta: 0, dir: pos.map( ( x ) => - x / R ) } );
			F.update = () => {};
			a.ship.position.set( ...F.positionOut );
			a.ship.lookAt( new V( 0, 4, 0 ) );
			a.cockpit.viewer.pass( 'crew_comms_feed' );

		} );
		await page.waitForTimeout( 3500 );
		await shoot( page, 'disk_comms_feed' );

	}
	if ( want( 'walk' ) ) {

		await page.evaluate( () => __app.cockpit.viewer.pass( 'crew_comms_feed' ) );
		await page.evaluate( () => __app.cockpit.setWalking( true ) );
		for ( const [ n, f, t ] of [ [ 'walk_bridge', [ - 2.6, 1.2 ], [ - 0.5, - 0.6, - 4.5 ] ], [ 'walk_aft', [ 0.4, - 0.2 ], [ 0, 0.2, - 6.0 ] ], [ 'walk_comms', [ 4.0, 1.6 ], [ 5.6, 0.1, 3.8 ] ], [ 'walk_side', [ 2.4, - 3.4 ], [ 0, 0.4, - 5.6 ] ], [ 'walk_comms_near', [ 5.0, 2.2 ], [ 5.6, 0.3, 4.5 ] ] ] ) {

			if ( ! want( n ) ) continue;
			await page.evaluate( ( [ f, t ] ) => {

				const c = __app.cockpit, SZ = 0.71, SZZ = - 3.4, eye = 1.65;
				c._walk.eye = eye;
				const fx = f[ 0 ], fz = f[ 1 ] - SZZ, fy = c._walk.floor ?? - 1.66;
				c.feet.set( fx, fy, fz );
				for ( let i = 0; i < 240; i ++ ) __app.ship.updateDoors?.( 1 / 60, c.feet );
				const d = [ t[ 0 ] - fx, t[ 1 ] - SZ - ( fy + eye ), t[ 2 ] - SZZ - fz ];
				c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

			}, [ f, t ] );
			await page.waitForTimeout( 1800 );
			await shoot( page, n );

		}
		await page.evaluate( () => __app.setWalking( false ) );
		await page.waitForTimeout( 1000 );

	}
	if ( want( 'clear' ) ) { await page.keyboard.press( 'KeyU' ); await page.waitForTimeout( 200 ); await shoot( page, 'clear_closing' ); await page.waitForTimeout( 800 ); await shoot( page, 'clear_done' ); }

} finally {

	await browser.close();
	await server.close();

}
