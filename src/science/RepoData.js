// What the science station knows of a repository beyond the graph: its language byte shares ( GitHub's languages API ), its
// dependencies ( the manifest on raw.githubusercontent.com: no API quota ) and its releases ( the releases API ). Everything is
// fetched through the GitHub relay ( src/data/gh.js ), for the instrument's target only, one request at a time, cached in memory and in localStorage, and
// skipped while GitHub's rate limit is spent. When a value cannot be fetched it is derived from what the graph already has
// ( language list, topics, description ) and marked so: every value carries src: 'graph' | 'api' | 'raw' | 'derived' | 'inferred'.
//
//   repoInfo( repo )            the graph's facts, now ( never waits ): { full, languages: [ { name, share, src } ], libs: [ { name,
//                               eco, weight, dev, src } ], releases: { count, last, cadenceDays, src } | null, ... }
//   requestDetail( repo, fetch ) starts the fetches for a repo once; repoInfo returns the richer data when they land

import { fnv1a } from '../data/seed.js';
import { ghFetch } from '../data/gh.js';

const KEY = 'ru-science-v1';
const TTL = 3 * 864e5; // cache entries are kept three days
const cache = new Map();
let store = null;
let rateUntil = 0; // epoch ms: the API is not called again before this
let busy = null;
const queue = [];
let fetchFn = typeof fetch !== 'undefined' ? ( ...a ) => fetch( ...a ) : null;
let listeners = [];

export function setFetch( fn ) { fetchFn = fn; }
export function onDetail( fn ) { listeners.push( fn ); }
export function rateLimited() { return Date.now() < rateUntil; }

function load() {

	if ( store ) return store;
	store = {};
	try { store = JSON.parse( localStorage.getItem( KEY ) || '{}' ) || {}; } catch { store = {}; }
	const now = Date.now();
	for ( const k in store ) if ( ! store[ k ] || now - store[ k ].t > TTL ) delete store[ k ];
	return store;

}

function save( full, d ) {

	load()[ full ] = { ...d, t: Date.now() };
	try { localStorage.setItem( KEY, JSON.stringify( store ) ); } catch { /* full or blocked: memory only */ }

}

// ------------------------------------------------------------------------------------------------ GitHub linguist colours

// the language's colour on GitHub ( linguist ): its band sits at that colour's wavelength
export const LANG_COLOR = {
	Python: '#3572A5', JavaScript: '#f1e05a', TypeScript: '#3178c6', Rust: '#dea584', Go: '#00ADD8', C: '#555555', 'C++': '#f34b7d',
	'C#': '#178600', Java: '#b07219', Ruby: '#701516', PHP: '#4F5D95', HTML: '#e34c26', CSS: '#563d7c', SCSS: '#c6538c', Shell: '#89e051',
	Kotlin: '#A97BFF', Swift: '#F05138', Dockerfile: '#384d54', 'Jupyter Notebook': '#DA5B0B', Makefile: '#427819', PLpgSQL: '#336790',
	Lua: '#000080', Vue: '#41b883', Dart: '#00B4AB', Svelte: '#ff3e00', Zig: '#ec915c', Scala: '#c22d40', Elixir: '#6e4a7e', Haskell: '#5e5086',
	'Objective-C': '#438eff', R: '#198CE7', Julia: '#a270ba', Perl: '#0298c3', PowerShell: '#012456', Nix: '#7e7eff', HCL: '#844FBA',
	GDScript: '#355570', 'Vim Script': '#199f4b', TeX: '#3D6117', Assembly: '#6E4C13', MDX: '#fcb32c', Astro: '#ff5a03', CMake: '#DA3434',
	Verilog: '#b2b7f8', VHDL: '#adb2cb', Solidity: '#AA6746', WGSL: '#1a5e9a', GLSL: '#5686a5', 'OpenSCAD': '#e5cd45',
};

function hexHsl( hex ) {

	const n = parseInt( hex.slice( 1 ), 16 ), r = ( n >> 16 & 255 ) / 255, g = ( n >> 8 & 255 ) / 255, b = ( n & 255 ) / 255;
	const mx = Math.max( r, g, b ), mn = Math.min( r, g, b ), l = ( mx + mn ) / 2, d = mx - mn;
	const s = d === 0 ? 0 : d / ( 1 - Math.abs( 2 * l - 1 ) );
	let h = 0;
	if ( d ) h = mx === r ? ( ( g - b ) / d + 6 ) % 6 : mx === g ? ( b - r ) / d + 2 : ( r - g ) / d + 4;
	return [ h * 60, s, l ];

}

// a language's band centre ( nm ): the dominant wavelength of its linguist colour. Spectral hues map 0 ( red ) .. 270 ( violet )
// onto 650 .. 410 nm; the purples and pinks, which no single wavelength makes, fall in the near-UV; the greys and near-blacks
// ( C, Lua, Assembly ) in the near-IR, a band the eye cannot see either. Unknown languages hash into the near-IR
export function langLambda( name ) {

	const hex = LANG_COLOR[ name ];
	if ( ! hex ) return 760 + 400 * ( ( fnv1a( 'lang:' + name ) >>> 0 ) / 4294967296 );
	const [ h, s, l ] = hexHsl( hex );
	if ( s < 0.22 || l < 0.16 ) return 780 + 380 * l + 60 * ( h / 360 );
	if ( h > 275 ) return 330 + 70 * ( ( 360 - h ) / 85 );
	const pts = [ [ 0, 650 ], [ 30, 600 ], [ 60, 578 ], [ 120, 527 ], [ 180, 492 ], [ 210, 475 ], [ 240, 455 ], [ 275, 410 ] ];
	for ( let i = 1; i < pts.length; i ++ ) if ( h <= pts[ i ][ 0 ] ) { const [ h0, w0 ] = pts[ i - 1 ], [ h1, w1 ] = pts[ i ]; return w0 + ( w1 - w0 ) * ( h - h0 ) / ( h1 - h0 ); }
	return 410;

}

// a library's line: on its language's band, offset by a hash of its name, so the same package always sits at the same wavelength
// ( an ecosystem is a line series about its band, like an element's )
export function libLambda( lib, lang ) {

	const c = langLambda( lang || 'Unknown' );
	const h = ( ( fnv1a( 'lib:' + lib ) >>> 0 ) / 4294967296 ) * 2 - 1;
	return c * ( 1 + 0.085 * h );

}

// ------------------------------------------------------------------------------------------------ manifests

export const ECOSYSTEM = {
	JavaScript: 'npm', TypeScript: 'npm', Vue: 'npm', Svelte: 'npm', HTML: 'npm', CSS: 'npm', SCSS: 'npm', Astro: 'npm', MDX: 'npm',
	Python: 'pypi', 'Jupyter Notebook': 'pypi', Rust: 'cargo', Go: 'go', Ruby: 'gem', PHP: 'composer', Java: 'maven', Kotlin: 'maven',
};

const MANIFESTS = {
	npm: [ 'package.json' ], pypi: [ 'requirements.txt', 'pyproject.toml' ], cargo: [ 'Cargo.toml' ], go: [ 'go.mod' ], gem: [ 'Gemfile' ], composer: [ 'composer.json' ],
};

const ECO_LANG = { npm: 'JavaScript', pypi: 'Python', cargo: 'Rust', go: 'Go', gem: 'Ruby', composer: 'PHP', maven: 'Java' };

export function parseManifest( file, body ) {

	const out = [];
	const add = ( name, dev, eco ) => { name = String( name ).trim(); if ( name && ! out.some( ( x ) => x.name === name ) ) out.push( { name, dev: !! dev, eco, weight: dev ? 0.4 : 1 } ); };
	try {

		if ( file === 'package.json' || file === 'composer.json' ) {

			const j = JSON.parse( body ), eco = file === 'package.json' ? 'npm' : 'composer';
			for ( const k of Object.keys( j.dependencies || j.require || {} ) ) if ( ! /^(php|ext-)/.test( k ) ) add( k, false, eco );
			for ( const k of Object.keys( j.devDependencies || j[ 'require-dev' ] || {} ) ) add( k, true, eco );

		} else if ( file === 'requirements.txt' ) {

			for ( const line of body.split( /\r?\n/ ) ) { const m = line.trim().match( /^([A-Za-z0-9_.\-]+)/ ); if ( m && ! line.trim().startsWith( '#' ) && ! line.trim().startsWith( '-' ) ) add( m[ 1 ].toLowerCase(), false, 'pypi' ); }

		} else if ( file === 'pyproject.toml' ) {

			const deps = body.match( /dependencies\s*=\s*\[([\s\S]*?)\]/ );
			if ( deps ) for ( const m of deps[ 1 ].matchAll( /["']([A-Za-z0-9_.\-]+)/g ) ) add( m[ 1 ].toLowerCase(), false, 'pypi' );
			const poetry = body.match( /\[tool\.poetry\.dependencies\]([\s\S]*?)(\n\[|$)/ );
			if ( poetry ) for ( const m of poetry[ 1 ].matchAll( /^\s*([A-Za-z0-9_.\-]+)\s*=/gm ) ) if ( m[ 1 ] !== 'python' ) add( m[ 1 ].toLowerCase(), false, 'pypi' );

		} else if ( file === 'Cargo.toml' ) {

			for ( const sec of body.matchAll( /\[(dev-)?dependencies\]([\s\S]*?)(?=\n\[|$)/g ) ) for ( const m of sec[ 2 ].matchAll( /^\s*([A-Za-z0-9_\-]+)\s*=/gm ) ) add( m[ 1 ], !! sec[ 1 ], 'cargo' );

		} else if ( file === 'go.mod' ) {

			for ( const m of body.matchAll( /^\s*(?:require\s+)?([a-z0-9.\-]+\.[a-z]+\/[^\s]+)\s+v[0-9]/gm ) ) add( m[ 1 ].split( '/' ).slice( - 1 )[ 0 ], /\/\/ indirect/.test( m[ 0 ] ), 'go' );

		} else if ( file === 'Gemfile' ) {

			for ( const m of body.matchAll( /^\s*gem\s+["']([A-Za-z0-9_\-]+)/gm ) ) add( m[ 1 ], false, 'gem' );

		}

	} catch { /* a malformed manifest gives what was read so far */ }

	return out.slice( 0, 40 );

}

// libraries a repo most likely uses when its manifest cannot be read: its ecosystem's staples, chosen by its topics and
// description words, else by a hash of its name ( deterministic ). Marked 'inferred'
const STAPLES = {
	npm: { _: [ 'react', 'vite', 'typescript', 'eslint', 'express', 'lodash', 'axios', 'three', 'zod', 'prettier' ], web: [ 'react', 'vite', 'tailwindcss' ], server: [ 'express', 'ws' ], '3d': [ 'three' ], game: [ 'three', 'howler' ], ai: [ 'openai', 'langchain' ], llm: [ 'openai', '@anthropic-ai/sdk' ], chat: [ 'openai', 'socket.io' ], cli: [ 'commander', 'chalk' ] },
	pypi: { _: [ 'requests', 'numpy', 'pandas', 'pyyaml', 'click', 'pytest', 'rich', 'pydantic', 'fastapi', 'flask' ], data: [ 'numpy', 'pandas', 'matplotlib', 'scikit-learn' ], science: [ 'numpy', 'scipy', 'pandas' ], llm: [ 'openai', 'transformers', 'torch' ], ai: [ 'torch', 'transformers', 'openai' ], agent: [ 'langchain', 'openai', 'pydantic' ], voice: [ 'whisper', 'pyaudio', 'torch' ], tts: [ 'torch', 'soundfile' ], web: [ 'flask', 'fastapi', 'jinja2' ], network: [ 'scapy', 'requests' ], pcap: [ 'scapy', 'dpkt' ], elastic: [ 'elasticsearch', 'pandas' ], security: [ 'scapy', 'cryptography' ], bot: [ 'discord.py', 'requests' ], router: [ 'numpy', 'openai', 'pydantic' ] },
	cargo: { _: [ 'serde', 'tokio', 'anyhow', 'clap', 'reqwest', 'tracing', 'thiserror', 'rand' ], audio: [ 'cpal', 'rodio' ], voice: [ 'whisper-rs', 'cpal' ], web: [ 'axum', 'tokio' ], game: [ 'bevy', 'wgpu' ], gpu: [ 'wgpu' ], cli: [ 'clap' ] },
	go: { _: [ 'cobra', 'testify', 'logrus', 'gin', 'viper', 'zap' ], web: [ 'gin', 'echo' ], cli: [ 'cobra' ] },
	gem: { _: [ 'rails', 'rspec', 'rake', 'nokogiri', 'puma', 'sinatra' ] },
	composer: { _: [ 'laravel/framework', 'guzzlehttp/guzzle', 'phpunit/phpunit', 'monolog/monolog' ] },
	maven: { _: [ 'junit', 'guava', 'jackson', 'slf4j', 'kotlinx-coroutines' ] },
};

export function inferLibs( repo ) {

	const lang = repo.language || repo.lang || ( repo.languages && repo.languages[ 0 ] ) || null;
	const eco = ECOSYSTEM[ lang ];
	if ( ! eco || ! STAPLES[ eco ] ) return [];
	const words = ( ( repo.description || repo.d || '' ) + ' ' + ( repo.topics || [] ).join( ' ' ) + ' ' + ( repo.name || repo.n || '' ) ).toLowerCase();
	const S = STAPLES[ eco ], picked = [];
	for ( const k in S ) if ( k !== '_' && words.includes( k ) ) for ( const l of S[ k ] ) if ( ! picked.includes( l ) ) picked.push( l );
	const base = S._, h = fnv1a( 'libs:' + ( repo.full || repo.name || '' ) ) >>> 0;
	for ( let i = 0; picked.length < 4 + ( h % 3 ); i ++ ) { const l = base[ ( h + i * 7 ) % base.length ]; if ( ! picked.includes( l ) ) picked.push( l ); if ( i > 20 ) break; }
	return picked.slice( 0, 7 ).map( ( name, i ) => ( { name, eco, weight: 0.9 - i * 0.08, dev: false, src: 'inferred' } ) );

}

// ------------------------------------------------------------------------------------------------ the facts

const fullOf = ( repo ) => repo.full || ( repo.owner && repo.name ? repo.owner + '/' + repo.name : null );

// the graph's languages: the API's byte shares when fetched, else the repo's language list ( GitHub lists them by size: shares
// 0.62 / 0.24 / 0.14 stand in, marked derived ), else its main language alone
function languagesOf( repo, det ) {

	if ( det && det.languages && det.languages.length ) return det.languages;
	const list = repo.languages && repo.languages.length ? repo.languages : repo.language || repo.lang ? [ repo.language || repo.lang ] : [];
	const shares = list.length === 1 ? [ 1 ] : list.length === 2 ? [ 0.7, 0.3 ] : [ 0.62, 0.24, 0.14, 0.06, 0.04 ];
	return list.slice( 0, 5 ).map( ( name, i ) => ( { name, share: shares[ i ] ?? 0.03, src: list.length === 1 ? 'graph' : 'derived' } ) );

}

export function repoInfo( repo ) {

	const full = fullOf( repo );
	const det = full ? cache.get( full ) || load()[ full ] || null : null;
	const languages = languagesOf( repo, det );
	const libs = det && det.libs && det.libs.length ? det.libs : inferLibs( repo );
	const pushed = repo.pushed ? Date.parse( repo.pushed ) : NaN;
	const created = repo.created ? Date.parse( repo.created ) : NaN;
	const branches = Number.isFinite( repo.branchCount ) ? repo.branchCount : Array.isArray( repo.branches ) ? repo.branches.length : Number.isFinite( repo.nb ) ? repo.nb : null;
	const homepage = repo.homepage && /^https?:\/\//.test( repo.homepage ) ? repo.homepage : null;
	return {
		full, name: repo.name || repo.n || full, description: repo.description || repo.d || '',
		language: repo.language || repo.lang || ( languages[ 0 ] && languages[ 0 ].name ) || null,
		languages, libs, libSrc: libs.length ? libs[ 0 ].src || ( det && det.libSrc ) || 'raw' : null, manifest: det ? det.manifest || null : null,
		stars: repo.stars ?? repo.sg ?? 0, forks: repo.forks ?? null, watchers: repo.watchers ?? null, sizeKB: repo.size ?? null,
		branches, pushed: Number.isFinite( pushed ) ? pushed : null, created: Number.isFinite( created ) ? created : null,
		deployed: repo.dep != null ? !! repo.dep : homepage ? true : null, homepage, topics: repo.topics || [], fork: !! repo.fork, archived: !! repo.archived,
		releases: det && det.releases ? det.releases : null, fetched: !! det, status: det ? det.status || 'ok' : busy && busy.full === full ? 'fetching' : queue.some( ( q ) => q.full === full ) ? 'queued' : rateLimited() ? 'rate limited' : 'graph only',
	};

}

// ------------------------------------------------------------------------------------------------ fetching

async function get( url, api ) {

	if ( ! fetchFn ) throw new Error( 'no fetch' );
	if ( api && rateLimited() ) throw new Error( 'rate limited' );
	// an API read is a path under api.github.com, by way of the relay ( gh.js ); a raw read is a full url
	const res = api ? await ghFetch( url, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit' }, fetchFn ) : await fetchFn( url, { credentials: 'omit' } );
	if ( api && ( res.status === 403 || res.status === 429 ) ) {

		const reset = Number( res.headers && res.headers.get && res.headers.get( 'x-ratelimit-reset' ) );
		rateUntil = reset ? reset * 1000 : Date.now() + 15 * 60e3;
		throw new Error( 'rate limited' );

	}

	if ( api && res.headers && res.headers.get ) {

		const left = Number( res.headers.get( 'x-ratelimit-remaining' ) ), reset = Number( res.headers.get( 'x-ratelimit-reset' ) );
		if ( Number.isFinite( left ) && left <= 3 && reset ) rateUntil = reset * 1000; // leave the last few calls to the app's own fetches

	}

	if ( ! res.ok ) { const e = new Error( 'HTTP ' + res.status ); e.status = res.status; throw e; }
	return api ? res.json() : res.text();

}

async function fetchDetail( repo ) {

	const full = fullOf( repo );
	const d = { libs: [], languages: null, releases: null, manifest: null, status: 'ok' };
	const branch = repo.defaultBranch || repo.db || 'HEAD';

	// languages: byte shares
	try {

		const j = await get( `repos/${ full }/languages`, true );
		const tot = Object.values( j ).reduce( ( a, b ) => a + b, 0 );
		if ( tot > 0 ) d.languages = Object.entries( j ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 6 ).map( ( [ name, bytes ] ) => ( { name, share: bytes / tot, bytes, src: 'api' } ) );

	} catch ( e ) { if ( /rate/.test( e.message ) ) d.status = 'rate limited'; }

	// the manifest of its main ecosystems, from raw ( no API quota )
	const langs = ( d.languages || languagesOf( repo, null ) ).map( ( l ) => l.name );
	const ecos = [ ...new Set( langs.map( ( l ) => ECOSYSTEM[ l ] ).filter( Boolean ) ) ].slice( 0, 2 );
	for ( const eco of ecos ) for ( const file of MANIFESTS[ eco ] || [] ) {

		try {

			const body = await get( `https://raw.githubusercontent.com/${ full }/${ branch }/${ file }`, false );
			const libs = parseManifest( file, body );
			if ( libs.length ) { d.libs.push( ...libs.map( ( l ) => ( { ...l, src: 'raw' } ) ) ); d.manifest = d.manifest ? d.manifest + ', ' + file : file; break; }

		} catch { /* not there */ }

	}

	// releases: how many ( of the last 30 ) and how regularly
	try {

		const j = await get( `repos/${ full }/releases?per_page=30`, true );
		const dates = j.map( ( r ) => Date.parse( r.published_at || r.created_at ) ).filter( Number.isFinite ).sort( ( a, b ) => b - a );
		let cadence = null;
		if ( dates.length >= 3 ) {

			const gaps = [];
			for ( let i = 1; i < dates.length; i ++ ) gaps.push( ( dates[ i - 1 ] - dates[ i ] ) / 864e5 );
			gaps.sort( ( a, b ) => a - b );
			cadence = gaps[ gaps.length >> 1 ];

		}

		d.releases = { count: j.length, last: dates[ 0 ] || null, cadenceDays: cadence, tag: j[ 0 ] ? j[ 0 ].tag_name : null, src: 'api' };

	} catch ( e ) { if ( /rate/.test( e.message ) ) d.status = 'rate limited'; }

	return d;

}

function pump() {

	if ( busy || ! queue.length ) return;
	busy = queue.shift();
	fetchDetail( busy.repo ).then( ( d ) => {

		cache.set( busy.full, d );
		if ( d.status === 'ok' ) save( busy.full, d ); // a rate-limited partial is kept for this session only, and tried again next visit

	} ).catch( () => {} ).finally( () => {

		const full = busy.full;
		busy = null;
		for ( const fn of listeners ) try { fn( full ); } catch { /* a listener's error is its own */ }
		pump();

	} );

}

// fetch a repo's detail once ( the first request for it wins; a cached one is never fetched again this session )
export function requestDetail( repo ) {

	const full = fullOf( repo );
	if ( ! full || repo.stub || cache.has( full ) || load()[ full ] || ( busy && busy.full === full ) || queue.some( ( q ) => q.full === full ) ) return false;
	if ( queue.length > 4 ) queue.shift(); // the newest targets matter: drop the oldest waiting
	queue.push( { full, repo } );
	pump();
	return true;

}

export function _resetForTests() { cache.clear(); store = {}; rateUntil = 0; queue.length = 0; busy = null; listeners = []; try { localStorage.removeItem( KEY ); } catch { /* none */ } }

export { ECO_LANG };
