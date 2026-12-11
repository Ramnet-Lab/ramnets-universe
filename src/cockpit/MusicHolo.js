import { Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { holoMaterial, beamMaterial, scrimMaterial } from './holo/materials.js';
import { beamGeometry, scrimGeometry } from './holo/geometry.js';
import { adapt } from './holo/exposure.js';
import { K, SANS, rr, paneFrame } from './holo/style.js';
import { Screen, fit } from './screens/theme.js';
import { TRACKS } from '../audio/SpaceAudio.js';

// The music bar: a hologram rising from the top edge of the helm's flight screen ( the left wing pod, bottom left of the pilot's
// console ). A thin emitter line along that edge, light rising off it, and a translucent bar standing above: the track playing, its
// credit line, back, play / pause and next, and a progress line where the source gives one. The title ( or the list button ) opens
// the panel upward into the track list, every TRACKS entry in order. Everything it changes goes through the App's own paths for the
// Sound menu ( ui.setMusic / _onMusic, ui.setTrack / _onTrack ), so the two always agree; what it shows is read from the audio.
//
//   cockpit.music = new MusicHolo( app, cockpit )   once per cockpit ( App._ensureCockpit ); quad: cockpit.quads.flight
//   the cockpit calls it beside the main viewer: pick ( in _pick ), hover, click ( pointerUp ), wheel, the E prompt
//   ( interactTarget: hit.music ), Escape ( open, expand( false ) ) and frame( dt ) ( update )
//
// One canvas holds both parts: the list on top, the bar below. The mesh spans both; while folded the list's part paints clear and
// does not pick, so the window and the hull behind it stay the pointer's. The Asterline's wing pod has the window above it: the bar
// stands upright there and the list opens upward. The Ranger's dash has a ledge close over its flight screen: there the bar lies
// flush on the dash face just above the screen, and the list opens downward over the screen ( down: the bar on top of the canvas ).

export const MUSIC = 'music'; // the hit's name in a cockpit's picking
const W = 760, BAR = 128, ROW = 52, ROWS = 5, HEAD = 46, LIST = HEAD + ROWS * ROW + 14, H = LIST + BAR;
const LIFT = 0.075, LIFT_LOW = 0.012; // m up the flight screen's face from its top edge to the bar's foot: clear of its PASS TO MAIN
// VIEWER tab where there is one ( the Asterline ), else just over its bezel ( the Ranger's )
const MIN_W = 0.3; // m: the bar's least width ( the Ranger's dash screens are small )
const SCENE_GAIN = 7; // the hologram's strength drawn in the craft's pass rather than the overlay
const NEAR = 4.5; // m: the eye within this runs it
const FOLD_AFTER = 4; // s with the pointer off the open list before it folds
const OPEN_T = 0.22; // s to open or fold
const BACK_RESTARTS = 3; // s into a track, back restarts it rather than going to the one before

const KEYS = () => Object.keys( TRACKS );
const credit = ( t ) => t.credit || t.artist || ( t.kind === 'soundcloud' ? 'SoundCloud' : '' );
const clock = ( s ) => { s = Math.max( 0, Math.floor( s ) ); return Math.floor( s / 60 ) + ':' + String( s % 60 ).padStart( 2, '0' ); };

// the bar's controls, layout px from the bar's top
const BTN = { back: [ 16, 22, 74, 74 ], play: [ 98, 16, 86, 86 ], next: [ 192, 22, 74, 74 ], title: [ 280, 10, 384, 92 ], list: [ 672, 22, 72, 74 ] };
// the list's page buttons, in its right column ( layout px from the list's top ): a tap pages it where a wheel is not to hand
const COL = W - 84, RW = COL - 20; // the column's left, the rows' width
const PAGE = { up: [ COL, HEAD + 4, 72, ROWS * ROW / 2 - 8 ], down: [ COL, HEAD + ROWS * ROW / 2 + 4, 72, ROWS * ROW / 2 - 8 ] };
const inBox = ( b, x, y ) => x >= b[ 0 ] && x <= b[ 0 ] + b[ 2 ] && y >= b[ 1 ] && y <= b[ 1 ] + b[ 3 ];

// the canvas: paints from the audio's state ( state() ) and its own: open ( 0 .. 1 ), the scroll and the control hovered
class MusicScreen extends Screen {

	constructor( down = false ) {

		super( W, H );
		this.down = down;
		this.barY = down ? 0 : LIST; // the bar's and the list's tops on the canvas
		this.listY = down ? BAR : 0;
		this.btn = Object.fromEntries( Object.entries( BTN ).map( ( [ k, [ x, y, w, h ] ] ) => [ k, [ x, y + this.barY, w, h ] ] ) );
		this.page = Object.fromEntries( Object.entries( PAGE ).map( ( [ k, [ x, y, w, h ] ] ) => [ k, [ x, y + this.listY, w, h ] ] ) );
		this.open = 0;
		this.scroll = 0; // the first list row shown
		this.hov = null; // 'back' | 'play' | 'next' | 'title' | 'list' | 'up' | 'down' | 'row:i' | 'panel'
		this.s = { key: null, playing: false, wanted: false, time: null }; // playing: heard now; wanted: asked to play

	}

	// the control at layout px x, y ( null: none; 'panel' on the open panel off any control )
	at( x, y ) {

		if ( y >= this.barY && y <= this.barY + BAR ) { for ( const k in this.btn ) if ( inBox( this.btn[ k ], x, y ) ) return k; return 'panel'; }
		if ( this.open < 0.5 ) return null;
		for ( const k in this.page ) if ( inBox( this.page[ k ], x, y ) ) return k;
		y -= this.listY;
		const r = Math.floor( ( y - HEAD ) / ROW );
		if ( y >= HEAD && r >= 0 && r < ROWS && x >= 12 && x <= 12 + RW && this.scroll + r < KEYS().length ) return 'row:' + ( this.scroll + r );
		return 'panel';

	}

	scrollBy( n ) {

		const max = Math.max( 0, KEYS().length - ROWS ), s = Math.min( max, Math.max( 0, this.scroll + n ) );
		if ( s === this.scroll ) return false;
		this.scroll = s; this.dirty = true;
		return true;

	}

	// the playing track's row in view
	reveal() {

		const i = KEYS().indexOf( this.s.key );
		if ( i >= 0 && ( i < this.scroll || i >= this.scroll + ROWS ) ) this.scroll = Math.max( 0, Math.min( KEYS().length - ROWS, i - 1 ) );

	}

	paint( ctx ) {

		const s = this.s, t = TRACKS[ s.key ] || { label: 'No track', kind: 'file' };
		if ( this.open > 0.001 ) this._list( ctx, this.open );

		// the bar
		const y0 = this.barY, BTN = this.btn;
		ctx.fillStyle = K.field; rr( ctx, 2, y0 + 2, W - 4, BAR - 4, 12 ); ctx.fill();
		const btn = ( k, glyph ) => {

			const [ x, y, w, h ] = BTN[ k ], hov = this.hov === k;
			ctx.fillStyle = hov ? K.boxHi : k === 'play' ? K.tab : K.box;
			rr( ctx, x, y, w, h, 12 ); ctx.fill();
			ctx.strokeStyle = hov ? K.ruleHi : K.rule; ctx.lineWidth = hov ? 3 : 2; ctx.stroke();
			ctx.fillStyle = hov ? K.bright : K.accent;
			glyph( x + w / 2, y + h / 2 );

		};
		const tri = ( cx, cy, r, dir ) => { ctx.beginPath(); ctx.moveTo( cx - r * 0.6 * dir, cy - r ); ctx.lineTo( cx + r * 0.9 * dir, cy ); ctx.lineTo( cx - r * 0.6 * dir, cy + r ); ctx.closePath(); ctx.fill(); };
		btn( 'back', ( cx, cy ) => { ctx.fillRect( cx - 17, cy - 14, 5, 28 ); tri( cx + 2, cy, 14, - 1 ); } );
		btn( 'play', ( cx, cy ) => { if ( s.playing ) { ctx.fillRect( cx - 14, cy - 18, 10, 36 ); ctx.fillRect( cx + 4, cy - 18, 10, 36 ); } else tri( cx + 2, cy, 19, 1 ); } );
		btn( 'next', ( cx, cy ) => { ctx.fillRect( cx + 12, cy - 14, 5, 28 ); tri( cx - 2, cy, 14, 1 ); } );
		btn( 'list', ( cx, cy ) => {

			for ( let i = 0; i < 3; i ++ ) ctx.fillRect( cx - 16, cy - 13 + i * 11, 32, 5 );
			const up = ( this.open > 0.5 ) !== this.down ? 1 : - 1; // the chevron points the way the list goes
			ctx.beginPath(); ctx.moveTo( cx + 20, cy + 6 * up ); ctx.lineTo( cx + 27, cy - 3 * up ); ctx.lineTo( cx + 34, cy + 6 * up ); ctx.fill();

		} );

		// the title, its credit, and the time
		const [ tx, ty, tw ] = BTN.title, th = this.hov === 'title';
		if ( th ) { ctx.fillStyle = K.box; rr( ctx, tx, ty, tw, BTN.title[ 3 ], 10 ); ctx.fill(); }
		// what is heard, not what was asked: asked for but silent ( a browser waiting for a gesture, a track loading, none that plays )
		ctx.font = SANS( 19, 600 ); ctx.letterSpacing = '3px'; ctx.fillStyle = s.playing ? K.green : s.wanted ? K.amber : K.dim;
		ctx.fillText( s.playing ? 'NOW PLAYING' : s.wanted ? 'NOT PLAYING' : 'PAUSED', tx + 12, ty + 25 ); ctx.letterSpacing = '0px';
		ctx.font = SANS( 33, 600 ); ctx.fillStyle = th ? K.bright : K.text;
		ctx.fillText( fit( ctx, t.label, tw - 24 ), tx + 12, ty + 60 );
		const cr = credit( t ), tm = s.time ? clock( s.time.t ) + ' / ' + clock( s.time.d ) : '';
		ctx.font = SANS( 20, 500 ); ctx.fillStyle = K.dim;
		if ( tm ) { ctx.textAlign = 'right'; ctx.fillText( tm, tx + tw - 10, ty + 84 ); ctx.textAlign = 'left'; }
		if ( cr ) ctx.fillText( fit( ctx, cr, tw - 34 - ( tm ? ctx.measureText( tm ).width + 16 : 0 ) ), tx + 12, ty + 84 );

		// the progress line ( none where the source gives no time )
		const px = 16, pw = W - 32, py = y0 + BAR - 12;
		ctx.fillStyle = K.rule; ctx.fillRect( px, py, pw, 3 );
		if ( s.time ) { ctx.fillStyle = K.accent; ctx.fillRect( px, py - 1, pw * Math.min( 1, s.time.t / s.time.d ), 5 ); }
		ctx.save(); ctx.translate( 0, y0 ); paneFrame( ctx, W, BAR ); ctx.restore(); // the bar's own frame: the list's part stays clear while folded

	}

	// the list, opening away from the bar ( upward, or down ): k 0 .. 1
	_list( ctx, k ) {

		const e = k * k * ( 3 - 2 * k ), shown = LIST * e;
		ctx.save();
		ctx.translate( 0, this.listY );
		ctx.beginPath(); ctx.rect( 0, this.down ? 0 : LIST - shown, W, shown ); ctx.clip();
		ctx.globalAlpha = e;
		ctx.fillStyle = K.field; rr( ctx, 2, 2, W - 4, LIST - 6, 12 ); ctx.fill();
		ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2; rr( ctx, 2, 2, W - 4, LIST - 6, 12 ); ctx.stroke();
		const keys = KEYS();
		ctx.font = SANS( 19, 600 ); ctx.letterSpacing = '3px'; ctx.fillStyle = K.dim;
		ctx.fillText( 'TRACKS · ' + keys.length, 22, 32 ); ctx.letterSpacing = '0px';
		ctx.textAlign = 'right'; ctx.fillText( 'Esc to fold', W - 22, 32 ); ctx.textAlign = 'left';
		for ( let r = 0; r < ROWS; r ++ ) {

			const i = this.scroll + r, key = keys[ i ];
			if ( ! key ) break;
			const t = TRACKS[ key ], y = HEAD + r * ROW, cur = key === this.s.key, hov = this.hov === 'row:' + i;
			if ( cur || hov ) { ctx.fillStyle = hov ? K.boxHi : K.tabOn; rr( ctx, 12, y + 3, RW, ROW - 6, 9 ); ctx.fill(); }
			if ( hov ) { ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2; ctx.stroke(); }
			ctx.font = SANS( 20, 500 ); ctx.fillStyle = K.dim; ctx.fillText( String( i + 1 ).padStart( 2, '0' ), 26, y + 34 );
			if ( cur ) { // the playing mark: three level bars
				ctx.fillStyle = this.s.playing ? K.green : K.amber;
				for ( let b = 0; b < 3; b ++ ) { const bh = this.s.playing ? [ 16, 24, 12 ][ b ] : 8; ctx.fillRect( 64 + b * 8, y + 38 - bh, 5, bh ); }
			}
			ctx.font = SANS( 27, cur ? 700 : 500 ); ctx.fillStyle = cur || hov ? K.bright : K.text;
			ctx.fillText( fit( ctx, t.label, RW - 290 ), 100, y + 35 );
			const c = credit( t );
			if ( c ) { ctx.font = SANS( 19, 500 ); ctx.fillStyle = K.dim; ctx.textAlign = 'right'; ctx.fillText( fit( ctx, c, 170 ), RW - 4, y + 34 ); ctx.textAlign = 'left'; }

		}
		// the scroll bar, and the page buttons beside it ( dim at their end )
		const n = keys.length;
		if ( n > ROWS ) {

			const sh = ROWS * ROW, bh = sh * ROWS / n, by = HEAD + ( sh - bh ) * this.scroll / ( n - ROWS ), sx = COL - 12;
			ctx.fillStyle = K.rule; ctx.fillRect( sx, HEAD + 4, 4, sh - 8 );
			ctx.fillStyle = K.accent; ctx.fillRect( sx - 1, by + 4, 6, bh - 8 );
			for ( const k in PAGE ) {

				const [ x, y, w, h ] = PAGE[ k ], end = k === 'up' ? this.scroll <= 0 : this.scroll >= n - ROWS, hov = this.hov === k && ! end, dir = k === 'up' ? - 1 : 1;
				ctx.fillStyle = hov ? K.boxHi : K.box; rr( ctx, x, y, w, h, 10 ); ctx.fill();
				ctx.strokeStyle = hov ? K.ruleHi : K.rule; ctx.lineWidth = hov ? 3 : 2; ctx.stroke();
				const cx = x + w / 2, cy = y + h / 2;
				ctx.fillStyle = end ? K.rule : hov ? K.bright : K.accent;
				ctx.beginPath(); ctx.moveTo( cx - 18, cy - 8 * dir ); ctx.lineTo( cx, cy + 10 * dir ); ctx.lineTo( cx + 18, cy - 8 * dir ); ctx.closePath(); ctx.fill();

			}

		}
		ctx.restore();

	}

}

const _v = new Vector3(), _d = new Vector3();

export class MusicHolo {

	constructor( app, cockpit ) {

		this.app = app;
		this.c = cockpit;
		this.want = 0; // the list asked open
		this.offT = 0; // s the pointer has been off the open list
		this.hovered = false;
		this.up = 0; // s since the last upload
		this.meshes = [];

		const f = cockpit.quads.flight;
		const down = this.down = ! ( cockpit.viewer && cockpit.viewer.tabs ); // the Ranger's: no main viewer, a ledge overhead
		this.screen = new MusicScreen( down );
		this.ok = !! f;
		if ( ! f ) return;
		// the emitter: along the flight screen's top edge, a hair in front of its bezel. Upright, the bar stands over it square to the
		// eye in plan ( as a holo pane faces its operator ); down, it lies on the dash face. Its foot a little up the screen's face
		const top = f.center.clone().addScaledVector( f.up, f.h / 2 ).addScaledVector( f.normal, 0.012 );
		const a = top.clone().addScaledVector( f.right, - f.w * 0.46 ), b = top.clone().addScaledVector( f.right, f.w * 0.46 );
		const n = down ? f.normal.clone() : new Vector3( f.normal.x, 0, f.normal.z ).normalize(), up = down ? f.up.clone() : new Vector3( 0, 1, 0 ), right = new Vector3().crossVectors( up, n ).normalize();
		const w = Math.max( f.w * 1.04, MIN_W ), h = w * H / W, hBar = h * BAR / H;
		const foot = f.center.clone().addScaledVector( f.up, f.h / 2 + ( down ? LIFT_LOW : LIFT ) ).addScaledVector( f.normal, 0.02 );
		const head = foot.clone().addScaledVector( up, down ? hBar : h ); // the canvas' top edge
		const quad = this.quad = { center: head.clone().addScaledVector( up, - h / 2 ), right, up, normal: n, w, h };
		const sub = ( y0, y1 ) => ( { center: head.clone().addScaledVector( up, - h * ( y0 + y1 ) / 2 / H ), right, up, normal: n, w, h: h * ( y1 - y0 ) / H } );
		const s = this.screen;
		this.dark = down ? 0.95 : 0.8; // the scrim: down, the list hides the screen it covers

		this.tex = new Texture( { label: 'music holo', width: this.screen.canvas.width, height: this.screen.canvas.height, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'copySrc', 'render' ], mips: true, sampler: 'anisoClamp' } );
		this.tex.getGPU();
		// off the overlay ( the Ranger ) it goes through the craft's own pass and lit cabin: stronger there
		const post = app.post, overlay = !! ( post && post.holo && post.holo.add && post.holo.camera ), k = overlay ? 1 : SCENE_GAIN;
		this.mat = holoMaterial( 'music', this.tex, { gain: 1.35 * k, deep: 0.6 } );
		this.listQuad = sub( s.listY, s.listY + LIST );
		const barQuad = sub( s.barY, s.barY + BAR ); // the beam rises to the bar's foot ( down, not on through the list below it )
		// in the craft's transparent pass the scrims draw first, then the light over them ( the order is explicit: they share an origin )
		this.barScrim = this._add( 'music_holo_scrim', new Mesh( scrimGeometry( barQuad, 0.008 ), scrimMaterial( { dark: this.dark } ) ), 1 );
		this.listScrim = this._add( 'music_holo_list_scrim', new Mesh( scrimGeometry( this.listQuad, 0.008 ), scrimMaterial( { dark: 0 } ) ), 1 );
		this.pane = this._add( 'music_holo', new Mesh( quadGeometry( quad ), this.mat ), 2 );
		this.beam = this._add( 'music_holo_beam', new Mesh( beamGeometry( a, b, barQuad, 0 ), beamMaterial( { gain: 2.5 * k } ) ), 2 );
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

	// where the open list lies over the flight screen ( the Ranger's opens down over it ), the screen's crisp redraw after the upscale
	// ( ScreenOverlay ) leaves those pixels to the scene, where the list's scrim and light are drawn over the screen
	_cut() {

		const items = this.app.post && this.app.post.screens && this.app.post.screens.items, meshes = this.c.meshes;
		if ( ! items || ! meshes || ! meshes.flight ) return;
		const it = this._item && this._item.mesh === meshes.flight ? this._item : ( this._item = items.find( ( i ) => i.mesh === meshes.flight ) );
		if ( ! it ) return;
		const s = this.screen, f = this.c.quads.flight, q = this.listQuad, k = s.open, e = k * k * ( 3 - 2 * k );
		if ( e <= 0.001 || ! this.c.active || this.app.cockpit !== this.c ) { it.cut = null; return; }
		// the part of the list shown ( as _list clips it ): down, from its top; up, from its foot. In the flight screen's u, v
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

	// ---- the audio, through the Sound menu's own paths

	_state() {

		const a = this.app.audio;
		return { key: a ? a.trackKey : this.app.ui.track, playing: !! a && a.musicPlaying, wanted: !! a && a.musicWanted, time: a ? a.musicTime : null };

	}

	_setPlaying( on ) {

		const app = this.app;
		app.ui.setMusic( on );
		if ( app.audio ) app._onMusic( on );

	}

	_choose( key ) {

		const app = this.app;
		app.ui.setTrack( key );
		if ( app.audio ) app._onTrack( key );
		if ( ! this.screen.s.wanted ) this._setPlaying( true ); // a track picked is a track to hear

	}

	step( dir ) {

		const a = this.app.audio;
		if ( ! a ) return;
		const t = a.musicTime;
		if ( dir < 0 && t && t.t > BACK_RESTARTS ) { a.restartTrack(); return; }
		const k = a.trackKeyAt( dir );
		this.app.ui.setTrack( k );
		this.app._onTrack( k );

	}

	toggle() {

		// from what the bar showed, its icon: playing, a press pauses; silent, a press plays ( asked for but silent too: a press is the
		// gesture a browser waits for, or another try ). The press is also the gesture that starts the audio under it
		this._setPlaying( ! this.screen.s.playing );

	}

	expand( on = ! this.open ) {

		this.want = on ? 1 : 0;
		this.offT = 0;
		if ( on ) this.screen.reveal();
		this.screen.dirty = true;

	}

	// ---- the pointer ( eye space rays, from the cockpit's hooks )

	// the bar ( or the open list ) under the pointer at css px x, y, nearer than tMax: { name: MUSIC, u, v, t } or null
	pick( x, y, w, h, tMax ) {

		const c = this.c, q = this.quad;
		if ( ! this.ok || ! c.active ) return null;
		_d.set( ( x / w * 2 - 1 ) * c.th * ( w / h ), ( 1 - y / h * 2 ) * c.th, - 1 ).normalize().applyQuaternion( c.headQuat );
		const dn = _d.dot( q.normal );
		if ( dn >= - 1e-4 ) return null;
		const t = _v.copy( q.center ).sub( c.eye ).dot( q.normal ) / dn;
		if ( t <= 0 || t >= tMax ) return null;
		_v.copy( c.eye ).addScaledVector( _d, t ).sub( q.center );
		const u = _v.dot( q.right ) / q.w + 0.5, v = 0.5 - _v.dot( q.up ) / q.h;
		const s = this.screen, cy = v * H;
		if ( u < 0 || u > 1 || v < 0 || v > 1 || ( s.open <= 0.5 && ( cy < s.barY || cy > s.barY + BAR ) ) ) return null; // folded: the bar alone
		return { name: MUSIC, music: true, u, v, t, body: false, px: 1 };

	}

	// the pointer at u, v ( null: off it )
	hover( uv ) {

		const s = this.screen, k = uv ? s.at( uv[ 0 ] * W, uv[ 1 ] * H ) : null;
		this.hovered = !! uv;
		if ( uv ) this.offT = 0;
		if ( k !== s.hov ) { s.hov = k; s.dirty = true; }

	}

	click( u, v ) {

		const k = this.screen.at( u * W, v * H );
		this.hover( [ u, v ] );
		if ( k === 'play' ) this.toggle();
		else if ( k === 'back' ) this.step( - 1 );
		else if ( k === 'next' ) this.step( 1 );
		else if ( k === 'title' || k === 'list' ) this.expand();
		else if ( k === 'up' || k === 'down' ) this.screen.scrollBy( ( k === 'up' ? - 1 : 1 ) * ( ROWS - 1 ) );
		else if ( k && k.startsWith( 'row:' ) ) this._choose( KEYS()[ + k.slice( 4 ) ] );
		this.screen.dirty = true;
		return k;

	}

	// a control's middle as the canvas' u, v ( 'play', 'row:3' ... ), and a point on the bar ( eye space ): for the tests
	uvOf( k ) {

		const s = this.screen, b = k.startsWith( 'row:' ) ? [ 12, s.listY + HEAD + ( + k.slice( 4 ) - s.scroll ) * ROW, RW, ROW ] : s.btn[ k ] || s.page[ k ];
		return [ ( b[ 0 ] + b[ 2 ] / 2 ) / W, ( b[ 1 ] + b[ 3 ] / 2 ) / H ];

	}

	pointAt( u, v ) {

		const q = this.quad;
		return q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );

	}

	// true when the open list took it; folded, the wheel goes on to the page
	wheel( dy ) {

		if ( this.screen.open <= 0.5 ) return false;
		this.screen.scrollBy( dy > 0 ? 1 : dy < 0 ? - 1 : 0 );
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

		// fold the list a while after the pointer leaves it
		if ( this.want && ! this.hovered ) { this.offT += dt; if ( this.offT > FOLD_AFTER ) this.expand( false ); }
		if ( s.open !== this.want ) { s.open = this.want ? Math.min( 1, s.open + dt / OPEN_T ) : Math.max( 0, s.open - dt / OPEN_T ); s.dirty = true; }

		const st = this._state(), o = s.s;
		const sec = ( x ) => x ? Math.floor( x.t ) : - 1;
		if ( st.key !== o.key || st.playing !== o.playing || st.wanted !== o.wanted || sec( st.time ) !== sec( o.time ) || !! st.time !== !! o.time ) { s.s = st; s.dirty = true; }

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

}

// a quad mesh's geometry, uv ( 0, 0 ) at the top left as in the canvas, wound as the cockpit's screens are: its front ( the
// hologram's full light ) toward the pilot
function quadGeometry( q ) {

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
