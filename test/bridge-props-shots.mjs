// Bridge dressing review: node test/bridge-props-shots.mjs [outDir] [desktop|phone ...]
//   seated, then standing at several spots round the bridge ( looking aft, port, starboard, forward, up ) and the saucer from outside.
//   ONLY=a,b picks views, TAG=_x suffixes the file names. PERF=1 also measures the GPU cost of one interior render with the dressing
//   shown and hidden, alternating ( the ship renderer runs `reps` times a frame; the slope of frame time against reps is one render ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5351 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const DEVICES = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };
// eye-frame metres ( the pilot's eye is the origin, forward -z, hull = eye + ( 0, 0.71, -3.4 ) ); feet on the deck at y -1.66
const VIEWS = {
	seated: { walk: false },
	bow_aft: { walk: true, feet: [ - 2.6, - 1.66, - 3.6 ], target: [ - 1, - 0.6, 8 ] },
	mid_aft: { walk: true, feet: [ - 1.2, - 1.66, 3.2 ], target: [ - 1.5, - 0.5, 10 ] },
	port: { walk: true, feet: [ - 1.6, - 1.66, 2.2 ], target: [ - 10, - 0.6, 7 ] },
	stbd: { walk: true, feet: [ 1.6, - 1.66, 4.4 ], target: [ 9, - 0.6, 8 ] },
	fore: { walk: true, feet: [ - 2.8, - 1.66, 7.6 ], target: [ 0, - 0.6, - 6 ] },
	up: { walk: true, feet: [ - 1.5, - 1.66, 4.0 ], target: [ - 5, 2.6, 8.5 ] },
	// the rooms aft of the bridge ( hull z = eye z - 3.4 )
	corridor: { walk: true, feet: [ 0, - 1.66, 9.9 ], target: [ 0, - 0.6, 20.4 ] },
	crew_fwd: { walk: true, feet: [ - 2.0, - 1.66, 16.6 ], target: [ - 3.5, - 0.6, 9.6 ] },
	crew_aft: { walk: true, feet: [ - 2.0, - 1.66, 10.0 ], target: [ - 3.8, - 0.6, 16.6 ] },
	sys_fwd: { walk: true, feet: [ 2.0, - 1.66, 16.2 ], target: [ 3.0, - 0.6, 9.6 ] },
	sys_aft: { walk: true, feet: [ 2.0, - 1.66, 10.0 ], target: [ 3.0, - 0.6, 16.9 ] },
	quarters: { walk: true, feet: [ - 5.6, - 1.66, 16.5 ], target: [ - 9.0, - 0.6, 10.4 ] },
	// from outboard of the bean bag in the quarters ( on walkable deck ), past it and across the rug to the TV corner: the screen, the
	// media console and the games console
	quarters_tv: { walk: true, feet: [ - 9.2, - 1.66, 13.5 ], target: [ - 4.8, - 1.15, 12.55 ] },
	quarters_aft: { walk: true, feet: [ - 7.0, - 1.66, 12.4 ], target: [ - 5.0, - 0.8, 17.0 ] }, // from the bunks' feet, aft past the wardrobe
	head: { walk: true, feet: [ - 1.9, - 1.66, 20.4 ], target: [ - 4.2, - 0.8, 17.4 ] },
	galley: { walk: true, feet: [ 1.9, - 1.66, 20.6 ], target: [ 5.0, - 0.6, 16.6 ] },
	// standing in the mess archway, looking in: the rim panels' ribs and rails over the quarters' twin
	// from the mess and quarters waypoints ( hull x +-7.5, z 10 ), aft and down at the seam where the glass meets the solid rim
	mess_seam: { walk: true, feet: [ 7.5, - 1.66, 13.4 ], target: [ 8.3, - 1.3, 17.0 ] },
	quarters_seam: { walk: true, feet: [ - 7.5, - 1.66, 13.4 ], target: [ - 8.3, - 1.3, 17.0 ] },
	arch: { walk: true, feet: [ 4.6, - 1.66, 16.6 ], target: [ 9.0, - 0.3, 17.0 ] },
	mess: { walk: true, feet: [ 5.4, - 1.66, 17.3 ], target: [ 9.0, - 0.6, 11.0 ] },
	mess_aft: { walk: true, feet: [ 8.5, - 1.66, 10.2 ], target: [ 5.0, - 0.8, 17.0 ] },
	mess_corner: { walk: true, feet: [ 5.6, - 1.66, 13.6 ], target: [ 7.2, - 0.3, 17.6 ] },
	eng_port: { walk: true, feet: [ 3.5, - 1.66, 21.6 ], target: [ - 7.0, - 0.7, 25.4 ] },
	eng_stbd: { walk: true, feet: [ - 3.5, - 1.66, 21.6 ], target: [ 7.0, - 0.7, 25.4 ] },
	eng_aft: { walk: true, feet: [ 0, - 1.66, 21.4 ], target: [ 0, - 0.7, 26.6 ] },
	chase: { chase: true, ship: [ 0, 4, 34 ], system: 'torvalds' },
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
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio${ process.env.QS || '' }` );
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
		for ( const [ name, v ] of Object.entries( VIEWS ) ) {

			if ( process.env.ONLY && ! process.env.ONLY.split( ',' ).includes( name ) ) continue;
			if ( dev === 'phone' && ! [ 'seated', 'mid_aft', 'chase' ].includes( name ) ) continue;
			await page.evaluate( async ( v ) => {

				const a = __app;
				if ( v.system ) { await a.world.galaxy.ensureFull(); const acc = a.world.galaxy.accounts.get( v.system ); if ( acc ) acc.dp = 40; a._swapSystem( v.system, true ); }
				if ( v.chase ) {

					a.setMode( 'chase' );
					a.ship.position.set( ...v.ship );
					a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
					a.flight.setPose( { world: v.ship, observer: 'static' } );
					return;

				}

				if ( a.mode !== 'cockpit' ) a.setMode( 'cockpit' );
				const c = a.cockpit;
				if ( ! v.walk ) { if ( c.walking ) { c.setWalking( false ); a.ui.setWalking?.( false ); } return; }
				if ( ! c.walking ) { c.setWalking( true ); a.ui.setWalking?.( true ); }
				c.feet.set( ...v.feet );
				const t = v.target, f = v.feet, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
				c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

			}, v );
			await page.waitForTimeout( 2500 );
			const file = `${ out }/bp_${ dev }_${ name }${ process.env.TAG || '' }.png`;
			await page.screenshot( { path: file } );
			console.log( 'saved', file );
			if ( process.env.PERF && ! v.chase ) {

				const res = await page.evaluate( async ( opt ) => {

					const { GPU } = await import( '/src/engine/gpu/GPU.js' );
					const a = __app, r = a.shipRenderer, orig = r.render.bind( r ), parts = [ 'bridge_props', 'bridge_leds', 'bridge_decals' ].map( ( k ) => a.ship.parts[ k ] );
					let reps = 1, done = [];
					r.render = ( ...args ) => { for ( let i = 0; i < reps; i ++ ) orig( ...args ); GPU.onSubmit( null, () => GPU.queue.onSubmittedWorkDone().then( () => done.push( performance.now() ) ) ); };
					const med = ( x ) => x.slice().sort( ( p, q ) => p - q )[ x.length >> 1 ];
					const slope = async () => {

						const pts = [];
						for ( const k of [ 2, opt.reps ] ) {

							reps = k; done = [];
							while ( done.length < 50 ) await new Promise( ( res ) => setTimeout( res, 100 ) );
							const d = []; for ( let i = 8; i < done.length; i ++ ) d.push( done[ i ] - done[ i - 1 ] );
							pts.push( [ k, med( d ) ] );

						}

						return ( pts[ 1 ][ 1 ] - pts[ 0 ][ 1 ] ) / ( pts[ 1 ][ 0 ] - pts[ 0 ][ 0 ] );

					};
					const on = [], off = [];
					for ( let i = 0; i < opt.rounds; i ++ ) {

						for ( const m of parts ) m.visible = true; on.push( await slope() );
						for ( const m of parts ) m.visible = false; off.push( await slope() );

					}

					for ( const m of parts ) m.visible = true;
					r.render = orig;
					return { on: med( on ), off: med( off ) };

				}, { reps: Number( process.env.REPS || 12 ), rounds: Number( process.env.ROUNDS || 3 ) } ).catch( ( e ) => ( { error: e.message } ) );
				const sz = await page.evaluate( () => [ __app.post._inW, __app.post._inH ] );
				console.log( 'perf', dev, name, JSON.stringify( { ...res, delta: res.on - res.off, internal: sz } ) );

			}

		}

		await ctx.close();

	}

} finally {

	if ( gpuErrors.length ) console.log( 'GPU errors:', [ ...new Set( gpuErrors ) ].slice( 0, 5 ) );
	await browser.close();
	await server.close();

}
