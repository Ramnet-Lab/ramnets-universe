import { C, Screen, text, fit, font } from './theme.js';

const S = 4;
const CX = 127, CY = 42;
const SQ = 22 / 96;
const MIN_R = 10, MOUSE_R = 12, TOUCH_R = 22; // pick radius: canvas px at least, else css px for a mouse and a finger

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
		this.pickable = false; // markers answer the pointer ( off during the opening and a jump )
		this.hoverBody = null; // the marker under the pointer: a bodies entry, or null

	}

	// the planets and forks answer hover and clicks only in a live system ( not in the opening, not mid jump )
	setPickable( on ) {

		on = !! on;
		if ( on === this.pickable ) return;
		this.pickable = on;
		if ( ! on && this.hoverBody ) { this.hoverBody = null; this.dirty = true; }

	}

	// the marker nearest ( u, v ) within the pick radius: canvas px, at least MIN_R, else pick.css css px ( pick.px canvas px per
	// css px for the view as seen; a finger gets more ). null when none
	bodyAt( u, v, pick = {} ) {

		if ( ! this.pickable || ! ( u >= 0 && u <= 1 && v >= 0 && v <= 1 ) ) return null;
		const x = u * this.width, y = v * this.height;
		const r = Math.max( MIN_R, ( pick.touch ? TOUCH_R : MOUSE_R ) * ( pick.px > 0 ? pick.px : 1 ) );
		let best = null, bd = r * r;
		for ( const b of this.bodies ) {

			if ( ! b.name ) continue;
			const [ bx, by ] = place( b );
			const dx = bx * S - x, dy = by * S - y, d = dx * dx + dy * dy;
			if ( d <= bd ) { bd = d; best = b; }

		}

		return best;

	}

	// a marker's centre in u, v, for the tests and shots ( null: not on the plot )
	markerUV( name ) {

		const b = this.bodies.find( ( x ) => x.name === name );
		if ( ! b ) return null;
		const [ x, y ] = place( b );
		return { u: x * S / this.width, v: y * S / this.height };

	}

	// is ( u, v ) on the plot ( the outer orbit's box ), where a click on no marker clears the selection
	onPlot( u, v ) {

		return Math.abs( u * this.width / S - CX ) <= 100 && Math.abs( v * this.height / S - CY ) <= 26;

	}

	hover( u, v, pick ) {

		const b = u < 0 ? null : this.bodyAt( u, v, pick );
		if ( b === this.hoverBody ) return;
		this.hoverBody = b;
		this.dirty = true;

	}

	// the cursor over this screen while it is zoomed: a hand over a marker only
	get pointsAt() {

		return !! this.hoverBody;

	}

	// a click: a marker selects its planet ( zoom: true when the screen was not zoomed, so the cockpit zooms as well ); on the zoomed
	// plot a click on no marker clears the selection ( a mouse, as a click on nothing in the 3D view; a tap there does nothing )
	hit( u, v, pick = {} ) {

		const b = this.bodyAt( u, v, pick );
		if ( b ) { this.setSelected( b.name ); return { type: 'select', name: b.name, zoom: ! pick.zoomed }; }
		if ( pick.zoomed && this.pickable && ! pick.touch && this.selected && this.onPlot( u, v ) ) return { type: 'select', name: null };
		return null;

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

		// the hovered marker ( else the selected one ): a ring and its name, with the holo HUD popup's line under it
		const hb = this.hoverBody && this.bodies.includes( this.hoverBody ) ? this.hoverBody : null;
		const lb = hb || ( this.selected && this.bodies.find( ( b ) => b.name === this.selected ) ) || null;
		if ( hb ) {

			const [ x, y ] = place( hb );
			ctx.strokeStyle = C.bright;
			ctx.lineWidth = 0.8;
			ctx.beginPath(); ctx.arc( x, y, 5.5, 0, Math.PI * 2 ); ctx.stroke();
			ctx.fillStyle = C.bright;
			ctx.beginPath(); ctx.arc( x, y, 2.2, 0, Math.PI * 2 ); ctx.fill();

		}

		if ( lb ) {

			const [ x, y ] = place( lb );
			const right = x > CX + 40, lx = right ? x - 8 : x + 8;
			const ly = Math.max( 22, Math.min( 56, y - 1 ) );
			const room = right ? lx - 4 : 250 - lx;
			const align = right ? 'right' : 'left';
			ctx.font = font( 5.5 );
			const name = fit( ctx, lb.name, room ), nw = ctx.measureText( name ).width;
			ctx.font = font( 4.2 );
			const sub = hb && hb.sub ? fit( ctx, hb.sub, room ) : '', sw = sub ? ctx.measureText( sub ).width : 0;
			// a backing plate, so the label reads over the orbits and other markers
			const bw = Math.max( nw, sw ) + 3;
			ctx.globalAlpha = 0.82;
			ctx.fillStyle = C.bg;
			ctx.fillRect( right ? lx - bw + 1.5 : lx - 1.5, ly - 6, bw, sub ? 13.5 : 7.5 );
			ctx.globalAlpha = 1;
			text( ctx, name, lx, ly, { size: 5.5, color: hb ? C.bright : C.text, align } );
			if ( sub ) text( ctx, sub, lx, ly + 6, { size: 4.2, color: C.dim, align } );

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
