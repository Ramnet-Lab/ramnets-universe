// Cartography table review shots: node test/holotable-shots.mjs [outDir]
//   standing at the table, a hovered and a selected planet, zoomed out with a predicted path and a target, the seated view
//   ( the table must not show in it ), from the bow looking aft, and the "charting" table during the opening.
//   QS=&scale=1 for full resolution.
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
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// stand at feet ( ship space x, z ) and look at a ship-space point, or at the table's centre plus an offset
const stand = ( page, fx, fz, look ) => page.evaluate( ( { fx, fz, look } ) => {

	const a = __app, ck = a.cockpit, ht = a.holoTable;
	if ( ! ck.walking ) a.setWalking( true );
	ck.feet.set( fx, ck._walk.floor, fz );
	const C = ht.toShip( ht.mapPoint( [ 0, 0, 0 ] ) ).add( { x: look[ 0 ], y: look[ 1 ], z: look[ 2 ] } );
	const e = ck.feet.clone(); e.y += ck._walk.eye;
	const d = C.sub( e );
	ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );

}, { fx, fz, look } );

const shot = async ( page, name ) => { await page.screenshot( { path: `${ out }/${ name }.png` } ); console.log( `${ out }/${ name }.png` ); };

try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /403/.test( m.text() ) ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ EXTRA }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.holoTable && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	await page.waitForTimeout( 1500 );

	// seated, looking forward and turned as far as the seat allows: the table stays out of the window and the screens
	await shot( page, 'ht_seated' );
	await page.evaluate( () => { __app.cockpit.yawT = 100 * Math.PI / 180; } );
	await page.waitForTimeout( 900 );
	await shot( page, 'ht_seated_turned' );
	await page.evaluate( () => { __app.cockpit.yawT = 0; } );

	// pick a target from the seat, so the orbit game plots the path and the encounter the table keeps once the pilot stands
	await page.evaluate( () => { const ht = __app.holoTable; const e = ht.planets.slice().sort( ( p, q ) => q.r - p.r )[ 2 ]; __app.selectByName( e.name ); } );
	await page.waitForTimeout( 2500 );
	console.log( `seated plot: ${ await page.evaluate( () => { const v = __app.orbit.view; return [ !! v.path, v.target && v.target.name, !! v.closest ].join( ' ' ); } ) }` );

	// standing at the aft side of the table, looking down into it over the chair toward the bow
	await stand( page, 0.35, 3.75, [ 0, - 0.05, 0 ] );
	await page.waitForTimeout( 1500 );
	await shot( page, 'ht_standing' );

	// hover a planet with the centre dot, then select it
	const name = await page.evaluate( () => {

		const a = __app, ck = a.cockpit, ht = a.holoTable;
		ht.idle = - 1e9;
		const e = ht.planets.slice().sort( ( p, q ) => q.r - p.r )[ 2 ];
		const P = ht.toShip( ht.mapPoint( e.p ) ), eye = ck.feet.clone(); eye.y += ck._walk.eye;
		const d = P.sub( eye ); ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() );
		ht.pointer = [ innerWidth / 2, innerHeight / 2, innerWidth, innerHeight ];
		return e.name;

	} );
	await page.waitForTimeout( 400 );
	await shot( page, 'ht_hover' );
	console.log( `hovered ${ name }: ${ await page.evaluate( () => __app.holoTable.stats.labels.join( ' / ' ) ) }` );
	await page.evaluate( ( n ) => __app._cockpitAction( { type: 'select', name: n } ), name );
	await page.waitForTimeout( 1200 );
	await shot( page, 'ht_selected' );

	// a target with a transfer, then zoom out: the predicted path, the target's orbit and the closest approach
	await page.evaluate( ( n ) => { const a = __app; a.orbit.action( { op: 'node' } ); a.holoTable.idle = 0; }, name );
	await stand( page, 0.6, 3.6, [ 0, - 0.05, 0 ] );
	await page.evaluate( () => { const ht = __app.holoTable; ht.fit( __app.orbit.view, __app.world ); ht.kT *= 0.5; } );
	await page.waitForTimeout( 2500 );
	await shot( page, 'ht_zoomed_path' );
	console.log( `table plot ( held ): ${ await page.evaluate( () => { const h = __app.holoTable._hold; return h ? [ h.path.length / 3, !! h.closest ].join( ' ' ) : 'none'; } ) }, stats ${ await page.evaluate( () => JSON.stringify( __app.holoTable.stats ) ) }` );

	// from the bow, looking aft over the helm and the chair to the table
	await stand( page, 0.9, - 3.2, [ 0, 0, 0 ] );
	await page.waitForTimeout( 1200 );
	await shot( page, 'ht_from_bow' );

	// close side view
	await stand( page, 1.35, 2.0, [ 0, - 0.05, 0 ] );
	await page.waitForTimeout( 1200 );
	await shot( page, 'ht_side' );
	console.log( `ms ${ await page.evaluate( () => __app.holoTable.ms.toFixed( 3 ) ) }` );
	await ctx.close();

	// the opening: the table charts
	const c2 = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } );
	const p2 = await c2.newPage();
	await p2.goto( `http://127.0.0.1:${ PORT }/?mode=cockpit${ EXTRA }` );
	await p2.waitForFunction( () => window.__app && window.__app.holoTable && window.__app._prologue && window.__app.engine.frame > 30, null, { timeout: 90000 } );
	await stand( p2, 0.35, 3.75, [ 0, 0, 0 ] );
	await p2.waitForTimeout( 1500 );
	await shot( p2, 'ht_opening' );
	await c2.close();

} finally {

	await browser.close();
	await server.close();

}
