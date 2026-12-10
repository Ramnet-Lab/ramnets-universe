// The holo browser's data layer in node ( node test/holo-browser-unit.mjs ): the markdown sanitiser, the address parser, the syntax
// colouring, the GitHub client ( cache, rate limit, back-off ) and the page loaders, all against a mocked fetch: nothing here touches
// the network. Exit code 1 on a failure.
import { parseMarkdown, parseInline, safeUrl } from '../src/cockpit/browser/markdown.js';
import { parseAddress, routeUrl, routeText, linkRoute } from '../src/cockpit/browser/routes.js';
import { highlightLines } from '../src/cockpit/browser/highlight.js';
import { GitHubClient } from '../src/cockpit/browser/github.js';
import { loadPage } from '../src/cockpit/browser/pages.js';
import { ghMock } from './holo-browser-mock.mjs';

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };
const flat = ( blocks ) => JSON.stringify( blocks );
const spans = ( blocks ) => blocks.flatMap( ( b ) => b.inl || ( b.rows ? b.rows.flat( 2 ) : [] ) );

// ---- the sanitiser
{

	const evil = [
		'<script>alert(1)</script>ok', '<img src=x onerror="alert(1)">', '<a href="javascript:alert(1)">x</a>', '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))',
		'[x](java\tscript:alert(1))', '[x](&#106;avascript:alert(1))', '[x](data:text/html,<script>alert(1)</script>)', '[x](vbscript:msgbox(1))', '[x](file:///etc/passwd)',
		'[x](//evil.example/a)', '<iframe src="https://evil.example"></iframe>', '<svg onload=alert(1)><circle/></svg>', '<style>body{display:none}</style>', '<div onclick="alert(1)">t</div>',
		'![i](javascript:alert(1))', '<a href="&#x6a;avascript:alert(1)">x</a>', '[x]( javascript:alert(1))', '<form action="https://evil.example"><input></form>', '<object data="x"></object><embed src="x">',
	];
	const bad = [];
	for ( const s of evil ) {

		const b = parseMarkdown( s, { base: { owner: 'o', repo: 'r', ref: 'main', dir: '' } } );
		const txt = flat( b );
		const hrefs = spans( b ).map( ( x ) => x.href ).filter( Boolean );
		if ( /<script|onerror|onload|onclick|<iframe|<svg|<style|<form|<object|<embed/i.test( txt ) || /alert\(1\)/.test( hrefs.join( ' ' ) ) || hrefs.some( ( h ) => ! /^(https:\/\/|http:\/\/|mailto:|#)/.test( h ) ) ) bad.push( s + ' -> ' + txt.slice( 0, 160 ) );

	}
	check( 'markdown: scripts, handlers, embeds and unsafe links never come through ( ' + evil.length + ' cases )', ! bad.length, bad.join( '\n    ' ) );
	check( 'markdown: script text is dropped, not shown', ! /alert/.test( flat( parseMarkdown( '<script>alert(2)</script>hello' ) ) ) && /hello/.test( flat( parseMarkdown( '<script>alert(2)</script>hello' ) ) ) );
	check( 'safeUrl: http, https, mailto and fragments pass', safeUrl( 'https://example.org/a?b#c' ) === 'https://example.org/a?b#c' && safeUrl( 'mailto:a@b.c' ) === 'mailto:a@b.c' && safeUrl( '#top' ) === '#top' );
	const base = { owner: 'Ramnet-Lab', repo: 'u', ref: 'main', dir: 'docs' };
	check( 'safeUrl: a relative link resolves into the repo', safeUrl( 'guide.md', base ) === 'https://github.com/Ramnet-Lab/u/blob/main/docs/guide.md' && safeUrl( '../src/', base ) === 'https://github.com/Ramnet-Lab/u/tree/main/src', `${ safeUrl( 'guide.md', base ) } ${ safeUrl( '../src/', base ) }` );
	const md = parseMarkdown( '# T\n\npara **b** *i* `c` [l](https://x.org)\n\n```js\nconst a = 1;\nlet b;\n```\n\n- a\n  - b\n1. c\n- [x] d\n\n> q\n\n| h | i |\n| - | - |\n| 1 | 2 |\n\n---' );
	const kinds = md.map( ( b ) => b.t ).join( ',' );
	check( 'markdown: headings, paragraphs, code ( whole fence ), lists, task items, quotes, tables, rules', kinds === 'h,p,code,li,li,li,li,quote,table,hr' && md[ 2 ].text === 'const a = 1;\nlet b;' && md[ 4 ].depth === 1 && md[ 6 ].mark === '☑', kinds + ' ' + JSON.stringify( md[ 2 ] ) );
	const inl = parseInline( 'a **b** *c* ~~d~~ `e` [f](https://g.org)' );
	check( 'markdown: inline bold, italic, strike, code, links', inl.some( ( s ) => s.b && s.text === 'b' ) && inl.some( ( s ) => s.i && s.text === 'c' ) && inl.some( ( s ) => s.s ) && inl.some( ( s ) => s.code && s.text === 'e' ) && inl.some( ( s ) => s.href === 'https://g.org/' || s.href === 'https://g.org' ), JSON.stringify( inl ) );
	const unclosed = parseMarkdown( '```\nopen\nfence' );
	check( 'markdown: an unclosed fence runs to the end', unclosed.length === 1 && unclosed[ 0 ].text === 'open\nfence', flat( unclosed ) );
	const big = parseMarkdown( 'x'.repeat( 900000 ) );
	check( 'markdown: a huge readme is cut, not hung on', big.length >= 1 && flat( big ).length < 500000 );

}

// ---- addresses
{

	const cases = [
		[ 'github.com', 'user', 'Ramnet-Lab' ], [ 'github.com/Ramnet-Lab', 'user', 'Ramnet-Lab' ], [ 'https://github.com/o/r', 'repo', 'o/r' ], [ 'o/r', 'repo', 'o/r' ],
		[ 'https://github.com/o/r/tree/main/src', 'tree', 'src' ], [ 'github.com/o/r/blob/main/a/b.js', 'blob', 'a/b.js' ], [ 'o/r/commits', 'commits' ], [ 'o/r/issues', 'issues' ],
		[ 'o/r/pulls', 'issues' ], [ 'o/r/issues/7', 'issue' ], [ 'o/r/pull/9', 'issue' ], [ 'o/r/releases', 'releases' ], [ 'webgpu planets', 'search' ],
		[ 'https://evil.example/x', 'error' ], [ 'javascript:alert(1)', 'error' ], [ 'github.com/o/r/commit/abc123', 'commit' ], [ 'https://github.com/search?q=orbit&type=users', 'search' ],
	];
	const bad = [];
	for ( const [ s, kind, what ] of cases ) {

		const r = parseAddress( s );
		const got = r.kind === 'repo' ? r.owner + '/' + r.repo : r.kind === 'user' ? r.owner : r.path;
		if ( r.kind !== kind || ( what && got !== what ) ) bad.push( `${ s } -> ${ JSON.stringify( r ) }` );

	}
	check( 'routes: addresses parse ( github.com links, owner/repo, words to search, other sites refused )', ! bad.length, bad.join( '\n    ' ) );
	const rt = [ 'https://github.com/o/r/blob/main/a/b.js', 'https://github.com/o/r/issues/7', 'https://github.com/o', 'https://github.com/o/r/commits/main' ];
	const rb = rt.filter( ( u ) => routeUrl( parseAddress( u ) ) !== u );
	check( 'routes: a route gives its github.com page back ( Open on github.com )', ! rb.length, rb.map( ( u ) => u + ' -> ' + routeUrl( parseAddress( u ) ) ).join( ' ' ) );
	check( 'routes: the address shows without the scheme', routeText( parseAddress( 'o/r' ) ) === 'github.com/o/r' );
	check( 'routes: links into github.com stay in the hologram, others do not', linkRoute( 'https://github.com/o/r' )?.kind === 'repo' && linkRoute( 'https://example.org' ) === null );

}

// ---- syntax colouring
{

	const L = highlightLines( 'const a = "s"; // c\n/* b\n c */ let n = 4.5;', 'js' );
	const k = ( i, text ) => ( L[ i ].find( ( t ) => t.text.includes( text ) ) || {} ).k;
	check( 'highlight: keywords, strings, comments ( also across lines ), numbers', k( 0, 'const' ) === 'kw' && k( 0, '"s"' ) === 'str' && k( 0, '// c' ) === 'com' && k( 1, '/* b' ) === 'com' && k( 2, 'c */' ) === 'com' && k( 2, '4.5' ) === 'num', JSON.stringify( L ) );

}

// ---- the client: a mock fetch, a mock storage, a mock clock
const mkStore = () => { const m = new Map(); return { getItem: ( k ) => m.has( k ) ? m.get( k ) : null, setItem: ( k, v ) => m.set( k, String( v ) ), removeItem: ( k ) => m.delete( k ), m }; };
const mkFetch = ( opts = {} ) => {

	const f = async ( url ) => {

		f.urls.push( url );
		if ( f.fail ) throw new TypeError( 'network' );
		if ( f.status ) return new Response( '{}', { status: f.status, headers: { 'x-ratelimit-remaining': '40' } } );
		const a = ghMock( url, { remaining: f.remaining ?? 57 } );
		if ( f.remaining !== undefined ) f.remaining = Math.max( 0, f.remaining - 1 );
		return new Response( a.status === 204 ? null : a.body, { status: a.status, headers: a.headers } );

	};
	f.urls = [];
	Object.assign( f, opts );
	return f;

};
{

	let t = 1e12;
	const store = mkStore(), fetch = mkFetch(), gh = new GitHubClient( { fetch, storage: store, now: () => t } );
	const a = await gh.api( '/users/Ramnet-Lab' );
	check( 'client: fetches an API path and reads the allowance', a.data && a.data.login === 'Ramnet-Lab' && gh.rate.remaining === 57 && gh.rate.limit === 60 && gh.calls === 1, JSON.stringify( gh.rate ) );
	check( 'client: no token, no credentials: only the Accept header', fetch.urls[ 0 ] === 'https://api.github.com/users/Ramnet-Lab' );
	const b = await gh.api( '/users/Ramnet-Lab' );
	check( 'client: a second look inside ten minutes is served from the cache ( no call )', b.cached && ! b.stale && gh.calls === 1 );
	const gh2 = new GitHubClient( { fetch, storage: store, now: () => t } );
	const c = await gh2.api( '/users/Ramnet-Lab' );
	check( 'client: the cache lives in local storage ( a new page load reuses it )', c.cached && gh2.calls === 0 && gh2.rate.remaining === 57 );
	const [ d1, d2 ] = await Promise.all( [ gh.api( '/repos/o/r' ), gh.api( '/repos/o/r' ) ] );
	check( 'client: two asks at once make one call', d1.data && d2.data && gh.calls === 2 );
	const bp = await gh.api( 'https://evil.example/x' );
	check( 'client: only API paths ( no other host )', bp.error === 'bad path' && gh.calls === 2 );
	const n = await gh.api( '/repos/o/none/nothing-here' );
	const n2 = await gh.api( '/repos/o/none/nothing-here' );
	check( 'client: a 404 is answered and cached', n.status === 404 && n2.status === 404 && gh.calls === 3 );
	const raw = await gh.raw( 'o', 'r', 'main', 'docs/README.md' );
	check( 'client: raw files come from raw.githubusercontent.com', /^# Ramnets/.test( raw.text ) && fetch.urls.at( - 1 ) === 'https://raw.githubusercontent.com/o/r/main/docs/README.md' );

}
{

	let t = Date.now(); // the mock's reset is on the real clock
	const fetch = mkFetch( { remaining: 6 } ), gh = new GitHubClient( { fetch, storage: mkStore(), now: () => t } );
	const got = [];
	for ( let i = 0; i < 8; i ++ ) got.push( await gh.api( '/repos/o/r' + i ) );
	check( 'client: near the end of the allowance it stops calling ( a reserve kept )', gh.blocked && gh.rate.limited && gh.calls <= 4 && got.at( - 1 ).error === 'rate' && got.at( - 1 ).wait > 0, `calls ${ gh.calls } ${ JSON.stringify( got.at( - 1 ) ) }` );
	const cachedOld = await gh.api( '/repos/o/r0' );
	check( 'client: while held back, what is cached is still served', cachedOld.data && cachedOld.cached );
	t += 3100e3;
	fetch.remaining = 60;
	const after = await gh.api( '/repos/o/r9' );
	check( 'client: after the reset it calls again', ! gh.rate.limited && after.data, JSON.stringify( gh.rate ) );

}
{

	let t = 1e12;
	const fetch = mkFetch( { fail: true } ), gh = new GitHubClient( { fetch, storage: mkStore(), now: () => t } );
	const e1 = await gh.api( '/users/x' );
	const e2 = await gh.api( '/users/y' );
	check( 'client: a network failure backs off ( no call during the back-off )', e1.error === 'network' && e2.error === 'backoff' && gh.calls === 1 && gh.waitS >= 2 );
	t += 2100; await gh.api( '/users/x' );
	const w = gh.waitS;
	check( 'client: and the back-off doubles', gh.backoffMs === 4000 && w === 4 && gh.calls === 2, `${ gh.backoffMs } ${ w }` );
	fetch.fail = false; t += 10e3;
	const ok = await gh.api( '/users/x' );
	check( 'client: and recovers', ok.data && gh.backoffMs === 0 );

}

// ---- pages
{

	const gh = new GitHubClient( { fetch: mkFetch(), storage: mkStore(), now: () => 1e12 } );
	const kinds = ( p ) => p.items.map( ( i ) => i.t );
	const user = await loadPage( gh, parseAddress( 'Ramnet-Lab' ) );
	check( 'pages: a user: the header, tabs and the profile README', kinds( user ).includes( 'userhead' ) && kinds( user ).includes( 'tabs' ) && kinds( user ).includes( 'h' ), kinds( user ).join( ',' ) );
	const repos = await loadPage( gh, parseAddress( 'github.com/Ramnet-Lab?tab=repositories' ) );
	check( 'pages: a user\'s repositories as rows that open them', repos.items.some( ( i ) => i.t === 'rows' && i.rows.length >= 6 && i.rows[ 0 ].route.kind === 'repo' ), kinds( repos ).join( ',' ) );
	const repo = await loadPage( gh, parseAddress( 'Ramnet-Lab/ramnets-universe' ) );
	const files = repo.items.find( ( i ) => i.t === 'files' );
	check( 'pages: a repo: header, tabs, languages, its files ( folders first ) and the README', kinds( repo ).includes( 'repohead' ) && kinds( repo ).includes( 'langbar' ) && files && files.rows[ 0 ].dir && files.rows.at( - 1 ).dir === false && kinds( repo ).includes( 'code' ), kinds( repo ).join( ',' ) );
	const readmeLinks = repo.items.flatMap( ( i ) => i.inl || [] ).map( ( s ) => s.href ).filter( Boolean );
	check( 'pages: the README\'s links are safe and resolved', readmeLinks.length >= 2 && readmeLinks.every( ( h ) => /^https:\/\//.test( h ) ) && readmeLinks.some( ( h ) => h.includes( '/blob/main/docs/README.md' ) || h.includes( '/blob/HEAD/docs/README.md' ) ), readmeLinks.join( ' ' ) );
	const blob = await loadPage( gh, parseAddress( 'Ramnet-Lab/ramnets-universe/blob/main/src/App.js' ) );
	const src = blob.items.find( ( i ) => i.t === 'src' );
	check( 'pages: a file shows coloured source', src && src.lines.length > 10 && src.lines.flat().some( ( t ) => t.k === 'kw' ), kinds( blob ).join( ',' ) );
	for ( const [ addr, want ] of [ [ 'Ramnet-Lab/ramnets-universe/commits', 'rows' ], [ 'Ramnet-Lab/ramnets-universe/issues', 'rows' ], [ 'Ramnet-Lab/ramnets-universe/pulls', 'rows' ], [ 'Ramnet-Lab/ramnets-universe/releases', 'md' ], [ 'orbit sim', 'rows' ], [ 'Ramnet-Lab/ramnets-universe/tree/main/src', 'files' ] ] ) {

		const p = await loadPage( gh, parseAddress( addr ) );
		const ok = want === 'md' ? p.items.some( ( i ) => i.t === 'h' || i.t === 'li' ) : p.items.some( ( i ) => i.t === want );
		check( `pages: ${ addr }`, ok && p.title, kinds( p ).join( ',' ) );

	}
	const missing = await loadPage( gh, parseAddress( 'nobody-here/none' ) );
	check( 'pages: a missing repo says so', missing.items.some( ( i ) => i.t === 'note' && /not found|no such|doesn/i.test( i.text ) ), JSON.stringify( missing.items.slice( 0, 2 ) ) );
	const err = await loadPage( gh, parseAddress( 'https://evil.example' ) );
	check( 'pages: another site is refused with a note', err.items.some( ( i ) => i.t === 'note' ), JSON.stringify( err.items ) );
	const limited = new GitHubClient( { fetch: mkFetch(), storage: mkStore(), now: () => 1e12 } );
	limited.rate.limited = true; limited.rate.reset = 1e12 + 600e3;
	const lp = await loadPage( limited, parseAddress( 'someone/else' ) );
	check( 'pages: over the limit, a page says when calls resume', lp.items.some( ( i ) => i.t === 'note' && /\d+ ?m/.test( i.text ) ), JSON.stringify( lp.items.slice( 0, 2 ) ) );

}

console.log( fails ? `\n${ fails } failed` : '\nall passed' );
process.exit( fails ? 1 : 0 );
