import { Screen, fit } from '../screens/theme.js';
import { K, TOK, SANS, MONO, rr, paneField, paneFrame } from '../holo/style.js';
import { HOLO_BROWSER } from '../layout.js';
import { parseAddress, routeText, routeUrl, linkRoute } from './routes.js';
import { loadPage, num, bytes } from './pages.js';
import { highlightLines, langOf } from './highlight.js';
import { BLOCK_TEXT } from './relay.js';

// The holo browser's pane: a GitHub client painted on a canvas that the cockpit lays on the hologram quad ( HoloBrowser ). Its layout
// echoes a code host's ( tabs, toolbar and address bar, a repository header with its tabs, a file list, a rendered README ) in the
// ship's own hologram palette: glowing cyan lines and lettering over a faint tinted field, transparent where nothing is drawn ( the
// pane's material is additive, so dark is see-through ). No logos or brand artwork: names are plain text.
//
// Input arrives as ( u, v ) hits and hovers from the cockpit's picking, wheel steps, and keys ( key(): the desk keyboard and, while the
// operator sits at the desk, the real keyboard ). Actions it cannot do itself ( open a page in a real browser tab ) come back from hit()
// as { open: url }: the App opens them inside the click's own event, as a browser requires.
//
// With a relay ( RelayClient, relay.js ) the first tab is LIVE: a real browser on the project's relay, its frames painted in the page
// area, the pane's pointer, wheel and keys sent to it, the address bar and back / forward / reload driving it, and bookmarks for
// GitHub and CyberWatch. It connects the first time the operator works the pane ( seated or zoomed ). Unreachable, full or rate
// limited at that first try, the pane falls back to the API tabs; a card on the live tab offers to try again.

const [ W, H ] = HOLO_BROWSER.canvas.pane;
const TAB_H = 46, BAR_Y = TAB_H, BAR_H = 58, TOP = BAR_Y + BAR_H, STATUS_H = 30, BOT = H - STATUS_H, SB_W = 16;
const PAD = 56, CW = W - SB_W - PAD * 2; // the content column

const LANG = { javascript: 'js', js: 'js', jsx: 'js', mjs: 'js', typescript: 'ts', ts: 'ts', tsx: 'ts', python: 'py', py: 'py', rust: 'rs', rs: 'rs', go: 'go', golang: 'go', c: 'c', cpp: 'cpp', 'c++': 'cpp', wgsl: 'wgsl', glsl: 'glsl', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', ruby: 'rb', java: 'java', kotlin: 'java', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', html: 'html', xml: 'html', css: 'css', md: 'md', markdown: 'md' };
const codeLang = ( l ) => LANG[ String( l || '' ).toLowerCase() ] || '';

let tabSeq = 0;

export class BrowserScreen extends Screen {

	// gh: the GitHub client; home: the routes the first tabs open on
	constructor( gh, home = [ { kind: 'user', owner: 'Ramnet-Lab', tab: 'overview' } ], res, { relay = null } = {} ) {

		super( W, H, res );
		this.gh = gh;
		this.relay = relay && relay.available ? relay : null;
		this._liveTries = 0;
		if ( this.relay ) this.relay.onChange = ( what ) => this._relayChanged( what );
		this.tabs = [];
		this.cur = 0;
		this.direct = false; // clicks act here ( seated at the desk, or zoomed in ); else a click zooms the cockpit onto the pane
		this.addr = { focus: false, text: '', caret: 0, all: false };
		this.hoverKey = null;
		this.hoverAt = null;
		this.status = '';
		this.t = 0;
		this.blink = 0;
		this.lay = null; // the current page laid out: { h, cmds, hits }
		this._layFor = null;
		this.chromeHits = [];
		this.drag = null;
		this.onKeyLight = null; // ( code ) => the desk keyboard lights a key ( HoloBrowser )
		gh.onRate = () => { this.dirty = true; };
		this.home = home;
		this.started = false; // nothing is fetched before the first approach to the desk ( start ): the hourly allowance is precious
		if ( typeof document !== 'undefined' && document.fonts ) document.fonts.load( SANS( 18 ) ).then( () => { this._layFor = null; this.dirty = true; } ).catch( () => {} );

	}

	get tab() { return this.tabs[ this.cur ]; }

	// open the first tabs ( home: routes, or a function giving them, read now: the current system's repo )
	start( home = this.home ) {

		if ( this.started ) return;
		this.started = true;
		const list = ( typeof home === 'function' ? home() : home ) || [];
		for ( const r of list.length ? list : [ { kind: 'user', owner: 'Ramnet-Lab', tab: 'overview' } ] ) this.newTab( r, false );
		if ( this.relay ) this.tabs.unshift( { id: ++ tabSeq, live: true, hist: [], idx: - 1, page: null, loading: false, scroll: 0, gen: 0 } );
		this.cur = 0;
		this._layFor = null;
		this.dirty = true;

	}

	// ---------------------------------------------------------------------------------------------------- navigation

	newTab( route, focus = true ) {

		const t = { id: ++ tabSeq, hist: [], idx: - 1, page: null, loading: false, scroll: 0, gen: 0 };
		this.tabs.push( t );
		if ( this.tabs.length > 6 ) this.tabs.splice( this.tabs[ 0 ].live ? 1 : 0, 1 );
		this.cur = this.tabs.indexOf( t );
		this.go( route || { kind: 'user', owner: 'Ramnet-Lab', tab: 'overview' } );
		if ( focus ) this.focusAddress();
		return t;

	}

	closeTab( i ) {

		if ( this.tabs.length <= 1 || ( this.tabs[ i ] && this.tabs[ i ].live ) ) return;
		this.tabs.splice( i, 1 );
		this.cur = Math.min( this.cur > i ? this.cur - 1 : this.cur, this.tabs.length - 1 );
		this._layFor = null;
		this.dirty = true;

	}

	// open a route in the current tab ( push: a new history entry )
	go( route, push = true ) {

		let t = this.tab;
		if ( ! t || ! route ) return;
		if ( t.live ) { const i = this.tabs.findIndex( ( x ) => ! x.live ); if ( i < 0 ) { this.newTab( route, false ); return; } this.cur = i; t = this.tab; this._layFor = null; }
		if ( push ) { t.hist.length = t.idx + 1; t.hist.push( route ); t.idx = t.hist.length - 1; if ( t.hist.length > 60 ) { t.hist.shift(); t.idx --; } }
		this._load( t, route );

	}

	navigate( text ) {

		this.addr.focus = false;
		if ( this.isLive ) { const why = this.relay.nav( text ); if ( ! why && ! this.relay.open ) this._liveConnect( String( text ).trim() ); this.dirty = true; return; }
		this.go( parseAddress( text ) );

	}

	back() { if ( this.isLive ) { this.relay.back(); return; } const t = this.tab; if ( t && t.idx > 0 ) { t.idx --; this._load( t, t.hist[ t.idx ] ); } }
	forward() { if ( this.isLive ) { this.relay.forward(); return; } const t = this.tab; if ( t && t.idx < t.hist.length - 1 ) { t.idx ++; this._load( t, t.hist[ t.idx ] ); } }
	reload() { if ( this.isLive ) { this.relay.reload(); return; } const t = this.tab; if ( t && t.hist[ t.idx ] ) this._load( t, t.hist[ t.idx ] ); }

	// ---------------------------------------------------------------------------------------------------- the live tab

	get isLive() { const t = this.tab; return !! ( t && t.live && this.relay ); }

	// the relay's viewport: the page area's aspect at a size that streams quickly and reads well on the pane
	get liveSize() { return [ 1152, Math.round( 1152 * ( BOT - TOP ) / W ) ]; }

	// open a session if there is none ( only on the operator's own action: the relay allows a few new sessions an hour )
	_liveConnect( first = '' ) {

		const r = this.relay;
		if ( ! r || r.open ) return;
		const [ w, h ] = this.liveSize;
		this._liveTries ++;
		r.connect( { w, h, first } );
		this.dirty = true;

	}

	// the live tab is shown and worked: connect on its first use
	liveUse() { if ( this.isLive && this.relay.state === 'off' && this._liveTries === 0 ) this._liveConnect(); }

	_relayChanged( what ) {

		const r = this.relay;
		if ( what === 'frame' ) { if ( this.isLive ) this._markPart( [ 0, TOP, W, BOT - TOP ] ); return; }
		// the first try failed ( unreachable, full, too many sessions ): the API tabs take over
		if ( what === 'state' && this._liveTries === 1 && ( r.state === 'offline' || r.state === 'busy' || r.state === 'rate' ) && this.isLive ) {

			const i = this.tabs.findIndex( ( x ) => ! x.live );
			if ( i >= 0 ) { this.cur = i; this._layFor = null; this.status = ''; }

		}
		this.dirty = true;

	}

	// viewport px of a pane point in the page area, or null
	_liveAt( x, y ) {

		const r = this.relay;
		if ( ! r || y < TOP || y > BOT || ! r.w ) return null;
		return [ Math.round( x / W * r.w ), Math.round( ( y - TOP ) / ( BOT - TOP ) * r.h ) ];

	}

	// a repaint of part of the pane only ( dirtyRect ): any other repaint asked for meanwhile makes it whole again
	_markPart( rect ) {

		if ( this.dirty && ! this._part ) return;
		if ( this._part ) { const a = this._part, x0 = Math.min( a[ 0 ], rect[ 0 ] ), y0 = Math.min( a[ 1 ], rect[ 1 ] ); this._part = [ x0, y0, Math.max( a[ 0 ] + a[ 2 ], rect[ 0 ] + rect[ 2 ] ) - x0, Math.max( a[ 1 ] + a[ 3 ], rect[ 1 ] + rect[ 3 ] ) - y0 ]; return; }
		this._sweeping = true; this.dirty = true; this._sweeping = false;
		this._part = rect;

	}
	get route() { const t = this.tab; return t ? t.hist[ t.idx ] : null; }
	get url() { return routeUrl( this.route ); }

	_load( t, route ) {

		const gen = ++ t.gen;
		t.loading = true;
		t.scroll = 0;
		this.dirty = true;
		this.status = 'Loading ' + routeText( route );
		const p = loadPage( this.gh, route ).then( ( page ) => {

			if ( gen !== t.gen ) return;
			t.page = page;
			t.loading = false;
			if ( t === this.tab ) { this._layFor = null; this.status = ''; }
			this.dirty = true;

		} );
		t.pending = p;
		return p;

	}

	// ---------------------------------------------------------------------------------------------------- input

	focusAddress() {

		this.addr.focus = true;
		this.addr.text = this.isLive ? this.relay.page.url.replace( /^https:\/\//, '' ) : routeText( this.route );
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
		if ( mod && ( k === 't' || k === 'T' ) ) { this.newTab( this.route ); return true; }
		if ( mod && ( k === 'w' || k === 'W' ) ) { this.closeTab( this.cur ); return true; }
		if ( e.alt && k === 'ArrowLeft' ) { this.back(); return true; }
		if ( e.alt && k === 'ArrowRight' ) { this.forward(); return true; }
		if ( mod && ( k === 'r' || k === 'R' ) ) { this.reload(); return true; }
		if ( this.isLive && ! a.focus ) { this.liveUse(); this.relay.key( e ); return true; } // the rest goes to the live page
		if ( k === 'Tab' ) { this.cur = ( this.cur + ( e.shift ? this.tabs.length - 1 : 1 ) ) % this.tabs.length; this._layFor = null; return true; }
		if ( ! a.focus ) {

			const page = BOT - TOP - 40;
			const by = { ArrowDown: 60, ArrowUp: - 60, PageDown: page, PageUp: - page, ' ': e.shift ? - page : page, Home: - 1e9, End: 1e9 }[ k ];
			if ( by !== undefined ) { this.scrollBy( by ); return true; }
			if ( k === 'Backspace' ) { this.back(); return true; }
			// typing anything else starts a new address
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

		if ( this.isLive && ! this.addr.focus ) { this.relay.text( s ); return; }
		this.insert( String( s ).split( '\n' )[ 0 ] );

	}

	insert( s ) {

		const a = this.addr;
		if ( this.isLive && ! a.focus ) { this.relay.text( s ); return; }
		s = String( s ).replace( /[\u0000-\u001f\u007f]/g, '' ).slice( 0, 300 );
		if ( ! s ) return;
		if ( ! a.focus ) this.focusAddress();
		if ( a.all ) { a.text = ''; a.caret = 0; a.all = false; }
		a.text = ( a.text.slice( 0, a.caret ) + s + a.text.slice( a.caret ) ).slice( 0, 300 );
		a.caret = Math.min( a.text.length, a.caret + s.length );
		this.dirty = true;

	}

	scrollBy( d ) {

		const t = this.tab;
		if ( ! t ) return;
		const max = Math.max( 0, ( this.lay ? this.lay.h : 0 ) - ( BOT - TOP ) );
		const s = Math.min( max, Math.max( 0, t.scroll + d ) );
		if ( s !== t.scroll ) { t.scroll = s; this.dirty = true; }

	}

	wheel( dy ) {

		if ( this.isLive ) { const p = this.hoverAt && this._liveAt( this.hoverAt[ 0 ], this.hoverAt[ 1 ] ); if ( p ) this.relay.wheel( p[ 0 ], p[ 1 ], dy ); return; }
		this.scrollBy( Math.max( - 600, Math.min( 600, dy ) ) * 1.2 );

	}

	_at( u, v ) { return [ u * W, v * H ]; }

	_findHit( x, y ) {

		for ( const h of this.chromeHits ) if ( x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h ) return h;
		if ( y < TOP || y > BOT || ! this.lay ) return null;
		const cy = y - TOP + ( this.tab ? this.tab.scroll : 0 );
		for ( const h of this.lay.hits ) if ( x >= h.x && x <= h.x + h.w && cy >= h.y && cy <= h.y + h.h ) return h;
		return null;

	}

	hover( u, v ) {

		const at = u >= 0 && v >= 0 ? this._at( u, v ) : null;
		const h = at ? this._findHit( at[ 0 ], at[ 1 ] ) : null;
		const key = h ? h.key : null;
		const st = h && h.act ? ( h.act.open || ( h.act.route ? routeText( h.act.route ) : h.tip ) || '' ) : '';
		if ( key !== this.hoverKey || st !== this.hoverStatus ) { this.hoverKey = key; this.hoverStatus = st; this.dirty = true; }
		this.hoverAt = at;
		if ( this.isLive && at && ! h ) { const p = this._liveAt( at[ 0 ], at[ 1 ] ); if ( p ) this.relay.move( p[ 0 ], p[ 1 ] ); }

	}

	// a click: performs it here and returns what the cockpit and the App need ( { web: true }, { open: url } ), or null ( zoom in )
	hit( u, v, opts = {} ) {

		if ( ! this.direct && ! opts.zoomed ) return null;
		const [ x, y ] = this._at( u, v );
		const h = this._findHit( x, y );
		if ( ! h && this.isLive ) {

			this.addr.focus = false;
			const p = this._liveAt( x, y );
			if ( p && this.relay.live ) this.relay.click( p[ 0 ], p[ 1 ] );
			else this.liveUse();
			this.dirty = true;
			return { web: true };

		}
		if ( ! h ) { if ( this.addr.focus && y > TOP ) { this.addr.focus = false; this.dirty = true; } return { web: true }; }
		return this.act( h.act ) || { web: true };

	}

	act( a ) {

		if ( ! a ) return null;
		this.dirty = true;
		if ( a.route ) { this.addr.focus = false; this.go( a.route ); return { web: true }; }
		if ( a.href ) {

			const r = linkRoute( a.href );
			if ( r ) { this.go( r ); return { web: true }; }
			if ( a.href[ 0 ] === '#' ) return { web: true };
			return { open: a.href };

		}

		if ( a.open ) return { open: a.open };
		if ( a.fn ) { a.fn(); return { web: true }; }
		return null;

	}

	// any repaint asked for besides a partial one ( _markPart: the loading sweep, a live frame ) repaints and uploads the whole pane
	get dirty() { return this._dirty; }
	set dirty( v ) { this._dirty = v; if ( v && ! this._sweeping ) this._part = null; }

	update( dt ) {

		this.t += dt;
		const b0 = Math.floor( this.blink * 2 );
		this.blink += dt;
		if ( this.addr.focus && Math.floor( this.blink * 2 ) !== b0 ) this.dirty = true;
		const t = this.tab;
		// the loading sweep, 8 steps a second: only its strip changes ( dirtyRect: the cockpit uploads just that, where it can )
		const busy = t && ( t.live ? this.relay.open && ( this.relay.state !== 'live' || this.relay.page.loading ) : t.loading );
		if ( busy && Math.floor( this.t * 8 ) !== Math.floor( ( this.t - dt ) * 8 ) ) this._markPart( [ 0, TOP - 3, W, 3 ] );
		if ( this.relay ) { if ( this.direct ) this.liveUse(); this.relay.tick( dt ); } // sitting down ( or zooming in ) opens the live session once
		const w = this.gh.waitS;
		if ( w !== this._wait ) { this._wait = w; this.dirty = true; }

	}

	// ---------------------------------------------------------------------------------------------------- painting

	paint( ctx ) {

		const t = this.tab;
		// the field: a faint tinted pane with a brighter frame and corner ticks
		this.dirtyRect = this._part || null;
		this._part = null;
		paneField( ctx, W, H );
		if ( t && t.page && this._layFor !== t.page ) { this.lay = this._layout( ctx, t.page ); this._layFor = t.page; }
		if ( t && ! t.page ) this.lay = null;
		this.chromeHits = [];
		this._paintPage( ctx, t );
		this._paintTabs( ctx );
		this._paintBar( ctx, t );
		this._paintStatus( ctx, t );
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

	_paintTabs( ctx ) {

		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, 0, W, TAB_H );
		const n = this.tabs.length, tw = Math.min( 300, ( W - 80 ) / n );
		this.tabs.forEach( ( t, i ) => {

			const x = 10 + i * tw, on = i === this.cur, key = 'tab:' + t.id;
			const hov = this.hoverKey === key;
			ctx.fillStyle = on ? K.tabOn : hov ? K.boxHi : K.tab;
			ctx.beginPath(); ctx.moveTo( x, TAB_H ); ctx.lineTo( x + 8, 8 ); ctx.lineTo( x + tw - 14, 8 ); ctx.lineTo( x + tw - 6, TAB_H ); ctx.closePath(); ctx.fill();
			if ( on ) { ctx.fillStyle = K.accent; ctx.fillRect( x + 10, 8, tw - 26, 3 ); }
			ctx.font = SANS( 18, on ? 600 : 400 ); ctx.fillStyle = on ? K.bright : K.dim;
			const title = t.live ? '● LIVE  ' + ( this.relay.live ? this.relay.page.title || hostOf( this.relay.page.url ) : LIVE_STATE[ this.relay.state ] || '' ) : t.loading ? 'Loading…' : t.page ? t.page.title : '';
			ctx.fillText( fit( ctx, title || 'New tab', tw - ( n > 1 ? 66 : 40 ) ), x + 22, 34 );
			this.chromeHits.push( { x, y: 6, w: tw - 34, h: TAB_H - 6, key, act: { fn: () => { this.cur = i; this._layFor = null; this.addr.focus = false; } } } );
			if ( n > 1 && ! t.live ) {

				const ck = 'tabx:' + t.id;
				ctx.font = SANS( 20, 600 ); ctx.fillStyle = this.hoverKey === ck ? K.red : K.dim; ctx.fillText( '×', x + tw - 36, 34 );
				this.chromeHits.push( { x: x + tw - 42, y: 10, w: 26, h: 32, key: ck, act: { fn: () => this.closeTab( i ) }, tip: 'Close tab' } );

			}

		} );
		const px = 10 + n * tw + 6;
		if ( n < 6 ) this._button( ctx, px, 10, 34, 30, '+', { fn: () => this.newTab( this.route ) }, { size: 22, key: 'tab:new', tip: 'New tab' } );

	}

	_paintBar( ctx, t ) {

		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, BAR_Y, W, BAR_H );
		ctx.fillStyle = K.ruleHi; ctx.fillRect( 0, TOP - 1.5, W, 1.5 );
		const y = BAR_Y + 9, h = BAR_H - 18;
		const live = this.isLive, R = this.relay;
		const canBack = live ? R.live && R.page.canGoBack : t && t.idx > 0, canFwd = live ? R.live && R.page.canGoForward : t && t.idx < t.hist.length - 1;
		this._button( ctx, 14, y, 46, h, '◀', canBack ? { fn: () => this.back() } : null, { size: 18, dim: ! canBack, key: 'nav:back', tip: 'Back' } );
		this._button( ctx, 66, y, 46, h, '▶', canFwd ? { fn: () => this.forward() } : null, { size: 18, dim: ! canFwd, key: 'nav:fwd', tip: 'Forward' } );
		this._button( ctx, 118, y, 46, h, '↻', { fn: () => this.reload() }, { size: 24, key: 'nav:reload', tip: 'Reload' } );
		this._button( ctx, 170, y, 46, h, '⌂', live ? { fn: () => this.navigate( 'github.com/Ramnet-Lab' ) } : { route: { kind: 'user', owner: 'Ramnet-Lab', tab: 'overview' } }, { size: 24, key: 'nav:home', tip: 'Ramnet-Lab' } );
		// the address bar
		const ax = 228, aw = W - ax - 470, a = this.addr, key = 'addr';
		ctx.fillStyle = a.focus ? 'rgba(40,130,175,0.55)' : this.hoverKey === key ? K.boxHi : K.box;
		rr( ctx, ax, y, aw, h, h / 2 ); ctx.fill();
		ctx.strokeStyle = a.focus ? K.accent : K.rule; ctx.lineWidth = a.focus ? 2.5 : 1.5; ctx.stroke();
		ctx.font = MONO( 18 ); ctx.textBaseline = 'middle';
		const tx = ax + 22, ty = y + h / 2 + 1, maxw = aw - 44;
		if ( a.focus ) {

			let shown = a.text, off = 0;
			ctx.font = MONO( 18 );
			while ( ctx.measureText( shown.slice( 0, a.caret - off ) ).width > maxw - 10 && off < a.caret ) off ++;
			shown = shown.slice( off );
			if ( a.all && a.text ) { ctx.fillStyle = 'rgba(120,220,255,0.45)'; ctx.fillRect( tx - 2, y + 8, Math.min( maxw, ctx.measureText( shown ).width + 4 ), h - 16 ); }
			ctx.fillStyle = K.bright; ctx.fillText( fit( ctx, shown, maxw ), tx, ty );
			if ( Math.floor( this.blink * 2 ) % 2 === 0 ) { const cx = tx + ctx.measureText( shown.slice( 0, a.caret - off ) ).width; ctx.fillStyle = K.accent; ctx.fillRect( cx, y + 9, 2.5, h - 18 ); }
			if ( ! a.text ) { ctx.fillStyle = K.dim; ctx.fillText( live ? 'a GitHub or CyberWatch address, owner/repo, or words to search' : 'github.com/owner/repo, a GitHub link, or words to search', tx + 8, ty ); }

		} else if ( live ) {

			const u = R.page.url.replace( /^https:\/\//, '' ), host = u.split( /[/?#]/ )[ 0 ];
			ctx.fillStyle = K.green; ctx.fillText( '⛨ ', tx, ty );
			const hx = tx + ctx.measureText( '⛨ ' ).width;
			ctx.fillStyle = K.dim; ctx.fillText( host, hx, ty );
			ctx.fillStyle = K.bright; ctx.fillText( fit( ctx, u.slice( host.length ), maxw - ( hx - tx ) - ctx.measureText( host ).width ), hx + ctx.measureText( host ).width, ty );

		} else {

			const r = this.route, txt = r ? routeText( r ) : '';
			const host = 'github.com';
			ctx.fillStyle = K.dim; ctx.fillText( '⛨ ', tx, ty );
			const hx = tx + ctx.measureText( '⛨ ' ).width;
			ctx.fillStyle = K.dim; ctx.fillText( host, hx, ty );
			ctx.fillStyle = K.bright; ctx.fillText( fit( ctx, txt.slice( host.length ), maxw - ( hx - tx ) - ctx.measureText( host ).width ), hx + ctx.measureText( host ).width, ty );

		}

		ctx.textBaseline = 'alphabetic';
		this.chromeHits.push( { x: ax, y, w: aw, h, key, act: { fn: () => this.focusAddress() }, tip: 'Type an address: the desk keyboard or your own' } );
		const rx = ax + aw + 14;
		if ( live ) {

			// the bookmarks, and the real page
			this._button( ctx, rx, y, 132, h, 'GitHub', { fn: () => this.navigate( 'github.com/Ramnet-Lab' ) }, { size: 18, key: 'bm:gh', tip: 'github.com/Ramnet-Lab' } );
			this._button( ctx, rx + 138, y, 160, h, 'CyberWatch', { fn: () => this.navigate( 'cyberwatch24.com' ) }, { size: 18, key: 'bm:cw', tip: 'cyberwatch24.com' } );
			const open = /^https:\/\//.test( R.page.url ) ? R.page.url : null;
			this._button( ctx, W - 140, y, 124, h, 'Open  ↗', open ? { open } : null, { size: 19, dim: ! open, key: 'open', tip: open || '' } );
			this._sweep( ctx, R.open && ( ! R.live || R.page.loading ) );
			return;

		}
		// the API allowance and the real-page button
		const g = this.gh;
		const rem = g.rate.remaining, lim = g.rate.limit || 60, wait = g.waitS;
		ctx.font = MONO( 15, 500 ); ctx.textBaseline = 'middle';
		const tone = wait > 0 ? K.amber : rem !== null && rem < 15 ? K.amber : K.green;
		ctx.fillStyle = tone;
		ctx.beginPath(); ctx.arc( rx + 8, ty - 9, 5, 0, Math.PI * 2 ); ctx.fill();
		ctx.fillStyle = K.text;
		ctx.fillText( `API ${ rem === null ? '--' : rem }/${ lim }`, rx + 20, ty - 9 );
		ctx.fillStyle = K.dim;
		ctx.fillText( wait > 0 ? `paused ${ Math.floor( wait / 60 ) }:${ String( wait % 60 ).padStart( 2, '0' ) }` : 'no sign-in', rx + 20, ty + 11 );
		ctx.textBaseline = 'alphabetic';
		this.chromeHits.push( { x: rx, y, w: 150, h, key: 'rate', act: null, tip: 'Public GitHub API: 60 calls an hour without signing in. Visited pages are cached on the ship.' } );
		this._button( ctx, W - 290, y, 274, h, 'Open on github.com  ↗', this.route ? { open: this.url } : null, { size: 19, key: 'open', tip: this.url } );
		this._sweep( ctx, t && t.loading );

	}

	// loading: a light sweeping along the bar's lower edge
	_sweep( ctx, on ) {

		if ( on ) {

			const p = ( this.t * 0.9 ) % 1, x0 = - 300 + p * ( W + 300 );
			const gr = ctx.createLinearGradient( x0, 0, x0 + 300, 0 );
			gr.addColorStop( 0, 'rgba(140,240,255,0)' ); gr.addColorStop( 0.5, 'rgba(140,240,255,0.95)' ); gr.addColorStop( 1, 'rgba(140,240,255,0)' );
			ctx.fillStyle = gr; ctx.fillRect( 0, TOP - 3, W, 3 );

		}

	}

	_paintStatus( ctx, t ) {

		ctx.fillStyle = K.chrome;
		ctx.fillRect( 0, BOT, W, STATUS_H );
		ctx.fillStyle = K.rule; ctx.fillRect( 0, BOT, W, 1 );
		ctx.font = MONO( 14 ); ctx.textBaseline = 'middle';
		if ( this.isLive ) { this._liveStatus( ctx ); return; }
		const s = this.hoverStatus || ( t && t.loading ? this.status : '' ) || ( this.addr.focus ? 'Enter opens · Esc stands up · Tab switches tabs' : 'Click a link, or type: the desk keys and your own keyboard both work · Esc stands up' );
		ctx.fillStyle = this.hoverStatus ? K.link : K.dim;
		ctx.fillText( fit( ctx, s, W - 520 ), 16, BOT + STATUS_H / 2 + 1 );
		ctx.textAlign = 'right'; ctx.fillStyle = K.dim;
		ctx.fillText( `public GitHub API · ${ this.gh.calls } calls this session`, W - 16, BOT + STATUS_H / 2 + 1 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

	_paintPage( ctx, t ) {

		if ( t && t.live ) { this._paintLive( ctx ); return; }
		ctx.save();
		ctx.beginPath(); ctx.rect( 0, TOP, W, BOT - TOP ); ctx.clip();
		if ( ! t || ! this.lay ) {

			ctx.font = SANS( 26, 600 ); ctx.fillStyle = K.dim; ctx.textAlign = 'center';
			ctx.fillText( t && t.loading ? 'Contacting GitHub…' : this.started ? '' : 'HOLO BROWSER  ·  standing by', W / 2, ( TOP + BOT ) / 2 );
			if ( ! this.started ) { ctx.font = SANS( 20 ); ctx.fillText( 'Take the seat at the desk to open GitHub', W / 2, ( TOP + BOT ) / 2 + 40 ); }
			ctx.textAlign = 'left';
			ctx.restore();
			return;

		}

		const sc = t.scroll, y0 = sc - 40, y1 = sc + ( BOT - TOP ) + 40;
		ctx.translate( 0, TOP - sc );
		for ( const c of this.lay.cmds ) {

			if ( c.yb < y0 || c.yt > y1 ) continue;
			drawCmd( ctx, c, this.hoverKey );

		}

		ctx.restore();
		// the scrollbar
		const view = BOT - TOP, total = this.lay.h;
		if ( total > view ) {

			const x = W - SB_W, th = Math.max( 40, view * view / total ), ty = TOP + ( view - th ) * ( sc / ( total - view ) );
			ctx.fillStyle = 'rgba(60,140,180,0.25)'; ctx.fillRect( x, TOP, SB_W, view );
			ctx.fillStyle = this.hoverKey === 'sb' ? K.accent : 'rgba(140,220,255,0.6)'; rr( ctx, x + 3, ty, SB_W - 6, th, 5 ); ctx.fill();
			this.chromeHits.push( { x, y: TOP, w: SB_W, h: ty - TOP, key: 'sb:up', act: { fn: () => this.scrollBy( - view + 40 ) } } );
			this.chromeHits.push( { x, y: ty + th, w: SB_W, h: TOP + view - ty - th, key: 'sb:dn', act: { fn: () => this.scrollBy( view - 40 ) } } );

		}

	}

	// the live page: the relay's last frame in the page area, and a card over it whenever the session is not running. The pane is
	// additive light, so a light page ( white ground, dark text ) would glow as a pale slab with see-through text: it is turned to a
	// dark page by inverting its lightness ( keeping its hues ), then tinted toward the hologram's cyan. A dark page is drawn as it is.
	// The relay asks for dark pages ( prefers-color-scheme: dark ), so this is the fallback for what stays light: raw text, images
	_paintLive( ctx ) {

		const R = this.relay, ph = BOT - TOP;
		if ( R.frame ) {

			if ( this._lumFor !== R.frame ) { this._lumFor = R.frame; this._invert = lightFrame( R.frame ); }
			ctx.save();
			ctx.globalAlpha = R.live ? 0.92 : 0.35;
			if ( this._invert ) ctx.filter = 'invert(1) hue-rotate(180deg)';
			ctx.drawImage( R.frame, 0, TOP, W, ph );
			ctx.filter = 'none';
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'multiply';
			ctx.fillStyle = 'rgb(150,225,255)';
			ctx.fillRect( 0, TOP, W, ph );
			ctx.restore();

		}
		if ( R.live && R.frame ) return;
		const cx = W / 2, cy = TOP + ph / 2;
		const [ head, sub ] = liveCard( R );
		ctx.fillStyle = 'rgba(14,58,84,0.55)'; rr( ctx, cx - 430, cy - 110, 860, 220, 14 ); ctx.fill();
		ctx.strokeStyle = K.rule; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.textAlign = 'center';
		ctx.font = SANS( 30, 600 ); ctx.fillStyle = K.bright; ctx.fillText( head, cx, cy - 46 );
		ctx.font = SANS( 20 ); ctx.fillStyle = K.dim; ctx.fillText( fit( ctx, sub, 800 ), cx, cy - 8 );
		ctx.textAlign = 'left';
		const again = ! R.open && R.state !== 'rate';
		if ( again ) this._button( ctx, cx - 290, cy + 30, 270, 50, R.state === 'off' ? 'Open live browser' : 'Try again', { fn: () => this._liveConnect() }, { size: 20, key: 'live:again' } );
		this._button( ctx, again ? cx + 20 : cx - 135, cy + 30, 270, 50, 'Browse with the API', { fn: () => { const i = this.tabs.findIndex( ( x ) => ! x.live ); if ( i >= 0 ) { this.cur = i; this._layFor = null; } } }, { size: 20, key: 'live:api' } );

	}

	_liveStatus( ctx ) {

		const R = this.relay, y = BOT + STATUS_H / 2 + 1;
		const bl = R.blocked && Date.now() - R.blocked.at < 5000 ? R.blocked : null;
		let s, col = K.dim;
		if ( bl ) { s = ( BLOCK_TEXT[ bl.reason ] || 'Not available here' ) + ( bl.url ? ': ' + bl.url : '' ); col = K.amber; }
		else if ( R.live && R.idleLeft < 30 ) { s = `Still there? The live browser closes in ${ Math.ceil( R.idleLeft ) } s without input`; col = K.amber; }
		else if ( R.error && R.error.code === 'navigation' && R.live ) { s = 'The page did not load'; col = K.amber; }
		else if ( this.hoverStatus ) { s = this.hoverStatus; col = K.link; }
		else s = R.live ? 'Live: click, scroll and type into the page · Ctrl L the address · Esc stands up' : LIVE_STATE[ R.state ] || '';
		ctx.font = MONO( 14 ); ctx.textBaseline = 'middle'; ctx.fillStyle = col;
		ctx.fillText( fit( ctx, s, W - 520 ), 16, y );
		ctx.textAlign = 'right'; ctx.fillStyle = K.dim;
		ctx.fillText( 'live browser on the ship\'s relay · signed out' + ( R.sid ? ' · ' + R.sid.slice( 0, 8 ) : '' ), W - 16, y );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

	// ---------------------------------------------------------------------------------------------------- layout

	_layout( ctx, page ) {

		const L = new Lay( ctx );
		L.y = 26;
		for ( const it of page.items || [] ) layItem( L, it );
		L.y += 60;
		return { h: L.y, cmds: L.cmds, hits: L.hits };

	}

}

// ------------------------------------------------------------------------------------------------------ the layout machinery


function drawCmd( ctx, c, hoverKey ) {

	const hov = c.key && c.key === hoverKey;
	switch ( c.t ) {

		case 'text':
			ctx.font = c.f; ctx.fillStyle = hov && c.hc ? c.hc : c.c;
			ctx.fillText( c.s, c.x, c.y );
			if ( c.u || ( hov && c.key ) ) { const w = ctx.measureText( c.s ).width; ctx.fillRect( c.x, c.y + 3, w, 1.5 ); }
			break;
		case 'rect':
			ctx.fillStyle = hov && c.hc ? c.hc : c.c;
			if ( c.r ) { rr( ctx, c.x, c.y, c.w, c.h, c.r ); ctx.fill(); } else ctx.fillRect( c.x, c.y, c.w, c.h );
			if ( c.s ) { ctx.strokeStyle = c.s; ctx.lineWidth = c.lw || 1.2; if ( c.r ) ctx.stroke(); else ctx.strokeRect( c.x, c.y, c.w, c.h ); }
			break;
		case 'dot':
			ctx.fillStyle = c.c; ctx.beginPath(); ctx.arc( c.x, c.y, c.r, 0, Math.PI * 2 ); ctx.fill();
			if ( c.s ) { ctx.strokeStyle = c.s; ctx.lineWidth = c.lw || 2; ctx.stroke(); }
			break;
		case 'clip':
			ctx.save(); ctx.beginPath(); ctx.rect( c.x, c.yt, c.w, c.yb - c.yt ); ctx.clip();
			for ( const d of c.cmds ) drawCmd( ctx, d, hoverKey );
			ctx.restore();
			break;

	}

}

class Lay {

	constructor( ctx ) { this.ctx = ctx; this.cmds = []; this.hits = []; this.y = 0; this.n = 0; }
	text( s, x, y, f, c, extra = {} ) { this.ctx.font = f; const w = this.ctx.measureText( s ).width; const sz = parseFloat( /(\d+)px/.exec( f )[ 1 ] ); this.cmds.push( { t: 'text', s, x, y, f, c, yt: y - sz, yb: y + 5, ...extra } ); return w; }
	rect( x, y, w, h, c, extra = {} ) { this.cmds.push( { t: 'rect', x, y, w, h, c, yt: y, yb: y + h, ...extra } ); }
	dot( x, y, r, c, extra = {} ) { this.cmds.push( { t: 'dot', x, y, r, c, yt: y - r, yb: y + r, ...extra } ); }
	hit( x, y, w, h, act, tip ) { const key = 'h' + ( this.n ++ ); this.hits.push( { x, y, w, h, act, key, tip } ); return key; }
	measure( s, f ) { this.ctx.font = f; return this.ctx.measureText( s ).width; }

}

// inline spans flowed into lines at x .. x + w from L.y; returns nothing, advances L.y. size: px; lh: line height
function flow( L, spans, x, w, { size = 19, lh = 29, color = K.text, weight = 400, sans = true } = {} ) {

	const runs = []; // per word: { s, f, c, w, href, code, img, br }
	for ( const sp of spans || [] ) {

		const f = sp.code ? MONO( size - 3 ) : sans ? SANS( size, sp.b ? 600 : weight, !! sp.i ) : MONO( size, sp.b ? 600 : weight );
		const c = sp.href ? K.link : sp.code ? K.accent : sp.s ? K.dim : color;
		if ( sp.img ) { runs.push( { s: '▣ ' + sp.text, f: SANS( size - 3, 600 ), c: sp.href ? K.link : K.dim, href: sp.href, img: true } ); continue; }
		const parts = sp.text.split( /(\n| +)/ );
		for ( const p of parts ) {

			if ( p === '' ) continue;
			if ( p === '\n' ) { runs.push( { br: true } ); continue; }
			runs.push( { s: p, f, c, href: sp.href, code: sp.code, sp: / +/.test( p ) && ! sp.code } );

		}

	}

	let lx = x, line = [];
	const lines = [ line ];
	for ( const r of runs ) {

		if ( r.br ) { line = []; lines.push( line ); lx = x; continue; }
		r.w = L.measure( r.s, r.f ) + ( r.img ? 18 : r.code ? 10 : 0 );
		if ( r.sp && lx === x ) continue; // no leading space
		if ( lx + r.w > x + w && lx > x && ! r.sp ) { line = []; lines.push( line ); lx = x; }
		if ( r.w > w ) { // a word longer than the line: cut by characters
			let s = r.s;
			while ( s ) { let n = s.length; while ( n > 1 && L.measure( s.slice( 0, n ), r.f ) > x + w - lx ) n --; line.push( { ...r, s: s.slice( 0, n ), x: lx, w: L.measure( s.slice( 0, n ), r.f ) } ); s = s.slice( n ); if ( s ) { line = []; lines.push( line ); lx = x; } else lx += L.measure( line[ line.length - 1 ].s, r.f ); }
			continue;
		}

		line.push( { ...r, x: lx } );
		lx += r.w;

	}

	for ( const ln of lines ) {

		const by = L.y + lh * 0.72;
		// a link's words share one hit and one hover key per line
		let cur = null;
		for ( const r of ln ) {

			if ( r.sp && r === ln[ ln.length - 1 ] ) continue;
			let key;
			if ( r.href ) {

				if ( cur && cur.href === r.href && cur.x1 >= r.x - 12 ) { cur.hit.w = r.x + r.w - cur.hit.x; cur.x1 = r.x + r.w; key = cur.key; }
				else { key = L.hit( r.x, L.y, r.w, lh, { href: r.href } ); cur = { href: r.href, key, hit: L.hits[ L.hits.length - 1 ], x1: r.x + r.w }; }

			} else cur = null;
			if ( r.code ) L.rect( r.x + 1, L.y + lh * 0.12, r.w - 2, lh * 0.76, K.code, { r: 5 } );
			if ( r.img ) L.rect( r.x + 1, L.y + lh * 0.1, r.w - 4, lh * 0.8, K.box, { r: 6, s: K.rule } );
			L.text( r.s, r.x + ( r.img ? 8 : r.code ? 5 : 0 ), by, r.f, r.c, key ? { key, hc: K.bright } : {} );

		}

		L.y += lh;

	}

}

const sectionHead = ( L, label, icon = '▤' ) => {

	L.y += 18;
	L.rect( PAD, L.y, CW, 46, K.box, { r: 8, s: K.rule } );
	L.text( icon + '  ' + label, PAD + 18, L.y + 30, SANS( 19, 600 ), K.bright );
	L.y += 62;

};

function layItem( L, it ) {

	const x = PAD, w = CW;
	switch ( it.t ) {

		case 'h': {

			const size = [ 0, 36, 29, 24, 21, 19, 18 ][ it.level ] || 19;
			L.y += it.level <= 2 ? 22 : 14;
			flow( L, it.inl, x, w, { size, lh: size * 1.35, color: K.bright, weight: 600 } );
			if ( it.level <= 2 ) { L.rect( x, L.y + 4, w, 1.5, K.rule ); L.y += 14; } else L.y += 6;
			break;

		}

		case 'p': flow( L, it.inl, x, w ); L.y += 14; break;
		case 'li': {

			const ind = 30 + it.depth * 28;
			const by = L.y + 29 * 0.72;
			L.text( it.mark, x + ind - ( it.mark === '•' ? 18 : 26 ), by, SANS( 19, 600 ), it.mark === '☑' ? K.green : K.dim );
			flow( L, it.inl, x + ind, w - ind );
			L.y += 4;
			break;

		}

		case 'quote': {

			const y0 = L.y;
			flow( L, it.inl, x + 26, w - 26, { color: K.dim } );
			L.rect( x + 4, y0 + 2, 4, L.y - y0 - 4, K.ruleHi );
			L.y += 14;
			break;

		}

		case 'hr': L.y += 12; L.rect( x, L.y, w, 2, K.rule ); L.y += 18; break;
		case 'gap': L.y += it.h || 20; break;
		case 'code': {

			const lines = highlightLines( it.text.replace( /\n+$/, '' ), codeLang( it.lang ) ).slice( 0, 400 );
			const lh = 24, h = lines.length * lh + 28, y0 = L.y;
			L.rect( x, y0, w, h, K.code, { r: 8, s: K.rule } );
			const inner = [];
			const sub = new Lay( L.ctx ); sub.cmds = inner;
			lines.forEach( ( toks, i ) => { let cx = x + 18; for ( const tk of toks ) { const f = MONO( 15.5 ); cx += sub.text( tk.text, cx, y0 + 14 + lh * ( i + 0.72 ), f, TOK[ tk.k ] || K.text ); if ( cx > x + w ) break; } } );
			L.cmds.push( { t: 'clip', x: x + 4, w: w - 8, yt: y0, yb: y0 + h, cmds: inner } );
			L.y += h + 18;
			break;

		}

		case 'table': {

			const cols = Math.max( ...it.rows.map( ( r ) => r.length ) );
			const nat = new Array( cols ).fill( 60 );
			for ( const r of it.rows ) r.forEach( ( c, i ) => { nat[ i ] = Math.max( nat[ i ], Math.min( 520, L.measure( c.map( ( s ) => s.text ).join( '' ), SANS( 18 ) ) + 30 ) ); } );
			const tot = nat.reduce( ( a, b ) => a + b, 0 ), cw = nat.map( ( n ) => n * Math.min( 1, w / tot ) );
			it.rows.forEach( ( r, ri ) => {

				const y0 = L.y;
				let maxY = y0;
				let cx = x;
				for ( let i = 0; i < cols; i ++ ) {

					L.y = y0 + 8;
					flow( L, r[ i ] || [], cx + 12, cw[ i ] - 24, { size: 18, lh: 26, color: ri === 0 ? K.bright : K.text, weight: ri === 0 ? 600 : 400 } );
					maxY = Math.max( maxY, L.y + 8 );
					cx += cw[ i ];

				}

				if ( ri === 0 ) L.rect( x, y0, cx - x, maxY - y0, K.box );
				L.rect( x, maxY, cx - x, 1, K.rule );
				let lx = x; for ( let i = 0; i <= cols; i ++ ) { L.rect( lx, y0, 1, maxY - y0, K.rule ); lx += cw[ i ] || 0; }
				L.y = maxY;

			} );
			L.y += 18;
			break;

		}

		case 'section': sectionHead( L, it.text ); break;
		case 'note': {

			const tone = { warn: K.amber, ok: K.green, closed: K.red, merged: K.purple, info: K.accent }[ it.tone ] || K.accent;
			const y0 = L.y; L.y += 12;
			const cmds0 = L.cmds.length;
			flow( L, [ { text: it.text } ], x + 26, w - 44, { size: 18, lh: 27 } );
			L.y += 12;
			L.cmds.splice( cmds0, 0, { t: 'rect', x, y: y0, w, h: L.y - y0, c: 'rgba(40,110,150,0.25)', s: tone, r: 8, lw: 1.5, yt: y0, yb: L.y } );
			L.rect( x, y0, 5, L.y - y0, tone, { r: 2 } );
			L.y += 16;
			break;

		}

		case 'userhead': {

			const u = it.u, y0 = L.y + 10, cx = x + 92, cy = y0 + 92;
			// the account's sigil: no photo is loaded ( the hologram draws nothing it did not make ): an orbit and the initials
			L.dot( cx, cy, 86, 'rgba(40,140,190,0.35)', { s: K.ruleHi, lw: 3 } );
			L.dot( cx, cy, 64, 'rgba(20,80,110,0.2)', { s: K.rule, lw: 1.5 } );
			L.dot( cx + 64 * Math.cos( 0.7 ), cy - 64 * Math.sin( 0.7 ), 8, K.accent );
			L.ctx.font = SANS( 52, 600 );
			const ini = ( u.name || u.login ).split( /[\s-]+/ ).map( ( s ) => s[ 0 ] ).join( '' ).slice( 0, 2 ).toUpperCase();
			L.text( ini, cx - L.measure( ini, SANS( 52, 600 ) ) / 2, cy + 18, SANS( 52, 600 ), K.bright );
			const tx = x + 220;
			L.y = y0;
			if ( u.name ) { L.text( u.name, tx, L.y + 40, SANS( 36, 600 ), K.bright ); L.y += 50; }
			L.text( u.login + ( u.type === 'Organization' ? '   ·   Organization' : '' ), tx, L.y + 30, SANS( 24 ), K.dim ); L.y += 46;
			if ( u.bio ) { flow( L, [ { text: u.bio } ], tx, w - 220, { size: 20, lh: 29 } ); L.y += 6; }
			const meta = [];
			if ( u.company ) meta.push( [ '⌬ ' + u.company ] );
			if ( u.location ) meta.push( [ '⌖ ' + u.location ] );
			let mx = tx;
			for ( const [ s ] of meta ) mx += L.text( s, mx, L.y + 22, SANS( 18 ), K.text ) + 30;
			if ( u.blog ) {

				const href = /^https?:\/\//i.test( u.blog ) ? u.blog : 'https://' + u.blog;
				const ok = /^https:\/\/[^\s<>"']+$/i.test( href ) || /^http:\/\/[^\s<>"']+$/i.test( href );
				if ( ok ) { const key = L.hit( mx, L.y, L.measure( '⇗ ' + u.blog, SANS( 18 ) ), 30, { open: href } ); L.text( '⇗ ' + u.blog, mx, L.y + 22, SANS( 18 ), K.link, { key, hc: K.bright } ); }

			}

			L.y += 34;
			L.text( `◉ ${ num( u.followers ) } followers   ·   ${ num( u.following ) } following   ·   ${ num( u.repos ) } public repositories`, tx, L.y + 22, SANS( 18 ), K.dim );
			L.y = Math.max( L.y + 40, y0 + 200 );
			break;

		}

		case 'repohead': {

			const r = it.r;
			L.y += 8;
			const f = SANS( 32 ), fb = SANS( 32, 600 );
			let cx = x;
			const ko = L.hit( cx, L.y, L.measure( r.owner, f ), 44, { route: { kind: 'user', owner: r.owner, tab: 'overview' } } );
			cx += L.text( r.owner, cx, L.y + 34, f, K.link, { key: ko, hc: K.bright } );
			cx += L.text( ' / ', cx, L.y + 34, f, K.dim );
			const kn = L.hit( cx, L.y, L.measure( r.name, fb ), 44, { route: it.route } );
			cx += L.text( r.name, cx, L.y + 34, fb, K.link, { key: kn, hc: K.bright } ) + 16;
			for ( const b of [ r.visibility, r.archived ? 'Archived' : '', r.fork ? 'Fork' : '' ].filter( Boolean ) ) {

				const bw = L.measure( b, SANS( 15, 600 ) ) + 22;
				L.rect( cx, L.y + 12, bw, 28, 'rgba(0,0,0,0)', { r: 14, s: b === 'Archived' ? K.amber : K.ruleHi, lw: 1.5 } );
				L.text( b, cx + 11, L.y + 32, SANS( 15, 600 ), b === 'Archived' ? K.amber : K.dim );
				cx += bw + 10;

			}

			// the counters, right aligned
			const stats = `★ ${ num( r.stars ) }   ⑂ ${ num( r.forks ) }   ◉ ${ num( r.watchers ) }`;
			L.text( stats, x + w - L.measure( stats, SANS( 20, 600 ) ), L.y + 34, SANS( 20, 600 ), K.text );
			L.y += 56;
			if ( r.parent ) {

				const p = r.parent.split( '/' );
				const s = 'forked from ' + r.parent;
				const key = L.hit( x, L.y, L.measure( s, SANS( 17 ) ), 26, { route: { kind: 'repo', owner: p[ 0 ], repo: p[ 1 ] } } );
				L.text( s, x, L.y + 18, SANS( 17 ), K.dim, { key, hc: K.link } ); L.y += 30;

			}

			if ( r.desc ) { flow( L, [ { text: r.desc } ], x, w, { size: 20, lh: 30 } ); L.y += 4; }
			if ( r.homepage && /^https?:\/\/[^\s<>"']+$/i.test( r.homepage ) ) {

				const key = L.hit( x, L.y, L.measure( '⇗ ' + r.homepage, SANS( 18, 600 ) ), 28, { open: r.homepage } );
				L.text( '⇗ ' + r.homepage, x, L.y + 20, SANS( 18, 600 ), K.link, { key, hc: K.bright } ); L.y += 32;

			}

			if ( r.topics.length ) {

				let tx = x; L.y += 4;
				for ( const t of r.topics ) {

					const tw = L.measure( t, SANS( 16, 600 ) ) + 24;
					if ( tx + tw > x + w ) { tx = x; L.y += 36; }
					const key = L.hit( tx, L.y, tw, 30, { route: { kind: 'search', q: 'topic:' + t, type: 'repositories' } } );
					L.rect( tx, L.y, tw, 30, 'rgba(60,150,200,0.32)', { r: 15, key, hc: K.boxHi } );
					L.text( t, tx + 12, L.y + 21, SANS( 16, 600 ), K.link );
					tx += tw + 8;

				}

				L.y += 42;

			}

			const bits = [ r.lang && `● ${ r.lang }`, r.license && `⚖ ${ r.license }`, r.branch && `⎇ ${ r.branch }`, r.pushed && `updated ${ agoShort( r.pushed ) }` ].filter( Boolean );
			L.text( bits.join( '     ' ), x, L.y + 20, SANS( 17 ), K.dim );
			L.y += 34;
			break;

		}

		case 'tabs': {

			L.y += 8;
			let tx = x;
			for ( const t of it.items ) {

				const label = t.label + ( t.count ? `  ${ num( t.count ) }` : '' ), tw = L.measure( label, SANS( 19, 600 ) ) + 36;
				const key = L.hit( tx, L.y, tw, 44, { route: t.route } );
				L.rect( tx, L.y, tw, 44, t.on ? 'rgba(60,150,200,0.28)' : 'rgba(0,0,0,0)', { r: 8, key, hc: K.boxHi } );
				L.text( label, tx + 18, L.y + 29, SANS( 19, 600 ), t.on ? K.bright : K.text );
				if ( t.on ) L.rect( tx + 6, L.y + 44, tw - 12, 3.5, K.amber, { r: 2 } );
				tx += tw + 6;

			}

			L.y += 48;
			L.rect( x, L.y, w, 1.5, K.rule );
			L.y += 16;
			break;

		}

		case 'crumb': {

			let cx = x;
			L.y += 4;
			it.parts.forEach( ( p, i ) => {

				const last = i === it.parts.length - 1, f = SANS( 20, i === 0 || last ? 600 : 400 );
				const key = last ? null : L.hit( cx, L.y, L.measure( p.label, f ), 30, { route: p.route } );
				cx += L.text( p.label, cx, L.y + 22, f, last ? K.bright : K.link, key ? { key, hc: K.bright } : {} );
				if ( ! last ) cx += L.text( ' / ', cx, L.y + 22, SANS( 20 ), K.dim );

			} );
			L.y += 40;
			break;

		}

		case 'files': {

			const rows = it.up ? [ { name: '..', dir: true, route: it.up, up: true }, ...it.rows ] : it.rows;
			const rh = 40, y0 = L.y;
			L.rect( x, y0, w, rows.length * rh + 2, 'rgba(30,100,140,0.18)', { r: 8, s: K.rule } );
			rows.forEach( ( f, i ) => {

				const y = y0 + 1 + i * rh;
				if ( i ) L.rect( x + 1, y, w - 2, 1, K.rule );
				const key = L.hit( x, y, w, rh, { route: f.route } );
				L.rect( x + 2, y + 1, w - 4, rh - 2, 'rgba(0,0,0,0)', { key, hc: K.box } );
				L.text( f.dir ? '▸' : '·', x + 20, y + 27, SANS( 20, 600 ), f.dir ? K.accent : K.dim );
				L.text( f.name + ( f.dir && ! f.up ? '/' : '' ), x + 48, y + 27, SANS( 19, f.dir ? 600 : 400 ), f.dir ? K.link : K.text, { key, hc: K.bright } );
				if ( ! f.dir && Number.isFinite( f.size ) ) { const s = bytes( f.size ); L.text( s, x + w - 20 - L.measure( s, MONO( 14 ) ), y + 26, MONO( 14 ), K.dim ); }
				else if ( f.sub ) L.text( f.sub, x + w - 20 - L.measure( f.sub, MONO( 14 ) ), y + 26, MONO( 14 ), K.dim );

			} );
			L.y = y0 + rows.length * rh + 22;
			break;

		}

		case 'rows': {

			if ( it.head ) { L.y += 6; L.text( it.head, x, L.y + 24, SANS( 21, 600 ), K.bright ); L.y += 40; }
			for ( const r of it.rows ) {

				const y0 = L.y;
				L.rect( x, y0, w, 1, K.rule );
				L.y += 12;
				let tx = x + 4;
				if ( r.icon ) tx += L.text( r.icon + '  ', tx, L.y + 24, SANS( 19, 600 ), r.tone === 'dim' ? K.dim : K.green );
				const f = r.mono ? SANS( 20, 600 ) : SANS( 21, 600 );
				const title = fitStr( L, r.title, f, w - ( tx - x ) - 320 );
				const key = L.hit( tx, L.y, L.measure( title, f ), 32, r.route ? { route: r.route } : { href: r.href } );
				tx += L.text( title, tx, L.y + 24, f, K.link, { key, hc: K.bright } ) + 12;
				if ( r.badge ) { const bw = L.measure( r.badge, SANS( 14, 600 ) ) + 18; L.rect( tx, L.y + 5, bw, 24, 'rgba(0,0,0,0)', { r: 12, s: K.ruleHi } ); L.text( r.badge, tx + 9, L.y + 22, SANS( 14, 600 ), K.dim ); }
				if ( r.right ) L.text( r.right, x + w - L.measure( r.right, r.mono ? MONO( 16 ) : SANS( 17 ) ), L.y + 23, r.mono ? MONO( 16 ) : SANS( 17 ), K.dim );
				L.y += 34;
				if ( r.sub ) { flow( L, [ { text: r.sub } ], x + 4, w - 8, { size: 17, lh: 25, color: K.dim } ); }
				if ( r.dot ) { L.dot( x + 12, L.y + 12, 7, r.dot.color ); L.text( r.dot.label, x + 26, L.y + 18, SANS( 16 ), K.dim ); L.y += 28; }
				L.y += 10;

			}

			L.rect( x, L.y, w, 1, K.rule );
			L.y += 20;
			break;

		}

		case 'langbar': {

			L.y += 6;
			let lx = x;
			for ( const l of it.langs ) { const lw = Math.max( 3, l.share * w ); L.rect( lx, L.y, lw - 2, 10, l.color, { r: 3 } ); lx += lw; }
			L.y += 24;
			let tx = x;
			for ( const l of it.langs ) {

				const s = `${ l.name } ${ ( l.share * 100 ).toFixed( 1 ) }%`, sw = L.measure( s, SANS( 16 ) ) + 40;
				if ( tx + sw > x + w ) { tx = x; L.y += 26; }
				L.dot( tx + 7, L.y + 11, 6, l.color );
				L.text( s, tx + 20, L.y + 17, SANS( 16 ), K.dim );
				tx += sw;

			}

			L.y += 38;
			break;

		}

		case 'src': {

			const head = `${ it.path.split( '/' ).pop() }   ·   ${ it.total } lines   ·   ${ bytes( it.size ) }${ it.cut ? '   ·   cut for the hologram' : '' }`;
			sectionHead( L, head, '⌸' );
			L.y -= 16;
			const lh = 23, n = it.lines.length, y0 = L.y, h = n * lh + 24, gut = String( n ).length * 10 + 30;
			L.rect( x, y0, w, h, K.code, { r: 8, s: K.rule } );
			// the long lines run under the pane's edge: the block is clipped
			const inner = [], sub = new Lay( L.ctx ); sub.cmds = inner;
			for ( let i = 0; i < n; i ++ ) {

				const by = y0 + 12 + lh * ( i + 0.74 ), num_ = String( i + 1 );
				sub.text( num_, x + gut - 14 - sub.measure( num_, MONO( 13 ) ), by, MONO( 13 ), K.dim );
				let cx = x + gut;
				for ( const tk of it.lines[ i ] ) { if ( cx > x + w - 10 ) break; cx += sub.text( tk.text, cx, by, MONO( 15 ), TOK[ tk.k ] || K.text ); }

			}

			L.rect( x + gut - 6, y0 + 6, 1, h - 12, K.rule );
			// one clip per 40 lines, so culling still skips what is off the pane
			for ( let i = 0; i < n; i += 40 ) {

				const ya = y0 + 12 + i * lh, yb = y0 + 12 + Math.min( n, i + 40 ) * lh;
				L.cmds.push( { t: 'clip', x, w: w - 6, yt: ya - 6, yb: yb + 6, cmds: inner.filter( ( c ) => c.yb > ya && c.yt < yb + 2 && c.yb <= yb + 6 ) } );

			}

			L.y = y0 + h + 20;
			break;

		}

		case 'diff': {

			const fl = it.file, y0 = L.y + 8;
			L.rect( x, y0, w, 42, K.box, { r: 8, s: K.rule } );
			const key = fl.route ? L.hit( x + 14, y0, L.measure( fl.name, MONO( 16, 600 ) ), 42, { route: fl.route } ) : null;
			L.text( fl.name, x + 14, y0 + 27, MONO( 16, 600 ), fl.route ? K.link : K.dim, key ? { key, hc: K.bright } : {} );
			const st = `+${ fl.add }  −${ fl.del }  ${ fl.status }`;
			L.text( st, x + w - 16 - L.measure( st, MONO( 15 ) ), y0 + 27, MONO( 15 ), K.dim );
			L.y = y0 + 46;
			const lh = 21, inner = [], sub = new Lay( L.ctx ); sub.cmds = inner;
			const yy = L.y;
			it.lines.forEach( ( l, i ) => {

				const y = yy + i * lh;
				if ( l.k === 'add' || l.k === 'del' ) inner.push( { t: 'rect', x, y, w, h: lh, c: l.k === 'add' ? K.add : K.del, yt: y, yb: y + lh } );
				sub.text( l.text, x + 14, y + lh * 0.75, MONO( 14 ), l.k === 'add' ? K.green : l.k === 'del' ? K.red : l.k === 'hunk' ? K.purple : K.text );

			} );
			L.cmds.push( { t: 'clip', x, w, yt: yy, yb: yy + it.lines.length * lh, cmds: inner } );
			L.y = yy + it.lines.length * lh + 18;
			break;

		}

		default: break;

	}

}

function fitStr( L, s, f, w ) { L.ctx.font = f; return fit( L.ctx, s, Math.max( 60, w ) ); }
const agoShort = ( iso ) => { const d = ( Date.now() - Date.parse( iso ) ) / 864e5; return ! Number.isFinite( d ) ? '' : d < 1 ? 'today' : d < 60 ? Math.floor( d ) + ' days ago' : d < 730 ? Math.floor( d / 30 ) + ' months ago' : Math.floor( d / 365 ) + ' years ago'; };

export const PANE = { W, H, TOP, BOT };

const LIVE_STATE = { off: 'Live browser', connecting: 'Connecting…', queued: 'Waiting for a browser', live: 'Live', busy: 'All live browsers busy', rate: 'Too many sessions', offline: 'Live browser unreachable', ended: 'Session ended' };
const END_TEXT = { idle: 'It closed after 2 minutes without input.', 'max-duration': 'Sessions last 15 minutes at most.', disconnected: 'The connection dropped.', crashed: 'The remote browser stopped.', 'browser-restart': 'The relay restarted its browser.', shutdown: 'The relay is restarting.', 'start-failed': 'The remote browser could not start.' };
const hostOf = ( u ) => String( u || '' ).replace( /^https?:\/\//, '' ).split( /[/?#]/ )[ 0 ];

function liveCard( R ) {

	switch ( R.state ) {

		case 'off': return [ 'Live browser', 'A real browser on the ship\'s relay: GitHub and CyberWatch, signed out' ];
		case 'connecting': return [ 'Connecting…', 'Opening a live browser on the relay' ];
		case 'queued': return [ 'Waiting for a browser', R.queue ? `Number ${ R.queue.position } of ${ R.queue.of } in the queue` : 'All browsers are in use' ];
		case 'live': return [ 'Live', 'Waiting for the first picture' ];
		case 'busy': return [ 'All live browsers are in use', 'Try again in a few minutes, or browse with the API meanwhile' ];
		case 'rate': return [ 'Too many live sessions from here', 'The relay allows a few an hour: browse with the API meanwhile' ];
		case 'ended': return [ 'The live session ended', END_TEXT[ R.endReason ] || 'Open a new one to carry on' ];
		default: return [ 'The live browser is out of reach', 'The relay did not answer: the API tabs still work' ];

	}

}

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
