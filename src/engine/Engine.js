import { GPU } from './gpu/GPU.js';
import { Profiler } from './gpu/Profiler.js';
import { PerspectiveCamera } from './scene/Camera.js';
import { Scene } from './scene/Scene.js';
import { Timer } from './math/Timer.js';
import { MeshRenderer } from './render/MeshRenderer.js';
import { FrameUniforms } from './render/Frame.js';

// Canvas, device, main camera / scene and the frame loop.
export class Engine {

	constructor( container ) {

		this.container = container;
		this.renderScale = 1;
		this.clock = new Timer();
		this.frame = 0;
		this.onResize = [];

	}

	// xrCompatible: request an XR compatible adapter ( src/xr/detect.js decides )
	async init( { xrCompatible = false } = {} ) {

		const canvas = document.createElement( 'canvas' );
		canvas.tabIndex = 0;
		this.container.appendChild( canvas );
		this.canvas = canvas;
		this.domElement = canvas;
		await GPU.init( { canvas, xrCompatible } );
		Profiler.init(); // ?perf=1 only: per-pass GPU timestamps
		this.meshRenderer = new MeshRenderer();
		this.meshRenderer.syncPipelines = false; // compile in the background (App.precompile waits for them)
		this.camera = new PerspectiveCamera( 62, window.innerWidth / window.innerHeight, 0.06, 60000 );
		this.scene = new Scene();
		window.addEventListener( 'resize', () => this.resize() );
		this.resize();

	}

	setRenderScale( s ) {

		this.renderScale = s;
		this.resize();

	}

	// output (canvas) size in pixels
	get width() {

		return this.canvas.width;

	}

	get height() {

		return this.canvas.height;

	}

	resize() {

		const w = window.innerWidth, h = window.innerHeight;
		const dpr = this.renderScale;
		this.canvas.width = Math.max( 1, Math.floor( w * dpr ) );
		this.canvas.height = Math.max( 1, Math.floor( h * dpr ) );
		this.canvas.style.width = w + 'px';
		this.canvas.style.height = h + 'px';
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		FrameUniforms.fields.outputResolution.value.set( this.canvas.width, this.canvas.height );
		for ( const f of this.onResize ) f( w, h );

	}

	// the canvas texture of this frame (render target of the final post pass)
	currentTexture() {

		return GPU.context.getCurrentTexture();

	}

	start( update ) {

		this._update = update;
		this.running = true;
		if ( this.xrSession ) return; // the headset's frames drive the update until its session ends ( stopXR starts this loop again )
		const loop = ( t ) => {

			this.clock.update( t );
			let dt = this.clock.getDelta();
			if ( dt > 0.1 ) dt = 0.1;
			this.frame ++;
			update( dt, this.clock.getElapsed() );
			this._raf = requestAnimationFrame( loop );

		};

		this._raf = requestAnimationFrame( loop );

	}

	stop() {

		this.running = false;
		cancelAnimationFrame( this._raf );

	}

	// While a WebXR session runs its animation frames drive the update, and the window loop does not draw. onFrame( t, xrFrame ) runs
	// first in each ( the poses ), then the update with the same smoothed dt as the window loop. The loop keeps its running state: a
	// stop() during the session ( the host's pause ) is applied when it ends.
	startXR( session, onFrame ) {

		const wasRunning = this.running;
		cancelAnimationFrame( this._raf );
		this.running = wasRunning;
		this.xrSession = session;
		this.clock.reset();
		const loop = ( t, xrFrame ) => {

			if ( this.xrSession !== session ) return;
			this._xrRaf = session.requestAnimationFrame( loop );
			this.clock.update( t );
			let dt = this.clock.getDelta();
			if ( dt > 0.1 ) dt = 0.1;
			this.frame ++;
			if ( onFrame( t, xrFrame ) === false ) return;
			if ( this._update ) this._update( dt, this.clock.getElapsed() );

		};

		this._xrRaf = session.requestAnimationFrame( loop );

	}

	stopXR() {

		const s = this.xrSession;
		if ( ! s ) return;
		this.xrSession = null;
		try { s.cancelAnimationFrame( this._xrRaf ); } catch { /* the session already ended */ }
		this.clock.reset();
		if ( this.running && this._update ) this.start( this._update );

	}

}
