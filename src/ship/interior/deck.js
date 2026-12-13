// Deck surfaces of the Asterline 07 ( kind 'deck' ): every walkable floor of the cabin and the cockpit dash floor.
//
// Contract ( src/ship/interior/surface.js ): this module exports { kind, maps, wgsl }. Core bakes `maps` once on the GPU,
// mipmaps them and binds them as t_deck_<label>; `wgsl` defines fn surf_deck( c: SurfCtx ) -> Surf, which runs in
// non-uniform control flow, so it samples only through sxTex / sxTexUV and filters analytic detail by c.footprint.
//
// Floor language, by room ( c.room: 0 bridge, 1 corridor, 2 lounge, 3 systems, 4 / 5 stores, 6 engineering, 7 aft ):
//   bridge, aft           graphite coated plate, polished, 1.0 x 0.75 m panels staggered by column. Walk lines ( the two
//                         aisles, the seat crossing, the door path ) are hazed by scuffs; the rest keeps its gloss.
//   corridor              painted plate, 0.8 x 1.0 m panels; two black grit anti-slip strips along the walk line; paint worn
//                         to bare steel along the centre.
//   systems, stores       the corridor plate without strips, more scuffed.
//   engineering           bare steel diamond ( checker ) plate, 1.0 x 1.0 m, grime packed between the lugs.
// The zones behind the bridge ( c.zone, surface.js ) override the room where they apply:
//   lounge ( 2 )          staggered graphite panels with satin enamel and a polished path along the front of the sofa
//   quarters ( 4 )        slate blue cut-pile carpet tiles, 0.5 m, laid quarter-turned so alternate tiles catch the light
//   head, galley ( 5, 6 ) small slate anti-slip porcelain tiles, 0.2 m, pale grout
//   mess ( 7 )            warm stone porcelain, 0.6 m, speckled and faintly veined, polished but hazed along the walk lines
//   engineering ( 8 )     a 2 m diamond plate walkway down the centre with yellow edge lines; open steel bar grating either side
//                         over a dark void with conduit glimpsed below
// Every plate: a 3 mm gap with a 2 mm chamfer, countersunk 8 mm screws inset 22 mm along every edge ( Phillips, hex and
// Torx mixed, a few missing or turned ), access panels with a denser screw ring and a finger-lift slot, pitting and fine
// scratches, grime in the seams, dirt toward walls and corners.
//
// Maps ( all repeating, metres per repeat in `metres` ):
//   plate  1024^2 over 0.5 m   rg: micro height slope ( pitting, orange peel ), b: scratches, a: pit depth
//   grime  1024^2 over 4.0 m   r: dirt blotches, g: tone, b: polish smear, a: scuff streaks along +v
//   tread   512^2 over 0.12 m  rg: diamond plate lug slope, b: lug height
//   grit    512^2 over 0.1 m   rg: abrasive grit slope, b: grit height
//   pile    512^2 over 0.24 m  rg: tuft slope, b: twisted yarn colours, a: lay of the pile
//   stone  1024^2 over 1.2 m   rg: cleft relief, b: cut-stone face, a: mineral inclusions
//   traffic 768^2 over 28 m    hull-space traffic along/across the ship, pivot wear, skirting dust
// Slopes are stored as 0.5 + slope * DECK_G. Total 23 MiB with mips.

import { CABIN_ROOMS } from '../../cockpit/layout.js';
import { DOORS } from '../ShipDoors.js';

export const DECK_G = 0.25;
// The room rectangles are in hull coordinates. Insets measure from the kick plates' faces.
const inset = ( k, dx, dz ) => { const r = CABIN_ROOMS[ k ]; return `vec4f( ${ [ r[ 0 ] + dx, r[ 1 ] + dz, r[ 2 ] - dx, r[ 3 ] - dz ].map( ( v ) => v.toFixed( 3 ) ).join( ', ' ) } )`; };
const rect = ( k ) => inset( k, 0, 0 );

const g = DECK_G.toFixed( 3 );

// periodic value noise and cells on an integer lattice ( `per` cells across the tile ), shared by the bakes
const NOISE = /* wgsl */`
fn deck_lat( c: vec2i, per: vec2i, seed: u32 ) -> f32 {
	let w = vec2u( u32( ( ( c.x % per.x ) + per.x ) % per.x ), u32( ( ( c.y % per.y ) + per.y ) % per.y ) );
	return hashU( w.x * 7919u + seed * 131u + 13u, w.y * 104729u + seed + 7u );
}
fn deck_pn( p: vec2f, per: vec2i, seed: u32 ) -> f32 {
	let q = p * vec2f( per );
	let i = vec2i( floor( q ) );
	let u = fract( q );
	let s = u * u * ( 3.0 - 2.0 * u );
	return mix( mix( deck_lat( i, per, seed ), deck_lat( i + vec2i( 1, 0 ), per, seed ), s.x ),
		mix( deck_lat( i + vec2i( 0, 1 ), per, seed ), deck_lat( i + vec2i( 1, 1 ), per, seed ), s.x ), s.y ) * 2.0 - 1.0;
}
fn deck_fbm( p: vec2f, base: i32, seed: u32 ) -> f32 {
	return deck_pn( p, vec2i( base ), seed ) * 0.5 + deck_pn( p, vec2i( base * 2 ), seed + 1u ) * 0.27
		+ deck_pn( p, vec2i( base * 4 ), seed + 2u ) * 0.14 + deck_pn( p, vec2i( base * 8 ), seed + 3u ) * 0.09;
}
fn deck_h( c: vec2i, per: i32, seed: u32 ) -> f32 { return deck_lat( c, vec2i( per ), seed ); }
`;

// slope of a height function h( uv ) in metres per metre, by central differences one texel apart
const slope = ( fn, w ) => /* wgsl */`
	let e = ${ ( 1 / w ).toFixed( 8 ) };
	let sx = ( ${ fn }( uv + vec2f( e, 0.0 ) ) - ${ fn }( uv - vec2f( e, 0.0 ) ) ) / ( 2.0 * e * m );
	let sy = ( ${ fn }( uv + vec2f( 0.0, e ) ) - ${ fn }( uv - vec2f( 0.0, e ) ) ) / ( 2.0 * e * m );
	let grad = clamp( vec2f( 0.5 ) + vec2f( sx, sy ) * ${ g }, vec2f( 0.0 ), vec2f( 1.0 ) );
`;

// ---- plate: pits ( 6.25 mm cells, about a third hold a 0.25 .. 0.9 mm pit ), shallow orange peel, fine scratches
const PLATE = /* wgsl */`
${ NOISE }
const DECK_PIT_PER: i32 = 80;
fn deck_pit( uv: vec2f ) -> f32 {
	let q = uv * f32( DECK_PIT_PER );
	let i = vec2i( floor( q ) );
	var depth = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let on = deck_h( c, DECK_PIT_PER, 3u );
			if ( on > 0.36 ) { continue; }
			let o = vec2f( deck_h( c, DECK_PIT_PER, 4u ), deck_h( c, DECK_PIT_PER, 5u ) );
			// radius in cells ( one cell is 6.25 mm ): 0.25 .. 0.9 mm, the small ones far more common
			let rr = deck_h( c, DECK_PIT_PER, 6u );
			let r = ( 0.04 + 0.1 * rr * rr ) ;
			let d = length( q - ( vec2f( c ) + o ) ) / r;
			depth = max( depth, sat( 1.0 - d * d ) * ( 0.5 + 0.5 * rr ) );
		}
	}
	return depth;
}
fn deck_plateH( uv: vec2f ) -> f32 {
	// metres: pits up to 0.12 mm deep, orange peel 0.015 mm at 4 mm
	return - 0.00012 * deck_pit( uv ) + 0.000015 * deck_pn( uv, vec2i( 125 ), 9u ) + 0.000008 * deck_pn( uv, vec2i( 250 ), 10u );
}
// scratches: one short straight segment per 25 mm cell ( up to 45 mm long, any angle ), 0.3 .. 0.6 mm wide
fn deck_scratch( uv: vec2f ) -> f32 {
	let per = 20;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	var s = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			if ( deck_h( c, per, 21u ) > 0.55 ) { continue; }
			let a = deck_h( c, per, 22u ) * 3.14159265;
			let dir = vec2f( cos( a ), sin( a ) );
			let len = 0.3 + 0.6 * deck_h( c, per, 23u );
			let ctr = vec2f( c ) + vec2f( deck_h( c, per, 24u ), deck_h( c, per, 25u ) );
			let rel = q - ctr;
			let t = clamp( dot( rel, dir ), - len, len );
			let d = length( rel - dir * t ) * 25.0; // mm
			let w = 0.15 + 0.15 * deck_h( c, per, 26u );
			let taper = 1.0 - abs( t ) / len;
			s = max( s, ( 1.0 - smoothstep( w * 0.5, w + 0.5, d ) ) * ( 0.35 + 0.65 * deck_h( c, per, 27u ) ) * sqrt( taper ) );
		}
	}
	return s;
}
fn bake_deck_plate( uv: vec2f, m: f32 ) -> vec4f {
${ slope( 'deck_plateH', 1024 ) }
	return vec4f( grad, deck_scratch( uv ), deck_pit( uv ) );
}
`;

// ---- grime: large soft fields over 4 m
const GRIME = /* wgsl */`
${ NOISE }
fn bake_deck_grime( uv: vec2f, m: f32 ) -> vec4f {
	// soft fields, never clipped: wear and dirt fade in and out without island edges
	let dirt = sat( deck_fbm( uv, 4, 31u ) * 0.8 + 0.12 * deck_fbm( uv, 32, 32u ) + 0.5 );
	let tone = sat( deck_fbm( uv + 0.31, 2, 33u ) * 0.9 + 0.5 );
	let smear = sat( deck_fbm( uv, 8, 34u ) * 1.4 + 0.5 );
	// scuffs: rubber heel marks, short and elongated along +v ( 2 cm across, 15 cm along ), sparse
	let sc1 = deck_pn( uv, vec2i( 200, 26 ), 35u );
	let sc2 = deck_pn( uv, vec2i( 320, 40 ), 36u );
	let gate = smoothstep( 0.1, 0.5, deck_pn( uv, vec2i( 24, 6 ), 37u ) );
	let scuff = sat( smoothstep( 0.42, 0.78, sc1 ) * 0.7 + smoothstep( 0.5, 0.85, sc2 ) * 0.6 ) * gate;
	return vec4f( dirt, tone, smear, scuff );
}
`;

// ---- tread: diamond ( checker ) plate, 30 mm cells, alternating lugs 26 x 6 mm, 1.3 mm high, rounded
const TREAD = /* wgsl */`
${ NOISE }
fn deck_lugH( uv: vec2f ) -> f32 {
	let q = uv * 4.0; // 0.12 m tile, 4 cells of 30 mm
	let i = floor( q );
	let f = ( fract( q ) - 0.5 ) * 30.0; // mm
	let flip = ( i32( i.x ) + i32( i.y ) ) & 1;
	let a = select( vec2f( 0.7071, 0.7071 ), vec2f( 0.7071, -0.7071 ), flip == 1 );
	let s = dot( f, a );
	let t = dot( f, vec2f( - a.y, a.x ) );
	let d = length( vec2f( max( abs( s ) - 10.0, 0.0 ), t ) ); // capsule, 3 mm radius
	let x = sat( 1.0 - d / 3.2 );
	return 0.0013 * sqrt( x * ( 2.0 - x ) ) * smoothstep( 0.0, 0.25, x );
}
fn bake_deck_tread( uv: vec2f, m: f32 ) -> vec4f {
${ slope( 'deck_lugH', 512 ) }
	return vec4f( grad, deck_lugH( uv ) / 0.0013, 1.0 );
}
`;

// ---- grit: anti-slip tape, 2 mm cells holding a 0.4 .. 0.8 mm grain, 0.25 mm proud
const GRIT = /* wgsl */`
${ NOISE }
fn deck_gritH( uv: vec2f ) -> f32 {
	let per = 50;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	var h = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let o = vec2f( deck_h( c, per, 41u ), deck_h( c, per, 42u ) );
			let r = 0.2 + 0.2 * deck_h( c, per, 43u );
			let d = length( q - vec2f( c ) - o ) / r;
			h = max( h, sat( 1.0 - d * d ) * ( 0.6 + 0.4 * deck_h( c, per, 44u ) ) );
		}
	}
	return 0.00025 * h;
}
fn bake_deck_grit( uv: vec2f, m: f32 ) -> vec4f {
${ slope( 'deck_gritH', 512 ) }
	return vec4f( grad, deck_gritH( uv ) / 0.00025, 1.0 );
}
`;

// Four sub-texel samples integrate the face colour and give the mean slope over the actual bake texel.
// The same functions therefore bake the 512/1024 maps and their half-size phone versions.
const reliefBake = ( name ) => /* wgsl */`
fn bake_deck_${ name }( uv: vec2f, m: f32 ) -> vec4f {
	let d = 0.25 * fwidth( uv );
	let a = deck_${ name }Point( uv - d );
	let b = deck_${ name }Point( uv + vec2f( d.x, -d.y ) );
	let c = deck_${ name }Point( uv + vec2f( -d.x, d.y ) );
	let e = deck_${ name }Point( uv + d );
	let grad = vec2f( ( b.x - a.x ) + ( e.x - c.x ), ( c.x - a.x ) + ( e.x - b.x ) ) / ( 4.0 * d * m );
	return vec4f( 0.5 + grad * ${ g }, ( a.yz + b.yz + c.yz + e.yz ) * 0.25 );
}
`;

// Cut ends cluster in staggered rows on a 3 mm gauge. The rows meander and disappear where the pile leans over.
const PILE = /* wgsl */`
${ NOISE }
fn deck_pilePoint( uv: vec2f ) -> vec3f {
	let lay = deck_pn( uv, vec2i( 18, 5 ), 61u );
	let u = uv + vec2f( 0.009 * deck_pn( uv, vec2i( 9, 14 ), 62u ) + 0.002 * lay, 0.0 );
	let row = 0.5 + 0.5 * cos( 6.2831853 * ( u.x * 80.0 + 0.13 * deck_pn( u, vec2i( 60, 46 ), 63u ) ) );
	let tuft = deck_pn( u, vec2i( 106, 75 ), 64u );
	let tips = deck_pn( u, vec2i( 174, 103 ), 65u );
	let bundle = deck_pn( u, vec2i( 47, 20 ), 66u );
	let cut = row * ( 0.6 + 0.4 * tuft );
	let height = 0.00036 * cut + 0.00032 * tuft + 0.00013 * tips + 0.00048 * lay;
	let yarn = 0.43 + 0.20 * tuft + 0.20 * tips + 0.14 * bundle + 0.12 * cut + 0.10 * lay;
	return vec3f( height, sat( yarn ), 0.5 + 0.5 * lay );
}
${ reliefBake( 'pile' ) }
`;

// A cut across warped beds of silicate and calcite. The pale seam pinches out and branches. The dark flakes
// and chalk grains are millimetres across. Only the anti-slip glaze reproduces the cleft's full relief.
const STONE = /* wgsl */`
${ NOISE }
fn deck_stonePoint( uv: vec2f ) -> vec3f {
	let warp = deck_fbm( uv, 3, 71u );
	let q = uv + vec2f( 0.12 * warp, 0.065 * deck_pn( uv, vec2i( 4 ), 76u ) );
	let bed = deck_pn( q, vec2i( 8, 29 ), 77u );
	let split = deck_pn( q, vec2i( 3, 9 ), 78u );
	let parting = q.x + 2.0 * q.y + 0.30 * split + 0.054 * bed;
	let band = abs( fract( parting + 0.5 ) - 0.5 );
	let branch = abs( fract( parting + 0.08 * split + 0.48 ) - 0.5 );
	let vein = ( 1.0 - smoothstep( 0.002, 0.017, band ) ) * ( 0.18 + 0.82 * smoothstep( -0.55, 0.45, bed + warp ) );
	let thread = ( 1.0 - smoothstep( 0.001, 0.008, branch ) ) * smoothstep( -0.24, 0.48, split );
	let cut = vec2f( uv.x + uv.y, uv.y - uv.x );
	let grit = deck_pn( uv, vec2i( 385, 350 ), 79u );
	let sand = deck_pn( cut, vec2i( 238, 324 ), 80u );
	let chips = smoothstep( 0.49, 0.81, grit + 0.21 * sand ) - 0.88 * smoothstep( 0.52, 0.83, -sand - 0.19 * grit );
	let ledge = smoothstep( -0.10, 0.17, bed + warp );
	let height = 0.00057 * ledge + 0.00046 * bed + 0.00019 * grit + 0.00017 * chips;
	let face = 0.50 + 0.19 * warp + 0.065 * bed + 0.027 * ( ledge - 0.5 ) + 0.34 * vein + 0.15 * thread - 0.041 * ( 1.0 - smoothstep( 0.012, 0.045, band ) );
	return vec3f( height, sat( face ), sat( 0.5 + 0.43 * chips + 0.08 * grit ) );
}
${ reliefBake( 'stone' ) }
`;

// Walk widths and pivots in hull metres. The quarters path stops in the open circulation space.
// Each segment contributes to the fore/aft and athwartship wear in proportion to its direction.
const routes = [
	// The spine and its doorways: the lounge's, straight across the lounge to the quarters door, the systems room's, and the
	// head's and galley's pair.
	[ 0, 5.2, 0, 18.1, 0.88 ], [ 0, 13.0, -4.65, 13.0, 0.74 ], [ 0, 10.1, 1.9, 10.1, 0.78 ], [ -3.49, 15.7, 2.62, 15.7, 0.66 ],
	// The lounge aisle runs forward from that crossing along the seats, between them and the film screen.
	[ -2.8, 13.0, -2.78, 8.6, 0.73 ],
	[ -4.65, 13.0, -6.1, 12.45, 0.65 ], [ -6.1, 12.45, -7.38, 9.2, 0.87 ],
	// The vanity, galley vestibule and open arch to the mess.
	[ -3.48, 14.68, -3.48, 16.52, 0.64 ], [ 2.62, 15.7, 3.30, 14.75, 0.76 ], [ 3.30, 14.75, 4.63, 13.17, 0.70 ],
	// The serving counter and the aisle between the seats.
	[ 4.63, 13.17, 6.26, 12.05, 0.77 ], [ 6.26, 12.05, 7.72, 10.70, 0.78 ],
	[ 7.72, 10.70, 7.64, 7.03, 0.89 ], [ 5.04, 11.40, 7.05, 11.40, 0.65 ],
];
const wg = n => n.toFixed( 3 );
const TRAFFIC = /* wgsl */`
${ NOISE }
fn deck_route( p: vec2f, a: vec2f, b: vec2f, width: f32 ) -> vec2f {
	let v = b - a;
	let rel = p - a - v * sat( dot( p - a, v ) / dot( v, v ) );
	return abs( normalize( v ).yx ) * ( 1.0 - smoothstep( 0.0, width, length( rel ) ) );
}
fn bake_deck_traffic( uv: vec2f, m: f32 ) -> vec4f {
	let h = ( uv - 0.5 ) * m + vec2f( 0.0, 12.0 );
	let p = h + 0.14 * vec2f( deck_pn( uv, vec2i( 36 ), 83u ), deck_pn( uv, vec2i( 27 ), 84u ) );
	var paths = vec2f( 0.0 );
${ routes.map( ( [ x, z, u, v, width ] ) => `	paths = max( paths, deck_route( p, vec2f( ${ wg( x ) }, ${ wg( z ) } ), vec2f( ${ wg( u ) }, ${ wg( v ) } ), ${ wg( width ) } ) );` ).join( '\n' ) }
	// Cleaning misses the kick plates and the two faces of a corner, but passes through the door openings.
	var box = ${ rect( 'corridor' ) };
	if ( h.x < -1.5 ) { box = select( ${ rect( 'crew' ) }, ${ rect( 'portStore' ) }, h.y >= ${ wg( CABIN_ROOMS.crew[ 3 ] ) } ); }
	if ( h.x > 1.5 ) { box = select( ${ rect( 'systems' ) }, ${ rect( 'stbdStore' ) }, h.y >= ${ wg( CABIN_ROOMS.systems[ 3 ] ) } ); }
	var edge = min( h - box.xy, box.zw - h ) - 0.06;
	if ( abs( h.x ) > 4.6 ) {
		// The outboard rooms have two straight bulkheads and the faceted hull. Keep the nearest two for corner dirt.
		edge = vec2f( abs( h.x ) - 4.6, h.y - 5.8 ) - 0.06;
		let r = h - vec2f( 0.0, 3.8 );
		let sector = atan2( r.y, r.x ) / 0.19634954;
		let rim = 12.45 * 0.995185 - length( r ) * cos( ( sector - round( sector ) ) * 0.19634954 );
		let first = min( edge.x, edge.y );
		edge = vec2f( min( first, rim ), min( max( edge.x, edge.y ), max( first, rim ) ) );
	}
	var opening = 0.0;
${ [ ...DOORS, { x: 4.6, z: 13.185, width: 1.27, axis: 'x' } ].map( d => {
	const u = d.axis === 'x' ? 'x' : 'y', v = d.axis === 'x' ? 'y' : 'x';
	return `	{ let d = abs( h - vec2f( ${ wg( d.x ) }, ${ wg( d.z ) } ) ); opening = max( opening, ( 1.0 - smoothstep( 0.08, 0.62, d.${ u } ) ) * ( 1.0 - smoothstep( ${ wg( d.width * 0.5 - 0.16 ) }, ${ wg( d.width * 0.5 ) }, d.${ v } ) ) ); }`;
} ).join( '\n' ) }
	let dirt = clamp( 0.75 + 0.3 * deck_fbm( uv, 58, 85u ), 0.0, 1.0 );
	let coves = exp( -max( edge, vec2f( 0.0 ) ) / vec2f( 0.105 ) );
	let dust = ( 0.65 * max( coves.x, coves.y ) + 0.35 * min( coves.x, coves.y ) ) * dirt * ( 1.0 - opening );
	let pivot = max( opening, max( deck_route( p, vec2f( -3.49, 15.24 ), vec2f( -3.49, 16.1 ), 0.5 ).x,
		deck_route( p, vec2f( 5.15, 11.32 ), vec2f( 6.97, 11.32 ), 0.52 ).y ) );
	let border = min( uv, 1.0 - uv );
	return vec4f( paths, pivot, dust ) * smoothstep( 0.0, 0.035, min( border.x, border.y ) );
}
`;

export const DECK_MAPS = [
	{ label: 'plate', width: 1024, height: 1024, metres: 0.5, wgsl: PLATE },
	{ label: 'grime', width: 1024, height: 1024, metres: 4.0, wgsl: GRIME },
	{ label: 'tread', width: 512, height: 512, metres: 0.12, wgsl: TREAD },
	{ label: 'grit', width: 512, height: 512, metres: 0.1, wgsl: GRIT },
	{ label: 'pile', width: 512, height: 512, metres: 0.24, wgsl: PILE },
	{ label: 'stone', width: 1024, height: 1024, metres: 1.2, wgsl: STONE },
	{ label: 'traffic', width: 768, height: 768, metres: 28.0, wgsl: TRAFFIC },
];

// ---- the surface function
const SURF = /* wgsl */`
const DECK_G: f32 = ${ g };
fn deck_slope( t: vec4f ) -> vec2f { return ( t.xy - vec2f( 0.5 ) ) / DECK_G; }
fn deck_hash( p: vec2f ) -> f32 { return fract( sin( dot( p, vec2f( 127.1, 311.7 ) ) ) * 43758.5453 ); }
fn deck_segD( p: vec2f, a: vec2f, b: vec2f ) -> f32 {
	let e = b - a;
	return length( p - a - e * clamp( dot( p - a, e ) / dot( e, e ), 0.0, 1.0 ) );
}
// distance to the nearest walk line ( hull x, z ): the bridge aisles, the seat crossing, the centre line aft, the room doors
fn deck_walkD( h: vec2f ) -> f32 {
	var d = deck_segD( h, vec2f( -1.12, -6.4 ), vec2f( -1.12, 5.6 ) );
	d = min( d, deck_segD( h, vec2f( 1.12, -6.4 ), vec2f( 1.12, 5.6 ) ) );
	d = min( d, deck_segD( h, vec2f( -1.3, -3.2 ), vec2f( -1.12, -1.0 ) ) );
	d = min( d, deck_segD( h, vec2f( -1.12, 2.0 ), vec2f( 1.12, 2.0 ) ) );
	d = min( d, deck_segD( h, vec2f( 0.0, 2.0 ), vec2f( 0.0, 22.6 ) ) );
	d = min( d, deck_segD( h, vec2f( -2.6, 13.0 ), vec2f( 0.0, 13.0 ) ) );
	d = min( d, deck_segD( h, vec2f( 0.0, 10.1 ), vec2f( 2.6, 10.1 ) ) );
	d = min( d, deck_segD( h, vec2f( -1.8, 19.2 ), vec2f( 1.8, 19.2 ) ) );
	d = min( d, deck_segD( h, vec2f( -2.2, 22.4 ), vec2f( 2.2, 22.4 ) ) );
	return d;
}
// distance to the nearest wall of the room ( hull x, z ) and a corner factor ( both walls near )
fn deck_wallD( h: vec2f, room: i32 ) -> vec2f {
	var box = vec4f( -4.5, 17.6, 4.5, 21.1 );
	switch room {
		case 0: {
			let disc = 12.45 * 0.945 - length( h - vec2f( 0.0, 3.8 ) );
			let bulk = 5.45 - h.y;
			return vec2f( min( disc, bulk ), max( disc, bulk ) );
		}
		case 1: { box = vec4f( -1.2, 5.8, 1.2, 23.1 ); }
		case 2: { box = ${ inset( 'crew', 0.32, 0.31 ) }; }
		case 3: { box = ${ inset( 'systems', 0.32, 0.31 ) }; }
		case 4: { box = ${ inset( 'portStore', 0.32, 0.31 ) }; }
		case 5: { box = ${ inset( 'stbdStore', 0.32, 0.31 ) }; }
		// engineering: the whole aft spine since the aft common room joined it ( CABIN_ROOMS x +-7.5, z 17.6 .. 23.4 )
		case 6, 7: { box = vec4f( -7.25, 17.9, 7.25, 23.1 ); }
		default: { return vec2f( 9.0 ); }
	}
	let dx = min( h.x - box.x, box.z - h.x );
	let dz = min( h.y - box.y, box.w - h.y );
	return vec2f( min( dx, dz ), max( dx, dz ) );
}

struct deck_Pan { id: vec2f, l: vec2f, hs: vec2f }
// plates of size ( x, z ) laid from origin; every other column slides by stagger * size.z
fn deck_panel( q: vec2f, size: vec2f, origin: vec2f, stagger: f32 ) -> deck_Pan {
	var o: deck_Pan;
	let col = floor( ( q.x - origin.x ) / size.x );
	let off = stagger * size.y * ( col - 2.0 * floor( col * 0.5 ) );
	let row = floor( ( q.y - origin.y - off ) / size.y );
	let ctr = origin + vec2f( col + 0.5, row + 0.5 ) * size + vec2f( 0.0, off );
	o.id = vec2f( col, row );
	o.l = q - ctr;
	o.hs = size * 0.5;
	return o;
}

struct deck_Fx { h: vec2f, alb: f32, dark: f32, metal: f32, rough: f32, ao: f32, cov: f32 }

// one countersunk screw at local s ( metres from its centre ), 8 mm head. kind: 0 Phillips, 1 hex, 2 Torx;
// state: 0 seated, 1 turned proud, 2 missing ( only the countersunk hole )
fn deck_screw( s: vec2f, seed: f32, fp: f32 ) -> deck_Fx {
	var f: deck_Fx;
	f.h = vec2f( 0.0 ); f.alb = 0.0; f.dark = 0.0; f.metal = 0.0; f.rough = 0.0; f.ao = 1.0; f.cov = 0.0;
	let r = length( s );
	let R = 0.004;
	let aa = max( fp * 0.75, 0.00015 );
	let st = select( select( 0.0, 1.0, seed < 0.09 ), 2.0, seed < 0.025 );
	let k = fract( seed * 7.13 );
	let ang = fract( seed * 31.7 ) * 6.2831853;
	let cs = vec2f( cos( ang ), sin( ang ) );
	let lr = vec2f( dot( s, cs ), dot( s, vec2f( - cs.y, cs.x ) ) );
	let head = 1.0 - smoothstep( R - aa, R + aa, r );
	// the ring gap round the head and the chamfer of the countersink ( 0.4 mm )
	let ring = ( 1.0 - smoothstep( 0.0002, 0.0002 + aa, abs( r - R - 0.0002 ) ) ) * min( 1.0, 0.0006 / max( fp, 1e-5 ) );
	let detail = 1.0 - smoothstep( 0.0006, 0.0025, fp );
	f.cov = 1.0 - smoothstep( R + 0.0004 - aa, R + 0.0004 + aa, r );
	let dir = s / max( r, 1e-6 );
	if ( st > 1.5 ) {
		// missing: a bright cone sloping into a dark threaded hole of 2.5 mm radius
		let hole = 1.0 - smoothstep( 0.0025 - aa, 0.0025 + aa, r );
		let cone = f.cov * ( 1.0 - hole );
		f.h = dir * 0.6 * cone * detail;
		f.alb = 0.22; f.metal = 0.85 * cone; f.rough = 0.4;
		f.dark = hole * 0.92;
		f.ao = 1.0 - 0.85 * hole - 0.25 * cone;
		return f;
	}
	// recess: Phillips cross 4.4 x 0.9 mm, hex of 1.5 mm apothem, Torx six lobes
	var rec = 0.0;
	if ( k < 0.4 ) {
		let a = abs( lr );
		let arm = max( 1.0 - smoothstep( 0.00045 - aa, 0.00045 + aa, min( a.x, a.y ) ) - smoothstep( 0.0022 - aa, 0.0022 + aa, max( a.x, a.y ) ), 0.0 );
		rec = max( arm, 1.0 - smoothstep( 0.0008 - aa, 0.0008 + aa, r ) );
	} else if ( k < 0.75 ) {
		let a = abs( lr );
		let hx = max( a.x * 0.8660254 + a.y * 0.5, a.y );
		rec = 1.0 - smoothstep( 0.0015 - aa, 0.0015 + aa, hx );
	} else {
		let th = atan2( lr.y, lr.x );
		rec = 1.0 - smoothstep( 0.0016 - aa, 0.0016 + aa, r * ( 1.0 + 0.2 * cos( 6.0 * th ) ) );
	}
	rec *= head * detail;
	// a slight crown on the head; a turned screw stands proud and tilts, its ring catching light on one side
	var hgrad = - dir * 0.08 * head * sat( r / R );
	if ( st > 0.5 ) { hgrad += cs * 0.12 * head; }
	hgrad += - dir * 0.9 * ring * select( 0.4, 1.0, st > 0.5 );
	f.h = hgrad * detail;
	// head finish: zinc-plated steel, the edge of the recess bright, the slot packed with dirt
	f.alb = 0.34 + 0.06 * k;
	f.metal = 0.6 * head;
	f.rough = 0.4 + 0.12 * k;
	f.dark = max( rec * 0.7, ring * 0.5 * select( 1.0, 0.6, st > 0.5 ) );
	f.ao = 1.0 - 0.7 * rec - 0.45 * ring;
	return f;
}

// the nearest screw of a plate: rows inset by inset along every edge at about pitch
fn deck_nearScrew( l: vec2f, hs: vec2f, inset: f32, pitch: f32 ) -> vec2f {
	let e = hs - vec2f( inset );
	let nx = max( 1.0, round( 2.0 * e.x / pitch ) );
	let nz = max( 1.0, round( 2.0 * e.y / pitch ) );
	let sx = 2.0 * e.x / nx;
	let sz = 2.0 * e.y / nz;
	// on the x edges ( x = +- e.x ), stepping along z
	let a = vec2f( sign( l.x ) * e.x, clamp( round( ( l.y + e.y ) / sz ), 0.0, nz ) * sz - e.y );
	// on the z edges, stepping along x
	let b = vec2f( clamp( round( ( l.x + e.x ) / sx ), 0.0, nx ) * sx - e.x, sign( l.y ) * e.y );
	return select( b, a, length( l - a ) < length( l - b ) );
}

// A quarter turn rotates the sampling footprint as well as the pattern. Rotate the slopes back before shading.
fn deck_turn( v: vec2f, turn: bool ) -> vec2f { return select( v, vec2f( v.y, -v.x ), turn ); }
fn deck_footprint( c: SurfCtx, turn: bool ) -> SurfCtx {
	var rotated = c;
	rotated.duvdx = deck_turn( c.duvdx, turn );
	rotated.duvdy = deck_turn( c.duvdy, turn );
	return rotated;
}
fn deck_traffic( h: vec2f, c: SurfCtx ) -> vec4f {
	return sxTexUV( t_deck_traffic, h + vec2f( 14.0, 2.0 ), c, 28.0 );
}
// The intersection of a pixel interval and a strip, independently across x and z. A narrow joint retains its
// area as one axis recedes at grazing angles. Opposite sides of a rolled edge cancel inside the same pixel.
fn deck_coverage( d: vec2f, w: f32, pixel: vec2f ) -> vec2f {
	let halfPixel = 0.5 * pixel;
	return max( vec2f( 0.0 ), min( d + halfPixel, vec2f( w ) ) - max( d - halfPixel, vec2f( -w ) ) ) / pixel;
}
struct deck_Joint { core: f32, slope: vec2f }
fn deck_joint( d: vec2f, pixel: vec2f, pitch: vec2f, halfGap: f32, lip: f32 ) -> deck_Joint {
	let unresolved = smoothstep( 0.4 * pitch, pitch, pixel );
	let band = mix( deck_coverage( d, halfGap, pixel ), 2.0 * halfGap / pitch, unresolved );
	let offset = halfGap + 0.5 * lip;
	let shoulders = deck_coverage( d - offset, 0.5 * lip, pixel ) - deck_coverage( d + offset, 0.5 * lip, pixel );
	var j: deck_Joint;
	j.core = band.x + band.y - band.x * band.y;
	j.slope = shoulders * ( 1.0 - unresolved ) * ( 1.0 - band.yx );
	return j;
}
// A heel turning or dragging through a busy patch leaves a tapered, slightly bowed edge. Keep its narrow
// width in the pixel integral so marks fade to their average coverage while walking away.
fn deck_rub( h: vec2f, c: SurfCtx, wear: vec4f, scuffZ: f32, crossOffset: vec2f ) -> f32 {
	let traffic = max( wear.x, wear.y );
	if ( max( traffic, wear.z ) == 0.0 ) { return 0.0; }
	var dragged = scuffZ * wear.x;
	if ( wear.y > 0.0 ) {
		let cross = sxTexUV( t_deck_grime, deck_turn( h, true ) + crossOffset, deck_footprint( c, true ), 4.0 );
		dragged = max( dragged, cross.w * wear.y );
	}
	let visibility = 1.0 - smoothstep( 0.012, 0.09, c.footprint );
	if ( visibility == 0.0 ) { return 0.65 * dragged; }
	let cell = h / 0.46;
	let seed = hash22( floor( cell ) + vec2f( 17.0, 36.0 ) );
	let rel = ( fract( cell ) - 0.5 ) * 0.46 - ( seed - 0.5 ) * 0.20;
	let dir = normalize( vec2f( 0.12 + wear.y + ( seed.x - 0.5 ) * ( 1.0 + wear.z ), 0.43 + wear.x ) );
	let side = vec2f( -dir.y, dir.x );
	let t = dot( rel, dir ) / ( 0.042 + 0.055 * seed.y );
	let d = dot( rel, side ) - 0.015 * ( seed.y - 0.4 ) * t * t;
	let px = max( 0.0004, abs( dot( c.duvdx, side ) ) + abs( dot( c.duvdy, side ) ) );
	let w = 0.0015 + 0.003 * seed.x;
	let line = max( 0.0, min( d + 0.5 * px, w ) - max( d - 0.5 * px, -w ) ) / px;
	let heel = line * ( 1.0 - smoothstep( 0.22, 1.0, abs( t ) ) ) * smoothstep( 0.43, 0.8, seed.y );
	return sat( 0.65 * dragged + heel * ( 0.28 * traffic + 0.78 * wear.z ) * visibility );
}

// The living spaces wear separate tile cuts. Only the installation, wear and cleaning follow the hull.
fn deck_habitat( c: SurfCtx, zone: i32 ) -> Surf {
	let h = c.hull.xz;
	let carpet = zone == 4;
	let mess = zone == 7;
	let pitch = select( select( 0.2, 0.6, mess ), 0.5, carpet );
	let k = floor( h / pitch );
	let seed = hash22( k + vec2f( 13.0 * f32( zone ), -31.0 ) );
	let turn = ( i32( k.x + k.y ) & 1 ) == 1;
	var axis = select( vec2f( 1.0, 0.0 ), vec2f( 0.0, 1.0 ), turn );
	if ( ! carpet ) { let a = 6.2831853 * seed.x; axis = vec2f( cos( a ), sin( a ) ); }
	let toHull = mat2x2f( axis, vec2f( -axis.y, axis.x ) );
	let toTile = transpose( toHull );
	var local = c;
	local.duvdx = toTile * c.duvdx;
	local.duvdy = toTile * c.duvdy;
	let q = toTile * h + seed * vec2f( 7.31, 11.93 );
	let pixel = max( abs( c.duvdx ) + abs( c.duvdy ), vec2f( 0.0001 ) );
	let edge = ( fract( h / pitch + 0.5 ) - 0.5 ) * pitch;
	let tileVis = 1.0 - smoothstep( 0.22 * pitch, 0.9 * pitch, max( pixel.x, pixel.y ) );
	let lot = ( seed.y - 0.5 ) * tileVis;
	let wear = deck_traffic( h, c );
	let traffic = sat( max( wear.x, wear.y ) + 0.32 * min( wear.x, wear.y ) );
	let soil = sxTexUV( t_deck_grime, h + vec2f( 1.19, -0.57 ), c, 4.0 );
	let dust = wear.w * ( 0.58 + 0.72 * soil.x );
	var o = sxSurf();
	var grad: vec2f;
	if ( carpet ) {
		let yarn = sxTexUV( t_deck_pile, q, local, 0.24 );
		let j = deck_joint( edge, pixel, vec2f( pitch ), 0.00043, 0.0023 );
		let pressed = traffic * ( 0.50 + 0.40 * soil.z ) + 0.10 * wear.z;
		let yarnTint = mix( vec3f( 0.032, 0.049, 0.076 ), vec3f( 0.145, 0.197, 0.261 ), yarn.b );
		o.albedo = yarnTint * ( 0.89 + 0.15 * soil.y + 0.15 * lot + select( -0.034, 0.034, turn ) * tileVis );
		o.albedo *= ( 1.0 + 0.12 * pressed ) * ( 1.0 - 0.42 * j.core );
		let tuftVis = 1.0 - smoothstep( 0.00065, 0.0030, c.footprint );
		o.rough = 0.91 + 0.045 * yarn.a - 0.085 * pressed + 0.022 * ( 1.0 - tuftVis );
		// Unresolved fibres broaden the lobe. Their mean normal is the backing normal, including on a turned tile.
		let pile = deck_slope( yarn ) * ( 0.22 - 0.10 * pressed ) + vec2f( 0.0, ( yarn.a - 0.5 ) * 0.052 );
		grad = ( toHull * pile + 0.12 * j.slope ) * tuftVis;
		o.ao = 1.0 - 0.25 * j.core;
	} else {
		let face = sxTexUV( t_deck_stone, q, local, 1.2 );
		let rub = deck_rub( h, c, wear, soil.w, vec2f( 0.31, 2.7 ) );
		let j = deck_joint( edge, pixel, vec2f( pitch ), select( 0.00165, 0.0011, mess ), select( 0.0017, 0.0013, mess ) );
		let mineral = face.a - 0.5;
		var relief: vec2f;
		if ( mess ) {
			o.albedo = mix( vec3f( 0.210, 0.184, 0.148 ), vec3f( 0.54, 0.50, 0.423 ), face.b );
			o.albedo *= ( 1.0 + 0.50 * mineral ) * vec3f( 1.0 + 0.14 * lot, 1.0 + 0.105 * lot, 1.0 + 0.065 * lot );
			o.rough = 0.205 + 0.055 * face.b + 0.042 * soil.z + 0.035 * lot + traffic * ( 0.075 + 0.14 * soil.z ) + 0.17 * rub;
			relief = deck_slope( face ) * 0.10;
		} else {
			let grain = sxTexUV( t_deck_grit, q + 0.24, local, 0.135 );
			o.albedo = mix( vec3f( 0.069, 0.098, 0.111 ), vec3f( 0.242, 0.275, 0.28 ), face.b );
			o.albedo *= ( 1.0 + 0.46 * mineral + 0.22 * lot ) * ( 0.96 + 0.16 * grain.z );
			o.rough = 0.635 + 0.09 * mineral + 0.055 * grain.z + 0.035 * lot - 0.085 * traffic + 0.065 * rub;
			relief = deck_slope( face ) * 0.95 + deck_slope( grain ) * ( 0.36 - 0.12 * traffic );
		}
		grad = toHull * relief * ( 1.0 - j.core ) + j.slope * select( 0.42, 0.34, mess );
		let grout = select( vec3f( 0.48, 0.48, 0.435 ), vec3f( 0.255, 0.231, 0.188 ), mess ) * ( 0.90 + 0.19 * mineral - 0.25 * dust );
		o.albedo = mix( o.albedo * ( 1.0 - 0.24 * rub ), grout, j.core );
		o.rough = mix( min( o.rough, 0.735 ), 0.90 + 0.045 * mineral, j.core );
		o.ao = 1.0 - 0.24 * j.core;
	}
	o.albedo *= 1.0 - 0.24 * dust;
	o.rough = mix( o.rough, select( 0.73, 0.96, carpet ), 0.48 * dust );
	o.ao *= 1.0 - 0.23 * dust;
	o.nT = normalize( vec3f( -grad, 1.0 ) );
	return o;
}
// engineering's grating: 1 m panels in a 30 mm frame, 5 mm bearing bars along z on a 33 mm pitch, 6 mm cross rods every
// 100 mm, galvanised; through it a dark void with conduit runs. Unresolved, the bars average to their open fraction.
fn deck_grating( c: SurfCtx ) -> Surf {
	var o: Surf;
	let h = c.hull.xz;
	let fp = max( c.footprint, 1e-5 );
	let tGrime = sxTexUV( t_deck_grime, h, c, 4.0 );
	let P = fract( h ) - 0.5;
	let frame = smoothstep( 0.47 - fp, 0.47 + fp, max( abs( P.x ), abs( P.y ) ) );
	let bx = abs( fract( h.x / 0.033 ) - 0.5 ) * 0.033;
	let rz = abs( fract( h.y / 0.1 ) - 0.5 ) * 0.1;
	let bar = 1.0 - smoothstep( 0.0025 - fp * 0.75, 0.0025 + fp * 0.75, bx );
	let rod = 1.0 - smoothstep( 0.003 - fp * 0.75, 0.003 + fp * 0.75, rz );
	let far = smoothstep( 0.004, 0.012, fp );
	let solid = max( frame, mix( max( bar, rod ), 0.24, far ) );
	// the void: near black, with conduit and pipe runs lit faintly from above
	let pipes = smoothstep( 0.55, 0.8, 0.5 + 0.5 * sin( h.x * 9.0 + mx_noise_float3( vec3f( h * 0.6, 2.0 ) ) * 2.0 ) ) * 0.5 + 0.5 * smoothstep( 0.6, 0.9, mx_noise_float3( vec3f( h * vec2f( 0.4, 3.0 ), 5.0 ) ) );
	let voidC = vec3f( 0.006, 0.0065, 0.007 ) + vec3f( 0.03, 0.03, 0.028 ) * pipes;
	let steel = vec3f( 0.42, 0.43, 0.43 ) * ( 0.8 + 0.3 * tGrime.y ) * ( 1.0 - 0.4 * tGrime.x );
	o.albedo = mix( voidC, steel, solid );
	o.metal = 0.85 * solid;
	o.rough = mix( 0.9, 0.42 + 0.2 * tGrime.x, solid );
	// bar tops are rounded: the slope across the bar, and a little along the rods
	let nearK = 1.0 - far;
	let sb = sign( fract( h.x / 0.033 ) - 0.5 ) * bar * ( 1.0 - frame ) * nearK;
	let sr = sign( fract( h.y / 0.1 ) - 0.5 ) * rod * ( 1.0 - bar ) * ( 1.0 - frame ) * nearK;
	o.nT = normalize( vec3f( sb * 0.5, sr * 0.5, 1.0 ) );
	o.ao = mix( 0.3, 1.0, solid );
	return o;
}

fn surf_deck( c: SurfCtx ) -> Surf {
	var o: Surf;
	let h = c.hull.xz;
	let fp = max( c.footprint, 1e-5 );
	let zone = i32( round( c.zone ) );
	// The frame mesh tags low faces in the furnished rooms as cabinetry (4) before it tests for floors.
	// That alias and variant 0 reach the cabin deck. Variant 1 belongs to the cockpit.
	let cabin = c.variant == 0.0 || c.variant == 4.0;
	if ( cabin && zone >= 4 && zone <= 7 ) { return deck_habitat( c, zone ); }
	if ( zone == 8 && abs( h.x ) > 1.0 ) { return deck_grating( c ); }
	let livingPlate = cabin && ( zone == 1 || zone == 2 );
	let room = select( select( i32( round( c.room ) ), 6, zone == 8 ), zone, livingPlate );
	let bridgeLike = room == 0 || room == 2 || room == 7 || room < 0;
	let eng = room == 6;
	let corridor = room == 1;

	// ---- layout
	var size = vec2f( 0.8, 1.0 ); var origin = vec2f( -1.2, 0.0 ); var stagger = 0.0; var pitch = 0.2;
	if ( bridgeLike ) { size = vec2f( 1.0, 0.75 ); origin = vec2f( 0.5, 0.0 ); stagger = 0.5; pitch = 0.25; }
	if ( eng ) { size = vec2f( 1.0, 1.0 ); origin = vec2f( 0.0, 17.9 ); pitch = 0.15; }
	let P = deck_panel( h, size, origin, stagger );
	let pid = P.id + vec2f( f32( room ) * 17.0, 3.0 );
	let ph = deck_hash( pid );
	let access = ph < 0.1 && ! eng;
	if ( access ) { pitch = 0.1; }

	// ---- maps ( sampled at world metres so the patterns stay glued to the hull )
	var finishUV = h;
	var finishCtx = c;
	var turned = false;
	if ( livingPlate ) {
		let cut = hash22( pid );
		turned = cut.x > 0.5;
		finishUV = deck_turn( h, turned ) + cut * vec2f( 2.37, 1.51 );
		finishCtx = deck_footprint( c, turned );
	}
	let tPlate = sxTexUV( t_deck_plate, finishUV, finishCtx, 0.5 );
	let tGrime = sxTexUV( t_deck_grime, h, c, 4.0 );

	// ---- masks
	var walk: f32; var wall: f32; var corner: f32; var scuff: f32;
	if ( livingPlate ) {
		let wear = deck_traffic( h, c );
		walk = sat( max( wear.x, wear.y ) + 0.32 * min( wear.x, wear.y ) );
		wall = wear.w;
		corner = wall * wall;
		scuff = deck_rub( h, c, wear, tGrime.w, vec2f( 1.7, 0.3 ) );
	} else {
		let tGrime2 = sxTexUV( t_deck_grime, h.yx * vec2f( 1.0, -1.0 ) + vec2f( 1.7, 0.3 ), c, 4.0 );
		walk = exp( - pow( deck_walkD( h ) / select( 0.5, 0.38, corridor ), 2.0 ) );
		let wd = deck_wallD( h, room );
		wall = exp( - max( wd.x, 0.0 ) / 0.16 );
		corner = wall * exp( - max( wd.y, 0.0 ) / 0.35 );
		scuff = max( tGrime.w, tGrime2.w * 0.7 ) * ( 0.25 + 0.75 * walk ) * ( 1.0 - wall * 0.6 );
	}
	let dirt = tGrime.x;
	let tone = tGrime.y;

	// ---- base finish
	var alb = vec3f( 0.0 ); var rough = 0.0; var metal = 0.0;
	var grad = deck_slope( tPlate ); // micro: pits and orange peel
	let pit = tPlate.w; let scratch = tPlate.z;
	var ao = 1.0;
	let panelTone = 0.88 + 0.24 * deck_hash( pid + 5.3 );
	let panelRough = deck_hash( pid + 8.1 ) - 0.5;
	let pixel = max( abs( c.duvdx ) + abs( c.duvdy ), vec2f( 0.0001 ) );
	let stipple = sat( length( grad ) * 11.0 );
	if ( livingPlate ) {
		// The sprayed orange peel and shallow ripples in the plate warp its reflected strip light.
		grad *= select( 1.35, 1.70, corridor );
		grad = select( grad, vec2f( -grad.y, grad.x ), turned );
		let wave = vec2f( sin( 13.0 * P.l.x + 3.0 * P.l.y + ph * 8.7 ), sin( 20.0 * P.l.y - 5.0 * P.l.x + ph * 5.2 ) );
		grad += wave * ( 0.011 + 0.013 * tone ) * ( 1.0 - smoothstep( 0.018, 0.14, fp ) );
	}
	if ( livingPlate && bridgeLike ) {
		// Graphite enamel has a low satin sheen. Polishing and boot rubber break the lamp reflection differently.
		alb = vec3f( 0.097, 0.109, 0.12 ) * panelTone * ( 0.88 + 0.19 * tone + 0.20 * stipple );
		alb *= ( 1.0 - 0.27 * scuff ) * select( 1.0, 1.15, access );
		rough = 0.275 + 0.083 * tGrime.z + 0.065 * panelRough + 0.045 * stipple - 0.06 * walk + 0.22 * scuff + 0.050 * scratch;
		if ( access ) { rough += 0.075; }
		grad *= 0.3;
	} else if ( bridgeLike ) {
		// graphite coated plate ( linear 0.11 ), hard polished clear coat, scuffs haze it
		alb = vec3f( 0.105, 0.11, 0.118 ) * panelTone * ( 0.92 + 0.16 * tone );
		rough = 0.13 + 0.05 * tGrime.z + 0.06 * panelRough + 0.16 * scuff + 0.14 * scratch * ( 0.3 + 0.7 * walk ) + 0.06 * walk;
		alb *= 1.0 + 0.35 * scuff * walk;
		// a hard clear coat levels most of the micro relief: pits stay, the orange peel is faint
		grad *= 0.3;
		// access hatches: brushed satin
		if ( access ) { alb *= vec3f( 1.25, 1.24, 1.2 ); rough += 0.12; }
	} else if ( eng ) {
		// bare steel diamond plate: bright lug tops worn smooth, grime in the flats
		let tTread = sxTexUV( t_deck_tread, h, c, 0.12 );
		let lug = tTread.z;
		let lugK = 1.0 - smoothstep( 0.0008, 0.004, fp );
		grad = grad * 1.3 + deck_slope( tTread ) * lugK;
		let flat = 1.0 - smoothstep( 0.05, 0.5, lug );
		alb = vec3f( 0.36, 0.36, 0.35 ) * panelTone * ( 0.85 + 0.2 * tone );
		alb *= 1.0 - flat * ( 0.3 + 0.12 * dirt );
		alb = mix( alb, vec3f( 0.55, 0.55, 0.54 ), smoothstep( 0.7, 1.0, lug ) * ( 0.3 + 0.5 * walk ) );
		metal = 0.85 + 0.15 * ( 1.0 - flat );
		rough = mix( 0.55 + 0.08 * dirt, 0.34 - 0.08 * walk, smoothstep( 0.4, 1.0, lug ) );
		ao *= 1.0 - flat * 0.25 * lugK;
	} else {
		// painted plate ( grey-green, linear 0.17 ), satin; along the walk line the paint is rubbed through to steel
		alb = vec3f( 0.2, 0.212, 0.208 ) * panelTone * ( 0.9 + 0.2 * tone );
		rough = 0.46 + 0.1 * tGrime.z + 0.08 * panelRough;
		// traffic polishes the paint along the walk line and leaves rubber heel marks; scratches there go through to steel
		// the polished band carries a soft streak of the ceiling strip; rubber scuffs break it up
		rough = mix( rough, 0.3 + 0.06 * tGrime.z, walk * 0.9 );
		rough += 0.2 * scuff;
		alb *= 1.0 - 0.35 * scuff * walk;
		alb = mix( alb, vec3f( 0.32, 0.32, 0.31 ), sat( scratch * 1.6 - 0.5 ) * ( 0.04 + 0.35 * walk ) );
		grad *= 1.2;
		if ( access ) { alb *= vec3f( 0.82, 0.86, 0.9 ); }
		if ( livingPlate ) {
			// Stipple in the satin paint is rubbed down across the doorways. Only exposed scratches take a metal reflection.
			let worn = smoothstep( 0.42, 0.85, scratch ) * walk * ( 0.22 + 0.64 * tGrime.z );
			alb *= ( 0.96 + 0.21 * stipple ) * ( 1.0 - 0.26 * scuff );
			alb = mix( alb, vec3f( 0.42, 0.43, 0.425 ), worn );
			metal = worn * 0.82;
			rough = mix( rough + 0.042 * stipple, 0.33, worn );
		}
		// Two 50 mm lengths of mineral tape per course, cut 40 mm short of the plate ends.
		if ( corridor && ( ! livingPlate || abs( abs( h.x ) - 0.25 ) < 0.0257 + 0.5 * pixel.x ) ) {
			let tGrit = sxTexUV( t_deck_grit, finishUV, finishCtx, 0.1 );
			let ds = abs( abs( h.x ) - 0.25 ) - 0.025;
			let dz = P.hs.y - abs( P.l.y );
			let endCut = dz - 0.04;
			let sideX = sign( h.x ) * sign( abs( h.x ) - 0.25 );
			let tapeWear = smoothstep( 0.55, 0.9, tGrime.z * 0.7 + scuff * 0.6 );
			var strip: f32; var tape: vec3f; var tapeRough: f32; var grit: vec2f; var lip: vec2f; var tapeEdge: f32;
			if ( livingPlate ) {
				let across = deck_coverage( vec2f( abs( h.x ) - 0.25 ), 0.025, pixel ).x;
				let endGap = deck_coverage( vec2f( dz ), 0.04, pixel ).y;
				let lengthMask = 1.0 - mix( endGap, 0.08 / size.y, smoothstep( size.y * 0.4, size.y, pixel.y ) );
				strip = across * lengthMask;
				let binder = mix( vec3f( 0.041, 0.044, 0.043 ), vec3f( 0.093, 0.086, 0.073 ), tapeWear );
				tape = mix( binder, vec3f( 0.295, 0.285, 0.252 ), tGrit.z * ( 0.94 - 0.54 * tapeWear ) );
				tapeRough = 0.885 - 0.10 * tapeWear;
				let grain = deck_slope( tGrit );
				grit = select( grain, vec2f( -grain.y, grain.x ), turned ) * ( 0.85 - 0.38 * tapeWear );
				let rim = deck_coverage( vec2f( ds, endCut ), 0.00065, pixel ) * vec2f( lengthMask, across );
				lip = -0.52 * vec2f( sideX, sign( P.l.y ) ) * rim;
				tapeEdge = max( rim.x, rim.y );
			} else {
				let aa = fp * 0.75 + 0.0002;
				let ends = smoothstep( -aa, aa, endCut );
				strip = ( 1.0 - smoothstep( -aa, aa, ds ) ) * ends;
				let gk = 1.0 - smoothstep( 0.0008, 0.003, fp );
				let grain = smoothstep( 0.55, 0.95, tGrit.z ) * gk;
				tape = mix( vec3f( 0.085, 0.085, 0.088 ) * ( 0.8 + 0.4 * tGrit.z ) + vec3f( 0.08 ) * grain, vec3f( 0.12, 0.12, 0.118 ), tapeWear * 0.6 );
				tapeRough = 0.85 - 0.2 * tapeWear;
				grit = deck_slope( tGrit ) * gk * ( 1.0 - 0.6 * tapeWear );
				let edgeBand = ( 1.0 - smoothstep( 0.0, 0.0008 + aa, abs( ds ) ) ) * ends * gk;
				lip = vec2f( -sideX * 0.6 * edgeBand, 0.0 );
				tapeEdge = exp( -abs( ds ) / max( 0.0015, fp ) ) * ends;
			}
			alb = mix( alb, tape, strip );
			rough = mix( rough, tapeRough, strip );
			metal = mix( metal, 0.0, strip );
			grad = mix( grad, grit, strip ) + lip;
			ao *= 1.0 - 0.25 * tapeEdge;
		}
	}

	// pitting: worse toward walls ( cleaning misses it ) and in the working rooms; the pits hold dirt
	let pitAmt = select( select( 0.6, 1.0, eng ), 0.35, bridgeLike ) * ( 0.6 + 0.8 * wall + 0.4 * dirt );
	alb *= 1.0 - 0.45 * pit * pitAmt;
	ao *= 1.0 - 0.35 * pit * pitAmt;
	// scratches: brighter and smoother on the coat, bright steel on the paint
	alb += vec3f( 0.05 ) * scratch * select( 0.25, 1.0, bridgeLike ) * ( 0.3 + 0.7 * walk );

	// ---- the seam: 3 mm gap, 2 mm chamfer each side
	let ex = P.hs.x - abs( P.l.x );
	let ez = P.hs.y - abs( P.l.y );
	let dEdge = min( ex, ez );
	let towards = select( vec2f( 0.0, sign( P.l.y ) ), vec2f( sign( P.l.x ), 0.0 ), ex < ez );
	let gap = 0.0015;
	var gapW = ( 1.0 - smoothstep( gap - fp, gap + fp, dEdge ) ) * min( 1.0, 2.0 * gap / fp + 0.15 );
	let bev = ( 1.0 - smoothstep( gap + 0.0015, gap + 0.0025, dEdge ) ) * ( 1.0 - gapW );
	let bevK = 1.0 - smoothstep( 0.0008, 0.004, fp );
	// grime packed along the seam, more where dirt lies anyway; the chamfer is rubbed bright on the walk lines
	var seamDirt = exp( - max( dEdge - gap, 0.0 ) / 0.006 ) * ( 0.4 + 0.6 * dirt );
	if ( livingPlate ) {
		let edge = select( P.hs - abs( P.l ), abs( P.l ) - P.hs, P.l > vec2f( 0.0 ) );
		let j = deck_joint( edge, pixel, size, gap, 0.002 );
		gapW = j.core;
		grad += 0.48 * j.slope;
		seamDirt = deck_joint( edge, pixel, size, 0.0055, 0.002 ).core * ( 0.36 + 0.58 * dirt );
	} else {
		grad += -towards * 0.55 * bev * bevK;
	}
	alb *= 1.0 - 0.35 * seamDirt;
	alb += vec3f( 0.08 ) * bev * bevK * walk * select( 0.5, 1.0, bridgeLike );
	ao *= 1.0 - 0.3 * seamDirt;

	// ---- access hatch: finger-lift slot 60 x 18 mm, 60 mm in from the +z edge
	if ( access ) {
		let sp = P.l - vec2f( 0.0, P.hs.y - 0.06 );
		let slotD = length( vec2f( max( abs( sp.x ) - 0.021, 0.0 ), sp.y ) ) - 0.009;
		let aaH = fp * 0.75 + 0.0002;
		let slot = 1.0 - smoothstep( - aaH, aaH, slotD );
		let lip = ( 1.0 - smoothstep( 0.0, 0.0015 + aaH, abs( slotD ) ) ) * bevK;
		let sdir = normalize( vec2f( sign( sp.x ) * max( abs( sp.x ) - 0.021, 0.0 ), sp.y ) + vec2f( 1e-6 ) );
		grad += sdir * 0.7 * lip;
		alb = mix( alb, vec3f( 0.012 ), slot * 0.9 );
		ao *= 1.0 - 0.7 * slot;
	}

	// ---- screws
	let inset = select( 0.022, 0.03, eng );
	let rowD = min( abs( ex - inset ), abs( ez - inset ) );
	if ( ! livingPlate || ( fp < 0.012 && rowD < 0.0044 + max( 0.75 * fp, 0.00015 ) ) ) {
		let sc = deck_nearScrew( P.l, P.hs, inset, pitch );
		let sseed = deck_hash( pid * 1.37 + sc * 97.0 );
		let fx = deck_screw( P.l - sc, sseed, fp );
		let far = smoothstep( 0.004, 0.012, fp );
		let cov = fx.cov * ( 1.0 - far );
		grad = mix( grad, fx.h, cov );
		alb = mix( alb, vec3f( fx.alb ) * vec3f( 0.98, 1.0, 1.02 ) * ( 1.0 - 0.25 * dirt ), cov );
		alb *= 1.0 - fx.dark * ( 1.0 - far );
		metal = mix( metal, fx.metal, cov );
		rough = mix( rough, fx.rough, cov );
		ao *= mix( 1.0, fx.ao, 1.0 - far );
	}

	// ---- dirt toward the walls and into the corners; the seam gap itself
	alb *= 1.0 - wall * ( 0.18 + 0.12 * dirt ) - corner * 0.18;
	rough = mix( rough, 0.75, sat( wall * ( 0.4 + 0.6 * dirt ) + corner * 0.4 ) * select( 0.7, 0.5, eng ) );
	ao *= 1.0 - 0.35 * corner - 0.15 * wall;
	alb = mix( alb, vec3f( 0.008, 0.008, 0.009 ), gapW );
	rough = mix( rough, 0.9, gapW );
	metal = mix( metal, 0.0, gapW );
	ao *= 1.0 - 0.75 * gapW;

	// engineering's walkway: a 50 mm yellow line along each edge, worn where boots cross it
	if ( eng ) {
		let yl = 1.0 - smoothstep( 0.025 - fp, 0.025 + fp, abs( abs( h.x ) - 0.955 ) );
		let yw = smoothstep( 0.6, 0.85, tGrime.w * 0.8 + tGrime.x * 0.4 );
		alb = mix( alb, vec3f( 0.55, 0.4, 0.06 ), yl * ( 1.0 - yw ) );
		metal = mix( metal, 0.0, yl * ( 1.0 - yw ) );
		rough = mix( rough, 0.55, yl );
	}
	// the cabin lamps drop their highlight outright on faces rougher than 0.75 ( CabinLights ): a plate whose dirt carries its
	// roughness back and forth across that line breaks into black islands, so the working floor stays under it ( applied as the roughness is stored, below )
	// micro normal fades out as its features drop under the pixel; the lost slope turns into roughness
	let microK = 1.0 - smoothstep( 0.0004, 0.003, fp );
	rough = clamp( rough + 0.08 * ( 1.0 - microK ) * select( select( 0.4, 1.0, eng ), 0.1, bridgeLike ), 0.08, 1.0 );
	if ( ! livingPlate ) { grad = grad * mix( 0.35, 1.0, microK ); }
	o.albedo = max( alb, vec3f( 0.0 ) );
	o.rough = select( rough, min( rough, 0.7 ), eng );
	o.metal = sat( metal );
	o.nT = normalize( vec3f( - grad, 1.0 ) );
	o.ao = clamp( ao, 0.05, 1.0 );
	return o;
}
`;

export default { kind: 'deck', maps: DECK_MAPS, wgsl: SURF };
export const deck = { kind: 'deck', maps: DECK_MAPS, wgsl: SURF };
