// Node test for src/data/gh.js, the GitHub relay with its direct fallback: node test/gh-unit.mjs
// Every fetch is mocked: nothing here touches the network. Exit code 1 on a failure.
import { ghFetch, ghAllowed, ghConfig, ghBase, ghRelayDown, GH_API, GH_RELAY, GH_BACKOFF_MS } from '../src/data/gh.js';

let failed = 0;
function check( name, ok, detail = '' ) {

	console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( detail ? ': ' + detail : '' ) );
	if ( ! ok ) failed ++;

}

const SITE = { hostname: 'ramnet-lab.github.io', search: '' };
const json = ( body, status = 200, headers = {} ) => new Response( JSON.stringify( body ), { status, headers } );

// a mock that answers the relay with `relay` ( a status, 'down' for a network error ) and GitHub with 200
function mock( relay ) {

	const calls = [];
	const fn = async ( url, init ) => {

		calls.push( url );
		if ( url.startsWith( GH_API ) ) return json( { from: 'api' } );
		if ( relay === 'down' ) throw new TypeError( 'Failed to fetch' );
		if ( relay === 'hang' ) return new Promise( ( _, reject ) => init.signal.addEventListener( 'abort', () => reject( new DOMException( 'aborted', 'AbortError' ) ) ) );
		return json( { from: 'relay' }, relay, { 'x-gh-cache': 'hit' } );

	};

	return { fn, calls };

}

// ---------------------------------------------------------------- the choice of base

check( 'node default: direct only', ghBase() === null, String( ghBase() ) );
check( 'site: the relay', ghConfig( SITE ) === GH_RELAY );
check( 'localhost: direct', ghConfig( { hostname: '127.0.0.1', search: '' } ) === null && ghConfig( { hostname: 'localhost', search: '' } ) === null );
check( '?gh=off: direct on the site', ghConfig( { ...SITE, search: '?gh=off' } ) === null );
check( '?gh=on: the relay from localhost', ghConfig( { hostname: 'localhost', search: '?gh=on' } ) === GH_RELAY );
check( '?gh=<https url>: that relay, with a trailing slash', ghConfig( { ...SITE, search: '?gh=' + encodeURIComponent( 'https://dev.example/gh' ) } ) === 'https://dev.example/gh/' );
check( '?gh=<http local url>: allowed', ghConfig( { hostname: 'localhost', search: '?gh=http://127.0.0.1:8787/gh/' } ) === 'http://127.0.0.1:8787/gh/' );
check( '?gh=<http remote url>: refused, the default', ghConfig( { ...SITE, search: '?gh=http://evil.example/gh/' } ) === GH_RELAY );
check( '?gh=<javascript:>: refused', ghConfig( { ...SITE, search: '?gh=javascript:alert(1)' } ) === GH_RELAY );

// ---------------------------------------------------------------- relay ok

{

	ghConfig( SITE );
	const m = mock( 200 );
	const res = await ghFetch( 'users/octo', { headers: { Accept: 'application/vnd.github+json' } }, m.fn );
	const body = await res.json();
	check( 'relay ok: one request, to the relay, its answer', m.calls.length === 1 && m.calls[ 0 ] === GH_RELAY + 'users/octo' && body.from === 'relay' && res.headers.get( 'x-gh-cache' ) === 'hit', m.calls.join( ' ' ) );

	const m404 = mock( 404 );
	const r404 = await ghFetch( 'users/nobody-here', {}, m404.fn );
	check( 'relay 404: passed on, no fallback', r404.status === 404 && m404.calls.length === 1 && ! ghRelayDown() );

}

// ---------------------------------------------------------------- relay failures fall back, then back off

for ( const [ name, relay ] of [ [ 'down', 'down' ], [ '502', 502 ], [ '503', 503 ], [ '403 ( allowance spent )', 403 ], [ '429', 429 ] ] ) {

	ghConfig( SITE );
	const m = mock( relay );
	const res = await ghFetch( 'users/octo/repos?sort=pushed&per_page=16', {}, m.fn );
	const body = await res.json();
	check( `relay ${ name }: falls back to api.github.com`, body.from === 'api' && m.calls.length === 2 && m.calls[ 1 ] === GH_API + 'users/octo/repos?sort=pushed&per_page=16', m.calls.join( ' ' ) );
	await ghFetch( 'users/octo', {}, m.fn );
	check( `relay ${ name }: the next read skips the relay ( backoff )`, m.calls.length === 3 && m.calls[ 2 ] === GH_API + 'users/octo' && ghRelayDown(), m.calls.join( ' ' ) );

}

{

	// the backoff ends: the relay is tried again
	ghConfig( SITE );
	const realNow = Date.now;
	const m = mock( 'down' );
	await ghFetch( 'users/octo', {}, m.fn );
	Date.now = () => realNow() + GH_BACKOFF_MS + 1;
	const ok = mock( 200 );
	const res = await ghFetch( 'users/octo', {}, ok.fn );
	Date.now = realNow;
	check( 'backoff: after a minute the relay is tried again', ok.calls.length === 1 && ok.calls[ 0 ].startsWith( GH_RELAY ) && ( await res.json() ).from === 'relay', ok.calls.join( ' ' ) );

}

{

	// both spent: the caller sees GitHub's own 403 with its reset header, as before
	ghConfig( SITE );
	const calls = [];
	const fn = async ( url ) => { calls.push( url ); return new Response( '', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1999999999' } } ); };
	const res = await ghFetch( 'repos/a/b/languages', {}, fn );
	check( 'both spent: GitHub\'s 403 reaches the caller', res.status === 403 && res.headers.get( 'x-ratelimit-reset' ) === '1999999999' && calls.length === 2 && calls[ 1 ].startsWith( GH_API ), calls.join( ' ' ) );

}

{

	// a relay that never answers is given up on, and the read goes direct
	ghConfig( SITE );
	const m = mock( 'hang' );
	const realSet = globalThis.setTimeout;
	globalThis.setTimeout = ( f, ms ) => realSet( f, Math.min( ms, 10 ) );
	const res = await ghFetch( 'users/octo', {}, m.fn );
	globalThis.setTimeout = realSet;
	check( 'relay hangs: timed out, falls back', ( await res.json() ).from === 'api' && m.calls.length === 2, m.calls.join( ' ' ) );

}

{

	// the caller's own abort is not the relay's failure: no fallback request, no backoff
	ghConfig( SITE );
	const m = mock( 'hang' );
	const ctl = new AbortController();
	const p = ghFetch( 'users/octo', { signal: ctl.signal }, m.fn );
	ctl.abort();
	let threw = false;
	try { await p; } catch { threw = true; }
	check( 'caller abort: rejects, no fallback, no backoff', threw && m.calls.length === 1 && ! ghRelayDown(), m.calls.join( ' ' ) );

}

{

	ghConfig( { ...SITE, search: '?gh=off' } );
	const m = mock( 200 );
	await ghFetch( 'users/octo', {}, m.fn );
	check( '?gh=off: straight to api.github.com', m.calls.length === 1 && m.calls[ 0 ] === GH_API + 'users/octo', m.calls.join( ' ' ) );

	ghConfig( { ...SITE, search: '?gh=https://dev.example/gh/' } );
	const d = mock( 200 );
	await ghFetch( 'users/octo', {}, d.fn );
	check( '?gh=<url>: reads through that relay', d.calls.length === 1 && d.calls[ 0 ] === 'https://dev.example/gh/users/octo', d.calls.join( ' ' ) );

	ghConfig( SITE );
	const x = mock( 200 );
	await ghFetch( 'search/repositories?q=x', {}, x.fn );
	check( 'a path off the allowlist goes direct, never to the relay', x.calls.length === 1 && x.calls[ 0 ].startsWith( GH_API ), x.calls.join( ' ' ) );

	const g = mock( 200 );
	const saved = globalThis.fetch;
	globalThis.fetch = g.fn; // the default fetch is looked up per call ( tests stub it after import )
	await ghFetch( 'users/octo' );
	globalThis.fetch = saved;
	check( 'no fetch given: the global fetch of the moment', g.calls.length === 1 && g.calls[ 0 ] === GH_RELAY + 'users/octo' );

}

// ---------------------------------------------------------------- the allowlist

check( 'allowlist: allowed shapes', [ 'users/a', 'users/a/repos?sort=pushed&per_page=100&type=owner&page=2', 'users/a/following?per_page=30', 'users/a/events/public?per_page=40&page=1', 'repos/a/b/languages', 'repos/a/b/releases?per_page=30' ].every( ghAllowed ) );
check( 'allowlist: refused shapes', ! [ 'users/a?x=1', 'users/a/repos?q=x', 'users/a/following?sort=x', 'repos/a/b/languages?per_page=1', 'repos/a/b', 'users/a/starred', 'users/a/events', 'repos/a/b/releases?type=x', 'orgs/a/repos' ].some( ghAllowed ) );

// ---------------------------------------------------------------- every read the game makes, through the relay

{

	ghConfig( SITE );
	const seen = [];
	const empty = ( url ) => {

		seen.push( url );
		const path = url.startsWith( GH_RELAY ) ? url.slice( GH_RELAY.length ) : null;
		if ( path && /\/(languages)$/.test( path ) ) return json( { JavaScript: 10 } );
		if ( path && /^users\/[^/]+$/.test( path ) ) return json( { login: 'octo', type: 'User' } );
		if ( path ) return json( [] );
		if ( url.endsWith( 'home.json' ) ) return json( { repos: [] } ); // the bundled home snapshot
		return new Response( '', { status: 404 } ); // raw and the snapshots
	};
	const saved = globalThis.fetch;
	globalThis.fetch = async ( u ) => empty( String( u ) );

	const { loadUncharted } = await import( '../src/data/galaxy.js' );
	await loadUncharted( 'octo' ).catch( () => {} );
	const { loadHome } = await import( '../src/data/home.js' );
	await loadHome().catch( () => {} );
	const { startFeed } = await import( '../src/data/feed.js' );
	const feed = startFeed( { home: { repos: [] }, galaxy: null, intervalMs: 5, login: 'octo' } );
	await new Promise( ( r ) => setTimeout( r, 40 ) );
	feed.stop();

	const RD = await import( '../src/science/RepoData.js' );
	RD._resetForTests();
	RD.setFetch( async ( u ) => empty( String( u ) ) );
	RD.requestDetail( { full: 'octo/world', name: 'world', defaultBranch: 'main' } );
	const ST = await import( '../src/cockpit/stations/data.js' );
	ST._resetForTests();
	ST.setFetch( async ( u ) => empty( String( u ) ) );
	ST.events( 'octo', { refresh: true } );
	await new Promise( ( r ) => setTimeout( r, 100 ) );
	globalThis.fetch = saved;

	const relayed = seen.filter( ( u ) => u.startsWith( GH_RELAY ) ).map( ( u ) => u.slice( GH_RELAY.length ) );
	const want = [ /^users\/octo$/, /^users\/octo\/repos\?/, /^users\/octo\/following\?/, /^users\/Ramnet-Lab\/repos\?/, /^users\/octo\/events\/public\?per_page=30$/, /^repos\/octo\/world\/languages$/, /^repos\/octo\/world\/releases\?/, /^users\/octo\/events\/public\?per_page=40$/ ];
	check( 'callers: every API read the game makes goes to the relay', want.every( ( re ) => relayed.some( ( p ) => re.test( p ) ) ), relayed.join( ' ' ) );
	check( 'callers: every relayed path is on its allowlist', relayed.length > 0 && relayed.every( ghAllowed ), relayed.filter( ( p ) => ! ghAllowed( p ) ).join( ' ' ) );
	check( 'callers: nothing went to api.github.com directly', ! seen.some( ( u ) => u.startsWith( GH_API ) ), seen.filter( ( u ) => u.startsWith( GH_API ) ).join( ' ' ) );
	check( 'callers: no token anywhere', ! seen.some( ( u ) => /token|access_token|client_secret/i.test( u ) ) );

}

console.log( failed ? `\n${ failed } failed` : '\nall passed' );
process.exit( failed ? 1 : 0 );
