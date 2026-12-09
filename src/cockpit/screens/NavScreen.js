import { C, Screen, text, fit, font } from './theme.js';

const S = 4;
const CX = 127, CY = 42;
const SQ = 22 / 96;

// Plot radius in screen units from a radius in M: log scale, 2 M at 12, 40 M at 96.
export const plotRadius = ( r ) => Math.max( 12, Math.min( 100, 12 + 84 * Math.log( Math.max( r, 0.01 ) / 2 ) / Math.log( 20 ) ) );

const place = ( b ) => {

	const rho = plotRadius( b.r );
	return [ CX + rho * Math.cos( b.angle ), CY + rho * SQ * Math.sin( b.angle ) ];

};

export class NavScreen extends Screen {

	constructor() {

		super( 1016, 296 );
		this.course = null;
		this.bodies = [];
		this.ship = { angle: 3.4, r: 12, heading: NaN };
		this.selected = null;
		this.readout = '';
		this.system = '';

	}

	setSelected( name ) {

		const v = name || null;
		if ( v === this.selected ) return;
		this.selected = v;
		this.dirty = true;

	}

	// the bottom line's right side ( distance and bearing to the course or the selected planet ) and the system's name
	setReadout( str, system = this.system ) {

		if ( str === this.readout && system === this.system ) return;
		this.readout = str;
		this.system = system;
		this.dirty = true;

	}

	setCourse( name ) {

		const v = name || null;
		if ( v === this.course ) return;
		this.course = v;
		this.dirty = true;

	}

	setBodies( list ) {

		this.bodies = list || [];
		this.dirty = true;

	}

	setShip( ship ) {

		this.ship = ship;
		this.dirty = true;

	}

	paint( ctx ) {

		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( S, S );

		text( ctx, 'NAV', 8, 12, { size: 6, color: C.dim, ls: 1 } );
		if ( this.system ) { ctx.font = font( 5.5 ); text( ctx, fit( ctx, this.system.toUpperCase() + ' SYSTEM', 90 ), 246, 12, { size: 5.5, color: C.dim, align: 'right', ls: 0.6 } ); }

		ctx.save();
		ctx.translate( CX, CY );
		ctx.lineWidth = 1;
		ctx.strokeStyle = C.rule;
		ctx.beginPath(); ctx.ellipse( 0, 0, 96, 22, 0, 0, Math.PI * 2 ); ctx.stroke();
		ctx.strokeStyle = C.ring;
		ctx.beginPath(); ctx.ellipse( 0, 0, 66, 15, 0, 0, Math.PI * 2 ); ctx.stroke();
		ctx.globalAlpha = 0.7;
		ctx.strokeStyle = C.amber;
		ctx.beginPath(); ctx.ellipse( 0, 0, 24, 4, 0, 0, Math.PI * 2 ); ctx.stroke();
		ctx.globalAlpha = 1;
		ctx.restore();

		// the hole: black disk with a faint cyan rim
		ctx.fillStyle = '#000';
		ctx.globalAlpha = 1;
		ctx.beginPath(); ctx.arc( CX, CY, 7, 0, Math.PI * 2 ); ctx.fill();
		ctx.globalAlpha = 0.7;
		ctx.strokeStyle = C.text;
		ctx.lineWidth = 1;
		ctx.stroke();
		ctx.globalAlpha = 1;

		let target = null, sel = null;
		for ( const b of this.bodies ) {

			const [ x, y ] = place( b );
			if ( this.course && b.name && b.name === this.course ) target = [ x, y ];
			if ( this.selected && b.name && b.name === this.selected ) sel = [ x, y ];
			ctx.fillStyle = b.fork ? C.ring : C.dim;
			ctx.beginPath(); ctx.arc( x, y, 2, 0, Math.PI * 2 ); ctx.fill();

		}

		if ( sel ) {

			// the selected planet ( the holo HUD's and the site's pick ): a bright dot in brackets
			ctx.fillStyle = C.bright;
			ctx.beginPath(); ctx.arc( sel[ 0 ], sel[ 1 ], 2.2, 0, Math.PI * 2 ); ctx.fill();
			ctx.strokeStyle = C.text;
			ctx.lineWidth = 0.8;
			const [ x, y ] = sel, a = 4.5, b = 1.6;
			ctx.beginPath();
			ctx.moveTo( x - a + b, y - a ); ctx.lineTo( x - a, y - a ); ctx.lineTo( x - a, y + a ); ctx.lineTo( x - a + b, y + a );
			ctx.moveTo( x + a - b, y - a ); ctx.lineTo( x + a, y - a ); ctx.lineTo( x + a, y + a ); ctx.lineTo( x + a - b, y + a );
			ctx.stroke();

		}

		const ship = this.ship ? place( this.ship ) : null;
		if ( ship ) {

			// the craft, with a short tick along its heading ( the nose projected on the disk plane, squashed like the plot )
			const h = this.ship.heading;
			if ( Number.isFinite( h ) ) {

				const hx = Math.cos( h ), hy = SQ * Math.sin( h ), hl = 7 / Math.max( 1e-6, Math.hypot( hx, hy ) );
				ctx.strokeStyle = C.text;
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.moveTo( ship[ 0 ], ship[ 1 ] );
				ctx.lineTo( ship[ 0 ] + hx * hl, ship[ 1 ] + hy * hl );
				ctx.stroke();

			}

			ctx.fillStyle = C.text;
			ctx.beginPath(); ctx.arc( ship[ 0 ], ship[ 1 ], 2.5, 0, Math.PI * 2 ); ctx.fill();

		}

		if ( this.course && target ) {

			ctx.strokeStyle = C.amber;
			ctx.lineWidth = 1;
			ctx.beginPath(); ctx.arc( target[ 0 ], target[ 1 ], 6, 0, Math.PI * 2 ); ctx.stroke();
			if ( ship ) {

				ctx.setLineDash( [ 3, 3 ] );
				ctx.beginPath();
				ctx.moveTo( ship[ 0 ], ship[ 1 ] );
				ctx.quadraticCurveTo( ( ship[ 0 ] + target[ 0 ] ) / 2, ( ship[ 1 ] + target[ 1 ] ) / 2 - 24, target[ 0 ], target[ 1 ] );
				ctx.stroke();
				ctx.setLineDash( [] );

			}

		}

		ctx.font = font( 6 );
		const rw = this.readout ? ctx.measureText( this.readout ).width + 8 : 0;
		if ( this.readout ) text( ctx, this.readout, 246, 68, { size: 6, color: C.text, align: 'right' } );
		ctx.font = font( 6 );
		if ( this.course ) text( ctx, fit( ctx, 'COURSE ' + this.course.toUpperCase(), 238 - rw ), 8, 68, { size: 6, color: C.amber } );
		else if ( this.selected ) text( ctx, fit( ctx, 'SELECTED ' + this.selected.toUpperCase(), 238 - rw ), 8, 68, { size: 6, color: C.text } );
		else text( ctx, 'NO COURSE SET', 8, 68, { size: 6, color: C.dim } );

	}

}
