import { Engine } from './engine/Engine.js';
import { GPU } from './engine/gpu/GPU.js';
import { Texture } from './engine/gpu/Texture.js';
import { FrameUniforms, G } from './engine/render/Frame.js';
import { Vector2, Vector3, Euler, MathUtils, Quaternion } from './engine/math/index.js';
import { Input } from './core/Input.js';
import { FlyCamera } from './player/FlyCamera.js';
import { Starfield } from './render/Starfield.js';
import { Blackbody } from './render/Blackbody.js';
import { Trace } from './render/Trace.js';
import { EnvProbe } from './render/EnvProbe.js';
import { SpacePost } from './post/SpacePost.js';
import { Ship } from './ship/Ship.js';
import { ShipRenderer, applyDiskLight } from './ship/ShipRenderer.js';
import { ShipCamera } from './ship/ShipCamera.js';
import { ShipControl } from './ship/ShipControl.js';
import { XRControls } from './xr/XRControls.js';
import { World } from './world/World.js';
import { EarthClock } from './flight/earthClock.js';
import { MILLER_REPO } from './data/special.js';
import { ShipFlight } from './flight/ShipFlight.js';
import { OrbitGame } from './flight/orbit/OrbitGame.js';
import { AutoSteer } from './flight/orbit/steer.js';
import { setTideUniforms } from './ship/ShipMaterials.js';
import { ShipChoice } from './ranger/shipChoice.js';
import { SpaceAudio, TRACKS } from './audio/SpaceAudio.js';
import { MarsVoice } from './audio/MarsVoice.js';
import { MarsChat } from './mars/MarsChat.js';
import { ChatBox } from './mars/ChatBox.js';
import { MarsSound } from './mars/MarsSound.js';
import { besideHelm, Cockpit } from './cockpit/Cockpit.js';
import { CLEAR_KEY } from './cockpit/MainViewer.js';
import { CockpitFeed } from './cockpit/CockpitFeed.js';
import { CabinLights, PHONE_MAX, DESKTOP_MAX as CABIN_LIGHTS_MAX } from './cockpit/CabinLights.js';
import { HoloTable } from './cockpit/HoloTable.js';
import { HoloBrowser } from './cockpit/HoloBrowser.js';
import { LoungeScreen } from './cockpit/LoungeScreen.js';
import { MusicHolo } from './cockpit/MusicHolo.js';
import { ViewerHolo } from './cockpit/ViewerHolo.js';
import { ScienceStandby } from './cockpit/ScienceStandby.js';
import { startFeed } from './data/feed.js';
import { loadHome } from './data/home.js';
import { loadGalaxy, indexGraph, loadUncharted, registerSystem, rateLimitMessage } from './data/galaxy.js';
import { routeTo } from './data/route.js';
import { UI } from './ui/UI.js';
import { HudLayer } from './ui/HudLayer.js';
import { Nav } from './nav/Nav.js';
import { HoloHud } from './hud/HoloHud.js';
import { XRPanels } from './xr/XRPanels.js';
import { TagPass } from './render/TagPass.js';
import { kerrParams } from './physics/kerr.js';
import * as K from './physics/kerrCPU.js';
import { circularClockRate, zamoOrbitalSpeed } from './physics/orbits.js';
import { centerOf, isHoleLogin } from './data/seed.js';
import { driveLevelFor, warpFor, stepLevel, WARP_LEVELS } from './flight/orbit/warp.js';
import { XRManager } from './xr/XR.js';
import { xrAdapterOptions } from './xr/detect.js';

// GPU frame time the adaptive quality aims for (ms). It only changes the tracer's step budget ( see buildLadder ); it is calm:
// a 2 s window median over 1.3 x target jumps at once to the rung that should fit ( 2 s apart at most ); between 1 x and 1.3 x it takes
// 3 consecutive windows to step one rung. Back up: a window under half the target jumps up to the rung that should fit ( aiming at
// 0.7 of the target ), else 2.5 s under 0.6 x target steps one rung; 3 s between changes. ( The climb used to wait for a still
// camera and take 6 s a rung: in orbit the ship never counts as still, so after a load hitch the picture stayed at the floor. )
const TARGET_MS = 16.5;
const JUMP_OVER = 1.3, JUMP_AIM = 0.85, JUMP_GAP_MS = 2000, JUDGE_DELAY_MS = 1000;
const PLUNGE_R = 3; // M: an explore camera inside this radius ( the photon sphere region ) hands over to the ship's flight model
const PLUNGE_BETA_MAX = 0.5; // the camera's speed in c at the handoff is capped here
const SCALE_MIN = 0.5, SCALE_MAX = 1;
const SCALE_WINDOW_MS = 2000, SCALE_DOWN_WINDOWS = 3, SCALE_UP_MS = 2500, SCALE_GAP_MS = 3000, SCALE_UP_FRAC = 0.6, JUMP_UP_UNDER = 0.5, JUMP_UP_AIM = 0.7;
const GPU_SAMPLE_EVERY = 4; // frames between GPU time samples
const GPU_WINDOW = 8; // samples per median ( about 32 frames )

// the quality ladder, best first. Resolution is never traded: every rung draws everything ( the cabin, the craft, the hologram and the
// Kerr tracer ) at full scale at the display's dpr D ( capped at 2 ). Only the tracer's step budget ( rays cut at this many steps,
// while still / while moving ) gives way. pinned ( ?dpr ): D as given.
const STEP_RUNGS = [ [ 600, 300 ], [ 520, 260 ], [ 450, 220 ], [ 380, 190 ], [ 320, 160 ], [ 260, 130 ], [ 200, 100 ] ];
export function buildLadder( D ) {

	return STEP_RUNGS.map( ( [ rest, moving ] ) => ( { dpr: D, scale: 1, rest, moving } ) );

}

// relative GPU cost of a rung: the tracer's share ( about 11 of 16.8 ms per output megapixel, test/res-bench.mjs ) scales with its
// step budget; the meshes and the post chain stay
const rungPixels = ( r ) => ( 11 * r.rest / STEP_RUNGS[ 0 ][ 0 ] + 5.8 ) / 16.8;
const DT_MIN = 1 / 240, DT_MAX = 1 / 20, DT_EMA = 2 / ( 8 + 1 ); // the simulation's smoothed dt: an EMA over about 8 frames
// simulation time in M per real second
const TIME_RATE = 10;
const FREE_TIME_RATE = 2; // The inner repository planets move about two degrees per second from the free camera.
// embedded in the top section of ramnet-lab.github.io ( ?embed=1, in a frame on the same origin ): the host page pauses the view while it
// is hidden or scrolled away, since browsers throttle only cross-origin frames on their own
const _MARS_EAR = { x: 0, z: 0 }; // the seated pilot's ears ( eye frame ), for Mars' footfalls
const EMBED = new URLSearchParams( location.search ).get( 'embed' ) === '1' && window.parent !== window;
const FLY_SECONDS = 2.5; // the onFly glide
const FLY_BODY_RADII = 6; // viewpoint distance from the body
const CLICK_SLOP = 5; // px: less movement than this is a click, not a drag
const HOVER_EVERY = 4; // frames between hover picks
const REVEAL_FRAMES = 3, REVEAL_MAX_MS = 6000;
const HOME = 'Ramnet-Lab';
// a GitHub username: 1 to 39 letters, digits and single inner hyphens
const GH_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
// the throttle: W / S thrust at this level, not full. [ / ] step it through THROTTLE_LEVELS ( a click on the FLIGHT screen's bar sets it ),
// Caps Lock on gives a tenth of it for fine burns, Shift is the afterburner at full. A tap of W or S fires for at least PULSE_S.
// Kept for the visit in sessionStorage. Full thrust is 0.5 c per second ( ShipFlight THRUST x TIME_RATE ) against an orbital speed near
// 0.16 c, so the default is 10 %: a one second burn changes the orbit by 0.05 c, a Caps Lock tap by a few thousandths
export const THROTTLE_LEVELS = [ 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1 ];
export const THROTTLE_DEFAULT = 0.1, THROTTLE_FINE = 0.1;
const THROTTLE_KEY = 'ru.throttle';
const PULSE_S = 0.15;
const VIEW_KEYS = [ [ 'Digit1', 'cockpit' ], [ 'Numpad1', 'cockpit' ], [ 'Digit2', 'chase' ], [ 'Numpad2', 'chase' ], [ 'Digit3', 'explore' ], [ 'Numpad3', 'explore' ] ];
const TRAVEL_DIVE = 1.6, TRAVEL_THROAT = 0.3, TRAVEL_EMERGE = 1.6, TRAVEL_ABORT = 0.6; // s: about 3.5 s in all
const TRAVEL_FOV = 0.45; // the field of view at the throat, as a fraction of the mode's own
const TRAVEL_DIM = 0.35; // exposure at the midpoint
const SPACE_REF_LUM = 0.012, SPACE_MAX_EXPOSURE = 2.0; // SpacePost's own auto exposure defaults
const COCKPIT_REF_LUM = 0.08, COCKPIT_MAX_EXPOSURE = 24; // the lit cabin meters like an interior
const SPACE_PEAK = 1.5, COCKPIT_STAR_PEAK = 0.6; // SpacePost's highlight cap ( exposed value ), and the cockpit's under a star
const WORMHOLE_TRIGGER = 1.5; // body radii
// the opening scene ( World.setPrologue ): a slow drift toward its wormhole, ending where the usual dive takes over
const PROLOGUE_DRIFT = 16; // s
const PROLOGUE_END_RADII = 6; // the drift stops this many wormhole radii short of it; the dive covers the rest
const PROLOGUE_COCKPIT_PITCH = 18 * Math.PI / 180; // ship views pitch the nose this far below the explore view's axis, so the scene sits above the dashboard
const PROLOGUE_PORTRAIT_YAW = 6 * Math.PI / 180; // explore on a portrait screen: the first view turns this far right
const PROLOGUE_HULL_R = 150; // M: in the opening the craft is lit as if this far from the hole, in the hole's direction
// ship views: the lit cabin pulls the auto exposure down and leaves the scene outside dim, so the opening lifts the manual
// exposure by this much ( the opening's own dive eases it back to 1 )
const PROLOGUE_SHIP_EXPOSURE = 2;
const LABELS_KEY = 'ru.labels';
const FORECAST_BUDGET_MS = 1; // main-thread time per frame for the escape forecast ( a full one can take 10 ms )
// the science station's instruments ( team science-instruments ): loaded on the first approach to the station or the first sit
// there; a build without the module mounts a standby deck instead ( an empty glob, no import error )
const SCIENCE_DECK = import.meta.glob( './science/ScienceDeck.js' );
const NO_KEYS = { down: () => false, hit: () => false }; // the orbit game's input away from the seat ( the science station, on foot )
const HOLO_KEY = 'ru.holo'; // the holographic HUD ( key O ), on unless switched off
const readHolo = () => { try { return localStorage.getItem( HOLO_KEY ) !== '0'; } catch { return true; } };
const CENTRE_RATE = 1.6; // 1/s: how fast a pick eases the view onto the planet
const CENTRE_MAX = 14 * Math.PI / 180; // rad/s: the most a pick turns the craft or view, so a big turn is a slow, deliberate swing
const CENTRE_CANCEL_PX = 3; // look input past this ( px of drag ) hands the view back to the visitor
const _qa = new Quaternion(), _qb = new Quaternion();
const readLabels = () => { try { return localStorage.getItem( LABELS_KEY ) === '1'; } catch { return false; } };
const MOVE_KEYS = [ 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space' ];
const easeInOut = ( t ) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow( - 2 * t + 2, 3 ) / 2;
const lerpAngle = ( a, b, t ) => a + Math.atan2( Math.sin( b - a ), Math.cos( b - a ) ) * t;

// the snapshot data when the live merge fails ( the relay down, or its allowance spent ): never an uncaught error
async function homeData() {

	try {

		return await loadHome();

	} catch {

		const snap = await ( await fetch( './data/home.json' ) ).json();
		for ( const r of snap.repos ) r.kind = r.fork ? 'fork' : 'planet';
		return { account: snap.account, repos: snap.repos, specials: [ MILLER_REPO ], built: snap.built, live: false };

	}

}

async function galaxyData() {

	try {

		return await loadGalaxy( { site: EMBED } ); // embedded, the full galaxy is the site's own /graph.json

	} catch {

		return indexGraph( await ( await fetch( './data/graph.json' ) ).json() );

	}

}

const _tmp = new Vector3(), _tmp2 = new Vector3(), _tmp3 = new Vector3(), _tmp4 = new Vector3();
const _prologueTilt = new Quaternion().setFromAxisAngle( new Vector3( 1, 0, 0 ), - PROLOGUE_COCKPIT_PITCH );

// Ramnets Universe: engine, camera, input, sky, post chain and the interface. One frame is recorded like
// Tidewater's: beginFrame (internal size, TAA jitter, camera uniforms), the scene (the Kerr tracer, the craft),
// the HUD composited into the HDR frame, the post chain into the canvas, endFrame, one submit.
export class App {

	constructor( container ) {

		this.container = container;
		this.adaptive = true;
		this.renderScale = 1;
		this.gpuMs = undefined; // smoothed GPU time of a frame (ms)
		this.fps = 0;
		this._lastScaleChange = 0;
		this._judgeAt = Infinity; // performance.now() from which the quality controller judges ( set 1 s after the reveal )
		this._ladder = [ { dpr: 1, scale: 1, cut: false } ];
		this._rung = 0;
		this._plungeFrom = null;
		this._prevCam = new Vector3();
		this._havePrevCam = false;
		this._gpuStart = 0;
		this._gpuPending = false;
		this._gpuWin = new Float32Array( GPU_WINDOW );
		this._gpuN = 0;
		this._sorted = new Float32Array( GPU_WINDOW );
		this._winStart = 0; // the current 2 s scale window
		this._winMeds = []; // the sample medians seen in it
		this._overRun = 0; // consecutive windows over target
		this._underSince = 0;
		this._lastMoveT = 0;
		this._prevSpeedC = 0;
		this._moving = false;
		this._sdt = 0; // smoothed simulation dt
		this._readD = NaN;
		this._readC = NaN;
		this._fwdA = [ 0, 0, 0 ];
		this._upA = [ 0, 0, 0 ];
		this._flightCtl = { forward: this._fwdA, up: this._upA, throttle: 0, afterburner: false };
		this.throttleLevel = loadThrottle();
		this.thrustCmd = { throttle: 0, afterburner: false, level: this.throttleLevel, fine: false }; // _throttleFrame's, for the engine and the plume
		this.warpLevel = 1; // Selected forward drive level. Auto-warp ( / ) advances orbital transfers separately.
		this.autoWarp = false;
		this.warp = 1; // the warp this frame runs at ( _warpFrame )
		this.timeWarp = this._timeWarpApi();
		this._pulseW = 0; this._pulseS = 0;
		this._shipS = { speedC: 0, radiusM: 0, rHorizon: 0, rPhoton: 0, rIsco: 0, thrust: 0, shipClock: 0, outsideClock: 0, warn: 'none', nearest: null, bearingDeg: 0, course: null, tide: null, fpm: null, cockpit: false };
		this._nearest = { name: '', dist: 0 };
		this._fpm = { x: 0, y: 0 };
		this._onGpuDone = () => {

			this._gpuPending = false;
			this._onGpuSample( performance.now() - this._gpuStart );

		};
		this._v = new Vector2();
		this.clockPaused = false; // the galaxy chart is open
		this.selected = - 1; // body index
		this.hoverId = - 1;
		this._hoverXY = null;
		this._hoverBusy = false;
		this._clickBusy = false;
		this._down = null;
		this._fly = null; // { index, t, from: { pos, yaw, pitch } }
		this._thrust = 0;
		this._prevShipPos = new Vector3();
		this._shipVel = new Vector3();
		this._hasPrevShip = false;
		this._lostShown = false;
		this.tags = [];
		this.labels = readLabels(); // planet labels ( key L ), kept in localStorage 'ru.labels'
		this.holoOn = readHolo();
		this.holoShown = false; // the HUD is on screen this frame
		this.projects = new Map(); // the site's curated project info ( ramnet:info ), by repo name
		this._rings = []; // the lensed planet images of this frame ( TagPass, before the label declutter )
		this._centre = null; // { index, aligned }: the view turning onto ( then following ) a picked planet
		this._cardName = null; // the holo card's planet
		this._touchPop = - 1; // touch: the planet whose popup the first tap opened
		this._ckScreen = false; // the pointer is on a cockpit screen
		this.cockpit = null;
		this.marsVoice = null;
		this.course = null; // name of the laid-in course
		this.courseSystem = null; // the destination system of a galaxy course ( setCourseSystem ), a login
		this.courseRoute = null; // its wormhole route, [ here, hop, ..., destination ]; [ here, destination ] when courseDirect
		this.courseDirect = false; // no wormhole route: the course is one direct jump
		this.courseLoading = false; // the route waits on the full galaxy graph
		this._courseAuto = false; // Jump chains through every hop of the route
		this._courseIdx = - 1;
		this._courseS = { name: '', bearingDeg: 0 };
		this.revealed = false;
		this._travel = null; // the wormhole jump in progress: { login, phase, t, ... }
		this.travelPhases = []; // the phases the last jump went through, in order
		this._fovBase = null;
		this._wormBlock = '';
		this._jumps = []; // Mars lines for the jumps made, kept across a feed refresh
		// the gravitational anomalies ( this system's wormholes, the galaxy's black holes ): the galaxy chart's tab, the WORLDS screen's
		// ANOMALIES tab and the holo chart table read them here. See anomaliesList
		this.anomalies = { list: () => this.anomaliesList(), jump: ( login ) => this.anomalyJump( login ), target: ( name ) => this.anomalyTarget( name ), canJump: ( login ) => this.canJump( login ) };
		this.xr = new XRManager( this ); // VR ( src/xr ): always there, headset or not

	}

	async init() {

		const qs = new URLSearchParams( location.search );
		const dataLoading = Promise.all( [ homeData(), galaxyData() ] ); // network, overlaps the GPU setup below
		const engine = this.engine = new Engine( this.container );
		await engine.init( await xrAdapterOptions() ); // XR compatible only with a headset and the WebXR/WebGPU binding
		// black-screen guard: the canvas stays hidden behind a dark loading state until the pipelines have compiled and a few
		// frames have been presented ( see _revealWhenReady ), so a first present before shader compile is never seen
		this._bootEl = this._bootCover( engine.canvas );
		// output resolution: device pixels (the internal render scale then trades them for speed)
		engine.setRenderScale( qs.has( 'dpr' ) ? Number( qs.get( 'dpr' ) ) || 1 : Math.min( window.devicePixelRatio || 1, 2 ) );

		const camera = this.camera = engine.camera;
		camera.fov = 60;
		camera.near = 0.05;
		camera.far = 5000;
		camera.updateProjectionMatrix();

		this.input = new Input( engine.canvas );
		this.input.onTouch = () => this.ui && this.ui.setTouch( true );
		this.fly = new FlyCamera( camera, engine.canvas, this.input );
		this.fly.setPose( new Vector3( 0, 6, 38 ), 0, Math.atan2( - 6, 38 ) ); // looking at the origin

		// the scene's internal-resolution targets (sized by the post chain every frame)
		// 'render' too: the craft is drawn into the same colour and velocity targets after the trace
		this.color = new Texture( { label: 'scene color', format: 'rgba16float', usage: [ 'sample', 'storage', 'render', 'copySrc' ] } );
		this.velocity = new Texture( { label: 'scene velocity', format: 'rgba16float', usage: [ 'sample', 'storage', 'render' ] } );
		this.depth = new Texture( { label: 'scene depth', format: 'depth32float', usage: [ 'sample', 'render', 'copySrc' ] } );

		this.starfield = new Starfield( { seed: qs.has( 'seed' ) ? Number( qs.get( 'seed' ) ) : 0, size: 2048 } );
		this.starfield.bake();
		this.blackbody = new Blackbody(); // for the real tracer's disk
		this.trace = new Trace( { starfield: this.starfield, blackbody: this.blackbody, color: this.color, velocity: this.velocity, depth: this.depth } );
		const [ home, galaxy ] = await dataLoading;
		this.home = home;
		this.timeM = 0;
		this.world = new World( { trace: this.trace, starfield: this.starfield, home, galaxy, realScale: qs.get( 'scale' ) === 'real' } );
		this.post = new SpacePost( { camera, color: this.color, depth: this.depth, velocity: this.velocity } );
		this.tagPass = new TagPass();
		this._installHud();
		this._buildUi( home, galaxy );
		this._watchPanels();
		this._installHolo();

		// the player's craft: spawns at ( 0, 4, 40 ) facing the hole; modes explore / chase / cockpit (C)
		this.ship = new Ship( { blackbody: this.blackbody, starfield: this.starfield } );
		this.ship.position.set( 0, 4, 40 );
		this.ship.lookAt( new Vector3( 0, 0, 0 ) );
		this.shipRenderer = new ShipRenderer( { engine, ship: this.ship, color: this.color, velocity: this.velocity, depth: this.depth } );
		this._installEnvProbe( qs );
		this.shipControl = new ShipControl( this.ship, this.input );
		// relativistic flight model: owns the craft's position in ship modes ( ShipControl keeps the steering )
		this.clocks = new EarthClock();
		this.flight = new ShipFlight( { startWorld: [ 0, 4, 40 ], timeRate: TIME_RATE } );
		this.gravity = qs.get( 'gravity' ) !== '0';
		// the orbit game: predicted orbit, target, maneuver node, autopilot transfer ( src/flight/orbit, its own worker )
		this.orbit = new OrbitGame( { flight: this.flight, timeRate: TIME_RATE } );
		this._autoSteer = new AutoSteer();
		this.shipCamera = new ShipCamera( camera, this.ship );
		// the ship flown: the Asterline, or ghzgod's Ranger by ?ship=ranger or the host's ramnet:ship ( src/ranger/shipChoice.js )
		this.shipChoice = new ShipChoice( this, { query: qs.get( 'ship' ), embed: EMBED } );
		await this.shipChoice.begin();
		// the first-person cockpit: its screens are drawn by src/cockpit/screens and uploaded when they repaint
		this.galaxy = galaxy;
		// built only on entering cockpit mode ( _ensureCockpit ): nothing of the cockpit is made or uploaded before it is needed
		this.mode = 'explore';
		this.setMode( qs.get( 'mode' ) || 'explore' ); // a first visit opens in the free-fly view; ?mode=cockpit or ?mode=chase starts aboard
		this._booted = true; // from here a view change carries the view over ( setMode )
		// the opening scene: every visit, unless ?prologue=0 or the system asks for reduced motion
		const reduce = !! ( window.matchMedia && window.matchMedia( '(prefers-reduced-motion: reduce)' ).matches );
		if ( qs.get( 'prologue' ) !== '0' && ! reduce ) this._enterPrologue();
		window.addEventListener( 'keydown', ( e ) => { if ( e.code === 'Escape' && this._prologue ) this.skipPrologue(); } );
		this._bindPointer( engine.canvas );
		this._initAudio();
		this.ui.setLabels( this.labels );
		if ( ! qs.has( 'ui' ) ) this.ui.setHidden( true ); // the interface starts hidden behind the Controls button ( ?ui=1 shows it )
		if ( EMBED ) {

			// embedded: the wheel scrolls the host page, the key legend starts hidden ( K shows it ), and the host page shows its
			// own card for the selection ( ui.css hides this one ). The music stays on: audio starts at the host's first
			// ramnet:resume after the reveal ( _autoAudio ), which follows its Engage click and lets the iframe play
			this.input.passWheel = true;
			this.ui.setKeys( false, false );
			this.ui.el.dataset.embed = '';

		}

		this._initQuality( qs );
		if ( qs.has( 'scale' ) && qs.get( 'scale' ) !== 'real' ) {

			this.adaptive = false;
			this.setRenderScale( Number( qs.get( 'scale' ) ) || 1 );

		}

		// the fps / gpu / scale text is a debug aid: ?debug=1
		if ( qs.get( 'debug' ) === '1' ) {

			const el = this.fpsEl = document.createElement( 'div' );
			el.style.cssText = 'position:fixed;left:8px;top:6px;z-index:50;font:12px/1 ui-monospace,Menlo,monospace;color:#8a8a8a;pointer-events:none';
			document.body.appendChild( el );

		}

		this.nav = new Nav( this ); // ghzgod's orbital navigation ( src/nav ): frames, the predicted path, holds, nodes, the ball and the map
		this.xrPanels = new XRPanels( this );
		await GPU.pipelinesReady();
		window.__app = this;
		window.__nav = this.nav;
		window.__flight = this.flight;
		window.__orbit = this.orbit;
		window.__resetFlight = () => this.onReturn();
		this.xr.init();
		engine.clock.reset();
		engine.start( ( dt ) => this._frame( dt ) );
		if ( EMBED ) this._bindHost();
		this._revealWhenReady();

	}

	// ------------------------------------------------------------------ interface

	// ---------------------------------------------------------------- hook points

	// the host page's messages, from the parent window on this origin only: ramnet:pause stops the frame loop, the sound and the music,
	// ramnet:resume starts them again, ramnet:select {repo} selects that planet of the home system ( selectByName posts ramnet:selected
	// to the host for a pick made here ), ramnet:travel {login} dives to that GitHub account's system and ramnet:home back home.
	// ramnet:graph {built} says the site's graph.json changed ( galaxy.refresh ); ramnet:galaxy {systems} is the host's own count
	// of it, shown at once while the site graph is still loading here ( or failed and is being retried ).
	// Every finished jump, from the host or from inside the view, posts ramnet:arrived ( _postArrived )
	_bindHost() {

		window.addEventListener( 'message', ( e ) => {

			if ( e.source !== window.parent || e.origin !== location.origin ) return;
			const d = e.data || {};
			if ( d.type === 'ramnet:pause' ) this.setPaused( true );
			else if ( d.type === 'ramnet:resume' ) {

				this.setPaused( false );
				// the first resume after the reveal is the visitor's Engage: the sound and the opening start then, not before
				if ( this.revealed && ! this._hostResumed ) { this._hostResumed = true; this._autoAudio(); this._startPrologue(); }

			}
			else if ( d.type === 'ramnet:skip' ) this.skipPrologue();
			else if ( d.type === 'ramnet:vr' && d.enter === true ) this.xr.hostEnter(); // the Engage click with VR on: at once, while its activation lasts
			// a station picked on the site: centred and carded in any view. One that arrives while paused is applied now and the view
			// turns onto it once the frames run again
			else if ( d.type === 'ramnet:select' && typeof d.repo === 'string' && this.world.login === HOME && ! this._prologue && ! this._travel ) this.selectByName( d.repo, true );
			else if ( d.type === 'ramnet:info' && Array.isArray( d.projects ) ) this.setProjects( d.projects );
			else if ( d.type === 'ramnet:travel' && typeof d.login === 'string' && GH_LOGIN.test( d.login ) ) this._hostTravel( d.login );
			else if ( d.type === 'ramnet:home' ) this._hostTravel( HOME );
			// the site's graph.json has a new build: merge it in place, after any jump or the opening
			else if ( d.type === 'ramnet:galaxy' && Number.isFinite( d.systems ) && d.systems > 0 ) {

				const g = this.galaxy;
				if ( g.setSiteCount ) g.setSiteCount( d.systems );
				else if ( d.systems > ( g.total || 0 ) ) g.total = d.systems; // no slice: the bundled graph stands in ( galaxyData )
				this._galaxyScreen();

			}
			else if ( d.type === 'ramnet:graph' ) this.galaxy.refresh( typeof d.built === 'string' ? d.built : null, { canApply: () => ! this._travel && ! this._prologue } ).catch( () => {} );

		} );

	}

	// a jump the host asked for: while another jump runs, the latest request waits and starts when that one ends ( _travelEnded ).
	// A request for the system already shown answers ramnet:arrived at once, so the host never waits on it
	_hostTravel( login ) {

		// during the opening's drift a request ends it at once: home is then already the answer
		if ( this._prologue && ! this._travel ) { this.skipPrologue(); if ( login === HOME ) return; }
		if ( this._travel ) { this._travelNext = login; return; }
		this._travelNext = null;
		if ( login.toLowerCase() === String( this.world.login ).toLowerCase() ) { this._postArrived(); return; }
		if ( ! this.travel( login ) ) this._postArrived();

	}

	// tells the host which system shows now: login is null for the home system. aborted marks a jump that failed and backed out
	_postArrived( aborted ) {

		if ( ! EMBED ) return;
		const login = this.world.login === HOME ? null : this.world.login;
		const msg = { type: 'ramnet:arrived', login };
		if ( aborted ) { msg.aborted = true; msg.error = this.travelError || null; }
		window.parent.postMessage( msg, location.origin );

	}

	// a jump finished ( done or aborted ): report it, then take the host's queued request, if any
	_travelEnded( aborted ) {

		if ( this._prologue ) this._endPrologue();
		this._postArrived( aborted );
		this._courseArrived( aborted );
		const next = this._travelNext;
		this._travelNext = null;
		if ( next ) this._hostTravel( next );

	}

	setPaused( on ) {

		if ( on === !! this.paused ) return;
		this.paused = on;
		this.loungeScreen?.setPaused( on ); // the frame loop stops: the film's link goes to standby by itself
		const a = this.audio, ctx = a && a.ctx;
		if ( on ) {

			if ( this.marsChat ) this.marsChat.interrupt(); // the host paused: Mars stops mid-word
			this.engine.stop();
			this._musicWas = !! ( a && ( a.musicPlaying || a.musicWanted ) ); // a SoundCloud widget still loading counts: it would start behind the pause
			if ( this._musicWas ) a.pauseMusic();
			if ( ctx && ctx.state === 'running' ) ctx.suspend().catch( () => {} );

		} else {

			if ( ctx && a.started && ctx.state === 'suspended' ) ctx.resume().catch( () => {} );
			if ( this._musicWas ) a.playMusic();
			if ( this._audioPending ) this._autoAudio();
			this.engine.clock.reset();
			this.engine.start( ( dt ) => this._frame( dt ) );

		}

	}

	// embedded: start the sound and the music without waiting for a press in the view. The host's Engage click gives the parent
	// page user activation and the iframe has allow="autoplay", so the browser usually lets it play. If it refuses, the context
	// stays suspended and the music stays wanted, and the first pointer or key press in the view starts both ( _initAudio ).
	// While the host has the view paused this waits for ramnet:resume
	_autoAudio() {

		if ( this.paused ) { this._audioPending = true; return; }
		this._audioPending = false;
		this._startAudio();

	}

	_startAudio() {

		const a = this.audio;
		a.start().catch( () => {} );
		a.setTrack( TRACKS[ this.ui.track ] || TRACKS.main );
		if ( this.ui.musicOn ) a.playMusic();

	}

	// audio: created at boot, the engine sounds start on the first pointer or key press ( browsers need a gesture ), fed every frame
	_initAudio() {

		const a = this.audio = new SpaceAudio();
		if ( this.marsVoice ) this.marsVoice.audio = a; // a cockpit opened at boot ( ?mode=cockpit ) is built before the audio
		this._audioS = { proximity: 0, thrust: 0, stress: 0, inside: false };
		a.mountMusic( this.ui.$.sndhost );
		a.onMusicError( () => this.ui.setMusicError( true ) );
		// a track the audio moved to by itself ( one ended or failed ) shows in the Sound menu too; never switched again from here
		a.onTrackChange( () => { const k = a.trackKey; if ( k && k !== this.ui.track ) this.ui.setTrack( k ); } );
		// music is on by default: try now ( browsers that allow autoplay start it at once ), the first gesture starts it otherwise.
		// Embedded it waits for the host's first ramnet:resume ( _autoAudio )
		if ( this.ui.musicOn && ! EMBED ) a.playMusic();
		const idle = window.requestIdleCallback || ( ( f ) => setTimeout( f, 1500 ) );
		idle( () => { try { a.prepare(); } catch { /* no audio device: start() retries on the first gesture */ } } );
		const first = () => {

			window.removeEventListener( 'pointerdown', first, true );
			window.removeEventListener( 'keydown', first, true );
			if ( this.paused ) { this._audioPending = true; return; }
			this._audioPending = false;
			this._startAudio();

		};

		window.addEventListener( 'pointerdown', first, true );
		window.addEventListener( 'keydown', first, true );

	}

	_audioFrame( dt, shipMode ) {

		const a = this.audio;
		if ( ! a || ! a.started ) return;
		const f = this.flight, st = this._audioS, t = f.tide;
		const r = shipMode ? f.radiusM : this.camera.position.length();
		st.proximity = Math.min( 1, Math.max( 0, 1 - ( r - Math.max( f.rHorizon, f.rSurface ) ) / 30 ) );
		// S, reverse thrust, is thrust too ( W without Shift reads 0.55 on the plume )
		st.thrust = ! shipMode || ( this.cockpit && this.cockpit.walking ) || this.atScience || this.atHolo ? 0 : ( this.input.down( 'ShiftLeft' ) || this.input.down( 'ShiftRight' ) ) ? 1 : Math.min( 1, Math.max( 0, this.ship.throttle, this.thrustCmd.throttle < 0 ? 0.15 - 0.4 * this.thrustCmd.throttle : 0 ) );
		st.stress = shipMode && t ? Math.min( 1, Math.max( 0, t.tideGPerM / 1e-4 ) ) : 0;
		st.inside = shipMode && !! t && t.phase !== 'outside';
		a.update( st );

	}

	// the Sound button: ambience and music together
	_onSound( on ) {

		this.audio.setMuted( ! on );

	}

	_onMusic( on ) {

		if ( on ) this.audio.playMusic(); else this.audio.pauseMusic();

	}

	_onTrack( key ) {

		this.audio.setTrack( TRACKS[ key ] || TRACKS.main );

	}

	_onVolume( v ) {

		this.audio.setVolume( v );
		this.audio.setMusicVolume( v );

	}

	// the tide: the flight model's readouts drive the hull's vertex uniforms. At the first stretching frame the view goes to
	// chase ( the cockpit would sit inside the stretching hull ), the throttle is cut and Mars speaks. Back outside, the intact ship.
	// explore mode: the free camera inside the photon sphere region ( or crossing it between two frames ) becomes the ship. The flight
	// model is placed at the camera with its velocity, the view switches to chase and the plunge, the tide, the lost screen and the
	// respawn run as in a ship mode; onReturn goes back to explore.
	_plungeCheck() {

		const p = this.camera.position;
		if ( this.mode !== 'explore' || this._travel || this._fly || this.flight.state !== 'flying' || ( this.nav && this.nav.map.active ) ) { this._havePrevCam = false; return; } // the map's camera is no plunge
		const a = this._prevCam, had = this._havePrevCam;
		let hit = p.length() < PLUNGE_R ? p : null;
		if ( ! hit && had ) {

			// the segment from last frame's position to this one against the sphere of radius PLUNGE_R
			const dx = p.x - a.x, dy = p.y - a.y, dz = p.z - a.z;
			const A = dx * dx + dy * dy + dz * dz, B = 2 * ( a.x * dx + a.y * dy + a.z * dz ), C = a.lengthSq() - PLUNGE_R * PLUNGE_R;
			const disc = B * B - 4 * A * C;
			if ( A > 1e-12 && disc >= 0 ) {

				const t = ( - B - Math.sqrt( disc ) ) / ( 2 * A );
				if ( t >= 0 && t <= 1 ) hit = _tmp.set( a.x + dx * t, a.y + dy * t, a.z + dz * t );

			}

		}

		a.copy( p );
		this._havePrevCam = true;
		if ( ! hit ) return;
		const v = this.fly.velocity, speed = v.length();
		const dir = speed > 1e-3 ? [ v.x / speed, v.y / speed, v.z / speed ] : [ - hit.x, - hit.y, - hit.z ];
		this.flight.setPose( { world: [ hit.x, hit.y, hit.z ], beta: Math.min( PLUNGE_BETA_MAX, speed / TIME_RATE ), dir, observer: 'zamo' } );
		this.ship.quaternion.copy( this.camera.quaternion );
		this.ship.position.copy( hit );
		this._plungeFrom = 'explore';
		this._havePrevCam = false;
		this._lostShown = false;
		this._stretchSeen = false;
		this.setMode( 'chase' );
		this._plungeFrom = 'explore'; // setMode clears it for a manual switch; the handoff is not one

	}

	_tideFrame() {

		const t = this.flight.tide;
		if ( ! t ) return;
		const live = t.phase !== 'outside';
		if ( live || this._tideLive ) setTideUniforms( t );
		this._tideLive = live;
		if ( t.phase === 'stretching' && ! this._stretchSeen ) {

			this._stretchSeen = true;
			this._modeBeforeStretch = this._plungeFrom || this.mode;
			if ( this.mode !== 'chase' ) this.setMode( 'chase' );
			this.ship.throttle = 0;
			if ( this.cockpit ) this.cockpit.screens.mars.say( 'Horizon crossed. It is gentle here. It will not stay gentle.', 'warn' );

		}

	}

	// ---------------------------------------------------------------- loading cover and the first present

	_bootCover( canvas ) {

		canvas.style.opacity = '0';
		const el = document.createElement( 'div' );
		el.setAttribute( 'role', 'status' );
		el.style.cssText = "position:fixed;inset:0;z-index:5;background:#050607;color:#8f8d86;font:400 13px/1 'Barlow',sans-serif;display:flex;align-items:center;justify-content:center;transition:opacity .4s ease;pointer-events:none";
		el.textContent = 'Starting the engines';
		this.container.appendChild( el );
		return el;

	}

	// a first present can come before the shader compile finishes: reveal only after the pipelines are ready, a few frames
	// have been presented and the GPU has finished them. Later frames are never held.
	async _revealWhenReady() {

		const t0 = performance.now();
		const canvas = this.engine.canvas;
		try {

			await GPU.pipelinesReady();
			const f0 = this.engine.frame;
			while ( this.engine.frame < f0 + REVEAL_FRAMES && performance.now() - t0 < REVEAL_MAX_MS ) await new Promise( ( r ) => setTimeout( r, 16 ) );
			await GPU.pipelinesReady(); // pipelines the first frames created lazily
			await GPU.queue.onSubmittedWorkDone();

		} catch { /* reveal anyway: a black screen is worse than a late shader */ }

		canvas.style.transition = 'opacity .4s ease';
		canvas.style.opacity = '1';
		const el = this._bootEl;
		if ( el ) { el.style.opacity = '0'; setTimeout( () => el.remove(), 450 ); }
		this.revealed = true;
		if ( EMBED ) {

			window.parent.postMessage( { type: 'ramnet:ready' }, location.origin );
			if ( ! this._prologue ) this._postPrologue( 'done', true ); // no opening this visit: the host need not wait for one

		}

		this._startPrologue();

		this._judgeAt = performance.now() + JUDGE_DELAY_MS;

	}

	// ---------------------------------------------------------------- cockpit screens

	// the cockpit, built once on first need: geometry, materials, screen canvases and their data. No feed yet.
	_ensureCockpit() {

		if ( this.cockpit ) return this.cockpit;
		// each ship has its own cockpit; both show the same screen painters ( _screens ), so what is set up on them below is set up once
		const first = ! this._screens;
		if ( this.shipChoice.current === 'ranger' ) {

			this.cockpit = this.shipChoice.makeCockpit( this._screens );
			this.shipCamera.cockpit = this.cockpit;
			this.post.addCockpitScreens( this.cockpit );
			this.cockpit.setActive( this.mode === 'cockpit' );
			// TARS is aboard the Ranger too: his walk once his model is in ( without it he is not aboard ) and a click on him, as on the Asterline
			const c = this.cockpit;
			c.tarsReady.then( ( ok ) => { if ( ok ) this._marsWalkSetup( c ); } );
			this.cockpit.onMarsClick = () => { if ( this.mode === 'cockpit' ) this.marsVoice.click(); };

		} else this._asterlineCockpit();
		if ( ! this.cockpit.music ) this.cockpit.music = new MusicHolo( this, this.cockpit ); // the music bar over the flight screen
		if ( ! this.cockpit.viewerList && this.cockpit.viewer.tabs ) this.cockpit.viewerList = new ViewerHolo( this, this.cockpit ); // the main viewer list over the galaxy screen ( the Asterline's )
		if ( ! first ) return this.cockpit;
		this._screens = this.cockpit.screens;
		// Mars' voice: created with the cockpit, its model fetched only on the first cockpit entry or the first click on Mars
		this.marsVoice = new MarsVoice( this.audio );
		this.marsVoice.attach( this.cockpit.screens.mars );
		// embedded, the site opens in the cockpit on every visit: the model ( about 90 MB ) loads only on a click on Mars, and until then
		// his lines stay text
		this.cockpit.screens.mars.onSay = ( text ) => { if ( this.mode === 'cockpit' && ( ! EMBED || this.marsVoice.state !== 'idle' ) ) this.marsVoice.say( text ); };
		this._installMarsChat();
		this.cockpit.screens.worlds.setWorlds( this._cockpitWorlds(), this.world.login );
		this._galaxyScreen();
		this.galaxy.onChange( () => this._galaxyScreen() );
		return this.cockpit;

	}

	// the Asterline's cockpit and what only it has: the crew stations, Mars on his feet, the cabin's lights, the holo table, the
	// holo browser and the main viewer
	_asterlineCockpit() {

		this.cockpit = new Cockpit( { ship: this.ship, camera: this.camera, screens: this._screens } );
		this.shipCamera.cockpit = this.cockpit;
		this.cockpit.crew.setApp( this ); // the crew stations' screens read the app ( src/cockpit/Stations.js )
		this._marsWalkSetup();
		this.post.addCockpitScreens( this.cockpit ); // the screens again at output resolution, after the upscale: crisp lettering
		// the cabin's practical lights: fewer per pixel and diffuse only on a touch device; ?lights=N sets the budget
		const phone = !! ( window.matchMedia && window.matchMedia( '(pointer: coarse)' ).matches );
		const lq = new URLSearchParams( location.search ).get( 'lights' );
		this.cabinLights = new CabinLights( { max: lq !== null ? Number( lq ) || 0 : phone ? PHONE_MAX : CABIN_LIGHTS_MAX, phone } );
		this.cockpit.setActive( this.mode === 'cockpit' );
		this._holoTableInit();
		this.holoBrowser = new HoloBrowser( this ); // the port desk's browser hologram ( its canvases drawn by the hologram overlay )
		this.loungeScreen = new LoungeScreen( this ); // the crew lounge's film screen: YouTube through the relay
		for ( const k of Object.keys( this.cockpit.meshes ).filter( ( k ) => k.startsWith( 'tv_' ) ) ) this.post.screens.add( { mesh: this.cockpit.meshes[ k ], quad: this.cockpit.quads[ k ], texture: this.cockpit.tex[ k ] } ); // crisp, and no temporal smear on a film
		this.cockpit.viewer.setApp( this ); // the main viewer's picture, beams and tabs, drawn by the hologram overlay
		this.cockpit.onMarsClick = () => { if ( this.mode === 'cockpit' ) this.marsVoice.click(); };

	}

	// talking with Mars ( src/mars ): the text box and captions, M to open ( tap ) or push-to-talk ( hold ), the TALK button on his
	// screen. Nothing is fetched here: the models load on the first question. Only in the cockpit, never during the opening or a pause
	_installMarsChat() {

		const box = new ChatBox( this.ui.el || document.body, {
			onSend: ( t ) => this.marsChat.send( t ),
			onPtt: ( on ) => this.marsChat.ptt( on ),
			onOpen: () => { this.input.keys.clear(); if ( document.pointerLockElement ) document.exitPointerLock(); },
			onClose: () => { if ( this.cockpit ) this.cockpit.screens.mars.setTalking( false ); },
		} );
		const chat = this.marsChat = new MarsChat( this, box, {
			home: HOME, screen: this.cockpit.screens.mars, voice: this.marsVoice,
			canTalk: () => this.mode === 'cockpit' && ! this._prologue && ! this.paused,
			isMuted: () => ! this.audio || this.audio.muted,
			onAction: ( a ) => this._marsAction( a ),
			variant: new URLSearchParams( location.search ).get( 'marsllm' ) || undefined, // ?marsllm=smol-wasm forces the CPU ( src/mars/models.js ), for testing
		} );
		const typing = ( e ) => { const t = e.target; return t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ); };
		const talkKeys = new Set();
		this.marsTalkKey = ( key, down ) => {

			const held = talkKeys.size > 0;
			if ( down ) talkKeys.add( key ); else talkKeys.delete( key );
			if ( held !== ( talkKeys.size > 0 ) ) chat.key( ! held );

		};
		window.addEventListener( 'keydown', ( e ) => { if ( e.code === 'KeyM' && ! e.repeat && ! typing( e ) && ! e.ctrlKey && ! e.metaKey && ! e.altKey ) this.marsTalkKey( 'M', true ); } );
		window.addEventListener( 'keyup', ( e ) => { if ( e.code === 'KeyM' ) this.marsTalkKey( 'M', false ); } );

	}

	// Mars on his feet ( src/mars/MarsBody.js ): docked and still under automation ( the suites' screenshots ) unless ?mars=roam;
	// ?mars=dock keeps him docked anywhere. His footfalls and servos go through the space audio.
	_marsWalkSetup( c = this.cockpit ) {

		const m = c.mars;
		if ( ! m ) return;
		const q = new URLSearchParams( location.search ).get( 'mars' );
		m.pinned = q === 'dock' || ( navigator.webdriver && q !== 'roam' );
		const snd = this.marsSound = new MarsSound( null );
		m.onStep = ( type, pair, k, hip ) => { snd.audio = this.audio; snd.play( type, k, hip, c.walking ? c.feet : _MARS_EAR ); };

	}

	// P pages Mars: he comes over; again once he is by you, he follows; Shift+P sends him back to his dock
	_marsPage( shift ) {

		const m = this.cockpit.mars;
		if ( ! m || m.pinned ) return;
		if ( shift ) { m.command( 'dock' ); return; }
		const p = this.cockpit.walking ? this.cockpit.feet : null;
		const near = p && Math.hypot( m.x - p.x, m.z - p.z ) < 2.2 && ! m.moving;
		if ( m.mode === 'follow' ) m.command( 'stay' );
		else if ( near ) m.command( 'follow' );
		else if ( p ) m.command( 'come' );
		else m.command( 'dock' ); // seated: he comes back beside the helm

	}

	// what Mars may do when asked ( src/mars/actions.js ): false when it cannot be done now
	_marsAction( a ) {

		const o = this.orbit, ap = o && o.autopilot;
		switch ( a.type ) {

			case 'select': this.selectByName( a.name ); return this.selected >= 0 || this._cardName === a.name;
			case 'course': this.selectByName( a.name ); this.setCourse( a.name, true ); return this.course === a.name;
			case 'deselect': this.selectByName( null ); return true;
			case 'transfer': if ( ! o || ! o.active || ! o.target ) return false; if ( ! ( ap.active && ap.kind === 'transfer' ) ) o.action( { op: 'transfer' } ); return true;
			case 'stop': if ( ! ap || ! ap.active ) return false; ap.cancel( 'cancelled' ); return true;
			case 'hud': this.setHolo( a.on === null ? ! this.holoOn : a.on ); return true;
			case 'walk': {

				const m = this.cockpit && this.cockpit.mars;
				if ( ! m || m.pinned ) return false;
				// seated, "come here" means beside the helm: his dock
				if ( a.what === 'come' && ! this.cockpit.walking ) return m.command( 'dock' );
				if ( a.what === 'follow' && ! this.cockpit.walking ) return m.command( 'dock' );
				return m.command( a.what, a.spot );

			}
			default: return false;

		}

	}

	// the data feed polls only once the cockpit has been entered
	_startFeed() {

		if ( this._feed || ! this.cockpit ) return;
		const sc = this.cockpit.screens;
		this._feed = startFeed( { home: this.home, galaxy: this.galaxy, onUpdate: ( items ) => { sc.mars.setFeed( items ); for ( const j of this._jumps ) sc.mars.push( j ); }, onPoll: ( s ) => sc.mars.setLastPoll( s ) } );

	}

	_galaxyScreen() {

		if ( ! this.cockpit ) return;
		const galaxy = this.galaxy;
		const root = galaxy.accounts && galaxy.accounts.get( galaxy.root );
		const followed = root ? ( root.follows || [] ).filter( ( l ) => galaxy.accounts.has( l ) ).length : 0;
		this.cockpit.screens.galaxy.setGalaxy( { systems: galaxy.total || ( galaxy.accounts ? galaxy.accounts.size : 0 ), followed, loading: galaxy.full === false || !! galaxy.charting } );

	}

	// the current system's repos in the interface's own shape: the home snapshot, or the planets built from another account's graph entry
	_repoList() {

		if ( this.world.login === HOME || this.world.isPrologue ) return this.home.repos || [];
		return this.world.bodies.filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).map( ( b ) => {

			const r = b.repo;
			return { name: r.name, fork: !! r.fork, language: r.language || r.lang || '', description: r.description || r.d || '', pushed: null, url: r.url || ( r.full ? 'https://github.com/' + r.full : '' ), stars: r.stars || r.sg || 0, branches: r.branches || r.moons || [], branchCount: r.branchCount ?? null, homepage: r.homepage || '' };

		} );

	}

	_cockpitWorlds() {

		return this._repoList().map( ( r ) => {

			const i = this._bodyIndex( r.name );
			const b = i >= 0 ? this.world.bodies[ i ] : null;
			return { name: r.name, fork: !! r.fork, language: r.language || '', description: r.description || '', pushed: r.pushed || r.pushed_at || null, orbitM: b ? b.params.orbitRadius : 0, url: r.url || r.html_url || '' };

		} );

	}

	// what a screen's {action} asks for
	_cockpitAction( a ) {

		if ( ! a ) return;
		switch ( a.type ) {

			case 'select': this.selectByName( a.name ); break;
			case 'fly': this.setCourse( a.name ); break;
			case 'open': if ( /^https?:\/\//i.test( a.url || '' ) ) window.open( a.url, '_blank', 'noopener' ); break;
			case 'chart': this.ui.openChart(); break;
			case 'orbit': this.orbit.action( a ); break;
			case 'throttle': this.setThrottle( a.level ); break;
			case 'marsTalk': if ( this.marsChat ) this.marsChat.open(); break;
			case 'jump': this.anomalyJump( a.login ); break;
			case 'target': this.anomalyTarget( a.name ); break;
			case 'courseJump': this.courseJump(); break;
			case 'courseClear': this.setCourseSystem( null ); break;

		}

	}

	// lay in a course: the nav screen's course line, the HUD's heading cue, and Mars says so ( silent: no message )
	setCourse( name, silent ) {

		const i = name ? this._bodyIndex( name ) : - 1;
		this.course = i >= 0 ? name : null;
		this._courseIdx = i;
		if ( ! this.cockpit ) return;
		this.cockpit.screens.nav.setCourse( this.course );
		if ( this.course && ! silent ) this.cockpit.screens.mars.say( `Course laid in for ${ name }.` );

	}

	// tells the host page when a cockpit screen zoom starts ( on: true ) and when it starts back out or ends ( on: false ), so it can
	// hide its header text over the zoomed screen
	_zoomPost() {

		const ck = this.cockpit;
		const on = this.mode === 'cockpit' && ck.active && ck.zoomName !== null && ck.zoomDir > 0;
		if ( on === !! this._zoomOn ) return;
		this._zoomOn = on;
		if ( EMBED ) window.parent.postMessage( { type: 'ramnet:zoom', on }, location.origin );

	}

	// ------------------------------------------------------------------ the cartography table ( src/cockpit/HoloTable.js )

	// built with the cockpit: the table's hologram meshes join the cabin
	_holoTableInit() {

		if ( ! this.holoTable ) { this.holoTable = new HoloTable( this.ship ); this.post.addHoloTable( this.holoTable, this.shipRenderer ); } // drawn crisp at output resolution

	}

	// per cockpit frame: the hover follows the centre dot while walking under pointer lock, Q / E turn the map near the table,
	// then the hologram follows the system, the galaxy, the ship and the orbit game. An ENGAGE waits here until the orbit game has
	// the target, then flies the transfer ( as T does ), with the pilot wherever they stand
	_holoTableFrame( dt ) {

		const ht = this.holoTable, c = this.cockpit;
		if ( ! ht ) return;
		if ( c.walking && this.input.locked && ! c.xrRig ) ht.pointer = [ window.innerWidth / 2, window.innerHeight / 2, window.innerWidth, window.innerHeight ];
		const near = c.walking && ht.distance( c ) < 2;
		if ( near ) ht.turn( ( this.input.down( 'KeyE' ) ? 1 : 0 ) - ( this.input.down( 'KeyQ' ) ? 1 : 0 ), dt );
		ht.keyGrab = near && this.input.down( 'KeyZ' ); // Z held: the pointer's movement moves the hologram
		const en = this._holoEngage;
		if ( en ) {

			en.t += dt;
			const o = this.orbit, ap = o && o.autopilot;
			if ( o && o.active && o.target && o.target.name === en.name ) {

				if ( ! ( ap.active && ap.kind === 'transfer' ) ) o.action( { op: 'transfer' } );
				this._holoEngage = null;

			} else if ( en.t > 5 ) this._holoEngage = null;

		}

		ht.update( this, dt, c );

	}

	// walking under pointer lock: while a grab holds the hologram ( the mouse held on it, GRAB held, or G ), the mouse's movement
	// moves the hologram instead of turning the head. Returns the look that is left for the head
	_holoTableLook( l ) {

		const ht = this.holoTable, c = this.cockpit, inp = this.input;
		if ( ! ht || ! c || ! inp.locked ) return l;
		const mods = { shift: inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' ), alt: inp.down( 'AltLeft' ) || inp.down( 'AltRight' ) };
		return ht.lookGrab( c, l.x, l.y, mods, window.innerHeight ) ? { x: 0, y: 0 } : l;

	}

	// what a table button asks of the app ( HoloTable.press ): the orbit game's target, course, autopilot and time warp for the planet
	// picked on the table; a jump through the galaxy ( the same travel as the galaxy chart's ); the anomalies' own jump and target
	_holoTableAct( a ) {

		if ( ! a ) return;
		const o = this.orbit, ap = o && o.autopilot, tw = this.timeWarp, an = this.anomalies;
		switch ( a.type ) {

			case 'target': if ( a.name ) this.selectByName( a.name ); break;
			case 'plot': if ( a.name ) { this.selectByName( a.name ); this.setCourse( a.name ); } break;
			case 'engage':
				// the autopilot flies from anywhere aboard ( _orbitFrame ): the pilot stays where they stand. The transfer starts once the
				// orbit game has the planet as its target ( the selection reaches it next frame, _holoTableFrame ); again: cancel
				if ( ! a.name ) break;
				if ( ap && ap.active && ap.kind === 'transfer' && o.target && o.target.name === a.name ) { ap.cancel( 'cancelled' ); o.say( 'Autopilot off', 'warn', 4 ); this._holoEngage = null; break; }
				this.selectByName( a.name );
				this.setCourse( a.name, true );
				this._holoEngage = { name: a.name, t: 0 };
				break;
			case 'orbit': if ( o ) o.action( a ); break; // the table's flight-plan strip: NODE, BURN, DEL, the node's delta-v, a pick on the path
			case 'course': if ( typeof this.setCourseSystem === 'function' ) this.setCourseSystem( a.login || null ); break;
			case 'courseNext': if ( typeof this.courseJump === 'function' ) this.courseJump(); break;
			case 'autoWarp': if ( tw ) tw.setAuto( ! tw.auto ); break;
			case 'warp': if ( tw ) { const L = tw.levels, i = L.indexOf( tw.level ); tw.set( L[ ( i + 1 ) % L.length ] ); } break;
			case 'cancel':
				this._holoEngage = null;
				if ( ap && ap.active ) { ap.cancel( 'cancelled' ); if ( o.say ) o.say( 'Autopilot off', 'warn', 4 ); } else if ( this.course ) this.setCourse( null );
				else { this.holoTable.sel = - 1; this.selectByName( null ); }
				break;
			case 'jump': if ( a.login ) this.travel( a.login ); break;
			case 'anomJump': if ( an && typeof an.jump === 'function' && a.login ) an.jump( a.login ); break;
			case 'anomTarget': if ( an && typeof an.target === 'function' && a.name ) an.target( a.name ); break;

		}

	}

	// the table's pointer handlers, bound before the cockpit's: what lands on the table stops there ( stopImmediatePropagation ),
	// the rest goes on to the screens and the windshield. A click on a planet selects it the way a click on a screen's marker does
	_holoTableBind( canvas ) {

		const on = ( e ) => this.mode === 'cockpit' && this.cockpit && this.holoTable && this.cockpit.active && ! ( e.pointerType === 'touch' && ! e.isPrimary ) ? this.cockpit : null;
		const W = () => window.innerWidth, H = () => window.innerHeight;
		const stop = ( e ) => { e.stopImmediatePropagation(); };
		canvas.addEventListener( 'pointerdown', ( e ) => {

			const c = on( e );
			if ( ! c || ( e.button !== 0 && e.button !== 2 ) || c.zoomName ) return;
			if ( c.walking && ! this.input.locked && e.pointerType === 'mouse' && e.button === 0 ) return; // the cockpit's handler takes the mouse back first
			const [ x, y ] = this._pointerAt( c, e );
			if ( ! this.holoTable.pointerDown( c, x, y, W(), H(), ! this.input.locked, e.button ) ) return;
			try { canvas.setPointerCapture( e.pointerId ); } catch { /* a synthesized event has no active pointer */ }
			stop( e );

		} );
		canvas.addEventListener( 'pointermove', ( e ) => {

			const c = on( e );
			if ( ! c || c.down || c.zoomName ) return;
			const [ x, y ] = this._pointerAt( c, e );
			const ht = this.holoTable;
			if ( ! ht.pointerMove( c, x, y, W(), H(), { shift: e.shiftKey, alt: e.altKey } ) ) return;
			c.pointerLeave();
			this._hoverXY = null; this._ckScreen = true;
			const hit = ht.down || ht.keyGrab ? null : ht.pick( c, x, y, W(), H() );
			canvas.style.cursor = ht.holding() ? 'grabbing' : ht.down ? 'default' : hit && hit.kind !== 'table' ? 'pointer' : 'grab';
			stop( e );

		} );
		canvas.addEventListener( 'pointerup', ( e ) => {

			const c = on( e ), ht = this.holoTable;
			if ( ! c || ! ht.down ) return;
			const [ x, y ] = this._pointerAt( c, e );
			const r = ht.pointerUp( c, x, y, W(), H(), this.orbit ? this.orbit.view : null, this.world, this );
			if ( r.action ) this._holoTableAct( r.action );
			stop( e );

		} );
		canvas.addEventListener( 'wheel', ( e ) => {

			const c = on( e );
			if ( ! c || c.zoomName ) return;
			const [ x, y ] = this._pointerAt( c, e );
			if ( ! this.holoTable.wheel( c, x, y, e.deltaY * ( e.deltaMode === 1 ? 33 : 1 ), W(), H() ) ) return;
			e.preventDefault();
			stop( e );

		}, { passive: false } );
		canvas.addEventListener( 'dblclick', ( e ) => {

			const c = on( e );
			if ( ! c ) return;
			const [ x, y ] = this._pointerAt( c, e );
			const hit = this.holoTable.pick( c, x, y, W(), H() );
			if ( hit && hit.kind === 'table' ) this.holoTable.fit( this.orbit ? this.orbit.view : null, this.world );

		} );

	}

	// the screens' data ( src/cockpit/CockpitFeed.js ): flight, clocks, nav, worlds and galaxy, refreshed at 15 and 4 Hz
	_cockpitFeed( dt ) {

		( this._ckFeed || ( this._ckFeed = new CockpitFeed( this ) ) ).update( dt );
		this._anomalyFeed( dt );

	}

	_buildUi( home, galaxy ) {

		let root = document.getElementById( 'ui-root' );
		if ( ! root ) {

			root = document.createElement( 'div' );
			root.id = 'ui-root';
			root.style.cssText = 'position:fixed;inset:0;z-index:10;pointer-events:none';
			document.body.appendChild( root );

		}

		const ui = this.ui = new UI( { root, home, galaxy, input: this.input, callbacks: {
			onSelect: ( name ) => this.selectByName( name ),
			onFly: ( name ) => this.flyTo( name ),
			onSpin: ( a ) => this.setSpin( a ),
			onHiddenChange: ( h ) => { this.hud.hidden = h; },
			onGalaxyOpen: ( open ) => { this.clockPaused = open; },
			onTravel: ( login ) => this.travel( login ),
			onCourse: ( login ) => this.setCourseSystem( login ),
			onCourseJump: ( login ) => { if ( login && login !== this.courseSystem ) this.setCourseSystem( login, true ); return this.courseJump(); },
			galaxyState: () => this.galaxyState(),
			onView: ( mode ) => this.setMode( mode ),
			onHome: () => this.goHome(),
			onSkip: () => this.skipPrologue(),
			onHolo: ( on ) => this.setHolo( on ),
			onFreeLook: () => { this._freeToggle = true; }, // the Free look button: applied next frame with the same checks as I ( _freeLookFrame )
			onReturn: () => this.onReturn(),
			onReset: () => this.onReturn(), // R, confirmed: the same way back as from the lost screen, in the current view
			onSound: ( on ) => this._onSound( on ),
			onMusic: ( on ) => this._onMusic( on ),
			onTrack: ( key ) => this._onTrack( key ),
			onVolume: ( v ) => this._onVolume( v ),
			onThemeChange: () => {}, // the scene does not change with the theme
			onInteract: () => this._interact(),
		} } );
		if ( ui.chart && ui.chart.setAnomalies ) ui.chart.setAnomalies( this.anomalies );

	}

	// the HUD is drawn at output resolution and composited into the resolved HDR image, after TAA and its upscale
	// ( so it is not jittered or blurred by either ) and before bloom, grade and grain ( so it blooms and takes grain ).
	// SpacePost reads TemporalUpscale's `texture` / `output` for bloom and the final pass: while the HUD is on, those
	// two answer with the composited image.
	_installHud() {

		const engine = this.engine;
		this.hud = new HudLayer( { width: window.innerWidth, height: window.innerHeight, dpr: engine.renderScale, exposure: this.post.exposure } );
		engine.onResize.push( ( w, h ) => this.hud.resize( w, h, engine.renderScale ) );
		for ( const f of [ "400 13px 'Barlow'", "600 13px 'Barlow'", "400 11px 'Michroma'", "300 15px 'Martian Mono'" ] ) document.fonts?.load( f ).catch( () => {} );
		document.fonts?.ready.then( () => { this.hud._sig = null; } );

		const taau = this.post.taau;
		const proto = Object.getPrototypeOf( taau );
		const resolved = Object.getOwnPropertyDescriptor( proto, 'texture' ).get;
		const output = Object.getOwnPropertyDescriptor( proto, 'output' ).get;
		let comp = null;
		const render = taau.render.bind( taau );
		taau.render = () => {

			render();
			comp = null;
			const src = resolved.call( taau );
			const view = src.view();
			if ( this.hud.composite( GPU.getEncoder(), view ) !== view ) comp = this.hud.target.texture;

		};

		Object.defineProperty( taau, 'texture', { get: () => comp || resolved.call( taau ), configurable: true } );
		Object.defineProperty( taau, 'output', { get: () => ( taau.debugView > 0 ? output.call( taau ) : comp || resolved.call( taau ) ), configurable: true } );

	}

	// rects ( CSS px ) of the visible interface panels, refreshed when the layout changes ( resize, a panel shown or
	// hidden or resized, a mode change ), not every frame: tags keep clear of them
	_watchPanels() {

		this._rects = [];
		this._rectsDirty = true;
		const dirty = () => { this._rectsDirty = true; };
		const ro = new ResizeObserver( dirty );
		for ( const el of this.ui.el.querySelectorAll( '.panel, .spin, .topright, .mark, .hotkeys, .sheet, .views' ) ) ro.observe( el );
		new MutationObserver( dirty ).observe( this.ui.el, { attributes: true, subtree: true, attributeFilter: [ 'hidden', 'data-mode', 'class' ] } );
		window.addEventListener( 'resize', dirty );
		document.fonts?.ready.then( dirty );

	}

	_panelRects() {

		if ( this.ui.hidden ) return [];
		if ( this._rectsDirty ) {

			this._rectsDirty = false;
			this._rects = [];
			const W = window.innerWidth, H = window.innerHeight, phone = W < 640;
			let gl = 0, gr = W, sheetTop = H;
			for ( const el of this.ui.el.querySelectorAll( '.panel, .spin, .topright, .mark, .hotkeys, .sheet, .views' ) ) {

				const r = el.getBoundingClientRect();
				if ( r.width <= 0 || r.height <= 0 ) continue;
				this._rects.push( [ r.left - 4, r.top - 4, r.right + 4, r.bottom + 4 ] );
				// the side panels and the phone's sheet bound the free gap the optical centre moves to
				if ( phone ) { if ( el.matches( '.sheet' ) ) sheetTop = Math.min( sheetTop, r.top ); }
				else if ( el.matches( '.panel' ) && r.height > 0.25 * H ) { if ( r.left + r.width / 2 < W / 2 ) gl = Math.max( gl, r.right ); else gr = Math.min( gr, r.left ); }

			}

			const edge = phone ? 14 : 32;
			this._free = phone ? { l: edge, t: 56, r: W - edge, b: Math.max( 120, sheetTop - edge ) } : { l: gl + edge, t: 72, r: gr - edge, b: H - 72 };
			if ( this._free.r - this._free.l < 80 ) { this._free.l = edge; this._free.r = W - edge; }
			const fx = ( this._free.l + this._free.r ) / 2, fy = phone ? ( 0 + this._free.b ) / 2 : H / 2;
			this._lensTarget = [ 2 * ( phone ? W / 2 : fx ) / W - 1, 1 - 2 * fy / H ];

		}

		return this._rects;

	}

	// a planet or fork by repo name, else a wormhole of this system by the login it leads to ( a wormhole's name is that login )
	_bodyIndex( name ) {

		const bs = this.world.bodies;
		const i = bs.findIndex( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && b.repo.name === name );
		return i >= 0 || ! name ? i : bs.findIndex( ( b ) => b.kind === 'wormhole' && ! b.prologue && b.login === name );

	}

	_bodyName( b ) {

		return b.kind === 'moon' ? b.branch : b.kind === 'wormhole' ? b.login : b.kind === 'prologue' ? b.name : b.repo.name;

	}

	_bodySub( b ) {

		const r = b.params.orbitRadius;
		if ( b.kind === 'moon' ) return b.prologue ? 'moon' : 'branch';
		if ( b.kind === 'wormhole' ) return 'wormhole';
		if ( b.kind === 'prologue' ) return 'gas giant';
		return ( b.kind === 'fork' ? 'fork, ' : '' ) + 'r ' + r.toFixed( 1 ) + ' M';

	}

	// opts.centre: false keeps the view where it is ( the fly-to glide aims by itself )
	selectByName( name, fromHost, opts = {} ) {

		const i = name ? this._bodyIndex( name ) : - 1;
		const had = this.selected >= 0 || !! this._cardName;
		this.selected = i;
		this.world.focus( i );
		const worm = i >= 0 && this.world.bodies[ i ].kind === 'wormhole';
		const special = this.world.bodies[ i ]?.repo?.special;
		if ( EMBED && ! fromHost && special ) window.parent.postMessage( { type: 'ramnet:deselected' }, location.origin );
		if ( EMBED && ! fromHost && i >= 0 && ! worm && ! special && ! this.world.isPrologue ) {

			// the host lights its station: its own data for a project it lists, else a plain card from this repo's GitHub data. In
			// another account's system full ( owner/name ) and owner let it link the repo on GitHub
			const login = this.world.login;
			const br = this.world.bodies[ i ].repo || {};
			const r = login === HOME ? this.ui.byName.get( name ) || br : br;
			const card = { description: r.description || r.d || '', language: r.language || r.lang || '', fork: !! r.fork, branches: ( r.branches || r.moons || [] ).map( String ), branchCount: Number.isFinite( r.branchCount ) ? r.branchCount : null };
			const full = br.full || `${ login }/${ name }`;
			window.parent.postMessage( { type: 'ramnet:selected', repo: name, full, owner: full.split( '/' )[ 0 ], login: login === HOME ? null : login, card }, location.origin );

		}
		if ( i < 0 ) {

			this.ui.select( null );
			this._centre = null;
			// a project the site lists with no planet here ( a classified one ): its card alone
			if ( name && this.holoOn && this.world.login === HOME && this.projects.has( name ) ) { this._openCard( name, - 1, null ); return; }
			this._closeCard( had );
			return;

		}

		const r = this.world.bodies[ i ].params.orbitRadius, a = kerrParams.get( 'spin' );
		const phys = worm ? null : { orbitRadius: r, clockRate: circularClockRate( r, a ), orbitalSpeed: zamoOrbitalSpeed( r, a ) };
		this.ui.select( name, phys );
		if ( this.holoOn ) this._openCard( name, i, phys );
		if ( opts.centre !== false ) this._centreOn( i );

	}

	// ------------------------------------------------------------------ holographic HUD

	_installHolo() {

		this.holo = new HoloHud( {
			root: this.ui.root || document.getElementById( 'ui-root' ),
			onSelect: ( i ) => { this._touchPop = - 1; const b = this.world.bodies[ i ]; if ( b ) this.selectByName( this._bodyName( b ) ); },
			onClose: () => this.selectByName( null ),
			onNav: ( href ) => { if ( EMBED ) window.parent.postMessage( { type: 'ramnet:nav', href }, location.origin ); else location.hash = href; },
			onFly: ( name ) => this.flyTo( name ),
			onAuto: ( name, warp ) => this._navAuto( name, warp ),
			onJump: ( login ) => this.anomalyJump( login ),
		} );
		this.holo.setOn( this.holoOn );
		this.ui.setHolo( this.holoOn );
		// the lensed image of every visible planet, before the labels' declutter drops most of them: the HUD rings them all
		const tp = this.tagPass, dec = tp._declutter.bind( tp );
		tp._declutter = ( tags, ctx ) => {

			const out = this._rings;
			out.length = 0;
			for ( const t of tags ) { const b = ctx.bodies[ t.index ]; if ( b && ( b.kind === 'planet' || b.kind === 'fork' || ( b.kind === 'wormhole' && ! b.prologue ) ) ) out.push( t ); }
			return dec( tags, ctx );

		};

	}

	// the HUD on or off ( key O, the dock's HUD button ), kept in localStorage 'ru.holo'
	setHolo( on ) {

		this.holoOn = !! on;
		try { localStorage.setItem( HOLO_KEY, this.holoOn ? '1' : '0' ); } catch { /* private mode */ }
		this.holo.setOn( this.holoOn );
		this.ui.setHolo( this.holoOn );
		if ( ! this.holoOn ) { this._closeCard( false ); this._touchPop = - 1; } else if ( this.selected >= 0 ) this.selectByName( this._bodyName( this.world.bodies[ this.selected ] ), true, { centre: false } );

	}

	// the site's curated projects ( ramnet:info ): the home system's cards show them. An open card is rebuilt with the new data
	setProjects( list ) {

		this.projects.clear();
		for ( const p of list ) if ( p && typeof p.repo === 'string' ) this.projects.set( p.repo, p );
		if ( this._cardName && this.world.login === HOME ) this._openCard( this._cardName, this.selected, this._cardPhys );

	}

	_openCard( name, i, phys ) {

		const login = this.world.login, home = login === HOME && ! this.world.isPrologue;
		const b = i >= 0 ? this.world.bodies[ i ] : null;
		const br = ( b && b.repo ) || {};
		const p = home ? this.projects.get( name ) : null;
		const r = home ? this.ui.byName.get( name ) || br : br;
		const science = phys ? { r: phys.orbitRadius, v: phys.orbitalSpeed, clock: phys.clockRate } : null;
		const full = br.full || `${ login }/${ name }`;
		const strs = ( a ) => Array.isArray( a ) ? a.filter( ( x ) => typeof x === 'string' || typeof x === 'number' ).map( String ) : [];
		let info;
		if ( b && b.kind === 'wormhole' ) info = this._wormholeCard( b );
		else if ( br.special ) info = { name, kicker: 'Water world', desc: br.description, links: [], science };
		else if ( p ) {

			const cls = !! p.classified;
			info = { name: typeof p.name === 'string' && p.name ? p.name : name, kicker: cls ? 'Project / restricted' : 'Project', status: typeof p.status === 'string' ? p.status : '', sub: cls ? `${ HOME } / ${ '\u2588'.repeat( 8 ) }` : `${ full }${ r.language ? ' · ' + r.language : '' }`,
				color: p.color, classified: cls, desc: typeof p.desc === 'string' ? p.desc : '', stack: strs( p.stack ), branches: strs( p.branches ).length ? strs( p.branches ) : strs( r.branches ),
				links: Array.isArray( p.links ) ? p.links : [], science };

		} else {

			const lang = r.language || r.lang || '';
			const url = r.url || r.html_url || 'https://github.com/' + full;
			const fork = !! r.fork || ( b && b.kind === 'fork' );
			info = { name, kicker: fork ? 'Fork' : 'Repository', status: r.stars || r.sg ? `${ r.stars || r.sg } stars` : '', sub: [ full, lang ].filter( Boolean ).join( ' · ' ), desc: r.description || r.d || '',
				stack: [], branches: strs( r.branches || r.moons ), branchCount: Number.isFinite( r.branchCount ) ? r.branchCount : null, links: [ { label: 'Code on GitHub', href: url }, r.homepage ? { label: 'Live site', href: r.homepage } : null ].filter( Boolean ), science };

		}

		info.fly = this.mode === 'explore' && i >= 0;
		info.nav = b && ( b.kind === 'planet' || b.kind === 'fork' || b.kind === 'wormhole' ) && ! this.world.isPrologue ? { warp: !! this._warpApi() } : null;
		this._cardName = name;
		this._cardPhys = phys;
		this.holo.open( info );

	}

	// the card goes; the host hears ramnet:deselected when a selection was open ( post )
	_closeCard( post = true ) {

		const was = !! this._cardName;
		this._cardName = null;
		this._cardPhys = null;
		if ( this.holo ) this.holo.close();
		if ( EMBED && post && ( was || post === true ) && this.revealed ) window.parent.postMessage( { type: 'ramnet:deselected' }, location.origin );

	}

	// turn the view onto a planet: the explore camera turns in place, a ship view turns the craft ( it stays where it is )
	_centreOn( i ) {

		this._centre = { index: i, aligned: false };
		this._fly = null;

	}

	// cancelled by the visitor's own look or steering ( _frame ); otherwise it keeps the planet centred as it orbits
	_centreStep( dt, shipMode ) {

		const C = this._centre;
		const b = C && this.world.bodies[ C.index ];
		if ( ! b || this._travel || this._prologue ) { this._centre = null; return; }
		let k = 1 - Math.exp( - Math.min( dt, 0.1 ) * CENTRE_RATE );
		// the chase view: the craft's nose onto the planet ( the camera behind it would put the craft over it ); else the view's axis
		const chase = shipMode && this.mode === 'chase';
		const eye = chase ? this.ship.position : this.camera.position;
		const d = _tmp.copy( b.position ).sub( eye );
		const len = d.length();
		if ( len < 1e-6 ) return;
		d.multiplyScalar( 1 / len );
		// near the hole the planet's image is bent away from its true direction: aim at the image ( its lensed ring ), whose world
		// direction does not change as the view turns in place
		const g = ! chase && this._rings.find( ( t ) => t.index === C.index );
		if ( g ) {

			// the projection matrix carries the lens shift, so unproject gives the ray through that pixel as drawn
			_tmp3.set( ( g.x / window.innerWidth ) * 2 - 1, 1 - ( g.y / window.innerHeight ) * 2, 0.5 ).unproject( this.camera ).sub( this.camera.position ).normalize();
			if ( _tmp3.dot( d ) > 0.5 ) d.copy( _tmp3 );

		}
		const fwd = _tmp2.set( 0, 0, - 1 ).applyQuaternion( chase ? this.ship.quaternion : this.camera.quaternion );
		C.aligned = fwd.dot( d ) > Math.cos( 1.5 * Math.PI / 180 );
		// cap the turn rate: the eased share of the remaining angle, never more than CENTRE_MAX this frame
		const left = Math.acos( MathUtils.clamp( fwd.dot( d ), - 1, 1 ) );
		if ( left * k > CENTRE_MAX * Math.min( dt, 0.1 ) ) k = CENTRE_MAX * Math.min( dt, 0.1 ) / left;
		if ( ! shipMode ) {

			const yaw = Math.atan2( - d.x, - d.z ), pitch = Math.asin( MathUtils.clamp( d.y, - 1, 1 ) );
			this.fly.yaw = lerpAngle( this.fly.yaw, yaw, k );
			this.fly.pitch += ( MathUtils.clamp( pitch, - 1.55, 1.55 ) - this.fly.pitch ) * k;

		} else {

			// the turn that takes the view's axis onto the planet, a share of it this frame, applied to the craft in world axes
			_qa.setFromUnitVectors( fwd, d );
			_qb.set( 0, 0, 0, 1 ).slerp( _qa, k );
			this.ship.quaternion.premultiply( _qb ).normalize();

		}

	}

	// glide the explore camera to about 6 body radii from the body, on the side facing the hole, looking at it
	flyTo( name ) {

		const index = this._bodyIndex( name );
		if ( index < 0 ) return;
		if ( this.mode !== 'explore' ) this.setMode( 'explore' );
		const e = new Euler().setFromQuaternion( this.camera.quaternion, 'YXZ' );
		this._fly = { index, t: 0, t0: performance.now(), from: { pos: this.camera.position.clone(), yaw: this.fly.yaw, pitch: e.x } };
		this.fly.velocity.set( 0, 0, 0 );

	}

	_flyStep() {

		const f = this._fly;
		const b = this.world.bodies[ f.index ];
		if ( ! b ) { this._fly = null; return; }
		f.t = ( performance.now() - f.t0 ) / 1000; // wall clock: a slow frame must not stretch the glide
		const s = easeInOut( Math.min( 1, f.t / FLY_SECONDS ) );
		const sun = _tmp.copy( b.position ).negate().normalize();
		// Approach the close water world from outside its orbit so the camera stays above the horizon.
		if ( b.repo?.special ) sun.negate();
		const target = _tmp2.copy( b.position ).addScaledVector( sun, FLY_BODY_RADII * b.radius );
		const pos = this.camera.position.copy( f.from.pos ).lerp( target, s );
		const d = _tmp3.copy( b.position ).sub( pos );
		const len = d.length() || 1;
		const yaw = Math.atan2( - d.x, - d.z ), pitch = Math.asin( MathUtils.clamp( d.y / len, - 1, 1 ) );
		this.fly.velocity.set( 0, 0, 0 );
		this.fly.setPose( pos, lerpAngle( f.from.yaw, yaw, s ), f.from.pitch + ( pitch - f.from.pitch ) * s );

	}

	setSpin( a ) {

		this.world.setSpin( a ); // keeps the system's disk size; the disk's light follows the new ISCO
		this.ui.setSpinValue( a );

	}

	goHome() {

		return this.travel( HOME );

	}

	// The wormhole jump ( about 3.5 s, driven by the frame's dt ): the camera dives at the throat, fov narrowing and the throat
	// growing; at the midpoint the throat fills the screen, the system is swapped ( bodies, spin, sky ) and the camera pulls
	// back out at the new system's start pose, in the same view mode. travelPhases records dive, throat, emerge, done.
	// opts.prologue: the opening's own dive ( no jump logged, the opening ends with it ); opts.k0: the dive's starting speed as a
	// slope of its progress curve, so it carries on from the drift instead of starting from rest. Any other jump asked for
	// during the opening skips the opening first
	travel( login, opts = {} ) {

		if ( this._prologue && ! opts.prologue && ! this._travel ) this.skipPrologue();
		if ( this._travel || ! login || login === this.world.login ) return false;
		const T = this._travel = { login, phase: 'dive', t: 0, s: 0, mul: 1, dim: 1, ready: false, failed: null, body: null, from: null, q0: null, look: null, loading: false, prologue: !! opts.prologue, k0: opts.k0 || 0 };
		this.travelPhases = [ 'dive' ];
		this.ui.setTravelError( null );
		this._fly = null;
		this._lostShown = false;
		// the throat: the wormhole to that account, else the nearest one, else a point ahead
		const eye = this.mode === 'explore' ? this.camera.position : this.ship.position;
		let best = Infinity;
		for ( const b of this.world.bodies ) {

			if ( b.kind !== 'wormhole' ) continue;
			const d = b.login === login ? - 1 : b.position.distanceTo( eye );
			if ( d < best ) { best = d; T.body = b; }

		}

		if ( this.mode === 'explore' ) {

			const e = new Euler().setFromQuaternion( this.camera.quaternion, 'YXZ' );
			T.from = { pos: this.camera.position.clone(), yaw: this.fly.yaw, pitch: e.x };

		} else {

			T.from = { pos: this.ship.position.clone() };
			T.q0 = this.ship.quaternion.clone();
			T.look = this.ship.quaternion.clone();

		}

		if ( ! T.body ) T.ahead = new Vector3( 0, 0, - 1 ).applyQuaternion( this.mode === 'explore' ? this.camera.quaternion : this.ship.quaternion ).multiplyScalar( 40 ).add( T.from.pos );
		if ( this.world.hasSystem( login ) ) T.ready = true;
		else {

			T.loading = true;
			// a system outside the home slice: the full galaxy first, then the account itself if it is still unknown
			const full = this.galaxy.full ? Promise.resolve() : this.galaxy.ensureFull().catch( () => {} );
			full.then( () => {

				if ( this.world.hasSystem( login ) ) { T.ready = true; return null; }
				return loadUncharted( login ).then( ( sys ) => { registerSystem( this.world.galaxy, sys ); T.ready = true; } );

			} ).catch( ( e ) => { T.failed = e; } );

		}

		return true;

	}

	// where the dive has the camera at progress s ( 0 .. 1 ): the start pose lerped to just outside the throat, looking into it
	_travelPose( s ) {

		const T = this._travel;
		const b = T.body;
		const target = _tmp2;
		if ( b ) target.copy( b.position ).sub( T.from.pos ).normalize().multiplyScalar( - 1.1 * b.radius ).add( b.position );
		else target.copy( T.ahead );
		const look = b ? b.position : T.ahead;
		if ( this.mode === 'explore' ) {

			const pos = this.camera.position.copy( T.from.pos ).lerp( target, s );
			const d = _tmp3.copy( look ).sub( pos );
			const len = d.length() || 1;
			const yaw = Math.atan2( - d.x, - d.z ), pitch = Math.asin( MathUtils.clamp( d.y / len, - 1, 1 ) );
			this.fly.velocity.set( 0, 0, 0 );
			this.fly.setPose( pos, lerpAngle( T.from.yaw, yaw, s ), T.from.pitch + ( pitch - T.from.pitch ) * s );

		} else {

			const ship = this.ship;
			ship.position.copy( T.from.pos ).lerp( target, s );
			ship.lookAt( look );
			if ( T.prologue ) ship.quaternion.multiply( _prologueTilt ); // the opening's dive keeps its nose-down tilt: the throat stays in the windshield
			T.look.copy( ship.quaternion );
			ship.quaternion.copy( T.q0 ).slerp( T.look, s );
			this.flight.positionOut[ 0 ] = ship.position.x; this.flight.positionOut[ 1 ] = ship.position.y; this.flight.positionOut[ 2 ] = ship.position.z;

		}

	}

	// the new system's start pose: the booted one
	_startPose( scale ) {

		if ( this.mode === 'explore' ) {

			this.fly.velocity.set( 0, 0, 0 );
			this.fly.setPose( _tmp.set( 0, 6, 38 ).multiplyScalar( scale ), 0, Math.atan2( - 6, 38 ) );

		} else {

			this.ship.velocity.set( 0, 0, 0 );
			this.ship.position.set( 0, 4, 40 ).multiplyScalar( scale );
			this.ship.lookAt( _tmp.set( 0, 0, 0 ) );

		}

	}

	// midpoint: swap bodies, spin, sky and the interface that lists them
	_swapSystem( login, quiet ) {

		this.world.setSystem( login );
		if ( this.selected >= 0 || this._cardName ) this._closeCard();
		this.selected = - 1;
		this._centre = null;
		this._touchPop = - 1;
		this.hoverId = - 1;
		this.tags = [];
		this._fly = null;
		this.ui.setSystem( login, this._repoList() );
		this.ui.setSpinValue( kerrParams.get( 'spin' ) );
		this.ui.setHomeVisible( login !== HOME );
		this.setCourse( null, true );
		this.flight.respawn();
		this._hasPrevShip = false;
		this._tideLive = false;
		setTideUniforms();
		this.fly.setPose( new Vector3( 0, 6, 38 ), 0, Math.atan2( - 6, 38 ) );
		this._startPose( 0.5 );
		if ( quiet ) {

			// the opening's arrival: no jump to log, the screens just list the home system
			if ( this.cockpit ) { this.cockpit.screens.worlds.setWorlds( this._cockpitWorlds(), this.world.login ); this._galaxyScreen(); }
			return;

		}

		const jump = `jumped to ${ login }`;
		this._jumps.push( jump );
		if ( this._jumps.length > 20 ) this._jumps.shift();
		if ( this.cockpit ) {

			const sc = this.cockpit.screens;
			sc.worlds.setWorlds( this._cockpitWorlds(), this.world.login );
			this._galaxyScreen();
			sc.mars.say( `Arrived at ${ login }.` );
			sc.mars.push( jump );

		}

	}

	_travelFailed( T ) {

		const e = T.failed;
		const msg = e && e.code === 'rate_limited' ? rateLimitMessage( e ) : e && e.code === 'not_found' ? `${ T.login } is not on GitHub.` : `Could not reach ${ T.login }. Try again in a moment.`;
		this.ui.setTravelError( msg );
		if ( this.cockpit ) this.cockpit.screens.mars.say( msg, 'warn' );
		this._wormBlock = T.login;
		T.phase = 'abort';
		T.t = 0;
		T.s0 = T.s;
		T.d0 = T.dim;
		this.travelError = msg;

	}

	// advances the jump by dt and poses the camera; the fov scale and exposure dip it asks for are applied in _cameraFrame
	_travelStep( dt ) {

		const T = this._travel;
		if ( ! T ) return;
		const log = ( p ) => { T.phase = p; T.t = 0; this.travelPhases.push( p ); };
		if ( T.failed && T.phase !== 'abort' && T.phase !== 'emerge' ) this._travelFailed( T );
		T.t += dt;

		if ( T.phase === 'dive' ) {

			const u = Math.min( 1, T.t / TRAVEL_DIVE );
			// cubic Hermite from slope k0 to rest: plain easeInOut when k0 is 0
			T.s = T.k0 ? ( 3 - 2 * u ) * u * u + T.k0 * u * ( 1 - u ) * ( 1 - u ) : easeInOut( u );
			T.mul = 1 - ( 1 - TRAVEL_FOV ) * T.s;
			const k = Math.max( 0, ( T.t / TRAVEL_DIVE - 0.65 ) / 0.35 );
			T.dim = 1 - ( 1 - TRAVEL_DIM ) * Math.min( 1, k );
			this._travelPose( T.s );
			if ( T.t >= TRAVEL_DIVE && T.ready ) {

				log( 'throat' );
				T.mul = TRAVEL_FOV;
				T.dim = TRAVEL_DIM;
				this._swapSystem( T.login, T.prologue );

			}

		} else if ( T.phase === 'throat' ) {

			this._startPose( 0.5 );
			if ( T.t >= TRAVEL_THROAT ) log( 'emerge' );

		} else if ( T.phase === 'emerge' ) {

			const u = Math.min( 1, T.t / TRAVEL_EMERGE ), e = easeInOut( u );
			T.mul = TRAVEL_FOV + ( 1 - TRAVEL_FOV ) * e;
			T.dim = TRAVEL_DIM + ( 1 - TRAVEL_DIM ) * Math.min( 1, u / 0.4 );
			this._startPose( 0.5 + 0.5 * e );
			if ( u >= 1 ) {

				T.mul = 1; T.dim = 1;
				this.travelPhases.push( 'done' );
				this._travel = null;
				this._startPose( 1 );
				this._travelEnded( false );

			}

		} else if ( T.phase === 'abort' ) {

			const u = Math.min( 1, T.t / TRAVEL_ABORT );
			T.s = T.s0 * ( 1 - easeInOut( u ) );
			T.mul = 1 - ( 1 - TRAVEL_FOV ) * T.s;
			T.dim = 1 - ( 1 - T.d0 ) * ( 1 - u );
			this._travelPose( T.s );
			if ( u >= 1 ) {

				this.travelPhases.push( 'aborted' );
				this._travel = null;
				this._travelEnded( true );

			}

		}

	}

	// ship modes: flying within WORMHOLE_TRIGGER body radii of a wormhole takes it ( a refused jump blocks that wormhole until the craft backs away )
	_wormholeCheck() {

		if ( this._travel || this._prologue || this.flight.state === 'lost' ) { this._wormPrev = null; return; }
		// against the path since the last frame, not the point: under time warp a frame can carry the craft past a throat. The throats
		// orbit, so the test runs in each throat's own frame: the craft's path relative to it, from where both were last frame
		const p = this.ship.position;
		const prev = this._wormPrev && this._wormPrev.login === this.world.login && this._wormPrev.p.distanceTo( p ) < 1e4 ? this._wormPrev : null;
		const bodies = this.world.bodies;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			if ( b.kind !== 'wormhole' ) continue;
			const bp = prev && prev.b[ i ] && prev.b[ i ].login === b.login ? prev.b[ i ].p : b.position;
			const q = _tmp3.copy( prev ? prev.p : p ).sub( bp ), r = _tmp4.copy( p ).sub( b.position ); // the craft relative to the throat
			const seg = _tmp2.copy( r ).sub( q ), L2 = Math.max( seg.lengthSq(), 1e-12 );
			const k = Math.min( 1, Math.max( 0, - q.dot( seg ) / L2 ) );
			const d = _tmp.copy( q ).addScaledVector( seg, k ).length();
			if ( b.login === this._wormBlock ) { if ( d > 2.5 * b.radius ) this._wormBlock = ''; continue; }
			if ( d < WORMHOLE_TRIGGER * b.radius ) { this._wormPrev = null; this.travel( b.login ); return; }

		}

		const w = this._wormPrev || ( this._wormPrev = { login: '', p: new Vector3(), b: [] } );
		w.login = this.world.login; w.p.copy( p ); w.b.length = bodies.length;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			if ( b.kind !== 'wormhole' ) { w.b[ i ] = null; continue; }
			const e = w.b[ i ] || ( w.b[ i ] = { login: '', p: new Vector3() } );
			e.login = b.login; e.p.copy( b.position );

		}

	}

	// ------------------------------------------------------------------ the opening scene

	// the opening's body set and the first pose, before the first frame ( so home never flashes up first ). It waits, held
	// still, until _startPrologue: at the reveal, or embedded at the host's first ramnet:resume ( its Engage click )
	_enterPrologue() {

		this.world.setPrologue();
		const P = this.world.prologue;
		const c0 = new Vector3( ...P.camera ), worm = new Vector3( ...P.wormhole.position );
		const dir = _tmp.copy( worm ).sub( c0 );
		const dist = dir.length();
		dir.normalize();
		const end = worm.clone().addScaledVector( dir, - PROLOGUE_END_RADII * P.wormhole.radius );
		const drift = end.distanceTo( c0 );
		// the dive runs from the drift's end to 1.1 radii short of the throat ( _travelPose ); the drift ends at 2 L / T ( s = u^2 )
		const dive = Math.max( dist - drift - 1.1 * P.wormhole.radius, 1 );
		const k0 = Math.min( 2, ( 2 * drift / PROLOGUE_DRIFT ) * TRAVEL_DIVE / dive );
		// a portrait screen in explore sees only about 30 degrees across: turn the first view a little toward the wormhole, so the
		// giant's lit limb and the wormhole both stay in frame
		const look0 = new Vector3( ...P.look );
		if ( this.mode === 'explore' && window.innerWidth < 0.8 * window.innerHeight ) look0.sub( c0 ).applyAxisAngle( new Vector3( 0, 1, 0 ), - PROLOGUE_PORTRAIT_YAW ).add( c0 );
		this._prologue = { phase: 'wait', t: 0, c0, end, look0, worm, k0, skipped: false, pos: new Vector3(), look: new Vector3() };
		this.flight.setPose( { world: P.camera, observer: 'static' } );
		this._prologuePose( c0, this._prologue.look0 );
		this.ui.setSkip( true );

	}

	_startPrologue() {

		const P = this._prologue;
		if ( ! P || P.phase !== 'wait' || ! this.revealed || ( EMBED && ! this._hostResumed ) ) return;
		P.phase = 'drift';
		this._postPrologue( 'start' );

	}

	_prologueStep( dt ) {

		const P = this._prologue;
		if ( ! P || P.phase === 'dive' ) return;
		if ( P.phase === 'drift' ) P.t += dt;
		const u = Math.min( 1, P.t / PROLOGUE_DRIFT );
		P.pos.copy( P.c0 ).lerp( P.end, u * u );
		P.look.copy( P.look0 ).lerp( P.worm, easeInOut( u ) );
		this._prologuePose( P.pos, P.look );
		if ( u >= 1 ) {

			P.phase = 'dive';
			this.travel( HOME, { prologue: true, k0: P.k0 } );
			this._postPrologue( 'dive' );

		}

	}

	// the camera ( explore ) or the craft ( ship views ) at pos, looking at look
	_prologuePose( pos, look ) {

		if ( this.mode === 'explore' ) {

			const d = _tmp3.copy( look ).sub( pos );
			const len = d.length() || 1;
			this.fly.velocity.set( 0, 0, 0 );
			this.fly.setPose( pos, Math.atan2( - d.x, - d.z ), Math.asin( MathUtils.clamp( d.y / len, - 1, 1 ) ) );

		} else {

			const ship = this.ship;
			ship.velocity.set( 0, 0, 0 );
			ship.position.copy( pos );
			ship.lookAt( look );
			ship.quaternion.multiply( _prologueTilt );
			const o = this.flight.positionOut;
			o[ 0 ] = pos.x; o[ 1 ] = pos.y; o[ 2 ] = pos.z;

		}

	}

	get prologuePhase() {

		return this._prologue ? this._prologue.phase : null;

	}

	// Skip ( the button, Esc, ramnet:skip, or any jump asked for meanwhile ): straight to the home start pose, in any phase
	skipPrologue() {

		const P = this._prologue;
		if ( ! P ) return false;
		P.skipped = true;
		if ( this._travel ) { this._travel = null; this.travelPhases.push( 'skipped' ); }
		if ( this.world.isPrologue ) this._swapSystem( HOME, true );
		this._startPose( 1 );
		this._travelEnded( false );
		return true;

	}

	// the opening is over ( arrived home, or skipped ): _travelEnded calls this before its ramnet:arrived
	_endPrologue() {

		const P = this._prologue;
		this._prologue = null;
		this.ui.setSkip( false );
		this._postPrologue( 'done', P.skipped );

	}

	_postPrologue( phase, skipped ) {

		if ( ! EMBED ) return;
		const msg = { type: 'ramnet:prologue', phase };
		if ( skipped ) msg.skipped = true;
		window.parent.postMessage( msg, location.origin );

	}

	onReturn() {

		if ( this._travel && ! this._prologue ) return; // R during a jump: the jump finishes first
		if ( this._prologue ) this.skipPrologue(); // the opening ends: home, at the start pose
		if ( this.cockpit && this.cockpit.walking ) { this.cockpit.setWalking( false, 'helm' ); this.ui.setWalking( false ); this.ui.setScience( false ); }
		this._centre = null; // a centring turn or a fly-to glide in progress would pull the reset view away
		this._fly = null;
		this.flight.respawn();
		this.orbit.reset(); // maneuver nodes and the autopilot go with the old orbit
		this.ship.velocity.set( 0, 0, 0 );
		this.ship.position.set( 0, 4, 40 );
		this.ship.lookAt( new Vector3( 0, 0, 0 ) );
		const sc = this.shipControl; // nothing carries on after the reset: no spin, stick deflection or engine
		sc.omega.set( 0, 0, 0 ); sc.stick.set( 0, 0, 0 ); sc.rcs.set( 0, 0, 0 ); sc.accel.set( 0, 0, 0 ); sc.engine = 0;
		this._resetPose = true; // the next ship view keeps the reset heading instead of taking the camera's ( setMode )
		this._lostShown = false;
		this._hasPrevShip = false;
		const back = this._modeBeforeStretch || this._plungeFrom || this.mode;
		this._modeBeforeStretch = null;
		this._plungeFrom = null;
		this._stretchSeen = false;
		this._tideLive = false;
		setTideUniforms();
		this.setMode( back );
		if ( back === 'explore' ) {

			// the camera is still wherever the ship's view left it: the free camera starts again from its opening pose
			this.fly.velocity.set( 0, 0, 0 );
			this.fly.setPose( new Vector3( 0, 6, 38 ), 0, Math.atan2( - 6, 38 ) );
			this._havePrevCam = false;

		}

		this.ui.setMode( back === 'explore' ? 'explore' : 'ship' );

	}

	// ------------------------------------------------------------------ picking

	// body index under a CSS pixel ( -1: none ): the tracer writes the id of that internal pixel
	async pickAt( x, y ) {

		const s = this.post.traceSize( new Vector2() );
		this.trace.setCursor( x * s.x / window.innerWidth, y * s.y / window.innerHeight );
		const id = await this.trace.pick();
		return id === null || id === undefined ? - 1 : id;

	}

	// where a cockpit pointer event points: the centre dot while walking under pointer lock, else the cursor
	_pointerAt( c, e ) {

		return c.walking && this.input.locked ? [ window.innerWidth / 2, window.innerHeight / 2 ] : [ e.clientX, e.clientY ];

	}

	_bindPointer( canvas ) {

		this.xr.addEventListener( 'start', () => this.input.focusScene() );
		this._holoTableBind( canvas ); // first: a press, drag or wheel on the cartography table stops here

		// chase: a click on a planet's ring picks it, anywhere else takes the pointer for steering
		canvas.addEventListener( 'click', ( e ) => {

			if ( this.mode !== 'chase' || e.pointerType === 'touch' ) return;
			const i = this.holoShown ? this.holo.ringAt( e.clientX, e.clientY ) : - 1;
			if ( i >= 0 ) this._sceneTap( e.clientX, e.clientY, false );
			else if ( ! this.shipCamera.free.on ) this.input.requestLock(); // free look drags to orbit, with the cursor free

		} );
		// the cockpit owns the pointer in cockpit mode: drag looks around the cabin, a click works the screen under it, the wheel scrolls it.
		// A click that lands on no screen goes through the windshield to the planets
		const ck = () => this.mode === 'cockpit' && this.cockpit;
		canvas.addEventListener( 'pointerdown', ( e ) => {

			const c = ck();
			if ( ! c || ( e.pointerType === 'touch' && ! e.isPrimary ) ) return;
			if ( c.walking && ! this.input.locked && e.pointerType === 'mouse' ) { this.input.requestLock(); return; } // on foot a click first takes the mouse back
			if ( this._navDotClick( c, e ) ) return;
			try { canvas.setPointerCapture( e.pointerId ); } catch { /* a synthesized event has no active pointer */ }
			c.touch = e.pointerType === 'touch';
			const [ x, y ] = this._pointerAt( c, e );
			c.pointerDown( x, y, window.innerWidth, window.innerHeight, e.button );

		} );
		canvas.addEventListener( 'pointermove', ( e ) => {

			const c = ck();
			if ( ! c || ( e.pointerType === 'touch' && ! e.isPrimary ) ) return;
			const [ x, y ] = this._pointerAt( c, e );
			const cur = c.pointerMove( x, y, window.innerWidth, window.innerHeight ).cursor || '';
			this._ckScreen = cur === 'pointer' || !! c.down;
			this._ckCursor = cur;
			canvas.style.cursor = cur === 'grab' && this.hoverId >= 0 ? 'pointer' : cur;

		} );
		canvas.addEventListener( 'pointerup', ( e ) => {

			const c = ck();
			if ( ! c || ( e.pointerType === 'touch' && ! e.isPrimary ) ) return;
			if ( this._navDot ) { this._navDot = false; return; } // its press worked the card
			const [ x, y ] = this._pointerAt( c, e );
			this._cockpitResult( c.pointerUp( x, y, window.innerWidth, window.innerHeight, e.button ), x, y, e.pointerType === 'touch' );

		} );
		canvas.addEventListener( 'wheel', ( e ) => {

			if ( this.shipCamera.free.on ) { e.preventDefault(); return; } // free look zooms with the wheel: an embedding page must not scroll too ( Input.passWheel )
			const c = ck();
			// px: lines ( a Firefox mouse wheel ) and pages turned to css px, so the NAV zoom feels the same on a wheel and a trackpad
			const px = e.deltaY * ( e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1 );
			if ( c && c.wheel( e.clientX, e.clientY, e.deltaY, window.innerWidth, window.innerHeight, { px, pinch: e.ctrlKey } ) ) e.preventDefault();

		}, { passive: false } );
		window.addEventListener( 'keydown', ( e ) => {

			if ( e.code !== 'Escape' || this._prologue ) return;
			if ( this.nav && this.nav.map.active ) return; // the map's own Esc ( Nav.keys ) closes it and nothing else
			if ( ck() && ck().escape() ) return;
			if ( this.shipCamera.free.on ) { this._freeToggle = true; return; } // free look has first claim on Esc: it leaves free look and nothing else
			// Esc closes the holo card in any view ( the explore interface's own Esc clears the same selection )
			if ( this._cardName && ! ( this.ui.mode === 'explore' && this.ui.selected ) ) { this.selectByName( null ); return; }
			if ( this.xr?.active && ck() && ! ck().walking && this.ui.mode === 'ship' && ! e.defaultPrevented ) this.setWalking( true );

		} );
		canvas.addEventListener( 'pointerdown', ( e ) => { if ( e.button === 0 ) this._down = { x: e.clientX, y: e.clientY }; } );
		canvas.addEventListener( 'pointerup', ( e ) => {

			const d = this._down;
			this._down = null;
			if ( e.button !== 0 || ! d || this.mode === 'cockpit' ) return;
			if ( Math.hypot( e.clientX - d.x, e.clientY - d.y ) >= CLICK_SLOP ) return;
			const touch = e.pointerType === 'touch';
			if ( this.mode === 'explore' && this.ui.mode === 'explore' ) this._sceneTap( e.clientX, e.clientY, touch );
			else if ( this.mode === 'chase' && touch && this.ui.mode === 'ship' ) {

				// a double tap toggles free look ( the touch F; _freeLookFrame applies the same checks )
				const t = performance.now(), last = this._lastTap;
				this._lastTap = { t, x: e.clientX, y: e.clientY };
				if ( last && t - last.t < 350 && Math.hypot( e.clientX - last.x, e.clientY - last.y ) < 40 ) { this._freeToggle = true; this._lastTap = null; } else this._sceneTap( e.clientX, e.clientY, true );

			}

		} );
		canvas.addEventListener( 'pointermove', ( e ) => { this._hoverXY = e.buttons || e.pointerType === 'touch' ? null : [ e.clientX, e.clientY ]; } );
		canvas.addEventListener( 'pointerleave', () => { if ( this.cockpit ) this.cockpit.pointerLeave(); this._hoverXY = null; this.hoverId = - 1; this._pickHover = - 1; canvas.style.cursor = ''; } );

	}

	// what a cockpit click ( or E on foot ) gave: the App's action, a crew station's, or a pass through the windshield
	_cockpitResult( r, x, y, touch ) {

		if ( ! r ) return;
		if ( r.action ) this._cockpitAction( r.action );
		else if ( r.crew ) this.cockpit.crew.act( r.crew ); // a crew station's ( Stations.act: its own, or a real tab inside the click )
		else if ( r.empty ) this._sceneTap( x, y, touch );

	}

	// on foot: what the walk-up prompt names ( the thing at the centre dot ), or null. The one check for showing the prompt and for
	// using it by E or by a tap: on foot in the cockpit with the ship interface up ( not the galaxy chart or the lost screen over it ),
	// and not beside the chart table, where Q / E turn it
	_interactTarget() {

		const c = this.cockpit;
		if ( this.mode !== 'cockpit' || ! c || ! c.walking || this.ui.mode !== 'ship' || this.nav.map.active ) return null;
		if ( this.holoTable && this.holoTable.distance( c ) < 2 ) return null;
		const w = window.innerWidth, h = window.innerHeight;
		if ( c.xrRig && this.shipChoice.current === 'ranger' ) return this.xrControls.rangerGaze( 'interactTarget', w, h );
		return c.interactTarget( w, h );

	}

	// E or a tap on the prompt: uses what it names as a click at the centre dot would
	_interact( sit = false ) {

		const t = this._interactTarget();
		if ( ! t ) {

			const c = this.cockpit;
			if ( sit && c && ( c.canSit ? c.canSit() : besideHelm( c ) ) ) this.setWalking( false );
			return;

		}
		if ( t.loading ) return;
		const c = this.cockpit, W = window.innerWidth, H = window.innerHeight;
		const result = c.xrRig && this.shipChoice.current === 'ranger' ? this.xrControls.rangerGaze( 'interact', W, H ) : c.interact( W, H );
		this._cockpitResult( result, W / 2, H / 2, false );

	}

	// per walking frame: the prompt follows the target, and E uses it
	_interactFrame() {

		this.ui.setInteract( this.xrPanels?.cockpit ? this.xrPanels.readPrompt() : this._interactTarget() );
		if ( this.input.hit( 'KeyE' ) ) this._interact();

	}

	// a planet under a CSS pixel: its HUD ring, else ( explore ) the tracer's pick; a moon counts as its planet. -1: none
	async _planetAt( x, y ) {

		let i = this.holoShown ? this.holo.ringAt( x, y ) : - 1;
		if ( i < 0 && this.mode === 'explore' ) {

			this._clickBusy = true;
			try { i = await this.pickAt( x, y ); } finally { this._clickBusy = false; }
			const b = this.world.bodies[ i ];
			if ( b && b.kind === 'moon' ) i = b.parent;

		}

		const b = this.world.bodies[ i ];
		return b && ( b.kind === 'planet' || b.kind === 'fork' || b.kind === 'wormhole' ) && ! b.prologue ? i : - 1;

	}

	// a click or tap in the scene. Touch with the HUD up: the first tap on a planet shows its popup, a second tap ( or a tap on the
	// popup ) opens it; a tap on nothing closes the popup. A click on nothing clears the selection
	async _sceneTap( x, y, touch ) {

		if ( ! this.holoShown && this.mode !== 'explore' ) return;
		const i = await this._planetAt( x, y );
		if ( touch && this.holoShown ) {

			if ( i >= 0 && i !== this._touchPop && i !== this.selected ) { this._touchPop = i; return; }
			this._touchPop = - 1;
			if ( i < 0 ) return;

		}

		if ( i < 0 ) { if ( this.selected >= 0 || this._cardName ) this.selectByName( null ); return; }
		this.selectByName( this._bodyName( this.world.bodies[ i ] ) );
		if ( ! EMBED && ! this.holoOn && this.mode === 'explore' ) this.ui.revealForSelection();

	}

	// the planet under the pointer: its HUD ring at once ( every view ), the tracer's pick every few frames ( explore )
	_hoverStep() {

		const xy = this._hoverXY;
		let ring = xy && this.holoShown && ! this.input.locked && ! ( this.mode === 'cockpit' && this._ckScreen ) ? this.holo.ringAt( xy[ 0 ], xy[ 1 ] ) : - 1;
		// a small image near the shadow can drop out of the ring list for a frame: the hover holds a moment on the same spot
		const now = performance.now(), hh = this._ringHold;
		if ( ring >= 0 ) this._ringHold = { i: ring, t: now, x: xy[ 0 ], y: xy[ 1 ] };
		else if ( xy && hh && now - hh.t < 300 && Math.hypot( xy[ 0 ] - hh.x, xy[ 1 ] - hh.y ) < 4 ) ring = hh.i;
		const explore = this.mode === 'explore' && this.ui.mode === 'explore';
		this.hoverId = ring >= 0 ? ring : explore ? this._pickHover ?? - 1 : - 1;
		if ( xy && ! explore && this.mode === 'cockpit' && ! this._ckScreen ) this.engine.canvas.style.cursor = this.hoverId >= 0 ? 'pointer' : this._ckCursor || '';
		if ( xy && this.mode === 'chase' && ! this.input.locked ) this.engine.canvas.style.cursor = this.hoverId >= 0 ? 'pointer' : '';
		if ( ! xy || this._hoverBusy || this._clickBusy || ! explore ) { if ( ! explore ) this._pickHover = - 1; else if ( ring >= 0 ) this.engine.canvas.style.cursor = 'pointer'; return; }
		if ( this.engine.frame % HOVER_EVERY ) { if ( ring >= 0 ) this.engine.canvas.style.cursor = 'pointer'; return; }
		this._hoverBusy = true;
		this.pickAt( xy[ 0 ], xy[ 1 ] ).then( ( id ) => {

			this._hoverBusy = false;
			const hb = id >= 0 ? this.world.bodies[ id ] : null;
			this._pickHover = this._hoverXY ? ( hb && hb.kind === 'moon' ? hb.parent : id ) : - 1;
			const pb = this.world.bodies[ this._pickHover ];
			this.engine.canvas.style.cursor = this.hoverId >= 0 || ( pb && ! pb.prologue ) ? 'pointer' : '';

		} );

	}

	setRenderScale( v ) {

		this.renderScale = MathUtils.clamp( Math.round( v * 20 ) / 20, SCALE_MIN, SCALE_MAX );
		this.post.setScale( this.renderScale );

	}

	// The environment probe ( src/render/EnvProbe.js ): the tracer's sky around the camera, GGX prefiltered, for the hull's and
	// the cabin's reflections and diffuse fill. ?probe=0 turns it off ( the analytic sky ), ?probe=N sets the face size. A touch
	// device gets a 64 texel probe refreshed every 2 s, one face a frame; a desktop 128 texels every 0.5 s, two faces a frame.
	_installEnvProbe( qs ) {

		const q = qs.get( 'probe' );
		if ( q === '0' || q === 'off' ) return;
		const phone = !! ( window.matchMedia && window.matchMedia( '(pointer: coarse)' ).matches );
		const asked = Number( q );
		const size = asked >= 32 && asked <= 512 && ! ( asked & ( asked - 1 ) ) ? asked : phone ? 64 : 128;
		this.envProbe = new EnvProbe( { trace: this.trace, size, facesPerStep: phone ? 1 : 2, interval: phone ? 2 : 0.5 } );
		this._probeBase = this.envProbe.interval;
		this._probeAt = null; // absolute camera position last frame
		this._probeKey = '';
		this.envProbe.install();

	}

	// after the trace ( the capture reuses its camera, tetrad and bodies ): only while the craft is on screen. A jump refreshes
	// all at once: the camera moved in one frame by over a fifth of its distance to the centre, a new system or star, or back from
	// the free view.
	// A fast clock ( time warp ) refreshes more often, as the disk and the planets then move quickly.
	_envProbeFrame( dt, shipMode, warp ) {

		const p = this.envProbe;
		if ( ! p ) return;
		if ( ! shipMode ) { this._probeAt = null; return; }
		const { force, x, y, z, key } = this._probeForce();
		this._probeAt = [ x, y, z ];
		this._probeKey = key;
		p.interval = warp > 4 ? this._probeBase * 0.25 : this._probeBase;
		p.update( dt, force );

	}

	// whether the environment probe must refresh at once this frame ( the view jumped ), and the camera it is judged from
	_probeForce() {

		const c = FrameUniforms.fields.cameraPos.value, o = FrameUniforms.fields.origin.value;
		const x = c.x + o.x, y = c.y + o.y, z = c.z + o.z;
		const F = this.trace.params.fields, key = F.starMode.value + '|' + F.bodyCount.value + '|' + ( this.world.isPrologue ? 1 : 0 );
		let force = ! this._probeAt || key !== this._probeKey;
		if ( this._probeAt ) {

			const a = this._probeAt, r = Math.max( Math.hypot( a[ 0 ], a[ 1 ], a[ 2 ] ), 2 );
			if ( Math.hypot( x - a[ 0 ], y - a[ 1 ], z - a[ 2 ] ) > 0.2 * r ) force = true;

		}
		return { force, x, y, z, key };

	}

	get quality() {

		return { rung: this._rung, dpr: this.engine.renderScale, scale: this.renderScale, steps: this.trace.maxStepsRest };

	}

	_initQuality( qs ) {

		const pinned = qs.has( 'dpr' );
		const D = pinned ? Number( qs.get( 'dpr' ) ) || 1 : Math.min( window.devicePixelRatio || 1, 2 );
		this._ladder = buildLadder( D );
		const rung = 0;
		this._applyRung( rung );

	}

	_applyRung( i ) {

		const r = this._ladder[ i ];
		this._rung = i;
		if ( r.dpr !== this.engine.renderScale ) this.engine.setRenderScale( r.dpr );
		if ( r.scale !== this.renderScale ) this.setRenderScale( r.scale );
		this.trace.maxStepsRest = r.rest;
		this.trace.maxStepsMoving = r.moving;

	}

	// camera mode: 'explore' (free fly camera), 'chase', 'cockpit'
	setMode( mode ) {

		if ( this.nav ) this.nav.closeMap(); // first: closing puts the saved camera back, which must not overwrite the new mode's
		const prev = this.mode;
		this._freeFrom = null; // a view picked by hand ends free look ( ShipCamera.setMode ) and forgets the cockpit it came from
		if ( this.ui ) this.ui.setFreeLook( false );
		this.mode = mode;
		this._fly = null;
		const cam = this.camera;
		if ( mode === 'explore' ) {

			cam.fov = 60;
			cam.near = 0.01;
			cam.far = 5000;
			cam.updateProjectionMatrix();
			this.ship.setView( 'external' );
			if ( prev !== 'explore' ) {

				const e = new Euler().setFromQuaternion( cam.quaternion, 'YXZ' );
				this.fly.velocity.set( 0, 0, 0 );
				this.fly.setPose( cam.position, e.y, e.x, e.z ); // the roll too: an upside-down ship view stays upside down

			}

		} else {

			// into a ship view from another view: the craft turns so the view itself carries over ( ShipCamera.keepView ); a reset's heading
			// is kept instead, and a jump or the opening places the craft itself
			if ( this._booted && prev !== mode && ! this._resetPose && ! this._travel && ! this._prologue ) { this.shipCamera.keepView( mode ); this.shipControl.omega.set( 0, 0, 0 ); }
			this._resetPose = false;
			this.shipCamera.setMode( mode );

		}
		this.fly.enabled = mode === 'explore';
		this.shipRenderer.enabled = mode !== 'explore'; // the free camera has no ship: the craft is only drawn in chase and cockpit
		if ( mode === 'explore' ) this._plungeFrom = null; // leaving a ship view by hand cancels the way back
		this._havePrevCam = false;
		this.shipControl.mouseSteer = mode !== 'cockpit'; // the cockpit moves the pilot's head with the mouse
		if ( mode !== 'chase' && document.pointerLockElement ) document.exitPointerLock(); // only the chase view steers by a locked mouse: the cockpit drags to look
		if ( mode === 'cockpit' ) { this._ensureCockpit(); this._startFeed(); if ( ! EMBED ) this.marsVoice.enter(); }
		if ( this.cockpit ) this.cockpit.setActive( mode === 'cockpit' );
		if ( this.marsChat && mode !== 'cockpit' ) this.marsChat.close();
		this.input.consumeLook();
		if ( this.ui ) this.ui.setView( mode );
		if ( this.ui ) this.ui.setWalking( !! this.cockpit && this.cockpit.walking );
		if ( this.ui && ( this.ui.mode === 'explore' || this.ui.mode === 'ship' ) ) this.ui.setMode( mode === 'explore' ? 'explore' : 'ship' );

	}

	// Free look, the orbit camera outside the ship: I or the Free look button from the chase view or the cockpit, F or a double tap in the
	// chase view. The camera orbits the hull ( drag, wheel, pinch ) and the craft takes no steering or thrust; the same keys, the button
	// or Esc ease it back, to the cockpit when it came from there. ( F in the cockpit walks the cabin, F in explore flies to the selected
	// planet: UI ) Returns whether it is on.
	_freeLookFrame( uiMode ) {

		const sc = this.shipCamera, f = sc.free, inp = this.input;
		// opening the map leaves free look; a desk's keys ( the science station, a crew desk, the holo browser ) are its own
		const can = ! this.xr?.active && ( this.mode === 'chase' || this.mode === 'cockpit' && ! this.atScience && ! this.atCrew && ! this.atHolo ) && uiMode === 'ship' && ! this._travel && ! this._prologue && ! this.nav.map.active;
		const toggle = ( this.mode === 'chase' && inp.hit( 'KeyF' ) ) || inp.hit( 'KeyI' ) || this._freeToggle; // F, I, a double tap, the button or Esc
		this._freeToggle = false;
		if ( this.ui ) this.ui.setFreeLookAvailable( can ); // the button greys out where a press would be dropped ( a desk, the map )
		if ( f.on && ! can ) this.setFreeLook( false, false );
		else if ( can && toggle ) this.setFreeLook( ! f.on );
		if ( f.on ) { const l = inp.consumeLook(); sc.orbit( l.x, l.y, inp.consumeWheel(), inp.consumeDolly() ); }
		return f.on;

	}

	// into free look or out of it. From the cockpit the view becomes the chase view first, with the craft's heading kept ( no keepView
	// turn ), and leaving goes back to the seat the same way ( back false: it stays in the chase view, under the map or a jump )
	setFreeLook( on, back = true ) {

		const sc = this.shipCamera, inp = this.input;
		if ( on && this.xr?.active ) return;
		if ( on && ! sc.free.on ) {

			const from = this.mode;
			if ( from === 'cockpit' ) {

				if ( this.cockpit && this.cockpit.walking ) this.setWalking( false, 'helm' );
				this._resetPose = true;
				this.setMode( 'chase' );

			}

			this._freeFrom = from;
			sc.setFreeLook( true );
			// a turn under way stops at once and the stick centres: leaving free look later must not turn the ship
			this.shipControl.omega.set( 0, 0, 0 ); this.shipControl.stick.set( 0, 0, 0 );
			if ( document.pointerLockElement ) document.exitPointerLock(); // a drag orbits: the cursor stays free for the Free look button

		} else if ( ! on && sc.free.on ) {

			sc.setFreeLook( false );
			const seat = back && this._freeFrom === 'cockpit' && this.mode === 'chase';
			this._freeFrom = null;
			if ( seat ) { this._resetPose = true; this.setMode( 'cockpit' ); }

		}

		inp.consumeLook(); inp.consumeWheel();
		// the key that switched it is spent: back in the cockpit the same F must not also stand the pilot up later this frame
		inp.pressed.delete( 'KeyF' ); inp.pressed.delete( 'KeyI' );
		if ( this.ui ) this.ui.setFreeLook( sc.free.on, this._freeFrom );

	}

	// F in the cockpit: stand up and walk the cabin ( mouse look under pointer lock, a click uses what the centre dot is on ), or sit back down:
	// at the science station when standing beside it, else at the helm ( station: 'auto', 'helm' or 'science', Cockpit.setWalking )
	setWalking( on, station = 'auto' ) {

		const c = this.cockpit;
		if ( ! c || this.mode !== 'cockpit' ) return;
		const risingInRanger = on && ! c.walking && c.xrRig && this.shipChoice.current === 'ranger';
		c.setWalking( on, station );
		if ( risingInRanger ) c.walkYaw = 0; // stand facing the helm, independent of the desktop camera's last pan
		if ( c.walking && ! this.xr?.active ) this.input.requestLock(); else if ( document.pointerLockElement ) document.exitPointerLock();
		this.input.consumeLook();
		if ( this.ui ) { this.ui.setWalking( c.walking ); this.ui.setScience( this.atScience || this.atBrowser || this.atLounge, this.atBrowser ? 'browser' : this.atLounge ? 'lounge' : 'science' ); }
		if ( this.atScience ) this._ensureScience();

	}

	// seated at the science station: the pilot's flight controls are off ( keys, steering, throttle ); the autopilot keeps flying
	// seated at the holo browser's desk: the keys type there ( HoloBrowser ), the flight controls are off as at the science station
	// seated at any holo kit station ( Cockpit.addSeat: the holo browser's and the stations built on src/cockpit/holo ): no flight keys
	get atHolo() {

		const c = this.cockpit;
		return this.mode === 'cockpit' && !! c && c.active && ! c.walking && !! c.seatSpecs[ c.station ];

	}

	get atBrowser() {

		const c = this.cockpit;
		return this.mode === 'cockpit' && !! c && c.active && ! c.walking && c.station === 'browser';

	}

	// on the crew lounge's sofa ( LoungeScreen: its keys go to the film screen )
	get atLounge() {

		const c = this.cockpit;
		return this.mode === 'cockpit' && !! c && c.active && ! c.walking && /^lounge\d$/.test( c.station ) && !! c.seatSpecs[ c.station ];

	}

	get atScience() {

		const c = this.cockpit;
		return this.mode === 'cockpit' && !! c && c.active && ! c.walking && c.station === 'science';

	}

	// at a crew position ( src/cockpit/Stations.js ): like the science station, the flight controls are off there
	get atCrew() {

		const c = this.cockpit;
		return this.mode === 'cockpit' && !! c && c.active && ! c.walking && c.station.startsWith( 'crew:' );

	}

	// the science deck: built once, on the first approach to the station ( on foot, Cockpit.scienceNear ) or the first sit there, its
	// screens mounted on the station's quads and drawn again crisp after the upscale. ScienceDeck if the build has it, else the standby
	_ensureScience() {

		const c = this.cockpit;
		if ( ! c || this._sciLoading || c.science ) return;
		this._sciLoading = true;
		const load = SCIENCE_DECK[ './science/ScienceDeck.js' ];
		const mount = ( deck ) => {

			// the ship was changed while the deck loaded: it is the Asterline's, and is mounted when that cockpit is back ( shipChoice )
			if ( this.cockpit !== c ) { this._sciPending = () => mount( deck ); return; }
			this._sciPending = null;
			this.science = deck;
			// ScienceDeck projects its own holograms ( drawn by the hologram overlay ); the standby's screens are opaque ( drawn crisp after the upscale )
			if ( deck.mountOn ) deck.mountOn( this );
			else for ( const k of c.mountScience( deck ) ) this.post.screens.add( { mesh: c.meshes[ k ], quad: c.quads[ k ], texture: c.tex[ k ] } );
			deck.setActive( c.scienceNear );

		};
		( load ? load().then( ( m ) => new m.ScienceDeck( this ) ) : Promise.resolve( new ScienceStandby() ) )
			.catch( ( err ) => { console.error( 'science deck:', err ); return new ScienceStandby(); } )
			.then( mount );

	}

	// per cockpit frame: the deck comes up on the first approach and runs while someone is at or near the station
	_scienceFrame( dt = 1 / 60 ) {

		const c = this.cockpit;
		const near = c.scienceNear;
		// the deck comes up on the first approach, or a few seconds into the cockpit ( idle: its holograms then show their first
		// picture across the bridge, as the holo browser's standby card does, and sleep until someone comes near )
		this._sciIdle = c.active ? ( this._sciIdle || 0 ) + dt : 0;
		if ( ( near || this._sciIdle > 4 ) && ! c.science ) this._ensureScience();
		if ( this.science && near !== this._sciActive ) this.science.setActive( near );
		this._sciActive = near;
		if ( this.science && near && this.science.frame ) this.science.frame( dt );
		if ( this.ui ) this.ui.setScience( this.atScience || this.atBrowser || this.atLounge, this.atBrowser ? 'browser' : this.atLounge ? 'lounge' : 'science' );

	}

	// the planet labels ( the ring and name tags ) on or off in every view
	setLabels( on ) {

		this.labels = !! on;
		try { localStorage.setItem( LABELS_KEY, this.labels ? '1' : '0' ); } catch { /* private mode: the switch still works for the session */ }
		if ( this.ui ) this.ui.setLabels( this.labels );
		if ( ! this.labels ) this.tags = [];

	}

	cycleMode() {

		this.setMode( { explore: 'chase', chase: 'cockpit', cockpit: 'explore' }[ this.mode ] );

	}

	_frame( rawDt ) {

		// the simulation runs on a smoothed dt: rAF jitter would otherwise make every motion uneven
		this._sdt = this._sdt ? this._sdt + ( rawDt - this._sdt ) * DT_EMA : rawDt;
		this._sdt = MathUtils.clamp( this._sdt, DT_MIN, DT_MAX );
		const dt = this._sdt;
		if ( this._fovBase !== null ) { this.camera.fov = this._fovBase; this._fovBase = null; } // the jump's narrowed field of view lasts one frame
		// engine.frame only advances in the engine's own loop: a call without it is driven by hand ( tests, captures ) and wants exact frames
		this._manual = this.engine.frame === this._seenFrame;
		this._seenFrame = this.engine.frame;
		GPU.beginFrame();
		FrameUniforms.fields.frameIndex.value = GPU.frame;
		G.dt.value = dt;
		G.time.value += dt;
		// keys: the UI owns H G F Esc Enter arrows ( and Space on the lost screen ); the App owns WASD QE Shift C.
		// None of them move the craft while the chart or the lost screen is up or a text field has focus.
		const ae = document.activeElement;
		const typing = !! ae && ( ae.tagName === 'INPUT' && ae.type !== 'range' || ae.tagName === 'TEXTAREA' || ae.isContentEditable );
		const uiMode = this.ui.mode;
		this.input.enabled = ! typing && uiMode !== 'galaxy' && uiMode !== 'lost' && ! this._travel && ! this._prologue;
		if ( this.input.hit( 'KeyC' ) ) this.cycleMode();
		if ( this.input.hit( 'KeyL' ) ) this.setLabels( ! this.labels );
		if ( this.input.hit( 'KeyO' ) ) this.setHolo( ! this.holoOn );
		// free look entered from the cockpit runs in the chase view: 2 still leaves it, for the chase seat ( setMode ends free look )
		for ( const [ key, mode ] of VIEW_KEYS ) if ( this.input.hit( key ) && ( this.mode !== mode || this.shipCamera.free.on ) ) this.setMode( mode );
		if ( ( this.input.hit( 'Digit0' ) || this.input.hit( 'Numpad0' ) ) && this.world.login !== HOME ) this.goHome();
		let keyHeld = false;
		for ( let i = 0; i < MOVE_KEYS.length; i ++ ) if ( this.input.down( MOVE_KEYS[ i ] ) ) { keyHeld = true; break; }
		if ( this._fly && ( keyHeld || Math.abs( this.input.look.x ) + Math.abs( this.input.look.y ) > 0 ) ) this._fly = null;
		if ( this._resetPose && this.mode === 'explore' && ( keyHeld || this.input.look.x || this.input.look.y || this.input.dolly || this.input.pan.x || this.input.pan.y ) ) this._resetPose = false; // looked away: the next ship view carries this view
		// the visitor looks or steers: the view is theirs again ( thrust alone keeps a ship view on the picked planet )
		if ( this._centre ) {

			const lk = Math.abs( this.input.look.x ) + Math.abs( this.input.look.y ) > CENTRE_CANCEL_PX;
			const steer = [ 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD' ].some( ( k ) => this.input.down( k ) );
			const drag = this.mode === 'cockpit' && this.cockpit && this.cockpit.down && this.cockpit.down.moved >= CLICK_SLOP;
			if ( lk || drag || ( this.mode === 'explore' ? keyHeld : steer ) || this.input.dolly || this.input.pan.x || this.input.pan.y ) this._centre = null;

		}

		// moving: a movement key, a glide, the explore camera still coasting, or the ship's speed changing ( the scale never steps up then )
		const spd = this.flight.speedC;
		this._moving = keyHeld || !! this._fly || this.fly.velocity.lengthSq() > 0.01 || Math.abs( spd - this._prevSpeedC ) > 1e-5;
		this._prevSpeedC = spd;
		if ( this._moving ) this._lastMoveT = performance.now();
		if ( this._centre && this.mode === 'explore' ) this._centreStep( dt, false );
		this.fly.update( dt );
		if ( this._fly ) this._flyStep();
		this._plungeCheck();
		const freeLook = this._freeLookFrame( uiMode );
		if ( this.mode !== 'explore' ) { this.input.consumeDolly(); this.input.consumePan(); } // touch gestures steer only the free camera
		const shipMode = this.mode !== 'explore';
		if ( shipMode ) this.ship.velocity.set( 0, 0, 0 ); // the placeholder Newtonian motion is replaced by the flight model
		const vr = this.xr?.active ? ( this.xrControls ||= new XRControls( this ) ) : null;
		if ( vr ) vr.update( dt );
		const walking = this.mode === 'cockpit' && !! this.cockpit && this.cockpit.walking; // on foot: the keys walk, the craft coasts
		const science = this.atScience || this.atCrew || this.atHolo; // at the science station, a crew position or the holo browser: no flight keys, the autopilot flies on ( _orbitFrame )
		this.nav.keys( shipMode && ! walking && ! science && ! freeLook );
		this.nav.beforeFlight( shipMode, this.gravity && shipMode && this.flight.state === 'flying' && ! this._prologue && ! this.world.isPrologue && ! this._travel );
		const mapKeys = this.nav.map.active; // the map owns the keys ( Tab, Shift+Tab, Delete ): no pilot input, the autopilot flies on
		this._orbitFrame( dt, shipMode, walking, science || freeLook || mapKeys ); // free look: the orbit keys are off too, the autopilot flies on
		this._navFrame( dt, walking );
		this._throttleFrame( dt, shipMode, walking || science || freeLook || mapKeys, vr?.flight );
		this.shipControl.cmd = this.thrustCmd;
		this.shipControl.update( dt, shipMode && ! walking && ! science && ! freeLook && ! this.nav.map.active, vr?.flight ); // the map owns the pointer
		this._warpFrame( shipMode, walking || science );
		this._orbitSteer( dt );
		this.nav.steer( dt );
		if ( this._centre && shipMode ) this._centreStep( dt, true );
		if ( shipMode && ! this._travel && ! this._prologue ) this._flightStep( dt );
		this._prologueStep( dt );
		this._travelStep( dt );
		if ( shipMode ) this._wormholeCheck();
		const flying = shipMode && ! this._travel && ! this._prologue;
		this.clocks.advance( this._manual ? rawDt : this.engine.clock.getDelta(), flying ? this.flight.dtdtau : 1, flying ? this.flight.warpNow : 1 );
		this._tideFrame();
		this._audioFrame( dt, shipMode );
		this.ui.setZoom( this.mode === 'cockpit' && this.cockpit.zoomName !== null ); // the legend fades off a zoomed screen
		this._zoomPost();
		this.shipChoice.frame( dt );
		if ( this.mode !== 'cockpit' ) { this.holoBrowser?.away( dt ); this.loungeScreen?.away( dt ); } // their links are let go a while after the visitor leaves
		if ( shipMode ) {

			if ( this.mode === 'cockpit' ) {

				if ( this.input.hit( 'KeyF' ) ) this.setWalking( ! this.cockpit.walking );
				if ( this.input.hit( 'KeyP' ) ) this._marsPage( this.input.down( 'ShiftLeft' ) || this.input.down( 'ShiftRight' ) );
				if ( this.input.hit( CLEAR_KEY ) && ! this.cockpit.walking && this.cockpit.station === 'helm' ) this.cockpit.viewer.clear(); // the main viewer off
				if ( this.cockpit.walking ) {

					const inp = this.input, l = this._holoTableLook( inp.consumeLook() );
					let fwd = ( inp.down( 'KeyW' ) ? 1 : 0 ) - ( inp.down( 'KeyS' ) ? 1 : 0 ), strafe = ( inp.down( 'KeyD' ) ? 1 : 0 ) - ( inp.down( 'KeyA' ) ? 1 : 0 );
					if ( vr ) { fwd += vr.forward; strafe += vr.strafe; }
					this.cockpit.walkStep( dt, fwd, strafe, inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' ) || !! vr?.run,
						inp.locked && ! vr ? l.x : 0, inp.locked && ! vr ? l.y : 0 );

				}

				this._cockpitFeed( dt );
				this._scienceFrame( dt );
				this.holoBrowser?.frame( dt );
				// the lounge's screen is the Asterline's: while the Ranger is flown it is put away as out of the cockpit ( standby, let go )
				if ( this.shipChoice.current === 'asterline' ) this.loungeScreen?.frame( dt ); else this.loungeScreen?.away( dt );
				this.cockpit.update( dt ); // before the camera: it reads the head pose
				if ( vr ) vr.afterMove();
				if ( this.cockpit.walking ) this._interactFrame(); // after the update: the prompt picks from the pose this frame renders
				this._holoTableFrame( dt );

			}
			this.shipCamera.update( dt );

		}

		this.nav.cameraFrame( dt );
		this._cameraFrame( shipMode, dt );
		// far out in the opening the disk's 1 / d^2 would leave the hull black: light it as if nearer, from the same direction
		applyDiskLight( this.world.isPrologue ? _tmp.copy( this.ship.position ).setLength( PROLOGUE_HULL_R ) : this.ship.position );

		// in ship modes the outside universe runs at the distant observer's clock: it speeds up as the ship sinks
		// ... and time warp runs all of it faster: the ship's integration, the planets and the clocks
		const warpNow = shipMode && ! this._travel && ! this._prologue ? this.flight.warpNow : this.warp;
		if ( ! this.clockPaused ) {

			// While the planets pull, draw them at the coordinate time the integrator sampled, even on a long warped frame.
			if ( flying && this.flight.field && ( this.flight.state === 'flying' || this.flight.crash >= 0 ) ) this.timeM = this.flight.timeOffset + ( this.flight.t0 + this.flight.tOut );
			else this.timeM += dt * warpNow * ( shipMode ? TIME_RATE * this.flight.dtdtau : FREE_TIME_RATE );

		}
		if ( this.xr.active ) {

			// VR: both eyes from the rig ( the camera set above ) x the headset's pose, each in its own submit ( src/xr/XRRender.js )
			this.xr.render( dt, shipMode, warpNow );
			this.input.endFrame();
			this._trackGpu( rawDt );
			return;

		}

		this.post.cabinView = shipMode && this.ship.view === 'cockpit';
		this.post.beginFrame();
		// after the render origin is set for this frame: the lights' eye-frame transform is composed relative to it
		if ( this.cabinLights ) this.cabinLights.update( dt, { ship: this.ship, camera: this.camera, on: this.ship.view === 'cockpit', doors: this.ship.doors, ledsOn: { ghz: this.cockpit.screens.ghz.near, ramnet: this.cockpit.screens.ramnet.near } } );
		const s = this.post.internalSize( this._v );
		this.world.update( dt, this.timeM );
		// in the cockpit the cabin's opaque surfaces go first and the tracer skips the pixels they cover ( ShipRenderer.renderOpaque )
		// ( not on a frame where the probe the cabin's materials reflect swaps in a new picture: they would show the old one )
		const covered = this.post.cabinView && ! this.post.decoupled && ! ( this.envProbe && this.envProbe.swapsThisFrame( this._probeForce().force ) ) &&
			this.shipRenderer.renderOpaque( this.camera, s.x, s.y );
		this.post.renderTrace( this.trace, { covered } ); // at the trace size ( decoupled: below the internal size, then brought up to it )
		this._envProbeFrame( dt, shipMode, warpNow );
		this.shipRenderer.render( this.camera, s.x, s.y );
		// after the craft is drawn: hit pixels under it ( nearer scene depth than the tracer's ) do not count for a body
		this.tagPass.setSource( this.trace.hitTexture || null );
		this.tagPass.setDepth( this.trace.depthStore, this.post.tagSceneDepth() );
		this.tagPass.record( s.x, s.y, this.world.bodies.length );
		this._hoverStep();
		this.nav.afterWorld( dt, shipMode );
		this._hudFrame( dt, shipMode, s );
		this.post.render();
		this.post.endFrame();
		GPU.submit();
		this.input.endFrame();
		this._trackGpu( rawDt );

	}

	// readouts, tags, the ship HUD state, the lost screen
	_hudFrame( dt, shipMode, internal ) {

		const ui = this.ui, cam = this.camera, f = this.flight;
		const uiMode = ui.mode;
		let state = { mode: 'none', hidden: ui.hidden };

		if ( shipMode && f.state === 'lost' && uiMode !== 'lost' && ! this._lostShown ) { // a loss comes first, the map open or not

			this._lostShown = true;
			ui.showLost( { shipClock: f.shipClock, cause: f.lostCause, body: f.lostBody } );

		}

		if ( this.nav.map.active && ( uiMode === 'ship' || uiMode === 'explore' ) ) {

			// the map: the planets' labels over the far view, no ship tapes
			this.tags = this.labels ? this._tagFrame( dt, internal ) : [];
			state = { mode: 'explore', hidden: ui.hidden, tags: this.tags, chevron: null };

		} else if ( shipMode ) {

			if ( uiMode === 'ship' ) {

				this.tags = this.labels || this._holoWanted() ? this._tagFrame( dt, internal ) : [];
				if ( ! this.labels ) this.tags = [];
				state = { mode: 'ship', hidden: ui.hidden, ship: this._shipState( dt ), tags: this.tags };

			} else this.tags = [];

		} else {

			const p = cam.position;
			const P = K.toKS( [ p.x, p.y, p.z ] );
			const fk = K.metricF( P );
			// a static observer where one exists, the ZAMO inside the ergosphere
			const rate = fk < 1 ? Math.sqrt( 1 - fk ) : 1 / Math.sqrt( 1 + fk );
			// the panel shows 1 and 3 decimals: touch the DOM only when a displayed value changes
			const dist = p.length(), rd = Math.round( dist * 10 ), rc = Math.round( rate * 1000 );
			if ( rd !== this._readD || rc !== this._readC ) {

				this._readD = rd; this._readC = rc;
				this.readouts = { distance: dist, clockRate: rate };
				ui.setReadouts( this.readouts );

			}

			if ( uiMode === 'explore' ) {

				this.tags = this.labels || this._holoWanted() ? this._tagFrame( dt, internal ) : [];
				if ( ! this.labels ) this.tags = [];
				state = { mode: 'explore', hidden: ui.hidden, tags: this.tags, chevron: this.labels ? this._chevron() : null };

			} else this.tags = [];

		}

		if ( ! shipMode ) this._lostShown = false;
		state.exact = this._manual;
		this.hud.tagLayer.holo = this.holoShown;
		this.hud.draw( state );
		this._holoFrame( dt );

	}

	// the HUD belongs on screen: switched on, past the opening, no jump running, the system view ( not the chart or the lost screen ),
	// no cockpit screen zoomed
	_holoWanted() {

		const m = this.ui.mode;
		if ( this.mode === 'cockpit' && this.cockpit && this.cockpit.zoomName !== null ) return false;
		return this.holoOn && this.revealed && ! this._prologue && ! this._travel && ! this.world.isPrologue && ( m === 'explore' || m === 'ship' ) && ( this.mode === 'explore' || this.flight.state !== 'lost' );

	}

	_holoFrame( dt ) {

		const show = this._holoWanted();
		if ( show !== this.holoShown ) { this.holoShown = show; if ( ! show ) this._touchPop = - 1; }
		if ( ! show && ! this.holo.visible ) return;
		const f = this._holoF || ( this._holoF = { tagged: new Set(), lens: [ 0, 0 ] } );
		f.show = show; f.dt = dt; f.camera = this.camera; f.width = window.innerWidth; f.height = window.innerHeight;
		f.lens = this.lens || f.lens; f.bodies = this.world.bodies; f.center = this.world.center; f.rings = this._rings;
		f.selected = this.selected;
		f.target = this._courseIdx; // the course's orbit keeps its full line ( HoloHud's enclosing-orbit fade skips it )
		const navHover = this.mode === 'cockpit' && this.cockpit ? this.cockpit.navHover() : null;
		f.hover = navHover ? navHover.index : this.hoverId; // a NAV marker hovered lights its planet's ring too
		f.tagged.clear();
		for ( const t of this.tags ) f.tagged.add( t.index );
		f.avoid = this.mode === 'cockpit' ? this._panelRects().concat( this._cockpitRects() ) : this._panelRects();
		f.glass = this.mode === 'cockpit' ? this.cockpit : null; // the card goes on the windshield glass
		f.clip = this.mode === 'cockpit' && this.cockpit ? this.cockpit.windowPolygon( f.width, f.height, this.camera.fov, this._winPoly || ( this._winPoly = [] ) ) : null;
		this.holo.el.toggleAttribute( 'data-ship-touch', this.mode !== 'explore' && this.ui._touch );
		this.holo.frame( f );
		if ( ! show ) return;
		// the popup: the hovered planet ( mouse ), or the first tap's ( touch ); not over the open card's own planet
		// a marker hovered on the cockpit's NAV plot ( from the seat ) gets the same popup, beside the pointer
		const nav = navHover;
		if ( nav && nav.index !== this.selected && this.world.bodies[ nav.index ] ) { this.holo.hoverPopup( { index: nav.index, name: nav.name, sub: nav.sub, x: nav.x, y: nav.y, r: 6, free: true }, false ); return; }
		const pi = this._touchPop >= 0 ? this._touchPop : this.hoverId;
		const b = this.world.bodies[ pi ];
		const g = b && pi !== this.selected && ( b.kind === 'planet' || b.kind === 'fork' || b.kind === 'wormhole' ) ? this._rings.find( ( t ) => t.index === pi ) : null;
		if ( g ) this.holo.hoverPopup( { index: pi, name: this._bodyName( b ), sub: this._popSub( b ), x: g.x, y: g.y, r: Math.min( 60, Math.max( 8, g.r ) ) }, this._touchPop >= 0 );
		else this.holo.hoverPopup( null );

	}

	// the hover popup's second line for a planet or fork: kind, language, orbit ( the holo HUD's and the NAV plot's )
	_popSub( b ) {

		if ( b.kind === 'wormhole' ) { const c = this._destOf( b.login ); return [ 'wormhole', c.centre, c.planets ? c.planets + ' planets' : '' ].filter( Boolean ).join( ' · ' ); }
		const r = b.repo || {};
		const lang = this.world.login === HOME ? ( this.ui.byName.get( r.name ) || {} ).language || r.lang : r.lang || r.language;
		return [ b.kind === 'fork' ? 'fork' : 'planet', lang, 'r ' + b.params.orbitRadius.toFixed( 1 ) + ' M' ].filter( Boolean ).join( ' · ' );

	}

	// the tags of this frame ( TagPass ), kept clear of the DOM panels and, in the cockpit, of the dashboard screens
	_tagFrame( dt, internal ) {

		const cam = this.camera;
		const a = this._tagArgs || ( this._tagArgs = { internal: [ 0, 0 ], lens: [ 0, 0 ], name: ( b ) => this._bodyName( b ), sub: ( b ) => this._bodySub( b ) } );
		a.dt = dt; a.bodies = this.world.bodies; a.camera = cam; a.selected = this.selected; a.hover = this.hoverId;
		a.width = window.innerWidth; a.height = window.innerHeight; a.internal[ 0 ] = internal.x; a.internal[ 1 ] = internal.y;
		a.lens = this.lens || a.lens;
		if ( this.xr.active ) { a.width = this.hud.width; a.height = this.hud.height; a.avoid = []; return this.tagPass.update( a ); } // VR: on the HUD panel, no page around it
		const panels = this._panelRects();
		const map = this.nav && this.nav.map.active;
		a.avoid = map ? panels : this.mode === 'cockpit' ? panels.concat( this._cockpitRects() ) : this.mode === 'chase' ? panels.concat( HudLayer.shipAvoid( a.width, a.height ) ) : panels;
		return this.tagPass.update( a );

	}

	// screen rects ( CSS px ) of the cockpit's dashboard screens, so no tag draws over them: the tags keep to the windshield
	_cockpitRects() {

		const ck = this.cockpit, cam = this.camera;
		const out = this._ckRects || ( this._ckRects = [] );
		out.length = 0;
		if ( ! ck || ! ck.quads ) return out;
		cam.updateMatrixWorld();
		if ( cam.matrixWorldInverse ) cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		const W = window.innerWidth, H = window.innerHeight;
		for ( const k of Object.keys( ck.quads ) ) {

			const q = ck.quads[ k ], mesh = ck.meshes[ k ];
			if ( ! q || ! mesh ) continue;
			mesh.updateWorldMatrix( true, false );
			let x0 = Infinity, y0 = Infinity, x1 = - Infinity, y1 = - Infinity, behind = false;
			for ( const [ su, sv ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

				_tmp.copy( q.center ).addScaledVector( q.right, su * q.w / 2 ).addScaledVector( q.up, sv * q.h / 2 );
				mesh.localToWorld( _tmp );
				const v = _tmp2.copy( _tmp ).applyMatrix4( cam.matrixWorldInverse );
				if ( v.z >= - cam.near * 0.5 ) { behind = true; break; } // a zoomed screen sits a few cm ( under 1e-3 world ) from the eye
				_tmp.project( cam );
				x0 = Math.min( x0, ( _tmp.x * 0.5 + 0.5 ) * W ); x1 = Math.max( x1, ( _tmp.x * 0.5 + 0.5 ) * W );
				y0 = Math.min( y0, ( 0.5 - _tmp.y * 0.5 ) * H ); y1 = Math.max( y1, ( 0.5 - _tmp.y * 0.5 ) * H );

			}

			if ( ! behind && x1 > 0 && x0 < W && y1 > 0 && y0 < H ) out.push( [ x0 - 6, y0 - 6, x1 + 6, y1 + 6 ] );

		}

		return out;

	}

	// the selected body has no tag ( off screen, or under a panel ): an edge chevron on the free gap points to it
	_chevron() {

		const sel = this.selected;
		const b = this.world.bodies[ sel ];
		const vr = this.xr.active; // VR: on the HUD panel, its own free gap ( no page panels around it )
		if ( sel < 0 || ! b || this.ui.hidden || this.tags.some( ( t ) => t.index === sel ) || ! ( vr || this._free ) ) return null;
		const W = vr ? this.hud.width : window.innerWidth, H = vr ? this.hud.height : window.innerHeight, f = vr ? this.xr.panelFree : this._free;
		const cam = this.camera;
		const v = _tmp.copy( b.position ).applyMatrix4( cam.matrixWorldInverse );
		const front = v.z < 0;
		const e = cam.projectionMatrix.elements;
		let nx = ( e[ 0 ] * v.x + e[ 8 ] * v.z ) / - v.z, ny = ( e[ 5 ] * v.y + e[ 9 ] * v.z ) / - v.z; // ndc
		if ( ! front ) { nx = - nx; ny = - ny; }
		const bx = ( nx * 0.5 + 0.5 ) * W, by = ( 0.5 - ny * 0.5 ) * H;
		const cx = ( f.l + f.r ) / 2, cy = ( f.t + f.b ) / 2;
		let dx = bx - cx, dy = by - cy;
		if ( Math.hypot( dx, dy ) < 1e-3 ) { dx = 1; dy = 0; }
		const hw = ( f.r - f.l ) / 2, hh = ( f.b - f.t ) / 2;
		const k = Math.min( hw / Math.max( Math.abs( dx ), 1e-6 ), hh / Math.max( Math.abs( dy ), 1e-6 ) );
		const m = Math.hypot( dx, dy );
		const side = Math.abs( dx ) * hh >= Math.abs( dy ) * hw ? ( dx < 0 ? 'left' : 'right' ) : ( dy < 0 ? 'top' : 'bottom' );
		return { x: cx + dx * k, y: cy + dy * k, ax: dx / m, ay: dy / m, side, name: this._bodyName( b ) };

	}

	_shipState( dt ) {

		const f = this.flight, ship = this.ship, cam = this.camera;
		const pos = ship.position;
		if ( this._hasPrevShip && dt > 0 ) this._shipVel.copy( pos ).sub( this._prevShipPos ).multiplyScalar( 1 / dt );
		this._prevShipPos.copy( pos );
		this._hasPrevShip = true;

		const target = this.shipControl.forced ? Math.max( 0, this.shipControl.forced.throttle ) : Math.abs( this.thrustCmd.throttle );
		this._thrust += ( target - this._thrust ) * ( 1 - Math.exp( - dt * 5 ) );

		// bearing of the hole relative to the nose, in the craft's horizontal plane ( degrees, right positive )
		const fwd = _tmp.set( 0, 0, - 1 ).applyQuaternion( ship.quaternion );
		const right = _tmp2.set( 1, 0, 0 ).applyQuaternion( ship.quaternion );
		const to = _tmp3.copy( pos ).negate().normalize();
		const bearingDeg = Math.atan2( to.dot( right ), to.dot( fwd ) ) * 180 / Math.PI;

		// the laid-in course: the same bearing, toward that body
		let course = null;
		const cb = this._courseIdx >= 0 ? this.world.bodies[ this._courseIdx ] : null;
		if ( cb ) {

			to.copy( cb.position ).sub( pos ).normalize();
			course = this._courseS;
			course.name = this.course;
			course.bearingDeg = Math.atan2( to.dot( right ), to.dot( fwd ) ) * 180 / Math.PI;

		}

		let nearest = null, best = Infinity, near = null;
		for ( const b of this.world.bodies ) {

			const d = Math.max( 0, b.position.distanceTo( pos ) - b.radius );
			if ( d < best ) { best = d; near = b; }

		}

		if ( near ) { nearest = this._nearest; nearest.name = this._bodyName( near ); nearest.dist = best; }

		// flight path marker: where the velocity points on the screen
		let fpm = null;
		if ( this._shipVel.length() > 1e-4 ) {

			const q = _tmp.copy( this._shipVel ).normalize().multiplyScalar( 100 ).add( cam.position );
			const view = _tmp2.copy( q ).applyMatrix4( cam.matrixWorldInverse );
			if ( view.z < 0 ) {

				const n = q.project( cam );
				fpm = this._fpm;
				const vr = this.xr.active; // VR: the HUD panel's size
				fpm.x = ( n.x * 0.5 + 0.5 ) * ( vr ? this.hud.width : window.innerWidth );
				fpm.y = ( 0.5 - n.y * 0.5 ) * ( vr ? this.hud.height : window.innerHeight );

			}

		}

		const o = this._shipS;
		o.speedC = f.speedC; o.radiusM = f.radiusM; o.rHorizon = f.rHorizon; o.rSurface = f.rSurface; o.rPhoton = f.rPhoton; o.rIsco = f.rIsco; o.thrust = this._thrust;
		const now = Date.now();
		o.shipClock = this.clocks.ship( now ); o.outsideClock = this.clocks.earth( now ); o.earthRatio = this.clocks.ratio; o.warn = f.warn; o.nearest = nearest; o.bearingDeg = bearingDeg; o.course = course; o.tide = f.state === 'stretching' ? f.tide : null; o.fpm = fpm; o.cockpit = this.mode === 'cockpit';
		o.forecast = f.radiusM < 15 && f.state === 'flying' ? f.escapeForecast( FORECAST_BUDGET_MS ) : null;
		return o;

	}

	// ------------------------------------------------------------------ the card's nav computer ( HoloHud's nav buttons )
	//
	// "Add to nav computer & autopilot" sets the card's planet as the orbit game's target and starts its autopilot transfer ( as T:
	// Lambert, shooting, capture ) in real time; "Warp" does the same with the time warp's auto mode on ( coasts warped, x1 near the
	// target and at burns: the warp is the time-warp system's own, found by _warpApi; without it the button is not shown ). Again on
	// an engaged button: cancel. From explore the view goes to the cockpit; on foot the pilot stays on foot and the autopilot flies.
	// Any flight key from the seat still takes the controls back ( OrbitGame._keys ).

	// the time warp's auto toggle, by feature detection: app.timeWarp.setAuto( on ), else orbit.setAutoWarp( on ); null: none
	_warpApi() {

		const tw = this.timeWarp, o = this.orbit;
		if ( tw && typeof tw.setAuto === 'function' ) return ( on ) => tw.setAuto( on );
		if ( o && typeof o.setAutoWarp === 'function' ) return ( on ) => o.setAutoWarp( on );
		return null;

	}

	// a nav button on the card of planet name ( warp: the Warp one )
	_navAuto( name, warp ) {

		const i = this._bodyIndex( name ), ap = this.orbit.autopilot, t = this.orbit.target;
		if ( i < 0 || this._prologue || this._travel ) return;
		const mine = ap.active && ap.kind === 'transfer' && t && t.index === i;
		if ( mine && !! this._navWarp === !! warp ) { this._navCancel(); return; } // the engaged button: cancel
		if ( mine ) { this._navSetWarp( warp ); return; } // the other button while engaged: the warp on or off, the transfer flies on
		if ( this.selected !== i ) this.selectByName( name, true, { centre: false } );
		this._navPending = { index: i, warp: !! warp, t: 0 };
		this._navHint = null;
		if ( this.mode === 'explore' ) this.setMode( 'cockpit' );

	}

	_navCancel() {

		this._navPending = null;
		if ( this.orbit.active ) this.orbit.action( { op: 'transfer' } ); // the engaged transfer: T's cancel ( 'Autopilot off' )
		else this.orbit.autopilot.cancel( 'cancelled' );
		this._navEndWarp();

	}

	// the auto warp for a card transfer: on for Warp, off for the plain button ( real time ); the pilot's own auto setting ( / ) is
	// kept and put back when the transfer ends ( _navEndWarp )
	_navSetWarp( on ) {

		const set = this._warpApi();
		if ( ! set ) { this._navWarp = false; return; }
		if ( this._navWarpPrev === undefined ) this._navWarpPrev = !! ( this.timeWarp && this.timeWarp.auto );
		set( !! on );
		this._navWarp = !! on;

	}

	_navEndWarp() {

		const set = this._warpApi();
		if ( set && this._navWarpPrev !== undefined ) set( this._navWarpPrev );
		this._navWarpPrev = undefined;
		this._navWarp = false;

	}

	// per frame after the orbit game: a pending engage starts once the orbit game is live with the planet as its target; a transfer
	// that ends ( arrived, cancelled, failed ) drops the warp it turned on; the card's buttons show the state
	_navFrame( dt, walking ) {

		const o = this.orbit, ap = o.autopilot, p = this._navPending;
		if ( p ) {

			p.t += dt;
			if ( o.active && o.target && o.target.index === p.index ) {

				this._navPending = null;
				this._navSetWarp( p.warp ); // the auto warp first ( app.timeWarp.setAuto ), then the transfer
				if ( ! ( ap.active && ap.kind === 'transfer' ) ) o.action( { op: 'transfer' } );
				if ( ! ( ap.active && ap.kind === 'transfer' ) ) this._navEndWarp();

			} else if ( p.t > 3 ) {

				this._navPending = null;
				this._navHint = { index: p.index, text: this.flight.state !== 'flying' ? 'The craft is not flying: respawn ( R ) first' : 'The orbit computer is not live: wait for the jump to end' };

			}

		}

		// away from the helm while the autopilot flies: the HUD's pill says so ( the ship flies itself; F at the helm takes it back )
		const away = walking || this.atScience || this.atHolo;
		this.ui.setAutopilot( away && ap.active && this.mode === 'cockpit' ? ap.text || 'flying the plan' : null );
		const flying = ap.active && ap.kind === 'transfer';
		if ( ! flying && this._navWarpPrev !== undefined && ! this._navPending ) this._navEndWarp();
		if ( ! this._cardName ) return;
		const i = this._bodyIndex( this._cardName ), mine = flying && o.target && o.target.index === i;
		const on = mine || ( this._navPending && this._navPending.index === i ) ? ( ( mine ? this._navWarp : this._navPending.warp ) ? 'warp' : 'auto' ) : null;
		const text = mine ? ap.text || 'Autopilot: transfer' : on ? 'Autopilot: taking the helm…' : '';
		this.holo.setNav( { on, text, hint: this._navHint && this._navHint.index === i ? this._navHint.text : '' } );
		// on foot, the button or link under the centre dot glows ( a click there works it, _navDotClick )
		if ( walking && this.input.locked && this.holoShown ) this.holo.aimAt( window.innerWidth / 2, window.innerHeight / 2 ); else this.holo.aimAt( null );

	}

	// on foot under pointer lock the click goes to the canvas: a press with the centre dot on the card works the card's button or
	// link there ( its release is swallowed ). True when it did
	_navDotClick( c, e ) {

		if ( ! c.walking || ! this.input.locked || e.button !== 0 || ! this.holoShown ) return false;
		if ( ! this.holo.clickAt( window.innerWidth / 2, window.innerHeight / 2 ) ) return false;
		this._navDot = true;
		return true;

	}

	// ------------------------------------------------------------------ gravitational anomalies
	//
	// Wormholes ( this system's, each a throat to another account ) and black holes ( the stable 5 % of systems with a hole at the
	// centre, seed.js isHoleLogin, the home system included ). A jump goes straight through travel( login ): the wormhole transit, no
	// flight, from anywhere, except during the opening or a jump already under way.

	// the system behind a login: its centre ( seed.js centerOf, as World builds it ) and what the galaxy knows of the account
	_destOf( login ) {

		const a = this.galaxy && this.galaxy.accounts ? this.galaxy.accounts.get( login ) : null;
		const c = centerOf( login, a, null );
		const centre = c.kind === 'hole' ? 'Black hole' : `${ c.temp < 4000 ? 'Red' : c.temp < 5500 ? 'Orange' : c.temp < 7500 ? 'Yellow-white' : 'Blue-white' } star`;
		const planets = a ? ( a.top || [] ).length + ( a.own || [] ).length : 0;
		return { kind: c.kind, centre, size: c.size, fw: c.fw, dp: c.dp, planets, extentM: c.kind === 'hole' ? c.diskOut : c.radius, known: !! a };

	}

	// [ { kind: 'wormhole' | 'hole', login, name, size, fw, centre, planets, here, home, distanceM?, index?, position?, orbit? } ]: this
	// system's wormholes ( nearest first, distanceM from the craft, or the camera in explore ), then every black-hole system the galaxy
	// knows, largest first. size is the centre's 0..1 scale from the account's followers ( seed.js centerOf ); name is what select /
	// target take ( the login ). A wormhole orbits on its ring like a planet: index ( world.bodies ), position [ x, y, z ] now, and
	// orbit { radius, tilt, phase, omega } ( World._place: angle phase + omega * timeM on the plane tilted by tilt )
	anomaliesList() {

		const eye = this.mode === 'explore' ? this.camera.position : this.ship.position;
		const worms = [];
		if ( ! this.world.isPrologue ) for ( const b of this.world.bodies ) {

			if ( b.kind !== 'wormhole' || b.prologue ) continue;
			const d = this._destOf( b.login );
			const p = b.params, omega = 1 / ( Math.pow( p.orbitRadius, 1.5 ) + kerrParams.get( 'spin' ) );
			worms.push( { kind: 'wormhole', login: b.login, name: b.login, size: d.size, fw: d.fw, centre: d.centre, planets: d.planets, here: false, home: b.login === HOME, distanceM: b.position.distanceTo( eye ),
				index: this.world.bodies.indexOf( b ), position: [ b.position.x, b.position.y, b.position.z ], orbit: { radius: p.orbitRadius, tilt: p.orbitTilt, phase: p.orbitPhase, omega } } );

		}

		worms.sort( ( a, b ) => a.distanceM - b.distanceM );
		const g = this.galaxy, key = ( g && g.accounts ? g.accounts.size : 0 ) + ':' + ( g && g.full ? 1 : 0 );
		if ( ! this._holes || this._holes.key !== key ) {

			const list = [];
			const logins = g && g.accounts ? [ ...g.accounts.keys() ] : [];
			if ( ! logins.includes( HOME ) ) logins.push( HOME );
			for ( const l of logins ) if ( isHoleLogin( l ) ) {

				const d = this._destOf( l );
				list.push( { kind: 'hole', login: l, name: l, size: d.size, fw: d.fw, centre: d.centre, planets: d.planets, home: l === HOME } );

			}

			list.sort( ( a, b ) => b.size - a.size || a.login.localeCompare( b.login ) );
			this._holes = { key, list };

		}

		const here = this.world.login;
		return worms.concat( this._holes.list.map( ( h ) => h.login === here ? { ...h, here: true } : h ) );

	}

	// a jump can start now: not during the opening, nor during a jump, and not to the system the craft is in
	canJump( login ) {

		return !! login && this.revealed && ! this._prologue && ! this.world.isPrologue && ! this._travel && login !== this.world.login;

	}

	// the instant jump: the wormhole transit to login's system ( travel ), with no flight to a throat. False when it cannot start
	anomalyJump( login ) {

		if ( ! this.canJump( login ) ) return false;
		this._navPending = null;
		return this.travel( login );

	}

	// a course to another system ( the galaxy chart's Set course, the galaxy screen ): the shortest wormhole route from here
	// ( data/route.js ), its first throat laid in as this system's course ( selected, the NAV course, the orbit game's target, so the
	// autopilot can fly into it ). Each arrival lays in the next hop ( _courseArrived ). No wormhole route: the course is one direct
	// jump ( travel ). null clears it. courseSystem / courseRoute / courseDirect / courseLoading are what the screens and the chart
	// table read. silent: no word from Mars
	setCourseSystem( login, silent ) {

		this._courseAuto = false;
		const had = this.courseSystem, hop = this.courseRoute && this.courseRoute[ 1 ];
		if ( ! login || login === this.world.login ) {

			this.courseSystem = null; this.courseRoute = null; this.courseDirect = false; this.courseLoading = false;
			if ( had && this.course && this.course === hop ) this.setCourse( null, true );
			if ( had && ! silent && this.cockpit ) this.cockpit.screens.mars.say( 'Galaxy course cleared.' );
			return false;

		}

		const g = this.galaxy, here = this.world.login;
		const route = routeTo( g, here, login );
		this.courseSystem = login;
		this.courseDirect = ! route;
		this.courseRoute = route || [ here, login ];
		this.courseLoading = ! route && ! g.full;
		// the slice knows only the home network's links: a route not found yet is searched again once the whole graph is in
		if ( this.courseLoading ) g.ensureFull().then( () => { if ( this.courseSystem === login && this.courseLoading ) this.setCourseSystem( login, true ); } ).catch( () => { this.courseLoading = false; } );
		const next = this.courseRoute[ 1 ];
		if ( ! this.courseDirect && ! this.world.isPrologue && ! this._travel && this._bodyIndex( next ) >= 0 ) { this.selectByName( next ); this.setCourse( next, true ); }
		if ( ! silent && this.cockpit && ! this.courseLoading ) {

			const n = this.courseRoute.length - 1;
			this.cockpit.screens.mars.say( this.courseDirect ? `Course laid in for ${ login }: no wormhole route, one direct jump.` : `Course laid in for ${ login }, ${ n } jump${ n === 1 ? '' : 's' } through ${ next }.` );

		}

		return true;

	}

	// the course's next jump: through the next throat of the route ( or straight there without one ), and on through every hop
	// after it as each arrival comes in. False when no course is set or a jump cannot start now
	courseJump() {

		if ( ! this.courseSystem ) return false;
		const hop = this.courseDirect ? this.courseSystem : this.courseRoute[ 1 ];
		if ( ! this.canJump( hop ) ) return false;
		this._courseAuto = true;
		return this.anomalyJump( hop );

	}

	// a jump ended: at the destination the course is done, elsewhere the route is found again from here and the next hop laid in
	// ( after a Jump, the next jump starts after a beat )
	_courseArrived( aborted ) {

		if ( ! this.courseSystem ) return;
		if ( aborted ) { this._courseAuto = false; return; }
		const dest = this.courseSystem;
		if ( this.world.login === dest ) {

			this.setCourseSystem( null, true );
			if ( this.cockpit ) this.cockpit.screens.mars.say( `Arrived at ${ dest }.` );
			return;

		}

		const auto = this._courseAuto;
		this.setCourseSystem( dest, true );
		if ( auto ) setTimeout( () => { if ( this.courseSystem === dest && ! this._travel ) this.courseJump(); }, 450 );

	}

	// what the galaxy chart shows of the app: the system the craft is in and the galaxy course
	galaxyState() {

		return { here: this.world.isPrologue ? null : this.world.login, course: this.courseSystem, route: this.courseRoute, direct: this.courseDirect, loading: this.courseLoading, canJump: !! this.courseSystem && this.canJump( this.courseDirect ? this.courseSystem : this.courseRoute[ 1 ] ) };

	}

	// a wormhole of this system as the target: selected ( card, orbit game target ) and the course laid in on the NAV screen
	anomalyTarget( name ) {

		const i = name && ! this.world.isPrologue && ! this._travel ? this._bodyIndex( name ) : - 1;
		if ( i < 0 ) return false;
		this.selectByName( name );
		this.setCourse( name );
		return true;

	}

	// the holo card of a wormhole: where it leads ( name stays the login, the selection's name; title is the heading )
	_wormholeCard( b ) {

		const d = this._destOf( b.login ), fmt = ( n ) => ( n || 0 ).toLocaleString( 'en-US' );
		const ext = d.extentM > 0 ? d.extentM.toFixed( d.extentM < 10 ? 1 : 0 ) : '';
		return {
			name: b.login, title: `Wormhole to ${ b.login }`, kicker: 'Wormhole', status: d.kind === 'hole' ? 'black hole beyond' : '',
			sub: `${ this.world.login } to ${ b.login }`,
			desc: `A throat through to ${ b.login }'s system${ d.known ? '' : ', still uncharted' }. Fly into it, let the autopilot take you, or jump now.`,
			stack: [], branches: [], science: null,
			dest: [ { label: 'Centre', value: d.centre }, { label: 'Planets', value: d.known ? fmt( d.planets ) : '?' }, { label: 'Followers', value: fmt( d.fw ) },
				ext ? { label: d.kind === 'hole' ? 'Disk' : 'Radius', value: ext, unit: 'M' } : null, { label: 'Deployed', value: d.dp == null ? '?' : fmt( d.dp ) } ].filter( Boolean ),
			links: [ { label: 'Account on GitHub', href: 'https://github.com/' + encodeURIComponent( b.login ) } ],
			jump: true,
		};

	}

	// the WORLDS screen's ANOMALIES tab: the list when it changes ( system, galaxy, the jump state ), the distances twice a second
	_anomalyFeed( dt ) {

		const w = this.cockpit && this.cockpit.screens.worlds;
		if ( ! w || ! w.setAnomalies ) return;
		const g = this.galaxy;
		const key = this.world.login + '|' + ( g && g.accounts ? g.accounts.size : 0 ) + '|' + ( this._prologue || this.world.isPrologue ? 'P' : this._travel ? 'T' : this.revealed ? '' : 'R' );
		this._anomT = ( this._anomT || 0 ) + dt;
		if ( key === this._anomKey && ( w.tab !== 'anomalies' || this._anomT < 0.5 ) ) return;
		this._anomKey = key;
		this._anomT = 0;
		w.setAnomalies( this.anomaliesList(), { locked: !! this._prologue || this.world.isPrologue || !! this._travel || ! this.revealed } );
		const b = this.selected >= 0 ? this.world.bodies[ this.selected ] : null;
		if ( b && b.kind === 'wormhole' ) w.selectAnomaly( b.login );

	}

	// the orbit game ( src/flight/orbit/OrbitGame.js ): keys, the target from the selection, predictions, the autopilot. Live in a ship
	// view while flying, wherever the pilot is ( the seat, the science station, on foot: the plan and the autopilot run on, worked from
	// the cartography table and the NAV screen ); never during the opening, a jump or in the explore view. Its keys are the seat's
	// only: on foot W A S D walk. The autopilot's turn is _orbitSteer's, its throttle goes to _flightStep.
	_orbitFrame( dt, shipMode, walking, science = false ) {

		const o = this.orbit;
		const reason = this._prologue || this.world.isPrologue ? 'the opening' : this._travel ? 'a jump' : ! shipMode ? 'the explore view' : null;
		_tmp.set( 0, 0, - 1 ).applyQuaternion( this.ship.quaternion ).toArray( this._noseA || ( this._noseA = [ 0, 0, - 1 ] ) );
		const ctx = this._orbitCtx || ( this._orbitCtx = { input: this.input, nameOf: ( i ) => this._bodyName( this.world.bodies[ i ] ) } );
		ctx.input = science || walking ? NO_KEYS : this.input; // at the science station and on foot the orbit keys are off, but the game and its autopilot run
		ctx.active = ! reason; // the keys themselves are off while typing or with the chart up ( Input.enabled )
		ctx.reason = reason;
		ctx.timeM = this.timeM;
		ctx.spin = K.cpuParams.spin;
		ctx.nose = this._noseA;
		ctx.world = this.world;
		ctx.selected = this._prologue || this._travel ? - 1 : this.selected;
		ctx.warp = this.flight.warpNow; // the autopilot sizes a burn's last frame by the time a frame covers
		o.update( dt, ctx );

	}

	// The helm sets the drive level; the planet card uses auto and now for orbital time warp.
	_timeWarpApi() {

		const app = this;
		return {
			levels: WARP_LEVELS,
			get level() { return app.warpLevel; },
			get now() { return app.warp; },
			get auto() { return app.autoWarp; },
			set( x ) { let L = 1; for ( const w of WARP_LEVELS ) if ( w <= x ) L = w; app.warpLevel = L; return L; },
			setAuto( on ) { app.autoWarp = !! on; return app.autoWarp; },
		};

	}

	// Period and Comma select the forward drive level. Slash enables orbital time warp.
	_warpFrame( shipMode, walking ) {

		const inp = this.input;
		const blocked = !! ( this._prologue || this._travel || this.world.isPrologue || this._fly || this.flight.state !== 'flying' );
		if ( ! blocked ) {

			if ( inp.hit( 'Period' ) ) this.warpLevel = stepLevel( this.warpLevel, 1 );
			if ( inp.hit( 'Comma' ) ) this.warpLevel = stepLevel( this.warpLevel, - 1 );
			if ( inp.hit( 'Slash' ) ) this.autoWarp = ! this.autoWarp;

		}

		const o = this.orbit, v = o.view || {};
		const forced = this.shipControl.forced;
		const thrusting = shipMode && ( ( ! walking && this.shipControl.engine !== 0 ) || !! ( o.command && o.command.throttle > 0 ) ); // Include spool-down and autopilot burns on foot.
		const nodeInS = shipMode && v.node ? v.node.inS : NaN;
		const encounterInS = shipMode && v.closest && v.closest.encounter ? v.closest.inS : NaN;
		const held = shipMode && ! blocked && ! walking && ! o.command && ! forced && this.shipControl.engine > 0 && inp.down( 'KeyW' );
		this.flight.warpLevel = driveLevelFor( this.warpLevel, held, this.thrustCmd, nodeInS, encounterInS );
		this.warp = warpFor( {
			level: 1, auto: this.autoWarp && shipMode && ! held, autopilot: shipMode ? o.autopilot : null, flight: shipMode ? this.flight : null,
			timeRate: TIME_RATE, nodeInS, encounterInS, thrusting, blocked,
		} );
		if ( shipMode ) this.warp = this.nav.warpCap( this.warp ); // navigation's stops: near the hole, a planet's sphere, an impact, a node's burn
		this.flight.warp = shipMode ? this.warp : 1;

	}

	// W / S at the set throttle ( THROTTLE_LEVELS ), [ / ] step it, Caps Lock a tenth of it, Shift the afterburner at full; a tap fires a
	// PULSE_S pulse. Only in the pilot seat of a ship view ( never on foot, in the opening or a jump ). The autopilot's own throttle wins
	// in _flightStep while it flies ( a flight key cancels it first, OrbitGame._keys )
	_throttleFrame( dt, shipMode, walking, axes = null ) {

		const inp = this.input, c = this.thrustCmd;
		const live = shipMode && ! walking && ! this._travel && ! this._prologue;
		if ( live && inp.hit( 'BracketRight' ) ) this.setThrottle( stepThrottle( this.throttleLevel, 1 ) );
		if ( live && inp.hit( 'BracketLeft' ) ) this.setThrottle( stepThrottle( this.throttleLevel, - 1 ) );
		this._pulseW = inp.hit( 'KeyW' ) ? PULSE_S : Math.max( 0, this._pulseW - dt );
		this._pulseS = inp.hit( 'KeyS' ) ? PULSE_S : Math.max( 0, this._pulseS - dt );
		const fwd = inp.down( 'KeyW' ) || this._pulseW > 0, rev = inp.down( 'KeyS' ) || this._pulseS > 0;
		const boost = inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' ) || !! axes?.afterburner;
		c.fine = !! inp.caps && ! boost;
		c.level = boost ? 1 : this.throttleLevel * ( c.fine ? THROTTLE_FINE : 1 );
		let throttle = ( fwd ? 1 : 0 ) - ( rev ? 1 : 0 );
		if ( axes ) throttle = MathUtils.clamp( throttle + axes.throttle, - 1, 1 );
		c.throttle = live ? throttle * c.level : 0;
		c.afterburner = live && boost;

	}

	// the throttle setting ( 0.01 .. 1 ), kept for the visit
	setThrottle( v ) {

		if ( ! Number.isFinite( v ) ) return;
		this.throttleLevel = Math.min( 1, Math.max( 0.01, Math.round( v * 100 ) / 100 ) );
		try { sessionStorage.setItem( THROTTLE_KEY, String( this.throttleLevel ) ); } catch { /* storage off: this visit's value only */ }

	}

	// after ShipControl: the autopilot turns the nose to its aim and lights the plume while it burns
	_orbitSteer( dt ) {

		const c = this.orbit.command;
		if ( ! c ) { this._autoSteer.reset(); return; }
		if ( c.aim ) { this._centre = null; this._autoSteer.update( this.ship.quaternion, c.aim, dt ); } // a selection's centring turn would fight it
		if ( c.throttle > 0 ) this.ship.update( 0, { throttle: Math.max( this.ship.throttle, c.throttle ) } );

	}

	// ship modes: throttle and afterburner from the keys ( W / S / Shift, or the forced test command ), flight step,
	// the craft is drawn where the flight model puts it ( outgoing chart, world axes )
	_flightStep( dt ) {

		const f = this.flight, ship = this.ship;
		_tmp.set( 0, 0, - 1 ).applyQuaternion( ship.quaternion ).toArray( this._fwdA );
		_tmp.set( 0, 1, 0 ).applyQuaternion( ship.quaternion ).toArray( this._upA );
		const forced = this.shipControl.forced;
		const ctl = this._flightCtl;
		const onFoot = this.mode === 'cockpit' && this.cockpit && this.cockpit.walking; // walking keys never fire the engines
		ctl.throttle = forced ? forced.throttle : onFoot ? 0 : this.shipControl.engine; // The main engine keeps spooling down after key release.
		ctl.afterburner = ! onFoot && this.thrustCmd.afterburner;
		const ap = this.orbit.command; // the orbit autopilot flies: its throttle, along the nose it turns ( any flight key cancels it first )
		if ( ap && ! forced ) { ctl.throttle = ap.throttle; ctl.afterburner = ap.afterburner && ap.throttle > 0; }
		const burn = ! forced && ! ap && ! onFoot && ! ctl.throttle && ! ctl.afterburner ? this.nav.throttle( dt ) : null; // a navigation node's burn, when no one else fires
		if ( burn ) { ctl.throttle = burn; ship.update( 0, { throttle: Math.max( ship.throttle, burn ) } ); }
		f.update( dt, ctl );
		ship.position.set( f.positionOut[ 0 ], f.positionOut[ 1 ], f.positionOut[ 2 ] );

	}

	// the tracer's camera: the ship's tetrad ( at the camera position, which the chase view offsets from the
	// craft ) in ship modes, the static / ZAMO explore tetrad otherwise; fade only during the final crossing
	// off-axis projection: while the side panels are open the optical centre moves to the middle of the free gap
	// ( a shift of the projection's principal point, so the trace and the scene see the same lens ); 300 ms ease
	_lensShift( shipMode, dt ) {

		const cam = this.camera;
		const open = ! shipMode && this.ui.mode === 'explore' && ! this.ui.hidden;
		if ( open ) this._panelRects();
		const t = open && this._lensTarget ? this._lensTarget : [ 0, 0 ];
		const L = this.lens || ( this.lens = [ 0, 0 ] );
		const k = 1 - Math.exp( - Math.min( 0.1, dt ) * 11.5 ); // about 300 ms to settle
		L[ 0 ] += ( t[ 0 ] - L[ 0 ] ) * k;
		L[ 1 ] += ( t[ 1 ] - L[ 1 ] ) * k;
		if ( Math.abs( t[ 0 ] - L[ 0 ] ) < 1e-4 ) L[ 0 ] = t[ 0 ];
		if ( Math.abs( t[ 1 ] - L[ 1 ] ) < 1e-4 ) L[ 1 ] = t[ 1 ];
		cam.updateProjectionMatrix();
		const e = cam.projectionMatrix.elements;
		e[ 8 ] = - L[ 0 ]; e[ 9 ] = - L[ 1 ]; // ndc = tan * scale - e, so the axis lands at ( L0, L1 )
		cam.projectionMatrixInverse.copy( cam.projectionMatrix ).invert();

	}

	_cameraFrame( shipMode, dt ) {

		const p = this.camera.position;
		this.trace.setCameraTetrad( shipMode && ! this.nav.map.active ? this.flight.tetradAt( [ p.x, p.y, p.z ] ) : null ); // the map looks from far out: the static view
		// the crossing fade goes through the post's manual exposure: the auto exposure meters before it, so it cannot
		// brighten the dimmed frame back, and the hull fades with the sky ( Trace's `fade` uniform stays 1 )
		const T = this._travel;
		let lift = 1;
		if ( shipMode && this.world.isPrologue ) lift = T && T.prologue ? 1 + ( PROLOGUE_SHIP_EXPOSURE - 1 ) * ( 1 - T.s ) : PROLOGUE_SHIP_EXPOSURE;
		this.post.params.exposure.value = ( shipMode ? this.flight.fade ** 4 : 1 ) * ( T ? T.dim : 1 ) * lift;
		// a lit cabin is an interior, not space: meter it to a mid-grey with room to open up, the disk's peak cap still holds
		const inside = this.mode === 'cockpit';
		this.post.autoExposure.ref.value = inside ? COCKPIT_REF_LUM : SPACE_REF_LUM;
		this.post.autoExposure.max.value = inside ? COCKPIT_MAX_EXPOSURE : SPACE_MAX_EXPOSURE;
		// a star through the glass is a large bright disc the cabin's metering would blow out to a flat blob: hold its highlights lower
		this.post.autoExposure.peak.value = inside && this.world.center && this.world.center.kind === 'star' ? COCKPIT_STAR_PEAK : SPACE_PEAK;
		if ( this._travel ) { this._fovBase = this.camera.fov; this.camera.fov = this._fovBase * this._travel.mul; }
		this._lensShift( shipMode, dt );

	}

	// GPU time. performance.now around onSubmittedWorkDone includes vsync and idle time and the engine does not wrap the whole
	// frame in timestamp queries, so: sample one frame in GPU_SAMPLE_EVERY ( one promise at a time ), take the median of
	// GPU_WINDOW samples, and let _onGpuTime judge the medians over seconds.
	_trackGpu( dt ) {

		// VR: timed from the first eye's submit, and only a frame that drew an eye ( none while tracking is lost )
		if ( ! this._gpuPending && this.engine.frame % GPU_SAMPLE_EVERY === 0 && ! ( this.xr.active && ! this.xr.submitT0 ) ) {

			this._gpuPending = true;
			this._gpuStart = this.xr.active ? this.xr.submitT0 : performance.now();
			GPU.queue.onSubmittedWorkDone().then( this._onGpuDone );

		}

		this.fps = this.fps ? this.fps + ( 1 / Math.max( dt, 1e-4 ) - this.fps ) * 0.05 : 60;
		if ( this.fpsEl && this.engine.frame % 15 === 0 ) {

			this.fpsEl.textContent = `${ this.fps.toFixed( 0 ) } fps  gpu ${ ( this.gpuMs ?? 0 ).toFixed( 1 ) } ms  rung ${ this._rung }/${ this._ladder.length - 1 }  dpr ${ this.engine.renderScale.toFixed( 2 ) }  scale ${ this.renderScale.toFixed( 2 ) }  steps ${ this.trace.maxStepsRest }/${ this.trace.maxStepsMoving }`;

		}

	}

	_onGpuSample( ms ) {

		this._gpuWin[ this._gpuN ++ ] = ms;
		if ( this._gpuN < GPU_WINDOW ) return;
		this._gpuN = 0;
		this._sorted.set( this._gpuWin );
		this._sorted.sort();
		this._onGpuTime( ( this._sorted[ GPU_WINDOW / 2 - 1 ] + this._sorted[ GPU_WINDOW / 2 ] ) / 2 );

	}

	// ms: the median GPU time of the last window. Calm on purpose ( see TARGET_MS ).
	_onGpuTime( ms ) {

		this.gpuMs = ms;
		const now = performance.now();
		if ( this.xr.active ) { if ( this.adaptive ) this.xr.adapt( ms, now ); return; } // VR has its own budget and ladder ( src/xr/XR.js )
		if ( ! this.adaptive || ! ( now >= this._judgeAt ) ) return;
		if ( ! this._winStart ) this._winStart = now;
		this._winMeds.push( ms );
		// comfortably under target, and not moving: the only way back up
		if ( ms < TARGET_MS * SCALE_UP_FRAC ) { if ( ! this._underSince ) this._underSince = now; }
		else this._underSince = 0;

		let med = 0;
		if ( now - this._winStart >= SCALE_WINDOW_MS ) {

			const m = this._winMeds.slice().sort( ( a, b ) => a - b );
			med = m[ m.length >> 1 ];
			this._winMeds.length = 0;
			this._winStart = now;
			this._overRun = med > TARGET_MS ? this._overRun + 1 : 0;

		}

		const L = this._ladder, cur = this._rung, last = L.length - 1;
		let next = cur;
		if ( med > TARGET_MS * JUMP_OVER ) {

			// far over: the first rung whose internal pixels fit the time budget, at once ( 2 s apart at most )
			if ( now - this._lastScaleChange < JUMP_GAP_MS ) { this._overRun = Math.max( this._overRun, SCALE_DOWN_WINDOWS ); return; }
			const want = rungPixels( L[ cur ] ) * JUMP_AIM * TARGET_MS / med;
			next = L.findIndex( ( r, i ) => i > cur && rungPixels( r ) <= want );
			if ( next < 0 ) next = last;

		} else {

			if ( now - this._lastScaleChange < SCALE_GAP_MS ) return;
			if ( this._overRun >= SCALE_DOWN_WINDOWS ) next = Math.min( last, cur + 1 );
			else if ( med > 0 && med < TARGET_MS * JUMP_UP_UNDER && cur > 0 ) {

				// far under: up to the best rung that should still fit
				const want = rungPixels( L[ cur ] ) * JUMP_UP_AIM * TARGET_MS / med;
				const i = L.findIndex( ( r, k ) => k < cur && rungPixels( r ) <= want );
				next = i >= 0 ? i : cur - 1;

			}
			else if ( this._underSince && now - this._underSince >= SCALE_UP_MS ) next = Math.max( 0, cur - 1 );

		}

		if ( next === cur ) return;
		this._applyRung( next );
		this._lastScaleChange = now;
		this._overRun = 0;
		this._underSince = 0;
		this._winMeds.length = 0;
		this._winStart = now;

	}

}

function loadThrottle() {

	try { const v = Number( sessionStorage.getItem( THROTTLE_KEY ) ); return v > 0 && v <= 1 ? v : THROTTLE_DEFAULT; } catch { return THROTTLE_DEFAULT; }

}

// the next level up ( dir 1 ) or down from v
export function stepThrottle( v, dir ) {

	const L = THROTTLE_LEVELS;
	if ( dir > 0 ) return L.find( ( x ) => x > v + 1e-6 ) ?? L[ L.length - 1 ];
	for ( let i = L.length - 1; i >= 0; i -- ) if ( L[ i ] < v - 1e-6 ) return L[ i ];
	return L[ 0 ];

}
