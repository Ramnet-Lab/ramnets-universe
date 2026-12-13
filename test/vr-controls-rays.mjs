// Compare a real mouse click with an independent ray unprojected through the same pixel.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const port = Number( process.env.TEST_PORT || 5240 );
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
	await page.route( 'https://browser.ultronb.com/**', ( route ) => route.fulfill( { status: 404, contentType: 'application/json', body: '{}' } ) );
	await page.goto( `http://127.0.0.1:${ port }/?mode=cockpit&prologue=0&noAudio&relay=off` );
	await page.waitForFunction( () => window.__app?.revealed && __app.cockpit?.active, null, { timeout: 120000 } );
	await page.evaluate( () => __app._ensureScience() );
	await page.waitForFunction( () => __app.cockpit.screens.sci_pad?.keys );
	await page.evaluate( () => {

		const a = __app, c = a.cockpit, ht = a.holoTable, cam = a.camera, group = c.ship.group;
		a.engine.stop();
		const W = innerWidth, H = innerHeight;
		const v = () => c.eye.clone(), point = ( q, u, v ) => q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		function setup( name ) {

			if ( document.pointerLockElement && name !== 'table' ) document.exitPointerLock();
			if ( ! c.walking ) c.setWalking( true );
			let p, read, expected;
			if ( name === 'table' ) {

				const t = ht.table;
				const f = ht.tableToShip( v().set( t.w / 2 + t.rail + 0.75, 0, 0 ) );
				c.feet.set( f.x, c._walk.floor, f.z );
				p = ht.buttonShip( 'rotR', 1 );
				c._updateHead( 0 );
				const d = p.clone().sub( c.eye );
				c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.asin( d.y / d.length() );
				c._updateHead( 0 ); ht.update( a, 1 / 72, c );
				if ( ! ht.btn.get( 'rotR' )?.on ) throw new Error( 'chart ROT R is disabled' );
				ht.fired.length = 0;
				read = () => ht.fired.includes( 'rotR' );

			} else {

				c.setWalking( false, name === 'nav' ? 'helm' : name === 'sci_pad' ? 'science' : 'lounge2' );
				const s = c.screens[ name ];
				let u, v;
				if ( name === 'nav' ) {

					u = 240 / 254; v = 52 / 74; // the FIT button on the nav plot
					s.setScale( 50000 );
					read = () => s.rOutT !== 50000 && c.zoomName === 'nav';

				} else if ( name === 'sci_pad' ) {

					const b = s.keyFor( 'KeyW' );
					u = ( b.x + b.w / 2 ) / s.width; v = ( b.y + b.h / 2 ) / s.height;
					const before = a.science.screens.spectrum.log;
					read = () => a.science.screens.spectrum.log !== before;

				} else {

					if ( a.loungeScreen.relay.available ) throw new Error( 'lounge relay must be offline' );
					a.loungeScreen.frame( 0 ); s.dirty = true; s.draw();
					const b = s.hits.find( ( b ) => b.key === 'search' );
					u = ( b.x + b.w / 2 ) / s.width; v = ( b.y + b.h / 2 ) / s.height;
					s.search.focus = false; read = () => s.search.focus;

				}
				expected = [ u, v ];
				p = point( c.quads[ name ], u, v );
				// Put the chosen control on screen at an off-centre pixel.
				const d = p.clone().sub( c.eye ), seat = c._seatPose();
				c.yawT = Math.atan2( - d.x, - d.z ) - seat.yaw + 0.06;
				c.pitchT += Math.asin( d.y / d.length() ) - Math.asin( vForward().y );
				c._updateHead( 0 );

			}
			function vForward() { return c.eye.clone().set( 0, 0, - 1 ).applyQuaternion( c.headQuat ); }
			a.shipCamera.update( 0 ); cam.updateMatrixWorld( true );
			const pixel = group.localToWorld( p.clone() ).project( cam );
			// MouseEvent client coordinates use whole CSS pixels in Chromium.
			const x = Math.round( ( pixel.x + 1 ) * W / 2 ), y = Math.round( ( 1 - pixel.y ) * H / 2 );
			const origin = group.worldToLocal( cam.position.clone() );
			const dir = group.worldToLocal( v().set( 2 * x / W - 1, 1 - 2 * y / H, 0.5 ).unproject( cam ) ).sub( origin ).normalize();
			const chart = name === 'table', mouse = chart ? ht.pick( c, x, y, W, H ) : c._pick( x, y, W, H );
			const ray = chart ? ht.pickRay( c, origin, dir ) : c.pickRay( origin, dir, H );
			window.readClick = read;
			window.clickRay = () => {

				if ( chart ) {

					ht.pointerDownRay( c, origin, dir, ray );
					ht.pointerMoveRay( c, origin, dir, ray, false );
					a._holoTableAct( ht.pointerUpRay( c, origin, dir, ray, a ).action );

				} else {

					c.pointerDownRay( origin, dir, ray );
					c.pointerMoveRay( origin, dir, ray );
					a._cockpitResult( c.pointerUpRay( origin, dir, ray ) );

				}
				return read();

			};
			return { x, y, expected, mouse, ray };

		}
		window.setupRay = setup;

	} );
	for ( const name of [ 'nav', 'sci_pad', 'table', 'tv_screen' ] ) {

		const prepare = () => page.evaluate( ( n ) => window.setupRay( n ), name );
		const { x, y, expected, mouse, ray } = await prepare();
		const key = name === 'table' ? 'id' : 'name';
		assert.equal( mouse?.[ key ], name === 'table' ? 'rotR' : name, JSON.stringify( { name, x, y, mouse } ) );
		assert.equal( ray?.[ key ], mouse[ key ] );
		for ( const k of [ 'u', 'v', 't' ] ) assert.ok( Math.abs( mouse[ k ] - ray[ k ] ) < 1e-6, `${ name } ${ k }: ${ mouse[ k ] } / ${ ray[ k ] }` );
		if ( expected ) assert.ok( Math.abs( mouse.u - expected[ 0 ] ) < 0.015 && Math.abs( mouse.v - expected[ 1 ] ) < 0.015 );
		if ( name === 'table' ) {

			await page.mouse.click( x, y ); // take the walking mouse
			await page.waitForFunction( () => document.pointerLockElement && __app.input.locked );

		}
		await page.mouse.click( x, y );
		assert.equal( await page.evaluate( () => window.readClick() ), true, name + ' mouse click' );
		await prepare();
		assert.equal( await page.evaluate( () => window.clickRay() ), true, name + ' laser click' );
		console.log( `PASS ${ name } mouse and ray agree at pixel (${ x }, ${ y }), UV (${ ray.u.toFixed( 4 ) }, ${ ray.v.toFixed( 4 ) }) and click action` );

	}
	const result = await page.evaluate( async () => {

		const { XRControls } = await import( '/src/xr/XRControls.js' );
		const a = __app, c = a.cockpit, ht = a.holoTable, saved = a.xr;
		const make = ( handedness ) => ( { handedness, targetRaySpace: {}, gamepad: {
			mapping: 'xr-standard', axes: [ 0, 0, 0, 0 ], buttons: Array.from( { length: 6 }, () => ( { pressed: false } ) ) } } );
		const l = make( 'left' ), r = make( 'right' );
		const xr = a.xr = Object.assign( new EventTarget(), { active: true, refSpace: {}, frame: { getPose: ( space ) => space.pose || null },
			head: { position: c.eye.clone().set( 0, 0, 0 ), quaternion: c.headQuat.clone().identity() }, inputSources: () => [ l, r ],
			poseToWorld( pose, origin, dir ) { origin.copy( pose.origin ); dir.copy( pose.dir ); return true; } } );
		const vr = new XRControls( a ), frame = () => vr.update( 1 / 72 );
		const tap = ( hand, button ) => { hand.gamepad.buttons[ button ].pressed = true; frame(); hand.gamepad.buttons[ button ].pressed = false; frame(); };
		try {

			// The TV search still has focus from the ray click. Escape closes it before standing.
			document.activeElement?.blur();
			frame(); tap( r, 5 );
			const closedSearch = ! c.screens.tv_screen.search.focus && ! c.walking;
			tap( r, 5 );
			const stood = c.walking;
			xr.head.quaternion.setFromAxisAngle( c.eye.clone().set( 1, 0, 0 ), Math.PI / 2 );
			tap( r, 4 );
			const sat = ! c.walking && c.station.startsWith( 'lounge' );

			c.setWalking( true ); c.setWalking( false, 'helm' ); xr.head.quaternion.identity();
			a.throttleLevel = 0.4; l.gamepad.axes[ 3 ] = - 0.58; frame();
			a._throttleFrame( 1 / 72, true, false, vr.flight ); const analog = a.thrustCmd.throttle;
			a.input.keys.add( 'KeyS' ); a._throttleFrame( 1 / 72, true, false, vr.flight ); const combined = a.thrustCmd.throttle;
			a.input.keys.delete( 'KeyS' ); l.gamepad.axes[ 3 ] = 0;
			const chat = [], key = a.marsChat.key;
			a.marsChat.key = ( down ) => chat.push( down );
			try {

				for ( const type of [ 'keydown', 'keyup' ] ) document.body.dispatchEvent( new KeyboardEvent( type, { key: 'm', code: 'KeyM', bubbles: true } ) );
				tap( l, 4 );

			} finally { a.marsChat.key = key; }

			window.setupRay( 'table' );
			const origin = c.eye.clone(), dir = ht.buttonShip( 'rotR', 1 ).sub( origin ).normalize();
			r.targetRaySpace.pose = { origin, dir }; frame();
			r.gamepad.buttons[ 1 ].pressed = true; frame();
			const before = ht.view.offT.slice();
			origin.addScaledVector( c.eye.clone().set( 1, 0, 0 ).applyQuaternion( c.headQuat ), 0.12 );
			frame();
			const panned = ht.view.offT.some( ( v, i ) => Math.abs( v - before[ i ] ) > 0.005 );
			r.gamepad.buttons[ 1 ].pressed = false; frame();
			const yaw = ht.view.yaw, body = c.walkYaw;
			r.gamepad.axes[ 2 ] = 0.85; frame();
			return { closedSearch, stood, sat, analog, combined, chat, panned, turned: ht.view.yaw > yaw && c.walkYaw === body };

		} finally { xr.dispatchEvent( new Event( 'end' ) ); a.xr = saved; }

	} );
	assert.ok( result.closedSearch && result.stood && result.sat, JSON.stringify( result ) );
	assert.ok( Math.abs( result.analog - 0.2 ) < 1e-8 && Math.abs( result.combined + 0.2 ) < 1e-8 );
	assert.deepEqual( result.chat, [ true, false, true, false ] );
	assert.ok( result.panned && result.turned, JSON.stringify( result ) );
	console.log( 'PASS lounge Escape and seat actions, shared MARS key handler, mixed analog and keyboard throttle, chart grip and turn' );
	assert.deepEqual( errors, [] );

} finally {

	await browser?.close();
	await server.close();

}
