// Metal panels of the Asterline 07 interior: bulkheads, walls, ceiling plates, frames and the sliding doors.
//
// Surface kind `metal_panel` for the surface system in ./surface.js. Variants ( core routes them ):
//   0  painted wall / bulkhead      1  ceiling plate      2  frame or rib, bare brushed steel      3  door or hatch, brushed
//   4  cabinetry ( the frame mesh's furniture in the quarters, galley and mess; ShipMaterials routes it )
//
// The lived-in rooms ( SurfCtx.zone 4 quarters, 5 head, 6 galley, 7 mess ) leave plate behind: metal_habitat gives their walls
// ( 0 ), ceilings ( 1 ) and cabinetry ( 4 ) wood, tile, laminate and acoustic finishes. Engineering ( zone 8 ) keeps plate in a
// machinery green-grey with a yellow safety band. The door skin ( 3 ) carries no seams of its own: the door material draws its
// panel lines in the leaf's frame.
//
// Two layers, so the walls hold up at 0.5 m and still read cleanly across a room:
//
//   analytic, in surf_metal_panel: the panel layout ( seams on a real grid: a brushed steel kick plate to 0.30 m, the main
//     panel to 1.40 m, upper panels every 0.80 m; columns 0.90 m ), domed rivets ( 6 mm, 32 mm pitch ) in rows 16 mm off the
//     horizontal seams, countersunk screws ( 8 mm, Phillips / hex / torx, a few turned out or missing ) 22 mm off the
//     vertical seams and in the corners, paint chips that crowd seams and fasteners, grime in the cavities, rust streaks
//     under fasteners in the working rooms.  Everything small fades by the pixel footprint to its mean, so it never sparkles.
//
//   baked, repeating ( GPU fullscreen passes, once, mipmapped; about 16.8 MiB with mips ):
//     micro_n  0.5 m tile, 1024²  pit slope ( rg ), pit cavity ( b ), chip-shape noise ( a )                 0.49 mm a texel
//     micro_m  0.5 m tile, 1024²  brushed streaks ( r ), scratch lines ( g ), fingerprints / smears ( b ), corrosion specks ( a )
//     macro    4 m tile,  1024²   paint tone drift ( r ), grime blotches ( g ), vertical drip streaks ( b ), wear field ( a )
//   Each panel reads the micro tiles at its own offset, so a repeat never lines up across a seam.
//
// Units: metres throughout.  Height h is metres out of the surface; the normal is nT = normalize( -dh/du, -dh/dv, 1 ).

import { DOORS } from '../ShipDoors.js';

export const METAL_MICRO_M = 0.5;
export const METAL_HAB_M = 1.0;
// the door portals ( hull x, z, half width, 1 when the leaves lie in an x plane ), for the hand wear beside the jambs
const DOOR_N = DOORS.length;
const DOOR_WGSL = `const METAL_DOORS = array<vec4f, ${ DOOR_N }>( ${ DOORS.map( ( d ) => `vec4f( ${ d.x.toFixed( 4 ) }, ${ d.z.toFixed( 4 ) }, ${ ( d.width / 2 ).toFixed( 4 ) }, ${ d.axis === 'x' ? '1.0' : '0.0' } )` ).join( ', ' ) } );`;
export const METAL_MACRO_M = 4.0;
const MICRO_GRAD = 1.0; // slope ( m/m ) to channel: 0.5 + slope * MICRO_GRAD

// ---- shared bake helpers: periodic value noise on a `per` lattice across the 0..1 tile
const BAKE_COMMON = /* wgsl */`
fn metal_lat( c: vec2i, per: vec2i ) -> f32 {
	let w = vec2u( u32( ( ( c.x % per.x ) + per.x ) % per.x ), u32( ( ( c.y % per.y ) + per.y ) % per.y ) );
	return hashU( w.x * 7919u + 13u, w.y * 104729u + 7u );
}
// value noise, -1..1, period 1 in uv with per.x by per.y cells
fn metal_pn( uv: vec2f, per: vec2i ) -> f32 {
	let q = uv * vec2f( per );
	let i = vec2i( floor( q ) );
	let u = fract( q );
	let s = u * u * ( 3.0 - 2.0 * u );
	return mix( mix( metal_lat( i, per ), metal_lat( i + vec2i( 1, 0 ), per ), s.x ),
		mix( metal_lat( i + vec2i( 0, 1 ), per ), metal_lat( i + vec2i( 1, 1 ), per ), s.x ), s.y ) * 2.0 - 1.0;
}
fn metal_fbm( uv: vec2f, base: i32 ) -> f32 {
	let b = vec2i( base );
	return metal_pn( uv, b ) * 0.5 + metal_pn( uv + 0.31, b * 2 ) * 0.27 + metal_pn( uv + 0.57, b * 4 ) * 0.15 + metal_pn( uv + 0.83, b * 8 ) * 0.08;
}
// hash of a wrapped lattice cell
fn metal_cellH( c: vec2i, per: i32, salt: u32 ) -> vec4f {
	let w = vec2u( u32( ( ( c.x % per ) + per ) % per ), u32( ( ( c.y % per ) + per ) % per ) );
	let a = ( w.x * 73856093u ) ^ ( w.y * 19349663u ) ^ salt;
	return vec4f( hashU( a, 1u ), hashU( a, 2u ), hashU( a, 3u ), hashU( a, 4u ) );
}
`;

// micro_n: pitting. Pits are small craters ( 0.15 to 0.6 mm radius, up to 0.12 mm deep ) on a 1.25 mm cell lattice, gathered
// into clusters by low-frequency noise so most of a panel is clean and a few patches are peppered.
const MICRO_N = BAKE_COMMON + /* wgsl */`
const METAL_PIT_PER: i32 = 400;
fn metal_pitCluster( uv: vec2f ) -> f32 {
	return smoothstep( 0.05, 0.55, metal_fbm( uv, 3 ) * 0.8 + metal_pn( uv, vec2i( 24 ) ) * 0.35 );
}
fn metal_pitH( uv: vec2f ) -> f32 {
	let q = uv * f32( METAL_PIT_PER );
	let i = vec2i( floor( q ) );
	var h = 0.0;
	let cl = metal_pitCluster( uv );
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let r = metal_cellH( c, METAL_PIT_PER, 0x51u );
			let keep = step( r.z, 0.04 + 0.5 * cl );
			let centre = vec2f( c ) + 0.2 + 0.6 * r.xy;
			let rad = ( 0.15 + 0.45 * r.w * r.w ) / ( 0.5 / f32( METAL_PIT_PER ) * 1000.0 ); // mm to cells ( a cell is 1.25 mm )
			let d = length( q - centre ) / rad;
			// crater: a bowl with a faint raised lip
			let bowl = - ( 1.0 - d * d ) * step( d, 1.0 );
			let lip = 0.18 * exp( - ( d - 1.1 ) * ( d - 1.1 ) / 0.04 );
			h += keep * ( bowl + lip ) * ( 0.04 + 0.08 * r.w ) * 0.001;
		}
	}
	return h;
}
fn bake_metal_panel_micro_n( uv: vec2f, m: f32 ) -> vec4f {
	let e = 1.0 / 1024.0;
	let hx = ( metal_pitH( uv + vec2f( e * 0.5, 0.0 ) ) - metal_pitH( uv - vec2f( e * 0.5, 0.0 ) ) ) / ( e * m );
	let hy = ( metal_pitH( uv + vec2f( 0.0, e * 0.5 ) ) - metal_pitH( uv - vec2f( 0.0, e * 0.5 ) ) ) / ( e * m );
	let h = metal_pitH( uv );
	let cav = sat( - h / 0.00008 );
	// chip shapes: ragged fbm from about 2 mm to 30 mm
	let chip = 0.5 + 0.5 * ( metal_fbm( uv, 16 ) * 0.45 + metal_fbm( uv + 0.5, 64 ) * 0.55 );
	return vec4f( sat( 0.5 + hx * ${ MICRO_GRAD.toFixed( 3 ) } ), sat( 0.5 + hy * ${ MICRO_GRAD.toFixed( 3 ) } ), cav, sat( chip ) );
}
`;

// micro_m: brushed grain, scratches, fingerprints and smears, corrosion specks
const MICRO_M = BAKE_COMMON + /* wgsl */`
// thin straight scratches: one segment per 31 mm cell, mostly near horizontal, each 10 to 60 mm long
fn metal_scratch( uv: vec2f ) -> f32 {
	let per = 16;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	var s = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let r = metal_cellH( c, per, 0x9au );
			if ( r.w > 0.45 ) { continue; }
			let a = ( r.z - 0.5 ) * select( 0.5, 3.1, r.w < 0.1 );
			let dir = vec2f( cos( a ), sin( a ) );
			let len = 0.3 + 1.6 * r.y * r.y;
			let o = vec2f( c ) + r.xy;
			let t = clamp( dot( q - o, dir ), - len, len );
			let d = length( q - o - dir * t ) * ( 31.25 ); // to mm
			let taper = 1.0 - abs( t ) / len;
			s = max( s, exp( - d * d / 0.03 ) * taper * ( 0.4 + 0.6 * r.x ) );
		}
	}
	return s;
}
// oval prints about 11 x 15 mm with a mottled ridge pattern, scattered sparsely; plus broad greasy smears
fn metal_prints( uv: vec2f ) -> f32 {
	let per = 14;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	var s = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let r = metal_cellH( c, per, 0x3cu );
			if ( r.w > 0.4 ) { continue; }
			let o = vec2f( c ) + 0.25 + 0.5 * r.xy;
			let a = r.z * 6.283;
			let l = rotate2( ( q - o ) * 35.7, a ); // to mm ( a cell is 35.7 mm )
			let d = length( l / vec2f( 5.5, 7.5 ) );
			let ridge = 0.65 + 0.35 * sin( length( l / vec2f( 1.0, 1.35 ) ) * 12.0 + r.w * 20.0 );
			s = max( s, ( 1.0 - smoothstep( 0.6, 1.0, d ) ) * ridge );
		}
	}
	let smear = smoothstep( 0.15, 0.6, metal_fbm( uv * vec2f( 1.0, 1.0 ) + 0.2, 4 ) );
	return max( s, smear * 0.6 );
}
fn metal_specks( uv: vec2f ) -> f32 {
	let per = 220;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	let cl = smoothstep( 0.1, 0.6, metal_fbm( uv + 0.7, 4 ) );
	var s = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let r = metal_cellH( c, per, 0x77u );
			if ( r.z > 0.03 + 0.35 * cl ) { continue; }
			let o = vec2f( c ) + 0.2 + 0.6 * r.xy;
			let rad = ( 0.3 + 1.3 * r.w * r.w ) / 2.27; // mm to cells ( a cell is 2.27 mm )
			let d = length( q - o ) / rad;
			s = max( s, ( 1.0 - smoothstep( 0.5, 1.0, d ) ) * ( 0.5 + 0.5 * r.w ) );
		}
	}
	return s;
}
fn bake_metal_panel_micro_m( uv: vec2f, m: f32 ) -> vec4f {
	// brushing runs along u: long streaks, a fine and a coarse band
	let b = 0.5 + 0.30 * metal_pn( uv, vec2i( 6, 900 ) ) + 0.15 * metal_pn( uv + 0.3, vec2i( 2, 260 ) ) + 0.05 * metal_pn( uv, vec2i( 24, 1024 ) );
	return vec4f( sat( b ), sat( metal_scratch( uv ) ), sat( metal_prints( uv ) ), sat( metal_specks( uv ) ) );
}
`;

// macro: low-frequency life over 4 m: paint tone drift, grime blotches, drip streaks, the wear field that places chips
const MACRO = BAKE_COMMON + /* wgsl */`
fn bake_metal_panel_macro( uv: vec2f, m: f32 ) -> vec4f {
	let tone = 0.5 + 0.5 * metal_fbm( uv, 3 );
	let grime = smoothstep( -0.1, 0.6, metal_fbm( uv + 0.41, 5 ) * 0.8 + metal_pn( uv, vec2i( 40 ) ) * 0.25 );
	// drips run down v ( walls: up is +v, so the streaks hang from features above )
	let drip = smoothstep( 0.2, 0.8, 0.5 + 0.5 * metal_pn( uv, vec2i( 90, 3 ) ) ) * smoothstep( -0.2, 0.5, metal_pn( uv + 0.13, vec2i( 7, 5 ) ) );
	let wear = 0.5 + 0.5 * ( metal_fbm( uv + 0.77, 6 ) * 0.7 + metal_pn( uv, vec2i( 64 ) ) * 0.3 );
	return vec4f( sat( tone ), sat( grime ), sat( drip ), sat( wear ) );
}
`;

// hab: the lived-in rooms' finishes, 1 m tile ( read at many scales: every channel is periodic noise ). r and g two
// independent fine mottles ( 4 to 30 mm at 1 m: orange peel, glaze waviness, heather, speckle; read as a pair they stand in
// for a slope ), b a broad cloud ( 60 to 500 mm ), a worm-like fissures of a mineral-fibre ceiling tile
const HAB = BAKE_COMMON + /* wgsl */`
fn metal_mottle( uv: vec2f, o: f32 ) -> f32 {
	return metal_pn( uv + o, vec2i( 32 ) ) * 0.35 + metal_pn( uv + o + 0.21, vec2i( 64 ) ) * 0.3 + metal_pn( uv + o + 0.43, vec2i( 128 ) ) * 0.22 + metal_pn( uv + o + 0.65, vec2i( 256 ) ) * 0.13;
}
fn bake_metal_panel_hab( uv: vec2f, m: f32 ) -> vec4f {
	let r = 0.5 + 0.5 * metal_mottle( uv, 0.0 );
	let g = 0.5 + 0.5 * metal_mottle( uv, 0.5 );
	let b = 0.5 + 0.5 * metal_fbm( uv + 0.29, 2 );
	let n = metal_pn( uv, vec2i( 24 ) ) * 0.6 + metal_pn( uv + 0.37, vec2i( 60 ) ) * 0.3 + metal_pn( uv + 0.71, vec2i( 150 ) ) * 0.1;
	let fis = ( 1.0 - smoothstep( 0.0, 0.04, abs( n ) ) ) * smoothstep( -0.3, 0.3, metal_pn( uv + 0.13, vec2i( 8 ) ) + 0.15 );
	// pin perforations punched among the fissures, about 1.5 mm, on a loose 12 mm scatter
	let pq = uv * 80.0;
	let pc = vec2i( floor( pq ) );
	let pr = metal_cellH( pc, 80, 0x2du );
	let pin = ( 1.0 - smoothstep( 0.7, 1.0, length( pq - vec2f( pc ) - 0.25 - 0.5 * pr.xy ) / 0.09 ) ) * step( pr.z, 0.7 );
	return vec4f( sat( r ), sat( g ), sat( b ), sat( max( fis, pin ) ) );
}
`;

// ---- the surface function ( runs in non-uniform control flow: only sxTex / sxTexUV, no derivatives )
const SURF = /* wgsl */`
const METAL_FLOOR_Y: f32 = -1.66;
const METAL_BARE: f32 = 1.0;

struct MetalLay {
	d: vec2f,     // signed distance ( u, v ) to the nearest vertical / horizontal seam, metres ( + from the low edge, - from the high )
	q: vec2f,     // position inside the panel from its low corner, metres
	size: vec2f,  // the panel's size, metres
	id: vec2f,
	band: f32,
}

// panel layout by variant. uv: metres on the face; hf: height above the floor ( walls: v and hf run together )
fn metal_layout( uv: vec2f, hf: f32, variant: i32, room: f32 ) -> MetalLay {
	var o: MetalLay;
	if ( variant == 1 || variant == 3 ) {
		// ceiling plates 1.2 x 0.6 m; door skins one sheet ( the door material draws the leaf's own panel lines )
		let cell = select( vec2f( 1.2, 0.6 ), vec2f( 9.0, 9.0 ), variant == 3 );
		let k = floor( uv / cell );
		o.q = uv - k * cell;
		o.size = cell;
		o.id = k;
		o.band = select( 9.0, 8.0, variant == 3 );
	} else {
		// walls: columns 0.9 m ( offset per room so rooms do not share a seam line ), bands by height above the floor:
		// kick plate 0 to 0.30 m, main panel to 1.40 m, then 0.80 m panels
		let w = 0.9;
		let off = fract( room * 0.37 ) * w;
		let ku = floor( ( uv.x + off ) / w );
		var lo = 0.0; var hi = 0.30; var band = 0.0;
		if ( hf >= 0.30 ) { lo = 0.30; hi = 1.40; band = 1.0; }
		if ( hf >= 1.40 ) { let k = floor( ( hf - 1.40 ) / 0.8 ); lo = 1.40 + k * 0.8; hi = lo + 0.8; band = 2.0 + k; }
		if ( hf < 0.0 ) { lo = - 0.30; hi = 0.0; band = - 1.0; }
		o.q = vec2f( uv.x + off - ku * w, hf - lo );
		o.size = vec2f( w, hi - lo );
		o.id = vec2f( ku, band );
		o.band = band;
	}
	o.d = select( o.q - o.size, o.q, o.q < o.size * 0.5 );
	return o;
}

struct MetalF { h: f32, cav: f32, bare: f32, hole: f32, near: f32, below: f32, head: f32 }

// one fastener. l: offset from its centre ( metres, u / v ); kind 0 rivet, 1 screw; r: its hash; fp: footprint
// soft: 1 where the plate's paint has been laid over the rivets ( a fillet round the dome, its rim filled )
fn metal_fastener( l: vec2f, kind: i32, r: vec4f, fp: f32, soft: f32 ) -> MetalF {
	var o: MetalF;
	let rr = length( l );
	// kinds: 0 rivet 6 mm, 1 countersunk screw 8 mm, 2 structural rivet 9 mm, 3 hex bolt 10 mm on a 13 mm washer
	var R = 0.003;
	if ( kind == 1 ) { R = 0.004; }
	if ( kind == 2 ) { R = 0.0045; }
	if ( kind == 3 ) { R = 0.0065; }
	o.near = 1.0 - smoothstep( R, R + 0.006, rr );
	// rust drip hangs below ( -v ) a fastener: narrow, fading over 60 mm
	let dn = - l.y;
	o.below = step( 0.0, dn ) * exp( - l.x * l.x / ( 0.0012 * 0.0012 * ( 1.0 + dn * 120.0 ) ) ) * exp( - dn / 0.05 ) * step( R * 0.6, dn );
	if ( rr > R + 0.0012 + fp ) { return o; }
	let aa = max( fp, 0.0001 );
	let fadeS = 1.0 - smoothstep( 0.0004, 0.0016, fp ); // sub-mm recess detail
	let fadeM = 1.0 - smoothstep( R * 0.45, R * 1.5, fp );  // the head itself, kept to about two pixels across
	if ( kind == 0 || kind == 2 ) {
		// domed universal rivet, its height 0.3 of its radius
		let t = sat( rr / ( R * ( 1.0 + 0.3 * soft ) ) );
		let dome = max( 1.0 - t * t, 0.0 );
		o.h = R * 0.3 * mix( sqrt( dome ), dome * dome * 1.15, soft ) * fadeM;
		o.cav = ( 1.0 - smoothstep( 0.0, aa * 1.5, abs( rr - R ) ) ) * 0.6 * fadeM * ( 1.0 - 0.8 * soft );
		return o;
	}
	if ( kind == 3 ) {
		// hex bolt: a 13 mm washer 1 mm proud, a hex head 8.6 mm across flats 3.5 mm proud with a chamfered top
		let q = rotate2( l, r.y * 1.047 );
		let a = abs( q );
		let hx = max( a.x * 0.866 + a.y * 0.5, a.y );
		let washer = 1.0 - smoothstep( R - aa, R + aa, rr );
		let hexm = 1.0 - smoothstep( 0.0043 - aa, 0.0043 + aa, hx );
		let cham = 1.0 - smoothstep( 0.0032, 0.0043, hx ) * 0.3;
		o.h = ( 0.001 * washer + 0.0025 * hexm * cham ) * fadeM;
		o.cav = ( 1.0 - smoothstep( 0.0, aa * 1.5, abs( rr - R ) ) ) * 0.7 * fadeM;
		o.head = washer;
		o.bare = washer * step( r.w, 0.5 );
		return o;
	}
	// countersunk screw, 8 mm head; r.x picks the drive, r.y the angle, r.z turned out / missing, r.w > 0.5: painted over
	let missing = r.z < 0.025;
	let turned = r.z > 0.96;
	let head = 1.0 - smoothstep( R - aa, R + aa, rr );
	let gap = ( 1.0 - smoothstep( 0.0, max( 0.0003, aa ), abs( rr - R ) ) ) * select( 1.0, 1.8, turned );
	o.cav = gap * 0.8 * fadeM;
	o.h = - 0.0003 * gap * fadeM;
	if ( missing ) {
		// bare countersink cone round a 3.5 mm tapped hole
		let cone = - 0.0015 * ( 1.0 - rr / R ) * head;
		let bore = 1.0 - smoothstep( 0.00175 - aa, 0.00175 + aa, rr );
		o.h = ( cone - 0.003 * bore ) * fadeM;
		o.cav = max( o.cav, bore ) * fadeM + head * 0.35 * fadeM;
		o.hole = bore * fadeM;
		o.bare = head;
		o.head = head;
		return o;
	}
	// a turned screw cracks its paint: always bare
	o.bare = head * select( step( r.w, 0.5 ), 1.0, turned );
	o.head = head;
	o.h += select( 0.00004, 0.0006, turned ) * head * fadeM;
	let q = rotate2( l, r.y * 6.2832 ) * 1000.0; // millimetres, rotated with the drive
	var rec = 0.0;
	if ( r.x < 0.45 ) {
		// Phillips: two tapered slots, 0.9 mm wide, 2.6 mm arms, a cone to the centre
		let a = abs( q );
		let arm = min( max( a.x - 2.6, a.y - 0.45 * ( 1.0 - a.x / 3.4 ) ), max( a.y - 2.6, a.x - 0.45 * ( 1.0 - a.y / 3.4 ) ) );
		rec = ( 1.0 - smoothstep( - 0.08, 0.08, arm ) ) * ( 1.0 - length( q ) / 3.0 );
	} else if ( r.x < 0.75 ) {
		// hex socket, 3 mm across flats
		let a = abs( q );
		let hx = max( a.x * 0.866 + a.y * 0.5, a.y );
		rec = ( 1.0 - smoothstep( 1.45, 1.6, hx ) ) * 0.9;
	} else {
		// torx: six rounded lobes
		let ang = atan2( q.y, q.x );
		let rad = 1.45 * ( 1.0 + 0.2 * cos( 6.0 * ang ) );
		rec = ( 1.0 - smoothstep( rad - 0.1, rad + 0.1, length( q ) ) ) * 0.9;
	}
	o.h -= 0.0012 * rec * fadeS;
	o.cav = max( o.cav, rec * fadeS );
	return o;
}

struct MetalH {
	h: f32, cav: f32, bare: f32, hole: f32, near: f32, below: f32, seam: f32, rivet: f32, head: f32,
	frame: f32,   // on a stiffener strip or bolt plate
	weld: f32,    // on a weld bead
	hatch: f32,   // inside an access hatch
	grille: f32,  // on a vent grille ( its slots dark )
}

fn metal_acc( o: ptr<function, MetalH>, f: MetalF ) {
	( *o ).h += f.h;
	( *o ).cav = max( ( *o ).cav, f.cav );
	( *o ).bare = max( ( *o ).bare, f.bare );
	( *o ).hole = max( ( *o ).hole, f.hole );
	( *o ).near = max( ( *o ).near, f.near );
	( *o ).below = max( ( *o ).below, f.below );
	( *o ).head = max( ( *o ).head, f.head );
}

// is this vertical wall edge ( left or right of the panel ) a stiffener? every third column seam
fn metal_stiffEdge( L: MetalLay, right: bool ) -> bool {
	let k = L.id.x + select( 0.0, 1.0, right );
	return abs( k - 3.0 * floor( k / 3.0 + 0.001 ) ) < 0.5 && L.band >= 0.0;
}

// rounded rectangle signed distance
fn metal_rbox( p: vec2f, h: vec2f, r: f32 ) -> f32 {
	let q = abs( p ) - h + r;
	return length( max( q, vec2f( 0.0 ) ) ) + min( max( q.x, q.y ), 0.0 ) - r;
}

// The mid-distance structure: plate bevels, stiffener strips with bolt plates and weld beads, access hatches, vent grilles.
// Sized to read from 1.5 to 5 m ( 3 to 40 mm features ), each filtered by the footprint.
fn metal_features( o: ptr<function, MetalH>, cand: ptr<function, MetalCand>, L: MetalLay, uv: vec2f, hf: f32, variant: i32, room: f32, fp: f32 ) {
	let ad = abs( L.d );
	let ds = min( ad.x, ad.y );
	// plates stand 1.2 mm proud on a 6 mm chamfer, so every panel edge catches a light line
	let bev = smoothstep( 0.0, 0.006 + fp, ds );
	( *o ).h += 0.0012 * bev;
	if ( variant == 0 ) {
		// vertical stiffener: a 60 mm strip centred on every third column seam, 4 mm proud with a 3 mm chamfer
		let onStiff = ad.x < 0.04 && select( metal_stiffEdge( L, false ), metal_stiffEdge( L, true ), L.d.x < 0.0 );
		let sv = select( 0.0, 1.0 - smoothstep( 0.027, 0.03 + fp, ad.x ), onStiff && hf > 0.30 && hf < 2.50 );
		// horizontal bolt plates: 50 mm along the kick plate's top ( 0.30 m ) and 90 mm under the ceiling angle ( 2.50 to 2.60 m )
		let kickD = abs( hf - 0.30 );
		let sk = 1.0 - smoothstep( 0.022, 0.025 + fp, kickD );
		let sc = smoothstep( 2.50 - fp, 2.503, hf );
		let strip = max( sv, max( sk, sc ) );
		( *o ).h += 0.003 * strip;
		( *o ).frame = strip;
		// hex bolts down the middle of the horizontal plates, 150 mm apart
		if ( max( sk, sc ) > 0.0 ) {
			let yb = select( hf - 0.30, hf - 2.55, hf > 1.5 );
			let k = round( uv.x / 0.15 );
			let l = vec2f( uv.x - k * 0.15, yb );
			metal_cand( cand, l, 3, vec4f( hash21( vec2f( k, 1.0 ) ), hash21( vec2f( k, 2.0 ) ), 0.5, hash21( vec2f( k, 3.0 ) ) * 1.6 ) );
		}
		// fillet welds where a stiffener lands on the kick plate's bolt plate: 3 mm beads up both sides for 80 mm
		if ( onStiff && hf > 0.32 && hf < 0.41 ) {
			let x = ad.x - 0.0315;
			let along = hf * 1000.0 / 4.0; // ripples every 4 mm
			let bead = sqrt( max( 1.0 - x * x / ( 0.003 * 0.003 ), 0.0 ) ) * ( 0.85 + 0.15 * cos( fract( along ) * 6.2832 ) ) * ( 1.0 - smoothstep( 0.38, 0.41, hf ) );
			let fade = 1.0 - smoothstep( 0.0015, 0.004, fp );
			( *o ).h += 0.0018 * bead * fade;
			( *o ).weld = max( ( *o ).weld, step( 0.01, bead ) * mix( 0.6, 1.0, fade ) );
		}
	}
	// access hatches and vent grilles on some panels: main wall band and ceiling plates
	let mainWall = variant == 0 && L.band == 1.0 && L.size.x > 0.6;
	let ceil = variant == 1;
	if ( mainWall || ceil ) {
		let salt = vec2f( room * 7.0, f32( variant ) * 13.0 );
		let pr = hash21( L.id * vec2f( 3.1, 5.7 ) + salt );
		if ( pr >= 0.18 ) { return; }
		// never two in neighbouring plates along a wall: the left neighbour wins
		if ( ! ceil && hash21( ( L.id - vec2f( 1.0, 0.0 ) ) * vec2f( 3.1, 5.7 ) + salt ) < 0.18 ) { return; }
		// where on the plate and how big: hatches 300 to 450 wide, shifted up to 150 mm sideways; grilles low or high
		let pv = vec2f( hash21( L.id * vec2f( 7.3, 1.1 ) + salt ), hash21( L.id * vec2f( 2.9, 8.3 ) + salt ) );
		let c = L.q - L.size * 0.5;
		if ( pr < select( 0.10, 0.08, ceil ) ) {
			// hatch 400 x 300 ( ceiling 500 x 400 ) with 20 mm corners: a 2 mm groove 1.5 mm deep, the lid 0.8 mm down, four
			// quarter-turn fasteners 30 mm in from its corners
			let hs = select( vec2f( 0.15 + 0.075 * floor( pv.x * 3.0 ), 0.15 + 0.05 * step( 0.5, pv.y ) ), vec2f( 0.25, 0.20 ), ceil );
			let off = select( vec2f( ( pv.y - 0.5 ) * 2.0 * max( L.size.x * 0.5 - hs.x - 0.08, 0.0 ), - 0.05 + 0.15 * fract( pv.x * 7.0 ) ), vec2f( 0.0 ), ceil );
			let d = metal_rbox( c - off, hs, 0.02 );
			let w = max( 0.001, fp );
			let groove = exp( - d * d / ( w * w ) ) * ( 0.001 / w );
			( *o ).h += - 0.0015 * groove - 0.0008 * ( 1.0 - smoothstep( - fp, fp, d ) );
			( *o ).cav = max( ( *o ).cav, groove );
			( *o ).hatch = 1.0 - smoothstep( - fp, fp, d );
			let qa = abs( c - off ) - ( hs - 0.03 );
			metal_cand( cand, qa, 1, vec4f( 0.5, hash21( L.id + sign( c ) ), 0.5, 0.0 ) );
		} else if ( pr < select( 0.18, 0.15, ceil ) ) {
			// grille: 450 x 120 high on the wall ( 300 x 300 overhead ), louvres 6 mm open on a 12 mm pitch in a 10 mm raised frame
			let hs = select( vec2f( select( 0.15, 0.225, pv.x > 0.4 ), 0.06 ), vec2f( 0.15, 0.15 ), ceil );
			let off = select( vec2f( ( pv.y - 0.5 ) * 0.2, select( - 0.40, 0.40, pv.y > 0.35 ) ), vec2f( 0.0 ), ceil );
			let d = metal_rbox( c - off, hs, 0.008 );
			let frame = ( 1.0 - smoothstep( 0.0, 0.01 + fp, abs( d + 0.005 ) ) );
			let inside = 1.0 - smoothstep( - 0.01 - fp, - 0.01 + fp, d );
			let t = ( c.y - off.y ) / 0.012;
			let sl = abs( fract( t ) - 0.5 ) * 0.012; // distance to a slot centre line
			let slot = ( 1.0 - smoothstep( 0.003 - fp * 0.5, 0.003 + fp * 0.5, sl ) );
			let slotF = mix( slot, 0.5, smoothstep( 0.003, 0.008, fp ) ) * inside; // averaged to half open when unresolved
			( *o ).h += 0.0015 * frame - 0.004 * slotF;
			( *o ).cav = max( ( *o ).cav, slotF );
			( *o ).grille = max( slotF, frame * 0.4 );
		}
	}
}

// The fastener nearest the point: rows, bolt plates and hatches offer candidates, and only the nearest is drawn, so
// a height sample pays for one fastener body ( fasteners never overlap ).
struct MetalCand { l: vec2f, kind: i32, r: vec4f, d2: f32 }

fn metal_cand( c: ptr<function, MetalCand>, l: vec2f, kind: i32, r: vec4f ) {
	let d = dot( l, l );
	if ( d < ( *c ).d2 ) { ( *c ).l = l; ( *c ).kind = kind; ( *c ).r = r; ( *c ).d2 = d; }
}

// a fastener's hash from its panel, edge and index
fn metal_fh( id: vec2f, edge: f32, i: f32, paintBias: f32 ) -> vec4f {
	let k = id * vec2f( 17.0, 31.0 ) + vec2f( edge * 5.0, i * 1.37 );
	return vec4f( hash21( k ), hash21( k + 0.31 ), hash21( k + 0.67 ), hash21( k + 0.89 ) * paintBias );
}

// height field and its masks at one point: the seam groove, the plate structure and the nearest fastener of its own panel.
// Every panel edge carries a row of fasteners parallel to it at a fixed edge distance, evenly divided so the end ones
// land on the panel corners ( screws ); the edge length sets the count, so the pitch stays within a few mm of nominal.
fn metal_height( uv: vec2f, hf: f32, variant: i32, room: f32, fp: f32, soft: f32 ) -> MetalH {
	var o: MetalH;
	let L = metal_layout( uv, hf, variant, room );
	let ad = abs( L.d );
	// seam: a 2.5 mm groove 1.5 mm deep between panels with rolled 2 mm edges; widened to the footprint, keeping its area
	let hw = 0.00125;
	let w = max( hw, fp );
	let ds = min( ad.x, ad.y );
	let g = exp( - ds * ds / ( w * w ) ) * ( hw / w );
	let roll = exp( - ds * ds / ( 0.003 * 0.003 + fp * fp ) );
	o.h = - 0.0015 * g - 0.0002 * roll;
	o.seam = g;
	o.cav = g;
	// rows: H rows run along the horizontal edges, V rows along the vertical edges
	var kindH = 2; var offH = 0.016; var pitH = 0.04;    // walls: 9 mm rivets along the horizontal seams
	var kindV = 1; var offV = 0.020; var pitV = 0.15;    //        screws up the vertical seams
	if ( variant == 1 ) { kindH = 1; offH = 0.02; pitH = 0.15; kindV = 1; offV = 0.02; pitV = 0.15; }
	if ( variant == 3 ) { kindH = 1; offH = 0.018; pitH = 0.10; kindV = 1; offV = 0.018; pitV = 0.12; }
	if ( variant == 2 ) { kindH = 2; offH = 0.016; pitH = 0.06; kindV = 2; offV = 0.016; pitV = 0.06; }
	// share of screw heads painted over with their panel ( r.w > 0.5 ): bulkheads most, ceilings nearly all, bare doors none
	let paintBias = select( select( 1.54, 3.3, variant == 1 ), 0.0, variant >= 2 );
	var cand: MetalCand;
	cand.d2 = 1e9;
	// H row: along the nearer horizontal edge; corners are screws ( rivets on ribs )
	{
		let top = L.q.y >= L.size.y * 0.5;
		let span = max( L.size.x - 2.0 * offV, 0.01 );
		let n = max( 1.0, round( span / pitH ) );
		let st = span / n;
		let i = clamp( round( ( L.q.x - offV ) / st ), 0.0, n );
		let l = vec2f( L.q.x - offV - i * st, select( L.q.y - offH, L.q.y - ( L.size.y - offH ), top ) );
		let corner = i < 0.5 || i > n - 0.5;
		let kind = select( kindH, select( 1, 0, variant == 2 ), corner );
		// the kick plate's top edge and the wall's top edge are bolted stiffeners ( metal_features ): no rivet row there
		let edgeHf = select( hf - L.q.y, hf + L.size.y - L.q.y, top );
		let bolted = variant == 0 && ( abs( edgeHf - 0.30 ) < 0.01 || edgeHf > 2.45 );
		if ( ! bolted ) { metal_cand( &cand, l, kind, metal_fh( L.id, select( 0.0, 1.0, top ), i, paintBias ) ); }
	}
	// V row: along the nearer vertical edge, without its two corners ( the H rows have them )
	{
		let right = L.q.x >= L.size.x * 0.5;
		// a vertical stiffener every third wall seam: two rows of 9 mm structural rivets at 60 mm instead of screws
		let stiff = variant == 0 && metal_stiffEdge( L, right );
		let span = max( L.size.y - 2.0 * offH, 0.01 );
		let n = max( 1.0, round( span / select( pitV, 0.06, stiff ) ) );
		let st = span / n;
		let j = clamp( round( ( L.q.y - offH ) / st ), 1.0, n - 1.0 );
		if ( n >= 2.0 ) {
			let l = vec2f( select( L.q.x - offV, L.q.x - ( L.size.x - offV ), right ), L.q.y - offH - j * st );
			metal_cand( &cand, l, select( kindV, 2, stiff ), metal_fh( L.id, select( 2.0, 3.0, right ), j, paintBias ) );
		}
	}
	metal_features( &o, &cand, L, uv, hf, variant, room, fp );
	if ( cand.d2 < 1e8 ) {
		metal_acc( &o, metal_fastener( cand.l, cand.kind, cand.r, fp, select( 0.0, soft, cand.kind == 0 || cand.kind == 2 ) ) );
		if ( cand.kind == 0 || cand.kind == 2 ) { o.rivet = 1.0 - smoothstep( 0.0025, 0.0045, sqrt( cand.d2 ) ); }
	}
	return o;
}

// ---- the lived-in rooms: wood, tile, paint, fabric and acoustic tile, from the zone and the height above the deck
// a texture read with uv stretched by k ( the derivatives stretched with it )
fn metal_texK( t: texture_2d<f32>, uv: vec2f, k: vec2f, c: SurfCtx, metres: f32 ) -> vec4f {
	var cs = c;
	cs.duvdx = c.duvdx * k;
	cs.duvdy = c.duvdy * k;
	return sxTexUV( t, uv * k, cs, metres );
}
// a groove of half width w at distance d: its darkening ( x ) and the slope its walls give a face, signed along d ( y )
fn metal_groove( d: f32, w: f32, fp: f32 ) -> vec2f {
	let aa = fp * 0.75 + 0.0001;
	let g = 1.0 - smoothstep( w - aa, w + aa, abs( d ) );
	let wall = ( 1.0 - smoothstep( w, w + 0.0015 + aa, abs( d ) ) ) * ( 1.0 - g );
	return vec2f( g, sign( d ) * wall * ( 1.0 - smoothstep( 0.001, 0.004, fp ) ) );
}
// a rounded arris: the slope of a face that rolls off over its last r metres toward an edge s metres away ( s > 0 inside
// the face ), dropping hgt at the edge; its sign is for the face rising away from the edge. Fades once the roll is under a pixel.
fn metal_roll( s: f32, r: f32, hgt: f32, fp: f32 ) -> f32 {
	let e = sat( 1.0 - s / r ) * step( 0.0, s );
	return 2.0 * hgt / r * e * ( 1.0 - smoothstep( r * 0.3, r, fp ) );
}

// glazed tile in a bond ( bond 0.5 running, 0 stacked ): grout coverage, the face's slope ( pillowed edges ), the tile's id,
// its roll-off ( 1 at the joint ) and the distance to its nearest joint
struct MetalTile { grout: f32, slope: vec2f, id: vec2f, roll: f32, edge: f32 }
// fpv: the footprint along each tile axis, so a grazing view keeps the roll across a joint it still resolves
fn metal_tile( p: vec2f, sz: vec2f, gw: f32, bond: f32, fp: f32, fpv: vec2f ) -> MetalTile {
	var o: MetalTile;
	let row = floor( p.y / sz.y );
	let q = vec2f( p.x + bond * sz.x * ( row - 2.0 * floor( row * 0.5 ) ), p.y );
	let k = floor( q / sz );
	let l = q - ( k + 0.5 ) * sz;
	let d = sz * 0.5 - abs( l );
	let dm = min( d.x, d.y );
	let aa = fp * 0.75 + 0.00005;
	o.grout = 1.0 - smoothstep( gw - aa, gw + aa, dm );
	// the glaze rolls off over its last 4 mm, 0.5 mm down at the joint
	let s = d - gw;
	o.slope = - sign( l ) * vec2f( metal_roll( s.x, 0.004, 0.0005, fpv.x ), metal_roll( s.y, 0.004, 0.0005, fpv.y ) ) * ( 1.0 - o.grout );
	// the 4 mm roll strip, filtered: once it is under about a pixel it goes to its share of the face ( about 8% on a
	// 150 x 75 tile ) rather than flicking between edge and face
	// each strip filtered by its own axis' footprint, to its share of the face ( 2 x 4 mm x 0.5 over 150 mm, and over 75 mm )
	let rx = mix( sat( 1.0 - s.x / 0.004 ), 0.004 / sz.x, smoothstep( 0.0012, 0.004, fpv.x ) );
	let ry = mix( sat( 1.0 - s.y / 0.004 ), 0.004 / sz.y, smoothstep( 0.0012, 0.004, fpv.y ) );
	o.roll = max( rx, ry ) * ( 1.0 - o.grout );
	o.id = k;
	o.edge = dm;
	return o;
}

// how near a door portal ( hull metres ): 1 on the wall beside a jamb, fading over 0.4 m; 0 elsewhere
${ DOOR_WGSL }
fn metal_doorNear( h: vec3f ) -> f32 {
	var m = 0.0;
	for ( var i = 0; i < ${ DOOR_N }; i ++ ) {
		let d = METAL_DOORS[ i ];
		let across = select( h.z - d.y, h.x - d.x, d.w > 0.5 );
		let along = select( h.x - d.x, h.z - d.y, d.w > 0.5 );
		let e = abs( along ) - d.z - 0.08;
		m = max( m, exp( - max( e, 0.0 ) / 0.18 ) * step( - 0.02, e ) * ( 1.0 - smoothstep( 0.15, 0.35, abs( across ) ) ) );
	}
	return m;
}

fn metal_habitat( c: SurfCtx, variant: i32, zone: i32 ) -> Surf {
	var s = sxSurf();
	let fp = max( c.footprint, 0.00005 );
	let hf = c.p.y - METAL_FLOOR_Y;
	let uv = c.uv;
	let mm = sxTexUV( t_metal_panel_micro_m, uv, c, ${ METAL_MICRO_M.toFixed( 3 ) } );
	let ma = sxTexUV( t_metal_panel_macro, uv, c, ${ METAL_MACRO_M.toFixed( 3 ) } );
	var alb = vec3f( 0.6, 0.58, 0.54 );
	var rough = 0.8;
	var slope = vec2f( 0.0 );
	var cav = 0.0;
	let quarters = zone == 4;
	let wet = zone == 5 || zone == 6;
	if ( variant == 1 ) {
		// suspended acoustic ceiling: 600 mm mineral-fibre tiles on a 24 mm white T-bar grid, tegular edges stepped 6 mm up
		// into the grid; every tile its own shade and fissure pattern, a few newer ( whiter ) replacements
		let k = floor( uv / 0.6 );
		let P = uv - k * 0.6;
		let d = min( min( P.x, 0.6 - P.x ), min( P.y, 0.6 - P.y ) );
		let th = vec4f( hash21( k + vec2f( 1.3, f32( zone ) ) ), hash21( k + vec2f( 7.1, 2.9 ) ), hash21( k + vec2f( 4.4, 8.8 ) ), hash21( k + vec2f( 9.7, 0.6 ) ) );
		let H = sxTexUV( t_metal_panel_hab, uv + th.xy * 7.0, c, 0.6 );
		let aa = fp * 0.75 + 0.0001;
		let bar = 1.0 - smoothstep( 0.012 - aa, 0.012 + aa, d );
		// the tegular step: a 6 mm shadowed lip just inside the bar, its face rolled
		let lip = ( 1.0 - smoothstep( 0.018 - aa, 0.018 + aa, d ) ) * ( 1.0 - bar );
		let tileC = select( vec3f( 0.50, 0.49, 0.46 ), vec3f( 0.44, 0.445, 0.44 ), quarters );
		var tile = tileC * ( 0.965 + 0.05 * th.z + 0.08 * select( 0.0, 1.0, th.w < 0.06 ) );
		// fissured mineral face: worm-like fissures and a fine mottle, both from the bake ( the mips take them to their mean )
		tile *= ( 1.0 - 0.07 * H.a ) * ( 0.96 + 0.08 * H.r );
		let barC = vec3f( 0.56, 0.555, 0.54 );
		alb = mix( tile * ( 1.0 - 0.45 * lip ), barC, bar );
		rough = mix( 0.94, 0.42, bar );
		cav = 0.6 * lip + 0.07 * H.a * ( 1.0 - bar );
		let tP = P - 0.3;
		let ax = select( vec2f( 0.0, sign( tP.y ) ), vec2f( sign( tP.x ), 0.0 ), abs( tP.x ) > abs( tP.y ) );
		// the bar's face is flat; the tile's lip rolls down toward the bar
		slope = - ax * metal_roll( d - 0.012, 0.006, 0.0015, fp ) * ( 1.0 - bar );
		// a bar's edges catch light: a thin highlight where its flange turns up
		alb *= 1.0 + 0.12 * bar * ( 1.0 - smoothstep( 0.0, 0.004 + aa, abs( d - 0.011 ) ) );
	} else if ( variant == 4 ) {
		// cabinetry: worktops and carcasses. Tops in the galley and mess are solid surface, everything else veneer
		let top = abs( c.n.y ) > 0.7;
		let dark = select( 0.0, 1.0, quarters );
		let H = sxTexUV( t_metal_panel_hab, uv, c, 0.5 );
		if ( top && ! quarters ) {
			// solid surface: a warm white with a fine speckle ( the bake's mottle, mipped to its mean ) and a satin wear path
			let speck = smoothstep( 0.62, 0.8, H.r ) * 0.6 + smoothstep( 0.7, 0.85, H.g ) * 0.4;
			alb = vec3f( 0.62, 0.6, 0.56 ) * ( 1.0 - 0.22 * speck ) * ( 0.97 + 0.06 * ma.r );
			rough = 0.28 + 0.12 * mm.b + 0.06 * ( H.b - 0.5 );
			slope = ( H.rg - 0.5 ) * 0.006;
		} else if ( zone == 6 && ! top ) {
			// galley carcasses: matt white laminate doors with a 3 mm reveal every 0.5 m, a 1 mm darker edge band each side of
			// the reveal; each door a hair off its neighbours and greyed where hands find it near the reveal
			// reveals at whole multiples of 0.5 m; gs signed from the nearest reveal ( + to its right ), the door id the cell between
			let gs = ( fract( uv.x / 0.5 + 0.5 ) - 0.5 ) * 0.5;
			let gd = abs( gs );
			let gx = metal_groove( gs, 0.0015, fp );
			let band = ( 1.0 - smoothstep( 0.0025, 0.0025 + fp, gd ) ) * ( 1.0 - gx.x );
			let dk = floor( uv.x / 0.5 );
			let touch = exp( - gd / 0.06 ) * smoothstep( 0.4, 0.75, hf ) * ( 1.0 - smoothstep( 0.85, 1.0, hf ) );
			alb = vec3f( 0.56, 0.555, 0.53 ) * ( 0.985 + 0.03 * hash21( vec2f( dk, 3.0 ) ) ) * ( 1.0 - 0.8 * gx.x ) * ( 1.0 - 0.12 * band );
			alb *= 1.0 - 0.06 * touch * smoothstep( 0.3, 0.7, mm.b );
			rough = 0.55 - 0.12 * touch * mm.b + 0.04 * ( H.r - 0.5 );
			slope = vec2f( gx.y * 0.6 + sign( gs ) * metal_roll( gd - 0.0015, 0.0015, 0.0003, fp ), 0.0 ) + ( H.rg - 0.5 ) * 0.004;
			cav = gx.x;
		} else {
			let a = select( uv.x, select( c.p.x, c.p.z, abs( c.n.x ) > abs( c.n.z ) ), top );
			let b = select( uv.y, select( c.p.z, c.p.x, abs( c.n.x ) > abs( c.n.z ) ), top );
			// veneer in 150 mm flitches across the grain, 0.9 m long along it: sxWood's rings centre on b = 0, so b is
			// measured from the flitch's middle
			let fl = floor( b / 0.15 );
			let board = floor( a / 0.9 );
			// a flitch's seed from its own cells: on a top, the height tells stacked tops apart ( constant across the top ); on a side
			// face the height runs along the strip, so it stays out
			let w = sxWood( a, b - ( fl + 0.5 ) * 0.15, board + fl * 13.0 + select( 0.0, floor( c.hull.y * 3.0 ) * 7.0, top ), dark, fp );
			alb = w.xyz;
			// oiled: satin on the latewood, a little duller in the open earlywood
			rough = 0.36 + 0.22 * ( 1.0 - w.w ) + 0.05 * ( H.r - 0.5 );
			slope = ( H.rg - 0.5 ) * 0.008;
		}
		// worn, slightly lighter edges where hands and hips rub
		let edge = sat( c.curv / 60.0 );
		alb = mix( alb, alb * 1.2 + 0.015, edge * 0.45 );
		rough = mix( rough, rough - 0.08, edge * 0.5 );
	} else {
		// walls: a skirting to 0.10 m ( vinyl, or a cove tile in the wet rooms ), the wainscot or tile, a rail, then the upper wall
		var hi = 1.0;
		if ( zone == 7 ) { hi = 0.95; }
		if ( zone == 6 ) { hi = 1.5; }
		if ( zone == 5 ) { hi = 1.8; }
		let door = metal_doorNear( c.hull );
		// the upper wall: 1.2 m panels behind a 4 mm shadow gap, each a shade off its neighbours
		let pk = floor( uv.x / 1.2 );
		let ph = vec2f( hash21( vec2f( pk, 7.0 + f32( zone ) ) ), hash21( vec2f( pk, 31.0 + f32( zone ) ) ) );
		// gaps at whole multiples of 1.2 m ( the panel id is the cell between ); pS is signed from the nearest gap, + to its right
		let pS = ( fract( uv.x / 1.2 + 0.5 ) - 0.5 ) * 1.2;
		let pd = abs( pS );
		let ps = sign( pS );
		if ( quarters ) {
			// fabric-wrapped acoustic panels: a blue-grey wool hopsack ( 2 x 2 threads of 0.8 mm ), heathered, the cloth wrapped
			// round a 10 mm radius on each panel edge into a 6 mm gap
			let tq = uv / 0.0008;
			let ti = floor( tq );
			let tf = fract( tq );
			let pair = floor( ti * 0.5 );
			let up = select( -1.0, 1.0, fract( ( pair.x + pair.y ) * 0.5 ) < 0.25 );
			let warp = sin( 3.14159 * tf.x ) * ( 0.6 + 0.4 * up );
			let weft = sin( 3.14159 * tf.y ) * ( 0.6 - 0.4 * up );
			let wv = 1.0 - smoothstep( 0.00018, 0.0005, fp );
			let wh = select( weft, warp, warp > weft );
			let heather = sxTexUV( t_metal_panel_hab, uv, c, 0.08 );
			alb = vec3f( 0.17, 0.2, 0.215 ) * ( 0.97 + 0.06 * ph.x ) * ( 0.84 + 0.32 * heather.r ) * ( 1.0 + 0.18 * ( wh - 0.55 ) * wv );
			rough = 0.93;
			slope = vec2f( cos( 3.14159 * tf.x ) * ( 0.6 + 0.4 * up ), cos( 3.14159 * tf.y ) * ( 0.6 - 0.4 * up ) ) * 0.25 * wv * select( vec2f( 0.0, 1.0 ), vec2f( 1.0, 0.0 ), warp > weft );
			slope += ( heather.gr - 0.5 ) * 0.01;
			// slope is dh/du ( nT = ( - slope, 1 ) ): the cloth rises away from the gap on both flanks
			let gx = metal_groove( pS, 0.003, fp );
			slope.x += ps * metal_roll( pd - 0.003, 0.01, 0.004, fp ) * ( 1.0 - gx.x ) + gx.y * 0.6;
			alb *= ( 1.0 - 0.75 * gx.x ) * ( 1.0 - 0.25 * sat( 1.0 - ( pd - 0.003 ) / 0.01 ) );
			cav = gx.x;
		} else {
			// satin emulsion over composite: warm white, an orange-peel roll texture, a breath of tone drift from panel to panel
			let peel = sxTexUV( t_metal_panel_hab, uv + ph * 5.0, c, 0.15 );
			let drift = sxTexUV( t_metal_panel_hab, uv, c, 3.0 );
			alb = vec3f( 0.48, 0.45, 0.405 ) * ( 0.975 + 0.05 * ph.x ) * ( 0.97 + 0.06 * drift.b );
			rough = 0.52 + 0.08 * ( peel.r - 0.5 ) + 0.06 * ( ph.y - 0.5 );
			slope = ( peel.rg - 0.5 ) * 0.008 * ( 1.0 - smoothstep( 0.0008, 0.003, fp ) );
			let gx = metal_groove( pS, 0.002, fp );
			alb *= 1.0 - 0.6 * gx.x;
			slope.x += gx.y * 0.6 + ps * metal_roll( pd - 0.002, 0.0015, 0.0004, fp ) * ( 1.0 - gx.x );
			cav = gx.x;
			if ( zone == 7 ) {
				// the mess's terracotta wayfinding band, a slightly heavier coat with a crisp taped edge
				let band = smoothstep( 1.55 - fp, 1.55 + fp, hf ) * ( 1.0 - smoothstep( 1.70 - fp, 1.70 + fp, hf ) ) * ( 1.0 - smoothstep( 0.2, 0.35, abs( c.n.y ) ) );
				alb = mix( alb, vec3f( 0.42, 0.15, 0.07 ) * ( 0.96 + 0.08 * drift.b ), band );
				rough = mix( rough, rough - 0.06, band );
			}
		}
		if ( hf < hi ) {
			if ( wet ) {
				// glazed subway tile in running bond, 150 x 75 mm on 2 mm grout from the cove row up, a pencil cap on top: white
				// in the galley, pale sea green in the head. Every tile its own shade and a slight lippage ( its face tilts a
				// little ), the glaze wavy and pooled darker in its rolled edges, the grout recessed and greyer toward the deck
				let capLo = hi - 0.025;
				// the footprint along each tile axis ( u along the wall, v up it ): the uv derivatives' larger component per axis
				let fpv = max( max( abs( c.duvdx ), abs( c.duvdy ) ), vec2f( 0.00005 ) );
				let T = metal_tile( vec2f( uv.x, hf - 0.10 ), vec2f( 0.15, 0.075 ), 0.001, 0.5, fp, fpv );
				let head = zone == 5;
				let wav = sxTexUV( t_metal_panel_hab, uv, c, 0.45 );
				let th = vec3f( hash21( T.id + vec2f( 0.37, f32( zone ) ) ), hash21( T.id + vec2f( 5.1, 1.9 ) ), hash21( T.id + vec2f( 2.3, 6.7 ) ) );
				let base = select( vec3f( 0.6, 0.6, 0.58 ), vec3f( 0.30, 0.45, 0.41 ), head );
				var tc = base * ( 0.92 + 0.14 * th.x ) * select( vec3f( 1.0 + 0.03 * ( th.y - 0.5 ), 1.0, 1.0 - 0.03 * ( th.y - 0.5 ) ), vec3f( 1.0 - 0.1 * ( th.y - 0.5 ), 1.0, 1.0 + 0.08 * ( th.z - 0.5 ) ), head );
				// the cove row to 0.10 m and the 25 mm pencil cap replace the field tile, its roll with it
				let cove = 1.0 - smoothstep( 0.10 - fp, 0.10 + fp, hf );
				let cap = smoothstep( capLo - fp, capLo + fp, hf );
				let rollF = T.roll * ( 1.0 - cove ) * ( 1.0 - cap );
				tc *= 1.0 - select( 0.04, 0.14, head ) * rollF;
				let lipp = ( th.yz - 0.5 ) * 0.03 * ( 1.0 - smoothstep( 0.008, 0.025, fp ) );
				var ts = T.slope + lipp + ( wav.rg - 0.5 ) * 0.05;
				var tr = 0.07 + 0.05 * th.z + 0.05 * wav.b;
				// hard water dulls the head's glaze low down, in clouds
				tr += select( 0.0, 0.14, head ) * ( 1.0 - smoothstep( 0.3, 1.1, hf ) ) * smoothstep( 0.4, 0.7, ma.g );
				// the cove row: one 150 mm tile course curving into the floor
				let coveJ = metal_groove( abs( fract( uv.x / 0.15 ) - 0.5 ) * 0.15 - 0.075, 0.001, fp ).x * cove;
				let coveG = max( coveJ, metal_groove( hf - 0.10, 0.001, fp ).x );
				ts = mix( ts, vec2f( 0.0, - 0.8 * ( 1.0 - smoothstep( 0.0, 0.03, hf ) ) ), cove );
				tc = mix( tc, base * 0.9, cove );
				// the cap: a 25 mm pencil round
				let capD = hf - ( capLo + 0.0125 );
				let capG = metal_groove( hf - capLo, 0.001, fp ).x;
				ts = mix( ts, vec2f( 0.0, - clamp( capD / 0.0125, -1.0, 1.0 ) * 1.2 ), cap );
				var grout = max( select( T.grout, coveG, cove > 0.5 ), capG );
				grout = mix( grout, capG, cap );
				// grout: sanded cement, recessed, greyer with use toward the deck
				let low = 1.0 - smoothstep( 0.1, 0.8, hf );
				let gc = select( vec3f( 0.47, 0.46, 0.43 ), vec3f( 0.50, 0.50, 0.47 ), head ) * ( 0.9 + 0.15 * wav.r ) * ( 1.0 - 0.4 * low * ma.g );
				alb = mix( tc, gc, grout );
				rough = mix( tr, 0.9, grout );
				slope = ts * ( 1.0 - grout );
				cav = grout * 0.5 + rollF * 0.15;
			} else if ( quarters ) {
				// walnut veneer panels 0.6 m wide behind a 4 mm reveal, vertical grain, each panel its own flitch; oiled
				let k = floor( uv.x / 0.6 );
				let dS = ( fract( uv.x / 0.6 + 0.5 ) - 0.5 ) * 0.6;
				let d = abs( dS );
				let g = metal_groove( dS, 0.002, fp );
				// grain up the panel; across it, b from the panel's middle so the flat-sawn rings arch
				let w = sxWood( hf, uv.x - ( k + 0.5 ) * 0.6, k * 3.0 + 11.0, 1.0, fp );
				let H = sxTexUV( t_metal_panel_hab, uv, c, 0.5 );
				alb = w.xyz * ( 1.0 - 0.85 * g.x );
				rough = 0.34 + 0.24 * ( 1.0 - w.w ) + 0.06 * ( H.r - 0.5 );
				slope = vec2f( g.y * 0.6 + sign( dS ) * metal_roll( d - 0.002, 0.0015, 0.0004, fp ) * ( 1.0 - g.x ), 0.0 ) + ( H.rg - 0.5 ) * 0.01;
				cav = g.x;
			} else {
				// the mess: vertical oak slats 45 mm on a 55 mm pitch over black acoustic felt; each slat its own board, its arrises
				// rounded 2 mm, a few standing a millimetre proud of their neighbours
				// gaps at half-integer sp, so slat si runs si - 0.5 .. si + 0.5
				let sp = uv.x / 0.055;
				let si = floor( sp + 0.5 );
				let d = abs( fract( sp ) - 0.5 ) * 0.055;
				let gapW = 0.005;
				let open = 1.0 - smoothstep( gapW - fp * 0.75, gapW + fp * 0.75, d );
				let openM = mix( open, gapW * 2.0 / 0.055, smoothstep( 0.002, 0.006, fp ) );
				let w = sxWood( hf, ( sp - si ) * 0.055, si * 1.7 + 3.0, 0.0, fp );
				let sh = hash21( vec2f( si, 41.0 ) );
				let felt = sxTexUV( t_metal_panel_hab, uv, c, 0.1 );
				alb = mix( w.xyz * ( 0.94 + 0.12 * sh ), vec3f( 0.014 ) * ( 0.8 + 0.4 * felt.r ), openM );
				rough = mix( 0.36 + 0.24 * ( 1.0 - w.w ), 0.97, openM );
				// the rolled arris: the slat face falls toward the gap over its last 2 mm
				let rl = sign( fract( sp ) - 0.5 ) * metal_roll( d - gapW, 0.002, 0.0006, fp );
				slope = vec2f( rl * ( 1.0 - openM ), 0.0 );
				alb *= 1.0 - 0.3 * sat( 1.0 - ( d - gapW ) / 0.003 ) * ( 1.0 - openM ) * ( 1.0 - smoothstep( 0.002, 0.006, fp ) );
				cav = openM;
			}
			// the rail capping the wainscot: oak, a 40 mm half-round
			if ( ! wet ) {
				let rd = hf - ( hi - 0.02 );
				let rail = 1.0 - smoothstep( 0.02 - fp, 0.02 + fp, abs( rd ) );
				let rw = sxWood( uv.x, rd, 5.0, select( 0.0, 0.3, quarters ), fp );
				alb = mix( alb, rw.xyz * 1.05, rail );
				rough = mix( rough, 0.34 + 0.15 * ( 1.0 - rw.w ), rail );
				slope = mix( slope, vec2f( 0.0, - clamp( rd / 0.02, -1.0, 1.0 ) * 1.1 ), rail );
				// the shadow line under the rail and its handled top
				let under = metal_groove( rd + 0.02, 0.0015, fp ).x;
				alb *= 1.0 - 0.6 * under;
				cav = max( cav * ( 1.0 - rail ), under );
				let rubbed = rail * smoothstep( 0.0, 0.015, rd ) * smoothstep( 0.3, 0.7, mm.b );
				rough = mix( rough, rough - 0.1, rubbed );
			}
		}
		// hands at the door jambs: a greyed, glossier patch at hand height
		let hand = smoothstep( 0.8, 1.0, hf ) * ( 1.0 - smoothstep( 1.35, 1.6, hf ) );
		let smudge = door * hand * smoothstep( 0.25, 0.75, mm.b );
		// on the finish the wall shows there: greys and glosses paint and cloth a little, dulls glaze
		alb *= 1.0 - select( select( 0.06, 0.1, quarters ), 0.05, wet && hf < hi ) * smudge;
		rough = select( mix( rough, rough - select( 0.1, 0.03, quarters ), smudge ), mix( rough, rough + 0.08, smudge ), wet && hf < hi );
		// skirting ( dry rooms ): a graphite vinyl cove base to 0.10 m, satin, its top lip rounded, scuffed pale where feet catch it
		// only below the heel band's top ( 0.34 m ) does any of this show; the reads are textureSampleGrad, fine in a branch
		if ( ! wet && hf < 0.34 + 2.0 * fp ) {
			let sk = 1.0 - smoothstep( 0.10 - fp, 0.10 + fp, hf );
			let skH = sxTexUV( t_metal_panel_hab, uv, c, 0.3 );
			var sc = vec3f( 0.05, 0.05, 0.052 ) * ( 0.92 + 0.16 * skH.r );
			let scuffs = smoothstep( 0.35, 0.75, metal_texK( t_metal_panel_micro_m, uv, vec2f( 0.6, 2.5 ), c, ${ METAL_MICRO_M.toFixed( 3 ) } ).g + 0.4 * ma.a - 0.2 );
			sc = mix( sc, vec3f( 0.11, 0.11, 0.105 ), scuffs * 0.6 );
			alb = mix( alb, sc, sk );
			rough = mix( rough, 0.45 + 0.25 * scuffs, sk );
			let lipS = - clamp( ( hf - 0.094 ) / 0.006, -1.0, 1.0 ) * 0.9 * ( 1.0 - smoothstep( 0.0015, 0.004, fp ) ) * step( 0.088, hf );
			slope = mix( slope, vec2f( 0.0, lipS ), sk );
			slope.y = mix( slope.y, - 0.9, sk * ( 1.0 - smoothstep( 0.0, 0.02, hf ) ) ); // the cove's toe curving out onto the deck
			cav = mix( cav, 0.0, sk );
			// black heel marks on the wall just above it
			let heel = ( 1.0 - sk ) * ( 1.0 - smoothstep( 0.12, 0.34, hf ) ) * smoothstep( 0.45, 0.8, metal_texK( t_metal_panel_micro_m, uv + 0.21, vec2f( 0.45, 3.0 ), c, ${ METAL_MICRO_M.toFixed( 3 ) } ).g + 0.5 * ma.a - 0.25 );
			alb = mix( alb, alb * 0.55, heel * 0.6 );
		}
		// the dark angle between wall and deck, and a breath of dust settled just above the skirting
		let dust = smoothstep( 0.1, 0.12, hf ) * ( 1.0 - smoothstep( 0.12, 0.5, hf ) ) * ma.g;
		alb *= 1.0 - 0.1 * dust;
		alb *= 1.0 - 0.08 * smoothstep( 1.6, 2.5, hf );
		// window splays and other sloped faces take the sun at a graze, where any bent normal flickers lit / shadowed:
		// every layer of them stays flat
		slope *= 1.0 - smoothstep( 0.2, 0.35, abs( c.n.y ) );
	}
	// a broad tone drift keeps big walls from reading flat
	alb *= 0.975 + 0.05 * ma.r;
	s.albedo = clamp( alb, vec3f( 0.0 ), vec3f( 1.0 ) );
	s.rough = clamp( rough, 0.06, 0.98 );
	s.metal = 0.0;
	s.nT = normalize( vec3f( - slope, 1.0 ) );
	s.ao = sat( 1.0 - 0.7 * cav ) * ( 1.0 - 0.3 * exp( - hf / 0.12 ) * select( 1.0, 0.0, variant == 1 ) );
	return s;
}

fn surf_metal_panel( c: SurfCtx ) -> Surf {
	var s: Surf;
	let variant = i32( c.variant + 0.5 );
	let zone = i32( round( c.zone ) );
	if ( variant == 4 || ( variant <= 1 && zone >= 4 && zone <= 7 ) ) { return metal_habitat( c, variant, zone ); }
	let room = c.room;
	let hf = c.p.y - METAL_FLOOR_Y;
	let fp = max( c.footprint, 0.00005 );
	let uv = c.uv;
	// walls lay out in ( u, height above floor ) so the bands sit at real heights in every room
	let lv = select( uv.y, hf, variant == 0 || variant == 2 );
	let luv = vec2f( uv.x, lv );

	// heights: centre and two forward differences one footprint apart ( the step doubles as the filter )
	let e = max( fp, 0.0002 );
	// facing walls share a room and a plane coordinate: a small per-face shift of the room id gives each its own hatches,
	// grilles and fastener hashes ( it moves the column seams by under 10 mm )
	let roomH = room + 0.01 * ( select( 0.0, 1.0, c.n.x < 0.0 ) + select( 0.0, 2.0, c.n.z < 0.0 ) );
	// the corridor and lounge plate has its rivets painted over ( see lived, below )
	// painted plate only: not the bare steel kick plate below 0.30 m, nor bare doors and ribs
	let softR = select( 0.0, 1.0, ( zone == 1 || zone == 2 ) && variant <= 1 && ! ( variant == 0 && hf < 0.30 ) );
	let H0 = metal_height( luv, hf, variant, roomH, fp, softR );
	let Hx = metal_height( luv + vec2f( e, 0.0 ), hf, variant, roomH, fp, softR );
	let Hy = metal_height( luv + vec2f( 0.0, e ), hf + select( 0.0, e, variant == 0 || variant == 2 ), variant, roomH, fp, softR );
	var gx = ( Hx.h - H0.h ) / e;
	var gy = ( Hy.h - H0.h ) / e;

	let L = metal_layout( luv, hf, variant, roomH );
	let pid = L.id + vec2f( roomH * 7.0, f32( variant ) * 13.0 );
	let ph = vec4f( hash21( pid ), hash21( pid + 0.37 ), hash21( pid + 0.71 ), hash21( pid + 0.13 ) );
	// each panel reads the micro tiles at its own offset
	let mo = ph.xy * ${ METAL_MICRO_M.toFixed( 3 ) };
	let mn = sxTexUV( t_metal_panel_micro_n, luv + mo, c, ${ METAL_MICRO_M.toFixed( 3 ) } );
	let mm = sxTexUV( t_metal_panel_micro_m, luv + mo, c, ${ METAL_MICRO_M.toFixed( 3 ) } );
	let ma = sxTexUV( t_metal_panel_macro, luv, c, ${ METAL_MACRO_M.toFixed( 3 ) } );

	// how hard each room works its metal: the bridge is kept, engineering and aft are worked
	// bridge 0.3, corridor and crew 0.45, systems and stores 0.55, engineering and aft 0.75
	let roomWear = select( select( select( select( 0.45, 0.75, ( room > 5.5 && room < 7.5 ) ), 0.55, room > 2.5 && room < 5.5 ), 0.3, room < 0.5 ), 0.75, zone == 8 );
	let roomDirt = roomWear * select( 1.0, 0.4, variant == 3 ); // doors get wiped
	// the corridor and the lounge are lived in, not worked: their rivets are painted over with the plate, so the dome's
	// outline reads as a soft shadow rather than a dark ring, and hands grey the plate beside the door jambs
	let lived = select( 0.0, 1.0, zone == 1 || zone == 2 );
	let kick = variant == 0 && hf < 0.30;
	let bareBase = variant >= 2 || kick;

	// paint colour: one blue-grey language aboard, lighter upper bands, a warmer grey in the working rooms
	var paint = vec3f( 0.30, 0.33, 0.35 );
	if ( variant == 1 ) { paint = vec3f( 0.24, 0.25, 0.26 ); }
	if ( variant == 0 && L.band >= 2.0 ) { paint = vec3f( 0.34, 0.36, 0.375 ); }
	paint = mix( paint, vec3f( 0.31, 0.32, 0.31 ), select( 0.0, 0.6, ( room > 5.5 && room < 7.5 ) ) );
	// engineering: machinery green-grey below, dark gunmetal above, a dark service ceiling
	let eng = zone == 8;
	if ( eng ) {
		paint = select( select( vec3f( 0.20, 0.25, 0.23 ), vec3f( 0.15, 0.165, 0.175 ), L.band >= 2.0 ), vec3f( 0.11, 0.115, 0.12 ), variant == 1 );
	}
	// every plate its own batch and wear: tone ±9 %, a slight hue drift, its own sheen ( set below )
	paint *= 0.91 + 0.18 * ph.z + 0.10 * ( ma.r - 0.5 );
	paint *= vec3f( 1.0 + 0.04 * ( ph.w - 0.5 ), 1.0, 1.0 - 0.04 * ( ph.w - 0.5 ) );
	// bare brushed steel: albedo is F0 ( the cabin path gives metals an ambient specular from the room fill )
	let steel = vec3f( 0.58, 0.59, 0.60 ) * ( 0.92 + 0.12 * mm.r );

	// chips: ragged micro shapes gated by the wear field, crowding seams, panel edges and fasteners
	let ds = min( abs( L.d.x ), abs( L.d.y ) );
	// where things hit: seams and panel edges, round fastener heads, outer corners and bevels ( curvature ), door feet
	let doorFoot = select( 0.0, 0.8 * ( 1.0 - smoothstep( 0.12, 0.3, hf ) ), variant == 3 );
	let edge = exp( - ds / 0.010 ) + 0.7 * H0.near + sat( c.curv / 80.0 ) + doorFoot;
	// shapes from the micro noise ( 2 to 30 mm ), how many from the room, the macro wear field and the nearness of an edge;
	// away from every edge chips are rare ( an occasional knock )
	let field = 0.5 + ( mn.a - 0.5 ) * 2.0; // not clamped: a saturated field would beat every threshold
	let thr = 0.985 + 0.09 * ( 1.0 - sat( edge ) ) - roomWear * ( 0.003 + 0.5 * edge ) * ( 0.4 + 1.2 * ma.a ) - 0.01 * ph.w;
	let fpChip = sat( fp / 0.002 ); // soften the chip edge as the pixel grows
	let cw = 0.008 + 0.04 * fpChip;
	// a chip opens to the dark primer first; deeper in, the coat is gone to bright metal
	let primer0 = smoothstep( thr, thr + cw, field ) * select( 1.0, 0.0, bareBase );
	let chip = smoothstep( thr + 0.06, thr + 0.06 + cw, field ) * select( 1.0, 0.0, bareBase );
	let primer = primer0 - chip;

	var alb: vec3f;
	var rough: f32;
	var metal: f32;
	if ( bareBase ) {
		// brushed steel: streaks along u, a doors-and-frames sheen; kick plates scuffed harder
		alb = steel;
		metal = METAL_BARE;
		rough = 0.28 + 0.10 * ( 1.0 - mm.r ) + select( 0.0, 0.08, kick ) + 0.12 * ph.z;
		alb *= 0.92 + 0.14 * ph.y;
	} else {
		alb = paint;
		metal = 0.0;
		rough = 0.36 + 0.22 * ph.y; // some plates satin, some flat
		// rivets wear through their paint on the dome
		let domeWear = H0.rivet * smoothstep( 0.4, 0.8, field + roomWear * 0.25 ) * ( 1.0 - 0.7 * H0.rivet * softR );
		// the broken paint edge: a thin dark lip where the coat lifts, then the dark grey-green primer
		let lip = ( smoothstep( thr - 0.01, thr, field ) - primer0 ) * ( 1.0 - fpChip );
		alb = mix( alb, vec3f( 0.13, 0.15, 0.13 ), primer );
		alb *= 1.0 - 0.3 * lip;
		rough = mix( rough, 0.7, primer );
		let bare = max( chip, domeWear );
		// under the primer: the aluminium skin, bright, scuffed
		alb = mix( alb, vec3f( 0.86, 0.87, 0.88 ), bare );
		metal = mix( metal, METAL_BARE, bare );
		rough = mix( rough, 0.38, bare );
	}
	// screw heads: painted over ( a shade darker, a little glossier from the brush ) or bare stainless
	let painted = sat( H0.head - H0.bare ) * select( 1.0, 0.0, bareBase );
	alb = mix( alb, alb * 0.9, painted );
	rough = mix( rough, rough - 0.06, painted );
	let scr = H0.bare;
	alb = mix( alb, vec3f( 0.62, 0.62, 0.63 ), scr );
	metal = mix( metal, METAL_BARE, scr );
	rough = mix( rough, 0.34, scr );

	// stiffeners and bolt plates: a darker gunmetal coat, glossier, its edges rubbed to metal
	let fr = H0.frame * select( 1.0, 0.0, bareBase && ! kick );
	alb = mix( alb, paint * vec3f( 0.62, 0.64, 0.66 ), fr * ( 1.0 - H0.head ) );
	rough = mix( rough, 0.32, fr * ( 1.0 - H0.head ) );
	// welds: heat-tinted bare steel, rough
	alb = mix( alb, vec3f( 0.30, 0.27, 0.24 ), H0.weld );
	metal = mix( metal, 1.0, H0.weld * 0.8 );
	rough = mix( rough, 0.55, H0.weld );
	// hatch lids: a fresher coat than the plate round them
	alb = mix( alb, alb * 1.08, H0.hatch );
	rough = mix( rough, rough - 0.05, H0.hatch );
	// hazard stripes: 45° yellow and black on engineering and aft kick plates and round some ceiling hatches, worn at the toe
	let hz = select( 0.0, 1.0, ( kick && ( room > 5.5 && room < 7.5 ) && ph.w > 0.45 ) || ( variant == 1 && H0.hatch > 0.0 && ph.w > 0.5 ) );
	if ( hz > 0.0 ) {
		// where: a 180 mm band on the kick plate; overhead a 50 mm frame round the hatch
		let hd = metal_rbox( L.q - L.size * 0.5, vec2f( 0.25, 0.20 ), 0.02 );
		let ceilRing = smoothstep( 0.008 - fp, 0.008 + fp, hd ) * ( 1.0 - smoothstep( 0.058 - fp, 0.058 + fp, hd ) );
		let kickBand = smoothstep( 0.06 - fp, 0.06 + fp, hf ) * ( 1.0 - smoothstep( 0.24 - fp, 0.24 + fp, hf ) );
		let zone = select( kickBand, ceilRing, variant == 1 );
		let sw = ( luv.x + luv.y ) / 0.10;
		let st = abs( fract( sw ) - 0.5 ) * 2.0;
		let stw = fp / 0.05;
		let yel = mix( smoothstep( 0.5 - stw, 0.5 + stw, st ), 0.5, sat( stw * 2.0 - 0.5 ) );
		let col = mix( vec3f( 0.035, 0.035, 0.035 ), vec3f( 0.55, 0.40, 0.07 ), yel );
		let worn = smoothstep( 0.80, 0.86, field + 0.25 * ( 1.0 - smoothstep( 0.06, 0.12, hf ) ) * select( 1.0, 0.0, variant == 1 ) + 0.3 * exp( - min( abs( L.d.x ), abs( L.d.y ) ) / 0.02 ) );
		let m = zone * ( 1.0 - worn ) * ( 1.0 - H0.head );
		alb = mix( alb, col, m );
		metal = mix( metal, 0.0, m );
		rough = mix( rough, 0.5, m );
	}
	// engineering's safety band: 60 mm of yellow along the main panel's top seam, worn where it is touched
	if ( eng && variant == 0 ) {
		let sb = smoothstep( 1.43 - fp, 1.43 + fp, hf ) * ( 1.0 - smoothstep( 1.49 - fp, 1.49 + fp, hf ) ) * ( 1.0 - H0.head );
		let sbw = smoothstep( 0.82, 0.9, field + 0.1 );
		alb = mix( alb, vec3f( 0.58, 0.42, 0.06 ) * ( 0.9 + 0.2 * ma.r ), sb * ( 1.0 - sbw ) );
		metal = mix( metal, 0.0, sb );
		rough = mix( rough, 0.5, sb );
	}
	// door leaves: shoes scuff the brushed kick band in long horizontal marks, densest at the toe
	if ( variant == 3 ) {
		let toe = 1.0 - smoothstep( 0.08, 0.45, hf );
		let sc = smoothstep( 0.4, 0.8, metal_texK( t_metal_panel_micro_m, luv + vec2f( 0.37, 0.0 ), vec2f( 0.35, 2.5 ), c, ${ METAL_MICRO_M.toFixed( 3 ) } ).g + 0.35 * ma.a ) * toe;
		alb = mix( alb, alb * 1.18, sc * 0.7 );
		rough = mix( rough, 0.5, sc * 0.6 );
	}
	// grilles: the louvre slots are dark
	alb *= 1.0 - 0.8 * H0.grille;

	// brushed and micro relief: pits show fully on bare metal, softened under paint
	let pit = vec2f( mn.r - 0.5, mn.g - 0.5 ) / ${ MICRO_GRAD.toFixed( 3 ) };
	let pitAmt = mix( 0.35, 1.0, metal ) * ( 0.5 + 0.5 * roomWear );
	gx += pit.x * pitAmt;
	gy += pit.y * pitAmt;
	if ( metal > 0.2 ) {
		// brushing roughens across the grain: a faint slope from the streak tone
		alb *= 0.96 + 0.08 * mm.r;
	}

	// scratches: bright on bare, lighter paint on paint
	let scratch = mm.g * ( 0.25 + 0.75 * roomWear ) * select( 0.6, 1.0, bareBase || hf < 1.2 );
	alb = mix( alb, select( paint * 1.25, steel * 1.15, metal > 0.2 ), scratch * 0.5 );
	rough = mix( rough, select( 0.32, 0.22, metal > 0.2 ), scratch * 0.6 );

	// corrosion specks: oxide brown, in the working rooms and low down
	let low = 1.0 - smoothstep( 0.2, 0.9, hf );
	// clustered by the grime field, crowding the low band and the panel edges
	let speckAmt = sat( 0.05 + 0.8 * roomWear * ( 0.3 + low ) * ( 0.3 + ma.g ) ) * ( 0.06 + 0.35 * mn.b + 0.9 * edge );
	let speck = smoothstep( 0.35, 0.8, mm.a ) * sat( speckAmt ) * select( 1.0, 0.35, metal > 0.2 );
	alb = mix( alb, alb * vec3f( 0.45, 0.33, 0.25 ), speck );
	rough = mix( rough, 0.8, speck );

	// rust streaks under fasteners, engineering and aft mostly
	let drip = H0.below * roomWear * roomWear * ( 0.3 + 0.7 * ma.b ) * select( 1.0, 0.0, variant == 1 );
	alb = mix( alb, vec3f( 0.20, 0.11, 0.06 ), drip * 0.45 );

	// grime: blotches, darker toward the floor and in every cavity; drips hang below horizontal seams
	let below = sat( - L.d.y / 0.05 ) * exp( - max( - L.d.y, 0.0 ) / 0.04 ) * select( 1.0, 0.0, variant == 1 );
	var grime = ma.g * 0.22 * roomDirt + low * 0.3 * roomDirt + below * 0.25 * ma.b * roomDirt;
	// only round the painted-over rivets themselves ( softR, H0.rivet: rivets only, never the kick plate's bolts )
	let cavS = H0.cav * ( 1.0 - 0.5 * H0.rivet * softR );
	grime += cavS * 0.7 + mn.b * 0.4;
	grime += exp( - ds / 0.006 ) * 0.3 * roomDirt;
	// toward the inside corners: the floor angle and the ceiling angle collect dirt and shadow
	let toFloor = exp( - hf / 0.12 ) * select( 1.0, 0.0, variant == 1 );
	let toCeil = smoothstep( 2.25, 2.60, hf ) * select( 0.0, 1.0, variant == 0 );
	grime += ( 0.35 * toFloor + 0.2 * toCeil ) * ( 0.5 + roomDirt );
	grime = sat( grime );
	alb = mix( alb, alb * vec3f( 0.38, 0.36, 0.33 ), grime );
	rough = mix( rough, 0.8, grime * 0.6 );
	metal = mix( metal, metal * 0.7, grime * 0.5 );

	// hands: prints and smears around hand height ( 0.8 to 1.6 m ), doors near the leading edge everywhere they get pushed
	let hand = smoothstep( 0.7, 0.95, hf ) * ( 1.0 - smoothstep( 1.45, 1.75, hf ) );
	// doors: thickest near the meeting edge ( uv.x is metres in from it ), where the leaf is pushed
	var prints = mm.b * hand * select( 0.45, 0.4 + 0.8 * exp( - max( uv.x, 0.0 ) / 0.3 ), variant == 3 ) * ( 0.4 + 0.6 * roomWear );
	if ( lived > 0.5 && variant == 0 ) { prints = max( prints, smoothstep( 0.25, 0.7, mm.b ) * hand * metal_doorNear( c.hull ) * 0.8 ); }
	rough = mix( rough, select( rough - 0.14, rough + 0.12, metal > 0.2 ), prints );
	alb *= 1.0 - 0.06 * prints;

	// holes are dark
	alb *= 1.0 - 0.85 * H0.hole;

	s.albedo = clamp( alb, vec3f( 0.0 ), vec3f( 1.0 ) );
	s.rough = clamp( rough, 0.12, 0.95 );
	s.metal = sat( metal );
	s.nT = normalize( vec3f( - gx, - gy, 1.0 ) );
	s.ao = sat( 1.0 - 0.85 * cavS - 0.35 * mn.b * pitAmt - 0.9 * H0.hole ) * ( 1.0 - 0.35 * toFloor - 0.25 * toCeil );
	return s;
}
`;

export default {
	kind: 'metal_panel',
	maps: [
		{ label: 'micro_n', width: 1024, height: 1024, metres: METAL_MICRO_M, wgsl: MICRO_N },
		{ label: 'micro_m', width: 1024, height: 1024, metres: METAL_MICRO_M, wgsl: MICRO_M },
		{ label: 'macro', width: 1024, height: 1024, metres: METAL_MACRO_M, wgsl: MACRO },
		{ label: 'hab', width: 1024, height: 1024, metres: METAL_HAB_M, wgsl: HAB },
	],
	wgsl: SURF,
};
