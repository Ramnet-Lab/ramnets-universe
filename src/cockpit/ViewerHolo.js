import { HoloBar, scrollColumn } from './holo/bar.js';
import { K, SANS, rr, paneFrame } from './holo/style.js';
import { Screen, fit } from './screens/theme.js';
import { passable, caption } from './MainViewer.js';

// The main viewer list: the music bar's twin ( MusicHolo ) on the other wing pod, a hologram rising from the top edge of the helm's
// galaxy screen ( bottom right of the pilot's console ). The bar says what the main viewer shows now ( or Clear ); its title or list
// button opens the panel upward into every screen that can go on the viewer, ten rows at a time, a Clear row first. A click on a row
// goes through the viewer's own path for its PASS TO MAIN VIEWER tabs ( viewer.act ), so the two always agree; a click on the screen
// shown, or on Clear, clears it. What it shows is read from the viewer.
//
//   cockpit.viewerList = new ViewerHolo( app, cockpit )   the Asterline's ( the Ranger has no main viewer ); quad: cockpit.quads.galaxy
//   the cockpit calls it beside the music bar: pick, hover, click, wheel, the E prompt ( hit.vlist ), Escape and frame( dt )

export const VLIST = 'viewer_list'; // the hit's name in the cockpit's picking
const W = 760, BAR = 104, ROW = 46, ROWS = 10, HEAD = 46, LIST = HEAD + ROWS * ROW + 14, H = LIST + BAR;

// the bar's controls, layout px from the bar's top
const BTN = { title: [ 14, 8, 644, 88 ], list: [ 672, 15, 72, 74 ] };
// the list's page buttons, in its right column ( layout px from the list's top )
const COL = W - 84, RW = COL - 20; // the column's left, the rows' width
const PAGE = { up: [ COL, HEAD + 4, 72, ROWS * ROW / 2 - 8 ], down: [ COL, HEAD + ROWS * ROW / 2 + 4, 72, ROWS * ROW / 2 - 8 ] };
const inBox = ( b, x, y ) => x >= b[ 0 ] && x <= b[ 0 ] + b[ 2 ] && y >= b[ 1 ] && y <= b[ 1 ] + b[ 3 ];

// the canvas: paints the viewer's sources ( items: null for Clear, then cockpit keys ) and what is on it ( source ), and its own
// state: open ( 0 .. 1 ), the scroll and the control hovered. The list opens upward over the window: the bar at the canvas' foot
class ViewerScreen extends Screen {

	constructor() {

		super( W, H );
		this.down = false;
		this.bar = BAR;
		this.barY = LIST; // the bar's and the list's tops on the canvas
		this.listY = 0;
		this.btn = Object.fromEntries( Object.entries( BTN ).map( ( [ k, [ x, y, w, h ] ] ) => [ k, [ x, y + this.barY, w, h ] ] ) );
		this.page = PAGE;
		this.open = 0;
		this.scroll = 0; // the first list row shown
		this.hov = null; // 'title' | 'list' | 'up' | 'down' | 'row:i' | 'panel'
		this.items = [ null ];
		this.source = null;

	}

	// the control at layout px x, y ( null: none; 'panel' on the open panel off any control )
	at( x, y ) {

		if ( y >= this.barY && y <= this.barY + BAR ) { for ( const k in this.btn ) if ( inBox( this.btn[ k ], x, y ) ) return k; return 'panel'; }
		if ( this.open < 0.5 ) return null;
		for ( const k in this.page ) if ( inBox( this.page[ k ], x, y ) ) return k;
		y -= this.listY;
		const r = Math.floor( ( y - HEAD ) / ROW );
		if ( y >= HEAD && r >= 0 && r < ROWS && x >= 12 && x <= 12 + RW && this.scroll + r < this.items.length ) return 'row:' + ( this.scroll + r );
		return 'panel';

	}

	scrollBy( n ) {

		const max = Math.max( 0, this.items.length - ROWS ), s = Math.min( max, Math.max( 0, this.scroll + n ) );
		if ( s === this.scroll ) return false;
		this.scroll = s; this.dirty = true;
		return true;

	}

	// the shown screen's row in view
	reveal() {

		const i = this.items.indexOf( this.source ), n = this.items.length;
		if ( i >= 0 && ( i < this.scroll || i >= this.scroll + ROWS ) ) this.scroll = Math.max( 0, Math.min( n - ROWS, i - 1 ) );

	}

	paint( ctx ) {

		if ( this.open > 0.001 ) this._list( ctx, this.open );

		// the bar
		const y0 = this.barY, on = !! this.source;
		ctx.fillStyle = K.field; rr( ctx, 2, y0 + 2, W - 4, BAR - 4, 12 ); ctx.fill();
		const [ tx, ty, tw, th ] = this.btn.title, ht = this.hov === 'title';
		if ( ht ) { ctx.fillStyle = K.box; rr( ctx, tx, ty, tw, th, 10 ); ctx.fill(); }
		ctx.font = SANS( 19, 600 ); ctx.letterSpacing = '3px'; ctx.fillStyle = on ? K.green : K.dim;
		ctx.fillText( 'MAIN VIEWER', tx + 12, ty + 28 ); ctx.letterSpacing = '0px';
		ctx.font = SANS( 19, 500 ); ctx.fillStyle = K.dim; ctx.textAlign = 'right';
		ctx.fillText( ( this.items.length - 1 ) + ' screens', tx + tw - 12, ty + 28 ); ctx.textAlign = 'left';
		ctx.font = SANS( 33, 600 ); ctx.fillStyle = ! on ? K.dim : ht ? K.bright : K.text;
		ctx.fillText( fit( ctx, on ? caption( this.source ) : 'Clear', tw - 24 ), tx + 12, ty + 70 );

		// the list button: lines and a chevron the way the list goes
		const [ x, y, w, h ] = this.btn.list, hl = this.hov === 'list';
		ctx.fillStyle = hl ? K.boxHi : K.box; rr( ctx, x, y, w, h, 12 ); ctx.fill();
		ctx.strokeStyle = hl ? K.ruleHi : K.rule; ctx.lineWidth = hl ? 3 : 2; ctx.stroke();
		ctx.fillStyle = hl ? K.bright : K.accent;
		const cx = x + w / 2, cy = y + h / 2, up = this.open > 0.5 ? 1 : - 1;
		for ( let i = 0; i < 3; i ++ ) ctx.fillRect( cx - 16, cy - 13 + i * 11, 32, 5 );
		ctx.beginPath(); ctx.moveTo( cx + 20, cy + 6 * up ); ctx.lineTo( cx + 27, cy - 3 * up ); ctx.lineTo( cx + 34, cy + 6 * up ); ctx.fill();
		ctx.save(); ctx.translate( 0, y0 ); paneFrame( ctx, W, BAR ); ctx.restore(); // the bar's own frame: the list's part stays clear while folded

	}

	// the list, opening upward from the bar: k 0 .. 1
	_list( ctx, k ) {

		const e = k * k * ( 3 - 2 * k ), shown = LIST * e;
		ctx.save();
		ctx.translate( 0, this.listY );
		ctx.beginPath(); ctx.rect( 0, LIST - shown, W, shown ); ctx.clip();
		ctx.globalAlpha = e;
		ctx.fillStyle = K.field; rr( ctx, 2, 2, W - 4, LIST - 6, 12 ); ctx.fill();
		ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2; rr( ctx, 2, 2, W - 4, LIST - 6, 12 ); ctx.stroke();
		const items = this.items;
		ctx.font = SANS( 19, 600 ); ctx.letterSpacing = '3px'; ctx.fillStyle = K.dim;
		ctx.fillText( 'TO MAIN VIEWER · ' + ( items.length - 1 ), 22, 32 ); ctx.letterSpacing = '0px';
		ctx.textAlign = 'right'; ctx.fillText( 'Esc to fold', W - 22, 32 ); ctx.textAlign = 'left';
		for ( let r = 0; r < ROWS; r ++ ) {

			const i = this.scroll + r;
			if ( i >= items.length ) break;
			const key = items[ i ], y = HEAD + r * ROW, cur = key === this.source, hov = this.hov === 'row:' + i;
			if ( cur || hov ) { ctx.fillStyle = hov ? K.boxHi : K.tabOn; rr( ctx, 12, y + 3, RW, ROW - 6, 9 ); ctx.fill(); }
			if ( hov ) { ctx.strokeStyle = K.ruleHi; ctx.lineWidth = 2; ctx.stroke(); }
			if ( cur ) { ctx.fillStyle = K.green; ctx.beginPath(); ctx.arc( 34, y + ROW / 2, 7, 0, Math.PI * 2 ); ctx.fill(); } // the shown mark
			ctx.font = SANS( 30, cur ? 700 : 500 ); ctx.fillStyle = key === null ? ( hov ? K.bright : K.amber ) : cur || hov ? K.bright : K.text;
			ctx.fillText( fit( ctx, key === null ? 'Clear' : caption( key ), RW - 200 ), 56, y + 34 );
			const note = key === null ? ( this.source ? 'TURN OFF' : '' ) : cur ? ( hov ? 'CLICK TO CLEAR' : 'ON VIEWER' ) : ''; // Clear marked while nothing is on
			if ( note ) { ctx.font = SANS( 17, 600 ); ctx.letterSpacing = '2px'; ctx.fillStyle = cur ? K.green : K.dim; ctx.textAlign = 'right'; ctx.fillText( note, RW - 4, y + 30 ); ctx.textAlign = 'left'; ctx.letterSpacing = '0px'; }

		}
		// the scroll bar, and the page buttons beside it
		scrollColumn( ctx, { K, rr }, { col: COL, top: HEAD, rows: ROWS, rowH: ROW, n: items.length, scroll: this.scroll, page: PAGE, hov: this.hov } );
		ctx.restore();

	}

}

export class ViewerHolo extends HoloBar {

	constructor( app, cockpit ) {

		super( app, cockpit, { key: 'galaxy', screen: new ViewerScreen(), bar: BAR, list: LIST, name: 'viewer_list', label: 'viewer list holo', tag: { name: VLIST, vlist: true } } );
		this._sync();

	}

	get viewer() { return this.c.viewer; }

	// opened, the crew stations' screens join the list: they are built once someone first stands up ( CrewStations ), so the list
	// asks for them here rather than show only the helm's and the science station's
	expand( on = ! this.open ) {

		const cr = this.c.crew;
		if ( on && cr && ! cr.deck && ! cr._loading && cr.app ) cr._mount();
		super.expand( on );

	}

	// every screen the viewer takes ( as its pass checks ), in the cockpit's order: the helm's, then the stations' as they are built
	sources() {

		const c = this.c;
		return Object.keys( c.screens ).filter( ( k ) => passable( k ) && c.tex[ k ] );

	}

	// a row: Clear, the screen shown ( clears it ), or another ( passes it ), through the viewer's tab path
	choose( i ) {

		const v = this.viewer, k = this.screen.items[ i ];
		if ( i < 0 || i >= this.screen.items.length ) return;
		v.focus = false;
		const sc = k && this.c.screens[ k ];
		if ( sc && typeof sc.wake === 'function' && ! sc.awake ) sc.wake(); // the GHZ rack reads its page on the first stand-up: or here
		v.act( k === null || k === v.source ? '__clear' : k );
		this._sync();

	}

	click( u, v ) {

		const s = this.screen, k = s.at( u * W, v * H );
		this.hover( [ u, v ] );
		if ( k === 'title' || k === 'list' ) this.expand();
		else if ( k === 'up' || k === 'down' ) s.scrollBy( ( k === 'up' ? - 1 : 1 ) * ( ROWS - 1 ) );
		else if ( k && k.startsWith( 'row:' ) ) this.choose( + k.slice( 4 ) );
		s.dirty = true;
		return k;

	}

	// a control's middle as the canvas' u, v ( 'list', 'row:3' ... ): for the tests
	uvOf( k ) {

		const s = this.screen, b = k.startsWith( 'row:' ) ? [ 12, s.listY + HEAD + ( + k.slice( 4 ) - s.scroll ) * ROW, RW, ROW ] : s.btn[ k ] || s.page[ k ];
		return [ ( b[ 0 ] + b[ 2 ] / 2 ) / W, ( b[ 1 ] + b[ 3 ] / 2 ) / H ];

	}

	// the viewer's state into the canvas: its sources ( stations add screens as they are built ) and the one shown
	_sync() {

		const s = this.screen, src = this.viewer ? this.viewer.source : null, list = this.sources();
		if ( list.length + 1 !== s.items.length || list.some( ( k, i ) => s.items[ i + 1 ] !== k ) ) {

			s.items = [ null, ...list ];
			s.scroll = Math.min( s.scroll, Math.max( 0, s.items.length - ROWS ) );
			s.dirty = true;

		}
		if ( src !== s.source ) { s.source = src; s.dirty = true; }

	}

}
