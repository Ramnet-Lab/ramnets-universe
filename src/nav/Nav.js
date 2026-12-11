// Orbital navigation ( ghzgod's, beside our orbit game in src/flight/orbit ): the planets' frames, a predicted path with its frame
// events, maneuver nodes placed on the map and flown by the maneuver hold, attitude holds, the attitude ball and the map view. One
// instance. The dock's Orbit nav switch controls the instruments independently of the planet field.
//
// The field also pulls the flying ship. Its frames give the speed against a planet inside its sphere, the SOI and impact events
// and the warp stops. Our own time warp, the orbit game's node and autopilot and the helm screens are untouched; navigation only adds a
// warp cap ( warpCap ), a throttle when no one else fires the engine ( throttle ) and a nose turn when no one else steers ( steer ).
//
// The app calls, once a frame:
//   nav.keys( seat )               after the input is enabled; seat: the pilot's keys reach the craft ( the holds, Delete )
//   nav.beforeFlight( shipMode, gravity )   attach the current field, sync the world clock and update the hold's target
//   shipControl.assist             set here: ShipControl's attitude-hold hook, the hold's pitch and yaw rates while the pilot is not steering
//   nav.steer( dt )                after ShipControl: the hold on a frame ShipControl's controls are off ( on foot, at a station, free look, the
//                                  map ) and so its hook did not run; the hold flies on as the autopilot does
//   nav.throttle( dt )             in the flight step, when neither the pilot nor the autopilot fires: a maneuver burn's throttle or null
//   nav.warpCap( level )           the time warp the situation allows
//   nav.cameraFrame( dt )          after the views posed the camera: the map's own pose
//   nav.afterWorld( dt, shipMode ) after the world moved: prediction, drawing, the panel
import { Hold, HOLDS, toShipAxes } from './hold.js';
import { MapView } from './MapView.js';
import { Predictor } from './Predictor.js';
import { NavOverlay, AMBER } from './NavOverlay.js';
import { NavPanel } from './NavPanel.js';
import { PlanetField } from './field.js';
import { buildNavModel } from './bodies.js';
import { shipMotion, makeMotion, orbitBasis, unit3 } from './frame.js';
import { warpAllowed } from './warp.js';
import { newNode, dragHandle, describe, dvMagnitude, nodeTotal, burnWindow, formatSpeed } from './maneuver.js';
import { hullRect, legendRect } from './layout.js';
import { STRIDE } from './predict.js';
import { BODY_SLOTS } from './LinePass.js';
import { THRUST, PHYSICS_WARP } from '../flight/ShipFlight.js';
import { AutoSteer } from '../flight/orbit/steer.js';
import * as SC from '../ship/ShipControl.js';
import { Vector3 } from '../engine/math/index.js';
import * as K from '../physics/kerrCPU.js';

export const NAV_KEY = 'ru.orbitnav';
export const MAP_KEY = 'KeyY'; // M is the Mars chat's push-to-talk and G the galaxy chart
const DV_PER_PX = 0.0001; // c of delta-v per px of handle drag
const PICK_PX = 16;
const CLICK_PX = 5; // a press that moves less than this is a click
const BURN_ALIGN = 0.2; // rad: the engine fires only with the nose this close to the burn direction
const GREEN = [ 0.5, 0.9, 0.6 ], VIOLET = [ 0.72, 0.6, 0.95 ], CYAN = [ 0.43, 0.78, 0.9 ];
const MARKS = [ [ 'prograde', GREEN, 'pro', 1 ], [ 'retrograde', GREEN, 'pro', - 1 ], [ 'normal', VIOLET, 'nrm', 1 ], [ 'antinormal', VIOLET, 'nrm', - 1 ], [ 'radialout', CYAN, 'rad', 1 ], [ 'radialin', CYAN, 'rad', - 1 ] ];
const HOLD_RATE = SC.MAX_RATE || 15 * Math.PI / 180; // rad / s: ShipControl's own pitch / yaw limit where it exports one
const HOLD_ALPHA = SC.ALPHA ? Math.min( SC.ALPHA.x, SC.ALPHA.y ) : 0.3; // rad / s^2 the jets give: the turn slows in time to stop on the mark
const HOLD_GAIN = 2; // 1 / s near the mark
const _s = new Vector3();

const readEnabled = () => { try { return localStorage.getItem( NAV_KEY ) !== '0'; } catch { return true; } };

export class Nav {

	constructor( app ) {

		this.app = app;
		this.hud = app.hud;
		this.flight = app.flight;
		this.enabled = readEnabled();
		this.model = { spin: 0, bodies: [] };
		this.field = new PlanetField( this.model );
		this.hold = new Hold();
		this.map = new MapView( app, this );
		this.predictor = new Predictor();
		this.overlay = new NavOverlay( this );
		this.panel = new NavPanel( this );
		this.steerer = new AutoSteer();
		this.node = null;
		this.motion = makeMotion();
		this.basis = { pro: [ 0, 0, 1 ], nrm: [ 0, 1, 0 ], rad: [ 1, 0, 0 ] };
		this._key = '';
		this._idle = false;
		this._epoch = - 1;
		this._mode = app.mode;
		this._drag = null;
		this._ballData = { radS: [ 0, 1, 0 ], northS: [ 0, 0, - 1 ], eastS: [ 1, 0, 0 ], marks: [] };
		this._panel = { ball: false, compact: false, speedText: '', frameText: '', warp: 1, hold: 'off', node: null, nodeVisible: false, labels: this.overlay.labels, map: false, focus: '' };
		this._assisted = - 1; // the engine frame ShipControl last called assist on
		this._rev = 0; // node revisions only go up, across nodes too: a prediction is of the node only when its rev matches
		this._pending = null; // last frame's burn command: { node, dv0 } ( the flight's dvTotal before it ), settled against what was delivered
		if ( app.shipControl ) app.shipControl.assist = ( dt, steering, tgt ) => this.assist( dt, steering, tgt );
		this._bindMapPointer( app.engine.canvas );
		this.apply();

	}

	get result() {

		return this.predictor.result;

	}

	setEnabled( on ) {

		this.enabled = !! on;
		try { localStorage.setItem( NAV_KEY, on ? '1' : '0' ); } catch { /* private mode: the switch still works for the session */ }
		this.apply();

	}

	// bring navigation's own state in line with the switch
	apply() {

		this.panel.setEnabled( this.enabled );
		if ( this.enabled ) { this._key = ''; return; }
		this.closeMap();
		this.hold.mode = 'off';
		this.node = null;
		this.predictor.clear();
		this.overlay.clear();
		this.hud.hull = this.hud.keepOut = null;

	}

	setHold( id ) {

		if ( this.enabled && this.app.mode !== 'explore' ) this.hold.set( id );

	}

	deleteNode() {

		if ( ! this.node ) return;
		this.node = null;
		this.predictor.refresh();

	}

	closeMap() {

		if ( ! this.map.active ) return;
		this.map.close();
		this._mapChanged( false );

	}

	toggleMap() {

		if ( ! this.enabled ) return;
		if ( this.map.active ) this.closeMap();
		else {

			const sc = this.app.shipCamera;
			if ( sc && sc.free && sc.free.on ) sc.setFreeLook( false, true ); // the map takes the camera: free look ends
			this.map.open( this.app.mode !== 'explore' );
			this._mapChanged( true );

		}

	}

	// the map hides the craft and stops the free camera; closing gives the view back as the mode has it
	_mapChanged( on ) {

		const app = this.app;
		app.shipRenderer.enabled = on ? false : app.mode !== 'explore';
		app.fly.enabled = on ? false : app.mode === 'explore';
		if ( app.ui && app.ui.setMapView ) app.ui.setMapView( on );
		this._drag = null;

	}

	// a model of the world's bodies, rebuilt when the system or the spin changed
	_syncModel( pausedAt = null ) {

		const w = this.app.world, spin = K.cpuParams.spin;
		const key = `${ w.login }|${ w._moonStart }|${ w.bodies.length }|${ spin.toFixed( 4 ) }|${ pausedAt }`;
		if ( key === this._key ) return; // the cheap check: nothing in the world changed
		this._key = key;
		const m = buildNavModel( w, spin );
		m.bodies = m.bodies.slice( 0, BODY_SLOTS );
		// the navigation bodies decide: a focus adding or removing moons changes the world's count, not the planets, and keeps the node
		const sig = spin.toFixed( 4 ) + JSON.stringify( m.bodies );
		if ( sig === this._sig && pausedAt === this._pausedAt ) return;
		this._pausedAt = pausedAt;
		// The galaxy chart holds the planets still while the ship coasts. Give both workers the same ephemeris.
		if ( pausedAt !== null ) for ( const b of m.bodies ) { b.phase += b.omega * pausedAt; b.omega = 0; }
		this.model = m;
		this.field = new PlanetField( m );
		this.predictor.clear();
		if ( sig === this._sig ) return; // pausing the clock keeps the node and its frame
		this._sig = sig;
		this.motion.frame = - 1; // an index into the old bodies ( Explore does not run beforeFlight to refresh it )
		this.node = null;
		if ( this.map.focus >= 2 ) this.map.focus = 0;

	}

	// ---------------------------------------------------------------- per frame

	// seat: the pilot's keys reach the craft ( a ship view, seated, no text field, no opening or jump )
	keys( seat ) {

		const app = this.app, inp = app.input;
		if ( app.mode !== this._mode ) { this._mode = app.mode; this.closeMap(); } // a view change ends the map
		if ( ! this.enabled || ! inp.enabled ) return;
		if ( inp.hit( MAP_KEY ) ) this.toggleMap();
		if ( this.map.active && inp.hit( 'Tab' ) ) this.map.cycle( inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' ) ? - 1 : 1 );
		if ( this.map.active && inp.hit( 'Escape' ) ) this.closeMap();
		if ( this.map.active && ( inp.hit( 'Delete' ) || inp.hit( 'Backspace' ) ) ) this.deleteNode();
		if ( ! seat || app.mode === 'explore' ) return;
		const shift = inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' );
		for ( const h of HOLDS ) if ( !! h.shift === shift && inp.hit( h.key ) ) this.hold.set( h.id );

	}

	beforeFlight( shipMode, gravity = false ) {

		const f = this.flight;
		if ( this.enabled || gravity ) this._syncModel( gravity && this.app.clockPaused ? this.app.timeM : null );
		f.field = gravity ? this.field : null;
		if ( shipMode && ( this.enabled || gravity ) ) f.syncWorldTime( this.app.timeM );
		if ( ! this.enabled ) return;
		if ( f.epoch !== this._epoch ) { this._epoch = f.epoch; this.node = null; this.hold.mode = 'off'; this.predictor.clear(); } // a respawn or reset
		this._settle();
		if ( ! shipMode ) return;
		const info = this._nodeInfo();
		shipMotion( f.s, this.field, f.timeOffset, this.motion );
		orbitBasis( this.motion.dir, this.motion.rel, this.basis );
		const nodeDir = info && info.dv > 0 ? unit3( info.dvVec ) : null;
		this.hold.setWant( this.hold.desired( this.basis, nodeDir ) );

	}

	// the prediction's node, only when it is of the node as it stands ( an edit waits for its own prediction: the burn never fires along an old direction )
	_nodeInfo() {

		const info = this.result && this.result.node, node = this.node;
		return info && node && node.rev != null && info.rev === node.rev ? info : null;

	}

	// last frame's burn: the node's delta-v less what the flight delivered ( its dvTotal change ), cut at zero
	_settle() {

		const p = this._pending, f = this.flight;
		this._pending = null;
		f.maneuver = false;
		if ( ! p || p.node !== this.node ) return;
		const node = p.node, left = dvMagnitude( node.dv ), got = Math.max( 0, f.dvTotal - p.dv0 );
		if ( left - got <= 1e-7 ) { this.deleteNode(); return; }
		const k = ( left - got ) / left;
		for ( let i = 0; i < 3; i ++ ) node.dv[ i ] *= k;

	}

	// ShipControl's hook: the pitch ( tgt.x, nose up ) and yaw ( tgt.y, nose left ) rates that turn the nose onto the held direction, slowing
	// as it nears so the jets can stop it there. Nothing while the pilot steers ( the stability hold takes the new heading on release ).
	assist( dt, steering, tgt ) {

		const app = this.app, f = this.flight;
		this._assisted = app.engine.frame;
		if ( ! this.enabled || this.hold.mode === 'off' || app.mode === 'explore' || f.state !== 'flying' || ( app.orbit && app.orbit.command ) ) return;
		const q = app.ship.quaternion, aim = this.hold.aim( steering, q );
		if ( ! aim || steering ) return;
		const d = toShipAxes( q, aim[ 0 ], aim[ 1 ], aim[ 2 ], _s ); // the nose is -z, up +y
		const side = Math.hypot( d.x, d.y );
		if ( side < 1e-9 && d.z < 0 ) return;
		const err = Math.atan2( side, - d.z );
		const rate = Math.min( HOLD_RATE, HOLD_GAIN * err, 0.8 * Math.sqrt( 2 * HOLD_ALPHA * err ) );
		const ux = side > 1e-9 ? d.x / side : 0, uy = side > 1e-9 ? d.y / side : 1;
		tgt.x = rate * uy;
		tgt.y = - rate * ux;

	}

	// the hold on a frame ShipControl's controls were off ( its hook did not run ): the nose eased toward the held direction by our AutoSteer.
	// No pilot steering reaches the craft then. Skipped while the orbit autopilot flies or the craft is not flying. Returns whether it turned.
	steer( dt ) {

		const app = this.app, f = this.flight;
		if ( this._assisted === app.engine.frame ) { this.steerer.reset(); return false; } // ShipControl's hook flew the hold this frame
		if ( ! this.enabled || this.hold.mode === 'off' || app.mode === 'explore' || f.state !== 'flying' || ( app.orbit && app.orbit.command ) ) { this.steerer.reset(); return false; }
		const aim = this.hold.aim( false, app.ship.quaternion );
		if ( ! aim ) { this.steerer.reset(); return false; }
		this.steerer.update( app.ship.quaternion, aim, dt );
		return true;

	}

	// the engine command during a maneuver burn ( the maneuver hold, the node's window, the nose on the burn, a prediction of this node ):
	// throttled so the burn lasts MIN_BURN_S and never overshoots what is left. The flight flies it as a maneuver ( past the cruise cap, up
	// to GAMMA_MAX, as the prediction applies it ), and next frame's _settle takes off what it delivered. null: not burning.
	throttle( dt ) {

		const node = this.node, f = this.flight;
		if ( ! this.enabled || ! node || this.hold.mode !== 'maneuver' || f.state !== 'flying' ) return null;
		const { bm, start, end } = burnWindow( node, f.timeRate );
		if ( f.s.tau > end ) {

			// the window closed: done, or short ( the nose or the prediction came late ) with what is left kept on the node and shown
			if ( node.total0 && dvMagnitude( node.dv ) <= 1e-3 * node.total0 ) this.deleteNode();
			else if ( node.total0 ) node.short = true;
			return null;

		}

		if ( f.s.tau < start ) return null;
		if ( ! this._nodeInfo() || this.hold.error > BURN_ALIGN ) return 0; // the nose is not on the burn yet, or the edit is not predicted yet
		return this._burnTick( node, end - f.s.tau, dt );

	}

	// one frame's command: the throttle that spreads what is left over what is left of the window ( a late start burns harder ), at the
	// warp this frame will run at ( a burn holds time warp to PHYSICS_WARP ), no more than is left
	_burnTick( node, tauLeft, dt ) {

		const f = this.flight;
		node.total0 = nodeTotal( node );
		const w = Math.min( Math.max( 1, f.warp || 1 ), PHYSICS_WARP );
		const thrust = f.thrust || THRUST, dtau = dt * f.timeRate * w, step = thrust * dtau; // c a full throttle delivers this frame
		const left = dvMagnitude( node.dv );
		const th = Math.min( 1, left / Math.max( tauLeft, dtau ) / thrust, left / step );
		f.maneuver = true;
		this._pending = { node, dv0: f.dvTotal };
		return th;

	}

	// the time warp allowed now ( ghzgod's warp stops ): level itself, or 1 near the hole, before an SOI change, an impact or the strong
	// field, and around a node's burn
	warpCap( level ) {

		const f = this.flight;
		if ( ! this.enabled || level <= 1 || f.state !== 'flying' ) return level;
		const res = this.result;
		const burn = this.node ? burnWindow( this.node, f.timeRate ) : null;
		return warpAllowed( { warp: level, r: f.radiusM, rHorizon: f.rHorizon, events: res ? res.events : null, tau: f.s.tau, burn, timeRate: f.timeRate } );

	}

	cameraFrame( dt ) {

		if ( this.map.active ) this.map.update( dt );

	}

	afterWorld( dt, shipMode ) {

		if ( ! this.enabled ) return;
		const app = this.app, f = this.flight, ui = app.ui;
		const hidden = ui.hidden || ui.mode === 'galaxy' || ui.mode === 'lost';
		// a jump replaces the bodies under the map, and a loss needs its screen now: both end the map before the HUD is chosen
		if ( ui.mode === 'lost' || ui.mode === 'galaxy' || app._travel || ( shipMode && f.state !== 'flying' ) ) this.closeMap();
		const map = this.map.active;
		const flying = shipMode && f.state === 'flying' && ! app._travel && ! app._prologue && ! app.world.isPrologue;
		if ( flying ) this.predictor.tick( performance.now(), () => this._request() );
		else if ( this.result ) this.predictor.clear();
		const res = flying ? this.result : null;
		const seated = shipMode && ! map && ui.mode === 'ship' && flying;
		const walking = app.mode === 'cockpit' && app.cockpit && app.cockpit.walking;
		const showBall = seated && app.mode === 'chase', compact = seated && app.mode === 'cockpit' && ! walking && ! app.atScience && ! app.atCrew && ! app.atHolo;
		if ( ( hidden && ! map ) || ( ! map && ! res && ! showBall && ! compact ) ) { this._rest(); return; } // nothing to draw: clear once, then no per-frame work
		this._idle = false;
		this.overlay.update( { camera: app.camera, map, res: app.mode === 'cockpit' && ! map ? null : res, tau: f.s.tau, timeRate: f.timeRate, ship: map && shipMode ? app.ship.position : null, ball: showBall ? this._ball() : null } );
		// the chase HUD lays its tapes and clocks out around the hull and the key list
		this.hud.hull = showBall ? hullRect( ( x, y, z, q, minW ) => this.overlay.project( x, y, z, q, minW ), app.ship, this._hullR || ( this._hullR = [ 0, 0, 0, 0 ] ) ) : null;
		this.hud.keepOut = showBall ? legendRect( ui, this._keepR || ( this._keepR = [ 0, 0, 0, 0 ] ) ) : null;
		this._updatePanel( map, showBall, compact, res );

	}

	// nothing is drawn: the overlay and panel are cleared on the first such frame only
	_rest() {

		this.hud.hull = this.hud.keepOut = null;
		if ( this._idle ) return;
		this._idle = true;
		this.overlay.clear();
		this.panel.hide();

	}

	_request() {

		const f = this.flight, s = f.s, node = this.node;
		if ( node && node.rev == null ) node.rev = ++ this._rev; // a node's first request stamps it
		// a burn under way keeps its remaining delta-v in the prediction, applied as an impulse now, once its node time has passed
		const live = node && ( node.total0 || s.tau <= burnWindow( node, f.timeRate ).end ) && node.tau <= s.tau;
		return { state: { P: s.P.slice(), p: s.p.slice(), pt: s.pt, t: s.t, tau: s.tau }, timeOffset: f.timeOffset, model: this.model, gravity: !! f.field, spin: K.cpuParams.spin, rSurface: K.shipParams.rSurface || 0,
			node: live ? { tau: s.tau + 1e-6, dv: node.dv.slice(), rev: node.rev } : node ? { tau: node.tau, dv: node.dv.slice(), rev: node.rev } : null };

	}

	// sphere orientation and the markers, in ship axes
	_ball() {

		const q = this.app.ship.quaternion, d = this._ballData;
		const toShip = ( v ) => toShipAxes( q, v[ 0 ], v[ 1 ], v[ 2 ], _s ).toArray();
		const rad = unit3( this.motion.rel, [ 0, 1, 0 ] );
		let north = [ - rad[ 0 ] * rad[ 1 ], 1 - rad[ 1 ] * rad[ 1 ], - rad[ 2 ] * rad[ 1 ] ];
		if ( Math.hypot( ...north ) < 1e-3 ) north = [ 1 - rad[ 0 ] * rad[ 0 ], - rad[ 1 ] * rad[ 0 ], - rad[ 2 ] * rad[ 0 ] ];
		north = unit3( north );
		d.radS = toShip( rad );
		d.northS = toShip( north );
		const e = d.radS, n = d.northS;
		d.eastS = [ e[ 1 ] * n[ 2 ] - e[ 2 ] * n[ 1 ], e[ 2 ] * n[ 0 ] - e[ 0 ] * n[ 2 ], e[ 0 ] * n[ 1 ] - e[ 1 ] * n[ 0 ] ];
		d.marks.length = 0;
		if ( this.motion.speed > 1e-5 ) {

			for ( const [ id, col, axis, sg ] of MARKS ) d.marks.push( { id, col, s: toShip( this.basis[ axis ].map( ( c ) => c * sg ) ) } );

		}

		const info = this._nodeInfo();
		if ( info && info.dv > 0 ) d.marks.push( { id: 'maneuver', col: AMBER, s: toShip( unit3( info.dvVec ) ) } );
		return d;

	}

	// the speed and the frame it is measured against: the ZAMO, or the planet inside its sphere
	_texts( p ) {

		const m = this.motion, body = m.frame >= 0 ? this.model.bodies[ m.frame ] : null;
		p.speedText = formatSpeed( m.speed, !! body );
		p.frameText = body ? `vs ${ body.name }` : 'vs ZAMO';

	}

	_updatePanel( map, showBall, compact, res ) {

		const f = this.flight, p = this._panel, hud = this.hud;
		p.ball = showBall;
		p.compact = compact;
		p.map = map;
		p.focus = map ? this.map.names[ this.map.focus ] || '' : '';
		p.warp = f.warpNow || 1;
		p.hold = this.hold.mode;
		if ( showBall || compact ) this._texts( p );

		const info = res && res.node;
		p.node = this.node && info ? describe( this.node, f.s.tau, f.timeRate ) : null;
		p.nodeVisible = !! p.node && ( map || showBall || compact );
		this.panel.update( p, hud.width, hud.height );

	}

	// ---------------------------------------------------------------- map pointer
	// While the map is open it owns the canvas's pointer: these listeners run first ( window, capture ) and stop the events, so the app's
	// own handlers ( picking, the cockpit's clicks, the pointer lock, Input's look ) never see them. A drag orbits the camera, a drag on a
	// node handle edits the node, a click on the path places a node, a pinch or the wheel zooms.

	_bindMapPointer( canvas ) {

		const pts = new Map();
		let down = null, pinch = 0;
		const mine = ( e ) => this.map.active && e.target === canvas;
		const spread = () => { const [ a, b ] = [ ...pts.values() ]; return Math.hypot( a.x - b.x, a.y - b.y ); };
		window.addEventListener( 'pointerdown', ( e ) => {

			if ( ! mine( e ) ) return;
			e.stopImmediatePropagation();
			pts.set( e.pointerId, { x: e.clientX, y: e.clientY } );
			try { canvas.setPointerCapture( e.pointerId ); } catch { /* synthesized */ }
			if ( pts.size === 2 ) { pinch = spread(); down = null; this._drag = null; return; }
			if ( e.button !== 0 ) return;
			down = { x: e.clientX, y: e.clientY, moved: false };
			const h = this._handleAt( e.clientX, e.clientY );
			if ( h && this.node ) this._drag = { h, x: e.clientX, y: e.clientY };

		}, true );
		window.addEventListener( 'pointermove', ( e ) => {

			if ( ! this.map.active || ! pts.has( e.pointerId ) ) return;
			e.stopImmediatePropagation();
			const p = pts.get( e.pointerId ), dx = e.clientX - p.x, dy = e.clientY - p.y;
			p.x = e.clientX; p.y = e.clientY;
			if ( pts.size === 2 ) { const s = spread(); this.map.pinch( s - pinch ); pinch = s; return; }
			if ( down && Math.hypot( e.clientX - down.x, e.clientY - down.y ) > CLICK_PX ) down.moved = true;
			const d = this._drag;
			if ( d && this.node ) {

				dragHandle( this.node, d.h.k, ( dx * d.h.dx + dy * d.h.dy ) * DV_PER_PX );
				this.node.rev = ++ this._rev; // a new revision: no burn until it is predicted
				this.hold.error = Math.PI;
				this.predictor.refresh();

			} else if ( down ) this.map.drag( dx, dy );

		}, true );
		const up = ( e ) => {

			if ( ! pts.has( e.pointerId ) ) return;
			e.stopImmediatePropagation();
			pts.delete( e.pointerId );
			const d = down;
			down = null;
			if ( this._drag ) { this._drag = null; return; }
			if ( e.type === 'pointerup' && this.map.active && d && ! d.moved && e.button === 0 ) this._placeNode( e.clientX, e.clientY );

		};
		window.addEventListener( 'pointerup', up, true );
		window.addEventListener( 'pointercancel', up, true );
		for ( const t of [ 'click', 'dblclick', 'mousedown', 'mouseup', 'contextmenu' ] ) window.addEventListener( t, ( e ) => { if ( mine( e ) ) { e.stopImmediatePropagation(); if ( t === 'contextmenu' ) e.preventDefault(); } }, true );
		window.addEventListener( 'wheel', ( e ) => { if ( ! mine( e ) ) return; e.stopImmediatePropagation(); e.preventDefault(); this.map.wheel( e.deltaY * ( e.deltaMode === 1 ? 16 : 1 ) ); }, { capture: true, passive: false } );

	}

	_handleAt( x, y ) {

		let best = null, bd = 14;
		for ( const h of this.overlay.handles ) { const d = Math.hypot( h.x - x, h.y - y ); if ( d < bd ) { bd = d; best = h; } }
		return best;

	}

	// the point of the pre-burn path nearest the click, within PICK_PX, along the drawn segments ( samples can be far apart on screen ): a
	// node at its proper time, interpolated along the segment
	_placeNode( x, y ) {

		const res = this.result;
		if ( ! res || this.flight.state !== 'flying' ) return;
		const pts = res.points, tau = this.flight.s.tau, ov = this.overlay, q = [ 0, 0, 0 ], w = [ 0, 0, 0 ];
		const end = this.node && res.nodeAt >= 0 ? res.nodeAt : res.count;
		let best = NaN, bd = PICK_PX, px = 0, py = 0, pt = NaN, pSlot = NaN, have = false;
		for ( let i = 0; i < end; i ++ ) {

			const o = i * STRIDE, t = pts[ o + 5 ], slot = pts[ o + 3 ];
			ov._world( slot, [ pts[ o ], pts[ o + 1 ], pts[ o + 2 ] ], w );
			const on = ov.project( w[ 0 ], w[ 1 ], w[ 2 ], q );
			if ( on && t > tau + 0.5 ) {

				let u = 0, d = Math.hypot( q[ 0 ] - x, q[ 1 ] - y ); // the sample itself
				if ( have && slot === pSlot ) { // and the segment from the last one ( a sphere crossing changes the origin: no segment across it )

					const ex = q[ 0 ] - px, ey = q[ 1 ] - py, l2 = ex * ex + ey * ey;
					u = l2 > 0 ? Math.min( 1, Math.max( 0, ( ( x - px ) * ex + ( y - py ) * ey ) / l2 ) ) : 1;
					d = Math.hypot( px + ex * u - x, py + ey * u - y );

				} else u = 1;
				if ( d < bd ) { bd = d; best = pt + ( t - pt ) * u; if ( u === 1 ) best = t; }

			}

			have = on; px = q[ 0 ]; py = q[ 1 ]; pt = t; pSlot = slot;

		}

		if ( ! ( best > tau + 0.5 ) ) return;
		this.node = newNode( best );
		this.predictor.refresh();

	}
}
