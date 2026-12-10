import { C, Screen, text, font } from './theme.js';

const p2 = ( v ) => String( v ).padStart( 2, '0' );

// 872 -> "00:14:32"; 274328 with plus -> "+3d 04:12:08"; tenths: 4.36 -> "00:00:04.3"
export function formatClock( seconds, plus = false, tenths = false ) {

	const v = Number.isFinite( seconds ) ? Math.max( 0, seconds ) : 0;
	const s = Math.floor( v );
	const d = Math.floor( s / 86400 );
	let body = `${ p2( Math.floor( s / 3600 ) % 24 ) }:${ p2( Math.floor( s / 60 ) % 60 ) }:${ p2( s % 60 ) }`;
	if ( tenths && d === 0 ) body += '.' + Math.min( 9, Math.floor( ( v - s ) * 10 ) );
	return ( plus ? '+' : '' ) + ( d > 0 ? `${ d }d ${ body }` : body );

}

// dt / dtau: "x1.000", "x14.2", "x1.2e4"
export function formatDilation( k ) {

	if ( ! Number.isFinite( k ) || k <= 0 ) return 'x -.---';
	if ( k < 10 ) return 'x' + k.toFixed( 3 );
	if ( k < 1000 ) return 'x' + k.toFixed( 1 );
	return 'x' + k.toExponential( 1 ).replace( 'e+', 'e' );

}

const LEFT = 26, LEFT_W = 112; // logical px ( canvas / 4 ): the canvas is 298 wide
const RIGHT_X = 166, RIGHT_W = 112;

// Two clocks: the ship's proper time and the outside ( distant observer's ) time, tenths of a second while under a day, and
// the time dilation factor dt / dtau between them. setClocks repaints only when a printed digit changes.
export class ClocksScreen extends Screen {

	constructor() {

		super( 1192, 248 );
		this.tenths = false;
		this.ship = formatClock( 872 );
		this.outside = formatClock( 11528, true );
		this.dilation = '';
		this.warp = '';

	}

	// warp: the time warp both clocks run at ( printed from x2 up, or with auto-warp on )
	setClocks( shipSeconds, outsideSeconds, dilation, warp = 1, autoWarp = false ) {

		const a = formatClock( shipSeconds, false, this.tenths ), b = formatClock( outsideSeconds, true, this.tenths );
		const k = dilation === undefined ? '' : formatDilation( dilation );
		const w = warp > 1 || autoWarp ? `WARP x${ warp }${ autoWarp ? ' AUTO' : '' }` : '';
		if ( a === this.ship && b === this.outside && k === this.dilation && w === this.warp ) return;
		this.ship = a;
		this.outside = b;
		this.dilation = k;
		this.warp = w;
		this.dirty = true;

	}

	paint( ctx ) {

		// only the numerals changed since the last paint ( the tenths tick ): the upload can skip the rest, which repaints the same
		const p = this._painted;
		if ( p && p.warp === this.warp && p.dilation === this.dilation ) this.dirtyRect = [ ( LEFT - 6 ) * 4, 22 * 4, ( RIGHT_X + RIGHT_W - LEFT + 12 ) * 4, this.height - 22 * 4 ];
		this._painted = { warp: this.warp, dilation: this.dilation };
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( 4, 4 );
		// the bezel lip hides a few pixels at each edge and the glass is viewed at a slant: a wide safe margin on every side
		text( ctx, 'SHIP', LEFT, 17, { size: 6, color: C.dim, ls: 1 } );
		if ( this.warp ) text( ctx, this.warp, LEFT + LEFT_W, 17, { size: 6, color: C.amber, align: 'right' } );
		text( ctx, 'OUTSIDE', RIGHT_X, 17, { size: 6, color: C.dim, ls: 1 } );
		if ( this.dilation ) text( ctx, 'dt/dτ ' + this.dilation, RIGHT_X + RIGHT_W, 17, { size: 6, color: C.amber, align: 'right' } );
		this.numerals( ctx, this.ship, LEFT, LEFT_W, C.text );
		this.numerals( ctx, this.outside, RIGHT_X, RIGHT_W, C.amber );

	}

	numerals( ctx, str, x, maxW, color ) {

		let size = 19;
		ctx.font = font( size );
		const w = ctx.measureText( str ).width;
		if ( w > maxW ) size = Math.floor( size * maxW / w * 10 ) / 10;
		text( ctx, str, x, 47, { size, color } );

	}

}
