// Touch, legend, thrust buttons and the adaptive quality controller, in headless Chrome with WebGPU (node test/touch.mjs).
// A mobile context ( 390 x 844, dpr 3, touch ) drives real touch events through CDP Input.dispatchTouchEvent; a desktop context
// checks the regression. Headless screenshots go to the touch_v1 folder of the design work (OUT below).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const OUT = process.env.SHOT_DIR || resolve( import.meta.dirname, '.shots/touch_v1' );
mkdirSync( OUT, { recursive: true } );
const PORT = Number( process.env.TEST_PORT || 5197 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
let failed = 0;
const check = ( name, pass, detail ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }: ${ detail }` ); if ( ! pass ) failed ++; };
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const URL = ( q = '' ) => `http://127.0.0.1:${ PORT }/${ q }`;

async function open( ctx, q ) {

	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
	await page.goto( URL( q ) );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, null, { timeout: 90000 } );
	return page;

}

const touch = async ( cdp, type, pts ) => cdp.send( 'Input.dispatchTouchEvent', { type, touchPoints: pts.map( ( p, i ) => ( { x: p[ 0 ], y: p[ 1 ], id: i + 1 } ) ) } );

try {

	// ------------------------------------------------------------------ phone
	const phone = await browser.newContext( { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } );
	let page = await open( phone, '?ui=1' );
	let cdp = await phone.newCDPSession( page );
	let S = ( fn, arg ) => page.evaluate( fn, arg );
	check( 'phone: input.touch at boot, full resolution from the start ( scale 1, rung 0 )', await S( () => __app.input.touch === true && __app.quality.rung === 0 && __app.quality.scale === 1 ), JSON.stringify( await S( () => __app.quality ) ) );
	check( 'phone: canvas touch-action none', await S( () => __app.engine.canvas.style.touchAction === 'none' ), 'ok' );

	// explore: one-finger drag
	const y0 = await S( () => __app.fly.yaw );
	await touch( cdp, 'touchStart', [ [ 200, 300 ] ] );
	for ( let i = 1; i <= 8; i ++ ) { await touch( cdp, 'touchMove', [ [ 200 + i * 15, 300 ] ] ); await wait( 30 ); }
	await touch( cdp, 'touchEnd', [] );
	await wait( 200 );
	const y1 = await S( () => __app.fly.yaw );
	check( 'explore: one-finger drag turns the view', Math.abs( y1 - y0 ) > 0.1, `yaw ${ y0.toFixed( 3 ) } -> ${ y1.toFixed( 3 ) }` );

	// explore: pinch out moves forward
	const f0 = await S( () => { const c = __app.camera, d = c.getWorldDirection( new c.position.constructor() ); return { p: c.position.toArray(), d: d.toArray() }; } );
	await touch( cdp, 'touchStart', [ [ 150, 260 ], [ 240, 260 ] ] );
	for ( let i = 1; i <= 10; i ++ ) { await touch( cdp, 'touchMove', [ [ 150 - i * 8, 260 ], [ 240 + i * 8, 260 ] ] ); await wait( 30 ); }
	await touch( cdp, 'touchEnd', [] );
	await wait( 900 );
	const f1 = await S( () => __app.camera.position.toArray() );
	const mv = f1.map( ( v, i ) => v - f0.p[ i ] );
	const along = mv[ 0 ] * f0.d[ 0 ] + mv[ 1 ] * f0.d[ 1 ] + mv[ 2 ] * f0.d[ 2 ];
	check( 'explore: pinch out flies forward', along > 1, `${ along.toFixed( 2 ) } units along the view (speed 6, screen 844 px, pinch 160 px)` );

	check( 'phone explore: thrust buttons hidden', await S( () => getComputedStyle( document.querySelector( '[data-thrust]' ) ).display === 'none' ), 'display none' );
	const leg = await S( () => { const e = document.querySelector( '[data-hotkeys]' ); return { d: getComputedStyle( e ).display, t: e.textContent }; } );
	check( 'phone explore (?ui=1): legend shows gestures', leg.d !== 'none' && leg.t.includes( 'Drag: look around' ) && leg.t.includes( 'Pinch' ) && leg.t.includes( 'Tap a planet' ), `${ leg.d }: ${ leg.t }` );
	const mk = await S( () => { const r = ( s ) => document.querySelector( s ).getBoundingClientRect(), h = r( '.mark h1' ), n = r( '[data-modename]' ), f = r( '[data-fpsm]' ), v = r( '[data-views]' );
		return { name: document.querySelector( '[data-modename]' ).textContent, under: n.top >= h.bottom - 1 && n.left < h.left + 2, meter: f.width > 0 && Math.abs( f.top - n.top ) < 6, spark: getComputedStyle( document.querySelector( '[data-fpsspark]' ) ).display, clear: Math.max( n.right, f.right ) <= v.left || Math.max( n.bottom, f.bottom ) <= v.top }; } );
	check( 'phone explore: the mode name and fps sit under the title ( no sparkline ), clear of the view switcher', mk.name === 'Explore' && mk.under && mk.meter && mk.spark === 'none' && mk.clear, JSON.stringify( mk ) );
	await page.screenshot( { path: `${ OUT }/phone_explore_ui.png` } );

	// ship modes
	await page.click( '[data-view=chase]' );
	await wait( 600 );
	check( 'phone chase: thrust buttons visible, 48 px targets, no overlap with the view switcher', await S( () => {

		const box = document.querySelector( '[data-thrust]' );
		const cs = getComputedStyle( box );
		const rs = [ ...box.querySelectorAll( 'button' ) ].map( ( b ) => b.getBoundingClientRect() );
		const v = document.querySelector( '.vrow' ).getBoundingClientRect();
		const hit = ( a, b ) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
		return cs.display !== 'none' && rs.every( ( r ) => r.width >= 48 && r.height >= 48 && r.right <= innerWidth && r.bottom <= innerHeight ) && ! rs.some( ( r ) => hit( r, v ) );

	} ), JSON.stringify( await S( () => [ ...document.querySelectorAll( '[data-hold]' ) ].map( ( b ) => { const r = b.getBoundingClientRect(); return [ Math.round( r.left ), Math.round( r.top ), Math.round( r.width ), Math.round( r.height ) ]; } ) ) ) );
	const lg = await S( () => { const e = document.querySelector( '[data-hotkeys]' ); return { d: getComputedStyle( e ).display, t: e.textContent }; } );
	check( 'phone chase: legend says Drag: steer', lg.d !== 'none' && lg.t.includes( 'Drag: steer' ) && lg.t.includes( 'Thrust, Boost or Reverse' ), lg.t );
	// steer by drag
	const q0 = await S( () => __app.ship.quaternion.toArray() );
	await touch( cdp, 'touchStart', [ [ 150, 300 ] ] );
	for ( let i = 1; i <= 8; i ++ ) { await touch( cdp, 'touchMove', [ [ 150 + i * 12, 300 ] ] ); await wait( 30 ); }
	await touch( cdp, 'touchEnd', [] );
	await wait( 300 );
	const q1 = await S( () => __app.ship.quaternion.toArray() );
	check( 'phone chase: one-finger drag steers the ship', q0.some( ( v, i ) => Math.abs( v - q1[ i ] ) > 0.01 ), `${ q0.map( ( v ) => v.toFixed( 2 ) ) } -> ${ q1.map( ( v ) => v.toFixed( 2 ) ) }` );
	await page.screenshot( { path: `${ OUT }/phone_chase.png` } );

	const holdBtn = async ( name, ms = 700 ) => {

		const r = await S( ( n ) => { const b = document.querySelector( `[data-hold=${ n }]` ).getBoundingClientRect(); return [ b.left + b.width / 2, b.top + b.height / 2 ]; }, name );
		await touch( cdp, 'touchStart', [ r ] );
		await wait( ms );
		const during = await S( () => ( { th: __app.ship.throttle, w: __app.input.keys.has( 'KeyW' ), s: __app.input.keys.has( 'KeyS' ), sh: __app.input.keys.has( 'ShiftLeft' ), pr: [ ...document.querySelectorAll( '[data-hold]' ) ].map( ( b ) => b.getAttribute( 'aria-pressed' ) ) } ) );
		await touch( cdp, 'touchEnd', [] );
		await wait( 300 );
		const after = await S( () => ( { w: __app.input.keys.has( 'KeyW' ), s: __app.input.keys.has( 'KeyS' ), sh: __app.input.keys.has( 'ShiftLeft' ), pr: [ ...document.querySelectorAll( '[data-hold]' ) ].map( ( b ) => b.getAttribute( 'aria-pressed' ) ) } ) );
		return { during, after };

	};

	// buttons are in DOM order Boost, Thrust, Reverse
	let h = await holdBtn( 'thrust' );
	check( 'chase: Thrust held: throttle > 0, W down, aria-pressed; released after', h.during.th > 0 && h.during.w && ! h.during.sh && h.during.pr.join() === 'false,true,false' && ! h.after.w && h.after.pr.every( ( v ) => v === 'false' ), JSON.stringify( h ) );
	h = await holdBtn( 'boost' );
	check( 'chase: Boost held: W + Shift; released after', h.during.w && h.during.sh && ! h.after.w && ! h.after.sh, JSON.stringify( h ) );
	h = await holdBtn( 'reverse' );
	check( 'chase: Reverse held: S; released after', h.during.s && ! h.during.w && ! h.after.s, JSON.stringify( h ) );
	// cancel never leaves a key stuck
	{

		const r = await S( () => { const b = document.querySelector( '[data-hold=thrust]' ).getBoundingClientRect(); return [ b.left + b.width / 2, b.top + b.height / 2 ]; } );
		await touch( cdp, 'touchStart', [ r ] );
		await wait( 150 );
		await touch( cdp, 'touchCancel', [] );
		await wait( 300 );
		check( 'chase: touchcancel releases the key', await S( () => ! __app.input.keys.has( 'KeyW' ) ), 'W released' );

	}

	// the button styles: the view switcher's font, radius, colours
	const sty = await S( () => {

		const a = getComputedStyle( document.querySelector( '[data-view=cockpit]' ) ), b = getComputedStyle( document.querySelector( '[data-hold=thrust]' ) );
		return [ 'fontFamily', 'borderTopLeftRadius', 'backgroundColor', 'borderTopColor' ].map( ( k ) => [ k, a[ k ] === b[ k ], a[ k ], b[ k ] ] );

	} );
	check( 'thrust buttons reuse the view buttons style (font, radius, background, border)', sty.every( ( s ) => s[ 1 ] ), JSON.stringify( sty ) );
	check( 'thrust buttons: no text selection (computed) and no long-press callout (declared in ui.css)', await S( () => getComputedStyle( document.querySelector( '[data-hold=thrust]' ) ).userSelect === 'none' ) && /\.tbtn \{[^}]*touch-callout: none/.test( readFileSync( resolve( root, 'src/ui/ui.css' ), 'utf8' ) ), 'user-select none, touch-callout none' );

	// cockpit
	await page.click( '[data-view=cockpit]' );
	await wait( 800 );
	const cl = await S( () => __app.cockpit.yawT );
	await touch( cdp, 'touchStart', [ [ 150, 300 ] ] );
	for ( let i = 1; i <= 8; i ++ ) { await touch( cdp, 'touchMove', [ [ 150 + i * 12, 300 ] ] ); await wait( 30 ); }
	await touch( cdp, 'touchEnd', [] );
	await wait( 300 );
	const cl1 = await S( () => ( { y: __app.cockpit.yawT, l: __app.input.look.x } ) );
	check( 'phone cockpit: one-finger drag looks around the cabin (head yaw), input not double applied', Math.abs( cl1.y - cl ) > 0.05, `yawT ${ cl.toFixed( 3 ) } -> ${ cl1.y.toFixed( 3 ) }, pending look ${ cl1.l }` );
	check( 'phone cockpit: thrust buttons visible, legend says look around', await S( () => getComputedStyle( document.querySelector( '[data-thrust]' ) ).display !== 'none' && document.querySelector( '[data-hotkeys]' ).textContent.includes( 'Drag: look around' ) ), 'ok' );
	await page.screenshot( { path: `${ OUT }/phone_cockpit.png` } );
	await page.close();

	// phone, default hidden interface
	page = await open( phone, '' );
	S = ( fn, arg ) => page.evaluate( fn, arg );
	const hd = await S( () => ( { hidden: __app.ui.hidden, d: getComputedStyle( document.querySelector( '[data-hotkeys]' ) ).display, t: document.querySelector( '[data-hotkeys]' ).textContent } ) );
	check( 'phone explore (default hidden): legend still shows gestures', hd.hidden && hd.d !== 'none' && hd.t.includes( 'Tap a planet' ), JSON.stringify( hd ) );
	await page.screenshot( { path: `${ OUT }/phone_explore_hidden.png` } );
	// hidden + ship: buttons still reachable
	await S( () => __app.setMode( 'chase' ) );
	await wait( 500 );
	check( 'phone chase with the interface hidden: thrust buttons still shown', await S( () => __app.ui.hidden && getComputedStyle( document.querySelector( '[data-thrust]' ) ).display !== 'none' ), 'ok' );
	await page.screenshot( { path: `${ OUT }/phone_chase_hidden.png` } );
	await page.close();

	// ------------------------------------------------------------------ desktop
	const desk = await browser.newContext( { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } );
	page = await open( desk, '?ui=1' );
	S = ( fn, arg ) => page.evaluate( fn, arg );
	const dk = await S( () => ( { touch: __app.input.touch, q: __app.quality, th: getComputedStyle( document.querySelector( '[data-thrust]' ) ).display, lg: getComputedStyle( document.querySelector( '[data-hotkeys]' ) ).display, t: document.querySelector( '[data-hotkeys]' ).textContent } ) );
	check( 'desktop explore: thrust buttons display none, legend shows keys, rung 0', ! dk.touch && dk.th === 'none' && dk.lg !== 'none' && dk.t.includes( 'WASD' ) && dk.q.rung === 0 && dk.q.scale === 1, JSON.stringify( dk ) );
	await page.screenshot( { path: `${ OUT }/desktop_explore_ui.png` } );
	await S( () => __app.setMode( 'chase' ) );
	await wait( 500 );
	check( 'desktop chase: thrust buttons still display none, legend shows W / Shift', await S( () => getComputedStyle( document.querySelector( '[data-thrust]' ) ).display === 'none' && document.querySelector( '[data-hotkeys]' ).textContent.includes( 'Thrust' ) ), 'ok' );
	await page.close();
	page = await open( desk, '' );
	await page.screenshot( { path: `${ OUT }/desktop_explore_hidden.png` } );
	await page.close();

	// ------------------------------------------------------------------ the quality controller (dpr 2 so every tier exists)
	const hi = await browser.newContext( { viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 } );
	page = await open( hi, '' );
	const res = await page.evaluate( async () => {

		const app = __app, L = app._ladder, px = ( r ) => ( 11 * r.rest / 600 + 5.8 ) / 16.8; // App's rungPixels
		const real = performance.now.bind( performance );
		let t = real() + 1e6;
		performance.now = () => t;
		const onSample = app._onGpuSample;
		app._onGpuSample = () => {};
		Object.defineProperty( app, '_moving', { get: () => false, set: () => {}, configurable: true } );
		app.adaptive = true;
		app._judgeAt = 0;
		const reset = ( rung ) => { app._applyRung( rung ); app._lastScaleChange = - 1e9; app._winStart = 0; app._winMeds.length = 0; app._overRun = 0; app._underSince = 0; app._lastMoveT = - 1e9; };
		const out = { ladder: L.map( ( r ) => `${ r.dpr }x${ r.scale }/${ r.rest }` ).join( ' ' ) };
		// down: 80 ms
		reset( 0 );
		const start = app._rung, startPx = px( L[ start ] );
		let windows = 0, reached = - 1;
		for ( let i = 0; i < 40 && reached < 0; i ++ ) { t += 250; app._onGpuTime( 80 ); if ( i % 8 === 7 ) windows ++; if ( app._rung !== start ) reached = app._rung; }
		out.down = { start, reached, windows, startPx, endPx: px( L[ reached ] ), want: startPx * 0.85 * 16.5 / 80, last: L.length - 1, dpr: app.engine.renderScale, scale: app.renderScale, steps: app.quality.steps, steps2: app.trace.maxStepsMoving };
		// a mild overload ( 1.2 x ): three windows, one rung
		reset( 0 );
		let w2 = 0, r2 = 0;
		for ( let i = 0; i < 80 && ! r2; i ++ ) { t += 250; app._onGpuTime( 16.5 * 1.2 ); if ( i % 8 === 7 ) w2 ++; if ( app._rung !== 0 ) r2 = app._rung; }
		out.mild = { rung: r2, windows: w2 };
		// up, far under ( 5 ms ): jumps toward the rung that should fit, 3 s apart at least, from the floor to the top within 35 s
		reset( L.length - 1 );
		const steps = [];
		let last = app._rung, lastT = t, t0 = t;
		for ( let i = 0; i < 700; i ++ ) {

			t += 250;
			app._onGpuTime( 5 );
			if ( app._rung !== last ) { steps.push( [ last - app._rung, ( t - lastT ) / 1000 ] ); last = app._rung; lastT = t; }
			if ( app._rung === 0 && ! out.topAt ) out.topAt = ( t - t0 ) / 1000;

		}

		// ( minGap leaves out the first step: it is timed from the reset )
		out.up = { steps: steps.length, jumped: steps.some( ( s ) => s[ 0 ] > 1 ), minGap: Math.min( ...steps.slice( 1 ).map( ( s ) => s[ 1 ] ) ), topAt: out.topAt, final: app._rung, restSteps: app.trace.maxStepsRest, movSteps: app.trace.maxStepsMoving };
		// up, mildly under ( 9 ms: under 0.6 x target, over half ): one rung at a time
		reset( 3 );
		let r3 = 3;
		for ( let i = 0; i < 24 && r3 === 3; i ++ ) { t += 250; app._onGpuTime( 9 ); r3 = app._rung; }
		out.mildUp = r3;
		performance.now = real;
		app._onGpuSample = onSample;
		delete app._moving;
		app._moving = false;
		app.adaptive = false;
		reset( 0 );
		return out;

	} );
	console.log( `ladder: ${ res.ladder }` );
	const d = res.down;
	check( 'controller: 80 ms jumps within 3 windows to a rung that should fit, still at full resolution', d.reached > 0 && d.windows <= 3 && d.dpr === 2 && d.scale === 1 && ( d.endPx <= d.want || d.reached === d.last ), `rung ${ d.start } -> ${ d.reached }/${ d.last } in ${ d.windows } window(s); pixels ${ d.startPx.toFixed( 2 ) } -> ${ d.endPx.toFixed( 2 ) } (want <= ${ d.want.toFixed( 2 ) }); dpr ${ d.dpr }, scale ${ d.scale }, steps ${ d.steps }/${ d.steps2 }` );
	check( 'controller: 1.2 x target takes 3 windows for one rung', res.mild.rung === 1 && res.mild.windows === 3, JSON.stringify( res.mild ) );
	check( 'controller: 5 ms jumps back up, 3 s apart at least, to the top within 35 s, and restores the step budget', res.up.jumped && res.up.minGap >= 3 && res.up.topAt <= 35 && res.up.final === 0 && res.up.restSteps === 600 && res.up.movSteps === 300, JSON.stringify( res.up ) );
	check( 'controller: 9 ms ( under 0.6 x target ) steps one rung up', res.mildUp === 2, String( res.mildUp ) );
	check( 'controller: every rung is full resolution ( display dpr, scale 1 ); only the step budget gives way', res.ladder.split( ' ' ).every( ( r ) => r.startsWith( '2x1/' ) ) && /^2x1\/600 /.test( res.ladder ), res.ladder );
	await page.close();

	// ?scale pins exactly as before
	page = await open( hi, '?scale=0.7' );
	S = ( fn, arg ) => page.evaluate( fn, arg );
	check( 'pinned: ?scale=0.7 keeps scale 0.7, dpr 2, rung 0, adaptive off', await S( () => __app.renderScale === 0.7 && __app.engine.renderScale === 2 && ! __app.adaptive && __app.quality.rung === 0 ), JSON.stringify( await S( () => __app.quality ) ) );
	await page.close();
	page = await open( hi, '?dpr=1.5&debug=1' );
	S = ( fn, arg ) => page.evaluate( fn, arg );
	await wait( 1200 );
	check( 'pinned: ?dpr=1.5 sets the output dpr; debug readout shows rung dpr scale steps', await S( () => __app.engine.renderScale === 1.5 && __app._ladder.every( ( r ) => r.dpr === 1.5 ) && /rung \d+\/\d+\s+dpr 1\.50\s+scale \S+\s+steps \d+\/\d+/.test( __app.fpsEl.textContent ) ), await S( () => __app.fpsEl.textContent ) );
	await page.close();

} finally {

	await browser.close();
	await server.close();

}

console.log( failed ? `\n${ failed } failure(s)` : '\nall touch checks passed' );
process.exit( failed ? 1 : 0 );
