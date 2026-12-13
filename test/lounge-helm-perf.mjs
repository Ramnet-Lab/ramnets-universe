// Helm frame cost with the lounge's film screen aboard: node test/lounge-helm-perf.mjs   ( TEST_PORT, VW, VH, SECS, BLOCKS, CHROME )
//   Seated at the helm, the lounge's screen behind the eye: the smoothed GPU time ( app.gpuMs ), the median frame interval, and how
//   often the crisp-screen overlay drew the screen, in alternating blocks of SECS seconds with its overlay item as the code decides
//   ( code ) and taken out ( off ), BLOCKS of each, so load drift hits both. code matching off: the helm pays nothing for the screen.
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5216 ), VW = Number( process.env.VW || 1600 ), VH = Number( process.env.VH || 900 ), SECS = Number( process.env.SECS || 4 ), BLOCKS = Number( process.env.BLOCKS || 6 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: [ '--enable-unsafe-webgpu' ], defaultViewport: { width: VW, height: VH } } );
try {

	const page = await browser.newPage();
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&relay=off&noAudio&fps`, { waitUntil: 'load', timeout: 120000 } );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.loungeScreen && window.__app.engine.frame > 60, { timeout: 180000, polling: 500 } );
	await page.evaluate( () => { __app.adaptive = false; __app.setHolo( false ); } ); // a fixed render scale: adaptive quality never changes the work between blocks
	// one block: SECS seconds of frames, with the screen's overlay item drawn as the code decides ( 'code' ) or out of it ( 'off' )
	const block = ( mode ) => page.evaluate( async ( [ secs, mode ] ) => {

		const a = __app, m = a.cockpit.meshes.tv_screen, tv = a.post.screens.items.find( ( it ) => it.mesh === m );
		const keep = a.post.screens.items;
		a.post.screens.items = mode === 'off' ? keep.filter( ( it ) => it !== tv ) : keep;
		const iv = [], gpu = [], on = [];
		let last = performance.now();
		const t0 = last;
		await new Promise( ( done ) => { const f = () => { const n = performance.now(); iv.push( n - last ); last = n; gpu.push( a.gpuMs ?? NaN ); on.push( mode !== 'off' && tv.on ? 1 : 0 ); if ( n - t0 < secs * 1000 ) requestAnimationFrame( f ); else done(); }; requestAnimationFrame( f ); } );
		a.post.screens.items = keep;
		const med = ( x ) => { const s = x.filter( Number.isFinite ).sort( ( p, q ) => p - q ); return s[ s.length >> 1 ]; };
		return { mode, frameMs: med( iv ), gpuMs: med( gpu ), tvDrawn: on.reduce( ( p, q ) => p + q, 0 ) / on.length, station: a.cockpit.station };

	}, [ SECS, mode ] );
	await block( 'code' ); // settle
	const res = { code: [], off: [] };
	for ( let i = 0; i < BLOCKS; i ++ ) for ( const m of i % 2 ? [ 'off', 'code' ] : [ 'code', 'off' ] ) { const r = await block( m ); res[ m ].push( r ); console.log( JSON.stringify( r ) ); }
	const med = ( x ) => { const s = [ ...x ].sort( ( p, q ) => p - q ); return s[ s.length >> 1 ]; };
	for ( const m of [ 'code', 'off' ] ) console.log( `${ m }: gpu ${ med( res[ m ].map( ( r ) => r.gpuMs ) ).toFixed( 2 ) } ms, frame ${ med( res[ m ].map( ( r ) => r.frameMs ) ).toFixed( 2 ) } ms, screen drawn ${ ( res[ m ].reduce( ( p, r ) => p + r.tvDrawn, 0 ) / res[ m ].length * 100 ).toFixed( 0 ) }% of frames` );


} finally { await browser.close(); await server.close(); }
