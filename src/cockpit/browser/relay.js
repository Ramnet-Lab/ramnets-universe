// The live browser: a real Chromium on the holo relay ( a server of the project's own, PROTOCOL.md in the holo-relay repository ),
// streamed to the pane as JPEG frames over a WebSocket, with the pane's pointer and keys sent back. No credentials, no cookies: the
// visitor browses GitHub and CyberWatch signed out. The relay is the real gatekeeper for what loads; this client also refuses other
// hosts up front, so a typed address answers at once.
//
//   const r = new RelayClient( { url, WebSocket, decode, onChange } )
//   r.connect( { w, h, first } )   opens a session ( one per visitor )
//   r.hold( { w, h, first } )      keeps one open: reconnects by itself after any end or drop, backing off 2, 5, 15, then 60 s ( with
//                                  jitter ) while attempts fail; first may be a function ( the url to open each time ). r.release() lets go
//   r.retryNow()                   the next attempt at once ( the card's Re-enable ); r.retryIn its countdown, r.fails the failures in a row
//   r.setMode( 'standby' | 'active' ) standby streams about 1 fps at low quality with no idle timeout; active the full stream. An
//                                  active link with no input for nearly the relay's idle time drops to standby by itself ( no timeout )
//   r.state     'off' | 'connecting' | 'queued' | 'live' | 'busy' | 'rate' | 'offline' | 'ended'
//   r.frame     the last decoded frame ( an ImageBitmap or anything decode returned ), r.w, r.h its size; r.stale while it is from
//               an earlier session ( kept on screen while the link comes back )
//   r.page      { url, title, loading, canGoBack, canGoForward }, r.cursor, r.queue { position, of }, r.blocked { url, reason, at }
//   r.endReason, r.error { code, message }, r.idleLeft ( s of input left before the relay's idle timeout )
//   r.move( x, y ) ( sent once per tick ), r.click( x, y ), r.wheel( x, y, dy ), r.key( e ), r.text( s ), r.nav( text ),
//   r.back(), r.forward(), r.reload(), r.stop(), r.close(), r.tick( dt ) ( each frame: flushes the pointer, pings, the idle clock )
//   r.setAudio( on )               the page's sound on or off ( the relay stops sending when off; standby asks for it too while on )
//   site: 'code' ( GitHub and CyberWatch, the default ) or 'youtube' ( YouTube alone: the crew lounge's screen, LoungeScreen ). The
//   relay holds each visitor to one session per site, so the bridge's browser and the lounge's screen run side by side. A youtube
//   link also keeps r.media { time, duration, paused, full } ( the video on a watch page, or null; full: YouTube's full screen ); a
//   playing video counts as use, so an
//   untouched film never drops the link to standby
// onChange( what ): 'frame', 'state' or 'page' ( repaint ). onAudio( ms, seq, opus ): a sound packet ( type 0x02: capture ms since
// the session started, the newest frame's seq, one 20 ms Opus packet ). onReset(): a new session is opening, or the link let go.

export const RELAY_DEFAULT = 'wss://browser.ultronb.com/';

// the relay to use: ?relay=ws://localhost:8790/ overrides the default for development ( ws or wss only )
export function relayUrl( search = typeof location !== 'undefined' ? location.search : '' ) {

	try {

		const q = new URLSearchParams( search ).get( 'relay' );
		if ( q === 'off' ) return null;
		if ( q && /^wss?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test( q ) ) return q;

	} catch { /* no override */ }

	if ( typeof navigator !== 'undefined' && navigator.webdriver ) return null;
	return RELAY_DEFAULT;

}

// what the live browser may open, judged here before the relay judges it again: GitHub and CyberWatch over https ( or a bare host
// or path on them ), an owner/repo, or words ( a GitHub search ); for site 'youtube', YouTube's own pages ( and youtu.be links ) or
// words ( a YouTube search ). Returns null when allowed, else the relay's reason word
const HOSTS = /^(?:[a-z0-9-]+\.)*(?:github\.com|cyberwatch24\.com)$/i;
const YT_HOSTS = /^(?:(?:www\.)?youtube\.com|youtu\.be)$/i;
export function refuseTarget( text, site = 'code' ) {

	const s = String( text || '' ).trim();
	if ( ! s ) return 'bad-url';
	if ( /^[a-z][a-z0-9+.-]*:/i.test( s ) && ! /^https?:\/\//i.test( s ) ) return 'scheme';
	const hostish = /^https?:\/\//i.test( s ) || /^[^\s/]+\.[a-z]{2,}(?:[/:?#]|$)/i.test( s );
	if ( ! hostish ) return null; // owner/repo, or words to search
	let u;
	try { u = new URL( /^https?:\/\//i.test( s ) ? s : 'https://' + s ); } catch { return 'bad-url'; }
	if ( u.username || u.password ) return 'credentials-in-url';
	if ( /^\[|^\d+\.\d+\.\d+\.\d+$/.test( u.hostname ) ) return 'ip-literal';
	if ( u.port && u.port !== '443' ) return 'port';
	if ( ! ( site === 'youtube' ? YT_HOSTS : HOSTS ).test( u.hostname ) ) return 'host';
	return null;

}

export const BLOCK_TEXT = {
	host: 'Only GitHub and CyberWatch open here', login: 'Signing in is not available: you browse signed out', scheme: 'Only web pages open here',
	'ip-literal': 'Addresses by number do not open here', port: 'Only standard web addresses open here', 'credentials-in-url': 'Addresses with a password do not open here',
	method: 'Posting forms is not available here', download: 'Downloads are not available here', upload: 'Uploads are not available here', 'bad-url': 'That is not an address',
};

// the same for the lounge's YouTube screen
export const BLOCK_TEXT_YOUTUBE = { ...BLOCK_TEXT, host: 'Only YouTube plays here', login: 'Signing in is not available: you watch signed out', method: 'Posting forms is not available here' };

const MAX_UNACKED_DECODES = 2;
const PING_EVERY = 25; // s
const BACKOFF = [ 2, 5, 15, 60 ]; // s, after the 1st, 2nd, 3rd, 4th and later failed attempts in a row
const CONNECT_S = 20; // s an attempt may take to reach ready or the queue
const IDLE_MARGIN = 5; // s before the relay's idle timeout that an untouched active link drops to standby

// relayUrl() under automation ( navigator.webdriver: the test runner ) is null unless the page names a relay: tests never reach the
// real one ( they name a mock )

export class RelayClient {

	constructor( { url = relayUrl(), WebSocket: WS = typeof WebSocket !== 'undefined' ? WebSocket : null, decode = defaultDecode, onChange = null, random = Math.random, onAudio = null, onReset = null, site = 'code' } = {} ) {

		this.url = url;
		this.site = site === 'youtube' ? 'youtube' : 'code';
		this.media = null;
		this.caps = []; // what this session's relay can do beyond the basics ( its ready message's caps, e.g. 'media-cmd' )
		this.WS = WS;
		this.decode = decode;
		this.onChange = onChange;
		this.state = url && WS ? 'off' : 'offline';
		this.ws = null;
		this.frame = null; this.w = 0; this.h = 0;
		this.page = { url: '', title: '', loading: false, canGoBack: false, canGoForward: false };
		this.cursor = 'default';
		this.queue = null; this.blocked = null; this.error = null; this.endReason = null;
		this.idleS = 120; this.idleLeft = 120; this.sid = '';
		this._move = null; this._pingT = 0; this._decoding = 0; this._gen = 0; this._pendingNav = null;
		this.random = random;
		this.onAudio = onAudio; this.onReset = onReset; this.audioWant = true; this.audioInfo = null;
		this.keep = null; this.fails = 0; this.retryIn = 0; this._connT = 0;
		this.want = 'active'; this.sent = 'active'; this.stale = false;

	}

	get available() { return !! ( this.url && this.WS ); }
	get live() { return this.state === 'live'; }
	get open() { return this.state === 'connecting' || this.state === 'queued' || this.state === 'live'; }

	connect( { w = 1280, h = 800, first = '' } = {} ) {

		if ( this.open || ! this.available ) return false;
		this._set( 'connecting' );
		this.error = null; this.endReason = null; this.blocked = null; this.queue = null;
		this.stale = !! this.frame; // the last picture stays up until the new session's first
		this.sent = 'active'; this._connT = 0; this.audioInfo = null; this.media = null; this.caps = [];
		if ( this.onReset ) this.onReset();
		const gen = ++ this._gen;
		const q = new URLSearchParams( { w: String( Math.round( w ) ), h: String( Math.round( h ) ) } );
		if ( this.site !== 'code' ) q.set( 'site', this.site );
		if ( first ) q.set( 'url', first );
		let ws;
		try { ws = new this.WS( this.url + ( this.url.includes( '?' ) ? '&' : '?' ) + q.toString() ); } catch { this._set( 'offline' ); return false; }
		ws.binaryType = 'arraybuffer';
		this.ws = ws;
		ws.onmessage = ( e ) => { if ( gen === this._gen ) this._message( e.data ); };
		ws.onclose = ( e ) => { if ( gen === this._gen ) this._closed( e && e.code ); };
		ws.onerror = () => {};
		return true;

	}

	// keep a session open ( each frame while wanted ): the first hold connects at once
	hold( opts ) {

		if ( ! this.keep ) { this.retryIn = 0; this.fails = 0; }
		this.keep = opts;

	}

	release() { this.keep = null; this.close(); }

	retryNow() {

		this.retryIn = 0;
		if ( this.keep && ! this.open ) this._connectKept();

	}

	_connectKept() {

		const k = this.keep;
		this.connect( { w: k.w, h: k.h, first: typeof k.first === 'function' ? k.first() : k.first } );

	}

	// the next attempt's delay, for the failure just counted
	_backoff( s ) {

		let i = Math.min( this.fails, BACKOFF.length - 1 );
		if ( s === 'rate' ) i = Math.max( i, 2 ); // rate limited: not sooner than 15 s
		this.fails ++;
		return BACKOFF[ i ] * ( 0.8 + 0.4 * this.random() );

	}

	setMode( m ) {

		if ( m !== 'standby' && m !== 'active' ) return;
		if ( m === 'active' && this.want !== 'active' ) this.idleLeft = this.idleS; // sitting down counts as activity
		this.want = m;
		this._syncMode();

	}

	get mode() { return this.want === 'active' && this.idleLeft > IDLE_MARGIN ? 'active' : 'standby'; }

	_syncMode() {

		const m = this.mode;
		if ( ! this.live || m === this.sent ) return;
		if ( this._send( m === 'standby' ? { t: m, audio: this.audioWant } : { t: m } ) ) { this.sent = m; this._emit( 'page' ); }

	}

	setAudio( on ) {

		on = !! on;
		if ( on === this.audioWant ) return;
		this.audioWant = on;
		if ( ! this.live ) return;
		this._send( { t: 'audio', on } );
		if ( this.sent === 'standby' ) this._send( { t: 'standby', audio: on } ); // standby's own choice follows
		this._emit( 'page' );

	}

	close() {

		this._gen ++;
		this._pendingNav = null;
		if ( this.onReset ) this.onReset();
		const ws = this.ws;
		this.ws = null;
		if ( ws ) try { ws.close( 1000 ); } catch { /* already closed */ }
		if ( this.open ) this._set( 'off' );

	}

	_set( s ) {

		if ( s === this.state ) return;
		this.state = s;
		if ( this.keep && ( s === 'ended' || s === 'offline' || s === 'busy' || s === 'rate' ) ) this.retryIn = this._backoff( s );
		this._emit( 'state' );

	}

	_emit( what ) { if ( this.onChange ) this.onChange( what ); }

	_send( m ) {

		const ws = this.ws;
		if ( ! ws || ws.readyState !== 1 ) return false;
		try { ws.send( JSON.stringify( m ) ); return true; } catch { return false; }

	}

	_message( d ) {

		if ( typeof d !== 'string' ) { this._frame( d ); return; }
		let m;
		try { m = JSON.parse( d ); } catch { return; }
		if ( ! m || typeof m.t !== 'string' ) return;
		switch ( m.t ) {

			case 'queue': this.queue = { position: m.position | 0, of: m.of | 0 }; this._set( 'queued' ); this._emit( 'state' ); break;
			case 'ready':
				this.sid = String( m.sid || '' ); this.w = m.w | 0; this.h = m.h | 0;
				this.idleS = this.idleLeft = Math.max( 10, Number( m.idleS ) || 120 );
				this.queue = null; this.audioInfo = m.audio || null; this.caps = Array.isArray( m.caps ) ? m.caps.map( String ) : [];
				this._set( 'live' );
				if ( ! this.audioWant ) this._send( { t: 'audio', on: false } ); // sessions start with sound on
				this._syncMode();
				if ( this._pendingNav ) { this._send( { t: 'nav', url: this._pendingNav } ); this._pendingNav = null; }
				break;
			case 'state':
				if ( String( m.url || '' ) !== this.page.url ) this.media = null; // another page: the last film's report is not this one's
				this.page = { url: String( m.url || '' ), title: String( m.title || '' ), loading: !! m.loading, canGoBack: !! m.canGoBack, canGoForward: !! m.canGoForward };
				this._emit( 'page' ); break;
			case 'mode': if ( m.mode === 'standby' || m.mode === 'active' ) { this.sent = m.mode; this._syncMode(); } break; // the server's switch ( input ends standby there too )
			case 'cursor': this.cursor = String( m.cursor || 'default' ); break;
			case 'blocked': this.blocked = { url: String( m.url || '' ), reason: String( m.reason || 'host' ), at: Date.now() }; this._emit( 'page' ); break;
			case 'resized': this.w = m.w | 0; this.h = m.h | 0; break;
			case 'media': {

				const num = ( x ) => Number.isFinite( x ) && x >= 0 ? x : null;
				const time = num( m.time );
				this.media = time === null ? null : { time, duration: num( m.duration ), paused: !! m.paused, full: !! m.full, at: Date.now() };
				if ( this.media && ! this.media.paused ) { this.idleLeft = this.idleS; this._syncMode(); } // a playing film is in use
				this._emit( 'page' );
				break;

			}
			case 'error':
				this.error = { code: String( m.code || '' ), message: String( m.message || '' ) };
				if ( m.code === 'busy' ) this._set( 'busy' );
				else if ( m.code === 'rate-limited' ) this._set( 'rate' );
				else if ( m.code === 'start-failed' ) this._set( 'offline' );
				else this._emit( 'page' ); // navigation: the page did not load
				break;
			case 'end': this.endReason = String( m.reason || 'disconnected' ); this._set( m.reason === 'start-failed' ? 'offline' : 'ended' ); break;
			default: break;

		}

	}

	async _frame( buf ) {

		const d = ArrayBuffer.isView( buf ) ? new Uint8Array( buf.buffer, buf.byteOffset, buf.byteLength ) : Object.prototype.toString.call( buf ) === '[object ArrayBuffer]' ? new Uint8Array( buf ) : null; // ( any realm's )
		if ( d && d.length > 9 && d[ 0 ] === 2 ) { // sound: no ack
			if ( this.onAudio ) { const v = new DataView( d.buffer, d.byteOffset, d.byteLength ); this.onAudio( v.getUint32( 5 ), v.getUint32( 1 ), d.subarray( 9 ) ); }
			return;
		}
		if ( ! d || d.length < 6 || d[ 0 ] !== 1 ) return;
		const seq = new DataView( d.buffer, d.byteOffset, d.byteLength ).getUint32( 1 );
		if ( this._decoding >= MAX_UNACKED_DECODES ) { this._send( { t: 'ack', seq } ); return; } // dropped: acked, so the stream never stalls
		this._decoding ++;
		const gen = this._gen;
		let img = null;
		try { img = await this.decode( d.subarray( 5 ) ); } catch { img = null; }
		this._decoding --;
		if ( gen !== this._gen ) { if ( img && img.close ) img.close(); return; }
		this._send( { t: 'ack', seq } );
		if ( ! img ) return;
		if ( this.frame && this.frame.close ) this.frame.close();
		this.frame = img;
		if ( this.live ) { this.stale = false; this.fails = 0; }
		this._emit( 'frame' );

	}

	_closed( code ) {

		this.ws = null;
		if ( code === 4503 ) this._set( 'busy' );
		else if ( code === 4429 ) this._set( 'rate' );
		else if ( this.state === 'live' || this.state === 'queued' ) { this.endReason = this.endReason || 'disconnected'; this._set( 'ended' ); }
		else if ( this.state === 'connecting' ) this._set( 'offline' );

	}

	// ---- input ( viewport px )

	_input() { this.idleLeft = this.idleS; this._syncMode(); }

	move( x, y ) { if ( this.live ) this._move = [ x, y ]; }

	click( x, y, mods ) {

		if ( ! this.live ) return;
		this._move = null;
		this._input();
		const m = { x, y, button: 'left', clicks: 1, mods: mods || undefined };
		this._send( { t: 'mouse', type: 'down', buttons: 1, ...m } );
		this._send( { t: 'mouse', type: 'up', buttons: 0, ...m } );

	}

	wheel( x, y, dy ) {

		if ( ! this.live ) return;
		this._input();
		this._send( { t: 'wheel', x, y, dx: 0, dy: Math.max( - 2000, Math.min( 2000, dy ) ) } );

	}

	// a key { key, code, shift, ctrl, meta, alt }: a lone character goes as text ( the desk's keys have no physical state ), the rest
	// as a down and an up. On a youtube link every key is a down and an up: YouTube's own keys ( k, space, f, j, l, the arrows ) act
	// on keydown, which text never fires ( the relay still types the character into a focused field )
	key( e ) {

		if ( ! this.live ) return;
		this._input();
		const mods = { shift: !! e.shift, ctrl: !! e.ctrl, alt: !! e.alt, meta: !! e.meta };
		if ( e.key && e.key.length === 1 && ! e.ctrl && ! e.meta && ! e.alt && this.site !== 'youtube' ) this._send( { t: 'text', text: e.key } );
		else { this._send( { t: 'key', type: 'down', key: e.key, code: e.code, mods } ); this._send( { t: 'key', type: 'up', key: e.key, code: e.code, mods } ); }

	}

	text( s ) {

		if ( ! this.live ) return;
		s = String( s || '' ).slice( 0, 1000 );
		if ( s ) { this._input(); this._send( { t: 'text', text: s } ); }

	}

	// go to what was typed; refused here first ( returns the reason ) as the relay would
	nav( text ) {

		const why = refuseTarget( text, this.site );
		if ( why ) { this.blocked = { url: String( text ), reason: why, at: Date.now() }; this._emit( 'page' ); return why; }
		const url = String( text ).trim().slice( 0, 2000 );
		if ( this.live ) { this._input(); this._send( { t: 'nav', url } ); } else if ( this.open ) this._pendingNav = url; // sent once ready
		return null;

	}

	// a command straight to the page's film player ( act: 'toggle', 'play', 'pause', 'full', 'unfull' ), whatever has the page's focus.
	// Only where the relay says it can ( caps 'media-cmd' ): false otherwise, and the caller presses the player's keys instead
	mediaCmd( act ) {

		if ( ! this.live || ! this.caps.includes( 'media-cmd' ) || ! /^(toggle|play|pause|full|unfull)$/.test( act ) ) return false;
		this._input();
		return this._send( { t: 'media', act } );

	}

	back() { if ( this.live ) { this._input(); this._send( { t: 'back' } ); } }
	forward() { if ( this.live ) { this._input(); this._send( { t: 'forward' } ); } }
	reload() { if ( this.live ) { this._input(); this._send( { t: 'reload' } ); } }
	stop() { if ( this.live ) { this._input(); this._send( { t: 'stop' } ); } }

	tick( dt ) {

		if ( this.keep && ! this.open ) { this.retryIn -= dt; if ( this.retryIn <= 0 ) this._connectKept(); }
		if ( ! this.ws ) return;
		// an attempt that hangs: dropped, and counted as a failure
		if ( this.state === 'connecting' ) {

			this._connT += dt;
			if ( this._connT > CONNECT_S ) { const ws = this.ws; this._gen ++; this.ws = null; try { ws.close( 1000 ); } catch { /* gone */ } this._set( 'offline' ); return; }

		}
		if ( this._move && this.live ) { this._send( { t: 'mouse', type: 'move', x: this._move[ 0 ], y: this._move[ 1 ], button: 'none', buttons: 0 } ); this._move = null; }
		this._pingT -= dt;
		if ( this._pingT <= 0 ) { this._pingT = PING_EVERY; this._send( { t: 'ping', ts: Date.now() } ); }
		if ( this.live && this.want === 'active' ) { this.idleLeft = Math.max( 0, this.idleLeft - dt ); this._syncMode(); } // untouched: to standby

	}

}

function defaultDecode( bytes ) {

	return createImageBitmap( new Blob( [ bytes ], { type: 'image/jpeg' } ) );

}
