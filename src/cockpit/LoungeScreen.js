import { LOUNGE_SCREEN, LOUNGE_KEY, loungeScreenQuad, loungeSeats } from './layout.js';
import { LOUNGE_SEAT_Z } from '../ship/interior/seating.js';
import { SEAT } from '../ship/ShipGeometry.js';
import { screenMaterial } from './CockpitMaterials.js';
import { TvScreen } from './browser/TvScreen.js';
import { RelayClient, relayUrl } from './browser/relay.js';
import { LinkAudio } from './browser/LinkAudio.js';

// The crew lounge's film screen: a big wall screen on the lounge's inboard wall ( layout LOUNGE_SCREEN; its housing is part of the
// lounge's dressing, src/ship/BridgeProps.js ) showing YouTube, and only YouTube, through the ship's relay ( the Quantum Link's
// relay with its site set 'youtube': the relay itself refuses every other site, src/cockpit/browser/relay.js ). The sofa's five
// seats face it.
//
// Wiring ( the App ): new LoungeScreen( app ) once the cockpit is built; frame( dt ) each cockpit frame, away( dt ) each frame
// outside the cockpit.
//
//   the screen    the cockpit screen 'tv_screen' ( Cockpit.mountHolo, prefix 'tv_' ): picked only from inside the lounge, never
//                 passed to the main viewer, uploaded at the film's own rate. Every click acts on the page ( on foot or seated ).
//   the seats     'lounge0' .. 'lounge4' ( Cockpit.addSeat ): F beside the sofa sits in the nearest seat facing the screen, Esc
//                 leaves a film's full screen, else stands up. Seated, the real keyboard types into the page ( YouTube's own keys:
//                 k or space plays and pauses, f fills the screen, j and l skip, the arrows seek and set the volume ), Ctrl L
//                 opens the strip's search box.
//   the link      held while the visitor is in the lounge ( active ) and for LEAVE_S after they leave it ( standby, the film playing
//                 on ), let go after that, when the visitor leaves the cockpit for OUT_S, the tab is hidden for HIDE_S, or the page
//                 goes away. It comes back on the next visit, on the same page and, for a film, at the same moment.
//   the sound     the film's sound through the ship's audio, from the screen: full in the lounge, faint through the walls elsewhere
//                 aboard, none outside the cockpit. The strip's ♪ or Ctrl M turns it off ( the relay stops sending ).

const L = LOUNGE_SCREEN;
const LEAVE_S = 120, OUT_S = 15, HIDE_S = 60; // s
const THROUGH_WALLS = 0.3; // the sound's level outside the lounge, aboard

// the eye ( eye space ) in the lounge, the room's walls a few cm in
export function inLounge( eye ) {

	const [ x0, z0, x1, z1 ] = L.room, x = eye.x + SEAT.x, z = eye.z + SEAT.z;
	return x > x0 + 0.05 && x < x1 - 0.05 && z > z0 + 0.05 && z < z1 - 0.05;

}

// the key or paste event's target is the scene ( the page itself or the canvas ), not a focused field or button of the interface
export function sceneHasFocus( t ) {

	if ( ! t || ! t.tagName ) return true; // the window or the document
	return t.tagName === 'CANVAS' || t.tagName === 'BODY' || t.tagName === 'HTML';

}

export class LoungeScreen {

	// opts: relay: { url, WebSocket, decode } ( tests: a mock relay )
	constructor( app, { relay } = {} ) {

		this.app = app;
		const c = this.cockpit = app.cockpit;
		this.relay = new RelayClient( { url: relayUrl(), ...( relay || {} ), site: 'youtube' } );
		this.screen = new TvScreen( this.relay, 1 );
		this.sound = new LinkAudio( () => this.app.audio );
		this.relay.onAudio = ( ms, seq, opus ) => this.sound.packet( ms, seq, opus );
		this.relay.onReset = () => this.sound.reset();
		this.screen.sound = this.sound;
		this.screen.onSound = () => this.toggleSound();
		this.quad = loungeScreenQuad();
		this._leftT = Infinity; // s since the eye was last in the lounge ( Infinity: never yet, the link waits for a first visit )
		this._outT = 0; this._hidden = false; this._gone = false; this._paused = false;

		this.seats = loungeSeats( LOUNGE_SEAT_Z );
		for ( const [ n, spec ] of Object.entries( this.seats ) ) c.addSeat( n, spec );
		c.mountHolo( 'tv_', { screen: this.screen }, { [ LOUNGE_KEY ]: this.quad }, ( k, tex ) => { const m = screenMaterial( k, tex ); m.set?.( 'gain', L.gain ); return m; },
			{ near: () => this.here || this.screen.dirty, pick: () => this.here } );

		if ( typeof document !== 'undefined' && typeof window !== 'undefined' ) {

			this._onVis = () => this._syncHidden();
			this._onHide = () => { this._gone = true; this.relay.release(); };
			this._onShow = () => { this._gone = false; };
			this._onKey = ( e ) => this._keydown( e );
			this._onKeyLate = ( e ) => this._keyAfter( e );
			this._onPaste = ( e ) => this._pasted( e );
			document.addEventListener( 'visibilitychange', this._onVis );
			window.addEventListener( 'pagehide', this._onHide );
			window.addEventListener( 'pageshow', this._onShow );
			window.addEventListener( 'keydown', this._onKey, true );
			window.addEventListener( 'keydown', this._onKeyLate ); // after the ship's Input ( added before this ), in the bubble
			window.addEventListener( 'paste', this._onPaste, true );

		}

	}

	// the host paused the page ( App.setPaused: the frame loop stops, the document stays shown ): as a hidden tab, standby at once and
	// let go after HIDE_S
	setPaused( on ) {

		this._paused = !! on;
		this._syncHidden();

	}

	// the tab hidden or the host's pause: standby, and the link let go after HIDE_S ( nothing runs frame() meanwhile ). The timer starts
	// on the change to inactive only, and stops only once every reason has cleared ( repeated changes never hold the link )
	_syncHidden() {

		const off = this._paused || ( typeof document !== 'undefined' && document.hidden );
		if ( off === !! this._off ) return;
		this._off = off;
		clearTimeout( this._hideTimer ); this._hideTimer = null;
		if ( off ) { this.relay.setMode( 'standby' ); this._hideTimer = setTimeout( () => { this._hidden = true; this.relay.release(); }, HIDE_S * 1000 ); }
		else this._hidden = false;

	}

	// the eye is in the lounge ( on foot or seated on the sofa ), in the cockpit
	get here() { const c = this.cockpit; return this.app.mode === 'cockpit' && c.active && inLounge( c.eye ); }

	// seated on the sofa ( the keys are the screen's )
	get seated() { const c = this.cockpit; return this.app.mode === 'cockpit' && c.active && ! c.walking && !! this.seats[ c.station ]; }

	frame( dt = 0 ) {

		const R = this.relay, here = this.here;
		this.screen.away = ! here;
		this._outT = 0;
		this._leftT = here ? 0 : this._leftT + dt;
		// held while here; after leaving, only a link still held stays held for LEAVE_S ( one let go waits for the next visit )
		if ( this._hidden || this._gone || ! R.available || ( ! here && ( ! R.keep || this._leftT > LEAVE_S ) ) ) R.release();
		else {

			R.hold( { w: L.page[ 0 ], h: L.page[ 1 ], first: () => this.screen.firstUrl() } );
			R.setMode( here ? 'active' : 'standby' );

		}
		R.tick( dt );
		this._placeSound( here ? 1 : THROUGH_WALLS );

	}

	// a frame outside the cockpit: no sound, standby, let go after OUT_S
	away( dt = 0 ) {

		const R = this.relay;
		this.screen.away = true;
		R.setMode( 'standby' );
		this._placeSound( 0 );
		this._outT += dt;
		if ( R.keep && this._outT > OUT_S ) R.release();
		R.tick( dt );

	}

	// the sound from the screen: the eye's distance to it ( a big screen: as loud from the sofa as the desk's pane from its chair )
	// and which side of the view it is on
	_placeSound( k ) {

		const c = this.cockpit, d = this.quad.center.clone().sub( c.eye ), dist = d.length();
		d.applyQuaternion( c.headQuat.clone().invert() );
		this.sound.place( Math.max( 0, dist - 1.6 ), dist > 1e-3 ? d.x / dist : 0, k );

	}

	toggleSound() {

		this.sound.setOn( ! this.sound.on );
		this.relay.setAudio( this.sound.on );
		this.screen.dirty = true;

	}

	// the real keyboard while seated on the sofa: every key goes to the screen ( a form field elsewhere, the function keys, the real
	// browser's own Ctrl and Cmd shortcuts pass ); Escape closes the search box, else stands up
	_keydown( e ) {

		if ( ! this.seated || ! sceneHasFocus( e.target ) ) return; // a focused button or field of the interface keeps its keys
		if ( /^F\d{1,2}$/.test( e.key ) ) return;
		// copy, paste and the real browser's tabs keep their default, but never reach the ship's keys ( Ctrl C is not the C key )
		if ( ( ( e.ctrlKey || e.metaKey ) && ! /^[lLkKmMrRaA]$/.test( e.key ) ) || ( e.altKey && ! /^Arrow(Left|Right)$/.test( e.key ) ) ) { e.stopImmediatePropagation(); return; }
		e.preventDefault();
		e.stopImmediatePropagation();
		this.key( { key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey } );

	}

	// a modified key that reached the ship's Input from a focused interface button ( its own handlers ran, so it is not stopped
	// before them ): taken back out of the ship's keys ( pressed and held ) while seated, so Ctrl C never acts as C
	_keyAfter( e ) {

		if ( ! this.seated || ! ( e.ctrlKey || e.metaKey || e.altKey ) ) return;
		const inp = this.app.input;
		if ( inp && inp.pressed ) inp.pressed.delete( e.code );
		if ( inp && inp.keys ) inp.keys.delete( e.code ); // held too: down() would steer

	}

	key( e ) {

		if ( e.key === 'Escape' && ! this.screen.search.focus ) {

			if ( this.screen.full ) this.screen.fullScreen(); // out of a film's full screen first
			else if ( this.screen.escToPage() ) this.screen.relay.key( { key: 'Escape', code: 'Escape' } ); // just after an f: the page's
			else if ( this.seated && this.app.setWalking ) this.app.setWalking( true );
			return true;

		}
		return this.screen.key( e );

	}

	_pasted( e ) {

		if ( ! this.seated || ! sceneHasFocus( e.target ) ) return; // a paste into a field of the interface ( TARS's chat ) stays there
		const s = e.clipboardData && e.clipboardData.getData( 'text' );
		if ( ! s ) return;
		e.preventDefault();
		this.screen.paste( s );

	}

	dispose() {

		this.relay.release();
		this.sound.dispose();
		clearTimeout( this._hideTimer );
		if ( this._onVis ) {

			document.removeEventListener( 'visibilitychange', this._onVis );
			window.removeEventListener( 'pagehide', this._onHide ); window.removeEventListener( 'pageshow', this._onShow );
			window.removeEventListener( 'keydown', this._onKey, true ); window.removeEventListener( 'keydown', this._onKeyLate ); window.removeEventListener( 'paste', this._onPaste, true );

		}

	}

}
