// The crew stations' screen base: a cockpit Screen ( theme.js: canvas, res, draw() ) that ticks at a modest rate while its station is
// active ( someone sits, stands or walks near it ), with buttons and clickable rows the pointer can hover and press. Layout units are
// the screen's 720 x 400; hit( u, v ) and hover( u, v ) take the quad's 0..1 coordinates. A screen's action ( press / click ) works
// the app through its public calls and returns { op, ... } for the record ( action.zoom: zoom onto the screen ).

import { Screen, C, text, font, fit } from '../screens/theme.js';

export { C, text, font, fit };

export const W = 720, H = 400;

export const K = {
	...C,
	panel: '#041824', grid: '#0d2c3d', good: '#4fc46a', warn: '#f0a432', bad: '#ff5d5d', cyan: '#7fe3ff', violet: '#c29bff',
	head: '#06202e', rowHover: '#0a2a3b', rowSel: '#0c3147',
};

export const num = ( n ) => n == null || ! Number.isFinite( n ) ? '--' : Math.abs( n ) >= 1e4 ? ( n / 1e3 ).toFixed( Math.abs( n ) >= 1e5 ? 0 : 1 ) + 'k' : String( Math.round( n ) );

export const ago = ( t, now = Date.now() ) => {

	if ( ! t ) return '--';
	const s = Math.max( 0, ( now - t ) / 1000 );
	return s < 90 ? Math.round( s ) + 's' : s < 5400 ? Math.round( s / 60 ) + 'm' : s < 172800 ? Math.round( s / 3600 ) + 'h' : s < 5184000 ? Math.round( s / 86400 ) + 'd' : s < 63072000 ? Math.round( s / 2628000 ) + 'mo' : ( s / 31536000 ).toFixed( 1 ) + 'y';

};

export class CrewScreen extends Screen {

	constructor( deck, title, hz = 6 ) {

		super( W, H );
		this.deck = deck;
		this.title = title;
		this.hz = hz;
		this.active = false;
		this._acc = 1;
		this.buttons = [];
		this.rows = []; // clickable regions painted this frame: { id, x, y, w, h, data }
		this.hoverId = null;
		this.selId = null;

	}

	get app() { return this.deck.app; }

	setActive( on ) {

		if ( on === this.active ) return;
		this.active = on;
		if ( on ) { this._acc = 1; this.dirty = true; }

	}

	// every frame, cheap: at hz ( only while active ) it runs tick() and marks the canvas for a repaint
	update( dt ) {

		if ( ! this.active ) return;
		this._acc += dt;
		if ( this._acc < 1 / this.hz ) return;
		const step = Math.min( 1, this._acc );
		this._acc = 0;
		try { this.tick( step ); } catch ( e ) { this.error = e.message; }
		this.dirty = true;

	}

	tick() {}

	btn( id, x, y, w, h, label, opts = {} ) {

		const b = { id, x, y, w, h, label, ...opts };
		this.buttons.push( b );
		return b;

	}

	button( id ) { return this.buttons.find( ( b ) => b.id === id ); }

	// a clickable row ( registered while painting )
	row( id, x, y, w, h, data ) {

		this.rows.push( { id, x, y, w, h, data } );
		const hov = this.hoverId === id, sel = this.selId === id;
		if ( hov || sel ) { this._ctx.fillStyle = sel ? K.rowSel : K.rowHover; this._ctx.fillRect( x, y, w, h ); }
		if ( sel ) { this._ctx.fillStyle = K.amber; this._ctx.fillRect( x, y, 2, h ); }

	}

	paint( ctx ) {

		this._ctx = ctx;
		this.rows.length = 0;
		ctx.fillStyle = K.bg;
		ctx.fillRect( 0, 0, W, H );
		this.body( ctx );
		this.drawButtons( ctx );
		if ( this.error ) text( ctx, 'fault: ' + this.error, W - 10, H - 8, { size: 8, color: K.bad, align: 'right' } );

	}

	body() {}

	// the header bar: the station's name, a subtitle at the right, a 1 px rule
	header( ctx, sub, status ) {

		ctx.fillStyle = K.head;
		ctx.fillRect( 0, 0, W, 30 );
		ctx.fillStyle = K.amber;
		ctx.fillRect( 0, 0, 4, 30 );
		text( ctx, this.title, 14, 20, { size: 13, color: K.amber, ls: 2.5, weight: 600 } );
		ctx.font = font( 13, 600 );
		const tw = ctx.measureText( this.title ).width + 2.5 * this.title.length + 18;
		if ( sub ) { ctx.font = font( 10 ); text( ctx, fit( ctx, sub, W - tw - 150 ), 14 + tw, 20, { size: 10, color: K.text } ); }
		if ( status ) text( ctx, status[ 0 ], W - 12, 20, { size: 9, color: status[ 1 ] || K.dim, align: 'right', ls: 1 } );
		ctx.fillStyle = K.rule;
		ctx.fillRect( 0, 30, W, 1 );

	}

	// a titled panel
	frame( ctx, x, y, w, h, title, right ) {

		ctx.fillStyle = K.panel;
		ctx.fillRect( x, y, w, h );
		ctx.strokeStyle = K.rule;
		ctx.lineWidth = 1;
		ctx.strokeRect( x + 0.5, y + 0.5, w - 1, h - 1 );
		if ( title ) text( ctx, title, x + 8, y + 14, { size: 8, color: K.dim, ls: 1.4, weight: 500 } );
		if ( right ) { ctx.font = font( 8 ); text( ctx, fit( ctx, right, w * 0.6 ), x + w - 8, y + 14, { size: 8, color: K.dim, align: 'right' } ); }

	}

	// a horizontal gauge: label, value text, fill 0..1, colour
	gauge( ctx, x, y, w, label, value, k, col = K.cyan ) {

		text( ctx, label, x, y, { size: 8, color: K.dim, ls: 1 } );
		ctx.font = font( 10, 500 );
		text( ctx, value, x + w, y, { size: 10, color: K.bright, align: 'right', weight: 500 } );
		ctx.fillStyle = K.track;
		ctx.fillRect( x, y + 5, w, 5 );
		const f = Math.max( 0, Math.min( 1, Number.isFinite( k ) ? k : 0 ) );
		ctx.fillStyle = col;
		ctx.fillRect( x, y + 5, w * f, 5 );
		ctx.fillStyle = K.bg;
		for ( let i = 1; i < 10; i ++ ) ctx.fillRect( x + w * i / 10, y + 5, 1, 5 );

	}

	// a sparkline of the values in v ( oldest first ) in a box, scaled to lo..hi ( or the data's range )
	spark( ctx, x, y, w, h, v, col = K.cyan, lo, hi ) {

		ctx.strokeStyle = K.grid;
		ctx.lineWidth = 1;
		for ( let i = 1; i < 4; i ++ ) { ctx.beginPath(); ctx.moveTo( x, y + h * i / 4 + 0.5 ); ctx.lineTo( x + w, y + h * i / 4 + 0.5 ); ctx.stroke(); }
		const f = v.filter( Number.isFinite );
		if ( f.length < 2 ) return;
		const a = lo ?? Math.min( ...f ), b = hi ?? Math.max( ...f ), span = b - a || 1;
		ctx.strokeStyle = col;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		let pen = false;
		v.forEach( ( q, i ) => {

			if ( ! Number.isFinite( q ) ) { pen = false; return; }
			const px = x + w * i / Math.max( 1, v.length - 1 ), py = y + h - h * Math.max( 0, Math.min( 1, ( q - a ) / span ) );
			if ( pen ) ctx.lineTo( px, py ); else ctx.moveTo( px, py );
			pen = true;

		} );
		ctx.stroke();

	}

	drawButtons( ctx ) {

		for ( const b of this.buttons ) {

			if ( b.hidden ) continue;
			const hov = this.hoverId === 'btn:' + b.id, on = !! b.on;
			ctx.fillStyle = on ? K.selBg : hov ? K.btnHover : K.btnBg;
			ctx.fillRect( b.x, b.y, b.w, b.h );
			ctx.strokeStyle = on ? K.amber : b.primary ? K.primaryBorder : hov ? K.dim : K.btnBorder;
			ctx.lineWidth = 1;
			ctx.strokeRect( b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1 );
			const size = b.size || 10;
			ctx.font = font( size, 500 );
			text( ctx, fit( ctx, b.label, b.w - 8 ), b.x + b.w / 2, b.y + b.h / 2 + size * 0.36, { size, color: b.disabled ? K.dim : on ? K.amber : hov ? K.bright : K.text, align: 'center', weight: 500 } );

		}

	}

	_at( x, y ) {

		for ( const b of this.buttons ) if ( ! b.hidden && ! b.disabled && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ) return { id: 'btn:' + b.id, b };
		for ( const r of this.rows ) if ( x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h ) return { id: r.id, r };
		return null;

	}

	hover( u, v ) {

		const t = u < 0 || v < 0 || u > 1 || v > 1 ? null : this._at( u * W, v * H );
		const id = t ? t.id : null;
		if ( id !== this.hoverId ) { this.hoverId = id; this.dirty = true; }

	}

	hit( u, v ) {

		const t = this._at( u * W, v * H );
		let a = null;
		try { a = t ? t.b ? this.press( t.b ) : this.pick( t.r ) : null; } catch ( e ) { this.error = e.message; }
		this.dirty = true;
		// a click on nothing in particular zooms onto the screen ( the cockpit does that for a null action )
		return a || null;

	}

	press() { return null; }
	pick() { return null; }

}
