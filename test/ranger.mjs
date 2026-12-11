// The Ranger as a second ship: node test/ranger.mjs [outDir]      ( TEST_PORT, default 5211 )
//   1. ?ship=ranger: the Ranger is the craft, its model loads, it flies in the chase view, the cockpit opens with the dash's five
//      screens painted, the cabin is walked on foot ( the walker stays on the floor ), and the Asterline was never built.
//   2. no ?ship: the Asterline is the craft and nothing of the Ranger is fetched.
//   3. embedded: the host's { type: 'ramnet:ship' } changes ship in place both ways and the view posts loading / ready back.
//   6. TARS aboard: docked by his bay, his whole moving body clear of the cabin's triangles ( test/tars-clash.js ) on every walk,
//      the prompt, TALK, his ship's name, a swap both ways, and no TARS when his model cannot load.
//   Screenshots ( chase, cockpit, cabin walk at 1440 x 900 and 390 x 844 ) go to <outDir> ( default test/.shots/ranger ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5211 );
const out = process.argv[ 2 ] || resolve( root, 'test/.shots/ranger' );
mkdirSync( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const base = `http://127.0.0.1:${ PORT }`;
const errors = [];

async function open( view, url ) {

	const ctx = await browser.newContext( { viewport: { width: view.w, height: view.h }, colorScheme: 'dark', deviceScaleFactor: view.dpr || 1, hasTouch: !! view.touch, isMobile: !! view.touch } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	// exceptions count; the network's own noise under test ( the live feed's CORS refusals, an aborted fetch ) does not
	page.on( 'pageerror', ( e ) => { if ( ! /aborted/.test( e.message ) ) errors.push( e.message ); console.log( `[exception] ${ e.message }` ); } );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /CORS|Failed to load resource|Permissions policy|did not load/.test( m.text() ) ) { errors.push( m.text() ); console.log( `[error] ${ m.text().slice( 0, 400 ) }` ); } } );
	const requests = [];
	page.on( 'request', ( r ) => requests.push( r.url() ) );
	await page.goto( base + url );
	return { ctx, page, requests };

}

const ready = ( page ) => page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, null, { timeout: 120000 } );
const frames = ( page, n = 30 ) => page.evaluate( ( n ) => new Promise( ( res ) => { const f0 = __app.engine.frame; const t = () => __app.engine.frame - f0 >= n ? res() : requestAnimationFrame( t ); t(); } ), n );

try {

	// ---- 1. the Ranger by the address, desktop and phone
	for ( const view of [ { name: 'desktop', w: 1440, h: 900 }, { name: 'phone', w: 390, h: 844, dpr: 2, touch: true } ] ) {

		const { ctx, page, requests } = await open( view, '/?ship=ranger&prologue=0&mode=chase' );
		await ready( page );
		await page.evaluate( () => { __app.ui.setKeys?.( false, false ); } );
		const s = await page.evaluate( () => ( { name: __app.ship.name, tris: __app.ship.stats.triangles, windows: __app.ship.windows.length, mode: __app.mode, drawn: __app.shipRenderer.ship === __app.ship, asterline: !! __app.shipChoice.kits.asterline.ship.exteriorBuilt } ) );
		assert.equal( s.name, 'ranger', 'the Ranger is the craft' );
		assert( s.tris > 20000, 'the model is in: ' + s.tris + ' triangles' );
		assert( s.windows >= 20, 'window panes read from the glass: ' + s.windows );
		assert( s.drawn && ! s.asterline, 'the renderer draws the Ranger, and the Asterline was never built' );
		assert( requests.some( ( u ) => u.endsWith( 'ship/craft.glb' ) ), 'craft.glb was fetched' );

		// fly: full throttle for a while moves the craft along its nose
		const p0 = await page.evaluate( () => __app.ship.position.toArray() );
		await page.keyboard.down( 'ShiftLeft' );
		await page.waitForTimeout( 1500 );
		await page.screenshot( { path: `${ out }/ranger_${ view.name }_chase.png` } );
		await page.keyboard.up( 'ShiftLeft' );
		const p1 = await page.evaluate( () => __app.ship.position.toArray() );
		const moved = Math.hypot( p1[ 0 ] - p0[ 0 ], p1[ 1 ] - p0[ 1 ], p1[ 2 ] - p0[ 2 ] );
		assert( moved > 1e-4, 'the Ranger flies under thrust: moved ' + moved );

		// free look ( F in chase ): the camera orbits the Ranger, pulled in as far as it goes, and never enters the hull box
		const fl = await page.evaluate( async () => {

			const sc = __app.shipCamera, ship = __app.ship, b = ship.hullBox, inv = ship.quaternion.clone().invert();
			sc.setFreeLook( true, true );
			let inside = 0, near = 1e9;
			for ( let i = 0; i < 40; i ++ ) {

				sc.free.yaw += 0.16; sc.free.pitch = 0.9 * Math.sin( i * 0.4 ); sc.free.r = 0; // r 0: as close as the orbit allows
				sc.orbit( 0, 0, 0, 0 );
				await new Promise( ( r ) => requestAnimationFrame( () => requestAnimationFrame( r ) ) );
				// the camera in hull metres
				const p = __app.camera.position.clone().sub( ship.position ).applyQuaternion( inv ).multiplyScalar( 300 ).sub( ship.centerOffset );
				if ( p.x > b.min.x && p.x < b.max.x && p.y > b.min.y && p.y < b.max.y && p.z > b.min.z && p.z < b.max.z ) inside ++;
				near = Math.min( near, p.length() );

			}

			return { inside, near, len: ship.lengthM, box: [ b.min.toArray(), b.max.toArray() ] };

		} );
		assert.equal( fl.inside, 0, 'free look stays outside the hull box' );
		assert( Math.abs( fl.len - 14.05 ) < 0.1 && fl.box[ 0 ][ 0 ] < - 3.2 && fl.box[ 1 ][ 2 ] >= 7, 'the Ranger gives the camera its length and its box: ' + JSON.stringify( fl.box ) );
		await page.evaluate( () => { const f = __app.shipCamera.free; f.yaw = 2.4; f.pitch = 0.35; f.r = 0.09; } );
		await frames( page, 50 );
		await page.screenshot( { path: `${ out }/ranger_${ view.name }_free.png` } );
		await page.evaluate( () => __app.shipCamera.setFreeLook( false, true ) );
		await frames( page, 10 );

		// a view change keeps the view: chase to cockpit turns the craft, not what is ahead on screen
		const fwd = () => page.evaluate( () => { const q = __app.camera.quaternion, v = __app.ship.position.clone().set( 0, 0, - 1 ).applyQuaternion( q ); return v.toArray(); } );
		const f0 = await fwd();

		// the cockpit: the dash's five screens painted, the Asterline's systems absent
		await page.evaluate( () => __app.setMode( 'cockpit' ) );
		await frames( page, 3 );
		const f1 = await fwd();
		assert( f0[ 0 ] * f1[ 0 ] + f0[ 1 ] * f1[ 1 ] + f0[ 2 ] * f1[ 2 ] > 0.995, 'the view is kept from chase into the cockpit' );
		await frames( page, 90 );
		const legend = await page.evaluate( () => document.querySelector( '[data-hotkeys]' ).textContent );
		assert( /Steer|Drag/.test( legend ) && ! /main viewer/i.test( legend ), 'the legend leaves out the Asterline\'s main viewer key: ' + legend.slice( 0, 300 ) );
		const c = await page.evaluate( () => { const k = __app.cockpit; return { keys: k.keys, painted: k.keys.every( ( n ) => k.last[ n ] >= 0 ), active: k.active, table: !! __app.holoTable, lights: !! __app.cabinLights, browser: !! __app.holoBrowser, mars: k.mars, clip: __app.cockpit.windowPolygon( innerWidth, innerHeight, __app.camera.fov ).length, tars: k.tars.base.toArray() }; } );
		assert.deepEqual( c.keys, [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ] ); // the dash's five and TARS' display
		assert( c.active && c.painted, 'every dash screen has its picture' );
		assert( ! c.table && ! c.lights && ! c.browser, 'none of the Asterline-only systems is made' );
		assert( c.clip > 0, 'the HUD has window panes to show through: ' + c.clip );
		assert( c.tars.every( Number.isFinite ), 'the robot\'s spot is kept' );
		await page.waitForTimeout( 800 );
		await page.screenshot( { path: `${ out }/ranger_${ view.name }_cockpit.png` } );

		// a click on a dash screen zooms onto it, Escape comes back
		if ( ! view.touch ) {

			const xy = await page.evaluate( () => __app.cockpit.screenCenter( 'nav', innerWidth, innerHeight ) );
			if ( xy ) {

				await page.mouse.click( xy[ 0 ], xy[ 1 ] );
				await page.waitForTimeout( 1600 );
				assert.equal( await page.evaluate( () => __app.cockpit.zoomName ), 'nav', 'a click zooms onto the NAV screen' );
				await page.screenshot( { path: `${ out }/ranger_${ view.name }_nav.png` } );
				await page.keyboard.press( 'Escape' );
				await page.waitForTimeout( 1500 );

			}

		}

		// on foot: walk aft through the cabin and stay on its floor
		await page.evaluate( () => __app.setWalking( true ) );
		assert( await page.evaluate( () => __app.cockpit.walking ), 'F stands the pilot up' );
		const walk = await page.evaluate( () => {

			const k = __app.cockpit, f0 = k.feet.clone();
			k.walkYaw = Math.PI; // facing aft
			let on = true, far = 0;
			for ( let i = 0; i < 600; i ++ ) { k.walkStep( 1 / 60, 1, i % 120 < 60 ? 0.4 : - 0.4, false, 0, 0 ); on = on && !! k._floorAt( k.feet.x, k.feet.z ); far = Math.max( far, k.feet.z - f0.z ); }
			return { on, far, eye: k.eye.y - k.feet.y };

		} );
		assert( walk.on, 'the walker never leaves the floor' );
		assert( walk.far > 3, 'the cabin is walked aft: ' + walk.far.toFixed( 2 ) + ' m' );
		// the walk-up prompt: standing behind the seats with the dot on the NAV screen, E is offered and used without error
		const use = await page.evaluate( async () => {

			const k = __app.cockpit, q = k.quads.nav;
			k.feet.set( q.center.x, k._walk.seat[ 1 ], q.center.z + 1.3 );
			const eyeY = k.feet.y + k._walk.eye;
			k.walkYaw = 0; k.walkPitch = Math.atan2( q.center.y - eyeY, 1.3 );
			await new Promise( ( r ) => requestAnimationFrame( () => requestAnimationFrame( r ) ) );
			const t = __app._interactTarget();
			__app._interact();
			return { t, legend: document.querySelector( '[data-hotkeys]' ).textContent };

		} );
		assert( use.t && use.t.text === 'Use Nav', 'the E prompt names the dash screen: ' + JSON.stringify( use.t ) );
		assert( ! /chart table|science or browser desk/i.test( use.legend ) && /Call TARS|Hold Thrust/.test( use.legend ), 'on foot the legend leaves out the Asterline-only rows and keeps the call for TARS: ' + use.legend.slice( 0, 900 ) );
		// stand amidships, looking forward at the cockpit, then aft
		await page.evaluate( () => { const k = __app.cockpit, a = k._walk.areas; k.feet.set( 0, a[ 0 ].min[ 1 ], 1.6 ); const fl = k._floorAt( 0, 1.6 ); if ( fl ) k.feet.y = fl.min[ 1 ]; k.walkYaw = 0; k.walkPitch = - 0.05; } );
		await frames( page, 40 );
		await page.screenshot( { path: `${ out }/ranger_${ view.name }_walk_fore.png` } );
		await page.evaluate( () => { __app.cockpit.walkYaw = Math.PI; } );
		await frames( page, 40 );
		await page.screenshot( { path: `${ out }/ranger_${ view.name }_walk_aft.png` } );
		await page.evaluate( () => __app.setWalking( false ) );
		await frames( page, 10 );
		console.log( `${ view.name }: Ranger flies ( moved ${ moved.toFixed( 4 ) } ), cockpit and cabin walk pass` );
		await ctx.close();

	}

	// ---- 2. the default: the Asterline, and nothing of the Ranger fetched
	{

		const { ctx, page, requests } = await open( { w: 1280, h: 720 }, '/?prologue=0&mode=chase' );
		await ready( page );
		assert.notEqual( await page.evaluate( () => __app.ship.name ), 'ranger', 'the Asterline is the default' );
		assert( ! requests.some( ( u ) => /craft\.glb|src\/ranger\/(index|RangerShip|RangerCockpit)/.test( u ) ), 'no Ranger code or model is fetched for the Asterline' );
		console.log( 'default: the Asterline, the Ranger not fetched' );
		await ctx.close();

	}

	// ---- 3. embedded: the host changes ship by message, after the Asterline's cockpit is up
	{

		const { ctx, page } = await open( { w: 1280, h: 720 }, '/test/fixtures/ranger-host.html' );
		const inner = () => page.frames().find( ( f ) => f.url().includes( 'embed=1' ) );
		await page.waitForFunction( () => window.frames[ 0 ] && window.frames[ 0 ].__app && window.frames[ 0 ].__app.revealed && window.frames[ 0 ].__app.cockpit && window.frames[ 0 ].__app.engine.frame > 60, null, { timeout: 120000 } );
		const f = inner();
		assert.equal( await f.evaluate( () => __app.shipChoice.current ), 'asterline' );
		const pose = await f.evaluate( () => __app.ship.position.toArray() );
		await page.evaluate( () => window.send( 'ranger' ) );
		await page.waitForFunction( () => window.log.some( ( m ) => m.ship === 'ranger' && m.state === 'ready' ), null, { timeout: 120000 } );
		await frames( f, 60 );
		const r = await f.evaluate( () => ( { name: __app.ship.name, mode: __app.mode, ck: __app.cockpit.constructor.name, pos: __app.ship.position.toArray(), same: __app.cockpit.screens === __app.shipChoice.kits.asterline.cockpit.screens, hidden: __app.shipChoice.kits.asterline.ship.group.visible === false, table: !! __app.holoTable, painted: __app.cockpit.keys.every( ( n ) => __app.cockpit.last[ n ] >= 0 ) } ) );
		assert.equal( r.name, 'ranger', 'the host\'s message puts the Ranger in' );
		assert( r.same && r.hidden && ! r.table && r.painted, 'the Ranger cockpit shows the same screens, the Asterline and its systems are put away' );
		// the craft keeps its flight: it orbits on while the model loads, so its place is compared by the orbit's radius
		assert( Math.abs( Math.hypot( ...r.pos ) - Math.hypot( ...pose ) ) < 2, 'the craft keeps its orbit: ' + Math.hypot( ...pose ).toFixed( 2 ) + ' to ' + Math.hypot( ...r.pos ).toFixed( 2 ) );
		const log = await page.evaluate( () => window.log.map( ( m ) => m.ship + ':' + m.state ) );
		assert( log.includes( 'ranger:loading' ) && log.indexOf( 'ranger:loading' ) < log.indexOf( 'ranger:ready' ), 'loading is posted before ready: ' + log.join( ' ' ) );
		await page.screenshot( { path: `${ out }/ranger_embed_swapped.png` } );
		// and back
		await page.evaluate( () => { window.log.length = 0; window.send( 'asterline' ); } );
		await page.waitForFunction( () => window.log.some( ( m ) => m.ship === 'asterline' && m.state === 'ready' ), null, { timeout: 60000 } );
		await frames( f, 60 );
		const b = await f.evaluate( () => ( { name: __app.ship.name, table: !! __app.holoTable, lights: !! __app.cabinLights, vis: __app.ship.group.visible, rangerHidden: __app.shipChoice.kits.ranger.ship.group.visible === false, active: __app.cockpit.active } ) );
		assert( b.name !== 'ranger' && b.table && b.lights && b.vis && b.rangerHidden && b.active, 'back in the Asterline with its systems' );
		await page.screenshot( { path: `${ out }/ranger_embed_back.png` } );
		console.log( 'embed: ship changed by message both ways ( ' + log.join( ' ' ) + ' )' );
		await ctx.close();

	}

	// ---- 4. the opening scene plays with the Ranger, and a ship asked for before any cockpit exists is flown as well
	{

		const { ctx, page } = await open( { w: 1280, h: 720 }, '/?ship=ranger' );
		await ready( page );
		await page.waitForTimeout( 6000 );
		const mid = await page.evaluate( () => ( { on: !! __app._prologue, name: __app.ship.name } ) );
		assert.equal( mid.name, 'ranger', 'the opening runs with the Ranger' );
		await page.screenshot( { path: `${ out }/ranger_prologue.png` } );
		await page.evaluate( () => __app.skipPrologue() );
		await frames( page, 60 );
		assert( ! await page.evaluate( () => !! __app._prologue ), 'the opening ends' );
		// to the Asterline and back with no cockpit built yet: the choice alone, as the host's message makes it
		await page.evaluate( () => __app.shipChoice.set( 'asterline' ) );
		await frames( page, 30 );
		assert.notEqual( await page.evaluate( () => __app.ship.name ), 'ranger' );
		await page.evaluate( () => __app.shipChoice.set( 'ranger' ) );
		await frames( page, 30 );
		assert.equal( await page.evaluate( () => __app.ship.name ), 'ranger' );
		console.log( `opening: plays with the Ranger ( running at 6 s: ${ mid.on } ), ship changed with no cockpit built` );
		await ctx.close();

	}

	// ---- 5. a model that fails to load, a retry, and a host that changes its mind while the model loads
	{

		const { ctx, page } = await open( { w: 1280, h: 720 }, '/?prologue=0&mode=chase' );
		await ready( page );
		let hits = 0;
		await page.route( '**/ship/craft.glb', ( r ) => { hits ++; return r.abort(); } );
		await page.evaluate( () => __app.shipChoice.set( 'ranger' ) );
		const failed = await page.evaluate( () => ( { cur: __app.shipChoice.current, name: __app.ship.name, kit: !! __app.shipChoice.kits.ranger, swaps: __app.shipChoice.swaps } ) );
		assert( hits >= 1 && failed.cur === 'asterline' && failed.name !== 'ranger' && ! failed.kit && failed.swaps === 0, 'a failed model leaves the Asterline flown and no half-made Ranger: ' + JSON.stringify( failed ) );
		// the model now arrives slowly: asked for, then withdrawn before it is in, nothing is swapped
		await page.unroute( '**/ship/craft.glb' );
		await page.route( '**/ship/craft.glb', async ( r ) => { await new Promise( ( res ) => setTimeout( res, 2500 ) ); return r.continue(); } );
		const mind = await page.evaluate( async () => { const c = __app.shipChoice, p = c.set( 'ranger' ); await new Promise( ( r ) => setTimeout( r, 300 ) ); c.set( 'asterline' ); await p; return { cur: c.current, swaps: c.swaps, name: __app.ship.name }; } );
		assert( mind.cur === 'asterline' && mind.swaps === 0 && mind.name !== 'ranger', 'a request withdrawn while the model loads swaps nothing: ' + JSON.stringify( mind ) );
		// and a later request succeeds ( the retry after the failure ), with the decoded model let go once it is on the GPU
		await page.unroute( '**/ship/craft.glb' );
		await page.evaluate( () => __app.shipChoice.set( 'ranger' ) );
		const ok = await page.evaluate( () => ( { name: __app.ship.name, swaps: __app.shipChoice.swaps, tris: __app.ship.stats.triangles, data: __app.ship._craftData, fetch: __app.ship._fetch } ) );
		assert( ok.name === 'ranger' && ok.swaps === 1 && ok.tris > 20000, 'the retry puts the Ranger in: ' + JSON.stringify( { name: ok.name, swaps: ok.swaps } ) );
		assert( ok.data === null && ok.fetch === null, 'the decoded atlases are not kept once the meshes are built' );
		await frames( page, 30 );
		console.log( 'load: a failed fetch is retried, a withdrawn request swaps nothing, the decoded model is released' );
		await ctx.close();

	}

	// ---- 6. TARS aboard the Ranger: his model, his dock, walks clear of the cabin, the prompt, TALK, his ship's name, a swap both ways,
	// and no TARS at all when his model cannot load
	{

		const { ctx, page, requests } = await open( { w: 1440, h: 900 }, '/?ship=ranger&prologue=0&mode=cockpit' );
		await ready( page );
		await page.waitForFunction( () => __app.cockpit && __app.cockpit.tarsParts.length > 0, null, { timeout: 60000 } );
		await page.evaluate( () => __app.ship.craftReady );
		await page.addScriptTag( { content: readFileSync( resolve( root, 'test/tars-clash.js' ), 'utf8' ) } );
		const d = await page.evaluate( () => {

			const k = __app.cockpit, m = k.mars, c = __tarsClash();
			const b = k.tars.base;
			return { parts: k.tarsParts.length, docked: m.docked, off: Math.hypot( m.x - b.x, m.z - b.z ), shown: k.meshes.mars.visible, clash: c, steps: typeof m.onStep === 'function', blocks: k._tarsBlocks( b.x + 0.3, b.z ) && ! k._tarsBlocks( b.x - 0.8, b.z ) };

		} );
		assert( d.parts >= 8 && d.docked && d.off < 0.01 && d.shown && d.steps && d.blocks, 'TARS is built from his model and docked at his spot, where the walker cannot step into him: ' + JSON.stringify( d ) );
		assert( d.clash.depth < 0.002, 'docked, nothing of the cabin is inside him: ' + JSON.stringify( d.clash ) );

		// stand up and turn round: he is at the bay
		await page.evaluate( () => { const k = __app.cockpit; k.setWalking( true ); k.feet.x = 0.75; k.feet.z = 1.5; k.walkYaw = Math.PI + 0.3; k.walkPitch = - 0.25; __app.ui.setKeys?.( false, false ); } );
		await frames( page, 40 );
		await page.screenshot( { path: `${ out }/ranger_tars_bay.png` } );

		// the walk-up prompt and E on his body
		const talk = await page.evaluate( async () => {

			const k = __app.cockpit, q = k.quads.mars;
			k.feet.x = q.center.x - 0.25; k.feet.z = q.center.z - 1.3;
			k.walkYaw = Math.PI + Math.atan2( 0.25, 1.3 ); k.walkPitch = - 0.25;
			await new Promise( ( r ) => requestAnimationFrame( () => requestAnimationFrame( r ) ) );
			let clicks = 0; const was = k.onMarsClick; k.onMarsClick = () => { clicks ++; };
			const t = __app._interactTarget(); __app._interact();
			k.onMarsClick = was;
			return { t, clicks, wired: typeof was === 'function' };

		} );
		assert( talk.t && talk.t.text === 'Talk to TARS' && talk.clicks === 1 && talk.wired, 'the prompt offers a talk and E gives it: ' + JSON.stringify( talk ) );
		await frames( page, 20 );
		await page.screenshot( { path: `${ out }/ranger_tars_prompt.png` } );

		// the TALK button on his display opens the chat ( not a canned line )
		const button = await page.evaluate( async () => {

			const k = __app.cockpit, q = k.quads.mars, sc = k.screens.mars;
			let uv = null;
			for ( let v = 0.02; v < 1 && ! uv; v += 0.02 ) for ( let u = 0.02; u < 1; u += 0.02 ) { const a = sc.hit( u, v, {} ); if ( a && a.type === 'marsTalk' ) { uv = [ u, v ]; break; } }
			if ( ! uv ) return { uv };
			const p = q.center.clone().addScaledVector( q.right, ( uv[ 0 ] - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - uv[ 1 ] ) * q.h );
			k.feet.x = q.center.x; k.feet.z = q.center.z - 0.9;
			for ( let i = 0; i < 6; i ++ ) {

				await new Promise( ( r ) => requestAnimationFrame( r ) );
				const dx = p.x - k.eye.x, dy = p.y - k.eye.y, dz = p.z - k.eye.z;
				k.walkYaw = Math.atan2( - dx, - dz ); k.walkPitch = Math.atan2( dy, Math.hypot( dx, dz ) );

			}
			await new Promise( ( r ) => requestAnimationFrame( () => requestAnimationFrame( r ) ) );
			const chat = __app.marsChat, open = chat.open; let opened = 0, clicks = 0;
			chat.open = () => { opened ++; }; const was = k.onMarsClick; k.onMarsClick = () => { clicks ++; };
			const t = __app._interactTarget(); __app._interact();
			chat.open = open; k.onMarsClick = was;
			return { uv, t, opened, clicks };

		} );
		assert( button.uv && button.opened === 1 && button.clicks === 0, 'TALK on his display opens the chat: ' + JSON.stringify( button ) );

		// he walks to every place and back, and to the pilot: his whole moving body stays clear of the cabin, and on his floor
		await page.evaluate( () => __app.cockpit.setWalking( false ) ); // seated for his tour: the aisle is too narrow to pass a pilot in it
		const watch = () => page.evaluate( () => { const k = __app.cockpit, m = k.mars; window.__worst = { depth: 0 }; window.__off = 0; clearInterval( window.__iv ); window.__iv = setInterval( () => {

			const c = __tarsClash(); if ( c.depth > __worst.depth ) __worst = { ...c, x: m.x, z: m.z, mode: m.mode };
			const on = k.tars.walk.areas.some( ( a ) => m.x >= a.min[ 0 ] - 0.06 && m.x <= a.max[ 0 ] + 0.06 && m.z >= a.min[ 2 ] - 0.06 && m.z <= a.max[ 2 ] + 0.06 ) || Math.hypot( m.x - k.tars.base.x, m.z - k.tars.base.z ) < 0.5;
			if ( ! on ) __off ++;

		}, 40 ); } );
		const state = () => page.evaluate( () => { const m = __app.cockpit.mars; return { mode: m.mode, moving: m.moving, x: m.x, z: m.z }; } );
		const until = async ( done, label, shotAt = - 1 ) => {

			for ( let i = 0; i < 60; i ++ ) {

				await page.waitForTimeout( 1000 );
				const s = await state();
				if ( i === shotAt ) await page.screenshot( { path: `${ out }/ranger_tars_walk.png` } );
				if ( done( s ) ) {

					const w = await page.evaluate( () => ( { worst: __worst, off: __off } ) );
					assert( w.worst.depth < 0.002, label + ': nothing of the cabin passes through him: ' + JSON.stringify( w.worst ) );
					assert.equal( w.off, 0, label + ': he stays on his floor' );
					return s;

				}

			}

			assert.fail( label + ': not done in a minute: ' + JSON.stringify( await state() ) );

		};
		await page.evaluate( () => { __app.cockpit.mars.pinned = false; } );
		for ( const spot of [ 'aft', 'bow', 'window', 'portWindow' ] ) {

			await watch();
			assert( await page.evaluate( ( s ) => __app.cockpit.mars.command( 'goto', s ), spot ), 'he takes a walk to ' + spot );
			const there = await until( ( s ) => s.mode === 'stay' && ! s.moving, 'to ' + spot );
			const p = await page.evaluate( ( s ) => __app.cockpit.mars.spotPose( s ), spot );
			assert( Math.hypot( there.x - p.x, there.z - p.z ) < 0.1, 'he arrives at ' + spot + ': ' + JSON.stringify( [ there, p ] ) );
			await watch();
			await page.evaluate( () => __app.cockpit.mars.command( 'dock' ) );
			await until( ( s ) => s.mode === 'docked', 'from ' + spot + ' home' );

		}
		// the pilot stands by the port seat's back, looking aft, and calls him
		await page.evaluate( () => { const k = __app.cockpit; k.setWalking( true ); k.feet.x = 0.3; k.feet.z = 1.2; k.walkYaw = Math.PI - 0.25; k.walkPitch = - 0.2; } );
		await frames( page, 10 );
		await watch();
		assert( await page.evaluate( () => __app.cockpit.mars.command( 'come' ) ), 'he comes when called' );
		await until( ( s ) => ! s.moving && s.mode !== 'docked', 'the walk to the pilot', 2 );
		const gap = await page.evaluate( () => { const k = __app.cockpit; return Math.hypot( k.mars.x - k.feet.x, k.mars.z - k.feet.z ); } );
		assert( gap > 0.7 && gap < 2.2, 'he stops short of the pilot: ' + gap.toFixed( 2 ) + ' m' );
		await watch();
		await page.evaluate( () => __app.cockpit.mars.command( 'dock' ) );
		await until( ( s ) => s.mode === 'docked', 'the walk home' );
		await page.evaluate( () => clearInterval( window.__iv ) );

		// he knows which ship he is aboard, through a swap and back; one TARS shown at a time, the model fetched once
		const craft = () => page.evaluate( async () => ( await import( '/src/mars/context.js' ) ).snapshot( __app ).craft );
		assert.equal( await craft(), 'Ranger', 'he says the ship is the Ranger' );
		const ranger = await page.evaluateHandle( () => __app.cockpit );
		await page.evaluate( () => __app.shipChoice.set( 'asterline' ) );
		await frames( page, 30 );
		await page.waitForFunction( () => __app.cockpit.tarsParts && __app.cockpit.tarsParts.length > 0, null, { timeout: 60000 } );
		const aboard = await page.evaluate( ( r ) => ( { other: __app.cockpit !== r, body: !! __app.cockpit.mars && __app.cockpit.mars !== r.mars, hidden: ! r.ship.group.visible, painter: __app.cockpit.screens.mars === r.screens.mars } ), ranger );
		assert( aboard.other && aboard.body && aboard.hidden && aboard.painter, 'on the Asterline its own TARS stands, the Ranger\'s is hidden, and one display painter serves both: ' + JSON.stringify( aboard ) );
		assert.equal( await craft(), 'Asterline 07', 'he says the ship is the Asterline' );
		await page.evaluate( () => __app.shipChoice.set( 'ranger' ) );
		await frames( page, 30 );
		const back = await page.evaluate( ( r ) => ( { same: __app.cockpit === r, docked: r.mars.docked, shown: r.ship.group.visible } ), ranger );
		assert( back.same && back.docked && back.shown, 'back on the Ranger its TARS is where he was left: ' + JSON.stringify( back ) );
		assert.equal( requests.filter( ( u ) => /\/tars\/tars\.glb/.test( u ) ).length, 1, 'his model is fetched once for both ships' );
		await ctx.close();

		// his model refused: no TARS aboard ( nothing to see, so nothing walks, blocks, answers a click or takes a command )
		{

			const { ctx, page } = await open( { w: 1440, h: 900 }, '/?ship=ranger&prologue=0&mode=cockpit&mars=roam' );
			await page.route( /\/tars\/tars\.glb/, ( r ) => r.fulfill( { status: 404, body: '' } ) );
			await ready( page );
			await page.evaluate( () => __app.cockpit.tarsReady );
			const none = await page.evaluate( async () => {

				const k = __app.cockpit, q = k.quads.mars;
				k.setWalking( true );
				k.feet.x = q.center.x; k.feet.z = q.center.z - 1.2; k.walkYaw = Math.PI; k.walkPitch = - 0.3;
				for ( let i = 0; i < 20; i ++ ) await new Promise( ( r ) => requestAnimationFrame( r ) );
				const walk = __app._marsAction ? __app._marsAction( { type: 'walk', what: 'come' } ) : false;
				return { mars: k.mars, shown: k.meshes.mars.visible, target: __app._interactTarget(), walk };

			} );
			assert( none.mars === null && ! none.shown && ! ( none.target && /TARS/.test( none.target.text ) ) && ! none.walk, 'without his model there is no TARS aboard: ' + JSON.stringify( none ) );
			await ctx.close();

		}
		console.log( 'tars: docked by the bay and walked to every place, the pilot and home clear of the cabin, prompt, TALK and ship name right, swapped both ways, absent without his model' );

	}

	assert.equal( errors.length, 0, 'no page errors: ' + errors.slice( 0, 3 ).join( ' | ' ) );
	console.log( 'ranger: all pass. Shots in ' + out );

} finally {

	await browser.close();
	await server.close();

}
