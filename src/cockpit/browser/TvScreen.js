import { Screen, fit } from '../screens/theme.js';
import { SANS, MONO, rr } from '../holo/style.js';
import { LOUNGE_SCREEN } from '../layout.js';
import { BLOCK_TEXT_YOUTUBE } from './relay.js';
import { linkCard } from './linkCard.js';

// The crew lounge's film screen: the Quantum Link's YouTube session ( RelayClient with site 'youtube' ) on an ordinary wall screen.
// Unlike the bridge's holo browser ( BrowserScreen ) it is a lit panel, not a hologram: the relay's frames are drawn in their own
// colours over the whole picture area, with a slim control strip under them ( back, forward, reload, YouTube's home, a search box,
// play / pause, the film's time, full screen and the ship's sound ). No logos or brand artwork.
//
// The link is held by LoungeScreen ( active in the lounge, standby out of it, let go a while after leaving ) and comes back by itself
// after any end or drop. There is always a picture: the last frame dimmed under a strip while it comes back, a standby card before
// the first.
//
// Input arrives as ( u, v ) hits and hovers from the cockpit's picking ( on foot or seated: every click acts here, the screen never
// zooms ), wheel steps, and keys ( key(): the real keyboard while seated on the sofa ). Typing goes to the page unless the search box
// has the focus; Enter there searches YouTube. A film fills the screen as it starts ( YouTube's own full screen, once per film:
// leave it and it stays left ).

const L = LOUNGE_SCREEN;
const [ W, H ] = L.canvas, BOT = H - L.strip, HOME = 'https://www.youtube.com/';
// the first page: films to pick from ( YouTube's home is empty for a visitor it does not know: "Try searching to get started" )
export const START = 'https://www.youtube.com/results?search_query=space+4k';
// a watch page's film id, or null
const filmId = ( u ) => { const m = /^https:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([\w-]{6,20})/.exec( u || '' ); return m ? m[ 1 ] : null; };
// what was typed as an address to open with: a YouTube address as it is, words as a YouTube search ( as the relay reads them )
const typedUrl = ( s ) => /^https?:\/\//i.test( s ) ? s : /^[^\s/]+\.[a-z]{2,}(?:[/:?#]|$)/i.test( s ) ? 'https://' + s : 'https://www.youtube.com/results?' + new URLSearchParams( { search_query: s } );
const FULL_WAIT = 4000; // ms a full screen press is assumed done before a report confirms it ( the relay reports every 2 s )
const RELOAD_WAIT = 8000; // ms a reload's reports are set aside at most, when the page never says it loaded
const MAX_TEXT = 200; // the search box's length, in characters ( code points: an emoji is never cut in half )
// the code units of the character before or at a caret ( a surrogate pair is two )
const before = ( t, i ) => i >= 2 && /[\udc00-\udfff]/.test( t[ i - 1 ] ) && /[\ud800-\udbff]/.test( t[ i - 2 ] ) ? 2 : i >= 1 ? 1 : 0;
const at = ( t, i ) => i + 1 < t.length && /[\ud800-\udbff]/.test( t[ i ] ) && /[\udc00-\udfff]/.test( t[ i + 1 ] ) ? 2 : i < t.length ? 1 : 0;
// the first n characters ( code points ), without walking the rest of a long paste
const cut = ( t, n ) => { let i = 0, c = 0; for ( const ch of t ) { if ( c ++ === n ) break; i += ch.length; } return t.slice( 0, i ); };
const F_WAIT = 2000; // ms an Esc after a forwarded f goes to the page, until a fresh report says what the f did
const C = {
	ground: '#030405', strip: '#0c0e11', box: 'rgba(255,255,255,0.07)', boxHi: 'rgba(255,255,255,0.18)', on: 'rgba(255,255,255,0.13)',
	rule: 'rgba(255,255,255,0.16)', text: '#e9ebee', dim: '#8d939c', faint: '#5a6068', accent: '#ff4e45', amber: '#ffb54a', focus: '#7fb8ff',
};

export class TvScreen extends Screen {

	constructor( relay, res = 1 ) {

		super( W, H, res );
		this.relay = relay;
		relay.onChange = ( what ) => this._relayChanged( what );
		this.direct = true; // every click acts on the page: on foot or seated, the screen never zooms
		this.uploadEvery = 1 / 30; // s between uploads: the film's own rate ( the relay sends at most 24 a second ), not the dashboards' 15
		this.search = { focus: false, text: '', caret: 0, all: false };
		this.lastUrl = START; // the page a new session opens on ( kept across links: LoungeScreen resumes there )
		this.autoFull = true; // a film fills the screen as it starts
		this._fullFor = null; // the film sent to full screen on this page ( once per film and page: a reload, or a new link, may again )
		this._leftFor = null; // the film whose full screen was left by hand ( it stays left, across links too )
		this._pendFull = null; // { full, at }: a full screen press not yet confirmed by the relay's report
		this._pageUrl = null; // the page the full screen state above belongs to
		this._wasFull = false; // the last report's full screen
		this._reload = null; // { at, loading, done, media }: a reload under way; its reports are set aside until the page has loaded again
		this.lastFilm = null; // { url, time }: the film last reported on a watch page, so a new link picks it up where it was
		this.hoverKey = null;
		this.hoverAt = null;
		this.hits = [];
		this.t = 0;
		this.blink = 0;
		this.away = false; // nobody in the lounge: no animation, just the pictures as they come
		this._retryS = - 1;
		this._clock = '';
		if ( typeof document !== 'undefined' && document.fonts ) document.fonts.load( SANS( 18 ) ).then( () => { this.dirty = true; } ).catch( () => {} );

	}

	// what the picture area shows: 'page', 'dim' ( the last picture while the link comes back ), 'standby' ( no picture yet ) or 'card'
	get view() {

		const R = this.relay;
		if ( R.live && R.frame && ! R.stale ) return 'page';
		if ( ! R.available || R.fails >= 3 ) return 'card';
		return R.frame ? 'dim' : 'standby';

	}

	get canEnable() { const R = this.relay; return R.available && ! R.open; }

	enable() { const R = this.relay; if ( R.available && ! R.open && R.keep ) R.retryNow(); this.dirty = true; }

	_relayChanged( what ) {

		const R = this.relay;
		if ( what === 'state' && R.state === 'connecting' ) { this._pageUrl = null; this._pendFull = null; }
		if ( what === 'page' && R.live && R.page.url && /^https:\/\/(www\.)?youtube\.com\//.test( R.page.url ) ) {

			// a new page ( another film, a reload such as YouTube's &themeRefresh, a new link ): its film may fill the screen again
			if ( R.page.url !== this._pageUrl ) { this._pageUrl = R.page.url; this._fullFor = null; this._pendFull = null; this._wasFull = false; }
			this.lastUrl = R.page.url;
			// a reload keeps the address: its film's state starts over once the page has loaded again and a fresh report comes
			const rl = this._reload;
			if ( rl ) {

				// every report until the page has loaded again is the old one's; the first after that is fresh
				// the deadline ends the wait whatever the loading flag says ( a load that is never reported finished )
				if ( Date.now() - rl.at > RELOAD_WAIT ) this._reload = null;
				else {

					if ( R.page.loading ) rl.loading = true;
					if ( rl.done ) { if ( R.media !== rl.media ) this._reload = null; }
					else { rl.media = R.media; if ( ! R.page.loading && rl.loading ) rl.done = true; }

				}
				if ( this._reload ) return void ( this.dirty = true );

			}
			const m = R.media, id = filmId( R.page.url );
			if ( m ) {

				this.lastFilm = { url: R.page.url, time: m.time };
				const p = this._pendFull;
				if ( p && ( m.full === p.full || Date.now() - p.at > FULL_WAIT ) ) this._pendFull = null; // confirmed, or it never took
				// a report while a press is pending is from before it: nothing is learned from it
				if ( ! this._pendFull ) {

					// left on the page itself ( YouTube's own button ): that film stays left; back in by hand: it may be restored again
					if ( id && this._wasFull && ! m.full ) this._leftFor = id;
					if ( id && m.full && this._leftFor === id ) this._leftFor = null;
					this._wasFull = !! m.full;

				}

			}
			this._autoFull();

		}
		if ( what === 'frame' && this.view === this._viewPainted ) { this._markPart( [ 0, 0, W, BOT ] ); return; } // a new picture
		this.dirty = true;

	}

	// ---------------------------------------------------------------------------------------------------- navigation

	// the page a new link opens on: the last one shown, and for a film the moment it had reached ( YouTube's t parameter )
	firstUrl() {

		const u = this.lastUrl || START, f = this.lastFilm;
		if ( ! f || f.url !== u ) return u;
		// the moment last reported replaces any t the address had ( one near the start: none, the film starts at 0 )
		try { const x = new URL( u ); if ( f.time > 5 ) x.searchParams.set( 't', Math.floor( f.time ) + 's' ); else x.searchParams.delete( 't' ); return x.href; } catch { return u; }

	}

	navigate( text ) {

		this.search.focus = false;
		const s = String( text ).trim();
		// with no session open ( between attempts ) the next one opens there instead of the last page
		if ( s && ! this.relay.nav( s ) && ! this.relay.open ) { this.lastUrl = typedUrl( s ); this.lastFilm = null; }
		if ( ! this.relay.open && this.canEnable ) this.enable();
		this.dirty = true;

	}

	back() { this.relay.back(); }
	forward() { this.relay.forward(); }
	reload() {

		const R = this.relay;
		if ( R.live ) { this._reload = { at: Date.now(), loading: false, media: R.media }; this._fullFor = null; this._pendFull = null; this._wasFull = false; }
		if ( R.open ) R.reload(); else this.enable();

	}
	home() { this.navigate( HOME ); }

	// the player's own controls: through the relay's media command where it has one ( straight at the player, whatever has the page's
	// focus ), else YouTube's keys sent as presses ( k plays and pauses, f fills the viewport with the film and leaves it )
	_player( act, key, code ) { if ( ! this.relay.mediaCmd( act ) ) this.relay.key( { key, code } ); this.dirty = true; }
	playPause() { this._player( 'toggle', 'k', 'KeyK' ); }
	// full screen as last reported, or as pressed until a report confirms it ( FULL_WAIT )
	get full() {

		const R = this.relay, m = R.media, p = this._pendFull;
		if ( ! ( R.live && m ) ) return false;
		if ( p && Date.now() - p.at < FULL_WAIT ) return p.full;
		return !! m.full;

	}
	// into full screen or out of it ( byHand: the visitor's choice, remembered for the film when it leaves full screen )
	fullScreen( byHand = true ) {

		const to = ! this.full, id = filmId( this.relay.page.url );
		this._player( to ? 'full' : 'unfull', 'f', 'KeyF' );
		this._pendFull = { full: to, at: Date.now() };
		if ( id ) { this._fullFor = id; if ( byHand ) this._leftFor = to ? null : id; }

	}

	// a film that starts playing fills the screen, once per film ( one already full, or left by hand, stays as it is )
	_autoFull() {

		const R = this.relay, m = R.media, id = filmId( R.page.url );
		if ( ! this.autoFull || ! R.live || ! m || ! id || id === this._fullFor || id === this._leftFor || this._pendFull ) return;
		if ( m.full ) { this._fullFor = id; return; }
		if ( m.paused || ! ( m.time > 0.3 ) ) return;
		this.fullScreen( false );

	}

	// viewport px of a canvas point in the picture, or null
	_liveAt( x, y ) {

		const r = this.relay;
		if ( y < 0 || y > BOT || ! r.w ) return null;
		return [ Math.round( x / W * r.w ), Math.round( y / BOT * r.h ) ];

	}

	// a repaint of the picture only ( dirtyRect ): any other repaint asked for meanwhile makes it whole again
	_markPart( rect ) {

		if ( this.dirty && ! this._part ) return;
		this._sweeping = true; this.dirty = true; this._sweeping = false;
		this._part = rect;

	}

	get dirty() { return this._dirty; }
	set dirty( v ) { this._dirty = v; if ( v && ! this._sweeping ) this._part = null; }

	// ---------------------------------------------------------------------------------------------------- input

	focusSearch() {

		const s = this.search;
		s.focus = true; s.text = ''; s.caret = 0; s.all = false;
		this.blink = 0;
		this.dirty = true;

	}

	// an Esc within F_WAIT of a forwarded f, with no fresh report since: the f may have filled the screen ( or gone into YouTube's
	// own search field ), so the Esc goes to the page, which leaves full screen or takes focus off that field, instead of standing up
	escToPage() {

		const f = this._fSent;
		this._fSent = null;
		return !! ( f && this.relay.live && Date.now() - f.at < F_WAIT && this.relay.media === f.media );

	}

	// a key from the real keyboard ( seated ): { key, code, ctrl, meta, alt, shift }. Returns true when it was used
	key( e ) {

		const s = this.search, k = e.key, mod = e.ctrl || e.meta;
		this.blink = 0;
		this.dirty = true;
		if ( mod && ( k === 'l' || k === 'L' || k === 'k' || k === 'K' ) ) { this.focusSearch(); return true; }
		if ( mod && ( k === 'm' || k === 'M' ) ) { if ( this.onSound ) this.onSound(); return true; } // the ship's sound
		if ( e.alt && k === 'ArrowLeft' ) { this.back(); return true; }
		if ( e.alt && k === 'ArrowRight' ) { this.forward(); return true; }
		if ( mod && ( k === 'r' || k === 'R' ) ) { this.reload(); return true; }
		if ( ! s.focus ) {

			// every key goes as pressed ( case and Shift kept ): the page decides what it does, so nothing is predicted from it ( an f
			// may fill the screen, or go into YouTube's own search field )
			if ( this.relay.live ) {

				// an f may have filled the screen: an Esc soon after it goes to the page too ( see escToPage )
				if ( ( k === 'f' || k === 'F' ) && ! mod && ! e.alt ) this._fSent = { at: Date.now(), media: this.relay.media };
				this.relay.key( e ); // the page has the keys ( YouTube's: k, space, f, j, l ... )
				return true;

			}
			if ( k === 'Enter' && this.canEnable ) { this.enable(); return true; }
			if ( k.length === 1 && ! mod ) { this.focusSearch(); } else return false;

		}

		if ( k === 'Enter' ) { const t = s.text.trim(); if ( t ) this.navigate( t ); else s.focus = false; return true; }
		if ( k === 'Escape' ) { s.focus = false; return true; }
		if ( mod && ( k === 'a' || k === 'A' ) ) { s.all = true; return true; }
		if ( mod ) return false; // the clipboard: the App's paste listener
		if ( k === 'Backspace' || k === 'Delete' ) {

			if ( s.all ) { s.text = ''; s.caret = 0; s.all = false; return true; }
			// a whole character, never half a surrogate pair
			if ( k === 'Backspace' && s.caret > 0 ) { const n = before( s.text, s.caret ); s.text = s.text.slice( 0, s.caret - n ) + s.text.slice( s.caret ); s.caret -= n; }
			if ( k === 'Delete' ) s.text = s.text.slice( 0, s.caret ) + s.text.slice( s.caret + at( s.text, s.caret ) );
			return true;

		}
		if ( k === 'ArrowLeft' ) { s.caret = s.all ? 0 : s.caret - before( s.text, s.caret ); s.all = false; return true; }
		if ( k === 'ArrowRight' ) { s.caret = s.all ? s.text.length : s.caret + at( s.text, s.caret ); s.all = false; return true; }
		if ( k === 'Home' ) { s.caret = 0; s.all = false; return true; }
		if ( k === 'End' ) { s.caret = s.text.length; s.all = false; return true; }
		if ( k.length === 1 ) { this.insert( k ); return true; }
		return false;

	}

	// a paste: into the search box when it has the focus, else to the page
	paste( t ) {

		if ( this.relay.live && ! this.search.focus ) { this.relay.text( t ); return; }
		this.insert( String( t ).split( '\n' )[ 0 ] );

	}

	insert( t ) {

		const s = this.search;
		t = cut( String( t ).replace( /[\u0000-\u001f\u007f]/g, '' ), MAX_TEXT );
		if ( ! t ) return;
		if ( ! s.focus ) this.focusSearch();
		if ( s.all ) { s.text = ''; s.caret = 0; s.all = false; }
		// at most MAX_TEXT characters: what goes past the end is cut by whole characters
		const head = cut( s.text.slice( 0, s.caret ) + t, MAX_TEXT );
		s.text = cut( head + s.text.slice( s.caret ), MAX_TEXT );
		s.caret = head.length;
		this.dirty = true;

	}

	// a wheel step at ( u, v ) on the screen ( the cockpit's pick for this event ), or where the pointer last hovered
	wheel( dy, u, v ) {

		if ( u !== undefined && v !== undefined ) this.hover( u, v );
		const p = this.hoverAt && this._liveAt( this.hoverAt[ 0 ], this.hoverAt[ 1 ] );
		if ( p ) this.relay.wheel( p[ 0 ], p[ 1 ], dy );

	}

	_findHit( x, y ) {

		for ( const h of this.hits ) if ( x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h ) return h;
		return null;

	}

	hover( u, v ) {

		const at = u >= 0 && v >= 0 ? [ u * W, v * H ] : null;
		const h = at ? this._findHit( at[ 0 ], at[ 1 ] ) : null;
		const key = h ? h.key : null;
		if ( key !== this.hoverKey ) { this.hoverKey = key; this.dirty = true; }
		this.hoverAt = at;
		if ( at && ! h ) { const p = this._liveAt( at[ 0 ], at[ 1 ] ); if ( p ) this.relay.move( p[ 0 ], p[ 1 ] ); }

	}

	// a click: performed here, always ( { web: true }: the cockpit neither zooms nor passes it on )
	hit( u, v ) {

		const x = u * W, y = v * H, h = this._findHit( x, y );
		this.dirty = true;
		if ( h ) { if ( h.fn ) h.fn(); return { web: true }; }
		this.search.focus = false;
		const p = this._liveAt( x, y );
		if ( p && this.relay.live ) this.relay.click( p[ 0 ], p[ 1 ] );
		else if ( this.canEnable ) this.enable();
		return { web: true };

	}

	// the film's time now: the relay's last report, run on by the clock while it plays
	get mediaTime() {

		const m = this.relay.media;
		if ( ! m ) return null;
		const run = m.paused ? 0 : ( Date.now() - m.at ) / 1000;
		return Math.min( m.duration || Infinity, m.time + run );

	}

	update( dt ) {

		this.t += dt;
		const b0 = Math.floor( this.blink * 2 );
		this.blink += dt;
		if ( this.search.focus && Math.floor( this.blink * 2 ) !== b0 ) this.dirty = true;
		const R = this.relay;
		// a refusal's note in the strip lasts 5 s: repaint when it goes, even on a still page
		const bl = !! ( R.blocked && Date.now() - R.blocked.at < 5000 );
		if ( bl !== this._blShown ) { this._blShown = bl; this.dirty = true; }
		if ( this.away ) return;
		// the film's clock, once a second ( a repaint of the strip with the next picture, or alone when the picture is still )
		const t = this.mediaTime, clock = t === null ? '' : clockText( t ) + ( R.media.duration ? ' / ' + clockText( R.media.duration ) : '' );
		if ( clock !== this._clock ) { this._clock = clock; this.dirty = true; }
		const rs = R.keep && ! R.open ? Math.ceil( R.retryIn ) : - 1;
		if ( rs !== this._retryS ) { this._retryS = rs; this.dirty = true; }

	}

	// ---------------------------------------------------------------------------------------------------- painting

	paint( ctx ) {

		this.dirtyRect = this._part || null;
		this._part = null;
		this.hits = [];
		this._viewPainted = this.view;
		this._paintPicture( ctx );
		this._paintStrip( ctx );

	}

	_paintPicture( ctx ) {

		const R = this.relay, v = this.view;
		ctx.fillStyle = C.ground;
		ctx.fillRect( 0, 0, W, BOT );
		if ( R.frame && ( v === 'page' || v === 'dim' ) ) {

			ctx.drawImage( R.frame, 0, 0, W, BOT );
			if ( v === 'dim' ) { ctx.fillStyle = 'rgba(3,4,5,0.6)'; ctx.fillRect( 0, 0, W, BOT ); }

		}
		if ( v === 'page' ) return;
		const [ head, sub ] = this._words();
		if ( v === 'dim' ) {

			const w = 640, h = 46, x = ( W - w ) / 2, y = 18;
			ctx.fillStyle = 'rgba(12,14,17,0.85)'; rr( ctx, x, y, w, h, h / 2 ); ctx.fill();
			ctx.strokeStyle = C.rule; ctx.lineWidth = 1.5; ctx.stroke();
			ctx.font = SANS( 19, 600 ); ctx.fillStyle = C.text; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
			ctx.fillText( fit( ctx, head + ( sub ? ' · ' + sub : '' ), w - 40 ), W / 2, y + h / 2 + 1 );
			ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
			return;

		}
		// standby and the card: the words in the middle of a dark screen, and Try again when the link is down
		const cy = BOT / 2;
		ctx.textAlign = 'center';
		ctx.fillStyle = C.accent; ctx.beginPath(); ctx.moveTo( W / 2 - 20, cy - 96 ); ctx.lineTo( W / 2 + 24, cy - 72 ); ctx.lineTo( W / 2 - 20, cy - 48 ); ctx.closePath(); ctx.fill();
		ctx.font = SANS( 38, 600 ); ctx.fillStyle = C.text; ctx.fillText( head, W / 2, cy + 8 );
		ctx.font = SANS( 21 ); ctx.fillStyle = C.dim; ctx.fillText( fit( ctx, sub, W - 200 ), W / 2, cy + 50 );
		ctx.textAlign = 'left';
		if ( v === 'card' && this.canEnable ) this._button( ctx, W / 2 - 110, cy + 84, 220, 52, 'Try again', () => this.enable(), { size: 21, key: 'enable' } );

	}

	// the screen's words for the link's state: [ head, sub ]
	_words() {

		const R = this.relay, retry = R.keep && ! R.open && R.available ? `retrying in ${ Math.max( 1, Math.ceil( R.retryIn ) ) } s` : '';
		if ( ! R.available ) return [ 'Screen off', 'The ship\'s relay is not reachable from here' ];
		if ( R.state === 'queued' ) return [ 'Waiting for the relay', R.queue ? `number ${ R.queue.position } of ${ R.queue.of } in line` : 'in line' ];
		if ( R.state === 'connecting' ) return [ 'Tuning in', 'YouTube through the ship\'s relay' ];
		if ( R.fails >= 3 || R.state === 'busy' || R.state === 'rate' || R.state === 'offline' ) { const [ h, s ] = linkCard( R ); return [ h.replace( 'Quantum Link', 'Screen link' ), [ s, retry ].filter( Boolean ).join( ' · ' ) ]; }
		if ( R.frame ) return [ 'Reconnecting', retry ];
		return [ 'YouTube', retry || 'through the ship\'s relay' ];

	}

	// a button: a drawn icon ( icon() ), a label, or both side by side
	_button( ctx, x, y, w, h, label, fn, { size = 20, on = false, dim = false, key, icon: ic = null } = {} ) {

		key = key || 'b:' + label;
		const hov = this.hoverKey === key && !! fn;
		ctx.fillStyle = hov ? C.boxHi : on ? C.on : C.box;
		rr( ctx, x, y, w, h, 7 ); ctx.fill();
		const col = dim ? C.faint : C.text, cy = y + h / 2;
		ctx.font = SANS( size, 600 );
		const tw = label ? ctx.measureText( label ).width : 0, iw = ic ? h * 0.5 : 0, gap = ic && label ? 9 : 0;
		const x0 = x + ( w - iw - gap - tw ) / 2;
		if ( ic ) icon( ctx, ic, x0 + iw / 2, cy, iw, col );
		if ( label ) { ctx.fillStyle = col; ctx.textBaseline = 'middle'; ctx.fillText( label, x0 + iw + gap, cy + 1 ); ctx.textBaseline = 'alphabetic'; }
		if ( fn ) this.hits.push( { x, y, w, h, fn, key } );

	}

	_paintStrip( ctx ) {

		const R = this.relay, y = BOT + 7, h = L.strip - 14, live = R.live;
		ctx.fillStyle = C.strip;
		ctx.fillRect( 0, BOT, W, H - BOT );
		ctx.fillStyle = C.rule; ctx.fillRect( 0, BOT, W, 1 );
		const canBack = live && R.page.canGoBack, canFwd = live && R.page.canGoForward;
		let x = 10;
		this._button( ctx, x, y, 42, h, '', canBack ? () => this.back() : null, { icon: 'back', dim: ! canBack, key: 'back' } ); x += 48;
		this._button( ctx, x, y, 42, h, '', canFwd ? () => this.forward() : null, { icon: 'fwd', dim: ! canFwd, key: 'fwd' } ); x += 48;
		this._button( ctx, x, y, 42, h, '', () => this.reload(), { icon: 'reload', key: 'reload' } ); x += 48;
		this._button( ctx, x, y, 42, h, '', () => this.home(), { icon: 'home', key: 'home' } ); x += 54;
		// the search box: YouTube's own search, typed on the real keyboard while seated ( Ctrl L ); on foot the page's box works by click
		const s = this.search, sw = 380, key = 'search';
		ctx.fillStyle = s.focus ? 'rgba(127,184,255,0.16)' : this.hoverKey === key ? C.boxHi : C.box;
		rr( ctx, x, y, sw, h, h / 2 ); ctx.fill();
		ctx.strokeStyle = s.focus ? C.focus : C.rule; ctx.lineWidth = s.focus ? 2 : 1; ctx.stroke();
		ctx.font = SANS( 18 ); ctx.textBaseline = 'middle';
		const tx = x + 18, ty = y + h / 2 + 1, maxw = sw - 36;
		if ( s.focus ) {

			let shown = s.text, off = 0;
			while ( ctx.measureText( shown.slice( 0, s.caret - off ) ).width > maxw - 8 && off < s.caret ) off ++;
			shown = shown.slice( off );
			if ( s.all && s.text ) { ctx.fillStyle = 'rgba(127,184,255,0.35)'; ctx.fillRect( tx - 2, y + 6, Math.min( maxw, ctx.measureText( shown ).width + 4 ), h - 12 ); }
			ctx.fillStyle = C.text; ctx.fillText( fit( ctx, shown, maxw ), tx, ty );
			if ( Math.floor( this.blink * 2 ) % 2 === 0 ) { const cx = tx + ctx.measureText( shown.slice( 0, s.caret - off ) ).width; ctx.fillStyle = C.focus; ctx.fillRect( cx, y + 7, 2, h - 14 ); }
			if ( ! s.text ) { ctx.fillStyle = C.faint; ctx.fillText( 'words to search, or a YouTube address', tx + 6, ty ); }

		} else { icon( ctx, 'search', tx + 7, ty - 1, 15, C.dim ); ctx.fillStyle = C.dim; ctx.fillText( 'Search YouTube', tx + 24, ty ); }
		ctx.textBaseline = 'alphabetic';
		this.hits.push( { x, y, w: sw, h, key, fn: () => this.focusSearch() } );
		x += sw + 12;
		// the film: play / pause and its time, while a watch page has one
		const m = R.media;
		this._button( ctx, x, y, 50, h, '', live && m ? () => this.playPause() : null, { icon: m && ! m.paused ? 'pause' : 'play', dim: ! ( live && m ), key: 'play' } ); x += 58;
		ctx.font = MONO( 16 ); ctx.fillStyle = m ? C.text : C.faint; ctx.textBaseline = 'middle';
		ctx.fillText( this._clock || '--:--', x, ty );
		ctx.textBaseline = 'alphabetic';
		x += 170;
		const full = this.full;
		this._button( ctx, x, y, 132, h, full ? 'Exit full' : 'Full screen', live && m ? () => this.fullScreen() : null, { size: 16, icon: full ? 'unfull' : 'full', dim: ! ( live && m ), on: full, key: 'full' } ); x += 140;
		// the ship's sound from this screen ( struck through when off )
		const snd = this.sound, sOn = ! snd || snd.on;
		this._button( ctx, x, y, 46, h, '', this.onSound ? () => this.onSound() : null, { icon: 'sound', on: sOn && !! snd, dim: ! sOn, key: 'sound' } );
		if ( ! sOn ) { ctx.strokeStyle = C.amber; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo( x + 10, y + h - 7 ); ctx.lineTo( x + 36, y + 7 ); ctx.stroke(); }
		x += 58;
		// the page's title, or what the link is doing, or the last refusal
		const bl = R.blocked && Date.now() - R.blocked.at < 5000 ? R.blocked : null;
		let t, col = C.dim;
		if ( bl ) { t = BLOCK_TEXT_YOUTUBE[ bl.reason ] || 'Not available here'; col = C.amber; }
		else if ( live && R.page.title ) t = R.page.title.replace( /\s*-\s*YouTube$/, '' );
		else t = this._words()[ 0 ];
		ctx.font = SANS( 17 ); ctx.fillStyle = col; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
		ctx.fillText( fit( ctx, t, W - x - 14 ), W - 14, ty );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		// loading: a light running along the strip's top edge
		if ( live && R.page.loading && ! this.away ) {

			const p = ( this.t * 0.9 ) % 1, x0 = - 300 + p * ( W + 300 );
			const gr = ctx.createLinearGradient( x0, 0, x0 + 300, 0 );
			gr.addColorStop( 0, 'rgba(255,78,69,0)' ); gr.addColorStop( 0.5, 'rgba(255,78,69,0.95)' ); gr.addColorStop( 1, 'rgba(255,78,69,0)' );
			ctx.fillStyle = gr; ctx.fillRect( 0, BOT, W, 2 );

		}

	}

}

export const TV = { W, H, BOT };

// the strip's icons, drawn ( no font has them all ): centred on ( cx, cy ), s px across, in col
function icon( ctx, name, cx, cy, s, col ) {

	const h = s / 2;
	ctx.save();
	ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = Math.max( 2, s * 0.11 ); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
	const tri = ( dir ) => { ctx.beginPath(); ctx.moveTo( cx + dir * h * 0.75, cy ); ctx.lineTo( cx - dir * h * 0.6, cy - h * 0.78 ); ctx.lineTo( cx - dir * h * 0.6, cy + h * 0.78 ); ctx.closePath(); ctx.fill(); };
	switch ( name ) {

		case 'back': tri( - 1 ); break;
		case 'fwd': tri( 1 ); break;
		case 'play': tri( 1 ); break;
		case 'pause': for ( const sx of [ - 1, 1 ] ) ctx.fillRect( cx + sx * h * 0.42 - h * 0.18, cy - h * 0.75, h * 0.36, h * 1.5 ); break;
		case 'reload': {

			ctx.beginPath(); ctx.arc( cx, cy, h * 0.72, - Math.PI * 0.35, Math.PI * 1.45 ); ctx.stroke();
			const a = - Math.PI * 0.35, px = cx + Math.cos( a ) * h * 0.72, py = cy + Math.sin( a ) * h * 0.72;
			ctx.beginPath(); ctx.moveTo( px + h * 0.42, py - h * 0.05 ); ctx.lineTo( px - h * 0.05, py - h * 0.42 ); ctx.lineTo( px - h * 0.08, py + h * 0.2 ); ctx.closePath(); ctx.fill();
			break;

		}
		case 'home': {

			ctx.beginPath(); ctx.moveTo( cx - h * 0.85, cy - h * 0.05 ); ctx.lineTo( cx, cy - h * 0.85 ); ctx.lineTo( cx + h * 0.85, cy - h * 0.05 ); ctx.stroke();
			ctx.beginPath(); ctx.moveTo( cx - h * 0.6, cy - h * 0.25 ); ctx.lineTo( cx - h * 0.6, cy + h * 0.8 ); ctx.lineTo( cx + h * 0.6, cy + h * 0.8 ); ctx.lineTo( cx + h * 0.6, cy - h * 0.25 ); ctx.stroke();
			break;

		}
		case 'search': {

			ctx.beginPath(); ctx.arc( cx - h * 0.15, cy - h * 0.15, h * 0.55, 0, Math.PI * 2 ); ctx.stroke();
			ctx.beginPath(); ctx.moveTo( cx + h * 0.25, cy + h * 0.25 ); ctx.lineTo( cx + h * 0.85, cy + h * 0.85 ); ctx.stroke();
			break;

		}
		case 'full': case 'unfull': {

			// four corners, pointing out ( full ) or in ( leave it )
			const o = name === 'full' ? 1 : - 1, r = h * 0.85, k = h * 0.45;
			for ( const sx of [ - 1, 1 ] ) for ( const sy of [ - 1, 1 ] ) {

				const ax = cx + sx * ( o > 0 ? r : r - k ), ay = cy + sy * ( o > 0 ? r : r - k );
				ctx.beginPath(); ctx.moveTo( ax - sx * o * k, ay ); ctx.lineTo( ax, ay ); ctx.lineTo( ax, ay - sy * o * k ); ctx.stroke();

			}
			break;

		}
		case 'sound': {

			ctx.beginPath(); ctx.moveTo( cx - h * 0.85, cy - h * 0.3 ); ctx.lineTo( cx - h * 0.45, cy - h * 0.3 ); ctx.lineTo( cx, cy - h * 0.75 ); ctx.lineTo( cx, cy + h * 0.75 ); ctx.lineTo( cx - h * 0.45, cy + h * 0.3 ); ctx.lineTo( cx - h * 0.85, cy + h * 0.3 ); ctx.closePath(); ctx.fill();
			for ( const r of [ 0.4, 0.75 ] ) { ctx.beginPath(); ctx.arc( cx + h * 0.1, cy, h * r, - Math.PI * 0.3, Math.PI * 0.3 ); ctx.stroke(); }
			break;

		}

	}
	ctx.restore();

}

// 75 -> 1:15, 3725 -> 1:02:05
export function clockText( s ) {

	s = Math.max( 0, Math.floor( s ) );
	const h = Math.floor( s / 3600 ), m = Math.floor( s / 60 ) % 60, ss = String( s % 60 ).padStart( 2, '0' );
	return h ? `${ h }:${ String( m ).padStart( 2, '0' ) }:${ ss }` : `${ m }:${ ss }`;

}
