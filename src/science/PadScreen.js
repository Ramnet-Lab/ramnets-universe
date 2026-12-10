// The science control pad: light projected on the desk where the hands rest, no keycaps, laid out under the panes it works.
// SPECTROGRAPH on the left ( the seven bands, IDS / LOG / HOLD ), EO/IR and TARGET in the middle ( bands, palette, image zoom; PREV,
// CENTRE, NEXT and NAV ), RADIO on the right ( SCAN / TRACK / LABELS and the beam's pointing ), and a VIEW key that zooms onto the
// pane the head faces. Each key carries its real-keyboard key in its corner: seated, the keyboard works the same keys ( ScienceDeck
// routes them here: press( code ) ). A key that is on ( the band in use, a toggle ) glows steady; a pressed key flares and fades.
//
// Each cluster's header reads the instrument's state live ( band, zoom, target, beam ). The pad repaints only when what it shows
// changes ( a signature of the state, checked at 4 Hz ) or a key glows.

import { Screen, font } from '../cockpit/screens/theme.js';
import { SCIENCE_STATION } from '../cockpit/layout.js';

const [ W, H ] = SCIENCE_STATION.canvas.pad;
const KH = 74, TOP = 64, GAP = 10, ROW = KH + GAP;

// clusters: [ id, title, x, width ]
const CL = [ [ 'spectrum', 'SPECTROGRAPH', 24, 452 ], [ 'mid', 'EO/IR  ·  TARGET', 500, 400 ], [ 'radio', 'RADIO TELESCOPE', 924, 452 ] ];

// keys: [ id, label, hotkey shown, code, cluster x, row, column ( units of 1 ), width ( units ), units per row ]
const KEYS = [];
const key = ( id, label, hint, code, cl, row, col, wu = 1, per = 4 ) => KEYS.push( { id, label, hint, code, cl, row, col, wu, per } );
// spectrograph: bands over two rows, the toggles on the third
[ 'XRAY', 'UV', 'VIS', 'NIR' ].forEach( ( b, i ) => key( 'spectrum:band:' + b, b, String( i + 1 ), 'Digit' + ( i + 1 ), 0, 0, i ) );
[ 'IR', 'RADIO', 'FULL' ].forEach( ( b, i ) => key( 'spectrum:band:' + b, b, String( i + 5 ), 'Digit' + ( i + 5 ), 0, 1, i ) );
key( 'spectrum:ids', 'IDS', 'Q', 'KeyQ', 0, 2, 0 );
key( 'spectrum:log', 'LOG', 'W', 'KeyW', 0, 2, 1 );
key( 'spectrum:hold', 'HOLD', 'E', 'KeyE', 0, 2, 2 );
key( 'view:spectrum', 'VIEW', '', 'ViewSpectrum', 0, 1, 3 );
key( 'view:zoom', 'ZOOM', 'Z', 'KeyZ', 0, 2, 3 );
// eo/ir: bands, palette, image zoom; target below
[ [ 'VIS', 'V', 'KeyV' ], [ 'NIR', 'N', 'KeyN' ], [ 'TIR', 'T', 'KeyT' ] ].forEach( ( [ b, h, c ], i ) => key( 'eoir:band:' + b, b, h, c, 1, 0, i ) );
key( 'eoir:pal', 'PAL', 'P', 'KeyP', 1, 0, 3 );
key( 'eoir:zout', '−', '-', 'Minus', 1, 1, 0 );
key( 'eoir:zin', '+', '=', 'Equal', 1, 1, 1 );
key( 'view:eoir', 'VIEW', '', 'ViewEoir', 1, 1, 2 );
key( 'target:centre', 'CENTRE', 'C', 'KeyC', 1, 1, 3 );
key( 'target:prev', '◀ PREV', '←', 'ArrowLeft', 1, 2, 0 );
key( 'target:nav', 'NAV', '⏎', 'Enter', 1, 2, 1, 2 );
key( 'target:next', 'NEXT ▶', '→', 'ArrowRight', 1, 2, 3 );
// radio
key( 'radio:scan', 'SCAN', 'S', 'KeyS', 2, 0, 0 );
key( 'radio:track', 'TRACK', 'D', 'KeyD', 2, 0, 1 );
key( 'radio:labels', 'LABELS', 'B', 'KeyB', 2, 0, 2 );
key( 'view:radio', 'VIEW', '', 'ViewRadio', 2, 0, 3 );
key( 'radio:slew:az-', '◀ AZ', '⇧←', 'ShiftArrowLeft', 2, 1, 0 );
key( 'radio:slew:el+', 'EL ▲', '↑', 'ArrowUp', 2, 1, 1 );
key( 'radio:slew:el-', 'EL ▼', '↓', 'ArrowDown', 2, 1, 2 );
key( 'radio:slew:az+', 'AZ ▶', '⇧→', 'ShiftArrowRight', 2, 1, 3 );

export const PAD_KEYS = KEYS.map( ( k ) => ( { id: k.id, code: k.code, hint: k.hint } ) );

export class PadScreen extends Screen {

	constructor( deck, res = 1.5 ) {

		super( W, H, res );
		this.deck = deck;
		this.keys = KEYS.map( ( k ) => {

			const [ , , cx, cw ] = CL[ k.cl ], u = ( cw - GAP * ( k.per - 1 ) ) / k.per;
			return { ...k, x: cx + k.col * ( u + GAP ), y: TOP + k.row * ROW, w: k.wu * u + ( k.wu - 1 ) * GAP, h: KH };

		} );
		this.lit = new Map(); // id -> seconds of flare left
		this.hoverId = null;
		this._sig = '';
		this._acc = 1;
		this.onAction = null; // ( id ) -> action ( ScienceDeck wires it )

	}

	keyFor( code ) { return this.keys.find( ( k ) => k.code === code ) || null; }

	light( id ) { this.lit.set( id, 0.35 ); this.dirty = true; }

	update( dt ) {

		if ( this.lit.size ) {

			for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
			this.dirty = true;

		}
		if ( ! this.deck.active ) return;
		this._acc += dt;
		if ( this._acc < 0.25 ) return;
		this._acc = 0;
		const sig = this.state().sig;
		if ( sig !== this._sig ) { this._sig = sig; this.dirty = true; }

	}

	// what the pad shows: which keys are on, each cluster's header line, and a signature of it all
	state() {

		const d = this.deck, s = d.screens, sp = s.spectrum, eo = s.eoir, ra = s.radio, t = d.sky && d.sky.target, c = d.app && d.app.cockpit;
		const on = new Set();
		if ( sp ) { on.add( 'spectrum:band:' + sp.band ); if ( sp.ids ) on.add( 'spectrum:ids' ); if ( sp.log ) on.add( 'spectrum:log' ); if ( sp.ref ) on.add( 'spectrum:hold' ); }
		if ( eo ) on.add( 'eoir:band:' + eo.band );
		if ( ra ) { if ( ra.mode === 'SCAN' ) on.add( 'radio:scan' ); if ( ra.mode === 'TRACK' ) on.add( 'radio:track' ); if ( ra.labels ) on.add( 'radio:labels' ); }
		const zoomed = c && c.zoomName && c.zoomDir > 0 ? c.zoomName.slice( 4 ) : null;
		if ( zoomed ) { on.add( 'view:' + zoomed ); on.add( 'view:zoom' ); }
		const off = new Set();
		if ( eo && eo.band !== 'TIR' ) off.add( 'eoir:pal' );
		if ( ! t || ! t.select ) off.add( 'target:nav' );
		const deg = ( r ) => Math.round( r * 57.2958 );
		const beam = ra && ra.beam;
		const head = [
			sp ? `${ sp.band }${ sp.log ? ' · LOG' : '' }${ sp.ref ? ' · HOLD ' + ( sp.ref.name || '' ) : '' }` : '',
			`${ eo ? eo.band + ( eo.band === 'TIR' ? ' ' + eo.pal : '' ) + ' ×' + ( eo.zoom || 1 ) : '' }  ·  ${ t ? t.name : 'NO TARGET' }${ t && d.app && d.app.course && d.app.course === t.select ? '  ✓ COURSE' : '' }`,
			ra ? `${ ra.mode }  ·  AZ ${ beam ? deg( beam.az ) : '--' }°  EL ${ beam ? deg( beam.el ) : '--' }°` : '',
		];
		return { on, off, head, sig: [ ...on ].join() + '|' + [ ...off ].join() + '|' + head.join( '|' ) };

	}

	_keyAt( u, v ) {

		const x = u * W, y = v * H;
		for ( const k of this.keys ) if ( x >= k.x - GAP / 2 && x <= k.x + k.w + GAP / 2 && y >= k.y - GAP / 2 && y <= k.y + k.h + GAP / 2 ) return k;
		return null;

	}

	hover( u, v ) {

		const k = u >= 0 && v >= 0 && u <= 1 && v <= 1 ? this._keyAt( u, v ) : null;
		const id = k ? k.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// a tap: works the key. Always answers, so a tap on the desk never zooms the view onto the pad
	hit( u, v ) {

		const k = this._keyAt( u, v );
		if ( ! k ) return { op: 'pad' };
		return this.press( k.id ) || { op: 'pad', key: k.id };

	}

	press( id ) {

		this.light( id );
		const a = this.onAction ? this.onAction( id ) : null;
		this._sig = ''; this._acc = 1; // read the state again on the next frame
		return a;

	}

	wheel() {}

	paint( ctx ) {

		const st = this.state();
		this._sig = st.sig;
		ctx.fillStyle = 'rgba(20,80,110,0.14)';
		ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)';
		ctx.lineWidth = 2;
		ctx.strokeRect( 8, 8, W - 16, H - 16 );
		ctx.textBaseline = 'middle';
		CL.forEach( ( [ , title, x, w ], i ) => {

			// the cluster's field and its header: the instrument's name, its state on the right
			ctx.fillStyle = 'rgba(30,110,150,0.10)';
			rr( ctx, x - 8, 18, w + 16, H - 36, 12 ); ctx.fill();
			ctx.strokeStyle = 'rgba(110,205,245,0.28)'; ctx.lineWidth = 1.5; ctx.stroke();
			ctx.textAlign = 'left'; ctx.font = font( 15, 600 ); ctx.fillStyle = '#ffc46b';
			ctx.fillText( title, x + 2, 42 );
			const tw = ctx.measureText( title ).width;
			ctx.textAlign = 'right'; ctx.font = font( 13, 500 ); ctx.fillStyle = '#bdeeff';
			ctx.fillText( fitText( ctx, st.head[ i ], w - tw - 20 ), x + w - 2, 42 );

		} );
		for ( const k of this.keys ) {

			const glow = ( this.lit.get( k.id ) || 0 ) / 0.35, on = st.on.has( k.id ), off = st.off.has( k.id ), hov = this.hoverId === k.id;
			const prim = k.id === 'target:nav';
			const base = prim ? [ 240, 164, 50 ] : [ 40, 140, 190 ];
			const a = ( off ? 0.05 : 0.12 ) + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( on ? 0.26 : 0 );
			ctx.fillStyle = `rgba(${ base[ 0 ] + ( 255 - base[ 0 ] ) * glow },${ base[ 1 ] + ( 250 - base[ 1 ] ) * glow },${ base[ 2 ] + ( 255 - base[ 2 ] ) * glow },${ a })`;
			rr( ctx, k.x, k.y, k.w, k.h, 10 ); ctx.fill();
			ctx.strokeStyle = glow > 0 || on ? ( prim ? 'rgba(255,220,150,0.95)' : 'rgba(200,250,255,0.95)' ) : off ? 'rgba(110,205,245,0.22)' : hov ? 'rgba(160,235,255,0.85)' : prim ? 'rgba(255,190,90,0.7)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = on ? 3 : 2; ctx.stroke();
			ctx.textAlign = 'center';
			ctx.font = font( k.label.length > 5 ? 19 : 23, 600 );
			ctx.fillStyle = off ? 'rgba(140,200,225,0.4)' : glow > 0 || on ? '#ffffff' : prim ? '#ffd9a0' : '#bdeeff';
			ctx.fillText( k.label, k.x + k.w / 2, k.y + k.h / 2 + 3 );
			if ( k.hint ) { ctx.textAlign = 'left'; ctx.font = font( 12, 500 ); ctx.fillStyle = 'rgba(160,220,240,0.7)'; ctx.fillText( k.hint, k.x + 9, k.y + 14 ); }

		}
		this._beamPlot( ctx );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

	// the radio cluster's third row: the whole sky round the ship ( azimuth across, elevation up ), the beam and the target on it
	_beamPlot( ctx ) {

		const [ , , x, w ] = CL[ 2 ], y = TOP + 2 * ROW, h = KH, ra = this.deck.screens.radio, t = this.deck.sky && this.deck.sky.target;
		ctx.strokeStyle = 'rgba(110,205,245,0.4)'; ctx.lineWidth = 1.5;
		rr( ctx, x, y, w, h, 10 ); ctx.stroke();
		ctx.strokeStyle = 'rgba(110,205,245,0.16)'; ctx.lineWidth = 1;
		ctx.beginPath();
		for ( let i = 1; i < 8; i ++ ) { ctx.moveTo( x + w * i / 8, y + 4 ); ctx.lineTo( x + w * i / 8, y + h - 4 ); }
		ctx.moveTo( x + 4, y + h / 2 ); ctx.lineTo( x + w - 4, y + h / 2 );
		ctx.stroke();
		const at = ( az, el ) => [ x + w / 2 + az / Math.PI * ( w / 2 - 8 ), y + h / 2 - el / ( Math.PI / 2 ) * ( h / 2 - 6 ) ];
		ctx.font = font( 11, 500 ); ctx.fillStyle = 'rgba(160,220,240,0.6)'; ctx.textAlign = 'center';
		ctx.fillText( 'BOW', x + w / 2, y + h - 10 );
		if ( t && Number.isFinite( t.az ) ) {

			const [ px, py ] = at( t.az, t.el );
			ctx.strokeStyle = '#ffc46b'; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( px - 7, py ); ctx.lineTo( px + 7, py ); ctx.moveTo( px, py - 7 ); ctx.lineTo( px, py + 7 ); ctx.stroke();

		}
		if ( ra && ra.beam ) {

			const [ px, py ] = at( ra.beam.az, ra.beam.el );
			ctx.fillStyle = 'rgba(255,226,122,0.35)'; ctx.beginPath(); ctx.arc( px, py, 9, 0, Math.PI * 2 ); ctx.fill();
			ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 2; ctx.stroke();

		}

	}

}

function fitText( ctx, s, w ) {

	if ( ctx.measureText( s ).width <= w ) return s;
	while ( s.length > 1 && ctx.measureText( s + '…' ).width > w ) s = s.slice( 0, - 1 );
	return s + '…';

}

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}
