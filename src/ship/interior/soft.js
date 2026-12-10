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
//
// Maps ( all rgba8unorm, 1024 x 1024 with mips, 4 x 5.33 MiB = 21.3 MiB ):
//   leather  0.24 m  r, g: height slope ( 0.5 + slope * 0.5 ), b: cavity, a: tone ( 0.5 neutral )
//   fabric   0.04 m  plain weave, 80 threads each way ( 0.5 mm pitch ): same channel layout as leather
//   quilt    0.60 m  one quilted panel: pillows, welt cord, butt groove. r, g: slope ( 0.5 + slope * 0.5 ), b: cavity, a: unused
// The stitches, tuft dimples and perforations are drawn analytically in surf_soft, antialiased by the pixel footprint,
// so they stay crisp at 0.3 m and fade to their mean tone at distance.
//
// Real scale: pebble grain 1.6 mm, creases 7 mm, thread pitch 0.5 mm, stitches 4.5 mm long and 1 mm wide, perforations
// 1.2 mm on a 5 mm staggered grid, quilting diamonds 135 mm, welt cord 13 mm, panels 0.6 m.

const RES = 1024;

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
	var o: soft_H;
	let P = fract( uv ) * 0.6;
	let dE = min( min( P.x, 0.6 - P.x ), min( P.y, 0.6 - P.y ) );
	let Q = P - 0.03;
	let s = 0.135;
	let a = ( Q.x + Q.y ) / s; let b = ( Q.x - Q.y ) / s;
	let pil = pow( sat( sin( 3.14159265 * fract( a ) ) * sin( 3.14159265 * fract( b ) ) ), 0.62 );
	let inner = smoothstep( 0.024, 0.13, dE );
	let ripple = soft_pfbm( uv, 6, 81u );
	let cord = sqrt( max( 0.0, 0.0065 * 0.0065 - ( dE - 0.0095 ) * ( dE - 0.0095 ) ) );
	var h = 0.0025 + 0.0115 * pil * inner * ( 1.0 + 0.12 * ripple );
	h = max( h, 0.0035 + cord );
	h = mix( -0.006, h, smoothstep( 0.0015, 0.0032, dE ) );
	o.h = h;
	o.cav = sat( 0.4 + 0.6 * smoothstep( 0.0, 0.006, h ) ) * mix( 0.35, 1.0, smoothstep( 0.0015, 0.004, dE ) );
	o.tone = 0.5;
	return o;
}
`;

const encode = ( fnName, grad ) => /* wgsl */`
	let e = 1.0 / ${ RES }.0;
	let hx = ( ${ fnName }( uv + vec2f( e, 0.0 ) ).h - ${ fnName }( uv - vec2f( e, 0.0 ) ).h ) / ( 2.0 * e * m );
	let hy = ( ${ fnName }( uv + vec2f( 0.0, e ) ).h - ${ fnName }( uv - vec2f( 0.0, e ) ).h ) / ( 2.0 * e * m );
	let c = ${ fnName }( uv );
	return vec4f( sat( 0.5 + hx * ${ grad } ), sat( 0.5 + hy * ${ grad } ), sat( c.cav ), sat( c.tone ) );
`;

const maps = [
	{ label: 'leather', width: RES, height: RES, metres: 0.24, wgsl: HELPERS + `fn bake_soft_leather( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_leatherH', '0.5' ) }}` },
	{ label: 'fabric', width: RES, height: RES, metres: 0.04, wgsl: HELPERS + `fn bake_soft_fabric( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_fabricH', '0.5' ) }}` },
	{ label: 'quilt', width: RES, height: RES, metres: 0.6, wgsl: HELPERS + `fn bake_soft_quilt( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'soft_quiltH', '0.5' ) }}` },
];

const wgsl = /* wgsl */`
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
	if ( v > 7.5 ) {
		// ---- quilted insulation: woven cloth over diamond-quilted panels
		let Q = sxTex( t_soft_quilt, c, 0.6 );
		let F = sxTex( t_soft_fabric, c, 0.04 );
		let cell = floor( c.uv / 0.6 );
		let ph = hash21( cell + vec2f( 3.0, 17.0 ) );
		let puff = mix( 0.8, 1.15, ph );
		slope = soft_slope( Q ) * puff + soft_slope( F ) * 0.55;
		// analytic stitching along the quilting lattice and round the border, 4.5 mm stitches, 1 mm thread
		let P = fract( c.uv / 0.6 ) * 0.6;
		let dE = min( min( P.x, 0.6 - P.x ), min( P.y, 0.6 - P.y ) );
		let q = P - 0.03;
		let a = ( q.x + q.y ) / 0.135; let b = ( q.x - q.y ) / 0.135;
		let k = 0.135 * 0.70710678;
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
		let off = vec2f( oa + ob, oa - ob ) * 0.0675; // metres from the crossing
		slope += off * ( 2.0 * 0.003 / ( 0.0055 * 0.0055 ) ) * tuft;
		let tone = mix( 0.94, 1.06, ph ) * ( 0.86 + 0.28 * F.a );
		var alb = vec3f( 0.31, 0.315, 0.315 ) * tone;
		alb = mix( alb, alb * vec3f( 1.04, 1.03, 0.98 ), ph * 0.4 );
		alb = mix( alb, vec3f( 0.42, 0.41, 0.39 ), st * 0.75 );
		// grime: dust settles on the lowest 0.35 m and in the seams; hands smudge 0.9 .. 1.4 m above the deck
		let above = c.p.y + 1.66;
		let dirty = select( 1.0, 2.0, c.room == 6.0 ) * select( 1.0, 0.5, c.room == 0.0 );
		let low = ( 1.0 - smoothstep( 0.02, 0.35, above ) ) * ( 0.6 + 0.4 * mx_noise_float3( c.hull * 6.0 ) );
		let hand = smoothstep( 0.85, 1.0, above ) * ( 1.0 - smoothstep( 1.3, 1.45, above ) ) * smoothstep( 0.15, 0.55, mx_noise_float3( c.hull * vec3f( 3.0, 1.5, 3.0 ) + 7.0 ) );
		let cav = Q.b * mix( 1.0, F.b, 0.35 );
		alb *= 1.0 - dirty * ( 0.14 * low + 0.1 * hand + 0.18 * ( 1.0 - Q.b ) );
		alb = mix( alb, alb * vec3f( 1.05, 1.0, 0.9 ), dirty * low * 0.5 );
		s.albedo = alb;
		s.rough = clamp( 0.86 + 0.08 * ( 1.0 - cav ) - 0.05 * st - 0.06 * hand * dirty, 0.6, 1.0 );
		s.ao = mix( 0.35, 1.0, cav ) * ( 1.0 - 0.35 * tuft );
	} else if ( v > 5.5 ) {
		// ---- bead-blasted satin aluminium: fine isotropic satin, a faint machining direction, rubbed bright edges
		let L = sxTex( t_soft_leather, c, 0.05 );
		let e = soft_edge( c.n );
		let rub = smoothstep( 0.05, 0.25, e.x );
		slope = soft_slope( L ) * 0.12 * ( 1.0 - rub );
		s.albedo = vec3f( 0.58, 0.59, 0.6 ) * ( 0.94 + 0.1 * L.a );
		s.metal = 1.0;
		s.rough = clamp( 0.38 + 0.08 * ( L.a - 0.5 ) - 0.12 * rub, 0.2, 0.6 );
		s.ao = mix( 0.85, 1.0, L.b );
	} else if ( v > 4.5 ) {
		// ---- moulded soft-touch composite shell: stipple grain ( the leather pebbles shrunk to 0.5 mm ), edges hand polished
		let L = sxTex( t_soft_leather, c, 0.075 );
		let e = soft_edge( c.n );
		let rub = smoothstep( 0.06, 0.26, e.x ) * smoothstep( -0.2, 0.4, mx_noise_float3( c.p * 9.0 ) );
		slope = soft_slope( L ) * 0.32 * ( 1.0 - 0.6 * rub );
		s.albedo = vec3f( 0.11, 0.115, 0.12 ) * ( 0.9 + 0.2 * L.a ) * ( 1.0 + 0.25 * rub );
		s.rough = clamp( 0.62 + 0.1 * ( 1.0 - L.b ) - 0.2 * rub, 0.3, 0.9 );
		s.ao = mix( 0.7, 1.0, L.b );
	} else {
		// ---- leather: cognac on the lounge seating ( 0 ), charcoal on the chairs ( 4 )
		let chair = step( 3.5, v );
		let L = sxTex( t_soft_leather, c, 0.24 );
		let e = soft_edge( c.n );
		let flat = 1.0 - smoothstep( 0.008, 0.03, e.x );
		// bevel: piping cord at the middle, a row of top stitching 20 degrees in from each face
		let pipe = smoothstep( 0.2, 0.26, e.x );
		let along = soft_axisCoord( c.p, e.y );
		let dash = soft_line( abs( fract( along / 0.0042 ) - 0.5 ) * 0.0042, 0.0015, fp );
		let stitch = soft_line( abs( e.x - 0.062 ), 0.0045, fp * 14.0 ) * dash * soft_fade( 0.0009, fp );
		// the seating faces sag and crease where people sit and lean ( 2 .. 3 cm wrinkles ), the lounge more than the chair
		let sitFace = smoothstep( 0.7, 0.9, c.n.y ) + smoothstep( 0.7, 0.9, abs( c.n.z ) ) * 0.6;
		let wq = c.hull * vec3f( 26.0, 40.0, 26.0 );
		let w0 = mx_noise_float3( wq );
		let wr = vec2f( mx_noise_float3( wq + vec3f( 0.25, 0.0, 0.0 ) ) - w0, mx_noise_float3( wq + vec3f( 0.0, 0.0, 0.25 ) ) - w0 ) * 4.0;
		let wear = sat( ( 0.45 * pipe + 0.35 * sitFace * flat ) * ( 0.55 + 0.9 * ( mx_noise_float3( c.hull * 11.0 + 3.0 ) * 0.5 + 0.5 ) ) ) * mix( 1.0, 0.55, chair );
		slope = soft_slope( L ) * ( 1.0 - 0.55 * wear ) * ( 1.0 - 0.5 * pipe ) + wr * sitFace * flat * mix( 0.035, 0.018, chair );
		// perforated inserts on the flat faces of the chair pads ( not the bolsters of the pilot chair ): 1.2 mm on a 5 mm staggered grid
		let pilotBolster = step( 0.29, abs( c.p.x ) ) * step( abs( c.p.z ), 1.0 ) * step( abs( c.p.x ), 0.6 );
		let insert = chair * flat * ( 1.0 - pilotBolster );
		let pitch = 0.005;
		let g = c.uv / pitch;
		let row = floor( g.y );
		let hc = vec2f( fract( g.x + 0.5 * ( row - 2.0 * floor( row * 0.5 ) ) ) - 0.5, fract( g.y ) - 0.5 ) * pitch;
		let hole0 = soft_line( length( hc ), 0.0006, fp );
		let cover = 3.14159 * 0.0006 * 0.0006 / ( pitch * pitch );
		let hole = mix( cover, hole0, soft_fade( 0.0012, fp ) ) * insert;
		slope += hc / pitch * 0.6 * hole0 * insert * soft_fade( 0.0012, fp );
		let lounge = vec3f( 0.34, 0.185, 0.1 );
		let dark = vec3f( 0.15, 0.15, 0.158 );
		let cushion = 0.5 + 0.5 * mx_noise_float3( c.hull * 1.3 + 11.0 );
		var alb = mix( lounge * mix( 0.93, 1.07, cushion ), dark, chair ) * ( 0.82 + 0.36 * L.a );
		// burnished wear: lighter, less saturated, smoother; the piping a shade darker and glossier
		alb = mix( alb, alb * vec3f( 1.35, 1.28, 1.2 ), wear * mix( 0.6, 0.35, chair ) );
		alb *= 1.0 - 0.18 * pipe;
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
`;

export const soft = { kind: 'soft', maps, wgsl };
export default soft;
