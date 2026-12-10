// Captures of the gravitational anomalies in the real app: node test/anomalies-shots.mjs [outDir]
//   anom_card_cockpit   a wormhole selected from the seat: its holo card ( Wormhole to <login> ) on the glass, with the nav buttons
//   anom_card_explore   the same card in explore, with Fly to and Jump now
//   anom_chart          the galaxy chart's Gravitational anomalies tab
//   anom_worlds         the cockpit WORLDS screen's ANOMALIES tab ( zoomed in on it ), and its canvas alone ( anom_worlds_canvas )
//   anom_nav            the NAV screen's canvas with the wormholes ( amber rings ) and one selected
//   anom_nav_rings      the same framed out ( FIT ) to the wormholes' orbits
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5317 );
const out = process.argv[ 2 ] || '/tmp';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const ready = ( page ) => page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60 && ! window.__app._prologue && window.__app.flight.state === 'flying', null, { timeout: 120000 } );
const canvasPng = async ( page, name, file ) => {

	const url = await page.evaluate( ( n ) => { const s = __app.cockpit.screens[ n ]; s.dirty = true; s.draw(); return s.canvas.toDataURL( 'image/png' ); }, name );
	writeFileSync( file, Buffer.from( url.split( ',' )[ 1 ], 'base64' ) );

};

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await ready( page );
	await page.evaluate( () => __app.ui.setKeys?.( false ) );
	const worm = await page.evaluate( () => { const a = __app, w = a.anomalies.list().find( ( x ) => x.kind === 'wormhole' ); a.anomalies.target( w.name ); return w.name; } );
	console.log( 'wormhole', worm );
	await page.waitForTimeout( 2500 );
	await page.screenshot( { path: `${ out }/anom_card_cockpit.png` } );
	await canvasPng( page, 'nav', `${ out }/anom_nav.png` );
	// the NAV plot framed out to the wormholes' rings ( FIT with the wormhole targeted )
	await page.evaluate( () => { const n = __app.cockpit.screens.nav; n.fit( true ); n.dirty = true; } );
	await page.waitForTimeout( 1200 );
	await canvasPng( page, 'nav', `${ out }/anom_nav_rings.png` );

	// the WORLDS screen's ANOMALIES tab
	await page.evaluate( () => { const ck = __app.cockpit; ck.screens.worlds.setTab( 'anomalies' ); ck.zoomTo( 'worlds' ); } );
	await page.waitForTimeout( 1800 );
	await page.screenshot( { path: `${ out }/anom_worlds.png` } );
	await canvasPng( page, 'worlds', `${ out }/anom_worlds_canvas.png` );
	await page.evaluate( () => __app.cockpit.zoomTo( null ) );
	await page.waitForTimeout( 800 );

	// explore: the flat card
	await page.evaluate( ( w ) => { __app.setMode( 'explore' ); __app.selectByName( w ); }, worm );
	await page.waitForTimeout( 2500 );
	await page.screenshot( { path: `${ out }/anom_card_explore.png` } );

	// the galaxy chart's anomalies tab
	await page.evaluate( () => { __app.selectByName( null ); __app.ui.openChart(); } );
	await page.waitForTimeout( 500 );
	await page.evaluate( () => __app.ui.chart.setTab( 'anomalies' ) );
	await page.waitForFunction( () => __app.galaxy.full !== false, null, { timeout: 120000 } ).catch( () => {} );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => { const c = __app.ui.chart, h = c.anomList.find( ( a ) => a.kind === 'hole' && ! a.home ); if ( h ) c.select( h.login ); } );
	await page.waitForTimeout( 500 );
	await page.screenshot( { path: `${ out }/anom_chart.png` } );

	const mctx = await browser.newContext( { viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true } );
	const m = await mctx.newPage();
	await m.goto( `http://127.0.0.1:${ PORT }/?prologue=0` );
	await ready( m );
	await m.evaluate( () => { __app.ui.openChart(); __app.ui.chart.setTab( 'anomalies' ); } );
	await m.waitForTimeout( 2500 );
	await m.screenshot( { path: `${ out }/anom_chart_phone.png` } );

} finally {

	await browser.close();
	await server.close();

}
