// Navigation screenshots through the running app ( Vite + headless Chrome with WebGPU ):
//   node test/nav-shots.mjs [out dir]   writes nav_<view>_<w>x<h>.png: the ball and the overlay in chase and cockpit, the map with a node,
//   at 1440x900 and 390x844, and the Ranger's ( nav_ranger_... ) at 1440x900. A visual check, not a test: look at them.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const out = process.argv[ 2 ] || '/tmp';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: Number( process.env.SHOT_PORT || 5315 ), strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	for ( const [ w, h, ship ] of [ [ 1440, 900, '' ], [ 390, 844, '' ], [ 1440, 900, 'ranger' ] ] ) for ( const mode of [ 'chase', 'cockpit' ] ) {

		const tag = ship ? `${ ship }_` : '';

		const page = await browser.newPage( { viewport: { width: w, height: h } } );
		page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[page error] ${ m.text() }` ); } );
		await page.goto( `http://127.0.0.1:${ server.config.server.port }/?scale=1&dpr=1&prologue=0&mode=${ mode }${ ship ? '&ship=' + ship : '' }` );
		await page.waitForFunction( () => window.__app && window.__app.engine.frame > 90 && window.__nav, null, { timeout: 90000 } );
		await page.waitForFunction( () => __app.revealed, null, { timeout: 90000 } ).catch( async () => console.log( 'not revealed', await page.evaluate( () => __app.engine.frame ) ) );
		await page.evaluate( () => { __app.ui.setHidden( false ); __nav.setEnabled( true ); __nav.hold.set( 'prograde' ); } );
		await page.waitForTimeout( 3000 );
		await page.screenshot( { path: `${ out }/nav_${ tag }${ mode }_${ w }x${ h }.png`, timeout: 180000 } );
		// the map, with a node a little way along the path
		await page.evaluate( () => __nav.toggleMap() );
		await page.waitForFunction( () => __nav.result && __nav.result.count > 20, null, { timeout: 30000 } );
		await page.evaluate( () => { const r = __nav.result; __nav.node = { tau: r.points[ Math.floor( r.count / 4 ) * 7 + 5 ], dv: [ 0.004, 0, 0.001 ] }; __nav.predictor.refresh(); } );
		await page.waitForTimeout( 2500 );
		await page.screenshot( { path: `${ out }/nav_map_${ tag }${ mode }_${ w }x${ h }.png`, timeout: 180000 } );
		console.log( ship || 'asterline', mode, w, h, await page.evaluate( () => JSON.stringify( { map: __nav.map.active, hold: __nav.hold.mode, err: +__nav.hold.error.toFixed( 3 ), count: __nav.result && __nav.result.count, events: __nav.result && __nav.result.events.map( ( e ) => e.kind ).join( ',' ), hull: __nav.hud.hull && __nav.hud.hull.map( Math.round ) } ) ) );
		if ( mode === 'chase' && w === 1440 && ! ship ) {

			// keys: the map leaves free look, and its Esc closes the map only ( free look stays off, the view stays chase )
			await page.evaluate( () => __nav.closeMap() );
			const st = () => page.evaluate( () => ( { map: __nav.map.active, free: __app.shipCamera.free.on, mode: __app.mode, ui: __app.ui.mode } ) );
			const step = async ( key ) => { await page.keyboard.press( key ); await page.waitForTimeout( 400 ); return st(); };
			const f = await step( 'f' ), y = await step( 'y' ), esc = await step( 'Escape' );
			const ok = f.free && ! f.map && y.map && ! y.free && ! esc.map && ! esc.free && esc.mode === 'chase' && esc.ui === 'ship';
			console.log( `${ ok ? 'PASS' : 'FAIL' } F, then Y, then Esc: ${ JSON.stringify( { f, y, esc } ) }` );

		}

		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}
