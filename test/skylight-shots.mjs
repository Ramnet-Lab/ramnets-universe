// Skylight review: node test/skylight-shots.mjs [outDir] [desktop|phone ...]
//   seated ahead, seated looking up, standing at several bridge spots ( ahead, up, aft ), so the canopy skylights can be judged
//   from where the crew actually is. Exterior views: test/ship-shots.mjs exterior_hero disc_top exterior_front_quarter.
//   ONLY=name,name limits the views; TAG suffixes the file names.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5343 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const DEVICES = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };
// eye-frame metres ( the pilot's eye is the origin, forward -z ); feet on the deck at y -1.66. seat: [ yaw, pitch ] head turn in radians
const VIEWS = {
	seated: { seat: [ 0, 0 ] },
	seated_up: { seat: [ 0, 1.0 ] },
	seated_up_left: { seat: [ 0.7, 0.85 ] },
	bow_up: { walk: true, feet: [ 0.0, - 1.66, - 2.6 ], target: [ 0.0, 2.5, - 4.0 ] },
	bridge: { walk: true, feet: [ 0.9, - 1.66, 1.4 ], target: [ - 0.2, - 0.2, - 4.5 ] },
	bridge_up: { walk: true, feet: [ - 2.0, - 1.66, 2.5 ], target: [ 0.5, 2.6, - 1.5 ] },
	side_up: { walk: true, feet: [ 4.5, - 1.66, - 1.0 ], target: [ - 1.0, 1.4, - 3.0 ] },
	aft: { walk: true, feet: [ 0.0, - 1.66, - 3.0 ], target: [ 0.0, 0.2, 8.0 ] },
};
const gpuErrors = [];

try {

	for ( const [ dev, d ] of Object.entries( DEVICES ) ) {

		if ( only.length && ! only.includes( dev ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: d.w, height: d.h }, colorScheme: 'dark', deviceScaleFactor: d.touch ? 2 : 1, hasTouch: !! d.touch, isMobile: !! d.touch } );
		const page = await ctx.newPage();
		page.setDefaultTimeout( 90000 );
		page.on( 'pageerror', ( e ) => console.log( `[${ dev } exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( /WebGPU:|WGSL error|pipeline.*failed/i.test( m.text() ) ) gpuErrors.push( m.text() ); if ( m.type() === 'error' ) console.log( `[${ dev } error] ${ m.text() }` ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		await page.evaluate( () => {

			const a = __app;
			a.adaptive = false;
			a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
			a.flight.__update ??= a.flight.update;
			a.flight.update = () => {};
			a.ship.position.set( 0, 4, 40 );
			a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
			a.setHolo( false );
			a.ui.setKeys?.( false, false );

		} );
		if ( process.env.PRE ) await page.evaluate( process.env.PRE );
		for ( const [ name, v ] of Object.entries( VIEWS ) ) {

			if ( process.env.ONLY && ! process.env.ONLY.split( ',' ).includes( name ) ) continue;
			await page.evaluate( ( v ) => {

				const a = __app, c = a.cockpit;
				if ( a.mode !== 'cockpit' ) a.setMode( 'cockpit' );
				if ( ! v.walk ) {

					if ( c.walking ) { c.setWalking( false ); a.ui.setWalking?.( false ); }
					c.yaw = c.yawT = v.seat[ 0 ]; c.pitch = c.pitchT = v.seat[ 1 ];
					return;

				}

				if ( ! c.walking ) { c.setWalking( true ); a.ui.setWalking?.( true ); }
				c.feet.set( ...v.feet );
				const t = v.target, f = v.feet, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
				c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

			}, v );
			await page.waitForTimeout( 2500 );
			const file = `${ out }/sky_${ dev }_${ name }${ process.env.TAG || '' }.png`;
			await page.screenshot( { path: file } );
			console.log( 'saved', file );

		}

		await ctx.close();

	}

} finally {

	if ( gpuErrors.length ) console.log( 'GPU errors:', [ ...new Set( gpuErrors ) ].slice( 0, 5 ) );
	await browser.close();
	await server.close();

}
