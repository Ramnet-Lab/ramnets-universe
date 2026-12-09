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
export const formatClosing = ( c ) => ! Number.isFinite( c ) ? '' : `${ c >= 0 ? '+' : '-' }${ Math.abs( c ).toFixed( 3 ) } c`;

// Flight readouts: speed ( fraction of c and km/s ), radius, horizon, tide, hull, spin, the proximity bar, and the target line
// ( the laid-in course, else the selected planet, else the hole ): its distance, bearing off the nose and closing speed.
// setFlight takes the values; the screen repaints only when what it prints changes.
export class FlightScreen extends Screen {

	constructor() {

		super( 616, 352 );
		this.f = { speedC: NaN, radiusM: NaN, rHorizon: NaN, tideGPerM: 0, hull: 'OK', spin: 0, proximity: 0, warn: false, status: 'STANDBY',
			target: null, targetDist: NaN, bearing: NaN, closing: NaN, orbitLine: '', orbitKind: '' };
		this.key = '';

	}

	setFlight( f ) {

		Object.assign( this.f, f );
		const v = this.f;
		const key = [ formatSpeed( v.speedC ), formatRadius( v.radiusM ), formatRadius( v.rHorizon ), formatTide( v.tideGPerM ), v.hull, Number( v.spin ).toFixed( 2 ),
			Math.round( v.proximity * 138 ), v.warn, v.status, v.target, formatDist( v.targetDist ), formatBearing( v.bearing ), formatClosing( v.closing ), v.orbitLine, v.orbitKind ].join( '|' );
		if ( key === this.key ) return;
		this.key = key;
		this.dirty = true;

	}

	paint( ctx ) {

		const f = this.f;
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( S, S );

		const val = f.warn ? C.amber : C.text;
		text( ctx, 'FLIGHT', 8, 14, { size: 6, color: C.dim, ls: 1 } );
		text( ctx, f.status, 146, 14, { size: 6, color: f.warn || f.status !== 'FLYING' ? C.amber : C.dim, align: 'right', ls: 0.6 } );

		text( ctx, formatSpeed( f.speedC ), 8, 33, { size: 14, color: val } );
		text( ctx, formatRadius( f.radiusM ), 146, 33, { size: 8, color: val, align: 'right' } );
		text( ctx, formatKms( f.speedC ), 8, 44, { size: 6.2, color: C.dim } );
		text( ctx, `SPIN ${ Number( f.spin ).toFixed( 2 ) }  rH ${ formatRadius( f.rHorizon ).slice( 2 ) }`, 146, 44, { size: 6.2, color: C.dim, align: 'right' } );

		const hullBad = f.hull && f.hull !== 'OK';
		text( ctx, `TIDE ${ formatTide( f.tideGPerM ) } g/m`, 8, 56, { size: 6.2, color: val } );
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
