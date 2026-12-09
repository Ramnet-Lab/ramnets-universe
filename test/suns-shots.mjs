// Star and hole systems of the real app: node test/suns-shots.mjs [outDir] [name ...]
//   home ( the home hole, unchanged ), big ( a much-followed star with many deployments ), small ( a little-followed star with
//   none ), hole ( one of the 5 % of accounts that keep a black hole ), cockpit ( the cockpit in a star system ), galaxy ( the chart ).
// Systems are swapped in place ( App._swapSystem ) after the app is up; the deployment counts are set on the accounts first.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5203 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && ! /^[a-z]+$/.test( args[ 0 ] ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

const swap = async ( [ login, dp, pose, wide ] ) => {

	const a = __app;
	await a.world.galaxy.ensureFull();
	if ( login ) {

		const acc = a.world.galaxy.accounts.get( login );
		if ( acc && dp != null ) acc.dp = dp;
		a._swapSystem( login, true );

	}

	if ( wide ) {

		// the whole system from above at an angle: out to its farthest planet
		const R = Math.max( ...a.world.bodies.filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).map( ( b ) => b.params.orbitRadius ) );
		pose = [ [ 0, 0.62 * R, 1.05 * R ], 0, - 0.53 ];

	}

	if ( pose ) a.fly.setPose( new a.camera.position.constructor( ...pose[ 0 ] ), pose[ 1 ], pose[ 2 ] );
	return a.world.center;

};

const SHOTS = {
	home: { url: '/?prologue=0&scale=1', sys: [ null, null ] },
	big: { url: '/?prologue=0&scale=1', sys: [ 'torvalds', 40, [ [ 0, 5, 34 ], 0, - 0.12 ] ] },
	small: { url: '/?prologue=0&scale=1', sys: [ 'clarkbw', 0, [ [ 0, 5, 34 ], 0, - 0.12 ] ] },
	mid: { url: '/?prologue=0&scale=1', sys: [ 'karpathy', null, [ [ 6, 9, 30 ], 0.15, - 0.25 ] ] },
	hole: { url: '/?prologue=0&scale=1', sys: [ 'yyx990803', 12 ] },
	cockpit: { url: '/?prologue=0&mode=cockpit&scale=1', sys: [ 'torvalds', 40 ], cockpit: true },
	homewide: { url: '/?prologue=0&scale=1', sys: [ null, null, null, true ] },
	starwide: { url: '/?prologue=0&scale=1', sys: [ 'torvalds', 40, null, true ] },
	prologue: { url: '/?scale=1', sys: [ null, null ], wait: 1500 },
	galaxy: { url: '/?prologue=0&scale=1', sys: [ 'torvalds', 40 ], key: 'g' },
};

try {

	for ( const [ name, s ] of Object.entries( SHOTS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 } );
		const page = await ctx.newPage();
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[${ name } error] ${ m.text() }` ); } );
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }${ s.url }` );
		await page.waitForFunction( () => window.__app && ( window.__app.revealed || window.__app.prologuePhase ) && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		const c = await page.evaluate( swap, s.sys );
		if ( s.cockpit ) await page.evaluate( () => window.__resetFlight && window.__resetFlight() );
		if ( s.key ) await page.evaluate( ( k ) => window.dispatchEvent( new KeyboardEvent( 'keydown', { key: k, bubbles: true } ) ), s.key );
		await page.waitForTimeout( s.wait || 3000 );
		const file = `${ out }/${ process.env.SHOT_TAG || 'suns' }_${ name }.png`;
		await page.screenshot( { path: file } );
		console.log( 'saved', file, c.kind, c.login, 'R', ( c.radius || 0 ).toFixed( 2 ), 'lum', c.lum.toFixed( 2 ), 'T', Math.round( c.temp ), 'disk', c.diskOut );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
