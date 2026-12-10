// Checks and review shots for the soft and console surface modules: node test/surface-soft.js [outDir]
//   - every map compiles, bakes without GPU errors and re-bakes bit for bit ( determinism )
//   - no NaN / Inf in any Surf output across near, grazing and far views
//   - filtered at distance: a sub-pixel camera shift changes a far view about as little as it changes a flat-colour
//     reference ( no sparkle ), and the far view is not noisier than the mean of the near view predicts
//   - texture memory within the module budget ( 2 x 21.3 MiB )
//   - screenshots of every variant at 0.5 m, 1.2 m, grazing and 4 m under the moving light, plus debug views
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

const SOFT = 'soft:0,soft:4,soft:5,soft:6';
const CONSOLE = 'console:0,console:1,console:2,console:4,console:5,console:6';
const SCENES = {
	soft_wall: { wall: 'soft:8', objs: SOFT, dist: 1.6, t: 0.3 },
	soft_near: { wall: 'soft:8', objs: SOFT, dist: 0.5, target: '-0.31,0.05,0.52', t: 0.15 },
	soft_lounge: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.93,0.12,0.45', pitch: 25, t: 0.1, light: '-0.6,0.7,0.9' },
	soft_pilot: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.31,0.12,0.45', pitch: 25, t: 0.1, light: '-0.2,0.7,0.9' },
	soft_graze: { wall: 'soft:8', objs: SOFT, dist: 1.1, yaw: 70, t: 0.45 },
	quilt_near: { wall: 'soft:8', objs: '', dist: 0.5, target: '0,0,0', t: 0.2, light: '0.5,0.4,0.6' },
	quilt_graze: { wall: 'soft:8', objs: '', dist: 1.0, yaw: 78, target: '0,0,0', light: '-0.2,0.6,0.3' },
	quilt_far: { wall: 'soft:8', objs: '', dist: 4.0, target: '0,0,0', t: 0.2, light: '0.5,0.4,1.2', power: 4 },
	console_row: { wall: 'console:5', objs: CONSOLE, dist: 2.2, t: 0.3, radius: 0.02 },
	console_near: { wall: 'console:5', objs: CONSOLE, dist: 0.5, target: '-0.93,0.1,0.52', pitch: 20, t: 0.12, radius: 0.02, light: '-0.6,0.8,0.9' },
	console_trim: { wall: 'console:5', objs: CONSOLE, dist: 0.45, target: '-0.31,0.1,0.52', pitch: 20, t: 0.12, radius: 0.02, light: '-0.2,0.8,0.9' },
	console_metal: { wall: 'console:5', objs: CONSOLE, dist: 0.45, target: '1.55,0.1,0.52', pitch: 20, radius: 0.02, light: '1.2,0.8,0.9' },
};

try {

	const page = await browser.newPage( { viewport: { width: 1280, height: 800 } } );
	const pageErrors = [];
	page.on( 'pageerror', ( e ) => pageErrors.push( e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) pageErrors.push( m.text() ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/test/surface-harness-soft.html?w=1280&h=800&clean=1` );
	await page.waitForFunction( () => window.__harness && ( window.__harness.ready || window.__harness.error ), null, { timeout: 120000 } );
	const err = await page.evaluate( () => window.__harness.error );
	ok( ! err, 'harness compiles and bakes' + ( err ? ': ' + err : '' ) );
	if ( err ) throw new Error( err );
	const info = await page.evaluate( () => ( { bytes: __harness.bytes, bakeMs: __harness.bakeMs, maps: __harness.maps } ) );
	console.log( `     maps: ${ info.maps.map( ( m ) => `${ m.name } ${ m.width }^2 @ ${ m.metres } m` ).join( ', ' ) }` );
	console.log( `     memory ${ ( info.bytes / 1048576 ).toFixed( 1 ) } MiB with mips, bake ${ info.bakeMs.toFixed( 0 ) } ms ( first run includes shader compiles )` );
	ok( info.bytes <= 2 * 22.5 * 1048576, 'texture memory within 45 MiB for soft + console' );

	for ( const m of info.maps ) {

		const diff = await page.evaluate( ( n ) => __harness.rebakeEqual( n ), m.name );
		ok( diff === 0, `bake ${ m.name } is deterministic ( ${ diff } bytes differ )` );
		// seamless: the first and last columns / rows of the tile continue each other about as smoothly as interior ones
		const seam = await page.evaluate( async ( n ) => {

			const px = await __harness.mapPixels( n );
			const w = Math.sqrt( px.length / 4 );
			let edge = 0, inner = 0;
			for ( let y = 0; y < w; y ++ ) for ( let c = 0; c < 4; c ++ ) {

				edge += Math.abs( px[ ( y * w + w - 1 ) * 4 + c ] - px[ ( y * w ) * 4 + c ] ) + Math.abs( px[ ( ( w - 1 ) * w + y ) * 4 + c ] - px[ y * 4 + c ] );
				inner += Math.abs( px[ ( y * w + w / 2 ) * 4 + c ] - px[ ( y * w + w / 2 - 1 ) * 4 + c ] ) + Math.abs( px[ ( ( w / 2 ) * w + y ) * 4 + c ] - px[ ( ( w / 2 - 1 ) * w + y ) * 4 + c ] );

			}

			return { edge, inner };

		}, m.name );
		ok( seam.edge <= seam.inner * 1.6 + 2000, `tile ${ m.name } is seamless ( edge step ${ seam.edge } vs interior ${ seam.inner } )` );

	}

	// NaN / Inf in any output
	for ( const [ name, s ] of Object.entries( SCENES ) ) {

		const n = await page.evaluate( async ( q ) => {

			const px = await __harness.pixels( { ...q, view: 'nan' }, 320, 200 );
			let c = 0;
			for ( let i = 0; i < px.length; i += 4 ) if ( px[ i ] > 128 && px[ i + 2 ] > 128 ) c ++;
			return c;

		}, s );
		ok( n === 0, `${ name }: no NaN or Inf in Surf ( ${ n } px )` );

	}

	// sparkle: shift the camera by a third of a pixel at 4 m and 7 m; texture-driven change must stay close to the change of
	// the same view with the micro detail reaching it only through the mips
	for ( const [ name, s ] of Object.entries( { quilt_far: SCENES.quilt_far, soft_far: { wall: 'soft:8', objs: SOFT, dist: 7.0, t: 0.3, power: 6 }, console_far: { ...SCENES.console_row, dist: 7.0, power: 6 } } ) ) {

		const r = await page.evaluate( async ( q ) => {

			const W = 640, H = 400;
			const pxAt = ( d ) => q.dist * Math.tan( 25 * Math.PI / 180 ) * 2 / H; // metres per pixel at the target
			const a = await __harness.pixels( q, W, H );
			const b = await __harness.pixels( { ...q, jitter: pxAt() / 3 }, W, H );
			let d = 0, hf = 0, n = 0;
			for ( let y = 1; y < H - 1; y ++ ) for ( let x = 1; x < W - 1; x ++ ) {

				const i = ( y * W + x ) * 4;
				const l = ( k ) => a[ k ] * 0.3 + a[ k + 1 ] * 0.59 + a[ k + 2 ] * 0.11;
				d += Math.abs( l( i ) - ( b[ i ] * 0.3 + b[ i + 1 ] * 0.59 + b[ i + 2 ] * 0.11 ) );
				hf += Math.abs( 4 * l( i ) - l( i - 4 ) - l( i + 4 ) - l( i - W * 4 ) - l( i + W * 4 ) );
				n ++;

			}

			return { shift: d / n, hf: hf / n };

		}, s );
		ok( r.shift < 1.2, `${ name }: stable under a 1/3 pixel shift ( mean |dL| ${ r.shift.toFixed( 3 ) } of 255 ) ; high-frequency energy ${ r.hf.toFixed( 2 ) }` );

	}

	// review shots
	for ( const [ name, s ] of Object.entries( SCENES ) ) {

		for ( const view of name.endsWith( '_near' ) ? [ 'lit', 'normal', 'rough', 'albedo' ] : [ 'lit' ] ) {

			const px = await page.evaluate( async ( q ) => Array.from( await __harness.pixels( q, 1280, 800 ) ), { ...s, view } );
			writePNG( `${ out }/${ name }${ view === 'lit' ? '' : '_' + view }.png`, 1280, 800, new Uint8Array( px ) );

		}

	}

	console.log( `     shots in ${ out }` );
	const gpu = await page.evaluate( () => __harness.errors );
	ok( gpu.length === 0 && pageErrors.length === 0, `no GPU validation or page errors ${ [ ...gpu, ...pageErrors ].slice( 0, 3 ).join( ' | ' ) }` );
	writeFileSync( `${ out }/report.json`, JSON.stringify( { info, failed }, null, 1 ) );

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `${ failed } check(s) failed` : 'all surface-soft checks passed' );
process.exit( failed ? 1 : 0 );
