// Crisp cockpit screens: each screen quad is drawn a second time, after the temporal upscale, straight into the output at
// native resolution, with the same grade and tone map as the final pass.
//
// Why: the scene runs at an internal resolution ( 0.5 .. 1 of the output ) and the screens are flagged reactive to the
// temporal upscale ( their lettering changes in place ), so they keep almost no history: the lettering came out as a
// Lanczos upscale of a half resolution image, then motion blur smeared it whenever the head moved. Here the canvas is
// sampled per output pixel, with no jitter, no history and no motion blur, so a screen is as sharp as its canvas.
//
// The quad is resolved per pixel analytically: the clip position of a parallelogram is linear in its ( u, v ), so a 3x3
// projective map takes a pixel back to ( u, v ), and the clip depth follows the same way. Visibility: the depth of the scene
// ( which holds the screen itself ) is compared at the 2x2 nearest internal texels, so anything in front of the screen
// ( the helm, an arm of the chair, the chart table on foot ) keeps the scene's own pixels. Edges are anti-aliased from the
// ( u, v ) derivatives. Every matrix is composed on the CPU in f64 relative to the render origin ( the camera ).
import { UniformBlock } from '../engine/gpu/Shader.js';
import { GPU } from '../engine/gpu/GPU.js';
import { FullscreenPass } from '../engine/render/FullscreenPass.js';
import { FrameUniforms, getRenderOrigin } from '../engine/render/Frame.js';
import { Matrix3, Vector3, Vector4 } from '../engine/math/index.js';
import { commonModule } from '../engine/render/wgsl/common.js';

const _a = new Vector3(), _r = new Vector3(), _u = new Vector3(), _n = new Vector3();
const _c0 = new Vector4(), _cu = new Vector4(), _cv = new Vector4();
const _m = new Matrix3();

export class ScreenOverlay {

	// post: the SpacePost ( its uniforms, textures and shared WGSL ); sharedCode: POST_SHARED
	constructor( post, sharedCode ) {

		this.post = post;
		this.sharedCode = sharedCode;
		this.items = [];
		this.enabled = true;
		this.drawn = 0; // screens drawn in the last frame
		this.sharpen = 0.5; // unsharp amount on the canvas ( 0 = off )
		this.timestampWrites = null; // set by a profiler

	}

	// a screen: its mesh ( matrixWorld, visibility ), its quad in the mesh's space ( center, right, up, normal, w, h; uv 0,0 at
	// the top left ), its canvas texture, and the material's look ( gain, an optional seam across the middle, metres ). An item's
	// cut ( [ u0, v0, u1, v1 ] or null ) leaves that part of the screen to the scene, for what is drawn there over it
	add( { mesh, quad, texture, gain = 1.35, seam = 0 } ) {

		const uniforms = new UniformBlock( 'ScreenOverlayItem', {
			inv0: [ 'vec4f', new Vector4() ], inv1: [ 'vec4f', new Vector4() ], inv2: [ 'vec4f', new Vector4() ], // pixel ndc -> ( u, v, 1 )
			zRow: [ 'vec4f', new Vector4() ], wRow: [ 'vec4f', new Vector4() ], // ( u, v, 1 ) -> clip z, clip w
			p0: [ 'vec4f', new Vector4() ], pu: [ 'vec4f', new Vector4() ], pv: [ 'vec4f', new Vector4() ], // camera relative position at ( u, v )
			nrm: [ 'vec4f', new Vector4() ], // world normal, w: the material's gain
			look: [ 'vec4f', new Vector4() ], // x: seam half width ( m ), y: quad width ( m ), z: sharpen
			cut: [ 'vec4f', new Vector4( 2, 2, - 1, - 1 ) ], // a u, v rectangle ( u0, v0, u1, v1 ) left to the scene: none while empty
		}, { label: 'screen overlay' } );
		const pass = new FullscreenPass( {
			label: 'crisp screen',
			colorFormats: [ this.post.outputFormat ],
			blend: 'normal',
			modules: [ commonModule ],
			bindings: {
				...this.post._finishBindings(),
				ov: { uniform: uniforms },
				ovTex: { texture: texture },
				ovDepth: { texture: () => this.post.depth },
			},
			code: this.sharedCode + /* wgsl */`
fn fragment( in: FSIn ) -> vec4f {
	let outSize = frame.outputResolution;
	let uvFull = in.pos.xy / outSize;
	let ndc = vec3f( uvFull.x * 2.0 - 1.0, 1.0 - uvFull.y * 2.0, 1.0 );
	let h = vec3f( dot( ov.inv0.xyz, ndc ), dot( ov.inv1.xyz, ndc ), dot( ov.inv2.xyz, ndc ) );
	let uv = h.xy / h.z;
	let uvw = vec3f( uv, 1.0 );
	let cw = dot( ov.wRow.xyz, uvw );
	let depth = dot( ov.zRow.xyz, uvw ) / cw;
	// the canvas: four rotated-grid taps a quarter pixel apart, each at half the footprint ( a mip level finer ), which keeps
	// thin strokes that one trilinear tap blurs, plus a light unsharp step against the plain trilinear tap
	let gx = dpdx( uv ); let gy = dpdy( uv );
	let hx = gx * 0.5; let hy = gy * 0.5;
	let t1 = textureSampleGrad( ovTex, smpAnisoClamp, uv + gx * 0.125 + gy * 0.375, hx, hy );
	let t2 = textureSampleGrad( ovTex, smpAnisoClamp, uv - gx * 0.125 - gy * 0.375, hx, hy );
	let t3 = textureSampleGrad( ovTex, smpAnisoClamp, uv + gx * 0.375 - gy * 0.125, hx, hy );
	let t4 = textureSampleGrad( ovTex, smpAnisoClamp, uv - gx * 0.375 + gy * 0.125, hx, hy );
	let ts = ( t1 + t2 + t3 + t4 ) * 0.25;
	let tw = textureSampleGrad( ovTex, smpAnisoClamp, uv, gx, gy );
	let t = clamp( ts + ( ts - tw ) * ov.look.z, vec4f( 0.0 ), vec4f( 1.0 ) );
	// coverage of the quad's edges, in pixels
	let fw = max( abs( gx ) + abs( gy ), vec2f( 1e-6 ) );
	let edge = min( min( uv, 1.0 - uv ) / fw, vec2f( 1e9 ) );
	var cov = clamp( min( edge.x, edge.y ) + 0.5, 0.0, 1.0 );
	// the screen's own look ( CockpitMaterials.screenMaterial ): emissive canvas, a faint glass sheen and fresnel rim
	let P = ov.p0.xyz + ov.pu.xyz * uv.x + ov.pv.xyz * uv.y;
	let V = -normalize( P );
	let ndv = dot( ov.nrm.xyz, V );
	let fres = pow( 1.0 - clamp( ndv, 0.0, 1.0 ), 4.0 );
	var e = t.rgb * t.a * ov.nrm.w;
	let sw = uv.x * 0.8 - uv.y * 0.55 + 0.25;
	let sweep = smoothstep( 0.0, 0.35, sw ) * ( 1.0 - smoothstep( 0.35, 0.8, sw ) );
	e = e * ( 1.0 - 0.04 ) + vec3f( 0.55, 0.62, 0.75 ) * ( 0.006 + 0.012 * sweep + 0.12 * fres );
	if ( ov.look.x > 0.0 ) {
		let sd = abs( uv.x - 0.5 ) * ov.look.y;
		e = mix( e, vec3f( 0.0 ), 1.0 - smoothstep( ov.look.x, ov.look.x + 0.0008, sd ) );
	}
	e = e / max( 1.0, frame.exposure );
	// in front of the camera and facing it
	if ( h.z == 0.0 || cw <= 0.0 || ndv <= 0.0 ) { cov = 0.0; }
	// where something drawn in the scene over the screen hides it ( the music list's scrim ), the scene's own pixels stay
	if ( all( uv > ov.cut.xy ) && all( uv < ov.cut.zw ) ) { cov = 0.0; }
	// visibility against the scene's depth ( reversed Z: nearer is larger ), the 4 nearest internal texels: a texel more than
	// 1.5 % nearer than the screen is an occluder
	let g = textureGather( ovDepth, smpNearestClamp, uvFull );
	let occ = select( vec4f( 0.0 ), vec4f( 1.0 ), g > vec4f( depth * 1.015 + 1e-7 ) );
	let vis = 1.0 - dot( occ, vec4f( 0.25 ) );
	let a = cov * vis;
	if ( a <= 0.0 ) { discard; }
	let o = postFinish( e + postHudDelta( uvFull ) + bloomAt( uvFull ) + glareAt( uvFull ), uvFull, in.pos.xy );
	return vec4f( o.rgb, a );
}
`,
		} );
		const alt = {}; // the pass for each other output format ( the VR headset's: SpacePost.prepareFormat )
		for ( const f of this.post._formats.keys() ) alt[ f ] = pass.withFormats( [ f ] );
		this.items.push( { mesh, quad, texture, gain, seam, uniforms, pass, alt, rect: [ 0, 0, 0, 0 ], cut: null } );

	}

	// every screen's pass for another output format too
	addFormat( format ) {

		for ( const it of this.items ) if ( ! it.alt[ format ] ) it.alt[ format ] = it.pass.withFormats( [ format ] );

	}

	// set each visible screen's uniforms and pixel rectangle; false when none is in view
	_prepare( W, H ) {

		const VP = FrameUniforms.fields.viewProjNoJitter.value;
		const origin = getRenderOrigin();
		let any = false;
		for ( const it of this.items ) {

			it.on = false;
			if ( ! this.enabled || ! visible( it.mesh ) ) continue;
			const q = it.quad, M = it.mesh.matrixWorld;
			// the top left corner and the two edges in world space ( f64 ), relative to the render origin
			_a.copy( q.center ).addScaledVector( q.right, - q.w / 2 ).addScaledVector( q.up, q.h / 2 ).applyMatrix4( M ).sub( origin );
			_r.copy( q.right ).multiplyScalar( q.w ).transformDirection( M ).multiplyScalar( q.w * scaleOf( M, q.right ) );
			_u.copy( q.up ).multiplyScalar( - q.h ).transformDirection( M ).multiplyScalar( q.h * scaleOf( M, q.up ) );
			_n.copy( q.normal ).transformDirection( M );
			_c0.set( _a.x, _a.y, _a.z, 1 ).applyMatrix4( VP );
			_cu.set( _r.x, _r.y, _r.z, 0 ).applyMatrix4( VP );
			_cv.set( _u.x, _u.y, _u.z, 0 ).applyMatrix4( VP );
			// ( u, v, 1 ) -> ( clip x, clip y, clip w ), inverted
			_m.set( _cu.x, _cv.x, _c0.x, _cu.y, _cv.y, _c0.y, _cu.w, _cv.w, _c0.w );
			if ( Math.abs( _m.determinant() ) < 1e-30 ) continue;
			_m.invert();
			const e = _m.elements; // column major
			const U = it.uniforms.fields;
			U.inv0.value.set( e[ 0 ], e[ 3 ], e[ 6 ], 0 );
			U.inv1.value.set( e[ 1 ], e[ 4 ], e[ 7 ], 0 );
			U.inv2.value.set( e[ 2 ], e[ 5 ], e[ 8 ], 0 );
			U.zRow.value.set( _cu.z, _cv.z, _c0.z, 0 );
			U.wRow.value.set( _cu.w, _cv.w, _c0.w, 0 );
			U.p0.value.set( _a.x, _a.y, _a.z, 0 );
			U.pu.value.set( _r.x, _r.y, _r.z, 0 );
			U.pv.value.set( _u.x, _u.y, _u.z, 0 );
			const gain = it.mesh.material?.uniforms?.gain?.value ?? it.gain;
			U.nrm.value.set( _n.x, _n.y, _n.z, gain );
			U.look.value.set( it.seam / 2, q.w, this.sharpen, 0 );
			if ( it.cut ) U.cut.value.set( ...it.cut ); else U.cut.value.set( 2, 2, - 1, - 1 );
			// the pixel rectangle: the projected corners, or the whole view when a corner is behind the camera ( none in front: the
			// screen is wholly behind the eye and draws nothing )
			let x0 = Infinity, y0 = Infinity, x1 = - Infinity, y1 = - Infinity, behind = 0;
			for ( const [ su, sv ] of [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ] ) {

				const w = _c0.w + _cu.w * su + _cv.w * sv;
				if ( w <= 1e-9 ) { behind ++; continue; }
				const x = ( ( _c0.x + _cu.x * su + _cv.x * sv ) / w * 0.5 + 0.5 ) * W, y = ( 0.5 - ( _c0.y + _cu.y * su + _cv.y * sv ) / w * 0.5 ) * H;
				x0 = Math.min( x0, x ); x1 = Math.max( x1, x ); y0 = Math.min( y0, y ); y1 = Math.max( y1, y );

			}

			if ( behind === 4 ) continue;
			if ( behind ) { x0 = 0; y0 = 0; x1 = W; y1 = H; }
			x0 = Math.max( 0, Math.floor( x0 ) - 1 ); y0 = Math.max( 0, Math.floor( y0 ) - 1 );
			x1 = Math.min( W, Math.ceil( x1 ) + 1 ); y1 = Math.min( H, Math.ceil( y1 ) + 1 );
			if ( x1 - x0 < 1 || y1 - y0 < 1 ) continue;
			it.rect[ 0 ] = x0; it.rect[ 1 ] = y0; it.rect[ 2 ] = x1 - x0; it.rect[ 3 ] = y1 - y0;
			it.on = any = true;

		}

		return any;

	}

	// draw the visible screens over the finished output ( after the final pass ); format: the output's, when not the canvas'
	render( view, W, H, format = null ) {

		this.drawn = 0;
		if ( ! this.items.length || ! this._prepare( W, H ) ) return;
		const desc = { label: 'crisp screens', colorAttachments: [ { view, loadOp: 'load', storeOp: 'store' } ] };
		if ( this.timestampWrites ) desc.timestampWrites = this.timestampWrites;
		const rp = GPU.getEncoder().beginRenderPass( desc );
		for ( const it of this.items ) {

			if ( ! it.on ) continue;
			const [ x, y, w, h ] = it.rect;
			rp.setViewport( 0, 0, W, H, 0, 1 );
			rp.setScissorRect( x, y, w, h );
			( format ? it.alt[ format ] : it.pass ).draw( rp );
			this.drawn ++;

		}

		rp.end();

	}

}

// a mesh and all its parents visible
function visible( o ) {

	for ( ; o; o = o.parent ) if ( o.visible === false ) return false;
	return true;

}

// the length a matrix gives a unit vector along dir ( transformDirection normalises )
function scaleOf( M, dir ) {

	const e = M.elements;
	const x = dir.x, y = dir.y, z = dir.z;
	const tx = e[ 0 ] * x + e[ 4 ] * y + e[ 8 ] * z, ty = e[ 1 ] * x + e[ 5 ] * y + e[ 9 ] * z, tz = e[ 2 ] * x + e[ 6 ] * y + e[ 10 ] * z;
	return Math.hypot( tx, ty, tz ) / Math.max( Math.hypot( x, y, z ), 1e-30 );

}
