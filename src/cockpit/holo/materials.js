import { Material } from '../../engine/render/Material.js';

// The hologram's materials. All carry a `gain` uniform and remember their base gain ( m.baseGain ): HoloGroup scales it by the auto
// exposure ( exposure.js ) so an additive hologram neither floods when the eye adapts to a dim corner nor greys its smoked backing.
// Every one is unlit and divides its light by the manual exposure as the cabin's own screens do.

const baseGain = ( m ) => { m.baseGain = m.uniforms.gain.value; return m; };

// a canvas on a quad as a hologram: additive light, the canvas' alpha its strength, a slow scan band and a faint flicker; dimmer from
// behind ( it can be walked round ). desk: light falling on a surface ( a keyboard, a pad ): no scan band. deep ( 0 .. 1, default 0 ):
// a contrast curve that sinks a canvas' dim field toward clear glass and keeps its bright content, for a pane over a lit wall ( where
// the eye's exposure leaves a painted field reading milky ); 0 leaves the canvas as painted
export function holoMaterial( name, texture, { desk = false, gain, deep = 0 } = {} ) {

	return baseGain( new Material( {
		name: 'holo ' + name, lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		textures: { hbTex: texture },
		uniforms: { gain: [ 'f32', gain ?? ( desk ? 1.25 : 1.35 ) ], hbKind: [ 'f32', desk ? 1 : 0 ], hbDeep: [ 'f32', deep ] },
		surface: /* wgsl */`
	let tx = textureSample( hbTex, smpAnisoClamp, in.uv );
	let t = frame.time;
	let y = in.uv.y;
	var scan = 1.0;
	if ( mat.hbKind < 0.5 ) {
		scan = 1.0 - 0.10 * smoothstep( 0.86, 1.0, sin( y * 9.0 - t * 1.1 ) ) - 0.035 * ( 0.5 + 0.5 * sin( y * 420.0 + t * 3.0 ) );
	}
	let flick = 0.965 + 0.035 * sin( t * 43.0 ) * sin( t * 5.3 + 1.1 );
	let face = select( 0.38, 1.0, in.front );
	let lum = dot( tx.rgb * tx.a, vec3f( 0.2126, 0.7152, 0.0722 ) );
	let deep = mix( 1.0, pow( clamp( lum * 2.2, 0.0, 1.0 ), 1.6 ), mat.hbDeep );
	s.albedo = vec3f( 0.0 );
	s.emissive = tx.rgb * tx.a * mat.gain * scan * flick * face * deep / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} ) );

}

// the beam: a sheet of faint light from a projector bar ( uv.y 0 ) up to a pane's lower edge ( uv.y 1 ), brightest at the bar. gain:
// its strength ( 1 the browser's; more where a lit room would drown it )
export function beamMaterial( { gain = 1 } = {} ) {

	return baseGain( new Material( {
		name: 'holo beam', lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', gain ] },
		surface: /* wgsl */`
	let u = in.uv.x; let v = in.uv.y;
	let t = frame.time;
	let edge = smoothstep( 0.0, 0.08, u ) * smoothstep( 1.0, 0.92, u );
	let fall = pow( 1.0 - v, 1.6 ) * 0.85 + 0.15 * smoothstep( 0.8, 1.0, v );
	let rays = 0.75 + 0.25 * sin( u * 140.0 + sin( u * 23.0 + t * 0.7 ) * 2.0 );
	let lens = exp( - v * v * 900.0 ) * 6.0; // the lit lens line on the bar
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 0.25, 0.75, 1.0 ) * ( 0.05 * fall * rays + lens * 0.12 ) * edge * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} ) );

}

// behind a pane, a faint smoked field in the scene itself ( normal blending ): the additive pane alone washes out over a bright sky,
// so the scrim dims what lies behind it. Fainter seen from behind
export function scrimMaterial( { dark = 0.85 } = {} ) {

	return baseGain( new Material( {
		name: 'holo scrim', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { dark: [ 'f32', dark ], gain: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let e = min( min( in.uv.x, 1.0 - in.uv.x ), min( in.uv.y, 1.0 - in.uv.y ) );
	s.albedo = vec3f( 0.0, 0.012, 0.02 ) * mat.gain;
	s.alpha = mat.dark * smoothstep( 0.0, 0.004, e ) * select( 0.5, 1.0, in.front );
`,
	} ) );

}

// a desk top's projection glass: dark smoked glass with a lit cyan edge, a faint grid, and a spill of light round up to four projected
// pads. Geometry from glassRing ( uv = angle, radius about the eye ) or glassRect ( uv = metres across, metres away ) in geometry.js.
//   shape  'ring': edges { rIn, rOut, span } ( metres, metres, radians either side ); 'rect': edges { w, d } ( the glass' size );
//          'free': a strip you build ( a swept desk top ): uv = plan metres in your own frame ( the grid and the pads' frame ), and a
//          vec4 'color' attribute ( across, width, along, length ) metres: across 0..width over the strip, along 0..length down it,
//          so the lit rim follows its four edges
//   pads   [ { x, y, hw, hh } ] metres in the glass' uv frame: a pad's centre ( for a ring, across and away from the eye's point;
//          for a rect, from its near edge's middle ) and half extents ( a pad's quad from deskQuad gives them: padRect )
export function glassMaterial( { shape = 'ring', edges = {}, pads = [] } = {} ) {

	const P = [ 0, 1, 2, 3 ].map( ( i ) => pads[ i ] ? [ pads[ i ].x, pads[ i ].y, pads[ i ].hw + 0.01, pads[ i ].hh + 0.01 ] : [ 0, - 99, 0, 0 ] );
	const ring = shape === 'ring' ? [ edges.rIn, edges.rOut, edges.span, 0 ] : shape === 'rect' ? [ edges.w / 2, edges.d, 0, 1 ] : [ 0, 0, 0, 2 ];
	return baseGain( new Material( {
		name: 'holo desk glass', vertexColors: shape === 'free', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', 1 ], ring: [ 'vec4f', ring ], pad0: [ 'vec4f', P[ 0 ] ], pad1: [ 'vec4f', P[ 1 ] ], pad2: [ 'vec4f', P[ 2 ] ], pad3: [ 'vec4f', P[ 3 ] ] },
		surface: /* wgsl */`
	var p = in.uv; // rect: metres across and away
	var edge = 0.0;
	if ( mat.ring.w < 0.5 ) {
		let t = in.uv.x; let r = in.uv.y;
		p = vec2f( r * sin( t ), r * cos( t ) );
		edge = min( min( r - mat.ring.x, mat.ring.y - r ), ( mat.ring.z - abs( t ) ) * r );
	} else if ( mat.ring.w < 1.5 ) {
		edge = min( min( mat.ring.x - abs( p.x ), p.y ), mat.ring.y - p.y );
	} else {
		edge = ${ shape === 'free' ? 'min( min( in.color.r, in.color.g - in.color.r ), min( in.color.b, in.color.a - in.color.b ) )' : '1.0' };
	}
	var spill = 0.0;
	for ( var i = 0; i < 4; i ++ ) {
		var k = mat.pad0;
		if ( i == 1 ) { k = mat.pad1; } else if ( i == 2 ) { k = mat.pad2; } else if ( i == 3 ) { k = mat.pad3; }
		let q = abs( p - k.xy ) - k.zw;
		let d = length( max( q, vec2f( 0.0 ) ) ) + min( max( q.x, q.y ), 0.0 );
		spill = max( spill, select( exp( - d * 16.0 ), 1.0, d < 0.0 ) * step( 0.0001, k.z ) );
	}
	let gp = abs( fract( p / 0.05 ) - 0.5 );
	let grid = ( 1.0 - smoothstep( 0.0, 0.02, min( gp.x, gp.y ) ) ) * ( 1.0 - spill );
	let rim = 0.4 * exp( - edge * 700.0 ) + 0.03 * exp( - edge * 60.0 );
	let glow = vec3f( 0.18, 0.62, 1.0 ) * ( 0.03 * spill + 0.004 * grid + rim );
	s.albedo = vec3f( 0.004, 0.008, 0.011 ) * mat.gain;
	s.emissive = glow * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} ) );

}
