// The science station's screen base: a cockpit Screen ( theme.js: canvas, res, draw() ) that repaints at a modest rate while the
// deck is active, with a row of buttons the pointer can hover and press. Layout units are the screen's width x height; hit( u, v )
// and hover( u, v ) take the quad's 0..1 coordinates.

import { Screen, C, text, font, fit } from '../cockpit/screens/theme.js';

export { C, text, font, fit };

// the holo browser's glass ( BrowserScreen ): every fill is light with an alpha, as the pane is a hologram ( additive, the canvas'
// alpha its strength ): a faint cyan field, brighter boxes and rules, the text near white
export const SC = {
	...C,
	bg: 'rgba(14,58,84,0.42)', text: '#c4efff', dim: '#7fb8d2', bright: '#eefbff', amber: '#ffc46b',
	selBg: 'rgba(40,130,175,0.62)', btnBg: 'rgba(40,120,160,0.30)', btnHover: 'rgba(60,160,210,0.45)', btnBorder: 'rgba(110,205,245,0.6)', primaryBorder: 'rgba(255,190,90,0.75)',
	rule: 'rgba(110,210,255,0.38)', ruleHi: 'rgba(140,225,255,0.7)', edge: 'rgba(120,220,255,0.55)',
	panel: 'rgba(20,70,100,0.5)', grid: 'rgba(90,180,230,0.16)', gridHi: 'rgba(110,205,245,0.3)', trace: '#8fecff', ref: '#ffc46b', line: '#ff8a7b', emit: '#9dffbe',
	good: '#6fe08a', warn: '#ffc46b', bad: '#ff7070', exotic: '#e0aaff', beam: '#ffe27a',
};

export class SciScreen extends Screen {

	constructor( deck, w, h, hz = 12 ) {

		super( w, h );
		this.deck = deck;
		this.hz = hz;
		this._acc = 1;
		this.buttons = [];
		this.hoverBtn = null;
		this.hoverPt = null; // [ x, y ] layout px of the pointer, or null

	}

	get sky() { return this.deck.sky; }

	// every frame: cheap. At hz ( only while the deck is active ) it runs tick() and marks the canvas for a repaint
	update( dt ) {

		if ( ! this.deck.active ) return;
		this._acc += dt;
		if ( this._acc < 1 / this.hz ) return;
		const step = Math.min( 0.5, this._acc );
		this._acc = 0;
		this.deck._refresh( step );
		this.tick( step );
		this.dirty = true;

	}

	tick() {}

	btn( id, x, y, w, h, label, opts = {} ) {

		const b = { id, x, y, w, h, label, ...opts };
		this.buttons.push( b );
		return b;

	}

	drawButtons( ctx ) {

		for ( const b of this.buttons ) {

			if ( b.hidden ) continue;
			const hov = this.hoverBtn === b.id, on = !! b.on;
			ctx.fillStyle = b.disabled ? 'rgba(40,120,160,0.12)' : on ? SC.selBg : hov ? SC.btnHover : SC.btnBg;
			rr( ctx, b.x, b.y, b.w, b.h, 4 ); ctx.fill();
			ctx.strokeStyle = on ? SC.amber : b.disabled ? 'rgba(110,205,245,0.25)' : b.primary ? SC.primaryBorder : hov ? SC.ruleHi : SC.btnBorder;
			ctx.lineWidth = on ? 1.5 : 1;
			rr( ctx, b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, 4 ); ctx.stroke();
			const size = b.size || Math.min( 11, Math.floor( b.h * 0.55 ) );
			ctx.font = font( size, 500 );
			text( ctx, fit( ctx, b.label, b.w - 6 ), b.x + b.w / 2, b.y + b.h / 2 + size * 0.36, { size, color: b.disabled ? SC.dim : on ? SC.amber : hov ? SC.bright : SC.text, align: 'center', weight: 500 } );

		}

	}

	btnAt( x, y ) {

		for ( const b of this.buttons ) if ( ! b.hidden && ! b.disabled && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ) return b;
		return null;

	}

	hover( u, v ) {

		if ( u < 0 || v < 0 || u > 1 || v > 1 ) {

			if ( this.hoverBtn !== null || this.hoverPt ) { this.hoverBtn = null; this.hoverPt = null; this.dirty = true; }
			return;

		}

		const x = u * this.width, y = v * this.height;
		const b = this.btnAt( x, y );
		this.hoverBtn = b ? b.id : null;
		this.hoverPt = [ x, y ];
		this.onHover( x, y );
		this.dirty = true;

	}

	onHover() {}

	hit( u, v ) {

		const x = u * this.width, y = v * this.height;
		const b = this.btnAt( x, y );
		const a = b ? this.press( b ) : this.click( x, y );
		this.dirty = true;
		return a || null;

	}

	press() { return null; }
	click() { return null; }
	wheel() {}

	// a titled frame: the panel background, a 1 px rule, the title at top left
	frame( ctx, x, y, w, h, title, right ) {

		ctx.fillStyle = SC.panel;
		ctx.fillRect( x, y, w, h );
		ctx.strokeStyle = SC.rule;
		ctx.lineWidth = 1;
		ctx.strokeRect( x + 0.5, y + 0.5, w - 1, h - 1 );
		if ( title ) text( ctx, title, x + 6, y + 12, { size: 9, color: SC.dim, ls: 1.2, weight: 500 } );
		if ( right ) text( ctx, right, x + w - 6, y + 12, { size: 9, color: SC.dim, align: 'right' } );

	}

	// the pane's field: the faint glass over the whole canvas and a bright margin line, as the holo browser's pane
	field( ctx ) {

		ctx.fillStyle = SC.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.strokeStyle = SC.edge;
		ctx.lineWidth = 1.5;
		ctx.strokeRect( 1.5, 1.5, this.width - 3, this.height - 3 );

	}

	// the screen's header bar: instrument name left, the target right
	header( ctx, name, sub ) {

		this.field( ctx );
		text( ctx, name, 10, 17, { size: 12, color: SC.amber, ls: 2, weight: 600 } );
		if ( sub ) {

			ctx.font = font( 10 );
			text( ctx, fit( ctx, sub, this.width * 0.62 ), this.width - 10, 17, { size: 10, color: SC.text, align: 'right' } );

		}

		ctx.fillStyle = SC.rule;
		ctx.fillRect( 8, 23, this.width - 16, 1 );

	}

}

// false-colour palettes: t 0..1 -> [ r, g, b ] 0..255 ( into out when given: the per-pixel loops pass one reused array )
const ramp = ( stops ) => ( t, out ) => {

	t = Math.max( 0, Math.min( 1, t ) ) * ( stops.length - 1 );
	const i = Math.min( stops.length - 2, Math.floor( t ) ), f = t - i, a = stops[ i ], b = stops[ i + 1 ];
	const o = out || [ 0, 0, 0 ];
	o[ 0 ] = a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * f; o[ 1 ] = a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * f; o[ 2 ] = a[ 2 ] + ( b[ 2 ] - a[ 2 ] ) * f;
	return o;

};

export const PALETTES = {
	IRON: ramp( [ [ 0, 0, 4 ], [ 40, 11, 84 ], [ 120, 28, 109 ], [ 190, 55, 82 ], [ 237, 105, 37 ], [ 251, 180, 26 ], [ 252, 255, 164 ] ] ),
	GREY: ramp( [ [ 0, 0, 0 ], [ 255, 255, 255 ] ] ),
	RAINBOW: ramp( [ [ 20, 10, 80 ], [ 0, 70, 200 ], [ 0, 180, 200 ], [ 60, 210, 80 ], [ 240, 220, 40 ], [ 245, 120, 20 ], [ 220, 20, 30 ], [ 255, 230, 230 ] ] ),
	PHOSPHOR: ramp( [ [ 0, 6, 4 ], [ 0, 60, 30 ], [ 40, 170, 90 ], [ 170, 255, 190 ], [ 240, 255, 245 ] ] ),
};

// the radio maps' palette ( deep blue to white-hot )
export const RADIO = ramp( [ [ 2, 6, 20 ], [ 10, 30, 80 ], [ 20, 90, 150 ], [ 40, 170, 190 ], [ 180, 230, 160 ], [ 255, 230, 110 ], [ 255, 140, 60 ], [ 255, 245, 240 ] ] );

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}
