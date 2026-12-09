// The holographic science HUD: a projection over the system, drawn in a 2D canvas over the 3D view each frame, plus two DOM
// pieces: a small popup for the planet under the pointer and the holo card of the selected planet.
//
//   const holo = new HoloHud( { root, onSelect, onClose, onNav, onFly } );
//   holo.frame( f );            // every frame ( f below ), cheap: one canvas, a handful of strokes
//   holo.open( info );          // the card for the selection ( see _cardHtml for the info shape ), holo.close() hides it
//   holo.ringAt( x, y )         // body index of the ring under a CSS pixel, -1: none ( hover and click use it: no GPU readback )
//
// f = { show, camera, width, height, lens: [ x, y ], bodies, rings: [ { index, x, y, r } ] ( the lensed images, TagPass ),
//       tagged: Set of indices the planet labels already ring, selected, hover, avoid: [ [ x0, y0, x1, y1 ] ] ( no lines there ),
//       dt, touch, glass: the cockpit ( its glassQuad ) or null }
//
// In the cockpit the card is projected on the windshield glass, a combiner HUD: a fixed patch of the glass ( Cockpit.glassQuad )
// carries the card's DOM, mapped with a CSS matrix3d every frame, so it stays crisp, keeps its links clickable ( the browser hit
// tests the transformed box ) and moves with the glass when the head turns. The layer is clipped to the cabin's windows
// ( f.clip: one CSS px loop per window, Cockpit.windowPolygon ) and the card's own patch.
//
// Orbits are drawn in world space from the same circle World places the planets on ( radius orbitRadius, plane tilted by
// orbitTilt ), projected with the camera ( the off-axis lens shift included ) on the CPU: nothing goes to the GPU, so the
// render-origin rule does not apply and the numbers stay f64. The rings come from the lensed tag positions, so they sit on
// the planet's real image; the orbit lines are unlensed, and the part of an orbit behind the hole's shadow is left out.
import './holo.css';

const N = 128; // points per orbit
const COS = new Float64Array( N ), SIN = new Float64Array( N );
for ( let i = 0; i < N; i ++ ) { COS[ i ] = Math.cos( i / N * Math.PI * 2 ); SIN[ i ] = Math.sin( i / N * Math.PI * 2 ); }
const TAIL = 24; // orbit points behind a planet that glow brighter, in 4 steps
const SHADOW_B = 5.4; // M: a bit over the shadow's critical impact parameter ( 3 sqrt 3 for a = 0 )
const NEAR = - 0.02;
// orbit points this close to the camera ( M ) are left out, and up to FAR_D they are drawn fainter: an orbit passing by the eye
// would otherwise sweep long lines across the whole view
const NEAR_D = 6, FAR_D = 16;
const R_MIN = 8, R_MAX = 60;
const C = ( a ) => `rgba(120,232,255,${ a })`;
const HALO = ( a ) => `rgba(0,12,18,${ a })`;
const esc = ( s ) => String( s ?? '' ).replace( /[&<>"']/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } )[ c ] );
const safeHref = ( h ) => typeof h === 'string' && ( /^https?:\/\//i.test( h ) || /^#[\w-]*$/.test( h ) ) ? h : null;
const safeColor = ( c ) => typeof c === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test( c.trim() ) ? c.trim() : null;

// the CSS matrix3d that maps a w x h box ( origin top left ) onto the quad q = [ x0, y0 .. x3, y3 ] ( tl, tr, br, bl ): the
// square-to-quad homography, scaled to the box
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

	constructor( { root, onSelect = () => {}, onClose = () => {}, onNav = () => {}, onFly = null } = {} ) {

		this.cb = { onSelect, onClose, onNav, onFly };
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
		this.card.innerHTML = this._cardHtml( info );
		this.card.hidden = false;
		this.card.classList.remove( 'in' );
		void this.card.offsetWidth; // restart the open animation
		this.card.classList.add( 'in' );
		this.card.classList.toggle( 'classified', !! info.classified );
		this._cardRect = null;

	}

	close() {

		this.info = null;
		this.card.hidden = true;
		this.card.innerHTML = '';

	}

	_cardClick( e ) {

		const a = e.target.closest( 'a, button' );
		if ( ! a ) return;
		if ( a.dataset.act === 'close' ) { e.preventDefault(); this.cb.onClose(); return; }
		if ( a.dataset.act === 'fly' ) { e.preventDefault(); if ( this.cb.onFly && this.info ) this.cb.onFly( this.info.name ); return; }
		const href = a.getAttribute( 'href' );
		if ( href && href[ 0 ] === '#' ) { e.preventDefault(); this.cb.onNav( href ); }

	}

	// info = { name, kicker, sub, color, status, classified, desc, stack: [ ], branches: [ ], links: [ { label, href } ],
	//          science: { r, v, clock } | null, fly: bool }
	_cardHtml( i ) {

		const acc = safeColor( i.color );
		const bars = ( n, w ) => `<div class="hc-bars" aria-label="Redacted">${ Array.from( { length: n }, ( _, k ) => `<i style="width:${ w[ k % w.length ] }%"></i>` ).join( '' ) }</div>`;
		const sci = i.science ? `<dl class="hc-sci">
<div><dt>Orbit</dt><dd>${ i.science.r.toFixed( 1 ) }<small>M</small></dd></div>
<div><dt>Speed</dt><dd>${ i.science.v.toFixed( 2 ) }<small>c</small></dd></div>
<div><dt>Clock</dt><dd>${ i.science.clock.toFixed( 3 ) }</dd></div></dl>` : '';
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

		const links = ( i.links || [] ).map( ( l ) => {

			const h = safeHref( l && l.href );
			if ( ! h ) return '';
			return h[ 0 ] === '#' ? `<a href="${ esc( h ) }" data-nav>${ esc( l.label || 'More' ) }</a>` : `<a href="${ esc( h ) }" target="_blank" rel="noopener">${ esc( l.label || 'Open' ) }${ /[→↗›»]\s*$/.test( l.label || '' ) ? '' : '<span aria-hidden="true"> ↗</span>' }</a>`;

		} ).join( '' );
		const fly = i.fly ? '<button type="button" data-act="fly">Fly to</button>' : '';
		return `<span class="hc-c tl"></span><span class="hc-c tr"></span><span class="hc-c bl"></span><span class="hc-c br"></span><div class="hc-scan"></div>
<header><span class="hc-k">${ esc( i.kicker || 'Planet' ) }${ i.status ? ` <b class="hc-st">${ esc( i.status ) }</b>` : '' }</span><button type="button" class="hc-x" data-act="close" aria-label="Close">×</button></header>
<h3${ acc ? ` style="--acc:${ acc }"` : '' }>${ acc ? '<i class="hc-sw"></i>' : '' }${ esc( i.name ) }</h3>
${ i.sub ? `<div class="hc-sub">${ esc( i.sub ) }</div>` : '' }
${ body }
${ sci }
${ links || fly ? `<div class="hc-links">${ links }${ fly }</div>` : '' }`;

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

			// the card's place as seen from the seat looking ahead: right of centre, its foot on the lower part of the forward window
			// band ( a phone: centred ), so it reads against the sky over the dash; laid on the band's plane by glassQuad
			const W = f.width, H = f.height, phone = W < 768;
			const cw = phone ? Math.min( 360, W - 24 ) : Math.min( 344, W / 2 - 60 );
			if ( this.card.style.width !== cw + 'px' ) this.card.style.width = cw + 'px';
			const ch = this.card.offsetHeight || 300;
			const band = f.glass.glassBand ? f.glass.glassBand( W, H, f.camera.fov ) : [ 0, 0, W, H * 0.46 ];
			const x = phone ? ( W - cw ) / 2 : Math.min( W - cw - 24, W / 2 + 96, band[ 2 ] - cw ); // over the band, clear of Mars and his screen
			const y = Math.max( phone ? 136 : 56, band[ 3 ] - 0.15 * ( band[ 3 ] - band[ 1 ] ) - ch );
			q = f.glass.glassQuad( x, y, cw, ch, W, H, f.camera.fov, this._quad );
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
		key += '\')';
		if ( key !== this._clipKey ) { this._clipKey = key; this.el.style.clipPath = key; }

	}

	// projection of the frame: view matrix elements, focal length ( CSS px per unit tangent ), optical centre
	_proj( f ) {

		const cam = f.camera;
		cam.updateMatrixWorld();
		cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		const L = f.lens || [ 0, 0 ];
		return { m: cam.matrixWorldInverse.elements, fy: ( f.height / 2 ) / Math.tan( cam.fov * Math.PI / 360 ), cx: f.width / 2 * ( 1 + L[ 0 ] ), cy: f.height / 2 * ( 1 - L[ 1 ] ), cam: cam.position };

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

	// project a point set into this._scr: view x, y, z kept for the near-plane clip, hidden behind the hole's shadow marked
	_project( P, pts ) {

		const m = P.m, s = this._scr, c = P.cam;
		const cl = Math.hypot( c.x, c.y, c.z );
		const cosSh = cl > SHADOW_B ? Math.cos( Math.asin( SHADOW_B / cl ) ) : 2;
		for ( let k = 0; k < N; k ++ ) {

			const x = pts[ k * 3 ], y = pts[ k * 3 + 1 ], z = pts[ k * 3 + 2 ];
			const vx = m[ 0 ] * x + m[ 4 ] * y + m[ 8 ] * z + m[ 12 ];
			const vy = m[ 1 ] * x + m[ 5 ] * y + m[ 9 ] * z + m[ 13 ];
			const vz = m[ 2 ] * x + m[ 6 ] * y + m[ 10 ] * z + m[ 14 ];
			// behind the shadow: farther than the hole and within its angular radius as seen from the camera
			const dx = x - c.x, dy = y - c.y, dz = z - c.z, dl = Math.hypot( dx, dy, dz );
			const hid = dl > cl && - ( dx * c.x + dy * c.y + dz * c.z ) / ( dl * cl ) > cosSh;
			s[ k * 3 ] = vx; s[ k * 3 + 1 ] = vy; s[ k * 3 + 2 ] = hid ? 1 : vz; // a positive z never draws
			this._bin[ k ] = dl < NEAR_D ? 0 : dl < FAR_D ? 1 : 2;

		}

	}

	// segments k0 .. k1 ( indices mod N, k1 >= k0 ) of the projected orbit into the current path, clipped at the near plane.
	// bin: only segments whose nearer end is in that distance bin ( 1 middle, 2 far ); 0 takes both
	_trace( ctx, P, k0, k1, bin = 0 ) {

		const s = this._scr, bn = this._bin;
		let pen = false;
		for ( let j = k0; j < k1; j ++ ) {

			const a = ( ( j % N ) + N ) % N, b = ( a + 1 ) % N;
			const sb = Math.min( bn[ a ], bn[ b ] );
			if ( sb === 0 || ( bin && sb !== bin ) ) { pen = false; continue; }
			let ax = s[ a * 3 ], ay = s[ a * 3 + 1 ], az = s[ a * 3 + 2 ];
			let bx = s[ b * 3 ], by = s[ b * 3 + 1 ], bz = s[ b * 3 + 2 ];
			if ( az > 0.5 || bz > 0.5 || ( az >= NEAR && bz >= NEAR ) ) { pen = false; continue; }
			let cut = false;
			if ( az >= NEAR ) { const u = ( NEAR - bz ) / ( az - bz ); ax = bx + ( ax - bx ) * u; ay = by + ( ay - by ) * u; az = NEAR; pen = false; } else if ( bz >= NEAR ) { const u = ( NEAR - az ) / ( bz - az ); bx = ax + ( bx - ax ) * u; by = ay + ( by - ay ) * u; bz = NEAR; cut = true; }
			if ( ! pen ) ctx.moveTo( P.cx + ax / - az * P.fy, P.cy - ay / - az * P.fy );
			ctx.lineTo( P.cx + bx / - bz * P.fy, P.cy - by / - bz * P.fy );
			pen = ! cut;

		}

	}

	_orbits( ctx, f ) {

		const P = this._proj( f );
		const bodies = f.bodies;
		const planet = ( b ) => b && ( b.kind === 'planet' || b.kind === 'fork' ) && b.params && b.params.orbitRadius > 0;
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
		// tails behind the planets in 4 steps from bright to the base line: each orbit projected once, traced into these paths
		const far = new Path2D(), mid = new Path2D(), tl = [ new Path2D(), new Path2D(), new Path2D(), new Path2D() ];
		const n = TAIL / 4;
		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			if ( ! planet( b ) ) continue;
			this._project( P, this._orbitPts( b, i ) );
			if ( i !== sel && i !== hov ) { this._trace( far, P, 0, N, 2 ); this._trace( mid, P, 0, N, 1 ); }
			if ( i === sel ) continue;
			const k = phase( b );
			for ( let step = 0; step < 4; step ++ ) this._trace( tl[ step ], P, k - ( step + 1 ) * n, k - step * n );

		}

		for ( const [ path, k ] of [ [ far, 1 ], [ mid, 0.45 ] ] ) {

			ctx.strokeStyle = HALO( 0.22 * k ); ctx.lineWidth = 3; ctx.stroke( path );
			ctx.strokeStyle = C( 0.13 * k * flick ); ctx.lineWidth = 1; ctx.stroke( path );

		}

		ctx.lineWidth = 1.1;
		for ( let step = 0; step < 4; step ++ ) { ctx.strokeStyle = C( ( 0.5 - step * 0.1 ) * flick ); ctx.stroke( tl[ step ] ); }

		// the hovered and the selected orbit, with a glow; the selected planet's moons too
		for ( const [ i, a ] of [ [ hov, 0.42 ], [ sel, 0.7 ] ] ) {

			const b = bodies[ i ];
			if ( i < 0 || ! planet( b ) ) continue;
			this._project( P, this._orbitPts( b, i ) );
			ctx.beginPath();
			this._trace( ctx, P, 0, N );
			ctx.strokeStyle = HALO( 0.4 ); ctx.lineWidth = 4; ctx.stroke();
			ctx.strokeStyle = C( a * 0.28 * flick ); ctx.lineWidth = 5; ctx.stroke();
			ctx.strokeStyle = C( a * flick ); ctx.lineWidth = 1.3; ctx.stroke();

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
			ctx.strokeStyle = C( 0.45 * flick ); ctx.lineWidth = 1; ctx.stroke();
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
