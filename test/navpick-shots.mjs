// NAV plot picking review shots: node test/navpick-shots.mjs [outDir] [desktop|phone ...]
//   from the seat with a NAV marker hovered ( the plot's ring and name, the holo popup ), then the zoomed NAV screen with a marker
//   hovered and with one selected ( a real click or tap on it ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5332 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const VIEWS = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };

// css px of a NAV marker ( the one farthest from its neighbours, skipping some ) for the current head pose
const markerXY = ( skip ) => {

	const ck = __app.cockpit, nav = ck.screens.nav, q = ck.quads.nav;
	let best = null, bd = - 1;
	for ( const b of nav.bodies ) {

		if ( skip.includes( b.name ) ) continue;
		const m = nav.markerUV( b.name );
		let d = Infinity;
		for ( const o of nav.bodies ) if ( o !== b ) { const n = nav.markerUV( o.name ); d = Math.min( d, Math.hypot( ( m.u - n.u ) * nav.width, ( m.v - n.v ) * nav.height ) ); }
		if ( d > bd ) { bd = d; best = b.name; }

	}

	const m = nav.markerUV( best );
	const p = q.center.clone().addScaledVector( q.right, ( m.u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - m.v ) * q.h ).sub( ck.eye ).applyQuaternion( ck.headQuat.clone().invert() );
	const f = innerHeight / 2 / ck.th;
	return { name: best, x: innerWidth / 2 + p.x / - p.z * f, y: innerHeight / 2 - p.y / - p.z * f };

};

try {

	for ( const [ name, s ] of Object.entries( VIEWS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: s.w, height: s.h }, colorScheme: 'dark', deviceScaleFactor: s.touch ? 2 : 1, hasTouch: !! s.touch, isMobile: !! s.touch } );
		const page = await ctx.newPage();
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60 && __app.cockpit.screens.nav.pickable, null, { timeout: 90000 } );
		await page.evaluate( () => window.__resetFlight() );
		await page.waitForTimeout( 1500 );
		let xy = await page.evaluate( () => __app.cockpit.screenCenter( 'nav', innerWidth, innerHeight ) );
		if ( ! xy ) {

			await page.evaluate( () => { const c = __app.cockpit, q = c.quads.nav; c.yawT = Math.atan2( - q.center.x, - q.center.z ); } );
			await page.waitForTimeout( 900 );
			xy = await page.evaluate( () => __app.cockpit.screenCenter( 'nav', innerWidth, innerHeight ) );

		}

		if ( ! s.touch ) {

			const m = await page.evaluate( markerXY, [] );
			await page.mouse.move( m.x, m.y );
			await page.waitForTimeout( 500 );
			await page.screenshot( { path: `${ out }/nav_${ name }_seat_hover.png` } );
			console.log( `${ name } seat hover ${ m.name }: ${ out }/nav_${ name }_seat_hover.png` );
			await page.mouse.move( xy[ 0 ], xy[ 1 ] - 3 );

		}

		// zoom onto NAV: a click or tap on its middle ( the hole: no marker there )
		if ( s.touch ) await page.touchscreen.tap( xy[ 0 ], xy[ 1 ] ); else await page.mouse.click( xy[ 0 ], xy[ 1 ] );
		await page.waitForFunction( () => __app.cockpit.zoomK >= 1, null, { timeout: 5000 } );
		await page.evaluate( () => __app.selectByName( null ) );
		await page.waitForTimeout( 600 );
		const a = await page.evaluate( markerXY, [] );
		await page.mouse.move( a.x, a.y );
		await page.waitForTimeout( 500 );
		await page.screenshot( { path: `${ out }/nav_${ name }_zoom_hover.png` } );
		if ( s.touch ) await page.touchscreen.tap( a.x, a.y ); else await page.mouse.click( a.x, a.y );
		await page.waitForTimeout( 400 );
		const b = await page.evaluate( markerXY, [ a.name ] );
		if ( ! s.touch ) await page.mouse.move( b.x, b.y );
		await page.waitForTimeout( 600 );
		await page.screenshot( { path: `${ out }/nav_${ name }_zoom_selected.png` } );
		const sel = await page.evaluate( () => __app.selected >= 0 ? __app._bodyName( __app.world.bodies[ __app.selected ] ) : null );
		console.log( `${ name } zoomed: hover ${ a.name } ${ out }/nav_${ name }_zoom_hover.png; selected ${ sel } ( want ${ a.name } ), hover ${ s.touch ? 'none' : b.name } ${ out }/nav_${ name }_zoom_selected.png` );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
