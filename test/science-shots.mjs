// Screenshots of the science instruments on the harness page ( test/science-harness.html ), no station needed. OUT=/path ( default
// /tmp/science ), TEST_PORT. Each shot is the whole page: the spectrograph, radio telescope and target strip left, EO/IR right.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5461 ), out = process.env.OUT || '/tmp/science';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true } );
const SHOTS = ( process.env.SHOTS || '' ).split( ',' ).filter( Boolean );
const all = [
	[ 'home-centre', 'target=centre&band=FULL&eo=VIS' ],
	[ 'home-planet-vis', 'target=rea&fixture=1&eo=VIS' ],
	[ 'home-planet-tir', 'target=rea&fixture=1&eo=TIR&band=VIS' ],
	[ 'home-planet-offline', 'target=vLLMForge&offline=1&eo=TIR' ],
	[ 'star-system', 'sys=karpathy&target=centre&offline=1&eo=VIS' ],
	[ 'star-planet', 'sys=karpathy&offline=1&eo=VIS&pick=1' ],
	[ 'wormhole', 'target=worm:karpathy&offline=1&eo=VIS' ],
];
try {

	const page = await browser.newPage( { viewport: { width: 1090, height: 900 }, deviceScaleFactor: 2 } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( 'console', m.text() ); } );
	for ( const [ name, qs ] of all ) {

		if ( SHOTS.length && ! SHOTS.includes( name ) ) continue;
		await page.goto( `http://127.0.0.1:${ PORT }/test/science-harness.html?${ qs }&settle=2500` );
		await page.waitForFunction( () => window.__ready, null, { timeout: 60000 } );
		if ( /pick=1/.test( qs ) ) await page.evaluate( () => { const s = __deck.sky.sources.find( ( x ) => x.kind === 'planet' ); __deck.sky.pick( s.key ); } );
		await page.mouse.move( 330, 130 );
		await page.mouse.move( 820, 150 );
		await page.waitForTimeout( 1200 );
		await page.screenshot( { path: `${ out }/${ name }.png` } );
		console.log( 'shot', `${ out }/${ name }.png` );

	}

} finally {

	await browser.close();
	await server.close();

}
