// The crew stations' screens ( src/cockpit/Stations.js mounts them on its quads, the cockpit picks and zooms them like the helm's ):
//   const deck = new StationDeck( app )
//   deck.screens.{ eng, nav, comms, survey, archive }   cockpit Screens, 720 x 400 layout px
//   deck.setActive( key, on )   a screen ticks and repaints only while someone is at or near its station
// The screens read the app read-only and act through its public calls ( selectByName, setCourse, setCourseSystem, anomalies, setHolo,
// setLabels, autoWarp ); GitHub data comes from src/science/RepoData.js and ./data.js, unauthenticated and cached.

import { EngineeringScreen } from './EngineeringScreen.js';
import { NavigationScreen } from './NavigationScreen.js';
import { CommsScreen } from './CommsScreen.js';
import { SurveyScreen } from './SurveyScreen.js';
import { ArchiveScreen } from './ArchiveScreen.js';

export class StationDeck {

	constructor( app ) {

		this.app = app;
		this.screens = { eng: new EngineeringScreen( this ), nav: new NavigationScreen( this ), comms: new CommsScreen( this ), survey: new SurveyScreen( this ), archive: new ArchiveScreen( this ) };

	}

	setActive( key, on ) {

		const s = this.screens[ key ];
		if ( s ) s.setActive( !! on );

	}

}
