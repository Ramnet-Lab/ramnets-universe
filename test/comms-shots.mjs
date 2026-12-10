// The comms desk's four canvases laid out flat ( node test/comms-shots.mjs [out.png] ): a look at the panes and the pad at full size.
import { createServer } from 'vite';
import { chromium } from 'playwright';
const root = process.cwd();
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: 5292, strictPort: true, hmr: false } } );
await server.listen();
const b = await chromium.launch( { channel: 'chrome', headless: true } );
const p = await b.newPage( { viewport: { width: 2880, height: 1300 }, deviceScaleFactor: 1 } );
await p.goto( 'http://127.0.0.1:5292/test/comms.html?preview' );
await p.waitForFunction( () => window.__ready, null, { timeout: 60000 } );
await p.waitForTimeout( 800 );
await p.evaluate( () => document.fonts.ready );
await p.screenshot( { path: process.argv[ 2 ] || '/private/tmp/comms-shots/preview.png' } );
await b.close(); await server.close();
