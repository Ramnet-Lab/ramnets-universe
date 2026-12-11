// The comms station's holo desk ( src/cockpit/stations/CommsScreen.js ) in the browser, against a mock app and a mocked events API:
// its layout ( panes clear of each other, inside the bay, over the desk ), every pad key, the real keyboard's keys, the panes' clicks,
// search, paging, lock and open, and the repaint budget. ?preview shows the four canvases laid out for a look ( window.__ready ).
import { CommsStation, config, BANDS, FEED_ROWS } from '../src/cockpit/stations/CommsScreen.js';
import { setFetch, _resetForTests, events, signals, account, enrichWorld } from '../src/cockpit/stations/data.js';
import { GH_RELAY } from '../src/data/gh.js';
import { paneQuad } from '../src/cockpit/layout.js';
import { Vector3 } from '../src/engine/index.js';

const checks = [];
window.__checks = checks;
const check = ( name, pass, detail = '' ) => checks.push( { name, pass: !! pass, detail: String( detail ) } );
const tick = ( ms = 30 ) => new Promise( ( r ) => setTimeout( r, ms ) );

// ---- the mock universe: a system with worlds, a wormhole, a home account with follows
const KINDS = [ [ 'PushEvent', ( i ) => ( { ref: 'refs/heads/main', size: 2, commits: [ { message: `Tune the carrier for sector ${ i }` } ], head: 'abc' + i } ) ], [ 'IssuesEvent', ( i ) => ( { action: 'opened', issue: { number: i, title: `Signal drops near world ${ i }`, html_url: `https://github.com/Ramnet-Lab/ramnets-universe/issues/${ i }` } } ) ],
	[ 'PullRequestEvent', ( i ) => ( { action: 'closed', number: i, pull_request: { merged: true, number: i, title: `Holo comms desk part ${ i }`, html_url: `https://github.com/Ramnet-Lab/ramnets-universe/pull/${ i }` } } ) ], [ 'WatchEvent', () => ( {} ) ],
	[ 'ReleaseEvent', ( i ) => ( { action: 'published', release: { name: `v0.${ i }`, tag_name: `v0.${ i }`, html_url: `https://github.com/Ramnet-Lab/ramnets-universe/releases/tag/v0.${ i }` } } ) ], [ 'IssueCommentEvent', ( i ) => ( { issue: { number: i, title: 'Galaxy sync stalls' }, comment: { html_url: `https://github.com/Ramnet-Lab/holo-kit/issues/${ i }#c` } } ) ],
	[ 'ForkEvent', () => ( { forkee: { full_name: 'someone/ramnets-universe', html_url: 'https://github.com/someone/ramnets-universe' } } ) ], [ 'CreateEvent', () => ( { ref_type: 'repository' } ) ] ];
const REPOS = [ 'Ramnet-Lab/ramnets-universe', 'Ramnet-Lab/holo-kit', 'Ramnet-Lab/star-charts', 'other-org/far-away' ];
const NOW = Date.now();
function mockEvents( login, n ) {

	const out = [];
	for ( let i = 0; i < n; i ++ ) {

		const [ type, pay ] = KINDS[ i % KINDS.length ];
		out.push( { type, repo: { name: login === 'Ramnet-Lab' ? REPOS[ i % REPOS.length ] : `${ login }/proj-${ i % 3 }` }, actor: { login: [ 'ramnet', 'mars', 'lyra' ][ i % 3 ] }, created_at: new Date( NOW - i * 7.3 * 3600e3 ).toISOString(), payload: pay( i + 1 ) } );

	}

	return out;

}

// accounts with no public events in GitHub's 90 days but public repositories ( as karpathy's ): their profile and repository list
const QUIET = {
	'quiet-sky': [ [ 'nanoGPT', 65433, 'Python', '2025-11-02T10:00:00Z', '2022-12-28T00:00:00Z' ], [ 'micrograd', 12000, 'Jupyter Notebook', '2024-08-08T00:00:00Z', '2020-04-13T00:00:00Z' ], [ 'one-day', 3, null, '2023-03-01T05:00:00Z', '2023-03-01T01:00:00Z' ] ],
	'second-sky': [ [ 'lone-world', 7, 'Rust', '2025-01-05T00:00:00Z', '2021-06-01T00:00:00Z' ] ],
};
const repoOf = ( login, [ name, sg, lang, pushed, created ] ) => ( { name, full_name: `${ login }/${ name }`, owner: { login }, stargazers_count: sg, forks_count: Math.round( sg / 10 ), language: lang, pushed_at: pushed, created_at: created, description: `${ name } of ${ login }`, fork: false, default_branch: 'master', topics: [ 'gpt' ], size: 900 } );

// the relay ( GH_RELAY, src/data/gh.js ): every read is a GitHub path under it, never the public API
let calls = 0;
const urls = [];
_resetForTests();
const json = ( body ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => body } );
setFetch( async ( url ) => {

	calls ++;
	urls.push( url );
	if ( ! url.startsWith( GH_RELAY ) ) return { ok: false, status: 599, headers: { get: () => null }, json: async () => ( {} ) };
	const path = url.slice( GH_RELAY.length ), login = decodeURIComponent( path.split( /[/?]/ )[ 1 ] );
	if ( /\/events\/public/.test( path ) ) return json( QUIET[ login ] ? [] : mockEvents( login, login === 'Ramnet-Lab' ? 36 : 12 ) );
	if ( /\/repos\?/.test( path ) ) return json( ( QUIET[ login ] || [] ).map( ( r ) => repoOf( login, r ) ) );
	if ( /^users\/[^/]+$/.test( path ) ) return json( { login, name: login, followers: 236552, following: 8, public_repos: ( QUIET[ login ] || [] ).length, type: 'User' } );
	return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ) };

} );

const selected = [];
const app = {
	world: { login: 'Ramnet-Lab', bodies: [ { kind: 'planet', repo: { name: 'ramnets-universe', full: 'Ramnet-Lab/ramnets-universe' } }, { kind: 'planet', repo: { name: 'holo-kit', full: 'Ramnet-Lab/holo-kit' } }, { kind: 'wormhole', login: 'mars-base' } ] },
	galaxy: { root: 'home-acct', accounts: new Map( [ [ 'home-acct', { follows: [ 'lyra', 'vega', 'unknown' ] } ], [ 'lyra', {} ], [ 'vega', {} ] ] ) },
	selectByName( n ) { selected.push( n ); },
};
const st = new CommsStation( { app } ), m = st.model, S = st.screens;
// the cockpit's frame: each screen's own update ( the framework's station.update drives nothing )
const frame = ( dt ) => { st.update( dt ); for ( const s of Object.values( S ) ) s.update( dt ); };

try {

	// ---- layout ( degrees, metres from the seated eye ): the framework's bay and desk
	{

		const ids = config.panes.map( ( p ) => p.id ).join( ',' );
		check( 'layout: three panes ( the feed first, channels, scope ) and a pad, each with its screen', ids === 'feed,channels,scope' && [ 'channels', 'feed', 'scope', 'pad' ].every( ( k ) => S[ k ] && S[ k ].canvas ), ids );
		// a pane's azimuth range over its four corners, as the framework mounts it ( layout.js paneQuad: a side pane hinged on the feed
		// faces its own way ), about an eye at the origin looking down +z with +x on its right
		const POSE = { eye: new Vector3(), forward: new Vector3( 0, 0, 1 ), right: new Vector3( 1, 0, 0 ) };
		const span = ( p ) => {

			const q = paneQuad( POSE, p ), az = [];
			for ( const sx of [ - 1, 1 ] ) for ( const sy of [ - 1, 1 ] ) { const c = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ); az.push( Math.atan2( c.x, c.z ) * 180 / Math.PI ); }
			return [ Math.min( ...az ), Math.max( ...az ) ];

		};
		const sp = config.panes.map( span );
		const gaps = [ sp[ 0 ][ 0 ] - sp[ 1 ][ 1 ], sp[ 2 ][ 0 ] - sp[ 0 ][ 1 ] ];
		// hinged wings meet the feed at the hinge: no more overlap than the framework's checkConfig allows ( 0.5 degrees )
		check( 'layout: the wings clear the feed ( corner azimuths, overlap 0.5 degrees at most )', gaps.every( ( g ) => g >= - 0.5 ), gaps.map( ( g ) => g.toFixed( 1 ) ).join( ' ' ) );
		const DESK = - 0.68, BULK = 1.44, BAY = 1.3;
		const bad = [];
		for ( const p of config.panes ) {

			const h = p.w * p.canvas[ 1 ] / p.canvas[ 0 ], y = p.dist * Math.tan( p.elev * Math.PI / 180 ), a = p.yaw * Math.PI / 180;
			const fwd = p.dist * Math.cos( a ) + Math.abs( Math.sin( a ) ) * p.w / 2, side = Math.abs( p.dist * Math.sin( a ) ) + Math.cos( a ) * p.w / 2;
			if ( y - h / 2 - DESK < 0.08 ) bad.push( p.id + ' low ' + ( y - h / 2 - DESK ).toFixed( 2 ) );
			if ( fwd > BULK - 0.05 ) bad.push( p.id + ' past the bulkhead ' + fwd.toFixed( 2 ) );
			if ( side > BAY ) bad.push( p.id + ' out of the bay ' + side.toFixed( 2 ) );
			// readable from the chair: the smallest lettering ( 13 px ) at least 0.08 degrees a pixel row... a cap height over 0.25 degrees
			const px = p.w / p.canvas[ 0 ], cap = Math.atan2( 13 * 0.7 * px, p.dist ) * 180 / Math.PI;
			if ( cap < 0.22 ) bad.push( p.id + ' small text ' + cap.toFixed( 2 ) );

		}

		check( 'layout: panes over the desk, short of the bulkhead, inside the bay, their smallest text readable from the chair', ! bad.length, bad.join( '; ' ) );
		const pad = config.pad, ph = pad.w * pad.canvas[ 1 ] / pad.canvas[ 0 ];
		check( 'layout: the pad lies on the glass top ( 0.6 to 1.19 m ahead ), a real keyboard\'s size', pad.reach - ph / 2 >= 0.6 && pad.reach + ph / 2 <= 1.19 && pad.w > 0.5 && pad.w < 0.9, `${ pad.reach } ± ${ ( ph / 2 ).toFixed( 2 ) }` );

	}

	// ---- asleep: nothing paints, nothing fetches
	for ( const s of Object.values( S ) ) s.draw();
	frame( 1 );
	check( 'asleep: a sleeping station marks nothing dirty', Object.values( S ).every( ( s ) => ! s.dirty ), Object.entries( S ).filter( ( [ , s ] ) => s.dirty ).map( ( [ k ] ) => k ).join( ',' ) );

	st.setActive( true );
	for ( const s of Object.values( S ) ) s.draw();
	for ( let i = 0; i < 100 && events( 'Ramnet-Lab' ).status !== 'ok'; i ++ ) await tick( 20 );
	for ( const s of Object.values( S ) ) s.draw();
	check( 'data: the tuned channel ( this system ) arrives with one call, the others only peek at the cache', events( 'Ramnet-Lab' ).status === 'ok' && calls === 1, `${ events( 'Ramnet-Lab' ).status } calls ${ calls }` );

	const sources = m.sources().map( ( s ) => s.login );
	check( 'channels: this system, its wormhole, home, the follows the galaxy knows', sources.join( ',' ) === 'Ramnet-Lab,mars-base,home-acct,lyra,vega', sources.join( ',' ) );

	// ---- the feed: rows newest first, a page of FEED_ROWS
	const evHits = () => S.feed.hits.filter( ( h ) => h.key.startsWith( 'ev:' ) );
	{

		const v = m.view();
		check( 'feed: a page of signals, newest first', v.rows.length === FEED_ROWS && evHits().length === FEED_ROWS && v.rows.every( ( e, i ) => ! i || e.at <= v.rows[ i - 1 ].at ), `${ v.rows.length } rows, ${ evHits().length } hits` );

	}

	// a click at a hit region's centre ( u, v )
	const clickAt = ( s, key ) => { s.draw(); const h = s.hits.find( ( q ) => q.key === key ); if ( ! h ) return { missing: key }; return s.hit( ( h.x + h.w / 2 ) / s.width, ( h.y + h.h / 2 ) / s.height ); };
	const padKey = ( id ) => { const k = S.pad.byId.get( id ); return S.pad.hit( ( k.x + k.w / 2 ) / S.pad.width, ( k.y + k.h / 2 ) / S.pad.height ); };

	// ---- the feed's own controls
	for ( const [ id ] of BANDS ) { const a = clickAt( S.feed, 'band:' + id ); check( `feed: the ${ id } band button filters`, a && a.op === 'tab' && m.band === id && m.view().list.every( ( e ) => id === 'all' || e.kind === id || ( id === 'issue' && e.kind === 'comment' ) || ( id === 'pr' && e.kind === 'review' ) ), m.band ); }
	clickAt( S.feed, 'band:all' );
	{ const a = clickAt( S.feed, 'next' ); check( 'feed: NEXT turns the page', a && a.op === 'page' && m.page === 1, m.page ); }
	{ const a = clickAt( S.feed, 'prev' ); check( 'feed: PREV turns it back', a && a.op === 'page' && m.page === 0, m.page ); }
	{ const before = calls; const a = clickAt( S.feed, 'scan' ); await tick( 80 ); check( 'feed: SCAN refetches the channel', a && a.op === 'refresh' && calls === before + 1, `${ calls - before } calls` ); }
	{

		S.feed.draw();
		const h = evHits()[ 0 ], e = m.view().rows[ 0 ];
		selected.length = 0;
		const a = S.feed.hit( ( h.x + h.w / 2 ) / S.feed.width, ( h.y + h.h / 2 ) / S.feed.height );
		check( 'feed: a click on a signal of a world here selects that world ( the helm follows )', a.op === 'select' && selected[ 0 ] === e.name && m.current() === e, `${ JSON.stringify( a ) } ${ selected }` );
		const far = m.view().rows.find( ( q ) => q.repo.startsWith( 'other-org' ) );
		const b = m.pick( far );
		check( 'feed: a signal from elsewhere is only selected', b.op === 'signal' && selected.length === 1, JSON.stringify( b ) );
		check( 'feed: a click on empty pane answers null ( the cockpit zooms )', S.feed.hit( 0.5, 0.995 ) === null );

	}

	// ---- the channels pane: a click tunes
	{ const a = clickAt( S.channels, 'src:lyra' ); for ( let i = 0; i < 100 && events( 'lyra' ).status !== 'ok'; i ++ ) await tick( 20 ); S.feed.draw(); check( 'channels: a click tunes the channel and its signals come in', a.op === 'source' && m.login === 'lyra' && m.view().list.length === 12, `${ m.login } ${ m.view().list.length }` ); }
	clickAt( S.channels, 'src:Ramnet-Lab' );

	// ---- the scope: lock and open
	{

		m.pick( m.view().rows.find( ( e ) => e.name === 'holo-kit' ), false );
		selected.length = 0;
		const a = clickAt( S.scope, 'lock' );
		check( 'scope: LOCK WORLD selects the signal\'s world', a.op === 'select' && selected[ 0 ] === 'holo-kit', JSON.stringify( a ) );
		const o = clickAt( S.scope, 'open' ), e = m.current();
		check( 'scope: OPEN hands back the signal\'s github.com page', e.name === 'holo-kit' && o.open === e.url && /^https:\/\/github\.com\//.test( o.open ), JSON.stringify( o ) );
		const t0 = S.scope.t; S.scope.dirty = false; frame( 0.1 );
		check( 'scope: the carrier wave runs while awake', S.scope.t > t0 && S.scope.dirty );

	}

	// ---- every pad key ( a holo kit KeyPad )
	{

		const keys = S.pad.items.filter( ( it ) => it.type === 'key' ), results = [];
		const want = {
			CH_NEXT: () => m.login === 'mars-base', CH_PREV: () => m.login === 'vega',
			ArrowDown: () => m.cursor === 1, ArrowUp: () => m.cursor === 0, PageDown: () => m.page === 1, PageUp: () => m.page === 0,
			Tab: () => m.band === 'push', SCAN: () => true, LOCK: () => selected.length === 1, Enter: () => selected.length === 1, OPEN: () => true, Delete: () => m.query === '',
			Backspace: () => true, Space: () => true,
		};
		for ( const k of keys ) {

			if ( ! /^(Key|Digit)|^(Minus|Period|Slash|Underscore)$/.test( k.id ) ) { m.tune( 'Ramnet-Lab' ); m.setBand( 'all' ); m.erase( true ); }
			selected.length = 0;
			const before = m.query;
			const a = padKey( k.id );
			let ok = a && a.holo;
			if ( k.band ) ok = ok && m.band === k.band && a.op === 'tab';
			else if ( /^(Key|Digit)|^(Minus|Period|Slash|Underscore)$/.test( k.id ) ) ok = ok && m.query === ( before + k.label ).slice( 0, 40 ) && a.op === 'search';
			else if ( want[ k.id ] ) ok = ok && want[ k.id ]();
			else ok = false;
			if ( k.id === 'OPEN' ) ok = ok && /^https:\/\/github\.com\//.test( a.open );
			if ( ! ok ) results.push( k.id + ' ' + JSON.stringify( a ) );

		}

		check( `pad: every key works ( ${ keys.length } keys )`, keys.length >= 50 && ! results.length, results.join( '; ' ) );
		check( 'pad: a tap on bare desk answers ( never zooms )', S.pad.hit( 0.999, 0.999 ).holo );
		m.erase( true ); m.tune( 'Ramnet-Lab' );
		const d = S.pad.byId.get( 'TUNE' ), src = m.sources();
		const up = S.pad.hit( ( d.x + d.r * 0.5 ) / S.pad.width, d.y / S.pad.height ), dn = S.pad.hit( ( d.x - d.r * 0.5 ) / S.pad.width, d.y / S.pad.height ), dn2 = S.pad.hit( ( d.x - d.r * 0.5 ) / S.pad.width, d.y / S.pad.height );
		check( 'pad: the tuner dial steps the channels and wraps', up.op === 'source' && up.login === src[ 1 ].login && dn.login === 'Ramnet-Lab' && dn2.login === src[ src.length - 1 ].login, `${ up.login } ${ dn.login } ${ dn2.login }` );
		m.tune( 'Ramnet-Lab' );
		S.pad.hover( d.x / S.pad.width, d.y / S.pad.height ); S.pad.wheel( - 1 );
		check( 'pad: the wheel over the dial tunes', m.login === src[ 1 ].login, m.login );
		m.tune( 'Ramnet-Lab' ); S.pad.hover( - 1, - 1 );
		S.pad.draw(); S.pad.light( 'KeyQ' ); frame( 0.1 );
		check( 'pad: a real key lights its desk key, which fades', S.pad.lit.has( 'KeyQ' ) && S.pad.dirty && ( frame( 0.5 ), ! S.pad.lit.size ) );

	}

	// ---- the real keyboard
	{

		const k = ( key, more = {} ) => st.key( { key, code: '', ...more } );
		m.tune( 'Ramnet-Lab' ); m.setBand( 'all' ); m.erase( true );
		const r = [];
		const t = ( name, ok ) => { if ( ! ok ) r.push( name ); };
		t( 'letters type the search', k( 'h' ) && k( 'o' ) && k( 'l' ) && m.query === 'hol' && m.view().list.every( ( e ) => `${ e.repo } ${ e.text } ${ e.by } ${ e.ref }`.toLowerCase().includes( 'hol' ) ) && m.view().list.length > 0 );
		t( 'Backspace deletes', k( 'Backspace' ) && m.query === 'ho' );
		t( 'Delete clears', k( 'Delete' ) && m.query === '' );
		t( 'a leading space is not taken', ! k( ' ' ) );
		t( 'ArrowDown moves the cursor', k( 'ArrowDown' ) && m.cursor === 1 );
		t( 'ArrowUp moves it back', k( 'ArrowUp' ) && m.cursor === 0 );
		t( 'ArrowUp at the top stays', k( 'ArrowUp' ) && m.cursor === 0 && m.page === 0 );
		for ( let i = 0; i < FEED_ROWS; i ++ ) k( 'ArrowDown' );
		t( 'ArrowDown runs over onto the next page', m.page === 1 && m.cursor === 0 );
		t( 'PageUp', k( 'PageUp' ) && m.page === 0 );
		t( 'PageDown', k( 'PageDown' ) && m.page === 1 );
		t( 'ArrowRight tunes up', k( 'ArrowRight' ) && m.login === 'mars-base' );
		t( 'ArrowLeft tunes down', k( 'ArrowLeft' ) && m.login === 'Ramnet-Lab' );
		t( 'Tab steps the band', k( 'Tab' ) && m.band === 'push' );
		t( 'Shift+Tab steps it back', k( 'Tab', { shift: true } ) && m.band === 'all' );
		selected.length = 0;
		t( 'Enter locks the signal under the cursor', k( 'Enter' ) && selected.length === 1 );
		t( 'Shift+Enter opens it', !! m.key( { key: 'Enter', shift: true } ).open );
		t( 'Ctrl shortcuts pass through', ! k( 'r', { ctrl: true } ) && ! k( 'c', { meta: true } ) );
		check( 'keyboard: every key does its job', ! r.length, r.join( '; ' ) );

	}

	// ---- repaint budget: awake and idle, a second of frames repaints little
	{

		for ( const s of Object.values( S ) ) s.draw();
		const n = { feed: 0, channels: 0, scope: 0, pad: 0 };
		let ms = 0, wave = 0, full = 0;
		for ( let f = 0; f < 60; f ++ ) {

			frame( 1 / 60 );
			for ( const [ key, s ] of Object.entries( S ) ) { const t0 = performance.now(); if ( s.draw() ) { n[ key ] ++; ms += performance.now() - t0; if ( key === 'scope' ) { if ( s.dirtyRect ) wave ++; else full ++; } } }

		}

		check( 'cost: idle for a second, the feed and channels repaint at most twice, the scope about 15 times, the pad never', n.feed <= 2 && n.channels <= 2 && n.scope <= 16 && n.pad === 0, JSON.stringify( n ) );
		check( 'cost: the scope\'s carrier ticks upload only its strip ( dirtyRect ), a full picture once a second', wave >= 12 && full <= 2, `${ wave } strip, ${ full } full` );
		check( 'cost: a second of idle repaints under 60 ms of canvas time', ms < 60, ms.toFixed( 1 ) + ' ms' );

	}

	// ---- a system whose account has no public events but has public repositories ( karpathy's case ), then switching users
	{

		const home = app.world, nano = { kind: 'planet', repo: { name: 'nanoGPT', n: 'nanoGPT', full: 'quiet-sky/nanoGPT', sg: 65433 } };
		app.world = { login: 'quiet-sky', bodies: [ nano ] };
		m.source = null; m.setBand( 'all' ); m.erase( true );
		const before = urls.length;
		for ( let i = 0; i < 150 && signals( 'quiet-sky' ).from !== 'repos'; i ++ ) { m.view(); await tick( 20 ); }
		const v = m.view(), mine = urls.slice( before );
		check( 'quiet account: entering its system scans it ( events, then the profile and the repositories, newest push first )', m.login === 'quiet-sky' && mine.some( ( u ) => u.endsWith( 'users/quiet-sky/events/public?per_page=40' ) ) && mine.some( ( u ) => u.endsWith( 'users/quiet-sky' ) ) && mine.some( ( u ) => u.endsWith( 'users/quiet-sky/repos?sort=pushed&per_page=100' ) ), mine.join( ' ' ) );
		check( 'quiet account: every read goes to the relay, never the public API', urls.every( ( u ) => u.startsWith( GH_RELAY ) && ! u.includes( 'api.github' ) ), urls.filter( ( u ) => ! u.startsWith( GH_RELAY ) ).join( ' ' ) );
		check( 'quiet account: no events, yet the feed shows its repositories ( a push and a creation each, one for a same-day repository )', v.list.length === 5 && v.list.every( ( e ) => e.src === 'repos' ) && v.rows.length === 5 && v.ev.status === 'ok', `${ v.list.length } ${ v.ev.status } ${ v.ev.from }` );
		check( 'quiet account: the signals carry their record dates, newest first, with stars', v.list[ 0 ].at === Date.parse( '2025-11-02T10:00:00Z' ) && v.list[ 0 ].name === 'nanoGPT' && v.list[ 0 ].kind === 'push' && /★ 65,433/.test( v.list[ 0 ].text ) && v.list.at( - 1 ).kind === 'create' && v.list.at( - 1 ).at === Date.parse( '2020-04-13T00:00:00Z' ), JSON.stringify( v.list[ 0 ] ) );
		check( 'quiet account: the feed says where the signals come from', /REPOSITORY LOG/.test( v.status[ 0 ] ), v.status[ 0 ] );
		S.feed.draw();
		check( 'quiet account: the feed pane paints a row per signal', evHits().length === 5, evHits().length );
		const ac = account( 'quiet-sky', { peek: true } ).data;
		check( 'quiet account: its record sums stars, forks, followers and following, languages and the last push', ac && ac.publicRepos === 3 && ac.stars === 65433 + 12000 + 3 && ac.followers === 236552 && ac.following === 8 && ac.languages[ 0 ][ 0 ] === 'Python' && ac.lastPush === Date.parse( '2025-11-02T10:00:00Z' ), JSON.stringify( ac && { ...ac, repos: ac.repos.length } ) );
		enrichWorld( app.world, ac );
		check( 'quiet account: the charted world takes the live facts the graph lacks ( push, creation, forks )', nano.repo.pushed === '2025-11-02T10:00:00Z' && nano.repo.created && nano.repo.forks === 6543 && nano.repo.sg === 65433 && nano.repo.live, JSON.stringify( nano.repo ) );

		// back to a busy system: its events come from the cache, no new reads; on to another quiet account: a fresh scan of that one
		app.world = home; m.source = null;
		const back = urls.length; m.view(); await tick( 60 );
		check( 'switching back: the cached channel is not read again', urls.length === back && m.view().list.length === 36 && m.view().ev.from === 'events', `${ urls.length - back } reads` );
		app.world = { login: 'second-sky', bodies: [] }; m.source = null;
		const next = urls.length;
		for ( let i = 0; i < 150 && signals( 'second-sky' ).from !== 'repos'; i ++ ) { m.view(); await tick( 20 ); }
		check( 'switching users: the new account is scanned and its feed is its own', urls.slice( next ).some( ( u ) => /users\/second-sky\/repos\?/.test( u ) ) && m.view().list.length === 2 && m.view().list.every( ( e ) => e.repo === 'second-sky/lone-world' ), `${ m.view().list.length } ${ urls.slice( next ).join( ' ' ) }` );
		app.world = home; m.source = null;

	}

} catch ( e ) {

	check( 'no exception', false, e.stack );

}

// the preview: the canvases on a page for screenshots
if ( new URLSearchParams( location.search ).has( 'preview' ) ) {

	m.tune( 'Ramnet-Lab' ); m.setBand( 'all' ); m.erase( true ); m.move( 1 ); m.move( 1 );
	document.body.style.cssText = 'margin:0;background:#02070c;overflow:auto';
	const wrap = document.createElement( 'div' );
	wrap.style.cssText = 'display:grid;grid-template-columns:640px 1536px 640px;gap:24px;padding:24px;width:max-content';
	for ( const k of [ 'channels', 'feed', 'scope' ] ) { S[ k ].draw(); S[ k ].canvas.style.cssText = `width:${ S[ k ].width }px;height:${ S[ k ].height }px`; wrap.appendChild( S[ k ].canvas ); }
	S.pad.draw(); S.pad.canvas.style.cssText = 'width:1280px;height:400px;grid-column:2';
	wrap.appendChild( S.pad.canvas );
	document.body.appendChild( wrap );
	window.__ready = true;

}

window.__result = { checks };
