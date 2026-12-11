// Main viewer control: node test/viewer-control.mjs [outDir]
//   The picture on the main viewer works as its source screen. For the NAV plot, a crew station ( survey scan ), the holo browser and
//   a science pane ( spectrum ) in turn: a real mouse click on a known control in the projected picture gives the same state change as
//   the source's own click at that spot ( a zoomed click: the content acts at once ), with no camera zoom. Then hover ( the source's
//   highlight and the hand cursor ), the wheel, typing ( focus, and no keys taken without it ), a touch tap, and walking up to the
//   picture and pressing E. Screenshots with the hover showing go to outDir ( vc_*.png ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.DEV_PORT || process.env.TEST_PORT || 5320 );
const out = process.argv[ 2 ] || '/tmp/viewer-control-shots';
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
let fails = 0;
const ok = ( c, msg ) => { console.log( `${ c ? 'ok  ' : 'FAIL' } ${ msg }` ); if ( ! c ) fails ++; };
const shoot = async ( page, name ) => { const p = `${ out }/vc_${ name }.png`; await page.screenshot( { path: p } ); console.log( `shot ${ name }: ${ p }` ); };

try {

	const page = await ( await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } ) ).newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => { console.log( `[exception] ${ e.message }` ); fails ++; } );
	page.on( 'console', ( m ) => { if ( /main viewer key|WGSL error/i.test( m.text() ) ) { console.log( `[console] ${ m.text() }` ); fails ++; } } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&scale=1` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => __app.ui.setKeys?.( false, false ) );
	// the crew stations and the science deck mount on the first stand-up
	await page.evaluate( () => __app.cockpit.setWalking( true ) );
	await page.waitForFunction( () => __app.cockpit.crew.deck && __app.cockpit.screens.crew_survey_scan && __app.cockpit.screens.sci_spectrum && __app.cockpit.screens.web_pane, null, { timeout: 90000 } );
	await page.waitForTimeout( 1500 );
	await page.evaluate( () => __app.setWalking( false ) );
	await page.waitForTimeout( 1500 );

	// page helpers: the css px of the picture at the source's ( u, v ), and the camera's pose
	await page.evaluate( () => {

		window.__vc = {
			at( u, v ) {

				const c = __app.cockpit, V = c.viewer, b = V.box, S = V.screen.scale, W = innerWidth, H = innerHeight;
				const p = b.center.clone();
				p.x += ( u - 0.5 ) * S.x; p.y += ( 0.5 - v ) * S.y * Math.cos( b.tilt ); p.z += ( 0.5 - v ) * S.y * Math.sin( b.tilt );
				const d = p.sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
				return [ ( d.x / - d.z / ( c.th * W / H ) + 1 ) / 2 * W, ( 1 - d.y / - d.z / c.th ) / 2 * H ];

			},
			pose() { const c = __app.cockpit; return { zoom: c.zoomName, eye: c.eye.toArray().map( ( x ) => + x.toFixed( 4 ) ) }; },
			// a source's own click at ( u, v ), as a click on the zoomed source runs it, through the App's click handling
			original( k, u, v ) { const c = __app.cockpit, a = c.screens[ k ].hit( u, v, { px: 1, touch: false, zoomed: true } ); if ( a ) __app._cockpitResult( c._screenResult( k, a ), 0, 0, false ); },
		};

	} );

	const pass = async ( k ) => { await page.evaluate( ( k ) => __app.cockpit.viewer.pass( k ), k ); await page.waitForTimeout( 1600 ); };
	const at = ( u, v ) => page.evaluate( ( [ u, v ] ) => __vc.at( u, v ), [ u, v ] );
	const clickAt = async ( u, v ) => { const [ x, y ] = await at( u, v ); await page.mouse.move( x, y ); await page.waitForTimeout( 80 ); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout( 150 ); };

	// one case: pass k, click the picture at ( u, v ), read the state, reset it, run the source's own click there, read it again
	async function caseClick( k, u, v, read, reset, relocate = null ) {

		await pass( k );
		await page.evaluate( reset );
		const s0 = await page.evaluate( read ), p0 = await page.evaluate( () => __vc.pose() );
		await clickAt( u, v );
		const s1 = await page.evaluate( read ), p1 = await page.evaluate( () => __vc.pose() );
		await page.evaluate( reset );
		if ( relocate ) { await page.waitForTimeout( 1200 ); ( { u, v } = await page.evaluate( relocate ) ); }
		await page.evaluate( ( [ k, u, v ] ) => __vc.original( k, u, v ), [ k, u, v ] );
		const s2 = await page.evaluate( read );
		ok( JSON.stringify( s1 ) !== JSON.stringify( s0 ), `${ k }: a click on the picture changes the state ( ${ JSON.stringify( s0 ) } -> ${ JSON.stringify( s1 ) } )` );
		ok( JSON.stringify( s1 ) === JSON.stringify( s2 ), `${ k }: the same as the source's own click ( ${ JSON.stringify( s2 ) } )` );
		ok( p1.zoom === null && JSON.stringify( p1.eye ) === JSON.stringify( p0.eye ), `${ k }: no camera zoom ( ${ p1.zoom }, eye ${ p1.eye } )` );

	}

	// NAV: a marker on the plot selects its planet ( the App's selection too )
	await pass( 'nav' );
	const mark = await page.evaluate( () => {

		const n = __app.cockpit.screens.nav;
		for ( let v = 0.2; v <= 0.8; v += 0.01 ) for ( let u = 0.05; u <= 0.95; u += 0.005 ) { const b = n.bodyAt( u, v, { px: 1 } ); if ( b && b.name && b.kind !== 'star' ) return { u, v, name: b.name }; }
		return null;

	} );
	ok( !! mark, `nav: a marker to click ( ${ mark && mark.name } )` );
	if ( mark ) await caseClick( 'nav', mark.u, mark.v, () => ( { sel: __app.cockpit.screens.nav.selected, card: __app._cardName || null } ), () => { __app.cockpit.screens.nav.setSelected( null ); __app.selectByName( null ); },
		new Function( `const n = __app.cockpit.screens.nav; for ( let v = 0.1; v <= 0.9; v += 0.005 ) for ( let u = 0.02; u <= 0.98; u += 0.003 ) { const b = n.bodyAt( u, v, { px: 1 } ); if ( b && b.name === ${ JSON.stringify( mark ? mark.name : '' ) } ) return { u, v }; } return { u: - 1, v: - 1 };` ) );

	// a crew station: the survey's scan pane, its second filter button
	const fb = await page.evaluate( () => { const s = __app.cockpit.screens.crew_survey_scan, b = s.button( 'f:world' ); return { u: ( b.x + b.w / 2 ) / s.width, v: ( b.y + b.h / 2 ) / s.height }; } );
	await caseClick( 'crew_survey_scan', fb.u, fb.v, () => __app.cockpit.screens.crew_survey_scan.model.filter, () => __app.cockpit.screens.crew_survey_scan.model.setFilter( 'all' ) );

	// the holo browser: its second tab
	await pass( 'web_pane' );
	const tb = await page.evaluate( () => { const s = __app.cockpit.screens.web_pane, h = s.chromeHits.find( ( x ) => x.key && x.key.startsWith( 'tab:' ) && x.x > 100 ); return h && { u: ( h.x + h.w / 2 ) / s.width, v: ( h.y + h.h / 2 ) / s.height }; } );
	ok( !! tb, 'web_pane: a second tab to click' );
	if ( tb ) await caseClick( 'web_pane', tb.u, tb.v, () => __app.cockpit.screens.web_pane.cur, () => __app.cockpit.screens.web_pane.selectTab( 0 ) );

	// a science pane: the spectrum's UV band
	const sb = await page.evaluate( () => { const s = __app.cockpit.screens.sci_spectrum, b = s.buttons.find( ( x ) => x.id === 'band:UV' ); return { u: ( b.x + b.w / 2 ) / s.width, v: ( b.y + b.h / 2 ) / s.height }; } );
	await caseClick( 'sci_spectrum', sb.u, sb.v, () => __app.cockpit.screens.sci_spectrum.band, () => __app.cockpit.screens.sci_spectrum.setBand( 'VIS' ) );

	// hover: the source's own highlight and the hand cursor, on the spectrum's X-RAY band and the survey's FORK filter
	const hb = await page.evaluate( () => { const s = __app.cockpit.screens.sci_spectrum, b = s.buttons.find( ( x ) => x.id === 'band:XRAY' ); return { u: ( b.x + b.w / 2 ) / s.width, v: ( b.y + b.h / 2 ) / s.height }; } );
	let [ x, y ] = await at( hb.u, hb.v );
	await page.mouse.move( x, y ); await page.waitForTimeout( 900 );
	ok( await page.evaluate( () => __app.cockpit.screens.sci_spectrum.hoverBtn === 'band:XRAY' ), 'sci_spectrum: hover on the picture lights the button under it' );
	ok( await page.evaluate( () => document.querySelector( 'canvas' ).style.cursor === 'pointer' ), 'hover on the picture shows the hand' );
	await shoot( page, 'hover_spectrum' );
	await pass( 'crew_survey_scan' );
	const hf = await page.evaluate( () => { const s = __app.cockpit.screens.crew_survey_scan, b = s.button( 'f:fork' ); return { u: ( b.x + b.w / 2 ) / s.width, v: ( b.y + b.h / 2 ) / s.height }; } );
	[ x, y ] = await at( hf.u, hf.v );
	await page.mouse.move( x, y ); await page.waitForTimeout( 1200 );
	ok( await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.hoverId === 'btn:f:fork' ), 'crew_survey_scan: hover lights the FORK filter' );
	await shoot( page, 'hover_survey' );

	// the wheel over the picture: the NAV plot zooms, as over the screen itself
	await pass( 'nav' );
	[ x, y ] = await at( 0.5, 0.5 );
	await page.mouse.move( x, y );
	const r0 = await page.evaluate( () => __app.cockpit.screens.nav.rOutT );
	await page.mouse.wheel( 0, 200 ); await page.waitForTimeout( 200 );
	const r1 = await page.evaluate( () => __app.cockpit.screens.nav.rOutT );
	ok( r1 !== r0, `nav: the wheel on the picture zooms the plot ( ${ r0 } -> ${ r1 } )` );
	ok( await page.evaluate( () => __app.cockpit.zoomName === null ), 'nav: still no camera zoom' );
	await page.mouse.move( ...( await at( - 0.02, 0.5 ) ) );
	const r2 = await page.evaluate( () => __app.cockpit.screens.nav.rOutT );
	await page.mouse.wheel( 0, 200 ); await page.waitForTimeout( 200 );
	ok( await page.evaluate( ( r2 ) => __app.cockpit.screens.nav.rOutT === r2, r2 ), 'nav: the wheel on the scrim does nothing' );

	// typing: the survey takes 1 .. 4 for its filters while its picture is in use ( clicked, the pointer on it ), and not before
	await pass( 'crew_survey_scan' );
	await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.setFilter( 'all' ) );
	[ x, y ] = await at( 0.3, 0.5 ); await page.mouse.move( x, y ); await page.waitForTimeout( 100 );
	// ( a real Digit3 here would reach the App, whose 3 is the chase view: the gate itself is asked )
	await page.evaluate( () => __app.cockpit.viewer._keydown( { key: '3', code: 'Digit3', target: document.body, repeat: false, preventDefault() {}, stopImmediatePropagation() {} } ) );
	ok( await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.filter === 'all' ), 'crew_survey_scan: no keys before the picture is clicked' );
	await clickAt( 0.3, 0.5 );
	ok( await page.evaluate( () => __app.cockpit.viewer.focus ), 'a click on the picture makes it the screen in use' );
	await page.keyboard.press( 'Digit3' ); await page.waitForTimeout( 100 );
	ok( await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.filter === 'fork' && __app.mode === 'cockpit' ), 'crew_survey_scan: Digit3 on the picture in use picks the third filter ( and the App never saw it )' );
	await page.mouse.move( 20, 20 ); await page.waitForTimeout( 100 );
	ok( await page.evaluate( () => ! __app.cockpit.viewer.focus ), 'the pointer off the picture lets it go' );
	await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.setFilter( 'all' ) );
	await page.evaluate( () => __app.cockpit.viewer._keydown( { key: '3', code: 'Digit3', target: document.body, repeat: false, preventDefault() {}, stopImmediatePropagation() {} } ) );
	ok( await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.filter === 'all' ), 'crew_survey_scan: no keys once let go' );

	// typing into the holo browser: its address bar, from the picture
	await pass( 'web_pane' );
	const ab = await page.evaluate( () => { const s = __app.cockpit.screens.web_pane, h = s.chromeHits.find( ( x ) => x.key === 'addr' ) || s.chromeHits.find( ( x ) => x.tip && /address/i.test( x.tip ) ); return h && { u: ( h.x + h.w / 2 ) / s.width, v: ( h.y + h.h / 2 ) / s.height }; } );
	ok( !! ab, 'web_pane: an address bar to click' );
	if ( ab ) {

		await clickAt( ab.u, ab.v );
		ok( await page.evaluate( () => __app.cockpit.screens.web_pane.addr.focus ), 'web_pane: a click on the address bar in the picture focuses it' );
		await page.keyboard.type( 'xyz' ); await page.waitForTimeout( 200 );
		ok( await page.evaluate( () => /xyz$/.test( __app.cockpit.screens.web_pane.addr.text ) ), `web_pane: typed into the address bar ( ${ await page.evaluate( () => __app.cockpit.screens.web_pane.addr.text ) } )` );
		await page.mouse.move( ...( await at( ab.u, ab.v ) ) ); await page.waitForTimeout( 900 );
		await shoot( page, 'hover_browser_typing' );
		await page.keyboard.press( 'Escape' ); await page.waitForTimeout( 100 );
		ok( await page.evaluate( () => ! __app.cockpit.viewer.focus && __app.cockpit.station === 'helm' && ! __app.cockpit.walking ), 'Esc lets the picture go and nothing else ( still seated at the helm )' );
		// focus is kept only on the picture itself: onto the scrim round it lets it go, and so does a drag off it
		await clickAt( ab.u, ab.v );
		ok( await page.evaluate( () => __app.cockpit.viewer.focus ), 'web_pane: in use again after a click' );
		await page.mouse.move( ...( await at( - 0.025, 0.5 ) ) ); await page.waitForTimeout( 100 );
		ok( await page.evaluate( () => { const c = __app.cockpit, h = c._pick( ...__vc.at( - 0.025, 0.5 ), innerWidth, innerHeight ); return !! ( h && h.scrim ); } ), 'the pointer is on the scrim' );
		ok( await page.evaluate( () => ! __app.cockpit.viewer.focus ), 'onto the scrim: the picture is let go' );
		await clickAt( ab.u, ab.v );
		await page.mouse.down(); await page.mouse.move( 20, 20, { steps: 6 } ); await page.waitForTimeout( 100 );
		ok( await page.evaluate( () => ! __app.cockpit.viewer.focus ), 'a drag off the picture lets it go ( while dragging )' );
		await page.mouse.up(); await page.waitForTimeout( 100 );
		ok( await page.evaluate( () => ! __app.cockpit.viewer.focus ), 'and it stays let go on release' );
		await page.evaluate( () => { __app.cockpit.screens.web_pane.addr.focus = false; } );

		// the wheel refreshes the source's hover at its own u, v first ( the browser scrolls what is under its hover )
		await page.evaluate( () => { const c = __app.cockpit; c.yawT = c.yaw = 0; c.pitchT = c.pitch = 0; } ); await page.waitForTimeout( 400 ); // the drag turned the head
		await page.mouse.move( ...( await at( 0.5, 0.6 ) ) ); await page.waitForTimeout( 100 );
		await page.evaluate( () => { __app.cockpit.screens.web_pane.hoverAt = null; } );
		await page.mouse.wheel( 0, 120 ); await page.waitForTimeout( 100 );
		ok( await page.evaluate( () => { const h = __app.cockpit.screens.web_pane.hoverAt; const s = __app.cockpit.screens.web_pane; return !! h && Math.abs( h[ 1 ] / h[ 0 ] / ( 1.2 * s.height / s.width ) - 1 ) < 0.05; } /* the layout's px: u 0.5, v 0.6 */ ), 'web_pane: the wheel on the picture hovers at its own u, v first' );

	}

	// touch: a tap on the spectrum's IR band
	await pass( 'sci_spectrum' );
	await page.evaluate( () => __app.cockpit.screens.sci_spectrum.setBand( 'VIS' ) );
	const ib = await page.evaluate( () => { const s = __app.cockpit.screens.sci_spectrum, b = s.buttons.find( ( x ) => x.id === 'band:IR' ); return { u: ( b.x + b.w / 2 ) / s.width, v: ( b.y + b.h / 2 ) / s.height }; } );
	[ x, y ] = await at( ib.u, ib.v );
	await page.evaluate( ( [ x, y ] ) => {

		const c = document.querySelector( 'canvas' ), o = { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1, bubbles: true };
		c.dispatchEvent( new PointerEvent( 'pointerdown', o ) ); c.dispatchEvent( new PointerEvent( 'pointerup', { ...o, buttons: 0 } ) );

	}, [ x, y ] );
	await page.waitForTimeout( 150 );
	ok( await page.evaluate( () => __app.cockpit.screens.sci_spectrum.band === 'IR' && __app.cockpit.zoomName === null ), 'sci_spectrum: a touch tap on the picture picks the band, no zoom' );

	// the tabs win: the helm's CLEAR tab still clears ( then pass again for the walk )
	ok( await page.evaluate( () => { const c = __app.cockpit, t = c.viewer.tabs.__clear; return !! t; } ), 'the CLEAR tab is there' );

	// on foot: walk up to the picture, the prompt says Use main viewer, and E clicks it at the centre dot
	await pass( 'crew_survey_scan' );
	await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.setFilter( 'all' ) );
	await page.evaluate( () => __app.setWalking( true ) );
	await page.waitForTimeout( 600 );
	// stand in the aisle behind the seat, facing the picture square on: the centre dot on the survey's WORLD filter button
	const target = () => {

		const c = __app.cockpit, V = c.viewer, s = c.screens.crew_survey_scan, b = s.button( 'f:world' ), S = V.screen.scale;
		const u = ( b.x + b.w / 2 ) / s.width, v = ( b.y + b.h / 2 ) / s.height;
		const p = V.box.center.clone(); p.x += ( u - 0.5 ) * S.x; p.y += ( 0.5 - v ) * S.y;
		return p;

	};
	// the feet are hull metres and the eye is eye space: move the feet by the eye's offset from where it should stand ( 1.7 m before the
	// button, clear of the chart table's 2 m ), then turn the head onto the button from where the eye ended up
	await page.evaluate( ( f ) => { const p = eval( f )(), c = __app.cockpit; c.feet.x += p.x - c.eye.x; c.feet.z += p.z + 1.7 - c.eye.z; }, `(${ target })` );
	await page.waitForTimeout( 400 );
	const aim = await page.evaluate( ( f ) => {

		const p = eval( f )(), c = __app.cockpit, d = p.clone().sub( c.eye );
		c.walkYaw = Math.atan2( - d.x, - d.z );
		c.walkPitch = Math.atan2( d.y, Math.hypot( d.x, d.z ) );
		return { feet: c.feet.toArray() };

	}, `(${ target })` );
	await page.waitForTimeout( 400 );
	const tgt = await page.evaluate( () => __app._interactTarget() );
	ok( !! tgt && tgt.text === 'Use main viewer', `on foot: the prompt names the picture ( ${ JSON.stringify( tgt ) }, feet ${ aim.feet.map( ( v ) => v.toFixed( 2 ) ) } )` );
	await page.keyboard.press( 'KeyE' );
	await page.waitForTimeout( 200 );
	ok( await page.evaluate( () => __app.cockpit.screens.crew_survey_scan.model.filter === 'world' ), 'on foot: E on the picture presses the button at the centre dot' );
	await shoot( page, 'walk_prompt' );

	// a science pane on foot: E works the band under the dot and the picture is in use; the next E still works the dot ( the next
	// band ), not the science pad's own E ( HOLD )
	await pass( 'sci_spectrum' );
	await page.evaluate( () => { const s = __app.cockpit.screens.sci_spectrum; s.setBand( 'VIS' ); if ( s.ref ) s.press( { id: 'hold' } ); } );
	const aimBand = async ( id ) => page.evaluate( ( id ) => {

		const c = __app.cockpit, V = c.viewer, s = c.screens.sci_spectrum, b = s.buttons.find( ( x ) => x.id === id ), S = V.screen.scale;
		const p = V.box.center.clone(); p.x += ( ( b.x + b.w / 2 ) / s.width - 0.5 ) * S.x; p.y += ( 0.5 - ( b.y + b.h / 2 ) / s.height ) * S.y;
		const d = p.sub( c.eye );
		c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.atan2( d.y, Math.hypot( d.x, d.z ) );

	}, id );
	await aimBand( 'band:UV' ); await page.waitForTimeout( 400 );
	await page.keyboard.press( 'KeyE' ); await page.waitForTimeout( 200 );
	ok( await page.evaluate( () => __app.cockpit.screens.sci_spectrum.band === 'UV' && __app.cockpit.viewer.focus ), 'on foot: E on the spectrum picture picks UV, the picture in use' );
	await aimBand( 'band:IR' ); await page.waitForTimeout( 400 );
	await page.keyboard.press( 'KeyE' ); await page.waitForTimeout( 200 );
	ok( await page.evaluate( () => { const s = __app.cockpit.screens.sci_spectrum; return s.band === 'IR' && ! s.ref; } ), `on foot: the next E works the control at the dot ( IR ), not the pad's HOLD ( band ${ await page.evaluate( () => __app.cockpit.screens.sci_spectrum.band ) } )` );

} finally {

	await browser.close();
	await server.close();

}

console.log( fails ? `${ fails } failed` : 'all passed' );
process.exit( fails ? 1 : 0 );
