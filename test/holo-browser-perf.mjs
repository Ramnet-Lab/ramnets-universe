// Frame cost of the holo browser: seated at the desk ( pane and keys in view, the pane repainting as the caret blinks ), frame
// intervals with the desk shown and with it hidden ( meshes off, hologram meshes out of the overlay, canvases not drawn ), alternated
// in blocks so load drift on the machine hits both. GitHub is mocked. PERF_PORT, VW, VH, BLOCKS ( default 6 ), SECS ( per block, 4 ).
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { ghMock } from './holo-browser-mock.mjs';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.PERF_PORT || 5449 ), VW = Number( process.env.VW || 1600 ), VH = Number( process.env.VH || 900 );
const BLOCKS = Number( process.env.BLOCKS || 6 ), SECS = Number( process.env.SECS || 4 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const med = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ s.length >> 1 ]; };
try {

	const page = await browser.newPage( { viewport: { width: VW, height: VH } } );
	await page.route( /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//, ( r ) => { const a = ghMock( r.request().url() ); r.fulfill( { status: a.status, body: a.body, headers: a.headers } ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.holoBrowser && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( async () => {

		const app = __app, c = app.cockpit;
		app.setHolo( false );
		app.setWalking( true );
		c.feet.set( - 3.0, - 1.66, 1.45 );
		app.setWalking( false );
		const hb = app.holoBrowser, holo = app.post.holo, keep = [ ...holo.meshes ];
		const theirs = keep.filter( ( m ) => ! hb.holo.includes( m ) );
		window.__set = ( on ) => {

			for ( const m of hb.meshes ) m.visible = on;
			holo.meshes = on ? keep : theirs;
			holo.enabled = holo._enabled;
			for ( const m of hb.holo ) m.visible = on;
			c.screens.web_pane.dirty = on; c.screens.web_keys.dirty = on;
			if ( ! on ) { hb.pane._draw = hb.pane.draw; hb.pane.draw = () => false; hb.keys._draw = hb.keys.draw; hb.keys.draw = () => false; } else if ( hb.pane._draw ) { hb.pane.draw = hb.pane._draw; hb.keys.draw = hb.keys._draw; }

		};
		window.__iv = [];
		let last = performance.now();
		window.__rec = false;
		const tick = ( t ) => { if ( window.__rec ) window.__iv.push( t - last ); last = t; requestAnimationFrame( tick ); };
		requestAnimationFrame( tick );
		hb.pane.focusAddress(); // the caret blinks: the pane repaints twice a second

	} );
	await page.waitForTimeout( 4000 );
	const res = { on: [], off: [] };
	for ( let i = 0; i < BLOCKS * 2; i ++ ) {

		const on = i % 2 === 0;
		await page.evaluate( ( v ) => { __set( v ); }, on );
		await page.waitForTimeout( 800 );
		await page.evaluate( () => { __iv = []; __rec = true; } );
		await page.waitForTimeout( SECS * 1000 );
		const iv = await page.evaluate( () => { __rec = false; return __iv; } );
		res[ on ? 'on' : 'off' ].push( med( iv ) );

	}
	const m = ( a ) => med( a ).toFixed( 2 );
	const ms = await page.evaluate( () => __app.cockpit.ms );
	console.log( `seated at the desk ${ VW }x${ VH }: median frame ${ m( res.on ) } ms with the desk, ${ m( res.off ) } ms without ( blocks: on ${ res.on.map( ( x ) => x.toFixed( 1 ) ).join( ' ' ) } | off ${ res.off.map( ( x ) => x.toFixed( 1 ) ).join( ' ' ) } ); cockpit screens cpu ${ ms.toFixed( 3 ) } ms` );
	console.log( 'triangles', await page.evaluate( () => __app.holoBrowser.triangles + 2 * 2 + 2 + 2 ) );

} finally {

	await browser.close();
	await server.close();

}
