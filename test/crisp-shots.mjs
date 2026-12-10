// Whole-image sharpness on the live configuration ( adaptive quality on, as a visitor gets it ): node test/crisp-shots.mjs outDir [view ...]
//   views: seated, bridge ( standing at the front of the bridge ), table ( at the starboard rail, the galaxy layer ), aft ( the aft deck ),
//   chase ( outside, near the hole ), system ( outside, in a star system ). Output 1440x900 CSS at dpr 2. Each view waits for the
//   adaptive controller to settle ( SETTLE ms, default 15000 ), then records the rung and the GPU time and shoots. Uses only app
//   APIs that predate the decoupled resolution, so the same script shoots a checkout of the old code for the before pictures.
//   Edge sharpness of the crops is measured by test/crisp-metric.py.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = process.env.ROOT || process.cwd();
const PORT = Number( process.env.TEST_PORT || 5336 );
const args = process.argv.slice( 2 );
const out = args.shift() || '/tmp/crisp';
mkdirSync( out, { recursive: true } );
const only = args;
const SETTLE = Number( process.env.SETTLE || 15000 );
const QS = process.env.QS || '';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

const standTable = ( page ) => page.evaluate( async () => {

	const a = __app, ck = a.cockpit, ht = a.holoTable, T = ht.table;
	if ( ! ck.walking ) a.setWalking( true );
	if ( ht.layer !== 'galaxy' ) ht.press( 'layer', a );
	const v = ck.feet.clone();
	const f = ht.tableToShip( v.set( T.w / 2 + T.rail + 0.75, 0, 0 ) );
	ck.feet.set( f.x, ck._walk.floor, f.z );
	const L = ht.tableToShip( v.set( 0, 0.25, 0 ) );
	const e = ck.feet.clone(); e.y += ck._walk.eye;
	const d = L.sub( e );
	ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );
	ht.idle = - 1e9;

} );

const VIEWS = {
	seated: { mode: 'cockpit' },
	bridge: { mode: 'cockpit', setup: ( page ) => page.evaluate( () => { const c = __app.cockpit; __app.setWalking( true ); c.feet.set( ...c._walk.seat ); c.feet.x += 0.75; c.feet.z += 0.15; c.walkYaw = 0.2; c.walkPitch = - 0.12; } ) },
	table: { mode: 'cockpit', setup: async ( page ) => {

		await standTable( page );
		await page.waitForFunction( () => __app.galaxy.full && __app.holoTable.g && __app.holoTable.stats.galaxy > 1000, null, { timeout: 120000 } ).catch( () => {} );
		await standTable( page );

	} },
	aft: { mode: 'cockpit', setup: ( page ) => page.evaluate( () => {

		const c = __app.cockpit;
		__app.setWalking( true );
		c.feet.set( ...c._walk.seat ); c.walkYaw = Math.PI; c.walkPitch = 0;
		for ( let i = 0; i < 70; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );
		for ( let i = 0; i < 56; i ++ ) c.walkStep( 1 / 60, 0, - 1, false, 0, 0 );
		for ( let i = 0; i < 130; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );

	} ) },
	chase: { mode: 'chase' },
	system: { mode: 'chase', setup: ( page ) => page.evaluate( async () => { const a = __app; await a.world.galaxy.ensureFull(); const acc = a.world.galaxy.accounts.get( 'torvalds' ); if ( acc ) acc.dp = 40; a._swapSystem( 'torvalds', true ); } ) },
};

const rows = [];
try {

	for ( const [ name, v ] of Object.entries( VIEWS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' } );
		const page = await ctx.newPage();
		page.setDefaultTimeout( 300000 );
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /403|Failed to load resource/.test( m.text() ) ) console.log( `[${ name } error] ${ m.text().slice( 0, 300 ) }` ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ v.mode }${ QS }` );
		await page.waitForFunction( () => window.__app && __app.revealed && __app.engine.frame > 60, null, { timeout: 120000 } );
		await page.evaluate( () => { __app.ui.setKeys( false, false ); window.__resetFlight && __resetFlight(); } );
		if ( v.setup ) await v.setup( page );
		await page.waitForTimeout( SETTLE );
		const q = await page.evaluate( () => ( { ...__app.quality, trace: __app.post.traceScale, gpuMs: +( __app.gpuMs || 0 ).toFixed( 1 ), fps: +( __app.fps || 0 ).toFixed( 0 ), canvas: `${ __app.engine.canvas.width }x${ __app.engine.canvas.height }` } ) );
		const file = `${ out }/${ name }.png`;
		await page.screenshot( { path: file } );
		rows.push( { view: name, ...q } );
		console.log( name, file, JSON.stringify( q ) );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}

console.table( rows );
writeFileSync( `${ out }/quality.json`, JSON.stringify( rows, null, 1 ) );
