import { Mesh, Vector3, Vector4, Quaternion, Euler, Matrix4, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { createScreens } from './screens/index.js';
import { MARS, DEG, cockpitView, ghzRackQuad, ramnetRackQuad, SCIENCE_STATION, SCIENCE_KEYS, scienceFrame, scienceSeat, STATIONS } from './layout.js';
import { CrewStations } from './Stations.js';
import { MainViewer } from './MainViewer.js';
import { GhzRackScreen } from './GhzRackScreen.js';
import { loadRamnetRack, loadRamnetSnapshot, RAMNET_URL } from './RamnetRackData.js';
import { screenMaterial } from './CockpitMaterials.js';
import { sampleScreen } from './CabinLights.js';
import { COCKPIT_EYE } from '../ship/ShipGeometry.js';
import * as SHIP_GEO from '../ship/ShipGeometry.js';
import { buildMarsSlab, buildScienceDish, scienceDishPivot } from './CockpitBuild.js';
import { MarsBody } from '../mars/MarsBody.js';
import { TarsRig, TARS_GLB } from './TarsRig.js';
import { RayDrag } from './RayDrag.js';
import { CabinRay } from './CabinRay.js';

const SCREEN_KEYS = [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars', 'ghz', 'ramnet' ];
const SCI_NEAR = 3.5; // m: inside this ( on foot ) or seated there, the science station's screens run ( App reads scienceNear )
const INTERACT_REACH = 2.6; // m: on foot, the walk-up prompt names a screen or Mars this close along the centre ray

export function besideHelm( cockpit ) {

	if ( ! cockpit.walking ) return false;
	const [ x, , z ] = cockpit._walk.seat;
	return Math.hypot( cockpit.feet.x - x, cockpit.feet.z - z ) < 1.5;

}
// the prompt's name for a screen: the bridge's own, else the key's last word ( sci_spectrum: Spectrum, crew_comms_a: Comms a )
export const ROBOT_NAME = 'TARS'; // the robot as the prompt names him: the one place to rename him
const SCREEN_NAMES = { worlds: 'Worlds', nav: 'Nav', flight: 'Flight', galaxy: 'Galaxy', clocks: 'Clocks', ghz: 'the rack', ramnet: 'RAMNET-01', mars: ROBOT_NAME + '\'s screen', tv_screen: 'YouTube' };
const screenName = ( k ) => SCREEN_NAMES[ k ] || ( ( n ) => n.charAt( 0 ).toUpperCase() + n.slice( 1 ) )( k.replace( /^(sci|crew|holo)_/, '' ).replace( /_/g, ' ' ) );
const GHZ_NEAR = 4.5; // m: inside this the walker's rack blinks its LEDs ( ghzgod's rack, aft; RAMNET-01 beside it )
const YAW_LIM = 100 * DEG, PITCH_MIN = - 60 * DEG, PITCH_MAX = 50 * DEG;
const DRAG_RAD_PER_PX = 0.0034; // 0.2 degrees per pixel
const CLICK_SLOP = 5; // px
const UPLOAD_EVERY = 1 / 15; // s, per screen ( a screen uploads only when it repainted; one with uploadEvery sets its own, the lounge's film )
const UPLOAD_EVERY_ZOOMED = 1 / 30; // the screen being read
const UPLOADS_PER_FRAME = 1; // screens repainted and uploaded per frame, besides the zoomed one and first pictures ( Cockpit.update )

// a screen's dirty rect ( layout px ) to whole texels of its canvas, clamped; null when it covers the canvas anyway
function texelRect( s, [ x, y, w, h ] ) {

	const cw = s.canvas.width, ch = s.canvas.height, k = s.res || 1;
	const x0 = Math.max( 0, Math.floor( x * k ) ), y0 = Math.max( 0, Math.floor( y * k ) );
	const x1 = Math.min( cw, Math.ceil( ( x + w ) * k ) ), y1 = Math.min( ch, Math.ceil( ( y + h ) * k ) );
	if ( x1 <= x0 || y1 <= y0 || ( x0 === 0 && y0 === 0 && x1 === cw && y1 === ch ) ) return null;
	return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };

}
const ZOOM_TIME = 1.2; // s
const FILL = 0.85; // the zoomed screen fills this share of the view height
const READ_SCALE = 0.62; // css px per canvas px, at least, for a zoomed screen on a narrow view
const SEAT_NEAR = 0.12, MIN_NEAR = 0.015; // m: the seat's near plane, and its floor while zoomed
// the zoomed eye stands this far in front of the screen's plane, clear of its 1 cm bezel and of the near plane, and the
// field of view narrows to frame the screen ( a lens zoom ): coming in to a few cm put the near plane at 1.5 cm and the
// eye inside the panel's own relief
const ZOOM_DIST = 0.3;

const _v = new Vector3();
const _e = new Euler( 0, 0, 0, 'YXZ' );
const _e2 = new Euler( 0, 0, 0, 'YXZ' );

// walking the cabin ( F ): metres per second, and the mouse's turn under pointer lock
const WALK_SPEED = 1.4, RUN_SPEED = 2.6, WALK_LOOK = 0.0022, WALK_PITCH = 80 * DEG;

// the walkable floor: the ship's CABIN_WALK ( boxes of allowed feet positions, ship-local metres; min.y is the floor ),
// else a small standing area beside the pilot seat
function walkSpec() {

	const c = SHIP_GEO.CABIN_WALK;
	if ( c && c.areas && c.areas.length ) return c;
	const e = COCKPIT_EYE, floor = e.y - 1.2;
	return { eye: 1.65, seat: [ e.x, floor, e.z + 0.5 ], areas: [ { min: [ e.x - 0.5, floor, e.z + 0.2 ], max: [ e.x + 0.5, floor + 2, e.z + 1.6 ] } ] };

}
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const Z_CUT = 0.02; // metres: window loops are cut this far ahead of the eye before projecting
const GUARD = 1.5; // and at this many times the view's half width and height ( their projections stay near the page )
const _dir = new Vector3();
const _o = new Vector3();

const ease = ( k ) => k < 0.5 ? 4 * k * k * k : 1 - Math.pow( - 2 * k + 2, 3 ) / 2;

function quadGeometry( q, withColor ) {

	const hw = q.w / 2, hh = q.h / 2;
	const P = [];
	const corner = ( sx, sy ) => _v.copy( q.center ).addScaledVector( q.right, sx * hw ).addScaledVector( q.up, sy * hh ).toArray();
	// uv: ( 0, 0 ) is the top left, as in the canvas
	const tl = corner( - 1, 1 ), tr = corner( 1, 1 ), br = corner( 1, - 1 ), bl = corner( - 1, - 1 );
	P.push( ...tl, ...bl, ...br, ...tl, ...br, ...tr );
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	const n = [];
	for ( let i = 0; i < 6; i ++ ) n.push( q.normal.x, q.normal.y, q.normal.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( n ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ] ), 2 ) );
	if ( withColor ) g.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( 18 ), 3 ) );
	g.userData.keepUV = true;
	return g;

}

// The first-person cockpit: the windshield cabin ( built by the Ship, see ShipGeometry ), six canvas screens drawn
// by src/cockpit/screens and uploaded to GPU textures when they repaint, Mars, the head, the pointer and the zoom.
//
//   const cockpit = new Cockpit( { ship, camera } );  shipCamera.cockpit = cockpit;
//   each frame ( cockpit mode ):  cockpit.update( dt )
//   pointer:  const { action, consumed } = cockpit.pointerDown / pointerMove / pointerUp( x, y, viewW, viewH, button )
// a camera-space point to CSS px on a w x h view: the symmetric view of this fov, or the VR eye's asymmetric one ( ev: Cockpit.eyeView ).
// A module function, not a method: RangerCockpit borrows windowPolygon and screenCenter from this class
function toPx( ev, x, y, z, w, h, fov, out, k ) {

	if ( ev ) { out[ k ] = w * ( x / - z + ev.l ) / ( ev.l + ev.r ); out[ k + 1 ] = h * ( ev.t - y / - z ) / ( ev.t + ev.b ); return; }
	const f = ( h / 2 ) / Math.tan( fov * DEG / 2 );
	out[ k ] = w / 2 + x / - z * f; out[ k + 1 ] = h / 2 - y / - z * f;

}

export class Cockpit {

	// screens: the helm's screen painters when another cockpit already made them ( the Ranger's, src/ranger ): both then show the same ones
	constructor( { ship, camera, screens = null } ) {

		ship.ensureInterior();
		this.ship = ship;
		this.camera = camera;
		this.screens = screens || createScreens();
		this.screens.ghz = new GhzRackScreen(); // ghzgod's rack in the aft systems bay: a canvas quad like the screens
		// and the owner's own beside it, RAMNET-01: the same screen in the site's orange, his repos as servers, his forks as plugins
		this.screens.ramnet = new GhzRackScreen( {
			accent: '#ff9a3c', load: loadRamnetRack, loadSnapshot: loadRamnetSnapshot, rack: 'RAMNET-01', hit: 'ramnet',
			owner: 'RAMNET’S RACK', after: new URL( RAMNET_URL ).host, nasTitle: 'My Forks', pluginKind: 'FORK', pluginTip: 'tools', allPlugins: true,
			since: 'on GitHub', upstreamTitle: 'Upstream contributions',
		} );
		this.quads = { ...ship.cockpitQuads, ghz: ghzRackQuad( SHIP_GEO.SEAT ), ramnet: ramnetRackQuad( SHIP_GEO.SEAT ) };
		this.keys = []; // the screens with a texture and a mesh: SCREEN_KEYS, then the science station's once mounted
		this.active = false;
		// which seat the pilot sits in while not walking: 'helm' ( flies the ship ) or 'science' ( the station abeam to starboard:
		// flight controls off there, the autopilot keeps flying, see App )
		this.station = 'helm';
		this.science = null; // the ScienceDeck, once mounted ( mountScience )
		this.sci = scienceSeat(); // the station's seated eye and forward yaw
		this.seatSpecs = {}; // the holo kit's stations' seats by station name ( addSeat; the holo browser's 'browser' )
		this.holoGroups = []; // the holo kit's screen groups ( mountHolo ): { prefix, near, act }

		// head: yaw / pitch ( radians, relative to the ship ), targets and smoothed values
		this.yawT = 0; this.pitchT = 0; this.yaw = 0; this.pitch = 0;
		this.eye = COCKPIT_EYE.clone(); // camera position, ship space metres ( the seat, or the zoom pose )
		this.headQuat = new Quaternion(); // camera orientation relative to the ship
		// VR ( src/xr ): the eye being drawn, or null. { eye ( ship metres ), quat ( relative to the ship ), rig ( the seat's level
		// facing ), l, r, t, b ( the view's tangents left, right, up, down ) }. The view-shape functions below follow it
		this.eyeView = null;
		this.walking = false; // on foot in the cabin ( F ): the eye follows feet + eye height, the mouse turns the head
		this.feet = new Vector3();
		this.walkYaw = 0; this.walkPitch = 0;
		this._walk = null;
		this.seatQuat = new Quaternion();

		// zoom: toward a screen along its normal, 1.2 s cubic ease
		this.zoomName = null;
		this.zoomDir = 0; // +1 going in, -1 going back, 0 at the seat
		this.zoomK = 0;
		this.zoomPos = new Vector3();
		this.zoomQuat = new Quaternion();
		this.aspect = 16 / 9;
		this.viewH = 900; // css px, from the last pointer event
		this.zoomD = 0; this.zoomPan = 0; this.zoomPanMax = 0; // zoom distance and sideways pan ( m ) of a screen wider than the view
		this.zoomTh = 1; // tan( fov / 2 ) at the zoom pose ( the seat's is cockpitView's )
		this.th = 1; // tan( fov / 2 ) for this frame's head pose, eased between the seat's and zoomTh ( see fov() )
		this.nearM = SEAT_NEAR; // the camera's near plane, ship metres: closer while a screen is zoomed ( ShipCamera reads it )

		this.down = null; // { x, y, moved }
		this.touch = false; // the pointer is a finger ( the App sets it on pointerdown ): screens pick with a wider radius
		this.hoverName = null;
		this.hoverXY = [ 0, 0 ]; // css px of the last hover over a screen ( the NAV marker's holo popup sits there )
		this.cursor = 'grab';
		this.time = 0;
		this.ms = 0;

		// GPU textures, one per screen, created once and refreshed in place
		this.tex = {};
		this.meshes = {};
		this.last = {};
		this.viewer = new MainViewer( this ); // the helm's overhead projector: any screen on the bridge passed to the windshield ( each gets its tab in _addScreen )
		for ( const k of SCREEN_KEYS ) this._addScreen( k );

		this._buildMarsSlabs();
		this._buildDish();
		this.crew = new CrewStations( this ); // the crew positions round the aft perimeter: their desk now, their screens on the first approach
		this._updateHead( 0 );

	}

	// a screen's GPU texture ( created once, refreshed in place ) and its quad mesh
	_addScreen( k, matFn = null ) {

		const s = this.screens[ k ];
		const t = this.tex[ k ] = new Texture( {
			label: 'cockpit ' + k, width: s.canvas.width, height: s.canvas.height, format: 'rgba8unorm-srgb',
			usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp',
		} );
		t.getGPU();
		this.last[ k ] = - 1;
		const q = this.quads[ k ];
		const mat = matFn ? matFn( k, t ) : screenMaterial( k, t );
		this.meshes[ k ] = this.ship.addInterior( 'cockpit_screen_' + k, new Mesh( quadGeometry( q, false ), mat ) );
		if ( ! this.keys.includes( k ) ) this.keys.push( k );
		if ( this.viewer ) this.viewer.attach( k ); // its PASS TO MAIN VIEWER tab

	}

	// The science station's screens ( src/science/ScienceDeck.js, or a stand-in ): each of deck.screens' spectrum, eoir, radio
	// target and pad becomes the cockpit screen 'sci_' + name on its quad ( layout SCIENCE_STATION ), with the material matFn gives
	// ( ScienceDeck's holograms ) or an opaque screen's. Returns the keys added. Once only.
	mountScience( deck, matFn = null ) {

		if ( this.science ) return [];
		this.science = deck;
		const added = [];
		for ( const n of SCIENCE_KEYS ) {

			const s = deck.screens && deck.screens[ n ];
			if ( ! s || ! s.canvas ) continue;
			const k = 'sci_' + n;
			this.screens[ k ] = s;
			this._addScreen( k, matFn );
			s.dirty = true;
			added.push( k );

		}

		return added;

	}

	// the science station's screens run: seated there, or on foot within SCI_NEAR of it
	get scienceNear() {

		if ( ! this.active ) return false;
		if ( this.station === 'science' && ! this.walking ) return true;
		if ( this.viewer && this.viewer.source && this.viewer.source.startsWith( 'sci_' ) ) return true; // one of its screens is on the main viewer
		return this.walking && Math.hypot( this.feet.x - SCIENCE_STATION.base.x, this.feet.z - SCIENCE_STATION.base.z ) < SCI_NEAR;

	}

	// on foot within SCIENCE_STATION.sitR of the station's swivel: F sits there rather than at the helm
	get atScienceSeat() {

		return this.walking && Math.hypot( this.feet.x - SCIENCE_STATION.base.x, this.feet.z - SCIENCE_STATION.base.z ) < SCIENCE_STATION.sitR;

	}

	// ---- the holo kit's hooks ( src/cockpit/holo/ ): a station's seat and its screens

	// a seat the pilot can take with F beside it ( Esc stands up ), by station name. spec ( eye space ): eye ( the seated eye ), yaw
	// ( the head's rest yaw: + turns left ), pitch, yawLim, pitchMin, pitchMax ( radians ), base ( the floor point under the chair ),
	// sitR ( F within this of base sits here ), nearR ( the station runs within this ), standAt ( where standing up puts the feet ),
	// room ( optional, hull [ x0, z0, x1, z1 ]: the seat is reached only from inside it, never through its walls )
	addSeat( name, spec ) {

		this.seatSpecs[ name ] = spec;

	}

	// seated at the named seat, or on foot within its nearR
	seatNear( name ) {

		const s = this.seatSpecs[ name ];
		if ( ! s || ! this.active ) return false;
		if ( this.station === name && ! this.walking ) return true;
		return this.walking && this._inSeatRoom( s ) && Math.hypot( this.feet.x - s.base.x, this.feet.z - s.base.z ) < s.nearR;

	}

	// seated at the named seat ( the station has the keys )
	seatedAt( name ) {

		return this.active && ! this.walking && this.station === name;

	}

	// the registered seat the feet stand beside ( within its sitR ), the nearest ( the lounge's sofa has five side by side ), or null
	_seatBeside() {

		if ( ! this.walking ) return null;
		let best = null, bd = Infinity;
		for ( const n in this.seatSpecs ) {

			const s = this.seatSpecs[ n ], d = Math.hypot( this.feet.x - s.base.x, this.feet.z - s.base.z );
			if ( d < s.sitR && d < bd && this._inSeatRoom( s ) ) { best = n; bd = d; }

		}
		return best;

	}

	canSit() {

		if ( ! this.walking ) return false;
		return this.atScienceSeat || !! this._seatBeside() || !! this.crew.seatNear( this.feet ) || besideHelm( this );

	}

	// the feet are inside the seat's room ( hull metres; a seat without one is reached from anywhere within its radius )
	_inSeatRoom( s ) {

		if ( ! s.room ) return true;
		const [ x0, z0, x1, z1 ] = s.room, S = SHIP_GEO.SEAT, x = this.feet.x + S.x, z = this.feet.z + S.z;
		return x > x0 && x < x1 && z > z0 && z < z1;

	}

	// a station's canvases as cockpit screens 'prefix' + name on quads[ prefix + name ], each with the material matFn( key, texture )
	// gives. near(): while false their screens neither update nor repaint ( after a first picture ). act( action, key ): what a click
	// on one of them returned, called inside the click's own event. pick(): while false the pointer passes them by ( a screen seen
	// only inside its own room is never picked through that room's walls ). A click, wheel or hover on them never reaches the App's
	// actions. Returns the keys added. Once per prefix.
	mountHolo( prefix, screens, quads, matFn, { near = () => true, act = null, pick = null } = {} ) {

		if ( this.holoGroups.some( ( g ) => g.prefix === prefix ) ) return [];
		this.holoGroups.push( { prefix, near, act, pick } );
		const added = [];
		for ( const n of Object.keys( screens ) ) {

			const k = prefix + n;
			this.screens[ k ] = screens[ n ];
			this.quads[ k ] = quads[ k ];
			this._addScreen( k, matFn );
			added.push( k );

		}

		return added;

	}

	_holoGroup( k ) {

		for ( const g of this.holoGroups ) if ( k.startsWith( g.prefix ) ) return g;
		return null;

	}

	// the radio telescope's alignment model: the dish swings in its yoke to the telescope's pointing ( deck.telescope { az, el }
	// radians, when the deck gives one ), else a slow survey scan; a lit lamp on the dial follows the azimuth
	_buildDish() {

		const g = buildScienceDish(), lamps = this.ship.cockpitMaterials.lamps, dashMat = this.ship.parts.cockpit_seat.material; // the chair's: lit as the cabin is
		this.dishPivot = scienceDishPivot();
		this.dish = this.ship.addInterior( 'science_dish', new Mesh( g.dish, dashMat ) );
		this.dishLit = this.ship.addInterior( 'science_dish_lit', new Mesh( g.lit, lamps ) );
		this.dish.position.copy( this.dishPivot );
		this.dishLit.position.copy( this.dishPivot );
		this.dishAz = 0; this.dishEl = 0.6;
		this._dishFrame( 0 );

	}

	_dishFrame( dt ) {

		if ( ! this.dish ) return;
		const t = this.science && this.science.telescope;
		let az, el;
		if ( t && Number.isFinite( t.az ) && Number.isFinite( t.el ) ) { az = t.az; el = t.el; } else { az = 0.9 * Math.sin( this.time * 0.11 ) + 0.4 * Math.sin( this.time * 0.037 ); el = 0.55 + 0.25 * Math.sin( this.time * 0.07 ); }
		el = Math.min( Math.PI / 2 - 0.05, Math.max( 0.05, el ) );
		const k = dt > 0 ? 1 - Math.exp( - dt * 2.5 ) : 1;
		let d = az - this.dishAz; d = Math.atan2( Math.sin( d ), Math.cos( d ) );
		this.dishAz += d * k; this.dishEl += ( el - this.dishEl ) * k;
		// deck.telescope is the beam in the ship frame: az from dead ahead ( + to starboard ), el up from the horizon. Yaw turns
		// the boresight ( +y ) about the vertical, the tilt brings it down from the zenith toward the bow ( -z )
		const yaw = - this.dishAz;
		this.dish.quaternion.setFromEuler( _e.set( 0, yaw, 0 ) ).multiply( _q.setFromEuler( _e2.set( - ( Math.PI / 2 - this.dishEl ), 0, 0 ) ) );
		this.dishLit.quaternion.setFromEuler( _e.set( 0, yaw + Math.PI, 0 ) );

	}

	// TARS: four plain bars ( the ship's merged slabs, split so each can move ) until his model loads, then tars.glb's parts
	// ( src/cockpit/TarsRig.js ) in their place
	_buildMarsSlabs() {

		const ship = this.ship;
		const merged = ship.parts.cockpit_mars;
		if ( ! merged ) { this.slabs = []; return; }
		ship.group.remove( merged );
		delete ship.parts.cockpit_mars;
		this.slabs = [ 0, 1, 2, 3 ].map( ( i ) => ship.addInterior( 'cockpit_mars_' + i, new Mesh( buildMarsSlab( i ), merged.material ) ) );
		this.idle = { next: 6 + Math.random() * 4, t: - 1, sign: 1, a: 0, b: 3 }; // seconds to the next shift, progress of the current one
		// on his feet ( src/mars/MarsBody.js ): every part above was built in the docked pose and is carried from there each frame.
		// The screen's quad ( shared with the ship's cockpitQuads ) follows him ( picking, zoom, its light ); a copy keeps the docked pose.
		this.mars = new MarsBody( { walk: walkSpec(), seat: SHIP_GEO.SEAT, layout: MARS, doors: ship.doors } );
		const q = this.quads.mars;
		this.marsQuad0 = { ...q, center: q.center.clone(), right: q.right.clone(), up: q.up.clone(), normal: q.normal.clone() };
		this._marsInner = [ this.meshes.mars ];
		this.rig = new TarsRig( { reduced: typeof matchMedia === 'function' && matchMedia( '(prefers-reduced-motion: reduce)' ).matches } );
		this.tarsParts = [];
		this.tarsReady = this.rig.load( new URL( TARS_GLB, document.baseURI ).href ).then( ( parts ) => {

			if ( ! parts ) return false;
			// one key per primitive: a segment node can hold several, and Ship.setView shows and hides by ship.parts
			for ( const p of parts ) ship.addInterior( 'tars_' + p.node + '_' + p.prim, p.mesh );
			// the stand-in bars leave the ship for good ( setView would show every registered interior mesh again ); MarsBody
			// still places them, out of the scene
			this.slabs.forEach( ( s, i ) => { ship.group.remove( s ); delete ship.parts[ 'cockpit_mars_' + i ]; } );
			this.tarsParts = parts;
			this._marsBodyU = null; // the new materials take the current pose on the next frame
			return true;

		} );

	}

	// TARS' walk: he holds still while his screen is read; the doors see him like the walker ( Cockpit.update ). While his voice plays
	// the bars shift ( TarsRig )
	_marsFrame( dt ) {

		const m = this.mars;
		if ( ! m ) return;
		m.hold = this.zoomName === 'mars';
		m.update( dt, this.walking ? this.feet : null );
		m.applyTo( this.slabs, this._marsInner, this.quads.mars, this.marsQuad0 );
		if ( this.tarsParts.length ) {

			const sc = this.screens.mars;
			this.rig.update( dt, sc.speaking, sc.level );
			m.applyParts( this.tarsParts );

		}

		// the metal's window lookups follow him ( marsMaterial, tarsGlbMaterial )
		const g = m.gait.hip, x = m.docked ? MARS.base.x : g.x, z = m.docked ? MARS.base.z : g.z, y = m.docked ? 0 : m.yaw - m.dockYaw;
		const b = this._marsBodyU;
		if ( ! b || b.x !== x || b.y !== z || b.z !== y ) {

			const u = this._marsBodyU = new Vector4( x, z, y, 0 );
			for ( const mat of [ this.slabs[ 0 ]?.material, ...this.rig.materials ] ) if ( mat?.uniformBlock && mat.uniforms.marsBody ) mat.set( 'marsBody', u );

		}

	}

	// Mars' idle: every 8 to 12 s the two outer slabs slide against each other ( up to 4 mm, eased, out and back )
	_marsIdle( dt ) {

		const m = this.idle;
		if ( ! m || ! this.slabs.length || this.mars.moving ) return;
		if ( m.t < 0 ) {

			m.next -= dt;
			if ( m.next > 0 ) return;
			m.t = 0;
			m.sign = - m.sign;

		}

		m.t += dt / 2.4;
		const k = Math.min( 1, m.t );
		const w = Math.sin( k * Math.PI ); // 0 -> 1 -> 0
		const e = w * w * ( 3 - 2 * w );
		const y = this.mars.idleY; // MarsBody applies it along the slabs while he stands
		y[ m.a ] = m.sign * 0.004 * e;
		y[ m.b ] = - m.sign * 0.0025 * e;
		if ( k >= 1 ) { m.t = - 1; m.next = 8 + Math.random() * 4; y[ m.a ] = 0; y[ m.b ] = 0; }

	}

	// ---- activation ---------------------------------------------------------------------------------

	setActive( on ) {

		this.active = !! on;
		if ( this.music ) this.music.setVisible( on ); // the music bar ( MusicHolo ): its frame stops with this cockpit's update
		if ( this.viewerList ) this.viewerList.setVisible( on ); // the main viewer list ( ViewerHolo )
		if ( ! on ) {

			this.zoomName = null; this.zoomDir = 0; this.zoomK = 0; this.down = null;
			this._hover( null, 0, 0 );
			if ( this.viewer ) { this.viewer.hover( null ); this.viewer.focus = false; }
			this.walking = false; // leaving the cockpit view puts the pilot back in the seat
			this.station = 'helm';
			this.yaw = this.yawT = 0; this.pitch = this.pitchT = 0;

		} else {

			for ( const k of this.keys ) { this.screens[ k ].dirty = true; this.last[ k ] = - 1; }

		}

	}

	// ---- zoom ---------------------------------------------------------------------------------------

	get zoomed() {

		return this.zoomName !== null && this.zoomDir > 0;

	}

	zoomTo( name ) {

		if ( this.xrRig ) return;
		if ( ! name || ! this.quads[ name ] ) {

			if ( this.zoomName !== null ) this.zoomDir = - 1;
			return;

		}

		// target pose: in front of the screen along its normal, the screen filling FILL of the view height
		// ( or of the width, whichever limits ). On a narrow portrait view ( a phone ) a wide screen fit to the width would print its
		// text at a few px: there it comes in closer, to at least READ_SCALE css px per canvas px ( but never past the full height ),
		// starts at its left edge and pans sideways with a drag
		const q = this.quads[ name ];
		const th = this._seatTh(); // framed as at the seat's fov, then the same view from ZOOM_DIST through a narrower one
		let d = Math.max( q.h / FILL / ( 2 * th ), q.w / 0.92 / ( 2 * th * this.aspect ) );
		const cw = this.screens[ name ].width; // layout px ( the canvas has screen.res backing px each )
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

		if ( this.music && this.music.open ) { this.music.expand( false ); return true; } // the open track list folds first
		if ( this.viewerList && this.viewerList.open ) { this.viewerList.expand( false ); return true; } // the open main viewer list too
		if ( this.zoomName === null || this.zoomDir < 0 ) return false;
		this.zoomTo( null );
		return true;

	}

	// ---- per frame ----------------------------------------------------------------------------------

	_seatTh() {

		return Math.tan( cockpitView( this.aspect ).fov * DEG / 2 );

	}

	// the camera's vertical fov ( degrees ) for this frame: the seat's, narrowing toward the zoom's as the eye comes in
	fov() {

		const v = this.eyeView;
		if ( v ) return 2 * Math.atan( ( v.t + v.b ) / 2 ) / DEG;
		return 2 * Math.atan( this.th ) / DEG;

	}

	_updateHead( dt ) {

		if ( this.xrRig ) {

			// WebXR adds the tracked head and each eye to this level, ship-local rig.
			const seat = this.walking ? null : this._seatPose();
			if ( seat ) this.eye.copy( seat.eye );
			else this.eye.set( this.feet.x, this.feet.y + this._walk.eye, this.feet.z );
			this.headQuat.setFromEuler( _e.set( 0, seat ? seat.yaw : this.walkYaw, 0 ) );
			this.th = this._seatTh();
			this.nearM = SEAT_NEAR;
			return;

		}

		if ( this.walking ) {

			this.headQuat.setFromEuler( _e.set( this.walkPitch, this.walkYaw, 0 ) );
			this.eye.set( this.feet.x, this.feet.y + this._walk.eye, this.feet.z );
			this.th = this._seatTh(); // on foot: the seat's field of view, no zoom
			this.nearM = SEAT_NEAR;
			return;

		}

		const k = dt > 0 ? 1 - Math.exp( - dt * 12 ) : 1;
		this.yaw += ( this.yawT - this.yaw ) * k;
		this.pitch += ( this.pitchT - this.pitch ) * k;
		const seat = this._seatPose();
		this.seatQuat.setFromEuler( _e.set( this.pitch + cockpitView( this.aspect ).pitch + seat.pitch, this.yaw + seat.yaw, 0 ) );
		const z = ease( this.zoomK );
		this.headQuat.copy( this.seatQuat );
		this.eye.copy( seat.eye );
		// fov eased in log space, so the screen grows at a steady rate
		const ts = this._seatTh();
		this.th = this.zoomName !== null && z > 0 ? ts * Math.pow( this.zoomTh / ts, z ) : ts;
		if ( z > 0 ) {

			this.headQuat.slerp( this.zoomQuat, z );
			this.eye.lerp( this.zoomPos, z );

		}

		// the near plane stays at most half the eye's distance from the zoomed screen's plane ( at ZOOM_DIST it keeps the seat's )
		const q = this.zoomName !== null && this.zoomK > 0 ? this.quads[ this.zoomName ] : null;
		this.nearM = q ? Math.max( MIN_NEAR, Math.min( SEAT_NEAR, 0.5 * _v.copy( this.eye ).sub( q.center ).dot( q.normal ) ) ) : SEAT_NEAR;

	}

	// the seat the pilot is in: its eye, the head's rest yaw and pitch, and the head's turn limits about that rest
	_seatPose() {

		if ( this.station === 'science' ) { const S = SCIENCE_STATION; return { eye: this.sci.eye, yaw: this.sci.yaw, pitch: S.pitch, yl: S.yawLim, p0: S.pitchMin, p1: S.pitchMax }; }
		const h = this.seatSpecs[ this.station ];
		if ( h ) return { eye: h.eye, yaw: h.yaw, pitch: h.pitch, yl: h.yawLim, p0: h.pitchMin, p1: h.pitchMax };
		const c = this.station.startsWith( 'crew:' ) && this.crew.poses[ this.station.slice( 5 ) ];
		if ( c ) return { eye: c.eye, yaw: c.yaw, pitch: c.pitch, yl: STATIONS.yawLim * DEG, p0: STATIONS.pitchMin * DEG, p1: STATIONS.pitchMax * DEG };
		return { eye: COCKPIT_EYE, yaw: 0, pitch: 0, yl: YAW_LIM, p0: PITCH_MIN, p1: PITCH_MAX };

	}

	// stand up from the seat and walk the cabin, or sit back down facing the seat's own forward. station: the seat to sit in, 'helm',
	// 'science', or 'auto' ( the science station when standing beside it, else the helm )
	setWalking( on, station = 'auto' ) {

		on = !! on && this.active;
		if ( on === this.walking ) return;
		const from = this.station;
		const yaw = this.xrRig ? 0 : this.yaw;
		if ( ! on ) {

			// 'auto': the science station, a holo kit seat ( addSeat ) or a crew position when standing beside it, else the helm
			const crew = this.walking && this.crew.seatNear( this.feet ), holo = this._seatBeside();
			this.station = station === 'auto' ? ( this.atScienceSeat ? 'science' : holo ? holo : crew ? 'crew:' + crew : 'helm' )
				: station === 'science' || this.seatSpecs[ station ] || ( station.startsWith( 'crew:' ) && this.crew.poses[ station.slice( 5 ) ] ) ? station : 'helm';

		}
		this.walking = on;
		this.down = null;
		this.zoomName = null; this.zoomDir = 0; this.zoomK = 0;
		if ( on ) {

			const w = this._walk = walkSpec();
			if ( from === 'science' ) {

				// up out of a station's chair: a step behind it, facing the desk
				const p = scienceFrame().at( 0, 0, 0.95 );
				this.feet.set( p.x, w.seat[ 1 ], p.z );
				this.walkYaw = this.sci.yaw + yaw;

			} else if ( this.seatSpecs[ from ] ) {

				const h = this.seatSpecs[ from ];
				this.feet.set( h.standAt.x, w.seat[ 1 ], h.standAt.z );
				this.walkYaw = h.yaw + yaw;

			} else if ( from.startsWith( 'crew:' ) ) {

				// up from a crew position: a step back from it ( behind the stool ), facing the desk
				const c = this.crew.poses[ from.slice( 5 ) ];
				this.feet.set( c.base.x - c.forward.x * 0.8, w.seat[ 1 ], c.base.z - c.forward.z * 0.8 );
				this.walkYaw = c.yaw + yaw;

			} else {

				this.feet.set( w.seat[ 0 ], w.seat[ 1 ], w.seat[ 2 ] );
				this.walkYaw = yaw;

			}

			this.walkPitch = 0;
			this.screens.ghz.wake(); // the first stand-up reads ghzgod's page for his rack
			this.screens.ramnet.wake(); // and the owner's for RAMNET-01

		} else { this.yaw = this.yawT = 0; this.pitch = this.pitchT = 0; }

		this._updateHead( 0 );

	}

	// one frame on foot: fwd / strafe in -1..1 ( W S / D A ), run ( Shift ), look in mouse pixels ( pointer lock )
	walkStep( dt, fwd, strafe, run, lookX, lookY ) {

		if ( ! this.walking ) return;
		if ( ! this.xrRig ) {

			this.walkYaw -= lookX * WALK_LOOK;
			this.walkPitch = Math.min( WALK_PITCH, Math.max( - WALK_PITCH, this.walkPitch - lookY * WALK_LOOK ) );

		}
		const v = ( run ? RUN_SPEED : WALK_SPEED ) * Math.min( dt, 0.25 ) / Math.max( 1, Math.hypot( fwd, strafe ) ), sy = Math.sin( this.walkYaw ), cy = Math.cos( this.walkYaw );
		const dx = ( - sy * fwd + cy * strafe ) * v, dz = ( - cy * fwd - sy * strafe ) * v;
		const f = this.feet;
		// slide along the walls: the whole step if it stays on the floor, else the part along one axis
		// Small swept steps prevent tunnelling through the helm or a cabinet on a slow frame.
		const steps = Math.max( 1, Math.ceil( Math.hypot( dx, dz ) / 0.08 ) );
		for ( let i = 0; i < steps; i ++ ) {
			for ( const [ mx, mz ] of [ [ dx / steps, dz / steps ], [ dx / steps, 0 ], [ 0, dz / steps ] ] ) if ( ( mx || mz ) && this._floorAt( f.x + mx, f.z + mz ) ) { f.x += mx; f.z += mz; break; }
		}
		const a = this._floorAt( f.x, f.z );
		if ( a ) f.y += ( a.min[ 1 ] - f.y ) * Math.min( 1, dt * 10 ); // steps and ramps ease the eye up or down

	}

	_floorAt( x, z ) {

		const w = this._walk;
		if ( w.boundary && !(w.extension && x>=w.extension.min[0] && x<=w.extension.max[0] && z>=w.extension.min[2] && z<=w.extension.max[2]) ) {
			let inside = false;
			for ( let i = 0; i < w.boundary.length; i ++ ) {
				const a = w.boundary[ i ], b = w.boundary[ ( i + 1 ) % w.boundary.length ];
				const dx = b[ 0 ] - a[ 0 ], dz = b[ 1 ] - a[ 1 ];
				const t = Math.max( 0, Math.min( 1, ( ( x - a[ 0 ] ) * dx + ( z - a[ 1 ] ) * dz ) / ( dx * dx + dz * dz ) ) );
				if ( Math.hypot( x - a[ 0 ] - t * dx, z - a[ 1 ] - t * dz ) < w.radius ) return null;
				if ( ( a[ 1 ] > z ) !== ( b[ 1 ] > z ) && x < a[ 0 ] + dx * ( z - a[ 1 ] ) / dz ) inside = ! inside;
			}
			if ( ! inside ) return null;
		}
		if (this.ship?.doors?.blocks(x,z,w.radius)) return null;
		if ( this.mars?.blocksWalker( x, z, w.radius ?? 0.23 ) ) return null; // Mars on his feet
		for ( const b of w.obstacles || [] ) if ( x > b.min[ 0 ] && x < b.max[ 0 ] && z > b.min[ 2 ] && z < b.max[ 2 ] ) return null;
		for ( const a of this._walk.areas ) if ( x >= a.min[ 0 ] && x <= a.max[ 0 ] && z >= a.min[ 2 ] && z <= a.max[ 2 ] ) return a;
		return null;

	}

	update( dt ) {

		if ( ! this.active ) return;
		this.ship.updateDoors?.(dt,this.walking?this.feet:null,this.mars?.presence);
		this.time += dt;
		if ( this.camera.aspect ) this.aspect = this.camera.aspect;

		if ( this.zoomDir !== 0 ) {

			this.zoomK = Math.min( 1, Math.max( 0, this.zoomK + this.zoomDir * dt / ZOOM_TIME ) );
			if ( this.zoomDir < 0 && this.zoomK <= 0 ) { this.zoomName = null; this.zoomDir = 0; }

		}

		// the NAV plot's part in view ( a zoomed screen wider than the view shows a slice of it ): its labels stay inside
		const nq = this.quads.nav;
		if ( nq && this.zoomName === 'nav' && this.zoomDir > 0 && this.zoomPanMax > 0 ) {

			const half = ( nq.w / 2 - this.zoomPanMax ) / nq.w, mid = 0.5 + this.zoomPan / nq.w;
			this.screens.nav.setView( mid - half, mid + half );

		} else this.screens.nav.setView( 0, 1 );

		this._updateHead( dt );
		this._marsIdle( dt );
		this._marsFrame( dt );
		this._dishFrame( dt );
		this._ghzFrame();

		const t0 = performance.now();
		const sciOn = this.scienceNear;
		for ( const g of this.holoGroups ) g.on = g.near();
		this.crew.frame( dt );
		const due = this._due || ( this._due = [] );
		due.length = 0;
		for ( const k of this.keys ) {

			const s = this.screens[ k ];
			const fed = this.viewer.feeds( k ); // on the main viewer: it runs wherever the pilot is
			if ( k.startsWith( 'sci_' ) && ! sciOn && this.last[ k ] >= 0 ) continue; // the station's holograms keep their last picture ( after a first ) until someone is near
			const hg = this.holoGroups.length ? this._holoGroup( k ) : null;
			if ( hg && ! hg.on && ! fed && this.last[ k ] >= 0 ) continue; // the holo kit's stations' too ( after a first picture )
			if ( k.startsWith( 'crew_' ) && ! fed && ! this.crew.isNear( k.slice( 5 ) ) && this.last[ k ] >= 0 ) continue; // and so do the crew positions' ( after a first picture )
			s.update( dt );
			const gap = k === this.zoomName ? UPLOAD_EVERY_ZOOMED : s.uploadEvery || UPLOAD_EVERY;
			if ( this.time - this.last[ k ] < gap && this.last[ k ] >= 0 ) continue;
			due.push( k );

		}

		// at most UPLOADS_PER_FRAME screens repaint and upload in one frame ( the zoomed one and a first picture always do ): each
		// upload regenerates a mip chain, about a dozen render passes whatever its size, and screens that fell due together
		// would stack them into one long frame. The rest wait one frame ( never more: a screen held back once goes next frame
		// whatever the count ), taken round-robin
		let budget = UPLOADS_PER_FRAME;
		this._upTurn = ( this._upTurn | 0 ) + 1;
		const nDue = due.length, start = nDue ? this._upTurn % nDue : 0;
		for ( let j = 0; j < nDue; j ++ ) {

			const k = due[ ( start + j ) % nDue ], s = this.screens[ k ];
			const held = this._held || ( this._held = new Set() );
			const must = this.last[ k ] < 0 || k === this.zoomName || held.has( k );
			if ( budget <= 0 && ! must ) { held.add( k ); continue; }
			held.delete( k );
			if ( ! s.draw() ) continue;
			if ( ! must ) budget --;
			const first = this.last[ k ] < 0; // a new texture takes the whole canvas
			this.last[ k ] = this.time;
			const r = ! first && s.dirtyRect ? texelRect( s, s.dirtyRect ) : null;
			if ( r ) { // only the part that changed: the copy and the mip chain's footprint of it ( the rest is as it was )

				GPU.queue.copyExternalImageToTexture( { source: s.canvas, origin: { x: r.x, y: r.y } }, { texture: this.tex[ k ].getGPU(), origin: { x: r.x, y: r.y } }, [ r.width, r.height ] );
				generateMipmaps( this.tex[ k ], undefined, r );

			} else {

				GPU.queue.copyExternalImageToTexture( { source: s.canvas }, { texture: this.tex[ k ].getGPU() }, [ s.canvas.width, s.canvas.height ] );
				generateMipmaps( this.tex[ k ] );

			}
			sampleScreen( k, this.tex[ k ] ); // its average colour tints the light it throws ( CabinLights )

		}

		this.viewer.frame( dt );
		if ( this.music ) this.music.frame( dt );
		if ( this.viewerList ) this.viewerList.frame( dt );
		this.ms += ( performance.now() - t0 - this.ms ) * 0.05; // smoothed ms per frame: the screens' paints and uploads

	}

	// the glass the pilot sees out through on screen: one CSS px loop [ x0, y0, x1, y1, ... ] per window of the cabin ( the forward
	// band, the side bays: ShipGeometry.cockpitWindows; the canopy skylights overhead: cockpitSkylights ), for the camera's fov, this head pose and the eye ( which
	// moves toward a zoomed screen, or walks ). Each loop is cut at a plane just ahead of the eye; loops wholly behind it are left
	// out. out is an array of arrays, reused
	windowPolygon( w, h, fov, out = [] ) {

		const wins = this._glassLoops || ( this._glassLoops = SHIP_GEO.cockpitWindows().concat( SHIP_GEO.cockpitSkylights() ) );
		const ev = this.eyeView, eye = ev ? ev.eye : this.eye;
		_q.copy( ev ? ev.quat : this.headQuat ).invert();
		let n = 0;
		for ( const win of wins ) {

			// the loop in camera space, flat [ x, y, z, ... ], clipped into a second scratch buffer and back ( no garbage per frame:
			// emptying a JS array with length = 0 drops its storage, so the clip works on two fixed typed arrays )
			const cap = 3 * 32 * win.pts.length; // each of the five clips at most doubles the vertex count
			if ( ! this._winA || this._winA.length < cap ) { this._winA = new Float64Array( cap ); this._winB = new Float64Array( cap ); }
			let poly = this._winA, next = this._winB, m = 0;
			for ( const p of win.pts ) { _v.copy( p ).sub( eye ).applyQuaternion( _q ); poly[ m ++ ] = _v.x; poly[ m ++ ] = _v.y; poly[ m ++ ] = _v.z; }
			const loop = out[ n ] || ( out[ n ] = [] );
			// clip to a guard-band frustum: z = -Z_CUT and four side planes at GUARD times the view's half extent. The curved
			// skylights reach behind the eye, and a loop cut only at the near plane projects to coordinates far off the page,
			// where a bad winding cancels the other panes in the clip's nonzero union
			const planes = this._clipPlanes( w, h, fov );
			for ( let pi = 0; pi < planes.length; pi ++ ) {

				const pl = planes[ pi ], px = pl[ 0 ], py = pl[ 1 ], pz = pl[ 2 ], d = pl[ 3 ];
				let o = 0;
				for ( let k = 0; k < m; k += 3 ) {

					const kb = k + 3 < m ? k + 3 : 0;
					const a0 = poly[ k ], a1 = poly[ k + 1 ], a2 = poly[ k + 2 ], b0 = poly[ kb ], b1 = poly[ kb + 1 ], b2 = poly[ kb + 2 ];
					const da = px * a0 + py * a1 + pz * a2 - d, db = px * b0 + py * b1 + pz * b2 - d;
					if ( da >= 0 ) { next[ o ++ ] = a0; next[ o ++ ] = a1; next[ o ++ ] = a2; }
					if ( ( da >= 0 ) !== ( db >= 0 ) ) { const t = da / ( da - db ); next[ o ++ ] = a0 + ( b0 - a0 ) * t; next[ o ++ ] = a1 + ( b1 - a1 ) * t; next[ o ++ ] = a2 + ( b2 - a2 ) * t; }

				}

				const sw = poly; poly = next; next = sw; m = o;
				if ( m < 9 ) break;

			}

			let c = 0;
			for ( let k = 0; k < m; k += 3 ) { toPx( this.eyeView, poly[ k ], poly[ k + 1 ], poly[ k + 2 ], w, h, fov, loop, c ); c += 2; }
			if ( loop.length !== c ) loop.length = c;

			if ( loop.length < 6 ) continue;
			// one winding for all ( the card's corner order's ): the HUD's clip is their nonzero union, opposite loops would cancel
			let area = 0;
			for ( let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2 ) area += loop[ j ] * loop[ i + 1 ] - loop[ i ] * loop[ j + 1 ];
			if ( area < 0 ) for ( let i = 0, j = loop.length - 2; i < j; i += 2, j -= 2 ) { const x = loop[ i ], y = loop[ i + 1 ]; loop[ i ] = loop[ j ]; loop[ i + 1 ] = loop[ j + 1 ]; loop[ j ] = x; loop[ j + 1 ] = y; }
			n ++;

		}

		out.length = n;
		return out;

	}

	// windowPolygon's clip planes in camera space ( n . p >= d keeps ): the near cut and the guard band's four sides
	_clipPlanes( w, h, fov ) {

		const ev = this.eyeView;
		if ( ev ) return [ [ 0, 0, - 1, Z_CUT ], [ - 1, 0, - ev.r * GUARD, 0 ], [ 1, 0, - ev.l * GUARD, 0 ], [ 0, - 1, - ev.t * GUARD, 0 ], [ 0, 1, - ev.b * GUARD, 0 ] ];
		const ty = Math.tan( fov * DEG / 2 ) * GUARD, tx = ty * w / h;
		const c = this._planes;
		if ( c && c.w === w && c.h === h && c.fov === fov ) return c.list;
		const list = [ [ 0, 0, - 1, Z_CUT ], [ - 1, 0, - tx, 0 ], [ 1, 0, - tx, 0 ], [ 0, - 1, - ty, 0 ], [ 0, 1, - ty, 0 ] ];
		this._planes = { w, h, fov, list };
		return list;

	}

	// is the CSS px point ( x, y ) on any of the loops windowPolygon returned
	static inWindow( loops, x, y ) {

		for ( const p of loops ) {

			let c = false;
			for ( let i = 0, j = p.length - 2; i < p.length; j = i, i += 2 ) {

				const xi = p[ i ], yi = p[ i + 1 ], xj = p[ j ], yj = p[ j + 1 ];
				if ( ( yi > y ) !== ( yj > y ) && x < ( xj - xi ) * ( y - yi ) / ( yj - yi ) + xi ) c = ! c;

			}

			if ( c ) return true;

		}

		return false;

	}

	// the forward window band as seen from the seat looking ahead ( no head turn, no zoom ): [ x0, y0, x1, y1 ] CSS px. The holo card
	// is placed against it ( HoloHud )
	glassBand( w, h, fov ) {

		const front = SHIP_GEO.cockpitWindows().find( ( x ) => x.name === 'front' );
		const ev = this.eyeView; // VR: the seat's level facing from this eye
		if ( ev ) _q.copy( ev.rig ).invert(); else _q.setFromEuler( _e.set( cockpitView( w / h ).pitch, 0, 0 ) ).invert();
		const px = this._px2 || ( this._px2 = [ 0, 0 ] );
		let x0 = Infinity, y0 = Infinity, x1 = - Infinity, y1 = - Infinity;
		for ( const p of front.pts ) {

			_v.copy( p ).sub( ev ? ev.eye : COCKPIT_EYE ).applyQuaternion( _q );
			toPx( this.eyeView, _v.x, _v.y, _v.z, w, h, fov, px, 0 );
			const x = px[ 0 ], y = px[ 1 ];
			x0 = Math.min( x0, x ); x1 = Math.max( x1, x ); y0 = Math.min( y0, y ); y1 = Math.max( y1, y );

		}

		return [ x0, y0, x1, y1 ];

	}

	// A combiner HUD for the holo card: the rect ( left, top, width, height, CSS px ) as seen from the seat looking straight ahead,
	// laid on the plane of the forward window band ( each corner's sight line meets the plane ), then projected for the current head
	// pose and eye. Its four corners ( top left, top right, bottom right, bottom left ) go into out, or null when one is behind the
	// eye. Fixed in the craft: the card stays on the glass while the head turns or the pilot walks.
	glassQuad( x, y, wPx, hPx, w, h, fov, out = [] ) {

		const th = Math.tan( fov * DEG / 2 ), a = w / h;
		const front = SHIP_GEO.cockpitWindows().find( ( q ) => q.name === 'front' );
		const normal = front.normal;
		const ev = this.eyeView; // VR: the rect is laid out on this eye's view with the seat's level facing, then seen with the head's
		const from = ev ? ev.eye : COCKPIT_EYE;
		const planeDistance = _v.copy( front.pts[ 0 ] ).sub( from ).dot( normal );
		if ( ev ) _q.copy( ev.rig ); else _q.setFromEuler( _e.set( cockpitView( a ).pitch, 0, 0 ) ); // the seat, looking ahead
		_q2.copy( ev ? ev.quat : this.headQuat ).invert();
		const eye = ev ? ev.eye : this.eye;
		const pt = this._px2 || ( this._px2 = [ 0, 0 ] );
		out.length = 0;
		for ( let k = 0; k < 4; k ++ ) {

			const px = k === 1 || k === 2 ? x + wPx : x, py = k >= 2 ? y + hPx : y;
			if ( ev ) _dir.set( - ev.l + px / w * ( ev.l + ev.r ), ev.t - py / h * ( ev.t + ev.b ), - 1 ).applyQuaternion( _q );
			else _dir.set( ( px / w * 2 - 1 ) * th * a, ( 1 - py / h * 2 ) * th, - 1 ).applyQuaternion( _q );
			const denominator = _dir.dot( normal );
			if ( Math.abs( denominator ) < 1e-6 || planeDistance / denominator <= 0 ) return null;
			_v.copy( _dir ).multiplyScalar( planeDistance / denominator ).add( from ).sub( eye ).applyQuaternion( _q2 );
			if ( _v.z > - 0.05 ) return null;
			toPx( this.eyeView, _v.x, _v.y, _v.z, w, h, fov, pt, 0 );
			out.push( pt[ 0 ], pt[ 1 ] );

		}

		return out;

	}

	// a screen's centre in CSS px for this head pose, or null when it is behind the eye or off the view ( tests and shots )
	screenCenter( name, w, h ) {

		const q = this.quads[ name ];
		if ( ! q ) return null;
		const ev = this.eyeView;
		_q.copy( ev ? ev.quat : this.headQuat ).invert();
		_v.copy( q.center ).sub( ev ? ev.eye : this.eye ).applyQuaternion( _q );
		if ( _v.z > - 1e-3 ) return null;
		const pt = this._px2 || ( this._px2 = [ 0, 0 ] );
		toPx( this.eyeView, _v.x, _v.y, _v.z, w, h, this.fov(), pt, 0 );
		const x = pt[ 0 ], y = pt[ 1 ];
		return x >= 0 && x <= w && y >= 0 && y <= h ? [ x, y ] : null;

	}

	// the racks ( ghzgod's, RAMNET-01 ): each blinks only with the walker near, and on foot the centre dot's hover follows the walk
	// ( no mouse move needed )
	_ghzFrame() {

		let near = false;
		for ( const k of [ 'ghz', 'ramnet' ] ) {

			const g = this.screens[ k ];
			g.near = this.walking && this.eye.distanceTo( this.quads[ k ].center ) < GHZ_NEAR;
			near ||= g.near;

		}
		const m = this._lastMove;
		if ( this.walking && near && m && ! this.down ) {

			this._hoverHit( this._pick( m[ 0 ], m[ 1 ], m[ 2 ], m[ 3 ] ) );

		}

	}

	// ---- picking ------------------------------------------------------------------------------------

	// ray through the pointer, ship space ( origin = the camera, direction unit )
	_ray( x, y, w, h, origin = _o, dir = _dir ) {

		this.aspect = w / h;
		this.viewH = h;
		const th = this.th;
		dir.set( ( x / w * 2 - 1 ) * th * this.aspect, ( 1 - y / h * 2 ) * th, - 1 ).normalize();
		if ( this.xrRig ) {

			dir.applyQuaternion( this.xrRig.head.quaternion );
			origin.copy( this.xrRig.head.position ).applyQuaternion( this.headQuat ).add( this.eye );

		} else origin.copy( this.eye );
		dir.applyQuaternion( this.headQuat );

	}

	// nearest screen under the ray, with ( u, v ) from the top left; Mars' body counts as the 'mars' screen
	_pick( x, y, w, h ) {

		this._ray( x, y, w, h );
		return this.pickRay( _o, _dir, h );

	}

	wallDistance( origin, dir ) {

		this._rayWalls ||= new CabinRay( this.ship );
		return this._rayWalls.distance( origin, dir );

	}

	// Both desktop and tracked rays arrive here in ship metres, with a unit direction.
	pickRay( origin, dir, h = this.viewH, stop = this.xrRig ? this.wallDistance( origin, dir ) : 1e9 ) {

		let best = null, bt = stop;
		for ( const k of this.keys ) {

			const q = this.quads[ k ];
			const dn = dir.dot( q.normal );
			if ( dn >= - 1e-4 ) continue;
			const t = _v.copy( q.center ).sub( origin ).dot( q.normal ) / dn;
			if ( t <= 0 || t >= bt ) continue;
			const hg = this.holoGroups.length ? this._holoGroup( k ) : null;
			if ( hg && hg.pick && ! hg.pick() ) continue;
			_v.copy( origin ).addScaledVector( dir, t ).sub( q.center );
			const lx = _v.dot( q.right ), ly = _v.dot( q.up );
			if ( Math.abs( lx ) > q.w / 2 || Math.abs( ly ) > q.h / 2 ) continue;
			bt = t;
			// px: the screen's canvas px per css px here ( a css px spans t * 2 th / h metres across the ray, stretched by the slant )
			const px = this.screens[ k ].width / q.w * t * 2 * this.th / h / Math.max( 0.3, - dn );
			best = { name: k, u: lx / q.w + 0.5, v: 0.5 - ly / q.h, t, body: false, px };

		}

		// Mars' body: the front plane of the four slabs, wherever he stands ( the screen's quad follows him )
		{

			const q = this.quads.mars, q0 = this.marsQuad0 || q;
			const dn = dir.dot( q.normal );
			if ( dn < - 1e-4 ) {

				const t = _v.copy( q.center ).sub( origin ).dot( q.normal ) / dn;
				if ( t > 0 && t < bt ) {

					// the body's extent round the screen's centre, measured in the docked pose
					_v.copy( origin ).addScaledVector( dir, t ).sub( q.center );
					const lx = _v.dot( q.right ), ly = _v.dot( q.up ), y0 = MARS.base.y - q0.center.y;
					if ( Math.abs( lx ) <= MARS.pitch * 2 && ly >= y0 && ly <= y0 + MARS.h ) best = { name: 'mars', u: - 1, v: - 1, t, body: true };

				}

			}

		}

		// a screen's PASS TO MAIN VIEWER tab ( or the helm's CLEAR ) in front of it, then the main viewer's picture ( the source screen
		// at the u, v there ) if nearer than any screen: a tab wins over the picture where they overlap
		const tab = this.viewer.pick( origin, dir, best ? best.t : stop );
		if ( tab ) return tab;
		const pic = this.viewer.pickPicture( origin, dir, best ? best.t : stop );
		if ( pic && ! pic.scrim ) pic.px = this.screens[ pic.name ].width / this.viewer.screen.scale.x * pic.t * 2 * this.th / h / Math.max( 0.3, - pic.dn );
		// the music bar over the flight screen ( MusicHolo ), if nearer: it stands in front of the window and the hull
		const near = pic || best, mu = this.music && this.music.pickRay( origin, dir, near ? near.t : stop );
		// and the main viewer list over the galaxy screen ( ViewerHolo ), the same way
		const vl = this.viewerList && this.viewerList.pickRay( origin, dir, ( mu || near ) ? ( mu || near ).t : stop );
		return vl || mu || near;

	}

	// ---- walking: the walk-up prompt ( E ) ------------------------------------------------------------

	// what a click at the centre dot would use now, on foot and within INTERACT_REACH: { key, text } for the prompt, or null.
	// Mars' body says Talk to Mars; any screen or a main-viewer tab says Use and the screen's name
	interactTarget( w, h ) {

		if ( ! this.active || ! this.walking || this.zoomName ) return null;
		const hit = this._pick( w / 2, h / 2, w, h );
		if ( ! hit || hit.t > INTERACT_REACH ) return null;
		if ( hit.body ) return { key: hit.name + ':body', text: hit.name === 'mars' ? 'Talk to ' + ROBOT_NAME : 'Use' }; // his body and his screen are two targets
		if ( hit.viewer ) return hit.scrim ? null : { key: 'viewer:' + hit.name, text: 'Use main viewer' }; // the picture: its source, there
		if ( hit.music ) return { key: 'music', text: 'Use music' };
		if ( hit.vlist ) return { key: 'viewer_list', text: 'Use main viewer list' };
		const k = hit.tab ? 'tab:' + hit.name : hit.name;
		return { key: k, text: hit.tab ? 'Main viewer' : 'Use ' + screenName( hit.name ) };

	}

	// E: a click at the centre dot, through the same path as the mouse ( pointerUp's result goes to the App's click handling )
	interact( w, h ) {

		if ( ! this.interactTarget( w, h ) ) return null;
		this.pointerDown( w / 2, h / 2, w, h, 0 );
		return this.pointerUp( w / 2, h / 2, w, h, 0 );

	}

	// direct: the hover is on the main viewer's picture, which works its source as a zoomed screen does
	_hover( name, u, v, px, direct = false ) {

		if ( this.hoverName && this.hoverName !== name ) this.screens[ this.hoverName ].hover( - 1, - 1 );
		this.hoverName = name;
		if ( name ) this.screens[ name ].hover( u, v, { px, touch: this.touch, zoomed: direct || ( !! this.xrRig && ! this.walking ) || ( this.zoomName === name && this.zoomDir > 0 ) } );

	}

	// the picture stays the screen in use only while the pointer is on the picture itself ( not its scrim )
	_keepFocus( hit ) {

		if ( ! hit || ! hit.viewer || hit.scrim ) this.viewer.focus = false;

	}

	// the hover for what a pick found: a tab lights; a screen, or the picture on the main viewer ( its source ), takes it at its u, v.
	// The picture stays the screen in use ( it keeps the keys ) only while the pointer is on it
	_hoverHit( hit ) {

		this.viewer.hover( hit && hit.tab ? hit.name : null );
		this._keepFocus( hit );
		if ( this.music ) this.music.hover( hit && hit.music ? [ hit.u, hit.v ] : null );
		if ( this.viewerList ) this.viewerList.hover( hit && hit.vlist ? [ hit.u, hit.v ] : null );
		if ( hit && ! hit.body && ! hit.tab && ! hit.scrim && ! hit.music && ! hit.vlist ) this._hover( hit.name, hit.u, hit.v, hit.px, !! hit.viewer ); else this._hover( null, 0, 0 );

	}

	// the NAV plot's marker under the pointer ( { index, name, sub, x, y }: its body and the css px of the hover ), or null
	navHover() {

		const b = this.hoverName === 'nav' && ! this.down ? this.screens.nav.hoverBody : null;
		return b ? { index: b.index, name: b.name, sub: b.sub, x: this.hoverXY[ 0 ], y: this.hoverXY[ 1 ] } : null;

	}

	pointerDown( x, y, w, h, button = 0 ) {

		if ( ! this.active || button !== 0 || this.down?.ray ) return { action: null, consumed: false };
		this.down = { x, y, px: x, py: y, moved: 0 };
		return { action: null, consumed: true };

	}

	pointerDownRay( origin, dir, hit = this.pickRay( origin, dir ) ) {

		if ( ! this.active || this.down || ! hit || hit.scrim ) return { action: null, consumed: false };
		this.touch = false;
		const result = this.pointerDown( 0, 0, 0, 0 );
		this.down.ray = new RayDrag( this, origin, dir, hit.t );
		return result;

	}

	hoverRay( origin, dir, hit = this.pickRay( origin, dir ) ) {

		if ( ! this.active ) return;
		this._lastMove = null;
		this.touch = false;
		this._hoverHit( hit );
		if ( hit?.name === 'nav' && this.screens.nav.hoverBody ) {

			// The nav marker's popup uses the pixel where the pointer met the plot.
			_v.copy( origin ).addScaledVector( dir, hit.t ).sub( this.eye ).applyQuaternion( _q.copy( this.headQuat ).invert() );
			const head = this.xrRig?.head;
			if ( head ) _v.sub( head.position ).applyQuaternion( _q.copy( head.quaternion ).invert() );
			const f = this.viewH / ( 2 * this.th * Math.max( 0.001, - _v.z ) );
			this.hoverXY[ 0 ] = this.viewH * this.aspect / 2 + _v.x * f;
			this.hoverXY[ 1 ] = this.viewH / 2 - _v.y * f;

		}

	}

	pointerMoveRay( origin, dir, hit = this.pickRay( origin, dir ) ) {

		const d = this.down;
		if ( d && ! d.ray ) return;
		if ( d && d.ray.move( origin, dir ) && d.ray.dragged ) this._drag( d.ray.x, d.ray.y, this.viewH );
		this.hoverRay( origin, dir, hit );

	}

	pointerUpRay( origin, dir, hit = this.pickRay( origin, dir ) ) {

		const d = this.down;
		if ( ! d?.ray ) return { action: null, consumed: false };
		this.pointerMoveRay( origin, dir, hit );
		this.down = null;
		const result = this._releaseHit( d, hit );
		result.clicked = !! hit && ! hit.scrim && ! d.ray.dragged;
		return result;

	}

	pointerMove( x, y, w, h ) {

		if ( ! this.active ) return { action: null, consumed: false, cursor: '' };
		const d = this.down;
		if ( d ) {

			if ( d.ray ) return { action: null, consumed: false, cursor: '' };
			this._drag( x, y, h );
			if ( this.viewer.focus ) this._keepFocus( this._pick( x, y, w, h ) ); // a drag off the picture lets it go too
			this.cursor = this.zoomName ? 'default' : 'grabbing';
			return { action: null, consumed: true, cursor: this.cursor };

		}

		const hit = this._pick( x, y, w, h );
		this._lastMove = [ x, y, w, h ];
		this.hoverXY[ 0 ] = x; this.hoverXY[ 1 ] = y;
		this._hoverHit( hit );
		// the zoomed NAV plot ( or the plot on the main viewer ) shows the hand over a marker only ( a click there picks; elsewhere on
		// it does nothing much ); the scrim round the viewer's picture is not a control
		const plain = hit && ( hit.scrim || hit.name === 'nav' && ( hit.viewer || this.zoomName === 'nav' && this.zoomDir > 0 ) && ! this.screens.nav.pointsAt );
		this.cursor = hit && ! plain ? 'pointer' : this.zoomName || hit ? 'default' : 'grab';
		return { action: null, consumed: true, cursor: this.cursor };

	}

	_drag( x, y, h ) {

		const d = this.down;
		d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
		if ( this.zoomName && this.zoomDir > 0 && this.zoomPanMax > 0 && d.moved >= 3 ) {

			// A zoomed screen wider than the view pans with the drag.
			const q = this.quads[ this.zoomName ], mpp = this.zoomD * 2 * this.zoomTh / h;
			this.zoomPan = Math.min( this.zoomPanMax, Math.max( - this.zoomPanMax, this.zoomPan - ( x - d.px ) * mpp ) );
			this.zoomPos.copy( q.center ).addScaledVector( q.normal, this.zoomD ).addScaledVector( q.right, this.zoomPan );

		}
		if ( ! this.xrRig && ! d.ray && ! this.zoomName && ! this.walking && d.moved >= 3 ) {

			const { yl, p0, p1 } = this._seatPose();
			this.yawT = Math.min( yl, Math.max( - yl, this.yawT - ( x - d.px ) * DRAG_RAD_PER_PX ) );
			this.pitchT = Math.min( p1, Math.max( p0, this.pitchT + ( y - d.py ) * DRAG_RAD_PER_PX ) );

		}
		d.px = x; d.py = y;

	}

	// the pointer left the view: no screen is hovered
	pointerLeave() {

		this.viewer.focus = false;
		if ( this.music ) this.music.hover( null );
		if ( this.viewerList ) this.viewerList.hover( null );
		if ( ! this.down ) this._hover( null, 0, 0 );

	}

	pointerUp( x, y, w, h, button = 0 ) {

		const d = this.down;
		if ( d?.ray ) return { action: null, consumed: false };
		this.down = null;
		if ( ! this.active || ! d || button !== 0 ) return { action: null, consumed: !! d };
		return this._releaseHit( d, this._pick( x, y, w, h ) );

	}

	_releaseHit( d, hit ) {

		this._keepFocus( hit ); // released off the picture ( a drag included ): it is no longer the screen in use
		if ( d.ray ? d.ray.dragged : d.moved >= CLICK_SLOP ) return { action: null, consumed: true };

		if ( ! hit ) {

			// empty: a click on no screen with the view at the seat, which the App passes through the windshield to the planets
			if ( ! this.xrRig && this.zoomName ) { this.zoomTo( null ); return { action: null, consumed: true }; }
			return { action: null, consumed: true, empty: true };

		}

		if ( hit.tab ) { this.viewer.focus = false; this.viewer.act( hit.name ); return { action: null, viewer: hit.name, consumed: true }; } // pass to ( or clear ) the main viewer
		if ( hit.music ) { this.viewer.focus = false; this.music.click( hit.u, hit.v ); return { action: null, consumed: true }; } // the music bar's own controls
		if ( hit.vlist ) { this.viewer.focus = false; this.viewerList.click( hit.u, hit.v ); return { action: null, consumed: true }; } // the main viewer list's

		// the main viewer's picture: its source screen's own click at the same u, v, acting on the content directly ( as on a zoomed
		// screen: a click that would zoom there first acts at once ), never moving the camera. The picture is then the screen in use
		if ( hit.viewer ) {

			if ( hit.scrim ) return { action: null, consumed: true };
			this.viewer.focus = true;
			const action = this.screens[ hit.name ].hit( hit.u, hit.v, { px: hit.px, touch: this.touch, zoomed: true } );
			return ( action && this._screenResult( hit.name, action ) ) || { action: null, consumed: true };

		}
		this.viewer.focus = false;

		if ( ! hit.body ) {

			// a screen's action. One with zoom ( a NAV marker clicked from the seat ) also zooms onto the screen
			const zoomed = ( !! this.xrRig && ! this.walking ) || ( this.zoomName === hit.name && this.zoomDir > 0 );
			const action = this.screens[ hit.name ].hit( hit.u, hit.v, { px: hit.px, touch: this.touch, zoomed } );
			if ( action ) {

				if ( action.zoom && ! zoomed && ! this.walking ) this.zoomTo( hit.name ); // on foot the eye stays with the feet: no zoom
				return this._screenResult( hit.name, action );

			}

		}

		if ( hit.name === 'mars' && this.onMarsClick ) this.onMarsClick(); // a tap on Mars: he says something
		if ( ! this.xrRig && ! this.walking && ( this.zoomName !== hit.name || this.zoomDir < 0 ) ) this.zoomTo( hit.name );
		return { action: null, consumed: true };

	}

	// where a screen's click action goes: the science deck works the app itself ( ScienceDeck ), and a holo kit station's or a crew
	// station's is theirs ( inside the click ); the rest are the App's cockpit actions
	_screenResult( k, action ) {

		if ( k.startsWith( 'sci_' ) ) return { action: null, science: action, consumed: true };
		const hg = this._holoGroup( k );
		if ( hg ) { if ( hg.act ) hg.act( action, k ); return { action: null, holo: action, consumed: true }; }
		if ( k.startsWith( 'crew_' ) ) return { action: null, crew: action, consumed: true };
		return { action, consumed: true };

	}

	// wheel over the worlds screen scrolls it ( dy as the event gave it ); over the NAV screen it zooms the plot ( opts.px: dy in css
	// px whatever the event's deltaMode, opts.pinch: a trackpad pinch )
	wheel( x, y, dy, w, h, opts = {} ) {

		if ( ! this.active ) return false;
		return this._wheelHit( this._pick( x, y, w, h ), dy, opts );

	}

	wheelRay( origin, dir, dy, hit = this.pickRay( origin, dir ) ) {

		return this.active && this._wheelHit( hit, dy, {} );

	}

	canScrollHit( hit ) {

		if ( ! hit || hit.body || hit.tab || hit.scrim ) return false;
		if ( hit.music ) return this.music.screen.open > 0.5;
		if ( hit.vlist ) return this.viewerList.screen.open > 0.5;
		if ( hit.name === 'nav' || hit.name === 'worlds' ) return true;
		// The cockpit screens' wheel handlers take dy. Their no-op stubs take no arguments.
		const screen = this.screens[ hit.name ];
		return screen?.scrollable ?? ( screen?.wheel?.length > 0 );

	}

	_wheelHit( hit, dy, opts ) {

		if ( hit && ( hit.tab || hit.scrim ) ) return true; // the scrim carries its source's name: it stops here, before the NAV zoom
		if ( hit && hit.music ) { this.music.hover( [ hit.u, hit.v ] ); return this.music.wheel( dy ); } // scrolls the open track list; folded, the page has it
		if ( hit && hit.vlist ) { this.viewerList.hover( [ hit.u, hit.v ] ); return this.viewerList.wheel( dy ); } // the main viewer list, the same
		// the picture: the source's own hover at this u, v first ( a screen's wheel may scroll what is under its hover, as the
		// browser's does, and the pointer may have stopped there before the picture could be hit ), then its wheel, if it has one
		if ( hit && hit.viewer ) this._hover( hit.name, hit.u, hit.v, hit.px, true );
		if ( hit && hit.name === 'nav' ) { this.screens.nav.zoomWheel( opts.px ?? dy, !! opts.pinch ); return true; }
		if ( hit && hit.viewer ) { const sc = this.screens[ hit.name ]; if ( sc.wheel ) sc.wheel( dy ); return true; }
		// ( u, v: where this wheel is, for a screen that scrolls the spot under it, as the lounge's film screen does )
		if ( hit && ( hit.name.startsWith( 'sci_' ) || hit.name.startsWith( 'crew_' ) || this._holoGroup( hit.name ) ) ) { if ( this.screens[ hit.name ].wheel ) this.screens[ hit.name ].wheel( dy, hit.u, hit.v ); return true; }
		if ( ! hit || hit.name !== 'worlds' ) return false;
		this.screens.worlds.wheel( dy );
		return true;

	}

}

void _q;
