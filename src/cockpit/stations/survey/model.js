// The survey station's state and actions, shared by its three projected panes and its scan pad ( ../SurveyScreen.js ). It reads the app
// read-only ( world bodies, the ship, the anomalies ) and acts only through the app's public calls ( selectByName, setCourse,
// setCourseSystem, anomalies.target ) and RepoData's queue ( requestDetail: one relay request at a time, cached ). No canvas
// here, so node tests can drive it ( test/survey-unit.mjs ).
//
// refresh() rebuilds the contact list ( at the station's tick rate, not per frame ); rev counts changes the panes must repaint for.

import { repoInfo, requestDetail, rateLimited } from '../../../science/RepoData.js';
import { account } from '../data.js';

export const FILTERS = [ 'all', 'world', 'fork', 'throat' ];
export const FILTER_LABEL = { all: 'ALL', world: 'WORLDS', fork: 'FORKS', throat: 'THROATS' };
export const PAGE = 12; // contact rows per page on the scan pane
export const APAGE = 11; // anomaly rows per page
export const ZOOMS = [ 1, 1.6, 2.5, 4, 6.5 ]; // range zoom on the scan plot: level 0 frames the whole system

// the real keyboard, while seated here ( and the pad's keys carry the same codes )
export const KEYMAP = {
	ArrowUp: 'prev', ArrowDown: 'next', PageUp: 'pgup', PageDown: 'pgdn',
	Digit1: 'f:all', Digit2: 'f:world', Digit3: 'f:fork', Digit4: 'f:throat',
	Space: 'scan', KeyS: 'sweep', Enter: 'plot', Backspace: 'clear',
	Minus: 'zout', Digit0: 'zauto', Equal: 'zin',
	BracketLeft: 'aprev', BracketRight: 'anext', KeyT: 'atarget',
};

// the class of a body
export const classOf = ( b ) => b.kind === 'wormhole' ? 'throat' : b.kind === 'fork' ? 'fork' : 'world';

// a contact's scan state: [ stage 0..3 ( graph, queued, scanning, full ), label ]
export function scanState( info ) {

	if ( ! info ) return [ - 1, 'N/A' ];
	if ( info.fetched ) return info.status === 'rate limited' ? [ 3, 'PARTIAL' ] : [ 3, 'FULL' ];
	if ( info.status === 'fetching' ) return [ 2, 'SCANNING' ];
	if ( info.status === 'queued' ) return [ 1, 'QUEUED' ];
	if ( info.status === 'rate limited' ) return [ 0, 'LIMITED' ];
	return [ 0, 'GRAPH' ];

}

// v rotated by the inverse of quaternion q ( { x, y, z, w } ): a world direction into the ship's frame
export function toLocal( v, q ) {

	const x = - q.x, y = - q.y, z = - q.z, w = q.w;
	const tx = 2 * ( y * v[ 2 ] - z * v[ 1 ] ), ty = 2 * ( z * v[ 0 ] - x * v[ 2 ] ), tz = 2 * ( x * v[ 1 ] - y * v[ 0 ] );
	return [ v[ 0 ] + w * tx + y * tz - z * ty, v[ 1 ] + w * ty + z * tx - x * tz, v[ 2 ] + w * tz + x * ty - y * tx ];

}

export class SurveyModel {

	constructor( deck ) {

		this.deck = deck;
		this.filter = 'all';
		this.page = 0;
		this.apage = 0;
		this.acursor = 0; // the anomaly under the pad's cursor ( index in the anomaly list )
		this.zoom = 0;
		this.list = []; // every contact, nearest first: { b, name, cls, dist, info, pos: [ x, y, z ], orbit }
		this.anoms = [];
		this.log = []; // recent operations, newest first: { t, text, col }
		this.rev = 0;
		this._sig = '';

	}

	get app() { return this.deck && this.deck.app; }

	// the contacts and the anomalies, read now; bumps rev when anything shown changed
	refresh() {

		const app = this.app, w = app && app.world;
		const ship = app && app.ship, pos = ship && ship.position;
		this.list = ! w || w.isPrologue ? [] : w.bodies.filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' || b.kind === 'wormhole' ) && ! b.prologue ).map( ( b ) => ( {
			b, name: app._bodyName ? app._bodyName( b ) : b.name, cls: classOf( b ),
			dist: pos ? Math.max( 0, b.position.distanceTo( pos ) - ( b.radius || 0 ) ) : NaN,
			info: b.repo ? repoInfo( b.repo ) : null,
			pos: [ b.position.x, b.position.y, b.position.z ], orbit: b.params && b.params.orbitRadius,
		} ) ).sort( ( a, b ) => a.dist - b.dist );
		this.anoms = app && app.anomalies ? app.anomalies.list() : [];
		this.acursor = Math.max( 0, Math.min( this.acursor, this.anoms.length - 1 ) );
		const pages = Math.max( 1, Math.ceil( this.contacts().length / PAGE ) );
		this.page = Math.max( 0, Math.min( this.page, pages - 1 ) );
		const sel = this.selected();
		const sig = [ this.list.length, this.list.map( ( e ) => scanState( e.info )[ 0 ] ).join( '' ), sel ? sel.name : '', app && app.course, app && app.courseSystem, this.anoms.length, rateLimited(), this.filter, this.page, this.apage, this.acursor, this.zoom, this.log.length && this.log[ 0 ].t, app && app.world && app.world.login ? account( app.world.login, { peek: true } ).at : '' ].join( '|' );
		if ( sig !== this._sig ) { this._sig = sig; this.rev ++; }
		return this;

	}

	// scans queued or running
	busy() { return this.list.some( ( e ) => e.info && ( e.info.status === 'queued' || e.info.status === 'fetching' ) ); }

	// the contacts under the current filter
	contacts() { return this.filter === 'all' ? this.list : this.list.filter( ( e ) => e.cls === this.filter ); }

	selected() {

		const app = this.app;
		if ( ! app || ! ( app.selected >= 0 ) || ! app.world ) return null;
		const b = app.world.bodies[ app.selected ];
		return this.list.find( ( e ) => e.b === b ) || null;

	}

	// the selected contact's bearing from the ship's nose: { az ( + starboard ), el ( + up ), degrees }
	bearing( e ) {

		const app = this.app, ship = app && app.ship;
		if ( ! e || ! ship || ! ship.position ) return null;
		const d = [ e.pos[ 0 ] - ship.position.x, e.pos[ 1 ] - ship.position.y, e.pos[ 2 ] - ship.position.z ];
		const l = ship.quaternion ? toLocal( d, ship.quaternion ) : d;
		const h = Math.hypot( l[ 0 ], l[ 2 ] );
		return { az: Math.atan2( l[ 0 ], - l[ 2 ] ) * 180 / Math.PI, el: Math.atan2( l[ 1 ], h ) * 180 / Math.PI };

	}

	note( text, col ) {

		this.log.unshift( { t: Date.now(), text, col } );
		this.log.length = Math.min( this.log.length, 6 );
		this.rev ++;

	}

	// ------------------------------------------------------------------------------------------------ actions ( each returns { op, ... } )

	select( e ) {

		const app = this.app;
		if ( ! app || ! e ) return null;
		if ( app.selectByName ) app.selectByName( e.name );
		if ( e.b.repo ) requestDetail( e.b.repo );
		const i = this.contacts().indexOf( e );
		if ( i >= 0 ) this.page = Math.floor( i / PAGE );
		this.rev ++;
		return { op: 'select', name: e.name };

	}

	// the next ( d 1 ) or previous ( d -1 ) contact under the filter, from the selected one ( or the nearest )
	step( d ) {

		const list = this.contacts();
		if ( ! list.length ) return { op: 'select', name: null };
		const i = list.indexOf( this.selected() );
		const j = i < 0 ? ( d > 0 ? 0 : list.length - 1 ) : ( i + d + list.length ) % list.length;
		return this.select( list[ j ] );

	}

	pageBy( d ) {

		const pages = Math.max( 1, Math.ceil( this.contacts().length / PAGE ) );
		this.page = Math.max( 0, Math.min( pages - 1, this.page + d ) );
		this.rev ++;
		return { op: 'page', page: this.page };

	}

	setFilter( f ) {

		if ( ! FILTERS.includes( f ) ) return null;
		this.filter = f;
		this.page = 0;
		this.rev ++;
		return { op: 'filter', filter: f };

	}

	// the nearest five unscanned worlds ( RepoData keeps them queued and fetches one at a time )
	sweep() {

		const todo = this.list.filter( ( e ) => e.b.repo && e.info && ! e.info.fetched && e.info.status !== 'queued' && e.info.status !== 'fetching' ).slice( 0, 5 );
		for ( const e of todo ) requestDetail( e.b.repo );
		this.note( todo.length ? `SWEEP · ${ todo.length } world${ todo.length > 1 ? 's' : '' } queued` : rateLimited() ? 'SWEEP · API limited' : 'SWEEP · nothing left to scan', todo.length ? 'cyan' : 'dim' );
		return { op: 'scan', n: todo.length };

	}

	scanTarget() {

		const e = this.selected();
		if ( ! e || ! e.b.repo ) { this.note( e ? 'SCAN · a throat has no repository' : 'SCAN · no target', 'dim' ); return { op: 'scan-target', name: null }; }
		requestDetail( e.b.repo );
		this.note( `SCAN · ${ e.name }`, 'cyan' );
		return { op: 'scan-target', name: e.name };

	}

	plot() {

		const app = this.app, e = this.selected();
		if ( ! app || ! e || ! app.setCourse ) return { op: 'course', name: null };
		app.setCourse( e.name );
		this.note( `COURSE · ${ e.name }`, 'amber' );
		return { op: 'course', name: e.name };

	}

	clear() {

		const app = this.app;
		if ( ! app ) return null;
		if ( app.setCourse ) app.setCourse( null, true );
		if ( app.courseSystem && app.setCourseSystem ) app.setCourseSystem( null, true );
		this.note( 'COURSE · cleared', 'dim' );
		return { op: 'clear' };

	}

	zoomBy( d ) { this.zoom = Math.max( 0, Math.min( ZOOMS.length - 1, this.zoom + d ) ); this.rev ++; return { op: 'zoom', zoom: this.zoom }; }
	zoomAuto() { this.zoom = 0; this.rev ++; return { op: 'zoom', zoom: 0 }; }

	anomStep( d ) {

		if ( ! this.anoms.length ) return { op: 'anomaly', i: - 1 };
		this.acursor = ( this.acursor + d + this.anoms.length ) % this.anoms.length;
		this.apage = Math.floor( this.acursor / APAGE );
		this.rev ++;
		return { op: 'anomaly', i: this.acursor };

	}

	anomPick( i ) {

		if ( i < 0 || i >= this.anoms.length ) return null;
		this.acursor = i;
		this.apage = Math.floor( i / APAGE );
		this.rev ++;
		return this.anomTarget();

	}

	// target the anomaly under the cursor: a wormhole's course, or a galaxy course to a black hole's system
	anomTarget() {

		const app = this.app, a = this.anoms[ this.acursor ];
		if ( ! app || ! a ) return { op: 'target', name: null };
		if ( a.kind === 'wormhole' && app.anomalies ) { app.anomalies.target( a.name ); this.note( `THROAT · ${ a.name }`, 'violet' ); return { op: 'target', name: a.name }; }
		if ( a.kind === 'hole' && ! a.here && app.setCourseSystem ) { app.setCourseSystem( a.login ); this.note( `GALAXY COURSE · ${ a.login }`, 'amber' ); return { op: 'course-system', login: a.login }; }
		this.note( a.here ? 'HOLE · the ship is in this system' : 'HOLE · no course', 'dim' );
		return { op: 'target', name: null };

	}

	// one named action ( the pad's keys, the panes' buttons, the real keyboard through KEYMAP )
	act( id ) {

		if ( id.startsWith( 'f:' ) ) return this.setFilter( id.slice( 2 ) );
		switch ( id ) {

			case 'prev': return this.step( - 1 );
			case 'next': return this.step( 1 );
			case 'pgup': return this.pageBy( - 1 );
			case 'pgdn': return this.pageBy( 1 );
			case 'scan': return this.scanTarget();
			case 'sweep': return this.sweep();
			case 'plot': return this.plot();
			case 'clear': return this.clear();
			case 'zout': return this.zoomBy( - 1 );
			case 'zin': return this.zoomBy( 1 );
			case 'zauto': return this.zoomAuto();
			case 'aprev': return this.anomStep( - 1 );
			case 'anext': return this.anomStep( 1 );
			case 'atarget': return this.anomTarget();

		}

		return null;

	}

	// a real key while seated: true if the station used it
	key( e ) {

		if ( ! e || e.ctrlKey || e.metaKey || e.altKey || e.ctrl || e.meta || e.alt ) return false;
		const id = KEYMAP[ e.code ];
		if ( ! id ) return false;
		this.refresh();
		this.act( id );
		return true;

	}

}
