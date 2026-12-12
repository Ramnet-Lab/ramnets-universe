import { Vector3, Quaternion, Matrix4, Euler } from '../engine/index.js';
import { SHIP_SCALE } from './Ship.js';
import { cockpitView } from '../cockpit/layout.js';
import { CENTER_OFFSET } from './ShipGeometry.js';

const _m = new Matrix4();
const _up = new Vector3();
const _look = new Vector3();
const _fwd = new Vector3();
const _want = new Vector3();
const _eye = new Vector3();
const _rt = new Vector3();
const _ax = new Vector3( 1, 0, 0 );
const _eu = new Euler();
export const COCKPIT_NEAR_M = 0.12; // the cockpit camera's near plane at the seat, ship metres ( 0.0004 world units )
const _ctr = new Vector3();

// The chase framing, in ship metres, for the Asterline ( 33.6 m long ). Another ship scales it by its own length ( ship.lengthM ).
// The longer aft hull needs enough clearance for both engine exits to stay within the lower third of the frame, leaving the hole and
// galaxy above it. The camera sits off to port and looks a little less to port than it sits, so the hull lands right of centre,
// clear of the keys legend, and the view straight ahead passes the hull's port side instead of running into it.
const REF_LENGTH = 33.6;
const CHASE_M = new Vector3( - 11, 18.9, 63 );
const LOOK_AHEAD_M = 27;
const LOOK_UP_M = 3;
const LOOK_SIDE_M = - 5;

// The Asterline's hull box in hull metres ( forward - Z ): the saucer and the engine bodies, nose to the engine exits, keel to dome.
// Another ship gives its own as ship.hullBox ( { min, max }, the same frame ). Free look orbits its centre and stays outside it.
const HULL_BOX = { min: new Vector3( - 13.9, - 1.5, - 9 ), max: new Vector3( 13.9, 2.6, 24.6 ) };
const FREE_MARGIN = 0.1; // the camera stays this share of the ship's length clear of the hull box
const FREE_MAX = 4; // the farthest orbit radius, in ship lengths
const FREE_FIT = 0.92; // the nearest orbit keeps the whole hull box within this share of the screen's half width and half height
const FREE_PITCH = 1.5; // rad: stops short of the pole, so the view never flips
const _hc = new Vector3(), _hh = new Vector3(), _dir = new Vector3(), _fq = new Quaternion(), _cm = new Vector3();
const _bz = new Vector3(), _bx = new Vector3(), _by = new Vector3(), _bc = new Vector3(), _yup = new Vector3( 0, 1, 0 );

// Chase and cockpit cameras for the Ship. The chase camera keeps a world-space offset from the craft and
// springs it toward the desired one (the craft's own motion adds no lag), the heading is smoothed by a
// slerp; the cockpit camera is rigid, at the canopy eye point.
export class ShipCamera {

	constructor( camera, ship ) {

		this.camera = camera;
		this.ship = ship;
		this.mode = 'chase';
		this.rel = new Vector3(); // camera - craft, world
		this.relVel = new Vector3();
		this.quat = new Quaternion();
		this.snapNext = true;
		this.free = { on: false, blend: 0, yaw: 0, pitch: 0.3, r: 0.1, cyaw: 0, cpitch: 0.3, cr: 0.1 }; // free look: target ( yaw, pitch, r ) and the eased ones ( c* ); blend 0 chase .. 1 orbit
		this.cockpit = null; // a Cockpit ( src/cockpit/Cockpit.js ): the head pose and the zoom offset in cockpit mode

	}

	setMode( mode ) {

		this.mode = mode;
		this.snapNext = true;
		this.setFreeLook( false, true );
		const cam = this.camera;
		if ( mode === 'cockpit' ) { cam.fov = 80; cam.near = COCKPIT_NEAR_M * SHIP_SCALE; } else { cam.fov = 62; cam.near = 0.002; }
		cam.far = 5000;
		cam.updateProjectionMatrix();
		this.ship.setView( mode === 'cockpit' ? 'cockpit' : 'external' );
		if ( this.cockpit ) this.cockpit.setActive( mode === 'cockpit' );

	}

	// the ship's length over the Asterline's: every chase distance scales by it
	scale() {

		return ( this.ship.lengthM || REF_LENGTH ) / REF_LENGTH;

	}

	// the chase offset in the craft's frame, world units; a portrait screen ( a phone ) sees a narrow slice of the width: the camera
	// backs off so the craft keeps about the same share of the width it has on a landscape screen ( up to 1.9 x the distance )
	_chase( out ) {

		const a = this.camera.aspect, back = a < 1 ? Math.min( 1.9, Math.pow( 1 / a, 0.75 ) ) : 1;
		out.copy( CHASE_M ).multiplyScalar( back * this.scale() * SHIP_SCALE );
		out.x *= this._side();
		return out;

	}

	// the share of the sideways offsets a screen keeps: a narrower one sees less of the width, so the hull moves less off centre
	// and stays in frame ( 1 from a 16:10 screen up )
	_side() {

		return Math.min( 1, this.camera.aspect / 1.6 );

	}

	// the camera's orientation relative to the ship's at rest ( head centred ): the chase camera sits off the axis and looks at the
	// look point, a pitch and a yaw in the craft's frame; the cockpit adds the seat's pitch ( cockpitView ). Switching views puts the
	// ship at camera * offset^-1, so the view does not turn.
	viewOffset( mode, out = new Quaternion() ) {

		// another ship's seat rests at its own pitch ( ship.seatPitch, the Ranger's )
		if ( mode === 'cockpit' ) return out.setFromAxisAngle( _ax, this.ship.seatPitch ? this.ship.seatPitch( this.camera.aspect ) : cockpitView( this.camera.aspect ).pitch );
		const k = this.scale() * SHIP_SCALE, c = this._chase( _cm );
		const dx = LOOK_SIDE_M * k * this._side() - c.x, dy = LOOK_UP_M * k - c.y, dz = - LOOK_AHEAD_M * k - c.z;
		_eu.set( Math.atan2( dy, Math.hypot( dx, dz ) ), Math.atan2( - dx, - dz ), 0, 'YXZ' );
		return out.setFromEuler( _eu );

	}

	// a view change into mode: the craft turns so the camera's current view ( what is ahead, what is up ) stays where it was
	keepView( mode ) {

		this.ship.quaternion.copy( this.camera.quaternion ).multiply( this.viewOffset( mode, _fq ).invert() ).normalize();

	}

	// the hull origin in the ship group frame ( metres ): another ship gives its own as ship.centerOffset
	_origin() {

		return this.ship.centerOffset || CENTER_OFFSET;

	}

	// the hull box in the ship group frame: centre and half extents grown by the margin ( metres )
	_hullBox() {

		const b = this.ship.hullBox || HULL_BOX;
		_hc.copy( b.min ).add( b.max ).multiplyScalar( 0.5 ).add( this._origin() );
		_hh.copy( b.max ).sub( b.min ).multiplyScalar( 0.5 ).addScalar( FREE_MARGIN * ( this.ship.lengthM || REF_LENGTH ) );

	}

	// the nearest orbit radius ( world ) along a unit direction in the ship frame: outside the grown hull box, and far enough that
	// every corner of the hull box projects inside the screen. Over the dome or under the keel the box alone would allow a few metres,
	// a view of one panel. The camera looks at the box centre with the ship's up, as _freeLook's lookAt does; a corner c ( from the
	// centre ) sits at depth r - c.z and needs | c.x | <= tan( fov / 2 ) * aspect * depth, and the same for c.y with tan( fov / 2 )
	freeMinRadius( dx, dy, dz ) {

		this._hullBox();
		let r = Math.min( _hh.x / Math.max( Math.abs( dx ), 1e-6 ), _hh.y / Math.max( Math.abs( dy ), 1e-6 ), _hh.z / Math.max( Math.abs( dz ), 1e-6 ) );
		const cam = this.camera, tv = Math.tan( cam.fov * Math.PI / 360 ) * FREE_FIT, th = tv * cam.aspect;
		_bz.set( dx, dy, dz ).normalize();
		_bx.crossVectors( _yup, _bz );
		if ( _bx.lengthSq() < 1e-8 ) _bx.set( 1, 0, 0 ); // straight over the pole: any level right axis
		_bx.normalize();
		_by.crossVectors( _bz, _bx );
		const b = this.ship.hullBox || HULL_BOX;
		const hx = ( b.max.x - b.min.x ) / 2, hy = ( b.max.y - b.min.y ) / 2, hz = ( b.max.z - b.min.z ) / 2;
		for ( let i = 0; i < 8; i ++ ) {

			_bc.set( i & 1 ? hx : - hx, i & 2 ? hy : - hy, i & 4 ? hz : - hz );
			const cz = _bc.dot( _bz );
			r = Math.max( r, cz + Math.abs( _bc.dot( _bx ) ) / th, cz + Math.abs( _bc.dot( _by ) ) / tv );

		}

		return r * SHIP_SCALE;

	}

	// on: the camera leaves the chase seat for an orbit about the hull that starts where the chase camera is; off: it eases back.
	// now: no easing ( a view change )
	setFreeLook( on, now ) {

		const f = this.free;
		if ( on && this.mode !== 'chase' ) on = false;
		if ( on && ! f.on ) {

			// the orbit starts from the chase camera's direction off the hull's centre
			this._hullBox();
			_dir.copy( _hc ).sub( this._origin() ).multiplyScalar( - SHIP_SCALE ).add( this._chase( _cm ) ); // the chase offset is from the hull origin, the orbit's from the box centre
			f.r = f.cr = _dir.length();
			f.yaw = f.cyaw = Math.atan2( _dir.x, _dir.z );
			f.pitch = f.cpitch = Math.asin( _dir.y / f.r );

		}

		f.on = on;
		if ( now ) f.blend = on ? 1 : 0;

	}

	// mouse or touch drag ( px ), wheel notches and pinch ( px ) while free look is on
	orbit( dx, dy, wheel, pinch ) {

		const f = this.free;
		if ( ! f.on ) return;
		f.yaw -= dx * 0.0055;
		f.pitch = Math.max( - FREE_PITCH, Math.min( FREE_PITCH, f.pitch + dy * 0.0055 ) );
		f.r *= Math.exp( wheel * 0.12 - pinch * 0.004 );
		this._clampFree();

	}

	_clampFree() {

		const f = this.free, cp = Math.cos( f.pitch );
		const rmax = FREE_MAX * ( this.ship.lengthM || REF_LENGTH ) * SHIP_SCALE;
		f.r = Math.max( this.freeMinRadius( Math.sin( f.yaw ) * cp, Math.sin( f.pitch ), Math.cos( f.yaw ) * cp ), Math.min( rmax, f.r ) );

	}

	// blends the orbit pose over whatever the chase code just wrote to the camera
	_freeLook( dt ) {

		const f = this.free, ship = this.ship, cam = this.camera;
		const aim = f.on ? 1 : 0;
		f.blend += ( aim - f.blend ) * ( 1 - Math.exp( - dt * 6 ) );
		if ( Math.abs( aim - f.blend ) < 0.002 ) f.blend = aim;
		if ( ! f.on && f.blend === 0 ) return;
		// the eased orbit, never inside the hull box either
		const k = 1 - Math.exp( - dt * 14 );
		this._clampFree();
		f.cyaw += ( f.yaw - f.cyaw ) * k;
		f.cpitch += ( f.pitch - f.cpitch ) * k;
		f.cr += ( f.r - f.cr ) * k;
		let cp = Math.cos( f.cpitch );
		_dir.set( Math.sin( f.cyaw ) * cp, Math.sin( f.cpitch ), Math.cos( f.cyaw ) * cp );
		f.cr = Math.max( f.cr, this.freeMinRadius( _dir.x, _dir.y, _dir.z ) );
		this._hullBox();
		const s = f.blend * f.blend * ( 3 - 2 * f.blend );
		_ctr.copy( _hc ).multiplyScalar( SHIP_SCALE ).applyQuaternion( ship.quaternion ).add( ship.position );
		_up.set( 0, 1, 0 ).applyQuaternion( ship.quaternion );
		_eye.copy( _dir ).multiplyScalar( f.cr ).applyQuaternion( ship.quaternion ).add( _ctr );
		_m.lookAt( _eye, _ctr, _up );
		_fq.setFromRotationMatrix( _m );
		if ( s >= 1 ) { cam.position.copy( _eye ); cam.quaternion.copy( _fq ); return; }
		// part way: the eye moves along the orbit between the chase seat and the orbit pose ( yaw, pitch and radius about the hull's
		// centre ), never on a straight line that could cut through the hull, and stays outside the grown hull box all the way
		_cm.copy( cam.position ).sub( _ctr ).applyQuaternion( _fq.copy( ship.quaternion ).invert() );
		const r0 = _cm.length(), y0 = Math.atan2( _cm.x, _cm.z ), p0 = Math.asin( Math.max( - 1, Math.min( 1, _cm.y / Math.max( r0, 1e-9 ) ) ) );
		let dy = f.cyaw - y0;
		dy -= Math.round( dy / ( 2 * Math.PI ) ) * 2 * Math.PI; // the short way round
		const yaw = y0 + dy * s, pitch = p0 + ( f.cpitch - p0 ) * s;
		cp = Math.cos( pitch );
		_dir.set( Math.sin( yaw ) * cp, Math.sin( pitch ), Math.cos( yaw ) * cp );
		const r = Math.max( r0 + ( f.cr - r0 ) * s, this.freeMinRadius( _dir.x, _dir.y, _dir.z ) );
		cam.position.copy( _dir ).multiplyScalar( r ).applyQuaternion( ship.quaternion ).add( _ctr );
		_m.lookAt( _eye, _ctr, _up );
		_fq.setFromRotationMatrix( _m );
		cam.quaternion.slerp( _fq, s );

	}

	update( dt ) {

		const ship = this.ship, cam = this.camera;
		if ( this.mode === 'cockpit' ) {

			// 80 degrees vertical; portrait screens get cockpitView's wider or phone-tight fov ( the Cockpit adds its pitch )
			// the near plane follows the cockpit's zoom: a screen read up close sits nearer than the seat's 12 cm near plane
			// a zoomed screen narrows it ( Cockpit.fov )
			const fov = this.cockpit && this.cockpit.active ? this.cockpit.fov() : cockpitView( cam.aspect ).fov;
			const near = ( this.cockpit ? this.cockpit.nearM : COCKPIT_NEAR_M ) * SHIP_SCALE;
			if ( Math.abs( cam.fov - fov ) > 1e-3 || cam.near !== near ) { cam.fov = fov; cam.near = near; cam.updateProjectionMatrix(); }

			// the pilot's eye, plus the head pose and zoom of the cockpit ( ship space, metres ) when one is attached
			const ck = this.cockpit;
			_eye.copy( ck ? ck.eye : ship.cockpitEye );
			cam.quaternion.copy( ship.quaternion );
			if ( ck ) cam.quaternion.multiply( ck.headQuat );
			cam.position.copy( _eye ).multiplyScalar( SHIP_SCALE ).applyQuaternion( ship.quaternion ).add( ship.position );
			return;

		}

		if ( this.snapNext ) this.quat.copy( ship.quaternion );
		this.quat.slerp( ship.quaternion, 1 - Math.exp( - dt * 4 ) );
		this._chase( _want ).applyQuaternion( this.quat );
		if ( this.snapNext ) { this.rel.copy( _want ); this.relVel.set( 0, 0, 0 ); this.snapNext = false; }
		// critically damped spring, sub-stepped for stability at low frame rates
		const k = 70, c = 2 * Math.sqrt( k ), n = Math.max( 1, Math.ceil( dt / 0.004 ) ), h = dt / n;
		for ( let i = 0; i < n; i ++ ) {

			this.relVel.addScaledVector( _fwd.copy( _want ).sub( this.rel ).multiplyScalar( k ).addScaledVector( this.relVel, - c ), h );
			this.rel.addScaledVector( this.relVel, h );

		}

		// the hull's own centre ( the group origin is the pilot's eye, a few metres ahead of it )
		_ctr.copy( this._origin() ).multiplyScalar( SHIP_SCALE ).applyQuaternion( ship.quaternion ).add( ship.position );
		cam.position.copy( _ctr ).add( this.rel );
		_fwd.set( 0, 0, - 1 ).applyQuaternion( this.quat );
		_up.set( 0, 1, 0 ).applyQuaternion( this.quat );
		const ks = this.scale() * SHIP_SCALE;
		_rt.set( 1, 0, 0 ).applyQuaternion( this.quat );
		_look.copy( _ctr ).addScaledVector( _fwd, LOOK_AHEAD_M * ks ).addScaledVector( _up, LOOK_UP_M * ks ).addScaledVector( _rt, LOOK_SIDE_M * ks * this._side() );
		_m.lookAt( cam.position, _look, _up );
		cam.quaternion.setFromRotationMatrix( _m );
		this._freeLook( dt );

	}

}
