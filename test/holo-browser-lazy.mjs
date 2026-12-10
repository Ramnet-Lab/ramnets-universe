// The Opus fallback ( opus-decoder, WebAssembly ) stays out of the first load: the production build puts it in its own chunk that only
// a dynamic import reaches, and index.html neither loads nor preloads it. Run: node test/holo-browser-lazy.mjs
import { build } from 'vite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync( join( tmpdir(), 'rn-lazy-' ) );
let fails = 0;
const check = ( name, ok, info = '' ) => { console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( info ? ': ' + info : '' ) ); if ( ! ok ) fails ++; };
try {

	await build( { logLevel: 'silent', build: { outDir: out, emptyOutDir: true } } );
	const assets = readdirSync( join( out, 'assets' ) ), js = assets.filter( ( f ) => f.endsWith( '.js' ) );
	const chunk = js.find( ( f ) => /^opus-decoder-/.test( f ) );
	const html = readFileSync( join( out, 'index.html' ), 'utf8' );
	check( 'the Opus fallback is a chunk of its own', !! chunk, js.join( ' ' ) );
	check( 'index.html neither loads nor preloads it', chunk && ! html.includes( chunk ) && ! /opus/i.test( html ) );
	const statics = js.filter( ( f ) => f !== chunk && new RegExp( `(import|from)\\s*["']\\./${ chunk }` ).test( readFileSync( join( out, 'assets', f ), 'utf8' ) ) );
	check( 'no chunk imports it statically ( only the dynamic import reaches it )', chunk && statics.length === 0, statics.join( ' ' ) );
	const wasmInApp = js.filter( ( f ) => f !== chunk && /OPUS_INVALID_PACKET/.test( readFileSync( join( out, 'assets', f ), 'utf8' ) ) );
	check( 'the decoder itself is in no other chunk', wasmInApp.length === 0, wasmInApp.join( ' ' ) );

} finally { rmSync( out, { recursive: true, force: true } ); }
console.log( fails ? `${ fails } failure(s)` : 'all passed' );
process.exit( fails ? 1 : 0 );
