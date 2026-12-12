// Local harness for the metal_panel surface ( src/ship/interior/metal.js ), independent of the cabin renderer:
// bakes the module's maps the way the surface core does, then ray-casts a room corner ( back wall, side wall, ceiling,
// a plain floor ) at real scale and shades every hit with surf_metal_panel under a moving point lamp and a dim fill.
//
//   test/surface-harness-metal.html?view=wall&variant=0&room=6&mode=lit
//     view     wall ( 0.5 m from the wall ), close ( 0.2 m ), corner, grazing, far ( across a 6 m room ), ceiling
//     variant  0 painted wall, 2 frame ( bare ), 3 door      ceiling is always variant 1
//     room     0 bridge ... 6 engineering, 7 aft
//     zone     SurfCtx.zone ( 0 bridge .. 8 engineering ): 4 quarters, 5 head, 6 galley, 7 mess give the lived-in finishes
//     mode     lit, albedo, rough, metal, normal, ao
//     t        lamp phase ( seconds ); without it the lamp moves
//     ss       supersampling per axis ( 1..4 ), for the aliasing check
//
// Exports: bakeMetal() -> { textures, ms, bytes }, makeScene( textures ) -> { render( opts ), target }
import { GPU } from '../src/engine/gpu/GPU.js';
import { Texture } from '../src/engine/gpu/Texture.js';
import { UniformBlock } from '../src/engine/gpu/Uniforms.js';
import { FullscreenPass } from '../src/engine/render/FullscreenPass.js';
import { generateMipmaps } from '../src/engine/gpu/Mipmaps.js';
import '../src/engine/render/Frame.js';
import metal from '../src/ship/interior/metal.js';
import { SURF_STRUCTS, SX_HELPERS } from '../src/ship/interior/surface.js';

export function bakeMetal() {

	const t0 = performance.now();
	const textures = {};
	let bytes = 0;
	for ( const m of metal.maps ) {

		const format = m.label.startsWith( 'alb' ) ? 'rgba8unorm-srgb' : 'rgba8unorm';
		const tex = new Texture( { label: 'metal ' + m.label, width: m.width, height: m.height, format, usage: [ 'sample', 'render', 'copySrc' ], mips: true, sampler: 'anisoRepeat' } );
		const code = `${ m.wgsl }
fn fragment( in: FSIn ) -> vec4f { return bake_${ metal.kind }_${ m.label }( in.uv, ${ m.metres.toFixed( 4 ) } ); }`;
		const pass = new FullscreenPass( { label: 'bake metal ' + m.label, code, colorFormats: [ format ] } );
		pass.render( { colorViews: [ tex ], clear: [ 0, 0, 0, 0 ] } );
		generateMipmaps( tex );
		textures[ m.label ] = tex;
		bytes += Math.round( m.width * m.height * 4 * 4 / 3 );

	}

	GPU.submit();
	return { textures, bytes, ms: performance.now() - t0 };

}

const SCENE = ( surf ) => /* wgsl */`
${ SURF_STRUCTS }${ SX_HELPERS }fn sxTexUV( t: texture_2d<f32>, uv: vec2f, c: SurfCtx, metres: f32 ) -> vec4f {
	return textureSampleGrad( t, smpAnisoRepeat, uv / metres, c.duvdx / metres, c.duvdy / metres );
}
fn sxTex( t: texture_2d<f32>, c: SurfCtx, metres: f32 ) -> vec4f { return sxTexUV( t, c.uv, c, metres ); }
${ surf }

const FLOOR_Y: f32 = -1.66;
const CEIL_Y: f32 = 0.74;
struct Hit { t: f32, n: vec3f, id: i32 }
fn hitPlane( ro: vec3f, rd: vec3f, n: vec3f, d: f32, id: i32, h: ptr<function, Hit> ) {
	let den = dot( rd, n );
	if ( den >= 0.0 ) { return; }
	let t = ( d - dot( ro, n ) ) / den;
	if ( t > 0.0 && t < ( *h ).t ) { ( *h ).t = t; ( *h ).n = n; ( *h ).id = id; }
}
fn plane2( p: vec3f, n: vec3f ) -> vec2f {
	let a = abs( n );
	if ( a.y >= a.x && a.y >= a.z ) { return p.xz; }
	if ( a.x >= a.z ) { return p.zy; }
	return p.xy;
}
fn ggx( N: vec3f, V: vec3f, L: vec3f, rough: f32, F0: vec3f ) -> vec3f {
	let H = normalize( V + L );
	let a = max( rough * rough, 0.002 );
	let nh = max( dot( N, H ), 0.0 ); let nv = max( dot( N, V ), 1e-3 ); let nl = max( dot( N, L ), 0.0 );
	let d = a * a / ( PI * pow2( nh * nh * ( a * a - 1.0 ) + 1.0 ) );
	let k = a * 0.5;
	let g = nl / ( nl * ( 1.0 - k ) + k ) * nv / ( nv * ( 1.0 - k ) + k );
	let F = F0 + ( 1.0 - F0 ) * pow5( 1.0 - max( dot( V, H ), 0.0 ) );
	return d * g * F / ( 4.0 * nv );
}
fn aces( x: vec3f ) -> vec3f { return sat3( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ) ); }

@fragment fn fs( in: FSIn ) -> @location( 0 ) vec4f {
	var col = vec3f( 0.0 );
	let ss = i32( u.res.z );
	for ( var sy = 0; sy < ss; sy ++ ) {
	for ( var sx = 0; sx < ss; sx ++ ) {
	let jit = ( vec2f( f32( sx ), f32( sy ) ) + 0.5 ) / f32( ss ) - 0.5;
	let px = in.pos.xy + jit;
	let ndc = ( px / u.res.xy ) * 2.0 - 1.0;
	let rd = normalize( u.fwd.xyz + u.right.xyz * ndc.x * u.fwd.w * u.res.x / u.res.y - u.up.xyz * ndc.y * u.fwd.w );
	let ro = u.cam.xyz;
	var h: Hit; h.t = 1e9; h.id = -1;
	hitPlane( ro, rd, vec3f( 0.0, 0.0, 1.0 ), 0.0, 0, &h );      // back wall z = 0
	hitPlane( ro, rd, vec3f( 1.0, 0.0, 0.0 ), -1.5, 1, &h );     // side wall x = -1.5
	hitPlane( ro, rd, vec3f( 0.0, 1.0, 0.0 ), FLOOR_Y, 2, &h );  // floor
	hitPlane( ro, rd, vec3f( 0.0, -1.0, 0.0 ), -CEIL_Y, 3, &h ); // ceiling
	if ( h.id < 0 ) { continue; }
	let p = ro + rd * h.t;
	let n = h.n;
	// footprint and uv derivatives of the pixel, analytically ( the ray differential across one pixel, as dpdx / dpdy )
	let rdx = normalize( rd + u.right.xyz * 2.0 / u.res.y * u.fwd.w );
	let rdy = normalize( rd - u.up.xyz * 2.0 / u.res.y * u.fwd.w );
	let dpx = ro + rdx * ( dot( p - ro, n ) / dot( rdx, n ) ) - p;
	let dpy = ro + rdy * ( dot( p - ro, n ) / dot( rdy, n ) ) - p;
	var c: SurfCtx;
	c.p = p; c.n = n; c.uv = plane2( p, n ); c.duvdx = plane2( dpx, n ); c.duvdy = plane2( dpy, n );
	c.footprint = max( length( dpx ), length( dpy ) );
	c.variant = select( u.params.x, 1.0, h.id == 3 ); c.room = u.params.y; c.zone = u.res.w;
	let a = abs( n );
	if ( a.y >= a.x && a.y >= a.z ) { c.t = vec3f( 1.0, 0.0, 0.0 ); c.b = vec3f( 0.0, 0.0, 1.0 ); }
	else if ( a.x >= a.z ) { c.t = vec3f( 0.0, 0.0, 1.0 ); c.b = vec3f( 0.0, 1.0, 0.0 ); }
	else { c.t = vec3f( 1.0, 0.0, 0.0 ); c.b = vec3f( 0.0, 1.0, 0.0 ); }
	c.hull = p + vec3f( 0.0, 0.71, -3.4 );
	var s: Surf;
	if ( h.id == 2 ) {
		let g = fract( p.xz / 0.6 );
		s.albedo = vec3f( 0.12 ) * ( 0.9 + 0.1 * step( 0.5, fract( floor( p.x / 0.6 ) * 0.5 + floor( p.z / 0.6 ) * 0.5 ) ) );
		s.rough = 0.6; s.metal = 0.0; s.nT = vec3f( 0.0, 0.0, 1.0 ); s.ao = 1.0;
	} else {
		s = surf_metal_panel( c );
	}
	let N = normalize( c.t * s.nT.x + c.b * s.nT.y + n * s.nT.z );
	let V = - rd;
	let Lp = u.light.xyz;
	let Ld = Lp - p;
	let dist2 = dot( Ld, Ld );
	let L = Ld / sqrt( dist2 );
	let F0 = mix( vec3f( 0.04 ), s.albedo, s.metal );
	let diff = s.albedo * ( 1.0 - s.metal ) / PI;
	let nl = max( dot( N, L ), 0.0 ) * step( 0.0, dot( n, L ) );
	let lamp = u.light.w / dist2;
	var o = ( diff + ggx( N, V, L, s.rough, F0 ) ) * nl * lamp;
	// dim cool fill from the room and a crude environment term so metal is not black
	let env = mix( vec3f( 0.05, 0.06, 0.07 ), vec3f( 0.10, 0.11, 0.12 ), 0.5 + 0.5 * N.y );
	o += ( diff * PI + F0 * ( 1.0 - 0.3 * s.rough ) * s.metal ) * env * s.ao;
	var dbg = o * u.params.w;
	let mode = i32( u.params.z );
	if ( mode == 1 ) { dbg = pow( s.albedo, vec3f( 1.0 / 2.2 ) ); }
	if ( mode == 2 ) { dbg = vec3f( s.rough ); }
	if ( mode == 3 ) { dbg = vec3f( s.metal ); }
	if ( mode == 4 ) { dbg = s.nT * 0.5 + 0.5; }
	if ( mode == 5 ) { dbg = vec3f( s.ao ); }
	if ( mode == 0 ) { dbg = pow( aces( dbg ), vec3f( 1.0 / 2.2 ) ); }
	if ( any( dbg != dbg ) ) { dbg = vec3f( 1.0, 0.0, 1.0 ); }
	col += dbg;
	} }
	return vec4f( col / f32( ss * ss ), 1.0 );
}
`;

const VIEWS = {
	// cam, look at, fov ( vertical, deg )
	wall: [ [ 0.15, - 0.45, 0.5 ], [ 0.1, - 0.5, 0.0 ], 60 ],
	close: [ [ - 0.12, 0.0, 0.2 ], [ - 0.12, - 0.06, 0.0 ], 60 ],
	corner: [ [ 0.6, - 0.2, 2.2 ], [ - 1.4, - 0.9, 0.0 ], 70 ],
	grazing: [ [ - 1.2, - 0.1, 3.5 ], [ - 1.5, - 0.6, 0.2 ], 60 ],
	far: [ [ 2.0, 0.0, 6.0 ], [ - 0.3, - 0.7, 0.0 ], 60 ],
	ceiling: [ [ 0.0, - 0.2, 1.4 ], [ 0.0, 0.74, 0.8 ], 70 ],
	kick: [ [ 0.0, - 1.25, 0.45 ], [ 0.0, - 1.45, 0.0 ], 60 ],
	// standing: 1.5 m back at eye height, and 0.3 m from the wall at the wainscot top
	room: [ [ 0.3, 0.0, 1.5 ], [ - 0.2, - 0.8, 0.0 ], 60 ],
	near: [ [ 0.0, - 0.7, 0.3 ], [ - 0.05, - 0.75, 0.0 ], 60 ],
	gap: [ [ 0.02, - 0.3, 0.22 ], [ 0.0, - 0.3, 0.0 ], 30 ], // a panel joint at x = 0, raked by the lamp ( t 0 from the right, t 3.93 from the left )
};

export function makeScene( textures, { width = 1280, height = 720, format = 'rgba8unorm', toCanvas = false } = {} ) {

	const u = new UniformBlock( 'HarnessParams', {
		cam: [ 'vec4f', [ 0, 0, 1, 0 ] ], fwd: [ 'vec4f', [ 0, 0, - 1, 0.5 ] ], right: [ 'vec4f', [ 1, 0, 0, 0 ] ], up: [ 'vec4f', [ 0, 1, 0, 0 ] ],
		light: [ 'vec4f', [ 0, 0, 1, 1 ] ], params: [ 'vec4f', [ 0, 0, 0, 1 ] ], res: [ 'vec4f', [ width, height, 1, 0 ] ],
	} );
	const target = toCanvas ? null : new Texture( { label: 'harness out', width, height, format, usage: [ 'render', 'copySrc', 'sample' ] } );
	const pass = new FullscreenPass( {
		label: 'metal harness', colorFormats: [ toCanvas ? GPU.format : format ],
		bindings: {
			u: { uniform: u },
			t_metal_panel_micro_n: { texture: textures.micro_n },
			t_metal_panel_micro_m: { texture: textures.micro_m },
			t_metal_panel_macro: { texture: textures.macro },
			t_metal_panel_hab: { texture: textures.hab },
		},
		code: SCENE( metal.wgsl ),
	} );

	function render( { view = 'wall', variant = 0, room = 0, zone = 0, mode = 'lit', t = 0, ss = 1, exposure = 1 } = {} ) {

		const [ cam, at, fov ] = VIEWS[ view ] || VIEWS.wall;
		const f = norm( sub( at, cam ) ), r = norm( cross( f, [ 0, 1, 0 ] ) ), up = cross( r, f );
		u.set( 'cam', [ ...cam, 0 ] );
		u.set( 'fwd', [ ...f, Math.tan( fov * Math.PI / 360 ) ] );
		u.set( 'right', [ ...r, 0 ] );
		u.set( 'up', [ ...up, 0 ] );
		// the lamp circles 0.5 m in front of the look point, 0.25 m off the wall in close views
		const R = view === 'close' || view === 'wall' || view === 'kick' ? 0.35 : 1.2;
		const lp = [ at[ 0 ] + R * Math.cos( t * 0.8 ), at[ 1 ] + 0.3 + R * 0.5 * Math.sin( t * 0.8 ), Math.max( 0.25, at[ 2 ] + ( view === 'ceiling' ? 0 : 0.35 ) ) ];
		if ( view === 'ceiling' ) lp[ 1 ] = 0.3;
		u.set( 'light', [ ...lp, view === 'far' || view === 'corner' || view === 'grazing' ? 1.0 : 0.35 ] );
		u.set( 'params', [ variant, room, { lit: 0, albedo: 1, rough: 2, metal: 3, normal: 4, ao: 5 }[ mode ] || 0, exposure ] );
		u.set( 'res', [ width, height, ss, zone ] );
		pass.render( { colorViews: [ toCanvas ? GPU.context.getCurrentTexture().createView() : target ], clear: [ 0, 0, 0, 1 ] } );
		GPU.submit();

	}

	return { render, target, pass };

}

const sub = ( a, b ) => a.map( ( v, i ) => v - b[ i ] );
const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
const norm = ( a ) => { const l = Math.hypot( ...a ); return a.map( ( v ) => v / l ); };

// the interactive page
if ( typeof document !== 'undefined' && document.getElementById( 'harness' ) ) {

	const canvas = document.getElementById( 'harness' );
	const q = new URLSearchParams( location.search );
	const W = Number( q.get( 'w' ) ) || 1280, H = Number( q.get( 'h' ) ) || 720;
	canvas.width = W; canvas.height = H;
	await GPU.init( { canvas } );
	const baked = bakeMetal();
	const scene = makeScene( baked.textures, { width: W, height: H, toCanvas: true } );
	const opts = {
		view: q.get( 'view' ) || 'wall', variant: Number( q.get( 'variant' ) || 0 ), room: Number( q.get( 'room' ) || 0 ), zone: Number( q.get( 'zone' ) || 0 ),
		mode: q.get( 'mode' ) || 'lit', ss: Number( q.get( 'ss' ) || 1 ), exposure: Number( q.get( 'exp' ) || 1 ),
	};
	const fixed = q.has( 't' ) ? Number( q.get( 't' ) ) : null;
	await GPU.pipelinesReady();
	window.__harness = { baked, scene, opts };
	let frames = 0;
	const loop = ( now ) => {

		scene.render( { ...opts, t: fixed ?? now / 1000 } );
		if ( ++ frames === 3 ) window.__harnessReady = true;
		if ( fixed === null ) requestAnimationFrame( loop );
		else if ( frames < 3 ) requestAnimationFrame( loop );

	};
	requestAnimationFrame( loop );

}
