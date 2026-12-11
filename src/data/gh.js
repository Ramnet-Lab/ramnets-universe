// Every GitHub REST read goes through the lab's relay ( https://browser.ultronb.com/gh/<path> ), which answers with one
// server token's 5000 an hour for every visitor. The game never reads the public API itself: when the relay is unreachable,
// times out or fails ( 5xx, 503 cache-only ), the read fails, the caller shows its offline state, and the relay is left alone
// for a minute so a dead relay costs one failed request, not one per read. No token ever lives here.
//
// ?gh=<https url> points at another relay ( dev; plain http only to this machine ); ?gh=off means no GitHub data at all.

export const GH_RELAY = 'https://browser.ultronb.com/gh/';
export const GH_BACKOFF_MS = 60e3;
const RELAY_TIMEOUT_MS = 8000;

// the relay's allowlist: the path, then the query keys it lets through
const ALLOW = [
	[ /^users\/[^/?#]+$/, [] ],
	[ /^users\/[^/?#]+\/repos$/, [ 'sort', 'per_page', 'type', 'page' ] ],
	[ /^users\/[^/?#]+\/following$/, [ 'per_page', 'page' ] ],
	[ /^users\/[^/?#]+\/events\/public$/, [ 'per_page', 'page' ] ],
	[ /^users\/[^/?#]+\/starred$/, [ 'per_page', 'page' ] ],
	[ /^users\/[^/?#]+\/followers$/, [ 'per_page', 'page' ] ],
	[ /^repos\/[^/?#]+\/[^/?#]+$/, [] ],
	[ /^repos\/[^/?#]+\/[^/?#]+\/languages$/, [] ],
	[ /^repos\/[^/?#]+\/[^/?#]+\/releases$/, [ 'per_page', 'page' ] ],
];

// whether the relay would take this path ( no leading slash, query included )
export function ghAllowed( path ) {

	const q = path.indexOf( '?' );
	const p = q < 0 ? path : path.slice( 0, q );
	const rule = ALLOW.find( ( [ re ] ) => re.test( p ) );
	if ( ! rule ) return false;
	if ( q < 0 ) return true;
	const keys = [ ...new URLSearchParams( path.slice( q + 1 ) ).keys() ];
	return keys.every( ( k ) => rule[ 1 ].includes( k ) );

}

function isLocal( host ) {

	return ! host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith( '.localhost' );

}

// the relay base for this page: null means no GitHub data ( ?gh=off )
function baseFor( search ) {

	const v = new URLSearchParams( search || '' ).get( 'gh' );
	if ( v === 'off' ) return null;
	if ( v ) {

		try {

			const u = new URL( v );
			// https anywhere, plain http only to this machine ( a local relay )
			if ( u.hostname === 'api.github' + '.com' ) return GH_RELAY; // the public API is never a relay
			if ( u.protocol === 'https:' || ( u.protocol === 'http:' && isLocal( u.hostname ) ) ) return u.href.endsWith( '/' ) ? u.href : u.href + '/';

		} catch { /* not a url: the default */ }

	}

	return GH_RELAY;

}

let base = baseFor( globalThis.location?.search );
let downUntil = 0;

// tests and tools: the page query the module reads its choice from, or the base itself ( null: no GitHub data )
export function ghConfig( opts = {} ) {

	base = 'base' in opts ? opts.base : baseFor( opts.search );
	downUntil = 0;
	return base;

}

export const ghBase = () => base;
export const ghRelayDown = () => Date.now() < downUntil;

function relayFetch( fetchFn, url, init ) {

	const ctl = new AbortController();
	const outer = init.signal;
	const stop = () => ctl.abort( outer.reason );
	if ( outer ) outer.aborted ? stop() : outer.addEventListener( 'abort', stop, { once: true } );
	const timer = setTimeout( () => ctl.abort(), RELAY_TIMEOUT_MS );
	return fetchFn( url, { ...init, signal: ctl.signal } ).finally( () => {

		clearTimeout( timer );
		if ( outer ) outer.removeEventListener( 'abort', stop );

	} );

}

function unavailable( why ) {

	const e = new Error( 'GitHub relay ' + why );
	e.code = 'relay_unavailable';
	return e;

}

// the GitHub REST read at path ( no leading slash, query included ), through the relay. Resolves to the relay's Response
// ( GitHub's status and rate headers, 403 / 429 when its allowance is spent ); rejects when there is no relay to ask
export async function ghFetch( path, init = {}, fetchFn ) {

	if ( ! base ) throw unavailable( 'off' );
	if ( ! ghAllowed( path ) ) throw unavailable( 'does not serve ' + path.split( '?' )[ 0 ] );
	if ( Date.now() < downUntil ) throw unavailable( 'down' );
	const f = fetchFn || ( ( u, o ) => globalThis.fetch( u, o ) );
	let res;
	try {

		res = await relayFetch( f, base + path, init );

	} catch ( e ) {

		if ( init.signal && init.signal.aborted ) throw e; // the caller gave up: not the relay's failure
		downUntil = Date.now() + GH_BACKOFF_MS;
		throw unavailable( 'unreachable' );

	}

	if ( res.status >= 500 ) downUntil = Date.now() + GH_BACKOFF_MS;
	return res;

}
