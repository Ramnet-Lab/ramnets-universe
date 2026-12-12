import { Material } from '../engine/render/Material.js';
import { ShaderModule, UniformBlock } from '../engine/gpu/Shader.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { surfaceModule, SceneLighting } from '../engine/render/wgsl/lighting.js';
import { Color } from '../engine/math/index.js';
import { TAIL_Z, NOSE_Z } from '../flight/tide.js';
import { TOP_MAP, TILE_METRES, GRAD } from './ShipTextures.js';
import { DOORS } from './ShipDoors.js';
import { interiorLightingModule } from './ShipInteriorLighting.js';
import { envProbeModule } from '../render/EnvProbe.js';
import { cabinLightsModule } from '../cockpit/CabinLights.js';
import { surfaceCoreModule, surfKindModule, surfTextures, KINDS, PATH_GAIN, SURF_DEBUG } from './interior/surface.js';
import { SEAT, NOZZLE_Z, NOZZLE_LEN, NOZZLES, EXIT_Z, HULL } from './ShipGeometry.js';

// Materials of the survey craft: every look is a surface snippet reading the ship-space position
// (`vL`, metres, passed down by the vertex snippet) so patterns stay glued to the hull.

const shipModule = new ShaderModule( {
	name: 'shipHelpers',
	deps: [ commonModule ],
	code: /* wgsl */`
fn shRot( m: mat4x4f ) -> mat3x3f {
	return mat3x3f( normalize( m[ 0 ].xyz ), normalize( m[ 1 ].xyz ), normalize( m[ 2 ].xyz ) );
}
// plane coordinates of p on the face whose dominant normal axis is dropped (branch free: derivatives stay valid)
fn shPlane( p: vec3f, n: vec3f ) -> vec2f {
	let a = abs( n );
	let useY = a.y >= a.x && a.y >= a.z;
	let useX = a.x >= a.z;
	return select( select( p.xy, p.zy, useX ), p.xz, useY );
}
fn shLine( d: f32, width: f32, aa: f32 ) -> f32 { return 1.0 - smoothstep( width - aa, width + aa, d ); }
// x: 1 on a grid line, yz: the cell id
fn shGrid( p: vec2f, cell: vec2f, width: f32 ) -> vec3f {
	let q = p / cell;
	let d = abs( fract( q + 0.5 ) - 0.5 ) * cell;
	let aa = max( fwidth( p.x ), fwidth( p.y ) ) * 0.7 + 1e-5;
	return vec3f( max( shLine( d.x, width, aa ), shLine( d.y, width, aa ) ), floor( q + 0.5 ) );
}
// distance to the nearest multiple of s
fn shDist( x: f32, s: f32 ) -> f32 { return ( 0.5 - abs( fract( x / s ) - 0.5 ) ) * s; }
// seam groove height of a panel grid on the face of normal n: 0 on the panel, -1 at a seam
fn shSeamH( p: vec3f, n: vec3f, cell: vec2f ) -> f32 {
	let q = shPlane( p, n ) / cell;
	let d = abs( fract( q + 0.5 ) - 0.5 ) * cell;
	let m = min( d.x, d.y );
	return - exp( - m * m / ( 0.014 * 0.014 ) );
}
// ---- tidal spaghettification ( math mirrored in src/flight/tide.js ). u runs from the held tail ( u 0, z = tailZ ) to the
// nose ( u 1, z = noseZ ); axial position s( u ) = L0 l0 ( e^( k u ) - 1 ) / k from the tail, plus the slide toward the nose;
// the cross-section about the centreline scales by max( lam^-0.75, 0.012 ). The normal is pushed through the inverse
// transpose of that map ( transverse / cs, axial / lam ) and renormalised.
struct TideOut { p: vec3f, n: vec3f, d: f32 }
fn tideMap( p: vec3f, n: vec3f, k: f32, l0: f32, slide: f32, tailZ: f32, noseZ: f32 ) -> TideOut {
	let L0 = tailZ - noseZ;
	let u = ( tailZ - p.z ) / L0;
	let lam = l0 * exp( k * u );
	let cs = max( pow( lam, -0.75 ), 0.012 );
	let s = L0 * l0 * select( ( exp( k * u ) - 1.0 ) / k, u, k < 1e-4 );
	var o: TideOut;
	o.p = vec3f( p.x * cs, p.y * cs, tailZ - s - slide );
	o.n = normalize( vec3f( n.x / cs, n.y / cs, n.z / lam ) );
	o.d = s + slide;
	return o;
}
// far-from-the-tail parts dim and redden; dn = distance from the tail in hull lengths. dn = 0 returns c unchanged.
fn tideShade( c: vec3f, dn: f32 ) -> vec3f {
	let f = exp( - max( 0.0, dn - 0.46 ) / 1.16 );
	let red = 1.0 - exp( - max( 0.0, dn - 1.0 ) / 1.25 );
	let lum = dot( c, vec3f( 0.3, 0.59, 0.11 ) );
	return f * mix( c, vec3f( 1.0, 0.1, 0.04 ) * lum * 1.1, red );
}
// a cool rim from the disk side, so the dark hull always separates from the black sky: n, v world, key = sat( sun luma / 3 )
fn shRim( n: vec3f, v: vec3f, sunDir: vec3f, key: f32 ) -> vec3f {
	let r = pow( 1.0 - sat( dot( n, v ) ), 2.6 );
	let side = 0.55 + 0.45 * sat( dot( n, sunDir ) + 0.35 );
	return vec3f( 0.38, 0.55, 1.0 ) * r * side * ( 0.035 + 0.05 * key );
}
// box mask: 1 inside a box of half extent h at c (ship metres), soft by 0.02
fn shBox( p: vec3f, c: vec3f, h: vec3f ) -> f32 {
	let d = abs( p - c ) - h;
	return 1.0 - smoothstep( -0.01, 0.02, max( d.x, max( d.y, d.z ) ) );
}
`,
} );

const VERT = 'o.vL = v.position; o.vLN = v.normal;';
const VARY = { vL: 'vec3f', vLN: 'vec3f' };

// One shared tide uniform set, written once per frame by setTideUniforms. Each exterior material carries a copy
// ( tideA = k, l0, slide, tailZ; tideB = noseZ and the previous frame's k, l0, slide, for the TAA motion vectors ).
// With k = 0, l0 = 1, slide = 0 the branch is skipped and the output is the untouched mesh.
const TIDE_VERT = `
	o.vTide = 0.0;
	if ( mat.tideA.x > 0.0 || mat.tideA.y != 1.0 || mat.tideA.z != 0.0 || mat.tideB.y > 0.0 || mat.tideB.z != 1.0 || mat.tideB.w != 0.0 ) {
		let cur = tideMap( v.position, v.normal, mat.tideA.x, mat.tideA.y, mat.tideA.z, mat.tideA.w, mat.tideB.x );
		let prv = tideMap( v.position, v.normal, mat.tideB.y, mat.tideB.z, mat.tideB.w, mat.tideA.w, mat.tideB.x );
		v.useWorld = true;
		v.worldPos = ( v.model * vec4f( cur.p, 1.0 ) ).xyz + v.worldOffset;
		v.worldNormal = cofactor3( v.model ) * cur.n;
		v.prevWorldPos = ( v.prevModel * vec4f( prv.p, 1.0 ) ).xyz + v.worldOffset;
		o.vTide = cur.d / ( mat.tideA.w - mat.tideB.x );
	}
`;
const TIDE_OUT = 'r.color = vec4f( tideShade( r.color.rgb, in.vs.vTide ), r.color.a );';
const tideMats = new Set();
const tideA = { k: 0, l0: 1, slide: 0, tailZ: EXIT_Z, noseZ: HULL[0].z };
let tidePrev = { ...tideA };

// a Material with the tide deformation and tint added; opts as for Material
function tideMaterial( opts ) {

	const m = new Material( {
		...opts,
		modules: [ ...new Set( [ shipModule, ...( opts.modules || [] ) ] ) ],
		varyings: { ...opts.varyings, vTide: 'f32' },
		vertex: ( opts.vertex || '' ) + TIDE_VERT,
		output: TIDE_OUT,
		uniforms: { ...opts.uniforms, tideA: [ 'vec4f', [ 0, 1, 0, EXIT_Z ] ], tideB: [ 'vec4f', [ HULL[0].z, 0, 1, 0 ] ] },
	} );
	tideMats.add( m );
	return m;

}

// The additive plumes and throat glow are not deformed: they fade out as the stretch begins ( k + half of l0 - 1 > 0.6 is gone ).
function tideFadeMaterial( opts ) {

	const m = new Material( {
		...opts,
		output: 'r.color = r.color * ( 1.0 - smoothstep( 0.0, 0.6, mat.tideA.x + 0.5 * ( mat.tideA.y - 1.0 ) ) );',
		uniforms: { ...opts.uniforms, tideA: [ 'vec4f', [ 0, 1, 0, EXIT_Z ] ], tideB: [ 'vec4f', [ HULL[0].z, 0, 1, 0 ] ] },
	} );
	tideMats.add( m );
	return m;

}

// Per frame: { k, l0, slide ( metres ), tailZ, noseZ } in ship space, from flight.tide. The previous call's values go
// to the shaders too so the motion vectors follow the deformation. No argument: the intact ship with no history ( previous = current ).
export function setTideUniforms( t ) {

	const reset = t === undefined; // the reset leaves no stretched history: previous = current, so no motion vector survives it
	t ??= {};
	// The flight model supplies dimensionless stretch and a reference-length slide. Map them
    // onto this asset's actual span, so the extended engine tails remain the held endpoints.
    const span = (EXIT_Z-HULL[0].z)/(TAIL_Z-NOSE_Z);
    const cur = { k: t.k ?? 0, l0: t.l0 ?? 1, slide: (t.slide ?? 0)*span, tailZ: EXIT_Z, noseZ: HULL[0].z };
	const pr = reset ? cur : tidePrev;
	for ( const m of tideMats ) {

		m.set( 'tideA', [ cur.k, cur.l0, cur.slide, cur.tailZ ] );
		m.set( 'tideB', [ cur.noseZ, pr.k, pr.l0, pr.slide ] );

	}

	tidePrev = cur;

}

const rgb = ( r, g, b ) => new Color().setRGB( r, g, b );
const spaceLight = new UniformBlock('ShipSpaceLight', { disk: ['f32', 1] });
export function setSpaceLightShape(flat) { spaceLight.fields.disk.value = flat ? 1 : 0; }

// Upper surfaces: slate ceramic-metal composite from the baked plan-view map ( panel lines, seams, rivets, grime, scorch aft, ambient
// occlusion ), sampled by ship-space x, z. Steep faces ( the canopy facets seen edge on, the sides ) fall back to a plain
// panel grid in the same slate so nothing smears.
export function hullMaterial( tex, armor = false ) {

	return tideMaterial( {
		name: 'ship hull', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.6, metalness: 0,
		defines: { CLEARCOAT: 1 },
		textures: { topAlb: tex.topAlb, topNrm: tex.topNrm },
		surface: /* wgsl */`
	let p = in.vs.vL;
	let ln = normalize( in.vs.vLN );
	let uvT = vec2f( ( p.x - ${ TOP_MAP.x0.toFixed( 4 ) } ) / ${ ( TOP_MAP.x1 - TOP_MAP.x0 ).toFixed( 4 ) }, ( p.z - ${ TOP_MAP.z0.toFixed( 4 ) } ) / ${ ( TOP_MAP.z1 - TOP_MAP.z0 ).toFixed( 4 ) } );
	let ta = textureSample( topAlb, smpAnisoClamp, uvT );
	let tn = textureSample( topNrm, smpAnisoClamp, uvT );
	let up = smoothstep( 0.45, 0.7, ln.y );
	// fallback for steep faces
	let q = shPlane( p, ln );
	let panels = shGrid( q, vec2f( 1.9, 1.35 ), 0.007 );
	let grime = mx_fractal_noise_float3( p * vec3f( 0.8, 1.6, 0.22 ), 3, 2.0, 0.5 );
	var alb2 = vec3f( 0.26, 0.275, 0.285 ) * ( 1.0 - 0.07 * sat( grime * 1.4 + 0.25 ) );
	alb2 = mix( alb2, alb2 * vec3f( 0.25, 0.25, 0.27 ), panels.x * 0.6 );
	let g = ( tn.xy - 0.5 ) / ${ GRAD.toFixed( 3 ) };
	// Baked centimetre-scale wear plus filtered sub-millimetre ceramic grain.
	let footprint=max(length(dpdx(p)),length(dpdy(p)));
	let microVisible=1.0-smoothstep(0.001,0.008,footprint);
	let micro=vec3f(mx_noise_float3(p*210.0),mx_noise_float3(p*210.0+9.0),mx_noise_float3(p*210.0+21.0))*microVisible;
	let nc = normalize( ln - vec3f( g.x, 0.0, g.y ) * up + (micro-ln*dot(micro,ln))*0.018 );
	s.normal = shRot( draw.model ) * nc;
	s.albedo = mix( alb2, ta.rgb, up ) * ${ armor ? 'vec3f(1.12,1.10,1.06)' : 'vec3f(1.0)' };
	s.roughness = clamp(mix( 0.38, ta.a, up )+micro.x*0.035,0.2,0.9);
	s.metalness = 0.32;
	s.clearcoat = 0.32;
	s.clearcoatRoughness = 0.14;
	s.clearcoatNormal = s.normal;
	s.ao = mix( 1.0 - 0.3 * panels.x, tn.z, up );
	// Minimal residual bounce; directional environment lighting supplies the shape.
	s.emissive = s.albedo * 0.025 * s.ao;
`,
	} );

}

// Black heat-shield tiles: a baked 8 x 8 patch ( 0.3 m tiles, offset rows, bevel, gaps, char, soot, scratches ) repeated
// every 2.4 m on the dominant plane of the face. Albedo about 0.05, a little lighter than pure black.
export function tileMaterial( tex ) {

	return tideMaterial( {
		name: 'ship tiles', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.7, metalness: 0,
		textures: { tileAlb: tex.tileAlb, tileNrm: tex.tileNrm },
		surface: /* wgsl */`
	let p = in.vs.vL;
	let ln = normalize( in.vs.vLN );
	let a = abs( ln );
	let useY = a.y >= a.x && a.y >= a.z;
	let useX = a.x >= a.z;
	let q = shPlane( p, ln ) / ${ TILE_METRES.toFixed( 2 ) };
	let ta = textureSample( tileAlb, smpAnisoRepeat, q );
	let tn = textureSample( tileNrm, smpAnisoRepeat, q );
	let eu = select( select( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ), useX ), vec3f( 1.0, 0.0, 0.0 ), useY );
	let ev = select( select( vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 1.0, 0.0 ), useX ), vec3f( 0.0, 0.0, 1.0 ), useY );
	let g = ( tn.xy - 0.5 ) / ${ GRAD.toFixed( 3 ) };
	let nc = normalize( ln - ( eu * g.x + ev * g.y ) );
	s.normal = shRot( draw.model ) * nc;
	// the 2.4 m patch repeats, so every 1.2 m panel gets its own tone and gloss from its world position, plus a slow drift
	let salt = dot( a, vec3f( 7.0, 13.0, 29.0 ) );
	let pid = floor( q * 2.0 );
	let h1 = hash21( pid + vec2f( salt, salt * 0.37 ) );
	let h2 = hash21( pid.yx * 1.31 + vec2f( salt * 0.61, 4.0 ) );
	let drift = mx_fractal_noise_float3( p * 0.42, 3, 2.0, 0.5 );
	s.albedo = ta.rgb * ( 0.8 + 0.4 * h1 ) * ( 1.0 + 0.3 * drift );
	s.roughness = clamp( ta.a + ( h2 - 0.5 ) * 0.28 + 0.1 * drift, 0.3, 0.95 );
	s.metalness = 0.0;
	s.ao = tn.z;
	s.specularIntensity = 0.7;
	let key = sat( dot( frame.sunColor, vec3f( 0.3, 0.59, 0.11 ) ) / 3.0 );
	s.emissive = shRim( in.N, in.V, frame.sunDir, key );
`,
	} );

}

// Reinforced carbon: dark radiator wells and frames, with a satin protective finish.
export function carbonMaterial() {

	return tideMaterial( {
		name: 'ship carbon', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.5, metalness: 0,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let n = mx_fractal_noise_float3( p * 9.0, 2, 2.0, 0.5 );
	let big = mx_fractal_noise_float3( p * 0.6, 2, 2.0, 0.5 );
	s.albedo = vec3f( 0.038, 0.043, 0.05 ) * ( 0.9 + 0.14 * sat( n + 0.5 ) ) * ( 1.0 + 0.2 * big );
	s.roughness = 0.38 + 0.1 * n;
	s.metalness = 0.35;
	s.emissive = s.albedo * 0.015;
`,
	} );

}

// Copper service bands: metallic reflections carry their warm colour.
export function edgeMaterial() {

	return tideMaterial( {
		name: 'ship wing edge', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.5, metalness: 0,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let n = mx_fractal_noise_float3( p * 14.0, 2, 2.0, 0.5 );
	s.albedo = vec3f( 0.58, 0.23, 0.085 ) * ( 0.94 + 0.08 * n );
	s.roughness = 0.28 + 0.045 * n;
	s.metalness = 0.88;
	s.emissive = s.albedo * 0.012;
`,
	} );

}

// ---- the cabin: lit by its own lamps ( src/cockpit/CabinLights.js: the strips, the screens, the door and aisle lamps ) plus a
// soft fill, so it reads at the default exposure while the sky outside stays bright. Unlit materials: the colour is
// albedo x ( fill + the sum of the lamps ), in the eye frame.
const fl = ( x ) => x.toFixed( 4 );

// The sliding leaves: colour r is the door's index in DOORS, g the leaf's side ( -1 | 1 ), b its axis ( 0 'z', 1 'x' ).
// The open fractions of up to eight doors arrive in doorOpenA and doorOpenB ( Ship.updateDoors ); each leaf slides into its
// pocket by its door's fraction of a half width plus the 6 cm overlap the collision allows for.
export const DOOR_MAX = 8;
if ( DOORS.length > DOOR_MAX ) throw new Error( `ShipMaterials: ${ DOORS.length } doors, the door shader carries ${ DOOR_MAX }` );
const DOOR_OPEN = /* wgsl */`array<f32,${ DOOR_MAX }>( mat.doorOpenA.x, mat.doorOpenA.y, mat.doorOpenA.z, mat.doorOpenA.w, mat.doorOpenB.x, mat.doorOpenB.y, mat.doorOpenB.z, mat.doorOpenB.w )`;
const DOOR_VERT = `
 let index=min(u32(v.color.r+0.5),${ DOORS.length - 1 }u);
 let widths=array<f32,${ DOORS.length }>(${DOORS.map(d=>(d.width/2+0.06).toFixed(4)).join(',')});
 let opens=${ DOOR_OPEN };
 let offset=v.color.g*opens[index]*widths[index];
 v.position.x+=select(offset,0.0,v.color.b>0.5);
 v.position.z+=select(0.0,offset,v.color.b>0.5);
`;
// The leaves' face, drawn in each leaf's own frame ( e metres in from its meeting edge, hf metres above the deck ) so it
// rides with the leaf: a brushed steel skin ( metal_panel 3 ) with a painted field between a raised kick panel and a top
// band, panel grooves, a black rubber seal on the meeting edge with yellow and black chevrons beside it ( the two leaves
// make them meet as arrowheads ), a smoked vision strip and a status lamp that is red shut, amber moving and green open.
const DOOR_PICK = /* wgsl */`
	let di = min( u32( in.color.r + 0.5 ), ${ DOORS.length - 1 }u );
	let dC = array<vec4f,${ DOORS.length }>( ${ DOORS.map( ( d ) => `vec4f( ${ fl( d.x ) }, ${ fl( d.z ) }, ${ fl( d.width / 2 ) }, ${ d.axis === 'x' ? '1.0' : '0.0' } )` ).join( ', ' ) } )[ di ];
	let dOpen = ${ DOOR_OPEN }[ di ];
	let dSide = select( -1.0, 1.0, in.color.g > 0.0 );
	let dAlong = select( c.hull.x - dC.x, c.hull.z - dC.y, dC.w > 0.5 );
	let de = dSide * dAlong - dOpen * ( dC.z + 0.06 ); // from the meeting edge, into the leaf
	let dhf = c.hull.y + 0.95;
	let dW = dC.z;
	// a front or back face of the leaf ( the edges keep the plain skin )
	let dDepth = select( vec3f( 0.0, 0.0, 1.0 ), vec3f( 1.0, 0.0, 0.0 ), dC.w > 0.5 );
	let dFace = smoothstep( 0.6, 0.8, abs( dot( baseNormal, dDepth ) ) );
	var dc = c;
	dc.uv = vec2f( de, dhf );
	var sf = surf_metal_panel( dc );
	let kindId = 0;
	let softGain = 0.0;
	let fpd = max( c.footprint, 0.0003 );
	// leaf zones: the seal ( 0 .. 0.035 ), the chevron stile ( to 0.14 ), the field, the kick panel ( below 0.62 ) and top band ( above 1.98 )
	let seal = 1.0 - smoothstep( 0.035 - fpd, 0.035 + fpd, de );
	let stile = smoothstep( 0.035 - fpd, 0.035 + fpd, de ) * ( 1.0 - smoothstep( 0.14 - fpd, 0.14 + fpd, de ) );
	let bandK = 1.0 - smoothstep( 0.62 - fpd, 0.62 + fpd, dhf );
	let bandT = smoothstep( 1.98 - fpd, 1.98 + fpd, dhf );
	let field = ( 1.0 - seal ) * ( 1.0 - stile ) * ( 1.0 - bandK ) * ( 1.0 - bandT );
	// grooves: 4 mm wide, along the stile line, the band lines, a mid rail at 1.30 m and 6 cm in from the pocket edge
	let gw = 0.002;
	let gd = vec4f( de - 0.14, dhf - 0.62, dhf - 1.98, min( abs( dhf - 1.30 ), abs( de - ( dW - 0.06 ) ) ) );
	let gAA = fpd * 0.75;
	let groove = max( max( 1.0 - smoothstep( gw - gAA, gw + gAA, abs( gd.x ) ), 1.0 - smoothstep( gw - gAA, gw + gAA, abs( gd.y ) ) ), max( 1.0 - smoothstep( gw - gAA, gw + gAA, abs( gd.z ) ), ( 1.0 - smoothstep( gw - gAA, gw + gAA, gd.w ) ) * step( 0.14, de ) * step( 0.62, dhf ) * step( dhf, 1.98 ) ) ) * dFace;
	// the groove's walls tilt the normal toward its centre line ( in leaf e, hf; e runs along the face's +u times the side )
	let gx = select( 0.0, sign( gd.x ), abs( gd.x ) < gw * 2.5 ) + select( 0.0, sign( de - ( dW - 0.06 ) ), abs( de - ( dW - 0.06 ) ) < gw * 2.5 );
	let gy = select( 0.0, sign( gd.y ), abs( gd.y ) < gw * 2.5 ) + select( 0.0, sign( gd.z ), abs( gd.z ) < gw * 2.5 ) + select( 0.0, sign( dhf - 1.30 ), abs( dhf - 1.30 ) < gw * 2.5 );
	let gK = ( 1.0 - smoothstep( 0.001, 0.004, fpd ) ) * dFace;
	var nT = sf.nT / max( sf.nT.z, 1e-3 );
	nT += vec3f( - gx * dSide * 0.5, - gy * 0.5, 0.0 ) * gK * select( 0.0, 1.0, max( abs( gd.x ), min( abs( gd.y ), abs( gd.z ) ) ) < gw * 2.5 || abs( dhf - 1.30 ) < gw * 2.5 || abs( de - ( dW - 0.06 ) ) < gw * 2.5 );
	// the painted field: the ship's blue-grey, satin, a little worn round the mid rail where hands push
	let paint = vec3f( 0.24, 0.27, 0.30 ) * ( 0.95 + 0.1 * mx_noise_float3( c.hull * vec3f( 3.0, 0.7, 3.0 ) ) );
	let pushWear = smoothstep( 0.5, 0.9, mx_noise_float3( vec3f( de * 30.0, dhf * 12.0, f32( di ) ) ) * 0.5 + 0.5 ) * exp( - pow( ( dhf - 1.2 ) / 0.25, 2.0 ) ) * exp( - de / 0.35 );
	let fieldP = field * dFace * ( 1.0 - pushWear * 0.7 );
	sf.albedo = mix( sf.albedo, paint, fieldP );
	sf.metal = mix( sf.metal, 0.0, fieldP );
	sf.rough = mix( sf.rough, 0.42, fieldP );
	// chevrons: 45 degree stripes 60 mm apart, mirrored by the side so they point up the seam; scuffed at the toe
	let sw = ( dhf - ( de - 0.035 ) ) / 0.085;
	let st = abs( fract( sw ) - 0.5 ) * 2.0;
	let stW = fpd / 0.04;
	let yel = mix( smoothstep( 0.5 - stW, 0.5 + stW, st ), 0.5, sat( stW * 2.0 - 0.5 ) );
	let chWorn = smoothstep( 0.62, 0.8, mx_noise_float3( vec3f( de * 80.0, dhf * 40.0, f32( di ) * 3.0 ) ) * 0.5 + 0.5 + 0.35 * exp( - dhf / 0.12 ) );
	let chev = stile * dFace * ( 1.0 - chWorn );
	sf.albedo = mix( sf.albedo, mix( vec3f( 0.03, 0.03, 0.032 ), vec3f( 0.62, 0.43, 0.06 ), yel ), chev );
	sf.metal = mix( sf.metal, 0.0, chev );
	sf.rough = mix( sf.rough, 0.48, chev );
	// the seal: black rubber with a fine rib
	let rib = 0.5 + 0.5 * sin( dhf * 900.0 ) * ( 1.0 - smoothstep( 0.0004, 0.002, fpd ) );
	sf.albedo = mix( sf.albedo, vec3f( 0.022 ) * ( 0.85 + 0.3 * rib ), seal );
	sf.metal = mix( sf.metal, 0.0, seal );
	sf.rough = mix( sf.rough, 0.75, seal );
	// the vision strip: smoked glass 60 mm wide from 1.05 to 1.85 m, 0.2 m in, in a bright steel bezel
	let vq = vec2f( de - 0.235, dhf - 1.45 );
	let vd = length( max( abs( vq ) - vec2f( 0.03, 0.40 ) + 0.012, vec2f( 0.0 ) ) ) - 0.012;
	let glassM = ( 1.0 - smoothstep( - fpd, fpd, vd ) ) * dFace;
	let bezel = ( 1.0 - smoothstep( 0.006 - fpd, 0.006 + fpd, abs( vd - 0.006 ) ) ) * dFace;
	sf.albedo = mix( sf.albedo, vec3f( 0.62, 0.63, 0.64 ), bezel );
	sf.metal = mix( sf.metal, 1.0, bezel );
	sf.rough = mix( sf.rough, 0.25, bezel );
	nT += vec3f( select( 0.0, sign( vq.x ), abs( vq.x ) > abs( vq.y ) - 0.37 ) * dSide, select( 0.0, sign( vq.y ), abs( vq.x ) <= abs( vq.y ) - 0.37 ), 0.0 ) * bezel * 0.6 * gK;
	sf.albedo = mix( sf.albedo, vec3f( 0.008, 0.01, 0.012 ), glassM );
	sf.metal = mix( sf.metal, 0.0, glassM );
	sf.rough = mix( sf.rough, 0.06, glassM );
	sf.ao = mix( sf.ao, 1.0, glassM ) * ( 1.0 - 0.6 * groove );
	sf.albedo *= 1.0 - 0.6 * groove;
	// the status lamp: a 140 mm bar in the top band above the strip
	let lq = vec2f( de - 0.27, dhf - 2.08 );
	let lampD = length( max( abs( lq ) - vec2f( 0.07, 0.012 ) + 0.006, vec2f( 0.0 ) ) ) - 0.006;
	let lamp = ( 1.0 - smoothstep( - fpd, fpd, lampD ) ) * dFace;
	let lampCol = select( select( vec3f( 1.0, 0.55, 0.08 ), vec3f( 0.2, 1.0, 0.35 ), dOpen > 0.98 ), vec3f( 1.0, 0.12, 0.06 ), dOpen < 0.02 );
	sf.albedo = mix( sf.albedo, vec3f( 0.02 ), lamp );
	sf.nT = normalize( nT );
	let doorGlow = lampCol * lamp * 2.2 + vec3f( 0.05, 0.09, 0.11 ) * glassM * ( 0.6 + 0.4 * smoothstep( 1.1, 1.8, dhf ) );`;
export const doorMaterial = () => cabinMaterial('door');

// Interior surfaces come from the surface modules ( src/ship/interior/surface.js: the contract and the routing table ).
// kind 'panel' is the frame mesh: floor ( deck ), walls and bulkheads ( metal_panel 0 ), ceiling ( metal_panel 1 );
// 'door' the sliding leaves ( metal_panel 3 ); 'quilt' the wall mesh ( soft 8 in the crew lounge,
// metal_panel 0 elsewhere ); 'seat' the upholstery ( soft, colour r ).
// Bridge dressing ( src/ship/BridgeProps.js ): a part turns about a vertical axis through eye-frame ( aSpin.x, aSpin.y ) at
// aSpin.z rad/s from phase aSpin.w, in the vertex shader, so the orrery, gyro and probe turntable cost no extra draws.
export const PROP_SPIN_VERT = `
 if ( v.aSpin.z != 0.0 ) {
  let sa = frame.time * v.aSpin.z + v.aSpin.w;
  let cs = cos( sa ); let sn = sin( sa );
  let d = v.position.xz - v.aSpin.xy;
  v.position = vec3f( v.aSpin.x + d.x * cs - d.y * sn, v.position.y, v.aSpin.y + d.x * sn + d.y * cs );
  v.normal = vec3f( v.normal.x * cs - v.normal.z * sn, v.normal.y, v.normal.x * sn + v.normal.z * cs );
 }
`;
// 'props' palette ( vertex colour g, 0 keeps the kind's own albedo ): linear albedo, then metal, roughness, 1 = keep the
// panel micro-detail ( seams, wear ) or 0 = a plain finish ( leaves, soil, rubber, glass ).
export const PROP_PALETTE = [
	[ 0, 0, 0, 0, 0, 1 ],
	[ 0.62, 0.17, 0.03, 0, 0.5, 1 ], // 1 safety orange
	[ 0.045, 0.05, 0.055, 0, 0.55, 1 ], // 2 graphite
	[ 0.07, 0.2, 0.04, 0, 0.7, 0 ], // 3 leaf
	[ 0.78, 0.55, 0.24, 1, 0.3, 1 ], // 4 brass
	[ 0.62, 0.64, 0.64, 0, 0.35, 1 ], // 5 white ceramic
	[ 0.04, 0.09, 0.2, 0, 0.45, 1 ], // 6 survey blue
	[ 0.012, 0.014, 0.018, 0, 0.4, 0 ], // 7 dark glass, smoked
	[ 0.58, 0.59, 0.6, 1, 0.32, 1 ], // 8 brushed steel
	[ 0.06, 0.04, 0.025, 0, 0.95, 0 ], // 9 soil
	[ 0.66, 0.46, 0.03, 0, 0.5, 1 ], // 10 hazard yellow
	[ 0.022, 0.022, 0.024, 0, 0.8, 0 ], // 11 rubber, cable
	[ 0.05, 0.28, 0.3, 0.5, 0.35, 1 ], // 12 teal anodised
	[ 0.12, 0.3, 0.06, 0, 0.6, 0 ], // 13 young leaf
];

export function cabinMaterial( kind ) {

	const props = kind === 'props';
	const quilt = kind === 'quilt', seat = kind === 'seat', door = kind === 'door', panel = ! ( quilt || seat || door );
	const kinds = panel ? [ 'metal_panel', 'deck' ] : door ? [ 'metal_panel' ] : quilt ? [ 'soft', 'metal_panel' ] : [ 'soft' ];
	const textures = Object.assign( {}, ...kinds.map( surfTextures ) );
	const variant = seat ? 'in.color.r' : quilt ? '0.0' : door ? '3.0' : 'select( select( 0.0, 1.0, baseNormal.y < -0.7 ), 2.0, in.color.r > 1.5 )';
	// the frame mesh's furniture in the quarters, galley and mess reads as cabinetry ( metal_panel 4 ), clear of the door portals
	const portals = DOORS.map( ( d ) => `( abs( c.hull.${ d.axis === 'z' ? 'x' : 'z' } - ${ fl( d.axis === 'z' ? d.x : d.z ) } ) < ${ fl( d.width / 2 + 0.45 ) } && abs( c.hull.${ d.axis === 'z' ? 'z' : 'x' } - ${ fl( d.axis === 'z' ? d.z : d.x ) } ) < 0.35 )` ).join( ' || ' );
	const cabinetry = panel && ! props ? /* wgsl */`
	let habitat = c.zone == 4.0 || c.zone == 6.0 || c.zone == 7.0;
	if ( habitat && c.variant < 0.5 && c.hull.y < 1.2 && ! ( ${ portals } ) ) { c.variant = 4.0; }` : '';
	const pick = door ? DOOR_PICK : panel ? /* wgsl */`${ cabinetry }
	let isFloor = baseNormal.y > 0.7 && p.y < -1.55;
	var sf: Surf;
	var kindId = 0;
	if ( isFloor ) { sf = surf_deck( c ); kindId = 1; } else { sf = surf_metal_panel( c ); }${ props ? /* wgsl */`
	let palId = u32( in.color.g + 0.5 );
	if ( palId > 0u ) {
		let pals = array<vec4f, ${ PROP_PALETTE.length }>( ${ PROP_PALETTE.map( ( q ) => `vec4f( ${ q.slice( 0, 3 ).map( fl ).join( ', ' ) }, ${ fl( q[ 3 ] ) } )` ).join( ', ' ) } );
		let fin = array<vec2f, ${ PROP_PALETTE.length }>( ${ PROP_PALETTE.map( ( q ) => `vec2f( ${ fl( q[ 4 ] ) }, ${ fl( q[ 5 ] ) } )` ).join( ', ' ) } );
		let pl = pals[ palId ]; let fn2 = fin[ palId ];
		let detail = clamp( dot( sf.albedo, vec3f( 0.3333 ) ) / 0.33, 0.6, 1.3 );
		sf.albedo = pl.rgb * mix( 1.0, detail, fn2.y );
		sf.metal = pl.a;
		sf.rough = mix( fn2.x, clamp( sf.rough * fn2.x / 0.45, 0.05, 1.0 ), fn2.y * 0.5 );
		if ( fn2.y < 0.5 ) { sf.nT = vec3f( 0.0, 0.0, 1.0 ); sf.ao = 1.0; }
	}` : '' }
	let softGain = 0.0;` : quilt ? /* wgsl */`
	// the wall mesh: quilted insulation only in the crew lounge, plated bulkhead ( metal_panel 0 ) or the lived-in rooms'
	// finishes everywhere else ( the aft benches and their padded band went when the aft common room joined engineering )
	let padded = c.zone == 2.0;
	var sf: Surf;
	var kindId = 0;
	if ( padded ) { var cs = c; cs.variant = 8.0; sf = surf_soft( cs ); kindId = 2; } else { sf = surf_metal_panel( c ); }
	let softGain = select( 0.0, 1.0, padded );` : /* wgsl */`
	let sf = surf_${ kinds[ 0 ] }( c );
	let kindId = ${ KINDS.indexOf( kinds[ 0 ] ) };
	let softGain = ${ seat ? '1.0' : '0.0' };`;
	return new Material( {
		name: 'ship cabin ' + kind, modules: [ shipModule, interiorLightingModule(), cabinLightsModule, surfaceCoreModule, ...kinds.map( surfKindModule ) ], varyings: VARY, vertex: door ? DOOR_VERT + VERT : props ? PROP_SPIN_VERT + VERT : VERT, lit: false, receiveShadows: false, vertexColors: true, attributes: props ? { aSpin: 'vec4f' } : {},
		uniforms: door ? { doorOpenA: [ 'vec4f', [ 0, 0, 0, 0 ] ], doorOpenB: [ 'vec4f', [ 0, 0, 0, 0 ] ] } : {},
		textures,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let baseNormal = normalize( in.vs.vLN );
	${ seat || ( panel && ! props ) ? 'var' : 'let' } c = sxCtx( p, baseNormal, ${ variant } );
	${ seat ? 'c.tilt = in.color.gb; // the seat part\'s recline ( interior/seating.js ), undone by the soft surface' : '' }
	${ pick }
	let n = sxNormal( c, sf );
	let metal = sat( sf.metal );
	let rough = clamp( sf.rough, 0.04, 1.0 );
	let f0 = mix( vec3f( 0.04 ), sf.albedo, metal );
	let ao = sat( sf.ao );
	var acc = vec3f( 0.0 );
	var spec = vec3f( 0.0 );
	let V = transpose( shRot( draw.model ) ) * in.V;
	{
		let cl = cabinLightsEval( p, n, V, rough, f0, 1.0 );
		acc += cl.diffuse;
		spec += cl.spec;
	}
	spec *= ( 1.0 - 0.8 * max( - baseNormal.y, 0.0 ) ) * mix( 1.0, ao, 0.7 ); // satin crown, polished deck; cavities hold no highlight
	let fill = vec3f( 0.12, 0.15, 0.19 ) + vec3f( 0.025, 0.04, 0.06 ) * ( 0.5 + 0.5 * n.y );
	var alb = sf.albedo * ${ PATH_GAIN.cabin.toFixed( 4 ) } * ( 1.0 - metal ) * ao;
	// Analytic contact occlusion grounds furniture on the continuous floor without new shadow passes.
	let ground = step( p.y, -1.62 ) * max( n.y, 0.0 );
	var contact = 1.0;
	${ [ [ - 3.85, 10, 0.42, 2.4 ], [ 3.8, 9.6, 0.42, 2.5 ], [ - 3.1, 19.2, 0.55, 0.9 ], [ 3.1, 19.2, 0.55, 0.9 ], [ 0, - 3.4, 0.5, 0.5 ] ].map( ( [ x, z, w, d ] ) => `{
		let distance = length( max( abs( p.xz - vec2f( ${ fl( x ) }, ${ fl( z - SEAT.z ) } ) ) - vec2f( ${ fl( w ) }, ${ fl( d ) } ), vec2f( 0.0 ) ) );
		contact *= 1.0 - ground * 0.42 * exp( - distance / 0.18 );
	}` ).join( '\n\t' ) }
	alb *= contact;
	let rot = shRot( draw.model );
	let L = transpose( rot ) * frame.sunDir;
	let windowLight = cabinWindow( p, L );
	let direct = frame.sunColor * windowLight * ( 0.035 + 0.32 * max( dot( n, L ), 0.0 ) );
	let R = reflect( - V, n );
	let fresnel = f0 + ( 1.0 - f0 ) * pow( 1.0 - max( dot( n, V ), 0.0 ), 5.0 );
	let outside = cabinWindow( p, R );
	let reflection = ( shCelestial( rot * R, rough ) * outside + cabinDisplayReflection( p, R, rough ) ) * fresnel * ${ seat ? '0.08' : quilt ? 'mix( 0.7, 0.06, softGain )' : '0.7' } * contact * mix( 1.0, ao, 0.7 );
	// metals reflect the lit cabin round them: the fill as an ambient specular, by the same path gain as the diffuse, so bare metal
	// is not black between the lamps' highlights ( dielectrics keep today's balance: the term scales with metalness )
	let ambientSpec = fill * fresnel * metal * ${ PATH_GAIN.cabin.toFixed( 4 ) } * ( 1.0 - 0.4 * rough ) * ao * contact;
	s.albedo = vec3f( 0.0 );
	// The opening lifts manual exposure for the galaxy. Keep practical cabin lighting dark-adapted.
	s.emissive = ( alb * ( fill + acc + direct ) + ambientSpec + spec * ${ seat ? '0.2' : quilt ? 'mix( 1.0, 0.15, softGain )' : '1.0' } + reflection ) * 0.35 / max( 1.0, frame.exposure * frame.exposure );
	${ door ? 's.emissive += doorGlow * 0.35 / max( 1.0, frame.exposure * frame.exposure );' : '' }
	${ SURF_DEBUG ? `{ let dbg = sxDebug( ${ SURF_DEBUG }, c, sf, n, kindId ); if ( dbg.x >= 0.0 ) { s.emissive = dbg * 0.35 / max( 1.0, frame.exposure * frame.exposure ); } }` : '' }
`,
	} );

}

// the glowing ceiling and wall strips
export function cabinLightMaterial() {

	return new Material( {
		name: 'ship cabin lights', modules: [ shipModule ], varyings: VARY, vertex: VERT, lit: false, receiveShadows: false,
		surface: /* wgsl */`
	s.albedo = vec3f( 0.0 );
	s.emissive = select( vec3f( 0.25, 0.65, 1.0 ), vec3f( 1.0, 0.66, 0.32 ), in.vs.vL.z > 3.0 ) * 1.8 / max(1.0, frame.exposure);
`,
	} );

}

export function shipLabelMaterial( texture, interior = false ) {
	const make = interior ? o => new Material( o ) : tideMaterial;
	return make( {
		name: 'Asterline markings', lit: false, receiveShadows: false, alphaTest: 0.2,
		textures: { lettering: texture },
		surface: `let t = textureSample( lettering, smpAnisoClamp, in.uv ); s.alpha = t.a; s.albedo = vec3f( 0.0 ); s.emissive = t.rgb * ${ interior ? '0.5' : '0.2' };`,
	} );
}

// Cockpit interior: charcoal soft-touch console (albedo ~0.07, roughness 0.7), one recessed panel, two rows of six
// switch guards and two dim display strips, all on a grid and symmetric about the centre line; the lip catches the disk.
export function cockpitMaterial() {

	return tideMaterial( {
		name: 'ship cockpit', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.7, metalness: 0,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let ln = normalize( in.vs.vLN );
	let top = smoothstep( 0.55, 0.8, ln.y );
	let ax = abs( p.x );
	var alb = vec3f( 0.07, 0.072, 0.078 );
	var rough = 0.7;
	var emi = vec3f( 0.0 );
	// switch guards: 6 per row, at x = +-0.12, 0.36, 0.6, rows at z -5.5 and -5.3
	let gx = abs( ax - 0.36 ) - 0.24; // distance pattern: 0.12, 0.36, 0.6
	let gxs = abs( fract( ( ax - 0.12 ) / 0.24 + 0.5 ) - 0.5 ) * 0.24;
	let inRow = step( ax, 0.66 );
	let rowA = 1.0 - smoothstep( 0.036, 0.042, abs( p.z + 5.5 ) );
	let rowB = 1.0 - smoothstep( 0.036, 0.042, abs( p.z + 5.3 ) );
	let guard = ( 1.0 - smoothstep( 0.056, 0.064, gxs ) ) * max( rowA, rowB ) * inRow * top;
	alb = mix( alb, vec3f( 0.16, 0.165, 0.175 ), guard );
	rough = mix( rough, 0.4, guard );
	// recessed central panel
	let rec = shBox( p, vec3f( 0.0, 0.4, -4.85 ), vec3f( 0.14, 0.05, 0.1 ) ) * top;
	let recRim = shBox( p, vec3f( 0.0, 0.4, -4.85 ), vec3f( 0.155, 0.05, 0.115 ) ) * top * ( 1.0 - rec );
	alb = mix( alb, vec3f( 0.03, 0.03, 0.033 ), rec );
	alb = mix( alb, vec3f( 0.12, 0.125, 0.135 ), recRim );
	emi += vec3f( 1.0, 0.82, 0.55 ) * 0.02 * rec * step( 0.5, fract( p.x * 35.0 ) );
	// two display strips, dim warm white
	let disp = max( shBox( p, vec3f( -0.45, 0.4, -5.05 ), vec3f( 0.2, 0.05, 0.07 ) ), shBox( p, vec3f( 0.45, 0.4, -5.05 ), vec3f( 0.2, 0.05, 0.07 ) ) ) * top;
	alb = mix( alb, vec3f( 0.01 ), disp );
	emi += vec3f( 1.0, 0.82, 0.55 ) * 0.045 * disp * ( 0.7 + 0.3 * sin( p.z * 260.0 ) );
	// the lip and rails catch the key light: smoother
	let lip = step( p.z, -5.6 ) + step( 1.1, ax );
	rough = mix( rough, 0.38, sat( lip ) );

	s.albedo = alb;
	s.roughness = rough;
	s.metalness = 0.0;
	s.emissive = emi;
`,
	} );

}

// Window pane in front of the pilot: only a faint Fresnel reflection of the console displays (an additive ghost).
export function paneMaterial() {

	return tideMaterial( {
		name: 'ship cockpit pane', modules: [ shipModule ], varyings: VARY, vertex: VERT,
		lit: false, transparent: true, blending: 'additive', side: 'double', depthWrite: false, velocityWeight: 0,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let eye = vec3f( 0.0, 1.2, -4.2 );
	let d = p - eye;
	let c = abs( dot( normalize( d ), vec3f( 0.0, 0.0, -1.0 ) ) );
	let fres = 0.04 + 0.96 * pow( 1.0 - c, 5.0 );
	// where the mirrored ray lands on the console top (y 0.4)
	let r = vec3f( d.x, d.y, - d.z );
	let t = ( 0.4 - p.y ) / min( d.y, -1e-3 );
	let h = p + r * t;
	let disp = max( shBox( vec3f( h.x, 0.4, h.z ), vec3f( -0.45, 0.4, -5.05 ), vec3f( 0.2, 0.05, 0.07 ) ), shBox( vec3f( h.x, 0.4, h.z ), vec3f( 0.45, 0.4, -5.05 ), vec3f( 0.2, 0.05, 0.07 ) ) );
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 1.0, 0.82, 0.55 ) * 0.045 * disp * clamp( fres * 6.0, 0.0, 1.0 ) * step( 0.0, t );
`,
	} );

}


// Dark coated glass: a tinted reflective coat over a black interior.
export function glassMaterial() {

	return tideMaterial( {
		name: 'ship glass', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.04, metalness: 0.5,
		defines: { CLEARCOAT: 1 },
		surface: /* wgsl */`
	s.albedo = vec3f( 0.006, 0.012, 0.018 );
	s.metalness = 0.08;
	s.roughness = 0.04;
	s.clearcoat = 1.0;
	s.clearcoatRoughness = 0.03;
	let fr = pow( 1.0 - sat( dot( in.N, in.V ) ), 3.0 );
	let p = in.vs.vL;
	let strip = exp(-pow((p.y - 1.52) / 0.025, 2.0)) + 0.5 * exp(-pow((p.y - 0.04) / 0.035, 2.0));
	let glow = exp(-pow((p.y - 1.6) / 0.35, 2.0));
	let ribs = smoothstep(0.03,0.07,abs(fract((p.x+p.z)*1.8)-0.5));
	// A shallow parallax view of the lit observation deck behind the coated pane.
    let into=-(transpose(shRot(draw.model))*in.V);
    let depth=clamp((-0.95-p.y)/min(into.y,-0.08),0.0,4.0);
    let deck=p+into*depth;
    let grid=shGrid(deck.xz,vec2f(0.9,0.9),0.015).x;
    let floorLight=vec3f(0.012,0.037,0.052)*(0.55+0.45*abs(into.y))*(1.0-grid*0.18);
    let interior=vec3f(0.10,0.27,0.35)*strip*ribs+floorLight+vec3f(0.018,0.025,0.03)*glow;
    s.emissive=interior*(1.0-fr);
`,
	} );

}

// Dark nickel alloy struts and fittings, brushed.
export function metalMaterial() {

	return tideMaterial( {
		name: 'ship metal', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.4, metalness: 1,
		surface: /* wgsl */`
	let p = in.vs.vL;
	let brush = mx_noise_float3( p * vec3f( 30.0, 30.0, 4.0 ) );
	s.albedo = vec3f( 0.26, 0.27, 0.29 ) * ( 0.9 + 0.1 * brush );
	s.metalness = 0.95;
	s.roughness = 0.38 + 0.08 * brush;
`,
	} );

}

// Engine bells: tempered nickel alloy, blue and gold toward the lip, glowing with `heat` (0..1).
export function nozzleMaterial() {

	return tideMaterial( {
		name: 'ship nozzle', modules: [ shipModule ], varyings: VARY, vertex: VERT, roughness: 0.35, metalness: 1,
		uniforms: { heat: [ 'f32', 0 ] },
		surface: /* wgsl */`
	let p = in.vs.vL;
	let t = sat( ( p.z - ${ NOZZLE_Z.toFixed(4) } ) / ${ NOZZLE_LEN.toFixed(4) } );
	let n = mx_fractal_noise_float3( p * 5.0, 2, 2.0, 0.5 );
	let temper = mix( vec3f( 0.11, 0.115, 0.125 ), vec3f( 0.23, 0.15, 0.09 ), smoothstep( 0.6, 1.0, t ) );
	s.albedo = mix(temper, vec3f(0.12,0.18,0.30), exp(-pow((t-0.72)/0.13,2.0))) * ( 0.92 + 0.12 * n );
	s.metalness = 0.92;
	s.roughness = 0.38 + 0.08 * n + 0.1 * t;
	// thin hot rim right at the throat
	let rim = exp( - ( p.z - ${ (NOZZLES[0].exitZ-0.03).toFixed(4) } ) * ( p.z - ${ (NOZZLES[0].exitZ-0.03).toFixed(4) } ) / 0.008 );
	s.emissive = vec3f( 1.0, 0.45, 0.16 ) * mat.heat * 0.5 * rim * ( 0.7 + 0.5 * n );
`,
	} );

}

// A lens lit from inside: `emissive` set per frame (linear HDR).
export function lampMaterial( name, color ) {

	return tideMaterial( { name, color: rgb( 0.02, 0.02, 0.02 ), roughness: 0.2, emissive: color } );

}

// Additive plasma: the shape comes from the facing ratio and the axial falloff of a unit cone
// (z 0 at the nozzle, 1 at the tip), the colour from the blackbody LUT at `temp` K.
export function plumeMaterial( name, blackbody, { falloff = 1.6, sharp = 1.4, floor = 0.3, diamonds = 0, power = 4, temp = 9000 } = {} ) {

	return tideFadeMaterial( {
		name, modules: [ blackbody.module ], varyings: VARY, vertex: VERT,
		lit: false, transparent: true, blending: 'additive', side: 'double', depthWrite: false, velocityWeight: 0,
		uniforms: {
			temp: [ 'f32', temp ], power: [ 'f32', power ], len: [ 'f32', 8 ], seed: [ 'f32', 0 ], flick: [ 'f32', 1 ],
		},
		surface: /* wgsl */`
	let p = in.vs.vL;
	let t = clamp( p.z, 0.0, 1.0 );
	let facing = sat( dot( normalize( in.N ), normalize( in.V ) ) );
	let axial = pow( 1.0 - t, ${ falloff.toFixed( 3 ) } ) * smoothstep( 0.0, 0.03, t + 0.03 );
	let edge = ${ floor.toFixed( 3 ) } + ( 1.0 - ${ floor.toFixed( 3 ) } ) * pow( facing, ${ sharp.toFixed( 3 ) } );
	let dia = 1.0 + ${ diamonds.toFixed( 3 ) } * 0.45 * pow( 0.5 + 0.5 * cos( p.z * mat.len * 6.0 ), 3.0 ) * ( 1.0 - t );
	let fl = 1.0 + 0.22 * mx_noise_float3( vec3f( p.xy * 2.6, p.z * mat.len * 0.9 - frame.time * 32.0 + mat.seed ) );
	s.albedo = vec3f( 0.0 );
	s.emissive = blackbodyColor( mat.temp ) * mat.power * mat.flick * axial * edge * dia * fl;
`,
	} );

}

// Fusion exhaust shell in vacuum: a very faint pale blue-violet sheath. Unit tube (z 0 at the nozzle, 1 at the far
// end, radius flaring from 1 to ~1.5), additive, depth tested. The opacity follows the angle between the view
// ray and the surface normal, so the silhouette dissolves and no cone outline shows; along the axis it falls off
// as exp( -metres / ef ) with animated noise streaking down the length, and optional shock diamonds near the nozzle.
export function exhaustMaterial( name, { ef = 7, sharp = 1.2, power = 0, diamonds = 0 } = {} ) {

	return tideFadeMaterial( {
		name, varyings: VARY, vertex: VERT,
		lit: false, transparent: true, blending: 'additive', side: 'double', depthWrite: false, velocityWeight: 0,
		uniforms: { power: [ 'f32', power ], len: [ 'f32', 30 ], seed: [ 'f32', 0 ], flick: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let p = in.vs.vL;
	let t = clamp( p.z, 0.0, 1.0 );
	let zm = t * mat.len; // metres past the nozzle
	let facing = abs( dot( normalize( in.N ), normalize( in.V ) ) );
	let edge = pow( smoothstep( 0.0, 0.85, facing ), ${ sharp.toFixed( 3 ) } );
	let axial = exp( - zm / ${ ef.toFixed( 3 ) } ) * smoothstep( 0.0, 0.03, t ) * ( 1.0 - smoothstep( 0.7, 1.0, t ) );
	let ang = atan2( p.y, p.x );
	let n1 = mx_fractal_noise_float3( vec3f( cos( ang ) * 1.4, sin( ang ) * 1.4, zm * 0.16 - frame.time * 34.0 + mat.seed ), 2, 2.1, 0.5 );
	let fl = clamp( 0.8 + 0.7 * n1, 0.25, 1.6 ) * mat.flick;
	// shock diamonds: slightly brighter bands every 1.7 m, fading after ~6 m
	let dia = 1.0 + ${ diamonds.toFixed( 3 ) } * pow( 0.5 + 0.5 * cos( ( zm - 1.1 ) * 3.7 ), 5.0 ) * exp( - zm / 3.2 );
	let col = mix( vec3f( 0.6, 0.66, 1.0 ), vec3f( 0.55, 0.5, 1.0 ), sat( zm / 8.0 ) );
	s.albedo = vec3f( 0.0 );
	s.emissive = col * mat.power * axial * edge * fl * dia;
`,
	} );

}

// The incandescent throat inside the bell: a small blue-white disc, additive, behind the bell wall.
export function throatMaterial() {

	return tideFadeMaterial( {
		name: 'throat glow', varyings: VARY, vertex: VERT,
		lit: false, transparent: true, blending: 'additive', side: 'double', depthWrite: false, velocityWeight: 0,
		uniforms: { power: [ 'f32', 0 ] },
		surface: /* wgsl */`
	let p = in.vs.vL;
	let r = length( p.xy );
	let core = exp( - r * r * 5.0 );
	let fl = 0.9 + 0.2 * mx_noise_float3( vec3f( p.xy * 3.0, frame.time * 45.0 ) );
	s.albedo = vec3f( 0.0 );
	s.emissive = mix( vec3f( 0.5, 0.62, 1.0 ), vec3f( 0.9, 0.95, 1.0 ), core ) * mat.power * ( 0.3 + 0.7 * core ) * fl * ( 1.0 - smoothstep( 0.8, 1.0, r ) );
`,
	} );

}

// Environment of deep space for the engine's lighting hooks: starlight, a faint cool fill and the
// glow of the accretion disk toward frame.sunDir (a lobe plus a thin band around the disk plane).
export function installSpaceLighting( starfield ) {

	const env = new ShaderModule( {
		name: 'space environment',
		uniforms: spaceLight,
		deps: [ surfaceModule, envProbeModule, ...( starfield ? [ starfield.module ] : [] ) ],
		code: /* wgsl */`
const SPACE_FILL: vec3f = vec3f( 0.78, 0.86, 1.0 );
// the probe's radiance as reflected and as diffuse light ( 1: as traced, the radiance the screen shows )
const ENV_PROBE_SPECULAR: f32 = 1.0;
const ENV_PROBE_DIFFUSE: f32 = 1.0;
// A soft presentation fill keeps the hull readable in otherwise unlit deep
// space. It is directional radiance, not albedo emission: curved surfaces and
// material roughness respond to it, and the disk still supplies the key light.
const SPACE_SOFT_KEY: vec3f = vec3f( -0.4364, 0.8729, -0.2182 );
// Reuse the tracer's HDR sky and its seed rotation. Mip filtering suppresses star
// sparkle on satin panels; glass retains the actual Milky Way and bright stars.
fn shSky( R: vec3f, roughness: f32 ) -> vec3f {
	return ${ starfield ? 'starsSample( R, clamp( roughness * 9.0, 0.0, 10.0 ) ) * 1.8' : 'frame.skyIrradiance' };
}
fn shCelestial( R: vec3f, roughness: f32 ) -> vec3f {
	let L = frame.sunDir;
	let w = 0.04 + roughness * roughness * 1.5;
	let lobe = exp( ( dot( R, L ) - 1.0 ) / w );
	let az = 0.5 + 0.5 * dot( normalize( R.xz + vec2f( 1e-4 ) ), normalize( L.xz + vec2f( 1e-4 ) ) );
	let dy = R.y - L.y;
	let band = exp( - dy * dy / ( 0.004 + roughness * roughness * 0.5 ) ) * az * az * az;
	let key = frame.sunColor*(0.5*lobe+0.1*band*shipSpaceLight.disk);
	// the environment probe, once it has a refresh, replaces the sky: the tracer's own view around the ship ( the lensed disk,
	// the Einstein ring, the star, the planets and the stars, Doppler shifted ), GGX prefiltered for this roughness. The key
	// light's lobe stays: it is the highlight of the disk's light as a broad area source, which the direct term's point light lacks
	if ( envProbe.weight <= 0.0 ) { return (key+shSky(R,roughness))*frame.envIntensity; }
	return (key+mix( shSky(R,roughness), envProbeRadiance( R, roughness ) * ENV_PROBE_SPECULAR, envProbe.weight ))*frame.envIntensity;
}
fn hookEnvSpecular( R: vec3f, roughness: f32 ) -> vec3f {
	// Broad cool sky bounce gives curved panels a readable reflection gradient.
	let softKey = exp( (dot(R,SPACE_SOFT_KEY)-1.0)/(0.09+roughness*roughness*0.7) );
	let fill = SPACE_FILL * (0.25 * pow( 0.5 + 0.5 * R.y, 2.0 ) + 2.8 * softKey);
	return shCelestial(R,roughness) + fill * frame.envIntensity;
}
fn hookEnvDiffuse( N: vec3f ) -> vec3f {
	let L = frame.sunDir;
	let wrap = pow( sat( dot( N, L ) * 0.5 + 0.5 ), 2.0 );
	// the probe's SH9 irradiance in place of the analytic sky ( it holds the disk's light too, so the disk's wrap is halved )
	let sky = mix( shSky( N, 1.0 ) * 0.3 + frame.skyIrradiance, envProbeIrradiance( N ) * ENV_PROBE_DIFFUSE, envProbe.weight );
	let probeSky = sky + frame.sunColor * ( 0.035 * INV_PI ) * wrap * ( 1.0 - 0.5 * envProbe.weight );
	return ( probeSky + SPACE_FILL * (0.12 + 0.36 * sat(dot(N,SPACE_SOFT_KEY))) ) * frame.envIntensity;
}
`,
	} );
	SceneLighting.set( 'envSpecular', env );
	SceneLighting.set( 'envDiffuse', env );

}
