// Interior surface review: node test/surface-core-shots.mjs [outDir]
//   every room standing, the seated view, and close-ups ( wall, floor, seat, console ) at 1440 x 900, adaptive quality off.
//   QS='&surf=stub' renders the old look ( before ), QS='&surf=normal' a debug view; TAG suffixes the files; ONLY=a,b picks views.
//   PERF=1 also measures one interior render's GPU time ( the ship renderer, by amplification ) in each view.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5361 );
const out = process.argv[ 2 ] || '/tmp/surf';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
// eye-frame metres ( pilot's eye at the origin, forward -z, hull = eye + ( 0, 0.71, -3.4 ) ); feet on the deck at y -1.66
const VIEWS = {
	seated: { walk: false },
	bridge: { feet: [ 0.9, - 1.66, 1.4 ], target: [ - 0.2, - 0.7, - 4.5 ] },
	corridor: { feet: [ 0.0, - 1.66, 10.0 ], target: [ 0.0, - 0.5, 20.0 ] },
	lounge: { feet: [ - 3.0, - 1.66, 9.6 ], target: [ - 3.9, - 1.1, 14.5 ] },
	systems: { feet: [ 3.0, - 1.66, 9.6 ], target: [ 3.9, - 0.7, 14.0 ] },
	engineering: { feet: [ 0.0, - 1.66, 20.4 ], target: [ 0.0, - 0.9, 24.5 ] },
	aft: { feet: [ 0.0, - 1.66, 22.6 ], target: [ 0.0, - 0.9, 27.0 ] },
	close_wall: { feet: [ 0.95, - 1.66, 14.0 ], target: [ 1.6, - 0.35, 14.9 ] },
	close_floor: { feet: [ 0.0, - 1.66, 12.0 ], target: [ 0.05, - 1.66, 12.7 ] },
	close_seat: { feet: [ - 2.5, - 1.66, 13.2 ], target: [ - 3.8, - 1.25, 13.6 ] },
	close_console: { feet: [ 0.55, - 1.66, - 0.4 ], target: [ 0.0, - 0.95, - 1.3 ] },
	close_ceiling: { feet: [ 0.0, - 1.66, 15.0 ], target: [ 0.4, 1.0, 15.6 ] },
};
const gpuErrors = [];
try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( /WebGPU:|WGSL error|pipeline.*failed/i.test( m.text() ) ) gpuErrors.push( m.text() ); if ( m.type() === 'error' ) console.log( `[error] ${ m.text().slice( 0, 600 ) }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio${ process.env.QS || '' }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => {

		const a = __app;
		a.adaptive = false;
		a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		a.flight.update = () => {};
		a.ship.position.set( 0, 4, 40 );
		a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) );
		a.setHolo?.( false );
		a.ui.setKeys?.( false, false );

	} );
	for ( const [ name, v ] of Object.entries( VIEWS ) ) {

		if ( process.env.ONLY && ! process.env.ONLY.split( ',' ).includes( name ) ) continue;
		await page.evaluate( ( v ) => {

			const c = __app.cockpit;
			if ( v.walk === false ) { if ( c.walking ) { c.setWalking( false ); __app.ui.setWalking?.( false ); } return; }
			if ( ! c.walking ) { c.setWalking( true ); __app.ui.setWalking?.( true ); }
			c.feet.set( ...v.feet );
			const t = v.target, f = v.feet, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
			c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

		}, v );
		await page.waitForTimeout( 2500 );
		const file = `${ out }/sf_${ name }${ process.env.TAG || '' }.png`;
		await page.screenshot( { path: file } );
		let perf = '';
		if ( process.env.PERF ) {

			// one interior render in ms by amplification ( as test/cabinlights-shots.mjs ): the ship renderer runs `reps` times a frame,
			// the median interval between completed frames is fitted against reps; the slope is far above a shared GPU's noise
			const ms = await page.evaluate( async ( opt ) => {

				const { GPU } = await import( '/src/engine/gpu/GPU.js' );
				const r = __app.shipRenderer, orig = r.render.bind( r );
				let reps = 1, done = [];
				r.render = ( cam, w, h ) => { for ( let i = 0; i < reps; i ++ ) orig( cam, w, h ); GPU.onSubmit( null, () => GPU.queue.onSubmittedWorkDone().then( () => done.push( performance.now() ) ) ); };
				const med = ( x ) => x.slice().sort( ( p, q ) => p - q )[ x.length >> 1 ];
				const slopes = [];
				for ( let round = 0; round < opt.rounds; round ++ ) {

					const pts = [];
					for ( const k of [ 2, opt.reps ] ) {

						reps = k; done = [];
						while ( done.length < 40 ) await new Promise( ( res ) => setTimeout( res, 100 ) );
						const d = []; for ( let i = 8; i < done.length; i ++ ) d.push( done[ i ] - done[ i - 1 ] );
						pts.push( [ k, med( d ) ] );

					}
					slopes.push( ( pts[ 1 ][ 1 ] - pts[ 0 ][ 1 ] ) / ( pts[ 1 ][ 0 ] - pts[ 0 ][ 0 ] ) );

				}

				r.render = orig;
				return med( slopes );

			}, { reps: Number( process.env.REPS || 12 ), rounds: Number( process.env.ROUNDS || 3 ) } );
			perf = ` interior render ${ ms?.toFixed?.( 3 ) } ms`;

		}

		console.log( 'saved', file, perf );

	}

	console.log( 'surface report', JSON.stringify( await page.evaluate( () => window.__surf?.() ) ) );

} finally {

	await browser.close();
	await server.close();

}

if ( gpuErrors.length ) { console.log( 'GPU errors:\n' + [ ...new Set( gpuErrors ) ].slice( 0, 8 ).join( '\n' ) ); process.exit( 1 ); }
