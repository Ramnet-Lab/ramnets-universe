// The science station's instruments: four canvas screens the station mounts on its console quads ( the station owns the quads, the
// seat, the pointer routing and the App wiring; this owns what the screens show ).
//
//   const deck = new ScienceDeck( app )
//   deck.screens.{ spectrum 640x360, eoir 400x400, radio 640x360, target 640x120 }: cockpit Screens ( theme.js ): each frame call
//       s.update( dt ) ( cheap; repaints itself at ~10 Hz while the deck is active ), then upload s.canvas when s.draw() is true.
//       hit( u, v ) -> action | null ( the deck already did the app side; action.zoom: zoom onto that screen ), hover( u, v ),
//       wheel( dy ) zooms the wavelength axis / the image
//   deck.setActive( on )   on while the player sits at the station or stands near it; inactive screens do no work
//   deck.update( dt )      the four updates in one call
//   deck.telescope         { az, el } radians, ship frame ( az 0 dead ahead, + to starboard; el + up ): where the radio beam points
//
// Reads the app read-only ( world, galaxy, ship, flight, selected, course, anomalies ) and acts only through its public methods
// ( selectByName, setCourse, anomalies.target ). Fetches GitHub detail for the target only ( RepoData ), unauthenticated.

import { Sky } from './Sky.js';
import { SpectrumScreen } from './SpectrumScreen.js';
import { EoirScreen } from './EoirScreen.js';
import { RadioScreen } from './RadioScreen.js';
import { TargetScreen } from './TargetScreen.js';

export class ScienceDeck {

	constructor( app ) {

		this.app = app;
		this.sky = new Sky( app );
		this.active = false;
		this._last = 0;
		this.ms = 0; // smoothed ms per frame the instruments cost ( their ticks and paints )
		this.screens = { spectrum: new SpectrumScreen( this ), eoir: new EoirScreen( this ), radio: new RadioScreen( this ), target: new TargetScreen( this ) };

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
