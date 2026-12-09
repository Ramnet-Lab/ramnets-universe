// Precision far from the hole: a still camera at several radii in explore / chase / cockpit, the clock paused, six
// screenshots 120 ms apart. Prints the frame-to-frame flicker (mean and p99 luma difference, 0..255) and the sharpness
// (mean |Laplacian| of luma) of the last frame, and saves it as <OUT>/<label>_<mode>_r<R>.png. MOVING=1: the craft
// flies at full throttle instead ( flicker then includes the motion; compare sharpness ).
//   TEST_PORT=5241 node test/precision-probe.mjs        MODES=explore,chase,cockpit RADII=50,200 LABEL=x OUT=/tmp/dir ROOT=<repo>
// A camera far out used to lose its view rays and the cockpit's vertices to f32 rounding (Frame.setRenderOrigin).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
const WT = process.env.ROOT || resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const OUT = process.env.OUT || '/tmp/ramnets_precision';
mkdirSync( OUT, { recursive: true } );
const PORT = Number( process.env.TEST_PORT || 5241 );
const server = await createServer( { root: WT, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist' ] } );
const W = 1280, H = 720;
const modes = ( process.env.MODES || 'explore,chase,cockpit' ).split( ',' );
const radii = ( process.env.RADII || '50,200,500,1500,3000' ).split( ',' ).map( Number );
const variants = [ process.env.LABEL || 'run' ];
try {
	for ( const variant of variants ) {
		const page = await browser.newPage( { viewport: { width: W, height: H } } );
		page.on( 'pageerror', ( e ) => console.log( '[page exception]', e.message ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( '[page error]', m.text() ); } );
		if ( process.env.MOVING ) await page.addInitScript( () => { window.__moving = true; } );
		await page.goto( `http://127.0.0.1:${ PORT }/?scale=1&dpr=1` );
		await page.waitForFunction( () => window.__app && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		for ( const mode of modes ) for ( const R of radii ) {
			await page.evaluate( ( [ mode, R ] ) => {
				const a = __app, V = a.ship.position.constructor;
				const u = [ 0.6, 0.3, 0.74 ], l = Math.hypot( ...u ), pos = u.map( ( x ) => x / l * R );
				a.clockPaused = true;
				a.setMode( mode );
				const F = a.flight;
				F.update = F.__update ??= F.update;
				if ( mode === 'explore' ) {
					a.fly.velocity.set( 0, 0, 0 );
					a.fly.setPose( new V( ...pos ), Math.atan2( pos[ 0 ], pos[ 2 ] ), - Math.asin( pos[ 1 ] / R ) );
				} else {
					// aim slightly off the hole so disk + stars both in view
					const dir = pos.map( ( x ) => - x / R );
					F.setPose( { world: pos, beta: 0, dir } );
					if ( ! window.__moving ) F.update = () => {};
					a.ship.position.set( ...F.positionOut );
					a.ship.lookAt( new V( 0, 0, 0 ) );
					a.shipControl.forced = { throttle: window.__moving ? 1 : 0, rcs: null };
				}
			}, [ mode, R ] );
			await page.waitForTimeout( 2500 );
			const shots = [];
			for ( let k = 0; k < 6; k ++ ) { shots.push( ( await page.screenshot() ).toString( 'base64' ) ); await page.waitForTimeout( 120 ); }
			const fn = `${ OUT }/${ variant }_${ mode }_r${ R }.png`;
			writeFileSync( fn, Buffer.from( shots[ 5 ], 'base64' ) );
			const m = await page.evaluate( async ( shots ) => {
				const imgs = [];
				for ( const b of shots ) {
					const bm = await createImageBitmap( await ( await fetch( 'data:image/png;base64,' + b ) ).blob() );
					const c = new OffscreenCanvas( bm.width, bm.height ), g = c.getContext( '2d' ); g.drawImage( bm, 0, 0 );
					imgs.push( g.getImageData( 0, 0, bm.width, bm.height ).data );
				}
				const w = 1280, h = 720;
				// flicker: mean |frame k - frame k-1| over pixels (luma 0..255), whole and central 400x400; p99 too
				let sum = 0, n = 0, csum = 0, cn = 0; const hist = new Uint32Array( 256 );
				for ( let k = 1; k < imgs.length; k ++ ) {
					const A = imgs[ k ], B = imgs[ k - 1 ];
					for ( let y = 0; y < h; y += 1 ) for ( let x = 0; x < w; x += 1 ) {
						const i = ( y * w + x ) * 4;
						const d = Math.abs( 0.2126 * ( A[ i ] - B[ i ] ) + 0.7152 * ( A[ i + 1 ] - B[ i + 1 ] ) + 0.0722 * ( A[ i + 2 ] - B[ i + 2 ] ) );
						sum += d; n ++; hist[ Math.min( 255, Math.round( d ) ) ] ++;
						if ( Math.abs( x - w / 2 ) < 200 && Math.abs( y - h / 2 ) < 200 ) { csum += d; cn ++; }
					}
				}
				let acc = 0, p99 = 0; for ( let v = 0; v < 256; v ++ ) { acc += hist[ v ]; if ( acc >= 0.99 * n ) { p99 = v; break; } }
				// sharpness of the last frame: mean |laplacian| of luma
				const L = imgs[ imgs.length - 1 ]; let sh = 0;
				const lu = ( x, y ) => { const i = ( y * w + x ) * 4; return 0.2126 * L[ i ] + 0.7152 * L[ i + 1 ] + 0.0722 * L[ i + 2 ]; };
				for ( let y = 1; y < h - 1; y ++ ) for ( let x = 1; x < w - 1; x ++ ) sh += Math.abs( 4 * lu( x, y ) - lu( x - 1, y ) - lu( x + 1, y ) - lu( x, y - 1 ) - lu( x, y + 1 ) );
				return { flicker: +( sum / n ).toFixed( 3 ), flickerCentre: +( csum / cn ).toFixed( 3 ), p99, sharp: +( sh / ( ( w - 2 ) * ( h - 2 ) ) ).toFixed( 3 ) };
			}, shots );
			const cam = await page.evaluate( () => ( { r: +__app.camera.position.length().toFixed( 2 ), near: __app.camera.near, rung: __app._rung, scale: __app.renderScale } ) );
			console.log( variant.padEnd( 7 ), mode.padEnd( 8 ), `r=${ String( R ).padEnd( 5 ) }`, JSON.stringify( { ...m, ...cam } ) );
		}
		await page.close();
	}
} finally { await browser.close(); await server.close(); }
