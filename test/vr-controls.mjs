// Drive the real controller and stereo frame loops with the fake headset, from the helm to the lounge.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const port = Number( process.env.TEST_PORT || 5240 );
const mock = await readFile( new URL( './xr/xr-mock.js', import.meta.url ), 'utf8' );
const server = await createServer( { root: fileURLToPath( new URL( '../', import.meta.url ) ), logLevel: 'error',
	server: { host: '127.0.0.1', port, strictPort: true, hmr: false } } );
await server.listen();
let browser;
try {

	browser = await chromium.launch( { channel: 'chrome', headless: true,
		args: [ '--enable-unsafe-webgpu', '--host-resolver-rules=MAP browser.ultronb.com ~NOTFOUND' ] } );
	const page = await browser.newPage( { viewport: { width: 1280, height: 800 } } );
	const errors = [];
	page.on( 'pageerror', ( e ) => errors.push( e.message ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && /TypeError|ReferenceError|InvalidStateError|WebGPU|WGSL|device lost/i.test( m.text() ) ) errors.push( m.text() ); } );
	await page.route( 'https://browser.ultronb.com/**', ( route ) => route.fulfill( { status: 404, contentType: 'application/json', body: '{}' } ) );
	await page.addInitScript( { content: 'window.__xrMockOptions = { eye: [ 640, 640 ] };\n' + mock } );
	await page.goto( `http://127.0.0.1:${ port }/?vr=1&mode=cockpit&prologue=0&noAudio&relay=off` );
	await page.waitForFunction( () => window.__app?.revealed && __app.cockpit?.active && __app.xr.supported.binding, null, { timeout: 120000 } );
	await page.evaluate( () => {

		__app.xr.quality = 'low';
		// Keep B and the trigger down across the session boundary. Neither should fire on entry or release.
		__xrMock.setController( 'right', { buttons: Array.from( { length: 6 }, ( _, i ) => ( { pressed: i === 0 || i === 5 } ) ) } );

	} );
	await page.click( '#vr-enter' );
	await page.waitForFunction( () => __app.xr.active && __xrMock.draws.both >= 3 );
	await page.evaluate( async () => {

		const { Matrix4, Vector3, Quaternion } = await import( '/src/engine/index.js' );
		const { SEAT } = await import( '/src/ship/ShipGeometry.js' );
		const a = __app, c = a.cockpit, m = __xrMock, up = new Vector3( 0, 1, 0 ), ahead = new Vector3( 0, 0, - 1 );
		const frames = ( n = 1 ) => new Promise( ( resolve, reject ) => {

			const timer = setTimeout( () => reject( new Error( 'No headset frame' ) ), 12000 );
			const tick = () => { if ( -- n ) m.session.requestAnimationFrame( tick ); else { clearTimeout( timer ); resolve(); } };
			m.session.requestAnimationFrame( tick );

		} );
		const buttons = ( hand, ...down ) => m.setController( hand, { buttons: Array.from( { length: 6 }, ( _, i ) => ( { pressed: down.includes( i ) } ) ) } );
		const stick = ( hand, x, y ) => m.setController( hand, { axes: [ 0, 0, x, y ] } );
		const head = ( yaw = 0, pitch = 0 ) => m.setHead( [ 0, 1.6, 0 ], new Quaternion().setFromAxisAngle( up, yaw )
			.multiply( new Quaternion().setFromAxisAngle( new Vector3( 1, 0, 0 ), pitch ) ).toArray() );
		const tap = async ( hand, button ) => { buttons( hand, button ); await frames( 2 ); buttons( hand ); await frames( 2 ); };
		const onScreen = ( name, u, v ) => {

			const q = c.quads[ name ];
			return q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );

		};
		const click = async ( hand, target, name, origin = null ) => {

			// Express an authored ship point in the mock's floor space, independently of XR.poseToWorld.
			const yaw = c.walking ? c.walkYaw : c._seatPose().yaw;
			const grip = origin ? origin.clone().sub( c.eye ).applyAxisAngle( up, - yaw )
				: new Vector3( hand === 'right' ? 0.17 : - 0.17, - 0.19, - 0.22 ).applyQuaternion( a.xr.head.quaternion );
			const dir = target.clone().sub( c.eye ).applyAxisAngle( up, - yaw ).sub( grip ).normalize();
			m.setController( hand, { position: [ grip.x, 1.6 + grip.y, grip.z ], orientation: new Quaternion().setFromUnitVectors( ahead, dir ).toArray() } );
			await frames( 2 );
			const h = a.xrControls[ hand ], hit = h.hit;
			if ( ( hit?.id ?? hit?.name ) !== name || ! h.model.dot.visible || ! h.model.grip.visible ) throw new Error( 'Aiming at ' + name + ' hit ' + JSON.stringify( hit ) );
			const count = m.haptics.length;
			await tap( hand, 0 );
			if ( a.xrControls.pointer !== h || m.haptics.length !== count + 1 || m.haptics.at( - 1 ).hand !== hand || m.haptics.at( - 1 ).duration <= 0 ) throw new Error( 'Missing trigger click or haptic pulse at ' + name );

		};
		// Compare the actual menu canvas with its pixel rectangle in each compositor image.
		const menuPixels = async () => {

			const menu = a.xrPanels.slots.menu, ctx = new OffscreenCanvas( 96, 62 ).getContext( '2d', { willReadFrequently: true } );
			const sample = ( image, x, y, w, h ) => {

				ctx.drawImage( image, x, y, w, h, 0, 0, 96, 62 );
				const data = ctx.getImageData( 0, 0, 96, 62 ).data;
				const green = Float32Array.from( { length: data.length / 4 }, ( _, i ) => data[ i * 4 + 1 ] );
				const mean = green.reduce( ( sum, v ) => sum + v, 0 ) / green.length;
				return green.map( ( v ) => v - mean );

			};
			const canvas = menu.screen.canvas, reference = sample( canvas, 0, 0, canvas.width, canvas.height );
			const dot = ( x, y ) => x.reduce( ( sum, value, i ) => sum + value * y[ i ], 0 );
			const eyes = await m.readEyes( 640 ), scores = {};
			for ( const v of a.xr.views ) {

				const img = new Image(); img.src = eyes[ v.eye ]; await img.decode();
				const invRig = c.headQuat.clone().invert(), invEye = v.quaternion.clone().invert(), proj = new Matrix4().fromArray( v.proj );
				const corner = ( u, t ) => onScreen( menu.key, u, t ).sub( c.eye ).applyQuaternion( invRig ).sub( v.position ).applyQuaternion( invEye ).applyMatrix4( proj );
				const top = corner( 0, 0 ), bottom = corner( 1, 1 );
				const seen = sample( img, ( 1 + top.x ) * img.width / 2, ( 1 - top.y ) * img.height / 2, ( bottom.x - top.x ) * img.width / 2, ( top.y - bottom.y ) * img.height / 2 );
				scores[ v.eye ] = dot( reference, seen ) / Math.sqrt( dot( reference, reference ) * dot( seen, seen ) );

			}
			return scores;

		};
		// The starboard aisle and the two real doorways are the walkable route from the helm.
		// Only the left stick moves the walker. Slow down on approach so a long frame cannot overshoot.
		const walkTo = async ( x, z ) => {

			const deadline = performance.now() + 20000;
			for ( ;; ) {

				const d = new Vector3( x - SEAT.x - c.feet.x, 0, z - SEAT.z - c.feet.z );
				if ( d.length() < 0.13 ) break;
				if ( performance.now() > deadline ) throw new Error( 'Cannot reach ' + [ x, z ] + ' from ' + c.feet.toArray() );
				d.multiplyScalar( Math.min( 1, Math.max( 0.4, d.length() ) ) / d.length() ).applyAxisAngle( up, - c.walkYaw );
				stick( 'left', d.x, d.z ); await frames();

			}
			stick( 'left', 0, 0 ); await frames();

		};
		window.vrTest = { frames, buttons, stick, head, tap, click, onScreen, walkTo, menuPixels };
		buttons( 'right' ); await frames( 2 );

	} );
	assert.ok( await page.evaluate( () => ! __app.cockpit.walking && ! __app.cockpit.down && ! __xrMock.haptics.length ) );

	const walk = await page.evaluate( async () => {

		const { frames, stick, tap, head, walkTo, onScreen, buttons } = vrTest, a = __app, c = a.cockpit;
		await tap( 'right', 5 );
		const start = c.feet.clone(); head( - Math.PI / 2 ); stick( 'left', 0, - 0.65 ); await frames( 6 ); stick( 'left', 0, 0 ); await frames();
		const dx = c.feet.x - start.x, dz = c.feet.z - start.z;
		__xrMock.setController( 'right', { orientation: [ Math.SQRT1_2, 0, 0, Math.SQRT1_2 ] } ); // point at the ceiling
		const yaw = c.walkYaw;
		stick( 'right', 1, 0 ); await frames( 3 ); const turned = c.walkYaw - yaw;
		stick( 'right', - 1, 0 ); await frames( 2 ); const held = c.walkYaw - yaw;
		stick( 'right', 0, 0 ); await frames(); stick( 'right', - 1, 0 ); await frames(); stick( 'right', 0, 0 );
		const rearmed = c.walkYaw - yaw;
		head(); await frames(); await walkTo( - 0.92, - 3.2 );
		const gaze = onScreen( 'nav', 240 / 254, 52 / 74 ).sub( c.eye ).normalize();
		head( Math.atan2( - gaze.x, - gaze.z ) - c.walkYaw, Math.asin( gaze.y ) );
		for ( let i = 0; i < 40 && ( a.xrPanels.target?.key !== 'nav' || ! a.xrPanels.slots.prompt.shown ); i ++ ) await frames();
		const prompt = a.xrPanels.target?.text, shown = a.xrPanels.slots.prompt.shown;
		const nav = c.screens.nav, hit = nav.hit;
		let uses = 0;
		nav.hit = function ( ...args ) { uses ++; return hit.apply( this, args ); };
		nav.setScale( 50000, true );
		try { buttons( 'right', 4 ); await frames( 8 ); buttons( 'right' ); await frames( 2 ); }
		finally { nav.hit = hit; }
		const fit = c.walking && nav.rOutT !== 50000;
		head( 0, Math.PI / 2 ); await frames(); await tap( 'right', 4 ); head(); await frames();
		return { dx, dz, turned, held, rearmed, walking: c.walking, station: c.station, prompt, shown, uses, fit };

	} );
	assert.ok( walk.dx > 0.02 && Math.abs( walk.dz ) < 0.001 && ! walk.walking && walk.station === 'helm', JSON.stringify( walk ) );
	assert.ok( Math.abs( walk.turned + Math.PI / 6 ) < 1e-6 && walk.held === walk.turned && Math.abs( walk.rearmed ) < 1e-6, JSON.stringify( walk ) );
	assert.ok( walk.shown && walk.prompt === 'Use Nav' && walk.uses === 1 && walk.fit, JSON.stringify( walk ) );
	console.log( 'PASS headset-relative walking, 30-degree snap with re-arm, and A to sit at the helm' );
	console.log( 'PASS walk up to NAV and hold A on its prompt to fit the plot exactly once' );

	const flight = await page.evaluate( async () => {

		const { frames, stick, buttons, click, onScreen } = vrTest, a = __app;
		const pos = a.ship.position.clone(), q = a.ship.quaternion.clone();
		stick( 'left', 0.36, - 0.7 ); stick( 'right', 0.42, - 0.38 ); buttons( 'left', 1 ); await frames( 8 );
		const flown = { moved: pos.distanceTo( a.ship.position ), turn: q.angleTo( a.ship.quaternion ), throttle: a.thrustCmd.throttle, engine: a.shipControl.engine, boost: a.thrustCmd.afterburner };
		stick( 'left', 0, 0 ); stick( 'right', 0, 0 ); buttons( 'left' ); await frames();
		const nav = a.cockpit.screens.nav;
		nav.setScale( 50000, true );
		await click( 'right', onScreen( 'nav', 240 / 254, 52 / 74 ), 'nav' );
		return { ...flown, fit: nav.rOutT !== 50000 && a.cockpit.zoomName === null };

	} );
	assert.ok( flight.moved > 0 && flight.turn > 1e-5 && flight.throttle > 0 && flight.throttle < 1 && flight.engine > 0 && flight.boost && flight.fit, JSON.stringify( flight ) );
	console.log( 'PASS analog flight and afterburner move and turn the ship, and the right trigger fits NAV in place' );

	const chart = await page.evaluate( async () => {

		const { frames, tap, walkTo, head, click } = vrTest, ht = __app.holoTable;
		await tap( 'right', 5 ); await tap( 'left', 3 ); await walkTo( - 1.3, - 1.5 ); await walkTo( 0, - 1.5 );
		head( Math.PI ); await frames();
		const yaw = ht.view.yawT; await click( 'left', ht.buttonShip( 'rotR', 1 ), 'rotR' );
		head(); await frames();
		return __app.xrControls.run && ht.fired.at( - 1 ) === 'rotR' && ht.view.yawT > yaw;

	} );
	assert.equal( chart, true );
	console.log( 'PASS run toggle and left-trigger rotation of the chart table' );

	const lounge = await page.evaluate( async () => {

		const { frames, tap, walkTo, head, click, onScreen } = vrTest, a = __app, c = a.cockpit;
		for ( const [ x, z ] of [ [ 1.9, - 1.5 ], [ 1.9, 1.4 ], [ 0, 2 ], [ 0, 7.5 ], [ 0, 13 ], [ - 2.85, 13 ], [ - 2.85, 11.8 ] ] ) await walkTo( x, z );
		head( 0, Math.PI / 2 ); await frames(); await tap( 'right', 4 ); head(); await frames( 3 );
		const tv = c.screens.tv_screen, search = tv.hits.find( ( b ) => b.key === 'search' );
		if ( c.walking || c.station !== 'lounge4' || ! search || a.loungeScreen.relay.available ) throw new Error( 'Offline lounge seat or TV strip unavailable: ' + c.station );
		await click( 'right', onScreen( 'tv_screen', ( search.x + search.w / 2 ) / tv.width, ( search.y + search.h / 2 ) / tv.height ), 'tv_screen' );
		return { search: tv.search.focus, stereo: __xrMock.draws.both === __xrMock.draws.frames, hands: __xrMock.haptics.map( ( p ) => p.hand ) };

	} );
	assert.ok( lounge.search && lounge.stereo, JSON.stringify( lounge ) );
	assert.deepEqual( lounge.hands, [ 'right', 'left', 'right' ] );
	console.log( 'PASS walk through the bridge and lounge doors, sit on the sofa, and click the offline TV in stereo' );

	const menu = await page.evaluate( async () => {

		const a = __app, c = a.cockpit, p = a.xrPanels, tv = c.screens.tv_screen;
		const { tap, frames, onScreen, click, menuPixels } = vrTest;
		await tap( 'right', 5 ); // close the TV search, leaving the pilot seated
		if ( c.walking || tv.search.focus ) throw new Error( 'TV search still has the seat' );
		await tap( 'left', 5 );
		const slot = p.slots.menu;
		for ( let i = 0; i < 40 && ! slot.shown; i ++ ) await frames();
		if ( ! p.menuOpen || ! slot.shown ) throw new Error( 'Left Y did not open the visible VR menu' );
		await frames( 3 );
		const eyes = await menuPixels(), labels = a.labels;
		const button = slot.screen.buttons.find( b => b.id === 'labels' ), search = tv.hits.find( b => b.key === 'search' );
		const labelPoint = onScreen( slot.key, ( button.x + button.w / 2 ) / slot.screen.width, ( button.y + button.h / 2 ) / slot.screen.height );
		const su = ( search.x + search.w / 2 ) / tv.width, sv = ( search.y + search.h / 2 ) / tv.height;
		// Put the controller, Labels, and the real TV search field on the same ray.
		const origin = labelPoint.clone().addScaledVector( labelPoint.clone().sub( onScreen( 'tv_screen', su, sv ) ).normalize(), 0.7 );
		const back = a.input.back, hit = tv.hit;
		let backs = 0, tvHits = 0;
		a.input.back = function () { backs ++; return back.call( this ); };
		tv.hit = function ( ...args ) { tvHits ++; return hit.apply( this, args ); };
		try {

			await click( 'right', labelPoint, slot.key, origin );
			const h = a.xrControls.right, behind = c.pickRay( h.origin.clone().addScaledVector( h.dir, h.hit.t + 0.01 ), h.dir );
			const overSearch = behind?.name === 'tv_screen' && Math.abs( behind.u - su ) < 1e-4 && Math.abs( behind.v - sv ) < 1e-4;
			const toggled = p.menuOpen && a.labels === ! labels;
			await tap( 'right', 5 );
			const closed = ! p.menuOpen && ! slot.shown && ! c.walking && c.station === 'lounge4' && backs === 0;
			await tap( 'right', 5 );
			return { eyes, overSearch, toggled, tvHits, search: tv.search.focus, closed, stood: c.walking && backs === 1 };

		} finally { tv.hit = hit; a.input.back = back; }

	} );
	assert.ok( menu.eyes.left > 0.35 && menu.eyes.right > 0.35, JSON.stringify( menu.eyes ) );
	assert.ok( menu.overSearch && menu.toggled && ! menu.tvHits && ! menu.search && menu.closed && menu.stood, JSON.stringify( menu ) );
	console.log( `PASS Y opens the menu in both eyes (canvas match ${ menu.eyes.left.toFixed( 2 ) } / ${ menu.eyes.right.toFixed( 2 ) }), right trigger toggles Labels over TV Search, and only the second B invokes Back` );

	const ranger = await page.evaluate( async () => {

		const { frames, tap, head, stick, buttons } = vrTest, a = __app;
		await a.shipChoice.set( 'ranger' ); await frames( 3 );
		const c = a.cockpit, attitude = a.ship.quaternion.clone();
		await tap( 'left', 5 );
		const yIdle = ! a.xrPanels.menuOpen && ! a.xrPanels.cockpit && ! c.walking;
		stick( 'left', 0.4, - 0.8 ); stick( 'right', - 0.5, 0.3 ); buttons( 'left', 1 ); await frames( 8 );
		const flew = a.thrustCmd.afterburner && a.shipControl.engine > 0 && attitude.angleTo( a.ship.quaternion ) > 1e-5;
		stick( 'left', 0, 0 ); stick( 'right', 0, 0 ); buttons( 'left' ); await frames();
		await tap( 'right', 5 ); const start = c.feet.clone();
		stick( 'left', 0, - 0.6 ); await frames( 5 ); stick( 'left', 0, 0 );
		const walked = c.walking && start.distanceTo( c.feet ) > 0.02;
		stick( 'right', - 1, 0 ); await frames( 2 ); stick( 'right', 0, 0 );
		const snapped = Math.abs( c.walkYaw - Math.PI / 6 ) < 1e-6;
		head( 0.8 ); await frames(); await tap( 'right', 3 );
		const recentered = Math.abs( a.xr.head.quaternion.w ) > 0.99999;
		head( 0.8, Math.PI / 2 ); await frames(); await tap( 'right', 4 ); await tap( 'right', 0 );
		return { ship: a.shipChoice.current, yIdle, flew, walked, snapped, recentered, seated: ! c.walking, lasers: !! a.xrControls.models.parent, pulses: __xrMock.haptics.length };

	} );
	assert.deepEqual( ranger, { ship: 'ranger', yIdle: true, flew: true, walked: true, snapped: true, recentered: true, seated: true, lasers: false, pulses: 4 } );
	console.log( 'PASS Ranger keeps Y idle, stands on B, flies, walks, snap-turns, recenters and takes its helm' );
	await page.evaluate( () => __app.xr.exit() );
	await page.waitForFunction( () => ! __app.xr.active && ! __app.cockpit.xrRig && ! __app.xrControls.models.parent );
	assert.deepEqual( errors, [] );

} finally {

	await browser?.close();
	await server.close();

}
