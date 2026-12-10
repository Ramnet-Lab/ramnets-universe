// Seat review shots: node test/seat-shots.mjs [outDir] [tag]
//   Every chair and bench on the ship from the side ( so the back's recline reads ), standing views of the bridge, the seated
//   desktop and phone views, looking aft and up from the seat, and the saucer from outside. Saved as <outDir>/seat_<tag>_<view>.png.
//   VIEWS=a,b limits the views; QS=&x=y adds query parameters. Feet and targets are hull metres ( cabin-local = hull - SEAT ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5343 );
const out = process.argv[ 2 ] || '/tmp/seat-shots';
const tag = process.argv[ 3 ] || 'now';
const ONLY = ( process.env.VIEWS || '' ).split( ',' ).filter( Boolean );
const want = ( n ) => ! ONLY.length || ONLY.includes( n );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const SZ = 0.71, SZZ = - 3.4;
// science chair: station base hull ( 3.35, -0.95, -2.85 ), yaw 22 degrees ( right = ( cos, 0, sin ), back = ( -sin, 0, cos ) )
const sa = 22 * Math.PI / 180, sr = [ Math.cos( sa ), Math.sin( sa ) ], sb = [ - Math.sin( sa ), Math.cos( sa ) ];
const VIEWS = [
	{ name: 'pilot_side', feet: [ - 1.7, - 3.0 ], target: [ 0, - 0.35, - 3.0 ], eye: 1.25 },
	{ name: 'pilot_side_r', feet: [ 1.7, - 3.0 ], target: [ 0, - 0.35, - 3.0 ], eye: 1.25 },
	{ name: 'pilot_profile', feet: [ - 2.5, - 3.05 ], target: [ 0, - 0.15, - 3.05 ], eye: 1.5 },
	{ name: 'pilot_rear_q', feet: [ - 1.3, - 1.3 ], target: [ 0, - 0.35, - 3.0 ], eye: 1.65 },
	{ name: 'sci_side', feet: [ 3.35 + 1.6 * sr[ 0 ], - 2.85 + 1.6 * sr[ 1 ] ], target: [ 3.35, - 0.3, - 2.85 ], eye: 1.25 },
	{ name: 'sci_rear_q', feet: [ 3.35 + 1.2 * sb[ 0 ] - 1.0 * sr[ 0 ], - 2.85 + 1.2 * sb[ 1 ] - 1.0 * sr[ 1 ] ], target: [ 3.35, - 0.3, - 2.85 ], eye: 1.65 },
	{ name: 'lounge_side', feet: [ - 3.5, 6.35 ], target: [ - 3.95, - 0.15, 8.05 ], eye: 1.2 },
	{ name: 'lounge', feet: [ - 2.0, 10.1 ], target: [ - 3.6, - 0.35, 12.0 ], eye: 1.65 },
	{ name: 'aft_bench', feet: [ 0.6, 22.3 ], target: [ 3.6, - 0.3, 22.3 ], eye: 1.5 },
	{ name: 'aft_bench_side', feet: [ 1.7, 21.35 ], target: [ 3.7, - 0.2, 22.7 ], eye: 1.2 },
	{ name: 'aft_bench_end', feet: [ 2.3, 21.3 ], target: [ 3.8, - 0.25, 21.9 ], eye: 0.95 },
	{ name: 'aft_bench_p', feet: [ - 1.7, 21.35 ], target: [ - 3.7, - 0.2, 22.7 ], eye: 1.2 },
	{ name: 'bridge_walk', feet: [ - 2.6, 1.2 ], target: [ - 0.5, - 0.6, - 4.5 ], eye: 1.65 },
	{ name: 'bridge_aft', feet: [ 0.4, - 6.6 ], target: [ 0, - 0.4, - 2.0 ], eye: 1.65 },
	{ name: 'bridge_stbd', feet: [ 5.5, - 1.0 ], target: [ 1.5, - 0.4, - 3.0 ], eye: 1.65 },
];

const shoot = async ( page, name ) => { await page.screenshot( { path: `${ out }/seat_${ tag }_${ name }.png` } ); console.log( `${ name }: ${ out }/seat_${ tag }_${ name }.png` ); };
const boot = async ( w, h, touch ) => {

	const ctx = await browser.newContext( { viewport: { width: w, height: h }, colorScheme: 'dark', deviceScaleFactor: touch ? 2 : 1, hasTouch: touch, isMobile: touch } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( /WGSL error|pipeline.*failed|WebGPU:/i.test( m.text() ) ) console.log( `[gpu] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1${ process.env.QS || '' }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __app.ui.setKeys?.( false, false ) );
	return page;

};

try {

	const page = await boot( 1440, 900, false );
	if ( want( 'seated' ) ) {

		await shoot( page, 'seated' );
		for ( const [ n, y, p ] of [ [ 'seated_aft', 2.4, 0 ], [ 'seated_up', 0, 0.75 ], [ 'seated_left', 1.4, - 0.2 ] ] ) {

			await page.evaluate( ( [ y, p ] ) => { __app.cockpit.yawT = y; __app.cockpit.pitchT = p; }, [ y, p ] );
			await page.waitForTimeout( 1500 );
			await shoot( page, n );

		}
		await page.evaluate( () => { __app.cockpit.yawT = 0; __app.cockpit.pitchT = 0; } );

	}
	await page.evaluate( () => { const c = __app.cockpit; if ( ! c.walking ) c.setWalking( true ); } );
	await page.waitForTimeout( 800 );
	for ( const v of VIEWS ) {

		if ( ! want( v.name ) ) continue;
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
		await shoot( page, v.name );

	}
	if ( want( 'exterior' ) ) {

		await page.evaluate( () => { const c = __app.cockpit; c.setWalking?.( false ); __app.setMode( 'chase' ); } );
		await page.waitForTimeout( 3000 );
		await shoot( page, 'exterior' );

	}
	await page.context().close();
	if ( want( 'phone' ) ) {

		const ph = await boot( 390, 844, true );
		await shoot( ph, 'phone' );
		await ph.context().close();

	}

} finally {

	await browser.close();
	await server.close();

}
