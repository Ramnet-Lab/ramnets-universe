// Both eyes, through the app's own pipeline ( the tracer, the star field, the craft, the post chain ), each in its own submit:
// the uniform buffers are written before a submit, so two eyes in one would both see the second's camera.
//
// Per frame ( after App._frame has run the simulation and set the camera, which is the rig ):
//   the HUD: the rig's pose with a fixed symmetric view stands in for the camera while the readouts, tags and nav lines are made,
//     at the panel's size; the panel is drawn once ( HudLayer.renderPanel ) and laid over each eye at PANEL.D in front of the rig
//   each eye: the camera = rig x eye ( XRView ), the projection from the view's matrix ( asymmetric ), the finished image copied into its viewport
// Nothing temporal crosses between the eyes: the upscale's history, GTAO's temporal filter and the motion blur are off in VR ( a
// spatial AA instead ), there is no jitter or lens shift, and the auto exposure meters once, after the last eye ( both use the
// exposure metered the frame before ).
import { GPU } from '../engine/gpu/GPU.js';
import { FrameUniforms } from '../engine/render/Frame.js';
import { Vector2, Vector3, Quaternion } from '../engine/math/index.js';

// the HUD panel: CSS px and their pixel ratio, its distance ( metres, in front of the rig ), its vertical field of view from the rig
// ( its centre is on the rig's axis: the HUD's view from the rig puts each tag on the line to its planet )
export const PANEL = { w: 1100, h: 688, dpr: 1.5, D: 2.5, vfov: 36 };
// the panel's free gap for the selected planet's edge chevron ( App._chevron ), CSS px
export const PANEL_FREE = { l: 24, t: 24, r: PANEL.w - 24, b: PANEL.h - 24 };
const DEG = Math.PI / 180;
const _rigP = new Vector3(), _rigQ = new Quaternion(), _v = new Vector3(), _q = new Quaternion(), _hudIn = new Vector2();
const _rows = new Float64Array( 9 );

// the view's tangents from its projection matrix ( column major ): ndc = tan * p0 - p8, so ndc -1 .. 1 spans these
function tangents( p, out ) {

	out.l = ( 1 - p[ 8 ] ) / p[ 0 ]; out.r = ( 1 + p[ 8 ] ) / p[ 0 ];
	out.t = ( 1 + p[ 9 ] ) / p[ 5 ]; out.b = ( 1 - p[ 9 ] ) / p[ 5 ];
	return out;

}

// the camera from the view's projection. fov and aspect cover the whole asymmetric view, for what reads them as a centred frustum
// ( the shadow fit, the cabin lights' culling ); the matrix takes the view's own terms, in the engine's reversed depth with the app's
// near and far ( the headset's depth range is not used )
const _t = {};
function setProjection( app, cam, p ) {

	tangents( p, _t );
	const ty = Math.max( _t.t, _t.b ), tx = Math.max( _t.l, _t.r );
	cam.fov = 2 * Math.atan( ty ) / DEG;
	cam.aspect = tx / ty;
	cam.updateProjectionMatrix();
	const e = cam.projectionMatrix.elements;
	e[ 0 ] = p[ 0 ]; e[ 5 ] = p[ 5 ]; e[ 8 ] = p[ 8 ]; e[ 9 ] = p[ 9 ];
	cam.projectionMatrixInverse.copy( cam.projectionMatrix ).invert();
	const L = app.lens || ( app.lens = [ 0, 0 ] );
	L[ 0 ] = - p[ 8 ]; L[ 1 ] = - p[ 9 ]; // where the axis lands, in the lens shift's terms ( App._lensShift )

}

// a VR quality: the layer's scale is set where the layer is made ( XR.js ); here the post chain and the tracer
export function applyQuality( app, xr, q ) {

	const post = app.post;
	if ( ! xr._desk ) {

		xr._desk = {
			aa: post.aaMode, ao: post.aoEnabled, scale: post.scale, traceScale: post.traceScale,
			gtaoTemporal: post.gtao ? post.gtao.useTemporalFiltering : undefined, rest: app.trace.maxStepsRest, moving: app.trace.maxStepsMoving,
			lens: app.lens ? app.lens.slice() : null, hud: [ app.hud.width, app.hud.height, app.hud.dpr ], cockpits: new Set(),
			texture: Object.getOwnPropertyDescriptor( post.taau, 'texture' ), output: Object.getOwnPropertyDescriptor( post.taau, 'output' ),
		};
		post.vr = true;
		app.hud.enterPanel( PANEL.w, PANEL.h, PANEL.dpr );
		installHudHook( app, xr );

	}

	post.aaMode = q.aa;
	post.aoEnabled = q.ao;
	if ( post.gtao ) post.gtao.useTemporalFiltering = false; // the rotation sequence would differ between the eyes
	post.setScale( 1 );
	post.setTraceScale( q.traceScale );
	xr.stepsCap = q.steps;
	xr.steps = q.steps;
	app.trace.maxStepsRest = app.trace.maxStepsMoving = q.steps; // no history to converge at rest: one budget

}

// the desktop as it was: the post chain, the tracer, the camera's shape, the HUD's size
export function restoreDesktop( app, xr ) {

	const d = xr._desk, post = app.post, cam = app.camera;
	if ( ! d ) return;
	xr._desk = null;
	post.vr = false;
	post.meter = true;
	post.outputView = null;
	xr._scratch?.destroy();
	xr._otherScratch?.destroy();
	xr._scratch = xr._otherScratch = null;
	post.outputViewFormat = null;
	post.outputViewSize = null;
	post.outputSize = null;
	post.afterSpatial = null;
	post._hasPrev = false; // the previous camera was an eye
	post.aaMode = d.aa;
	post.aoEnabled = d.ao;
	if ( post.gtao ) post.gtao.useTemporalFiltering = d.gtaoTemporal ?? true; // one built during VR: the desktop's, temporal
	post.setScale( d.scale );
	post.setTraceScale( d.traceScale );
	app.trace.maxStepsRest = d.rest;
	app.trace.maxStepsMoving = d.moving;
	for ( const [ k, desc ] of [ [ 'texture', d.texture ], [ 'output', d.output ] ] ) {

		if ( desc ) Object.defineProperty( post.taau, k, desc ); else delete post.taau[ k ];

	}

	// the camera's shape: each VR frame gave the camera back its own fov ( the view mode's, changed by a switch during VR ) and
	// aspect; the window may have changed since
	cam.aspect = window.innerWidth / window.innerHeight;
	cam.updateProjectionMatrix();
	if ( d.lens ) app.lens = d.lens;
	for ( const c of d.cockpits ) c.eyeView = null; // every cockpit drawn in VR ( a ship switch keeps the other's in its kit )
	if ( app.cockpit ) app.cockpit.eyeView = null;
	app.hud.exitPanel();

}

// In VR the AA is spatial, so the App's HUD hook on the temporal upscale does not run: the panel goes over the resolved image here,
// and what the post chain reads next ( taau.texture and .output ) is the composite
function installHudHook( app, xr ) {

	const post = app.post, taau = post.taau, proto = Object.getPrototypeOf( taau );
	const resolved = Object.getOwnPropertyDescriptor( proto, 'texture' ).get;
	let comp = null;
	post.afterSpatial = () => {

		comp = null;
		const e = xr._eye;
		if ( ! e ) return;
		const src = resolved.call( taau ), view = src.view();
		if ( app.hud.compositeVR( GPU.getEncoder(), view, src.width, src.height, e.rows, e.origin, PANEL.D, e.rect ) !== view ) comp = app.hud.vrTarget.texture;

	};

	Object.defineProperty( taau, 'texture', { get: () => comp || resolved.call( taau ), configurable: true } );
	Object.defineProperty( taau, 'output', { get: () => comp || resolved.call( taau ), configurable: true } );

}

// the eye's ndc -> ray direction in rig space: R ( the eye's orientation in the rig ) x the inverse projection's direction part
function eyeRows( p, q, out ) {

	// eye space: d = ( ( x + p8 ) / p0, ( y + p9 ) / p5, -1 ) for ndc ( x, y )
	const a = [ 1 / p[ 0 ], 0, p[ 8 ] / p[ 0 ], 0, 1 / p[ 5 ], p[ 9 ] / p[ 5 ], 0, 0, - 1 ]; // rows
	const x = q.x, y = q.y, z = q.z, w = q.w;
	const R = [ 1 - 2 * ( y * y + z * z ), 2 * ( x * y - z * w ), 2 * ( x * z + y * w ),
		2 * ( x * y + z * w ), 1 - 2 * ( x * x + z * z ), 2 * ( y * z - x * w ),
		2 * ( x * z - y * w ), 2 * ( y * z + x * w ), 1 - 2 * ( x * x + y * y ) ];
	for ( let r = 0; r < 3; r ++ ) for ( let c = 0; c < 3; c ++ ) out[ r * 3 + c ] = R[ r * 3 ] * a[ c ] + R[ r * 3 + 1 ] * a[ 3 + c ] + R[ r * 3 + 2 ] * a[ 6 + c ];
	return out;

}

export function renderStereo( app, xr, dt, shipMode, warpNow ) {

	const views = xr.views, cam = app.camera, post = app.post, S = xr.metresToWorld;
	xr.submitT0 = 0;
	// the bodies at this frame's time: the same for both eyes and for the HUD's tags, so once and first
	app.world.update( dt, app.timeM );
	if ( ! views.length || ! xr._layer ) { GPU.submit(); return; } // no pose this frame ( tracking lost ): the headset shows the last one
	xr.rigWorld( _rigP, _rigQ );
	const fov0 = cam.fov, aspect0 = cam.aspect; // the view mode's own, given back at the end
	const ck = xr.rigShip( _v, _q ) ? app.cockpit : null; // aboard in the cockpit view, the orbital map closed
	const rigShip = ck ? xr.rigShip( new Vector3(), xr._rigShipQ || ( xr._rigShipQ = new Quaternion() ) ) && xr._rigShipQ : null;

	// the HUD's view: from the rig, level, symmetric
	cam.position.copy( _rigP );
	cam.quaternion.copy( _rigQ );
	cam.fov = PANEL.vfov;
	cam.aspect = PANEL.w / PANEL.h;
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
	if ( cam.matrixWorldInverse ) cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
	const L = app.lens || ( app.lens = [ 0, 0 ] );
	L[ 0 ] = L[ 1 ] = 0;
	if ( ck ) ck.eyeView = null;
	app.tagPass.setSource( null ); // tags by projection: the hit statistics are in an eye's pixels, not the panel's
	app._hoverStep();
	app.nav.afterWorld( dt, shipMode );
	app._hudFrame( dt, shipMode, _hudIn.set( Math.round( PANEL.w * PANEL.dpr ), Math.round( PANEL.h * PANEL.dpr ) ) );
	app.hud.renderPanel( GPU.getEncoder() );
	const ph = PANEL.D * Math.tan( PANEL.vfov * DEG / 2 ), rect = [ 0, 0, ph * PANEL.w / PANEL.h, ph ];
	const subs = views.map( ( v ) => xr.subImage( v ) );
	let sw = 0, sh = 0;
	for ( const s of subs ) { sw = Math.max( sw, s.viewport.width ); sh = Math.max( sh, s.viewport.height ); }
	let size = xr._postSize;
	if ( ! size || size.width !== sw || size.height !== sh ) size = xr._postSize = { width: sw, height: sh };

	for ( let i = 0; i < views.length; i ++ ) {

		const v = views[ i ], p = v.proj;
		if ( i > 0 ) { GPU.beginFrame(); FrameUniforms.fields.frameIndex.value = GPU.frame; }
		// the eye: rig x eye, in world units ( ship metres )
		cam.position.copy( v.position ).multiplyScalar( S ).applyQuaternion( _rigQ ).add( _rigP );
		cam.quaternion.copy( _rigQ ).multiply( v.quaternion );
		setProjection( app, cam, p );
		cam.updateMatrixWorld();
		if ( ck ) {

			const ev = ck.eyeView || ( ck.eyeView = { eye: new Vector3(), quat: new Quaternion(), rig: new Quaternion(), l: 1, r: 1, t: 1, b: 1 } );
			xr._desk.cockpits.add( ck );
			ev.rig.copy( rigShip );
			ev.eye.copy( v.position ).applyQuaternion( rigShip ).add( ck.eye );
			ev.quat.copy( rigShip ).multiply( v.quaternion );
			tangents( p, ev );

		}

		const sub = subs[ i ];
		const vp = sub.viewport;
		// the post chain's targets keep one size, the largest eye's: eyes of different sizes would rebuild them every eye. The final
		// pass scales into the eye's own view
		post.outputSize = size;
		post.outputViewSize = vp;
		post.outputViewFormat = xr.format;
		const eye = scratch( xr, vp, subs[ 0 ].viewport );
		post.outputView = eye.createView();
		// the auto exposure meters the last eye, after both are drawn: both use the exposure metered last frame
		post.meter = i === views.length - 1;
		xr._eye = { rows: eyeRows( p, v.quaternion, _rows ), origin: v.position, rect };

		post.cabinView = shipMode && app.ship.view === 'cockpit';
		post.beginFrame();
		if ( app.cabinLights ) app.cabinLights.update( i ? 0 : dt, { ship: app.ship, camera: cam, on: app.ship.view === 'cockpit', doors: app.ship.doors, ledsOn: { ghz: app.cockpit.screens.ghz.near, ramnet: app.cockpit.screens.ramnet.near } } );
		const s = post.internalSize( app._v );
		const covered = post.cabinView && ! post.decoupled && ! ( app.envProbe && app.envProbe.swapsThisFrame( app._probeForce().force ) ) &&
			app.shipRenderer.renderOpaque( cam, s.x, s.y );
		post.renderTrace( app.trace, { covered } );
		if ( i === 0 ) app._envProbeFrame( dt, shipMode, warpNow );
		app.shipRenderer.render( cam, s.x, s.y );
		post.render();
		post.endFrame();
		// Quest Browser 157 repeats the eye vertically with blocky bands when drawn into the layer. Copying costs no measurable GPU time on low.
		GPU.getEncoder().copyTextureToTexture( { texture: eye }, { texture: sub.texture, origin: { x: vp.x, y: vp.y, z: sub.layer } }, [ vp.width, vp.height, 1 ] );

		if ( i === 0 ) xr.submitT0 = performance.now();
		GPU.submit();

	}

	xr._eye = null;
	// the rig again for whatever reads the camera between frames ( picking, the interface ), with the view mode's fov and aspect: a
	// mode switch or a resize during VR sets them, and the desktop gets them back on exit
	cam.position.copy( _rigP );
	cam.quaternion.copy( _rigQ );
	cam.fov = fov0;
	cam.aspect = aspect0;
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();

}

// Equal eyes reuse one texture. Unequal eyes keep one each to avoid reallocating every frame.
function scratch( xr, { width: w, height: h }, first ) {

	const key = w === first.width && h === first.height ? '_scratch' : '_otherScratch';
	const t = xr[ key ];
	if ( t && t.width === w && t.height === h && t.format === xr.format ) return t;
	if ( t ) t.destroy();
	return ( xr[ key ] = GPU.device.createTexture( { label: 'xr eye', size: [ w, h ], format: xr.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC } ) );

}
