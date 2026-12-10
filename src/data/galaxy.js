// Galaxy of accounts: the bundled snapshot ( public/data/graph.json, tools/snapshot.mjs ), with the live graph.json as the
// fallback. Embedded in ramnet-lab.github.io the site's own /graph.json is the full galaxy instead, so the counts here match
// the site's ( every account in that file ), and galaxy.refresh() follows its new builds ( the host's ramnet:graph ).

const LIVE_URL = 'https://ramnet-lab.github.io/graph.json';
const SITE_URL = '/graph.json';
const SNAPSHOT_URL = './data/graph.json';
const HOME_URL = './data/galaxy-home.json';
const SYSTEMS_KEY = 'ru-systems';
const MAX_WORMHOLES = 8;
const MAX_UNCHARTED = 4;
const API_REPOS = 16; // an account from the GitHub API: as many planets as the graph keeps for one ( top + own )
const API_FOLLOWS = 30;

async function fetchJson( url, timeoutMs, cache ) {

	const ctl = new AbortController();
	const timer = setTimeout( () => ctl.abort(), timeoutMs );

	try {

		const res = await fetch( url, { signal: ctl.signal, cache: cache || 'default' } );
		if ( ! res.ok ) throw new Error( 'HTTP ' + res.status + ' for ' + url );
		return await res.json();

	} finally {

		clearTimeout( timer );

	}

}

// repos as the worker sends them: each one its JSON text until it is first read. Only get() and the iterators parse;
// keys(), has() and size never do, so a search over repo names costs no parsing
export class LazyRepos extends Map {

	get( k ) {

		let v = super.get( k );
		if ( typeof v === 'string' ) { v = JSON.parse( v ); super.set( k, v ); }
		return v;

	}

	* values() { for ( const k of this.keys() ) yield this.get( k ); }
	* entries() { for ( const k of this.keys() ) yield [ k, this.get( k ) ]; }
	[ Symbol.iterator ]() { return this.entries(); }
	forEach( cb, self ) { for ( const [ k, v ] of this.entries() ) cb.call( self, v, k, this ); }

}

// A whole graph.json as { root, built, accounts ( object ), repos ( Map, values JSON text or objects ), count, timing }.
// Parsed in a worker ( graphWorker.js ): the 30 MB site graph blocks a phone's main thread about 0.5 s when parsed there.
// Without workers it falls back to the main thread
function loadGraph( url, cache, timeoutMs = 60000 ) {

	const abs = new URL( url, document.baseURI ).href;
	const t0 = performance.now();
	const onMain = async () => {

		const json = await fetchJson( abs, timeoutMs, cache );
		return { root: json.root, built: json.built, accounts: json.accounts || {}, repos: new Map( Object.entries( json.repos || {} ) ), count: Object.keys( json.accounts || {} ).length, timing: { worker: false, fetchParseMs: performance.now() - t0 } };

	};

	let worker;
	try { worker = new Worker( new URL( './graphWorker.js', import.meta.url ), { type: 'module' } ); } catch { return onMain(); }

	return new Promise( ( resolve, reject ) => {

		const timer = setTimeout( () => { worker.terminate(); reject( new Error( 'timeout for ' + abs ) ); }, timeoutMs );
		const done = () => { clearTimeout( timer ); worker.terminate(); };
		worker.onmessage = ( e ) => {

			done();
			const d = e.data;
			if ( ! d.ok ) { reject( new Error( d.error ) ); return; }
			d.timing.worker = true;
			d.timing.totalMs = performance.now() - t0;
			resolve( d );

		};
		worker.onerror = ( e ) => { e.preventDefault(); done(); onMain().then( resolve, reject ); }; // the worker itself failed to load
		worker.postMessage( { id: 1, url: abs, cache } );

	} );

}

function stubRepo( full ) {

	const parts = full.split( '/' );
	return { n: parts[ 1 ] || full, full, sg: 0, lang: null, d: '', owner: parts[ 0 ], db: 'main', url: 'https://github.com/' + full, by: [], b: [], nb: 0, stub: true };

}

// A graph repo ( short field names ) as a planet: the long names seed.js and the cards read, alongside the short ones.
// branches are the moons, at most the graph's own cap ( 7 ); branchCount is the true count ( nb ), never below the list,
// or null when it is unknown ( an account from the GitHub API, where only the default branch is fetched ).
export function planetOf( r, starred ) {

	const branches = ( Array.isArray( r.b ) ? r.b : [] ).filter( ( x ) => typeof x === 'string' || typeof x === 'number' ).map( String );
	const nb = Number.isFinite( r.nb ) ? r.nb : null;
	return {
		...r,
		starred: !! starred,
		name: r.n || r.name || ( r.full ? r.full.split( '/' )[ 1 ] : '' ),
		description: r.d || r.description || '',
		language: r.lang || r.language || null,
		stars: r.sg || r.stars || 0,
		fork: !! r.fork,
		archived: !! r.archived,
		branches,
		branchCount: nb === null ? ( r.stub ? 0 : null ) : Math.max( nb, branches.length ),
		moons: branches.slice()
	};

}

// the accounts a login links to, in graph order: each once, never itself
function linksOf( login, list ) {

	return [ ...new Set( list || [] ) ].filter( ( l ) => typeof l === 'string' && l && l !== login );

}

// Pure indexing step, shared by loadGalaxy and the node test.
// A home slice ( public/data/galaxy-home.json, tools/galaxy-home.mjs ) carries `wh` ( the account's wormholes, sorted, known
// in the FULL graph ) and `un` ( its first uncharted follows ) on every account, because the follows of its follows are not
// in the slice. system() answers from those until galaxy.ensureFull() has merged the whole graph in.
export function indexGraph( json ) {

	const accounts = new Map( Object.entries( json.accounts || {} ) );
	const repos = new LazyRepos( Object.entries( json.repos || {} ) );
	const communities = new Map();

	for ( const a of accounts.values() ) {

		if ( a.c === undefined || a.c === null ) continue;
		communities.set( a.c, ( communities.get( a.c ) || 0 ) + 1 );

	}

	function planet( full, starred ) {

		return planetOf( repos.get( full ) || stubRepo( full ), starred );

	}

	function system( login ) {

		const account = accounts.get( login );
		if ( ! account ) return null;

		const seen = new Set();
		const planets = [];

		for ( const full of account.top || [] ) {

			if ( seen.has( full ) ) continue;
			seen.add( full );
			planets.push( planet( full, true ) );

		}

		for ( const full of account.own || [] ) {

			if ( seen.has( full ) ) continue;
			seen.add( full );
			planets.push( planet( full, false ) );

		}

		if ( ! g.full && account.wh ) return { account, planets, wormholes: linksOf( login, account.wh ).slice( 0, MAX_WORMHOLES ), uncharted: linksOf( login, account.un ).slice( 0, MAX_UNCHARTED ), communities: account.whc || {} };

		const follows = linksOf( login, account.follows );
		const known = follows.filter( ( l ) => accounts.has( l ) );
		known.sort( ( a, b ) => ( accounts.get( b ).fw || 0 ) - ( accounts.get( a ).fw || 0 ) );

		return {
			account,
			planets,
			wormholes: known.slice( 0, MAX_WORMHOLES ),
			uncharted: follows.filter( ( l ) => ! accounts.has( l ) ).slice( 0, MAX_UNCHARTED )
		};

	}

	function search( q ) {

		const needle = String( q || '' ).trim().toLowerCase();
		if ( ! needle ) return [];

		const out = [];
		const logins = [];
		const rest = [];

		for ( const a of accounts.values() ) {

			if ( a.login.toLowerCase().includes( needle ) ) logins.push( a );
			else if ( a.name && a.name.toLowerCase().includes( needle ) ) rest.push( a );

		}

		for ( const a of logins ) out.push( { type: 'account', login: a.login, name: a.name } );
		for ( const a of rest ) out.push( { type: 'account', login: a.login, name: a.name } );

		if ( out.length < 20 ) {

			for ( const full of repos.keys() ) {

				if ( full.toLowerCase().includes( needle ) ) out.push( { type: 'repo', full, owner: repos.get( full ).owner } );
				if ( out.length >= 20 ) break;

			}

		}

		return out.slice( 0, 20 );

	}

	const g = { root: json.root, built: json.built, accounts, repos, communities, system, search, full: true, total: accounts.size, ensureFull: () => Promise.resolve( g ), onFull: () => {}, onChange: () => {}, refresh: () => Promise.resolve( g ) };
	return g;

}

function communitiesOf( accounts ) {

	const out = new Map();

	for ( const a of accounts.values() ) {

		if ( a.c === undefined || a.c === null ) continue;
		out.set( a.c, ( out.get( a.c ) || 0 ) + 1 );

	}

	return out;

}

// the site's count and the snapshot's are kept apart: the standalone app on the same origin must not stand in for the site
const systemsKey = ( g ) => SYSTEMS_KEY + ( g && g.site ? '-site' : '' );

// The count the chart announces while it loads: the last live count this browser saw, else the slice's own total.
// Embedded in the site it is never below what the site is known to hold: the host's own count ( ramnet:galaxy, siteCount ),
// the last site count stored here, or the total so far
export function knownSystems( g ) {

	let n = 0;
	try { n = Number( localStorage.getItem( systemsKey( g ) ) ) || 0; } catch { /* storage blocked */ }
	if ( g && g.site ) return Math.max( n, g.total || 0, g.siteCount || 0 );
	return n > 0 ? n : g.total;

}

const RETRY_MS = 10000; // the first retry of a failed site graph; each later one waits twice as long, up to RETRY_MAX_MS
const RETRY_MAX_MS = 300000;

// The small boot slice as a galaxy with the same interface as indexGraph; full is false until ensureFull() resolves.
export function indexSlice( slice, { site = false } = {} ) {

	const g = indexGraph( { root: slice.root, built: slice.built, accounts: slice.accounts, repos: slice.repos } );
	const sliceAccounts = new Set( g.accounts.keys() );
	const sliceRepos = new Set( g.repos.keys() );
	const once = [];
	const always = [];
	const sources = site ? [ SITE_URL, SNAPSHOT_URL, LIVE_URL ] : [ SNAPSHOT_URL, LIVE_URL ];
	let fullAccounts = new Set();
	let fullRepos = new Set();
	let pending = null;
	let queue = Promise.resolve();
	let retryTimer = null;
	let retries = 0;
	let warned = false;

	g.full = false;
	g.site = site;
	g.siteCount = 0; // the host page's own count of its graph.json ( ramnet:galaxy ), when it has told us
	g.charting = site; // embedded: true until the site's own graph is in, whatever stands in for it meanwhile
	g.siteError = null; // why the site graph last failed to load
	g.total = ( slice.totals && slice.totals.systems ) || g.accounts.size;
	if ( site ) g.total = knownSystems( g ); // the site's last count this browser saw, until its graph is in
	g.onFull = ( cb ) => { if ( g.full ) cb(); else once.push( cb ); };
	g.onChange = ( cb ) => { always.push( cb ); }; // after every merge: the first full graph and each refresh

	// merge a loaded graph in place, in its order; systems added since boot ( registerSystem ) stay
	function merge( d, source ) {

		const t0 = performance.now();
		const extraA = [ ...g.accounts.keys() ].filter( ( l ) => ! sliceAccounts.has( l ) && ! fullAccounts.has( l ) && ! ( l in d.accounts ) ).map( ( l ) => [ l, g.accounts.get( l ) ] );
		const extraR = [ ...g.repos.keys() ].filter( ( f ) => ! sliceRepos.has( f ) && ! fullRepos.has( f ) && ! d.repos.has( f ) ).map( ( f ) => [ f, g.repos.get( f ) ] );
		g.accounts.clear();
		g.repos.clear();
		for ( const l in d.accounts ) g.accounts.set( l, d.accounts[ l ] );
		for ( const [ f, r ] of d.repos ) g.repos.set( f, r );
		fullAccounts = new Set( g.accounts.keys() );
		fullRepos = new Set( g.repos.keys() );
		for ( const [ l, a ] of extraA ) g.accounts.set( l, a );
		for ( const [ f, r ] of extraR ) g.repos.set( f, r );
		g.communities.clear();
		for ( const [ c, n ] of communitiesOf( g.accounts ) ) g.communities.set( c, n );
		g.root = d.root || g.root;
		g.built = d.built || g.built;
		// a stand-in for the site's graph ( the bundled snapshot after the site graph failed ) never lowers the count shown
		const keep = site && source !== 'site' ? knownSystems( g ) : 0;
		g.source = source;
		g.total = Math.max( d.count, keep ); // every account in that graph.json, as the site counts them
		g.timing = { ...d.timing, mergeMs: performance.now() - t0 };
		const first = ! g.full;
		g.full = true;
		if ( site && source === 'site' ) { g.charting = false; g.siteError = null; clearTimeout( retryTimer ); retryTimer = null; retries = 0; }
		// only the site's own count is kept for the site: a stand-in's would announce too few next visit
		if ( ! site || source === 'site' ) try { localStorage.setItem( systemsKey( g ), String( g.total ) ); } catch { /* storage blocked */ }
		if ( first ) for ( const cb of once.splice( 0 ) ) { try { cb(); } catch { /* a listener must not break the others */ } }
		for ( const cb of always ) { try { cb(); } catch { /* as above */ } }

	}

	// the site graph did not load: say why once on the console ( a visitor can report it ), and try it again later, each wait
	// twice the last. Whatever stands in meanwhile keeps the larger known count, and charting stays true
	function siteFailed( e ) {

		g.siteError = String( e && e.message || e );
		if ( ! warned ) { warned = true; console.warn( `Ramnets Universe: the site's galaxy graph ( ${ SITE_URL } ) did not load: ${ g.siteError }. Showing the site's count and trying again.` ); }
		if ( retryTimer || ! g.charting ) return;
		const wait = Math.min( RETRY_MS * 2 ** retries, RETRY_MAX_MS );
		retries ++;
		retryTimer = setTimeout( async () => {

			try { merge( await loadGraph( SITE_URL, undefined, 300000 ), 'site' ); } catch ( err ) { retryTimer = null; siteFailed( err ); }

		}, wait );

	}

	// the host's count of its own graph.json ( ramnet:galaxy {systems} ): shown at once while the site graph is not in
	g.setSiteCount = ( n ) => {

		if ( ! site || ! Number.isFinite( n ) || n <= 0 ) return;
		g.siteCount = n;
		if ( g.charting ) {

			g.total = Math.max( n, g.full ? g.accounts.size : 0 );
			try { localStorage.setItem( systemsKey( g ), String( n ) ); } catch { /* storage blocked */ }

		}

	};

	g.ensureFull = () => {

		if ( g.full ) return Promise.resolve( g );
		if ( pending ) return pending;
		pending = ( async () => {

			let err;
			for ( const url of sources ) {

				try {

					// the site graph is tens of MB: on a slow link the download alone can pass a minute. Should it fail, the
					// bundled snapshot stands in ( a tenth of the site's galaxy ) while the site graph is tried again
					const d = await loadGraph( url, undefined, url === SITE_URL ? 300000 : 60000 );
					merge( d, url === SITE_URL ? 'site' : url === LIVE_URL ? 'live' : 'snapshot' );
					return g;

				} catch ( e ) {

					err = e;
					if ( url === SITE_URL ) siteFailed( e );

				}

			}

			throw err;

		} )();
		pending.catch( () => { pending = null; } ); // a failed load can be tried again
		return pending;

	};

	// the host saw a new build of its graph.json: fetch it past the HTTP cache and merge it in place once canApply() allows
	// ( not mid-jump or mid-opening ). The fetch and the parse run meanwhile, off the main thread. Calls run one after another
	g.refresh = ( built, { canApply = () => true } = {} ) => {

		const run = async () => {

			if ( ! g.full ) await g.ensureFull();
			if ( built && built === g.built ) return g;
			const d = await loadGraph( sources[ 0 ], 'no-cache' );
			if ( d.built && d.built === g.built && d.count === g.total && ! g.charting ) return g;
			while ( ! canApply() ) await new Promise( ( r ) => setTimeout( r, 250 ) );
			merge( d, site ? 'site' : g.source );
			return g;

		};

		queue = queue.then( run, run );
		return queue;

	};

	return g;

}

export async function loadGalaxy( { site = false } = {} ) {

	// the home slice, a few tens of KB; the full graph waits for ensureFull(). On the site it follows soon after, in idle
	// time, since the cockpit shows its count
	try {

		const g = indexSlice( await fetchJson( HOME_URL, 12000 ), { site } );
		g.source = 'slice';
		if ( site ) ( window.requestIdleCallback || ( ( f ) => setTimeout( f, 1500 ) ) )( () => g.ensureFull().catch( () => {} ), { timeout: 4000 } );
		return g;

	} catch { /* no slice on this deploy: load the whole graph as before */ }

	let json;
	let source = 'snapshot';

	try {

		json = await fetchJson( site ? SITE_URL : SNAPSHOT_URL, site ? 300000 : 12000 );
		if ( site ) source = 'site';

	} catch {

		json = await fetchJson( LIVE_URL, 12000 );
		source = 'live';

	}

	const g = indexGraph( json );
	g.source = source;
	return g;

}

function rateError( res, code, message ) {

	const err = new Error( message );
	err.code = code;

	if ( code === 'rate_limited' ) {

		const reset = Number( res.headers.get( 'X-RateLimit-Reset' ) );
		const retry = Number( res.headers.get( 'Retry-After' ) );
		err.resetAt = reset ? new Date( reset * 1000 ) : retry ? new Date( Date.now() + retry * 1000 ) : null;

	}

	return err;

}

async function ghGet( url ) {

	const res = await fetch( url, { headers: { 'Accept': 'application/vnd.github+json' } } );
	if ( res.status === 403 || res.status === 429 ) throw rateError( res, 'rate_limited', 'GitHub rate limit reached' );
	if ( res.status === 404 ) throw rateError( res, 'not_found', 'Account not found' );
	if ( ! res.ok ) throw new Error( 'GitHub ' + res.status );
	return res.json();

}

export async function loadUncharted( login ) {

	const name = encodeURIComponent( login );
	const user = await ghGet( 'https://api.github.com/users/' + name );
	const list = await ghGet( 'https://api.github.com/users/' + name + '/repos?sort=pushed&per_page=' + API_REPOS );
	// the accounts it follows become its wormholes ( those in the graph ) and uncharted links; a failure here costs only those
	const following = await ghGet( 'https://api.github.com/users/' + name + '/following?per_page=' + API_FOLLOWS ).catch( () => [] );

	const account = {
		login: user.login,
		name: user.name,
		bio: user.bio || '',
		av: user.avatar_url,
		fw: user.followers,
		fg: user.following,
		rp: user.public_repos,
		org: user.type === 'Organization',
		follows: Array.isArray( following ) ? following.map( ( f ) => f && f.login ).filter( Boolean ) : [],
		top: [],
		own: list.map( ( r ) => r.full_name ),
		depth: null,
		c: null
	};

	// only the default branch is known without one more request per repo: nb stays unknown rather than a false 1
	const planets = list.map( ( r ) => planetOf( {
		n: r.name,
		full: r.full_name,
		sg: r.stargazers_count,
		lang: r.language || null,
		d: r.description || '',
		owner: r.owner.login,
		db: r.default_branch,
		url: r.html_url,
		homepage: r.homepage || '',
		topics: r.topics || [],
		size: r.size || 0,
		forks: r.forks_count || 0,
		fork: !! r.fork,
		archived: !! r.archived,
		by: [],
		b: r.default_branch ? [ r.default_branch ] : [],
		nb: null
	}, false ) );

	return { account, planets, wormholes: [], uncharted: [] };

}

// Adds a loadUncharted() result to a loaded galaxy so galaxy.system( login ) answers for it
export function registerSystem( galaxy, sys ) {

	const a = sys.account;
	galaxy.accounts.set( a.login, a );

	for ( const p of sys.planets ) {

		const repo = { ...p };
		for ( const k of [ 'starred', 'moons', 'name', 'description', 'language', 'stars', 'branches', 'branchCount' ] ) delete repo[ k ];
		galaxy.repos.set( p.full, repo );

	}

	return galaxy.system( a.login );

}

// the plain sentence for a rate-limited answer; the reset time is local, from the response headers
export function rateLimitMessage( err ) {

	const at = err && err.resetAt instanceof Date && ! isNaN( err.resetAt ) ? err.resetAt : null;
	if ( ! at ) return "GitHub's hourly limit is reached. Try this system again later.";
	return "GitHub's hourly limit is reached. Try this system again after " + at.toLocaleTimeString( [], { hour: 'numeric', minute: '2-digit' } ) + '.';

}
