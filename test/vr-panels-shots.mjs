// node test/vr-panels-shots.mjs [outDir]    Both desktop browsers, or BROWSER=chrome / firefox.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const out = process.argv[ 2 ] || '/private/tmp/claude-501/s/337968362838/scratchpad/vr-panels';
const port = Number( process.env.TEST_PORT || 5250 );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false } } );
await server.listen();

async function check( name ) {

	const firefox = name === 'firefox', defaultViewport = { width: 1440, height: 900 };
	const browser = await puppeteer.launch( firefox ? {
		browser: 'firefox', executablePath: process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox',
		headless: false, defaultViewport, extraPrefsFirefox: { 'dom.webgpu.enabled': true, 'gfx.webgpu.ignore-blocklist': true, 'layout.css.devPixelsPerPx': '1.0' },
	} : {
		executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		headless: true, defaultViewport, args: [ '--enable-unsafe-webgpu' ],
	} );
	try {

		const page = await browser.newPage(), errors = [];
		page.on( 'pageerror', ( e ) => errors.push( String( e.message || e ) ) );
		page.on( 'console', ( m ) => { if ( /WGSL error|pipeline .* failed|device lost/i.test( m.text() ) ) errors.push( m.text() ); } );
		await page.evaluateOnNewDocument( () => {

			const fetchLocal = window.fetch.bind( window );
			window.fetch = ( input, init ) => {

				const url = new URL( input.url || input, location.href );
				if ( url.origin !== location.origin && /^https?:$/.test( url.protocol ) ) return Promise.resolve( new Response( '{}', { status: 404 } ) );
				return fetchLocal( input, init );

			};

		} );
		await page.bringToFront();
		await page.goto( `http://127.0.0.1:${ port }/?vrpanels=1&prologue=0&noAudio&relay=off`, { waitUntil: 'load', timeout: 120000 } );
		const wait = ( fn, ...args ) => page.waitForFunction( fn, { timeout: 30000, polling: 50 }, ...args );
		await page.waitForFunction( () => window.__app?.revealed && __app.engine.frame > 20, { timeout: 120000 } );
		await page.evaluate( () => {

			const a = __app;
			a.adaptive = false; a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
			a.ui.setKeys( false, false ); a.setHolo( true );
			window.panelClicks = [];
			a.xr ||= { active: false, quality: 'medium' }; // the desktop branch also runs before vr-core is merged
			for ( const id of [ 'recenter', 'exit' ] ) {

				const original = a.xr[ id ]?.bind( a.xr );
				a.xr[ id ] = () => { panelClicks.push( [ id ] ); return original?.(); };

			}
			const nav = a._navAuto.bind( a );
			a._navAuto = ( name, warp ) => { panelClicks.push( [ 'nav', name, warp ] ); return nav( name, warp ); };

		} );

		// Project a real layout button to the window, then deliver a real browser click to the game canvas.
		const point = ( kind, id ) => page.evaluate( ( kind, id ) => {

			const a = __app, slot = a.xrPanels.slots[ kind ], s = slot.screen;
			const b = s.buttons.find( ( x ) => x.id === id );
			if ( ! slot.shown || ! b ) return null;
			const q = slot.quad, u = ( b.x + b.w / 2 ) / s.width, v = ( b.y + b.h / 2 ) / s.height;
			const pos = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
			slot.mesh.localToWorld( pos ); pos.project( a.camera );
			return [ innerWidth * ( 1 + pos.x ) / 2, innerHeight * ( 1 - pos.y ) / 2 ];

		}, kind, id );
		const click = async ( kind, id ) => {

			await wait( ( kind, id ) => { const slot = __app.xrPanels.slots[ kind ]; return slot.shown && slot.screen.buttons.some( ( b ) => b.id === id ); }, kind, id );
			const xy = await point( kind, id );
			assert.ok( xy, kind + ' ' + id );
			assert.equal( await page.evaluate( ( [ x, y ] ) => document.elementFromPoint( x, y ) === __app.engine.canvas, xy ), true, 'game canvas under ' + id );
			await page.mouse.click( ...xy );

		};
		const shot = async ( kind ) => {

			await page.mouse.move( 30, 60 );
			const frame = await page.evaluate( () => __app.engine.frame );
			await wait( ( f ) => __app.engine.frame > f + 12, frame );
			// Wait for texture uploads, the boot fade and the window compositor that Firefox screenshots.
			await page.evaluate( async () => { const { GPU } = await import( '/src/engine/gpu/GPU.js' ); await GPU.queue.onSubmittedWorkDone(); } );
			await new Promise( ( r ) => setTimeout( r, 800 ) );
			await page.screenshot( { path: join( out, name + '-' + kind + '.png' ) } );

		};
		await wait( () => __app.xrPanels.slots.menu.shown );
		await shot( 'menu' );
		await click( 'menu', 'recenter' ); await wait( () => panelClicks.some( ( [ id ] ) => id === 'recenter' ) );
		await click( 'menu', 'low' ); await wait( () => __app.xrPanels.quality === 'low' );
		const oldLabels = await page.evaluate( () => __app.labels );
		await click( 'menu', 'labels' ); await wait( ( old ) => __app.labels !== old, oldLabels );
		await page.evaluate( () => {

			const c = __app.xrPanels.slots.menu.screen.ctx, fill = c.fillText.bind( c );
			window.controlWords = [];
			c.fillText = ( word, ...args ) => { controlWords.push( word ); fill( word, ...args ); };

		} );
		await click( 'menu', 'controls' ); await wait( () => __app.xrPanels.controls && __app.xrPanels.slots.menu.screen.buttons.some( ( b ) => b.id === 'back' ) );
		await shot( 'controls' );
		const words = await page.evaluate( () => controlWords );
		assert.ok( words.includes( 'Press R stick' ) && words.includes( 'Recenter' ) );
		assert.deepEqual( words.filter( ( s ) => s.endsWith( '…' ) ), [], 'controller labels fit in full' );
		await click( 'menu', 'back' ); await click( 'menu', 'resume' );
		await wait( () => ! __app.xrPanels.slots.menu.shown );
		await page.keyboard.press( 'y' ); await wait( () => __app.xrPanels.menuOpen );
		await page.keyboard.press( 'b' ); await wait( () => ! __app.xrPanels.menuOpen && ! __app.cockpit.walking );
		await page.keyboard.press( 'y' ); await click( 'menu', 'exit' );
		await wait( () => ! __app.xrPanels.menuOpen && panelClicks.some( ( [ id ] ) => id === 'exit' ) );
		await page.evaluate( () => __app.ui.openReset() ); await click( 'status', 'cancelReset' );
		await wait( () => ! __app.ui.resetOpen );

		await page.evaluate( () => {

			const a = __app;
			a.setProjects( [ { repo: 'quest-hud', name: 'Quest HUD', status: 'Active', desc: 'A heads-up display for quest planning, with route overlays and a voice log.', stack: [ 'TypeScript', 'WebXR' ], links: [ { label: 'Project data', href: location.origin + '/data/home.json?vr-panel-link' } ] } ] );
			a.selectByName( 'quest-hud', true, { centre: false } );

		} );
		await wait( () => __app.xrPanels.slots.card.shown && __app.xrPanels.slots.nav.shown );
		await shot( 'project' );
		const opened = browser.waitForTarget( ( t ) => t.url().endsWith( '/data/home.json?vr-panel-link' ), { timeout: 30000 } );
		await click( 'card', 'link:0' );
		const outside = await ( await opened ).page();
		assert.ok( outside && outside !== page );
		assert.equal( await outside.evaluate( () => window.opener === null ), true );
		await outside.close(); await page.bringToFront();
		await click( 'card', 'next' ); await wait( () => __app.xrPanels.slots.card.screen.page === 1 );
		await click( 'card', 'previous' );
		await click( 'nav', 'auto' );
		await wait( () => panelClicks.some( ( [ type, repo, warp ] ) => type === 'nav' && repo === 'quest-hud' && ! warp ) && __app.holo.navState?.on === 'auto' );
		await shot( 'nav' );
		await click( 'nav', 'warp' );
		await wait( () => panelClicks.some( ( [ type, repo, warp ] ) => type === 'nav' && repo === 'quest-hud' && warp ) && __app.holo.navState?.on === 'warp' );
		await click( 'nav', 'warp' );
		await wait( () => ! __app.holo.navState?.on );
		await click( 'card', 'close' ); await wait( () => ! __app._cardName && ! __app.xrPanels.slots.nav.shown );
		await page.evaluate( () => {

			const a = __app;
			a.orbit.say( 'Autopilot off', 'warn', 4 ); a.setWalking( true );
			a.cockpit.walkYaw = Math.PI / 2; a.cockpit.walkPitch = 0.45;

		} );
		await wait( () => __app.xrPanels.target?.text === 'Sit down' && __app.xrPanels.slots.prompt.shown );
		await shot( 'prompt' );
		if ( ! await page.evaluate( () => __app.input.locked ) ) {

			await click( 'prompt', 'interact' ); // with a free cursor, or the normal first click to acquire pointer lock
			await wait( () => ! __app.cockpit.walking || __app.input.locked );

		}
		if ( await page.evaluate( () => __app.cockpit.walking ) ) {

			// With pointer lock the mouse picks at the walking dot. Hold the rig aimed at the moving prompt for this click.
			await page.evaluate( () => {

				const a = __app, c = a.cockpit, to = a.xrPanels.slots.prompt.quad.center.clone().sub( c.eye );
				a.engine.stop();
				c.walkYaw = Math.atan2( - to.x, - to.z ); c.walkPitch = Math.asin( to.y / to.length() ); c._updateHead( 0 );

			} );
			await page.mouse.down(); await page.mouse.up();
			assert.equal( await page.evaluate( () => __app.cockpit.walking ), false );
			await page.evaluate( () => __app.engine.start( ( dt ) => __app._frame( dt ) ) );

		}
		await wait( () => ! __app.xrPanels.slots.prompt.shown );
		await page.evaluate( async () => { __app.engine.stop(); const { GPU } = await import( '/src/engine/gpu/GPU.js' ); await GPU.queue.onSubmittedWorkDone(); } );
		await page.close();
		assert.deepEqual( errors, [] );
		console.log( `PASS ${ name } prompt, card, link, nav and warp, menu settings, Controls, Resume, Y and B` );

	} finally { await browser.close(); }

}

try { for ( const name of process.env.BROWSER ? [ process.env.BROWSER ] : [ 'chrome', 'firefox' ] ) await check( name ); }
finally { await server.close(); }
