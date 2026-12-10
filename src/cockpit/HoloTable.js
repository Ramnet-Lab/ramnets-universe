import { Mesh, BufferGeometry, BufferAttribute, Vector3, Quaternion } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { LAYERS } from '../engine/render/SceneRenderer.js';
import { HOLO_TABLE } from './layout.js';
import { holoMaterial, holoMapR, holoUnmapR, HOLO_D, HOLO_HW, HOLO_HL } from './HoloTableMaterial.js';
import { centerOf, STAR_T } from '../data/seed.js';
import { knownSystems } from '../data/galaxy.js';
import { blackbodyRGB } from '../render/Blackbody.js';

// The cartography table: a pool-table sized slab aft of the pilot chair ( layout.js HOLO_TABLE ), with a hologram over its whole
// playing surface and a row of lit buttons on each long rail.
//
// Two layers on the same table:
//   SYSTEM  the current system in true 3D: orbits, planets, the ship, the predicted and planned paths, the wormholes far out. Radii
//           are on a log scale ( HoloTableMaterial holoMapR ), so the innermost planet and the outermost wormhole both read;
//           a scale bar on the surface shows the decades.
//   GALAXY  the galaxy chart's own 3D points ( the accounts' x, y, z, as src/ui/GalaxyChart.js draws them ), tinted and sized
//           as the chart and World tint them ( seed.js centerOf ): one point per system, the home and the current system
//           marked, the wormholes from here drawn as links. A click selects a system, JUMP travels there ( App.travel, as the
//           chart does ), a click on the current system drills back in.
// The buttons ( _buttons ) work either layer: GALAXY / SYSTEM, ZOOM - / +, FIT, ROT L / R, RESET; in the system TARGET, PLOT,
// ENGAGE, WARP, CANCEL for the planet picked on the table; in the galaxy JUMP and BACK; ANOMALIES lists app.anomalies when
// that exists. Buttons that do not apply are dimmed. The wheel zooms, a drag turns, Q / E turn, a double click fits.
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
const K_MIN = HOLO_D / 3e5, K_MAX = HOLO_D / 12; // system zoom limits ( 1 / M ): FIT reach from 300000 M down to 12 M
const G_E = 4; // the galaxy's thickness, exaggerated over the chart's so its depth reads on the table
const G_FIT = T.w / 2, G_MIN = G_FIT * 0.7, G_MAX = G_FIT * 60; // galaxy scale ( table metres per chart unit )
const IDLE_S = 10, IDLE_RATE = 0.06; // seconds without a touch before it turns on its own, and how fast ( rad / s )
const PICK_RAD = 0.03; // radians: how far off the ray a planet still hovers
const G_PICK_RAD = 0.016; // and a galaxy point
const REACH = 5; // metres: the table answers the pointer from this far
const TURN_RATE = 1.4; // rad / s with Q / E
const STEP_ZOOM = 1.8, STEP_TURN = Math.PI / 6;

// the buttons: plates on each long rail, tilted toward whoever stands there; slot order is the reading order from that side
const BTN = { w: 0.162, d: 0.094, gap: 0.011, groupGap: 0.05, tilt: 0.5, lift: 0.006 };
const SLOTS = [ 'layer', 'zoomOut', 'zoomIn', 'fit', 'center', 'rotL', 'rotR', 'reset', '|', 'a0', 'a1', 'a2', 'a3', 'a4', '|', 'anom' ];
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
		this.texture = new Texture( { label: 'holo table labels', width: ATLAS_W, height: ROW * ROWS, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'linearClamp' } );
		this.texture.getGPU();
		this.rows = new Map(); // text|style -> { u0, u1, v0, v1, aspect }
		this.key = '';

	}

	// make sure these [ text, style ] pairs are in the atlas; returns the rows by text|style
	need( list ) {

		const key = list.map( ( [ t, s ] ) => t + '|' + s ).join( '\n' );
		if ( key === this.key ) return this.rows;
		this.key = key;
		const ctx = this.ctx;
		ctx.clearRect( 0, 0, ATLAS_W, ROW * ROWS );
		this.rows.clear();
		ctx.textBaseline = 'middle';
		ctx.fillStyle = '#fff';
		const seen = new Set();
		let i = 0;
		for ( const [ text, style ] of list ) {

			const id = text + '|' + style;
			if ( seen.has( id ) || i >= ROWS ) continue;
			seen.add( id );
			ctx.font = style === 'mono' ? "500 30px 'Martian Mono', ui-monospace, monospace" : style === 'wide' ? "400 27px 'Michroma', 'Barlow', sans-serif" : style === 'btn' ? "400 34px 'Michroma', 'Barlow', sans-serif" : "600 36px 'Barlow', system-ui, sans-serif";
			if ( 'letterSpacing' in ctx ) ctx.letterSpacing = style === 'wide' || style === 'btn' ? '3px' : '0px';
			let s = text;
			while ( ctx.measureText( s ).width > ATLAS_W - 16 && s.length > 4 ) s = s.slice( 0, - 2 ) + '…';
			const w = Math.ceil( ctx.measureText( s ).width ) + 12;
			ctx.fillText( s, 6, i * ROW + ROW / 2 + 2 );
			this.rows.set( id, { u0: 0, u1: w / ATLAS_W, v0: i * ROW / ( ROW * ROWS ), v1: ( i + 1 ) * ROW / ( ROW * ROWS ), aspect: w / ROW } );
			i ++;

		}

		GPU.queue.copyExternalImageToTexture( { source: this.canvas }, { texture: this.texture.getGPU() }, [ ATLAS_W, ROW * ROWS ] );
		generateMipmaps( this.texture );
		return this.rows;

	}

}

const _o = new Vector3(), _d = new Vector3(), _to = new Vector3(), _td = new Vector3(), _v = new Vector3(), _w = new Vector3();
const _q = new Quaternion(), _qi = new Quaternion(), _up = new Vector3( 0, 1, 0 );
const fin = ( x, d = 0 ) => Number.isFinite( x ) ? x : d;
const col = ( c, a ) => [ c[ 0 ], c[ 1 ], c[ 2 ], a ];
const isPlanet = ( b ) => b && ( b.kind === 'planet' || b.kind === 'fork' ) && ! b.prologue;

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
			m.renderOrder = 2;
			m.userData.holoMap = kind !== 2; // the ui mesh stays square to the table

		}

		this.layer = 'system'; // 'system' | 'galaxy'
		this.anom = false; // the anomalies overlay and list
		this.yaw = 0; this.yawT = 0; // the map's turn about the table's axis, and where it is easing to
		this.k = this.kT = 1 / 60; // system zoom ( 1 / M ), eased toward kT
		this.gs = this.gsT = G_FIT; this.gc = [ 0, 0, 0 ]; this.gcT = [ 0, 0, 0 ]; // galaxy scale and centre
		// CENTER: the view locked on the selection ( a planet in the system layer, a system in the galaxy ), per layer. The system
		// map's centre sc ( M ) eases from where it was ( _cFrom ) onto the planet as it orbits ( _cU 0 -> 1 ), or back to the star
		this.lock = { system: false, galaxy: false };
		this.sc = [ 0, 0, 0 ]; this._cFrom = [ 0, 0, 0 ]; this._cU = 1;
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

	// ---- the maps -------------------------------------------------------------------------------------------------------------

	// system point ( M, round the centre ) -> table metres ( the map frame, before its turn )
	mapPoint( p, out = new Vector3() ) {

		const c = this.sc, x = ( p[ 0 ] ?? p.x ) - c[ 0 ], y = ( p[ 1 ] ?? p.y ) - c[ 1 ], z = ( p[ 2 ] ?? p.z ) - c[ 2 ];
		const r = Math.hypot( x, y, z );
		const s = r > 1e-9 ? holoMapR( r, this.k ) / r : 0;
		return out.set( x * s, y * s, z * s );

	}

	// galaxy point i -> table metres ( the map frame )
	galPoint( i, out = new Vector3() ) {

		const P = this.g.P, c = this.gc, s = this.gs;
		return out.set( ( P[ i * 3 ] - c[ 0 ] ) * s, ( P[ i * 3 + 1 ] - c[ 1 ] ) * s, ( P[ i * 3 + 2 ] - c[ 2 ] ) * s );

	}

	// map frame -> ship space
	toShip( h, out = new Vector3() ) {

		return out.copy( h ).applyQuaternion( _q.setFromAxisAngle( _up, this.yaw ) ).applyQuaternion( FRAME ).add( CENTRE );

	}

	// table frame ( the ui's, square to the table ) -> ship space
	tableToShip( h, out = new Vector3() ) {

		return out.copy( h ).applyQuaternion( FRAME ).add( CENTRE );

	}

	// a button's plate centre in ship space ( side: 1 starboard rail, -1 port rail )
	buttonShip( id, side = 1 ) {

		const p = PLATES.find( ( b ) => b.side === side && this._slotId( b.id ) === id );
		return p ? this.tableToShip( p.c ) : null;

	}

	// on the rail's face: whether the map point lies inside the projection ( table frame )
	inside( h ) {

		const c = Math.cos( this.yaw ), s = Math.sin( this.yaw );
		const tx = h.x * c + h.z * s, tz = - h.x * s + h.z * c;
		return Math.abs( tx ) < HOLO_HW && Math.abs( tz ) < HOLO_HL && h.y < T.holoUp && - h.y < T.holoDown;

	}

	_apply() {

		_q.setFromAxisAngle( _up, this.yaw );
		_q.premultiply( FRAME );
		for ( const k in this.meshes ) this.meshes[ k ].quaternion.copy( this.meshes[ k ].userData.holoMap ? _q : FRAME );
		for ( const m of [ this.material, this.gMaterial ] ) {

			const u = m.uniforms, c = m === this.material ? this.sc : this.gc; // the system map's centre ( M ), the galaxy's ( chart units )
			u.hk.value = this.k; u.hYaw.value = this.yaw; u.gx.value = c[ 0 ]; u.gy.value = c[ 1 ]; u.gz.value = c[ 2 ]; u.gs.value = this.gs;

		}

	}

	// SYSTEM: frame the predicted path and the target, else the system's planets. GALAXY: the whole galaxy
	fit( view, world ) {

		this.idle = 0;
		if ( this.layer === 'galaxy' ) { this.gsT = G_FIT; if ( ! this.lock.galaxy ) this.gcT = [ 0, 0, 0 ]; return; }
		// centred on a planet: frame the path, the target and the ship round it. Else round the star, and every orbit too
		const c = this.lock.system ? this._centreTarget() || [ 0, 0, 0 ] : [ 0, 0, 0 ];
		const far = ( x, y, z ) => Math.hypot( x - c[ 0 ], y - c[ 1 ], z - c[ 2 ] );
		let r = 0;
		const v = view;
		if ( v && v.path ) {

			const P = v.path;
			for ( let i = 0; i < P.length; i += 3 ) { const q = far( P[ i ], P[ i + 1 ], P[ i + 2 ] ); if ( q < 3e5 && q > r ) r = q; }

		}

		if ( v && v.target ) r = Math.max( r, far( ...v.target.pos ) );
		if ( this._shipP ) r = Math.max( r, far( ...this._shipP ) );
		if ( world && ! this.lock.system ) for ( const b of world.bodies ) if ( isPlanet( b ) ) r = Math.max( r, fin( b.params.orbitRadius ) );
		if ( r > 0 ) this.kT = Math.min( K_MAX, Math.max( K_MIN, HOLO_D / r ) ); // the farthest at fitR

	}

	zoom( dy ) {

		const f = Math.exp( - dy * 0.0016 );
		if ( this.layer === 'galaxy' ) this._gZoom( f ); else this.kT = Math.min( K_MAX, Math.max( K_MIN, this.kT * f ) );
		this.idle = 0;

	}

	// galaxy zoom: in toward the picked system ( else the current one ), out back toward the whole
	_gZoom( f ) {

		this.gsT = Math.min( G_MAX, Math.max( G_MIN, this.gsT * f ) );
		const g = this.g;
		const i = g ? ( this.gSel && g.at.has( this.gSel ) ? g.at.get( this.gSel ) : g.at.has( this._login ) ? g.at.get( this._login ) : - 1 ) : - 1;
		if ( this.lock.galaxy ) return; // the lock keeps the picked system at the centre ( update )
		if ( f > 1 && i >= 0 ) this.gcT = [ g.P[ i * 3 ], g.P[ i * 3 + 1 ], g.P[ i * 3 + 2 ] ];
		if ( this.gsT <= G_FIT * 1.01 ) this.gcT = [ 0, 0, 0 ];

	}

	turn( dir, dt ) {

		if ( ! dir ) return;
		this.yaw += dir * TURN_RATE * dt;
		this.yawT = this.yaw;
		this.idle = 0;

	}

	// the CENTER lock's target: the picked planet's position this frame ( M ), or null
	_centreTarget() {

		const e = this.sel >= 0 ? this.planets.find( ( q ) => q.index === this.sel ) : null;
		return e ? e.p : null;

	}

	// CENTER on or off for a layer ( the current one by default ); on needs something picked there
	setCenter( on, layer = this.layer ) {

		if ( layer === 'system' ) {

			const want = !! on;
			if ( want === this.lock.system ) return;
			this.lock.system = want;
			this._cFrom = this.sc.slice(); this._cU = 0;

		} else this.lock.galaxy = !! on && !! this.gSel;
		this.idle = 0;

	}

	// per frame: the system map's centre onto the locked planet ( which moves ) or back to the star; the galaxy's onto its pick
	_centreFrame( dt ) {

		let tgt = this.lock.system ? this._centreTarget() : null;
		if ( this.lock.system && ! tgt ) { this.lock.system = false; this._cFrom = this.sc.slice(); this._cU = 0; }
		tgt = tgt || [ 0, 0, 0 ];
		this._cU = Math.min( 1, this._cU + dt * 2.5 );
		const u = this._cU * this._cU * ( 3 - 2 * this._cU );
		for ( let i = 0; i < 3; i ++ ) this.sc[ i ] = this._cFrom[ i ] + ( tgt[ i ] - this._cFrom[ i ] ) * u;
		const g = this.g;
		if ( this.lock.galaxy && g && this.gSel && g.at.has( this.gSel ) ) { const i = g.at.get( this.gSel ); this.gcT = [ g.P[ i * 3 ], g.P[ i * 3 + 1 ], g.P[ i * 3 + 2 ] ]; }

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
		if ( this.idle > IDLE_S && ! this.down ) { this.yaw += IDLE_RATE * dt; this.yawT = this.yaw; }
		this.yaw += ( this.yawT - this.yaw ) * ( 1 - Math.exp( - dt * 7 ) );
		if ( Math.abs( this.yaw ) > Math.PI * 4 ) { const w = Math.round( this.yaw / ( Math.PI * 2 ) ) * Math.PI * 2; this.yaw -= w; this.yawT -= w; }
		const e = 1 - Math.exp( - dt * 6 );
		this.k *= Math.pow( this.kT / this.k, e );
		this.gs *= Math.pow( this.gsT / this.gs, e );
		for ( let i = 0; i < 3; i ++ ) this.gc[ i ] += ( this.gcT[ i ] - this.gc[ i ] ) * e;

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
				continue;

			}

			if ( ! isPlanet( b ) ) continue;
			const pe = pl[ n ] || ( pl[ n ] = { index: - 1, name: '', fork: false, p: [ 0, 0, 0 ], r: 0, tilt: 0 } );
			pe.index = i; pe.name = app._bodyName( b ); pe.fork = b.kind === 'fork';
			pe.p[ 0 ] = b.position.x; pe.p[ 1 ] = b.position.y; pe.p[ 2 ] = b.position.z;
			pe.r = fin( b.params.orbitRadius ); pe.tilt = fin( b.params.orbitTilt );
			n ++;

		}

		pl.length = n; wm.length = nw;
		this.stats.planets = n;
		// the app's selection ( from a screen, the card, Mars ) becomes the table's pick; a pick that left the system goes
		if ( app.selected !== this._appSel ) { this._appSel = app.selected; if ( isPlanet( world.bodies[ app.selected ] ) ) { this.sel = app.selected; this.setCenter( true, 'system' ); } }
		if ( this.sel >= 0 && ! pl.some( ( q ) => q.index === this.sel ) ) this.sel = - 1;
		this._centreFrame( dt );
		this._apply();

		if ( this.layer === 'galaxy' || this.anom ) this._needGalaxy( app.galaxy );
		if ( this.layer === 'galaxy' ) this._galaxyIndex( app.galaxy );

		this._btnState( app, view );

		// the hover under the pointer ( the centre dot when walking under pointer lock )
		this.hover = - 1; this.hoverBtn = null; this.hoverBill = null;
		if ( this.pointer && cockpit && ! opening ) {

			const [ x, y, w, h ] = this.pointer;
			const galPick = this.layer !== 'galaxy' || t0 - this._gPickAt > 50; // the galaxy's 14k points: 20 picks a second
			if ( galPick ) {

				if ( this.layer === 'galaxy' ) this._gPickAt = t0;
				const hit = this.pick( cockpit, x, y, w, h );
				if ( hit && hit.kind === 'planet' ) this.hover = hit.index;
				if ( hit && hit.kind === 'button' ) this.hoverBtn = hit;
				if ( hit && hit.kind === 'bill' ) this.hoverBill = hit;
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
				if ( ! charting && first ) { this.fit( null, world ); this.k = this.kT; } // a new system: framed on its planets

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

				B.line( ring( e.r, e.tilt ), 129, 1, 0.0016, col( e.fork ? PALE : CYAN, e.fork ? 0.32 : 0.42 ) );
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
			if ( isPlanet( b ) ) {

				const P = new Float32Array( 129 * 3 ), r = fin( b.params.orbitRadius ), tilt = fin( b.params.orbitTilt );
				for ( let i = 0; i <= 128; i ++ ) { const th = i / 128 * Math.PI * 2, zp = - r * Math.sin( th ); P[ i * 3 ] = r * Math.cos( th ); P[ i * 3 + 1 ] = - Math.sin( tilt ) * zp; P[ i * 3 + 2 ] = Math.cos( tilt ) * zp; }
				B.line( P, 129, 1, 0.0024, col( WHITE, 0.75 ) );

			}

			if ( view.target && view.target.orbit ) { const O = view.target.orbit; B.line( O, O.length / 3, 1, 0.0022, col( AMBER, 0.7 ), { closed: true, dash: true } ); }
			const line = ( P, c, dash ) => {

				if ( ! P || P.length < 6 ) return;
				const n = P.length / 3, stride = Math.max( 1, Math.ceil( n / 700 ) );
				B.line( P, n, stride, 0.0026, c, { dash } );
				segs += Math.ceil( n / stride );

			};

			line( view.path, col( INK, 1.1 ), false );
			if ( view.plan ) line( view.plan, view.planAuto ? col( AMBER, 1 ) : col( CYAN, 1.3 ), true );

		}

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

				const f = ( t * 0.35 + i / 3 ) % 1, y = SURF + 0.02 + f * ( T.holoDown + T.holoUp ) * 0.8, a = Math.sin( f * Math.PI );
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
		const hr = Math.max( 0.008, holoMapR( rH * 1.5, this.k ) );
		if ( cen && cen.kind === 'star' ) {

			const c = cen.color || [ 1, 0.85, 0.6 ];
			B.sprite( [ 0, 0, 0 ], Math.max( 0.03, hr * 3 ), 2, col( [ 0.55 + 0.45 * c[ 0 ], 0.55 + 0.45 * c[ 1 ], 0.55 + 0.45 * c[ 2 ] ], 2.2 ) );

		} else B.sprite( [ 0, 0, 0 ], hr * 2 / 0.55, 3, col( AMBER, 1.2 ) );

		// the wormholes, far out: violet rings
		for ( const w of this.worms ) B.sprite( w.p, 0.02, 4, col( VIOLET, this.anom ? 1.8 : 0.9 ) );

		// the planets
		const sel = this.sel, tgt = view && view.target ? view.target : null;
		let selE = null, hovE = null, tgtE = null;
		for ( const e of this.planets ) {

			const isSel = e.index === sel, isHov = e.index === this.hover, isTgt = tgt && tgt.name === e.name;
			if ( isSel ) selE = e;
			if ( isHov ) hovE = e;
			if ( isTgt ) tgtE = e;
			B.sprite( e.p, isSel || isHov ? 0.034 : 0.022, 2, col( e.fork ? PALE : INK, isSel || isHov ? 2.2 : e.fork ? 0.9 : 1.4 ) );
			if ( isSel ) B.sprite( e.p, 0.05, 4, col( CYAN, 1.6 ) );
			if ( isHov && ! isSel ) B.sprite( e.p, 0.045, 4, col( WHITE, 0.9 ) );

		}

		if ( tgt ) B.sprite( tgt.pos, 0.06, 4, col( AMBER, 1.5 ) );

		// drop lines from the picked planet and the ship to the map plane: the third dimension at a glance
		const drop = ( p, c ) => { const h = this.mapPoint( p, _v ); B.seg( [ h.x, h.y, h.z ], [ h.x, 0, h.z ], 0.0012, c, true ); B.sprite( this._unmap( h.x, 0, h.z ), 0.012, 4, c ); };
		if ( selE ) drop( selE.p, col( CYAN, 0.5 ) );

		// the ship: a bright diamond, its heading and its drop line
		const sp = app.ship.position, ship = [ sp.x, sp.y, sp.z ];
		const hs = this.mapPoint( ship, new Vector3() );
		_d.set( 0, 0, - 1 ).applyQuaternion( app.ship.quaternion );
		B.sprite( ship, 0.034, 7, col( CYAN, 2.4 ) );
		B.seg( [ hs.x, hs.y, hs.z ], [ hs.x + _d.x * 0.06, hs.y + _d.y * 0.06, hs.z + _d.z * 0.06 ], 0.002, col( CYAN, 1.4 ), true );
		drop( ship, col( CYAN, 0.45 ) );

		// apsides, the closest approach ( or encounter ) and the maneuver node
		if ( view && view.orbit && view.orbit.apsides ) for ( const a of view.orbit.apsides ) if ( a.pos ) B.sprite( a.pos, 0.014, 2, col( INK, 0.8 ) );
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
			if ( nd.dir ) { const h = this.mapPoint( nd.pos, new Vector3() ); B.seg( [ h.x, h.y, h.z ], [ h.x + nd.dir[ 0 ] * 0.06, h.y + nd.dir[ 1 ] * 0.06, h.z + nd.dir[ 2 ] * 0.06 ], 0.0022, col( nd.auto ? AMBER : WHITE, 1.4 ), true ); }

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
		this._liveLabels = ( rw ) => {

			for ( const [ e, cl, a ] of named ) { B.label( e.p, rw.get( e.name + '|name' ), 0.075, 0.026, 0.022, col( cl, a ) ); L.push( e.name ); }
			if ( orb ) { B.label( selE.p, rw.get( orb + '|mono' ), 0.03, 0.024, - 0.022, col( PALE, 1.1 ) ); L.push( orb ); }
			if ( enc ) { B.label( c.shipPos, rw.get( enc + '|mono' ), 0.03, 0.024, - 0.02, col( c.encounter ? WHITE : AMBER, 1.4 ) ); L.push( enc ); }
			for ( const w of worms ) { B.label( w.p, rw.get( w.login + '|mono' ), 0.028, 0.018, 0.0, col( VIOLET, 1.3 ) ); L.push( w.login ); }
			B.commit();

		};

	}

	// table metres -> a map point that the shader's map lands there ( for markers placed in table metres )
	_unmap( x, y, z ) {

		const h = Math.hypot( x, y, z ), c = this.sc;
		if ( h < 1e-9 ) return [ c[ 0 ], c[ 1 ], c[ 2 ] ];
		const s = holoUnmapR( h, this.k ) / h;
		return [ x * s + c[ 0 ], y * s + c[ 1 ], z * s + c[ 2 ] ];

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

		if ( slot[ 0 ] !== 'a' || slot === 'anom' ) return slot;
		const i = Number( slot[ 1 ] );
		return ( this.layer === 'system' ? [ 'target', 'plot', 'engage', 'warp', 'cancel' ] : [ 'jump', 'back', null, null, null ] )[ i ];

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
		const canC = sys ? !! pe : !! this.gSel;
		set( 'center', this.lock[ this.layer ] ? 'CENTERED' : 'CENTER', map && ( canC || this.lock[ this.layer ] ), this.lock[ this.layer ], 'view' );
		set( 'target', 'TARGET', pe && ! busy, pe && app.selected === pe.index, 'act' );
		set( 'plot', 'PLOT', pe && ! busy, pe && app.course === pe.name, 'act' );
		set( 'engage', 'ENGAGE', pe && flying && ! busy && o, ap && ap.active && ap.kind === 'transfer', 'act' );
		set( 'warp', `WARP ${ tw ? fmtW( tw.level ) : 1 }X`, tw && ! busy, tw && tw.level > 1, 'act' );
		set( 'cancel', 'CANCEL', ! busy && ( ( ap && ap.active ) || app.course || pe ), false, 'danger' );
		const here = app.world.login;
		set( 'jump', 'JUMP', this.gSel && this.gSel !== here && ! busy, !! this._jumpTo, 'act' );
		set( 'back', 'BACK', ! opening, false, 'view' );
		set( 'anom', 'ANOMALIES', an && ! opening, this.anom && an, 'anom' );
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
			B.seg( [ a[ 0 ], ys, a[ 1 ] ], [ a[ 0 ], T.holoUp * 0.7, a[ 1 ] ], 0.0016, col( tint, 0.28 ), true );

		}

		B.quad( [ inner[ 0 ][ 0 ], ys, inner[ 0 ][ 1 ] ], [ inner[ 1 ][ 0 ], ys, inner[ 1 ][ 1 ] ], [ inner[ 2 ][ 0 ], ys, inner[ 2 ][ 1 ] ], [ inner[ 3 ][ 0 ], ys, inner[ 3 ][ 1 ] ], ci );

		// the buttons: a plate, a frame and the label laid on it, on each long rail
		const plates = [];
		let nb = 0;
		// only the rail on the eye's side: the far rail's plates face away. At an end of the table, both
		const ex = ck ? _v.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I ).x : 1;
		this._sides = Math.abs( ex ) > T.w / 2 ? [ Math.sign( ex ) ] : SIDES;
		for ( const p of PLATES ) {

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

				const r = Math.pow( 10, d ), h = holoMapR( r, this.k );
				if ( h < 0.03 || h > zMax ) continue;
				B.seg( [ x0 - 0.022, y, h ], [ x0 + 0.022, y, h ], 0.0018, col( PALE, 0.8 ), true );
				const s = d >= 3 ? `${ Math.pow( 10, d - 3 ) }K M` : `${ r } M`;
				ticks.push( [ h, s ] );
				want.push( [ s, 'mono' ] );

			}

			want.push( [ 'LOG SCALE', 'wide' ] );

		}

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
			const fill = ! s.on ? 0.05 : ( s.lit ? 0.3 : 0.12 ) + ( hov ? 0.08 : 0 ) + pr * 0.45;
			const edge = ! s.on ? 0.25 : ( hov ? 3 : s.lit ? 1.6 : 0.9 ) + pr;
			const c = p.c.clone().addScaledVector( p.n, - pr * 0.004 ); // pressed: the plate dips
			const du = BTN.w / 2, dv = BTN.d / 2;
			const at = ( a, b ) => [ c.x + p.u.x * a + p.v.x * b, c.y + p.u.y * a + p.v.y * b, c.z + p.u.z * a + p.v.z * b ];
			const k0 = at( - du, - dv ), k1 = at( du, - dv ), k2 = at( du, dv ), k3 = at( - du, dv );
			B.quad( k0, k1, k2, k3, col( base, fill ) );
			const ec = col( hov && s.on ? WHITE : base, edge ), ew = hov && s.on ? 0.004 : 0.0022;
			B.seg( k0, k1, ew, ec, true ); B.seg( k1, k2, ew, ec, true ); B.seg( k2, k3, ew, ec, true ); B.seg( k3, k0, ew, ec, true );
			const row = rw.get( s.label + '|btn' );
			if ( row ) {

				const h = Math.min( 0.044, ( BTN.w - 0.016 ) / row.aspect );
				const lc = c.clone().addScaledVector( p.n, 0.001 );
				B.flatLabel( lc, p.u, p.v, h, row, col( ! s.on ? DIM : hov ? WHITE : s.lit ? WHITE : base, ! s.on ? 0.6 : hov ? 2.4 : 1.7 ) );

			}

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

	// the ray through css px ( x, y ): _to, _td in table metres ( square to the table ), _o, _d in the turned map frame
	_ray( ck, x, y, w, h ) {

		const th = ck.th, aspect = w / h;
		_td.set( ( x / w * 2 - 1 ) * th * aspect, ( 1 - y / h * 2 ) * th, - 1 ).normalize().applyQuaternion( ck.headQuat ).applyQuaternion( FRAME_I );
		_to.copy( ck.eye ).sub( CENTRE ).applyQuaternion( FRAME_I );
		_qi.setFromAxisAngle( _up, - this.yaw );
		_o.copy( _to ).applyQuaternion( _qi );
		_d.copy( _td ).applyQuaternion( _qi );

	}

	// distance along the ray to the table ( the hologram's volume, the surface and the rails ), or -1
	_volume() {

		const lo = [ - T.w / 2 - T.rail, SURF - 0.03, - T.l / 2 - T.rail ], hi = [ T.w / 2 + T.rail, T.holoUp, T.l / 2 + T.rail ];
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
		const tv = this._volume();
		if ( this.bills.length ) {

			// the list's rows face the eye: the hit in the camera's right / up at each row's anchor
			const r = _v.set( 1, 0, 0 ).applyQuaternion( ck.headQuat ).applyQuaternion( FRAME_I ), u = _w.set( 0, 1, 0 ).applyQuaternion( ck.headQuat ).applyQuaternion( FRAME_I );
			const f = new Vector3().crossVectors( u, r );
			for ( const b of this.bills ) {

				const den = _td.dot( f );
				if ( Math.abs( den ) < 1e-6 ) continue;
				const tt = ( ( b.A[ 0 ] - _to.x ) * f.x + ( b.A[ 1 ] - _to.y ) * f.y + ( b.A[ 2 ] - _to.z ) * f.z ) / den;
				if ( tt <= 0 || tt > REACH ) continue;
				const px = _to.x + _td.x * tt - b.A[ 0 ], py = _to.y + _td.y * tt - b.A[ 1 ], pz = _to.z + _td.z * tt - b.A[ 2 ];
				const lx = px * r.x + py * r.y + pz * r.z, ly = px * u.x + py * u.y + pz * u.z;
				if ( lx > b.x0 && lx < b.x1 && ly > b.y0 && ly < b.y1 ) return { kind: 'bill', i: b.i, op: b.op, a: b.a, on: b.on };

			}

		}

		if ( tv < 0 ) return null;
		// the buttons: the ray against each plate
		for ( const p of PLATES ) {

			const id = this._slotId( p.id );
			if ( ! id || ! this.btn.has( id ) || ( this._sides && ! this._sides.includes( p.side ) ) ) continue;
			const den = _td.dot( p.n );
			if ( Math.abs( den ) < 1e-6 ) continue;
			const tt = _v.copy( p.c ).sub( _to ).dot( p.n ) / den;
			if ( tt <= 0 ) continue;
			_w.copy( _to ).addScaledVector( _td, tt ).sub( p.c );
			if ( Math.abs( _w.dot( p.u ) ) < BTN.w / 2 + 0.004 && Math.abs( _w.dot( p.v ) ) < BTN.d / 2 + 0.004 ) return { kind: 'button', id, side: p.side };

		}

		if ( uiOnly || this.charting && this.layer === 'system' ) return this.charting ? { kind: 'table' } : null;
		if ( this.layer === 'system' ) {

			let best = null, bd = PICK_RAD;
			for ( const e of this.planets ) {

				const p = this.mapPoint( e.p, _v );
				if ( ! this.inside( p ) ) continue;
				p.sub( _o );
				const along = p.dot( _d );
				if ( along <= 0 ) continue;
				const ang = Math.sqrt( Math.max( 0, p.lengthSq() - along * along ) ) / along;
				if ( ang < bd ) { bd = ang; best = { kind: 'planet', index: e.index, name: e.name }; }

			}

			return best || { kind: 'table' };

		}

		const g = this.g;
		if ( ! g ) return { kind: 'table' };
		let best = - 1, bd = G_PICK_RAD;
		const P = g.P, c = this.gc, s = this.gs, cy = Math.cos( this.yaw ), sy = Math.sin( this.yaw );
		for ( let i = 0; i < g.n; i ++ ) {

			const hx = ( P[ i * 3 ] - c[ 0 ] ) * s, hy = ( P[ i * 3 + 1 ] - c[ 1 ] ) * s, hz = ( P[ i * 3 + 2 ] - c[ 2 ] ) * s;
			const tx = hx * cy + hz * sy, tz = - hx * sy + hz * cy;
			if ( Math.abs( tx ) > HOLO_HW || Math.abs( tz ) > HOLO_HL ) continue;
			const px = hx - _o.x, py = hy - _o.y, pz = hz - _o.z;
			const along = px * _d.x + py * _d.y + pz * _d.z;
			if ( along <= 0 ) continue;
			const ang = Math.sqrt( Math.max( 0, px * px + py * py + pz * pz - along * along ) ) / along;
			if ( ang < bd ) { bd = ang; best = i; }

		}

		return best >= 0 ? { kind: 'system', i: best, login: g.logins[ best ] } : { kind: 'table' };

	}

	// the pointer moved ( or the centre dot, walking ): remembered for the per-frame hover; a drag turns the map
	pointerMove( ck, x, y, w, h ) {

		this.pointer = [ x, y, w, h ];
		const d = this.down;
		if ( d ) {

			d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
			if ( d.free && d.moved >= 3 && d.hit.kind !== 'button' && d.hit.kind !== 'bill' ) { if ( this.lock[ this.layer ] ) this.setCenter( false ); this.yaw += ( x - d.px ) * 0.008; this.yawT = this.yaw; this.idle = 0; }
			d.px = x;
			return true;

		}

		return !! this.pick( ck, x, y, w, h, true ) || this._volumeAt( ck, x, y, w, h );

	}

	_volumeAt( ck, x, y, w, h ) {

		this._ray( ck, x, y, w, h );
		return this._volume() >= 0 && ! this._openingNow;

	}

	// a press on the table takes the pointer ( free: the mouse is not locked, so a drag turns the map )
	pointerDown( ck, x, y, w, h, free ) {

		const hit = this.pick( ck, x, y, w, h );
		if ( ! hit ) return false;
		this.down = { x, y, px: x, moved: 0, free, hit };
		this.idle = 0;
		return true;

	}

	// the release: a click on a button presses it, on a planet or a galaxy system picks it. Returns what the app has to do
	// ( for App._holoTableAct ) or null; consumed says whether the table had the press
	pointerUp( ck, x, y, w, h, view, world, app ) {

		const d = this.down;
		this.down = null;
		if ( ! d ) return { consumed: false, action: null };
		if ( d.moved >= 5 && d.hit.kind !== 'button' && d.hit.kind !== 'bill' ) return { consumed: true, action: null };
		const hit = this.pick( ck, x, y, w, h );
		if ( ! hit ) return { consumed: true, action: null };
		if ( hit.kind === 'button' ) return { consumed: true, action: this.press( hit.id, app, hit.side ) };
		if ( hit.kind === 'bill' ) {

			if ( ! hit.on ) return { consumed: true, action: null };
			this.fired.push( 'anom' + hit.op );
			return { consumed: true, action: { type: hit.op === 'JUMP' ? 'anomJump' : 'anomTarget', login: hit.a.login, name: hit.a.name || hit.a.login } };

		}

		if ( hit.kind === 'planet' ) { this.sel = hit.index; this.setCenter( true, 'system' ); return { consumed: true, action: null }; }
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
			case 'zoomIn': if ( this.layer === 'galaxy' ) this._gZoom( STEP_ZOOM ); else this.kT = Math.min( K_MAX, this.kT * STEP_ZOOM ); return null;
			case 'zoomOut': if ( this.layer === 'galaxy' ) this._gZoom( 1 / STEP_ZOOM ); else this.kT = Math.max( K_MIN, this.kT / STEP_ZOOM ); return null;
			case 'fit': this.fit( view, world ); return null;
			case 'center': this.setCenter( ! this.lock[ this.layer ] ); if ( this.layer === 'galaxy' && ! this.lock.galaxy ) this.gcT = this.gc.slice(); return null;
			case 'rotL': this.yawT -= STEP_TURN; return null;
			case 'rotR': this.yawT += STEP_TURN; return null;
			case 'reset': this.setCenter( false ); this.yawT = Math.round( this.yaw / ( Math.PI * 2 ) ) * Math.PI * 2; this.fit( view, world ); return null;
			case 'anom': this.anom = ! this.anom; return null;
			case 'jump': this._jumpTo = this.gSel; this._jumpSeen = false; return { type: 'jump', login: this.gSel };
			case 'target': case 'plot': case 'engage': return { type: id, name: this._selName };
			case 'warp': case 'cancel': return { type: id, name: this._selName };
			default: return null;

		}

	}

	wheel( ck, x, y, dy, w, h ) {

		if ( ! this.pick( ck, x, y, w, h, true ) && ! this._volumeAt( ck, x, y, w, h ) ) return false;
		this.zoom( dy );
		return true;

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
const fmtW = ( w ) => w >= 1000 ? `${ w / 1000 }K` : String( w );

export { CENTRE as HOLO_CENTRE, K_MIN as HOLO_K_MIN, K_MAX as HOLO_K_MAX, G_FIT as HOLO_G_FIT };
