// GPU time bench for the VR work: node test/xr/bench.mjs [desktop|vr] [cockpit|explore ...]
//   desktop: the window loop at a pinned scale ( ?scale=1, adaptive quality off ), the median GPU time of a frame ( ?perf=1 timestamps ).
//   vr: the fake headset ( test/xr/xr-mock.js ) at Quest 3 eye size ( 2064 x 2208 at scale 1, times each quality's layer scale ), every
//   VR quality, the GPU time of a stereo frame: each eye is its own submit, timed apart, and the two of one XR frame are summed ( the
//   first eye also pays for the HUD panel and the reflection probe, the last for the exposure meter ). Headless Chrome; TEST_PORT ( 5232 ).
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
			// each submit's profiler frame tagged with its XR frame and eye ( the profiler reads the tag when a frame begins )
			await page.evaluate( async () => {

				const { GPU } = await import( '/src/engine/gpu/GPU.js' );
				const { Profiler } = await import( '/src/engine/gpu/Profiler.js' );
				// more readback buffers: with two submits a frame the profiler's ring of 4 runs dry and skips submits, leaving few whole pairs
				const sz = Profiler._resolve.size; // the readback buffers are its size
				for ( let i = 0; i < 16; i ++ ) Profiler._free.push( GPU.device.createBuffer( { size: sz, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: 'perf readback ( bench )' } ) );
				const b = GPU.beginFrame;
				// the second eye's frame begins inside renderStereo, after the first eye ( xr._eye set ); any other begin is the first's
				GPU.beginFrame = function ( ...a ) { window.__perfTag = __xrMock.frames + ':' + ( __app.xr._eye ? 1 : 0 ); return b.apply( this, a ); };

			} );
			for ( const q of [ 'low', 'medium', 'high' ] ) {

				await page.evaluate( ( q ) => { __app.xr.quality = q; __app.adaptive = false; }, q );
				await settle( 2500 );
				await page.evaluate( () => __gpuPerf.reset() );
				await settle( SECONDS * 1000 );
				const r = await page.evaluate( () => ( { f: __gpuPerf.frames().map( ( x ) => [ x.tag, x.total ] ), eye: __app.xr.eyeSize(), steps: __app.trace.maxStepsRest } ) );
				// pairs: both eyes of one XR frame timed ( a readback ring that runs dry skips a submit: that frame is left out )
				const by = new Map();
				for ( const [ tag, t ] of r.f ) { const [ fr, e ] = String( tag ).split( ':' ); if ( ! by.has( fr ) ) by.set( fr, [] ); by.get( fr )[ + e ] = t; }
				const pairs = [], e0 = [], e1 = [];
				for ( const v of by.values() ) if ( v.length === 2 && v[ 0 ] !== undefined && v[ 1 ] !== undefined ) { pairs.push( v[ 0 ] + v[ 1 ] ); e0.push( v[ 0 ] ); e1.push( v[ 1 ] ); }
				if ( ! pairs.length ) {

					// no whole pair timed ( seen at high in the free view: the profiler drops every second eye's readback ): the first eyes alone
					const f0 = r.f.filter( ( [ tag ] ) => String( tag ).endsWith( ':0' ) ).map( ( x ) => x[ 1 ] );
					console.log( `vr ${ mode } ${ q }: eye ${ r.eye.join( 'x' ) }, steps ${ r.steps }: no whole pairs; first eye median ${ med( f0 ).toFixed( 2 ) } ms ( ${ f0.length } )` );
					continue;

				}

				console.log( `vr ${ mode } ${ q }: eye ${ r.eye.join( 'x' ) }, steps ${ r.steps }: stereo median ${ med( pairs ).toFixed( 2 ) } ms, quiet ${ quiet( pairs ).toFixed( 2 ) } ms ( ${ pairs.length } pairs; eyes ${ med( e0 ).toFixed( 2 ) } + ${ med( e1 ).toFixed( 2 ) } ms )` );

			}

			await page.evaluate( () => __app.xr.exit() );

		}

		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}
