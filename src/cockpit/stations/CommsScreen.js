// COMMS: incoming signals. The public GitHub activity of the system the ship is in ( its account ) and of the accounts it follows ( the
// galaxy's follow links: the wormholes out of here, then the home account's follows ), one channel at a time, newest first: pushes and
// their commit lines, releases, issues, pull requests, stars, forks, new repositories. Fetched through data.events: unauthenticated,
// cached, one account at a time.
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
//
// CommsScreen, the old flat 720 x 400 desk monitor, stays as a view of the same model until the crew desks mount the holo panes.

import { CrewScreen, K, H, text, font, fit, ago } from './ui.js';
import { Screen } from '../screens/theme.js';
import { events, limited, onData } from './data.js';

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

	touch() { this.rev ++; for ( const v of this.views ) v.dirty = true; }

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

	// the tuned channel now: { login, ev ( data.events ), list ( band and search applied ), pages, rows ( this page ), status [ text, colour ] }
	view() {

		const login = this.login, ev = events( login ), q = this.query.trim().toLowerCase();
		const list = ev.list.filter( ( e ) => inBand( this.band, e.kind ) && ( ! q || `${ e.repo } ${ e.text } ${ e.by } ${ e.ref }`.toLowerCase().includes( q ) ) );
		const pages = Math.max( 1, Math.ceil( list.length / FEED_ROWS ) );
		this.page = Math.min( this.page, pages - 1 );
		const rows = list.slice( this.page * FEED_ROWS, this.page * FEED_ROWS + FEED_ROWS );
		this.cursor = Math.max( 0, Math.min( this.cursor, rows.length - 1 ) );
		const status = ev.status === 'ok' ? [ `LINK OK · ${ ago( ev.at ) } ago`, '#66e39a' ] : ev.status === 'rate limited' || limited() ? [ 'RATE LIMITED · CACHED', '#ffc163' ] : ev.status === 'error' ? [ 'NO LINK · RETRYING', '#ff8686' ] : [ 'LISTENING…', '#ffc163' ];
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

	refresh() { events( this.login, { refresh: true } ); this.touch(); return { op: 'refresh' }; }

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

// ------------------------------------------------------------------------------------------------ the hologram look ( the browser's )

const HK = {
	field: 'rgba(14,58,84,0.42)', chrome: 'rgba(24,86,120,0.62)', box: 'rgba(40,120,160,0.30)', boxHi: 'rgba(60,160,210,0.42)', on: 'rgba(40,128,170,0.78)',
	rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.6)', row: 'rgba(30,96,130,0.30)', rowHi: 'rgba(60,160,210,0.36)', sel: 'rgba(255,193,99,0.16)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', accent: '#8ff0ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', cyan: '#7fe3ff',
};
const SANS = ( size, w = 400 ) => `${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;
const MONO = ( size, w = 400 ) => font( size, w );

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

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
		ctx.fillStyle = HK.field;
		ctx.fillRect( 0, 0, W, Hh );
		this.body( ctx, W, Hh );
		ctx.strokeStyle = HK.ruleHi; ctx.lineWidth = 2;
		ctx.strokeRect( 1, 1, W - 2, Hh - 2 );
		ctx.fillStyle = HK.accent;
		for ( const [ x, y, sx, sy ] of [ [ 0, 0, 1, 1 ], [ W, 0, - 1, 1 ], [ 0, Hh, 1, - 1 ], [ W, Hh, - 1, - 1 ] ] ) { ctx.fillRect( x, y, sx * 34, sy * 4 ); ctx.fillRect( x, y, sx * 4, sy * 34 ); }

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
		if ( ! v.rows.length ) put( ctx, v.ev.status === 'ok' ? ( m.query ? `nothing on this channel matches “${ m.query }”` : 'no signals on this channel' ) : v.ev.list.length ? 'no signals in this band' : 'awaiting first contact…', W / 2, top + 5 * rh, SANS( 26, 500 ), HK.dim, 'center' );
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
			put( ctx, word.toUpperCase(), x0 + 66, mid + 1, MONO( 13, 600 ), gc, 'left', 'middle' );
			ctx.letterSpacing = '0px';
			const world = here.has( e.name );
			ctx.font = SANS( 24, 600 );
			put( ctx, fit( ctx, e.name, 300 ), x0 + 170, mid + 1, SANS( 24, 600 ), world ? HK.cyan : HK.text, 'left', 'middle' );
			if ( world ) { ctx.fillStyle = HK.cyan; ctx.beginPath(); ctx.arc( x0 + 156, mid, 5, 0, Math.PI * 2 ); ctx.fill(); }
			ctx.font = SANS( 24, 400 );
			put( ctx, fit( ctx, e.text, rw - 170 - 320 - 200 ), x0 + 490, mid + 1, SANS( 24, 400 ), HK.bright, 'left', 'middle' );
			ctx.font = MONO( 15, 400 );
			put( ctx, fit( ctx, e.by || '', 130 ), x0 + rw - 90, mid + 1, MONO( 15, 400 ), HK.dim, 'right', 'middle' );
			put( ctx, ago( e.at ), x0 + rw - 18, mid + 1, MONO( 17, 500 ), HK.text, 'right', 'middle' );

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

			const y = top + i * rh, on = s.login === login, ev = on ? events( s.login ) : events( s.login, { peek: true } ), n = ev.list.length; // only the tuned channel fetches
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

	constructor( model, res ) { super( model, 640, 800, res ); this.hz = 15; this.t = 0; }

	update( dt ) { if ( this.active ) this.t += dt; super.update( dt ); }

	body( ctx, W ) {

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
		put( ctx, `${ word.toUpperCase() } · ${ ago( e.at ) } ago${ e.by ? ' · ' + e.by : '' }`, 64, dy + 92, MONO( 14, 500 ), gc );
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
const QW = [ '1234567890'.split( '' ), 'qwertyuiop'.split( '' ), 'asdfghjkl'.split( '' ), 'zxcvbnm'.split( '' ) ];

export class CommsPad extends Screen {

	constructor( model, res ) {

		super( PAD[ 0 ], PAD[ 1 ], res );
		this.model = model;
		model.views.push( this );
		this.keys = [];
		this.lit = new Map(); // id -> seconds of glow left
		this.hoverId = null;
		const K = ( id, label, x, y, w, h, act, opts = {} ) => this.keys.push( { id, label, x, y, w, h, act, ...opts } );
		const m = model;
		// the tuner: the dial at the left ( its ring taps tune, see _dial ), CH keys under it
		K( 'ch-', 'CH ◀', 24, 318, 124, 56, () => m.step( - 1 ), { code: 'ArrowLeft' } );
		K( 'ch+', 'CH ▶', 160, 318, 124, 56, () => m.step( 1 ), { code: 'ArrowRight' } );
		// the bands: two rows of three
		BANDS.forEach( ( [ id, label ], i ) => K( 'band:' + id, label, 312 + ( i % 3 ) * 104, 26 + Math.floor( i / 3 ) * 66, 96, 56, () => m.setBand( id ), { band: id, size: 15 } ) );
		// cursor and pages
		K( 'up', '▲', 364, 158, 96, 56, () => m.move( - 1 ), { code: 'ArrowUp' } );
		K( 'pgup', 'PG ▲', 312, 158, 48, 56, () => m.turn( - 1 ), { code: 'PageUp', size: 12 } );
		K( 'pgdn', 'PG ▼', 464, 158, 48, 56, () => m.turn( 1 ), { code: 'PageDown', size: 12 } );
		K( 'down', '▼', 364, 220, 96, 56, () => m.move( 1 ), { code: 'ArrowDown' } );
		K( 'scan', '⟳ SCAN', 312, 318, 96, 56, () => m.refresh(), { size: 15 } );
		K( 'lock', 'LOCK', 416, 318, 96, 56, () => m.lock(), { code: 'Enter', size: 16, primary: true } );
		K( 'open', 'OPEN ↗', 520, 318, 96, 56, () => m.open(), { size: 15 } );
		K( 'band+', 'BAND ▶', 520, 158, 96, 56, () => m.stepBand( 1 ), { code: 'Tab', size: 14 } );
		K( 'clr', 'CLEAR', 520, 220, 96, 56, () => m.erase( true ), { code: 'Delete', size: 14 } );
		// the search keyboard: digits, letters and the marks repository names carry
		const x0 = 646, u = 50, g = 5, R = ( r ) => x0 + r * 18;
		QW.forEach( ( row, r ) => row.forEach( ( c, i ) => K( 'k:' + c, c, R( r ) + i * ( u + g ), 26 + r * 66, u, 56, () => m.type( c ), { code: /\d/.test( c ) ? 'Digit' + c : 'Key' + c.toUpperCase(), size: 22 } ) ) );
		K( 'bksp', '⌫', R( 0 ) + 10 * ( u + g ), 26, 1256 - ( R( 0 ) + 10 * ( u + g ) ), 56, () => m.erase(), { code: 'Backspace', size: 22 } );
		K( 'k:_', '_', R( 2 ) + 9 * ( u + g ), 158, u, 56, () => m.type( '_' ), { code: 'Minus', size: 22 } );
		[ [ '-', 'Minus' ], [ '.', 'Period' ], [ '/', 'Slash' ] ].forEach( ( [ c, code ], i ) => K( 'k:' + c, c, R( 3 ) + ( 7 + i ) * ( u + g ), 224, u, 56, () => m.type( c ), { code, size: 22 } ) );
		K( 'space', 'SEARCH', R( 3 ), 290, 7 * ( u + g ) - g, 56, () => m.type( ' ' ), { code: 'Space', size: 13 } );
		K( 'enter', 'ENTER', R( 3 ) + 7 * ( u + g ), 290, 1256 - ( R( 3 ) + 7 * ( u + g ) ), 56, () => m.lock(), { code: 'Enter', size: 15 } );

	}

	// the dial: centre, radius ( the tuner ring )
	get dial() { return { x: 154, y: 162, r: 128 }; }

	light( code ) { for ( const k of this.keys ) if ( k.code === code || k.id === code ) { this.lit.set( k.id, 0.35 ); this.dirty = true; } }

	update( dt ) {

		if ( ! this.lit.size ) return;
		for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
		this.dirty = true;

	}

	_keyAt( x, y ) { for ( const k of this.keys ) if ( x >= k.x - 2 && x <= k.x + k.w + 2 && y >= k.y - 3 && y <= k.y + k.h + 3 ) return k; return null; }

	// the channel slot on the dial's ring under ( x, y ), or -1
	_slotAt( x, y ) {

		const d = this.dial, n = this.model.sources().length, r = Math.hypot( x - d.x, y - d.y );
		if ( ! n || r < d.r * 0.55 || r > d.r + 14 ) return - 1;
		const a = ( Math.atan2( x - d.x, - ( y - d.y ) ) / ( Math.PI * 2 ) + 1 ) % 1; // 0 at the top, clockwise
		return Math.round( a * n ) % n;

	}

	hover( u, v ) {

		const x = u * this.width, y = v * this.height, k = u >= 0 ? this._keyAt( x, y ) : null;
		const s = ! k && u >= 0 ? this._slotAt( x, y ) : - 1, id = k ? k.id : s >= 0 ? 'slot:' + s : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// a tap: always answers, so a tap on the desk never zooms the view
	hit( u, v ) {

		const x = u * this.width, y = v * this.height, k = this._keyAt( x, y );
		this.dirty = true;
		if ( k ) { this.lit.set( k.id, 0.35 ); return { pad: true, ...( k.act() || {} ) }; }
		const s = this._slotAt( x, y );
		if ( s >= 0 ) { this.lit.set( 'slot:' + s, 0.35 ); return { pad: true, ...this.model.tune( this.model.sources()[ s ].login ) }; }
		return { pad: true };

	}

	key( e ) { return this.model.key( e ); }

	paint( ctx ) {

		const W = this.width, Hh = this.height, m = this.model;
		ctx.fillStyle = 'rgba(20,80,110,0.16)'; ctx.fillRect( 0, 0, W, Hh );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)'; ctx.lineWidth = 2; ctx.strokeRect( 8, 8, W - 16, Hh - 16 );
		ctx.strokeStyle = 'rgba(120,220,255,0.25)'; ctx.beginPath(); ctx.moveTo( 296, 20 ); ctx.lineTo( 296, Hh - 20 ); ctx.moveTo( 632, 20 ); ctx.lineTo( 632, Hh - 20 ); ctx.stroke();

		// the dial: a ring of channel slots, the tuned one lit, a needle at it
		const d = this.dial, src = m.sources(), n = src.length, on = Math.max( 0, src.findIndex( ( s ) => s.login === m.login ) );
		ctx.strokeStyle = 'rgba(110,205,245,0.55)'; ctx.lineWidth = 2;
		ctx.beginPath(); ctx.arc( d.x, d.y, d.r, 0, Math.PI * 2 ); ctx.stroke();
		ctx.beginPath(); ctx.arc( d.x, d.y, d.r * 0.55, 0, Math.PI * 2 ); ctx.stroke();
		for ( let i = 0; i < 60; i ++ ) { const a = i / 60 * Math.PI * 2, r0 = d.r - ( i % 5 ? 6 : 12 ); ctx.beginPath(); ctx.moveTo( d.x + Math.sin( a ) * r0, d.y - Math.cos( a ) * r0 ); ctx.lineTo( d.x + Math.sin( a ) * d.r, d.y - Math.cos( a ) * d.r ); ctx.strokeStyle = 'rgba(110,205,245,0.35)'; ctx.lineWidth = 1.5; ctx.stroke(); }
		src.forEach( ( s, i ) => {

			const a = i / n * Math.PI * 2, r = d.r * 0.78, x = d.x + Math.sin( a ) * r, y = d.y - Math.cos( a ) * r;
			const sel = i === on, hov = this.hoverId === 'slot:' + i, glow = ( this.lit.get( 'slot:' + i ) || 0 ) / 0.35;
			ctx.fillStyle = sel ? 'rgba(255,193,99,0.55)' : `rgba(60,170,220,${ 0.25 + ( hov ? 0.25 : 0 ) + glow * 0.5 })`;
			ctx.beginPath(); ctx.arc( x, y, 15, 0, Math.PI * 2 ); ctx.fill();
			ctx.strokeStyle = sel ? '#ffc163' : 'rgba(160,235,255,0.8)'; ctx.lineWidth = 2; ctx.stroke();
			put( ctx, String( i + 1 ), x, y + 1, MONO( 13, 600 ), sel ? '#fff4dc' : '#bdeeff', 'center', 'middle' );

		} );
		if ( n ) {

			const a = on / n * Math.PI * 2;
			ctx.strokeStyle = '#ffc163'; ctx.lineWidth = 3;
			ctx.beginPath(); ctx.moveTo( d.x + Math.sin( a ) * d.r * 0.55, d.y - Math.cos( a ) * d.r * 0.55 ); ctx.lineTo( d.x + Math.sin( a ) * d.r * 0.68, d.y - Math.cos( a ) * d.r * 0.68 ); ctx.stroke();

		}

		put( ctx, n ? `CH ${ String( on + 1 ).padStart( 2, '0' ) }` : 'NO CH', d.x, d.y - 6, MONO( 20, 600 ), '#ffc163', 'center', 'middle' );
		ctx.font = SANS( 15, 500 );
		put( ctx, fit( ctx, m.login || '—', d.r ), d.x, d.y + 20, SANS( 15, 500 ), '#bdeeff', 'center', 'middle' );
		put( ctx, 'TUNER', 24, 30, MONO( 12, 600 ), 'rgba(160,220,240,0.75)' );

		// the keys
		for ( const k of this.keys ) {

			const glow = ( this.lit.get( k.id ) || 0 ) / 0.35, hov = this.hoverId === k.id, set = k.band && k.band === m.band;
			ctx.fillStyle = set ? `rgba(255,193,99,${ 0.28 + 0.4 * glow })` : `rgba(${ 40 + 180 * glow },${ 140 + 110 * glow },${ 190 + 65 * glow },${ 0.12 + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( k.primary ? 0.08 : 0 ) })`;
			rr( ctx, k.x, k.y, k.w, k.h, 9 ); ctx.fill();
			ctx.strokeStyle = set ? '#ffc163' : glow > 0 ? 'rgba(200,250,255,0.95)' : hov ? 'rgba(160,235,255,0.8)' : k.primary ? 'rgba(255,193,99,0.7)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = 2; ctx.stroke();
			put( ctx, k.label, k.x + k.w / 2, k.y + k.h / 2 + 2, MONO( k.size || 17, 500 ), glow > 0 ? '#ffffff' : set ? '#fff4dc' : '#bdeeff', 'center', 'middle' );

		}

		put( ctx, 'BAND', 312, 20, MONO( 12, 600 ), 'rgba(160,220,240,0.75)' );
		put( ctx, 'SEARCH', 650, 20, MONO( 12, 600 ), 'rgba(160,220,240,0.75)' );
		if ( m.query ) { ctx.font = MONO( 15, 500 ); put( ctx, fit( ctx, '⌕ ' + m.query, 380 ), W - 30, 20, MONO( 15, 500 ), '#ffc163', 'right' ); }

	}

}

// ------------------------------------------------------------------------------------------------ the station

// the desk's arrangement for the crew desk framework ( Stations.js ): degrees and metres from the seated eye, yaw + to the operator's
// right. The feed spans about +-34 degrees from the chair, the wings ( +-17.5 each ) sit clear of it at +-56, toed in to face the eye
export const config = {
	panes: [
		{ id: 'channels', canvas: [ 640, 800 ], w: 0.6, yaw: - 56, elev: - 8, dist: 0.95 },
		{ id: 'feed', canvas: [ 1536, 800 ], w: 1.3, yaw: 0, elev: - 8, dist: 0.95 },
		{ id: 'scope', canvas: [ 640, 800 ], w: 0.6, yaw: 56, elev: - 8, dist: 0.95 },
	],
	pad: { canvas: PAD, w: 0.62, reach: 0.72, x: 0, yaw: 0 },
};

export class CommsStation {

	constructor( deck, res ) {

		this.deck = deck;
		this.model = new CommsModel( deck );
		this.panes = { channels: new ChannelPane( this.model, res ), feed: new FeedPane( this.model, res ), scope: new ScopePane( this.model, res ) };
		this.pad = new CommsPad( this.model, res );
		this.active = false;
		this._unsub = onData( ( k ) => { if ( this.active && String( k ).startsWith( 'ev:' ) ) this.model.touch(); } );

	}

	// the screens by slot: { channels, feed, scope, pad }
	get screens() { return { ...this.panes, pad: this.pad }; }

	setActive( on ) {

		this.active = !! on;
		for ( const p of Object.values( this.panes ) ) p.setActive( this.active );
		if ( on ) this.model.touch();

	}

	update( dt ) { if ( ! this.active ) return; for ( const p of Object.values( this.panes ) ) p.update( dt ); this.pad.update( dt ); }

	// a key from the real keyboard while seated ( the framework has lit the pad's key ): true when taken
	key( e ) { return !! this.model.key( e ); }

}

// ------------------------------------------------------------------------------------------------ the old flat monitor, same model

const ROWS = 13, ROW_H = 22, LIST_Y = 76;

export class CommsScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'COMMS', 3 );
		this.model = new CommsModel( deck );
		this.model.views.push( this );
		BANDS.forEach( ( [ id, label ], i ) => this.btn( 'tab:' + id, 212 + i * 70, 38, 64, 22, label, { size: 9 } ) );
		this.btn( 'prev', 212, H - 30, 40, 22, '◀', { size: 10 } );
		this.btn( 'next', 256, H - 30, 40, 22, '▶', { size: 10 } );
		this.btn( 'refresh', 630, 38, 80, 22, 'REFRESH', { size: 9 } );

	}

	get tab() { return this.model.band; }
	set tab( v ) { this.model.band = v; }
	sources() { return this.model.sources(); }
	get login() { return this.model.login; }

	body( ctx ) {

		const m = this.model, login = m.login, ev = events( login ), list = ev.list.filter( ( e ) => inBand( m.band, e.kind ) );
		const st = m.view().status;
		this.header( ctx, `signals · ${ login || 'no system' }`, st );
		for ( const [ id ] of BANDS ) this.button( 'tab:' + id ).on = m.band === id;
		this.frame( ctx, 10, 38, 192, H - 48, 'CHANNELS', '' );
		m.sources().forEach( ( s, i ) => {

			const y = 56 + i * 26;
			this.row( 'src:' + s.login, 12, y, 188, 24, s );
			const on = s.login === login;
			ctx.fillStyle = on ? K.amber : K.track;
			ctx.fillRect( 20, y + 8, 6, 6 );
			ctx.font = font( 10, on ? 600 : 400 );
			text( ctx, fit( ctx, s.login, 160 ), 34, y + 12, { size: 10, color: on ? K.bright : K.text, weight: on ? 600 : 400 } );
			text( ctx, s.why, 34, y + 21, { size: 7, color: K.dim, ls: 0.6 } );

		} );
		const pages = Math.max( 1, Math.ceil( list.length / ROWS ) );
		this.page = Math.min( this.page || 0, pages - 1 );
		ctx.fillStyle = K.panel;
		ctx.fillRect( 210, 66, 500, ROWS * ROW_H + 8 );
		if ( ! list.length ) text( ctx, ev.status === 'ok' ? 'no signals on this channel' : ev.list.length ? 'no signals of this kind' : 'awaiting first contact…', 460, 200, { size: 11, color: K.dim, align: 'center' } );
		list.slice( this.page * ROWS, this.page * ROWS + ROWS ).forEach( ( e, i ) => {

			const y = LIST_Y + i * ROW_H;
			this.row( 'ev:' + e.repo + ':' + e.at + ':' + i, 212, y - 4, 496, ROW_H - 1, e );
			if ( m.sel === e ) { ctx.fillStyle = K.amber; ctx.fillRect( 212, y - 4, 2, ROW_H - 1 ); }
			const [ g, gc ] = kindOf( e.kind );
			text( ctx, g, 224, y + 11, { size: 12, color: gc, align: 'center', weight: 600 } );
			ctx.font = font( 10, 500 );
			text( ctx, fit( ctx, e.name, 120 ), 238, y + 11, { size: 10, color: m.worldOf( e ) ? K.cyan : K.text, weight: 500 } );
			ctx.font = font( 10 );
			text( ctx, fit( ctx, e.text, 290 ), 366, y + 11, { size: 10, color: K.bright } );
			text( ctx, ago( e.at ), 702, y + 11, { size: 9, color: K.dim, align: 'right' } );

		} );
		text( ctx, `${ list.length } signal${ list.length === 1 ? '' : 's' } · page ${ this.page + 1 }/${ pages }`, 304, H - 14, { size: 9, color: K.dim } );
		this.button( 'prev' ).disabled = this.page <= 0;
		this.button( 'next' ).disabled = this.page >= pages - 1;

	}

	press( b ) {

		if ( b.id.startsWith( 'tab:' ) ) { this.page = 0; return this.model.setBand( b.id.slice( 4 ) ); }
		if ( b.id === 'prev' ) { this.page = Math.max( 0, this.page - 1 ); return { op: 'page' }; }
		if ( b.id === 'next' ) { this.page ++; return { op: 'page' }; }
		if ( b.id === 'refresh' ) return this.model.refresh();
		return null;

	}

	pick( r ) {

		if ( r.id.startsWith( 'src:' ) ) { this.page = 0; return this.model.tune( r.data.login ); }
		return this.model.pick( r.data );

	}

}
