// Post-processing review shots and GPU timings: node test/post-shots.mjs [outDir] [view ...]
//   views: seated, bridge ( standing at the front of the bridge ), aft ( the aft deck ), chase ( outside, near the hole ),
//   system ( outside, in a star system ). Each view is shot with the ambient occlusion on and off ( post.aoEnabled ) and as before this work, and the
//   post passes are timed with GPU timestamps ( median ms over 40 frames, per pass ). PHONE=1: a 390x844 touch view at dpr 3
//   ( AO off by default there, so the on shot forces it ). QS adds query parameters ( default &scale=0.7 ).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5334 );
const args = process.argv.slice( 2 );
const out = args[ 0 ] && args[ 0 ].includes( '/' ) ? args.shift() : '/tmp/post';
mkdirSync( out, { recursive: true } );
const only = args;
const PHONE = !! process.env.PHONE;
const QS = process.env.QS ?? '&scale=0.7';
const VIEW = PHONE ? { width: 390, height: 844, dpr: 3 } : { width: 1440, height: 900, dpr: 2 };

const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// GPU cost of the post stages: each stage recorded K times into one submit, timed to onSubmittedWorkDone, minus an empty
// submit ( GPU timestamps on a GPU shared with other work measured the time slices, not the passes ). ms per run, the fastest of 9
// ( the machine runs other GPU work: the minimum is the least disturbed ).
const profile = async ( page, K = 24 ) => page.evaluate( async ( K ) => {

	const { GPU } = await import( '/src/engine/gpu/GPU.js' );
	const { Texture } = await import( '/src/engine/gpu/Texture.js' );
	const post = __app.post;
	const W = post._outW, H = post._outH;
	const tgt = new Texture( { label: 'bench out', width: W, height: H, format: post.outputFormat, usage: [ 'render', 'sample' ] } );
	const view = tgt.view( { dimension: '2d', mipLevelCount: 1 } );
	const CLR = [ 0, 0, 0, 0 ];
	const stages = {
		empty: () => {},
		final: () => post._finalPass.render( { colorViews: [ view ], clear: CLR } ),
		screens: () => post.screens.render( view, W, H ),
		taau: () => post.taau._resolve[ 0 ].render( { colorViews: post.taau.history[ 1 ].textures, clear: CLR } ),
		aa: () => post.aa.render( post.aaMode === 'taa' ? 'smaa' : post.aaMode, post.taau.history[ 1 ].textures[ 0 ] ),
	};
	if ( post._aoBuilt ) stages.ao = () => {

		post._aoDepthPass.render( { colorViews: [ post.aoDepth.texture ], clear: CLR } );
		post.gtao.render();
		post._aoBlurXPass.render( { colorViews: [ post.aoBlurX.texture ], clear: CLR } );
		post._aoBlurYPass.render( { colorViews: [ post.aoBlurY.texture ], clear: CLR } );
		post._beautyPass.render( { colorViews: [ post.beauty.texture ], clear: CLR } );

	};
	const once = async ( fn ) => {

		await GPU.queue.onSubmittedWorkDone();
		GPU.submit();
		await GPU.queue.onSubmittedWorkDone();
		const t0 = performance.now();
		for ( let k = 0; k < K; k ++ ) fn();
		GPU.submit();
		await GPU.queue.onSubmittedWorkDone();
		return performance.now() - t0;

	};
	const r = {};
	for ( const [ name, fn ] of Object.entries( stages ) ) {

		const t = [];
		for ( let i = 0; i < 9; i ++ ) t.push( await once( fn ) );
		r[ name ] = Math.min( ...t ); // the least contended run

	}

	const out = {};
	for ( const k in r ) if ( k !== 'empty' ) out[ k ] = +Math.max( 0, ( r[ k ] - r.empty ) / K ).toFixed( 3 );
	out.drawn = post.screens.drawn;
	tgt.destroy && tgt.destroy();
	return out;

}, K );

const walkTo = ( page, path, yaw ) => page.evaluate( ( { path, yaw } ) => {

	const c = __app.cockpit;
	c.setWalking( true );
	c.feet.set( ...c._walk.seat );
	for ( const [ x, z ] of path ) {

		const tz = z + 3.4;
		for ( let i = 0; i < 2400 && Math.hypot( c.feet.x - x, c.feet.z - tz ) > 0.045; i ++ ) {

			__app.ship.updateDoors( 1 / 60, c.feet );
			c.walkYaw = Math.atan2( c.feet.x - x, c.feet.z - tz );
			c.walkStep( 1 / 60, 1, 0, false, 0, 0 );

		}

	}

	c.walkYaw = yaw; c.walkPitch = - 0.12;

}, { path, yaw } );

const VIEWS = {
	seated: { mode: 'cockpit' },
	bridge: { mode: 'cockpit', setup: async ( page ) => {

		await page.evaluate( () => { const c = __app.cockpit; c.setWalking( true ); c.feet.set( ...c._walk.seat ); c.feet.x += 0.75; c.feet.z += 0.15; c.walkYaw = 0.2; c.walkPitch = - 0.12; } );

	} },
	aft: { mode: 'cockpit', setup: async ( page ) => {

		await page.evaluate( () => {

			const c = __app.cockpit;
			c.setWalking( true );
			c.feet.set( ...c._walk.seat ); c.walkYaw = Math.PI; c.walkPitch = 0;
			for ( let i = 0; i < 70; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );
			for ( let i = 0; i < 56; i ++ ) c.walkStep( 1 / 60, 0, - 1, false, 0, 0 );
			for ( let i = 0; i < 130; i ++ ) c.walkStep( 1 / 60, 1, 0, false, 0, 0 );

		} );

	} },
	engine: { mode: 'cockpit', setup: ( page ) => walkTo( page, [ [ 0, 2 ], [ 0, 7.5 ], [ 0, 10.1 ], [ 0, 16 ] ], 0 ) },
	chase: { mode: 'chase' },
	system: { mode: 'chase', setup: async ( page ) => {

		await page.evaluate( async () => { const a = __app; await a.world.galaxy.ensureFull(); const acc = a.world.galaxy.accounts.get( 'torvalds' ); if ( acc ) acc.dp = 40; a._swapSystem( 'torvalds', true ); } );

	} },
};

const rows = [];
try {

	for ( const [ name, v ] of Object.entries( VIEWS ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const ctx = await browser.newContext( { viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.dpr, colorScheme: 'dark', hasTouch: PHONE, isMobile: PHONE } );
		const page = await ctx.newPage();
		page.setDefaultTimeout( 120000 );
		page.on( 'pageerror', ( e ) => console.log( `[${ name } exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' && ! /unload/.test( m.text() ) ) console.log( `[${ name } error] ${ m.text() }` ); } );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=${ v.mode }${ QS }` );
		await page.waitForFunction( () => window.__app && __app.revealed && __app.engine.frame > 60, null, { timeout: 120000 } );
		await page.evaluate( () => { __app.ui.setKeys( false, false ); window.__resetFlight && __resetFlight(); } );
		if ( v.setup ) await v.setup( page );
		await page.waitForTimeout( 3000 );
		const defaultAO = await page.evaluate( () => __app.post.aoEnabled );
		if ( process.env.AOVIEW ) {

			await page.evaluate( () => { __app.post.aoEnabled = true; __app.post.params.aoView.value = 1; } );
			await page.waitForTimeout( 1500 );
			await page.screenshot( { path: `${ out }/post_${ PHONE ? 'phone_' : '' }${ name }_aoview.png` } );
			await page.evaluate( () => { __app.post.params.aoView.value = 0; } );

		}
		// after ( AO on, crisp screens ), no AO, and before ( neither: the chain as it was, but for the 2x screen canvases )
		for ( const [ tag, ao, crisp ] of [ [ 'aoon', true, true ], [ 'aooff', false, true ], [ 'before', false, false ] ] ) {

			await page.evaluate( ( [ on, c ] ) => { __app.post.aoEnabled = on; __app.post.screens.enabled = c; }, [ ao, crisp ] );
			await page.waitForTimeout( 1500 );
			const file = `${ out }/post_${ PHONE ? 'phone_' : '' }${ name }_ao${ ao ? 'on' : 'off' }.png`;
			await page.screenshot( { path: file } );
			const t = await profile( page );
			const q = await page.evaluate( () => ( { scale: __app.renderScale, dpr: __app.engine.renderScale, gpuMs: +( __app.gpuMs ?? 0 ).toFixed( 2 ) } ) );
			rows.push( { view: name, tag, aa: await page.evaluate( () => __app.post.aaMode ), ...q, ...Object.fromEntries( Object.entries( t ).map( ( [ k, x ] ) => [ k === 'drawn' ? k : k + 'Ms', x ] ) ) } );
			console.log( `${ name } ${ tag }: ${ file } ${ JSON.stringify( t ) }` );

		}

		await page.evaluate( ( on ) => { __app.post.aoEnabled = on; __app.post.screens.enabled = true; }, defaultAO );
		await ctx.close();

	}

} finally {

	await browser.close();
	await server.close();

}

console.table( rows );
writeFileSync( `${ out }/post${ PHONE ? '_phone' : '' }.json`, JSON.stringify( rows, null, 1 ) );
