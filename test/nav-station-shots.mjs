// Flat review shots of the navigation station's two panes and its pad ( test/nav-station.html?view=1 ), and, with APP=1, the station in
// the running app: seated, standing behind it, from the helm, zoomed. OUT=/path ( default /tmp/nav-station ), TEST_PORT.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5448 ), out = process.env.OUT || '/tmp/nav-station';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( { viewport: { width: 1520, height: 1000 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	for ( const [ name, qs ] of [ [ 'flat_course', '' ], [ 'flat_empty', '&empty=1' ] ] ) {

		await page.goto( `http://127.0.0.1:${ PORT }/test/nav-station.html?view=1${ qs }` );
		await page.waitForFunction( () => window.__view, null, { timeout: 60000 } );
		await page.waitForTimeout( 800 );
		await page.screenshot( { path: `${ out }/${ name }.png`, fullPage: true } );

	}

} finally { await browser.close(); await server.close(); }
