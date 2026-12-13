// A fake VR headset for tests: WebXR ( immersive-vr ) with the WebXR/WebGPU binding, on the page's real WebGPU device. Inject it
// before the app loads ( puppeteer: page.evaluateOnNewDocument( source ) ). It never ships: nothing under src/ imports it.
//
// Faithful to the specs where the app can tell: navigator.xr ( isSessionSupported, requestSession with its feature checks and the
// user activation an immersive session needs, devicechange ), XRSession ( requestAnimationFrame, cancelAnimationFrame, end,
// updateRenderState, requestReferenceSpace, inputSources, inputsourceschange, visibilityState and visibilitychange, frameRate ),
// XRFrame ( valid only inside its callback ), XRViewerPose, XRView ( a Quest 3-like asymmetric field of view, 64 mm IPD ),
// XRRigidTransform, XRReferenceSpace ( local, local-floor, viewer; getOffsetReferenceSpace ), XRInputSource ( xr-standard gamepads
// with hapticActuators ), XRGPUBinding ( getPreferredColorFormat, createProjectionLayer: a texture array with a layer per eye,
// getViewSubImage ), on a device from an adapter requested with xrCompatible ( else XRGPUBinding throws ).
//
// Options, set before the app loads: window.__xrMockOptions = { headset: true, binding: true, requireActivation: true,
//   frameRate: 72, eye: [ 2064, 2208 ] ( the recommended eye size at scale 1 ), layout: 'array' | 'shared' ( one wide texture, the
//   eyes side by side in viewports ), format: 'rgba8unorm', xrAdapter: true ( false: requestAdapter( { xrCompatible } ) gives null ),
//   deny: false ( true: requestSession refuses with NotAllowedError even after a click ), unequal: false ( true: the right eye's viewport
//   is 90 % of the left's, as a runtime may give ) }
// The test hook, window.__xrMock:
//   setHead( [ x, y, z ], [ qx, qy, qz, qw ] )     the head in the world ( metres; local-floor's origin is the floor under the start )
//   setController( 'left' | 'right', { position, orientation, buttons: [ { pressed, touched, value } ], axes: [ x, y, x, y ] } )
//   setVisibility( 'visible' | 'visible-blurred' | 'hidden' ), setTracking( on ), resetSpace() ( the system's recentre ), endSession(),
//   deviceChange()
//   frames                 XR animation frames run;  draws: { frames, both, left, right } frames where each eye's layer was drawn
//   readEyes( maxWidth )   Promise of { width, height, left, right }: each eye's pixels as a PNG data URL ( scaled to maxWidth )
//   haptics                [ { hand, intensity, duration } ] every pulse
//   staleWrites            writes into a layer not in the session's render state ( shown by no compositor ); layer._writes per layer
//   session, layer, lastViews   the live objects, for checks
( () => {

	const O = Object.assign( { headset: true, binding: true, requireActivation: true, frameRate: 72, eye: [ 2064, 2208 ], layout: 'array', format: 'rgba8unorm' }, window.__xrMockOptions || {} );
	const DEG = Math.PI / 180;
	// Quest 3-like per-eye field of view ( degrees ): the outer side wider; the right eye mirrors the left
	const FOV = { left: { l: 52, r: 43, u: 47, d: 53 }, right: { l: 43, r: 52, u: 47, d: 53 } };
	const IPD = 0.064, NEAR = 0.1, FAR = 1000;

	// ---------------------------------------------------------------- math ( [ x, y, z ], [ x, y, z, w ] )
	const qmul = ( a, b ) => [ a[ 3 ] * b[ 0 ] + a[ 0 ] * b[ 3 ] + a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 3 ] * b[ 1 ] - a[ 0 ] * b[ 2 ] + a[ 1 ] * b[ 3 ] + a[ 2 ] * b[ 0 ],
		a[ 3 ] * b[ 2 ] + a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] + a[ 2 ] * b[ 3 ], a[ 3 ] * b[ 3 ] - a[ 0 ] * b[ 0 ] - a[ 1 ] * b[ 1 ] - a[ 2 ] * b[ 2 ] ];
	const qinv = ( q ) => [ - q[ 0 ], - q[ 1 ], - q[ 2 ], q[ 3 ] ];
	const qrot = ( q, v ) => { const p = qmul( qmul( q, [ v[ 0 ], v[ 1 ], v[ 2 ], 0 ] ), qinv( q ) ); return [ p[ 0 ], p[ 1 ], p[ 2 ] ]; };
	const qnorm = ( q ) => { const n = Math.hypot( ...q ) || 1; return q.map( ( x ) => x / n ); };
	const add = ( a, b ) => [ a[ 0 ] + b[ 0 ], a[ 1 ] + b[ 1 ], a[ 2 ] + b[ 2 ] ];
	// a pose { p, q }: compose ( a then b in a's frame ) and invert
	const compose = ( a, b ) => ( { p: add( a.p, qrot( a.q, b.p ) ), q: qnorm( qmul( a.q, b.q ) ) } );
	const invert = ( a ) => { const qi = qinv( a.q ); return { p: qrot( qi, a.p ).map( ( x ) => - x ), q: qi }; };
	const yawOf = ( q ) => { const f = qrot( q, [ 0, 0, - 1 ] ), a = Math.atan2( - f[ 0 ], - f[ 2 ] ); return [ 0, Math.sin( a / 2 ), 0, Math.cos( a / 2 ) ]; };
	const domErr = ( name, msg ) => new DOMException( msg, name );

	function matrixOf( p, q ) {

		const [ x, y, z, w ] = q;
		return new Float32Array( [ 1 - 2 * ( y * y + z * z ), 2 * ( x * y + z * w ), 2 * ( x * z - y * w ), 0, 2 * ( x * y - z * w ), 1 - 2 * ( x * x + z * z ), 2 * ( y * z + x * w ), 0,
			2 * ( x * z + y * w ), 2 * ( y * z - x * w ), 1 - 2 * ( x * x + y * y ), 0, p[ 0 ], p[ 1 ], p[ 2 ], 1 ] );

	}

	// the projection for a field of view ( tangents ), depth to [ 0, 1 ] as the binding asks for WebGPU sessions, column major
	function projection( f ) {

		const l = Math.tan( f.l * DEG ), r = Math.tan( f.r * DEG ), t = Math.tan( f.u * DEG ), b = Math.tan( f.d * DEG );
		const m = new Float32Array( 16 );
		m[ 0 ] = 2 / ( l + r ); m[ 5 ] = 2 / ( t + b ); m[ 8 ] = ( r - l ) / ( l + r ); m[ 9 ] = ( t - b ) / ( t + b );
		m[ 10 ] = - FAR / ( FAR - NEAR ); m[ 11 ] = - 1; m[ 14 ] = - FAR * NEAR / ( FAR - NEAR );
		return m;

	}

	// ---------------------------------------------------------------- the world state
	const S = {
		head: { p: [ 0, 1.6, 0 ], q: [ 0, 0, 0, 1 ] },
		native: { p: [ 0, 0, 0 ], q: [ 0, 0, 0, 1 ] }, // the tracking origin on the floor ( moved by a reset: the system's recentre )
		spaces: [], // the base reference spaces, for their reset events
		ctrl: { left: { p: [ - 0.2, 1.3, - 0.35 ], q: [ 0, 0, 0, 1 ], buttons: [], axes: [ 0, 0, 0, 0 ] }, right: { p: [ 0.2, 1.3, - 0.35 ], q: [ 0, 0, 0, 1 ], buttons: [], axes: [ 0, 0, 0, 0 ] } },
	};
	const hook = window.__xrMock = { frames: 0, draws: { frames: 0, both: 0, left: 0, right: 0 }, haptics: [], staleWrites: 0, session: null, layer: null, lastViews: null, options: O };

	// ---------------------------------------------------------------- transforms and spaces
	class XRRigidTransform {

		constructor( position = {}, orientation = {} ) {

			const p = [ position.x || 0, position.y || 0, position.z || 0 ];
			if ( position.w !== undefined && position.w !== 1 ) throw new TypeError( 'XRRigidTransform: position.w must be 1' );
			const q = qnorm( [ orientation.x || 0, orientation.y || 0, orientation.z || 0, orientation.w ?? 1 ] );
			this._p = p; this._q = q;
			this.position = new DOMPointReadOnly( p[ 0 ], p[ 1 ], p[ 2 ], 1 );
			this.orientation = new DOMPointReadOnly( q[ 0 ], q[ 1 ], q[ 2 ], q[ 3 ] );
			this.matrix = matrixOf( p, q );

		}

		get inverse() { const i = invert( { p: this._p, q: this._q } ); return rigid( i ); }

	}

	const rigid = ( a ) => new XRRigidTransform( { x: a.p[ 0 ], y: a.p[ 1 ], z: a.p[ 2 ] }, { x: a.q[ 0 ], y: a.q[ 1 ], z: a.q[ 2 ], w: a.q[ 3 ] } );

	class XRSpace extends EventTarget {

		constructor( session, origin ) { super(); this._session = session; this._originFn = origin; } // origin(): its pose in the world now

	}

	class XRReferenceSpace extends XRSpace {

		getOffsetReferenceSpace( t ) {

			if ( ! ( t instanceof XRRigidTransform ) ) throw new TypeError( 'getOffsetReferenceSpace needs an XRRigidTransform' );
			const base = this._originFn, off = { p: t._p, q: t._q };
			const s = new XRReferenceSpace( this._session, () => compose( base(), off ) );
			s._type = this._type;
			return s;

		}

		set onreset( f ) { this._onreset = f; }

	}

	class XRPose {

		constructor( a ) { this.transform = rigid( a ); this.emulatedPosition = false; }

	}

	class XRView {

		constructor( eye, pose, i ) {

			this.eye = eye;
			this.transform = rigid( pose );
			this.projectionMatrix = projection( FOV[ eye ] );
			this.recommendedViewportScale = 1;
			this._index = i;

		}

		requestViewportScale() {}

	}

	class XRViewerPose extends XRPose {

		constructor( a, views ) { super( a ); this.views = Object.freeze( views ); }

	}

	class XRFrame {

		constructor( session, t ) { this.session = session; this.predictedDisplayTime = t; this._active = true; }

		_check() { if ( ! this._active ) throw domErr( 'InvalidStateError', 'XRFrame: used outside its animation frame callback' ); }

		getViewerPose( space ) {

			this._check();
			if ( S.lost ) return null; // tracking lost
			const base = invert( space._originFn() );
			const head = compose( base, S.head );
			const views = [ [ 'left', - IPD / 2 ], [ 'right', IPD / 2 ] ].map( ( [ eye, x ], i ) => new XRView( eye, compose( head, { p: [ x, 0, 0 ], q: [ 0, 0, 0, 1 ] } ), i ) );
			hook.lastViews = views;
			return new XRViewerPose( head, views );

		}

		getPose( space, baseSpace ) {

			this._check();
			return new XRPose( compose( invert( baseSpace._originFn() ), space._originFn() ) );

		}

	}

	// ---------------------------------------------------------------- input
	const BUTTONS = 7; // xr-standard: trigger, squeeze, touchpad ( none ), thumbstick, A/X, B/Y, thumbrest
	class XRInputSource {

		constructor( session, hand ) {

			this.handedness = hand;
			this.targetRayMode = 'tracked-pointer';
			this.profiles = [ 'meta-quest-touch-plus', 'oculus-touch-v3', 'generic-trigger-squeeze-thumbstick' ];
			const c = () => S.ctrl[ hand ];
			this.targetRaySpace = new XRSpace( session, () => ( { p: c().p, q: c().q } ) );
			this.gripSpace = new XRSpace( session, () => compose( { p: c().p, q: c().q }, { p: [ 0, - 0.02, 0.05 ], q: [ 0.2588, 0, 0, 0.9659 ] } ) );
			const pads = this.gamepad = {
				id: '', index: - 1, connected: true, mapping: 'xr-standard', timestamp: performance.now(),
				get buttons() { const b = c().buttons; return Array.from( { length: BUTTONS }, ( _, i ) => ( { pressed: !! b[ i ]?.pressed, touched: !! ( b[ i ]?.touched || b[ i ]?.pressed ), value: b[ i ]?.value ?? ( b[ i ]?.pressed ? 1 : 0 ) } ) ); },
				get axes() { return c().axes.slice(); },
				hapticActuators: [ { type: 'vibration', pulse: ( intensity, duration ) => { hook.haptics.push( { hand, intensity, duration } ); return Promise.resolve( true ); } } ],
			};
			pads.vibrationActuator = pads.hapticActuators[ 0 ];

		}

	}

	// ---------------------------------------------------------------- the session
	class XRRenderState {

		constructor( o = {} ) { this.depthNear = o.depthNear ?? 0.1; this.depthFar = o.depthFar ?? 1000; this.inlineVerticalFieldOfView = null; this.baseLayer = null; this.layers = o.layers || []; }

	}

	class XRSession extends EventTarget {

		constructor( mode, features ) {

			super();
			this.mode = mode;
			this.enabledFeatures = Object.freeze( features );
			this.renderState = new XRRenderState();
			this.visibilityState = 'visible';
			this.frameRate = O.frameRate;
			this.supportedFrameRates = new Float32Array( [ 72, 90, 120 ] );
			this.environmentBlendMode = 'opaque';
			this.interactionMode = 'world-space';
			this.inputSources = [];
			this._ended = false;
			this._cbs = new Map();
			this._next = 1;
			this._raf = 0;

		}

		updateRenderState( state = {} ) {

			if ( this._ended ) throw domErr( 'InvalidStateError', 'updateRenderState: the session has ended' );
			if ( state.baseLayer ) throw domErr( 'NotSupportedError', 'this mock has no XRWebGLLayer' );
			if ( state.layers ) for ( const l of state.layers ) if ( l._session !== this ) throw new TypeError( 'updateRenderState: a layer of another session' );
			this._pending = new XRRenderState( { ...this.renderState, ...state } ); // applied at the next frame, as the spec says

		}

		async updateTargetFrameRate( r ) { this.frameRate = r; }

		async requestReferenceSpace( type ) {

			if ( this._ended ) throw domErr( 'InvalidStateError', 'requestReferenceSpace: the session has ended' );
			let origin;
			let local = null;
			if ( type === 'local-floor' ) origin = () => S.native;
			else if ( type === 'local' ) { local = { p: S.head.p.slice(), q: yawOf( S.head.q ) }; origin = () => local; }
			else if ( type === 'viewer' ) origin = () => S.head;
			else throw domErr( 'NotSupportedError', `reference space ${ type } is not supported` );
			if ( type === 'local-floor' && ! this.enabledFeatures.includes( 'local-floor' ) ) throw domErr( 'NotSupportedError', 'local-floor was not requested' );
			const s = new XRReferenceSpace( this, origin );
			s._type = type;
			s._local = local;
			if ( type !== 'viewer' ) S.spaces.push( s );
			return s;

		}

		requestAnimationFrame( cb ) {

			if ( this._ended ) return 0;
			const id = this._next ++;
			this._cbs.set( id, cb );
			if ( ! this._raf && this.visibilityState !== 'hidden' ) this._raf = requestAnimationFrame( ( t ) => this._tick( t ) );
			return id;

		}

		cancelAnimationFrame( id ) { this._cbs.delete( id ); }

		_tick( t ) {

			this._raf = 0;
			if ( this._ended || this.visibilityState === 'hidden' ) return;
			if ( this._pending ) { this.renderState = this._pending; this._pending = null; }
			const cbs = this._cbs;
			this._cbs = new Map();
			const frame = new XRFrame( this, t );
			hook.frames ++;
			drawn.left = drawn.right = false;
			for ( const cb of cbs.values() ) { try { cb( t, frame ); } catch ( e ) { console.error( e ); } }
			frame._active = false;
			const d = hook.draws;
			d.frames ++;
			if ( drawn.left ) d.left ++;
			if ( drawn.right ) d.right ++;
			if ( drawn.left && drawn.right ) d.both ++;

		}

		async end() {

			if ( this._ended ) throw domErr( 'InvalidStateError', 'end: the session has already ended' );
			this._shutdown();

		}

		_shutdown() {

			if ( this._ended ) return;
			this._ended = true;
			if ( this._raf ) cancelAnimationFrame( this._raf );
			this._raf = 0;
			this._cbs.clear();
			current = null;
			hook.session = null;
			for ( const l of this.renderState.layers ) l._destroy?.();
			this.dispatchEvent( Object.assign( new Event( 'end' ), { session: this } ) );

		}

		_connect() {

			const added = [ new XRInputSource( this, 'left' ), new XRInputSource( this, 'right' ) ];
			this.inputSources = added;
			this.dispatchEvent( Object.assign( new Event( 'inputsourceschange' ), { session: this, added, removed: [] } ) );

		}

	}

	let current = null;

	const xr = new ( class XRSystem extends EventTarget {

		async isSessionSupported( mode ) {

			if ( mode === 'inline' ) return true;
			return mode === 'immersive-vr' && !! O.headset;

		}

		async requestSession( mode, init = {} ) {

			const req = init.requiredFeatures || [], opt = init.optionalFeatures || [];
			if ( mode !== 'immersive-vr' && mode !== 'inline' ) throw domErr( 'NotSupportedError', `session mode ${ mode } is not supported` );
			if ( mode === 'immersive-vr' ) {

				if ( ! O.headset ) throw domErr( 'NotSupportedError', 'no XR device' );
				// an immersive session needs transient user activation ( a click in this document, or one in a same-origin ancestor )
				if ( O.requireActivation && ! ( navigator.userActivation && navigator.userActivation.isActive ) ) throw domErr( 'SecurityError', 'requestSession needs user activation' );
				if ( O.deny ) throw domErr( 'NotAllowedError', 'the user denied the VR permission' );
				if ( current ) throw domErr( 'InvalidStateError', 'an immersive session is already running' );

			}

			const known = [ 'viewer', 'local', 'local-floor', 'webgpu' ];
			for ( const f of req ) if ( ! known.includes( f ) || ( f === 'webgpu' && ! O.binding ) ) throw domErr( 'NotSupportedError', `required feature ${ f } is not supported` );
			const features = [ 'viewer', 'local', ...req.filter( ( f ) => f !== 'viewer' && f !== 'local' ), ...opt.filter( ( f ) => known.includes( f ) && ! req.includes( f ) && f !== 'viewer' && f !== 'local' && ( f !== 'webgpu' || O.binding ) ) ];
			const s = new XRSession( mode, features );
			if ( mode === 'immersive-vr' ) { current = s; hook.session = s; setTimeout( () => s._ended || s._connect(), 0 ); }
			return s;

		}

	} )();

	// ---------------------------------------------------------------- WebGPU: xrCompatible adapters and the binding
	const compat = new WeakSet();
	if ( navigator.gpu ) {

		const ra = GPU.prototype.requestAdapter;
		GPU.prototype.requestAdapter = async function ( o = {} ) {

			if ( o.xrCompatible && O.xrAdapter === false ) return null; // a GPU with no XR compatible adapter
			const a = await ra.call( this, o );
			if ( a && o.xrCompatible ) compat.add( a );
			return a;

		};
		const rd = GPUAdapter.prototype.requestDevice;
		GPUAdapter.prototype.requestDevice = async function ( d ) {

			const dev = await rd.call( this, d );
			if ( compat.has( this ) ) compat.add( dev );
			return dev;

		};

	}

	// which eye's layer each render pass and copy writes ( draws ), through views made from the layer's texture
	const drawn = { left: false, right: false };
	const tagged = new WeakMap(); // GPUTextureView -> { eye, layer }
	const texLayer = new WeakMap(); // a layer's GPUTexture -> the layer
	// a write into a layer: counted on the layer, and as stale when the layer is not ( yet ) in the session's render state: the
	// compositor would not show it ( updateRenderState applies at the next frame )
	const noteWrite = ( layer ) => {

		layer._writes ++;
		const s = hook.session;
		if ( s && ! s.renderState.layers.includes( layer ) ) hook.staleWrites ++;

	};
	if ( window.GPUCommandEncoder ) {

		const brp = GPUCommandEncoder.prototype.beginRenderPass;
		GPUCommandEncoder.prototype.beginRenderPass = function ( desc ) {

			for ( const a of desc?.colorAttachments || [] ) { const t = a && tagged.get( a.view ); if ( t ) { noteWrite( t.layer ); if ( t.eye !== 'shared' ) drawn[ t.eye ] = true; } }
			return brp.call( this, desc );

		};
		const ctt = GPUCommandEncoder.prototype.copyTextureToTexture;
		GPUCommandEncoder.prototype.copyTextureToTexture = function ( src, dst, size ) {

			const L = texLayer.get( dst.texture );
			if ( L ) noteWrite( L );
			if ( L ) for ( const v of L._views ) if ( ( dst.origin?.z || 0 ) === v.layer && ( dst.origin?.x || 0 ) === v.viewport.x ) drawn[ v.eye ] = true;
			return ctt.call( this, src, dst, size );

		};

	}

	class XRProjectionLayer {

		constructor( session, device, init ) {

			this._session = session;
			const scale = Math.min( Math.max( init.scaleFactor ?? 1, 0.2 ), 1 );
			const W = Math.round( O.eye[ 0 ] * scale ), H = Math.round( O.eye[ 1 ] * scale );
			this.textureWidth = O.layout === 'shared' ? W * 2 : W; // the backing texture's: both eyes side by side when shared
			this.textureHeight = H;
			this.textureArrayLength = O.layout === 'shared' ? 1 : 2;
			this.ignoreDepthValues = true;
			this.fixedFoveation = null;
			this.deltaPose = null;
			this.format = init.colorFormat;
			const w = this.textureWidth;
			// the compositor reads it: COPY_SRC is the mock's own, for readEyes
			this._tex = device.createTexture( { label: 'xr mock layer', size: [ w, this.textureHeight, this.textureArrayLength ], format: init.colorFormat,
				usage: ( init.textureUsage ?? GPUTextureUsage.RENDER_ATTACHMENT ) | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC, dimension: '2d' } );
			this._device = device;
			this._writes = 0;
			texLayer.set( this._tex, this );
			const k = ( i ) => i === 1 && O.unequal ? 0.9 : 1; // unequal: the right eye smaller
			this._views = [ 'left', 'right' ].map( ( eye, i ) => ( { eye, layer: O.layout === 'shared' ? 0 : i, viewport: { x: O.layout === 'shared' ? i * W : 0, y: 0, width: Math.round( W * k( i ) ), height: Math.round( H * k( i ) ) } } ) );
			// views of the texture made for an eye's layer count as that eye's draws
			const tex = this._tex, views = this._views, cv = tex.createView.bind( tex );
			tex.createView = ( d = {} ) => {

				const v = cv( d );
				const L = d.baseArrayLayer || 0;
				if ( O.layout === 'shared' ) tagged.set( v, { eye: 'shared', layer: this } ); else { const e = views.find( ( x ) => x.layer === L ); if ( e && ( d.arrayLayerCount ?? 1 ) === 1 ) tagged.set( v, { eye: e.eye, layer: this } ); }
				return v;

			};

		}

		_destroy() { this._tex.destroy(); }

	}

	class XRGPUBinding {

		constructor( session, device ) {

			if ( ! ( session instanceof XRSession ) || session._ended ) throw domErr( 'InvalidStateError', 'XRGPUBinding: the session has ended' );
			if ( ! session.enabledFeatures.includes( 'webgpu' ) ) throw domErr( 'InvalidStateError', 'XRGPUBinding: the session was not requested with the webgpu feature' );
			if ( ! compat.has( device ) ) throw domErr( 'InvalidStateError', 'XRGPUBinding: the device\'s adapter was not requested with xrCompatible' );
			this._session = session;
			this._device = device;
			this.nativeProjectionScaleFactor = 1;
			this.usesDepthValues = false;

		}

		getPreferredColorFormat() { return O.format; }

		createProjectionLayer( init = {} ) {

			if ( ! [ 'rgba8unorm', 'bgra8unorm', 'rgba16float' ].includes( init.colorFormat ) ) throw new TypeError( `createProjectionLayer: colour format ${ init.colorFormat } is not supported` );
			const l = new XRProjectionLayer( this._session, this._device, init );
			hook.layer = l;
			return l;

		}

		getViewSubImage( layer, view ) {

			if ( ! ( layer instanceof XRProjectionLayer ) || layer._session !== this._session ) throw new TypeError( 'getViewSubImage: a layer of another session' );
			if ( ! ( view instanceof XRView ) ) throw new TypeError( 'getViewSubImage: not an XRView' );
			const v = layer._views[ view._index ];
			if ( O.layout === 'shared' ) return { colorTexture: layer._tex, depthStencilTexture: null, motionVectorTexture: null, viewport: v.viewport, getViewDescriptor: () => ( { dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1 } ) };
			return { colorTexture: layer._tex, depthStencilTexture: null, motionVectorTexture: null, viewport: v.viewport, getViewDescriptor: () => ( { dimension: '2d', baseArrayLayer: v.layer, arrayLayerCount: 1 } ) };

		}

	}

	// the shared layout counts an eye as drawn when its viewport was written by a copy ( or by a pass with the whole texture )
	if ( O.layout === 'shared' ) {

		const brp = GPUCommandEncoder.prototype.beginRenderPass;
		GPUCommandEncoder.prototype.beginRenderPass = function ( desc ) {

			for ( const a of desc?.colorAttachments || [] ) if ( a && tagged.get( a.view )?.eye === 'shared' ) { drawn.left = drawn.right = true; }
			return brp.call( this, desc );

		};

	}

	Object.defineProperty( navigator, 'xr', { value: xr, configurable: true } );
	Object.assign( window, { XRRigidTransform, XRSpace, XRReferenceSpace, XRPose, XRView, XRViewerPose, XRFrame, XRInputSource, XRSession, XRRenderState, XRProjectionLayer } );
	if ( O.binding ) window.XRGPUBinding = XRGPUBinding;
	else if ( 'XRGPUBinding' in window ) {

		// a browser with a native binding: hidden too, so the unsupported path is what runs
		try { delete window.XRGPUBinding; } catch { /* not configurable */ }
		if ( 'XRGPUBinding' in window ) Object.defineProperty( window, 'XRGPUBinding', { value: undefined, configurable: true, writable: true } );

	}

	// ---------------------------------------------------------------- the test hook
	hook.setHead = ( p, q = [ 0, 0, 0, 1 ] ) => { S.head = { p: p.slice(), q: qnorm( q.slice() ) }; };
	hook.setTracking = ( on ) => { S.lost = ! on; }; // off: getViewerPose answers null, as when the headset loses tracking
	// the system's recentre ( Quest: hold the Oculus button ): the tracking origin moves under the head, facing its way, and each base
	// reference space fires 'reset' ( with the transform from the new origin to the old )
	hook.resetSpace = () => {

		const old = S.native, yaw = yawOf( S.head.q );
		S.native = { p: [ S.head.p[ 0 ], 0, S.head.p[ 2 ] ], q: yaw };
		const t = compose( invert( S.native ), old );
		for ( const sp of S.spaces ) {

			if ( sp._local ) { sp._local.p = S.head.p.slice(); sp._local.q = yaw; }
			sp.dispatchEvent( Object.assign( new Event( 'reset' ), { referenceSpace: sp, transform: new XRRigidTransform( { x: t.p[ 0 ], y: t.p[ 1 ], z: t.p[ 2 ] }, { x: t.q[ 0 ], y: t.q[ 1 ], z: t.q[ 2 ], w: t.q[ 3 ] } ) } ) );

		}

	};
	hook.setController = ( hand, o = {} ) => {

		const c = S.ctrl[ hand ];
		if ( o.position ) c.p = o.position.slice();
		if ( o.orientation ) c.q = qnorm( o.orientation.slice() );
		if ( o.buttons ) c.buttons = o.buttons;
		if ( o.axes ) c.axes = o.axes.slice();

	};
	hook.setVisibility = ( v ) => {

		const s = current;
		if ( ! s ) return;
		s.visibilityState = v;
		s.dispatchEvent( Object.assign( new Event( 'visibilitychange' ), { session: s } ) );
		if ( v !== 'hidden' && s._cbs.size && ! s._raf ) s._raf = requestAnimationFrame( ( t ) => s._tick( t ) );

	};
	hook.endSession = () => current && current._shutdown(); // the headset's own exit ( the system menu )
	hook.deviceChange = ( headset = O.headset ) => { O.headset = headset; xr.dispatchEvent( new Event( 'devicechange' ) ); };

	// each eye's pixels as a PNG data URL, scaled to maxWidth ( the layer's format: bgra is swapped back )
	hook.readEyes = async ( maxWidth = 512 ) => {

		const L = ( hook.session && hook.session.renderState.layers[ 0 ] ) || hook.layer; // what the compositor shows
		if ( ! L ) return null;
		// each eye's viewport ( the left eye's size is the answer's: a smaller right eye is scaled by the same factor )
		const dev = L._device, W = L._views[ 0 ].viewport.width, H = L._views[ 0 ].viewport.height;
		const out = { width: W, height: H, format: L.format };
		// both eyes copied in one submit: the same frame
		const enc = dev.createCommandEncoder(), bufs = L._views.map( ( v ) => {

			const w = v.viewport.width, h = v.viewport.height, bpr = Math.ceil( w * 4 / 256 ) * 256;
			const buf = dev.createBuffer( { size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ } );
			enc.copyTextureToBuffer( { texture: L._tex, origin: { x: v.viewport.x, y: v.viewport.y, z: v.layer } }, { buffer: buf, bytesPerRow: bpr }, [ w, h, 1 ] );
			return { buf, w, h, bpr };

		} );
		dev.queue.submit( [ enc.finish() ] );
		await Promise.all( bufs.map( ( b ) => b.buf.mapAsync( GPUMapMode.READ ) ) );
		const s = Math.min( 1, maxWidth / W );
		for ( const [ n, v ] of L._views.entries() ) {

			const { buf, w, h, bpr } = bufs[ n ];
			const src = new Uint8Array( buf.getMappedRange() ), px = new Uint8ClampedArray( w * h * 4 );
			const bgra = L.format === 'bgra8unorm';
			for ( let y = 0; y < h; y ++ ) for ( let x = 0; x < w; x ++ ) {

				const i = y * bpr + x * 4, o = ( y * w + x ) * 4;
				px[ o ] = src[ bgra ? i + 2 : i ]; px[ o + 1 ] = src[ i + 1 ]; px[ o + 2 ] = src[ bgra ? i : i + 2 ]; px[ o + 3 ] = 255;

			}

			buf.unmap(); buf.destroy();
			const full = new OffscreenCanvas( w, h );
			full.getContext( '2d' ).putImageData( new ImageData( px, w, h ), 0, 0 );
			const c = new OffscreenCanvas( Math.round( w * s ), Math.round( h * s ) );
			c.getContext( '2d' ).drawImage( full, 0, 0, c.width, c.height );
			const blob = await c.convertToBlob( { type: 'image/png' } );
			out[ v.eye ] = await new Promise( ( r ) => { const fr = new FileReader(); fr.onload = () => r( fr.result ); fr.readAsDataURL( blob ); } );

		}

		return out;

	};

} )();
