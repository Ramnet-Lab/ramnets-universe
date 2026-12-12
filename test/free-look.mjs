// Free look, the orbit camera outside the ship, through the running app ( Vite + headless Chrome with WebGPU ):
//   node test/free-look.mjs          the checks: the Free look button and I from the chase view and the cockpit, a real mouse drag that
//                                    orbits all the way round the hull ( every side, the top and the underside ) without entering it,
//                                    the wheel zoom, the way back to the view it came from, and the dock's Orbit nav switch bringing
//                                    its navball up with the interface hidden
//   node test/free-look.mjs shots    four orbit angles ( top, underside, rear engines, bow ) at 1440x900, written to
//                                    $SHOT_DIR/ramnets_orbit_<name>.png ( /tmp by default )
// TEST_PORT picks the dev server's port.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5231 );
const SHOTS = process.argv.includes( 'shots' );
const OUT = process.env.SHOT_DIR || '/tmp';
// the Asterline's hull box in hull metres ( ShipCamera HULL_BOX ): the camera must never be inside it
const BOX = { min: [ - 13.9, - 1.5, - 9 ], max: [ 13.9, 2.6, 24.6 ] };

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const checks = [];
const check = ( name, pass, detail ) => { checks.push( { name, pass: !! pass, detail } ); console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ detail ? `: ${ detail }` : '' }` ); };

async function open( mode, { width = 1440, height = 900, touch = false } = {} ) {

	const ctx = await browser.newContext( { viewport: { width, height }, hasTouch: touch } );
	const page = await ctx.newPage();
	if ( touch ) await page.addInitScript( () => { const m = window.matchMedia.bind( window ); window.matchMedia = ( q ) => q === '(pointer: coarse)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : m( q ); } ); // a tablet: Input.touch from the first frame
	page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?scale=1&dpr=1&prologue=0&mode=${ mode }` );
	await page.waitForFunction( () => window.__app && window.__app.engine.frame > 60 && window.__app.engine.canvas.style.opacity === '1', null, { timeout: 180000 } );
	// a quiet spot facing the hole, the hull's own constants reachable from the page
	await page.evaluate( async () => {

		window.__S = ( await import( '/src/ship/Ship.js' ) ).SHIP_SCALE;
		window.__C = ( await import( '/src/ship/ShipGeometry.js' ) ).CENTER_OFFSET;
		const s = __app.ship; s.position.set( 0, 4, 40 ); s.lookAt( new s.position.constructor( 0, 0, 0 ) ); __app.shipCamera.snapNext = true;

	} );
	return page;

}

// frames of the app's own loop
const frames = ( page, n ) => page.evaluate( ( n ) => new Promise( ( ok ) => { const f0 = __app.engine.frame; const t = () => __app.engine.frame >= f0 + n ? ok() : requestAnimationFrame( t ); t(); } ), n );

// the camera in hull metres ( forward - Z ), the ship's forward, the free look state and the interface's
const state = ( page ) => page.evaluate( () => {

	const a = __app, cam = a.camera, s = a.ship, V = cam.position.constructor;
	const q = s.quaternion.clone().invert();
	const o = s.centerOffset || __C;
	const p = cam.position.clone().sub( s.position ).applyQuaternion( q ).multiplyScalar( 1 / __S ).sub( o );
	return { p: p.toArray(), shipF: new V( 0, 0, - 1 ).applyQuaternion( s.quaternion ).toArray(), free: a.shipCamera.free.on, blend: a.shipCamera.free.blend, mode: a.mode,
		pressed: document.querySelector( '.dock [data-a=orbitcam]' ).getAttribute( 'aria-pressed' ), shown: ! document.querySelector( '.dock [data-a=orbitcam]' ).hidden,
		name: document.querySelector( '[data-modename]' ).textContent, keys: document.querySelector( '[data-hotkeys]' ).innerText };

} );
const deg = ( a, b ) => Math.acos( Math.min( 1, Math.max( - 1, a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ] ) ) ) * 180 / Math.PI;
// how far inside the hull box a point is ( negative: outside )
const inside = ( p ) => Math.min( ...[ 0, 1, 2 ].map( ( i ) => Math.min( p[ i ] - BOX.min[ i ], BOX.max[ i ] - p[ i ] ) ) );
const centre = [ 0, 1, 2 ].map( ( i ) => ( BOX.min[ i ] + BOX.max[ i ] ) / 2 );

// the hull box's eight corners projected through the camera: the largest | NDC x | and | NDC y |, and whether all are in front
const extent = ( page ) => page.evaluate( ( B ) => {

	const a = __app, cam = a.camera, s = a.ship, V = cam.position.constructor, o = s.centerOffset || __C;
	cam.updateMatrixWorld(); cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
	let x = 0, y = 0, front = true;
	for ( let i = 0; i < 8; i ++ ) {

		const v = new V( i & 1 ? B.max[ 0 ] : B.min[ 0 ], i & 2 ? B.max[ 1 ] : B.min[ 1 ], i & 4 ? B.max[ 2 ] : B.min[ 2 ] ).add( o ).multiplyScalar( __S ).applyQuaternion( s.quaternion ).add( s.position );
		const d = v.clone().applyMatrix4( cam.matrixWorldInverse );
		if ( d.z >= 0 ) front = false;
		v.project( cam );
		x = Math.max( x, Math.abs( v.x ) ); y = Math.max( y, Math.abs( v.y ) );

	}

	return { x, y, front };

}, BOX );

// a real mouse drag over the canvas in steps, sampling the camera as it goes
async function drag( page, dx, dy, samples ) {

	const x0 = 720, y0 = 450, n = 12;
	await page.mouse.move( x0, y0 );
	await page.mouse.down();
	for ( let i = 1; i <= n; i ++ ) {

		await page.mouse.move( x0 + dx * i / n, y0 + dy * i / n );
		await frames( page, 2 );
		samples.push( ( await state( page ) ).p );

	}

	await page.mouse.up();
	for ( let i = 0; i < 6; i ++ ) { await frames( page, 3 ); samples.push( ( await state( page ) ).p ); }

}

try {

	if ( SHOTS ) {

		const page = await open( 'chase' );
		await page.click( '[data-a=orbitcam]:visible' );
		await frames( page, 30 );
		for ( const [ name, yaw, pitch ] of [ [ 'top', 0.5, 1.35 ], [ 'underside', 2.4, - 1.3 ], [ 'rear', 0.35, 0.18 ], [ 'bow', Math.PI - 0.5, 0.25 ] ] ) {

			await page.evaluate( ( [ yaw, pitch ] ) => { const f = __app.shipCamera.free; f.yaw = yaw; f.pitch = pitch; f.r = 0; }, [ yaw, pitch ] ); // r 0: as close as free look allows, the whole hull in frame
			await page.mouse.move( 720, 450 );
			await page.waitForTimeout( 2500 );
			const path = `${ OUT }/ramnets_orbit_${ name }.png`;
			await page.screenshot( { path, timeout: 180000 } );
			console.log( 'wrote', path );

		}

		await page.context().close();

	} else {

		// 1. chase: the Free look button shows, enters free look and the legend says how to orbit
		let page = await open( 'chase' );
		await frames( page, 10 );
		const s0 = await state( page );
		check( 'the Free look button shows in the chase view', s0.shown && s0.pressed === 'false' );
		check( 'the chase legend lists the orbit camera', /Free look: orbit/.test( s0.keys ) );
		await page.click( '[data-a=orbitcam]:visible' );
		await frames( page, 40 );
		const s1 = await state( page );
		check( 'the Free look button turns free look on', s1.free && s1.pressed === 'true' && s1.name === 'Free look', `free ${ s1.free }, pressed ${ s1.pressed }, mode name ${ s1.name }` );
		check( 'the free look legend says drag to orbit', /Orbit the ship/.test( s1.keys ) );
		check( 'the cursor stays free for dragging', ! await page.evaluate( () => !! document.pointerLockElement ) );

		// 2. a real drag right, again and again: the camera goes all the way round the hull and never inside it
		const ring = [];
		for ( let i = 0; i < 5; i ++ ) await drag( page, 320, 0, ring );
		const az = new Set( ring.map( ( p ) => Math.floor( ( Math.atan2( p[ 0 ] - centre[ 0 ], p[ 2 ] - centre[ 2 ] ) + Math.PI ) / ( Math.PI / 4 ) ) % 8 ) );
		check( 'a drag orbits all the way round the ship', az.size === 8, `${ az.size } of 8 octants visited` );
		const worst = Math.max( ...ring.map( inside ) );
		check( 'the orbit stays outside the hull', worst < 0, `deepest ${ worst.toFixed( 2 ) } m inside the box ( negative: outside )` );
		const s2 = await state( page );
		check( 'orbiting leaves the ship unturned', deg( s0.shipF, s2.shipF ) < 0.1, `${ deg( s0.shipF, s2.shipF ).toFixed( 3 ) } deg` );

		// 3. drag down and up: over the top and under the keel
		const vert = [];
		await drag( page, 0, 400, vert );
		const top = Math.max( ...vert.map( ( p ) => ( p[ 1 ] - centre[ 1 ] ) / Math.hypot( p[ 0 ] - centre[ 0 ], p[ 1 ] - centre[ 1 ], p[ 2 ] - centre[ 2 ] ) ) );
		await drag( page, 0, - 800, vert );
		const low = Math.min( ...vert.map( ( p ) => ( p[ 1 ] - centre[ 1 ] ) / Math.hypot( p[ 0 ] - centre[ 0 ], p[ 1 ] - centre[ 1 ], p[ 2 ] - centre[ 2 ] ) ) );
		check( 'a vertical drag looks down on the top and up at the underside', top > 0.95 && low < - 0.95, `elevation sine ${ top.toFixed( 2 ) } .. ${ low.toFixed( 2 ) }` );
		const worstV = Math.max( ...vert.map( inside ) );
		check( 'over the top and under the keel the camera stays outside the hull', worstV < 0, `deepest ${ worstV.toFixed( 2 ) } m` );

		// 4. the wheel zooms out and back in
		const dist = async () => { const p = ( await state( page ) ).p; return Math.hypot( p[ 0 ] - centre[ 0 ], p[ 1 ] - centre[ 1 ], p[ 2 ] - centre[ 2 ] ); };
		await page.mouse.move( 720, 450 );
		const d0 = await dist();
		for ( let i = 0; i < 4; i ++ ) { await page.mouse.wheel( 0, 100 ); await frames( page, 2 ); }
		await frames( page, 30 );
		const d1 = await dist();
		for ( let i = 0; i < 12; i ++ ) { await page.mouse.wheel( 0, - 100 ); await frames( page, 2 ); }
		await frames( page, 30 );
		const d2 = await dist();
		check( 'the wheel zooms out and in, never into the hull', d1 > d0 * 1.3 && d2 < d1 * 0.6 && inside( ( await state( page ) ).p ) < 0, `${ d0.toFixed( 1 ) } -> ${ d1.toFixed( 1 ) } -> ${ d2.toFixed( 1 ) } m` );

		// 4b. at the nearest zoom, from the top, the underside, the stern, the bow and the beam, the whole hull box stays on screen
		const fits = [];
		for ( const [ yaw, pitch ] of [ [ 0, 1.5 ], [ 0, - 1.5 ], [ 0, 0.2 ], [ Math.PI, 0.2 ], [ Math.PI / 2, 0 ], [ 2.3, 0.9 ] ] ) {

			await page.evaluate( ( [ yaw, pitch ] ) => { const f = __app.shipCamera.free; f.yaw = yaw; f.pitch = pitch; f.r = 0; f.cyaw = yaw; f.cpitch = pitch; f.cr = 0; }, [ yaw, pitch ] );
			await frames( page, 20 );
			const e = await extent( page );
			fits.push( `${ yaw.toFixed( 1 ) }/${ pitch.toFixed( 1 ) }: ${ e.x.toFixed( 2 ) }, ${ e.y.toFixed( 2 ) }${ e.front ? '' : ' behind' }` );
			e.ok = e.front && e.x <= 1 && e.y <= 1;
			fits.ok = ( fits.ok ?? true ) && e.ok;

		}

		check( 'at the nearest zoom the whole hull stays on screen from every side', fits.ok, fits.join( '; ' ) );
		// 5a. the wheel belongs to free look: an embedding page does not scroll with it
		const prevented = await page.evaluate( () => { const e = new WheelEvent( 'wheel', { deltaY: 100, bubbles: true, cancelable: true } ); __app.engine.canvas.dispatchEvent( e ); return e.defaultPrevented; } );
		check( 'the wheel in free look does not scroll the page', prevented );

		// 5. I leaves it, back to the chase seat
		await page.keyboard.press( 'i' );
		await page.waitForFunction( () => __app.shipCamera.free.blend === 0, null, { timeout: 20000 } ).catch( () => {} ); // eased back to the chase seat
		const s3 = await state( page );
		check( 'I leaves free look for the chase view', ! s3.free && s3.blend === 0 && s3.mode === 'chase' && s3.pressed === 'false' && s3.name === 'Chase', `free ${ s3.free }, blend ${ s3.blend.toFixed( 3 ) }, ${ s3.mode }, ${ s3.name }` );
		await page.keyboard.press( 'f' );
		await frames( page, 5 );
		check( 'F in the chase view still enters it', ( await state( page ) ).free );
		await page.keyboard.press( 'Escape' );
		await frames( page, 5 );
		check( 'Esc leaves it', ! ( await state( page ) ).free );
		await page.context().close();

		// 6. the cockpit: I goes outside with the ship's heading kept, Esc comes back to the seat; the button does the same
		page = await open( 'cockpit' );
		await frames( page, 20 );
		const c0 = await state( page );
		check( 'the Free look button shows in the cockpit', c0.shown && /Free look: orbit/.test( c0.keys ) );
		await page.keyboard.press( 'i' );
		await frames( page, 40 );
		const c1 = await state( page );
		check( 'I in the cockpit goes outside to the orbit camera', c1.free && c1.mode === 'chase' && c1.name === 'Free look' && inside( c1.p ) < 0, `free ${ c1.free }, ${ c1.mode }, ${ c1.name }` );
		check( 'going outside leaves the ship unturned', deg( c0.shipF, c1.shipF ) < 0.1, `${ deg( c0.shipF, c1.shipF ).toFixed( 3 ) } deg` );
		check( 'the cockpit\'s orbit legend leads back to the cockpit', /Back to the cockpit/.test( c1.keys ) );
		const back = [];
		await drag( page, 300, 120, back );
		check( 'a drag orbits from there too', Math.max( ...back.map( inside ) ) < 0 && deg( c0.shipF, ( await state( page ) ).shipF ) < 0.1 );
		await page.keyboard.press( 'Escape' );
		await frames( page, 20 );
		const c2 = await state( page );
		check( 'Esc goes back to the cockpit', ! c2.free && c2.mode === 'cockpit' && c2.name === 'Cockpit', `free ${ c2.free }, ${ c2.mode }, ${ c2.name }` );
		check( 'coming back leaves the ship unturned', deg( c0.shipF, c2.shipF ) < 0.1, `${ deg( c0.shipF, c2.shipF ).toFixed( 3 ) } deg` );
		await page.click( '[data-a=orbitcam]:visible' );
		await frames( page, 20 );
		const c3 = await state( page );
		await page.click( '[data-a=orbitcam]:visible' );
		await frames( page, 20 );
		const c4 = await state( page );
		check( 'the Free look button goes out of the cockpit and back', c3.free && c3.mode === 'chase' && ! c4.free && c4.mode === 'cockpit', `${ c3.mode } ${ c3.free } -> ${ c4.mode } ${ c4.free }` );
		// F leaves it for the cockpit and is spent there: the pilot stays seated
		await page.keyboard.press( 'i' );
		await frames( page, 10 );
		await page.keyboard.press( 'f' );
		await frames( page, 20 );
		const c6 = await page.evaluate( () => ( { mode: __app.mode, free: __app.shipCamera.free.on, walking: !! __app.cockpit.walking } ) );
		check( 'F from the cockpit\'s free look goes back to the seat without standing up', c6.mode === 'cockpit' && ! c6.free && ! c6.walking, JSON.stringify( c6 ) );
		// 2 from there leaves for the chase seat ( the mode is already chase underneath )
		await page.keyboard.press( 'i' );
		await frames( page, 10 );
		await page.keyboard.press( '2' );
		await frames( page, 10 );
		const c7 = await state( page );
		check( '2 from the cockpit\'s free look leaves it for the chase view', ! c7.free && c7.mode === 'chase' && c7.name === 'Chase', `free ${ c7.free }, ${ c7.mode }, ${ c7.name }` );
		await page.keyboard.press( '1' );
		await frames( page, 10 );
		// a view picked by hand from the orbit camera stays picked
		await page.keyboard.press( 'i' );
		await frames( page, 10 );
		await page.keyboard.press( '3' );
		await frames( page, 10 );
		const c5 = await state( page );
		check( 'a view key leaves free look for that view', ! c5.free && c5.mode === 'explore' && ! c5.shown, `${ c5.mode }, button shown ${ c5.shown }` );
		await page.context().close();

		// 7. the dock's Orbit nav switch with the interface hidden ( the ship views' default ): pressing it brings the navball up, lit;
		// pressed again, with the instruments showing, it switches them off
		page = await open( 'chase' );
		await frames( page, 20 );
		const nav = () => page.evaluate( () => {

			const h = document.querySelector( '.navhud' ), b = document.querySelector( '[data-a=orbitnav]' ), r = h.getBoundingClientRect(), cs = getComputedStyle( h );
			return { on: __app.nav.enabled, hidden: __app.ui.hidden, pressed: b.getAttribute( 'aria-pressed' ), ball: ! h.hidden && cs.visibility === 'visible' && r.width > 20 && getComputedStyle( h.closest( '.layer' ) ).opacity === '1', bg: getComputedStyle( b ).backgroundColor };

		} );
		await page.evaluate( () => __app.ui.setHidden( true ) );
		await frames( page, 30 );
		const n0 = await nav();
		check( 'with the interface hidden the navball is out of sight and Orbit nav reads as off', n0.hidden && ! n0.ball && n0.pressed === 'false', JSON.stringify( n0 ) );
		await page.click( '[data-a=orbitnav]' );
		await frames( page, 30 );
		await page.waitForTimeout( 400 ); // the layer's fade
		const n1 = await nav();
		check( 'pressing Orbit nav shows the navball', n1.on && ! n1.hidden && n1.ball && n1.pressed === 'true', JSON.stringify( n1 ) );
		check( 'Orbit nav lights up while it shows', n1.bg !== n0.bg, `${ n0.bg } -> ${ n1.bg }` );
		await page.click( '[data-a=orbitnav]' );
		await frames( page, 30 );
		const n2 = await nav();
		check( 'pressing it again switches the instruments off', ! n2.on && ! n2.ball && n2.bg === n0.bg && n2.pressed === 'false', JSON.stringify( n2 ) );
		await page.click( '[data-a=orbitnav]' );
		await frames( page, 30 );
		check( 'and on again', ( await nav() ).ball );
		await page.evaluate( () => __app.ui.setHidden( true ) );
		await frames( page, 5 );
		const n3 = await nav();
		await page.evaluate( () => __app.ui.setHidden( false ) );
		await frames( page, 5 );
		check( 'Orbit nav reads as off while H hides the interface, and on again when it shows', n3.pressed === 'false' && ( await nav() ).pressed === 'true', JSON.stringify( n3 ) );
		// the map open: a Free look press would be dropped, so the button is off
		await page.keyboard.press( 'y' );
		await frames( page, 10 );
		const dis = await page.evaluate( () => ( { map: __app.nav.map.active, dis: [ ...document.querySelectorAll( '[data-a=orbitcam]' ) ].every( ( b ) => b.disabled ) } ) );
		await page.keyboard.press( 'y' );
		await frames( page, 10 );
		check( 'the Free look button is disabled while the map is open, and back after', dis.map && dis.dis && await page.evaluate( () => [ ...document.querySelectorAll( '[data-a=orbitcam]' ) ].every( ( b ) => ! b.disabled ) ), JSON.stringify( dis ) );
		// with the interface up the Free look button sits above the views, clear of the hold buttons, and works there too
		const fb = await page.evaluate( () => { const b = [ ...document.querySelectorAll( '[data-a=orbitcam]' ) ].find( ( e ) => e.offsetParent && getComputedStyle( e ).display !== 'none' ); const r = b.getBoundingClientRect(); const hs = [ ...document.querySelectorAll( '.nb-hold, .ru-ui .dock .ctlbtn, .thrust .tbtn' ) ].filter( ( e ) => e.offsetParent && e !== b ).map( ( e ) => e.getBoundingClientRect() ); return { row: !! b.closest( '.freerow' ), clash: hs.some( ( h ) => h.left < r.right && h.right > r.left && h.top < r.bottom && h.bottom > r.top ) }; } );
		await page.click( '[data-a=orbitcam]:visible' );
		await frames( page, 10 );
		check( 'with the interface up the Free look button sits above the views, clear of the rest, and works', fb.row && ! fb.clash && ( await state( page ) ).free, JSON.stringify( fb ) );
		await page.context().close();

		// 9. a touch tablet with the interface up: the Free look button clears the thrust column, and a tap on it is free look, not Reverse
		page = await open( 'chase', { width: 1024, height: 768, touch: true } );
		await page.evaluate( () => __app.ui.setHidden( false ) );
		await frames( page, 20 );
		const tb = await page.evaluate( () => {

			const b = [ ...document.querySelectorAll( '[data-a=orbitcam]' ) ].find( ( e ) => e.offsetParent && getComputedStyle( e ).display !== 'none' ), r = b.getBoundingClientRect();
			const hs = [ ...document.querySelectorAll( '.thrust .tbtn, .nb-hold, .ru-ui .dock .ctlbtn, .vrow [data-view]' ) ].filter( ( e ) => e.offsetParent && e !== b ).map( ( e ) => e.getBoundingClientRect() );
			return { touch: document.querySelector( '.ru-ui' ).dataset.touch, thrust: getComputedStyle( document.querySelector( '.thrust' ) ).display, clash: hs.some( ( h ) => h.left < r.right && h.right > r.left && h.top < r.bottom && h.bottom > r.top ) };

		} );
		await page.tap( '[data-a=orbitcam]:visible' );
		await frames( page, 10 );
		const tv = await page.evaluate( () => ( { free: __app.shipCamera.free.on, reverse: __app.input.down( 'KeyS' ) } ) );
		check( 'on a tablet the Free look button clears the thrust buttons and a tap on it is free look', tb.touch === 'on' && tb.thrust === 'flex' && ! tb.clash && tv.free && ! tv.reverse, JSON.stringify( { ...tb, ...tv } ) );
		await page.context().close();

	}

} finally {

	await browser.close();
	await server.close();

}

const failed = checks.filter( ( c ) => ! c.pass ).length;
if ( ! SHOTS ) console.log( `\n${ checks.length - failed } / ${ checks.length } passed` );
process.exit( failed ? 1 : 0 );
