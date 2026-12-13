// Derived from Tidewater's PostFX.js (MIT): the same internal-resolution handling, TAA + upscale,
// Jimenez bloom, GPU auto exposure and ACES final pass, with the water / AO / haze / lens / flare
// stages removed. Camera motion blur is back (post/MotionBlur.js, from Tidewater), plus a soft veiling
// glare and faint 4-point diffraction streaks, all in HDR before the tonemap.
import { GPU } from '../engine/gpu/GPU.js';
import { UniformBlock } from '../engine/gpu/Shader.js';
import { ComputeKernel } from '../engine/gpu/Compute.js';
import { RenderTarget, StorageBuffer, Texture } from '../engine/gpu/Texture.js';
import { FullscreenPass } from '../engine/render/FullscreenPass.js';
import { FrameUniforms, setFrameCamera, setRenderOrigin } from '../engine/render/Frame.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { Matrix4, Vector2, Vector3, MathUtils } from '../engine/math/index.js';
import { TemporalUpscale } from './TemporalUpscale.js';
import { MotionBlur } from './MotionBlur.js';
import { ScreenOverlay } from './ScreenOverlay.js';
import { GTAO } from './GTAO.js';
import { AntiAlias } from './AntiAlias.js';
import { HoloOverlay } from './HoloOverlay.js';

// shutter of the camera motion blur, as a time (a 1/48 s exposure: the film look at 24 fps with a 180 degree shutter)
const SHUTTER_S = 1 / 48;
const _origin = new Vector3(); // this frame's render origin ( the camera position )
// ambient occlusion search radius and thickness, world units: the craft is drawn at 1/300 of its metres ( Ship.SHIP_SCALE ), so
// these are 1.2 m and 1 m, contact scale for the cabin ( corners, seams, under the helm ) and the hull's bays and joints
const AO_RADIUS = 1.2 / 300, AO_THICKNESS = 1.0 / 300;

// full-screen passes overwrite every pixel: clear instead of load (no tile load of the old contents on
// tile-based GPUs)
const CLR = [ 0, 0, 0, 0 ];

// Post chain (internal resolution = drawing buffer * scale up to the TAAU resolve):
//   scene (HDR color + depth + velocity, written by the tracer)
//   -> TAAU (anti-aliasing + upscale to the output resolution)
//   -> bloom (13-tap downsample / tent upsample chain from half res)
//   -> sharpen + grading (saturation, contrast, warmth) + vignette + grain -> ACES -> sRGB
//
// Per frame (App): beginFrame() (internal size, TAAU jitter, the frame camera: setFrameCamera), the
// tracer writing color / depth / velocity, render() (records the chain, the last pass draws into the
// canvas texture, or `outputTexture` when set: headless tests), endFrame().
// Inputs (Textures made by the app, sized here to the internal resolution):
//   color     rgba16float HDR
//   depth     depth32float, reversed-Z (sky = 0)
//   velocity  rgba16float, xy = uv-space motion (current - previous, uv y down)

// three's ACES fitted curve (sRGB => XYZ => D65_2_D60 => AP1 => RRT_SAT, RRT + ODT fit,
// ODT_SAT => XYZ => D60_2_D65 => sRGB), clamped
const ACES = /* wgsl */`
fn RRTAndODTFit( v: vec3f ) -> vec3f {
	let a = v * ( v + 0.0245786 ) - 0.000090537;
	let b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}
fn acesFilmicToneMapping( colorIn: vec3f, exposure: f32 ) -> vec3f {
	let ACESInputMat = transpose( mat3x3f(
		0.59719, 0.35458, 0.04823,
		0.07600, 0.90834, 0.01566,
		0.02840, 0.13383, 0.83777 ) );
	let ACESOutputMat = transpose( mat3x3f(
		1.60475, -0.53108, -0.07367,
		-0.10208, 1.10813, -0.00605,
		-0.00327, -0.07276, 1.07602 ) );
	var color = colorIn * exposure / 0.6;
	color = ACESInputMat * color;
	color = RRTAndODTFit( color );
	color = ACESOutputMat * color;
	return clamp( color, vec3f( 0.0 ), vec3f( 1.0 ) );
}
`;

// shared by the final pass and the crisp screen overlay ( ScreenOverlay.js ): bindings post, postResolved, postPlain,
// postStreakSrc, postVeilA, postVeilB, postBloom, postExposure
export const POST_SHARED = ACES + /* wgsl */`
fn tm( c: vec3f ) -> vec3f { return c / ( max( c.r, max( c.g, c.b ) ) + 1.0 ); }
// integer hash (per pixel and frame) -> [0, 1)
fn postHash( p: vec2u, f: u32 ) -> f32 {
	var x = p.x * 1664525u + p.y * 1013904223u + f * 2654435761u;
	x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
	return f32( x >> 8u ) / 16777216.0;
}

fn bloomAt( uv: vec2f ) -> vec3f { return textureSampleLevel( postBloom, smpLinearClamp, uv, 0.0 ).rgb * post.bloom; }

// Lens glare, in HDR before the tonemap. A veil: the two widest thresholded bloom levels, faintly. Streaks: the four arms of a
// diffraction cross ( up, down, left, right ) gathered from the quarter resolution bloom level, only from sources the picture
// shows well over white, falling off fast. Low intensity, no ghosts.
fn glareAt( uv: vec2f ) -> vec3f {
	let veil = ( textureSampleLevel( postVeilA, smpLinearClamp, uv, 0.0 ).rgb + textureSampleLevel( postVeilB, smpLinearClamp, uv, 0.0 ).rgb ) * 0.5 * post.veil;
	var arms = vec3f( 0.0 );
	if ( post.streak > 0.0 ) {
		let texel = 1.0 / vec2f( textureDimensions( postStreakSrc ) );
		let e = postExposure[ 0 ];
		var offs = array<f32, 6>( 1.5, 3.0, 5.0, 8.0, 12.0, 18.0 );
		for ( var i = 0; i < 6; i++ ) {
			let o = offs[ i ];
			let w = exp( - o * 0.2 );
			let a = textureSampleLevel( postStreakSrc, smpLinearClamp, uv + vec2f( o, 0.0 ) * texel, 0.0 ).rgb;
			let b = textureSampleLevel( postStreakSrc, smpLinearClamp, uv - vec2f( o, 0.0 ) * texel, 0.0 ).rgb;
			let c = textureSampleLevel( postStreakSrc, smpLinearClamp, uv + vec2f( 0.0, o ) * texel, 0.0 ).rgb;
			let d = textureSampleLevel( postStreakSrc, smpLinearClamp, uv - vec2f( 0.0, o ) * texel, 0.0 ).rgb;
			arms += ( a * smoothstep( 1.0, 4.0, luminance( a ) * e ) + b * smoothstep( 1.0, 4.0, luminance( b ) * e )
				+ c * smoothstep( 1.0, 4.0, luminance( c ) * e ) + d * smoothstep( 1.0, 4.0, luminance( d ) * e ) ) * w;
		}
		arms *= post.streak * 0.25;
	}
	return veil + arms;
}

// Filmic tone map with a hue-keeping highlight shoulder. Per channel ACES alone drives every channel of a very bright
// colour to 1, so a blue-white 15 000 K disk and an orange 4500 K one both end as flat white. Here the ACES curve is also
// applied to the largest channel only and the colour is scaled to match ( the hue survives ), the two are blended by how
// bright the pixel is, and the last stretch toward white is a gentle desaturation instead of a clip: a very bright blue-white
// keeps a blue tint, and the streaks in the hot region stay in the shoulder of the curve.
fn filmicTone( c: vec3f, exposure: f32 ) -> vec3f {
	let ch = acesFilmicToneMapping( c, exposure );
	let n = max( max( c.r, c.g ), c.b );
	let tn = acesFilmicToneMapping( vec3f( n ), exposure ).x;
	let hp = c * ( tn / max( n, 1e-6 ) );
	let k = smoothstep( 0.15, 1.5, n * exposure / 0.6 ) * 0.85;
	var o = mix( ch, hp, k );
	let l = luminance( o );
	o = mix( o, vec3f( l ), 0.22 * smoothstep( 0.7, 1.0, tn ) );
	return clamp( o, vec3f( 0.0 ), vec3f( 1.0 ) );
}

// the HUD's own contribution at this pixel ( the resolved image with the HUD minus the one without )
// the chart table's hologram, drawn at output resolution outside the upscale ( HoloOverlay ), HDR, added before the grade
fn holoAt( uv: vec2f ) -> vec3f { return textureSampleLevel( postHolo, smpLinearClamp, uv, 0.0 ).rgb; }
fn postHudDelta( uv: vec2f ) -> vec3f {
	let ipx = clamp( vec2i( uv * vec2f( textureDimensions( postResolved ) ) ), vec2i( 0 ), vec2i( textureDimensions( postResolved ) ) - 1 );
	return textureLoad( postResolved, ipx, 0 ).rgb - textureLoad( postPlain, ipx, 0 ).rgb;
}

// exposure, grade, vignette, grain, tone map and sRGB of an HDR colour ( the scene, bloom, glare and HUD summed ) at a pixel
fn postFinish( cIn: vec3f, uv: vec2f, pos: vec2f ) -> vec4f {
	var c = cIn * postExposure[ 0 ];
	// white balance nudge + saturation + contrast around mid grey (in linear HDR)
	c = c * vec3f( 1.0 + post.warmth, 1.0, 1.0 - post.warmth );
	let l = luminance( c );
	c = mix( vec3f( l ), c, post.saturation );
	c = pow( max( c, vec3f( 0.0 ) ) / 0.18, vec3f( post.contrast ) ) * 0.18;
	// vignette (elliptical, soft)
	let dv = ( uv - 0.5 ) * vec2f( 1.0, 0.8 );
	let v = 1.0 - smoothstep( 0.25, 0.75, length( dv ) ) * post.vignette;
	c = c * v;
	// fine film grain (luminance-weighted): triangular white noise on the real pixel grid, new every
	// frame (a fixed pattern on a fixed grid showed as diagonal hatching in dark gradients)
	let px = vec2u( pos );
	let fi = frame.frameIndex;
	let n = ( postHash( px, fi ) + postHash( px + vec2u( 7919u, 104729u ), fi ) - 1.0 ) * 0.5;
	c = c + c * ( n * post.grain );
	// ACES filmic tone mapping with the exposure, sRGB transfer
	let t = filmicTone( c, frame.exposure );
	// +-1 LSB triangular dither before the 8-bit output: no banding in the sky gradients
	let dq = ( postHash( px + vec2u( 31337u, 271u ), fi ) + postHash( px + vec2u( 1013u, 65537u ), fi ) - 1.0 ) / 255.0;
	return vec4f( linearToSrgb( t ) + vec3f( dq ), 1.0 );
}

`;

export class SpacePost {

	constructor( { camera, color, depth, velocity } ) {

		this.camera = camera;
		this.color = color;
		this.depth = depth;
		this.velocity = velocity;
		this.scale = 1;
		// headless / tests: a Texture to draw into instead of the canvas, and its size
		this.outputTexture = null;
		this.outputSize = null;
		// VR ( src/xr ): the eye's texture view drawn into in place of the canvas, and its format when not outputFormat; vr: no
		// motion blur; meter: false skips the auto exposure's metering this frame ( all but the last eye: both eyes use one exposure )
		this.outputView = null;
		this.outputViewFormat = null;
		this.outputViewSize = null; // outputView's own size when it is not outputSize ( the final pass scales; the crisp screens need it )
		this.vr = false;
		this.meter = true;
		this.afterSpatial = null;
		this._formats = new Map(); // other output formats -> their final pass
		this.outputFormat = GPU.context ? GPU.format : 'rgba8unorm';

		this.uniforms = new UniformBlock( 'PostParams', {
			exposure: [ 'f32', 1.0 ], // manual exposure, on top of the auto exposure (copied to frame.exposure)
			bloom: [ 'f32', 0.08 ],
			vignette: [ 'f32', 0.22 ],
			saturation: [ 'f32', 1.04 ],
			contrast: [ 'f32', 1.04 ],
			warmth: [ 'f32', 0.0 ],
			grain: [ 'f32', 0.012 ],
			sharpen: [ 'f32', 0.3 ], // RCAS strength (0 = off, 1 = strong)
			veil: [ 'f32', 0 ], // soft veiling glare from the two widest bloom levels
			streak: [ 'f32', 0 ], // 4-point diffraction streaks from the brightest sources (0 = off)
			aoStrength: [ 'f32', 0.85 ], // ambient occlusion ( GTAO ) on the ship's surfaces, 0 = none
			aoView: [ 'f32', 0 ], // debug: 1 shows the AO term alone
		}, { label: 'post' } );
		this.params = this.uniforms.fields;

		// ---- auto exposure (eye adaptation), metered on the GPU from the 1/16 bloom level.
		// refLum is the scene average luminance (log average, centre weighted) that needs no
		// correction. Space is dark with a few very bright things (the disk, stars): a low reference
		// keeps the sky readable and lets a bright disk pull the exposure down instead of clipping
		this.aeUniforms = new UniformBlock( 'AutoExposureParams', {
			enabled: [ 'f32', 1 ],
			refLum: [ 'f32', 0.012 ],
			min: [ 'f32', 0.0004 ], // wide enough for g^4 ( about 120x ) blueshift brightening on top of a bright disk
			max: [ 'f32', 2.0 ],
			peak: [ 'f32', 1.5 ], // exposed value ( before the filmic curve ) the bright parts of the picture may reach
			up: [ 'f32', 1.6 ], // adaptation rates (1/s): brightening, darkening; a jump of n stops adapts ( 1 + 2 n ) times faster
			down: [ 'f32', 1.8 ],
		}, { label: 'autoExposure' } );
		// (`ref` is a WGSL keyword: the field is refLum, aliased as autoExposure.ref)
		this.autoExposure = { ...this.aeUniforms.fields, ref: this.aeUniforms.fields.refLum };
		this.exposure = new StorageBuffer( { label: 'autoExposure', count: 1, type: 'f32', data: new Float32Array( [ 1 ] ) } );

		// ---- temporal anti-aliasing + upscale. No water: a constant zero mask
		this.holo = new HoloOverlay( this ); // the chart table's hologram at output resolution
		// decoupled resolution: the Kerr tracer ( the costly pass ) may run below the internal size the craft, the cabin and the upscale
		// work at ( traceScale <= scale, both of the output ). Its picture is then traced into targets of its own and brought up to the
		// internal size ( colour bilinear, motion and depth nearest ) before the craft is drawn over it, so meshes and lettering keep
		// the full internal resolution while the adaptive quality trims only the trace. traceScale = scale: one set of targets, as before
		this.traceScale = 1;
		this.cabinView = false; // App: the camera is in the cabin ( no motion blur there )
		this._trW = 0; this._trH = 0;
		this.traceColor = new Texture( { label: 'trace color ( low )', format: 'rgba16float', usage: [ 'sample', 'storage', 'render' ] } );
		this.traceVelocity = new Texture( { label: 'trace velocity ( low )', format: 'rgba16float', usage: [ 'sample', 'storage', 'render' ] } );
		this.traceDepth = new Texture( { label: 'trace depth ( low )', format: 'depth32float', usage: [ 'sample', 'render' ] } );
		this.tagDepth = new Texture( { label: 'scene depth at trace size ( tags )', format: 'r32float', usage: [ 'sample', 'render' ] } );
		this._traceUp = null;
		this.waterMask = new Texture( { label: 'waterMask (zero)', width: 1, height: 1, format: 'r8unorm', data: new Uint8Array( [ 0 ] ), usage: [ 'sample', 'copyDst' ] } );
		// ambient occlusion ( GTAO, half the internal resolution ): on by default except on touch devices; ?ao=0 / ?ao=1 overrides.
		// While it runs the upscale reads the AO composite ( beauty ) instead of the scene colour
		const coarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia( '(pointer: coarse)' ).matches;
		const qa = typeof location !== 'undefined' ? new URLSearchParams( location.search ).get( 'ao' ) : null;
		this.aoEnabled = qa !== null ? qa !== '0' : ! coarse;
		this._aoBuilt = false;
		this._aoOn = false; // this frame's composite exists
		this.taau = new TemporalUpscale( () => ( this._aoOn ? this.beauty.texture : this.color ), this.depth, this.velocity, camera, this.waterMask, this.exposure );
		// the disk gas keeps evolving with no motion vector: 'still pixels keep their history' froze patches of it ( ladders, hard
		// edged tiles ), so it is off
		this.taau.settings.staticKeep.value = 0;
		// anti-aliasing: 'taa' ( the temporal upscale, default ) or a spatial mode, 'smaa' / 'fxaa' / 'none' ( Tidewater's AntiAlias:
		// no jitter, no history, the internal image filtered and scaled to the output ). Touch devices take SMAA: at their low frame
		// rates and 2x upscale the temporal upscale never converges and shows blocks; ?aa= picks one
		const qaa = typeof location !== 'undefined' ? new URLSearchParams( location.search ).get( 'aa' ) : null;
		this.aaMode = [ 'taa', 'smaa', 'fxaa', 'none' ].includes( qaa ) ? qaa : coarse ? 'smaa' : 'taa';
		this.aa = new AntiAlias( { src: () => ( this._aoOn ? this.beauty.texture : this.color ), exposure: this.exposure } );
		// the resolved image without the HUD ( App composites the HUD into taau.texture / output ): the motion blur and the sharpen
		// read it, so the ink is never blurred, then the HUD's own contribution is added back crisp
		const resolvedGet = Object.getOwnPropertyDescriptor( Object.getPrototypeOf( this.taau ), 'texture' ).get;
		this._plain = () => ( this.taau.debugView > 0 ? this.taau.output : resolvedGet.call( this.taau ) );
		this.motionBlur = new MotionBlur( { velocityTexture: this.velocity, depthTexture: this.depth, color: this._plain } );

		this._outW = 0;
		this._outH = 0;
		this._inW = 0;
		this._inH = 0;
		this._prevVP = new Matrix4();
		this._prevCamPos = new Vector3();
		this._hasPrev = false;
		this._size = new Vector2();

		this._buildBloom();
		this._buildMeter();
		this._buildFinal();

	}

	// Ground truth ambient occlusion and its composite, after Tidewater's PostFX: a half resolution depth copy, GTAO on it
	// ( temporally rotated: the upscale accumulates the rotations ), a depth aware 5 + 5 tap blur, then the scene colour times
	// the AO, upsampled depth aware, into `beauty`. Built on first use ( never on a phone with AO off ).
	_buildAO() {

		this._aoBuilt = true;
		this.aoDepth = new RenderTarget( 1, 1, { colors: [ 'r16float' ], label: 'aoDepth' } );
		this.beauty = new RenderTarget( 1, 1, { colors: [ 'rgba16float' ], label: 'beauty (AO)' } );
		// one texel per AO pixel: the nearest of the 2x2 full resolution depths ( the largest, reversed Z ), so a thin near edge survives
		this._aoDepthPass = new FullscreenPass( {
			label: 'AO depth', colorFormats: [ 'r16float' ],
			bindings: { aoFullDepth: { texture: () => this.depth } },
			code: /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let s = vec2i( textureDimensions( aoFullDepth ) );
	let p = min( vec2i( in.pos.xy ) * 2, s - 2 );
	let d = max( max( textureLoad( aoFullDepth, p, 0 ), textureLoad( aoFullDepth, p + vec2i( 1, 0 ), 0 ) ), max( textureLoad( aoFullDepth, p + vec2i( 0, 1 ), 0 ), textureLoad( aoFullDepth, p + vec2i( 1, 1 ), 0 ) ) );
	return vec4f( d, 0.0, 0.0, 1.0 );
}
`,
		} );
		const ao = this.gtao = new GTAO( this.aoDepth.texture, this.camera, { samples: 12, depthIsColor: true } );
		ao.resolutionScale = 0.5;
		ao.radius.value = AO_RADIUS;
		ao.thickness.value = AO_THICKNESS;
		ao.scale.value = 1.3;
		ao.useTemporalFiltering = ! this.vr; // VR: the rotation sequence would differ between the eyes ( built during VR, from its first eye )
		ao._build();
		this.aoBlurX = new RenderTarget( 1, 1, { colors: [ 'r16float' ], label: 'aoBlurX' } );
		this.aoBlurY = new RenderTarget( 1, 1, { colors: [ 'r16float' ], label: 'aoBlurY' } );
		const aoBlur = ( src, dx, dy ) => {

			let taps = '';
			for ( let k = - 2; k <= 2; k ++ ) taps += /* wgsl */`
	{
		let uvK = in.uv + vec2f( ${ dx * k }.0, ${ dy * k }.0 ) / size;
		let rel = abs( aoD( uvK ) - dC ) / max( dC, 1e-7 );
		let w = 1.0 / pow2( rel * 40.0 + 1.0 );
		sum += textureSampleLevel( aoSrc, smpLinearClamp, uvK, 0.0 ).r * w;
		wSum += w;
	}`;
			return new FullscreenPass( {
				label: 'AO blur ' + ( dx ? 'x' : 'y' ), colorFormats: [ 'r16float' ],
				bindings: { aoSrc: { texture: src }, aoDepthC: { texture: () => this.aoDepth.texture } },
				code: /* wgsl */`
fn aoD( uv: vec2f ) -> f32 {
	let s = vec2i( textureDimensions( aoDepthC ) );
	return textureLoad( aoDepthC, clamp( vec2i( floor( uv * vec2f( s ) ) ), vec2i( 0 ), s - 1 ), 0 ).r;
}
fn fragment( in: FSIn ) -> vec4f {
	let size = vec2f( textureDimensions( aoSrc ) );
	let dC = aoD( in.uv );
	var sum = 0.0; var wSum = 0.0;
${ taps }
	return vec4f( sum / wSum, 0.0, 0.0, 1.0 );
}
`,
			} );

		};

		this._aoBlurXPass = aoBlur( () => this.gtao.texture, 1, 0 );
		this._aoBlurYPass = aoBlur( () => this.aoBlurX.texture, 0, 1 );
		// the composite: the 4 nearest AO texels weighted by bilinear and depth similarity ( no dark halo across a depth edge ), a
		// multi-bounce curve, and the AO only on what the ambient light carries: bright ( exposed ) pixels, the screens, the light
		// strips, the sunlit hull, keep most of their value. The sky and the tracer's bodies ( reversed Z ~ 0 ) are left alone
		this._beautyPass = new FullscreenPass( {
			label: 'AO composite', colorFormats: [ 'rgba16float' ],
			bindings: {
				post: { uniform: this.uniforms },
				aoScene: { texture: () => this.color },
				aoSceneDepth: { texture: () => this.depth },
				aoTex: { texture: () => this.aoBlurY.texture },
				aoDepthH: { texture: () => this.aoDepth.texture },
				aoExposure: { storage: this.exposure, access: 'read' },
			},
			code: /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let s = vec2i( textureDimensions( aoScene ) );
	let p = min( vec2i( in.pos.xy ), s - 1 );
	let c = textureLoad( aoScene, p, 0 );
	let dO = textureLoad( aoSceneDepth, p, 0 );
	if ( dO < 1e-6 || post.aoStrength <= 0.0 ) { return c; }
	let aoSizeI = vec2i( textureDimensions( aoTex ) );
	let pa = in.uv * vec2f( aoSizeI ) - 0.5;
	let i0 = floor( pa );
	let fr = pa - i0;
	var aSum = 0.0; var wSum = 1e-4;
	for ( var k = 0; k < 4; k++ ) {
		let o = vec2i( k & 1, k >> 1u );
		let pT = clamp( vec2i( i0 ) + o, vec2i( 0 ), aoSizeI - 1 );
		let dT = textureLoad( aoDepthH, pT, 0 ).r;
		let wBil = select( 1.0 - fr.x, fr.x, o.x == 1 ) * select( 1.0 - fr.y, fr.y, o.y == 1 );
		let rel = abs( dT - dO ) / max( dO, 1e-7 );
		let wt = wBil / pow2( rel * 40.0 + 1.0 ) + 1e-5;
		aSum += textureLoad( aoTex, pT, 0 ).r * wt;
		wSum += wt;
	}
	let a = aSum / wSum;
	// multi-bounce approximation ( Jimenez 2016 ) for an albedo of about 0.35
	let aMB = max( a, ( ( a * 0.382 - 1.036 ) * a + 1.654 ) * a );
	let lum = luminance( c.rgb ) * aoExposure[ 0 ] * frame.exposure;
	let ambientOnly = 1.0 - smoothstep( 0.15, 1.0, lum );
	let k = post.aoStrength * mix( 0.3, 1.0, ambientOnly );
	if ( post.aoView > 0.5 ) { return vec4f( vec3f( a ) * 0.05, c.a ); }
	return vec4f( c.rgb * mix( 1.0, aMB, k ), c.a );
}
`,
		} );

	}

	// Physically-motivated bloom (Jimenez 2014): 13-tap downsamples (Karis average on the first
	// one so single bright glints can't flicker), then 3x3 tent upsamples accumulating each level.
	_buildBloom() {

		const mk = ( name ) => new RenderTarget( 1, 1, { colors: [ 'rgba16float' ], label: name, usage: [ 'sample', 'render', 'copySrc', 'copyDst', 'storage' ] } );
		this.bloomScales = [ 0.5, 0.25, 0.125, 0.0625, 0.03125 ];
		this.bloomDown = this.bloomScales.map( ( s, i ) => mk( 'bloomDown' + ( i + 1 ) ) );
		this.bloomUp = this.bloomScales.slice( 0, 4 ).map( ( s, i ) => mk( 'bloomUp' + ( i + 1 ) ) );

		// Each level is a compute dispatch writing the whole target, not a render pass: a render pass has a fixed cost however
		// small its target, which grows when the GPU is shared, and these levels are tiny. Same arithmetic as a fullscreen
		// fragment at the texel centre, uv = ( texel + 0.5 ) / size: the output is bit-identical.
		const asKernel = ( label, dst, bindings, code ) => {

			const k = new ComputeKernel( {
				label, modules: [ commonModule ], workgroupSize: [ 8, 8, 1 ],
				bindings: { ...bindings, bOut: { storageTexture: () => dst.texture } },
				code: code + /* wgsl */`
struct FSIn { pos: vec4f, uv: vec2f };
@compute @workgroup_size( WG_X, WG_Y, 1 )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let size = textureDimensions( bOut );
	if ( gid.x >= size.x || gid.y >= size.y ) { return; }
	let pos = vec2f( gid.xy ) + 0.5;
	textureStore( bOut, vec2i( gid.xy ), fragment( FSIn( vec4f( pos, 0.0, 1.0 ), pos / vec2f( size ) ) ) );
}
`,
			} );
			k.render = () => k.dispatch( k.groups( dst.width, dst.height ) );
			return k;

		};

		const TAPS = /* wgsl */`
fn bTap( uv: vec2f, texel: vec2f, x: f32, y: f32 ) -> vec3f { return textureSampleLevel( bSrc, smpLinearClamp, uv + texel * vec2f( x, y ), 0.0 ).rgb; }
fn karis( c: vec3f ) -> vec3f { return c / ( luminance( c ) + 1.0 ); }
`;
		const down = ( src, first, dst ) => asKernel( 'bloom down', dst, first ? { bSrc: { texture: src }, bHolo: { texture: () => this.holo.texture }, bExp: { storage: this.exposure, access: 'read' } } : { bSrc: { texture: src } },
			( first ? TAPS.replace( '.rgb; }', '.rgb + textureSampleLevel( bHolo, smpLinearClamp, uv + texel * vec2f( x, y ), 0.0 ).rgb; }' ) : TAPS ) + ( first ? /* wgsl */`
// soft threshold in exposed units: a low, wide knee, so the dim body of the disk feeds the wider bloom levels a little and the
// hot streaks still dominate ( a hard cut at a quarter of white washed the disk haze to white, no knee left the disk flat )
fn bTapT( uv: vec2f, texel: vec2f, x: f32, y: f32 ) -> vec3f {
	let c = bTap( uv, texel, x, y );
	return c * smoothstep( 0.12, 1.0, luminance( c ) * bExp[ 0 ] );
}
` : '' ) + /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let uv = in.uv;
	let texel = 1.0 / vec2f( textureDimensions( bSrc ) );
${ [ 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm' ].map( ( n, q ) => { const o = [ [ -2, -2 ], [ 0, -2 ], [ 2, -2 ], [ -2, 0 ], [ 0, 0 ], [ 2, 0 ], [ -2, 2 ], [ 0, 2 ], [ 2, 2 ], [ -1, -1 ], [ 1, -1 ], [ -1, 1 ], [ 1, 1 ] ][ q ]; return `	let ${ n } = ${ first ? 'bTapT' : 'bTap' }( uv, texel, ${ o[ 0 ].toFixed( 1 ) }, ${ o[ 1 ].toFixed( 1 ) } );`; } ).join( '\n' ) }
${ first ? /* wgsl */`
	// weighted groups of four (Karis average) suppress fireflies
	let g0 = karis( ( j + k + l + m ) * 0.25 ) * 0.5;
	let g1 = karis( ( a + b + d + e ) * 0.25 ) * 0.125;
	let g2 = karis( ( b + c + e + f ) * 0.25 ) * 0.125;
	let g3 = karis( ( d + e + g + h ) * 0.25 ) * 0.125;
	let g4 = karis( ( e + f + h + i ) * 0.25 ) * 0.125;
	let s = g0 + g1 + g2 + g3 + g4;
	// undo the Karis tonemap on the result
	return vec4f( s / max( 1.0 - luminance( s ), 0.02 ), 1.0 );` : /* wgsl */`
	let s = e * 0.125 + ( a + c + g + i ) * 0.03125 + ( b + d + f + h ) * 0.0625 + ( j + k + l + m ) * 0.125;
	return vec4f( s, 1.0 );` }
}
` );

		const up = ( small, base, dst ) => asKernel( 'bloom up', dst, { bSrc: { texture: small }, bBase: { texture: base } },
			TAPS + /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let uv = in.uv;
	let texel = 1.0 / vec2f( textureDimensions( bSrc ) );
	let s = ( bTap( uv, texel, 0.0, 0.0 ) * 4.0
		+ ( bTap( uv, texel, -1.0, 0.0 ) + bTap( uv, texel, 1.0, 0.0 ) + bTap( uv, texel, 0.0, -1.0 ) + bTap( uv, texel, 0.0, 1.0 ) ) * 2.0
		+ ( bTap( uv, texel, -1.0, -1.0 ) + bTap( uv, texel, 1.0, -1.0 ) + bTap( uv, texel, -1.0, 1.0 ) + bTap( uv, texel, 1.0, 1.0 ) ) ) / 16.0;
	return vec4f( textureSampleLevel( bBase, smpLinearClamp, uv, 0.0 ).rgb + s, 1.0 );
}
` );

		const D = this.bloomDown, U = this.bloomUp;
		this._bloomPasses = [
			[ down( () => this.taau.texture, true, D[ 0 ] ), D[ 0 ] ],
			[ down( () => D[ 0 ].texture, false, D[ 1 ] ), D[ 1 ] ],
			[ down( () => D[ 1 ].texture, false, D[ 2 ] ), D[ 2 ] ],
			[ down( () => D[ 2 ].texture, false, D[ 3 ] ), D[ 3 ] ],
			[ down( () => D[ 3 ].texture, false, D[ 4 ] ), D[ 4 ] ],
			[ up( () => D[ 4 ].texture, () => D[ 3 ].texture, U[ 3 ] ), U[ 3 ] ],
			[ up( () => U[ 3 ].texture, () => D[ 2 ].texture, U[ 2 ] ), U[ 2 ] ],
			[ up( () => U[ 2 ].texture, () => D[ 1 ].texture, U[ 1 ] ), U[ 1 ] ],
			[ up( () => U[ 1 ].texture, () => D[ 0 ].texture, U[ 0 ] ), U[ 0 ] ],
		];
		this.bloomTex = U[ 0 ];
		this.half = D[ 0 ];
		// the meter has its own unthresholded chain ( the bloom's first level is thresholded by the exposure it would meter ):
		// full -> 1/4 -> 1/16
		this.meterA = mk( 'meterDown1' );
		this.meterRT = mk( 'meterDown2' );
		this._bloomPasses.unshift( [ down( () => this.meterA.texture, false, this.meterRT ), this.meterRT ] );
		this._bloomPasses.unshift( [ down( () => this.taau.texture, false, this.meterA ), this.meterA ] );

	}

	// Average log luminance (centre weighted) of a small copy of the frame, one workgroup; the
	// adapted exposure multiplier lives in a storage buffer read by the grading pass next frame.
	_buildMeter() {

		const W = 256;
		let reduce = '';
		for ( let s = W / 2; s > 0; s >>= 1 ) reduce += /* wgsl */`
	if ( t < ${ s }u ) {
		sumL[ t ] += sumL[ t + ${ s }u ];
		sumW[ t ] += sumW[ t + ${ s }u ];
		sumP[ t ] += sumP[ t + ${ s }u ];
	}
	workgroupBarrier();`;

		this.meterKernel = new ComputeKernel( {
			label: 'Auto Exposure',
			modules: [ commonModule ],
			bindings: {
				ae: { uniform: this.aeUniforms },
				aeTex: { texture: () => this.meterRT.texture },
				aeExposure: { storage: this.exposure, access: 'read_write' },
			},
			workgroupSize: [ W, 1, 1 ],
			code: /* wgsl */`
var<workgroup> sumL: array<f32, ${ W }>;
var<workgroup> sumW: array<f32, ${ W }>;
var<workgroup> sumP: array<f32, ${ W }>;
@compute @workgroup_size( WG_X, 1, 1 )
fn main( @builtin( local_invocation_id ) lid: vec3u ) {
	let t = lid.x;
	let size = textureDimensions( aeTex );
	let n = size.x * size.y;
	var accL = 0.0; var accW = 0.0; var accP = 0.0;
	for ( var i = 0u; i < 160u; i++ ) {
		let idx = t + i * ${ W }u;
		if ( idx < n ) {
			let x = idx % size.x; let y = idx / size.x;
			let c = textureLoad( aeTex, vec2i( i32( x ), i32( y ) ), 0 ).rgb;
			let l = log2( max( luminance( c ), 1e-4 ) );
			let uvc = vec2f( ( f32( x ) + 0.5 ) / f32( size.x ), ( f32( y ) + 0.5 ) / f32( size.y ) ) - 0.5;
			let w = max( 1.0 - length( uvc * vec2f( 1.0, 1.4 ) ) * 1.2, 0.15 );
			accL += l * w;
			accW += w;
			// bright-area meter: the 4th-power mean of the luminance ( area weighted ) follows the bright parts, not the dark sky
			let lin = min( luminance( c ), 400.0 );
			accP += lin * lin * lin * lin * w;
		}
	}
	sumL[ t ] = accL;
	sumW[ t ] = accW;
	sumP[ t ] = accP;
	workgroupBarrier();
${ reduce }
	if ( t == 0u ) {
		let avg = exp2( sumL[ 0 ] / max( sumW[ 0 ], 1e-4 ) );
		// the eye only partly compensates: dark scenes stay darker
		let ratio = ae.refLum / avg;
		let partial = select( ratio, pow( ratio, 0.8 ), ratio > 1.0 );
		// highlight protection: never expose so that the bright area passes ae.peak
		let peakLum = sqrt( sqrt( sumP[ 0 ] / max( sumW[ 0 ], 1e-4 ) ) );
		let tgt = clamp( min( partial, ae.peak / max( peakLum, 1e-4 ) ), ae.min, ae.max );
		let cur = aeExposure[ 0 ];
		let stops = abs( log2( max( tgt, 1e-5 ) / max( cur, 1e-5 ) ) );
		let rate = select( ae.down, ae.up, tgt > cur ) * ( 1.0 + 2.0 * stops );
		let k = 1.0 - exp( - frame.dt * rate );
		let next = exp2( mix( log2( max( cur, 1e-3 ) ), log2( tgt ), k ) );
		aeExposure[ 0 ] = select( 1.0, next, ae.enabled > 0.5 );
	}
}
`,
		} );

	}

	// what POST_SHARED reads
	_finishBindings() {

		return {
			post: { uniform: this.uniforms },
			postResolved: { texture: () => this.taau.output },
			postPlain: { texture: this._plain },
			postStreakSrc: { texture: () => this.bloomDown[ 1 ].texture },
			postVeilA: { texture: () => this.bloomDown[ 3 ].texture },
			postVeilB: { texture: () => this.bloomDown[ 4 ].texture },
			postBloom: { texture: () => this.bloomTex.texture },
			postExposure: { storage: this.exposure, access: 'read' },
			postHolo: { texture: () => this.holo.texture },
		};

	}

	// the chart table's hologram, drawn at output resolution outside the upscale ( HoloOverlay ); its meshes leave the craft's pass
	addHoloTable( holoTable, shipRenderer ) {

		this.holo.set( { meshes: Object.values( holoTable.meshes ), scene: shipRenderer.scene, meshRenderer: shipRenderer.mr, camera: this.camera } );

	}

	// the cockpit's canvas screens, redrawn crisp at output resolution after the upscale ( ScreenOverlay )
	addCockpitScreens( cockpit ) {

		// no seam: TARS' display is one pane. His mesh carries him off the dock, so his quad is the docked copy, in the mesh's own space
		for ( const k of Object.keys( cockpit.meshes ) ) this.screens.add( { mesh: cockpit.meshes[ k ], quad: ( k === 'mars' && cockpit.marsQuad0 ) || cockpit.quads[ k ], texture: cockpit.tex[ k ] } );

	}

	_buildFinal() {

		this.screens = new ScreenOverlay( this, POST_SHARED );

		this._finalPass = new FullscreenPass( {
			label: 'final (grade + tonemap)',
			colorFormats: [ this.outputFormat ],
			modules: [ commonModule, this.motionBlur.module ],
			bindings: this._finishBindings(),
			code: POST_SHARED + /* wgsl */`

fn loadResolved( p: vec2i ) -> vec3f { return textureLoad( postPlain, p, 0 ).rgb; }

// RCAS (AMD FSR1 robust contrast-adaptive sharpening) on the resolved image: TAA converges to a
// slightly soft image, RCAS restores the detail without halos (the lobe is limited by local
// contrast). Done on a tonemapped proxy of the HDR values and inverted afterwards.
fn rcas( uvIn: vec2f ) -> vec3f {
	let size = vec2i( textureDimensions( postPlain ) );
	let pc = clamp( vec2i( uvIn * vec2f( size ) ), vec2i( 1 ), size - 2 );
	let e = tm( loadResolved( pc ) );
	let b = tm( loadResolved( pc + vec2i( 0, -1 ) ) ); let d = tm( loadResolved( pc + vec2i( -1, 0 ) ) );
	let f = tm( loadResolved( pc + vec2i( 1, 0 ) ) ); let h = tm( loadResolved( pc + vec2i( 0, 1 ) ) );
	let mn4 = min( min( b, d ), min( f, h ) );
	let mx4 = max( max( b, d ), max( f, h ) );
	let hitMin = min( mn4, e ) / ( mx4 * 4.0 + 1e-5 );
	let hitMax = ( vec3f( 1.0 ) - max( mx4, e ) ) / ( mn4 * 4.0 - 4.0 );
	let lobeRGB = max( - hitMin, hitMax );
	// the sky ( depth 0 ) is only sharpened lightly: the lensed star field is soft by nature and the lobe turns its sampling noise into grain
	let ds = vec2i( textureDimensions( mbDepth ) );
	let dS = textureLoad( mbDepth, clamp( vec2i( uvIn * vec2f( ds ) ), vec2i( 0 ), ds - 1 ), 0 );
	let skyK = select( 1.0, 0.3, dS < 1e-7 );
	let lobe = max( ${ - ( 0.25 - 1.0 / 16.0 ) }, min( max( lobeRGB.r, max( lobeRGB.g, lobeRGB.b ) ), 0.0 ) ) * post.sharpen * skyK;
	let r = max( ( ( b + d + f + h ) * lobe + e ) / ( lobe * 4.0 + 1.0 ), vec3f( 0.0 ) );
	// back to HDR (inverse of the max-channel Reinhard)
	return r / max( 1.0 - max( r.r, max( r.g, r.b ) ), 1e-3 );
}

fn fragment( in: FSIn ) -> vec4f {
	let uv = in.uv;
	// motion blur on the resolved image without the HUD, the HUD's own contribution added back crisp
	return postFinish( mbApply( rcas( uv ), uv ) + holoAt( uv ) + postHudDelta( uv ) + bloomAt( uv ) + glareAt( uv ), uv, in.pos.xy );
}
`,
		} );

	}

	// ---------------------------------------------------------------- sizes

	_outputSize() {

		if ( this.outputSize ) return this.outputSize;
		if ( GPU.canvas ) return { width: GPU.canvas.width, height: GPU.canvas.height };
		return { width: 1, height: 1 };

	}

	_resize() {

		const { width: ow, height: oh } = this._outputSize();
		const iw = Math.max( 1, Math.round( ow * this.scale ) ), ih = Math.max( 1, Math.round( oh * this.scale ) );
		const ts = Math.min( this.traceScale, this.scale );
		const tw = ts < this.scale ? Math.max( 1, Math.round( ow * ts ) ) : iw, th = ts < this.scale ? Math.max( 1, Math.round( oh * ts ) ) : ih;
		this._trW = tw; this._trH = th; // ( the trace targets are sized in renderTrace )

		if ( ow === this._outW && oh === this._outH && iw === this._inW && ih === this._inH ) return;
		this._outW = ow; this._outH = oh; this._inW = iw; this._inH = ih;
		this.color.resize( iw, ih );
		this.velocity.resize( iw, ih );
		this.depth.resize( iw, ih );
		this.taau.setSize( ow, oh );
		if ( this._aoBuilt ) this._sizeAO();
		this.bloomScales.forEach( ( s, i ) => this.bloomDown[ i ].setSize( Math.round( ow * s ), Math.round( oh * s ) ) );
		this.bloomScales.slice( 0, 4 ).forEach( ( s, i ) => this.bloomUp[ i ].setSize( Math.round( ow * s ), Math.round( oh * s ) ) );
		this.meterA.setSize( Math.round( ow * 0.25 ), Math.round( oh * 0.25 ) );
		this.meterRT.setSize( Math.round( ow * 0.0625 ), Math.round( oh * 0.0625 ) );

	}

	_sizeAO() {

		const aw = Math.max( 1, Math.round( this._inW / 2 ) ), ah = Math.max( 1, Math.round( this._inH / 2 ) );
		this.gtao.resolutionScale = aw / this._outW;
		this.gtao.setSize( this._outW, this._outH );
		this.gtao.target.setSize( aw, ah );
		this.gtao.uniforms.fields.resolution.value.set( aw, ah );
		this.aoDepth.setSize( aw, ah );
		this.aoBlurX.setSize( aw, ah );
		this.aoBlurY.setSize( aw, ah );
		this.beauty.setSize( this._inW, this._inH );

	}

	// internal render resolution (0.5 .. 1) for dynamic resolution
	setScale( s ) {

		this.scale = s;

	}

	// the tracer's resolution ( of the output ); above the internal scale it is the internal scale
	setTraceScale( s ) {

		this.traceScale = s;

	}

	// the tracer runs below the internal size this frame
	get decoupled() {

		return this._trW !== this._inW || this._trH !== this._inH;

	}

	// the tracer's size this frame ( its pixels: picking, the hit ids )
	traceSize( target = new Vector2() ) {

		return target.set( this._trW || this._inW, this._trH || this._inH );

	}

	// trace the frame ( App, after beginFrame ): at the internal size into the scene targets, or decoupled at the trace size and then
	// brought up to the internal size
	// covered: the cabin's opaque surfaces are already in the scene targets ( ShipRenderer.renderOpaque ), only at the internal size
	renderTrace( trace, { covered = false } = {} ) {

		if ( ! this.decoupled ) {

			trace.color = this.color; trace.velocity = this.velocity; trace.depth = this.depth;
			trace.render( this._inW, this._inH, { covered } );
			return;

		}

		if ( this.traceColor.width !== this._trW ) { this.traceColor.resize( this._trW, this._trH ); this.traceVelocity.resize( this._trW, this._trH ); this.traceDepth.resize( this._trW, this._trH ); this.tagDepth.resize( this._trW, this._trH ); }
		trace.color = this.traceColor; trace.velocity = this.traceVelocity; trace.depth = this.traceDepth;
		trace.render( this._trW, this._trH );
		if ( ! this._traceUp ) this._traceUp = new FullscreenPass( {
			label: 'trace up', colorFormats: [ 'rgba16float', 'rgba16float' ], depthFormat: 'depth32float', depthCompare: 'always', depthWrite: true,
			bindings: { tuColor: { texture: () => this.traceColor }, tuVel: { texture: () => this.traceVelocity }, tuDepth: { texture: () => trace.depthStore } },
			code: /* wgsl */`
struct TraceUpOut { @location( 0 ) color: vec4f, @location( 1 ) vel: vec4f, @builtin( frag_depth ) depth: f32 };
@fragment fn fs( in: FSIn ) -> TraceUpOut {
	let st = vec2i( textureDimensions( tuColor ) );
	let p = clamp( vec2i( floor( in.uv * vec2f( st ) ) ), vec2i( 0 ), st - 1 );
	var o: TraceUpOut;
	o.color = vec4f( textureSampleLevel( tuColor, smpLinearClamp, in.uv, 0.0 ).rgb, 1.0 );
	o.vel = textureLoad( tuVel, p, 0 );
	o.depth = textureLoad( tuDepth, p, 0 ).r;
	return o;
}
`,
		} );
		this._traceUp.render( { colorViews: [ this.color, this.velocity ], depthView: this.depth.view( { dimension: '2d', mipLevelCount: 1 } ) } );

	}

	// the scene depth ( after the craft ) at the trace size, for the tags' "hidden by the craft" test ( TagPass.setDepth )
	tagSceneDepth() {

		if ( ! this.decoupled ) return this.depth;
		if ( ! this._tagDepthPass ) this._tagDepthPass = new FullscreenPass( {
			label: 'tag depth down', colorFormats: [ 'r32float' ], bindings: { tdScene: { texture: () => this.depth } },
			code: /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let si = vec2i( textureDimensions( tdScene ) );
	let p = clamp( vec2i( floor( in.uv * vec2f( si ) ) ), vec2i( 0 ), si - 1 );
	return vec4f( textureLoad( tdScene, p, 0 ), 0.0, 0.0, 1.0 );
}
`,
		} );
		this._tagDepthPass.render( { colorViews: [ this.tagDepth ], clear: [ 0, 0, 0, 0 ] } );
		return this.tagDepth;

	}

	setBloom( v ) {

		this.params.bloom.value = v;

	}

	// the internal (scene) size of this frame
	internalSize( target = new Vector2() ) {

		return target.set( this._inW, this._inH );

	}

	// size the targets, jitter the camera for this frame and write it into the frame uniforms (call
	// before tracing)
	beginFrame() {

		this._resize();
		const cam = this.camera;
		cam.updateMatrixWorld();
		if ( cam.matrixWorldInverse ) cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		// floating origin at the camera: the GPU sees every position relative to it ( Frame.setRenderOrigin ), so the view
		// rays and the craft and cockpit stay exact however far the camera is from the hole
		setRenderOrigin( _origin.setFromMatrixPosition( cam.matrixWorld ) );
		this.motionBlur.updateCamera( cam ); // the unjittered camera: the jitter never blurs
		this.taau.advance();
		const [ jx, jy ] = this.aaMode === 'taa' ? this.taau.jitter() : [ 0, 0 ];
		// three's setViewOffset( w, h, jx, jy, w, h ) moves the view window by +jx px right / +jy px down,
		// i.e. a clip-space translation of ( -2 jx / w, +2 jy / h )
		setFrameCamera( cam, this._inW, this._inH, {
			jitterX: - jx, jitterY: jy,
			prevViewProj: this._hasPrev ? this._prevVP : null,
			prevCameraPos: this._hasPrev ? this._prevCamPos : null,
			prevOrigin: this._hasPrev ? this._prevOrigin : null,
		} );
		const F = FrameUniforms.fields;
		F.outputResolution.value.set( this._outW, this._outH );
		F.exposure.value = this.params.exposure.value;
		this._prevVP.copy( F.viewProjNoJitter.value );
		this._prevCamPos.copy( F.cameraPos.value );
		( this._prevOrigin = this._prevOrigin || _origin.clone() ).copy( _origin );
		this._hasPrev = true;

	}

	render() {

		if ( ! this._inW ) this.beginFrame();
		this._aoOn = this.aoEnabled && this.params.aoStrength.value > 0;
		if ( this._aoOn ) {

			if ( ! this._aoBuilt ) { this._buildAO(); this._sizeAO(); }
			this._aoDepthPass.render( { colorViews: [ this.aoDepth.texture ], clear: CLR } );
			this.gtao.render();
			this._aoBlurXPass.render( { colorViews: [ this.aoBlurX.texture ], clear: CLR } );
			this._aoBlurYPass.render( { colorViews: [ this.aoBlurY.texture ], clear: CLR } );
			this._beautyPass.render( { colorViews: [ this.beauty.texture ], clear: CLR } );

		}

		if ( this.aaMode === 'taa' ) this.taau.render();
		else {

			// the spatial modes write the upscale's next history target, so everything downstream ( the HUD composite, the motion
			// blur, bloom, the final pass ) reads it unchanged; the upscale starts afresh when it comes back
			const t = this.taau, dst = 1 - t._cur;
			this.aa.render( this.aaMode, t.history[ dst ].textures[ 0 ] );
			t._cur = dst;
			t._needsRestart = true;
			if ( this.afterSpatial ) this.afterSpatial(); // VR: the HUD panel goes over the resolved image here ( src/xr/XRRender.js )

		}

		// the shutter is a time, the velocity target is motion per frame: scale by shutter / frame time ( the smoothed dt, capped )
		// none in the cabin ( seated or walking: a head turn smeared the lettering and the cabin edges ); outside it is the film look
		this.motionBlur.shutter.value = this.cabinView || this.vr ? 0 : MathUtils.clamp( SHUTTER_S / Math.max( FrameUniforms.fields.dt.value, 1e-4 ), 0.08, 0.6 );
		this.motionBlur.compute( this._outW, this._outH );
		this.holo.render( this._outW, this._outH );
		for ( const [ pass ] of this._bloomPasses ) pass.render();
		const out = this.outputView || ( this.outputTexture ? this.outputTexture.view( { dimension: '2d', mipLevelCount: 1 } ) : GPU.context.getCurrentTexture().createView() );
		const fmt = this.outputView && this.outputViewFormat !== this.outputFormat ? this.outputViewFormat : null;
		( fmt ? this._formats.get( fmt ) : this._finalPass ).render( { colorViews: [ out ], clear: CLR } );
		const vs = this.outputView && this.outputViewSize;
		this.screens.render( out, vs ? vs.width : this._outW, vs ? vs.height : this._outH, fmt );
		// meter this frame's image; the result is used from the next frame on
		if ( this.meter ) this.meterKernel.dispatch( [ 1, 1, 1 ] );

	}

	// another output format ( a VR headset's, when not the canvas' ): the passes that write the output get a pipeline for it too
	prepareFormat( format ) {

		if ( format === this.outputFormat || this._formats.has( format ) ) return;
		this._formats.set( format, this._finalPass.withFormats( [ format ] ) );
		this.screens.addFormat( format );

	}

	endFrame() {

		this.taau.clearViewOffset();
		this.taau.endFrame();

	}

	// every pass with its GPU object, for a profiler: [ name, pass ]
	passes() {

		const list = this._aoBuilt ? [ [ 'AO depth', this._aoDepthPass ], [ 'GTAO', this.gtao._pass ], [ 'AO blur x', this._aoBlurXPass ], [ 'AO blur y', this._aoBlurYPass ], [ 'AO composite', this._beautyPass ] ] : [];
		list.push( [ 'TAAU', this.taau._resolve[ 0 ] ], [ 'TAAU ', this.taau._resolve[ 1 ] ] );
		if ( this.aa._passes ) for ( const k in this.aa._passes ) list.push( [ 'AA ' + k, this.aa._passes[ k ] ] );
		this._bloomPasses.forEach( ( [ p ], i ) => list.push( [ 'bloom ' + i, p ] ) );
		list.push( [ 'motion blur tiles', this.motionBlur.tileKernel ], [ 'motion blur neighbours', this.motionBlur.neighborKernel ] );
		list.push( [ 'holo', this.holo ], [ 'final', this._finalPass ], [ 'crisp screens', this.screens ], [ 'auto exposure', this.meterKernel ] );
		return list;

	}

}
