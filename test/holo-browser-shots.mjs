// Review screenshots of the holo browser desk ( port of the helm ): the pilot's forward view, the pilot's head turned to port,
// the standby screen before the first picture, walking up to it, seated at it, typing, the live page, the CyberWatch tab, the link
// coming back after an end ( the last picture dimmed under the strip ), the card after several failures, and the link back. The relay is mocked by
// Playwright ( a stand-in page's JPEG as its frame ): no network.
// OUT=/path ( default /tmp/holo-browser ), TEST_PORT, QS=&scale=1, VW, VH ( viewport ), PHONE=1, ONLY=prefix ( the shots to save ),
// RELAY=ws://localhost:8790/: a real relay ( holo-relay's npm start ) in place of the mock.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5447 ), out = process.env.OUT || '/tmp/holo-browser', QS = process.env.QS || '';
const VW = Number( process.env.VW || 1440 ), VH = Number( process.env.VH || 900 ), ONLY = process.env.ONLY || '';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const page = await browser.newPage( process.env.PHONE ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: VW, height: VH } } ); // PHONE=1: a phone held sideways
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( 'console', m.text().slice( 0, 200 ) ); } );
	if ( ! process.env.RELAY ) {

		// a stand-in page, rendered once as the relay's JPEG frame
		const p2 = await browser.newPage( { viewport: { width: 1152, height: 500 } } );
		await p2.setContent( `<body style="margin:0;font:14px -apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#fff;color:#1f2328">
			<div style="height:56px;background:#f6f8fa;border-bottom:1px solid #d1d9e0;display:flex;align-items:center;padding:0 24px;gap:16px"><b>Ramnet-Lab / ramnets-universe</b><span style="border:1px solid #d1d9e0;border-radius:6px;padding:2px 8px">Public</span></div>
			<div style="display:flex;gap:24px;padding:16px 24px;border-bottom:1px solid #d1d9e0"><b style="border-bottom:2px solid #fd8c73">Code</b><span>Issues 3</span><span>Pull requests 1</span><span>Actions</span><span>Wiki</span></div>
			<div style="display:flex;gap:24px;padding:24px"><div style="flex:3;border:1px solid #d1d9e0;border-radius:6px">${ [ 'src', 'test', 'public', 'README.md', 'package.json', 'vite.config.js' ].map( ( n, i ) => `<div style="padding:8px 16px;border-top:${ i ? '1px solid #d1d9e0' : '0' };display:flex;justify-content:space-between"><span style="color:#0969da">${ n }</span><span style="color:#59636e">Holo kit for every station</span></div>` ).join( '' ) }</div>
			<div style="flex:1"><h3 style="margin:0 0 8px">About</h3><p style="color:#59636e">A universe you fly through, made from GitHub data.</p><p>★ 12 stars · 2 forks</p></div></div></body>` );
		const jpeg = await p2.screenshot( { type: 'jpeg', quality: 80 } );
		await p2.close();
		// a connection answers at once, or while globalThis.__relayHeld waits for __relayStart() ( the standby screen, the reconnect strip )
		globalThis.__relayHeld = true;
		await page.routeWebSocket( /relay\.test/, ( ws ) => {

			const frame = () => { const b = Buffer.alloc( 5 + jpeg.length ); b[ 0 ] = 1; b.writeUInt32BE( 1, 1 ); jpeg.copy( b, 5 ); ws.send( b ); };
			const start = () => {

				ws.send( JSON.stringify( { t: 'ready', sid: 'mock0001', w: 1152, h: 500, maxFps: 24, idleS: 120, maxS: 900 } ) );
				ws.send( JSON.stringify( { t: 'state', url: 'https://github.com/Ramnet-Lab/ramnets-universe', title: 'Ramnet-Lab/ramnets-universe', loading: false, canGoBack: true, canGoForward: false } ) );
				frame();

			};
			if ( globalThis.__relayHeld ) globalThis.__relayStart = () => { globalThis.__relayHeld = false; start(); }; else start();
			ws.onMessage( ( m ) => {

				// a nav: the page's address follows ( the stand-in frame stays )
				let x; try { x = JSON.parse( m ); } catch { return; }
				if ( x.t === 'nav' ) ws.send( JSON.stringify( { t: 'state', url: /^https:/.test( x.url ) ? x.url : 'https://' + x.url, title: x.url, loading: false, canGoBack: true, canGoForward: false } ) );

			} );
			globalThis.__relayEnd = () => { ws.send( JSON.stringify( { t: 'end', reason: 'idle' } ) ); ws.close( { code: 1000 } ); };

		} );

	}
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&relay=${ process.env.RELAY || 'wss://relay.test/' }${ QS }` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); } );
	await page.waitForTimeout( 2500 );
	const shot = async ( name, ms = 1200 ) => { if ( ONLY && ! name.startsWith( ONLY ) ) return; await page.waitForTimeout( ms ); if ( process.env.EXPOSURE ) console.log( name, 'exposure', await page.evaluate( async () => { const { readBuffer } = await import( '/src/engine/gpu/Readback.js' ); return new Float32Array( await readBuffer( __app.post.exposure, 4 ) )[ 0 ].toFixed( 3 ); } ) ); await page.screenshot( { path: `${ out }/${ name }.png`, timeout: 120000 } ); };
	const head = ( yawDeg, pitchDeg = 0 ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yaw = c.yawT = y * Math.PI / 180; c.pitch = c.pitchT = p * Math.PI / 180; }, [ yawDeg, pitchDeg ] );
	await shot( 'pilot_forward' );
	await head( 60 ); await shot( 'pilot_port60' );
	await head( 85, - 8 ); await shot( 'pilot_port85' );
	await head( 0 );
	const look = ( feet, target ) => page.evaluate( ( [ f, t ] ) => {

		const c = __app.cockpit; c.feet.set( ...f );
		const d = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
		c.walkYaw = Math.atan2( - d[ 0 ], - d[ 2 ] ); c.walkPitch = Math.asin( d[ 1 ] / Math.hypot( ...d ) );

	}, [ feet, target ] );
	await page.evaluate( () => { __app.setWalking( true ); } );
	await look( [ - 0.9, - 1.66, 2.6 ], [ - 3.6, - 0.6, - 0.4 ] ); await shot( 'walk_standby', 3000 ); // aboard, before the first picture
	if ( globalThis.__relayStart ) globalThis.__relayStart();
	await shot( 'walk_approach', 3000 );
	await look( [ - 1.2, - 1.66, - 1.5 ], [ - 3.6, - 0.5, - 0.2 ] ); await shot( 'walk_side' );
	await look( [ 0.5, - 1.66, 3.5 ], [ - 4, - 0.6, 3.5 ] ); await shot( 'walk_aft_port' );
	await look( [ - 2.6, - 1.66, 1.6 ], [ - 3.8, - 0.4, - 0.6 ] ); await shot( 'walk_behind' );
	await look( [ - 2.6, - 1.66, 1.6 ], [ 3, - 0.6, 5 ] ); await shot( 'walk_aft_from_desk' );
	await look( [ - 3.4, - 1.66, 1.45 ], [ - 3.6, - 0.5, - 0.2 ] );
	await page.evaluate( () => { __app.setWalking( false ); } );
	console.log( 'station', await page.evaluate( () => __app.cockpit.station ) );
	await shot( 'seated', 3500 );
	await head( 0, 12 ); await shot( 'seated_pane' );
	await head( 0, - 25 ); await shot( 'seated_keys' );
	await head( 0 );
	// type an address on the real keyboard
	await page.keyboard.press( 'Control+l' );
	await page.keyboard.type( 'ramnet-lab/ramnets-universe' );
	await shot( 'seated_typing', 400 );
	await page.keyboard.press( 'Enter' );
	await head( 0, 12 ); await shot( 'seated_live', 2500 );
	await page.evaluate( () => __app.holoBrowser.pane.selectTab( 1 ) ); await shot( 'seated_cyberwatch', 1500 );
	await page.evaluate( () => __app.holoBrowser.pane.selectTab( 0 ) );
	await page.evaluate( () => __app.cockpit.zoomTo( 'web_pane' ) ); await shot( 'zoom_live', 2500 );
	await page.evaluate( () => __app.cockpit.zoomTo( null ) );
	if ( ! process.env.RELAY ) { globalThis.__relayHeld = true; await globalThis.__relayEnd(); } // the mock relay ends the link, and holds the next
	await shot( 'seated_reconnecting', 4000 );
	// as after several failed attempts: this one drops too, and the card waits for the next ( Re-enable tries now )
	await page.evaluate( () => { const R = __app.holoBrowser.relay; R.fails = 3; R._gen ++; R._closed( 1006 ); } );
	await shot( 'seated_card', 1500 );
	if ( globalThis.__relayStart ) globalThis.__relayStart();
	await page.evaluate( () => __app.holoBrowser.relay.retryNow() );
	await shot( 'seated_back', 2000 );
	await page.evaluate( () => __app.cockpit.zoomTo( null ) );
	await page.waitForTimeout( 1500 );
	console.log( 'screens ms', await page.evaluate( () => __app.cockpit.ms.toFixed( 3 ) ), 'tris', await page.evaluate( () => __app.holoBrowser.triangles ), 'relay', await page.evaluate( () => __app.holoBrowser.relay.state ) );

} finally {

	await browser.close();
	await server.close();

}
