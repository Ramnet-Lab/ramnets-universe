// Cockpit screen review shots: node test/cockpit-shots.mjs [outDir] [desktop|phone ...]
//   overview at two moments a few seconds apart ( the values should change ), then each screen zoomed in by a real click on it,
//   and the overview again after zooming back out. QS=&embed=1 adds query parameters, SCREENS=nav,flight picks the screens.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5331 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp';
mkdirSync( out, { recursive: true } );
const only = args;
const EXTRA = process.env.QS || '';
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr:false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const VIEWS = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844, touch: true } };
const KEYS = ( process.env.SCREENS || 'worlds,nav,flight,galaxy,clocks,mars' ).split( ',' );

const gpuErrors=[];
try {

	for ( const [ name, s ] of Object.entries( VIEWS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: s.w, height: s.h }, colorScheme: 'dark', deviceScaleFactor: s.touch ? 2 : 1, hasTouch: !! s.touch, isMobile: !! s.touch } );
		const page = await ctx.newPage();
		page.setDefaultTimeout(90000); // screenshot readback on the shared, loaded GPU
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if (/WebGPU:|WGSL error|pipeline.*failed/i.test(m.text())) gpuErrors.push(m.text()); if ( m.type() === 'error' ) console.log( `[${ name } error] ${ m.text() }` ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit${ EXTRA }` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 90000 } );
		await page.waitForTimeout( 1500 );
		if(process.env.CLEAN) await page.evaluate(()=>__app.ui.setKeys(false,false));
		await page.screenshot( { path: `${ out }/ck_${ name }_overview_a.png` } );
		await page.waitForTimeout( 4000 );
		await page.screenshot( { path: `${ out }/ck_${ name }_overview_b.png` } );
		console.log( `${ name } overview: ${ out }/ck_${ name }_overview_a.png ${ out }/ck_${ name }_overview_b.png` );
		// the planet card on the windshield glass, then with the head turned ( it stays on the glass ), then closed by Esc
		await page.evaluate( () => { const b = __app.world.bodies.filter( ( x ) => x.kind === 'planet' ); __app.selectByName( b[ Math.min( 3, b.length - 1 ) ].repo.name ); } );
		await page.waitForTimeout( 2200 );
		await page.screenshot( { path: `${ out }/ck_${ name }_card.png` } );
		await page.evaluate( () => { __app.cockpit.yawT = 0.32; __app.cockpit.pitchT = 0.1; } );
		await page.waitForTimeout( 1200 );
		await page.screenshot( { path: `${ out }/ck_${ name }_card_look.png` } );
		await page.evaluate( () => { __app.cockpit.yawT = 0; __app.cockpit.pitchT = 0; } );
		await page.keyboard.press( 'Escape' );
		await page.waitForTimeout( 500 );
		console.log( `${ name } card: ${ out }/ck_${ name }_card.png ${ out }/ck_${ name }_card_look.png, closed by Esc: ${ await page.evaluate( () => __app.holo.card.hidden ) }` );
		for ( const k of KEYS.filter( ( k ) => [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ].includes( k ) ) ) {

			await page.evaluate( () => window.__resetFlight() ); // keep clear of the hole for the whole run
			let xy = await page.evaluate( ( k ) => __app.cockpit.screenCenter( k, innerWidth, innerHeight ), k );
			if ( s.touch || ! xy ) {

				// Centre phone targets above the thrust-button overlay; otherwise turn only for offscreen targets.
				await page.evaluate( async ( k ) => { const { cockpitView } = await import('/src/cockpit/layout.js'); const c = __app.cockpit, q = c.quads[ k ]; c.yawT = Math.atan2( - q.center.x, - q.center.z ); c.pitchT = Math.atan2(q.center.y,Math.hypot(q.center.x,q.center.z))-cockpitView(c.aspect).pitch; }, k );
				await page.waitForTimeout( 900 );
				xy = await page.evaluate( ( k ) => __app.cockpit.screenCenter( k, innerWidth, innerHeight ), k );

			}

			if ( ! xy ) { console.log( `${ name } ${ k }: not on screen` ); continue; }
			if ( s.touch ) await page.touchscreen.tap( xy[ 0 ], xy[ 1 ] ); else await page.mouse.click( xy[ 0 ], xy[ 1 ] );
			await page.waitForTimeout( 1800 );
			if ( ! s.touch ) await page.mouse.move( 3, 3 );
			await page.screenshot( { path: `${ out }/ck_${ name }_zoom_${ k }.png` } );
			const info = await page.evaluate( () => ( { mode: __app.mode, zoom: __app.cockpit.zoomName, k: +__app.cockpit.zoomK.toFixed( 2 ), near: __app.camera.near, feedMs: +( __app._ckFeed?.ms || 0 ).toFixed( 3 ), screensMs: +__app.cockpit.ms.toFixed( 3 ) } ) );
			console.log( `${ name } ${ k }: ${ JSON.stringify( info ) } ${ out }/ck_${ name }_zoom_${ k }.png` );
			if(info.zoom!==k || info.k<0.99) throw new Error(`${name} ${k}: screenshot must show a completed real-click zoom`);
			if ( s.touch && info.zoom && await page.evaluate( () => __app.cockpit.zoomPanMax > 0 ) ) {

				// pan across a screen wider than the phone's view: a swipe to the left
				const cdp = await ctx.newCDPSession( page );
				const pt = ( x ) => [ { x, y: s.h / 2, id: 1 } ];
				await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt( s.w * 0.8 ) } );
				for ( let i = 1; i <= 10; i ++ ) { await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt( s.w * ( 0.8 - 0.06 * i ) ) } ); await page.waitForTimeout( 16 ); }
				await cdp.send( 'Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } );
				await page.waitForTimeout( 400 );
				await page.screenshot( { path: `${ out }/ck_${ name }_zoom_${ k }_pan.png` } );
				const pan = await page.evaluate( () => [ __app.cockpit.zoomPan, __app.cockpit.zoomPanMax, __app.cockpit.zoomName ] );
				console.log( `${ name } ${ k } pan: ${ JSON.stringify( pan ) } ${ out }/ck_${ name }_zoom_${ k }_pan.png` );

			}
			await page.keyboard.press( 'Escape' );
			await page.evaluate( () => { __app.cockpit.yawT = 0; __app.cockpit.pitchT = 0; } );
			await page.waitForTimeout( 1600 );

		}

		await page.screenshot( { path: `${ out }/ck_${ name }_after.png` } );
		// Architectural views follow real collision-tested routes from the standing spawn.
		if ( name === 'desktop' ) {
			await page.evaluate( () => {
				__app.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
				__app.flight.update = () => {};
				__app.ship.position.set( 0, 4, 40 );
				__app.ship.lookAt( __app.ship.position.clone().set( 0, 0, 0 ) );
				__app.setHolo( false );
				const c = __app.cockpit;
				c.zoomTo( null ); c.setWalking( true );
				__app.ui.setWalking( true );
				for ( let i = 0; i < 220; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );
				for ( let i = 0; i < 56; i ++ ) c.walkStep( 1 / 60, 0, 1, false, 0, 0 );
				for ( let i = 0; i < 40; i ++ ) c.walkStep( 1 / 60, -1, 0, false, 0, 0 );
				c.walkYaw = 0; c.walkPitch = -0.04;
			} );
			await page.waitForTimeout( 1200 );
			await page.screenshot( { path: `${ out }/ck_desktop_front.png` } );
			console.log( 'standing front', await page.evaluate( () => __app.cockpit.feet.toArray() ) );
			// Furniture must hold up from walking views, including the console's formerly open back.
			for ( const view of [
				{ name: 'helm_front', feet: [0,-1.66,-3.45], target: [0,-0.75,-0.9] },
				{ name: 'helm_side', feet: [-1.9,-1.66,-1.6], target: [0,-0.65,-0.3] },
				{ name: 'chair_rear', feet: [1.65,-1.66,2], target: [0,-0.65,-0.3] },
				{ name: 'deck_reflections', feet: [-2.4,-1.66,-3.1], target: [0,-1.1,1.8] },
				{ name: 'mars_near', feet: [0.95,-1.66,0.3], target: [1.15,-0.62,-1.25] },
				{ name: 'mars_pass', feet: [2.3,-1.66,-2.6], target: [1.9,-1.0,1.6] },
				{ name: 'mars_from_bow', feet: [0.9,-1.66,-3.1], target: [0.6,-0.9,0.2] },
			] ) {
				await page.evaluate( v => {
					const c=__app.cockpit; c.feet.set(...v.feet);
					const d=v.target.map((x,i)=>x-v.feet[i]-(i===1?1.65:0));
					c.walkYaw=Math.atan2(-d[0],-d[2]); c.walkPitch=Math.asin(d[1]/Math.hypot(...d));
				}, view );
				await page.waitForTimeout(900);
				await page.screenshot({path:`${out}/ck_desktop_${view.name}.png`});
			}

			await page.evaluate( () => {
				const c = __app.cockpit;
				c.feet.set( ...c._walk.seat ); c.walkYaw = Math.PI; c.walkPitch = 0;
				for ( let i = 0; i < 70; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );
				for ( let i = 0; i < 56; i ++ ) c.walkStep( 1 / 60, 0, -1, false, 0, 0 );
				for ( let i = 0; i < 130; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );
			} );
			await page.waitForTimeout( 1200 );
			await page.screenshot( { path: `${ out }/ck_desktop_aft.png` } );
			console.log( 'aft cabin', await page.evaluate( () => __app.cockpit.feet.toArray() ) );
            // Traverse the new deck through the same collision and door controller used by WASD.
            await page.evaluate(()=>{
                const c=__app.cockpit;c.feet.set(...c._walk.seat);
                window.__walkHull=(x,z)=>{
                    const tx=x,tz=z+3.4;
                    for(let i=0;i<2400 && Math.hypot(c.feet.x-tx,c.feet.z-tz)>0.045;i++){
                        __app.ship.updateDoors(1/60,c.feet);
                        c.walkYaw=Math.atan2(c.feet.x-tx,c.feet.z-tz);
                        c.walkStep(1/60,1,0,false,0,0);
                    }
                    if(Math.hypot(c.feet.x-tx,c.feet.z-tz)>0.05)throw Error('Corridor route blocked: '+x+', '+z);
                };
                __walkHull(-1.3,2);__walkHull(0,2);c.walkYaw=Math.PI;c.walkPitch=0;
            });
            await page.waitForTimeout(3400);
            await page.screenshot({path:`${out}/ck_desktop_door_closed.png`});
            for(const view of [
                {name:'door_open',path:[[0,4.5]],yaw:Math.PI},
                {name:'corridor',path:[[0,7.5]],yaw:Math.PI},
                {name:'crew_room',path:[[0,13.0],[-2.5,13.0],[-2.5,10.1]],yaw:Math.PI/2},
                {name:'systems_room',path:[[0,10.1],[2.5,10.1]],yaw:-Math.PI/2},
                {name:'ghz_rack',path:[[2.7,8]],yaw:-Math.PI/2},
                {name:'engineering',path:[[2.5,10.1],[0,10.1],[0,16],[0,19]],yaw:-Math.PI/2},
                {name:'aft_common',path:[[0,22.4]],yaw:0},
            ]){
                await page.evaluate(v=>{for(const p of v.path)__walkHull(...p);__app.cockpit.walkYaw=v.yaw;__app.cockpit.walkPitch=0;},view);
                await page.waitForTimeout(1000);
                await page.screenshot({path:`${out}/ck_desktop_${view.name}.png`});
                console.log('corridor',view.name,await page.evaluate(()=>({feet:__app.cockpit.feet.toArray(),doors:__app.ship.doors.open})));
            }

		}
		await ctx.close();

	}
	// The actual far-out opening, not a manually placed ship against the normal system.
	if ( ! only.length || only.includes( 'desktop' ) || only.includes('opening') ) {
		const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
		page.setDefaultTimeout(90000);
		await page.goto( `http://127.0.0.1:${ PORT }/?mode=cockpit&embed=1&scale=1` );
		await page.waitForFunction( () => window.__app?.cockpit && __app.engine.frame > 70, null, { timeout: 90000 } );
		if(process.env.CLEAN) await page.evaluate(()=>__app.ui.setKeys(false,false));
		await page.screenshot( { path: `${ out }/ck_opening.png` } );
		await page.close();
	}

if(gpuErrors.length)throw Error('GPU validation failed: '+gpuErrors[0]);
} finally {

	await browser.close();
	await server.close();

}
