// The crew stations ( src/cockpit/Stations.js mounts their panes and pads as holograms over the desk, the cockpit picks and zooms them
// like the helm's screens ):
//   const deck = new StationDeck( app )
//   deck.stations.{ eng, nav, comms, survey, archive }   { config, screens, setActive( on ), key( e ) -> bool, update?( dt ) }
//   deck.setActive( key, on )   a station ticks and repaints only while someone is at or near its position
// Each station's own file exports its config ( panes and pad, Stations.js's header ) and its class. A file that does not yet ( one
// 720 x 400 screen ) stands in as a single pane. The stations read the app read-only and act through its public calls; GitHub data
// comes from src/science/RepoData.js and ./data.js, through the GitHub relay and cached.

import { STATIONS } from '../layout.js';
import * as eng from './EngineeringScreen.js';
import * as nav from './NavigationScreen.js';
import * as comms from './CommsScreen.js';
import * as survey from './SurveyScreen.js';
import * as archive from './ArchiveScreen.js';

const MODULES = {
	eng: [ eng, 'EngineeringStation', 'EngineeringScreen' ],
	nav: [ nav, 'NavigationStation', 'NavigationScreen' ],
	comms: [ comms, 'CommsStation', 'CommsScreen' ],
	survey: [ survey, 'SurveyStation', 'SurveyScreen' ],
	archive: [ archive, 'ArchiveStation', 'ArchiveScreen' ],
};

// a station from its module: its own class and config, or its one legacy screen as the nominal pane
function station( deck, key, mod, cls, legacy ) {

	if ( mod.config && mod[ cls ] ) {

		const s = new mod[ cls ]( deck );
		s.config = mod.config;
		return s;

	}

	const screen = new mod[ legacy ]( deck );
	return {
		config: { panes: [ { ...STATIONS.pane, ...STATIONS.list.find( ( st ) => st.key === key ).pane, id: 'main', canvas: STATIONS.canvas } ] },
		screens: { main: screen },
		legacy: screen,
		setActive: ( on ) => screen.setActive( on ),
		key: () => false,
	};

}

export class StationDeck {

	constructor( app ) {

		this.app = app;
		this.stations = {};
		this.on = {}; // which stations are active
		for ( const k in MODULES ) this.stations[ k ] = station( this, k, ...MODULES[ k ] );

	}

	setActive( key, on ) {

		const s = this.stations[ key ];
		if ( s && this.on[ key ] !== !! on ) { this.on[ key ] = !! on; s.setActive( !! on ); }

	}

}
