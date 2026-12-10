// Cartography table navigation review shots: node test/holonav-shots.mjs [outDir]
//   standing at the rail without ever sitting: the ship's own orbit line, at FIT, zoomed in on the ship and zoomed out; a target
//   picked and a transfer planned and engaged from the table while standing; a maneuver node set from the table's flight-plan
//   strip; walking away from the table while the autopilot flies ( the HUD's autopilot pill ). Prints frame-time and triangles.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5334 );
const out = process.argv[ 2 ] || '/tmp/holonav';
mkdirSync( out, { recursive: true } );
const EXTRA = process.env.QS || '';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const shot = async ( page, name ) => { await page.screenshot( { path: `${ out }/${ name }.png` } ); console.log( `${ out }/${ name }.png` ); };

const standAt = ( page, side, look = [ 0, 0.6, 0 ], back = 0.9 ) => page.evaluate( ( { side, look, back } ) => {

	const a = __app, ck = a.cockpit, ht = a.holoTable, T = ht.table;
	if ( ! ck.walking ) a.setWalking( true );
	const v = ck.feet.clone();
	const f = ht.tableToShip( side ? v.set( side * ( T.w / 2 + T.rail + back ), 0, 0 ) : v.set( 0, 0, T.l / 2 + T.rail + back ) );
	ck.feet.set( f.x, ck._walk.floor, f.z );
	const L = ht.tableToShip( v.set( look[ 0 ], look[ 1 ], look[ 2 ] ) );
	const e = ck.feet.clone(); e.y += ck._walk.eye;
	const d = L.sub( e );
	ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );

}, { side, look, back } );

const state = ( page ) => page.evaluate( () => {

	const a = __app, o = a.orbit, ap = o.autopilot, ht = a.holoTable;
	return { walking: a.cockpit.walking, live: o.active, path: o.view.path ? o.view.path.length / 3 : 0, plan: o.view.plan ? o.view.plan.length / 3 : 0, target: o.target && o.target.name,
		ap: ap.active ? `${ ap.kind } ${ ap.phase }: ${ ap.text }` : `off ${ ap.text }`, node: o.node ? o.node.dv.join( ',' ) : null, segs: ht.stats.path, ms: ht.ms.toFixed( 3 ),
		pill: ( () => { const el = document.querySelector( '.apnote' ); return el ? ( el.hidden ? 'hidden' : el.textContent ) : 'none'; } )() };

} );

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /403/.test( m.text() ) ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ EXTRA }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.holoTable && window.__app.engine.frame > 60 && window.__app.flight.state === 'flying', null, { timeout: 90000 } );

	await page.keyboard.press( 'KeyK' ); // the legend off: the table is what is under review
	// straight up from the seat to the rail: the pilot never sat through a prediction
	await standAt( page, 1 );
	await page.evaluate( () => { __app.holoTable.idle = - 1e9; } );
	await page.waitForTimeout( 2500 );
	console.log( 'standing:', JSON.stringify( await state( page ) ) );
	await shot( page, 'hn_1_standing_orbit' );

	// the ship's line at each zoom: FIT, then zoomed in ( twice ), then out
	await page.evaluate( () => { const ht = __app.holoTable; ht.press( 'fit', __app ); } );
	await page.waitForTimeout( 1200 );
	await page.evaluate( () => { const ht = __app.holoTable; ht.press( 'zoomIn', __app ); ht.press( 'zoomIn', __app ); } );
	await page.waitForTimeout( 1500 );
	await shot( page, 'hn_2_zoom_in' );
	await page.evaluate( () => { const ht = __app.holoTable; ht.press( 'reset', __app ); ht.press( 'zoomOut', __app ); ht.press( 'zoomOut', __app ); } );
	await page.waitForTimeout( 1500 );
	await shot( page, 'hn_3_zoom_out' );
	await page.evaluate( () => { const ht = __app.holoTable; const r = ht.press( 'sShip', __app ); } );
	await page.waitForTimeout( 1800 );
	await shot( page, 'hn_3b_on_ship' );
	await page.evaluate( () => { const ht = __app.holoTable; ht.press( 'reset', __app ); } );
	await page.waitForTimeout( 1000 );

	// pick a target on the table and engage the transfer, standing
	await page.evaluate( () => { const ht = __app.holoTable; const e = ht.planets.filter( ( p ) => ! p.worm ).sort( ( p, q ) => p.r - q.r )[ 2 ]; ht.sel = e.index; const r = ht.press( 'target', __app ); __app._holoTableAct( r ); } );
	await page.waitForTimeout( 1500 );
	await shot( page, 'hn_4_target' );
	await page.evaluate( () => { const ht = __app.holoTable; const r = ht.press( 'engage', __app ); __app._holoTableAct( r ); } );
	await page.waitForFunction( () => __app.orbit.autopilot.active && __app.orbit.autopilot.phase !== 'plan', null, { timeout: 15000 } ).catch( () => {} );
	await page.waitForTimeout( 2500 );
	console.log( 'engaged:', JSON.stringify( await state( page ) ) );
	await shot( page, 'hn_5_transfer_planned' );
	await standAt( page, 1, [ 0, 0.3, 0 ], 0.45 );
	await page.waitForTimeout( 600 );
	await shot( page, 'hn_6_strip_close' );

	// walk away from the table: the autopilot flies on, the HUD says so
	await page.evaluate( () => { const ck = __app.cockpit; ck.feet.set( ck.feet.x - 2.2, ck.feet.y, ck.feet.z - 2 ); ck.walkYaw = 0.4; ck.walkPitch = - 0.05; } );
	await page.waitForTimeout( 3000 );
	console.log( 'walked away:', JSON.stringify( await state( page ) ) );
	await shot( page, 'hn_7_autopilot_walking' );

	// cancel, then a node from the strip ( NODE, prograde + ), standing
	await standAt( page, 1 );
	await page.evaluate( () => { const ht = __app.holoTable; const r = ht.press( 'cancel', __app ); __app._holoTableAct( r ); } );
	await page.waitForTimeout( 500 );
	await page.evaluate( () => { const a = __app; a._holoTableAct( { type: 'orbit', op: 'node' } ); for ( let i = 0; i < 4; i ++ ) a._holoTableAct( { type: 'orbit', op: 'adj', axis: 0, sign: 1 } ); } );
	await page.waitForTimeout( 2500 );
	console.log( 'node:', JSON.stringify( await state( page ) ) );
	await shot( page, 'hn_8_node_planned' );

	// the galaxy course on the table's galaxy layer: the longest wormhole route to a system, laid as the app's course
	const course = await page.evaluate( async () => {

		const a = __app, ht = a.holoTable;
		a._holoTableAct( { type: 'orbit', op: 'del' } );
		ht.press( 'layer', a );
		await a.galaxy.ensureFull();
		await new Promise( ( r ) => setTimeout( r, 1500 ) );
		const { routeTo } = await import( '/src/data/route.js' );
		let best = null;
		for ( const l of ht.g ? ht.g.logins : [] ) { const r = routeTo( a.galaxy, a.world.login, l ); if ( r && r.length <= 5 && ( ! best || r.length > best.length ) ) best = r; }
		const dest = best ? best[ best.length - 1 ] : null;
		ht.gSel = dest; ht.setCenter( true, 'galaxy' );
		await new Promise( ( r ) => setTimeout( r, 300 ) ); // the buttons' state follows the pick next frame
		a._holoTableAct( ht.press( 'course', a ) );
		await new Promise( ( r ) => setTimeout( r, 2500 ) );
		return { dest, route: a.courseRoute, hops: ht.stats.courseHops, labels: ht.stats.labels.filter( ( l ) => /COURSE|^\d/.test( l ) ) };

	} );
	console.log( 'course:', JSON.stringify( course ) );
	await shot( page, 'hn_9_galaxy_course' );

	// cost: frame time and triangles, with the table in view
	const perf = await page.evaluate( async () => {

		const a = __app, ht = a.holoTable;
		const ts = [];
		for ( let i = 0; i < 120; i ++ ) { const t = performance.now(); await new Promise( ( r ) => requestAnimationFrame( r ) ); ts.push( performance.now() - t ); }
		ts.sort( ( x, y ) => x - y );
		let tris = 0;
		for ( const k in ht.bufs ) tris += ht.bufs[ k ].geometry.drawRange ? Math.floor( ( ht.bufs[ k ].visible ? ht.bufs[ k ].n : 0 ) / 3 ) : 0;
		const per = {}; for ( const k in ht.bufs ) per[ k ] = ht.bufs[ k ].visible ? Math.floor( ht.bufs[ k ].n / 3 ) : 0;
		return { frameMedianMs: ts[ 60 ].toFixed( 2 ), tableCpuMs: ht.ms.toFixed( 3 ), tris, per };

	} );
	console.log( 'perf:', JSON.stringify( perf ) );

} finally {

	await browser.close();
	await server.close();

}
