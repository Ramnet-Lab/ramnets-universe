import { Vector3 } from '../engine/index.js';

// Cockpit layout, in the ship's own space (metres, +X starboard, +Y up, forward = -Z). The pilot's eye is the
// origin of this space (COCKPIT_EYE = 0,0,0), so every number below is "relative to the eye". The helm console's
// screens are placed by angle and distance from the eye ( HELM ), and the console's facets are built round them.

export const DEG = Math.PI / 180;
export const DASH_DROP = 0.33; // screenQuads() returns the helm quads this much high; its callers lower them by it
export const WIND_R = 3.2; // metres: the windshield sits on a sphere around the eye

// windshield opening in angle space ( yaw, elevation ) degrees, counter-clockwise: bottom left, bottom middle,
// bottom right, top right, top middle, top left; r = corner rounding in degrees
export const WINDOW = [
	{ p: [ - 48, - 12 ], r: 5 },
	{ p: [ 0, - 17 ], r: 30 },
	{ p: [ 48, - 12 ], r: 5 },
	{ p: [ 56, 33 ], r: 14 },
	{ p: [ 0, 41 ], r: 30 },
	{ p: [ - 56, 33 ], r: 14 },
];

// The view for a given aspect: 80 degrees vertical on landscape, widened on squarer portrait so the windshield keeps a
// usable width, and on a phone ( aspect <= 0.55 ) tightened to PHONE_FOV and tilted down, so the cabin ceiling drops out
// and the lowered console ( CockpitBuild DASH_DROP ) comes in: the window band and the hole in the upper half, the screen
// stack, the worlds screen included, in the lower half.
export const PHONE_FOV = 76, PHONE_PITCH = - 7 * Math.PI / 180;
export function cockpitView( aspect ) {

	const a = Math.min( 1, aspect || 1 );
	const wide = Math.min( 105, 2 * Math.atan( Math.tan( 40 * Math.PI / 180 ) / a ) * 180 / Math.PI );
	let p = Math.min( 1, Math.max( 0, ( 0.9 - a ) / 0.35 ) );
	p = p * p * ( 3 - 2 * p );
	return { fov: wide + ( PHONE_FOV - wide ) * p, pitch: PHONE_PITCH * p };

}

// angle -> unit direction
export function dirOf( yawDeg, elevDeg, out = new Vector3() ) {

	const t = yawDeg * DEG, p = elevDeg * DEG;
	return out.set( Math.sin( t ) * Math.cos( p ), Math.sin( p ), - Math.cos( t ) * Math.cos( p ) );

}

// ---- the helm console ( CockpitBuild buildHelm ): a faceted binnacle on the centre line and two wing pods yawed in toward the
// seat. Each screen sits on its own facet: it faces the eye in plan ( the wing screens are turned in toward the seat ), and is
// tilted back past facing the eye by `tilt` degrees, so its top edge stands farther away than its bottom edge, like an instrument
// binnacle. Spec: [ yaw ( + starboard ), elevation of the centre, distance from the eye, width, tilt ] in degrees and metres, in
// the console's final eye space ( the seated eye is the origin, the floor at FLOOR_Y ); the height follows the canvas aspect.
// The centre stack keeps within about 17 degrees of the bow so the phone's narrow seated view holds it whole. The wings stand
// far enough out that their inner bottom corners clear the binnacle's narrowed desk, and no farther, since the chair's arms
// cover their outer bottom corners beyond about 36 degrees; the clocks strip's top edge stays 4 degrees under the window sill.
export const FLOOR_Y = - 1.66;
export const HELM = {
	clocks: [ 0, - 17.2, 1.02, 0.44, 28 ],
	nav: [ 0, - 25.6, 0.90, 0.44, 22 ],
	worlds: [ 0, - 38.4, 0.80, 0.34, 24 ],
	flight: [ - 36, - 35, 0.90, 0.37, 22 ],
	galaxy: [ 36, - 35, 0.90, 0.365, 22 ],
};
export const HELM_KEYS = [ 'clocks', 'nav', 'worlds', 'flight', 'galaxy' ];

// the console screens' canvas sizes ( layout px ): the screens contract. Each quad takes its canvas' aspect.
export const CANVAS = {
	worlds: [ 1032, 480 ], nav: [ 1016, 296 ], flight: [ 616, 352 ], galaxy: [ 600, 344 ], clocks: [ 1192, 248 ], mars: [ 960, 320 ],
};

// a helm screen's quad in final eye space: centre, right, up, normal ( unit ), size
export function helmQuad( k ) {

	const [ yd, ed, dist, w, tilt ] = HELM[ k ];
	const t = yd * DEG, p = ed * DEG, ne = - p + tilt * DEG; // the normal's elevation: toward the eye, then tilted back
	const center = dirOf( yd, ed ).multiplyScalar( dist );
	const normal = new Vector3( - Math.sin( t ) * Math.cos( ne ), Math.sin( ne ), Math.cos( t ) * Math.cos( ne ) );
	const right = new Vector3( Math.cos( t ), 0, Math.sin( t ) );
	const up = new Vector3().crossVectors( normal, right ).normalize();
	return { center, right, up, normal, w, h: w * CANVAS[ k ][ 1 ] / CANVAS[ k ][ 0 ] };

}

// TARS ( the MARS name stays for the code that imports it ): the robot docked at the starboard wing of the helm, turned to face the
// pilot. He stands 1.7 m from the eye, 43 degrees right of the bow, inside the seated view and next to the console. His size is his
// model's ( public/tars/tars.glb, tools/tars/build_tars.py ): four bars 0.218 m wide with 12.5 mm seams, 1.83 m tall, 0.23 m deep,
// each split at the hinge, 45 % of the height up. His display is the model's dark window high on the two inner bars, 0.3 x 0.1 m.
export const MARS = {
	h: 1.83, d: 0.23, slab: 0.218, gap: 0.0125,
	hinge: 1.83 * 0.45, // the hinge between each bar's halves: the hip axle he walks on ( src/mars/MarsGait.js )
	base: new Vector3( 1.2, - 1.66, 0.15 ), // at the pilot's starboard shoulder, a little aft: out of the forward view ( 1.83 m tall )
	normal: new Vector3(),
	right: new Vector3(),
	screen: { y: 1.72, w: 0.3, h: 0.1 }, // the display's centre over the floor and its size ( metres )
	// the dock's two guide posts ( ShipGeometry ): x either side of his centre line, back behind it, r their half thickness. Nothing
	// spans between them, so he can back out of the dock and walk in again ( src/mars/MarsBody.js ); his bars span +-0.455 m
	post: { x: 0.52, back: 0.15, r: 0.035 },
};
MARS.normal.set( - MARS.base.x, 0, - MARS.base.z ).normalize();
MARS.right.set( MARS.normal.z, 0, - MARS.normal.x );
MARS.pitch = MARS.slab + MARS.gap;

// ghzgod's rack: the face of the forward cabinet in the starboard systems bay ( ShipGeometry ), in hull metres, facing the aisle
// ( -X ). It is not one of the six console screens ( screenQuads ): the cockpit adds it as its own canvas quad ( GhzRackScreen ).
export const GHZ_RACK = { x: 3.327, z: 8.0, y0: - 0.80, w: 0.90, h: 2.12 };
// the owner's own rack, RAMNET-01: the same cabinet in the next bay aft, on the same wall ( the same screen, his orange )
export const RAMNET_RACK = { ...GHZ_RACK, z: 9.05 };
export function ghzRackQuad( seat, R = GHZ_RACK ) {

	return {
		center: new Vector3( R.x - seat.x, R.y0 + R.h / 2 - seat.y, R.z - seat.z ),
		right: new Vector3( 0, 0, 1 ), up: new Vector3( 0, 1, 0 ), normal: new Vector3( - 1, 0, 0 ), w: R.w, h: R.h,
	};

}

export function ramnetRackQuad( seat ) { return ghzRackQuad( seat, RAMNET_RACK ); }

export function screenQuads() {

	// the helm's screens, raised by DASH_DROP: the callers ( buildCockpitGeometry, CabinLights, ShipInteriorLighting ) lower every
	// console quad by it, a contract kept from when the dash was authored above its final height
	const q = {};
	for ( const k of HELM_KEYS ) {

		q[ k ] = helmQuad( k );
		q[ k ].center.y += DASH_DROP;

	}

	// TARS' display: the window across the seam of his two inner bars, just proud of their faces ( its canvas has the window's 3 : 1 )
	const c = MARS.base.clone().addScaledVector( MARS.normal, MARS.d / 2 + 0.003 );
	c.y = MARS.base.y + MARS.screen.y;
	q.mars = { center: c, right: MARS.right.clone(), up: new Vector3( 0, 1, 0 ), normal: MARS.normal.clone(), w: MARS.screen.w, h: MARS.screen.h };
	return q;

}

// amber lamp clusters on the helm's facets, in a screen's own frame: x, y metres from its centre along its right and up axes
// ( the first lamp's centre ), cols x rows at pitch metres
export const LAMPS = [
	{ on: 'nav', x: 0.255, y: 0.033, cols: 1, rows: 4, pitch: 0.022, seed: 1 },
	{ on: 'nav', x: - 0.255, y: 0.033, cols: 1, rows: 4, pitch: 0.022, seed: 2 },
	{ on: 'worlds', x: - 0.12, y: - 0.112, cols: 9, rows: 1, pitch: 0.03, seed: 3 },
	{ on: 'flight', x: - 0.12, y: - 0.147, cols: 9, rows: 1, pitch: 0.03, seed: 4 },
	{ on: 'galaxy', x: - 0.12, y: - 0.147, cols: 9, rows: 1, pitch: 0.03, seed: 5 },
];

// The cartography table: a pool-table sized slab on the centre line aft of the pilot chair, its long side across the ship, with
// a hologram of the current system ( or the galaxy ) over its whole playing surface ( src/cockpit/HoloTable.js ). base is the
// floor point under its centre ( eye space, like MARS ); yaw turns the table's frame about the vertical; top the height of the
// playing surface above the floor; w and l the playing surface across ( frame x ) and along ( frame z, the long rails ); rail the width of the lit rails round it, standing railH proud of the surface.
// The hologram fills the volume over the surface: from volBot above it up to volTop, which is the cabin's clearance over the
// table ( ceil, measured from the cabin geometry: test/holotable.js checks it ) less 0.3 m. Its content sits round a view
// centre at mid height, tilted to face whoever stands at a rail; FIT puts the farthest thing fitR from that centre. Table
// metres are measured from holoY above the surface ( the buttons' panels and labels stand up to holoUp ). Everything else about the table ( geometry, walk obstacle, hologram, buttons ) is
// derived from these numbers, so moving the table means editing only this.
export const HOLO_TABLE = {
	base: new Vector3( 0, - 1.66, 3.3 ), // hull ( 0, -0.95, -0.1 ): the 3.2 x 2.2 m spot the floor plan keeps clear aft of the chair
	yaw: Math.PI / 2, // the table's own frame turned about the vertical: its long axis ( frame z ) runs across the ship
	top: 0.88, w: 1.4, l: 2.5, rail: 0.14, railH: 0.035,
	holoY: 0.2, holoUp: 0.36, ceil: 2.36, volBot: 0.03, volTop: 2.06, fitR: 0.95,
};

// ---- cabin light placement ( src/cockpit/CabinLights.js ). Hull metres ( ShipGeometry's frame, not the eye's ), like the
// geometry the lights belong to; CabinLights converts them to the eye frame.
// The rooms of the deck as boxes [ x0, z0, x1, z1 ]: a light only reaches the room it hangs in ( the cheap stand-in for
// shadows through the bulkheads ). Door lights reach either side of their door instead ( CabinLights ).
export const CABIN_ROOMS = {
	bridge: [ - 12.5, - 8.7, 12.5, 5.8 ],
	corridor: [ - 1.5, 5.8, 1.5, 17.6 ],
	crew: [ - 4.6, 5.8, - 1.5, 13.8 ],
	systems: [ 1.5, 5.8, 4.6, 12.45 ],
	portStore: [ - 4.6, 13.8, - 1.5, 17.6 ], // the head
	stbdStore: [ 1.5, 12.45, 4.6, 17.6 ], // the galley vestibule, which reaches forward to the mess archway
	engineering: [ - 7.5, 17.6, 7.5, 23.4 ], // the whole aft spine, the old aft common room included
	aft: [ 0, 23.4, 0, 23.4 ], // merged into engineering: kept, empty, so the surface rooms keep their numbering
	quarters: [ - 12.5, 5.8, - 4.6, 15.4 ], // under the dome, out to the rim
	mess: [ 4.6, 5.8, 12.5, 15.4 ],
};
export const CABIN_ROOM_Y = [ - 1.2, 2.6 ]; // floor to dome, hull metres

// Small practical lights that are not CABIN_LIGHTS strips: a, b the ends ( a point light has a = b ), col linear rgb,
// k strength, n the side it faces ( one-sided ), soft the near-field softening in m^2, range m.
// The amber floor lamps along both aisles, as one strip per room ( ShipGeometry lays them every 0.85 m at x = +-1.12, from the bow to the end of the corridor ).
const AISLE = [ [ - 6.4, 5.6 ], [ 5.9, 17.5 ] ];
const AMBER = [ 1.0, 0.44, 0.055 ];
export const CABIN_PRACTICALS = [
	...AISLE.flatMap( ( [ z0, z1 ] ) => [ - 1, 1 ].map( ( sx ) => ( { a: [ sx * 1.12, - 0.94, z0 ], b: [ sx * 1.12, - 0.94, z1 ], col: AMBER, k: 0.22, n: [ 0, 1, 0 ], soft: 0.08, range: 1.8 } ) ) ),
	// the systems workbench's row ( its last bay: the two forward bays are the racks )
	{ a: [ 3.33, 0.02, 10.1 ], b: [ 3.33, 0.02, 11.15 ], col: AMBER, k: 0.25, n: [ - 1, 0, 0 ], soft: 0.06, range: 2.0 },
	// ghzgod's rack: the status LEDs above its face blink green while the walker is near ( Cockpit GHZ_NEAR )
	{ a: [ 3.30, 1.36, 7.7 ], b: [ 3.30, 1.36, 8.3 ], col: [ 0.25, 1.0, 0.45 ], k: 0.35, n: [ - 1, 0, 0 ], soft: 0.04, range: 2.2, led: 'ghz' },
	// and RAMNET-01's, beside it
	{ a: [ 3.30, 1.36, 8.75 ], b: [ 3.30, 1.36, 9.35 ], col: [ 0.25, 1.0, 0.45 ], k: 0.35, n: [ - 1, 0, 0 ], soft: 0.04, range: 2.2, led: 'ramnet' },
];

// ---- the science station: a second seat on the bridge's starboard side, abeam of the helm ( src/science/ScienceDeck.js paints its
// holograms, src/science/HoloDesk.js projects them ). Its own frame: base is the floor point under the chair's swivel ( eye space,
// like MARS ), yaw turns the station's forward from the bow toward starboard ( radians ). In that frame x runs to the station's
// right, y up and z back ( toward the chair's back ), so the operator faces -z. The station stands 3.3 m to starboard and a little
// aft of the pilot, about 85 degrees off the bow as the pilot sees it: clear of the forward and starboard-forward panes and of Mars
// ( 43 degrees, 1.7 m ). It is the holo browser's mirror across the bridge: a smoked glass desk, and over its far half three
// projected panes arced round the operator ( SPECTROGRAPH left, EO/IR ahead, RADIO right ), each fed by its own projector bar on
// the desk's back edge; nearer, the TARGET strip raked up off the glass in front of the bars, and nearest a control pad of light
// where the hands rest. Panes are [ yaw from the seated eye ( + right ), elevation of the centre, horizontal distance, width ]
// in degrees and metres, upright and facing the eye; target is [ yaw, rake off the desk, distance of its lower edge, width ];
// pad lies flat: [ yaw, -, distance of its centre, width ]. Canvas sizes are ScienceDeck's ( layout px ); each quad takes its
// canvas' aspect.
export const SCIENCE_STATION = {
	base: new Vector3( 3.35, - 1.66, 0.55 ), // hull ( 3.35, -0.95, -2.85 )
	yaw: 22 * DEG,
	eye: new Vector3( 0, 1.66, - 0.2 ), // the seated eye, station frame: the pilot's height over the floor, 0.2 m ahead of the swivel
	deskY: 0.8, deskIn: 0.34, deskOut: 1.12, deskSpan: 60 * DEG, // desk top over the floor ( the browser's height ); the arc's radii round the eye, half span
	pitch: - 12 * DEG, // the seated head's rest pitch: the EO/IR pane whole, the target strip and the pad a glance down
	yawLim: 72 * DEG, pitchMin: - 55 * DEG, pitchMax: 40 * DEG, // the seated head's turn about its rest
	sitR: 1.9, // m: F within this of the swivel ( on foot ) sits here instead of at the helm
	canvas: { spectrum: [ 640, 360 ], eoir: [ 400, 400 ], radio: [ 640, 360 ], target: [ 640, 120 ], pad: [ 1400, 400 ] },
	screens: {
		spectrum: [ - 47, - 4, 1.0, 1.04 ],
		eoir: [ 0, - 4, 1.0, 0.64 ],
		radio: [ 47, - 4, 1.0, 1.04 ],
		target: [ 0, 30, 0.67, 1.0 ],
		pad: [ 0, 0, 0.515, 1.0 ],
	},
	panes: [ 'spectrum', 'eoir', 'radio' ], // the upright holograms, each with its projector bar, beam and scrim
	projector: 1.0, // the projector bars' distance from the eye along the desk's back, behind the target strip's top
	bars: { spectrum: [ - 44, 0.12 ], eoir: [ 0, 0.3 ], radio: [ 44, 0.12 ] }, // each bar's yaw ( degrees ) and half length ( m )
	dish: [ 66, - 30, 0.62 ], // the radio telescope's alignment model, on the desk's right wing: yaw, elevation, distance
};
export const SCIENCE_KEYS = [ 'spectrum', 'eoir', 'radio', 'target', 'pad' ];

// the station's frame: forward, right, back ( unit, eye space ) and a station-frame point -> eye space
export function scienceFrame() {

	const a = SCIENCE_STATION.yaw;
	const right = new Vector3( Math.cos( a ), 0, Math.sin( a ) ), back = new Vector3( - Math.sin( a ), 0, Math.cos( a ) );
	const up = new Vector3( 0, 1, 0 );
	const at = ( x, y, z, out = new Vector3() ) => out.copy( SCIENCE_STATION.base ).addScaledVector( right, x ).addScaledVector( up, y ).addScaledVector( back, z );
	return { right, up, back, at };

}

// a point on the operator's arc: yaw, elevation ( degrees ), distance from the seated eye -> station frame [ x, y, z ]
export function scienceArc( yawDeg, elevDeg, r ) {

	const e = SCIENCE_STATION.eye, t = yawDeg * DEG, p = elevDeg * DEG;
	return [ e.x + r * Math.sin( t ) * Math.cos( p ), e.y + r * Math.sin( p ), e.z - r * Math.cos( t ) * Math.cos( p ) ];

}

// the science holograms' quads, eye space, keyed 'sci_' + name: the panes upright facing the eye, the target strip raked off the
// desk toward the eye, the pad flat on the desk
export function scienceQuads() {

	const F = scienceFrame(), S = SCIENCE_STATION, e = S.eye, q = {};
	const horiz = ( t ) => new Vector3().addScaledVector( F.right, Math.sin( t ) ).addScaledVector( F.back, - Math.cos( t ) ).normalize(); // away from the eye
	for ( const k of S.panes ) {

		const [ yd, ed, r, w ] = S.screens[ k ], [ cw, ch ] = S.canvas[ k ], t = yd * DEG, h = w * ch / cw;
		const center = F.at( e.x + r * Math.sin( t ), e.y + r * Math.tan( ed * DEG ), e.z - r * Math.cos( t ) );
		const normal = horiz( t ).negate();
		const right = new Vector3().crossVectors( F.up, normal ).normalize();
		q[ 'sci_' + k ] = { center, right, up: F.up.clone(), normal, w, h };

	}
	{

		const [ yd, rake, r, w ] = S.screens.target, [ cw, ch ] = S.canvas.target, t = yd * DEG, h = w * ch / cw, a = rake * DEG;
		const away = horiz( t ), right = new Vector3().crossVectors( away, F.up ).normalize();
		// up runs from the lower edge ( on the desk, near ) up and away; the face leans back toward the eye
		const up = away.clone().multiplyScalar( Math.cos( a ) ).addScaledVector( F.up, Math.sin( a ) ).normalize();
		const normal = new Vector3().crossVectors( right, up ).normalize();
		const lo = F.at( e.x + r * Math.sin( t ), S.deskY + 0.004, e.z - r * Math.cos( t ) );
		q.sci_target = { center: lo.addScaledVector( up, h / 2 ), right, up, normal, w, h };

	}
	{

		const [ yd, , r, w ] = S.screens.pad, [ cw, ch ] = S.canvas.pad, t = yd * DEG, h = w * ch / cw;
		const center = F.at( e.x + r * Math.sin( t ), S.deskY + 0.002, e.z - r * Math.cos( t ) );
		const away = horiz( t ), right = new Vector3().crossVectors( away, F.up ).normalize();
		q.sci_pad = { center, right, up: away, normal: F.up.clone(), w, h };

	}

	return q;

}

// a projector bar's ends, eye space, on the desk top: a straight bar on the desk's back edge under its pane, square to the pane
export function scienceBar( k ) {

	const S = SCIENCE_STATION, F = scienceFrame(), e = S.eye, [ yd, hw ] = S.bars[ k ], t = yd * DEG, r = S.projector;
	const c = F.at( e.x + r * Math.sin( t ), S.deskY + 0.03, e.z - r * Math.cos( t ) );
	const right = new Vector3().addScaledVector( F.right, Math.cos( t ) ).addScaledVector( F.back, Math.sin( t ) ).normalize();
	return [ c.clone().addScaledVector( right, - hw ), c.clone().addScaledVector( right, hw ) ];

}

// the seated eye ( eye space ) and the station's forward yaw for the head ( radians, the cockpit's yaw sign: + turns left )
export function scienceSeat() {

	return { eye: scienceFrame().at( SCIENCE_STATION.eye.x, SCIENCE_STATION.eye.y, SCIENCE_STATION.eye.z ), yaw: - SCIENCE_STATION.yaw };

}

// ---- the holo browser: a third seat, on the bridge's port side abeam of the helm, the science station's mirror ( src/cockpit/HoloBrowser.js
// builds it ). Its own frame, as SCIENCE_STATION's: base is the floor point under the chair's swivel ( eye space ), yaw turns the
// station's forward from the bow ( negative: toward port ); x runs to the operator's right, y up, z back, the operator faces -z. On the
// desk lies the projected keyboard ( key legends lit on the desk top itself ); over the desk's far half floats the browser pane, a
// hologram fed by a projector bar along the desk's back edge. Quads are [ yaw from the seated eye ( + right ), elevation of the centre,
// horizontal distance, width ] in degrees and metres; the pane faces the eye, the keyboard lies flat on the desk. Agreed with the
// stations and bridge-life workers: the box hull x -5.0 .. -1.8, z -4.4 .. -1.5 stays clear for it, up to 2.2 m.
export const HOLO_BROWSER = {
	base: new Vector3( - 3.35, - 1.66, 0.55 ), // hull ( -3.35, -0.95, -2.85 )
	yaw: - 22 * DEG,
	eye: new Vector3( 0, 1.66, - 0.2 ),
	deskY: 0.8, deskIn: 0.34, deskOut: 1.02, deskSpan: 48 * DEG,
	pitch: - 16 * DEG, // the seated head's rest: the whole pane in view, the keyboard a glance down
	yawLim: 72 * DEG, pitchMin: - 55 * DEG, pitchMax: 40 * DEG,
	sitR: 1.9, // m: F within this of the swivel ( on foot ) sits here
	canvas: { pane: [ 1536, 800 ], keys: [ 1120, 400 ] },
	pane: [ 0, - 8, 0.95, 1.75 ], // [ yaw, elevation ( degrees ), distance, width ]: a wide sheet filling the view from the chair, its text large
	keys: [ 0, 0, 0.6, 0.5 ], // elevation unused: the keyboard lies on the desk top, a hand's reach from its edge, a real keyboard's size
	projector: 1.0, // the projector bar's distance from the eye ( its centre line at 0.9 of this ), along the desk's back
};
export const BROWSER_KEYS = [ 'pane', 'keys' ];

export function browserFrame() {

	const a = HOLO_BROWSER.yaw;
	const right = new Vector3( Math.cos( a ), 0, Math.sin( a ) ), back = new Vector3( - Math.sin( a ), 0, Math.cos( a ) );
	const up = new Vector3( 0, 1, 0 );
	const at = ( x, y, z, out = new Vector3() ) => out.copy( HOLO_BROWSER.base ).addScaledVector( right, x ).addScaledVector( up, y ).addScaledVector( back, z );
	return { right, up, back, at };

}

// the pane's and the keyboard's quads, eye space, keyed 'web_' + name
export function browserQuads() {

	const B = HOLO_BROWSER, F = browserFrame(), e = B.eye, q = {};
	{

		const [ yd, ed, r, w ] = B.pane, [ cw, ch ] = B.canvas.pane, t = yd * DEG, h = w * ch / cw;
		const center = F.at( e.x + r * Math.sin( t ), e.y + r * Math.tan( ed * DEG ), e.z - r * Math.cos( t ) );
		const normal = new Vector3().addScaledVector( F.right, - Math.sin( t ) ).addScaledVector( F.back, Math.cos( t ) ).normalize();
		const right = new Vector3().crossVectors( F.up, normal ).normalize();
		q.web_pane = { center, right, up: F.up.clone(), normal, w, h };

	}
	{

		const [ yd, , r, w ] = B.keys, [ cw, ch ] = B.canvas.keys, t = yd * DEG, h = w * ch / cw;
		const center = F.at( e.x + r * Math.sin( t ), B.deskY + 0.002, e.z - r * Math.cos( t ) );
		const away = new Vector3().addScaledVector( F.right, Math.sin( t ) ).addScaledVector( F.back, - Math.cos( t ) ).normalize();
		const right = new Vector3().crossVectors( away, F.up ).normalize();
		q.web_keys = { center, right, up: away, normal: F.up.clone(), w, h };

	}

	return q;

}

// ---- the crew lounge's film screen ( src/cockpit/LoungeScreen.js builds it ): a wall screen on the lounge's inboard wall ( the
// corridor partition, its lounge face at hull x -1.56 ), centred on the wall's clear run from the forward bulkhead ( z 5.8 ) to the
// lounge's door ( z 12.4 ), facing the sofa across the room. It shows the Quantum Link's YouTube session ( the relay's site set
// 'youtube' ). Hull metres. The canvas is the picture ( the relay's 16 : 9 viewport, scaled ) over a control strip; its height on
// the wall follows the canvas's aspect.
export const LOUNGE_SCREEN = {
	x: - 1.56, z: 9.1, y: 0.5, // the picture's centre on the wall face ( a seated eye's height: hull y 0.5 )
	w: 3.0, // m across
	canvas: [ 1280, 768 ], strip: 48, // px: the whole canvas, and the control strip along its bottom
	page: [ 960, 540 ], // the relay's viewport: YouTube's one-column watch page, the player on top
	bezel: 0.045, depth: 0.05, // m: the frame round the glass, and how far the glass stands off the wall
	gain: 0.6, // the glass's brightness ( screenMaterial's gain; the dashboards' 1.35 blooms a film's whites in the dim lounge )
	room: CABIN_ROOMS.crew, // the lounge: the screen is used, and heard in full, inside it
	// the sofa's five seats ( src/ship/interior/seating.js ): the seated eye over each seat's pan, leaning back, at hull x
	eyeX: - 4.05, eyeY: 0.5, baseX: - 3.75, standX: - 2.85,
	sitR: 1.3, // m: F with the feet within this of a seat's base sits in it ( the nearest: Cockpit._seatBeside )
	yawLim: 80 * DEG, pitchMin: - 45 * DEG, pitchMax: 35 * DEG,
};
export const LOUNGE_KEY = 'tv_screen'; // the cockpit screen's key ( Cockpit.mountHolo, prefix 'tv_' )

// the screen's glass, hull metres: x the glass's plane ( a little off the wall ), y and z the whole canvas's centre ( the picture's
// sits above it by half the strip ), w and h its size. Its housing is part of the lounge's dressing ( src/ship/BridgeProps.js )
export function loungeScreenRect() {

	const L = LOUNGE_SCREEN, [ cw, ch ] = L.canvas, h = L.w * ch / cw, ph = L.w * L.page[ 1 ] / L.page[ 0 ];
	return { x: L.x - L.depth, y: L.y + ph / 2 - h / 2, z: L.z, w: L.w, h };

}

// the screen's quad, eye space ( as the cockpit's screens: hull minus SEAT ), facing the sofa ( -x )
export function loungeScreenQuad() {

	const r = loungeScreenRect();
	return {
		center: new Vector3( r.x, r.y - 0.71, r.z + 3.4 ), // hull to eye: SEAT ( 0, 0.71, -3.4 ) subtracted
		right: new Vector3( 0, 0, 1 ), up: new Vector3( 0, 1, 0 ), normal: new Vector3( - 1, 0, 0 ), w: r.w, h: r.h, // facing starboard, aft is to the right
	};

}

// the sofa's seats for the cockpit ( Cockpit.addSeat specs, eye space ), keyed 'lounge0' .. 'lounge4' from forward aft
export function loungeSeats( zs ) {

	const L = LOUNGE_SCREEN, out = {};
	const eye = ( x, y, z ) => new Vector3( x, y - 0.71, z + 3.4 );
	zs.forEach( ( z, i ) => {

		const e = eye( L.eyeX, L.eyeY, z );
		// the head's rest: turned to the picture's centre ( forward is ( -sin yaw, 0, -cos yaw ): facing +x is yaw -90 degrees )
		const dx = L.x - L.eyeX, dz = L.z - z;
		const yaw = Math.atan2( - dx, - dz ), pitch = Math.atan2( L.y - L.eyeY, Math.hypot( dx, dz ) );
		out[ 'lounge' + i ] = { eye: e, yaw, pitch, yawLim: L.yawLim, pitchMin: L.pitchMin, pitchMax: L.pitchMax,
			base: eye( L.baseX, - 0.95, z ), sitR: L.sitR, nearR: L.sitR, standAt: eye( L.standX, - 0.95, z ), room: L.room, lounge: true };

	} );
	return out;

}

export function browserSeat() {

	return { eye: browserFrame().at( HOLO_BROWSER.eye.x, HOLO_BROWSER.eye.y, HOLO_BROWSER.eye.z ), yaw: - HOLO_BROWSER.yaw };

}

// ---- the crew stations ( src/cockpit/Stations.js builds them, src/cockpit/stations/* paints their screens ): one continuous desk round
// the aft half of the bridge's perimeter, each side running along the aft bulkhead from the door frame, turning the corner on a fillet
// and following the glass forward under the sill, with working positions along it. Hull metres ( ShipGeometry's frame: floor y -0.95,
// the aft bulkhead's face at z 5.74, the bridge disc centred on ( 0, 3.8 ) ), mirrored about x = 0.
//   desk     x0: the door end ( |x| ), front: the desk's front edge along the bulkhead ( z ), r: its front edge's radius along the glass,
//            fillet: the corner's radius in plan, endDeg: where the run stops forward ( degrees from the bow, about the disc centre ),
//            top / depth at the bulkhead ( a standing-height workstation ) and along the glass ( under the 0.83 m sill )
//   list     the positions: wall ones sit on a tall crew stool facing the bulkhead ( x: hull x of the position ); glass ones sit
//            on a low stool facing out through the glass ( deg: the ring angle, + starboard ). key: the station ( its cockpit
//            screens are 'crew_' + key + '_' + pane id, src/cockpit/stations/* gives each station's panes and pad )
//   pane     the nominal centre pane ( the default for a station that gives no config, the task light's and the tests' reference )
// The seated eye is eyeH over the floor ( a position may set its own ); the head rests pitched down by pitch ( degrees ).
export const STATIONS = {
	seat: [ 0, 0.71, - 3.4 ], floor: - 0.95, wall: 5.74, centre: [ 0, 3.8 ], // ShipGeometry SEAT, CAB.floor, the bulkhead, DISC ( test/stations checks )
	desk: { x0: 2.1, front: 4.84, r: 11.2, fillet: 1.4, endDeg: 70, aftTop: 0.98, aftDepth: 0.9, splash: 0.4, sideTop: 0.7, sideDepth: 1.0 },
	eyeH: 1.66, nearR: 3.4, sitR: 1.25,
	canvas: [ 720, 400 ],
	pane: { canvas: [ 1536, 800 ], w: 1.3, yaw: 0, elev: - 5, dist: 0.95 },
	stool: { z: 4.3, r: 0.27, inboard: 0.5 }, // the crew stool's swivel ( z, wall ), footprint radius, and inboard of the glass desk's edge
	bay: 1.3, // m either side of a position's centre its panes may reach
	yawLim: 70, pitchMin: - 60, pitchMax: 35, // the head's turn about its rest at a station ( degrees )
	list: [
		{ key: 'eng', name: 'ENGINEERING', kind: 'wall', x: - 5.6, pitch: - 10 },
		{ key: 'nav', name: 'NAVIGATION', kind: 'wall', x: - 8.7, pitch: - 10 },
		{ key: 'comms', name: 'COMMS', kind: 'wall', x: 5.6, pitch: - 10 },
		{ key: 'survey', name: 'SURVEY', kind: 'wall', x: 8.7, pitch: - 10 },
		{ key: 'archive', name: 'ARCHIVE', kind: 'glass', deg: 80, pitch: - 6, eyeH: 1.22, pane: { elev: 2 } }, // seated low: the pane at eye level
	],
};

// a crew position's frame, hull metres: eye ( the seated eye ), base ( the floor point under it, the stool's swivel ), forward ( unit,
// the way the operator faces ), right ( unit, the operator's right ), yaw ( the cockpit head's yaw for that facing: + turns left ), top
// ( the desk top over the floor there ), and quad: its nominal centre pane ( paneQuad of STATIONS.pane )
export function stationPose( st ) {

	const S = STATIONS, F = S.floor, up = new Vector3( 0, 1, 0 );
	let base, forward, yaw, top;
	if ( st.kind === 'wall' ) {

		base = new Vector3( st.x, F, S.stool.z ); forward = new Vector3( 0, 0, 1 ); yaw = Math.PI; top = S.desk.aftTop;

	} else {

		const a = st.deg * DEG, [ ox, oz ] = S.centre;
		forward = new Vector3( Math.sin( a ), 0, - Math.cos( a ) );
		base = new Vector3( ox, F, oz ).addScaledVector( forward, S.desk.r - S.stool.inboard ); yaw = - a; top = S.desk.sideTop;

	}

	const eye = base.clone().setY( F + ( st.eyeH ?? S.eyeH ) ), right = new Vector3().crossVectors( forward, up );
	const pose = { eye, base, forward, right, yaw, top };
	pose.quad = paneQuad( pose, { ...S.pane, ...st.pane } );
	return pose;

}

// a projected pane about a position's eye ( hull metres, or any frame the pose is in ): yaw ( degrees, + to the operator's right ), elev
// ( degrees, its centre over eye level ), dist ( m, eye to centre ), w ( m ), canvas [ w, h ] px, tilt ( degrees laid back, optional ),
// face ( degrees, optional: the way it faces, + turned to the operator's right; by default straight at the eye, face = yaw ).
// Upright: { center, right, up, normal, w, h }
export function paneQuad( pose, p ) {

	const y = ( p.yaw || 0 ) * DEG, e = ( p.elev || 0 ) * DEG, t = ( p.tilt || 0 ) * DEG, yf = ( p.face ?? p.yaw ?? 0 ) * DEG, Y = new Vector3( 0, 1, 0 );
	const f = pose.forward, r = pose.right;
	const at = ( a ) => f.clone().multiplyScalar( Math.cos( a ) * Math.cos( e ) ).addScaledVector( r, Math.sin( a ) * Math.cos( e ) ).addScaledVector( Y, Math.sin( e ) );
	const center = pose.eye.clone().addScaledVector( at( y ), p.dist );
	const right = r.clone().multiplyScalar( Math.cos( yf ) ).addScaledVector( f, - Math.sin( yf ) );
	const n0 = at( yf ).negate(), u0 = new Vector3().crossVectors( n0, right );
	const normal = n0.clone().multiplyScalar( Math.cos( t ) ).addScaledVector( u0, Math.sin( t ) );
	const up = u0.clone().multiplyScalar( Math.cos( t ) ).addScaledVector( n0, - Math.sin( t ) );
	return { center, right, up, normal, w: p.w, h: p.w * p.canvas[ 1 ] / p.canvas[ 0 ] };

}

// a wing pane hinged on a main pane's side edge, over the desk, folded toward the operator by fold degrees ( the browser desk's shallow
// arc ): side +1 the operator's right, -1 the left; gap ( m ) at the hinge; lift ( m ) raises it. Returns a pane for paneQuad ( yaw,
// elev, dist, face, w, canvas ), so station configs stay plain panes
export function wing( main, { id, canvas, w, side, fold = 25, gap = 0.02, lift = 0 } ) {

	const ym = ( main.face ?? main.yaw ?? 0 ) * DEG, e = ( main.elev || 0 ) * DEG, cy = ( main.yaw || 0 ) * DEG, hd = main.dist * Math.cos( e );
	const face = ym + side * fold * DEG;
	// plan coordinates ( forward, right ) about the eye: the main pane's centre, its hinge, the wing's centre
	const rm = [ - Math.sin( ym ), Math.cos( ym ) ], rw = [ - Math.sin( face ), Math.cos( face ) ], k = side * ( main.w / 2 + gap ), kw = side * w / 2;
	const F = hd * Math.cos( cy ) + rm[ 0 ] * k + rw[ 0 ] * kw, L = hd * Math.sin( cy ) + rm[ 1 ] * k + rw[ 1 ] * kw;
	const h = Math.hypot( F, L ), yv = main.dist * Math.sin( e ) + lift;
	return { id, canvas, w, yaw: Math.atan2( L, F ) / DEG, elev: Math.atan2( yv, h ) / DEG, dist: Math.hypot( h, yv ), face: face / DEG, wing: side, fold };

}

// a control pad lying on the desk top's glass: reach ( m, forward of the eye ), x ( m, + operator's right ), yaw ( degrees ), w ( m ),
// canvas [ w, h ] px. Its up is away from the operator ( the canvas' top edge the far one ): { center, right, up, normal, w, h }
export function padQuad( pose, p ) {

	const y = ( p.yaw || 0 ) * DEG, f = pose.forward, r = pose.right;
	const right = r.clone().multiplyScalar( Math.cos( y ) ).addScaledVector( f, - Math.sin( y ) );
	const up = f.clone().multiplyScalar( Math.cos( y ) ).addScaledVector( r, Math.sin( y ) );
	const center = pose.eye.clone().addScaledVector( f, p.reach ).addScaledVector( r, p.x || 0 ).setY( STATIONS.floor + pose.top + PAD_LIFT );
	return { center, right, up, normal: new Vector3( 0, 1, 0 ), w: p.w, h: p.w * p.canvas[ 1 ] / p.canvas[ 0 ] };

}
export const PAD_LIFT = 0.004; // m: the pad's light over the desk top ( the glass is at GLASS_LIFT )
export const GLASS_LIFT = 0.0015;

// the crew positions' nominal pane quads in the eye frame ( like screenQuads ), keyed 'crew_' + key ( the tests' and props' reference )
export function stationQuads() {

	const q = {}, s = new Vector3( ...STATIONS.seat );
	for ( const st of STATIONS.list ) {

		const p = stationPose( st ).quad;
		q[ 'crew_' + st.key ] = { ...p, center: p.center.clone().sub( s ) };

	}

	return q;

}
