// Node test for src/data/gh.js, the GitHub relay: node test/gh-unit.mjs
// Every fetch is mocked: nothing here touches the network. The game never reads api.github.com itself, so there is no direct
// fallback to test: a dead relay is a failed read. A scan of src fails on any api.github.com outside a comment. Exit code 1 on a failure.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghFetch, ghAllowed, ghConfig, ghBase, ghRelayDown, GH_RELAY, GH_BACKOFF_MS } from '../src/data/gh.js';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
let failed = 0;
function check( name, ok, detail = '' ) {

	console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( detail ? ': ' + detail : '' ) );
	if ( ! ok ) failed ++;

}

const API = 'https://api.github.com/';
const json = ( body, status = 200, headers = {} ) => new Response( JSON.stringify( body ), { status, headers } );

// a mock that answers the relay with `relay` ( a status, 'down' for a network error, 'hang' for no answer ); a request to
// the public API is recorded ( it must never come ) and answered, so a fallback would show up as a success
function mock( relay ) {

	const calls = [];
	const fn = async ( url, init ) => {

		calls.push( url );
		if ( url.startsWith( API ) ) return json( { from: 'api' } );
		if ( relay === 'down' ) throw new TypeError( 'Failed to fetch' );
		if ( relay === 'hang' ) return new Promise( ( _, reject ) => init.signal.addEventListener( 'abort', () => reject( new DOMException( 'aborted', 'AbortError' ) ) ) );
		return json( { from: 'relay' }, relay, { 'x-gh-cache': 'hit' } );

	};

	return { fn, calls };

}

const rejects = async ( p ) => { try { await p; return null; } catch ( e ) { return e; } };

// ---------------------------------------------------------------- the choice of base

check( 'default ( node, no page ): the relay', ghBase() === GH_RELAY, String( ghBase() ) );
check( 'localhost: the relay too', ghConfig( { search: '' } ) === GH_RELAY );
check( '?gh=off: no GitHub data', ghConfig( { search: '?gh=off' } ) === null );
check( '?gh=<https url>: that relay, with a trailing slash', ghConfig( { search: '?gh=' + encodeURIComponent( 'https://dev.example/gh' ) } ) === 'https://dev.example/gh/' );
check( '?gh=<http local url>: allowed ( a dev relay )', ghConfig( { search: '?gh=http://127.0.0.1:8787/gh/' } ) === 'http://127.0.0.1:8787/gh/' );
check( '?gh=<http remote url>: refused, the default', ghConfig( { search: '?gh=http://evil.example/gh/' } ) === GH_RELAY );
check( '?gh=<javascript:>: refused', ghConfig( { search: '?gh=javascript:alert(1)' } ) === GH_RELAY );
check( '?gh=<the public API>: refused, the relay', ghConfig( { search: '?gh=' + API } ) === GH_RELAY );

// ---------------------------------------------------------------- relay answers

{

	ghConfig( {} );
	const m = mock( 200 );
	const res = await ghFetch( 'users/octo', { headers: { Accept: 'application/vnd.github+json' } }, m.fn );
	const body = await res.json();
	check( 'relay ok: one request, to the relay, its answer', m.calls.length === 1 && m.calls[ 0 ] === GH_RELAY + 'users/octo' && body.from === 'relay' && res.headers.get( 'x-gh-cache' ) === 'hit', m.calls.join( ' ' ) );

	for ( const st of [ 404, 403, 429 ] ) {

		ghConfig( {} );
		const x = mock( st );
		const r = await ghFetch( 'users/octo', {}, x.fn );
		check( `relay ${ st }: handed to the caller ( its own not-found / rate state ), no other request, no backoff`, r.status === st && x.calls.length === 1 && ! ghRelayDown(), x.calls.join( ' ' ) );

	}

}

// ---------------------------------------------------------------- relay failures: no direct fallback, a backoff

for ( const [ name, relay ] of [ [ 'unreachable', 'down' ], [ '502', 502 ], [ '503 ( cache only )', 503 ] ] ) {

	ghConfig( {} );
	const m = mock( relay );
	const first = relay === 'down' ? await rejects( ghFetch( 'users/octo/repos?sort=pushed&per_page=16', {}, m.fn ) ) : await ghFetch( 'users/octo/repos?sort=pushed&per_page=16', {}, m.fn );
	const failedRead = relay === 'down' ? first instanceof Error : first.status === relay;
	check( `relay ${ name }: the read fails, never goes to api.github.com`, failedRead && m.calls.length === 1 && ! m.calls.some( ( u ) => u.startsWith( API ) ), m.calls.join( ' ' ) );
	const again = await rejects( ghFetch( 'users/octo', {}, m.fn ) );
	check( `relay ${ name }: the next read is refused without a request ( backoff )`, again && again.code === 'relay_unavailable' && m.calls.length === 1 && ghRelayDown(), m.calls.join( ' ' ) );

}

{

	// the backoff ends: the relay is asked again
	ghConfig( {} );
	const realNow = Date.now;
	await rejects( ghFetch( 'users/octo', {}, mock( 'down' ).fn ) );
	Date.now = () => realNow() + GH_BACKOFF_MS + 1;
	const ok = mock( 200 );
	const res = await ghFetch( 'users/octo', {}, ok.fn );
	Date.now = realNow;
	check( 'backoff: after a minute the relay is asked again', ok.calls.length === 1 && ok.calls[ 0 ].startsWith( GH_RELAY ) && ( await res.json() ).from === 'relay', ok.calls.join( ' ' ) );

}

{

	// a relay that never answers is given up on: a failed read, no fallback
	ghConfig( {} );
	const m = mock( 'hang' );
	const realSet = globalThis.setTimeout;
	globalThis.setTimeout = ( f, ms ) => realSet( f, Math.min( ms, 10 ) );
	const e = await rejects( ghFetch( 'users/octo', {}, m.fn ) );
	globalThis.setTimeout = realSet;
	check( 'relay hangs: timed out, a failed read, no fallback', e && e.code === 'relay_unavailable' && m.calls.length === 1 && ghRelayDown(), m.calls.join( ' ' ) );

}

{

	// the caller's own abort is not the relay's failure: no backoff
	ghConfig( {} );
	const m = mock( 'hang' );
	const ctl = new AbortController();
	const p = ghFetch( 'users/octo', { signal: ctl.signal }, m.fn );
	ctl.abort();
	const e = await rejects( p );
	check( 'caller abort: rejects, no backoff', e && m.calls.length === 1 && ! ghRelayDown(), m.calls.join( ' ' ) );

}

{

	ghConfig( { search: '?gh=off' } );
	const m = mock( 200 );
	const e = await rejects( ghFetch( 'users/octo', {}, m.fn ) );
	check( '?gh=off: no request at all, a failed read', e && e.code === 'relay_unavailable' && m.calls.length === 0, m.calls.join( ' ' ) );

	ghConfig( { search: '?gh=https://dev.example/gh/' } );
	const d = mock( 200 );
	await ghFetch( 'users/octo', {}, d.fn );
	check( '?gh=<url>: reads through that relay', d.calls.length === 1 && d.calls[ 0 ] === 'https://dev.example/gh/users/octo', d.calls.join( ' ' ) );

	ghConfig( {} );
	const x = mock( 200 );
	const ex = await rejects( ghFetch( 'search/repositories?q=x', {}, x.fn ) );
	check( 'a path off the allowlist: refused, no request anywhere', ex && x.calls.length === 0, x.calls.join( ' ' ) );

	const g = mock( 200 );
	const saved = globalThis.fetch;
	globalThis.fetch = g.fn; // the default fetch is looked up per call ( tests stub it after import )
	await ghFetch( 'users/octo' );
	globalThis.fetch = saved;
	check( 'no fetch given: the global fetch of the moment', g.calls.length === 1 && g.calls[ 0 ] === GH_RELAY + 'users/octo' );

}

// ---------------------------------------------------------------- the allowlist

check( 'allowlist: allowed shapes', [ 'users/a', 'users/a/repos?sort=pushed&per_page=100&type=owner&page=2', 'users/a/following?per_page=30', 'users/a/events/public?per_page=40&page=1', 'repos/a/b/languages', 'repos/a/b/releases?per_page=30', 'repos/a/b', 'users/a/starred?per_page=30&page=2', 'users/a/followers?per_page=100' ].every( ghAllowed ) );
check( 'allowlist: refused shapes', ! [ 'users/a?x=1', 'users/a/repos?q=x', 'users/a/following?sort=x', 'repos/a/b/languages?per_page=1', 'repos/a/b?per_page=1', 'repos/a/b/c', 'users/a/starred?sort=updated', 'users/a/followers?sort=x', 'users/a/events', 'repos/a/b/releases?type=x', 'orgs/a/repos' ].some( ghAllowed ) );

// ---------------------------------------------------------------- every read the game makes, through the relay

{

	ghConfig( {} );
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
	check( 'callers: nothing went to api.github.com directly', ! seen.some( ( u ) => u.startsWith( API ) ), seen.filter( ( u ) => u.startsWith( API ) ).join( ' ' ) );
	check( 'callers: everything else they read is raw.githubusercontent.com or bundled data', seen.every( ( u ) => u.startsWith( GH_RELAY ) || u.startsWith( 'https://raw.githubusercontent.com/' ) || ! /^https?:/.test( u ) ), seen.filter( ( u ) => ! u.startsWith( GH_RELAY ) ).join( ' ' ) );
	check( 'callers: no token anywhere', ! seen.some( ( u ) => /token|access_token|client_secret/i.test( u ) ) );

}

// ---------------------------------------------------------------- no public API in the source

{

	const files = [];
	const walk = ( d ) => { for ( const n of readdirSync( d ) ) { const p = join( d, n ); if ( statSync( p ).isDirectory() ) walk( p ); else if ( /\.(m?js|html|json)$/.test( n ) ) files.push( p ); } };
	walk( resolve( root, 'src' ) );
	const hits = [];
	for ( const f of files ) readFileSync( f, 'utf8' ).split( '\n' ).forEach( ( line, i ) => {

		const at = line.indexOf( 'api.github.com' );
		if ( at < 0 ) return;
		const t = line.trimStart();
		const comment = t.startsWith( '//' ) || t.startsWith( '*' ) || t.startsWith( '/*' ) || /(^|\s)\/\/\s/.test( line.slice( 0, at ) );
		if ( ! comment ) hits.push( relative( root, f ) + ':' + ( i + 1 ) );

	} );
	check( 'source: no api.github.com in src outside a comment', files.length > 50 && hits.length === 0, hits.join( ' ' ) || files.length + ' files' );

}

console.log( failed ? `\n${ failed } failed` : '\nall passed' );
process.exit( failed ? 1 : 0 );
