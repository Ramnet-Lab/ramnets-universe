// Cabin lights review: node test/cabinlights-shots.mjs [outDir] [desktop|phone ...]
//   seated cockpit, standing at the bridge front, the aft deck, the chase view near the hole and in a star system.
//   PERF=1 also measures the GPU frame time ( __app.gpuMs medians ) in each interior view with the cabin lights on and off,
//   alternating, at a pinned internal resolution ( adaptive quality off ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5341 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const DEVICES = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };
// eye-frame metres ( the pilot's eye is the origin, forward -z ); feet on the deck at y -1.66
const VIEWS = {
	seated: { walk: false },
	bridge: { walk: true, feet: [ 0.9, - 1.66, 1.4 ], target: [ - 0.2, - 0.7, - 4.5 ] },
	aft: { walk: true, feet: [ 0.0, - 1.66, 12.0 ], target: [ 0.0, - 0.6, 26.0 ] },
	chase_hole: { chase: true, ship: [ 0, 1.2, 9 ] },
	chase_star: { chase: true, ship: [ 0, 4, 34 ], system: 'torvalds' },
};
const gpuErrors = [];
const rows = [];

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
			const file = `${ out }/cl_${ dev }_${ name }${ process.env.TAG || '' }.png`;
			await page.screenshot( { path: file } );
			console.log( 'saved', file );
			if ( process.env.PERF && ! v.chase ) {

				// The cabin's GPU cost by amplification ( as test/ship-shots.mjs ): the ship renderer ( it draws the interior ) runs
				// `reps` times a frame, the median interval between frame completions is fitted against reps, with the lights on
				// and off. The slope is one interior render in ms, far above the noise of a shared GPU; on - off is the lights' cost.
				const res = await page.evaluate( async ( opt ) => {

					const { GPU } = await import( '/src/engine/gpu/GPU.js' );
					const a = __app, L = a.cabinLights, r = a.shipRenderer, orig = r.render.bind( r );
					let reps = 1, done = [];
					r.render = ( cam, w, h ) => {

						for ( let i = 0; i < reps; i ++ ) orig( cam, w, h );
						GPU.onSubmit( null, () => GPU.queue.onSubmittedWorkDone().then( () => done.push( performance.now() ) ) );

					};

					const med = ( x ) => x.slice().sort( ( p, q ) => p - q )[ x.length >> 1 ];
					const slope = async () => {

						const pts = [];
						for ( const k of [ 2, opt.reps ] ) {

							reps = k; done = [];
							while ( done.length < 50 ) await new Promise( ( res ) => setTimeout( res, 100 ) );
							const d = []; for ( let i = 8; i < done.length; i ++ ) d.push( done[ i ] - done[ i - 1 ] );
							pts.push( [ k, med( d ) ] );

						}

						const n = pts.length, sx = pts.reduce( ( s, p ) => s + p[ 0 ], 0 ), sy = pts.reduce( ( s, p ) => s + p[ 1 ], 0 );
						const sxx = pts.reduce( ( s, p ) => s + p[ 0 ] * p[ 0 ], 0 ), sxy = pts.reduce( ( s, p ) => s + p[ 0 ] * p[ 1 ], 0 );
						return ( n * sxy - sx * sy ) / ( n * sxx - sx * sx );

					};

					const on = [], off = [];
					for ( let i = 0; i < opt.rounds; i ++ ) {

						if ( L ) L.enabled = true; on.push( await slope() );
						if ( L ) { L.enabled = false; off.push( await slope() ); }

					}

					if ( L ) L.enabled = true;
					r.render = orig;
					await new Promise( ( res ) => setTimeout( res, 300 ) );
					return { on: med( on ), off: off.length ? med( off ) : null, active: L ? L.active : 0 };

				}, { reps: Number( process.env.REPS || 14 ), rounds: Number( process.env.ROUNDS || 3 ) } ).catch( ( e ) => ( { error: e.message } ) );
				const sz = await page.evaluate( () => [ __app.post._inW, __app.post._inH ] );
				rows.push( { dev, view: name, ...res, internal: sz } );
				console.log( 'perf', dev, name, JSON.stringify( { ...res, internal: sz } ) );

			}

		}

		await ctx.close();

	}

} finally {

	if ( rows.length ) console.table( rows.map( ( r ) => ( { dev: r.dev, view: r.view, interior_on_ms: r.on?.toFixed( 2 ), interior_off_ms: r.off?.toFixed( 2 ), delta_ms: r.on && r.off ? ( r.on - r.off ).toFixed( 2 ) : '', lights: r.active, internal: r.internal?.join( 'x' ) } ) ) );
	if ( gpuErrors.length ) console.log( 'GPU errors:', [ ...new Set( gpuErrors ) ].slice( 0, 5 ) );
	await browser.close();
	await server.close();

}
