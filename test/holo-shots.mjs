// Captures of the holographic HUD in the real app: node test/holo-shots.mjs [outDir] [name ...]
//   explore / cockpit / chase at 1440x900, explore-phone / cockpit-phone at 390x844 ( touch ). Each shot hovers the planet nearest the
//   screen centre ( desktop ), then picks another one, waits for the view to centre it and captures with its card open.
//   The pages run with ?prologue=0 and info from test/fixtures-like data set through setProjects ( the embed's ramnet:info ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5312 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

const SHOTS = {
	explore: { w: 1440, h: 900, mode: 'explore' },
	cockpit: { w: 1440, h: 900, mode: 'cockpit' },
	chase: { w: 1440, h: 900, mode: 'chase' },
	classified: { w: 1440, h: 900, mode: 'explore', classified: true },
	'explore-phone': { w: 390, h: 844, mode: 'explore', touch: true },
	'cockpit-phone': { w: 390, h: 844, mode: 'cockpit', touch: true },
};

try {

	for ( const [ name, s ] of Object.entries( SHOTS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: s.w, height: s.h }, colorScheme: 'dark', deviceScaleFactor: s.touch ? 2 : 1, hasTouch: !! s.touch, isMobile: !! s.touch } );
		const page = await ctx.newPage();
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ s.mode }` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		await page.waitForTimeout( 1500 );
		const pick = await page.evaluate( ( cls ) => {

			const a = __app;
			const planets = a.world.bodies.filter( ( b ) => b.kind === 'planet' );
			const target = planets[ Math.min( 3, planets.length - 1 ) ];
			const name = target.repo.name;
			a.setProjects( [
				{ repo: name, name: cls ? name : name.replace( /-/g, ' ' ).replace( /\b\w/g, ( c ) => c.toUpperCase() ), desc: cls ? '' : 'A heads-up display for quest planning: live objectives, route overlays and a voice log, built for a headset.', stack: cls ? [] : [ 'TypeScript', 'WebXR', 'Three.js' ],
					status: cls ? 'Active, clearance required' : 'Pushed 3 days ago', branches: [], classified: cls, color: cls ? '#ff3b47' : '#4fd2ff',
					links: cls ? [ { label: 'Contact Ramnet Lab →', href: 'https://github.com/Ramnet-Lab' } ] : [ { label: 'Code on GitHub →', href: 'https://github.com/Ramnet-Lab/' + name }, { label: 'Read more', href: '#projects' } ] },
			] );
			return name;

		}, !! s.classified );
		// hover the ring nearest the centre ( mouse only )
		if ( ! s.touch ) {

			const g = await page.evaluate( () => { const a = __app, W = innerWidth, H = innerHeight; const r = [ ...a._rings ].filter( ( p ) => p.x > 200 && p.x < W - 300 && p.y > 100 && p.y < H - 150 ).sort( ( p, q ) => q.r - p.r )[ 0 ]; return r ? [ r.x, r.y ] : null; } );
			if ( g ) { await page.mouse.move( g[ 0 ], g[ 1 ] ); await page.waitForTimeout( 400 ); await page.screenshot( { path: `${ out }/holo_${ name }_hover.png` } ); }

		}

		await page.evaluate( ( n ) => __app.selectByName( n ), pick );
		await page.waitForTimeout( 3500 );
		if ( ! s.touch ) await page.mouse.move( 5, 5 );
		await page.waitForTimeout( 300 );
		await page.screenshot( { path: `${ out }/holo_${ name }.png` } );
		const ms = await page.evaluate( () => __app.holo.ms );
		console.log( `${ name }: ${ out }/holo_${ name }.png, holo frame ${ ms.toFixed( 3 ) } ms` );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}
