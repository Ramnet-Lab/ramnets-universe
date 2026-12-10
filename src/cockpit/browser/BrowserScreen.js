import { Screen, fit } from '../screens/theme.js';
import { K, SANS, MONO, rr, paneField, paneFrame } from '../holo/style.js';
import { HOLO_BROWSER } from '../layout.js';
import { BLOCK_TEXT } from './relay.js';
import { linkCard } from './linkCard.js';

// The holo browser's pane: the Quantum Link, a real browser on the ship's relay ( RelayClient, relay.js ) painted on a canvas that the
// cockpit lays on the hologram quad ( HoloBrowser ). The relay's frames fill the page area; the pane's pointer, wheel and keys go to
// it; the address bar, back / forward / reload and the bookmarks ( GitHub, CyberWatch ) drive it. It is drawn in the ship's own
// hologram palette: glowing cyan lines and lettering over a faint tinted field, transparent where nothing is drawn ( the pane's
// material is additive, so dark is see-through ). No logos or brand artwork.
//
// Two tabs share the one session ( the relay allows one per visitor ): GitHub, on the current system's account, and CyberWatch.
// Switching tabs navigates the session to the tab's last page. The GitHub tab follows the system the ship is in ( setLogin ): it moves
// to the new account's page when it is still on the old one ( or unused ), else it offers a chip, Go to <login>, and leaves the page be.
//
// The link stays up while the visitor is aboard ( HoloBrowser holds it: standby away from the desk, active at it ) and comes back by
// itself after any end or drop. There is always something on the pane: while it comes back, the last picture stays up, dimmed, under a
// strip that says so; before the first picture, a standby screen. Only after several failed attempts in a row does the full card show,
// with Re-enable ( a click, or Enter on either keyboard ) to try at once; the retries go on behind it either way.
//
// Input arrives as ( u, v ) hits and hovers from the cockpit's picking, wheel steps, and keys ( key(): the desk keyboard and, while the
// operator sits at the desk, the real keyboard ). Opening the live page in a real browser tab comes back from hit() as { open: url }:
// the App opens it inside the click's own event, as a browser requires.

const [ W, H ] = HOLO_BROWSER.canvas.pane;
const TAB_H = 46, BAR_Y = TAB_H, BAR_H = 58, TOP = BAR_Y + BAR_H, STATUS_H = 30, BOT = H - STATUS_H;
const site = ( u ) => String( u || '' ).replace( /^https?:\/\//i, '' ).split( /[/?#]/ )[ 0 ].toLowerCase();
const same = ( a, b ) => { const n = ( u ) => String( u || '' ).replace( /^https?:\/\/(www\.)?/i, '' ).replace( /[/?#]+$/, '' ).toLowerCase(); return n( a ) === n( b ); };

export class BrowserScreen extends Screen {

	// relay: the RelayClient ( one that is not available, ?relay=off in development, shows the offline card )
	constructor( relay, res, { login = 'Ramnet-Lab' } = {} ) {

		super( W, H, res );
		this.relay = relay;
		const gh = 'https://github.com/' + login;
		this.tabs = [
			{ id: 'gh', label: 'GitHub', home: gh, url: gh, login, site: /(^|\.)github\.com$/ },
			{ id: 'cw', label: 'CyberWatch', home: 'https://cyberwatch24.com', url: 'https://cyberwatch24.com', site: /(^|\.)cyberwatch24\.com$/ },
		];
		this.cur = 0;
		this.chip = null; // the GitHub tab's Go to <login> ( the system changed while the operator was reading another page )
		relay.onChange = ( what ) => this._relayChanged( what );
		this.direct = false; // clicks act here ( seated at the desk, or zoomed in ); else a click zooms the cockpit onto the pane
		this.addr = { focus: false, text: '', caret: 0, all: false };
		this.hoverKey = null;
		this.hoverStatus = '';
		this.hoverAt = null;
		this.t = 0;
		this.blink = 0;
		this.away = false; // nobody near the desk ( HoloBrowser ): no animation, just the pictures as they come
		this._first = null; // where the next session opens, when the operator asked for a page while the link was down
		this._retryS = - 1;
		this.chromeHits = [];
		if ( typeof document !== 'undefined' && document.fonts ) document.fonts.load( SANS( 18 ) ).then( () => { this.dirty = true; } ).catch( () => {} );

	}

	get tab() { return this.tabs[ this.cur ]; }

	// the relay's viewport: the page area's aspect at a size that streams quickly and reads well on the pane
	get liveSize() { return [ 1152, Math.round( 1152 * ( BOT - TOP ) / W ) ]; }

	// Re-enable can try at once: the link is down
	get canEnable() { const R = this.relay; return R.available && ! R.open; }

	// the page a new session opens on ( HoloBrowser's hold asks each attempt )
	firstUrl() { const f = this._first || this.tab.url; this._first = null; return f; }

	// try now ( Re-enable ): the held link's next attempt at once, or a one-off session when nothing holds it
	enable( first ) {

		const R = this.relay;
		if ( ! R.available || R.open ) return;
		if ( first ) this._first = first;
		if ( R.keep ) R.retryNow();
		else { const [ w, h ] = this.liveSize; R.connect( { w, h, first: this.firstUrl() } ); }
		this.dirty = true;

	}

	// what the page area shows: 'page' ( the live picture ), 'dim' ( the last picture while the link comes back ), 'standby' ( no
	// picture yet ), or 'card' ( no relay, several failed attempts, or a one-off link that ended )
	get view() {

		const R = this.relay;
		if ( R.live && R.frame && ! R.stale ) return 'page';
		if ( ! R.available || R.fails >= 3 || ( ! R.keep && ! R.open && R.state !== 'off' ) ) return 'card';
		return R.frame ? 'dim' : 'standby';

	}

	_relayChanged( what ) {

		if ( what === 'frame' && this.view === this._viewPainted ) { this._markPart( [ 0, TOP, W, BOT - TOP ] ); return; } // a new picture
		// the tab keeps its page ( a page of the other tab's site is a page still on its way out: a tab was just switched )
		const R = this.relay, t = this.tab;
		if ( what === 'page' && R.live && R.page.url && t.site.test( site( R.page.url ) ) ) {

			t.url = R.page.url;
			if ( t.id === 'gh' && this.chip && same( t.url, t.home ) ) this.chip = null;

		}
		this.dirty = true;

	}

	// ---------------------------------------------------------------------------------------------------- navigation

	navigate( text ) {

		this.addr.focus = false;
		const s = String( text ).trim(), why = this.relay.nav( s );
		if ( ! why && ! this.relay.open ) this.enable( s );
		this.dirty = true;

	}

	// show tab i: the session goes to its last page ( a closed link opens there on Re-enable )
	selectTab( i ) {

		if ( i === this.cur || ! this.tabs[ i ] ) return;
		this.cur = i;
		this.addr.focus = false;
		if ( this.relay.open ) this.relay.nav( this.tab.url );
		this.dirty = true;

	}

	// the system changed: the GitHub tab follows to the new account, unless the operator has browsed it elsewhere
	setLogin( login ) {

		const t = this.tabs[ 0 ];
		if ( ! login || login === t.login ) return;
		const home = 'https://github.com/' + login, untouched = same( t.url, t.home );
		t.login = login;
		t.home = home;
		if ( untouched ) {

			t.url = home;
			this.chip = null;
			if ( this.cur === 0 && this.relay.open ) this.relay.nav( home );

		} else this.chip = login;
		this.dirty = true;

	}

	back() { this.relay.back(); }
	forward() { this.relay.forward(); }
	reload() { if ( this.relay.open ) this.relay.reload(); else if ( this.canEnable ) this.enable(); }

	// viewport px of a pane point in the page area, or null
	_liveAt( x, y ) {

		const r = this.relay;
		if ( y < TOP || y > BOT || ! r.w ) return null;
		return [ Math.round( x / W * r.w ), Math.round( ( y - TOP ) / ( BOT - TOP ) * r.h ) ];

	}

	// a repaint of part of the pane only ( dirtyRect ): any other repaint asked for meanwhile makes it whole again
	_markPart( rect ) {

		if ( this.dirty && ! this._part ) return;
		if ( this._part ) { const a = this._part, x0 = Math.min( a[ 0 ], rect[ 0 ] ), y0 = Math.min( a[ 1 ], rect[ 1 ] ); this._part = [ x0, y0, Math.max( a[ 0 ] + a[ 2 ], rect[ 0 ] + rect[ 2 ] ) - x0, Math.max( a[ 1 ] + a[ 3 ], rect[ 1 ] + rect[ 3 ] ) - y0 ]; return; }
		this._sweeping = true; this.dirty = true; this._sweeping = false;
		this._part = rect;

	}

	// ---------------------------------------------------------------------------------------------------- input

	focusAddress() {

		this.addr.focus = true;
		this.addr.text = this.relay.page.url.replace( /^https:\/\//, '' );
		this.addr.caret = this.addr.text.length;
		this.addr.all = true;
		this.blink = 0;
		this.dirty = true;

	}

	// a key from the desk keyboard or the real one: { key ( the character or a name: Enter, Backspace, ArrowLeft ... ), code, ctrl, meta,
	// alt, shift }. Returns true when it was used
	key( e ) {

		const a = this.addr, k = e.key, mod = e.ctrl || e.meta;
		this.blink = 0;
		this.dirty = true;
		if ( mod && ( k === 'l' || k === 'L' ) ) { this.focusAddress(); return true; }
		if ( e.alt && k === 'ArrowLeft' ) { this.back(); return true; }
		if ( e.alt && k === 'ArrowRight' ) { this.forward(); return true; }
		if ( mod && ( k === 'r' || k === 'R' ) ) { this.reload(); return true; }
		if ( mod && ( k === 'm' || k === 'M' ) ) { if ( this.onSound ) this.onSound(); return true; } // the page's sound
		if ( ! a.focus ) {

			if ( this.relay.live ) { this.relay.key( e ); return true; } // the page has the keys
			if ( k === 'Enter' && this.canEnable ) { this.enable(); return true; } // the card's Re-enable
			// typing with no page starts an address ( Enter opens it, and the link with it )
			if ( k.length === 1 && ! mod ) { this.focusAddress(); a.text = ''; a.caret = 0; a.all = false; }
			else return false;

		}

		if ( k === 'Enter' ) { const s = a.text.trim(); if ( s ) this.navigate( s ); else a.focus = false; return true; }
		if ( mod && ( k === 'a' || k === 'A' ) ) { a.all = true; return true; }
		if ( mod && ( k === 'v' || k === 'V' || k === 'c' || k === 'C' || k === 'x' || k === 'X' ) ) return false; // clipboard: the App's paste listener
		if ( k === 'Backspace' || k === 'Delete' ) {

			if ( a.all ) { a.text = ''; a.caret = 0; a.all = false; return true; }
			if ( k === 'Backspace' && a.caret > 0 ) { a.text = a.text.slice( 0, a.caret - 1 ) + a.text.slice( a.caret ); a.caret --; }
			if ( k === 'Delete' ) a.text = a.text.slice( 0, a.caret ) + a.text.slice( a.caret + 1 );
			return true;

		}

		if ( k === 'ArrowLeft' ) { a.caret = a.all ? 0 : Math.max( 0, a.caret - 1 ); a.all = false; return true; }
		if ( k === 'ArrowRight' ) { a.caret = a.all ? a.text.length : Math.min( a.text.length, a.caret + 1 ); a.all = false; return true; }
		if ( k === 'Home' ) { a.caret = 0; a.all = false; return true; }
		if ( k === 'End' ) { a.caret = a.text.length; a.all = false; return true; }
		if ( k.length === 1 && ! mod ) { this.insert( k ); return true; }
		return false;

	}

	// a paste from the operator's own clipboard: the whole text to the live page, the first line to the address bar
	paste( s ) {

		if ( this.relay.live && ! this.addr.focus ) { this.relay.text( s ); return; }
		this.insert( String( s ).split( '\n' )[ 0 ] );

	}

	insert( s ) {

		const a = this.addr;
		if ( this.relay.live && ! a.focus ) { this.relay.text( s ); return; }
		s = String( s ).replace( /[\u0000-\u001f\u007f]/g, '' ).slice( 0, 300 );
		if ( ! s ) return;
		if ( ! a.focus ) this.focusAddress();
		if ( a.all ) { a.text = ''; a.caret = 0; a.all = false; }
		a.text = ( a.text.slice( 0, a.caret ) + s + a.text.slice( a.caret ) ).slice( 0, 300 );
		a.caret = Math.min( a.text.length, a.caret + s.length );
		this.dirty = true;

	}

	wheel( dy ) {

		const p = this.hoverAt && this._liveAt( this.hoverAt[ 0 ], this.hoverAt[ 1 ] );
		if ( p ) this.relay.wheel( p[ 0 ], p[ 1 ], dy );

	}

	_at( u, v ) { return [ u * W, v * H ]; }

	_findHit( x, y ) {

		for ( const h of this.chromeHits ) if ( x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h ) return h;
		return null;

	}

	hover( u, v ) {

		const at = u >= 0 && v >= 0 ? this._at( u, v ) : null;
		const h = at ? this._findHit( at[ 0 ], at[ 1 ] ) : null;
		const key = h ? h.key : null;
		const st = h && h.act ? h.act.open || h.tip || '' : '';
		if ( key !== this.hoverKey || st !== this.hoverStatus ) { this.hoverKey = key; this.hoverStatus = st; this.dirty = true; }
		this.hoverAt = at;
		if ( at && ! h ) { const p = this._liveAt( at[ 0 ], at[ 1 ] ); if ( p ) this.relay.move( p[ 0 ], p[ 1 ] ); }

	}

	// a click: performs it here and returns what the cockpit and the App need ( { web: true }, { open: url } ), or null ( zoom in )
	hit( u, v, opts = {} ) {

		if ( ! this.direct && ! opts.zoomed ) return null;
		const [ x, y ] = this._at( u, v );
		const h = this._findHit( x, y );
		if ( h ) return this.act( h.act ) || { web: true };
		this.addr.focus = false;
		const p = this._liveAt( x, y );
		if ( p && this.relay.live ) this.relay.click( p[ 0 ], p[ 1 ] );
		else if ( this.canEnable ) this.enable();
		this.dirty = true;
		return { web: true };

	}

	act( a ) {

		if ( ! a ) return null;
		this.dirty = true;
		if ( a.open ) return { open: a.open };
		if ( a.fn ) { a.fn(); return { web: true }; }
		return null;

	}

	// any repaint asked for besides a partial one ( _markPart: the loading sweep, a live frame ) repaints and uploads the whole pane
	get dirty() { return this._dirty; }
	set dirty( v ) { this._dirty = v; if ( v && ! this._sweeping ) this._part = null; }

	get _busy() { const R = this.relay; return R.open && ( ! R.live || R.page.loading ); }

	update( dt ) {

		this.t += dt;
		const b0 = Math.floor( this.blink * 2 );
		this.blink += dt;
		if ( this.addr.focus && Math.floor( this.blink * 2 ) !== b0 ) this.dirty = true;
		const R = this.relay;
		// the loading sweep, 8 steps a second: only its strip changes ( dirtyRect: the cockpit uploads just that, where it can )
		if ( this._busy && ! this.away && Math.floor( this.t * 8 ) !== Math.floor( ( this.t - dt ) * 8 ) ) this._markPart( [ 0, TOP - 3, W, 3 ] );
		// the countdown to the next attempt, once a second
		const rs = R.keep && ! R.open && ! this.away ? Math.ceil( R.retryIn ) : - 1;
		if ( rs !== this._retryS ) { this._retryS = rs; this.dirty = true; }

	}

	// ---------------------------------------------------------------------------------------------------- painting

	paint( ctx ) {

		this.dirtyRect = this._part || null;
		this._part = null;
		paneField( ctx, W, H );
		this.chromeHits = [];
		this._viewPainted = this.view;
		this._paintPage( ctx );
		this._paintTabs( ctx );
		this._paintBar( ctx );
		this._paintStatus( ctx );
		paneFrame( ctx, W, H );

	}

	_button( ctx, x, y, w, h, label, act, { size = 20, on = false, dim = false, key, tip, fontFn = SANS, w8 = 600 } = {} ) {

		key = key || 'chrome:' + label + x;
		const hov = this.hoverKey === key;
		ctx.fillStyle = hov ? K.boxHi : on ? K.tabOn : K.box;
		rr( ctx, x, y, w, h, 7 ); ctx.fill();
		ctx.strokeStyle = hov ? K.ruleHi : K.rule; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.font = fontFn( size, w8 ); ctx.fillStyle = dim ? K.dim : hov ? K.bright : K.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		ctx.fillText( label, x + w / 2, y + h / 2 + 1 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		if ( act ) this.chromeHits.push( { x, y, w, h, act, key, tip } );

	}

	// the tabs: GitHub and CyberWatch, the shown one with its page's title, or the link's state
	_paintTabs( ctx ) {

		const R = this.relay, tw = 460;
		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, 0, W, TAB_H );
		this.tabs.forEach( ( t, i ) => {

			const x = 10 + i * tw, on = i === this.cur, key = 'tab:' + t.id, hov = this.hoverKey === key;
			ctx.fillStyle = on ? K.tabOn : hov ? K.boxHi : K.tab;
			ctx.beginPath(); ctx.moveTo( x, TAB_H ); ctx.lineTo( x + 8, 8 ); ctx.lineTo( x + tw - 14, 8 ); ctx.lineTo( x + tw - 6, TAB_H ); ctx.closePath(); ctx.fill();
			if ( on ) { ctx.fillStyle = R.live ? K.accent : K.amber; ctx.fillRect( x + 10, 8, tw - 26, 3 ); }
			ctx.font = SANS( 18, on ? 600 : 400 ); ctx.fillStyle = on ? K.bright : K.dim;
			const v = this.view, title = ! on ? t.label : v === 'page' || ( v === 'dim' && R.page.url ) ? R.page.title || hostOf( R.page.url ) : linkCard( R )[ 0 ];
			ctx.fillText( fit( ctx, '◈  ' + title, tw - 40 ), x + 22, 34 );
			this.chromeHits.push( { x, y: 6, w: tw - 10, h: TAB_H - 6, key, act: { fn: () => this.selectTab( i ) }, tip: t.label } );

		} );

	}

	_paintBar( ctx ) {

		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, BAR_Y, W, BAR_H );
		ctx.fillStyle = K.ruleHi; ctx.fillRect( 0, TOP - 1.5, W, 1.5 );
		const y = BAR_Y + 9, h = BAR_H - 18, R = this.relay;
		const canBack = R.live && R.page.canGoBack, canFwd = R.live && R.page.canGoForward;
		this._button( ctx, 14, y, 46, h, '◀', canBack ? { fn: () => this.back() } : null, { size: 18, dim: ! canBack, key: 'nav:back', tip: 'Back' } );
		this._button( ctx, 66, y, 46, h, '▶', canFwd ? { fn: () => this.forward() } : null, { size: 18, dim: ! canFwd, key: 'nav:fwd', tip: 'Forward' } );
		this._button( ctx, 118, y, 46, h, '↻', { fn: () => this.reload() }, { size: 24, key: 'nav:reload', tip: 'Reload' } );
		const home = this.tab.home;
		this._button( ctx, 170, y, 46, h, '⌂', { fn: () => this.navigate( home ) }, { size: 24, key: 'nav:home', tip: hostOf( home ) + home.replace( /^https:\/\/[^/]+/, '' ) } );
		// the speaker: the page's sound through the ship ( struck through when off )
		const snd = this.sound, sOn = ! snd || snd.on;
		this._button( ctx, 222, y, 46, h, '♪', this.onSound ? { fn: () => this.onSound() } : null, { size: 22, on: sOn && !! snd, dim: ! sOn, key: 'nav:sound', tip: sOn ? 'Page sound on, through the ship ( Ctrl M )' : 'Page sound off ( Ctrl M )' } );
		if ( ! sOn ) { ctx.strokeStyle = K.amber; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo( 232, y + h - 9 ); ctx.lineTo( 258, y + 9 ); ctx.stroke(); }
		// the address bar
		const ax = 280, aw = W - ax - 470, a = this.addr, key = 'addr';
		ctx.fillStyle = a.focus ? 'rgba(40,130,175,0.55)' : this.hoverKey === key ? K.boxHi : K.box;
		rr( ctx, ax, y, aw, h, h / 2 ); ctx.fill();
		ctx.strokeStyle = a.focus ? K.accent : K.rule; ctx.lineWidth = a.focus ? 2.5 : 1.5; ctx.stroke();
		ctx.font = MONO( 18 ); ctx.textBaseline = 'middle';
		const tx = ax + 22, ty = y + h / 2 + 1, maxw = aw - 44;
		if ( a.focus ) {

			let shown = a.text, off = 0;
			while ( ctx.measureText( shown.slice( 0, a.caret - off ) ).width > maxw - 10 && off < a.caret ) off ++;
			shown = shown.slice( off );
			if ( a.all && a.text ) { ctx.fillStyle = 'rgba(120,220,255,0.45)'; ctx.fillRect( tx - 2, y + 8, Math.min( maxw, ctx.measureText( shown ).width + 4 ), h - 16 ); }
			ctx.fillStyle = K.bright; ctx.fillText( fit( ctx, shown, maxw ), tx, ty );
			if ( Math.floor( this.blink * 2 ) % 2 === 0 ) { const cx = tx + ctx.measureText( shown.slice( 0, a.caret - off ) ).width; ctx.fillStyle = K.accent; ctx.fillRect( cx, y + 9, 2.5, h - 18 ); }
			if ( ! a.text ) { ctx.fillStyle = K.dim; ctx.fillText( 'a GitHub or CyberWatch address, owner/repo, or words to search', tx + 8, ty ); }

		} else {

			const u = R.page.url.replace( /^https:\/\//, '' ), host = u.split( /[/?#]/ )[ 0 ];
			ctx.fillStyle = K.green; ctx.fillText( '⛨ ', tx, ty );
			const hx = tx + ctx.measureText( '⛨ ' ).width;
			ctx.fillStyle = K.dim; ctx.fillText( host, hx, ty );
			ctx.fillStyle = K.bright; ctx.fillText( fit( ctx, u.slice( host.length ), maxw - ( hx - tx ) - ctx.measureText( host ).width ), hx + ctx.measureText( host ).width, ty );

		}

		ctx.textBaseline = 'alphabetic';
		this.chromeHits.push( { x: ax, y, w: aw, h, key, act: { fn: () => this.focusAddress() }, tip: 'Type an address: the desk keyboard or your own' } );
		// the system's account, when the GitHub tab was left on another page; and the real page
		if ( this.chip && this.cur === 0 ) {

			const t = this.tabs[ 0 ];
			this._button( ctx, ax + aw + 14, y, 298, h, fitLabel( ctx, 'Go to ' + this.chip, 270 ), { fn: () => this.navigate( t.home ) }, { size: 18, on: true, key: 'chip:login', tip: 'This system\'s account: github.com/' + this.chip } );

		}
		const open = R.live && /^https:\/\//.test( R.page.url ) ? R.page.url : null;
		this._button( ctx, W - 140, y, 124, h, 'Open  ↗', open ? { open } : null, { size: 19, dim: ! open, key: 'open', tip: open || '' } );
		// loading: a light sweeping along the bar's lower edge
		if ( this._busy ) {

			const p = ( this.t * 0.9 ) % 1, x0 = - 300 + p * ( W + 300 );
			const gr = ctx.createLinearGradient( x0, 0, x0 + 300, 0 );
			gr.addColorStop( 0, 'rgba(140,240,255,0)' ); gr.addColorStop( 0.5, 'rgba(140,240,255,0.95)' ); gr.addColorStop( 1, 'rgba(140,240,255,0)' );
			ctx.fillStyle = gr; ctx.fillRect( 0, TOP - 3, W, 3 );

		}

	}

	// the page: the relay's last frame in the page area while the link runs, else the link's card. The pane is
	// additive light, so a light page ( white ground, dark text ) would glow as a pale slab with see-through text: it is turned to a
	// dark page by inverting its lightness ( keeping its hues ), then tinted toward the hologram's cyan. A dark page is drawn as it is.
	// The relay asks for dark pages ( prefers-color-scheme: dark ), so this is the fallback for what stays light: raw text, images
	_paintPage( ctx ) {

		const R = this.relay, ph = BOT - TOP, v = this.view;
		if ( R.frame && ( v === 'page' || v === 'dim' ) ) {

			if ( this._lumFor !== R.frame ) { this._lumFor = R.frame; this._invert = lightFrame( R.frame ); }
			ctx.save();
			ctx.globalAlpha = 0.92;
			if ( this._invert ) ctx.filter = 'invert(1) hue-rotate(180deg)';
			ctx.drawImage( R.frame, 0, TOP, W, ph );
			ctx.filter = 'none';
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'multiply';
			ctx.fillStyle = 'rgb(150,225,255)';
			ctx.fillRect( 0, TOP, W, ph );
			// dimmed while the link comes back: less light ( the pane is additive: dark is see-through )
			if ( v === 'dim' ) { ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = 'rgba(2,14,24,0.62)'; ctx.fillRect( 0, TOP, W, ph ); }
			ctx.restore();

		}
		if ( v === 'page' ) return;
		if ( v === 'dim' ) { this._paintStrip( ctx ); return; }
		if ( v === 'standby' ) { this._paintStandby( ctx ); return; }
		// the card
		const cx = W / 2, cy = TOP + ph / 2, [ head, sub ] = linkCard( R ), btn = this.canEnable;
		const top = cy - ( btn ? 124 : 88 ), ch = btn ? 248 : 176;
		ctx.fillStyle = 'rgba(14,58,84,0.6)'; rr( ctx, cx - 430, top, 860, ch, 14 ); ctx.fill();
		ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.fillStyle = btn ? K.amber : K.accent; ctx.fillRect( cx - 400, top + 14, 800, 3 );
		ctx.textAlign = 'center';
		ctx.font = SANS( 34, 600 ); ctx.fillStyle = K.bright; ctx.fillText( head, cx, top + 72 );
		ctx.font = SANS( 20 ); ctx.fillStyle = K.dim; ctx.fillText( fit( ctx, sub + this._retryText( ' · ' ), 800 ), cx, top + 122 );
		ctx.textAlign = 'left';
		if ( btn ) this._button( ctx, cx - 140, top + 160, 280, 56, 'Re-enable', { fn: () => this.enable() }, { size: 22, key: 'link:enable', tip: 'Try the Quantum Link now ( Enter )' } );

	}

	// ' · retrying in 12 s' while a held link waits for its next attempt
	_retryText( sep ) { const R = this.relay; return R.keep && ! R.open && R.available ? `${ sep }retrying in ${ Math.max( 1, Math.ceil( R.retryIn ) ) } s` : ''; }

	// what the link is doing while it comes back ( the strip, the standby screen )
	_comingBack( again ) {

		const R = this.relay;
		if ( R.state === 'queued' ) return R.queue ? `Quantum Link queued · number ${ R.queue.position } of ${ R.queue.of } in line` : 'Quantum Link queued';
		if ( R.keep && ! R.open ) return ( again ? 'Re-establishing' : 'Establishing' ) + ' Quantum Link' + this._retryText( ' · ' );
		return ( again ? 'Re-establishing' : 'Establishing' ) + ' Quantum Link…';

	}

	// over the dimmed last picture: a strip along the page area's top, with Re-enable while it waits to retry
	_paintStrip( ctx ) {

		const y = TOP + 14, h = 44, w = 760, x = ( W - w ) / 2;
		ctx.fillStyle = 'rgba(14,58,84,0.7)'; rr( ctx, x, y, w, h, h / 2 ); ctx.fill();
		ctx.strokeStyle = K.rule; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.font = SANS( 19, 600 ); ctx.fillStyle = K.bright; ctx.textBaseline = 'middle';
		const btn = this.canEnable;
		ctx.fillText( fit( ctx, '◈  ' + this._comingBack( true ), w - ( btn ? 210 : 40 ) ), x + 22, y + h / 2 + 1 );
		ctx.textBaseline = 'alphabetic';
		if ( btn ) this._button( ctx, x + w - 170, y + 6, 160, h - 12, 'Re-enable', { fn: () => this.enable() }, { size: 17, key: 'link:enable', tip: 'Try the Quantum Link now ( Enter )' } );

	}

	// before the first picture: the link's mark, rings round a diamond, and what it is doing
	_paintStandby( ctx ) {

		const cx = W / 2, cy = TOP + ( BOT - TOP ) / 2 - 20;
		ctx.lineWidth = 1.5;
		for ( const [ r, a ] of [ [ 54, 0.55 ], [ 92, 0.32 ], [ 136, 0.16 ] ] ) { ctx.strokeStyle = `rgba(120,220,255,${ a })`; ctx.beginPath(); ctx.arc( cx, cy - 40, r, 0, Math.PI * 2 ); ctx.stroke(); }
		ctx.fillStyle = K.accent; ctx.beginPath(); ctx.moveTo( cx, cy - 62 ); ctx.lineTo( cx + 22, cy - 40 ); ctx.lineTo( cx, cy - 18 ); ctx.lineTo( cx - 22, cy - 40 ); ctx.closePath(); ctx.fill();
		ctx.textAlign = 'center';
		ctx.font = SANS( 30, 600 ); ctx.fillStyle = K.bright; ctx.fillText( 'Q U A N T U M     L I N K', cx, cy + 140 );
		ctx.font = SANS( 19 ); ctx.fillStyle = K.dim; ctx.fillText( fit( ctx, this._comingBack( false ), 900 ), cx, cy + 178 );
		ctx.textAlign = 'left';

	}

	_paintStatus( ctx ) {

		const R = this.relay, y = BOT + STATUS_H / 2 + 1;
		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, BOT, W, STATUS_H );
		ctx.fillStyle = K.rule; ctx.fillRect( 0, BOT, W, 1 );
		const bl = R.blocked && Date.now() - R.blocked.at < 5000 ? R.blocked : null;
		let s, col = K.dim;
		if ( bl ) { s = ( BLOCK_TEXT[ bl.reason ] || 'Not available here' ) + ( bl.url ? ': ' + bl.url : '' ); col = K.amber; }
		else if ( R.live && this.direct && R.mode === 'standby' ) s = 'Quantum Link on standby · touch the page to wake it';
		else if ( R.error && R.error.code === 'navigation' && R.live ) { s = 'The page did not load'; col = K.amber; }
		else if ( this.hoverStatus ) { s = this.hoverStatus; col = K.link; }
		else if ( R.live ) s = 'Click, scroll and type into the page · Ctrl L the address · Esc stands up';
		else s = this.canEnable ? 'Enter or Re-enable tries the link now · Esc stands up' : 'Esc stands up';
		ctx.font = MONO( 14 ); ctx.textBaseline = 'middle'; ctx.fillStyle = col;
		ctx.fillText( fit( ctx, s, W - 520 ), 16, y );
		ctx.textAlign = 'right'; ctx.fillStyle = K.dim;
		ctx.fillText( 'Quantum Link · the ship\'s relay · signed out' + ( R.live && R.sid ? ' · ' + R.sid.slice( 0, 8 ) : '' ), W - 16, y );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

}

export const PANE = { W, H, TOP, BOT };

function fitLabel( ctx, s, w ) { ctx.font = SANS( 18, 600 ); return fit( ctx, s, w ); }
const hostOf = ( u ) => String( u || '' ).replace( /^https?:\/\//, '' ).split( /[/?#]/ )[ 0 ];

// is a frame mostly light ( a light theme page )? Its mean lightness, read from an 8 x 8 copy
let lumCv = null;
function lightFrame( img ) {

	try {

		if ( ! lumCv ) { lumCv = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( 8, 8 ); lumCv.width = lumCv.height = 8; }
		const x = lumCv.getContext( '2d', { willReadFrequently: true } );
		x.clearRect( 0, 0, 8, 8 ); x.drawImage( img, 0, 0, 8, 8 );
		const d = x.getImageData( 0, 0, 8, 8 ).data;
		let l = 0;
		for ( let i = 0; i < d.length; i += 4 ) l += 0.2126 * d[ i ] + 0.7152 * d[ i + 1 ] + 0.0722 * d[ i + 2 ];
		return l / 64 > 128;

	} catch { return false; }

}
