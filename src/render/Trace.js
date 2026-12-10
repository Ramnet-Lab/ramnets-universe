import { ComputeKernel } from '../engine/gpu/Compute.js';
import { Texture, StorageBuffer } from '../engine/gpu/Texture.js';
import { UniformBlock } from '../engine/gpu/Uniforms.js';
import { ShaderModule } from '../engine/gpu/Shader.js';
import { Readback } from '../engine/gpu/Readback.js';
import { FullscreenPass } from '../engine/render/FullscreenPass.js';
import { FrameUniforms } from '../engine/render/Frame.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { kerrModule, kerrParams } from '../physics/kerr.js';
import { toKS } from '../physics/kerrCPU.js';
import { exploreTetrad, boostTetrad } from '../flight/tetrad.js';
import { diskModule } from './disk.wgsl.js';
import { createBodiesModule, MAX_BODIES, LIGHT_COUNT, BODY_BINS, BODY_KIND } from './bodies.wgsl.js';
import { seedRotation } from './Starfield.js';
import { Matrix4 } from '../engine/math/index.js';

// The Kerr tracer. For every internal-resolution pixel it builds the world ray from
// frame.invViewProj (the jittered camera, reversed-Z), aberrates it for a moving observer, and
// integrates the null geodesic backwards with kerrStepRK4 until it is captured, escapes to the
// starfield, or is stopped by an opaque body. Writes
//   color     linear HDR, front to back: disk layers, bodies, the sky seen through the hole's lensing
//   depth     reversed-Z of the apparent position C + n s (s = path length to the first opaque hit or
//             the first disk crossing with opacity > 0.5), 0 for sky, shadow and wormhole views
//   velocity  uv motion of that apparent position (current uv minus previous, uv y down, history uv =
//             uv - velocity), sky keeps the rotation-only reprojection
// into the textures TemporalUpscale reads. Compute shaders can't write depth32float, so a small
// fullscreen pass copies the r32float depth into the depth32float target with frag_depth.
//
// Frames: world space is the outgoing Kerr-Schild Cartesian chart through the axis remap of
// kerrToKS / kerrFromKS (hole at the origin, M = 1, spin axis +Y). Rays and the disk are handled in
// KS, bodies in world space (the remap is a pure rotation, so both agree).
//
// Camera: ONE photon path for every mode. The pixel's world direction is split on the tetrad's world axes
// (camRight / camUp / camBack) and kerrInitPhotonTetrad turns it into the backward photon of that observer;
// gravitational shift, aberration and Doppler all come from the tetrad. Ship mode supplies the ship's tetrad
// (setCameraTetrad); explore mode uses a static observer ( ZAMO inside the ergosurface ) at the camera, boosted by
// obsBeta ( kept for tests: the observer's velocity as a fraction of c in world axes ).
// ( older note, same convention: ) obsBeta is the camera's velocity as a fraction of c in world space. The pixel direction
// n is what the moving observer sees; the static-frame direction cos( th_s ) = ( cos th_o - beta ) /
// ( 1 - beta cos th_o ) (th measured from beta). Check of the sign: at cos th_o = beta the static ray
// is perpendicular to the motion, so the observer's forward hemisphere of the static sky is squeezed
// into the cone cos th_o > beta around the heading: stars crowd ahead. The Doppler factor is
// D = 1 / ( gamma ( 1 - beta cos th_o ) ), above 1 ahead (blueshift).
//
// Disk: opacity from the advected turbulence of disk.wgsl.js, emission from Page-Thorne flux and
// temperature shifted by g = camFactor * D * kerrDiskRedshift (intensity g^4, colour of a blackbody
// at g T), composited front to back so the far side and the higher-order images show through gaps.
//
// Bodies: broad phase on the radial range, then the straight step segment against each sphere. The
// nearest opaque hit shades the surface and stops. A wormhole (kind WORMHOLE) is an Ellis throat of
// radius rho0 = radius / 3 ( radius / 2 for the portal home, see bodyThroat ) inside an influence sphere
// of the full radius: a ray with impact parameter b < rho0 sees the destination sky (rotated by a
// seed-derived rotation, deflected by pi ( 1 - b / rho0 )), one with rho0 <= b < radius is bent toward
// the centre once, at its closest approach, by ( pi / 4 ) ( rho0 / b )^2 and keeps integrating. The bend
// turns the rest of the step about the closest approach point ( far out a step is longer than the whole
// sphere ), and a wormhole never bends a ray twice in a row ( the bent line approaches the centre again ). A
// camera inside the influence sphere gives its rays only the part of the bend still ahead of them.
//
// bodyRMin / bodyRMax already include the body radii (they bound |centre| - radius .. |centre| +
// radius over all bodies), so the broad phase is a plain overlap of the step's radial range. Inside
// it, 32 radial bins hold a 64-bit mask of the bodies whose shell touches them: a step ORs the masks
// of the bins it spans and tests only those bodies (the loop over all of them cost more than the RK4).

const TAU0 = 3;
const _vpAbs = new Matrix4();
const _shift = new Matrix4();
const NO_PICK = 0xffffffff;

// The star kernel's main ( starMode ): the same camera, bodies, portals, depth and velocity as the hole's, but straight rays.
// A star bends light by 4 M / b: under a pixel at the distances the planets keep, so the ray is a line from the camera,
// turned only by the wormholes. The line is cut into segments at the bends ( at most STAR_SEGMENTS ); in each, trBodies
// finds the nearest surface, portal, ring crossing and wormhole bend at once, and the star is a sphere at the origin.
// The star's surface: blackbody at its temperature, deeply limb darkened and shifting warmer and darker toward the edge,
// granulation cells that boil slowly, larger turbulent cells and dark spots with penumbrae. The disc sits where ACES keeps its
// colour ( a few times the exposure's mid grey ): a red dwarf reads orange-red and a hot star blue-white; only a small core near the
// disc's centre burns past white for the bloom. The corona: a bright inner ring, a wide halo and slow streamer rays, mostly hidden
// in front of the disc so it never fogs it.
const STAR_MAIN = /* wgsl */`
const STAR_SEGMENTS: u32 = 6u;
const STAR_SURF: f32 = 3.0; // mid-disc radiance of a lum 1 star: colour survives the tone curve there
const STAR_CORE: f32 = 7.0; // the extra at the very centre of the disc ( the bloom's source )

// a star's colour, richer than the blackbody's ( which is near white from 5000 K up ): the hot ones blue, the cool ones orange-red
fn trStarColor( T: f32 ) -> vec3f {
	let c = pow( blackbodyColor( T ), vec3f( 2.3 ) );
	return c / max( max( c.x, c.y ), max( c.z, 1e-6 ) );
}

fn trStarSurface( N: vec3f, mu: f32, cellPx: f32 ) -> vec3f {
	let sp = traceParams.star;
	let t = kerrParams.timeM;
	let a = t * 0.0035;
	let ca = cos( a );
	let sa = sin( a );
	let q = vec3f( N.x * ca - N.z * sa, N.y, N.x * sa + N.z * ca );
	// granulation: bright cell centres, dark lanes, slowly boiling; faded out where the cells shrink under a few pixels, and
	// foreshortened away at the limb
	let g = bodyVoronoi( q * 40.0 + vec3f( 0.0, t * 0.006, t * 0.004 ) );
	let gAmp = 0.32 * smoothstep( 1.2, 3.5, cellPx ) * smoothstep( 0.05, 0.4, mu );
	let gran = 1.0 - gAmp + gAmp * smoothstep( 0.02, 0.35, g.edge ) * ( 0.8 + 0.4 * g.id.x );
	// supergranulation and turbulence
	let n = perlin3( q * 3.2 + vec3f( t * 0.0021, - t * 0.0013, 0.0 ) ) + 0.5 * perlin3( q * 7.5 - vec3f( 0.0, t * 0.003, t * 0.002 ) );
	// spots: low and mid latitudes, more on cool stars; a dark umbra inside a penumbra, drifting slowly
	let sn = perlin3( q * 2.4 + vec3f( 17.0, 3.0, 5.0 + t * 0.0004 ) ) + 0.25 * perlin3( q * 9.0 );
	let band = 1.0 - smoothstep( 0.4, 0.72, abs( q.y ) );
	let pen = smoothstep( 0.42, 0.5, sn ) * band * mix( 1.0, 0.55, sp.w );
	let umb = smoothstep( 0.55, 0.62, sn ) * band * mix( 1.0, 0.55, sp.w );
	// limb darkening ( a strong power law: the edge falls to a few per cent ) and reddening: the edge shows cooler, higher layers
	let limb = 0.06 + 0.94 * pow( mu, 0.75 );
	let T = sp.z * ( 0.68 + 0.32 * sqrt( mu ) ) * ( 1.0 + 0.04 * n ) * ( 1.0 - 0.12 * pen - 0.25 * umb );
	let col = trStarColor( T );
	// the core: the disc's centre brightens past white for the bloom, its colour kept at the edge of the hot spot
	let core = STAR_CORE * pow( mu, 16.0 );
	let lit = pow( sp.y, 0.35 ) * limb * gran * ( 1.0 + 0.12 * n ) * ( 1.0 - 0.45 * pen ) * ( 1.0 - 0.8 * umb );
	return col * ( STAR_SURF * lit ) + mix( col, vec3f( 1.0 ), 0.3 ) * ( core * pow( sp.y, 0.35 ) * gran * ( 1.0 - 0.9 * umb ) );
}

// the corona's glow for a sight line passing the centre at impact parameter b, its closest point along u ( a unit vector from the
// centre ): a bright inner corona a few tenths of a radius thick, a wide faint halo, and streamers: rays that come and go with
// the angle around the star, turning slowly
fn trCorona( b: f32, u: vec3f ) -> vec3f {
	let sp = traceParams.star;
	let R = sp.x;
	let x = max( b, R ) / R;
	let col = trStarColor( sp.z * 1.05 );
	let t = kerrParams.timeM;
	let sv = perlin3( u * 3.0 + vec3f( 0.0, t * 0.0008, 0.0 ) ) + 0.5 * perlin3( u * 7.0 - vec3f( t * 0.0011, 0.0, 0.0 ) );
	let rays = pow( sat( 0.5 + 0.9 * sv ), 4.0 );
	let streamer = rays * 0.7 * exp( - ( x - 1.0 ) / 0.45 ) * smoothstep( 1.0, 1.08, x );
	return col * ( pow( sp.y, 0.8 ) * ( 2.2 * exp( - ( x - 1.0 ) / 0.1 ) + 0.55 * exp( - ( x - 1.0 ) / 0.5 ) + 0.1 * pow( 1.0 / x, 2.5 ) + streamer ) );
}

@compute @workgroup_size( WG_X, WG_Y, 1 )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let size = textureDimensions( trColor );
	if ( gid.x >= size.x || gid.y >= size.y ) { return; }
	let px = vec2i( gid.xy );
	// COVER{ the cabin's opaque surfaces, drawn before the trace in the cockpit view ( ShipRenderer.renderOpaque ), hide every
	// pixel with scene depth: nothing traced there is seen, so it is not traced. Only its depth ( none ) and hit ( none ) are written,
	// for the depth copy and the tags; the cursor's pixel is traced for picking ( its colour is not written ).
	let covered = traceParams.covered != 0u && textureLoad( trCover, px, 0 ) > 0.0;
	if ( covered && any( px != traceParams.cursor ) ) {
		textureStore( trDepth, px, vec4f( 0.0 ) );
		textureStore( trHit, px, vec4u( NO_BODY, 0u, 0u, 0u ) );
		return;
	}
	// }COVER
	let uv = ( vec2f( gid.xy ) + 0.5 ) / vec2f( size );
	let nView = viewRay( uv );
	let C = frame.origin + frame.cameraPos;
	let nLoc = normalize( vec3f( dot( nView, traceParams.camRight.xyz ), dot( nView, traceParams.camUp.xyz ), dot( nView, traceParams.camBack.xyz ) ) );
	let P0 = kerrToKS( C );
	let gCam = kerrTetradEnergy( P0, traceParams.camE0, traceParams.camE1, traceParams.camE2, traceParams.camE3, nLoc );
	let dark = ! ( gCam > 0.0 && gCam < 1.0e4 );
	let pxAng = length( viewRay( uv + vec2f( 1.0 / f32( size.x ), 0.0 ) ) - nView );
	let Rs = traceParams.star.x;
	// the ray's direction as the camera's observer sees it ( aberration from the tetrad ), then a straight line
	let st = kerrInitPhotonTetrad( P0, traceParams.camE0, traceParams.camE1, traceParams.camE2, traceParams.camE3, nLoc );
	var dir = normalize( kerrFromKS( kerrRHS( st.P, st.p, 1.0 ).dP ) );
	var p = C;
	var acc = vec3f( 0.0 );
	var T = select( 1.0, 0.0, dark );
	var s = 0.0;
	var sDepth = - 1.0;
	var pickId = NO_BODY;
	var velBody = NO_BODY;
	var bent = NO_BODY;
	var endKind = HIT_NONE;
	var endId = NO_BODY;
	var endT = 0.0;
	var endP = vec3f( 0.0 );
	var endV = vec3f( 0.0 );
	var endB = 0.0;
	var starHit = false;
	var escaped = false;
	let hasBodies = traceParams.bodyCount > 0u;

	for ( var k = 0u; k < select( STAR_SEGMENTS, 0u, dark ); k ++ ) {
		// the segment: from p to well past every body
		let L = length( p ) + traceParams.bodyRMax + Rs + 4.0;
		let w1 = p + dir * L;
		// the star along it ( distance, or L + 1 for none )
		let bq = dot( p, dir );
		let cq = dot( p, p ) - Rs * Rs;
		let disc = bq * bq - cq;
		var tStar = L + 1.0;
		if ( disc > 0.0 && cq > 0.0 ) {
			let ts = - bq - sqrt( disc );
			if ( ts > 0.0 ) { tStar = ts; }
		}
		var hit: TrHit;
		hit.t = 2.0;
		hit.kind = HIT_NONE;
		hit.bendAngle = 0.0;
		hit.ringT = 2.0;
		hit.ringId = NO_BODY;
		if ( hasBodies ) {
			// the radial range the line covers: its closest approach to the centre ( inside the segment ) out to its farther end
			let xc = clamp( - bq, 0.0, L );
			let rLo = length( p + dir * xc );
			let rHi = max( length( p ), length( w1 ) );
			if ( rHi >= traceParams.bodyRMin && rLo <= traceParams.bodyRMax ) {
				hit = trBodies( p, w1, rLo, rHi, C, k == 0u, bent );
			}
		}
		// in distances along the line
		let tHit = select( L + 2.0, hit.t * L, hit.kind != HIT_NONE );
		let tRing = select( L + 2.0, hit.ringT * L, hit.ringId != NO_BODY );
		let tBend = select( L + 2.0, max( hit.bendT, 0.0 ) * L, hit.bendAngle > 0.0 );
		let tEnd = min( tHit, tStar );

		// the corona, for the part of the line up to whatever comes first ( it is centred on the closest approach )
		let tNext = min( tEnd, min( tRing, tBend ) );
		let x0 = - bq;
		let b = length( p + dir * x0 );
		let w = max( Rs, 0.5 * b );
		let cov = sat( 0.5 + ( min( tNext, L ) - x0 ) / ( 2.0 * w ) ) * sat( 0.5 + x0 / ( 2.0 * w ) );
		let cp = p + dir * x0;
		// in front of the disc only a little of it shows: the disc must not be fogged
		acc += T * trCorona( b, cp / max( length( cp ), 1e-6 ) ) * cov * select( 1.0, 0.2, tStar <= L );

		if ( tRing < tEnd && tRing <= tBend ) {
			// a planetary ring: a translucent layer, then the line goes on from just past it
			let P = p + dir * tRing;
			let rg = bodyRing( hit.ringId, P, - dir );
			acc += T * rg.a * rg.rgb;
			T *= 1.0 - rg.a;
			if ( rg.a > 0.3 && pickId == NO_BODY ) { pickId = hit.ringId; }
			if ( rg.a > 0.5 && sDepth < 0.0 ) { sDepth = s + tRing; velBody = hit.ringId; }
			s += tRing + 1e-3;
			p = P + dir * 1e-3;
			if ( T < 0.01 ) { break; }
			continue;
		}
		if ( hit.bendAngle > 0.0 && tBend < tEnd ) {
			// a wormhole's lens: the line turns at its closest approach ( or here, for a camera inside the sphere )
			let Pc = p + dir * tBend;
			dir = normalize( bodyRotate( dir, hit.bendAxis, hit.bendAngle ) );
			s += tBend;
			p = Pc;
			bent = hit.bendId;
			continue;
		}
		if ( hit.kind == HIT_SURFACE && tHit <= tStar ) {
			endKind = HIT_SURFACE;
			endId = hit.id;
			endT = T;
			endP = p + dir * tHit;
			endV = - dir;
			if ( pickId == NO_BODY ) { pickId = hit.id; }
			if ( sDepth < 0.0 ) { sDepth = s + tHit; velBody = hit.id; }
			T = 0.0;
			break;
		}
		if ( hit.kind == HIT_PORTAL && tHit <= tStar ) {
			endKind = HIT_PORTAL;
			endId = hit.id;
			endT = T;
			endP = hit.toC;
			endV = dir;
			endB = hit.b;
			pickId = hit.id;
			T = 0.0;
			break;
		}
		if ( tStar <= L ) {
			starHit = true;
			let P = p + dir * tStar;
			let N = P / Rs;
			let mu = sat( - dot( N, dir ) );
			let cellPx = ( Rs / 40.0 ) / max( ( s + tStar ) * pxAng, 1e-6 );
			acc += T * trStarSurface( N, mu, cellPx );
			if ( sDepth < 0.0 ) { sDepth = s + tStar; }
			T = 0.0;
			break;
		}
		escaped = true;
		break;
	}

	if ( endKind == HIT_SURFACE ) {
		acc += endT * bodyShade( endId, endP, normalize( endP - bodies[ 2u * endId ].xyz ), endV );
	} else if ( endKind == HIT_PORTAL ) {
		let dxPix = pxAng * length( bodies[ 2u * endId ].xyz - C ) / bodyThroat( endId );
		acc += endT * trPortalSky( endId, endV, endB, endP, gCam, dxPix );
	}
	if ( escaped ) { acc += T * trSky( dir, gCam, 0.0 ); }

	var depth = 0.0;
	var vel = vec2f( 0.0 );
	if ( sDepth >= 0.0 ) {
		let A = vec4f( frame.cameraPos + nView * sDepth, 1.0 );
		let clip = frame.viewProj * A;
		depth = select( 0.0, clamp( clip.z / clip.w, 0.0, 1.0 ), clip.w > 1e-4 );
		var Ap = A;
		if ( velBody != NO_BODY ) { Ap = vec4f( A.xyz - ( bodies[ 2u * velBody ].xyz - bodiesAux[ 4u * velBody ].xyz ), 1.0 ); }
		let cur = trProject( frame.viewProjNoJitter, A );
		let prev = trProject( frame.prevViewProjNoJitter, Ap );
		vel = cur.xy - prev.xy;
		if ( prev.z <= 1e-4 || cur.z <= 1e-4 ) { vel = vec2f( 8.0 ); }
	} else {
		let cur = trProject( frame.viewProjNoJitter, vec4f( nView, 0.0 ) );
		let prev = trProject( frame.prevViewProjNoJitter, vec4f( nView, 0.0 ) );
		vel = cur.xy - prev.xy;
		if ( prev.z <= 1e-4 ) { vel = vec2f( 8.0 ); }
	}

	if ( all( px == traceParams.cursor ) ) { trPick[ 0 ] = pickId; }
	if ( ! covered ) {
		textureStore( trColor, px, vec4f( max( acc, vec3f( 0.0 ) ) * traceParams.fade, 1.0 ) );
	}
	textureStore( trDepth, px, vec4f( depth, 0.0, 0.0, 0.0 ) );
	if ( ! covered ) {
		textureStore( trVelocity, px, vec4f( vel, 0.0, 0.0 ) );
	}
	textureStore( trHit, px, vec4u( pickId, 0u, 0u, 0u ) );
}
`;

export class Trace {

	// color / velocity: rgba16float Textures with 'storage'; depth: depth32float Texture with 'render'
	constructor( { starfield, blackbody, color, velocity, depth } ) {

		this.starfield = starfield;
		this.cameraTetrad = null; // ship mode: set by setCameraTetrad; null = the explore camera ( static / ZAMO tetrad )
		this.color = color;
		this.velocity = velocity;
		this.depth = depth;
		this.depthStore = new Texture( { label: 'trace depth', format: 'r32float', usage: [ 'sample', 'storage' ] } );
		// body index of the nearest body each pixel's bent ray reached ( surfaces and wormhole views, lensed ones included ),
		// 0xffffffff for none ( disk, sky, shadow ): the same value picking reads, from the same frame. Sized like the other targets.
		this.hitTexture = new Texture( { label: 'trace hits', format: 'r32uint', usage: [ 'sample', 'storage' ] } );

		this.params = new UniformBlock( 'TraceParams', {
			obsBeta: [ 'vec3f', [ 0, 0, 0 ] ], // explore camera: velocity / c in world axes, boosts the default tetrad (zero in ship mode)
			camE0: [ 'vec4f', [ 1, 0, 0, 0 ] ], // camera tetrad ( t, X, Y, Z ) in the outgoing chart, filled by render()
			camE1: [ 'vec4f', [ 0, 1, 0, 0 ] ],
			camE2: [ 'vec4f', [ 0, 0, 1, 0 ] ],
			camE3: [ 'vec4f', [ 0, 0, 0, 1 ] ],
			camRight: [ 'vec4f', [ 1, 0, 0, 0 ] ], // world axes the tetrad legs follow ( right, up, back )
			camUp: [ 'vec4f', [ 0, 1, 0, 0 ] ],
			camBack: [ 'vec4f', [ 0, 0, 1, 0 ] ],
			fade: [ 'f32', 1 ], // output multiplier ( the ship's last seconds )
			maxSteps: [ 'u32', 600 ],
			quality: [ 'f32', 1 ], // scales every affine step
			diskBrightness: [ 'f32', 9 ],
			bodyCount: [ 'u32', 0 ],
			bodyRMin: [ 'f32', 0 ],
			bodyRMax: [ 'f32', 0 ],
			binLog0: [ 'f32', 0 ], // the bins' log2 r origin and bins per log2 r, set by render() from bodyRMin / bodyRMax
			binScale: [ 'f32', 1 ],
			cursor: [ 'vec2i', [ - 1, - 1 ] ], // internal-resolution pixel whose body id is written to pickBuffer
			covered: [ 'u32', 0 ], // 1: skip the pixels trCover ( the scene depth, cabin drawn first ) has depth at ( see render() )
			rEscape: [ 'f32', 400 ],
			farStep: [ 'f32', 1.2 ], // extra step growth far from the hole ( 1 + farStep at r > 30 )
			starMode: [ 'u32', 0 ], // 1: the system's centre is a star ( World._setCenter ): starKernel traces it
			star: [ 'vec4f', [ 0, 0, 0, 0 ] ], // the star: radius ( M ), lum ( 1 = the home disk's light ), temperature ( K ), brightness 0 .. 1
			// bodies by radial shell: 32 bins over bodyRMin .. bodyRMax, even in log r, each two u32 masks of the bodies touching it
			binMask: [ 'vec4u[' + BODY_BINS / 2 + ']' ],
			lightPos: [ 'vec4f[' + LIGHT_COUNT + ']' ],
			lightCol: [ 'vec4f[' + LIGHT_COUNT + ']' ],
		} );
		this.bodyBuffer = new StorageBuffer( { label: 'trace bodies', count: MAX_BODIES * 2, type: 'vec4f' } );
		// bodiesAux: four vec4f per body, [ 4 i ] the centre one frame ago, [ 4 i + 1 .. 3 ] a wormhole's sky rotation
		this.bodyAux = new StorageBuffer( { label: 'trace bodies aux', count: MAX_BODIES * 4, type: 'vec4f' } );
		this._auxData = new Float32Array( MAX_BODIES * 16 );
		this._centres = new Float32Array( MAX_BODIES * 4 ); // centres of the last write
		this._wormSeeds = []; // [ body index, 24 bit seed ] of the wormholes of the last write
		this._rotKey = '';
		this._hasCentres = false;
		this.maxStepsRest = 600; // rays are cut at this many steps while the picture is still ( TAAU converges )
		this.maxStepsMoving = 300; // ... and at this many while the camera moves
		this._lastView = null;
		this._stepsOwned = 600; // the default in the params block
		// World writes the bodies once per frame, before the trace: the write is where the previous centres are kept
		const write = this.bodyBuffer.write.bind( this.bodyBuffer );
		this.bodyBuffer.write = ( data, byteOffset = 0 ) => {

			if ( byteOffset === 0 ) this._onBodies( data );
			write( data, byteOffset );

		};

		this.pickBuffer = new StorageBuffer( { label: 'trace pick', count: 1, type: 'u32', data: new Uint32Array( [ NO_PICK ] ) } );
		this.pickReadback = new Readback( { byteLength: 4, label: 'trace pick' } );
		this._pickWaiting = [];
		this._pickInflight = [];
		this.pickReadback.onData = ( data ) => {

			const id = new Uint32Array( data )[ 0 ];
			for ( const resolve of this._pickInflight ) resolve( id === NO_PICK ? null : id );
			this._pickInflight = [];

		};

		const bodiesModule = createBodiesModule( { params: this.params, buffer: this.bodyBuffer, aux: this.bodyAux, blackbody } );

		const shared = /* wgsl */`
const TAU0: f32 = ${ TAU0.toFixed( 1 ) };
const BODY_BINS: u32 = ${ BODY_BINS }u;
const HIT_NONE: u32 = 0u;
const HIT_SURFACE: u32 = 1u;
const HIT_PORTAL: u32 = 2u;

// uv (0..1, y down) and clip w of a homogeneous point; w <= 0 means behind the lens
fn trProject( m: mat4x4f, v: vec4f ) -> vec3f {
	let c = m * v;
	return vec3f( c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5, c.w );
}

// the sky seen with a total frequency factor gD: intensity gD^4 (clamped to 50), colour tinted by the
// blackbody ratio at 6500 K * gD so gD = 1 is neutral
fn trSky( dir: vec3f, gD: f32, lod: f32 ) -> vec3f {
	let boost = min( pow4( gD ), 50.0 );
	let tint = blackbodyColor( 6500.0 * gD ) / blackbodyColor( 6500.0 );
	return starsSample( dir, lod ) * ( boost * tint );
}

struct TrHit {
	t: f32, // step fraction of the nearest opaque hit or portal view, 2 = none
	id: u32,
	kind: u32,
	b: f32, // portal impact parameter
	toC: vec3f, // portal: unit vector from the closest approach to the centre
	bendAxis: vec3f, // unit axis of the strongest wormhole bend this step
	bendAngle: f32,
	bendId: u32, // the wormhole of that bend
	bendT: f32, // step fraction of its closest approach; below 0 ( behind a camera inside the sphere ) the step is not turned
	ringT: f32, // step fraction of the nearest planetary ring crossing, 2 = none
	ringId: u32,
};

// the straight step w0 -> w1 (world) against the bodies in the radial bins it spans. cam: the camera ( world ), first: this is the
// ray's first step ( w0 = cam ), bent: the wormhole that last bent this ray ( it does not bend it again )
fn trBodies( w0: vec3f, w1: vec3f, rLo: f32, rHi: f32, cam: vec3f, first: bool, bent: u32 ) -> TrHit {
	return trBodiesIn( w0, w1, trBin( rLo ), trBin( rHi ), cam, first, bent );
}

// the radial bin of r ( World._bins, even in log r ). Its bodies are entered with a little slack in r, so a bin a hair off at an
// edge still holds every body the step can reach
fn trBin( r: f32 ) -> u32 {
	return u32( clamp( floor( ( log2( max( r, 1.0 ) ) - traceParams.binLog0 ) * traceParams.binScale ), 0.0, f32( BODY_BINS - 1u ) ) );
}

// as trBodies, over the bins b0 .. b1
fn trBodiesIn( w0: vec3f, w1: vec3f, b0: u32, b1: u32, cam: vec3f, first: bool, bent: u32 ) -> TrHit {
	var hit: TrHit;
	hit.t = 2.0;
	hit.id = NO_BODY;
	hit.kind = HIT_NONE;
	hit.b = 0.0;
	hit.toC = vec3f( 0.0, 1.0, 0.0 );
	hit.bendAxis = vec3f( 0.0, 1.0, 0.0 );
	hit.bendAngle = 0.0;
	hit.bendId = NO_BODY;
	hit.bendT = - 1.0;
	hit.ringT = 2.0;
	hit.ringId = NO_BODY;
	let d = w1 - w0;
	let dd = max( dot( d, d ), 1e-12 );
	let dh = d * inverseSqrt( dd );
	let inv = 1.0 / dd;
	var mask = vec2u( 0u );
	for ( var b = b0; b <= b1; b ++ ) {
		let e = traceParams.binMask[ b >> 1u ];
		mask |= select( e.xy, e.zw, ( b & 1u ) == 1u );
	}

	for ( var word = 0u; word < 2u; word ++ ) {
		var m = select( mask.x, mask.y, word == 1u );
		while ( m != 0u ) {
			let i = word * 32u + firstTrailingBit( m );
			m &= m - 1u;
			let cr = bodies[ 2u * i ];
			let R = cr.w;
			// closest approach first: most candidates die here. A ringed body is bounded by its ring's outer radius
			let flags = u32( bodies[ 2u * i + 1u ].w + 0.5 );
			let ringed = ( flags & 1u ) != 0u;
			let Rb = select( R, R * bodyRingOuter( flags ), ringed );
			let tc = dot( cr.xyz - w0, d ) * inv;
			let oc = cr.xyz - ( w0 + d * clamp( tc, 0.0, 1.0 ) );
			if ( dot( oc, oc ) >= Rb * Rb ) { continue; }
			let kind = u32( bodies[ 2u * i + 1u ].x + 0.5 );
			if ( kind == BODY_WORMHOLE ) {
				// the closest approach of the whole line must fall inside this step: once per ray. A camera inside the sphere
				// also takes rays whose closest approach is behind it, on their first step ( then w0 is the camera )
				if ( tc >= 1.0 || i == bent ) { continue; }
				if ( tc < 0.0 && ! ( first && dot( oc, oc ) < R * R ) ) { continue; }
				let ocl = cr.xyz - ( w0 + d * tc );
				let b = length( ocl );
				if ( b >= R ) { continue; }
				let rho = bodyThroat( i );
				let toC = ocl / max( b, 1e-4 );
				if ( b < rho && tc >= 0.0 ) {
					if ( tc < hit.t ) {
						hit.t = tc;
						hit.id = i;
						hit.kind = HIT_PORTAL;
						hit.b = b;
						hit.toC = toC;
					}
				} else {
					// bent once toward the centre at the closest approach; the bend fades to nothing at the influence sphere
					// so the lens has no visible outline. No glow is added: the rim is the sky's own light
					var alpha = 0.7853982 * pow2( rho / max( b, rho ) ) * ( 1.0 - smoothstep( 0.0, 1.0, ( b - rho ) / ( R - rho ) ) );
					if ( dot( cam - cr.xyz, cam - cr.xyz ) < R * R ) {
						// only the bend still ahead: the Ellis bend builds up symmetrically about the closest approach
						let xs = dot( w0 + d * tc - cam, dh );
						alpha *= 0.5 + 0.5 * xs * inverseSqrt( xs * xs + b * b + 1e-6 );
					}
					if ( alpha > hit.bendAngle ) {
						hit.bendAngle = alpha;
						hit.bendAxis = normalize( cross( dh, toC ) );
						hit.bendId = i;
						hit.bendT = tc;
					}
				}
			} else {
				if ( ringed ) {
					// the ring: the equatorial plane ( the spin axis of bodyShade ) crossed inside the annulus
					let ax = bodyAxis( u32( bodies[ 2u * i + 1u ].y + 0.5 ) );
					let dn = dot( d, ax );
					if ( abs( dn ) > 1e-9 ) {
						let tr = dot( cr.xyz - w0, ax ) / dn;
						if ( tr >= 0.0 && tr <= 1.0 && tr < hit.ringT ) {
							let rr = length( w0 + d * tr - cr.xyz ) / R;
							if ( rr > bodyRingInner( flags ) && rr < bodyRingOuter( flags ) ) {
								hit.ringT = tr;
								hit.ringId = i;
							}
						}
					}
				}
				let o = w0 - cr.xyz;
				let bq = dot( o, d );
				let cq = dot( o, o ) - R * R;
				if ( cq < 0.0 ) { continue; } // the step starts inside: the camera is in the body
				let disc = bq * bq - dd * cq;
				if ( disc < 0.0 ) { continue; }
				let t = ( - bq - sqrt( disc ) ) / dd;
				if ( t < 0.0 || t > 1.0 || t >= hit.t ) { continue; }
				hit.t = t;
				hit.id = i;
				hit.kind = HIT_SURFACE;
			}
		}
	}

	return hit;
}

// What a ray with impact parameter b < rho0 sees through wormhole i: the destination's sky, deflected by the
// Ellis lens. Rays through the middle go straight on; toward the throat edge the deflection diverges (the rays
// wind round the throat), so the whole destination sky crowds into a thin rim: the Einstein-ring-like edge is
// that sky's own light. The destination is another galaxy: its seed rotation ( bodiesAux, relative to the
// current sky ), a slightly brighter and hue-tinted overall light so the lens reads from far away.
// dxPix: impact parameter change per pixel over rho0, it sets the sky mip where the sky is compressed.
fn trPortalSky( i: u32, dh: vec3f, b: f32, toC: vec3f, gD: f32, dxPix: f32 ) -> vec3f {
	let pr = bodies[ 2u * i + 1u ];
	let rho = bodyThroat( i );
	let x = clamp( b / rho, 0.0, 0.9995 );
	let alpha = 0.9 * ( inverseSqrt( 1.0 - x * x ) - 1.0 );
	let slope = 0.9 * x * pow( 1.0 - x * x, - 1.5 );
	var axis = cross( dh, toC );
	if ( dot( axis, axis ) < 1e-8 ) { axis = cross( dh, vec3f( 0.0, 1.0, 0.1 ) ); }
	let bent = bodyRotate( dh, normalize( axis ), alpha );
	let dir = vec3f( dot( bodiesAux[ 4u * i + 1u ].xyz, bent ), dot( bodiesAux[ 4u * i + 2u ].xyz, bent ), dot( bodiesAux[ 4u * i + 3u ].xyz, bent ) );
	// angular sweep per pixel over one texel of the sky cube ( 2048 per face, 7.9e-4 rad )
	let lod = clamp( log2( max( slope * dxPix / 7.9e-4, 1.0 ) ), 0.0, 5.0 );
	let hc = bodyHueColor( pr.z );
	let hn = hc / max( max( hc.x, hc.y ), max( hc.z, 1e-3 ) );
	let tint = mix( vec3f( 1.0 ), hn, 0.3 );
	// a faint wash of the destination's diffuse light ( its Milky Way, mip 5 ) on top of the sharp stars
	var col = trSky( dir, gD, lod ) * 2.5 + trSky( dir, gD, 5.0 ) * 12.0 + vec3f( 0.01, 0.012, 0.016 ) * min( pow4( gD ), 50.0 );
	if ( ( u32( pr.w + 0.5 ) & BODY_FLAG_HOME_PORTAL ) != 0u ) {
		// the portal home: the destination is the black hole system, so its light leans toward the accretion disk's colour
		// ( the warm body of the disk, about 0.4 of its outer radius, not its blue-white inner edge ) in place of the hue tint:
		// a warm wash over the whole view and the disk's own light crowding into the Einstein-ring-like edge
		let dc = blackbodyColor( kerrDiskTemperature( 0.4 * kerrParams.rDiskOut ) );
		let dn = dc / max( max( dc.x, dc.y ), max( dc.z, 1e-6 ) );
		let dw = pow( dn, vec3f( 1.8 ) ); // a little richer than the blackbody, as the disk reads on screen
		col = col * dw + dw * ( 0.008 + 0.12 * smoothstep( 0.7, 1.0, x ) ) * min( pow4( gD ), 50.0 );
	} else {
		col *= tint;
	}
	return col;
}

`;

		const holeMain = /* wgsl */`
@compute @workgroup_size( WG_X, WG_Y, 1 )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let size = textureDimensions( trColor );
	if ( gid.x >= size.x || gid.y >= size.y ) { return; }
	let px = vec2i( gid.xy );
	// COVER{ the cabin's opaque surfaces, drawn before the trace in the cockpit view ( ShipRenderer.renderOpaque ), hide every
	// pixel with scene depth: nothing traced there is seen, so it is not traced. Only its depth ( none ) and hit ( none ) are written,
	// for the depth copy and the tags; the cursor's pixel is traced for picking ( its colour is not written ).
	let covered = traceParams.covered != 0u && textureLoad( trCover, px, 0 ) > 0.0;
	if ( covered && any( px != traceParams.cursor ) ) {
		textureStore( trDepth, px, vec4f( 0.0 ) );
		textureStore( trHit, px, vec4u( NO_BODY, 0u, 0u, 0u ) );
		return;
	}
	// }COVER
	let uv = ( vec2f( gid.xy ) + 0.5 ) / vec2f( size );
	let nView = viewRay( uv );
	let C = frame.origin + frame.cameraPos; // absolute world position ( frame positions are relative to frame.origin )
	let nLoc = normalize( vec3f( dot( nView, traceParams.camRight.xyz ), dot( nView, traceParams.camUp.xyz ), dot( nView, traceParams.camBack.xyz ) ) );
	let P0 = kerrToKS( C );
	let gCam = kerrTetradEnergy( P0, traceParams.camE0, traceParams.camE1, traceParams.camE2, traceParams.camE3, nLoc );
	// negative energy at infinity (inside the ergosphere): the ray cannot come from the sky
	let dark = ! ( gCam > 0.0 && gCam < 1.0e4 );
	let timeM = kerrParams.timeM;
	let rHorizon = kerrParams.rHorizon;
	let rIsco = kerrParams.rIsco;
	let rCapture = 1.01 * rHorizon;
	let hasBodies = traceParams.bodyCount > 0u;
	// pixel footprint: angle per pixel, for the band limit of the disk noise and the wormhole sky mip
	let pxAng = length( viewRay( uv + vec2f( 1.0 / f32( size.x ), 0.0 ) ) - nView );

	var st = kerrInitPhotonTetrad( P0, traceParams.camE0, traceParams.camE1, traceParams.camE2, traceParams.camE3, nLoc );
	var rPrev = kerrR( P0 );
	var binPrev = trBin( rPrev ); // the radial bin of rPrev: each step works out the bin of its end only
	var acc = vec3f( 0.0 );
	var T = 1.0;
	var s = 0.0; // coordinate path length so far
	var sDepth = - 1.0;
	var pickId = NO_BODY;
	var velBody = NO_BODY; // the body that set the depth ( its own motion goes into the velocity )
	var escaped = false;
	var bent = NO_BODY; // the wormhole that last bent this ray
	var endKind = HIT_NONE; // the surface or portal that ended the ray, shaded after the loop
	var endId = NO_BODY;
	var endT = 0.0; // the transmittance in front of it
	var endP = vec3f( 0.0 ); // surface: the hit point; portal: toC
	var endV = vec3f( 0.0 ); // surface: towards the viewer; portal: the ray direction
	var endB = 0.0; // portal: the impact parameter
	var goingOut = false; // the last step moved outward

	for ( var i = 0u; i < select( traceParams.maxSteps, 0u, dark ); i ++ ) {
		// far from the hole the field is weak and the step may grow: the shadow and the photon ring ( r < 12 ) keep the
		// original step, the far sky gets up to 2.2x
		// ... and outbound far out ( the outer planets, the wormholes: thousands of M ) the field is so weak that a step of half r
		// still bends the ray by under a hundredth of a radian: the sky past the planets costs a dozen steps, not a hundred
		let h = kerrStepSize( st.P, traceParams.quality ) * ( 1.0 + traceParams.farStep * smoothstep( 12.0, 30.0, rPrev ) ) * select( 1.0, 1.0 + 2.0 * smoothstep( 80.0, 400.0, rPrev ), goingOut );
		var nx = kerrStepRK4( st.P, st.p, 1.0, h );
		var r1 = kerrR( nx.P );
		var bin1 = trBin( r1 );
		let seg = length( nx.P - st.P );
		var stop = false;

		var hit: TrHit;
		hit.t = 2.0;
		hit.kind = HIT_NONE;
		hit.bendAngle = 0.0;
		hit.ringT = 2.0;
		hit.ringId = NO_BODY;
		let w0 = kerrFromKS( st.P );
		let w1 = kerrFromKS( nx.P );
		if ( hasBodies && max( rPrev, r1 ) >= traceParams.bodyRMin && min( rPrev, r1 ) <= traceParams.bodyRMax ) {
			hit = trBodiesIn( w0, w1, min( binPrev, bin1 ), max( binPrev, bin1 ), C, i == 0u, bent );
		}

		// the disk plane Z = 0, unless an opaque body is in front of the crossing
		if ( ( st.P.z > 0.0 ) != ( nx.P.z > 0.0 ) ) {
			var td = st.P.z / ( st.P.z - nx.P.z );
			var Pc = mix( st.P, nx.P, td );
			// the ray curves inside a step, so the chord crossing moves with the step phase: at grazing views that showed as
			// contour lines in the disk, and as stair steps along streak edges. Where the crossing matters, intersect the plane
			// with the cubic Hermite curve through the end points and their tangents instead ( two extra derivative
			// evaluations, only at disk crossings )
			let rcl = kerrR( Pc );
			if ( rcl > 0.9 * rHorizon && rcl < 1.05 * kerrParams.rDiskOut ) {
				let m0 = kerrRHS( st.P, st.p, 1.0 ).dP * h;
				let m1 = kerrRHS( nx.P, nx.p, 1.0 ).dP * h;
				for ( var k = 0; k < 3; k ++ ) {
					let t2 = td * td;
					let z = st.P.z * ( 2.0 * t2 * td - 3.0 * t2 + 1.0 ) + m0.z * ( t2 * td - 2.0 * t2 + td ) + nx.P.z * ( 3.0 * t2 - 2.0 * t2 * td ) + m1.z * ( t2 * td - t2 );
					let dz = st.P.z * ( 6.0 * t2 - 6.0 * td ) + m0.z * ( 3.0 * t2 - 4.0 * td + 1.0 ) + nx.P.z * ( 6.0 * td - 6.0 * t2 ) + m1.z * ( 3.0 * t2 - 2.0 * td );
					if ( abs( dz ) > 1e-5 ) { td = clamp( td - z / dz, 0.0, 1.0 ); }
				}
				let t2 = td * td;
				Pc = st.P * ( 2.0 * t2 * td - 3.0 * t2 + 1.0 ) + m0 * ( t2 * td - 2.0 * t2 + td ) + nx.P * ( 3.0 * t2 - 2.0 * t2 * td ) + m1 * ( t2 * td - t2 );
			}
			let rc = kerrR( Pc );
			if ( td < hit.t && rc > rHorizon && rc < kerrParams.rDiskOut ) {
				let pc = mix( st.p, nx.p, td );
				// inside the ISCO there is only a faint plunging glow, so the photon ring and the shadow edge stay crisp.
				// No circular orbit exists there: the glow is shifted as if it moved on the ISCO orbit (the crossing
				// point scaled out along the plane to r = rIsco; in the plane r^2 + a^2 = X^2 + Y^2)
				let plunge = rc < rIsco;
				let a2 = kerrParams.spin * kerrParams.spin;
				let Po = select( Pc, Pc * sqrt( ( rIsco * rIsco + a2 ) / ( rc * rc + a2 ) ), plunge );
				let g = gCam * kerrDiskRedshift( Po, pc, 1.0 );
				let rEm = select( rc, 1.12 * rIsco, plunge );
				// footprint of the pixel on the disk in ln r: path length so far times the pixel angle, stretched at grazing incidence
				let dz = abs( ( nx.P.z - st.P.z ) / max( seg, 1e-6 ) );
				let fpl = min( pxAng * ( s + seg * td ) / ( max( dz, 0.3 ) * rc ), 0.6 );
				let dens = select( diskDensityAA( rc, atan2( Pc.y, Pc.x ), timeM, fpl ), 0.05 * smoothstep( rHorizon, rIsco, rc ), plunge );
				let flux = kerrDiskFlux( rEm ) * select( 1.0, 0.5, plunge );
				let emission = blackbodyColor( g * kerrDiskTemperature( rEm ) ) * ( traceParams.diskBrightness * flux * pow4( g ) );
				let opacity = 1.0 - exp( - dens * TAU0 );
				acc += T * opacity * emission;
				T *= 1.0 - opacity;
				if ( sDepth < 0.0 && opacity > 0.5 ) { sDepth = s + seg * td; }
				if ( T < 0.01 ) { stop = true; }
			}
		}

		// a planetary ring in front of the surface hit ( or alone ): a translucent layer
		if ( hit.ringId != NO_BODY && hit.ringT < hit.t ) {
			let rg = bodyRing( hit.ringId, mix( w0, w1, hit.ringT ), normalize( w0 - w1 ) );
			acc += T * rg.a * rg.rgb;
			T *= 1.0 - rg.a;
			if ( rg.a > 0.3 && pickId == NO_BODY ) { pickId = hit.ringId; }
			if ( rg.a > 0.5 && ( sDepth < 0.0 || ( s + seg * hit.ringT ) < sDepth ) ) { sDepth = s + seg * hit.ringT; velBody = hit.ringId; }
			if ( T < 0.01 ) { stop = true; }
		}

		// a surface or a portal ends the ray: it is shaded after the loop, so the march itself stays lean ( the kernel is register
		// bound, and the shading's registers would otherwise count inside the loop too )
		if ( hit.kind == HIT_SURFACE ) {
			endKind = HIT_SURFACE;
			endId = hit.id;
			endT = T;
			endP = mix( w0, w1, hit.t );
			endV = normalize( w0 - w1 );
			T = 0.0;
			if ( pickId == NO_BODY ) { pickId = hit.id; }
			if ( sDepth < 0.0 || ( s + seg * hit.t ) < sDepth ) { sDepth = s + seg * hit.t; velBody = hit.id; }
			break;
		} else if ( hit.kind == HIT_PORTAL ) {
			endKind = HIT_PORTAL;
			endId = hit.id;
			endT = T;
			endP = hit.toC;
			endV = normalize( w1 - w0 );
			endB = hit.b;
			T = 0.0;
			pickId = hit.id;
			break;
		} else if ( hit.bendAngle > 0.0 ) {
			nx.p = bodyRotate( nx.p, kerrToKS( hit.bendAxis ), hit.bendAngle );
			if ( hit.bendT >= 0.0 ) {
				// the ray turned at the closest approach, not at the step's end
				let Pc = mix( w0, w1, hit.bendT );
				nx.P = kerrToKS( Pc + bodyRotate( w1 - Pc, hit.bendAxis, hit.bendAngle ) );
				r1 = kerrR( nx.P );
				bin1 = trBin( r1 );
			}
			bent = hit.bendId;
		}

		let outward = r1 > rPrev;
		goingOut = outward;
		s += seg;
		rPrev = r1;
		binPrev = bin1;
		st = nx;
		if ( stop || r1 < rCapture ) { break; }
		if ( outward && r1 > traceParams.rEscape ) {
			escaped = true;
			break;
		}
	}

	if ( endKind == HIT_SURFACE ) {
		acc += endT * bodyShade( endId, endP, normalize( endP - bodies[ 2u * endId ].xyz ), endV );
	} else if ( endKind == HIT_PORTAL ) {
		let dxPix = pxAng * length( bodies[ 2u * endId ].xyz - C ) / bodyThroat( endId );
		acc += endT * trPortalSky( endId, endV, endB, endP, gCam, dxPix );
	}

	if ( escaped ) {
		var dir = kerrFromKS( normalize( kerrRHS( st.P, st.p, 1.0 ).dP ) );
		// the ray left the loop at rEscape, not at infinity: the rest of the weak-field bend, ( 2 M / b ) ( 1 - x / r ) toward
		// the hole, is added here ( b the impact parameter, x the distance along the ray past the closest approach )
		let Pw = kerrFromKS( st.P );
		let xAlong = dot( Pw, dir );
		let perp = Pw - dir * xAlong;
		let bImp = max( length( perp ), 1e-3 );
		dir = normalize( dir - ( perp / bImp ) * ( 2.0 / bImp ) * max( 1.0 - xAlong / length( Pw ), 0.0 ) );
		acc += T * trSky( dir, gCam, 0.0 );
	}

	// depth and velocity: the apparent position along the pixel ray, or the sky's rotation only
	var depth = 0.0;
	var vel = vec2f( 0.0 );
	if ( sDepth >= 0.0 ) {
		// relative to the render origin, as the frame matrices take it: exact however far the camera is from the hole
		let A = vec4f( frame.cameraPos + nView * sDepth, 1.0 );
		let clip = frame.viewProj * A;
		depth = select( 0.0, clamp( clip.z / clip.w, 0.0, 1.0 ), clip.w > 1e-4 );
		// a body carries its surface point along: the same apparent point one frame ago sat one body step back
		var Ap = A;
		if ( velBody != NO_BODY ) { Ap = vec4f( A.xyz - ( bodies[ 2u * velBody ].xyz - bodiesAux[ 4u * velBody ].xyz ), 1.0 ); }
		let cur = trProject( frame.viewProjNoJitter, A );
		let prev = trProject( frame.prevViewProjNoJitter, Ap );
		vel = cur.xy - prev.xy;
		if ( prev.z <= 1e-4 || cur.z <= 1e-4 ) { vel = vec2f( 8.0 ); }
	} else {
		let cur = trProject( frame.viewProjNoJitter, vec4f( nView, 0.0 ) );
		let prev = trProject( frame.prevViewProjNoJitter, vec4f( nView, 0.0 ) );
		// behind last frame's camera (a turn of more than 90 degrees in one frame): no history
		vel = cur.xy - prev.xy;
		if ( prev.z <= 1e-4 ) { vel = vec2f( 8.0 ); }
	}

	if ( all( px == traceParams.cursor ) ) { trPick[ 0 ] = pickId; }
	if ( ! covered ) {
		textureStore( trColor, px, vec4f( max( acc, vec3f( 0.0 ) ) * traceParams.fade, 1.0 ) );
	}
	textureStore( trDepth, px, vec4f( depth, 0.0, 0.0, 0.0 ) );
	if ( ! covered ) {
		textureStore( trVelocity, px, vec4f( vel, 0.0, 0.0 ) );
	}
	textureStore( trHit, px, vec4u( pickId, 0u, 0u, 0u ) );
}
`;

		const starMain = STAR_MAIN;

		const kernelOpts = ( label, main ) => ( {
			label,
			modules: [ commonModule, kerrModule, starfield.module, blackbody.module, diskModule, bodiesModule ],
			bindings: {
				trColor: { storageTexture: () => this.color },
				trDepth: { storageTexture: () => this.depthStore },
				trHit: { storageTexture: () => this.hitTexture },
				trVelocity: { storageTexture: () => this.velocity },
				trPick: { storage: this.pickBuffer, access: 'read_write' },
				trCover: { texture: () => this.depth },
			},
			workgroupSize: [ 8, 8, 1 ],
			code: shared + main,
		} );
		this._mains = { hole: holeMain, star: starMain };
		this._kernelOpts = kernelOpts;
		this._capture = null; // the environment probe's cube-face kernels, built on the first capture()
		this.kernel = new ComputeKernel( kernelOpts( 'trace', holeMain ) );
		// a star system: straight rays ( a star's lensing is far below a pixel ), no disk, the star as an emissive sphere
		this.starKernel = new ComputeKernel( kernelOpts( 'trace star', starMain ) );

		// ---- the screen trace in two parts ( the environment probe's capture keeps the single kernel above )
		// The march is register bound, and the shading of a surface or a wormhole's far sky after the loop counts toward the
		// whole kernel's registers. So the screen kernel ( 'lean' ) marches only: a pixel whose ray ends on a surface or a
		// portal leaves a record ( what it hit, the transmittance in front, the light gathered so far ) and the 'shade' kernel
		// finishes it with the same code, the same arithmetic in the same order: the picture is identical. The records hold a
		// quarter of the pixels; past that a pixel goes on a list that the single kernel ( 'retrace' ) traces again in full.
		const SHADE = `	if ( endKind == HIT_SURFACE ) {
		acc += endT * bodyShade( endId, endP, normalize( endP - bodies[ 2u * endId ].xyz ), endV );
	} else if ( endKind == HIT_PORTAL ) {
		let dxPix = pxAng * length( bodies[ 2u * endId ].xyz - C ) / bodyThroat( endId );
		acc += endT * trPortalSky( endId, endV, endB, endP, gCam, dxPix );
	}
`;
		const STORE = `	if ( ! covered ) {
		textureStore( trColor, px, vec4f( max( acc, vec3f( 0.0 ) ) * traceParams.fade, 1.0 ) );
	}`;
		const HEAD = `fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let size = textureDimensions( trColor );
	if ( gid.x >= size.x || gid.y >= size.y ) { return; }
	let px = vec2i( gid.xy );`;
		const DEFER_DECL = /* wgsl */`
struct TrRec { pk: u32, kind: u32, id: u32, endB: f32, endP: vec3f, endT: f32, endV: vec3f, pad: f32, acc: vec3f, pad2: f32 };
fn trDefer( px: vec2i, kind: u32, id: u32, endT: f32, endP: vec3f, endV: vec3f, endB: f32, acc: vec3f ) {
	let pk = u32( px.x ) | ( u32( px.y ) << 16u );
	let k = atomicAdd( &trCount[ 0 ], 1u );
	if ( k < arrayLength( &trRec ) ) {
		trRec[ k ] = TrRec( pk, kind, id, endB, endP, endT, endV, 0.0, acc, 0.0 );
	} else {
		trRetrace[ atomicAdd( &trCount[ 1 ], 1u ) ] = pk;
	}
}
`;
		const leanMain = DEFER_DECL + holeMain.replace( SHADE, '' ).replace( STORE, /* wgsl */`	if ( ! covered ) {
		if ( endKind == HIT_NONE ) {
			textureStore( trColor, px, vec4f( max( acc, vec3f( 0.0 ) ) * traceParams.fade, 1.0 ) );
		} else {
			trDefer( px, endKind, endId, endT, endP, endV, endB, acc );
		}
	}` );
		const retraceMain = holeMain.replace( /\t\/\/ COVER\{[\s\S]*?\/\/ \}COVER\n/, '\tlet covered = false;\n' ).replace( HEAD, /* wgsl */`fn main( @builtin( global_invocation_id ) gidL: vec3u ) {
	if ( gidL.x >= trArgs[ 7 ] ) { return; }
	let pk = trRetrace[ gidL.x ];
	let gid = vec3u( pk & 0xffffu, pk >> 16u, 0u );
	let size = textureDimensions( trColor );
	let px = vec2i( gid.xy );` );
		const SETUP = holeMain.slice( holeMain.indexOf( '\tlet uv = ( vec2f( gid.xy ) + 0.5 ) / vec2f( size );' ), holeMain.indexOf( '\tlet pxAng = length( viewRay( uv + vec2f( 1.0 / f32( size.x ), 0.0 ) ) - nView );\n' ) + 82 );
		const shadeMain = DEFER_DECL.slice( 0, DEFER_DECL.indexOf( 'fn trDefer' ) ) + /* wgsl */`
@compute @workgroup_size( WG_X, WG_Y, 1 )
fn main( @builtin( global_invocation_id ) gidL: vec3u ) {
	if ( gidL.x >= trArgs[ 3 ] ) { return; }
	let R = trRec[ gidL.x ];
	let gid = vec3u( R.pk & 0xffffu, R.pk >> 16u, 0u );
	let size = textureDimensions( trColor );
	let px = vec2i( gid.xy );
${ SETUP }
	let endKind = R.kind; let endId = R.id; let endT = R.endT; let endP = R.endP; let endV = R.endV; let endB = R.endB;
	var acc = R.acc;
${ SHADE }
	textureStore( trColor, px, vec4f( max( acc, vec3f( 0.0 ) ) * traceParams.fade, 1.0 ) );
}
`;
		const argsMain = DEFER_DECL.slice( 0, DEFER_DECL.indexOf( 'fn trDefer' ) ) + /* wgsl */`
@compute @workgroup_size( 1, 1, 1 )
fn main() {
	let n = min( atomicLoad( &trCount[ 0 ] ), arrayLength( &trRecN ) );
	let m = atomicLoad( &trCount[ 1 ] );
	trArgsW[ 0 ] = ( n + 63u ) / 64u; trArgsW[ 1 ] = 1u; trArgsW[ 2 ] = 1u; trArgsW[ 3 ] = n;
	trArgsW[ 4 ] = ( m + 63u ) / 64u; trArgsW[ 5 ] = 1u; trArgsW[ 6 ] = 1u; trArgsW[ 7 ] = m;
	atomicStore( &trCount[ 0 ], 0u );
	atomicStore( &trCount[ 1 ], 0u );
}
`;
		this.trCount = new StorageBuffer( { label: 'trace defer count', count: 2, type: 'atomic<u32>' } );
		this.trArgs = new StorageBuffer( { label: 'trace defer args', count: 8, type: 'u32', usage: [ 'indirect' ] } );
		this._deferSize = 0;
		this._deferCap = 0;
		this._deferWant = 0;
		this._ensureDefer( 1, 1 );
		this.deferReadback = new Readback( { byteLength: 32, label: 'trace defer counts' } );
		this.deferReadback.onData = ( data ) => {

			const a = new Uint32Array( data );
			if ( a[ 7 ] > 0 ) this._deferWant = Math.ceil( ( a[ 3 ] + a[ 7 ] ) * 1.25 ); // overflowed: room for that and more

		};
		const rec = { trRec: { storage: () => this.trRec, access: 'read' }, trArgs: { storage: this.trArgs, access: 'read' } };
		const lean = kernelOpts( 'trace', leanMain );
		Object.assign( lean.bindings, { trCount: { storage: this.trCount, access: 'read_write' }, trRec: { storage: () => this.trRec, access: 'read_write' }, trRetrace: { storage: () => this.trRetrace, access: 'read_write' } } );
		this.leanKernel = new ComputeKernel( lean );
		const shade = kernelOpts( 'trace shade', shadeMain );
		shade.workgroupSize = [ 64, 1, 1 ];
		Object.assign( shade.bindings, rec );
		this.shadeKernel = new ComputeKernel( shade );
		const retrace = kernelOpts( 'trace retrace', retraceMain );
		retrace.workgroupSize = [ 64, 1, 1 ];
		Object.assign( retrace.bindings, { trArgs: { storage: this.trArgs, access: 'read' }, trRetrace: { storage: () => this.trRetrace, access: 'read' } } );
		this.retraceKernel = new ComputeKernel( retrace );
		this.argsKernel = new ComputeKernel( {
			label: 'trace defer args', workgroupSize: [ 1, 1, 1 ], code: argsMain,
			bindings: { trCount: { storage: this.trCount, access: 'read_write' }, trArgsW: { storage: this.trArgs, access: 'read_write' }, trRecN: { storage: () => this.trRec, access: 'read' } },
		} );

		const depthCopy = ( label, depthCompare ) => new FullscreenPass( {
			label,
			colorFormats: [],
			depthFormat: 'depth32float',
			depthCompare,
			depthWrite: true,
			bindings: { trDepthSrc: { texture: () => this.depthStore } },
			code: /* wgsl */`
struct DepthOut { @builtin( frag_depth ) depth: f32 };
@fragment fn fs( in: FSIn ) -> DepthOut {
	var o: DepthOut;
	o.depth = textureLoad( trDepthSrc, vec2i( in.pos.xy ), 0 ).r;
	return o;
}
`,
		} );
		this.depthCopy = depthCopy( 'trace depth copy', 'always' );
		// the cabin drawn first ( render's covered ): its depth stays where it has any, the sky's depth ( 0 ) is under everything
		this.depthCopyUnder = depthCopy( 'trace depth copy under cabin', 'greater-equal' );

	}

	// the pixel (internal resolution) whose body id the next frames write to pickBuffer
	setCursor( x, y ) {

		this.params.set( 'cursor', [ Math.floor( x ), Math.floor( y ) ] );

	}

	// Id (index into the body buffer) under the cursor pixel, or null for none: resolves a few frames
	// after the call, from the buffer the next render() records.
	pick() {

		return new Promise( ( resolve ) => this._pickWaiting.push( resolve ) );

	}

	// the camera frame for ship mode ( buildTetrad / ShipFlight output ), or null for the explore camera
	setCameraTetrad( tetrad ) {

		this.cameraTetrad = tetrad;

	}

	// upload the camera tetrad: the ship's, or for exploring a static observer ( ZAMO inside the ergosurface )
	// at the camera, boosted by obsBeta. One photon path serves both modes.
	_uploadTetrad() {

		let t = this.cameraTetrad;
		if ( ! t ) {

			const c = FrameUniforms.fields.cameraPos.value, o = FrameUniforms.fields.origin.value;
			t = exploreTetrad( toKS( [ c.x + o.x, c.y + o.y, c.z + o.z ] ) );
			const b = this.params.fields.obsBeta.value;
			const beta = Array.isArray( b ) || ArrayBuffer.isView( b ) ? [ b[ 0 ], b[ 1 ], b[ 2 ] ] : [ b.x, b.y, b.z ];
			t = boostTetrad( t, beta );

		}

		const P = this.params;
		P.set( 'camE0', t.e0 );
		P.set( 'camE1', t.e1 );
		P.set( 'camE2', t.e2 );
		P.set( 'camE3', t.e3 );
		P.set( 'camRight', [ ...t.basis[ 0 ], 0 ] );
		P.set( 'camUp', [ ...t.basis[ 1 ], 0 ] );
		P.set( 'camBack', [ ...t.basis[ 2 ], 0 ] );

	}

	// the body buffer is about to be overwritten with this frame's bodies ( float32 x 8 each: centre, radius, kind, seed, hue, spare ):
	// keep the centres it holds as the previous ones, and list the wormholes for the sky rotation
	_onBodies( data ) {

		const aux = this._auxData, cen = this._centres;
		this._wormSeeds.length = 0;
		for ( let i = 0; i < MAX_BODIES; i ++ ) {

			const o = i * 8;
			const x = data[ o ] || 0, y = data[ o + 1 ] || 0, z = data[ o + 2 ] || 0;
			// the first write has no past: the previous centre is the current one ( no motion )
			aux[ i * 16 ] = this._hasCentres ? cen[ i * 4 ] : x;
			aux[ i * 16 + 1 ] = this._hasCentres ? cen[ i * 4 + 1 ] : y;
			aux[ i * 16 + 2 ] = this._hasCentres ? cen[ i * 4 + 2 ] : z;
			cen[ i * 4 ] = x; cen[ i * 4 + 1 ] = y; cen[ i * 4 + 2 ] = z;
			if ( Math.round( data[ o + 4 ] ) === BODY_KIND.WORMHOLE && data[ o + 3 ] > 0 ) this._wormSeeds.push( [ i, Math.round( data[ o + 5 ] ) ] );

		}

		this._hasCentres = true;
		this._rotKey = ''; // force the rotation rows below to be rewritten with the new body order
		this.bodyAux.write( aux );

	}

	// a wormhole's sky lookup: the destination's seed rotation applied to the pixel direction, then undone by the current sky's
	// own rotation ( starsSample applies it ): C = Rcur^T Rdest, rows C[ i ][ j ] = sum_k Rcur[ k ][ i ] Rdest[ k ][ j ]
	_uploadWormholeRotations() {

		const f = this.starfield.view && this.starfield.view.fields;
		const cur = f ? [ f.row0.value, f.row1.value, f.row2.value ].map( ( v ) => [ v.x ?? v[ 0 ], v.y ?? v[ 1 ], v.z ?? v[ 2 ] ] ) : [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ];
		const key = cur.flat().join( ',' ) + '|' + this._wormSeeds.join( ',' );
		if ( key === this._rotKey && this._rotWritten ) return;
		this._rotKey = key;
		this._rotWritten = true;
		const aux = this._auxData;
		for ( const [ i, seed ] of this._wormSeeds ) {

			const d = seedRotation( seed );
			for ( let r = 0; r < 3; r ++ ) for ( let c = 0; c < 3; c ++ ) {

				let v = 0;
				for ( let k = 0; k < 3; k ++ ) v += cur[ k ][ r ] * d[ k ][ c ];
				aux[ i * 16 + 4 * ( r + 1 ) + c ] = v;

			}

		}

		this.bodyAux.write( aux );

	}

	// The environment probe's capture: trace `count` faces of a cube, from `first` on, into level 0 of `target` ( an rgba16float
	// cube Texture with 'storage', `size` texels a face ), from the camera with this frame's tetrad, bodies and disk: the same
	// rays as the screen's, aimed along the cube's texel directions instead of the pixels'. Only colour is written ( no depth,
	// velocity, hit or pick ), with the step budget of a moving view ( maxStepsMoving: a blurred reflection needs no more ). The
	// sky is read at the mip of the face's texel, so the stars do not alias. Call after render(),
	// which uploads the tetrad and the step budget this reuses.
	// the radial bins of the bodies, in log2 r ( World._bins builds them the same way, in ln r )
	_uploadBins() {

		const P = this.params, F = P.fields;
		const l0 = Math.max( F.bodyRMin.value, 1 );
		P.set( 'binLog0', Math.log2( l0 ) );
		P.set( 'binScale', BODY_BINS / Math.max( Math.log( Math.max( F.bodyRMax.value, l0 * 1.001 ) / l0 ), 1e-3 ) * Math.LN2 );

	}

	capture( target, first, count, size ) {

		this._uploadBins();

		const c = this._ensureCapture( target );
		c.params.set( 'face', first );
		c.params.set( 'size', size );
		c.params.set( 'skyLod', Math.max( 0, Math.log2( this.starfield.size / size ) ) );
		c.params.set( 'maxSteps', this.maxStepsMoving );
		const kernel = this.params.fields.starMode.value ? c.star : c.hole;
		kernel.dispatch( [ Math.ceil( size / 8 ), Math.ceil( size / 8 ), count ] );

	}

	_ensureCapture( target ) {

		if ( this._capture && this._capture.target === target ) return this._capture;
		const params = new UniformBlock( 'EnvCapture', { face: [ 'u32', 0 ], size: [ 'u32', 64 ], skyLod: [ 'f32', 0 ], maxSteps: [ 'u32', this.maxStepsMoving ] } );
		const module = new ShaderModule( { name: 'env capture', uniforms: params, code: /* wgsl */`
// cube face texel ( uv 0..1, y down ) -> world direction, WebGPU cube conventions ( EnvProbe's envCubeDir )
fn envRay( face: u32, uv: vec2f ) -> vec3f {
	let u = uv.x * 2.0 - 1.0;
	let v = uv.y * 2.0 - 1.0;
	var d: vec3f;
	switch ( face ) {
		case 0u: { d = vec3f( 1.0, - v, - u ); }
		case 1u: { d = vec3f( - 1.0, - v, u ); }
		case 2u: { d = vec3f( u, 1.0, v ); }
		case 3u: { d = vec3f( u, - 1.0, - v ); }
		case 4u: { d = vec3f( u, - v, 1.0 ); }
		default: { d = vec3f( - u, - v, - 1.0 ); }
	}
	return normalize( d );
}
` } );
		// the screen kernel's main with the pixel ray swapped for the face texel's and the outputs cut down to the colour
		const make = ( label, main ) => {

			const cut = main.indexOf( '\tvar depth = 0.0;' );
			if ( cut < 0 ) throw new Error( 'Trace.capture: main changed shape' );
			const code = main.slice( 0, cut ).replace( /\t\/\/ COVER\{[\s\S]*?\/\/ \}COVER\n/, '' )
				.replace( 'let size = textureDimensions( trColor );', 'let size = vec2u( envCapture.size, envCapture.size );\n\tlet envFace = envCapture.face + gid.z;' )
				.replace( /viewRay\( /g, 'envRay( envFace, ' )
				.replace( /trSky\( dir, gCam, 0\.0 \)/g, 'trSky( dir, gCam, envCapture.skyLod )' )
				.replace( /traceParams\.maxSteps/g, 'min( traceParams.maxSteps, envCapture.maxSteps )' ) + /* wgsl */`
	let outC = max( acc, vec3f( 0.0 ) ) * traceParams.fade;
	textureStore( envOut, px, envFace, vec4f( select( vec3f( 0.0 ), min( outC, vec3f( 60000.0 ) ), outC == outC ), 1.0 ) );
}
`;
			const o = this._kernelOpts( label, code );
			o.modules = [ ...o.modules, module ];
			o.bindings = { envOut: { storageTexture: target, access: 'write', view: { dimension: '2d-array', baseMipLevel: 0, mipLevelCount: 1 } } };
			return new ComputeKernel( o );

		};

		this._capture = { target, params, hole: make( 'trace env face', this._mains.hole ), star: make( 'trace env face star', this._mains.star ) };
		return this._capture;

	}

	// record the trace for an internal resolution of width x height (the color / velocity / depth
	// textures already have that size: SpacePost.beginFrame sized them)
	// covered: the scene depth target already holds the cabin's opaque surfaces ( cleared to 0 elsewhere ): their pixels are not traced
	// The deferred-shading records start at a quarter of the pixels; a frame that overflows them ( a planet filling the view )
	// is still exact ( its overflow is traced again in full ) and the read-back count grows them for the next frames. The
	// retrace list holds every pixel, at worst.
	_ensureDefer( width, height ) {

		const n = width * height;
		if ( n > this._deferSize ) {

			this._deferSize = n;
			this.trRetrace = new StorageBuffer( { label: 'trace retrace list', count: n, type: 'u32' } );

		}

		const cap = Math.min( n, Math.max( Math.ceil( n / 4 ), this._deferWant ) );
		if ( cap > this._deferCap ) {

			this._deferCap = cap;
			this.trRec = new StorageBuffer( { label: 'trace defer records', count: cap, type: 'TrRec', stride: 64 } );

		}

	}

	render( width, height, { covered = false } = {} ) {

		this.depthStore.resize( width, height );
		this.hitTexture.resize( width, height );
		this._uploadTetrad();
		this._uploadWormholeRotations();
		// a ray counts as escaped once it is outbound beyond the outermost body shell and the disk: an outbound photon past
		// 6 M cannot turn round, and the rest of its bend is added analytically in the shader
		const P = this.params, F = P.fields;
		const rOut = Math.max( kerrParams.fields.rDiskOut.value + 4, F.bodyCount.value > 0 ? F.bodyRMax.value + 2 : 0, 30 );
		P.set( 'rEscape', rOut );
		this._uploadBins();
		// fewer steps while the view changes ( the temporal upscale converges the missing rays at rest )
		// ( absolute: the frame matrix is relative to the render origin, which follows the camera )
		const O = FrameUniforms.fields.origin.value;
		const vp = _vpAbs.copy( FrameUniforms.fields.viewProjNoJitter.value ).multiply( _shift.makeTranslation( - O.x, - O.y, - O.z ) ).elements;
		// a slow drift ( the ship always falls ) still counts as still: under about 1e-4 relative change a frame, the
		// temporal upscale keeps up, so the full step budget is affordable
		let moving = ! this._lastView;
		if ( ! this._lastView ) this._lastView = new Float32Array( 16 );
		else for ( let k = 0; k < 16; k ++ ) if ( Math.abs( vp[ k ] - this._lastView[ k ] ) > 1e-4 * ( 1 + Math.abs( vp[ k ] ) ) ) moving = true;
		this._lastView.set( vp );
		this._stillFrames = moving ? 0 : ( this._stillFrames || 0 ) + 1;
		// ( a maxSteps set from outside, as the tests do, is left alone )
		if ( F.maxSteps.value === this._stepsOwned ) {

			this._stepsOwned = this._stillFrames > 8 ? this.maxStepsRest : this.maxStepsMoving;
			P.set( 'maxSteps', this._stepsOwned );

		}
		P.set( 'covered', covered ? 1 : 0 );
		if ( F.starMode.value ) this.starKernel.dispatch( this.starKernel.groups( width, height ) );
		else {

			this._ensureDefer( width, height );
			this.leanKernel.dispatch( this.leanKernel.groups( width, height ) );
			this.argsKernel.dispatch( 1 );
			this.shadeKernel.dispatch( [ 1 ], { indirect: { buffer: this.trArgs, offset: 0 } } );
			this.retraceKernel.dispatch( [ 1 ], { indirect: { buffer: this.trArgs, offset: 16 } } );
			this.deferReadback.request( this.trArgs );

		}
		( covered ? this.depthCopyUnder : this.depthCopy ).render( { colorViews: [], depthView: this.depth.view( { dimension: '2d', mipLevelCount: 1 } ) } );
		if ( this._pickWaiting.length && ! this._pickInflight.length && this.pickReadback.request( this.pickBuffer ) ) {

			this._pickInflight = this._pickWaiting;
			this._pickWaiting = [];

		}

	}

}
