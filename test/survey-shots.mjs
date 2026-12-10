// Review shots of the survey station's holo panes and scan pad ( src/cockpit/stations/SurveyScreen.js ) on the live app's data. Until
// the crew desk framework mounts them, the seated view is composed in the page: the app seated at the survey position, the canvases
// laid over it in CSS 3D at the config's yaw, elevation and distance, blended as light ( screen ). Also each pane flat ( zoomed ).
// OUT=/path ( default /tmp/survey-shots ), TEST_PORT.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5448 ), out = process.env.OUT || '/tmp/survey-shots';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { __app.setHolo( false ); __app.ui.setKeys( false, false ); __app.setWalking( true ); __app.setWalking( false, 'crew:survey' ); } );
	await page.waitForTimeout( 2500 );

	// the station on the live app, its canvases over the view
	await page.evaluate( async () => {

		const { SurveyStation, config } = await import( '/src/cockpit/stations/SurveyScreen.js' );
		const st = window.__survey = new SurveyStation( { app: __app } );
		st.setActive( true, true );
		const c = __app.cockpit, fov = 60 * Math.PI / 180, H = innerHeight, p = H / 2 / Math.tan( fov / 2 ), pitch = c.pitch * 180 / Math.PI;
		const stage = document.createElement( 'div' );
		stage.style.cssText = `position:fixed;inset:0;perspective:${ p }px;perspective-origin:50% 50%;pointer-events:none;z-index:50;mix-blend-mode:screen`;
		const cam = document.createElement( 'div' );
		cam.style.cssText = `position:absolute;left:50%;top:50%;width:0;height:0;transform-style:preserve-3d;transform:translateZ(${ p }px) rotateX(${ - pitch }deg)`;
		stage.appendChild( cam ); document.body.appendChild( stage );
		const k = p; // px per metre: one metre ahead sits on the perspective plane
		const place = ( cv, w, h, tf ) => {

			cv.style.cssText = `position:absolute;width:${ w * k }px;height:${ h * k }px;left:${ - w * k / 2 }px;top:${ - h * k / 2 }px;transform:${ tf };backface-visibility:visible`;
			cam.appendChild( cv );

		};
		for ( const q of config.panes ) {

			const h = q.w * q.canvas[ 1 ] / q.canvas[ 0 ];
			place( st.screens[ q.id ].canvas, q.w, h, `rotateY(${ - q.yaw }deg) rotateX(${ q.elev }deg) translateZ(${ - q.dist * k }px)` );

		}

		const pd = config.pad, ph = pd.w * pd.canvas[ 1 ] / pd.canvas[ 0 ];
		place( st.screens.pad.canvas, pd.w, ph, `translate3d(${ pd.x * k }px,${ 0.68 * k }px,${ - pd.reach * k }px) rotateX(90deg)` );
		let last = performance.now();
		const loop = ( t ) => { st.update( ( t - last ) / 1000 ); last = t; for ( const s of Object.values( st.screens ) ) s.draw(); requestAnimationFrame( loop ); };
		requestAnimationFrame( loop );
		document.addEventListener( 'keydown', ( e ) => { st.screens.pad.light( e.code ); st.key( e ); } );

	} );
	const shot = async ( name, ms = 1500 ) => { await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png`, timeout: 120000 } ); };
	const head = ( yawDeg, pitchDeg ) => page.evaluate( ( [ y, p ] ) => { const c = __app.cockpit; c.yawT = c.yaw = c.yaw + 0 * y; }, [ yawDeg, pitchDeg ] );
	await shot( 'seated' );
	const keys = ( ...codes ) => page.evaluate( ( cs ) => { for ( const code of cs ) { __survey.screens.pad.light( code ); __survey.key( { code, key: code } ); } }, codes );
	await keys( 'ArrowDown', 'ArrowDown', 'Space' );
	await shot( 'seated_target', 1200 );
	await keys( 'KeyS', 'Equal' );
	await shot( 'seated_sweep', 2500 );

	// each pane flat, as zoomed
	for ( const id of [ 'scan', 'target', 'anomalies', 'pad' ] ) {

		const url = await page.evaluate( ( i ) => { const s = __survey.screens[ i ]; s.dirty = true; s.draw(); return s.canvas.toDataURL(); }, id );
		const p2 = await browser.newPage( { viewport: { width: 1600, height: 1000 } } );
		await p2.setContent( `<body style="margin:0;background:#02070c radial-gradient(circle at 70% 30%,#0b1a28,#010407)"><img src="${ url }" style="max-width:1560px;max-height:960px;margin:20px"></body>` );
		await p2.waitForTimeout( 200 );
		await p2.screenshot( { path: `${ out }/flat_${ id }.png` } );
		await p2.close();

	}

	console.log( 'paint ms', await page.evaluate( () => { const t = performance.now(); for ( const s of Object.values( __survey.screens ) ) { s.dirty = true; s.draw(); } return ( performance.now() - t ).toFixed( 2 ); } ) );
	void head;

} finally {

	await browser.close();
	await server.close();

}
