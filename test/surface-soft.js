// Checks and review shots for the soft and console surface modules: node test/surface-soft.js [outDir]
// The checks are the page suite test/surface-soft.html ( also: node test/run.mjs surface-soft ), defined in
// test/surface-soft-checks.mjs: bakes deterministic and seamless, memory, no NaN / Inf, no sparkle at distance, no GPU
// errors. This runner adds screenshots of every variant at 0.5 m, grazing and far, plus debug views at 0.5 m.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// minimal RGBA8 PNG writer
function writePNG( path, width, height, rgba ) {

	const crcTable = new Int32Array( 256 ).map( ( _, n ) => {

		let c = n;
		for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xedb88320 ^ ( c >>> 1 ) : c >>> 1;
		return c;

	} );
	const crc = ( buf ) => {

		let c = - 1;
		for ( const b of buf ) c = crcTable[ ( c ^ b ) & 255 ] ^ ( c >>> 8 );
		return ( c ^ - 1 ) >>> 0;

	};
	const chunk = ( type, data ) => {

		const out = Buffer.alloc( 12 + data.length );
		out.writeUInt32BE( data.length, 0 );
		out.write( type, 4, 'ascii' );
		data.copy( out, 8 );
		out.writeUInt32BE( crc( out.subarray( 4, 8 + data.length ) ), 8 + data.length );
		return out;

	};
	const raw = Buffer.alloc( ( width * 4 + 1 ) * height );
	for ( let y = 0; y < height; y ++ ) {

		raw[ y * ( width * 4 + 1 ) ] = 0;
		Buffer.from( rgba.buffer, rgba.byteOffset + y * width * 4, width * 4 ).copy( raw, y * ( width * 4 + 1 ) + 1 );

	}

	const ihdr = Buffer.alloc( 13 );
	ihdr.writeUInt32BE( width, 0 );
	ihdr.writeUInt32BE( height, 4 );
	ihdr[ 8 ] = 8; ihdr[ 9 ] = 6;
	writeFileSync( path, Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', ihdr ), chunk( 'IDAT', deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] ) );

}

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

	const page = await browser.newPage( { viewport: { width: 1280, height: 800 } } );
	const pageErrors = [];
	page.on( 'pageerror', ( e ) => pageErrors.push( e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) pageErrors.push( m.text() ); } );
	// the checks are the page suite of node test/run.mjs surface-soft ( test/surface-soft-checks.mjs )
	await page.goto( `http://127.0.0.1:${ PORT }/test/surface-soft.html` );
	await page.waitForFunction( () => window.__result, null, { timeout: 600000 } );
	const result = await page.evaluate( () => window.__result );
	for ( const c of result.checks ) ok( c.pass, `${ c.name }${ c.detail ? ': ' + c.detail : '' }` );
	if ( result.error ) throw new Error( result.error );
	const { SCENES } = await import( './surface-soft-checks.mjs' );

	// review shots
	for ( const [ name, s ] of Object.entries( SCENES ) ) {

		for ( const view of name.endsWith( '_near' ) ? [ 'lit', 'normal', 'rough', 'albedo' ] : [ 'lit' ] ) {

			const px = await page.evaluate( async ( q ) => Array.from( await __harness.pixels( q, 1280, 800 ) ), { ...s, view } );
			writePNG( `${ out }/${ name }${ view === 'lit' ? '' : '_' + view }.png`, 1280, 800, new Uint8Array( px ) );

		}

	}

	console.log( `     shots in ${ out }` );
	ok( pageErrors.length === 0, `no page errors ${ pageErrors.slice( 0, 3 ).join( ' | ' ) }` );
	writeFileSync( `${ out }/report.json`, JSON.stringify( { result, failed }, null, 1 ) );

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `${ failed } check(s) failed` : 'all surface-soft checks passed' );
process.exit( failed ? 1 : 0 );
