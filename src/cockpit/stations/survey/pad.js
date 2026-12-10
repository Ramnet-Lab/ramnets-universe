// The survey station's scan control pad, projected on the glass desk top like the holo browser's keyboard ( outlines and legends of
// light, no keycaps ): three clusters for the job instead of QWERTY.
//   CONTACT   ▲ ▼ step through the contacts, PG ▲ PG ▼ page the list, and the four class filters
//   SCAN      a round SCAN key ( the target ) inside a ring that turns while scans run, and SYSTEM SWEEP under it
//   COURSE    PLOT and CLEAR, the plot's range zoom ( − FIT + ), and the anomaly cursor ( ◀ ▶ ) with TARGET
// Every key carries the real key that does the same while seated ( model KEYMAP ), printed in its corner; a key lights when tapped or
// when its real key is pressed ( light( code ) ), and fades over a third of a second.

import { Screen, font as mono } from '../../screens/theme.js';
import { KEYMAP, FILTERS, FILTER_LABEL, scanState } from './model.js';
import { rr } from './panes.js';

// [ id, label, x, y, w, h, real key legend, round ]
const KEYS = [
	[ 'prev', '▲', 40, 70, 120, 140, '↑' ], [ 'next', '▼', 40, 220, 120, 138, '↓' ],
	[ 'pgup', 'PG ▲', 170, 70, 110, 140, 'PgUp' ], [ 'pgdn', 'PG ▼', 170, 220, 110, 138, 'PgDn' ],
	...FILTERS.map( ( f, i ) => [ 'f:' + f, FILTER_LABEL[ f ], 290, 70 + i * 74, 108, 66, String( i + 1 ) ] ),
	[ 'scan', 'SCAN', 560, 168, 0, 0, 'Space', 96 ],
	[ 'sweep', 'SYSTEM SWEEP', 430, 296, 260, 70, 'S' ],
	[ 'plot', 'PLOT', 740, 70, 200, 100, '↵' ], [ 'clear', 'CLEAR', 950, 70, 130, 100, '⌫' ],
	[ 'zout', '−', 740, 186, 100, 70, '-' ], [ 'zauto', 'FIT', 850, 186, 120, 70, '0' ], [ 'zin', '+', 980, 186, 100, 70, '=' ],
	[ 'aprev', '◀', 740, 296, 100, 70, '[' ], [ 'anext', '▶', 850, 296, 100, 70, ']' ], [ 'atarget', 'TGT', 960, 296, 120, 70, 'T' ],
];
const CODE = Object.fromEntries( Object.entries( KEYMAP ).map( ( [ c, id ] ) => [ id, c ] ) );

export class ScanPad extends Screen {

	constructor( model, size = [ 1120, 400 ], res ) {

		super( size[ 0 ], size[ 1 ], res );
		this.model = model;
		this.keys = KEYS.map( ( [ id, label, x, y, w, h, legend, round ] ) => round ? { id, label, legend, round, cx: x, cy: y, x: x - round, y: y - round, w: round * 2, h: round * 2, code: CODE[ id ] } : { id, label, legend, x, y, w, h, code: CODE[ id ] } );
		this.lit = new Map(); // id -> seconds of glow left
		this.hoverId = null;
		this.active = false;
		this.t = 0;
		this._rev = - 1;
		this._acc = 0;

	}

	setActive( on ) { on = !! on; if ( on !== this.active ) { this.active = on; this.dirty = true; } }

	// a real key's code: light its key
	light( code ) {

		const k = this.keys.find( ( q ) => q.code === code );
		if ( ! k ) return;
		this.lit.set( k.id, 0.35 );
		this.dirty = true;

	}

	update( dt ) {

		this.t += dt;
		if ( this.lit.size ) {

			for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
			this.dirty = true;

		}

		if ( ! this.active ) return;
		// the scan ring turns while scans run ( 6 Hz ), and toggles follow the model
		this._acc += dt;
		if ( this._acc < 1 / 6 ) return;
		this._acc = 0;
		if ( this.model.rev !== this._rev || this._busy() ) { this._rev = this.model.rev; this.dirty = true; }

	}

	_busy() { return this.model.list.some( ( e ) => { const s = scanState( e.info )[ 0 ]; return s === 1 || s === 2; } ); }

	_keyAt( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( const k of this.keys ) {

			if ( k.round ? Math.hypot( x - k.cx, y - k.cy ) <= k.round + 4 : x >= k.x - 3 && x <= k.x + k.w + 3 && y >= k.y - 3 && y <= k.y + k.h + 3 ) return k;

		}

		return null;

	}

	hover( u, v ) {

		const k = u >= 0 && v >= 0 && u <= 1 && v <= 1 ? this._keyAt( u, v ) : null;
		const id = k ? k.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	// a tap works the key's action. Always answers ( a tap on the desk never zooms the view onto it )
	hit( u, v ) {

		const k = this._keyAt( u, v );
		if ( ! k ) return { survey: true };
		this.lit.set( k.id, 0.35 );
		this.model.refresh();
		const a = this.model.act( k.id );
		this.dirty = true;
		return { survey: true, key: k.id, ...( a || {} ) };

	}

	wheel() { return false; }
	key( e ) { return this.model.key( e ); }

	paint( ctx ) {

		const W = this.width, H = this.height, m = this.model, app = m.app, sel = m.selected();
		// the projection's field and the three clusters' outlines
		ctx.fillStyle = 'rgba(20,80,110,0.16)';
		ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)'; ctx.lineWidth = 2;
		ctx.strokeRect( 10, 8, W - 20, H - 16 );
		for ( const [ title, x0, x1 ] of [ [ 'CONTACT', 28, 408 ], [ 'SCAN', 418, 702 ], [ 'COURSE · RANGE · ANOMALY', 728, 1092 ] ] ) {

			ctx.strokeStyle = 'rgba(110,205,245,0.3)'; ctx.lineWidth = 1.5;
			rr( ctx, x0, 24, x1 - x0, H - 44, 12 ); ctx.stroke();
			ctx.fillStyle = 'rgba(150,220,245,0.8)'; ctx.font = mono( 15, 600 ); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
			ctx.letterSpacing = '2px'; ctx.fillText( title, x0 + 14, 52 ); ctx.letterSpacing = '0px';

		}

		const busy = this._busy();
		const on = ( id ) => id.startsWith( 'f:' ) ? m.filter === id.slice( 2 ) : id === 'plot' ? !! ( sel && app && app.course === sel.name ) : id === 'zauto' ? m.zoom === 0 : false;
		for ( const k of this.keys ) {

			const glow = ( this.lit.get( k.id ) || 0 ) / 0.35, hov = this.hoverId === k.id, o = on( k.id );
			const big = k.id === 'scan' || k.id === 'plot';
			ctx.fillStyle = o ? `rgba(255,193,99,${ 0.2 + 0.5 * glow })` : `rgba(${ 40 + 180 * glow },${ 140 + 110 * glow },${ 190 + 65 * glow },${ 0.12 + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( big ? 0.06 : 0 ) })`;
			if ( k.round ) { ctx.beginPath(); ctx.arc( k.cx, k.cy, k.round, 0, Math.PI * 2 ); } else rr( ctx, k.x, k.y, k.w, k.h, 10 );
			ctx.fill();
			ctx.strokeStyle = glow > 0 ? 'rgba(200,250,255,0.95)' : o ? 'rgba(255,200,120,0.95)' : hov ? 'rgba(160,235,255,0.8)' : big ? 'rgba(140,240,255,0.8)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = big ? 3 : 2;
			ctx.stroke();
			const cx = k.round ? k.cx : k.x + k.w / 2, cy = k.round ? k.cy : k.y + k.h / 2;
			ctx.fillStyle = glow > 0 ? '#ffffff' : o ? '#ffd890' : '#bdeeff';
			ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			ctx.font = mono( k.label.length > 5 ? 18 : k.label.length > 2 ? 24 : 32, 600 );
			ctx.fillText( k.label, cx, cy + ( k.round ? - 6 : 2 ) );
			ctx.font = mono( 13, 400 ); ctx.fillStyle = 'rgba(160,220,240,0.75)';
			if ( k.round ) ctx.fillText( k.legend, cx, cy + 34 );
			else { ctx.textAlign = 'right'; ctx.fillText( k.legend, k.x + k.w - 9, k.y + 14 ); }

		}

		// the SCAN key's ring: ticks round it, turning while scans run; the target's name under the word
		const s = this.keys.find( ( k ) => k.id === 'scan' ), a0 = busy ? this.t * 2.2 : 0;
		ctx.strokeStyle = busy ? 'rgba(255,200,120,0.9)' : 'rgba(140,240,255,0.6)'; ctx.lineWidth = 3;
		for ( let i = 0; i < 24; i ++ ) {

			const a = a0 + i / 24 * Math.PI * 2, r0 = s.round + 8, r1 = s.round + ( i % 6 ? 14 : 22 );
			ctx.beginPath(); ctx.moveTo( s.cx + Math.cos( a ) * r0, s.cy + Math.sin( a ) * r0 ); ctx.lineTo( s.cx + Math.cos( a ) * r1, s.cy + Math.sin( a ) * r1 ); ctx.stroke();

		}

		ctx.font = mono( 14, 500 ); ctx.fillStyle = sel ? 'rgba(255,215,150,0.9)' : 'rgba(150,220,245,0.6)'; ctx.textAlign = 'center';
		const name = sel ? sel.name : 'no target';
		ctx.fillText( name.length > 14 ? name.slice( 0, 13 ) + '…' : name, s.cx, s.cy + 18 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

}
