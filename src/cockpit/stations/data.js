// What the crew stations read beyond the app's own state, all of it public GitHub, read through the relay ( src/data/gh.js ):
//   events( login )      an account's public events ( the comms station's signals ): the events API, one account at a time,
//                        cached 10 minutes in memory and localStorage, never while the API's rate limit is spent ( shared with
//                        src/science/RepoData.js, whose rateLimited() this also respects ), backing off on failure
//   license( repo )      a repository's licence, read from its LICENSE file on raw.githubusercontent.com ( no API quota ) and
//                        matched to its SPDX id, cached three days
//   missionLog()         the systems the ship has visited, newest first ( logVisit adds one ), kept in localStorage
// Repository detail ( languages, dependencies, releases ) comes from RepoData, not from here.

import { rateLimited } from '../../science/RepoData.js';
import { ghFetch } from '../../data/gh.js';

const KEY = 'ru-stations-v1', LOG_KEY = 'ru-stations-log-v1';
const EVENTS_TTL = 10 * 60e3, LICENSE_TTL = 3 * 864e5, FAIL_BACKOFF = 2 * 60e3;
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
	const status = c ? 'ok' : pending.has( k ) ? ( busy === k ? 'fetching' : 'queued' ) : limited() ? 'rate limited' : failed.has( k ) ? 'error' : 'queued';
	return { list: any ? byTime( any.v ) : [], at: any ? any.t : null, status };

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
	if ( kind === 'events' && limited() ) { pending.delete( k ); failed.set( k, Date.now() ); return; }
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
