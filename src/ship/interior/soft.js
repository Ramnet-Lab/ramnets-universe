// Asterline furniture. Dimensions and pattern pitches are in metres. The mipmapped tiles hold hide grain,
// plain weave, looped bouclé yarn, the padded wall construction, and particles and handling marks on hard finishes.
// The bridge chair pads, shells and metal (4–6) retain their original leather tile and shading.
import { Vector3 } from '../../engine/math/Vector3.js';
import { CAB } from '../ShipGeometry.js';
import { SEATING_CUSHIONS, seatingBevel } from './seating.js';
import { buildMess } from './mess.js';
import * as Q from './quarters.js';

const RUG = Q.RUG ?? { x: -7.3, z: 10.35, hx: 1.2, hz: 0.85 };
export { RUG };
const f = x => x.toFixed( 5 );
const vec = a => `vec${ a.length }f( ${ a.map( f ).join( ', ' ) } )`;

// The seat draw merges the boxes and carries only variant and recline. Visit the same room descriptions once
// to keep a cut piece of cloth, a sewn edge, or a sheet of veneer registered to its box as furniture moves.
const pieces = new Map( [ 0, 1, 2, 3, 7, 9 ].map( variant => [ variant, [] ] ) );
pieces.set( 0, [ ...SEATING_CUSHIONS ] );
// Room builders can add meshes, draw methods and vertex buffers independently of upholstery.
// An unused operation can be called, chained or iterated just like an empty mesh.
const emptyMesh = new Proxy( () => emptyMesh, {
	get( _, key ) {
		if ( key === 'length' ) return 0;
		if ( key === 'then' ) return undefined;
		if ( key === Symbol.iterator ) return () => [][ Symbol.iterator ]();
		if ( key === Symbol.toPrimitive ) return () => 0;
		return emptyMesh;
	},
	set: () => true,
} );
export function visitUpholstery( build, uph ) {
	const room = { uph, V3: ( x, y, z ) => new Vector3( x, y, z ), CAB };
	build( new Proxy( room, { get: ( ctx, key ) => Object.hasOwn( ctx, key ) ? ctx[ key ] : emptyMesh } ) );
}
const collect = ( variant, box ) => pieces.get( variant )?.push( box );
visitUpholstery( Q.buildQuarters, collect );
visitUpholstery( buildMess, collect );

// A folded cuff belongs to its nearest full-width throw, including on a bank of parallel bunks.
const throws = pieces.get( 1 ).filter( b => Math.min( b.h[ 0 ], b.h[ 2 ] ) > 0.18 );
function bedIndex( part ) {

	let nearest = Infinity, lot = 0;
	throws.forEach( ( blanket, i ) => {

		const d = Math.hypot( ...part.c.map( ( x, axis ) => x - blanket.c[ axis ] ) );
		if ( d < nearest ) { nearest = d; lot = i; }

	} );
	return lot;

}
const rolls = throws.map( b => {

	const axis = b.h[ 0 ] >= b.h[ 2 ] ? 0 : 2;
	return vec( [ Number( axis === 0 ), Number( axis === 2 ), b.c[ axis ], b.h[ axis ] ] );

} );

const boxes = [], ranges = [];
for ( const [ variant, parts ] of pieces ) {

	const start = boxes.length;
	for ( const part of parts ) {

		const axis = new Vector3( Math.cos( part.psi ), 0, - Math.sin( part.psi ) );
		const centre = new Vector3( ...part.c ).applyAxisAngle( axis, -part.a ).toArray();
		boxes.push( `soft_Box( ${ vec( centre ) }, ${ vec( part.h ) }, ${ vec( [ part.a, part.psi ] ) }, ${ f( seatingBevel( part ) ) }, ${ variant === 1 && rolls.length ? bedIndex( part ) : -1 } )` );

	}
	if ( parts.length ) ranges.push( `case ${ variant }: { span = vec2i( ${ start }, ${ boxes.length } ); }` );

}

const PARTS = /* wgsl */`
// No vec3f here is followed by a scalar: that scalar would sit in the vec3's padding, Firefox's Metal backend then packs
// the vec3, and a constant array of packed vectors needs a global constructor, which Metal rejects ( the pipeline fails ).
struct soft_Box { centre: vec3f, h: vec3f, tilt: vec2f, bevel: f32, bed: i32 }
const SOFT_BOXES = array<soft_Box, ${ boxes.length }>( ${ boxes.join( ',\n' ) } );
const SOFT_ROLLS = array<vec4f, ${ rolls.length || 1 }>( ${ rolls.join( ', ' ) || 'vec4f( 0.0 )' } );
fn soft_turn( v: vec3f, t: vec2f, s: f32 ) -> vec3f {
	let k = vec3f( cos( t.y ), 0.0, - sin( t.y ) );
	let a = s * t.x;
	return v * cos( a ) + cross( k, v ) * sin( a ) + k * dot( k, v ) * ( 1.0 - cos( a ) );
}
struct soft_Face { p: vec2f, h: vec2f, u: vec3f, v: vec3f, seed: f32, dye: i32, end: f32, known: bool }
fn soft_face( c: SurfCtx ) -> soft_Face {
	var face: soft_Face;
	var span = vec2i( 0 );
	switch i32( c.variant + 0.5 ) { ${ ranges.join( '\n' ) } default: {} }
	let lp = soft_turn( c.hull, c.tilt, -1.0 );
	let n = abs( soft_turn( c.n, c.tilt, -1.0 ) );
	var p = lp;
	var h = vec3f( 100.0 );
	var best = 1e4;
	var bed = -1;
	for ( var i = span.x; i < span.y; i ++ ) {
		let box = SOFT_BOXES[ i ];
		if ( any( abs( box.tilt - c.tilt ) > vec2f( 0.001 ) ) ) { continue; }
		let q = lp - box.centre;
		let d = abs( q ) - box.h;
		let dist = abs( max( d.x, max( d.y, d.z ) ) );
		if ( dist < best && dist <= box.bevel + 0.001 ) {
			best = dist; p = q; h = box.h - box.bevel; face.known = true;
			face.seed = hash21( box.centre.xz + box.centre.y ); bed = box.bed;
			if ( dist < 0.00003 ) { break; }
		}
	}
	// On the 45-degree furniture bevel, continue the side grain over the top edge.
	let top = n.y > max( n.x, n.z ) + 0.0001;
	let acrossX = !top && n.x >= n.z;
	face.u = select( vec3f( 1, 0, 0 ), vec3f( 0, 0, 1 ), acrossX );
	face.v = select( vec3f( 0, 1, 0 ), vec3f( 0, 0, 1 ), top );
	face.p = vec2f( dot( p, face.u ), dot( p, face.v ) );
	face.h = vec2f( dot( h, face.u ), dot( h, face.v ) );
	face.u = soft_turn( face.u, c.tilt, 1.0 );
	face.v = soft_turn( face.v, c.tilt, 1.0 );
	// The stand-alone swatches and dash panels can supply face bounds directly.
	if ( !face.known && c.panel.z > 0.0 ) {
		face.h = c.panel.zw * 0.5; face.p = c.panel.xy - face.h;
		face.u = c.panelU; face.v = c.panelV; face.known = true;
	}
	var swap = face.h.y > face.h.x;
	if ( bed >= 0 ) {
		let roll = SOFT_ROLLS[ bed ];
		face.dye = bed % 3;
		face.end = roll.w - abs( dot( c.hull.xz, roll.xy ) - roll.z );
		if ( dot( abs( face.u.xz ) + abs( face.v.xz ), roll.xy ) > 0.5 ) { swap = dot( abs( face.v.xz ), roll.xy ) > 0.5; }
	}
	if ( swap ) {
		face.p = face.p.yx; face.h = face.h.yx;
		let u = face.u; face.u = face.v; face.v = u;
	}
	if ( bed < 0 ) { face.end = face.h.x - abs( face.p.x ); }
	return face;
}
// Recover the dropped component from the face normal. Tilted swatches and triplanar yarn
// then use the gradients of their own projections, including at grazing angles.
fn soft_dp( c: SurfCtx, duv: vec2f ) -> vec3f {
	let plane = c.t * duv.x + c.b * duv.y;
	let axis = abs( cross( c.t, c.b ) );
	return plane - axis * ( dot( plane, c.n ) / dot( axis, c.n ) );
}
fn soft_uvCtx( c: SurfCtx, face: soft_Face ) -> SurfCtx {
	let dx = soft_dp( c, c.duvdx ); let dy = soft_dp( c, c.duvdy );
	var sc = c;
	sc.uv = face.p + vec2f( 0.231, 0.413 ) * face.seed;
	sc.duvdx = vec2f( dot( dx, face.u ), dot( dx, face.v ) );
	sc.duvdy = vec2f( dot( dy, face.u ), dot( dy, face.v ) );
	return sc;
}
// The core projection axes and the geometric normal form an oblique basis on a bevel or a curve.
// Encode the requested hull-space gradient in that basis so the reconstructed normal follows the yarn.
fn soft_gradientNormal( c: SurfCtx, g: vec3f ) -> vec3f {
	let targetN = c.n - ( g - c.n * dot( g, c.n ) );
	let axis = abs( cross( c.t, c.b ) );
	let nz = dot( targetN, axis ) / dot( c.n, axis );
	let xy = targetN - c.n * nz;
	return normalize( vec3f( dot( xy, c.t ), dot( xy, c.b ), nz ) );
}
fn soft_normal( c: SurfCtx, face: soft_Face, slope: vec2f ) -> vec3f {
	return soft_gradientNormal( c, face.u * slope.x + face.v * slope.y );
}
`;

// Periodic value noise and Worley cells on an integer lattice of `per` cells across the 0..1 tile.
const HELPERS = /* wgsl */`
fn soft_lat( c: vec2i, per: i32, seed: u32 ) -> f32 {
	let w = vec2u( u32( ( ( c.x % per ) + per ) % per ), u32( ( ( c.y % per ) + per ) % per ) );
	return hashU( w.x * 7919u + seed, w.y * 104729u + 7u );
}
fn soft_pnoise( p: vec2f, per: i32, seed: u32 ) -> f32 {
	let q = p * f32( per );
	let i = vec2i( floor( q ) );
	let u = fract( q );
	let s = u * u * u * ( u * ( u * 6.0 - 15.0 ) + 10.0 );
	return mix( mix( soft_lat( i, per, seed ), soft_lat( i + vec2i( 1, 0 ), per, seed ), s.x ), mix( soft_lat( i + vec2i( 0, 1 ), per, seed ), soft_lat( i + vec2i( 1, 1 ), per, seed ), s.x ), s.y ) * 2.0 - 1.0;
}
fn soft_pfbm( p: vec2f, base: i32, seed: u32 ) -> f32 {
	return soft_pnoise( p, base, seed ) * 0.5 + soft_pnoise( p, base * 2, seed + 1u ) * 0.27 + soft_pnoise( p, base * 4, seed + 2u ) * 0.15 + soft_pnoise( p, base * 8, seed + 3u ) * 0.08;
}
// ( F1, F2, id of the nearest feature ), distances in cell units
fn soft_cell( p: vec2f, per: i32, seed: u32 ) -> vec3f {
	let q = p * f32( per );
	let i = vec2i( floor( q ) );
	let f = fract( q );
	var d1 = 9.0; var d2 = 9.0; var id = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let h = vec2f( soft_lat( c, per, seed ), soft_lat( c, per, seed + 101u ) );
			let o = vec2f( f32( x ), f32( y ) ) + 0.1 + 0.8 * h - f;
			let d = dot( o, o );
			if ( d < d1 ) { d2 = d1; d1 = d; id = h.x; } else if ( d < d2 ) { d2 = d; }
		}
	}
	return vec3f( sqrt( d1 ), sqrt( d2 ), id );
}
// height ( m ), cavity, tone for each tile, then a shared encoder of the slope by central differences
struct soft_H { h: f32, cav: f32, tone: f32 }
fn soft_leatherH( uv: vec2f ) -> soft_H {
	var o: soft_H;
	let warp = vec2f( soft_pnoise( uv, 10, 3u ), soft_pnoise( uv, 10, 4u ) ) * 0.012;
	let a = soft_cell( uv + warp * 0.3, 150, 11u ); // pebbles, ~1.6 mm
	let w = soft_cell( uv + warp, 34, 5u ); // the crease network, ~7 mm
	let pebble = smoothstep( 0.0, 0.42, a.y - a.x );
	let crease = 1.0 - smoothstep( 0.0, 0.07, w.y - w.x );
	let fine = soft_pfbm( uv, 40, 21u );
	o.h = 0.000055 * pebble * ( 0.8 + 0.4 * a.z ) - 0.00009 * crease + 0.00003 * fine;
	o.cav = ( 0.62 + 0.38 * pebble ) * ( 1.0 - 0.4 * crease );
	o.tone = 0.5 + 0.22 * soft_pfbm( uv, 5, 31u ) + 0.06 * ( a.z - 0.5 ) - 0.12 * crease;
	return o;
}
fn soft_fabricH( uv: vec2f ) -> soft_H {
	var o: soft_H;
	// Forty slightly wandering ends and picks. A half-size bake still has 6.4 texels across each yarn.
	let q = uv * 40.0 + 0.17 * vec2f( soft_pnoise( uv, 4, 42u ), soft_pnoise( uv, 5, 43u ) );
	let ix = i32( floor( q.x ) ); let iy = i32( floor( q.y ) );
	let fx = fract( q.x ) - 0.5; let fy = fract( q.y ) - 0.5;
	let over = select( -1.0, 1.0, ( ( ix + iy ) & 1 ) == 0 );
	let und = over * cos( fy * 3.14159265 );
	let undF = - over * cos( fx * 3.14159265 );
	// a flattened yarn profile, slightly twisted ( diagonal ridges along the yarn )
	let pw = sqrt( sat( 1.0 - 4.0 * fx * fx ) );
	let pf = sqrt( sat( 1.0 - 4.0 * fy * fy ) );
	let twistW = 0.09 * sin( ( fy * 2.0 + fx * 0.8 ) * TWO_PI );
	let twistF = 0.09 * sin( ( fx * 2.0 - fy * 0.8 ) * TWO_PI );
	let hw = pw * ( 0.62 + 0.38 * und ) * ( 1.0 + twistW );
	let hf = pf * ( 0.62 + 0.38 * undF ) * ( 1.0 + twistF );
	let fuzz = soft_pnoise( uv, 105, 41u );
	o.h = 0.00020 * max( hw, hf ) + 0.000028 * fuzz;
	o.cav = 0.45 + 0.55 * sat( max( hw, hf ) );
	// heathered yarn: per thread tone plus slubs along the thread
	let tw = soft_lat( vec2i( ix, 0 ), 40, 51u ) + 0.45 * soft_pnoise( vec2f( f32( ix ) / 40.0, uv.y ), 20, 53u );
	let tf = soft_lat( vec2i( iy, 0 ), 40, 61u ) + 0.45 * soft_pnoise( vec2f( uv.x, f32( iy ) / 40.0 ), 20, 63u );
	o.tone = 0.48 + 0.38 * ( select( tf, tw, hw > hf ) - 0.5 ) + 0.11 * fuzz + 0.10 * ( max( hw, hf ) - 0.65 );
	return o;
}
// A 600 mm square panel of wadding pulled down by a diagonal lockstitch. Both the slope and
// the dark recess are baked so narrow stitches, tufts and tension ripples integrate in the mips.
fn soft_quiltH( uv: vec2f ) -> soft_H {
	var o: soft_H;
	let P = fract( uv + 0.5 ) * 0.6;
	let de = min( P, 0.6 - P );
	let edge = min( de.x, de.y );
	let inner = smoothstep( 0.013, 0.025, edge );
	let slack = soft_pnoise( uv, 4, 82u );
	let q = P - 0.03 + vec2f( slack, soft_pnoise( uv, 5, 83u ) ) * ( 0.004 * inner );
	let grid = vec2f( q.x + q.y, q.x - q.y ) / 0.18;
	let offset = abs( fract( grid + 0.5 ) - 0.5 );
	let dm = offset * 0.1272792;
	let d = min( dm.x, dm.y );
	let along = select( q.x - q.y, q.x + q.y, dm.y < dm.x ) * 0.7071068;
	let pillow = pow( max( 0.0, sin( PI * offset.x ) * sin( PI * offset.y ) ), 0.66 );
	let tuft = exp( -dot( dm, dm ) / 0.000075 );
	let crease = exp( -d * d / 0.000014 );
	let stitch = exp( -d * d / 0.00000055 ) * ( 0.5 + 0.5 * cos( TWO_PI * along / 0.0048 ) );
	let pull = cos( along * 250.0 + slack * 3.5 + d * 95.0 ) * exp( -d / 0.015 );
	let cord = exp( -pow2( ( edge - 0.007 ) / 0.0030 ) );
	let stay = exp( -pow2( ( edge - 0.019 ) / 0.0014 ) );
	let edgeThread = stay * ( 0.5 + 0.5 * cos( TWO_PI * select( P.x, P.y, de.x < de.y ) / 0.0048 ) );
	let joint = exp( -pow2( edge / 0.0022 ) );
	o.h = ( 0.016 * pillow * ( 1.0 + 0.22 * slack ) - 0.0022 * tuft - 0.0012 * crease + 0.0013 * pull + 0.0005 * stitch ) * inner
		+ 0.0028 * cord - 0.0032 * joint - 0.00075 * stay;
	o.cav = ( 1.0 - inner * ( 0.15 * crease + 0.23 * tuft + 0.08 * ( 1.0 - pillow ) - 0.05 * stitch ) ) * ( 1.0 - 0.48 * joint - 0.11 * stay );
	o.tone = 0.5 + inner * ( 0.22 * ( pillow - 0.46 ) + 0.36 * stitch - 0.055 * crease + 0.068 * pull ) - 0.12 * joint + 0.13 * edgeThread;
	return o;
}
`;

const BOUCLE = /* wgsl */`
fn soft_boucleH( uv: vec2f ) -> soft_H {
	// Broken elliptical loops emerge from a darker ground. Neighbouring cells can overhang
	// one another. At 84 mm per tile each loop is roughly 2–3 mm across.
	let q = uv * 30.0;
	let i = vec2i( floor( q ) );
	var yarn = 0.0; var dye = 0.0;
	for ( var y = -1; y <= 1; y ++ ) { for ( var x = -1; x <= 1; x ++ ) {
		let cell = i + vec2i( x, y );
		let seed = soft_lat( cell, 30, 123u );
		let dir = vec2f( cos( TWO_PI * seed ), sin( TWO_PI * seed ) );
		let centre = 0.16 + 0.68 * vec2f( soft_lat( cell, 30, 121u ), soft_lat( cell, 30, 122u ) );
		let off = fract( q ) - vec2f( f32( x ), f32( y ) ) - centre;
		let loopP = vec2f( dot( off, dir ), 1.4 * dot( off, vec2f( -dir.y, dir.x ) ) );
		let radius = 0.25 + 0.14 * soft_lat( cell, 30, 124u );
		let curl = exp( -pow2( ( length( loopP ) - radius ) / 0.136 ) ) * smoothstep( -0.34, -0.03, loopP.x + 0.6 * loopP.y );
		if ( curl > yarn ) { yarn = curl; dye = soft_lat( cell, 30, 125u ); }
	} }
	let nap = soft_pnoise( uv, 87, 127u );
	var o: soft_H;
	o.h = 0.00048 * yarn + 0.000060 * nap;
	o.cav = 0.67 + 0.30 * yarn + 0.03 * nap;
	o.tone = 0.37 + yarn * ( 0.24 + 0.36 * dye ) + 0.10 * nap + 0.06 * soft_pnoise( uv, 8, 126u );
	return o;
}
`;

// A honed mineral aggregate (r), fine dust (g), partial fingertip whorls (b), and the uneven
// polish of the binder or moulded surface (a). Oil is read chiefly as a roughness change.
const FINISH = /* wgsl */`
fn soft_print( p: vec2f, dir: vec2f, texel: f32 ) -> f32 {
	let q = vec2f( dot( p, dir ), dot( p, vec2f( -dir.y, dir.x ) ) );
	let r = length( q / vec2f( 0.0085, 0.014 ) );
	let whorl = length( vec2f( q.x + 120.0 * q.y * q.y, q.y * 0.69 ) + vec2f( 0.002, 0.0025 ) );
	let ridge = 0.5 + 0.5 * cos( whorl * TWO_PI / 0.00058 ) * ( 1.0 - smoothstep( 0.00015, 0.00038, texel ) );
	return ( 1.0 - smoothstep( 0.38, 1.0, r ) ) * mix( 0.55, 1.0, ridge );
}
fn bake_soft_finish( uv: vec2f, m: f32 ) -> vec4f {
	let cell = soft_cell( uv, 33, 93u );
	let sand = soft_cell( uv, 68, 94u );
	let chip = ( 1.0 - smoothstep( 0.13, 0.34, cell.x ) ) * smoothstep( 0.48, 0.85, cell.z );
	let grit = ( 1.0 - smoothstep( 0.14, 0.33, sand.x ) ) * sand.z;
	let polish = soft_pfbm( uv, 4, 99u );
	let fleck = 0.53 - 0.48 * chip + 0.28 * grit + 0.05 * soft_pnoise( uv, 64, 98u );
	let dust = smoothstep( 0.47, 0.88, soft_pnoise( uv, 125, 97u ) );
	let p = uv * m;
	let texel = m * max( length( dpdx( uv ) ), length( dpdy( uv ) ) );
	let oil = soft_print( p - vec2f( 0.032, 0.042 ), vec2f( 0.8, 0.6 ), texel )
		+ soft_print( p - vec2f( 0.053, 0.065 ), vec2f( 0.93, 0.3676 ), texel )
		+ soft_print( p - vec2f( 0.098, 0.093 ), vec2f( 0.6, -0.8 ), texel );
	return vec4f( fleck, dust, oil * ( 0.78 + 0.2 * soft_pnoise( uv, 50, 102u ) ), 0.5 + 0.45 * polish );
}
`;

const encode = ( fnName, grad, res ) => /* wgsl */`
	let e = ${ res ? `1.0 / ${ res }.0` : 'max( length( dpdx( uv ) ), length( dpdy( uv ) ) )' };
	let hx = ( ${ fnName }( uv + vec2f( e, 0.0 ) ).h - ${ fnName }( uv - vec2f( e, 0.0 ) ).h ) / ( 2.0 * e * m );
	let hy = ( ${ fnName }( uv + vec2f( 0.0, e ) ).h - ${ fnName }( uv - vec2f( 0.0, e ) ).h ) / ( 2.0 * e * m );
	let c = ${ fnName }( uv );
	return vec4f( sat( 0.5 + hx * ${ grad } ), sat( 0.5 + hy * ${ grad } ), sat( c.cav ), sat( c.tone ) );
`;

const maps = [
	{ label: 'leather', width: 1024, height: 1024, metres: 0.24, wgsl: HELPERS + `fn bake_soft_leather( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_leatherH', '0.5', 1024 ) }}` },
	{ label: 'fabric', width: 512, height: 512, metres: 0.04, wgsl: HELPERS + `fn bake_soft_fabric( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_fabricH', '0.5' ) }}` },
	{ label: 'quilt', width: 1024, height: 1024, metres: 0.6, wgsl: HELPERS + `fn bake_soft_quilt( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_quiltH', '0.5' ) }}` },
	{ label: 'finish', width: 512, height: 512, metres: 0.12, wgsl: HELPERS + FINISH },
	{ label: 'boucle', width: 512, height: 512, metres: 0.084, wgsl: HELPERS + BOUCLE + `fn bake_soft_boucle( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_boucleH', '0.5' ) }}` },
];

const wgsl = PARTS + /* wgsl */`
// stored slope back to metres per metre
fn soft_slope( t: vec4f ) -> vec2f { return ( t.xy - 0.5 ) * 2.0; }
// a 0..1 line of half width w at distance d, box filtered over the footprint, and the fraction of the pixel it would
// cover once it is smaller than a pixel ( so distant threads become their mean tone, not sparkle )
fn soft_line( d: f32, w: f32, fp: f32 ) -> f32 {
	let aa = max( fp * 0.75, 1e-5 );
	return 1.0 - smoothstep( w - aa, w + aa, d );
}
fn soft_fade( size: f32, fp: f32 ) -> f32 { return 1.0 - smoothstep( size * 0.6, size * 2.0, fp ); }
// A repeated motif needs at least two pixels per period. Its mean survives below that scale.
fn soft_period( pitch: f32, fp: f32 ) -> f32 { return 1.0 - smoothstep( 0.20 * pitch, 0.50 * pitch, fp ); }
// which mesh-space axis the bevel runs along ( the one the normal is most perpendicular to ) and how far the normal has
// turned off the nearest face: 0 on a face, ~0.29 at the middle of a 45 degree bevel
fn soft_edge( n: vec3f ) -> vec2f {
	let a = abs( n );
	let mx = max( a.x, max( a.y, a.z ) );
	let mn = min( a.x, min( a.y, a.z ) );
	let axis = select( select( 2.0, 1.0, a.y == mn ), 0.0, a.x == mn );
	return vec2f( 1.0 - mx, axis );
}
fn soft_axisCoord( p: vec3f, axis: f32 ) -> f32 { return select( select( p.z, p.y, axis == 1.0 ), p.x, axis == 0.0 ); }

// Coverage of a strip, including when its whole width fits inside the pixel.
fn soft_strip( d: f32, halfWidth: f32, fp: f32 ) -> f32 {
	let a = max( 0.00009, 0.58 * fp );
	return sat( ( min( d + a, halfWidth ) - max( d - a, -halfWidth ) ) / ( 2.0 * a ) );
}
fn soft_dashes( along: f32, pitch: f32, fp: f32 ) -> f32 {
	let d = ( fract( along / pitch ) - 0.5 ) * pitch;
	return mix( 0.63, soft_strip( d, pitch * 0.315, fp ), soft_period( pitch, fp ) );
}
struct soft_Hem { d: f32, inward: vec2f, along: f32, welt: f32, trough: f32, stitch: f32, slope: vec2f }
fn soft_hem( face: soft_Face, fp: f32, radius: f32 ) -> soft_Hem {
	var e: soft_Hem;
	let corner = min( 0.028, min( face.h.x, face.h.y ) * 0.24 );
	let k = abs( face.p ) - face.h + corner;
	let outer = max( k, vec2f( 0.0 ) );
	e.d = corner - length( outer ) - min( max( k.x, k.y ), 0.0 );
	e.inward = -sign( face.p ) * select( select( vec2f( 0, 1 ), vec2f( 1, 0 ), k.x > k.y ),
		outer / max( length( outer ), 1e-6 ), max( k.x, k.y ) > 0.0 );
	e.along = select( face.p.x, face.p.y, k.x > k.y );
	if ( e.d > radius * 5.5 + fp || e.d < -0.002 - fp ) { return e; }
	let x = ( e.d - radius * 1.5 ) / radius;
	e.welt = exp( -x * x ) * soft_fade( radius * 1.8, fp );
	e.trough = soft_strip( e.d - radius * 3.1, radius * 0.58, fp );
	e.stitch = soft_strip( e.d - radius * 4.9, 0.00042, fp ) * soft_dashes( e.along, 0.0046, fp );
	e.slope = e.inward * ( -1.25 * x * e.welt );
	return e;
}
// Short pulls start just inside the hem and end at different depths. The gradient follows each
// crease, including its bend towards the point where the seam takes up the slack.
fn soft_pulls( e: soft_Hem, seed: f32, fp: f32 ) -> vec3f {
	if ( e.d < 0.003 || e.d > 0.12 || fp > 0.023 ) { return vec3f( 0.0 ); }
	let pitch = 0.107;
	let cell = e.along / pitch + seed * 11.0 + dot( e.inward, vec2f( 2.14, 0.91 ) );
	let pick = hash21( vec2f( floor( cell ), seed ) );
	let depth = max( e.d, 0.0 );
	let reach = 0.033 + 0.085 * pick;
	let taper = 1.0 - smoothstep( 0.0, reach, depth );
	let lean = 0.83 * ( pick - 0.5 );
	let width = 0.0025 + 0.0031 * pick + depth * 0.031;
	let x = ( ( fract( cell ) - 0.36 - 0.28 * pick ) * pitch - lean * depth ) / width;
	let ridge = exp( -x * x );
	let valley = exp( -pow2( ( x + 1.1 ) * 1.24 ) );
	let strength = ( 0.17 + 0.83 * pick ) * taper * smoothstep( 0.003, 0.011, depth ) * soft_fade( width, fp );
	let crosswise = -2.0 * x * ridge + 1.45 * ( x + 1.1 ) * valley;
	let tangent = select( vec2f( 1, 0 ), vec2f( 0, 1 ), abs( e.inward.x ) > abs( e.inward.y ) );
	return vec3f( ( tangent - lean * e.inward ) * ( crosswise * strength ), valley * strength );
}
fn soft_crown( face: soft_Face ) -> vec2f {
	let q = clamp( face.p / face.h, vec2f( -1 ), vec2f( 1 ) );
	return -2.0 * q * ( 1.0 - q.yx * q.yx ) * min( face.h.x, face.h.y ) / face.h;
}

// Lounge hide and mess vinyl use the same sewn construction. The hide takes a saddle polish in
// the middle and along the front. PVC keeps its smaller embossed grain and cooler, tighter highlight.
fn soft_seat( c: SurfCtx, face: soft_Face, sc: SurfCtx, vinyl: bool ) -> Surf {
	var s = sxSurf();
	let e = soft_hem( face, c.footprint, select( 0.0023, 0.0016, vinyl ) );
	let grain = sxTex( t_soft_leather, sc, select( 0.24, 0.11, vinyl ) );
	let pulls = soft_pulls( e, face.seed, c.footprint ) * select( 0.89, 0.60, vinyl );
	let q = face.p / face.h;
	let field = mx_noise_float3( c.hull * vec3f( 3.2, 2.8, 2.1 ) + face.seed * 13.0 ) * soft_fade( 0.12, c.footprint );
	let broad = smoothstep( 0.085, 0.17, face.h.y );
	let sit = broad * exp( -dot( q * q, vec2f( 1.9, 1.35 ) ) );
	let lip = broad * exp( -pow2( ( e.d - 0.037 ) / 0.035 ) );
	let wear = sat( ( 0.74 * sit + 0.38 * lip ) * ( 0.92 + 0.28 * field ) );
	let hide = mix( vec3f( 0.235, 0.103, 0.052 ), vec3f( 0.335, 0.172, 0.092 ), face.seed );
	let teal = mix( vec3f( 0.046, 0.148, 0.139 ), vec3f( 0.062, 0.187, 0.173 ), face.seed );
	let dye = select( hide, teal, vinyl );
	var col = dye * ( 1.0 + select( 0.17, 0.053, vinyl ) * field + select( 0.46, 0.21, vinyl ) * ( grain.a - 0.5 ) );
	col *= 1.0 + select( 0.15, 0.065, vinyl ) * wear;
	col *= 1.0 - 0.14 * e.welt - 0.20 * e.trough - 0.10 * pulls.z;
	s.albedo = mix( col, dye * vec3f( 1.55, 1.46, 1.35 ), e.stitch * 0.74 );
	s.rough = clamp( select( 0.53, 0.46, vinyl ) - 0.17 * wear + 0.11 * ( 1.0 - grain.b ) + 0.035 * field - 0.09 * e.welt + 0.10 * e.trough, 0.23, 0.78 );
	s.ao = ( 0.83 + 0.17 * grain.b ) * ( 1.0 - 0.28 * e.trough - 0.13 * pulls.z );
	let micro = soft_slope( grain ) * select( 0.78, 0.43, vinyl ) * ( 1.0 - 0.54 * wear );
	s.nT = soft_normal( c, face, micro + e.slope + select( 0.20, 0.13, vinyl ) * pulls.xy + soft_crown( face ) * select( 0.065, 0.052, vinyl ) );
	return s;
}

fn soft_bedding( c: SurfCtx, face: soft_Face, sc: SurfCtx, wool: bool ) -> Surf {
	var s = sxSurf();
	let fp = c.footprint;
	let F = sxTex( t_soft_fabric, sc, select( 0.022, 0.070, wool ) ); // 0.55 mm cotton, 1.75 mm wool
	let e = soft_hem( face, fp, select( 0.00125, 0.0018, wool ) );
	let pulls = soft_pulls( e, face.seed, fp );
	let p = face.p;
	let slack = mx_noise_float3( c.hull * 3.7 + face.seed ) * soft_fade( 0.12, fp );
	let bend = p.x * 5.3 + 5.0 * face.seed;
	let phase = p.y * 22.0 + 0.95 * sin( bend ) + 2.6 * face.seed;
	let swell = vec2f( 0.23 * cos( bend ), 1.0 ) * cos( phase ) * ( 0.071 + 0.067 * slack ) * soft_fade( 0.11, fp );
	var col = vec3f( 0.72, 0.688, 0.614 );
	var weave = 0.0;
	var twillSlope = vec2f( 0.0 );
	if ( wool ) {
		let dyes = array<vec3f, 3>( vec3f( 0.073, 0.135, 0.202 ), vec3f( 0.335, 0.125, 0.071 ), vec3f( 0.148, 0.176, 0.090 ) );
		col = dyes[ face.dye ];
		let column = fract( p.x / 0.064 ) - 0.5;
		let angle = ( p.y + abs( column ) * 0.064 ) * TWO_PI / 0.0058;
		let diagonal = vec2f( sign( column ), 1.0 );
		let twillFP = max( abs( dot( sc.duvdx, diagonal ) ), abs( dot( sc.duvdy, diagonal ) ) );
		let visible = soft_period( 0.0058, max( fp, twillFP ) );
		weave = cos( angle ) * visible;
		twillSlope = -0.063 * sin( angle ) * visible * vec2f( sign( column ), 1.0 );
		let end = face.end;
		let stripe = 0.63 * soft_strip( end - 0.074, 0.010, fp ) + 0.92 * soft_strip( end - 0.096, 0.0021, fp )
			+ 0.65 * soft_strip( end - 0.052, 0.0016, fp );
		col = mix( col, vec3f( 0.54, 0.415, 0.275 ), stripe );
	} else if ( face.h.x > 0.65 && face.h.y < 0.13 ) {
		// Paired woven ticking on the boxing of a mattress.
		let phaseM = ( fract( p.x / 0.021 ) - 0.5 ) * 0.021;
		let stripes = soft_strip( abs( phaseM ) - 0.0016, 0.00065, fp );
		col *= 1.0 - 0.17 * mix( 0.0026 / 0.021, stripes, soft_period( 0.021, fp ) );
	}
	let shell = soft_crown( face ) * select( 0.12, 0.035, wool );
	let slope = soft_slope( F ) * select( 0.43, 0.82, wool ) + shell + swell + e.slope + twillSlope + select( 0.31, 0.27, wool ) * pulls.xy;
	s.nT = soft_normal( c, face, slope );
	s.albedo = col * ( 1.0 + select( 0.19, 0.56, wool ) * ( F.a - 0.5 ) + 0.065 * weave + 0.048 * slack )
		* ( 1.0 - 0.14 * e.trough - 0.15 * pulls.z + 0.13 * e.stitch );
	s.rough = clamp( select( 0.79, 0.89, wool ) + 0.10 * ( 0.5 - F.a ) + 0.041 * slack - 0.06 * e.welt, 0.68, 0.98 );
	s.ao = ( 0.86 + 0.14 * F.b ) * ( 1.0 - 0.25 * e.trough - 0.17 * pulls.z );
	return s;
}

fn soft_veneer( c: SurfCtx, face: soft_Face ) -> Surf {
	var s = sxSurf();
	// Matched veneer leaves run the length of a desk. Only a real cross-grain joint changes
	// the figure; the front edge is banded with a continuous strip along its own long axis.
	let leaves = max( 1.0, round( 2.0 * face.h.y / 0.22 ) );
	// A surface without box metadata is laid in 200 mm leaves centred on multiples of 200 mm.
	let width = select( 0.20, 2.0 * face.h.y / leaves, face.known );
	let across = face.p.y + select( 0.10, face.h.y, face.known );
	let index = floor( across / width );
	let leaf = select( index, clamp( index, 0.0, leaves - 1.0 ), face.known );
	let dark = select( 0.0, 1.0, c.zone == 4.0 );
	let seed = 1.31 + face.seed * 31.0 + leaf * 0.83;
	let fromEdge = across - leaf * width;
	// sxWood places the pith near zero across the grain, measured from the centre of this leaf.
	let wood = sxWood( face.p.x + face.seed, fromEdge - 0.5 * width, seed, dark, c.footprint );
	let joint = max( select( 0.0, soft_strip( fromEdge, 0.00035, c.footprint ), !face.known || leaf > 0.0 ),
		select( 0.0, soft_strip( width - fromEdge, 0.00035, c.footprint ), !face.known || leaf < leaves - 1.0 ) );
	let edge = min( face.h.x - abs( face.p.x ), face.h.y - abs( face.p.y ) );
	let polish = ( 1.0 - smoothstep( 0.0, 0.07, edge ) ) * ( 0.61 + 0.23 * mx_noise_float3( c.hull * 5.0 ) );
	s.albedo = wood.rgb * ( 1.0 + 0.14 * polish - 0.16 * joint );
	s.rough = 0.36 + 0.18 * ( 1.0 - wood.w ) - 0.11 * polish;
	s.nT = soft_normal( c, face, vec2f( 0, ( wood.w - 0.72 ) * 0.07 ) * soft_fade( 0.0013, c.footprint ) );
	return s;
}

fn soft_counter( c: SurfCtx, face: soft_Face, sc: SurfCtx ) -> Surf {
	var s = sxSurf();
	let finish = sxTex( t_soft_finish, sc, 0.12 );
	let body = mx_noise_float3( c.hull * vec3f( 2.4, 3.0, 4.4 ) ) * soft_fade( 0.1, c.footprint );
	let rubbed = ( 1.0 - smoothstep( 0.005, 0.12, face.h.y - abs( face.p.y ) ) ) * ( 0.72 + 0.21 * body );
	let chip = max( 0.0, 0.53 - finish.r );
	let quartz = max( 0.0, finish.r - 0.53 );
	s.albedo = vec3f( 0.665, 0.630, 0.553 ) * ( 1.0 + 0.034 * body + 0.10 * ( finish.a - 0.5 ) )
		- chip * vec3f( 0.57, 0.56, 0.51 ) + quartz * vec3f( 0.48, 0.46, 0.44 );
	s.rough = 0.355 + 0.14 * ( finish.a - 0.5 ) + 0.05 * chip - 0.065 * rubbed;
	s.nT = soft_normal( c, face, soft_slope( sxTex( t_soft_leather, sc, 0.068 ) ) * 0.033 );
	return s;
}

fn soft_wall( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	let cell = floor( c.uv / 0.6 );
	let seed = hash21( cell + vec2f( 3, 17 ) );
	let flip = select( vec2f( -1 ), vec2f( 1 ), vec2f( seed, fract( seed * 11.0 ) ) >= vec2f( 0.5 ) );
	var sc = c;
	sc.duvdx *= flip; sc.duvdy *= flip;
	let quilt = sxTexUV( t_soft_quilt, c.uv * flip + 0.3, sc, 0.6 );
	let yarn = sxTexUV( t_soft_fabric, c.uv + seed * 0.25, c, 0.038 );
	let loft = 0.88 + 0.24 * seed;
	let above = c.hull.y + 0.95;
	let mottling = mx_noise_float3( c.hull * vec3f( 2.6, 1.7, 2.6 ) ) * soft_fade( 0.15, c.footprint );
	let hand = smoothstep( 0.78, 1.02, above ) * ( 1.0 - smoothstep( 1.26, 1.47, above ) ) * ( 0.55 + 0.42 * mottling );
	let low = 1.0 - smoothstep( 0.02, 0.37, above );
	let base = mix( vec3f( 0.139, 0.137, 0.121 ), vec3f( 0.163, 0.155, 0.137 ), seed );
	s.albedo = base * ( 1.0 + 0.85 * ( quilt.a - 0.5 ) + 0.40 * ( yarn.a - 0.5 ) + 0.055 * mottling - 0.07 * low );
	s.ao = quilt.b * ( 0.91 + 0.09 * yarn.b );
	s.rough = clamp( 0.87 + 0.11 * ( 0.5 - yarn.a ) - 0.07 * hand + 0.03 * ( 1.0 - quilt.b ), 0.67, 0.98 );
	s.nT = normalize( vec3f( -( soft_slope( quilt ) * loft * flip + soft_slope( yarn ) * ( 0.58 - 0.16 * hand ) ), 1.0 ) );
	return s;
}

fn soft_inside( d: f32, fp: f32 ) -> f32 {
	let aa = max( 0.00045, 0.65 * fp );
	return 1.0 - smoothstep( -aa, aa, d );
}
fn soft_rug( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	let bounds = ${ vec( [ RUG.x, RUG.z, RUG.hx, RUG.hz ] ) };
	let q = c.hull.xz - bounds.xy;
	let wide = bounds.z >= bounds.w;
	let p = select( q.yx, q, wide );
	let h = select( bounds.wz, bounds.zw, wide );
	let fp = c.footprint;
	let clearance = h - abs( p );
	let edge = min( clearance.x, clearance.y );
	let border = min( 0.142, h.y * 0.19 );
	let field = h - border;
	let pitch = 2.0 * field.x / 3.0;
	// Three hooked lozenges share a madder field. Secondary half-diamonds fill the spandrels.
	// A colour change takes place on a weft pick. Subpixel steps fade back to a smooth dye boundary.
	let pickY = p.y + ( 0.5 - fract( p.y / 0.00245 ) ) * 0.00245 * soft_period( 0.00245, fp );
	let x = abs( fract( p.x / pitch + 0.5 ) - 0.5 ) * pitch;
	let y = abs( pickY ) / field.y;
	let d = x / pitch + y * 0.65;
	let hooks = abs( x / pitch - 0.275 ) + abs( y - 0.20 ) * 0.76;
	let inkAA = fp / min( field.y, pitch );
	let clay = vec3f( 0.366, 0.105, 0.056 );
	let umber = vec3f( 0.142, 0.054, 0.042 );
	let pine = vec3f( 0.051, 0.103, 0.100 );
	let straw = vec3f( 0.620, 0.400, 0.184 );
	let flax = vec3f( 0.724, 0.570, 0.367 );
	var col = mix( clay, flax, soft_inside( min( d - 0.439, hooks - 0.090 ), inkAA ) );
	let middle = soft_inside( abs( p.x ) - pitch * 0.46, fp );
	col = mix( col, mix( pine, umber, middle ), soft_inside( min( d - 0.407, hooks - 0.058 ), inkAA ) );
	col = mix( col, straw, soft_inside( d - 0.277, inkAA ) );
	col = mix( col, mix( umber, pine, middle ), soft_inside( d - 0.216, inkAA ) );
	col = mix( col, flax, soft_inside( d - 0.083, inkAA ) );
	let bud = abs( x / pitch - 0.47 ) + abs( y - 0.64 ) * 0.73;
	col = mix( col, straw, soft_inside( bud - 0.157, inkAA ) );
	col = mix( col, umber, soft_inside( bud - 0.085, inkAA ) );
	// Mitred border. Its running lozenges follow the long sides and turn along the ends.
	let side = clearance.x < clearance.y;
	let along = select( p.x, p.y, side );
	let inset = border * 0.51;
	let span = select( h.x, h.y, side ) - inset;
	let spacing = 2.0 * span / max( 2.0, round( 2.0 * span / 0.108 ) );
	let bead = abs( fract( ( along + span ) / spacing + 0.5 ) - 0.5 ) * spacing + abs( edge - inset ) * 1.36;
	var trim = mix( umber, straw, soft_inside( bead - 0.028, fp ) );
	trim = mix( trim, pine, soft_inside( bead - 0.013, fp ) );
	trim = mix( trim, flax, soft_strip( edge - border * 0.87, 0.0031, fp ) + soft_strip( edge - 0.024, 0.0022, fp ) );
	col = mix( col, trim, soft_inside( edge - border, fp ) );
	col = mix( col, straw, soft_strip( edge - border - 0.011, 0.0025, fp ) );
	let binding = max( soft_inside( edge - 0.014, fp ), 1.0 - smoothstep( 0.45, 0.75, c.n.y ) );
	let seam = soft_strip( edge - 0.0155, 0.0011, fp );
	col = mix( col, vec3f( 0.224, 0.102, 0.053 ), binding );
	let yarn = sxTexUV( t_soft_fabric, c.uv, c, 0.098 ); // 2.45 mm wool picks
	let abrash = mx_noise_float3( vec3f( p.x * 0.9, p.y * 26.0, 4.1 ) ) * soft_period( 1.0 / 26.0, fp );
	let overcast = soft_dashes( along + edge * 0.45, 0.0038, fp );
	s.albedo = col * ( 1.0 + 0.72 * ( yarn.a - 0.5 ) + 0.09 * abrash - 0.14 * seam + binding * 0.14 * ( overcast - 0.63 ) );
	s.rough = 0.89 + 0.09 * ( 0.5 - yarn.a ) + 0.028 * abrash - 0.12 * binding;
	s.ao = ( 0.78 + 0.22 * yarn.b ) * ( 1.0 - 0.22 * seam );
	s.nT = normalize( vec3f( -soft_slope( yarn ) * ( 0.91 - 0.35 * binding ), 1.0 ) );
	return s;
}

fn soft_boucle( c: SurfCtx ) -> Surf {
	var s = sxSurf();
	// The sack is a closed, deformed surface. Blend the loop yarn and its hull-space gradient
	// together, so a changing projection cannot introduce a colour seam or a ridge in the light.
	let p = c.hull;
	let dx = soft_dp( c, c.duvdx ); let dy = soft_dp( c, c.duvdy );
	var sc = c;
	sc.duvdx = dx.zy; sc.duvdy = dy.zy;
	let x = sxTexUV( t_soft_boucle, p.zy + 0.031, sc, 0.084 );
	sc.duvdx = dx.xz; sc.duvdy = dy.xz;
	let y = sxTexUV( t_soft_boucle, p.xz, sc, 0.084 );
	sc.duvdx = dx.xy; sc.duvdy = dy.xy;
	let z = sxTexUV( t_soft_boucle, p.xy - 0.017, sc, 0.084 );
	let w = c.n * c.n;
	let yarn = x * w.x + y * w.y + z * w.z;
	let gx = soft_slope( x ); let gy = soft_slope( y ); let gz = soft_slope( z );
	var g = vec3f( 0, gx.y, gx.x ) * w.x + vec3f( gy.x, 0, gy.y ) * w.y + vec3f( gz, 0 ) * w.z;
	let nap = mx_noise_float3( p * 4.7 ) * soft_fade( 0.10, c.footprint );
	let wear = smoothstep( 0.38, 0.92, c.n.y ) * ( 0.70 + 0.18 * nap );
	let bend = dot( p, vec3f( 4.1, 1.7, 3.6 ) );
	let phase = dot( p, vec3f( 12.2, -6.9, 16.4 ) ) + 1.4 * sin( bend );
	let ridge = sin( phase );
	let slack = smoothstep( 1.6, 8.0, c.curv ) * smoothstep( -0.09, 0.43, nap ) * soft_fade( 0.012, c.footprint );
	let fold = exp( -23.0 * ridge * ridge ) * slack;
	g = g * ( 0.70 - 0.19 * wear ) + ( vec3f( 12.2, -6.9, 16.4 ) + vec3f( 4.1, 1.7, 3.6 ) * ( 1.4 * cos( bend ) ) ) * ( 0.045 * ridge * cos( phase ) * fold );
	s.nT = soft_gradientNormal( c, g );
	let tweed = mix( vec3f( 0.235, 0.131, 0.061 ), vec3f( 0.65, 0.435, 0.223 ), sat( ( yarn.a - 0.23 ) * 1.65 ) );
	s.albedo = tweed * ( 1.0 + 0.12 * nap + 0.07 * wear - 0.045 * fold );
	s.rough = 0.90 + 0.10 * ( 0.48 - yarn.a ) - 0.09 * wear;
	s.ao = ( 0.70 + 0.30 * yarn.b ) * ( 1.0 - 0.08 * fold );
	return s;
}

fn soft_plastic( c: SurfCtx, white: bool ) -> Surf {
	var s = sxSurf();
	if ( white ) {
		// A fine mould tooling finish. Once the 0.3 mm grain is subpixel the broad panel is clean satin.
		let detail = soft_period( 0.00030, c.footprint );
		s.albedo = vec3f( 0.842, 0.853, 0.850 );
		s.rough = 0.47;
		if ( detail > 0.0 ) {
			let grain = sxTex( t_soft_leather, c, 0.045 );
			s.rough += 0.012 * ( grain.a - 0.5 ) * detail;
			s.nT = normalize( vec3f( -soft_slope( grain ) * ( 0.009 * detail ), 1.0 ) );
		}
		return s;
	}
	let mould = sxTex( t_soft_leather, c, 0.055 );
	let finish = sxTex( t_soft_finish, c, 0.12 );
	let handling = mx_noise_float3( c.hull * 9.0 + 7.0 ) * soft_fade( 0.046, c.footprint );
	let oil = finish.b * smoothstep( -0.24, 0.54, handling );
	let dust = finish.g * ( 0.14 + 0.86 * max( c.n.y, 0.0 ) );
	s.albedo = vec3f( 0.022, 0.023, 0.026 ) * ( 1.0 + 0.030 * ( finish.a - 0.5 ) ) + 0.008 * dust;
	// Oil chiefly broadens the reflected lobe, so its whorls show up under a moving, grazing highlight.
	s.rough = 0.215 + 0.055 * ( finish.a - 0.5 ) + 0.16 * oil + 0.030 * dust;
	s.nT = normalize( vec3f( -soft_slope( mould ) * 0.025, 1.0 ) );
	return s;
}

fn soft_chair( c: SurfCtx ) -> Surf {
	var s: Surf;
	s.metal = 0.0;
	s.ao = 1.0;
	let v = c.variant;
	let fp = c.footprint;
	var slope = vec2f( 0.0 );
	// a reclined part's normal and position in its own upright frame ( zero tilt: unchanged ), so the axis-aligned edge,
	// stitch and perforation logic below reads the tilted faces as flat faces
	let ln = soft_turn( c.n, c.tilt, -1.0 );
	let lp = soft_turn( c.p, c.tilt, -1.0 );
	if ( v > 5.5 ) {
		// ---- bead-blasted satin aluminium: fine isotropic satin, a faint machining direction, rubbed bright edges
		let L = sxTex( t_soft_leather, c, 0.05 );
		let e = soft_edge( ln );
		let rub = smoothstep( 0.05, 0.25, e.x );
		slope = soft_slope( L ) * 0.12 * ( 1.0 - rub );
		s.albedo = vec3f( 0.58, 0.59, 0.6 ) * ( 0.94 + 0.1 * L.a );
		s.metal = 1.0;
		s.rough = clamp( 0.38 + 0.08 * ( L.a - 0.5 ) - 0.12 * rub, 0.2, 0.6 );
		s.ao = mix( 0.85, 1.0, L.b );
	} else if ( v > 4.5 ) {
		// ---- moulded soft-touch composite shell: stipple grain ( the leather pebbles shrunk to 0.5 mm ), edges hand polished
		let L = sxTex( t_soft_leather, c, 0.075 );
		let e = soft_edge( ln );
		let rub = smoothstep( 0.06, 0.26, e.x ) * smoothstep( -0.2, 0.4, mx_noise_float3( c.p * 9.0 ) );
		slope = soft_slope( L ) * 0.32 * ( 1.0 - 0.6 * rub );
		s.albedo = vec3f( 0.11, 0.115, 0.12 ) * ( 0.9 + 0.2 * L.a ) * ( 1.0 + 0.25 * rub );
		s.rough = clamp( 0.62 + 0.1 * ( 1.0 - L.b ) - 0.2 * rub, 0.3, 0.9 );
		s.ao = mix( 0.7, 1.0, L.b );
	} else {
		// Keep the original bridge pad arithmetic, including its blend weights.
		let chair = step( 3.5, v );
		let L = sxTex( t_soft_leather, c, 0.24 );
		let grainVis = 1.0 - smoothstep( 0.003, 0.012, fp );
		let e = soft_edge( ln );
		let flat = 1.0 - smoothstep( 0.008, 0.03, e.x );
		// bevel: piping cord at the middle, a row of top stitching 20 degrees in from each face
		let pipe = smoothstep( 0.2, 0.26, e.x );
		let along = soft_axisCoord( lp, e.y );
		let dash = soft_line( abs( fract( along / 0.0042 ) - 0.5 ) * 0.0042, 0.0015, fp );
		let stitch = soft_line( abs( e.x - 0.062 ), 0.0045, fp * 14.0 ) * dash * soft_fade( 0.0009, fp );
		// the seating faces sag and crease where people sit and lean ( 2 .. 3 cm wrinkles ), the lounge more than the chair
		let sitFace = smoothstep( 0.7, 0.9, ln.y ) + smoothstep( 0.7, 0.9, abs( ln.z ) ) * 0.6;
		let wq = c.hull * vec3f( 26.0, 40.0, 26.0 );
		let w0 = mx_noise_float3( wq );
		let wr = vec2f( mx_noise_float3( wq + vec3f( 0.25, 0.0, 0.0 ) ) - w0, mx_noise_float3( wq + vec3f( 0.0, 0.0, 0.25 ) ) - w0 ) * 4.0;
		let wear = sat( ( 0.45 * pipe + 0.35 * sitFace * flat ) * ( 0.55 + 0.9 * ( mx_noise_float3( c.hull * 11.0 + 3.0 ) * 0.5 + 0.5 ) ) ) * mix( 1.0, 0.55, chair );
		slope = soft_slope( L ) * grainVis * ( 1.0 - 0.55 * wear ) * ( 1.0 - 0.5 * pipe ) + wr * sitFace * flat * mix( 0.035, 0.018, chair );
		// perforated inserts on the flat faces of the chair pads ( not the bolsters of the pilot chair ): 1.2 mm on a 5 mm staggered grid
		let pilotBolster = step( 0.29, abs( c.p.x ) ) * step( abs( c.p.z ), 1.0 ) * step( abs( c.p.x ), 0.6 );
		let insert = chair * flat * ( 1.0 - pilotBolster );
		let pitch = 0.005;
		// the grid lies on the part's own face ( its upright frame ), not the cabin's projection of it
		let la = abs( ln );
		let luv = select( select( lp.xy, lp.zy, la.x >= la.z ), lp.xz, la.y >= la.x && la.y >= la.z );
		let g = luv / pitch;
		let row = floor( g.y );
		let hc = vec2f( fract( g.x + 0.5 * ( row - 2.0 * floor( row * 0.5 ) ) ) - 0.5, fract( g.y ) - 0.5 ) * pitch;
		let hole0 = soft_line( length( hc ), 0.0006, fp );
		let cover = 3.14159 * 0.0006 * 0.0006 / ( pitch * pitch );
		let hole = mix( cover, hole0, soft_fade( 0.0012, fp ) ) * insert;
		slope += hc / pitch * 0.6 * hole0 * insert * soft_fade( 0.0012, fp );
		let lounge = vec3f( 0.225, 0.152, 0.112 ); // deep cognac, chroma held down to sit with the cool grey ship
		let dark = vec3f( 0.15, 0.15, 0.158 );
		let cushion = 0.5 + 0.5 * mx_noise_float3( c.hull * 1.3 + 11.0 );
		var alb = mix( lounge * mix( 0.93, 1.07, cushion ), dark, chair ) * ( 0.82 + 0.36 * L.a );
		// burnished wear: lighter, less saturated, smoother; the piping a shade darker and glossier
		alb = mix( alb, alb * vec3f( 1.3, 1.27, 1.24 ), wear * mix( 0.6, 0.35, chair ) );
		alb *= 1.0 - 0.08 * pipe;
		alb = mix( alb, mix( vec3f( 0.46, 0.36, 0.25 ), vec3f( 0.24, 0.24, 0.25 ), chair ), stitch * 0.6 );
		alb *= 1.0 - 0.92 * hole;
		s.albedo = alb;
		s.rough = clamp( mix( 0.5, 0.56, chair ) + 0.12 * ( 1.0 - L.b ) - 0.16 * wear - 0.08 * pipe + 0.2 * stitch + 0.3 * hole, 0.25, 0.95 );
		s.ao = mix( 0.55, 1.0, L.b ) * ( 1.0 - 0.6 * hole ) * ( 1.0 - 0.15 * stitch );
	}
	// footprint: once the micro relief is sub-pixel, its slopes average out in the mips; let them fade so nothing shimmers
	s.nT = normalize( vec3f( - slope, 1.0 ) );
	return s;
}

fn surf_soft( c: SurfCtx ) -> Surf {
	if ( c.variant < -0.5 || c.variant >= 13.5 ) { return sxSurf(); }
	let id = i32( c.variant + 0.5 );
	switch id {
		case 4, 5, 6: { return soft_chair( c ); }
		case 8: { return soft_wall( c ); }
		case 10: { return soft_rug( c ); }
		case 11: { return soft_boucle( c ); }
		case 12, 13: { return soft_plastic( c, id == 12 ); }
		default: {}
	}
	let face = soft_face( c );
	let sc = soft_uvCtx( c, face );
	switch id {
		case 0, 9: { return soft_seat( c, face, sc, id == 9 ); }
		case 1, 2: { return soft_bedding( c, face, sc, id == 1 ); }
		case 3: { return soft_veneer( c, face ); }
		case 7: { return soft_counter( c, face, sc ); }
		default: { return sxSurf(); }
	}
}
`;

export const soft = { kind: 'soft', maps, wgsl };
export default soft;
