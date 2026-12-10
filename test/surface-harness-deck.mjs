// Deck surface harness: bakes src/ship/interior/deck.js's maps and ray-traces six floor views at real scale under a
// moving point light ( a 1:1 close-up at 0.5 m, a grazing view, standing views, a far aisle for moire ).
//   /test/surface-harness-deck.html            lit, light moving
//   ?mode=albedo|normal|rough|ao|metal         a channel instead
//   ?t=1.3                                     freeze the light at this time
// Run as a test ( node test/run.mjs surface-harness-deck ): bake determinism, no NaN / Inf from surf_deck over every room
// and a sweep of footprints, the far view filtered ( sub-pixel camera jitter changes little ), memory within budget.
// SurfCtx, Surf, sxTex and sxRoom come from src/ship/interior/surface.js, so the module runs here unchanged.
import { GPU } from '/src/engine/gpu/GPU.js';
import { Texture } from '/src/engine/gpu/Texture.js';
import { FullscreenPass } from '/src/engine/render/FullscreenPass.js';
import { generateMipmaps } from '/src/engine/gpu/Mipmaps.js';
import { UniformBlock } from '/src/engine/gpu/Shader.js';
import deck from '/src/ship/interior/deck.js';
import { surfaceCoreModule } from '/src/ship/interior/surface.js';

const Q = new URLSearchParams( location.search );
const MODES = { lit: 0, albedo: 1, normal: 2, rough: 3, ao: 4, metal: 5 };
const f = ( x ) => Number( x ).toFixed( 4 );
const checks = [];
const check = ( name, pass, detail ) => { checks.push( { name, pass, detail } ); console.log( pass ? 'ok' : 'FAIL', name, detail ); };

const canvas = document.getElementById( 'c' );
const W = 1440, H = 900;
canvas.width = W; canvas.height = H;
await GPU.init( { canvas } );

// ---- bake ( as core does: one FullscreenPass per map, mipmapped ), with copySrc for the determinism check
function bakeMap( map ) {

	const format = map.label.startsWith( 'alb' ) ? 'rgba8unorm-srgb' : 'rgba8unorm';
	const tex = new Texture( { label: 'deck ' + map.label, width: map.width, height: map.height, format, usage: [ 'sample', 'render', 'copySrc' ], mips: true, sampler: 'anisoRepeat' } );
	const pass = new FullscreenPass( { label: 'bake deck ' + map.label, colorFormats: [ format ],
		code: `${ map.wgsl }\nfn fragment( in: FSIn ) -> vec4f { return bake_deck_${ map.label }( in.uv, ${ f( map.metres ) } ); }\n` } );
	pass.render( { colorViews: [ tex ], clear: [ 0, 0, 0, 0 ] } );
	generateMipmaps( tex );
	return tex;

}

async function readback( tex, w, h ) {

	const bpr = Math.ceil( w * 4 / 256 ) * 256;
	const buf = GPU.device.createBuffer( { size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ } );
	GPU.submit();
	const enc = GPU.device.createCommandEncoder();
	enc.copyTextureToBuffer( { texture: tex.getGPU(), mipLevel: 0 }, { buffer: buf, bytesPerRow: bpr }, { width: w, height: h } );
	GPU.queue.submit( [ enc.finish() ] );
	await buf.mapAsync( GPUMapMode.READ );
	const src = new Uint8Array( buf.getMappedRange() );
	const out = new Uint8Array( w * h * 4 );
	for ( let y = 0; y < h; y ++ ) out.set( src.subarray( y * bpr, y * bpr + w * 4 ), y * w * 4 );
	buf.unmap(); buf.destroy();
	return out;

}

const t0 = performance.now();
const maps = {};
for ( const m of deck.maps ) maps[ `t_deck_${ m.label }` ] = bakeMap( m );
GPU.submit();
await GPU.queue.onSubmittedWorkDone();
const bakeMs = performance.now() - t0;
const bytes = deck.maps.reduce( ( s, m ) => s + Math.round( m.width * m.height * 4 * 4 / 3 ), 0 );

// ---- the views: hull eye, hull target, vertical fov
const VIEWS = [
	{ name: 'bridge 0.5 m', eye: [ - 3.2, - 0.45, 1.25 ], at: [ - 3.2, - 0.95, 1.6 ], fov: 55 },
	{ name: 'bridge grazing', eye: [ - 4.0, - 0.62, 3.5 ], at: [ - 4.0, - 0.95, 0.0 ], fov: 50 },
	{ name: 'corridor standing', eye: [ 0.0, 0.7, 6.4 ], at: [ 0.0, - 0.95, 10.0 ], fov: 60 },
	{ name: 'corridor 0.5 m', eye: [ 0.2, - 0.45, 15.0 ], at: [ 0.25, - 0.95, 15.35 ], fov: 55 },
	{ name: 'engineering 0.5 m', eye: [ - 0.4, - 0.45, 18.6 ], at: [ - 0.5, - 0.95, 18.95 ], fov: 55 },
	{ name: 'bridge aisle far', eye: [ 1.0, 0.7, - 6.0 ], at: [ 1.12, - 0.95, 4.0 ], fov: 50 },
];
document.getElementById( 'lab' ).textContent = VIEWS.map( ( v, i ) => `${ i }: ${ v.name }` ).join( '   ' );

const params = new UniformBlock( 'DeckHarness', { time: [ 'f32', 0 ], mode: [ 'f32', MODES[ Q.get( 'mode' ) ] || 0 ], jitter: [ 'f32', 0 ], nanTest: [ 'f32', 0 ] }, { label: 'deck harness' } );
const P = params.values;

const v3 = ( a ) => `vec3f( ${ f( a[ 0 ] ) }, ${ f( a[ 1 ] ) }, ${ f( a[ 2 ] ) } )`;
const harness = ( surf ) => /* wgsl */`
${ surf }
const VIEW_EYE = array<vec3f, 6>( ${ VIEWS.map( ( v ) => v3( v.eye ) ).join( ', ' ) } );
const VIEW_AT = array<vec3f, 6>( ${ VIEWS.map( ( v ) => v3( v.at ) ).join( ', ' ) } );
const VIEW_FOV = array<f32, 6>( ${ VIEWS.map( ( v ) => f( Math.tan( v.fov * Math.PI / 360 ) ) ).join( ', ' ) } );
fn bad( x: f32 ) -> bool { return ( bitcast<u32>( x ) & 0x7f800000u ) == 0x7f800000u; }
fn ggx( N: vec3f, V: vec3f, L: vec3f, r: f32, F0: vec3f ) -> vec3f {
	let Hh = normalize( V + L );
	let a = max( r * r, 0.002 );
	let nh = max( dot( N, Hh ), 0.0 );
	let d = a * a / ( 3.14159 * pow( nh * nh * ( a * a - 1.0 ) + 1.0, 2.0 ) );
	let k = a * 0.5;
	let nl = max( dot( N, L ), 0.0 ); let nv = max( dot( N, V ), 1e-3 );
	let g = nl / ( nl * ( 1.0 - k ) + k ) * nv / ( nv * ( 1.0 - k ) + k );
	let F = F0 + ( 1.0 - F0 ) * pow( 1.0 - max( dot( Hh, V ), 0.0 ), 5.0 );
	return d * g * F / max( 4.0 * nv * nl, 1e-3 ) * nl;
}
// a stand-in room: dark walls, a bright ceiling strip along z, a warm lamp on +x
fn env( R: vec3f, r: f32 ) -> vec3f {
	let w = 0.02 + r * 0.6;
	let strip = smoothstep( 0.0, 1.0, ( w - abs( R.x ) ) / w ) * smoothstep( 0.0, 0.3, R.y ) * ( 0.04 / w );
	return vec3f( 0.012, 0.014, 0.017 ) + vec3f( 0.9, 0.85, 0.75 ) * strip * 3.0 + vec3f( 0.03, 0.035, 0.04 ) * sat( R.y );
}
fn shade( px: vec2f ) -> vec4f {
	let tiles = vec2f( 3.0, 2.0 );
	let tsz = vec2f( ${ W }.0, ${ H }.0 ) / tiles;
	let ti = floor( px / tsz );
	let vi = i32( ti.y * 3.0 + ti.x );
	let lp = ( px - ti * tsz ) / tsz; // 0..1 in the tile, y down
	let eye = VIEW_EYE[ vi ] - SX_SEAT;
	let at = VIEW_AT[ vi ] - SX_SEAT;
	let fw = normalize( at - eye );
	let rt = normalize( cross( fw, vec3f( 0.0, 1.0, 0.0 ) ) );
	let up = cross( rt, fw );
	let asp = tsz.x / tsz.y;
	let ndc = vec2f( lp.x * 2.0 - 1.0, 1.0 - lp.y * 2.0 );
	let dir = normalize( fw + rt * ndc.x * asp * VIEW_FOV[ vi ] + up * ndc.y * VIEW_FOV[ vi ] );
	let floorY = -0.95 - SX_SEAT.y;
	let t = ( floorY - eye.y ) / min( dir.y, -1e-4 );
	let p = eye + dir * t;
	let n = vec3f( 0.0, 1.0, 0.0 );
	// the context ( uniform flow: the whole tile is the floor )
	var c: SurfCtx;
	c.p = p; c.n = n; c.uv = p.xz; c.t = vec3f( 1.0, 0.0, 0.0 ); c.b = vec3f( 0.0, 0.0, 1.0 );
	let pdx = dpdx( p ); let pdy = dpdy( p );
	c.duvdx = vec2f( pdx.x, pdx.z ); c.duvdy = vec2f( pdy.x, pdy.z );
	c.footprint = max( length( pdx ), length( pdy ) );
	c.variant = 0.0; c.hull = p + SX_SEAT; c.room = sxRoom( c.hull ); c.curv = 0.0;
	if ( ( dir.y > -0.002 || t > 60.0 ) && h.nanTest < 0.5 ) { return vec4f( 0.0, 0.0, 0.0, 1.0 ); }
	// the NaN sweep: every room, footprints from 0.05 mm to 1 m
	if ( h.nanTest > 0.5 ) {
		let fp = pow( 10.0, mix( -4.3, 0.0, lp.x ) );
		c.footprint = fp; c.duvdx = vec2f( fp, 0.0 ); c.duvdy = vec2f( 0.0, fp );
		c.room = floor( lp.y * 9.0 ) - 1.0;
		c.variant = select( 0.0, 1.0, fract( px.x * 0.5 ) > 0.4 );
	}
	let s = surf_deck( c );
	if ( bad( s.albedo.x ) || bad( s.albedo.y ) || bad( s.albedo.z ) || bad( s.rough ) || bad( s.metal ) || bad( s.ao ) || bad( s.nT.x ) || bad( s.nT.y ) || bad( s.nT.z ) || length( s.nT ) < 0.5 ) {
		return vec4f( 1.0, 0.0, 1.0, 1.0 );
	}
	if ( h.nanTest > 0.5 ) { return vec4f( 0.0, 1.0, 0.0, 1.0 ); }
	let nt = normalize( s.nT );
	let N = normalize( c.t * nt.x + c.b * nt.y + c.n * nt.z );
	let m = i32( h.mode );
	if ( m == 1 ) { return vec4f( pow( s.albedo * 2.5, vec3f( 1.0 / 2.2 ) ), 1.0 ); }
	if ( m == 2 ) { return vec4f( N * 0.5 + 0.5, 1.0 ); }
	if ( m == 3 ) { return vec4f( vec3f( s.rough ), 1.0 ); }
	if ( m == 4 ) { return vec4f( vec3f( s.ao ), 1.0 ); }
	if ( m == 5 ) { return vec4f( vec3f( s.metal ), 1.0 ); }
	let V = -dir;
	// a lamp circling the view's target, dipping from 1 m to 15 cm over the deck ( grazing light shows the relief )
	let tm = h.time;
	let lpos = at + vec3f( 0.9 * cos( tm * 0.7 ), 0.15 + 0.85 * ( 0.5 + 0.5 * sin( tm * 0.43 ) ), 0.9 * sin( tm * 0.7 ) );
	let Ld = lpos - p;
	let L = normalize( Ld );
	let I = vec3f( 1.0, 0.93, 0.82 ) * 1.6 / ( 0.05 + dot( Ld, Ld ) );
	let diffC = s.albedo * ( 1.0 - s.metal );
	let F0 = mix( vec3f( 0.04 ), s.albedo, s.metal );
	var col = diffC / 3.14159 * max( dot( N, L ), 0.0 ) * I + ggx( N, V, L, s.rough, F0 ) * I;
	let R = reflect( -V, N );
	let Fr = F0 + ( 1.0 - F0 ) * pow( 1.0 - max( dot( N, V ), 0.0 ), 5.0 ) * ( 1.0 - s.rough );
	col += env( R, s.rough ) * Fr * s.ao + diffC * vec3f( 0.05, 0.055, 0.06 ) * s.ao;
	col = col / ( 1.0 + col );
	return vec4f( pow( col, vec3f( 1.0 / 2.2 ) ), 1.0 );
}
fn fragment( in: FSIn ) -> vec4f { return shade( in.pos.xy + vec2f( h.jitter ) ); }
`;
const HARNESS = harness( deck.wgsl );
// the cost reference: a flat surface that still reads one map
const FLAT = /* wgsl */`fn surf_deck( c: SurfCtx ) -> Surf { var s = sxSurf(); s.albedo = vec3f( 0.1 + 0.01 * sxTexUV( t_deck_plate, c.uv, c, 0.5 ).x ); return s; }`;
const bindings = { h: { uniform: params } };
for ( const k in maps ) bindings[ k ] = { texture: maps[ k ] };
const screen = new FullscreenPass( { label: 'deck harness', colorFormats: [ GPU.format ], modules: [ surfaceCoreModule ], bindings, code: HARNESS } );
const off = new Texture( { label: 'deck harness off', width: W, height: H, format: 'rgba8unorm', usage: [ 'render', 'copySrc', 'sample' ] } );
const offPass = new FullscreenPass( { label: 'deck harness off', colorFormats: [ 'rgba8unorm' ], modules: [ surfaceCoreModule ], bindings, code: HARNESS } );
const flatPass = new FullscreenPass( { label: 'deck harness flat', colorFormats: [ 'rgba8unorm' ], modules: [ surfaceCoreModule ], bindings, code: harness( FLAT ) } );
// GPU time of N full-screen draws ( 1440 x 900, every pixel a floor sample except the horizon bands )
async function timeIt( pass, n = 120 ) {

	for ( let i = 0; i < 10; i ++ ) pass.render( { colorViews: [ off ], clear: [ 0, 0, 0, 1 ] } );
	GPU.submit(); await GPU.queue.onSubmittedWorkDone();
	const t = performance.now();
	for ( let i = 0; i < n; i ++ ) { pass.render( { colorViews: [ off ], clear: [ 0, 0, 0, 1 ] } ); if ( i % 10 === 9 ) GPU.submit(); }
	GPU.submit(); await GPU.queue.onSubmittedWorkDone();
	return ( performance.now() - t ) / n;

}

const fixed = Q.has( 't' ) ? Number( Q.get( 't' ) ) : null;
function frame( now ) {

	P.time = fixed ?? now / 1000;
	if ( Q.has( 'nan' ) ) P.nanTest = 1;
	screen.render( { colorViews: [ GPU.context.getCurrentTexture().createView() ], clear: [ 0, 0, 0, 1 ] } );
	GPU.submit();
	if ( ! window.__stop ) requestAnimationFrame( frame );

}

// ---- checks
try {

	// determinism: bake every map again, byte compare
	let same = true;
	for ( const m of deck.maps ) {

		const a = await readback( maps[ `t_deck_${ m.label }` ], m.width, m.height );
		const b = await readback( bakeMap( m ), m.width, m.height );
		let diff = 0;
		for ( let i = 0; i < a.length; i ++ ) if ( a[ i ] !== b[ i ] ) diff ++;
		if ( diff ) same = false;
		// seamless: the left and right columns, the top and bottom rows, differ like any neighbours
		let edge = 0, inner = 0;
		for ( let y = 0; y < m.height; y ++ ) for ( let ch = 0; ch < 3; ch ++ ) {

			edge += Math.abs( a[ ( y * m.width + m.width - 1 ) * 4 + ch ] - a[ ( y * m.width ) * 4 + ch ] );
			inner += Math.abs( a[ ( y * m.width + 10 ) * 4 + ch ] - a[ ( y * m.width + 11 ) * 4 + ch ] );

		}
		check( `deck ${ m.label } tiles seamlessly`, edge < inner * 2.0 + m.height, `wrap ${ ( edge / m.height ).toFixed( 2 ) } vs inner ${ ( inner / m.height ).toFixed( 2 ) } per row` );

	}
	check( 'deck bake is deterministic', same, deck.maps.map( ( m ) => m.label ).join( ', ' ) );
	check( 'deck maps within 24 MiB', bytes <= 24 * 1048576, `${ ( bytes / 1048576 ).toFixed( 2 ) } MiB with mips, bake ${ bakeMs.toFixed( 1 ) } ms` );
	// no NaN / Inf, every room and footprint
	P.nanTest = 1;
	offPass.render( { colorViews: [ off ], clear: [ 0, 0, 0, 1 ] } );
	let px = await readback( off, W, H );
	let badN = 0, okN = 0;
	for ( let i = 0; i < px.length; i += 4 ) { if ( px[ i ] > 200 && px[ i + 2 ] > 200 ) badN ++; else if ( px[ i + 1 ] > 200 ) okN ++; }
	check( 'surf_deck is finite over rooms and footprints', badN === 0 && okN > W * H * 0.9, `${ badN } bad of ${ okN + badN }` );
	P.nanTest = 0;
	// filtering: half-pixel camera jitter on the lit views; the far aisle must stay calm ( no sparkle or moire )
	P.time = 1.3;
	const shots = [];
	for ( const j of [ 0, 0.5 ] ) {

		P.jitter = j;
		offPass.render( { colorViews: [ off ], clear: [ 0, 0, 0, 1 ] } );
		shots.push( await readback( off, W, H ) );

	}
	P.jitter = 0;
	const region = ( x0, y0, x1, y1 ) => {

		let d = 0, n = 0, bad = 0;
		for ( let y = y0; y < y1; y ++ ) for ( let x = x0; x < x1; x ++ ) {

			const i = ( y * W + x ) * 4;
			const l0 = shots[ 0 ][ i ] + shots[ 0 ][ i + 1 ] + shots[ 0 ][ i + 2 ];
			const l1 = shots[ 1 ][ i ] + shots[ 1 ][ i + 1 ] + shots[ 1 ][ i + 2 ];
			d += Math.abs( l0 - l1 ) / 3; n ++;
			if ( Math.abs( l0 - l1 ) / 3 > 40 ) bad ++;

		}
		return { mean: d / n, bad: bad / n };

	};
	// far half of the aisle tile ( above its middle, below the horizon band ) and the standing corridor
	const far = region( 980, 470, 1430, 640 );
	const cor = region( 10, 10, 470, 440 );
	check( 'far deck is filtered ( jitter changes little )', far.mean < 4 && far.bad < 0.004, `mean ${ far.mean.toFixed( 2 ) }/255, ${ ( far.bad * 100 ).toFixed( 2 ) }% jumps` );
	check( 'standing corridor is filtered', cor.mean < 5 && cor.bad < 0.006, `mean ${ cor.mean.toFixed( 2 ) }/255, ${ ( cor.bad * 100 ).toFixed( 2 ) }% jumps` );

	// cost: surf_deck against a flat surface, per full-screen floor ( the app shades only the floor's share of a frame )
	const a = await timeIt( offPass ), b = await timeIt( flatPass ), a2 = await timeIt( offPass ), b2 = await timeIt( flatPass );
	const cost = Math.min( a, a2 ) - Math.min( b, b2 );
	check( 'surf_deck cost per full-screen floor', cost < 1.5, `${ cost.toFixed( 3 ) } ms at 1440x900 ( deck ${ Math.min( a, a2 ).toFixed( 3 ) } ms, flat ${ Math.min( b, b2 ).toFixed( 3 ) } ms )` );

} catch ( e ) {

	check( 'harness ran', false, e.message );

}

window.__result = { checks };
requestAnimationFrame( frame );
