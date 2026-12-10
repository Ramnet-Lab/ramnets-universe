// The live browser: a real Chromium on the holo relay ( a server of the project's own, PROTOCOL.md in the holo-relay repository ),
// streamed to the pane as JPEG frames over a WebSocket, with the pane's pointer and keys sent back. No credentials, no cookies: the
// visitor browses GitHub and CyberWatch signed out. The relay is the real gatekeeper for what loads; this client also refuses other
// hosts up front, so a typed address answers at once.
//
//   const r = new RelayClient( { url, WebSocket, decode, onChange } )
//   r.connect( { w, h, first } )   opens a session ( one per visitor; reconnects only when asked: the relay allows a few an hour )
//   r.state     'off' | 'connecting' | 'queued' | 'live' | 'busy' | 'rate' | 'offline' | 'ended'
//   r.frame     the last decoded frame ( an ImageBitmap or anything decode returned ), r.w, r.h its size
//   r.page      { url, title, loading, canGoBack, canGoForward }, r.cursor, r.queue { position, of }, r.blocked { url, reason, at }
//   r.endReason, r.error { code, message }, r.idleLeft ( s of input left before the relay's idle timeout )
//   r.move( x, y ) ( sent once per tick ), r.click( x, y ), r.wheel( x, y, dy ), r.key( e ), r.text( s ), r.nav( text ),
//   r.back(), r.forward(), r.reload(), r.stop(), r.close(), r.tick( dt ) ( each frame: flushes the pointer, pings, the idle clock )
// onChange( what ): 'frame', 'state' or 'page' ( repaint ).

export const RELAY_DEFAULT = 'wss://browser.ultronb.com/';

// the relay to use: ?relay=ws://localhost:8790/ overrides the default for development ( ws or wss only )
export function relayUrl( search = typeof location !== 'undefined' ? location.search : '' ) {

	try {

		const q = new URLSearchParams( search ).get( 'relay' );
		if ( q === 'off' ) return null;
		if ( q && /^wss?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test( q ) ) return q;

	} catch { /* no override */ }

	return RELAY_DEFAULT;

}

// what the live browser may open, judged here before the relay judges it again: GitHub and CyberWatch over https ( or a bare host
// or path on them ), an owner/repo, or words ( a GitHub search ). Returns null when allowed, else the relay's reason word
const HOSTS = /^(?:[a-z0-9-]+\.)*(?:github\.com|cyberwatch24\.com)$/i;
export function refuseTarget( text ) {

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
	if ( ! HOSTS.test( u.hostname ) ) return 'host';
	return null;

}

export const BLOCK_TEXT = {
	host: 'Only GitHub and CyberWatch open here', login: 'Signing in is not available: you browse signed out', scheme: 'Only web pages open here',
	'ip-literal': 'Addresses by number do not open here', port: 'Only standard web addresses open here', 'credentials-in-url': 'Addresses with a password do not open here',
	method: 'Posting forms is not available here', download: 'Downloads are not available here', upload: 'Uploads are not available here', 'bad-url': 'That is not an address',
};

const MAX_UNACKED_DECODES = 2;
const PING_EVERY = 25; // s

export class RelayClient {

	constructor( { url = relayUrl(), WebSocket: WS = typeof WebSocket !== 'undefined' ? WebSocket : null, decode = defaultDecode, onChange = null } = {} ) {

		this.url = url;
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

	}

	get available() { return !! ( this.url && this.WS ); }
	get live() { return this.state === 'live'; }
	get open() { return this.state === 'connecting' || this.state === 'queued' || this.state === 'live'; }

	connect( { w = 1280, h = 800, first = '' } = {} ) {

		if ( this.open || ! this.available ) return false;
		this._set( 'connecting' );
		this.error = null; this.endReason = null; this.blocked = null; this.queue = null; this.frame = null;
		const gen = ++ this._gen;
		const q = new URLSearchParams( { w: String( Math.round( w ) ), h: String( Math.round( h ) ) } );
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

	close() {

		this._gen ++;
		this._pendingNav = null;
		const ws = this.ws;
		this.ws = null;
		if ( ws ) try { ws.close( 1000 ); } catch { /* already closed */ }
		if ( this.open ) this._set( 'off' );

	}

	_set( s ) {

		if ( s === this.state ) return;
		this.state = s;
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
				this.queue = null; this._set( 'live' );
				if ( this._pendingNav ) { this._send( { t: 'nav', url: this._pendingNav } ); this._pendingNav = null; }
				break;
			case 'state':
				this.page = { url: String( m.url || '' ), title: String( m.title || '' ), loading: !! m.loading, canGoBack: !! m.canGoBack, canGoForward: !! m.canGoForward };
				this._emit( 'page' ); break;
			case 'cursor': this.cursor = String( m.cursor || 'default' ); break;
			case 'blocked': this.blocked = { url: String( m.url || '' ), reason: String( m.reason || 'host' ), at: Date.now() }; this._emit( 'page' ); break;
			case 'resized': this.w = m.w | 0; this.h = m.h | 0; break;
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

		const d = buf instanceof ArrayBuffer ? new Uint8Array( buf ) : buf instanceof Uint8Array ? buf : null;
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

	_input() { this.idleLeft = this.idleS; }

	move( x, y ) { if ( this.live ) this._move = [ x, y ]; }

	click( x, y, mods ) {

		if ( ! this.live ) return;
		this._move = null;
		const m = { x, y, button: 'left', clicks: 1, mods: mods || undefined };
		this._send( { t: 'mouse', type: 'down', buttons: 1, ...m } );
		this._send( { t: 'mouse', type: 'up', buttons: 0, ...m } );
		this._input();

	}

	wheel( x, y, dy ) {

		if ( ! this.live ) return;
		this._send( { t: 'wheel', x, y, dx: 0, dy: Math.max( - 2000, Math.min( 2000, dy ) ) } );
		this._input();

	}

	// a key { key, code, shift, ctrl, meta, alt }: a lone character goes as text ( the desk's keys have no physical state ), the rest
	// as a down and an up
	key( e ) {

		if ( ! this.live ) return;
		const mods = { shift: !! e.shift, ctrl: !! e.ctrl, alt: !! e.alt, meta: !! e.meta };
		if ( e.key && e.key.length === 1 && ! e.ctrl && ! e.meta && ! e.alt ) this._send( { t: 'text', text: e.key } );
		else { this._send( { t: 'key', type: 'down', key: e.key, code: e.code, mods } ); this._send( { t: 'key', type: 'up', key: e.key, code: e.code, mods } ); }
		this._input();

	}

	text( s ) {

		if ( ! this.live ) return;
		s = String( s || '' ).slice( 0, 1000 );
		if ( s ) { this._send( { t: 'text', text: s } ); this._input(); }

	}

	// go to what was typed; refused here first ( returns the reason ) as the relay would
	nav( text ) {

		const why = refuseTarget( text );
		if ( why ) { this.blocked = { url: String( text ), reason: why, at: Date.now() }; this._emit( 'page' ); return why; }
		const url = String( text ).trim().slice( 0, 2000 );
		if ( this.live ) { this._send( { t: 'nav', url } ); this._input(); } else if ( this.open ) this._pendingNav = url; // sent once ready
		return null;

	}

	back() { if ( this.live ) { this._send( { t: 'back' } ); this._input(); } }
	forward() { if ( this.live ) { this._send( { t: 'forward' } ); this._input(); } }
	reload() { if ( this.live ) { this._send( { t: 'reload' } ); this._input(); } }
	stop() { if ( this.live ) { this._send( { t: 'stop' } ); this._input(); } }

	tick( dt ) {

		if ( ! this.ws ) return;
		if ( this._move && this.live ) { this._send( { t: 'mouse', type: 'move', x: this._move[ 0 ], y: this._move[ 1 ], button: 'none', buttons: 0 } ); this._move = null; }
		this._pingT -= dt;
		if ( this._pingT <= 0 ) { this._pingT = PING_EVERY; this._send( { t: 'ping', ts: Date.now() } ); }
		if ( this.live ) {

			const before = Math.ceil( this.idleLeft );
			this.idleLeft = Math.max( 0, this.idleLeft - dt );
			if ( this.idleLeft < 30 && Math.ceil( this.idleLeft ) !== before ) this._emit( 'page' ); // the "still there?" countdown

		}

	}

}

function defaultDecode( bytes ) {

	return createImageBitmap( new Blob( [ bytes ], { type: 'image/jpeg' } ) );

}
