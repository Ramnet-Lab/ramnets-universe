import { Material } from '../engine/render/Material.js';
import { ShaderModule } from '../engine/gpu/Shader.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { Color, Vector4 } from '../engine/math/index.js';
import { WINDOW, WIND_R, MARS } from './layout.js';
import { interiorLightingModule } from '../ship/ShipInteriorLighting.js';
import { surfaceCoreModule, surfKindModule, surfTextures, PATH_GAIN, SURF_DEBUG } from '../ship/interior/surface.js';

// Cockpit-only materials (Tidewater PBR surface snippets, like src/ship/ShipMaterials.js). Everything reads the
// ship-space position `vL` (metres, the eye is the origin) so patterns stay glued to the cabin.
//
// Lighting: the engine's key light is the accretion disk ( frame.sunDir / sunColor ). The cabin is lit only where
// the ray toward the disk passes through the windshield, so `cpSun` ( set by each surface, read by the engine's
// materialSunModulation hook ) multiplies the key light by a soft windshield-opening test: the frame and the roof
// shadow the interior, the disk shows up as a warm rim on whatever faces the glass. The engine's shadow maps are
// not used ( receiveShadows false ): their cascades are sized for the 18 m craft, not a 3 m cabin.

const f = ( x ) => x.toFixed( 5 );
const v3 = ( v ) => `vec3f( ${ f( v.x ) }, ${ f( v.y ) }, ${ f( v.z ) } )`;

// half-plane distance ( degrees ) outside the windshield polygon, unrolled
function windowEdges() {

	const n = WINDOW.length;
	let s = '';
	for ( let i = 0; i < n; i ++ ) {

		const a = WINDOW[ i ].p, b = WINDOW[ ( i + 1 ) % n ].p;
		const tx = b[ 0 ] - a[ 0 ], ty = b[ 1 ] - a[ 1 ], l = Math.hypot( tx, ty );
		const nx = ty / l, ny = - tx / l, c = nx * a[ 0 ] + ny * a[ 1 ];
		s += `\td = max( d, ${ f( nx ) } * a.x + ${ f( ny ) } * a.y - ${ f( c ) } );\n`;

	}

	return s;

}

const cabinModule = new ShaderModule( {
	name: 'cockpitCabin',
	deps: [ commonModule ],
	code: /* wgsl */`
var<private> cpSun: f32 = 1.0;
fn materialSunModulation( P: vec3f, N: vec3f ) -> vec3f { return vec3f( cpSun ); }
fn cpRot( m: mat4x4f ) -> mat3x3f {
	return mat3x3f( normalize( m[ 0 ].xyz ), normalize( m[ 1 ].xyz ), normalize( m[ 2 ].xyz ) );
}
// signed distance ( degrees, > 0 outside ) of ( yaw, elevation ) from the windshield opening
fn cpWindowSd( a: vec2f ) -> f32 {
	var d = -1e6;
${ windowEdges() }	return d;
}
fn cpAngles( h: vec3f ) -> vec2f {
	return vec2f( degrees( atan2( h.x, -h.z ) ), degrees( asin( clamp( h.y / max( length( h ), 1e-4 ), -1.0, 1.0 ) ) ) );
}
// how much of the key light at ship-space point q arrives through the glass ( the sphere of the windshield around the eye )
fn cpSunVis( q: vec3f, L: vec3f ) -> f32 {
	let b = dot( q, L );
	let c = dot( q, q ) - ${ f( WIND_R * WIND_R ) };
	let t = -b + sqrt( max( b * b - c, 0.0 ) );
	return 1.0 - smoothstep( -1.2, 4.5, cpWindowSd( cpAngles( q + L * t ) ) );
}
// the window as seen in a mirror: what a ship-space direction R reflects when it leaves through the glass
fn cpWindowEnv( R: vec3f, L: vec3f ) -> vec3f {
	let inside = 1.0 - smoothstep( -2.0, 6.0, cpWindowSd( cpAngles( R ) ) );
	let lobe = exp( ( dot( R, L ) - 1.0 ) / 0.35 );
	let band = exp( - R.y * R.y / 0.02 ) * exp( ( dot( normalize( R.xz + vec2f( 1e-4 ) ), normalize( L.xz + vec2f( 1e-4 ) ) ) - 1.0 ) / 0.5 );
	let warm = frame.sunColor * ( 0.06 * lobe + 0.05 * band );
	return inside * ( vec3f( 0.012, 0.014, 0.02 ) + warm );
}
// distance ( degrees ) of ( yaw, elevation ) from the nearest corner of the windshield polygon
fn cpCornerD( a: vec2f ) -> f32 {
	var d = 1e6;
${ WINDOW.map( ( w ) => `	d = min( d, length( a - vec2f( ${ f( w.p[ 0 ] ) }, ${ f( w.p[ 1 ] ) } ) ) );
` ).join( '' ) }	return d;
}
fn cpHash( p: vec3f ) -> f32 { return fract( sin( dot( p, vec3f( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
`,
} );

const VERT = 'o.vL = v.position; o.vLN = v.normal;';
const VARY = { vL: 'vec3f', vLN: 'vec3f' };
const rgb = ( r, g, b ) => new Color().setRGB( r, g, b );

// the shared prologue of the lit materials: position, ship-space normal, rotation, key light through the window
const PRE = /* wgsl */`
	let p = in.vs.vL;
	let ln = normalize( in.vs.vLN );
	let rot = cpRot( draw.model );
	let Ls = normalize( transpose( rot ) * frame.sunDir );
	cpSun = cpSunVis( p, Ls );
	let winEye = cpSunVis( vec3f( 0.0 ), Ls );
`;

// closing: a small warm bounce of the disk light ( there is no radiosity ). The screens, strips and lamps light the
// surface through the engine's local-lights hook ( src/cockpit/CabinLights.js ).
// glow: unused ( the screens' light was faked here before CabinLights ), bounce: warm bounce of the disk light, amb: ambient radiance as a multiple of the
// albedo ( the dim cool fill of the cabin ), metal: WGSL expression for the metalness the surface set ( bounce and
// ambient are diffuse ), sheen: gain of the mirror image of the window, wrap: wrapped diffuse of the disk light ( rim )
const post = ( glow, bounce, amb, metal = '0.0', sheen = 1.0, wrap = 0.1 ) => /* wgsl */`
	let dif = 1.0 - ( ${ metal } );
	let wr = pow( sat( dot( ln, Ls ) * 0.5 + 0.5 ), 2.0 );
	s.emissive += dif * alb * ( frame.sunColor * ( ${ f( bounce ) } * winEye * ( 0.55 + 0.45 * ln.z ) + ${ f( wrap ) } * wr * cpSun ) + vec3f( 0.92, 1.0, 1.14 ) * ${ f( amb ) } * ( 0.55 + 0.45 * ln.y ) );
	{
		let ndv = sat( dot( s.normal, in.V ) );
		let fr = 0.04 + 0.96 * pow( 1.0 - ndv, 5.0 );
		let Rm = normalize( transpose( rot ) * reflect( -in.V, s.normal ) );
		s.emissive += cpWindowEnv( Rm, Ls ) * fr * ( 1.0 - 0.6 * s.roughness ) * ( ${ typeof sheen === 'number' ? f( sheen ) : sheen } );
	}
`;

function lit( name, o ) {

	return new Material( {
		name, modules: [ cabinModule ], varyings: VARY, vertex: VERT, vertexColors: true, receiveShadows: false,
		// Match the cabin's dark adaptation while the opening lifts the galaxy exposure.
		output: 'r.color = vec4f(r.color.rgb / max(1.0, frame.exposure * frame.exposure), r.color.a);',
		defines: { MATERIAL_SUN_MODULATION: 1 }, ...o,
	} );

}

// Matte anti-glare dash: albedo #141518 .. #1d1e21 with a fine woven grain ( real scale, no low-frequency blotches ),
// a satin trim variant ( r = 1 ) that catches the disk light, a steel knob variant ( r = 2 ), the floor ( r = 3 ) and
// the seat's dark upholstery ( r = 4 ).
export function dashMaterial() {

	return lit( 'cockpit dash', {
		roughness: 0.75, metalness: 0,
		modules: [ cabinModule, surfaceCoreModule, surfKindModule( 'console' ), surfKindModule( 'deck' ) ],
		textures: { ...surfTextures( 'console' ), ...surfTextures( 'deck' ) },
		surface: PRE + /* wgsl */`
	cpSun *= 0.18; // shaded helm and chair, with practical/screen bounce retained
	// the look comes from the surface modules ( src/ship/interior/surface.js ): the floor ( r = 3 ) is deck 1, the rest console
	let variant = in.color.r;
	let isTrim = step( 0.5, variant ) * step( variant, 1.5 );
	let isFloor = step( 2.5, variant ) * step( variant, 3.5 );
	let isSeat = step( 3.5, variant ) * step( variant, 4.5 );
	let isPanel = step( 4.5, variant ) * step( variant, 5.5 );
	let isMetal = step( 5.5, variant );
	let c = sxPanel( sxCtx( p, ln, select( variant, 1.0, isFloor > 0.5 ) ), vec4f( in.uv, in.color.g, in.color.b ) ); // panel: face coords from CockpitBuild
	var sf: Surf;
	var kindId = 3;
	if ( isFloor > 0.5 ) { sf = surf_deck( c ); kindId = 1; } else { sf = surf_console( c ); }
	let N = sxNormal( c, sf );
	let metal = sat( sf.metal );
	let alb = sf.albedo * ${ PATH_GAIN.dash.toFixed( 4 ) } * sat( sf.ao );
	s.normal = rot * N;
	s.albedo = alb;
	s.roughness = clamp( sf.rough, 0.04, 1.0 );
	s.metalness = metal;
	s.ao = sat( sf.ao );
	s.emissive = vec3f( 0.0 );
` + post( 8, 0.06, 0.8, 'metal', '1.0 - 0.9 * isSeat - 0.6 * isPanel - 0.75 * isMetal', 0.1 ) + /* wgsl */`
	// the lip and the seat edge catch the disk light: a warm grazing rim where the window sees them
	let rimT = ( isTrim + 0.15 * isSeat ) * cpSun * pow( sat( dot( ln, Ls ) ), 1.5 );
	let grazing = pow( 1.0 - sat( dot( s.normal, in.V ) ), 2.0 );
	s.emissive += frame.sunColor * rimT * ( 0.12 + 0.5 * grazing );
	${ SURF_DEBUG ? `{ let dbg = sxDebug( ${ SURF_DEBUG }, c, sf, N, kindId ); if ( dbg.x >= 0.0 ) { s.albedo = vec3f( 0.0 ); s.emissive = dbg * 0.35; } }` : '' }
`,
		defines: { MATERIAL_SUN_MODULATION: 1 },
	} );

}

// Windshield frame: satin painted metal, #45433c on the outer band, #24231f on the inner lip ( r = 1 ), bolt heads
// ( r = 2 ). Only a faint, fine edge wear on the corners and around the bolts, no blotches.
export function frameMaterial() {

	return lit( 'cockpit frame', {
		roughness: 0.5, metalness: 0,
		surface: PRE + /* wgsl */`
	let variant = in.color.r;
	let across = in.uv.y;
	let fine = mx_noise_float3( p * 900.0 );
	let fine2 = mx_noise_float3( p * 300.0 + 7.0 );
	let isLip = step( 0.5, variant ) * step( variant, 1.5 );
	let isBolt = step( 1.5, variant );
	let edge = 1.0 - smoothstep( 0.0, 0.12, min( across, 1.0 - across ) );
	let corner = 1.0 - smoothstep( 5.0, 14.0, cpCornerD( cpAngles( p ) ) );
	let wear = sat( ( fine2 * 0.5 + 0.5 ) * 1.4 - 0.55 ) * edge * corner * ( 1.0 - isBolt );
	var alb = vec3f( 0.0595, 0.0561, 0.0452 ) * ( 0.96 + 0.06 * fine );
	alb = mix( alb, vec3f( 0.0176, 0.0168, 0.0137 ), isLip );
	alb = mix( alb, vec3f( 0.2, 0.195, 0.19 ), wear * 0.55 );
	alb = mix( alb, vec3f( 0.2, 0.195, 0.19 ) * ( 0.8 + 0.3 * fine ), isBolt );
	var rough = 0.66 + 0.05 * fine;
	rough = mix( rough, 0.38 + 0.1 * fine, max( wear, isBolt ) );
	let metal = max( wear * 0.6, isBolt * 0.85 );
	let nl = normalize( ln + vec3f( fine, mx_noise_float3( p * 900.0 + 5.0 ), mx_noise_float3( p * 900.0 + 2.0 ) ) * 0.02 );
	s.normal = rot * nl;
	s.albedo = alb;
	s.roughness = clamp( rough, 0.2, 1.0 );
	s.metalness = metal;
	s.envIntensity = 0.1;
	s.emissive = vec3f( 0.0 );
` + post( 30, 0.2, 5.0, 'metal', 0.1, 0.03 ),
		defines: { MATERIAL_SUN_MODULATION: 1 },
	} );

}

// Quilted insulation on the cabin shell: soft padded diamonds in warm off-white to tan fabric laid out in metres on the
// shell. The pillow height drives a soft normal, the seams are stitched ( dark groove, pale thread dashes ), the cloth
// has a fine weave and a velvet rim. No low-frequency noise.
export function quiltMaterial() {

	return lit( 'cockpit quilt', {
		roughness: 0.9, metalness: 0,
		surface: PRE + /* wgsl */`
	let Rd = max( length( p ), 0.5 );
	let d = p / Rd;
	let th = atan2( d.x, -d.z );
	let ph = asin( clamp( d.y, -1.0, 1.0 ) );
	let mu = th * Rd * 0.55;
	let mv = ph * Rd;
	let cell = 0.36;
	let amp = 0.085;
	let h0 = cpQuilt( mu, mv, cell );
	let e = 0.008;
	let hx = ( cpQuilt( mu + e, mv, cell ) - h0 ) / e;
	let hy = ( cpQuilt( mu, mv + e, cell ) - h0 ) / e;
	let te = vec3f( cos( th ), 0.0, sin( th ) );
	let tn = vec3f( - sin( ph ) * sin( th ), cos( ph ), sin( ph ) * cos( th ) );
	let weave = sin( p.x * 1800.0 + p.z * 900.0 ) * sin( p.y * 1800.0 - p.z * 900.0 );
	let fine = mx_noise_float3( p * 700.0 );
	let nl = normalize( ln - amp * ( hx * te * 0.55 + hy * tn ) + vec3f( weave, fine, weave * fine ) * 0.012 );
	let top = smoothstep( 0.0, 0.55, h0 );
	let st = cpStitch( mu, mv, cell );
	var alb = vec3f( 0.40, 0.355, 0.265 ) * ( 0.88 + 0.12 * top ) * ( 0.96 + 0.04 * weave );
	alb = mix( alb, vec3f( 0.5, 0.45, 0.34 ), st * 0.8 );
	alb *= 1.0 - 0.4 * ( 1.0 - top ) * ( 1.0 - st );
	s.normal = rot * nl;
	s.albedo = alb;
	s.roughness = 0.9;
	s.metalness = 0.0;
	s.ao = mix( 0.2, 1.0, top );
	s.emissive = vec3f( 0.0 );
` + post( 6, 0.5, 5.0, '0.0', 0.0, 0.9 ) + /* wgsl */`
	// velvet: fabric brightens at grazing angles
	let vel = pow( 1.0 - sat( dot( s.normal, in.V ) ), 3.0 );
	s.emissive += alb * ( vec3f( 0.92, 1.0, 1.14 ) * 0.35 + frame.sunColor * 0.6 * cpSun ) * vel * 0.5;
`,
		modules: [ cabinModule, quiltModule ],
		defines: { MATERIAL_SUN_MODULATION: 1 },
	} );

}

const quiltModule = new ShaderModule( {
	name: 'cockpitQuilt',
	deps: [ commonModule ],
	code: /* wgsl */`
// diamond pillow height 0 .. 1 over metric coordinates ( mu, mv ), seams where the lattice lines are
fn cpQuilt( mu: f32, mv: f32, cell: f32 ) -> f32 {
	let a = ( mu + mv ) / ( cell * 1.41421 );
	let b = ( mu - mv ) / ( cell * 1.41421 );
	let sa = sin( PI * fract( a ) );
	let sb = sin( PI * fract( b ) );
	return sqrt( max( sa * sb, 0.0 ) );
}
// stitching along the seams: pale thread dashes ( 0 .. 1 ) on both lattice directions
fn cpStitch( mu: f32, mv: f32, cell: f32 ) -> f32 {
	let a = ( mu + mv ) / ( cell * 1.41421 );
	let b = ( mu - mv ) / ( cell * 1.41421 );
	let da = min( fract( a ), 1.0 - fract( a ) );
	let db = min( fract( b ), 1.0 - fract( b ) );
	let lineA = 1.0 - smoothstep( 0.008, 0.016, abs( da - 0.045 ) );
	let lineB = 1.0 - smoothstep( 0.008, 0.016, abs( db - 0.045 ) );
	let dashA = step( 0.5, fract( b * 7.0 ) );
	let dashB = step( 0.5, fract( a * 7.0 ) );
	return max( lineA * dashA, lineB * dashB );
}
`,
} );

// Brushed aluminium slabs ( Mars ): metallic, roughness ~0.35 with vertical streak variation, horizontal panel
// joints, louvred grilles on the two outer slabs, anodised dark side and back faces. Laid out in the robot's own
// frame ( lx across, ly up from the floor ). He walks ( src/mars/MarsBody.js ): the slabs keep their docked-pose vertices and
// the mesh carries them, so the pattern stays on the metal; the window's sun and mirror image are looked up where he stands,
// mat.marsBody = ( x, z of his centre on the floor, yaw from the docked pose, 0 ) ( Cockpit._marsFrame ).
export function marsMaterial() {

	return lit( 'mars aluminium', {
		roughness: 0.35, metalness: 1, modules: [ cabinModule, marsModule ],
		uniforms: { marsBody: [ 'vec4f', new Vector4( MARS.base.x, MARS.base.z, 0, 0 ) ] },
		surface: PRE + /* wgsl */`
	// the docked pose to where he stands: a turn about y by mat.marsBody.z and the move of his centre
	let bc = cos( mat.marsBody.z );
	let bs = sin( mat.marsBody.z );
	let qd = p - MARS_O;
	let pS = vec3f( mat.marsBody.x + bc * qd.x + bs * qd.z, p.y, mat.marsBody.y - bs * qd.x + bc * qd.z );
	let LsS = vec3f( bc * Ls.x + bs * Ls.z, Ls.y, - bs * Ls.x + bc * Ls.z );
	cpSun = cpSunVis( pS, LsS );
	let q = p - MARS_O;
	let lx = dot( q, MARS_R );
	let ly = p.y - MARS_O.y;
	let vt = 1.0 - ly / MARS_H;
	let ff = smoothstep( 0.8, 0.95, dot( ln, MARS_N ) );
	let top = smoothstep( 0.8, 0.95, ln.y );
	let aluMask = max( ff, top );
	let sl = clamp( floor( ( lx + 2.0 * MARS_P ) / MARS_P ), 0.0, 3.0 );
	let su = ( lx + 2.0 * MARS_P - sl * MARS_P ) / MARS_SLAB;
	let outer = step( sl, 0.5 ) + step( 2.5, sl );

	let streak = mx_noise_float3( vec3f( lx * 1100.0, ly * 2.0, sl * 11.0 ) );
	let fine = mx_noise_float3( vec3f( lx * 1300.0, ly * 6.0, 3.0 ) );
	let blotch = mx_fractal_noise_float3( vec3f( lx * 5.0, ly * 1.2, sl * 3.0 ), 3, 2.0, 0.5 );
	let grime = mx_fractal_noise_float3( vec3f( lx * 14.0, ly * 0.8, 9.0 + sl ), 3, 2.0, 0.5 );

	let joint = marsJoint( vt, su, sl );
	// louvred grille on the outer slabs
	let inGrille = outer * step( 0.235, vt ) * ( 1.0 - step( 0.52, vt ) ) * step( 0.1, su ) * ( 1.0 - step( 0.9, su ) );
	let gy = fract( ly / 0.0125 );
	let slot = ( smoothstep( 0.28, 0.4, gy ) * ( 1.0 - smoothstep( 0.6, 0.72, gy ) ) ) * inGrille;
	let louverTilt = ( smoothstep( 0.0, 0.28, gy ) - smoothstep( 0.72, 1.0, gy ) ) * inGrille;

	var alb = vec3f( 0.24, 0.3, 0.33 ) * ( 0.95 + 0.022 * streak + 0.012 * fine ) * ( 0.92 + 0.12 * blotch ) * ( 1.0 - 0.18 * sat( grime + 0.2 ) );
	alb = mix( vec3f( 0.025, 0.026, 0.03 ), alb, aluMask );
	alb *= 1.0 - 0.9 * joint * ff;
	alb = mix( alb, vec3f( 0.004, 0.0045, 0.006 ), slot );
	var rough = clamp( 0.33 + 0.05 * streak + 0.03 * fine + 0.12 * ( 0.5 + 0.5 * blotch ), 0.2, 0.7 );
	rough = mix( 0.55, rough, aluMask );
	rough = mix( rough, 0.8, max( joint * ff, slot ) );
	let metal = mix( 0.6, 1.0, aluMask ) * ( 1.0 - 0.7 * max( joint * ff, slot ) );

	// brushing: the grooves run vertically, so the normal wobbles across; joints and louvres tilt it up and down
	var nl = ln + MARS_R * ( streak * 0.012 + fine * 0.01 ) * aluMask;
	nl += vec3f( 0.0, 1.0, 0.0 ) * ( louverTilt * 0.5 - joint * ff * 0.2 );
	nl = normalize( nl );
	let nw = rot * nl;
	s.normal = nw;
	s.albedo = alb;
	s.roughness = rough;
	s.metalness = metal;
	// the cabin has no radiosity: give the metal a mirror image of the window so it reads as polished alloy
	let Rl = normalize( transpose( rot ) * reflect( -in.V, nw ) );
	let Rs = vec3f( bc * Rl.x + bs * Rl.z, Rl.y, - bs * Rl.x + bc * Rl.z );
	s.emissive = alb * metal * cpWindowEnv( Rs, LsS ) * 0.9 * ( 1.0 - slot ) + alb * ( 0.055 + 0.008 * streak ) * ( 1.2 - 0.5 * vt ) * ( 1.0 - slot );
` + post( 0.0, 0.0, 0.0, 'metal', 0.0, 0.6 ),
		defines: { MATERIAL_SUN_MODULATION: 1 },
	} );

}

// TARS from public/tars/tars.glb ( ghzgod's material ): the baked base colour, normal and ORM maps ( or the glTF factors when a map is
// missing ), lit like the rest of the cabin, tars_metal as polished dark steel under a small stand-in studio. in.uv is the glTF uv. The
// parts are baked in the docked pose and carried by their meshes ( src/cockpit/TarsRig.js ), so, as on marsMaterial, the window's sun
// is looked up where he stands: mat.marsBody = ( x, z of his centre on the floor, yaw from the docked pose, 0 ), dock: his docked base.
export function tarsGlbMaterial( { base, nrm, orm, color, rough, metal, name, dock = MARS.base } ) {

	const textures = {};
	if ( base ) textures.tgBase = base;
	if ( nrm ) textures.tgNrm = nrm;
	if ( orm ) textures.tgOrm = orm;
	const col = ( color || [ 0.8, 0.8, 0.8 ] ).slice( 0, 3 ).map( ( x ) => Math.pow( x, 2.2 ) );
	const steel = name === 'tars_metal';
	return new Material( {
		name: 'tars ' + ( name || 'model' ), modules: [ cabinModule, marsModule ], varyings: VARY, vertex: VERT, receiveShadows: false,
		textures, defines: { MATERIAL_SUN_MODULATION: 1 },
		uniforms: { marsBody: [ 'vec4f', new Vector4( dock.x, dock.z, 0, 0 ) ] },
		surface: PRE + /* wgsl */`
	let bc = cos( mat.marsBody.z );
	let bs = sin( mat.marsBody.z );
	let qd = p - vec3f( ${ f( dock.x ) }, ${ f( dock.y ) }, ${ f( dock.z ) } );
	cpSun = cpSunVis( vec3f( mat.marsBody.x + bc * qd.x + bs * qd.z, p.y, mat.marsBody.y - bs * qd.x + bc * qd.z ), vec3f( bc * Ls.x + bs * Ls.z, Ls.y, - bs * Ls.x + bc * Ls.z ) );
	var alb = vec3f( ${ col.map( f ).join( ', ' ) } );
	var rough = ${ f( rough ?? 0.5 ) };
	var metal = ${ f( metal ?? 0 ) };
	var ao = 1.0;
	${ base ? 'alb = textureSample( tgBase, smpAnisoRepeat, in.uv ).rgb;' : '' }
	${ orm ? 'let o = textureSample( tgOrm, smpAnisoRepeat, in.uv ).rgb; ao = o.r; rough = o.g; metal = o.b;' : '' }
	${ steel ? 'alb = alb * 0.22; rough = min( rough, 0.2 );' : '' }
	var nl = ln;
	${ nrm ? `{
		let dp1 = dpdx( p ); let dp2 = dpdy( p ); let du1 = dpdx( in.uv ); let du2 = dpdy( in.uv );
		let dp2p = cross( dp2, ln ); let dp1p = cross( ln, dp1 );
		let T = dp2p * du1.x + dp1p * du2.x; let B = dp2p * du1.y + dp1p * du2.y;
		let inv = inverseSqrt( max( max( dot( T, T ), dot( B, B ) ), 1e-12 ) );
		let tn = textureSample( tgNrm, smpAnisoRepeat, in.uv ).xyz * 2.0 - 1.0;
		nl = normalize( T * inv * tn.x + B * inv * tn.y + ln * tn.z );
	}` : '' }
	s.normal = normalize( rot * nl );
	s.albedo = alb;
	s.roughness = clamp( rough, 0.2, 1.0 );
	// the cabin has no environment to mirror, so a full metal would render black: brushed metal reads as part diffuse
	let mt = metal * ${ steel ? '0.0' : '0.45' };
	s.metalness = mt;
	s.ao = ao;
	s.emissive = vec3f( 0.0 );
` + post( 0.9, 0.3, 0.8, 'mt', 0.35, 0.3 ) + ( steel ? /* wgsl */`
	// polished steel: there is no environment map in the cabin, so a small studio stands in for one ( a soft overhead panel, a warm
	// side card and a dark floor ), smeared along the brushing in horizontal streaks
	{
		let Rw = normalize( transpose( rot ) * reflect( -in.V, s.normal ) );
		let streak = mx_noise_float3( vec3f( p.x * 3.0, p.y * 520.0, p.z * 3.0 ) );
		let top = smoothstep( -0.1, 0.85, Rw.y );
		let card = exp( - pow( ( Rw.x - 0.5 ) / 0.5, 2.0 ) ) * exp( - pow( ( Rw.y - 0.2 ) / 0.45, 2.0 ) ) * 0.7;
		let env = mix( vec3f( 0.07, 0.072, 0.078 ), vec3f( 0.95, 0.96, 0.98 ), top ) + vec3f( 1.0, 0.88, 0.7 ) * card;
		s.emissive += env * vec3f( 0.05, 0.052, 0.055 ) * ( 0.55 + 0.35 * streak ) * ( 0.9 + 0.1 * rough );
		s.emissive += alb * 0.04;
	}
` : '' ),
	} );

}

const marsModule = new ShaderModule( {
	name: 'cockpitMars',
	deps: [ commonModule ],
	code: /* wgsl */`
const MARS_O: vec3f = ${ v3( MARS.base ) };
const MARS_R: vec3f = ${ v3( MARS.right ) };
const MARS_N: vec3f = ${ v3( MARS.normal ) };
const MARS_H: f32 = ${ f( MARS.h ) };
const MARS_SLAB: f32 = ${ f( MARS.slab ) };
const MARS_P: f32 = ${ f( MARS.pitch ) };
fn marsLine( x: f32, j: f32 ) -> f32 { return 1.0 - smoothstep( 0.0007, 0.0017, abs( x - j ) * MARS_H ); }
// panel joints ( 1 in a joint ): horizontal across the front, vertical splits in the lower half of the outer slabs
fn marsJoint( vt: f32, su: f32, sl: f32 ) -> f32 {
	var m = 0.0;
	m = max( m, marsLine( vt, 0.045 ) );
	m = max( m, marsLine( vt, 0.165 ) );
	m = max( m, marsLine( vt, 0.355 ) );
	m = max( m, marsLine( vt, 0.545 ) );
	m = max( m, marsLine( vt, 0.64 ) );
	m = max( m, marsLine( vt, 0.655 ) );
	m = max( m, marsLine( vt, 0.93 ) );
	let outer = step( sl, 0.5 ) + step( 2.5, sl );
	let lowerHalf = step( 0.655, vt );
	let vs = 1.0 - smoothstep( 0.0007, 0.0017, abs( su - 0.5 ) * MARS_SLAB );
	m = max( m, vs * outer * lowerHalf );
	return m;
}
`,
} );

// Amber indicator lamps: emissive, r brightness, g phase, b = 1 blinks slowly.
export function lampMaterial() {

	return new Material( {
		name: 'cockpit lamps', modules: [ cabinModule ], varyings: VARY, vertex: VERT, vertexColors: true, lit: false, receiveShadows: false,
		surface: /* wgsl */`
	let on = in.color.r;
	let blink = in.color.b;
	let pulse = mix( 1.0, 0.25 + 0.75 * smoothstep( -0.2, 0.3, sin( frame.time * 2.2 + in.color.g ) ), blink );
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 1.0, 0.44, 0.055 ) * ( 0.12 + 2.6 * on * on ) * pulse;
`,
	} );

}

// An emissive screen quad: a canvas texture, unlit, plus a slight glass reflection. `seam` > 0 draws the 4 mm gap
// between Mars' two middle slabs ( the quad spans both ).
export function screenMaterial( name, texture, { seam = 0, width = 1 } = {} ) {

	return new Material( {
		name: 'cockpit screen ' + name, modules: [ cabinModule ], varyings: VARY, vertex: VERT, lit: false, receiveShadows: false,
		textures: { cpScreenTex: texture },
		uniforms: { gain: [ 'f32', 1.35 ] },
		// flags the screen to the temporal upscale ( velocity z ): its lettering changes in place, so it keeps little history
		output: 'r.velocity.z = 1.0;',
		surface: /* wgsl */`
	let t = textureSample( cpScreenTex, smpAnisoClamp, in.uv );
	var e = t.rgb * t.a * mat.gain;
	let ndv = sat( dot( in.N, in.V ) );
	let fres = pow( 1.0 - ndv, 4.0 );
	// glass: a soft diagonal sheen and a fresnel rim, plus a little of the cabin's dark reflected on top
	let sweep = smoothstep( 0.0, 0.35, in.uv.x * 0.8 - in.uv.y * 0.55 + 0.25 ) * ( 1.0 - smoothstep( 0.35, 0.8, in.uv.x * 0.8 - in.uv.y * 0.55 + 0.25 ) );
	e = e * ( 1.0 - 0.04 ) + vec3f( 0.55, 0.62, 0.75 ) * ( 0.006 + 0.012 * sweep + 0.12 * fres );
	${ seam > 0 ? `let sd = abs( in.uv.x - 0.5 ) * ${ f( width ) }; e = mix( e, vec3f( 0.0 ), 1.0 - smoothstep( ${ f( seam / 2 ) }, ${ f( seam / 2 + 0.0008 ) }, sd ) );` : '' }
	s.albedo = vec3f( 0.0 );
	s.emissive = e / max(1.0, frame.exposure);
`,
	} );

}

// The lettering on Mars' second slab: amber paint, alpha cut from a baked canvas ( not emissive ).
export function letterMaterial( texture ) {

	return new Material( {
		name: 'mars lettering', modules: [ cabinModule, marsModule ], varyings: VARY, vertex: VERT, vertexColors: true, receiveShadows: false,
		defines: { MATERIAL_SUN_MODULATION: 1 },
		textures: { cpLetterTex: texture }, roughness: 0.55, metalness: 0, alphaTest: 0.5, depthBias: 2, depthBiasSlopeScale: 1,
		surface: PRE + /* wgsl */`
	let t = textureSample( cpLetterTex, smpAnisoClamp, in.uv );
	let fine = mx_noise_float3( p * 400.0 );
	let wear = mx_fractal_noise_float3( p * 30.0, 3, 2.0, 0.5 );
	let alb = vec3f( 0.55, 0.22, 0.012 ) * ( 0.8 + 0.25 * fine ) * ( 1.0 - 0.3 * sat( wear * 1.5 ) );
	s.albedo = alb;
	s.alpha = t.a;
	s.roughness = 0.55;
	s.metalness = 0.0;
	s.normal = rot * ln;
	s.emissive = vec3f( 0.0 );
` + post( 0.0, 0.5, 6.0 ),
	} );

}

// The pane: one additive ghost over the opening ( the sky stays crisp, only a faint cool veil and a fresnel
// reflection of the dash glow, brighter toward the bottom of the glass ).
export function glassMaterial() {

	return new Material( {
		name: 'cockpit glass', modules: [ cabinModule, interiorLightingModule() ], varyings: VARY, vertex: VERT, receiveShadows: false,
		lit: false, transparent: true, blending: 'additive', side: 'double', depthWrite: false, velocityWeight: 0,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let ndv = abs( dot( in.N, in.V ) );
	let fres = 0.035+0.965*pow( 1.0 - ndv, 5.0 );
	let rot=cpRot(draw.model);
	let R=transpose(rot)*reflect(-in.V,in.N);
	let ghost=cabinDisplayReflection(p,R,0.08);
	let outside=cabinWindow(p+R*0.08,R);
	s.albedo = vec3f( 0.0 );
	// Clean anti-reflection glass: the panorama stays clear; reflections move with the eye.
	s.emissive = (ghost+shCelestial(rot*R,0.08)*outside*0.12)*fres + vec3f(0.0003,0.0005,0.0007);
`,
	} );

}

void rgb;
