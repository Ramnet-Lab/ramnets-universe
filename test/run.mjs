// Headless test runner: a Vite dev server plus Chrome with WebGPU enabled (the Dawn node bindings
// do not load on this machine). Usage: node test/run.mjs physics [other-page ...]
// Each page test/<name>.html sets window.__result = { checks: [ { name, pass, detail } ], error? }.
import { createServer } from 'vite';
import { siteGraph } from './site-graph.mjs';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const RESULT_MS = Number( process.env.RESULT_MS ) || 120000; // a suite that runs long ( flight on a busy machine ) can raise it

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const names = process.argv.slice( 2 );
if ( ! names.length ) {

	console.error( 'usage: node test/run.mjs <name> [name ...]' );
	process.exit( 2 );

}

const PORT = Number( process.env.TEST_PORT || 5195 );
const server = await createServer( { root, logLevel: 'error', plugins: [ siteGraph() ], server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } ); // no hot reload: an edit elsewhere must not restart a running suite
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
let failed = 0;

try {

	for ( const name of names ) {

		console.log( `\n== ${ name }` );
		const page = await browser.newPage();
		page.on( 'console', ( msg ) => {

			if ( msg.type() === 'error' ) console.error( `[page error] ${ msg.text() }` );

		} );
		page.on( 'pageerror', ( err ) => console.error( `[page exception] ${ err.message }` ) );
		// GitHub stays off the network: in every frame, before any script, fetch answers the relay with a 404 ( nothing known,
		// not a dead relay ) unless a suite stubs fetch over it, and a read of the public API directly is refused and fails the
		// suite ( the game reads GitHub only through the relay ). Not page.route: routing turns off the HTTP cache galaxy-sync checks
		await page.addInitScript( () => {

			const real = window.fetch.bind( window );
			const top = ( () => { try { return window.top.document && window.top; } catch { return window; } } )();
			window.fetch = ( input, init ) => {

				const u = String( input && input.url ? input.url : input );
				if ( u.startsWith( 'https://browser.ultronb.com/gh/' ) ) return Promise.resolve( new Response( '{"message":"Not Found"}', { status: 404, headers: { 'Content-Type': 'application/json' } } ) );
				if ( u.startsWith( 'https://api.github.com/' ) ) { ( top.__ghDirect = top.__ghDirect || [] ).push( u ); return Promise.reject( new TypeError( 'api.github.com is off limits in tests' ) ); }
				return real( input, init );

			};

		} );
		await page.goto( `http://127.0.0.1:${ PORT }/test/${ name }.html` );
		try {

			await page.waitForFunction( () => window.__result, null, { timeout: RESULT_MS } );

		} catch {

			console.log( `FAIL ${ name }: no result within ${ RESULT_MS / 1000 } s` );
			// the checks recorded so far ( suites that keep a live list ) show where it stopped
			const partial = await page.evaluate( () => window.__live || window.__checks || [] ).catch( () => [] );
			for ( const c of partial ) console.log( `  ${ c.pass ? 'ok' : 'FAIL' } ${ c.name }${ c.detail ? ': ' + c.detail : '' }` );
			failed ++;
			await page.close();
			continue;

		}

		const result = await page.evaluate( () => window.__result );
		const direct = await page.evaluate( () => window.__ghDirect || [] ).catch( () => [] );
		if ( direct.length ) {

			console.log( `FAIL ${ name }: read api.github.com directly: ${ direct.slice( 0, 3 ).join( ' ' ) }` );
			failed ++;

		}

		for ( const c of result.checks ) {

			console.log( `${ c.pass ? 'PASS' : 'FAIL' } ${ c.name }: ${ c.detail }` );
			if ( ! c.pass ) failed ++;

		}

		if ( result.error ) {

			console.log( `FAIL ${ name }: ${ result.error }` );
			failed ++;

		}

		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `\n${ failed } failure(s)` : '\nall checks passed' );
process.exit( failed ? 1 : 0 );
