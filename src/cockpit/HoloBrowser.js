import { Mesh, Vector3, Matrix4, BoxGeometry, CylinderGeometry, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { readBuffer } from '../engine/gpu/Readback.js';
import { Soup, basisMatrix } from './Soup.js';
import { swivelChair } from './CockpitBuild.js';
import { HOLO_BROWSER, browserFrame, browserQuads, CABIN_PRACTICALS } from './layout.js';
import { CABIN_WALK, SEAT } from '../ship/ShipGeometry.js';
import { BrowserScreen } from './browser/BrowserScreen.js';
import { KeyboardScreen } from './browser/KeyboardScreen.js';
import { GitHubClient } from './browser/github.js';

// The holo browser: a crew desk on the bridge's port side, abeam of the helm ( layout HOLO_BROWSER, the science station's mirror ). Over
// the desk's far half floats a browser pane as a hologram, fed by a projector bar along the desk's back edge; on the desk top lies a
// keyboard made of light ( legends and outlines only, no keycaps ). The browser is a GitHub client ( src/cockpit/browser/ ) over the
// public API, as github.com itself cannot be framed and no token may live in the page.
//
// Wiring ( the App ): new HoloBrowser( app ) once the cockpit and the post are built; frame( dt ) each cockpit frame; act( action )
// with what a click on the pane returned ( { open: url } opens the real page in a new tab, inside the click's event ). The cockpit
// carries the station as a third seat ( station 'browser': sit with F beside it, Esc stands up ), mounts the two canvases as the
// screens 'web_pane' and 'web_keys', and picks them like any screen; here they get a hologram material and are drawn crisp at output
// resolution by the post's hologram overlay ( additive, like the chart table's ), not by the opaque screen overlay.

// ------------------------------------------------------------------------------------------------ walk boxes and a practical light

const FLOOR = CABIN_WALK.floor;
const B = HOLO_BROWSER;

// the desk's arc and, apart, the chair, as walk obstacles grown by the body radius ( eye space, like CABIN_WALK's boxes )
export function browserObstacles() {

	const F = browserFrame(), e = B.eye, R = CABIN_WALK.radius ?? 0.23;
	const bound = ( pts ) => ( { min: [ Math.min( ...pts.map( ( p ) => p.x ) ) - R, FLOOR, Math.min( ...pts.map( ( p ) => p.z ) ) - R ], max: [ Math.max( ...pts.map( ( p ) => p.x ) ) + R, FLOOR + 0.02, Math.max( ...pts.map( ( p ) => p.z ) ) + R ] } );
	const desk = [];
	for ( let i = 0; i <= 12; i ++ ) for ( const r of [ B.deskIn + 0.1, B.deskOut ] ) { const t = ( i / 6 - 1 ) * B.deskSpan; desk.push( F.at( e.x + r * Math.sin( t ), 0, e.z - r * Math.cos( t ) ) ); }
	const chair = [];
	for ( let i = 0; i < 8; i ++ ) { const a = i / 8 * Math.PI * 2; chair.push( F.at( 0.3 * Math.sin( a ), 0, 0.3 * Math.cos( a ) ) ); }
	return [ bound( desk ), bound( chair ) ];

}

let registered = false;
export function registerHoloBrowser() {

	if ( registered ) return;
	registered = true;
	if ( Array.isArray( CABIN_WALK.obstacles ) ) CABIN_WALK.obstacles.push( ...browserObstacles() );
	// the projector bar throws a little cyan light up and back over the desk and the operator ( hull metres )
	const F = browserFrame(), [ a, b ] = projectorEnds();
	const hull = ( p ) => [ p.x + SEAT.x, p.y + SEAT.y + 0.05, p.z + SEAT.z ];
	const n = F.back.clone().multiplyScalar( 0.6 ).add( F.up ).normalize();
	CABIN_PRACTICALS.push( { a: hull( a ), b: hull( b ), col: [ 0.25, 0.75, 1.0 ], k: 0.32, n: [ n.x, n.y, n.z ], soft: 0.08, range: 2.4 } );

}

// the projector bar's two ends, eye space, on the desk top: a straight bar under the pane, parallel to it
function projectorEnds() {

	const F = browserFrame(), e = B.eye, d = B.projector * 0.9, hw = 0.72;
	const c = F.at( e.x, B.deskY + 0.03, e.z - d );
	return [ c.clone().addScaledVector( F.right, - hw ), c.clone().addScaledVector( F.right, hw ) ];

}

registerHoloBrowser();

// ------------------------------------------------------------------------------------------------ geometry

const BODY = [ 0, 0, 0 ], TRIM = [ 1, 0, 0 ], KNOB = [ 2, 0, 0 ];

// the desk, the projector bar and the chair, eye space: { frame ( the cabin's panel material ), seat ( the chair's ), lamps }
export function buildHoloBrowserDesk() {

	const F = browserFrame(), M = basisMatrix( F.right, F.up, F.back, B.base );
	const dash = new Soup(), seat = new Soup(), lamps = new Soup();
	const L = ( x, y, z ) => F.at( x, y, z );
	const dirL = ( x, y, z ) => new Vector3().addScaledVector( F.right, x ).addScaledVector( F.up, y ).addScaledVector( F.back, z ).normalize();
	const block = ( soup, x, y, z, w, h, d, col ) => soup.addGeometry( new BoxGeometry( w, h, d ), col, new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( x, y, z ) ) );
	const ex = B.eye.x, ez = B.eye.z;
	const arcP = ( t, r, y ) => L( ex + r * Math.sin( t ), y, ez - r * Math.cos( t ) );
	const arcN = ( t, s ) => dirL( s * Math.sin( t ), 0, - s * Math.cos( t ) );

	// the deck plate under desk and chair
	block( dash, 0, 0.011, - 0.35, 2.4, 0.022, 2.05, TRIM );

	// the desk: a ring segment round the eye, deeper than the science desk's, with a dark top for the projected keys
	const N = 12, t0 = - B.deskSpan, t1 = B.deskSpan, top = B.deskY, th = 0.05, ri = B.deskIn, ro = B.deskOut;
	for ( let i = 0; i < N; i ++ ) {

		const a = t0 + ( t1 - t0 ) * i / N, b = t0 + ( t1 - t0 ) * ( i + 1 ) / N, m = ( a + b ) / 2;
		dash.quad( arcP( a, ri, top ), arcP( a, ro, top ), arcP( b, ro, top ), arcP( b, ri, top ), F.up, KNOB );
		dash.quad( arcP( a, ri, top - th ), arcP( b, ri, top - th ), arcP( b, ro, top - th ), arcP( a, ro, top - th ), F.up.clone().negate(), BODY );
		dash.quad( arcP( a, ri, top ), arcP( b, ri, top ), arcP( b, ri, top - th ), arcP( a, ri, top - th ), arcN( m, - 1 ), TRIM );
		dash.quad( arcP( b, ro, top ), arcP( a, ro, top ), arcP( a, ro, top - th ), arcP( b, ro, top - th ), arcN( m, 1 ), TRIM );
		const rp = ro - 0.1, yb = 0.022;
		dash.quad( arcP( b, rp, top - th ), arcP( a, rp, top - th ), arcP( a, rp, yb ), arcP( b, rp, yb ), arcN( m, - 1 ), BODY );
		dash.quad( arcP( a, ro - 0.03, top - th ), arcP( b, ro - 0.03, top - th ), arcP( b, ro - 0.03, yb ), arcP( a, ro - 0.03, yb ), arcN( m, 1 ), BODY );
		// the glow line under the front edge
		lamps.quad( arcP( a, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.016, top - th - 0.0005 ), arcP( a, ri + 0.016, top - th - 0.0005 ), F.up.clone().negate(), [ 0.35, 0, 0 ] );

	}

	// end pedestals under the wings
	for ( const s of [ - 1, 1 ] ) {

		const t = s * ( B.deskSpan - 0.06 ), r = ( ri + ro ) / 2 + 0.06, p = [ ex + r * Math.sin( t ), ez - r * Math.cos( t ) ];
		const w = new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( p[ 0 ], ( top - th ) / 2 + 0.011, p[ 1 ] ) ).multiply( new Matrix4().makeRotationY( - t ) );
		dash.addGeometry( new BoxGeometry( 0.06, top - th - 0.022, ro - ri - 0.12 ), TRIM, w );

	}

	// the projector bar: a low wedge on the desk under the pane, a dark lens strip along its top ( the hologram's own glow sits on
	// it: HoloBrowser's beam ), and two small emitter pods at its ends
	{

		const [ a, b ] = projectorEnds(), c = a.clone().add( b ).multiplyScalar( 0.5 ), len = a.distanceTo( b );
		const back = F.back, fw = back.clone().negate();
		dash.box( c.clone().setY( B.base.y + top + 0.022 ), F.right, F.up, fw, len / 2 + 0.03, 0.022, 0.05, TRIM );
		dash.box( c.clone().setY( B.base.y + top + 0.046 ), F.right, F.up, fw, len / 2, 0.003, 0.016, KNOB );
		for ( const p of [ a, b ] ) {

			dash.addGeometry( new CylinderGeometry( 0.032, 0.04, 0.07, 14 ), TRIM, new Matrix4().makeTranslation( p.x, B.base.y + top + 0.035, p.z ) );
			dash.addGeometry( new CylinderGeometry( 0.02, 0.02, 0.004, 12 ), KNOB, new Matrix4().makeTranslation( p.x, B.base.y + top + 0.072, p.z ) ); // the emitter's dark lens

		}

		// the keyboard's projector: a small lens at the bar's middle, facing the operator
		dash.box( c.clone().setY( B.base.y + top + 0.03 ).addScaledVector( back, 0.055 ), F.right, F.up, fw, 0.05, 0.014, 0.012, KNOB );

	}

	// the chair, as the science station's
	swivelChair( seat, M, B.yaw );

	return { frame: dash.toGeometry(), seat: seat.toGeometry(), lamps: lamps.toGeometry() };

}

// ------------------------------------------------------------------------------------------------ hologram materials

// a canvas on a quad as a hologram: additive light, the canvas' alpha its strength, a slow scan band and a faint flicker; dimmer from
// behind ( the pane can be walked round ). kind 0: the pane; 1: the keyboard on the desk ( no scan band: light on a surface )
// the auto exposure the hologram's gains are set for ( HoloBrowser._adapt )
const AE_REF = 2.0;
const baseGain = ( m ) => { m.baseGain = m.uniforms.gain.value; return m; };

export function holoCanvasMaterial( name, texture, kind = 0 ) {

	return baseGain( new Material( {
		name: 'holo browser ' + name, lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		textures: { hbTex: texture },
		uniforms: { gain: [ 'f32', kind ? 1.25 : 1.35 ], hbKind: [ 'f32', kind ] },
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
	s.albedo = vec3f( 0.0 );
	s.emissive = tx.rgb * tx.a * mat.gain * scan * flick * face / max( 1.0, frame.exposure ); // as the cabin's screens: dark-adapted while the opening lifts the exposure
	s.alpha = 1.0;
`,
	} ) );

}

// the beam: a sheet of faint light from the projector bar up to the pane's lower edge, brightest at the bar
function beamMaterial() {

	return baseGain( new Material( {
		name: 'holo browser beam', lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let u = in.uv.x; let v = in.uv.y; // v: 0 at the bar, 1 at the pane
	let t = frame.time;
	let edge = smoothstep( 0.0, 0.08, u ) * smoothstep( 1.0, 0.92, u );
	let fall = pow( 1.0 - v, 1.6 ) * 0.85 + 0.15 * smoothstep( 0.8, 1.0, v );
	let rays = 0.75 + 0.25 * sin( u * 140.0 + sin( u * 23.0 + t * 0.7 ) * 2.0 );
	let lens = exp( - v * v * 900.0 ) * 6.0; // the lit lens line on the bar
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 0.25, 0.75, 1.0 ) * ( 0.05 * fall * rays + lens * 0.12 ) * edge * mat.gain / max( 1.0, frame.exposure ); // as the cabin's screens: dark-adapted while the opening lifts the exposure
	s.alpha = 1.0;
`,
	} ) );

}

// behind the pane, a faint smoked field in the scene itself ( normal blending ): the additive pane alone washes out over a bright
// sky ( a star, an accretion disc ), so the pane's field dims what lies behind it. Seen from behind it is fainter still
function scrimMaterial() {

	return baseGain( new Material( {
		name: 'holo browser scrim', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { dark: [ 'f32', 0.85 ], gain: [ 'f32', 1 ] },
		surface: /* wgsl */`
	let e = min( min( in.uv.x, 1.0 - in.uv.x ), min( in.uv.y, 1.0 - in.uv.y ) );
	s.albedo = vec3f( 0.0, 0.012, 0.02 ) * mat.gain; // a fixed radiance: dimmed with the hologram as the eye adapts
	s.alpha = mat.dark * smoothstep( 0.0, 0.004, e ) * select( 0.5, 1.0, in.front );
`,
	} ) );

}

// the desk top's projection glass: a dark inlay over the desk's ring, inset from its edges; uv carries ( angle, radius ) about the eye
const GLASS_INSET = 0.028;
function glassGeometry() {

	const F = browserFrame(), e = B.eye, y = B.deskY + 0.0012, N = 24;
	const ri = B.deskIn + GLASS_INSET, ro = B.deskOut - GLASS_INSET, span = B.deskSpan - GLASS_INSET / B.deskOut;
	const P = [], UV = [], NR = [];
	const at = ( t, r ) => F.at( e.x + r * Math.sin( t ), y, e.z - r * Math.cos( t ) );
	for ( let i = 0; i < N; i ++ ) {

		const a = - span + 2 * span * i / N, b = - span + 2 * span * ( i + 1 ) / N;
		for ( const [ t, r ] of [ [ a, ri ], [ a, ro ], [ b, ro ], [ a, ri ], [ b, ro ], [ b, ri ] ] ) { P.push( ...at( t, r ).toArray() ); UV.push( t, r ); NR.push( 0, 1, 0 ); }

	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( NR ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( UV ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// dark smoked glass, its edges lit cyan, a faint grid, and the keyboard's spill of light round the projected keys. Unlit ( a fixed
// radiance, so the gain follows the auto exposure as the hologram's: HoloBrowser._adapt ): no cabin reflections cross it
function glassMaterial() {

	const [ , , kr, kw ] = B.keys, [ cw, ch ] = B.canvas.keys, kh = kw * ch / cw;
	return baseGain( new Material( {
		name: 'holo browser desk glass', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', 1 ], kb: [ 'vec4f', [ 0, kr, kw / 2 + 0.01, kh / 2 + 0.01 ] ], ring: [ 'vec4f', [ B.deskIn + GLASS_INSET, B.deskOut - GLASS_INSET, B.deskSpan - GLASS_INSET / B.deskOut, 0 ] ] },
		surface: /* wgsl */`
	let t = in.uv.x; let r = in.uv.y;
	let p = vec2f( r * sin( t ), r * cos( t ) ); // metres: across, and away from the eye
	let q = abs( p - mat.kb.xy ) - mat.kb.zw;
	let d = length( max( q, vec2f( 0.0 ) ) ) + min( max( q.x, q.y ), 0.0 ); // the keyboard's rectangle, signed
	let spill = select( exp( - d * 16.0 ), 1.0, d < 0.0 );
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

function sheet( a0, a1, b0, b1, n ) {

	// a0 a1: the bar's ends ( v = 0 ), b0 b1: the pane's lower corners ( v = 1 )
	const P = [ ...a0.toArray(), ...a1.toArray(), ...b1.toArray(), ...a0.toArray(), ...b1.toArray(), ...b0.toArray() ];
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	const N = []; for ( let i = 0; i < 6; i ++ ) N.push( n.x, n.y, n.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( N ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 ] ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// ------------------------------------------------------------------------------------------------ the station

export class HoloBrowser {

	constructor( app, { fetch: fetchFn, storage } = {} ) {

		this.app = app;
		const c = this.cockpit = app.cockpit, ship = c.ship;
		this.gh = new GitHubClient( { fetch: fetchFn, storage } );
		const res = typeof window !== 'undefined' && window.matchMedia && window.matchMedia( '(pointer: coarse)' ).matches ? 1.1 : 1.5;
		this.pane = new BrowserScreen( this.gh, () => this.homeRoutes(), res );
		this.keys = new KeyboardScreen( Math.min( 1.5, res ) );
		this.keys.onKey = ( e ) => this.key( e );

		// the desk, in the cabin's own materials
		const g = buildHoloBrowserDesk();
		const frameMat = ship.parts.cabin_frame?.material, seatMat = ship.parts.cockpit_seat?.material, lampMat = ship.cockpitMaterials?.lamps;
		this.meshes = [];
		this.exposure = 1; this.adapt = 1; // the auto exposure last read back, and the hologram's gain scale for it ( _adapt )
		if ( frameMat ) this.meshes.push( ship.addInterior( 'holo_browser_desk', new Mesh( g.frame, frameMat ) ) );
		if ( seatMat ) this.meshes.push( ship.addInterior( 'holo_browser_chair', new Mesh( g.seat, seatMat ) ) );
		if ( lampMat ) this.meshes.push( ship.addInterior( 'holo_browser_lamps', new Mesh( g.lamps, lampMat ) ) );
		this.triangles = [ g.frame, g.seat, g.lamps ].reduce( ( n, x ) => n + ( x.index ? x.index.count : x.attributes.position.count ) / 3, 0 );

		// the two canvases as cockpit screens, with the hologram material
		const keys = c.mountBrowser( { pane: this.pane, keys: this.keys }, browserQuads(), ( k, tex ) => holoCanvasMaterial( k, tex, k === 'web_keys' ? 1 : 0 ) );
		this.holo = keys.map( ( k ) => c.meshes[ k ] );
		// the beam from the projector bar to the pane's lower edge
		{

			const q = browserQuads().web_pane, [ a, b ] = projectorEnds();
			const lo = ( s ) => q.center.clone().addScaledVector( q.right, s * q.w / 2 ).addScaledVector( q.up, - q.h / 2 );
			const lift = new Vector3( 0, 0.048, 0 );
			const n = new Vector3().subVectors( lo( - 1 ), a ).cross( new Vector3().subVectors( b, a ) ).normalize();
			this.beam = ship.addInterior( 'holo_browser_beam', new Mesh( sheet( a.clone().add( lift ), b.clone().add( lift ), lo( - 1 ), lo( 1 ), n ), beamMaterial() ) );
			this.holo.push( this.beam );

		}

		// the scrim, a centimetre behind the pane
		{

			const q = browserQuads().web_pane, c = q.center.clone().addScaledVector( q.normal, - 0.012 );
			const P = ( sx, sy ) => c.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			// sheet(): v = 0 along the first pair; here the bottom edge, so uv.y runs up ( symmetric: the fade needs no orientation )
			this.scrim = ship.addInterior( 'holo_browser_scrim', new Mesh( sheet( P( - 1, - 1 ), P( 1, - 1 ), P( - 1, 1 ), P( 1, 1 ), q.normal ), scrimMaterial() ) );
			this.meshes.push( this.scrim );

		}

		// the projection glass on the desk top
		{

			this.glass = ship.addInterior( 'holo_browser_glass', new Mesh( glassGeometry(), glassMaterial() ) );
			this.glass.castShadow = false;
			this.meshes.push( this.glass );

		}

		if ( app.post && app.post.holo && app.post.holo.add ) app.post.holo.add( this.holo );
		this._onKey = ( e ) => this._keydown( e );
		this._onPaste = ( e ) => this._paste( e );
		if ( typeof window !== 'undefined' ) { window.addEventListener( 'keydown', this._onKey, true ); window.addEventListener( 'paste', this._onPaste, true ); }

	}

	// the first tabs: the ship's own account ( or the system's ), and the selected planet's repo when one is selected
	homeRoutes() {

		const app = this.app, w = app.world || {}, login = /^[A-Za-z0-9-]{1,39}$/.test( w.login || '' ) ? w.login : 'Ramnet-Lab';
		const out = [ { kind: 'user', owner: login, tab: 'overview' } ];
		try {

			const name = app._cardName;
			const b = name && ( w.bodies || [] ).find( ( x ) => x.repo && x.repo.name === name );
			const r = b && b.repo;
			const full = r && ( r.full || ( r.owner && r.name ? r.owner + '/' + r.name : login + '/' + r.name ) );
			const m = full && /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})$/.exec( full );
			if ( m ) out.push( { kind: 'repo', owner: m[ 1 ], repo: m[ 2 ] } );

		} catch { /* no selection */ }

		return out;

	}

	// seated at the desk ( the keys are captured )
	get seated() {

		const app = this.app, c = this.cockpit;
		return app.mode === 'cockpit' && c.active && ! c.walking && c.station === 'browser';

	}

	frame( dt = 0 ) {

		const c = this.cockpit, near = c.browserNear;
		if ( near && ! this.pane.started ) this.pane.start();
		this.pane.direct = this.seated || ( c.zoomName === 'web_pane' && c.zoomDir > 0 );
		if ( near ) this._adapt( dt );

	}

	// the eye adapts to the dim cabin ( auto exposure up to 6 or so in the corner ), which would flood the additive hologram: read the
	// exposure back from the GPU a few times a second while near, and scale the hologram's gain so its exposed brightness holds at what
	// it shows under an exposure of AE_REF ( and never brighter than its base )
	_adapt( dt ) {

		const post = this.app.post;
		if ( ! post || ! post.exposure ) return;
		this._aeT = ( this._aeT || 0 ) - dt;
		if ( this._aeT <= 0 && ! this._aeBusy ) {

			this._aeT = 0.25; this._aeBusy = true;
			readBuffer( post.exposure, 4 ).then( ( b ) => { const e = new Float32Array( b )[ 0 ]; if ( e > 0 && isFinite( e ) ) this.exposure = e; } ).catch( () => {} ).finally( () => { this._aeBusy = false; } );

		}
		const want = Math.min( 1, AE_REF / Math.max( 1e-3, this.exposure || 1 ) );
		this.adapt += ( want - this.adapt ) * Math.min( 1, dt * 4 );
		for ( const m of [ ...this.holo, this.scrim, this.glass ] ) if ( m ) m.material.set( 'gain', m.material.baseGain * this.adapt );

	}

	// what a click on the pane or the keys returned ( Cockpit.pointerUp's browser ): open a real tab when asked ( inside the click )
	act( a ) {

		if ( ! a || ! a.open ) return;
		if ( ! /^(https?:\/\/|mailto:)/i.test( a.open ) ) return;
		try { window.open( a.open, '_blank', 'noopener,noreferrer' ); } catch { /* blocked: nothing to do */ }

	}

	// a key typed on the desk ( KeyboardScreen ) or the real keyboard
	key( e ) {

		if ( e.key === 'Escape' ) { this._escape(); return true; }
		return this.pane.key( e );

	}

	_escape() {

		const c = this.cockpit;
		if ( c.zoomName && c.zoomDir > 0 ) { c.zoomTo( null ); return; }
		if ( this.seated && this.app.setWalking ) this.app.setWalking( true );

	}

	_keydown( e ) {

		if ( ! this.seated ) return;
		const t = e.target;
		if ( t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ) ) return; // a real form field keeps its keys
		if ( /^F\d{1,2}$/.test( e.key ) ) return; // function keys stay the browser's ( reload, dev tools )
		const mod = e.ctrlKey || e.metaKey;
		// with a modifier only the browser's own shortcuts are taken: focus the address, select all, back / forward; the rest ( copy,
		// paste, the real browser's tabs ) passes through
		if ( mod && ! /^[lLaA]$/.test( e.key ) ) return;
		if ( e.altKey && ! /^Arrow(Left|Right)$/.test( e.key ) ) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		this.keys.light( e.code );
		this.key( { key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey } );

	}

	_paste( e ) {

		if ( ! this.seated ) return;
		const s = e.clipboardData && e.clipboardData.getData( 'text' );
		if ( ! s ) return;
		e.preventDefault();
		this.pane.insert( s.split( '\n' )[ 0 ] );

	}

	dispose() {

		if ( typeof window !== 'undefined' ) { window.removeEventListener( 'keydown', this._onKey, true ); window.removeEventListener( 'paste', this._onPaste, true ); }

	}

}
