// Hero body shots for the shading pass: a big ringed gas giant and a large wormhole placed far out ( r about 1500 ),
// lit by one far light ( a stand-in for the opening scene's sun ), plus the home view and its GPU time.
//   TEST_PORT=5261 node test/giant-shots.mjs [outDir]
// Writes home.png, giant_far.png, giant_mid.png, giant_close.png, giant_limb.png, wormhole.png, wormhole_near.png
// and prints the app gpuMs ( lowest and 25th percentile ) of the home view and of the giant close-up ( 1280 x 720, dpr 1, scale 1 ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const outDir = process.argv[ 2 ] || resolve( import.meta.dirname, '.shots/giant' );
const PORT = Number( process.env.TEST_PORT || 5261 );
mkdirSync( outDir, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false, watch: null } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// the GPU is often shared with other work, so a median wanders: report the lowest and the 25th percentile of 15 samples
async function gpu( page ) {

	await page.waitForTimeout( 3000 );
	const v = [];
	for ( let i = 0; i < 15; i ++ ) { v.push( await page.evaluate( () => __app.gpuMs ) ); await page.waitForTimeout( 500 ); }
	const s = [ ...v ].sort( ( a, b ) => a - b );
	return `min ${ s[ 0 ].toFixed( 2 ) } p25 ${ s[ 3 ].toFixed( 2 ) }`;

}

try {

	const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' || m.type() === 'warning' ) console.log( `[page ${ m.type() }] ${ m.text() }` ); } );
	page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?scale=1&dpr=1&prologue=0` );
	await page.waitForFunction( () => window.__app && window.__app.engine.frame > 90, null, { timeout: 60000 } );
	await page.evaluate( () => {

		__app.adaptive = false;
		const c = document.querySelector( 'canvas' );
		for ( let el = c; el && el !== document.body; el = el.parentElement ) for ( const sib of el.parentElement.children ) if ( sib !== el && sib.tagName !== 'SCRIPT' ) sib.style.display = 'none';
		if ( __app.hud ) __app.hud.hidden = true;
		const w = __app.world, u = w.update.bind( w ), t = __app.timeM;
		w.update = ( dt ) => u( dt, t ); // frozen time: identical frames before and after

	} );
	await page.waitForTimeout( 1500 );
	writeFileSync( join( outDir, 'home.png' ), await page.screenshot() );
	const homeMs = await gpu( page );

	// the hero bodies: the first gas planet becomes the ringed hero giant, the first wormhole the hero portal
	await page.evaluate( () => {

		const w = __app.world, V = w.bodies[ 0 ].position.constructor;
		const g = w.bodies.find( ( b ) => b.kind === 'planet' && b.params.archetype === 'gas' ) || w.bodies.find( ( b ) => b.kind === 'planet' );
		const h = w.bodies.find( ( b ) => b.kind === 'wormhole' );
		// the opening scene's values: radius 50, rings 1.507 .. 2.36 R, variant 1 ( flags 809 ), hue 0.11; portal radius 14, hue 0.08
		g.radius = 50; g.reach = 50 * 2.6; g.surface = 1; g.params.flags = 809; g.params.hue = 0.11;
		if ( h ) { h.radius = 14; h.reach = 14; h.params.hue = 0.08; h.params.flags = 1 << 13; }
		const gPos = new V( 1250, 520, 260 ), hPos = new V( 1120, 470, 520 );
		const place = w._place.bind( w );
		w._place = ( t ) => { place( t ); g.position.copy( gPos ); if ( h ) h.position.copy( hPos ); };
		// one far light ( all 16 disk lights moved to one point ), intensity scaled by d^2
		const lu = w._updateLights.bind( w );
		w._updateLights = ( t ) => {

			lu( t );
			const sun = new V( - 3000, 900, - 500 );
			for ( let i = 0; i < 16; i ++ ) {

				w._lightPos.set( [ sun.x, sun.y, sun.z, 1 ], i * 4 );
				// the disk lights' own colours, scaled so the giant sees what a planet at r = 20 sees ( as the opening scene does )
				const k = sun.distanceTo( gPos ) ** 2 / 400;
				for ( let c = 0; c < 3; c ++ ) w._lightCol[ i * 4 + c ] *= k;

			}
			w.trace.params.set( 'lightPos', w._lightPos ); w.trace.params.set( 'lightCol', w._lightCol );

		};
		window.__look = ( target, from ) => {

			const f = __app.fly;
			f.camera.position.set( ...from );
			const d = new V( ...target ).sub( f.camera.position ), len = d.length();
			f.yaw = Math.atan2( - d.x, - d.z ); f.pitch = Math.asin( d.y / len );
			f.velocity.set( 0, 0, 0 ); f.apply();
			__app._havePrevCam = false;

		};
		window.__g = gPos.toArray(); window.__h = hPos.toArray();

	} );

	const shots = [
		[ 'giant_far', ( g ) => [ g, [ g[ 0 ] - 75, g[ 1 ] + 90, g[ 2 ] + 330 ] ] ],
		[ 'giant_mid', ( g ) => [ g, [ g[ 0 ] - 50, g[ 1 ] + 50, g[ 2 ] + 165 ] ] ],
		[ 'giant_close', ( g ) => [ [ g[ 0 ] - 25, g[ 1 ] + 6, g[ 2 ] ], [ g[ 0 ] - 30, g[ 1 ] + 25, g[ 2 ] + 78 ] ] ],
		[ 'giant_limb', ( g ) => [ [ g[ 0 ] + 38, g[ 1 ] + 38, g[ 2 ] - 25 ], [ g[ 0 ] - 88, g[ 1 ] + 12, g[ 2 ] + 62 ] ] ],
		[ 'wormhole', ( g, h ) => [ h, [ h[ 0 ] - 60, h[ 1 ] + 30, h[ 2 ] + 190 ] ] ],
		[ 'wormhole_near', ( g, h ) => [ h, [ h[ 0 ] - 8, h[ 1 ] + 5, h[ 2 ] + 22 ] ] ],
	];
	let giantMs = '';
	for ( const [ name, pose ] of shots ) {

		await page.evaluate( ( [ t, f ] ) => __look( t, f ), pose( await page.evaluate( () => __g ), await page.evaluate( () => __h ) ) );
		await page.waitForTimeout( 1500 );
		writeFileSync( join( outDir, name + '.png' ), await page.screenshot() );
		if ( name === 'giant_close' ) giantMs = await gpu( page );
		console.log( join( outDir, name + '.png' ) );

	}
	console.log( 'gpuMs home', homeMs, '| giant close', giantMs );

} finally {

	await browser.close();
	await server.close();

}
