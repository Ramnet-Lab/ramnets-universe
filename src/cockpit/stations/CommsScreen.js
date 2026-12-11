// COMMS: incoming signals. The public GitHub activity of the system the ship is in ( its account ) and of the accounts it follows ( the
// galaxy's follow links: the wormholes out of here, then the home account's follows ), one channel at a time, newest first: pushes and
// their commit lines, releases, issues, pull requests, stars, forks, new repositories. Fetched through data.signals: by way of the relay,
// cached, one account at a time. GitHub keeps only 90 days of public events, so when an account's are sparse its repositories fill in:
// each one's last push and creation as signals dated from its record ( labelled with the date, not an age ), stars and forks with them.
//
// The station is a holographic comms desk ( CommsStation ): three panes of light over the desk and a control pad projected on its top.
//   channels   left, toed in: the channels as a tuner's band, each with its signal strength and a two-week activity trace
//   feed       centre, wide: the tuned channel's signals, filtered by band ( kind ) and by the search text, paged, one under the cursor
//   scope      right, toed in: the channel's activity as a stacked fortnight histogram and a live carrier wave, and the signal under
//              the cursor in full, with LOCK ( select its world: the helm and the HUD follow ) and OPEN ( its page on github.com )
//   pad        on the desk: a channel tuner ( a dial of the channels, CH ◀ ▶ ), the band keys, cursor and page keys, SCAN ( refresh ),
//              LOCK, OPEN, and a compact QWERTY that types the search
// All four share one CommsModel, so a change on any of them shows on the others. Each is a cockpit Screen ( hit, hover, wheel, key,
// update, draw on dirty ); the panes return { op, ... } from a click, { open: url } to open a page ( inside the click's own event ),
// and the pad always answers so a tap on the desk never zooms. The real keyboard, while seated: letters, digits and - _ . / type the
// search, Backspace deletes ( Esc is the cockpit's ), ↑ ↓ move the cursor, ← → tune, PageUp / PageDown page, Tab / Shift+Tab step
// the band, Enter locks, Shift+Enter opens.
//
// Repaint cost: nothing paints while the station sleeps ( setActive ). Awake, a pane repaints only when the model changes, data
// arrives, or once a second for the ages; the scope's carrier wave runs at 15 Hz; the pad only while a key's glow fades.

import { fit, ago } from './ui.js';
import { Screen } from '../screens/theme.js';
import { K, SANS, MONO, rr, paneField, paneFrame, KeyPad } from '../holo/index.js';
import { signals, limited, onData } from './data.js';
import { wing } from '../layout.js';

// a repository record's date, as the feed labels it ( UTC, so it reads the same everywhere )
const dateOf = ( t ) => t ? new Date( t ).toISOString().slice( 0, 10 ) : '';

// ------------------------------------------------------------------------------------------------ the shared state

export const BANDS = [ [ 'all', 'ALL' ], [ 'push', 'PUSH' ], [ 'release', 'RELEASE' ], [ 'issue', 'ISSUES' ], [ 'pr', 'PULLS' ], [ 'star', 'STARS' ] ];
const KIND = {
	push: [ '↑', '#7fe3ff', 'push' ], release: [ '◆', '#ffc163', 'release' ], issue: [ '●', '#66e39a', 'issue' ], comment: [ '›', '#bfe6f5', 'comment' ],
	pr: [ '⇄', '#c9a2ff', 'pull' ], review: [ '✓', '#c9a2ff', 'review' ], star: [ '★', '#ffd76a', 'star' ], fork: [ 'Y', '#9fd0e4', 'fork' ],
	create: [ '+', '#66e39a', 'create' ], delete: [ '−', '#ff8686', 'delete' ], other: [ '·', '#7fb2c9', 'event' ],
};
const kindOf = ( k ) => KIND[ k ] || KIND.other;
const inBand = ( band, k ) => band === 'all' || k === band || ( band === 'issue' && k === 'comment' ) || ( band === 'pr' && k === 'review' );
const DAY = 864e5, DAYS = 14;

export const FEED_ROWS = 10;

export class CommsModel {

	constructor( deck ) {

		this.deck = deck;
		this.band = 'all';
		this.source = null; // login, null: the system the ship is in
		this.page = 0;
		this.cursor = 0; // row on the page
		this.sel = null; // the signal under the cursor ( or last clicked )
		this.query = ''; // the search: matches repo, text, actor, ref
		this.rev = 0; // bumped on every change: the views repaint when it moves
		this.views = [];

	}

	get app() { return this.deck && this.deck.app; }

	touch() { this.rev ++; for ( const v of this.views ) { v.dirty = true; v._waveOnly = false; } }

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

	// the tuned channel now: { login, ev ( data.signals ), list ( band and search applied ), pages, rows ( this page ), status [ text, colour ] }
	view() {

		const login = this.login, ev = signals( login ), q = this.query.trim().toLowerCase();
		const list = ev.list.filter( ( e ) => inBand( this.band, e.kind ) && ( ! q || `${ e.repo } ${ e.text } ${ e.by } ${ e.ref }`.toLowerCase().includes( q ) ) );
		const pages = Math.max( 1, Math.ceil( list.length / FEED_ROWS ) );
		this.page = Math.min( this.page, pages - 1 );
		const rows = list.slice( this.page * FEED_ROWS, this.page * FEED_ROWS + FEED_ROWS );
		this.cursor = Math.max( 0, Math.min( this.cursor, rows.length - 1 ) );
		const status = ev.status === 'ok' ? ev.from === 'repos' ? [ `REPOSITORY LOG · no public events in 90 days`, '#7fe3ff' ] : [ `LINK OK · ${ ago( ev.at ) } ago${ ev.from === 'mixed' ? ' · events + repositories' : '' }`, '#66e39a' ] : ev.status === 'rate limited' || limited() ? [ 'RATE LIMITED · CACHED', '#ffc163' ] : ev.status === 'error' ? [ 'NO LINK · RETRYING', '#ff8686' ] : [ 'LISTENING…', '#ffc163' ];
		return { login, ev, list, pages, rows, status };

	}

	// signals a day over the last fortnight, by kind ( oldest first ): [ { day, n, by: { kind: n } } ]
	activity( list, now = Date.now() ) {

		const end = Math.floor( now / DAY ) * DAY + DAY, out = [];
		for ( let i = 0; i < DAYS; i ++ ) out.push( { day: end - ( DAYS - i ) * DAY, n: 0, by: {} } );
		for ( const e of list ) {

			const i = DAYS - 1 - Math.floor( ( end - DAY - Math.floor( e.at / DAY ) * DAY ) / DAY );
			if ( i < 0 || i >= DAYS ) continue;
			out[ i ].n ++;
			out[ i ].by[ e.kind ] = ( out[ i ].by[ e.kind ] || 0 ) + 1;

		}

		return out;

	}

	// ---------------------------------------------------------------------------------------------------- actions ( each returns { op } )

	tune( login ) { this.source = login; this.page = 0; this.cursor = 0; this.sel = null; this.touch(); return { op: 'source', login }; }

	step( d ) {

		const src = this.sources();
		if ( ! src.length ) return { op: 'source', login: null };
		const i = Math.max( 0, src.findIndex( ( s ) => s.login === this.login ) );
		return this.tune( src[ ( i + d + src.length ) % src.length ].login );

	}

	setBand( band ) { this.band = band; this.page = 0; this.cursor = 0; this.touch(); return { op: 'tab', tab: band }; }

	stepBand( d ) { const i = BANDS.findIndex( ( b ) => b[ 0 ] === this.band ); return this.setBand( BANDS[ ( i + d + BANDS.length ) % BANDS.length ][ 0 ] ); }

	turn( d ) { const { pages } = this.view(); this.page = Math.max( 0, Math.min( pages - 1, this.page + d ) ); this.cursor = 0; this.touch(); return { op: 'page', page: this.page }; }

	// the cursor down or up a row, over the page's edge onto the next or previous page
	move( d ) {

		const v = this.view();
		let c = this.cursor + d;
		if ( c >= v.rows.length && this.page < v.pages - 1 ) { this.page ++; c = 0; } else if ( c < 0 && this.page > 0 ) { this.page --; c = FEED_ROWS - 1; }
		this.cursor = c;
		const w = this.view();
		this.sel = w.rows[ this.cursor ] || null;
		this.touch();
		return { op: 'cursor', at: this.page * FEED_ROWS + this.cursor };

	}

	refresh() { signals( this.login, { refresh: true } ); this.touch(); return { op: 'refresh' }; }

	type( s ) { this.query = ( this.query + s ).slice( 0, 40 ); this.page = 0; this.cursor = 0; this.touch(); return { op: 'search', query: this.query }; }

	erase( all = false ) { this.query = all ? '' : this.query.slice( 0, - 1 ); this.page = 0; this.cursor = 0; this.touch(); return { op: 'search', query: this.query }; }

	// a signal picked ( clicked or under the cursor ): it becomes the selection, and a world of this system named by it is selected
	pick( e, lock = true ) {

		this.sel = e;
		const v = this.view(), i = v.rows.indexOf( e );
		if ( i >= 0 ) this.cursor = i;
		this.touch();
		if ( ! lock ) return { op: 'signal', repo: e.repo };
		return this.lock( e );

	}

	// the world in this system a signal names, if any
	worldOf( e ) {

		const app = this.app;
		if ( ! e || ! app || ! app.world ) return null;
		return ( app.world.bodies || [] ).find( ( q ) => q.repo && q.repo.name === e.name && ( ! q.repo.full || q.repo.full === e.repo || ! e.repo.includes( '/' ) || e.repo.split( '/' )[ 0 ] === app.world.login ) ) || null;

	}

	lock( e = this.current() ) {

		if ( ! e ) return { op: 'none' };
		const app = this.app, b = this.worldOf( e );
		if ( b && app.selectByName ) { app.selectByName( e.name ); return { op: 'select', name: e.name }; }
		return { op: 'signal', repo: e.repo };

	}

	open( e = this.current() ) { return e && e.url && /^https:\/\/github\.com\//.test( e.url ) ? { op: 'open', open: e.url } : { op: 'none' }; }

	current() { const v = this.view(); return this.sel && v.list.includes( this.sel ) ? this.sel : v.rows[ this.cursor ] || null; }

	// a key from the real keyboard or the pad: true when taken
	key( e ) {

		const k = e.key;
		if ( e.ctrl || e.meta ) return null;
		if ( k === 'ArrowDown' ) return this.move( 1 );
		if ( k === 'ArrowUp' ) return this.move( - 1 );
		if ( k === 'ArrowRight' ) return this.step( 1 );
		if ( k === 'ArrowLeft' ) return this.step( - 1 );
		if ( k === 'PageDown' ) return this.turn( 1 );
		if ( k === 'PageUp' ) return this.turn( - 1 );
		if ( k === 'Tab' ) return this.stepBand( e.shift ? - 1 : 1 );
		if ( k === 'Enter' ) return e.shift ? this.open() : this.lock();
		if ( k === 'Backspace' ) return this.erase();
		if ( k === 'Delete' ) return this.erase( true );
		if ( typeof k === 'string' && k.length === 1 && /[\w\-./ ]/.test( k ) && ! e.alt ) return k === ' ' && ! this.query ? null : this.type( k );
		return null;

	}

}

// ------------------------------------------------------------------------------------------------ the hologram look ( the holo kit's )

// the kit's palette, plus the feed's rows, the selection's amber wash and the cyan of a world in this system
const HK = { ...K, on: K.tabOn, row: 'rgba(30,96,130,0.30)', rowHi: 'rgba(60,160,210,0.36)', sel: 'rgba(255,193,99,0.16)', cyan: '#7fe3ff' };

function put( ctx, s, x, y, f, color, align = 'left', base = 'alphabetic' ) {

	ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = base;
	ctx.fillText( s, x, y );
	ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

}

// a pane of the desk: hit regions registered while painting, a hover, the browser's frame and corner ticks
class HoloPane extends Screen {

	constructor( model, w, h, res ) {

		super( w, h, res );
		this.model = model;
		model.views.push( this );
		this.hits = [];
		this.hoverKey = null;
		this.active = false;
		this._acc = 0;
		this.hz = 1; // the ages tick over
		this._rev = - 1;

	}

	setActive( on ) { if ( on !== this.active ) { this.active = on; if ( on ) this.dirty = true; } }

	update( dt ) {

		if ( ! this.active ) return;
		this._acc += dt;
		if ( this._acc >= 1 / this.hz ) { this._acc = 0; this.dirty = true; }

	}

	region( x, y, w, h, key, act ) { this.hits.push( { x, y, w, h, key, act } ); return this.hoverKey === key; }

	button( ctx, x, y, w, h, label, key, act, { size = 22, on = false, dim = false, mono = false } = {} ) {

		const hov = this.region( x, y, w, h, key, act );
		ctx.fillStyle = on ? HK.on : hov ? HK.boxHi : HK.box;
		rr( ctx, x, y, w, h, 8 ); ctx.fill();
		ctx.strokeStyle = on ? HK.amber : hov ? HK.ruleHi : HK.rule; ctx.lineWidth = on ? 2 : 1.5; ctx.stroke();
		put( ctx, label, x + w / 2, y + h / 2 + 1, ( mono ? MONO : SANS )( size, 600 ), dim ? HK.dim : on ? HK.amber : hov ? HK.bright : HK.text, 'center', 'middle' );

	}

	paint( ctx ) {

		const W = this.width, Hh = this.height;
		this.hits = [];
		paneField( ctx, W, Hh );
		this.body( ctx, W, Hh );
		paneFrame( ctx, W, Hh );

	}

	// a title strip: a lit tick, the title, a right-hand note
	strip( ctx, W, title, note, noteCol = HK.dim ) {

		ctx.fillStyle = HK.chrome; ctx.fillRect( 0, 0, W, 58 );
		ctx.fillStyle = HK.ruleHi; ctx.fillRect( 0, 56.5, W, 1.5 );
		ctx.fillStyle = HK.amber; ctx.fillRect( 0, 0, 6, 58 );
		ctx.letterSpacing = '3px';
		put( ctx, title, 26, 39, MONO( 22, 600 ), HK.amber );
		ctx.letterSpacing = '0px';
		if ( note ) { ctx.font = MONO( 17, 500 ); put( ctx, fit( ctx, note, W * 0.55 ), W - 22, 37, MONO( 17, 500 ), noteCol, 'right' ); }

	}

	_at( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( let i = this.hits.length - 1; i >= 0; i -- ) { const h = this.hits[ i ]; if ( x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h ) return h; }
		return null;

	}

	hover( u, v ) {

		const h = u < 0 || v < 0 || u > 1 || v > 1 ? null : this._at( u, v ), k = h ? h.key : null;
		if ( k !== this.hoverKey ) { this.hoverKey = k; this.dirty = true; }

	}

	// a click: the region's action ( { op, ... } ), or null over nothing ( the cockpit zooms onto the pane )
	hit( u, v ) {

		const h = this._at( u, v );
		let a = null;
		try { a = h ? h.act() : null; } catch ( e ) { this.error = e.message; }
		this.dirty = true;
		return a || null;

	}

	key( e ) { return this.model.key( e ); }

}

// ------------------------------------------------------------------------------------------------ the feed ( centre )

export class FeedPane extends HoloPane {

	constructor( model, res ) { super( model, 1536, 800, res ); }

	wheel( dy ) { this.model.move( dy > 0 ? 1 : - 1 ); }

	body( ctx, W, Hh ) {

		const m = this.model, v = m.view();
		this.strip( ctx, W, 'SIGNAL FEED', `${ v.login || 'no system' }  ·  ${ v.status[ 0 ] }`, v.status[ 1 ] );

		// the bands and the search line
		BANDS.forEach( ( [ id, label ], i ) => this.button( ctx, 22 + i * 150, 74, 140, 44, label, 'band:' + id, () => m.setBand( id ), { size: 20, on: m.band === id } ) );
		const sx = 22 + BANDS.length * 150 + 10, sw = W - sx - 22 - 150;
		const sh = this.region( sx, 74, sw, 44, 'search', () => m.erase( true ) );
		ctx.fillStyle = 'rgba(8,40,60,0.55)'; rr( ctx, sx, 74, sw, 44, 22 ); ctx.fill();
		ctx.strokeStyle = m.query ? HK.amber : sh ? HK.ruleHi : HK.rule; ctx.lineWidth = 1.5; ctx.stroke();
		put( ctx, '⌕', sx + 24, 97, SANS( 24, 600 ), HK.dim, 'center', 'middle' );
		const caret = Math.floor( performance.now() / 530 ) % 2 ? '' : '▏';
		ctx.font = MONO( 19, 500 );
		put( ctx, m.query ? fit( ctx, m.query, sw - 90 ) + caret : 'type to search the channel', sx + 46, 103, MONO( 19, 500 ), m.query ? HK.bright : HK.dim );
		if ( m.query ) put( ctx, '×', sx + sw - 22, 97, SANS( 24, 600 ), sh ? HK.red : HK.dim, 'center', 'middle' );
		this.button( ctx, W - 22 - 140, 74, 140, 44, '⟳ SCAN', 'scan', () => m.refresh(), { size: 20 } );

		// the signals
		const top = 134, rh = 58, x0 = 22, rw = W - 44;
		if ( ! v.rows.length ) {

			const why = v.ev.list.length ? ( m.query ? `nothing on this channel matches “${ m.query }”` : 'no signals in this band' ) : v.ev.status === 'ok' ? 'no public events or repositories on this channel' : v.ev.status === 'rate limited' || limited() ? 'the public API allowance is spent: no signals cached for this channel yet' : v.ev.status === 'error' ? 'no link: retrying in a moment' : 'listening for the first contact…';
			put( ctx, why, W / 2, top + 5 * rh, SANS( 28, 500 ), v.ev.list.length || v.ev.status === 'ok' ? HK.dim : HK.amber, 'center' );
			if ( ! v.ev.list.length ) put( ctx, 'tune another channel with ← → or the dial; SCAN retries', W / 2, top + 5 * rh + 44, MONO( 17, 400 ), HK.dim, 'center' );

		}
		const here = new Set( ( ( m.app && m.app.world && m.app.world.bodies ) || [] ).filter( ( b ) => b.repo ).map( ( b ) => b.repo.name ) );
		const cur = m.current();
		v.rows.forEach( ( e, i ) => {

			const y = top + i * rh, key = 'ev:' + ( v.list.indexOf( e ) );
			const hov = this.region( x0, y, rw, rh - 6, key, () => m.pick( e ) ), on = e === cur;
			ctx.fillStyle = on ? HK.sel : hov ? HK.rowHi : i % 2 ? 'rgba(30,96,130,0.16)' : HK.row;
			rr( ctx, x0, y, rw, rh - 6, 8 ); ctx.fill();
			if ( on ) { ctx.strokeStyle = HK.amber; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = HK.amber; ctx.fillRect( x0, y + 8, 5, rh - 22 ); }
			const [ g, gc, word ] = kindOf( e.kind ), mid = y + ( rh - 6 ) / 2;
			put( ctx, g, x0 + 36, mid + 1, SANS( 30, 700 ), gc, 'center', 'middle' );
			ctx.letterSpacing = '1px';
			put( ctx, word.toUpperCase(), x0 + 64, mid + 1, MONO( 14, 700 ), gc, 'left', 'middle' );
			ctx.letterSpacing = '0px';
			const world = here.has( e.name );
			ctx.font = SANS( 24, 600 );
			put( ctx, fit( ctx, e.name, 300 ), x0 + 170, mid + 1, SANS( 24, 600 ), on ? HK.bright : world ? '#b4f4ff' : HK.text, 'left', 'middle' );
			if ( world ) { ctx.fillStyle = HK.cyan; ctx.beginPath(); ctx.arc( x0 + 156, mid, 5, 0, Math.PI * 2 ); ctx.fill(); }
			ctx.font = SANS( 24, 400 );
			put( ctx, fit( ctx, e.text, rw - 170 - 320 - 200 ), x0 + 490, mid + 1, SANS( 24, 400 ), HK.bright, 'left', 'middle' );
			ctx.font = MONO( 15, 400 );
			if ( e.src !== 'repos' ) put( ctx, fit( ctx, e.by || '', 130 ), x0 + rw - 90, mid + 1, MONO( 15, 400 ), HK.dim, 'right', 'middle' );
			put( ctx, e.src === 'repos' ? dateOf( e.at ) : ago( e.at ), x0 + rw - 18, mid + 1, MONO( 17, 500 ), e.src === 'repos' ? '#7fe3ff' : HK.text, 'right', 'middle' );

		} );

		// the foot: counts, pages
		const fy = Hh - 64;
		ctx.fillStyle = HK.rule; ctx.fillRect( 22, fy - 8, W - 44, 1.5 );
		put( ctx, `${ v.list.length } signal${ v.list.length === 1 ? '' : 's' }${ v.ev.list.length !== v.list.length ? ` of ${ v.ev.list.length }` : '' }  ·  page ${ m.page + 1 } / ${ v.pages }`, 22, fy + 30, MONO( 17, 500 ), HK.dim );
		this.button( ctx, W / 2 - 150, fy + 4, 140, 44, '◀  PREV', 'prev', () => m.turn( - 1 ), { size: 18, dim: m.page <= 0 } );
		this.button( ctx, W / 2 + 10, fy + 4, 140, 44, 'NEXT  ▶', 'next', () => m.turn( 1 ), { size: 18, dim: m.page >= v.pages - 1 } );
		put( ctx, '↑↓ cursor · ←→ tune · tab band · enter lock', W - 22, fy + 30, MONO( 15, 400 ), HK.dim, 'right' );

	}

}

// ------------------------------------------------------------------------------------------------ the channels ( left )

export class ChannelPane extends HoloPane {

	constructor( model, res ) { super( model, 640, 800, res ); }

	wheel( dy ) { this.model.step( dy > 0 ? 1 : - 1 ); }

	body( ctx, W ) {

		const m = this.model, src = m.sources(), login = m.login;
		this.strip( ctx, W, 'CHANNELS', `${ src.length } on band` );
		const top = 72, rh = Math.min( 96, ( 800 - top - 20 ) / Math.max( 1, src.length ) );
		if ( ! src.length ) put( ctx, 'no channels: enter a system', W / 2, 300, SANS( 22, 500 ), HK.dim, 'center' );
		src.forEach( ( s, i ) => {

			const y = top + i * rh, on = s.login === login, ev = on ? signals( s.login ) : signals( s.login, { peek: true } ), n = ev.list.length; // only the tuned channel fetches
			const hov = this.region( 14, y, W - 28, rh - 6, 'src:' + s.login, () => m.tune( s.login ) );
			ctx.fillStyle = on ? HK.sel : hov ? HK.rowHi : HK.row;
			rr( ctx, 14, y, W - 28, rh - 6, 8 ); ctx.fill();
			if ( on ) { ctx.strokeStyle = HK.amber; ctx.lineWidth = 2; ctx.stroke(); }
			// the frequency: its slot on the band
			put( ctx, `CH ${ String( i + 1 ).padStart( 2, '0' ) }`, 30, y + rh / 2 - 9, MONO( 14, 600 ), on ? HK.amber : HK.dim );
			put( ctx, ev.status === 'ok' ? '●' : ev.status === 'error' ? '○' : '◌', 30, y + rh / 2 + 14, SANS( 16, 600 ), ev.status === 'ok' ? HK.green : ev.status === 'error' ? HK.red : HK.amber );
			ctx.font = SANS( 26, on ? 700 : 500 );
			put( ctx, fit( ctx, s.login, 260 ), 112, y + rh / 2 - 2, SANS( 26, on ? 700 : 500 ), on ? HK.bright : HK.text );
			put( ctx, s.why + ( n ? ` · ${ n }` : '' ), 112, y + rh / 2 + 18, MONO( 13, 400 ), HK.dim );
			// two weeks of activity as a little bar trace
			const act = m.activity( ev.list ), mx = Math.max( 1, ...act.map( ( a ) => a.n ) ), bx = W - 30 - 196, bh = rh - 26;
			act.forEach( ( a, j ) => {

				const h = a.n ? Math.max( 3, bh * a.n / mx ) : 1.5;
				ctx.fillStyle = a.n ? ( on ? HK.amber : HK.cyan ) : HK.rule;
				ctx.fillRect( bx + j * 14, y + ( rh - 6 ) / 2 + bh / 2 - h, 10, h );

			} );

		} );

	}

}

// ------------------------------------------------------------------------------------------------ the scope ( right )

export class ScopePane extends HoloPane {

	constructor( model, res ) { super( model, 640, 800, res ); this.hz = 15; this.t = 0; this._ticks = 0; this._waveOnly = false; }

	// the carrier ticks 15 times a second and changes only its strip ( dirtyRect ); the rest repaints once a second or on a change
	update( dt ) {

		if ( ! this.active ) return;
		this.t += dt;
		this._acc += dt;
		if ( this._acc < 1 / this.hz ) return;
		this._acc = 0;
		this._ticks ++;
		if ( ! this.dirty ) this._waveOnly = this._ticks % this.hz !== 0;
		this.dirty = true;

	}

	hover( u, v ) { super.hover( u, v ); if ( this.dirty ) this._waveOnly = false; }

	body( ctx, W ) {

		this.dirtyRect = this._waveOnly ? [ 20, 90, W - 40, 120 ] : null;
		this._waveOnly = false;

		const m = this.model, v = m.view(), act = m.activity( v.ev.list ), total = act.reduce( ( s, a ) => s + a.n, 0 );
		this.strip( ctx, W, 'SCOPE', `${ total } in ${ DAYS } days` );

		// the carrier: a live wave whose amplitude and pitch follow the channel's traffic; flat and dim with no link
		const cy = 150, ch = 120, live = v.ev.status === 'ok', amp = live ? 0.25 + 0.75 * Math.min( 1, total / 30 ) : 0.06;
		ctx.fillStyle = 'rgba(8,40,60,0.45)'; rr( ctx, 20, cy - ch / 2, W - 40, ch, 10 ); ctx.fill();
		ctx.strokeStyle = HK.rule; ctx.lineWidth = 1;
		for ( let i = 1; i < 8; i ++ ) { ctx.beginPath(); ctx.moveTo( 20 + ( W - 40 ) * i / 8, cy - ch / 2 + 4 ); ctx.lineTo( 20 + ( W - 40 ) * i / 8, cy + ch / 2 - 4 ); ctx.stroke(); }
		ctx.beginPath(); ctx.moveTo( 24, cy ); ctx.lineTo( W - 24, cy ); ctx.stroke();
		const recent = act.slice( - 3 ).reduce( ( s, a ) => s + a.n, 0 ), f = 2 + Math.min( 6, recent );
		for ( const [ lw, col ] of [ [ 6, 'rgba(127,227,255,0.18)' ], [ 2.2, live ? HK.cyan : HK.dim ] ] ) {

			ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
			for ( let x = 0; x <= W - 48; x += 4 ) {

				const p = x / ( W - 48 ), env = Math.sin( Math.PI * p );
				const y = cy - ( ch / 2 - 10 ) * amp * env * ( Math.sin( p * f * Math.PI * 2 - this.t * 5 ) * 0.7 + Math.sin( p * 31 + this.t * 9 ) * 0.3 );
				if ( x ) ctx.lineTo( 24 + x, y ); else ctx.moveTo( 24 + x, y );

			}

			ctx.stroke();

		}

		put( ctx, live ? 'CARRIER LOCKED' : 'NO CARRIER', 34, cy - ch / 2 + 24, MONO( 13, 600 ), live ? HK.green : HK.amber );

		// the fortnight: stacked bars by kind
		const hy = 236, hh = 150, mx = Math.max( 1, ...act.map( ( a ) => a.n ) ), bw = ( W - 40 ) / DAYS;
		put( ctx, 'ACTIVITY · 14 DAYS', 20, hy, MONO( 13, 600 ), HK.dim );
		act.forEach( ( a, j ) => {

			let y = hy + 16 + hh;
			for ( const k of Object.keys( KIND ) ) {

				const n = a.by[ k ];
				if ( ! n ) continue;
				const h = hh * n / mx;
				ctx.fillStyle = kindOf( k )[ 1 ];
				ctx.globalAlpha = inBand( m.band, k ) ? 0.9 : 0.3;
				ctx.fillRect( 20 + j * bw + 3, y - h, bw - 6, h - 1 );
				y -= h;

			}

			ctx.globalAlpha = 1;
			if ( ! a.n ) { ctx.fillStyle = HK.rule; ctx.fillRect( 20 + j * bw + 3, hy + 16 + hh - 2, bw - 6, 2 ); }

		} );

		put( ctx, '−14d', 20, hy + hh + 40, MONO( 12, 400 ), HK.dim );
		put( ctx, 'today', W - 20, hy + hh + 40, MONO( 12, 400 ), HK.dim, 'right' );

		// the signal under the cursor
		const e = m.current(), dy = 450;
		ctx.fillStyle = HK.rule; ctx.fillRect( 20, dy - 14, W - 40, 1.5 );
		put( ctx, 'SIGNAL', 20, dy + 10, MONO( 13, 600 ), HK.dim );
		if ( ! e ) { put( ctx, 'no signal selected', W / 2, dy + 120, SANS( 22, 500 ), HK.dim, 'center' ); return; }
		const [ g, gc, word ] = kindOf( e.kind );
		put( ctx, g, 34, dy + 56, SANS( 34, 700 ), gc, 'center', 'middle' );
		ctx.font = SANS( 28, 700 );
		put( ctx, fit( ctx, e.name, W - 120 ), 64, dy + 66, SANS( 28, 700 ), this.model.worldOf( e ) ? HK.cyan : HK.bright );
		put( ctx, `${ word.toUpperCase() } · ${ e.src === 'repos' ? 'repository record · ' + dateOf( e.at ) : ago( e.at ) + ' ago' }${ e.by ? ' · ' + e.by : '' }`, 64, dy + 92, MONO( 14, 500 ), gc );
		// the text, wrapped to three lines
		ctx.font = SANS( 22, 400 );
		const words = String( e.text || '' ).split( ' ' ), lines = [ '' ];
		for ( const w of words ) { const t = lines[ lines.length - 1 ] ? lines[ lines.length - 1 ] + ' ' + w : w; if ( ctx.measureText( t ).width > W - 60 && lines[ lines.length - 1 ] ) lines.push( w ); else lines[ lines.length - 1 ] = t; }
		lines.slice( 0, 3 ).forEach( ( l, i ) => put( ctx, i === 2 && lines.length > 3 ? fit( ctx, l + '…', W - 60 ) : fit( ctx, l, W - 60 ), 24, dy + 134 + i * 30, SANS( 22, 400 ), HK.text ) );
		ctx.font = MONO( 13, 400 );
		put( ctx, fit( ctx, e.repo + ( e.ref ? ' · ' + e.ref : '' ), W - 48 ), 24, dy + 232, MONO( 13, 400 ), HK.dim );
		const world = !! this.model.worldOf( e );
		this.button( ctx, 20, 800 - 82, ( W - 52 ) / 2, 56, world ? '◉ LOCK WORLD' : 'NOT IN SYSTEM', 'lock', () => m.lock( e ), { size: 20, dim: ! world } );
		this.button( ctx, 32 + ( W - 52 ) / 2, 800 - 82, ( W - 52 ) / 2, 56, 'OPEN ↗', 'open', () => m.open( e ), { size: 20 } );

	}

}

// ------------------------------------------------------------------------------------------------ the desk pad: tuner and search keys

export const PAD = [ 1280, 400 ];

// the pad's items ( a holo kit KeyPad ): ids are the real keys' codes where one matches ( so the real keyboard lights them ), else the
// pad's own. TUNE is the channel dial ( 1..channels, wraps; a tap on its left or right half steps down or up, the wheel steps )
function padItems() {

	const it = [], key = ( id, label, x, y, w, h, more = {} ) => it.push( { type: 'key', id, label, x, y, w, h, ...more } );
	it.push( { type: 'text', text: 'TUNER', x: 24, y: 30, size: 13, align: 'left' } );
	it.push( { type: 'dial', id: 'TUNE', label: '', x: 154, y: 168, r: 112, min: 1, max: 2, step: 1, value: 1, wrap: true } );
	key( 'CH_PREV', 'CH ◀', 24, 318, 124, 56 );
	key( 'CH_NEXT', 'CH ▶', 160, 318, 124, 56 );
	it.push( { type: 'text', text: 'BAND', x: 312, y: 18, size: 13, align: 'left' } );
	BANDS.forEach( ( [ id, label ], i ) => key( 'BAND_' + id, label, 312 + ( i % 3 ) * 104, 26 + Math.floor( i / 3 ) * 66, 96, 56, { band: id } ) );
	key( 'PageUp', 'PG ▲', 312, 158, 96, 56 );
	key( 'ArrowUp', '▲', 416, 158, 96, 56 );
	key( 'PageDown', 'PG ▼', 312, 220, 96, 56 );
	key( 'ArrowDown', '▼', 416, 220, 96, 56 );
	key( 'Tab', 'BAND ▶', 520, 158, 96, 56 );
	key( 'Delete', 'CLEAR', 520, 220, 96, 56 );
	key( 'SCAN', '⟳ SCAN', 312, 318, 96, 56 );
	key( 'LOCK', 'LOCK', 416, 318, 96, 56, { primary: true } );
	key( 'OPEN', 'OPEN ↗', 520, 318, 96, 56 );
	// the search keys: digits, letters and the marks repository names carry
	it.push( { type: 'text', text: 'SEARCH', x: 646, y: 18, size: 13, align: 'left' } );
	const x0 = 646, u = 50, g = 5, R = ( r ) => x0 + r * 18;
	[ '1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm' ].forEach( ( row, r ) => row.split( '' ).forEach( ( c, i ) => key( /\d/.test( c ) ? 'Digit' + c : 'Key' + c.toUpperCase(), c, R( r ) + i * ( u + g ), 26 + r * 66, u, 56 ) ) );
	key( 'Backspace', '⌫', R( 0 ) + 10 * ( u + g ), 26, 1256 - ( R( 0 ) + 10 * ( u + g ) ), 56 );
	key( 'Underscore', '_', R( 2 ) + 9 * ( u + g ), 158, u, 56, { emit: { key: '_' } } );
	[ [ 'Minus', '-' ], [ 'Period', '.' ], [ 'Slash', '/' ] ].forEach( ( [ id, c ], i ) => key( id, c, R( 3 ) + ( 7 + i ) * ( u + g ), 224, u, 56 ) );
	key( 'Space', '', R( 3 ), 290, 7 * ( u + g ) - g, 56 );
	key( 'Enter', 'ENTER', R( 3 ) + 7 * ( u + g ), 290, 1256 - ( R( 3 ) + 7 * ( u + g ) ), 56 );
	return it;

}

export class CommsPad extends KeyPad {

	constructor( model, res ) {

		super( { width: PAD[ 0 ], height: PAD[ 1 ], items: padItems(), res, legend: 'SEARCH' } );
		this.model = model;
		model.views.push( this );
		this._last = null;
		const m = model;
		const own = {
			CH_PREV: () => m.step( - 1 ), CH_NEXT: () => m.step( 1 ), SCAN: () => m.refresh(), LOCK: () => m.lock(), OPEN: () => m.open(),
			PageUp: () => m.turn( - 1 ), PageDown: () => m.turn( 1 ), ArrowUp: () => m.move( - 1 ), ArrowDown: () => m.move( 1 ),
			Tab: () => m.stepBand( 1 ), Delete: () => m.erase( true ), Enter: () => m.lock(),
		};
		this.onKey = ( e ) => {

			const it = this.byId.get( e.id );
			this._last = it && it.band ? m.setBand( it.band ) : own[ e.id ] ? own[ e.id ]() : m.key( e );

		};
		this.onChange = ( id, v ) => { if ( id === 'TUNE' ) { const s = m.sources()[ v - 1 ]; this._last = s ? m.tune( s.login ) : null; } };

	}

	// a tap: the kit's answer ( never null: a tap on the desk never zooms ) with what it did ( { op, open? } )
	hit( u, v ) {

		this._sync();
		this._last = null;
		const r = super.hit( u, v );
		return { ...r, ...( this._last || {} ) };

	}

	wheel( dy ) { this._sync(); super.wheel( dy ); }

	key( e ) { return this.model.key( e ); }

	// the dial follows the channels: one stop each, at the tuned one
	_sync() {

		const src = this.model.sources(), d = this.byId.get( 'TUNE' ), i = Math.max( 0, src.findIndex( ( s ) => s.login === this.model.login ) );
		d.max = Math.max( 2, src.length + 1 );
		d.value = src.length ? i + 1 : 1;
		d.label = this.model.login || 'no channel';

	}

	paint( ctx ) { this._sync(); super.paint( ctx ); }

	// the band in use stays lit amber; the dial gets a stop per channel; LOCK is the primary key
	paintItem( ctx, it ) {

		if ( it.band && it.band === this.model.band ) {

			ctx.fillStyle = 'rgba(255,193,99,0.30)'; rr( ctx, it.x, it.y, it.w, it.h, 9 ); ctx.fill();
			ctx.strokeStyle = '#ffc163'; ctx.lineWidth = 2; ctx.stroke();
			ctx.font = MONO( 17, 600 ); ctx.fillStyle = '#fff4dc'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			ctx.fillText( it.label, it.x + it.w / 2, it.y + it.h / 2 + 2 );
			return;

		}

		if ( it.type === 'dial' ) { this.paintDial( ctx, it ); return; }
		super.paintItem( ctx, it );
		if ( it.primary ) { ctx.strokeStyle = 'rgba(255,193,99,0.7)'; ctx.lineWidth = 2; rr( ctx, it.x, it.y, it.w, it.h, 9 ); ctx.stroke(); }

	}

	// the tuner: a scale ring, a numbered stop per channel round it ( the tuned one amber ), a needle, the channel and its login
	paintDial( ctx, it ) {

		const glow = ( this.lit.get( it.id ) || 0 ) / 0.35, hov = this.hoverId === it.id, n = it.max - it.min, r = it.r;
		ctx.fillStyle = `rgba(40,140,190,${ 0.10 + 0.3 * glow + ( hov ? 0.08 : 0 ) })`;
		ctx.beginPath(); ctx.arc( it.x, it.y, r, 0, Math.PI * 2 ); ctx.fill();
		ctx.strokeStyle = hov || glow ? 'rgba(200,250,255,0.9)' : 'rgba(110,205,245,0.55)'; ctx.lineWidth = 2; ctx.stroke();
		ctx.beginPath(); ctx.arc( it.x, it.y, r * 0.55, 0, Math.PI * 2 ); ctx.stroke();
		ctx.strokeStyle = 'rgba(110,205,245,0.35)'; ctx.lineWidth = 1.5;
		for ( let i = 0; i < 60; i ++ ) { const a = i / 60 * Math.PI * 2, r0 = r - ( i % 5 ? 6 : 12 ); ctx.beginPath(); ctx.moveTo( it.x + Math.sin( a ) * r0, it.y - Math.cos( a ) * r0 ); ctx.lineTo( it.x + Math.sin( a ) * r, it.y - Math.cos( a ) * r ); ctx.stroke(); }
		ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		for ( let i = 0; i < n; i ++ ) {

			const a = i / n * Math.PI * 2, x = it.x + Math.sin( a ) * r * 0.78, y = it.y - Math.cos( a ) * r * 0.78, on = i + 1 === it.value;
			ctx.fillStyle = on ? 'rgba(255,193,99,0.55)' : 'rgba(60,170,220,0.28)';
			ctx.beginPath(); ctx.arc( x, y, 14, 0, Math.PI * 2 ); ctx.fill();
			ctx.strokeStyle = on ? '#ffc163' : 'rgba(160,235,255,0.75)'; ctx.lineWidth = 2; ctx.stroke();
			ctx.font = MONO( 13, 600 ); ctx.fillStyle = on ? '#fff4dc' : '#bdeeff'; ctx.fillText( String( i + 1 ), x, y + 1 );

		}

		const a = ( it.value - 1 ) / Math.max( 1, n ) * Math.PI * 2;
		ctx.strokeStyle = '#ffc163'; ctx.lineWidth = 3;
		ctx.beginPath(); ctx.moveTo( it.x + Math.sin( a ) * r * 0.55, it.y - Math.cos( a ) * r * 0.55 ); ctx.lineTo( it.x + Math.sin( a ) * r * 0.66, it.y - Math.cos( a ) * r * 0.66 ); ctx.stroke();
		ctx.font = MONO( 22, 600 ); ctx.fillStyle = '#ffc163'; ctx.fillText( 'CH ' + String( it.value ).padStart( 2, '0' ), it.x, it.y - 8 );
		ctx.font = SANS( 16, 600 ); ctx.fillStyle = '#bdeeff'; ctx.fillText( fit( ctx, it.label || '', r * 1.0 ), it.x, it.y + 18 );
		ctx.font = MONO( 11, 500 ); ctx.fillStyle = 'rgba(160,220,240,0.7)'; ctx.fillText( '◀  TAP  ▶', it.x, it.y + 40 );

	}

}

// ------------------------------------------------------------------------------------------------ the station

// the desk's arrangement for the crew desk framework ( Stations.js ): degrees and metres from the seated eye, yaw + to the operator's
// right; the feed first, the main pane the seat faces. The feed spans about +-41 degrees from the chair ( its low corners spread wider ), the wings sit clear of it at +-62; the pad
// is a real keyboard's width on the glass top, toed in to face the eye
const FEED = { id: 'feed', canvas: [ 1536, 800 ], w: 1.4, yaw: 0, elev: - 3, dist: 0.95 };
// the channels and the scope folded in either side of the feed, over the desk ( a shallow arc, as the browser desk's )
export const config = {
	panes: [
		FEED,
		wing( FEED, { id: 'channels', canvas: [ 640, 800 ], w: 0.55, side: - 1, fold: 25, lift: 0.06 } ),
		wing( FEED, { id: 'scope', canvas: [ 640, 800 ], w: 0.55, side: 1, fold: 25, lift: 0.06 } ),
	],
	pad: { canvas: PAD, w: 0.8, reach: 0.74, x: 0, yaw: 0 },
};

export class CommsStation {

	constructor( deck, res ) {

		this.deck = deck;
		this.model = new CommsModel( deck );
		this.panes = { channels: new ChannelPane( this.model, res ), feed: new FeedPane( this.model, res ), scope: new ScopePane( this.model, res ) };
		this.pad = new CommsPad( this.model, res );
		this.active = false;
		this._unsub = onData( ( k ) => { if ( this.active && /^(ev|ac):/.test( String( k ) ) ) this.model.touch(); } );

	}

	// the screens by slot: { channels, feed, scope, pad }
	get screens() { return { ...this.panes, pad: this.pad }; }

	setActive( on ) {

		this.active = !! on;
		for ( const p of Object.values( this.panes ) ) p.setActive( this.active );
		if ( on ) this.model.touch();

	}

	// the cockpit runs each screen's own update( dt ); nothing more to drive here
	update() {}

	// a key from the real keyboard while seated ( the framework has lit the pad's key ): true when taken
	key( e ) { return !! this.model.key( e ); }

}
