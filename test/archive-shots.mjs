// Review screenshots of the ARCHIVE station in the app: seated ( straight on, each wing, the pad ), each pane zoomed, standing behind
// the stool, from across the bridge and from the helm. OUT=/path ( default /tmp/archive-shots ), TEST_PORT, QS=&scale=1, ONLY=a,b.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5463 ), out = process.env.OUT || '/tmp/archive-shots', QS = process.env.QS || '';
const ONLY = process.env.ONLY ? process.env.ONLY.split( ',' ) : null;
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const E = ( [ x, y, z ] ) => [ x, y - 0.71, z + 3.4 ]; // hull metres to the eye frame

try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); __app.ui.setKeys( false, false ); } );
	await page.waitForTimeout( 2000 );
	const shot = async ( name, ms = 1200 ) => { if ( ONLY && ! ONLY.some( ( o ) => name.startsWith( o ) ) ) return; await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };
	const head = ( y, p = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ y, p ] );
	const look = ( f, t ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( f[ 0 ], - 1.66, f[ 2 ] );
		const d = [ t[ 0 ] - f[ 0 ], t[ 1 ] - ( - 1.66 + 1.65 ), t[ 2 ] - f[ 2 ] ];
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ E( f ), E( t ) ] );
	// the archive's base and facing ( hull )
	const pose = await page.evaluate( async () => { const L = await import( '/src/cockpit/layout.js' ); const st = L.STATIONS.list.find( ( s ) => s.key === 'archive' ); const p = L.stationPose( st ); return { base: [ p.base.x, p.base.y, p.base.z ], fw: [ p.forward.x, p.forward.y, p.forward.z ] }; } );
	const at = ( k, h = 0 ) => [ pose.base[ 0 ] + pose.fw[ 0 ] * k, h, pose.base[ 2 ] + pose.fw[ 2 ] * k ];

	await shot( 'helm_stbd', 400 );
	await head( - 125, - 6 ); await shot( 'helm_stbd' );
	await head( 0 );
	await page.evaluate( () => __app.setWalking( true ) );
	await look( at( - 1.6 ), at( 1.2, 0.2 ) ); await shot( 'stand_behind', 5000 );
	await look( [ - 2, 0, 1.5 ], at( 0.6, 0.1 ) ); await shot( 'across_bridge', 2000 );
	await page.evaluate( () => __app.setWalking( false, 'crew:archive' ) );
	await shot( 'seated', 2500 );
	await head( 40, 0 ); await shot( 'seated_stacks', 900 );
	await head( - 40, 0 ); await shot( 'seated_lineage', 900 );
	await head( 0, - 30 ); await shot( 'seated_pad', 900 );
	await head( 0 );
	// type into the search, flip the lineage view, then look again
	await page.keyboard.type( 'uni' ); await page.keyboard.press( 'Tab' );
	await shot( 'seated_typing', 900 );
	await page.keyboard.press( 'Escape' );
	for ( const id of [ 'dossier', 'stacks', 'lineage', 'pad' ] ) {

		await page.evaluate( ( k ) => __app.cockpit.zoomTo( 'crew_archive_' + k ), id ); await shot( 'zoom_' + id, 2600 );
		await page.evaluate( () => __app.cockpit.zoomTo( null ) ); await page.waitForTimeout( 1200 );

	}

	console.log( 'station', await page.evaluate( () => __app.cockpit.station ), 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ) );

} finally { await browser.close(); await server.close(); }
