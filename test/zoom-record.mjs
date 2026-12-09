// Mid-zoom frame recorder on the real site flow: node test/zoom-record.mjs <siteDir> <outDir> [WxH ...]
//   serves siteDir ( a copy of ramnet-lab.github.io with this build in universe/ ), clicks Engage, skips the opening, then clicks each
//   cockpit screen with the mouse and saves a frame every ~50 ms through the zoom. HEADED=1 runs a visible Chrome on the real GPU.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';

const [ siteDir, out, ...sizes ] = process.argv.slice( 2 );
mkdirSync( out, { recursive: true } );
const PORT = Number( process.env.TEST_PORT || 5345 );
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wasm': 'application/wasm' };
const server = createServer( async ( req, res ) => {

	let p = join( resolve( siteDir ), decodeURIComponent( req.url.split( '?' )[ 0 ] ) );
	try { if ( ( await stat( p ) ).isDirectory() ) p = join( p, 'index.html' ); const b = await readFile( p ); res.writeHead( 200, { 'content-type': TYPES[ extname( p ) ] || 'application/octet-stream' } ); res.end( req.method === 'HEAD' ? undefined : b ); } catch { res.writeHead( 404 ); res.end(); }

} ).listen( PORT, '127.0.0.1' );
const headed = process.env.HEADED === '1';
const browser = await chromium.launch( { channel: 'chrome', headless: ! headed, args: [ '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist' ] } );
const KEYS = ( process.env.SCREENS || 'worlds,nav,flight,galaxy,clocks,mars' ).split( ',' );
const STEPS = Number( process.env.STEPS || 28 );

try {

	for ( const size of sizes.length ? sizes : [ '1440x900', '1920x1080' ] ) {

		const [ w, h ] = size.split( 'x' ).map( Number );
		const ctx = await browser.newContext( { viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark' } );
		const page = await ctx.newPage();
		const cdp = await ctx.newCDPSession( page );
		page.on( 'pageerror', ( e ) => console.log( `[${ size } exception] ${ e.message }` ) );
		await page.goto( `http://127.0.0.1:${ PORT }/` );
		await page.click( '#engage' );
		const fh = await page.waitForSelector( 'iframe.v3f.on', { timeout: 120000 } );
		const f = await fh.contentFrame();
		await f.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit, null, { timeout: 120000 } );
		await page.waitForTimeout( 1500 );
		await page.evaluate( () => { const f = document.querySelector( 'iframe.v3f' ); f.contentWindow.postMessage( { type: 'ramnet:skip' }, location.origin ); } );
		await f.waitForFunction( () => __app.mode === 'cockpit' && ! __app.prologue?.active, null, { timeout: 60000 } ).catch( () => {} );
		await page.waitForTimeout( 3000 );
		const box = await fh.boundingBox();
		console.log( size, 'iframe', JSON.stringify( box ), await f.evaluate( () => JSON.stringify( { dpr: devicePixelRatio, iw: innerWidth, ih: innerHeight, mode: __app.mode } ) ) );
		await page.screenshot( { path: `${ out }/${ size }_overview.png`, clip: box } );
		// SELECT=repo: pick a planet first, as a station pick on the site does ( the view centres it and keeps following it )
		const pick = async () => { if ( ! process.env.SELECT ) return; await page.evaluate( ( repo ) => document.querySelector( 'iframe.v3f' ).contentWindow.postMessage( { type: 'ramnet:select', repo }, location.origin ), process.env.SELECT ); await page.waitForTimeout( 2500 ); };
		for ( const k of KEYS ) {

			await pick();
			let xy = await f.evaluate( ( k ) => __app.cockpit.screenCenter( k, innerWidth, innerHeight ), k );
			if ( ! xy ) {

				// off the view ( the overhead clocks ): turn the head toward it first, as a drag would
				await f.evaluate( ( k ) => { const c = __app.cockpit, d = c.quads[ k ].center.clone().sub( c.eye ); c.yawT = Math.atan2( - d.x, - d.z ); c.pitchT = Math.min( 0.87, Math.atan2( d.y, Math.hypot( d.x, d.z ) ) ); }, k );
				await page.waitForTimeout( 1200 );
				xy = await f.evaluate( ( k ) => __app.cockpit.screenCenter( k, innerWidth, innerHeight ), k );

			}

			if ( ! xy ) { console.log( size, k, 'not on screen' ); continue; }
			await page.mouse.move( box.x + xy[ 0 ], box.y + xy[ 1 ] );
			await page.waitForTimeout( 200 );
			// CDP screencast: every frame the compositor produces ( jpeg ), with the zoom state polled alongside
			const frames = [];
			cdp.on( 'Page.screencastFrame', onFrame );
			function onFrame( e ) { frames.push( e ); cdp.send( 'Page.screencastFrameAck', { sessionId: e.sessionId } ).catch( () => {} ); }
			await cdp.send( 'Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: w, maxHeight: h, everyNthFrame: 1 } );
			await page.waitForTimeout( 100 );
			await page.mouse.click( box.x + xy[ 0 ], box.y + xy[ 1 ] );
			const log = [];
			const t0 = Date.now();
			while ( Date.now() - t0 < 1700 ) { log.push( await f.evaluate( () => { const c = __app.cockpit; return +c.zoomK.toFixed( 2 ) + '/' + ( c.nearM * 100 ).toFixed( 1 ); } ) ); await page.waitForTimeout( 50 ); }
			await cdp.send( 'Page.stopScreencast' );
			cdp.off( 'Page.screencastFrame', onFrame );
			frames.forEach( ( e, i ) => writeFileSync( `${ out }/${ size }_${ k }_${ String( i ).padStart( 3, '0' ) }.jpg`, Buffer.from( e.data, 'base64' ) ) );
			console.log( size, k, 'frames', frames.length );
			console.log( size, k, log.join( ' ' ) );
			await page.keyboard.press( 'Escape' );
			await f.evaluate( () => { __app.cockpit.yawT = 0; __app.cockpit.pitchT = 0; } );
			await page.mouse.move( box.x + 4, box.y + 4 );
			await page.waitForTimeout( 1700 );

		}

		await ctx.close();

	}

} finally {

	await browser.close();
	server.close();

}
