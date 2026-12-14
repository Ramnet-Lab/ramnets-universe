// Ramnet-Lab's rack data, run by test/run.mjs ( node test/run.mjs ramnetrack ).
import { RAMNET_URL, loadRamnetSnapshot, loadRamnetRack } from '../src/cockpit/RamnetRackData.js';
import { GH_RELAY, ghConfig } from '../src/data/gh.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const names = ( rows ) => rows.map( ( r ) => r.name ).join( ', ' );

async function run() {

	const snap = await loadRamnetSnapshot();
	const p = snap.profile;
	check( 'snapshot: rack data and unchecked status', snap.source === 'snapshot' && Number.isFinite( snap.fetched ) && ! snap.error
		&& snap.upstream.length === 0 && ! Object.keys( snap.status ).length && snap.checkedAt === null, snap.source + ' ' + snap.fetched );
	check( 'snapshot: account and totals across all non-forks', p.name === 'R-lab' && p.github === 'https://github.com/Ramnet-Lab' && /avatars/.test( p.avatar )
		&& p.slogan === 'Projects orbiting a black hole.' && p.rack === 'RAMNET-01' && p.page === RAMNET_URL && RAMNET_URL === 'https://ramnet-lab.github.io/'
		&& p.apps === 15 && p.sites === 0 && p.games === 0 && p.stars === 3 && p.contributions === null, JSON.stringify( p ) );
	check( 'snapshot: seven most recent projects', names( snap.servers ) === 'ramnet-lab.github.io, quest-hud, vLLMForge, network-status, PrivateI, KCX, claim-jumper', names( snap.servers ) );
	check( 'snapshot: links, languages and highlights', snap.servers.every( ( s ) => s.id === s.name.toLowerCase() && s.group === 'site'
		&& s.url === s.repo && s.host === 'github.com' && s.go === 'View on GitHub' && typeof s.desc === 'string'
		&& s.highlights.length <= 3 && s.built.join() === s.stack.Languages.slice( 0, 2 ).join() && ! s.arch.length && s.thumb === null )
		&& snap.servers[ 2 ].highlights.includes( '3 branches' ), snap.servers[ 2 ].highlights.join( ', ' ) );
	check( 'snapshot: four most recent forks', names( snap.plugins ) === 'ghostwriter, rust-anything, rea, craft-anything'
		&& snap.plugins.every( ( f ) => f.repo === p.github + '/' + f.name && typeof f.desc === 'string' && typeof f.lang === 'string'
			&& Number.isFinite( f.stars ) && f.downloads === 0 && f.icon === null && f.app === false ), names( snap.plugins ) );

	const store = new Map(), storage = { getItem: ( k ) => store.get( k ) ?? null, setItem: ( k, v ) => store.set( k, v ) };
	const home = await ( await fetch( './data/home.json' ) ).json();
	const calls = [];
	const fixture = ( reply ) => async ( url, init ) => {

		calls.push( url );
		return url === './data/home.json' ? Response.json( home ) : reply( init );

	};
	const down = await loadRamnetRack( { fetchFn: fixture( () => { throw new TypeError( 'offline' ); } ), storage } );
	ghConfig( {} ); // clear the relay's one-minute backoff before the next fixture
	check( 'load: offline returns the bundled snapshot with an error', down.source === 'snapshot' && down.error && names( down.servers ) === names( snap.servers ) && ! store.size, down.error );
	const bad = await loadRamnetRack( { fetchFn: fixture( () => Response.json( { message: 'bad response' } ) ), storage, snapshot: async () => snap } );
	check( 'load: unreadable response falls back without changing the snapshot', bad.source === 'snapshot' && bad.error && ! snap.error && ! store.size, bad.error );
	const stalled = fixture( ( { signal } ) => new Promise( ( _, reject ) => signal.addEventListener( 'abort', () => reject( signal.reason ) ) ) );
	const late = await loadRamnetRack( { fetchFn: stalled, storage, timeout: 20 } );
	check( 'load: a timeout returns the snapshot', late.source === 'snapshot' && late.error && ! store.size, late.error );

	// Oldest first, with a fork every third row. Both lists exceed the display limits.
	const repos = Array.from( { length: 15 }, ( _, i ) => {

		const n = i + 1, fork = n % 3 === 0, name = ( fork ? 'Fork' : 'Repo' ) + n;
		return {
			name, fork, html_url: p.github + '/' + name, homepage: fork || n === 14 || n === 1 ? 'https://example.org/' + name : null,
			description: null, language: 'Rust', stargazers_count: fork ? 100 : 2, pushed_at: new Date( Date.UTC( 2026, 0, n ) ).toISOString(),
		};

	} );
	repos[ 10 ].homepage = 'example.com/docs';
	repos[ 9 ].homepage = 'bad[host';
	repos[ 7 ].homepage = 'not a valid host';
	home.repos.push( { name: 'Repo13', languages: [ 'Rust', 'C', 'C++' ], branches: [ 'main', 'next' ] } );
	calls.length = 0;
	const fetchFn = fixture( () => Response.json( repos ) );
	const live = await loadRamnetRack( { fetchFn, storage } );
	check( 'live: home data and one request through the relay', live.source === 'live' && calls.length === 2 && calls.includes( './data/home.json' )
		&& calls.includes( GH_RELAY + 'users/Ramnet-Lab/repos?per_page=100&type=owner&sort=pushed' ), calls.join( ', ' ) );
	check( 'live: totals include hidden projects and exclude forks and invalid sites', live.profile.apps === 10 && live.profile.sites === 3 && live.profile.stars === 20, JSON.stringify( live.profile ) );
	check( 'live: newest seven non-forks only', names( live.servers ) === 'Repo14, Repo13, Repo11, Repo10, Repo8, Repo7, Repo5', names( live.servers ) );
	check( 'live: newest four forks only', names( live.plugins ) === 'Fork15, Fork12, Fork9, Fork6' && live.plugins[ 0 ].stars === 100
		&& live.plugins[ 0 ].lang === 'Rust' && live.plugins[ 0 ].repo === repos[ 14 ].html_url, names( live.plugins ) );
	const site = live.servers[ 0 ];
	check( 'live: homepage, source link and new project language', site.url === repos[ 13 ].homepage && site.repo === repos[ 13 ].html_url
		&& site.host === 'example.org' && site.go === 'Open example.org' && site.desc === '' && site.built.join() === 'Rust', site.url + ' ' + site.built );
	const saved = live.servers[ 1 ];
	check( 'live: home supplies branches and languages', saved.highlights.includes( '2 branches' ) && saved.built.join() === 'Rust,C'
		&& saved.stack.Languages.join() === 'Rust,C,C++', saved.highlights.join( ', ' ) );
	const bare = live.servers[ 2 ], invalid = live.servers[ 3 ];
	check( 'live: a schemeless homepage opens with HTTPS', bare.host === 'example.com' && bare.url === 'https://example.com/docs'
		&& bare.go === 'Open example.com' && bare.repo === repos[ 10 ].html_url, bare.url );
	check( 'live: an invalid homepage opens the repository', invalid.host === 'github.com' && invalid.url === repos[ 9 ].html_url
		&& invalid.go === 'View on GitHub', invalid.url );
	check( 'live: a hostname with spaces opens the repository', live.servers[ 4 ].url === repos[ 7 ].html_url, live.servers[ 4 ].url );

	const again = await loadRamnetRack( { fetchFn, storage } );
	check( 'cache: no further requests', again.source === 'cache' && again.fetched === live.fetched && calls.length === 2, again.source + ', fetches ' + calls.length );
	const key = 'ramnet-rack-v1', entry = JSON.parse( store.get( key ) );
	entry.t -= 30 * 60 * 1000;
	store.set( key, JSON.stringify( entry ) );
	const fresh = await loadRamnetRack( { fetchFn, storage } );
	check( 'cache: refresh after 30 minutes', fresh.source === 'live' && calls.length === 4, fresh.source + ', fetches ' + calls.length );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
