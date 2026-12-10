import { Vector3 } from '../engine/index.js';
import { kerrParams } from '../physics/kerr.js';
import { TIME_RATE } from '../flight/ShipFlight.js';
import { plotRadius } from './screens/NavScreen.js';
import { formatTide, formatDist, formatBearing } from './screens/FlightScreen.js';

const FAST = 1 / 15; // s: flight, clocks and the nav plot
const SLOW = 0.25; // s: the galaxy screen, the selection and the system's list
const NAV_PX = 0.5; // canvas px: a body or the craft must move this far before the nav screen repaints
const NAV_S = 4, NAV_CX = 127, NAV_CY = 42, NAV_SQ = 22 / 96; // NavScreen's canvas scale, centre and ellipse squash
const STATUS = { flying: 'FLYING', crossing: 'CROSSING', stretching: 'STRETCHING', lost: 'LOST' };

const _fwd = new Vector3();
const _right = new Vector3();
const _to = new Vector3();
const fin = ( v, d = NaN ) => Number.isFinite( v ) ? v : d;

// The cockpit screens' data, read from the App each frame in cockpit mode ( App._cockpitFeed ):
//   flight   speed ( c, km/s ), r, horizon, tide, hull, spin, the proximity bar and the target line ( the course, else the selected
//            body, else the hole: distance, bearing off the nose, closing speed )
//   clocks   ship proper time and outside time, kept running and monotonic across travel, the opening and respawns ( the flight
//            model's own clocks restart there ), with the dilation factor dt / dtau
//   nav      the craft and its heading, the planets as they orbit, the selection and the course
//   worlds   the current system's list, rebuilt after travel, and its selection synced with the holo HUD and the site
//   galaxy   the live count, the system the craft is in, its wormholes and follows
// Nothing here allocates per frame; each screen's setter repaints only when a printed value changes, and the Cockpit uploads a
// repainted canvas at most UPLOAD_EVERY.
export class CockpitFeed {

	constructor( app ) {

		this.app = app;
		this.fastT = FAST;
		this.slowT = SLOW;
		this.shipT = 0; // s, the ship's clock as shown
		this.outT = 0;
		this.prevShip = NaN;
		this.prevOut = NaN;
		this.dist = NaN;
		this.closing = NaN;
		this.targetKey = '';
		this.login = null;
		this.worldsN = - 1;
		this.galaxyKey = '';
		this.followed = 0;
		this.flightQ = { speedC: NaN, radiusM: NaN, rHorizon: NaN, tideGPerM: 0, hull: 'OK', spin: 0, proximity: 0, warn: false, status: 'STANDBY', target: null, targetDist: NaN, bearing: NaN, closing: NaN, orbitLine: '', orbitKind: '' };
		this.orbitKey = '';
		this.navShip = { angle: 0, r: 12, heading: NaN };
		this.navShipPx = [ NaN, NaN, NaN ];
		this.navList = [];
		this.navPos = [];
		this.ms = 0; // smoothed ms per frame spent here ( and in the screens' paints, measured by the Cockpit )

	}

	update( dt ) {

		const t0 = performance.now();
		const app = this.app, sc = app.cockpit.screens;
		sc.clocks.tenths = true;
		const d = Math.max( 0, Math.min( fin( dt, 0 ), 0.25 ) );
		this._clocks( d );
		this._target( d );

		if ( app.world.login !== this.login ) { this.login = app.world.login; this.navList.length = 0; this.navPos.length = 0; this.worldsN = - 1; this.slowT = SLOW; this.targetKey = ''; }

		this.fastT += d;
		if ( this.fastT >= FAST ) {

			this.fastT = 0;
			this._flight( sc.flight );
			sc.clocks.setClocks( this.shipT, this.outT, this.transit ? 1 : app.flight.dtdtau, app.warp || 1, !! app.autoWarp );
			this._nav( sc.nav );

		}

		this.slowT += d;
		if ( this.slowT >= SLOW ) {

			this.slowT = 0;
			this._worlds( sc.worlds, sc.nav );
			this._galaxy( sc.galaxy, sc.nav );

		}

		this.ms += ( performance.now() - t0 - this.ms ) * 0.05;

	}

	get transit() {

		return !! ( this.app._travel || this.app._prologue );

	}

	// the clocks: the flight model's advance while it flies ( so the outside clock races near the hole ), the wall clock otherwise
	_clocks( d ) {

		const f = this.app.flight;
		const ds = f.shipClock - this.prevShip, dout = f.outsideClock - this.prevOut;
		const flown = ! this.transit && ds >= 0 && ds < 3600 && dout >= 0 && dout < 1e9;
		this.shipT += flown ? ds : d;
		this.outT += flown ? dout : d;
		this.prevShip = f.shipClock;
		this.prevOut = f.outsideClock;

	}

	// the target: the laid-in course, else the selected body, else the hole; its distance and closing speed ( smoothed )
	_target( d ) {

		const app = this.app, pos = app.ship.position;
		const ci = app._courseIdx ?? - 1;
		const b = ci >= 0 ? app.world.bodies[ ci ] : app.selected >= 0 ? app.world.bodies[ app.selected ] : null;
		const key = b ? app.world.login + ':' + b.index : 'hole';
		const dist = b ? Math.max( 0, b.position.distanceTo( pos ) - ( b.radius || 0 ) ) : pos.length();
		if ( key !== this.targetKey || this.transit || ! Number.isFinite( dist ) ) {

			this.targetKey = key;
			this.closing = NaN;

		} else if ( d > 0 && Number.isFinite( this.dist ) ) {

			const v = ( this.dist - dist ) / d / TIME_RATE;
			this.closing = Number.isFinite( this.closing ) ? this.closing + ( v - this.closing ) * ( 1 - Math.exp( - d * 4 ) ) : v;

		}

		this.dist = dist;
		this.target = b;
		_fwd.set( 0, 0, - 1 ).applyQuaternion( app.ship.quaternion );
		_right.set( 1, 0, 0 ).applyQuaternion( app.ship.quaternion );
		_to.copy( b ? b.position : _to.set( 0, 0, 0 ) ).sub( pos ).normalize();
		this.bearing = Math.atan2( _to.dot( _right ), _to.dot( _fwd ) ) * 180 / Math.PI;

	}

	_flight( screen ) {

		const app = this.app, f = app.flight, q = this.flightQ;
		const transit = this.transit;
		// a star system: the star's surface stands where the horizon would ( the readout, the proximity bar )
		const star = !! ( app.world.center && app.world.center.kind === 'star' );
		const rH = star ? fin( app.world.center.radius ) : fin( f.rHorizon ), r = transit ? app.ship.position.length() : fin( f.radiusM );
		const warn = ! transit && f.warn !== 'none' && f.warn !== undefined;
		q.status = app._prologue ? 'OPENING' : app._travel ? 'WORMHOLE' : STATUS[ f.state ] || 'FLYING';
		q.hull = f.state === 'lost' ? 'LOST' : f.state === 'stretching' ? 'FAILING' : warn ? 'STRAIN' : 'OK';
		q.speedC = transit ? NaN : fin( f.speedC );
		q.radiusM = r;
		q.rHorizon = rH;
		q.star = star;
		q.warp = app.warp || 1;
		q.autoWarp = !! app.autoWarp;
		q.proximity = ! ( r > 0 && rH > 0 ) ? 0 : r <= rH ? 1 : Math.max( 0, Math.min( 1, 1 - Math.log( r / rH ) / Math.log( 40 / rH ) ) );
		q.tideGPerM = f.tide ? ( Number( formatTide( f.tide.tideGPerM ) ) || 0 ) : 0;
		q.spin = fin( kerrParams.get( 'spin' ), 0 );
		q.warn = warn;
		const b = this.target;
		q.target = b ? app._bodyName( b ) : star ? 'the star' : 'the hole';
		q.targetDist = this.dist;
		q.bearing = transit ? NaN : this.bearing;
		q.closing = this.closing;
		// the orbit game: the autopilot's, a burn's or a success's line takes the target line's place
		const ov = app.orbit && ! transit && ! app.world.isPrologue ? app.orbit.view : null;
		const busy = ov && ( ov.autopilot || ov.message || ( ov.node && ov.node.inS < 30 ) );
		q.orbitLine = busy ? ov.status : '';
		q.orbitKind = ! busy ? '' : ov.message && ov.message.kind === 'success' ? 'success' : 'warn';
		if ( ov && ov.autopilot && q.status === 'FLYING' ) q.status = 'AUTOPILOT';
		const tc = app.thrustCmd;
		q.throttle = transit || ! tc ? NaN : app.throttleLevel;
		q.fine = !! ( tc && tc.fine );
		q.firing = !! ( tc && tc.throttle !== 0 ) || !! ( ov && ov.autopilot && app.orbit.command && app.orbit.command.throttle > 0 );
		screen.setFlight( q );

	}

	_nav( nav ) {

		const app = this.app, p = app.ship.position, ns = this.navShip;
		ns.angle = Math.atan2( p.z, p.x );
		ns.r = Math.hypot( p.x, p.z );
		ns.heading = Math.atan2( _fwd.z, _fwd.x );
		const rho = plotRadius( ns.r, nav.rOut ) * NAV_S;
		const sx = NAV_CX * NAV_S + rho * Math.cos( ns.angle ), sy = NAV_CY * NAV_S + rho * NAV_SQ * Math.sin( ns.angle );
		const px = this.navShipPx;
		if ( ! ( Math.hypot( sx - px[ 0 ], sy - px[ 1 ] ) <= NAV_PX ) || ! ( Math.abs( ns.heading - px[ 2 ] ) < 0.05 ) ) { // NaN counts as moved

			px[ 0 ] = sx; px[ 1 ] = sy; px[ 2 ] = ns.heading;
			nav.setShip( ns );

		}

		// the planets, forks and wormholes, mutated in place; setBodies only when one moved
		const list = this.navList, pos = this.navPos, bodies = app.world.bodies;
		let n = 0, moved = false;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			if ( b.kind !== 'planet' && b.kind !== 'fork' && ( b.kind !== 'wormhole' || b.prologue ) ) continue; // wormholes too: NAV picks them
			const e = list[ n ] || ( list[ n ] = { name: '', angle: 0, r: 0, fork: false, worm: false, index: - 1, sub: '' } );
			const name = app._bodyName( b );
			if ( e.name !== name || e.index !== i ) { e.name = name; e.fork = b.kind === 'fork'; e.worm = b.kind === 'wormhole'; e.index = i; e.sub = app._popSub( b ); e.orbit = e.worm ? ringPoints( b.params ) : null; moved = true; }
			e.angle = Math.atan2( b.position.z, b.position.x );
			e.r = Math.hypot( b.position.x, b.position.z );
			const rb = plotRadius( e.r, nav.rOut ) * NAV_S;
			const x = NAV_CX * NAV_S + rb * Math.cos( e.angle ), y = NAV_CY * NAV_S + rb * NAV_SQ * Math.sin( e.angle );
			if ( ! ( Math.hypot( x - ( pos[ n * 2 ] ?? NaN ), y - ( pos[ n * 2 + 1 ] ?? NaN ) ) <= NAV_PX ) ) { pos[ n * 2 ] = x; pos[ n * 2 + 1 ] = y; moved = true; }
			n ++;

		}

		if ( list.length !== n ) { list.length = n; pos.length = n * 2; moved = true; }
		if ( moved ) nav.setBodies( list );
		if ( nav.setCenter ) nav.setCenter( app.world.center ? app.world.center.kind : 'hole' );
		nav.setPickable( ! this.transit && ! app.world.isPrologue && n > 0 );

		this._orbit( nav );
		nav.setCourse( app.course );
		const b = this.target;
		nav.setReadout( b || app.course ? [ formatDist( this.dist ), this.transit ? '' : formatBearing( this.bearing ) ].filter( Boolean ).join( ' ' ) : '', app.world.login || '' );

	}

	// the list follows the system ( rebuilt when the planets change, as after travel ), the selection follows the app's
	_worlds( worlds, nav ) {

		const app = this.app, bodies = app.world.bodies;
		let n = 0;
		for ( let i = 0; i < bodies.length; i ++ ) if ( bodies[ i ].kind === 'planet' || bodies[ i ].kind === 'fork' ) n ++;
		if ( n !== this.worldsN ) {

			this.worldsN = n;
			if ( n !== worlds.worlds.length ) worlds.setWorlds( app._cockpitWorlds(), app.world.login );

		}

		const b = app.selected >= 0 ? bodies[ app.selected ] : null;
		const name = b && ( b.kind === 'planet' || b.kind === 'fork' ) && b.repo ? b.repo.name : null;
		if ( name && name !== worlds.sel ) worlds.select( name );
		nav.setSelected( b ? app._bodyName( b ) : null );
		worlds.setCourse( app.course );

	}

	_galaxy( screen, nav ) {

		const app = this.app, g = app.galaxy;
		if ( ! g ) return;
		const accounts = g.accounts;
		const key = ( accounts ? accounts.size : 0 ) + ':' + g.root + ':' + g.full;
		if ( key !== this.galaxyKey ) {

			this.galaxyKey = key;
			const root = accounts && accounts.get( g.root );
			let k = 0;
			if ( root ) for ( const l of root.follows || [] ) if ( accounts.has( l ) ) k ++;
			this.followed = k;

		}

		let wh = 0;
		const bodies = app.world.bodies;
		for ( let i = 0; i < bodies.length; i ++ ) if ( bodies[ i ].kind === 'wormhole' && ! bodies[ i ].prologue ) wh ++;
		// the galaxy course ( App.setCourseSystem ): here and on the NAV screen's course line
		let course = null;
		if ( app.courseSystem ) {

			const dest = app.courseSystem, route = app.courseRoute;
			const sys = g.system ? g.system( dest ) : null;
			const links = sys && sys.wormholes ? new Set( sys.wormholes.filter( ( l ) => l !== dest ) ).size : NaN;
			course = { dest, route, transit: !! app._travel, direct: !! app.courseDirect, loading: !! app.courseLoading, canJump: app.canJump ? app.canJump( app.courseDirect ? dest : route[ 1 ] ) : false, links: ! g.full && ! links ? NaN : Math.min( 8, links ) };

		}

		screen.setGalaxy( { systems: g.total || ( accounts ? accounts.size : 0 ), followed: this.followed, system: app.world.login || '', wormholes: wh, loading: g.full === false || !! g.charting, course } );
		if ( nav && nav.setGalaxyCourse ) nav.setGalaxyCourse( course ? course.dest : null, course ? ( course.direct ? 0 : course.route.length - 1 ) : 0 );

	}


	// the orbit game's layer on the NAV plot ( src/flight/orbit/OrbitGame.js view ), passed on only when what it draws changed
	_orbit( nav ) {

		const app = this.app, o = app.orbit;
		const v = o && ! this.transit && ! app.world.isPrologue ? o.view : null;
		if ( ! v || ! ( v.path || v.active ) ) { if ( this.orbitKey !== '' ) { this.orbitKey = ''; nav.setOrbit( null ); } return; }
		const r = ( x ) => Number.isFinite( x ) ? Math.round( x * 10 ) / 10 : 'x';
		const ro = ( q ) => q ? `Pe ${ fmtR( q.rPeri ) }  Ap ${ fmtR( q.rApo ) }  e ${ q.ecc.toFixed( 2 ) }${ Number.isFinite( q.periodS ) ? '  T ' + fmtT( q.periodS ) : '' }${ q.fate === 'plunge' ? '  PLUNGE' : q.fate === 'escape' ? '  ESCAPE' : q.isco ? '  ISCO' : '' }` : '';
		const q = this.orbitQ || ( this.orbitQ = {} );
		q.active = v.active;
		q.path = v.path; q.plan = v.plan; q.planAuto = v.planAuto;
		q.readout = ro( v.orbit );
		q.planReadout = v.plan ? ro( v.planOrbit ) : '';
		q.warn = !! ( v.orbit && ( v.orbit.fate !== 'orbit' || v.orbit.isco ) ) || !! ( v.planOrbit && ( v.planOrbit.fate !== 'orbit' || v.planOrbit.isco ) );
		q.apsides = v.orbit ? v.orbit.apsides.slice( 0, 2 ) : null;
		q.target = v.target;
		q.closest = v.closest;
		q.node = v.node;
		q.nodeDv = v.node && v.node.dv ? v.node.dv : null;
		q.axis = [ 'prograde', 'normal', 'radial' ].indexOf( v.axis );
		q.autopilot = v.autopilot ? v.autopilot.kind : null;
		q.status = v.status ? v.status.toUpperCase() : '';
		q.statusKind = v.message ? v.message.kind : '';
		const t = v.target, c = v.closest, n = v.node;
		const key = [ v.active, v.pathId, q.planAuto, q.status, q.statusKind, q.axis, q.autopilot, q.readout, q.planReadout,
			t ? `${ t.name }:${ r( t.pos[ 0 ] ) }:${ r( t.pos[ 2 ] ) }` : '', c ? `${ r( c.dist ) }:${ Math.ceil( c.inS ) }:${ c.encounter }` : '',
			n ? `${ n.dv ? n.dv.join( ',' ) : '' }:${ r( n.pos[ 0 ] ) }:${ r( n.pos[ 2 ] ) }:${ n.auto }` : '' ].join( '|' );
		if ( key === this.orbitKey ) return;
		this.orbitKey = key;
		nav.setOrbit( q );

	}

}

const fmtR = ( x ) => ! Number.isFinite( x ) ? 'inf' : x < 100 ? x.toFixed( 1 ) : x.toFixed( 0 );
const fmtT = ( s ) => s < 60 ? `${ Math.round( s ) }s` : `${ Math.floor( s / 60 ) }m${ String( Math.round( s % 60 ) ).padStart( 2, '0' ) }s`;

// a wormhole's ring as world points ( World._place's circle on its tilted plane ), for the NAV plot
function ringPoints( p, n = 96 ) {

	const out = new Float32Array( ( n + 1 ) * 3 ), r = p.orbitRadius, st = Math.sin( p.orbitTilt || 0 ), ct = Math.cos( p.orbitTilt || 0 );
	for ( let k = 0; k <= n; k ++ ) {

		const th = 2 * Math.PI * k / n, zp = - r * Math.sin( th );
		out[ k * 3 ] = r * Math.cos( th ); out[ k * 3 + 1 ] = - st * zp; out[ k * 3 + 2 ] = ct * zp;

	}

	return out;

}
