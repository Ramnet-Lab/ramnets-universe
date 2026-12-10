// The holo browser's desk on the bridge ( layout HOLO_BROWSER, src/cockpit/HoloBrowser.js ), run by test/run.mjs ( node test/run.mjs
// holo-browser ). The relay is mocked ( MockWS below, the protocol's server side played here ): no network, ever.
//   layout    the pane faces the seated eye and keeps its canvas' aspect, the keyboard lies flat on the desk top under the operator's
//             hands; the pane is in view from the seat at rest, the keys a glance down; from the helm the desk is abeam to port, past Mars; its walk
//             boxes keep off the helm, Mars, the chart table and the science station, and out of the aft perimeter consoles' band
//   app       nothing connects before the operator sits; F beside the desk sits there ( F elsewhere still sits at the helm ); the
//             flight keys are off there; seated, the Quantum Link opens on the system's GitHub account; the real keys go to the page,
//             Ctrl L to the address bar ( lighting the desk keys ); a tap on a desk key types it; Open opens a real tab; the CyberWatch
//             tab navigates the one session; the wheel scrolls the page; a timed-out link shows its card and Enter re-enables it; the
//             GitHub tab follows a system change; Esc stands up behind the chair; on foot the keys are the walker's again
//   live      the pane on its own: frames painted in the page area ( and uploaded only there ), pointer, wheel and keys mapped to the
//             viewport, the address bar and history driving the session, other hosts refused, and the Quantum Link card for timed
//             out, offline and busy, with Re-enable and no other way
import { HOLO_BROWSER, browserQuads, browserSeat, MARS, DEG, SCIENCE_STATION } from '../src/cockpit/layout.js';
import { CABIN_WALK } from '../src/ship/ShipGeometry.js';
import { browserObstacles } from '../src/cockpit/HoloBrowser.js';
import { BrowserScreen } from '../src/cockpit/browser/BrowserScreen.js';
import { RelayClient } from '../src/cockpit/browser/relay.js';

// a relay socket: records what the client sends; the test plays the server through it
class MockWS {

	static all = [];
	constructor( url ) { this.url = url; this.readyState = 1; this.sent = []; MockWS.all.push( this ); }
	send( s ) { this.sent.push( JSON.parse( s ) ); }
	close() { this.readyState = 3; }
	msg( m ) { this.onmessage( { data: JSON.stringify( m ) } ); }
	end( code ) { this.readyState = 3; this.onclose( { code } ); }
	frame( seq ) { const b = new Uint8Array( 8 ); b[ 0 ] = 1; new DataView( b.buffer ).setUint32( 1, seq ); this.onmessage( { data: b.buffer } ); }
	audio( ms, seq, opus ) { const b = new Uint8Array( 9 + opus.length ); b[ 0 ] = 2; const v = new DataView( b.buffer ); v.setUint32( 1, seq ); v.setUint32( 5, ms ); b.set( opus, 9 ); this.onmessage( { data: b.buffer } ); }
	of( t ) { return this.sent.filter( ( m ) => m.t === t ); }
	get first() { return new URL( this.url ).searchParams.get( 'url' ); }

}
// a frame: a canvas standing in for the decoded JPEG ( light: a page the relay could not darken )
const decode = async () => { const cv = document.createElement( 'canvas' ); cv.width = 1152; cv.height = 500; const x = cv.getContext( '2d' ); x.fillStyle = '#fff'; x.fillRect( 0, 0, 1152, 500 ); return cv; };
const ready = ( ws ) => ws.msg( { t: 'ready', sid: 'sess1234', w: 1152, h: 500, maxFps: 24, idleS: 120, maxS: 900 } );
const state = ( ws, url, more = {} ) => ws.msg( { t: 'state', url, title: url.replace( /^https:\/\//, '' ), loading: false, canGoBack: true, canGoForward: false, ...more } );

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const f3 = ( v ) => v.toArray().map( ( x ) => x.toFixed( 2 ) ).join( ', ' );

async function run() {

	// ---- layout ----
	const Q = browserQuads(), seat = browserSeat(), B = HOLO_BROWSER;
	{

		const p = Q.web_pane, k = Q.web_keys, [ cw, ch ] = B.canvas.pane, [ kw, kh ] = B.canvas.keys;
		const to = seat.eye.clone().sub( p.center ).normalize();
		check( 'layout: the pane keeps its canvas\' aspect and faces the seated eye ( within the 7 degree tilt below the eye )', Math.abs( p.w / p.h - cw / ch ) < 1e-6 && to.dot( p.normal ) > 0.99, to.dot( p.normal ).toFixed( 4 ) );
		check( 'layout: the keyboard lies flat on the desk top, in front of the seat, its aspect kept', Math.abs( k.normal.y - 1 ) < 1e-9 && Math.abs( k.center.y - ( B.base.y + B.deskY + 0.002 ) ) < 1e-6 && Math.abs( k.w / k.h - kw / kh ) < 1e-6 && k.center.clone().sub( seat.eye ).setY( 0 ).length() < 0.8, f3( k.center ) );
		const th = Math.tan( 40 * DEG ), a = 16 / 9, out = [];
		for ( const [ name, q ] of Object.entries( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const v = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ).sub( seat.eye );
			const pitch = name === 'web_pane' ? B.pitch : - 40 * DEG; // the keys a glance down
			const yaw = seat.yaw, x = v.x * Math.cos( yaw ) - v.z * Math.sin( yaw ), z0 = v.x * Math.sin( yaw ) + v.z * Math.cos( yaw );
			const y = v.y * Math.cos( - pitch ) - z0 * Math.sin( - pitch ), z = v.y * Math.sin( - pitch ) + z0 * Math.cos( - pitch ); // undo the rest pitch
			if ( z >= 0 || Math.abs( x / - z ) > th * a * 0.98 || Math.abs( y / - z ) > th * 1.02 ) out.push( name );

		}
		check( 'layout: the whole pane in view from the seat at rest, the keys with the head bowed to 40 degrees', ! out.length, out.join( ',' ) );
		let maxYaw = - 180;
		for ( const q of Object.values( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p2 = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			maxYaw = Math.max( maxYaw, Math.atan2( p2.x, - p2.z ) / DEG );

		}
		const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) / DEG;
		check( 'layout: from the helm the desk is abeam to port ( over 60 degrees off the bow, clear of Mars )', maxYaw < - 60 && Math.abs( maxYaw ) > Math.abs( marsYaw ) + 20, `nearest ${ maxYaw.toFixed( 1 ) } deg, Mars ${ marsYaw.toFixed( 1 ) }` );
		const ob = CABIN_WALK.obstacles, mine = browserObstacles(), hit = ( a, b ) => a.min[ 0 ] < b.max[ 0 ] && a.max[ 0 ] > b.min[ 0 ] && a.min[ 2 ] < b.max[ 2 ] && a.max[ 2 ] > b.min[ 2 ];
		check( 'layout: the desk\'s walk boxes are registered and keep off the helm, Mars and the chart table', mine.every( ( m ) => ob.some( ( o ) => o.min[ 0 ] === m.min[ 0 ] && o.max[ 2 ] === m.max[ 2 ] ) ) && mine.every( ( m ) => ! [ 0, 1, 2, 3 ].some( ( i ) => hit( m, ob[ i ] ) ) ),
			mine.map( ( b ) => [ b.min[ 0 ], b.min[ 2 ], b.max[ 0 ], b.max[ 2 ] ].map( ( x ) => x.toFixed( 2 ) ).join( ' ' ) ).join( ' | ' ) );
		const sci = SCIENCE_STATION.base;
		check( 'layout: the desk mirrors the science station across the helm', Math.abs( B.base.x + sci.x ) < 0.01 && Math.abs( B.base.z - sci.z ) < 0.01, `${ f3( B.base ) } vs ${ f3( sci ) }` );

	}

	// ---- app ----
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit&relay=wss://relay.test/';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.holoBrowser && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit, ui = app.ui.el, hb = app.holoBrowser, pane = hb.pane, R = hb.relay;
	app.setHolo( false );
	R.WS = MockWS; R.decode = decode; R.close(); R.retryIn = 0; // the relay mocked ( and any first try at the unresolvable relay.test dropped )
	const opened = [];
	W.open = ( u, t, f ) => { opened.push( [ u, t, f ] ); return null; };
	// at the page's body, as a real key ( dispatched at the window itself, the window's listeners would run in their order of
	// registration, not capture first )
	const key = ( k, code, down = true, o = {} ) => W.document.body.dispatchEvent( new W.KeyboardEvent( down ? 'keydown' : 'keyup', { key: k, code, bubbles: true, cancelable: true, ...o } ) );
	await wait( 800 );
	check( 'app: the desk, chair, beam and hologram meshes are on the bridge; the two canvases are cockpit screens', hb.meshes.length >= 3 && c.meshes.web_pane && c.meshes.web_keys && c.tex.web_pane && app.post.holo.meshes.includes( c.meshes.web_pane ) && hb.holo.length === 3 && hb.holo.every( ( m ) => app.post.holo.meshes.includes( m ) ), `${ hb.meshes.length } meshes, ${ hb.triangles } triangles` );
	check( 'app: no API client: the pane is the Quantum Link only, with a GitHub and a CyberWatch tab', ! hb.gh && pane.tabs.map( ( t ) => t.label ).join() === 'GitHub,CyberWatch' );
	let ws = await until( () => MockWS.all[ 0 ], 5000 );
	check( 'app: aboard ( at the helm ), the link opens at once, on the system\'s GitHub account, one socket', ws && MockWS.all.length === 1 && ws.first === 'https://github.com/' + hb.login(), ws && ws.url );
	ready( ws ); state( ws, 'https://github.com/' + hb.login() ); ws.frame( 1 );
	await wait( 300 );
	check( 'app: away from the desk it asks for standby', ws.of( 'standby' ).length === 1 && ! ws.of( 'active' ).length && R.mode === 'standby' && pane.view === 'page', JSON.stringify( ws.sent ) );
	{

		// standby's picture a second reaches the pane with nobody near ( the holo group wakes for it )
		const t0 = c.last.web_pane;
		ws.frame( 2 );
		await wait( 400 );
		check( 'app: a standby picture repaints the pane from across the bridge', c.last.web_pane > t0 && ! hb.station.near, `${ t0 } ${ c.last.web_pane }` );

	}

	// the page's sound: real Opus ( a 440 Hz tone encoded here ), decoded by the app and played through the ship's master
	if ( typeof W.AudioDecoder === 'function' && typeof AudioEncoder === 'function' ) {

		const opus = [];
		const enc = new AudioEncoder( { output: ( ch ) => { const b = new Uint8Array( ch.byteLength ); ch.copyTo( b ); opus.push( b ); }, error: () => {} } );
		enc.configure( { codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 36000 } );
		const pcm = new Float32Array( 48000 * 0.4 );
		for ( let i = 0; i < pcm.length; i ++ ) pcm[ i ] = 0.3 * Math.sin( i * 2 * Math.PI * 440 / 48000 );
		enc.encode( new AudioData( { format: 'f32-planar', sampleRate: 48000, numberOfFrames: pcm.length, numberOfChannels: 1, timestamp: 0, data: pcm } ) );
		await enc.flush(); enc.close();
		const send = ( t0 ) => opus.forEach( ( b, i ) => ws.audio( t0 + i * 20, 2, b ) );
		const a = app.audio;
		send( 0 );
		await wait( 300 );
		check( 'app sound: nothing plays before the ship\'s sound starts ( Engage or the first gesture )', ! a.started && hb.sound.played === 0 && ! hb.sound.dec, `${ a.started } ${ hb.sound.played }` );
		app._startAudio(); // as Engage or a first gesture does
		await until( () => a.ctx && a.ctx.state === 'running', 3000 );
		send( 1000 );
		await until( () => hb.sound.played >= opus.length - 2, 3000 );
		const ch = hb.sound.chain;
		check( 'app sound: Opus packets decode and play through the ship\'s audio ( its master: the Sound panel\'s mute and volume )', opus.length >= 15 && hb.sound.played >= opus.length - 2 && ch && ch.ctx === a.ctx, `${ opus.length } packets, ${ hb.sound.played } played, state ${ a.ctx && a.ctx.state }` );
		check( 'app sound: from the helm the desk is heard quieter, off to one side', hb.sound.gain > 0.1 && hb.sound.gain < 0.5 && Math.abs( hb.sound.panV ) > 0.2, `${ hb.sound.gain } ${ hb.sound.panV }` );
		hb.__helmGain = hb.sound.gain;

		// the WebAssembly fallback ( no AudioDecoder, as in Safari before 26 ): not fetched until needed, then the same tone plays
		const opusRes = () => W.performance.getEntriesByType( 'resource' ).filter( ( e ) => /opus-decoder/.test( e.name ) ).length;
		check( 'app sound fallback: the WebAssembly decoder is not loaded while AudioDecoder works', opusRes() === 0 && ! hb.sound.usingFallback, W.performance.getEntriesByType( 'resource' ).filter( ( e ) => /opus/i.test( e.name ) ).map( ( e ) => e.name ).join( ' ' ) );
		hb.sound.reset(); hb.sound.AD = null;
		send( 3000 ); // starts the fetch; these packets are dropped
		await until( () => hb.sound.usingFallback || ! hb.sound.fallback, 10000 );
		W.__fbState = `${ hb.sound.usingFallback } ${ !! hb.sound.fallback } ${ hb.sound._loading }`;
		const p0 = hb.sound.played;
		send( 6000 );
		await until( () => hb.sound.played >= p0 + opus.length - 2, 5000 );
		check( 'app sound fallback: with AudioDecoder gone, the WebAssembly decoder ( in a worker ) decodes the Opus tone and plays it through the ship', hb.sound.usingFallback && hb.sound.played - p0 >= opus.length - 2 && opusRes() > 0 && hb.sound.chain.ctx === a.ctx, `${ hb.sound.played - p0 } of ${ opus.length }; ${ W.__fbState }; dec ${ !! hb.sound.dec }` );
		hb.sound.reset();
		check( 'app sound fallback: a new session closes the fallback decoder too', ! hb.sound.dec && hb.sound.live === 0 );

	} else check( 'app sound: WebCodecs is here ( AudioDecoder, AudioEncoder )', false, `${ typeof W.AudioDecoder } ${ typeof AudioEncoder }` );

	// F away from the desk sits at the helm
	app.setWalking( true );
	app.setWalking( false );
	check( 'app: F away from the desk still sits at the helm', c.station === 'helm', c.station );

	// a walker gets from the helm's stand-up spot to behind the desk's chair
	app.setWalking( true );
	let stand;
	{

		const back = [ - Math.sin( B.yaw ), Math.cos( B.yaw ) ];
		const goal = [ B.base.x + back[ 0 ] * 0.95, B.base.z + back[ 1 ] * 0.95 ];
		let reached = true;
		for ( const [ x, z ] of [ [ - 1.3, 1.4 ], goal ] ) {

			for ( let i = 0; i < 2400 && Math.hypot( c.feet.x - x, c.feet.z - z ) > 0.045; i ++ ) { c.walkYaw = Math.atan2( c.feet.x - x, c.feet.z - z ); c.walkStep( 1 / 60, 1, 0, false, 0, 0 ); }
			reached &&= Math.hypot( c.feet.x - x, c.feet.z - z ) < 0.05;

		}
		check( 'app: a walker reaches the desk from the helm', reached, f3( c.feet ) );
		stand = c.feet.clone();

	}
	// keys typed on foot stay the walker's
	key( 'a', 'KeyA' ); key( 'a', 'KeyA', false );
	await wait( 300 );
	check( 'app: on foot the keys are not taken by the browser, and standing beside the desk keeps the one link on standby', ! pane.addr.focus && MockWS.all.length === 1 && R.mode === 'standby', pane.addr.text );

	// F beside the desk sits there; the link opens on the system's GitHub account
	app.setWalking( false );
	await wait( 400 );
	check( 'app: F beside the desk sits in its chair', c.station === 'browser' && ! c.walking && c.eye.distanceTo( seat.eye ) < 1e-6 && app.atBrowser && ! app.atScience, `${ c.station } eye ${ f3( c.eye ) }` );
	{

		const d = Q.web_pane.center.clone().sub( c.eye ).normalize().applyQuaternion( c.headQuat.clone().invert() );
		check( 'app: seated, the view faces the pane', d.z < - 0.9 && Math.abs( d.x ) < 0.15, f3( d ) );

	}
	check( 'app: the note and the legend say how the desk works', ui.dataset.sci === 'on' && /Holo browser/.test( ui.querySelector( '.scinote' ).textContent ) && /type into the page/.test( ui.querySelector( '.hotkeys' ).textContent ) && /Re-enable/.test( ui.querySelector( '.hotkeys' ).textContent ), ui.querySelector( '.hotkeys' ).textContent );
	const login = hb.login();
	check( 'app sound: seated at the desk it plays at full level, centred', hb.sound.gain > 0.85 && Math.abs( hb.sound.panV ) < 0.2, `${ hb.sound.gain } ${ hb.sound.panV }` );
	{

		ws.sent.length = 0;
		key( 'm', 'KeyM', true, { ctrlKey: true } );
		const off = ! hb.sound.on && ws.of( 'audio' ).at( - 1 )?.on === false;
		pane.draw();
		const btn = pane.chromeHits.find( ( h ) => h.key === 'nav:sound' ), kq = hb.keys.items.find( ( k ) => k.id === 'LinkSound' );
		hb.keys.hit( ( kq.x + kq.w / 2 ) / hb.keys.width, ( kq.y + kq.h / 2 ) / hb.keys.height );
		check( 'app sound: Ctrl M, the desk\'s ♪ key and the toolbar speaker toggle it ( and tell the relay )', off && btn && kq && hb.sound.on && ws.of( 'audio' ).at( - 1 )?.on === true, JSON.stringify( ws.sent ) );

	}
	check( 'app: seated, the same link goes active ( no new socket )', MockWS.all.length === 1 && R.sent === 'active' && R.mode === 'active', JSON.stringify( ws.sent.slice( - 3 ) ) );

	// flight keys off: W goes to the page, the engines stay quiet
	{

		const lvl = app.throttleLevel;
		key( 'w', 'KeyW' ); key( 'ShiftLeft', 'ShiftLeft' );
		await wait( 400 );
		const thr = app.thrustCmd.throttle, ab = app.thrustCmd.afterburner;
		key( 'w', 'KeyW', false ); key( 'ShiftLeft', 'ShiftLeft', false );
		check( 'app: W and Shift do not fire the engines at the desk', thr === 0 && ! ab && app.throttleLevel === lvl, `throttle ${ thr }, afterburner ${ ab }` );
		check( 'app: a letter typed goes to the live page', ws.of( 'text' ).some( ( m ) => m.text === 'w' ) && ! pane.addr.focus, JSON.stringify( ws.sent.slice( - 4 ) ) );

	}

	// the real keyboard types the address, the desk key lights, Enter navigates the session
	{

		key( 'l', 'KeyL', true, { ctrlKey: true } );
		check( 'app: Ctrl+L selects the address bar', pane.addr.focus && pane.addr.all, JSON.stringify( pane.addr ) );
		for ( const ch of 'Ramnet-Lab/ramnets-universe' ) key( ch, ch === '/' ? 'Slash' : ch === '-' ? 'Minus' : /[a-z]/i.test( ch ) ? 'Key' + ch.toUpperCase() : 'Digit' + ch, true, { shiftKey: /[A-Z]/.test( ch ) } );
		check( 'app: the real keys type into the address bar and light the desk keys', pane.addr.text === 'Ramnet-Lab/ramnets-universe' && hb.keys.lit.has( 'KeyE' ), `${ pane.addr.text }` );
		const ev = new W.KeyboardEvent( 'keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true } );
		W.document.body.dispatchEvent( ev );
		check( 'app: the key events are kept from the game ( default prevented )', ev.defaultPrevented );
		check( 'app: Enter sends the address to the session', ws.of( 'nav' ).at( - 1 )?.url === 'Ramnet-Lab/ramnets-universe' && ! pane.addr.focus, JSON.stringify( ws.of( 'nav' ) ) );
		state( ws, 'https://github.com/Ramnet-Lab/ramnets-universe' );

	}

	// a tap on a desk key types it ( the keyboard's own hit )
	{

		const kb = hb.keys, kq = kb.items.find( ( k ) => k.id === 'KeyG' );
		pane.focusAddress();
		const r = kb.hit( ( kq.x + kq.w / 2 ) / kb.width, ( kq.y + kq.h / 2 ) / kb.height );
		check( 'app: a tap on the desk\'s G key types g', r && r.holo && pane.addr.text === 'g' && kb.lit.has( 'KeyG' ), JSON.stringify( pane.addr ) );
		pane.addr.focus = false;

	}

	// clicks through the cockpit's picking: centre of a canvas point on screen
	const at = ( k, u, v ) => {

		const q = c.quads[ k ];
		const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const d = p.sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
		const f = W.innerHeight / 2 / c.th;
		return [ W.innerWidth / 2 + d.x / - d.z * f, W.innerHeight / 2 - d.y / - d.z * f ];

	};
	const click = ( k, u, v ) => { const [ x, y ] = at( k, u, v ), w = W.innerWidth, h = W.innerHeight; c.pointerMove( x, y, w, h ); c.pointerDown( x, y, w, h ); return c.pointerUp( x, y, w, h ); };
	const [ PW, PH ] = B.canvas.pane;
	await wait( 600 );
	{

		const r = click( 'web_pane', ( PW - 78 ) / PW, 75 / PH );
		check( 'app: Open opens the live page in a real tab ( no opener )', r.holo && opened.length === 1 && opened[ 0 ][ 0 ] === 'https://github.com/Ramnet-Lab/ramnets-universe' && /noopener/.test( opened[ 0 ][ 2 ] ), JSON.stringify( opened ) + ' ' + JSON.stringify( r ) );
		check( 'app: a click on the pane neither zooms nor flies', c.zoomName !== 'web_pane' && r.action === null, `${ c.zoomName }` );
		ws.sent.length = 0;
		click( 'web_pane', 0.5, 0.55 );
		check( 'app: a click on the page clicks the live page', ws.of( 'mouse' ).some( ( m ) => m.type === 'down' ) );

	}
	{

		ws.sent.length = 0;
		const r = click( 'web_pane', ( 10 + 460 + 230 ) / PW, 26 / PH );
		check( 'app: the CyberWatch tab navigates the one session', r.holo && pane.cur === 1 && MockWS.all.length === 1 && ws.of( 'nav' ).at( - 1 )?.url === 'https://cyberwatch24.com', JSON.stringify( ws.sent ) );
		state( ws, 'https://www.cyberwatch24.com/' );
		click( 'web_pane', ( 10 + 230 ) / PW, 26 / PH );
		check( 'app: and the GitHub tab goes back to its last page', pane.cur === 0 && ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/Ramnet-Lab/ramnets-universe', JSON.stringify( ws.of( 'nav' ) ) );
		state( ws, 'https://github.com/Ramnet-Lab/ramnets-universe' );

	}
	{

		ws.sent.length = 0;
		const [ x, y ] = at( 'web_pane', 0.5, 0.6 );
		c.pointerMove( x, y, W.innerWidth, W.innerHeight );
		const used = c.wheel( x, y, 300, W.innerWidth, W.innerHeight, { px: 300 } );
		check( 'app: the wheel over the pane scrolls the live page', used && ws.of( 'wheel' ).length === 1, JSON.stringify( ws.sent ) );

	}

	// a system change: the GitHub tab, browsed away, keeps its page and offers the new account
	{

		ws.sent.length = 0;
		hb.login = () => 'octo-sys';
		await wait( 300 );
		check( 'app: a system change leaves a browsed GitHub tab alone and offers Go to octo-sys', pane.chip === 'octo-sys' && ! ws.of( 'nav' ).length );
		state( ws, 'https://github.com/' + login );
		pane.tabs[ 0 ].url = 'https://github.com/octo-sys'; pane.tabs[ 0 ].home = pane.tabs[ 0 ].url; pane.tabs[ 0 ].login = 'octo-sys'; pane.chip = null;
		state( ws, 'https://github.com/octo-sys' );
		hb.login = () => 'next-sys';
		await wait( 300 );
		check( 'app: a system change moves a GitHub tab still on the old system\'s page', ws.of( 'nav' ).at( - 1 )?.url === 'https://github.com/next-sys' && ! pane.chip, JSON.stringify( ws.of( 'nav' ) ) );
		state( ws, 'https://github.com/next-sys' );

	}

	// an end: the last picture stays up dimmed, the link comes back by itself; Enter tries at once
	{

		ws.msg( { t: 'end', reason: 'idle' } ); ws.end( 1000 );
		await wait( 300 );
		pane.draw();
		check( 'app: an ended link keeps the last picture up, dimmed, with the strip and Re-enable', R.state === 'ended' && pane.view === 'dim' && R.frame && pane.chromeHits.some( ( h ) => h.key === 'link:enable' ) && MockWS.all.length === 1 );
		await until( () => MockWS.all.length === 2, 4000 );
		ws = MockWS.all.at( - 1 );
		check( 'app: it reconnects by itself after the backoff, on the shown tab\'s page', MockWS.all.length === 2 && ws.first === 'https://github.com/next-sys' && pane.view === 'dim', ws.url );
		ws.end( 1006 );
		await wait( 100 );
		key( 'Enter', 'Enter' );
		ws = MockWS.all.at( - 1 );
		check( 'app: Enter while seated tries at once', MockWS.all.length === 3 && R.state === 'connecting' );
		ready( ws ); ws.frame( 3 );
		await wait( 300 );
		check( 'app: the new picture replaces the dimmed one; seated, the new session stays active ( its default )', pane.view === 'page' && R.mode === 'active' && ! ws.of( 'standby' ).length, `${ pane.view } ${ R.state } ${ R.stale } ${ JSON.stringify( ws.sent ) }` );

	}

	// Esc stands up behind the chair; then the keys are the walker's again
	key( 'Escape', 'Escape' );
	await wait( 200 );
	check( 'app: Esc stands up behind the desk\'s chair on open floor', c.walking && c._floorAt( c.feet.x, c.feet.z ) && c.feet.distanceTo( stand ) < 0.1 && ui.dataset.sci === 'off', `${ f3( c.feet ) } note ${ ui.dataset.sci }` );
	const n0 = ws.sent.length;
	key( 'q', 'KeyQ' ); key( 'q', 'KeyQ', false );
	check( 'app: standing, the keys are not typed into the browser', ws.sent.length === n0 && ! pane.addr.focus );
	await wait( 300 );
	check( 'app: stood up, the link drops to standby', ws.of( 'standby' ).length >= 1 && R.mode === 'standby' && R.live, JSON.stringify( ws.sent.slice( - 3 ) ) );
	app.setWalking( false, 'helm' );

	// the tab hidden past hideS lets the link go; visible again, it comes back
	{

		const D = W.document, hidden = ( on ) => { Object.defineProperty( D, 'hidden', { configurable: true, get: () => on } ); D.dispatchEvent( new W.Event( 'visibilitychange' ) ); };
		hb.hideS = 0.2;
		ws.sent.length = 0;
		hidden( true );
		check( 'app: the tab hidden, the link is on standby at once', R.want === 'standby' && R.sent === 'standby', JSON.stringify( ws.sent ) );
		await wait( 500 );
		check( 'app: hidden past hideS, the link is released', ws.readyState === 3 && ! R.keep && ! R.open );
		const n = MockWS.all.length;
		hidden( false );
		ws = await until( () => MockWS.all.length > n && MockWS.all.at( - 1 ), 3000 );
		check( 'app: visible again, it reconnects at once', ws && MockWS.all.length === n + 1 && MockWS.all.filter( ( w ) => w.readyState === 1 ).length === 1 );
		ready( ws ); ws.frame( 4 );
		hb.hideS = 60;
		// pagehide releases, pageshow brings it back
		W.dispatchEvent( new W.Event( 'pagehide' ) );
		await wait( 100 );
		check( 'app: pagehide releases the link', ws.readyState === 3 && ! R.open );
		W.dispatchEvent( new W.Event( 'pageshow' ) );
		ws = await until( () => MockWS.all.at( - 1 ).readyState === 1 && MockWS.all.at( - 1 ), 3000 );
		check( 'app: pageshow brings it back', ws && R.open );
		ready( ws ); ws.frame( 5 );
		// leaving the cockpit releases after leaveS; boarding again reconnects
		hb.leaveS = 0.3;
		app.setMode( 'chase' );
		await wait( 900 );
		check( 'app: out of the cockpit, the link is released after leaveS', ws.readyState === 3 && ! R.keep );
		const m = MockWS.all.length;
		app.setMode( 'cockpit' );
		ws = await until( () => MockWS.all.length > m && MockWS.all.at( - 1 ), 3000 );
		check( 'app: back aboard, it reconnects', !! ws && MockWS.all.filter( ( w ) => w.readyState === 1 ).length === 1 );
		hb.leaveS = 15;

	}

}

// ---- live: the pane on its own, on a mock relay
async function runLive() {

	const make = () => { const r = new RelayClient( { url: 'wss://relay.test/', WebSocket: MockWS, decode } ); const p = new BrowserScreen( r, 1 ); p.direct = true; p.draw(); return [ p, r ]; };
	const n0 = MockWS.all.length;
	const [ p, r ] = make();
	const [ W, H ] = HOLO_BROWSER.canvas.pane, TOP = 104, BOT = H - 30;
	p.enable(); // a one-off link ( nothing holds it: HoloBrowser's own is tested above )
	const ws = MockWS.all.at( - 1 );
	const q = ws && new URL( ws.url ).searchParams;
	check( 'live: enabled, the pane opens a session at the page area\'s aspect', MockWS.all.length === n0 + 1 && r.state === 'connecting' && Math.abs( q.get( 'w' ) / q.get( 'h' ) - W / ( BOT - TOP ) ) < 0.01, ws && ws.url );
	ready( ws ); state( ws, 'https://github.com/Ramnet-Lab' );
	p.draw(); await wait( 400 ); p.draw(); // settle ( the fonts' own repaint )
	ws.frame( 1 ); // the first picture repaints the whole pane ( the standby screen goes ); the next only the page area
	await wait( 50 ); p.draw();
	ws.frame( 2 );
	await wait( 50 );
	check( 'live: a frame is acked and repaints only the page area', ws.of( 'ack' ).length === 2 && p.dirty && ( p.draw(), JSON.stringify( p.dirtyRect ) === JSON.stringify( [ 0, TOP, W, BOT - TOP ] ) ), JSON.stringify( p.dirtyRect ) );
	const px = p.ctx.getImageData( Math.round( W / 2 * p.res ), Math.round( ( TOP + 200 ) * p.res ), 1, 1 ).data;
	check( 'live: a light page is painted dark in the page area ( inverted for the additive pane ), tinted toward cyan', px[ 2 ] < 60 && px[ 0 ] <= px[ 2 ], Array.from( px ).join( ',' ) );
	ws.sent.length = 0;
	p.hover( 0.25, ( TOP + ( BOT - TOP ) / 2 ) / H ); r.tick( 0.016 );
	p.hit( 0.25, ( TOP + ( BOT - TOP ) / 2 ) / H );
	const mv = ws.of( 'mouse' );
	check( 'live: hover and click map to the viewport', mv.length === 3 && mv[ 0 ].type === 'move' && mv[ 1 ].type === 'down' && mv[ 2 ].type === 'up' && Math.abs( mv[ 1 ].x - 288 ) <= 1 && Math.abs( mv[ 1 ].y - 250 ) <= 1, JSON.stringify( mv ) );
	ws.sent.length = 0;
	p.wheel( 120 );
	p.key( { key: 'x', code: 'KeyX' } ); p.key( { key: 'Enter', code: 'Enter' } ); p.paste( 'two\nlines' );
	check( 'live: wheel, typing and paste go to the page', ws.of( 'wheel' )[ 0 ]?.dy === 120 && ws.of( 'text' ).map( ( m ) => m.text ).join( '|' ) === 'x|two\nlines' && ws.of( 'key' )[ 0 ]?.key === 'Enter', JSON.stringify( ws.sent ) );
	ws.sent.length = 0;
	p.key( { key: 'l', code: 'KeyL', ctrl: true } );
	check( 'live: Ctrl L takes the address bar, with the live page\'s address', p.addr.focus && p.addr.text === 'github.com/Ramnet-Lab' && ! ws.sent.length );
	p.addr.text = 'example.com'; p.key( { key: 'Enter', code: 'Enter' } ); p.draw();
	check( 'live: another host is refused here, never sent, and said in the status line', ! ws.of( 'nav' ).length && r.blocked && r.blocked.reason === 'host' );
	p.focusAddress(); p.addr.text = 'cyberwatch24.com'; p.key( { key: 'Enter', code: 'Enter' } );
	p.back(); p.key( { key: 'ArrowRight', code: 'ArrowRight', alt: true } ); p.reload();
	check( 'live: the address bar and back, forward, reload drive the session', ws.of( 'nav' )[ 0 ]?.url === 'cyberwatch24.com' && ws.sent.map( ( m ) => m.t ).slice( 1 ).join( ',' ) === 'back,forward,reload', JSON.stringify( ws.sent ) );
	p.draw();
	const open = p.chromeHits.find( ( h ) => h.key === 'open' );
	check( 'live: Open goes to the live page\'s real address; no API mode anywhere', open && open.act && open.act.open === 'https://github.com/Ramnet-Lab' && ! p.chromeHits.some( ( h ) => /api|bm:/.test( h.key ) ) );
	// the card of a one-off link ( nothing holds it ): timed out, offline, busy; Re-enable each time
	const card = () => { p.draw(); return p.chromeHits.find( ( h ) => h.key === 'link:enable' ); };
	for ( const [ how, end, want ] of [ [ 'idle', ( w ) => { w.msg( { t: 'end', reason: 'idle' } ); w.end( 1000 ); }, 'Quantum Link timed out' ], [ 'hard cap', ( w ) => { w.msg( { t: 'end', reason: 'max-duration' } ); w.end( 1000 ); }, 'Quantum Link timed out' ], [ 'offline', ( w ) => w.end( 1006 ), 'Quantum Link offline' ], [ 'busy', ( w ) => { w.msg( { t: 'error', code: 'busy' } ); w.end( 4503 ); }, 'Quantum Link busy' ] ] ) {

		const w = MockWS.all.at( - 1 ), n = MockWS.all.length;
		if ( how !== 'offline' && how !== 'busy' ) ready( w );
		end( w );
		for ( let i = 0; i < 6; i ++ ) p.update( 0.5 );
		const b = card();
		const ok = b && MockWS.all.length === n;
		const head = ( await import( '../src/cockpit/browser/linkCard.js' ) ).linkCard( r )[ 0 ];
		check( `live, a one-off link: ${ how } shows the ${ want } card with Re-enable, and nothing reconnects by itself`, ok && head === want, `${ head } ${ MockWS.all.length - n }` );
		p.hit( ( b.x + b.w / 2 ) / W, ( b.y + b.h / 2 ) / H );
		check( `live: ${ how }: Re-enable opens a new session`, MockWS.all.length === n + 1 && r.state === 'connecting' );

	}

}

try {

	await run();
	await runLive();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
