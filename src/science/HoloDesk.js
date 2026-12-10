import { Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { readBuffer } from '../engine/gpu/Readback.js';
import { holoCanvasMaterial } from '../cockpit/HoloBrowser.js';
import { SCIENCE_STATION, scienceFrame, scienceQuads, scienceBar } from '../cockpit/layout.js';

// The science station's projection, the holo browser's look across the bridge ( HoloBrowser ): the three panes, the TARGET strip and
// the control pad are cockpit screens drawn as holograms ( holoCanvasMaterial: additive light, the canvas' alpha its strength ) by the
// post's hologram overlay at output resolution; here the rest of the light: a beam from each projector bar up to its pane's lower
// edge, a smoked scrim behind each pane ( so a bright sky does not wash it out ), and the desk's projection glass with its lit rim,
// a faint grid and the spill of light round the pad and the strip. Every gain follows the eye's adaptation ( frame: the auto
// exposure read back a few times a second while near, as the browser's ).
//
//   const desk = new HoloDesk( app )   once the deck's screens are mounted ( their meshes join the hologram overlay here )
//   desk.matFn                         ( key, texture ) -> the hologram material for a screen ( Cockpit.mountScience )
//   desk.attach( keys )                the mounted screens' keys: their meshes go to the overlay with the beams
//   desk.frame( dt )                   while the station is near

const S = SCIENCE_STATION;
const AE_REF = 2.0; // the auto exposure the gains are set for
const baseGain = ( m ) => { m.baseGain = m.uniforms.gain.value; return m; };

function beamMaterial() {

	return baseGain( new Material( {
		name: 'science beam', lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let u = in.uv.x; let v = in.uv.y; // v: 0 at the bar, 1 at the pane
	let t = frame.time;
	let edge = smoothstep( 0.0, 0.08, u ) * smoothstep( 1.0, 0.92, u );
	let fall = pow( 1.0 - v, 1.6 ) * 0.85 + 0.15 * smoothstep( 0.8, 1.0, v );
	let rays = 0.75 + 0.25 * sin( u * 140.0 + sin( u * 23.0 + t * 0.7 ) * 2.0 );
	let lens = exp( - v * v * 900.0 ) * 6.0;
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 0.25, 0.75, 1.0 ) * ( 0.05 * fall * rays + lens * 0.12 ) * edge * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} ) );

}

function scrimMaterial() {

	return baseGain( new Material( {
		name: 'science scrim', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { dark: [ 'f32', 0.85 ], gain: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let e = min( min( in.uv.x, 1.0 - in.uv.x ), min( in.uv.y, 1.0 - in.uv.y ) );
	s.albedo = vec3f( 0.0, 0.012, 0.02 ) * mat.gain;
	s.alpha = mat.dark * smoothstep( 0.0, 0.004, e ) * select( 0.5, 1.0, in.front );
`,
	} ) );

}

// the desk's glass: uv carries ( angle, radius ) about the eye. pad, strip: the two lit rectangles' centres and half sizes, metres in
// the glass' own plane ( across, away from the eye )
const INSET = 0.028;
function glassMaterial() {

	const Q = scienceQuads(), e = S.eye, F = scienceFrame(), eye = F.at( e.x, S.deskY, e.z );
	const local = ( p ) => { const d = p.clone().sub( eye ); return [ d.dot( F.right ), - d.dot( F.back ) ]; };
	const pad = Q.sci_pad, pc = local( pad.center );
	const tg = Q.sci_target, lo = tg.center.clone().addScaledVector( tg.up, - tg.h / 2 ), hi = tg.center.clone().addScaledVector( tg.up, tg.h / 2 );
	const tc = local( lo.clone().add( hi ).multiplyScalar( 0.5 ) ), tdep = local( hi )[ 1 ] - local( lo )[ 1 ];
	return baseGain( new Material( {
		name: 'science desk glass', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: {
			gain: [ 'f32', 1 ],
			pad: [ 'vec4f', [ pc[ 0 ], pc[ 1 ], pad.w / 2 + 0.012, pad.h / 2 + 0.012 ] ],
			strip: [ 'vec4f', [ tc[ 0 ], tc[ 1 ], tg.w / 2 + 0.01, tdep / 2 + 0.01 ] ],
			ring: [ 'vec4f', [ S.deskIn + INSET, S.deskOut - INSET, S.deskSpan - INSET / S.deskOut, 0 ] ],
		},
		surface: /* wgsl */`
	let t = in.uv.x; let r = in.uv.y;
	let p = vec2f( r * sin( t ), r * cos( t ) );
	let q1 = abs( p - mat.pad.xy ) - mat.pad.zw;
	let d1 = length( max( q1, vec2f( 0.0 ) ) ) + min( max( q1.x, q1.y ), 0.0 );
	let q2 = abs( p - mat.strip.xy ) - mat.strip.zw;
	let d2 = length( max( q2, vec2f( 0.0 ) ) ) + min( max( q2.x, q2.y ), 0.0 );
	let spill = max( select( exp( - d1 * 16.0 ), 1.0, d1 < 0.0 ), 0.7 * select( exp( - d2 * 22.0 ), 1.0, d2 < 0.0 ) );
	let gp = abs( fract( p / 0.05 ) - 0.5 );
	let grid = ( 1.0 - smoothstep( 0.0, 0.02, min( gp.x, gp.y ) ) ) * ( 1.0 - spill );
	let edge = min( min( r - mat.ring.x, mat.ring.y - r ), ( mat.ring.z - abs( t ) ) * r );
	let rim = 0.4 * exp( - edge * 700.0 ) + 0.03 * exp( - edge * 60.0 );
	let glow = vec3f( 0.18, 0.62, 1.0 ) * ( 0.03 * spill + 0.004 * grid + rim );
	s.albedo = vec3f( 0.004, 0.008, 0.011 ) * mat.gain;
	s.emissive = glow * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} ) );

}

function glassGeometry() {

	const F = scienceFrame(), e = S.eye, y = S.deskY + 0.0012, N = 28;
	const ri = S.deskIn + INSET, ro = S.deskOut - INSET, span = S.deskSpan - INSET / S.deskOut;
	const P = [], UV = [], NR = [];
	const at = ( t, r ) => F.at( e.x + r * Math.sin( t ), y, e.z - r * Math.cos( t ) );
	for ( let i = 0; i < N; i ++ ) {

		const a = - span + 2 * span * i / N, b = - span + 2 * span * ( i + 1 ) / N;
		for ( const [ t, r ] of [ [ a, ri ], [ a, ro ], [ b, ro ], [ a, ri ], [ b, ro ], [ b, ri ] ] ) { P.push( ...at( t, r ).toArray() ); UV.push( t, r ); NR.push( 0, 1, 0 ); }

	}
	return geometry( P, NR, UV );

}

function geometry( P, NR, UV ) {

	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( NR ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( UV ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// a quad: a0 a1 at v = 0, b0 b1 at v = 1
function sheet( a0, a1, b0, b1, n ) {

	const P = [ ...a0.toArray(), ...a1.toArray(), ...b1.toArray(), ...a0.toArray(), ...b1.toArray(), ...b0.toArray() ];
	const N = []; for ( let i = 0; i < 6; i ++ ) N.push( n.x, n.y, n.z );
	return geometry( P, N, [ 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 ] );

}

export class HoloDesk {

	constructor( app ) {

		this.app = app;
		const ship = app.cockpit.ship;
		this.exposure = 1; this.adapt = 1;
		this.holo = []; // the overlay's: the screens and the beams
		this.meshes = []; // in the scene: scrims and glass
		this.matFn = ( k, tex ) => holoCanvasMaterial( k, tex, k === 'sci_pad' || k === 'sci_target' ? 1 : 0 );
		const Q = scienceQuads(), lift = new Vector3( 0, 0.048, 0 );
		for ( const k of S.panes ) {

			const q = Q[ 'sci_' + k ], [ a, b ] = scienceBar( k );
			const lo = ( s ) => q.center.clone().addScaledVector( q.right, s * q.w / 2 ).addScaledVector( q.up, - q.h / 2 );
			const n = new Vector3().subVectors( lo( - 1 ), a ).cross( new Vector3().subVectors( b, a ) ).normalize();
			this.holo.push( ship.addInterior( 'science_beam_' + k, new Mesh( sheet( a.clone().add( lift ), b.clone().add( lift ), lo( - 1 ), lo( 1 ), n ), beamMaterial() ) ) );
			const c = q.center.clone().addScaledVector( q.normal, - 0.012 );
			const P = ( sx, sy ) => c.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			this.meshes.push( ship.addInterior( 'science_scrim_' + k, new Mesh( sheet( P( - 1, - 1 ), P( 1, - 1 ), P( - 1, 1 ), P( 1, 1 ), q.normal ), scrimMaterial() ) ) );

		}
		this.glass = ship.addInterior( 'science_glass', new Mesh( glassGeometry(), glassMaterial() ) );
		this.glass.castShadow = false;
		this.meshes.push( this.glass );

	}

	// the mounted screens' meshes join the beams in the hologram overlay
	attach( meshes ) {

		this.holo.push( ...meshes );
		const post = this.app.post;
		if ( post && post.holo && post.holo.add ) post.holo.add( this.holo );

	}

	frame( dt ) {

		const post = this.app.post;
		if ( ! post || ! post.exposure ) return;
		this._aeT = ( this._aeT || 0 ) - dt;
		if ( this._aeT <= 0 && ! this._aeBusy ) {

			this._aeT = 0.25; this._aeBusy = true;
			readBuffer( post.exposure, 4 ).then( ( b ) => { const e = new Float32Array( b )[ 0 ]; if ( e > 0 && isFinite( e ) ) this.exposure = e; } ).catch( () => {} ).finally( () => { this._aeBusy = false; } );

		}
		const want = Math.min( 1, AE_REF / Math.max( 1e-3, this.exposure || 1 ) );
		const was = this.adapt;
		this.adapt += ( want - this.adapt ) * Math.min( 1, dt * 4 );
		if ( Math.abs( this.adapt - was ) < 1e-4 && this._set ) return;
		this._set = true;
		for ( const m of [ ...this.holo, ...this.meshes ] ) if ( m && m.material.baseGain !== undefined ) m.material.set( 'gain', m.material.baseGain * this.adapt );

	}

}
