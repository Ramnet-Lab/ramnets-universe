// The DOM half of orbital navigation, inside the UI root so it hides with the interface: the dock toggle, the attitude hold buttons and the
// speed / warp readout around the ball, the maneuver node panel, and the map's marker labels. Text only changes when its string does.
// Its styles live here ( CSS below ), not in ui.css, so navigation stays one folder; they use ui.css's custom properties.
import { HOLDS } from './hold.js';
import { ballLayout } from './NavBall.js';
import { formatSpan, formatDv } from './maneuver.js';

const CSS = `
.ru-ui .navhud { position: absolute; left: 50%; bottom: 10px; width: calc(var(--R, 44px) * 2); height: calc(var(--R, 44px) * 2); transform: translateX(-50%); pointer-events: none; z-index: 2; }
.ru-ui .nb-read { position: absolute; right: calc(100% + 8px); bottom: calc(50% + 34px); display: flex; flex-direction: column; align-items: flex-end; gap: 2px; white-space: nowrap; font: 300 11px/12px var(--num); font-variant-numeric: tabular-nums; color: var(--ink); text-shadow: 0 0 3px rgba(0, 0, 0, .9), 0 1px 6px rgba(0, 0, 0, .8); }
.ru-ui .nb-frame { font: 400 10px/12px var(--body); color: var(--ink3); }
.ru-ui .nb-warp { color: var(--ink3); }
.ru-ui .nb-warp[data-on="1"] { color: var(--amber); }
.ru-ui .nb-holds { position: absolute; top: 50%; display: grid; grid-template-columns: repeat(2, 86px); gap: 4px; transform: translateY(-50%); }
.ru-ui .nb-hold .short { display: none; }
.ru-ui .navhud[data-compact="1"] { top: 64px; bottom: auto; width: auto; height: auto; display: flex; flex-direction: row; align-items: center; gap: 6px; }
.ru-ui .navhud[data-compact="1"] .nb-holds { position: static; display: flex; transform: none; padding: 0; }
.ru-ui .navhud[data-compact="1"] .nb-hold { min-width: 0; padding: 0 10px; background: rgba(10, 11, 12, .82); }
.ru-ui .navhud[data-compact="1"] .nb-hold .long { display: none; }
.ru-ui .navhud[data-compact="1"] .nb-hold .short { display: inline; }
.ru-ui .navhud[data-compact="1"] .nb-read { position: static; transform: none; flex-direction: row; align-items: center; gap: 8px; padding: 4px 8px; background: rgba(10, 11, 12, .82); border-radius: 999px; }
.ru-ui .navhud[data-compact="1"] .nb-spacer { display: none; }
.ru-ui .nb-l { right: calc(100% + 8px); }
.ru-ui .nb-r { left: calc(100% + 8px); }
.ru-ui .nb-hold { pointer-events: auto; min-width: 46px; height: 24px; padding: 0 8px; border: 1px solid var(--hair); border-radius: 999px; background: var(--panel); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); font: 400 12px/1 var(--body); color: var(--ink2); text-align: center; white-space: nowrap; cursor: pointer; }
.ru-ui .nb-hold:hover { color: var(--ink); }
.ru-ui .navhud .nb-hold[aria-pressed="true"] { color: var(--on-amber); background: var(--amber); border-color: var(--amber); }
.ru-ui .nodepanel { position: absolute; right: 32px; bottom: 100px; width: 248px; padding: 12px 14px 10px; background: var(--panel); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border: 1px solid var(--hair); border-radius: var(--r); pointer-events: auto; z-index: 2; font: 400 12px/1.3 var(--body); color: var(--ink2); }
.ru-ui .nodepanel header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.ru-ui .nodepanel .nd-del { height: 24px; padding: 0 10px; border: 1px solid var(--hair); border-radius: 999px; font: 400 12px/1 var(--body); color: var(--ink2); background: none; cursor: pointer; }
.ru-ui .nodepanel .nd-del:hover { color: var(--danger); border-color: var(--danger); }
.ru-ui .nd-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; min-height: 22px; }
.ru-ui .nd-v { font: 300 14px/20px var(--num); font-variant-numeric: tabular-nums; color: var(--ink); white-space: nowrap; }
.ru-ui .navlabels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.ru-ui .nav-lab { position: absolute; left: 0; top: 0; white-space: nowrap; font: 400 11px/16px var(--num); font-variant-numeric: tabular-nums; color: var(--ink2); text-shadow: 0 0 3px rgba(0, 0, 0, .95), 0 1px 6px rgba(0, 0, 0, .85); will-change: transform; }
.ru-ui .navmap { position: absolute; left: 50%; top: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 4px 4px 4px 12px; border-radius: 999px; background: rgba(10, 11, 12, .72); font: 400 12px/1 var(--body); color: var(--ink2); white-space: nowrap; pointer-events: none; }
.ru-ui .navmap .nb-hold { min-width: 0; height: 22px; }
.ru-ui .navhud .nb-map { position: absolute; left: calc(100% + 8px); bottom: calc(50% + 34px); min-width: 0; }
.ru-ui .navhud .nb-map kbd { margin-left: 6px; font: 400 11px/1 var(--num); color: var(--ink3); }
.ru-ui .navhud[data-compact="1"] .nb-map { position: static; background: rgba(10, 11, 12, .82); }
.ru-ui .navmap b { font-weight: 400; color: var(--ink); }
.ru-ui[data-map="on"] .thrust { display: none !important; }
.ru-ui .navtog .short { display: none; }
/* pressed, and lit, only while the instruments show: on, with the interface up ( NavPanel._sync ). Hidden, the switch reads as off and pressing it brings them up */
.ru-ui .dock .navtog[aria-pressed="true"] { color: rgb(150, 236, 255); border-color: rgba(120, 232, 255, .45); background: rgba(40, 120, 150, .28); }
.ru-ui .dock .navtog::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--ink3); opacity: .6; }
.ru-ui .dock .navtog[aria-pressed="true"]::before { background: rgb(120, 232, 255); opacity: 1; box-shadow: 0 0 6px rgba(120, 232, 255, .9); }
@media (max-width: 767px) {
	.ru-ui .navtog .long { display: none; }
	.ru-ui .navtog .short { display: inline; }
	.ru-ui .nb-frame { display: none; }
	.ru-ui .nb-r { top: auto; bottom: 64px; left: auto; right: calc(100% + 14px); transform: none; }
	.ru-ui .nb-l { top: auto; bottom: 0; right: calc(100% + 14px); transform: none; }
	.ru-ui .nb-holds { grid-template-columns: repeat(2, 52px); }
	.ru-ui .nb-hold { min-width: 52px; height: 28px; }
	.ru-ui .nb-hold .long { display: none; }
	.ru-ui .nb-hold .short { display: inline; }
	.ru-ui .nb-read { left: 50%; right: auto; bottom: calc(100% + 3px); transform: translateX(-50%); flex-direction: column; align-items: center; gap: 0; }
	.ru-ui .navhud[data-compact="1"] { left: 14px; right: 14px; top: 100px; transform: none; flex-wrap: wrap; justify-content: flex-start; }
	.ru-ui .nodepanel { left: 14px; right: 14px; bottom: 14px; width: auto; }
	.ru-ui .navmap { top: 104px; } /* under the dock and the view row */
	.ru-ui .navmap .keys { display: none; }
	.ru-ui .dock .navtog { display: none; } /* no room in the phone's dock: the switch stays on, the map button sits with the holds */
	.ru-ui .navhud .nb-map { left: auto; right: calc(100% + 14px); bottom: 128px; }
	.ru-ui .navhud .nb-map kbd { display: none; }
	/* Explore hides the holds and their Map button: on a touch phone this one, right of the view row, is the way in */
	.ru-ui[data-touch="on"][data-mode="explore"][data-nav="on"]:not([data-map="on"]) .nb-xmap { display: inline-flex; align-items: center; justify-content: center; height: 32px; position: absolute; right: 14px; top: 54px; }
}
.ru-ui .nb-xmap { display: none; }
`;

const el = ( tag, cls, text ) => { const e = document.createElement( tag ); if ( cls ) e.className = cls; if ( text !== undefined ) e.textContent = text; return e; };

export class NavPanel {

	constructor( nav ) {

		this.nav = nav;
		const root = nav.app.ui.el;
		this.root = root;

		if ( ! document.getElementById( 'ru-nav-css' ) ) { const st = el( 'style' ); st.id = 'ru-nav-css'; st.textContent = CSS; document.head.appendChild( st ); }

		this.toggle = el( 'button', 'ctlbtn navtog' );
		this.toggle.innerHTML = '<span class="long">Orbit nav</span><span class="short">Nav</span>';
		this.toggle.type = 'button';
		this.toggle.dataset.a = 'orbitnav';
		this.toggle.setAttribute( 'aria-label', 'Orbital navigation' );
		// with the interface hidden ( the ship views' default ) the instruments live in the hidden layer, so a plain toggle changed nothing
		// on screen: there the switch shows the interface with the instruments on instead, and it only switches them off once they show
		this.toggle.addEventListener( 'click', () => {

			const ui = nav.app.ui;
			if ( ui.hidden ) { ui.setHidden( false ); if ( ! nav.enabled ) nav.setEnabled( true ); } else nav.setEnabled( ! nav.enabled );

		} );
		// the interface hidden or shown changes what the switch shows ( _sync ): the root's class says which
		new MutationObserver( () => this._sync() ).observe( root, { attributes: true, attributeFilter: [ 'class' ] } );
		const dock = root.querySelector( '.dock' );
		if ( dock ) dock.insertBefore( this.toggle, dock.querySelector( '[data-sndhost]' ) );

		// around the ball: speed and warp above, the hold buttons on both sides
		this.hud = el( 'div', 'navhud' );
		this.hud.hidden = true;
		this.read = el( 'div', 'nb-read' );
		this.speed = el( 'span', 'nb-speed' );
		this.frame = el( 'span', 'nb-frame' );
		this.warp = el( 'span', 'nb-warp' );
		this.read.append( this.speed, this.frame, this.warp );
		this.left = el( 'div', 'nb-holds nb-l' );
		this.right = el( 'div', 'nb-holds nb-r' );
		this.spacer = el( 'div', 'nb-spacer' );
		this.buttons = new Map();
		HOLDS.forEach( ( h, i ) => {

			const b = el( 'button', 'nb-hold' );
			b.innerHTML = `<span class="long">${ h.label }</span><span class="short">${ h.short }</span>`;
			b.type = 'button';
			b.title = `${ h.title } (${ h.glyph })`;
			b.setAttribute( 'aria-label', h.title );
			b.setAttribute( 'aria-pressed', 'false' );
			b.addEventListener( 'click', () => nav.setHold( h.id ) );
			( i < 4 ? this.left : this.right ).appendChild( b );
			this.buttons.set( h.id, b );

		} );
		const mapBtn = el( 'button', 'nb-hold nb-map' ); // the map's button, by the ball: a touch screen has no Y key, the dock no room
		mapBtn.type = 'button';
		mapBtn.innerHTML = 'Map<kbd>Y</kbd>';
		mapBtn.setAttribute( 'aria-label', 'Map view' );
		mapBtn.addEventListener( 'click', () => nav.toggleMap() );
		this.hud.append( this.read, this.left, this.spacer, this.right, mapBtn );

		// the maneuver node
		this.node = el( 'div', 'nodepanel' );
		this.node.hidden = true;
		this.node.innerHTML = '<header><span class="lbl">Maneuver node</span><button type="button" class="nd-del" aria-label="Delete the node" title="Delete (Del)">Delete</button></header>' +
			'<div class="nd-row"><span class="lbl">Delta-v</span><span class="nd-v" data-nd="dv"></span></div>' +
			'<div class="nd-row"><span class="lbl">Burn time</span><span class="nd-v" data-nd="burn"></span></div>' +
			'<div class="nd-row"><span class="lbl">Burn starts in</span><span class="nd-v" data-nd="start"></span></div>' +
			'<div class="nd-row" data-nd="remrow"><span class="lbl">Remaining</span><span class="nd-v" data-nd="rem"></span></div>';
		this.nd = {};
		for ( const k of [ 'dv', 'burn', 'start', 'rem', 'remrow' ] ) this.nd[ k ] = this.node.querySelector( `[data-nd=${ k }]` );
		this.node.querySelector( '.nd-del' ).addEventListener( 'click', () => nav.deleteNode() );

		this.labels = el( 'div', 'navlabels' );
		this.labels.hidden = true;
		this.pool = [];
		const layer = root.querySelector( '.layer' ) || root;
		this.mapBar = el( 'div', 'navmap' ); // the map's focus and its keys
		this.mapBar.hidden = true;
		const xmap = el( 'button', 'nb-hold nb-xmap' ); // Explore's way into the map on a touch phone ( the CSS shows it )
		xmap.type = 'button';
		xmap.textContent = 'Map';
		xmap.setAttribute( 'aria-label', 'Map view' );
		xmap.addEventListener( 'click', () => nav.toggleMap() );
		layer.append( this.hud, this.node, this.labels, this.mapBar, xmap );
		this._txt = new Map();
		this._R = 0;

	}

	_set( key, node, text ) {

		if ( this._txt.get( key ) === text ) return;
		this._txt.set( key, text );
		node.textContent = text;

	}

	setEnabled( on ) {

		this.root.dataset.nav = on ? 'on' : 'off';
		this._sync();
		if ( ! on ) this.hide();

	}

	// the switch's pressed state and its lit dot: the instruments are on and the interface that holds them shows
	_sync() {

		const shown = this.root.dataset.nav === 'on' && ! this.root.classList.contains( 'is-hidden' );
		this.toggle.setAttribute( 'aria-pressed', shown ? 'true' : 'false' );
		this.toggle.setAttribute( 'aria-label', shown ? 'Orbital navigation: on' : this.root.dataset.nav === 'on' ? 'Orbital navigation: show it' : 'Orbital navigation: off' );

	}

	hide() {

		this.hud.hidden = true;
		this.node.hidden = true;
		this.labels.hidden = true;
		this.mapBar.hidden = true;
		this.root.dataset.map = 'off';

	}

	// d: { ball ( bool ), compact ( bool ), speedText, frameText, warp, hold, node ( describe() record or null ), labels, map }
	update( d, W, H ) {

		// the chase view: the ball with its readout and the hold buttons around it; the cockpit: only the hold row and the warp ( the ball is on the dash )
		this.hud.hidden = ! ( d.ball || d.compact );
		this.hud.dataset.compact = d.compact ? '1' : '0';
		if ( d.ball || d.compact ) {

			const L = ballLayout( W, H );
			if ( L.R !== this._R ) {

				this._R = L.R;
				this.hud.style.setProperty( '--R', L.R + 'px' );
				this.hud.style.setProperty( '--s', String( L.s ) );

			}

			this._set( 'speed', this.speed, d.speedText );
			this._set( 'frame', this.frame, d.frameText );
			this._set( 'warp', this.warp, `Warp ${ d.warp }` );
			this.warp.dataset.on = d.warp > 1 ? '1' : '0';
			for ( const [ id, b ] of this.buttons ) b.setAttribute( 'aria-pressed', id === d.hold ? 'true' : 'false' );

		}

		const n = d.node;
		this.node.hidden = ! n || ! d.nodeVisible;
		if ( n ) {

			this._set( 'dv', this.nd.dv, formatDv( n.total ) );
			this._set( 'burn', this.nd.burn, formatSpan( n.burnS ) );
			this._set( 'start', this.nd.start, n.burning ? 'burning' : n.short ? 'ended short' : n.startIn < 0 ? 'passed' : formatSpan( n.startIn ) );
			this.nd.remrow.hidden = ! n.burning && ! n.short; // the remaining delta-v counts down while the burn runs, and shows what a short burn left
			this._set( 'rem', this.nd.rem, formatDv( n.remaining ) );

		}

		this.mapBar.hidden = ! d.map;
		this.root.dataset.map = d.map ? 'on' : 'off';
		if ( d.map ) this._mapBar( d.focus );
		this.labels.hidden = ! d.map || d.labels.length === 0;
		if ( d.map ) this._labels( d.labels );

	}

	_mapBar( focus ) {

		if ( this._focus === focus ) return;
		this._focus = focus;
		this.mapBar.innerHTML = '';
		const b = el( 'b', '', focus );
		const keys = el( 'span', 'keys', 'Tab next · click the path for a node · Y closes' );
		const next = el( 'button', 'nb-hold', 'Next' ); // the focus cycle for touch ( Tab on a keyboard )
		next.type = 'button';
		next.setAttribute( 'aria-label', 'Next map focus' );
		next.addEventListener( 'click', () => this.nav.map.cycle( 1 ) );
		const close = el( 'button', 'nb-hold', 'Close' );
		close.type = 'button';
		close.addEventListener( 'click', () => this.nav.toggleMap() );
		const lab = el( 'span' );
		lab.append( 'Map: ', b );
		this.mapBar.append( lab, keys, next, close );

	}

	_labels( list ) {

		const pool = this.pool;
		while ( pool.length < list.length ) { const e = el( 'div', 'nav-lab' ); this.labels.appendChild( e ); pool.push( e ); }
		for ( let i = 0; i < pool.length; i ++ ) {

			const e = pool[ i ], l = list[ i ];
			if ( ! l ) { if ( ! e.hidden ) e.hidden = true; continue; }
			e.hidden = false;
			this._set( 'lab' + i, e, l.text );
			e.style.transform = `translate(${ Math.round( l.lx ) }px, ${ Math.round( l.ly ) }px)`; // placed on screen by the overlay

		}

	}

}
