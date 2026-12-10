// Screenshots of varied systems reached by travel: small, large, many branches ( moons of the planet with the most ),
// wormhole-heavy, a fork-heavy account from the ( mocked ) GitHub API, and home. Run: node test/systems-shots.mjs
// Writes test/.shots/systems/*.png and prints each system's planets ( archetype, moons / true branch count ) and wormholes.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const OUT = process.env.SHOT_DIR || resolve( root, 'test/.shots/systems' );
mkdirSync( OUT, { recursive: true } );
const PORT = Number( process.env.TEST_PORT || 5322 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

const SYSTEMS = [
	[ 'small', 'jackjack' ],
	[ 'large', 'karpathy' ],
	[ 'many-branches', 'jaredpalmer' ],
	[ 'wormhole-heavy', 'wooorm' ],
	[ 'fork-heavy-api', 'forky-shot' ],
	[ 'home', 'Ramnet-Lab' ]
];

// a fork-heavy account the graph does not hold: 12 repos, 8 of them forks, two archived
async function mockApi( page ) {

	await page.route( 'https://browser.ultronb.com/gh/**', async ( route ) => {

		const u = route.request().url();
		const login = 'forky-shot';
		if ( ! u.includes( '/users/' + login ) ) { await route.fulfill( { status: 404, contentType: 'application/json', body: '{"message":"Not Found"}' } ); return; } // the home refresh and the rest: the bundled data ( a 404, not a dead relay )
		let body;
		if ( u.includes( '/following' ) ) body = [ 'karpathy', 'paultag', 'jeffheaton', 'gchq', 'nobody-out-there' ].map( ( l ) => ( { login: l } ) );
		else if ( u.includes( '/repos' ) ) body = Array.from( { length: 12 }, ( _, i ) => ( { name: [ 'linux', 'llama.cpp', 'react', 'neovim', 'dotfiles', 'vpn-config', 'stock-bot', 'whisper', 'my-site', 'audio-lab', 'old-notes', 'kernel-hacks' ][ i ], full_name: login + '/' + [ 'linux', 'llama.cpp', 'react', 'neovim', 'dotfiles', 'vpn-config', 'stock-bot', 'whisper', 'my-site', 'audio-lab', 'old-notes', 'kernel-hacks' ][ i ], stargazers_count: i * 3, language: [ 'C', 'C++', 'JavaScript', 'Lua', 'Shell', 'Go', 'Python', 'Python', 'HTML', 'Rust', null, 'C' ][ i ], description: '', owner: { login }, default_branch: 'main', html_url: 'https://github.com/' + login, fork: i < 8, archived: i === 10 || i === 4, size: 1000 * i, forks_count: i % 3, topics: [] } ) );
		else body = { login, name: 'Forky', bio: '', avatar_url: '', followers: 5, following: 5, public_repos: 12, type: 'User' };
		await route.fulfill( { status: 200, contentType: 'application/json', body: JSON.stringify( body ) } );

	} );

}

try {

	const ctx = await browser.newContext( { viewport: { width: 1280, height: 800 } } );
	const page = await ctx.newPage();
	page.on( 'pageerror', ( e ) => console.error( '[page exception]', e.message ) );
	await mockApi( page );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&ui=1` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	await page.evaluate( () => { window.__app.adaptive = false; } );

	for ( const [ tag, login ] of SYSTEMS ) {

		if ( await page.evaluate( ( l ) => window.__app.world.login !== l, login ) ) {

			await page.evaluate( ( l ) => window.__app.travel( l ), login );
			await page.waitForFunction( ( l ) => ! window.__app._travel && window.__app.world.login === l, login, { timeout: 120000 } );

		}

		// the planet with the most branches, selected so its moons show
		const info = await page.evaluate( () => {

			const w = window.__app.world;
			const bodies = w.bodies.filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' );
			const top = bodies.slice().sort( ( a, b ) => ( b.repo.branchCount ?? b.repo.branches?.length ?? 0 ) - ( a.repo.branchCount ?? a.repo.branches?.length ?? 0 ) )[ 0 ];
			if ( top ) window.__app.selectByName( top.repo.name );
			return {
				login: w.login, repoTotal: w.repoTotal,
				bodies: bodies.map( ( b ) => `${ b.kind === 'fork' ? 'fork ' : '' }${ b.repo.name } ${ b.params.surface }${ b.params.ring ? ' ringed' : '' } ${ ( b.repo.branches || [] ).length }/${ b.repo.branchCount ?? '?' }` ),
				wormholes: w.bodies.filter( ( b ) => b.kind === 'wormhole' ).map( ( b ) => b.login ),
				selected: top ? top.repo.name : null
			};

		} );
		await wait( 2500 );
		const moons = await page.evaluate( () => window.__app.world.bodies.filter( ( b ) => b.kind === 'moon' ).length );
		const file = `${ OUT }/${ tag }.png`;
		await page.screenshot( { path: file } );
		console.log( `\n${ tag } ( ${ info.login } ): ${ info.bodies.length } of ${ info.repoTotal } repos shown, ${ moons } moons on ${ info.selected }, wormholes ${ info.wormholes.join( ', ' ) || 'none' }\n  ${ info.bodies.join( '\n  ' ) }\n  -> ${ file }` );
		await page.evaluate( () => window.__app.selectByName( null ) );

	}

	await ctx.close();

} finally {

	await browser.close();
	await server.close();

}
