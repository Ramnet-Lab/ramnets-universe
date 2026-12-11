// TARS' model in the real app ( src/cockpit/TarsRig.js, Cockpit._buildMarsSlabs ): once tars.glb loads, the stand-in bars leave
// the ship for good, every primitive of the model is registered under its own key, and a trip to the chase view and back shows
// exactly the model again ( Ship.setView shows and hides by ship.parts ).
//   TEST_PORT=5212 node test/mars-tars.mjs
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5353 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const errors = [];

try {

	const page = await browser.newPage( { viewport: { width: 960, height: 600 } } );
	page.on( 'pageerror', ( e ) => errors.push( e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 30, null, { timeout: 120000 } );
	assert( await page.evaluate( () => __app.cockpit.tarsReady ), 'tars.glb loads' );

	const state = () => page.evaluate( () => {

		const c = __app.cockpit, ship = c.ship, keys = Object.keys( ship.parts );
		const tars = keys.filter( ( k ) => k.startsWith( 'tars_' ) );
		return {
			view: ship.view,
			parts: c.tarsParts.length,
			keys: tars.length,
			registered: c.tarsParts.every( ( p ) => tars.some( ( k ) => ship.parts[ k ] === p.mesh ) ),
			slabKeys: keys.filter( ( k ) => k.startsWith( 'cockpit_mars_' ) ).length,
			slabsInShip: c.slabs.filter( ( s ) => ship.group.children.includes( s ) ).length,
			shown: c.tarsParts.filter( ( p ) => p.mesh.visible ).length,
		};

	} );

	const s0 = await state();
	assert( s0.parts >= 8 && s0.keys === s0.parts && s0.registered, `every primitive under its own key ( ${ s0.keys } keys for ${ s0.parts } primitives )` );
	assert( s0.slabKeys === 0 && s0.slabsInShip === 0, 'the stand-in bars are gone from ship.parts and the ship group' );
	console.log( `PASS: ${ s0.parts } model primitives, each under its own key; the stand-in bars left the ship` );

	await page.evaluate( () => __app.setMode( 'chase' ) );
	await page.waitForFunction( () => __app.ship.view !== 'cockpit', null, { timeout: 20000 } );
	const s1 = await state();
	assert( s1.shown === 0, `chase view: no part of TARS shows ( ${ s1.shown } shown )` );
	await page.evaluate( () => __app.setMode( 'cockpit' ) );
	await page.waitForFunction( () => __app.ship.view === 'cockpit', null, { timeout: 20000 } );
	const s2 = await state();
	assert( s2.shown === s2.parts && s2.slabsInShip === 0 && s2.slabKeys === 0, `back in the cockpit: the whole model shows and the bars stay out ( ${ s2.shown } of ${ s2.parts }, ${ s2.slabsInShip } bars )` );
	console.log( 'PASS: chase and back: the model hides and shows whole, the stand-in bars never return' );
	assert.equal( errors.length, 0, 'no page exceptions: ' + errors.join( ' | ' ) );

} finally {

	await browser.close();
	await server.close();

}
