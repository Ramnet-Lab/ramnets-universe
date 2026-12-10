import { Screen, C, text } from './screens/theme.js';
import { SCIENCE_STATION, SCIENCE_KEYS } from './layout.js';

// A stand-in for the science station's instruments ( src/science/ScienceDeck.js ) when that module is not in the build: the same
// shape ( screens: spectrum, eoir, radio, target; setActive; update ), each screen a titled standby page. The App mounts the real
// deck when it exists and this otherwise, so the station never shows dead glass and the wiring is testable on its own.
const TITLES = { spectrum: 'SPECTRUM', eoir: 'EO / IR', radio: 'RADIO', target: 'TARGET', pad: 'CONTROL PAD' };

class StandbyScreen extends Screen {

	constructor( name ) {

		const [ w, h ] = SCIENCE_STATION.canvas[ name ];
		super( w, h );
		this.name = name;
		this.hoverAt = null;
		this.t = 0;
		this.clicks = 0;

	}

	update( dt ) {

		const before = Math.floor( this.t * 2 );
		this.t += dt;
		if ( Math.floor( this.t * 2 ) !== before ) this.dirty = true; // the standby cursor blinks at 1 Hz

	}

	paint( ctx ) {

		const w = this.width, h = this.height, strip = this.name === 'target';
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, w, h );
		ctx.strokeStyle = C.rule;
		ctx.lineWidth = 1;
		ctx.strokeRect( 6.5, 6.5, w - 13, h - 13 );
		text( ctx, TITLES[ this.name ], 18, strip ? 30 : 36, { size: strip ? 16 : 20, color: C.bright, ls: 2, weight: 600 } );
		const blink = Math.floor( this.t * 2 ) % 2 === 0 ? '_' : ' ';
		text( ctx, 'INSTRUMENTS OFFLINE' + blink, 18, strip ? 62 : h / 2 + 6, { size: strip ? 13 : 16, color: C.amber, ls: 1 } );
		text( ctx, strip ? 'Science deck not installed in this build' : 'Awaiting the science deck', 18, strip ? 88 : h / 2 + 32, { size: 12, color: C.dim } );
		if ( this.hoverAt ) {

			ctx.strokeStyle = C.ring;
			ctx.strokeRect( this.hoverAt[ 0 ] * w - 8.5, this.hoverAt[ 1 ] * h - 8.5, 17, 17 );

		}

	}

	hover( u, v ) {

		const at = u >= 0 && v >= 0 ? [ u, v ] : null;
		if ( ( at === null ) !== ( this.hoverAt === null ) || at ) this.dirty = true;
		this.hoverAt = at;

	}

	hit() {

		this.clicks ++;
		return null;

	}

	wheel() {}

}

export class ScienceStandby {

	constructor() {

		this.screens = {};
		for ( const k of SCIENCE_KEYS ) this.screens[ k ] = new StandbyScreen( k );
		this.active = false;
		this.standby = true;

	}

	setActive( on ) { this.active = !! on; }

	update( dt ) { for ( const k in this.screens ) this.screens[ k ].update( dt ); }

}
