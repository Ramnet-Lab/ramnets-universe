// ENGINEERING: the ship's systems as the app runs them. The reactor is the frame budget ( the renderer's frame time against 60 Hz, the
// GPU's time, the render scale it holds ), its power split over the loads that really draw on it ( drive throttle, time warp, the
// screens running, the cabin lights evaluated, the holo HUD ); the hull's state, the tide across it, the time dilation and the
// horizon proximity from the flight model ( CockpitFeed's flight readout ), with a minute of history; the drive and the doors.
// AUTO WARP, HUD and LABELS switch the app's own systems.

import { CrewScreen, K, W, H, text, font, fit, num } from './ui.js';
import { DOORS } from '../../ship/ShipDoors.js';

const HIST = 90; // samples ( one a second at 1 Hz ... kept at the tick rate, 2 Hz: 45 s )

export class EngineeringScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'ENGINEERING', 4 );
		this.speed = [];
		this.tide = [];
		this.load = [];
		this._t = 0;
		const y = H - 40;
		this.btn( 'warp', 530, y, 56, 26, 'AUTO WARP', { size: 8 } );
		this.btn( 'hud', 592, y, 54, 26, 'HUD', { size: 9 } );
		this.btn( 'labels', 652, y, 56, 26, 'LABELS', { size: 9 } );

	}

	get q() { const f = this.app && this.app._ckFeed; return f ? f.flightQ : null; }

	tick( dt ) {

		const app = this.app, q = this.q;
		this._t += dt;
		if ( this._t < 0.5 ) return;
		this._t = 0;
		const push = ( a, v ) => { a.push( v ); if ( a.length > HIST ) a.shift(); };
		push( this.speed, q ? q.speedC : NaN );
		push( this.tide, q ? q.tideGPerM : NaN );
		push( this.load, app && app.fps ? 1000 / app.fps : NaN );

	}

	body( ctx ) {

		const app = this.app, q = this.q || {};
		const hull = q.hull || 'OK', hc = hull === 'OK' ? K.good : hull === 'STRAIN' ? K.warn : K.bad;
		this.header( ctx, `ship systems · ${ ( q.status || 'STANDBY' ).toLowerCase() }`, [ `HULL ${ hull }`, hc ] );
		this.button( 'warp' ).on = !! ( app && app.autoWarp );
		this.button( 'hud' ).on = !! ( app && app.holoOn );
		this.button( 'labels' ).on = !! ( app && app.labels );

		// ---- the reactor: the frame budget
		this.frame( ctx, 10, 40, 250, 350, 'REACTOR · FRAME BUDGET', '60 Hz' );
		const ms = app && app.fps ? 1000 / app.fps : NaN, k = ms / ( 1000 / 60 );
		const cx = 82, cy = 120, r = 48;
		ctx.lineWidth = 9;
		ctx.strokeStyle = K.track;
		ctx.beginPath(); ctx.arc( cx, cy, r, Math.PI * 0.75, Math.PI * 2.25 ); ctx.stroke();
		ctx.strokeStyle = ! Number.isFinite( k ) ? K.dim : k < 1.1 ? K.cyan : k < 1.6 ? K.warn : K.bad;
		ctx.beginPath(); ctx.arc( cx, cy, r, Math.PI * 0.75, Math.PI * ( 0.75 + 1.5 * Math.min( 1, ( Number.isFinite( k ) ? k : 0 ) / 2 ) ) ); ctx.stroke();
		text( ctx, Number.isFinite( k ) ? Math.round( k * 100 ) + '%' : '--', cx, cy + 6, { size: 18, color: K.bright, align: 'center', weight: 600 } );
		text( ctx, 'LOAD', cx, cy + 22, { size: 8, color: K.dim, align: 'center', ls: 1 } );
		const rows = [
			[ 'FRAME', Number.isFinite( ms ) ? ms.toFixed( 1 ) + ' ms' : '--' ], [ 'RATE', app && app.fps ? app.fps.toFixed( 0 ) + ' fps' : '--' ],
			[ 'GPU', app && Number.isFinite( app.gpuMs ) ? app.gpuMs.toFixed( 1 ) + ' ms' : 'n/a' ], [ 'SCALE', app && Number.isFinite( app.renderScale ) ? app.renderScale.toFixed( 2 ) : '--' ],
		];
		rows.forEach( ( [ a, b ], i ) => { text( ctx, a, 150, 88 + i * 20, { size: 8, color: K.dim, ls: 1 } ); text( ctx, b, 250, 88 + i * 20, { size: 11, color: K.bright, align: 'right', weight: 500 } ); } );
		this.spark( ctx, 20, 178, 230, 34, this.load, K.cyan, 0, 40 );
		text( ctx, 'frame ms, 45 s', 20, 224, { size: 8, color: K.dim } );

		// the loads on the bus
		const ck = app && app.cockpit, scr = ck ? ck.keys.length : 0, live = ck ? ck.keys.filter( ( n ) => ! n.startsWith( 'sci_' ) && ! n.startsWith( 'crew_' ) || ( n.startsWith( 'sci_' ) && ck.scienceNear ) || ( n.startsWith( 'crew_' ) && ck.crew.isNear( n.slice( 5 ) ) ) ).length : 0;
		const lights = app && app.cabinLights ? app.cabinLights : null;
		const warp = app && app.warp > 1 ? app.warp : 1;
		const thr = Number.isFinite( q.throttle ) ? Math.abs( q.throttle ) : 0;
		text( ctx, 'POWER BUS', 20, 248, { size: 8, color: K.dim, ls: 1.4 } );
		this.gauge( ctx, 20, 266, 230, 'DRIVE', q.firing ? 'FIRING ' + Math.round( thr * 100 ) + '%' : Math.round( thr * 100 ) + '%', thr, q.firing ? K.amber : K.cyan );
		this.gauge( ctx, 20, 292, 230, 'TIME WARP', warp > 1 ? '×' + num( warp ) : 'off', Math.log10( warp ) / 4, K.violet );
		this.gauge( ctx, 20, 318, 230, 'SCREENS', `${ live } / ${ scr } live`, scr ? live / scr : 0 );
		this.gauge( ctx, 20, 344, 230, 'CABIN LIGHTS', lights ? `${ lights.active } / ${ lights.max }` : '--', lights && lights.max ? lights.active / lights.max : 0, K.amber );
		this.gauge( ctx, 20, 370, 230, 'HOLO HUD', app && app.holoOn ? 'on' : 'off', app && app.holoOn ? 1 : 0, K.cyan );

		// ---- the hull and spacetime
		this.frame( ctx, 270, 40, 250, 350, 'HULL · SPACETIME', q.star ? 'star system' : 'hole' );
		const dil = app && app.flight ? app.flight.dtdtau : NaN;
		const big = ( label, value, x, y, col = K.bright ) => { text( ctx, label, x, y, { size: 8, color: K.dim, ls: 1 } ); text( ctx, value, x, y + 22, { size: 18, color: col, weight: 600 } ); };
		big( 'HULL', hull, 282, 72, hc );
		big( 'DILATION', Number.isFinite( dil ) ? dil < 100 ? dil.toFixed( 3 ) : num( dil ) : '--', 400, 72 );
		big( 'TIDE g/m', Number.isFinite( q.tideGPerM ) ? q.tideGPerM.toPrecision( 3 ) : '--', 282, 120, q.warn ? K.warn : K.bright );
		big( 'SPIN a', Number.isFinite( q.spin ) ? q.spin.toFixed( 3 ) : '--', 400, 120 );
		this.gauge( ctx, 282, 166, 226, q.star ? 'STAR PROXIMITY' : 'HORIZON PROXIMITY', Number.isFinite( q.radiusM ) && Number.isFinite( q.rHorizon ) ? ( q.radiusM / q.rHorizon ).toFixed( 1 ) + ' rH' : '--', q.proximity, q.proximity > 0.7 ? K.bad : q.proximity > 0.4 ? K.warn : K.good );
		text( ctx, 'SPEED c', 282, 200, { size: 8, color: K.dim, ls: 1 } );
		text( ctx, Number.isFinite( q.speedC ) ? q.speedC.toFixed( 4 ) : '--', 508, 200, { size: 10, color: K.bright, align: 'right' } );
		this.spark( ctx, 282, 206, 226, 60, this.speed, K.cyan, 0 );
		text( ctx, 'TIDE', 282, 290, { size: 8, color: K.dim, ls: 1 } );
		this.spark( ctx, 282, 296, 226, 60, this.tide, K.amber, 0 );
		text( ctx, '45 s history', 282, 376, { size: 8, color: K.dim } );

		// ---- the drive and the doors
		this.frame( ctx, 530, 40, 180, 310, 'DRIVE · DECK', '' );
		const ov = app && app.orbit ? app.orbit.view : null;
		const lines = [
			[ 'STATE', q.status || '--' ], [ 'AUTOPILOT', ov && ov.autopilot ? String( ov.autopilot.kind || 'on' ).toUpperCase() : 'off' ],
			[ 'WARP', warp > 1 ? '×' + num( warp ) : '×1' ], [ 'AUTO WARP', app && app.autoWarp ? 'on' : 'off' ],
			[ 'TARGET', q.target || '--' ], [ 'RANGE', Number.isFinite( q.targetDist ) ? q.targetDist.toFixed( 1 ) + ' M' : '--' ],
		];
		lines.forEach( ( [ a, b ], i ) => { text( ctx, a, 540, 72 + i * 22, { size: 8, color: K.dim, ls: 1 } ); ctx.font = font( 10, 500 ); text( ctx, fit( ctx, String( b ), 95 ), 700, 72 + i * 22, { size: 10, color: K.bright, align: 'right', weight: 500 } ); } );
		text( ctx, 'DOORS', 540, 214, { size: 8, color: K.dim, ls: 1.4 } );
		const doors = app && app.ship && app.ship.doors ? app.ship.doors.open : null;
		DOORS.forEach( ( { name: n }, i ) => {

			const o = doors ? doors[ i ] || 0 : 0, y = 232 + i * 22;
			text( ctx, n, 540, y, { size: 8, color: K.text } );
			ctx.fillStyle = K.track; ctx.fillRect( 640, y - 8, 60, 8 );
			ctx.fillStyle = o > 0.02 ? K.amber : K.good; ctx.fillRect( 640, y - 8, Math.max( 3, 60 * o ), 8 );

		} );
		if ( q.orbitLine ) { ctx.font = font( 9 ); text( ctx, fit( ctx, q.orbitLine, W - 290 ), 270, H - 6, { size: 9, color: K.amber } ); }

	}

	press( b ) {

		const app = this.app;
		if ( ! app ) return null;
		if ( b.id === 'warp' ) { app.autoWarp = ! app.autoWarp; return { op: 'autowarp', on: app.autoWarp }; }
		if ( b.id === 'hud' && app.setHolo ) { app.setHolo( ! app.holoOn ); return { op: 'hud', on: app.holoOn }; }
		if ( b.id === 'labels' && app.setLabels ) { app.setLabels( ! app.labels ); return { op: 'labels', on: app.labels }; }
		return null;

	}

}
