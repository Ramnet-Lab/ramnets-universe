// Deck surfaces of the Asterline 07 ( kind 'deck' ): every walkable floor of the cabin and the cockpit dash floor.
//
// Contract ( src/ship/interior/surface.js ): this module exports { kind, maps, wgsl }. Core bakes `maps` once on the GPU,
// mipmaps them and binds them as t_deck_<label>; `wgsl` defines fn surf_deck( c: SurfCtx ) -> Surf, which runs in
// non-uniform control flow, so it samples only through sxTex / sxTexUV and filters analytic detail by c.footprint.
//
// Floor language, by room ( c.room: 0 bridge, 1 corridor, 2 lounge, 3 systems, 4 / 5 stores, 6 engineering, 7 aft ):
//   bridge, lounge, aft   graphite coated plate, polished, 1.0 x 0.75 m panels staggered by column. Walk lines ( the two
//                         aisles, the seat crossing, the door path ) are hazed by scuffs; the rest keeps its gloss.
//   corridor              painted plate, 0.8 x 1.0 m panels; two black grit anti-slip strips along the walk line; paint worn
//                         to bare steel along the centre.
//   systems, stores       the corridor plate without strips, more scuffed.
//   engineering           bare steel diamond ( checker ) plate, 1.0 x 1.0 m, grime packed between the lugs.
// The zones behind the bridge ( c.zone, surface.js ) override the room where they apply:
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
// Slopes are stored as 0.5 + slope * DECK_G.  Total about 14 MiB with mips.

import { CABIN_ROOMS } from '../../cockpit/layout.js';

export const DECK_G = 0.25;
// a room's floor box for the wall-dirt falloff: its CABIN_ROOMS rectangle inset to the kick plates' faces
// ( the outboard rooms fall back to the layout branch's bounds where CABIN_ROOMS has no entry for them )
const FALLBACK = { quarters: [ - 12.5, 5.8, - 4.6, 15.4 ], mess: [ 4.6, 5.8, 12.5, 15.4 ] };
const inset = ( k, dx, dz ) => { const r = CABIN_ROOMS[ k ] ?? FALLBACK[ k ]; return `vec4f( ${ [ r[ 0 ] + dx, r[ 1 ] + dz, r[ 2 ] - dx, r[ 3 ] - dz ].map( ( v ) => v.toFixed( 3 ) ).join( ', ' ) } )`; };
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

export const DECK_MAPS = [
	{ label: 'plate', width: 1024, height: 1024, metres: 0.5, wgsl: PLATE },
	{ label: 'grime', width: 1024, height: 1024, metres: 4.0, wgsl: GRIME },
	{ label: 'tread', width: 512, height: 512, metres: 0.12, wgsl: TREAD },
	{ label: 'grit', width: 512, height: 512, metres: 0.1, wgsl: GRIT },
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
	d = min( d, deck_segD( h, vec2f( -2.6, 10.1 ), vec2f( 2.6, 10.1 ) ) );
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

// ---- the zones behind the bridge: carpet, tile, porcelain and grating
// distance to the walls of a zone ( hull x, z ), the saucer's rim closing the outboard rooms
fn deck_zoneWall( h: vec2f, zone: i32 ) -> f32 {
	var box = ${ rect( 'quarters' ) };
	if ( zone == 5 ) { box = ${ rect( 'portStore' ) }; }
	if ( zone == 6 ) { box = ${ rect( 'stbdStore' ) }; }
	if ( zone == 7 ) { box = ${ rect( 'mess' ) }; }
	let rim = 12.45 * 0.945 - length( h - vec2f( 0.0, 3.8 ) );
	return min( min( min( h.x - box.x, box.z - h.x ), min( h.y - box.y, box.w - h.y ) ), rim ) - 0.06;
}
fn deck_habitat( c: SurfCtx, zone: i32 ) -> Surf {
	var o: Surf;
	let h = c.hull.xz;
	let fp = max( c.footprint, 1e-5 );
	let tGrime = sxTexUV( t_deck_grime, h, c, 4.0 );
	let tGrit = sxTexUV( t_deck_grit, h, c, 0.1 );
	let tPlate = sxTexUV( t_deck_plate, h, c, 0.5 );
	let walk = exp( - pow( deck_walkD( h ) / 0.5, 2.0 ) );
	let wall = exp( - max( deck_zoneWall( h, zone ), 0.0 ) / 0.18 );
	let microK = 1.0 - smoothstep( 0.0006, 0.003, fp );
	var alb: vec3f; var rough: f32; var grad = vec2f( 0.0 ); var ao = 1.0;
	if ( zone == 4 ) {
		// cut-pile carpet: tiles turned a quarter each, so the pile's sheen checkers; heather flecks; flattened and paler on the walk
		let t = floor( h / 0.5 );
		let turn = ( t.x + t.y ) - 2.0 * floor( ( t.x + t.y ) * 0.5 );
		let fleck = smoothstep( 0.6, 0.95, tGrit.z );
		alb = vec3f( 0.062, 0.072, 0.095 ) * ( 0.92 + 0.12 * turn ) * ( 0.9 + 0.2 * tGrime.y );
		alb = mix( alb, vec3f( 0.16, 0.16, 0.17 ), fleck * 0.35 * microK + 0.06 * ( 1.0 - microK ) );
		alb *= 1.0 + 0.25 * walk * tGrime.w;
		let P = fract( h / 0.5 ) * 0.5;
		let seam = 1.0 - smoothstep( 0.0008, 0.0008 + fp, min( min( P.x, 0.5 - P.x ), min( P.y, 0.5 - P.y ) ) );
		alb *= 1.0 - 0.35 * seam * microK;
		rough = 0.97;
		grad = deck_slope( tGrit ) * 0.4 * microK;
		ao = 1.0 - 0.2 * seam;
	} else {
		// porcelain tiles with a grout joint: big warm stone in the mess, small slate anti-slip in the head and galley
		let mess = zone == 7;
		let sz = select( 0.2, 0.6, mess );
		let gw = select( 0.0015, 0.0012, mess );
		let k = floor( h / sz );
		let P = h - ( k + 0.5 ) * sz;
		let d = sz * 0.5 - abs( P );
		let dm = min( d.x, d.y );
		let grout = 1.0 - smoothstep( gw - fp * 0.75, gw + fp * 0.75, dm );
		let groutM = mix( grout, 2.0 * gw / sz * 2.0, smoothstep( 0.003, 0.01, fp ) );
		let th = deck_hash( k + vec2f( f32( zone ) * 5.0, 1.0 ) );
		if ( mess ) {
			let speck = smoothstep( 0.7, 0.92, mx_noise_float3( c.hull * 140.0 ) * 0.5 + 0.5 ) * microK;
			let vein = smoothstep( 0.0, 0.08, abs( mx_noise_float3( vec3f( h * vec2f( 1.6, 0.7 ), th * 9.0 ) ) ) );
			alb = vec3f( 0.33, 0.30, 0.255 ) * ( 0.92 + 0.14 * th ) * ( 0.94 + 0.06 * vein ) * ( 1.0 - 0.3 * speck );
			rough = 0.22 + 0.08 * tGrime.z + 0.25 * tGrime.w * walk + 0.1 * walk;
			grad = deck_slope( tPlate ) * 0.15;
		} else {
			alb = select( vec3f( 0.17, 0.17, 0.165 ), vec3f( 0.13, 0.16, 0.165 ), zone == 5 ) * ( 0.88 + 0.22 * th ) * ( 0.94 + 0.12 * tGrime.y );
			rough = 0.52 + 0.08 * tGrit.z;
			grad = deck_slope( tGrit ) * 0.5 * microK;
		}
		// the tile's edge rolls into the joint
		let towards = select( vec2f( 0.0, sign( P.y ) ), vec2f( sign( P.x ), 0.0 ), d.x < d.y );
		let roll = ( 1.0 - smoothstep( gw, gw + 0.003, dm ) ) * ( 1.0 - grout ) * microK;
		grad += - towards * 0.5 * roll;
		let groutCol = select( vec3f( 0.3, 0.3, 0.29 ), vec3f( 0.2, 0.19, 0.17 ), mess ) * ( 0.7 + 0.3 * ( 1.0 - tGrime.x ) );
		alb = mix( alb, groutCol, groutM );
		rough = mix( rough, 0.9, groutM );
		ao = 1.0 - 0.4 * groutM;
	}
	// dust toward the walls and corners, and in the walk's scuffs
	alb *= 1.0 - wall * ( 0.2 + 0.15 * tGrime.x );
	rough = mix( rough, 0.8, wall * 0.4 );
	ao *= 1.0 - 0.25 * wall;
	o.albedo = max( alb, vec3f( 0.0 ) );
	o.rough = clamp( rough, 0.08, 1.0 );
	o.metal = 0.0;
	o.nT = normalize( vec3f( - grad, 1.0 ) );
	o.ao = clamp( ao, 0.05, 1.0 );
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
	if ( zone >= 4 && zone <= 7 ) { return deck_habitat( c, zone ); }
	if ( zone == 8 && abs( h.x ) > 1.0 ) { return deck_grating( c ); }
	let room = select( i32( round( c.room ) ), 6, zone == 8 );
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
	let tPlate = sxTexUV( t_deck_plate, h, c, 0.5 );
	let tGrime = sxTexUV( t_deck_grime, h, c, 4.0 );
	let tGrime2 = sxTexUV( t_deck_grime, h.yx * vec2f( 1.0, -1.0 ) + vec2f( 1.7, 0.3 ), c, 4.0 );
	let tTread = sxTexUV( t_deck_tread, h, c, 0.12 );
	let tGrit = sxTexUV( t_deck_grit, h, c, 0.1 );

	// ---- masks
	let walk = exp( - pow( deck_walkD( h ) / select( 0.5, 0.38, corridor ), 2.0 ) );
	let wd = deck_wallD( h, room );
	let wall = exp( - max( wd.x, 0.0 ) / 0.16 );
	let corner = wall * exp( - max( wd.y, 0.0 ) / 0.35 );
	let dirt = tGrime.x;
	let tone = tGrime.y;
	// scuffs follow the walk direction: along z on the long lines, along x on the cross paths
	let scuffZ = tGrime.w; let scuffX = tGrime2.w;
	let scuff = max( scuffZ, scuffX * 0.7 ) * ( 0.25 + 0.75 * walk ) * ( 1.0 - wall * 0.6 );

	// ---- base finish
	var alb = vec3f( 0.0 ); var rough = 0.0; var metal = 0.0;
	var grad = deck_slope( tPlate ) ; // micro: pits and orange peel
	let pit = tPlate.w; let scratch = tPlate.z;
	var ao = 1.0;
	let panelTone = 0.88 + 0.24 * deck_hash( pid + 5.3 );
	let panelRough = deck_hash( pid + 8.1 ) - 0.5;
	if ( bridgeLike ) {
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
		// anti-slip strips: two dark grit tapes 50 mm wide, 0.25 m either side of the corridor's walk line, cut at every seam
		if ( corridor ) {
			let ds = abs( abs( h.x ) - 0.25 ) - 0.025;
			let aaS = fp * 0.75 + 0.0002;
			let endCut = P.hs.y - abs( P.l.y ) - 0.04;
			let strip = ( 1.0 - smoothstep( - aaS, aaS, ds ) ) * smoothstep( - aaS, aaS, endCut );
			let gk = 1.0 - smoothstep( 0.0008, 0.003, fp );
			let gritH = tGrit.z;
			let tapeWear = smoothstep( 0.55, 0.9, tGrime.z * 0.7 + scuff * 0.6 );
			// dark grey binder with pale mineral grains; worn tape loses grit and goes smooth and greyer
			let grain = smoothstep( 0.55, 0.95, gritH ) * gk;
			let tape = mix( vec3f( 0.085, 0.085, 0.088 ) * ( 0.8 + 0.4 * gritH ) + vec3f( 0.08 ) * grain, vec3f( 0.12, 0.12, 0.118 ), tapeWear * 0.6 );
			alb = mix( alb, tape, strip );
			rough = mix( rough, 0.85 - 0.2 * tapeWear, strip );
			// the tape stands 0.6 mm proud: its cut edge catches the light
			let sideX = sign( h.x ) * sign( abs( h.x ) - 0.25 );
			let edgeBand = ( 1.0 - smoothstep( 0.0, 0.0008 + aaS, abs( ds ) ) ) * smoothstep( - aaS, aaS, endCut ) * gk;
			metal = mix( metal, 0.0, strip );
			grad = mix( grad, deck_slope( tGrit ) * gk * ( 1.0 - 0.6 * tapeWear ), strip );
			grad.x -= sideX * 0.6 * edgeBand;
			// the tape's lifted edge collects dirt
			let tapeEdge = exp( - abs( ds ) / max( 0.0015, fp ) ) * smoothstep( - aaS, aaS, endCut );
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
	let gapW = ( 1.0 - smoothstep( gap - fp, gap + fp, dEdge ) ) * min( 1.0, 2.0 * gap / fp + 0.15 );
	let bev = ( 1.0 - smoothstep( gap + 0.0015, gap + 0.0025, dEdge ) ) * ( 1.0 - gapW );
	let bevK = 1.0 - smoothstep( 0.0008, 0.004, fp );
	grad += - towards * 0.55 * bev * bevK;
	// grime packed along the seam, more where dirt lies anyway; the chamfer is rubbed bright on the walk lines
	let seamDirt = exp( - max( dEdge - gap, 0.0 ) / 0.006 ) * ( 0.4 + 0.6 * dirt );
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
	let sc = deck_nearScrew( P.l, P.hs, inset, pitch );
	let sseed = deck_hash( pid * 1.37 + sc * 97.0 );
	let fx = deck_screw( P.l - sc, sseed, fp );
	let far = smoothstep( 0.004, 0.012, fp ); // past this a head is under a pixel: keep only its average tint
	let cov = fx.cov * ( 1.0 - far );
	grad = mix( grad, fx.h, cov );
	alb = mix( alb, vec3f( fx.alb ) * vec3f( 0.98, 1.0, 1.02 ) * ( 1.0 - 0.25 * dirt ), cov );
	alb *= 1.0 - fx.dark * ( 1.0 - far );
	metal = mix( metal, fx.metal, cov );
	rough = mix( rough, fx.rough, cov );
	ao *= mix( 1.0, fx.ao, 1.0 - far );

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
	grad = grad * mix( 0.35, 1.0, microK );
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
