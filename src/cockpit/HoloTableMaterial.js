import { Material } from '../engine/render/Material.js';
import { ShaderModule } from '../engine/gpu/Shader.js';
import { HOLO_TABLE } from './layout.js';

// The cartography table's one material: additive cyan glow, depth-tested against the cabin, never written to depth.
// Each vertex says what it belongs to in aParam.w ( HoloTable's GlowBuffer writes them ):
//   0 ribbon between two world points ( squeezed onto the table )   1 ribbon in table metres
//   2 dot   3 the hole ( dark disk, bright rim )   4 ring   5 cross   7 diamond     ( camera-facing sprites at world points )
//   6 plain triangle in table metres ( the emitter's lens and light cone )
//   9 label at a world point   10 label in table metres                           ( quads from the label atlas )
// World points are metres of the M grid around the hole; the vertex shader squeezes them radially, f( r ) = R k r / ( 1 + k r ),
// into the table's radius R ( k: the zoom, per M ). The mesh's model matrix ( origin-relative, from MeshRenderer ) puts the table
// metres in the cabin, so no absolute position is ever uploaded.

const f = ( x ) => x.toFixed( 5 );

// the radial squeeze, for the CPU ( picking, labels ) exactly as the shader does it
export function holoMapR( r, k, R ) {

	return R * k * r / ( 1 + k * r );

}

const holoModule = new ShaderModule( {
	name: 'holoTable',
	code: /* wgsl */`
fn holoMap( p: vec3f, k: f32, R: f32 ) -> vec3f {
	let r = length( p );
	if ( r < 1e-9 ) { return vec3f( 0.0 ); }
	return p * ( R * k / ( 1.0 + k * r ) );
}
`,
} );

export function holoMaterial( labels ) {

	const T = HOLO_TABLE;
	return new Material( {
		name: 'holo table', modules: [ holoModule ], lit: false, receiveShadows: false, vertexColors: true,
		transparent: true, blending: 'additive', depthWrite: false, side: 'double',
		attributes: { aOther: 'vec3f', aParam: 'vec4f' },
		varyings: { vUV: 'vec2f', vKind: 'f32', vH: 'vec3f' },
		uniforms: { hk: [ 'f32', 1 / 60 ], hR: [ 'f32', T.holoR ], hGain: [ 'f32', 1 ] },
		textures: { holoLabels: labels },
		vertex: /* wgsl */`
	let P = v.aParam;
	let kind = P.w;
	let M = v.model;
	let cam = frame.cameraPos;
	let sc = length( M[ 0 ].xyz ); // world units per table metre ( the ship group is scaled from metres )
	var H = v.position;
	var wp = vec3f( 0.0 );
	var uv = vec2f( 0.0 );
	if ( kind < 1.5 ) {
		// a ribbon: both ends to the cabin, then widened sideways to the eye
		var A = v.position;
		var B = v.aOther;
		if ( kind < 0.5 ) { A = holoMap( A, mat.hk, mat.hR ); B = holoMap( B, mat.hk, mat.hR ); }
		H = A;
		let wa = ( M * vec4f( A, 1.0 ) ).xyz;
		let wb = ( M * vec4f( B, 1.0 ) ).xyz;
		var d = wb - wa;
		d = d / max( length( d ), 1e-7 );
		var sd = cross( d, normalize( cam - wa ) );
		sd = sd / max( length( sd ), 1e-7 );
		let dist = distance( cam, wa );
		// at least ~1.3 px wide, so thin orbits stay unbroken lines rather than dashes of coverage
		let px = 2.0 * dist / ( abs( frame.proj[ 1 ][ 1 ] ) * frame.resolution.y );
		let w0 = P.z * sc * ( 1.0 + 0.5 * dist / sc );
		let w = max( w0, 1.3 * px );
		wp = wa + sd * P.x * w * 0.5;
		uv = vec2f( w0 / w, P.y ); // x: the coverage kept when widened, so a widened line is not brighter
	} else if ( kind > 5.5 && kind < 6.5 ) {
		wp = ( M * vec4f( H, 1.0 ) ).xyz;
	} else {
		// sprites and labels face the eye: the camera's right and up out of the view matrix
		let right = vec3f( frame.view[ 0 ][ 0 ], frame.view[ 1 ][ 0 ], frame.view[ 2 ][ 0 ] );
		let up = vec3f( frame.view[ 0 ][ 1 ], frame.view[ 1 ][ 1 ], frame.view[ 2 ][ 1 ] );
		if ( kind < 9.5 ) { H = holoMap( H, mat.hk, mat.hR ); }
		let wc = ( M * vec4f( H, 1.0 ) ).xyz;
		if ( kind < 8.5 ) {
			wp = wc + ( right * P.x + up * P.y ) * P.z * sc * 0.5;
			uv = P.xy;
		} else {
			let oth = v.aOther;
			wp = wc + ( right * ( oth.z + P.x * oth.x ) + up * ( P.z + ( P.y - 0.5 ) * oth.y ) ) * sc;
			uv = v.uv;
		}
	}
	o.vUV = uv;
	o.vKind = kind;
	o.vH = H;
	v.useWorld = true;
	v.worldPos = wp;
	// moves with the cabin: last frame's position is this one carried by the ship's motion, so TAA sees no smear
	v.prevWorldPos = wp + ( v.prevModel * vec4f( H, 1.0 ) ).xyz - ( M * vec4f( H, 1.0 ) ).xyz;
	v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
`,
		surface: /* wgsl */`
	let lab = textureSample( holoLabels, smpLinearClamp, in.vs.vUV );
	let kind = in.vs.vKind;
	let uv = in.vs.vUV;
	let H = in.vs.vH;
	let d = length( uv );
	var a = 0.0;
	var scanK = 1.0;
	if ( kind < 1.5 ) {
		a = ( 1.0 - smoothstep( 0.2, 1.0, abs( uv.y ) ) ) * uv.x;
	} else if ( kind < 2.5 ) {
		a = ( exp( - d * d * 9.0 ) * 1.5 + exp( - d * d * 2.5 ) * 0.3 ) * ( 1.0 - smoothstep( 0.8, 1.0, d ) );
	} else if ( kind < 3.5 ) {
		// the hole: dark inside the shadow, a thin photon rim, a soft glow outside
		a = ( 1.0 - smoothstep( 0.02, 0.1, abs( d - 0.58 ) ) ) * 1.2 + smoothstep( 0.55, 0.62, d ) * ( 1.0 - smoothstep( 0.62, 1.0, d ) ) * 0.35;
	} else if ( kind < 4.5 ) {
		a = 1.0 - smoothstep( 0.0, 0.13, abs( d - 0.8 ) );
	} else if ( kind < 5.5 ) {
		a = max( 1.0 - smoothstep( 0.0, 0.17, abs( uv.x - uv.y ) ), 1.0 - smoothstep( 0.0, 0.17, abs( uv.x + uv.y ) ) ) * ( 1.0 - smoothstep( 0.75, 0.95, d ) );
	} else if ( kind < 6.5 ) {
		a = 1.0;
	} else if ( kind < 7.5 ) {
		let m = abs( uv.x ) + abs( uv.y );
		a = ( 1.0 - smoothstep( 0.0, 0.14, abs( m - 0.68 ) ) ) + ( 1.0 - smoothstep( 0.0, 0.3, m ) ) * 0.9;
	} else {
		a = lab.a * 0.55; // text stays crisp under bloom
		scanK = 0.3;
	}
	// the map's volume: a soft wall at the rim, the floor and the ceiling of the hologram ( map kinds only )
	var vol = 1.0;
	let mapped = kind < 0.5 || ( kind > 1.5 && kind < 5.5 ) || ( kind > 6.5 && kind < 7.5 ) || ( kind > 8.5 && kind < 9.5 );
	if ( mapped ) {
		vol = ( 1.0 - smoothstep( 0.96, 1.04, length( H.xz ) / mat.hR ) )
			* ( 1.0 - smoothstep( ${ f( T.holoUp - 0.06 ) }, ${ f( T.holoUp ) }, H.y ) )
			* ( 1.0 - smoothstep( ${ f( T.holoDown - 0.06 ) }, ${ f( T.holoDown ) }, - H.y ) );
	}
	// a slow scanline shimmer up the volume and a faint flicker
	let t = frame.time;
	let scan = 1.0 - scanK * ( 0.14 * ( 0.5 + 0.5 * sin( H.y * 90.0 - t * 4.0 ) ) + 0.12 * smoothstep( 0.92, 1.0, sin( H.y * 21.0 - t * 1.7 ) ) );
	let flick = 0.94 + 0.06 * sin( t * 47.0 ) * sin( t * 6.1 + 1.3 );
	s.albedo = vec3f( 0.0 );
	s.emissive = in.color.rgb * max( in.color.a, 0.0 ) * a * vol * scan * flick * mat.hGain;
	s.alpha = 1.0;
`,
	} );

}
