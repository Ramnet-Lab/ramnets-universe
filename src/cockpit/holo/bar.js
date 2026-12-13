import { Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from '../../engine/index.js';
import { Texture } from '../../engine/gpu/Texture.js';
import { GPU } from '../../engine/gpu/GPU.js';
import { generateMipmaps } from '../../engine/gpu/Mipmaps.js';
import { holoMaterial, beamMaterial, scrimMaterial } from './materials.js';
import { beamGeometry, scrimGeometry } from './geometry.js';
import { adapt } from './exposure.js';

// A holo bar over a helm screen's top edge: what the music bar ( MusicHolo ) and the main viewer list ( ViewerHolo ) share. A thin
// emitter line along the screen's top edge, light rising off it, and a translucent pane standing above: the bar, and a list that
// opens away from it. One canvas ( a Screen with barY, listY, open, hov, at( x, y ), reveal() and scrollBy( n ) ) holds both parts;
// the mesh spans both, and while folded the list's part paints clear and does not pick.
//
//   new HoloBar( app, cockpit, { key, screen, bar, list, down, name, label, tag } )
//     key: the cockpit screen it rises from ( cockpit.quads[ key ] ); bar, list: the parts' heights in canvas px; down: the list
//     opens downward over the screen ( the bar on top of the canvas ); name: the meshes' prefix; tag: what a pick's hit carries
//   the subclass gives _sync() ( per frame, near the eye: its state into the canvas ) and click( u, v )

const LIFT = 0.075, LIFT_LOW = 0.012; // m up the screen's face from its top edge to the bar's foot: clear of its PASS TO MAIN VIEWER
// tab where there is one ( the Asterline ), else just over its bezel ( the Ranger's )
const MIN_W = 0.3; // m: the bar's least width ( the Ranger's dash screens are small )
const SCENE_GAIN = 7; // the hologram's strength drawn in the craft's pass rather than the overlay
const NEAR = 4.5; // m: the eye within this runs it
const FOLD_AFTER = 4; // s with the pointer off the open list before it folds
const OPEN_T = 0.22; // s to open or fold

const _v = new Vector3(), _d = new Vector3();

export class HoloBar {

	constructor( app, cockpit, { key, screen, bar, list, down = false, name, label, tag } ) {

		this.app = app;
		this.c = cockpit;
		this.key = key;
		this.tag = tag;
		this.want = 0; // the list asked open
		this.offT = 0; // s the pointer has been off the open list
		this.hovered = false;
		this.up = 0; // s since the last upload
		this.meshes = [];
		this.down = down;
		this.screen = screen;
		const f = cockpit.quads[ key ];
		this.ok = !! f;
		if ( ! f ) return;
		const W = screen.width, H = screen.height;
		// the emitter: along the screen's top edge, a hair in front of its bezel. Upright, the bar stands over it square to the eye in
		// plan ( as a holo pane faces its operator ); down, it lies on the dash face. Its foot a little up the screen's face
		const top = f.center.clone().addScaledVector( f.up, f.h / 2 ).addScaledVector( f.normal, 0.012 );
		const a = top.clone().addScaledVector( f.right, - f.w * 0.46 ), b = top.clone().addScaledVector( f.right, f.w * 0.46 );
		const n = down ? f.normal.clone() : new Vector3( f.normal.x, 0, f.normal.z ).normalize(), up = down ? f.up.clone() : new Vector3( 0, 1, 0 ), right = new Vector3().crossVectors( up, n ).normalize();
		const w = Math.max( f.w * 1.04, MIN_W ), h = w * H / W, hBar = h * bar / H;
		const foot = f.center.clone().addScaledVector( f.up, f.h / 2 + ( down ? LIFT_LOW : LIFT ) ).addScaledVector( f.normal, 0.02 );
		const head = foot.clone().addScaledVector( up, down ? hBar : h ); // the canvas' top edge
		this.quad = { center: head.clone().addScaledVector( up, - h / 2 ), right, up, normal: n, w, h };
		const sub = ( y0, y1 ) => ( { center: head.clone().addScaledVector( up, - h * ( y0 + y1 ) / 2 / H ), right, up, normal: n, w, h: h * ( y1 - y0 ) / H } );
		const s = screen;
		this.dark = down ? 0.95 : 0.8; // the scrim: down, the list hides the screen it covers

		this.tex = new Texture( { label, width: s.canvas.width, height: s.canvas.height, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp' } );
		this.tex.getGPU();
		// off the overlay ( the Ranger ) it goes through the craft's own pass and lit cabin: stronger there
		const post = app.post, overlay = !! ( post && post.holo && post.holo.add && post.holo.camera ), k = overlay ? 1 : SCENE_GAIN;
		this.mat = holoMaterial( name, this.tex, { gain: 1.35 * k, deep: 0.6 } );
		this.listH = list;
		this.listQuad = sub( s.listY, s.listY + list );
		const barQuad = sub( s.barY, s.barY + bar ); // the beam rises to the bar's foot ( down, not on through the list below it )
		// in the craft's transparent pass the scrims draw first, then the light over them ( the order is explicit: they share an origin )
		this.barScrim = this._add( name + '_holo_scrim', new Mesh( scrimGeometry( barQuad, 0.008 ), scrimMaterial( { dark: this.dark } ) ), 1 );
		this.listScrim = this._add( name + '_holo_list_scrim', new Mesh( scrimGeometry( this.listQuad, 0.008 ), scrimMaterial( { dark: 0 } ) ), 1 );
		this.pane = this._add( name + '_holo', new Mesh( quadGeometry( this.quad ), this.mat ), 2 );
		this.beam = this._add( name + '_holo_beam', new Mesh( beamGeometry( a, b, barQuad, 0 ), beamMaterial( { gain: 2.5 * k } ) ), 2 );
		// the post's hologram overlay draws them at output resolution once the chart table has given it its camera ( the Asterline's );
		// without one ( the Ranger flown first ) they stay in the craft's transparent pass
		if ( overlay ) post.holo.add( [ this.pane, this.beam ] );

	}

	_add( name, mesh, order ) {

		mesh.castShadow = false;
		mesh.renderOrder = order;
		this.c.ship.addInterior( name, mesh );
		this.meshes.push( mesh );
		return mesh;

	}

	get open() { return this.want > 0; }

	// shown with its cockpit: the Ranger's update stops while it is inactive, so it is hidden here too ( setActive ), not only in frame
	setVisible( on ) {

		for ( const m of this.meshes ) m.material.visible = !! on;
		if ( ! on && this._item ) this._item.cut = null;

	}

	// where the open list lies over its screen ( the Ranger's opens down over it ), the screen's crisp redraw after the upscale
	// ( ScreenOverlay ) leaves those pixels to the scene, where the list's scrim and light are drawn over the screen
	_cut() {

		const items = this.app.post && this.app.post.screens && this.app.post.screens.items, meshes = this.c.meshes, key = this.key;
		if ( ! items || ! meshes || ! meshes[ key ] ) return;
		const it = this._item && this._item.mesh === meshes[ key ] ? this._item : ( this._item = items.find( ( i ) => i.mesh === meshes[ key ] ) );
		if ( ! it ) return;
		const s = this.screen, f = this.c.quads[ key ], q = this.listQuad, k = s.open, e = k * k * ( 3 - 2 * k );
		if ( e <= 0.001 || ! this.c.active || this.app.cockpit !== this.c ) { it.cut = null; return; }
		// the part of the list shown ( as the screen's list clips it ): down, from its top; up, from its foot. In the screen's u, v
		const v0 = this.down ? 0 : 1 - e, v1 = this.down ? e : 1;
		let u0 = 1, w0 = 1, u1 = 0, w1 = 0;
		for ( const v of [ v0, v1 ] ) for ( const u of [ 0, 1 ] ) {

			_v.copy( q.center ).addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h ).sub( f.center );
			const fu = _v.dot( f.right ) / f.w + 0.5, fv = 0.5 - _v.dot( f.up ) / f.h;
			u0 = Math.min( u0, fu ); u1 = Math.max( u1, fu ); w0 = Math.min( w0, fv ); w1 = Math.max( w1, fv );

		}
		u0 = Math.max( 0, u0 ); w0 = Math.max( 0, w0 ); u1 = Math.min( 1, u1 ); w1 = Math.min( 1, w1 );
		it.cut = u1 > u0 && w1 > w0 ? [ u0, w0, u1, w1 ] : null;

	}

	expand( on = ! this.open ) {

		this.want = on ? 1 : 0;
		this.offT = 0;
		if ( on ) this.screen.reveal();
		this.screen.dirty = true;

	}

	// ---- the pointer ( eye space rays, from the cockpit's hooks )

	// the bar ( or the open list ) under the pointer at css px x, y, nearer than tMax: { ...tag, u, v, t } or null
	pick( x, y, w, h, tMax ) {

		const c = this.c;
		_d.set( ( x / w * 2 - 1 ) * c.th * ( w / h ), ( 1 - y / h * 2 ) * c.th, - 1 ).normalize().applyQuaternion( c.headQuat );
		return this.pickRay( c.eye, _d, tMax );

	}

	pickRay( origin, dir, tMax ) {

		const q = this.quad;
		if ( ! this.ok || ! this.c.active ) return null;
		const dn = dir.dot( q.normal );
		if ( dn >= - 1e-4 ) return null;
		const t = _v.copy( q.center ).sub( origin ).dot( q.normal ) / dn;
		if ( t <= 0 || t >= tMax ) return null;
		_v.copy( origin ).addScaledVector( dir, t ).sub( q.center );
		const u = _v.dot( q.right ) / q.w + 0.5, v = 0.5 - _v.dot( q.up ) / q.h;
		const s = this.screen, cy = v * s.height;
		if ( u < 0 || u > 1 || v < 0 || v > 1 ) return null;
		// off the bar, only the part of the list drawn now ( as the screen's list clips it while it opens: down from its top, or up from
		// its foot ); folded, the bar alone
		const k = s.open, shown = this.listH * k * k * ( 3 - 2 * k ), y0 = this.down ? s.listY : s.listY + this.listH - shown;
		if ( ( cy < s.barY || cy > s.barY + s.bar ) && ( cy < y0 || cy > y0 + shown ) ) return null;
		return { ...this.tag, u, v, t, body: false, px: 1 };

	}

	// the pointer at u, v ( null: off it )
	hover( uv ) {

		this._uv = uv;
		const s = this.screen, k = uv ? s.at( uv[ 0 ] * s.width, uv[ 1 ] * s.height ) : null;
		this.hovered = !! uv;
		if ( uv ) this.offT = 0;
		if ( k !== s.hov ) { s.hov = k; s.dirty = true; }

	}

	// a point on the pane at its canvas' u, v ( eye space ): for the tests
	pointAt( u, v ) {

		const q = this.quad;
		return q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );

	}

	// true when the open list took it; folded, the wheel goes on to the page
	wheel( dy ) {

		if ( this.screen.open <= 0.5 ) return false;
		if ( this.screen.scrollBy( dy > 0 ? 1 : dy < 0 ? - 1 : 0 ) && this._uv ) this.hover( this._uv ); // the row now under the pointer lights
		return true;

	}

	// ---- per cockpit frame

	frame( dt ) {

		if ( ! this.ok ) return;
		const c = this.c, on = c.active && this.app.cockpit === c;
		this.setVisible( on );
		this._cut();
		if ( ! on || c.eye.distanceTo( this.quad.center ) > NEAR ) return;
		const s = this.screen;

		// on foot the walker moves the view under a still pointer ( or the centre dot E aims with ): is the pane still under either?
		if ( c.walking && this.hovered && ! c.xrRig && typeof window !== 'undefined' ) {

			const W = window.innerWidth, H = window.innerHeight, xy = this.app.input && this.app.input.locked ? null : this.app._hoverXY; // locked, the dot alone
			if ( ! this.pick( W / 2, H / 2, W, H, 1e9 ) && ! ( xy && this.pick( xy[ 0 ], xy[ 1 ], W, H, 1e9 ) ) ) this.hover( null );

		}

		// fold the list a while after the pointer leaves it
		if ( this.want && ! this.hovered ) { this.offT += dt; if ( this.offT > FOLD_AFTER ) this.expand( false ); }
		if ( s.open !== this.want ) { s.open = this.want ? Math.min( 1, s.open + dt / OPEN_T ) : Math.max( 0, s.open - dt / OPEN_T ); s.dirty = true; }

		this._sync();

		const g = adapt( this.app, dt );
		this.mat.set( 'gain', this.mat.baseGain * g );
		this.beam.material.set( 'gain', this.beam.material.baseGain * g );
		this.listScrim.material.set( 'dark', this.dark * s.open );

		this.up += dt;
		if ( s.dirty && this.up >= 1 / 30 && GPU.device ) {

			this.up = 0;
			s.draw();
			GPU.queue.copyExternalImageToTexture( { source: s.canvas }, { texture: this.tex.getGPU() }, [ s.canvas.width, s.canvas.height ] );
			generateMipmaps( this.tex );

		}

	}

	_sync() {}

}

// the list's scroll bar and its page buttons ( dim at their end ), in the list's own px: col the column's left, top the rows' top,
// rows shown, n in all, page the buttons' boxes, hov the control hovered
export function scrollColumn( ctx, { K, rr }, { col, top, rows, rowH, n, scroll, page, hov } ) {

	if ( n <= rows ) return;
	const sh = rows * rowH, bh = Math.max( 24, sh * rows / n ), by = top + ( sh - bh ) * scroll / ( n - rows ), sx = col - 12;
	ctx.fillStyle = K.rule; ctx.fillRect( sx, top + 4, 4, sh - 8 );
	ctx.fillStyle = K.accent; ctx.fillRect( sx - 1, by + 4, 6, bh - 8 );
	for ( const k in page ) {

		const [ x, y, w, h ] = page[ k ], end = k === 'up' ? scroll <= 0 : scroll >= n - rows, on = hov === k && ! end, dir = k === 'up' ? - 1 : 1;
		ctx.fillStyle = on ? K.boxHi : K.box; rr( ctx, x, y, w, h, 10 ); ctx.fill();
		ctx.strokeStyle = on ? K.ruleHi : K.rule; ctx.lineWidth = on ? 3 : 2; ctx.stroke();
		const cx = x + w / 2, cy = y + h / 2;
		ctx.fillStyle = end ? K.rule : on ? K.bright : K.accent;
		ctx.beginPath(); ctx.moveTo( cx - 18, cy - 8 * dir ); ctx.lineTo( cx, cy + 10 * dir ); ctx.lineTo( cx + 18, cy - 8 * dir ); ctx.closePath(); ctx.fill();

	}

}

// a quad mesh's geometry, uv ( 0, 0 ) at the top left as in the canvas, wound as the cockpit's screens are: its front ( the
// hologram's full light ) toward the pilot
export function quadGeometry( q ) {

	const P = ( sx, sy ) => q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ).toArray();
	const tl = P( - 1, 1 ), tr = P( 1, 1 ), br = P( 1, - 1 ), bl = P( - 1, - 1 );
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( [ ...tl, ...bl, ...br, ...tl, ...br, ...tr ] ), 3 ) );
	const N = []; for ( let i = 0; i < 6; i ++ ) N.push( q.normal.x, q.normal.y, q.normal.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( N ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ] ), 2 ) );
	g.userData.keepUV = true;
	return g;

}
