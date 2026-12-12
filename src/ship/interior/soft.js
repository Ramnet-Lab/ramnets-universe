// Soft furnishings of the Asterline interior: upholstered seats and quilted insulation walls.
//
// Contract ( src/ship/interior/surface.js ): exports { kind, maps, wgsl }. Each map is a seamless tile baked once on the GPU by
// `bake_soft_<label>( uv, metres ) -> vec4f`; core binds it as t_soft_<label> and samples it with sxTex / sxTexUV.
// surf_soft( c: SurfCtx ) -> Surf runs in non-uniform control flow: no textureSample, dpdx or fwidth in here.
//
// Variants ( SurfCtx.variant, from the seat mesh's vertex colour; the quilted wall is 8 ):
//   0  lounge cushions and the aft bench: semi-aniline cognac leather, piping, top stitching, burnished wear
//   4  pilot / science chair pads: charcoal leather, perforated inserts on the flat faces, smooth bolsters and piping
//   5  chair shell: moulded soft-touch composite with a fine stipple
//   6  chair metal: bead-blasted satin aluminium
//   8  quilted insulation wall panels: woven cloth, diamond quilting with tufts, welted panel edges, grime low down
// For the room modules' furniture ( ctx.uph( variant, box ) ):
//   1  blanket: coarse wool weave, deep blue, rust or olive per bed, soft wrinkles
//   2  linen: off-white cotton for sheets, pillows and mattresses, finer weave, creased
//   3  wood: oak veneer ( walnut in the quarters ), grain along the part's longer face axis
//   7  counter: warm white solid surface with a fine speckle, satin
//   9  vinyl: wipe-clean teal vinyl with a faint grain, for mess benches and chair pads
//
// Maps ( rgba8unorm with mips: leather 1024^2 5.33 MiB, fabric and quilt 512^2 1.33 MiB each, 8.0 MiB ):
//   leather  0.24 m  r, g: height slope ( 0.5 + slope * 0.5 ), b: cavity, a: tone ( 0.5 neutral )
//   fabric   0.04 m  plain weave, 80 threads each way ( 0.5 mm pitch ): same channel layout as leather
//   quilt    0.60 m  one quilted panel: welt cord and butt groove ( the pillows are analytic ). r, g: slope ( 0.5 + slope * 0.5 ), b: cavity, a: unused
// The stitches, tuft dimples and perforations are drawn analytically in surf_soft, antialiased by the pixel footprint,
// so they stay crisp at 0.3 m and fade to their mean tone at distance.
//
// Real scale: pebble grain 1.6 mm, creases 7 mm, thread pitch 0.5 mm, stitches 4.5 mm long and 1 mm wide, perforations
// 1.2 mm on a 5 mm staggered grid, quilting diamonds 180 mm, welt cord 13 mm, panels 0.6 m.


import { SEATING_CUSHIONS, seatingBevel } from './seating.js';

// The upholstered boxes of the lounge and the aft benches, hull metres, with their recline ( interior/seating.js, shared with
// ShipGeometry's upholstery ). Knowing them puts the piping, the top stitching and the crown exactly on the real, tilted faces.
const CUSHIONS = SEATING_CUSHIONS;
const g4 = ( x ) => x.toFixed( 4 );
const CUSHION_WGSL = /* wgsl */`
const SOFT_NC: i32 = ${ CUSHIONS.length };
const SOFT_CC = array<vec4f, ${ CUSHIONS.length }>( ${ CUSHIONS.map( ( b ) => `vec4f( ${ g4( b.c[ 0 ] ) }, ${ g4( b.c[ 1 ] ) }, ${ g4( b.c[ 2 ] ) }, ${ g4( seatingBevel( b ) ) } )` ).join( ', ' ) } );
const SOFT_CH = array<vec3f, ${ CUSHIONS.length }>( ${ CUSHIONS.map( ( b ) => `vec3f( ${ g4( b.h[ 0 ] ) }, ${ g4( b.h[ 1 ] ) }, ${ g4( b.h[ 2 ] ) } )` ).join( ', ' ) } );
const SOFT_CT = array<vec2f, ${ CUSHIONS.length }>( ${ CUSHIONS.map( ( b ) => `vec2f( ${ g4( b.a ) }, ${ g4( b.psi ) } )` ).join( ', ' ) } );
// a seat part's recline ( SurfCtx.tilt: angle, axis yaw ): turn v by s x the angle about k = ( cos psi, 0, -sin psi )
fn soft_turn( v: vec3f, t: vec2f, s: f32 ) -> vec3f {
	let k = vec3f( cos( t.y ), 0.0, - sin( t.y ) );
	let a = s * t.x;
	return v * cos( a ) + cross( k, v ) * sin( a ) + k * dot( k, v ) * ( 1.0 - cos( a ) );
}
struct soft_Cu { q: vec3f, h: vec3f, r: f32, found: f32 }
// the cushion box the hull point lies on ( within 1 cm ) among those of the point's own recline, its local position and size
fn soft_cushion( p: vec3f, t: vec2f ) -> soft_Cu {
	var o: soft_Cu;
	var best = 0.01;
	for ( var i = 0; i < SOFT_NC; i ++ ) {
		if ( abs( SOFT_CT[ i ].x - t.x ) > 0.002 || abs( SOFT_CT[ i ].y - t.y ) > 0.002 ) { continue; }
		let q = soft_turn( p - SOFT_CC[ i ].xyz, t, -1.0 );
		let d = abs( q ) - SOFT_CH[ i ];
		let sd = length( max( d, vec3f( 0.0 ) ) ) + min( max( d.x, max( d.y, d.z ) ), 0.0 );
		if ( abs( sd ) < best ) { best = abs( sd ); o.q = q; o.h = SOFT_CH[ i ]; o.r = SOFT_CC[ i ].w; o.found = 1.0; }
	}
	return o;
}
`;

// periodic value noise and periodic Worley cells on an integer lattice of `per` cells across the 0..1 tile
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
	let q = uv * 80.0;
	let ix = i32( floor( q.x ) ) % 80; let iy = i32( floor( q.y ) ) % 80;
	let fx = fract( q.x ) - 0.5; let fy = fract( q.y ) - 0.5;
	let over = select( -1.0, 1.0, ( ( ix + iy ) & 1 ) == 0 );
	let und = over * cos( fy * 3.14159265 );
	let undF = - over * cos( fx * 3.14159265 );
	// a flattened yarn profile, slightly twisted ( diagonal ridges along the yarn )
	let pw = sqrt( sat( 1.0 - 4.0 * fx * fx ) );
	let pf = sqrt( sat( 1.0 - 4.0 * fy * fy ) );
	let twistW = 0.08 * sin( ( fy * 3.0 + fx * 1.4 ) * 6.2831853 );
	let twistF = 0.08 * sin( ( fx * 3.0 + fy * 1.4 ) * 6.2831853 );
	let hw = pw * ( 0.62 + 0.38 * und ) * ( 1.0 + twistW );
	let hf = pf * ( 0.62 + 0.38 * undF ) * ( 1.0 + twistF );
	let fuzz = soft_pfbm( uv, 160, 41u );
	o.h = 0.00011 * max( hw, hf ) + 0.000012 * fuzz;
	o.cav = 0.45 + 0.55 * sat( max( hw, hf ) );
	// heathered yarn: per thread tone plus slubs along the thread
	let tw = soft_lat( vec2i( ix, 0 ), 80, 51u ) + 0.5 * soft_pnoise( vec2f( uv.x, uv.y ), 6, 52u ) * soft_pnoise( vec2f( f32( ix ) / 80.0, uv.y ), 20, 53u );
	let tf = soft_lat( vec2i( iy, 0 ), 80, 61u ) + 0.5 * soft_pnoise( vec2f( uv.x, f32( iy ) / 80.0 ), 20, 63u );
	o.tone = 0.5 + 0.16 * ( select( tf, tw, hw > hf ) - 0.5 ) + 0.1 * soft_pfbm( uv, 4, 71u );
	return o;
}
// one 0.6 m quilted panel: butt groove at the tile edge, a welt cord, a stitched border, then diamond pillows
fn soft_quiltH( uv: vec2f ) -> soft_H {
	// the welt and the groove only: the pillows are analytic in surf_soft ( their gentle slopes would band in 8 bits )
	var o: soft_H;
	// the tile is centred on a panel corner ( its welts cross the middle ), so its own edges run through flat cloth
	let P = fract( uv + 0.5 ) * 0.6;
	let dE = min( min( P.x, 0.6 - P.x ), min( P.y, 0.6 - P.y ) );
	let cord = sqrt( max( 0.0, 0.0065 * 0.0065 - ( dE - 0.0095 ) * ( dE - 0.0095 ) ) );
	var h = max( 0.0025, 0.0035 + cord );
	h = mix( -0.006, h, smoothstep( 0.0015, 0.0032, dE ) );
	o.h = h;
	o.cav = sat( 0.4 + 0.6 * smoothstep( -0.002, 0.004, h ) ) * mix( 0.35, 1.0, smoothstep( 0.0015, 0.004, dE ) );
	o.tone = 0.5;
	return o;
}
`;

const encode = ( fnName, grad, res ) => /* wgsl */`
	let e = 1.0 / ${ res }.0;
	let hx = ( ${ fnName }( uv + vec2f( e, 0.0 ) ).h - ${ fnName }( uv - vec2f( e, 0.0 ) ).h ) / ( 2.0 * e * m );
	let hy = ( ${ fnName }( uv + vec2f( 0.0, e ) ).h - ${ fnName }( uv - vec2f( 0.0, e ) ).h ) / ( 2.0 * e * m );
	let c = ${ fnName }( uv );
	return vec4f( sat( 0.5 + hx * ${ grad } ), sat( 0.5 + hy * ${ grad } ), sat( c.cav ), sat( c.tone ) );
`;

const maps = [
	{ label: 'leather', width: 1024, height: 1024, metres: 0.24, wgsl: HELPERS + `fn bake_soft_leather( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_leatherH', '0.5', 1024 ) }}` },
	{ label: 'fabric', width: 512, height: 512, metres: 0.04, wgsl: HELPERS + `fn bake_soft_fabric( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_fabricH', '0.5', 512 ) }}` },
	{ label: 'quilt', width: 512, height: 512, metres: 0.6, wgsl: HELPERS + `fn bake_soft_quilt( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_quiltH', '0.5', 512 ) }}` },
];

const wgsl = CUSHION_WGSL + /* wgsl */`
// stored slope back to metres per metre
fn soft_slope( t: vec4f ) -> vec2f { return ( t.xy - 0.5 ) * 2.0; }
// a 0..1 line of half width w at distance d, box filtered over the footprint, and the fraction of the pixel it would
// cover once it is smaller than a pixel ( so distant threads become their mean tone, not sparkle )
fn soft_line( d: f32, w: f32, fp: f32 ) -> f32 {
	let aa = max( fp * 0.75, 1e-5 );
	return 1.0 - smoothstep( w - aa, w + aa, d );
}
fn soft_fade( size: f32, fp: f32 ) -> f32 { return 1.0 - smoothstep( size * 0.6, size * 2.0, fp ); }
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

fn surf_soft( c: SurfCtx ) -> Surf {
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
	if ( v > 8.5 || ( v > 0.5 && v < 3.5 ) || ( v > 6.5 && v < 7.5 ) ) {
		// ---- the room modules' furnishings
		let la = abs( ln );
		let top = la.y >= max( la.x, la.z );
		// the face's own plane in the part's upright frame; grain and weave run along its first axis
		let fuv = select( select( lp.xy, lp.zy, la.x >= la.z ), lp.xz, top );
		let wr = vec2f( mx_noise_float3( c.hull * vec3f( 9.0, 14.0, 9.0 ) ), mx_noise_float3( c.hull * vec3f( 9.0, 14.0, 9.0 ) + 4.0 ) );
		if ( v < 2.5 ) {
			// woven textiles: a coarse wool throw ( 1 ) or fine cotton ( 2 ), both creased
			let blanket = v < 1.5;
			let F = sxTexUV( t_soft_fabric, fuv, c, select( 0.04, 0.12, blanket ) );
			let weaveVis = 1.0 - smoothstep( select( 0.0015, 0.004, blanket ), select( 0.006, 0.015, blanket ), fp );
			let pick = hash21( floor( c.hull.xz / 1.1 ) + vec2f( 2.0, 9.0 ) );
			let wool = select( select( vec3f( 0.09, 0.10, 0.05 ), vec3f( 0.20, 0.07, 0.035 ), pick > 0.66 ), vec3f( 0.035, 0.055, 0.11 ), pick < 0.4 );
			var alb = select( vec3f( 0.56, 0.54, 0.5 ), wool, blanket ) * ( 1.0 + 0.3 * ( F.a - 0.5 ) * weaveVis );
			// a woven band near the ends of a throw
			let bandT = abs( fract( fuv.x / 0.9 ) - 0.5 );
			alb = mix( alb, alb * vec3f( 1.6, 1.45, 1.2 ), select( 0.0, ( 1.0 - smoothstep( 0.4, 0.405, bandT ) ) * smoothstep( 0.37, 0.375, bandT ), blanket ) );
			slope = soft_slope( F ) * weaveVis * select( 0.5, 0.8, blanket ) + wr * select( 0.06, 0.04, blanket );
			s.albedo = alb;
			s.rough = 0.95;
			s.ao = mix( 0.75, 1.0, F.b );
		} else if ( v < 3.5 ) {
			let w = sxWood( fuv.x, fuv.y, floor( c.hull.x * 1.3 ) + floor( c.hull.z * 1.7 ) * 5.0, select( 0.0, 1.0, c.zone == 4.0 ), fp );
			let rub = smoothstep( 0.05, 0.25, soft_edge( ln ).x );
			s.albedo = w.xyz * ( 1.0 + 0.2 * rub );
			s.rough = clamp( 0.4 + 0.2 * ( 1.0 - w.w ) - 0.1 * rub, 0.2, 0.8 );
			slope = vec2f( 0.0, ( w.w - 0.5 ) * 0.04 ) * ( 1.0 - smoothstep( 0.0005, 0.002, fp ) );
		} else if ( v < 7.5 ) {
			let speck = smoothstep( 0.72, 0.9, mx_noise_float3( c.hull * 260.0 ) * 0.5 + 0.5 ) * ( 1.0 - smoothstep( 0.0006, 0.003, fp ) );
			s.albedo = vec3f( 0.62, 0.6, 0.56 ) * ( 1.0 - 0.25 * speck );
			s.rough = 0.3 + 0.1 * ( mx_noise_float3( c.hull * 6.0 ) * 0.5 + 0.5 );
		} else {
			let L = sxTexUV( t_soft_leather, fuv, c, 0.12 );
			let e = soft_edge( ln );
			let pipe = smoothstep( 0.2, 0.26, e.x );
			slope = soft_slope( L ) * 0.25 * ( 1.0 - smoothstep( 0.003, 0.012, fp ) ) + wr * 0.015;
			s.albedo = vec3f( 0.035, 0.13, 0.13 ) * ( 0.9 + 0.2 * L.a ) * ( 1.0 - 0.15 * pipe );
			s.rough = clamp( 0.42 + 0.1 * ( 1.0 - L.b ) - 0.05 * pipe, 0.25, 0.8 );
			s.ao = mix( 0.7, 1.0, L.b );
		}
	} else if ( v > 7.5 ) {
		// ---- quilted insulation: woven cloth over diamond-quilted panels
		let Q = sxTexUV( t_soft_quilt, c.uv + 0.3, c, 0.6 );
		let F = sxTex( t_soft_fabric, c, 0.04 );
		let cell = floor( c.uv / 0.6 );
		let ph = hash21( cell + vec2f( 3.0, 17.0 ) );
		let puff = mix( 0.8, 1.15, ph );
		var pillowCav = 1.0;
		// the weave fades out before its 0.5 mm threads alias ( grazing angles stretch the footprint )
		let weaveVis = 1.0 - smoothstep( 0.0015, 0.006, fp );
		slope = soft_slope( Q ) + soft_slope( F ) * 0.55 * weaveVis;
		// analytic stitching along the quilting lattice and round the border, 4.5 mm stitches, 1 mm thread
		let P = fract( c.uv / 0.6 ) * 0.6;
		let dE = min( min( P.x, 0.6 - P.x ), min( P.y, 0.6 - P.y ) );
		let q = P - 0.03;
		let a = ( q.x + q.y ) / 0.18; let b = ( q.x - q.y ) / 0.18;
		let k = 0.18 * 0.70710678;
		let da = ( 0.5 - abs( fract( a ) - 0.5 ) ) * k;
		let db = ( 0.5 - abs( fract( b ) - 0.5 ) ) * k;
		let insideQ = step( 0.03, dE );
		let dashA = soft_line( abs( fract( b * k / 0.0045 ) - 0.5 ) * 0.0045, 0.0016, fp );
		let dashB = soft_line( abs( fract( a * k / 0.0045 ) - 0.5 ) * 0.0045, 0.0016, fp );
		let along = select( P.y, P.x, abs( P.y - 0.3 ) > abs( P.x - 0.3 ) );
		let dashE = soft_line( abs( fract( along / 0.0045 ) - 0.5 ) * 0.0045, 0.0016, fp );
		var st = max( soft_line( da, 0.0005, fp ) * dashA, soft_line( db, 0.0005, fp ) * dashB ) * insideQ;
		st = max( st, soft_line( abs( dE - 0.022 ), 0.0005, fp ) * dashE );
		st *= soft_fade( 0.001, fp );
		// tufts where the quilting lines cross: a small pulled dimple with a 6 mm radius
		let tuft = exp( - ( da * da + db * db ) / ( 0.0055 * 0.0055 ) ) * insideQ;
		let oa = fract( a + 0.5 ) - 0.5; let ob = fract( b + 0.5 ) - 0.5;
		let off = vec2f( oa + ob, oa - ob ) * 0.09; // metres from the crossing
		slope += off * ( 2.0 * 0.002 / ( 0.0055 * 0.0055 ) ) * tuft;
		// pillows: sin sin over the diamond lattice, 10 mm high, eased to flat at the border stitching
		{
			let fa = fract( a ); let fb = fract( b );
			let sa = sin( 3.14159265 * fa ); let sb = sin( 3.14159265 * fb );
			let inner = smoothstep( 0.024, 0.13, dE );
			let amp = 0.010 * puff * inner * ( 1.0 - smoothstep( 0.02, 0.08, fp ) );
			let dS = 3.14159265 / 0.18;
			let dpa = dS * cos( 3.14159265 * fa ) * sb;
			let dpb = dS * sa * cos( 3.14159265 * fb );
			// a = ( x + y ) / s, b = ( x - y ) / s over the panel's uv
			slope += vec2f( dpa + dpb, dpa - dpb ) * amp;
			pillowCav = mix( 0.75, 1.0, smoothstep( 0.0, 0.35, sa * sb ) * inner + ( 1.0 - inner ) * 0.8 );
		}
		let tone = mix( 0.96, 1.04, ph ) * ( 1.0 + 0.24 * ( F.a - 0.5 ) * weaveVis ) * ( 1.0 + 0.05 * mx_noise_float3( c.hull * vec3f( 0.35, 0.8, 0.35 ) ) );
		// warm graphite wool: the quilt is the crew lounge's upholstery now, a deep ground for the cognac seating
		var alb = vec3f( 0.135, 0.125, 0.115 ) * tone;
		alb = mix( alb, alb * vec3f( 1.04, 1.03, 0.98 ), ph * 0.4 );
		alb = mix( alb, vec3f( 0.3, 0.26, 0.2 ), st * 0.75 );
		// grime: dust settles on the lowest 0.35 m and in the seams; hands smudge 0.9 .. 1.4 m above the deck
		let above = c.p.y + 1.66;
		let dirty = select( 1.0, 2.0, c.room == 6.0 ) * select( 1.0, 0.5, c.room == 0.0 );
		let low = ( 1.0 - smoothstep( 0.02, 0.35, above ) ) * ( 0.6 + 0.4 * mx_noise_float3( c.hull * 6.0 ) );
		let hand = smoothstep( 0.85, 1.0, above ) * ( 1.0 - smoothstep( 1.3, 1.45, above ) ) * smoothstep( 0.15, 0.55, mx_noise_float3( c.hull * vec3f( 3.0, 1.5, 3.0 ) + 7.0 ) );
		let cav = Q.b * pillowCav * mix( 1.0, F.b, 0.35 );
		alb *= 1.0 - dirty * ( 0.14 * low + 0.1 * hand + 0.1 * ( 1.0 - Q.b ) );
		alb = mix( alb, alb * vec3f( 1.05, 1.0, 0.9 ), dirty * low * 0.5 );
		s.albedo = alb;
		s.rough = clamp( 0.8 + 0.12 * ( 1.0 - cav ) - 0.08 * st - 0.06 * hand * dirty, 0.6, 1.0 );
		s.ao = mix( 0.6, 1.0, cav ) * ( 1.0 - 0.2 * tuft );
	} else if ( v > 5.5 ) {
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
		// ---- leather: cognac on the lounge seating ( 0 ), charcoal on the chairs ( 4 )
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
		// lounge cushions and the aft bench: a 7 mm welt hugging every crease, a gutter, a top-stitch row 14 mm in, a domed crown
		var welt = 0.0; var row2 = 0.0; var gutter = 0.0;
		let cu = soft_cushion( c.hull, c.tilt );
		if ( chair < 0.5 && cu.found > 0.5 && flat > 0.5 ) {
			var ax = array<vec3f, 3>( vec3f( 1.0, 0.0, 0.0 ), vec3f( 0.0, 1.0, 0.0 ), vec3f( 0.0, 0.0, 1.0 ) );
			let an = abs( ln );
			let k = select( select( 2, 1, an.y >= an.z ), 0, an.x >= max( an.y, an.z ) );
			let iu = ( k + 1 ) % 3; let iv = ( k + 2 ) % 3;
			let q = cu.q;
			let H = cu.h - vec3f( cu.r );
			let du = H[ iu ] - abs( q[ iu ] ); let dv = H[ iv ] - abs( q[ iv ] );
			let useU = du < dv;
			let dE = max( min( du, dv ), 0.0 );
			let outDir = select( ax[ iv ] * sign( q[ iv ] ), ax[ iu ] * sign( q[ iu ] ), useU );
			let alongC = select( q[ iu ], q[ iv ], useU );
			let vis = soft_fade( 0.004, fp );
			// the welt: a round cord, its slope pointing out of the crease on the crease side
			let x = dE - 0.0035;
			welt = soft_line( x, 0.0035, fp ) * vis;
			var G = outDir * clamp( x / 0.0035, -1.0, 1.0 ) * 1.1 * welt;
			gutter = soft_line( dE - 0.0075, 0.0008, fp ) * soft_fade( 0.0016, fp );
			let dashC = soft_line( abs( fract( alongC / 0.0045 ) - 0.5 ) * 0.0045, 0.0016, fp );
			row2 = soft_line( dE - 0.014, 0.0005, fp ) * dashC * soft_fade( 0.0009, fp );
			// crown: 1.5 % of the smaller span, softer toward the welt
			let A = 0.015 * min( H[ iu ], H[ iv ] );
			let su = q[ iu ] / H[ iu ]; let sv = q[ iv ] / H[ iv ];
			G += ( ax[ iu ] * ( -2.0 * su / H[ iu ] ) * ( 1.0 - sv * sv ) + ax[ iv ] * ( -2.0 * sv / H[ iv ] ) * ( 1.0 - su * su ) ) * A;
			// puckering just inside the seams
			G += ( ax[ iu ] * wr.x + ax[ iv ] * wr.y ) * 0.03 * ( 1.0 - smoothstep( 0.0, 0.05, dE ) );
			G = soft_turn( G, c.tilt, 1.0 ); // back from the cushion's frame
			slope += vec2f( dot( G, c.t ), dot( G, c.b ) );
		}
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
		alb = mix( alb, vec3f( 0.44, 0.34, 0.23 ), row2 * 0.55 );
		alb *= ( 1.0 - 0.06 * welt ) * ( 1.0 - 0.22 * gutter );
		alb *= 1.0 - 0.92 * hole;
		s.albedo = alb;
		s.rough = clamp( mix( 0.5, 0.56, chair ) + 0.12 * ( 1.0 - L.b ) - 0.16 * wear - 0.08 * pipe + 0.2 * max( stitch, row2 ) - 0.1 * welt + 0.3 * hole, 0.25, 0.95 );
		s.ao = mix( 0.55, 1.0, L.b ) * ( 1.0 - 0.6 * hole ) * ( 1.0 - 0.15 * max( stitch, row2 ) ) * ( 1.0 - 0.25 * gutter );
	}
	// footprint: once the micro relief is sub-pixel, its slopes average out in the mips; let them fade so nothing shimmers
	s.nT = normalize( vec3f( - slope, 1.0 ) );
	return s;
}
`;

export const soft = { kind: 'soft', maps, wgsl };
export default soft;
