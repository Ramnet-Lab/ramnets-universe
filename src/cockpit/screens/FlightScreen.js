import { C, Screen, text, fit, font } from './theme.js';

const S = 4;
const C_KMS = 299792.458;

export function formatTide( v ) {

	if ( ! Number.isFinite( v ) ) return '--';
	const a = Math.abs( v );
	if ( a > 9999 ) return v.toExponential( 1 ).replace( 'e+', 'e' );
	if ( a >= 100 ) return v.toFixed( 0 );
	if ( a >= 1 ) return v.toFixed( 2 );
	if ( a >= 0.001 || a === 0 ) return v.toFixed( 3 );
	return v.toExponential( 1 );

}

export const formatSpeed = ( c ) => Number.isFinite( c ) ? `${ c.toFixed( 3 ) } c` : '-.--- c';
export const formatKms = ( c ) => Number.isFinite( c ) ? `${ Math.round( c * C_KMS ).toLocaleString( 'en-US' ) } km/s` : '-- km/s';
export const formatRadius = ( m ) => Number.isFinite( m ) ? `r ${ m < 100 ? m.toFixed( 1 ) : m.toFixed( 0 ) } M` : 'r -- M';
export const formatDist = ( m ) => ! Number.isFinite( m ) ? '--' : m < 10 ? m.toFixed( 2 ) + ' M' : m < 1000 ? m.toFixed( 1 ) + ' M' : m.toExponential( 1 ).replace( 'e+', 'e' ) + ' M';
export const formatBearing = ( d ) => ! Number.isFinite( d ) ? '' : Math.abs( d ) < 0.5 ? '0°' : `${ Math.abs( d ).toFixed( 0 ) }°${ d > 0 ? 'R' : 'L' }`;
export const formatThrottle = ( v ) => {

	if ( ! Number.isFinite( v ) ) return '--%';
	const p = v * 100;
	return `${ p < 10 && Math.abs( p - Math.round( p ) ) > 0.05 ? p.toFixed( 1 ) : Math.round( p ) }%`;

};

// the throttle bar in the title row ( screen units ): filled to the square root of the level, so 1 % to 10 % ( where orbits are flown )
// get room; a click on it sets the level ( the square of where it lands )
const THR = { x: 55, y: 9.5, w: 28, h: 4 };

// time warp: "WARP x10", "WARP x1 AUTO"
export const formatWarp = ( w, auto = false ) => `WARP x${ Number.isFinite( w ) ? w : 1 }${ auto ? ' AUTO' : '' }`;

export const formatClosing = ( c ) => ! Number.isFinite( c ) ? '' : `${ c >= 0 ? '+' : '-' }${ Math.abs( c ).toFixed( 3 ) } c`;

// Flight readouts: speed ( fraction of c and km/s ), radius, horizon, tide, hull, spin, the proximity bar, and the target line
// ( the laid-in course, else the selected planet, else the hole ): its distance, bearing off the nose and closing speed. The title row
// carries the throttle: the set level as a bar and a percentage ( amber with Caps Lock's fine tenth ), lit while the engine fires.
// setFlight takes the values; the screen repaints only when what it prints changes.
export class FlightScreen extends Screen {

	constructor() {

		super( 616, 352 );
		this.f = { speedC: NaN, radiusM: NaN, rHorizon: NaN, tideGPerM: 0, hull: 'OK', spin: 0, proximity: 0, warn: false, status: 'STANDBY',
			target: null, targetDist: NaN, bearing: NaN, closing: NaN, orbitLine: '', orbitKind: '', throttle: NaN, fine: false, firing: false, warp: 1, autoWarp: false };
		this.key = '';

	}

	setFlight( f ) {

		Object.assign( this.f, f );
		const v = this.f;
		const key = [ formatSpeed( v.speedC ), formatRadius( v.radiusM ), formatRadius( v.rHorizon ), v.star ? 1 : 0, formatTide( v.tideGPerM ), v.hull, Number( v.spin ).toFixed( 2 ),
			Math.round( v.proximity * 138 ), v.warn, v.status, v.target, formatDist( v.targetDist ), formatBearing( v.bearing ), formatClosing( v.closing ), v.orbitLine, v.orbitKind, formatThrottle( v.throttle ), v.fine, v.firing, formatWarp( v.warp, v.autoWarp ) ].join( '|' );
		if ( key === this.key ) return;
		this.key = key;
		this.dirty = true;

	}

	// a click on the throttle bar ( a little slack around it ) sets the level, to the whole percent
	hit( u, v ) {

		const x = u * this.width / S, y = v * this.height / S;
		if ( ! Number.isFinite( this.f.throttle ) || x < THR.x - 3 || x > THR.x + THR.w + 3 || y < THR.y - 3 || y > THR.y + THR.h + 3 ) return null;
		const k = Math.max( 0, Math.min( 1, ( x - THR.x ) / THR.w ) );
		return { type: 'throttle', level: Math.max( 0.01, Math.round( k * k * 100 ) / 100 ) };

	}

	// where a level sits on the bar, in u, v ( tests and shots )
	throttleUV( level ) {

		return { u: ( THR.x + THR.w * Math.sqrt( level ) ) * S / this.width, v: ( THR.y + THR.h / 2 ) * S / this.height };

	}

	paint( ctx ) {

		const f = this.f;
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( S, S );

		const val = f.warn ? C.amber : C.text;
		text( ctx, 'FLIGHT', 8, 14, { size: 6, color: C.dim, ls: 1 } );
		text( ctx, f.status, 146, 14, { size: 6, color: f.warn || f.status !== 'FLYING' ? C.amber : C.dim, align: 'right', ls: 0.6 } );

		// the throttle: THR, the bar, the level ( with Caps Lock a tenth of the bar's, in amber )
		if ( Number.isFinite( f.throttle ) ) {

			const col = f.fine ? C.amber : f.firing ? C.bright : C.text;
			text( ctx, 'THR', THR.x - 2, 14, { size: 4.6, color: C.dim, align: 'right' } );
			ctx.fillStyle = C.track;
			ctx.fillRect( THR.x, THR.y, THR.w, THR.h );
			ctx.fillStyle = col;
			ctx.fillRect( THR.x, THR.y, THR.w * Math.sqrt( Math.max( 0, Math.min( 1, f.throttle ) ) ), THR.h );
			text( ctx, formatThrottle( f.fine ? f.throttle / 10 : f.throttle ), THR.x + THR.w + 2, 14, { size: 5.2, color: col } );

		}

		text( ctx, formatSpeed( f.speedC ), 8, 33, { size: 14, color: val } );
		text( ctx, formatRadius( f.radiusM ), 146, 33, { size: 8, color: val, align: 'right' } );
		text( ctx, formatKms( f.speedC ), 8, 44, { size: 6.2, color: C.dim } );
		text( ctx, `SPIN ${ Number( f.spin ).toFixed( 2 ) }  ${ f.star ? 'R*' : 'rH' } ${ formatRadius( f.rHorizon ).slice( 2 ) }`, 146, 44, { size: 6.2, color: C.dim, align: 'right' } );

		const hullBad = f.hull && f.hull !== 'OK';
		text( ctx, `TIDE ${ formatTide( f.tideGPerM ) } g/m`, 8, 56, { size: 6.2, color: val } );
		text( ctx, formatWarp( f.warp, f.autoWarp ), 100, 56, { size: 6.2, color: f.warp > 1 ? C.amber : C.dim, align: 'center' } );
		text( ctx, `HULL ${ f.hull }`, 146, 56, { size: 6.2, color: hullBad || f.warn ? C.amber : C.dim, align: 'right' } );

		ctx.fillStyle = C.track;
		ctx.fillRect( 8, 61, 138, 3 );
		ctx.fillStyle = val;
		ctx.fillRect( 8, 61, 138 * Math.max( 0, Math.min( 1, f.proximity || 0 ) ), 3 );

		// the target line ( the orbit game's line instead while the autopilot flies, a burn is near or a goal was reached )
		ctx.fillStyle = C.rule;
		ctx.fillRect( 8, 68, 138, 0.5 );
		if ( f.orbitLine ) {

			ctx.font = font( 5.2 );
			text( ctx, fit( ctx, f.orbitLine.toUpperCase(), 138 ), 8, 79, { size: 5.2, color: f.orbitKind === 'success' ? C.bright : C.amber } );
			return;

		}

		const right = [ formatBearing( f.bearing ), formatClosing( f.closing ) ].filter( Boolean ).join( '  ' );
		text( ctx, right, 146, 80, { size: 6.2, color: C.text, align: 'right' } );
		ctx.font = font( 6.2 );
		const room = 138 - ctx.measureText( right ).width - 6;
		const left = f.target ? `${ f.target.toUpperCase() } ${ formatDist( f.targetDist ) }` : 'NO TARGET';
		text( ctx, fit( ctx, left, room ), 8, 80, { size: 6.2, color: f.target ? C.amber : C.dim } );

	}

}
