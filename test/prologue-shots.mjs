// Opening scene review shots: start, mid-drift, dive and arrival, in explore and cockpit, desktop and a phone viewport.
//   OUT=<dir> node test/prologue-shots.mjs      saves <dir>/prologue_<view>_<viewport>_<stage>.png ( default /tmp ) and
//   prints the frame rate and GPU time at each stage
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const OUT = process.env.OUT || '/tmp';
const PORT = Number( process.env.TEST_PORT || 5212 );
const VIEWPORTS = { desktop: { width: 1280, height: 720 }, phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
const MODES = [ 'explore', 'cockpit' ];

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const stats = ( page ) => page.evaluate( () => { const a = __app; const f0 = a.engine.frame, t0 = performance.now(); return new Promise( ( r ) => setTimeout( () => r( { fps: ( a.engine.frame - f0 ) / ( ( performance.now() - t0 ) / 1000 ), gpuMs: a.gpuMs, rung: a._rung, phase: a.prologuePhase, travel: a._travel && a._travel.phase } ), 1000 ) ); } );
try {

	for ( const [ vp, opts ] of Object.entries( VIEWPORTS ) ) for ( const mode of MODES ) {

		const ctx = await browser.newContext( { viewport: { width: opts.width, height: opts.height }, isMobile: !! opts.isMobile, hasTouch: !! opts.hasTouch, deviceScaleFactor: opts.deviceScaleFactor || 1 } );
		const page = await ctx.newPage();
		page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?mode=${ mode }` );
		await page.waitForFunction( () => window.__app && window.__app.prologuePhase === 'drift', null, { timeout: 90000 } );
		const shot = async ( stage ) => {

			const s = await stats( page );
			const path = join( OUT, `prologue_${ mode }_${ vp }_${ stage }.png` );
			await page.screenshot( { path } );
			console.log( `${ path }  fps ${ s.fps.toFixed( 0 ) }  gpu ${ ( s.gpuMs ?? 0 ).toFixed( 1 ) } ms  rung ${ s.rung }  phase ${ s.phase } ${ s.travel || '' }` );

		};

		await page.waitForTimeout( 1500 );
		await shot( 'start' );
		await page.evaluate( () => { __app._prologue.t = 9; } );
		await page.waitForTimeout( 1000 );
		await shot( 'mid' );
		await page.evaluate( () => { __app._prologue.t = 15.2; } );
		await page.waitForFunction( () => __app._travel && __app._travel.prologue && __app._travel.t > 0.2, null, { timeout: 10000 } );
		await shot( 'dive' );
		await page.waitForFunction( () => ! __app._prologue, null, { timeout: 20000 } );
		await page.waitForTimeout( 1500 );
		await shot( 'arrival' );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
