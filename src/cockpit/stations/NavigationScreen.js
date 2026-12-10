// NAVIGATION: the navigator's holographic station ( crew desk, port aft ). Two projected panes and a control pad of light on the desk:
//
//   route  ( straight ahead, wide )  the galaxy route as a chart ( App.setCourseSystem: the wormhole route hop by hop, the hop the ship
//                                     is on, whether the next throat can be jumped now ), the in-system course with a bearing rose
//                                     ( the helm's own readout: range, bearing, closing ), and what the autopilot is doing
//   log    ( to the left, toed in )   the mission log, every system the ship has been to ( kept across visits ); a row plots a course
//   pad    ( on the desk )            a helm-style navigation pad: JUMP, HOME, CLEAR, a cursor cross ( up / down walk the log, left /
//                                     right walk the in-system targets ), PLOT ( a galaxy course to the log's cursor ), LAY IN ( an
//                                     in-system course to the picked target ), PAGE
//
// Seated here the real keyboard works too: H home, J jump, Backspace / Delete clear, Up / Down the log cursor, Enter plot, Left / Right
// the target, Space lay in, PageUp / PageDown or [ ] page.
//
// Crew desk contract v1 ( src/cockpit/Stations.js reads config; src/cockpit/stations/index.js builds the station ): the panes are drawn
// as holograms ( additive: anything not painted is see-through ), so every painter lays faint tinted fields under bright lines and
// lettering, never an opaque background. A pane repaints at a few hertz only while the station is active, and at once on input.

import { Screen, font as mono, fit } from '../screens/theme.js';
import { missionLog } from './data.js';

// degrees and metres about the seated eye and the operator's facing ( yaw + toward the operator's right; at nav the left is the aisle )
export const config = {
	panes: [
		// the route chart fills the view ahead ( it spans about +-39 degrees ), its bottom edge clear of the projector rail in the seated view
		{ id: 'route', canvas: [ 1536, 864 ], w: 1.6, yaw: 0, elev: - 0.5, dist: 1.0 },
		// the log to the left, clear of the route pane's edge, turned to face the eye
		{ id: 'log', canvas: [ 768, 960 ], w: 0.7, yaw: - 64, elev: - 2, dist: 0.9 },
	],
	pad: { canvas: [ 1120, 440 ], w: 0.5, reach: 0.74, x: 0, yaw: 0 },
};

const PANE = Object.fromEntries( config.panes.map( ( p ) => [ p.id, p ] ) );

// the hologram palette ( the holo browser's ): glowing lines and lettering over faint tinted fields
export const HK = {
	field: 'rgba(14,58,84,0.40)', chrome: 'rgba(24,86,120,0.60)', box: 'rgba(40,120,160,0.28)', boxHi: 'rgba(60,160,210,0.45)',
	sel: 'rgba(70,170,220,0.38)', rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.65)', grid: 'rgba(90,180,230,0.12)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', accent: '#8ff0ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', violet: '#c9a2ff',
};
const SANS = ( size, w = 400 ) => `${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;

export const num = ( n ) => n == null || ! Number.isFinite( n ) ? '--' : Math.abs( n ) >= 1e4 ? ( n / 1e3 ).toFixed( Math.abs( n ) >= 1e5 ? 0 : 1 ) + 'k' : String( Math.round( n ) );
export const ago = ( t, now = Date.now() ) => {

	if ( ! t ) return '--';
	const s = Math.max( 0, ( now - t ) / 1000 );
	return s < 90 ? Math.round( s ) + 's' : s < 5400 ? Math.round( s / 60 ) + 'm' : s < 172800 ? Math.round( s / 3600 ) + 'h' : s < 5184000 ? Math.round( s / 86400 ) + 'd' : s < 63072000 ? Math.round( s / 2628000 ) + 'mo' : ( s / 31536000 ).toFixed( 1 ) + 'y';

};

const LOG_ROWS = 11;
const TARGET_KINDS = new Set( [ 'planet', 'fork', 'wormhole' ] );

// the real keys a seated navigator uses, to the pad's actions
export const KEYMAP = {
	KeyH: 'home', KeyJ: 'jump', Backspace: 'clear', Delete: 'clear', ArrowUp: 'up', ArrowDown: 'down', Enter: 'plot', NumpadEnter: 'plot',
	ArrowLeft: 'left', ArrowRight: 'right', Space: 'layin', PageUp: 'pgup', PageDown: 'pgdn', BracketLeft: 'pgup', BracketRight: 'pgdn',
};

// ---------------------------------------------------------------------------------------------------- drawing helpers

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

function txt( ctx, s, x, y, { size = 20, color = HK.text, weight = 400, align = 'left', mono: m = false, ls = 0, base = 'alphabetic', max = 0 } = {} ) {

	ctx.font = m ? mono( size, weight ) : SANS( size, weight );
	ctx.fillStyle = color;
	ctx.textAlign = align;
	ctx.textBaseline = base;
	if ( 'letterSpacing' in ctx ) ctx.letterSpacing = ls + 'px';
	ctx.fillText( max ? fit( ctx, String( s ), max ) : String( s ), x, y );
	if ( 'letterSpacing' in ctx ) ctx.letterSpacing = '0px';
	ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

}

// words into at most n lines of width w ( the last one cut with an ellipsis by txt's fit )
function wrap( ctx, s, w, f, n ) {

	ctx.font = f;
	const words = String( s ).split( /\s+/ ), out = [];
	let line = '';
	for ( let i = 0; i < words.length; i ++ ) {

		const t = line ? line + ' ' + words[ i ] : words[ i ];
		if ( ! line || ctx.measureText( t ).width <= w ) { line = t; continue; }
		out.push( line );
		if ( out.length === n - 1 ) { line = words.slice( i ).join( ' ' ); break; }
		line = words[ i ];

	}

	if ( line ) out.push( line );
	return out;

}

// a soft glowing dot ( the chart's systems )
function glow( ctx, x, y, r, col, k = 1 ) {

	const g = ctx.createRadialGradient( x, y, 0, x, y, r * 3.2 );
	g.addColorStop( 0, col ); g.addColorStop( 0.3, col.replace( /[\d.]+\)$/, ( 0.35 * k ).toFixed( 2 ) + ')' ) ); g.addColorStop( 1, 'rgba(0,0,0,0)' );
	ctx.fillStyle = g;
	ctx.beginPath(); ctx.arc( x, y, r * 3.2, 0, Math.PI * 2 ); ctx.fill();
	ctx.fillStyle = col;
	ctx.beginPath(); ctx.arc( x, y, r, 0, Math.PI * 2 ); ctx.fill();

}

const RGBA = { amber: 'rgba(255,193,99,1)', green: 'rgba(102,227,154,1)', violet: 'rgba(201,162,255,1)', cyan: 'rgba(143,240,255,1)' };

// ---------------------------------------------------------------------------------------------------- a pane

class HoloPane extends Screen {

	constructor( station, id, w, h, res ) {

		super( w, h, res );
		this.station = station;
		this.id = id;
		this.hits = []; // clickable regions painted this frame: { id, x, y, w, h, data }
		this.hoverId = null;

	}

	area( id, x, y, w, h, data ) { this.hits.push( { id, x, y, w, h, data } ); }

	_at( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( let i = this.hits.length - 1; i >= 0; i -- ) { const r = this.hits[ i ]; if ( x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h ) return r; }
		return null;

	}

	hover( u, v ) {

		const r = u < 0 || v < 0 || u > 1 || v > 1 ? null : this._at( u, v );
		const id = r && ! r.data?.disabled ? r.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	hit( u, v ) {

		const r = this._at( u, v );
		if ( ! r || r.data?.disabled ) return null; // a click on nothing in particular zooms onto the pane ( the cockpit does that )
		return this.station.act( r.id, r.data );

	}

	wheel() {}
	key( e ) { return this.station.key( e ); }
	update() {}

	paint( ctx ) {

		this.hits.length = 0;
		try { this.body( ctx ); } catch ( e ) { this.station.error = e.message; }
		if ( this.station.error ) txt( ctx, 'fault: ' + this.station.error, this.width - 20, this.height - 12, { size: 14, color: HK.red, align: 'right', mono: true, max: this.width - 40 } );

	}

	// the pane's field and frame: a faint tinted sheet, a bright rim, corner ticks, a header strip with the title
	sheet( ctx, title, sub, chip ) {

		const W = this.width, H = this.height;
		ctx.fillStyle = HK.field;
		rr( ctx, 4, 4, W - 8, H - 8, 18 ); ctx.fill();
		ctx.strokeStyle = HK.ruleHi; ctx.lineWidth = 2.5; ctx.stroke();
		// corner brackets
		ctx.strokeStyle = HK.accent; ctx.lineWidth = 4;
		for ( const [ x, y, dx, dy ] of [ [ 14, 14, 1, 1 ], [ W - 14, 14, - 1, 1 ], [ 14, H - 14, 1, - 1 ], [ W - 14, H - 14, - 1, - 1 ] ] ) {

			ctx.beginPath(); ctx.moveTo( x, y + dy * 34 ); ctx.lineTo( x, y ); ctx.lineTo( x + dx * 34, y ); ctx.stroke();

		}

		ctx.fillStyle = HK.chrome;
		rr( ctx, 4, 4, W - 8, 66, 18 ); ctx.fill();
		ctx.fillRect( 4, 40, W - 8, 30 );
		ctx.fillStyle = HK.ruleHi; ctx.fillRect( 4, 70, W - 8, 2 );
		txt( ctx, title, 34, 48, { size: 26, color: HK.accent, weight: 600, ls: 4, mono: true } );
		ctx.font = mono( 26, 600 );
		const tw = ctx.measureText( title ).width + 4 * title.length + 30;
		let right = W - 30;
		if ( chip ) {

			ctx.font = mono( 17, 600 );
			const cw = ctx.measureText( chip[ 0 ] ).width + 1.5 * chip[ 0 ].length + 40;
			ctx.fillStyle = 'rgba(20,60,80,0.55)'; rr( ctx, W - 30 - cw, 20, cw, 34, 17 ); ctx.fill();
			ctx.strokeStyle = chip[ 1 ]; ctx.lineWidth = 2; ctx.stroke();
			ctx.fillStyle = chip[ 1 ]; ctx.beginPath(); ctx.arc( W - 30 - cw + 18, 37, 5, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, chip[ 0 ], W - 30 - cw + 30, 43, { size: 17, color: chip[ 1 ], weight: 600, mono: true, ls: 1.5 } );
			right = W - 30 - cw - 20;

		}

		if ( sub ) txt( ctx, sub, 34 + tw, 46, { size: 22, color: HK.text, max: Math.max( 40, right - 34 - tw ) } );

	}

	// a section label: small caps with a rule running to the right
	label( ctx, s, x, y, w, right ) {

		txt( ctx, s, x, y, { size: 15, color: HK.dim, weight: 600, mono: true, ls: 3 } );
		ctx.font = mono( 15, 600 );
		const lw = ctx.measureText( s ).width + 3 * s.length + 14;
		let rw = 0;
		if ( right ) { ctx.font = SANS( 18 ); rw = ctx.measureText( right ).width + 16; txt( ctx, right, x + w, y, { size: 18, color: HK.text, align: 'right' } ); }
		ctx.fillStyle = HK.rule; ctx.fillRect( x + lw, y - 6, Math.max( 0, w - lw - rw ), 1.5 );

	}

	// a holo button ( also a hit area ): rounded field, rim, centred legend
	button( ctx, id, x, y, w, h, label, { disabled = false, primary = false, on = false, size = 20 } = {} ) {

		const hov = this.hoverId === id && ! disabled;
		ctx.fillStyle = disabled ? 'rgba(30,80,110,0.12)' : on ? HK.sel : hov ? HK.boxHi : HK.box;
		rr( ctx, x, y, w, h, 10 ); ctx.fill();
		ctx.strokeStyle = disabled ? HK.rule : primary ? HK.amber : hov ? HK.bright : HK.ruleHi; ctx.lineWidth = 2; ctx.stroke();
		txt( ctx, label, x + w / 2, y + h / 2 + 1, { size, color: disabled ? HK.dim : primary ? HK.amber : hov ? HK.bright : HK.text, weight: 600, align: 'center', base: 'middle', mono: true, ls: 1.5, max: w - 12 } );
		this.area( id, x, y, w, h, { disabled } );

	}

}

// ---------------------------------------------------------------------------------------------------- the route chart

class RoutePane extends HoloPane {

	body( ctx ) {

		const st = this.station, m = st.model(), W = this.width, H = this.height;
		this.sheet( ctx, 'NAVIGATION', `course & route · ${ m.here || '--' }`, m.mode );

		// ---- left column: the in-system course
		const LX = 40, LW = 470;
		this.label( ctx, 'IN-SYSTEM COURSE', LX, 112, LW );
		txt( ctx, m.course || 'none laid in', LX, 160, { size: 38, weight: 600, color: m.course ? HK.bright : HK.dim, max: LW } );
		txt( ctx, m.course ? m.courseKind : 'pick a target with ◀ ▶, LAY IN with space', LX, 192, { size: 19, color: HK.dim, max: LW } );

		// the bearing rose: the ship's nose up, the course's bearing as a needle
		const cx = LX + 150, cy = 350, R = 118;
		ctx.strokeStyle = HK.rule; ctx.lineWidth = 2;
		ctx.beginPath(); ctx.arc( cx, cy, R, 0, Math.PI * 2 ); ctx.stroke();
		ctx.beginPath(); ctx.arc( cx, cy, R * 0.62, 0, Math.PI * 2 ); ctx.stroke();
		ctx.fillStyle = 'rgba(40,120,160,0.16)'; ctx.beginPath(); ctx.arc( cx, cy, R, 0, Math.PI * 2 ); ctx.fill();
		for ( let d = 0; d < 360; d += 10 ) {

			const a = d * Math.PI / 180, big = d % 30 === 0;
			ctx.strokeStyle = big ? HK.ruleHi : HK.rule; ctx.lineWidth = big ? 2.5 : 1.5;
			ctx.beginPath(); ctx.moveTo( cx + Math.sin( a ) * ( R - ( big ? 16 : 9 ) ), cy - Math.cos( a ) * ( R - ( big ? 16 : 9 ) ) ); ctx.lineTo( cx + Math.sin( a ) * R, cy - Math.cos( a ) * R ); ctx.stroke();

		}

		for ( const [ s, d ] of [ [ 'FWD', 0 ], [ 'R90', 90 ], [ 'AFT', 180 ], [ 'L90', 270 ] ] ) {

			const a = d * Math.PI / 180;
			txt( ctx, s, cx + Math.sin( a ) * ( R + 24 ), cy - Math.cos( a ) * ( R + 24 ) + 1, { size: 14, color: HK.dim, align: 'center', base: 'middle', mono: true } );

		}

		// the ship at the centre
		ctx.fillStyle = HK.accent;
		ctx.beginPath(); ctx.moveTo( cx, cy - 14 ); ctx.lineTo( cx + 9, cy + 10 ); ctx.lineTo( cx, cy + 5 ); ctx.lineTo( cx - 9, cy + 10 ); ctx.closePath(); ctx.fill();
		if ( m.course && Number.isFinite( m.bearing ) ) {

			const a = m.bearing * Math.PI / 180, ok = Math.abs( m.bearing ) < 5;
			const col = ok ? HK.green : HK.amber;
			ctx.strokeStyle = col; ctx.lineWidth = 4;
			ctx.beginPath(); ctx.moveTo( cx + Math.sin( a ) * 22, cy - Math.cos( a ) * 22 ); ctx.lineTo( cx + Math.sin( a ) * ( R - 22 ), cy - Math.cos( a ) * ( R - 22 ) ); ctx.stroke();
			glow( ctx, cx + Math.sin( a ) * ( R - 22 ), cy - Math.cos( a ) * ( R - 22 ), 7, ok ? RGBA.green : RGBA.amber );

		}

		// the readouts beside the rose
		const RX = cx + R + 50;
		const read = ( lab, val, y, col = HK.bright ) => {

			txt( ctx, lab, RX, y, { size: 14, color: HK.dim, weight: 600, mono: true, ls: 2 } );
			txt( ctx, val, RX, y + 34, { size: 30, color: col, weight: 600, mono: true, max: W * 0.33 - RX } );

		};
		read( 'RANGE', m.course && Number.isFinite( m.range ) ? m.range.toFixed( 1 ) + ' M' : '--', 262 );
		read( 'BEARING', m.course && Number.isFinite( m.bearing ) ? ( m.bearing > 0 ? 'R' : m.bearing < 0 ? 'L' : '' ) + Math.abs( Math.round( m.bearing ) ) + '°' : '--', 330, m.course && Math.abs( m.bearing ) < 5 ? HK.green : HK.bright );
		read( 'CLOSING', m.course && Number.isFinite( m.closing ) ? m.closing.toFixed( 3 ) + 'c' : '--', 398 );

		// the picked in-system target ( left / right on the pad ) when it is not yet the course
		const tgt = st.target();
		const ty = 528;
		this.label( ctx, 'TARGET', LX, ty, LW, m.targets ? `${ st.targetIdx + 1 } / ${ m.targets }` : '' );
		this.button( ctx, 'left', LX, ty + 18, 58, 58, '◀', { disabled: ! m.targets, size: 22 } );
		ctx.fillStyle = HK.box; rr( ctx, LX + 70, ty + 18, LW - 262, 58, 10 ); ctx.fill();
		ctx.strokeStyle = HK.rule; ctx.lineWidth = 1.5; ctx.stroke();
		txt( ctx, tgt ? tgt.name : 'no targets here', LX + 88, ty + 48, { size: 24, weight: 600, color: tgt ? ( tgt.name === m.course ? HK.green : HK.bright ) : HK.dim, base: 'middle', max: LW - 298 } );
		this.button( ctx, 'right', LX + LW - 182, ty + 18, 58, 58, '▶', { disabled: ! m.targets, size: 22 } );
		this.button( ctx, 'layin', LX + LW - 112, ty + 18, 112, 58, 'LAY IN', { disabled: ! tgt || tgt.name === m.course, size: 17 } );

		// the autopilot
		const ay = 658;
		this.label( ctx, 'AUTOPILOT', LX, ay, LW );
		const lines = wrap( ctx, m.autoLine, LW, SANS( 21, 600 ), 2 );
		lines.forEach( ( l, i ) => txt( ctx, l, LX, ay + 36 + i * 27, { size: 21, weight: 600, color: m.auto ? HK.green : HK.text, max: LW } ) );
		if ( m.orbitLine && lines.length < 2 ) txt( ctx, m.orbitLine, LX, ay + 66, { size: 19, color: HK.amber, max: LW } );

		// the divider
		ctx.fillStyle = HK.rule; ctx.fillRect( 556, 96, 1.5, H - 190 );

		// ---- right: the galaxy route chart
		this.chart( ctx, m, 590, 96, W - 590 - 36, H - 190 );

		// ---- the footer: the buttons and the keys
		const fy = H - 78;
		ctx.fillStyle = HK.rule; ctx.fillRect( 20, fy - 12, W - 40, 1.5 );
		this.button( ctx, 'home', 40, fy, 150, 50, 'HOME', { disabled: ! m.canHome } );
		this.button( ctx, 'jump', 206, fy, 170, 50, 'JUMP', { disabled: ! m.canJump, primary: m.canJump } );
		this.button( ctx, 'clear', 392, fy, 150, 50, 'CLEAR', { disabled: ! m.canClear } );
		txt( ctx, 'H home · J jump · ⌫ clear · ↑↓ log · ⏎ plot · ◀▶ target · space lay in', W - 40, fy + 31, { size: 17, color: HK.dim, align: 'right', mono: true, max: W - 620 } );

	}

	chart( ctx, m, x, y, w, h ) {

		const st = this.station;
		this.label( ctx, 'GALAXY ROUTE', x, y + 16, w, m.dest ? ( m.direct ? 'direct jump' : `${ m.route.length - 1 } hop${ m.route.length === 2 ? '' : 's' } by wormhole` ) : '' );

		// the chart's field: a faint grid
		const gx = x, gy = y + 40, gw = w, gh = h - 190;
		ctx.fillStyle = 'rgba(30,100,140,0.12)'; rr( ctx, gx, gy, gw, gh, 12 ); ctx.fill();
		ctx.strokeStyle = HK.grid; ctx.lineWidth = 1;
		for ( let i = 1; i < 12; i ++ ) { ctx.beginPath(); ctx.moveTo( gx + gw * i / 12, gy + 6 ); ctx.lineTo( gx + gw * i / 12, gy + gh - 6 ); ctx.stroke(); }
		for ( let i = 1; i < 6; i ++ ) { ctx.beginPath(); ctx.moveTo( gx + 6, gy + gh * i / 6 ); ctx.lineTo( gx + gw - 6, gy + gh * i / 6 ); ctx.stroke(); }
		ctx.strokeStyle = HK.rule; ctx.lineWidth = 1.5; rr( ctx, gx, gy, gw, gh, 12 ); ctx.stroke();

		if ( ! m.dest ) {

			// no course: the home system and a ghost chain
			txt( ctx, 'no galaxy course', gx + gw / 2, gy + gh / 2 - 26, { size: 34, weight: 600, color: HK.dim, align: 'center' } );
			txt( ctx, 'plot one from the mission log ( ↑↓ then ⏎ ), a hole on SURVEY, or HOME', gx + gw / 2, gy + gh / 2 + 16, { size: 20, color: HK.dim, align: 'center', max: gw - 40 } );
			ctx.setLineDash( [ 6, 10 ] ); ctx.strokeStyle = HK.rule; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( gx + 80, gy + gh - 70 ); ctx.lineTo( gx + gw - 80, gy + gh - 70 ); ctx.stroke(); ctx.setLineDash( [] );
			glow( ctx, gx + 80, gy + gh - 70, 9, RGBA.amber );
			txt( ctx, m.here || '--', gx + 80, gy + gh - 34, { size: 20, color: HK.amber, weight: 600, align: 'center', max: 200 } );

		} else {

			// the chain: at most 8 nodes ( the first six, an ellipsis, the destination ), along a gentle arc
			const r = m.route, n = Math.min( r.length, 8 ), cut = r.length > n;
			const nodes = [];
			for ( let i = 0; i < n; i ++ ) {

				const k = i === n - 1 ? r.length - 1 : i, ell = cut && i === n - 2;
				const t = n === 1 ? 0.5 : i / ( n - 1 );
				nodes.push( { k, ell, name: ell ? `+${ r.length - n + 1 } more` : r[ k ], x: gx + 70 + ( gw - 140 ) * t, y: gy + gh * 0.56 - Math.sin( t * Math.PI ) * gh * 0.22 } );

			}

			// the links: the leg to the next hop marches, the rest are dashed
			for ( let i = 0; i < nodes.length - 1; i ++ ) {

				const a = nodes[ i ], b = nodes[ i + 1 ], leg = i === 0;
				ctx.strokeStyle = leg ? ( m.canJump ? HK.green : HK.accent ) : 'rgba(201,162,255,0.55)';
				ctx.lineWidth = leg ? 4 : 2.5;
				ctx.setLineDash( leg ? [ 14, 10 ] : [ 6, 9 ] );
				ctx.lineDashOffset = leg ? - st.t * 40 : 0;
				ctx.beginPath(); ctx.moveTo( a.x, a.y ); ctx.lineTo( b.x, b.y ); ctx.stroke();

			}

			ctx.setLineDash( [] ); ctx.lineDashOffset = 0;
			const crowded = ( gw - 140 ) / Math.max( 1, n - 1 ) < 190;
			nodes.forEach( ( p, i ) => {

				const here = p.k === 0, last = p.k === r.length - 1, next = p.k === 1 && ! p.ell;
				if ( p.ell ) { for ( let j = - 1; j <= 1; j ++ ) glow( ctx, p.x + j * 12, p.y, 3, RGBA.violet, 0.6 ); }
				else glow( ctx, p.x, p.y, here || last ? 11 : 8, here ? RGBA.amber : last ? RGBA.green : RGBA.violet );
				if ( next ) {

					const pulse = 0.5 + 0.5 * Math.sin( st.t * 4 );
					ctx.strokeStyle = m.canJump ? `rgba(102,227,154,${ 0.4 + 0.5 * pulse })` : `rgba(143,240,255,${ 0.3 + 0.4 * pulse })`;
					ctx.lineWidth = 3; ctx.beginPath(); ctx.arc( p.x, p.y, 20 + 6 * pulse, 0, Math.PI * 2 ); ctx.stroke();

				}

				const below = ! crowded || i % 2 === 0, ly = below ? p.y + 50 : p.y - 36;
				const span = crowded ? 300 : ( gw - 140 ) / Math.max( 1, n - 1 ) - 16;
				txt( ctx, p.name, p.x, ly, { size: here || last || next ? 22 : 19, weight: here || last || next ? 600 : 400, color: p.ell ? HK.dim : here ? HK.amber : last ? HK.green : HK.text, align: 'center', max: Math.max( 120, span ) } );
				if ( here || last || next ) txt( ctx, here ? 'HERE' : last ? 'DEST' : 'NEXT', p.x, below ? ly + 24 : ly - 26, { size: 13, color: HK.dim, weight: 600, align: 'center', mono: true, ls: 2 } );

			} );

		}

		// the three tiles under the chart
		const ty = gy + gh + 22, tw = ( w - 32 ) / 3, th = 116;
		const tile = ( i, lab, val, col, sub ) => {

			const tx = x + i * ( tw + 16 );
			ctx.fillStyle = HK.box; rr( ctx, tx, ty, tw, th, 12 ); ctx.fill();
			ctx.strokeStyle = HK.rule; ctx.lineWidth = 1.5; ctx.stroke();
			txt( ctx, lab, tx + 20, ty + 30, { size: 14, color: HK.dim, weight: 600, mono: true, ls: 2 } );
			txt( ctx, val, tx + 20, ty + 72, { size: 30, color: col, weight: 600, max: tw - 40 } );
			if ( sub ) txt( ctx, sub, tx + 20, ty + 100, { size: 17, color: HK.dim, max: tw - 40 } );

		};
		tile( 0, 'DESTINATION', m.dest || '--', m.dest ? HK.green : HK.dim, m.dest ? ( m.direct ? 'one direct jump' : 'by wormhole' ) : 'none plotted' );
		tile( 1, 'NEXT HOP', m.hop || '--', m.hop ? HK.bright : HK.dim, m.loading ? 'charting the route…' : m.hop ? `${ Math.max( 0, m.route.length - 1 ) } to go` : '' );
		tile( 2, 'JUMP', m.dest ? ( m.canJump ? 'READY' : m.transit ? 'IN TRANSIT' : 'HOLD' ) : '--', m.canJump ? HK.green : m.transit ? HK.violet : HK.dim, m.dest ? ( m.canJump ? 'J or JUMP takes the hop' : 'fly into its throat, or wait' ) : '' );

	}

}

// ---------------------------------------------------------------------------------------------------- the mission log

class LogPane extends HoloPane {

	body( ctx ) {

		const st = this.station, m = st.model(), W = this.width, H = this.height, log = m.log;
		this.sheet( ctx, 'MISSION LOG', '', [ `${ log.length } SYSTEM${ log.length === 1 ? '' : 'S' }`, HK.accent ] );
		const X = 30, RW = W - 60, Y0 = 130, RH = 66;
		txt( ctx, 'SYSTEM', X + 46, 110, { size: 14, color: HK.dim, weight: 600, mono: true, ls: 2 } );
		txt( ctx, 'LAST', X + RW - 14, 110, { size: 14, color: HK.dim, weight: 600, mono: true, ls: 2, align: 'right' } );
		const pages = Math.max( 1, Math.ceil( log.length / LOG_ROWS ) );
		const page = st.logPage();
		log.slice( page * LOG_ROWS, page * LOG_ROWS + LOG_ROWS ).forEach( ( e, j ) => {

			const i = page * LOG_ROWS + j, y = Y0 + j * RH, here = e.login === m.here, dest = e.login === m.dest, cur = i === st.cursor;
			const id = 'log:' + i, hov = this.hoverId === id;
			if ( cur || hov || dest ) { ctx.fillStyle = cur ? HK.sel : hov ? HK.box : 'rgba(80,200,140,0.12)'; rr( ctx, X, y + 3, RW, RH - 6, 10 ); ctx.fill(); }
			if ( cur ) { ctx.strokeStyle = HK.ruleHi; ctx.lineWidth = 2; rr( ctx, X, y + 3, RW, RH - 6, 10 ); ctx.stroke(); ctx.fillStyle = HK.accent; ctx.fillRect( X, y + 12, 4, RH - 24 ); }
			else { ctx.fillStyle = HK.grid; ctx.fillRect( X + 12, y + RH - 1, RW - 24, 1 ); }
			this.area( id, X, y, RW, RH, { e, i } );
			// the system's mark: a star, or a black hole's ring
			if ( e.kind === 'hole' ) { ctx.strokeStyle = HK.amber; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc( X + 24, y + RH / 2, 8, 0, Math.PI * 2 ); ctx.stroke(); }
			else glow( ctx, X + 24, y + RH / 2, 6, here ? RGBA.amber : RGBA.cyan, 0.8 );
			txt( ctx, e.login, X + 46, y + 30, { size: 24, weight: 600, color: here ? HK.amber : dest ? HK.green : HK.bright, max: RW - 200 } );
			txt( ctx, `${ e.kind === 'hole' ? 'black hole' : e.kind === 'star' ? 'star' : 'system' } · ${ num( e.worlds ) } worlds · ${ num( e.visits ) } visit${ e.visits === 1 ? '' : 's' }`, X + 46, y + 54, { size: 17, color: HK.dim, max: RW - 200 } );
			txt( ctx, here ? 'HERE' : dest ? 'COURSE' : ago( e.at ), X + RW - 14, y + 40, { size: here || dest ? 15 : 18, color: here ? HK.amber : dest ? HK.green : HK.text, align: 'right', mono: here || dest, weight: here || dest ? 600 : 400, ls: here || dest ? 2 : 0 } );

		} );

		if ( ! log.length ) txt( ctx, 'the log opens with the first system', W / 2, H / 2, { size: 22, color: HK.dim, align: 'center' } );

		// the footer: plot, the page
		const fy = H - 92;
		ctx.fillStyle = HK.rule; ctx.fillRect( 20, fy - 12, W - 40, 1.5 );
		const sel = log[ st.cursor ];
		this.button( ctx, 'plot', X, fy, 280, 56, sel && sel.login !== m.here ? 'PLOT ⏎' : 'PLOT', { disabled: ! sel || sel.login === m.here, size: 20 } );
		this.button( ctx, 'pgup', W - 30 - 190, fy, 56, 56, '◀', { disabled: page <= 0, size: 20 } );
		txt( ctx, `${ page + 1 }/${ pages }`, W - 30 - 100, fy + 29, { size: 20, color: HK.text, align: 'center', base: 'middle', mono: true } );
		this.button( ctx, 'pgdn', W - 30 - 56, fy, 56, 56, '▶', { disabled: page >= pages - 1, size: 20 } );

	}

	wheel( dy ) { if ( dy ) this.station.act( dy > 0 ? 'down' : 'up' ); }

}

// ---------------------------------------------------------------------------------------------------- the pad on the desk

// the pad's keys: id, label, the real key it answers to ( lit by it ), x, y, w, h ( canvas px ), shape
const PAD_KEYS = [
	{ id: 'jump', label: 'JUMP', sub: 'J', code: 'KeyJ', x: 40, y: 92, w: 300, h: 150, big: true },
	{ id: 'home', label: 'HOME', sub: 'H', code: 'KeyH', x: 40, y: 260, w: 142, h: 110 },
	{ id: 'clear', label: 'CLEAR', sub: '⌫', code: 'Backspace', x: 198, y: 260, w: 142, h: 110 },
	{ id: 'up', label: '▲', code: 'ArrowUp', x: 482, y: 70, w: 110, h: 92, round: true },
	{ id: 'left', label: '◀', code: 'ArrowLeft', x: 368, y: 176, w: 110, h: 92, round: true },
	{ id: 'plot', label: 'PLOT', sub: '⏎', code: 'Enter', x: 488, y: 172, w: 98, h: 100, ring: true },
	{ id: 'right', label: '▶', code: 'ArrowRight', x: 596, y: 176, w: 110, h: 92, round: true },
	{ id: 'down', label: '▼', code: 'ArrowDown', x: 482, y: 282, w: 110, h: 92, round: true },
	{ id: 'layin', label: 'LAY IN', sub: 'space', code: 'Space', x: 750, y: 92, w: 330, h: 120 },
	{ id: 'pgup', label: 'PAGE ◀', sub: '[', code: 'BracketLeft', x: 750, y: 230, w: 157, h: 140 },
	{ id: 'pgdn', label: 'PAGE ▶', sub: ']', code: 'BracketRight', x: 923, y: 230, w: 157, h: 140 },
];
export const PAD_IDS = PAD_KEYS.map( ( k ) => k.id );

class PadScreen extends Screen {

	constructor( station, res ) {

		super( ...config.pad.canvas, res );
		this.station = station;
		this.keys = PAD_KEYS;
		this.lit = new Map(); // id -> seconds of glow left
		this.hoverId = null;

	}

	// a key pressed on the real keyboard lights its pad key ( the framework calls this with e.code first )
	light( code ) {

		const k = this.keys.find( ( q ) => q.code === code || ( code === 'Delete' && q.id === 'clear' ) || ( code === 'PageUp' && q.id === 'pgup' ) || ( code === 'PageDown' && q.id === 'pgdn' ) || ( code === 'NumpadEnter' && q.id === 'plot' ) );
		if ( ! k ) return;
		this.lit.set( k.id, 0.35 );
		this.dirty = true;

	}

	update( dt ) {

		if ( ! this.lit.size ) return;
		for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
		this.dirty = true;

	}

	_keyAt( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( const k of this.keys ) if ( x >= k.x - 4 && x <= k.x + k.w + 4 && y >= k.y - 4 && y <= k.y + k.h + 4 ) return k;
		return null;

	}

	hover( u, v ) {

		const k = u >= 0 && v >= 0 && u <= 1 && v <= 1 ? this._keyAt( u, v ) : null;
		const id = k ? k.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// a tap: always answers ( a tap on the desk never zooms the view onto it )
	hit( u, v ) {

		const k = this._keyAt( u, v );
		if ( ! k ) return { nav: true };
		this.lit.set( k.id, 0.35 );
		this.dirty = true;
		return this.station.act( k.id ) || { nav: true, op: 'none', key: k.id };

	}

	wheel() {}
	key( e ) { return this.station.key( e ); }

	paint( ctx ) {

		try { this.body( ctx ); } catch ( e ) { this.station.error = e.message; }

	}

	body( ctx ) {

		const W = this.width, H = this.height, en = this.station.enabled();
		// the projection's field: a faint panel with a bright margin, a title strip of light
		ctx.fillStyle = 'rgba(20,80,110,0.16)'; ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)'; ctx.lineWidth = 2; ctx.strokeRect( 10, 8, W - 20, H - 16 );
		txt( ctx, 'NAV  CONTROL', 40, 54, { size: 20, color: 'rgba(150,220,245,0.85)', weight: 600, mono: true, ls: 4 } );
		txt( ctx, this.station.padLine(), W - 40, 54, { size: 18, color: '#bdeeff', align: 'right', mono: true, max: W - 360 } );
		ctx.fillStyle = 'rgba(120,220,255,0.3)'; ctx.fillRect( 30, 68, W - 60, 1.5 );
		// the cursor cross's ring
		ctx.strokeStyle = 'rgba(110,205,245,0.35)'; ctx.lineWidth = 2;
		ctx.beginPath(); ctx.arc( 537, 222, 168, 0, Math.PI * 2 ); ctx.stroke();
		for ( const k of this.keys ) {

			const g = ( this.lit.get( k.id ) || 0 ) / 0.35, hov = this.hoverId === k.id, on = en[ k.id ] !== false;
			const ready = k.id === 'jump' && on;
			const pulse = ready ? 0.5 + 0.5 * Math.sin( this.station.t * 4 ) : 0;
			const base = ready ? [ 70, 200, 130 ] : [ 40, 140, 190 ];
			ctx.fillStyle = `rgba(${ base[ 0 ] + 180 * g },${ base[ 1 ] + 50 * g },${ base[ 2 ] + 65 * g },${ ( on ? 0.12 : 0.05 ) + 0.55 * g + ( hov && on ? 0.12 : 0 ) + 0.12 * pulse })`;
			if ( k.ring ) { ctx.beginPath(); ctx.arc( k.x + k.w / 2, k.y + k.h / 2, k.w / 2, 0, Math.PI * 2 ); }
			else rr( ctx, k.x, k.y, k.w, k.h, k.round ? 26 : 14 );
			ctx.fill();
			ctx.strokeStyle = g > 0 ? 'rgba(200,250,255,0.95)' : ! on ? 'rgba(110,205,245,0.22)' : ready ? `rgba(120,240,170,${ 0.7 + 0.3 * pulse })` : hov ? 'rgba(160,235,255,0.85)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = k.big ? 3 : 2;
			ctx.stroke();
			const col = g > 0 ? '#ffffff' : ! on ? 'rgba(130,190,215,0.45)' : ready ? '#bff5d2' : '#bdeeff';
			const arrow = /^[▲▼◀▶]$/.test( k.label );
			txt( ctx, k.label, k.x + k.w / 2, k.y + k.h / 2 + ( k.sub ? - 8 : 2 ), { size: k.big ? 44 : arrow ? 34 : k.label.length > 5 ? 24 : 28, color: col, weight: 600, align: 'center', base: 'middle', mono: true, ls: k.big ? 6 : 1 } );
			if ( k.sub ) txt( ctx, k.sub, k.x + k.w / 2, k.y + k.h / 2 + ( k.big ? 40 : 28 ), { size: 15, color: on ? 'rgba(160,220,240,0.75)' : 'rgba(130,190,215,0.35)', align: 'center', base: 'middle', mono: true } );

		}

	}

}

// ---------------------------------------------------------------------------------------------------- the station

export class NavigationStation {

	constructor( deck, res ) {

		this.deck = deck;
		this.active = false;
		this.t = 0;
		this.hz = 4;
		this._acc = 1;
		this._logAcc = 1;
		this.cursor = 0; // the log row up / down walk
		this.targetIdx = 0; // the in-system target left / right walk
		this._targetFor = null;
		this.error = null;
		const pr = ( id ) => new ( id === 'route' ? RoutePane : LogPane )( this, id, ...PANE[ id ].canvas, res );
		this.screens = { route: pr( 'route' ), log: pr( 'log' ), pad: new PadScreen( this, res ) };

	}

	get app() { return this.deck && this.deck.app; }
	get home() { const g = this.app && this.app.galaxy; return ( g && g.root ) || 'Ramnet-Lab'; }

	setActive( on ) {

		on = !! on;
		if ( on === this.active ) return;
		this.active = on;
		if ( on ) { this._acc = 1; this._logAcc = 1; this.repaint(); }

	}

	repaint() { for ( const k in this.screens ) this.screens[ k ].dirty = true; }

	// per frame ( the framework, while near ), cheap: while active the route pane repaints at hz ( its marching leg and pulses ), the log at 1 Hz ( its ages ), the pad
	// while a key glows or the jump is ready ( its pulse )
	update( dt ) {

		if ( ! this.active ) return;
		this.t += dt;
		this._acc += dt; this._logAcc += dt;
		const s = this.screens; // the cockpit runs each screen's own update ( the pad's glow ): not here, or it would fade twice as fast
		if ( this._acc >= 1 / this.hz ) {

			this._acc = 0;
			s.route.dirty = true;
			if ( this.enabled().jump ) s.pad.dirty = true;

		}

		if ( this._logAcc >= 1 ) { this._logAcc = 0; s.log.dirty = true; }

	}

	// the next system on the galaxy route, or the destination of a direct jump
	nextHop() {

		const app = this.app;
		if ( ! app || ! app.courseSystem ) return null;
		return app.courseDirect ? app.courseSystem : app.courseRoute && app.courseRoute[ 1 ];

	}

	// the in-system targets: the worlds and the wormholes, by the names App.setCourse takes ( a repo's name, a wormhole's login )
	targets() {

		const w = this.app && this.app.world;
		if ( ! w || ! w.bodies ) return [];
		const out = [];
		for ( const b of w.bodies ) {

			if ( ! b || ! TARGET_KINDS.has( b.kind ) || b.prologue ) continue;
			const name = b.kind === 'wormhole' ? b.login || b.name : ( b.repo && b.repo.name ) || b.name;
			if ( name ) out.push( { name, kind: b.kind } );

		}

		return out;

	}

	target() {

		const t = this.targets(), w = this.app && this.app.world, login = w && w.login;
		if ( ! t.length ) return null;
		// a new system: start the walk at the course, or the first target
		if ( this._targetFor !== login ) { this._targetFor = login; const c = this.app.course ? t.findIndex( ( b ) => b.name === this.app.course ) : - 1; this.targetIdx = Math.max( 0, c ); }
		this.targetIdx = ( ( this.targetIdx % t.length ) + t.length ) % t.length;
		return t[ this.targetIdx ];

	}

	logPage() {

		const n = missionLog().length;
		this.cursor = Math.max( 0, Math.min( this.cursor, n - 1 ) );
		return Math.floor( this.cursor / LOG_ROWS );

	}

	// everything the panes show, read from the app ( read-only )
	model() {

		const app = this.app, w = app && app.world, f = app && app._ckFeed, ov = app && app.orbit ? app.orbit.view : null;
		const auto = ov && ov.autopilot, here = w ? w.login : null, dest = app && app.courseSystem || null;
		const route = dest ? ( app.courseDirect ? [ here, dest ] : app.courseRoute || [ here, dest ] ) : [];
		const hop = this.nextHop(), canJump = !! ( hop && app.canJump && app.canJump( hop ) );
		const course = app && app.course || null, cb = course ? this.targets().find( ( b ) => b.name === course ) : null;
		return {
			here, dest, route, hop, canJump, direct: !! ( app && app.courseDirect ), loading: !! ( app && app.courseLoading ), transit: !! ( app && app._travel ),
			course, courseKind: cb ? ( cb.kind === 'wormhole' ? 'wormhole to its system' : cb.kind === 'fork' ? 'fork world' : 'world' ) : '',
			range: f ? f.dist : NaN, bearing: f ? f.bearing : NaN, closing: f ? f.closing : NaN,
			auto: !! auto, autoLine: ov && ov.status ? ov.status : auto ? 'engaged' : 'standing by', orbitLine: f && f.flightQ && f.flightQ.orbitLine || '',
			mode: auto ? [ 'AUTOPILOT ' + String( auto.kind || '' ).toUpperCase(), HK.green ] : app && app._travel ? [ 'IN TRANSIT', HK.violet ] : [ 'MANUAL HELM', HK.dim ],
			canHome: !! ( w && here !== this.home && app.setCourseSystem ), canClear: !! ( app && ( app.course || app.courseSystem ) ),
			targets: this.targets().length, log: missionLog(),
		};

	}

	// which pad keys do something now ( the pad dims the rest )
	enabled() {

		const app = this.app, log = missionLog(), here = app && app.world && app.world.login, hop = this.nextHop();
		const sel = log[ this.cursor ], t = this.targets().length, page = Math.floor( this.cursor / LOG_ROWS ), pages = Math.max( 1, Math.ceil( log.length / LOG_ROWS ) );
		const tgt = t ? this.target() : null;
		return {
			jump: !! ( hop && app && app.canJump && app.canJump( hop ) ), home: !! ( app && app.world && here !== this.home && app.setCourseSystem ),
			clear: !! ( app && ( app.course || app.courseSystem ) ), up: this.cursor > 0, down: this.cursor < log.length - 1,
			plot: !! ( sel && sel.login !== here ), left: t > 1, right: t > 1, layin: !! ( tgt && tgt.name !== app.course ),
			pgup: page > 0, pgdn: page < pages - 1,
		};

	}

	// the pad's readout line: what PLOT and LAY IN would do
	padLine() {

		const sel = missionLog()[ this.cursor ], tgt = this.target();
		return `log ${ sel ? sel.login : '--' }  ·  target ${ tgt ? tgt.name : '--' }`;

	}

	// a pad key, a pane button, a log row: works the app through its public calls and returns { op, ... } for the record
	act( id, data ) {

		const app = this.app;
		this.repaint();
		if ( ! app ) return null;
		try {

			if ( id.startsWith( 'log:' ) ) {

				this.cursor = data.i;
				const e = data.e;
				if ( ! e || ! app.setCourseSystem || ( app.world && e.login === app.world.login ) ) return { op: 'cursor', i: data.i };
				app.setCourseSystem( e.login );
				return { op: 'course-system', login: e.login };

			}

			const log = missionLog();
			switch ( id ) {

				case 'up': this.cursor = Math.max( 0, this.cursor - 1 ); return { op: 'cursor', i: this.cursor };
				case 'down': this.cursor = Math.max( 0, Math.min( log.length - 1, this.cursor + 1 ) ); return { op: 'cursor', i: this.cursor };
				case 'pgup': this.cursor = Math.max( 0, ( Math.floor( this.cursor / LOG_ROWS ) - 1 ) * LOG_ROWS ); return { op: 'page' };
				case 'pgdn': { const p = Math.floor( this.cursor / LOG_ROWS ) + 1; if ( p * LOG_ROWS < log.length ) this.cursor = p * LOG_ROWS; return { op: 'page' }; }
				case 'left': case 'right': { const n = this.targets().length; if ( n ) { this.target(); this.targetIdx = ( this.targetIdx + ( id === 'left' ? - 1 : 1 ) + n ) % n; } return { op: 'target', name: this.target() ? this.target().name : null }; }
				case 'layin': { const t = this.target(); if ( t && app.setCourse ) { app.setCourse( t.name ); return { op: 'course', name: t.name }; } return null; }
				case 'plot': { const e = log[ this.cursor ]; if ( e && app.setCourseSystem && ! ( app.world && e.login === app.world.login ) ) { app.setCourseSystem( e.login ); return { op: 'course-system', login: e.login }; } return null; }
				case 'home': if ( app.setCourseSystem && app.world && app.world.login !== this.home ) { app.setCourseSystem( this.home ); return { op: 'course-system', login: this.home }; } return null;
				case 'clear': if ( app.setCourse ) app.setCourse( null, true ); if ( app.setCourseSystem ) app.setCourseSystem( null, true ); return { op: 'clear' };
				case 'jump': { const hop = this.nextHop(); if ( hop && app.canJump && app.canJump( hop ) && app.anomalies ) { app.anomalies.jump( hop ); return { op: 'jump', login: hop }; } return null; }

			}

		} catch ( e ) { this.error = e.message; }
		return null;

	}

	// the real keyboard while seated here: true when the key was the station's
	key( e ) {

		if ( ! e || e.ctrlKey || e.metaKey || e.altKey ) return false;
		const id = KEYMAP[ e.code ];
		if ( ! id ) return false;
		this.screens.pad.light( e.code );
		this.act( id );
		return true;

	}

}
