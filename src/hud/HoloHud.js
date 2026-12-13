// The holographic science HUD: a projection over the system, drawn in a 2D canvas over the 3D view each frame, plus two DOM
// pieces: a small popup for the planet under the pointer and the holo card of the selected planet.
//
//   const holo = new HoloHud( { root, onSelect, onClose, onNav, onFly, onAuto } );  onAuto( name, warp ): a nav computer button
//   holo.setNav( state )        // those buttons' state ( engaged, the autopilot's line ); clickAt / aimAt: the centre dot on foot
//   holo.frame( f );            // every frame ( f below ), cheap: one canvas, a handful of strokes
//   holo.open( info );          // the card for the selection ( see _cardHtml for the info shape ), holo.close() hides it
//   holo.ringAt( x, y )         // body index of the ring under a CSS pixel, -1: none ( hover and click use it: no GPU readback )
//
// f = { show, camera, width, height, lens: [ x, y ], bodies, rings: [ { index, x, y, r } ] ( the lensed images, TagPass ),
//       tagged: Set of indices the planet labels already ring, selected, hover, target ( the course's body, -1: none ),
//       avoid: [ [ x0, y0, x1, y1 ] ] ( no lines there ), dt, touch, glass: the cockpit ( its glassQuad ) or null }
//
// In the cockpit the card is projected on the windshield glass, a combiner HUD: a fixed patch of the pane starboard of the centre
// pane ( paneRect below; a narrow phone view, which does not see that pane, keeps the front pane's patch, Cockpit.glassQuad )
// carries the card's DOM, mapped with a CSS matrix3d every frame, so it stays crisp, keeps its links clickable ( the browser hit
// tests the transformed box ) and moves with the glass when the head turns. The layer is clipped to the cabin's windows
// ( f.clip: one CSS px loop per window, Cockpit.windowPolygon ) and the card's own patch.
//
// Orbits are drawn in world space from the same circle World places the planets on ( radius orbitRadius, plane tilted by
// orbitTilt ), projected with the camera ( the off-axis lens shift included ) on the CPU: nothing goes to the GPU, so the
// render-origin rule does not apply and the numbers stay f64. The rings come from the lensed tag positions, so they sit on
// the planet's real image; the orbit lines are unlensed. The part of an orbit behind the hole's shadow or behind a planet or
// moon is left out, and the part behind the hole's bright disk is drawn faint ( see _project ).
import './holo.css';
import { Vector3, Quaternion, Euler } from '../engine/index.js';
import { cockpitWindows, COCKPIT_EYE } from '../ship/ShipGeometry.js';
import { cockpitView, DEG } from '../cockpit/layout.js';

const N = 128; // points per orbit
const COS = new Float64Array( N ), SIN = new Float64Array( N );
for ( let i = 0; i < N; i ++ ) { COS[ i ] = Math.cos( i / N * Math.PI * 2 ); SIN[ i ] = Math.sin( i / N * Math.PI * 2 ); }
const TAIL = 24; // orbit points behind a planet that glow brighter, in 4 steps
const SHADOW_B = 5.4; // M: a bit over the shadow's critical impact parameter ( 3 sqrt 3 for a = 0 )
// M: behind the hole, out to this impact parameter, an orbit is behind the lensed image of the disk's far side ( it wraps the
// shadow ), and where a sight line crosses the disk's plane between DISK_IN and DISK_B it passes through the disk itself: both
// are drawn at DIM of the line's strength. The disk's light fades out from 0.55 to 1 of its 22 M outer radius ( disk.wgsl.js )
const DISK_IN = 2, DISK_B = 15, DIM = 0.25;
const BODY_PAD = 1.1, BODY_PX = 3; // a body's disc hides the orbit behind it out to this share of its radius; a disc under 3 px is skipped
const NEAR = - 0.02;
// orbit points this close to the camera ( M ) are left out, and up to FAR_D they are drawn fainter: an orbit passing by the eye
// would otherwise sweep long lines across the whole view
const NEAR_D = 6, FAR_D = 16;
// An orbit that encloses the camera wraps the view: seen from inside, a wide ring flattens to a near-horizontal band across the
// whole screen. The base pass fades such an orbit by how far inside it the camera sits ( d / R, d the camera's distance from the
// orbit's centre: full at ENC_FULL and over, gone at ENC_ZERO ), and fades every segment out by its distance from the camera
// ( full to SEG_NEAR * d, gone at SEG_FAR * d, d at least FAR_D ), so the part of a ring far behind the system goes before it
// can join into a band. The weight is quantised to the alphas in LEVELS ( one set of paths each ); under LEVEL_MIN nothing draws.
// The selected, hovered and course target orbits are drawn in full.
const ENC_FULL = 0.8, ENC_ZERO = 0.35, SEG_NEAR = 1.5, SEG_FAR = 3;
// An orbit seen nearly edge-on ( the camera close to its plane ) flattens to a line too, from inside or outside it: its points
// sit at an elevation of about h / D over the camera's horizon ( h the camera's height over the orbit's plane, D a point's
// distance in that plane ), so the ring's vertical spread is h ( 1 / D near - 1 / D far ) radians ( D near the sideways
// distance from inside, the nearest point from outside, at least NEAR_D ). The base pass fades the orbit by that spread ( full
// at EDGE_FULL and over, gone at EDGE_ZERO ) when the ring is wide in the view: always from inside, from outside by its
// angular width 2 asin( R / rho ) ( no fade under EDGE_W0, the full fade from EDGE_W1 ), so a far system seen edge-on keeps
// its short lines
const EDGE_ZERO = 0.09, EDGE_FULL = 0.18, EDGE_W0 = 0.5, EDGE_W1 = 1;
const LEVELS = [ 1, 0.6, 0.3 ], LEVEL_MIN = 0.15;
const smooth = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const R_MIN = 8, R_MAX = 60;
const C = ( a ) => `rgba(120,232,255,${ a })`;
const HALO = ( a ) => `rgba(0,12,18,${ a })`;
const esc = ( s ) => String( s ?? '' ).replace( /[&<>"']/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } )[ c ] );
const safeHref = ( h ) => typeof h === 'string' && ( /^https?:\/\//i.test( h ) || /^#[\w-]*$/.test( h ) ) ? h : null;
const safeColor = ( c ) => typeof c === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test( c.trim() ) ? c.trim() : null;

// the CSS matrix3d that maps a w x h box ( origin top left ) onto the quad q = [ x0, y0 .. x3, y3 ] ( tl, tr, br, bl ): the
// square-to-quad homography, scaled to the box
// ------------------------------------------------------------------ the card's pane in the cockpit
// PANE_CARD: ShipGeometry.cockpitWindows index 1, the pane starboard of the front ( centre ) pane; the card keeps PANE_MARGIN m
// inside its edges and is at most PANE_CARD_W m wide
const PANE_CARD = 1, PANE_MARGIN = 0.1, PANE_CARD_W = 2.4;
const _v = new Vector3(), _d = new Vector3(), _q = new Quaternion(), _e = new Euler( 0, 0, 0, 'YXZ' );
let _paneKey = '', _paneRect = null;

// cabin points ( cockpitWindows' frame ) to CSS px for the cockpit ck's head pose and eye at this fov, or ( ck null ) from the seat
// looking ahead at the seat's fov, into out; null when one is behind the eye
export function projectCabin( pts, ck, w, h, fov, out = [] ) {

	if ( ! ck ) fov = cockpitView( w / h ).fov;
	const f = ( h / 2 ) / Math.tan( fov * DEG / 2 );
	if ( ck ) _q.copy( ck.headQuat ).invert(); else _q.setFromEuler( _e.set( cockpitView( w / h ).pitch, 0, 0 ) ).invert();
	const eye = ck ? ck.eye : COCKPIT_EYE;
	out.length = 0;
	for ( const p of pts ) {

		_v.copy( p ).sub( eye ).applyQuaternion( _q );
		if ( _v.z > - 0.05 ) return null;
		out.push( w / 2 + _v.x / - _v.z * f, h / 2 - _v.y / - _v.z * f );

	}

	return out;

}

// the card's patch on the pane: the largest rect of aspect r ( height / width ) that keeps PANE_MARGIN inside the pane's edges,
// at most PANE_CARD_W wide, centred where the pane's middle is seen from the seat ( a w x h view, the seat's fov: a zoom does not
// move it ), as four cabin points ( top left, top right, bottom right, bottom left as seen from the seat ). Cached per r and view
export function paneRect( r, w, h, index = PANE_CARD ) {

	const key = index + ':' + r.toFixed( 3 ) + ':' + w + 'x' + h;
	if ( _paneKey === key ) return _paneRect;
	const win = cockpitWindows().find( ( x ) => x.index === index );
	if ( ! win ) return null;
	const [ a, b, , d ] = win.pts; // a, b along the sill ( inboard, outboard ), d above a
	const U = b.clone().sub( a ).normalize(), N = win.normal.clone().normalize();
	const V = new Vector3().crossVectors( N, U );
	if ( V.dot( d.clone().sub( a ) ) < 0 ) V.negate(); // up the pane
	// the pane's middle as seen from the seat: the sight line through its projected corners' mean, met with the pane's plane
	const c0 = new Vector3();
	for ( const p of win.pts ) c0.add( p );
	c0.multiplyScalar( 0.25 );
	const seen = projectCabin( win.pts, null, w, h, 0 ), view = cockpitView( w / h );
	if ( seen ) {

		const th = Math.tan( view.fov * DEG / 2 ), sx = ( seen[ 0 ] + seen[ 2 ] + seen[ 4 ] + seen[ 6 ] ) / 4, sy = ( seen[ 1 ] + seen[ 3 ] + seen[ 5 ] + seen[ 7 ] ) / 4;
		_d.set( ( sx / w * 2 - 1 ) * th * w / h, ( 1 - sy / h * 2 ) * th, - 1 ).applyQuaternion( _q.setFromEuler( _e.set( view.pitch, 0, 0 ) ) );
		const t = _v.copy( c0 ).sub( COCKPIT_EYE ).dot( N ) / _d.dot( N );
		if ( t > 0 ) c0.copy( _d ).multiplyScalar( t ).add( COCKPIT_EYE );

	}

	const loop = win.pts.map( ( p ) => [ p.clone().sub( c0 ).dot( U ), p.clone().sub( c0 ).dot( V ) ] );
	let area = 0;
	for ( let i = 0; i < 4; i ++ ) { const p = loop[ i ], q = loop[ ( i + 1 ) % 4 ]; area += p[ 0 ] * q[ 1 ] - q[ 0 ] * p[ 1 ]; }
	// every edge's inward distance at least PANE_MARGIN ( the loop is convex, either winding )
	const inside = ( x, y ) => loop.every( ( p, i ) => {

		const q = loop[ ( i + 1 ) % 4 ], ex = q[ 0 ] - p[ 0 ], ey = q[ 1 ] - p[ 1 ];
		return Math.sign( area ) * ( ex * ( y - p[ 1 ] ) - ey * ( x - p[ 0 ] ) ) / Math.hypot( ex, ey ) >= PANE_MARGIN;

	} );
	let lo = 0, hi = PANE_CARD_W / 2;
	for ( let i = 0; i < 24; i ++ ) {

		const hw = ( lo + hi ) / 2, hh = hw * r;
		if ( inside( - hw, - hh ) && inside( hw, - hh ) && inside( hw, hh ) && inside( - hw, hh ) ) lo = hw; else hi = hw;

	}

	const P = ( u, v ) => c0.clone().addScaledVector( U, u ).addScaledVector( V, v );
	_paneKey = key;
	_paneRect = [ P( - lo, lo * r ), P( lo, lo * r ), P( lo, - lo * r ), P( - lo, - lo * r ) ];
	return _paneRect;

}

function quadMatrix( w, h, q ) {

	const [ x0, y0, x1, y1, x2, y2, x3, y3 ] = q;
	const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
	const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
	const g = ( dx3 * dy2 - dx2 * dy3 ) / den, k = ( dx1 * dy3 - dx3 * dy1 ) / den;
	const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
	const m = [ a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1 ];
	return 'matrix3d(' + m.map( ( v ) => +v.toFixed( 7 ) ).join( ',' ) + ')';

}

export class HoloHud {

	constructor( { root, onSelect = () => {}, onClose = () => {}, onNav = () => {}, onFly = null, onAuto = null, onJump = null } = {} ) {

		this.cb = { onSelect, onClose, onNav, onFly, onAuto, onJump };
		this._navKey = '';
		this.on = true;
		this.visible = false;
		this.info = null; // the open card
		this.reduced = typeof matchMedia === 'function' && matchMedia( '(prefers-reduced-motion: reduce)' ).matches;
		const el = this.el = document.createElement( 'div' );
		el.className = 'holo';
		el.hidden = true;
		el.innerHTML = '<canvas class="holo-cv" aria-hidden="true"></canvas><div class="holo-pop" hidden></div><aside class="holo-card" hidden aria-live="polite"></aside>';
		root.insertBefore( el, root.firstChild );
		this.cv = el.querySelector( 'canvas' );
		this.ctx = this.cv.getContext( '2d' );
		this.pop = el.querySelector( '.holo-pop' );
		this.card = el.querySelector( '.holo-card' );
		this._popKey = '';
		this._popXY = [ NaN, NaN ];
		this._popIndex = - 1;
		this._cw = 0; this._ch = 0; this._dpr = 0;
		this._pts = []; // per body: Float64Array of N world points, reused
		this._scr = new Float64Array( N * 3 ); // view x, y, z ( z > 0: not drawn )
		this._bin = new Uint8Array( N ); // 0 near ( left out ), 1 middle, 2 far
		this._nTr = [ 0, 0, 0 ]; // segments the last _trace drew into its mid, far and dim paths
		this._wt = new Float32Array( N ).fill( 1 ); // the base pass's fade weight of each projected point ( see ENC_FULL )
		this._occ = new Uint8Array( N ); // 0 hidden ( behind the shadow or a body ), 1 behind the disk ( faint ), 2 clear
		this._occl = []; this._occR = 0; // the bodies' discs as seen from the camera this frame ( see _occluders ), and the largest radius
		this._cardRect = null;
		this._glass = false;
		this._quad = [];
		this._clipKey = '';
		this.ms = 0; // CPU time of the last frame() ( ms )
		this._t = 0;
		this.card.addEventListener( 'click', ( e ) => this._cardClick( e ) );
		this.pop.addEventListener( 'click', () => { if ( this._popIndex >= 0 ) this.cb.onSelect( this._popIndex, 'popup' ); } );
		window.addEventListener( 'resize', () => { this._cardRect = null; } );

	}

	setOn( on ) {

		this.on = !! on;
		if ( ! this.on ) this._hide();

	}

	_hide() {

		if ( ! this.visible ) return;
		this.visible = false;
		this.el.hidden = true;
		this.hoverPopup( null );

	}

	// ------------------------------------------------------------------ the card

	open( info ) {

		this.info = info;
		this.navState = null;
		this.card.innerHTML = this._cardHtml( info );
		this.card.hidden = false;
		this.card.classList.remove( 'in' );
		void this.card.offsetWidth; // restart the open animation
		this.card.classList.add( 'in' );
		this.card.classList.toggle( 'classified', !! info.classified );
		this._cardRect = null;
		this._navKey = '';
		this._aim = null;

	}

	close() {

		this.info = null;
		this.navState = null;
		this.card.hidden = true;
		this.card.innerHTML = '';

	}

	_cardClick( e ) {

		const a = e.target.closest( 'a, button' );
		if ( ! a ) return;
		if ( a.dataset.act ) { e.preventDefault(); this.cardAction( a.dataset.act ); return; }
		const href = a.getAttribute( 'href' );
		if ( href && href[ 0 ] === '#' ) { e.preventDefault(); this.cb.onNav( href ); }

	}

	cardAction( act, name = this.info?.name ) {

		if ( act === 'close' ) { this.cb.onClose(); return; }
		if ( ! this.info ) return;
		if ( act === 'auto' || act === 'warp' ) this.cb.onAuto?.( name, act === 'warp' );
		if ( act === 'jump' ) this.cb.onJump?.( name );
		if ( act === 'fly' ) this.cb.onFly?.( name );

	}

	cardLinks( info ) {

		const links = [];
		for ( const l of info.links || [] ) {

			const href = safeHref( l && l.href );
			if ( href ) links.push( { href, label: l.label || ( href[ 0 ] === '#' ? 'More' : 'Open' ) } );

		}
		return links;

	}

	// info = { name, kicker, sub, color, status, classified, desc, stack: [ ], branches: [ ], links: [ { label, href } ],
	//          science: { r, v, clock } | null, fly: bool, nav: { warp: bool } | null ( the nav computer's buttons; warp: the Warp one too ),
	//          a wormhole's card also: title ( the heading; name stays the selection's name ), dest: [ { label, value, unit } ] ( the
	//          system on the other side ), jump: bool ( a Jump now button ) }
	_cardHtml( i ) {

		const acc = safeColor( i.color );
		const bars = ( n, w ) => `<div class="hc-bars" aria-label="Redacted">${ Array.from( { length: n }, ( _, k ) => `<i style="width:${ w[ k % w.length ] }%"></i>` ).join( '' ) }</div>`;
		const sci = i.science ? `<dl class="hc-sci">
<div><dt>Orbit</dt><dd>${ i.science.r.toFixed( 1 ) }<small>M</small></dd></div>
<div><dt>Speed</dt><dd>${ i.science.v.toFixed( 2 ) }<small>c</small></dd></div>
<div><dt>Clock</dt><dd>${ i.science.clock.toFixed( 3 ) }</dd></div></dl>` : '';
		const dest = i.dest && i.dest.length ? `<dl class="hc-sci hc-dest">${ i.dest.map( ( d ) => `<div><dt>${ esc( d.label ) }</dt><dd>${ esc( d.value ) }${ d.unit ? `<small>${ esc( d.unit ) }</small>` : '' }</dd></div>` ).join( '' ) }</dl>` : '';
		let body;
		if ( i.classified ) {

			body = `<div class="hc-stamp">Classified</div>${ bars( 3, [ 96, 88, 62 ] ) }<div class="hc-chips">${ bars( 1, [ 48 ] ) }</div>`;

		} else {

			const chips = ( i.stack || [] ).slice( 0, 8 ).map( ( s ) => `<span>${ esc( s ) }</span>` ).join( '' );
			const br = ( i.branches || [] ).slice( 0, 6 );
			const more = Math.max( ( i.branches || [] ).length, Number.isFinite( i.branchCount ) ? i.branchCount : 0 ) - br.length; // the graph keeps 7 names a repo; branchCount is the true count
			body = `${ i.desc ? `<p class="hc-d">${ esc( i.desc ) }</p>` : '<p class="hc-d hc-none">No description.</p>' }
${ chips ? `<div class="hc-chips">${ chips }</div>` : '' }
${ br.length ? `<div class="hc-br"><span class="hc-lbl">Branches</span>${ br.map( ( b ) => `<span>${ esc( b ) }</span>` ).join( '' ) }${ more > 0 ? `<span class="hc-more">+${ more }</span>` : '' }</div>` : '' }`;

		}

		const links = this.cardLinks( i ).map( ( l ) => {

			const h = l.href;
			return h[ 0 ] === '#' ? `<a href="${ esc( h ) }" data-nav>${ esc( l.label || 'More' ) }</a>` : `<a href="${ esc( h ) }" target="_blank" rel="noopener">${ esc( l.label || 'Open' ) }${ /[→↗›»]\s*$/.test( l.label || '' ) ? '' : '<span aria-hidden="true"> ↗</span>' }</a>`;

		} ).join( '' );
		const fly = ( i.fly ? '<button type="button" data-act="fly">Fly to</button>' : '' ) + ( i.jump ? '<button type="button" data-act="jump">Jump now</button>' : '' );
		const nav = i.nav ? `<div class="hc-acts"><button type="button" class="hc-auto" data-act="auto"><span>Add to nav computer &amp; autopilot</span></button>${ i.nav.warp ? '<button type="button" class="hc-warp" data-act="warp"><span>Warp</span></button>' : '' }<div class="hc-nst" hidden></div></div>` : '';
		return `<span class="hc-c tl"></span><span class="hc-c tr"></span><span class="hc-c bl"></span><span class="hc-c br"></span><div class="hc-scan"></div>
<header><span class="hc-k">${ esc( i.kicker || 'Planet' ) }${ i.status ? ` <b class="hc-st">${ esc( i.status ) }</b>` : '' }</span><button type="button" class="hc-x" data-act="close" aria-label="Close">×</button></header>
<h3${ acc ? ` style="--acc:${ acc }"` : '' }>${ acc ? '<i class="hc-sw"></i>' : '' }${ esc( i.title || i.name ) }</h3>
${ i.sub ? `<div class="hc-sub">${ esc( i.sub ) }</div>` : '' }
${ body }
${ sci }${ dest }
${ nav }
${ links || fly ? `<div class="hc-links">${ links }${ fly }</div>` : '' }`;

	}

	// the nav buttons' state: s = { on: 'auto' | 'warp' | null ( the autopilot flies a transfer to this card's planet, warped or
	// not ), text: the autopilot's line, hint: a line under the buttons ( e.g. why it cannot engage ) }. Cheap: only a change
	// touches the DOM
	setNav( s ) {

		const key = s ? `${ s.on }|${ s.text || '' }|${ s.hint || '' }` : '';
		if ( key === this._navKey || this.card.hidden ) return;
		this._navKey = key;
		this.navState = s;
		const auto = this.card.querySelector( '.hc-auto' ), warp = this.card.querySelector( '.hc-warp' ), st = this.card.querySelector( '.hc-nst' );
		if ( ! auto ) return;
		const on = s && s.on;
		auto.classList.toggle( 'on', on === 'auto' );
		auto.firstChild.textContent = on === 'auto' ? 'Autopilot engaged · cancel' : 'Add to nav computer & autopilot';
		if ( warp ) { warp.classList.toggle( 'on', on === 'warp' ); warp.firstChild.textContent = on === 'warp' ? 'Warp engaged · cancel' : 'Warp'; }
		const line = s ? ( on ? s.text : s.hint ) || '' : '';
		st.hidden = ! line;
		st.textContent = line;

	}

	// a click at a CSS px point on the card's buttons or links ( the centre dot on foot, under pointer lock: the browser sends the
	// click to the canvas ). True when it hit one
	clickAt( x, y ) {

		const a = this._hitAt( x, y );
		if ( ! a ) return false;
		a.click();
		return true;

	}

	// the button or link under the centre dot glows ( on foot ); null: none
	aimAt( x, y ) {

		const a = x == null ? null : this._hitAt( x, y );
		if ( a === this._aim ) return;
		if ( this._aim ) this._aim.classList.remove( 'aim' );
		this._aim = a;
		if ( a ) a.classList.add( 'aim' );

	}

	_hitAt( x, y ) {

		if ( this.card.hidden || ! this.visible || typeof document.elementFromPoint !== 'function' ) return null;
		const el = document.elementFromPoint( x, y );
		const a = el && this.card.contains( el ) ? el.closest( 'a, button' ) : null;
		return a;

	}

	// ------------------------------------------------------------------ the popup

	// p = { index, name, sub, x, y, r, hint } | null
	hoverPopup( p, touch ) {

		if ( ! p ) {

			if ( ! this.pop.hidden ) { this.pop.hidden = true; this._popKey = ''; this._popIndex = - 1; }
			return;

		}

		const key = p.name + '|' + p.sub + '|' + ( touch ? 1 : 0 );
		if ( key !== this._popKey ) {

			this._popKey = key;
			this.pop.innerHTML = `<b>${ esc( p.name ) }</b><span>${ esc( p.sub ) }</span><em>${ touch ? 'Tap to open' : 'Click to open' }</em>`;
			this.pop.classList.toggle( 'touch', !! touch );

		}

		this._popIndex = p.index;
		this._popFree = !! p.free; // shown off the glass ( a cockpit screen's marker ): the cockpit's clip lets it through
		this.pop.hidden = false;
		const W = window.innerWidth;
		let x = p.x + p.r + 14, y = p.y - p.r - 12;
		const w = this.pop.offsetWidth || 160, h = this.pop.offsetHeight || 54;
		if ( x + w > W - 10 ) x = p.x - p.r - 14 - w;
		x = Math.max( 8, x ); y = Math.max( 8, Math.min( window.innerHeight - h - 8, y - h / 2 ) );
		if ( ! ( Math.abs( x - this._popXY[ 0 ] ) < 0.5 && Math.abs( y - this._popXY[ 1 ] ) < 0.5 ) ) {

			this._popXY[ 0 ] = x; this._popXY[ 1 ] = y;
			this.pop.style.transform = `translate(${ x.toFixed( 1 ) }px,${ y.toFixed( 1 ) }px)`;

		}

	}

	// ------------------------------------------------------------------ hit test

	// the ring under ( x, y ), the nearest centre wins; a few px of slack around tiny rings
	ringAt( x, y ) {

		let best = - 1, bd = Infinity;
		for ( const g of this._rings || [] ) {

			const rr = Math.max( 14, Math.min( R_MAX, g.r ) + 6 );
			const d = Math.hypot( x - g.x, y - g.y );
			if ( d <= rr && d < bd ) { bd = d; best = g.index; }

		}

		return best;

	}

	// ------------------------------------------------------------------ per frame

	frame( f ) {

		const t0 = performance.now();
		this._rings = f.show && this.on ? f.rings : null;
		if ( ! f.show || ! this.on ) { this._hide(); this.ms = performance.now() - t0; return; }
		if ( ! this.visible ) { this.visible = true; this.el.hidden = false; }
		this._glassFrame( f );
		this._t += this.reduced ? 0 : Math.min( f.dt || 0, 0.1 );
		const W = f.width, H = f.height, dpr = Math.min( window.devicePixelRatio || 1, 2 );
		const pw = Math.round( W * dpr ), ph = Math.round( H * dpr );
		if ( pw !== this._cw || ph !== this._ch ) { this.cv.width = this._cw = pw; this.cv.height = this._ch = ph; this._cardRect = null; }
		const ctx = this.ctx;
		ctx.setTransform( 1, 0, 0, 1, 0, 0 );
		ctx.clearRect( 0, 0, pw, ph );
		ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';

		// lines only inside the cockpit's windshield, none over its screens or the interface panels
		const avoid = f.avoid || [];
		const clip = f.clip;
		ctx.save();
		if ( clip ) {

			// the union of the window loops ( nonzero: every loop of a convex pane winds the same way once projected )
			ctx.beginPath();
			for ( const p of clip ) {

				ctx.moveTo( p[ 0 ], p[ 1 ] );
				for ( let k = 2; k < p.length; k += 2 ) ctx.lineTo( p[ k ], p[ k + 1 ] );
				ctx.closePath();

			}

			ctx.clip();

		}

		const onGlass = this._glass && ! this.card.hidden && this.card.style.visibility !== 'hidden' ? this._quad : null;
		if ( avoid.length || onGlass ) {

			ctx.beginPath();
			ctx.rect( 0, 0, W, H );
			for ( const r of avoid ) ctx.rect( r[ 0 ], r[ 1 ], r[ 2 ] - r[ 0 ], r[ 3 ] - r[ 1 ] );
			// the card on the glass: no lines through it
			if ( onGlass ) { ctx.moveTo( onGlass[ 0 ], onGlass[ 1 ] ); for ( let k = 2; k < 8; k += 2 ) ctx.lineTo( onGlass[ k ], onGlass[ k + 1 ] ); ctx.closePath(); }
			ctx.clip( 'evenodd' );

		}

		this._orbits( ctx, f );
		this._ringsDraw( ctx, f );
		this._leader( ctx, f );
		ctx.restore();
		this.ms = performance.now() - t0;

	}

	// the cockpit: the layer clipped to the windshield, the card on its patch of glass; elsewhere the flat card
	_glassFrame( f ) {

		const glass = !! ( f.glass && f.clip );
		if ( glass !== this._glass ) {

			this._glass = glass;
			this.el.classList.toggle( 'glass', glass );
			if ( ! glass ) { this.el.style.clipPath = ''; this._clipKey = ''; this.card.style.transform = ''; this.card.style.visibility = ''; this.card.style.width = ''; }
			this._cardRect = null;

		}

		if ( ! glass ) return;
		let q = null;
		if ( ! this.card.hidden ) {

			// The card's place: the window pane just starboard of the centre pane ( Cockpit.paneRect ), centred on it and sized to fit it,
			// so the centre pane stays clear. Laid on that pane's plane, it is seen in perspective and moves with the glass when the head
			// turns or the pilot walks. When that pane is off the view from the seat ( a narrow phone view ), the card falls back to the
			// right of the forward band, laid on the front pane's plane by glassQuad.
			const W = f.width, H = f.height, phone = W < 768, fov = f.camera.fov;
			const cw = phone ? Math.min( 300, W - 24 ) : this.pane === false ? Math.min( 344, W / 2 - 60 ) : 390; // wide on the pane: a shorter card fits the pane's height larger
			if ( this.card.style.width !== cw + 'px' ) this.card.style.width = cw + 'px';
			const ch = this.card.offsetHeight || 300;
			const rect = f.glass.noPane ? null : paneRect( ch / cw, W, H ); // noPane: a cockpit without the Asterline's panes ( the Ranger's )
			const seen = rect && projectCabin( rect, null, W, H, fov, this._seat || ( this._seat = [] ) );
			const fits = seen && Math.min( seen[ 0 ], seen[ 6 ] ) > 4 && Math.max( seen[ 2 ], seen[ 4 ] ) < W - 4 && Math.min( seen[ 1 ], seen[ 3 ] ) > 4 && Math.max( seen[ 5 ], seen[ 7 ] ) < H - 4;
			this.pane = !! fits;
			if ( fits ) q = projectCabin( rect, f.glass, W, H, fov, this._quad );
			else {

				const band = f.glass.glassBand ? f.glass.glassBand( W, H, fov ) : [ 0, 0, W, H * 0.46 ];
				const bh = band[ 3 ] - band[ 1 ], foot = band[ 3 ] - 0.04 * bh, top = Math.max( phone ? 136 : 56, band[ 1 ] + 0.03 * bh );
				const k = Math.min( 1, Math.max( 0.6, ( foot - top ) / ch ) ), pw = cw * k, ph = ch * k;
				const x = phone ? W - pw - 12 : Math.min( W - pw - 24, W / 2 + Math.max( 24, W * 0.03 ) );
				q = f.glass.glassQuad( x, Math.max( top, foot - ph ), pw, ph, W, H, fov, this._quad );

			}

			if ( ! q ) { this.card.style.visibility = 'hidden'; this._cardRect = [ 0, 0, 0, 0 ]; } else {

				this.card.style.visibility = '';
				this.card.style.transform = quadMatrix( cw, ch, q );
				this._cardRect = [ Math.min( q[ 0 ], q[ 6 ] ), Math.min( q[ 1 ], q[ 3 ] ), Math.max( q[ 2 ], q[ 4 ] ), Math.max( q[ 5 ], q[ 7 ] ) ];

			}

		}

		// the layer shows through the windows, plus the card's own patch ( a combiner plate: it may reach past the band's frame )
		let key = 'path(\'';
		const loop = ( p ) => { key += 'M' + p[ 0 ].toFixed( 0 ) + ' ' + p[ 1 ].toFixed( 0 ); for ( let k = 2; k < p.length; k += 2 ) key += 'L' + p[ k ].toFixed( 0 ) + ' ' + p[ k + 1 ].toFixed( 0 ); key += 'Z'; };
		for ( const p of f.clip ) loop( p );
		if ( q ) loop( q );
		if ( this._popFree && ! this.pop.hidden ) {

			const [ x, y ] = this._popXY, w = this.pop.offsetWidth, h = this.pop.offsetHeight;
			if ( Number.isFinite( x ) ) loop( [ x, y, x + w, y, x + w, y + h, x, y + h ] );

		}
		key += '\')';
		if ( key !== this._clipKey ) { this._clipKey = key; this.el.style.clipPath = key; }

	}

	// projection of the frame: view matrix elements, focal length ( CSS px per unit tangent ), optical centre
	_proj( f ) {

		const cam = f.camera;
		cam.updateMatrixWorld();
		cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		const L = f.lens || [ 0, 0 ];
		return { m: cam.matrixWorldInverse.elements, fy: ( f.height / 2 ) / Math.tan( cam.fov * Math.PI / 360 ), cx: f.width / 2 * ( 1 + L[ 0 ] ), cy: f.height / 2 * ( 1 - L[ 1 ] ), cam: cam.position, center: f.center || null };

	}

	// the edge-on fade of an orbit of radius R about the origin ( see EDGE_ZERO ), the camera c at distance d from the origin
	_edge( b, c, d, R ) {

		const st = Math.sin( b.params.orbitTilt || 0 ), ct = Math.cos( b.params.orbitTilt || 0 );
		const h = Math.abs( c.y * ct + c.z * st ); // the orbit's plane has the normal ( 0, ct, st ) ( _orbitPts )
		const rho = Math.sqrt( Math.max( 0, d * d - h * h ) );
		const inside = rho < R;
		const wide = inside ? 1 : smooth( EDGE_W0, EDGE_W1, 2 * Math.asin( R / rho ) );
		if ( wide <= 0 ) return 1;
		const near = Math.max( NEAR_D, inside ? Math.sqrt( R * R - rho * rho ) : rho - R );
		const spread = h * ( 1 / near - 1 / ( rho + R ) );
		return 1 - wide * ( 1 - smooth( EDGE_ZERO, EDGE_FULL, spread ) );

	}

	// the world points of a body's orbit into pts ( reused )
	_orbitPts( b, i, parent ) {

		const pts = this._pts[ i ] || ( this._pts[ i ] = new Float64Array( N * 3 ) );
		const r = b.params.orbitRadius;
		if ( parent ) {

			const p = parent.position;
			for ( let k = 0; k < N; k ++ ) { pts[ k * 3 ] = p.x + r * COS[ k ]; pts[ k * 3 + 1 ] = p.y + 0.25 * r * SIN[ k ]; pts[ k * 3 + 2 ] = p.z - r * SIN[ k ]; }

		} else {

			const st = Math.sin( b.params.orbitTilt || 0 ), ct = Math.cos( b.params.orbitTilt || 0 );
			for ( let k = 0; k < N; k ++ ) { const zp = - r * SIN[ k ]; pts[ k * 3 ] = r * COS[ k ]; pts[ k * 3 + 1 ] = - st * zp; pts[ k * 3 + 2 ] = ct * zp; }

		}

		return pts;

	}

	// the discs of the bodies ( planets, forks, moons ) as seen from the camera: an orbit point farther than a body and inside its
	// disc is hidden. The wormholes are lensing portals, not bodies, and stay see-through. Kept in view tangent space ( x / -z,
	// y / -z ) sorted by x, so a point looks only at the discs around its own x: [ tx, ty, tr, distance ] ...
	_occluders( P, bodies ) {

		const o = this._occl, m = P.m, c = P.cam, list = this._occList || ( this._occList = [] );
		list.length = 0;
		this._occR = 0;
		for ( const b of bodies ) {

			if ( ! b || ! b.position || ! ( b.radius > 0 ) || ( b.kind !== 'planet' && b.kind !== 'fork' && b.kind !== 'moon' ) ) continue;
			const { x, y, z } = b.position;
			const vz = m[ 2 ] * x + m[ 6 ] * y + m[ 10 ] * z + m[ 14 ];
			const r = b.radius * BODY_PAD, d = Math.hypot( x - c.x, y - c.y, z - c.z );
			if ( vz > - r || r / - vz * P.fy < BODY_PX ) continue;
			const tr = r / Math.sqrt( vz * vz - r * r );
			list.push( [ ( m[ 0 ] * x + m[ 4 ] * y + m[ 8 ] * z + m[ 12 ] ) / - vz, ( m[ 1 ] * x + m[ 5 ] * y + m[ 9 ] * z + m[ 13 ] ) / - vz, tr, d ] );
			if ( tr > this._occR ) this._occR = tr;

		}

		list.sort( ( p, q ) => p[ 0 ] - q[ 0 ] );
		o.length = 0;
		for ( const e of list ) o.push( e[ 0 ], e[ 1 ], e[ 2 ], e[ 3 ] );

	}

	// is the view point ( vx, vy, vz ) at distance dl behind one of the bodies' discs
	_behindBody( vx, vy, vz, dl ) {

		const o = this._occl, n = o.length >> 2;
		if ( ! n || vz >= 0 ) return false;
		const px = vx / - vz, py = vy / - vz, R = this._occR;
		let lo = 0, hi = n; // the first disc with tx >= px - R
		while ( lo < hi ) { const mi = ( lo + hi ) >> 1; if ( o[ mi * 4 ] < px - R ) lo = mi + 1; else hi = mi; }
		for ( let j = lo * 4; j < o.length && o[ j ] <= px + R; j += 4 ) {

			const ex = px - o[ j ], ey = py - o[ j + 1 ];
			if ( dl > o[ j + 3 ] && ex * ex + ey * ey < o[ j + 2 ] * o[ j + 2 ] ) return true;

		}

		return false;

	}

	// project a point set into this._scr: view x, y, z kept for the near-plane clip; this._occ says what lies in front of each point
	// wO: the orbit's fade weight ( 0 .. 1 ), or null for no fading ( the point weights stay 1 ); segD: the distance the segment
	// fade scales with
	_project( P, pts, wO = null, segD = 0 ) {

		const m = P.m, s = this._scr, c = P.cam, occ = this._occ, wt = this._wt;
		const cl = Math.hypot( c.x, c.y, c.z );
		// a star system ( f.center, World.center ): the star's own disc hides what is behind it, nothing is dimmed by a disk
		const star = P.center && P.center.kind === 'star';
		const shadowB = star ? P.center.radius * 1.02 : SHADOW_B, diskB = star ? 0 : DISK_B;
		for ( let k = 0; k < N; k ++ ) {

			const x = pts[ k * 3 ], y = pts[ k * 3 + 1 ], z = pts[ k * 3 + 2 ];
			const vx = m[ 0 ] * x + m[ 4 ] * y + m[ 8 ] * z + m[ 12 ];
			const vy = m[ 1 ] * x + m[ 5 ] * y + m[ 9 ] * z + m[ 13 ];
			const vz = m[ 2 ] * x + m[ 6 ] * y + m[ 10 ] * z + m[ 14 ];
			const dx = x - c.x, dy = y - c.y, dz = z - c.z, dl = Math.sqrt( dx * dx + dy * dy + dz * dz );
			let v = 2;
			// behind the hole ( farther along the line of sight to it ): b is the impact parameter of the sight line, the shadow
			// hides inside SHADOW_B and the lensed far side of the disk dims out to DISK_B
			const cs = - ( dx * c.x + dy * c.y + dz * c.z ) / ( dl * cl );
			if ( cs > 0 && dl * cs > cl ) {

				const b = cl * Math.sqrt( Math.max( 0, 1 - cs * cs ) ) / cs;
				v = b < shadowB ? 0 : b < diskB ? 1 : 2;

			}

			// the sight line through the disk's plane ( y = 0 ) on its way to the point
			if ( v === 2 && ! star && ( c.y > 0 ) !== ( y > 0 ) ) {

				const u = c.y / ( c.y - y ), rx = c.x + dx * u, rz = c.z + dz * u, r2 = rx * rx + rz * rz;
				if ( r2 > DISK_IN * DISK_IN && r2 < DISK_B * DISK_B ) v = 1;

			}

			if ( v && this._behindBody( vx, vy, vz, dl ) ) v = 0;
			s[ k * 3 ] = vx; s[ k * 3 + 1 ] = vy; s[ k * 3 + 2 ] = v ? vz : 1; // a positive z never draws
			occ[ k ] = v;
			this._bin[ k ] = dl < NEAR_D ? 0 : dl < FAR_D ? 1 : 2;
			wt[ k ] = wO === null ? 1 : wO * ( 1 - smooth( SEG_NEAR * segD, SEG_FAR * segD, dl ) );

		}

	}

	// segments k0 .. k1 ( indices mod N, k1 >= k0 ) of the projected orbit into paths, clipped at the near plane, in one pass: a
	// segment behind the disk goes to dim, a clear one to mid or far by the distance bin of its nearer end ( 1 middle, 2 far ). A
	// null path drops its segments; the counts drawn into each come back in this._nTr [ mid, far, dim ]. With lv ( one
	// { mid, far, dim, n: [ 3 counts ] } per LEVELS entry ) each segment goes to the set of its fade weight instead, and the counts
	// add up in each set's n
	_trace( mid, P, k0, k1, far = mid, dim = mid, lv = null ) {

		const s = this._scr, bn = this._bin, oc = this._occ, cnt = this._nTr, wt = this._wt;
		cnt[ 0 ] = cnt[ 1 ] = cnt[ 2 ] = 0;
		let last = null, lastB = - 1; // the path the previous segment went to, and the point it ended on ( the pen )
		for ( let j = k0; j < k1; j ++ ) {

			const a = ( ( j % N ) + N ) % N, b = ( a + 1 ) % N;
			const sb = Math.min( bn[ a ], bn[ b ] );
			const t = sb === 0 ? - 1 : Math.min( oc[ a ], oc[ b ] ) === 1 ? 2 : sb - 1;
			let set = null;
			if ( lv && t >= 0 ) {

				const w = Math.min( wt[ a ], wt[ b ] );
				if ( w >= LEVEL_MIN ) { let l = 0; while ( l < LEVELS.length - 1 && w < ( LEVELS[ l ] + LEVELS[ l + 1 ] ) / 2 ) l ++; set = lv[ l ]; }

			}

			const ctx = lv ? ( set ? ( t === 0 ? set.mid : t === 1 ? set.far : set.dim ) : null ) : t === 0 ? mid : t === 1 ? far : t === 2 ? dim : null;
			if ( ! ctx ) { last = null; continue; }
			let ax = s[ a * 3 ], ay = s[ a * 3 + 1 ], az = s[ a * 3 + 2 ];
			let bx = s[ b * 3 ], by = s[ b * 3 + 1 ], bz = s[ b * 3 + 2 ];
			if ( az > 0.5 || bz > 0.5 || ( az >= NEAR && bz >= NEAR ) ) { last = null; continue; }
			let cut = false, pen = last === ctx && lastB === a;
			if ( az >= NEAR ) { const u = ( NEAR - bz ) / ( az - bz ); ax = bx + ( ax - bx ) * u; ay = by + ( ay - by ) * u; az = NEAR; pen = false; } else if ( bz >= NEAR ) { const u = ( NEAR - az ) / ( bz - az ); bx = ax + ( bx - ax ) * u; by = ay + ( by - ay ) * u; bz = NEAR; cut = true; }
			if ( ! pen ) ctx.moveTo( P.cx + ax / - az * P.fy, P.cy - ay / - az * P.fy );
			ctx.lineTo( P.cx + bx / - bz * P.fy, P.cy - by / - bz * P.fy );
			last = cut ? null : ctx; lastB = b;
			cnt[ t ] ++;
			if ( set ) set.n[ t ] ++;

		}

		return cnt;

	}

	_orbits( ctx, f ) {

		const P = this._proj( f );
		const bodies = f.bodies;
		this._occluders( P, bodies );
		// the planets' and forks' orbits, and the wormholes' rings past them ( the opening's fixed wormhole has none )
		const planet = ( b ) => b && ( b.kind === 'planet' || b.kind === 'fork' || ( b.kind === 'wormhole' && ! b.fixed ) ) && b.params && b.params.orbitRadius > 0;
		const sel = f.selected, hov = f.hover;
		const flick = this.reduced ? 1 : 0.93 + 0.07 * Math.sin( this._t * 9.1 ) * Math.sin( this._t * 2.3 );
		// the phase index of each planet on its orbit ( for the glowing tail behind it )
		const phase = ( b ) => {

			const st = Math.sin( b.params.orbitTilt || 0 ), ct = Math.cos( b.params.orbitTilt || 0 );
			const p = b.position, zp = - p.y * st + p.z * ct;
			const th = Math.atan2( - zp, p.x );
			return Math.round( ( th < 0 ? th + Math.PI * 2 : th ) / ( Math.PI * 2 ) * N );

		};

		// every orbit but the highlighted ones, far and near parts apart ( a dark halo under each, so it reads over the disk ), and the
		// tails behind the planets in 4 steps from bright to the base line; the parts behind the disk in their own fainter paths.
		// Each orbit projected once, traced into these paths. Kept faint: the orbits are a guide, the planets and the hole lead
		// one set of paths per fade level ( LEVELS ): the orbit lines ( far, mid, behind the disk ) and the tail steps
		const base = LEVELS.map( () => ( { mid: new Path2D(), far: new Path2D(), dim: new Path2D(), n: [ 0, 0, 0 ] } ) );
		const tails = LEVELS.map( () => ( { steps: [ 0, 1, 2, 3 ].map( () => ( { mid: new Path2D(), dim: new Path2D(), n: [ 0, 0, 0 ] } ) ) } ) );
		// per tail step, its paths of each level as _trace takes them ( the far part of a tail goes to its mid path )
		const tailLv = [ 0, 1, 2, 3 ].map( ( step ) => tails.map( ( t ) => { const p = t.steps[ step ]; return { mid: p.mid, far: p.mid, dim: p.dim, n: p.n }; } ) );
		const n = TAIL / 4;
		const c = P.cam, tgt = f.target ?? - 1;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			if ( ! planet( b ) ) continue;
			// the planets orbit the system's centre, the world origin
			const d = Math.hypot( c.x, c.y, c.z ), R = b.params.orbitRadius;
			const worm = b.kind === 'wormhole';
			// a wormhole's ring: subtler than a planet's orbit ( half the weight ), no tail
			const wO = i === tgt ? null : ( R > d ? smooth( ENC_ZERO, ENC_FULL, d / R ) : 1 ) * this._edge( b, c, d, R ) * ( worm ? 0.5 : 1 );
			if ( wO !== null && wO < LEVEL_MIN ) continue;
			this._project( P, this._orbitPts( b, i ), wO, Math.max( d, FAR_D ) );
			if ( i !== sel && i !== hov ) this._trace( null, P, 0, N, null, null, base );
			if ( i === sel || worm ) continue;
			const k = phase( b );
			for ( let step = 0; step < 4; step ++ ) this._trace( null, P, k - ( step + 1 ) * n, k - step * n, null, null, tailLv[ step ] );

		}

		for ( let l = 0; l < LEVELS.length; l ++ ) {

			const L = LEVELS[ l ], B = base[ l ];
			for ( const [ path, k, cnt ] of [ [ B.far, 1, B.n[ 1 ] ], [ B.mid, 0.45, B.n[ 0 ] ] ] ) {

				if ( ! cnt ) continue;
				ctx.strokeStyle = HALO( 0.12 * k * L ); ctx.lineWidth = 2.5; ctx.stroke( path );
				ctx.strokeStyle = C( 0.075 * k * L * flick ); ctx.lineWidth = 0.8; ctx.stroke( path );

			}

			// behind the disk: a bare faint line, no halo
			if ( B.n[ 2 ] ) { ctx.strokeStyle = C( 0.075 * DIM * L * flick ); ctx.lineWidth = 0.8; ctx.stroke( B.dim ); }
			ctx.lineWidth = 0.9;
			for ( let step = 0; step < 4; step ++ ) {

				const p = tails[ l ].steps[ step ];
				if ( p.n[ 0 ] + p.n[ 1 ] ) { ctx.strokeStyle = C( ( 0.28 - step * 0.055 ) * L * flick ); ctx.stroke( p.mid ); }
				if ( p.n[ 2 ] ) { ctx.strokeStyle = C( 0.28 * DIM * L * flick ); ctx.stroke( p.dim ); }

			}

		}

		// the hovered and the selected orbit, with a soft glow ( the selected one brighter, so the pick reads ), its part behind the
		// disk a faint bare line; the selected planet's moons too
		for ( const [ i, a ] of [ [ hov, 0.3 ], [ sel, 0.55 ] ] ) {

			const b = bodies[ i ];
			if ( i < 0 || ! planet( b ) ) continue;
			this._project( P, this._orbitPts( b, i ) );
			const line = new Path2D(), behind = new Path2D();
			const nb = this._trace( line, P, 0, N, line, behind )[ 2 ];
			ctx.strokeStyle = HALO( 0.3 ); ctx.lineWidth = 3.5; ctx.stroke( line );
			ctx.strokeStyle = C( a * 0.16 * flick ); ctx.lineWidth = 3.5; ctx.stroke( line );
			ctx.strokeStyle = C( a * flick ); ctx.lineWidth = 1.1; ctx.stroke( line );
			if ( nb ) { ctx.strokeStyle = C( a * DIM * flick ); ctx.stroke( behind ); }

		}

		if ( sel >= 0 && planet( bodies[ sel ] ) ) {

			ctx.beginPath();
			for ( let i = 0; i < bodies.length; i ++ ) {

				const b = bodies[ i ];
				if ( b.kind !== 'moon' || b.parent !== sel || ! b.params || ! ( b.params.orbitRadius > 0 ) ) continue;
				this._project( P, this._orbitPts( b, i, bodies[ sel ] ) );
				this._trace( ctx, P, 0, N );

			}

			ctx.setLineDash( [ 3, 4 ] );
			ctx.strokeStyle = C( 0.3 * flick ); ctx.lineWidth = 0.9; ctx.stroke();
			ctx.setLineDash( [] );

		}

	}

	_ringsDraw( ctx, f ) {

		const rings = f.rings || [];
		const tagged = f.tagged;
		const t = this._t;
		ctx.beginPath();
		for ( const g of rings ) {

			if ( g.index === f.selected || g.index === f.hover || ( tagged && tagged.has( g.index ) ) ) continue;
			const r = Math.min( R_MAX, Math.max( R_MIN, g.r ) );
			// three arcs with gaps that turn slowly
			const a0 = t * 0.35 + g.index * 1.7;
			for ( let k = 0; k < 3; k ++ ) { const a = a0 + k * Math.PI * 2 / 3; ctx.moveTo( g.x + r * Math.cos( a ), g.y + r * Math.sin( a ) ); ctx.arc( g.x, g.y, r, a, a + Math.PI * 2 / 3 - 0.45 ); }

		}

		ctx.strokeStyle = HALO( 0.35 ); ctx.lineWidth = 3; ctx.stroke();
		ctx.strokeStyle = C( 0.55 ); ctx.lineWidth = 1; ctx.stroke();

		for ( const g of rings ) {

			const isSel = g.index === f.selected, isHov = g.index === f.hover;
			if ( ! isSel && ! isHov ) continue;
			const r = Math.min( R_MAX, Math.max( R_MIN, g.r ) ) + ( isSel ? 4 : 2 );
			ctx.beginPath();
			ctx.arc( g.x, g.y, r, 0, Math.PI * 2 );
			// angled corner brackets around the ring, turning slowly when selected
			const q = r + 9, L = Math.max( 7, r * 0.35 ), rot = isSel ? t * 0.25 : 0;
			const cs = Math.cos( rot ), sn = Math.sin( rot );
			const P = ( x, y ) => [ g.x + x * cs - y * sn, g.y + x * sn + y * cs ];
			for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

				const a = P( sx * q, sy * ( q - L ) ), b = P( sx * q, sy * q ), c = P( sx * ( q - L ), sy * q );
				ctx.moveTo( a[ 0 ], a[ 1 ] ); ctx.lineTo( b[ 0 ], b[ 1 ] ); ctx.lineTo( c[ 0 ], c[ 1 ] );

			}

			ctx.strokeStyle = HALO( 0.45 ); ctx.lineWidth = 3.5; ctx.stroke();
			ctx.strokeStyle = C( isSel ? 0.95 : 0.8 ); ctx.lineWidth = isSel ? 1.4 : 1.1; ctx.stroke();
			if ( isSel ) {

				// a faint pulse ring
				const u = this.reduced ? 0.5 : ( t * 0.6 ) % 1;
				ctx.beginPath();
				ctx.arc( g.x, g.y, r + 6 + u * 22, 0, Math.PI * 2 );
				ctx.strokeStyle = C( 0.35 * ( 1 - u ) ); ctx.lineWidth = 1; ctx.stroke();

			}

		}

	}

	// a leader from the selected ring to the card
	_leader( ctx, f ) {

		if ( ! this.info || this.card.hidden ) return;
		const g = ( f.rings || [] ).find( ( x ) => x.index === f.selected );
		if ( ! g ) return;
		// ( on the glass the rect is the projected patch's bounds, set by _glassFrame )
		if ( ! this._cardRect ) { if ( this._glass ) return; const r = this.card.getBoundingClientRect(); this._cardRect = [ r.left, r.top, r.right, r.bottom ]; }
		const [ x0, y0, x1, y1 ] = this._cardRect;
		if ( x1 <= x0 ) return;
		const r = Math.min( R_MAX, Math.max( R_MIN, g.r ) ) + 8;
		// the card's nearest side: left or right edge at its upper third, or its top edge ( phone: the card is below )
		let ex, ey, side;
		const q = this._glass ? this._quad : null;
		if ( q && q.length === 8 ) {

			// on the glass: the projected card's left or right edge a third of the way down ( tl -> bl, tr -> br ), or, with the
			// planet under or over the card ( a phone ), its bottom or top edge above the planet
			const lx = ( q[ 0 ] + q[ 6 ] ) / 2, rx = ( q[ 2 ] + q[ 4 ] ) / 2;
			if ( g.x < lx || g.x > rx ) {

				const left = g.x < lx, t = Math.min( 1 / 3, 40 / Math.max( 1, Math.hypot( q[ 6 ] - q[ 0 ], q[ 7 ] - q[ 1 ] ) ) );
				const a = left ? 0 : 2, b = left ? 6 : 4;
				ex = q[ a ] + ( q[ b ] - q[ a ] ) * t; ey = q[ a + 1 ] + ( q[ b + 1 ] - q[ a + 1 ] ) * t; side = 'x';

			} else {

				const below = g.y > ( q[ 5 ] + q[ 7 ] ) / 2, a = below ? 6 : 0, b = below ? 4 : 2;
				const t = Math.min( 0.9, Math.max( 0.1, ( g.x - q[ a ] ) / ( q[ b ] - q[ a ] || 1 ) ) );
				ex = q[ a ] + ( q[ b ] - q[ a ] ) * t; ey = q[ a + 1 ] + ( q[ b + 1 ] - q[ a + 1 ] ) * t; side = below ? 'yb' : 'y';

			}

		} else if ( g.x < x0 ) { ex = x0; ey = y0 + Math.min( 40, ( y1 - y0 ) / 3 ); side = 'x'; } else if ( g.x > x1 ) { ex = x1; ey = y0 + Math.min( 40, ( y1 - y0 ) / 3 ); side = 'x'; } else if ( g.y < y0 ) { ex = Math.min( x1 - 20, Math.max( x0 + 20, g.x ) ); ey = y0; side = 'y'; } else return;
		const dx = ex - g.x, dy = ey - g.y, d = Math.hypot( dx, dy );
		if ( d < r + 10 ) return;
		const sx = g.x + dx / d * r, sy = g.y + dy / d * r;
		ctx.beginPath();
		ctx.moveTo( sx, sy );
		if ( side === 'x' ) { const mx = ex - Math.sign( dx ) * 22; ctx.lineTo( mx, ey ); } else ctx.lineTo( ex, side === 'yb' ? ey + 22 : ey - 22 );
		ctx.lineTo( ex, ey );
		ctx.strokeStyle = HALO( 0.4 ); ctx.lineWidth = 3; ctx.stroke();
		ctx.strokeStyle = C( 0.75 ); ctx.lineWidth = 1; ctx.stroke();
		ctx.beginPath(); ctx.arc( sx, sy, 2, 0, Math.PI * 2 ); ctx.fillStyle = C( 0.9 ); ctx.fill();

	}

}
