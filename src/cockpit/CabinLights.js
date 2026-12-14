// Derived from Tidewater's src/materials/LocalLights.js (MIT, github.com/dgreenheck/tidewater): the CPU picks the
// lights nearest the camera each frame and packs them into small uniform arrays, and every lit material
// evaluates them in one loop ( Lambert diffuse plus GGX specular ) with a smooth range window on the
// inverse-square law.
//
// Cabin lights of the Asterline: the ceiling and wall strips ( ShipGeometry CABIN_LIGHTS ), the window sill band,
// the door jambs, the amber aisle lamps, the cabinet and workbench indicators, ghzgod's rack LEDs, the chart table's
// hologram, and the screens as area lights tinted by what they show. Differences from upstream:
//   - every light is a segment ( a strip; a point light has a = b ) with a near-field softening, a facing side and
//     a size: diffuse from the closest point of the segment, specular from the point nearest the reflected ray
//     with the GGX lobe widened by the emitter's size ( Karis, "Real Shading in Unreal Engine 4" ), so a strip
//     leaves a strip-shaped highlight on the polished deck;
//   - the cheap stand-in for shadows: each light lights only inside its room box ( layout.js CABIN_ROOMS ), so no
//     light passes through a bulkhead; one-sided emitters light only their front;
//   - lights live in the eye frame ( ship metres, the pilot's eye at the origin ). The materials that already work
//     there ( ShipMaterials cabinMaterial ) call cabinLightsEval directly; the engine's lit materials go through the
//     localLights hook, which maps the origin-relative world position with `toEye` ( composed on the CPU in f64 from
//     the ship's matrix and the render origin, so no absolute position reaches the GPU );
//   - the screens' colours come from the last mip of their textures ( 1 x 1, the average ), copied on the GPU into a
//     small uniform buffer whenever a screen is redrawn: no readback.
// Budget: up to DESKTOP_MAX lights evaluated per pixel ( 16; 8 and diffuse only on a phone ); the rest are culled by the view cone, then
// ranked by their brightness at the eye, the last few fading out at the cut ( no popping ). With the interior hidden
// ( any view but the cockpit ) the count is 0 and the loop is skipped.
import { ShaderModule, UniformBlock } from '../engine/gpu/Shader.js';
import { GPU } from '../engine/gpu/GPU.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { surfaceModule, SceneLighting } from '../engine/render/wgsl/lighting.js';
import { getRenderOrigin } from '../engine/render/Frame.js';
import { Matrix4, Vector3, Vector4 } from '../engine/math/index.js';
import { CABIN_LIGHTS, SEAT, DISC, cockpitWindows } from '../ship/ShipGeometry.js';
import { DOORS } from '../ship/ShipDoors.js';
import { screenQuads, ghzRackQuad, ramnetRackQuad, scienceQuads, scienceBar, scienceFrame, DASH_DROP, CABIN_ROOMS, CABIN_ROOM_Y, CABIN_PRACTICALS } from './layout.js';

export const MAX = 32; // uniform array size and ?lights= ceiling
export const DESKTOP_MAX = 16;
export const SPEC_MAX = 8; // lights with a specular highlight, the strongest first
export const PHONE_MAX = 8;
// the screens in the order of Cockpit SCREEN_KEYS, then the science station's, then RAMNET-01's rack: their index in the screen
// colour buffer
export const SCREEN_INDEX = { worlds: 0, nav: 1, flight: 2, galaxy: 3, clocks: 4, mars: 5, ghz: 6, sci_spectrum: 7, sci_eoir: 8, sci_radio: 9, sci_target: 10, ramnet: 11 };
const SCREEN_WORDS = 12; // rgba8 words in the colour buffer: SCREEN_INDEX's count rounded up to whole vec4u

const v4 = () => Array.from( { length: MAX }, () => new Vector4() );
const params = new UniformBlock( 'CabinLightParams', {
	pa: [ `vec4f[${ MAX }]`, v4() ], // end a ( eye metres ), range^2
	pb: [ `vec4f[${ MAX }]`, v4() ], // end b, near-field softening ( m^2 )
	col: [ `vec4f[${ MAX }]`, v4() ], // rgb x strength, screen index ( -1: a fixed colour )
	nrm: [ `vec4f[${ MAX }]`, v4() ], // the side it faces, 1 for one-sided ( 0: all round )
	bmin: [ `vec4f[${ MAX }]`, v4() ], // room box min, emitter half size across ( m, widens the highlight )
	bmax: [ `vec4f[${ MAX }]`, v4() ], // room box max, unused
	toEye: [ 'mat4x4f', new Matrix4() ], // origin-relative world -> eye frame ( metres )
	count: [ 'i32', 0 ],
	spec: [ 'i32', 8 ], // the first `spec` lights ( the strongest ) have a highlight; 0: diffuse only ( phone )
	gain: [ 'f32', 0.35 ], // lit materials: the cabin's dark-adapted scale ( ShipMaterials cabinMaterial uses the same 0.35 )
	pad: [ 'f32', 0 ],
}, { label: 'cabinLights' } );
const F = params.fields;

// the screens' average colours: one rgba8 ( sRGB ) word each, written by copyTextureToBuffer
let screenBuf = null;
function screenBuffer() {

	if ( ! screenBuf ) {

		screenBuf = GPU.device.createBuffer( { label: 'cabin screen colours', size: SCREEN_WORDS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST } );
		// before a screen is first drawn: a dim cool blue ( sRGB bytes )
		const w = new Uint32Array( SCREEN_WORDS ).fill( 0x00 | ( 0x30 ) | ( 0x48 << 8 ) | ( 0x60 << 16 ) | ( 0xff << 24 ) );
		GPU.queue.writeBuffer( screenBuf, 0, w );

	}

	return screenBuf;

}

// After a screen's mip chain is regenerated ( Cockpit ): its 1 x 1 level is the average of what it shows.
export function sampleScreen( key, texture, encoder = GPU.getEncoder() ) {

	const i = SCREEN_INDEX[ key ];
	if ( i === undefined || texture.mipLevelCount < 2 ) return;
	encoder.copyTextureToBuffer( { texture: texture.getGPU(), mipLevel: texture.mipLevelCount - 1 }, { buffer: screenBuffer(), offset: i * 4 }, [ 1, 1, 1 ] );

}

export const cabinLightsModule = new ShaderModule( {
	name: 'cabinLights',
	deps: [ commonModule, surfaceModule ],
	uniforms: params,
	uniformName: 'cabinLights',
	bindings: { cabinScreens: { uniformBuffer: () => screenBuffer(), wgslType: `array<vec4u, ${ SCREEN_WORDS / 4 }>` } },
	code: /* wgsl */`
struct CabinLit { diffuse: vec3f, spec: vec3f }
fn cabinScreenColor( i: i32 ) -> vec3f {
	// the sRGB bytes as they are: a dark UI with bright lettering still throws a visible tint ( the linear average of a
	// mostly black screen is a few percent, which would leave the strength to the lettering's coverage alone )
	return unpack4x8unorm( cabinScreens[ i >> 2u ][ i & 3 ] ).rgb * 2.5;
}
// p, n, V in the eye frame ( metres ); rough perceptual roughness; f0 / f90 the specular reflectance.
// diffuse: irradiance-like ( multiply by albedo ); spec: radiance in the same units.
fn cabinLightsEval( p: vec3f, n: vec3f, V: vec3f, rough: f32, f0: vec3f, f90: f32 ) -> CabinLit {
	var o: CabinLit;
	o.diffuse = vec3f( 0.0 );
	o.spec = vec3f( 0.0 );
	let R = reflect( -V, n );
	let a = max( rough * rough, 0.0025 );
	let dotNV = max( dot( n, V ), 1e-3 );
	for ( var i = 0; i < cabinLights.count; i++ ) {
		// the light's box: its room cut down to its reach ( CPU side ), soft by 0.12 m. The room is the cheap stand-in for
		// shadows: no light through a bulkhead. Outside it nothing else is computed.
		let bmn = cabinLights.bmin[ i ];
		let e = max( bmn.xyz - p, p - cabinLights.bmax[ i ].xyz );
		let edge = max( e.x, max( e.y, e.z ) );
		if ( edge >= 0.12 ) { continue; }
		let A = cabinLights.pa[ i ];
		let B = cabinLights.pb[ i ];
		let ab = B.xyz - A.xyz;
		let ab2 = max( dot( ab, ab ), 1e-6 );
		let t = clamp( dot( p - A.xyz, ab ) / ab2, 0.0, 1.0 );
		let d = A.xyz + ab * t - p;
		let d2 = dot( d, d );
		if ( d2 >= A.w ) { continue; }
		let L = d * inverseSqrt( max( d2, 1e-6 ) );
		let dotNL = dot( n, L );
		if ( dotNL < -0.2 ) { continue; } // turned away ( past the wrap, and the highlight with it )
		let room = 1.0 - smoothstep( -0.12, 0.12, edge );
		let x = d2 / A.w;
		let win = sat( 1.0 - x * x );
		let nl = cabinLights.nrm[ i ];
		let c = cabinLights.col[ i ];
		var rgb = c.rgb * ( room * win * win );
		if ( c.w >= 0.0 ) { rgb *= cabinScreenColor( i32( c.w ) ); }
		let face = mix( 1.0, sat( dot( -L, nl.xyz ) * 0.85 + 0.15 ), nl.w );
		let E = rgb * face / ( d2 + B.w );
		// a little wrap: the strips are broad, so faces just past the terminator still catch some
		o.diffuse += E * max( dotNL * 0.85 + 0.15, 0.0 );
		if ( i < cabinLights.spec && rough < 0.75 ) {
			// rough faces show no highlight worth its cost. The point of the segment nearest the reflected ray
			let ap = A.xyz - p;
			let ar = dot( ab, R );
			let rt = clamp( ( dot( ap, R ) * ar - dot( ab, ap ) ) / max( ab2 - ar * ar, 1e-5 ), 0.0, 1.0 );
			let toL = ap + ab * rt;
			let dl2 = dot( toL, toL );
			let il = inverseSqrt( max( dl2, 1e-6 ) );
			let Ls = toL * il;
			let sNL = sat( dot( n, Ls ) );
			if ( sNL > 0.0 ) {
				// lobe widened by the emitter's size across ( sphere normalisation ) and along ( line normalisation )
				let aS = min( a + bmn.w * il * 0.5, 1.0 );
				let aL = min( a + sqrt( ab2 ) * il * 0.25, 1.0 );
				let energy = ( a / aS ) * ( a / aS ) * ( a / aL );
				let H = normalize( Ls + V );
				let Fs = F_Schlick( f0, f90, sat( dot( V, H ) ) );
				let brdf = Fs * V_GGX_SmithCorrelated( aS, sNL, dotNV ) * D_GGX( aS, sat( dot( n, H ) ) );
				let sface = mix( 1.0, sat( dot( -Ls, nl.xyz ) * 0.85 + 0.15 ), nl.w );
				o.spec += rgb * sface / ( dl2 + B.w ) * sNL * brdf * energy * PI;
			}
		}
	}
	return o;
}

fn hookLocalLights( s: Surface, P: vec3f, N: vec3f, V: vec3f, acc: ptr<function, LightAccum> ) {
#if !IS_WATER && !NO_LOCAL_LIGHTS
	if ( cabinLights.count == 0 ) { return; }
	let m = cabinLights.toEye;
	let r3 = mat3x3f( m[ 0 ].xyz, m[ 1 ].xyz, m[ 2 ].xyz );
	let pe = ( m * vec4f( P, 1.0 ) ).xyz;
	let ne = normalize( r3 * N );
	let ve = normalize( r3 * V );
	let diffuseColor = s.albedo * ( 1.0 - s.metalness );
	let specF0 = mix( vec3f( 0.04 ) * s.specularIntensity, s.albedo, s.metalness );
	let specF90 = mix( s.specularIntensity, 1.0, s.metalness );
	let cl = cabinLightsEval( pe, ne, ve, clamp( s.roughness, 0.03, 1.0 ), specF0, specF90 );
	( *acc ).directDiffuse += cl.diffuse * diffuseColor * cabinLights.gain;
	( *acc ).directSpecular += cl.spec * cabinLights.gain;
#endif
}
`,
} );

SceneLighting.set( 'localLights', cabinLightsModule );

// ---------------------------------------------------------------------------------- light list

const seat = () => [ SEAT.x, SEAT.y, SEAT.z ];
const toEye = ( p ) => p.map( ( v, i ) => v - seat()[ i ] );
const BLUE = [ 0.25, 0.65, 1.0 ], AMBER_STRIP = [ 1.0, 0.66, 0.32 ];

// the room box ( eye frame ) round a hull point, grown by g metres
function roomBox( hx, hz, g = 0.05 ) {

	for ( const k in CABIN_ROOMS ) {

		const [ x0, z0, x1, z1 ] = CABIN_ROOMS[ k ];
		if ( hx >= x0 - 1e-3 && hx <= x1 + 1e-3 && hz >= z0 - 1e-3 && hz <= z1 + 1e-3 ) return box( x0 - g, z0 - g, x1 + g, z1 + g );

	}

	return box( - 13, - 9, 13, 24 );

}

function box( x0, z0, x1, z1 ) {

	const s = seat();
	return { min: [ x0 - s[ 0 ], CABIN_ROOM_Y[ 0 ] - s[ 1 ], z0 - s[ 2 ] ], max: [ x1 - s[ 0 ], CABIN_ROOM_Y[ 1 ] - s[ 1 ], z1 - s[ 2 ] ] };

}

// every light of the cabin, eye frame: { a, b, col, k, range, soft, n, oneSided, size, screen, box, kind }
export function cabinLightList() {

	const out = [];
	const add = ( L ) => {

		L.mid = L.a.map( ( v, i ) => ( v + L.b[ i ] ) / 2 );
		L.half = Math.hypot( ...L.a.map( ( v, i ) => v - L.b[ i ] ) ) / 2;
		// the room cut down to the light's reach ( the segment's bounds grown by its range ): the shader's first test
		const lo = L.a.map( ( v, i ) => Math.max( L.box.min[ i ], Math.min( v, L.b[ i ] ) - L.range ) );
		const hi = L.a.map( ( v, i ) => Math.min( L.box.max[ i ], Math.max( v, L.b[ i ] ) + L.range ) );
		L.tight = { min: lo, max: hi };
		out.push( L );
		return L;

	};
	// ceiling and wall strips, the console uplight, the hologram ( the strips of the old hand-made loop: the same
	// strengths, so the familiar look stays; their falloff k / ( d^2 + soft ) matches its k / ( 1 + 0.22 d^2 ) )
	for ( const L of CABIN_LIGHTS ) {

		const mz = ( L.a[ 2 ] + L.b[ 2 ] ) / 2, mx = ( L.a[ 0 ] + L.b[ 0 ] ) / 2;
		const soft = L.glow ? 1 / 0.35 : 1 / 0.22;
		const ceiling = ! L.glow && ! L.wall;
		add( {
			kind: L.glow ? 'glow' : L.wall ? 'wall' : 'ceiling',
			a: toEye( L.a ), b: toEye( L.b ), col: L.col, k: L.k * 0.8 * soft, soft, range: L.glow ? 4 : 7,
			n: ceiling ? [ 0, - 1, 0 ] : [ 0, 1, 0 ], oneSided: ceiling ? 1 : 0, size: 0.05, box: roomBox( mx, mz ),
		} );

	}

	// the window sill band ( the cool strip under the glass round the bridge and along the quarters and mess ), in chords of
	// two panes, each lighting the room its panes open into. The panes behind the spine's rooms stay dark: walls close them off.
	const room = ( w ) => { const x = ( w.pts[ 0 ].x + w.pts[ 1 ].x ) / 2 + SEAT.x, z = ( w.pts[ 0 ].z + w.pts[ 1 ].z ) / 2 + SEAT.z;
		return z < CABIN_ROOMS.bridge[ 3 ] - 0.2 ? 'bridge' : [ 'quarters', 'mess' ].find( ( k ) => CABIN_ROOMS[ k ] && x >= CABIN_ROOMS[ k ][ 0 ] && x <= CABIN_ROOMS[ k ][ 2 ] && z <= CABIN_ROOMS[ k ][ 3 ] - 0.2 ); };
	const win = cockpitWindows().filter( room ).sort( ( p, q ) => ( p.index + 16 ) % 32 - ( q.index + 16 ) % 32 );
	for ( let i = 0; i < win.length; i += 2 ) {

		const w0 = win[ i ], w1 = room( win[ i + 1 ] ?? w0 ) === room( w0 ) ? win[ Math.min( i + 1, win.length - 1 ) ] : w0;
		if ( w1 === w0 && win[ i + 1 ] ) i --; // a pair split across two rooms: this pane alone, its neighbour starts the next chord
		const a = w0.pts[ 0 ].clone().add( new Vector3( 0, - 0.15, 0 ) ), b = w1.pts[ 1 ].clone().add( new Vector3( 0, - 0.15, 0 ) );
		// the band faces in, toward the disc's centre, a little up
		const f = new Vector3( DISC.x - SEAT.x - ( a.x + b.x ) / 2, 0, DISC.z - SEAT.z - ( a.z + b.z ) / 2 ).normalize().setY( 0.4 ).normalize();
		add( { kind: 'sill', a: a.toArray(), b: b.toArray(), col: BLUE, k: 0.7, soft: 0.6, range: 5, n: f.toArray(), oneSided: 1, size: 0.02, box: roomBox( ( a.x + b.x ) / 2 + SEAT.x, ( a.z + b.z ) / 2 + SEAT.z, 0.3 ) } );

	}

	// door jambs: a vertical strip each side, facing the opening; they light both rooms near the door
	DOORS.forEach( ( door, i ) => {

		for ( const sx of [ - 1, 1 ] ) {

			const at = ( u, y, v ) => door.axis === 'z' ? [ door.x + u, y, door.z + v ] : [ door.x + v, y, door.z + u ];
			const across = door.axis === 'z' ? [ - sx, 0, 0 ] : [ 0, 0, - sx ];
			const d = 2.2, w = door.width / 2 + 0.35;
			const bx = door.axis === 'z' ? box( door.x - w, door.z - d, door.x + w, door.z + d ) : box( door.x - d, door.z - w, door.x + d, door.z + w );
			add( {
				kind: 'door', door: i, a: toEye( at( sx * ( door.width / 2 + 0.02 ), - 0.6, - 0.085 ) ), b: toEye( at( sx * ( door.width / 2 + 0.02 ), 1.1, - 0.085 ) ),
				col: AMBER_STRIP, k: 0.3, soft: 0.25, range: 3.5, n: across, oneSided: 1, size: 0.01, box: bx,
			} );

		}

	} );

	// aisle lamps, indicators, the rack's LEDs
	for ( const P of CABIN_PRACTICALS ) {

		const mx = ( P.a[ 0 ] + P.b[ 0 ] ) / 2, mz = ( P.a[ 2 ] + P.b[ 2 ] ) / 2;
		add( { kind: P.led ? 'led' : 'practical', led: P.led, a: toEye( P.a ), b: toEye( P.b ), col: P.col, k: P.k, soft: P.soft, range: P.range, n: P.n, oneSided: 1, size: 0.01, box: roomBox( mx, mz ) } );

	}

	// the science station's projector glow: the three projector bars throw a little cyan light up and back over the desk and the
	// operator ( as the holo browser's bar does )
	{

		const [ a ] = scienceBar( 'spectrum' ), [ , b ] = scienceBar( 'radio' ), F = scienceFrame();
		const mid = a.clone().add( b ).multiplyScalar( 0.5 ), hull = mid.clone().add( SEAT );
		const n = F.back.clone().multiplyScalar( 0.6 ).add( F.up ).normalize();
		add( { kind: 'practical', a: a.clone().setY( a.y + 0.05 ).toArray(), b: b.clone().setY( b.y + 0.05 ).toArray(), col: [ 0.25, 0.75, 1.0 ], k: 0.36, soft: 0.08, range: 2.4, n: n.toArray(), oneSided: 1, size: 0.01, box: roomBox( hull.x, hull.z ) } );

	}

	// the screens: a strip across the middle of each, facing out of the glass, tinted by its average colour
	const quads = screenQuads();
	for ( const [ name, q ] of Object.entries( quads ) ) if ( name !== 'mars' ) q.center.y -= DASH_DROP;
	quads.ghz = ghzRackQuad( SEAT );
	quads.ramnet = ramnetRackQuad( SEAT );
	Object.assign( quads, scienceQuads() ); // the science station's holograms: light, not lit panels, so a weaker throw ( sci below )
	delete quads.sci_pad; // the pad's light lies on the desk: the glass carries its glow
	for ( const [ name, q ] of Object.entries( quads ) ) {

		const half = q.w * 0.35;
		const a = q.center.clone().addScaledVector( q.right, - half ).addScaledVector( q.normal, 0.02 ), b = q.center.clone().addScaledVector( q.right, half ).addScaledVector( q.normal, 0.02 );
		const area = q.w * q.h;
		const hull = q.center.clone().add( SEAT ), sci = name.startsWith( 'sci_' ), rack = name === 'ghz' || name === 'ramnet';
		add( {
			kind: 'screen', screen: SCREEN_INDEX[ name ], a: a.toArray(), b: b.toArray(), col: [ 1, 1, 1 ], k: area * ( rack ? 4 : sci ? 4 : 40 ), soft: q.h * q.h * 0.25 + 0.01,
			range: rack ? 3.5 : sci ? 2.2 : 2.6, n: q.normal.toArray(), oneSided: 1, size: q.h / 2, box: rack || sci ? roomBox( hull.x, hull.z ) : roomBox( 0, 0 ),
		} );

	}

	return out;

}

// ---------------------------------------------------------------------------------- per frame

const _inv = new Matrix4(), _t = new Matrix4(), _cam = new Vector3(), _fwd = new Vector3(), _v = new Vector3();
const smooth = ( x, a, b ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

export class CabinLights {

	// max: lights evaluated per pixel ( the budget ); phone: diffuse only
	constructor( { max = MAX, phone = false } = {} ) {

		this.lights = cabinLightList();
		this.max = Math.min( MAX, max );
		this.enabled = true;
		this.only = null; // debugging: [ kinds ] to keep
		this.boost = 1; // debugging: strength multiplier
		this.active = 0;
		this.time = 0;
		F.spec.value = phone ? 0 : SPEC_MAX;
		this._list = [];

	}

	// ship: the Ship ( its group maps the eye frame to the world ); camera: the view camera; on: the interior is shown;
	// ledsOn: which racks blink ( { ghz, ramnet }; a boolean for all )
	update( dt, { ship, camera, on = true, doors = null, ledsOn = false } ) {

		this.time += dt;
		if ( ! on || ! this.enabled || ! ship ) { F.count.value = 0; this.active = 0; return; }
		const g = ship.group;
		g.updateWorldMatrix( true, false );
		// world ( absolute ) -> eye, then origin-relative -> eye: toEye = inv( M ) x translate( origin ), in f64
		_inv.copy( g.matrixWorld ).invert();
		const o = getRenderOrigin();
		_t.makeTranslation( o.x, o.y, o.z );
		F.toEye.value.multiplyMatrices( _inv, _t );
		// the camera in the eye frame, its view axis and the cone round the whole view
		camera.updateMatrixWorld();
		_cam.setFromMatrixPosition( camera.matrixWorld ).applyMatrix4( _inv );
		const e = camera.matrixWorld.elements;
		_fwd.set( - e[ 8 ], - e[ 9 ], - e[ 10 ] ).transformDirection( _inv );
		const ty = Math.tan( ( camera.fov || 80 ) * Math.PI / 360 );
		const cone = Math.atan( ty * Math.hypot( 1, camera.aspect || 1 ) );

		const list = this._list;
		list.length = 0;
		for ( const L of this.lights ) {

			if ( this.only && ! this.only.includes( L.kind ) ) continue; // debugging: only these kinds
			_v.set( L.mid[ 0 ] - _cam.x, L.mid[ 1 ] - _cam.y, L.mid[ 2 ] - _cam.z );
			const dist = _v.length(), reach = L.range + L.half;
			// view cone: a light whose whole reach is outside the view lights nothing that is seen
			if ( dist > reach ) {

				const ang = Math.acos( Math.min( 1, Math.max( - 1, _v.dot( _fwd ) / dist ) ) ) - Math.asin( Math.min( 1, reach / dist ) );
				if ( ang > cone ) continue;

			}

			// the room: a light in a room the camera cannot see into counts less ( a closed door between them )
			const b = L.box, inside = _cam.x > b.min[ 0 ] && _cam.x < b.max[ 0 ] && _cam.z > b.min[ 2 ] && _cam.z < b.max[ 2 ];
			L.score = L.k * Math.max( 0.05, L.screen !== undefined ? 0.3 : 1 ) * ( inside ? 1 : 0.35 ) / ( Math.max( 0, dist - L.half ) ** 2 + 1 );
			list.push( L );

		}

		list.sort( ( a, b ) => b.score - a.score );
		const n = Math.min( this.max, list.length );
		const sCut = list.length > n ? list[ n ].score : 0;
		const pa = F.pa.value, pb = F.pb.value, col = F.col.value, nrm = F.nrm.value, bmin = F.bmin.value, bmax = F.bmax.value;
		for ( let i = 0; i < n; i ++ ) {

			const L = list[ i ];
			// the weakest picked fade out as they near the cut
			const fade = sCut > 0 ? smooth( L.score, sCut, sCut * 1.6 ) : 1;
			let k = L.k * fade * this.boost;
			if ( L.kind === 'door' && doors ) k *= 0.55 + 0.45 * ( doors.open[ L.door ] || 0 );
			if ( L.kind === 'led' ) k *= ( typeof ledsOn === 'object' && ledsOn ? ledsOn[ L.led ] : ledsOn ) ? 0.6 + 0.4 * Math.sin( this.time * 7.3 ) * Math.sin( this.time * 3.1 + 1.3 ) : 0.25;
			pa[ i ].set( L.a[ 0 ], L.a[ 1 ], L.a[ 2 ], L.range * L.range );
			pb[ i ].set( L.b[ 0 ], L.b[ 1 ], L.b[ 2 ], L.soft );
			col[ i ].set( L.col[ 0 ] * k, L.col[ 1 ] * k, L.col[ 2 ] * k, this.noTint ? - 1 : L.screen ?? - 1 );
			nrm[ i ].set( L.n[ 0 ], L.n[ 1 ], L.n[ 2 ], L.oneSided );
			bmin[ i ].set( L.tight.min[ 0 ], L.tight.min[ 1 ], L.tight.min[ 2 ], L.size );
			bmax[ i ].set( L.tight.max[ 0 ], L.tight.max[ 1 ], L.tight.max[ 2 ], 0 );

		}

		F.count.value = n;
		this.active = n;

	}

}
