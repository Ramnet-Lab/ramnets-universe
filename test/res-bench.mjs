// What each stage of a frame costs at each internal scale: node test/res-bench.mjs [view ...]
//   views: seated, chase. Output 1440x900 CSS at dpr 2 ( 2880x1800 ). Per scale the tracer, the craft and cabin meshes and the
//   whole post chain are each recorded K times into one submit and timed to onSubmittedWorkDone, minus an empty submit; the
//   fastest of 7 runs ( the machine runs other GPU work ). Also prints where the adaptive controller settles after 12 s.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5335 );
const only = process.argv.slice( 2 );
const QS = process.env.QS ?? '';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

const bench = ( page, scales ) => page.evaluate( async ( scales ) => {

	const { GPU } = await import( '/src/engine/gpu/GPU.js' );
	const a = __app, post = a.post, K = 8;
	const once = async ( fn ) => {

		await GPU.queue.onSubmittedWorkDone();
		GPU.submit();
		await GPU.queue.onSubmittedWorkDone();
		const t0 = performance.now();
		for ( let k = 0; k < K; k ++ ) fn();
		GPU.submit();
		await GPU.queue.onSubmittedWorkDone();
		return performance.now() - t0;

	};
	const time = async ( fn ) => { const t = []; for ( let i = 0; i < 7; i ++ ) t.push( await once( fn ) ); return Math.min( ...t ) / K; };
	const frames = ( n ) => new Promise( ( r ) => { let i = 0; const f = () => ( ++ i >= n ? r() : requestAnimationFrame( f ) ); requestAnimationFrame( f ); } );
	const out = [];
	a.adaptive = false;
	for ( const s of scales ) {

		a.setRenderScale( s );
		await frames( 20 );
		const v = post.internalSize();
		const empty = await time( () => {} );
		const trace = await time( () => a.trace.render( v.x, v.y ) ) - empty;
		const ship = await time( () => a.shipRenderer.render( a.camera, v.x, v.y ) ) - empty;
		const postMs = await time( () => post.render() ) - empty;
		out.push( { scale: s, internal: `${ v.x }x${ v.y }`, trace: +trace.toFixed( 2 ), meshes: +ship.toFixed( 2 ), post: +postMs.toFixed( 2 ) } );

	}

	return out;

}, scales );

try {

	for ( const [ name, mode ] of [ [ 'seated', 'cockpit' ], [ 'chase', 'chase' ] ] ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' } );
		const page = await ctx.newPage();
		page.setDefaultTimeout( 300000 );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ mode }${ QS }` );
		await page.waitForFunction( () => window.__app && __app.revealed && __app.engine.frame > 60, null, { timeout: 120000 } );
		await page.evaluate( () => { __app.ui.setKeys( false, false ); window.__resetFlight && __resetFlight(); } );
		await page.waitForTimeout( 12000 );
		const settled = await page.evaluate( () => ( { ...__app.quality, gpuMs: +( __app.gpuMs || 0 ).toFixed( 1 ), canvas: [ __app.engine.canvas.width, __app.engine.canvas.height ] } ) );
		console.log( name, 'adaptive settled at', JSON.stringify( settled ) );
		const r = await bench( page, [ 1, 0.75, 0.5 ] );
		console.log( name );
		console.table( r );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
