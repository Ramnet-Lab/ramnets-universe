// COMMS: incoming signals. The public GitHub activity of the system the ship is in ( its account ) and of the accounts it follows ( the
// galaxy's follow links: the wormholes out of here, then the home account's follows ), one channel at a time, newest first: pushes and
// their commit lines, releases, issues, pull requests, stars, forks, new repositories. Pick a source on the left; filter by kind with
// the tabs; a signal from a world in this system selects that world ( the helm and the HUD follow ). Fetched through data.events:
// unauthenticated, cached, one account at a time.

import { CrewScreen, K, W, H, text, font, fit, ago } from './ui.js';
import { events, limited } from './data.js';

const TABS = [ [ 'all', 'ALL' ], [ 'push', 'PUSH' ], [ 'release', 'RELEASE' ], [ 'issue', 'ISSUES' ], [ 'pr', 'PULLS' ], [ 'star', 'STARS' ] ];
const GLYPH = { push: [ '↑', K.cyan ], release: [ '◆', K.amber ], issue: [ '●', K.good ], comment: [ '›', K.text ], pr: [ '⇄', K.violet ], review: [ '✓', K.violet ], star: [ '★', '#ffd76a' ], fork: [ 'Y', K.text ], create: [ '+', K.good ], delete: [ '−', K.bad ], other: [ '·', K.dim ] };
const ROWS = 13, ROW_H = 22, LIST_Y = 76;

export class CommsScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'COMMS', 3 );
		this.tab = 'all';
		this.source = null; // login, null: the system the ship is in
		this.page = 0;
		this.sel = null; // the selected signal
		TABS.forEach( ( [ id, label ], i ) => this.btn( 'tab:' + id, 212 + i * 70, 38, 64, 22, label, { size: 9 } ) );
		this.btn( 'prev', 212, H - 30, 40, 22, '◀', { size: 10 } );
		this.btn( 'next', 256, H - 30, 40, 22, '▶', { size: 10 } );
		this.btn( 'refresh', 630, 38, 80, 22, 'REFRESH', { size: 9 } );

	}

	// the sources: this system's account, its wormholes' accounts, the home account's follows ( known to the galaxy ), at most 12
	sources() {

		const app = this.app, out = [], seen = new Set();
		const add = ( login, why ) => { if ( login && ! seen.has( login ) && out.length < 12 ) { seen.add( login ); out.push( { login, why } ); } };
		if ( ! app ) return out;
		add( app.world && app.world.login, 'this system' );
		for ( const b of ( app.world && app.world.bodies ) || [] ) if ( b.kind === 'wormhole' && ! b.prologue ) add( b.login, 'wormhole' );
		const g = app.galaxy, root = g && g.accounts ? g.accounts.get( g.root ) : null;
		add( g && g.root, 'home' );
		for ( const l of ( root && root.follows ) || [] ) if ( g.accounts.has( l ) ) add( l, 'followed' );
		return out;

	}

	get login() {

		const src = this.sources();
		return this.source && src.some( ( s ) => s.login === this.source ) ? this.source : src[ 0 ] ? src[ 0 ].login : null;

	}

	body( ctx ) {

		const login = this.login, ev = events( login ), list = ev.list.filter( ( e ) => this.tab === 'all' || e.kind === this.tab || ( this.tab === 'issue' && e.kind === 'comment' ) || ( this.tab === 'pr' && e.kind === 'review' ) );
		const st = ev.status === 'ok' ? [ `LINK OK · ${ ago( ev.at ) } ago`, K.good ] : ev.status === 'rate limited' || limited() ? [ 'RATE LIMITED · CACHED', K.warn ] : ev.status === 'error' ? [ 'NO LINK · RETRYING', K.bad ] : [ 'LISTENING…', K.amber ];
		this.header( ctx, `signals · ${ login || 'no system' }`, st );
		for ( const [ id ] of TABS ) this.button( 'tab:' + id ).on = this.tab === id;

		// sources
		this.frame( ctx, 10, 38, 192, H - 48, 'CHANNELS', '' );
		this.sources().forEach( ( s, i ) => {

			const y = 56 + i * 26;
			this.row( 'src:' + s.login, 12, y, 188, 24, s );
			const on = s.login === login;
			ctx.fillStyle = on ? K.amber : K.track;
			ctx.fillRect( 20, y + 8, 6, 6 );
			ctx.font = font( 10, on ? 600 : 400 );
			text( ctx, fit( ctx, s.login, 160 ), 34, y + 12, { size: 10, color: on ? K.bright : K.text, weight: on ? 600 : 400 } );
			text( ctx, s.why, 34, y + 21, { size: 7, color: K.dim, ls: 0.6 } );

		} );

		// the signals
		const pages = Math.max( 1, Math.ceil( list.length / ROWS ) );
		this.page = Math.min( this.page, pages - 1 );
		ctx.fillStyle = K.panel;
		ctx.fillRect( 210, 66, 500, ROWS * ROW_H + 8 );
		if ( ! list.length ) text( ctx, ev.status === 'ok' ? 'no signals on this channel' : ev.list.length ? 'no signals of this kind' : 'awaiting first contact…', 460, 200, { size: 11, color: K.dim, align: 'center' } );
		const bodies = new Set( ( ( this.app && this.app.world && this.app.world.bodies ) || [] ).filter( ( b ) => b.repo ).map( ( b ) => b.repo.name ) );
		list.slice( this.page * ROWS, this.page * ROWS + ROWS ).forEach( ( e, i ) => {

			const y = LIST_Y + i * ROW_H, id = 'ev:' + e.repo + ':' + e.at + ':' + i;
			this.row( id, 212, y - 4, 496, ROW_H - 1, e );
			if ( this.sel && this.sel.at === e.at && this.sel.repo === e.repo && this.sel.text === e.text ) { ctx.fillStyle = K.amber; ctx.fillRect( 212, y - 4, 2, ROW_H - 1 ); }
			const [ g, gc ] = GLYPH[ e.kind ] || GLYPH.other;
			text( ctx, g, 224, y + 11, { size: 12, color: gc, align: 'center', weight: 600 } );
			ctx.font = font( 10, 500 );
			const here = bodies.has( e.name );
			text( ctx, fit( ctx, e.name, 120 ), 238, y + 11, { size: 10, color: here ? K.cyan : K.text, weight: 500 } );
			ctx.font = font( 10 );
			text( ctx, fit( ctx, e.text, 290 ), 366, y + 11, { size: 10, color: K.bright } );
			text( ctx, ago( e.at ), 702, y + 11, { size: 9, color: K.dim, align: 'right' } );

		} );

		text( ctx, `${ list.length } signal${ list.length === 1 ? '' : 's' } · page ${ this.page + 1 }/${ pages }`, 304, H - 14, { size: 9, color: K.dim } );
		this.button( 'prev' ).disabled = this.page <= 0;
		this.button( 'next' ).disabled = this.page >= pages - 1;
		const s = this.sel;
		if ( s ) { ctx.font = font( 9 ); text( ctx, fit( ctx, `${ s.by ? s.by + ' · ' : '' }${ s.repo }${ s.ref ? ' · ' + s.ref : '' }`, 300 ), 708, H - 14, { size: 9, color: K.text, align: 'right' } ); }

	}

	press( b ) {

		if ( b.id.startsWith( 'tab:' ) ) { this.tab = b.id.slice( 4 ); this.page = 0; return { op: 'tab', tab: this.tab }; }
		if ( b.id === 'prev' ) { this.page = Math.max( 0, this.page - 1 ); return { op: 'page' }; }
		if ( b.id === 'next' ) { this.page ++; return { op: 'page' }; }
		if ( b.id === 'refresh' ) { events( this.login, { refresh: true } ); return { op: 'refresh' }; }
		return null;

	}

	pick( r ) {

		if ( r.id.startsWith( 'src:' ) ) { this.source = r.data.login; this.page = 0; this.sel = null; return { op: 'source', login: this.source }; }
		const e = r.data;
		this.sel = e;
		const app = this.app, b = app && app.world ? app.world.bodies.find( ( q ) => q.repo && q.repo.name === e.name && ( ! q.repo.full || q.repo.full === e.repo || ! e.repo.includes( '/' ) || e.repo.split( '/' )[ 0 ] === app.world.login ) ) : null;
		if ( b && app.selectByName ) { app.selectByName( e.name ); return { op: 'select', name: e.name }; }
		return { op: 'signal', repo: e.repo };

	}

}
