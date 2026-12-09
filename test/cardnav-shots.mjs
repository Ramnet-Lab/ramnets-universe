// Captures of the holo card's nav computer in the real app: node test/cardnav-shots.mjs [outDir]
//   seated   the cockpit card on the pane starboard of the centre pane, with its autopilot button
//   engaged  the same after the button: the autopilot flies the transfer, the button shows it engaged
//   walking  on foot, the centre dot aimed at the button ( it glows ); then the click seats the pilot and engages
//   explore  the flat card in explore, with the button
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5313 );
const out = process.argv[ 2 ] || '/tmp';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const ready = ( page ) => page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60 && ! window.__app._prologue && window.__app.flight.state === 'flying', null, { timeout: 90000 } );
const pick = ( page ) => page.evaluate( () => { const a = __app, b = a.world.bodies.filter( ( x ) => x.kind === 'planet' )[ 3 ]; a.selectByName( b.repo.name ); return b.repo.name; } );

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await ready( page );
	await page.evaluate( () => __app.ui.setKeys?.( false ) );
	await pick( page );
	await page.waitForTimeout( 1500 );
	await page.screenshot( { path: `${ out }/cardnav_seated.png` } );
	await page.evaluate( () => __app.holo.card.querySelector( '.hc-auto' ).click() );
	await page.waitForFunction( () => __app.orbit.autopilot.active && __app.orbit.autopilot.phase !== 'plan', null, { timeout: 15000 } );
	await page.waitForTimeout( 1200 );
	await page.screenshot( { path: `${ out }/cardnav_engaged.png` } );
	await page.evaluate( () => __app.holo.card.querySelector( '.hc-auto' ).click() );
	// on foot, the centre dot on the button
	await page.evaluate( async () => {

		const a = __app, ck = a.cockpit, wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
		a.setWalking( true ); a.input.locked = true;
		ck.walkStep( 0.25, 0, - 1, false, 0, 0 ); // a step to port and back, off the seat
		await wait( 300 );
		for ( let k = 0; k < 12; k ++ ) {

			const r = a.holo.card.querySelector( '.hc-auto' ).getBoundingClientRect(), f = ( innerHeight / 2 ) / Math.tan( a.camera.fov * Math.PI / 360 );
			const dx = ( r.left + r.right ) / 2 - innerWidth / 2, dy = ( r.top + r.bottom ) / 2 - innerHeight / 2;
			if ( Math.hypot( dx, dy ) < 2 ) break;
			ck.walkYaw -= Math.atan( dx / f ); ck.walkPitch -= Math.atan( dy / f );
			await wait( 120 );

		}

	} );
	await page.waitForTimeout( 400 );
	await page.screenshot( { path: `${ out }/cardnav_walking.png` } );
	await page.evaluate( () => { const cv = __app.engine.canvas, ev = ( t ) => cv.dispatchEvent( new PointerEvent( t, { clientX: 5, clientY: 5, button: 0, pointerType: 'mouse', isPrimary: true, bubbles: true } ) ); ev( 'pointerdown' ); ev( 'pointerup' ); } );
	await page.waitForTimeout( 300 );
	await page.screenshot( { path: `${ out }/cardnav_sitting.png` } );
	await page.waitForTimeout( 1500 );
	await page.screenshot( { path: `${ out }/cardnav_walk_engaged.png` } );
	console.log( 'walk click:', await page.evaluate( () => ( { walking: __app.cockpit.walking, ap: __app.orbit.autopilot.active, text: __app.orbit.autopilot.text } ) ) );
	await ctx.close();

	const ctx2 = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const p2 = await ctx2.newPage();
	await p2.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=explore` );
	await ready( p2 );
	await pick( p2 );
	await p2.waitForTimeout( 2500 );
	await p2.screenshot( { path: `${ out }/cardnav_explore.png` } );
	await ctx2.close();
	console.log( `shots in ${ out }` );

} finally {

	await browser.close();
	await server.close();

}
