// app.xr: the VR mode ( WebXR with the WebXR/WebGPU binding ). See src/xr/README.md for the whole picture.
//
// It always exists, headset or not. It finds out whether a headset and the binding are there, starts and ends the immersive session,
// keeps the reference space ( recentred ) and the head pose, drives the app's frame from the headset's animation frames, and draws both
// eyes through the app's own pipeline ( XRRender.js ). It also answers the host page's ramnet:vr messages and shows the view's own
// Enter VR button ( XRButton.js ) when a click in the view is needed.
import { GPU } from '../engine/gpu/GPU.js';
import { Vector3, Quaternion } from '../engine/math/index.js';
import { SHIP_SCALE } from '../ship/Ship.js';
import { xrDetect, xrAdapterWasRefused } from './detect.js';
import { XRButton } from './XRButton.js';
import { renderStereo, applyQuality, restoreDesktop, PANEL_FREE } from './XRRender.js';

// per-eye cost: the projection layer's scale ( of the headset's recommended eye size ), the tracer's resolution ( of the eye's ),
// its step budget and the anti-aliasing. No temporal pass runs in VR ( see XRRender.js ), so the AA is spatial
export const VR_QUALITY = {
	low: { layerScale: 0.6, traceScale: 0.5, steps: 200, aa: 'fxaa', ao: false },
	medium: { layerScale: 0.75, traceScale: 0.6, steps: 300, aa: 'smaa', ao: false },
	high: { layerScale: 0.9, traceScale: 0.8, steps: 450, aa: 'smaa', ao: true },
};
const ANDROID = typeof navigator !== 'undefined' && /Android/i.test( navigator.userAgent || '' );
const EMBED = typeof location !== 'undefined' && new URLSearchParams( location.search ).get( 'embed' ) === '1' && window.parent !== window;
const _v = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion(), _pq = new Quaternion(), _f = new Vector3();
const _Y = new Vector3( 0, 1, 0 );
const refused = () => GPU.xrRefused || xrAdapterWasRefused(); // this device's GPU gave no XR compatible adapter ( main.js, GPU.init )

// a rotation's yaw alone ( about +Y ): the rig never tilts or rolls the world
export function levelYaw( q, out ) {

	_f.set( 0, 0, - 1 ).applyQuaternion( q );
	if ( Math.abs( _f.y ) < 0.99 ) return out.setFromAxisAngle( _Y, Math.atan2( - _f.x, - _f.z ) );
	// near straight up or down the forward axis has little horizontal part left: the right axis stays level there, and the heading
	// is a quarter turn from it ( for a yaw of a, right = ( cos a, 0, - sin a ) )
	_f.set( 1, 0, 0 ).applyQuaternion( q );
	return out.setFromAxisAngle( _Y, Math.atan2( - _f.z, _f.x ) );

}

export class XRManager {

	constructor( app ) {

		this.app = app;
		this.supported = { headset: false, binding: typeof window !== 'undefined' && typeof window.XRGPUBinding === 'function' };
		this.active = false;
		this.session = null;
		this.refSpace = null;
		this.frame = null;
		this.head = { position: new Vector3(), quaternion: new Quaternion() };
		this.views = []; // this frame's eyes: { eye, proj ( Float32Array ), position, quaternion ( rig frame, metres ) }
		this.metresToWorld = SHIP_SCALE; // world units per metre: the ship's scale, everywhere
		this.panelFree = PANEL_FREE; // the HUD panel's free gap ( App._chevron )
		this._quality = ANDROID ? 'low' : 'medium';
		this._qualityDirty = false;
		this._listeners = { start: new Set(), end: new Set() };
		this._entering = false;
		this.button = new XRButton( () => this._onButton() );
		this.submitT0 = 0; // when this frame's first eye was submitted, or 0 for a frame that drew no eye

	}

	// ---------------------------------------------------------------- setup

	// after the engine: fill `supported`, show the button where it belongs, listen for devicechange. A headset is asked about only
	// where VR could be wanted ( the binding is there, ?vr=1, or the host asks ): on a plain desktop nothing is asked of the browser.
	init() {

		const qs = new URLSearchParams( location.search );
		this._asked = qs.get( 'vr' ) === '1';
		const xr = navigator.xr;
		if ( xr && xr.addEventListener ) xr.addEventListener( 'devicechange', () => this.detect( true ) );
		if ( this.supported.binding || this._asked ) this.detect();
		else this._detected = Promise.resolve( this.supported );

	}

	detect( fresh = false ) {

		this._detected = xrDetect( fresh ).then( ( s ) => {

			this._note = '';
			this.supported = { headset: s.headset, binding: s.binding };
			this._showButton();
			return this.supported;

		} );
		return this._detected;

	}

	_showButton() {

		if ( this.active ) { this.button.set( 'active' ); return; }
		if ( this._clickWanted ) { this.button.set( 'enter' ); return; }
		const s = this.supported;
		if ( EMBED ) { this.button.set( 'hidden' ); return; }
		if ( this._asked || ( s.headset && s.binding ) ) {

			const why = this._unusable();
			if ( why ) this.button.set( 'hint', this._note || why );
			else this.button.set( 'enter' );

		} else this.button.set( 'hidden' );

	}

	// why VR cannot start on this page, or '' when it can
	_unusable() {

		const s = this.supported;
		if ( ! s.headset ) return 'no VR headset found';
		if ( ! s.binding ) return 'this browser has no WebGPU for VR';
		// the adapter was made before a headset was seen, or the GPU gave no XR compatible adapter: WebGPU cannot change it afterwards
		if ( ! GPU.xrCompatible ) return refused() ? 'this GPU cannot drive the headset' : 'reload the page to use the headset';
		return '';

	}

	addEventListener( type, fn ) {

		this._listeners[ type ]?.add( fn );

	}

	removeEventListener( type, fn ) {

		this._listeners[ type ]?.delete( fn );

	}

	_emit( type ) {

		for ( const fn of this._listeners[ type ] || [] ) { try { fn( { type, target: this } ); } catch ( e ) { console.error( e ); } }

	}

	// the host page's answer ( embedded only )
	_post( state, message ) {

		if ( ! EMBED ) {

			// standalone: the note goes by the button ( a click that cannot start VR says why )
			if ( state === 'unsupported' ) { this._note = message; this.button.set( 'hint', message ); }
			else if ( state === 'failed' ) this.button.set( 'enter', message ); // it may work on another try
			return;

		}

		const msg = { type: 'ramnet:vr', state };
		if ( message ) msg.message = message;
		window.parent.postMessage( msg, location.origin );

	}

	// ---------------------------------------------------------------- quality

	get quality() {

		return this._quality;

	}

	set quality( q ) {

		if ( ! VR_QUALITY[ q ] || q === this._quality ) return;
		this._quality = q;
		this._qualityDirty = true; // applied at the next frame

	}

	// Adaptive quality in VR ( App._onGpuTime hands over the median GPU time of a window of stereo frames ): only the tracer's step
	// budget moves, between half the quality's and all of it. Down after 2 s over 90 % of the frame budget, up after 6 s under 60 %,
	// 3 s at least between changes, so it settles rather than swings
	adapt( ms, now ) {

		const budget = this.frameMs() * 0.9;
		if ( ms > budget ) { this._overSince = this._overSince || now; this._underSince = 0; }
		else if ( ms < budget * 0.66 ) { this._underSince = this._underSince || now; this._overSince = 0; }
		else { this._overSince = this._underSince = 0; }
		if ( now - ( this._lastAdapt || 0 ) < 3000 ) return;
		const cap = this.stepsCap || 300, min = Math.round( cap * 0.5 );
		let next = this.steps || cap;
		if ( this._overSince && now - this._overSince > 2000 ) next = Math.max( min, Math.round( next * 0.8 ) );
		else if ( this._underSince && now - this._underSince > 6000 ) next = Math.min( cap, Math.round( next * 1.15 ) );
		if ( next === this.steps ) return;
		this.steps = next;
		this.app.trace.maxStepsRest = this.app.trace.maxStepsMoving = next;
		this._lastAdapt = now;
		this._overSince = this._underSince = 0;

	}

	// the per-eye texture size of this session's layer
	eyeSize() {

		const vp = this._eyeViewport; // the first eye's sub image ( a shared texture holds both eyes side by side )
		if ( vp ) return [ vp.width, vp.height ];
		const L = this._layer;
		return L ? [ L.textureWidth, L.textureHeight ] : [ 0, 0 ];

	}

	// the frame budget: the session's frame rate, else 72 Hz on Android ( Quest ) and 90 Hz elsewhere ( PC VR )
	frameMs() {

		const fr = this.session && this.session.frameRate;
		return 1000 / ( fr > 0 ? fr : ANDROID ? 72 : 90 );

	}

	// ---------------------------------------------------------------- entering

	_onButton() {

		if ( this.active ) this.exit();
		else this.enter();

	}

	// the host's Engage click with VR on ( ramnet:vr { enter: true } ): straight to the session while that click's activation lasts
	async hostEnter() {

		this._asked = true;
		if ( this.active ) { this._post( 'on' ); return; }
		if ( ! this._detected || ! this.supported.headset ) await this.detect();
		const s = this.supported;
		if ( ! s.headset || ! s.binding || refused() ) { this._post( 'unsupported', this._unusable() ); return; }
		this.enter(); // a headset seen only after the adapter was made: enter() answers 'failed', reload

	}

	// request the session ( needs user activation ); resolves true once VR runs
	async enter() {

		if ( this.active ) return true;
		if ( this._entering ) return false;
		const xr = navigator.xr;
		if ( ! xr ) { this._post( 'unsupported', 'no WebXR in this browser' ); return false; }
		if ( typeof window.XRGPUBinding !== 'function' ) { this._post( 'unsupported', 'this browser has no WebXR/WebGPU binding' ); return false; }
		if ( refused() ) { this._post( 'unsupported', 'this GPU cannot drive the headset' ); return false; }
		if ( ! GPU.xrCompatible ) {

			// the adapter was requested before a headset was seen: WebGPU cannot make it XR compatible afterwards
			this._post( 'failed', 'InvalidStateError: the headset appeared after the page started; reload the page' );
			return false;

		}

		this._entering = true;
		// a refusal with a click to start from is the user's or the browser's ( permission ), not a missing click
		const ua = navigator.userActivation, activated = ua ? ua.isActive : false;
		this.button.shown && this.button.set( 'busy' );
		let session;
		try {

			session = await xr.requestSession( 'immersive-vr', { requiredFeatures: [ 'webgpu' ], optionalFeatures: [ 'local-floor' ] } );

		} catch ( e ) {

			this._entering = false;
			if ( e && ( e.name === 'SecurityError' || e.name === 'NotAllowedError' ) && ! activated ) {

				// no click to start it from: the view shows its own button, one click enters
				this._clickWanted = true;
				this._showButton();
				this._post( 'click' );

			} else {

				this._showButton();
				this._post( e && e.name === 'NotSupportedError' ? 'unsupported' : 'failed', `${ e && e.name || 'Error' }: ${ e && e.message || e }` );

			}

			return false;

		}

		try {

			await this._begin( session );

		} catch ( e ) {

			console.error( e );
			this._entering = false;
			this._teardown();
			try { await session.end(); } catch { /* already over */ }
			this._showButton();
			this._post( 'failed', `${ e && e.name || 'Error' }: ${ e && e.message || e }` );
			return false;

		}

		this._entering = false;
		return true;

	}

	async _begin( session ) {

		this.session = session;
		const binding = this._binding = new XRGPUBinding( session, GPU.device );
		const pref = binding.getPreferredColorFormat();
		this.format = pref === 'rgba8unorm' || pref === 'bgra8unorm' ? pref : 'rgba8unorm';
		let space;
		try { space = await session.requestReferenceSpace( 'local-floor' ); } catch { space = await session.requestReferenceSpace( 'local' ); }
		this._baseSpace = space;
		this.refSpace = space;
		this._needRecenter = true;
		// the headset's own recentre ( Quest: hold the Oculus button ) moves the tracking origin: recentre on it at the next pose
		this._onReset = () => { this._needRecenter = true; };
		space.addEventListener( 'reset', this._onReset );
		this._makeLayer();
		this._onEnd = () => this._ended( session );
		this._onVis = () => this._visibility();
		session.addEventListener( 'end', this._onEnd );
		session.addEventListener( 'visibilitychange', this._onVis );
		// the eyes' format may differ from the canvas': its pipelines compile now, before the first frame
		this.app.post.prepareFormat( this.format );
		await GPU.pipelinesReady();
		if ( this._endedEarly ) throw new Error( 'the session ended while starting' );
		this.active = true;
		this._clickWanted = false;
		this.app._xrBegin?.();
		applyQuality( this.app, this, VR_QUALITY[ this._quality ] );
		this.app.engine.startXR( session, ( t, frame ) => this._onFrame( t, frame ) );
		this._showButton();
		this._emit( 'start' );
		this._post( 'on' );

	}

	_makeLayer() {

		const q = VR_QUALITY[ this._quality ];
		// COPY_DST: an eye whose viewport is a part of a shared texture is drawn apart and copied in ( XRRender.js ). The render state
		// changes at the next frame: until the new layer is in it, the eyes keep drawing into the one the compositor shows
		this._pendingLayer = this._binding.createProjectionLayer( { colorFormat: this.format, scaleFactor: q.layerScale, textureUsage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST } );
		this.session.updateRenderState( { layers: [ this._pendingLayer ] } );

	}

	exit() {

		if ( ! this.session ) return Promise.resolve();
		return this.session.end().catch( () => {} );

	}

	// the headset's own exit, the menu's Exit VR or a lost session: back to the desktop view as it was
	_ended( session ) {

		if ( session !== this.session ) return;
		if ( ! this.active ) { this._endedEarly = true; return; }
		this._teardown();
		this._showButton();
		this._emit( 'end' );
		this._post( 'off' );

	}

	_teardown() {

		const app = this.app, s = this.session;
		if ( s ) { s.removeEventListener( 'end', this._onEnd ); s.removeEventListener( 'visibilitychange', this._onVis ); }
		if ( this._baseSpace && this._onReset ) this._baseSpace.removeEventListener( 'reset', this._onReset );
		const was = this.active;
		this.active = false;
		this.session = null;
		this.refSpace = this._baseSpace = null;
		this._binding = this._layer = this._pendingLayer = this._eyeViewport = null;
		this.frame = null;
		this.views.length = 0;
		this.head.position.set( 0, 0, 0 );
		this.head.quaternion.identity();
		this._endedEarly = false;
		if ( ! was ) return;
		app.engine.stopXR();
		restoreDesktop( app, this );
		app._xrEnd?.();

	}

	// hidden ( the headset's system screen took over ) is treated as a hidden tab: no frames come, and the clock restarts on return
	_visibility() {

		const s = this.session;
		if ( s && s.visibilityState !== 'hidden' ) this.app.engine.clock.reset();

	}

	// ---------------------------------------------------------------- per frame

	inputSources() {

		return this.session ? Array.from( this.session.inputSources || [] ) : [];

	}

	recenter() {

		this._needRecenter = true;

	}

	// the headset's yaw and position now become the rest pose: refSpace's origin sits at the head, facing where it faces
	_recenterFrom( pose ) {

		const p = pose.transform.position, o = pose.transform.orientation;
		levelYaw( _q.set( o.x, o.y, o.z, o.w ), _q2 );
		this.refSpace = this._baseSpace.getOffsetReferenceSpace( new XRRigidTransform( { x: p.x, y: p.y, z: p.z }, { x: _q2.x, y: _q2.y, z: _q2.z, w: _q2.w } ) );
		this._needRecenter = false;

	}

	// first in each XR animation frame: the quality, the poses. App._frame runs next and reads them
	_onFrame( t, frame ) {

		this.frame = frame;
		const pl = this._pendingLayer, rs = this.session.renderState;
		if ( pl && rs && rs.layers && rs.layers.includes( pl ) ) { this._layer = pl; this._pendingLayer = null; }
		if ( this._qualityDirty ) {

			this._qualityDirty = false;
			this._makeLayer();
			applyQuality( this.app, this, VR_QUALITY[ this._quality ] );

		}

		if ( this._needRecenter ) {

			const base = frame.getViewerPose( this._baseSpace );
			if ( base ) this._recenterFrom( base );

		}

		const pose = frame.getViewerPose( this.refSpace );
		this.views.length = 0;
		if ( ! pose ) return true; // tracking lost: the frame runs, nothing new is drawn
		const hp = pose.transform.position, ho = pose.transform.orientation;
		this.head.position.set( hp.x, hp.y, hp.z );
		this.head.quaternion.set( ho.x, ho.y, ho.z, ho.w );
		for ( const view of pose.views ) {

			const p = view.transform.position, o = view.transform.orientation;
			this.views.push( { view, eye: view.eye, proj: view.projectionMatrix, position: new Vector3( p.x, p.y, p.z ), quaternion: new Quaternion( o.x, o.y, o.z, o.w ) } );

		}

		return true;

	}

	// the eye's sub image this frame: its texture view, size and viewport
	subImage( v ) {

		if ( ! this._layer ) return null;
		const s = this._binding.getViewSubImage( this._layer, v.view );
		const d = s.getViewDescriptor();
		const t = s.colorTexture, vp = s.viewport;
		if ( v === this.views[ 0 ] ) this._eyeViewport = vp;
		return { view: t.createView( d ), texture: t, layer: d.baseArrayLayer || 0, width: t.width, height: t.height, viewport: vp, full: vp.x === 0 && vp.y === 0 && vp.width === t.width && vp.height === t.height };

	}

	// App._frame, after the camera ( the rig ) is set: both eyes
	render( dt, shipMode, warpNow ) {

		renderStereo( this.app, this, dt, shipMode, warpNow );

	}

	// ---------------------------------------------------------------- the rig

	// the rig in the cockpit's own space ( ship metres, the space Cockpit._ray picks in ) while aboard in the cockpit view ( the map
	// closed ), else null
	rigShip( outPos, outQuat ) {

		const app = this.app, c = app.cockpit;
		// the orbital map opened from the cockpit draws the map's view ( rigWorld ): picking goes there too
		if ( app.mode !== 'cockpit' || ! c || ! c.active || ( app.nav && app.nav.map && app.nav.map.active ) ) return null;
		outPos.copy( c.eye );
		levelYaw( c.headQuat, outQuat );
		return true;

	}

	// the rig in the world: the camera the app computed this frame ( or the last ), levelled to its yaw in the craft's frame ( the
	// ship views ) or the world's ( the free view ); the orbital map's view is kept as it is
	rigWorld( outPos, outQuat ) {

		const app = this.app, cam = app.camera;
		outPos.copy( cam.position );
		if ( app.nav && app.nav.map && app.nav.map.active ) return outQuat.copy( cam.quaternion );
		if ( app.mode !== 'explore' && app.ship ) {

			const sq = app.ship.quaternion;
			levelYaw( _q.copy( sq ).invert().multiply( cam.quaternion ), outQuat );
			return outQuat.premultiply( sq );

		}

		return levelYaw( cam.quaternion, outQuat );

	}

	// an XRPose read in refSpace -> a point and a forward direction ( the pose's -Z ), in the cockpit's pick space while aboard in the
	// cockpit view ( what Cockpit._ray gives: ship metres ), in the world otherwise. outQuat, if given, gets the pose's orientation there
	poseToWorld( pose, outOrigin, outDir, outQuat ) {

		if ( ! pose ) return false;
		const t = pose.transform, p = t.position, o = t.orientation;
		const rp = this._rp || ( this._rp = new Vector3() ), rq = this._rq || ( this._rq = new Quaternion() );
		_v.set( p.x, p.y, p.z );
		_pq.set( o.x, o.y, o.z, o.w ); // its own scratch: rigWorld uses _q
		if ( this.rigShip( rp, rq ) ) outOrigin.copy( _v ).applyQuaternion( rq ).add( rp );
		else {

			this.rigWorld( rp, rq );
			outOrigin.copy( _v ).multiplyScalar( this.metresToWorld ).applyQuaternion( rq ).add( rp );

		}

		_pq.premultiply( rq );
		outDir.set( 0, 0, - 1 ).applyQuaternion( _pq );
		if ( outQuat ) outQuat.copy( _pq );
		return true;

	}

}
