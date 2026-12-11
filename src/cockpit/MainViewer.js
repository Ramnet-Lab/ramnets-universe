import { Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { holoMaterial, beamMaterial, scrimMaterial } from './holo/materials.js';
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
//   v.hover( name )                           the tab under the pointer ( null: none )
//   v.frame( dt )                             per cockpit frame: the projection's animation, the tabs near the eye
//   v.on                                      projecting ( or opening, or closing )

export const CLEAR_KEY = 'KeyU'; // free in every view ( G is the galaxy chart )
const LAMP = CABIN_LIGHTS.find( ( l ) => l.projector );
const V3 = ( a ) => new Vector3( a[ 0 ] - SEAT.x, a[ 1 ] - SEAT.y, a[ 2 ] - SEAT.z );
// the lens: under the lamp's housing, where its light strip was ( eye space )
const LENS_A = V3( LAMP.a ).add( new Vector3( 0, - 0.045, 0 ) ), LENS_B = V3( LAMP.b ).add( new Vector3( 0, - 0.045, 0 ) );
const APERTURE = 0.16; // m either side of the lens' middle the beams leave from
// the picture: its centre ( eye space ) and the largest it may be
export const VIEWER = { center: new Vector3( 0, 0.24, - 2.55 ), maxW: 1.7, maxH: 0.64, tilt: 4 * Math.PI / 180 };
const NEAR_R = 4.2; // m: a screen's tab shows to an eye within this of the screen
const OPEN_T = 0.9, CLOSE_T = 0.45; // s
// the tab's canvas: a row per state
const TAB_W = 512, TAB_H = 92, ROWS = [ [ 'PASS TO MAIN VIEWER', 0 ], [ 'PASS TO MAIN VIEWER', 1 ], [ 'ON MAIN VIEWER', 2 ], [ 'CLEAR MAIN VIEWER', 0 ], [ 'CLEAR MAIN VIEWER', 1 ] ];
const LABEL_W = 1024, LABEL_H = 72;

// a cockpit screen that can go on the main viewer: every pane on the bridge, not the desk pads and keyboards, nor Mars
export const passable = ( k ) => ! /(^|_)(pad|keys)$/.test( k ) && k !== 'mars';

// the source's caption, e.g. COMMS · SIGNAL FEED
const HELM = { worlds: 'HELM · WORLDS', nav: 'HELM · NAV PLOT', flight: 'HELM · FLIGHT', galaxy: 'HELM · GALAXY CHART', clocks: 'HELM · CLOCKS', ghz: 'SYSTEMS BAY · GHZ RACK', web_pane: 'HOLO BROWSER' };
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
		const gx = 44, gy = y + TAB_H / 2;
		ctx.fillStyle = on ? K.bright : K.accent;
		ctx.fillRect( gx - 22, gy - 16, 10, 32 );
		ctx.beginPath(); ctx.moveTo( gx - 12, gy - 6 ); ctx.lineTo( gx + 20, gy - 18 ); ctx.lineTo( gx + 20, gy + 18 ); ctx.lineTo( gx - 12, gy + 6 ); ctx.closePath();
		ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
		ctx.font = SANS( 38, 700 ); ctx.fillStyle = on || hov ? K.bright : K.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		ctx.letterSpacing = '3px';
		ctx.fillText( label, TAB_W / 2 + 30, gy + 2, TAB_W - 110 );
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
		this.scrim = add( 'main_viewer_scrim', new Mesh( unitQuad(), scrimMaterial( { dark: 0.62 } ) ), false );
		this.beamMat = beamMaterial( { gain: 1.6 } );
		this.beam = add( 'main_viewer_beam', new Mesh( this._beamGeometry( 1, 1 ), this.beamMat ) );
		this.labelMat = holoMaterial( 'main viewer label', this.labelTex, { desk: true, gain: 1.3 } );
		this.label = add( 'main_viewer_label', new Mesh( unitQuad(), this.labelMat ) );
		for ( const m of [ this.screen, this.scrim, this.label ] ) { m.position.copy( VIEWER.center ); m.rotation.x = VIEWER.tilt; }
		this.beam.position.copy( this.aperture );
		this.size = [ VIEWER.maxW, VIEWER.maxH ];

		// the pilot's console: CLEAR MAIN VIEWER over the clocks
		this.clearTab = this._tab( '__clear', this._clearQuad(), 3 );
		this._show( 0 );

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
		const w = Math.min( 0.2, Math.max( 0.1, q.w * 0.3 ) ), h = w * TAB_H / TAB_W, gap = 0.006;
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

		const q = this.cockpit.quads.clocks, w = 0.15, h = w * TAB_H / TAB_W;
		if ( ! q ) return { center: new Vector3( 0, - 0.3, - 0.8 ), right: new Vector3( 1, 0, 0 ), up: new Vector3( 0, 1, 0 ), normal: new Vector3( 0, 0, 1 ), w, h };
		const center = q.center.clone().addScaledVector( q.right, - q.w / 2 + w / 2 ).addScaledVector( q.up, q.h / 2 + 0.006 + h / 2 ).addScaledVector( q.normal, 0.02 );
		return { center, right: q.right, up: q.up, normal: q.normal, w, h };

	}

	// the beams: from the aperture ( a short stretch of the lens about its middle, the mesh's origin ) to the picture's four edges,
	// for a picture w x h metres. One sheet per edge, uv.y 0 at the lens
	_beamGeometry( w, h ) {

		const A = this.aperture, a0 = new Vector3( - APERTURE, 0, 0 ), a1 = new Vector3( APERTURE, 0, 0 );
		const c = VIEWER.center.clone().sub( A ), up = new Vector3( 0, Math.cos( VIEWER.tilt ), Math.sin( VIEWER.tilt ) );
		const corner = ( sx, sy ) => c.clone().add( new Vector3( sx * w / 2, 0, 0 ) ).addScaledVector( up, sy * h / 2 );
		const TL = corner( - 1, 1 ), TR = corner( 1, 1 ), BL = corner( - 1, - 1 ), BR = corner( 1, - 1 );
		const P = [], UV = [];
		const sheet = ( p0, p1, q0, q1 ) => {

			for ( const [ p, uv ] of [ [ p0, [ 0, 0 ] ], [ p1, [ 1, 0 ] ], [ q1, [ 1, 1 ] ], [ p0, [ 0, 0 ] ], [ q1, [ 1, 1 ] ], [ q0, [ 0, 1 ] ] ] ) { P.push( ...p.toArray() ); UV.push( ...uv ); }

		};
		sheet( a0, a1, TL, TR ); sheet( a0, a1, BL, BR ); sheet( a0, a0, TL, BL ); sheet( a1, a1, TR, BR );
		return geometry( P, UV );

	}

	// pass a screen to the viewer ( replaces what it shows )
	pass( k ) {

		if ( ! k || ! this.cockpit.screens[ k ] || ! this.cockpit.tex[ k ] || ! passable( k ) ) return false;
		if ( k === this.source && this.want ) return true;
		const prev = this.source;
		this.source = this.shown = k;
		this.want = 1;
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
		this._tabRows();
		return true;

	}

	// the screen's texture is the source's: is k the one shown ( its screen keeps running while it is )?
	feeds( k ) { return !! this.source && this.source === k; }

	// the picture keeps the source's aspect, as large as fits VIEWER.maxW x maxH
	_fit() {

		const s = this.cockpit.screens[ this.shown ], a = s.width / s.height;
		const w = Math.min( VIEWER.maxW, VIEWER.maxH * a ), h = w / a;
		this.size = [ w, h ];
		this.beam.geometry = this._beamGeometry( w, h );
		const lw = 0.8, lh = lw * LABEL_H / LABEL_W, up = new Vector3( 0, Math.cos( VIEWER.tilt ), Math.sin( VIEWER.tilt ) );
		this.label.position.copy( VIEWER.center ).add( new Vector3( - w / 2 + lw / 2, 0, 0 ) ).addScaledVector( up, - h / 2 - lh / 2 - 0.014 );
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
			if ( Math.abs( _v.dot( q.right ) ) > q.w / 2 + 0.004 || Math.abs( _v.dot( q.up ) ) > q.h / 2 + 0.004 ) continue;
			tMax = d; best = { name: k, tab: true, t: d, u: 0, v: 0, body: false };

		}
		return best;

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
		this.scrim.scale.set( w * ( 0.92 + 0.08 * img ), hy, 1 );
		this.screenMat.baseGain = 1.25 * ( 0.35 + 0.65 * img ) * ( 1 + 1.5 * ( 1 - img ) * smooth( 0.3, 0.4, o ) );
		this.scrim.material.set( 'dark', 0.62 * img );
		this.labelMat.baseGain = 1.3 * smooth( 0.8, 1, o );
		this.beamMat.baseGain = 1.6 * ( 1 - 0.5 * img );

	}

}

const _v = new Vector3();
