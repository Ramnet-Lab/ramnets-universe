// Consoles and desks of the Asterline interior: the helm dash, its trim and knobs, rack and station desks.
//
// Contract ( src/ship/interior/surface.js ): exports { kind, maps, wgsl }; maps are seamless tiles baked once by
// `bake_console_<label>( uv, metres ) -> vec4f`, bound as t_console_<label>, sampled with sxTex / sxTexUV.
// surf_console( c: SurfCtx ) -> Surf runs in non-uniform control flow: no textureSample, dpdx or fwidth in here.
//
// Variants ( SurfCtx.variant = the dash mesh's vertex colour r ):
//   0 body   charcoal soft-touch coating, a fine moulded stipple, polished and smudged where hands rest
//   1 trim   satin dark anodised aluminium, brushed along the run, bright chips on the edges
//   2 knob   black anodised machined aluminium, fine turning marks, glossy
//   4 seat   dark twill upholstery
//   5 panel  matte powder-coated inset panels, orange-peel finish
//   6 metal  worn brushed steel: posts, stems, fittings; scratches and rubbed patches
// Where core gives a flat face's own coordinates ( c.panel, c.panelU, c.panelV ): stainless button-head screws 30 mm in from
// each corner ( 12 mm on trim ), one near each end of a narrow strip, an engraved frame and a legend cartouche on faces 0.14 m and up.
// ( 3, the dash floor, is routed to the deck module. )
//
// Maps ( rgba8unorm with mips: brushed 1024^2 5.33 MiB, the rest 512^2 1.33 MiB each, 9.3 MiB ):
//   stipple  0.04 m  soft-touch micro stipple, 0.2 .. 0.35 mm bumps
//   brushed  0.20 m  brushing along u ( 0.4 and 1.1 mm lines ) with a few cross scratches
//   powder   0.12 m  orange peel, 2 .. 4 mm waves of ~15 um
//   twill    0.03 m  2/1 twill, 0.5 mm threads
// Channels: r, g height slope ( 0.5 + slope * gain, gain per map below ), b cavity, a tone ( 0.5 neutral ).


const HELPERS = /* wgsl */`
fn console_lat( c: vec2i, per: vec2i, seed: u32 ) -> f32 {
	let w = vec2u( u32( ( ( c.x % per.x ) + per.x ) % per.x ), u32( ( ( c.y % per.y ) + per.y ) % per.y ) );
	return hashU( w.x * 7919u + seed, w.y * 104729u + 7u );
}
// periodic value noise with separate periods along u and v ( for brushing )
fn console_pnoise( p: vec2f, per: vec2i, seed: u32 ) -> f32 {
	let q = p * vec2f( per );
	let i = vec2i( floor( q ) );
	let u = fract( q );
	let s = u * u * u * ( u * ( u * 6.0 - 15.0 ) + 10.0 );
	return mix( mix( console_lat( i, per, seed ), console_lat( i + vec2i( 1, 0 ), per, seed ), s.x ), mix( console_lat( i + vec2i( 0, 1 ), per, seed ), console_lat( i + vec2i( 1, 1 ), per, seed ), s.x ), s.y ) * 2.0 - 1.0;
}
fn console_fbm( p: vec2f, base: i32, seed: u32 ) -> f32 {
	var a = 0.0; var w = 0.5; var b = base;
	for ( var i = 0u; i < 4u; i ++ ) { a += w * console_pnoise( p, vec2i( b ), seed + i ); w *= 0.55; b *= 2; }
	return a;
}
fn console_cell( p: vec2f, per: i32, seed: u32 ) -> vec3f {
	let q = p * f32( per );
	let i = vec2i( floor( q ) );
	let f = fract( q );
	var d1 = 9.0; var d2 = 9.0; var id = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let h = vec2f( console_lat( c, vec2i( per ), seed ), console_lat( c, vec2i( per ), seed + 101u ) );
			let o = vec2f( f32( x ), f32( y ) ) + 0.1 + 0.8 * h - f;
			let d = dot( o, o );
			if ( d < d1 ) { d2 = d1; d1 = d; id = h.x; } else if ( d < d2 ) { d2 = d; }
		}
	}
	return vec3f( sqrt( d1 ), sqrt( d2 ), id );
}
struct console_H { h: f32, cav: f32, tone: f32 }
fn console_stippleH( uv: vec2f ) -> console_H {
	var o: console_H;
	let a = console_cell( uv, 140, 3u );
	let b = console_cell( uv + 0.37, 90, 9u );
	let bump = 1.0 - smoothstep( 0.05, 0.42, a.x );
	let bump2 = 1.0 - smoothstep( 0.05, 0.38, b.x );
	o.h = 0.000022 * bump * ( 0.7 + 0.6 * a.z ) + 0.000016 * bump2 * b.z + 0.000006 * console_fbm( uv, 30, 13u );
	o.cav = 0.75 + 0.25 * max( bump, bump2 );
	o.tone = 0.5 + 0.18 * console_fbm( uv, 3, 17u );
	return o;
}
// one long scratch per cell of an 6 x 6 grid ( random direction, length, depth ), searched in the 3 x 3 neighbourhood
fn console_scratch( uv: vec2f ) -> f32 {
	let per = 6;
	let q = uv * f32( per );
	let i = vec2i( floor( q ) );
	var m = 0.0;
	for ( var y = -1; y <= 1; y ++ ) {
		for ( var x = -1; x <= 1; x ++ ) {
			let c = i + vec2i( x, y );
			let h0 = console_lat( c, vec2i( per ), 201u );
			let h1 = console_lat( c, vec2i( per ), 202u );
			let h2 = console_lat( c, vec2i( per ), 203u );
			let ctr = vec2f( c ) + vec2f( h0, h1 );
			let ang = h2 * 3.14159265;
			let d = vec2f( cos( ang ), sin( ang ) );
			let len = 0.3 + 0.9 * h0;
			let rel = q - ctr;
			let t = clamp( dot( rel, d ), - len, len );
			let dist = length( rel - d * t ) / f32( per ); // tile units
			let taper = 1.0 - abs( t ) / len;
			m = max( m, ( 1.0 - smoothstep( 0.0005, 0.0016, dist ) ) * taper * step( 0.35, h1 ) );
		}
	}
	return m;
}
fn console_brushedH( uv: vec2f ) -> console_H {
	var o: console_H;
	let lines = console_pnoise( uv, vec2i( 3, 512 ), 31u ) * 0.6 + console_pnoise( uv, vec2i( 7, 180 ), 32u ) * 0.4;
	let sc = console_scratch( uv );
	o.h = 0.000004 * lines - 0.000004 * sc;
	o.cav = 1.0 - 0.3 * sc;
	o.tone = 0.5 + 0.22 * lines + 0.12 * console_fbm( uv, 4, 37u ) + 0.3 * sc;
	return o;
}
fn console_powderH( uv: vec2f ) -> console_H {
	var o: console_H;
	let peel = console_fbm( uv, 40, 41u );
	o.h = 0.000016 * peel + 0.000003 * console_pnoise( uv, vec2i( 300 ), 47u );
	o.cav = 0.85 + 0.15 * sat( peel + 0.5 );
	o.tone = 0.5 + 0.15 * console_fbm( uv, 4, 49u );
	return o;
}
// 2/1 twill: 60 threads per tile each way, the float steps one thread per row
fn console_twillH( uv: vec2f ) -> console_H {
	var o: console_H;
	let q = uv * 60.0;
	let ix = i32( floor( q.x ) ) % 60; let iy = i32( floor( q.y ) ) % 60;
	let fx = fract( q.x ) - 0.5; let fy = fract( q.y ) - 0.5;
	let warpUp = ( ( ix - iy + 60 ) % 3 ) != 0;
	let pw = sqrt( sat( 1.0 - 4.0 * fx * fx ) );
	let pf = sqrt( sat( 1.0 - 4.0 * fy * fy ) );
	let hw = pw * select( 0.55, 1.0, warpUp );
	let hf = pf * select( 1.0, 0.55, warpUp );
	o.h = 0.0001 * max( hw, hf ) + 0.00001 * console_fbm( uv, 120, 51u );
	o.cav = 0.45 + 0.55 * max( hw, hf );
	o.tone = 0.5 + 0.1 * ( console_lat( vec2i( select( iy, ix, hw > hf ), 0 ), vec2i( 60 ), 53u ) - 0.5 ) + 0.08 * console_fbm( uv, 4, 57u );
	return o;
}
`;

const encode = ( fnName, gain, res ) => /* wgsl */`
	let e = 1.0 / ${ res }.0;
	let hx = ( ${ fnName }( uv + vec2f( e, 0.0 ) ).h - ${ fnName }( uv - vec2f( e, 0.0 ) ).h ) / ( 2.0 * e * m );
	let hy = ( ${ fnName }( uv + vec2f( 0.0, e ) ).h - ${ fnName }( uv - vec2f( 0.0, e ) ).h ) / ( 2.0 * e * m );
	let c = ${ fnName }( uv );
	return vec4f( sat( 0.5 + hx * ${ gain } ), sat( 0.5 + hy * ${ gain } ), sat( c.cav ), sat( c.tone ) );
`;

// gains: slope range stored = +- 0.5 / gain
const maps = [
	{ label: 'stipple', width: 512, height: 512, metres: 0.04, wgsl: HELPERS + `fn bake_console_stipple( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'console_stippleH', '1.0', 512 ) }}` },
	{ label: 'brushed', width: 1024, height: 1024, metres: 0.2, wgsl: HELPERS + `fn bake_console_brushed( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'console_brushedH', '2.0', 1024 ) }}` },
	{ label: 'powder', width: 512, height: 512, metres: 0.12, wgsl: HELPERS + `fn bake_console_powder( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'console_powderH', '4.0', 512 ) }}` },
	{ label: 'twill', width: 512, height: 512, metres: 0.03, wgsl: HELPERS + `fn bake_console_twill( uv: vec2f, m: f32 ) -> vec4f {${ encode( 'console_twillH', '0.5', 512 ) }}` },
];

const wgsl = /* wgsl */`
fn console_slope( t: vec4f, gain: f32 ) -> vec2f { return ( t.xy - 0.5 ) / gain; }
// antialiased coverage of d < hw, the edge blurred over the pixel footprint
fn console_cover( d: f32, hw: f32, fp: f32 ) -> f32 { return 1.0 - smoothstep( hw - fp, hw + fp, d ); }
struct console_P { slope: vec2f, screw: f32, socket: f32, gap: f32, groove: f32, cartouche: f32 }
// screws at the corners of each flat face and an engraved legend frame, in the face's own metres ( c.panel ).
// The slopes come back in the panel's u, v frame.
fn console_panelDetail( c: SurfCtx, v: f32 ) -> console_P {
	var o: console_P;
	let fp = max( c.footprint, 1e-5 );
	let pu = c.panel.xy;
	let W = c.panel.zw;
	let trim = step( 0.5, v ) * step( v, 1.5 );
	// clear of the rounding of a RoundedBox face ( up to 25 mm, included in its w, h )
	let inset = mix( 0.03, 0.012, trim );
	let R = mix( 0.0035, 0.0025, trim );
	let vis = 1.0 - smoothstep( 0.0008, 0.003, fp );
	// a screw only where the face is big enough to carry four of them
	// a narrow strip ( the faceted wings ) takes one screw across its width near each end: rows of fasteners along the edges
	let strip = min( W.x, W.y ) < inset * 4.0 && min( W.x, W.y ) >= 0.03 && max( W.x, W.y ) >= 0.08;
	if ( min( W.x, W.y ) >= inset * 4.0 || strip ) {
		var ctr = vec2f( select( inset, W.x - inset, pu.x > W.x * 0.5 ), select( inset, W.y - inset, pu.y > W.y * 0.5 ) );
		if ( strip ) {
			let e = 0.018;
			ctr = select( vec2f( select( e, W.x - e, pu.x > W.x * 0.5 ), W.y * 0.5 ), vec2f( W.x * 0.5, select( e, W.y - e, pu.y > W.y * 0.5 ) ), W.x < W.y );
		}
		let rel = pu - ctr;
		let r = length( rel );
		// and never on a curved edge ( a trim face may still be rounded there )
		let flatHere = 1.0 - smoothstep( 15.0, 50.0, c.curv );
		o.screw = console_cover( r, R, fp ) * flatHere;
		o.gap = console_cover( abs( r - R - 0.0003 ), 0.00025, fp ) * vis * flatHere;
		// button head: a low dome
		let k = 0.0011 / ( R * R );
		o.slope -= 2.0 * k * rel * o.screw * vis;
		// hex socket, each screw turned its own way
		let a = 6.2831853 * hashU( u32( ctr.x * 1000.0 + W.x * 7000.0 ), u32( ctr.y * 1000.0 + W.y * 5000.0 ) );
		let ca = cos( a ); let sa = sin( a );
		let hr = abs( vec2f( ca * rel.x - sa * rel.y, sa * rel.x + ca * rel.y ) );
		let hexD = max( hr.x * 0.8660254 + hr.y * 0.5, hr.y );
		o.socket = console_cover( hexD, R * 0.38, fp ) * vis * flatHere;
	}
	// engraved legend frame inside the screws, and a cartouche for a legend on one long side ( faces 0.1 m and up )
	if ( min( W.x, W.y ) >= 0.14 ) {
		let ex = min( pu.x, W.x - pu.x );
		let ey = min( pu.y, W.y - pu.y );
		let fi = 0.042;
		let dE = min( ex, ey );
		let frame = console_cover( abs( dE - fi ), 0.0003, fp ) * step( fi - 0.002, min( ex, ey ) + 0.002 );
		// the cartouche: a 60 x 10 mm rounded slot centred on the long side, 8 mm inside the frame
		let along = select( pu.y - W.y * 0.5, pu.x - W.x * 0.5, W.x >= W.y );
		let across = select( pu.x, pu.y, W.x >= W.y ) - ( fi + 0.008 + 0.005 );
		let rr = vec2f( max( abs( along ) - 0.025, 0.0 ), abs( across ) );
		let cart = console_cover( abs( length( rr ) - 0.005 ), 0.00025, fp );
		o.groove = max( frame, cart ) * vis;
		o.cartouche = console_cover( length( rr ), 0.005, fp );
		// the groove walls: a V of 0.2 mm, slopes across the line ( toward its centre line is down )
		let gx = select( 0.0, select( 1.0, -1.0, pu.x > W.x * 0.5 ), ex <= ey );
		let gy = select( select( 1.0, -1.0, pu.y > W.y * 0.5 ), 0.0, ex <= ey );
		let sd = clamp( ( dE - fi ) / 0.0003, -1.0, 1.0 );
		o.slope += vec2f( gx, gy ) * sd * 0.6 * frame * vis;
	}
	return o;
}

fn surf_console( c: SurfCtx ) -> Surf {
	var s: Surf;
	s.metal = 0.0;
	s.ao = 1.0;
	let v = c.variant;
	var slope = vec2f( 0.0 );
	// where hands rest and reach: the top faces of the helm, the front lip; skin oils polish and smudge them
	let top = smoothstep( 0.35, 0.8, c.n.y );
	// fingertip-sized marks ( ~1.5 cm ) clustered in a few reach zones
	let smudge = smoothstep( 0.25, 0.6, mx_noise_float3( c.hull * vec3f( 5.0, 3.0, 5.0 ) ) ) * smoothstep( 0.2, 0.55, mx_noise_float3( c.hull * 70.0 + 5.0 ) );
	// fine relief fades before it can alias: stipple and twill are sub-millimetre
	let fineVis = 1.0 - smoothstep( 0.0012, 0.005, c.footprint );
	if ( v < 0.5 ) {
		// soft-touch body
		let S = sxTex( t_console_stipple, c, 0.04 );
		let P = sxTex( t_console_powder, c, 0.12 );
		let edgeRub = smoothstep( 15.0, 60.0, c.curv ) * smoothstep( -0.2, 0.4, mx_noise_float3( c.hull * 24.0 ) );
		let polish = max( top * smudge, edgeRub );
		slope = console_slope( S, 1.0 ) * fineVis * ( 1.0 - 0.5 * polish ) + console_slope( P, 4.0 ) * 0.5;
		s.albedo = vec3f( 0.058, 0.06, 0.065 ) * ( 0.88 + 0.24 * S.a ) * ( 1.0 + 0.05 * polish );
		s.rough = clamp( 0.74 + 0.08 * ( 1.0 - S.b ) - 0.14 * polish, 0.45, 0.92 );
		s.ao = mix( 0.8, 1.0, S.b );
	} else if ( v < 1.5 ) {
		// satin dark anodised trim, brushed along u
		let B = sxTex( t_console_brushed, c, 0.2 );
		let chip = smoothstep( 0.6, 0.75, mx_noise_float3( c.hull * 140.0 ) * 0.5 + 0.5 ) * smoothstep( 20.0, 80.0, c.curv ) * smoothstep( 0.0, 0.4, mx_noise_float3( c.hull * 13.0 + 2.0 ) );
		slope = console_slope( B, 2.0 );
		let anod = vec3f( 0.13, 0.133, 0.142 ) * ( 0.85 + 0.3 * B.a );
		s.albedo = mix( anod, vec3f( 0.62, 0.62, 0.63 ), chip );
		s.metal = mix( 0.75, 1.0, chip );
		s.rough = clamp( 0.36 + 0.3 * ( B.a - 0.5 ) + 0.1 * top * smudge - 0.08 * chip, 0.2, 0.7 );
		s.ao = B.b;
	} else if ( v < 2.5 ) {
		// black anodised knobs: fine turning marks ( the brushed map, finer ), glossy
		let B = sxTex( t_console_brushed, c, 0.05 );
		slope = console_slope( B, 2.0 ) * 0.5;
		s.albedo = vec3f( 0.03, 0.031, 0.034 ) * ( 0.9 + 0.2 * B.a );
		s.metal = 0.9;
		s.rough = clamp( 0.26 + 0.1 * ( B.a - 0.5 ) + 0.12 * smudge, 0.15, 0.5 );
		s.ao = B.b;
	} else if ( v < 4.5 ) {
		// dark twill upholstery
		let T = sxTex( t_console_twill, c, 0.03 );
		slope = console_slope( T, 0.5 ) * 0.6 * fineVis;
		s.albedo = vec3f( 0.16, 0.155, 0.15 ) * ( 0.8 + 0.4 * T.a );
		s.rough = 0.88 + 0.08 * ( 1.0 - T.b );
		s.ao = mix( 0.45, 1.0, T.b );
	} else if ( v < 5.5 ) {
		// matte powder-coated inset panels
		let P = sxTex( t_console_powder, c, 0.12 );
		let S = sxTex( t_console_stipple, c, 0.08 );
		slope = console_slope( P, 4.0 ) + console_slope( S, 1.0 ) * 0.15 * fineVis;
		s.albedo = vec3f( 0.045, 0.047, 0.052 ) * ( 0.9 + 0.2 * P.a );
		s.rough = clamp( 0.8 + 0.06 * ( P.a - 0.5 ) - 0.15 * top * smudge, 0.5, 0.95 );
		s.ao = P.b;
	} else {
		// worn brushed steel with rubbed bright patches
		let B = sxTex( t_console_brushed, c, 0.2 );
		let rub = sat( ( mx_noise_float3( c.hull * 60.0 + 3.0 ) * 0.5 + 0.5 ) * 1.3 - 0.35 );
		slope = console_slope( B, 2.0 ) * ( 1.0 - 0.5 * rub );
		s.albedo = vec3f( 0.42, 0.43, 0.45 ) * ( 0.8 + 0.3 * B.a ) * ( 0.9 + 0.2 * rub );
		s.metal = 1.0;
		s.rough = clamp( 0.42 - 0.16 * rub + 0.3 * ( B.a - 0.5 ), 0.18, 0.7 );
		s.ao = B.b;
	}
	// faces with panel coordinates ( the dash: body, trim, inset panels ): corner screws, an engraved legend frame
	if ( c.panel.z > 0.0 && ( v < 1.5 || ( v > 4.5 && v < 5.5 ) ) ) {
		let P = console_panelDetail( c, v );
		let U = c.panelU;
		let Vv = c.panelV;
		slope += P.slope.x * vec2f( dot( U, c.t ), dot( U, c.b ) ) + P.slope.y * vec2f( dot( Vv, c.t ), dot( Vv, c.b ) );
		// stainless button heads, a dark hex socket, a shadow gap round the head
		s.albedo = mix( s.albedo, vec3f( 0.46, 0.46, 0.47 ), P.screw );
		s.metal = mix( s.metal, 1.0, P.screw );
		s.rough = mix( s.rough, 0.32 + 0.12 * smudge, P.screw );
		s.albedo *= 1.0 - 0.85 * P.socket;
		s.rough = mix( s.rough, 0.6, P.socket );
		s.ao *= ( 1.0 - 0.7 * P.socket ) * ( 1.0 - 0.6 * P.gap );
		// engraving: the cut shows the lighter core of the coating, the cartouche is a touch smoother
		s.albedo = mix( s.albedo, s.albedo * 2.2 + 0.015, P.groove * ( 1.0 - P.screw ) );
		s.ao *= 1.0 - 0.25 * P.groove;
		s.rough = clamp( s.rough - 0.06 * P.cartouche, 0.15, 1.0 );
	}
	s.nT = normalize( vec3f( - slope, 1.0 ) );
	return s;
}
`;

export const consoleSurface = { kind: 'console', maps, wgsl };
export default consoleSurface;
