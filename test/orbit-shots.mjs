// Orbit game review shots: node test/orbit-shots.mjs [outDir] [desktop|phone ...]
//   the zoomed NAV screen with the own orbit, a target and its closest approach, a maneuver node with the planned path; the
//   autopilot mid-transfer ( with the FLIGHT screen's line ); and the success message once matched with the target.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5333 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const VIEWS = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };

const shot = async ( page, path ) => { await page.screenshot( { path } ); console.log( path ); };

try {

	for ( const [ name, s ] of Object.entries( VIEWS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: s.w, height: s.h }, colorScheme: 'dark', deviceScaleFactor: s.touch ? 2 : 1, hasTouch: !! s.touch, isMobile: !! s.touch } );
		const page = await ctx.newPage();
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60 && __app.cockpit.screens.nav.pickable && __orbit.prediction, null, { timeout: 90000 } );
		await page.evaluate( () => __app.cockpit.zoomTo( 'nav' ) );
		await page.waitForFunction( () => __app.cockpit.zoomK >= 1, null, { timeout: 5000 } );

		// a target: the planet whose orbit is farthest out of the home orbit's way, on the far side
		await page.evaluate( () => {

			const bs = __app.world.bodies;
			let best = - 1, bd = - 1;
			bs.forEach( ( b, i ) => { if ( b.kind === 'planet' && b.repo ) { const r = Math.hypot( b.position.x, b.position.z ); const d = Math.abs( r - 40 ) + 0.01 * i; if ( r < 36 && d > bd ) { bd = d; best = i; } } } );
			__app.selectByName( __app._bodyName( bs[ best >= 0 ? best : bs.findIndex( ( b ) => b.kind === 'planet' ) ] ) );
			__app.orbit.action( { op: 'node' } );
			__app.orbit.action( { op: 'adj', axis: 0, sign: - 1 } );
			__app.orbit.action( { op: 'adj', axis: 0, sign: - 1 } );

		} );
		await page.waitForFunction( () => __orbit.view.plan && __orbit.view.closest, null, { timeout: 10000 } );
		await page.waitForTimeout( 800 );
		await shot( page, `${ out }/orbit_${ name }_node.png` );
		if ( s.touch ) {

			await page.evaluate( () => { const c = __app.cockpit; c.zoomPan = c.zoomPanMax; c.zoomPos.copy( c.quads.nav.center ).addScaledVector( c.quads.nav.normal, c.zoomD ).addScaledVector( c.quads.nav.right, c.zoomPan ); } );
			await page.waitForTimeout( 600 );
			await shot( page, `${ out }/orbit_${ name }_node_right.png` );
			await page.evaluate( () => { const c = __app.cockpit; c.zoomPan = - c.zoomPanMax; c.zoomPos.copy( c.quads.nav.center ).addScaledVector( c.quads.nav.normal, c.zoomD ).addScaledVector( c.quads.nav.right, c.zoomPan ); } );
			await page.waitForTimeout( 600 );
			await shot( page, `${ out }/orbit_${ name }_node_left.png` );

		}

		// the autopilot: departure, then coasting on the transfer
		await page.evaluate( () => __app.orbit.action( { op: 'transfer' } ) );
		for ( let i = 0; i < 36; i ++ ) {

			const st = await page.evaluate( () => [ __orbit.autopilot.phase, __orbit.autopilot.text, __orbit.message && __orbit.message.text, __app.flight.state, __orbit.active ] );
			if ( st[ 0 ] === 'coast' ) break;
			if ( i % 3 === 0 ) console.log( name, 'waiting', st.join( ' | ' ) );
			await page.waitForTimeout( 5000 );

		}

		await page.waitForTimeout( 2500 );
		await shot( page, `${ out }/orbit_${ name }_autopilot.png` );
		const st = await page.evaluate( () => [ __orbit.autopilot.text, __app.cockpit.screens.flight.f.orbitLine, __app.cockpit.screens.flight.f.status ] );
		console.log( name, st.join( ' | ' ) );

		// the end: wait for the autopilot ( bounded ), else put the craft on the aim point matched, as the approach ends
		const done = await page.waitForFunction( () => __orbit.message && __orbit.message.kind === 'success', null, { timeout: 240000 } ).then( () => true, () => false );
		if ( ! done ) {

			await page.evaluate( async () => {

				const B = await import( '/src/flight/orbit/bodies.js' ), P = await import( '/src/flight/orbit/predict.js' ), F = await import( '/src/flight/ShipFlight.js' ), S = await import( '/src/flight/orbit/sim.js' );
				const o = __orbit, t = o.target, f = __app.flight, spin = __orbit._lastSpin ?? 0.94;
				o.autopilot.cancel( 'shot' );
				const p = B.aimPositionAt( t, __app.timeM, spin ), V = B.aimVelocityAt( t, __app.timeM, spin );
				f.setPose( { world: p, beta: Math.hypot( ...V ), dir: V.map( ( x ) => x / Math.hypot( ...V ) ) } );
				for ( let i = 0; i < 40; i ++ ) { const ob = S.observe( f.s ); const rv = S.sub( V, ob.vel ); const sp = S.relativeSpeed( ob, V ); if ( sp < 1e-6 ) break; F.kickState( f.s, sp * 0.9, S.norm( rv ), 100 ); }

			} );
			await page.waitForFunction( () => __orbit.message && __orbit.message.kind === 'success', null, { timeout: 20000 } );

		}

		await page.waitForTimeout( 800 );
		await shot( page, `${ out }/orbit_${ name }_success.png` );
		console.log( name, 'success', done ? 'flown' : 'placed', await page.evaluate( () => __orbit.message.text ) );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
