import { Mesh, BufferGeometry, BufferAttribute, Vector3, Quaternion } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { LAYERS } from '../engine/render/SceneRenderer.js';
import { HOLO_TABLE } from './layout.js';
import { holoMaterial, holoMapR } from './HoloTableMaterial.js';

// The cartography table's hologram: the current system in true 3D above the emitter lens, behind the pilot chair.
//
// Everything is in ship space, under the ship group like the rest of the cabin, so the engine's floating render origin carries it:
// no absolute position reaches the GPU. The map itself is the world around the hole ( M, relative to the hole at the centre ),
// squeezed radially by f( r ) = R k r / ( 1 + k r ): every radius fits inside the table's R, the zoom k sets how far out the
// middle of the table reaches. The squeeze runs in the vertex shader ( HoloTableMaterial ) on world points; the picking does
// the same sum on the CPU ( holoMapR ).
//
// Three meshes, one additive material: static ( the planets' orbits, the hole's disk rings, the emitter's lens and light cone;
// rebuilt when the system changes ), path ( the predicted and planned paths, the target's and the selected planet's orbits;
// rebuilt when those change ) and live ( the planets, the hole, the ship, the markers and the floating labels; every frame ).
//
// Data: read only, from what the NAV screen reads: World bodies, the ship's position and the orbit game's view ( app.orbit.view ).

const R = HOLO_TABLE.holoR;
const CENTRE = HOLO_TABLE.base.clone().add( new Vector3( 0, HOLO_TABLE.top + HOLO_TABLE.holoY, 0 ) ); // the map plane's centre, ship space
const K_MIN = 1 / 8000, K_MAX = 0.5; // zoom limits, per M: the table's middle reaches 8000 M at most, 2 M at least
const IDLE_S = 8, IDLE_RATE = 0.1; // seconds without a touch before it turns on its own, and how fast ( rad / s )
const PICK_RAD = 0.03; // radians: how far off the ray a planet still hovers
const REACH = 5; // metres: the table answers the pointer from this far
const TURN_RATE = 1.4; // rad / s with Q / E

// colours, rgb + strength ( the holo HUD's warm ink for the planets, cyan for the chart, amber for the target )
const INK = [ 0.96, 0.95, 0.92 ], CYAN = [ 0.3, 0.85, 1 ], PALE = [ 0.55, 0.9, 1 ], AMBER = [ 1, 0.62, 0.18 ], WHITE = [ 1, 1, 1 ];
const DANGER = [ 1, 0.3, 0.24 ];

// ---- a growable buffer of glow primitives: ribbons, sprites, labels and plain triangles -----------------------------------------
class GlowBuffer {

	constructor( cap ) {

		this.geometry = new BufferGeometry();
		this.n = 0;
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

	// a ribbon a -> b, w metres wide, facing the eye; local: a and b are table metres, else world points the shader squeezes
	seg( a, b, w, c, local = false ) {

		this._room( 6 );
		const k = local ? 1 : 0;
		// x: the offset's sign ( it flips at b, whose "other" end is a ), y: the side for the soft edge
		this._v( a, b, - 1, - 1, w, k, c ); this._v( a, b, 1, 1, w, k, c ); this._v( b, a, - 1, 1, w, k, c );
		this._v( a, b, - 1, - 1, w, k, c ); this._v( b, a, - 1, 1, w, k, c ); this._v( b, a, 1, - 1, w, k, c );

	}

	// a polyline of world points ( flat xyz ), every `stride`-th point, closed or not; dash: draw every other piece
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

	// a camera-facing sprite at a world point, size metres across. kind: 2 dot, 3 the hole, 4 ring, 5 cross, 7 diamond
	sprite( p, size, kind, c ) {

		this._room( 6 );
		const q = [ 0, 0, 0 ];
		for ( const [ x, y ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) this._v( p, q, x, y, size, kind, c );

	}

	// a label quad from the atlas: anchored at p ( world point, or table metres when local ), h metres tall, left edge ox to the
	// right of the anchor and its middle oy above it, on screen
	label( p, row, h, ox, oy, c, local = false ) {

		if ( ! row ) return;
		this._room( 6 );
		const w = h * row.aspect, o = [ w, h, ox ], kind = local ? 10 : 9;
		for ( const [ x, y ] of [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 0 ], [ 1, 1 ], [ 0, 1 ] ] ) this._v( p, o, x, y, oy, kind, c, row.u0 + x * ( row.u1 - row.u0 ), row.v1 + y * ( row.v0 - row.v1 ) );

	}

	// a plain triangle in table metres, one colour per corner
	tri( a, b, c, ca, cb, cc ) {

		this._room( 3 );
		const z = [ 0, 0, 0 ];
		this._v( a, z, 0, 0, 0, 6, ca ); this._v( b, z, 0, 0, 0, 6, cb ); this._v( c, z, 0, 0, 0, 6, cc );

	}

	commit() {

		const g = this.geometry;
		for ( const k in this.arr ) {

			const at = g.attributes[ k ];
			at.clearUpdateRanges();
			if ( this.n ) at.addUpdateRange( 0, this.n * at.itemSize );
			at.needsUpdate = true;

		}

		g.setDrawRange( 0, this.n );

	}

}

// ---- the label atlas: one canvas, 64 px rows, redrawn when the set of strings changes -----------------------------------------
const ATLAS_W = 1024, ROW = 64, ROWS = 12;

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
		list.slice( 0, ROWS ).forEach( ( [ text, style ], i ) => {

			ctx.font = style === 'mono' ? "500 34px 'Martian Mono', ui-monospace, monospace" : style === 'wide' ? "400 30px 'Michroma', 'Barlow', sans-serif" : "600 40px 'Barlow', system-ui, sans-serif";
			if ( style === 'wide' && 'letterSpacing' in ctx ) ctx.letterSpacing = '4px'; else if ( 'letterSpacing' in ctx ) ctx.letterSpacing = '0px';
			let s = text;
			while ( ctx.measureText( s ).width > ATLAS_W - 16 && s.length > 4 ) s = s.slice( 0, - 2 ) + '…';
			const w = Math.ceil( ctx.measureText( s ).width ) + 12;
			ctx.fillText( s, 6, i * ROW + ROW / 2 + 2 );
			this.rows.set( text + '|' + style, { u0: 0, u1: w / ATLAS_W, v0: i * ROW / ( ROW * ROWS ), v1: ( i + 1 ) * ROW / ( ROW * ROWS ), aspect: w / ROW } );

		} );

		GPU.queue.copyExternalImageToTexture( { source: this.canvas }, { texture: this.texture.getGPU() }, [ ATLAS_W, ROW * ROWS ] );
		generateMipmaps( this.texture );
		return this.rows;

	}

}

const _o = new Vector3(), _d = new Vector3(), _v = new Vector3(), _q = new Quaternion(), _qi = new Quaternion(), _up = new Vector3( 0, 1, 0 );
const fin = ( x, d = 0 ) => Number.isFinite( x ) ? x : d;
const col = ( c, a ) => [ c[ 0 ], c[ 1 ], c[ 2 ], a ];

export class HoloTable {

	constructor( ship ) {

		this.ship = ship;
		this.atlas = new LabelAtlas();
		this.material = holoMaterial( this.atlas.texture );
		this.bufs = { static: new GlowBuffer( 8192 ), path: new GlowBuffer( 8192 ), live: new GlowBuffer( 2048 ) };
		this.meshes = {};
		for ( const k in this.bufs ) {

			const m = this.meshes[ k ] = ship.addInterior( 'holo_table_' + k, new Mesh( this.bufs[ k ].geometry, this.material ) );
			m.layers.set( LAYERS.TRANSPARENT );
			m.position.copy( CENTRE );
			m.renderOrder = 2;

		}

		this.yaw = 0; // the map's turn about the table's axis
		this.k = this.kT = 1 / 60; // zoom, per M ( eased toward kT )
		this.idle = IDLE_S; // seconds since someone last worked it
		this.charting = true;
		this.staticKey = null; this.pathKey = null;
		this.planets = []; // { index, name, fork, p: world position ( reused ) }
		this.hover = - 1; // body index under the pointer
		this.hoverFit = false;
		this.pointer = null; // [ x, y, w, h ] last pointer, css px
		this.down = null;
		this.ms = 0; // smoothed CPU ms per frame
		this.stats = { orbits: 0, planets: 0, path: 0, labels: [] };
		this.fitAt = null; // table metres of the FIT control this frame
		this._apply();

	}

	// ---- the map ------------------------------------------------------------------------------------------------------------------

	// world point ( M, around the hole ) -> table metres ( the map frame, before its turn )
	mapPoint( p, out = new Vector3() ) {

		const r = Math.hypot( p[ 0 ] ?? p.x, p[ 1 ] ?? p.y, p[ 2 ] ?? p.z );
		const s = r > 1e-9 ? holoMapR( r, this.k, R ) / r : 0;
		return out.set( ( p[ 0 ] ?? p.x ) * s, ( p[ 1 ] ?? p.y ) * s, ( p[ 2 ] ?? p.z ) * s );

	}

	// table metres -> ship space
	toShip( h, out = new Vector3() ) {

		return out.copy( h ).applyQuaternion( _q.setFromAxisAngle( _up, this.yaw ) ).add( CENTRE );

	}

	_apply() {

		_q.setFromAxisAngle( _up, this.yaw );
		for ( const k in this.meshes ) this.meshes[ k ].quaternion.copy( _q );
		this.material.uniforms.hk.value = this.k;

	}

	// frame the predicted path and the target ( else the system's planets )
	fit( view, world ) {

		let r = 0;
		const v = view;
		if ( v && v.path ) {

			const P = v.path;
			for ( let i = 0; i < P.length; i += 3 ) { const q = Math.hypot( P[ i ], P[ i + 1 ], P[ i + 2 ] ); if ( q < 1e5 && q > r ) r = q; }

		}

		if ( v && v.target ) r = Math.max( r, Math.hypot( ...v.target.pos ) );
		if ( this.shipR ) r = Math.max( r, this.shipR );
		if ( ! ( v && v.path ) && world ) for ( const b of world.bodies ) if ( ( b.kind === 'planet' || b.kind === 'fork' ) && ! b.prologue ) r = Math.max( r, fin( b.params.orbitRadius ) );
		if ( r > 0 ) this.kT = Math.min( K_MAX, Math.max( K_MIN, 2.4 / r ) ); // the farthest at 0.7 R
		this.idle = 0;

	}

	zoom( dy ) {

		this.kT = Math.min( K_MAX, Math.max( K_MIN, this.kT * Math.exp( - dy * 0.0016 ) ) );
		this.idle = 0;

	}

	turn( dir, dt ) {

		if ( ! dir ) return;
		this.yaw += dir * TURN_RATE * dt;
		this.idle = 0;

	}

	// ---- per frame ----------------------------------------------------------------------------------------------------------------

	update( app, dt, cockpit ) {

		const t0 = performance.now();
		this.idle += dt;
		if ( this.idle > IDLE_S && ! this.down ) this.yaw += IDLE_RATE * dt;
		this.yaw %= Math.PI * 2;
		this.k *= Math.pow( this.kT / this.k, 1 - Math.exp( - dt * 6 ) );
		this._apply();

		const world = app.world;
		const charting = !! ( app._prologue || app._travel || world.isPrologue || ! world.bodies.length );
		this.charting = charting;
		const view = ! charting && app.orbit ? this._held( app.orbit, world ) : null;
		const sp = app.ship.position;
		this.shipR = Math.hypot( sp.x, sp.y, sp.z );

		// the planets, from World bodies
		const pl = this.planets;
		let n = 0;
		if ( ! charting ) for ( let i = 0; i < world.bodies.length; i ++ ) {

			const b = world.bodies[ i ];
			if ( ( b.kind !== 'planet' && b.kind !== 'fork' ) || b.prologue ) continue;
			const e = pl[ n ] || ( pl[ n ] = { index: - 1, name: '', fork: false, p: [ 0, 0, 0 ], r: 0, tilt: 0 } );
			e.index = i; e.name = app._bodyName( b ); e.fork = b.kind === 'fork';
			e.p[ 0 ] = b.position.x; e.p[ 1 ] = b.position.y; e.p[ 2 ] = b.position.z;
			e.r = fin( b.params.orbitRadius ); e.tilt = fin( b.params.orbitTilt );
			n ++;

		}

		pl.length = n;
		this.stats.planets = n;

		// the hover under the pointer ( the centre dot when walking under pointer lock )
		if ( this.pointer && cockpit && ! charting ) {

			const [ x, y, w, h ] = this.pointer;
			const hit = this.pick( cockpit, x, y, w, h );
			this.hover = hit && hit.kind === 'planet' ? hit.index : - 1;
			this.hoverFit = !! ( hit && hit.kind === 'fit' );

		} else { this.hover = - 1; this.hoverFit = false; }

		const rIsco = view && view.rIsco ? view.rIsco : 6, rH = view && view.rHorizon ? view.rHorizon : 2;
		const skey = charting ? 'charting' : `${ world.login }|${ n }|${ pl.map( ( e ) => e.r.toFixed( 2 ) + e.tilt.toFixed( 3 ) ).join( ',' ) }|${ rIsco.toFixed( 2 ) }`;
		if ( skey !== this.staticKey ) {

			const first = this.staticKey === null || this.staticKey === 'charting' || ! this.staticKey.startsWith( world.login + '|' );
			this.staticKey = skey;
			this._buildStatic( charting, rIsco );
			if ( ! charting && first ) { this.fit( null, world ); this.k = this.kT; } // a new system: framed on its planets

		}

		const sel = app.selected;
		const tgt = view && view.target ? view.target : null;
		const pkey = charting ? 'charting' : [ view ? view.pathId : 0, view && view.path ? view.path.length : 0, view ? view.plan : null, view ? view.planAuto : false, tgt ? tgt.orbit : null, sel, skey ];
		if ( ! sameKey( pkey, this.pathKey ) ) { this.pathKey = pkey; this._buildPath( charting ? null : view, sel, world ); }

		this._buildLive( app, view, charting, cockpit, rH );
		this.ms += ( performance.now() - t0 - this.ms ) * 0.05;

	}

	_buildStatic( charting, rIsco ) {

		const B = this.bufs.static;
		B.reset();
		// the emitter: a soft disk over the lens and a faint cone of light rising from it ( table metres )
		const lensY = - HOLO_TABLE.holoY + 0.004, rl = HOLO_TABLE.lens, top = HOLO_TABLE.holoUp * 0.85, N = 36;
		for ( let i = 0; i < N; i ++ ) {

			const a0 = i / N * Math.PI * 2, a1 = ( i + 1 ) / N * Math.PI * 2;
			const c0 = Math.cos( a0 ), s0 = Math.sin( a0 ), c1 = Math.cos( a1 ), s1 = Math.sin( a1 );
			B.tri( [ 0, lensY, 0 ], [ rl * c0, lensY, rl * s0 ], [ rl * c1, lensY, rl * s1 ], col( CYAN, 0.18 ), col( CYAN, 0.04 ), col( CYAN, 0.04 ) );
			const lo0 = [ rl * c0, lensY, rl * s0 ], lo1 = [ rl * c1, lensY, rl * s1 ], hi0 = [ R * 1.02 * c0, top, R * 1.02 * s0 ], hi1 = [ R * 1.02 * c1, top, R * 1.02 * s1 ];
			const cl = col( CYAN, 0.025 ), ch = col( CYAN, 0 );
			B.tri( lo0, lo1, hi1, cl, cl, ch ); B.tri( lo0, hi1, hi0, cl, ch, ch );

		}

		this.stats.orbits = 0;
		if ( ! charting ) {

			// the planets' orbits in their own tilted planes ( World._place ), the hole's disk in the equator
			const P = new Float32Array( 97 * 3 );
			const ring = ( r, tilt ) => {

				for ( let i = 0; i <= 96; i ++ ) {

					const th = i / 96 * Math.PI * 2, zp = - r * Math.sin( th );
					P[ i * 3 ] = r * Math.cos( th ); P[ i * 3 + 1 ] = - Math.sin( tilt ) * zp; P[ i * 3 + 2 ] = Math.cos( tilt ) * zp;

				}

				return P;

			};

			for ( const e of this.planets ) {

				B.line( ring( e.r, e.tilt ), 97, 1, 0.0016, col( e.fork ? PALE : CYAN, e.fork ? 0.32 : 0.42 ) );
				this.stats.orbits ++;

			}

			for ( const [ f, a ] of [ [ 1, 0.5 ], [ 1.8, 0.22 ], [ 3, 0.1 ] ] ) B.line( ring( rIsco * f, 0 ), 97, 1, 0.0022, col( AMBER, a ) );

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

			// the selected planet's orbit, brighter over the others
			const b = sel >= 0 ? world.bodies[ sel ] : null;
			if ( b && ( b.kind === 'planet' || b.kind === 'fork' ) ) {

				const P = new Float32Array( 97 * 3 ), r = fin( b.params.orbitRadius ), tilt = fin( b.params.orbitTilt );
				for ( let i = 0; i <= 96; i ++ ) { const th = i / 96 * Math.PI * 2, zp = - r * Math.sin( th ); P[ i * 3 ] = r * Math.cos( th ); P[ i * 3 + 1 ] = - Math.sin( tilt ) * zp; P[ i * 3 + 2 ] = Math.cos( tilt ) * zp; }
				B.line( P, 97, 1, 0.0024, col( WHITE, 0.75 ) );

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

	_buildLive( app, view, charting, cockpit, rH ) {

		const B = this.bufs.live, L = this.stats.labels;
		B.reset();
		L.length = 0;
		const want = [];
		const rows = () => this.atlas.need( want );
		const t = performance.now() / 1000;
		const eye = cockpit ? cockpit.eye : CENTRE;

		// rim controls toward whoever looks at it ( table metres, against the map's turn )
		_v.copy( eye ).sub( CENTRE ); _v.y = 0;
		const ang = _v.lengthSq() > 1e-6 ? Math.atan2( _v.z, _v.x ) : Math.PI / 2;
		_qi.setFromAxisAngle( _up, - this.yaw );
		const rimAt = ( da, out ) => out.set( Math.cos( ang + da ) * ( HOLO_TABLE.rim - 0.03 ), - HOLO_TABLE.holoY + 0.03, Math.sin( ang + da ) * ( HOLO_TABLE.rim - 0.03 ) ).applyQuaternion( _qi );

		if ( charting ) {

			// "charting": rings sweep up through the empty volume, a radar arm turns on the lens
			want.push( [ 'CHARTING', 'wide' ] );
			for ( let i = 0; i < 3; i ++ ) {

				const f = ( t * 0.35 + i / 3 ) % 1, y = - HOLO_TABLE.holoDown + f * ( HOLO_TABLE.holoDown + HOLO_TABLE.holoUp ) * 0.8, r = R * ( 0.35 + 0.6 * Math.sin( f * Math.PI ) );
				const P = new Float32Array( 49 * 3 );
				for ( let j = 0; j <= 48; j ++ ) { const a = j / 48 * Math.PI * 2; P[ j * 3 ] = r * Math.cos( a ); P[ j * 3 + 1 ] = y; P[ j * 3 + 2 ] = r * Math.sin( a ); }
				B.line( P, 49, 1, 0.002, col( CYAN, 0.6 * Math.sin( f * Math.PI ) ), { local: true } );

			}

			const a = t * 1.3;
			B.seg( [ 0, - HOLO_TABLE.holoY + 0.03, 0 ], [ Math.cos( a ) * R, - HOLO_TABLE.holoY + 0.03, Math.sin( a ) * R ], 0.003, col( CYAN, 0.8 ), true );
			const rw = rows();
			const lab = rw.get( 'CHARTING|wide' );
			const blink = 0.55 + 0.45 * Math.abs( Math.sin( t * 2.2 ) );
			B.label( [ 0, 0.04, 0 ], lab, 0.035, - 0.035 * lab.aspect / 2, 0, col( CYAN, 1.4 * blink ), true );
			L.push( 'CHARTING' );
			this.fitAt = null;
			B.commit();
			return;

		}

		// the hole: a dark disk with a bright photon rim, sized by the map
		const hr = Math.max( 0.006, holoMapR( rH * 1.5, this.k, R ) );
		B.sprite( [ 0, 0, 0 ], hr * 2 / 0.55, 3, col( AMBER, 1.2 ) );

		// the planets
		const sel = app.selected, tgt = view && view.target ? view.target : null;
		let selE = null, hovE = null, tgtE = null;
		for ( const e of this.planets ) {

			const isSel = e.index === sel, isHov = e.index === this.hover, isTgt = tgt && tgt.name === e.name;
			if ( isSel ) selE = e;
			if ( isHov ) hovE = e;
			if ( isTgt ) tgtE = e;
			B.sprite( e.p, isSel || isHov ? 0.03 : 0.02, 2, col( e.fork ? PALE : INK, isSel || isHov ? 2.2 : e.fork ? 0.9 : 1.4 ) );
			if ( isSel ) B.sprite( e.p, 0.045, 4, col( CYAN, 1.6 ) );
			if ( isHov && ! isSel ) B.sprite( e.p, 0.04, 4, col( WHITE, 0.9 ) );

		}

		if ( tgt ) B.sprite( tgt.pos, 0.055, 4, col( AMBER, 1.5 ) );

		// drop lines from the selected planet and the ship to the map plane: the third dimension at a glance
		const drop = ( p, c ) => { const h = this.mapPoint( p, _v ); B.seg( [ h.x, h.y, h.z ], [ h.x, 0, h.z ], 0.0012, c, true ); B.sprite( this._unmap( h.x, 0, h.z ), 0.012, 4, c ); };
		if ( selE ) drop( selE.p, col( CYAN, 0.5 ) );

		// the ship: a bright diamond, its heading and its drop line
		const sp = app.ship.position, ship = [ sp.x, sp.y, sp.z ];
		const hs = this.mapPoint( ship, new Vector3() );
		_d.set( 0, 0, - 1 ).applyQuaternion( app.ship.quaternion );
		B.sprite( ship, 0.03, 7, col( CYAN, 2.4 ) );
		B.seg( [ hs.x, hs.y, hs.z ], [ hs.x + _d.x * 0.05, hs.y + _d.y * 0.05, hs.z + _d.z * 0.05 ], 0.002, col( CYAN, 1.4 ), true );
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

		// labels: the hovered, the selected and the target planet, the ship near its marker, and the rim controls
		const named = [];
		if ( hovE ) named.push( [ hovE, WHITE, 2 ] );
		if ( selE && selE !== hovE ) named.push( [ selE, CYAN, 1.8 ] );
		if ( tgtE && tgtE !== hovE && tgtE !== selE ) named.push( [ tgtE, AMBER, 1.6 ] );
		for ( const [ e ] of named ) want.push( [ e.name, 'name' ] );
		const enc = c ? ( c.encounter ? `ENCOUNTER ${ fmtS( c.inS ) }` : `CA ${ fmtR( c.dist ) } M  ${ fmtS( c.inS ) }` ) : null;
		if ( enc ) want.push( [ enc, 'mono' ] );
		const sys = ( app.world.login || '' ).toUpperCase(), scale = `${ fmtR( 1 / this.k ) } M`;
		want.push( [ 'FIT', 'wide' ], [ sys, 'wide' ], [ scale, 'mono' ] );
		const rw = rows();
		for ( const [ e, cl, a ] of named ) { B.label( e.p, rw.get( e.name + '|name' ), 0.05, 0.018, 0.012, col( cl, a ) ); L.push( e.name ); }
		if ( enc ) { B.label( c.shipPos, rw.get( enc + '|mono' ), 0.022, 0.02, - 0.016, col( c.encounter ? WHITE : AMBER, 1.4 ) ); L.push( enc ); }
		const fitP = rimAt( 0.42, new Vector3() ), sysP = rimAt( - 0.42, new Vector3() );
		this.fitAt = fitP;
		const fr = rw.get( 'FIT|wide' ), sr = rw.get( sys + '|wide' ), zr = rw.get( scale + '|mono' );
		B.label( [ fitP.x, fitP.y, fitP.z ], fr, 0.03, - 0.015 * fr.aspect, 0.015, col( this.hoverFit ? WHITE : CYAN, this.hoverFit ? 2.4 : 1.3 ), true );
		B.label( [ sysP.x, sysP.y, sysP.z ], sr, 0.024, - 0.012 * sr.aspect, 0.03, col( CYAN, 1.0 ), true );
		B.label( [ sysP.x, sysP.y, sysP.z ], zr, 0.02, - 0.01 * zr.aspect, 0.002, col( PALE, 0.8 ), true );
		L.push( 'FIT', sys, scale );
		B.commit();

	}

	// table metres -> a world point that the shader's squeeze lands there ( for markers placed in table metres )
	_unmap( x, y, z ) {

		const h = Math.hypot( x, y, z );
		if ( h < 1e-9 ) return [ 0, 0, 0 ];
		// f( r ) = R k r / ( 1 + k r ) = h  ->  r = h / ( k ( R - h ) )
		const r = h / ( this.k * Math.max( 1e-6, R - h ) ), s = r / h;
		return [ x * s, y * s, z * s ];

	}

	// ---- the pointer ----------------------------------------------------------------------------------------------------------

	// the ray through css px ( x, y ), in table metres ( the turned map frame ): _o, _d. Same sum as Cockpit._ray
	_ray( ck, x, y, w, h ) {

		const th = ck.th, aspect = w / h;
		_d.set( ( x / w * 2 - 1 ) * th * aspect, ( 1 - y / h * 2 ) * th, - 1 ).normalize().applyQuaternion( ck.headQuat );
		_qi.setFromAxisAngle( _up, - this.yaw );
		_o.copy( ck.eye ).sub( CENTRE ).applyQuaternion( _qi );
		_d.applyQuaternion( _qi );

	}

	// distance along the ray to the table's volume ( the hologram plus the table top ), or -1
	_volume() {

		const rc = R + 0.08, y0 = - HOLO_TABLE.holoY - 0.02, y1 = HOLO_TABLE.holoUp;
		const a = _d.x * _d.x + _d.z * _d.z, b = 2 * ( _o.x * _d.x + _o.z * _d.z ), c = _o.x * _o.x + _o.z * _o.z - rc * rc;
		let t0 = - Infinity, t1 = Infinity;
		if ( a > 1e-12 ) {

			const disc = b * b - 4 * a * c;
			if ( disc < 0 ) return - 1;
			const s = Math.sqrt( disc );
			t0 = ( - b - s ) / ( 2 * a ); t1 = ( - b + s ) / ( 2 * a );

		} else if ( c > 0 ) return - 1;

		if ( Math.abs( _d.y ) > 1e-12 ) {

			let u0 = ( y0 - _o.y ) / _d.y, u1 = ( y1 - _o.y ) / _d.y;
			if ( u0 > u1 ) [ u0, u1 ] = [ u1, u0 ];
			t0 = Math.max( t0, u0 ); t1 = Math.min( t1, u1 );

		} else if ( _o.y < y0 || _o.y > y1 ) return - 1;

		if ( t1 < Math.max( t0, 0 ) ) return - 1;
		const t = Math.max( t0, 0 );
		return t < REACH ? t : - 1;

	}

	// what the pointer is on: { kind: 'planet', index, name } | { kind: 'fit' } | { kind: 'table' } | null
	pick( ck, x, y, w, h ) {

		if ( ! ck || this.charting ) return null;
		this._ray( ck, x, y, w, h );
		const tv = this._volume();
		if ( tv < 0 ) return null;
		let best = null, bd = PICK_RAD;
		for ( const e of this.planets ) {

			const p = this.mapPoint( e.p, _v ).sub( _o );
			const along = p.dot( _d );
			if ( along <= 0 ) continue;
			const ang = Math.sqrt( Math.max( 0, p.lengthSq() - along * along ) ) / along;
			if ( ang < bd ) { bd = ang; best = { kind: 'planet', index: e.index, name: e.name }; }

		}

		if ( best ) return best;
		if ( this.fitAt ) {

			const p = _v.copy( this.fitAt ).sub( _o ), along = p.dot( _d );
			if ( along > 0 && Math.sqrt( Math.max( 0, p.lengthSq() - along * along ) ) < 0.04 ) return { kind: 'fit' };

		}

		return { kind: 'table' };

	}

	// the pointer moved ( or the centre dot, walking ): remembered for the per-frame hover; a drag turns the map
	pointerMove( ck, x, y, w, h ) {

		this.pointer = [ x, y, w, h ];
		const d = this.down;
		if ( d ) {

			d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
			if ( d.free && d.moved >= 3 ) { this.yaw += ( x - d.px ) * 0.008; this.idle = 0; }
			d.px = x;
			return true;

		}

		const hit = this.pick( ck, x, y, w, h );
		return !! hit;

	}

	// a press on the table takes the pointer ( free: the mouse is not locked, so a drag turns the map )
	pointerDown( ck, x, y, w, h, free ) {

		const hit = this.pick( ck, x, y, w, h );
		if ( ! hit ) return false;
		this.down = { x, y, px: x, moved: 0, free };
		this.idle = 0;
		return true;

	}

	// the release: a click selects the planet under it ( an action for App._cockpitAction ) or fits the view; null otherwise.
	// consumed says whether the table had the press
	pointerUp( ck, x, y, w, h, view, world ) {

		const d = this.down;
		this.down = null;
		if ( ! d ) return { consumed: false, action: null };
		if ( d.moved >= 5 ) return { consumed: true, action: null };
		const hit = this.pick( ck, x, y, w, h );
		if ( hit && hit.kind === 'planet' ) return { consumed: true, action: { type: 'select', name: hit.name } };
		if ( hit && hit.kind === 'fit' ) this.fit( view, world );
		return { consumed: true, action: null };

	}

	wheel( ck, x, y, dy, w, h ) {

		if ( ! this.pick( ck, x, y, w, h ) ) return false;
		this.zoom( dy );
		return true;

	}

	// how far the eye is from the table's axis ( metres ): Q / E turn the map only near it
	distance( ck ) {

		return Math.hypot( ck.eye.x - CENTRE.x, ck.eye.z - CENTRE.z );

	}

}

function lerp3( a, b, u ) { return [ a.x + ( b.x - a.x ) * u, a.y + ( b.y - a.y ) * u, a.z + ( b.z - a.z ) * u ]; }
function sameKey( a, b ) { if ( ! Array.isArray( a ) || ! Array.isArray( b ) ) return a === b; return a.length === b.length && a.every( ( x, i ) => x === b[ i ] ); }
const fmtR = ( x ) => ! Number.isFinite( x ) ? 'inf' : x < 10 ? x.toFixed( 1 ) : x < 1e4 ? x.toFixed( 0 ) : ( x / 1000 ).toFixed( 0 ) + 'k';
const fmtS = ( s ) => ! Number.isFinite( s ) ? '' : s < 60 ? `${ Math.max( 0, Math.round( s ) ) }s` : `${ Math.floor( s / 60 ) }m${ String( Math.round( s % 60 ) ).padStart( 2, '0' ) }s`;

export { CENTRE as HOLO_CENTRE, K_MIN as HOLO_K_MIN, K_MAX as HOLO_K_MAX };
