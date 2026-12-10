import { Screen, font as mono } from '../screens/theme.js';
import { HOLO_BROWSER } from '../layout.js';

// The keyboard projected on the holo browser's desk: no keycaps, only each key's outline and legend lit on the desk top. A tap on a
// key types it into the browser ( BrowserScreen.key ); a key pressed on the real keyboard while the operator sits here lights the
// same key ( light( code ) ). Lit keys flare and fade over a third of a second.

const [ W, H ] = HOLO_BROWSER.canvas.keys;
const U = 67, GAP = 5, X0 = 34, Y0 = 26, RH = 70; // a key unit, the gap, the board's inset, the row pitch

// rows of [ label, code, width in units, shifted label ]
const ROWS = [
	[ [ '`', 'Backquote', 1, '~' ], ...'1234567890'.split( '' ).map( ( c, i ) => [ c, 'Digit' + c, 1, '!@#$%^&*()'[ i ] ] ), [ '-', 'Minus', 1, '_' ], [ '=', 'Equal', 1, '+' ], [ '⌫', 'Backspace', 1.9 ] ],
	[ [ 'tab', 'Tab', 1.45 ], ...'qwertyuiop'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ '[', 'BracketLeft', 1, '{' ], [ ']', 'BracketRight', 1, '}' ], [ '\\', 'Backslash', 1.45, '|' ] ],
	[ [ 'caps', 'CapsLock', 1.75 ], ...'asdfghjkl'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ ';', 'Semicolon', 1, ':' ], [ "'", 'Quote', 1, '"' ], [ 'enter', 'Enter', 2.15 ] ],
	[ [ 'shift', 'ShiftLeft', 2.3 ], ...'zxcvbnm'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ ',', 'Comma', 1, '<' ], [ '.', 'Period', 1, '>' ], [ '/', 'Slash', 1, '?' ], [ 'shift', 'ShiftRight', 2.6 ] ],
	[ [ 'esc', 'Escape', 1.45 ], [ '⌘L', 'Focus', 1.45 ], [ '', 'Space', 6.2 ], [ '◀', 'ArrowLeft', 1 ], [ '▲', 'ArrowUp', 1 ], [ '▼', 'ArrowDown', 1 ], [ '▶', 'ArrowRight', 1 ], [ '⇤', 'BrowserBack', 1.35 ] ],
];

export class KeyboardScreen extends Screen {

	constructor( res ) {

		super( W, H, res );
		this.keys = [];
		ROWS.forEach( ( row, r ) => {

			let x = X0 + ( r === 4 ? 0 : 0 );
			for ( const [ label, code, u, alt ] of row ) {

				const w = u * U + ( u - 1 ) * GAP;
				this.keys.push( { label, code, alt, x, y: Y0 + r * RH, w, h: RH - GAP - 6 } );
				x += w + GAP;

			}

		} );
		this.lit = new Map(); // code -> seconds of glow left
		this.shift = false; // one shot, from the desk
		this.caps = false;
		this.hoverCode = null;
		this.onKey = null; // ( { key, code, shift } ) => the browser ( HoloBrowser wires it )
		this.t = 0;

	}

	light( code ) {

		if ( ! this.keys.some( ( k ) => k.code === code ) ) return;
		this.lit.set( code, 0.35 );
		this.dirty = true;

	}

	update( dt ) {

		this.t += dt;
		if ( ! this.lit.size ) return;
		for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
		this.dirty = true;

	}

	_keyAt( u, v ) {

		const x = u * W, y = v * H;
		for ( const k of this.keys ) if ( x >= k.x - GAP / 2 && x <= k.x + k.w + GAP / 2 && y >= k.y - 3 && y <= k.y + k.h + 6 ) return k;
		return null;

	}

	hover( u, v ) {

		const k = u >= 0 ? this._keyAt( u, v ) : null;
		const c = k ? k.code : null;
		if ( c !== this.hoverCode ) { this.hoverCode = c; this.dirty = true; }

	}

	// a tap: types the key. Always answers ( so a tap on the desk never zooms the view onto it )
	hit( u, v ) {

		const k = this._keyAt( u, v );
		if ( ! k ) return { web: true };
		this.light( k.code );
		if ( k.code === 'ShiftLeft' || k.code === 'ShiftRight' ) { this.shift = ! this.shift; this.dirty = true; return { web: true }; }
		if ( k.code === 'CapsLock' ) { this.caps = ! this.caps; this.dirty = true; return { web: true }; }
		const up = this.shift !== this.caps;
		let key;
		if ( k.code === 'Space' ) key = ' ';
		else if ( k.code === 'Focus' ) key = 'l';
		else if ( k.code === 'BrowserBack' ) key = 'ArrowLeft';
		else if ( k.label.length === 1 && ! /[◀▲▼▶⌫]/.test( k.label ) ) key = this.shift && k.alt ? k.alt : up && /[a-z]/.test( k.label ) ? k.label.toUpperCase() : k.label;
		else key = k.code === 'Escape' ? 'Escape' : k.code;
		const e = { key, code: k.code, shift: this.shift, ctrl: k.code === 'Focus', meta: false, alt: k.code === 'BrowserBack', desk: true };
		if ( this.shift && k.code !== 'Focus' ) { this.shift = false; this.dirty = true; }
		if ( this.onKey ) this.onKey( e );
		return { web: true, key: e };

	}

	paint( ctx ) {

		// the projection's field: a faint panel with a bright margin line, like light falling on the desk
		ctx.fillStyle = 'rgba(20,80,110,0.16)';
		ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)';
		ctx.lineWidth = 2;
		ctx.strokeRect( 10, 8, W - 20, H - 16 );
		const up = this.shift !== this.caps;
		for ( const k of this.keys ) {

			const glow = ( this.lit.get( k.code ) || 0 ) / 0.35;
			const on = ( k.code.startsWith( 'Shift' ) && this.shift ) || ( k.code === 'CapsLock' && this.caps );
			const hov = this.hoverCode === k.code;
			ctx.fillStyle = `rgba(${ 40 + 180 * glow },${ 140 + 110 * glow },${ 190 + 65 * glow },${ 0.12 + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( on ? 0.2 : 0 ) })`;
			rr( ctx, k.x, k.y, k.w, k.h, 9 );
			ctx.fill();
			ctx.strokeStyle = glow > 0 || on ? 'rgba(200,250,255,0.95)' : hov ? 'rgba(160,235,255,0.8)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = 2;
			ctx.stroke();
			const lab = k.code === 'Space' ? '' : k.label.length === 1 && /[a-z]/.test( k.label ) && up ? k.label.toUpperCase() : k.label;
			ctx.fillStyle = glow > 0 ? '#ffffff' : '#bdeeff';
			ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			ctx.font = mono( lab.length > 1 ? 17 : 26, 500 );
			ctx.fillText( lab, k.x + k.w / 2, k.y + k.h / 2 + 2 );
			if ( k.alt && ! /[a-z]/.test( k.label ) ) { ctx.font = mono( 13, 400 ); ctx.fillStyle = 'rgba(160,220,240,0.75)'; ctx.fillText( k.alt, k.x + 13, k.y + 14 ); }

		}

		// the space bar's legend: the station's name
		const sp = this.keys.find( ( k ) => k.code === 'Space' );
		ctx.font = mono( 14, 500 ); ctx.fillStyle = 'rgba(150,220,245,0.7)';
		ctx.fillText( 'HOLO  BROWSER  ·  PUBLIC  API', sp.x + sp.w / 2, sp.y + sp.h / 2 + 2 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

}

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

export const KEY_CODES = ROWS.flat().map( ( k ) => k[ 1 ] );
