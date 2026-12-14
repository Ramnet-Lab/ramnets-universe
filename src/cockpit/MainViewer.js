import { Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { holoMaterial } from './holo/materials.js';
import { adapt } from './holo/exposure.js';
import { K, SANS, rr } from './holo/style.js';
import { STATIONS } from './layout.js';
import { CABIN_LIGHTS, SEAT } from '../ship/ShipGeometry.js';

// The main viewer: the helm's overhead lamp ( ShipGeometry CABIN_LIGHTS, the entry marked projector ) is a projector, and any console
// screen on the bridge can be passed to it. Its picture stands in the windshield in front of the pilot as a hologram, with beams from
// the lamp's lens to the picture's four edges.
//
// Every passable cockpit screen gets a small "PASS TO MAIN VIEWER" tab over its top right corner ( attach, from Cockpit._addScreen:
// the one place every screen on the bridge goes through ). A click on the tab passes the screen: the viewer samples that screen's own
// GPU texture ( the one its canvas uploads into ), so the picture is live and nothing is drawn twice. One source at a time; passing
// another replaces it. The pilot's console carries a "CLEAR MAIN VIEWER" tab ( and the key CLEAR_KEY, App ) while it is on.
//
//   const v = new MainViewer( cockpit )      in the Cockpit's constructor: the lens, the picture, its scrim, beams, label and tabs
//   v.setApp( app )                           the post's hologram overlay draws the picture, beams, label and tabs
//   v.attach( key )                           a cockpit screen gets its tab ( passable( key ) says which do )
//   v.pass( key ), v.clear(), v.source        the screen shown ( its cockpit key ), or null
//   v.pick( origin, dir, tMax ) -> hit | null the tab under a ray ( eye space ), nearer than tMax: { name, tab: true, t }
//   v.pickPicture( origin, dir, tMax )        the picture under a ray: { name: source, viewer: true, u, v, t, dn }, or scrim: true
//   v.hover( name )                           the tab under the pointer ( null: none )
//   v.focus                                   the picture is the screen in use ( clicked, the pointer still on it ): it takes the keys
//   v.key( e ) -> bool                        a key for the source ( its screen's, its crew station's or the science pad's entry )
//
// The picture works as the source screen itself. The Cockpit picks it like any screen and sends its hover, click and wheel to the
// source at the same u, v ( a click acts on the content directly, as on a zoomed screen, and never moves the camera ). Typing goes to
// the source while the picture is in use ( focus ).
//   v.frame( dt )                             per cockpit frame: the projection's animation, the tabs near the eye
//   v.on                                      projecting ( or opening, or closing )

export const CLEAR_KEY = 'KeyU'; // free in every view ( G is the galaxy chart )
const LAMP = CABIN_LIGHTS.find( ( l ) => l.projector );
const V3 = ( a ) => new Vector3( a[ 0 ] - SEAT.x, a[ 1 ] - SEAT.y, a[ 2 ] - SEAT.z );
// the lens: under the lamp's housing, where its light strip was ( eye space )
const LENS_A = V3( LAMP.a ).add( new Vector3( 0, - 0.045, 0 ) ), LENS_B = V3( LAMP.b ).add( new Vector3( 0, - 0.045, 0 ) );
const APERTURE = 0.16; // m either side of the lens' middle the beams leave from
// the picture, as seen from the helm eye at rest ( tangents of the view angle; the view at 1440 x 900 spans 2.68 across, 1.68 up ):
// at most 62% of the view's width and half its height, its lower edge just over the console, D metres ahead. A wide source fills the
// width; a tall one fills the height and is narrower
export const VIEWER = { tanW: 1.665, tanH: 0.84, bottom: - 0.19, D: 1.4 };
// the picture for a source of aspect a: its centre ( eye space ), size in metres and tilt. Upright, square to the view at rest ( a
// plane tilted to face the eye would show keystoned in the view's rectilinear projection ), and near enough to stand in front of the
// canopy's struts
export function viewerBox( a ) {

	const th = Math.min( VIEWER.tanH, VIEWER.tanW / a ), tw = th * a, tc = VIEWER.bottom + th / 2, D = VIEWER.D;
	return { center: new Vector3( 0, D * tc, - D ), w: tw * D, h: th * D, tilt: 0 };

}
const SCRIM = 0.7, BEAM = 1.0; // the scrim's darkness, the beam's strength
const PICK_PAD = 0.012; // m: a tab's hit area beyond its edges
const NEAR_R = 4.2; // m: a screen's tab shows to an eye within this of the screen
const OPEN_T = 0.9, CLOSE_T = 0.45; // s
// the tab's canvas: a row per state
const TAB_W = 512, TAB_H = 128, ROWS = [ [ 'MAIN VIEWER', 0 ], [ 'MAIN VIEWER', 1 ], [ 'ON VIEWER', 2 ], [ 'CLEAR VIEWER', 0 ], [ 'CLEAR VIEWER', 1 ] ];
const LABEL_W = 1024, LABEL_H = 72;

// a cockpit screen that can go on the main viewer: every pane on the bridge, not the desk pads and keyboards, nor Mars, nor the crew
// lounge's film screen ( it plays in its own room only )
export const passable = ( k ) => ! /(^|_)(pad|keys)$/.test( k ) && k !== 'mars' && ! k.startsWith( 'tv_' );

// the source's caption, e.g. COMMS · SIGNAL FEED
const HELM = { worlds: 'HELM · WORLDS', nav: 'HELM · NAV PLOT', flight: 'HELM · FLIGHT', galaxy: 'HELM · GALAXY CHART', clocks: 'HELM · CLOCKS', ghz: 'SYSTEMS BAY · GHZ RACK', ramnet: 'SYSTEMS BAY · RAMNET RACK', web_pane: 'HOLO BROWSER' };
const SCI = { spectrum: 'SPECTRUM', eoir: 'EO / IR', radio: 'RADIO TELESCOPE', target: 'TARGET' };
const PANE = { feed: 'SIGNAL FEED', channels: 'CHANNELS', scope: 'SCOPE', main: 'MAIN', bus: 'POWER BUS', route: 'ROUTE', log: 'MISSION LOG', scan: 'SCAN', target: 'TARGET', anomalies: 'ANOMALIES', dossier: 'DOSSIER', stacks: 'STACKS', lineage: 'LINEAGE' };
export function caption( k ) {

	if ( HELM[ k ] ) return HELM[ k ];
	if ( k.startsWith( 'sci_' ) ) return 'SCIENCE · ' + ( SCI[ k.slice( 4 ) ] || k.slice( 4 ).toUpperCase() );
	const m = /^crew_([a-z]+)_(.+)$/.exec( k );
	if ( m ) {

		const st = STATIONS.list.find( ( s ) => s.key === m[ 1 ] );
		return ( st ? st.name : m[ 1 ].toUpperCase() ) + ' · ' + ( PANE[ m[ 2 ] ] || m[ 2 ].toUpperCase() );

	}
	return k.replace( /_/g, ' ' ).toUpperCase();

}

const smooth = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

function geometry( P, UV, N ) {

	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( N || P.map( ( _, i ) => ( i % 3 === 2 ? 1 : 0 ) ) ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( UV ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// a unit quad in its own xy plane facing +z, uv ( 0, 0 ) at the top left as in a canvas ( the cockpit screens' winding )
function unitQuad( v0 = 0, v1 = 1 ) {

	return geometry( [ - 0.5, 0.5, 0, - 0.5, - 0.5, 0, 0.5, - 0.5, 0, - 0.5, 0.5, 0, 0.5, - 0.5, 0, 0.5, 0.5, 0 ], [ 0, v0, 0, v1, 1, v1, 0, v0, 1, v1, 1, v0 ] );

}

// a quad given by its corners ( tl, tr, bl, br, eye space ) with the cockpit screens' winding
function cornerQuad( tl, tr, bl, br, n ) {

	const P = [ ...tl.toArray(), ...bl.toArray(), ...br.toArray(), ...tl.toArray(), ...br.toArray(), ...tr.toArray() ];
	const N = []; for ( let i = 0; i < 6; i ++ ) N.push( n.x, n.y, n.z );
	return geometry( P, [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ], N );

}

// the lens strip: a box along the lamp ( a to b ), uv.x along it on every face
function lensGeometry( a, b, hy, hz ) {

	const c = a.clone().add( b ).multiplyScalar( 0.5 ), hx = a.distanceTo( b ) / 2, P = [], UV = [], N = [];
	const face = ( n, u, v ) => {

		const at = ( su, sv ) => c.clone().addScaledVector( n, n.x ? hx : n.y ? hy : hz ).addScaledVector( u, su ).addScaledVector( v, sv );
		const [ su, sv ] = [ u.x ? hx : u.y ? hy : hz, v.x ? hx : v.y ? hy : hz ];
		const q = [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ];
		for ( const [ x, y ] of q ) {

			P.push( ...at( x * su, y * sv ).toArray() ); N.push( n.x, n.y, n.z );
			const p = at( x * su, y * sv ); UV.push( ( p.x - c.x ) / hx * 0.5 + 0.5, n.y < - 0.5 ? 1 : 0 );

		}

	};
	const X = new Vector3( 1, 0, 0 ), Y = new Vector3( 0, 1, 0 ), Z = new Vector3( 0, 0, 1 );
	face( Y.clone().negate(), X, Z ); face( Y, Z, X ); face( Z, X, Y ); face( Z.clone().negate(), Y, X ); face( X, Y, Z ); face( X.clone().negate(), Z, Y );
	return geometry( P, UV, N );

}

// the lens: dark glass in its housing when idle; projecting, a soft cyan glow along it and the aperture in its middle bright.
// uv.x along the bar, uv.y 1 on the face that looks down
function lensMaterial() {

	return new Material( {
		name: 'main viewer lens', lit: false, receiveShadows: false, velocityWeight: 0,
		uniforms: { on: [ 'f32', 0 ], aperture: [ 'f32', APERTURE / LENS_A.distanceTo( LENS_B ) ] },
		surface: /* wgsl */`
	let x = abs( in.uv.x - 0.5 );
	let down = in.uv.y;
	let t = frame.time;
	let ap = 1.0 - smoothstep( mat.aperture * 0.85, mat.aperture * 1.05, x );
	let ends = smoothstep( 0.5, 0.47, x );
	let shimmer = 0.93 + 0.07 * sin( t * 31.0 + in.uv.x * 40.0 ) * sin( t * 4.7 );
	let soft = 0.35 * ends + 2.6 * ap * shimmer * ( 0.4 + 0.6 * down );
	s.albedo = vec3f( 0.006, 0.012, 0.018 );
	s.emissive = ( vec3f( 0.01, 0.025, 0.04 ) + vec3f( 0.25, 0.7, 1.0 ) * soft * mat.on ) / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} );

}

// the projection: four sheets from the lens' aperture to the picture's edges ( uv.y 0 at the lens, 1 at the picture; uv.x 0 and 1 the
// corner rays ). A faint volume, brightest near the lens and fading toward the picture, its corner rays a little brighter, sheets seen
// edge on thicker than seen face on ( as a lit haze would be ), and a few motes of dust drifting through it
function frustumMaterial( gain ) {

	const m = new Material( {
		name: 'main viewer beam', lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { gain: [ 'f32', gain ] },
		surface: /* wgsl */`
	let u = in.uv.x; let v = in.uv.y;
	let t = frame.time;
	let fall = pow( 1.0 - v, 2.2 ) * 0.9 + 0.1 * ( 1.0 - v ) + 0.18 * smoothstep( 0.93, 1.0, v );
	let graze = clamp( 0.22 / max( abs( dot( in.N, in.V ) ), 0.22 ), 0.0, 1.0 );
	let cu = min( u, 1.0 - u );
	let corner = exp( - cu * cu * 9000.0 );
	let rays = 0.8 + 0.2 * sin( u * 90.0 + sin( u * 17.0 + t * 0.6 ) * 2.0 );
	let cell = vec2f( u * 70.0, v * 110.0 - t * 0.35 );
	let id = floor( cell );
	let h = fract( sin( dot( id, vec2f( 127.1, 311.7 ) ) ) * 43758.5453 );
	let f = fract( cell ) - vec2f( 0.5 );
	let mote = select( 0.0, 1.0, h > 0.982 ) * exp( - dot( f, f ) * 40.0 ) * ( 0.5 + 0.5 * sin( t * 2.0 + h * 60.0 ) ) * ( 1.0 - v );
	s.albedo = vec3f( 0.0 );
	s.emissive = vec3f( 0.25, 0.72, 1.0 ) * ( 0.035 * fall * graze * rays + 0.09 * corner * ( 0.25 + fall ) + 0.18 * mote ) * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} );
	m.baseGain = gain;
	return m;

}

// behind the picture, a smoked field in the scene ( normal blending ) so the picture reads over a bright sky; its edges feathered over
// the margin the mesh has beyond the picture ( FEATHER of its size each side )
const FEATHER = 0.05;
function featherScrim( dark ) {

	const m = new Material( {
		name: 'main viewer scrim', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		uniforms: { dark: [ 'f32', dark ], feather: [ 'f32', FEATHER ] },
		surface: /* wgsl */`
	let e = min( min( in.uv.x, 1.0 - in.uv.x ), min( in.uv.y, 1.0 - in.uv.y ) );
	s.albedo = vec3f( 0.0, 0.01, 0.018 );
	s.alpha = mat.dark * smoothstep( 0.0, mat.feather * 1.6, e ) * select( 0.5, 1.0, in.front );
`,
	} );
	return m;

}

// a tab: one row of the shared tab canvas ( row, of ROWS.length ), additive like the panes
function tabMaterial( texture ) {

	const m = new Material( {
		name: 'main viewer tab', lit: false, transparent: true, blending: 'additive', depthWrite: false, side: 'double', receiveShadows: false, velocityWeight: 0,
		textures: { mvTab: texture },
		uniforms: { gain: [ 'f32', 1.3 ], row: [ 'f32', 0 ], rows: [ 'f32', ROWS.length ] },
		surface: /* wgsl */`
	let tx = textureSample( mvTab, smpAnisoClamp, vec2f( in.uv.x, ( mat.row + in.uv.y ) / mat.rows ) );
	let face = select( 0.38, 1.0, in.front );
	s.albedo = vec3f( 0.0 );
	s.emissive = tx.rgb * tx.a * mat.gain * face / max( 1.0, frame.exposure );
	s.alpha = 1.0;
`,
	} );
	m.baseGain = 1.3;
	return m;

}

function canvas( w, h ) {

	const c = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( w, h );
	c.width = w; c.height = h;
	return c;

}

function canvasTexture( label, c ) {

	const t = new Texture( { label, width: c.width, height: c.height, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp' } );
	t.getGPU();
	return t;

}

function upload( c, t ) {

	if ( ! GPU.device ) return;
	GPU.queue.copyExternalImageToTexture( { source: c }, { texture: t.getGPU() }, [ c.width, c.height ] );
	generateMipmaps( t );

}

// the tab rows: idle, hovered, showing ( this screen is on the viewer ), clear, clear hovered
function paintTabs( c ) {

	const ctx = c.getContext( '2d' );
	ctx.clearRect( 0, 0, c.width, c.height );
	ROWS.forEach( ( [ label, state ], i ) => {

		const y = i * TAB_H, on = state === 2, hov = state === 1;
		ctx.fillStyle = on ? K.tabOn : hov ? K.boxHi : K.tab;
		rr( ctx, 3, y + 3, TAB_W - 6, TAB_H - 6, 14 ); ctx.fill();
		ctx.strokeStyle = on || hov ? K.ruleHi : K.rule; ctx.lineWidth = 3; ctx.stroke();
		// the projector glyph: a lens and its cone
		const gx = 58, gy = y + TAB_H / 2;
		ctx.fillStyle = on ? K.bright : K.accent;
		ctx.fillRect( gx - 32, gy - 24, 14, 48 );
		ctx.beginPath(); ctx.moveTo( gx - 18, gy - 9 ); ctx.lineTo( gx + 30, gy - 28 ); ctx.lineTo( gx + 30, gy + 28 ); ctx.lineTo( gx - 18, gy + 9 ); ctx.closePath();
		ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
		ctx.font = SANS( 54, 700 ); ctx.fillStyle = on || hov ? K.bright : K.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		ctx.letterSpacing = '2px';
		ctx.fillText( label, TAB_W / 2 + 46, gy + 3, TAB_W - 130 );
		ctx.letterSpacing = '0px';

	} );
	ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

}

export class MainViewer {

	constructor( cockpit ) {

		this.cockpit = cockpit;
		this.ship = cockpit.ship;
		this.app = null;
		this.source = null; // the cockpit key shown
		this.shown = null; // the key whose texture the picture samples ( stays through the closing )
		this.open = 0; // 0 dark .. 1 the picture resolved
		this.want = 0;
		this.tabs = {}; // cockpit key -> { mesh, quad, center, w, h }
		this.hovered = null;
		this.focus = false;
		this.holo = []; // meshes the hologram overlay draws

		// the shared tab canvas and the source label
		this.tabCanvas = canvas( TAB_W, TAB_H * ROWS.length );
		paintTabs( this.tabCanvas );
		this.tabTex = canvasTexture( 'main viewer tabs', this.tabCanvas );
		upload( this.tabCanvas, this.tabTex );
		this.labelCanvas = canvas( LABEL_W, LABEL_H );
		this.labelTex = canvasTexture( 'main viewer label', this.labelCanvas );
		this.idleTex = canvasTexture( 'main viewer idle', canvas( 4, 4 ) );

		const add = ( name, mesh, holo = true ) => { mesh.castShadow = false; this.ship.addInterior( name, mesh ); if ( holo ) this.holo.push( mesh ); return mesh; };

		// the lens under the lamp's housing ( in the scene: the cabin's own fixture )
		this.lens = add( 'main_viewer_lens', new Mesh( lensGeometry( LENS_A, LENS_B, 0.008, 0.011 ), lensMaterial() ), false );

		// the picture, its scrim ( in the scene ), the beams and the caption
		this.screenMat = holoMaterial( 'main viewer', () => ( this.shown && this.cockpit.tex[ this.shown ] ) || this.idleTex, { gain: 1.25, deep: 0.8 } );
		this.screen = add( 'main_viewer_screen', new Mesh( unitQuad(), this.screenMat ) );
		this.scrim = add( 'main_viewer_scrim', new Mesh( unitQuad(), featherScrim( SCRIM ) ), false );
		this.beamMat = frustumMaterial( BEAM );
		this.beam = add( 'main_viewer_beam', new Mesh( this._beamGeometry( 1, 1 ), this.beamMat ) );
		this.labelMat = holoMaterial( 'main viewer label', this.labelTex, { desk: true, gain: 1.3 } );
		this.label = add( 'main_viewer_label', new Mesh( unitQuad(), this.labelMat ) );
		this.beam.position.copy( this.aperture );
		this.box = viewerBox( 16 / 9 );
		this.size = [ this.box.w, this.box.h ];
		this._place();

		// the pilot's console: CLEAR MAIN VIEWER over the clocks
		this.clearTab = this._tab( '__clear', this._clearQuad(), 3 );
		this._show( 0 );

		// the real keyboard while the picture is in use. Registered here, in the Cockpit's constructor, so it runs before the stations'
		// own listeners ( window, capture ): a key the source takes goes nowhere else
		if ( typeof window !== 'undefined' ) window.addEventListener( 'keydown', ( e ) => this._keydown( e ), true );

	}

	get on() { return this.open > 0.001 || this.want > 0; }

	// the beams' origin: the aperture in the lens' middle
	get aperture() { return LENS_A.clone().add( LENS_B ).multiplyScalar( 0.5 ); }

	setApp( app ) {

		this.app = app;
		const post = app && app.post;
		if ( post && post.holo && post.holo.add ) post.holo.add( this.holo );

	}

	// a screen's tab over its quad's top right corner ( a hair toward the eye )
	attach( k ) {

		if ( this.tabs[ k ] || ! passable( k ) ) return;
		const q = this.cockpit.quads[ k ];
		if ( ! q ) return;
		const w = Math.min( 0.34, Math.max( 0.15, q.w * 0.3 ) ), h = w * TAB_H / TAB_W, gap = 0.006;
		const off = k.startsWith( 'crew_' ) || k.startsWith( 'sci_' ) || k.startsWith( 'web_' ) ? 0.004 : 0.02; // clear of a console screen's bezel
		const center = q.center.clone().addScaledVector( q.right, q.w / 2 - w / 2 ).addScaledVector( q.up, q.h / 2 + gap + h / 2 ).addScaledVector( q.normal, off );
		this._tab( k, { center, right: q.right, up: q.up, normal: q.normal, w, h }, 0 );

	}

	_tab( k, quad, row ) {

		const hw = quad.w / 2, hh = quad.h / 2, at = ( sx, sy ) => quad.center.clone().addScaledVector( quad.right, sx * hw ).addScaledVector( quad.up, sy * hh );
		const mesh = new Mesh( cornerQuad( at( - 1, 1 ), at( 1, 1 ), at( - 1, - 1 ), at( 1, - 1 ), quad.normal ), tabMaterial( this.tabTex ) );
		mesh.material.set( 'row', row );
		mesh.castShadow = false;
		this.ship.addInterior( 'main_viewer_tab_' + k, mesh );
		const t = this.tabs[ k ] = { key: k, mesh, quad, row, vis: true };
		this.holo.push( mesh );
		const post = this.app && this.app.post;
		if ( post && post.holo && post.holo.add && this.app ) post.holo.add( [ mesh ] );
		return t;

	}

	// over the clocks screen's top left corner ( the helm's middle ), or before the seat when there is none
	_clearQuad() {

		const q = this.cockpit.quads.clocks, w = 0.17, h = w * TAB_H / TAB_W;
		if ( ! q ) return { center: new Vector3( 0, - 0.3, - 0.8 ), right: new Vector3( 1, 0, 0 ), up: new Vector3( 0, 1, 0 ), normal: new Vector3( 0, 0, 1 ), w, h };
		const center = q.center.clone().addScaledVector( q.right, - q.w / 2 + w / 2 ).addScaledVector( q.up, q.h / 2 + 0.006 + h / 2 ).addScaledVector( q.normal, 0.02 );
		return { center, right: q.right, up: q.up, normal: q.normal, w, h };

	}

	// the beams: from the aperture ( a short stretch of the lens about its middle, the mesh's origin ) to the picture's four edges,
	// for a picture w x h metres. One sheet per edge, uv.y 0 at the lens
	_beamGeometry( w, h ) {

		const A = this.aperture, a0 = new Vector3( - APERTURE, 0, 0 ), a1 = new Vector3( APERTURE, 0, 0 ), box = this.box || viewerBox( 16 / 9 );
		const c = box.center.clone().sub( A ), up = new Vector3( 0, Math.cos( box.tilt ), Math.sin( box.tilt ) );
		const corner = ( sx, sy ) => c.clone().add( new Vector3( sx * w / 2, 0, 0 ) ).addScaledVector( up, sy * h / 2 );
		const TL = corner( - 1, 1 ), TR = corner( 1, 1 ), BL = corner( - 1, - 1 ), BR = corner( 1, - 1 );
		const P = [], UV = [], N = [];
		const sheet = ( p0, p1, q0, q1 ) => {

			const n = q1.clone().sub( p0 ).cross( p1.clone().sub( p0 ).add( q0.clone().sub( p0 ) ) ).normalize();
			for ( const [ p, uv ] of [ [ p0, [ 0, 0 ] ], [ p1, [ 1, 0 ] ], [ q1, [ 1, 1 ] ], [ p0, [ 0, 0 ] ], [ q1, [ 1, 1 ] ], [ q0, [ 0, 1 ] ] ] ) { P.push( ...p.toArray() ); UV.push( ...uv ); N.push( n.x, n.y, n.z ); }

		};
		sheet( a0, a1, TL, TR ); sheet( a0, a1, BL, BR ); sheet( a0, a0, TL, BL ); sheet( a1, a1, TR, BR );
		return geometry( P, UV, N );

	}

	// pass a screen to the viewer ( replaces what it shows )
	pass( k ) {

		if ( ! k || ! this.cockpit.screens[ k ] || ! this.cockpit.tex[ k ] || ! passable( k ) ) return false;
		if ( k === this.source && this.want ) return true;
		const prev = this.source;
		this.source = this.shown = k;
		this.want = 1;
		this.focus = false;
		if ( prev ) this.open = Math.min( this.open, 0.55 ); // the image resolves again ( the beams stay )
		this._fit();
		this._caption( caption( k ) );
		this._tabRows();
		const s = this.cockpit.screens[ k ];
		s.dirty = true; // a fresh picture now, whoever is near
		return true;

	}

	clear() {

		if ( ! this.source ) return false;
		this.source = null;
		this.want = 0;
		this.focus = false;
		this._tabRows();
		return true;

	}

	// the screen's texture is the source's: is k the one shown ( its screen keeps running while it is )?
	feeds( k ) { return !! this.source && this.source === k; }

	// the picture keeps the source's aspect, as large as the box allows ( viewerBox )
	_fit() {

		const s = this.cockpit.screens[ this.shown ];
		this.box = viewerBox( s.width / s.height );
		this.size = [ this.box.w, this.box.h ];
		this.beam.geometry = this._beamGeometry( this.box.w, this.box.h );
		this._place();

	}

	// the picture, its scrim and its caption ( over the picture's top left: under it, it would meet the console's tabs ) at the box
	_place() {

		const { center, w, h, tilt } = this.box, up = new Vector3( 0, Math.cos( tilt ), Math.sin( tilt ) ), n = new Vector3( 0, - Math.sin( tilt ), Math.cos( tilt ) );
		for ( const m of [ this.screen, this.scrim, this.label ] ) { m.position.copy( center ); m.rotation.x = tilt; }
		this.scrim.position.addScaledVector( n, - 0.01 );
		const lw = Math.min( 0.75, Math.max( 0.55, w * 0.3 ) ), lh = lw * LABEL_H / LABEL_W;
		this.label.position.add( new Vector3( - w / 2 + lw / 2, 0, 0 ) ).addScaledVector( up, h / 2 + lh / 2 + 0.012 );
		this.label.scale.set( lw, lh, 1 );

	}

	_caption( text ) {

		const c = this.labelCanvas, ctx = c.getContext( '2d' );
		ctx.clearRect( 0, 0, c.width, c.height );
		ctx.font = SANS( 46, 700 ); ctx.letterSpacing = '4px';
		const tw = Math.min( c.width - 90, ctx.measureText( text ).width );
		ctx.fillStyle = K.tab; rr( ctx, 2, 4, tw + 80, c.height - 8, 10 ); ctx.fill();
		ctx.strokeStyle = K.rule; ctx.lineWidth = 2; ctx.stroke();
		ctx.fillStyle = K.amber; ctx.beginPath(); ctx.arc( 30, c.height / 2, 9, 0, Math.PI * 2 ); ctx.fill();
		ctx.fillStyle = K.bright; ctx.textBaseline = 'middle'; ctx.fillText( text, 56, c.height / 2 + 2, c.width - 90 );
		ctx.letterSpacing = '0px'; ctx.textBaseline = 'alphabetic';
		this.captionText = text;
		upload( c, this.labelTex );

	}

	_tabRows() {

		for ( const k in this.tabs ) {

			const t = this.tabs[ k ];
			const row = k === '__clear' ? ( this.hovered === k ? 4 : 3 ) : k === this.source ? 2 : this.hovered === k ? 1 : 0;
			if ( row !== t.row ) { t.row = row; t.mesh.material.set( 'row', row ); }

		}

	}

	hover( name ) {

		const h = name && this.tabs[ name ] ? name : null;
		if ( h === this.hovered ) return;
		this.hovered = h;
		this._tabRows();

	}

	// the tab under a ray ( eye space ), nearer than tMax
	pick( o, dir, tMax = 1e9 ) {

		let best = null;
		for ( const k in this.tabs ) {

			const t = this.tabs[ k ];
			if ( ! t.vis ) continue;
			const q = t.quad, dn = dir.dot( q.normal );
			if ( Math.abs( dn ) < 1e-4 ) continue;
			const d = _v.copy( q.center ).sub( o ).dot( q.normal ) / dn;
			if ( d <= 0 || d >= tMax ) continue;
			_v.copy( o ).addScaledVector( dir, d ).sub( q.center );
			if ( Math.abs( _v.dot( q.right ) ) > q.w / 2 + PICK_PAD || Math.abs( _v.dot( q.up ) ) > q.h / 2 + PICK_PAD ) continue;
			tMax = d; best = { name: k, tab: true, t: d, u: 0, v: 0, body: false };

		}
		return best;

	}

	// the picture under a ray ( eye space ), nearer than tMax: where it is now ( its tilt, and its height while it opens ), hittable once
	// it has mostly resolved and never while it closes. On the picture: { name: the source's key, viewer: true, u, v ( the source's,
	// from its top left ), t, dn ( the ray's cosine with the normal ) }. On the scrim's margin round it: the same with scrim: true, so
	// a click there goes nowhere ( not through the windshield, nor to a screen behind )
	pickPicture( o, dir, tMax = 1e9 ) {

		if ( ! this.source || ! this.want || this.shown !== this.source || ! this.cockpit.screens[ this.source ] ) return null;
		if ( smooth( 0.3, 1, this.open ) < 0.6 ) return null;
		const { center, tilt } = this.box;
		_n.set( 0, - Math.sin( tilt ), Math.cos( tilt ) );
		const dn = dir.dot( _n );
		if ( dn >= - 1e-4 ) return null;
		const t = _v.copy( center ).sub( o ).dot( _n ) / dn;
		if ( t <= 0 || t >= tMax ) return null;
		_v.copy( o ).addScaledVector( dir, t ).sub( center );
		const lx = _v.x, ly = _v.y * Math.cos( tilt ) + _v.z * Math.sin( tilt ), S = this.screen.scale, R = this.scrim.scale;
		const u = lx / S.x + 0.5, v = 0.5 - ly / S.y;
		if ( u >= 0 && u <= 1 && v >= 0 && v <= 1 ) return { name: this.source, viewer: true, u, v, t, dn, body: false };
		if ( Math.abs( lx ) <= R.x / 2 && Math.abs( ly ) <= R.y / 2 ) return { name: this.source, viewer: true, scrim: true, u: - 1, v: - 1, t, dn, body: false };
		return null;

	}

	// a key ( { key, code, shift, ctrl, meta, alt, repeat } ) for the source: its screen's own key( e ), then ( if that did not take it )
	// its crew station's, or for a science pane the science pad's. True when one took it
	key( e ) {

		const k = this.source, c = this.cockpit, s = k && c.screens[ k ];
		if ( ! s ) return false;
		const m = /^crew_([a-z]+)_/.exec( k ), deck = c.crew && c.crew.deck, st = m && deck && deck.stations[ m[ 1 ] ];
		const sci = k.startsWith( 'sci_' ) ? c.science : null;
		let used = false;
		try {

			used = typeof s.key === 'function' && !! s.key( e );
			if ( ! used && st && typeof st.key === 'function' ) used = !! st.key( e );
			if ( ! used && sci && sci.key ) used = !! sci.key( e );

		} catch ( err ) { console.error( 'main viewer key:', err ); }
		if ( used ) s.dirty = true;
		return used;

	}

	// the real keyboard while the picture is in use: Esc lets it go, a key the source takes stops there, the rest go on ( flying,
	// walking ). Form fields, function keys and shortcuts with Ctrl, Cmd or Alt stay the page's
	_keydown( e ) {

		const c = this.cockpit;
		// only while this cockpit is the one flown ( after a swap to the Ranger, the Asterline's stays built, with its viewer )
		if ( ! this.focus || ! this.source || ! c.active || ( this.app && ( this.app.mode !== 'cockpit' || this.app.cockpit !== c ) ) ) return;
		const t = e.target;
		if ( t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ) ) return;
		if ( /^F\d{1,2}$/.test( e.key ) || e.ctrlKey || e.metaKey || e.altKey ) return;
		// on foot, E belongs to the walk-up prompt while it shows ( App._interactTarget ): it works what the centre dot is on
		if ( e.code === 'KeyE' && c.walking && this.app && this.app._interactTarget && this.app._interactTarget() ) return;
		if ( e.code === 'Escape' ) { this.focus = false; e.preventDefault(); e.stopImmediatePropagation(); return; }
		const ev = { key: e.key, code: e.code, id: e.code, shift: e.shiftKey, ctrl: false, meta: false, alt: false, repeat: e.repeat, desk: false };
		if ( this.key( ev ) ) { e.preventDefault(); e.stopImmediatePropagation(); }

	}

	// a click on a tab
	act( k ) {

		if ( k === '__clear' ) return this.clear();
		return k === this.source ? true : this.pass( k );

	}

	frame( dt = 0 ) {

		const c = this.cockpit;
		// the projection: the beams sweep out from the lens ( 0 .. 0.45 ), then the picture resolves ( 0.3 .. 1 )
		if ( this.want ) this.open = Math.min( 1, this.open + dt / OPEN_T );
		else this.open = Math.max( 0, this.open - dt / CLOSE_T );
		if ( ! this.want && this.open <= 0 ) this.shown = null;
		this._show( dt );

		// the tabs near the eye, facing it
		const e = c.eye;
		for ( const k in this.tabs ) {

			const t = this.tabs[ k ], q = t.quad;
			let vis = c.active;
			if ( vis && k === '__clear' ) vis = !! this.source && ! c.walking && c.station === 'helm';
			else if ( vis ) vis = _v.copy( e ).sub( q.center ).dot( q.normal ) > 0 && e.distanceTo( q.center ) < NEAR_R && ( c.last[ k ] ?? - 1 ) >= 0;
			t.vis = vis;
			t.mesh.material.visible = vis;

		}

		if ( c.active ) {

			const g = adapt( this.app, dt );
			for ( const m of [ this.screenMat, this.labelMat, this.beamMat ] ) m.set( 'gain', m.baseGain * g );
			for ( const k in this.tabs ) if ( this.tabs[ k ].vis ) this.tabs[ k ].mesh.material.set( 'gain', 1.3 * g );

		}

	}

	_show() {

		const o = this.open, sweep = smooth( 0, 0.45, o ), img = smooth( 0.3, 1, o ), [ w, h ] = this.size;
		const lit = o > 0.001;
		this.lens.material.set( 'on', smooth( 0, 0.25, o ) );
		this.beam.material.visible = lit;
		this.screen.material.visible = this.scrim.material.visible = this.label.material.visible = lit && img > 0.001;
		this.beam.scale.setScalar( Math.max( 1e-3, sweep ) );
		// the picture opens from a bright line across its middle to its full height
		const hy = Math.max( 0.004, h * img * img * ( 3 - 2 * img ) );
		this.screen.scale.set( w * ( 0.92 + 0.08 * img ), hy, 1 );
		this.scrim.scale.set( w * ( 0.92 + 0.08 * img ) * ( 1 + 2 * FEATHER ), hy + h * 2 * FEATHER * img, 1 );
		this.screenMat.baseGain = 1.25 * ( 0.35 + 0.65 * img ) * ( 1 + 1.5 * ( 1 - img ) * smooth( 0.3, 0.4, o ) );
		this.scrim.material.set( 'dark', SCRIM * img );
		this.labelMat.baseGain = 1.3 * smooth( 0.8, 1, o );
		this.beamMat.baseGain = BEAM * ( 1 - 0.4 * img );

	}

}

const _v = new Vector3(), _n = new Vector3();
