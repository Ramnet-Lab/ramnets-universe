// The holo browser's live mode in node ( node test/holo-browser-relay.mjs ): the relay client ( src/cockpit/browser/relay.js ) against a
// mock WebSocket server speaking the holo relay's protocol v1. Nothing here touches the network. Exit code 1 on a failure.
import { RelayClient, relayUrl, refuseTarget, RELAY_DEFAULT } from '../src/cockpit/browser/relay.js';

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };
const tick = () => new Promise( ( r ) => setTimeout( r, 0 ) );

// a mock socket: records what the client sends; the test plays the server through it
class MockWS {

	static last = null;
	constructor( url ) { this.url = url; this.readyState = 1; this.sent = []; this.closed = null; MockWS.last = this; }
	send( s ) { this.sent.push( JSON.parse( s ) ); }
	close( code ) { this.closed = code; this.readyState = 3; }
	// the server's side
	msg( m ) { this.onmessage( { data: JSON.stringify( m ) } ); }
	frame( seq, bytes = [ 0xff, 0xd8, 0xff ] ) { const b = new Uint8Array( 5 + bytes.length ); b[ 0 ] = 1; new DataView( b.buffer ).setUint32( 1, seq ); b.set( bytes, 5 ); this.onmessage( { data: b.buffer } ); }
	end( code ) { this.readyState = 3; this.onclose( { code } ); }
	of( t ) { return this.sent.filter( ( m ) => m.t === t ); }

}
const decode = async ( bytes ) => ( { jpeg: bytes.length, close() { this.closed = true; } } );
const client = () => { const ch = []; const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode, onChange: ( w ) => ch.push( w ) } ); r.changes = ch; return r; };

// ---- config and the client's own refusals
check( 'relayUrl: the default, and ?relay= for development ( ws and wss only ), ?relay=off for none',
	relayUrl( '' ) === RELAY_DEFAULT && relayUrl( '?relay=ws://localhost:8790/' ) === 'ws://localhost:8790/' && relayUrl( '?relay=javascript:alert(1)' ) === RELAY_DEFAULT && relayUrl( '?relay=https://x.org/' ) === RELAY_DEFAULT && relayUrl( '?relay=off' ) === null );
{

	const ok = [ 'github.com/Ramnet-Lab', 'https://github.com/x/y', 'gist.github.com/u', 'cyberwatch24.com', 'https://www.cyberwatch24.com/feed', 'Ramnet-Lab/ramnets-universe', 'webgpu engine' ];
	const bad = { 'example.com': 'host', 'https://evil.example/github.com': 'host', 'github.com.evil.example': 'host', 'javascript:alert(1)': 'scheme', 'file:///etc/passwd': 'scheme', 'https://user:pw@github.com/': 'credentials-in-url', 'https://140.82.112.3/': 'ip-literal', 'https://github.com:8443/': 'port', '': 'bad-url' };
	const wrongOk = ok.filter( ( s ) => refuseTarget( s ) !== null ), wrongBad = Object.entries( bad ).filter( ( [ s, why ] ) => refuseTarget( s ) !== why ).map( ( [ s, why ] ) => `${ s } -> ${ refuseTarget( s ) } ( want ${ why } )` );
	check( 'refuseTarget: GitHub, CyberWatch, owner/repo and words pass', ! wrongOk.length, wrongOk.join( ', ' ) );
	check( 'refuseTarget: other hosts, schemes, IPs, ports and credentials are refused with the relay\'s reason', ! wrongBad.length, wrongBad.join( '; ' ) );

}

// ---- a session
{

	const r = client();
	r.connect( { w: 1152, h: 500, first: 'github.com/Ramnet-Lab' } );
	const ws = MockWS.last;
	const q = new URL( ws.url ).searchParams;
	check( 'connect: the viewport and first page ride the query; binary frames as array buffers', q.get( 'w' ) === '1152' && q.get( 'h' ) === '500' && q.get( 'url' ) === 'github.com/Ramnet-Lab' && ws.binaryType === 'arraybuffer' && r.state === 'connecting', ws.url );
	r.click( 10, 10 ); r.nav( 'cyberwatch24.com' );
	check( 'before ready: no input is sent; a nav waits for ready', ! ws.sent.length, JSON.stringify( ws.sent ) );
	ws.msg( { t: 'queue', position: 2, of: 3 } );
	check( 'queue: the position is kept', r.state === 'queued' && r.queue.position === 2 && r.queue.of === 3 );
	ws.msg( { t: 'ready', sid: 'abc123', w: 1152, h: 500, maxFps: 24, idleS: 120, maxS: 900 } );
	check( 'ready: live, the viewport kept, the waiting nav sent', r.state === 'live' && r.w === 1152 && r.h === 500 && ws.of( 'nav' ).length === 1 && ws.of( 'nav' )[ 0 ].url === 'cyberwatch24.com' );
	ws.msg( { t: 'state', url: 'https://github.com/Ramnet-Lab', title: 'Ramnet-Lab', loading: false, canGoBack: true, canGoForward: false } );
	check( 'state: the page is kept', r.page.url === 'https://github.com/Ramnet-Lab' && r.page.canGoBack && ! r.page.canGoForward && r.changes.includes( 'page' ) );
	ws.frame( 7 ); await tick(); await tick();
	check( 'frame: decoded, kept and acknowledged with its seq', r.frame && r.frame.jpeg === 3 && ws.of( 'ack' ).some( ( a ) => a.seq === 7 ) && r.changes.includes( 'frame' ) );
	const old = r.frame; ws.frame( 8 ); await tick(); await tick();
	check( 'frame: the previous picture is released', old.closed === true && ws.of( 'ack' ).some( ( a ) => a.seq === 8 ) );
	ws.sent.length = 0;
	r.move( 5, 6 ); r.move( 50, 60 ); r.tick( 0.016 );
	check( 'pointer: moves go once per tick, the last one', ws.of( 'mouse' ).length === 1 && ws.of( 'mouse' )[ 0 ].x === 50 && ws.of( 'mouse' )[ 0 ].type === 'move' );
	ws.sent.length = 0;
	r.click( 100, 200 );
	const m = ws.of( 'mouse' );
	check( 'click: down then up at the same point, left button', m.length === 2 && m[ 0 ].type === 'down' && m[ 1 ].type === 'up' && m[ 0 ].x === 100 && m[ 1 ].y === 200 && m[ 0 ].button === 'left' && m[ 0 ].buttons === 1 );
	ws.sent.length = 0;
	r.wheel( 10, 20, 99999 ); r.key( { key: 'g', code: 'KeyG' } ); r.key( { key: 'Enter', code: 'Enter' } ); r.key( { key: 'a', code: 'KeyA', ctrl: true } ); r.text( 'pasted\ntext' );
	const w = ws.of( 'wheel' )[ 0 ], keys = ws.of( 'key' ), texts = ws.of( 'text' );
	check( 'wheel: clamped to 2000', w && w.dy === 2000 && w.x === 10 );
	check( 'keys: a character as text; Enter and Ctrl A as down and up with mods', texts[ 0 ].text === 'g' && keys.length === 4 && keys[ 0 ].key === 'Enter' && keys[ 0 ].type === 'down' && keys[ 1 ].type === 'up' && keys[ 2 ].mods.ctrl === true && texts[ 1 ].text === 'pasted\ntext', JSON.stringify( ws.sent ) );
	ws.sent.length = 0;
	const why = r.nav( 'example.com' );
	check( 'nav: a refused host never reaches the relay, and shows as blocked', why === 'host' && ! ws.of( 'nav' ).length && r.blocked.reason === 'host' );
	r.back(); r.forward(); r.reload();
	check( 'history: back, forward, reload', ws.sent.map( ( x ) => x.t ).join( ',' ) === 'back,forward,reload' );
	ws.msg( { t: 'blocked', url: 'https://github.com/login', reason: 'login' } );
	check( 'blocked from the relay: kept with its reason', r.blocked.reason === 'login' && r.blocked.url === 'https://github.com/login' );
	r.idleLeft = 31; r.tick( 2 );
	check( 'idle: the clock runs down without input, and input resets it', r.idleLeft < 30 && ( r.click( 1, 1 ), r.idleLeft === 120 ) );
	ws.msg( { t: 'end', reason: 'idle' } ); ws.end( 1000 );
	check( 'end: ended with the reason', r.state === 'ended' && r.endReason === 'idle' );
	r.click( 1, 1 );
	check( 'after the end: no input is sent, and nothing reconnects by itself', ws.of( 'mouse' ).length === 2 && MockWS.last === ws );

}

// ---- busy, rate limited, unreachable
{

	let r = client(); r.connect(); let ws = MockWS.last;
	ws.msg( { t: 'error', code: 'busy', message: 'full' } ); ws.end( 4503 );
	check( 'busy: error busy then close 4503', r.state === 'busy' );
	r = client(); r.connect(); ws = MockWS.last; ws.end( 4429 );
	check( 'rate limited: close 4429', r.state === 'rate' );
	r = client(); r.connect(); ws = MockWS.last; ws.end( 1006 );
	check( 'unreachable: closed before ready ( a refused origin, no server )', r.state === 'offline' );
	r = new RelayClient( { url: 'wss://relay.test/', WebSocket: class { constructor() { throw new Error( 'no' ); } } } ); r.connect();
	check( 'unreachable: the socket cannot even open', r.state === 'offline' );
	r = new RelayClient( { url: null, WebSocket: MockWS } );
	check( 'no relay configured: not available', ! r.available && r.connect() === false );

}

// ---- frames do not pile up
{

	const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode: () => new Promise( () => {} ) } );
	r.connect(); const ws = MockWS.last; ws.msg( { t: 'ready', sid: 's', w: 100, h: 50, idleS: 120 } );
	for ( let i = 0; i < 5; i ++ ) ws.frame( i );
	check( 'frames: at most two decodes in flight; a dropped frame is still acked', r._decoding === 2 && ws.of( 'ack' ).map( ( a ) => a.seq ).join() === '2,3,4' );
	r.close();
	check( 'close: a normal close, back to off', ws.closed === 1000 && r.state === 'off' );

}

console.log( fails ? `${ fails } failure(s)` : 'all passed' );
process.exit( fails ? 1 : 0 );
