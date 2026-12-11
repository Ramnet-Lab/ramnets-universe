// Camera checks through the running app ( Vite + headless Chrome with WebGPU ):
//   node test/camera.mjs          the checks: free look ( F ), the view carried over between explore, chase and cockpit, a reset that
//                                 leaves no turn, and the chase framing past the hull to port ( scaled by the ship's length )
//   node test/camera.mjs shots    chase and free-look screenshots at 1440x900 and 390x844, written to /tmp/ramnets_camera[_free]_<size>.png
// TEST_PORT picks the dev server's port.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5217 );
const SHOTS = process.argv.includes( 'shots' );
const OUT = process.env.SHOT_DIR || '/tmp';
const TAG = process.env.SHOT_TAG || '';

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const checks = [];
const check = ( name, pass, detail ) => { checks.push( { name, pass: !! pass, detail } ); console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ detail ? `: ${ detail }` : '' }` ); };

async function open( mode, width, height ) {

	const page = await browser.newPage( { viewport: { width, height } } );
	page.on( 'pageerror', ( e ) => console.log( `[page exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?scale=1&dpr=1&prologue=0&mode=${ mode }` );
	await page.waitForFunction( () => window.__app && window.__app.engine.frame > 60 && window.__app.engine.canvas.style.opacity === '1', null, { timeout: 120000 } ); // the loading cover is gone
	return page;

}

// frames of the app's own loop
const frames = ( page, n ) => page.evaluate( ( n ) => new Promise( ( ok ) => { const f0 = __app.engine.frame; const t = () => __app.engine.frame >= f0 + n ? ok() : requestAnimationFrame( t ); t(); } ), n );

// the camera's forward and up, the ship's forward and up, world
const pose = ( page ) => page.evaluate( () => {

	const a = __app, V = a.camera.position.constructor;
	const v = ( x, y, z, q ) => new V( x, y, z ).applyQuaternion( q ).toArray();
	return { camF: v( 0, 0, - 1, a.camera.quaternion ), camU: v( 0, 1, 0, a.camera.quaternion ), shipF: v( 0, 0, - 1, a.ship.quaternion ), shipU: v( 0, 1, 0, a.ship.quaternion ), mode: a.mode };

} );
const deg = ( a, b ) => Math.acos( Math.min( 1, Math.max( - 1, a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ] ) ) ) * 180 / Math.PI;

try {

	if ( SHOTS ) {

		for ( const [ w, h ] of [ [ 1440, 900 ], [ 390, 844 ] ] ) {

			let page = await open( 'chase', w, h );
			await page.evaluate( () => { const s = __app.ship; s.position.set( 0, 4, 40 ); s.lookAt( new s.position.constructor( 0, 0, 0 ) ); __app.shipCamera.snapNext = true; } );
			await page.waitForTimeout( 2500 );
			const path = `${ OUT }/ramnets_camera${ TAG }_${ w }x${ h }.png`;
			await page.screenshot( { path, timeout: 180000 } );
			console.log( 'wrote', path );
			await page.close();
			// free look, orbited round to the craft's port bow ( a fresh page: a second capture of one page can stall under load )
			page = await open( 'chase', w, h );
			await page.evaluate( () => { const s = __app.ship; s.position.set( 0, 4, 40 ); s.lookAt( new s.position.constructor( 0, 0, 0 ) ); __app.shipCamera.snapNext = true; } );
			await page.keyboard.press( 'f' );
			await page.waitForTimeout( 300 );
			await page.evaluate( () => __app.shipCamera.orbit( 500, 80, 0, 0 ) );
			await page.waitForTimeout( 2000 );
			const free = `${ OUT }/ramnets_camera${ TAG }_free_${ w }x${ h }.png`;
			await page.screenshot( { path: free, timeout: 180000 } ); // a busy machine can hold the GPU for a minute
			console.log( 'wrote', free );
			await page.close();

		}

	} else {

		const page = await open( 'chase', 1440, 900 );
		await page.evaluate( () => { const s = __app.ship; s.position.set( 0, 4, 40 ); s.lookAt( new s.position.constructor( 0, 0, 0 ) ); __app.shipCamera.snapNext = true; } );
		await frames( page, 10 );

		// 4. the chase camera sits to starboard and looks to port of the axis; the hull's centre lands right of the screen's centre
		const fr = await page.evaluate( () => {

			const a = __app, sc = a.shipCamera, V = a.camera.position.constructor, Q = a.camera.quaternion.constructor;
			const inv = a.ship.quaternion.clone().invert();
			const camLocal = a.camera.position.clone().sub( a.ship.position ).applyQuaternion( inv );
			const lookLocal = new V( 0, 0, - 1 ).applyQuaternion( a.camera.quaternion ).applyQuaternion( inv );
			// the hull's centre ( the chase's own origin ) through the camera, in normalised device x
			const ctr = sc._origin().clone().multiplyScalar( a.ship.group.scale.x ).applyQuaternion( a.ship.quaternion ).add( a.ship.position );
			a.camera.updateMatrixWorld();
			const ndc = ctr.clone().project( a.camera );
			// the point straight ahead of the ship, far off
			const head = new V( 0, 0, - 1 ).applyQuaternion( a.ship.quaternion ).multiplyScalar( 1000 ).add( a.camera.position ).project( a.camera );
			const d0 = sc._chase( new V() ).length();
			a.ship.lengthM = 18.4;
			const d1 = sc._chase( new V() ).length();
			delete a.ship.lengthM;
			return { camX: camLocal.x, lookX: lookLocal.x, ndcX: ndc.x, headX: head.x, ratio: d1 / d0, hasQ: !! Q };

		} );
		check( 'chase camera sits to port', fr.camX < 0, `x ${ fr.camX.toFixed( 4 ) }` );
		check( 'chase camera looks past the hull to port', fr.headX < fr.ndcX - 0.1, `look x ${ fr.lookX.toFixed( 3 ) }, ahead at ndc x ${ fr.headX.toFixed( 3 ) }, hull at ${ fr.ndcX.toFixed( 3 ) }` );
		check( 'the hull sits right of the screen centre', fr.ndcX > 0.05 && fr.ndcX < 0.6, `ndc x ${ fr.ndcX.toFixed( 3 ) }` );
		check( 'chase distance scales with the ship length ( 18.4 / 33.6 )', Math.abs( fr.ratio - 18.4 / 33.6 ) < 1e-6, fr.ratio.toFixed( 4 ) );

		// 1. F in chase: free look. A drag orbits the camera; the ship does not turn
		const p0 = await pose( page );
		await page.keyboard.press( 'f' );
		await frames( page, 3 );
		const on = await page.evaluate( () => __app.shipCamera.free.on );
		for ( let i = 0; i < 20; i ++ ) { await page.evaluate( () => { __app.input.look.x += 25; __app.input.look.y += 6; } ); await frames( page, 1 ); }
		await frames( page, 60 );
		const p1 = await pose( page );
		check( 'F turns free look on in chase', on );
		check( 'free look turns the camera', deg( p0.camF, p1.camF ) > 20, `${ deg( p0.camF, p1.camF ).toFixed( 1 ) } deg` );
		check( 'free look leaves the ship unturned', deg( p0.shipF, p1.shipF ) < 0.05 && deg( p0.shipU, p1.shipU ) < 0.05, `${ deg( p0.shipF, p1.shipF ).toFixed( 3 ) } deg` );
		await page.keyboard.press( 'f' );
		await frames( page, 90 );
		const p2 = await pose( page );
		check( 'F again eases back to the chase seat', ! await page.evaluate( () => __app.shipCamera.free.on ) && deg( p0.camF, p2.camF ) < 1, `${ deg( p0.camF, p2.camF ).toFixed( 2 ) } deg off the chase view` );

		// leaving free look from close under the bow: the eye swings round the orbit and never passes inside the hull box
		await page.keyboard.press( 'f' );
		await page.evaluate( () => { const f = __app.shipCamera.free; f.yaw = Math.PI; f.pitch = - 0.6; f.r = 0; } );
		await frames( page, 90 );
		await page.keyboard.press( 'f' );
		const inside = await page.evaluate( () => new Promise( ( ok ) => {

			const a = __app, sc = a.shipCamera, V = a.camera.position.constructor, B = { min: new V( - 13.9, - 1.5, - 9 ), max: new V( 13.9, 2.6, 24.6 ) };
			let worst = 0, n = 0;
			const step = () => {

				const p = a.camera.position.clone().sub( a.ship.position ).applyQuaternion( a.ship.quaternion.clone().invert() ).multiplyScalar( 1 / a.ship.group.scale.x ).sub( sc._origin() );
				// depth inside the box ( m ), 0 when outside
				const d = Math.min( p.x - B.min.x, B.max.x - p.x, p.y - B.min.y, B.max.y - p.y, p.z - B.min.z, B.max.z - p.z );
				worst = Math.max( worst, d );
				if ( ++ n < 90 ) requestAnimationFrame( step ); else ok( worst );

			};
			step();

		} ) );
		check( 'leaving free look never cuts through the hull', inside <= 0, `deepest ${ inside.toFixed( 2 ) } m inside the box ( negative: outside )` );

		// entering free look mid-turn: the turn stops and the stick centres, so leaving it turns nothing; the orbit keys are off meanwhile
		await page.evaluate( () => { const sc = __app.shipControl; sc.omega.set( 0, 0.2, 0 ); sc.stick.set( 0.4, 0.6, 0 ); } );
		await page.keyboard.press( 'f' );
		await frames( page, 3 );
		const entry = await page.evaluate( () => ( { w: __app.shipControl.omega.length(), st: __app.shipControl.stick.length(), keys: __app._orbitCtx.input !== __app.input } ) );
		check( 'free look entry stops the turn and centres the stick', entry.w < 1e-6 && entry.st < 1e-6, `omega ${ entry.w }, stick ${ entry.st }` );
		check( 'the orbit game takes no flight keys in free look', entry.keys );
		const e0 = await pose( page );
		await page.keyboard.press( 'f' );
		await frames( page, 60 );
		const e1 = await pose( page );
		check( 'leaving free look turns nothing', deg( e0.shipF, e1.shipF ) < 0.05, `${ deg( e0.shipF, e1.shipF ).toFixed( 3 ) } deg` );

		// Esc with a planet card open leaves free look and keeps the card
		const card = await page.evaluate( () => { const a = __app, b = a.world.bodies.find( ( b ) => b && b.kind === 'planet' ) || a.world.bodies[ 0 ]; if ( b ) a.selectByName( a._bodyName( b ) ); return a._cardName; } );
		await page.keyboard.press( 'f' );
		await frames( page, 3 );
		await page.keyboard.press( 'Escape' );
		await frames( page, 3 );
		const esc = await page.evaluate( () => ( { on: __app.shipCamera.free.on, card: __app._cardName } ) );
		check( 'Esc leaves free look first and keeps the card', ! esc.on && !! card && esc.card === card, `free ${ esc.on }, card ${ card } -> ${ esc.card }` );
		await page.evaluate( () => __app.selectByName( null ) );

		// a double tap is the touch toggle
		const tap = () => page.evaluate( () => { const c = __app.engine.canvas, o = { pointerType: 'touch', button: 0, clientX: 700, clientY: 300, bubbles: true }; c.dispatchEvent( new PointerEvent( 'pointerdown', o ) ); c.dispatchEvent( new PointerEvent( 'pointerup', o ) ); } );
		await tap(); await tap();
		await frames( page, 3 );
		const tapOn = await page.evaluate( () => __app.shipCamera.free.on );
		await tap(); await tap();
		await frames( page, 3 );
		check( 'a double tap toggles free look', tapOn && ! await page.evaluate( () => __app.shipCamera.free.on ) );

		// a mouse drag in the cockpit turns the head, not the ship; F there still walks the cabin
		await page.keyboard.press( 'Digit1' );
		await frames( page, 30 );
		const c0 = await pose( page );
		await page.mouse.move( 720, 450 );
		await page.mouse.down();
		for ( let i = 1; i <= 10; i ++ ) { await page.mouse.move( 720 + i * 25, 450 ); await frames( page, 1 ); }
		await page.mouse.up();
		await frames( page, 40 );
		const c1 = await pose( page );
		check( 'cockpit drag looks around', deg( c0.camF, c1.camF ) > 3, `${ deg( c0.camF, c1.camF ).toFixed( 1 ) } deg` );
		check( 'cockpit drag leaves the ship unturned', deg( c0.shipF, c1.shipF ) < 0.05, `${ deg( c0.shipF, c1.shipF ).toFixed( 3 ) } deg` );
		await page.keyboard.press( 'f' );
		await frames( page, 5 );
		check( 'F in the cockpit still walks the cabin', await page.evaluate( () => __app.cockpit.walking ) );
		await page.keyboard.press( 'f' );
		await frames( page, 5 );

		// 2. the view carries over: chase -> cockpit -> explore -> chase -> explore, each at rest
		const carry = async ( from, key, label ) => {

			await page.evaluate( () => { if ( __app.cockpit ) { const c = __app.cockpit; c.yaw = c.yawT = c.pitch = c.pitchT = 0; } } ); // the head at rest
			await frames( page, 20 );
			const a = await pose( page );
			await page.keyboard.press( key );
			await frames( page, 4 );
			const b = await pose( page );
			const df = deg( a.camF, b.camF ), du = deg( a.camU, b.camU );
			check( `view carries over ${ label }`, b.mode !== a.mode && df < 1.5 && du < 1.5, `forward ${ df.toFixed( 2 ) } deg, up ${ du.toFixed( 2 ) } deg` );

		};

		await page.keyboard.press( 'Digit2' );
		await page.evaluate( () => { const s = __app.ship; s.quaternion.setFromAxisAngle( new s.position.constructor( 0.3, 1, 0.5 ).normalize(), 0.9 ); __app.shipCamera.snapNext = true; } ); // an attitude with roll
		await carry( 'chase', 'Digit1', 'chase -> cockpit' );
		await carry( 'cockpit', 'Digit3', 'cockpit -> explore' );
		await carry( 'explore', 'Digit2', 'explore -> chase' );
		await carry( 'chase', 'Digit3', 'chase -> explore' );
		await carry( 'explore', 'Digit1', 'explore -> cockpit' );
		await carry( 'cockpit', 'Digit2', 'cockpit -> chase' );

		// a roll carried into explore: D strafes along the screen's right, and the roll keeps levelling after a single look
		await page.keyboard.press( 'Digit3' );
		await frames( page, 3 );
		await page.evaluate( () => { const f = __app.fly; f.setPose( f.camera.position.clone(), 0.3, 0.1, 0.8 ); f.velocity.set( 0, 0, 0 ); __app.input.look.x += 2; } );
		await page.keyboard.down( 'KeyD' );
		await frames( page, 40 );
		const strafe = await page.evaluate( () => { const f = __app.fly, V = f.camera.position.constructor; return f.velocity.clone().normalize().dot( new V( 1, 0, 0 ).applyQuaternion( f.camera.quaternion ) ); } );
		await page.keyboard.up( 'KeyD' );
		await frames( page, 80 );
		check( 'D strafes along the rolled screen right', strafe > 0.98, strafe.toFixed( 3 ) );
		check( 'the carried roll levels out after one look', Math.abs( await page.evaluate( () => __app.fly.roll ) ) < 0.01, ( await page.evaluate( () => __app.fly.roll ) ).toFixed( 4 ) );

		// 3. a reset in explore, then a look away: the next ship view carries the new view, not the reset heading
		await page.evaluate( () => __resetFlight() );
		await frames( page, 5 );
		await page.evaluate( () => { __app.input.look.x += 300; __app.input.look.y += 60; } );
		await frames( page, 10 );
		const x0 = await pose( page );
		await page.keyboard.press( 'Digit2' );
		await frames( page, 4 );
		const x1 = await pose( page );
		check( 'a look after an explore reset carries into chase', deg( x0.camF, x1.camF ) < 1.5, `${ deg( x0.camF, x1.camF ).toFixed( 2 ) } deg` );

		// 3. a reset leaves no turn: a spin and a pending mouse turn do not carry on past it
		await page.evaluate( () => { const sc = __app.shipControl; sc.omega.set( 0.2, 1.2, 0.4 ); sc.stick.set( 0.5, 0.8, 0 ); __resetFlight(); } );
		await frames( page, 2 );
		const r0 = await pose( page );
		await frames( page, 60 );
		const r1 = await pose( page );
		check( 'reset leaves no yaw', deg( r0.shipF, r1.shipF ) < 0.05 && deg( r0.shipU, r1.shipU ) < 0.05, `${ deg( r0.shipF, r1.shipF ).toFixed( 3 ) } deg in a second` );
		const nose = await page.evaluate( () => { const a = __app, V = a.camera.position.constructor; const f = new V( 0, 0, - 1 ).applyQuaternion( a.ship.quaternion ); const to = a.ship.position.clone().negate().normalize(); return f.dot( to ); } );
		check( 'reset points the nose at the hole', nose > 0.99, nose.toFixed( 5 ) );
		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}

const failed = checks.filter( ( c ) => ! c.pass ).length;
if ( ! SHOTS ) console.log( `\n${ checks.length - failed } / ${ checks.length } passed` );
process.exit( failed ? 1 : 0 );
