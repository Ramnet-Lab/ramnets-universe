// Review shots of the comms desk in the running app ( node test/comms-app-shots.mjs ): seated ( the feed, the pad, each wing ),
// standing behind the stool, from beside the helm, each pane zoomed. OUT=/path ( default /tmp/comms-shots/app ), TEST_PORT. SEED=0 leaves
// the events cache alone ( a headless run is often rate limited ); by default it seeds a fortnight of sample signals for this system's
// worlds and its channels, review data only, never shipped.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5448 ), out = process.env.OUT || '/tmp/comms-shots/app';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const E = ( [ x, y, z ] ) => [ x, y - 0.71, z + 3.4 ]; // hull metres to the eye frame

try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); __app.ui.setKeys( false, false ); } );
	if ( process.env.SEED !== '0' ) await page.evaluate( async () => {

		const { CommsModel } = await import( '/src/cockpit/stations/CommsScreen.js' );
		const app = __app, names = app.world.bodies.filter( ( b ) => b.repo ).map( ( b ) => b.repo.full || app.world.login + '/' + b.repo.name ), now = Date.now();
		const kinds = [ [ 'push', ( n ) => `Tune the ${ n } render pass` ], [ 'issue', ( n, i ) => `opened #${ 40 + i } ${ n } drops frames on warp` ], [ 'pr', ( n, i ) => `merged #${ 80 + i } Holo panes for ${ n }` ], [ 'star', () => 'starred' ], [ 'release', ( n, i ) => `published v1.${ i }` ], [ 'comment', ( n, i ) => `on #${ 30 + i } Galaxy sync stalls` ], [ 'fork', ( n ) => `forked to lyra/${ n }` ], [ 'create', () => 'new repository' ] ];
		const ev = ( login, list, n ) => Array.from( { length: n }, ( _, i ) => { const full = list[ i % list.length ], name = full.split( '/' ).pop(), [ kind, t ] = kinds[ i % kinds.length ]; return { kind, repo: full, name, text: t( name, i ), by: [ 'ramnet', 'mars', 'lyra' ][ i % 3 ], at: now - ( i * 6.1 + ( i % 4 ) * 2 ) * 3600e3, url: 'https://github.com/' + full, ref: kind === 'push' ? 'main' : '' }; } );
		const store = {};
		const src = new CommsModel( { app } ).sources();
		src.forEach( ( s, i ) => { store[ 'ev:' + s.login ] = { v: i ? ev( s.login, [ s.login + '/core', s.login + '/site', s.login + '/tools' ], 6 + ( i * 5 ) % 17 ) : ev( s.login, names.length ? names : [ s.login + '/main' ], 34 ), t: now - 60e3 }; } );
		localStorage.setItem( 'ru-stations-v1', JSON.stringify( store ) );

	} );
	await page.waitForTimeout( 2000 );
	const shot = async ( name, ms = 1500 ) => { await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	const head = ( y, p = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ y, p ] );
	const look = ( f, t ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( f[ 0 ], - 1.66, f[ 2 ] );
		const d = [ t[ 0 ] - f[ 0 ], t[ 1 ] - ( - 1.66 + 1.65 ), t[ 2 ] - f[ 2 ] ];
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ E( f ), E( t ) ] );

	await page.evaluate( () => { __app.setWalking( true ); __app.setWalking( false, 'crew:comms' ); } );
	await shot( 'seated', 4000 );
	const base = await page.evaluate( () => [ __app.cockpit.yaw * 180 / Math.PI, __app.cockpit.pitch * 180 / Math.PI ] );
	await head( base[ 0 ], base[ 1 ] - 22 ); await shot( 'seated_pad' );
	await head( base[ 0 ] + 50, base[ 1 ] ); await shot( 'seated_left' );
	await head( base[ 0 ] - 50, base[ 1 ] ); await shot( 'seated_right' );
	await head( base[ 0 ], base[ 1 ] );
	for ( const id of [ 'feed', 'channels', 'scope', 'pad' ] ) {

		await page.evaluate( ( id ) => __app.cockpit.zoomTo( 'crew_comms_' + id ), id ); await shot( 'zoom_' + id, 2600 );
		await page.evaluate( () => __app.cockpit.zoomTo( null ) ); await page.waitForTimeout( 1400 );

	}

	await page.evaluate( () => { __app.setWalking( true ); } );
	await look( [ 5.6, 0, 2.9 ], [ 5.6, - 0.1, 5.74 ] ); await shot( 'behind', 2500 );
	await look( [ 3.2, 0, 1.6 ], [ 6.5, - 0.1, 5.4 ] ); await shot( 'approach' );
	await look( [ 0.9, 0, - 2.4 ], [ 5.6, 0.1, 5.5 ] ); await shot( 'helm', 2500 );
	console.log( 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );

} finally {

	await browser.close();
	await server.close();

}
