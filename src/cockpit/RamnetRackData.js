// Ramnet-Lab's projects and forks, in the same format as ghzgod's rack.
import { ghFetch } from '../data/gh.js';
import bundled from '../data/ramnetRack.json' with { type: 'json' };

export const RAMNET_URL = 'https://ramnet-lab.github.io/';
const LIVE_PATH = 'users/Ramnet-Lab/repos?per_page=100&type=owner&sort=pushed';
const CACHE_KEY = 'ramnet-rack-v1';
const CACHE_MS = 30 * 60 * 1000;

function parseHomepage( h ) {

	if ( ! h ) return null;
	let url;
	try { url = new URL( h ); } catch {

		try { url = new URL( 'https://' + h ); } catch { return null; }

	}
	// Chrome accepts spaces in a hostname and encodes them as %20.
	if ( url.hostname.includes( '%20' ) ) return null;
	return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;

}

function server( r ) {

	const host = r.homepage?.host || 'github.com';
	const built = r.languages.slice( 0, 2 );
	const highlights = [];
	if ( built.length ) highlights.push( 'Written in ' + built.join( ', ' ) );
	if ( r.branches?.length ) highlights.push( r.branches.length === 1 ? '1 branch' : r.branches.length + ' branches' );
	if ( r.pushed ) highlights.push( 'Updated ' + new Date( r.pushed ).toLocaleDateString( 'en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' } ) );

	return {
		id: r.name.toLowerCase(), name: r.name, group: 'site', host, url: r.homepage?.href || r.url, repo: r.url,
		go: r.homepage ? 'Open ' + host : 'View on GitHub', desc: r.description || '', highlights,
		stack: { Languages: r.languages }, built, arch: [], thumb: null,
	};

}

function rackData( account, repos ) {

	const sorted = [ ...repos ].sort( ( a, b ) => new Date( b.pushed ) - new Date( a.pushed ) );
	const own = sorted.filter( ( r ) => ! r.fork ).map( ( r ) => ( { ...r, homepage: parseHomepage( r.homepage ) } ) );
	const forks = sorted.filter( ( r ) => r.fork );
	// The rack's network monitor always displays one server.
	if ( ! own.length ) throw new Error( 'No projects for the Ramnet rack' );
	return {
		source: 'live', fetched: Date.now(),
		profile: {
			name: account.name || account.login, github: account.url, slogan: 'Projects orbiting a black hole.',
			avatar: account.avatar, rack: 'RAMNET-01', page: RAMNET_URL,
			apps: own.length, sites: own.filter( ( r ) => r.homepage ).length, games: 0,
			stars: own.reduce( ( sum, r ) => sum + r.stars, 0 ), contributions: null,
		},
		servers: own.slice( 0, 7 ).map( server ),
		plugins: forks.slice( 0, 4 ).map( ( r ) => ( {
			name: r.name, repo: r.url, desc: r.description || '', stars: r.stars, downloads: 0,
			lang: r.language || '', icon: null, app: false,
		} ) ),
		upstream: [], status: {}, checkedAt: null,
	};

}

function readJson( res ) {

	if ( ! res.ok ) throw new Error( 'HTTP ' + res.status );
	return res.json();

}

async function liveRack( fetchFn, timeout ) {

	const signal = AbortSignal.timeout( timeout );
	const [ home, list ] = await Promise.all( [
		fetchFn( './data/home.json', { signal } ).then( readJson ),
		ghFetch( LIVE_PATH, { signal, headers: { Accept: 'application/vnd.github+json' } }, fetchFn ).then( readJson ),
	] );

	// The live list decides membership. Home supplies the account, branches and extra languages without per-repo requests.
	if ( ! Array.isArray( list ) ) throw new Error( 'Unreadable Ramnet repository list' );
	const known = new Map( home.repos.map( ( r ) => [ r.name, r ] ) );
	const repos = list.map( ( r ) => {

		if ( ! r.name || ! r.html_url ) throw new Error( 'Unreadable Ramnet repository' );
		const saved = known.get( r.name );
		return {
			name: r.name, url: r.html_url, homepage: r.homepage, description: r.description, fork: r.fork,
			pushed: r.pushed_at, stars: r.stargazers_count || 0, language: r.language,
			languages: saved?.languages?.length ? saved.languages : ( r.language ? [ r.language ] : [] ), branches: saved?.branches,
		};

	} );
	return rackData( home.account, repos );

}

export async function loadRamnetSnapshot() {

	return { ...bundled, source: 'snapshot' };

}

export async function loadRamnetRack( { fetchFn = globalThis.fetch?.bind( globalThis ), storage, timeout = 8000, snapshot = loadRamnetSnapshot } = {} ) {

	try {

		if ( storage === undefined ) storage = globalThis.sessionStorage;
		const c = JSON.parse( storage?.getItem( CACHE_KEY ) || 'null' );
		if ( c?.data?.profile && c.data.servers?.length && Date.now() - c.t < CACHE_MS ) return { ...c.data, source: 'cache' };

	} catch { /* storage blocked or a broken entry */ }
	try {

		const data = await liveRack( fetchFn, timeout );
		try { storage?.setItem( CACHE_KEY, JSON.stringify( { t: Date.now(), data } ) ); } catch { /* storage full or blocked */ }
		return data;

	} catch ( e ) {

		let data;
		try { data = await snapshot(); } catch { /* the bundled copy is always available */ }
		return { ...( data || bundled ), source: 'snapshot', error: String( e?.message || e ) };

	}

}
