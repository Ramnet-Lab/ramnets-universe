import { C, Screen, text, fit, font } from './theme.js';

const S = 4;
const CX = 127, CY = 42;
const SQ = 22 / 96;
const MIN_R = 10, MOUSE_R = 12, TOUCH_R = 22; // pick radius: canvas px at least, else css px for a mouse and a finger

// Plot radius in screen units from a radius in M: log scale, 2 M at 12, 40 M at 96.
export const plotRadius = ( r ) => Math.max( 12, Math.min( 100, 12 + 84 * Math.log( Math.max( r, 0.01 ) / 2 ) / Math.log( 20 ) ) );

// a world point ( x, z: the disk plane; height is not drawn ) on the plot, like the markers
const proj = ( x, z ) => {

	const rho = plotRadius( Math.hypot( x, z ) ), a = Math.atan2( z, x );
	return [ CX + rho * Math.cos( a ), CY + rho * SQ * Math.sin( a ) ];

};

// the orbit game's buttons ( plot units ): left column actions, right column the node's handles ( - and + per axis )
const BTN_W = 22, BTN_H = 8;
const ACTIONS = [ { op: 'transfer', label: 'XFER', key: 'T' }, { op: 'node', label: 'NODE', key: 'N' }, { op: 'burn', label: 'BURN', key: 'B' }, { op: 'del', label: 'DEL', key: 'X' } ];
const HANDLES = [ 'P', 'N', 'R' ]; // prograde, normal, radial: [ - ][ P+.020 ][ + ], the middle picks the handle
const buttons = [];
ACTIONS.forEach( ( a, i ) => buttons.push( { ...a, x: 3, y: 18 + i * 10, w: BTN_W, h: BTN_H } ) );
HANDLES.forEach( ( l, i ) => {

	buttons.push( { op: 'adj', axis: i, sign: - 1, label: '-', x: 228, y: 18 + i * 10, w: 5, h: BTN_H } );
	buttons.push( { op: 'axis', axis: i, label: l, x: 233.5, y: 18 + i * 10, w: 14, h: BTN_H } );
	buttons.push( { op: 'adj', axis: i, sign: 1, label: '+', x: 248, y: 18 + i * 10, w: 5, h: BTN_H } );

} );
const fmtS = ( s ) => ! Number.isFinite( s ) ? '--' : s < 60 ? `${ Math.max( 0, Math.ceil( s ) ) }s` : `${ Math.floor( s / 60 ) }m${ String( Math.floor( s % 60 ) ).padStart( 2, '0' ) }s`;
const fmtR = ( r ) => ! Number.isFinite( r ) ? 'inf' : r < 100 ? r.toFixed( 1 ) : r.toFixed( 0 );
const fmtV = ( v ) => `${ v >= 0 ? '+' : '-' }${ Math.abs( v ).toFixed( 3 ).replace( /^0/, '' ) }`;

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
		this.orbit = null; // the orbit game's layer ( setOrbit ), or null
		this.hoverBtn = null;
		this.view = [ 0, 1 ]; // the u range in view ( a zoomed screen on a phone shows part of it ): labels stay inside

	}

	// the orbit game's layer: { active, path, plan, planAuto, target: { pos, orbit, name }, closest, apsides, node, axis, nodeDv,
	// readout, planReadout, warn, status, statusKind, autopilot } ( CockpitFeed builds it from OrbitGame.view and calls this only when
	// what it draws changed )
	setOrbit( o ) {

		this.orbit = o;
		if ( o && o.path !== this._pathSrc ) { this._pathSrc = o.path; this._path = projectPath( o.path ); }
		if ( o && o.plan !== this._planSrc ) { this._planSrc = o.plan; this._plan = projectPath( o.plan ); }
		if ( o && o.target && o.target.orbit !== this._tgtSrc ) { this._tgtSrc = o.target.orbit; this._tgt = projectPath( o.target.orbit ); }
		this.dirty = true;

	}

	setView( u0, u1 ) {

		if ( Math.abs( u0 - this.view[ 0 ] ) < 0.01 && Math.abs( u1 - this.view[ 1 ] ) < 0.01 ) return;
		this.view[ 0 ] = u0; this.view[ 1 ] = u1;
		this.dirty = true;

	}

	_buttonAt( u, v ) {

		if ( ! this.orbit || ! this.orbit.active || ! ( u >= 0 && u <= 1 && v >= 0 && v <= 1 ) ) return null;
		const x = u * this.width / S, y = v * this.height / S;
		return buttons.find( ( b ) => x >= b.x - 0.5 && x <= b.x + b.w + 0.5 && y >= b.y - 0.5 && y <= b.y + b.h + 0.5 ) || null;

	}

	// the predicted path's sample nearest ( u, v ) within the pick radius: its index, for a node there
	pathAt( u, v, pick = {} ) {

		const P = this._path;
		if ( ! this.orbit || ! this.orbit.active || ! P ) return - 1;
		const x = u * this.width / S, y = v * this.height / S;
		const r = Math.max( MIN_R, ( pick.touch ? TOUCH_R : MOUSE_R ) * ( pick.px > 0 ? pick.px : 1 ) ) / S;
		let best = - 1, bd = r * r;
		for ( let i = 0; i < P.length / 2; i ++ ) {

			const d = ( P[ i * 2 ] - x ) ** 2 + ( P[ i * 2 + 1 ] - y ) ** 2;
			if ( d < bd ) { bd = d; best = i; }

		}

		return best;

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

		const btn = u < 0 ? null : this._buttonAt( u, v );
		if ( btn !== this.hoverBtn ) { this.hoverBtn = btn; this.dirty = true; }
		const b = u < 0 || btn ? null : this.bodyAt( u, v, pick );
		if ( b === this.hoverBody ) return;
		this.hoverBody = b;
		this.dirty = true;

	}

	// the cursor over this screen while it is zoomed: a hand over a marker or an orbit button only
	get pointsAt() {

		return !! this.hoverBody || !! this.hoverBtn;

	}

	// a click: a marker selects its planet ( zoom: true when the screen was not zoomed, so the cockpit zooms as well ); on the zoomed
	// plot a click on no marker clears the selection ( a mouse, as a click on nothing in the 3D view; a tap there does nothing )
	hit( u, v, pick = {} ) {

		// the orbit game's buttons, then the markers, then ( zoomed ) a click on the predicted path places the node there
		const btn = this._buttonAt( u, v );
		if ( btn ) return { type: 'orbit', op: btn.op, axis: btn.axis, sign: btn.sign, zoom: ! pick.zoomed };
		const b = this.bodyAt( u, v, pick );
		if ( b ) { this.setSelected( b.name ); return { type: 'select', name: b.name, zoom: ! pick.zoomed }; }
		const pi = pick.zoomed ? this.pathAt( u, v, pick ) : - 1;
		if ( pi >= 0 ) return { type: 'orbit', op: 'nodeAt', index: pi };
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

		const O = this.orbit;
		if ( O ) this._paintOrbit( ctx, O );

		let target = null, sel = null;
		for ( const b of this.bodies ) {

			const [ x, y ] = place( b );
			if ( this.course && b.name && b.name === this.course ) target = [ x, y ];
			if ( this.selected && b.name && b.name === this.selected ) sel = [ x, y ];
			ctx.fillStyle = b.fork ? C.ring : C.dim;
			ctx.beginPath(); ctx.arc( x, y, 2, 0, Math.PI * 2 ); ctx.fill();

		}

		const brackets = () => {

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

		};

		if ( sel ) brackets();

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
			// right of the marker unless it would run off the screen's part in view ( a zoomed phone shows a slice ): then left of it
			const vx0 = this.view[ 0 ] * this.width / S + 4, vx1 = this.view[ 1 ] * this.width / S - 4;
			ctx.font = font( 5.5 );
			const want = Math.min( ctx.measureText( lb.name ).width, 90 ) + 2;
			let right = x > CX + 40; // 'right': the label sits to the marker's left, right-aligned
			if ( ! right && x + 8 + want > vx1 && x - 8 - want >= vx0 ) right = true;
			else if ( right && x - 8 - want < vx0 && x + 8 + want <= vx1 ) right = false;
			const lx = right ? x - 8 : x + 8;
			const ly = Math.max( 22, Math.min( 56, y - 1 ) );
			const room = right ? lx - Math.max( 4, vx0 ) : Math.min( 250, vx1 ) - lx;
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
			if ( sel && lb !== ( this.bodies.find( ( q ) => q.name === this.selected ) ) ) brackets(); // the plate never hides the selection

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
		if ( O && O.status ) text( ctx, fit( ctx, O.status, 238 - rw ), 8, 68, { size: 6, color: O.statusKind === 'success' ? C.bright : O.statusKind === 'warn' || O.autopilot ? C.amber : C.text } );
		else if ( this.course ) text( ctx, fit( ctx, 'COURSE ' + this.course.toUpperCase(), 238 - rw ), 8, 68, { size: 6, color: C.amber } );
		else if ( this.selected ) text( ctx, fit( ctx, 'SELECTED ' + this.selected.toUpperCase(), 238 - rw ), 8, 68, { size: 6, color: C.text } );
		else text( ctx, 'NO COURSE SET', 8, 68, { size: 6, color: C.dim } );

	}


	// the orbit game's layer: the target's orbit, the predicted path ( solid ) and the planned one ( dashed ), apsides, the closest
	// approach on both paths, the node and its direction, the readouts and the buttons
	_paintOrbit( ctx, O ) {

		const line = ( P, color, w, dash, alpha = 1 ) => {

			if ( ! P || P.length < 4 ) return;
			ctx.save();
			ctx.globalAlpha = alpha;
			ctx.strokeStyle = color;
			ctx.lineWidth = w;
			ctx.lineJoin = 'round';
			if ( dash ) ctx.setLineDash( dash );
			ctx.beginPath();
			ctx.moveTo( P[ 0 ], P[ 1 ] );
			for ( let i = 2; i < P.length; i += 2 ) ctx.lineTo( P[ i ], P[ i + 1 ] );
			ctx.stroke();
			ctx.restore();

		};

		const T = O.target;
		if ( T && this._tgt ) line( this._tgt, C.amber, 0.5, [ 1, 1.5 ], 0.55 );
		line( this._path, C.text, 0.6, null, 0.85 );
		if ( O.plan ) line( this._plan, O.planAuto ? C.amber : C.bright, 0.7, [ 2.5, 1.6 ] );

		ctx.font = font( 3.8 );
		for ( const a of O.apsides || [] ) {

			const [ x, y ] = proj( a.pos[ 0 ], a.pos[ 2 ] );
			ctx.fillStyle = C.text;
			ctx.beginPath(); ctx.arc( x, y, 1.1, 0, Math.PI * 2 ); ctx.fill();
			text( ctx, a.kind === 'peri' ? 'Pe' : 'Ap', x, y - 2.2, { size: 3.8, color: C.dim, align: 'center' } );

		}

		if ( T ) {

			const [ x, y ] = proj( T.pos[ 0 ], T.pos[ 2 ] );
			ctx.strokeStyle = C.amber;
			ctx.lineWidth = 0.7;
			ctx.beginPath(); ctx.arc( x, y, 3.6, 0, Math.PI * 2 ); ctx.stroke();

		}

		const c = O.closest;
		if ( c ) {

			const [ sx, sy ] = proj( c.shipPos[ 0 ], c.shipPos[ 2 ] ), [ tx, ty ] = proj( c.targetPos[ 0 ], c.targetPos[ 2 ] );
			const col = c.encounter ? C.bright : C.amber;
			ctx.strokeStyle = col;
			ctx.lineWidth = 0.6;
			ctx.setLineDash( [ 0.8, 0.8 ] );
			ctx.beginPath(); ctx.moveTo( sx, sy ); ctx.lineTo( tx, ty ); ctx.stroke();
			ctx.setLineDash( [] );
			const cross = ( x, y ) => { ctx.beginPath(); ctx.moveTo( x - 1.6, y - 1.6 ); ctx.lineTo( x + 1.6, y + 1.6 ); ctx.moveTo( x + 1.6, y - 1.6 ); ctx.lineTo( x - 1.6, y + 1.6 ); ctx.stroke(); };
			cross( sx, sy );
			ctx.strokeStyle = C.amber;
			cross( tx, ty );
			if ( ! ( c.encounter && c.inS < 1 ) ) { // there now: the status line says so, the label would cover the planet's

				const lab = c.encounter ? `ENCOUNTER ${ fmtS( c.inS ) }` : `CA ${ fmtR( c.dist ) } M ${ fmtS( c.inS ) }`;
				const vx1 = this.view[ 1 ] * this.width / S - 4, vx0 = this.view[ 0 ] * this.width / S + 4;
				ctx.font = font( 4.2 );
				const w = ctx.measureText( lab ).width;
				const left = sx + 3 + w > vx1 && sx - 3 - w >= vx0;
				ctx.globalAlpha = 0.82; ctx.fillStyle = C.bg; ctx.fillRect( left ? sx - 3.5 - w : sx + 2.5, sy + 1.2, w + 1, 5 ); ctx.globalAlpha = 1;
				text( ctx, lab, left ? sx - 3 : sx + 3, sy + 5.2, { size: 4.2, color: col, align: left ? 'right' : 'left' } );

			}

		}

		const n = O.node;
		if ( n ) {

			const [ x, y ] = proj( n.pos[ 0 ], n.pos[ 2 ] );
			const r = Math.hypot( n.pos[ 0 ], n.pos[ 2 ] );
			const [ dx, dy ] = proj( n.pos[ 0 ] + n.dir[ 0 ] * r * 0.25, n.pos[ 2 ] + n.dir[ 2 ] * r * 0.25 );
			const col = n.auto ? C.amber : C.bright;
			ctx.strokeStyle = col;
			ctx.lineWidth = 0.8;
			ctx.beginPath(); ctx.moveTo( x, y ); ctx.lineTo( dx, dy ); ctx.stroke();
			ctx.fillStyle = col;
			ctx.beginPath(); ctx.moveTo( x, y - 2.6 ); ctx.lineTo( x + 2.6, y ); ctx.lineTo( x, y + 2.6 ); ctx.lineTo( x - 2.6, y ); ctx.closePath(); ctx.fill();

		}

		// readouts: the orbit now and, with a plan, after the burn
		// the readout between NAV and the system's name: the orbit now, or with a node the planned one
		const ro = O.planReadout ? 'PLAN ' + O.planReadout : O.readout || '';
		if ( ro ) {

			ctx.font = font( 5.5 );
			const sys = this.system ? fit( ctx, this.system.toUpperCase() + ' SYSTEM', 90 ) : '';
			const sw = sys ? ctx.measureText( sys ).width + 0.6 * sys.length : 0; // as the name is drawn ( letter spaced )
			ctx.font = font( 4.6 );
			text( ctx, fit( ctx, ro, 246 - sw - 8 - 30 ), 30, 12, { size: 4.6, color: O.warn ? C.amber : O.planReadout ? C.bright : C.dim } );

		}

		if ( ! O.active ) return;
		for ( const b of buttons ) {

			const on = ( b.op === 'axis' && b.axis === O.axis ) || ( b.op === 'transfer' && O.autopilot === 'transfer' ) || ( b.op === 'burn' && O.autopilot === 'node' );
			const off = ( b.op === 'transfer' && ! T ) || ( ( b.op === 'burn' || b.op === 'del' ) && ! n );
			ctx.globalAlpha = off ? 0.45 : 1;
			ctx.fillStyle = on ? C.selBg : this.hoverBtn === b ? C.btnHover : C.btnBg;
			ctx.fillRect( b.x, b.y, b.w, b.h );
			ctx.strokeStyle = on ? C.text : C.btnBorder;
			ctx.lineWidth = 0.5;
			ctx.strokeRect( b.x + 0.25, b.y + 0.25, b.w - 0.5, b.h - 0.5 );
			if ( b.op === 'axis' ) text( ctx, b.label + ( O.nodeDv ? fmtV( O.nodeDv[ b.axis ] ) : '' ), b.x + b.w / 2, b.y + 5.6, { size: 3.6, color: on ? C.bright : C.text, align: 'center' } );
			else if ( b.op === 'adj' ) text( ctx, b.label, b.x + b.w / 2, b.y + 5.8, { size: 4.6, color: on ? C.bright : C.text, align: 'center' } );
			else {

				text( ctx, b.label, b.x + 2, b.y + 5.6, { size: 4.2, color: on ? C.bright : C.text } );
				text( ctx, b.key, b.x + b.w - 2, b.y + 5.6, { size: 3.6, color: C.dim, align: 'right' } );

			}

			ctx.globalAlpha = 1;

		}

	}

}

// a world path ( x, y, z triples ) projected on the plot ( x, y pairs, plot units )
function projectPath( pts ) {

	if ( ! pts ) return null;
	const n = pts.length / 3, out = new Float32Array( n * 2 );
	for ( let i = 0; i < n; i ++ ) {

		const p = proj( pts[ i * 3 ], pts[ i * 3 + 2 ] );
		out[ i * 2 ] = p[ 0 ]; out[ i * 2 + 1 ] = p[ 1 ];

	}

	return out;

}
