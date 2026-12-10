// Deck review shots: node test/deck-shots.mjs [outDir] [tag]
//   Floors in every room from a standing eye ( 1.65 m ) and crouched close-ups ( eye 0.5 m over the deck ), saved as
//   <outDir>/deck_<tag>_<view>.png. QS=&surf=deck adds query parameters. Feet are set directly ( cabin-local metres,
//   hull minus SEAT ); the doors are stepped open around the feet so the aft rooms are visible.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5341 );
const out = process.argv[ 2 ] || '/tmp/deck-shots';
const tag = process.argv[ 3 ] || 'now';
const ONLY = ( process.env.VIEWS || '' ).split( ',' ).filter( Boolean );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const SZ = 0.71, SZZ = - 3.4; // SEAT: cabin-local = hull - SEAT
// hull ( x, z ) feet, hull target point ( x, y, z ), eye height
const VIEWS = [
	{ name: 'bridge_walk', feet: [ - 2.6, 1.2 ], target: [ - 0.5, - 0.95, - 4.5 ], eye: 1.65 },
	{ name: 'bridge_aisle', feet: [ 1.12, 3.0 ], target: [ 1.12, - 0.95, - 1.0 ], eye: 1.65 },
	{ name: 'bridge_floor_close', feet: [ - 3.2, 2.0 ], target: [ - 3.2, - 0.95, 1.55 ], eye: 0.5 },
	{ name: 'bridge_floor_graze', feet: [ - 4.0, 3.5 ], target: [ - 4.0, - 0.95, 0.0 ], eye: 0.35 },
	{ name: 'corridor', feet: [ 0, 6.8 ], target: [ 0, - 0.95, 11.5 ], eye: 1.65 },
	{ name: 'corridor_close', feet: [ 0, 15.0 ], target: [ 0.1, - 0.95, 15.5 ], eye: 0.5 },
	{ name: 'lounge', feet: [ - 2.0, 10.1 ], target: [ - 3.6, - 0.95, 12.6 ], eye: 1.65 },
	{ name: 'systems', feet: [ 2.0, 10.1 ], target: [ 3.2, - 0.95, 7.0 ], eye: 1.65 },
	{ name: 'engineering', feet: [ 0, 18.2 ], target: [ - 1.5, - 0.95, 20.4 ], eye: 1.65 },
	{ name: 'engineering_close', feet: [ - 0.6, 19.2 ], target: [ - 0.9, - 0.95, 19.6 ], eye: 0.5 },
	{ name: 'aft', feet: [ 0, 21.7 ], target: [ 1.8, - 0.95, 23.0 ], eye: 1.65 },
];

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	const gpuErrors = [];
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( /WebGPU:|WGSL error|pipeline.*failed|NaN/i.test( m.text() ) ) gpuErrors.push( m.text() ); if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1${ process.env.QS || '' }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __app.ui.setKeys?.( false, false ) );
	if ( ! ONLY.length || ONLY.includes( 'seated' ) ) {

		await page.screenshot( { path: `${ out }/deck_${ tag }_seated.png` } );
		await page.evaluate( () => { __app.cockpit.yawT = 0; __app.cockpit.pitchT = - 0.6; } );
		await page.waitForTimeout( 1500 );
		await page.screenshot( { path: `${ out }/deck_${ tag }_seated_down.png` } );
		await page.evaluate( () => { __app.cockpit.pitchT = 0; } );

	}
	// stand up
	await page.evaluate( () => { const c = __app.cockpit; if ( ! c.walking ) c.setWalking( true ); } );
	await page.waitForTimeout( 800 );
	const walking = await page.evaluate( () => __app.cockpit.walking );
	if ( ! walking ) throw new Error( 'could not stand up' );
	for ( const v of VIEWS ) {

		if ( ONLY.length && ! ONLY.includes( v.name ) ) continue;
		await page.evaluate( ( [ v, SZ, SZZ ] ) => {

			const c = __app.cockpit;
			c._walk.eye = v.eye;
			const fx = v.feet[ 0 ], fz = v.feet[ 1 ] - SZZ, fy = c._walk.floor ?? - 1.66;
			c.feet.set( fx, fy, fz );
			for ( let i = 0; i < 240; i ++ ) __app.ship.updateDoors?.( 1 / 60, c.feet );
			const t = [ v.target[ 0 ], v.target[ 1 ] - SZ, v.target[ 2 ] - SZZ ];
			const d = [ t[ 0 ] - fx, t[ 1 ] - ( fy + v.eye ), t[ 2 ] - fz ];
			c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

		}, [ v, SZ, SZZ ] );
		await page.waitForTimeout( 1400 );
		await page.screenshot( { path: `${ out }/deck_${ tag }_${ v.name }.png` } );
		console.log( `${ v.name }: ${ out }/deck_${ tag }_${ v.name }.png` );

	}
	const perf = await page.evaluate( () => ( { frame: __app.engine.frame, gpuMs: __app.engine.gpuMs ?? __app.engine.timings?.gpu ?? null } ) );
	console.log( 'perf', JSON.stringify( perf ) );
	if ( gpuErrors.length ) throw new Error( 'GPU validation failed: ' + gpuErrors[ 0 ] );

} finally {

	await browser.close();
	await server.close();

}
