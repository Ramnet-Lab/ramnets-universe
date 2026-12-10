// The holo browser's line to GitHub: the public REST API and raw.githubusercontent.com, unauthenticated ( no token is ever sent or
// kept: the client has none ). GitHub allows 60 API calls an hour per address without a token, so:
//   - every answer is cached in memory and in localStorage ( TTL fresh for 10 minutes, kept up to 3 days, least recently used
//     entries dropped past MAX_ENTRIES or a body over MAX_BODY ); a fresh entry is served without a call
//   - the rate headers are read on every API answer: remaining / limit / reset are shown in the browser's chrome; at the last few
//     calls ( RESERVE, left for the science station's own fetches ) or on a 403 / 429 with none remaining, no call is made before
//     the reset, and stale cache is served instead, marked so
//   - network failures and 5xx back off exponentially ( 2 s doubling to 2 min ), again serving stale cache meanwhile
//   - file bodies and READMEs come from raw.githubusercontent.com, which has no API quota
// The fetch is injectable ( tests mock it, so nothing in the tests touches the network ).
//
//   const gh = new GitHubClient( { fetch, storage, now } )
//   await gh.api( '/repos/o/r' )   -> { data, cached, stale, status, error }   ( never throws )
//   await gh.raw( o, r, ref, path ) -> { text, ... } likewise
//   gh.rate: { remaining, limit, reset ( epoch ms ), limited ( bool ) }

import { rateLimited as scienceLimited } from '../../science/RepoData.js';

const KEY = 'ru-holo-gh-v1';
const FRESH = 10 * 60e3, KEEP = 3 * 864e5;
const MAX_ENTRIES = 160, MAX_BODY = 300000;
const RESERVE = 3;
const API = 'https://api.github.com', RAW = 'https://raw.githubusercontent.com';

export class GitHubClient {

	constructor( { fetch: fetchFn = typeof fetch !== 'undefined' ? ( ...a ) => fetch( ...a ) : null, storage = typeof localStorage !== 'undefined' ? localStorage : null, now = () => Date.now() } = {} ) {

		this.fetch = fetchFn;
		this.storage = storage;
		this.now = now;
		this.mem = new Map();
		this.inflight = new Map();
		this.rate = { remaining: null, limit: 60, reset: 0, limited: false };
		this.backoffUntil = 0;
		this.backoffMs = 0;
		this.calls = 0; // network requests made ( tests, the chrome's counter )
		this._store = null;
		this.onRate = null;

	}

	_load() {

		if ( this._store ) return this._store;
		let s = {};
		try { s = JSON.parse( this.storage?.getItem( KEY ) || '{}' ) || {}; } catch { s = {}; }
		const t = this.now();
		for ( const k in s ) if ( ! s[ k ] || t - s[ k ].t > KEEP ) delete s[ k ];
		if ( s.__rate && s.__rate.reset > t ) Object.assign( this.rate, s.__rate );
		delete s.__rate;
		return ( this._store = s );

	}

	_save() {

		if ( ! this.storage ) return;
		const s = this._load();
		const keys = Object.keys( s );
		if ( keys.length > MAX_ENTRIES ) keys.sort( ( a, b ) => s[ a ].u - s[ b ].u ).slice( 0, keys.length - MAX_ENTRIES ).forEach( ( k ) => delete s[ k ] );
		const out = { ...s, __rate: { remaining: this.rate.remaining, limit: this.rate.limit, reset: this.rate.reset } };
		try { this.storage.setItem( KEY, JSON.stringify( out ) ); } catch {

			// full: drop the older half and try once more
			const ks = Object.keys( s ).sort( ( a, b ) => s[ a ].u - s[ b ].u );
			ks.slice( 0, ks.length >> 1 ).forEach( ( k ) => delete s[ k ] );
			try { this.storage.setItem( KEY, JSON.stringify( { ...s } ) ); } catch { /* memory only */ }

		}

	}

	_get( key ) {

		const e = this.mem.get( key ) || this._load()[ key ];
		if ( e ) e.u = this.now();
		return e || null;

	}

	_put( key, body, status ) {

		const e = { body, status, t: this.now(), u: this.now() };
		this.mem.set( key, e );
		const size = typeof body === 'string' ? body.length : JSON.stringify( body ).length;
		if ( size <= MAX_BODY ) { this._load()[ key ] = e; this._save(); }
		return e;

	}

	// API calls are held back now ( spent, or backing off after failures )
	get blocked() {

		const t = this.now();
		if ( this.rate.reset && t >= this.rate.reset ) { this.rate.limited = false; if ( this.rate.remaining !== null && this.rate.remaining <= RESERVE ) this.rate.remaining = null; }
		return this.rate.limited || t < this.backoffUntil || scienceLimited();

	}

	// seconds until calls resume ( 0: not blocked )
	get waitS() {

		const t = this.now();
		return Math.max( 0, Math.ceil( ( Math.max( this.rate.limited ? this.rate.reset : 0, this.backoffUntil ) - t ) / 1000 ) );

	}

	_readRate( res ) {

		const h = res.headers;
		const left = Number( h.get( 'x-ratelimit-remaining' ) ), lim = Number( h.get( 'x-ratelimit-limit' ) ), reset = Number( h.get( 'x-ratelimit-reset' ) );
		if ( h.get( 'x-ratelimit-remaining' ) !== null && Number.isFinite( left ) ) this.rate.remaining = left;
		if ( Number.isFinite( lim ) && lim > 0 ) this.rate.limit = lim;
		if ( Number.isFinite( reset ) && reset > 0 ) this.rate.reset = reset * 1000;
		const spent = this.rate.remaining !== null && this.rate.remaining <= RESERVE;
		if ( spent || ( ( res.status === 403 || res.status === 429 ) && this.rate.remaining === 0 ) ) {

			this.rate.limited = true;
			if ( ! this.rate.reset || this.rate.reset < this.now() ) this.rate.reset = this.now() + 60e3 * ( Number( h.get( 'retry-after' ) ) > 0 ? Number( h.get( 'retry-after' ) ) / 60 : 15 );

		}

		this._save();
		if ( this.onRate ) try { this.onRate( this.rate ); } catch { /* the chrome's own */ }

	}

	async _request( key, url, api ) {

		if ( this.inflight.has( key ) ) return this.inflight.get( key );
		const cached = this._get( key );
		const t = this.now();
		if ( cached && t - cached.t < FRESH ) return { data: cached.body, cached: true, stale: false, status: cached.status };
		if ( ! this.fetch ) return cached ? { data: cached.body, cached: true, stale: true, status: cached.status } : { data: null, error: 'offline', status: 0 };
		if ( api && this.blocked ) {

			return cached ? { data: cached.body, cached: true, stale: true, status: cached.status, limited: true }
				: { data: null, error: this.rate.limited ? 'rate' : 'backoff', status: 0, limited: true, wait: this.waitS };

		}

		const p = ( async () => {

			let res;
			try {

				this.calls ++;
				// a request that hangs ( no network ) fails after 15 s, so a page never sits loading for good
				const ac = typeof AbortController !== 'undefined' ? new AbortController() : null, to = ac && setTimeout( () => ac.abort(), 15000 );
				try { res = await this.fetch( url, { ...( api ? { headers: { Accept: 'application/vnd.github+json' } } : {} ), ...( ac ? { signal: ac.signal } : {} ) } ); } finally { if ( to ) clearTimeout( to ); }

			} catch {

				this._fail();
				return cached ? { data: cached.body, cached: true, stale: true, status: cached.status } : { data: null, error: 'network', status: 0 };

			}

			if ( api ) this._readRate( res );
			if ( res.status >= 500 ) { this._fail(); return cached ? { data: cached.body, cached: true, stale: true, status: cached.status } : { data: null, error: 'HTTP ' + res.status, status: res.status }; }
			this.backoffMs = 0;
			if ( res.status === 403 || res.status === 429 ) {

				if ( api && this.rate.limited ) return cached ? { data: cached.body, cached: true, stale: true, status: cached.status, limited: true } : { data: null, error: 'rate', status: res.status, limited: true, wait: this.waitS };
				return { data: null, error: 'HTTP ' + res.status, status: res.status };

			}

			if ( res.status === 404 ) { this._put( key, null, 404 ); return { data: null, error: 'not found', status: 404 }; }
			if ( ! res.ok ) return { data: null, error: 'HTTP ' + res.status, status: res.status };
			let body;
			try { body = api ? await res.json() : await res.text(); } catch { return { data: null, error: 'bad answer', status: res.status }; }
			this._put( key, body, res.status );
			return { data: body, cached: false, stale: false, status: res.status };

		} )();
		this.inflight.set( key, p );
		try { return await p; } finally { this.inflight.delete( key ); }

	}

	_fail() {

		this.backoffMs = Math.min( 120e3, this.backoffMs ? this.backoffMs * 2 : 2000 );
		this.backoffUntil = this.now() + this.backoffMs;

	}

	// an API path ( '/repos/o/r', with its query ): the parsed JSON
	api( path ) {

		if ( typeof path !== 'string' || path[ 0 ] !== '/' || /[\s\\]/.test( path ) ) return Promise.resolve( { data: null, error: 'bad path', status: 0 } );
		return this._request( 'a:' + path, API + path, true );

	}

	// a file's text from raw.githubusercontent.com ( no quota )
	raw( owner, repo, ref, path ) {

		const enc = ( s ) => String( s ).split( '/' ).map( encodeURIComponent ).join( '/' );
		const url = `${ RAW }/${ encodeURIComponent( owner ) }/${ encodeURIComponent( repo ) }/${ enc( ref || 'HEAD' ) }/${ enc( path ) }`;
		return this._request( 'r:' + url.slice( RAW.length ), url, false ).then( ( r ) => ( { ...r, text: r.data } ) );

	}

	// a cached answer without any call ( the page paints at once from it )
	peek( path ) {

		const e = this._get( 'a:' + path );
		return e ? e.body : undefined;

	}

	clear() {

		this.mem.clear();
		this._store = {};
		try { this.storage?.removeItem( KEY ); } catch { /* none */ }

	}

}
