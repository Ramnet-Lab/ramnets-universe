// The science station's instruments: three projected panes, the TARGET strip raked off the desk and the control pad of light on it
// ( the station's quads: layout SCIENCE_STATION; the projection: HoloDesk ), and the real keyboard while seated.
//
//   const deck = new ScienceDeck( app )
//   deck.mountOn( app )    mounts the screens as holograms on the cockpit ( Cockpit.mountScience ) and builds the desk's light
//   deck.frame( dt )       per cockpit frame while near: the holograms' gain follows the eye's adaptation
//   deck.screens.pad       1400x400: the control pad ( PadScreen ); deck.act( id ) works any of its keys
//   deck.screens.{ spectrum 640x360, eoir 400x400, radio 640x360, target 640x120 }: cockpit Screens ( theme.js ): each frame call
//       s.update( dt ) ( cheap; repaints itself at ~10 Hz while the deck is active ), then upload s.canvas when s.draw() is true.
//       hit( u, v ) -> action | null ( the deck already did the app side; action.zoom: zoom onto that screen ), hover( u, v ),
//       wheel( dy ) zooms the wavelength axis / the image
//   deck.setActive( on )   on while the player sits at the station or stands near it; inactive screens do no work
//   deck.update( dt )      the four updates in one call
//   deck.telescope         { az, el } radians, ship frame ( az 0 dead ahead, + to starboard; el + up ): where the radio beam points
//
// Reads the app read-only ( world, galaxy, ship, flight, selected, course, anomalies ) and acts only through its public methods
// ( selectByName, setCourse, anomalies.target ). Fetches GitHub detail for the target only ( RepoData ), through the GitHub relay.

import { Sky } from './Sky.js';
import { SpectrumScreen } from './SpectrumScreen.js';
import { EoirScreen } from './EoirScreen.js';
import { RadioScreen } from './RadioScreen.js';
import { TargetScreen } from './TargetScreen.js';
import { PadScreen } from './PadScreen.js';
import { HoloDesk } from './HoloDesk.js';

const SLEW = 5 * Math.PI / 180; // a slew key's step

// the real keyboard, seated: event code ( with Shift for the slews ) -> a pad key. The app keeps F ( stand up ), Esc, M, G, H, K, L,
// O and the time warp keys
export const KEYMAP = {
	Digit1: 'spectrum:band:XRAY', Digit2: 'spectrum:band:UV', Digit3: 'spectrum:band:VIS', Digit4: 'spectrum:band:NIR', Digit5: 'spectrum:band:IR', Digit6: 'spectrum:band:RADIO', Digit7: 'spectrum:band:FULL',
	KeyQ: 'spectrum:ids', KeyW: 'spectrum:log', KeyE: 'spectrum:hold',
	KeyV: 'eoir:band:VIS', KeyN: 'eoir:band:NIR', KeyT: 'eoir:band:TIR', KeyP: 'eoir:pal', Minus: 'eoir:zout', Equal: 'eoir:zin', NumpadSubtract: 'eoir:zout', NumpadAdd: 'eoir:zin',
	KeyC: 'target:centre', ArrowLeft: 'target:prev', ArrowRight: 'target:next', Enter: 'target:nav', NumpadEnter: 'target:nav',
	KeyS: 'radio:scan', KeyD: 'radio:track', KeyB: 'radio:labels', ArrowUp: 'radio:slew:el+', ArrowDown: 'radio:slew:el-', ShiftArrowLeft: 'radio:slew:az-', ShiftArrowRight: 'radio:slew:az+',
	KeyZ: 'view:zoom',
};

export class ScienceDeck {

	constructor( app ) {

		this.app = app;
		this.sky = new Sky( app );
		this.active = false;
		this._last = 0;
		this.ms = 0; // smoothed ms per frame the instruments cost ( their ticks and paints )
		this.screens = { spectrum: new SpectrumScreen( this ), eoir: new EoirScreen( this ), radio: new RadioScreen( this ), target: new TargetScreen( this ), pad: new PadScreen( this ) };
		this.screens.pad.onAction = ( id ) => this.act( id );
		this.desk = null;
		this._onKey = ( e ) => this._keydown( e );
		if ( typeof window !== 'undefined' ) window.addEventListener( 'keydown', this._onKey, true );

	}

	// the screens as holograms on the cockpit, and the desk's light ( HoloDesk ): their meshes are drawn by the hologram overlay
	mountOn( app ) {

		const c = app.cockpit;
		this.desk = new HoloDesk( app );
		const keys = c.mountScience( this, this.desk.matFn );
		this.desk.attach( keys.map( ( k ) => c.meshes[ k ] ) );
		// a first picture for the holograms seen from across the bridge before anyone comes near ( the cockpit uploads each once )
		try { this._refresh( 0.1 ); for ( const k in this.screens ) { const sc = this.screens[ k ]; if ( sc.tick ) sc.tick( 0.1 ); sc.dirty = true; } } catch ( err ) { console.warn( 'science first picture:', err ); }
		return keys;

	}

	frame( dt ) {

		if ( this.desk && this.active ) this.desk.frame( dt );

	}

	// seated at the station ( the keys are the pad's )
	get seated() {

		const app = this.app, c = app && app.cockpit;
		return !! c && app.mode === 'cockpit' && c.active && ! c.walking && c.station === 'science';

	}

	// a pad key's work, from a tap on the pad or the real keyboard: the same as the panes' own buttons
	act( id ) {

		const [ inst, ...rest ] = id.split( ':' ), arg = rest.join( ':' ), s = this.screens, c = this.app && this.app.cockpit;
		let a = null;
		if ( inst === 'spectrum' || inst === 'eoir' || inst === 'target' ) {

			const scr = s[ inst ], b = { id: arg };
			if ( inst === 'target' && arg === 'nav' && ! ( this.sky.target && this.sky.target.select ) ) return { op: 'pad', key: id, off: true };
			if ( inst === 'eoir' && arg === 'pal' && scr.band !== 'TIR' ) return { op: 'pad', key: id, off: true };
			a = scr.press( b );
			scr.dirty = true;

		} else if ( inst === 'radio' ) {

			const r = s.radio;
			if ( arg.startsWith( 'slew:' ) ) {

				const d = arg.slice( 5 );
				r.mode = 'POINT';
				if ( d === 'az-' || d === 'az+' ) { let az = r.beam.az + ( d === 'az+' ? SLEW : - SLEW ); az = Math.atan2( Math.sin( az ), Math.cos( az ) ); r.beam.az = az; } else r.beam.el = Math.max( - Math.PI / 2, Math.min( Math.PI / 2, r.beam.el + ( d === 'el+' ? SLEW : - SLEW ) ) );
				a = { op: 'point', az: r.beam.az, el: r.beam.el };

			} else a = r.press( { id: arg } );
			r.dirty = true;

		} else if ( inst === 'view' && c ) {

			const zoomed = c.zoomName && c.zoomDir > 0 ? c.zoomName : null;
			const want = arg === 'zoom' ? ( zoomed ? null : 'sci_' + this.facing() ) : 'sci_' + arg;
			c.zoomTo( zoomed === want ? null : want );
			a = { op: 'view', pane: want };

		}

		return a ? { ...a, key: id } : { op: 'pad', key: id };

	}

	// the pane the seated head faces most nearly
	facing() {

		const c = this.app && this.app.cockpit, y = c ? c.yaw || 0 : 0; // the head's yaw about the station's forward: + turns left
		return y > 0.42 ? 'spectrum' : y < - 0.42 ? 'radio' : 'eoir';

	}

	_keydown( e ) {

		if ( ! this.seated ) return;
		const t = e.target;
		if ( t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ) ) return;
		if ( e.ctrlKey || e.metaKey || e.altKey ) return;
		if ( ! this.key( { code: e.code, shift: e.shiftKey, repeat: e.repeat } ) ) return;
		e.preventDefault();
		e.stopImmediatePropagation();

	}

	// a key for the pad ( { code, shift, repeat } ): seated here, or a science pane in use on the main viewer. True when it is the pad's
	key( e ) {

		const code = e.shift && ( e.code === 'ArrowLeft' || e.code === 'ArrowRight' ) ? 'Shift' + e.code : e.code;
		const id = KEYMAP[ code ];
		if ( ! id ) return false;
		if ( ! e.repeat || id.startsWith( 'radio:slew' ) || id.startsWith( 'eoir:z' ) ) this.screens.pad.press( id );
		return true;

	}

	dispose() {

		if ( typeof window !== 'undefined' ) window.removeEventListener( 'keydown', this._onKey, true );

	}

	get telescope() {

		return this.screens.radio.beam;

	}

	setActive( on ) {

		on = !! on;
		if ( on === this.active ) return;
		this.active = on;
		if ( on ) { this._last = 0; for ( const k in this.screens ) { this.screens[ k ]._acc = 1; this.screens[ k ].dirty = true; } }

	}

	update( dt ) {

		for ( const k in this.screens ) this.screens[ k ].update( dt );

	}

	// the sky's geometry once per instrument tick, whichever screen asks first ( at most every 40 ms )
	_refresh( step ) {

		const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
		if ( this._last && now - this._last < 40 ) return;
		const dt = this._last ? Math.min( 1, ( now - this._last ) / 1000 ) : step;
		this._last = now;
		this.sky.refresh( dt );

	}

	// the target to the nav computer: a wormhole through the anomalies' own target ( selected, course laid in ), anything else
	// selectable by setCourse
	toNav( t ) {

		const app = this.app;
		if ( ! t || ! t.select ) return null;
		if ( t.kind === 'wormhole' && app.anomalies && app.anomalies.target ) app.anomalies.target( t.select );
		else { if ( app.selectByName ) app.selectByName( t.select ); if ( app.setCourse ) app.setCourse( t.select ); }
		return { op: 'course', name: t.select };

	}

}
