// The survey station's projected panes, painted in the holo browser's palette ( browser/BrowserScreen.js ): glowing cyan lines and
// lettering over a faint tinted field, transparent where nothing is drawn ( the panes are additive light, so dark is see-through ).
//   ScanPane     the system as the sensors see it: a tilted 3D plot of the system ( the star or hole, every world and throat at its
//                place, stems down to the orbital plane, range rings, the craft and a slow sensor sweep ) beside the contact list
//   TargetPane   the selected contact in full: range and bearing, the repository's facts, languages, libraries, releases, scan stages
//   AnomalyPane  the gravitational anomalies ( this system's wormholes, then the galaxy's black holes ) with a cursor and TARGET
// Each repaints only when its station is active, at most hz times a second, and only when something it shows changed ( model.rev ),
// except the scan plot, whose sweep turns while someone is seated here and scans are running.

import { Screen, font as mono, fit } from '../../screens/theme.js';
import { LANG_COLOR, rateLimited } from '../../../science/RepoData.js';
import { FILTERS, FILTER_LABEL, PAGE, APAGE, ZOOMS, scanState } from './model.js';
import { account } from '../data.js';

export const K = {
	field: 'rgba(14,58,84,0.42)', chrome: 'rgba(24,86,120,0.62)', tab: 'rgba(30,104,142,0.5)', tabOn: 'rgba(40,128,170,0.78)', box: 'rgba(40,120,160,0.30)',
	boxHi: 'rgba(60,160,210,0.42)', sel: 'rgba(255,193,99,0.16)', rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.6)', grid: 'rgba(110,210,255,0.13)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', link: '#64d4ff', accent: '#8ff0ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', violet: '#c9a2ff',
};
const COL = { cyan: K.accent, amber: K.amber, violet: K.violet, dim: K.dim, green: K.green };
export const SANS = ( size, w = 400 ) => `${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;
const STAGES = [ 'GRAPH', 'QUEUED', 'SCANNING', 'FULL' ];

export function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

export function txt( ctx, s, x, y, { size = 18, color = K.text, align = 'left', weight = 400, f = SANS, ls = 0, max = 0 } = {} ) {

	ctx.font = f( size, weight );
	ctx.fillStyle = color;
	ctx.textAlign = align;
	ctx.textBaseline = 'alphabetic';
	ctx.letterSpacing = ls ? ls + 'px' : '0px';
	ctx.fillText( max ? fit( ctx, String( s ), max ) : String( s ), x, y );
	ctx.letterSpacing = '0px';

}

export const num = ( n ) => n == null || ! Number.isFinite( n ) ? '--' : Math.abs( n ) >= 1e4 ? ( n / 1e3 ).toFixed( Math.abs( n ) >= 1e5 ? 0 : 1 ) + 'k' : String( Math.round( n ) );
const range = ( d ) => Number.isFinite( d ) ? ( d < 100 ? d.toFixed( 1 ) : num( d ) ) + ' M' : '--';
const ago = ( t ) => {

	if ( ! t ) return '--';
	const s = Math.max( 0, ( Date.now() - t ) / 1000 );
	return s < 5400 ? Math.round( s / 60 ) + 'm ago' : s < 172800 ? Math.round( s / 3600 ) + 'h ago' : s < 5184000 ? Math.round( s / 86400 ) + 'd ago' : s < 63072000 ? Math.round( s / 2628000 ) + 'mo ago' : ( s / 31536000 ).toFixed( 1 ) + 'y ago';

};

// ------------------------------------------------------------------------------------------------ the base

export class HoloPane extends Screen {

	constructor( model, w, h, hz = 4, res ) {

		super( w, h, res );
		this.model = model;
		this.hz = hz;
		this.active = false;
		this.live = false; // animates ( repaints at hz even when nothing changed ) while seated
		this._acc = 1;
		this._rev = - 1;
		this.buttons = [];
		this.rows = [];
		this.hoverId = null;
		this.t = 0;

	}

	setActive( on, seated = on ) {

		on = !! on;
		this.live = on && !! seated;
		if ( on !== this.active ) { this.active = on; this._acc = 1; this.dirty = true; }

	}

	// at hz while active: repaint when the model changed ( or always, animated, while seated )
	update( dt ) {

		this.t += dt;
		if ( ! this.active ) return;
		this._acc += dt;
		if ( this._acc < 1 / this.hz ) return;
		this._acc = 0;
		if ( this.model.rev !== this._rev || ( this.live && this.animated ) ) { this._rev = this.model.rev; this.dirty = true; }

	}

	get animated() { return false; }

	btn( id, x, y, w, h, label, opts = {} ) { const b = { id, x, y, w, h, label, ...opts }; this.buttons.push( b ); return b; }
	button( id ) { return this.buttons.find( ( b ) => b.id === id ); }

	// a clickable region painted this frame, with its hover and selection light
	row( ctx, id, x, y, w, h, data, sel = false ) {

		this.rows.push( { id, x, y, w, h, data } );
		const hov = this.hoverId === id;
		if ( hov || sel ) { ctx.fillStyle = sel ? K.sel : K.boxHi; rr( ctx, x, y, w, h, 6 ); ctx.fill(); }
		if ( sel ) { ctx.fillStyle = K.amber; ctx.fillRect( x, y + 4, 3, h - 8 ); }

	}

	// the pane's field: a faint tinted panel with a bright margin and corner ticks, like the browser's
	field( ctx, title, sub, right ) {

		const W = this.width, H = this.height;
		ctx.fillStyle = K.field;
		rr( ctx, 4, 4, W - 8, H - 8, 14 ); ctx.fill();
		ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2; ctx.stroke();
		ctx.strokeStyle = K.accent; ctx.lineWidth = 3;
		for ( const [ x, y, sx, sy ] of [ [ 4, 4, 1, 1 ], [ W - 4, 4, - 1, 1 ], [ 4, H - 4, 1, - 1 ], [ W - 4, H - 4, - 1, - 1 ] ] ) {

			ctx.beginPath(); ctx.moveTo( x + sx * 34, y ); ctx.lineTo( x + sx * 10, y ); ctx.quadraticCurveTo( x, y, x, y + sy * 10 ); ctx.lineTo( x, y + sy * 34 ); ctx.stroke();

		}

		// the title bar
		ctx.fillStyle = K.chrome;
		rr( ctx, 4, 4, W - 8, 52, 14 ); ctx.fill();
		ctx.fillStyle = K.chrome; ctx.fillRect( 4, 40, W - 8, 16 );
		ctx.fillStyle = K.ruleHi; ctx.fillRect( 4, 56, W - 8, 1.5 );
		txt( ctx, title, 26, 39, { size: 22, color: K.amber, weight: 700, f: mono, ls: 3 } );
		ctx.font = mono( 22, 700 ); ctx.letterSpacing = '3px';
		const tw = ctx.measureText( title ).width + 44;
		ctx.letterSpacing = '0px';
		let rw = 0;
		if ( right ) { ctx.font = mono( 17, 600 ); rw = ctx.measureText( right[ 0 ] ).width + 40; this.chip( ctx, right[ 0 ], W - 22, 17, right[ 1 ], 'right' ); }
		if ( sub ) txt( ctx, sub, 26 + tw, 38, { size: 21, color: K.text, max: W - 60 - tw - rw } );

	}

	// a small framed label ( right-aligned at x when align is 'right' )
	chip( ctx, s, x, y, col = K.accent, align = 'left', size = 17 ) {

		ctx.font = mono( size, 600 );
		const w = ctx.measureText( s ).width + 22, x0 = align === 'right' ? x - w : x;
		rr( ctx, x0, y, w, size + 13, 7 );
		ctx.fillStyle = 'rgba(30,104,142,0.35)'; ctx.fill();
		ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
		txt( ctx, s, x0 + 11, y + size + 4, { size, color: col, weight: 600, f: mono } );
		return w;

	}

	// a section heading with a rule
	section( ctx, s, x, y, w, right ) {

		txt( ctx, s, x, y, { size: 16, color: K.dim, weight: 600, f: mono, ls: 2 } );
		if ( right ) txt( ctx, right, x + w, y, { size: 16, color: K.dim, align: 'right' } );
		ctx.fillStyle = K.rule; ctx.fillRect( x, y + 8, w, 1.5 );

	}

	paint( ctx ) {

		this.rows.length = 0;
		this.body( ctx );
		this.drawButtons( ctx );
		if ( this.error ) txt( ctx, 'fault: ' + this.error, this.width - 20, this.height - 14, { size: 15, color: K.red, align: 'right' } );

	}

	body() {}

	drawButtons( ctx ) {

		for ( const b of this.buttons ) {

			if ( b.hidden ) continue;
			const hov = this.hoverId === 'btn:' + b.id, on = !! b.on, dis = !! b.disabled;
			rr( ctx, b.x, b.y, b.w, b.h, 9 );
			ctx.fillStyle = on ? 'rgba(255,193,99,0.22)' : hov ? K.tabOn : b.primary ? K.tab : K.box;
			ctx.fill();
			ctx.strokeStyle = on ? K.amber : b.primary ? K.accent : hov ? K.ruleHi : K.rule;
			ctx.lineWidth = b.primary ? 2 : 1.5;
			ctx.stroke();
			const size = b.size || 19;
			txt( ctx, b.label, b.x + b.w / 2, b.y + b.h / 2 + size * 0.36, { size, color: dis ? K.dim : on ? K.amber : hov ? K.bright : K.text, align: 'center', weight: 600, f: mono, ls: 1, max: b.w - 14 } );
			if ( b.key ) txt( ctx, b.key, b.x + b.w - 8, b.y + 15, { size: 12, color: K.dim, align: 'right', f: mono } );

		}

	}

	_at( x, y ) {

		for ( const b of this.buttons ) if ( ! b.hidden && ! b.disabled && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ) return { id: 'btn:' + b.id, b };
		for ( let i = this.rows.length - 1; i >= 0; i -- ) { const r = this.rows[ i ]; if ( x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h ) return { id: r.id, r }; }
		return null;

	}

	hover( u, v ) {

		const t = u < 0 || v < 0 || u > 1 || v > 1 ? null : this._at( u * this.width, v * this.height );
		const id = t ? t.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// a click: a button or a row acts and answers { survey: true, op, ... }; on nothing it answers null ( the cockpit zooms )
	hit( u, v ) {

		this.model.refresh();
		const t = this._at( u * this.width, v * this.height );
		let a = null;
		try { a = t ? t.b ? this.model.act( t.b.id ) : this.pick( t.r ) : null; } catch ( e ) { this.error = e.message; }
		this.dirty = true;
		return a ? { survey: true, ...a } : null;

	}

	pick() { return null; }
	wheel() { return false; }
	key( e ) { return this.model.key( e ); }

}

// ------------------------------------------------------------------------------------------------ the scan pane

const PX0 = 22, PY0 = 66, PW = 906, PH = 650; // the plot's box
const LX = 944, LW = 570; // the contact list's column
// the plot's radial scale, 0..1 at R ( up to 2 beyond ): logarithmic, so worlds tens of M out and thousands out share the plot
const radial = ( r, R ) => Math.min( 2, Math.log1p( r / ( R / 150 ) ) / Math.log1p( 150 ) );

export class ScanPane extends HoloPane {

	constructor( model, size = [ 1536, 800 ], res ) {

		super( model, size[ 0 ], size[ 1 ], 6, res );
		const H = this.height, by = H - 70;
		this.btn( 'sweep', 22, by, 230, 54, 'SYSTEM SWEEP', { key: 'S' } );
		this.btn( 'scan', 262, by, 210, 54, 'SCAN TARGET', { key: 'SPACE', primary: true } );
		this.btn( 'plot', 482, by, 210, 54, 'PLOT COURSE', { key: '↵', primary: true } );
		this.btn( 'zout', 712, by, 62, 54, '−', { key: '-', size: 26 } );
		this.btn( 'zauto', 780, by, 82, 54, 'FIT', { key: '0' } );
		this.btn( 'zin', 868, by, 62, 54, '+', { key: '=', size: 26 } );
		FILTERS.forEach( ( f, i ) => this.btn( 'f:' + f, LX + i * 144, 70, 138, 44, FILTER_LABEL[ f ], { size: 17, key: String( i + 1 ) } ) );
		this.btn( 'pgup', LX + LW - 200, by, 96, 54, '▲ PG', { size: 17 } );
		this.btn( 'pgdn', LX + LW - 96, by, 96, 54, 'PG ▼', { size: 17 } );

	}

	// the sweep turns only while scans run ( 6 Hz repaints of a large canvas cost uploads ); idle, it rests where it stopped
	get animated() { return this.model.busy(); }

	// the plot's projection: hull metres about the system's centre, to pane px. The orbital plane is seen from 28 degrees above,
	// radii on a square-root scale so the inner worlds spread out; a body's height above the plane rises on its stem
	proj( p, R ) {

		const cx = PX0 + PW / 2, cy = PY0 + PH * 0.53, S = PW * 0.46, flat = 0.44;
		const rad = Math.hypot( p[ 0 ], p[ 2 ] );
		const k = rad > 1e-9 ? radial( rad, R ) * S / rad : 0;
		const x = p[ 0 ] * k, z = p[ 2 ] * k, hy = Math.sign( p[ 1 ] ) * S * 0.5 * radial( Math.abs( p[ 1 ] ), R );
		return { x: cx + x, y: cy + z * flat - hy, gy: cy + z * flat, depth: z / S };

	}

	body( ctx ) {

		const m = this.model, app = m.app, w = app && app.world;
		const list = m.list, sel = m.selected(), worlds = list.filter( ( e ) => e.b.repo ).length;
		const scanned = list.filter( ( e ) => e.info && e.info.fetched ).length;
		const centre = w && w.center ? w.center.kind === 'hole' ? 'black hole' : 'star' : '--';
		const throats = list.filter( ( e ) => e.cls === 'throat' ).length;
		this.field( ctx, 'SURVEY', `${ w ? w.login : '--' } system · ${ centre } · ${ worlds } worlds · ${ throats } throats`,
			rateLimited() ? [ 'API LIMITED · GRAPH ONLY', K.amber ] : [ `SURVEYED ${ scanned }/${ worlds }`, scanned === worlds && worlds ? K.green : K.accent ] );
		this.plot( ctx, list, sel );
		this.accountLine( ctx, w );
		this.contactList( ctx, sel );
		const pages = Math.max( 1, Math.ceil( m.contacts().length / PAGE ) );
		this.button( 'pgup' ).disabled = m.page <= 0;
		this.button( 'pgdn' ).disabled = m.page >= pages - 1;
		this.button( 'plot' ).disabled = ! sel || ! ( app && app.setCourse );
		this.button( 'plot' ).on = !! ( sel && app.course === sel.name );
		this.button( 'scan' ).disabled = ! sel || ! sel.b.repo;
		for ( const f of FILTERS ) this.button( 'f:' + f ).on = m.filter === f;
		this.button( 'zout' ).disabled = m.zoom <= 0;
		this.button( 'zin' ).disabled = m.zoom >= ZOOMS.length - 1;
		txt( ctx, `${ m.page + 1 }/${ pages }`, LX + LW - 214, this.height - 34, { size: 18, color: K.dim, align: 'right', f: mono } );

	}

	// the account's live record over the plot's top, under its title ( data.account, fetched on entering the system ): its repositories on record against
	// the worlds charted here, stars, forks, followers and following, its languages and its last push
	accountLine( ctx, w ) {

		if ( ! w || w.isPrologue || ! w.login ) return;
		const ac = account( w.login, { peek: true } ), d = ac.data, x = PX0 + 16;
		if ( ! d ) { txt( ctx, ac.status === 'error' ? 'ACCOUNT RECORD · no link' : ac.status === 'rate limited' ? 'ACCOUNT RECORD · API limited' : 'ACCOUNT RECORD · reading…', x, PY0 + 56, { size: 16, color: K.dim, f: mono, ls: 1 } ); return; }
		txt( ctx, `${ num( d.publicRepos ) } REPOS · ★ ${ num( d.stars ) } · ${ num( d.forks ) } FORKS · ${ num( d.followers ) } FOLLOWERS · ${ num( d.following ) } FOLLOWING`, x, PY0 + 56, { size: 17, color: K.accent, f: mono, weight: 600, max: PW - 32 } );
		const langs = d.languages.slice( 0, 4 ).map( ( [ n, c ] ) => `${ n } ${ c }` ).join( ' · ' );
		txt( ctx, [ d.lastPush ? 'last push ' + ago( d.lastPush ) : '', langs ].filter( Boolean ).join( '  ·  ' ), x, PY0 + 80, { size: 16, color: K.text, max: PW - 32 } );

	}

	plot( ctx, list, sel ) {

		const m = this.model, app = m.app, ship = app && app.ship;
		const cx = PX0 + PW / 2, cy = PY0 + PH * 0.53;
		ctx.save();
		rr( ctx, PX0, PY0, PW, PH, 10 ); ctx.clip();
		ctx.fillStyle = 'rgba(8,40,60,0.35)'; ctx.fillRect( PX0, PY0, PW, PH );

		// the frame's extent: the farthest contact ( and the craft ), divided by the zoom
		let far = 0;
		for ( const e of list ) far = Math.max( far, Math.hypot( e.pos[ 0 ], e.pos[ 2 ] ) );
		const sp = ship && ship.position ? [ ship.position.x, ship.position.y, ship.position.z ] : null;
		if ( sp ) far = Math.max( far, Math.hypot( sp[ 0 ], sp[ 2 ] ) );
		const R = Math.max( 1, far * 1.04 ) / ZOOMS[ m.zoom ];

		// range rings on the plane with their ranges, and spokes every 30 degrees
		const S = PW * 0.46, flat = 0.44;
		const rings = [];
		for ( let r = R; r > R / 160 && rings.length < 5; r /= 4 ) rings.push( Number( r.toPrecision( 1 ) ) );
		ctx.lineWidth = 1.5;
		let lastA = 0;
		for ( const r of rings.slice().reverse() ) {

			const a = S * radial( r, R );
			ctx.strokeStyle = K.grid; ctx.beginPath(); ctx.ellipse( cx, cy, a, a * flat, 0, 0, Math.PI * 2 ); ctx.stroke();
			// its range where it crosses the plot's lower right diagonal, when it stands clear of the next ring in
			if ( a > 80 && a - lastA > 70 ) { txt( ctx, num( r ) + ' M', cx + a * 0.8 + 4, cy + a * flat * 0.6 + 18, { size: 14, color: 'rgba(127,178,201,0.8)', f: mono } ); lastA = a; }

		}

		ctx.strokeStyle = K.grid;
		for ( let i = 0; i < 12; i ++ ) { const t = i / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo( cx, cy ); ctx.lineTo( cx + Math.cos( t ) * S * 2, cy + Math.sin( t ) * S * 2 * flat ); ctx.stroke(); }

		// the sensor sweep: a wedge turning on the plane, brighter while scans are queued
		const busy = m.busy();
		if ( busy ) this._ang = ( this._ang || 0 ) + ( this.t - ( this._t0 ?? this.t ) ) * 1.6;
		this._t0 = this.t;
		const ang = this._ang || 0;
		for ( let i = 0; i < 14; i ++ ) {

			const a0 = ang - i * 0.035, a1 = a0 - 0.035;
			ctx.fillStyle = `rgba(110,220,255,${ ( busy ? 0.16 : 0.08 ) * ( 1 - i / 14 ) })`;
			ctx.beginPath(); ctx.moveTo( cx, cy ); ctx.ellipse( cx, cy, S * 2, S * 2 * flat, 0, a1, a0 ); ctx.closePath(); ctx.fill();

		}

		// the centre: a star's glow, or a hole's dark disc and ring
		const hole = app && app.world && app.world.center && app.world.center.kind === 'hole';
		const g = ctx.createRadialGradient( cx, cy, 0, cx, cy, 46 );
		g.addColorStop( 0, hole ? 'rgba(0,0,0,0)' : 'rgba(255,236,190,0.95)' ); g.addColorStop( 0.25, hole ? 'rgba(255,170,80,0.0)' : 'rgba(255,200,120,0.55)' ); g.addColorStop( 1, 'rgba(255,170,80,0)' );
		ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse( cx, cy, 46, 46, 0, 0, Math.PI * 2 ); ctx.fill();
		if ( hole ) { ctx.strokeStyle = K.amber; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse( cx, cy, 22, 22 * flat + 4, 0, 0, Math.PI * 2 ); ctx.stroke(); }

		// the selected world's orbit
		if ( sel && sel.orbit ) { const a = S * radial( sel.orbit, R ); ctx.strokeStyle = 'rgba(255,193,99,0.45)'; ctx.lineWidth = 2; ctx.setLineDash( [ 8, 8 ] ); ctx.beginPath(); ctx.ellipse( cx, cy, a, a * flat, 0, 0, Math.PI * 2 ); ctx.stroke(); ctx.setLineDash( [] ); }

		// the bodies, far side first, each on a stem from the plane
		const pts = list.map( ( e ) => ( { e, p: this.proj( e.pos, R ) } ) ).sort( ( a, b ) => a.p.depth - b.p.depth );
		const labelled = new Set( list.slice( 0, 8 ) ), boxes = [];
		const free = ( x, y, w ) => { if ( boxes.some( ( b ) => x < b[ 0 ] + b[ 2 ] && b[ 0 ] < x + w && Math.abs( y - b[ 1 ] ) < 22 ) ) return false; boxes.push( [ x, y, w ] ); return true; };
		if ( sel ) { const q = this.proj( sel.pos, R ); free( q.x - 110, q.y - 44, 220 ); free( q.x - 110, q.y - 22, 220 ); }
		if ( sp ) { const q = this.proj( sp, R ); free( q.x + 22, q.y + 28, 130 ); }
		for ( const { e, p } of pts ) {

			const st = scanState( e.info )[ 0 ], worm = e.cls === 'throat';
			ctx.globalAlpha = 0.55 + 0.45 * Math.max( 0, Math.min( 1, 0.6 + p.depth ) ); // the far side dimmer
			const col = worm ? K.violet : st === 3 ? K.green : st >= 1 ? K.amber : e.cls === 'fork' ? K.text : K.accent;
			const r = ( worm ? 9 : 7 ) * ( 1 + 0.25 * p.depth );
			ctx.strokeStyle = 'rgba(140,225,255,0.4)'; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.moveTo( p.x, p.gy ); ctx.lineTo( p.x, p.y ); ctx.stroke();
			ctx.fillStyle = 'rgba(140,225,255,0.5)'; ctx.beginPath(); ctx.ellipse( p.x, p.gy, 5, 2.2, 0, 0, Math.PI * 2 ); ctx.fill();
			const inside = p.x > PX0 + 10 && p.x < PX0 + PW - 10 && p.y > PY0 + 10 && p.y < PY0 + PH - 10;
			if ( inside ) this.rows.push( { id: 'p:' + e.b.index, x: p.x - 18, y: p.y - 18, w: 36, h: 36, data: e } );
			const hov = this.hoverId === 'p:' + e.b.index;
			if ( worm ) { ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc( p.x, p.y, r, 0, Math.PI * 2 ); ctx.stroke(); ctx.beginPath(); ctx.arc( p.x, p.y, r * 0.45, 0, Math.PI * 2 ); ctx.stroke(); }
			else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc( p.x, p.y, r, 0, Math.PI * 2 ); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.beginPath(); ctx.arc( p.x - r * 0.3, p.y - r * 0.3, r * 0.35, 0, Math.PI * 2 ); ctx.fill(); }
			if ( hov ) { ctx.strokeStyle = K.bright; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc( p.x, p.y, r + 7, 0, Math.PI * 2 ); ctx.stroke(); }
			if ( e !== sel && ( hov || labelled.has( e ) && free( p.x + r + 8, p.y - 6, e.name.length * 9 + 10 ) ) ) txt( ctx, e.name, p.x + r + 8, p.y - 6, { size: 17, color: K.text, weight: 500, max: 220 } );
			ctx.globalAlpha = 1;

		}

		// the craft: a chevron along its heading on the plane, and the line to the target with its range
		if ( sp ) {

			const p = this.proj( sp, R );
			if ( sel ) {

				const q = this.proj( sel.pos, R );
				ctx.strokeStyle = K.amber; ctx.lineWidth = 2; ctx.setLineDash( [ 10, 7 ] );
				ctx.beginPath(); ctx.moveTo( p.x, p.y ); ctx.lineTo( q.x, q.y ); ctx.stroke(); ctx.setLineDash( [] );
				if ( Math.hypot( q.x - p.x, q.y - p.y ) > 120 ) txt( ctx, range( sel.dist ), ( p.x + q.x ) / 2 + 10, ( p.y + q.y ) / 2 - 8, { size: 17, color: K.amber, f: mono, weight: 600 } );
				// a target bracket
				ctx.lineWidth = 3; ctx.strokeStyle = K.amber;
				for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ - 1, 1 ], [ 1, 1 ] ] ) { ctx.beginPath(); ctx.moveTo( q.x + sx * 22, q.y + sy * 10 ); ctx.lineTo( q.x + sx * 22, q.y + sy * 22 ); ctx.lineTo( q.x + sx * 10, q.y + sy * 22 ); ctx.stroke(); }
				ctx.font = SANS( 19, 600 ); const tw = ctx.measureText( sel.name ).width + 16;
				rr( ctx, q.x - tw / 2, q.y - 58, tw, 28, 6 ); ctx.fillStyle = 'rgba(40,30,10,0.55)'; ctx.fill(); ctx.strokeStyle = K.amber; ctx.lineWidth = 1.5; ctx.stroke();
				txt( ctx, sel.name, q.x, q.y - 38, { size: 19, color: K.amber, weight: 600, align: 'center' } );

			}

			let hx = 0, hz = - 1;
			if ( ship.quaternion ) { const q = ship.quaternion; hx = - 2 * ( q.x * q.z + q.w * q.y ); hz = - ( 1 - 2 * ( q.x * q.x + q.y * q.y ) ); }
			const a = Math.atan2( hz * flat, hx );
			ctx.save(); ctx.translate( p.x, p.y ); ctx.rotate( a );
			ctx.fillStyle = K.bright; ctx.strokeStyle = K.accent; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( 18, 0 ); ctx.lineTo( - 11, 11 ); ctx.lineTo( - 5, 0 ); ctx.lineTo( - 11, - 11 ); ctx.closePath(); ctx.fill(); ctx.stroke();
			ctx.restore();
			ctx.strokeStyle = 'rgba(242,252,255,0.5)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo( p.x, p.gy ); ctx.lineTo( p.x, p.y ); ctx.stroke();
			txt( ctx, 'ASTERLINE 07', p.x + 22, p.y + 28, { size: 14, color: K.bright, f: mono, weight: 600, ls: 1 } );

		}

		ctx.restore();
		ctx.strokeStyle = K.rule; ctx.lineWidth = 1.5; rr( ctx, PX0, PY0, PW, PH, 10 ); ctx.stroke();
		txt( ctx, 'SYSTEM PLOT', PX0 + 16, PY0 + 28, { size: 16, color: K.dim, f: mono, weight: 600, ls: 2 } );
		txt( ctx, `ZOOM ×${ ZOOMS[ m.zoom ] }${ m.zoom ? '' : ' · FIT' } · LOG RANGE`, PX0 + PW - 16, PY0 + 28, { size: 15, color: K.dim, f: mono, align: 'right' } );
		if ( ! list.length ) txt( ctx, app && app.world && app.world.isPrologue ? 'sensors calibrating' : 'no contacts', cx, cy + 90, { size: 22, color: K.dim, align: 'center' } );
		// the legend
		let lx = PX0 + 16;
		for ( const [ s, c ] of [ [ 'GRAPH', K.accent ], [ 'QUEUED', K.amber ], [ 'FULL', K.green ], [ 'THROAT', K.violet ] ] ) {

			ctx.fillStyle = c; ctx.beginPath(); ctx.arc( lx + 6, PY0 + PH - 20, 6, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, s, lx + 18, PY0 + PH - 14, { size: 14, color: K.dim, f: mono } );
			lx += 112;

		}

	}

	contactList( ctx, sel ) {

		const m = this.model, list = m.contacts(), y0 = 126, RH = 46;
		txt( ctx, 'CONTACT', LX + 34, y0 + 20, { size: 14, color: K.dim, f: mono, ls: 1.5 } );
		txt( ctx, 'LANG', LX + 284, y0 + 20, { size: 14, color: K.dim, f: mono, ls: 1.5 } );
		txt( ctx, 'RANGE', LX + 470, y0 + 20, { size: 14, color: K.dim, f: mono, ls: 1.5, align: 'right' } );
		txt( ctx, 'SCAN', LX + LW - 4, y0 + 20, { size: 14, color: K.dim, f: mono, ls: 1.5, align: 'right' } );
		ctx.fillStyle = K.rule; ctx.fillRect( LX, y0 + 28, LW, 1.5 );
		list.slice( m.page * PAGE, m.page * PAGE + PAGE ).forEach( ( e, i ) => {

			const y = y0 + 34 + i * RH;
			this.row( ctx, 'b:' + e.b.index, LX, y, LW, RH - 4, e, e === sel );
			const worm = e.cls === 'throat';
			ctx.fillStyle = worm ? K.violet : e.cls === 'fork' ? K.text : K.accent;
			ctx.strokeStyle = K.violet; ctx.lineWidth = 2.5;
			ctx.beginPath(); ctx.arc( LX + 18, y + 21, worm ? 7 : 6, 0, Math.PI * 2 ); worm ? ctx.stroke() : ctx.fill();
			txt( ctx, e.name, LX + 34, y + 23, { size: 20, color: K.bright, weight: e === sel ? 700 : 600, max: 240 } );
			txt( ctx, worm ? 'WORMHOLE' : e.cls === 'fork' ? 'FORK' : 'WORLD', LX + 34, y + 39, { size: 12, color: worm ? K.violet : K.dim, f: mono, ls: 1 } );
			if ( e.info ) txt( ctx, e.info.language || '--', LX + 284, y + 28, { size: 17, color: K.text, max: 120 } );
			txt( ctx, range( e.dist ), LX + 470, y + 28, { size: 17, color: K.text, f: mono, align: 'right' } );
			const [ st, lab ] = scanState( e.info );
			txt( ctx, st < 0 ? '—' : lab, LX + LW - 4, y + 28, { size: 14, color: st === 3 ? K.green : st >= 1 ? K.amber : K.dim, f: mono, align: 'right', ls: 1 } );

		} );
		if ( ! list.length ) txt( ctx, 'no contacts under this filter', LX + LW / 2, y0 + 120, { size: 19, color: K.dim, align: 'center' } );

	}

	pick( r ) { return this.model.select( r.data ); }

	wheel( dy ) { this.model.pageBy( dy > 0 ? 1 : - 1 ); this.dirty = true; return true; }

}

// ------------------------------------------------------------------------------------------------ the target pane

export class TargetPane extends HoloPane {

	constructor( model, size = [ 768, 864 ], res ) {

		super( model, size[ 0 ], size[ 1 ], 4, res );
		const W = this.width, H = this.height;
		this.btn( 'scan', 22, H - 74, ( W - 56 ) / 2, 56, 'SCAN TARGET', { key: 'SPACE', primary: true } );
		this.btn( 'plot', 34 + ( W - 56 ) / 2, H - 74, ( W - 56 ) / 2, 56, 'PLOT COURSE', { key: '↵', primary: true } );

	}

	body( ctx ) {

		const m = this.model, app = m.app, e = m.selected(), W = this.width, H = this.height, X = 26, CW = W - 52;
		const [ st, lab ] = e ? scanState( e.info ) : [ - 1, '' ];
		this.field( ctx, 'TARGET', e ? '' : 'none', e ? [ st < 0 ? 'THROAT' : lab, st === 3 ? K.green : st >= 1 ? K.amber : st < 0 ? K.violet : K.accent ] : null );
		this.button( 'scan' ).disabled = ! e || ! e.b.repo;
		this.button( 'plot' ).disabled = ! e || ! ( app && app.setCourse );
		this.button( 'plot' ).on = !! ( e && app.course === e.name );
		if ( ! e ) {

			txt( ctx, 'NO TARGET', W / 2, 330, { size: 30, color: K.dim, align: 'center', weight: 700, f: mono, ls: 3 } );
			txt( ctx, 'pick a contact on the scan, or ▲ ▼ on the pad', W / 2, 372, { size: 19, color: K.dim, align: 'center' } );
			this.opLog( ctx, X, H - 250, CW );
			return;

		}

		const info = e.info, worm = e.cls === 'throat';
		this.chip( ctx, worm ? 'WORMHOLE' : e.cls === 'fork' ? 'FORK' : 'WORLD', X, 70, worm ? K.violet : K.accent );
		txt( ctx, e.name, X, 142, { size: 36, color: K.bright, weight: 700, max: CW } );
		let y = 172;
		if ( info && info.full ) { txt( ctx, info.full, X, y, { size: 17, color: K.link, f: mono, max: CW } ); y += 8; }
		if ( info && info.description ) y = this.wrap( ctx, info.description, X, y + 26, CW, 24, 2, 19 );
		else if ( worm ) { const a = m.anoms.find( ( q ) => q.kind === 'wormhole' && q.index === e.b.index ); txt( ctx, a ? `throat to ${ a.login } · ${ a.planets ?? '--' } worlds beyond` : 'an Einstein-Rosen throat', X, y + 26, { size: 19, color: K.text, max: CW } ); y += 26; }

		// the facts grid
		y += 24;
		const brg = m.bearing( e );
		const cells = [
			[ 'RANGE', range( e.dist ) ], [ 'BEARING', brg ? `${ brg.az >= 0 ? '+' : '' }${ brg.az.toFixed( 0 ) }° ${ brg.el >= 0 ? '+' : '' }${ brg.el.toFixed( 0 ) }°` : '--' ],
			[ 'STARS', info ? num( info.stars ) : '--' ], [ 'FORKS', info ? num( info.forks ) : '--' ],
			[ 'SIZE', info && info.sizeKB != null ? ( info.sizeKB >= 1024 ? ( info.sizeKB / 1024 ).toFixed( 1 ) + ' MB' : info.sizeKB + ' KB' ) : '--' ], [ 'BRANCHES', info ? num( info.branches ) : '--' ],
			[ 'PUSHED', info ? ago( info.pushed ) : '--' ], [ 'CREATED', info ? ago( info.created ) : '--' ],
		];
		cells.forEach( ( [ k, v ], i ) => {

			const cx = X + ( i % 2 ) * ( CW / 2 + 6 ), cy = y + Math.floor( i / 2 ) * 58, cw = CW / 2 - 6;
			rr( ctx, cx, cy, cw, 50, 8 ); ctx.fillStyle = K.box; ctx.fill();
			txt( ctx, k, cx + 12, cy + 20, { size: 13, color: K.dim, f: mono, ls: 1.5 } );
			txt( ctx, v, cx + cw - 12, cy + 38, { size: 21, color: K.bright, f: mono, weight: 600, align: 'right', max: cw - 24 } );

		} );
		y += 4 * 58 + 18;

		if ( info ) {

			// languages: a bar and a legend
			const langs = info.languages || [];
			this.section( ctx, 'LANGUAGES', X, y, CW, langs[ 0 ] && langs[ 0 ].src !== 'api' ? 'from the graph' : 'bytes' );
			y += 22;
			let bx = X;
			for ( const l of langs ) { const w = CW * l.share; ctx.fillStyle = LANG_COLOR[ l.name ] || K.dim; ctx.fillRect( bx, y, Math.max( 2, w - 2 ), 14 ); bx += w; }
			y += 38;
			let lx = X;
			for ( const l of langs.slice( 0, 3 ) ) {

				ctx.fillStyle = LANG_COLOR[ l.name ] || K.dim; ctx.beginPath(); ctx.arc( lx + 6, y - 6, 6, 0, Math.PI * 2 ); ctx.fill();
				const s = `${ l.name } ${ ( l.share * 100 ).toFixed( 0 ) }%`;
				txt( ctx, s, lx + 18, y, { size: 16, color: K.text, max: CW / 3 - 24 } );
				lx += CW / 3;

			}

			// libraries and releases
			y += 32;
			const libs = info.libs || [];
			this.section( ctx, 'LIBRARIES', X, y, CW, info.manifest || ( libs.length ? 'inferred' : '' ) );
			y += 18;
			lx = X;
			ctx.font = mono( 15, 500 );
			for ( const l of libs.slice( 0, 8 ) ) {

				const s = String( l.name || l ), w = Math.min( 220, ctx.measureText( s ).width + 20 );
				if ( lx + w > X + CW ) break;
				rr( ctx, lx, y, w, 28, 6 ); ctx.fillStyle = K.box; ctx.fill();
				txt( ctx, s, lx + 10, y + 20, { size: 15, color: K.text, f: mono, max: w - 16 } );
				lx += w + 8;

			}
			if ( ! libs.length ) txt( ctx, info.fetched ? 'no manifest found' : 'scan to read the manifest', X, y + 20, { size: 16, color: K.dim } );
			y += 54;
			const rel = info.releases;
			this.section( ctx, 'RELEASES', X, y, CW );
			txt( ctx, rel ? rel.count ? `${ rel.count }${ rel.count >= 30 ? '+' : '' } · latest ${ rel.tag || '--' } · ${ ago( rel.last ) }${ rel.cadenceDays ? ` · every ~${ Math.round( rel.cadenceDays ) }d` : '' }` : 'none published' : info.fetched ? '--' : 'scan to read releases', X, y + 30, { size: 17, color: rel && rel.count ? K.text : K.dim, max: CW } );
			y += 52;

			// the scan's stages
			this.section( ctx, 'SCAN', X, y, CW, rateLimited() ? 'API limited' : 'GitHub relay · cached' );
			y += 20;
			const sw = ( CW - 3 * 8 ) / 4;
			STAGES.forEach( ( s, i ) => {

				const sx = X + i * ( sw + 8 ), lit = st >= i, now = st === i;
				rr( ctx, sx, y, sw, 34, 7 );
				ctx.fillStyle = lit ? now && st < 3 ? 'rgba(255,193,99,0.25)' : 'rgba(102,227,154,0.2)' : 'rgba(30,104,142,0.2)'; ctx.fill();
				ctx.strokeStyle = lit ? now && st < 3 ? K.amber : K.green : K.rule; ctx.lineWidth = 1.5; ctx.stroke();
				txt( ctx, s, sx + sw / 2, y + 23, { size: 14, color: lit ? K.bright : K.dim, f: mono, weight: 600, align: 'center' } );

			} );

		} else this.opLog( ctx, X, y, CW );

	}

	// the last operations
	opLog( ctx, x, y, w ) {

		this.section( ctx, 'LOG', x, y, w );
		this.model.log.slice( 0, 5 ).forEach( ( l, i ) => txt( ctx, l.text, x, y + 32 + i * 26, { size: 17, color: COL[ l.col ] || K.text, f: mono, max: w } ) );
		if ( ! this.model.log.length ) txt( ctx, 'no operations yet', x, y + 32, { size: 17, color: K.dim } );

	}

	wrap( ctx, s, x, y, w, lh, lines, size ) {

		ctx.font = SANS( size );
		const words = String( s ).split( /\s+/ );
		let line = '', n = 0;
		for ( let i = 0; i < words.length; i ++ ) {

			const t = line ? line + ' ' + words[ i ] : words[ i ];
			if ( ctx.measureText( t ).width > w && line ) {

				if ( n === lines - 1 ) { txt( ctx, line + ' ' + words.slice( i ).join( ' ' ), x, y + n * lh, { size, color: K.text, max: w } ); return y + n * lh; }
				txt( ctx, line, x, y + n * lh, { size, color: K.text } ); n ++; line = words[ i ];

			} else line = t;

		}

		if ( line ) txt( ctx, line, x, y + n * lh, { size, color: K.text, max: w } );
		return y + n * lh;

	}

}

// ------------------------------------------------------------------------------------------------ the anomaly pane

export class AnomalyPane extends HoloPane {

	constructor( model, size = [ 768, 864 ], res ) {

		super( model, size[ 0 ], size[ 1 ], 4, res );
		const H = this.height;
		this.btn( 'aprev', 22, H - 74, 110, 56, '◀', { key: '[', size: 24 } );
		this.btn( 'anext', 140, H - 74, 110, 56, '▶', { key: ']', size: 24 } );
		this.btn( 'atarget', 262, H - 74, this.width - 284, 56, 'TARGET ANOMALY', { key: 'T', primary: true } );

	}

	body( ctx ) {

		const m = this.model, app = m.app, an = m.anoms, W = this.width, X = 22, CW = W - 44, RH = 48;
		const worms = an.filter( ( a ) => a.kind === 'wormhole' ).length;
		this.field( ctx, 'ANOMALIES', 'gravitational', [ `${ worms } THROAT${ worms === 1 ? '' : 'S' } · ${ an.length - worms } HOLES`, K.violet ] );
		const target = app && ( app.course || app.courseSystem );
		const pages = Math.max( 1, Math.ceil( an.length / APAGE ) );
		m.apage = Math.min( m.apage, pages - 1 );
		an.slice( m.apage * APAGE, m.apage * APAGE + APAGE ).forEach( ( a, k ) => {

			const i = m.apage * APAGE + k, y = 72 + k * RH, hole = a.kind === 'hole';
			this.row( ctx, 'a:' + i, X, y, CW, RH - 4, i, i === m.acursor );
			const r = 5 + 8 * Math.min( 1, a.size || 0 );
			ctx.fillStyle = hole ? '#000' : 'rgba(201,162,255,0.35)'; ctx.strokeStyle = hole ? K.amber : K.violet; ctx.lineWidth = 2.5;
			ctx.beginPath(); ctx.arc( X + 26, y + 22, r, 0, Math.PI * 2 ); ctx.fill(); ctx.stroke();
			txt( ctx, a.name, X + 52, y + 21, { size: 20, color: ( target === a.name || target === a.login ) && i !== m.acursor ? K.amber : K.bright, weight: 600, max: CW - 170 } );
			txt( ctx, hole ? `${ a.here ? 'HERE · ' : a.home ? 'HOME · ' : '' }${ a.planets ?? '--' } worlds` : `throat · ${ range( a.distanceM ) }`, X + 52, y + 39, { size: 14, color: K.dim, f: mono } );
			txt( ctx, hole ? 'HOLE' : 'THROAT', X + CW - 12, y + 29, { size: 14, color: hole ? K.amber : K.violet, f: mono, align: 'right', ls: 1.5, weight: 600 } );

		} );

		if ( ! an.length ) txt( ctx, 'none in range', W / 2, 300, { size: 22, color: K.dim, align: 'center' } );
		const y = 72 + APAGE * RH + 26, a = an[ m.acursor ];
		this.section( ctx, 'CURSOR', X, y, CW, `${ an.length ? m.acursor + 1 : 0 }/${ an.length }` );
		if ( a ) {

			const can = a.kind === 'hole' && app && app.anomalies && app.anomalies.canJump ? app.anomalies.canJump( a.login ) : null;
			txt( ctx, a.kind === 'hole' ? a.here ? 'The ship is in this system.' : `Galaxy course to ${ a.login }${ can === false ? ' · out of jump range' : '' }` : `Wormhole course · ${ range( a.distanceM ) }`, X, y + 32, { size: 18, color: K.text, max: CW } );

		}
		this.button( 'atarget' ).disabled = ! a || ( a.kind === 'hole' && a.here );

	}

	pick( r ) { return this.model.anomPick( r.data ); }

	wheel( dy ) { this.model.anomStep( dy > 0 ? 1 : - 1 ); this.dirty = true; return true; }

}
