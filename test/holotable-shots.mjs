// Cartography table review shots: node test/holotable-shots.mjs [outDir]
//   the seated view ( the table must not show in it ), standing at the starboard rail in the system layer, a hovered planet and
//   a hovered button, the galaxy layer loading and loaded, a picked system, the anomalies list ( a stand-in app.anomalies ),
//   from the aft end, and the "charting" table during the opening. QS=&scale=1 for full resolution.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5333 );
const out = process.argv[ 2 ] || '/tmp/holotable';
mkdirSync( out, { recursive: true } );
const EXTRA = process.env.QS || '';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// stand at the table: side 1 starboard rail, -1 port rail, 0 the aft end; look at the table's centre plus an offset ( table metres )
const shot = async ( page, name ) => { await page.screenshot( { path: `${ out }/${ name }.png` } ); console.log( `${ out }/${ name }.png` ); };

const standAt = ( page, side, look = [ 0, - 0.05, 0 ], back = 0.42 ) => page.evaluate( ( { side, look, back } ) => {

	const a = __app, ck = a.cockpit, ht = a.holoTable, T = ht.table;
	if ( ! ck.walking ) a.setWalking( true );
	const C = ht.tableToShip( ck.feet.clone().set( 0, 0, 0 ) );
	if ( side ) ck.feet.set( C.x + side * ( T.w / 2 + T.rail + back ), ck._walk.floor, C.z );
	else ck.feet.set( C.x, ck._walk.floor, C.z + T.l / 2 + T.rail + back );
	const L = C.clone().add( { x: look[ 0 ], y: look[ 1 ], z: look[ 2 ] } );
	const e = ck.feet.clone(); e.y += ck._walk.eye;
	const d = L.sub( e );
	ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );

}, { side, look, back } );

// turn the head onto a ship-space point and move the pointer ( the centre dot ) there
const aim = ( page, p ) => page.evaluate( ( p ) => {

	const a = __app, ck = a.cockpit;
	const e = ck.feet.clone(); e.y += ck._walk.eye;
	const d = ck.feet.clone().set( p.x, p.y, p.z ).sub( e );
	ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );
	a.holoTable.pointer = [ innerWidth / 2, innerHeight / 2, innerWidth, innerHeight ];

}, p );

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /403/.test( m.text() ) ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ EXTRA }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.holoTable && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	await page.waitForTimeout( 1500 );

	// seated: the table stays out of the window and the screens
	await shot( page, 'ht_seated' );
	await page.evaluate( () => { __app.cockpit.yawT = 100 * Math.PI / 180; } );
	await page.waitForTimeout( 900 );
	await shot( page, 'ht_seated_turned' );
	await page.evaluate( () => { __app.cockpit.yawT = 0; } );

	// pick a target from the seat, so the orbit game plots the path the table keeps once the pilot stands
	await page.evaluate( () => { const ht = __app.holoTable; const e = ht.planets.slice().sort( ( p, q ) => q.r - p.r )[ 2 ]; __app.selectByName( e.name ); } );
	await page.waitForTimeout( 2500 );

	await standAt( page, 1 );
	await page.evaluate( () => { __app.holoTable.idle = - 1e9; } );
	await page.waitForTimeout( 1500 );
	await shot( page, 'ht_standing_system' );

	// hover a planet ( the innermost one in the projection ) and a button
	const pl = await page.evaluate( () => { const ht = __app.holoTable; const e = ht.planets.slice().sort( ( p, q ) => p.r - q.r )[ 1 ]; const s = ht.toShip( ht.mapPoint( e.p ) ); return { x: s.x, y: s.y, z: s.z, name: e.name }; } );
	await aim( page, pl );
	await page.waitForTimeout( 400 );
	console.log( `hover planet ${ pl.name }: ${ await page.evaluate( () => __app.holoTable.hover ) }` );
	await shot( page, 'ht_hover_planet' );
	await standAt( page, 1, [ 0.3, - 0.15, 0 ], 0.3 );
	const b = await page.evaluate( () => { const s = __app.holoTable.buttonShip( 'engage', 1 ); return { x: s.x, y: s.y, z: s.z }; } );
	await aim( page, b );
	await page.waitForTimeout( 400 );
	console.log( `hover button: ${ JSON.stringify( await page.evaluate( () => __app.holoTable.hoverBtn ) ) }` );
	await shot( page, 'ht_hover_button' );

	// the galaxy layer: loading, then loaded
	await page.evaluate( () => { __app.holoTable.press( 'layer', __app ); } );
	await standAt( page, 1 );
	await page.waitForTimeout( 150 );
	await shot( page, 'ht_galaxy_loading' );
	await page.waitForFunction( () => __app.galaxy.full && __app.holoTable.g && __app.holoTable.stats.galaxy > 1000, null, { timeout: 120000 } ).catch( () => {} );
	await page.waitForTimeout( 1200 );
	console.log( `galaxy: ${ await page.evaluate( () => JSON.stringify( __app.holoTable.stats ) ) }` );
	await shot( page, 'ht_galaxy' );
	// pick a bright system that is not this one
	await page.evaluate( () => { const ht = __app.holoTable, g = ht.g, A = __app.galaxy.accounts; let best = null, fw = - 1; for ( const l of g.logins ) { const a = A.get( l ); if ( l !== __app.world.login && a.fw > fw ) { fw = a.fw; best = l; } } ht.gSel = best; } );
	await page.waitForTimeout( 400 );
	await shot( page, 'ht_galaxy_selected' );
	await page.evaluate( () => { __app.holoTable.press( 'zoomIn', __app ); __app.holoTable.press( 'zoomIn', __app ); } );
	await page.waitForTimeout( 1200 );
	await shot( page, 'ht_galaxy_zoomed' );

	// the anomalies: a stand-in for app.anomalies ( another worker exposes the real one )
	await page.evaluate( () => {

		const a = __app;
		a.anomalies = { list: () => [ ...a.world.bodies.filter( ( b ) => b.kind === 'wormhole' ).slice( 0, 3 ).map( ( b ) => ( { kind: 'wormhole', login: b.login, name: b.login, size: 1, distanceM: b.position.length() } ) ), { kind: 'hole', login: 'torvalds', name: 'torvalds', size: 2 } ], jump() {}, target() {} };
		a.holoTable.press( 'fit', a );

	} );
	await page.waitForTimeout( 100 );
	await page.evaluate( () => { __app.holoTable.press( 'anom', __app ); } );
	await standAt( page, 1 );
	await page.waitForTimeout( 1200 );
	await shot( page, 'ht_galaxy_anomalies' );
	await page.evaluate( () => { __app.holoTable.press( 'layer', __app ); } );
	await page.waitForTimeout( 800 );
	await shot( page, 'ht_system_anomalies' );
	await page.evaluate( () => { __app.holoTable.press( 'anom', __app ); } );

	// from the aft end, looking forward over the table toward the bow
	await standAt( page, 0, [ 0, - 0.1, - 0.3 ], 0.45 );
	await page.waitForTimeout( 900 );
	await shot( page, 'ht_from_aft' );

	console.log( `ms ${ await page.evaluate( () => __app.holoTable.ms.toFixed( 3 ) ) }` );

	// the opening: the table charts
	const p2 = await ctx.newPage();
	p2.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	await p2.goto( `http://127.0.0.1:${ PORT }/?mode=cockpit${ EXTRA }` );
	await p2.waitForFunction( () => window.__app && window.__app.holoTable && window.__app._prologue && window.__app.engine.frame > 30, null, { timeout: 90000 } );
	await p2.waitForTimeout( 1000 );
	await standAt( p2, 1 );
	await p2.waitForTimeout( 900 );
	await shot( p2, 'ht_opening' );

} finally {

	await browser.close();
	await server.close();

}
