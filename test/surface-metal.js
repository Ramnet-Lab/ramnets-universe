// Checks for the metal_panel surface ( src/ship/interior/metal.js ), run by test/run.mjs ( node test/run.mjs surface-metal ):
//   bake       every map compiles and bakes without WebGPU errors; a second bake is byte identical; maps tile ( the left and
//              right, top and bottom texel rows differ no more than neighbouring rows inside )
//   budget     the maps with mips stay under 24 MiB
//   shading    every view and variant renders without NaN ( the harness paints NaN magenta )
//   filtering  across a room and at a grazing angle, one sample a pixel stays close to 4 x 4 supersampling ( no sparkle,
//              no moire ), and close up the fasteners are really there ( the 0.2 m view differs from a blank panel )
import { GPU } from '../src/engine/gpu/GPU.js';
import { readTexture } from '../src/engine/gpu/Readback.js';
import { bakeMetal, makeScene } from './surface-harness-metal.mjs';
import metal from '../src/ship/interior/metal.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;

const W = 640, H = 360;
const lum = ( d, i ) => ( 0.2126 * d[ i ] + 0.7152 * d[ i + 1 ] + 0.0722 * d[ i + 2 ] ) / 255;

try {

	await GPU.init();
	const errors = [];
	GPU.device.addEventListener( 'uncapturederror', ( e ) => errors.push( e.error.message ) );
	GPU.device.pushErrorScope( 'validation' );
	const a = bakeMetal();
	const scene = makeScene( a.textures, { width: W, height: H } );
	await GPU.pipelinesReady();
	scene.render( { view: 'wall' } );
	const scope = await GPU.device.popErrorScope();
	check( 'bake and shade compile without WebGPU errors', ! scope && ! errors.length, scope ? scope.message : errors.join( '; ' ) || `bake recorded in ${ a.ms.toFixed( 1 ) } ms` );

	// determinism and seamless tiling
	const b = bakeMetal();
	let same = true, seamWorst = 0;
	for ( const m of metal.maps ) {

		const da = new Uint8Array( ( await readTexture( a.textures[ m.label ] ) ).data );
		const db = new Uint8Array( ( await readTexture( b.textures[ m.label ] ) ).data );
		for ( let i = 0; i < da.length; i ++ ) if ( da[ i ] !== db[ i ] ) { same = false; break; }
		// mean step across the wrap edge vs the mean step between neighbouring rows / columns inside
		const w = m.width, h = m.height;
		let wrap = 0, inner = 0;
		for ( let y = 0; y < h; y ++ ) for ( let c = 0; c < 4; c ++ ) {

			wrap += Math.abs( da[ ( y * w + w - 1 ) * 4 + c ] - da[ ( y * w ) * 4 + c ] );
			inner += Math.abs( da[ ( y * w + w / 2 ) * 4 + c ] - da[ ( y * w + w / 2 - 1 ) * 4 + c ] );

		}
		for ( let x = 0; x < w; x ++ ) for ( let c = 0; c < 4; c ++ ) {

			wrap += Math.abs( da[ ( ( h - 1 ) * w + x ) * 4 + c ] - da[ x * 4 + c ] );
			inner += Math.abs( da[ ( ( h / 2 ) * w + x ) * 4 + c ] - da[ ( ( h / 2 - 1 ) * w + x ) * 4 + c ] );

		}
		seamWorst = Math.max( seamWorst, wrap / Math.max( inner, 1 ) );

	}
	check( 'bake is deterministic', same, same ? 'two bakes byte identical' : 'bakes differ' );
	check( 'maps tile seamlessly', seamWorst < 1.5, `worst wrap-edge step ${ seamWorst.toFixed( 2 ) } x the step inside` );
	const mib = a.bytes / 1048576;
	check( 'texture memory within 24 MiB', mib <= 24, `${ mib.toFixed( 1 ) } MiB with mips ( ${ metal.maps.map( ( m ) => `${ m.label } ${ m.width }²` ).join( ', ' ) } )` );

	// NaN sweep
	const read = async () => new Uint8Array( ( await readTexture( scene.target ) ).data );
	let nan = 0;
	const sweep = [];
	for ( const view of [ 'wall', 'close', 'corner', 'grazing', 'far', 'ceiling', 'kick' ] ) for ( const variant of [ 0, 2, 3 ] ) for ( const room of [ 0, 6 ] ) sweep.push( { view, variant, room } );
	for ( const o of sweep ) {

		scene.render( { ...o, t: 1.1 } );
		const d = await read();
		for ( let i = 0; i < d.length; i += 4 ) if ( d[ i ] === 255 && d[ i + 1 ] === 0 && d[ i + 2 ] === 255 ) nan ++;

	}
	check( 'no NaN in any view, variant or room', nan === 0, `${ nan } magenta pixels over ${ sweep.length } renders` );

	// filtering: 1 spp vs 4 x 4 spp, mean absolute luminance difference and the share of pixels off by more than 0.08
	for ( const view of [ 'far', 'grazing', 'ceiling' ] ) {

		scene.render( { view, variant: 0, room: 6, t: 1.1, ss: 4 } );
		const ref = await read();
		scene.render( { view, variant: 0, room: 6, t: 1.1, ss: 1 } );
		const one = await read();
		let sum = 0, bad = 0;
		for ( let i = 0; i < one.length; i += 4 ) { const e = Math.abs( lum( one, i ) - lum( ref, i ) ); sum += e; if ( e > 0.08 ) bad ++; }
		const mean = sum / ( W * H ), share = bad / ( W * H );
		check( `filtered at distance ( ${ view } )`, mean < 0.012 && share < 0.01, `mean |1 spp - 16 spp| ${ mean.toFixed( 4 ) }, ${ ( share * 100 ).toFixed( 2 ) } % of pixels off by > 0.08` );

	}

	// close up the detail is present: local contrast at 0.2 m
	scene.render( { view: 'close', variant: 3, room: 1, t: 1.1, ss: 2 } );
	const close = await read();
	let edges = 0;
	for ( let y = 1; y < H - 1; y ++ ) for ( let x = 1; x < W - 1; x ++ ) {

		const i = ( y * W + x ) * 4;
		if ( Math.abs( lum( close, i + 4 ) - lum( close, i - 4 ) ) + Math.abs( lum( close, i + W * 4 ) - lum( close, i - W * 4 ) ) > 0.06 ) edges ++;

	}
	check( 'close-up detail present ( screws, seams, grain at 0.2 m )', edges > 800, `${ edges } edge pixels` );

	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };
	checks.push( { name: 'harness ran', pass: false, detail: String( e && e.message || e ) } );

}
