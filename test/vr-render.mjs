// VR rendering on the fake headset ( test/xr/xr-mock.js ), headless Chrome: node test/vr-render.mjs [outDir]       ( TEST_PORT, 5234 )
//   Standalone ( ?vr=1 ): the Enter VR button, one click in; both eyes drawn every frame; each eye's projection is its XRView's; the
//   stereo disparity ( near things shift outward between the eyes, far ones only by the asymmetric frusta ); the HUD panel and the crisp
//   cockpit screens in both eyes; the quality change and the hidden headset; no WebGPU validation error; Exit VR puts the desktop back
//   exactly ( its state, and its pixels on a pinned frame ). Embedded ( ?embed=1 in a host page ): the host's Engage click with VR on
//   enters at once ( ramnet:vr on ); without a click the view answers 'click' and shows its button, which enters; the headset's exit
//   answers 'off'. Side-by-side eye images go to outDir. LAYOUT=shared runs it with both eyes in one texture.
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5234 );
const out = process.argv[ 2 ] || '/tmp/vr-render';
mkdirSync( out, { recursive: true } );
// LAYOUT=shared: the fake headset puts both eyes side by side in one texture ( viewports ), as some runtimes do
const mockSrc = readFileSync( resolve( root, 'test/xr/xr-mock.js' ), 'utf8' );
const withMock = ( options = {} ) => `window.__xrMockOptions = ${ JSON.stringify( { layout: process.env.LAYOUT || 'array', ...options } ) };` + mockSrc;
const mock = withMock();
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await puppeteer.launch( { executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
	args: [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ], defaultViewport: { width: 1280, height: 800 } } );
const settle = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
let failed = 0;
const pass = ( ok, what, detail = '' ) => { console.log( `${ ok ? 'PASS' : 'FAIL' } ${ what }${ detail ? ': ' + detail : '' }` ); if ( ! ok ) failed ++; };
const gpuErrors = [];
const watch = ( page ) => {

	page.on( 'pageerror', ( e ) => { console.log( `[exception] ${ e.message }` ); gpuErrors.push( 'exception: ' + e.message ); } );
	page.on( 'console', ( m ) => { const t = m.text(); if ( /WGSL error|pipeline.*failed|WebGPU:|device lost|validation|Invalid/i.test( t ) ) { console.log( `[gpu] ${ t }` ); gpuErrors.push( t ); } } );

};

// the scene pinned: the craft parked facing the hole, nothing moving
const PIN = () => { const a = __app; a.adaptive = false; a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } ); a.flight.update = () => {}; a.ship.position.set( 0, 4, 40 ); a.ship.lookAt( a.ship.position.clone().set( 0, 0, 0 ) ); a.setHolo?.( false ); };
// GPU validation errors, from the device itself
const TRAP = async () => { const { GPU } = await import( '/src/engine/gpu/GPU.js' ); window.__gpuErr = []; GPU.device.addEventListener( 'uncapturederror', ( e ) => window.__gpuErr.push( e.error.message ) ); };
// the desktop state Exit VR must restore
const SNAP = () => {

	const a = __app, p = a.post, c = a.camera, d = ( k ) => Object.getOwnPropertyDescriptor( p.taau, k );
	window.__taauGet = window.__taauGet || { texture: d( 'texture' )?.get, output: d( 'output' )?.get };
	return JSON.stringify( {
		canvas: [ a.engine.canvas.width, a.engine.canvas.height ], running: a.engine.running, xrLoop: !! a.engine.xrSession,
		aa: p.aaMode, ao: p.aoEnabled, scale: p.scale, traceScale: p.traceScale, outputView: !! p.outputView, outputSize: p.outputSize, vr: p.vr, meter: p.meter,
		fov: + c.fov.toFixed( 6 ), aspect: + c.aspect.toFixed( 6 ), near: c.near, proj8: + c.projectionMatrix.elements[ 8 ].toFixed( 6 ), hud: [ a.hud.width, a.hud.height, a.hud.dpr, a.hud.panel || false ],
		steps: [ a.trace.maxStepsRest, a.trace.maxStepsMoving ], taau: d( 'texture' )?.get === window.__taauGet.texture && d( 'output' )?.get === window.__taauGet.output,
		eyeView: a.cockpit ? a.cockpit.eyeView : null, button: document.querySelector( '#vr-enter' )?.dataset.show,
	} );

};

// a pinned desktop frame ( the loop stopped, the clocks held ), as PNG bytes; the loop runs again after
async function pinnedShot( page ) {

	const url = await page.evaluate( async () => {

		const a = __app, { GPU } = await import( '/src/engine/gpu/GPU.js' ), { G } = await import( '/src/engine/render/Frame.js' );
		a.engine.stop();
		const was = a.clockPaused;
		a.clockPaused = true; a._sdt = 1 / 60;
		for ( let i = 0; i < 40; i ++ ) { GPU.frame = 5000 + i; G.time.value = 10; a.timeM = 100; a._frame( 1 / 60 ); }
		await GPU.queue.onSubmittedWorkDone();
		const u = a.engine.canvas.toDataURL( 'image/png' );
		// the crisp screens' rects ( canvas pixels ): their clocks and the music timer run on between shots
		const rects = a.post.screens.items.filter( ( it ) => it.on ).map( ( it ) => it.rect.slice() );
		a.clockPaused = was;
		a.engine.clock.reset();
		a.engine.start( ( dt ) => a._frame( dt ) );
		return { u, rects };

	} );
	const png = Buffer.from( url.u.split( ',' )[ 1 ], 'base64' );
	png.rects = url.rects;
	return png;

}

// the share of pixels differing by more than 24 levels, outside the rects to skip ( [ x, y, w, h ] )
async function pixelDiff( a, b, skip = [] ) {

	const A = await sharp( a ).raw().toBuffer( { resolveWithObject: true } ), B = await sharp( b ).raw().toBuffer( { resolveWithObject: true } );
	if ( A.info.width !== B.info.width || A.info.height !== B.info.height ) return 1;
	let n = 0, m = 0;
	const c = A.info.channels, W = A.info.width;
	const out = ( x, y ) => skip.some( ( [ rx, ry, rw, rh ] ) => x >= rx && x < rx + rw && y >= ry && y < ry + rh );
	for ( let i = 0, p = 0; i < A.data.length; i += c, p ++ ) {

		if ( skip.length && out( p % W, Math.floor( p / W ) ) ) continue;
		m ++;
		if ( Math.max( Math.abs( A.data[ i ] - B.data[ i ] ), Math.abs( A.data[ i + 1 ] - B.data[ i + 1 ] ), Math.abs( A.data[ i + 2 ] - B.data[ i + 2 ] ) ) > 24 ) n ++;

	}

	return n / Math.max( 1, m );

}

const gray = async ( url ) => { const b = Buffer.from( url.split( ',' )[ 1 ], 'base64' ); const r = await sharp( b ).greyscale().raw().toBuffer( { resolveWithObject: true } ); return { d: r.data, w: r.info.width, h: r.info.height, png: b }; };

// the horizontal shift s ( px ) best matching L( x ) to R( x - s ) over rows y0 .. y1 ( normalised cross-correlation of gradients )
function bestShift( L, R, y0, y1, smin, smax, x0 = 1, x1 = L.w - 1 ) {

	const w = L.w;
	const gx = ( I, x, y ) => I.d[ y * w + Math.min( w - 1, x + 1 ) ] - I.d[ y * w + Math.max( 0, x - 1 ) ];
	let best = - Infinity, bs = 0;
	for ( let s = smin; s <= smax; s ++ ) {

		let ab = 0, aa = 0, bb = 0;
		for ( let y = y0; y < y1; y ++ ) for ( let x = Math.max( x0, s + 1 ); x < Math.min( x1, w - 1 + s ); x ++ ) {

			const a = gx( L, x, y ), b = gx( R, x - s, y );
			ab += a * b; aa += a * a; bb += b * b;

		}

		const ncc = ab / Math.sqrt( aa * bb + 1e-9 );
		if ( ncc > best ) { best = ncc; bs = s; }

	}

	return { s: bs, ncc: best };

}

async function sideBySide( eyes, path ) {

	const L = Buffer.from( eyes.left.split( ',' )[ 1 ], 'base64' ), R = Buffer.from( eyes.right.split( ',' )[ 1 ], 'base64' );
	const m = await sharp( L ).metadata();
	await sharp( { create: { width: m.width * 2 + 8, height: m.height, channels: 3, background: '#000' } } ).composite( [ { input: L, left: 0, top: 0 }, { input: R, left: m.width + 8, top: 0 } ] ).png().toFile( path );
	console.log( `  eyes: ${ path }` );

}

try {

	// ================================================================ standalone, ?vr=1
	{

		const page = await browser.newPage();
		watch( page );
		await page.setUserAgent( 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.8103.38 Safari/537.36' );
		await page.evaluateOnNewDocument( withMock( { frameRate: 80 } ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio&vr=1`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 40, { timeout: 180000, polling: 500 } );
		await page.evaluate( PIN );
		await page.evaluate( TRAP );
		await settle( 1500 );
		pass( await page.evaluate( () => __app.xr.supported.headset && __app.xr.supported.binding ), 'app.xr.supported: the headset and the binding' );
		pass( await page.evaluate( () => document.querySelector( '#vr-enter' )?.dataset.show === 'on' ), '?vr=1 shows the Enter VR button' );
		const before = await page.evaluate( SNAP );
		const shotBefore = await pinnedShot( page );
		await settle( 1500 );
		const base = await pixelDiff( shotBefore, await pinnedShot( page ), shotBefore.rects ); // two desktop frames apart, no VR: the clocks and the upscale's history

		// one click in
		const events = await page.evaluate( () => { window.__xrEv = []; __app.xr.addEventListener( 'start', () => __xrEv.push( 'start' ) ); __app.xr.addEventListener( 'end', () => __xrEv.push( 'end' ) ); return true; } );
		await page.click( '#vr-enter' );
		await page.waitForFunction( () => __app.xr.active && __xrMock.frames > 30, { timeout: 60000, polling: 200 } ).catch( () => {} );
		pass( events && await page.evaluate( () => __app.xr.active && __xrEv.includes( 'start' ) ), 'one click on Enter VR starts the session ( start event )' );
		pass( await page.evaluate( () => __app.xr.quality === 'medium' && __app.xr.frameMs() === 1000 / 80 &&
			__xrMock.session._rateRequests.length === 0 ), 'desktop Chrome starts on medium and keeps the headset’s 80 Hz rate' );
		pass( await page.evaluate( () => document.querySelector( '#vr-enter' ).textContent.includes( 'Exit VR' ) ), 'the button reads Exit VR while in VR' );

		// both eyes, every frame
		// over a fixed number of XR frames ( a slow machine takes longer, not fewer )
		const d0 = await page.evaluate( () => ( { ...__xrMock.draws, engine: __app.engine.frame } ) );
		await page.waitForFunction( ( f ) => __xrMock.draws.frames - f >= 60, { timeout: 120000, polling: 100 }, d0.frames ).catch( () => {} );
		const d1 = await page.evaluate( () => ( { ...__xrMock.draws, engine: __app.engine.frame } ) );
		const nf = d1.frames - d0.frames, nb = d1.both - d0.both;
		pass( nf >= 60 && nb === nf, 'both eye viewports receive a full copy every XR frame', `${ nb } of ${ nf } frames` );
		const es = await page.evaluate( () => ( { size: __app.xr.eyeSize(), vp: __xrMock.layer._views[ 0 ].viewport } ) );
		pass( es.size[ 0 ] === es.vp.width && es.size[ 1 ] === es.vp.height, 'eyeSize() is one eye\'s viewport', `${ es.size.join( 'x' ) }` );
		pass( Math.abs( ( d1.engine - d0.engine ) - nf ) <= 1, 'the headset drives the frames ( the window loop is off )', `${ d1.engine - d0.engine } app frames, ${ nf } XR frames` );

		// each eye's projection is its view's: the camera as the craft is drawn, for each eye of one frame
		const proj = await page.evaluate( async () => {

			const r = __app.shipRenderer, f = r.render, seen = [];
			r.render = function ( cam, ...x ) { seen.push( { e: Array.from( cam.projectionMatrix.elements ), fov: cam.fov, aspect: cam.aspect, views: __xrMock.lastViews } ); return f.call( this, cam, ...x ); };
			const f0 = __xrMock.frames;
			await new Promise( ( ok ) => { const t = () => __xrMock.frames - f0 >= 2 && seen.length >= 2 ? ok() : setTimeout( t, 5 ); t(); } );
			r.render = f;
			const a = seen[ seen.length - 2 ], b = seen[ seen.length - 1 ];
			let d = 0;
			for ( const [ k, s ] of [ [ 0, a ], [ 1, b ] ] ) for ( const i of [ 0, 5, 8, 9 ] ) d = Math.max( d, Math.abs( s.e[ i ] - s.views[ k ].projectionMatrix[ i ] ) );
			return { d, reversed: b.e[ 10 ] >= 0 && b.e[ 11 ] === - 1, fov: b.fov, aspect: b.aspect, same: a.views === b.views };

		} );
		pass( proj.d < 1e-5 && proj.reversed && proj.same, 'the eye camera takes the view\'s asymmetric projection, in the engine\'s reversed depth', `max diff ${ proj.d.toExponential( 1 ) }, fov ${ proj.fov.toFixed( 1 ) }, aspect ${ proj.aspect.toFixed( 3 ) }` );
		const eyePos = await page.evaluate( () => {

			const a = __app, ev = a.cockpit.eyeView, c = a.cockpit;
			return { ipdShip: ev ? ev.eye.distanceTo( c.eye ) * 2 : 0, fov: c.fov(), win: c.windowPolygon( 1000, 1000, c.fov() ).length };

		} );
		pass( Math.abs( eyePos.ipdShip - 0.064 ) < 1e-3, 'the IPD is 64 mm in ship metres ( cockpit eye view )', `${ ( eyePos.ipdShip * 1000 ).toFixed( 1 ) } mm` );
		pass( eyePos.win > 0, 'the cockpit\'s window polygon follows the eye', `${ eyePos.win } loops` );

		// the stereo: undo the frusta's own offset ( far things ), and what is left is the parallax of near things
		const eyes = await page.evaluate( () => __xrMock.readEyes( 512 ) );
		await sideBySide( eyes, `${ out }/vr_cockpit_eyes.png` );
		const L = await gray( eyes.left ), R = await gray( eyes.right );
		const inf = await page.evaluate( () => { const p = __xrMock.lastViews[ 1 ].projectionMatrix; return p[ 8 ]; } ); // right eye e8: far things shift by e8 * width
		const sInf = inf * L.w;
		// the centre console in the left eye ( one depth, about 0.8 m away )
		const low = bestShift( L, R, Math.round( L.h * 0.55 ), Math.round( L.h * 0.95 ), Math.round( sInf ) - 10, Math.round( sInf ) + 60, Math.round( L.w * 0.45 ), Math.round( L.w * 0.75 ) );
		pass( low.s - sInf > 3 && low.ncc > 0.12, 'disparity: the dashboard ( near ) shifts outward beyond the far shift, left eye to the right', `shift ${ low.s } px vs far ${ sInf.toFixed( 1 ) } px at ${ L.w } wide ( ncc ${ low.ncc.toFixed( 2 ) } )` );

		// the crisp screens and the HUD panel, in both eyes
		const crisp = await page.evaluate( async () => {

			const s = __app.post.screens, r = s.render.bind( s ), per = [];
			s.render = ( ...a ) => { r( ...a ); per.push( s.drawn ); };
			await new Promise( ( ok ) => setTimeout( ok, 600 ) );
			s.render = r;
			let both = 0;
			for ( let i = 0; i + 1 < per.length; i += 2 ) if ( per[ i ] > 0 && per[ i + 1 ] > 0 ) both ++;
			return { pairs: Math.floor( per.length / 2 ), both };

		} );
		pass( crisp.pairs > 5 && crisp.both === crisp.pairs, 'the crisp cockpit screens draw in both eyes', `${ crisp.both } of ${ crisp.pairs } frames` );
		const hudDiff = await page.evaluate( async () => {

			const h = __app.hud;
			h._labelsWas = __app.labels;
			__app.setLabels?.( true );
			await new Promise( ( ok ) => setTimeout( ok, 400 ) );
			const on = await __xrMock.readEyes( 256 );
			const c = h.compositeVR;
			h.compositeVR = ( enc, view ) => view;
			await new Promise( ( ok ) => setTimeout( ok, 400 ) );
			const off = await __xrMock.readEyes( 256 );
			h.compositeVR = c;
			__app.setLabels?.( h._labelsWas );
			return { on, off, panel: h._panelOn, size: [ h.width, h.height ] };

		} );
		const hd = [ await pixelDiff( Buffer.from( hudDiff.on.left.split( ',' )[ 1 ], 'base64' ), Buffer.from( hudDiff.off.left.split( ',' )[ 1 ], 'base64' ) ), await pixelDiff( Buffer.from( hudDiff.on.right.split( ',' )[ 1 ], 'base64' ), Buffer.from( hudDiff.off.right.split( ',' )[ 1 ], 'base64' ) ) ];
		pass( hudDiff.panel && hd[ 0 ] > 0.0005 && hd[ 1 ] > 0.0005, 'the HUD panel shows in both eyes', `${ ( hd[ 0 ] * 100 ).toFixed( 2 ) } % / ${ ( hd[ 1 ] * 100 ).toFixed( 2 ) } % of pixels, panel ${ hudDiff.size.join( 'x' ) } CSS px` );

		// quality: the layer is made again at the next frame, the frames go on, and no eye is drawn into a layer the compositor does not
		// show yet ( updateRenderState applies at the next frame )
		await page.evaluate( () => { __xrMock.staleWrites = 0; } );
		for ( const q of [ 'low', 'high', 'medium' ] ) {

			const r = await page.evaluate( async ( q ) => { __app.xr.quality = q; const f = __xrMock.frames, t0 = performance.now(); while ( __xrMock.frames - f < 12 && performance.now() - t0 < 60000 ) await new Promise( ( ok ) => setTimeout( ok, 50 ) ); return { frames: __xrMock.frames - f, eye: __app.xr.eyeSize(), aa: __app.post.aaMode, steps: __app.trace.maxStepsRest }; }, q );
			pass( r.frames >= 12, `quality ${ q }`, `eye ${ r.eye.join( 'x' ) }, ${ r.aa }, ${ r.steps } steps, ${ r.frames } frames` );

		}

		const stale = await page.evaluate( () => ( { stale: __xrMock.staleWrites, live: __xrMock.session.renderState.layers[ 0 ]._writes } ) );
		pass( stale.stale === 0 && stale.live > 0, 'a quality change draws only into the layer the compositor shows', `${ stale.stale } writes into a layer not yet shown, ${ stale.live } into the live one` );

		// one frame's order: the bodies placed ( once ), then the HUD's nav lines and readouts, then the eyes; the exposure metered once,
		// after the last eye
		const order = await page.evaluate( async () => {

			const a = __app, log = [], wrap = ( o, k, tag ) => { const f = o[ k ]; o[ k ] = function ( ...x ) { log.push( tag ); return f.apply( this, x ); }; return () => { o[ k ] = f; }; };
			const un = [ wrap( a.world, 'update', 'world' ), wrap( a.nav, 'afterWorld', 'nav' ), wrap( a.hud, 'renderPanel', 'panel' ), wrap( a.post, 'render', 'eye' ), wrap( a.post.meterKernel, 'dispatch', 'meter' ) ];
			const f0 = __xrMock.frames;
			await new Promise( ( ok ) => { const t = () => __xrMock.frames - f0 >= 3 ? ok() : setTimeout( t, 5 ); t(); } );
			un.forEach( ( u ) => u() );
			const s = log.join( ' ' ), one = s.split( 'world' ).filter( Boolean )[ 1 ];
			return { one: one ? 'world' + one.trimEnd() : s };

		} );
		pass( order.one === 'world nav panel eye eye meter', 'per frame: the bodies once, then the HUD, then both eyes, then one exposure meter', order.one );

		// the flight path marker and the edge chevron on the panel, not the window ( 1280 x 800 here )
		const cues = await page.evaluate( () => {

			const a = __app, cam = a.camera, fwd = cam.position.clone().set( 0, 0, - 1 ).applyQuaternion( cam.quaternion );
			a._hasPrevShip = true; a._prevShipPos.copy( a.ship.position ).addScaledVector( fwd, - 1e-3 );
			cam.updateMatrixWorld(); cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
			const st = a._shipState( 1 );
			const fpm = st.fpm || st.flightPath || a._fpm;
			const sel = a.selected, tags = a.tags;
			a.selected = a.world.bodies.length - 1; // untagged: its chevron goes to the free gap's edge
			a.tags = [];
			const hid = a.ui._hidden; a.ui._hidden = false; // the interface hidden in the cockpit: shown for the call
			const ch = a._chevron();
			a.selected = sel; a.tags = tags; a.ui._hidden = hid;
			return { fpm: [ fpm.x, fpm.y ], hud: [ a.hud.width, a.hud.height ], ch: ch && [ ch.x, ch.y ], why: ch ? '' : JSON.stringify( { n: a.world.bodies.length, hidden: a.ui.hidden } ) };

		} );
		pass( Math.abs( cues.fpm[ 0 ] - cues.hud[ 0 ] / 2 ) < 2 && Math.abs( cues.fpm[ 1 ] - cues.hud[ 1 ] / 2 ) < 2, 'the flight path marker straight ahead is at the panel\'s centre', `( ${ cues.fpm.map( ( x ) => x.toFixed( 0 ) ).join( ', ' ) } ) on ${ cues.hud.join( 'x' ) }` );
		pass( cues.ch && cues.ch[ 0 ] >= 0 && cues.ch[ 0 ] <= cues.hud[ 0 ] && cues.ch[ 1 ] >= 0 && cues.ch[ 1 ] <= cues.hud[ 1 ], 'the edge chevron sits on the panel', JSON.stringify( cues.ch ) + cues.why );

		// tracking lost: no eye drawn, no GPU time sampled ( the adaptive quality is not fed frames without eyes )
		const lost = await page.evaluate( async () => {

			const a = __app;
			a.adaptive = true;
			let n = 0;
			const f = a._onGpuTime; a._onGpuTime = function ( ...x ) { n ++; return f.apply( this, x ); };
			__xrMock.setTracking( false );
			// the one sample in flight ( started on the last frame that drew ) lands first: its GPU work can finish well after the loss on
			// a busy machine
			const t0 = performance.now(), f0 = __xrMock.frames;
			while ( ( a._gpuPending || __xrMock.frames - f0 < 3 ) && performance.now() - t0 < 30000 ) await new Promise( ( ok ) => setTimeout( ok, 20 ) );
			n = 0;
			const d0 = __xrMock.draws.left, steps = a.trace.maxStepsRest;
			await new Promise( ( ok ) => setTimeout( ok, 1200 ) );
			const r = { samples: n, drawn: __xrMock.draws.left - d0, steps: a.trace.maxStepsRest === steps };
			__xrMock.setTracking( true );
			a._onGpuTime = f;
			a.adaptive = false;
			await new Promise( ( ok ) => setTimeout( ok, 300 ) );
			return r;

		} );
		pass( lost.samples === 0 && lost.drawn === 0 && lost.steps, 'tracking lost: no eyes drawn and no GPU time sampled', JSON.stringify( lost ) );

		// the headset's system screen: no frames, then on again
		const vis = await page.evaluate( async () => {

			__xrMock.setVisibility( 'hidden' );
			const f0 = __xrMock.frames;
			await new Promise( ( ok ) => setTimeout( ok, 500 ) );
			const f1 = __xrMock.frames;
			__xrMock.setVisibility( 'visible' );
			// resumes: a fixed number of frames, however slow the machine
			const t0 = performance.now();
			while ( __xrMock.frames - f1 < 10 && performance.now() - t0 < 30000 ) await new Promise( ( ok ) => setTimeout( ok, 50 ) );
			return { hidden: f1 - f0, visible: __xrMock.frames - f1 };

		} );
		pass( vis.hidden <= 1 && vis.visible >= 10, 'a hidden session draws nothing, and resumes', `${ vis.hidden } frames hidden, ${ vis.visible } after` );

		// recentre: the head turned and moved, then recentred, reads as the rest pose
		const rc = await page.evaluate( async () => {

			__xrMock.setHead( [ 0.3, 1.5, 0.2 ], [ 0, Math.sin( 0.4 ), 0, Math.cos( 0.4 ) ] );
			__app.xr.recenter();
			await new Promise( ( ok ) => setTimeout( ok, 200 ) );
			const h = __app.xr.head;
			const r = { p: h.position.length(), q: Math.abs( h.quaternion.w ) };
			__xrMock.setHead( [ 0, 1.6, 0 ] ); __app.xr.recenter();
			await new Promise( ( ok ) => setTimeout( ok, 200 ) );
			return r;

		} );
		pass( rc.p < 1e-4 && rc.q > 0.9999, 'recenter puts the head at the rig\'s origin, facing ahead', `|p| ${ rc.p.toExponential( 1 ) }` );

		// the system's recentre ( a reference space reset ): the head turned and moved, then the tracking origin reset under it
		const rs = await page.evaluate( async () => {

			__xrMock.setHead( [ 0.4, 1.5, - 0.3 ], [ 0, Math.sin( 0.6 ), 0, Math.cos( 0.6 ) ] );
			await new Promise( ( ok ) => setTimeout( ok, 200 ) );
			const moved = __app.xr.head.position.length();
			__xrMock.resetSpace();
			await new Promise( ( ok ) => setTimeout( ok, 200 ) );
			const h = __app.xr.head;
			const r = { moved, p: h.position.length(), q: Math.abs( h.quaternion.w ) };
			__xrMock.setHead( [ 0, 1.6, 0 ] ); __app.xr.recenter();
			await new Promise( ( ok ) => setTimeout( ok, 200 ) );
			return r;

		} );
		pass( rs.moved > 0.3 && rs.p < 1e-4 && rs.q > 0.9999, 'a reference space reset recentres at the next pose', JSON.stringify( rs ) );

		// poseToWorld: a controller pose into the cockpit's pick space
		const ptw = await page.evaluate( () => {

			const a = __app, x = a.xr, src = x.inputSources()[ 1 ], V = a.camera.position.constructor;
			if ( ! src || ! x.frame ) return { src: !! src };
			return { src: true };

		} );
		pass( ptw.src, 'two controllers are input sources', '' );

		// levelling: a head pitched near straight up or down keeps its yaw
		const lv = await page.evaluate( async () => {

			const { levelYaw } = await import( '/src/xr/XR.js' );
			const Q = __app.camera.quaternion.constructor, V = __app.camera.position.constructor, Y = new V( 0, 1, 0 ), X = new V( 1, 0, 0 );
			let worst = 1;
			for ( const yaw of [ 0.7, - 2.5 ] ) for ( const deg of [ - 89.5, - 88, - 87, 86, 87, 88, 89.5 ] ) {

				const qy = new Q().setFromAxisAngle( Y, yaw ), q = qy.clone().multiply( new Q().setFromAxisAngle( X, deg * Math.PI / 180 ) );
				worst = Math.min( worst, Math.abs( levelYaw( q, new Q() ).dot( qy ) ) );

			}

			return worst;

		} );
		pass( lv > 0.9999, 'levelling keeps the yaw from 86 to 89.5 degrees of pitch, up and down', `worst |dot| ${ lv.toFixed( 6 ) }` );

		// poseToWorld in the chase view: a controller turned 90 degrees left points 90 degrees left of the rig
		await page.evaluate( () => __app.setMode( 'chase' ) );
		await settle( 600 );
		const ptc = await page.evaluate( () => {

			const x = __app.xr, V = __app.camera.position.constructor, Q = __app.camera.quaternion.constructor;
			const s = Math.SQRT1_2, pose = { transform: { position: { x: 0.2, y: - 0.3, z: - 0.4 }, orientation: { x: 0, y: s, z: 0, w: s } } };
			const o = new V(), d = new V(), rp = new V(), rq = new Q();
			x.poseToWorld( pose, o, d );
			x.rigWorld( rp, rq );
			const fwd = new V( 0, 0, - 1 ).applyQuaternion( rq ), left = new V( - 1, 0, 0 ).applyQuaternion( rq );
			return { ahead: d.dot( fwd ), left: d.dot( left ) };

		} );
		pass( Math.abs( ptc.ahead ) < 1e-6 && ptc.left > 0.999999, 'poseToWorld ( chase ): the controller\'s turn is kept', JSON.stringify( ptc ) );
		await page.evaluate( () => __app.setMode( 'cockpit' ) );
		await settle( 600 );

		// the orbital map opened from the cockpit: picking in the space it is drawn in ( the world, from the map's view )
		const mp = await page.evaluate( async () => {

			const a = __app, x = a.xr, V = a.camera.position.constructor, Q = a.camera.quaternion.constructor;
			a.nav.toggleMap();
			await new Promise( ( ok ) => setTimeout( ok, 600 ) );
			const pose = { transform: { position: { x: 0, y: 0, z: - 0.5 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } };
			const o = new V(), d = new V(), rp = new V(), rq = new Q();
			const r = { map: a.nav.map.active, cockpit: a.mode === 'cockpit' && a.cockpit.active, ship: x.rigShip( new V(), new Q() ) };
			x.poseToWorld( pose, o, d );
			x.rigWorld( rp, rq );
			const want = new V( 0, 0, - 0.5 * x.metresToWorld ).applyQuaternion( rq ).add( rp );
			r.err = o.distanceTo( want ) / x.metresToWorld;
			a.nav.closeMap();
			await new Promise( ( ok ) => setTimeout( ok, 600 ) );
			return r;

		} );
		pass( mp.map && mp.cockpit && mp.ship === null && mp.err < 1e-6, 'the map opened from the cockpit: poseToWorld uses the map\'s view, as drawn', JSON.stringify( mp ) );

		// explore view: everything is far, so the eyes differ only by the frusta
		await page.evaluate( () => __app.setMode( 'explore' ) );
		await settle( 1500 );
		const ex = await page.evaluate( () => __xrMock.readEyes( 512 ) );
		await sideBySide( ex, `${ out }/vr_explore_eyes.png` );
		const EL = await gray( ex.left ), ER = await gray( ex.right );
		const far = bestShift( EL, ER, Math.round( EL.h * 0.3 ), Math.round( EL.h * 0.7 ), Math.round( sInf ) - 20, Math.round( sInf ) + 20 );
		pass( Math.abs( far.s - sInf ) <= 2, 'far scene ( free view ): the eyes differ by the frusta alone, so each eye\'s FOV is its own', `shift ${ far.s } px vs ${ sInf.toFixed( 1 ) } px ( ncc ${ far.ncc.toFixed( 2 ) } )` );
		// the HUD panel over the free view, with the planets' labels
		await page.evaluate( () => { window.__lab = __app.labels; __app.setLabels( true ); } );
		await settle( 1200 );
		await sideBySide( await page.evaluate( () => __xrMock.readEyes( 768 ) ), `${ out }/vr_explore_hud_eyes.png` );
		await page.evaluate( () => { __app.setLabels( window.__lab ); __app.setMode( 'cockpit' ); } );
		await settle( 800 );

		const errs = await page.evaluate( () => window.__gpuErr.slice() );
		pass( errs.length === 0 && gpuErrors.length === 0, 'no WebGPU validation errors in VR', [ ...errs, ...gpuErrors ].slice( 0, 3 ).join( ' | ' ) );

		// out: the menu's Exit VR
		await page.click( '#vr-enter' );
		await page.waitForFunction( () => ! __app.xr.active, { timeout: 10000 } ).catch( () => {} );
		await settle( 800 );
		await page.evaluate( PIN );
		const after = await page.evaluate( SNAP );
		pass( after === before, 'Exit VR restores the desktop state exactly', after === before ? '' : `\n  before ${ before }\n  after  ${ after }` );
		pass( await page.evaluate( () => __xrEv.includes( 'end' ) && __app.engine.frame > 0 ), 'the end event, and the window loop runs again' );
		await settle( 5000 ); // the auto exposure re-adapts from the eye's metering ( a few seconds )
		const shotAfter = await pinnedShot( page );
		writeFileSync( `${ out }/desktop_before_vr.png`, shotBefore ); writeFileSync( `${ out }/desktop_after_vr.png`, shotAfter );
		const pd = await pixelDiff( shotBefore, shotAfter, [ ...shotBefore.rects, ...shotAfter.rects ] );
		pass( pd <= Math.max( 0.001, base * 2 ), 'the desktop picture after VR matches the one before ( pinned frame, outside the crisp screens )', `${ ( pd * 100 ).toFixed( 3 ) } % of pixels differ by more than 24 levels; ${ ( base * 100 ).toFixed( 3 ) } % between two desktop shots without VR` );

		// in again by the API, out by the headset
		const again = await page.evaluate( async () => { const ok = await __app.xr.enter(); return ok; } );
		pass( again, 'app.xr.enter() starts a second session ( with a click\'s activation )' );
		// a switch to the chase view and a smaller window during VR: the exit gives the camera the chase view's fov and the window's aspect
		await page.evaluate( () => __app.setMode( 'chase' ) );
		await page.setViewport( { width: 1000, height: 700 } );
		await settle( 600 );
		await page.evaluate( () => __xrMock.endSession() );
		await settle( 400 );
		pass( await page.evaluate( () => ! __app.xr.active && ! __app.engine.xrSession && __app.engine.running ), 'the headset\'s own exit restores the desktop loop' );
		const pj = await page.evaluate( () => { const c = __app.camera, e = c.projectionMatrix.elements; return { fov: c.fov, aspect: c.aspect, e8: e[ 8 ], e9: e[ 9 ], e0: e[ 0 ], e5: e[ 5 ] }; } );
		pass( Math.abs( pj.fov - 62 ) < 1e-6 && Math.abs( pj.aspect - 1000 / 700 ) < 1e-6 && pj.e8 === 0 && pj.e9 === 0 && Math.abs( pj.e0 * pj.aspect - pj.e5 ) < 1e-9, 'after a view switch and a resize in VR, the exit restores the chase view\'s projection for the window', JSON.stringify( pj ) );
		await page.setViewport( { width: 1280, height: 800 } );
		pass( await page.evaluate( () => __xrMock.layerRenderPasses === 0 ), 'no render pass targets a projection layer' );
		await page.close();

	}

	// ================================================================ embedded: the host's messages
	// click: the Engage click posts at once. none: no click, the message comes 6.5 s after startup. late: the Engage click, but the
	// message comes 6.5 s after it ( the host's headset check finished late ): its activation has run out
	for ( const how of [ 'click', 'none', 'late' ] ) {

		const withClick = how === 'click';
		const page = await browser.newPage();
		watch( page );
		await page.evaluateOnNewDocument( mock );
		await page.setRequestInterception( true );
		page.on( 'request', ( r ) => {

			if ( ! r.url().includes( '/vr-host.html' ) ) return r.continue();
			r.respond( { contentType: 'text/html', body: `<!doctype html><style>html,body{margin:0;height:100%;background:#000}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}#go{position:fixed;z-index:5;left:10px;top:10px}</style>
<button id="go">Engage VR</button><iframe allow="xr-spatial-tracking; autoplay" src="/index.html?embed=1&prologue=0&mode=cockpit&noAudio&scale=1"></iframe>
<script>
window.__states = []; window.__ready = false;
const f = document.querySelector( 'iframe' );
addEventListener( 'message', ( e ) => { const d = e.data || {}; if ( d.type === 'ramnet:ready' ) { window.__ready = true; f.contentWindow.postMessage( { type: 'ramnet:resume' }, location.origin ); ${ how === 'none' ? 'setTimeout( () => f.contentWindow.postMessage( { type: "ramnet:vr", enter: true }, location.origin ), 6500 );' : '' } } if ( d.type === 'ramnet:vr' ) window.__states.push( d.state + ( d.message ? ' ' + d.message : '' ) ); } );
document.getElementById( 'go' ).onclick = () => { const send = () => f.contentWindow.postMessage( { type: 'ramnet:vr', enter: true }, location.origin ); ${ how === 'late' ? 'setTimeout( send, 6500 );' : 'send();' } };
</script>` } );

		} );
		await page.goto( `http://127.0.0.1:${ PORT }/vr-host.html`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__ready, { timeout: 180000, polling: 500 } );
		const frame = page.frames().find( ( f ) => f.url().includes( 'embed=1' ) );
		if ( withClick ) await frame.evaluate( PIN ); // ( an evaluate carries a user gesture: not in the no-click case, whose message waits 6.5 s past any )
		await settle( 1000 );
		if ( withClick ) {

			await page.click( '#go' ); // the Engage click in the host page: its activation reaches the same-origin view
			await page.waitForFunction( () => window.__states.length > 0, { timeout: 30000 } ).catch( () => {} );
			const st = await page.evaluate( () => window.__states.slice() );
			pass( st[ 0 ] === 'on', 'embedded: the host\'s Engage click with VR on enters at once ( ramnet:vr on )', st.join( ', ' ) );

		} else {

			const what = how === 'late' ? 'a late message after the click' : 'no click';
			if ( how === 'late' ) await page.click( '#go' );
			await page.waitForFunction( () => window.__states.length > 0, { timeout: 30000 } ).catch( () => {} );
			const st = await page.evaluate( () => window.__states.slice() );
			pass( st[ 0 ] === 'click', `embedded, ${ what }: the view answers ramnet:vr click`, st.join( ', ' ) );
			pass( await frame.evaluate( () => document.querySelector( '#vr-enter' )?.dataset.show === 'on' && ! document.querySelector( '#vr-enter' ).disabled ), `embedded, ${ what }: the view shows its Enter VR button` );
			await frame.click( '#vr-enter' );
			await page.waitForFunction( () => window.__states.includes( 'on' ), { timeout: 20000 } ).catch( () => {} );
			pass( await page.evaluate( () => window.__states.includes( 'on' ) ), 'embedded: one click on the view\'s button enters ( ramnet:vr on )' );

		}

		await frame.waitForFunction( () => __app.xr.active && __xrMock.frames > 20, { timeout: 120000 } ).catch( () => {} );
		const d = await frame.evaluate( () => ( { ...__xrMock.draws } ) );
		pass( d.frames > 20 && d.both >= d.frames - 2, 'embedded: both eyes drawn', `${ d.both } of ${ d.frames }` );
		if ( withClick ) {

			const eyes = await frame.evaluate( () => __xrMock.readEyes( 512 ) );
			await sideBySide( eyes, `${ out }/vr_embedded_eyes.png` );

		}

		await frame.evaluate( () => __xrMock.endSession() );
		await page.waitForFunction( () => window.__states.includes( 'off' ), { timeout: 10000 } ).catch( () => {} );
		pass( await page.evaluate( () => window.__states.includes( 'off' ) ), 'embedded: the headset\'s exit answers ramnet:vr off' );
		pass( await frame.evaluate( () => document.querySelector( '#vr-enter' )?.dataset.show !== 'on' ), 'embedded: the button is put away after VR' );
		await page.close();

	}

	// ================================================================ no headset: nothing shows, nothing is asked
	{

		const page = await browser.newPage();
		watch( page );
		await page.evaluateOnNewDocument( 'window.__xrMockOptions = { headset: false };' + mockSrc );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed, { timeout: 180000, polling: 500 } );
		const r = await page.evaluate( () => ( { sup: __app.xr.supported.headset, btn: document.querySelector( '#vr-enter' )?.dataset.show || 'none' } ) );
		pass( ! r.sup && r.btn !== 'on', 'no headset: no button, app.xr.supported.headset false', JSON.stringify( r ) );
		await page.close();

	}

	// ================================================================ ?vr=1 with no headset: the button says why, and a click does not hang
	{

		const page = await browser.newPage();
		watch( page );
		await page.evaluateOnNewDocument( 'window.__xrMockOptions = { headset: false };' + mockSrc );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio&vr=1`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed, { timeout: 180000, polling: 500 } );
		await settle( 800 );
		const r = await page.evaluate( () => { const b = document.querySelector( '#vr-enter' ); return { show: b?.dataset.show, disabled: b?.disabled, text: b?.textContent }; } );
		pass( r.show === 'on' && r.disabled && /no VR headset/.test( r.text ), '?vr=1 without a headset: the button is greyed with a note', JSON.stringify( r ) );
		// a headset plugged in now: the adapter was made without xrCompatible, so the button asks for a reload
		await page.evaluate( () => __xrMock.deviceChange( true ) );
		await settle( 800 );
		const r2 = await page.evaluate( () => { const b = document.querySelector( '#vr-enter' ); return { show: b?.dataset.show, disabled: b?.disabled, text: b?.textContent, headset: __app.xr.supported.headset }; } );
		pass( r2.headset && r2.show === 'on' && r2.disabled && /reload/.test( r2.text ), 'a headset plugged in after startup: the button asks for a reload', JSON.stringify( r2 ) );
		await page.close();

	}

	// ================================================================ a GPU with no XR compatible adapter: the desktop starts, VR is marked unavailable
	{

		const page = await browser.newPage();
		watch( page );
		await page.evaluateOnNewDocument( 'window.__xrMockOptions = { xrAdapter: false };' + mockSrc );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio&vr=1`, { waitUntil: 'load', timeout: 120000 } );
		const up = await page.waitForFunction( () => window.__app && window.__app.revealed && __app.engine.frame > 30, { timeout: 180000, polling: 500 } ).then( () => true, () => false );
		await settle( 800 );
		const r = up && await page.evaluate( async () => { const b = document.querySelector( '#vr-enter' ); const ok = await __app.xr.enter(); return { ok, show: b?.dataset.show, disabled: b?.disabled, text: b?.textContent, fallback: !! document.querySelector( '.fallback, #fallback' ) }; } );
		pass( up && ! r.ok && r.disabled && /cannot drive/.test( r.text ), 'no XR compatible adapter: the app starts on an ordinary one, VR is greyed with a note', JSON.stringify( r ) );
		await page.close();

	}

	// ================================================================ a click, but the permission refused: 'failed' with the reason, not 'click'
	{

		const page = await browser.newPage();
		watch( page );
		await page.evaluateOnNewDocument( 'window.__xrMockOptions = { deny: true };' + mockSrc );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio&vr=1`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && __app.engine.frame > 30, { timeout: 180000, polling: 500 } );
		await page.evaluate( () => { window.__posted = []; const x = __app.xr, p = x._post; x._post = function ( st, m ) { __posted.push( st ); return p.call( this, st, m ); }; } );
		await page.click( '#vr-enter' );
		await settle( 800 );
		const r = await page.evaluate( () => { const b = document.querySelector( '#vr-enter' ); return { posted: __posted, active: __app.xr.active, disabled: b.disabled, text: b.textContent, clickWanted: !! __app.xr._clickWanted }; } );
		pass( r.posted[ 0 ] === 'failed' && ! r.active && ! r.clickWanted && ! r.disabled && /NotAllowedError/.test( r.text ), 'a refused permission after a click answers failed with the reason', JSON.stringify( r ) );
		await page.close();

	}

	// ================================================================ eyes of different sizes; AO first built in VR
	{

		const page = await browser.newPage();
		watch( page );
		await page.setUserAgent( 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/157.0.0.22.15.1116689667 Chrome/157.0.8103.38 VR Safari/537.36' );
		await page.evaluateOnNewDocument( withMock( { unequal: true, frameRate: 90 } ) );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1&noAudio&vr=1&ao=0`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && __app.engine.frame > 30, { timeout: 180000, polling: 500 } );
		await page.evaluate( TRAP );
		const built = await page.evaluate( () => !! __app.post._aoBuilt );
		pass( await page.evaluate( () => __app.xr.frameMs() === 1000 / 72 ), 'Quest 3 uses a 72 Hz budget before the session reports a rate' );
		await page.click( '#vr-enter' );
		await page.waitForFunction( () => __app.xr.active && __xrMock.frames > 20, { timeout: 120000, polling: 200 } ).catch( () => {} );
		pass( await page.evaluate( () => __app.xr.quality === 'low' && __app.xr.frameMs() === 1000 / 72 &&
			__xrMock.session._rateRequests.join() === '72' ), 'Quest 3 starts on low and requests 72 Hz from a 90 Hz session' );
		const ue = await page.evaluate( async () => {

			const p = __app.post, c = p.color, rz = c.resize;
			let n = 0;
			c.resize = function ( ...x ) { n ++; return rz.apply( this, x ); };
			const d0 = { ...__xrMock.draws };
			await new Promise( ( ok ) => { const t = () => __xrMock.draws.frames - d0.frames >= 40 ? ok() : setTimeout( t, 20 ); t(); } );
			c.resize = rz;
			const d1 = __xrMock.draws, v = __xrMock.layer._views;
			return { resizes: n, frames: d1.frames - d0.frames, both: d1.both - d0.both, eyes: v.map( ( x ) => [ x.viewport.width, x.viewport.height ] ) };

		} );
		pass( ue.resizes === 0 && ue.both === ue.frames && ue.frames >= 40, 'eyes of different sizes: both drawn, the post chain\'s targets kept', JSON.stringify( ue ) );
		await sideBySide( await page.evaluate( () => __xrMock.readEyes( 512 ) ), `${ out }/vr_unequal_eyes.png` );
		// AO off on the desktop, high in VR: GTAO is built during VR, without its temporal filter from its first eye on
		const ao = await page.evaluate( async () => {

			const p = __app.post, b = p._buildAO;
			let t = 'not built';
			p._buildAO = function ( ...x ) { const r = b.apply( this, x ); t = this.gtao.useTemporalFiltering; return r; };
			__app.xr.quality = 'high';
			await new Promise( ( ok ) => setTimeout( ok, 1500 ) );
			p._buildAO = b;
			return t;

		} );
		pass( ! built && ao === false, 'GTAO built in VR starts without its temporal filter', `built on the desktop ${ built }, temporal at build ${ ao }` );
		await page.click( '#vr-enter' );
		await page.waitForFunction( () => ! __app.xr.active, { timeout: 10000 } ).catch( () => {} );
		await settle( 400 );
		const after = await page.evaluate( () => ( { temporal: __app.post.gtao && __app.post.gtao.useTemporalFiltering, errs: window.__gpuErr.length } ) );
		pass( after.temporal === true && after.errs === 0, 'after VR the desktop\'s GTAO filters over time again; no WebGPU errors', JSON.stringify( after ) );
		await page.close();

	}

	// ================================================================ the Ranger: its cockpit with the holo HUD, on the desktop and in VR
	{

		const page = await browser.newPage();
		watch( page );
		const before = gpuErrors.length;
		await page.evaluateOnNewDocument( mock );
		await page.goto( `http://127.0.0.1:${ PORT }/?ship=ranger&prologue=0&mode=cockpit&scale=1&noAudio&vr=1`, { waitUntil: 'load', timeout: 120000 } );
		await page.waitForFunction( () => window.__app && window.__app.revealed && __app.ship.name === 'ranger' && __app.engine.frame > 40, { timeout: 180000, polling: 500 } );
		await page.evaluate( TRAP );
		await page.evaluate( () => { __app.setHolo( true ); __app.adaptive = false; } );
		const fly = async () => {

			const p0 = await page.evaluate( () => __app.ship.position.toArray() );
			const f0 = await page.evaluate( () => __app.engine.frame );
			// thrust for a fixed number of frames ( a slow machine takes longer, not fewer )
			await page.keyboard.down( 'ShiftLeft' );
			await page.waitForFunction( ( f ) => __app.engine.frame - f >= 30, { timeout: 120000, polling: 100 }, f0 ).catch( () => {} );
			await page.keyboard.up( 'ShiftLeft' );
			return page.evaluate( ( p0, f0 ) => { const p = __app.ship.position; return { moved: Math.hypot( p.x - p0[ 0 ], p.y - p0[ 1 ], p.z - p0[ 2 ] ), frames: __app.engine.frame - f0, holo: __app.holoShown, mode: __app.mode, ck: __app.cockpit.constructor.name }; }, p0, f0 );

		};

		const desk = await fly();
		pass( desk.frames >= 30 && desk.moved > 1e-5 && desk.holo && desk.ck === 'RangerCockpit' && gpuErrors.length === before, 'the Ranger\'s cockpit with the holo HUD flies on the desktop', JSON.stringify( desk ) );
		await page.click( '#vr-enter' );
		await page.waitForFunction( () => __app.xr.active && __xrMock.frames > 20, { timeout: 120000, polling: 200 } ).catch( () => {} );
		const d0 = await page.evaluate( () => ( { ...__xrMock.draws } ) );
		const vr = await fly();
		const d1 = await page.evaluate( () => ( { ...__xrMock.draws } ) );
		await sideBySide( await page.evaluate( () => __xrMock.readEyes( 512 ) ), `${ out }/vr_ranger_eyes.png` );
		pass( vr.frames >= 30 && vr.moved > 1e-5 && d1.both - d0.both === d1.frames - d0.frames && gpuErrors.length === before, 'the Ranger flies in VR, both eyes every frame', `${ JSON.stringify( vr ) }, ${ d1.both - d0.both } of ${ d1.frames - d0.frames } frames` );

		// a ship switch in VR and back: the Asterline's cockpit, kept in its kit, does not keep an eye's view after the exit
		await page.evaluate( () => __app.shipChoice.set( 'asterline' ) );
		await page.waitForFunction( () => __app.ship.name !== 'ranger' && __app.cockpit.eyeView, { timeout: 60000, polling: 200 } ).catch( () => {} );
		await settle( 500 );
		await page.evaluate( () => __app.shipChoice.set( 'ranger' ) );
		await page.waitForFunction( () => __app.ship.name === 'ranger', { timeout: 60000, polling: 200 } ).catch( () => {} );
		await settle( 500 );
		await page.click( '#vr-enter' ); // Exit VR
		await page.waitForFunction( () => ! __app.xr.active, { timeout: 10000 } ).catch( () => {} );
		await settle( 500 );
		const ex = await page.evaluate( () => ( { active: __app.xr.active, running: __app.engine.running, ast: __app.shipChoice.kits.asterline.cockpit ? __app.shipChoice.kits.asterline.cockpit.eyeView : 'none', ranger: __app.cockpit.eyeView || null, f: __app.engine.frame } ) );
		await settle( 500 );
		const f2 = await page.evaluate( () => __app.engine.frame );
		const errs = await page.evaluate( () => window.__gpuErr.slice() );
		pass( ! ex.active && ex.running && f2 > ex.f && ex.ast === null && ex.ranger === null, 'Exit VR from the Ranger: the desktop runs, no cockpit keeps an eye\'s view', JSON.stringify( ex ) );
		pass( errs.length === 0 && gpuErrors.length === before, 'the Ranger: no exceptions or WebGPU errors', [ ...errs, ...gpuErrors.slice( before ) ].slice( 0, 3 ).join( ' | ' ) );
		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `${ failed } FAILED` : 'ALL PASS' );
process.exit( failed ? 1 : 0 );
