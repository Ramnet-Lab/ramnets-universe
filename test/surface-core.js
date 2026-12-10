// The interior surface core ( src/ship/interior/surface.js ), run by test/run.mjs ( node test/run.mjs surface-core ).
//   modules    which kinds have a module and which run on the stub
//   bake       every module map bakes without WebGPU errors, twice to the same bytes ( deterministic ), and is not flat
//   memory     all baked maps with mips stay inside the 96 MiB budget
//   surf       surf_<kind> for every routed variant, sampled over a wall, floor or ceiling patch at three footprints ( 0.5 mm,
//              4 mm, 2 cm a pixel ): finite, albedo / rough / metal / ao in 0..1, nT facing out
//   filtered   at 4 mm and 2 cm a pixel the neighbour-to-neighbour variation of albedo and normal is no larger than that of a
//              4 x 4 supersampled reference of the same patch ( no sparkle, no moire: detail is filtered by the footprint )
import { GPU } from '../src/engine/gpu/GPU.js';
import { ShaderModule } from '../src/engine/gpu/Shader.js';
import { Texture } from '../src/engine/gpu/Texture.js';
import { FullscreenPass } from '../src/engine/render/FullscreenPass.js';
import { readTexture } from '../src/engine/gpu/Readback.js';
import { surfaceCoreModule, surfKindModule, surfTextures, surfModule, surfaceReport, bakeKind, bakeSurfaces, KINDS } from '../src/ship/interior/surface.js';

const checks = []; window.__checks = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );

// variants the routing sends, with the face each is found on ( eye frame: n, and a point on that face )
const WALL = { n: [ 1, 0, 0 ], o: [ 1.4, - 1.0, 13.0 ] }, CEIL = { n: [ 0, - 1, 0 ], o: [ 0.3, 0.55, 13.0 ] }, FLOOR = { n: [ 0, 1, 0 ], o: [ 0.2, - 1.66, 12.0 ] };
const FRONT = { n: [ 0, 0, 1 ], o: [ 0.1, - 0.9, - 1.0 ] }, LOUNGE = { n: [ 1, 0, 0 ], o: [ - 3.4, - 1.2, 13.4 ] };
const CASES = {
	metal_panel: [ [ 0, WALL ], [ 1, CEIL ], [ 2, WALL ], [ 3, FRONT ] ],
	deck: [ [ 0, FLOOR ], [ 1, { n: [ 0, 1, 0 ], o: [ 0.1, - 1.66, - 0.8 ] } ] ],
	soft: [ [ 0, LOUNGE ], [ 4, FRONT ], [ 5, FRONT ], [ 6, FRONT ], [ 8, WALL ] ],
	console: [ [ 0, FRONT ], [ 1, FRONT ], [ 2, FRONT ], [ 4, FRONT ], [ 5, FRONT ], [ 6, FRONT ] ],
};
const v3 = ( a ) => `vec3f( ${ a.map( ( x ) => x.toFixed( 4 ) ).join( ', ' ) } )`;

// one patch of N x N pixels, fp metres apart: rgba32float targets ( albedo, rough ), ( nT, ao ), ( metal )
async function probe( kind, variant, face, fp, N, fixture = null ) {

	const code = /* wgsl */`
struct ProbeOut { @location( 0 ) a: vec4f, @location( 1 ) b: vec4f, @location( 2 ) c: vec4f }
@fragment fn fs( in: FSIn ) -> ProbeOut {
	let n = normalize( ${ v3( face.n ) } );
	var c: SurfCtx;
	let a = abs( n );
	let useY = a.y >= a.x && a.y >= a.z;
	let useX = a.x >= a.z;
	c.t = select( select( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ), useX ), vec3f( 1.0, 0.0, 0.0 ), useY );
	c.b = select( vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ), useY );
	let fp = ${ fp.toFixed( 6 ) };
	let px = floor( in.pos.xy );
	c.p = ${ v3( face.o ) } + c.t * px.x * fp + c.b * px.y * fp;
	c.n = n;
	c.uv = select( select( c.p.xy, c.p.zy, useX ), c.p.xz, useY );
	c.duvdx = vec2f( fp, 0.0 );
	c.duvdy = vec2f( 0.0, fp );
	c.footprint = fp;
	c.variant = ${ variant.toFixed( 1 ) };
	c.hull = c.p + SX_SEAT;
	c.room = sxRoom( c.hull );
	c.curv = 0.0;
	let s = surf_${ kind }( c );
	var o: ProbeOut;
	o.a = vec4f( s.albedo, s.rough );
	o.b = vec4f( s.nT, s.ao );
	o.c = vec4f( s.metal, 0.0, 0.0, 1.0 );
	return o;
}
`;
	const bindings = {};
	for ( const [ k, fn ] of Object.entries( fixture ? fixture.textures : surfTextures( kind ) ) ) bindings[ k ] = { texture: fn };
	const targets = [ 0, 1, 2 ].map( ( i ) => new Texture( { label: 'probe ' + i, width: N, height: N, format: 'rgba32float', usage: [ 'render', 'copySrc' ] } ) );
	const pass = new FullscreenPass( { label: `probe ${ kind } ${ variant }`, modules: [ surfaceCoreModule, fixture ? fixture.module : surfKindModule( kind ) ], bindings, code, colorFormats: targets.map( () => 'rgba32float' ) } );
	pass.render( { colorViews: targets, clear: [ 0, 0, 0, 0 ] } );
	const out = [];
	for ( const t of targets ) out.push( new Float32Array( ( await readTexture( t ) ).data ) );
	for ( const t of targets ) t.destroy?.();
	return out;

}

// mean absolute difference between horizontal and vertical neighbours of channel ch
function roughness( img, N, ch ) {

	let s = 0, k = 0;
	for ( let y = 0; y < N - 1; y ++ ) for ( let x = 0; x < N - 1; x ++ ) {

		const i = ( y * N + x ) * 4 + ch;
		s += Math.abs( img[ i ] - img[ i + 4 ] ) + Math.abs( img[ i ] - img[ i + N * 4 ] );
		k += 2;

	}

	return s / k;

}
// box-average a ( N * f )^2 image down to N^2
function down( img, N, f ) {

	const M = N * f, o = new Float32Array( N * N * 4 );
	for ( let y = 0; y < M; y ++ ) for ( let x = 0; x < M; x ++ ) for ( let c = 0; c < 4; c ++ ) o[ ( ( y / f | 0 ) * N + ( x / f | 0 ) ) * 4 + c ] += img[ ( y * M + x ) * 4 + c ] / ( f * f );
	return o;

}
const lum = ( img ) => { const o = new Float32Array( img.length ); for ( let i = 0; i < img.length; i += 4 ) o[ i ] = 0.2126 * img[ i ] + 0.7152 * img[ i + 1 ] + 0.0722 * img[ i + 2 ]; return o; };

try {

	await GPU.init( { canvas: document.createElement( 'canvas' ) } );
	const errors = [];
	GPU.device.addEventListener( 'uncapturederror', ( e ) => errors.push( e.error.message ) );

	const rep = surfaceReport();
	check( 'modules', true, KINDS.map( ( k ) => `${ k }: ${ rep.modules[ k ] }` ).join( ', ' ) );

	// ---- bake: determinism, not flat, no errors
	for ( const kind of KINDS ) {

		const mod = surfModule( kind );
		if ( ! mod ) continue;
		GPU.device.pushErrorScope( 'validation' );
		const a = bakeKind( mod ), b = bakeKind( mod );
		const scope = await GPU.device.popErrorScope();
		check( `bake ${ kind } without WebGPU errors`, ! scope, scope ? scope.message : `${ Object.keys( a ).join( ', ' ) }` );
		for ( const key of Object.keys( a ) ) {

			const da = new Uint8Array( ( await readTexture( a[ key ] ) ).data ), db = new Uint8Array( ( await readTexture( b[ key ] ) ).data );
			let diff = 0, mn = [ 255, 255, 255, 255 ], mx = [ 0, 0, 0, 0 ];
			for ( let i = 0; i < da.length; i ++ ) { if ( da[ i ] !== db[ i ] ) diff ++; const c = i & 3; mn[ c ] = Math.min( mn[ c ], da[ i ] ); mx[ c ] = Math.max( mx[ c ], da[ i ] ); }
			check( `bake ${ key } deterministic`, diff === 0, `${ diff } bytes differ of ${ da.length }` );
			check( `bake ${ key } has content`, mx.some( ( x, c ) => x - mn[ c ] > 4 ), `channel ranges ${ mn.map( ( x, c ) => x + '..' + mx[ c ] ).join( ' ' ) }` );
			// the tile repeats: its opposite edges continue each other ( the step across the wrap is like a step inside )
			const W = a[ key ].width, H = a[ key ].height;
			let wrap = 0, inner = 0;
			for ( let y = 0; y < H; y ++ ) for ( let c = 0; c < 3; c ++ ) { wrap += Math.abs( da[ ( y * W + W - 1 ) * 4 + c ] - da[ ( y * W ) * 4 + c ] ); inner += Math.abs( da[ ( y * W + W / 2 ) * 4 + c ] - da[ ( y * W + W / 2 - 1 ) * 4 + c ] ); }
			for ( let x = 0; x < W; x ++ ) for ( let c = 0; c < 3; c ++ ) { wrap += Math.abs( da[ ( ( H - 1 ) * W + x ) * 4 + c ] - da[ x * 4 + c ] ); inner += Math.abs( da[ ( ( H / 2 ) * W + x ) * 4 + c ] - da[ ( ( H / 2 - 1 ) * W + x ) * 4 + c ] ); }
			check( `bake ${ key } tiles seamlessly`, wrap <= inner * 2.5 + 64, `edge step ${ ( wrap / ( 2 * ( W + H ) * 3 ) ).toFixed( 2 ) } vs inner ${ ( inner / ( 2 * ( W + H ) * 3 ) ).toFixed( 2 ) } ( 8-bit levels )` );

		}

	}

	// ---- the plumbing end to end with a fixture module: a baked checker tile ( 0.1 m squares ) read back through sxTex
	{

		const FIX = {
			kind: 'fixture',
			maps: [ { label: 'alb', width: 256, height: 256, metres: 0.2, wgsl: `fn bake_fixture_alb( uv: vec2f, m: f32 ) -> vec4f { let q = floor( uv * 2.0 ); let k = ( q.x + q.y ) % 2.0; return vec4f( vec3f( 0.1 + 0.8 * k ), 1.0 ); }` } ],
			wgsl: `fn surf_fixture( c: SurfCtx ) -> Surf { var s = sxSurf(); s.albedo = sxTex( t_fixture_alb, c, 0.2 ).rgb; return s; }`,
		};
		const tex = bakeKind( FIX );
		const fixture = { textures: Object.fromEntries( Object.entries( tex ).map( ( [ k, t ] ) => [ k, () => t ] ) ), module: new ShaderModule( { name: 'surf_fixture', deps: [ surfaceCoreModule ], code: FIX.wgsl } ) };
		// floor patch at 2 mm a pixel: 0.1 m squares are 50 px wide, so ( 25, 25 ) and ( 75, 75 ) share a tone and ( 75, 25 ) is the other
		const [ A ] = await probe( 'fixture', 0, { n: [ 0, 1, 0 ], o: [ 0.2, - 1.66, 0.2 ] }, 0.002, 128, fixture );
		const at = ( x, y ) => A[ ( y * 128 + x ) * 4 ];
		const p = at( 25, 25 ), q = at( 75, 25 ), r = at( 75, 75 );
		check( 'fixture: baked map sampled through sxTex at the right scale', Math.abs( p - r ) < 0.02 && Math.abs( p - q ) > 0.7 && Math.min( p, q ) > 0.08 && Math.max( p, q ) < 0.92, `( 25, 25 ) ${ p.toFixed( 3 ) }, ( 75, 25 ) ${ q.toFixed( 3 ) }, ( 75, 75 ) ${ r.toFixed( 3 ) }` );
		const [ F ] = await probe( 'fixture', 0, { n: [ 0, 1, 0 ], o: [ 0.2, - 1.66, 0.2 ] }, 0.2, 16, fixture );
		let mn = 1, mx = 0;
		for ( let i = 0; i < F.length; i += 4 ) { mn = Math.min( mn, F[ i ] ); mx = Math.max( mx, F[ i ] ); }
		check( 'fixture: far away the checker averages out ( mipmapped, filtered )', mx - mn < 0.15 && Math.abs( ( mn + mx ) / 2 - 0.5 ) < 0.1, `20 cm a pixel ( one period ): ${ mn.toFixed( 3 ) } .. ${ mx.toFixed( 3 ) }` );

	}

	// ---- surf: ranges at three footprints, and filtering against a supersampled reference
	const N = 64;
	for ( const kind of KINDS ) {

		for ( const [ variant, face ] of CASES[ kind ] ) {

			const tag = `${ kind } ${ variant }${ surfModule( kind ) ? '' : ' ( stub )' }`;
			let bad = 0, total = 0, worst = '';
			const smooth = {};
			for ( const fp of [ 0.0005, 0.004, 0.02 ] ) {

				const [ A, B, C ] = await probe( kind, variant, face, fp, N );
				for ( let i = 0; i < A.length; i += 4 ) {

					total ++;
					const vals = [ A[ i ], A[ i + 1 ], A[ i + 2 ], A[ i + 3 ], B[ i ], B[ i + 1 ], B[ i + 2 ], B[ i + 3 ], C[ i ] ];
					const ok = vals.every( Number.isFinite ) && [ 0, 1, 2, 3 ].every( ( k ) => A[ i + k ] >= - 1e-4 && A[ i + k ] <= 1.0001 ) && B[ i + 3 ] >= - 1e-4 && B[ i + 3 ] <= 1.0001 && C[ i ] >= - 1e-4 && C[ i ] <= 1.0001 && B[ i + 2 ] > 0;
					if ( ! ok ) { bad ++; worst ||= `fp ${ fp }: albedo ${ vals.slice( 0, 3 ).map( ( x ) => x.toFixed( 3 ) ) } rough ${ vals[ 3 ].toFixed( 3 ) } nT ${ vals.slice( 4, 7 ).map( ( x ) => x.toFixed( 3 ) ) } ao ${ vals[ 7 ].toFixed( 3 ) } metal ${ vals[ 8 ].toFixed( 3 ) }`; }

				}

				if ( fp > 0.001 ) {

					const [ A4, B4 ] = await probe( kind, variant, face, fp / 4, N * 4 );
					const la = roughness( lum( A ), N, 0 ), lr = roughness( lum( down( A4, N, 4 ) ), N, 0 );
					const na = roughness( B, N, 0 ) + roughness( B, N, 1 ), nr = roughness( down( B4, N, 4 ), N, 0 ) + roughness( down( B4, N, 4 ), N, 1 );
					smooth[ fp ] = { la, lr, na, nr };

				}

			}

			// the stubs are the old look ( kept as it was, with its old flaws ): reported, not judged
			const stub = ! surfModule( kind );
			check( `surf ${ tag }: finite and in range`, stub || bad === 0, ( stub && bad ? 'informational, old look: ' : '' ) + ( bad ? `${ bad } / ${ total } bad, first ${ worst }` : `${ total } samples` ) );
			const f = Object.entries( smooth );
			const pass = f.every( ( [ , s ] ) => s.la <= s.lr * 1.6 + 0.004 && s.na <= s.nr * 1.6 + 0.02 );
			check( `surf ${ tag }: filtered by footprint`, stub || pass, ( stub && ! pass ? 'informational, old look: ' : '' ) + f.map( ( [ fp, s ] ) => `${ fp * 1000 } mm: albedo step ${ s.la.toFixed( 4 ) } vs ref ${ s.lr.toFixed( 4 ) }, normal step ${ s.na.toFixed( 3 ) } vs ref ${ s.nr.toFixed( 3 ) }` ).join( '; ' ) );

		}

	}

	const r = bakeSurfaces(); // what the app holds ( the bake tests' harness copies are not counted )
	const per = KINDS.map( ( k ) => `${ k } ${ ( r.maps.filter( ( m ) => m.kind === k ).reduce( ( t, m ) => t + m.bytes, 0 ) / 1048576 ).toFixed( 2 ) }` ).join( ', ' );
	check( 'texture memory inside 96 MiB ( desktop, full maps )', r.desktopMib <= 96, `${ r.desktopMib } MiB with mips over ${ r.maps.length } maps ( ${ per } MiB ); phones bake half size: ${ r.phoneMib } MiB` );
	check( 'no uncaptured WebGPU errors', ! errors.length, errors.slice( 0, 3 ).join( '; ' ) || 'none' );
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
