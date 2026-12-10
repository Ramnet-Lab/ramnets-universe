// GitHub REST reads go through the lab's relay ( https://browser.ultronb.com/gh/<path> ), which answers with one server
// token's 5000 an hour for every visitor instead of 60 an hour per address. When the relay is unreachable, fails ( 5xx ) or
// is out of allowance ( 403, 429 ), the same read goes straight to api.github.com, and the relay is skipped for a minute so a
// dead relay costs one failed request, not one per read. No token ever lives here.
//
// ?gh=off reads GitHub directly; ?gh=<https url> points at another relay ( dev ); ?gh=on uses the relay from a local host.
// From localhost ( and in node ) the default is direct: the relay only lets the site's own origin in, so a local page would
// spend a failed request on it, and tests never depend on it.

export const GH_API = 'https://api.github.com/';
export const GH_RELAY = 'https://browser.ultronb.com/gh/';
export const GH_BACKOFF_MS = 60e3;
const RELAY_TIMEOUT_MS = 8000;

// the relay's allowlist: the path, then the query keys it lets through
const ALLOW = [
	[ /^users\/[^/?#]+$/, [] ],
	[ /^users\/[^/?#]+\/repos$/, [ 'sort', 'per_page', 'type', 'page' ] ],
	[ /^users\/[^/?#]+\/following$/, [ 'per_page', 'page' ] ],
	[ /^users\/[^/?#]+\/events\/public$/, [ 'per_page', 'page' ] ],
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

// the relay base for this page: null means direct only
function baseFor( search, hostname ) {

	const v = new URLSearchParams( search || '' ).get( 'gh' );
	if ( v === 'off' ) return null;
	if ( v === 'on' ) return GH_RELAY;
	if ( v ) {

		try {

			const u = new URL( v );
			// https anywhere, plain http only to this machine ( a local relay )
			if ( u.protocol === 'https:' || ( u.protocol === 'http:' && isLocal( u.hostname ) ) ) return u.href.endsWith( '/' ) ? u.href : u.href + '/';

		} catch { /* not a url: the default */ }

	}

	return isLocal( hostname ) ? null : GH_RELAY;

}

let base = baseFor( globalThis.location?.search, globalThis.location?.hostname );
let downUntil = 0;

// tests and tools: set the page the module reads its choice from, or the base itself ( null: direct only )
export function ghConfig( opts = {} ) {

	base = 'base' in opts ? opts.base : baseFor( opts.search, opts.hostname );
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

// fetch( 'https://api.github.com/' + path ), by way of the relay when it is up; resolves to whichever Response answered
export async function ghFetch( path, init = {}, fetchFn ) {

	const f = fetchFn || ( ( u, o ) => globalThis.fetch( u, o ) );
	if ( base && ghAllowed( path ) && Date.now() >= downUntil ) {

		try {

			const res = await relayFetch( f, base + path, init );
			if ( res.status < 500 && res.status !== 403 && res.status !== 429 ) return res;

		} catch ( e ) {

			if ( init.signal && init.signal.aborted ) throw e; // the caller gave up: not the relay's failure

		}

		downUntil = Date.now() + GH_BACKOFF_MS;

	}

	return f( GH_API + path, init );

}
