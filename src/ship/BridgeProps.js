import { BufferGeometry, Float32BufferAttribute, Vector3, Mesh } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { CABIN_PRACTICALS } from '../cockpit/layout.js';
import { SEAT, CABIN_WALK, CAB } from './ShipGeometry.js';
import { cabinMaterial, PROP_SPIN_VERT } from './ShipMaterials.js';

// Bridge dressing for the Asterline 07: the survey lab along the port half of the aft bulkhead ( specimen store, hydroponic
// shelf, instrument racks ), the cartography bay to starboard ( survey chart wall over a map chest, a probe on a turntable,
// survey kit crates ), cable trays over both, low lockers under the side sills, an orrery and a gyro, and the ship's livery.
// Everything is authored in hull metres ( floor y -0.95, the aft bulkhead's face at z 5.74 ) and handed over in the eye frame.
//
// Four static meshes, four draws:
//   props   cabinMaterial( 'props' ): the cabin's own surface kinds and lights, tinted per vertex ( colour g, ShipMaterials
//           PROP_PALETTE ); colour r keeps the panel routing ( 2 = structural frame ). aSpin turns parts in the vertex shader.
//   leds    small emitters: colour = linear emission, a negative colour blinks ( uv.x its phase ); aSpin as above.
//   decals  livery, stencils, the survey chart and the mission patch from one canvas atlas ( colour r = gain ).
// The furniture's walk boxes and three practical lights join CABIN_WALK and CABIN_PRACTICALS when this module loads.

const F = CAB.floor, BW = 5.74;
const V = ( x, y, z ) => new Vector3( x, y, z );

// ---- a small mesher: flat triangles with per-vertex colour, spin and uv
class PropMesher {

	constructor( { uv = false } = {} ) { this.p = []; this.n = []; this.c = []; this.s = []; this.uv = uv ? [] : null; this.phase = 0; this.col = [ 0, 0, 0 ]; this.spin = [ 0, 0, 0, 0 ]; }

	vert( p, n, uv ) {

		this.p.push( p.x, p.y, p.z ); this.n.push( n.x, n.y, n.z ); this.c.push( ...this.col ); this.s.push( ...this.spin );
		if ( this.uv ) this.uv.push( uv ? uv[ 0 ] : this.phase, uv ? uv[ 1 ] : 0 );

	}

	// h: a point inside ( the face turns away from it ) or { n } the wanted side
	tri( a, b, c, h ) {

		const n = new Vector3().crossVectors( b.clone().sub( a ), c.clone().sub( a ) );
		if ( n.lengthSq() < 1e-16 ) return;
		n.normalize();
		const mid = a.clone().add( b ).add( c ).multiplyScalar( 1 / 3 );
		const d = h.isVector3 ? n.dot( mid.sub( h ) ) : n.dot( h.n );
		if ( d < 0 ) { n.negate(); [ b, c ] = [ c, b ]; }
		this.vert( a, n ); this.vert( b, n ); this.vert( c, n );

	}

	quad( a, b, c, d, h ) { this.tri( a, b, c, h ); this.tri( a, c, d, h ); }

	// smooth triangle ( explicit normals, wound to face the normals )
	stri( a, b, c, na, nb, nc ) {

		const n = new Vector3().crossVectors( b.clone().sub( a ), c.clone().sub( a ) );
		if ( n.dot( na.clone().add( nb ).add( nc ) ) < 0 ) { [ b, c ] = [ c, b ]; [ nb, nc ] = [ nc, nb ]; }
		this.vert( a, na ); this.vert( b, nb ); this.vert( c, nc );

	}

	box( c, hx, hy, hz ) {

		const P = ( x, y, z ) => V( c.x + x * hx, c.y + y * hy, c.z + z * hz );
		for ( let k = 0; k < 3; k ++ ) for ( const s of [ - 1, 1 ] ) {

			const q = ( u, v ) => { const a = [ 0, 0, 0 ]; a[ k ] = s; a[ ( k + 1 ) % 3 ] = u; a[ ( k + 2 ) % 3 ] = v; return P( ...a ); };
			this.quad( q( - 1, - 1 ), q( 1, - 1 ), q( 1, 1 ), q( - 1, 1 ), c );

		}

	}

	// a box with chamfered edges ( r metres )
	bevel( c, hx, hy, hz, r = 0.02 ) {

		const hs = [ hx, hy, hz ];
		r = Math.min( r, hx * 0.4, hy * 0.4, hz * 0.4 );
		const pt = ( v ) => V( c.x + v[ 0 ], c.y + v[ 1 ], c.z + v[ 2 ] );
		for ( let k = 0; k < 3; k ++ ) for ( const s of [ - 1, 1 ] ) {

			const u = ( k + 1 ) % 3, w = ( k + 2 ) % 3;
			const p = ( a, b ) => { const q = [ 0, 0, 0 ]; q[ k ] = s * hs[ k ]; q[ u ] = a * ( hs[ u ] - r ); q[ w ] = b * ( hs[ w ] - r ); return pt( q ); };
			const n = [ 0, 0, 0 ]; n[ k ] = s;
			this.quad( p( - 1, - 1 ), p( 1, - 1 ), p( 1, 1 ), p( - 1, 1 ), { n: V( ...n ) } );

		}

		for ( let k = 0; k < 3; k ++ ) {

			const u = ( k + 1 ) % 3, w = ( k + 2 ) % 3;
			for ( const a of [ - 1, 1 ] ) for ( const b of [ - 1, 1 ] ) {

				const p = ( t, side ) => { const q = [ 0, 0, 0 ]; q[ k ] = t * ( hs[ k ] - r ); q[ u ] = a * ( hs[ u ] - ( side ? r : 0 ) ); q[ w ] = b * ( hs[ w ] - ( side ? 0 : r ) ); return pt( q ); };
				this.quad( p( - 1, 0 ), p( 1, 0 ), p( 1, 1 ), p( - 1, 1 ), c );

			}

		}

		for ( const x of [ - 1, 1 ] ) for ( const y of [ - 1, 1 ] ) for ( const z of [ - 1, 1 ] ) {

			const sg = [ x, y, z ];
			this.tri( ...[ 0, 1, 2 ].map( ( k ) => pt( hs.map( ( h, j ) => sg[ j ] * ( h - ( j === k ? 0 : r ) ) ) ) ), c );

		}

	}

	// a cylinder or frustum along an axis ( 'x' | 'y' | 'z' ), smooth sides, flat caps
	cyl( c, r0, r1, h, seg = 12, axis = 'y', caps = true ) {

		const A = { x: [ 1, 0, 2 ], y: [ 0, 1, 2 ], z: [ 0, 2, 1 ] }[ axis ]; // ( around 1, along, around 2 ) component indices
		const P = ( a, along, b ) => { const q = [ 0, 0, 0 ]; q[ A[ 0 ] ] = a; q[ A[ 1 ] ] = along; q[ A[ 2 ] ] = b; return V( c.x + q[ 0 ], c.y + q[ 1 ], c.z + q[ 2 ] ); };
		const N = ( a, along, b ) => { const q = [ 0, 0, 0 ]; q[ A[ 0 ] ] = a; q[ A[ 1 ] ] = along; q[ A[ 2 ] ] = b; return V( ...q ).normalize(); };
		const slope = ( r0 - r1 ) / h;
		for ( let i = 0; i < seg; i ++ ) {

			const t0 = i / seg * Math.PI * 2, t1 = ( i + 1 ) / seg * Math.PI * 2;
			const [ c0, s0, c1, s1 ] = [ Math.cos( t0 ), Math.sin( t0 ), Math.cos( t1 ), Math.sin( t1 ) ];
			const a = P( r0 * c0, - h / 2, r0 * s0 ), b = P( r0 * c1, - h / 2, r0 * s1 ), d = P( r1 * c1, h / 2, r1 * s1 ), e = P( r1 * c0, h / 2, r1 * s0 );
			const n0 = N( c0, slope, s0 ), n1 = N( c1, slope, s1 );
			this.stri( a, b, d, n0, n1, n1 ); this.stri( a, d, e, n0, n1, n0 );
			if ( caps ) {

				if ( r0 > 0 ) this.tri( P( 0, - h / 2, 0 ), a, b, { n: N( 0, - 1, 0 ) } );
				if ( r1 > 0 ) this.tri( P( 0, h / 2, 0 ), e, d, { n: N( 0, 1, 0 ) } );

			}

		}

	}

	sphere( c, r, seg = 10, rings = 6, sy = 1 ) {

		const P = ( i, j ) => { const t = i / seg * Math.PI * 2, p = j / rings * Math.PI; return V( Math.sin( p ) * Math.cos( t ), Math.cos( p ), Math.sin( p ) * Math.sin( t ) ); };
		for ( let i = 0; i < seg; i ++ ) for ( let j = 0; j < rings; j ++ ) {

			const n = [ P( i, j ), P( i + 1, j ), P( i + 1, j + 1 ), P( i, j + 1 ) ];
			const p = n.map( ( q ) => V( c.x + q.x * r, c.y + q.y * r * sy, c.z + q.z * r ) );
			if ( j > 0 ) this.stri( p[ 0 ], p[ 1 ], p[ 2 ], n[ 0 ], n[ 1 ], n[ 2 ] );
			if ( j < rings - 1 ) this.stri( p[ 0 ], p[ 2 ], p[ 3 ], n[ 0 ], n[ 2 ], n[ 3 ] );

		}

	}

	// a torus in the plane normal to `axis`
	torus( c, R, r, seg = 24, tube = 6, axis = 'y' ) {

		const A = { x: [ 1, 0, 2 ], y: [ 0, 1, 2 ], z: [ 0, 2, 1 ] }[ axis ];
		const at = ( i, j, rad ) => {

			const t = i / seg * Math.PI * 2, p = j / tube * Math.PI * 2;
			const q = [ 0, 0, 0 ];
			q[ A[ 0 ] ] = ( R + rad * Math.cos( p ) ) * Math.cos( t ); q[ A[ 2 ] ] = ( R + rad * Math.cos( p ) ) * Math.sin( t ); q[ A[ 1 ] ] = rad * Math.sin( p );
			return q;

		};

		for ( let i = 0; i < seg; i ++ ) for ( let j = 0; j < tube; j ++ ) {

			const ids = [ [ i, j ], [ i + 1, j ], [ i + 1, j + 1 ], [ i, j + 1 ] ];
			const p = ids.map( ( [ a, b ] ) => { const q = at( a, b, r ); return V( c.x + q[ 0 ], c.y + q[ 1 ], c.z + q[ 2 ] ); } );
			const n = ids.map( ( [ a, b ] ) => { const o = at( a, b, 0 ), q = at( a, b, r ); return V( q[ 0 ] - o[ 0 ], q[ 1 ] - o[ 1 ], q[ 2 ] - o[ 2 ] ).normalize(); } );
			this.stri( p[ 0 ], p[ 1 ], p[ 2 ], n[ 0 ], n[ 1 ], n[ 2 ] ); this.stri( p[ 0 ], p[ 2 ], p[ 3 ], n[ 0 ], n[ 2 ], n[ 3 ] );

		}

	}

	// a straight bar of square section between two points ( cables, struts, booms )
	bar( a, b, r ) {

		const d = b.clone().sub( a ), L = d.length();
		if ( L < 1e-6 ) return;
		d.normalize();
		const u = Math.abs( d.y ) < 0.9 ? new Vector3().crossVectors( d, V( 0, 1, 0 ) ).normalize() : new Vector3().crossVectors( d, V( 1, 0, 0 ) ).normalize();
		const w = new Vector3().crossVectors( d, u );
		const mid = a.clone().add( b ).multiplyScalar( 0.5 );
		const P = ( end, i ) => { const t = ( i + 0.5 ) * Math.PI / 2; return ( end ? b : a ).clone().addScaledVector( u, r * Math.cos( t ) * 1.414 ).addScaledVector( w, r * Math.sin( t ) * 1.414 ); };
		for ( let i = 0; i < 4; i ++ ) this.quad( P( 0, i ), P( 0, i + 1 ), P( 1, i + 1 ), P( 1, i ), mid );
		this.quad( P( 0, 0 ), P( 0, 1 ), P( 0, 2 ), P( 0, 3 ), mid ); this.quad( P( 1, 0 ), P( 1, 1 ), P( 1, 2 ), P( 1, 3 ), mid );

	}

	// a flat rectangle facing n: centre, right axis, half sizes ( decals and lamp faces ), uv rect [ u0, v0, u1, v1 ]
	rect( c, right, n, hw, hh, uv = null ) {

		const up = new Vector3().crossVectors( n, right ).normalize();
		const P = ( x, y ) => c.clone().addScaledVector( right, x * hw ).addScaledVector( up, y * hh );
		const T = uv ? ( x, y ) => [ x < 0 ? uv[ 0 ] : uv[ 2 ], y > 0 ? uv[ 1 ] : uv[ 3 ] ] : () => null;
		const pts = [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ];
		for ( const i of [ 0, 1, 2, 0, 2, 3 ] ) this.vert( P( ...pts[ i ] ), n, T( ...pts[ i ] ) );

	}

	// turn and move everything added since `from` ( yaw about +y, then translate )
	place( from, o, yaw = 0 ) {

		const c = Math.cos( yaw ), s = Math.sin( yaw );
		for ( let i = from; i < this.p.length; i += 3 ) {

			const x = this.p[ i ], z = this.p[ i + 2 ], nx = this.n[ i ], nz = this.n[ i + 2 ];
			this.p[ i ] = o.x + x * c + z * s; this.p[ i + 1 ] += o.y; this.p[ i + 2 ] = o.z - x * s + z * c;
			this.n[ i ] = nx * c + nz * s; this.n[ i + 2 ] = - nx * s + nz * c;

		}

	}

	// pitch everything added since `from` about the x axis through `pivot` ( a positive angle lifts +z )
	tilt( from, pivot, ang ) {

		const c = Math.cos( ang ), sn = Math.sin( ang );
		for ( let i = from; i < this.p.length; i += 3 ) {

			const y = this.p[ i + 1 ] - pivot.y, z = this.p[ i + 2 ] - pivot.z, ny = this.n[ i + 1 ], nz = this.n[ i + 2 ];
			this.p[ i + 1 ] = pivot.y + y * c + z * sn; this.p[ i + 2 ] = pivot.z - y * sn + z * c;
			this.n[ i + 1 ] = ny * c + nz * sn; this.n[ i + 2 ] = - ny * sn + nz * c;

		}

	}

	get mark() { return this.p.length; }

	get triangles() { return this.p.length / 9; }

	// hull metres to the eye frame
	geometry() {

		const g = new BufferGeometry(), cnt = this.p.length / 3, p = new Float32Array( this.p );
		for ( let i = 0; i < p.length; i += 3 ) { p[ i ] -= SEAT.x; p[ i + 1 ] -= SEAT.y; p[ i + 2 ] -= SEAT.z; }
		g.setAttribute( 'position', new Float32BufferAttribute( p, 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( this.n ), 3 ) );
		g.setAttribute( 'uv', new Float32BufferAttribute( this.uv ? new Float32Array( this.uv ) : new Float32Array( cnt * 2 ), 2 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( this.c ), 3 ) );
		g.setAttribute( 'aSpin', new Float32BufferAttribute( new Float32Array( this.s ), 4 ) );
		g.userData.keepUV = true;
		return g;

	}

}

// palette ids ( ShipMaterials PROP_PALETTE )
const PAINT = 0, ORANGE = 1, GRAPHITE = 2, LEAF = 3, BRASS = 4, WHITE = 5, BLUE = 6, GLASS = 7, STEEL = 8, SOIL = 9, YELLOW = 10, RUBBER = 11, TEAL = 12, SPROUT = 13;
// emitter colours ( linear, a negative colour blinks )
const L_CYAN = [ 0.2, 0.9, 1.4 ], L_GREEN = [ 0.25, 1.6, 0.45 ], L_AMBER = [ 1.6, 0.7, 0.08 ], L_RED = [ 1.8, 0.12, 0.08 ], L_WHITE = [ 1.2, 1.25, 1.35 ];
const L_GROW = [ 1.5, 0.45, 1.25 ], L_SUN = [ 2.4, 1.3, 0.45 ];
const blink = ( c ) => c.map( ( x ) => - x );

// atlas regions, in pixels of a 2048 x 1024 canvas
const ATLAS = { w: 2048, h: 1024 };
const A_CHART = [ 0, 0, 1280, 512 ], A_PATCH = [ 1280, 0, 1792, 512 ], A_HAZARD = [ 1792, 0, 2048, 64 ], A_RING = [ 1792, 64, 2048, 320 ];
const TEXT = [
	'ASTERLINE 07', 'SURVEY LAB  ·  B-01', 'CARTOGRAPHY  ·  B-02', 'SPECIMEN STORE  ·  KEEP SEALED  ·  -80 °C',
	'HYDROPONICS  ·  SAMPLE GARDEN', 'SPECTROGRAPH', 'DATA CORE  ·  ARCHIVE', 'COMMS RELAY',
	'SURVEY KIT  07-A', 'SPECTRO CAL  ·  FRAGILE', 'PROBE  P-3  ·  ORIGIN/MAIN', 'DECK 1  ·  FRAME 06',
	'MAP CHEST  ·  CHARTS 001-128', 'KEEP CLEAR  ·  TURNTABLE', 'NO STEP', 'SAMPLE RETURN',
];
const textUV = ( i ) => { const col = i >> 3, row = i & 7; return [ col * 1024, 512 + row * 64, col * 1024 + 1024, 512 + row * 64 + 64 ]; };
const uvOf = ( r ) => [ r[ 0 ] / ATLAS.w, r[ 1 ] / ATLAS.h, r[ 2 ] / ATLAS.w, r[ 3 ] / ATLAS.h ];

// walk boxes ( hull metres, grown by the walker's radius ) and lights the dressing adds
const R = 0.23;
export const PROP_OBSTACLES = [];
let OBS = [];
const block = ( x0, z0, x1, z1 ) => OBS.push( { min: [ x0 - R - SEAT.x, F - SEAT.y, z0 - R - SEAT.z ], max: [ x1 + R - SEAT.x, F - SEAT.y + 0.02, z1 + R - SEAT.z ] } );
export const PROP_PRACTICALS = [
	{ a: [ - 6.75, 0.86, 5.4 ], b: [ - 4.95, 0.86, 5.4 ], col: [ 1.0, 0.45, 0.9 ], k: 0.3, n: [ 0, - 0.5, - 1 ], soft: 0.06, range: 2.6 }, // grow lights
	{ a: [ - 4.3, 1.0, 5.0 ], b: [ - 2.1, 1.0, 5.0 ], col: [ 0.25, 0.8, 1.0 ], k: 0.22, n: [ 0, - 0.4, - 1 ], soft: 0.08, range: 2.8 }, // specimen store
	{ a: [ 2.3, 1.12, 5.45 ], b: [ 5.3, 1.12, 5.45 ], col: [ 0.55, 0.75, 1.0 ], k: 0.28, n: [ 0, - 0.6, - 1 ], soft: 0.06, range: 3.2 }, // chart wall
];

// ---- the dressing
export function buildBridgeProps() {

	OBS = [];
	const m = new PropMesher(), led = new PropMesher( { uv: true } ), dec = new PropMesher( { uv: true } );
	const paint = ( pal, variant = 0 ) => { m.col = [ variant, pal, 0 ]; };
	let blinkSeed = 3;
	const glow = ( c ) => { led.col = c; led.phase = ( blinkSeed = ( blinkSeed * 16807 ) % 2147483647 ) / 2147483647; }; // uv.x: each emitter's own blink phase
	const spin = ( x, z, rate, phase = 0 ) => { const s = rate ? [ x - SEAT.x, z - SEAT.z, rate, phase ] : [ 0, 0, 0, 0 ]; m.spin = s; led.spin = s; };
	const FWD = V( 0, 0, - 1 ), RIGHT = V( - 1, 0, 0 ), UP = V( 0, 1, 0 ); // RIGHT: the right hand of someone facing aft, reading the bulkhead
	const lamp = ( c, hw, hh, col, n = FWD, right = RIGHT ) => { glow( col ); led.rect( c, right, n, hw, hh ); };
	const decal = ( c, right, n, hw, rect, gain = 0.12, hh = null ) => { dec.col = [ gain, 0, 0 ]; const h = hh ?? hw * ( rect[ 3 ] - rect[ 1 ] ) / ( rect[ 2 ] - rect[ 0 ] ); dec.rect( c, right, n, hw, h, uvOf( rect ) ); };
	const label = ( i, c, hw, gain = 0.1, n = FWD, right = RIGHT ) => decal( c, right, n, hw, textUV( i ), gain );

	// cable tray along the aft bulkhead, both sides, with wall brackets and three cable runs
	for ( const sx of [ - 1, 1 ] ) {

		const x0 = sx * 1.75, x1 = sx * 10.0, xc = ( x0 + x1 ) / 2, hl = Math.abs( x1 - x0 ) / 2, y = 1.5, z = 5.52;
		paint( STEEL, 2 );
		m.box( V( xc, y - 0.04, z ), hl, 0.006, 0.15 );
		m.box( V( xc, y, z - 0.15 ), hl, 0.045, 0.006 );
		m.box( V( xc, y, z + 0.15 ), hl, 0.045, 0.006 );
		for ( let x = Math.min( x0, x1 ) + 0.2; x < Math.max( x0, x1 ); x += 1.1 ) {

			m.box( V( x, y - 0.06, z + 0.02 ), 0.015, 0.015, 0.2 );
			m.box( V( x, y - 0.09, BW - 0.02 ), 0.04, 0.05, 0.02 );

		}

		for ( const [ k, pal ] of [ [ - 0.08, RUBBER ], [ 0, ORANGE ], [ 0.08, BLUE ] ] ) {

			paint( pal );
			m.cyl( V( xc, y - 0.005, z + k ), 0.022, 0.022, hl * 2, 6, 'x', false );

		}

	}

	// ---- PORT: the survey lab
	// specimen store: a tall steel carcass, four drawers, a 3 x 3 grid of sealed cells each holding a lit sample canister
	{

		const x0 = - 4.35, x1 = - 2.05, xc = ( x0 + x1 ) / 2, hw = ( x1 - x0 ) / 2, d = 0.28, zc = BW - d, top = F + 1.95, front = zc - d;
		const cw = ( hw * 2 - 0.08 ) / 3, ch = 0.42, y0 = F + 0.56;
		paint( WHITE );
		m.bevel( V( xc, ( F + y0 ) / 2, zc ), hw, ( y0 - F ) / 2, d, 0.025 ); // the drawer base
		m.bevel( V( xc, top - 0.06, zc ), hw, 0.06, d, 0.025 ); // the crown
		for ( const sx of [ - 1, 1 ] ) m.box( V( xc + sx * ( hw - 0.02 ), ( y0 + top ) / 2, zc ), 0.02, ( top - y0 ) / 2, d ); // the sides
		paint( GLASS ); m.box( V( xc, ( y0 + top ) / 2, BW - 0.03 ), hw - 0.04, ( top - y0 ) / 2, 0.02 ); // the dark back
		paint( GRAPHITE ); m.box( V( xc, F + 0.04, zc + 0.02 ), hw - 0.03, 0.04, d - 0.03 );
		for ( let i = 0; i < 4; i ++ ) {

			const x = x0 + hw / 2 * ( i + 0.5 );
			paint( PAINT ); m.box( V( x, F + 0.29, front - 0.004 ), hw / 4 - 0.018, 0.2, 0.006 );
			paint( STEEL ); m.box( V( x, F + 0.42, front - 0.02 ), 0.12, 0.01, 0.012 );

		}

		for ( let j = 0; j < 3; j ++ ) { paint( STEEL ); m.box( V( xc, y0 + ch * j + 0.01, zc - 0.02 ), hw - 0.04, 0.01, d - 0.02 ); }
		for ( let i = 1; i < 3; i ++ ) { paint( WHITE ); m.box( V( x0 + 0.04 + cw * i, ( y0 + top ) / 2, zc ), 0.012, ( top - y0 ) / 2 - 0.05, d - 0.01 ); }
		for ( let i = 0; i < 3; i ++ ) for ( let j = 0; j < 3; j ++ ) {

			const cx = x0 + 0.04 + cw * ( i + 0.5 ), cy = y0 + 0.02 + ch * ( j + 0.5 );
			const col = [ L_CYAN, L_GREEN, [ 0.9, 0.5, 1.4 ], L_AMBER ][ ( i * 3 + j * 2 ) % 4 ];
			for ( const k of [ - 1, 0, 1 ] ) {

				const tx = cx + k * cw * 0.28, tz = zc - 0.02;
				paint( STEEL ); m.cyl( V( tx, cy - 0.16, tz ), 0.052, 0.055, 0.04, 8 ); m.cyl( V( tx, cy + 0.12, tz ), 0.05, 0.05, 0.035, 8 );
				const sample = col.map( ( x ) => ( x * 0.6 + 0.35 ) * 0.42 ); // a pale, softly lit liquid
				glow( ( i + j + k ) % 4 === 0 ? blink( sample ) : sample ); led.cyl( V( tx, cy - 0.02, tz ), 0.04, 0.04, 0.24, 8, 'y', false );

			}

			lamp( V( cx + cw / 2 - 0.05, cy + ch / 2 - 0.04, front - 0.002 ), 0.008, 0.008, ( i + j ) % 2 ? L_GREEN : blink( L_GREEN ) );

		}

		label( 3, V( xc, top - 0.06, front - 0.002 ), hw * 0.92, 0.11 );
		block( x0, zc - d, x1, BW );

	}

	// hydroponic shelf: a steel frame with three trays of plants under magenta grow bars
	{

		const x0 = - 6.85, x1 = - 4.85, xc = ( x0 + x1 ) / 2, hw = ( x1 - x0 ) / 2, d = 0.27, zc = BW - d - 0.02;
		paint( STEEL, 2 );
		for ( const x of [ x0 + 0.02, x1 - 0.02 ] ) for ( const z of [ zc - d + 0.02, zc + d - 0.02 ] ) m.box( V( x, F + 0.95, z ), 0.018, 0.95, 0.018 );
		let seed = 7;
		const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
		for ( const [ si, sy ] of [ 0.12, 0.72, 1.32 ].entries() ) {

			const y = F + sy;
			paint( STEEL ); m.box( V( xc, y, zc ), hw, 0.012, d );
			paint( GRAPHITE ); m.bevel( V( xc, y + 0.06, zc ), hw - 0.04, 0.05, d - 0.04, 0.012 );
			paint( SOIL ); m.box( V( xc, y + 0.112, zc ), hw - 0.06, 0.003, d - 0.06 );
			// plants: blades of leaves fanned round a stem
			for ( let k = 0; k < 6; k ++ ) {

				const px = x0 + 0.2 + k * ( hw * 2 - 0.4 ) / 5, pz = zc + ( k % 2 ? 0.07 : - 0.07 ), base = y + 0.115, tall = 0.18 + 0.2 * rnd() - si * 0.03;
				const blades = 6 + Math.floor( rnd() * 3 );
				for ( let b = 0; b < blades; b ++ ) {

					const a = b / blades * Math.PI * 2 + rnd(), lean = 0.35 + 0.45 * rnd(), L = tall * ( 0.7 + 0.4 * rnd() );
					const dir = V( Math.cos( a ) * Math.sin( lean ), Math.cos( lean ), Math.sin( a ) * Math.sin( lean ) );
					const side = V( - Math.sin( a ), 0, Math.cos( a ) ).multiplyScalar( 0.022 + 0.015 * rnd() );
					const root = V( px, base, pz ), mid = root.clone().addScaledVector( dir, L * 0.5 ), tip = root.clone().addScaledVector( dir, L ).add( V( 0, - L * 0.15 * lean, 0 ) );
					paint( b % 3 ? LEAF : SPROUT );
					const out = dir.clone().cross( side ).normalize();
					m.tri( root, mid.clone().add( side ), tip, { n: out } ); m.tri( root, tip, mid.clone().sub( side ), { n: out } );
					m.tri( root, tip, mid.clone().add( side ), { n: out.clone().negate() } ); m.tri( root, mid.clone().sub( side ), tip, { n: out.clone().negate() } );

				}

			}

			if ( si > 0 ) { paint( GRAPHITE ); m.box( V( xc, y - 0.03, zc - 0.05 ), hw - 0.05, 0.015, 0.03 ); }
			if ( si > 0 ) lamp( V( xc, y - 0.046, zc - 0.05 ), hw - 0.07, 0.012, L_GROW, V( 0, - 1, 0 ) );

		}

		paint( GRAPHITE ); m.box( V( xc, F + 1.9, zc ), hw, 0.03, d );
		lamp( V( xc, F + 1.868, zc - 0.05 ), hw - 0.07, 0.012, L_GROW, V( 0, - 1, 0 ) );
		label( 4, V( xc, F + 1.9, zc - d - 0.002 ), hw * 0.92, 0.1 );
		block( x0, zc - d, x1, BW );

	}

	// instrument racks: three cabinets of rack modules with blinking status rows, a scope trace and a patch field
	{

		const names = [ 5, 6, 7 ];
		for ( let r = 0; r < 3; r ++ ) {

			const xc = - 7.45 - r * 0.7, hw = 0.32, d = 0.36, zc = BW - d, h = 1.9;
			paint( GRAPHITE );
			m.bevel( V( xc, F + h / 2, zc ), hw, h / 2, d, 0.02 );
			paint( STEEL );
			for ( const sx of [ - 1, 1 ] ) m.box( V( xc + sx * ( hw - 0.035 ), F + h / 2, zc - d - 0.006 ), 0.012, h / 2 - 0.08, 0.008 );
			let y = F + 0.14;
			const units = [ 0.18, 0.09, 0.27, 0.09, 0.13, 0.36, 0.09, 0.18, 0.13 ];
			units.forEach( ( u, k ) => {

				const pal = [ STEEL, WHITE, GRAPHITE, TEAL, WHITE, GRAPHITE, STEEL, WHITE, TEAL ][ ( k + r * 2 ) % 9 ];
				paint( pal );
				m.bevel( V( xc, y + u / 2, zc - d - 0.012 ), hw - 0.05, u / 2 - 0.006, 0.012, 0.006 );
				const fy = y + u / 2, fz = zc - d - 0.026;
				if ( u === 0.09 ) for ( let i = 0; i < 10; i ++ ) lamp( V( xc - hw + 0.1 + i * 0.022, fy, fz ), 0.0055, 0.0055, ( i * 7 + k + r ) % 5 === 0 ? blink( L_AMBER ) : ( i + r ) % 4 ? L_GREEN : blink( L_GREEN ) );
				else if ( u === 0.27 ) { paint( GLASS ); m.box( V( xc - 0.05, fy, fz + 0.006 ), 0.15, 0.09, 0.004 ); lamp( V( xc - 0.05, fy, fz - 0.0005 ), 0.135, 0.002, L_GREEN ); lamp( V( xc - 0.05, fy + 0.03, fz - 0.0005 ), 0.135, 0.0012, [ 0.1, 0.5, 0.2 ] ); for ( let i = 0; i < 3; i ++ ) { paint( STEEL ); m.cyl( V( xc + 0.17, fy - 0.06 + i * 0.06, fz ), 0.015, 0.015, 0.02, 8, 'z' ); } }
				else if ( u === 0.36 ) { for ( let i = 0; i < 6; i ++ ) for ( let j = 0; j < 4; j ++ ) { paint( j === 1 && i % 2 ? ORANGE : RUBBER ); m.box( V( xc - hw + 0.11 + i * 0.08, fy - 0.12 + j * 0.08, fz ), 0.012, 0.012, 0.008 ); } }
				else if ( u === 0.18 ) { paint( GRAPHITE ); for ( let i = 0; i < 9; i ++ ) m.box( V( xc, fy - 0.06 + i * 0.015, fz + 0.004 ), hw - 0.09, 0.003, 0.003 ); lamp( V( xc + hw - 0.1, fy + 0.05, fz ), 0.008, 0.008, r === 1 ? blink( L_RED ) : L_CYAN ); }
				else lamp( V( xc - hw + 0.1, fy, fz ), 0.009, 0.009, ( k + r ) % 2 ? L_CYAN : blink( L_CYAN ) );
				y += u + 0.004;

			} );

			paint( STEEL ); m.box( V( xc, F + h + 0.012, zc ), hw, 0.012, d );
			label( names[ r ], V( xc, F + h - 0.06, zc - d - 0.004 ), hw * 0.85, 0.12 );
			// a cable loom from the rack's crown up into the tray
			paint( RUBBER ); m.cyl( V( xc + 0.15, F + h + ( 2.45 - h ) / 2, BW - 0.24 ), 0.03, 0.03, 2.45 - h, 6 );

		}

		block( - 9.8, BW - 0.72, - 7.1, BW );

	}

	// ---- STARBOARD: the cartography bay
	// survey chart: a backlit chart in a steel frame over a flat-drawer map chest
	{

		const x0 = 2.05, x1 = 5.55, xc = ( x0 + x1 ) / 2, hw = ( x1 - x0 ) / 2;
		paint( WHITE );
		m.bevel( V( xc, F + 0.42, BW - 0.27 ), hw, 0.42, 0.27, 0.025 );
		for ( let i = 0; i < 5; i ++ ) { paint( i % 2 ? WHITE : PAINT ); m.box( V( xc, F + 0.12 + i * 0.14, BW - 0.545 ), hw - 0.05, 0.06, 0.006 ); paint( STEEL ); m.box( V( xc, F + 0.16 + i * 0.14, BW - 0.56 ), 0.3, 0.008, 0.01 ); }
		paint( STEEL ); m.box( V( xc, F + 0.85, BW - 0.28 ), hw + 0.02, 0.012, 0.28 );
		// the chart and its frame
		const cy = F + 1.58, ch = 0.68, cw = hw - 0.05;
		paint( GRAPHITE ); m.box( V( xc, cy, BW - 0.03 ), cw + 0.06, ch + 0.06, 0.03 );
		paint( STEEL, 2 );
		m.box( V( xc, cy + ch + 0.04, BW - 0.07 ), cw + 0.06, 0.02, 0.02 ); m.box( V( xc, cy - ch - 0.04, BW - 0.07 ), cw + 0.06, 0.02, 0.02 );
		for ( const sx of [ - 1, 1 ] ) m.box( V( xc + sx * ( cw + 0.04 ), cy, BW - 0.07 ), 0.02, ch + 0.06, 0.02 );
		decal( V( xc, cy, BW - 0.062 ), RIGHT, FWD, cw, A_CHART, 0.55, ch );
		// a lamp hood over the chart
		paint( GRAPHITE ); m.box( V( xc, cy + ch + 0.1, BW - 0.2 ), cw, 0.02, 0.12 );
		lamp( V( xc, cy + ch + 0.078, BW - 0.22 ), cw - 0.05, 0.01, L_WHITE, V( 0, - 1, 0 ) );
		label( 2, V( xc, F + 0.86 + 0.006, BW - 0.47 ), hw * 0.55, 0.1, UP, RIGHT );
		label( 12, V( xc, F + 0.74, BW - 0.552 ), hw * 0.45, 0.07 );
		// rolled charts on the chest
		for ( let i = 0; i < 4; i ++ ) { paint( i % 2 ? WHITE : [ BLUE, ORANGE ][ i >> 1 ] ); m.cyl( V( xc - hw + 0.55 + ( i % 2 ) * 0.06, F + 0.9 + ( i > 1 ? 0.06 : 0 ), BW - 0.42 + i * 0.075 ), 0.035, 0.035, 0.75 - i * 0.06, 8, 'x' ); }
		// a gyro on the chest: a stand and three gimbal rings turning at different rates
		{

			const gx = x1 - 0.35, gz = BW - 0.3, gy = F + 1.07;
			paint( GRAPHITE ); m.cyl( V( gx, F + 0.88, gz ), 0.1, 0.08, 0.04, 14 ); paint( STEEL ); m.cyl( V( gx, F + 0.93, gz ), 0.012, 0.012, 0.06, 6 );
			paint( BRASS ); spin( gx, gz, 0.6 ); m.torus( V( gx, gy, gz ), 0.13, 0.008, 28, 5, 'z' );
			spin( gx, gz, - 1.1, 1 ); m.torus( V( gx, gy, gz ), 0.105, 0.007, 24, 5, 'x' );
			paint( STEEL ); spin( gx, gz, 3.2 ); m.cyl( V( gx, gy, gz ), 0.07, 0.07, 0.02, 16 ); m.cyl( V( gx, gy, gz ), 0.006, 0.006, 0.2, 6 );
			spin( 0, 0, 0 );

		}

		block( x0, BW - 0.6, x1, BW );

	}

	// the survey probe on its turntable: a foil-wrapped bus, a high-gain dish, two solar wings, a magnetometer boom
	{

		const px = 7.05, pz = 4.85, top = F + 0.32;
		paint( GRAPHITE ); m.cyl( V( px, F + 0.08, pz ), 0.62, 0.66, 0.16, 28 );
		paint( STEEL ); m.cyl( V( px, F + 0.19, pz ), 0.5, 0.52, 0.06, 28 );
		lamp( V( px, F + 0.162, pz - 0.6 ), 0.2, 0.004, L_AMBER, V( 0, 0.3, - 1 ).normalize() );
		for ( let i = 0; i < 12; i ++ ) { const a = i / 12 * Math.PI * 2; glow( i % 3 ? L_CYAN : blink( L_CYAN ) ); led.rect( V( px + Math.sin( a ) * 0.645, F + 0.11, pz - Math.cos( a ) * 0.645 ), V( Math.cos( a ), 0, Math.sin( a ) ), V( Math.sin( a ), 0, - Math.cos( a ) ), 0.03, 0.006 ); }
		spin( px, pz, 0.18 );
		paint( STEEL ); m.cyl( V( px, top + 0.06, pz ), 0.05, 0.07, 0.12, 10 );
		const by = top + 0.42;
		paint( BRASS ); m.cyl( V( px, by, pz ), 0.22, 0.22, 0.46, 8 );
		paint( WHITE ); m.cyl( V( px, by + 0.25, pz ), 0.23, 0.23, 0.04, 8 ); m.cyl( V( px, by - 0.25, pz ), 0.23, 0.23, 0.04, 8 );
		// dish
		paint( WHITE ); m.cyl( V( px, by + 0.44, pz ), 0.06, 0.32, 0.12, 20, 'y' );
		paint( STEEL ); m.cyl( V( px, by + 0.33, pz ), 0.03, 0.03, 0.12, 6 ); m.cyl( V( px, by + 0.6, pz ), 0.012, 0.012, 0.16, 6 );
		// solar wings
		for ( const sx of [ - 1, 1 ] ) {

			paint( STEEL ); m.bar( V( px + sx * 0.22, by, pz ), V( px + sx * 0.36, by, pz ), 0.012 );
			paint( BLUE ); m.box( V( px + sx * 0.53, by, pz ), 0.17, 0.008, 0.15 );
			paint( STEEL ); m.box( V( px + sx * 0.53, by, pz - 0.15 ), 0.17, 0.012, 0.008 ); m.box( V( px + sx * 0.53, by, pz + 0.15 ), 0.17, 0.012, 0.008 );
			for ( let i = 1; i < 3; i ++ ) m.box( V( px + sx * ( 0.36 + i * 0.113 ), by, pz ), 0.004, 0.012, 0.15 );

		}

		// magnetometer boom and its sensor
		paint( STEEL ); m.bar( V( px, by - 0.1, pz - 0.22 ), V( px, by - 0.02, pz - 0.58 ), 0.008 );
		paint( WHITE ); m.sphere( V( px, by - 0.02, pz - 0.61 ), 0.04, 10, 6 );
		lamp( V( px, by + 0.1, pz - 0.225 ), 0.012, 0.012, blink( L_RED ) );
		spin( 0, 0, 0 );
		decal( V( px, F + 0.002, pz ), RIGHT, UP, 0.84, A_RING, 0.08, 0.84 );
		label( 10, V( px, F + 0.162, pz - 0.665 ), 0.36, 0.08, V( 0, 0.15, - 1 ).normalize() );
		block( px - 0.66, pz - 0.66, px + 0.66, pz + 0.66 );

	}

	// survey kit crates: two orange cases and a graphite one stacked against the bulkhead, with a tripod sensor head beside them
	{

		const crate = ( c, hx, hy, hz, pal, text ) => {

			paint( pal ); m.bevel( c, hx, hy, hz, 0.03 );
			paint( GRAPHITE );
			for ( const sx of [ - 1, 1 ] ) for ( const sy of [ - 1, 1 ] ) m.box( V( c.x + sx * ( hx - 0.04 ), c.y + sy * ( hy - 0.04 ), c.z - hz ), 0.045, 0.04, 0.012 );
			m.box( V( c.x, c.y + hy * 0.15, c.z - hz - 0.008 ), hx - 0.06, 0.008, 0.006 );
			paint( STEEL );
			for ( const sx of [ - 1, 1 ] ) { m.box( V( c.x + sx * hx, c.y + hy * 0.4, c.z ), 0.012, 0.018, 0.09 ); m.box( V( c.x + sx * ( hx * 0.6 ), c.y - hy * 0.2, c.z - hz - 0.01 ), 0.02, 0.035, 0.01 ); }
			if ( text != null ) label( text, V( c.x, c.y - hy * 0.25, c.z - hz - 0.002 ), hx * 0.8, 0.09 );

		};

		crate( V( 9.0, F + 0.3, BW - 0.33 ), 0.55, 0.3, 0.33, ORANGE, 8 );
		crate( V( 8.95, F + 0.82, BW - 0.3 ), 0.42, 0.22, 0.28, GRAPHITE, 9 );
		crate( V( 9.92, F + 0.22, BW - 0.6 ), 0.32, 0.22, 0.26, ORANGE, 15 );
		decal( V( 9.2, F + 0.002, BW - 1.05 ), RIGHT, UP, 0.95, A_HAZARD, 0.1, 0.09 );
		// tripod sensor head
		const tx = 8.25, tz = 4.3, head = F + 1.3;
		paint( STEEL );
		for ( let i = 0; i < 3; i ++ ) { const a = i / 3 * Math.PI * 2 + 0.4; m.bar( V( tx, head - 0.12, tz ), V( tx + Math.sin( a ) * 0.38, F + 0.01, tz - Math.cos( a ) * 0.38 ), 0.012 ); }
		paint( GRAPHITE ); m.bevel( V( tx, head - 0.05, tz ), 0.09, 0.07, 0.09, 0.02 );
		paint( WHITE ); m.cyl( V( tx, head + 0.06, tz - 0.06 ), 0.07, 0.07, 0.3, 14, 'z' );
		paint( GLASS ); m.cyl( V( tx, head + 0.06, tz - 0.212 ), 0.055, 0.055, 0.004, 14, 'z' );
		lamp( V( tx + 0.06, head + 0.13, tz - 0.05 ), 0.006, 0.006, blink( L_GREEN ), V( 1, 0, 0 ), V( 0, 0, 1 ) );
		block( 8.35, BW - 0.86, 10.25, BW );
		block( tx - 0.38, tz - 0.38, tx + 0.38, tz + 0.38 );

	}

	// livery on the bulkhead: name bars over each bay, the mission patch either side of the door, the frame number on the deck
	label( 0, V( - 6.1, 1.22, BW - 0.004 ), 2.1, 0.16 );
	label( 0, V( 8.6, 1.22, BW - 0.004 ), 2.1, 0.16 );
	label( 1, V( - 3.2, 1.2, BW - 0.004 ), 0.9, 0.12 );
	for ( const sx of [ - 1, 1 ] ) decal( V( sx * 1.62, 0.55, BW - 0.004 ), RIGHT, FWD, 0.24, A_PATCH, 0.13 );
	for ( const sx of [ - 1, 1 ] ) {

		paint( YELLOW ); m.box( V( sx * 1.62, F + 0.05, BW - 0.01 ), 0.25, 0.05, 0.01 );
		decal( V( sx * 1.62, F + 0.05, BW - 0.022 ), RIGHT, FWD, 0.25, A_HAZARD, 0.07, 0.05 );

	}

	label( 11, V( 0, F + 0.003, 4.6 ), 0.75, 0.06, UP, RIGHT );

	// ---- the sides: low lockers under the sills ( their tops stay well under the sill line, the panorama above stays clear )
	const arc = ( deg, r, fn ) => {

		const t = deg * Math.PI / 180, mark = m.mark, lm = led.mark, dm = dec.mark;
		fn();
		const o = V( r * Math.sin( t ), 0, 3.8 - r * Math.cos( t ) ), yaw = Math.PI - t; // local -z faces the bridge's centre
		m.place( mark, o, yaw ); led.place( lm, o, yaw ); dec.place( dm, o, yaw );
		return o;

	};
	const locker = ( deg, items ) => {

		const r = 11.62, hw = 0.46, d = 0.24;
		const o = arc( deg, r, () => {

			paint( WHITE ); m.bevel( V( 0, F + 0.34, 0 ), hw, 0.34, d, 0.02 );
			paint( GRAPHITE ); m.box( V( 0, F + 0.04, - 0.02 ), hw - 0.02, 0.04, d - 0.02 );
			paint( STEEL ); m.box( V( 0, F + 0.69, 0 ), hw + 0.01, 0.01, d + 0.01 );
			for ( const sx of [ - 1, 1 ] ) { paint( WHITE ); m.bevel( V( sx * hw / 2, F + 0.36, - d - 0.008 ), hw / 2 - 0.02, 0.26, 0.01, 0.008 ); paint( STEEL ); m.box( V( sx * 0.06, F + 0.5, - d - 0.024 ), 0.008, 0.07, 0.008 ); }
			lamp( V( hw - 0.06, F + 0.6, - d - 0.02 ), 0.007, 0.007, deg % 2 ? L_GREEN : blink( L_AMBER ) );
			items();

		} );
		const c = Math.abs( Math.cos( deg * Math.PI / 180 ) ), s = Math.abs( Math.sin( deg * Math.PI / 180 ) ), ex = hw * c + d * s, ez = hw * s + d * c;
		block( o.x - ex, o.z - ez, o.x + ex, o.z + ez );

	};
	const top = F + 0.7;
	// port: sample return cases, a microscope, a rock specimen tray
	locker( - 62, () => { crateLow( V( - 0.12, top, 0 ), ORANGE ); label( 15, V( 0, F + 0.18, - 0.252 ), 0.3, 0.07 ); } );
	locker( - 70, () => microscope( V( 0, top, 0.02 ) ) );
	locker( - 78, () => { paint( GRAPHITE ); m.bevel( V( 0, top + 0.03, 0 ), 0.3, 0.03, 0.18, 0.01 ); for ( let i = 0; i < 6; i ++ ) { paint( [ STEEL, SOIL, WHITE, TEAL, BRASS, SOIL ][ i ] ); m.sphere( V( - 0.22 + i * 0.09, top + 0.075, ( i % 2 ) * 0.06 - 0.03 ), 0.03 + 0.008 * ( i % 3 ), 6, 4, 0.7 ); } } );
	// starboard: survey cases, a spectrometer
	locker( 64, () => { crateLow( V( 0.1, top, 0 ), GRAPHITE ); label( 15, V( 0, F + 0.18, - 0.252 ), 0.3, 0.07 ); } );
	locker( 72, () => { paint( WHITE ); m.bevel( V( 0, top + 0.09, 0 ), 0.26, 0.09, 0.17, 0.02 ); paint( GLASS ); m.box( V( - 0.08, top + 0.1, - 0.172 ), 0.12, 0.05, 0.003 ); lamp( V( - 0.08, top + 0.1, - 0.177 ), 0.1, 0.004, L_CYAN ); lamp( V( 0.16, top + 0.12, - 0.177 ), 0.008, 0.008, blink( L_GREEN ) ); } );

	function crateLow( c, pal ) {

		paint( pal ); m.bevel( V( c.x, c.y + 0.12, c.z ), 0.24, 0.12, 0.16, 0.02 );
		paint( STEEL ); m.box( V( c.x, c.y + 0.245, c.z ), 0.08, 0.008, 0.015 );
		paint( GRAPHITE ); for ( const sx of [ - 1, 1 ] ) m.box( V( c.x + sx * 0.16, c.y + 0.16, c.z - 0.165 ), 0.03, 0.025, 0.006 );

	}

	function microscope( c ) {

		paint( WHITE ); m.bevel( V( c.x, c.y + 0.02, c.z ), 0.12, 0.02, 0.15, 0.01 );
		paint( WHITE ); m.bevel( V( c.x, c.y + 0.16, c.z + 0.1 ), 0.04, 0.14, 0.035, 0.012 );
		paint( GRAPHITE ); m.box( V( c.x, c.y + 0.1, c.z - 0.02 ), 0.07, 0.008, 0.06 );
		paint( STEEL ); m.cyl( V( c.x, c.y + 0.22, c.z + 0.02 ), 0.025, 0.025, 0.16, 10 );
		paint( GRAPHITE ); m.bar( V( c.x, c.y + 0.3, c.z + 0.02 ), V( c.x, c.y + 0.38, c.z + 0.08 ), 0.014 );
		lamp( V( c.x, c.y + 0.11, c.z - 0.02 ), 0.02, 0.02, L_WHITE, UP );

	}

	// starboard: a survey telescope on a pier, its tube raised toward the window
	{

		const o = arc( 86, 10.1, () => {

			paint( GRAPHITE ); m.cyl( V( 0, F + 0.04, 0 ), 0.34, 0.36, 0.08, 20 );
			paint( WHITE ); m.cyl( V( 0, F + 0.45, 0 ), 0.11, 0.15, 0.74, 14 );
			paint( STEEL ); m.cyl( V( 0, F + 0.86, 0 ), 0.16, 0.16, 0.08, 16 );
			for ( const sx of [ - 1, 1 ] ) { paint( GRAPHITE ); m.bevel( V( sx * 0.19, F + 1.04, 0 ), 0.03, 0.2, 0.06, 0.01 ); }
			const pivot = V( 0, F + 1.16, 0 ), mk = m.mark, lk = led.mark;
			paint( WHITE ); m.cyl( V( 0, pivot.y, 0.12 ), 0.15, 0.15, 1.15, 20, 'z' );
			paint( GRAPHITE ); m.cyl( V( 0, pivot.y, 0.72 ), 0.165, 0.165, 0.08, 20, 'z' ); m.cyl( V( 0, pivot.y, - 0.48 ), 0.12, 0.15, 0.12, 16, 'z' );
			paint( STEEL ); m.cyl( V( 0, pivot.y, 0 ), 0.02, 0.02, 0.4, 8, 'x' );
			paint( BRASS ); m.cyl( V( 0.13, pivot.y + 0.14, - 0.1 ), 0.03, 0.03, 0.34, 10, 'z' );
			paint( GRAPHITE ); m.cyl( V( 0, pivot.y - 0.17, - 0.35 ), 0.03, 0.03, 0.12, 8, 'z' );
			paint( GLASS ); m.cyl( V( 0, pivot.y, 0.765 ), 0.14, 0.14, 0.01, 20, 'z' );
			lamp( V( - 0.155, pivot.y + 0.02, - 0.2 ), 0.006, 0.006, blink( L_RED ), V( - 1, 0, 0 ), V( 0, 0, - 1 ) );
			m.tilt( mk, pivot, 0.5 ); led.tilt( lk, pivot, 0.5 );

		} );
		block( o.x - 0.5, o.z - 0.5, o.x + 0.5, o.z + 0.5 );

	}

	// port: a sample bench in the open half of the bridge: a glovebox, a centrifuge, a tube rack, a task lamp on a boom
	{

		const bx = - 6.6, bz = 0.3, hx = 0.45, hz = 1.15, wt = F + 0.92;
		paint( WHITE ); m.bevel( V( bx, F + 0.46, bz ), hx - 0.04, 0.42, hz - 0.04, 0.03 );
		paint( GRAPHITE ); m.box( V( bx, F + 0.04, bz ), hx - 0.08, 0.04, hz - 0.08 );
		for ( const sx of [ - 1, 1 ] ) for ( let i = 0; i < 3; i ++ ) {

			paint( PAINT ); m.box( V( bx + sx * ( hx - 0.035 ), F + 0.5, bz - hz + 0.4 + i * 0.75 ), 0.006, 0.3, 0.34 );
			paint( STEEL ); m.box( V( bx + sx * ( hx - 0.025 ), F + 0.72, bz - hz + 0.4 + i * 0.75 ), 0.01, 0.01, 0.1 );

		}

		paint( GRAPHITE ); m.bevel( V( bx, wt - 0.02, bz ), hx, 0.025, hz, 0.012 );
		paint( STEEL ); m.box( V( bx, wt - 0.045, bz ), hx + 0.004, 0.006, hz + 0.004 );
		// a sample hood at the forward end: smoked side and back panes, a lit crown, open to the aisle, a dish and an analyser inside
		{

			const gz = bz - hz + 0.38, gy = wt + 0.29, gx = bx - 0.05;
			paint( GLASS ); m.box( V( gx - 0.33, gy, gz ), 0.008, 0.28, 0.3 ); for ( const sz of [ - 1, 1 ] ) m.box( V( gx, gy, gz + sz * 0.3 ), 0.33, 0.28, 0.008 );
			paint( STEEL, 2 );
			for ( const sz of [ - 1, 1 ] ) for ( const sx of [ - 1, 1 ] ) m.box( V( gx + sx * 0.33, gy, gz + sz * 0.3 ), 0.016, 0.29, 0.016 );
			m.box( V( gx + 0.33, gy - 0.27, gz ), 0.018, 0.018, 0.3 );
			paint( WHITE ); m.bevel( V( gx, gy + 0.32, gz ), 0.36, 0.045, 0.33, 0.015 );
			lamp( V( gx, gy + 0.272, gz ), 0.28, 0.24, [ 0.35, 0.75, 0.9 ], V( 0, - 1, 0 ), V( 0, 0, 1 ) );
			paint( STEEL ); m.cyl( V( gx - 0.05, wt + 0.015, gz - 0.12 ), 0.08, 0.08, 0.02, 14 );
			glow( [ 0.5, 1.1, 0.4 ] ); led.cyl( V( gx - 0.05, wt + 0.03, gz - 0.12 ), 0.06, 0.06, 0.008, 14 );
			paint( WHITE ); m.bevel( V( gx - 0.12, wt + 0.1, gz + 0.12 ), 0.13, 0.1, 0.11, 0.015 );
			paint( GLASS ); m.box( V( gx + 0.012, wt + 0.12, gz + 0.12 ), 0.003, 0.05, 0.08 );
			lamp( V( gx + 0.016, wt + 0.12, gz + 0.12 ), 0.07, 0.003, L_CYAN, V( 1, 0, 0 ), V( 0, 0, - 1 ) );
			lamp( V( gx + 0.33, gy + 0.32, gz - 0.26 ), 0.007, 0.007, blink( L_GREEN ), V( 1, 0, 0 ), V( 0, 0, - 1 ) );

		}

		// centrifuge
		paint( WHITE ); m.cyl( V( bx + 0.05, wt + 0.1, bz + 0.2 ), 0.2, 0.18, 0.2, 18 );
		paint( GRAPHITE ); m.cyl( V( bx + 0.05, wt + 0.21, bz + 0.2 ), 0.15, 0.15, 0.02, 18 );
		for ( let i = 0; i < 8; i ++ ) { const a = i / 8 * Math.PI * 2; glow( i % 2 ? L_CYAN : blink( L_CYAN ) ); led.rect( V( bx + 0.05 + Math.cos( a ) * 0.19, wt + 0.1, bz + 0.2 + Math.sin( a ) * 0.19 ), V( - Math.sin( a ), 0, Math.cos( a ) ), V( Math.cos( a ), 0, Math.sin( a ) ), 0.012, 0.005 ); }
		// tube rack
		paint( STEEL ); m.box( V( bx, wt + 0.04, bz + 0.66 ), 0.1, 0.04, 0.2 );
		for ( let i = 0; i < 2; i ++ ) for ( let j = 0; j < 6; j ++ ) { glow( [ L_GREEN, L_AMBER, [ 0.9, 0.5, 1.4 ], L_CYAN ][ ( i + j ) % 4 ] ); led.cyl( V( bx - 0.04 + i * 0.08, wt + 0.12, bz + 0.5 + j * 0.065 ), 0.012, 0.012, 0.14, 6, 'y', false ); }
		// task lamp on a boom and a small readout
		paint( GRAPHITE ); m.cyl( V( bx - 0.3, wt + 0.4, bz + 0.95 ), 0.02, 0.02, 0.8, 8 ); m.bar( V( bx - 0.3, wt + 0.78, bz + 0.95 ), V( bx + 0.05, wt + 0.72, bz + 0.62 ), 0.014 );
		paint( GRAPHITE ); m.bevel( V( bx + 0.05, wt + 0.7, bz + 0.62 ), 0.1, 0.025, 0.06, 0.01 );
		lamp( V( bx + 0.05, wt + 0.672, bz + 0.62 ), 0.08, 0.04, L_WHITE, V( 0, - 1, 0 ) );
		paint( GRAPHITE ); m.bevel( V( bx - 0.25, wt + 0.18, bz - 0.15 ), 0.03, 0.14, 0.2, 0.01 );
		paint( GLASS ); m.box( V( bx - 0.215, wt + 0.2, bz - 0.15 ), 0.004, 0.11, 0.17 );
		lamp( V( bx - 0.21, wt + 0.2, bz - 0.15 ), 0.15, 0.003, L_GREEN, V( 1, 0, 0 ), V( 0, 0, - 1 ) );
		lamp( V( bx - 0.21, wt + 0.25, bz - 0.15 ), 0.15, 0.002, L_CYAN, V( 1, 0, 0 ), V( 0, 0, - 1 ) );
		block( bx - hx, bz - hz, bx + hx, bz + hz );

	}

	// ---- the orrery: a brass instrument on a pedestal in the open port half, each world on its own arm and period
	{

		const ox = - 3.7, oz = 3.0, base = F, top = F + 0.86;
		paint( GRAPHITE ); m.cyl( V( ox, base + 0.03, oz ), 0.32, 0.34, 0.06, 24 );
		paint( WHITE ); m.cyl( V( ox, ( base + top ) / 2, oz ), 0.1, 0.16, top - base - 0.06, 16 );
		paint( BRASS ); m.cyl( V( ox, top, oz ), 0.3, 0.28, 0.035, 24 ); m.torus( V( ox, top + 0.02, oz ), 0.29, 0.01, 24, 4 );
		lamp( V( ox, base + 0.4, oz - 0.13 ), 0.04, 0.004, L_AMBER );
		paint( STEEL ); m.cyl( V( ox, top + 0.15, oz ), 0.01, 0.01, 0.28, 6 );
		glow( L_SUN ); led.sphere( V( ox, top + 0.32, oz ), 0.075, 16, 10 );
		const worlds = [ [ 0.16, 0.022, BRASS, 0.9, 0.16 ], [ 0.27, 0.032, TEAL, 0.5, 0.22 ], [ 0.39, 0.04, BLUE, 0.31, 0.28 ], [ 0.54, 0.06, ORANGE, 0.17, 0.36 ] ];
		worlds.forEach( ( [ rad, size, pal, rate, h ], i ) => {

			spin( ox, oz, rate, i * 1.7 );
			const y = top + h;
			paint( BRASS ); m.bar( V( ox, y, oz ), V( ox + rad, y, oz ), 0.004 );
			m.cyl( V( ox + rad, y + size + 0.005, oz ), 0.003, 0.003, size * 2 + 0.01, 4 );
			paint( pal ); m.sphere( V( ox + rad, y + size * 2 + 0.01, oz ), size, 10, 6 );
			if ( i === 3 ) { paint( BRASS ); m.torus( V( ox + rad, y + size * 2 + 0.01, oz ), size * 1.6, 0.003, 18, 3 ); }

		} );
		spin( 0, 0, 0 );
		decal( V( ox, base + 0.062, oz ), RIGHT, UP, 0.3, A_RING, 0.06, 0.3 );
		block( ox - 0.6, oz - 0.6, ox + 0.6, oz + 0.6 );

	}

	return { props: m.geometry(), leds: led.geometry(), decals: dec.geometry(), triangles: m.triangles + led.triangles + dec.triangles, obstacles: OBS };

}

// ---- the walk boxes and lights, registered once with the cabin ( indices of the existing entries do not move )
let registered = false;
export function registerBridgeProps() {

	if ( registered ) return;
	registered = true;
	PROP_OBSTACLES.push( ...buildBridgeProps().obstacles );
	CABIN_WALK.obstacles.push( ...PROP_OBSTACLES );
	CABIN_PRACTICALS.push( ...PROP_PRACTICALS );

}
registerBridgeProps();

// ---- materials
export function propLedMaterial() {

	return new Material( {
		name: 'bridge props leds', varyings: { vL: 'vec3f' }, attributes: { aSpin: 'vec4f' }, vertexColors: true, lit: false, receiveShadows: false,
		vertex: PROP_SPIN_VERT + 'o.vL = v.position;',
		surface: /* wgsl */`
	let c = in.color.rgb;
	let on = select( 1.0, 0.0, any( c < vec3f( 0.0 ) ) );
	let ph = in.uv.x;
	let bl = mix( step( 0.35, fract( frame.time * ( 0.35 + 0.6 * ph ) + ph ) ), 1.0, on );
	s.albedo = vec3f( 0.0 );
	s.emissive = abs( c ) * ( 0.08 + 0.92 * bl ) * 1.6 / max( 1.0, frame.exposure );
`,
	} );

}

export function propDecalMaterial( texture ) {

	return new Material( {
		name: 'bridge props decals', lit: false, receiveShadows: false, alphaTest: 0.25, vertexColors: true,
		textures: { bpAtlas: texture },
		surface: /* wgsl */`let t = textureSample( bpAtlas, smpAnisoClamp, in.uv ); s.alpha = t.a; s.albedo = vec3f( 0.0 ); s.emissive = t.rgb * in.color.r / max( 1.0, frame.exposure );`,
	} );

}

// the livery atlas: lettering rows, hazard stripes, a deck ring, the mission patch and the survey chart ( a git-graph star chart:
// the survey's routes branch and merge like the repositories it charts )
let atlas;
export function bridgePropsTexture() {

	if ( atlas ) return atlas;
	const cv = document.createElement( 'canvas' );
	cv.width = ATLAS.w; cv.height = ATLAS.h;
	const g = cv.getContext( '2d' );
	g.clearRect( 0, 0, ATLAS.w, ATLAS.h );
	let seed = 11;
	const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;

	// text rows
	g.textBaseline = 'middle'; g.textAlign = 'center';
	TEXT.forEach( ( s, i ) => {

		const [ x0, y0 ] = textUV( i );
		g.fillStyle = i === 0 ? '#e8ece9' : i >= 8 && i <= 10 ? '#1b1d20' : '#9cc3cc';
		g.font = i === 0 ? '600 44px monospace' : '500 34px monospace';
		g.fillText( s, x0 + 512, y0 + 33 );
		if ( i === 0 ) { g.fillStyle = '#c8763a'; g.fillRect( x0 + 12, y0 + 30, 110, 5 ); g.fillRect( x0 + 902, y0 + 30, 110, 5 ); }

	} );

	// hazard stripes
	{

		const [ x0, y0, x1, y1 ] = A_HAZARD;
		g.save(); g.beginPath(); g.rect( x0, y0, x1 - x0, y1 - y0 ); g.clip();
		g.fillStyle = '#d9a514'; g.fillRect( x0, y0, x1 - x0, y1 - y0 );
		g.fillStyle = '#16181a';
		for ( let x = x0 - 64; x < x1 + 64; x += 40 ) { g.beginPath(); g.moveTo( x, y1 ); g.lineTo( x + 20, y1 ); g.lineTo( x + 84, y0 ); g.lineTo( x + 64, y0 ); g.fill(); }
		g.restore();

	}

	// deck ring: a dashed safety circle with ticks
	{

		const [ x0, y0, x1 ] = A_RING, c = [ ( x0 + x1 ) / 2, y0 + 128 ];
		g.strokeStyle = '#d9a514'; g.lineWidth = 9; g.setLineDash( [ 26, 14 ] );
		g.beginPath(); g.arc( c[ 0 ], c[ 1 ], 116, 0, Math.PI * 2 ); g.stroke(); g.setLineDash( [] );
		g.lineWidth = 3; g.strokeStyle = '#8fb8c2';
		for ( let i = 0; i < 36; i ++ ) { const a = i / 36 * Math.PI * 2, r0 = i % 9 ? 100 : 92; g.beginPath(); g.moveTo( c[ 0 ] + Math.cos( a ) * r0, c[ 1 ] + Math.sin( a ) * r0 ); g.lineTo( c[ 0 ] + Math.cos( a ) * 106, c[ 1 ] + Math.sin( a ) * 106 ); g.stroke(); }

	}

	// mission patch: a roundel with the spiral of charted worlds, the ship's track and a branch glyph
	{

		const [ x0, y0, x1 ] = A_PATCH, cx = ( x0 + x1 ) / 2, cy = y0 + 256, R0 = 240;
		g.fillStyle = '#0d1a2a'; g.beginPath(); g.arc( cx, cy, R0, 0, Math.PI * 2 ); g.fill();
		g.lineWidth = 14; g.strokeStyle = '#c8763a'; g.beginPath(); g.arc( cx, cy, R0 - 8, 0, Math.PI * 2 ); g.stroke();
		g.lineWidth = 4; g.strokeStyle = '#d8dcd9'; g.beginPath(); g.arc( cx, cy, R0 - 62, 0, Math.PI * 2 ); g.stroke();
		for ( let i = 0; i < 900; i ++ ) {

			const arm = i % 2, t = rnd() * 3.2, a = t * 1.6 + arm * Math.PI, r = 14 + t * 46 + ( rnd() - 0.5 ) * 18;
			g.fillStyle = rnd() < 0.15 ? '#ffd28a' : '#9fd6ff';
			g.globalAlpha = 0.35 + 0.65 * rnd();
			g.fillRect( cx + Math.cos( a ) * r, cy + Math.sin( a ) * r * 0.62, 2.4, 2.4 );

		}

		g.globalAlpha = 1;
		g.fillStyle = '#fff4dc'; g.beginPath(); g.arc( cx, cy, 10, 0, Math.PI * 2 ); g.fill();
		g.strokeStyle = '#c8763a'; g.lineWidth = 3; g.beginPath(); g.ellipse( cx, cy, 150, 56, - 0.35, 0, Math.PI * 2 ); g.stroke();
		g.fillStyle = '#e8ece9'; g.beginPath(); g.arc( cx + 128, cy - 74, 9, 0, Math.PI * 2 ); g.fill();
		// a branch glyph under the core: main, a branch off it and back
		g.strokeStyle = '#8fd0dc'; g.lineWidth = 5;
		g.beginPath(); g.moveTo( cx - 60, cy + 120 ); g.lineTo( cx + 60, cy + 120 ); g.stroke();
		g.beginPath(); g.moveTo( cx - 30, cy + 120 ); g.bezierCurveTo( cx - 10, cy + 92, cx + 10, cy + 92, cx + 30, cy + 120 ); g.stroke();
		g.fillStyle = '#8fd0dc'; for ( const x of [ - 60, - 30, 30, 60 ] ) { g.beginPath(); g.arc( cx + x, cy + 120, 8, 0, Math.PI * 2 ); g.fill(); }
		g.beginPath(); g.arc( cx, cy + 99, 7, 0, Math.PI * 2 ); g.fill();
		// rim lettering
		g.fillStyle = '#e8ece9'; g.font = '600 34px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
		const rim = ( s, a0, a1, r, flip ) => { const n = s.length; for ( let i = 0; i < n; i ++ ) { const a = a0 + ( a1 - a0 ) * ( i + 0.5 ) / n; g.save(); g.translate( cx + Math.cos( a ) * r, cy + Math.sin( a ) * r ); g.rotate( a + ( flip ? - Math.PI / 2 : Math.PI / 2 ) ); g.fillText( s[ i ], 0, 0 ); g.restore(); } };
		rim( 'ASTERLINE 07', - Math.PI * 0.86, - Math.PI * 0.14, R0 - 35, false );
		rim( 'SURVEY · DEEP FIELD', Math.PI * 0.88, Math.PI * 0.12, R0 - 35, true );

	}

	// the survey chart: a navy field, a sector grid, stars, branching routes between charted systems
	{

		const [ x0, y0, x1, y1 ] = A_CHART, W = x1 - x0, H = y1 - y0;
		const bg = g.createLinearGradient( x0, y0, x1, y1 ); bg.addColorStop( 0, '#071526' ); bg.addColorStop( 1, '#0b1f33' );
		g.fillStyle = bg; g.fillRect( x0, y0, W, H );
		g.strokeStyle = 'rgba(120,180,210,0.18)'; g.lineWidth = 1.5;
		for ( let x = 40; x < W; x += 80 ) { g.beginPath(); g.moveTo( x0 + x, y0 ); g.lineTo( x0 + x, y1 ); g.stroke(); }
		for ( let y = 32; y < H; y += 80 ) { g.beginPath(); g.moveTo( x0, y0 + y ); g.lineTo( x1, y0 + y ); g.stroke(); }
		for ( let i = 0; i < 1400; i ++ ) { g.fillStyle = rnd() < 0.1 ? '#ffe2b0' : '#b8dcff'; g.globalAlpha = 0.25 + 0.6 * rnd(); const s = rnd() < 0.05 ? 3 : 1.6; g.fillRect( x0 + rnd() * W, y0 + rnd() * H, s, s ); }
		g.globalAlpha = 1;
		// routes: main runs across, branches leave and merge back
		const lanes = [ 256, 150, 360, 90, 420 ], colors = [ '#e8a25a', '#6fd3e6', '#9ee08a', '#c9a0ff', '#ffd27a' ];
		const nodes = [];
		g.lineWidth = 4;
		g.strokeStyle = colors[ 0 ]; g.beginPath(); g.moveTo( x0 + 60, y0 + lanes[ 0 ] ); g.lineTo( x1 - 60, y0 + lanes[ 0 ] ); g.stroke();
		for ( let x = 60; x <= W - 60; x += 116 ) nodes.push( [ x, lanes[ 0 ], 0 ] );
		const branch = ( from, to, lane, k ) => {

			const y = lanes[ lane ];
			g.strokeStyle = colors[ k ];
			g.beginPath(); g.moveTo( x0 + from, y0 + lanes[ 0 ] ); g.bezierCurveTo( x0 + from + 50, y0 + lanes[ 0 ], x0 + from + 30, y0 + y, x0 + from + 90, y0 + y );
			g.lineTo( x0 + to - 90, y0 + y ); g.bezierCurveTo( x0 + to - 30, y0 + y, x0 + to - 50, y0 + lanes[ 0 ], x0 + to, y0 + lanes[ 0 ] ); g.stroke();
			for ( let x = from + 120; x < to - 90; x += 104 ) nodes.push( [ x, y, k ] );

		};

		branch( 176, 640, 1, 1 ); branch( 408, 1104, 2, 2 ); branch( 756, 1100, 3, 3 ); branch( 120, 520, 4, 4 );
		for ( const [ x, y, k ] of nodes ) { g.fillStyle = '#071526'; g.beginPath(); g.arc( x0 + x, y0 + y, 11, 0, Math.PI * 2 ); g.fill(); g.strokeStyle = colors[ k ]; g.lineWidth = 4; g.stroke(); g.fillStyle = colors[ k ]; g.beginPath(); g.arc( x0 + x, y0 + y, 4, 0, Math.PI * 2 ); g.fill(); }
		g.fillStyle = '#d8e6ea'; g.font = '600 30px monospace'; g.textAlign = 'left'; g.textBaseline = 'top';
		g.fillText( 'SURVEY CHART  ·  BRANCHES CHARTED', x0 + 34, y0 + 22 );
		g.font = '500 20px monospace'; g.fillStyle = '#8fb8c2';
		g.fillText( 'ORIGIN/MAIN', x0 + 64, y0 + lanes[ 0 ] + 16 );
		g.textAlign = 'right'; g.fillText( 'SECTOR 07  ·  DEEP FIELD  ·  EPOCH 2026.12', x1 - 34, y1 - 40 );
		g.strokeStyle = 'rgba(216,230,234,0.6)'; g.lineWidth = 3; g.strokeRect( x0 + 6, y0 + 6, W - 12, H - 12 );

	}

	atlas = new Texture( { label: 'Asterline bridge livery', width: ATLAS.w, height: ATLAS.h, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp' } );
	GPU.queue.copyExternalImageToTexture( { source: cv }, { texture: atlas.getGPU() }, [ ATLAS.w, ATLAS.h ] );
	generateMipmaps( atlas );
	return atlas;

}

// the dressing's meshes for Ship.ensureInterior: add( key, mesh ) is Ship.addInterior
export function addBridgeProps( add ) {

	const g = buildBridgeProps();
	add( 'bridge_props', new Mesh( g.props, cabinMaterial( 'props' ) ) );
	add( 'bridge_leds', new Mesh( g.leds, propLedMaterial() ) );
	add( 'bridge_decals', new Mesh( g.decals, propDecalMaterial( bridgePropsTexture() ) ) );
	return g;

}

