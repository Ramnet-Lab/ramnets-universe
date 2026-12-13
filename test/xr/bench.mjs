// GPU time bench for the VR work: node test/xr/bench.mjs [desktop|vr] [cockpit|explore ...]
//   desktop: the window loop at a pinned scale ( ?scale=1, adaptive quality off ), the median GPU time of a frame ( ?perf=1 timestamps ).
//   vr: the fake headset ( test/xr/xr-mock.js ) at Quest 3 eye size ( 2064 x 2208 at scale 1 ), every VR quality, the GPU time of a
//   stereo frame ( twice the median eye: each eye is its own submit ). Headless Chrome; TEST_PORT ( default 5232 ).
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '../..' );
const PORT = Number( process.env.TEST_PORT || 5232 );
const kind = process.argv[ 2 ] || 'desktop';
const modes = process.argv.slice( 3 ).length ? process.argv.slice( 3 ) : [ 'cockpit', 'explore' ];
const SECONDS = Number( process.env.SECONDS || 6 );
const mock = readFileSync( resolve( root, 'test/xr/xr-mock.js' ), 'utf8' );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
	args: [ '--enable-unsafe-webgpu', '--disable-dawn-features=timestamp_quantization', '--autoplay-policy=no-user-gesture-required' ], defaultViewport: { width: 1440, height: 900 } } );
const settle = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const med = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length ? s[ s.length >> 1 ] : 0; };
const quiet = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); const q = s.slice( 0, Math.max( 1, Math.round( s.length * 0.3 ) ) ); return q.reduce( ( x, y ) => x + y, 0 ) / q.length; };

try {

	for ( const mode of modes ) {

		const page = await browser.newPage();
		page.on( 'console', ( m ) => { if ( /WGSL error|pipeline.*failed|WebGPU:|device lost/i.test( m.text() ) ) console.log( `[gpu] ${ m.text() }` ); } );
		page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
		if ( kind === 'vr' ) await page.evaluateOnNewDocument( mock );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ mode }&scale=1&perf=1&noAudio${ kind === 'vr' ? '&vr=1' : '' }`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 30 && window.__gpuPerf, { timeout: 180000, polling: 500 } );
		await page.evaluate( () => { const a = __app; a.adaptive = false; a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } ); a.flight.update = () => {}; a.ship.position.set( 0, 4, 40 ); a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) ); } );
		if ( kind === 'desktop' ) {

			await settle( 2000 );
			await page.evaluate( () => __gpuPerf.reset() );
			await settle( SECONDS * 1000 );
			const f = await page.evaluate( () => __gpuPerf.frames().map( ( x ) => x.total ) );
			console.log( `desktop ${ mode } 1440x900 scale 1: median ${ med( f ).toFixed( 2 ) } ms, quiet ${ quiet( f ).toFixed( 2 ) } ms ( ${ f.length } frames )` );

		} else {

			await page.click( '#vr-enter' );
			await page.waitForFunction( () => __app.xr.active && __xrMock.frames > 20, { timeout: 60000, polling: 200 } );
			for ( const q of [ 'low', 'medium', 'high' ] ) {

				await page.evaluate( ( q ) => { __app.xr.quality = q; __app.adaptive = false; }, q );
				await settle( 2500 );
				await page.evaluate( () => __gpuPerf.reset() );
				await settle( SECONDS * 1000 );
				const r = await page.evaluate( () => ( { f: __gpuPerf.frames().map( ( x ) => x.total ), eye: __app.xr.eyeSize(), steps: __app.trace.maxStepsRest } ) );
				// one profiler frame per submit, so per eye ( a readback ring that runs dry skips frames, which would mix up pairs ): twice an eye
				console.log( `vr ${ mode } ${ q }: eye ${ r.eye.join( 'x' ) }, steps ${ r.steps }: stereo median ${ ( 2 * med( r.f ) ).toFixed( 2 ) } ms, quiet ${ ( 2 * quiet( r.f ) ).toFixed( 2 ) } ms ( ${ r.f.length } eye frames )` );

			}

			await page.evaluate( () => __app.xr.exit() );

		}

		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}
