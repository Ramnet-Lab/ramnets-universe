// Cabin surfaces review: node test/surface-cabin-shots.mjs [outDir]
//   standing views of the doors ( held shut, then held open ), the corridor and each room aft of the bridge, for before / after
//   comparisons of the door design and the interior surfaces. ONLY=a,b picks views, TAG=_x suffixes the file names,
//   QS='&surf=stub' adds query parameters ( the old look ). Files: <outDir>/sc_<name><TAG>.png
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5361 );
const out = process.argv[ 2 ] || '/tmp/surface-cabin';
mkdirSync( out, { recursive: true } );
// eye-frame metres ( hull = eye + ( 0, 0.71, -3.4 ) ); feet on the deck at y -1.66; open: every door held at this fraction
const VIEWS = {
	door_crew_shut: { feet: [ 0.7, - 1.66, 13.5 ], target: [ - 1.5, - 0.75, 13.5 ], open: 0 },
	door_crew_open: { feet: [ 0.7, - 1.66, 13.5 ], target: [ - 1.5, - 0.75, 13.5 ], open: 1 },
	door_crew_half: { feet: [ 0.7, - 1.66, 13.5 ], target: [ - 1.5, - 0.75, 13.5 ], open: 0.45 },
	door_eng_shut: { feet: [ 0.3, - 1.66, 17.6 ], target: [ 0, - 0.6, 21.0 ], open: 0 },
	door_eng_open: { feet: [ 0.3, - 1.66, 17.6 ], target: [ 0, - 0.6, 21.0 ], open: 1 },
	door_close: { feet: [ 0.2, - 1.66, 19.6 ], target: [ - 0.5, - 1.1, 21.0 ], open: 0 },
	door_bridge: { feet: [ 0.6, - 1.66, 12.2 ], target: [ 0, - 0.6, 9.2 ], open: 0 },
	corridor: { feet: [ 0, - 1.66, 9.9 ], target: [ 0, - 0.8, 20.4 ], open: 1 },
	crew_fwd: { feet: [ - 2.0, - 1.66, 16.6 ], target: [ - 3.5, - 0.8, 9.6 ], open: 0 },
	crew_aft: { feet: [ - 2.0, - 1.66, 10.0 ], target: [ - 3.5, - 0.8, 16.9 ], open: 0 },
	sys_aft: { feet: [ 2.0, - 1.66, 10.0 ], target: [ 3.0, - 0.8, 16.9 ], open: 0 },
	store_port: { feet: [ - 2.0, - 1.66, 18.4 ], target: [ - 4.0, - 1.0, 20.6 ], open: 0 },
	galley: { feet: [ 2.0, - 1.66, 18.0 ], target: [ 4.4, - 1.0, 20.6 ], open: 0 },
	door_sys: { feet: [ - 0.7, - 1.66, 13.5 ], target: [ 1.5, - 0.75, 13.5 ], open: 0.3 },
	eng_port: { feet: [ 0.6, - 1.66, 22.8 ], target: [ - 3.5, - 0.8, 22.6 ], open: 0 },
	eng_stbd: { feet: [ - 0.6, - 1.66, 22.8 ], target: [ 3.5, - 0.8, 22.6 ], open: 0 },
	aft_room: { feet: [ 0, - 1.66, 24.9 ], target: [ - 2.5, - 0.9, 26.8 ], open: 0 },
	// the layout branch's rooms ( quarters and mess outboard, head and galley off the corridor's aft end )
	quarters: { feet: [ - 5.6, - 1.66, 16.5 ], target: [ - 9.0, - 0.6, 10.4 ], open: 0 },
	quarters_aft: { feet: [ - 8.5, - 1.66, 10.2 ], target: [ - 5.0, - 0.8, 17.0 ], open: 0 },
	head: { feet: [ - 1.9, - 1.66, 20.4 ], target: [ - 4.2, - 0.8, 17.4 ], open: 1 },
	galley_l: { feet: [ 1.9, - 1.66, 20.6 ], target: [ 5.0, - 0.6, 17.6 ], open: 1 },
	mess: { feet: [ 5.4, - 1.66, 17.3 ], target: [ 9.0, - 0.6, 11.0 ], open: 0 },
	mess_aft: { feet: [ 8.5, - 1.66, 10.2 ], target: [ 5.0, - 0.8, 17.0 ], open: 0 },
	eng_wide: { feet: [ 3.5, - 1.66, 21.6 ], target: [ - 7.0, - 0.7, 25.4 ], open: 0 },
	eng_aft: { feet: [ 0, - 1.66, 21.4 ], target: [ 0, - 0.7, 26.6 ], open: 0 },
	floor: { feet: [ 0, - 1.66, 12.0 ], target: [ 0.3, - 1.66, 14.0 ], open: 0 },
	ceiling: { feet: [ 0, - 1.66, 12.0 ], target: [ 0.6, 1.2, 13.2 ], open: 0 },
	wall_close: { feet: [ 2.6, - 1.66, 16.4 ], target: [ 4.5, - 0.9, 16.6 ], open: 0 },
};
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const gpuErrors = [];
try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.setDefaultTimeout( 90000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( /WebGPU:|WGSL error|pipeline.*failed/i.test( m.text() ) ) gpuErrors.push( m.text() ); if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio${ process.env.QS || '' }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	await page.evaluate( () => {

		const a = __app;
		a.adaptive = false;
		a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		a.flight.update = () => {};
		a.ship.position.set( 0, 4, 40 );
		a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
		a.setHolo( false );
		a.ui.setKeys?.( false, false );
		a.ui.setHidden?.( true );
		// hold every door at a fixed fraction ( the shots set window.__doorHold )
		const d = a.ship.doors, orig = d.update.bind( d );
		d.update = ( ...args ) => { orig( ...args ); if ( window.__doorHold != null ) d.open = d.open.map( () => window.__doorHold ); };

	} );
	for ( const [ name, v ] of Object.entries( VIEWS ) ) {

		if ( process.env.ONLY && ! process.env.ONLY.split( ',' ).includes( name ) ) continue;
		await page.evaluate( ( v ) => {

			const a = __app, c = a.cockpit;
			window.__doorHold = v.open;
			if ( ! c.walking ) { c.setWalking( true ); a.ui.setWalking?.( true ); }
			c.feet.set( ...v.feet );
			const t = v.target, f = v.feet, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
			c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

		}, v );
		await page.waitForTimeout( 2200 );
		const file = `${ out }/sc_${ name }${ process.env.TAG || '' }.png`;
		await page.screenshot( { path: file } );
		console.log( 'saved', file );

	}

	console.log( 'surf', JSON.stringify( await page.evaluate( () => window.__surf?.() ) ) );
	console.log( 'gpu errors', gpuErrors.length ? gpuErrors.slice( 0, 4 ) : 'none' );

} finally {

	await browser.close();
	await server.close();

}
