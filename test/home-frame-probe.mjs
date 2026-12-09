// Frame time of the home view: headless Chrome (WebGPU) at 1280x720, ?scale=1&dpr=1, settles 6 s, then reports the
// smoothed GPU ms (__app.gpuMs) and rAF intervals over 6 s, in the default explore view and in the cockpit.
//   TEST_PORT=5241 node test/home-frame-probe.mjs        ( ROOT=<repo> to probe another checkout )
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = process.env.ROOT || resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5241 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist' ] } );
const med = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ Math.floor( s.length / 2 ) ]; };
const p95 = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ Math.floor( s.length * 0.95 ) ]; };
try {

	for ( const mode of [ 'explore', 'cockpit' ] ) {

		const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );
		await page.goto( `http://127.0.0.1:${ PORT }/?scale=1&dpr=1&debug=1` );
		await page.waitForFunction( () => window.__app && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		await page.evaluate( ( m ) => __app.setMode( m ), mode );
		await page.waitForTimeout( 6000 );
		const r = await page.evaluate( () => new Promise( ( res ) => {

			const dts = [], gpu = [];
			let last = performance.now();
			const t0 = last;
			const tick = () => {

				const n = performance.now();
				dts.push( n - last );
				last = n;
				gpu.push( __app.gpuMs ?? 0 );
				if ( n - t0 < 6000 ) requestAnimationFrame( tick ); else res( { dts, gpu } );

			};

			requestAnimationFrame( tick );

		} ) );
		const info = await page.evaluate( () => ( { rung: __app._rung, scale: __app.renderScale, steps: __app.trace.params.fields.maxSteps.value } ) );
		// isolated: the loop stopped, the trace plus the craft recorded and waited for 15 times ( wall ms to queue idle )
		const iso = await page.evaluate( async () => {

			const { GPU } = await import( '/src/engine/gpu/GPU.js' );
			__app.engine.stop();
			await new Promise( ( r ) => setTimeout( r, 300 ) );
			const s = __app.post.internalSize();
			const out = [];
			for ( let k = 0; k < 15; k ++ ) {

				GPU.beginFrame();
				__app.post.beginFrame();
				const t0 = performance.now();
				__app.trace.render( s.x, s.y );
				__app.shipRenderer.render( __app.camera, s.x, s.y );
				GPU.submit();
				await GPU.queue.onSubmittedWorkDone();
				out.push( performance.now() - t0 );

			}

			out.sort( ( a, b ) => a - b );
			return out[ 7 ];

		} );
		console.log( mode.padEnd( 8 ), JSON.stringify( { isolatedMs: + iso.toFixed( 2 ), gpuMsMedian: + med( r.gpu ).toFixed( 2 ), frameMsMedian: + med( r.dts ).toFixed( 2 ), frameMsP95: + p95( r.dts ).toFixed( 2 ), frames: r.dts.length, ...info } ) );
		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}
