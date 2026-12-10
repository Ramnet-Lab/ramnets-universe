import { font as mono } from '../screens/theme.js';

// The hologram look for canvases drawn through the hologram overlay ( additive: what is dark is see-through, alpha is strength ):
// a translucent cyan field, glowing lines and lettering. Every holo pane and pad paints with these so the stations match.

export const K = {
	field: 'rgba(14,58,84,0.42)', chrome: 'rgba(24,86,120,0.62)', tab: 'rgba(30,104,142,0.5)', tabOn: 'rgba(40,128,170,0.78)', box: 'rgba(40,120,160,0.30)',
	boxHi: 'rgba(60,160,210,0.42)', code: 'rgba(30,96,130,0.36)', rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.6)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', link: '#64d4ff', accent: '#8ff0ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', purple: '#c9a2ff',
	add: 'rgba(80,220,140,0.22)', del: 'rgba(255,110,110,0.2)',
};

// syntax colours ( highlight.js token kinds )
export const TOK = { com: '#6f97aa', str: '#9fe8a8', num: '#ffc98a', kw: '#ff9ed0', type: '#ffd47a', fn: '#c6b4ff', pun: '#9cc3d4', key: '#8ad6ff', head: '#8ff0ff', '': '#d4f2ff' };

export const SANS = ( size, w = 400, it = false ) => `${ it ? 'italic ' : '' }${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;
export const MONO = ( size, w = 400 ) => mono( size, w );

// a rounded rectangle path
export function rr( ctx, x, y, w, h, r ) {

	r = Math.min( r, w / 2, h / 2 );
	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

// a pane's field: the faint tinted fill under everything
export function paneField( ctx, W, H ) {

	ctx.fillStyle = K.field;
	ctx.fillRect( 0, 0, W, H );

}

// a pane's frame, painted last: a brighter edge and corner ticks
export function paneFrame( ctx, W, H ) {

	ctx.strokeStyle = K.ruleHi;
	ctx.lineWidth = 2;
	ctx.strokeRect( 1, 1, W - 2, H - 2 );
	ctx.fillStyle = K.accent;
	for ( const [ x, y, sx, sy ] of [ [ 0, 0, 1, 1 ], [ W, 0, - 1, 1 ], [ 0, H, 1, - 1 ], [ W, H, - 1, - 1 ] ] ) { ctx.fillRect( x, y, sx * 34, sy * 4 ); ctx.fillRect( x, y, sx * 4, sy * 34 ); }

}

// a chrome button ( the browser's toolbar look ): hov / on / dim states
export function button( ctx, x, y, w, h, label, { size = 20, on = false, dim = false, hov = false, fontFn = SANS, w8 = 600 } = {} ) {

	ctx.fillStyle = hov ? K.boxHi : on ? K.tabOn : K.box;
	rr( ctx, x, y, w, h, 7 ); ctx.fill();
	ctx.strokeStyle = hov ? K.ruleHi : K.rule; ctx.lineWidth = 1.5; ctx.stroke();
	ctx.font = fontFn( size, w8 ); ctx.fillStyle = dim ? K.dim : hov ? K.bright : K.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
	ctx.fillText( label, x + w / 2, y + h / 2 + 1 );
	ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

}
