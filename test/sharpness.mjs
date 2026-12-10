// Text sharpness probe: edge contrast of the cockpit screens' lettering, seated, standing and while turning on foot.
//   node test/sharpness.mjs [outDir] [scale ...]      ( TEST_PORT, DPR=2 by default, QS=&x=y adds query parameters )
// For each screen region in view it reports the edge contrast: the 99th percentile of the 1 px luminance step divided by
// the region's luminance range ( 1 = a full black-to-white step inside one device pixel, lower = softer lettering ).
// The metric is computed here from the PNG ( decoded by the page's own image decoder ), so no extra dependency.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5331 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp/sharpness';
mkdirSync( out, { recursive: true } );
const scales = args.length ? args : [ '0.6', '1' ];
const DPR = Number( process.env.DPR || 2 );
const KEYS = [ 'nav', 'flight', 'worlds', 'galaxy', 'clocks', 'mars' ];

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// projected rects ( css px ) of the screens in view, shrunk 6 % inside their frame
const regions = () => {

	const c = __app.cockpit, W = innerWidth, H = innerHeight, f = ( H / 2 ) / c.th;
	const qi = c.headQuat.clone().invert();
	const res = {};
	for ( const k of [ 'nav', 'flight', 'worlds', 'galaxy', 'clocks', 'mars', 'ghz' ] ) {

		const q = c.quads[ k ];
		if ( ! q ) continue;
		const pts = [];
		for ( const [ a, b ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p = q.center.clone().addScaledVector( q.right, a * q.w / 2 * 0.88 ).addScaledVector( q.up, b * q.h / 2 * 0.88 ).sub( c.eye ).applyQuaternion( qi );
			if ( p.z > - 1e-3 ) { pts.length = 0; break; }
			pts.push( [ W / 2 + p.x / - p.z * f, H / 2 - p.y / - p.z * f ] );

		}

		if ( pts.length < 4 ) continue;
		const xs = pts.map( ( p ) => p[ 0 ] ), ys = pts.map( ( p ) => p[ 1 ] );
		const r = [ Math.max( 0, Math.min( ...xs ) ), Math.max( 0, Math.min( ...ys ) ), Math.min( W, Math.max( ...xs ) ), Math.min( H, Math.max( ...ys ) ) ];
		if ( r[ 2 ] - r[ 0 ] > 40 && r[ 3 ] - r[ 1 ] > 20 ) res[ k ] = r;

	}

	return res;

};

// edge contrast of a region of a PNG, in the page ( OffscreenCanvas + createImageBitmap )
const measure = async ( page, png, rects, dpr ) => page.evaluate( async ( { b64, rects, dpr } ) => {

	const bin = Uint8Array.from( atob( b64 ), ( ch ) => ch.charCodeAt( 0 ) );
	const bmp = await createImageBitmap( new Blob( [ bin ], { type: 'image/png' } ) );
	const cv = new OffscreenCanvas( bmp.width, bmp.height ), cx = cv.getContext( '2d' );
	cx.drawImage( bmp, 0, 0 );
	const res = {};
	for ( const [ k, r ] of Object.entries( rects ) ) {

		const x0 = Math.round( r[ 0 ] * dpr ), y0 = Math.round( r[ 1 ] * dpr ), w = Math.round( ( r[ 2 ] - r[ 0 ] ) * dpr ), h = Math.round( ( r[ 3 ] - r[ 1 ] ) * dpr );
		const d = cx.getImageData( x0, y0, w, h ).data;
		const L = new Float32Array( w * h );
		for ( let i = 0; i < w * h; i ++ ) L[ i ] = 0.2126 * d[ i * 4 ] + 0.7152 * d[ i * 4 + 1 ] + 0.0722 * d[ i * 4 + 2 ];
		const g = [];
		for ( let y = 0; y < h - 1; y ++ ) for ( let x = 0; x < w - 1; x ++ ) { const i = y * w + x; g.push( Math.max( Math.abs( L[ i + 1 ] - L[ i ] ), Math.abs( L[ i + w ] - L[ i ] ) ) ); }
		const s = [ ...L ].sort( ( a, b ) => a - b ), gs = g.sort( ( a, b ) => a - b );
		const range = s[ Math.floor( s.length * 0.998 ) ] - s[ Math.floor( s.length * 0.002 ) ];
		// the mean of the steepest 5 % of the 1 px steps: thin strokes of lettering lose their peak step first when blurred
		let sum = 0, n = 0;
		for ( let i = Math.floor( gs.length * 0.95 ); i < gs.length; i ++ ) { sum += gs[ i ]; n ++; }
		res[ k ] = +( sum / Math.max( n, 1 ) / Math.max( range, 1 ) ).toFixed( 3 );

	}

	return res;

}, { b64: png.toString( 'base64' ), rects, dpr } );

const rows = [];
try {

	for ( const sc of scales ) {

		const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR, colorScheme: 'dark' } );
		const page = await ctx.newPage();
		page.setDefaultTimeout( 90000 );
		page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=${ sc }${ process.env.QS || '' }` );
		await page.waitForFunction( () => window.__app && __app.revealed && __app.cockpit && __app.engine.frame > 60, null, { timeout: 90000 } );
		await page.evaluate( () => { __app.ui.setKeys( false, false ); window.__resetFlight && __resetFlight(); } );
		await page.waitForTimeout( 2500 );

		// with the crisp screen overlay ( post.screens ) on, then off ( the screens as the upscaled scene draws them )
		const shot = async ( name ) => {

			for ( const crisp of [ true, false ] ) {

				await page.evaluate( ( on ) => { if ( __app.post.screens ) __app.post.screens.enabled = on; }, crisp );
				await page.waitForTimeout( 400 );
				const rects = await page.evaluate( regions );
				const png = await page.screenshot();
				const tag = `${ name }_s${ sc }_${ crisp ? 'crisp' : 'scene' }`;
				writeFileSync( `${ out }/sharp_${ tag }.png`, png );
				const m = await measure( page, png, rects, DPR );
				const info = await page.evaluate( () => ( { paintMs: +__app.cockpit.ms.toFixed( 3 ), drawn: __app.post.screens ? __app.post.screens.drawn : 0 } ) );
				rows.push( { scale: sc, view: name, crisp, ...m, ...info } );
				console.log( `${ tag }: ${ JSON.stringify( m ) } ${ out }/sharp_${ tag }.png` );

			}

		};

		await shot( 'seated' );
		if ( process.env.CARD ) {

			// the planet card on the windshield glass ( DOM mapped by a CSS matrix3d, not drawn by the GPU )
			await page.evaluate( () => { const b = __app.world.bodies.filter( ( x ) => x.kind === 'planet' ); __app.selectByName( b[ Math.min( 3, b.length - 1 ) ].repo.name ); } );
			await page.waitForTimeout( 2500 );
			const r = await page.evaluate( () => { const e = __app.holo.card.getBoundingClientRect(); return { card: [ e.left + 4, e.top + 4, e.right - 4, e.bottom - 4 ] }; } );
			const png = await page.screenshot();
			writeFileSync( `${ out }/sharp_card_s${ sc }.png`, png );
			const m = await measure( page, png, r, DPR );
			rows.push( { scale: sc, view: 'card', ...m } );
			console.log( `card: ${ JSON.stringify( m ) } ${ out }/sharp_card_s${ sc }.png` );
			await page.keyboard.press( 'Escape' );

		}
		// standing behind the helm, looking at the nav screen
		await page.evaluate( () => {

			const c = __app.cockpit;
			c.setWalking( true );
			const q = c.quads.nav;
			// 1.4 m out from the nav screen, a little to port, at standing height
			const fy = c.feet.y;
			c.feet.copy( q.center ).addScaledVector( q.normal, 1.4 ).addScaledVector( q.right, - 0.35 ); c.feet.y = fy;
			const d = q.center.clone().sub( c.feet ); d.y -= c._walk.eye;
			c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.asin( d.y / d.length() );
			window.__baseYaw = c.walkYaw;

		} );
		await page.waitForTimeout( 1500 );
		await shot( 'standing' );
		// turning the head on foot ( a slow sway, 6 degrees per second ): what TAA history and motion blur do to the lettering
		await page.evaluate( () => {

			const c = __app.cockpit, t0 = performance.now();
			const tick = () => { if ( ! window.__sway ) return; c.walkYaw = __baseYaw + 0.035 * Math.sin( ( performance.now() - t0 ) / 1000 * 3 ); requestAnimationFrame( tick ); };
			window.__sway = true;
			requestAnimationFrame( tick );

		} );
		await page.waitForTimeout( 1200 );
		await shot( 'turning' );
		await page.evaluate( () => { window.__sway = false; } );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}

console.table( rows );
writeFileSync( `${ out }/sharpness.json`, JSON.stringify( rows, null, 1 ) );
