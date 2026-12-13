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
	const sb = ( x, z ) => Cockpit.prototype._seatBeside.call( { walking: true, feet: new Vector3( x, - 1.66, z ).sub( new Vector3( 0, 0, SEAT.z ) ), seatSpecs: S } );
	check( 'F in front of a seat sits in that seat, not the first in range', LOUNGE_SEAT_Z.every( ( z, i ) => sb( - 2.95, z + 0.1 ) === 'lounge' + i ), LOUNGE_SEAT_Z.map( ( z ) => sb( - 2.95, z + 0.1 ) ).join() );
	check( 'F across the room at the screen sits nowhere here', sb( - 1.9, 9.1 ) === null );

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
	r.release();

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
	// seated: the keyboard is the screen's; on foot it is not
	MockWS.all.length = 0;
	L.frame( 0.016 ); const w2 = MockWS.all[ 0 ]; ready( w2 ); L.frame( 0.016 );
	const ev = ( key, more = {} ) => { const e = { key, code: 'Key' + key.toUpperCase(), target: null, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, prevented: false, stopped: false, ...more };
		e.preventDefault = () => { e.prevented = true; }; e.stopImmediatePropagation = () => { e.stopped = true; }; return e; };
	const k1 = ev( 'k' ); L._keydown( k1 );
	check( 'on foot the keys stay the walk\'s', ! k1.prevented && ! w2.of( 'key' ).length );
	cockpit.walking = false; cockpit.station = 'lounge2'; cockpit.eye.copy( seats.lounge2.eye );
	L.frame( 0.016 );
	const k2 = ev( 'k' ); L._keydown( k2 );
	check( 'seated on the sofa the keys go to the page', k2.prevented && k2.stopped && w2.of( 'key' ).length === 2 );
	const c1 = ev( 'c', { ctrlKey: true } ); L._keydown( c1 );
	check( 'the real browser\'s Ctrl C passes', ! c1.prevented );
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
