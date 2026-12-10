// Derived from Tidewater's src/sky/Environment.js and src/ocean/ComputeMips.js (MIT, Daniel Greenheck,
// https://github.com/dgreenheck/tidewater).
//
// The environment probe: the Kerr tracer renders the sky around the camera into a cube ( Trace.capture: the lensed disk, the
// Einstein ring, the star or the hole's shadow, the planets and the starfield, Doppler shifted for the ship's own motion ),
// which is GGX prefiltered into mips ( roughness r at mip r * ( LEVELS - 1 ), filtered importance sampling, Karis 2013 ) and
// projected into 9 SH coefficients of the cosine-convolved radiance ( Ramamoorthi & Hanrahan 2001 ) for the diffuse.
//
// The work is spread over frames, as Tidewater's: a few cube faces of tracing a frame, then the box mips, then one GGX level a
// frame into a back buffer, then the SH, and the back buffer becomes the lit one once complete. A whole refresh is about a
// dozen frames; one starts every `interval` seconds, and a jump ( a large move, a wormhole, a star system, time warp ) runs one
// at once.
//
// What the shaders read ( envProbeModule, a dependency of the ship's space lighting ):
//   fn envProbeRadiance( R: vec3f, roughness: f32 ) -> vec3f   prefiltered radiance along R
//   fn envProbeIrradiance( N: vec3f ) -> vec3f                 irradiance / PI around N
//   envProbe.weight                                            0 until the first refresh is complete ( the analytic sky until then )
// Directions are world axes: the floating render origin only translates, and the probe sits at the camera.

import { ShaderModule } from '../engine/gpu/Shader.js';
import { UniformBlock } from '../engine/gpu/Uniforms.js';
import { ComputeKernel } from '../engine/gpu/Compute.js';
import { Texture, StorageBuffer } from '../engine/gpu/Texture.js';
import { commonModule } from '../engine/render/wgsl/common.js';

export const LEVELS = 6; // prefiltered mips: size .. size / 32 texels, roughness 0, 0.2, .. 1
const SH_RES = 32; // source mip read for the irradiance ( texels per face edge )

const f = ( x ) => {

	const s = String( x );
	return s.includes( '.' ) || s.includes( 'e' ) ? s : s + '.0';

};

// cube face texel -> direction ( WebGPU / D3D cube conventions; y down in the face ). Trace.js has the same in envRay.
const CUBE_DIR = /* wgsl */`
fn envCubeDir( face: u32, x: u32, y: u32, size: u32 ) -> vec3f {
	let u = ( f32( x ) + 0.5 ) / f32( size ) * 2.0 - 1.0;
	let v = ( f32( y ) + 0.5 ) / f32( size ) * 2.0 - 1.0;
	var d: vec3f;
	switch ( face ) {
		case 0u: { d = vec3f( 1.0, -v, -u ); }
		case 1u: { d = vec3f( -1.0, -v, u ); }
		case 2u: { d = vec3f( u, 1.0, v ); }
		case 3u: { d = vec3f( u, -1.0, -v ); }
		case 4u: { d = vec3f( u, -v, 1.0 ); }
		default: { d = vec3f( -u, -v, -1.0 ); }
	}
	return normalize( d );
}
`;

// ---------------------------------------------------------------------------------- the module the materials read

export const envProbeUniforms = new UniformBlock( 'EnvProbeParams', {
	weight: [ 'f32', 0 ], // 0: no probe yet ( callers fall back to the analytic sky ), 1: the probe
	levels: [ 'f32', LEVELS - 1 ],
}, { label: 'env probe' } );

let _active = null; // the EnvProbe the shaders read
let _blankCube = null;
let _blankSH = null;
const blankCube = () => _blankCube || ( _blankCube = new Texture( { label: 'env probe blank', width: 4, height: 4, dimension: 'cube', format: 'rgba16float', usage: [ 'sample' ] } ) );
const blankSH = () => _blankSH || ( _blankSH = new StorageBuffer( { label: 'env probe blank SH', count: 9, type: 'vec4f' } ) );

export const envProbeModule = new ShaderModule( {
	name: 'env probe',
	deps: [ commonModule ],
	uniforms: envProbeUniforms,
	uniformName: 'envProbe',
	bindings: {
		envProbeCube: { texture: () => ( _active ? _active.texture : blankCube() ), viewDimension: 'cube' },
		envProbeSH: { storage: () => ( _active ? _active.shBuffer : blankSH() ), access: 'read', type: 'vec4f' },
	},
	code: /* wgsl */`
fn envProbeRadiance( R: vec3f, roughness: f32 ) -> vec3f {
	return textureSampleLevel( envProbeCube, smpLinearClamp, R, sat( roughness ) * envProbe.levels ).rgb;
}
fn envProbeIrradiance( N: vec3f ) -> vec3f {
	let d = N;
	let e = envProbeSH[ 0 ].rgb * 0.282095
		+ envProbeSH[ 1 ].rgb * 0.488603 * d.y + envProbeSH[ 2 ].rgb * 0.488603 * d.z + envProbeSH[ 3 ].rgb * 0.488603 * d.x
		+ envProbeSH[ 4 ].rgb * 1.092548 * d.x * d.y + envProbeSH[ 5 ].rgb * 1.092548 * d.y * d.z
		+ envProbeSH[ 6 ].rgb * 0.315392 * ( 3.0 * d.z * d.z - 1.0 ) + envProbeSH[ 7 ].rgb * 1.092548 * d.x * d.z
		+ envProbeSH[ 8 ].rgb * 0.546274 * ( d.x * d.x - d.y * d.y );
	return max( e, vec3f( 0.0 ) );
}
`,
} );

// ---------------------------------------------------------------------------------- the probe

export class EnvProbe {

	// trace: the Trace whose capture() fills the source cube. size: texels per face ( power of two, 32 .. 512 ).
	// facesPerStep: cube faces traced in one frame of a refresh. interval: seconds between refreshes.
	constructor( { trace, size = 128, facesPerStep = 2, interval = 0.5 } ) {

		this.trace = trace;
		this.size = size;
		this.facesPerStep = facesPerStep;
		this.interval = interval;
		this.timer = 0;
		this.step = - 1; // progress of the refresh under way ( -1: idle )
		this.primed = false;
		this.enabled = true;
		this.refreshes = 0; // completed refreshes ( tests, debugging )

		// the traced radiance ( mipmapped for the filtered importance sampling )
		this.source = new Texture( { label: 'envProbeSource', width: size, height: size, dimension: 'cube', format: 'rgba16float', mips: true, usage: [ 'sample', 'storage', 'copySrc' ] } );
		// prefiltered specular: front ( lit ) / back ( being filtered )
		const spec = ( n ) => new Texture( { label: n, width: size, height: size, dimension: 'cube', format: 'rgba16float', mips: LEVELS, usage: [ 'sample', 'storage' ] } );
		this.targets = [ spec( 'envProbeA' ), spec( 'envProbeB' ) ];
		this.front = 0;
		this.sh = [ new StorageBuffer( { label: 'envProbeSH_A', count: 9, type: 'vec4f' } ), new StorageBuffer( { label: 'envProbeSH_B', count: 9, type: 'vec4f' } ) ];

		this._build();
		this.mips = new ComputeMips( this.source, 'envProbeSource' );
		this.steps = this._buildSteps();

	}

	get texture() {

		return this.targets[ this.front ];

	}

	get shBuffer() {

		return this.sh[ this.front ];

	}

	// make this the probe the materials read ( they keep the analytic sky until its first refresh is complete )
	install() {

		_active = this;
		envProbeUniforms.set( 'weight', 0 );
		this.primed = false;

	}

	// stop reading the probe: back to the analytic sky
	uninstall() {

		if ( _active === this ) _active = null;
		envProbeUniforms.set( 'weight', 0 );

	}

	_build() {

		const size = this.size;

		// ---- GGX prefilter of level m ( roughness m / ( LEVELS - 1 ) ) into target t
		this.filterKernels = [ [], [] ];
		for ( let t = 0; t < 2; t ++ ) for ( let m = 0; m < LEVELS; m ++ ) {

			const rough = m / ( LEVELS - 1 );
			const lsize = Math.max( 1, size >> m );
			this.filterKernels[ t ].push( new ComputeKernel( {
				label: 'Env probe GGX ' + m,
				modules: [ commonModule ],
				bindings: {
					srcCube: { texture: this.source, viewDimension: 'cube' },
					outCube: { storageTexture: this.targets[ t ], access: 'write', view: { dimension: '2d-array', baseMipLevel: m, mipLevelCount: 1 } },
				},
				workgroupSize: [ 8, 8, 1 ],
				code: /* wgsl */`${ CUBE_DIR }
fn hammersley( i: u32, n: u32 ) -> vec2f {
	var b = i;
	b = ( b << 16u ) | ( b >> 16u );
	b = ( ( b & 0x55555555u ) << 1u ) | ( ( b & 0xAAAAAAAAu ) >> 1u );
	b = ( ( b & 0x33333333u ) << 2u ) | ( ( b & 0xCCCCCCCCu ) >> 2u );
	b = ( ( b & 0x0F0F0F0Fu ) << 4u ) | ( ( b & 0xF0F0F0F0u ) >> 4u );
	b = ( ( b & 0x00FF00FFu ) << 8u ) | ( ( b & 0xFF00FF00u ) >> 8u );
	return vec2f( f32( i ) / f32( n ), f32( b ) * 2.3283064365386963e-10 );
}
@compute @workgroup_size( WG_X, WG_Y, WG_Z ) fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	if ( gid.x >= ${ lsize }u || gid.y >= ${ lsize }u ) { return; }
	let N = envCubeDir( gid.z, gid.x, gid.y, ${ lsize }u );
${ m === 0 ? /* wgsl */`
	textureStore( outCube, gid.xy, gid.z, vec4f( textureSampleLevel( srcCube, smpLinearClamp, N, 0.0 ).rgb, 1.0 ) );
}` : /* wgsl */`
	// filtered importance sampling ( Karis 2013 / GPU Gems 3 ch. 20 ), N = V = R
	let alpha = ${ f( rough * rough ) };
	let a2 = alpha * alpha;
	let tb = basis( N );
	const COUNT = 96u;
	let saTexel = ${ f( 4 * Math.PI / ( 6 * size * size ) ) };
	var sum = vec3f( 0.0 );
	var wsum = 0.0;
	for ( var i = 0u; i < COUNT; i++ ) {
		let xi = hammersley( i, COUNT );
		let phi = TWO_PI * xi.x;
		let cosT = sqrt( ( 1.0 - xi.y ) / ( 1.0 + ( a2 - 1.0 ) * xi.y ) );
		let sinT = sqrt( 1.0 - cosT * cosT );
		let H = tb * vec3f( sinT * cos( phi ), sinT * sin( phi ), cosT );
		let L = 2.0 * dot( N, H ) * H - N;
		let NdotL = dot( N, L );
		if ( NdotL > 0.0 ) {
			let NdotH = cosT;
			let d = NdotH * NdotH * ( a2 - 1.0 ) + 1.0;
			let D = a2 / ( PI * d * d );
			let pdf = D * 0.25; // D * NdotH / ( 4 VdotH ), N = V
			let saSample = 1.0 / ( f32( COUNT ) * pdf + 1e-4 );
			let lod = clamp( 0.5 * log2( saSample / saTexel ) + 1.0, 0.0, ${ f( Math.log2( size ) ) } );
			sum += textureSampleLevel( srcCube, smpLinearClamp, L, lod ).rgb * NdotL;
			wsum += NdotL;
		}
	}
	textureStore( outCube, gid.xy, gid.z, vec4f( sum / max( wsum, 1e-4 ), 1.0 ) );
}` }`,
			} ) );

		}

		// ---- irradiance: SH9 of the radiance ( one workgroup reduction ), convolved with the clamped cosine
		const shRes = Math.min( SH_RES, size );
		const srcMip = Math.max( 0, Math.log2( size / shRes ) );
		this.shKernels = [ 0, 1 ].map( ( t ) => new ComputeKernel( {
			label: 'Env probe SH',
			modules: [ commonModule ],
			bindings: { srcCube: { texture: this.source, viewDimension: '2d-array' }, shOut: { storage: this.sh[ t ], access: 'read_write' } },
			workgroupSize: [ 128, 1, 1 ],
			code: /* wgsl */`${ CUBE_DIR }
var<workgroup> acc: array<array<vec3f, 9>, 128>;
@compute @workgroup_size( 128 ) fn main( @builtin( local_invocation_index ) li: u32 ) {
	var c: array<vec3f, 9>;
	for ( var k = 0; k < 9; k++ ) { c[ k ] = vec3f( 0.0 ); }
	let total = ${ 6 * shRes * shRes }u;
	for ( var idx = li; idx < total; idx += 128u ) {
		let face = idx / ${ shRes * shRes }u;
		let r = idx % ${ shRes * shRes }u;
		let x = r % ${ shRes }u; let y = r / ${ shRes }u;
		let d = envCubeDir( face, x, y, ${ shRes }u );
		// solid angle of the texel
		let u = ( f32( x ) + 0.5 ) / ${ f( shRes ) } * 2.0 - 1.0;
		let v = ( f32( y ) + 0.5 ) / ${ f( shRes ) } * 2.0 - 1.0;
		let tmp = 1.0 + u * u + v * v;
		let w = 4.0 / ( sqrt( tmp ) * tmp ) * ${ f( 1 / ( shRes * shRes ) ) };
		let L = textureLoad( srcCube, vec2u( x, y ), face, ${ srcMip } ).rgb * w;
		c[ 0 ] += L * 0.282095;
		c[ 1 ] += L * 0.488603 * d.y;
		c[ 2 ] += L * 0.488603 * d.z;
		c[ 3 ] += L * 0.488603 * d.x;
		c[ 4 ] += L * 1.092548 * d.x * d.y;
		c[ 5 ] += L * 1.092548 * d.y * d.z;
		c[ 6 ] += L * 0.315392 * ( 3.0 * d.z * d.z - 1.0 );
		c[ 7 ] += L * 1.092548 * d.x * d.z;
		c[ 8 ] += L * 0.546274 * ( d.x * d.x - d.y * d.y );
	}
	acc[ li ] = c;
	workgroupBarrier();
	for ( var s = 64u; s > 0u; s >>= 1u ) {
		if ( li < s ) { for ( var k = 0; k < 9; k++ ) { acc[ li ][ k ] += acc[ li + s ][ k ]; } }
		workgroupBarrier();
	}
	if ( li == 0u ) {
		// cosine lobe convolution ( A0 = PI, A1 = 2 PI / 3, A2 = PI / 4 ), stored as irradiance / PI
		let A = array<f32, 9>( 1.0, 0.6666667, 0.6666667, 0.6666667, 0.25, 0.25, 0.25, 0.25, 0.25 );
		for ( var k = 0; k < 9; k++ ) { shOut[ k ] = vec4f( acc[ 0 ][ k ] * A[ k ], 0.0 ); }
	}
}`,
		} ) );

	}

	// the refresh as a list of small units of work
	_buildSteps() {

		const steps = [];
		const size = this.size, per = Math.max( 1, Math.min( 6, this.facesPerStep ) );
		for ( let i = 0; i < 6; i += per ) steps.push( () => this.trace.capture( this.source, i, Math.min( per, 6 - i ), size ) );
		// ( the capture's face uniform holds one value a frame: a whole refresh in one frame traces all six faces in one dispatch )
		this._faceSteps = steps.length;
		steps.push( () => this.mips.dispatch() );
		for ( let m = 0; m < LEVELS; m ++ ) {

			const n = Math.max( 1, Math.ceil( ( size >> m ) / 8 ) );
			steps.push( () => this.filterKernels[ 1 - this.front ][ m ].dispatch( [ n, n, 6 ] ) );

		}

		steps.push( () => this.shKernels[ 1 - this.front ].dispatch( 1 ) );
		// the filtered back buffer becomes the lit one
		steps.push( () => {

			this.front = 1 - this.front;
			this.refreshes ++;
			envProbeUniforms.set( 'weight', 1 );

		} );
		return steps;

	}

	// the whole refresh now ( one frame )
	refreshAll() {

		this.trace.capture( this.source, 0, 6, this.size );
		for ( let i = this._faceSteps; i < this.steps.length; i ++ ) this.steps[ i ]();

	}

	// whether update( dt, force ) this frame makes a new probe the lit one ( the materials then read it from this frame on )
	swapsThisFrame( force = false ) {

		if ( ! this.enabled || _active !== this ) return false;
		return force || ! this.primed || this.step === this.steps.length - 1;

	}

	// Call once a frame, after Trace.render ( the capture reuses this frame's camera, tetrad and bodies ). force: the view jumped
	// ( a wormhole, a new system, a large move, a fast clock ): refresh all at once, so no stale sky shows.
	update( dt, force = false ) {

		if ( ! this.enabled || _active !== this ) return;
		this.timer -= dt;

		if ( force || ! this.primed ) {

			this.primed = true;
			this.timer = this.interval;
			// a refresh under way finishes in the back buffer first ( it would swap a half-filtered one in later )
			this.step = - 1;
			this.refreshAll();
			return;

		}

		if ( this.step < 0 ) {

			if ( this.timer > 0 ) return;
			this.timer = this.interval;
			this.step = 0;

		}

		this.steps[ this.step ++ ]();
		if ( this.step === this.steps.length ) this.step = - 1;

	}

}

// ---------------------------------------------------------------------------------- box mips in compute ( Tidewater's ComputeMips )

// Box-filtered mip chain of a square power-of-two 2d-array / cube texture in two compute dispatches:
//   A: 16x16 threads per 32x32 tile of level 0 -> levels 1..5 through workgroup memory
//   B: one workgroup per layer: level 5 -> the rest of the chain
class ComputeMips {

	constructor( tex, label = tex.label ) {

		const res = tex.width;
		if ( tex.height !== res || res & ( res - 1 ) || res < 32 || res > 512 ) throw new Error( 'ComputeMips: square power-of-two 32..512 only' );
		this.res = res;
		this.layers = tex.dimension === '3d' ? 1 : tex.depth;
		const levels = tex.mipLevelCount;
		const top = Math.min( 5, levels - 1 );
		const out = ( l ) => ( { storageTexture: tex, access: 'write', view: { dimension: '2d-array', baseMipLevel: l, mipLevelCount: 1 } } );
		const src = ( l ) => ( { texture: tex, view: { dimension: '2d-array', baseMipLevel: l, mipLevelCount: 1 } } );
		// threads ( lx, ly ) < width reduce 2x2 of `from` ( row 2 * width ) into level lvl ( and `to` )
		const reduce = ( from, to, width, lvl ) => /* wgsl */`
	if ( lx < ${ width }u && ly < ${ width }u ) {
		let i = ly * ${ 4 * width }u + lx * 2u;
		let v = ( ${ from }[ i ] + ${ from }[ i + 1u ] + ${ from }[ i + ${ 2 * width }u ] + ${ from }[ i + ${ 2 * width + 1 }u ] ) * 0.25;
		textureStore( out${ lvl }, vec2u( gx * ${ width }u + lx, gy * ${ width }u + ly ), layer, v );
		${ to ? `${ to }[ ly * ${ width }u + lx ] = v;` : '' }
	}
	workgroupBarrier();`;

		const bA = { src0: src( 0 ) };
		let codeA = '';
		for ( let l = 1; l <= top; l ++ ) bA[ 'out' + l ] = out( l );
		for ( let l = 2, w = 8; l <= top; l ++, w >>= 1 ) codeA += reduce( 's' + ( l - 1 ), l < top ? 's' + l : null, w, l );
		this.kernelA = new ComputeKernel( {
			label: label + ' mips A',
			bindings: bA,
			workgroupSize: [ 16, 16, 1 ],
			code: /* wgsl */`
var<workgroup> s1: array<vec4f, 256>;
var<workgroup> s2: array<vec4f, 64>;
var<workgroup> s3: array<vec4f, 16>;
var<workgroup> s4: array<vec4f, 4>;
@compute @workgroup_size( WG_X, WG_Y, WG_Z )
fn main( @builtin( local_invocation_id ) lid: vec3u, @builtin( workgroup_id ) wid: vec3u ) {
	let lx = lid.x; let ly = lid.y;
	let gx = wid.x; let gy = wid.y; let layer = wid.z;
	let x1 = gx * 16u + lx; let y1 = gy * 16u + ly;
	let p = vec2u( x1, y1 ) * 2u;
	let v1 = ( textureLoad( src0, p, layer, 0 ) + textureLoad( src0, p + vec2u( 1u, 0u ), layer, 0 ) + textureLoad( src0, p + vec2u( 0u, 1u ), layer, 0 ) + textureLoad( src0, p + vec2u( 1u, 1u ), layer, 0 ) ) * 0.25;
	textureStore( out1, vec2u( x1, y1 ), layer, v1 );
	s1[ ly * 16u + lx ] = v1;
	workgroupBarrier();
${ codeA }
}`,
		} );

		// level 5 is res / 32 texels square
		this.kernelB = null;
		const w5 = res >> 5;
		if ( levels > 6 && w5 > 1 ) {

			const bB = { src5: src( 5 ) };
			let codeB = '', decl = '';
			let from = 's5';
			for ( let l = 6, w = w5 >> 1; l < levels && w >= 1; l ++, w >>= 1 ) {

				bB[ 'out' + l ] = out( l );
				const to = w > 1 && l < levels - 1 ? 's' + l : null;
				if ( to ) decl += `var<workgroup> ${ to }: array<vec4f, ${ w * w }>;\n`;
				codeB += reduce( from, to, w, l );
				from = to;

			}

			this.kernelB = new ComputeKernel( {
				label: label + ' mips B',
				bindings: bB,
				workgroupSize: [ w5, w5, 1 ],
				code: /* wgsl */`
var<workgroup> s5: array<vec4f, ${ w5 * w5 }>;
${ decl }
@compute @workgroup_size( WG_X, WG_Y, WG_Z )
fn main( @builtin( local_invocation_id ) lid: vec3u, @builtin( workgroup_id ) wid: vec3u ) {
	let lx = lid.x; let ly = lid.y; let layer = wid.z;
	let gx = 0u; let gy = 0u;
	s5[ ly * ${ w5 }u + lx ] = textureLoad( src5, vec2u( lx, ly ), layer, 0 );
	workgroupBarrier();
${ codeB }
}`,
			} );

		}

	}

	dispatch( pass = null ) {

		const o = pass ? { pass } : undefined;
		this.kernelA.dispatch( [ this.res / 32, this.res / 32, this.layers ], o );
		if ( this.kernelB ) this.kernelB.dispatch( [ 1, 1, this.layers ], o );

	}

}
