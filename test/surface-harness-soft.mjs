// Stand-alone harness for the soft and console surface modules ( src/ship/interior/soft.js, console.js ).
// Bakes each module's maps exactly as the surface contract describes, mipmaps them, and ray-marches a lit sample scene at
// real scale: a wall, rounded swatches, a 9 mm rug at its actual dimensions, and a curved bean bag under a moving point light.
// Plain WebGPU, no engine renderer; the WGSL helpers come from the engine's commonModule so the bake code is identical.
//
//   test/surface-harness-soft.html?scene=rug_full (or choose a material view on the page)
//   test/surface-harness-soft.html?wall=soft:8&objs=soft:0,soft:4,soft:5,soft:6&dist=1.2&yaw=0&pitch=0&t=0.3&view=lit
//   view: lit | albedo | normal | rough | ao | metal | uv | nan | material | projection | placement | veneer
//
// window.__harness: { ready, error, half, bytes, maps, render( params ), pixels( params ), mapPixels( name ), rebakeEqual( name ) }
import { commonModule } from '../src/engine/render/wgsl/common.js';
import soft, { RUG, visitUpholstery } from '../src/ship/interior/soft.js';
import { buildQuarters } from '../src/ship/interior/quarters.js';
import { seatingBevel } from '../src/ship/interior/seating.js';
import consoleSurface from '../src/ship/interior/console.js';
import { SURF_STRUCTS, SX_HELPERS } from '../src/ship/interior/surface.js';

const MODULES = [ soft, consoleSurface ];

// Take the upper berth and timber from the actual room builder. These placements also exercise
// the older athwartships bunk and desk when running against the earlier quarters layout.
const parts = [];
visitUpholstery( buildQuarters, ( variant, box ) => parts.push( { variant, ...box } ) );
const upper = parts.filter( b => b.c[ 1 ] > 0.5 );
export const QUARTERS_FIXTURES = {
	bunk: upper.find( b => b.variant === 1 && Math.min( b.h[ 0 ], b.h[ 2 ] ) > 0.2 ),
	cuff: upper.find( b => b.variant === 1 && Math.min( b.h[ 0 ], b.h[ 2 ] ) < 0.1 ),
	mattress: upper.find( b => b.variant === 2 && b.a === 0 ),
	pillow: upper.find( b => b.variant === 2 && b.a !== 0 ),
	media: parts.find( b => b.variant === 3 ),
	rug: parts.find( b => b.variant === 10 ) ?? { variant: 10, c: [ RUG.x, -0.9455, RUG.z ], h: [ RUG.hx, 0.0045, RUG.hz ], r: 0.003 },
	bean: { variant: 11, c: [ -8.35, -0.61, 10.3 ], h: [ 0.50, 0.34, 0.46 ], r: 0.22 },
	white: parts.find( b => b.variant === 12 && b.h[ 1 ] > 0.15 ) ?? { variant: 12, c: [ -4.905, -0.245, 10.333 ], h: [ 0.13, 0.198, 0.008 ], r: 0.004, a: 0.04 },
	// A cabinet far outside every room exercises the unregistered veneer on its upright face.
	unregistered: { variant: 3, c: [ -23.2, -4.76, 31.0 ], h: [ 0.23, 0.30, 0.62 ], r: 0.01 },
};

// commonModule's depth helpers read the engine's frame uniforms; stand in a private dummy so it compiles alone
const FRAME_STUB = /* wgsl */`
struct HarnessFrame { invProj: mat4x4f, invViewProj: mat4x4f, invView: mat4x4f, viewProjNoJitter: mat4x4f, jitter: vec2f }
var<private> frame: HarnessFrame;
`;
const COMMON = FRAME_STUB + commonModule.code;

const CONTRACT = /* wgsl */`
${ SURF_STRUCTS }${ SX_HELPERS }@group( 0 ) @binding( 1 ) var sAniso: sampler;
fn sxTexUV( t: texture_2d<f32>, uv: vec2f, c: SurfCtx, metres: f32 ) -> vec4f { return textureSampleGrad( t, sAniso, uv / metres, c.duvdx / metres, c.duvdy / metres ); }
fn sxTex( t: texture_2d<f32>, c: SurfCtx, metres: f32 ) -> vec4f { return sxTexUV( t, c.uv, c, metres ); }
`;

const FS_VERT = /* wgsl */`
struct VO { @builtin( position ) pos: vec4f, @location( 0 ) uv: vec2f }
@vertex fn vs( @builtin( vertex_index ) i: u32 ) -> VO {
	let p = vec2f( f32( ( i << 1u ) & 2u ), f32( i & 2u ) );
	var o: VO;
	o.pos = vec4f( p * 2.0 - 1.0, 0.0, 1.0 );
	o.uv = vec2f( p.x, 1.0 - p.y );
	return o;
}
`;

const fmtOf = ( label ) => label.startsWith( 'alb' ) ? 'rgba8unorm-srgb' : 'rgba8unorm';
const mipCount = ( w, h ) => Math.floor( Math.log2( Math.max( w, h ) ) ) + 1;

export async function createHarness( canvas ) {

	const half = matchMedia( '(pointer: coarse)' ).matches && !new URLSearchParams( location.search ).has( 'surfFull' );
	const adapter = await navigator.gpu.requestAdapter( { powerPreference: 'high-performance' } );
	const device = await adapter.requestDevice();
	const errors = [];
	device.addEventListener( 'uncapturederror', ( e ) => errors.push( e.error.message ) );
	const ctx = canvas.getContext( 'webgpu' );
	const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
	ctx.configure( { device, format: canvasFormat, alphaMode: 'opaque' } );

	const check = async ( module, label ) => {

		const info = await module.getCompilationInfo();
		const bad = info.messages.filter( ( m ) => m.type === 'error' );
		if ( bad.length ) throw new Error( label + ': ' + bad.map( ( m ) => `${ m.lineNum }:${ m.linePos } ${ m.message }` ).join( '\n' ) );

	};

	// ---- mip generation: a linear 2x2 box down-sample per level
	const mipModule = device.createShaderModule( { code: FS_VERT + `
@group( 0 ) @binding( 0 ) var src: texture_2d<f32>;
@group( 0 ) @binding( 1 ) var smp: sampler;
@fragment fn fs( in: VO ) -> @location( 0 ) vec4f { return textureSampleLevel( src, smp, in.uv, 0.0 ); }
` } );
	const linear = device.createSampler( { minFilter: 'linear', magFilter: 'linear' } );
	const mipPipes = {};
	const mipPipe = ( format ) => mipPipes[ format ] ??= device.createRenderPipeline( { layout: 'auto', vertex: { module: mipModule, entryPoint: 'vs' }, fragment: { module: mipModule, entryPoint: 'fs', targets: [ { format } ] } } );
	function mipmap( tex, format, levels ) {

		const enc = device.createCommandEncoder();
		for ( let l = 1; l < levels; l ++ ) {

			const pipe = mipPipe( format );
			const bg = device.createBindGroup( { layout: pipe.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: tex.createView( { baseMipLevel: l - 1, mipLevelCount: 1 } ) }, { binding: 1, resource: linear } ] } );
			const pass = enc.beginRenderPass( { colorAttachments: [ { view: tex.createView( { baseMipLevel: l, mipLevelCount: 1 } ), loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] } );
			pass.setPipeline( pipe ); pass.setBindGroup( 0, bg ); pass.draw( 3 ); pass.end();

		}

		device.queue.submit( [ enc.finish() ] );

	}

	// ---- bake every map of every module
	const maps = {};
	let bytes = 0;
	const t0 = performance.now();
	for ( const mod of MODULES ) {

		for ( const map of mod.maps ) {

			const m = half ? { ...map, width: Math.max( 64, map.width >> 1 ), height: Math.max( 64, map.height >> 1 ) } : map;
			const format = fmtOf( m.label );
			const levels = mipCount( m.width, m.height );
			const tex = device.createTexture( { label: `${ mod.kind } ${ m.label }`, size: [ m.width, m.height ], format, mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC } );
			const code = COMMON + m.wgsl + FS_VERT + `
@fragment fn fs( in: VO ) -> @location( 0 ) vec4f { return bake_${ mod.kind }_${ m.label }( in.pos.xy / vec2f( ${ m.width }.0, ${ m.height }.0 ), ${ m.metres.toFixed( 6 ) } ); }`;
			const module = device.createShaderModule( { label: `bake ${ mod.kind } ${ m.label }`, code } );
			await check( module, `bake ${ mod.kind } ${ m.label }` );
			const pipe = device.createRenderPipeline( { layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [ { format } ] } } );
			const enc = device.createCommandEncoder();
			const pass = enc.beginRenderPass( { colorAttachments: [ { view: tex.createView( { baseMipLevel: 0, mipLevelCount: 1 } ), loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] } );
			pass.setPipeline( pipe ); pass.draw( 3 ); pass.end();
			device.queue.submit( [ enc.finish() ] );
			mipmap( tex, format, levels );
			maps[ `${ mod.kind }_${ m.label }` ] = { tex, m, format };
			bytes += Math.round( m.width * m.height * 4 * 4 / 3 );

		}

	}

	await device.queue.onSubmittedWorkDone();
	const bakeMs = performance.now() - t0;

	// ---- the sample scene
	const names = Object.keys( maps );
	const texDecl = names.map( ( k, i ) => `@group( 0 ) @binding( ${ 2 + i } ) var t_${ k }: texture_2d<f32>;` ).join( '\n' );
	const MAXOBJ = 8;
	const sceneCode = COMMON + `
struct U { eye: vec4f, fwd: vec4f, right: vec4f, up: vec4f, light: vec4f, res: vec4f, wall: vec4f, objs: array<vec4f, ${ MAXOBJ }>, fixtureCentre: vec4f, fixtureHalf: vec4f }
@group( 0 ) @binding( 0 ) var<uniform> u: U;
` + CONTRACT + texDecl + MODULES.map( ( m ) => m.wgsl ).join( '\n' ) + FS_VERT + /* wgsl */`
fn rbox( p: vec3f, b: vec3f, r: f32 ) -> f32 { let q = abs( p ) - b + r; return length( max( q, vec3f( 0.0 ) ) ) + min( max( q.x, max( q.y, q.z ) ), 0.0 ) - r; }
fn softObject( i: i32, variant: f32 ) -> bool { return u.objs[ i ].x == 0.0 && u.objs[ i ].y == variant; }
fn objHalf( i: i32 ) -> vec3f {
	if ( u.fixtureHalf.x > 0.0 ) { return u.fixtureHalf.xyz; }
	if ( softObject( i, 10.0 ) ) { return vec3f( ${ RUG.hx.toFixed( 4 ) }, 0.0045, ${ RUG.hz.toFixed( 4 ) } ); }
	if ( softObject( i, 11.0 ) ) { return vec3f( 0.47, 0.32, 0.44 ); }
	return vec3f( 0.25, 0.175, 0.2 );
}
fn objCentre( i: i32, n: i32 ) -> vec3f {
	if ( u.fixtureHalf.x > 0.0 ) { return vec3f( 0.0 ); }
	let x = ( f32( i ) - 0.5 * f32( n - 1 ) ) * 0.62;
	if ( softObject( i, 10.0 ) ) { return vec3f( x, -0.18, ${ ( RUG.hz + 0.18 ).toFixed( 4 ) } ); }
	if ( softObject( i, 11.0 ) ) { return vec3f( x, 0.0, 0.65 ); }
	return vec3f( x, 0.0, 0.32 );
}
fn sdf( p: vec3f ) -> vec2f {
	var d = vec2f( p.z + select( 0.0, u.fixtureHalf.z + 0.18, u.fixtureHalf.x > 0.0 ), 0.0 );
	let n = i32( u.res.w );
	for ( var i = 0; i < n; i ++ ) {
		let h = objHalf( i );
		let q = soft_turn( p - objCentre( i, n ), vec2f( u.objs[ i ].w, u.fixtureCentre.w ), -1.0 );
		let r = min( u.objs[ i ].z, 0.9 * min( h.x, min( h.y, h.z ) ) );
		var e = rbox( q, h, r );
		if ( softObject( i, 11.0 ) ) {
			let a = q / h;
			e = ( length( a + vec3f( 0.0, 0.13 * sin( 2.6 * a.z ) + 0.16 * exp( -4.0 * dot( a.xz, a.xz ) ), 0.0 ) ) - 1.0 ) * 0.25;
		}
		if ( e < d.x ) { d = vec2f( e, f32( i + 1 ) ); }
	}
	return d;
}
fn shPlane( p: vec3f, n: vec3f ) -> vec2f {
	let a = abs( n );
	let useY = a.y >= a.x && a.y >= a.z;
	let useX = a.x >= a.z;
	return select( select( p.xy, p.zy, useX ), p.xz, useY );
}
fn shTB( n: vec3f ) -> mat2x3f {
	let a = abs( n );
	if ( a.y >= a.x && a.y >= a.z ) { return mat2x3f( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ) ); }
	if ( a.x >= a.z ) { return mat2x3f( vec3f( 0.0, 0.0, 1.0 ), vec3f( 0.0, 1.0, 0.0 ) ); }
	return mat2x3f( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 1.0, 0.0 ) );
}
fn bad( x: f32 ) -> bool { return ( bitcast<u32>( x ) & 0x7f800000u ) == 0x7f800000u; }
fn aces( x: vec3f ) -> vec3f { return sat3( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ) ); }
fn ggx( N: vec3f, V: vec3f, L: vec3f, rough: f32, F0: vec3f ) -> vec3f {
	let H = normalize( V + L );
	let a = max( rough * rough, 0.002 );
	let a2 = a * a;
	let nh = sat( dot( N, H ) ); let nv = max( dot( N, V ), 1e-3 ); let nl = sat( dot( N, L ) );
	let dd = nh * nh * ( a2 - 1.0 ) + 1.0;
	let D = a2 / ( PI * dd * dd );
	let k = a * 0.5;
	let G = ( nv / ( nv * ( 1.0 - k ) + k ) ) * ( nl / ( nl * ( 1.0 - k ) + k ) );
	let F = F0 + ( 1.0 - F0 ) * pow( 1.0 - sat( dot( H, V ) ), 5.0 );
	return D * G * F / ( 4.0 * nv * nl + 1e-4 );
}
@fragment fn fs( in: VO ) -> @location( 0 ) vec4f {
	let ndc = vec2f( in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0 );
	let rd = normalize( u.fwd.xyz + ndc.x * u.right.xyz * u.res.z + ndc.y * u.up.xyz );
	var t = 0.0;
	var hit = vec2f( 0.0, -1.0 );
	for ( var i = 0; i < 200; i ++ ) {
		let h = sdf( u.eye.xyz + rd * t );
		if ( h.x < 0.00005 * max( t, 0.1 ) ) { hit = vec2f( t, h.y ); break; }
		t += h.x;
		if ( t > 30.0 ) { break; }
	}
	let p = u.eye.xyz + rd * t;
	let e = 0.0002;
	let N = normalize( vec3f( sdf( p + vec3f( e, 0.0, 0.0 ) ).x - sdf( p - vec3f( e, 0.0, 0.0 ) ).x, sdf( p + vec3f( 0.0, e, 0.0 ) ).x - sdf( p - vec3f( 0.0, e, 0.0 ) ).x, sdf( p + vec3f( 0.0, 0.0, e ) ).x - sdf( p - vec3f( 0.0, 0.0, e ) ).x ) );
	// derivatives in uniform control flow, before the per-kind branch ( as core does )
	let uv = shPlane( p, N );
	let px = dpdx( p ); let py = dpdy( p );
	let tb = shTB( N );
	let duvdx = vec2f( dot( px, tb[ 0 ] ), dot( px, tb[ 1 ] ) ); let duvdy = vec2f( dot( py, tb[ 0 ] ), dot( py, tb[ 1 ] ) );
	let footprint = max( length( px ), length( py ) );
	let curv = length( fwidth( N ) ) / max( footprint, 1e-5 );
	let idx = i32( hit.y );
	var kv = u.wall.xy;
	if ( idx > 0 ) { kv = u.objs[ idx - 1 ].xy; }
	var c: SurfCtx;
	c.p = p + vec3f( 0.0, u.wall.z, 0.0 );
	c.n = N; c.uv = uv; c.footprint = select( footprint, u.fwd.w, u.fwd.w > 0.0 ); c.variant = kv.y; c.room = u.wall.w; c.zone = u.res.y;
	c.duvdx = duvdx; c.duvdy = duvdy; c.t = tb[ 0 ]; c.b = tb[ 1 ]; c.hull = c.p + vec3f( 0.0, 0.71, -3.4 ); c.curv = curv;
	let fixture = u.fixtureHalf.x > 0.0;
	if ( fixture ) {
		c.hull = p + u.fixtureCentre.xyz;
		c.p = c.hull - vec3f( 0.0, 0.71, -3.4 );
		c.uv = shPlane( c.p, N );
	}
	// panel coordinates on the flat faces of the boxes ( as core gives the dash ): metres from a corner, face size, u axis
	if ( idx > 0 ) {
		let i = idx - 1;
		c.tilt = vec2f( u.objs[ i ].w, u.fixtureCentre.w );
		let ln = soft_turn( N, c.tilt, -1.0 );
		let an = abs( ln );
		let k = select( select( 2, 1, an.y >= an.z ), 0, an.x >= max( an.y, an.z ) );
		let q = soft_turn( p - objCentre( i, i32( u.res.w ) ), c.tilt, -1.0 );
		if ( !fixture && softObject( i, 10.0 ) ) { c.hull = q + vec3f( ${ RUG.x.toFixed( 4 ) }, -0.9455, ${ RUG.z.toFixed( 4 ) } ); }
		if ( !fixture && an[ k ] > 0.999 ) {
			let h = objHalf( i );
			let hb = h - min( u.objs[ i ].z, 0.9 * min( h.x, min( h.y, h.z ) ) );
			let iu = ( k + 1 ) % 3;
			var ax = array<vec3f, 3>( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ) );
			let U = ax[ iu ];
			let Vv = cross( ln, U );
			c.panel = vec4f( dot( q, U ) + dot( abs( U ), hb ), dot( q, Vv ) + dot( abs( Vv ), hb ), 2.0 * dot( abs( U ), hb ), 2.0 * dot( abs( Vv ), hb ) );
			c.panelU = soft_turn( U, c.tilt, 1.0 ); c.panelV = soft_turn( Vv, c.tilt, 1.0 );
		}
	}
	var s: Surf;
	if ( kv.x < 0.5 ) { s = surf_soft( c ); } else { s = surf_console( c ); }
	let nW = normalize( tb[ 0 ] * s.nT.x + tb[ 1 ] * s.nT.y + N * s.nT.z );
	let V = - rd;
	let L0 = u.light.xyz - p;
	let L = normalize( L0 );
	let dist2 = dot( L0, L0 );
	let Li = vec3f( 1.0, 0.95, 0.88 ) * u.light.w / dist2;
	let F0 = mix( vec3f( 0.04 ), s.albedo, s.metal );
	let diff = s.albedo * ( 1.0 - s.metal ) / PI;
	// soft shadow from the boxes onto the wall ( a few march steps )
	var sh = 1.0;
	var st = 0.004;
	for ( var i = 0; i < 48; i ++ ) {
		let h = sdf( p + nW * 0.0005 + L * st ).x;
		sh = min( sh, 12.0 * h / st );
		st += clamp( h, 0.004, 0.1 );
		if ( st > sqrt( dist2 ) ) { break; }
	}
	sh = sat( sh );
	let nl = sat( dot( nW, L ) ) * smoothstep( -0.05, 0.1, dot( N, L ) );
	var col = ( diff + ggx( nW, V, L, s.rough, F0 ) ) * Li * nl * sh;
	let amb = vec3f( 0.035, 0.04, 0.05 ) * ( 0.6 + 0.4 * nW.y ) * s.ao;
	col += diff * PI * amb;
	let R = reflect( rd, nW );
	let env = mix( vec3f( 0.015, 0.016, 0.02 ), vec3f( 0.12, 0.13, 0.15 ), sat( R.y * 0.5 + 0.5 ) ) * ( 1.0 - 0.8 * s.rough );
	let Fr = F0 + ( 1.0 - F0 ) * pow( 1.0 - sat( dot( nW, V ) ), 5.0 );
	col += env * Fr * s.ao;
	let mode = i32( u.res.x );
	var o = aces( col * u.eye.w );
	if ( mode == 1 ) { o = s.albedo * 4.0; }
	if ( mode == 2 ) { o = s.nT * 0.5 + 0.5; }
	if ( mode == 3 ) { o = vec3f( s.rough ); }
	if ( mode == 4 ) { o = vec3f( s.ao ); }
	if ( mode == 5 ) { o = vec3f( s.metal ); }
	if ( mode == 6 ) { o = vec3f( fract( uv / 0.1 ), 0.0 ); }
	if ( mode == 7 ) {
		let nan = bad( s.albedo.x ) || bad( s.albedo.y ) || bad( s.albedo.z ) || bad( s.rough ) || bad( s.metal ) || bad( s.ao ) || bad( s.nT.x ) || bad( s.nT.y ) || bad( s.nT.z );
		o = select( vec3f( 0.0 ), vec3f( 1.0, 0.0, 1.0 ), nan );
	}
	if ( mode == 7 ) { return vec4f( o, 1.0 ); }
	if ( mode == 8 ) { return vec4f( s.albedo, s.rough ); }
	if ( mode == 10 ) {
		if ( idx <= 0 ) { return vec4f( 0.0 ); }
		// A hit must come from SOFT_BOXES. Red also encodes the across-grain axis.
		// Green is the dye lot, blue is the roll end distance, and alpha is the lengthwise axis.
		let face = soft_face( c );
		return vec4f( select( 0.0, 0.5 + 0.5 * abs( face.v.y ), face.known ), f32( face.dye ) * 0.5, face.end * 0.5, abs( face.u.z ) );
	}
	if ( mode == 11 ) {
		// Independently sample the shared grain on a 200 mm leaf of an unregistered upright face.
		if ( idx <= 0 || abs( N.x ) < 0.999 || kv.y != 3.0 ) { return vec4f( 1, 0, 0, 1 ); }
		let leaf = floor( c.hull.y * 5.0 + 0.5 );
		let b = c.hull.y - 0.20 * leaf;
		if ( abs( b ) > 0.093 ) { return vec4f( 0.0 ); }
		let expected = sxWood( c.hull.z, b, 1.31 + 0.83 * leaf, 1.0, footprint );
		return vec4f( length( expected.rgb - s.albedo ), 1.0, 0.0, 1.0 );
	}
	if ( mode == 9 ) {
		// Shade the same point on the sack in the other valid projection at an X/Z transition.
		// Red measures change in physical normal or albedo; green counts the pixels exercised.
		if ( kv.x == 0.0 && kv.y == 11.0 && min( abs( N.x ), abs( N.z ) ) > 0.38 ) {
			var alt = c;
			alt.t = select( vec3f( 0, 0, 1 ), vec3f( 1, 0, 0 ), c.t.z > 0.5 ); alt.b = vec3f( 0, 1, 0 );
			alt.uv = vec2f( dot( p, alt.t ), p.y );
			alt.duvdx = vec2f( dot( px, alt.t ), px.y ); alt.duvdy = vec2f( dot( py, alt.t ), py.y );
			let sa = surf_soft( alt );
			let na = normalize( alt.t * sa.nT.x + alt.b * sa.nT.y + N * sa.nT.z );
			let err = max( length( nW - na ), length( sa.albedo - s.albedo ) );
			return vec4f( err, 1.0, 0.0, 1.0 );
		}
		return vec4f( 0, 0, 0, 1 );
	}
	return vec4f( pow( sat3( o ), vec3f( 1.0 / 2.2 ) ), 1.0 );
}
`;
	const sceneModule = device.createShaderModule( { label: 'harness scene', code: sceneCode } );
	await check( sceneModule, 'harness scene' );
	const ubo = device.createBuffer( { size: 16 * ( 9 + MAXOBJ ), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST } );
	const aniso = device.createSampler( { addressModeU: 'repeat', addressModeV: 'repeat', minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 16 } );
	const pipes = {};
	const pipeFor = ( format ) => pipes[ format ] ??= device.createRenderPipeline( { layout: 'auto', vertex: { module: sceneModule, entryPoint: 'vs' }, fragment: { module: sceneModule, entryPoint: 'fs', targets: [ { format } ] } } );
	const bgFor = ( pipe ) => device.createBindGroup( { layout: pipe.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: { buffer: ubo } }, { binding: 1, resource: aniso }, ...names.map( ( k, i ) => ( { binding: 2 + i, resource: maps[ k ].tex.createView() } ) ) ] } );

	const VIEWS = { lit: 0, albedo: 1, normal: 2, rough: 3, ao: 4, metal: 5, uv: 6, nan: 7, material: 8, projection: 9, placement: 10, veneer: 11 };
	const parseKV = ( s ) => { const [ k, v ] = String( s ).split( ':' ); return [ k === 'console' ? 1 : 0, Number( v ) ]; };
	function upload( q, width, height ) {

		const dist = Number( q.dist ?? 1.2 ), yaw = Number( q.yaw ?? 0 ) * Math.PI / 180, pitch = Number( q.pitch ?? 0 ) * Math.PI / 180;
		const tgt = ( q.target ?? '0,0,0.32' ).split( ',' ).map( Number );
		const eye = [ tgt[ 0 ] + dist * Math.sin( yaw ) * Math.cos( pitch ), tgt[ 1 ] + dist * Math.sin( pitch ), tgt[ 2 ] + dist * Math.cos( yaw ) * Math.cos( pitch ) ];
		if ( q.jitter ) { eye[ 0 ] += Number( q.jitter ); }
		const sub = ( a, b ) => a.map( ( x, i ) => x - b[ i ] );
		const norm = ( a ) => { const l = Math.hypot( ...a ); return a.map( ( x ) => x / l ); };
		const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
		const fwd = norm( sub( tgt, eye ) );
		const right = norm( cross( fwd, [ 0, 1, 0 ] ) );
		const up = cross( right, fwd );
		// A lateral slide keeps its orientation. This also works directly above a textile.
		if ( q.slide ) for ( let i = 0; i < 3; i ++ ) eye[ i ] += right[ i ] * Number( q.slide );
		const tanH = Math.tan( Number( q.fov ?? 50 ) * Math.PI / 360 );
		const time = Number( q.t ?? 0 );
		const lr = Number( q.lr ?? 0.9 );
		const light = q.light ? q.light.split( ',' ).map( Number ) : [ Math.cos( time * 2 * Math.PI ) * lr, 0.35 + 0.25 * Math.sin( time * 4.0 ), 0.75 + Math.sin( time * 2 * Math.PI ) * 0.35 ];
		const fixture = QUARTERS_FIXTURES[ q.fixture ];
		const objs = fixture ? [ `soft:${ fixture.variant }` ] : ( q.objs ?? 'soft:0,soft:4,soft:5,soft:6' ).split( ',' ).filter( Boolean ).slice( 0, MAXOBJ );
		const radius = fixture ? seatingBevel( fixture ) : Number( q.radius ?? 0.06 );
		const f = new Float32Array( 4 * ( 9 + MAXOBJ ) );
		f.set( [ ...eye, Number( q.exposure ?? 1.6 ) ], 0 );
		f.set( [ ...fwd, Number( q.footprint ?? 0 ) ], 4 ); // independently probe an analytic fade with the baked mip held fixed
		f.set( [ ...right.map( ( x ) => x * tanH * width / height ), 0 ], 8 );
		f.set( [ ...up.map( ( x ) => x * tanH ), 0 ], 12 );
		f.set( [ ...light, Number( q.power ?? 1.5 ) ], 16 );
		f.set( [ VIEWS[ q.view ?? 'lit' ] ?? 0, Number( q.zone ?? 0 ), 1, objs.length ], 20 );
		f.set( [ ...parseKV( q.wall ?? 'soft:8' ), Number( q.floor ?? - 0.66 ), Number( q.room ?? 1 ) ], 24 );
		objs.forEach( ( o, i ) => f.set( [ ...parseKV( o ), radius, Number( fixture?.a ?? q.tilt ?? 0 ) ], 28 + i * 4 ) );
		if ( fixture ) {
			f.set( [ ...fixture.c, fixture.psi ?? 0 ], 28 + MAXOBJ * 4 );
			f.set( fixture.h, 32 + MAXOBJ * 4 );
		}
		f[ 22 ] = 1; // right already carries the aspect
		device.queue.writeBuffer( ubo, 0, f );

	}

	function draw( view, format, q, width, height ) {

		upload( q, width, height );
		const pipe = pipeFor( format );
		const enc = device.createCommandEncoder();
		const pass = enc.beginRenderPass( { colorAttachments: [ { view, loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 1 ] } ] } );
		pass.setPipeline( pipe ); pass.setBindGroup( 0, bgFor( pipe ) ); pass.draw( 3 ); pass.end();
		device.queue.submit( [ enc.finish() ] );

	}

	async function readTexture( tex, w, h, level = 0 ) {

		const bpr = Math.ceil( w * 4 / 256 ) * 256;
		const buf = device.createBuffer( { size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ } );
		const enc = device.createCommandEncoder();
		enc.copyTextureToBuffer( { texture: tex, mipLevel: level }, { buffer: buf, bytesPerRow: bpr }, [ w, h ] );
		device.queue.submit( [ enc.finish() ] );
		await buf.mapAsync( GPUMapMode.READ );
		const src = new Uint8Array( buf.getMappedRange() );
		const out = new Uint8Array( w * h * 4 );
		for ( let y = 0; y < h; y ++ ) out.set( src.subarray( y * bpr, y * bpr + w * 4 ), y * w * 4 );
		buf.unmap(); buf.destroy();
		return out;

	}

	return {
		device, errors, bytes, bakeMs, half, maps: names.map( ( k ) => ( { name: k, metres: maps[ k ].m.metres, width: maps[ k ].m.width, format: maps[ k ].format } ) ),
		render( q ) { draw( ctx.getCurrentTexture().createView(), canvasFormat, q, canvas.width, canvas.height ); },
		async pixels( q, w = 640, h = 400 ) {

			const tex = device.createTexture( { size: [ w, h ], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC } );
			draw( tex.createView(), 'rgba8unorm', q, w, h );
			const px = await readTexture( tex, w, h );
			tex.destroy();
			return px;

		},
		async mapPixels( name, level = 0 ) {

			const { tex, m } = maps[ name ];
			return readTexture( tex, Math.max( 1, m.width >> level ), Math.max( 1, m.height >> level ), level );

		},
		// re-bake one map into a fresh texture and compare it bit for bit ( determinism )
		async rebakeEqual( name ) {

			const [ kind, label ] = name.split( /_(.+)/ );
			const m = maps[ name ].m;
			const format = fmtOf( label );
			const tex = device.createTexture( { size: [ m.width, m.height ], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC } );
			const code = COMMON + m.wgsl + FS_VERT + `@fragment fn fs( in: VO ) -> @location( 0 ) vec4f { return bake_${ kind }_${ label }( in.pos.xy / vec2f( ${ m.width }.0, ${ m.height }.0 ), ${ m.metres.toFixed( 6 ) } ); }`;
			const module = device.createShaderModule( { code } );
			const pipe = device.createRenderPipeline( { layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [ { format } ] } } );
			const enc = device.createCommandEncoder();
			const pass = enc.beginRenderPass( { colorAttachments: [ { view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] } );
			pass.setPipeline( pipe ); pass.draw( 3 ); pass.end();
			device.queue.submit( [ enc.finish() ] );
			const a = await readTexture( tex, m.width, m.height );
			const b = await readTexture( maps[ name ].tex, m.width, m.height );
			tex.destroy();
			let diff = 0;
			for ( let i = 0; i < a.length; i ++ ) if ( a[ i ] !== b[ i ] ) diff ++;
			return diff;

		},
	};

}
