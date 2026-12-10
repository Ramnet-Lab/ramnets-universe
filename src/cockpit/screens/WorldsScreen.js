import { C, Screen, text, fit, font } from './theme.js';

const W = 1032, H = 480;
const COL_Y = 16, COL_H = 448, LX = 16, RX = 524, COL_W = 492, PAD = 12;
const LIST_X = LX + PAD, LIST_TOP = 52, LIST_BOT = COL_Y + COL_H - PAD;
const GUT_W = 24, GUT_X = LX + COL_W - PAD - GUT_W;
const LIST_W = GUT_X - 8 - LIST_X;
const ROW_H = 22, GROUP_H = 26;
const RW = COL_W - PAD * 2, RLX = RX + PAD;
const BTN_H = 32, BTN_Y = [ 224, 264 ];
const TAB_Y0 = 22, TAB_Y1 = 48; // the tab strip: WORLDS | ANOMALIES
const TABS = [ { id: 'worlds', label: 'WORLDS', x: LX + PAD, w: 84 }, { id: 'anomalies', label: 'ANOMALIES', x: LX + PAD + 104, w: 116 } ];
const SORT_X1 = LX + COL_W - PAD, SORT_W = 112; // the anomalies' sort toggle, right of the strip
const PILL_H = 16, JUMP_W = 46, TGT_W = 52; // a row's JUMP and TARGET pills
const MONTHS = [ 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec' ];

export function formatPushed( iso, now = Date.now() ) {

	const d = new Date( iso );
	if ( ! iso || isNaN( d ) ) return 'unknown';
	const n = new Date( now );
	if ( d.toDateString() === n.toDateString() ) return 'today';
	const base = `${ MONTHS[ d.getMonth() ] } ${ d.getDate() }`;
	return now - d.getTime() > 300 * 864e5 ? `${ base } ${ d.getFullYear() }` : base;

}

export class WorldsScreen extends Screen {

	constructor() {

		super( W, H );
		this.worlds = [];
		this.rows = [];
		this.contentH = 0;
		this.scroll = 0;
		this.sel = null;
		this.hoverRow = - 1;
		this.hoverBtn = null;
		this.hoverArrow = null;
		this.course = null;
		// the ANOMALIES tab: this system's wormholes and the galaxy's black holes ( App.anomaliesList ), its own rows, scroll and pick
		this.tab = 'worlds';
		this.anomalies = [];
		this.aRows = [];
		this.aContentH = 0;
		this.aScroll = 0;
		this.aSel = null;
		this.aSort = 'size';
		this.locked = false; // no jump now ( the opening, a jump under way )
		this.hoverTab = null;
		this.hoverPill = null;

	}

	setTab( id ) {

		if ( id !== 'worlds' && id !== 'anomalies' ) return;
		if ( id === this.tab ) return;
		this.tab = id;
		this.hoverRow = - 1;
		this.dirty = true;

	}

	// list: App.anomaliesList(); opts.locked: jumps are off for now
	setAnomalies( list, opts = {} ) {

		this.anomalies = list || [];
		this.locked = !! opts.locked;
		this._anomalyRows();
		this.dirty = true;

	}

	_anomalyRows() {

		const by = this.aSort === 'name' ? ( a, b ) => a.login.localeCompare( b.login ) : ( a, b ) => b.size - a.size || a.login.localeCompare( b.login );
		const worms = this.anomalies.filter( ( a ) => a.kind === 'wormhole' ), holes = this.anomalies.filter( ( a ) => a.kind === 'hole' );
		if ( this.aSort === 'name' ) worms.sort( by ); // by size keeps them nearest first ( the list's own order )
		holes.sort( by );
		this.aRows = [];
		let y = 0;
		const add = ( label, items ) => {

			this.aRows.push( { group: label, y, h: GROUP_H } );
			y += GROUP_H;
			if ( ! items.length ) { this.aRows.push( { empty: true, y, h: ROW_H } ); y += ROW_H; }
			for ( const a of items ) { this.aRows.push( { a, y, h: ROW_H } ); y += ROW_H; }

		};

		add( `WORMHOLES FROM HERE  ${ worms.length }`, worms );
		add( `BLACK HOLES  ${ holes.length }`, holes );
		this.aContentH = y;
		if ( this.aSel && ! this.anomalies.some( ( a ) => a.login === this.aSel ) ) this.aSel = null;
		if ( ! this.aSel ) this.aSel = ( worms[ 0 ] || holes[ 0 ] || {} ).login || null;
		this.clamp();

	}

	// the selection follows the app's when it is a wormhole of this system
	selectAnomaly( login ) {

		const r = this.aRows.find( ( row ) => row.a && row.a.login === login && row.a.kind === 'wormhole' ) || this.aRows.find( ( row ) => row.a && row.a.login === login );
		if ( ! r || this.aSel === login ) return;
		this.aSel = login;
		const vis = LIST_BOT - LIST_TOP;
		if ( r.y < this.aScroll ) this.aScroll = r.y;
		else if ( r.y + r.h > this.aScroll + vis ) this.aScroll = r.y + r.h - vis;
		this.clamp();
		this.dirty = true;

	}

	get anomaly() {

		const r = this.aRows.find( ( row ) => row.a && row.a.login === this.aSel );
		return r ? r.a : null;

	}

	// the list in view: its rows, height and scroll
	get _rows() { return this.tab === 'anomalies' ? this.aRows : this.rows; }
	get _contentH() { return this.tab === 'anomalies' ? this.aContentH : this.contentH; }
	get _scroll() { return this.tab === 'anomalies' ? this.aScroll : this.scroll; }
	set _scroll( v ) { if ( this.tab === 'anomalies' ) this.aScroll = v; else this.scroll = v; }

	// a row's pills: [ { id: 'jump' | 'target', x, w } ], right to left from the list's right edge
	_pills( a ) {

		const out = [];
		let x = LIST_X + LIST_W - 4;
		x -= JUMP_W; out.push( { id: 'jump', x, w: JUMP_W } );
		if ( a.kind === 'wormhole' ) { x -= TGT_W + 6; out.push( { id: 'target', x, w: TGT_W } ); }
		return out;

	}

	jumpable( a ) {

		return !! a && ! this.locked && ! a.here;

	}

	// the laid-in course: its row carries an amber marker
	setCourse( name ) {

		const v = name || null;
		if ( v === this.course ) return;
		this.course = v;
		this.dirty = true;

	}

	setWorlds( list, owner = 'Ramnet' ) {

		this.worlds = list || [];
		const orig = this.worlds.filter( ( w ) => ! w.fork ), forks = this.worlds.filter( ( w ) => w.fork );
		this.rows = [];
		let y = 0;
		const add = ( label, items ) => {

			if ( ! items.length ) return;
			this.rows.push( { group: label, y, h: GROUP_H } );
			y += GROUP_H;
			for ( const w of items ) {

				this.rows.push( { w, y, h: ROW_H } );
				y += ROW_H;

			}

		};

		add( 'BUILT BY ' + String( owner ).replace( /-Lab$/i, '' ).toUpperCase(), orig );
		add( 'BROUGHT ABOARD', forks );
		this.contentH = y;
		if ( ! this.sel || ! this.worlds.some( ( w ) => w.name === this.sel ) ) this.sel = this.worlds.length ? ( orig[ 0 ] || forks[ 0 ] ).name : null;
		this.clamp();
		this.dirty = true;

	}

	select( name ) {

		if ( ! this.worlds.some( ( w ) => w.name === name ) ) return;
		this.sel = name;
		const r = this.rows.find( ( row ) => row.w && row.w.name === name );
		if ( r ) {

			const vis = LIST_BOT - LIST_TOP;
			if ( r.y < this.scroll ) this.scroll = r.y;
			else if ( r.y + r.h > this.scroll + vis ) this.scroll = r.y + r.h - vis;
			this.clamp();

		}

		this.dirty = true;

	}

	get selected() {

		return this.worlds.find( ( w ) => w.name === this.sel ) || null;

	}

	clamp() {

		this.scroll = Math.max( 0, Math.min( this.scroll, Math.max( 0, this.contentH - ( LIST_BOT - LIST_TOP ) ) ) );
		this.aScroll = Math.max( 0, Math.min( this.aScroll, Math.max( 0, this.aContentH - ( LIST_BOT - LIST_TOP ) ) ) );

	}

	wheel( dy ) {

		const before = this._scroll;
		this._scroll = before + dy;
		this.clamp();
		if ( this._scroll !== before ) this.dirty = true;

	}

	// centers in u,v of a row or a button, for the cockpit and the tests
	rowCenter( name ) {

		const r = this.rows.find( ( row ) => row.w && row.w.name === name );
		if ( ! r ) return null;
		return { u: ( LIST_X + LIST_W / 2 ) / W, v: ( LIST_TOP + r.y - this.scroll + r.h / 2 ) / H };

	}

	buttonCenter( which ) {

		const i = which === 'fly' || which === 'jump' ? 0 : 1;
		return { u: ( RLX + RW / 2 ) / W, v: ( BTN_Y[ i ] + BTN_H / 2 ) / H };

	}

	tabCenter( id ) {

		const t = TABS.find( ( x ) => x.id === id );
		return t ? { u: ( t.x + t.w / 2 ) / W, v: ( TAB_Y0 + TAB_Y1 ) / 2 / H } : null;

	}

	// an anomaly row's centre ( part 'row' ) or its JUMP / TARGET pill, in u, v ( the ANOMALIES tab, scrolled into view first )
	anomalyCenter( login, part = 'row', kind = null ) {

		const r = this.aRows.find( ( row ) => row.a && row.a.login === login && ( ! kind || row.a.kind === kind ) );
		if ( ! r ) return null;
		const vis = LIST_BOT - LIST_TOP;
		if ( r.y < this.aScroll || r.y + r.h > this.aScroll + vis ) { this.aScroll = r.y - vis / 2; this.clamp(); this.dirty = true; }
		const y = LIST_TOP + r.y - this.aScroll + r.h / 2;
		if ( part === 'row' ) return { u: ( LIST_X + 60 ) / W, v: y / H };
		const p = this._pills( r.a ).find( ( q ) => q.id === part );
		return p ? { u: ( p.x + p.w / 2 ) / W, v: y / H } : null;

	}

	probe( u, v ) {

		const x = u * W, y = v * H;
		const res = { row: - 1, btn: null, arrow: null, tab: null, pill: null, sort: false };
		if ( y >= TAB_Y0 && y <= TAB_Y1 ) {

			const t = TABS.find( ( q ) => x >= q.x && x <= q.x + q.w );
			if ( t ) res.tab = t.id;
			else if ( this.tab === 'anomalies' && x >= SORT_X1 - SORT_W && x <= SORT_X1 ) res.sort = true;

		} else if ( x >= GUT_X && x <= GUT_X + GUT_W ) {

			if ( y >= LIST_TOP && y <= LIST_TOP + 24 ) res.arrow = 'up';
			else if ( y >= LIST_BOT - 24 && y <= LIST_BOT ) res.arrow = 'down';

		} else if ( x >= LIST_X && x <= LIST_X + LIST_W && y >= LIST_TOP && y <= LIST_BOT ) {

			const ly = y - LIST_TOP + this._scroll;
			res.row = this._rows.findIndex( ( r ) => ly >= r.y && ly < r.y + r.h );
			const r = this._rows[ res.row ];
			if ( r && r.a ) { const p = this._pills( r.a ).find( ( q ) => x >= q.x && x <= q.x + q.w ); if ( p ) res.pill = p.id; }

		} else if ( x >= RLX && x <= RLX + RW ) {

			const an = this.tab === 'anomalies';
			if ( y >= BTN_Y[ 0 ] && y <= BTN_Y[ 0 ] + BTN_H ) res.btn = an ? 'jump' : 'fly';
			else if ( y >= BTN_Y[ 1 ] && y <= BTN_Y[ 1 ] + BTN_H ) res.btn = an ? 'target' : 'open';

		}

		return res;

	}

	hover( u, v ) {

		const p = this.probe( u, v );
		const rr = p.row >= 0 ? this._rows[ p.row ] : null;
		const row = rr && ( rr.w || rr.a ) ? p.row : - 1;
		const tab = p.tab || ( p.sort ? 'sort' : null );
		if ( row !== this.hoverRow || p.btn !== this.hoverBtn || p.arrow !== this.hoverArrow || tab !== this.hoverTab || p.pill !== this.hoverPill ) {

			this.hoverRow = row;
			this.hoverBtn = p.btn;
			this.hoverArrow = p.arrow;
			this.hoverTab = tab;
			this.hoverPill = p.pill;
			this.dirty = true;

		}

	}

	hit( u, v ) {

		const p = this.probe( u, v );
		if ( p.tab ) { this.setTab( p.tab ); return null; }
		if ( p.sort ) { this.aSort = this.aSort === 'size' ? 'name' : 'size'; this._anomalyRows(); this.dirty = true; return null; }
		if ( p.arrow ) {

			this.wheel( p.arrow === 'up' ? - ROW_H * 3 : ROW_H * 3 );
			return null;

		}

		if ( this.tab === 'anomalies' ) return this._hitAnomaly( p );
		if ( p.row >= 0 && this.rows[ p.row ].w ) {

			this.sel = this.rows[ p.row ].w.name;
			this.dirty = true;
			return { type: 'select', name: this.sel };

		}

		const w = this.selected;
		if ( p.btn === 'fly' && w ) return { type: 'fly', name: w.name };
		if ( p.btn === 'open' && w ) return { type: 'open', url: w.url };
		return null;

	}

	// a click on the ANOMALIES tab: a row selects ( a wormhole is selected in the app too ), JUMP jumps now, TARGET selects the
	// wormhole and lays in the course
	_hitAnomaly( p ) {

		const r = p.row >= 0 ? this.aRows[ p.row ] : null;
		let a = r && r.a ? r.a : null;
		if ( a ) { this.aSel = a.login; this.dirty = true; }
		const act = a ? p.pill : p.btn;
		if ( ! a ) a = this.anomaly;
		if ( ! a ) return null;
		if ( act === 'jump' ) return this.jumpable( a ) ? { type: 'jump', login: a.login } : null;
		if ( act === 'target' ) return a.kind === 'wormhole' && ! this.locked ? { type: 'target', name: a.name } : null;
		if ( r && r.a && a.kind === 'wormhole' && ! this.locked ) return { type: 'select', name: a.name };
		return null;

	}

	paint( ctx ) {

		ctx.fillStyle = C.housing;
		ctx.fillRect( 0, 0, W, H );
		ctx.fillStyle = C.bg;
		ctx.fillRect( LX, COL_Y, COL_W, COL_H );
		ctx.fillRect( RX, COL_Y, COL_W, COL_H );
		this.paintTabs( ctx );
		this.paintList( ctx );
		if ( this.tab === 'anomalies' ) this.paintAnomaly( ctx ); else this.paintCard( ctx );

	}

	paintList( ctx ) {

		const an = this.tab === 'anomalies', rows = this._rows, scroll = this._scroll, contentH = this._contentH;

		ctx.save();
		ctx.beginPath();
		ctx.rect( LIST_X, LIST_TOP, GUT_X - LIST_X, LIST_BOT - LIST_TOP );
		ctx.clip();
		rows.forEach( ( r, i ) => {

			const y = LIST_TOP + r.y - scroll;
			if ( y + r.h < LIST_TOP || y > LIST_BOT ) return;
			if ( r.group ) {

				text( ctx, r.group, LIST_X + 4, y + 18, { size: 12, color: C.dim, ls: 1.5 } );
				return;

			}

			if ( r.empty ) { text( ctx, this.locked ? 'none until the jump is over' : 'none in this system', LIST_X + 6, y + 16, { size: 13, color: C.dim } ); return; }
			if ( an ) { this.paintAnomalyRow( ctx, r, i, y ); return; }

			const on = r.w.name === this.sel || i === this.hoverRow;
			if ( on ) {

				ctx.fillStyle = C.selBg;
				ctx.fillRect( LIST_X, y, LIST_W, r.h );

			}

			if ( r.w.name === this.sel ) {

				ctx.fillStyle = C.text;
				ctx.fillRect( LIST_X, y, 2.5, r.h );

			}


			const lang = r.w.fork ? 'fork' : ( r.w.language || 'mixed' );
			text( ctx, lang, LIST_X + LIST_W - 4, y + 16, { size: 13.8, color: C.dim, align: 'right' } );
			ctx.font = font( 13.8 );
			const room = LIST_W - 12 - ctx.measureText( lang ).width - 12;
			text( ctx, fit( ctx, r.w.name, room ), LIST_X + 6, y + 16, { size: 13.8, color: r.w.name === this.course ? C.amber : on ? C.selText : C.text } );

		} );
		ctx.restore();

		// edge arrows and a thumb
		const can = contentH > LIST_BOT - LIST_TOP;
		for ( const dir of [ 'up', 'down' ] ) {

			const top = dir === 'up' ? LIST_TOP : LIST_BOT - 24;
			const active = can && ( dir === 'up' ? scroll > 0 : scroll < contentH - ( LIST_BOT - LIST_TOP ) );
			if ( active && this.hoverArrow === dir ) {

				ctx.fillStyle = C.selBg;
				ctx.fillRect( GUT_X, top, GUT_W, 24 );

			}

			ctx.fillStyle = active ? C.text : C.rule;
			ctx.beginPath();
			const cx = GUT_X + GUT_W / 2, cy = top + 12, d = dir === 'up' ? - 1 : 1;
			ctx.moveTo( cx - 6, cy - 3 * d ); ctx.lineTo( cx + 6, cy - 3 * d ); ctx.lineTo( cx, cy + 4 * d );
			ctx.closePath();
			ctx.save();
			ctx.fill();
			ctx.restore();

		}

		if ( can ) {

			const tTop = LIST_TOP + 30, tH = LIST_BOT - LIST_TOP - 60;
			const frac = Math.max( 0.04, ( LIST_BOT - LIST_TOP ) / contentH ), max = contentH - ( LIST_BOT - LIST_TOP );
			ctx.fillStyle = C.rule;
			ctx.fillRect( GUT_X + GUT_W / 2 - 1, tTop, 2, tH );
			ctx.fillStyle = C.ring;
			ctx.fillRect( GUT_X + GUT_W / 2 - 2, tTop + ( tH - tH * frac ) * ( scroll / max ), 4, tH * frac );

		}

	}

	// WORLDS | ANOMALIES, the active one bright and underlined; the count ( worlds ) or the sort toggle ( anomalies ) at the right
	paintTabs( ctx ) {

		for ( const t of TABS ) {

			const on = t.id === this.tab, hot = this.hoverTab === t.id;
			if ( hot && ! on ) { ctx.fillStyle = C.btnHover; ctx.fillRect( t.x - 6, TAB_Y0, t.w + 4, TAB_Y1 - TAB_Y0 ); }
			text( ctx, t.label, t.x, 40, { size: 12.5, color: on ? C.bright : C.dim, ls: 1.8 } );
			if ( on ) { ctx.fillStyle = C.amber; ctx.fillRect( t.x, 45, t.w - 8, 2 ); }

		}

		ctx.fillStyle = C.rule;
		ctx.fillRect( TABS[ 0 ].x + TABS[ 0 ].w - 4, 28, 1.2, 16 );
		const x1 = LX + COL_W - PAD;
		if ( this.tab === 'anomalies' ) {

			if ( this.hoverTab === 'sort' ) { ctx.fillStyle = C.btnHover; ctx.fillRect( SORT_X1 - SORT_W, TAB_Y0, SORT_W, TAB_Y1 - TAB_Y0 ); }
			text( ctx, `SORT ${ this.aSort === 'size' ? 'SIZE \u25BE' : 'NAME \u25B4' }`, x1 - 4, 40, { size: 12, color: C.text, align: 'right', ls: 1.2 } );

		} else text( ctx, String( this.worlds.length ), x1, 40, { size: 12.5, color: C.dim, align: 'right', ls: 1.8 } );

	}

	// a wormhole: its login, the distance and its pills; a black hole: its login, a size bar and JUMP ( HERE for the current system )
	paintAnomalyRow( ctx, r, i, y ) {

		const a = r.a, sel = a.login === this.aSel && ( ! this.anomaly || this.anomaly === a ), on = sel || i === this.hoverRow;
		if ( on ) { ctx.fillStyle = C.selBg; ctx.fillRect( LIST_X, y, LIST_W, r.h ); }
		if ( sel ) { ctx.fillStyle = C.text; ctx.fillRect( LIST_X, y, 2.5, r.h ); }
		const pills = this._pills( a );
		for ( const p of pills ) {

			const hot = i === this.hoverRow && this.hoverPill === p.id;
			const live = p.id === 'jump' ? this.jumpable( a ) : ! this.locked;
			const px = p.x, py = y + ( r.h - PILL_H ) / 2;
			ctx.fillStyle = hot && live ? C.btnHover : C.btnBg;
			ctx.fillRect( px, py, p.w, PILL_H );
			ctx.strokeStyle = ! live ? C.rule : p.id === 'jump' ? C.primaryBorder : C.btnBorder;
			ctx.lineWidth = 1;
			ctx.strokeRect( px + 0.5, py + 0.5, p.w - 1, PILL_H - 1 );
			const label = p.id === 'jump' ? ( a.here ? 'HERE' : 'JUMP' ) : 'TARGET';
			text( ctx, label, px + p.w / 2, py + 12, { size: 10, color: ! live ? C.rule : p.id === 'jump' ? C.amber : C.text, align: 'center', ls: 0.8 } );

		}

		const left = pills[ pills.length - 1 ].x - 10;
		// the meta column: a wormhole's distance, a hole's size as a short bar
		let meta = 0;
		if ( a.kind === 'wormhole' && Number.isFinite( a.distanceM ) ) {

			const d = a.distanceM, s = d < 1000 ? `${ d.toFixed( 0 ) } M` : d < 1e6 ? `${ ( d / 1000 ).toFixed( d < 1e4 ? 1 : 0 ) }k M` : `${ ( d / 1e6 ).toFixed( 1 ) }M M`;
			text( ctx, s, left, y + 16, { size: 12, color: C.dim, align: 'right' } );
			meta = 70;

		} else if ( a.kind === 'hole' ) {

			const bw = 44, bx = left - bw;
			ctx.fillStyle = C.track; ctx.fillRect( bx, y + 9, bw, 4 );
			ctx.fillStyle = a.home ? C.amber : C.ring; ctx.fillRect( bx, y + 9, Math.max( 2, bw * Math.min( 1, a.size ) ), 4 );
			meta = bw + 4;

		}

		ctx.font = font( 13.8 );
		const room = left - meta - 8 - ( LIST_X + 6 );
		const name = a.login + ( a.home ? '  (home)' : '' );
		text( ctx, fit( ctx, name, room ), LIST_X + 6, y + 16, { size: 13.8, color: a.name === this.course && a.kind === 'wormhole' ? C.amber : on ? C.selText : C.text } );

	}

	// the selected anomaly: what is on the other side, and Jump now / Target
	paintAnomaly( ctx ) {

		text( ctx, 'SELECTED', RLX, 40, { size: 12.5, color: C.dim, ls: 1.8 } );
		const a = this.anomaly;
		if ( a ) {

			const fmt = ( n ) => ( n || 0 ).toLocaleString( 'en-US' );
			ctx.font = font( 21, 500 );
			text( ctx, fit( ctx, a.login, RW ), RLX, 72, { size: 21, color: C.bright, weight: 500 } );
			text( ctx, a.kind === 'wormhole' ? 'WORMHOLE  FROM THIS SYSTEM' : a.home ? 'BLACK HOLE  HOME SYSTEM' : 'BLACK HOLE SYSTEM', RLX, 94, { size: 12.5, color: C.dim, ls: 1.2 } );
			const lines = [
				`Centre: ${ a.centre || 'unknown' }`,
				`${ a.planets ? fmt( a.planets ) + ' planets, ' : '' }${ fmt( a.fw ) } followers`,
				a.kind === 'wormhole' ? `Throat ${ Number.isFinite( a.distanceM ) ? fmt( Math.round( a.distanceM ) ) + ' M away' : 'in this system' }` : a.here ? 'You are in this system' : 'Jump straight there, no flight',
			];
			lines.forEach( ( l, k ) => text( ctx, l, RLX, 124 + k * 20, { size: 13.8, color: C.text } ) );
			ctx.fillStyle = C.rule;
			ctx.fillRect( RLX, 188, RW, 1.2 );
			text( ctx, this.locked ? 'jumps wait for the opening or the jump in progress' : 'size ' + ( a.size * 100 ).toFixed( 0 ) + ' % ( followers, log scale )', RLX, 212, { size: 13, color: C.dim } );

		}

		const can = this.jumpable( a );
		this.button( ctx, a && a.here ? 'You are here' : 'Jump now', 0, can, this.hoverBtn === 'jump' && can, ! can );
		const tg = !! a && a.kind === 'wormhole' && ! this.locked;
		this.button( ctx, a && a.kind === 'wormhole' ? 'Target & lay in course' : 'Target: wormholes only', 1, false, this.hoverBtn === 'target' && tg, ! tg );

	}

	paintCard( ctx ) {

		text( ctx, 'SELECTED', RLX, 40, { size: 12.5, color: C.dim, ls: 1.8 } );
		const w = this.selected;
		if ( w ) {

			ctx.font = font( 21, 500 );
			text( ctx, fit( ctx, w.name, RW ), RLX, 72, { size: 21, color: C.bright, weight: 500 } );
			text( ctx, `${ ( w.language || 'mixed' ).toUpperCase() }  ${ w.fork ? 'FORK' : 'ORIGINAL' }`, RLX, 94, { size: 12.5, color: C.dim, ls: 1.2 } );
			ctx.font = font( 13.8 );
			const lines = this.wrap( ctx, w.description || 'No description yet.', RW, 3 );
			lines.forEach( ( l, i ) => text( ctx, l, RLX, 124 + i * 20, { size: 13.8, color: C.text } ) );
			ctx.fillStyle = C.rule;
			ctx.fillRect( RLX, 188, RW, 1.2 );
			text( ctx, 'pushed ' + formatPushed( w.pushed ), RLX, 212, { size: 13, color: C.dim } );
			text( ctx, `orbit ${ Number( w.orbitM ).toFixed( 1 ) } M`, RLX + RW, 212, { size: 13, color: C.dim, align: 'right' } );

		}

		this.button( ctx, 'Fly there', 0, true, this.hoverBtn === 'fly' );
		this.button( ctx, 'Open on GitHub', 1, false, this.hoverBtn === 'open' );

	}

	button( ctx, label, i, primary, hot, off = false ) {

		const y = BTN_Y[ i ];
		ctx.fillStyle = hot ? C.btnHover : C.btnBg;
		ctx.fillRect( RLX, y, RW, BTN_H );
		ctx.strokeStyle = off ? C.rule : primary ? C.primaryBorder : C.btnBorder;
		ctx.lineWidth = 1.2;
		ctx.strokeRect( RLX + 0.6, y + 0.6, RW - 1.2, BTN_H - 1.2 );
		text( ctx, label, RLX + 10, y + 21, { size: 13, color: off ? C.ring : primary ? C.amber : C.text } );

	}

	wrap( ctx, str, maxW, maxLines ) {

		const words = str.split( /\s+/ ).filter( Boolean );
		const lines = [];
		let cur = '', i = 0;
		while ( i < words.length ) {

			const t = cur ? cur + ' ' + words[ i ] : words[ i ];
			if ( ! cur || ctx.measureText( t ).width <= maxW ) {

				cur = t;
				i ++;
				continue;

			}

			lines.push( cur );
			cur = '';
			if ( lines.length === maxLines ) break;

		}

		if ( cur ) lines.push( cur );
		if ( i < words.length ) lines[ maxLines - 1 ] = fit( ctx, lines[ maxLines - 1 ] + ' ' + words.slice( i ).join( ' ' ), maxW );
		return lines.slice( 0, maxLines ).map( ( l ) => fit( ctx, l, maxW ) );

	}

}
