// Screenshots of the metal_panel harness ( test/surface-harness-metal.html ) for looking at the surface by eye.
// Usage: node test/metal-shots.mjs [outDir] [view:variant:room:mode[:t[:ss[:zone]]] ...]
//        node test/metal-shots.mjs --rooms [outDir] [view ...]   close-ups of the real rooms in the app ( ROOM_VIEWS below ),
//        standing with the walking camera; QS appends to the app URL ( e.g. '&surf=albedo' ), TAG suffixes the file names
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
if ( process.argv[ 2 ] === '--rooms' ) { await rooms( process.argv.slice( 3 ) ); process.exit( 0 ); }
const out = resolve( process.argv[ 2 ] || resolve( root, 'test/shots/metal' ) );
mkdirSync( out, { recursive: true } );
const list = process.argv.slice( 3 ).length ? process.argv.slice( 3 ) : [
	'wall:0:0:lit', 'close:0:6:lit', 'corner:0:1:lit', 'grazing:0:3:lit', 'far:0:2:lit', 'ceiling:0:0:lit', 'kick:0:6:lit',
	'wall:3:0:lit', 'close:3:1:lit', 'wall:2:6:lit', 'wall:0:6:normal', 'wall:0:6:rough',
	// the lived-in rooms ( zone 4 quarters, 5 head, 6 galley, 7 mess ): standing, near, the ceiling and the far wall
	'room:0:8:lit:1.3:2:4', 'near:0:8:lit:1.3:2:4', 'room:0:3:lit:1.3:2:5', 'near:0:3:lit:1.3:2:5', 'room:0:5:lit:1.3:2:6',
	'near:0:5:lit:1.3:2:6', 'room:0:9:lit:1.3:2:7', 'near:0:9:lit:1.3:2:7', 'kick:0:9:lit:1.3:2:7', 'ceiling:0:8:lit:1.3:2:4',
	'far:0:3:lit:1.3:1:5', 'far:0:9:lit:1.3:1:7', 'far:0:3:lit:1.3:4:5', 'room:0:8:rough:1.3:2:4', 'near:0:3:normal:1.3:2:5',
];
const PORT = Number( process.env.TEST_PORT || 5231 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.error( '[page]', m.text() ); } );
	page.on( 'pageerror', ( e ) => console.error( '[page exception]', e.message ) );
	for ( const spec of list ) {

		const [ view, variant, room, mode, t = '1.3', ss = '2', zone = '0' ] = spec.split( ':' );
		await page.goto( `http://127.0.0.1:${ PORT }/test/surface-harness-metal.html?view=${ view }&variant=${ variant }&room=${ room }&mode=${ mode }&t=${ t }&ss=${ ss }&zone=${ zone }` );
		await page.waitForFunction( () => window.__harnessReady, null, { timeout: 120000 } );
		const file = resolve( out, `${ view }-v${ variant }-r${ room }${ zone !== '0' ? '-z' + zone : '' }-${ mode }${ ss !== '2' ? '-ss' + ss : '' }.png` );
		await page.screenshot( { path: file } );
		console.log( file );

	}

} finally {

	await browser.close();
	await server.close();

}

// close-ups in the real cabin: feet [ x, z ] and a look-at point [ x, y, z ], hull metres ( floor y -0.95, eye 1.65 above the feet )
function roomViews() {

	return {
		corridor_wall: [ [ 0.9, 9.0 ], [ 1.6, - 0.45, 9.3 ] ],
		corridor_close: [ [ 1.15, 8.6 ], [ 1.6, - 0.55, 8.75 ] ],
		corridor_ceil: [ [ 0, 9.0 ], [ 0, 1.6, 10.6 ] ],
		corridor_bolt: [ [ 1.25, 8.9 ], [ 1.5, - 0.65, 9.05 ] ], // the kick plate's bolt line at 0.30 m
		corridor_door: [ [ 0.2, 13.9 ], [ - 1.6, 0.05, 15.7 ] ],
		lounge_ceil: [ [ - 3.0, 9.5 ], [ - 3.0, 2.0, 11.2 ] ],
		quarters_wall: [ [ - 5.6, 9.0 ], [ - 4.5, - 0.4, 9.0 ] ],
		quarters_close: [ [ - 4.95, 7.6 ], [ - 4.5, - 0.55, 7.75 ] ],
		quarters_cab: [ [ - 5.2, 10.5 ], [ - 5.25, - 0.6, 9.92 ] ], // the desk pedestal's veneered side face
		quarters_ceil: [ [ - 6.5, 10.0 ], [ - 6.5, 2.0, 11.8 ] ],
		head_wall: [ [ - 3.0, 15.6 ], [ - 3.0, - 0.1, 17.7 ] ],
		head_close: [ [ - 2.2, 17.1 ], [ - 2.2, - 0.3, 17.7 ] ],
		galley_wall: [ [ 2.2, 14.0 ], [ 4.7, - 0.2, 14.4 ] ],
		galley_close: [ [ 4.15, 15.0 ], [ 4.7, - 0.25, 15.1 ] ],
		mess_wall: [ [ 5.6, 9.0 ], [ 4.5, - 0.5, 9.0 ] ],
		mess_close: [ [ 4.95, 7.4 ], [ 4.5, - 0.6, 7.55 ] ],
		mess_ceil: [ [ 6.5, 10.0 ], [ 6.5, 2.0, 11.8 ] ],
		sys_wall: [ [ 2.4, 9.0 ], [ 1.4, - 0.4, 9.2 ] ],
		eng_wall: [ [ - 3.5, 21.0 ], [ - 7.6, - 0.4, 21.3 ] ],
		bridge_aft: [ [ - 1.5, 3.0 ], [ - 2.5, 0.2, 5.8 ] ],
	};

}

async function rooms( args ) {

	// the first argument is the output directory unless it names a view; every other argument must name one
	const views = roomViews();
	const out = resolve( args[ 0 ] && ! Object.hasOwn( views, args[ 0 ] ) ? args.shift() : resolve( root, 'test/shots/metal-rooms' ) );
	mkdirSync( out, { recursive: true } );
	const bad = args.filter( ( n ) => ! Object.hasOwn( views, n ) );
	if ( bad.length ) throw new Error( `unknown room view ${ bad.join( ', ' ) }; known: ${ Object.keys( views ).join( ', ' ) }` );
	const names = args.length ? args : Object.keys( views );
	const PORT = Number( process.env.TEST_PORT || 5231 );
	const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
	await server.listen();
	const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
	try {

		// PHONE=1 renders as a phone would: touch and a coarse pointer, so the surfaces bake at half size ( HALF in surface.js )
		const phone = !! process.env.PHONE;
		const page = await browser.newPage( phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } } );
		page.setDefaultTimeout( 90000 );
		page.on( 'pageerror', ( e ) => console.error( '[page exception]', e.message ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.error( '[page]', m.text() ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio${ process.env.QS || '' }` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
		await page.evaluate( () => {

			const a = __app;
			a.adaptive = false;
			a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
			a.flight.update = () => {};
			a.ship.position.set( 0, 4, 40 );
			a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
			a.setHolo( false );
			a.ui.setKeys?.( false, false );

		} );
		for ( const name of names ) {

			const v = views[ name ];
			if ( ! v ) { console.error( 'no view', name ); continue; }
			await page.evaluate( ( [ f, t ] ) => {

				const c = __app.cockpit;
				if ( ! c.walking ) { c.setWalking( true ); __app.ui.setWalking?.( true ); }
				const feet = [ f[ 0 ], - 1.66, f[ 1 ] + 3.4 ], at = [ t[ 0 ], t[ 1 ] - 0.71, t[ 2 ] + 3.4 ];
				c.feet.set( ...feet );
				const d = at.map( ( x, i ) => x - feet[ i ] - ( i === 1 ? 1.65 : 0 ) );
				c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

			}, v );
			await page.waitForTimeout( 2500 );
			const file = resolve( out, `${ name }${ process.env.TAG || '' }.png` );
			await page.screenshot( { path: file } );
			console.log( file );

		}

	} finally {

		await browser.close();
		await server.close();

	}

}
