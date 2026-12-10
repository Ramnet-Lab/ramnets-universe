// The holo browser's pane logic in node ( node test/holo-browser-unit.mjs ): the Quantum Link's card wording for every state of the
// relay client, and the pane ( BrowserScreen ) on a mock relay held open as HoloBrowser holds it: it reconnects by itself after every
// end reason with the backoff, the last picture stays up while it does, the card shows only after several failures, Re-enable ( button
// or Enter ) tries at once, standby and active switch, the two tabs share one session, and the GitHub tab follows the system. The canvas
// is a stub: nothing is painted here ( test/holo-browser.js paints it in a browser ). Exit code 1 on a failure.
import { existsSync } from 'node:fs';

// a canvas that takes every call and draws nothing
const ctx2d = new Proxy( {}, { get: ( o, k ) => k in o ? o[ k ] : k === 'measureText' ? ( s ) => ( { width: String( s ).length * 9 } ) : k === 'createLinearGradient' ? () => ( { addColorStop() {} } ) : typeof k === 'string' ? () => {} : undefined, set: ( o, k, v ) => { o[ k ] = v; return true; } } );
globalThis.OffscreenCanvas = class { constructor( w, h ) { this.width = w; this.height = h; } getContext() { return ctx2d; } };
const { BrowserScreen } = await import( '../src/cockpit/browser/BrowserScreen.js' );
const { linkCard } = await import( '../src/cockpit/browser/linkCard.js' );
const { RelayClient } = await import( '../src/cockpit/browser/relay.js' );

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };

class MockWS {

	static all = [];
	constructor( url ) { this.url = url; this.readyState = 1; this.sent = []; MockWS.all.push( this ); }
	send( s ) { this.sent.push( JSON.parse( s ) ); }
	close() { this.readyState = 3; }
	msg( m ) { this.onmessage( { data: JSON.stringify( m ) } ); }
	end( code ) { this.readyState = 3; this.onclose( { code } ); }
	of( t ) { return this.sent.filter( ( m ) => m.t === t ); }
	get first() { return new URL( this.url ).searchParams.get( 'url' ); }

}
const make = ( login ) => { const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode: async () => ( {} ), random: () => 0.5 } ); return [ new BrowserScreen( r, 1, { login } ), r ]; };
// as HoloBrowser.frame does: hold the link ( its first page from the pane ), the mode, the clock
const frame = ( p, r, dt = 0.016, mode = 'standby' ) => { const [ w, h ] = p.liveSize; r.hold( { w, h, first: () => p.firstUrl() } ); r.setMode( mode ); r.tick( dt ); p.update( dt ); };
const pic = async ( ws, seq = 1 ) => { const b = new Uint8Array( 9 ); b[ 0 ] = 1; new DataView( b.buffer ).setUint32( 1, seq ); ws.onmessage( { data: b.buffer } ); await new Promise( ( f ) => setTimeout( f, 0 ) ); };
const wait = ( p, r, s ) => { for ( let t = 0; t < s; t += 0.25 ) frame( p, r, 0.25 ); };
const ready = ( ws ) => ws.msg( { t: 'ready', sid: 's1', w: 1152, h: 500, maxFps: 24, idleS: 120, maxS: 900 } );
const page = ( ws, url, extra = {} ) => ws.msg( { t: 'state', url, title: url, loading: false, canGoBack: false, canGoForward: false, ...extra } );

// ---- the card's words
{

	const at = ( state, more = {} ) => linkCard( { available: true, state, ...more } );
	const all = [ 'off', 'connecting', 'queued', 'live', 'busy', 'rate', 'offline', 'ended' ].map( ( s ) => at( s ) );
	check( 'card: every state speaks of the Quantum Link, never a session or the API', all.every( ( [ h ] ) => /Quantum Link/.test( h ) ) && ! all.flat().some( ( s ) => /session ended|API/i.test( s ) ), JSON.stringify( all ) );
	check( 'card: an idle, capped or dropped session has timed out', [ 'idle', 'max-duration', 'disconnected', 'crashed' ].every( ( r ) => at( 'ended', { endReason: r } )[ 0 ] === 'Quantum Link timed out' ) );
	check( 'card: offline, and busy with the queue position', at( 'offline' )[ 0 ] === 'Quantum Link offline' && at( 'busy' )[ 0 ] === 'Quantum Link busy' && /2 of 3/.test( at( 'queued', { queue: { position: 2, of: 3 } } )[ 1 ] ) );
	check( 'card: no relay configured reads offline', linkCard( { available: false, state: 'off' } )[ 0 ] === 'Quantum Link offline' );
	check( 'no API path: the GitHub API client and its page loaders are gone', ! [ 'github', 'pages', 'routes', 'markdown', 'highlight' ].some( ( f ) => existsSync( new URL( `../src/cockpit/browser/${ f }.js`, import.meta.url ) ) ) );

}

// ---- the pane on a mock relay, held open
{

	const [ p, r ] = make( 'Ramnet-Lab' );
	p.draw();
	check( 'pane: two tabs, GitHub on the system\'s account and CyberWatch; nothing connects until the link is held', p.tabs.map( ( t ) => t.label ).join() === 'GitHub,CyberWatch' && p.tabs[ 0 ].url === 'https://github.com/Ramnet-Lab' && ! MockWS.all.length );
	check( 'standby screen: before any picture the pane shows the standby screen, not the card', p.view === 'standby' );
	frame( p, r );
	let ws = MockWS.all.at( - 1 );
	check( 'held: the link opens at once, on the GitHub tab\'s page', MockWS.all.length === 1 && ws.first === 'https://github.com/Ramnet-Lab' && r.state === 'connecting' );
	ready( ws );
	check( 'standby: away from the desk the session is asked for standby once ready', ws.of( 'standby' ).length === 1 && ! ws.of( 'active' ).length );
	frame( p, r, 0.016, 'active' );
	check( 'active: seated, it asks for the full stream', ws.of( 'active' ).length === 1 && r.mode === 'active' );
	frame( p, r, 0.016, 'standby' ); frame( p, r, 0.016, 'active' );
	check( 'standby and active switch each time, and only on a change', ws.of( 'standby' ).length === 2 && ws.of( 'active' ).length === 2 );
	// the server's mode message is the truth: input ended standby there, so no active is sent again
	ws.sent.length = 0; ws.msg( { t: 'mode', mode: 'standby' } ); r.tick( 0.016 );
	check( 'mode: the server says standby while the operator wants active: the client asks for active again', ws.of( 'active' ).length === 1 );
	ws.sent.length = 0; ws.msg( { t: 'mode', mode: 'active' } ); r.tick( 0.016 );
	check( 'mode: confirmed active, nothing more is sent', ! ws.of( 'active' ).length && ! ws.of( 'standby' ).length );
	ws.sent.length = 0;
	frame( p, r, 0.016, 'standby' ); frame( p, r, 0.016, 'active' ); frame( p, r, 0.016, 'standby' ); frame( p, r, 0.016, 'active' );
	frame( p, r, 0.016, 'standby' ); frame( p, r, 0.016, 'active' );
	// an untouched active link drops to standby before the relay's idle timeout, and input wakes it
	for ( let t = 0; t < 116; t += 0.5 ) { r.tick( 0.5 ); }
	check( 'active, untouched: it drops to standby before the idle timeout ( no timing out )', ws.of( 'standby' ).length === 4 && r.mode === 'standby' && r.live );
	r.click( 3, 3 );
	check( 'input wakes it: active again before the click', ws.sent.at( - 3 )?.t === 'active' && r.mode === 'active' );
	await pic( ws );
	page( ws, 'https://github.com/Ramnet-Lab' );
	check( 'a picture: the page shows', p.view === 'page' && r.fails === 0 );
	p.selectTab( 1 );
	check( 'tabs: CyberWatch navigates the one session ( no second socket )', MockWS.all.length === 1 && ws.of( 'nav' ).at( - 1 )?.url === 'https://cyberwatch24.com' );
	page( ws, 'https://github.com/Ramnet-Lab', { title: 'late' } ); // a late state of the page on its way out
	page( ws, 'https://www.cyberwatch24.com/feed' );
	p.selectTab( 0 );
	check( 'tabs: each tab remembers its last page', ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/Ramnet-Lab' && p.tabs[ 1 ].url === 'https://www.cyberwatch24.com/feed' && p.tabs[ 0 ].url === 'https://github.com/Ramnet-Lab' );
	page( ws, 'https://github.com/Ramnet-Lab/' );
	ws.sent.length = 0;
	p.setLogin( 'octo-sys' );
	check( 'system: a change moves the GitHub tab when it is on the old system\'s page', ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/octo-sys' && ! p.chip && p.tabs[ 0 ].home === 'https://github.com/octo-sys' );
	page( ws, 'https://github.com/octo-sys' );
	page( ws, 'https://github.com/octo-sys/some-repo/issues' );
	ws.sent.length = 0;
	p.setLogin( 'other-sys' );
	check( 'system: a tab the operator browsed is left alone and offers Go to <login>', ! ws.of( 'nav' ).length && p.chip === 'other-sys' && p.tabs[ 0 ].url.endsWith( '/issues' ) );
	p.draw();
	const chip = p.chromeHits.find( ( h ) => h.key === 'chip:login' );
	check( 'system: the chip goes to the new account, and then goes away', chip && ( p.act( chip.act ), ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/other-sys' ) && ( page( ws, 'https://github.com/other-sys' ), p.chip === null ) );
	p.selectTab( 1 ); ws.sent.length = 0;
	p.tabs[ 0 ].url = p.tabs[ 0 ].home; p.setLogin( 'third' );
	check( 'system: with CyberWatch shown, the unused GitHub tab is moved without touching the page', ! ws.of( 'nav' ).length && p.tabs[ 0 ].url === 'https://github.com/third' );

	// every end reason: back by itself after 2 s, on the shown tab's page, the last picture up and dimmed meanwhile
	for ( const why of [ 'idle', 'max-duration', 'disconnected', 'crashed', 'shutdown' ] ) {

		const n = MockWS.all.length, shot = r.frame;
		ws.msg( { t: 'end', reason: why } ); ws.end( 1000 );
		p.draw();
		const dim = p.view === 'dim' && r.frame === shot && p.chromeHits.some( ( h ) => h.key === 'link:enable' );
		wait( p, r, 1.5 );
		const early = MockWS.all.length === n;
		wait( p, r, 1 );
		ws = MockWS.all.at( - 1 );
		check( `reconnect after ${ why }: the last picture stays up, dimmed, and the link is back after the 2 s backoff`, dim && early && MockWS.all.length === n + 1 && ws.first === 'https://www.cyberwatch24.com/feed', `${ p.view } ${ dim } ${ early } ${ MockWS.all.length - n } ${ ws.first }` );
		check( `reconnect after ${ why }: still the old picture, dimmed, until the new session's first`, p.view === 'dim' && r.stale );
		ready( ws ); await pic( ws, 2 );
		if ( p.view !== 'page' ) check( `reconnect after ${ why }: the new picture replaces it`, false, p.view );

	}

	// a dropped connection while connecting, again and again: 2, 5, 15, then 60 s apart; the card after the third failure
	const gaps = [];
	for ( let k = 0; k < 5; k ++ ) {

		ws = MockWS.all.at( - 1 ); ws.end( 1006 );
		const n = MockWS.all.length;
		let t = 0;
		while ( MockWS.all.length === n && t < 100 ) { frame( p, r, 0.25 ); t += 0.25; }
		gaps.push( t );
		if ( k === 1 ) check( 'failing: the strip over the dimmed picture, no card yet', p.view === 'dim' );

	}
	check( 'backoff: offline again and again retries 2, 5, 15, 60, 60 s apart', gaps.map( Math.round ).join() === '2,5,15,60,60', gaps.join() );
	ws = MockWS.all.at( - 1 ); ws.end( 1006 );
	p.draw();
	const btn = p.chromeHits.find( ( h ) => h.key === 'link:enable' );
	check( 'several failures: the full card, with Re-enable and the retry countdown behind it', p.view === 'card' && btn && r.retryIn > 30 );
	const n = MockWS.all.length;
	p.act( btn.act );
	check( 'Re-enable tries at once', MockWS.all.length === n + 1 && r.state === 'connecting' );
	MockWS.all.at( - 1 ).end( 1006 );
	p.key( { key: 'Enter', code: 'Enter' } );
	check( 'Enter tries at once too ( the desk key or the real one )', MockWS.all.length === n + 2 );
	// busy: queued, waiting in line ( no retry ), then the queue is full: retried with the backoff
	ws = MockWS.all.at( - 1 ); ws.msg( { t: 'queue', position: 2, of: 4 } );
	wait( p, r, 70 );
	check( 'queued: waits in line, no new socket', MockWS.all.length === n + 2 && r.state === 'queued' && /2 of 4/.test( p._comingBack( true ) ) );
	ws.msg( { t: 'error', code: 'busy' } ); ws.end( 4503 );
	check( 'busy: retried after the backoff', r.state === 'busy' && r.retryIn > 0 && ( wait( p, r, 61 ), MockWS.all.length === n + 3 ) );
	MockWS.all.at( - 1 ).end( 4429 );
	check( 'rate limited: not retried sooner than 15 s', r.state === 'rate' && r.retryIn >= 12 );
	// a hung attempt is dropped and counted
	r.retryNow(); ws = MockWS.all.at( - 1 );
	wait( p, r, 21 );
	check( 'a hung attempt is dropped after 20 s, and only one socket is ever open', ws.readyState === 3 && r.state !== 'live' && MockWS.all.filter( ( w ) => w.readyState === 1 ).length <= 1 );
	// released: no more attempts
	r.release(); const m = MockWS.all.length;
	for ( let i = 0; i < 400; i ++ ) { r.tick( 0.5 ); p.update( 0.5 ); }
	check( 'released: the socket closes and nothing reconnects', MockWS.all.length === m && MockWS.all.every( ( w ) => w.readyState === 3 ) && r.state !== 'connecting' );

}

// ---- a one-off link ( nothing holds it ): it ends with the card, Re-enable opens it again
{

	const [ p, r ] = make( 'Ramnet-Lab' );
	p.direct = true; p.enable(); const ws = MockWS.all.at( - 1 ); ready( ws );
	ws.msg( { t: 'end', reason: 'idle' } ); ws.end( 1000 );
	check( 'one-off: an ended link shows Quantum Link timed out with Re-enable', p.view === 'card' && linkCard( r )[ 0 ] === 'Quantum Link timed out' && p.canEnable );

}

// ---- no relay configured ( ?relay=off, development ): the offline card, nothing to re-enable
{

	const r = new RelayClient( { url: null, WebSocket: MockWS } ), p = new BrowserScreen( r, 1 ), n = MockWS.all.length;
	p.direct = true; frame( p, r ); p.key( { key: 'Enter', code: 'Enter' } );
	check( 'no relay: offline, no socket, no button', MockWS.all.length === n && ! p.canEnable && p.view === 'card' && linkCard( r )[ 0 ] === 'Quantum Link offline' );

}

// ---- the page's sound ( LinkAudio ) on the mock relay, with a stand-in audio context and decoder
{

	const { LinkAudio } = await import( '../src/cockpit/browser/LinkAudio.js' );
	let disc = 0, closedData = 0;
	class N { constructor( kind ) { this.kind = kind; this.to = null; } connect( n ) { this.to = n; return n; } disconnect() { if ( this.to ) disc ++; this.to = null; } }
	const param = ( v ) => ( { value: v, setTargetAtTime( x ) { this.value = x; } } );
	const ctx = { state: 'running', currentTime: 5, sampleRate: 48000,
		createGain: () => Object.assign( new N( 'gain' ), { gain: param( 1 ) } ),
		createBiquadFilter: () => Object.assign( new N( 'filter' ), { frequency: param( 0 ), Q: param( 1 ), gain: param( 0 ), type: '' } ),
		createStereoPanner: () => Object.assign( new N( 'pan' ), { pan: param( 0 ) } ),
		createBuffer: ( c, n, sr ) => ( { n, sr, copyToChannel() {} } ),
		createBufferSource: () => Object.assign( new N( 'src' ), { start( t ) { this.t = t; }, stop() { this.stopped = true; } } ) };
	const master = new N( 'master' ), ship = { ctx, master, started: true };
	const decoders = [];
	class AD { constructor( { output } ) { this.output = output; this.chunks = []; decoders.push( this ); } configure( c ) { this.cfg = c; } decode( ch ) { this.chunks.push( ch ); this.output( { numberOfFrames: 960, sampleRate: 48000, copyTo() {}, close() { closedData ++; } } ); } close() { this.closed = true; } }
	class EAC { constructor( o ) { Object.assign( this, o ); } }
	const snd = new LinkAudio( () => ship, { AudioDecoder: AD, EncodedAudioChunk: EAC } );
	const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode: async () => ( {} ), onAudio: ( ms, seq, o ) => snd.packet( ms, seq, o ), onReset: () => snd.reset() } );
	const pkt = ( ws, ms, seq = 1 ) => { const b = new Uint8Array( 9 + 40 ); b[ 0 ] = 2; const v = new DataView( b.buffer ); v.setUint32( 1, seq ); v.setUint32( 5, ms ); b[ 9 ] = 0xfc; ws.onmessage( { data: b.buffer } ); };
	r.connect( { w: 1152, h: 500 } ); let ws = MockWS.all.at( - 1 );
	ws.msg( { t: 'ready', sid: 'a', w: 1152, h: 500, idleS: 600, audio: { codec: 'opus', sampleRate: 48000, channels: 1, frameMs: 20, on: true } } );
	ws.sent.length = 0;
	for ( let i = 0; i < 5; i ++ ) pkt( ws, 1000 + i * 20 );
	await new Promise( ( f ) => setTimeout( f, 0 ) );
	const d0 = decoders[ 0 ], srcs = [ ...snd.sources ];
	let n = srcs[ 0 ] && srcs[ 0 ].to, path = [];
	while ( n ) { path.push( n.kind ); if ( n === master ) break; n = n.to; }
	check( 'audio: Opus packets decode ( 48 kHz mono, microsecond timestamps ) and reach the ship\'s master', d0 && d0.cfg.codec === 'opus' && d0.cfg.sampleRate === 48000 && d0.chunks.length === 5 && d0.chunks[ 1 ].timestamp === 1020000 && d0.chunks[ 0 ].data.length === 40 && path.at( - 1 ) === 'master', path.join( '>' ) );
	check( 'audio: through the speaker voicing and the desk\'s level and pan', path.join( '>' ) === 'gain>filter>filter>filter>gain>pan>master' );
	check( 'audio: scheduled on a 100 ms jitter buffer, back to back', Math.abs( srcs[ 0 ].t - 5.1 ) < 1e-9 && Math.abs( srcs[ 4 ].t - 5.18 ) < 1e-9, srcs.map( ( x ) => x.t ).join() );
	check( 'audio: never acked, and each decoded block is released', ! ws.of( 'ack' ).length && closedData === 5 );
	pkt( ws, 3000 );
	check( 'audio: after a silence the schedule starts over', Math.abs( [ ...snd.sources ].at( - 1 ).t - 5.1 ) < 1e-9 );
	// the Sound panel: the master is the ship's, so its mute and volume hold; the speaker toggle stops it and asks the relay to stop
	snd.setOn( false ); r.setAudio( false );
	const before = d0.chunks.length; pkt( ws, 3020 );
	check( 'audio toggle: off stops what was scheduled, drops new packets, and the relay is asked to stop sending', snd.live === 0 && d0.chunks.length === before && ws.of( 'audio' ).at( - 1 )?.on === false );
	r.setMode( 'standby' ); r.tick( 0.016 );
	check( 'audio toggle: standby asks for sound only while it is on', ws.of( 'standby' ).at( - 1 )?.audio === false && ( snd.setOn( true ), r.setAudio( true ), ws.of( 'audio' ).at( - 1 )?.on === true && ws.of( 'standby' ).at( - 1 )?.audio === true ) );
	// the gesture rule: the ship's sound not started ( Engage or a first gesture ), nothing decodes or plays
	ship.started = false; ctx.state = 'suspended';
	const k0 = d0.chunks.length, s0 = snd.live; pkt( ws, 4000 );
	check( 'audio: nothing before the ship\'s sound starts ( Engage or the first gesture )', d0.chunks.length === k0 && snd.live === s0 );
	const quiet = new LinkAudio( () => ( { ctx: { ...ctx, state: 'suspended' }, master, started: false } ), { AudioDecoder: AD, EncodedAudioChunk: EAC } ), nd = decoders.length;
	quiet.packet( 0, 1, new Uint8Array( 4 ) );
	check( 'audio: no decoder is even made before the gesture', decoders.length === nd && quiet.live === 0 );
	ship.started = true; ctx.state = 'running';
	// placed at the desk: full seated, about a quarter from the helm, a whisper across the bridge, nothing outside the ship
	snd.place( 0.8, 0 ); const seated = snd.gain;
	snd.place( 4.2, - 0.6 ); const helm = snd.gain, side = snd.chain.pan.pan.value;
	snd.place( 12, 0 ); const far = snd.gain;
	snd.place( 3, 0, 0 );
	check( 'audio placement: full seated, quieter from the helm, still a chime across the bridge, panned to the desk\'s side, silent outside', seated === 1 && helm > 0.2 && helm < 0.5 && far >= 0.1 && far < helm && side === - 0.6 && snd.gain === 0 && snd.chain.out.gain.value === 0, `${ seated } ${ helm } ${ far } ${ side }` );
	// a reconnect: the decoder closed, every scheduled sound stopped and disconnected; the next session decodes afresh
	for ( let i = 0; i < 3; i ++ ) pkt( ws, 5000 + i * 20 );
	const live = [ ...snd.sources ], dc = disc;
	ws.msg( { t: 'end', reason: 'max-duration' } ); ws.end( 1000 );
	r.connect( { w: 1152, h: 500 } );
	check( 'audio teardown: a new session stops and disconnects every scheduled sound and closes the decoder', live.length === 3 && live.every( ( x ) => x.stopped && ! x.to ) && snd.live === 0 && d0.closed && disc - dc >= 3 && ! snd.dec );
	ws = MockWS.all.at( - 1 ); ws.msg( { t: 'ready', sid: 'b', w: 1152, h: 500, idleS: 600 } );
	pkt( ws, 0 );
	check( 'audio teardown: the next session gets a fresh decoder and plays', decoders.length === nd + 1 && decoders.at( - 1 ) !== d0 && snd.live === 1 );
	snd.dispose(); r.release();
	check( 'audio dispose: the chain is let go', ! snd.chain && snd.live === 0 );

}

console.log( fails ? `${ fails } failure(s)` : 'all passed' );
process.exit( fails ? 1 : 0 );
