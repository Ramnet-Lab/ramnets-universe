// Review shots of every crew station against the real relay ( node test/stations-relay-shots.mjs ): the ship travels to each system
// ( SYSTEMS=karpathy,ocornut,torvalds by default: charted with no recent events, uncharted, busy ), sits at each station and zooms its
// panes, and writes what each station's data held to report.json. OUT ( default /tmp/station-shots ), TEST_PORT. Reads GitHub live.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5461 ), out = process.env.OUT || '/tmp/station-shots';
const SYSTEMS = ( process.env.SYSTEMS || 'karpathy,ocornut,torvalds' ).split( ',' );
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const report = {};

try {

	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
	page.on( 'request', ( r ) => { if ( r.url().includes( 'api.github.com' ) ) console.log( 'PUBLIC API READ', r.url() ); } );
	// the relay answers only the site's own origin ( holo-relay ALLOWED_ORIGINS ), not a local dev server: the harness forwards each relay
	// read from node with RELAY_ORIGIN ( default the site's ) and hands the answer to the page. The page still reads only the relay
	const RELAY_ORIGIN = process.env.RELAY_ORIGIN || 'https://ramnet-lab.github.io';
	await page.route( 'https://browser.ultronb.com/gh/**', async ( route ) => {

		try {

			const r = await route.fetch( { headers: { ...route.request().headers(), origin: RELAY_ORIGIN } } );
			await route.fulfill( { response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*' } } );

		} catch ( e ) { await route.abort().catch( () => {} ); }

	} );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 180000 } );
	await page.evaluate( () => { __app.setHolo( false ); __app.ui.setKeys( false, false ); } );
	const shot = async ( name, ms = 1500 ) => { await page.waitForTimeout( ms ); await page.screenshot( { path: `${ out }/${ name }.png` } ); };

	for ( const login of SYSTEMS ) {

		const ok = await page.evaluate( async ( login ) => {

			const app = __app;
			if ( app.world.login !== login ) app.travel( login );
			const t0 = performance.now();
			while ( ( app._travel || app.world.login !== login ) && performance.now() - t0 < 120000 ) await new Promise( ( r ) => setTimeout( r, 200 ) );
			return app.world.login === login;

		}, login );
		if ( ! ok ) { console.log( 'could not reach', login ); continue; }
		// stand up and sit at each station in turn ( the bridge mounts the stations; entering the system asks for the account )
		await page.evaluate( () => { __app.setWalking( true ); __app.setWalking( false, 'crew:comms' ); } );
		await page.waitForFunction( ( login ) => {

			const d = __app.cockpit && __app.cockpit.crew && __app.cockpit.crew.deck;
			return !! d;

		}, login, { timeout: 60000 } ).catch( () => {} );
		await page.waitForTimeout( 15000 ); // the account, then the charted worlds' records one at a time
		report[ login ] = await page.evaluate( async ( login ) => {

			const data = await import( '/src/cockpit/stations/data.js' );
			const a = data.account( login, { peek: true } ), s = data.signals( login, { peek: true } );
			const w = __app.world;
			return { account: a.status, repos: a.data && a.data.repos.length, publicRepos: a.data && a.data.publicRepos, stars: a.data && a.data.stars, followers: a.data && a.data.followers,
				feed: s.list.length, from: s.from, feedStatus: s.status, charted: w.bodies.filter( ( b ) => b.repo ).length, live: w.bodies.filter( ( b ) => b.repo && b.repo.live ).length,
				starred: a.data && a.data.starred ? a.data.starred.length : null, noPush: w.bodies.filter( ( b ) => b.repo && ! b.repo.pushed ).map( ( b ) => b.repo.full ) };

		}, login );
		console.log( login, JSON.stringify( report[ login ] ) );
		for ( const [ st, panes ] of [ [ 'comms', [ 'feed', 'channels' ] ], [ 'nav', [ 'route', 'log' ] ], [ 'survey', [ 'scan', 'target' ] ], [ 'archive', [ 'stacks', 'dossier' ] ], [ 'eng', [ 'main' ] ] ] ) {

			await page.evaluate( ( st ) => { __app.setWalking( true ); __app.setWalking( false, 'crew:' + st ); }, st );
			await page.waitForTimeout( 2500 );
			for ( const id of panes ) {

				await page.evaluate( ( n ) => __app.cockpit.zoomTo( n ), `crew_${ st }_${ id }` ); await shot( `${ login }_${ st }_${ id }`, 2800 );
				await page.evaluate( () => __app.cockpit.zoomTo( null ) ); await page.waitForTimeout( 1200 );

			}

		}

	}

} finally {

	await writeFile( `${ out }/report.json`, JSON.stringify( report, null, 1 ) );
	await browser.close();
	await server.close();

}
