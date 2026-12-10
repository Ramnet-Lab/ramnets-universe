// Galaxy jump review shots: node test/galaxy-jump-shots.mjs [outDir] [tag]
// Cockpit, the galaxy screen zoomed, another system selected ( its links ), a course set, then after the jump; and the 2D chart.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { siteGraph } from './site-graph.mjs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const out = process.argv[ 2 ] || '/tmp';
const tag = process.argv[ 3 ] || 'gj';
const PORT = Number( process.env.TEST_PORT || 5231 );
const server = await createServer( { root, logLevel: 'error', plugins: [ siteGraph() ], server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {

	const ctx = await browser.newContext( { viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 } );
	const page = await ctx.newPage();
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => __app.galaxy.ensureFull() );
	const look = async ( k ) => page.evaluate( async ( k ) => { const { cockpitView } = await import( '/src/cockpit/layout.js' ); const c = __app.cockpit, q = c.quads[ k ]; c.yawT = Math.atan2( - q.center.x, - q.center.z ); c.pitchT = Math.atan2( q.center.y, Math.hypot( q.center.x, q.center.z ) ) - cockpitView( c.aspect ).pitch; }, k );
	await look( 'galaxy' );
	await page.waitForTimeout( 1500 );
	const shot = async ( n ) => { const p = `${ out }/${ tag }_${ n }.png`; await page.screenshot( { path: p } ); console.log( p ); await screens( n ); };
	// the galaxy and NAV screens' own canvases, as painted
	const { writeFileSync } = await import( 'node:fs' );
	const screens = async ( n ) => { for ( const k of [ 'galaxy', 'nav' ] ) { const d = await page.evaluate( ( k ) => { const s = __app.cockpit && __app.cockpit.screens[ k ]; if ( ! s || ! s.canvas ) return null; const c = s.canvas; if ( c.convertToBlob ) return null; return c.toDataURL( 'image/png' ); }, k ); if ( d ) writeFileSync( `${ out }/${ tag }_${ n }_${ k }.png`, Buffer.from( d.split( ',' )[ 1 ], 'base64' ) ); } };
	await shot( '1_screen' );
	const step = process.env.STEPS ? process.env.STEPS.split( ',' ) : [];
	const info = await page.evaluate( () => ( { here: __app.world.login, root: __app.galaxy.root, wh: __app.anomaliesList().filter( ( a ) => a.kind === 'wormhole' ).map( ( a ) => a.login ).slice( 0, 6 ) } ) );
	console.log( JSON.stringify( info ) );
	// the chart, another system: a wormhole neighbour of a neighbour
	const other = await page.evaluate( () => { const g = __app.galaxy, s = g.system( __app.world.login ); for ( const l of s.wormholes ) { const t = g.system( l ); const far = t && t.wormholes.find( ( x ) => x !== __app.world.login && ! s.wormholes.includes( x ) ); if ( far ) return far; } return s.wormholes[ 0 ]; } );
	console.log( 'other', other );
	await page.evaluate( () => __app.ui.openChart() );
	await page.waitForTimeout( 800 );
	await page.evaluate( ( l ) => __app.ui.chart.select( l ), other );
	await page.waitForTimeout( 800 );
	await shot( '2_chart_sel' );
	if ( await page.evaluate( () => typeof __app.setCourseSystem === 'function' ) ) {

		await page.evaluate( () => __app.galaxy.ensureFull() ); await page.evaluate( ( l ) => __app.ui.chart.select( l ), other ); await page.waitForTimeout( 300 ); await shot( '2b_chart_sel' );

		await page.evaluate( () => { const b = document.querySelector( '[data-course]' ); if ( b ) b.click(); } );
		await page.waitForTimeout( 800 );
		await shot( '3_chart_route' );
		await page.evaluate( () => __app.ui.openChart && __app.ui.mode === 'galaxy' && __app.ui._toggleGalaxy( false ) );
		await page.waitForTimeout( 800 );
		await look( 'galaxy' ); await page.waitForTimeout( 1200 );
		await shot( '4_screen_route' );
		// cost: the feed's galaxy update with a course, and a chart redraw with a selection and its route, in ms
		console.log( 'perf', JSON.stringify( await page.evaluate( () => {

			const f = __app._ckFeed, sc = __app.cockpit.screens, N = 400;
			let t = performance.now(); for ( let i = 0; i < N; i ++ ) f._galaxy( sc.galaxy, sc.nav ); const feed = ( performance.now() - t ) / N;
			const ch = __app.ui.chart; ch.active = true; ch._size(); const keep = __app.courseSystem; ch.selected = null; const st0 = __app.courseSystem; __app.courseSystem = null; t = performance.now(); for ( let i = 0; i < 40; i ++ ) ch.redraw(); const base = ( performance.now() - t ) / 40; __app.courseSystem = st0; ch.select( keep );
			t = performance.now(); for ( let i = 0; i < 40; i ++ ) ch.redraw(); const draw = ( performance.now() - t ) / 40;
			ch.active = false;
			return { feedMs: +feed.toFixed( 4 ), chartRedrawBaseMs: +base.toFixed( 3 ), chartRedrawMs: +draw.toFixed( 3 ), ckFeedMs: +( f.ms || 0 ).toFixed( 3 ), screensMs: +__app.cockpit.ms.toFixed( 3 ) };

		} ) ) );
		await look( 'nav' ); await page.waitForTimeout( 1200 );
		await shot( '5_nav_route' );
		// the jump: the panel's JUMP, which chains through every hop
		const dest = await page.evaluate( () => __app.courseSystem );
		await page.evaluate( () => __app._cockpitAction( { type: 'courseJump' } ) );
		await page.waitForTimeout( 1200 );
		await shot( '5b_in_jump' );
		await screens( '5c_mid' );
		await page.waitForFunction( ( d ) => __app.world.login === d && ! __app._travel, dest, { timeout: 120000 } );
		await page.waitForTimeout( 800 );
		await look( 'galaxy' ); await page.waitForTimeout( 1500 );
		console.log( 'arrived', await page.evaluate( () => __app.world.login ) );
		await shot( '6_after_jump' );
		await page.evaluate( () => __app.ui.openChart() ); await page.waitForTimeout( 900 ); await shot( '7_chart_after' );

	}

} finally { await browser.close(); await server.close(); }
