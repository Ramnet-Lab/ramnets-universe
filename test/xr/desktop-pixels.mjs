// The desktop picture, pinned for a before / after comparison: node test/xr/desktop-pixels.mjs [outDir]
//   Stops the frame loop, pins the clocks and the frame index, draws a few frames by hand in the cockpit and the free view, and saves
//   each canvas as <outDir>/desktop_<mode>.png. BASE=<dir of an earlier run> reports the pixels that differ from it ( the screens' wall
//   clocks always do ). TEST_PORT ( 5233 ).
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '../..' );
const PORT = Number( process.env.TEST_PORT || 5233 );
const out = resolve( process.argv[ 2 ] || '/tmp/vr-desktop' );
// the baseline would be overwritten by the run it is compared with
if ( process.env.BASE && resolve( process.env.BASE ) === out ) { console.error( 'BASE is the output directory: give another outDir' ); process.exit( 2 ); }
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
	args: [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ], defaultViewport: { width: 1280, height: 800 } } );

try {

	for ( const mode of [ 'cockpit', 'explore' ] ) {

		const page = await browser.newPage();
		page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ mode }&scale=1&noAudio&aa=fxaa&ao=0&probe=0`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 30, { timeout: 180000, polling: 500 } );
		const data = await page.evaluate( async () => {

			const a = __app, { GPU } = await import( '/src/engine/gpu/GPU.js' ), { G } = await import( '/src/engine/render/Frame.js' );
			a.engine.stop();
			a.adaptive = false;
			a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } ); a.flight.update = () => {};
			a.ship.position.set( 0, 4, 40 ); a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
			a.fly.setPose( new a.ship.position.constructor( 0, 6, 38 ), 0, Math.atan2( - 6, 38 ) );
			a.clockPaused = true; a._sdt = 1 / 60;
			for ( let i = 0; i < 6; i ++ ) { GPU.frame = 1000 + i; G.time.value = 10; a.timeM = 100; a._frame( 1 / 60 ); }
			await GPU.queue.onSubmittedWorkDone();
			return a.engine.canvas.toDataURL( 'image/png' );

		} );
		const png = Buffer.from( data.split( ',' )[ 1 ], 'base64' );
		writeFileSync( `${ out }/desktop_${ mode }.png`, png );
		let diff = '';
		if ( process.env.BASE ) {

			const a = await sharp( png ).raw().toBuffer(), b = await sharp( `${ process.env.BASE }/desktop_${ mode }.png` ).raw().toBuffer();
			let n = 0, big = 0;
			for ( let i = 0; i < a.length; i += 4 ) { const d = Math.max( Math.abs( a[ i ] - b[ i ] ), Math.abs( a[ i + 1 ] - b[ i + 1 ] ), Math.abs( a[ i + 2 ] - b[ i + 2 ] ) ); if ( d > 2 ) n ++; if ( d > 24 ) big ++; }
			diff = ` differs from BASE: ${ ( 100 * n / ( a.length / 4 ) ).toFixed( 3 ) } % of pixels by more than 2 levels, ${ ( 100 * big / ( a.length / 4 ) ).toFixed( 3 ) } % by more than 24`;

		}
		console.log( `${ mode }: ${ createHash( 'sha1' ).update( png ).digest( 'hex' ).slice( 0, 12 ) } ${ out }/desktop_${ mode }.png${ diff }` );
		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}
