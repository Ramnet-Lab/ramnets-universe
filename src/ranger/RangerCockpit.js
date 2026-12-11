import './tarsPlace.js'; // first: it sets the robot's place from the craft's constants
import { Mesh, Vector3, Vector4, Quaternion, Euler, Matrix4, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { createScreens } from '../cockpit/screens/index.js';
import { screenMaterial } from '../cockpit/CockpitMaterials.js';
import { Cockpit, ROBOT_NAME } from '../cockpit/Cockpit.js';
import { MARS } from '../cockpit/layout.js';
import { TarsRig, TARS_GLB } from '../cockpit/TarsRig.js';
import { MarsBody } from '../mars/MarsBody.js';
import { SEAT_X, SEAT_Y, SEAT_Z } from './seat.js';
import { TARS, DEG, cockpitView, seatPitch } from './layout.js';
import { COCKPIT_EYE, CABIN_WALK } from './RangerGeometry.js';

// The Ranger's first-person cockpit: ghzgod's ( his src/cockpit/Cockpit.js: the dash's screen quads, the head, the zoom, the walk
// over his cabin floor ) behind the interface the App uses of the Asterline's Cockpit ( src/cockpit/Cockpit.js ), so the App drives
// either one. His dash has five screens ( worlds, nav, flight, galaxy, clocks ): they show the Asterline's screen painters, the same
// objects when both cockpits exist ( `screens` ), so the feed, Mars' lines and the course reach whichever ship is flown.
//
// What only the Asterline has is absent here and reads as "none": no crew stations, science station, main viewer, GHZ rack, holo
// table or robot. The stand-ins below ( crew, viewer, science, station, seatSpecs ) answer the App's questions about them.
//
// The robot: ghzgod's TARS stands in his bay behind the seats. He is left out until the Asterline's robot is replaced with him;
// TARS stands in his bay behind the seats ( tarsPlace.js ) and walks the aisle ( the TARS section below ).

const SCREEN_KEYS = [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks' ];
const YAW_LIM = 100 * DEG, PITCH_MIN = - 60 * DEG, PITCH_MAX = 50 * DEG;
const DRAG_RAD_PER_PX = 0.0034; // 0.2 degrees per pixel
const CLICK_SLOP = 5; // px
const UPLOAD_EVERY = 1 / 15; // s, per screen ( a screen uploads only when it repainted )
const UPLOAD_EVERY_ZOOMED = 1 / 30; // the screen being read
const ZOOM_TIME = 1.2; // s
const FILL = 0.85; // the zoomed screen fills this share of the view height
const READ_SCALE = 0.62; // css px per canvas px, at least, for a zoomed screen on a narrow view
const SEAT_NEAR = 0.12, MIN_NEAR = 0.015; // m: the seat's near plane, and its floor while zoomed
const ZOOM_DIST = 0.3; // m: the zoomed eye stands this far in front of the screen, and the field of view narrows to frame it
const WALK_SPEED = 1.4, RUN_SPEED = 2.6, WALK_LOOK = 0.0022, WALK_PITCH = 80 * DEG;
const HEAD_ROOM = 0.22;
const INTERACT_REACH = 2.6; // m: on foot, the walk-up prompt names a dash screen this close along the centre ray ( as the Asterline's )
const SCREEN_NAMES = { worlds: 'Worlds', nav: 'Nav', flight: 'Flight', galaxy: 'Galaxy', clocks: 'Clocks' }; // m: the eye stays this far under the cabin's sloping ceiling

// ---- TARS: his docked pose, his floor and his places ( eye frame unless said )
// His size is his model's ( the Asterline's MARS numbers ). ghzgod's bay ( tarsPlace.js ) is as tall as he is only on its centre
// line: its ceiling slopes down to starboard, with a switch panel under it, and a floor rail runs along its starboard side; in front
// of it the shell still slopes too low for a bar lifted in his stride. So he docks TARS_SHIFT forward and inboard of the bay's floor,
// facing the seats, where nothing of the cabin touches him standing or striding ( test/ranger.mjs checks his model against the
// cabin's triangles, docked and on every walk ). The porch is in front of him ( negative ):
// he walks out forwards and backs in ( MarsBody ).
const TARS_SHIFT = new Vector3( - 0.4, 0, - 0.75 );
const TARS_DOCK = TARS.base.clone().add( TARS_SHIFT );
const TARS_LAYOUT = { h: MARS.h, d: MARS.d, slab: MARS.slab, gap: MARS.gap, hinge: MARS.hinge, pitch: MARS.pitch, screen: MARS.screen, base: TARS_DOCK, normal: TARS.normal, right: TARS.right, porch: - 0.45 };
const TARS_SEAT = { x: SEAT_X, y: SEAT_Y, z: SEAT_Z };
// The floor his centre may stand on, hull metres: the aisle between the seat backs and the aft lockers, as wide and as long as
// the cabin's sloping ceiling, its overhead panels and the lockers leave him ( he is 1.83 m tall and 0.91 m wide, turns on the
// spot and lifts his bars as he strides ), and a strip from the aisle to his porch
const TARS_FLOOR = [ { x0: - 0.36, z0: 0.4, x1: 0.36, z1: 1.95 }, { x0: 0.3, z0: 1.55, x1: 0.45, z1: 1.65 } ];
const TARS_WALK = {
	radius: 0.5, // MarsNav's clearance: the areas are already his centre's, so nothing is grown
	areas: TARS_FLOOR.map( ( a ) => ( { min: [ a.x0 - SEAT_X, CABIN_WALK.floor, a.z0 - SEAT_Z ], max: [ a.x1 - SEAT_X, CABIN_WALK.floor, a.z1 - SEAT_Z ] } ) ),
};
// where he goes on a tour or when asked ( the names the chat knows, src/mars/actions.js ): hull metres, and what he looks at
const TARS_SPOTS = {
	bow: { at: [ 0, 0.45 ], look: [ 0, - 5 ], say: 'the bow' },
	window: { at: [ 0.2, 1.4 ], look: [ 3, 1.4 ], say: 'the starboard windows' },
	portWindow: { at: [ - 0.2, 1.4 ], look: [ - 3, 1.4 ], say: 'the port windows' },
	aft: { at: [ 0, 1.9 ], look: [ 0, 7 ], say: 'the aft hatch' },
};
const _none = [];

const _v = new Vector3();
const _e = new Euler( 0, 0, 0, 'YXZ' );
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _dir = new Vector3();
const _o = new Vector3();

const ease = ( k ) => k < 0.5 ? 4 * k * k * k : 1 - Math.pow( - 2 * k + 2, 3 ) / 2;

function quadGeometry( q ) {

	const hw = q.w / 2, hh = q.h / 2;
	const corner = ( sx, sy ) => _v.copy( q.center ).addScaledVector( q.right, sx * hw ).addScaledVector( q.up, sy * hh ).toArray();
	// uv: ( 0, 0 ) is the top left, as in the canvas
	const tl = corner( - 1, 1 ), tr = corner( 1, 1 ), br = corner( 1, - 1 ), bl = corner( - 1, - 1 );
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( [ ...tl, ...bl, ...br, ...tl, ...br, ...tr ] ), 3 ) );
	const n = [];
	for ( let i = 0; i < 6; i ++ ) n.push( q.normal.x, q.normal.y, q.normal.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( n ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ] ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// the Asterline's systems the Ranger does not carry, as the App asks after them
const NO_CREW = { setApp() {}, act() {}, frame() {}, seatNear: () => null, isNear: () => false, poses: {} };
const NO_VIEWER = { setApp() {}, clear() {}, hover() {}, attach() {}, frame() {}, feeds: () => false, pick: () => null, act() {} };

export class RangerCockpit {

	// screens: the Asterline cockpit's painters when it was built first ( else new ones, which it then takes: App._ensureCockpit )
	constructor( { ship, camera, screens = null } ) {

		ship.build();
		this.ship = ship;
		this.camera = camera;
		this.screens = screens || createScreens();
		this.quads = {};
		for ( const k of SCREEN_KEYS ) this.quads[ k ] = ship.cockpitQuads[ k ];
		this.keys = [];
		this.active = false;
		this.noPane = true; // the holo card has no pane of the Asterline's to sit on here ( HoloHud ): it uses glassQuad

		// the Asterline's stations, as "none"
		this.station = 'helm';
		this.science = NO_CREW; // a deck is "already mounted": the App never builds one here ( App._ensureScience )
		this.scienceNear = false;
		this.atScienceSeat = false;
		this.seatSpecs = {};
		this.holoGroups = [];
		this.crew = NO_CREW;
		this.viewer = NO_VIEWER;
		// the robot's place: where he stands ( eye frame, metres ), how he faces, his size, and the floor his centre may stand on
		this.tars = { base: TARS_DOCK.clone(), normal: TARS.normal.clone(), right: TARS.right.clone(), h: TARS.h, d: TARS.d, halfW: TARS.halfW, walk: TARS_WALK };
		this._mars = null; // his body ( _buildTars, below ); `mars` once his model is in

		// head: yaw / pitch ( radians, relative to the ship ), targets and smoothed values
		this.yawT = 0; this.pitchT = 0; this.yaw = 0; this.pitch = 0;
		this.eye = COCKPIT_EYE.clone(); // camera position, ship space metres ( the seat, the zoom pose, or the walker's )
		this.headQuat = new Quaternion(); // camera orientation relative to the ship
		this.walking = false; // on foot in the cabin ( F )
		this.feet = new Vector3();
		this.walkYaw = 0; this.walkPitch = 0;
		this._walk = CABIN_WALK;
		this.seatQuat = new Quaternion();

		// zoom: toward a screen along its normal, 1.2 s cubic ease
		this.zoomName = null;
		this.zoomDir = 0; // +1 going in, -1 going back, 0 at the seat
		this.zoomK = 0;
		this.zoomPos = new Vector3();
		this.zoomQuat = new Quaternion();
		this.aspect = 16 / 9;
		this.viewH = 900; // css px, from the last pointer event
		this.zoomD = 0; this.zoomPan = 0; this.zoomPanMax = 0;
		this.zoomTh = 1;
		this.th = 1; // tan( fov / 2 ) for this frame's head pose ( see fov() )
		this.nearM = SEAT_NEAR; // the camera's near plane, ship metres ( ShipCamera reads it )

		this.down = null; // { x, y, moved }
		this.touch = false;
		this.hoverName = null;
		this.hoverXY = [ 0, 0 ];
		this.cursor = 'grab';
		this.time = 0;

		// GPU textures, one per screen, created once and refreshed in place
		this.tex = {};
		this.meshes = {};
		this.last = {};
		for ( const k of SCREEN_KEYS ) {

			const s = this.screens[ k ];
			const t = this.tex[ k ] = new Texture( {
				label: 'ranger cockpit ' + k, width: s.canvas.width, height: s.canvas.height, format: 'rgba8unorm-srgb',
				usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp',
			} );
			t.getGPU();
			this.last[ k ] = - 1;
			this.meshes[ k ] = ship.addInterior( 'cockpit_screen_' + k, new Mesh( quadGeometry( this.quads[ k ] ), screenMaterial( k, t ) ) );
			this.keys.push( k );

		}

		this._buildTars();
		this._updateHead( 0 );

	}

	// the window panes the HUD is clipped to ( Cockpit.windowPolygon reads _glassLoops ): none until the craft model is in
	get _glassLoops() {

		return this.ship.windows;

	}

	// ---- what the Asterline's cockpit mounts on itself: nothing of it here
	mountScience() { return []; }
	mountHolo() { return []; }
	addSeat() {}
	seatNear() { return false; }
	seatedAt() { return false; }

	// ---- activation ---------------------------------------------------------------------------------

	setActive( on ) {

		this.active = !! on;
		if ( this.music ) this.music.setVisible( on ); // the music bar ( MusicHolo ): its frame stops with this cockpit's update
		if ( ! on ) {

			this.zoomName = null; this.zoomDir = 0; this.zoomK = 0; this.down = null;
			this._hover( null, 0, 0 );
			this.walking = false; // leaving the cockpit view puts the pilot back in the seat
			this.yaw = this.yawT = 0; this.pitch = this.pitchT = 0;

		} else {

			for ( const k of this.keys ) { this.screens[ k ].dirty = true; this.last[ k ] = - 1; }

		}

	}

	// ---- zoom ---------------------------------------------------------------------------------------

	get zoomed() {

		return this.zoomName !== null && this.zoomDir > 0;

	}

	// as the Asterline's: the screen framed at the seat's field of view, then seen from ZOOM_DIST through a narrower one; on a narrow
	// view a wide screen comes in to a readable scale and pans with a drag
	zoomTo( name ) {

		if ( ! name || ! this.quads[ name ] ) {

			if ( this.zoomName !== null ) this.zoomDir = - 1;
			return;

		}

		const q = this.quads[ name ];
		const th = this._seatTh();
		let d = Math.max( q.h / FILL / ( 2 * th ), q.w / 0.92 / ( 2 * th * this.aspect ) );
		const cw = this.screens[ name ].width;
		const f = this.viewH / 2 / th; // css px per metre at 1 m
		const dRead = q.w * f / ( cw * READ_SCALE ), dTall = q.h / 0.96 / ( 2 * th );
		if ( dRead < d ) d = Math.max( dRead, dTall );
		this.zoomPanMax = Math.max( 0, q.w / 2 - 0.96 * d * th * this.aspect );
		this.zoomTh = th * d / ZOOM_DIST;
		this.zoomD = d = ZOOM_DIST;
		this.zoomPan = - this.zoomPanMax;
		this.zoomPos.copy( q.center ).addScaledVector( q.normal, d ).addScaledVector( q.right, this.zoomPan );
		_m.makeBasis( q.right, q.up, q.normal );
		this.zoomQuat.setFromRotationMatrix( _m );
		this.zoomName = name;
		this.zoomDir = 1;

	}

	escape() {

		if ( this.music && this.music.open ) { this.music.expand( false ); return true; } // the music bar's open track list folds first
		if ( this.zoomName === null || this.zoomDir < 0 ) return false;
		this.zoomTo( null );
		return true;

	}

	// ---- per frame ----------------------------------------------------------------------------------

	// the seat's pitch at rest ( layout.js )
	_restPitch( aspect = this.aspect ) {

		return seatPitch( aspect );

	}

	_seatTh() {

		return Math.tan( cockpitView( this.aspect ).fov * DEG / 2 );

	}

	// the camera's vertical fov ( degrees ) for this frame: the seat's, narrowing toward the zoom's as the eye comes in
	fov() {

		return 2 * Math.atan( this.th ) / DEG;

	}

	_updateHead( dt ) {

		if ( this.walking ) {

			// on foot: the eye at standing height, ducking under the hull's sloping ceiling toward the walls
			this.headQuat.setFromEuler( _e.set( this.walkPitch, this.walkYaw, 0 ) );
			const w = this._walk, room = w.ceilingAt( this.feet.x, this.feet.z ) - this.feet.y - HEAD_ROOM;
			this.eye.set( this.feet.x, this.feet.y + Math.max( 0.9, Math.min( w.eye, room ) ), this.feet.z );
			this.th = this._seatTh();
			this.nearM = SEAT_NEAR;
			return;

		}

		const k = dt > 0 ? 1 - Math.exp( - dt * 12 ) : 1;
		this.yaw += ( this.yawT - this.yaw ) * k;
		this.pitch += ( this.pitchT - this.pitch ) * k;
		this.seatQuat.setFromEuler( _e.set( this.pitch + this._restPitch(), this.yaw, 0 ) );
		const z = ease( this.zoomK );
		this.headQuat.copy( this.seatQuat );
		this.eye.copy( COCKPIT_EYE );
		// fov eased in log space, so the screen grows at a steady rate
		const ts = this._seatTh();
		this.th = this.zoomName !== null && z > 0 ? ts * Math.pow( this.zoomTh / ts, z ) : ts;
		if ( z > 0 ) {

			this.headQuat.slerp( this.zoomQuat, z );
			this.eye.lerp( this.zoomPos, z );

		}

		// the near plane stays at most half the eye's distance from the zoomed screen's plane
		const q = this.zoomName !== null && this.zoomK > 0 ? this.quads[ this.zoomName ] : null;
		this.nearM = q ? Math.max( MIN_NEAR, Math.min( SEAT_NEAR, 0.5 * _v.copy( this.eye ).sub( q.center ).dot( q.normal ) ) ) : SEAT_NEAR;

	}

	// stand up from the seat and walk the cabin, or sit back down at the helm ( the Ranger has no other seat to take: the
	// Asterline's `station` argument is not used )
	setWalking( on ) {

		on = !! on && this.active;
		if ( on === this.walking ) return;
		this.walking = on;
		this.down = null;
		this.zoomName = null; this.zoomDir = 0; this.zoomK = 0;
		if ( on ) {

			const w = this._walk;
			this.feet.set( w.seat[ 0 ], w.seat[ 1 ], w.seat[ 2 ] );
			this.walkYaw = this.yaw;
			this.walkPitch = 0;

		} else { this.yaw = this.yawT = 0; this.pitch = this.pitchT = 0; }

		this._updateHead( 0 );

	}

	// one frame on foot: fwd / strafe in -1..1 ( W S / D A ), run ( Shift ), look in mouse pixels ( pointer lock )
	walkStep( dt, fwd, strafe, run, lookX, lookY ) {

		if ( ! this.walking ) return;
		this.walkYaw -= lookX * WALK_LOOK;
		this.walkPitch = Math.min( WALK_PITCH, Math.max( - WALK_PITCH, this.walkPitch - lookY * WALK_LOOK ) );
		const v = ( run ? RUN_SPEED : WALK_SPEED ) * Math.min( dt, 0.25 ) / Math.max( 1, Math.hypot( fwd, strafe ) ), sy = Math.sin( this.walkYaw ), cy = Math.cos( this.walkYaw );
		const dx = ( - sy * fwd + cy * strafe ) * v, dz = ( - cy * fwd - sy * strafe ) * v;
		const f = this.feet;
		// slide along the walls: the whole step if it stays on the floor, else the part along one axis. Small swept steps, so a slow
		// frame never carries the walker through a wall between two floor boxes
		const steps = Math.max( 1, Math.ceil( Math.hypot( dx, dz ) / 0.08 ) );
		for ( let i = 0; i < steps; i ++ ) {

			for ( const [ mx, mz ] of [ [ dx / steps, dz / steps ], [ dx / steps, 0 ], [ 0, dz / steps ] ] ) if ( ( mx || mz ) && this._floorAt( f.x + mx, f.z + mz ) && ! this._tarsBlocks( f.x + mx, f.z + mz ) ) { f.x += mx; f.z += mz; break; }

		}

		const a = this._floorAt( f.x, f.z );
		if ( a ) f.y += ( a.min[ 1 ] - f.y ) * Math.min( 1, dt * 10 ); // steps and ramps ease the eye up or down

	}

	_floorAt( x, z ) {

		for ( const a of this._walk.areas ) if ( x >= a.min[ 0 ] && x <= a.max[ 0 ] && z >= a.min[ 2 ] && z <= a.max[ 2 ] ) return a;
		return null;

	}

	update( dt ) {

		if ( ! this.active ) return;
		this.time += dt;
		if ( this.camera.aspect ) this.aspect = this.camera.aspect;

		if ( this.zoomDir !== 0 ) {

			this.zoomK = Math.min( 1, Math.max( 0, this.zoomK + this.zoomDir * dt / ZOOM_TIME ) );
			if ( this.zoomDir < 0 && this.zoomK <= 0 ) { this.zoomName = null; this.zoomDir = 0; }

		}

		// the NAV plot's part in view ( a zoomed screen wider than the view shows a slice of it ): its labels stay inside
		const nq = this.quads.nav;
		if ( this.zoomName === 'nav' && this.zoomDir > 0 && this.zoomPanMax > 0 ) {

			const half = ( nq.w / 2 - this.zoomPanMax ) / nq.w, mid = 0.5 + this.zoomPan / nq.w;
			this.screens.nav.setView( mid - half, mid + half );

		} else this.screens.nav.setView( 0, 1 );

		this._updateHead( dt );
		this._tarsFrame( dt );

		// one screen repaints and uploads per frame besides the zoomed one and first pictures: each upload regenerates a mip chain
		let budget = 1;
		this._turn = ( this._turn | 0 ) + 1;
		for ( let j = 0; j < this.keys.length; j ++ ) {

			const k = this.keys[ ( this._turn + j ) % this.keys.length ], s = this.screens[ k ];
			s.update( dt );
			const must = this.last[ k ] < 0 || k === this.zoomName;
			if ( ! must && ( budget <= 0 || this.time - this.last[ k ] < ( k === this.zoomName ? UPLOAD_EVERY_ZOOMED : UPLOAD_EVERY ) ) ) continue;
			if ( k === this.zoomName && this.last[ k ] >= 0 && this.time - this.last[ k ] < UPLOAD_EVERY_ZOOMED ) continue;
			if ( ! s.draw() ) continue;
			if ( ! must ) budget --;
			this.last[ k ] = this.time;
			GPU.queue.copyExternalImageToTexture( { source: s.canvas }, { texture: this.tex[ k ].getGPU() }, [ s.canvas.width, s.canvas.height ] );
			generateMipmaps( this.tex[ k ] );

		}
		if ( this.music ) this.music.frame( dt ); // the music bar over the flight screen ( MusicHolo )

	}

	// ---- the windows on screen ( the HUD's clip and the holo card's place ) --------------------------

	// the forward panes as seen from the seat looking ahead: [ x0, y0, x1, y1 ] CSS px, the box the holo card is placed against
	glassBand( w, h, fov ) {

		const f = ( h / 2 ) / Math.tan( fov * DEG / 2 );
		_q.setFromEuler( _e.set( this._restPitch( w / h ), 0, 0 ) ).invert();
		let x0 = Infinity, y0 = Infinity, x1 = - Infinity, y1 = - Infinity;
		for ( const win of this.ship.windows ) {

			for ( const p of win.pts ) {

				_v.copy( p ).sub( COCKPIT_EYE ).applyQuaternion( _q );
				if ( _v.z > - 0.3 ) continue; // beside or behind the seat
				const x = w / 2 + _v.x / - _v.z * f, y = h / 2 - _v.y / - _v.z * f;
				if ( x < 0 || x > w || y < 0 || y > h ) continue;
				x0 = Math.min( x0, x ); x1 = Math.max( x1, x ); y0 = Math.min( y0, y ); y1 = Math.max( y1, y );

			}

		}

		return x1 > x0 ? [ x0, y0, x1, y1 ] : [ 0, 0, w, h * 0.46 ];

	}

	// A combiner HUD for the holo card: the rect ( CSS px, as seen from the seat looking ahead ) laid on a plane across the view
	// CARD_DIST ahead of the seat ( the Ranger's panes are small and each faces its own way, so the card hangs in front of them
	// rather than on one ), then projected for the current head pose and eye. Corners top left, top right, bottom right, bottom
	// left into out, or null when one is behind the eye. Fixed in the craft: it stays put while the head turns
	glassQuad( x, y, wPx, hPx, w, h, fov, out = [] ) {

		const CARD_DIST = 0.9;
		const th = Math.tan( fov * DEG / 2 ), f = ( h / 2 ) / th, a = w / h;
		_q.setFromEuler( _e.set( this._restPitch( a ), 0, 0 ) ); // the seat, looking ahead
		_q2.copy( this.headQuat ).invert();
		out.length = 0;
		for ( let k = 0; k < 4; k ++ ) {

			const px = k === 1 || k === 2 ? x + wPx : x, py = k >= 2 ? y + hPx : y;
			_dir.set( ( px / w * 2 - 1 ) * th * a, ( 1 - py / h * 2 ) * th, - 1 ).multiplyScalar( CARD_DIST ).applyQuaternion( _q );
			_v.copy( _dir ).add( COCKPIT_EYE ).sub( this.eye ).applyQuaternion( _q2 );
			if ( _v.z > - 0.05 ) return null;
			out.push( w / 2 + _v.x / - _v.z * f, h / 2 - _v.y / - _v.z * f );

		}

		return out;

	}

	// ---- picking ------------------------------------------------------------------------------------

	// ray through the pointer, ship space ( origin = the camera, direction unit )
	_ray( x, y, w, h ) {

		this.aspect = w / h;
		this.viewH = h;
		const th = this.th;
		_dir.set( ( x / w * 2 - 1 ) * th * this.aspect, ( 1 - y / h * 2 ) * th, - 1 ).normalize().applyQuaternion( this.headQuat );
		_o.copy( this.eye );

	}

	// nearest screen under the ray, with ( u, v ) from the top left
	_pick( x, y, w, h ) {

		this._ray( x, y, w, h );
		let best = null, bt = 1e9;
		for ( const k of this.keys ) {

			const q = this.quads[ k ];
			const dn = _dir.dot( q.normal );
			if ( dn >= - 1e-4 ) continue;
			const t = _v.copy( q.center ).sub( _o ).dot( q.normal ) / dn;
			if ( t <= 0 || t >= bt ) continue;
			_v.copy( _o ).addScaledVector( _dir, t ).sub( q.center );
			const lx = _v.dot( q.right ), ly = _v.dot( q.up );
			if ( Math.abs( lx ) > q.w / 2 || Math.abs( ly ) > q.h / 2 ) continue;
			bt = t;
			// px: the screen's canvas px per css px here
			const px = this.screens[ k ].width / q.w * t * 2 * this.th / h / Math.max( 0.3, - dn );
			best = { name: k, u: lx / q.w + 0.5, v: 0.5 - ly / q.h, t, px };

		}

		best = this._pickTars( best, bt );
		return ( this.music && this.music.pick( x, y, w, h, best ? best.t : 1e9 ) ) || best; // the music bar ( MusicHolo ) if nearer

	}

	// on foot: what the walk-up prompt names ( the dash screen at the centre dot ), or null ( App._interactTarget )
	interactTarget( w, h ) {

		if ( ! this.active || ! this.walking || this.zoomName ) return null;
		const hit = this._pick( w / 2, h / 2, w, h );
		if ( ! hit || hit.t > INTERACT_REACH ) return null;
		if ( hit.music ) return { key: 'music', text: 'Use music' };
		if ( hit.name === 'mars' ) return hit.body ? { key: 'mars:body', text: 'Talk to ' + ROBOT_NAME } : { key: 'mars', text: 'Use ' + ROBOT_NAME + '\'s screen' }; // as on the Asterline
		return { key: hit.name, text: 'Use ' + SCREEN_NAMES[ hit.name ] };

	}

	// E: a click at the centre dot, through the same path as the mouse
	interact( w, h ) {

		if ( ! this.interactTarget( w, h ) ) return null;
		this.pointerDown( w / 2, h / 2, w, h, 0 );
		return this.pointerUp( w / 2, h / 2, w, h, 0 );

	}

	// ---- TARS ---------------------------------------------------------------------------------------

	// his body for the App ( commands, the P key, footfalls ) and the walker, only once his model is in: without it he is not aboard
	get mars() { return this.tarsParts && this.tarsParts.length ? this._mars : null; }
	// The Asterline's robot aboard the Ranger: the same model ( public/tars/tars.glb, TarsRig ), the same legs and behaviours
	// ( MarsBody ) and the same display painter ( screens.mars, shared between the two cockpits ), docked in ghzgod's bay.

	_buildTars() {

		const ship = this.ship, L = TARS_LAYOUT;
		// his display: the model's dark window, with the painter the Asterline's TARS shows
		const v = ship.cockpitQuads.tars; // the visor at the bay's floor, carried to his dock
		const q = this.quads.mars = { ...v, center: v.center.clone().add( TARS_SHIFT ), right: v.right.clone(), up: v.up.clone(), normal: v.normal.clone() };
		this.marsQuad0 = { ...q, center: q.center.clone(), right: q.right.clone(), up: q.up.clone(), normal: q.normal.clone() };
		const sc = this.screens.mars;
		const t = this.tex.mars = new Texture( { label: 'ranger cockpit mars', width: sc.canvas.width, height: sc.canvas.height, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp' } );
		t.getGPU();
		this.last.mars = - 1;
		// the display joins the ship with his model: a display with no body would hang in the air
		this.meshes.mars = new Mesh( quadGeometry( q ), screenMaterial( 'mars', t ) );
		this.meshes.mars.visible = false;
		this.keys.push( 'mars' );

		this._mars = new MarsBody( { walk: TARS_WALK, seat: TARS_SEAT, layout: L, spots: TARS_SPOTS } );
		this.rig = new TarsRig( { reduced: typeof matchMedia === 'function' && matchMedia( '(prefers-reduced-motion: reduce)' ).matches, layout: L } );
		this.tarsParts = [];
		this.tarsReady = this.rig.load( new URL( TARS_GLB, document.baseURI ).href ).then( ( parts ) => {

			if ( ! parts ) return false;
			for ( const p of parts ) ship.addInterior( 'tars_' + p.node + '_' + p.prim, p.mesh );
			this.tarsParts = parts;
			ship.addInterior( 'cockpit_screen_mars', this.meshes.mars ).visible = true;
			this._tarsBodyU = null; // the new materials take the current pose on the next frame
			return true;

		} );

	}

	// his walk, his display riding the inner bars, and the bars' shift while his voice plays
	_tarsFrame( dt ) {

		if ( ! this.tarsParts.length ) return; // no model, no TARS: nothing walks, blocks or steps unseen
		const m = this._mars, L = TARS_LAYOUT;
		m.update( dt, this.walking ? this.feet : null );
		m.applyTo( _none, this._tarsInner ||= [ this.meshes.mars ], this.quads.mars, this.marsQuad0 );
		const sc = this.screens.mars;
		this.rig.update( dt, sc.speaking, sc.level );
		m.applyParts( this.tarsParts );
		// the metal's light lookups follow him ( tarsGlbMaterial )
		const g = m.gait.hip, x = m.docked ? L.base.x : g.x, z = m.docked ? L.base.z : g.z, y = m.docked ? 0 : m.yaw - m.dockYaw;
		const b = this._tarsBodyU;
		if ( ! b || b.x !== x || b.y !== z || b.z !== y ) {

			const u = this._tarsBodyU = new Vector4( x, z, y, 0 );
			for ( const mat of this.rig.materials ) if ( mat.uniformBlock && mat.uniforms.marsBody ) mat.set( 'marsBody', u );

		}

	}

	// whether TARS' body stands where the walker would step: walking, MarsBody's own test; docked, his footprint at the dock, which
	// here is open floor ( the Asterline's dock is outside its walk areas )
	_tarsBlocks( x, z ) {

		const m = this.mars;
		if ( ! m ) return false;
		if ( ! m.docked ) return m.blocksWalker( x, z );
		const L = TARS_LAYOUT, r = CABIN_WALK.radius ?? 0.23, dx = x - L.base.x, dz = z - L.base.z;
		return Math.abs( dx * L.right.x + dz * L.right.z ) < 2 * L.pitch + r && Math.abs( dx * L.normal.x + dz * L.normal.z ) < L.d / 2 + r;

	}

	// his body under the ray, nearer than `best` ( the front plane of his four bars, wherever he stands ): it counts as the 'mars' target
	_pickTars( best, bt ) {

		if ( ! this.tarsParts.length ) return best && best.name === 'mars' ? null : best;
		const q = this.quads.mars, L = TARS_LAYOUT, dn = _dir.dot( q.normal );
		if ( dn >= - 1e-4 ) return best;
		const t = _v.copy( q.center ).sub( _o ).dot( q.normal ) / dn;
		if ( t <= 0 || t >= bt ) return best;
		_v.copy( _o ).addScaledVector( _dir, t ).sub( q.center );
		const lx = _v.dot( q.right ), ly = _v.dot( q.up ), y0 = L.base.y - this.marsQuad0.center.y;
		return Math.abs( lx ) <= L.pitch * 2 && ly >= y0 && ly <= y0 + L.h ? { name: 'mars', u: - 1, v: - 1, t, body: true } : best;

	}

	_hover( name, u, v, px ) {

		if ( this.hoverName && this.hoverName !== name ) this.screens[ this.hoverName ].hover( - 1, - 1 );
		this.hoverName = name;
		if ( name ) this.screens[ name ].hover( u, v, { px, touch: this.touch, zoomed: this.zoomName === name && this.zoomDir > 0 } );

	}

	// the NAV plot's marker under the pointer ( { index, name, sub, x, y } ), or null
	navHover() {

		const b = this.hoverName === 'nav' && ! this.down ? this.screens.nav.hoverBody : null;
		return b ? { index: b.index, name: b.name, sub: b.sub, x: this.hoverXY[ 0 ], y: this.hoverXY[ 1 ] } : null;

	}

	pointerDown( x, y, w, h, button = 0 ) {

		if ( ! this.active || button !== 0 ) return { action: null, consumed: false };
		this.down = { x, y, px: x, py: y, moved: 0 };
		return { action: null, consumed: true };

	}

	pointerMove( x, y, w, h ) {

		if ( ! this.active ) return { action: null, consumed: false, cursor: '' };
		const d = this.down;
		if ( d ) {

			d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
			if ( this.zoomName && this.zoomDir > 0 && this.zoomPanMax > 0 && d.moved >= 3 ) {

				// a zoomed screen wider than the view: drag pans along it
				const q = this.quads[ this.zoomName ];
				const mpp = this.zoomD * 2 * this.zoomTh / h;
				this.zoomPan = Math.min( this.zoomPanMax, Math.max( - this.zoomPanMax, this.zoomPan - ( x - d.px ) * mpp ) );
				this.zoomPos.copy( q.center ).addScaledVector( q.normal, this.zoomD ).addScaledVector( q.right, this.zoomPan );

			}

			if ( ! this.zoomName && ! this.walking && d.moved >= 3 ) {

				// grab the view: dragging right turns the head left, like a panorama
				this.yawT = Math.min( YAW_LIM, Math.max( - YAW_LIM, this.yawT - ( x - d.px ) * DRAG_RAD_PER_PX ) );
				this.pitchT = Math.min( PITCH_MAX, Math.max( PITCH_MIN, this.pitchT + ( y - d.py ) * DRAG_RAD_PER_PX ) );

			}

			d.px = x; d.py = y;
			this.cursor = this.zoomName ? 'default' : 'grabbing';
			return { action: null, consumed: true, cursor: this.cursor };

		}

		const hit = this._pick( x, y, w, h );
		this.hoverXY[ 0 ] = x; this.hoverXY[ 1 ] = y;
		if ( this.music ) this.music.hover( hit && hit.music ? [ hit.u, hit.v ] : null );
		if ( hit && ! hit.music && ! hit.body ) this._hover( hit.name, hit.u, hit.v, hit.px ); else this._hover( null, 0, 0 );
		const plain = hit && hit.name === 'nav' && this.zoomName === 'nav' && this.zoomDir > 0 && ! this.screens.nav.pointsAt;
		this.cursor = hit && ! plain ? 'pointer' : this.zoomName ? 'default' : 'grab';
		return { action: null, consumed: true, cursor: this.cursor };

	}

	// the pointer left the view: no screen is hovered
	pointerLeave() {

		if ( this.music ) this.music.hover( null );
		if ( ! this.down ) this._hover( null, 0, 0 );

	}

	// a click: a screen's action, else a zoom onto the screen; on no screen, `empty` ( the App passes it through the glass to the planets )
	pointerUp( x, y, w, h, button = 0 ) {

		const d = this.down;
		this.down = null;
		if ( ! this.active || ! d || button !== 0 ) return { action: null, consumed: !! d };
		if ( d.moved >= CLICK_SLOP ) return { action: null, consumed: true };

		const hit = this._pick( x, y, w, h );
		if ( ! hit ) {

			if ( this.zoomName ) { this.zoomTo( null ); return { action: null, consumed: true }; }
			return { action: null, consumed: true, empty: true };

		}
		if ( hit.music ) { this.music.click( hit.u, hit.v ); return { action: null, consumed: true }; } // the music bar's own controls

		// TARS: his display's TALK button opens the chat ( marsTalk, App ); a click anywhere else on him makes him say something
		// ( App: marsVoice.click ). Nothing zooms onto him
		if ( hit.name === 'mars' ) {

			const action = hit.body ? null : this.screens.mars.hit( hit.u, hit.v, { px: hit.px, touch: this.touch, zoomed: false } );
			if ( action ) return { action, consumed: true };
			if ( this.onMarsClick ) this.onMarsClick();
			return { action: null, consumed: true };

		}
		const zoomed = this.zoomName === hit.name && this.zoomDir > 0;
		const action = this.screens[ hit.name ].hit( hit.u, hit.v, { px: hit.px, touch: this.touch, zoomed } );
		if ( action ) {

			if ( action.zoom && ! zoomed ) this.zoomTo( hit.name );
			return { action, consumed: true };

		}

		if ( ! this.walking && ( this.zoomName !== hit.name || this.zoomDir < 0 ) ) this.zoomTo( hit.name );
		return { action: null, consumed: true };

	}

	// wheel over the worlds screen scrolls it; over the NAV screen it zooms the plot
	wheel( x, y, dy, w, h, opts = {} ) {

		if ( ! this.active ) return false;
		const hit = this._pick( x, y, w, h );
		if ( hit && hit.music ) { this.music.hover( [ hit.u, hit.v ] ); return this.music.wheel( dy ); } // scrolls the open track list; folded, the page has it
		if ( hit && hit.name === 'nav' ) { this.screens.nav.zoomWheel( opts.px ?? dy, !! opts.pinch ); return true; }
		if ( ! hit || hit.name !== 'worlds' ) return false;
		this.screens.worlds.wheel( dy );
		return true;

	}

}

// the window clip and a screen's place on screen are the Asterline cockpit's own code, run on this cockpit's eye, head and panes
RangerCockpit.prototype.windowPolygon = Cockpit.prototype.windowPolygon;
RangerCockpit.prototype._clipPlanes = Cockpit.prototype._clipPlanes;
RangerCockpit.prototype.screenCenter = Cockpit.prototype.screenCenter;
