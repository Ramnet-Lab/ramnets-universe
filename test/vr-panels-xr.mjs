// node test/vr-panels-xr.mjs [outDir]  Read the cockpit panels back from both eyes of the fake headset.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const out = process.argv[ 2 ] || '/private/tmp/claude-501/s/337968362838/scratchpad/vr-panels';
const port = Number( process.env.TEST_PORT || 5252 );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	headless: true, args: [ '--enable-unsafe-webgpu' ], defaultViewport: { width: 1280, height: 800 } } );
const png = ( url ) => Buffer.from( url.split( ',' )[ 1 ], 'base64' );

// The type and button edges in the compositor image must match the actual canvas, even after grading and bloom.
async function matchCanvas( eye, bounds, canvas ) {

	const { width, height } = await sharp( eye ).metadata();
	const [ x, y, w, h ] = bounds, left = Math.round( x * width ), top = Math.round( y * height );
	const rect = { left, top, width: Math.round( ( x + w ) * width ) - left, height: Math.round( ( y + h ) * height ) - top };
	const sample = ( im ) => im.resize( 200, Math.max( 12, Math.round( 200 * rect.height / rect.width ) ), { fit: 'fill' } ).removeAlpha().greyscale().raw().toBuffer();
	const [ a, b ] = await Promise.all( [ sample( sharp( eye ).extract( rect ) ), sample( sharp( canvas ) ) ] );
	let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
	for ( let i = 0; i < a.length; i ++ ) {

		sa += a[ i ]; sb += b[ i ]; aa += a[ i ] ** 2; bb += b[ i ] ** 2; ab += a[ i ] * b[ i ];

	}
	return ( ab - sa * sb / a.length ) / Math.sqrt( ( aa - sa * sa / a.length ) * ( bb - sb * sb / a.length ) );

}

try {

	const page = await browser.newPage(), errors = [];
	page.on( 'pageerror', ( e ) => errors.push( e.message ) );
	await page.evaluateOnNewDocument( readFileSync( join( root, 'test/xr/xr-mock.js' ), 'utf8' ) );
	await page.goto( `http://127.0.0.1:${ port }/?vr=1&mode=cockpit&prologue=0&scale=1&noAudio&relay=off&gh=off`, { waitUntil: 'load' } );
	const wait = ( fn, ...args ) => page.waitForFunction( fn, { timeout: 60000, polling: 100 }, ...args );
	const frames = async ( n = 5 ) => { const f = await page.evaluate( () => __xrMock.draws.both ); await wait( ( f ) => __xrMock.draws.both >= f, f + n ); };
	const tap = async ( hand, button ) => {

		for ( const down of [ true, false ] ) {

			const buttons = Array.from( { length: 6 }, ( _, i ) => ( { pressed: down && i === button } ) );
			await page.evaluate( ( hand, buttons ) => __xrMock.setController( hand, { buttons } ), hand, buttons );
			await frames( 2 );

		}

	};
	await wait( () => window.__app?.revealed && __app.xr.supported.binding && __app.engine.frame > 20 );
	await page.evaluate( async () => {

		const a = __app, panels = a.xrPanels, overlay = a.post.screens, render = overlay.render;
		const { GPU } = await import( '/src/engine/gpu/GPU.js' );
		window.panelErrors = []; GPU.device.addEventListener( 'uncapturederror', ( e ) => panelErrors.push( e.error.message ) );
		__xrMock.options.format = a.post.outputFormat;
		a.adaptive = false; a.setHolo( true );
		a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		window.panelEyes = {};
		let frame, index;
		overlay.render = function ( view, w, h, format ) {

			render.call( this, view, w, h, format );
			if ( ! a.xr.active ) return;
			if ( frame !== a.xr.frame ) { frame = a.xr.frame; index = 0; }
			const eye = a.xr.views[ index ++ ].eye, boxes = panelEyes[ eye ] = {};
			for ( const [ kind, slot ] of Object.entries( panels.slots ) ) {

				if ( ! slot.overlay.on ) continue;
				const [ x, y, width, height ] = slot.overlay.rect;
				const v = a.cockpit.eyeView, q = slot.quad;
				const center = q.center.clone().sub( v.eye ).applyQuaternion( v.quat.clone().invert() );
				boxes[ kind ] = { bounds: [ x / w, y / h, width / w, height / h ], center: center.toArray(), upY: q.up.y };

			}

		};

	} );
	const shot = async ( name, kinds ) => {

		await frames();
		const { eyes, boxes, canvases, rig } = await page.evaluate( async ( kinds ) => {

			const boxes = structuredClone( panelEyes ), canvases = {}, rig = __app.cockpit.xrRig === __app.xr;
			for ( const k of kinds ) canvases[ k ] = __app.xrPanels.slots[ k ].screen.canvas.toDataURL();
			return { boxes, canvases, rig, eyes: await __xrMock.readEyes( 1080 ) };

		}, kinds );
		assert.ok( rig, name + ' uses the controller rig' );
		const left = png( eyes.left ), right = png( eyes.right ), { width, height } = await sharp( left ).metadata();
		await sharp( { create: { width: 2 * width + 8, height, channels: 3, background: '#000' } } ).composite( [
			{ input: left, left: 0, top: 0 }, { input: right, left: width + 8, top: 0 },
		] ).png().toFile( join( out, 'xr-' + name + '-eyes.png' ) );
		for ( const k of kinds ) for ( const [ eye, image ] of [ [ 'left', left ], [ 'right', right ] ] ) {

			const box = boxes[ eye ][ k ], label = `${ name }, ${ eye } eye ${ k }`;
			assert.ok( box, label + ' drew' );
			const [ x, y, z ] = box.center, depth = - z;
			assert.ok( box.upY > 0.999, label + ' upright in the ship' );
			assert.ok( Math.abs( x ) < 0.08 && Math.abs( y ) < 0.4 && depth > 0.9 && depth < 1.3, label + ' in front of the eye at ' + box.center.join( ', ' ) );
			const score = await matchCanvas( image, box.bounds, png( canvases[ k ] ) );
			assert.ok( score > 0.35, `${ label } canvas correlation ${ score.toFixed( 2 ) }` );
			console.log( `PASS ${ label } is level, ${ depth.toFixed( 2 ) } m ahead, and matches its canvas (${ score.toFixed( 2 ) })` );

		}

	};
	await page.click( '#vr-enter' );
	await wait( () => __app.xr.active && __app.xrPanels.cockpit === __app.cockpit );
	await frames();
	await page.evaluate( () => {

		const a = __app; window.firstMenu = a.xrPanels.slots.menu;
		a.setWalking( true ); a.setWalking( false, 'science' );
		__xrMock.setHead( [ 0.12, 1.70, - 0.16 ], [ 0, Math.sin( 0.12 ), 0, Math.cos( 0.12 ) ] );

	} );
	await wait( () => __app.atScience && __app.xr.head.position.x > 0.11 );
	await tap( 'left', 5 ); // Y opens the menu at the tracked head.
	assert.ok( await page.evaluate( () => {

		const a = __app, c = a.cockpit, xr = a.xr, p = a.xrPanels, pos = c.eye.clone(), rot = c.headQuat.clone();
		xr.rigShip( pos, rot );
		pos.add( xr.head.position.clone().applyQuaternion( rot ) ); rot.multiply( xr.head.quaternion );
		return a.atScience && c.xrRig === xr && c._seatPose().pitch < - 0.12 &&
			p.head.position.distanceTo( pos ) < 1e-6 && p.head.quaternion.angleTo( rot ) < 1e-6 &&
			p.menuOpen && p.menuAnchor.position.distanceTo( pos ) < 1e-6;

	} ), 'a pitched science seat uses the levelled XR rig and the tracked head offset' );
	await page.evaluate( () => __app.xrPanels.act( 'recenter' ) );
	await wait( () => __app.xr.head.position.length() < 1e-6 && ! __app.xrPanels.anchorMenu && __app.xrPanels.menuAnchor.position.distanceTo( __app.cockpit.eye ) < 1e-6 );
	await shot( 'science-menu', [ 'menu' ] );
	await page.evaluate( () => __app.xrPanels.act( 'controls' ) );
	await shot( 'controls', [ 'menu' ] );
	await tap( 'right', 5 ); // B closes the menu and keeps the player seated.
	await page.evaluate( () => __app.selectByName( 'quest-hud', true, { centre: false } ) );
	await wait( () => __app.atScience && __app.xrPanels.slots.card.shown && __app.xrPanels.slots.nav.shown );
	const card = () => page.evaluate( () => {

		const { center, up, w, h } = __app.xrPanels.slots.card.quad;
		return [ ...center.toArray(), ...up.toArray(), w, h ];

	} );
	const before = await card();
	await page.setViewport( { width: 720, height: 640 } ); await frames();
	assert.deepEqual( await card(), before, 'resizing the desktop window keeps the VR project card in the same place at the same size' );
	await shot( 'science-project-nav', [ 'card', 'nav' ] );
	await page.evaluate( () => {

		const a = __app; a._closeCard(); a.setWalking( true ); a.orbit.say( 'Autopilot off', 'warn', 30 );
		// Stand beside the science chair and turn the headset toward the aisle, clear of the instruments.
		const yaw = 0.24 + Math.PI / 2;
		__xrMock.setHead( [ 0.12, 1.70, - 0.16 ], [ 0, Math.sin( yaw / 2 ), 0, Math.cos( yaw / 2 ) ] );

	} );
	await wait( () => __app.cockpit.atScienceSeat && __app.xrPanels.target?.text === 'Sit down' && __app.xrPanels.slots.prompt.shown );
	// After the walker's quarter turn, let the head-following labels settle face-on for the pixel comparison.
	await wait( () => { const p = __app.xrPanels; return p.lazy.quaternion.angleTo( p.head.quaternion ) < 0.001 && p.lazy.position.distanceTo( p.head.position ) < 0.003; } );
	await shot( 'science-prompt-status', [ 'prompt', 'status' ] );
	await tap( 'right', 4 ); // A follows the prompt back into this seat.
	await wait( () => __app.atScience && ! __app.xrPanels.slots.prompt.shown );

	const noPanels = () => page.evaluate( () => __app.xr.active && ! __app.xrPanels.cockpit && ! __app.xrPanels.toggleMenu() &&
		! __app.post.screens.items.includes( firstMenu.overlay ) && ! firstMenu.mesh.visible );
	await page.evaluate( () => __app.setMode( 'chase' ) ); await frames();
	assert.ok( await noPanels(), 'chase draws both eyes with the menu and panels stowed' );
	await page.evaluate( () => __app.setMode( 'cockpit' ) );
	await page.evaluate( () => __app.shipChoice.set( 'ranger' ) ); await frames();
	assert.ok( await noPanels(), 'Ranger draws both eyes without cockpit panels' );
	await page.evaluate( () => __app.xr.exit() ); await wait( () => ! __app.xr.active );
	// The Asterline's cached screens are away while the second session prepares a different colour format.
	await page.evaluate( () => { __xrMock.options.format = __app.post.outputFormat === 'rgba8unorm' ? 'bgra8unorm' : 'rgba8unorm'; } );
	await page.click( '#vr-enter' ); await wait( () => __app.xr.active ); await frames();
	assert.ok( await noPanels(), 'VR can also start on Ranger' );
	await page.evaluate( () => __app.shipChoice.set( 'asterline' ) );
	await wait( () => __app.xrPanels.slots.menu === firstMenu );
	assert.ok( await page.evaluate( () => firstMenu.overlay.alt[ __app.xr.format ] && __app.xrPanels.toggleMenu() ) );
	await shot( 'return-menu', [ 'menu' ] );
	await page.evaluate( () => __app.xrPanels.act( 'exit' ) );
	await wait( () => ! __app.xr.active && ! __app.xrPanels.active );
	assert.deepEqual( await page.evaluate( () => panelErrors ), [] );
	assert.deepEqual( errors, [] );
	console.log( 'PASS levelled science seat, recenter, window resize, chase, Ranger, cached headset format and session exit' );

} finally { await browser.close(); await server.close(); }
