// Helm console review shots: node test/helm-shots.mjs [outDir] [tag]
//   The pilot console seen from the seat ( desktop and phone aspect ), standing behind the seat, from the port side, from
//   the promenade in front, and a close-up of each console screen ( seated head turned and leaned in ). Saved as
//   <outDir>/helm_<tag>_<view>.png. Walking views set the feet directly ( eye space: the seated eye is the origin ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5351 );
const out = process.argv[ 2 ] || '/tmp/helm-shots';
const tag = process.argv[ 3 ] || 'now';
const ONLY = ( process.env.VIEWS || '' ).split( ',' ).filter( Boolean );
const want = ( n ) => ! ONLY.length || ONLY.includes( n );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
// feet ( x, z ), target ( x, y, z ), eye height over the floor; eye space
const WALK = [
	{ name: 'behind', feet: [ - 0.75, 0.75 ], target: [ 0, - 0.7, - 0.9 ], eye: 1.85 },
	{ name: 'side', feet: [ - 1.75, - 0.55 ], target: [ 0, - 0.72, - 1.0 ], eye: 1.55 },
	{ name: 'front', feet: [ - 0.5, - 2.7 ], target: [ 0, - 0.75, - 1.0 ], eye: 1.65 },
];
const CLOSE = ( process.env.SCREENS || 'nav,worlds,flight,galaxy,clocks' ).split( ',' );

async function boot( view ) {

	const ctx = await browser.newContext( { viewport: { width: view.w, height: view.h }, colorScheme: 'dark', deviceScaleFactor: view.dpr || 1, hasTouch: !! view.touch, isMobile: !! view.touch } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ process.env.QS || '' }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => { __app.ui.setKeys?.( false, false ); window.__resetFlight?.(); } );
	return { ctx, page };

}

try {

	if ( want( 'phone' ) ) {

		const { ctx, page } = await boot( { w: 390, h: 844, dpr: 2, touch: true } );
		await page.screenshot( { path: `${ out }/helm_${ tag }_phone.png` } );
		console.log( `phone: ${ out }/helm_${ tag }_phone.png` );
		await ctx.close();

	}

	const { page } = await boot( { w: 1440, h: 900 } );
	if ( want( 'seated' ) ) {

		await page.screenshot( { path: `${ out }/helm_${ tag }_seated.png` } );
		await page.evaluate( () => { __app.cockpit.pitchT = - 0.42; } );
		await page.waitForTimeout( 1500 );
		await page.screenshot( { path: `${ out }/helm_${ tag }_seated_down.png` } );
		await page.evaluate( () => { __app.cockpit.pitchT = 0; } );
		console.log( `seated: ${ out }/helm_${ tag }_seated.png ${ out }/helm_${ tag }_seated_down.png` );

	}

	if ( want( 'close' ) ) for ( const k of CLOSE ) {

		// zoom by the screen's own click ( the real input path ), then screenshot
		await page.evaluate( () => window.__resetFlight?.() );
		await page.evaluate( ( k ) => { const c = __app.cockpit, q = c.quads[ k ]; c.yawT = Math.atan2( - q.center.x, - q.center.z ); c.pitchT = Math.atan2( q.center.y, Math.hypot( q.center.x, q.center.z ) ); }, k );
		await page.waitForTimeout( 1200 );
		const xy = await page.evaluate( ( k ) => __app.cockpit.screenCenter( k, innerWidth, innerHeight ), k );
		if ( xy ) { await page.mouse.click( xy[ 0 ], xy[ 1 ] ); await page.waitForTimeout( 1800 ); }
		const zoomed = await page.evaluate( () => __app.cockpit.zoomName );
		await page.screenshot( { path: `${ out }/helm_${ tag }_close_${ k }.png` } );
		console.log( `close ${ k } ( zoomed: ${ zoomed } ): ${ out }/helm_${ tag }_close_${ k }.png` );
		await page.keyboard.press( 'Escape' );
		await page.waitForTimeout( 900 );
		await page.evaluate( () => { const c = __app.cockpit; c.yawT = 0; c.pitchT = 0; c.zoomName = null; c.zoomDir = 0; c.zoomK = 0; } );

	}

	if ( WALK.some( ( v ) => want( v.name ) ) ) {

		await page.evaluate( () => { const c = __app.cockpit; if ( ! c.walking ) c.setWalking( true ); } );
		await page.waitForTimeout( 800 );
		for ( const v of WALK ) {

			if ( ! want( v.name ) ) continue;
			await page.evaluate( ( v ) => {

				const c = __app.cockpit;
				c._walk.eye = v.eye;
				const fy = c._walk.floor, fx = v.feet[ 0 ], fz = v.feet[ 1 ];
				c.feet.set( fx, fy, fz );
				const d = [ v.target[ 0 ] - fx, v.target[ 1 ] - ( fy + v.eye ), v.target[ 2 ] - fz ];
				c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

			}, v );
			await page.waitForTimeout( 1500 );
			await page.screenshot( { path: `${ out }/helm_${ tag }_${ v.name }.png` } );
			console.log( `${ v.name }: ${ out }/helm_${ tag }_${ v.name }.png` );

		}

	}

} finally {

	await browser.close();
	await server.close();

}
