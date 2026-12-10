// Screenshots of the metal_panel harness ( test/surface-harness-metal.html ) for looking at the surface by eye.
// Usage: node test/metal-shots.mjs [outDir] [view:variant:room:mode[:t[:ss]] ...]
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const out = resolve( process.argv[ 2 ] || resolve( root, 'test/shots/metal' ) );
mkdirSync( out, { recursive: true } );
const list = process.argv.slice( 3 ).length ? process.argv.slice( 3 ) : [
	'wall:0:0:lit', 'close:0:6:lit', 'corner:0:1:lit', 'grazing:0:3:lit', 'far:0:2:lit', 'ceiling:0:0:lit', 'kick:0:6:lit',
	'wall:3:0:lit', 'close:3:1:lit', 'wall:2:6:lit', 'wall:0:6:normal', 'wall:0:6:rough',
];
const PORT = Number( process.env.TEST_PORT || 5231 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.error( '[page]', m.text() ); } );
	page.on( 'pageerror', ( e ) => console.error( '[page exception]', e.message ) );
	for ( const spec of list ) {

		const [ view, variant, room, mode, t = '1.3', ss = '2' ] = spec.split( ':' );
		await page.goto( `http://127.0.0.1:${ PORT }/test/surface-harness-metal.html?view=${ view }&variant=${ variant }&room=${ room }&mode=${ mode }&t=${ t }&ss=${ ss }` );
		await page.waitForFunction( () => window.__harnessReady, null, { timeout: 120000 } );
		const file = resolve( out, `${ view }-v${ variant }-r${ room }-${ mode }.png` );
		await page.screenshot( { path: file } );
		console.log( file );

	}

} finally {

	await browser.close();
	await server.close();

}
