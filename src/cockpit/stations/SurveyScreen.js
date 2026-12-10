// SURVEY: the system the ship is in, as its sensors see it. Every world ( a repository: planet, or fork ) and wormhole in range,
// nearest first, with its range from the craft and how far it has been surveyed ( the graph's facts only, queued, or a full scan from
// GitHub: languages, manifest, releases through src/science/RepoData.js ). Pick one to select it and scan it; PLOT lays in a course to
// it; SCAN SYSTEM queues the unscanned worlds. On the right, the gravitational anomalies ( app.anomalies.list(): this system's
// wormholes, then the galaxy's black holes ): pick one to target it ( a wormhole's course, or a galaxy course to a hole's system ).

import { CrewScreen, K, H, text, font, fit, num } from './ui.js';
import { repoInfo, requestDetail, rateLimited } from '../../science/RepoData.js';

const ROWS = 12, ROW_H = 24;

export class SurveyScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'SURVEY', 3 );
		this.page = 0;
		this.apage = 0;
		this.btn( 'scan', 300, H - 32, 100, 24, 'SCAN SYSTEM', { size: 9 } );
		this.btn( 'plot', 404, H - 32, 76, 24, 'PLOT', { size: 9, primary: true } );
		this.btn( 'prev', 10, H - 32, 36, 24, '◀', { size: 10 } );
		this.btn( 'next', 50, H - 32, 36, 24, '▶', { size: 10 } );

	}

	bodies() {

		const app = this.app, w = app && app.world;
		if ( ! w || w.isPrologue ) return [];
		const pos = app.ship && app.ship.position;
		return w.bodies.filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' || b.kind === 'wormhole' ) && ! b.prologue )
			.map( ( b ) => ( { b, name: app._bodyName( b ), dist: pos ? Math.max( 0, b.position.distanceTo( pos ) - ( b.radius || 0 ) ) : NaN, info: b.repo ? repoInfo( b.repo ) : null } ) )
			.sort( ( a, b ) => a.dist - b.dist );

	}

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

		const app = this.app;
		if ( b.id === 'prev' ) { this.page = Math.max( 0, this.page - 1 ); return { op: 'page' }; }
		if ( b.id === 'next' ) { this.page ++; return { op: 'page' }; }
		if ( b.id === 'scan' ) {

			// the nearest unscanned worlds: RepoData keeps five waiting and fetches one at a time
			const todo = this.bodies().filter( ( e ) => e.b.repo && e.info && ! e.info.fetched ).slice( 0, 5 );
			for ( const e of todo ) requestDetail( e.b.repo );
			return { op: 'scan', n: todo.length };

		}

		if ( b.id === 'plot' && app && app.selected >= 0 ) { const n = app._bodyName( app.world.bodies[ app.selected ] ); app.setCourse( n ); return { op: 'course', name: n }; }
		return null;

	}

	pick( r ) {

		const app = this.app;
		if ( ! app ) return null;
		if ( r.id.startsWith( 'b:' ) ) {

			const { b, name } = r.data;
			if ( app.selectByName ) app.selectByName( name );
			if ( b.repo ) requestDetail( b.repo );
			return { op: 'select', name };

		}

		const a = r.data;
		if ( a.kind === 'wormhole' && app.anomalies ) { app.anomalies.target( a.name ); return { op: 'target', name: a.name }; }
		if ( a.kind === 'hole' && ! a.here && app.setCourseSystem ) { app.setCourseSystem( a.login ); return { op: 'course-system', login: a.login }; }
		return null;

	}

}

