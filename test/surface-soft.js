// Checks and review shots for the soft and console surface modules: node test/surface-soft.js [outDir]
// The checks are the page suite test/surface-soft.html ( also: node test/run.mjs surface-soft ), defined in
// test/surface-soft-checks.mjs. It checks the full and phone-size bakes and saves room-distance, close and grazing
// views, including the rug border, curved bouclé, and the two plastic finishes.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5377 );
const out = process.argv[ 2 ] || '/tmp/surface-soft';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
let failed = 0;
const ok = ( cond, msg ) => { console.log( `${ cond ? 'ok  ' : 'FAIL' } ${ msg }` ); if ( ! cond ) failed ++; };

try {

	const reports = {};
	const phoneViews = [ 'soft_lounge', 'quilt_near', 'blanket_near', 'rug_full', 'rug_edge', 'bean_near', 'plastic_white', 'plastic_black',
		'quarters_bunk', 'quarters_media_front', 'quarters_rug', 'quarters_bean', 'quarters_white' ];
	for ( const phone of [ false, true ] ) {

		const ctx = await browser.newContext( { viewport: { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone } );
		const page = await ctx.newPage();
		const pageErrors = [];
		page.on( 'pageerror', e => pageErrors.push( e.message ) );
		page.on( 'console', m => { if ( m.type() === 'error' ) pageErrors.push( m.text() ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/test/surface-soft.html` );
		await page.waitForFunction( () => window.__result, null, { timeout: 600000 } );
		const result = await page.evaluate( () => window.__result );
		const scenes = await page.evaluate( async () => ( await import( '/test/surface-soft-checks.mjs' ) ).SCENES );
		const device = phone ? 'phone' : 'desktop';
		reports[ device ] = result;
		for ( const c of result.checks ) ok( c.pass, `${ device } ${ c.name }${ c.detail ? ': ' + c.detail : '' }` );
		if ( result.error ) throw new Error( result.error );
		ok( await page.evaluate( () => __harness.half ) === phone, `${ device } bake resolution` );

		for ( const [ name, scene ] of Object.entries( scenes ) ) {

			if ( phone && !phoneViews.includes( name ) ) continue;
			const views = !phone && name.endsWith( '_near' ) ? [ 'lit', 'normal', 'rough', 'albedo' ]
				: !phone && name.startsWith( 'plastic_' ) ? [ 'lit', 'rough' ] : [ 'lit' ];
			for ( const view of views ) {

				const png = await page.evaluate( async q => {
					const canvas = document.createElement( 'canvas' );
					canvas.width = 1280; canvas.height = 800;
					const px = await __harness.pixels( q, canvas.width, canvas.height );
					const img = new ImageData( new Uint8ClampedArray( px.buffer ), canvas.width, canvas.height );
					canvas.getContext( '2d' ).putImageData( img, 0, 0 );
					return canvas.toDataURL( 'image/png' ).split( ',' )[ 1 ];
				}, { ...scene, view } );
				writeFileSync( `${ out }/${ phone ? 'phone_' : '' }${ name }${ view === 'lit' ? '' : '_' + view }.png`, Buffer.from( png, 'base64' ) );

			}

		}
		ok( pageErrors.length === 0, `${ device } no page errors ${ pageErrors.slice( 0, 3 ).join( ' | ' ) }` );
		await ctx.close();

	}
	console.log( `     shots in ${ out }` );
	writeFileSync( `${ out }/report.json`, JSON.stringify( { result: reports.desktop, phone: reports.phone, failed }, null, 1 ) );

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `${ failed } check(s) failed` : 'all surface-soft checks passed' );
process.exit( failed ? 1 : 0 );
