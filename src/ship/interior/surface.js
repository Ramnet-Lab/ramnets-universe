import { ShaderModule } from '../../engine/gpu/Shader.js';
import { commonModule } from '../../engine/render/wgsl/common.js';
import { Texture } from '../../engine/gpu/Texture.js';
import { GPU } from '../../engine/gpu/GPU.js';
import { FullscreenPass } from '../../engine/render/FullscreenPass.js';
import { generateMipmaps } from '../../engine/gpu/Mipmaps.js';
import { CABIN_ROOMS } from '../../cockpit/layout.js';
import { SEAT } from '../ShipGeometry.js';

// Surface core of the Asterline's interior: one contract between the cabin's lighting ( ShipMaterials cabinMaterial,
// CockpitMaterials dashMaterial ) and the surface modules that describe what each surface is made of.
//
// ---- the contract
//
// A surface module is a JS file in this folder ( metal.js, deck.js, soft.js, console.js ) exporting one or more
// objects { kind, maps, wgsl }:
//   maps: [ { label, width, height, metres, wgsl } ]. Each map's wgsl defines its own helpers ( prefixed by the kind )
//         and `fn bake_<kind>_<label>( uv: vec2f /* 0..1 over the tile */, m: f32 /* = metres */ ) -> vec4f`. Core
//         bakes it once on the GPU into a repeating tile of `metres` x `metres` metres ( FullscreenPass with
//         commonModule ), mipmaps it and binds it as `t_<kind>_<label>`. Labels starting with 'alb' are stored
//         rgba8unorm-srgb ( write linear colour ), everything else rgba8unorm. Bakes must tile seamlessly.
//   wgsl: defines `fn surf_<kind>( c: SurfCtx ) -> Surf` plus helpers prefixed by the kind.
//
// surf_<kind> may run in non-uniform control flow ( core picks the kind per pixel, e.g. floor or wall on the same
// mesh ), so it must not use textureSample, dpdx, dpdy or fwidth. Sample with sxTex / sxTexUV ( textureSampleGrad
// with gradients core took in uniform flow, sampler sAniso: 16x anisotropic, trilinear, repeat ) and filter analytic
// detail with c.footprint.
//
// SurfCtx ( all cabin-local, the eye frame: ship metres with the pilot's eye at the origin; hull = p + SEAT ):
//   p, n          position and geometric normal
//   uv            metres on the dominant plane ( shPlane: a z-facing face uses p.xy, x-facing p.zy, y-facing p.xz )
//   footprint     metres per pixel at p
//   variant       see the routing table below
//   room          see ROOMS below ( -1 outside every room; 'aft' is empty since it joined engineering )
//   zone          see ZONES below: the floor plan's spaces by hull position, independent of CABIN_ROOMS ( -1 outside )
//   duvdx, duvdy  screen derivatives of uv ( sxTex uses them )
//   t, b          cabin-local directions of +uv.x and +uv.y on the face; the shading normal is
//                 normalize( t * nT.x + b * nT.y + n * nT.z ), so encode nT = normalize( -dh/du, -dh/dv, 1 ) and the
//                 sign is right on every face ( the frame is left-handed on some faces: do not flip anything )
//   curv          curvature estimate of the interpolated normal, 1/m ( 0 on flat faces; bevels, piping, rounded edges )
//   panel         ( u, v, w, h ) metres: position on a flat console face from one of its corners, and the face size; w = 0
//                 when the surface carries none ( curved lofts, cylinders, every cabin path surface ). Dash only, via sxPanel
//   panelU/panelV unit directions of +u / +v in the c.t / c.b / c.n frame ( zero when w = 0 ); not assumed right-handed:
//                 a slope ( du, dv ) in panel space is nT.xy = ( du * dot( panelU, t ) + dv * dot( panelV, t ),
//                 du * dot( panelU, b ) + dv * dot( panelV, b ) )
//   hull          hull-frame position ( layout.js numbers: floor y -0.95, hand height y 0.0 .. 0.6 )
// Surf: albedo ( linear, physically plausible: painted grey 0.25-0.45, dark rubber 0.04; metals use metal = 1 and
//   albedo as F0 ), rough, metal, nT ( tangent space, z out ), ao ( cavity, 0..1 ). Core scales albedo per lighting
//   path ( PATH_GAIN ) so the cabin keeps its exposure.
//
// ---- routing ( which mesh and variant reaches which kind )
//   metal_panel  0 painted wall, bulkhead, frame  cabin/cockpit 'frame' mesh ( cabinMaterial 'panel' ), |n.y| < 0.7; and the
//                                                 'wall' mesh ( cabinMaterial 'quilt' ) outside the crew lounge
//                1 ceiling plate                  'frame' mesh, n.y < -0.7
//                2 structural frame or rib        'frame' mesh, vertex colour r = 2 ( the corridor's wall ribs )
//                3 door or hatch                  the sliding door leaves ( cabinMaterial 'door' )
//   deck         0 cabin floor                    'frame' mesh, n.y > 0.7 and p.y < -1.55
//                1 cockpit floor                  dashMaterial vertex colour r = 3
//   soft         0 lounge cushions, aft bench     cockpit_seat mesh ( cabinMaterial 'seat' ), colour r passed through:
//                4 chair pad, 5 chair shell, 6 chair metal
//                room furniture uses ctx.uph( variant, box ) or ctx.uphMesh( 11 ) for the curved bean bag:
//                1 blanket          heathered herringbone wool, end stripes and a sewn hem, in blue, rust or olive
//                2 linen            warm cotton pillows, sheets and mattress ticking, with seams and tension creases
//                3 wood             matched oak veneer leaves (walnut in the quarters) along the length of each face
//                7 counter          honed warm-white mineral composite on the galley worktop
//                8 quilted wall     tufted diamond-stitched wool on the 'wall' mesh in the crew lounge (zone 2)
//                9 vinyl            teal embossed vinyl on mess and desk seating, with a welt and polished contact areas
//               10 rug              bordered wool throw rug in the hull-space RUG rectangle from quarters.js
//               11 bean bag         golden bouclé with loop yarn blended over the curved sack
//               12 white plastic    satin moulded console and controller housings
//               13 black plastic    gloss console core, TV bezel and back, and soundbar
//                4 cabinetry                      'frame' mesh, |n.y| < 0.7 or a top face, hull y < 1.2, in the quarters, galley or
//                                                 mess zones and clear of every door portal: the furniture built into the frame
//                                                 mesh there reads as wood and laminate ( see the finishes below ), not plate
//   console      dashMaterial vertex colour r: 0 body, 1 trim, 2 knob, 4 seat, 5 panel, 6 metal ( 3 goes to deck 1 )
//                10 reserved ( Mars panel; marsMaterial is not routed yet )
//   Everything else ( screens, lamps, glass, labels, Mars ) keeps its own material.
//
// ---- zones ( SurfCtx.zone, hull metres; the floor plan behind the bridge ) and the finishes each gives the shared kinds
//   0 bridge        z < 5.8                         as before
//   1 corridor      |x| < 1.5, z 5.8 .. 17.6        painted plate with its rivets painted over, hand-greyed beside the door jambs,
//                                                   grit strips
//   2 lounge        x -4.6 .. -1.5, z 5.8 .. 13.8   quilted walls, graphite deck, painted plate as the corridor's ( as before )
//   3 systems       x 1.5 .. 4.6, z 5.8 .. 13.8     painted plate
//   4 quarters      x < -4.6, z 5.8 .. 17.6         walnut panel wainscot under blue-grey wool hopsack wall panels, pale 600 mm
//                                                   mineral-fibre ceiling tiles on a white T-bar, slate blue carpet tiles,
//                                                   walnut cabinetry
//   5 head          x -4.6 .. -1.5, z 13.8 .. 17.6  sea-green glazed 150 x 75 subway tile to 1.8 m with a pencil cap and cove row,
//                                                   pale grout, small slate anti-slip floor tiles
//   6 galley        x 1.5 .. 4.6, z 13.8 .. 17.6    white subway tile to 1.5 m, satin paint above, slate anti-slip floor, oak and
//                                                   laminate cabinetry
//   7 mess          x > 4.6, z 5.8 .. 17.6          oak slat wainscot on felt under an oak rail, warm white satin walls with a
//                                                   terracotta wayfinding band, mineral-fibre ceiling tiles, warm stone porcelain
//                                                   floor, oak and laminate cabinetry
//   8 engineering   z > 17.6, |x| < 7.6             machinery green-grey plate with a yellow safety band, steel bar grating
//                                                   either side of a diamond plate walkway, dark service ceiling

export const ROOMS = [ 'bridge', 'corridor', 'crew', 'systems', 'portStore', 'stbdStore', 'engineering', 'aft', 'quarters', 'mess' ];
export const ZONES = [ 'bridge', 'corridor', 'lounge', 'systems', 'quarters', 'head', 'galley', 'mess', 'engineering' ];
export const KINDS = [ 'metal_panel', 'deck', 'soft', 'console' ];
// albedo scale per lighting path: the cabin's emissive-only path and the dash's lit path ( which runs darker )
export const PATH_GAIN = { cabin: 0.38, dash: 0.11 };

const f = ( x ) => x.toFixed( 4 );

// ---- the modules present in this folder ( a missing file simply leaves its kind on the stub )
let found = {};
try {

	found = import.meta.glob( [ './metal.js', './deck.js', './soft.js', './console.js' ], { eager: true } ); // Vite replaces this call with the modules

} catch { /* plain Node ( test/ship-bridge.mjs and friends ): no modules, every kind on its stub */ }
const MODULES = {};
for ( const path in found ) {

	for ( const v of Object.values( found[ path ] ) ) {

		for ( const m of Array.isArray( v ) ? v : [ v ] ) {

			if ( m && typeof m === 'object' && typeof m.kind === 'string' && typeof m.wgsl === 'string' && KINDS.includes( m.kind ) ) MODULES[ m.kind ] = m;

		}

	}

}

// ?surf=stub forces every kind onto its stub ( today's look ), for before / after comparisons
const params = typeof location !== 'undefined' ? new URLSearchParams( location.search ) : new URLSearchParams();
const FORCE_STUB = params.get( 'surf' ) === 'stub';
export const surfModule = ( kind ) => FORCE_STUB ? null : MODULES[ kind ] || null;

// ?surf=<kind>|uv|normal|albedo|rough|ao: debug view, decoded by surfDebug ( 0 off )
const DEBUG_MODES = { off: 0, uv: 1, normal: 2, albedo: 3, rough: 4, ao: 5, metal: 6, kind: 7, panel: 8, panelaxes: 9 };
const dbgParam = params.get( 'surf' ) || 'off';
export const SURF_DEBUG = DEBUG_MODES[ dbgParam ] ?? ( KINDS.includes( dbgParam ) ? 100 + KINDS.indexOf( dbgParam ) : 0 );

// The contract's structs and the shared helpers the surface modules call ( sxWood, sxSurf ), as WGSL on their own, for harnesses that compile surface modules without the
// cabin's renderer ( test/surface-harness-*.mjs ). sxWood needs commonModule's mx_noise_float3.
export const SURF_STRUCTS = /* wgsl */`
// tilt: a reclined seat part's turn ( angle a, axis yaw psi; interior/seating.js ), zero for everything else
struct SurfCtx { p: vec3f, n: vec3f, uv: vec2f, footprint: f32, variant: f32, room: f32, zone: f32, duvdx: vec2f, duvdy: vec2f, t: vec3f, b: vec3f, hull: vec3f, curv: f32, panel: vec4f, panelU: vec3f, panelV: vec3f, tilt: vec2f }
struct Surf { albedo: vec3f, rough: f32, metal: f32, nT: vec3f, ao: f32 }
`;
export const SX_HELPERS = /* wgsl */`
// sliced wood veneer, shared by the cabinetry ( metal_panel 4 ), wainscots and the room modules' wood ( soft 3 ).
// a: metres along the grain, b: across it, seed: one per board ( shifts the figure ), dark: 0 oak .. 1 walnut.
// Returns linear albedo in xyz and a grain height ( 0..1, pores and latewood low ) in w; detail under the pixel fades to its mean.
// Flat-sawn: the face cuts the log's rings off its pith, so the rings are circles about a pith that lies d metres behind the
// face and drifts slowly along the board, and the latewood lines close into cathedral arches where the cut climbs through them.
fn sxWood( a: f32, b: f32, seed: f32, dark: f32, fp: f32 ) -> vec4f {
	let sh = fract( sin( vec3f( seed * 91.7, seed * 47.3 + 1.3, seed * 13.9 + 7.1 ) ) * 4375.85 );
	let warp = mx_noise_float3( vec3f( a * 0.9, b * 3.0, seed * 7.1 ) ) * 0.004 + mx_noise_float3( vec3f( a * 0.15, b * 0.6, seed * 3.3 ) ) * 0.012;
	let ringW = mix( 0.0045, 0.0032, dark ) * ( 0.75 + 0.5 * sh.x );
	let bc = ( sh.y - 0.5 ) * 0.25 + 0.03 * sin( a * 2.1 + seed );
	let depth = 0.04 + 0.12 * sh.z + 0.025 * sin( a * ( 0.6 + sh.x ) + seed * 3.0 );
	let rr = ( length( vec2f( b - bc, depth ) ) + warp ) / ringW;
	// the ring profile over a year: earlywood light and open, darkening into the latewood, then the next year starts sharply.
	// fw: the pixel in rings; the sharp start softens with it and the whole profile goes to its mean once rings crowd a pixel
	let fw = fp / ringW;
	let t = fract( rr );
	let lateS = smoothstep( 0.45, 0.92, t ) * ( 1.0 - smoothstep( 1.0 - clamp( fw * 1.5, 0.04, 0.5 ), 1.0, t ) );
	let late = mix( lateS, 0.3, smoothstep( 0.25, 0.55, fw ) );
	// the earlywood pores: oak's ring-porous band reads as dark, open grain; walnut's are scattered and finer. Under a pixel
	// they are their mean tone, carried in the earlywood band
	let early = mix( 1.0 - smoothstep( 0.0, 0.3, t ), 0.25, smoothstep( 0.25, 0.55, fw ) ) * ( 1.0 - 0.6 * dark );
	let poreVis = 1.0 - smoothstep( 0.00008, 0.00025, fp );
	let poreN = smoothstep( 0.5, 0.85, mx_noise_float3( vec3f( a * 300.0, b * 1400.0, seed ) ) );
	let pore = mix( 0.16, poreN, poreVis ) * ( 0.5 + 0.5 * early + 0.5 * dark );
	// the board: its own tone and a slight hue swing; long mineral streaks, stronger in walnut
	let board = 0.86 + 0.28 * sh.x;
	let hue = vec3f( 1.0 + 0.07 * ( sh.y - 0.5 ), 1.0, 1.0 - 0.1 * ( sh.y - 0.5 ) );
	let streak = 1.0 + ( 0.08 + 0.1 * dark ) * mx_noise_float3( vec3f( a * 0.4, b * 22.0, seed * 1.3 ) );
	let light = mix( vec3f( 0.44, 0.29, 0.155 ), vec3f( 0.17, 0.09, 0.048 ), dark );
	let deep = mix( vec3f( 0.25, 0.145, 0.065 ), vec3f( 0.07, 0.036, 0.02 ), dark );
	let col = mix( light, deep, late * 0.7 + pore * 0.3 + early * 0.12 ) * board * hue * streak;
	return vec4f( col, sat( 1.0 - 0.6 * late - 0.4 * pore ) );
}
fn sxSurf() -> Surf {
	var s: Surf;
	s.albedo = vec3f( 0.3 );
	s.rough = 0.5;
	s.metal = 0.0;
	s.nT = vec3f( 0.0, 0.0, 1.0 );
	s.ao = 1.0;
	return s;
}
`;
// ---- the shared WGSL: structs, the context builder ( uniform flow ), sampling helpers
export const surfaceCoreModule = new ShaderModule( {
	name: 'surfaceCore',
	deps: [ commonModule ],
	code: /* wgsl */`
${ SURF_STRUCTS }const SX_SEAT = vec3f( ${ f( SEAT.x ) }, ${ f( SEAT.y ) }, ${ f( SEAT.z ) } );
fn sxRoom( h: vec3f ) -> f32 {
${ ROOMS.map( ( r, i ) => { const b = CABIN_ROOMS[ r ]; return b ? `	if ( h.x >= ${ f( b[ 0 ] ) } && h.x <= ${ f( b[ 2 ] ) } && h.z >= ${ f( b[ 1 ] ) } && h.z <= ${ f( b[ 3 ] ) } ) { return ${ i }.0; }` : ''; } ).join( '\n' ) }
	return -1.0;
}
// the floor plan's zones ( see ZONES ): fixed rectangles, except that the lounge / head and systems / galley splits follow
// CABIN_ROOMS ( the galley vestibule reaches forward to the mess archway )
fn sxZone( h: vec3f ) -> f32 {
	if ( h.z < 5.8 ) { return 0.0; }
	if ( h.z >= 17.6 ) { return select( -1.0, 8.0, abs( h.x ) <= 7.6 ); }
	let ax = abs( h.x );
	if ( ax <= 1.5 ) { return 1.0; }
	if ( ax <= 4.6 ) { return select( select( 6.0, 3.0, h.z < ${ f( CABIN_ROOMS.systems?.[ 3 ] ?? 13.8 ) } ), select( 5.0, 2.0, h.z < ${ f( CABIN_ROOMS.crew?.[ 3 ] ?? 13.8 ) } ), h.x < 0.0 ); }
	return select( 7.0, 4.0, h.x < 0.0 );
}
// call in uniform control flow ( it takes derivatives ): p, n cabin-local, n normalized
fn sxCtx( p: vec3f, n: vec3f, variant: f32 ) -> SurfCtx {
	var c: SurfCtx;
	let a = abs( n );
	let useY = a.y >= a.x && a.y >= a.z;
	let useX = a.x >= a.z;
	c.p = p;
	c.n = n;
	c.uv = select( select( p.xy, p.zy, useX ), p.xz, useY );
	c.t = select( select( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ), useX ), vec3f( 1.0, 0.0, 0.0 ), useY );
	c.b = select( vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ), useY );
	// the derivatives of uv straight from p ( continuous across the plane switch, unlike dpdx( uv ) )
	let px = dpdx( p );
	let py = dpdy( p );
	c.duvdx = vec2f( dot( px, c.t ), dot( px, c.b ) );
	c.duvdy = vec2f( dot( py, c.t ), dot( py, c.b ) );
	c.footprint = max( length( px ), length( py ) );
	c.variant = variant;
	c.hull = p + SX_SEAT;
	c.room = sxRoom( c.hull + n * 0.1 ); // a hand's breadth off the face: a wall belongs to the room it faces
	c.zone = sxZone( c.hull + n * 0.1 );
	c.curv = length( fwidth( n ) ) / max( c.footprint, 1e-5 );
	return c;
}
// call in uniform control flow, after sxCtx: attaches a flat face's own coordinates ( u, v, w, h in metres from one
// corner; w = 0 means none ) and its +u / +v directions, solved from the derivatives of panel.xy against the core uv
fn sxPanel( c0: SurfCtx, panel: vec4f ) -> SurfCtx {
	var c = c0;
	let du = vec2f( dpdx( panel.x ), dpdy( panel.x ) );
	let dv = vec2f( dpdx( panel.y ), dpdy( panel.y ) );
	let det = c.duvdx.x * c.duvdy.y - c.duvdx.y * c.duvdy.x;
	let ok = panel.z > 0.0 && abs( det ) > 1e-14;
	let inv = 1.0 / select( 1.0, det, ok );
	// gradient of a scalar in core uv space: [ duvdx; duvdy ] g = ( d/dx, d/dy )
	let gu = vec2f( du.x * c.duvdy.y - du.y * c.duvdx.y, du.y * c.duvdx.x - du.x * c.duvdy.x ) * inv;
	let gv = vec2f( dv.x * c.duvdy.y - dv.y * c.duvdx.y, dv.y * c.duvdx.x - dv.x * c.duvdy.x ) * inv;
	let U = c.t * gu.x + c.b * gu.y;
	let Vv = c.b * gv.y + c.t * gv.x;
	c.panel = select( vec4f( 0.0 ), panel, ok );
	c.panelU = select( vec3f( 0.0 ), normalize( U - c.n * dot( U, c.n ) + vec3f( 1e-9 ) ), ok && dot( U, U ) > 1e-12 );
	c.panelV = select( vec3f( 0.0 ), normalize( Vv - c.n * dot( Vv, c.n ) + vec3f( 1e-9 ) ), ok && dot( Vv, Vv ) > 1e-12 );
	return c;
}
fn sxTexUV( t: texture_2d<f32>, uv: vec2f, c: SurfCtx, metres: f32 ) -> vec4f {
	return textureSampleGrad( t, sAniso, uv / metres, c.duvdx / metres, c.duvdy / metres );
}
fn sxTex( t: texture_2d<f32>, c: SurfCtx, metres: f32 ) -> vec4f { return sxTexUV( t, c.uv, c, metres ); }
// shading normal ( cabin-local ) from a Surf
fn sxNormal( c: SurfCtx, s: Surf ) -> vec3f {
	let nt = s.nT / max( length( s.nT ), 1e-4 );
	let N = normalize( c.t * nt.x + c.b * nt.y + c.n * nt.z );
	// never let a bump turn the normal past the face
	return normalize( N + c.n * max( 0.0, 0.05 - dot( N, c.n ) ) );
}
// antialiased line helper for analytic detail: 1 inside a band of half width w around d = 0, filtered by the footprint
fn sxBand( d: f32, w: f32, c: SurfCtx ) -> f32 {
	let aa = c.footprint * 0.75 + 1e-5;
	return 1.0 - smoothstep( w - aa, w + aa, abs( d ) );
}
// 1 while a feature of size s metres is resolved ( more than about 3 pixels ), fading to 0 below about 1 pixel
fn sxVisible( s: f32, c: SurfCtx ) -> f32 { return smoothstep( 1.0, 3.0, s / max( c.footprint, 1e-6 ) ); }
${ SX_HELPERS }// the debug views ( ?surf=uv|normal|albedo|rough|ao|metal|kind ): colour to show, or a negative red channel for none
fn sxDebug( mode: i32, c: SurfCtx, s: Surf, N: vec3f, kind: i32 ) -> vec3f {
	if ( mode == 1 ) { let g = fract( c.uv ); let l = max( sxBand( g.x - 0.5, 0.49, c ), 0.0 ); return vec3f( g, 0.3 ) * ( 0.4 + 0.6 * l ); }
	if ( mode == 2 ) { return N * 0.5 + 0.5; }
	if ( mode == 3 ) { return s.albedo; }
	if ( mode == 4 ) { return vec3f( s.rough ); }
	if ( mode == 5 ) { return vec3f( s.ao ); }
	if ( mode == 6 ) { return vec3f( s.metal ); }
	if ( mode == 7 ) { return array<vec3f, 4>( vec3f( 0.8, 0.3, 0.2 ), vec3f( 0.2, 0.7, 0.3 ), vec3f( 0.3, 0.4, 0.9 ), vec3f( 0.9, 0.8, 0.2 ) )[ clamp( kind, 0, 3 ) ] * ( 0.45 + 0.55 * fract( c.variant * 0.29 + 0.5 ) ); } // shade by variant
	// panel: 5 cm checker in face coordinates, red toward +u, green toward +v ( dark grey where none ); a 12 mm corner ring
	if ( mode == 8 ) {
		if ( c.panel.z <= 0.0 ) { return vec3f( 0.03 ); }
		let ch = select( 0.55, 1.0, ( i32( floor( c.panel.x / 0.05 ) ) + i32( floor( c.panel.y / 0.05 ) ) ) % 2 == 0 );
		let e = min( c.panel.xy, c.panel.zw - c.panel.xy );
		let ring = select( 0.0, 1.0, length( e - 0.012 ) < 0.004 );
		return mix( vec3f( clamp( c.panel.x / c.panel.z, 0.0, 1.0 ), clamp( c.panel.y / c.panel.w, 0.0, 1.0 ), 0.15 ) * ch, vec3f( 1.0 ), ring );
	}
	// panelaxes: +u direction as colour ( flat per face when the solve is right ), its handedness against n in the stripes
	if ( mode == 9 ) {
		if ( c.panel.z <= 0.0 ) { return vec3f( 0.03 ); }
		let hand = dot( cross( c.panelU, c.panelV ), c.n );
		return ( c.panelU * 0.5 + 0.5 ) * select( 0.6, 1.0, hand > 0.0 || fract( c.panel.x / 0.02 ) < 0.5 );
	}
	if ( mode >= 100 ) { return select( vec3f( 0.02 ), s.albedo, mode - 100 == kind ); }
	return vec3f( -1.0 );
}
`,
} );

// ---- the stubs: today's look ( before this pass ), so a kind without a module renders as it did
const STUB = {
	metal_panel: /* wgsl */`
fn surf_metal_panel( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	let fine = mx_noise_float3( c.p * 40.0 );
	let cell = select( vec2f( 1.2, 0.8 ), vec2f( 0.42, 0.65 ), c.variant > 2.5 );
	let d = abs( fract( c.uv / cell + 0.5 ) - 0.5 ) * cell;
	let g = max( sxBand( d.x, 0.0025, c ), sxBand( d.y, 0.0025, c ) );
	var alb = vec3f( 0.105, 0.12, 0.13 ) * ( 0.93 + 0.07 * fine );
	alb = mix( alb, alb * 0.35, g * 0.8 );
	alb *= mix( 1.0, 0.66, smoothstep( 0.8, 0.95, - c.n.y ) );
	if ( c.variant > 2.5 ) {
		let brushed = mx_noise_float3( c.p * vec3f( 120.0, 2.0, 120.0 ) );
		alb = vec3f( 0.20, 0.225, 0.24 ) * ( 0.96 + 0.04 * brushed ) * ( 1.0 - g * 0.32 );
	}
	let scuff = smoothstep( 0.25, 0.60, mx_noise_float3( c.p * vec3f( 2.0, 12.0, 28.0 ) ) );
	s.albedo = alb / ${ f( PATH_GAIN.cabin ) };
	s.rough = select( mix( 0.38, 0.55, max( - c.n.y, 0.0 ) ), 0.3, c.variant > 2.5 ) + scuff * 0.035;
	s.nT = sxStubGrain( c, 0.003 );
	return s;
}
`,
	deck: /* wgsl */`
fn surf_deck( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	if ( c.variant > 0.5 ) {
		let rib = smoothstep( 0.2, 0.5, abs( fract( c.p.x * 14.0 ) - 0.5 ) ) * 0.6 + smoothstep( 0.2, 0.5, abs( fract( c.p.z * 14.0 ) - 0.5 ) ) * 0.4;
		s.albedo = vec3f( 0.006, 0.0062, 0.007 ) * ( 0.6 + 0.8 * rib ) / ${ f( PATH_GAIN.dash ) };
		s.rough = 0.55 + 0.25 * rib;
		s.nT = sxStubGrain( c, 0.03 );
		return s;
	}
	let fine = mx_noise_float3( c.p * 40.0 );
	let d = abs( fract( c.uv / vec2f( 1.2, 0.8 ) + 0.5 ) - 0.5 ) * vec2f( 1.2, 0.8 );
	let g = max( sxBand( d.x, 0.0025, c ), sxBand( d.y, 0.0025, c ) );
	var alb = vec3f( 0.105, 0.12, 0.13 ) * ( 0.93 + 0.07 * fine ) * 0.6;
	alb = mix( alb, alb * 0.35, g * 0.8 );
	let scuff = smoothstep( 0.25, 0.60, mx_noise_float3( c.p * vec3f( 2.0, 12.0, 28.0 ) ) );
	s.albedo = alb / ${ f( PATH_GAIN.cabin ) };
	s.rough = 0.21 + scuff * 0.035;
	s.nT = sxStubGrain( c, 0.003 );
	return s;
}
`,
	soft: /* wgsl */`
fn surf_soft( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	let fine = mx_noise_float3( c.p * 40.0 );
	if ( c.variant > 7.5 ) {
		let cell = vec2f( 0.8, 0.55 );
		let d = abs( fract( c.uv / cell + 0.5 ) - 0.5 ) * cell;
		let panels = max( sxBand( d.x, 0.0025, c ), sxBand( d.y, 0.0025, c ) );
		let weave = mx_noise_float3( c.p * vec3f( 90.0, 150.0, 90.0 ) );
		let perf = length( fract( c.uv * 70.0 ) - 0.5 );
		let micro = ( 1.0 - smoothstep( 0.10, 0.17, perf ) ) * ( 1.0 - smoothstep( 0.006, 0.02, c.footprint * 70.0 ) );
		var alb = vec3f( 0.14, 0.15, 0.155 ) * ( 0.97 + 0.03 * weave ) * ( 1.0 - micro * 0.25 );
		alb *= 1.0 - panels * 0.45;
		s.albedo = alb / ${ f( PATH_GAIN.cabin ) };
		s.rough = 0.8;
		s.nT = sxStubGrain( c, 0.008 );
		return s;
	}
	var alb = mix( vec3f( 0.13, 0.125, 0.12 ), vec3f( 0.07, 0.07, 0.075 ), step( 4.5, c.variant ) );
	alb = mix( alb, vec3f( 0.5, 0.48, 0.45 ), step( 5.5, c.variant ) ) * ( 0.94 + 0.06 * fine );
	s.albedo = alb / ${ f( PATH_GAIN.cabin ) };
	s.rough = 0.65;
	s.nT = sxStubGrain( c, 0.018 );
	return s;
}
`,
	console: /* wgsl */`
fn surf_console( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	let v = c.variant;
	let grainVis = 1.0 - smoothstep( 0.0007, 0.003, c.footprint );
	let grain = mx_noise_float3( c.p * 520.0 ) * grainVis;
	let weave = 0.5 + 0.5 * sin( c.p.x * 2400.0 ) * sin( ( c.p.y + c.p.z ) * 2400.0 ) * grainVis;
	var alb = vec3f( 0.0072, 0.0076, 0.0090 ) * ( 0.94 + 0.07 * grain + 0.05 * weave );
	var rough = 0.8 + 0.06 * grain;
	let isTrim = step( 0.5, v ) * step( v, 1.5 );
	let isKnob = step( 1.5, v ) * step( v, 2.5 );
	let isSeat = step( 3.5, v ) * step( v, 4.5 );
	let isPanel = step( 4.5, v ) * step( v, 5.5 );
	let isMetal = step( 5.5, v );
	alb = mix( alb, vec3f( 0.016, 0.0165, 0.019 ) * ( 0.96 + 0.06 * grain ), isTrim );
	rough = mix( rough, 0.42 + 0.05 * grain, isTrim );
	alb = mix( alb, vec3f( 0.004, 0.0045, 0.0055 ), isKnob );
	rough = mix( rough, 0.32 + 0.1 * grain, isKnob );
	let nap = 0.5 + 0.5 * sin( c.p.x * 900.0 ) * sin( c.p.z * 900.0 ) * grainVis;
	alb = mix( alb, vec3f( 0.0200, 0.0182, 0.0170 ) * ( 0.9 + 0.12 * grain + 0.06 * nap ), isSeat );
	alb = mix( alb, vec3f( 0.0055, 0.0058, 0.0066 ) * ( 0.9 + 0.1 * grain ), isPanel );
	rough = mix( rough, 0.94, max( isSeat, isPanel ) );
	let rub = sat( ( mx_noise_float3( c.p * 90.0 + 3.0 ) * 0.5 + 0.5 ) * 1.3 - 0.3 );
	alb = mix( alb, vec3f( 0.055, 0.060, 0.065 ) * ( 0.7 + 0.5 * rub ), isMetal );
	rough = mix( rough, 0.46 - 0.2 * rub, isMetal );
	s.albedo = alb / ${ f( PATH_GAIN.dash ) };
	s.rough = clamp( rough, 0.2, 1.0 );
	s.metal = isKnob * 0.9 + isMetal * 0.6;
	s.nT = sxStubGrain( c, 0.03 * ( 1.0 - isKnob ) * grainVis / max( grainVis, 1e-3 ) );
	return s;
}
`,
};

// fine isotropic grain of the old materials, as a tangent-space normal ( faded by the footprint )
const stubHelpers = new ShaderModule( {
	name: 'surfaceStubHelpers',
	deps: [ surfaceCoreModule ],
	code: /* wgsl */`
fn sxStubGrain( c: SurfCtx, w: f32 ) -> vec3f {
	let detail = 1.0 - smoothstep( 0.0015, 0.012, c.footprint );
	let g = vec3f( mx_noise_float3( c.p * 170.0 ), mx_noise_float3( c.p * 170.0 + 7.0 ), mx_noise_float3( c.p * 170.0 + 17.0 ) );
	return normalize( vec3f( dot( g, c.t ), dot( g, c.b ), 1.0 / max( w * detail, 1e-4 ) ) );
}
`,
} );

// one ShaderModule per kind: the module's surf_ function, or the stub
const kindModules = {};
export function surfKindModule( kind ) {

	if ( kindModules[ kind ] ) return kindModules[ kind ];
	const m = surfModule( kind );
	return kindModules[ kind ] = new ShaderModule( {
		name: 'surf_' + kind + ( m ? '' : '_stub' ),
		deps: [ surfaceCoreModule, stubHelpers ],
		code: m ? m.wgsl : STUB[ kind ],
	} );

}

// ---- the baked maps: once, on first use, on the GPU
const baked = {};
let bakeStats = { bytes: 0, ms: 0, maps: [] };

// phones ( coarse pointer ) bake every map at half size ( a quarter of the memory ); ?surfFull=1 overrides
const HALF = typeof window !== 'undefined' && !! window.matchMedia?.( '(pointer: coarse)' ).matches && ! params.has( 'surfFull' );

function bakeMap( kind, map, half = HALF, track = true ) {

	const width = half ? Math.max( 64, map.width >> 1 ) : map.width, height = half ? Math.max( 64, map.height >> 1 ) : map.height;
	const srgb = map.label.startsWith( 'alb' );
	const format = srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
	const tex = new Texture( { label: `surf ${ kind } ${ map.label }`, width, height, format, usage: [ 'sample', 'render', 'copySrc' ], mips: true, sampler: 'aniso16Repeat' } );
	const fn = `bake_${ kind }_${ map.label }`;
	const pass = new FullscreenPass( {
		label: 'surf bake ' + kind + ' ' + map.label, colorFormats: [ format ],
		code: `${ map.wgsl }\nfn fragment( in: FSIn ) -> vec4f { return ${ fn }( in.uv, ${ Number( map.metres ).toFixed( 6 ) } ); }\n`,
	} );
	// its own encoder, submitted at once: safe even if the first bind happens while a frame's render pass is open
	const enc = GPU.device.createCommandEncoder( { label: 'surf bake' } );
	pass.render( { colorViews: [ tex ], clear: [ 0, 0, 0, 0 ], encoder: enc } );
	generateMipmaps( tex, enc );
	GPU.queue.submit( [ enc.finish() ] );
	const bytes = Math.round( width * height * 4 * 4 / 3 );
	if ( ! track ) return tex; // harness copies are not the app's memory
	bakeStats.bytes += bytes;
	bakeStats.maps.push( { kind, label: map.label, width, height, metres: map.metres, format, bytes } );
	return tex;

}

// the bindings a material needs for a kind: { t_<kind>_<label>: () => Texture } ( baked lazily, at first bind )
export function surfTextures( kind ) {

	const m = surfModule( kind );
	const out = {};
	for ( const map of m?.maps || [] ) {

		const key = `t_${ kind }_${ map.label }`;
		out[ key ] = () => {

			if ( ! baked[ key ] ) {

				const t0 = performance.now();
				baked[ key ] = bakeMap( kind, map );
				bakeStats.ms += performance.now() - t0;

			}

			return baked[ key ];

		};

	}

	return out;

}

// bake every module's maps now ( Ship.ensureInterior, outside any render pass ); the materials' texture getters then only look up
export function bakeSurfaces() {

	for ( const kind of KINDS ) for ( const fn of Object.values( surfTextures( kind ) ) ) fn();
	return surfaceReport();

}

// for harnesses: bake every map of a module object now ( returns { key: Texture } ), outside the app's memory report
export function bakeKind( mod ) {

	const out = {};
	for ( const map of mod.maps || [] ) out[ `t_${ mod.kind }_${ map.label }` ] = bakeMap( mod.kind, map, false, false );
	return out;

}

// texture memory report ( window.__surf in the app ): bytes include mips
export function surfaceReport() {

	return {
		modules: Object.fromEntries( KINDS.map( ( k ) => [ k, surfModule( k ) ? 'module' : 'stub' ] ) ),
		maps: bakeStats.maps.slice(),
		bytes: bakeStats.bytes,
		mib: + ( bakeStats.bytes / 1048576 ).toFixed( 2 ),
		phoneMib: + ( KINDS.flatMap( ( k ) => surfModule( k )?.maps || [] ).reduce( ( t, m ) => t + Math.max( 64, m.width >> 1 ) * Math.max( 64, m.height >> 1 ) * 16 / 3, 0 ) / 1048576 ).toFixed( 2 ),
		desktopMib: + ( KINDS.flatMap( ( k ) => surfModule( k )?.maps || [] ).reduce( ( t, m ) => t + m.width * m.height * 16 / 3, 0 ) / 1048576 ).toFixed( 2 ),
		bakeRecordMs: + bakeStats.ms.toFixed( 2 ),
		debug: dbgParam,
	};

}
if ( typeof window !== 'undefined' ) window.__surf = surfaceReport;
