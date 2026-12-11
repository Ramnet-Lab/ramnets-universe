// What the crew stations read beyond the app's own state, all of it public GitHub, read through the relay ( src/data/gh.js ):
//   events( login )      an account's public events ( the comms station's signals ): the events API, one account at a time,
//                        cached 10 minutes in memory and localStorage, never while the API's rate limit is spent ( shared with
//                        src/science/RepoData.js, whose rateLimited() this also respects ), backing off on failure
//   account( login )     an account's profile ( users/:u: followers, following, public repos ), its repositories ( users/:u/repos,
//                        newest push first, up to three pages ) and its 30 latest stars ( users/:u/starred ): stars, forks, languages,
//                        first and last push. Every station reads the account the ship is in from here, charted or not: graph.json
//                        keeps only a few repositories per account, this keeps them all. Cached 30 minutes; the bridge asks for it once on entering a system
//   signals( login )     the comms feed: the account's public events, and when those are sparse ( GitHub keeps 90 days of them ) its
//                        repositories' pushes and creations as dated signals ( src: 'repos' ), so an account with public repositories
//                        never shows an empty feed
//   fillWorld( world )   the records ( repos/:o/:r ) of the system's worlds that are neither the account's own nor in its recent stars
//                        ( the graph charts what an account starred ), one at a time, only for the system the ship is in; cached six
//                        hours. enrichWorld puts every record's facts on the worlds
//   license( repo )      a repository's licence, read from its LICENSE file on raw.githubusercontent.com ( no API quota ) and
//                        matched to its SPDX id, cached three days
//   missionLog()         the systems the ship has visited, newest first ( logVisit adds one ), kept in localStorage
// Repository detail ( languages, dependencies, releases ) comes from RepoData, not from here.

import { rateLimited } from '../../science/RepoData.js';
import { ghFetch } from '../../data/gh.js';

const KEY = 'ru-stations-v1', LOG_KEY = 'ru-stations-log-v1';
const EVENTS_TTL = 10 * 60e3, ACCOUNT_TTL = 30 * 60e3, REPO_TTL = 6 * 3600e3, STARRED = 30, ACCOUNTS_KEPT = 16, SPARSE = 10, LICENSE_TTL = 3 * 864e5, FAIL_BACKOFF = 2 * 60e3;
let fetchFn = typeof fetch !== 'undefined' ? ( ...a ) => fetch( ...a ) : null;
let store = null, rateUntil = 0, busy = false;
const pending = new Map(); // key -> { kind, arg }
const failed = new Map(); // key -> epoch ms of the last failure
const listeners = [];

export function setFetch( fn ) { fetchFn = fn; }
export function onData( fn ) { listeners.push( fn ); }
export const limited = () => Date.now() < rateUntil || rateLimited();

function load() {

	if ( store ) return store;
	try { store = JSON.parse( localStorage.getItem( KEY ) || '{}' ) || {}; } catch { store = {}; }
	const now = Date.now();
	for ( const k in store ) if ( ! store[ k ] || now - store[ k ].t > LICENSE_TTL ) delete store[ k ];
	return store;

}

function save( k, v ) {

	load()[ k ] = { v, t: Date.now() };
	// the accounts' repository lists are the bulk of the store: only the most recent few are kept
	const acs = Object.keys( store ).filter( ( x ) => x.startsWith( 'ac:' ) ).sort( ( a, b ) => store[ b ].t - store[ a ].t );
	for ( const x of acs.slice( ACCOUNTS_KEPT ) ) delete store[ x ];
	try { localStorage.setItem( KEY, JSON.stringify( store ) ); } catch { /* full or blocked: memory only */ }

}

function cached( k, ttl ) {

	const e = load()[ k ];
	return e && Date.now() - e.t < ttl ? e : null;

}

// ------------------------------------------------------------------------------------------------ events

const EV = { PushEvent: 'push', ReleaseEvent: 'release', IssuesEvent: 'issue', IssueCommentEvent: 'comment', PullRequestEvent: 'pr', PullRequestReviewEvent: 'review', WatchEvent: 'star', ForkEvent: 'fork', CreateEvent: 'create', DeleteEvent: 'delete', PublicEvent: 'create' };

// one public event -> { kind, repo ( owner/name ), name, text, by, at, url, ref }
export function normalizeEvent( e ) {

	const kind = EV[ e && e.type ] || 'other', full = e && e.repo && e.repo.name ? String( e.repo.name ) : '', p = ( e && e.payload ) || {};
	const name = full.split( '/' ).pop() || full;
	const by = e && e.actor ? e.actor.display_login || e.actor.login || '' : '';
	const at = Date.parse( e && e.created_at ) || null;
	let text = '', url = full ? 'https://github.com/' + full : null, ref = '';
	const branch = ( r ) => String( r || '' ).replace( /^refs\/heads\//, '' );
	switch ( kind ) {

		case 'push': {

			const c = Array.isArray( p.commits ) ? p.commits : [];
			const n = p.size ?? p.distinct_size ?? c.length;
			ref = branch( p.ref );
			const msg = c.length ? String( c[ c.length - 1 ].message || '' ).split( '\n' )[ 0 ] : '';
			text = msg || ( n ? `${ n } commit${ n === 1 ? '' : 's' } to ${ ref }` : `pushed to ${ ref || 'a branch' }` );
			if ( p.head ) url += '/commit/' + p.head;
			break;

		}

		case 'release': text = `${ p.action || 'published' } ${ ( p.release && ( p.release.name || p.release.tag_name ) ) || 'a release' }`; url = ( p.release && p.release.html_url ) || url; ref = p.release && p.release.tag_name || ''; break;
		case 'issue': text = `${ p.action || 'opened' } #${ p.issue ? p.issue.number : '' } ${ p.issue ? p.issue.title : '' }`; url = ( p.issue && p.issue.html_url ) || url; break;
		case 'comment': text = `on #${ p.issue ? p.issue.number : '' } ${ p.issue ? p.issue.title : '' }`; url = ( p.comment && p.comment.html_url ) || url; break;
		case 'pr': text = `${ p.action === 'closed' && p.pull_request && p.pull_request.merged ? 'merged' : p.action || 'opened' } #${ p.number ?? ( p.pull_request && p.pull_request.number ) ?? '' } ${ ( p.pull_request && p.pull_request.title ) || '' }`; url = ( p.pull_request && p.pull_request.html_url ) || url; break;
		case 'review': text = `reviewed #${ p.pull_request ? p.pull_request.number : '' } ${ ( p.pull_request && p.pull_request.title ) || '' }`; url = ( p.pull_request && p.pull_request.html_url ) || url; break;
		case 'star': text = 'starred'; break;
		case 'fork': text = `forked to ${ ( p.forkee && p.forkee.full_name ) || 'a copy' }`; url = ( p.forkee && p.forkee.html_url ) || url; break;
		case 'create': text = p.ref_type === 'repository' || ! p.ref_type ? 'new repository' : `new ${ p.ref_type } ${ p.ref || '' }`; ref = p.ref || ''; break;
		case 'delete': text = `deleted ${ p.ref_type || '' } ${ p.ref || '' }`; break;
		default: text = String( ( e && e.type ) || 'event' ).replace( /Event$/, '' ).toLowerCase();

	}

	return { kind, repo: full, name, text: text.replace( /\s+/g, ' ' ).trim(), by, at, url, ref };

}

// newest first by the event's own time ( created_at ): the API pages by event id, which is not quite time order
export const byTime = ( list ) => list.filter( ( e ) => e && e.at ).sort( ( a, b ) => b.at - a.at );

// an account's events now ( never waits ): { list, at ( fetched ), status: 'ok' | 'fetching' | 'queued' | 'rate limited' | 'error' |
// 'none' }. The first ask for a login queues its fetch; peek reads the cache only ( never fetches )
export function events( login, { refresh = false, peek = false } = {} ) {

	if ( ! login ) return { list: [], at: null, status: 'none' };
	const k = 'ev:' + login, c = cached( k, refresh ? 0 : EVENTS_TTL ), any = load()[ k ];
	if ( ! c && ! peek ) request( k, 'events', login );
	return { list: any ? byTime( any.v ) : [], at: any ? any.t : null, status: statusOf( k, c ) };

}

// ------------------------------------------------------------------------------------------------ accounts

// a repository from the repos API, compact ( the graph's short names plus pushed and created, as RepoData's repoInfo reads them )
export function compactRepo( r ) {

	return {
		n: r.name, full: r.full_name, owner: r.owner && r.owner.login || String( r.full_name || '' ).split( '/' )[ 0 ], sg: r.stargazers_count || 0,
		forks: r.forks_count || 0, lang: r.language || null, d: String( r.description || '' ).slice( 0, 160 ), pushed: r.pushed_at || null,
		created: r.created_at || null, fork: !! r.fork, archived: !! r.archived, homepage: r.homepage || '', topics: Array.isArray( r.topics ) ? r.topics.slice( 0, 8 ) : [],
		size: r.size || 0, db: r.default_branch || null,
	};

}

// what a station shows of an account: { login, name, followers, following, publicRepos, repos ( compact, newest push first ), stars ( on
// its own repositories, forks left out ), forks, languages ( [ [ name, repos ] ], most first ), lastPush, firstRepo, starred ( compact,
// the repositories it starred most recently, or null when the relay could not say ) }
export function summarize( user, repos, starred = null ) {

	const own = repos.filter( ( r ) => ! r.fork ), langs = new Map();
	for ( const r of own ) if ( r.lang ) langs.set( r.lang, ( langs.get( r.lang ) || 0 ) + 1 );
	const times = ( k ) => repos.map( ( r ) => Date.parse( r[ k ] ) ).filter( Number.isFinite );
	const pushed = times( 'pushed' ), created = times( 'created' );
	return {
		login: user.login, name: user.name || '', followers: user.followers ?? null, following: user.following ?? null, publicRepos: user.public_repos ?? repos.length,
		repos, stars: own.reduce( ( a, r ) => a + ( r.sg || 0 ), 0 ), forks: own.reduce( ( a, r ) => a + ( r.forks || 0 ), 0 ),
		languages: [ ...langs ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ), lastPush: pushed.length ? Math.max( ...pushed ) : null, firstRepo: created.length ? Math.min( ...created ) : null,
		starred,
	};

}

// an account now ( never waits ): { data ( summarize ) | null, at, status }. The first ask queues its fetch; peek reads the cache only
export function account( login, { refresh = false, peek = false } = {} ) {

	if ( ! login ) return { data: null, at: null, status: 'none' };
	const k = 'ac:' + login, c = cached( k, refresh ? 0 : ACCOUNT_TTL ), any = load()[ k ];
	if ( ! c && ! peek ) request( k, 'account', login );
	return { data: any ? any.v : null, at: any ? any.t : null, status: statusOf( k, c ) };

}

// the live record's facts onto a world's repositories ( the graph keeps no push or creation dates, forks, topics or homepage ): each
// world whose repository the account lists gets the fields it lacks, so the survey, the archive and the science instruments read them.
// A world's own values stay ( its stars made its size ). Returns how many worlds took something
const LIVE_FIELDS = [ 'pushed', 'created', 'forks', 'topics', 'homepage', 'size', 'archived', 'db' ];
export function enrichWorld( world, data ) {

	if ( ! world ) return 0;
	const byFull = new Map( [ ...( ( data && data.starred ) || [] ), ...( ( data && data.repos ) || [] ) ].map( ( r ) => [ String( r.full ).toLowerCase(), r ] ) );
	let n = 0;
	for ( const b of world.bodies || [] ) {

		const r = b.repo, full = r && r.full ? String( r.full ) : null;
		const live = full ? byFull.get( full.toLowerCase() ) || ( load()[ 'rp:' + full.toLowerCase() ] || {} ).v : null;
		if ( ! live ) continue;
		let took = false;
		for ( const k of LIVE_FIELDS ) {

			const have = r[ k ];
			if ( ( have == null || have === '' || ( Array.isArray( have ) && ! have.length ) ) && live[ k ] != null && live[ k ] !== '' ) { r[ k ] = live[ k ]; took = true; }

		}

		if ( took ) { r.live = true; n ++; }

	}

	return n;

}

// the worlds of a system still without a live record ( a world the account starred, not its own ): their repository records are asked
// for one at a time, the next when the last lands ( Stations calls this on entering a system and on each record ), only while the ship
// is in that system. Returns how many still lack one
export function fillWorld( world ) {

	if ( ! world || world.isPrologue ) return 0;
	const missing = ( world.bodies || [] ).filter( ( b ) => b.repo && b.repo.full && ! b.repo.live && /^[^/]+\/[^/]+$/.test( b.repo.full ) );
	for ( const b of missing ) {

		const k = 'rp:' + String( b.repo.full ).toLowerCase();
		if ( cached( k, REPO_TTL ) || Date.now() - ( failed.get( k ) || 0 ) < FAIL_BACKOFF ) continue; // on file ( enrichWorld applies it ) or just failed: the next
		if ( ! pending.has( k ) ) request( k, 'repo', b.repo.full );
		break; // one at a time

	}

	return missing.length;

}

// the account's repositories, then the ones it starred, that are not worlds of this system ( graph.json and an uncharted scan keep only
// a few per account ), as stand-in bodies the stations can list: { kind: 'planet', offChart: true, starred?, repo ( a planet's fields ) }
export function offChartWorlds( world, data ) {

	if ( ! world || ! data || ! Array.isArray( data.repos ) ) return [];
	const seen = new Set( ( world.bodies || [] ).filter( ( b ) => b.repo && b.repo.full ).map( ( b ) => String( b.repo.full ).toLowerCase() ) ), out = [];
	const add = ( r, starred ) => {

		const k = String( r.full || '' ).toLowerCase();
		if ( ! k || seen.has( k ) ) return;
		seen.add( k );
		out.push( { kind: r.fork ? 'fork' : 'planet', offChart: true, starred,
			repo: { ...r, live: true, name: r.n, description: r.d, language: r.lang, stars: r.sg, branches: r.db ? [ r.db ] : [], branchCount: null, url: 'https://github.com/' + r.full } } );

	};
	for ( const r of data.repos ) add( r, false );
	for ( const r of data.starred || [] ) add( r, true );
	return out;

}

const statusOf = ( k, c ) => c ? 'ok' : pending.has( k ) ? ( busy === k ? 'fetching' : 'queued' ) : limited() ? 'rate limited' : failed.has( k ) ? 'error' : 'queued';

const DAY = 864e5;

// an account's repositories as dated signals ( newest first ): a push for each repository's last push, a creation for each one made a
// day or more before it ( a repository made and last pushed the same day reads as its creation only )
export function repoSignals( repos, login ) {

	const out = [];
	for ( const r of repos || [] ) {

		const pushed = Date.parse( r.pushed ) || null, created = Date.parse( r.created ) || null, url = r.full ? 'https://github.com/' + r.full : null;
		const tail = [ r.sg ? `★ ${ r.sg.toLocaleString( 'en-US' ) }` : '', r.forks ? `${ r.forks.toLocaleString( 'en-US' ) } forks` : '', r.lang || '' ].filter( Boolean ).join( ' · ' );
		const base = { repo: r.full || '', name: r.n || '', by: r.owner || login || '', url, ref: '', src: 'repos', stars: r.sg || 0 };
		if ( created ) out.push( { ...base, kind: r.fork ? 'fork' : 'create', text: [ r.fork ? 'forked into this account' : 'repository created', tail, r.d ].filter( Boolean ).join( ' · ' ), at: created } );
		if ( pushed && ( ! created || pushed - created >= DAY ) ) out.push( { ...base, kind: 'push', text: [ 'last push', tail ].filter( Boolean ).join( ' · ' ), at: pushed } );

	}

	return byTime( out );

}

// the comms feed for an account: { list, at, status ( the events' status, or the account's when only it has landed ), from: 'events' |
// 'repos' | 'mixed', account }. Public events first; when fewer than SPARSE, the account's repository signals fill in ( a repository
// that already has a real event a day either side of its push keeps only the event )
export function signals( login, { refresh = false, peek = false } = {} ) {

	const ev = events( login, { refresh, peek } );
	if ( ! login ) return { ...ev, from: 'events', account: null };
	const sparse = ev.list.length < SPARSE && ev.status !== 'queued' && ev.status !== 'fetching';
	const ac = sparse || load()[ 'ac:' + login ] ? account( login, { refresh, peek: peek || ! sparse } ) : { data: null, status: 'none' };
	// sparse events while the record is still on its way: still listening, never a premature 'nothing here'
	if ( sparse && ! ac.data && ( ac.status === 'queued' || ac.status === 'fetching' ) && ! peek ) return { ...ev, status: ac.status, from: 'events', account: null };
	if ( ! sparse || ! ac.data ) return { ...ev, from: 'events', account: ac.data };
	const real = ev.list, extra = repoSignals( ac.data.repos, login ).filter( ( s ) => ! real.some( ( e ) => e.repo === s.repo && Math.abs( e.at - s.at ) < DAY ) );
	const list = byTime( [ ...real, ...extra ] );
	const status = ev.status === 'ok' || ac.status !== 'ok' ? ev.status : 'ok';
	return { list, at: Math.max( ev.at || 0, ac.at || 0 ) || null, status, from: real.length ? 'mixed' : 'repos', account: ac.data };

}

// ------------------------------------------------------------------------------------------------ licences

const SPDX = [
	[ /MIT License|Permission is hereby granted, free of charge/i, 'MIT' ], [ /Apache License,?\s+Version 2\.0/i, 'Apache-2.0' ],
	[ /GNU AFFERO GENERAL PUBLIC LICENSE/i, 'AGPL-3.0' ], [ /GNU LESSER GENERAL PUBLIC LICENSE/i, 'LGPL' ], [ /GNU GENERAL PUBLIC LICENSE\s+Version 3/i, 'GPL-3.0' ],
	[ /GNU GENERAL PUBLIC LICENSE\s+Version 2/i, 'GPL-2.0' ], [ /Mozilla Public License,?\s+(v\.|version)\s*2\.0/i, 'MPL-2.0' ], [ /BSD 3-Clause|Neither the name of/i, 'BSD-3-Clause' ],
	[ /BSD 2-Clause|Redistribution and use in source and binary forms/i, 'BSD-2-Clause' ], [ /The Unlicense|This is free and unencumbered software/i, 'Unlicense' ],
	[ /ISC License|Permission to use, copy, modify, and\/or distribute/i, 'ISC' ], [ /CC0 1\.0|Creative Commons Zero/i, 'CC0-1.0' ], [ /Creative Commons Attribution/i, 'CC-BY' ],
	[ /Boost Software License/i, 'BSL-1.0' ], [ /zlib License|This software is provided 'as-is'/i, 'Zlib' ],
];

export function spdxOf( body ) {

	for ( const [ re, id ] of SPDX ) if ( re.test( body ) ) return id;
	return body && body.trim() ? 'custom' : null;

}

const fullOf = ( r ) => r && ( r.full || r.full_name || ( r.owner && r.name ? r.owner + '/' + r.name : null ) );

// { id ( SPDX, 'custom' or 'none' ), file, status: 'ok' | 'queued' | 'fetching' | 'error' }
export function license( repo ) {

	const full = fullOf( repo );
	if ( ! full ) return { id: null, status: 'none' };
	const k = 'lic:' + full, c = cached( k, LICENSE_TTL );
	if ( c ) return { ...c.v, status: 'ok' };
	request( k, 'license', { full, branch: repo.defaultBranch || repo.db || 'HEAD' } );
	return { id: null, status: busy === k ? 'fetching' : failed.has( k ) ? 'error' : 'queued' };

}

// ------------------------------------------------------------------------------------------------ the fetch queue: one at a time

function request( k, kind, arg ) {

	if ( pending.has( k ) || ! fetchFn ) return;
	const f = failed.get( k );
	if ( f && Date.now() - f < FAIL_BACKOFF ) return;
	if ( pending.size > 6 ) pending.delete( pending.keys().next().value ); // the newest asks matter: drop the oldest waiting
	pending.set( k, { kind, arg } );
	pump();

}

async function getJSON( path ) {

	if ( limited() ) throw new Error( 'rate limited' );
	const res = await ghFetch( path, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit' }, fetchFn );
	const left = Number( res.headers && res.headers.get && res.headers.get( 'x-ratelimit-remaining' ) ), reset = Number( res.headers && res.headers.get && res.headers.get( 'x-ratelimit-reset' ) );
	if ( res.status === 403 || res.status === 429 ) { rateUntil = reset ? reset * 1000 : Date.now() + 15 * 60e3; throw new Error( 'rate limited' ); }
	if ( Number.isFinite( left ) && left <= 5 && reset ) rateUntil = reset * 1000; // leave the last few calls to the rest of the app
	if ( ! res.ok ) throw new Error( 'HTTP ' + res.status );
	return res.json();

}

async function run( kind, arg ) {

	if ( kind === 'events' ) {

		const j = await getJSON( `users/${ encodeURIComponent( arg ) }/events/public?per_page=40` );
		if ( ! Array.isArray( j ) ) throw new Error( 'bad payload' );
		return byTime( j.map( normalizeEvent ) );

	}

	if ( kind === 'account' ) {

		const name = encodeURIComponent( arg ), user = await getJSON( `users/${ name }` );
		if ( ! user || typeof user !== 'object' || Array.isArray( user ) ) throw new Error( 'bad payload' );
		const repos = [];
		// one page of 100 covers nearly everyone; a big account gets up to three ( its 300 most recently pushed )
		const pages = Math.min( 3, Math.max( 1, Math.ceil( ( user.public_repos || 0 ) / 100 ) ) );
		for ( let p = 1; p <= pages; p ++ ) {

			const j = await getJSON( `users/${ name }/repos?sort=pushed&per_page=100${ p > 1 ? '&page=' + p : '' }` );
			if ( ! Array.isArray( j ) ) throw new Error( 'bad payload' );
			repos.push( ...j.map( compactRepo ) );
			if ( j.length < 100 ) break;

		}

		// what it starred lately ( the archive lists them ): a failure here costs only that list
		const starred = await getJSON( `users/${ name }/starred?per_page=${ STARRED }` ).then( ( j ) => Array.isArray( j ) ? j.map( compactRepo ) : null, () => null );
		return summarize( user, repos, starred );

	}

	if ( kind === 'repo' ) {

		const [ o, r ] = String( arg ).split( '/' ), j = await getJSON( `repos/${ encodeURIComponent( o ) }/${ encodeURIComponent( r ) }` );
		if ( ! j || typeof j !== 'object' || ! j.full_name ) throw new Error( 'bad payload' );
		return compactRepo( j );

	}

	// a licence from raw ( no quota ): the usual file names, first hit wins
	for ( const file of [ 'LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING', 'LICENCE' ] ) {

		const res = await fetchFn( `https://raw.githubusercontent.com/${ arg.full }/${ arg.branch }/${ file }`, { credentials: 'omit' } );
		if ( res.ok ) return { id: spdxOf( await res.text() ), file };

	}

	return { id: 'none', file: null };

}

function pump() {

	if ( busy || ! pending.size ) return;
	const [ k, { kind, arg } ] = pending.entries().next().value;
	if ( kind !== 'license' && limited() ) { pending.delete( k ); failed.set( k, Date.now() ); return; }
	busy = k;
	run( kind, arg ).then( ( v ) => { save( k, v ); failed.delete( k ); } ).catch( () => failed.set( k, Date.now() ) ).finally( () => {

		pending.delete( k );
		busy = false;
		for ( const fn of listeners ) try { fn( k ); } catch { /* a listener's error is its own */ }
		pump();

	} );

}

// ------------------------------------------------------------------------------------------------ the mission log

let log = null;
export function missionLog() {

	if ( log ) return log;
	try { log = JSON.parse( localStorage.getItem( LOG_KEY ) || '[]' ); } catch { log = []; }
	if ( ! Array.isArray( log ) ) log = [];
	return log;

}

// a system entered: moves to the top ( one entry per system, its visit count kept ), at most 40 kept
export function logVisit( login, info = {} ) {

	if ( ! login ) return;
	const l = missionLog(), i = l.findIndex( ( e ) => e.login === login ), had = i >= 0 ? l.splice( i, 1 )[ 0 ] : null;
	l.unshift( { login, at: Date.now(), visits: ( had ? had.visits : 0 ) + 1, first: had ? had.first : Date.now(), ...info } );
	l.length = Math.min( l.length, 40 );
	try { localStorage.setItem( LOG_KEY, JSON.stringify( l ) ); } catch { /* memory only */ }

}

export function _resetForTests() { store = {}; log = []; rateUntil = 0; busy = false; pending.clear(); failed.clear(); listeners.length = 0; try { localStorage.removeItem( KEY ); localStorage.removeItem( LOG_KEY ); } catch { /* none */ } }
