// The crew lounge's film screen in node ( node test/lounge-screen-unit.mjs ): where the screen hangs and the sofa's seats that face
// it ( layout LOUNGE_SCREEN ), the relay client's YouTube mode ( site=youtube, YouTube-only targets, YouTube's own keys sent as
// presses, a playing film keeps the link in use ), the screen's canvas logic ( TvScreen: its buttons, the search box, resuming
// a film where it was ), and the controller ( LoungeScreen ) on a mock cockpit: the link waits for a first visit, runs active in the
// lounge and on standby outside it, is let go after a while away, and the real keyboard is the screen's only on the sofa. The
// canvas is a stub: nothing is painted here. Exit code 1 on a failure.
import { Vector3, Quaternion } from '../src/engine/index.js';

const ctx2d = new Proxy( {}, { get: ( o, k ) => k in o ? o[ k ] : k === 'measureText' ? ( s ) => ( { width: String( s ).length * 9 } ) : k === 'createLinearGradient' ? () => ( { addColorStop() {} } ) : typeof k === 'string' ? () => {} : undefined, set: ( o, k, v ) => { o[ k ] = v; return true; } } );
globalThis.OffscreenCanvas = class { constructor( w, h ) { this.width = w; this.height = h; } getContext() { return ctx2d; } };
const { LOUNGE_SCREEN, LOUNGE_KEY, loungeScreenRect, loungeScreenQuad, loungeSeats, CABIN_ROOMS } = await import( '../src/cockpit/layout.js' );
const { LOUNGE_SEAT_Z } = await import( '../src/ship/interior/seating.js' );
const { RelayClient, refuseTarget } = await import( '../src/cockpit/browser/relay.js' );
const { TvScreen, TV, clockText, START } = await import( '../src/cockpit/browser/TvScreen.js' );
const { LoungeScreen, inLounge } = await import( '../src/cockpit/LoungeScreen.js' );
const { Cockpit } = await import( '../src/cockpit/Cockpit.js' );
const { passable } = await import( '../src/cockpit/MainViewer.js' );
const SEAT = new Vector3( 0, 0.71, - 3.4 );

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
	get q() { return new URL( this.url ).searchParams; }

}
const relayOpts = { url: 'wss://relay.test/', WebSocket: MockWS, decode: async () => ( {} ), random: () => 0.5 };
const ready = ( ws ) => ws.msg( { t: 'ready', sid: 's1', site: 'youtube', w: 960, h: 540, maxFps: 24, idleS: 120, maxS: 10800 } );
const page = ( ws, url, extra = {} ) => ws.msg( { t: 'state', url, title: 'Big Buck Bunny - YouTube', loading: false, canGoBack: true, canGoForward: false, ...extra } );
const pic = async ( ws, seq = 1 ) => { const b = new Uint8Array( 9 ); b[ 0 ] = 1; new DataView( b.buffer ).setUint32( 1, seq ); ws.onmessage( { data: b.buffer } ); await new Promise( ( f ) => setTimeout( f, 0 ) ); };

// ---- where it hangs
{

	const L = LOUNGE_SCREEN, r = loungeScreenRect(), q = loungeScreenQuad(), [ x0, z0, x1, z1 ] = CABIN_ROOMS.crew;
	const across = new Vector3().crossVectors( q.right, q.up );
	check( 'the screen faces the sofa ( -x ), aft to its right, and right x up is its normal', q.normal.x === - 1 && q.right.z === 1 && across.distanceTo( q.normal ) < 1e-9, JSON.stringify( [ q.right, q.normal ] ) );
	check( 'it hangs on the lounge face of the inboard wall, a little off it', L.room === CABIN_ROOMS.crew && Math.abs( L.x - ( x1 - 0.06 ) ) < 1e-9 && r.x < L.x && r.x > L.x - 0.1 );
	const zA = r.z - r.w / 2 - L.bezel, zB = r.z + r.w / 2 + L.bezel;
	check( 'centred on the wall\'s clear run, the forward bulkhead to the door ( z 5.8 .. 12.4 ), clear of both', Math.abs( r.z - ( z0 + 12.4 ) / 2 ) < 1e-9 && zA > z0 + 0.6 && zB < 12.4 - 0.6, `${ zA.toFixed( 2 ) } .. ${ zB.toFixed( 2 ) }` );
	const yA = r.y - r.h / 2 - L.bezel, yB = r.y + r.h / 2 + L.bezel;
	check( 'off the floor and under the spine\'s ceiling box ( hull y -0.95 .. 1.56 )', yA > - 0.95 + 0.3 && yB < 1.56 - 0.1, `${ yA.toFixed( 2 ) } .. ${ yB.toFixed( 2 ) }` );
	check( 'the picture is 16 : 9 over the strip, as the relay\'s viewport', Math.abs( TV.W / TV.BOT - 16 / 9 ) < 1e-9 && L.page[ 0 ] / L.page[ 1 ] === 16 / 9 && TV.H - TV.BOT === L.strip );
	check( 'the quad is the rect in eye space', q.center.distanceTo( new Vector3( r.x, r.y, r.z ).sub( SEAT ) ) < 1e-9 && q.w === r.w && q.h === r.h );
	check( 'the lounge film screen goes on no main viewer', ! passable( LOUNGE_KEY ) && passable( 'web_pane' ) );

}

// ---- the sofa's seats
{

	const S = loungeSeats( LOUNGE_SEAT_Z ), names = Object.keys( S ), q = loungeScreenQuad();
	check( 'five seats, one over each cushion', names.length === 5 && names.every( ( n, i ) => n === 'lounge' + i && Math.abs( S[ n ].base.z + SEAT.z - LOUNGE_SEAT_Z[ i ] ) < 1e-9 ) );
	for ( const n of names ) {

		const s = S[ n ], fwd = new Vector3( - Math.sin( s.yaw ), 0, - Math.cos( s.yaw ) );
		const eyeH = s.eye.clone().add( SEAT );
		const ok = inLounge( s.eye ) && eyeH.x > - 4.43 + 0.25 && eyeH.y > 0.3 && eyeH.y < 0.8;
		// every corner of the screen within the head's turn from its rest
		const yawTo = ( p ) => { const d = p.clone().sub( s.eye ); return Math.atan2( d.z * fwd.x - d.x * fwd.z, d.x * fwd.x + d.z * fwd.z ); };
		const corners = [ - 1, 1 ].flatMap( ( a ) => [ - 1, 1 ].map( ( b ) => q.center.clone().addScaledVector( q.right, a * q.w / 2 ).addScaledVector( q.up, b * q.h / 2 ) ) );
		const turn = Math.max( ...corners.map( ( p ) => Math.abs( yawTo( p ) ) ) );
		const toScreen = q.center.clone().sub( s.eye ).setY( 0 ).normalize();
		check( `${ n }: in the lounge, leaning back on the sofa, its rest turned to the screen ( the whole screen within the head's turn )`, ok && fwd.dot( toScreen ) > 0.9999 && turn < s.yawLim && s.standAt.x + SEAT.x > - 3.0 && s.standAt.x + SEAT.x < - 2.2, `turn ${ ( turn * 57.3 ).toFixed( 0 ) } deg` );

	}

	// F beside the sofa sits in the nearest seat, whichever is listed first
	const walker = ( x, z ) => ( { walking: true, active: true, feet: new Vector3( x, - 1.66, z ).sub( new Vector3( 0, 0, SEAT.z ) ), seatSpecs: S, _inSeatRoom: Cockpit.prototype._inSeatRoom } );
	const sb = ( x, z ) => Cockpit.prototype._seatBeside.call( walker( x, z ) );
	check( 'F in front of a seat sits in that seat, not the first in range', LOUNGE_SEAT_Z.every( ( z, i ) => sb( - 2.95, z + 0.1 ) === 'lounge' + i ), LOUNGE_SEAT_Z.map( ( z ) => sb( - 2.95, z + 0.1 ) ).join() );
	check( 'F across the room at the screen sits nowhere here', sb( - 1.9, 9.1 ) === null );
	check( 'F in the quarters beyond the lounge\'s wall sits nowhere, though lounge4 is within reach', sb( - 4.95, 12.22 ) === null && Math.hypot( - 4.95 - ( S.lounge4.base.x + SEAT.x ), 12.22 - ( S.lounge4.base.z + SEAT.z ) ) < S.lounge4.sitR
		&& ! Cockpit.prototype.seatNear.call( walker( - 4.95, 12.22 ), 'lounge4' ) );

}

// ---- the relay client's YouTube mode
{

	check( 'YouTube targets: words search, youtu.be and youtube.com open, anything else is refused', refuseTarget( 'lofi beats', 'youtube' ) === null && refuseTarget( 'youtu.be/aqz-KE-bpKQ', 'youtube' ) === null
		&& refuseTarget( 'https://www.youtube.com/watch?v=x', 'youtube' ) === null && refuseTarget( 'github.com', 'youtube' ) === 'host' && refuseTarget( 'https://evil.example/', 'youtube' ) === 'host' );
	check( 'the bridge\'s browser still refuses YouTube', refuseTarget( 'www.youtube.com' ) === 'host' && refuseTarget( 'github.com/x' ) === null );
	MockWS.all = [];
	const r = new RelayClient( { ...relayOpts, site: 'youtube' } );
	r.connect( { w: 960, h: 540, first: 'https://www.youtube.com/' } );
	const ws = MockWS.all[ 0 ];
	check( 'a youtube link asks the relay for its YouTube set', ws.q.get( 'site' ) === 'youtube' && ws.q.get( 'w' ) === '960' && ws.q.get( 'h' ) === '540' );
	const code = new RelayClient( relayOpts );
	code.connect( { w: 1152, h: 500 } );
	check( 'the bridge\'s link asks for none ( the relay\'s default set )', ! MockWS.all[ 1 ].q.has( 'site' ) );
	ready( ws ); page( ws, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' );
	r.key( { key: 'k', code: 'KeyK' } );
	const keys = ws.of( 'key' );
	check( 'printable keys go as presses ( down and up: YouTube acts on keydown ), never as text', keys.length === 2 && keys[ 0 ].type === 'down' && keys[ 1 ].type === 'up' && keys[ 0 ].key === 'k' && ! ws.of( 'text' ).length, JSON.stringify( ws.sent ) );
	r.setMode( 'active' );
	for ( let i = 0; i < 100; i ++ ) r.tick( 1 ); // 100 s untouched
	const idleBefore = r.idleLeft;
	ws.msg( { t: 'media', time: 63.2, duration: 596.5, paused: false } );
	check( 'a playing film keeps the link in use ( its idle clock starts over )', r.media && r.media.time === 63.2 && r.media.duration === 596.5 && ! r.media.paused && r.idleLeft > idleBefore, `${ idleBefore } -> ${ r.idleLeft }` );
	ws.msg( { t: 'media', time: null } );
	check( 'off a watch page there is no film', r.media === null );
	r.nav( 'github.com' );
	check( 'a refused target never reaches the relay, and says why', ! ws.of( 'nav' ).length && r.blocked && r.blocked.reason === 'host' );
	r.release(); code.release();

}

// ---- the screen's canvas logic
{

	MockWS.all = [];
	const r = new RelayClient( { ...relayOpts, site: 'youtube' } ), tv = new TvScreen( r, 1 );
	r.hold( { w: 960, h: 540, first: () => tv.firstUrl() } ); r.tick( 0 );
	const ws = MockWS.all[ 0 ];
	check( 'a first link opens films to pick from ( a YouTube search: its home is empty for a new visitor )', ws.q.get( 'url' ) === START && /^https:\/\/www\.youtube\.com\/results\?search_query=/.test( START ) && tv.view === 'standby' );
	ready( ws ); page( ws, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' );
	await pic( ws );
	tv.draw();
	check( 'live with a picture: the page shows', tv.view === 'page' );
	ws.msg( { t: 'media', time: 125.4, duration: 596.5, paused: false } );
	tv.update( 0.1 ); tv.draw();
	check( 'the strip shows the film\'s time', tv._clock === '2:05 / 9:56', tv._clock );
	const fulls = () => ws.of( 'key' ).filter( ( m ) => m.key === 'f' && m.type === 'down' ).length;
	check( 'a film that starts playing fills the screen ( YouTube\'s f ), once', fulls() === 1 && tv.full, JSON.stringify( ws.of( 'key' ) ) );
	ws.msg( { t: 'media', time: 127.4, duration: 596.5, paused: false, full: true } );
	ws.msg( { t: 'media', time: 129.4, duration: 596.5, paused: false, full: false } ); // left by hand ( f on the page )
	check( 'left by hand, the same film stays left', fulls() === 1 && ! tv.full );
	page( ws, 'https://www.youtube.com/watch?v=YE7VzlLtp-4' );
	ws.msg( { t: 'media', time: 0.0, duration: 200, paused: false, full: false } );
	check( 'not before it plays', fulls() === 1 );
	ws.msg( { t: 'media', time: 1.5, duration: 200, paused: false, full: false } );
	check( 'the next film fills the screen again', fulls() === 2 );
	ws.msg( { t: 'media', time: 3.5, duration: 200, paused: false, full: true } );
	page( ws, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' );
	ws.msg( { t: 'media', time: 125.4, duration: 596.5, paused: false, full: true } );
	const btn = ( key ) => tv.hits.find( ( h ) => h.key === key );
	const at = ( h ) => [ ( h.x + h.w / 2 ) / TV.W, ( h.y + h.h / 2 ) / TV.H ];
	ws.sent.length = 0;
	tv.hit( ...at( btn( 'play' ) ) );
	check( 'the strip\'s play button presses YouTube\'s k', ws.of( 'key' ).map( ( m ) => m.key + m.type ).join() === 'kdown,kup' );
	ws.sent.length = 0;
	tv.hit( ...at( btn( 'full' ) ) );
	check( 'Full screen presses YouTube\'s f', ws.of( 'key' ).map( ( m ) => m.key + m.type ).join() === 'fdown,fup' );
	ws.sent.length = 0;
	tv.hit( ...at( btn( 'back' ) ) );
	check( 'back goes back', ws.of( 'back' ).length === 1 );
	ws.sent.length = 0;
	const res = tv.hit( 0.5, 0.3 );
	const click = ws.sent.filter( ( m ) => m.t === 'mouse' );
	check( 'a click on the picture clicks the page there ( viewport px ), and the cockpit takes no other action', res && res.web === true && click.length >= 1 && Math.abs( click[ 0 ].x - 480 ) <= 1 && Math.abs( click[ 0 ].y - Math.round( 0.3 * TV.H / TV.BOT * 540 ) ) <= 1, JSON.stringify( ws.sent ) );
	// the search box: Ctrl L, words, Enter: a YouTube search, not a key press to the page
	ws.sent.length = 0;
	tv.key( { key: 'l', ctrl: true } );
	for ( const ch of 'big buck bunny' ) tv.key( { key: ch } );
	tv.key( { key: 'Enter' } );
	const nav = ws.of( 'nav' );
	// words go as typed: the relay turns them into a YouTube search in a youtube session ( holo-relay resolveTyped )
	check( 'Ctrl L and Enter send the words from the strip as a search', nav.length === 1 && nav[ 0 ].url === 'big buck bunny' && ! ws.of( 'key' ).length, JSON.stringify( ws.sent ) );
	ws.sent.length = 0;
	tv.key( { key: ' ' } );
	check( 'with the box closed, keys go to the page', ws.of( 'key' ).length === 2 );
	// resume: the link drops mid-film and comes back on the same film at the same moment
	page( ws, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' );
	ws.msg( { t: 'media', time: 302.7, duration: 596.5, paused: false } );
	ws.end( 1006 );
	for ( let i = 0; i < 12; i ++ ) r.tick( 0.5 );
	const ws2 = MockWS.all[ MockWS.all.length - 1 ];
	check( 'a new link picks the film up where it was', ws2 !== ws && /[?&]v=aqz-KE-bpKQ/.test( ws2.q.get( 'url' ) ) && /[?&]t=302s/.test( ws2.q.get( 'url' ) ), ws2.q.get( 'url' ) );
	tv.draw();
	check( 'the last picture stays up, dimmed, while it comes back', tv.view === 'dim' );
	check( 'clock text', clockText( 75 ) === '1:15' && clockText( 3725 ) === '1:02:05' && clockText( 0 ) === '0:00' );
	// the resume time follows the film: rewound near the start, the next link starts it from 0, not from the old t
	ready( ws2 ); page( ws2, ws2.q.get( 'url' ) );
	ws2.msg( { t: 'media', time: 2.0, duration: 596.5, paused: true } );
	ws2.end( 1006 );
	for ( let i = 0; i < 12; i ++ ) r.tick( 0.5 );
	const ws3 = MockWS.all[ MockWS.all.length - 1 ];
	check( 'rewound to the start, the next link drops the old t ( not back to 5 min )', ws3 !== ws2 && /[?&]v=aqz-KE-bpKQ/.test( ws3.q.get( 'url' ) ) && ! /[?&]t=/.test( ws3.q.get( 'url' ) ), ws3.q.get( 'url' ) );
	ready( ws3 ); page( ws3, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=302s' );
	ws3.msg( { t: 'media', time: 40.6, duration: 596.5, paused: false } );
	check( 'a fresh position replaces the address\'s t', /[?&]t=40s/.test( tv.firstUrl() ) && ! /t=302s/.test( tv.firstUrl() ), tv.firstUrl() );
	// a search between attempts opens the next link there ( not on the old page )
	ws3.end( 1006 );
	check( 'between attempts: no session open', ! r.open && r.keep );
	tv.navigate( 'lofi beats' );
	const ws4 = MockWS.all[ MockWS.all.length - 1 ];
	check( 'a search made between attempts opens the next link on that search, at once', ws4 !== ws3 && ws4.q.get( 'url' ) === 'https://www.youtube.com/results?search_query=lofi+beats', ws4.q.get( 'url' ) );
	ws4.end( 1006 );
	tv.home();
	let ws5 = MockWS.all[ MockWS.all.length - 1 ];
	check( 'Home between attempts opens YouTube\'s home', ws5 !== ws4 && ws5.q.get( 'url' ) === 'https://www.youtube.com/', ws5.q.get( 'url' ) );
	// an emoji is never cut in half: at the length limit, by Backspace, or in an offline search
	ws5.end( 1006 );
	tv.focusSearch();
	tv.insert( 'a'.repeat( 199 ) + '😀😀' );
	const t1 = tv.search.text;
	tv.key( { key: 'Backspace' } );
	const t2 = tv.search.text;
	tv.insert( '🚀' ); tv.key( { key: 'ArrowLeft' } ); tv.key( { key: 'Delete' } );
	const t3 = tv.search.text;
	check( 'the search box cuts and deletes whole characters ( no half emoji )', Array.from( t1 ).length === 200 && t1.endsWith( '😀' ) && t2 === 'a'.repeat( 199 ) && t3 === 'a'.repeat( 199 ) && ! /[\ud800-\udfff]/.test( t3.slice( - 1 ) ), JSON.stringify( [ t1.slice( - 3 ), t2.slice( - 3 ), t3.slice( - 3 ) ] ) );
	tv.search.text = 'moon 🌕'; tv.search.caret = tv.search.text.length;
	tv.key( { key: 'Enter' } );
	const ws6 = MockWS.all[ MockWS.all.length - 1 ];
	check( 'an offline search with an emoji opens the next link on it', ws6 !== ws5 && ws6.q.get( 'url' ) === 'https://www.youtube.com/results?search_query=moon+%F0%9F%8C%95', ws6.q.get( 'url' ) );
	ws5 = ws6; ready( ws5 ); page( ws5, 'https://www.youtube.com/' );
	// the wheel scrolls where it is, even with no hover yet
	ready( ws5 ); page( ws5, 'https://www.youtube.com/' );
	tv.hoverAt = null; ws5.sent.length = 0;
	tv.wheel( 120, 0.5, 0.3 );
	const wh = ws5.of( 'wheel' );
	check( 'a wheel step scrolls the page under it ( its own u, v ), not a stale hover', wh.length === 1 && Math.abs( wh[ 0 ].x - 480 ) <= 1 && Math.abs( wh[ 0 ].y - Math.round( 0.3 * TV.H / TV.BOT * 540 ) ) <= 1, JSON.stringify( ws5.sent ) );
	// a refusal's note goes when it expires, on a page that does not change
	r.nav( 'github.com' ); tv.update( 0.1 ); tv.draw();
	r.blocked.at -= 6000; tv.update( 0.1 );
	check( 'the refusal\'s note is repainted away when it expires', tv.dirty );
	r.release();

}

// ---- full screen: across links, YouTube's theme reload, a manual exit, and the player's own commands
{

	MockWS.all = [];
	const r = new RelayClient( { ...relayOpts, site: 'youtube' } ), tv = new TvScreen( r, 1 );
	const X = 'https://www.youtube.com/watch?v=YE7VzlLtp-4';
	tv.lastUrl = X;
	r.hold( { w: 960, h: 540, first: () => tv.firstUrl() } ); r.tick( 0 );
	let ws = MockWS.all[ 0 ];
	const fulls = () => ws.of( 'key' ).filter( ( m ) => m.key === 'f' && m.type === 'down' ).length;
	const R0 = () => r.page.url;
	ready( ws ); page( ws, X );
	ws.msg( { t: 'media', time: 1.0, duration: 600, paused: false, full: false } );
	ws.msg( { t: 'media', time: 3.0, duration: 600, paused: false, full: false } ); // a report from before the press
	check( 'pressed: full while the relay\'s reports catch up, pressed once', fulls() === 1 && tv.full );
	// YouTube's dark theme reload ( &themeRefresh=1 ): the press is lost, so the reloaded page is filled again
	page( ws, X + '&themeRefresh=1' );
	ws.msg( { t: 'media', time: 0.5, duration: 600, paused: false, full: false } );
	check( 'after YouTube\'s theme reload the film fills the screen again', fulls() === 2, String( fulls() ) );
	ws.msg( { t: 'media', time: 2.5, duration: 600, paused: false, full: true } );
	// the link drops mid-film: the new one restores full screen
	ws.end( 1006 );
	for ( let i = 0; i < 12; i ++ ) r.tick( 0.5 );
	ws = MockWS.all[ MockWS.all.length - 1 ];
	ready( ws ); page( ws, ws.q.get( 'url' ) );
	ws.msg( { t: 'media', time: 3.0, duration: 600, paused: false, full: false } );
	check( 'a film full screen when its link dropped is full screen again on the next link', fulls() === 1, String( fulls() ) );
	ws.msg( { t: 'media', time: 5.0, duration: 600, paused: false, full: true } );
	// left by hand: it stays left, on this link and the next
	tv.fullScreen();
	ws.msg( { t: 'media', time: 7.0, duration: 600, paused: false, full: false } );
	ws.end( 1006 );
	for ( let i = 0; i < 12; i ++ ) r.tick( 0.5 );
	ws = MockWS.all[ MockWS.all.length - 1 ];
	ready( ws ); page( ws, ws.q.get( 'url' ) );
	ws.msg( { t: 'media', time: 7.5, duration: 600, paused: false, full: false } );
	check( 'a film whose full screen was left by hand stays windowed on the next link', fulls() === 0 && ! tv.full, String( fulls() ) );
	// back into full screen with YouTube's own button: a stale report from before the exit is ignored, the confirmed entry counts
	tv.fullScreen(); // the strip: in
	ws.msg( { t: 'media', time: 8.0, duration: 600, paused: false, full: false } ); // from before the press: set aside
	ws.msg( { t: 'media', time: 9.5, duration: 600, paused: false, full: true } );
	tv.fullScreen(); // the strip: out
	ws.msg( { t: 'media', time: 10.0, duration: 600, paused: false, full: true } ); // from before the exit: set aside
	ws.msg( { t: 'media', time: 11.5, duration: 600, paused: false, full: false } );
	ws.msg( { t: 'media', time: 13.5, duration: 600, paused: false, full: true } ); // YouTube's own button, back in
	ws.end( 1006 );
	for ( let i = 0; i < 40; i ++ ) r.tick( 0.5 ); // a third drop in a row: the retry waits longer
	ws = MockWS.all[ MockWS.all.length - 1 ];
	ready( ws ); page( ws, ws.q.get( 'url' ) );
	ws.msg( { t: 'media', time: 14.0, duration: 600, paused: false, full: false } );
	check( 'left by hand, then back in with YouTube\'s own button: restored to full screen on the next link', fulls() === 1, String( fulls() ) );
	ws.msg( { t: 'media', time: 16.0, duration: 600, paused: false, full: true } );
	// a reload keeps the address: the reloaded film is filled again, and its first windowed report is no manual exit
	ws.sent.length = 0;
	tv.reload();
	ws.msg( { t: 'media', time: 16.5, duration: 600, paused: false, full: true } ); // before the reload took
	page( ws, ws.q.get( 'url' ) === null ? X : R0( ws ), { loading: true } );
	page( ws, R0( ws ), { loading: false } );
	ws.msg( { t: 'media', time: 0.6, duration: 600, paused: false, full: false } );
	check( 'reloaded ( Reload, Ctrl R ): the film fills the screen again, not taken as left by hand', ws.of( 'reload' ).length === 1 && fulls() === 1 && tv._leftFor === null, `${ fulls() } ${ tv._leftFor }` );
	ws.msg( { t: 'media', time: 2.0, duration: 600, paused: false, full: true } );
	// a reload whose load-complete report never comes: the deadline ends the wait, and the playing film is followed again
	tv.reload();
	page( ws, R0( ws ), { loading: true } );
	ws.msg( { t: 'media', time: 2.5, duration: 600, paused: false, full: true } );
	const now0 = Date.now;
	Date.now = () => now0() + 9000;
	ws.msg( { t: 'media', time: 9.0, duration: 600, paused: false, full: true } );
	page( ws, R0( ws ), { loading: true } );
	Date.now = now0;
	check( 'a reload never reported loaded: after the deadline the film\'s resume time is followed again', tv._reload === null && tv.lastFilm && tv.lastFilm.time === 9, JSON.stringify( tv.lastFilm ) );
	r.release();
	// with the relay's media command ( caps media-cmd ) the strip's buttons go straight to the player, never as typed keys
	MockWS.all = [];
	const r2 = new RelayClient( { ...relayOpts, site: 'youtube' } ), tv2 = new TvScreen( r2, 1 );
	r2.hold( { w: 960, h: 540, first: X } ); r2.tick( 0 );
	const w2 = MockWS.all[ 0 ];
	w2.msg( { t: 'ready', sid: 's2', site: 'youtube', w: 960, h: 540, idleS: 120, caps: [ 'media-cmd' ] } );
	tv2.autoFull = false; page( w2, X );
	w2.msg( { t: 'media', time: 9.0, duration: 600, paused: false, full: false } );
	w2.sent.length = 0;
	tv2.playPause(); tv2.fullScreen();
	check( 'the relay\'s media command: play / pause and full screen go to the player, not to a focused field', w2.of( 'media' ).map( ( m ) => m.act ).join() === 'toggle,full' && ! w2.of( 'key' ).length, JSON.stringify( w2.sent ) );
	r2.release();

}

// ---- the controller on a mock cockpit
{

	MockWS.all = [];
	const seats = {}, mounts = [];
	const cockpit = {
		active: true, walking: true, station: 'helm', eye: new Vector3( 0, 0.95, 3.4 ), headQuat: new Quaternion(),
		addSeat( n, s ) { seats[ n ] = s; }, mountHolo( ...a ) { mounts.push( a ); return [ a[ 0 ] + Object.keys( a[ 1 ] )[ 0 ] ]; },
	};
	const app = { mode: 'cockpit', cockpit, audio: null, stood: 0, setWalking( on ) { if ( on ) { cockpit.walking = true; cockpit.station = 'helm'; this.stood ++; } } };
	const L = new LoungeScreen( app, { relay: relayOpts } );
	const hull = ( x, y, z ) => new Vector3( x, y, z ).sub( SEAT );
	check( 'it adds the sofa\'s seats and mounts one screen, tv_screen, picked only in the lounge', Object.keys( seats ).join() === 'lounge0,lounge1,lounge2,lounge3,lounge4' && mounts.length === 1 && mounts[ 0 ][ 0 ] === 'tv_' && mounts[ 0 ][ 2 ][ LOUNGE_KEY ] && typeof mounts[ 0 ][ 4 ].pick === 'function' );
	const pick = mounts[ 0 ][ 4 ].pick;
	for ( let i = 0; i < 60; i ++ ) L.frame( 1 / 60 );
	check( 'on the bridge: no link yet ( it waits for a first visit to the lounge ), not pickable', ! MockWS.all.length && ! L.relay.keep && ! pick() );
	cockpit.eye.copy( hull( - 3.0, 0.7, 9.0 ) );
	L.frame( 1 / 60 );
	const ws = MockWS.all[ 0 ];
	check( 'in the lounge: the link opens on YouTube, active, and the screen is pickable', !! ws && ws.q.get( 'site' ) === 'youtube' && L.relay.mode === 'active' && pick() );
	ready( ws ); L.frame( 0.016 );
	cockpit.eye.copy( hull( 0, 0.7, 9.0 ) ); // out into the corridor
	L.frame( 0.016 );
	check( 'out of the lounge: standby, still held ( the film plays on ), not pickable through the wall', L.relay.keep && L.relay.mode === 'standby' && ! pick() );
	for ( let i = 0; i < 125; i ++ ) L.frame( 1 );
	check( 'let go after two minutes away', ! L.relay.keep );
	cockpit.eye.copy( hull( - 3.0, 0.7, 9.0 ) );
	L.frame( 0.016 );
	check( 'back in the lounge: held again', L.relay.keep );
	app.mode = 'chase';
	for ( let i = 0; i < 20; i ++ ) L.away( 1 );
	check( 'out of the cockpit: let go after 15 s', ! L.relay.keep );
	app.mode = 'cockpit';
	// let go away from the lounge: back in the cockpit at the helm it stays let go until the next visit to the lounge
	cockpit.eye.copy( hull( 0, 0.95, 0 ) );
	MockWS.all.length = 0;
	for ( let i = 0; i < 10; i ++ ) L.frame( 0.1 );
	check( 'a link let go stays let go back at the helm ( it needs a visit to the lounge )', ! L.relay.keep && ! MockWS.all.length );
	cockpit.eye.copy( hull( - 3.0, 0.7, 9.0 ) );
	// the host's pause ( App.setPaused ): standby at once, let go after a while; unpaused, it runs again
	L.frame( 0.016 ); ready( MockWS.all[ 0 ] ); L.frame( 0.016 );
	L.setPaused( true );
	check( 'the host\'s pause puts the link on standby at once, a release pending', L.relay.mode === 'standby' && MockWS.all[ 0 ].of( 'standby' ).length === 1 && !! L._hideTimer );
	const T0 = L._hideTimer;
	L._syncHidden(); L.setPaused( true );
	check( 'repeated changes while inactive keep the first release timer ( never put off )', L._hideTimer === T0 );
	L.setPaused( false );
	L.frame( 0.016 );
	check( 'unpaused in the lounge: active again', L.relay.mode === 'active' && L.relay.keep );
	// seated: the keyboard is the screen's; on foot it is not
	const w2 = MockWS.all[ 0 ]; // the link opened above
	const ev = ( key, more = {} ) => { const e = { key, code: 'Key' + key.toUpperCase(), target: null, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, prevented: false, stopped: false, ...more };
		e.preventDefault = () => { e.prevented = true; }; e.stopImmediatePropagation = () => { e.stopped = true; }; return e; };
	const k1 = ev( 'k' ); L._keydown( k1 );
	check( 'on foot the keys stay the walk\'s', ! k1.prevented && ! w2.of( 'key' ).length );
	cockpit.walking = false; cockpit.station = 'lounge2'; cockpit.eye.copy( seats.lounge2.eye );
	L.frame( 0.016 );
	const k2 = ev( 'k' ); L._keydown( k2 );
	check( 'seated on the sofa the keys go to the page', k2.prevented && k2.stopped && w2.of( 'key' ).length === 2 );
	const c1 = ev( 'c', { ctrlKey: true } ); L._keydown( c1 );
	check( 'the real browser\'s Ctrl C passes ( copies ), and never reaches the ship\'s keys ( C )', ! c1.prevented && c1.stopped && w2.of( 'key' ).length === 2 );
	// a focused button or field of the interface keeps its keys and its paste
	const button = { tagName: 'BUTTON' }, field = { tagName: 'TEXTAREA' };
	const en = ev( 'Enter', { target: button } ); L._keydown( en );
	const eb = ev( 'Escape', { target: button } ); L._keydown( eb );
	check( 'a focused interface button keeps Enter and Esc ( no key to the page, no standing up )', ! en.prevented && ! eb.prevented && w2.of( 'key' ).length === 2 && ! cockpit.walking );
	const pst = { target: field, clipboardData: { getData: () => 'hello tars' }, prevented: false, preventDefault() { this.prevented = true; } };
	L._pasted( pst );
	check( 'a paste into an interface field ( TARS\'s chat ) stays there', ! pst.prevented && ! w2.of( 'text' ).length );
	const pst2 = { target: null, clipboardData: { getData: () => 'lofi' }, prevented: false, preventDefault() { this.prevented = true; } };
	L._pasted( pst2 );
	check( 'a paste in the scene goes to the page', pst2.prevented && w2.of( 'text' ).length === 1 );
	// the real keys go as pressed ( Shift F as F, with Shift ), and nothing is predicted from them ( YouTube's own field may take it )
	page( w2, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' );
	L.screen.autoFull = false;
	w2.msg( { t: 'media', time: 10, duration: 600, paused: false, full: false } );
	w2.sent.length = 0;
	L._keydown( ev( 'F', { code: 'KeyF', shiftKey: true } ) );
	const kf = w2.of( 'key' );
	check( 'Shift F goes to the page as F with Shift, and the screen predicts no full screen from it', kf.length === 2 && kf[ 0 ].key === 'F' && kf[ 0 ].mods.shift && ! L.screen.full && ! w2.of( 'media' ).length, JSON.stringify( kf ) );
	// a modified key from a focused interface button: its own handlers run, and it is taken back out of the ship's keys
	app.input = { pressed: new Set( [ 'KeyC', 'KeyA' ] ), keys: new Set( [ 'KeyC', 'KeyA' ] ), down( c ) { return this.keys.has( c ); } };
	L._keyAfter( ev( 'c', { ctrlKey: true, target: button } ) );
	L._keyAfter( ev( 'a', { ctrlKey: true, code: 'KeyA', target: button } ) );
	check( 'Ctrl C and a held Ctrl A from a focused button are neither pressed nor held ship keys ( before keyup )', ! app.input.pressed.has( 'KeyC' ) && ! app.input.down( 'KeyC' ) && ! app.input.down( 'KeyA' ) && ! app.input.pressed.has( 'KeyA' ) );
	// f then Esc before the next report: the f went to the page ( full screen, or YouTube's search field ), so the Esc goes there too
	w2.sent.length = 0;
	L._keydown( ev( 'f' ) );
	L._keydown( ev( 'Escape' ) );
	const fe = w2.of( 'key' ).filter( ( m ) => m.type === 'down' ).map( ( m ) => m.key );
	check( 'f then Esc before a report: both go to the page, still seated', fe.join() === 'f,Escape' && ! cockpit.walking && app.stood === 0, `${ fe } ${ app.stood }` );
	w2.msg( { t: 'media', time: 12, duration: 600, paused: false, full: false } );
	const esc = ev( 'Escape' ); L._keydown( esc );
	check( 'Esc stands up', app.stood === 1 && cockpit.walking );
	// the sound: full from the sofa, a whisper through the walls
	cockpit.walking = false; cockpit.station = 'lounge2'; cockpit.eye.copy( seats.lounge2.eye );
	L.frame( 0.016 ); const gSofa = L.sound.gain;
	cockpit.walking = true; cockpit.eye.copy( hull( 0, 0.7, 2.0 ) ); // the bridge
	L.frame( 0.016 ); const gBridge = L.sound.gain;
	app.mode = 'chase'; L.away( 0.016 ); const gOut = L.sound.gain;
	check( 'the film\'s sound: full on the sofa, faint on the bridge, none outside the cockpit', gSofa > 0.9 && gBridge < 0.1 && gBridge > 0 && gOut === 0, `${ gSofa.toFixed( 2 ) } ${ gBridge.toFixed( 3 ) } ${ gOut }` );
	L.dispose();

}

console.log( fails ? `\n${ fails } FAILED` : '\nall passed' );
process.exit( fails ? 1 : 0 );
