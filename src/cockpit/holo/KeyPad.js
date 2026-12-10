import { Screen } from '../screens/theme.js';
import { MONO, rr } from './style.js';

// A pad of light projected on a desk top: keys, toggles, sliders and dials drawn as outlines and legends only ( no keycaps ), each
// lit when used. A tap works the item under it; a key pressed on the real keyboard while seated lights the same key ( light( id ) ).
//
//   new KeyPad( { width, height, items, res, legend } )   canvas px; legend: text drawn on the Space key ( a station's name )
//   items ( canvas px; id is the key's code for keys: 'KeyA', 'Enter', or your own such as 'SCAN' ):
//     { type: 'key', id, label, x, y, w, h, alt?, emit? }     alt: the shifted legend; emit: the event's fields ( { key, ctrl, alt } )
//     { type: 'toggle', id, label, x, y, w, h, on }
//     { type: 'slider', id, label, x, y, w, h, min, max, step, value }
//     { type: 'dial', id, label, x, y, r, min, max, step, value, wrap? }
//     { type: 'text', text, x, y, size, align?, color? }
//   pad.onKey( e )        a key: e = { key, code ( = id ), id, shift, ctrl, meta, alt, desk: true }
//   pad.onChange( id, value, item )   a toggle, slider or dial changed ( a tap, or the wheel over it )
//   pad.light( id ), pad.set( id, value ), pad.get( id )
// Shift and Caps Lock keys ( ids ShiftLeft, ShiftRight, CapsLock ) work as a one-shot shift and a lock for single-letter keys.
// hit() always answers, so a tap on the pad never zooms the view onto it.

const GLOW = 0.35; // s a lit item glows

export class KeyPad extends Screen {

	constructor( { width, height, items = [], res, legend = '' } ) {

		super( width, height, res );
		this.W = width; this.H = height;
		this.items = items.map( ( it ) => ( { type: 'key', ...it } ) );
		this.byId = new Map( this.items.filter( ( it ) => it.id ).map( ( it ) => [ it.id, it ] ) );
		this.legend = legend;
		this.lit = new Map(); // id -> seconds of glow left
		this.shift = false; this.caps = false;
		this.hoverId = null;
		this.onKey = null; this.onChange = null;

	}

	light( id ) {

		if ( ! this.byId.has( id ) ) return;
		this.lit.set( id, GLOW );
		this.dirty = true;

	}

	get( id ) { const it = this.byId.get( id ); return it ? ( it.type === 'toggle' ? !! it.on : it.value ) : undefined; }

	set( id, v ) {

		const it = this.byId.get( id );
		if ( ! it ) return;
		if ( it.type === 'toggle' ) it.on = !! v;
		else if ( it.type === 'slider' || it.type === 'dial' ) it.value = clampStep( it, v );
		this.dirty = true;

	}

	update( dt ) {

		if ( ! this.lit.size ) return;
		for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
		this.dirty = true;

	}

	_at( u, v ) {

		const x = u * this.W, y = v * this.H;
		for ( const it of this.items ) {

			if ( it.type === 'text' ) continue;
			if ( it.type === 'dial' ) { if ( Math.hypot( x - it.x, y - it.y ) <= it.r + 6 ) return it; continue; }
			if ( x >= it.x - 2.5 && x <= it.x + it.w + 2.5 && y >= it.y - 3 && y <= it.y + it.h + 6 ) return it;

		}
		return null;

	}

	hover( u, v ) {

		const it = u >= 0 ? this._at( u, v ) : null;
		const id = it ? it.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	wheel( dy ) {

		const it = this.hoverId && this.byId.get( this.hoverId );
		if ( ! it || ( it.type !== 'slider' && it.type !== 'dial' ) ) return;
		this._change( it, it.value + ( dy > 0 ? - 1 : 1 ) * ( it.step || ( it.max - it.min ) / 20 ) );

	}

	_change( it, v ) {

		const n = it.type === 'toggle' ? !! v : clampStep( it, v );
		if ( n === ( it.type === 'toggle' ? it.on : it.value ) ) return;
		if ( it.type === 'toggle' ) it.on = n; else it.value = n;
		this.lit.set( it.id, GLOW );
		this.dirty = true;
		if ( this.onChange ) this.onChange( it.id, n, it );

	}

	hit( u, v ) {

		const it = this._at( u, v );
		if ( ! it ) return { holo: true };
		if ( it.type === 'toggle' ) { this._change( it, ! it.on ); return { holo: true, id: it.id }; }
		if ( it.type === 'slider' ) { this._change( it, it.min + ( it.max - it.min ) * Math.min( 1, Math.max( 0, ( u * this.W - it.x ) / it.w ) ) ); return { holo: true, id: it.id }; }
		if ( it.type === 'dial' ) { this._change( it, it.value + ( u * this.W < it.x ? - 1 : 1 ) * ( it.step || ( it.max - it.min ) / 20 ) ); return { holo: true, id: it.id }; }
		this.light( it.id );
		if ( it.id === 'ShiftLeft' || it.id === 'ShiftRight' ) { this.shift = ! this.shift; this.dirty = true; return { holo: true, id: it.id }; }
		if ( it.id === 'CapsLock' ) { this.caps = ! this.caps; this.dirty = true; return { holo: true, id: it.id }; }
		const e = this.keyEvent( it );
		if ( this.shift && ! ( it.emit && it.emit.ctrl ) ) { this.shift = false; this.dirty = true; }
		if ( this.onKey ) this.onKey( e );
		return { holo: true, id: it.id, key: e };

	}

	// the event a tap on a key sends
	keyEvent( it ) {

		const up = this.shift !== this.caps, L = it.label || '';
		let key;
		if ( it.id === 'Space' ) key = ' ';
		else if ( it.emit && it.emit.key ) key = it.emit.key;
		else if ( L.length === 1 && ! /[◀▲▼▶⌫]/.test( L ) ) key = this.shift && it.alt ? it.alt : up && /[a-z]/.test( L ) ? L.toUpperCase() : L;
		else key = it.id;
		const em = it.emit || {};
		return { key, code: it.id, id: it.id, shift: this.shift, ctrl: !! em.ctrl, meta: !! em.meta, alt: !! em.alt, desk: true };

	}

	paint( ctx ) {

		const W = this.W, H = this.H;
		// the projection's field: a faint panel with a bright margin line, like light falling on the desk
		ctx.fillStyle = 'rgba(20,80,110,0.16)';
		ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)';
		ctx.lineWidth = 2;
		ctx.strokeRect( 10, 8, W - 20, H - 16 );
		for ( const it of this.items ) this.paintItem( ctx, it );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

	// one item; override to restyle
	paintItem( ctx, it ) {

		ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		if ( it.type === 'text' ) { ctx.font = MONO( it.size || 16, 500 ); ctx.fillStyle = it.color || 'rgba(150,220,245,0.8)'; ctx.textAlign = it.align || 'center'; ctx.fillText( it.text, it.x, it.y ); return; }
		const glow = ( this.lit.get( it.id ) || 0 ) / GLOW, hov = this.hoverId === it.id;
		const on = ( it.type === 'toggle' && it.on ) || ( ( it.id === 'ShiftLeft' || it.id === 'ShiftRight' ) && this.shift ) || ( it.id === 'CapsLock' && this.caps );
		const fill = ( a ) => `rgba(${ 40 + 180 * glow },${ 140 + 110 * glow },${ 190 + 65 * glow },${ a + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( on ? 0.2 : 0 ) })`;
		const line = glow > 0 || on ? 'rgba(200,250,255,0.95)' : hov ? 'rgba(160,235,255,0.8)' : 'rgba(110,205,245,0.55)';
		ctx.lineWidth = 2;
		if ( it.type === 'dial' ) {

			const f = ( it.value - it.min ) / ( it.max - it.min || 1 ), a0 = Math.PI * 0.75, a1 = a0 + Math.PI * 1.5 * f;
			ctx.fillStyle = fill( 0.12 ); ctx.beginPath(); ctx.arc( it.x, it.y, it.r, 0, Math.PI * 2 ); ctx.fill();
			ctx.strokeStyle = line; ctx.stroke();
			ctx.strokeStyle = 'rgba(143,240,255,0.95)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc( it.x, it.y, it.r - 9, a0, a1 ); ctx.stroke();
			ctx.fillStyle = '#f2fcff'; ctx.beginPath(); ctx.arc( it.x + Math.cos( a1 ) * ( it.r - 9 ), it.y + Math.sin( a1 ) * ( it.r - 9 ), 5, 0, Math.PI * 2 ); ctx.fill();
			ctx.font = MONO( 18, 500 ); ctx.fillStyle = '#bdeeff'; ctx.fillText( fmt( it.value, it.step ), it.x, it.y + 2 );
			ctx.font = MONO( 13, 500 ); ctx.fillStyle = 'rgba(160,220,240,0.8)'; ctx.fillText( it.label || '', it.x, it.y + it.r + 16 );
			return;

		}
		ctx.fillStyle = fill( 0.12 );
		rr( ctx, it.x, it.y, it.w, it.h, 9 ); ctx.fill();
		ctx.strokeStyle = line; ctx.stroke();
		if ( it.type === 'slider' ) {

			const f = ( it.value - it.min ) / ( it.max - it.min || 1 ), pad = 10, th = 8, ty = it.y + it.h - pad - th;
			ctx.fillStyle = 'rgba(110,205,245,0.25)'; rr( ctx, it.x + pad, ty, it.w - pad * 2, th, 4 ); ctx.fill();
			ctx.fillStyle = 'rgba(143,240,255,0.9)'; rr( ctx, it.x + pad, ty, Math.max( th, ( it.w - pad * 2 ) * f ), th, 4 ); ctx.fill();
			ctx.font = MONO( 14, 500 ); ctx.fillStyle = 'rgba(160,220,240,0.85)'; ctx.textAlign = 'left'; ctx.fillText( it.label || '', it.x + pad, it.y + 16 );
			ctx.textAlign = 'right'; ctx.fillStyle = '#bdeeff'; ctx.fillText( fmt( it.value, it.step ), it.x + it.w - pad, it.y + 16 );
			return;

		}
		if ( it.type === 'toggle' ) { ctx.fillStyle = it.on ? '#66e39a' : 'rgba(110,205,245,0.35)'; ctx.beginPath(); ctx.arc( it.x + 14, it.y + 14, 5, 0, Math.PI * 2 ); ctx.fill(); }
		const up = this.shift !== this.caps, L = it.label || '';
		const lab = it.id === 'Space' ? '' : L.length === 1 && /[a-z]/.test( L ) && up ? L.toUpperCase() : L;
		ctx.fillStyle = glow > 0 ? '#ffffff' : '#bdeeff';
		ctx.font = MONO( lab.length > 1 ? 17 : 26, 500 );
		ctx.fillText( lab, it.x + it.w / 2, it.y + it.h / 2 + 2 );
		if ( it.alt && ! /[a-z]/.test( L ) ) { ctx.font = MONO( 13, 400 ); ctx.fillStyle = 'rgba(160,220,240,0.75)'; ctx.fillText( it.alt, it.x + 13, it.y + 14 ); }
		if ( it.id === 'Space' && this.legend ) { ctx.font = MONO( 14, 500 ); ctx.fillStyle = 'rgba(150,220,245,0.7)'; ctx.fillText( this.legend, it.x + it.w / 2, it.y + it.h / 2 + 2 ); }

	}

}

function clampStep( it, v ) {

	let n = Number( v );
	if ( ! isFinite( n ) ) n = it.min;
	if ( it.step ) n = it.min + Math.round( ( n - it.min ) / it.step ) * it.step;
	if ( it.type === 'dial' && it.wrap ) { const span = it.max - it.min; n = ( ( n - it.min ) % span + span ) % span + it.min; }
	return Math.min( it.max, Math.max( it.min, +n.toFixed( 6 ) ) );

}

const fmt = ( v, step ) => step && step < 1 ? v.toFixed( Math.min( 3, Math.ceil( - Math.log10( step ) ) ) ) : String( Math.round( v ) );

// The QWERTY block as KeyPad items, from ( x0, y0 ), key unit u, gap, row pitch. bottom: the last row's keys after the Escape key
// ( default: the browser's ⌘L, Space, arrows, Back ); extra: items appended. Returns { items, width, height } ( the block's extent )
export function qwerty( { x0 = 34, y0 = 26, u = 67, gap = 5, row = 70, bottom = null } = {} ) {

	const rows = [
		[ [ '`', 'Backquote', 1, '~' ], ...'1234567890'.split( '' ).map( ( c, i ) => [ c, 'Digit' + c, 1, '!@#$%^&*()'[ i ] ] ), [ '-', 'Minus', 1, '_' ], [ '=', 'Equal', 1, '+' ], [ '⌫', 'Backspace', 1.9 ] ],
		[ [ 'tab', 'Tab', 1.45 ], ...'qwertyuiop'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ '[', 'BracketLeft', 1, '{' ], [ ']', 'BracketRight', 1, '}' ], [ '\\', 'Backslash', 1.45, '|' ] ],
		[ [ 'caps', 'CapsLock', 1.75 ], ...'asdfghjkl'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ ';', 'Semicolon', 1, ':' ], [ "'", 'Quote', 1, '"' ], [ 'enter', 'Enter', 2.15 ] ],
		[ [ 'shift', 'ShiftLeft', 2.3 ], ...'zxcvbnm'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ ',', 'Comma', 1, '<' ], [ '.', 'Period', 1, '>' ], [ '/', 'Slash', 1, '?' ], [ 'shift', 'ShiftRight', 2.6 ] ],
		[ [ 'esc', 'Escape', 1.45 ], ...( bottom || [ [ '⌘L', 'Focus', 1.45, null, { key: 'l', ctrl: true } ], [ '', 'Space', 6.2 ], [ '◀', 'ArrowLeft', 1 ], [ '▲', 'ArrowUp', 1 ], [ '▼', 'ArrowDown', 1 ], [ '▶', 'ArrowRight', 1 ], [ '⇤', 'BrowserBack', 1.35, null, { key: 'ArrowLeft', alt: true } ] ] ) ],
	];
	const items = [];
	let width = 0;
	rows.forEach( ( r, i ) => {

		let x = x0;
		for ( const [ label, id, n, alt, emit ] of r ) {

			const w = n * u + ( n - 1 ) * gap;
			items.push( { type: 'key', id, label, x, y: y0 + i * row, w, h: row - gap - 6, ...( alt ? { alt } : {} ), ...( emit ? { emit } : {} ) } );
			x += w + gap;

		}
		width = Math.max( width, x - gap - x0 );

	} );
	return { items, width, height: rows.length * row - gap - 6 };

}
