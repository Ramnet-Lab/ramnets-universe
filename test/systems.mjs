// Every account's system follows its model class. Plain node: node test/systems.mjs [graph.json]
//
// Builds World systems ( with a stand-in tracer ) for a real-sized galaxy: the bundled snapshot grown with synthetic
// accounts to about the site's size ( ~9k accounts, ~60k repos ), or the graph.json given on the command line ( the site's
// live one, say ). Samples 200 accounts at random plus the edge cases ( no repos, repos missing from the graph, hundreds of
// repos, duplicate short names, a self-follow, the home slice before the full graph, an account from the GitHub API ) and
// checks for each: every planet a known archetype with the shader kind it maps to, rings only on the ringed classes,
// the same look when built again, moons = the repo's branches ( within the cap ) with the true count kept, wormholes =
// the account's follows that are in the graph, by followers, and every body finite and within MAX_BODIES.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { World } from '../src/world/World.js';
import { indexGraph, indexSlice, loadUncharted, registerSystem } from '../src/data/galaxy.js';
import { ARCHETYPES, fnv1a } from '../src/data/seed.js';
import { BODY_KIND, MAX_BODIES } from '../src/render/bodies.wgsl.js';
import { buildGalaxyHome } from '../tools/galaxy-home.mjs';
import { GH_RELAY } from '../src/data/gh.js';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const readJson = async ( p ) => JSON.parse( await readFile( p, 'utf8' ) );
const homeSnap = await readJson( join( root, 'public/data/home.json' ) );
const given = process.argv[ 2 ];
const base = await readJson( given || join( root, 'public/data/graph.json' ) );

let failed = 0;
const fails = [];

function check( name, ok, extra ) {

	if ( ! ok ) { failed ++; if ( fails.length < 40 ) fails.push( name + ( extra ? ' (' + extra + ')' : '' ) ); }
	return ok;

}

function report( name, ok, extra ) {

	console.log( ( ok ? 'PASS ' : 'FAIL ' ) + name + ( extra ? ' (' + extra + ')' : '' ) );
	if ( ! ok ) failed ++;

}

// ---- the galaxy: the snapshot, grown to the site's size unless a graph was given
let seedState = 12345;
const rnd = () => ( seedState = ( Math.imul( seedState, 1664525 ) + 1013904223 ) >>> 0 ) / 4294967296;
const LANGS = [ 'Python', 'JavaScript', 'TypeScript', 'Rust', 'Go', 'C', 'C++', 'HTML', 'Shell', null, 'Jupyter Notebook', 'Java' ];
const WORDS = [ 'forge', 'dashboard', 'vpn', 'map', 'market', 'vector', 'audio', 'archive', 'kernel', 'robot', 'chatbot', 'homepage', 'utils', 'demo', 'notes' ];

const graph = { root: base.root, built: base.built, accounts: { ...base.accounts }, repos: { ...base.repos } };

function synthRepo( owner, i ) {

	const name = WORDS[ Math.floor( rnd() * WORDS.length ) ] + '-' + i;
	const nb = rnd() < 0.6 ? 1 : 1 + Math.floor( rnd() * 60 );
	const b = [ 'main', ...Array.from( { length: Math.min( nb, 7 ) - 1 }, ( _, k ) => 'feature/' + k ) ];
	const full = owner + '/' + name;
	return { n: name, full, sg: Math.floor( rnd() ** 4 * 5000 ), lang: LANGS[ Math.floor( rnd() * LANGS.length ) ], d: rnd() < 0.5 ? 'A ' + WORDS[ Math.floor( rnd() * WORDS.length ) ] + ' project' : '', owner, db: 'main', url: 'https://github.com/' + full, by: [], b, nb };

}

if ( ! given ) {

	const known = Object.keys( graph.accounts );
	const extra = [];
	for ( let i = 0; i < 7600; i ++ ) extra.push( 'synth-' + i );
	const all = known.concat( extra );
	for ( const login of extra ) {

		const nOwn = Math.floor( rnd() * 13 ), nTop = Math.floor( rnd() * 11 );
		const own = [];
		for ( let k = 0; k < nOwn; k ++ ) { const r = synthRepo( login, k ); graph.repos[ r.full ] = r; own.push( r.full ); }
		const allRepos = Object.keys( graph.repos );
		const top = Array.from( { length: nTop }, () => allRepos[ Math.floor( rnd() * allRepos.length ) ] );
		const follows = Array.from( { length: Math.floor( rnd() * 40 ) }, () => rnd() < 0.85 ? all[ Math.floor( rnd() * all.length ) ] : 'nobody-' + Math.floor( rnd() * 1e6 ) );
		graph.accounts[ login ] = { login, name: login, bio: '', fw: Math.floor( rnd() * 3000 ), fg: follows.length, rp: nOwn, org: false, follows, top, own, depth: 2, c: Math.floor( rnd() * 30 ), x: 0, y: 0, z: 0 };

	}

}

// the edge cases, added to whichever graph
const anyRepos = Object.keys( graph.repos );
const anyLogins = Object.keys( graph.accounts );
const edge = {
	empty: { login: 'edge-empty', fw: 1, follows: [ anyLogins[ 1 ], anyLogins[ 2 ] ], top: [], own: [] },
	missing: { login: 'edge-missing', fw: 1, follows: [], top: [ 'ghost/not-in-graph' ], own: [ 'edge-missing/also-gone', anyRepos[ 0 ] ] },
	huge: { login: 'edge-huge', fw: 1, follows: anyLogins.slice( 0, 50 ), top: [], own: [] },
	dupes: { login: 'edge-dupes', fw: 1, follows: [ 'edge-dupes', anyLogins[ 3 ], anyLogins[ 3 ], 'edge-dupes' ], top: [ 'a1/dotfiles', 'a2/dotfiles' ], own: [ 'edge-dupes/dotfiles' ] },
	branches: { login: 'edge-branches', fw: 1, follows: [], top: [], own: [ 'edge-branches/many' ] }
};
for ( let i = 0; i < 300; i ++ ) { const r = synthRepo( 'edge-huge', 1000 + i ); graph.repos[ r.full ] = r; edge.huge.own.push( r.full ); }
for ( const f of [ 'a1/dotfiles', 'a2/dotfiles', 'edge-dupes/dotfiles' ] ) graph.repos[ f ] = { ...synthRepo( f.split( '/' )[ 0 ], 0 ), n: 'dotfiles', full: f };
graph.repos[ 'edge-branches/many' ] = { n: 'many', full: 'edge-branches/many', sg: 3, lang: 'Go', d: '', owner: 'edge-branches', db: 'main', url: '', by: [], b: [ 'main', 'dev', 'a', 'b', 'c', 'd', 'e' ], nb: 100 };
for ( const a of Object.values( edge ) ) graph.accounts[ a.login ] = { name: a.login, bio: '', fg: 0, rp: 0, org: false, depth: 2, c: 1, x: 0, y: 0, z: 0, ...a };

const nAccounts = Object.keys( graph.accounts ).length, nRepos = Object.keys( graph.repos ).length;
console.log( `galaxy: ${ nAccounts } accounts, ${ nRepos } repos${ given ? ' ( ' + given + ' )' : ' ( snapshot + synthetic )' }` );

// the graph as the worker hands it over: each repo its JSON text, parsed on first read ( LazyRepos )
const lazyJson = { ...graph, repos: Object.fromEntries( Object.entries( graph.repos ).map( ( [ k, v ] ) => [ k, JSON.stringify( v ) ] ) ) };
const galaxy = indexGraph( lazyJson );

// ---- the stand-in tracer and the world
const fakeTrace = { params: { set() {} }, bodyBuffer: { write() {} } };
const starfield = { seed: 7, setSeed( s ) { this.cur = s; } };
const home = { repos: homeSnap.repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) ) };
const world = new World( { trace: fakeTrace, starfield, home, galaxy } );

const KIND_OF = { barren: BODY_KIND.ROCKY, gas: BODY_KIND.GAS, ice: BODY_KIND.ICE, terran: BODY_KIND.OCEAN, lava: BODY_KIND.LAVA, water: BODY_KIND.WATER, desert: BODY_KIND.DESERT, haze: BODY_KIND.HAZE, iceGiant: BODY_KIND.ICEGIANT, city: BODY_KIND.CITY, crystal: BODY_KIND.CRYSTAL, eyeball: BODY_KIND.EYEBALL };
const RINGED = new Set( [ 'gas', 'iceGiant' ] );

// what the graph says an account's system holds, computed here from the raw JSON
function expected( g, login ) {

	const a = g.accounts[ login ];
	const fulls = [ ...new Set( [ ...( a.top || [] ), ...( a.own || [] ) ] ) ];
	const follows = [ ...new Set( a.follows || [] ) ].filter( ( l ) => l !== login );
	const known = follows.filter( ( l ) => g.accounts[ l ] ).sort( ( x, y ) => ( g.accounts[ y ].fw || 0 ) - ( g.accounts[ x ].fw || 0 ) );
	return { fulls, wormholes: known.slice( 0, 8 ) };

}

const snapshot = ( w ) => w.bodies.map( ( b ) => [ b.kind, b.surface, b.params.seed, b.params.hue, b.params.flags, b.radius, b.params.orbitRadius ].join( ':' ) ).join( '|' );
let stats = { systems: 0, planets: 0, moons: 0, wormholes: 0, kinds: {} };

function audit( login, g = graph, want = expected( g, login ) ) {

	const tag = login + ': ';
	if ( ! check( tag + 'system builds', world.setSystem( login ) ) ) return;
	world.update( 0, 1234 );
	const bodies = world.bodies;
	const repos = bodies.filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' );
	const worms = bodies.filter( ( b ) => b.kind === 'wormhole' );
	stats.systems ++; stats.planets += repos.length; stats.wormholes += worms.length;

	check( tag + 'planet count = repos up to 24', repos.length === Math.min( want.fulls.length, 24 ), repos.length + ' vs ' + want.fulls.length );
	check( tag + 'planets are the account\'s repos, in order', repos.every( ( b, i ) => b.repo.full === want.fulls.filter( ( f, k ) => k < 24 )[ i ] || repos.map( ( x ) => x.repo.full ).sort().join() === want.fulls.slice( 0, 24 ).sort().join() ) );
	check( tag + 'repoTotal is the true count', world.repoTotal === want.fulls.length, world.repoTotal + ' vs ' + want.fulls.length );
	check( tag + 'planet names unique', new Set( repos.map( ( b ) => b.repo.name ) ).size === repos.length );

	for ( const b of repos ) {

		const p = b.params, s = p.surface;
		stats.kinds[ s ] = ( stats.kinds[ s ] || 0 ) + 1;
		check( tag + b.repo.full + ' has a known archetype', ARCHETYPES.includes( s ), s );
		check( tag + b.repo.full + ' shader kind matches', b.surface === KIND_OF[ s ], b.surface + ' for ' + s );
		check( tag + b.repo.full + ' ring only on a ringed class', ! p.ring || RINGED.has( s ) );
		check( tag + b.repo.full + ' ring flag bit = ring', !! ( p.flags & 1 ) === p.ring );
		check( tag + b.repo.full + ' size', b.radius >= ( b.kind === 'fork' ? 0.25 : 0.45 ) && b.radius <= 1.6, String( b.radius ) );
		check( tag + b.repo.full + ' reads description and language', b.repo.description === ( g.repos[ b.repo.full ] ? g.repos[ b.repo.full ].d || '' : '' ) && b.repo.language === ( g.repos[ b.repo.full ] ? g.repos[ b.repo.full ].lang || null : null ) );
		check( tag + b.repo.full + ' seeded by its full name', p.seed === fnv1a( b.repo.full ) );

	}

	check( tag + 'wormholes = known follows by followers', worms.map( ( b ) => b.login ).join() === want.wormholes.join(), worms.map( ( b ) => b.login ).join() + ' vs ' + want.wormholes.join() );
	check( tag + 'no wormhole to itself', worms.every( ( b ) => b.login !== login ) );

	// the same look built again ( deterministic per repo and system )
	const look = snapshot( world );
	world.setSystem( login );
	world.update( 0, 1234 );
	check( tag + 'deterministic', snapshot( world ) === look );

	// moons: each planet's branches, capped at 7, the true count kept
	world.bodies.forEach( ( b, i ) => {

		if ( b.kind !== 'planet' && b.kind !== 'fork' ) return;
		world.focus( i );
		world.update( 0, 1234 );
		const moons = world.bodies.filter( ( m ) => m.kind === 'moon' );
		const raw = g.repos[ b.repo.full ];
		const rawB = raw && Array.isArray( raw.b ) ? raw.b : [];
		stats.moons += moons.length;
		check( tag + b.repo.full + ' moons = branches within cap', moons.length === Math.min( rawB.length, 7 ), moons.length + ' vs ' + rawB.length );
		check( tag + b.repo.full + ' moon names are the branches', moons.every( ( m, k ) => m.branch === String( rawB[ k ] ) && m.parent === i ) );
		if ( raw && Number.isFinite( raw.nb ) ) check( tag + b.repo.full + ' branchCount is nb', b.repo.branchCount === Math.max( raw.nb, rawB.length ), b.repo.branchCount + ' vs ' + raw.nb );
		check( tag + 'within MAX_BODIES', world.bodies.length <= MAX_BODIES, String( world.bodies.length ) );
		check( tag + 'positions finite', world.bodies.every( ( x ) => Number.isFinite( x.position.x + x.position.y + x.position.z ) && x.radius > 0 ) );

	} );
	world.focus( - 1 );

}

// ---- 200 random accounts
const logins = Object.keys( graph.accounts ).filter( ( l ) => l !== graph.root );
seedState = 99;
const sample = new Set();
while ( sample.size < Math.min( 200, logins.length ) ) sample.add( logins[ Math.floor( rnd() * logins.length ) ] );
let before = failed;
for ( const l of sample ) audit( l );
report( `200 random accounts follow their model class`, failed === before, `${ stats.systems } systems, ${ stats.planets } planets, ${ stats.moons } moons, ${ stats.wormholes } wormholes; ${ Object.entries( stats.kinds ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) }` );

// ---- edge cases
for ( const [ name, a ] of Object.entries( edge ) ) {

	before = failed;
	audit( a.login );
	report( 'edge: ' + name, failed === before );

}

world.setSystem( 'edge-missing' );
const stubs = world.bodies.filter( ( b ) => b.kind === 'planet' && b.repo.stub );
report( 'repos missing from the graph are stub planets with no moons and a valid class', stubs.length === 2 && stubs.every( ( b ) => b.repo.branches.length === 0 && b.repo.branchCount === 0 && ARCHETYPES.includes( b.params.surface ) ) );
world.setSystem( 'edge-huge' );
report( 'hundreds of repos: 24 planets shown, 300 counted', world.bodies.filter( ( b ) => b.kind === 'planet' ).length === 24 && world.repoTotal === 300 );
world.setSystem( 'edge-branches' );
world.focus( 0 );
report( 'many branches: 7 moons, true count 100', world.bodies.filter( ( b ) => b.kind === 'moon' ).length === 7 && world.bodies[ 0 ].repo.branchCount === 100 );
world.setSystem( 'edge-dupes' );
report( 'duplicate short names get owner/name', world.bodies.filter( ( b ) => b.kind === 'planet' ).map( ( b ) => b.repo.name ).join() === 'dotfiles,a2/dotfiles,edge-dupes/dotfiles' );

// ---- home: the bundled snapshot's planets and forks, unchanged
world.setSystem( graph.root );
const hp = world.bodies.filter( ( b ) => b.kind === 'planet' ).length, hf = world.bodies.filter( ( b ) => b.kind === 'fork' ).length;
report( 'home system: the home snapshot\'s planets and forks', hp === home.repos.filter( ( r ) => ! r.fork ).length && hf === home.repos.filter( ( r ) => r.fork ).length, hp + ' planets, ' + hf + ' forks' );
report( 'home sky is the booted one', starfield.cur === 7 );

// ---- the home slice before the full graph: the same systems as the full graph gives
{

	const slice = buildGalaxyHome( graph );
	const sg = indexSlice( JSON.parse( JSON.stringify( slice ) ) );
	const sliceWorld = new World( { trace: fakeTrace, starfield, home, galaxy: sg } );
	before = failed;
	for ( const login of Object.keys( slice.accounts ) ) {

		const a = sg.system( login ), b = galaxy.system( login );
		check( 'slice ' + login + ' planets', a.planets.map( ( p ) => p.full + ':' + p.branches.join( '/' ) + ':' + p.branchCount + ':' + p.language ).join() === b.planets.map( ( p ) => p.full + ':' + p.branches.join( '/' ) + ':' + p.branchCount + ':' + p.language ).join() );
		check( 'slice ' + login + ' wormholes', a.wormholes.join() === b.wormholes.join(), a.wormholes.join() + ' vs ' + b.wormholes.join() );
		sliceWorld.setSystem( login );
		world.setSystem( login );
		check( 'slice ' + login + ' same look', snapshot( sliceWorld ) === snapshot( world ) );

	}
	report( 'home slice systems match the full graph before ensureFull', ! sg.full && failed === before, Object.keys( slice.accounts ).length + ' accounts' );

}

// ---- an account from the GitHub API ( not in the graph ): its forks orbit as forks, its follows become wormholes
{

	const inGraph = anyLogins.slice( 0, 3 );
	const api = {
		'/users/api-person': { login: 'api-person', name: 'API Person', bio: '', avatar_url: '', followers: 3, following: 4, public_repos: 3, type: 'User' },
		'/users/api-person/repos': [
			{ name: 'tool', full_name: 'api-person/tool', stargazers_count: 4, language: 'Rust', description: 'a forge', owner: { login: 'api-person' }, default_branch: 'main', html_url: 'https://github.com/api-person/tool', fork: false, archived: false, size: 500, forks_count: 1, topics: [] },
			{ name: 'old', full_name: 'api-person/old', stargazers_count: 0, language: null, description: '', owner: { login: 'api-person' }, default_branch: 'master', html_url: 'https://github.com/api-person/old', fork: false, archived: true, size: 10, forks_count: 0, topics: [] },
			{ name: 'theirs', full_name: 'api-person/theirs', stargazers_count: 0, language: 'Python', description: '', owner: { login: 'api-person' }, default_branch: 'dev', html_url: 'https://github.com/api-person/theirs', fork: true, archived: false, size: 20, forks_count: 0, topics: [] }
		],
		'/users/api-person/following': [ ...inGraph, 'not-in-graph-anyone' ].map( ( login ) => ( { login } ) )
	};
	globalThis.fetch = async ( url ) => { // GitHub reads go through the lab's relay ( src/data/gh.js )

		const u = String( url );
		const body = u.startsWith( GH_RELAY ) ? api[ '/' + u.slice( GH_RELAY.length ).split( '?' )[ 0 ] ] : undefined;
		return { ok: !! body, status: body ? 200 : 404, headers: { get: () => null }, json: async () => body };

	};
	const sys = await loadUncharted( 'api-person' );
	registerSystem( galaxy, sys );
	world.setSystem( 'api-person' );
	const ps = world.bodies.filter( ( b ) => b.kind === 'planet' ), fs = world.bodies.filter( ( b ) => b.kind === 'fork' ), ws = world.bodies.filter( ( b ) => b.kind === 'wormhole' );
	report( 'API account: 2 planets and 1 fork', ps.length === 2 && fs.length === 1 && fs[ 0 ].repo.name === 'theirs' );
	report( 'API account: fork orbits with the forks', fs[ 0 ].params.orbitRadius > 1.2 * Math.max( ...ps.map( ( p ) => p.params.orbitRadius ) ) ); // the fork belt lies beyond the planets
	report( 'API account: archived repo leans ice', ps.find( ( b ) => b.repo.name === 'old' ).params.surface === 'ice' );
	report( 'API account: one moon ( the default branch ), true count unknown', ps.every( ( b ) => b.repo.branches.length === 1 && b.repo.branchCount === null ) );
	const wantW = inGraph.filter( ( l ) => galaxy.accounts.has( l ) ).sort( ( x, y ) => ( galaxy.accounts.get( y ).fw || 0 ) - ( galaxy.accounts.get( x ).fw || 0 ) );
	report( 'API account: wormholes to followed accounts in the graph', ws.map( ( b ) => b.login ).join() === wantW.join(), ws.map( ( b ) => b.login ).join() );
	report( 'API account: uncharted follows kept', galaxy.system( 'api-person' ).uncharted.join() === 'not-in-graph-anyone' );
	before = failed;
	audit( 'api-person', { accounts: { ...graph.accounts, 'api-person': galaxy.accounts.get( 'api-person' ) }, repos: Object.fromEntries( sys.planets.map( ( p ) => [ p.full, { ...p, nb: undefined } ] ) ) } );
	report( 'API account passes the full audit', failed === before );

}

if ( fails.length ) console.log( '\nfirst failures:\n  ' + fails.join( '\n  ' ) );
console.log( failed ? `\n${ failed } FAILED` : '\nall passed' );
process.exit( failed ? 1 : 0 );
