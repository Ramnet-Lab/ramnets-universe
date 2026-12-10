// NAVIGATION: the course and the mission log. The course laid in here in the system ( a world or a wormhole, its range and bearing
// from the helm's own readout ) and across the galaxy ( App.setCourseSystem: the wormhole route hop by hop, the hop the ship is on,
// whether the next throat can be jumped now ), what the autopilot is doing, and the log of every system the ship has been to ( kept
// across visits ). A logged system plots a galaxy course back to it; HOME plots one to the home system; JUMP takes the next hop now;
// CLEAR drops both courses.

import { CrewScreen, K, H, text, font, fit, num, ago } from './ui.js';
import { missionLog } from './data.js';

const ROWS = 11;

export class NavigationScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'NAVIGATION', 3 );
		this.page = 0;
		this.btn( 'home', 10, H - 34, 76, 26, 'HOME', { size: 9 } );
		this.btn( 'jump', 92, H - 34, 76, 26, 'JUMP', { size: 9, primary: true } );
		this.btn( 'clear', 174, H - 34, 76, 26, 'CLEAR', { size: 9 } );
		this.btn( 'prev', 590, H - 34, 36, 26, '◀', { size: 10 } );
		this.btn( 'next', 632, H - 34, 36, 26, '▶', { size: 10 } );

	}

	get home() { const g = this.app && this.app.galaxy; return ( g && g.root ) || 'Ramnet-Lab'; }

	// the next system on the galaxy route, or the destination of a direct jump
	nextHop() {

		const app = this.app;
		if ( ! app || ! app.courseSystem ) return null;
		return app.courseDirect ? app.courseSystem : app.courseRoute && app.courseRoute[ 1 ];

	}

	body( ctx ) {

		const app = this.app, w = app && app.world, f = app && app._ckFeed, ov = app && app.orbit ? app.orbit.view : null;
		const auto = ov && ov.autopilot;
		this.header( ctx, `course & mission log · ${ w ? w.login : '--' }`, auto ? [ 'AUTOPILOT ' + String( auto.kind || '' ).toUpperCase(), K.good ] : app && app._travel ? [ 'IN TRANSIT', K.violet ] : [ 'MANUAL HELM', K.dim ] );

		// ---- the course
		this.frame( ctx, 10, 38, 340, H - 80, 'COURSE', '' );
		text( ctx, 'IN SYSTEM', 22, 72, { size: 8, color: K.dim, ls: 1.2 } );
		const course = app && app.course;
		ctx.font = font( 16, 600 );
		text( ctx, fit( ctx, course || 'none laid in', 310 ), 22, 94, { size: 16, color: course ? K.bright : K.dim, weight: 600 } );
		if ( course && f ) {

			const bearing = Number.isFinite( f.bearing ) ? Math.round( f.bearing ) : null;
			text( ctx, `range ${ Number.isFinite( f.dist ) ? f.dist.toFixed( 1 ) + ' M' : '--' }   bearing ${ bearing === null ? '--' : ( bearing > 0 ? 'R' : bearing < 0 ? 'L' : '' ) + Math.abs( bearing ) + '°' }   closing ${ Number.isFinite( f.closing ) ? f.closing.toFixed( 3 ) + 'c' : '--' }`, 22, 112, { size: 9, color: K.text } );

		}

		text( ctx, 'GALAXY ROUTE', 22, 134, { size: 8, color: K.dim, ls: 1.2 } );
		const dest = app && app.courseSystem;
		if ( ! dest ) text( ctx, 'none: pick a logged system, a hole on SURVEY, or HOME', 22, 154, { size: 9, color: K.dim } );
		else {

			const route = app.courseDirect ? [ w.login, dest ] : app.courseRoute || [ w.login, dest ];
			text( ctx, app.courseDirect ? 'direct jump' : `${ route.length - 1 } hop${ route.length === 2 ? '' : 's' } by wormhole`, 338, 134, { size: 8, color: K.text, align: 'right' } );
			// the route as a chain of nodes
			const n = Math.min( route.length, 7 ), x0 = 30, x1 = 330, y = 168;
			ctx.strokeStyle = K.ring; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( x0, y ); ctx.lineTo( x1, y ); ctx.stroke();
			for ( let i = 0; i < n; i ++ ) {

				const k = i === n - 1 ? route.length - 1 : i, x = n === 1 ? x0 : x0 + ( x1 - x0 ) * i / ( n - 1 ), here = k === 0, last = k === route.length - 1;
				ctx.fillStyle = here ? K.amber : last ? K.good : K.violet;
				ctx.beginPath(); ctx.arc( x, y, here || last ? 6 : 4, 0, Math.PI * 2 ); ctx.fill();
				ctx.font = font( 8 );
				const label = i === n - 2 && route.length > n ? '…' : route[ k ];
				ctx.save(); ctx.translate( x, y + 12 ); ctx.rotate( 0.5 );
				text( ctx, fit( ctx, label, 90 ), 0, 0, { size: 8, color: here || last ? K.bright : K.text } );
				ctx.restore();

			}

			const hop = this.nextHop(), can = hop && app.canJump ? app.canJump( hop ) : false;
			text( ctx, app.courseLoading ? 'charting the route…' : can ? `next: ${ hop } · ready to jump` : `next: ${ hop || '--' } · fly into its throat or JUMP when clear`, 22, 254, { size: 9, color: can ? K.good : K.text } );

		}

		text( ctx, 'AUTOPILOT', 22, 282, { size: 8, color: K.dim, ls: 1.2 } );
		ctx.font = font( 10 );
		text( ctx, fit( ctx, ov && ov.status ? ov.status : auto ? 'engaged' : 'standing by', 316 ), 22, 300, { size: 10, color: auto ? K.good : K.text } );
		if ( f && f.flightQ && f.flightQ.orbitLine ) { ctx.font = font( 9 ); text( ctx, fit( ctx, f.flightQ.orbitLine, 316 ), 22, 318, { size: 9, color: K.amber } ); }
		const hop = this.nextHop();
		this.button( 'jump' ).disabled = ! ( hop && app.canJump && app.canJump( hop ) );
		this.button( 'clear' ).disabled = ! ( app && ( app.course || app.courseSystem ) );
		this.button( 'home' ).disabled = ! w || w.login === this.home;

		// ---- the mission log
		const log = missionLog();
		this.frame( ctx, 360, 38, 350, H - 48, 'MISSION LOG', `${ log.length } system${ log.length === 1 ? '' : 's' } visited` );
		const hdr = ( s, x, al = 'left' ) => text( ctx, s, x, 70, { size: 7, color: K.dim, ls: 1, align: al } );
		hdr( 'SYSTEM', 384 ); hdr( 'CENTRE', 528 ); hdr( 'WORLDS', 618, 'right' ); hdr( 'VISITS', 656, 'right' ); hdr( 'LAST', 700, 'right' );
		const pages = Math.max( 1, Math.ceil( log.length / ROWS ) );
		this.page = Math.min( this.page, pages - 1 );
		this.selId = dest ? 'log:' + dest : null;
		log.slice( this.page * ROWS, this.page * ROWS + ROWS ).forEach( ( e, i ) => {

			const y = 76 + i * 24, here = w && e.login === w.login;
			this.row( 'log:' + e.login, 362, y, 346, 22, e );
			ctx.fillStyle = here ? K.amber : e.kind === 'hole' ? '#000' : K.cyan;
			ctx.beginPath(); ctx.arc( 374, y + 11, 4, 0, Math.PI * 2 ); ctx.fill();
			if ( e.kind === 'hole' ) { ctx.strokeStyle = K.amber; ctx.lineWidth = 1; ctx.stroke(); }
			ctx.font = font( 10, 500 );
			text( ctx, fit( ctx, e.login, 136 ), 384, y + 15, { size: 10, color: here ? K.amber : K.bright, weight: 500 } );
			text( ctx, e.kind === 'hole' ? 'black hole' : e.kind === 'star' ? 'star' : '--', 528, y + 15, { size: 9, color: K.text } );
			text( ctx, num( e.worlds ), 618, y + 15, { size: 9, color: K.text, align: 'right' } );
			text( ctx, num( e.visits ), 656, y + 15, { size: 9, color: K.text, align: 'right' } );
			text( ctx, here ? 'now' : ago( e.at ), 700, y + 15, { size: 9, color: K.dim, align: 'right' } );

		} );

		if ( ! log.length ) text( ctx, 'the log opens with the first system', 535, 200, { size: 10, color: K.dim, align: 'center' } );
		text( ctx, `${ this.page + 1 }/${ pages }`, 676, H - 16, { size: 9, color: K.dim } );
		this.button( 'prev' ).disabled = this.page <= 0;
		this.button( 'next' ).disabled = this.page >= pages - 1;

	}

	press( b ) {

		const app = this.app;
		if ( ! app ) return null;
		if ( b.id === 'prev' ) { this.page = Math.max( 0, this.page - 1 ); return { op: 'page' }; }
		if ( b.id === 'next' ) { this.page ++; return { op: 'page' }; }
		if ( b.id === 'home' && app.setCourseSystem ) { app.setCourseSystem( this.home ); return { op: 'course-system', login: this.home }; }
		if ( b.id === 'clear' ) { if ( app.setCourse ) app.setCourse( null, true ); if ( app.setCourseSystem ) app.setCourseSystem( null, true ); return { op: 'clear' }; }
		if ( b.id === 'jump' ) { const hop = this.nextHop(); if ( hop && app.canJump && app.canJump( hop ) && app.anomalies ) { app.anomalies.jump( hop ); return { op: 'jump', login: hop }; } }
		return null;

	}

	pick( r ) {

		const app = this.app, e = r.data;
		if ( ! app || ! e || ! app.setCourseSystem || ( app.world && e.login === app.world.login ) ) return null;
		app.setCourseSystem( e.login );
		return { op: 'course-system', login: e.login };

	}

}
