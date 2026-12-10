import { Screen, font as mono, fit } from '../screens/theme.js';
import { DOORS } from '../../ship/ShipDoors.js';
import { WARP_LEVELS } from '../../flight/ShipFlight.js';

// ENGINEERING: the ship's systems as the app runs them, on a holographic desk ( crew desk contract v1, src/cockpit/Stations.js ).
//
//   main  a wide systems pane ahead: the reactor ( the frame budget: frame time against 60 Hz, GPU time, render scale ), the hull and
//         spacetime ( hull state, dilation, tide, spin, horizon proximity, speed ), the drive and the deck's doors, and a trend
//         chart of the last minute for whichever channel is selected ( frame, GPU, speed, tide, dilation, proximity )
//   bus   a tall side pane on the operator's right: the power bus, every load that really draws on the frame ( drive throttle, time
//         warp, screens running, cabin lights evaluated, the holo HUD ) and the bus total
//   pad   a control pad projected on the glass desk: AUTO WARP, HUD and LABELS toggles, a time warp detent slider over the flight's
//         warp levels, and the six trend keys
//
// The real keyboard while seated: Q W E the three toggles, ◀ ▶ step the warp, 1-6 pick the trend, ▲ ▼ cycle it. Everything acts
// through the app's public calls ( autoWarp, setHolo, setLabels, timeWarp.set ) and reads the app read-only ( fps, gpuMs,
// renderScale, CockpitFeed's flightQ, the doors ). One model samples at 2 Hz while the station is active; the panes repaint at 2 Hz,
// the pad only when a key glows, is hovered, or a toggle changes.

export const config = {
	panes: [
		{ id: 'main', canvas: [ 1536, 800 ], w: 1.5, yaw: 0, elev: - 8, dist: 0.95, tilt: 0 },
		{ id: 'bus', canvas: [ 640, 800 ], w: 0.5, yaw: 58, elev: - 8, dist: 0.85, tilt: 0 },
	],
	pad: { canvas: [ 1120, 400 ], w: 0.55, reach: 0.72, x: 0, yaw: 0 },
};

// ------------------------------------------------------------------------------------------------------------- look

const K = {
	field: 'rgba(14,58,84,0.42)', chrome: 'rgba(24,86,120,0.62)', box: 'rgba(40,120,160,0.30)', boxHi: 'rgba(60,160,210,0.42)', boxOn: 'rgba(40,128,170,0.78)',
	card: 'rgba(22,80,112,0.34)', rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.6)', grid: 'rgba(110,210,255,0.14)', track: 'rgba(60,140,180,0.28)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', accent: '#8ff0ff', cyan: '#64d4ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', violet: '#c9a2ff',
};
const SANS = ( size, w = 400 ) => `${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;
const MONO = ( size, w = 400 ) => mono( size, w );

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

function txt( ctx, s, x, y, f, col, align = 'left', base = 'alphabetic' ) {

	ctx.font = f; ctx.fillStyle = col; ctx.textAlign = align; ctx.textBaseline = base;
	ctx.fillText( s, x, y );
	ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

}

// the pane's field, frame and corner ticks ( the browser's )
function field( ctx, w, h ) {

	ctx.fillStyle = K.field;
	ctx.fillRect( 0, 0, w, h );
	ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2;
	ctx.strokeRect( 1, 1, w - 2, h - 2 );
	ctx.fillStyle = K.accent;
	for ( const [ x, y, sx, sy ] of [ [ 0, 0, 1, 1 ], [ w, 0, - 1, 1 ], [ 0, h, 1, - 1 ], [ w, h, - 1, - 1 ] ] ) { ctx.fillRect( x, y, sx * 34, sy * 4 ); ctx.fillRect( x, y, sx * 4, sy * 34 ); }

}

function card( ctx, x, y, w, h, title, right ) {

	ctx.fillStyle = K.card; rr( ctx, x, y, w, h, 10 ); ctx.fill();
	ctx.strokeStyle = K.rule; ctx.lineWidth = 1.5; ctx.stroke();
	ctx.fillStyle = K.accent; ctx.fillRect( x + 18, y, 60, 3 );
	txt( ctx, title, x + 18, y + 34, SANS( 20, 600 ), K.accent );
	if ( right ) { ctx.font = SANS( 18 ); txt( ctx, fit( ctx, right, w * 0.45 ), x + w - 18, y + 34, SANS( 18 ), K.dim, 'right' ); }

}

// a thick segmented bar
function bar( ctx, x, y, w, h, k, col ) {

	ctx.fillStyle = K.track; rr( ctx, x, y, w, h, h / 2 ); ctx.fill();
	const f = Math.max( 0, Math.min( 1, Number.isFinite( k ) ? k : 0 ) );
	if ( f > 0 ) { ctx.fillStyle = col; rr( ctx, x, y, Math.max( h, w * f ), h, h / 2 ); ctx.fill(); }
	ctx.fillStyle = 'rgba(4,20,30,0.55)';
	for ( let i = 1; i < 20; i ++ ) ctx.fillRect( x + w * i / 20, y, 2, h );

}

const fin = ( v ) => Number.isFinite( v );
export const num = ( n ) => n == null || ! fin( n ) ? '--' : Math.abs( n ) >= 1e4 ? ( n / 1e3 ).toFixed( Math.abs( n ) >= 1e5 ? 0 : 1 ) + 'k' : String( Math.round( n ) );
const warpLabel = ( w ) => w >= 1000 ? ( w / 1000 ) + 'k' : String( w );

// ------------------------------------------------------------------------------------------------------------- the model

const HIST = 120; // samples at 2 Hz: a minute

export const TRENDS = [
	{ id: 'frame', label: 'FRAME', unit: 'ms', col: K.cyan, lo: 0, budget: 1000 / 60 },
	{ id: 'gpu', label: 'GPU', unit: 'ms', col: K.violet, lo: 0, budget: 1000 / 60 },
	{ id: 'speed', label: 'SPEED', unit: 'c', col: K.cyan, lo: 0 },
	{ id: 'tide', label: 'TIDE', unit: 'g/m', col: K.amber, lo: 0 },
	{ id: 'dil', label: 'DILATION', unit: 'dt/dτ', col: K.violet },
	{ id: 'prox', label: 'PROXIMITY', unit: '', col: K.red, lo: 0, hi: 1 },
];

// what the three surfaces share: the app's readings, a minute of history, the selected trend and the actions
export class EngModel {

	constructor( deck ) {

		this.deck = deck;
		this.hist = Object.fromEntries( TRENDS.map( ( t ) => [ t.id, [] ] ) );
		this.trend = 0;
		this.active = false; // the station is seated at or near: only then anything samples or repaints
		this._t = 0;
		this.onChange = null; // () => every surface repaints ( an action, a trend change )

	}

	get app() { return this.deck && this.deck.app; }
	get q() { const f = this.app && this.app._ckFeed; return ( f && f.flightQ ) || {}; }

	// the readings, read now
	read() {

		const app = this.app || {}, q = this.q;
		const ms = app.fps ? 1000 / app.fps : NaN;
		const ck = app.cockpit, keys = ck && Array.isArray( ck.keys ) ? ck.keys : [];
		const near = ( n ) => n.startsWith( 'sci_' ) ? !! ck.scienceNear : n.startsWith( 'crew_' ) ? !! ( ck.crew && ck.crew.isNear( n.slice( 5 ) ) ) : true;
		const live = keys.filter( near ).length;
		const lights = app.cabinLights || null;
		const warp = app.warp > 1 ? app.warp : 1;
		const thr = fin( q.throttle ) ? Math.abs( q.throttle ) : 0;
		const doors = app.ship && app.ship.doors ? app.ship.doors.open : null;
		const ov = app.orbit ? app.orbit.view : null;
		const bus = [
			{ id: 'drive', label: 'DRIVE', value: ( q.firing ? 'FIRING ' : '' ) + Math.round( thr * 100 ) + '%', k: thr, col: q.firing ? K.amber : K.cyan },
			{ id: 'warp', label: 'TIME WARP', value: warp > 1 ? '×' + num( warp ) : 'off', k: Math.log10( warp ) / 3, col: K.violet },
			{ id: 'screens', label: 'SCREENS', value: `${ live } / ${ keys.length } live`, k: keys.length ? live / keys.length : 0, col: K.cyan },
			{ id: 'lights', label: 'CABIN LIGHTS', value: lights ? `${ lights.active } / ${ lights.max }` : '--', k: lights && lights.max ? lights.active / lights.max : 0, col: K.amber },
			{ id: 'hud', label: 'HOLO HUD', value: app.holoOn ? 'on' : 'off', k: app.holoOn ? 1 : 0, col: K.green },
		];
		return {
			ms, k: ms / ( 1000 / 60 ), fps: app.fps, gpu: app.gpuMs, scale: app.renderScale,
			status: q.status || 'STANDBY', hull: q.hull || 'OK', dil: app.flight ? app.flight.dtdtau : NaN, tide: q.tideGPerM, spin: q.spin, warn: !! q.warn,
			prox: q.proximity, rH: fin( q.radiusM ) && fin( q.rHorizon ) && q.rHorizon > 0 ? q.radiusM / q.rHorizon : NaN, star: !! q.star, speed: q.speedC,
			warp, warpLevel: app.warpLevel || 1, autoWarp: !! app.autoWarp, holo: !! app.holoOn, labels: !! app.labels,
			autopilot: ov && ov.autopilot ? String( ov.autopilot.kind || 'on' ).toUpperCase() : 'off', target: q.target || '--', range: q.targetDist,
			orbitLine: q.orbitLine || '', doors: DOORS.map( ( d, i ) => ( { name: d.name, open: doors ? doors[ i ] || 0 : 0 } ) ),
			bus, busTotal: bus.reduce( ( s, b ) => s + Math.max( 0, Math.min( 1, b.k || 0 ) ), 0 ) / bus.length,
		};

	}

	// 2 Hz while active: one sample per channel
	tick( dt ) {

		this._t += dt;
		if ( this._t < 0.5 ) return false;
		this._t = 0;
		const r = this.read();
		const vals = { frame: r.ms, gpu: r.gpu, speed: r.speed, tide: r.tide, dil: r.dil, prox: r.prox };
		for ( const t of TRENDS ) { const a = this.hist[ t.id ]; a.push( fin( vals[ t.id ] ) ? vals[ t.id ] : NaN ); if ( a.length > HIST ) a.shift(); }
		return true;

	}

	changed() { if ( this.onChange ) this.onChange(); }

	setTrend( i ) {

		const n = TRENDS.length;
		this.trend = ( ( i % n ) + n ) % n;
		this.changed();
		return { op: 'trend', trend: TRENDS[ this.trend ].id };

	}

	toggle( id ) {

		const app = this.app;
		if ( ! app ) return null;
		let out = null;
		if ( id === 'warp' ) { app.autoWarp = ! app.autoWarp; out = { op: 'autowarp', on: app.autoWarp }; }
		if ( id === 'hud' && app.setHolo ) { app.setHolo( ! app.holoOn ); out = { op: 'hud', on: !! app.holoOn }; }
		if ( id === 'labels' && app.setLabels ) { app.setLabels( ! app.labels ); out = { op: 'labels', on: !! app.labels }; }
		this.changed();
		return out;

	}

	// the time warp the pilot asked for: a level of WARP_LEVELS ( the flight caps it near burns, nodes and encounters )
	setWarp( level ) {

		const app = this.app;
		if ( ! app ) return null;
		const L = Math.max( 1, Math.min( WARP_LEVELS[ WARP_LEVELS.length - 1 ], level ) );
		if ( app.timeWarp && app.timeWarp.set ) app.timeWarp.set( L ); else app.warpLevel = L;
		this.changed();
		return { op: 'warp', level: app.warpLevel };

	}

	stepWarp( d ) {

		const cur = this.app ? this.app.warpLevel || 1 : 1;
		let i = WARP_LEVELS.findIndex( ( w ) => w >= cur );
		if ( i < 0 ) i = WARP_LEVELS.length - 1;
		return this.setWarp( WARP_LEVELS[ Math.max( 0, Math.min( WARP_LEVELS.length - 1, i + d ) ) ] );

	}

}

// a surface with clickable regions registered while painting ( { id, x, y, w, h, act } )
class HoloSurface extends Screen {

	constructor( model, w, h ) {

		super( w, h );
		this.model = model;
		this.W = w; this.H = h;
		this.hits = [];
		this.hoverId = null;

	}

	region( id, x, y, w, h, act ) { this.hits.push( { id, x, y, w, h, act } ); return this.hoverId === id; }

	_at( u, v ) {

		const x = u * this.W, y = v * this.H;
		for ( let i = this.hits.length - 1; i >= 0; i -- ) { const r = this.hits[ i ]; if ( x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h ) return r; }
		return null;

	}

	hover( u, v ) {

		const r = u >= 0 ? this._at( u, v ) : null, id = r ? r.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	hit( u, v ) {

		const r = this._at( u, v );
		if ( ! r ) return null;
		const a = r.act();
		this.dirty = true;
		return a || { op: 'none' };

	}

	key() { return false; }

}

// ------------------------------------------------------------------------------------------------------------- main pane

const [ MW, MH ] = config.panes[ 0 ].canvas;

export class EngMainPane extends HoloSurface {

	constructor( model ) { super( model, MW, MH ); }

	paint( ctx ) {

		const m = this.model, r = m.read();
		this.hits = [];
		field( ctx, MW, MH );

		// ---- header: the station, the ship's state, the hull and the three switches
		ctx.fillStyle = K.chrome; ctx.fillRect( 0, 0, MW, 70 );
		ctx.fillStyle = K.rule; ctx.fillRect( 0, 70, MW, 1.5 );
		ctx.fillStyle = K.amber; ctx.fillRect( 0, 0, 6, 70 );
		txt( ctx, 'ENGINEERING', 30, 46, SANS( 32, 700 ), K.amber );
		txt( ctx, `Asterline 07 · ship systems · ${ r.status.toLowerCase() }`, 260, 45, SANS( 24 ), K.text );
		const hc = r.hull === 'OK' ? K.green : r.hull === 'STRAIN' ? K.amber : K.red;
		let x = MW - 30;
		for ( const [ id, label, on ] of [ [ 'labels', 'LABELS', r.labels ], [ 'hud', 'HUD', r.holo ], [ 'warp', 'AUTO WARP', r.autoWarp ] ] ) {

			ctx.font = SANS( 20, 600 );
			const w = ctx.measureText( label ).width + 56;
			x -= w;
			const hov = this.region( 'tg:' + id, x, 14, w, 42, () => m.toggle( id ) );
			ctx.fillStyle = on ? K.boxOn : hov ? K.boxHi : K.box; rr( ctx, x, 14, w, 42, 8 ); ctx.fill();
			ctx.strokeStyle = on ? K.accent : hov ? K.ruleHi : K.rule; ctx.lineWidth = 1.5; ctx.stroke();
			ctx.fillStyle = on ? K.green : 'rgba(127,178,201,0.5)'; ctx.beginPath(); ctx.arc( x + 20, 35, 6, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, label, x + 34, 42, SANS( 20, 600 ), on ? K.bright : K.text );
			x -= 14;

		}
		txt( ctx, 'HULL ' + r.hull, x - 10, 44, SANS( 24, 700 ), hc, 'right' );

		// ---- the reactor: the frame budget
		const Y = 90, CH = 424;
		card( ctx, 24, Y, 480, CH, 'REACTOR · FRAME BUDGET', '60 Hz budget' );
		const cx = 170, cy = Y + 190, rad = 104, k = r.k;
		ctx.lineCap = 'round';
		ctx.lineWidth = 20; ctx.strokeStyle = K.track;
		ctx.beginPath(); ctx.arc( cx, cy, rad, Math.PI * 0.75, Math.PI * 2.25 ); ctx.stroke();
		const kc = ! fin( k ) ? K.dim : k < 1.1 ? K.cyan : k < 1.6 ? K.amber : K.red;
		if ( fin( k ) ) { ctx.strokeStyle = kc; ctx.beginPath(); ctx.arc( cx, cy, rad, Math.PI * 0.75, Math.PI * ( 0.75 + 1.5 * Math.min( 1, k / 2 ) ) ); ctx.stroke(); }
		ctx.lineCap = 'butt';
		// the budget mark at 100 %
		const ba = Math.PI * 1.5;
		ctx.strokeStyle = K.bright; ctx.lineWidth = 3;
		ctx.beginPath(); ctx.moveTo( cx + Math.cos( ba ) * ( rad - 18 ), cy + Math.sin( ba ) * ( rad - 18 ) ); ctx.lineTo( cx + Math.cos( ba ) * ( rad + 18 ), cy + Math.sin( ba ) * ( rad + 18 ) ); ctx.stroke();
		txt( ctx, fin( k ) ? Math.round( k * 100 ) + '%' : '--', cx, cy + 12, MONO( 40, 600 ), K.bright, 'center' );
		txt( ctx, 'LOAD', cx, cy + 46, SANS( 18, 600 ), K.dim, 'center' );
		const rows = [
			[ 'FRAME', fin( r.ms ) ? r.ms.toFixed( 1 ) + ' ms' : '--' ], [ 'RATE', r.fps ? r.fps.toFixed( 0 ) + ' fps' : '--' ],
			[ 'GPU', fin( r.gpu ) ? r.gpu.toFixed( 1 ) + ' ms' : 'n/a' ], [ 'SCALE', fin( r.scale ) ? r.scale.toFixed( 2 ) : '--' ],
		];
		rows.forEach( ( [ a, b ], i ) => {

			const y = Y + 100 + i * 64;
			txt( ctx, a, 310, y, SANS( 18, 600 ), K.dim );
			txt( ctx, b, 484, y + 32, MONO( 28, 500 ), K.bright, 'right' );

		} );
		txt( ctx, fin( k ) ? k < 1.1 ? 'within budget' : k < 1.6 ? 'over budget: the scale ladder steps down' : 'heavy load' : 'no reading', 44, Y + CH - 24, SANS( 20 ), kc );

		// ---- the hull and spacetime
		card( ctx, 528, Y, 480, CH, 'HULL · SPACETIME', r.star ? 'star system' : 'black hole' );
		const big = ( label, value, x, y, col = K.bright ) => { txt( ctx, label, x, y, SANS( 18, 600 ), K.dim ); ctx.font = MONO( 34, 600 ); txt( ctx, fit( ctx, value, 210 ), x, y + 42, MONO( 34, 600 ), col ); };
		big( 'HULL', r.hull, 552, Y + 82, hc );
		big( 'DILATION', fin( r.dil ) ? r.dil < 100 ? r.dil.toFixed( 3 ) : num( r.dil ) : '--', 780, Y + 82 );
		big( 'TIDE g/m', fin( r.tide ) ? r.tide.toPrecision( 3 ) : '--', 552, Y + 182, r.warn ? K.amber : K.bright );
		big( 'SPIN a', fin( r.spin ) ? r.spin.toFixed( 3 ) : '--', 780, Y + 182 );
		const pc = r.prox > 0.7 ? K.red : r.prox > 0.4 ? K.amber : K.green;
		txt( ctx, r.star ? 'STAR PROXIMITY' : 'HORIZON PROXIMITY', 552, Y + 290, SANS( 18, 600 ), K.dim );
		txt( ctx, fin( r.rH ) ? r.rH.toFixed( 1 ) + ' rH' : '--', 984, Y + 290, MONO( 22, 500 ), K.bright, 'right' );
		bar( ctx, 552, Y + 304, 432, 22, r.prox, pc );
		txt( ctx, 'SPEED', 552, Y + 364, SANS( 18, 600 ), K.dim );
		txt( ctx, fin( r.speed ) ? r.speed.toFixed( 4 ) + ' c' : '--', 984, Y + 364, MONO( 28, 500 ), K.bright, 'right' );
		bar( ctx, 552, Y + 380, 432, 14, r.speed, K.cyan );

		// ---- the drive and the deck
		card( ctx, 1032, Y, 480, CH, 'DRIVE · DECK', '' );
		const lines = [
			[ 'STATE', r.status ], [ 'AUTOPILOT', r.autopilot ], [ 'WARP', '×' + num( r.warp ) + ( r.warpLevel > r.warp ? ' (asked ×' + num( r.warpLevel ) + ')' : '' ) ],
			[ 'TARGET', r.target ], [ 'RANGE', fin( r.range ) ? r.range.toFixed( 1 ) + ' M' : '--' ],
		];
		lines.forEach( ( [ a, b ], i ) => {

			const y = Y + 76 + i * 37;
			txt( ctx, a, 1056, y, SANS( 18, 600 ), K.dim );
			ctx.font = MONO( 22, 500 );
			txt( ctx, fit( ctx, String( b ), 290 ), 1488, y, MONO( 22, 500 ), K.bright, 'right' );

		} );
		txt( ctx, 'DOORS', 1056, Y + 270, SANS( 18, 600 ), K.dim );
		r.doors.forEach( ( d, i ) => {

			const y = Y + 290 + i * 25;
			txt( ctx, d.name, 1056, y + 13, SANS( 17, 500 ), K.text );
			bar( ctx, 1240, y, 200, 14, Math.max( 0.04, d.open ), d.open > 0.02 ? K.amber : K.green );
			txt( ctx, d.open > 0.02 ? 'open' : 'shut', 1488, y + 13, SANS( 16 ), d.open > 0.02 ? K.amber : K.dim, 'right' );

		} );

		// ---- the trend: a minute of the selected channel, with its tabs
		const TY = Y + CH + 20, TH = MH - TY - 50;
		ctx.fillStyle = K.card; rr( ctx, 24, TY, MW - 48, TH, 10 ); ctx.fill();
		ctx.strokeStyle = K.rule; ctx.lineWidth = 1.5; ctx.stroke();
		let tx = 44;
		TRENDS.forEach( ( t, i ) => {

			const w = 150, on = i === m.trend;
			const hov = this.region( 'trend:' + i, tx, TY + 12, w, 38, () => m.setTrend( i ) );
			ctx.fillStyle = on ? K.boxOn : hov ? K.boxHi : K.box; rr( ctx, tx, TY + 12, w, 38, 7 ); ctx.fill();
			ctx.strokeStyle = on ? K.accent : K.rule; ctx.lineWidth = 1.5; ctx.stroke();
			txt( ctx, `${ i + 1 }  ${ t.label }`, tx + w / 2, TY + 32, SANS( 18, 600 ), on ? K.bright : K.text, 'center', 'middle' );
			if ( on ) { ctx.fillStyle = K.amber; ctx.fillRect( tx + 14, TY + 46, w - 28, 3 ); }
			tx += w + 10;

		} );
		const tr = TRENDS[ m.trend ], v = m.hist[ tr.id ], f = v.filter( fin );
		const now = f.length ? f[ f.length - 1 ] : NaN;
		const fmt = ( n ) => ! fin( n ) ? '--' : Math.abs( n ) >= 100 ? num( n ) : Math.abs( n ) >= 1 ? n.toFixed( 2 ) : n.toPrecision( 3 );
		txt( ctx, `now ${ fmt( now ) } ${ tr.unit }   ·   min ${ fmt( f.length ? Math.min( ...f ) : NaN ) }   max ${ fmt( f.length ? Math.max( ...f ) : NaN ) }   ·   last minute`, MW - 48, TY + 38, SANS( 19 ), K.dim, 'right' );
		const gx = 44, gy = TY + 64, gw = MW - 88, gh = TH - 80;
		ctx.strokeStyle = K.grid; ctx.lineWidth = 1;
		for ( let i = 0; i <= 4; i ++ ) { ctx.beginPath(); ctx.moveTo( gx, gy + gh * i / 4 + 0.5 ); ctx.lineTo( gx + gw, gy + gh * i / 4 + 0.5 ); ctx.stroke(); }
		for ( let i = 0; i <= 12; i ++ ) { ctx.beginPath(); ctx.moveTo( gx + gw * i / 12 + 0.5, gy ); ctx.lineTo( gx + gw * i / 12 + 0.5, gy + gh ); ctx.stroke(); }
		let lo = tr.lo ?? ( f.length ? Math.min( ...f ) : 0 ), hi = tr.hi ?? ( f.length ? Math.max( ...f ) : 1 );
		if ( tr.budget ) hi = Math.max( hi * 1.15, tr.budget * 1.3 );
		if ( hi - lo < 1e-9 ) { hi = lo + ( Math.abs( lo ) || 1 ) * 0.1; lo -= ( Math.abs( lo ) || 1 ) * 0.1; }
		const Yv = ( q ) => gy + gh - gh * Math.max( 0, Math.min( 1, ( q - lo ) / ( hi - lo ) ) );
		if ( tr.budget ) {

			ctx.strokeStyle = K.amber; ctx.setLineDash( [ 10, 8 ] ); ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( gx, Yv( tr.budget ) ); ctx.lineTo( gx + gw, Yv( tr.budget ) ); ctx.stroke(); ctx.setLineDash( [] );
			txt( ctx, '16.7 ms budget', gx + 110, Yv( tr.budget ) + 22, SANS( 16, 600 ), K.amber );

		}
		txt( ctx, fmt( hi ), gx + 6, gy + 18, MONO( 15 ), K.dim );
		txt( ctx, fmt( lo ), gx + 6, gy + gh - 6, MONO( 15 ), K.dim );
		if ( f.length >= 2 ) {

			const px = ( i ) => gx + gw * ( HIST - v.length + i ) / ( HIST - 1 );
			ctx.beginPath();
			let pen = false, first = - 1, last = - 1;
			v.forEach( ( q, i ) => { if ( ! fin( q ) ) { pen = false; return; } if ( pen ) ctx.lineTo( px( i ), Yv( q ) ); else ctx.moveTo( px( i ), Yv( q ) ); pen = true; if ( first < 0 ) first = i; last = i; } );
			ctx.strokeStyle = tr.col; ctx.lineWidth = 3; ctx.stroke();
			ctx.fillStyle = K.bright; ctx.beginPath(); ctx.arc( px( last ), Yv( v[ last ] ), 6, 0, Math.PI * 2 ); ctx.fill();

		} else txt( ctx, 'gathering a minute of history…', gx + gw / 2, gy + gh / 2, SANS( 22 ), K.dim, 'center', 'middle' );

		// ---- status line
		ctx.fillStyle = K.chrome; ctx.fillRect( 0, MH - 34, MW, 34 );
		ctx.fillStyle = K.rule; ctx.fillRect( 0, MH - 34, MW, 1 );
		const hint = r.orbitLine || 'Click a toggle or a trend · desk pad or keys: Q W E switches · 1-6 trend · ◀ ▶ time warp · Esc stands up';
		ctx.font = MONO( 15 );
		txt( ctx, fit( ctx, hint, MW - 420 ), 16, MH - 12, MONO( 15 ), r.orbitLine ? K.amber : K.dim );
		txt( ctx, `bus ${ Math.round( r.busTotal * 100 ) }% · warp ×${ num( r.warp ) }`, MW - 16, MH - 12, MONO( 15 ), K.dim, 'right' );

	}

}

// ------------------------------------------------------------------------------------------------------------- the power bus

const [ BW, BH ] = config.panes[ 1 ].canvas;

export class EngBusPane extends HoloSurface {

	constructor( model ) { super( model, BW, BH ); }

	paint( ctx ) {

		const m = this.model, r = m.read();
		this.hits = [];
		field( ctx, BW, BH );
		ctx.fillStyle = K.chrome; ctx.fillRect( 0, 0, BW, 70 );
		ctx.fillStyle = K.rule; ctx.fillRect( 0, 70, BW, 1.5 );
		txt( ctx, 'POWER BUS', 28, 46, SANS( 30, 700 ), K.accent );
		txt( ctx, Math.round( r.busTotal * 100 ) + '%', BW - 28, 47, MONO( 30, 600 ), K.bright, 'right' );

		// the bus total as a wide bar
		txt( ctx, 'TOTAL DRAW', 28, 112, SANS( 18, 600 ), K.dim );
		bar( ctx, 28, 124, BW - 56, 26, r.busTotal, r.busTotal > 0.8 ? K.amber : K.cyan );

		// the loads
		const top = 186, rowH = 112;
		r.bus.forEach( ( b, i ) => {

			const y = top + i * rowH;
			const act = b.id === 'hud' ? () => m.toggle( 'hud' ) : b.id === 'warp' ? () => m.toggle( 'warp' ) : null;
			const hov = act ? this.region( 'bus:' + b.id, 16, y - 8, BW - 32, rowH - 10, act ) : false;
			ctx.fillStyle = hov ? K.boxHi : K.card; rr( ctx, 16, y - 8, BW - 32, rowH - 10, 9 ); ctx.fill();
			ctx.strokeStyle = hov ? K.ruleHi : K.rule; ctx.lineWidth = 1.2; ctx.stroke();
			ctx.fillStyle = b.col; ctx.fillRect( 16, y - 8, 5, rowH - 10 );
			txt( ctx, b.label, 36, y + 26, SANS( 22, 600 ), K.text );
			ctx.font = MONO( 24, 500 );
			txt( ctx, fit( ctx, b.value, 260 ), BW - 36, y + 26, MONO( 24, 500 ), K.bright, 'right' );
			bar( ctx, 36, y + 46, BW - 72, 22, b.k, b.col );
			if ( act ) txt( ctx, b.id === 'hud' ? 'tap: switch the HUD' : 'tap: auto warp ' + ( r.autoWarp ? 'off' : 'on' ), BW - 36, y + 90, SANS( 15 ), K.dim, 'right' );

		} );
		ctx.fillStyle = K.chrome; ctx.fillRect( 0, BH - 34, BW, 34 );
		txt( ctx, 'loads that draw on the frame', 16, BH - 12, MONO( 14 ), K.dim );

	}

}

// ------------------------------------------------------------------------------------------------------------- the control pad

const [ PW, PH ] = config.pad.canvas;

// the pad's keys: { code, label, sub, x, y, w, h, act ( model ) }
export const PAD_KEYS = ( () => {

	const keys = [];
	const tog = [ [ 'KeyQ', 'AUTO WARP', 'warp' ], [ 'KeyW', 'HUD', 'hud' ], [ 'KeyE', 'LABELS', 'labels' ] ];
	tog.forEach( ( [ code, label, id ], i ) => keys.push( { code, label, sub: code.slice( 3 ), toggle: id, x: 34 + i * 214, y: 30, w: 200, h: 130, act: ( m ) => m.toggle( id ) } ) );
	keys.push( { code: 'ArrowLeft', label: '◀', x: 700, y: 30, w: 64, h: 130, act: ( m ) => m.stepWarp( - 1 ) } );
	keys.push( { code: 'ArrowRight', label: '▶', x: 1022, y: 30, w: 64, h: 130, act: ( m ) => m.stepWarp( 1 ) } );
	WARP_LEVELS.forEach( ( w, i ) => keys.push( { code: 'Warp' + i, label: warpLabel( w ), notch: i, x: 776 + i * 34, y: 30, w: 34, h: 130, act: ( m ) => m.setWarp( w ) } ) );
	const tw = ( 1086 - 34 - 5 * 12 ) / 6;
	TRENDS.forEach( ( t, i ) => keys.push( { code: 'Digit' + ( i + 1 ), label: t.label, sub: String( i + 1 ), trend: i, x: 34 + i * ( tw + 12 ), y: 196, w: tw, h: 110, act: ( m ) => m.setTrend( i ) } ) );
	return keys;

} )();

export const KEY_ACTIONS = {
	KeyQ: ( m ) => m.toggle( 'warp' ), KeyW: ( m ) => m.toggle( 'hud' ), KeyE: ( m ) => m.toggle( 'labels' ),
	ArrowLeft: ( m ) => m.stepWarp( - 1 ), ArrowRight: ( m ) => m.stepWarp( 1 ),
	ArrowUp: ( m ) => m.setTrend( m.trend - 1 ), ArrowDown: ( m ) => m.setTrend( m.trend + 1 ),
	...Object.fromEntries( TRENDS.map( ( t, i ) => [ 'Digit' + ( i + 1 ), ( m ) => m.setTrend( i ) ] ) ),
};

export class EngPad extends HoloSurface {

	constructor( model ) {

		super( model, PW, PH );
		this.lit = new Map();
		this._sig = '';

	}

	light( code ) {

		if ( ! PAD_KEYS.some( ( k ) => k.code === code ) ) return;
		this.lit.set( code, 0.35 );
		this.dirty = true;

	}

	update( dt ) {

		if ( ! this.model.active ) return;
		if ( this.lit.size ) {

			for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
			this.dirty = true;

		}
		// a toggle or the warp changed elsewhere ( the app's own keys, the panes ): repaint
		const app = this.model.app;
		const sig = app ? `${ !! app.autoWarp }${ !! app.holoOn }${ !! app.labels }${ app.warpLevel }${ this.model.trend }` : '';
		if ( sig !== this._sig ) { this._sig = sig; this.dirty = true; }

	}

	_keyAt( u, v ) {

		const x = u * PW, y = v * PH;
		for ( const k of PAD_KEYS ) if ( x >= k.x - 4 && x <= k.x + k.w + 4 && y >= k.y - 4 && y <= k.y + k.h + 4 ) return k;
		return null;

	}

	hover( u, v ) {

		const k = u >= 0 ? this._keyAt( u, v ) : null, id = k ? k.code : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// always answers, so a tap on the desk never zooms the view onto it
	hit( u, v ) {

		const k = this._keyAt( u, v );
		if ( ! k ) return { op: 'pad' };
		this.light( k.code );
		return k.act( this.model ) || { op: 'pad', code: k.code };

	}

	paint( ctx ) {

		const m = this.model, app = m.app || {};
		ctx.fillStyle = 'rgba(20,80,110,0.16)';
		ctx.fillRect( 0, 0, PW, PH );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)'; ctx.lineWidth = 2;
		ctx.strokeRect( 10, 8, PW - 20, PH - 16 );
		const on = { warp: !! app.autoWarp, hud: !! app.holoOn, labels: !! app.labels };
		const lvl = WARP_LEVELS.reduce( ( a, w, i ) => w <= ( app.warpLevel || 1 ) ? i : a, 0 );

		// the warp slider's track and thumb, under its notch keys
		ctx.fillStyle = 'rgba(40,140,190,0.14)'; rr( ctx, 772, 30, 246, 130, 9 ); ctx.fill();
		ctx.strokeStyle = 'rgba(110,205,245,0.55)'; ctx.lineWidth = 2; ctx.stroke();
		txt( ctx, 'TIME WARP', 895, 56, MONO( 15, 500 ), 'rgba(160,220,240,0.8)', 'center' );
		ctx.fillStyle = 'rgba(110,205,245,0.35)'; ctx.fillRect( 793, 98, 204, 4 );
		ctx.fillStyle = K.violet; ctx.fillRect( 793, 98, 34 * lvl, 4 );

		for ( const k of PAD_KEYS ) {

			const glow = ( this.lit.get( k.code ) || 0 ) / 0.35, hov = this.hoverId === k.code;
			const set = k.toggle ? on[ k.toggle ] : k.trend != null ? k.trend === m.trend : k.notch != null ? k.notch === lvl : false;
			if ( k.notch != null ) {

				const cx = k.x + k.w / 2;
				ctx.fillStyle = set ? '#f2fcff' : glow > 0 || hov ? 'rgba(200,250,255,0.9)' : 'rgba(110,205,245,0.7)';
				ctx.beginPath(); ctx.arc( cx, 100, set ? 11 : 6, 0, Math.PI * 2 ); ctx.fill();
				if ( set ) { ctx.strokeStyle = K.violet; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc( cx, 100, 16, 0, Math.PI * 2 ); ctx.stroke(); }
				txt( ctx, k.label, cx, 140, MONO( 15, set ? 700 : 400 ), set ? '#ffffff' : '#bdeeff', 'center' );
				continue;

			}
			ctx.fillStyle = `rgba(${ 40 + 180 * glow },${ 140 + 110 * glow },${ 190 + 65 * glow },${ 0.12 + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( set ? 0.22 : 0 ) })`;
			rr( ctx, k.x, k.y, k.w, k.h, 12 ); ctx.fill();
			ctx.strokeStyle = glow > 0 || set ? 'rgba(200,250,255,0.95)' : hov ? 'rgba(160,235,255,0.8)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = set ? 3 : 2; ctx.stroke();
			const big = k.label.length === 1;
			txt( ctx, k.label, k.x + k.w / 2, k.y + k.h / 2 + ( k.toggle ? - 6 : 2 ), MONO( big ? 34 : k.toggle ? 24 : 20, 600 ), glow > 0 || set ? '#ffffff' : '#bdeeff', 'center', 'middle' );
			if ( k.sub ) txt( ctx, k.sub, k.x + 14, k.y + 24, MONO( 14 ), 'rgba(160,220,240,0.75)' );
			if ( k.toggle ) {

				// the toggle's state lamp
				ctx.fillStyle = set ? K.green : 'rgba(127,178,201,0.35)';
				rr( ctx, k.x + 40, k.y + k.h - 30, k.w - 80, 10, 5 ); ctx.fill();
				txt( ctx, set ? 'ON' : 'OFF', k.x + k.w - 16, k.y + 24, MONO( 14, 600 ), set ? K.green : 'rgba(160,220,240,0.6)', 'right' );

			}
			if ( k.trend != null ) txt( ctx, TRENDS[ k.trend ].unit || '0..1', k.x + k.w - 14, k.y + 24, MONO( 13 ), 'rgba(160,220,240,0.6)', 'right' );

		}
		txt( ctx, 'TREND', 34, 186, MONO( 13, 500 ), 'rgba(150,220,245,0.7)' );
		txt( ctx, 'ENGINEERING  ·  ASTERLINE 07  ·  SHIP SYSTEMS', PW / 2, 350, MONO( 16, 500 ), 'rgba(150,220,245,0.7)', 'center' );

	}

}

// ------------------------------------------------------------------------------------------------------------- the station

export class EngineeringStation {

	constructor( deck ) {

		this.deck = deck;
		this.model = new EngModel( deck );
		this.screens = { main: new EngMainPane( this.model ), bus: new EngBusPane( this.model ), pad: new EngPad( this.model ) };
		this.model.onChange = () => { for ( const k in this.screens ) this.screens[ k ].dirty = true; };
		// the main pane's update() drives the model ( the panes repaint when it samples ); the pad runs its own glow
		this.screens.main.update = ( dt ) => this.update( dt );

	}

	get app() { return this.deck && this.deck.app; }

	get active() { return this.model.active; }

	setActive( on ) {

		on = !! on;
		if ( on === this.model.active ) return;
		this.model.active = on;
		if ( on ) { this.model._t = 1; for ( const k in this.screens ) this.screens[ k ].dirty = true; }

	}

	// every frame ( through screens.main.update ): cheap unless active
	update( dt ) {

		if ( ! this.model.active ) return;
		if ( this.model.tick( dt ) ) { this.screens.main.dirty = true; this.screens.bus.dirty = true; }

	}

	// the real keyboard while seated here: true when consumed
	key( e ) {

		if ( ! e || e.ctrlKey || e.metaKey || e.altKey || e.ctrl || e.meta ) return false;
		const f = KEY_ACTIONS[ e.code ];
		if ( ! f ) return false;
		f( this.model );
		return true;

	}

}

// the interim mount: until the crew desk framework mounts config.panes, the deck still lays screens.eng on the old quad
export class EngineeringScreen extends EngMainPane {

	constructor( deck ) {

		const station = new EngineeringStation( deck );
		super( station.model );
		this.station = station;
		station.screens.main = this;
		this.update = ( dt ) => { station.update( dt ); station.screens.pad.update( dt ); };

	}

	setActive( on ) { this.station.setActive( on ); }

	// the old crew screen's buttons ( warp, hud, labels ), for callers that still press them by id
	button( id ) { return [ 'warp', 'hud', 'labels' ].includes( id ) ? { id } : undefined; }
	press( b ) { return b ? this.model.toggle( b.id ) : null; }

}
