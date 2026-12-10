// ARCHIVE: the ship's library, at the starboard glass. It keeps the record of the world the ship has selected ( a repository; a moon
// reads as its world, nothing selected reads the system's most starred ): what it is written in ( GitHub's language byte shares, in
// linguist colours ), what it is built on ( the dependencies in its manifest ), what terms it is under ( its licence file, matched to
// SPDX ), and its record: releases and their cadence, stars, forks, branches, size, first and last push, whether it is deployed. Every
// value carries where it came from ( graph, api, raw, derived ).
//
// As a holographic station it projects three panes over the desk and a keypad on the desk top:
//   STACKS   ( left wing )   the system's worlds as a catalogue: a search line ( type on the desk keys or your own keyboard ), sorted
//                            by stars, recent push or name; the cursor row and the world on file are marked; a click files a world
//   DOSSIER  ( centre )      the world on file: its name, flags, description and topics, its language spectrum, its record as tiles
//                            with their provenance, and the station's actions ( PREV, NEXT, SCAN, OPEN on github.com )
//   LINEAGE  ( right wing )  what the world comes from: its dependency tree by ecosystem, its releases on a cadence ruler, or its
//                            languages in full ( the view keys switch it )
//   KEYS     ( desk top )    a search keyboard ( letters, digits, - . _ / ) and a control cluster ( PREV NEXT SCAN OPEN, the lineage
//                            views, SORT ); a real key pressed while seated lights the same legend
//
// One model ( ArchiveScreen ) holds the station's state; the panes are thin painters over it and repaint only when what they show
// changed ( a signature per pane, checked at the station's tick ), and only while the station is active. Detail comes from
// src/science/RepoData.js ( shared with the science station's instruments ); the licence from data.license. No token, no extra calls.
//
//   config                                the projection layout for src/cockpit/Stations.js ( panes, pad, seat )
//   const st = new ArchiveStation( deck )  the model; st.screens.{ dossier, stacks, lineage, pad } ( Screen: canvas, draw, update, hover,
//                                          hit( u, v ) -> action, wheel( dy ), key( e ) -> bool ); st.keys is the pad ( light( code ) )
//   st.setActive( on ), st.update( dt )    it ticks, and its panes repaint, only while active
//   st.key( { key, code, ctrl, shift } )   the real keyboard while seated: true when taken ( Esc with an empty search line is not:
//                                          the seat stands up )
//   new ArchiveScreen( deck )              the old desk's 720 x 400 crew screen ( a miniature of the dossier ) over its own station

import { Screen, font as mono } from '../screens/theme.js';
import { CrewScreen, K as CK, W, H, text, font, fit, num, ago } from './ui.js';
import { repoInfo, requestDetail, LANG_COLOR } from '../../science/RepoData.js';
import { license } from './data.js';

// ------------------------------------------------------------------------------------------------ layout ( for the desk framework )

// Pane quads in the station's seated frame: yaw from the seated eye ( degrees, + right ), elevation of the centre ( degrees ), horizontal
// distance ( m ), width ( m ); each pane faces the eye. The wings share the dossier's pixels per metre, so text reads at one size.
// Seated eye 0.52 m over the desk top. The dossier fills the view from the chair like the holo browser's pane ( +-40 degrees from the
// eye ); the wings, 18 degrees each side of their centres at +-59, sit just outside it, a turn of the head away. Every bottom edge clears
// the desk top by 0.13 m or more, every pane stays inboard of the glass.
export const config = {
	panes: [
		{ id: 'dossier', canvas: [ 1536, 800 ], w: 1.5, yaw: 0, elev: 0, dist: 0.9 },
		{ id: 'stacks', canvas: [ 768, 800 ], w: 0.6, yaw: - 59, elev: 0, dist: 0.9 },
		{ id: 'lineage', canvas: [ 768, 800 ], w: 0.6, yaw: 59, elev: 0, dist: 0.9 },
	],
	pad: { canvas: [ 1120, 400 ], w: 0.62, reach: 0.64, x: 0, yaw: 0 },
};
export const ARCHIVE_DESK = config;

// ------------------------------------------------------------------------------------------------ the hologram's palette ( the browser's )

const P = {
	field: 'rgba(14,58,84,0.42)', chrome: 'rgba(24,86,120,0.62)', tab: 'rgba(30,104,142,0.5)', tabOn: 'rgba(40,128,170,0.78)', box: 'rgba(40,120,160,0.30)',
	boxHi: 'rgba(60,160,210,0.42)', rule: 'rgba(110,210,255,0.30)', ruleHi: 'rgba(140,225,255,0.6)', sel: 'rgba(255,193,99,0.16)',
	text: '#d4f2ff', bright: '#f2fcff', dim: '#7fb2c9', link: '#64d4ff', accent: '#8ff0ff', amber: '#ffc163', green: '#66e39a', red: '#ff8686', purple: '#c9a2ff',
};
const SANS = ( size, w = 400 ) => `${ w } ${ size }px Barlow, "Helvetica Neue", Arial, sans-serif`;
const MONO = ( size, w = 400 ) => mono( size, w );
const SRC = { api: P.green, raw: P.green, graph: P.link, derived: P.dim, inferred: P.dim };
const langColor = ( n ) => LANG_COLOR[ n ] || '#7a8a99';

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.moveTo( x + r, y ); ctx.arcTo( x + w, y, x + w, y + h, r ); ctx.arcTo( x + w, y + h, x, y + h, r ); ctx.arcTo( x, y + h, x, y, r ); ctx.arcTo( x, y, x + w, y, r );
	ctx.closePath();

}

function txt( ctx, s, x, y, { f = SANS, size = 22, w = 400, color = P.text, align = 'left', max = 0 } = {} ) {

	ctx.font = f( size, w );
	ctx.fillStyle = color;
	ctx.textAlign = align;
	ctx.fillText( max ? clip( ctx, String( s ), max ) : String( s ), x, y );
	ctx.textAlign = 'left';

}

function clip( ctx, s, max ) {

	if ( ctx.measureText( s ).width <= max ) return s;
	let lo = 0, hi = s.length;
	while ( lo < hi ) { const m = ( lo + hi + 1 ) >> 1; if ( ctx.measureText( s.slice( 0, m ) + '…' ).width <= max ) lo = m; else hi = m - 1; }
	return s.slice( 0, lo ) + '…';

}

// word wrap into at most n lines
function wrap( ctx, s, max, n ) {

	const words = String( s ).split( /\s+/ ).filter( Boolean ), out = [];
	let line = '';
	for ( const w of words ) {

		const t = line ? line + ' ' + w : w;
		if ( ctx.measureText( t ).width <= max || ! line ) line = t; else { out.push( line ); line = w; }
		if ( out.length === n ) break;

	}

	if ( out.length < n && line ) out.push( line );
	if ( out.length === n && words.join( ' ' ).length > out.join( ' ' ).length ) out[ n - 1 ] = clip( ctx, out[ n - 1 ] + ' …', max );
	return out;

}

// ------------------------------------------------------------------------------------------------ a projected pane

class HoloPane extends Screen {

	constructor( model, name, w, h, res ) {

		super( w, h, res );
		this.model = model;
		this.name = name;
		this.hits = [];
		this.hoverKey = null;
		this._sig = '';

	}

	// repaint only when what it shows changed
	refresh() {

		const s = this.model.signature( this.name ) + '|' + this.hoverKey;
		if ( s !== this._sig ) { this._sig = s; this.dirty = true; }

	}

	paint( ctx ) {

		const W = this.width, H = this.height;
		this.hits = [];
		ctx.fillStyle = P.field;
		ctx.fillRect( 0, 0, W, H );
		this.model.paintPane( this.name, ctx, this );
		ctx.strokeStyle = P.ruleHi;
		ctx.lineWidth = 2;
		ctx.strokeRect( 1, 1, W - 2, H - 2 );
		ctx.fillStyle = P.accent;
		for ( const [ x, y, sx, sy ] of [ [ 0, 0, 1, 1 ], [ W, 0, - 1, 1 ], [ 0, H, 1, - 1 ], [ W, H, - 1, - 1 ] ] ) { ctx.fillRect( x, y, sx * 34, sy * 4 ); ctx.fillRect( x, y, sx * 4, sy * 34 ); }

	}

	// a clickable region, registered while painting
	hitBox( x, y, w, h, act, key ) { this.hits.push( { x, y, w, h, act, key: key || JSON.stringify( act ) } ); return this.hoverKey === ( key || JSON.stringify( act ) ); }

	_at( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( let i = this.hits.length - 1; i >= 0; i -- ) { const h = this.hits[ i ]; if ( x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h ) return h; }
		return null;

	}

	hover( u, v ) {

		const h = u >= 0 ? this._at( u, v ) : null, k = h ? h.key : null;
		if ( k !== this.hoverKey ) { this.hoverKey = k; this.dirty = true; }

	}

	// a click: the action under it, run on the model. Always answers, so a click on the hologram never falls through
	hit( u, v ) {

		const h = this._at( u, v );
		const r = h ? this.model.act( h.act ) : null;
		this.refresh();
		return { archive: true, pane: this.name, ...( r || {} ) };

	}

	key( e ) { return this.model.key( e ); }

	// the wheel scrolls the stacks
	wheel( dy ) {

		if ( this.name !== 'stacks' || ! dy ) return;
		this.model.act( { op: 'scroll', by: Math.sign( dy ) * 3 } );

	}

	button( ctx, x, y, w, h, label, act, { size = 22, on = false, dis = false, f = SANS, w8 = 600, color } = {} ) {

		const hov = ! dis && this.hitBox( x, y, w, h, dis ? null : act, 'btn:' + label );
		if ( dis ) this.hits.pop();
		ctx.fillStyle = hov ? P.boxHi : on ? P.tabOn : P.box;
		rr( ctx, x, y, w, h, 8 ); ctx.fill();
		ctx.strokeStyle = hov || on ? P.ruleHi : P.rule; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.font = f( size, w8 ); ctx.fillStyle = dis ? 'rgba(127,178,201,0.45)' : color || ( hov ? P.bright : P.text );
		ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		ctx.fillText( label, x + w / 2, y + h / 2 + 1 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

}

// ------------------------------------------------------------------------------------------------ the projected keypad

const KU = 62, KG = 6, KX = 30, KY = 22, KR = 72; // key unit, gap, inset, row pitch
const SEARCH_ROWS = [
	[ ...'1234567890'.split( '' ).map( ( c ) => [ c, 'Digit' + c, 1 ] ), [ '⌫', 'Backspace', 1.5 ] ],
	[ ...'qwertyuiop'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ '-', 'Minus', 1 ] ],
	[ ...'asdfghjkl'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ 'enter', 'Enter', 1.86 ] ],
	[ ...'zxcvbnm'.split( '' ).map( ( c ) => [ c, 'Key' + c.toUpperCase(), 1 ] ), [ '.', 'Period', 1 ], [ '/', 'Slash', 1 ], [ '_', 'Underscore', 1 ] ],
	[ [ 'esc', 'Escape', 1.5 ], [ '', 'Space', 5.6 ], [ '▲', 'ArrowUp', 1 ], [ '▼', 'ArrowDown', 1 ] ],
];
// the control cluster: [ label, code, column, row, rows tall, tone ]
const CLUSTER = [
	[ '◀ PREV', 'ArchivePrev', 0, 0, 1 ], [ 'NEXT ▶', 'ArchiveNext', 1, 0, 1 ],
	[ 'SCAN', 'ArchiveScan', 0, 1, 1, 'amber' ], [ 'OPEN ↗', 'ArchiveOpen', 1, 1, 1 ],
	[ 'DEPS', 'ViewDeps', 0, 2, 1, 'view' ], [ 'RELEASES', 'ViewReleases', 1, 2, 1, 'view' ],
	[ 'LANGS', 'ViewLangs', 0, 3, 1, 'view' ], [ 'SORT', 'ArchiveSort', 1, 3, 1 ],
	[ 'FILE ON HELM', 'ArchiveFile', 0, 4, 1, 'wide' ],
];
const CLUSTER_X = KX + 11.5 * ( KU + KG ) + 22; // the cluster's left edge, clear of the search board's widest row
const VIEW_OF = { ViewDeps: 'deps', ViewReleases: 'releases', ViewLangs: 'langs' };

export class ArchiveKeys extends Screen {

	constructor( model, res ) {

		super( ...config.pad.canvas, res );
		this.model = model;
		this.keys = [];
		SEARCH_ROWS.forEach( ( row, r ) => {

			let x = KX + ( r === 2 ? 0.25 * KU : r === 3 ? 0.5 * KU : 0 );
			for ( const [ label, code, u ] of row ) { const w = u * KU + ( u - 1 ) * KG; this.keys.push( { label, code, x, y: KY + r * KR, w, h: KR - KG - 8 } ); x += w + KG; }

		} );
		const cx = CLUSTER_X, cw = ( this.width - 26 - cx - KG ) / 2;
		for ( const [ label, code, c, r, , tone ] of CLUSTER ) {

			const w = tone === 'wide' ? cw * 2 + KG : cw;
			this.keys.push( { label, code, x: cx + c * ( cw + KG ), y: KY + r * KR, w, h: KR - KG - 8, tone, ctl: true } );

		}

		this.lit = new Map();
		this.hoverCode = null;

	}

	light( code ) {

		if ( ! this.keys.some( ( k ) => k.code === code ) ) return;
		this.lit.set( code, 0.35 );
		this.dirty = true;

	}

	update( dt ) {

		if ( ! this.lit.size ) return;
		for ( const [ c, v ] of this.lit ) { const n = v - dt; if ( n <= 0 ) this.lit.delete( c ); else this.lit.set( c, n ); }
		this.dirty = true;

	}

	key( e ) { return this.model.key( e ); }

	keyAt( u, v ) {

		const x = u * this.width, y = v * this.height;
		for ( const k of this.keys ) if ( x >= k.x - KG / 2 && x <= k.x + k.w + KG / 2 && y >= k.y - 4 && y <= k.y + k.h + 6 ) return k;
		return null;

	}

	hover( u, v ) {

		const k = u >= 0 ? this.keyAt( u, v ) : null, c = k ? k.code : null;
		if ( c !== this.hoverCode ) { this.hoverCode = c; this.dirty = true; }

	}

	// a tap: the key goes to the model as if typed. Always answers ( a tap on the desk never zooms the view onto it )
	hit( u, v ) {

		const k = this.keyAt( u, v );
		if ( ! k ) return { archive: true, pane: 'keys' };
		this.light( k.code );
		const key = k.code === 'Space' ? ' ' : k.code === 'Underscore' ? '_' : k.label.length === 1 && ! /[⌫▲▼]/.test( k.label ) ? k.label : k.code === 'Escape' ? 'Escape' : k.code;
		const r = this.model.keyAction( { key, code: k.code, desk: true } );
		return { archive: true, pane: 'keys', code: k.code, ...( r || {} ) };

	}

	paint( ctx ) {

		const W = this.width, H = this.height, m = this.model;
		ctx.fillStyle = 'rgba(20,80,110,0.16)';
		ctx.fillRect( 0, 0, W, H );
		ctx.strokeStyle = 'rgba(120,220,255,0.45)';
		ctx.lineWidth = 2;
		ctx.strokeRect( 10, 8, W - 20, H - 16 );
		// a rule between the search board and the control cluster
		const cx = CLUSTER_X - 13;
		ctx.fillStyle = 'rgba(120,220,255,0.35)';
		ctx.fillRect( cx, 24, 2, H - 48 );
		ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		for ( const k of this.keys ) {

			const glow = ( this.lit.get( k.code ) || 0 ) / 0.35, hov = this.hoverCode === k.code;
			const on = ( k.tone === 'view' && VIEW_OF[ k.code ] === m.view );
			const amber = k.tone === 'amber';
			const base = amber ? [ 255, 180, 80 ] : [ 40, 140, 190 ];
			ctx.fillStyle = `rgba(${ base[ 0 ] + ( 255 - base[ 0 ] ) * glow * 0.7 },${ base[ 1 ] + ( 250 - base[ 1 ] ) * glow },${ base[ 2 ] + ( 255 - base[ 2 ] ) * glow },${ 0.12 + 0.55 * glow + ( hov ? 0.12 : 0 ) + ( on ? 0.24 : 0 ) })`;
			rr( ctx, k.x, k.y, k.w, k.h, 9 );
			ctx.fill();
			ctx.strokeStyle = glow > 0 || on ? 'rgba(200,250,255,0.95)' : amber ? 'rgba(255,200,120,0.7)' : hov ? 'rgba(160,235,255,0.8)' : 'rgba(110,205,245,0.55)';
			ctx.lineWidth = 2;
			ctx.stroke();
			ctx.fillStyle = glow > 0 ? '#ffffff' : amber ? '#ffd9a0' : k.ctl ? '#d8f6ff' : '#bdeeff';
			ctx.font = k.ctl ? SANS( 21, 600 ) : MONO( k.label.length > 1 ? 17 : 26, 500 );
			ctx.fillText( k.label, k.x + k.w / 2, k.y + k.h / 2 + 2 );

		}

		const sp = this.keys.find( ( k ) => k.code === 'Space' );
		ctx.font = MONO( 14, 500 ); ctx.fillStyle = 'rgba(150,220,245,0.7)';
		ctx.fillText( 'ARCHIVE  ·  SEARCH  THE  STACKS', sp.x + sp.w / 2, sp.y + sp.h / 2 + 2 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

	}

}

export const ARCHIVE_KEY_CODES = [ ...SEARCH_ROWS.flat().map( ( k ) => k[ 1 ] ), ...CLUSTER.map( ( k ) => k[ 1 ] ) ];

// ------------------------------------------------------------------------------------------------ the station ( model + old crew screen )

const SORTS = [ 'stars', 'recent', 'name' ];
const VIEWS = [ 'deps', 'releases', 'langs' ];
const ROW_H = 58, LIST_Y = 196; // the stacks' row pitch and first row

export class ArchiveStation {

	constructor( deck ) {

		this.deck = deck;
		this.hz = 3;
		this.active = false;
		this._acc = 1;
		this._asked = null;
		this.query = '';
		this.cursor = 0; // the stacks' cursor row ( in the filtered list )
		this.scroll = 0; // the stacks' first row shown
		this.sort = 'stars';
		this.view = 'deps';
		this.lastOp = null;
		this.error = null;
		this.panes = {};
		for ( const p of config.panes ) this.panes[ p.id ] = new HoloPane( this, p.id, ...p.canvas );
		this.keys = new ArchiveKeys( this );
		this.screens = { ...this.panes, pad: this.keys };
		// OPEN from a key: the url opens in a new tab inside the key's event ( a click on a pane returns { open } to the cockpit instead )
		this.openUrl = ( url ) => { if ( typeof window !== 'undefined' && window.open ) window.open( url, '_blank', 'noopener' ); };

	}

	get app() { return this.deck && this.deck.app; }

	setActive( on ) {

		on = !! on;
		if ( on === this.active ) return;
		this.active = on;
		if ( on ) { this._acc = 1; this.refresh(); }

	}

	// every frame, cheap: the keypad's glow fades; at hz ( only while active ) tick() and the panes' signatures
	update( dt ) {

		if ( ! this.active ) return;
		this.keys.update( dt );
		this._acc += dt;
		if ( this._acc < 1 / this.hz ) return;
		this._acc = 0;
		try { this.tick(); } catch ( e ) { this.error = e.message; }

	}

	// ---- data

	// the system's worlds, most starred first ( the catalogue's base order )
	worlds() {

		const w = this.app && this.app.world;
		return w && ! w.isPrologue ? w.bodies.filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && b.repo ).sort( ( a, b ) => ( b.repo.stars || b.repo.sg || 0 ) - ( a.repo.stars || a.repo.sg || 0 ) ) : [];

	}

	current() {

		const app = this.app, w = app && app.world;
		if ( ! w ) return null;
		let b = app.selected >= 0 ? w.bodies[ app.selected ] : null;
		if ( b && b.kind === 'moon' ) b = w.bodies[ b.parent ] || null;
		return b && b.repo ? b : this.worlds()[ 0 ] || null;

	}

	// the catalogue as shown: filtered by the search line ( every word must match the name, language, topics or description ), sorted
	catalogue() {

		const words = this.query.toLowerCase().split( /\s+/ ).filter( Boolean );
		let list = this.worlds();
		if ( words.length ) list = list.filter( ( b ) => {

			const r = b.repo, hay = [ r.name, r.n, r.language, r.lang, ...( r.languages || [] ), ...( r.topics || [] ), r.description, r.d ].filter( Boolean ).join( ' ' ).toLowerCase();
			return words.every( ( w ) => hay.includes( w ) );

		} );
		if ( this.sort === 'recent' ) list = list.slice().sort( ( a, b ) => ( Date.parse( b.repo.pushed ) || 0 ) - ( Date.parse( a.repo.pushed ) || 0 ) );
		else if ( this.sort === 'name' ) list = list.slice().sort( ( a, b ) => String( a.repo.name ).localeCompare( String( b.repo.name ) ) );
		return list;

	}

	tick() {

		// the record on file is fetched once it has been on screen for a tick ( RepoData keeps it, rate-limit aware )
		const b = this.current();
		if ( b && this._asked !== b.repo ) { this._asked = b.repo; requestDetail( b.repo ); }
		this.refresh();

	}

	// the holo panes repaint only when their content changed
	refresh() {

		for ( const k in this.panes ) this.panes[ k ].refresh();

	}

	// what a pane shows, as a string: equal strings, no repaint
	signature( name ) {

		const b = this.current(), info = b ? repoInfo( b.repo ) : null;
		const rec = info ? [ info.full, info.status, info.fetched, info.libs.length, info.languages.length, info.releases && info.releases.count, info.pushed && ago( info.pushed ) ].join( ',' ) : '-';
		if ( name === 'stacks' ) return [ this.query, this.cursor, this.scroll, this.sort, info && info.full, this.catalogue().length, this.worlds().length ].join( '|' );
		if ( name === 'dossier' ) { const lic = b ? license( b.repo ) : null; return [ rec, lic && lic.id, lic && lic.status, this.worlds().length, this.worlds().indexOf( b ) ].join( '|' ); }
		return [ rec, this.view ].join( '|' );

	}

	// ---- actions ( buttons, pane clicks, keys )

	act( a ) {

		if ( ! a ) return null;
		let r = null;
		if ( a.op === 'prev' || a.op === 'next' ) r = this.step( a.op === 'next' ? 1 : - 1 );
		else if ( a.op === 'scan' ) r = this.scan();
		else if ( a.op === 'open' ) r = this.open();
		else if ( a.op === 'view' ) { this.view = a.view; r = { op: 'view', view: a.view }; }
		else if ( a.op === 'sort' ) { this.sort = a.sort || SORTS[ ( SORTS.indexOf( this.sort ) + 1 ) % SORTS.length ]; this.cursor = 0; this.scroll = 0; r = { op: 'sort', sort: this.sort }; }
		else if ( a.op === 'pick' ) r = this.file( a.name );
		else if ( a.op === 'clear' ) { this.query = ''; this.cursor = 0; this.scroll = 0; r = { op: 'search', query: '' }; }
		else if ( a.op === 'scroll' ) { this.scroll = Math.max( 0, this.scroll + a.by ); r = { op: 'scroll' }; }
		if ( r ) this.lastOp = r;
		this.refresh();
		return r;

	}

	step( dir ) {

		const app = this.app, list = this.catalogue().length ? this.catalogue() : this.worlds(), b = this.current();
		if ( ! list.length || ! app || ! app.selectByName ) return null;
		const i = list.indexOf( b ), n = list[ i < 0 ? ( dir > 0 ? 0 : list.length - 1 ) : ( i + dir + list.length ) % list.length ];
		app.selectByName( n.repo.name );
		this.cursor = list.indexOf( n );
		this._follow();
		return { op: 'select', name: n.repo.name };

	}

	scan() {

		const b = this.current();
		if ( ! b ) return null;
		requestDetail( b.repo );
		license( b.repo );
		return { op: 'scan', name: b.repo.name };

	}

	open() {

		const info = this.current() ? repoInfo( this.current().repo ) : null;
		if ( ! info || ! info.full || ! /^[\w.-]+\/[\w.-]+$/.test( info.full ) ) return null;
		return { op: 'open', open: 'https://github.com/' + info.full };

	}

	file( name ) {

		const app = this.app;
		if ( ! name || ! app || ! app.selectByName ) return null;
		app.selectByName( name );
		const i = this.catalogue().findIndex( ( b ) => b.repo.name === name );
		if ( i >= 0 ) { this.cursor = i; this._follow(); }
		return { op: 'select', name };

	}

	// keep the cursor row in the stacks' window
	_follow( rows = this._rows || 9 ) {

		if ( this.cursor < this.scroll ) this.scroll = this.cursor;
		if ( this.cursor >= this.scroll + rows ) this.scroll = this.cursor - rows + 1;

	}

	// a key from the real keyboard while seated here: true when the archive took it ( Esc with an empty search line is the seat's )
	key( e ) {

		const r = this.keyAction( e );
		if ( r && r.open ) this.openUrl( r.open );
		return !! r;

	}

	// a key from the real keyboard or the desk: { key, code, ctrl, shift } -> { op, ... } or null
	keyAction( e ) {

		const code = e.code || '', k = e.key;
		if ( ! e.desk ) this.keys.light( code === 'Minus' && e.shift ? 'Underscore' : code );
		let r = null;
		const list = this.catalogue();
		if ( code === 'ArchivePrev' || ( code === 'ArrowLeft' && ! this.query ) || code === 'BracketLeft' ) r = this.act( { op: 'prev' } );
		else if ( code === 'ArchiveNext' || ( code === 'ArrowRight' && ! this.query ) || code === 'BracketRight' ) r = this.act( { op: 'next' } );
		else if ( code === 'ArchiveScan' || ( code === 'Enter' && e.ctrl ) ) r = this.act( { op: 'scan' } );
		else if ( code === 'ArchiveOpen' ) r = this.act( { op: 'open' } );
		else if ( code === 'ArchiveSort' ) r = this.act( { op: 'sort' } );
		else if ( VIEW_OF[ code ] ) r = this.act( { op: 'view', view: VIEW_OF[ code ] } );
		else if ( code === 'Tab' ) r = this.act( { op: 'view', view: VIEWS[ ( VIEWS.indexOf( this.view ) + ( e.shift ? VIEWS.length - 1 : 1 ) ) % VIEWS.length ] } );
		else if ( code === 'ArchiveFile' || code === 'Enter' ) { const b = list[ Math.min( this.cursor, list.length - 1 ) ]; r = b ? this.act( { op: 'pick', name: b.repo.name } ) : null; }
		else if ( code === 'ArrowDown' || code === 'ArrowUp' ) {

			this.cursor = Math.max( 0, Math.min( list.length - 1, this.cursor + ( code === 'ArrowDown' ? 1 : - 1 ) ) );
			this._follow();
			r = { op: 'cursor', cursor: this.cursor };

		} else if ( code === 'Escape' ) {

			if ( ! this.query ) return null;
			r = this.act( { op: 'clear' } );

		} else if ( code === 'Backspace' ) {

			this.query = this.query.slice( 0, - 1 );
			this.cursor = 0; this.scroll = 0;
			r = { op: 'search', query: this.query };

		} else if ( ! e.ctrl && ! e.meta && typeof k === 'string' && k.length === 1 && /[\w .\-/]/.test( k ) && this.query.length < 40 ) {

			if ( k === ' ' && ( ! this.query || this.query.endsWith( ' ' ) ) ) return { op: 'search', query: this.query };
			this.query += k.toLowerCase();
			this.cursor = 0; this.scroll = 0;
			r = { op: 'search', query: this.query };

		}

		if ( r ) this.lastOp = r;
		this.refresh();
		return r;

	}

	// ---- painting

	paintPane( name, ctx, pane ) {

		if ( name === 'stacks' ) this.paintStacks( ctx, pane );
		else if ( name === 'dossier' ) this.paintDossier( ctx, pane );
		else this.paintLineage( ctx, pane );

	}

	// a pane's header strip: the section's name, a subtitle, a status at the right
	head( ctx, pane, title, sub, status ) {

		const W = pane.width;
		ctx.fillStyle = P.chrome;
		ctx.fillRect( 0, 0, W, 62 );
		ctx.fillStyle = P.accent;
		ctx.fillRect( 0, 0, 6, 62 );
		txt( ctx, title, 26, 42, { f: MONO, size: 26, w: 600, color: P.accent } );
		ctx.font = MONO( 26, 600 );
		const tw = ctx.measureText( title ).width + 44;
		if ( sub ) txt( ctx, sub, tw, 41, { size: 22, color: P.text, max: W - tw - ( status ? 260 : 24 ) } );
		if ( status ) txt( ctx, status[ 0 ], W - 22, 40, { f: MONO, size: 17, w: 500, color: status[ 1 ], align: 'right' } );
		ctx.fillStyle = P.ruleHi;
		ctx.fillRect( 0, 62, W, 2 );

	}

	paintStacks( ctx, pane ) {

		const W = pane.width, H = pane.height, list = this.catalogue(), all = this.worlds(), cur = this.current();
		this.head( ctx, pane, 'STACKS', this.app && this.app.world && ! this.app.world.isPrologue ? this.app.world.login : '', [ `${ list.length } / ${ all.length }`, P.dim ] );

		// the search line
		const sy = 84;
		ctx.fillStyle = 'rgba(8,40,60,0.55)';
		rr( ctx, 22, sy, W - 44, 56, 28 ); ctx.fill();
		ctx.strokeStyle = this.query ? P.ruleHi : P.rule; ctx.lineWidth = 2; ctx.stroke();
		txt( ctx, '⌕', 46, sy + 39, { size: 30, color: P.accent } );
		if ( this.query ) {

			txt( ctx, this.query, 82, sy + 38, { f: MONO, size: 24, w: 500, color: P.bright, max: W - 200 } );
			ctx.font = MONO( 24, 500 );
			const cx = 82 + Math.min( W - 200, ctx.measureText( this.query ).width ) + 4;
			ctx.fillStyle = P.accent; ctx.fillRect( cx, sy + 14, 3, 30 );
			pane.button( ctx, W - 104, sy + 10, 70, 36, 'esc', { op: 'clear' }, { size: 18, f: MONO, w8: 500 } );

		} else txt( ctx, 'type to search the stacks', 82, sy + 37, { size: 22, color: P.dim } );

		// the sort chips
		const cy = 152;
		txt( ctx, 'SORT', 26, cy + 26, { f: MONO, size: 15, color: P.dim } );
		SORTS.forEach( ( s, i ) => pane.button( ctx, 84 + i * 118, cy, 110, 36, s === 'stars' ? '★ stars' : s === 'recent' ? 'recent' : 'a–z', { op: 'sort', sort: s }, { size: 19, on: this.sort === s } ) );

		// the rows
		const rows = Math.floor( ( H - LIST_Y - 52 ) / ROW_H );
		this._rows = rows;
		this.scroll = Math.max( 0, Math.min( this.scroll, Math.max( 0, list.length - rows ) ) );
		if ( ! list.length ) txt( ctx, all.length ? 'nothing in the stacks matches' : 'no worlds on file in this system', W / 2, LIST_Y + 90, { size: 22, color: P.dim, align: 'center' } );
		list.slice( this.scroll, this.scroll + rows ).forEach( ( b, j ) => {

			const i = this.scroll + j, y = LIST_Y + 12 + j * ROW_H, r = b.repo, on = b === cur, hov = pane.hitBox( 18, y, W - 36, ROW_H - 4, { op: 'pick', name: r.name }, 'row:' + r.name );
			if ( on || hov || i === this.cursor ) { ctx.fillStyle = on ? P.sel : hov ? P.boxHi : P.box; rr( ctx, 18, y, W - 36, ROW_H - 4, 8 ); ctx.fill(); }
			if ( i === this.cursor ) { ctx.strokeStyle = P.ruleHi; ctx.lineWidth = 1.5; rr( ctx, 18, y, W - 36, ROW_H - 4, 8 ); ctx.stroke(); }
			if ( on ) { ctx.fillStyle = P.amber; ctx.fillRect( 18, y + 6, 5, ROW_H - 16 ); }
			const lang = r.language || r.lang || ( r.languages && r.languages[ 0 ] );
			ctx.fillStyle = langColor( lang ); ctx.beginPath(); ctx.arc( 44, y + 21, 7, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, r.name, 62, y + 29, { size: 25, w: on ? 600 : 500, color: on ? P.amber : P.bright, max: W - 260 } );
			txt( ctx, `★ ${ num( r.stars ?? r.sg ?? 0 ) }`, W - 36, y + 28, { f: MONO, size: 18, color: P.text, align: 'right' } );
			const pushed = Date.parse( r.pushed );
			txt( ctx, [ lang || '', b.kind === 'fork' || r.fork ? 'fork' : '', Number.isFinite( pushed ) ? 'pushed ' + ago( pushed ) + ' ago' : '' ].filter( Boolean ).join( '  ·  ' ), 62, y + 49, { size: 16, color: P.dim, max: W - 110 } );

		} );

		// the scroll arrows and the cursor's hint
		if ( list.length > rows ) {

			pane.button( ctx, W - 132, H - 46, 52, 34, '▲', { op: 'scroll', by: - rows + 1 }, { size: 16, dis: this.scroll === 0 } );
			pane.button( ctx, W - 74, H - 46, 52, 34, '▼', { op: 'scroll', by: rows - 1 }, { size: 16, dis: this.scroll + rows >= list.length } );

		}

		txt( ctx, '▲▼ cursor · enter files it at the helm', 24, H - 22, { f: MONO, size: 14, color: P.dim } );

	}

	paintDossier( ctx, pane ) {

		const W = pane.width, H = pane.height, b = this.current(), info = b ? repoInfo( b.repo ) : null, list = this.worlds();
		const status = ! info ? [ 'NO RECORD', P.dim ] : info.fetched ? [ '● FULL RECORD', P.green ] : [ '● ' + String( info.status ).toUpperCase(), info.status === 'rate limited' ? P.amber : P.link ];
		this.head( ctx, pane, 'DOSSIER', info ? info.full || info.name : 'library record', status );

		// the action bar along the foot
		const fy = H - 74, i = list.indexOf( b );
		ctx.fillStyle = P.chrome; ctx.fillRect( 0, fy - 14, W, 88 );
		ctx.fillStyle = P.rule; ctx.fillRect( 0, fy - 14, W, 2 );
		pane.button( ctx, 26, fy, 120, 50, '◀ PREV', { op: 'prev' }, { size: 22, dis: list.length < 2 } );
		pane.button( ctx, 156, fy, 120, 50, 'NEXT ▶', { op: 'next' }, { size: 22, dis: list.length < 2 } );
		pane.button( ctx, 296, fy, 150, 50, 'SCAN', { op: 'scan' }, { size: 22, dis: ! info, on: info && ! info.fetched, color: info && ! info.fetched ? P.amber : null } );
		pane.button( ctx, W - 284, fy, 258, 50, 'Open on github.com ↗', { op: 'open' }, { size: 22, dis: ! info || ! info.full } );
		txt( ctx, list.length && i >= 0 ? `world ${ i + 1 } of ${ list.length }` : '', 470, fy + 33, { f: MONO, size: 18, color: P.dim } );

		if ( ! info ) { txt( ctx, 'No world on file: select one at the helm, on SURVEY, or in the stacks', W / 2, 360, { size: 28, color: P.dim, align: 'center' } ); return; }

		// title block
		const X = 44;
		ctx.font = SANS( 56, 600 );
		const name = clip( ctx, info.name, W - 420 );
		txt( ctx, name, X, 136, { size: 56, w: 600, color: P.bright } );
		let tx = X + ctx.measureText( name ).width + 20;
		for ( const [ t, c ] of [ [ info.fork ? 'FORK' : null, P.purple ], [ info.archived ? 'ARCHIVED' : null, P.amber ], [ info.deployed ? 'DEPLOYED' : null, P.green ] ] ) {

			if ( ! t ) continue;
			ctx.font = MONO( 16, 600 );
			const tw = ctx.measureText( t ).width + 26;
			ctx.strokeStyle = c; ctx.lineWidth = 2; rr( ctx, tx, 104, tw, 34, 17 ); ctx.stroke();
			txt( ctx, t, tx + 13, 127, { f: MONO, size: 16, w: 600, color: c } );
			tx += tw + 10;

		}

		// the stars at the right, large
		txt( ctx, '★ ' + num( info.stars ), W - 44, 132, { size: 44, w: 600, color: P.amber, align: 'right' } );

		ctx.font = SANS( 26 );
		wrap( ctx, info.description || 'no description on file', W - 2 * X, 2 ).forEach( ( l, k ) => txt( ctx, l, X, 182 + k * 34, { size: 26, color: info.description ? P.text : P.dim } ) );
		let cx = X;
		for ( const t of ( info.topics || [] ).slice( 0, 10 ) ) {

			ctx.font = SANS( 19, 500 );
			const tw = ctx.measureText( t ).width + 30;
			if ( cx + tw > W - X ) break;
			ctx.fillStyle = 'rgba(60,160,210,0.32)'; rr( ctx, cx, 238, tw, 34, 17 ); ctx.fill();
			txt( ctx, t, cx + 15, 261, { size: 19, w: 500, color: P.link } );
			cx += tw + 10;

		}

		// the language spectrum
		const ly = 300, bw = W - 2 * X;
		let x = X;
		ctx.save(); rr( ctx, X, ly, bw, 16, 8 ); ctx.clip();
		for ( const l of info.languages ) { const w = bw * l.share; ctx.fillStyle = langColor( l.name ); ctx.fillRect( x, ly, Math.max( 2, w - 2 ), 16 ); x += w; }
		ctx.restore();
		x = X;
		for ( const l of info.languages.slice( 0, 6 ) ) {

			const label = `${ l.name } ${ ( l.share * 100 ).toFixed( l.share < 0.1 ? 1 : 0 ) }%`;
			ctx.font = SANS( 20, 500 );
			const lw = ctx.measureText( label ).width;
			if ( x + lw + 40 > W - X ) break;
			ctx.fillStyle = langColor( l.name ); ctx.beginPath(); ctx.arc( x + 8, ly + 42, 7, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, label, x + 22, ly + 49, { size: 20, w: 500, color: P.text } );
			x += lw + 52;

		}

		if ( info.languages[ 0 ] ) txt( ctx, info.languages[ 0 ].src, W - X, ly + 48, { f: MONO, size: 15, color: SRC[ info.languages[ 0 ].src ] || P.dim, align: 'right' } );

		// the record: two rows of five tiles
		const lic = license( b.repo ), rel = info.releases;
		const cells = [
			[ 'LICENCE', lic.id ? lic.id === 'none' ? 'none' : lic.id : lic.status === 'error' ? '?' : '…', lic.id ? 'raw' : '--' ],
			[ 'RELEASES', rel ? String( rel.count ) + ( rel.count >= 30 ? '+' : '' ) : info.fetched ? '0' : '--', rel ? 'api' : '--' ],
			[ 'LATEST', rel && rel.tag ? rel.tag : '--', rel ? 'api' : '--' ],
			[ 'CADENCE', rel && rel.cadenceDays ? Math.round( rel.cadenceDays ) + ' d' : '--', rel && rel.cadenceDays ? 'derived' : '--' ],
			[ 'FORKS', num( info.forks ), info.forks == null ? '--' : 'graph' ],
			[ 'BRANCHES', num( info.branches ), info.branches == null ? '--' : 'graph' ],
			[ 'SIZE', info.sizeKB == null ? '--' : info.sizeKB > 1024 ? ( info.sizeKB / 1024 ).toFixed( 1 ) + ' MB' : info.sizeKB + ' KB', info.sizeKB == null ? '--' : 'graph' ],
			[ 'PUSHED', info.pushed ? ago( info.pushed ) + ' ago' : '--', info.pushed ? 'graph' : '--' ],
			[ 'CREATED', info.created ? new Date( info.created ).toISOString().slice( 0, 10 ) : '--', info.created ? 'graph' : '--' ],
			[ 'DEPENDS ON', String( info.libs.length ), info.libs.length ? info.libs[ 0 ].src || 'raw' : '--' ],
		];
		const tw = ( W - 2 * X - 4 * 14 ) / 5, th = 112;
		cells.forEach( ( [ k, v, s ], n ) => {

			const tx = X + ( n % 5 ) * ( tw + 14 ), ty = 380 + Math.floor( n / 5 ) * ( th + 14 );
			ctx.fillStyle = P.box; rr( ctx, tx, ty, tw, th, 10 ); ctx.fill();
			ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5; ctx.stroke();
			txt( ctx, k, tx + 18, ty + 32, { f: MONO, size: 16, w: 500, color: P.dim } );
			txt( ctx, v, tx + 18, ty + 84, { size: 38, w: 600, color: v === '--' || v === '…' ? P.dim : P.bright, max: tw - 36 } );
			if ( s !== '--' ) txt( ctx, s, tx + tw - 16, ty + 32, { f: MONO, size: 14, color: SRC[ s ] || P.dim, align: 'right' } );

		} );

		// where each value came from, and the world's own page
		let gx = X;
		for ( const [ k, c, what ] of [ [ 'api', P.green, 'GitHub API' ], [ 'raw', P.green, 'repository files' ], [ 'graph', P.link, 'the ship\'s chart' ], [ 'derived', P.dim, 'worked out here' ] ] ) {

			ctx.fillStyle = c; ctx.beginPath(); ctx.arc( gx + 6, 650, 6, 0, Math.PI * 2 ); ctx.fill();
			txt( ctx, k, gx + 20, 657, { f: MONO, size: 16, w: 500, color: c } );
			ctx.font = MONO( 16, 500 );
			const kw = ctx.measureText( k ).width;
			txt( ctx, what, gx + 28 + kw, 657, { size: 19, color: P.dim } );
			ctx.font = SANS( 19 );
			gx += 28 + kw + ctx.measureText( what ).width + 30;

		}

		if ( info.homepage ) txt( ctx, '⌂ ' + info.homepage.replace( /^https?:\/\//, '' ), W - X, 657, { size: 19, color: P.link, align: 'right', max: W - gx - X } );

	}

	paintLineage( ctx, pane ) {

		const W = pane.width, H = pane.height, b = this.current(), info = b ? repoInfo( b.repo ) : null;
		this.head( ctx, pane, 'LINEAGE', '', null );
		// the view tabs in the header
		VIEWS.forEach( ( v, i ) => pane.button( ctx, 196 + i * 186, 12, 176, 40, v === 'deps' ? 'DEPS' : v === 'releases' ? 'RELEASES' : 'LANGS', { op: 'view', view: v }, { size: 19, on: this.view === v } ) );
		if ( ! info ) { txt( ctx, 'no world on file', W / 2, 360, { size: 24, color: P.dim, align: 'center' } ); return; }
		if ( this.view === 'deps' ) this.paintDeps( ctx, pane, info );
		else if ( this.view === 'releases' ) this.paintReleases( ctx, pane, info );
		else this.paintLangs( ctx, pane, info );

	}

	// the dependency tree: the world at the root, a branch per ecosystem, a leaf per package ( dev ones dimmed )
	paintDeps( ctx, pane, info ) {

		const W = pane.width, H = pane.height, libs = info.libs;
		txt( ctx, info.manifest ? 'from ' + info.manifest : libs.length ? 'inferred from the graph' : '', 26, 98, { f: MONO, size: 16, color: SRC[ info.libSrc ] || P.dim, max: W - 52 } );
		if ( ! libs.length ) { txt( ctx, info.fetched ? 'no manifest found' : 'awaiting scan', W / 2, 360, { size: 24, color: P.dim, align: 'center' } ); return; }
		const groups = new Map();
		for ( const l of libs ) { const e = l.eco || 'other'; if ( ! groups.has( e ) ) groups.set( e, [] ); groups.get( e ).push( l ); }
		for ( const g of groups.values() ) g.sort( ( a, c ) => ( a.dev ? 1 : 0 ) - ( c.dev ? 1 : 0 ) || ( c.weight || 0 ) - ( a.weight || 0 ) );
		// root node
		const rx = 40, ry = 136;
		ctx.fillStyle = P.accent; ctx.beginPath(); ctx.arc( rx, ry, 10, 0, Math.PI * 2 ); ctx.fill();
		txt( ctx, info.name, rx + 22, ry + 8, { size: 24, w: 600, color: P.bright, max: W - 120 } );
		const maxRows = Math.floor( ( H - 190 ) / 34 );
		let y = ry + 46, shown = 0;
		const trunkTop = ry + 10;
		let trunkBottom = trunkTop;
		for ( const [ eco, g ] of groups ) {

			if ( shown >= maxRows - 1 ) break;
			const ex = rx + 34;
			ctx.strokeStyle = P.ruleHi; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo( rx, y - 8 ); ctx.lineTo( ex - 8, y - 8 ); ctx.stroke();
			trunkBottom = y - 8;
			ctx.fillStyle = P.link; ctx.fillRect( ex - 8, y - 14, 12, 12 );
			txt( ctx, `${ eco }  ·  ${ g.length }`, ex + 12, y, { f: MONO, size: 18, w: 600, color: P.link } );
			y += 34; shown ++;
			const leafTop = y - 30;
			let leafBottom = leafTop;
			for ( const l of g ) {

				if ( shown >= maxRows ) break;
				const lx = ex + 30;
				ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5;
				ctx.beginPath(); ctx.moveTo( ex - 2, y - 8 ); ctx.lineTo( lx - 6, y - 8 ); ctx.stroke();
				leafBottom = y - 8;
				ctx.fillStyle = l.dev ? P.dim : langColor( info.language ); ctx.beginPath(); ctx.arc( lx, y - 8, 5, 0, Math.PI * 2 ); ctx.fill();
				txt( ctx, l.name, lx + 14, y, { size: 21, w: 500, color: l.dev ? P.dim : P.bright, max: W - lx - 110 } );
				txt( ctx, ( l.dev ? 'dev · ' : '' ) + ( l.src || '' ), W - 26, y, { f: MONO, size: 14, color: l.dev ? P.dim : SRC[ l.src ] || P.dim, align: 'right' } );
				y += 34; shown ++;

			}

			ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.moveTo( ex - 2, leafTop ); ctx.lineTo( ex - 2, leafBottom ); ctx.stroke();
			y += 6;

		}

		ctx.strokeStyle = P.ruleHi; ctx.lineWidth = 2;
		ctx.beginPath(); ctx.moveTo( rx, trunkTop ); ctx.lineTo( rx, trunkBottom ); ctx.stroke();
		const more = libs.length - Math.max( 0, shown - groups.size );
		if ( shown >= maxRows && more > 0 ) txt( ctx, `+${ more } more in the manifest`, W - 26, H - 26, { f: MONO, size: 16, color: P.dim, align: 'right' } );

	}

	// the releases: count, latest tag and its age, and a cadence ruler ( the last thirty at the measured interval, derived )
	paintReleases( ctx, pane, info ) {

		const W = pane.width, rel = info.releases;
		if ( ! rel ) { txt( ctx, info.fetched ? 'no releases published' : 'awaiting scan', W / 2, 360, { size: 24, color: P.dim, align: 'center' } ); return; }
		txt( ctx, 'LATEST', 30, 116, { f: MONO, size: 16, color: P.dim } );
		txt( ctx, rel.tag || '--', 30, 166, { size: 46, w: 600, color: P.bright, max: W - 60 } );
		txt( ctx, rel.last ? 'published ' + ago( typeof rel.last === 'number' ? rel.last : Date.parse( rel.last ) ) + ' ago' : '', 30, 202, { size: 22, color: P.text } );
		const stat = ( x, k, v, s ) => { txt( ctx, k, x, 260, { f: MONO, size: 16, color: P.dim } ); txt( ctx, v, x, 306, { size: 38, w: 600, color: P.bright } ); txt( ctx, s, x, 332, { f: MONO, size: 14, color: SRC[ s ] || P.dim } ); };
		stat( 30, 'RELEASES', String( rel.count ) + ( rel.count >= 30 ? '+' : '' ), 'api' );
		stat( 260, 'CADENCE', rel.cadenceDays ? Math.round( rel.cadenceDays ) + ' d' : '--', 'derived' );
		stat( 500, 'PER YEAR', rel.cadenceDays ? ( 365 / rel.cadenceDays ).toFixed( rel.cadenceDays > 36 ? 1 : 0 ) : '--', 'derived' );
		// the ruler: now at the right, a tick per release back from the latest at the measured cadence ( derived ), the latest amber
		const x0 = 30, x1 = W - 30, ry = 470, last = ( typeof rel.last === 'number' ? rel.last : Date.parse( rel.last ) ) || null, now = Date.now();
		const span = rel.cadenceDays && last ? Math.max( ( now - last ) / 864e5 + rel.cadenceDays * Math.min( 30, rel.count ), 30 ) : 365;
		txt( ctx, 'RELEASE RULER', x0, 384, { f: MONO, size: 16, color: P.dim } );
		ctx.fillStyle = P.ruleHi; ctx.fillRect( x0, ry, x1 - x0, 2 );
		for ( let k = 0; k <= 4; k ++ ) ctx.fillRect( x0 + ( x1 - x0 ) * k / 4 - 1, ry, 2, 10 );
		txt( ctx, 'now', x1, ry + 36, { f: MONO, size: 15, color: P.dim, align: 'right' } );
		txt( ctx, Math.round( span ) + ' d ago', x0, ry + 36, { f: MONO, size: 15, color: P.dim } );
		if ( last ) for ( let n = Math.min( 30, rel.count ) - 1; n >= 0; n -- ) {

			const d = ( now - last ) / 864e5 + n * ( rel.cadenceDays || 0 ), x = x1 - ( x1 - x0 ) * d / span;
			if ( x < x0 ) continue;
			ctx.fillStyle = n ? P.link : P.amber;
			ctx.fillRect( x - 2, ry - ( n ? 44 : 70 ), 4, n ? 44 : 70 );

		}

		if ( last && rel.tag ) txt( ctx, rel.tag, Math.max( x0, x1 - ( x1 - x0 ) * ( now - last ) / 864e5 / span ), ry - 80, { f: MONO, size: 16, w: 600, color: P.amber, align: 'right' } );
		// when the next is due, at that cadence
		if ( last && rel.cadenceDays && rel.count >= 3 ) {

			const due = ( last + rel.cadenceDays * 864e5 - now ) / 864e5;
			txt( ctx, 'NEXT EXPECTED', x0, 580, { f: MONO, size: 16, color: P.dim } );
			txt( ctx, due > 0 ? 'in ~' + Math.max( 1, Math.round( due ) ) + ' d' : Math.round( - due ) + ' d overdue', x0, 626, { size: 38, w: 600, color: due > 0 ? P.bright : P.amber } );
			txt( ctx, 'derived', x0, 652, { f: MONO, size: 14, color: P.dim } );

		}

		txt( ctx, 'ticks: the measured cadence back from the latest ( derived )', x0, 760, { f: MONO, size: 14, color: P.dim } );

	}

	// the languages in full: a bar each, with share and provenance
	paintLangs( ctx, pane, info ) {

		const W = pane.width;
		const langs = info.languages;
		if ( ! langs.length ) { txt( ctx, 'no languages on file', W / 2, 360, { size: 24, color: P.dim, align: 'center' } ); return; }
		langs.slice( 0, 12 ).forEach( ( l, i ) => {

			const y = 112 + i * 52, bw = ( W - 60 ) * l.share;
			txt( ctx, l.name, 30, y + 18, { size: 23, w: 500, color: P.bright, max: W - 220 } );
			txt( ctx, ( l.share * 100 ).toFixed( l.share < 0.1 ? 1 : 0 ) + '%', W - 30, y + 18, { f: MONO, size: 19, color: P.text, align: 'right' } );
			ctx.fillStyle = 'rgba(40,120,160,0.25)'; ctx.fillRect( 30, y + 28, W - 60, 10 );
			ctx.fillStyle = langColor( l.name ); ctx.fillRect( 30, y + 28, Math.max( 3, bw ), 10 );
			txt( ctx, l.src, W - 120, y + 18, { f: MONO, size: 13, color: SRC[ l.src ] || P.dim, align: 'right' } );

		} );

	}

}

// The old desk's 720 x 400 crew screen, until the projected desk replaces it: the dossier in miniature, PREV / NEXT / SCAN
export class ArchiveScreen extends CrewScreen {

	constructor( deck, station = new ArchiveStation( deck ) ) {

		super( deck, 'ARCHIVE', 3 );
		this.station = station;
		this.btn( 'prev', 10, H - 32, 44, 24, '◀', { size: 10 } );
		this.btn( 'next', 58, H - 32, 44, 24, '▶', { size: 10 } );
		this.btn( 'scan', 106, H - 32, 70, 24, 'SCAN', { size: 9, primary: true } );

	}

	setActive( on ) { super.setActive( on ); this.station.setActive( on ); }
	update( dt ) { super.update( dt ); this.station.update( dt ); }
	worlds() { return this.station.worlds(); }
	current() { return this.station.current(); }
	press( btn ) { return btn ? this.station.act( { op: btn.id } ) : null; }

	body( ctx ) {

		const d = this.station.panes.dossier;
		d.refresh();
		d.draw();
		const b = this.current(), list = this.worlds();
		this.button( 'prev' ).disabled = this.button( 'next' ).disabled = list.length < 2;
		this.button( 'scan' ).disabled = ! b || repoInfo( b.repo ).fetched;
		const dh = H - 74, dw = dh * d.width / d.height;
		ctx.drawImage( d.canvas, 0, 0, d.canvas.width, d.canvas.height, ( W - dw ) / 2, 34, dw, dh );
		this.header( ctx, '', null );
		text( ctx, list.length ? `world ${ list.indexOf( b ) + 1 } of ${ list.length } in ${ this.app.world.login }` : '', 186, H - 16, { size: 9, color: CK.dim } );

	}

}

export { fit, font };
