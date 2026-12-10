// SURVEY: the system the ship is in, as its sensors see it, at the starboard bulkhead station. The crew desk framework
// ( src/cockpit/Stations.js ) reads config to place the projector, the three holo panes and the scan pad on the glass desk top, and
// mounts SurveyStation's screens as 'crew_survey_<id>':
//   scan       centre: a tilted 3D plot of the system ( star or hole, worlds and throats on stems over the orbital plane, range rings,
//              the craft, a sensor sweep ) beside the contact list ( filters, pages, scan state per contact )
//   target     right wing: the selected contact in full ( range, bearing, repository facts, languages, libraries, releases, scan stages )
//   anomalies  left wing: this system's wormholes, then the galaxy's black holes, with a cursor and TARGET
//   pad        on the desk: the scan control pad ( contact step and filters, SCAN and SYSTEM SWEEP, PLOT / CLEAR, range zoom, anomaly
//              cursor ); the real keyboard does the same while seated ( survey/model.js KEYMAP )
// State and actions live in survey/model.js, shared by all four; GitHub detail comes through src/science/RepoData.js ( through the relay,
// one request at a time, cached ). SurveyScreen below is the single 720 x 400 screen the older desk mounts, on the same model.

import { CrewScreen, K, H, text, font, fit, num } from './ui.js';
import { rateLimited } from '../../science/RepoData.js';
import { SurveyModel } from './survey/model.js';
import { ScanPane, TargetPane, AnomalyPane } from './survey/panes.js';
import { ScanPad } from './survey/pad.js';
import { wing } from '../layout.js';

// degrees and metres about the seated eye and the operator's facing ( yaw + right ): the centre pane fills the view from the chair
// like the holo browser's ( 40 degree half angle ), the wings a head turn either side, clear of it. pad: flat on the glass desk top, reach its centre's distance ahead of the eye
const SCAN = { id: 'scan', canvas: [ 1536, 800 ], w: 1.4, yaw: 0, elev: - 3, dist: 0.95, tilt: 0 };
// the target and the anomalies folded in either side of the plot, over the desk ( a shallow arc, as the browser desk's )
export const config = {
	panes: [
		SCAN,
		wing( SCAN, { id: 'target', canvas: [ 768, 864 ], w: 0.55, side: 1, fold: 25, lift: 0.03 } ),
		wing( SCAN, { id: 'anomalies', canvas: [ 768, 864 ], w: 0.55, side: - 1, fold: 25, lift: 0.03 } ),
	],
	pad: { canvas: [ 1120, 400 ], w: 0.66, reach: 0.7, x: 0, yaw: 0 },
};

export class SurveyStation {

	constructor( deck, res ) {

		this.deck = deck;
		const m = this.model = deck && deck.surveyModel ? deck.surveyModel : new SurveyModel( deck );
		if ( deck ) deck.surveyModel = m;
		const size = ( id ) => config.panes.find( ( p ) => p.id === id ).canvas;
		this.screens = { scan: new ScanPane( m, size( 'scan' ), res ), target: new TargetPane( m, size( 'target' ), res ), anomalies: new AnomalyPane( m, size( 'anomalies' ), res ), pad: new ScanPad( m, config.pad.canvas, res ) };
		this.active = false;
		this.seated = false;
		this._acc = 1;

	}

	// on: seated here or near ( the framework says only that ); seated, read from the cockpit in update(), animates the plot's sweep
	setActive( on, seated = this.seated ) {

		this.active = !! on;
		this.seated = !! on && !! seated;
		for ( const s of Object.values( this.screens ) ) s.setActive( this.active, this.seated );
		if ( on ) this._acc = 1;

	}

	// per cockpit frame while active ( the cockpit runs each screen's own update ): the model refreshes at 4 Hz, the screens mark
	// themselves dirty when what they show changed
	update( dt ) {

		if ( ! this.active ) return;
		const c = this.deck && this.deck.app && this.deck.app.cockpit;
		const seated = !! ( c && ! c.walking && c.station === 'crew:survey' );
		if ( seated !== this.seated ) this.setActive( true, seated );
		this._acc += dt;
		if ( this._acc >= 0.25 ) { this._acc = 0; try { this.model.refresh(); } catch ( e ) { this.error = e.message; } }

	}

	// a real key while seated here ( the framework lights the pad first ); Esc is the framework's
	key( e ) {

		const used = this.model.key( e );
		if ( used ) for ( const s of Object.values( this.screens ) ) s.dirty = true;
		return used;

	}

}

const ROWS = 12, ROW_H = 24;

export class SurveyScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'SURVEY', 3 );
		this.model = deck && deck.surveyModel ? deck.surveyModel : new SurveyModel( deck );
		if ( deck ) deck.surveyModel = this.model;
		this.page = 0;
		this.apage = 0;
		this.btn( 'scan', 300, H - 32, 100, 24, 'SCAN SYSTEM', { size: 9 } );
		this.btn( 'plot', 404, H - 32, 76, 24, 'PLOT', { size: 9, primary: true } );
		this.btn( 'prev', 10, H - 32, 36, 24, '◀', { size: 10 } );
		this.btn( 'next', 50, H - 32, 36, 24, '▶', { size: 10 } );

	}

	bodies() { return this.model.refresh().list; }

	body( ctx ) {

		const app = this.app, w = app && app.world, list = this.bodies();
		const worlds = list.filter( ( e ) => e.b.repo ).length, scanned = list.filter( ( e ) => e.info && e.info.fetched ).length;
		const centre = w && w.center ? w.center.kind === 'hole' ? 'black hole' : 'star' : '--';
		this.header( ctx, `${ w ? w.login : '--' } system · ${ centre } · ${ worlds } worlds`, rateLimited() ? [ 'API LIMITED · GRAPH ONLY', K.warn ] : [ `SURVEYED ${ scanned }/${ worlds }`, scanned === worlds && worlds ? K.good : K.cyan ] );

		// the worlds and throats
		this.frame( ctx, 10, 38, 470, H - 76, 'CONTACTS', 'range from the craft' );
		const hdr = ( s, x, al = 'left' ) => text( ctx, s, x, 70, { size: 7, color: K.dim, ls: 1, align: al } );
		hdr( 'CONTACT', 34 ); hdr( 'CLASS', 200 ); hdr( 'LANG', 268 ); hdr( 'STARS', 360, 'right' ); hdr( 'RANGE', 410, 'right' ); hdr( 'SCAN', 470, 'right' );
		const pages = Math.max( 1, Math.ceil( list.length / ROWS ) );
		this.page = Math.min( this.page, pages - 1 );
		const sel = app && app.selected >= 0 ? app.world.bodies[ app.selected ] : null;
		this.selId = sel ? 'b:' + sel.index : null;
		list.slice( this.page * ROWS, this.page * ROWS + ROWS ).forEach( ( e, i ) => {

			const y = 74 + i * ROW_H, { b, info } = e;
			this.row( 'b:' + b.index, 12, y, 466, ROW_H - 2, e );
			const worm = b.kind === 'wormhole';
			ctx.fillStyle = worm ? K.violet : b.kind === 'fork' ? K.text : K.cyan;
			ctx.beginPath(); ctx.arc( 24, y + 11, worm ? 5 : 4, 0, Math.PI * 2 ); worm ? ( ctx.lineWidth = 2, ctx.strokeStyle = K.violet, ctx.stroke() ) : ctx.fill();
			ctx.font = font( 10, 500 );
			text( ctx, fit( ctx, e.name, 160 ), 34, y + 15, { size: 10, color: K.bright, weight: 500 } );
			text( ctx, worm ? 'WORMHOLE' : b.kind === 'fork' ? 'FORK' : 'WORLD', 200, y + 15, { size: 8, color: worm ? K.violet : K.dim, ls: 0.8 } );
			if ( info ) {

				ctx.font = font( 9 );
				text( ctx, fit( ctx, info.language || '--', 80 ), 268, y + 15, { size: 9, color: K.text } );
				text( ctx, num( info.stars ), 360, y + 15, { size: 9, color: K.text, align: 'right' } );

			}

			text( ctx, Number.isFinite( e.dist ) ? e.dist < 100 ? e.dist.toFixed( 1 ) + ' M' : num( e.dist ) + ' M' : '--', 410, y + 15, { size: 9, color: K.text, align: 'right' } );
			const st = ! info ? [ '—', K.dim ] : info.fetched ? [ 'FULL', K.good ] : info.status === 'fetching' ? [ 'SCAN…', K.amber ] : info.status === 'queued' ? [ 'QUEUED', K.amber ] : [ 'GRAPH', K.dim ];
			text( ctx, st[ 0 ], 470, y + 15, { size: 8, color: st[ 1 ], align: 'right', ls: 0.8 } );

		} );

		if ( ! list.length ) text( ctx, w && w.isPrologue ? 'sensors calibrating' : 'no contacts', 245, 200, { size: 11, color: K.dim, align: 'center' } );
		text( ctx, `${ this.page + 1 }/${ pages }`, 92, H - 15, { size: 9, color: K.dim } );
		this.button( 'prev' ).disabled = this.page <= 0;
		this.button( 'next' ).disabled = this.page >= pages - 1;
		this.button( 'plot' ).disabled = ! sel || ! app.setCourse;
		this.button( 'plot' ).on = !! ( sel && app.course === app._bodyName( sel ) );

		// the anomalies
		this.frame( ctx, 490, 38, 220, H - 48, 'ANOMALIES', 'gravitational' );
		const an = app && app.anomalies ? app.anomalies.list() : [];
		const target = app && ( app.course || app.courseSystem );
		an.slice( 0, 13 ).forEach( ( a, i ) => {

			const y = 58 + i * 25;
			this.row( 'a:' + a.kind + ':' + a.login, 492, y, 216, 23, a );
			const hole = a.kind === 'hole';
			ctx.fillStyle = hole ? '#000' : K.violet;
			ctx.strokeStyle = hole ? K.amber : K.violet;
			ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.arc( 504, y + 11, 3 + 4 * Math.min( 1, a.size || 0 ), 0, Math.PI * 2 ); ctx.fill(); ctx.stroke();
			ctx.font = font( 10, 500 );
			text( ctx, fit( ctx, a.name, 120 ), 518, y + 9, { size: 10, color: target === a.name ? K.amber : K.bright, weight: 500 } );
			text( ctx, hole ? `${ a.here ? 'HERE · ' : a.home ? 'HOME · ' : '' }${ a.planets } worlds` : `throat · ${ Number.isFinite( a.distanceM ) ? a.distanceM.toFixed( 0 ) + ' M' : '--' }`, 518, y + 21, { size: 7, color: K.dim, ls: 0.5 } );
			text( ctx, hole ? 'HOLE' : 'WORM', 702, y + 15, { size: 7, color: hole ? K.amber : K.violet, align: 'right', ls: 0.8 } );

		} );
		if ( ! an.length ) text( ctx, 'none in range', 600, 200, { size: 10, color: K.dim, align: 'center' } );

	}

	press( b ) {

		if ( b.id === 'prev' ) { this.page = Math.max( 0, this.page - 1 ); return { op: 'page' }; }
		if ( b.id === 'next' ) { this.page ++; return { op: 'page' }; }
		if ( b.id === 'scan' ) return this.model.sweep();
		if ( b.id === 'plot' ) return this.model.plot();
		return null;

	}

	pick( r ) {

		if ( r.id.startsWith( 'b:' ) ) return this.model.select( r.data );
		const i = this.model.anoms.findIndex( ( a ) => a.kind === r.data.kind && a.login === r.data.login && a.name === r.data.name );
		return i >= 0 ? this.model.anomPick( i ) : null;

	}

}

