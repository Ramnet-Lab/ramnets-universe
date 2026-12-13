import { Mesh, BufferGeometry, BufferAttribute, Vector3, Quaternion } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { LAYERS } from '../engine/render/SceneRenderer.js';
import { HOLO_TABLE } from './layout.js';
import { RayDrag } from './RayDrag.js';
import { holoMaterial, holoMapR, holoRadial, HOLO_C, HOLO_D, HOLO_HW, HOLO_HL, HOLO_Y0, HOLO_Y1 } from './HoloTableMaterial.js';
import { centerOf, STAR_T } from '../data/seed.js';
import { knownSystems } from '../data/galaxy.js';
import { blackbodyRGB } from '../render/Blackbody.js';

// The cartography table: a pool-table sized slab aft of the pilot chair ( layout.js HOLO_TABLE ), with a hologram over its whole
// playing surface and a row of lit buttons on each long rail.
//
// Two layers on the same table:
//   SYSTEM  the current system in true 3D: orbits, planets, the ship, the predicted and planned paths, the wormholes far out. Radii
//           are on a log scale about the star ( HoloTableMaterial holoSys ), so the innermost planet and the outermost wormhole
//           both read; a scale bar on the surface shows the decades. Inclinations are stretched ( SYS_EX ) so the paths read
//           in depth.
//   GALAXY  the galaxy chart's own 3D points ( the accounts' x, y, z, as src/ui/GalaxyChart.js draws them ), tinted and sized
//           as the chart and World tint them ( seed.js centerOf ): one point per system, the home and the current system
//           marked, the wormholes from here drawn as links. A click selects a system, JUMP travels there ( App.travel, as the
//           chart does ), a click on the current system drills back in.
// The buttons ( _buttons ) work either layer: GALAXY / SYSTEM, ZOOM - / +, FIT, ROT L / R, RESET; in the system TARGET, PLOT,
// ENGAGE, WARP, CANCEL for the planet picked on the table; in the galaxy JUMP and BACK; ANOMALIES lists app.anomalies when
// that exists. Buttons that do not apply are dimmed.
// Inside each long rail, under the hologram, the flight-plan strip ( STRIP ) carries the NAV screen's orbit controls: NODE ( again:
// the next apsis ), BURN, DEL, the node's delta-v by axis ( - PRO + and so on, the axis button showing its value ), SHIP ( the view
// rides on the ship and frames its own orbit ) and AUTO WARP, with the autopilot's or the plan's line and the orbit over them. A click
// on the ship's predicted path places the node there. All of it goes to the one plan, the orbit game ( App._holoTableAct ->
// OrbitGame.action ), so the NAV screen shows what the table set and the other way round; the autopilot flies it with the pilot
// anywhere aboard.
// The ship's own path is mint ( SHIP_C ): a soft glow under a bright core fading along its time, beads at equal times, the apsides
// named; the planned path dashed white ( amber when the autopilot planned it ).
//
// The view ( views.system / views.galaxy, _viewFrame ) fills the volume from the surface to 0.3 m under the cabin's ceiling
// ( layout.js volBot / volTop, framed by faint corner posts ): the map is placed as map point, minus the view centre, times the
// zoom, then turned ( yaw ), tilted with its pole toward the rail the viewer stands at, and offset. CENTER moves only the view
// centre, so centring is a pure translation and orbits keep their shape; zoomed in on a locked target the log map blends to a
// linear scale. GRAB ( the rail button, Z held, or the mouse held on the hologram ): a drag pans, Shift or the right button
// lifts, Alt or Q / E turns and tilts; it glides after release and is clamped to the volume. The wheel zooms about the
// pointer ( about the target under CENTER ). RESET restores the default framing.
//
// Everything is in ship space, under the ship group like the rest of the cabin, so the engine's floating render origin carries
// it: no absolute position reaches the GPU. Map meshes ( turned by the map's yaw ) and the ui mesh ( buttons, scale bar, panels,
// fixed to the table ) share one additive material per layer.
//
// Data: read only. World bodies, the ship, the orbit game's view ( app.orbit.view ), the galaxy ( app.galaxy ). What a button
// does to the app is App._holoTableAct's.

const T = HOLO_TABLE;
const CENTRE = T.base.clone().add( new Vector3( 0, T.top + T.holoY, 0 ) ); // the map plane's centre, ship space
// the table's frame ( long axis z, rails at +-x ) in the ship: turned by T.yaw about the vertical
const FRAME = new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), T.yaw || 0 ), FRAME_I = FRAME.clone().invert();
const SURF = - T.holoY; // the playing surface, table metres
const RAIL_Y = SURF + T.railH; // the rails' top
const K_MIN = HOLO_D / 3e5, K_MAX = HOLO_D / 12; // the log map's reach ( 1 / M ): FIT reach from 300000 M down to 12 M
const G_E = 4; // the galaxy's thickness, exaggerated over the chart's so its depth reads on the table
const G_FIT = T.fitR; // galaxy scale at zoom 1 ( table metres per chart unit )
const Z_MIN = 0.3, Z_MAX = 120; // the view's zoom limits, both layers
const Z_LIN0 = 2.5, Z_LIN1 = 12; // zoomed in this far on a centred target, the system's log map blends into a straight scale
const SYS_EX = 1.8; // the system's inclinations, exaggerated so its depth reads
const TILT0 = 1.35; // radians: the default tilt of the content's pole toward whoever stands at a rail
const TILT_MAX = 1.75;
const Y_MID = ( HOLO_Y0 + HOLO_Y1 ) / 2; // the view centre's default height ( table metres )
const GLIDE = 4; // 1 / s: how fast a let-go drag's glide dies away
const GLIDE_V = 0.8; // m / s: the fastest glide ( at most GLIDE_V / GLIDE metres )
const IDLE_S = 10, IDLE_RATE = 0.06; // seconds without a touch before it turns on its own, and how fast ( rad / s )
const PICK_RAD = 0.03; // radians: how far off the ray a planet still hovers
const G_PICK_RAD = 0.016; // and a galaxy point
const REACH = 5; // metres: the table answers the pointer from this far
const TURN_RATE = 1.4; // rad / s with Q / E
const STEP_ZOOM = 1.8, STEP_TURN = Math.PI / 6;

// the buttons: plates on each long rail, tilted toward whoever stands there; slot order is the reading order from that side
const BTN = { w: 0.152, d: 0.094, gap: 0.011, groupGap: 0.05, tilt: 0.5, lift: 0.006 };
const SLOTS = [ 'layer', 'zoomOut', 'zoomIn', 'fit', 'center', 'grab', 'rotL', 'rotR', 'reset', '|', 'a0', 'a1', 'a2', 'a3', 'a4', '|', 'anom' ];
const SIDES = [ 1, - 1 ]; // starboard rail, port rail

// colours, rgb + strength ( the holo HUD's warm ink for the planets, cyan for the chart, amber for the target and actions )
const INK = [ 0.96, 0.95, 0.92 ], CYAN = [ 0.3, 0.85, 1 ], PALE = [ 0.55, 0.9, 1 ], AMBER = [ 1, 0.62, 0.18 ], WHITE = [ 1, 1, 1 ];
const DANGER = [ 1, 0.32, 0.26 ], VIOLET = [ 0.72, 0.5, 1 ], DIM = [ 0.4, 0.5, 0.56 ];

// ---- a growable buffer of glow primitives: ribbons, sprites, labels and plain triangles -----------------------------------------
class GlowBuffer {

	constructor( cap ) {

		this.geometry = new BufferGeometry();
		this.n = 0;
		this.visible = true;
		this._alloc( cap );

	}

	_alloc( cap ) {

		this.cap = cap;
		const old = this.arr;
		this.arr = { position: new Float32Array( cap * 3 ), aOther: new Float32Array( cap * 3 ), aParam: new Float32Array( cap * 4 ), color: new Float32Array( cap * 4 ), uv: new Float32Array( cap * 2 ) };
		if ( old ) for ( const k in old ) this.arr[ k ].set( old[ k ] );
		const size = { position: 3, aOther: 3, aParam: 4, color: 4, uv: 2 };
		for ( const k in this.arr ) this.geometry.setAttribute( k, new BufferAttribute( this.arr[ k ], size[ k ] ) ); // shares the array: writes reach the GPU

	}

	reset() { this.n = 0; }

	_room( k ) { if ( this.n + k > this.cap ) this._alloc( Math.max( this.cap * 2, this.n + k ) ); }

	_v( p, o, px, py, pz, pw, c, u = 0, v = 0 ) {

		const i = this.n ++, A = this.arr;
		A.position[ i * 3 ] = p[ 0 ]; A.position[ i * 3 + 1 ] = p[ 1 ]; A.position[ i * 3 + 2 ] = p[ 2 ];
		A.aOther[ i * 3 ] = o[ 0 ]; A.aOther[ i * 3 + 1 ] = o[ 1 ]; A.aOther[ i * 3 + 2 ] = o[ 2 ];
		A.aParam[ i * 4 ] = px; A.aParam[ i * 4 + 1 ] = py; A.aParam[ i * 4 + 2 ] = pz; A.aParam[ i * 4 + 3 ] = pw;
		A.color[ i * 4 ] = c[ 0 ]; A.color[ i * 4 + 1 ] = c[ 1 ]; A.color[ i * 4 + 2 ] = c[ 2 ]; A.color[ i * 4 + 3 ] = c[ 3 ];
		A.uv[ i * 2 ] = u; A.uv[ i * 2 + 1 ] = v;

	}

	// a ribbon a -> b, w metres wide, facing the eye; local: a and b are table metres, else map points the shader maps
	seg( a, b, w, c, local = false ) {

		this._room( 6 );
		const k = local ? 1 : 0;
		// x: the offset's sign ( it flips at b, whose "other" end is a ), y: the side for the soft edge
		this._v( a, b, - 1, - 1, w, k, c ); this._v( a, b, 1, 1, w, k, c ); this._v( b, a, - 1, 1, w, k, c );
		this._v( a, b, - 1, - 1, w, k, c ); this._v( b, a, - 1, 1, w, k, c ); this._v( b, a, 1, - 1, w, k, c );

	}

	// a polyline of points ( flat xyz ), every `stride`-th point, closed or not; dash: draw every other piece
	line( P, n, stride, w, c, { closed = false, dash = false, local = false } = {} ) {

		const a = [ 0, 0, 0 ], b = [ 0, 0, 0 ];
		let j = 0;
		for ( let i = 0; i + stride < n || ( closed && i < n ); i += stride, j ++ ) {

			const i2 = i + stride < n ? i + stride : closed ? 0 : n - 1;
			if ( dash && j % 2 ) continue;
			a[ 0 ] = P[ i * 3 ]; a[ 1 ] = P[ i * 3 + 1 ]; a[ 2 ] = P[ i * 3 + 2 ];
			b[ 0 ] = P[ i2 * 3 ]; b[ 1 ] = P[ i2 * 3 + 1 ]; b[ 2 ] = P[ i2 * 3 + 2 ];
			if ( ! ( Number.isFinite( a[ 0 ] + a[ 1 ] + a[ 2 ] + b[ 0 ] + b[ 1 ] + b[ 2 ] ) ) ) continue;
			this.seg( a, b, w, c, local );

		}

	}

	// a camera-facing sprite, size metres across. kind: 2 dot, 3 black hole, 4 ring, 5 cross, 7 diamond ( at a map point ),
	// 8 dot ( in table metres )
	sprite( p, size, kind, c ) {

		this._room( 6 );
		const q = [ 0, 0, 0 ];
		for ( const [ x, y ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) this._v( p, q, x, y, size, kind, c );

	}

	// a camera-facing label quad from the atlas: anchored at p ( map point, or table metres when local ), h metres tall, left
	// edge ox to the right of the anchor and its middle oy above it, on screen
	label( p, row, h, ox, oy, c, local = false ) {

		if ( ! row ) return;
		this._room( 6 );
		const w = h * row.aspect, o = [ w, h, ox ], kind = local ? 10 : 9;
		for ( const [ x, y ] of [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 0 ], [ 1, 1 ], [ 0, 1 ] ] ) this._v( p, o, x, y, oy, kind, c, row.u0 + x * ( row.u1 - row.u0 ), row.v1 + y * ( row.v0 - row.v1 ) );

	}

	// a label laid flat in table metres: centred on c, along the unit vectors u ( reading direction ) and v ( up the letters )
	flatLabel( c, u, v, h, row, col ) {

		if ( ! row ) return;
		this._room( 6 );
		const w = h * row.aspect, z = [ 0, 0, 0 ];
		const at = ( x, y ) => [ c.x + u.x * ( x - 0.5 ) * w + v.x * ( y - 0.5 ) * h, c.y + u.y * ( x - 0.5 ) * w + v.y * ( y - 0.5 ) * h, c.z + u.z * ( x - 0.5 ) * w + v.z * ( y - 0.5 ) * h ];
		for ( const [ x, y ] of [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 0 ], [ 1, 1 ], [ 0, 1 ] ] ) this._v( at( x, y ), z, 0, 0, 0, 12, col, row.u0 + x * ( row.u1 - row.u0 ), row.v1 + y * ( row.v0 - row.v1 ) );

	}

	// a plain triangle in table metres, one colour per corner
	tri( a, b, c, ca, cb, cc ) {

		this._room( 3 );
		const z = [ 0, 0, 0 ];
		this._v( a, z, 0, 0, 0, 6, ca ); this._v( b, z, 0, 0, 0, 6, cb ); this._v( c, z, 0, 0, 0, 6, cc );

	}

	// a filled rectangle in table metres ( corners a b c d in order ), one colour
	quad( a, b, c, d, col ) { this.tri( a, b, c, col, col, col ); this.tri( a, c, d, col, col, col ); }

	commit() {

		const g = this.geometry;
		for ( const k in this.arr ) {

			const at = g.attributes[ k ];
			at.clearUpdateRanges();
			if ( this.n ) at.addUpdateRange( 0, this.n * at.itemSize );
			at.needsUpdate = true;

		}

		this.show( this.visible );

	}

	show( on ) {

		this.visible = on;
		this.geometry.setDrawRange( 0, on ? this.n : 0 );

	}

}

// ---- the label atlas: one canvas, ROW px rows, redrawn when the set of strings changes ---------------------------------------
const ATLAS_W = 1024, ROW = 56, ROWS = 40;

class LabelAtlas {

	constructor() {

		this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas( ATLAS_W, ROW * ROWS ) : Object.assign( document.createElement( 'canvas' ), { width: ATLAS_W, height: ROW * ROWS } );
		this.ctx = this.canvas.getContext( '2d' );
		this.texture = new Texture( { label: 'holo table labels', width: ATLAS_W, height: ROW * ROWS, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp' } );
		this.texture.getGPU();
		this.rows = new Map(); // text|style -> { u0, u1, v0, v1, aspect }
		this.key = '';

	}

	// make sure these [ text, style ] pairs are in the atlas; returns the rows by text|style. The layout is the same pure function of
	// the list as ever; only the shelves whose contents changed are cleared, redrawn and uploaded ( a readout that ticks touches one
	// row, not the 1024 x 2240 canvas and its whole mip chain ), so the canvas is what a full redraw would give
	need( list ) {

		const key = list.map( ( [ t, s ] ) => t + '|' + s ).join( '\n' );
		if ( key === this.key ) return this.rows;
		this.key = key;
		const ctx = this.ctx;
		this.rows.clear();
		const seen = new Set();
		const place = []; // [ row, x, text, style ] in drawing order
		let i = 0, x = 0; // shelves: short strings share a row, left to right
		for ( const [ text, style ] of list ) {

			const id = text + '|' + style;
			if ( seen.has( id ) || i >= ROWS ) continue;
			seen.add( id );
			atlasFont( ctx, style );
			let s = text;
			while ( ctx.measureText( s ).width > ATLAS_W - 16 && s.length > 4 ) s = s.slice( 0, - 2 ) + '…';
			const w = Math.ceil( ctx.measureText( s ).width ) + 12;
			if ( x + w > ATLAS_W ) { i ++; x = 0; if ( i >= ROWS ) break; }
			place.push( [ i, x, s, style ] );
			this.rows.set( id, { u0: x / ATLAS_W, u1: ( x + w ) / ATLAS_W, v0: i * ROW / ( ROW * ROWS ), v1: ( i + 1 ) * ROW / ( ROW * ROWS ), aspect: w / ROW } );
			x += w + 8; // a gutter, so a mip level does not bleed a neighbour in

		}

		// each shelf's contents, to find the ones that changed
		const sig = new Array( ROWS ).fill( '' );
		for ( const [ r, px, t, st ] of place ) sig[ r ] += px + ' ' + st + ' ' + t + '\n';
		const old = this.sig;
		let lo = ROWS, hi = - 1;
		for ( let r = 0; r < ROWS; r ++ ) if ( ! old || old[ r ] !== sig[ r ] ) { lo = Math.min( lo, r ); hi = r; }
		this.sig = sig;
		if ( hi < 0 ) return this.rows;
		ctx.clearRect( 0, lo * ROW, ATLAS_W, ( hi - lo + 1 ) * ROW );
		ctx.textBaseline = 'middle';
		ctx.fillStyle = '#fff';
		for ( const [ r, px, t, st ] of place ) {

			if ( r < lo || r > hi ) continue;
			atlasFont( ctx, st );
			ctx.fillText( t, px + 6, r * ROW + ROW / 2 + 2 );

		}

		const whole = ! old;
		const rect = { x: 0, y: lo * ROW, width: ATLAS_W, height: ( hi - lo + 1 ) * ROW };
		GPU.queue.copyExternalImageToTexture( { source: this.canvas, origin: { x: 0, y: rect.y } }, { texture: this.texture.getGPU(), origin: { x: 0, y: rect.y } }, [ rect.width, rect.height ] );
		if ( whole ) generateMipmaps( this.texture ); else generateMipmaps( this.texture, undefined, rect );
		return this.rows;

	}

}

function atlasFont( ctx, style ) {

	ctx.font = style === 'mono' ? "500 30px 'Martian Mono', ui-monospace, monospace" : style === 'wide' ? "400 27px 'Michroma', 'Barlow', sans-serif" : style === 'btn' ? "400 34px 'Michroma', 'Barlow', sans-serif" : "600 36px 'Barlow', system-ui, sans-serif";
	if ( 'letterSpacing' in ctx ) ctx.letterSpacing = style === 'wide' || style === 'btn' ? '3px' : '0px';

}

const _d = new Vector3(), _to = new Vector3(), _td = new Vector3(), _v = new Vector3(), _w = new Vector3();
const _head = new Quaternion();
const facing = ( ck ) => ck.xrRig ? _head.copy( ck.headQuat ).multiply( ck.xrRig.head.quaternion ) : ck.headQuat;
const fin = ( x, d = 0 ) => Number.isFinite( x ) ? x : d;
const col = ( c, a ) => [ c[ 0 ], c[ 1 ], c[ 2 ], a ];
const smooth = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const newView = () => ( { yaw: 0, yawT: 0, tilt: TILT0, tiltT: TILT0, z: 1, zT: 1, zq: null, off: [ 0, Y_MID, 0 ], offT: [ 0, Y_MID, 0 ], vel: [ 0, 0, 0 ], spin: 0 } );
const newPlace = () => ( { k: 0, lam: 0, ls: 0, c: [ 0, 0, 0 ], z: 1, ex: 1, yaw: 0, tilt: 0, cy: 1, sy: 0, ct: 1, st: 0, o: [ 0, 0, 0 ] } );
const isPlanet = ( b ) => b && ( b.kind === 'planet' || b.kind === 'fork' ) && ! b.prologue;
// a body the table draws on its orbit and lets the pointer pick: the planets, and the wormholes, which orbit too ( amber )
const isOrbiter = ( b ) => isPlanet( b ) || !! b && b.kind === 'wormhole' && ! b.prologue && ! b.fixed && fin( b.params.orbitRadius ) > 0;

// the button plates of one rail: centre, reading axis u, up-the-plate axis v, normal n ( table metres ), by slot
function railButtons( side ) {

	const len = SLOTS.reduce( ( s, k ) => s + ( k === '|' ? BTN.groupGap : BTN.w + BTN.gap ), - BTN.gap );
	const u = new Vector3( 0, 0, - side ); // the reader's right
	const v = new Vector3( - side * Math.cos( BTN.tilt ), Math.sin( BTN.tilt ), 0 );
	const n = new Vector3().crossVectors( u, v ).normalize();
	if ( n.y < 0 ) n.negate();
	const x = side * ( T.w / 2 + T.rail / 2 ), y = RAIL_Y + BTN.lift + BTN.d / 2 * Math.sin( BTN.tilt );
	const out = [];
	let s = - len / 2;
	for ( const id of SLOTS ) {

		if ( id === '|' ) { s += BTN.groupGap; continue; }
		const c = new Vector3( x, y, 0 ).addScaledVector( u, s + BTN.w / 2 );
		out.push( { id, side, c, u, v, n } );
		s += BTN.w + BTN.gap;

	}

	return out;

}

const PLATES = SIDES.flatMap( railButtons );
for ( const p of PLATES ) { p.w = BTN.w; p.d = BTN.d; }

// the flight-plan strip: a sloped console along the inside of each long rail, under the hologram, with the NAV screen's controls
// ( the orbit game's maneuver node, its delta-v by axis, its burn ), the ship's own view ( SHIP ), the auto warp, and two lines of
// readout over the buttons: the autopilot or the plan's state, and the orbit. Same order and frame as the rail's buttons.
const STRIP = { tilt: 1.0, inset: 0.125, lift: 0.045, d: 0.072, gap: 0.009, groupGap: 0.04, wide: 0.13, pm: 0.056, axis: 0.17 };
const STRIP_SLOTS = [ 'sNode', 'sBurn', 'sDel', '|', 'sM0', 'sA0', 'sP0', '|', 'sM1', 'sA1', 'sP1', '|', 'sM2', 'sA2', 'sP2', '|', 'sShip', 'sAuto' ];
const STRIP_IDS = new Set( STRIP_SLOTS.filter( ( k ) => k !== '|' ) );
const stripW = ( id ) => /^s[MP]\d$/.test( id ) ? STRIP.pm : /^sA\d$/.test( id ) || id === 'sAuto' ? STRIP.axis : STRIP.wide;
function stripButtons( side ) {

	const len = STRIP_SLOTS.reduce( ( s, k ) => s + ( k === '|' ? STRIP.groupGap : stripW( k ) + STRIP.gap ), - STRIP.gap );
	const u = new Vector3( 0, 0, - side );
	const v = new Vector3( - side * Math.cos( STRIP.tilt ), Math.sin( STRIP.tilt ), 0 );
	const n = new Vector3().crossVectors( u, v ).normalize();
	if ( n.y < 0 ) n.negate();
	const x = side * ( T.w / 2 - STRIP.inset ), y = SURF + STRIP.lift;
	const out = [];
	let s = - len / 2;
	for ( const id of STRIP_SLOTS ) {

		if ( id === '|' ) { s += STRIP.groupGap; continue; }
		const w = stripW( id );
		out.push( { id, side, c: new Vector3( x, y, 0 ).addScaledVector( u, s + w / 2 ), u, v, n, w, d: STRIP.d, strip: true } );
		s += w + STRIP.gap;

	}

	return { plates: out, side, u, v, n, c: new Vector3( x, y, 0 ), len };

}

const STRIPS = SIDES.map( stripButtons );
const ALL_PLATES = PLATES.concat( ...STRIPS.map( ( q ) => q.plates ) );
const AXIS_NAMES = [ 'PRO', 'NRM', 'RAD' ];
const SHIP_C = [ 0.42, 1, 0.66 ]; // the ship's own path and marker: a mint apart from the planets' cyan and the target's amber

export class HoloTable {

	constructor( ship ) {

		this.ship = ship;
		this.table = T; // layout.js HOLO_TABLE
		this.atlas = new LabelAtlas();
		this.material = holoMaterial( this.atlas.texture, 0 );
		this.gMaterial = holoMaterial( this.atlas.texture, 1 );
		const spec = { static: [ 8192, 0 ], path: [ 8192, 0 ], live: [ 2048, 0 ], gcloud: [ 16384, 1 ], gover: [ 4096, 1 ], glive: [ 1024, 1 ], ui: [ 4096, 2 ] };
		this.bufs = {};
		this.meshes = {};
		for ( const k in spec ) {

			const [ cap, kind ] = spec[ k ];
			const B = this.bufs[ k ] = new GlowBuffer( cap );
			const m = this.meshes[ k ] = ship.addInterior( 'holo_table_' + k, new Mesh( B.geometry, kind === 1 ? this.gMaterial : this.material ) );
			m.layers.set( LAYERS.TRANSPARENT );
			m.position.copy( CENTRE );
			m.quaternion.copy( FRAME ); // every mesh is in table metres: the map's turn and tilt are the material's ( holoPlace )
			m.renderOrder = 2;

		}

		this.layer = 'system'; // 'system' | 'galaxy'
		this.anom = false; // the anomalies overlay and list
		// the view, one per layer: the turn about the content's pole ( yaw ), the tilt of that pole toward the rail ( tilt ), the zoom
		// ( z ), and where in the volume the view centre sits ( off, table metres ), each easing toward its target; vel and spin are
		// a let-go drag's glide
		this.views = { system: newView(), galaxy: newView() };
		this.side = 1; this.sideT = 1; // which rail the content faces ( 1 starboard, -1 port ), eased
		this.k = this.kT = 1 / 60; // the system's log map reach ( 1 / M ), eased toward kT ( FIT sets it )
		this.gc = [ 0, 0, 0 ]; this.gcT = [ 0, 0, 0 ]; // the galaxy's view centre ( chart units )
		// CENTER: the view locked on the selection ( a planet in the system layer, a system in the galaxy ), per layer. The system's
		// view centre sc ( M ) eases from where it was ( _cFrom ) onto the planet as it orbits ( _cU 0 -> 1 ), or onto _cGoal when
		// unlocked ( where it was let go: it stays put; RESET: the star ). It is a pure translation of the mapped system
		this.lock = { system: false, galaxy: false };
		this.lockShip = false; // the system's lock rides on the ship ( SHIP ) rather than the picked planet
		this.lockAmt = 0; // the system lock, eased: how much the zoomed-in view blends to a straight scale
		this.sc = [ 0, 0, 0 ]; this._cFrom = [ 0, 0, 0 ]; this._cGoal = [ 0, 0, 0 ]; this._cU = 1;
		this.P = { system: newPlace(), galaxy: newPlace() }; // the map and the view this frame, per layer ( _apply )
		this.keyGrab = false; // the grab key is held ( App: G near the table )
		this._grabT = 0;
		this.idle = IDLE_S; // seconds since someone last worked it
		this.charting = true;
		this.staticKey = null; this.pathKey = null; this.gKey = null; this.gOverKey = null;
		this.planets = []; // { index, name, fork, p: world position ( reused ), r, tilt }
		this.worms = []; // the system's wormholes: { login, p }
		this.sel = - 1; // the planet picked on the table ( body index )
		this._appSel = - 1;
		this.hover = - 1; // body index under the pointer
		this.hoverBtn = null; // { id, side } of the button under the pointer
		this.hoverBill = null; // the anomaly list's entry under the pointer
		this.g = null; // the galaxy's points: { n, P ( xyz ), logins, at, holes, ver }
		this.gVer = 0;
		this.gHover = - 1; this.gSel = null; // galaxy point under the pointer ( index ), system picked ( login )
		this._jumpTo = null;
		this.btn = new Map(); // id -> { label, on, lit, tone } this frame
		this.pressed = null; // { id, side, t } the last press, for its flash
		this.fired = []; // the buttons pressed, newest last ( tests read it )
		this.pointer = null; // [ x, y, w, h ] last pointer, css px
		this.down = null;
		this.bills = []; // the anomaly list's hit boxes this frame
		this.ms = 0; // smoothed CPU ms per frame
		this.stats = { orbits: 0, planets: 0, path: 0, labels: [], galaxy: 0, wormLinks: 0, holes: 0, buttons: 0 };
		this._gPickAt = 0;
		this._apply();

	}

	// ---- the maps and the view ----------------------------------------------------------------------------------------------

	get view() { return this.views[ this.layer ]; }

	// a system point ( M, round the system's centre ) -> its map point ( map metres, before the view )
	mapRaw( p, out = new Vector3() ) {

		const x = p[ 0 ] ?? p.x, y = p[ 1 ] ?? p.y, z = p[ 2 ] ?? p.z, P = this.P.system;
		const r = Math.hypot( x, y, z );
		const s = r > 1e-9 ? holoRadial( r, P.k, P.lam, P.ls ) / r : 0;
		return out.set( x * s, y * s, z * s );

	}

	// a map point -> table metres through a layer's view ( holoPlace in HoloTableMaterial.js )
	place( mx, my, mz, P, out = new Vector3() ) {

		const dx = ( mx - P.c[ 0 ] ) * P.z, dy = ( my - P.c[ 1 ] ) * P.z * P.ex, dz = ( mz - P.c[ 2 ] ) * P.z;
		const ex = dx * P.cy + dz * P.sy, ez = - dx * P.sy + dz * P.cy;
		return out.set( ex * P.ct - dy * P.st + P.o[ 0 ], ex * P.st + dy * P.ct + P.o[ 1 ], ez + P.o[ 2 ] );

	}

	// a direction in the system ( or a map ) -> its direction in table metres ( the view's stretch, turn and tilt )
	placeDir( d, P = this.P[ this.layer ], out = new Vector3() ) {

		const dx = d[ 0 ] ?? d.x, dy = ( d[ 1 ] ?? d.y ) * P.ex, dz = d[ 2 ] ?? d.z;
		const ex = dx * P.cy + dz * P.sy, ez = - dx * P.sy + dz * P.cy;
		return out.set( ex * P.ct - dy * P.st, ex * P.st + dy * P.ct, ez ).normalize();

	}

	// a system point ( M ) -> table metres
	mapPoint( p, out = new Vector3() ) {

		const m = this.mapRaw( p, out );
		return this.place( m.x, m.y, m.z, this.P.system, out );

	}

	// where a system point's drop line meets the system's plane, table metres
	footPoint( p, out = new Vector3() ) {

		const m = this.mapRaw( p, out );
		return this.place( m.x, 0, m.z, this.P.system, out );

	}

	// galaxy point i -> table metres
	galPoint( i, out = new Vector3() ) {

		const P = this.g.P;
		return this.place( P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ], this.P.galaxy, out );

	}

	// table metres -> ship space ( toShip: the same, kept for the map points the tests place )
	tableToShip( h, out = new Vector3() ) {

		return out.copy( h ).applyQuaternion( FRAME ).add( CENTRE );

	}

	toShip( h, out = new Vector3() ) { return this.tableToShip( h, out ); }

	// a button's plate centre in ship space ( side: 1 starboard rail, -1 port rail )
	buttonShip( id, side = 1 ) {

		const p = ALL_PLATES.find( ( b ) => b.side === side && this._slotId( b.id ) === id );
		return p ? this.tableToShip( p.c ) : null;

	}

	// whether a point ( table metres ) is inside the hologram's volume
	inside( h ) {

		return Math.abs( h.x ) < HOLO_HW && Math.abs( h.z ) < HOLO_HL && h.y < HOLO_Y1 && h.y > HOLO_Y0;

	}

	// the map and the view this frame, per layer, for the CPU ( P ) and the shader ( the uniforms )
	_apply() {

		const s = this.P.system, g = this.P.galaxy, vs = this.views.system, vg = this.views.galaxy;
		// the system: its log map, blended toward a straight scale ( the slope it has at the view centre ) as the view zooms in on
		// a locked target, so the target's neighbourhood keeps its true shape; the centre's map point is the view's centre
		const r = Math.hypot( this.sc[ 0 ], this.sc[ 1 ], this.sc[ 2 ] );
		s.k = this.k;
		s.ls = r > 1e-6 ? holoMapR( r, this.k ) / r : HOLO_C * this.k;
		s.lam = this.lockAmt * smooth( Z_LIN0, Z_LIN1, vs.z );
		const cr = r > 1e-9 ? holoRadial( r, s.k, s.lam, s.ls ) / r : 0;
		s.c[ 0 ] = this.sc[ 0 ] * cr; s.c[ 1 ] = this.sc[ 1 ] * cr; s.c[ 2 ] = this.sc[ 2 ] * cr;
		s.z = vs.z; s.ex = SYS_EX;
		g.c[ 0 ] = this.gc[ 0 ]; g.c[ 1 ] = this.gc[ 1 ]; g.c[ 2 ] = this.gc[ 2 ];
		g.z = G_FIT * vg.z; g.ex = 1;
		for ( const [ P, V ] of [ [ s, vs ], [ g, vg ] ] ) {

			P.yaw = V.yaw; P.tilt = - this.side * V.tilt;
			P.cy = Math.cos( P.yaw ); P.sy = Math.sin( P.yaw ); P.ct = Math.cos( P.tilt ); P.st = Math.sin( P.tilt );
			P.o[ 0 ] = V.off[ 0 ]; P.o[ 1 ] = V.off[ 1 ]; P.o[ 2 ] = V.off[ 2 ];

		}

		for ( const [ m, P ] of [ [ this.material, s ], [ this.gMaterial, g ] ] ) {

			const u = m.uniforms;
			u.hk.value = P.k || this.k; u.hLam.value = P.lam || 0; u.hLs.value = P.ls || 0;
			u.gx.value = P.c[ 0 ]; u.gy.value = P.c[ 1 ]; u.gz.value = P.c[ 2 ]; u.hZ.value = P.z; u.hEx.value = P.ex;
			u.hYaw.value = P.yaw; u.hTilt.value = P.tilt; u.ox.value = P.o[ 0 ]; u.oy.value = P.o[ 1 ]; u.oz.value = P.o[ 2 ];

		}

	}

	// the radius a system distance r ( M ) has on the table now ( the scale bar, the star's size )
	tableR( r ) {

		const P = this.P.system;
		return holoRadial( r, P.k, P.lam, P.ls ) * P.z;

	}

	// SYSTEM: frame the predicted path and the target, else the system's planets. GALAXY: the whole galaxy. Unlocked, the view
	// goes back to the system's centre in the middle of the volume; locked, it stays on the target and zooms to its surroundings
	fit( view, world ) {

		this.idle = 0;
		const V = this.view;
		if ( ! this.lock[ this.layer ] ) { V.offT = [ 0, Y_MID, 0 ]; V.zq = null; }
		if ( this.layer === 'galaxy' ) { V.zT = 1; V.zq = null; if ( ! this.lock.galaxy ) this.gcT = [ 0, 0, 0 ]; return; }
		const pts = [];
		const v = view;
		if ( v && v.path ) for ( let i = 0; i < v.path.length; i += 3 ) pts.push( [ v.path[ i ], v.path[ i + 1 ], v.path[ i + 2 ] ] );
		if ( v && v.target ) pts.push( v.target.pos );
		if ( this._shipP ) pts.push( this._shipP );
		if ( ! this.lock.system ) {

			// round the star: the log map's reach puts the farthest at fitR, the zoom back to 1
			let r = 0;
			for ( const p of pts ) { const q = Math.hypot( p[ 0 ], p[ 1 ], p[ 2 ] ); if ( q < 3e5 && q > r ) r = q; }
			if ( world ) for ( const b of world.bodies ) if ( isPlanet( b ) ) r = Math.max( r, fin( b.params.orbitRadius ) );
			if ( r > 0 ) this.kT = Math.min( K_MAX, Math.max( K_MIN, HOLO_D / r ) );
			V.zT = 1;
			this._cFrom = this.sc.slice(); this._cGoal = [ 0, 0, 0 ]; this._cU = 0;
			return;

		}

		// round the target: the zoom that puts the farthest of the path, the target and the ship fitR from it ( on the map as it is )
		const c = this.mapRaw( this.sc, new Vector3() ), m = new Vector3();
		let far = 0;
		for ( const p of pts ) { if ( Math.hypot( p[ 0 ], p[ 1 ], p[ 2 ] ) > 3e5 ) continue; this.mapRaw( p, m ); far = Math.max( far, m.distanceTo( c ) ); }
		if ( far > 1e-4 ) V.zT = Math.min( Z_MAX, Math.max( Z_MIN, T.fitR / far ) );
		V.zq = null;

	}

	// zoom the current layer's view by f: about a point ( table metres ), or about the view centre ( null, or with CENTER on )
	zoomBy( f, q = null ) {

		const V = this.view;
		V.zT = Math.min( Z_MAX, Math.max( Z_MIN, V.zT * f ) );
		V.zq = this.lock[ this.layer ] || ! q ? null : [ q.x, q.y, q.z ];
		this.idle = 0;

	}

	zoom( dy, q = null ) { this.zoomBy( Math.exp( - dy * 0.0016 ), q ); }

	turn( dir, dt ) {

		if ( ! dir ) return;
		const V = this.view;
		V.yaw += dir * TURN_RATE * dt;
		V.yawT = V.yaw;
		this.idle = 0;

	}

	// a grab moved by ( dx, dy ) css px: pans in the table's plane, or ( lift ) raises and lowers, or ( spin ) turns about the pole
	// and tilts it. mpp: metres per px where the content is; rh, fh: the eye's right and forward along the table ( table metres )
	grabMove( dx, dy, mode, mpp, rh, fh ) {

		if ( ! dx && ! dy ) return;
		const V = this.view, now = performance.now() / 1000, dt = Math.min( 0.1, Math.max( 1 / 240, now - this._grabT ) );
		this._grabT = now;
		this.idle = 0;
		if ( mode === 'spin' ) {

			const a = dx * 0.008;
			V.yaw += a; V.yawT = V.yaw;
			V.tilt = V.tiltT = Math.min( TILT_MAX, Math.max( 0, V.tiltT - dy * 0.006 ) );
			V.spin = Math.max( - 2, Math.min( 2, V.spin * 0.5 + a / dt * 0.5 ) );
			return;

		}

		// moving the content lets go of CENTER: the view stays where the target was
		if ( this.lock[ this.layer ] ) this.setCenter( false );
		const d = [ 0, 0, 0 ];
		if ( mode === 'lift' ) d[ 1 ] = - dy * mpp;
		else for ( let i = 0; i < 3; i ++ ) d[ i ] = ( rh[ i ] * dx - fh[ i ] * dy ) * mpp;
		for ( let i = 0; i < 3; i ++ ) { V.offT[ i ] += d[ i ]; V.vel[ i ] = V.vel[ i ] * 0.5 + d[ i ] / dt * 0.5; }
		const sp = Math.hypot( ...V.vel );
		if ( sp > GLIDE_V ) for ( let i = 0; i < 3; i ++ ) V.vel[ i ] *= GLIDE_V / sp;
		V.zq = null;
		this._clamp( V );

	}

	// the view centre stays in the volume, so the content can never leave it entirely
	_clamp( V ) {

		const lo = [ - HOLO_HW, HOLO_Y0 + 0.05, - HOLO_HL ], hi = [ HOLO_HW, HOLO_Y1 - 0.05, HOLO_HL ];
		for ( const O of [ V.offT, V.off ] ) for ( let i = 0; i < 3; i ++ ) {

			if ( O[ i ] < lo[ i ] ) { O[ i ] = lo[ i ]; V.vel[ i ] = 0; }
			if ( O[ i ] > hi[ i ] ) { O[ i ] = hi[ i ]; V.vel[ i ] = 0; }

		}

	}

	// whether a grab holds the content now ( the pointer held on the hologram or the GRAB button, or the grab key )
	holding() {

		const d = this.down;
		return this.keyGrab || !! this.gripDrag || !! ( d && d.hit && ( d.hit.kind !== 'button' || d.hit.id === 'grab' ) && d.hit.kind !== 'bill' );

	}

	// per frame: the views ease toward their targets, glide after a let-go drag and stay in the volume
	_viewFrame( dt, ck ) {

		const e = 1 - Math.exp( - dt * 7 ), held = this.holding();
		if ( ck ) { const ex = _v.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I ).x; if ( Math.abs( ex ) > T.w / 2 ) this.sideT = Math.sign( ex ); }
		this.side += ( this.sideT - this.side ) * ( 1 - Math.exp( - dt * 2.5 ) );
		for ( const name in this.views ) {

			const V = this.views[ name ];
			if ( name === this.layer && this.idle > IDLE_S && ! this.down ) { V.yaw += IDLE_RATE * dt; V.yawT = V.yaw; }
			if ( held ) { V.spin *= Math.exp( - dt * 12 ); for ( let i = 0; i < 3; i ++ ) V.vel[ i ] *= Math.exp( - dt * 12 ); } else {

				// the glide: a let-go drag keeps going and slows
				const gl = Math.exp( - dt * GLIDE );
				for ( let i = 0; i < 3; i ++ ) { V.offT[ i ] += V.vel[ i ] * dt; V.vel[ i ] *= gl; if ( Math.abs( V.vel[ i ] ) < 1e-4 ) V.vel[ i ] = 0; }
				V.yaw += V.spin * dt; V.yawT += V.spin * dt; V.spin *= gl; if ( Math.abs( V.spin ) < 1e-3 ) V.spin = 0;

			}

			V.yaw += ( V.yawT - V.yaw ) * e;
			if ( Math.abs( V.yaw ) > Math.PI * 4 ) { const w = Math.round( V.yaw / ( Math.PI * 2 ) ) * Math.PI * 2; V.yaw -= w; V.yawT -= w; }
			V.tilt += ( V.tiltT - V.tilt ) * e;
			// the zoom eases; about a point, the view centre moves with it so that point stays put
			const z0 = V.z;
			V.z *= Math.pow( V.zT / V.z, 1 - Math.exp( - dt * 6 ) );
			if ( V.zq ) { const f = V.z / z0; for ( let i = 0; i < 3; i ++ ) { V.off[ i ] = V.zq[ i ] + ( V.off[ i ] - V.zq[ i ] ) * f; V.offT[ i ] = V.zq[ i ] + ( V.offT[ i ] - V.zq[ i ] ) * f; } }
			for ( let i = 0; i < 3; i ++ ) V.off[ i ] += ( V.offT[ i ] - V.off[ i ] ) * ( held ? 1 - Math.exp( - dt * 25 ) : e );
			this._clamp( V );

		}

		const ek = 1 - Math.exp( - dt * 6 );
		this.k *= Math.pow( this.kT / this.k, ek );
		for ( let i = 0; i < 3; i ++ ) this.gc[ i ] += ( this.gcT[ i ] - this.gc[ i ] ) * ek;
		this.lockAmt += ( ( this.lock.system ? 1 : 0 ) - this.lockAmt ) * ek;

	}

	// the CENTER lock's target: the ship ( SHIP ) or the picked planet's position this frame ( M ), or null
	_centreTarget() {

		if ( this.lockShip ) return this._shipP || null;
		const e = this.sel >= 0 ? this.planets.find( ( q ) => q.index === this.sel ) : null;
		return e ? e.p : null;

	}

	// SHIP: the system's view rides on the ship ( a CENTER lock on it ) and frames its own orbit; again: back to the star
	centreShip( on, view, world ) {

		if ( this.layer !== 'system' ) return;
		if ( on ) {

			this.lockShip = true;
			if ( this.lock.system ) { this._cFrom = this.sc.slice(); this._cU = 0; } else this.setCenter( true, 'system' );
			this._fitShip( view );

		} else { this.lockShip = false; this.resetView( view, world ); }

	}

	// the zoom that frames the ship's predicted orbit round the ship: its farthest point at fitR, once the lock has settled on it
	_fitShip( view ) {

		const V = this.views.system, P = view && view.path;
		if ( ! P || ! this._shipP ) { V.zT = 4; return; }
		const c = this.mapRaw( this._shipP, new Vector3() ), m = new Vector3();
		let far = 0;
		for ( let i = 0; i < P.length; i += 9 ) { const q = [ P[ i ], P[ i + 1 ], P[ i + 2 ] ]; if ( Math.hypot( ...q ) > 3e5 ) continue; this.mapRaw( q, m ); far = Math.max( far, m.distanceTo( c ) ); }
		V.zT = far > 1e-4 ? Math.min( Z_MAX, Math.max( Z_MIN, T.fitR * 0.8 / far ) ) : 4;
		V.zq = null;

	}

	// CENTER on or off for a layer ( the current one by default ); on needs something picked there. Off leaves the view where it is
	setCenter( on, layer = this.layer ) {

		if ( layer === 'system' ) {

			const want = !! on;
			if ( ! want ) this.lockShip = false;
			if ( want === this.lock.system ) return;
			this.lock.system = want;
			this._cFrom = this.sc.slice(); this._cU = want ? 0 : 1; this._cGoal = this.sc.slice();

		} else {

			this.lock.galaxy = !! on && !! this.gSel;
			if ( ! this.lock.galaxy ) this.gcT = this.gc.slice();

		}

		if ( on ) { const V = this.views[ layer ]; V.zq = null; V.vel = [ 0, 0, 0 ]; }
		this.idle = 0;

	}

	// per frame: the system's view centre onto the locked planet ( which moves ) or its goal; the galaxy's onto its pick
	_centreFrame( dt ) {

		let tgt = this.lock.system ? this._centreTarget() : null;
		if ( this.lock.system && ! tgt ) { this.lock.system = false; this._cFrom = this.sc.slice(); this._cGoal = this.sc.slice(); this._cU = 1; }
		tgt = tgt || this._cGoal;
		this._cU = Math.min( 1, this._cU + dt * 2.5 );
		const u = this._cU * this._cU * ( 3 - 2 * this._cU );
		for ( let i = 0; i < 3; i ++ ) this.sc[ i ] = this._cFrom[ i ] + ( tgt[ i ] - this._cFrom[ i ] ) * u;
		const g = this.g;
		if ( this.lock.galaxy && g && this.gSel && g.at.has( this.gSel ) ) { const i = g.at.get( this.gSel ); this.gcT = [ g.P[ i * 3 ], g.P[ i * 3 + 1 ], g.P[ i * 3 + 2 ] ]; }

	}

	// RESET: the default view of the current layer ( centred on the system's centre, or the whole galaxy, tilted, unturned )
	resetView( view, world ) {

		const V = this.view;
		this.setCenter( false );
		V.yawT = Math.round( V.yaw / ( Math.PI * 2 ) ) * Math.PI * 2; V.tiltT = TILT0; V.vel = [ 0, 0, 0 ]; V.spin = 0;
		V.offT = [ 0, Y_MID, 0 ]; V.zq = null;
		if ( this.layer === 'galaxy' ) this.gcT = [ 0, 0, 0 ];
		this.fit( view, world );

	}

	setLayer( layer, app ) {

		if ( layer === this.layer ) return;
		this.layer = layer;
		this.hover = - 1; this.gHover = - 1;
		this.idle = 0;
		if ( layer === 'galaxy' && app ) {

			this._needGalaxy( app.galaxy );
			if ( ! this.gSel ) this.gSel = app.world.login;

		}

	}

	_needGalaxy( galaxy ) {

		if ( ! galaxy ) return;
		if ( ! this._gHooked && galaxy.onChange ) { this._gHooked = true; galaxy.onChange( () => { this.gVer ++; } ); }
		if ( galaxy.full || this._gLoading ) return;
		this._gLoading = true;
		this.gFailed = false;
		galaxy.ensureFull().then( () => { this._gLoading = false; this.gVer ++; } ).catch( () => { this._gLoading = false; this.gFailed = true; } );

	}

	// ---- per frame ----------------------------------------------------------------------------------------------------------------

	update( app, dt, cockpit ) {

		const t0 = performance.now();
		this.idle += dt;
		this._viewFrame( dt, cockpit );

		const world = app.world;
		this._login = world.login;
		const opening = this._openingNow = !! ( app._prologue || world.isPrologue );
		if ( opening && this.layer === 'galaxy' ) this.layer = 'system';
		const charting = !! ( opening || app._travel || ! world.bodies.length );
		this.charting = charting;
		// a jump made from the table drills back into the system it arrived at
		if ( this._jumpTo && ! app._travel && world.login === this._jumpTo ) { this._jumpTo = null; this.setLayer( 'system', app ); }
		if ( this._jumpTo && ! app._travel && world.login !== this._jumpTo && this._jumpSeen ) this._jumpTo = null;
		this._jumpSeen = !! app._travel;
		const view = ! charting && app.orbit ? this._held( app.orbit, world ) : null;
		const sp = app.ship.position;
		this.shipR = Math.hypot( sp.x, sp.y, sp.z );
		this._shipP = [ sp.x, sp.y, sp.z ];

		// the planets and the wormholes, from World bodies
		const pl = this.planets, wm = this.worms;
		let n = 0, nw = 0;
		if ( ! charting ) for ( let i = 0; i < world.bodies.length; i ++ ) {

			const b = world.bodies[ i ];
			if ( b.kind === 'wormhole' && ! b.prologue ) {

				const w = wm[ nw ] || ( wm[ nw ] = { login: '', p: [ 0, 0, 0 ] } );
				w.login = b.login; w.p[ 0 ] = b.position.x; w.p[ 1 ] = b.position.y; w.p[ 2 ] = b.position.z;
				nw ++;

			}

			if ( ! isOrbiter( b ) ) continue;
			const pe = pl[ n ] || ( pl[ n ] = { index: - 1, name: '', fork: false, worm: false, p: [ 0, 0, 0 ], r: 0, tilt: 0 } );
			pe.index = i; pe.name = app._bodyName( b ); pe.fork = b.kind === 'fork'; pe.worm = b.kind === 'wormhole';
			pe.p[ 0 ] = b.position.x; pe.p[ 1 ] = b.position.y; pe.p[ 2 ] = b.position.z;
			pe.r = fin( b.params.orbitRadius ); pe.tilt = fin( b.params.orbitTilt );
			n ++;

		}

		pl.length = n; wm.length = nw;
		this.stats.planets = n;
		// the app's selection ( from a screen, the card, Mars ) becomes the table's pick; a pick that left the system goes
		if ( app.selected !== this._appSel ) { this._appSel = app.selected; if ( isOrbiter( world.bodies[ app.selected ] ) ) { this.sel = app.selected; if ( this.lockShip ) { this.lockShip = false; this._cFrom = this.sc.slice(); this._cU = 0; } this.setCenter( true, 'system' ); } }
		if ( this.sel >= 0 && ! pl.some( ( q ) => q.index === this.sel ) ) this.sel = - 1;
		this._centreFrame( dt );
		this._apply();

		if ( this.layer === 'galaxy' || this.anom ) this._needGalaxy( app.galaxy );
		if ( this.layer === 'galaxy' ) this._galaxyIndex( app.galaxy );

		this._btnState( app, view );

		// the hover under the pointer ( the centre dot when walking under pointer lock )
		this.hover = - 1; this.hoverBtn = null; this.hoverBill = null; this.hoverPath = - 1;
		this._pathPickable = !! ( app.orbit && app.orbit.active && ! ( app.orbit.autopilot.active && app.orbit.autopilot.kind === 'transfer' ) );
		if ( ( this.pointer || this.rayHover ) && cockpit && ! opening ) {

			const [ x, y, w, h ] = this.pointer || [];
			const galPick = this.layer !== 'galaxy' || t0 - this._gPickAt > 50; // the galaxy's 14k points: 20 picks a second
			if ( this.rayHover || galPick ) {

				if ( this.layer === 'galaxy' ) this._gPickAt = t0;
				const hit = this.rayHover || this.pick( cockpit, x, y, w, h );
				if ( hit && hit.kind === 'planet' ) this.hover = hit.index;
				if ( hit && hit.kind === 'button' ) this.hoverBtn = hit;
				if ( hit && hit.kind === 'bill' ) this.hoverBill = hit;
				if ( hit && hit.kind === 'path' ) this.hoverPath = hit.index;
				if ( this.layer === 'galaxy' ) this.gHover = hit && hit.kind === 'system' ? hit.i : - 1;

			} else { const hit = this.pick( cockpit, x, y, w, h, true ); if ( hit && hit.kind === 'button' ) this.hoverBtn = hit; if ( hit && hit.kind === 'bill' ) this.hoverBill = hit; }

		} else this.gHover = - 1;

		const sysOn = this.layer === 'system', galOn = ! sysOn;
		for ( const k of [ 'static', 'path', 'live' ] ) this.bufs[ k ].show( sysOn );
		for ( const k of [ 'gcloud', 'gover', 'glive' ] ) this.bufs[ k ].show( galOn && !! this.g );
		const want = [];

		if ( sysOn ) {

			const rIsco = view && view.rIsco ? view.rIsco : 6;
			const skey = charting ? 'charting' : `${ world.login }|${ n }|${ nw }|${ pl.map( ( q ) => q.r.toFixed( 2 ) + q.tilt.toFixed( 3 ) ).join( ',' ) }|${ rIsco.toFixed( 2 ) }`;
			if ( skey !== this.staticKey ) {

				const first = this.staticKey === null || this.staticKey === 'charting' || ! this.staticKey.startsWith( world.login + '|' );
				this.staticKey = skey;
				this._buildStatic( charting, rIsco );
				if ( ! charting && first ) { // a new system: framed on its planets, round its centre

					this.setCenter( false, 'system' ); this.sc = [ 0, 0, 0 ]; this._cFrom = [ 0, 0, 0 ]; this._cGoal = [ 0, 0, 0 ];
					this.fit( null, world ); this.k = this.kT; this.views.system.z = this.views.system.zT;

				}

			}

			const tgt = view && view.target ? view.target : null;
			const pkey = charting ? 'charting' : [ view ? view.pathId : 0, view && view.path ? view.path.length : 0, view ? view.plan : null, view ? view.planAuto : false, tgt ? tgt.orbit : null, this.sel, skey ];
			if ( ! sameKey( pkey, this.pathKey ) ) { this.pathKey = pkey; this._buildPath( charting ? null : view, this.sel, world ); }
			this._buildLive( app, view, charting, want );

		} else if ( this.g ) {

			const okey = `${ this.gKey }|${ world.login }|${ this.anom }|${ nw }`;
			if ( okey !== this.gOverKey ) { this.gOverKey = okey; this._buildGalaxyOver( app ); }
			this._buildGalaxyLive( app, want );

		}

		this._buildUi( app, cockpit, want );
		this.ms += ( performance.now() - t0 - this.ms ) * 0.05;

	}

	_buildStatic( charting, rIsco ) {

		const B = this.bufs.static;
		B.reset();
		this.stats.orbits = 0;
		if ( ! charting ) {

			// the planets' orbits in their own tilted planes ( World._place ), the centre's disk in the equator
			const P = new Float32Array( 129 * 3 );
			const ring = ( r, tilt ) => {

				for ( let i = 0; i <= 128; i ++ ) {

					const th = i / 128 * Math.PI * 2, zp = - r * Math.sin( th );
					P[ i * 3 ] = r * Math.cos( th ); P[ i * 3 + 1 ] = - Math.sin( tilt ) * zp; P[ i * 3 + 2 ] = Math.cos( tilt ) * zp;

				}

				return P;

			};

			for ( const e of this.planets ) {

				B.line( ring( e.r, e.tilt ), 129, 1, 0.0016, e.worm ? col( AMBER, 0.3 ) : col( e.fork ? PALE : CYAN, e.fork ? 0.32 : 0.42 ) );
				this.stats.orbits ++;

			}

			for ( const [ f, a ] of [ [ 1, 0.5 ], [ 1.8, 0.22 ], [ 3, 0.1 ] ] ) B.line( ring( rIsco * f, 0 ), 129, 1, 0.0022, col( AMBER, a ) );
			// the decades of the log scale, faint dashed rings in the map plane: 10 M .. 100 000 M
			for ( let d = 1; d <= 5; d ++ ) B.line( ring( Math.pow( 10, d ), 0 ), 129, 2, 0.0011, col( PALE, 0.12 ), { dash: true } );

		}

		B.commit();

	}

	// The orbit game predicts only with the pilot seated ( App._orbitFrame ): on foot the ship coasts on the path last plotted, so
	// the table keeps that plot ( a copy, taken while it was live ) for as long as the system and the flight state are the same.
	_held( orbit, world ) {

		const v = orbit.view, epoch = orbit.flight ? orbit.flight.epoch : 0;
		const h = this._hold;
		if ( v.active && v.path ) {

			if ( ! h || h.pathId !== v.pathId || h.planSrc !== v.plan || h.node !== v.node ) {

				this._hold = { pathId: v.pathId, path: v.path.slice(), plan: v.plan ? v.plan.slice() : null, planSrc: v.plan, planAuto: v.planAuto,
					orbit: v.orbit, closest: v.closest ? { ...v.closest } : null, node: v.node, login: world.login, epoch };

			}

			return v;

		}

		if ( ! h || h.login !== world.login || h.epoch !== epoch || v.active ) { this._hold = null; return v; }
		const o = this._heldView || ( this._heldView = {} );
		Object.assign( o, v );
		o.path = h.path; o.pathId = h.pathId; o.plan = h.plan; o.planAuto = h.planAuto; o.orbit = h.orbit; o.closest = h.closest; o.node = v.node || h.node;
		return o;

	}

	_buildPath( view, sel, world ) {

		const B = this.bufs.path;
		B.reset();
		let segs = 0;
		if ( view ) {

			// the picked planet's orbit, brighter over the others
			const b = sel >= 0 ? world.bodies[ sel ] : null;
			if ( isOrbiter( b ) ) {

				const P = new Float32Array( 129 * 3 ), r = fin( b.params.orbitRadius ), tilt = fin( b.params.orbitTilt );
				for ( let i = 0; i <= 128; i ++ ) { const th = i / 128 * Math.PI * 2, zp = - r * Math.sin( th ); P[ i * 3 ] = r * Math.cos( th ); P[ i * 3 + 1 ] = - Math.sin( tilt ) * zp; P[ i * 3 + 2 ] = Math.cos( tilt ) * zp; }
				B.line( P, 129, 1, 0.0024, col( WHITE, 0.75 ) );

			}

			if ( view.target && view.target.orbit ) { const O = view.target.orbit; B.line( O, O.length / 3, 1, 0.0022, col( AMBER, 0.7 ), { closed: true, dash: true } ); }
			// a path as a soft glow under a bright core, fading along its time ( the near future brightest ), with beads at equal
			// times so its speed reads ( close where it is slow, at apoapsis )
			const pa = [ 0, 0, 0 ], pb = [ 0, 0, 0 ];
			const path = ( P, c, k, { dash = false, beads = 0 } = {} ) => {

				if ( ! P || P.length < 6 ) return;
				const n = P.length / 3, stride = Math.max( 1, Math.ceil( n / 700 ) );
				let j = 0;
				for ( let i = 0; i + stride < n; i += stride, j ++ ) {

					if ( dash && j % 3 === 2 ) continue;
					const i2 = Math.min( n - 1, i + stride ), f = 1 - 0.65 * i / n;
					pa[ 0 ] = P[ i * 3 ]; pa[ 1 ] = P[ i * 3 + 1 ]; pa[ 2 ] = P[ i * 3 + 2 ];
					pb[ 0 ] = P[ i2 * 3 ]; pb[ 1 ] = P[ i2 * 3 + 1 ]; pb[ 2 ] = P[ i2 * 3 + 2 ];
					if ( ! Number.isFinite( pa[ 0 ] + pa[ 1 ] + pa[ 2 ] + pb[ 0 ] + pb[ 1 ] + pb[ 2 ] ) ) continue;
					B.seg( pa, pb, 0.011, col( c, 0.09 * k * f ) );
					B.seg( pa, pb, 0.0034, col( c, 1.25 * k * f ) );
					segs ++;

				}

				if ( beads ) for ( let i = Math.floor( n / beads ); i < n; i += Math.max( 1, Math.floor( n / beads ) ) ) B.sprite( [ P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ], 0.011, 2, col( c, 0.9 * k * ( 1 - 0.6 * i / n ) ) );

			};

			path( view.path, SHIP_C, 1, { beads: 24 } );
			if ( view.plan ) path( view.plan, view.planAuto ? AMBER : WHITE, 1.1, { dash: true, beads: 16 } );

		}

		this._pathPts = view && view.path && view.path.length >= 6 ? view.path : null; // what a pick on the path places a node on
		this.stats.path = segs;
		B.commit();

	}

	_buildLive( app, view, charting, want ) {

		const B = this.bufs.live, L = this.stats.labels;
		B.reset();
		L.length = 0;
		this._liveLabels = null;
		const t = performance.now() / 1000;

		if ( charting ) {

			// "charting": rectangles sweep up through the empty volume, a scan bar runs the length of the table
			want.push( [ 'CHARTING', 'wide' ] );
			for ( let i = 0; i < 3; i ++ ) {

				const f = ( t * 0.35 + i / 3 ) % 1, y = HOLO_Y0 + f * ( HOLO_Y1 - HOLO_Y0 ) * 0.8, a = Math.sin( f * Math.PI );
				const hw = HOLO_HW * ( 0.55 + 0.4 * a ), hl = HOLO_HL * ( 0.55 + 0.4 * a );
				const P = [ - hw, y, - hl, hw, y, - hl, hw, y, hl, - hw, y, hl ];
				B.line( P, 4, 1, 0.002, col( CYAN, 0.55 * a ), { closed: true, local: true } );

			}

			const z = Math.sin( t * 1.1 ) * HOLO_HL;
			B.seg( [ - HOLO_HW, SURF + 0.03, z ], [ HOLO_HW, SURF + 0.03, z ], 0.003, col( CYAN, 0.8 ), true );
			this._liveLabels = ( rw ) => {

				const lab = rw.get( 'CHARTING|wide' );
				const blink = 0.55 + 0.45 * Math.abs( Math.sin( t * 2.2 ) );
				B.label( [ 0, 0.06, 0 ], lab, 0.05, - 0.05 * lab.aspect / 2, 0, col( CYAN, 1.4 * blink ), true );
				L.push( 'CHARTING' );
				B.commit();

			};

			return;

		}

		// the centre: a star's soft dot, or a black hole's dark disk with a bright photon rim, sized by the map
		const rH = view && view.rHorizon ? view.rHorizon : 2;
		const cen = app.world.center;
		const hr = Math.max( 0.008, this.tableR( rH * 1.5 ) );
		if ( cen && cen.kind === 'star' ) {

			const c = cen.color || [ 1, 0.85, 0.6 ];
			B.sprite( [ 0, 0, 0 ], Math.max( 0.03, hr * 3 ), 2, col( [ 0.55 + 0.45 * c[ 0 ], 0.55 + 0.45 * c[ 1 ], 0.55 + 0.45 * c[ 2 ] ], 2.2 ) );

		} else B.sprite( [ 0, 0, 0 ], hr * 2 / 0.55, 3, col( AMBER, 1.2 ) );

		// the wormholes that do not orbit ( a fixed one ): violet rings; the orbiting ones are drawn with the planets, in amber
		for ( const w of this.worms ) if ( ! this.planets.some( ( e ) => e.worm && e.name === w.login ) ) B.sprite( w.p, 0.02, 4, col( VIOLET, this.anom ? 1.8 : 0.9 ) );

		// the planets
		const sel = this.sel, tgt = view && view.target ? view.target : null;
		let selE = null, hovE = null, tgtE = null;
		for ( const e of this.planets ) {

			const isSel = e.index === sel, isHov = e.index === this.hover, isTgt = tgt && tgt.name === e.name;
			if ( isSel ) selE = e;
			if ( isHov ) hovE = e;
			if ( isTgt ) tgtE = e;
			B.sprite( e.p, isSel || isHov ? 0.034 : 0.022, 2, col( e.worm ? AMBER : e.fork ? PALE : INK, isSel || isHov ? 2.2 : e.fork ? 0.9 : 1.4 ) );
			if ( e.worm ) B.sprite( e.p, 0.03, 4, col( this.anom ? VIOLET : AMBER, this.anom ? 1.6 : 0.8 ) );
			if ( isSel ) B.sprite( e.p, 0.05, 4, col( CYAN, 1.6 ) );
			if ( isHov && ! isSel ) B.sprite( e.p, 0.045, 4, col( WHITE, 0.9 ) );

		}

		if ( tgt ) B.sprite( tgt.pos, 0.06, 4, col( AMBER, 1.5 ) );

		// drop lines from the picked planet and the ship to the map plane: the third dimension at a glance
		const drop = ( p, c ) => { const h = this.mapPoint( p, _v ), f = this.footPoint( p, _w ); B.seg( [ h.x, h.y, h.z ], [ f.x, f.y, f.z ], 0.0012, c, true ); B.sprite( [ f.x, f.y, f.z ], 0.012, 8, c ); };
		if ( selE ) drop( selE.p, col( CYAN, 0.5 ) );

		// the ship: a bright diamond, its heading and its drop line
		const sp = app.ship.position, ship = [ sp.x, sp.y, sp.z ];
		const hs = this.mapPoint( ship, new Vector3() );
		this.placeDir( _d.set( 0, 0, - 1 ).applyQuaternion( app.ship.quaternion ), this.P.system, _d );
		const pulse = 0.75 + 0.25 * Math.sin( t * 3.2 );
		B.sprite( ship, 0.04, 7, col( SHIP_C, 2.6 ) );
		B.sprite( ship, 0.07 + 0.012 * pulse, 4, col( SHIP_C, 0.7 * pulse ) );
		B.seg( [ hs.x, hs.y, hs.z ], [ hs.x + _d.x * 0.07, hs.y + _d.y * 0.07, hs.z + _d.z * 0.07 ], 0.0024, col( SHIP_C, 1.6 ), true );
		drop( ship, col( SHIP_C, 0.5 ) );
		const apOn = !! ( app.orbit && app.orbit.autopilot && app.orbit.autopilot.active );

		// apsides, the closest approach ( or encounter ) and the maneuver node
		const aps = view && view.orbit && view.orbit.apsides ? view.orbit.apsides.filter( ( a ) => a.pos ).slice( 0, 2 ) : [];
		for ( const a of aps ) { B.sprite( a.pos, 0.018, 2, col( SHIP_C, 1.1 ) ); B.sprite( a.pos, 0.028, 4, col( SHIP_C, 0.6 ) ); }
		// the path under the pointer: where a click puts the node
		const hp = this.hoverPath >= 0 && this._pathPts ? [ this._pathPts[ this.hoverPath * 3 ], this._pathPts[ this.hoverPath * 3 + 1 ], this._pathPts[ this.hoverPath * 3 + 2 ] ] : null;
		if ( hp ) { B.sprite( hp, 0.05, 4, col( WHITE, 1.6 ) ); B.sprite( hp, 0.016, 7, col( WHITE, 1.8 ) ); }
		const c = view ? view.closest : null;
		if ( c && c.shipPos && c.targetPos ) {

			const cc = c.encounter ? WHITE : AMBER;
			B.sprite( c.shipPos, 0.03, 5, col( cc, 1.6 ) );
			B.sprite( c.targetPos, 0.03, 5, col( AMBER, 1.6 ) );
			const a = this.mapPoint( c.shipPos, new Vector3() ), b = this.mapPoint( c.targetPos, new Vector3() );
			for ( let i = 0; i < 8; i += 2 ) { const u0 = i / 8, u1 = ( i + 1 ) / 8; B.seg( lerp3( a, b, u0 ), lerp3( a, b, u1 ), 0.0014, col( cc, 1 ), true ); }

		}

		const nd = view ? view.node : null;
		if ( nd && nd.pos ) {

			B.sprite( nd.pos, 0.034, 7, col( nd.auto ? AMBER : WHITE, 1.8 ) );
			if ( nd.dir ) { const h = this.mapPoint( nd.pos, new Vector3() ), dd = this.placeDir( nd.dir, this.P.system, new Vector3() ); B.seg( [ h.x, h.y, h.z ], [ h.x + dd.x * 0.06, h.y + dd.y * 0.06, h.z + dd.z * 0.06 ], 0.0022, col( nd.auto ? AMBER : WHITE, 1.4 ), true ); }

		}

		// labels: the hovered, the picked and the target planet ( the picked one with its orbit ), the closest approach, the
		// wormholes while the anomalies show
		const named = [];
		if ( hovE ) named.push( [ hovE, WHITE, 2 ] );
		if ( selE && selE !== hovE ) named.push( [ selE, CYAN, 1.8 ] );
		if ( tgtE && tgtE !== hovE && tgtE !== selE ) named.push( [ tgtE, AMBER, 1.6 ] );
		for ( const [ e ] of named ) want.push( [ e.name, 'name' ] );
		const orb = selE ? `ORBIT ${ fmtR( selE.r ) } M` : null;
		if ( orb ) want.push( [ orb, 'mono' ] );
		const enc = c ? ( c.encounter ? `ENCOUNTER ${ fmtS( c.inS ) }` : `CA ${ fmtR( c.dist ) } M  ${ fmtS( c.inS ) }` ) : null;
		if ( enc ) want.push( [ enc, 'mono' ] );
		const worms = this.anom ? this.worms.slice( 0, 8 ) : [];
		for ( const w of worms ) want.push( [ w.login, 'mono' ] );
		const shipL = apOn ? 'SHIP  AUTOPILOT' : 'SHIP';
		want.push( [ shipL, 'wide' ] );
		const apsL = aps.map( ( a ) => `${ a.kind === 'peri' || /^p/i.test( a.kind ) ? 'PE' : 'AP' } ${ fmtR( a.r ) } M  ${ fmtS( a.inS ) }` );
		for ( const l of apsL ) want.push( [ l, 'mono' ] );
		const ndL = nd && nd.pos ? `NODE ${ fmtV( nd.left ?? nd.total ?? 0 ) }c  ${ fmtS( nd.inS ) }` : null;
		if ( ndL ) want.push( [ ndL, 'mono' ] );
		if ( hp ) want.push( [ 'SET NODE HERE', 'wide' ] );
		this._liveLabels = ( rw ) => {

			{ const r = rw.get( shipL + '|wide' ); B.label( ship, r, 0.042, 0.036, 0.03, col( SHIP_C, 1.9 ) ); L.push( shipL ); }
			aps.forEach( ( a, i ) => { B.label( a.pos, rw.get( apsL[ i ] + '|mono' ), 0.032, 0.022, - 0.02, col( SHIP_C, 1.4 ) ); L.push( apsL[ i ] ); } );
			if ( ndL ) { B.label( nd.pos, rw.get( ndL + '|mono' ), 0.034, 0.03, 0.024, col( nd.auto ? AMBER : WHITE, 1.5 ) ); L.push( ndL ); }
			if ( hp ) { B.label( hp, rw.get( 'SET NODE HERE|wide' ), 0.028, 0.03, 0.024, col( WHITE, 1.6 ) ); L.push( 'SET NODE HERE' ); }

			for ( const [ e, cl, a ] of named ) { B.label( e.p, rw.get( e.name + '|name' ), 0.075, 0.026, 0.022, col( cl, a ) ); L.push( e.name ); }
			if ( orb ) { B.label( selE.p, rw.get( orb + '|mono' ), 0.03, 0.024, - 0.022, col( PALE, 1.1 ) ); L.push( orb ); }
			if ( enc ) { B.label( c.shipPos, rw.get( enc + '|mono' ), 0.03, 0.024, - 0.02, col( c.encounter ? WHITE : AMBER, 1.4 ) ); L.push( enc ); }
			for ( const w of worms ) { B.label( w.p, rw.get( w.login + '|mono' ), 0.028, 0.018, 0.0, col( VIOLET, 1.3 ) ); L.push( w.login ); }
			B.commit();

		};

	}

	// ---- the galaxy layer -----------------------------------------------------------------------------------------------------

	// the galaxy's points from its accounts ( the chart's positions ), rebuilt when the full graph arrives or refreshes
	_galaxyIndex( galaxy ) {

		if ( ! galaxy || ! galaxy.accounts ) return;
		const key = `${ galaxy.accounts.size }|${ !! galaxy.full }|${ this.gVer }`;
		if ( key === this.gKey ) return;
		this.gKey = key;
		const accs = [ ...galaxy.accounts.values() ].filter( ( a ) => Number.isFinite( a.x ) && Number.isFinite( a.y ) );
		const n = accs.length, P = new Float32Array( n * 3 ), logins = new Array( n ), at = new Map(), holes = [];
		const B = this.bufs.gcloud;
		B.reset();
		accs.forEach( ( a, i ) => {

			P[ i * 3 ] = a.x; P[ i * 3 + 1 ] = fin( a.z ) * G_E; P[ i * 3 + 2 ] = a.y;
			logins[ i ] = a.login; at.set( a.login, i );
			const m = Math.log10( ( a.fw || 0 ) + 1 );
			const c = centerOf( a.login, a, null );
			const p = [ P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ];
			if ( c.kind === 'hole' ) {

				holes.push( i );
				B.sprite( p, 0.013 + m * 0.0025, 3, col( AMBER, Math.min( 1.2, 0.45 + 0.35 * c.lum ) ) );
				return;

			}

			// a star tinted by its temperature and as bright as its deployments ( GalaxyChart._index ), sized by its followers
			const tk = Math.round( 6 * Math.log( c.temp / STAR_T[ 0 ] ) / Math.log( STAR_T[ 1 ] / STAR_T[ 0 ] ) ) / 6;
			const rgb = blackbodyRGB( STAR_T[ 0 ] * Math.pow( STAR_T[ 1 ] / STAR_T[ 0 ], tk ) ).map( ( v ) => 0.55 + 0.45 * v );
			const al = Math.min( 0.95, ( 0.12 + m * 0.11 ) * ( 0.55 + 0.45 * c.lum ) ) * 1.5;
			B.sprite( p, 0.0065 + m * 0.0018, 2, col( rgb, al ) );

		} );
		B.commit();
		this.g = { n, P, logins, at, holes };
		this.stats.galaxy = n;
		this.stats.holes = holes.length;
		this.gOverKey = null;

	}

	// the links from the current system's wormholes, the home marker and, with the anomalies on, every black hole ringed
	_buildGalaxyOver( app ) {

		const B = this.bufs.gover, g = this.g;
		B.reset();
		const pt = ( i ) => [ g.P[ i * 3 ], g.P[ i * 3 + 1 ], g.P[ i * 3 + 2 ] ];
		const here = g.at.has( app.world.login ) ? g.at.get( app.world.login ) : - 1;
		let links = 0;
		if ( here >= 0 ) for ( const w of this.worms ) {

			const j = g.at.has( w.login ) ? g.at.get( w.login ) : - 1;
			if ( j < 0 ) continue;
			B.seg( pt( here ), pt( j ), 0.0012, col( this.anom ? VIOLET : PALE, this.anom ? 0.8 : 0.45 ) );
			B.sprite( pt( j ), 0.018, 4, col( this.anom ? VIOLET : PALE, this.anom ? 1.4 : 0.7 ) );
			links ++;

		}

		if ( this.anom ) for ( const i of g.holes ) B.sprite( pt( i ), 0.03, 4, col( AMBER, 0.9 ) );
		this.stats.wormLinks = links;
		B.commit();

	}

	_buildGalaxyLive( app, want ) {

		const B = this.bufs.glive, g = this.g, L = this.stats.labels;
		B.reset();
		L.length = 0;
		const t = performance.now() / 1000;
		const pt = ( i ) => [ g.P[ i * 3 ], g.P[ i * 3 + 1 ], g.P[ i * 3 + 2 ] ];
		const idx = ( l ) => l && g.at.has( l ) ? g.at.get( l ) : - 1;
		const here = idx( app.world.login ), home = idx( app.galaxy.root ), sel = idx( this.gSel ), hov = this.gHover, dest = idx( this._jumpTo || ( app._travel && app._travel.login ) );
		const tags = [];
		if ( here >= 0 ) { B.sprite( pt( here ), 0.034 + 0.006 * Math.sin( t * 3 ), 4, col( CYAN, 2 ) ); tags.push( [ here, `${ g.logins[ here ] }  HERE`, CYAN, 1.8 ] ); }
		if ( home >= 0 && home !== here ) { B.sprite( pt( home ), 0.03, 4, col( WHITE, 1.4 ) ); tags.push( [ home, `${ g.logins[ home ] }  HOME`, WHITE, 1.4 ] ); }
		if ( sel >= 0 && sel !== here ) { B.sprite( pt( sel ), 0.044, 4, col( AMBER, 2 ) ); tags.push( [ sel, g.logins[ sel ], AMBER, 2 ] ); }
		if ( dest >= 0 && dest !== sel ) { B.sprite( pt( dest ), 0.05, 4, col( AMBER, 1.5 + Math.sin( t * 8 ) ) ); }
		if ( hov >= 0 && hov !== sel && hov !== here && hov !== home ) { B.sprite( pt( hov ), 0.036, 4, col( WHITE, 1.2 ) ); tags.push( [ hov, g.logins[ hov ], WHITE, 2 ] ); }
		// the galaxy course: the route from here through each wormhole hop to the destination, mint, with a bead running along it
		// toward the next hop; one dashed leg when there is no wormhole route ( a direct jump )
		const route = app.courseSystem && app.courseRoute ? app.courseRoute.map( idx ) : null;
		let courseL = null;
		this.stats.courseHops = 0;
		if ( route && route.length > 1 && route.every( ( i ) => i >= 0 ) ) {

			const direct = !! app.courseDirect;
			for ( let k = 0; k < route.length - 1; k ++ ) {

				const a = pt( route[ k ] ), b = pt( route[ k + 1 ] ), next = k === 0;
				const n = direct ? 14 : 1;
				for ( let j = 0; j < n; j ++ ) {

					if ( direct && j % 2 ) continue;
					const u0 = j / n, u1 = ( j + 1 ) / n;
					const p0 = a.map( ( v, m ) => v + ( b[ m ] - v ) * u0 ), p1 = a.map( ( v, m ) => v + ( b[ m ] - v ) * u1 );
					B.seg( p0, p1, 0.011, col( SHIP_C, next ? 0.14 : 0.07 ) );
					B.seg( p0, p1, 0.0032, col( SHIP_C, next ? 1.8 : 1.0 ) );

				}

				if ( next ) { const u = ( t * 0.35 ) % 1; B.sprite( a.map( ( v, m ) => v + ( b[ m ] - v ) * u ), 0.03, 2, col( SHIP_C, 2.2 ) ); }
				if ( k > 0 ) { B.sprite( a, 0.04, 7, col( SHIP_C, 1.6 ) ); tags.push( [ route[ k ], `${ k }  ${ g.logins[ route[ k ] ] }`, SHIP_C, 1.6 ] ); }

			}

			const d = route[ route.length - 1 ], hops = route.length - 1;
			B.sprite( pt( d ), 0.06 + 0.008 * Math.sin( t * 3 ), 4, col( SHIP_C, 2.2 ) );
			courseL = `COURSE  ${ g.logins[ d ] }  ${ direct ? 'DIRECT JUMP' : `${ hops } JUMP${ hops === 1 ? '' : 'S' }` }`;
			for ( let k = tags.length - 1; k >= 0; k -- ) if ( tags[ k ][ 0 ] === d && tags[ k ][ 1 ] === g.logins[ d ] ) tags.splice( k, 1 ); // the course tag names it
			tags.push( [ d, courseL, SHIP_C, 2 ] );
			this.stats.courseHops = hops;

		}

		for ( const [ , s ] of tags ) want.push( [ s, 'name' ] );
		// the picked system's card: followers, its centre, how it is reached
		let info = null;
		if ( sel >= 0 ) {

			const a = app.galaxy.accounts.get( g.logins[ sel ] ) || {};
			const ce = centerOf( a.login, a, null );
			const how = sel === here ? 'YOU ARE HERE' : this.worms.some( ( w ) => w.login === a.login ) ? 'WORMHOLE FROM HERE' : a.login === app.galaxy.root ? 'HOME' : 'UNCHARTED';
			info = `${ fmtN( a.fw ) } FOLLOWERS  ${ ce.kind === 'hole' ? 'BLACK HOLE' : 'STAR' }  ${ how }`;
			want.push( [ info, 'mono' ] );

		}

		this._liveLabels = ( rw ) => {

			for ( const [ i, s, c, a ] of tags ) { B.label( pt( i ), rw.get( s + '|name' ), 0.075, 0.03, 0.022, col( c, a ) ); L.push( s ); }
			if ( info ) { B.label( pt( sel ), rw.get( info + '|mono' ), 0.034, 0.03, - 0.026, col( PALE, 1.2 ) ); L.push( info ); }
			B.commit();

		};

	}

	// ---- the buttons, the scale bar and the panels ( the ui mesh, square to the table ) ------------------------------------

	_slotId( slot ) {

		if ( STRIP_IDS.has( slot ) ) return this.layer === 'system' && ! this.charting && ! this._openingNow ? slot : null; // the strip: the system's plan only
		if ( slot[ 0 ] !== 'a' || slot === 'anom' ) return slot;
		const i = Number( slot[ 1 ] );
		return ( this.layer === 'system' ? [ 'target', 'plot', 'engage', 'warp', 'cancel' ] : [ 'jump', 'back', 'course', 'courseNext', null ] )[ i ];

	}

	// what each button says and whether it applies now
	_btnState( app, view ) {

		const S = this.btn, sys = this.layer === 'system', opening = !! ( app._prologue || app.world.isPrologue ), busy = !! ( opening || app._travel );
		const pe = this.planets.find( ( q ) => q.index === this.sel ) || null;
		const o = app.orbit, ap = o && o.autopilot, flying = app.flight && app.flight.state === 'flying';
		const tw = app.timeWarp;
		const an = app.anomalies && typeof app.anomalies.list === 'function' ? app.anomalies : null;
		const map = ! opening && ( ! sys || ! this.charting );
		const set = ( id, label, on, lit = false, tone = 'view' ) => { const b = S.get( id ) || {}; b.label = label; b.on = !! on; b.lit = !! lit; b.tone = tone; S.set( id, b ); };
		set( 'layer', sys ? 'GALAXY' : 'SYSTEM', ! opening, ! sys, 'layer' );
		set( 'zoomOut', 'ZOOM -', map ); set( 'zoomIn', 'ZOOM +', map ); set( 'fit', 'FIT', map );
		set( 'rotL', 'ROT L', map ); set( 'rotR', 'ROT R', map ); set( 'reset', 'RESET', map );
		set( 'grab', this.holding() ? 'MOVING' : 'GRAB', map, this.holding(), 'view' );
		const canC = sys ? !! pe || this.lockShip : !! this.gSel;
		set( 'center', this.lock[ this.layer ] ? 'CENTERED' : 'CENTER', map && ( canC || this.lock[ this.layer ] ), this.lock[ this.layer ], 'view' );
		set( 'target', 'TARGET', pe && ! busy, pe && app.selected === pe.index, 'act' );
		set( 'plot', 'PLOT', pe && ! busy, pe && app.course === pe.name, 'act' );
		set( 'engage', 'ENGAGE', pe && flying && ! busy && o, ap && ap.active && ap.kind === 'transfer', 'act' );
		set( 'warp', `WARP ${ tw ? fmtW( tw.level ) : 1 }X`, tw && ! busy, tw && tw.level > 1, 'act' );
		set( 'cancel', 'CANCEL', ! busy && ( ( ap && ap.active ) || app.course || pe ), false, 'danger' );
		const here = app.world.login;
		set( 'jump', 'JUMP', this.gSel && this.gSel !== here && ! busy, !! this._jumpTo, 'act' );
		set( 'back', 'BACK', ! opening, false, 'view' );
		// the galaxy course ( App.setCourseSystem, shared with the galaxy screen ): laid to the picked system, or cleared when that is
		// the course; NEXT JUMP takes the route's next throat and goes on hop by hop ( App.courseJump )
		const onCourse = !! app.courseSystem && this.gSel === app.courseSystem;
		set( 'course', onCourse ? 'CLEAR' : 'COURSE', ! opening && typeof app.setCourseSystem === 'function' && ( onCourse || ( !! this.gSel && this.gSel !== here ) ), onCourse, onCourse ? 'danger' : 'act' );
		const gs = typeof app.galaxyState === 'function' && app.courseSystem ? app.galaxyState() : null;
		set( 'courseNext', 'NEXT JUMP', ! busy && !! gs && gs.canJump && ! gs.loading, !! app._courseAuto && !! app._travel, 'act' );
		set( 'anom', 'ANOMALIES', an && ! opening, this.anom && an, 'anom' );
		// the flight-plan strip: the orbit game's node and its burn, as the NAV screen works them ( one plan, OrbitGame )
		const live = !! ( o && o.active ) && ! busy, xfer = !! ( ap && ap.active && ap.kind === 'transfer' ), node = o ? o.node : null;
		const nodeDv = node ? Math.hypot( ...node.dv ) : 0;
		set( 'sNode', node ? 'NEXT' : 'NODE', live && ! xfer, !! node, 'act' );
		set( 'sBurn', ap && ap.active && ap.kind === 'node' ? 'BURNING' : 'BURN', live && !! node && ( nodeDv > 1e-5 || ( ap && ap.active && ap.kind === 'node' ) ), ap && ap.active && ap.kind === 'node', 'act' );
		set( 'sDel', 'DEL', live && !! node, false, 'danger' );
		for ( let i = 0; i < 3; i ++ ) {

			set( 'sM' + i, '-', live && ! xfer, false, 'act' );
			set( 'sA' + i, node ? `${ AXIS_NAMES[ i ] } ${ fmtV( node.dv[ i ] ) }` : AXIS_NAMES[ i ], live && ! xfer, !! node && o.axis === i, 'act' );
			set( 'sP' + i, '+', live && ! xfer, false, 'act' );

		}

		set( 'sShip', this.lockShip ? 'ON SHIP' : 'SHIP', ! opening && ! this.charting && !! this._shipP, this.lockShip && this.lock.system, 'view' );
		set( 'sAuto', 'AUTO WARP', tw && typeof tw.setAuto === 'function' && ! busy, tw && tw.auto, 'act' );
		this._anomApi = an;
		this._selName = pe ? pe.name : null;

	}

	_buildUi( app, ck, want ) {

		const B = this.bufs.ui, t = performance.now() / 1000, sys = this.layer === 'system';
		B.reset();
		const opening = !! ( app._prologue || app.world.isPrologue );
		// the emitter: a faint glow over the playing surface, brighter toward its edges, and a light post in each corner
		const ys = SURF + 0.003, hw = HOLO_HW, hl = HOLO_HL, tint = sys ? CYAN : VIOLET;
		const ci = col( tint, 0.006 ), co = col( tint, 0.03 );
		const ring = [ [ - hw, - hl ], [ hw, - hl ], [ hw, hl ], [ - hw, hl ] ], inner = ring.map( ( [ x, z ] ) => [ x * 0.8, z * 0.88 ] );
		for ( let i = 0; i < 4; i ++ ) {

			const j = ( i + 1 ) % 4, a = ring[ i ], b = ring[ j ], c = inner[ j ], d = inner[ i ];
			B.tri( [ a[ 0 ], ys, a[ 1 ] ], [ b[ 0 ], ys, b[ 1 ] ], [ c[ 0 ], ys, c[ 1 ] ], co, co, ci );
			B.tri( [ a[ 0 ], ys, a[ 1 ] ], [ c[ 0 ], ys, c[ 1 ] ], [ d[ 0 ], ys, d[ 1 ] ], co, ci, ci );

		}

		// the volume's frame: faint edges up from the corners to its ceiling and round it, with ticks every half metre up the posts,
		// so the space over the table reads
		const fy = HOLO_Y1, fc = col( tint, 0.14 ), pc = col( tint, 0.26 );
		for ( let i = 0; i < 4; i ++ ) {

			const a = ring[ i ], b = ring[ ( i + 1 ) % 4 ];
			B.seg( [ a[ 0 ], ys, a[ 1 ] ], [ a[ 0 ], fy, a[ 1 ] ], 0.0016, pc, true );
			B.seg( [ a[ 0 ], fy, a[ 1 ] ], [ b[ 0 ], fy, b[ 1 ] ], 0.0012, fc, true );
			for ( let y = SURF + 0.5; y < fy; y += 0.5 ) B.seg( [ a[ 0 ], y, a[ 1 ] ], [ a[ 0 ] * 0.97, y, a[ 1 ] - Math.sign( a[ 1 ] ) * 0.03 ], 0.0012, pc, true );

		}

		B.quad( [ inner[ 0 ][ 0 ], ys, inner[ 0 ][ 1 ] ], [ inner[ 1 ][ 0 ], ys, inner[ 1 ][ 1 ] ], [ inner[ 2 ][ 0 ], ys, inner[ 2 ][ 1 ] ], [ inner[ 3 ][ 0 ], ys, inner[ 3 ][ 1 ] ], ci );

		// the buttons: a plate, a frame and the label laid on it, on each long rail
		const plates = [];
		let nb = 0;
		// only the rail on the eye's side: the far rail's plates face away. At an end of the table, both
		const ex = ck ? _v.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I ).x : 1;
		this._sides = Math.abs( ex ) > T.w / 2 ? [ Math.sign( ex ) ] : SIDES;
		for ( const p of ALL_PLATES ) {

			const id = this._slotId( p.id );
			const s = id ? this.btn.get( id ) : null;
			if ( ! s || ! this._sides.includes( p.side ) ) continue;
			want.push( [ s.label, 'btn' ] );
			plates.push( [ p, id, s ] );
			nb ++;

		}

		this.stats.buttons = nb;

		// the scale bar ( system ): a ruler on the surface from the centre toward the aft end, ticked at the decades of the log map
		const ticks = [];
		if ( sys && ! this.charting ) {

			const y = SURF + 0.004, zMax = HOLO_HL - 0.04, x0 = 0;
			B.seg( [ x0, y, 0.02 ], [ x0, y, zMax ], 0.0018, col( PALE, 0.55 ), true );
			for ( let d = 0; d <= 6; d ++ ) {

				const r = Math.pow( 10, d ), h = this.tableR( r );
				if ( h < 0.03 || h > zMax ) continue;
				B.seg( [ x0 - 0.022, y, h ], [ x0 + 0.022, y, h ], 0.0018, col( PALE, 0.8 ), true );
				const s = d >= 3 ? `${ Math.pow( 10, d - 3 ) }K M` : `${ r } M`;
				ticks.push( [ h, s ] );
				want.push( [ s, 'mono' ] );

			}

			want.push( [ 'LOG SCALE', 'wide' ] );

		}

		// the flight-plan strip's readout: the autopilot ( or the plan's line ) and the orbit, refreshed four times a second so the
		// atlas is not redrawn every frame
		const stripOn = sys && ! this.charting && ! opening;
		if ( stripOn && ( ! this._stripText || t - this._stripT > 0.25 ) ) {

			this._stripT = t;
			const ov = app.orbit ? app.orbit.view : null, ap = app.orbit && app.orbit.autopilot;
			const l1 = ! ov || ! ov.active ? 'ORBIT COMPUTER OFF' : ap && ap.active ? ap.text.toUpperCase() : ( ov.message && ov.message.text ) ? ov.message.text.toUpperCase() : ( ov.status || '' ).toUpperCase();
			const O = ov && ov.orbit, PO = ov && ov.planOrbit;
			const orb = ( o ) => o.fate === 'escape' ? 'ESCAPE' : o.fate === 'plunge' ? 'PLUNGE' : `PE ${ fmtR( o.rPeri ) }  AP ${ fmtR( o.rApo ) } M  T ${ fmtS( o.periodS ) }`;
			const l2 = O ? `ORBIT  ${ orb( O ) }${ PO ? `   PLAN  ${ orb( PO ) }` : '' }` : 'ORBIT  PREDICTING';
			this._stripText = [ clip( l1, 70 ), clip( l2, 70 ), ap && ap.active ? 'auto' : ov && ov.message && ov.message.kind === 'warn' ? 'warn' : '' ];

		}

		if ( stripOn ) for ( let i = 0; i < 2; i ++ ) want.push( [ this._stripText[ i ], 'mono' ] );

		// the readouts: the layer and what it shows
		const sysName = ( app.world.login || '' ).toUpperCase();
		const head = sys ? ( opening ? null : sysName ) : this.g && app.galaxy.full && ! app.galaxy.charting ? `GALAXY  ${ fmtN( this.stats.galaxy ) } SYSTEMS` : this.gFailed ? 'GALAXY CHART DID NOT LOAD' : `CHARTING ${ fmtN( knownSystems( app.galaxy ) ) } SYSTEMS`;
		if ( head ) want.push( [ head, 'wide' ] );

		// the anomalies list ( app.anomalies ), floating over the fore end of the table: each row JUMP and TARGET
		const rows = [];
		this.bills.length = 0;
		if ( this.anom && this._anomApi ) {

			let list = [];
			try { list = this._anomApi.list() || []; } catch { list = []; }
			list = list.slice().sort( ( a, b ) => fin( a.distanceM, Infinity ) - fin( b.distanceM, Infinity ) ).slice( 0, 6 );
			want.push( [ 'ANOMALIES', 'wide' ], [ 'JUMP', 'btn' ], [ 'TARGET', 'btn' ] );
			if ( ! list.length ) want.push( [ 'NONE IN RANGE', 'mono' ] );
			for ( const a of list ) {

				const s = `${ a.kind === 'hole' ? 'HOLE' : 'WORM' }  ${ clip( a.name || a.login, 16 ) }${ Number.isFinite( a.distanceM ) ? '  ' + fmtR( a.distanceM ) + ' M' : '' }`;
				rows.push( [ a, s ] );
				want.push( [ s, 'mono' ] );

			}

		}

		const rw = this.atlas.need( want );
		if ( this._liveLabels ) { this._liveLabels( rw ); this._liveLabels = null; }

		for ( const [ p, id, s ] of plates ) {

			const hov = this.hoverBtn && this.hoverBtn.id === id && this.hoverBtn.side === p.side;
			const pr = this.pressed && this.pressed.id === id && this.pressed.side === p.side ? Math.max( 0, 1 - ( t - this.pressed.t ) / 0.35 ) : 0;
			const base = ! s.on ? DIM : s.tone === 'danger' ? DANGER : s.tone === 'act' ? AMBER : s.tone === 'anom' ? VIOLET : CYAN;
			const fill = p.strip ? ( ! s.on ? 0.02 : ( s.lit ? 0.2 : 0.055 ) + ( hov ? 0.08 : 0 ) + pr * 0.4 ) : ! s.on ? 0.05 : ( s.lit ? 0.3 : 0.12 ) + ( hov ? 0.08 : 0 ) + pr * 0.45;
			const edge = ! s.on ? 0.25 : ( hov ? 3 : s.lit ? 1.6 : 0.9 ) + pr;
			const c = p.c.clone().addScaledVector( p.n, - pr * 0.004 ); // pressed: the plate dips
			const du = p.w / 2, dv = p.d / 2;
			const at = ( a, b ) => [ c.x + p.u.x * a + p.v.x * b, c.y + p.u.y * a + p.v.y * b, c.z + p.u.z * a + p.v.z * b ];
			const k0 = at( - du, - dv ), k1 = at( du, - dv ), k2 = at( du, dv ), k3 = at( - du, dv );
			B.quad( k0, k1, k2, k3, col( base, fill ) );
			const ec = col( hov && s.on ? WHITE : base, edge ), ew = hov && s.on ? 0.004 : 0.0022;
			B.seg( k0, k1, ew, ec, true ); B.seg( k1, k2, ew, ec, true ); B.seg( k2, k3, ew, ec, true ); B.seg( k3, k0, ew, ec, true );
			const row = rw.get( s.label + '|btn' );
			if ( row ) {

				const h = Math.min( p.strip ? 0.032 : 0.044, ( p.w - ( p.strip ? 0.012 : 0.016 ) ) / row.aspect );
				const lc = c.clone().addScaledVector( p.n, 0.001 );
				const ink = p.strip && s.on && ! hov && ! s.lit ? [ 0.45 * base[ 0 ] + 0.55, 0.45 * base[ 1 ] + 0.55, 0.45 * base[ 2 ] + 0.55 ] : null; // the strip's small type: near white, tinted by its tone
				B.flatLabel( lc, p.u, p.v, h, row, col( ! s.on ? DIM : hov ? WHITE : s.lit ? WHITE : ink || base, ! s.on ? 0.6 : hov ? 2.4 : p.strip ? 2.2 : 1.7 ) );

			}

		}

		if ( stripOn ) for ( const S of STRIPS ) {

			if ( ! this._sides.includes( S.side ) ) continue;
			// the strip's bezel: a faint pane under the buttons and the readout, edged
			const at = ( a, b ) => [ S.c.x + S.u.x * a + S.v.x * b, S.c.y + S.u.y * a + S.v.y * b, S.c.z + S.u.z * a + S.v.z * b ];
			const hu = S.len / 2 + 0.02, b0 = - STRIP.d / 2 - 0.014, b1 = STRIP.d / 2 + 0.084;
			const q0 = at( - hu, b0 ), q1 = at( hu, b0 ), q2 = at( hu, b1 ), q3 = at( - hu, b1 );
			const nb = S.n.clone().multiplyScalar( - 0.002 );
			const sink = ( q ) => [ q[ 0 ] + nb.x, q[ 1 ] + nb.y, q[ 2 ] + nb.z ];
			B.quad( sink( q0 ), sink( q1 ), sink( q2 ), sink( q3 ), col( CYAN, 0.035 ) );
			const ec = col( CYAN, 0.55 );
			B.seg( q0, q1, 0.0016, ec, true ); B.seg( q1, q2, 0.0012, col( CYAN, 0.3 ), true ); B.seg( q2, q3, 0.0016, ec, true ); B.seg( q3, q0, 0.0012, col( CYAN, 0.3 ), true );
			const [ s1, s2, kind ] = this._stripText;
			const tone = kind === 'auto' ? AMBER : kind === 'warn' ? DANGER : PALE;
			for ( const [ str, off, c ] of [ [ s1, 0.064, col( tone, 2.7 ) ], [ s2, 0.033, col( PALE, 1.8 ) ] ] ) {

				const r = rw.get( str + '|mono' );
				if ( ! r ) continue;
				const h = Math.min( 0.025, ( S.len - 0.02 ) / r.aspect );
				const w = h * r.aspect, lc = new Vector3( ...at( - S.len / 2 + w / 2, STRIP.d / 2 + off - 0.012 ) ).addScaledVector( S.n, 0.001 );
				B.flatLabel( lc, S.u, S.v, h, r, c );

			}

			if ( kind === 'auto' ) { const blink = 0.5 + 0.5 * Math.abs( Math.sin( t * 2.4 ) ); B.seg( at( - hu, b1 ), at( hu, b1 ), 0.003, col( AMBER, 1.4 * blink ), true ); }

		}

		for ( const [ h, s ] of ticks ) B.label( [ 0.03, SURF + 0.01, h ], rw.get( s + '|mono' ), 0.03, 0, 0.016, col( PALE, 1.1 ), true );
		if ( ticks.length ) { const lr = rw.get( 'LOG SCALE|wide' ); B.label( [ 0.03, SURF + 0.01, HOLO_HL - 0.02 ], lr, 0.026, 0, 0.05, col( PALE, 0.9 ), true ); }
		if ( head ) {

			const hr = rw.get( head + '|wide' ), blink = ! sys && ! app.galaxy.full ? 0.55 + 0.45 * Math.abs( Math.sin( t * 2.2 ) ) : 1;
			const hy = sys ? T.holoUp - 0.04 : app.galaxy.full ? T.holoUp - 0.04 : 0.08;
			B.label( [ 0, hy, sys ? - HOLO_HL + 0.12 : app.galaxy.full ? - HOLO_HL + 0.12 : 0 ], hr, 0.045, - 0.045 * hr.aspect / 2, 0, col( tint, 1.3 * blink ), true );

		}

		if ( this.anom && this._anomApi ) {

			// a panel standing over the fore end: header, then a row per anomaly with its two buttons
			const A = [ 0, T.holoUp - 0.02, HOLO_HL - 0.3 ], lh = 0.034;
			const hr = rw.get( 'ANOMALIES|wide' );
			B.label( A, hr, 0.042, - 0.042 * hr.aspect / 2, 0.01, col( VIOLET, 1.6 ), true );
			if ( ! rows.length ) { const nr = rw.get( 'NONE IN RANGE|mono' ); B.label( A, nr, lh, - lh * nr.aspect / 2, - 0.045, col( DIM, 1.2 ), true ); }
			rows.forEach( ( [ a, s ], i ) => {

				const oy = - 0.06 - i * 0.055, r = rw.get( s + '|mono' ), x0 = - 0.34;
				B.label( A, r, lh, x0, oy, col( a.kind === 'hole' ? AMBER : VIOLET, 1.3 ), true );
				for ( const [ op, ox ] of [ [ 'JUMP', 0.08 ], [ 'TARGET', 0.2 ] ] ) {

					const on = op === 'JUMP' ? !! a.login && typeof this._anomApi.jump === 'function' : !! ( a.name || a.login ) && typeof this._anomApi.target === 'function';
					const br = rw.get( op + '|btn' ), bh = 0.03, bw = bh * br.aspect;
					const hov = this.hoverBill && this.hoverBill.i === i && this.hoverBill.op === op;
					B.label( A, br, bh, ox, oy, col( ! on ? DIM : hov ? WHITE : AMBER, ! on ? 0.5 : hov ? 2.6 : 1.5 ), true );
					this.bills.push( { i, op, a, on, A, x0: ox - 0.008, x1: ox + bw + 0.008, y0: oy - bh / 2 - 0.006, y1: oy + bh / 2 + 0.006 } );

				}

			} );

		}

		B.commit();

	}

	// ---- the pointer ----------------------------------------------------------------------------------------------------------

	// the ray through css px ( x, y ): _to, _td in table metres
	_ray( ck, x, y, w, h ) {

		ck._ray( x, y, w, h, _to, _td );
		_td.applyQuaternion( FRAME_I );
		_to.sub( CENTRE ).applyQuaternion( FRAME_I );

	}

	// the point on the pointer's ray nearest the view centre ( table metres ): what a wheel zooms about
	_rayNearCentre( ck, x, y, w, h ) {

		this._ray( ck, x, y, w, h );
		return this._nearCentre();

	}

	_nearCentre() {

		const o = this.view.off, t = Math.max( 0.05, ( o[ 0 ] - _to.x ) * _td.x + ( o[ 1 ] - _to.y ) * _td.y + ( o[ 2 ] - _to.z ) * _td.z );
		return new Vector3().copy( _to ).addScaledVector( _td, t );

	}

	// how a grab's pointer movement reads where the eye is: metres per css px at the content, and the eye's right and forward
	// along the table ( table metres )
	_grabFrame( ck, h ) {

		const o = this.view.off;
		_to.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I );
		const dist = Math.max( 0.4, Math.hypot( o[ 0 ] - _to.x, o[ 1 ] - _to.y, o[ 2 ] - _to.z ) );
		const head = facing( ck );
		const r = _v.set( 1, 0, 0 ).applyQuaternion( head ).applyQuaternion( FRAME_I ), f = _w.set( 0, 0, - 1 ).applyQuaternion( head ).applyQuaternion( FRAME_I );
		r.y = 0; f.y = 0;
		if ( r.lengthSq() < 1e-6 ) r.set( - f.z, 0, f.x );
		if ( f.lengthSq() < 1e-6 ) f.set( r.z, 0, - r.x );
		r.normalize(); f.normalize();
		return { mpp: dist * 2 * ck.th / h, rh: [ r.x, r.y, r.z ], fh: [ f.x, f.y, f.z ] };

	}

	// a grab: pointer movement ( css px ) moves the content. mods: { shift, alt, right }; h: the viewport's css height
	grab( ck, dx, dy, mods, h ) {

		const mode = mods.alt ? 'spin' : mods.shift || mods.right ? 'lift' : 'pan';
		const g = this._grabFrame( ck, h );
		this.grabMove( dx, dy, mode, g.mpp, g.rh, g.fh );

	}

	// distance along the ray to the table ( the hologram's volume, the surface and the rails ), or -1
	_volume() {

		const lo = [ - T.w / 2 - T.rail, SURF - 0.03, - T.l / 2 - T.rail ], hi = [ T.w / 2 + T.rail, HOLO_Y1, T.l / 2 + T.rail ];
		const o = [ _to.x, _to.y, _to.z ], d = [ _td.x, _td.y, _td.z ];
		let t0 = - Infinity, t1 = Infinity;
		for ( let i = 0; i < 3; i ++ ) {

			if ( Math.abs( d[ i ] ) < 1e-12 ) { if ( o[ i ] < lo[ i ] || o[ i ] > hi[ i ] ) return - 1; continue; }
			let a = ( lo[ i ] - o[ i ] ) / d[ i ], b = ( hi[ i ] - o[ i ] ) / d[ i ];
			if ( a > b ) [ a, b ] = [ b, a ];
			t0 = Math.max( t0, a ); t1 = Math.min( t1, b );

		}

		if ( t1 < Math.max( t0, 0 ) ) return - 1;
		const t = Math.max( t0, 0 );
		return t < REACH ? t : - 1;

	}

	// what the pointer is on: { kind: 'button', id, side } | { kind: 'bill', i, op, a } | { kind: 'planet', index, name } |
	// { kind: 'system', i, login } | { kind: 'table' } | null. uiOnly: the buttons and the list only
	pick( ck, x, y, w, h, uiOnly = false ) {

		if ( ! ck || this._openingNow ) return null;
		this._ray( ck, x, y, w, h );
		return this._pickRay( ck, uiOnly );

	}

	pickRay( ck, origin, dir, stop = ck?.xrRig ? ck.wallDistance( origin, dir ) : Infinity ) {

		if ( ! ck || this._openingNow ) return null;
		_to.copy( origin ).sub( CENTRE ).applyQuaternion( FRAME_I );
		_td.copy( dir ).applyQuaternion( FRAME_I );
		const hit = this._pickRay( ck, false );
		return hit && hit.t < stop ? hit : null;

	}

	_pickRay( ck, uiOnly ) {

		const tv = this._volume();
		if ( this.bills.length ) {

			// the list's rows face the eye: the hit in the camera's right / up at each row's anchor
			const head = facing( ck );
			const r = _v.set( 1, 0, 0 ).applyQuaternion( head ).applyQuaternion( FRAME_I ), u = _w.set( 0, 1, 0 ).applyQuaternion( head ).applyQuaternion( FRAME_I );
			const f = new Vector3().crossVectors( u, r );
			for ( const b of this.bills ) {

				const den = _td.dot( f );
				if ( Math.abs( den ) < 1e-6 ) continue;
				const tt = ( ( b.A[ 0 ] - _to.x ) * f.x + ( b.A[ 1 ] - _to.y ) * f.y + ( b.A[ 2 ] - _to.z ) * f.z ) / den;
				if ( tt <= 0 || tt > REACH ) continue;
				const px = _to.x + _td.x * tt - b.A[ 0 ], py = _to.y + _td.y * tt - b.A[ 1 ], pz = _to.z + _td.z * tt - b.A[ 2 ];
				const lx = px * r.x + py * r.y + pz * r.z, ly = px * u.x + py * u.y + pz * u.z;
				if ( lx > b.x0 && lx < b.x1 && ly > b.y0 && ly < b.y1 ) return { kind: 'bill', i: b.i, op: b.op, a: b.a, on: b.on, t: tt };

			}

		}

		if ( tv < 0 ) return null;
		// the buttons: the ray against each plate ( the rails' and the flight-plan strips' )
		for ( const p of ALL_PLATES ) {

			const id = this._slotId( p.id );
			if ( ! id || ! this.btn.has( id ) || ( this._sides && ! this._sides.includes( p.side ) ) ) continue;
			const den = _td.dot( p.n );
			if ( Math.abs( den ) < 1e-6 ) continue;
			const tt = _v.copy( p.c ).sub( _to ).dot( p.n ) / den;
			if ( tt <= 0 ) continue;
			_w.copy( _to ).addScaledVector( _td, tt ).sub( p.c );
			const u = _w.dot( p.u ), v = _w.dot( p.v );
			if ( Math.abs( u ) < p.w / 2 + 0.004 && Math.abs( v ) < p.d / 2 + 0.004 ) return { kind: 'button', id, side: p.side, t: tt, u: u / p.w + 0.5, v: 0.5 - v / p.d };

		}

		if ( uiOnly || this.charting && this.layer === 'system' ) return this.charting ? { kind: 'table', t: tv } : null;
		if ( this.layer === 'system' ) {

			let best = null, bd = PICK_RAD;
			for ( const e of this.planets ) {

				const p = this.mapPoint( e.p, _v );
				if ( ! this.inside( p ) ) continue;
				p.sub( _to );
				const along = p.dot( _td );
				if ( along <= 0 ) continue;
				const ang = Math.sqrt( Math.max( 0, p.lengthSq() - along * along ) ) / along;
				if ( ang < bd ) { bd = ang; best = { kind: 'planet', index: e.index, name: e.name, t: along }; }

			}

			if ( best ) return best;
			// the ship's predicted path: a pick there places the maneuver node at that point ( as a click on the NAV screen's path )
			const P = this._pathPts;
			if ( P && this._pathPickable ) {

				let bi = - 1, bt = 0, bd2 = PICK_RAD * 0.7;
				const n = P.length / 3, st = Math.max( 1, Math.floor( n / 900 ) );
				for ( let i = 0; i < n; i += st ) {

					const q = this.mapPoint( [ P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ], _v );
					if ( ! this.inside( q ) ) continue;
					q.sub( _to );
					const along = q.dot( _td );
					if ( along <= 0 ) continue;
					const ang = Math.sqrt( Math.max( 0, q.lengthSq() - along * along ) ) / along;
					if ( ang < bd2 ) { bd2 = ang; bi = i; bt = along; }

				}

				if ( bi >= 0 ) return { kind: 'path', index: bi, t: bt };

			}

			return { kind: 'table', t: tv };

		}

		const g = this.g;
		if ( ! g ) return { kind: 'table', t: tv };
		let best = - 1, bt = 0, bd = G_PICK_RAD;
		const P = g.P, Q = this.P.galaxy;
		for ( let i = 0; i < g.n; i ++ ) {

			const hq = this.place( P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ], Q, _v );
			if ( ! this.inside( hq ) ) continue;
			const px = hq.x - _to.x, py = hq.y - _to.y, pz = hq.z - _to.z;
			const along = px * _td.x + py * _td.y + pz * _td.z;
			if ( along <= 0 ) continue;
			const ang = Math.sqrt( Math.max( 0, px * px + py * py + pz * pz - along * along ) ) / along;
			if ( ang < bd ) { bd = ang; best = i; bt = along; }

		}

		return best >= 0 ? { kind: 'system', i: best, login: g.logins[ best ], t: bt } : { kind: 'table', t: tv };

	}

	// the pointer moved ( or the centre dot, walking ): remembered for the per-frame hover. Held on the hologram ( or on GRAB, or
	// with the grab key ), the movement moves the content: a drag pans, Shift or the right button lifts, Alt turns and tilts.
	// mods: { shift, alt }
	pointerMove( ck, x, y, w, h, mods = {} ) {

		this.rayHover = null;
		if ( this.down?.ray ) return false;
		const last = this.pointer;
		this.pointer = [ x, y, w, h ];
		const d = this.down;
		if ( d ) {

			d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
			if ( this.holding() && d.moved >= 3 ) this.grab( ck, x - d.px, y - d.py, { ...mods, right: d.button === 2 }, h );
			d.px = x; d.py = y;
			return true;

		}

		if ( this.keyGrab && last ) { this.grab( ck, x - last[ 0 ], y - last[ 1 ], mods, h ); return true; }
		return !! this.pick( ck, x, y, w, h, true ) || this._volumeAt( ck, x, y, w, h );

	}

	// the pointer locked ( walking with the centre dot ): the mouse's movement while a grab holds ( App feeds it instead of the
	// head's turn ). Returns whether it took it
	lookGrab( ck, dx, dy, mods, h ) {

		if ( ! this.holding() || ( ! dx && ! dy ) ) return false;
		const d = this.down;
		if ( d ) d.moved += Math.hypot( dx, dy );
		if ( ! d || d.moved >= 3 ) this.grab( ck, dx, dy, { ...mods, right: !! ( d && d.button === 2 ) }, h );
		return true;

	}

	_volumeAt( ck, x, y, w, h ) {

		this._ray( ck, x, y, w, h );
		return this._volume() >= 0 && ! this._openingNow;

	}

	// a press on the table takes the pointer ( free: the mouse is not locked; button: 0 left, 2 right, which only lifts )
	pointerDown( ck, x, y, w, h, free, button = 0 ) {

		const hit = this.pick( ck, x, y, w, h );
		return this._pressHit( hit, x, y, free, button );

	}

	_pressHit( hit, x, y, free, button ) {

		if ( ! hit || this.down?.ray || ( button === 2 && ( hit.kind === 'button' || hit.kind === 'bill' ) ) ) return false;
		this.down = { x, y, px: x, py: y, moved: 0, free, hit, button };
		this._grabT = performance.now() / 1000;
		this.idle = 0;
		return true;

	}

	pointerDownRay( ck, origin, dir, hit = this.pickRay( ck, origin, dir ) ) {

		if ( ! this._pressHit( hit, 0, 0, true, 0 ) ) return false;
		this.down.ray = new RayDrag( ck, origin, dir, hit.t );
		return true;

	}

	// A grip near the table works like Z. A held trigger on the map works like a mouse drag.
	pointerMoveRay( ck, origin, dir, hit, grip ) {

		this.rayHover = hit;
		this.pointer = null;
		if ( ! grip ) this.gripDrag = null;
		else if ( ! this.gripDrag ) this.gripDrag = new RayDrag( ck, origin, dir, Math.max( 0.4, hit?.t ?? 1 ) );
		const d = this.down, drag = d?.ray || this.gripDrag;
		if ( ! drag ) return;
		const x = drag.x, y = drag.y;
		if ( ! drag.move( origin, dir ) ) return;
		if ( this.holding() && ( ! d || drag.dragged ) && ( x !== drag.x || y !== drag.y ) ) this.grab( ck, drag.x - x, drag.y - y, {}, ck.viewH );

	}

	pointerUpRay( ck, origin, dir, hit, app ) {

		const d = this.down;
		if ( ! d?.ray ) return { consumed: false, action: null };
		this.pointerMoveRay( ck, origin, dir, hit, false );
		const result = this._releaseHit( hit, app.world, app );
		result.clicked = !! hit && ! d.ray.dragged;
		return result;

	}

	// the release: a click on a button presses it, on a planet or a galaxy system picks it. Returns what the app has to do
	// ( for App._holoTableAct ) or null; consumed says whether the table had the press
	pointerUp( ck, x, y, w, h, view, world, app ) {

		if ( ! this.down || this.down.ray ) return { consumed: false, action: null };
		return this._releaseHit( this.pick( ck, x, y, w, h ), world, app );

	}

	_releaseHit( hit, world, app ) {

		const d = this.down;
		this.down = null;
		if ( ! d ) return { consumed: false, action: null };
		if ( d.hit.kind === 'button' && d.hit.id === 'grab' ) { this.fired.push( 'grab' ); return { consumed: true, action: null }; } // a hold, not a click
		if ( d.ray?.dragged ) return { consumed: true, action: null };
		if ( ( d.moved >= 5 || d.button === 2 ) && d.hit.kind !== 'button' && d.hit.kind !== 'bill' ) return { consumed: true, action: null };
		if ( ! hit ) return { consumed: true, action: null };
		if ( hit.kind === 'button' ) return { consumed: true, action: this.press( hit.id, app, hit.side ) };
		if ( hit.kind === 'bill' ) {

			if ( ! hit.on ) return { consumed: true, action: null };
			this.fired.push( 'anom' + hit.op );
			return { consumed: true, action: { type: hit.op === 'JUMP' ? 'anomJump' : 'anomTarget', login: hit.a.login, name: hit.a.name || hit.a.login } };

		}

		if ( hit.kind === 'planet' ) { this.sel = hit.index; this.lockShip = false; this.setCenter( true, 'system' ); this._cFrom = this.sc.slice(); this._cU = 0; return { consumed: true, action: null }; }
		if ( hit.kind === 'path' ) { this.fired.push( 'path' ); return { consumed: true, action: { type: 'orbit', op: 'nodeAt', index: hit.index } }; }
		if ( hit.kind === 'system' ) {

			// a click on the current system, picked already, drills back in
			if ( hit.login === this.gSel && world && hit.login === world.login ) this.setLayer( 'system', app );
			else { this.gSel = hit.login; this.setCenter( true, 'galaxy' ); }
			return { consumed: true, action: null };

		}

		return { consumed: true, action: null };

	}

	// a button pressed ( by a click, or by a test ): the table's own buttons act here, the rest come back for the app
	press( id, app, side = 1 ) {

		const s = this.btn.get( id );
		if ( ! s || ! s.on ) return null;
		this.pressed = { id, side, t: performance.now() / 1000 };
		this.fired.push( id );
		if ( this.fired.length > 40 ) this.fired.shift();
		this.idle = 0;
		const world = app ? app.world : null, view = app && app.orbit ? app.orbit.view : null;
		switch ( id ) {

			case 'layer': this.setLayer( this.layer === 'system' ? 'galaxy' : 'system', app ); return null;
			case 'back': this.setLayer( 'system', app ); return null;
			case 'zoomIn': this.zoomBy( STEP_ZOOM ); return null;
			case 'zoomOut': this.zoomBy( 1 / STEP_ZOOM ); return null;
			case 'grab': return null;
			case 'fit': this.fit( view, world ); return null;
			case 'center': if ( this.layer === 'system' && this.lockShip ) { this.lockShip = false; if ( this.sel >= 0 ) { this._cFrom = this.sc.slice(); this._cU = 0; return null; } } this.setCenter( ! this.lock[ this.layer ] ); return null;
			case 'rotL': this.view.yawT -= STEP_TURN; return null;
			case 'rotR': this.view.yawT += STEP_TURN; return null;
			case 'reset': this.resetView( view, world ); return null;
			case 'anom': this.anom = ! this.anom; return null;
			case 'jump': this._jumpTo = this.gSel; this._jumpSeen = false; return { type: 'jump', login: this.gSel };
			case 'course': return { type: 'course', login: app && app.courseSystem && this.gSel === app.courseSystem ? null : this.gSel };
			case 'courseNext': return { type: 'courseNext' };
			case 'target': case 'plot': case 'engage': return { type: id, name: this._selName };
			case 'warp': case 'cancel': return { type: id, name: this._selName };
			case 'sNode': return { type: 'orbit', op: 'node' };
			case 'sBurn': return { type: 'orbit', op: 'burn' };
			case 'sDel': return { type: 'orbit', op: 'del' };
			case 'sA0': case 'sA1': case 'sA2': return { type: 'orbit', op: 'axis', axis: Number( id[ 2 ] ) };
			case 'sM0': case 'sM1': case 'sM2': case 'sP0': case 'sP1': case 'sP2': return { type: 'orbit', op: 'adj', axis: Number( id[ 2 ] ), sign: id[ 1 ] === 'P' ? 1 : - 1 };
			case 'sShip': this.centreShip( ! this.lockShip, view, world ); return null;
			case 'sAuto': return { type: 'autoWarp' };
			default: return null;

		}

	}

	wheel( ck, x, y, dy, w, h ) {

		if ( ! this.pick( ck, x, y, w, h, true ) && ! this._volumeAt( ck, x, y, w, h ) ) return false;
		this.zoom( dy, this._rayNearCentre( ck, x, y, w, h ) );
		return true;

	}

	wheelRay( origin, dir, dy ) {

		_to.copy( origin ).sub( CENTRE ).applyQuaternion( FRAME_I );
		_td.copy( dir ).applyQuaternion( FRAME_I );
		this.zoom( dy, this._nearCentre() );

	}

	// how far the eye is from the table's axis ( metres ): Q / E turn the map only near it
	distance( ck ) {

		const e = _v.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I );
		return Math.hypot( Math.max( 0, Math.abs( e.x ) - T.w / 2 ), Math.max( 0, Math.abs( e.z ) - T.l / 2 ) );

	}

}

function lerp3( a, b, u ) { return [ a.x + ( b.x - a.x ) * u, a.y + ( b.y - a.y ) * u, a.z + ( b.z - a.z ) * u ]; }
function sameKey( a, b ) { if ( ! Array.isArray( a ) || ! Array.isArray( b ) ) return a === b; return a.length === b.length && a.every( ( x, i ) => x === b[ i ] ); }
const fmtR = ( x ) => ! Number.isFinite( x ) ? 'inf' : x < 10 ? x.toFixed( 1 ) : x < 1e4 ? x.toFixed( 0 ) : ( x / 1000 ).toFixed( 0 ) + 'k';
const fmtS = ( s ) => ! Number.isFinite( s ) ? '' : s < 60 ? `${ Math.max( 0, Math.round( s ) ) }s` : `${ Math.floor( s / 60 ) }m${ String( Math.round( s % 60 ) ).padStart( 2, '0' ) }s`;
const clip = ( s, n ) => s.length > n ? s.slice( 0, n - 1 ) + '…' : s;
const fmtN = ( n ) => ( n || 0 ).toLocaleString( 'en-US' );
const fmtV = ( x ) => `${ x < 0 ? '-' : '+' }${ Math.abs( x ).toFixed( 3 ) }`;
const fmtW = ( w ) => w >= 1000 ? `${ w / 1000 }K` : String( w );

export { CENTRE as HOLO_CENTRE, K_MIN as HOLO_K_MIN, K_MAX as HOLO_K_MAX, G_FIT as HOLO_G_FIT };
