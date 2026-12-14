// Every pipeline compiles in Firefox: node test/firefox-pipelines.mjs      ( TEST_PORT, default 5213; FIREFOX, the browser )
//
// Firefox compiles WGSL with naga and Metal on macOS, so a shader Chrome accepts can still fail there ( a constant array
// of structs whose vec3 naga packs needs a global constructor, which Metal rejects, and the wall mesh vanished ). This
// drives the installed Firefox through the cabin rooms and the Ranger, and fails on any pipeline, WGSL or WebGPU error.
// Firefox on macOS has no WebGPU adapter headless, so a window opens for about a minute.
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5213 );
const FIREFOX = process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox';
if ( ! existsSync( FIREFOX ) ) { console.log( `SKIP no Firefox at ${ FIREFOX } ( set FIREFOX )` ); process.exit( 0 ); }

const ROOMS = [
	{ walk: false },
	{ walk: true, feet: [ 0, - 1.66, 9.9 ], target: [ 0, - 0.6, 20.4 ] },
	{ walk: true, feet: [ - 2.0, - 1.66, 16.6 ], target: [ - 3.5, - 0.6, 9.6 ] },
	{ walk: true, feet: [ - 5.6, - 1.66, 16.5 ], target: [ - 9.0, - 0.6, 10.4 ] },
	{ walk: true, feet: [ - 1.9, - 1.66, 20.4 ], target: [ - 4.2, - 0.8, 17.4 ] },
	{ walk: true, feet: [ 1.9, - 1.66, 20.6 ], target: [ 5.0, - 0.6, 16.6 ] },
	{ walk: true, feet: [ 5.4, - 1.66, 17.3 ], target: [ 9.0, - 0.6, 11.0 ] },
	{ walk: true, feet: [ 0, - 1.66, 21.4 ], target: [ 0, - 0.7, 26.6 ] },
	{ walk: true, feet: [ 2.3, - 1.66, 11.9 ], target: [ 3.3, - 0.4, 11.9 ] }, // the systems bay's two racks, GHZ-01 and RAMNET-01
];

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { browser: 'firefox', executablePath: FIREFOX, headless: false,
	extraPrefsFirefox: { 'dom.webgpu.enabled': true, 'gfx.webgpu.ignore-blocklist': true }, defaultViewport: { width: 1280, height: 800 } } );

const errors = [];
let failed = 0;
const pass = ( ok, what, detail = '' ) => { console.log( `${ ok ? 'PASS' : 'FAIL' } ${ what }${ detail ? ': ' + detail : '' }` ); if ( ! ok ) failed ++; };
const settle = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

async function open( query ) {

	const page = await browser.newPage();
	page.on( 'console', ( m ) => { const t = m.text(); if ( /pipeline .* failed|WGSL error|^WebGPU|device lost|FULLERR/.test( t ) ) errors.push( t.split( '\n' ).filter( ( l, i ) => i === 0 || /error/i.test( l ) ).slice( 0, 3 ).join( ' | ' ) ); } );
	// the GitHub proxy refuses a localhost origin, which says nothing about Firefox
	page.on( 'pageerror', ( e ) => { const t = String( e.message || e ); if ( ! /^Cross-Origin Request Blocked/.test( t ) ) errors.push( 'exception: ' + t ); } );
	await page.evaluateOnNewDocument( () => {

		const o = GPUDevice.prototype.createRenderPipelineAsync;
		GPUDevice.prototype.createRenderPipelineAsync = function ( d ) {

			const r = o.call( this, d );
			r.catch( ( e ) => console.error( 'FULLERR ' + d.label + ': ' + e.message.split( '\n' ).filter( ( l ) => /error/i.test( l ) ).slice( 0, 4 ).join( ' | ' ) ) );
			return r;

		};

	} );
	await page.bringToFront(); // Firefox stops animation frames in a background tab
	await page.goto( `http://127.0.0.1:${ PORT }/${ query }`, { waitUntil: 'load', timeout: 120000 } );
	if ( ! await page.evaluate( async () => !! ( await navigator.gpu?.requestAdapter() ) ) ) throw new Error( 'Firefox has no WebGPU adapter' );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, { timeout: 180000, polling: 500 } );
	return page;

}

try {

	// the Asterline: seated, then every cabin room on foot
	const page = await open( '?prologue=0&mode=cockpit&noAudio' );
	await page.evaluate( () => { const a = __app; a.adaptive = false; a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } ); a.flight.update = () => {}; a.ship.position.set( 0, 4, 40 ); a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) ); a.setHolo( false ); } );
	for ( const v of ROOMS ) {

		await page.evaluate( ( v ) => {

			const a = __app, c = a.cockpit;
			if ( a.mode !== 'cockpit' ) a.setMode( 'cockpit' );
			if ( ! v.walk ) { if ( c.walking ) { c.setWalking( false ); a.ui.setWalking?.( false ); } return; }
			if ( ! c.walking ) { c.setWalking( true ); a.ui.setWalking?.( true ); }
			c.feet.set( ...v.feet );
			const t = v.target, f = v.feet, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
			c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

		}, v );
		await settle( 2000 );

	}
	await page.evaluate( () => __app.setMode( 'chase' ) );
	await settle( 2000 );
	await page.close();

	// the Ranger: chase, then its cockpit
	const ranger = await open( '?ship=ranger&prologue=0&mode=chase&noAudio' );
	await settle( 2000 );
	await ranger.evaluate( () => __app.setMode( 'cockpit' ) );
	await settle( 3000 );
	await ranger.close();

	const unique = [ ...new Set( errors ) ];
	pass( unique.length === 0, 'no pipeline, WGSL or WebGPU errors in Firefox', unique.length ? unique.slice( 0, 6 ).join( '\n    ' ) : 'cabin rooms, chase, Ranger' );

} catch ( e ) {

	pass( false, 'run', e.message );

}

await browser.close();
await server.close();
process.exit( failed ? 1 : 0 );
