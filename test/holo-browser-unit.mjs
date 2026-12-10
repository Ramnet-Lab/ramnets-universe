// The holo browser's pane logic in node ( node test/holo-browser-unit.mjs ): the Quantum Link's card wording for every state of the
// relay client, and the pane ( BrowserScreen ) on a mock relay: the link opens on first use only, Re-enable ( button or Enter ) opens a
// new session and nothing reconnects by itself, the two tabs share one session, and the GitHub tab follows the system. The canvas is
// a stub: nothing is painted here ( test/holo-browser.js paints it in a browser ). Exit code 1 on a failure.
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
const make = ( login ) => { const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode: async () => ( {} ) } ); return [ new BrowserScreen( r, 1, { login } ), r ]; };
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

// ---- the pane on a mock relay
{

	const [ p, r ] = make( 'Ramnet-Lab' );
	p.draw();
	check( 'pane: two tabs, GitHub on the system\'s account and CyberWatch; nothing connects until the pane is worked', p.tabs.map( ( t ) => t.label ).join() === 'GitHub,CyberWatch' && p.tabs[ 0 ].url === 'https://github.com/Ramnet-Lab' && ! MockWS.all.length );
	p.direct = true; p.update( 0.016 );
	let ws = MockWS.all.at( - 1 );
	check( 'pane: seated, the link opens on the GitHub tab\'s page', MockWS.all.length === 1 && ws.first === 'https://github.com/Ramnet-Lab' && r.state === 'connecting' );
	ready( ws ); page( ws, 'https://github.com/Ramnet-Lab' );
	p.selectTab( 1 );
	check( 'tabs: CyberWatch navigates the one session ( no second socket )', MockWS.all.length === 1 && ws.of( 'nav' ).at( - 1 )?.url === 'https://cyberwatch24.com' );
	page( ws, 'https://github.com/Ramnet-Lab', { title: 'late' } ); // a late state of the page on its way out
	page( ws, 'https://www.cyberwatch24.com/feed' );
	p.selectTab( 0 );
	check( 'tabs: each tab remembers its last page', ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/Ramnet-Lab' && p.tabs[ 1 ].url === 'https://www.cyberwatch24.com/feed' && p.tabs[ 0 ].url === 'https://github.com/Ramnet-Lab' );
	// the system changes while the tab is on the old system's page: it follows
	page( ws, 'https://github.com/Ramnet-Lab/' );
	ws.sent.length = 0;
	p.setLogin( 'octo-sys' );
	check( 'system: a change moves the GitHub tab when it is on the old system\'s page', ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/octo-sys' && ! p.chip && p.tabs[ 0 ].home === 'https://github.com/octo-sys' );
	page( ws, 'https://github.com/octo-sys' );
	// the operator browses away, then the system changes: the page stays, a chip offers the new account
	page( ws, 'https://github.com/octo-sys/some-repo/issues' );
	ws.sent.length = 0;
	p.setLogin( 'other-sys' );
	check( 'system: a tab the operator browsed is left alone and offers Go to <login>', ! ws.of( 'nav' ).length && p.chip === 'other-sys' && p.tabs[ 0 ].url.endsWith( '/issues' ) );
	p.draw();
	const chip = p.chromeHits.find( ( h ) => h.key === 'chip:login' );
	check( 'system: the chip goes to the new account, and then goes away', chip && ( p.act( chip.act ), ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/other-sys' ) && ( page( ws, 'https://github.com/other-sys' ), p.chip === null ) );
	// an untouched CyberWatch tab, the GitHub tab elsewhere: a system change updates the GitHub tab's page for when it is shown
	p.selectTab( 1 ); ws.sent.length = 0;
	p.tabs[ 0 ].url = p.tabs[ 0 ].home; p.setLogin( 'third' );
	check( 'system: with CyberWatch shown, the unused GitHub tab is moved without touching the page', ! ws.of( 'nav' ).length && p.tabs[ 0 ].url === 'https://github.com/third' );
	// timed out: the card offers Re-enable, which opens a new session on the shown tab's page; nothing reconnects by itself
	ws.msg( { t: 'end', reason: 'idle' } ); ws.end( 1000 );
	for ( let i = 0; i < 10; i ++ ) p.update( 0.5 );
	p.draw();
	const btn = p.chromeHits.find( ( h ) => h.key === 'link:enable' );
	check( 'timed out: the card has one button, Re-enable, and nothing reconnects by itself', r.state === 'ended' && p.canEnable && btn && MockWS.all.length === 1 );
	p.act( btn.act );
	ws = MockWS.all.at( - 1 );
	check( 'timed out: Re-enable opens a new session on the shown tab\'s page', MockWS.all.length === 2 && ws.first === 'https://www.cyberwatch24.com/feed' );
	ws.end( 1006 );
	check( 'offline: closed before ready', r.state === 'offline' && p.canEnable );
	p.key( { key: 'Enter', code: 'Enter' } );
	check( 'offline: Enter re-enables ( the desk key or the real one )', MockWS.all.length === 3 );
	MockWS.all.at( - 1 ).msg( { t: 'error', code: 'busy' } ); MockWS.all.at( - 1 ).end( 4503 );
	check( 'busy: the card again, no other mode', r.state === 'busy' && p.canEnable && linkCard( r )[ 0 ] === 'Quantum Link busy' );

}

// ---- no relay configured ( ?relay=off, development ): the offline card, nothing to re-enable
{

	const r = new RelayClient( { url: null, WebSocket: MockWS } ), p = new BrowserScreen( r, 1 ), n = MockWS.all.length;
	p.direct = true; p.update( 0.016 ); p.key( { key: 'Enter', code: 'Enter' } );
	check( 'no relay: offline, no socket, no button', MockWS.all.length === n && ! p.canEnable && linkCard( r )[ 0 ] === 'Quantum Link offline' );

}

console.log( fails ? `${ fails } failure(s)` : 'all passed' );
process.exit( fails ? 1 : 0 );
