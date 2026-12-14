import { Screen } from './screens/theme.js';
import { loadGhzRack, loadSnapshot } from './GhzRackData.js';

// ghzgod's rack: the front of the forward systems cabinet in the aft bay, drawn after his splash page ( https://ghzgod.github.io/ ),
// where each of his projects is a server in a rack called GHZ-01. A tribute in his visual language: the dot-matrix status display,
// the PDU, the network switch with its patch cables, one server per project ( screenshot, Doto name, VT323 description, fans,
// PWR / ID LEDs and two ports ), the Unraid plugin NAS and his ID card as a nameplate. Fonts VT323, Doto and Archivo, accent #6aa2e2.
//
// The canvas is 1 px per millimetre of the cabinet face. A static layer is painted once per data / image / font change; each
// repaint copies it and adds the blinking LEDs, the hover highlight and the open detail panel. LEDs blink only while the player
// stands near ( Cockpit sets .near ), four times a second, so the rack costs nothing from the seat.
//
// The data is read live from his page on wake() ( the first stand-up from the seat ), cached for the tab, with the bundled
// snapshot shown first and kept when the page cannot be read ( GhzRackData ).
//
// The same screen draws a second rack ( RAMNET-01, the owner's own, beside his ): new GhzRackScreen( options ) changes the loaders,
// the labels and the accent ( every blue turned to its hue: GHZ_OPTIONS ). With no options it is ghzgod's rack, pixel for pixel.

export const GHZ_W = 900, GHZ_H = 2120; // px = mm of the face ( 0.90 x 2.12 m )
const ACC = '#6aa2e2', OK = '#43c486', IDB = '#5aa8ff', AMBER = '#e7a740', BAD = '#e5534b';
const INK = '#e9edf2', INK2 = '#9ba6b4', FG2 = '#c4ccd6', LINE = '#29313c';
const LCD1 = '#9cc8f6', LCD2 = '#73a5dd', GLOW = 'rgba(82,142,220,.6)';
const POST = 40, TOP = 40, FOOT = 24, NU = 46;
const U = ( GHZ_H - TOP - FOOT ) / NU;
const X0 = POST, X1 = GHZ_W - POST; // unit span ( ears included )
// rack positions in U from the top of the bay
const L = { oled: [ 0, 4 ], pdu: [ 4, 1 ], sw: [ 5, 2 ], plate: [ 7, 1 ], servers: [ 8, 21 ], vent: [ 29, 1 ], nas: [ 30, 8 ], id: [ 38, 7 ], blank: [ 45, 1 ] };
const yU = ( u ) => TOP + u * U;
const SRV_U = 3;
const CABLE = [ '#7fb3c9', '#6f9ee0', '#8f86d8', '#6fb0b8', '#7c97dc', '#9a8bd6', '#76a9cf', '#86a0c8' ];
const VT = ( s ) => `${ s }px VT323, monospace`;
const DOTO = ( s ) => `800 ${ s }px Doto, monospace`;
const ARC = ( s, w = 400 ) => `${ w } ${ s }px Archivo, system-ui, sans-serif`;

let fontsP = null;
function loadFonts() {

	if ( fontsP ) return fontsP;
	if ( typeof FontFace === 'undefined' || typeof document === 'undefined' ) return ( fontsP = Promise.resolve( false ) );
	const face = ( fam, file, desc ) => new FontFace( fam, `url(./fonts/${ file })`, desc ).load().then( ( f ) => { document.fonts.add( f ); return true; }, () => false );
	fontsP = Promise.all( [ face( 'VT323', 'VT323-400.woff2' ), face( 'Doto', 'Doto-800.woff2', { weight: '800' } ), face( 'Archivo', 'Archivo-var.woff2', { weight: '100 900' } ) ] );
	return fontsP;

}

// an image from his site ( CORS: the canvas stays clean for the GPU upload ), else the bundled copy
async function loadImage( remote, local, localFirst ) {

	const urls = ( localFirst ? [ local, remote ] : [ remote, local ] ).filter( Boolean );
	for ( const u of urls ) {

		try {

			const href = typeof document !== 'undefined' ? new URL( u, document.baseURI ).href : u;
			const r = await fetch( href, { mode: 'cors', credentials: 'omit' } );
			if ( ! r.ok ) continue;
			return await createImageBitmap( await r.blob() );

		} catch { /* next */ }

	}
	return null;

}

function rr( ctx, x, y, w, h, r ) {

	ctx.beginPath();
	ctx.roundRect( x, y, w, h, r );

}

function wrap( ctx, str, maxW, maxLines ) {

	const words = String( str ).split( /\s+/ ), lines = [];
	let line = '';
	for ( const w of words ) {

		const t = line ? line + ' ' + w : w;
		if ( ctx.measureText( t ).width <= maxW || ! line ) line = t; else { lines.push( line ); line = w; }

	}
	if ( line ) lines.push( line );
	if ( lines.length > maxLines ) {

		lines.length = maxLines;
		let l = lines[ maxLines - 1 ];
		while ( l && ctx.measureText( l + '…' ).width > maxW ) l = l.slice( 0, - 1 );
		lines[ maxLines - 1 ] = l + '…';

	}
	return lines;

}

const fmtK = ( n ) => n >= 1000 ? ( n / 1000 ).toFixed( 1 ).replace( /\.0$/, '' ) + 'k' : String( n );

// ---- the palette: ghzgod's blues as written, or turned to another accent's hue ----

function toHsl( c ) {

	let r, g, b, a = null, m = c.match( /^#([0-9a-f]{6})$/i );
	if ( m ) { const n = parseInt( m[ 1 ], 16 ); r = n >> 16; g = ( n >> 8 ) & 255; b = n & 255; } else {

		m = c.match( /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/ );
		if ( ! m ) return null;
		[ r, g, b ] = m.slice( 1, 4 ).map( Number ); a = m[ 4 ] ?? null;

	}
	r /= 255; g /= 255; b /= 255;
	const mx = Math.max( r, g, b ), mn = Math.min( r, g, b ), l = ( mx + mn ) / 2, d = mx - mn;
	if ( ! d ) return { h: 0, s: 0, l, a };
	const h = mx === r ? ( ( g - b ) / d + 6 ) % 6 : mx === g ? ( b - r ) / d + 2 : ( r - g ) / d + 4;
	return { h: h * 60, s: d / ( 1 - Math.abs( 2 * l - 1 ) ), l, a };

}

function fromHsl( { h, s, l, a }, hex ) {

	const f = ( n ) => { const k = ( n + h / 30 ) % 12; return l - s * Math.min( l, 1 - l ) * Math.max( - 1, Math.min( k - 3, 9 - k, 1 ) ); };
	const [ r, g, b ] = [ f( 0 ), f( 8 ), f( 4 ) ].map( ( v ) => Math.round( v * 255 ) );
	return hex ? '#' + ( ( 1 << 24 ) | ( r << 16 ) | ( g << 8 ) | b ).toString( 16 ).slice( 1 ) : `rgba(${ r },${ g },${ b },${ a })`;

}

// every blue the rack paints goes through this: hue turned by the same angle that takes ACC to the accent, saturation and lightness kept
function hueTurn( accent ) {

	const turn = toHsl( accent ).h - toHsl( ACC ).h, memo = new Map();
	return ( c ) => {

		let o = memo.get( c );
		if ( o === undefined ) { const x = toHsl( c ); o = x ? fromHsl( { ...x, h: ( x.h + turn + 360 ) % 360 }, c[ 0 ] === '#' ) : c; memo.set( c, o ); }
		return o;

	};

}

// ghzgod's rack as he made it: the options a second rack ( RAMNET-01 ) changes
const GHZ_OPTIONS = {
	accent: null, // null: his blue; else '#rrggbb', the hue every blue turns to ( ACC itself becomes exactly this )
	load: loadGhzRack, loadSnapshot,
	rack: 'GHZ-01', // the top label when the data has none
	owner: 'GHZGOD’S RACK', after: 'after ghzgod.github.io', // the nameplate's corner
	nasTitle: 'My Unraid Plugins', pluginKind: 'UNRAID PLUGIN', pluginTip: 'plugins',
	allPlugins: false, // false: only his Community Applications plugins ( p.app ) go in the NAS
	since: 'since 2015', starsSub: 'Across my own repos', upstreamTitle: 'Notable project contributions',
	hit: 'ghz', // the action type a click returns
};

export class GhzRackScreen extends Screen {

	constructor( options = {} ) {

		super( GHZ_W, GHZ_H, 1 ); // 1 px per mm already; its static layer is a canvas of that size
		const o = this.opt = { ...GHZ_OPTIONS, ...options };
		this.k = o.accent ? hueTurn( o.accent ) : ( c ) => c;
		this.c = { ACC: o.accent || ACC, IDB: this.k( IDB ), LCD1: this.k( LCD1 ), LCD2: this.k( LCD2 ), GLOW: this.k( GLOW ), CABLE: CABLE.map( this.k ) };
		this.awake = false;
		this.near = false;
		this.data = null;
		this.images = new Map(); // url -> ImageBitmap
		this.base = null; this.baseDirty = true;
		this.regions = []; // { x, y, w, h, kind, ref }: hover / click targets on the rack
		this.buttons = []; // the open panel's buttons
		this.hoverKey = null;
		this.panel = null; // { kind, ref } of the open detail panel
		this.panelBox = { x: X0 + 14, y: yU( L.plate[ 0 ] ) + 4, w: X1 - X0 - 28, h: ( L.servers[ 1 ] + 1 ) * U - 8 }; // over the server stack
		this.t = 0; this.tick = 0;
		this.loads = 0; // finished data loads ( tests wait on it )

	}

	// first stand-up ( or the walker coming aft ): fonts, the snapshot at once, then the live page
	wake() {

		if ( this.awake ) return;
		this.awake = true;
		this.dirty = true;
		loadFonts().then( () => { this.baseDirty = true; this.dirty = true; } );
		let live = false;
		this.opt.loadSnapshot().then( ( s ) => { if ( ! live ) this.setData( s ); } ).catch( () => {} );
		this.loading = this.opt.load().then( ( d ) => { live = true; this.setData( d ); } );

	}

	setData( d ) {

		this.data = d;
		this.loads ++;
		this.baseDirty = true; this.dirty = true;
		if ( this.panel ) this.panel = null;
		const localFirst = d.source === 'snapshot';
		const want = [ [ d.profile.avatar, d.profile.avatarLocal ], ...d.servers.map( ( s ) => [ s.thumb, s.thumbLocal ] ),
			...d.plugins.map( ( p ) => [ p.icon, p.iconLocal ] ), ...( d.upstream || [] ).map( ( u ) => [ u.thumb, u.thumbLocal ] ) ];
		for ( const [ r, l ] of want ) {

			const key = r || l;
			if ( ! key || this.images.has( key ) ) continue;
			this.images.set( key, null );
			loadImage( r, l, localFirst ).then( ( img ) => { if ( img ) { this.images.set( key, img ); this.baseDirty = true; this.dirty = true; } } );

		}

	}

	img( remote, local ) { return this.images.get( remote || local ) || null; }

	draw() { return this.awake && this.data ? super.draw() : false; }

	update( dt ) {

		this.t += dt;
		if ( ! this.near ) return;
		const k = Math.floor( this.t * 4 );
		if ( k !== this.tick ) { this.tick = k; this.dirty = true; }

	}

	// ---- picking ----

	_at( list, x, y ) {

		for ( let i = list.length - 1; i >= 0; i -- ) { const r = list[ i ]; if ( x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h ) return r; }
		return null;

	}

	_target( u, v ) {

		const x = u * GHZ_W, y = v * GHZ_H;
		if ( this.panel ) {

			const b = this._at( this.buttons, x, y );
			if ( b ) return b;
			const p = this.panelBox;
			if ( x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h ) return { kind: 'inside', key: 'inside' };

		}
		return this._at( this.regions, x, y );

	}

	hover( u, v ) {

		const r = u < 0 ? null : this._target( u, v );
		const key = r ? r.key : null;
		if ( key !== this.hoverKey ) { this.hoverKey = key; this.hovered = r; this.dirty = true; }

	}

	// a click: open / close the detail panel, or a link ( { type: 'open', url } ); always an action, so the cockpit never zooms here
	hit( u, v ) {

		const r = this._target( u, v );
		const none = { type: this.opt.hit };
		if ( ! r ) { if ( this.panel ) { this.panel = null; this.dirty = true; } return none; }
		if ( r.kind === 'link' ) return { type: 'open', url: r.url };
		if ( r.kind === 'close' ) { this.panel = null; this.dirty = true; return none; }
		if ( r.kind === 'inside' ) return none;
		if ( r.url && ! r.detail ) return { type: 'open', url: r.url };
		this.panel = this.panel && this.panel.key === r.key ? null : { kind: r.kind, ref: r.ref, key: r.key };
		this.dirty = true;
		return none;

	}

	// test / tooling helper: the centre of a region, as ( u, v )
	uvOf( key ) {

		const r = this.regions.find( ( q ) => q.key === key ) || this.buttons.find( ( q ) => q.key === key );
		return r ? [ ( r.x + r.w / 2 ) / GHZ_W, ( r.y + r.h / 2 ) / GHZ_H ] : null;

	}

	// ---- painting ----

	paint( ctx ) {

		if ( this.baseDirty || ! this.base ) this._paintBase();
		ctx.drawImage( this.base, 0, 0 );
		this._paintLive( ctx );
		const hv = this.hovered;
		if ( hv && hv.kind !== 'inside' && hv.kind !== 'link' && hv.kind !== 'close' ) this._paintHover( ctx, hv );
		if ( this.panel ) this._paintPanel( ctx );
		else this.buttons = [];

	}

	_paintBase() {

		this.baseDirty = false;
		if ( ! this.base ) {

			this.base = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( GHZ_W, GHZ_H );
			this.base.width = GHZ_W; this.base.height = GHZ_H;

		}
		const ctx = this.base.getContext( '2d' );
		const d = this.data;
		this.regions = [];
		ctx.save();
		ctx.clearRect( 0, 0, GHZ_W, GHZ_H );
		// the frame, posts and U numbers
		ctx.fillStyle = '#12161c'; ctx.fillRect( 0, 0, GHZ_W, GHZ_H );
		this._top( ctx, d );
		this._posts( ctx );
		this._oled( ctx );
		this._pdu( ctx );
		this._switch( ctx );
		this._plate( ctx, d );
		d.servers.forEach( ( s, k ) => this._server( ctx, s, k ) );
		this._vent( ctx, yU( L.vent[ 0 ] ), U );
		this._nas( ctx, d );
		this._idCard( ctx, d );
		this._blank( ctx, yU( L.blank[ 0 ] ), U );
		this._cables( ctx, d );
		// the foot: a vent strip across the middle
		const fy = GHZ_H - FOOT;
		ctx.fillStyle = '#313944'; ctx.fillRect( 0, fy, GHZ_W, 1 );
		ctx.fillStyle = this.k( '#05070a' );
		for ( let x = GHZ_W * 0.2; x < GHZ_W * 0.8; x += 14 ) ctx.fillRect( x, fy + 9, 8, 6 );
		ctx.restore();

	}

	_top( ctx, d ) {

		ctx.fillStyle = '#12161c'; ctx.fillRect( 0, 0, GHZ_W, TOP );
		ctx.fillStyle = '#313944'; ctx.fillRect( 0, TOP - 1, GHZ_W, 1 );
		const av = this.img( d.profile.avatar, d.profile.avatarLocal );
		ctx.save(); rr( ctx, 22, 9, 22, 22, 4 ); ctx.clip();
		if ( av ) ctx.drawImage( av, 22, 9, 22, 22 ); else { ctx.fillStyle = this.c.ACC; ctx.fill(); }
		ctx.restore();
		ctx.font = ARC( 16, 800 ); ctx.fillStyle = INK2; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
		ctx.letterSpacing = '0.4px';
		ctx.fillText( d.profile.rack || this.opt.rack, 56, TOP / 2 + 1 );
		const w = ctx.measureText( d.profile.rack || this.opt.rack ).width;
		ctx.letterSpacing = '0px';
		ctx.globalAlpha = 0.7; ctx.fillStyle = this.k( '#05070a' );
		for ( let x = 56 + w + 16; x < GHZ_W - 24; x += 20 ) ctx.fillRect( x, TOP / 2 - 5, 14, 10 );
		ctx.globalAlpha = 1;

	}

	_posts( ctx ) {

		for ( const [ x0, left ] of [ [ 0, true ], [ GHZ_W - POST, false ] ] ) {

			ctx.fillStyle = '#191e25'; ctx.fillRect( x0, TOP, POST, GHZ_H - TOP - FOOT );
			ctx.font = ARC( 10, 600 ); ctx.fillStyle = INK2; ctx.textBaseline = 'middle';
			for ( let i = 0; i < NU; i ++ ) {

				const y = yU( i );
				ctx.fillStyle = this.k( '#05070a' );
				const hx = left ? x0 + POST - 13 : x0 + 6;
				ctx.fillRect( hx, y + 5, 7, 7 ); ctx.fillRect( hx, y + U - 12, 7, 7 );
				ctx.fillStyle = INK2; ctx.textAlign = left ? 'left' : 'right';
				ctx.fillText( String( NU - i ), left ? x0 + 4 : x0 + POST - 4, y + U / 2 );

			}

		}

	}

	// a unit's face: brushed dark plate with ears and screws
	_face( ctx, y, h, { ears = true } = {} ) {

		const x = X0 - 6, w = X1 - X0 + 12;
		const g = ctx.createLinearGradient( 0, y, 0, y + h );
		g.addColorStop( 0, '#30353c' ); g.addColorStop( 0.04, '#24282e' ); g.addColorStop( 0.13, '#1c2026' ); g.addColorStop( 0.89, '#171b20' ); g.addColorStop( 1, '#080a0d' );
		rr( ctx, x, y + 1, w, h - 2, 3 ); ctx.fillStyle = g; ctx.fill();
		if ( ! ears ) return;
		for ( const ex of [ x, x + w - 18 ] ) {

			ctx.fillStyle = '#262d36'; ctx.fillRect( ex, y + 1, 18, h - 2 );
			ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect( ex, y + 1, 1, h - 2 );
			for ( const sy of h > U * 1.5 ? [ y + 12, y + h - 12 ] : [ y + h / 2 ] ) this._screw( ctx, ex + 9, sy );

		}

	}

	_screw( ctx, x, y ) {

		const g = ctx.createRadialGradient( x - 1.5, y - 1.5, 0.5, x, y, 5 );
		g.addColorStop( 0, '#c9d0d8' ); g.addColorStop( 0.6, '#6c757f' ); g.addColorStop( 1, '#30363e' );
		ctx.beginPath(); ctx.arc( x, y, 4.5, 0, Math.PI * 2 ); ctx.fillStyle = g; ctx.fill();
		ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo( x - 2.5, y ); ctx.lineTo( x + 2.5, y ); ctx.stroke();

	}

	_glass( ctx, x, y, w, h, r = 5 ) {

		rr( ctx, x, y, w, h, r ); ctx.fillStyle = this.k( '#03070d' ); ctx.fill();
		ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1; ctx.stroke();

	}

	_glowText( ctx, str, x, y, font, color, glow = this.c.GLOW, blur = 6 ) {

		ctx.font = font; ctx.fillStyle = color; ctx.shadowColor = glow; ctx.shadowBlur = blur;
		ctx.fillText( str, x, y ); ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';

	}

	// the dot-matrix status display: systems online, last check, a chip in dots, SYS TEMP
	_oled( ctx ) {

		const y = yU( L.oled[ 0 ] ), h = L.oled[ 1 ] * U;
		this._face( ctx, y, h );
		const gx = X0 + 24, gy = y + 12, gw = X1 - X0 - 48, gh = h - 24;
		this._glass( ctx, gx, gy, gw, gh );
		ctx.save(); rr( ctx, gx, gy, gw, gh, 5 ); ctx.clip();
		// faint dot grid and a chip drawn in dots
		ctx.fillStyle = this.k( 'rgba(80,130,200,.07)' );
		for ( let yy = gy + 4; yy < gy + gh; yy += 6 ) for ( let xx = gx + 4; xx < gx + gw; xx += 6 ) ctx.fillRect( xx, yy, 2, 2 );
		const cx = gx + gw * 0.64, cy = gy + gh * 0.46, iso = ( i, j ) => [ cx + ( i - j ) * 5, cy + ( i + j ) * 2.6 ];
		// traces: dotted lines leaving the package's four sides
		ctx.fillStyle = this.k( 'rgba(110,170,240,.2)' );
		for ( let k = - 7; k <= 7; k += 2 ) for ( let r = 10; r < 30; r ++ ) for ( const [ i, j ] of [ [ k, r ], [ k, - r ], [ r, k ], [ - r, k ] ] ) { const [ px, py ] = iso( i, j ); if ( px > gx + 6 && px < gx + gw - 8 ) ctx.fillRect( px, py, 2, 2 ); }
		for ( let i = - 9; i <= 9; i ++ ) for ( let j = - 9; j <= 9; j ++ ) {

			const e = Math.max( Math.abs( i ), Math.abs( j ) ), [ px, py ] = iso( i, j );
			ctx.fillStyle = e === 9 ? this.k( 'rgba(150,200,255,.75)' ) : e === 8 ? this.k( 'rgba(30,60,100,.6)' ) : e <= 4 ? ( ( i + j ) & 1 ? this.k( 'rgba(110,170,240,.35)' ) : this.k( 'rgba(170,215,255,.85)' ) ) : this.k( 'rgba(110,170,240,.5)' );
			ctx.fillRect( px, py - ( e <= 4 ? 4 : 0 ), 3, 3 );

		}
		ctx.restore();
		this.oledBox = { x: gx, y: gy, w: gw, h: gh };
		this.regions.push( { x: gx, y: gy, w: gw, h: gh, kind: 'page', key: 'oled', url: this.data.profile.page, detail: false } );

	}

	_pdu( ctx ) {

		const y = yU( L.pdu[ 0 ] ), h = U;
		this._face( ctx, y, h );
		this._glass( ctx, X0 + 26, y + 8, 64, h - 16, 3 );
		ctx.font = ARC( 10, 700 ); ctx.fillStyle = FG2; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
		ctx.fillText( 'AMPS', X0 + 98, y + 22 );
		ctx.font = ARC( 8, 500 ); ctx.fillStyle = INK2; ctx.fillText( 'PDU / 120V', X0 + 98, y + 33 );
		this.pduOut = [];
		for ( let i = 0; i < 8; i ++ ) {

			const ox = X0 + 180 + i * 66, oy = y + 7;
			rr( ctx, ox, oy, 30, h - 14, 3 ); ctx.fillStyle = '#050608'; ctx.fill(); ctx.strokeStyle = '#41474c'; ctx.stroke();
			const pg = ctx.createLinearGradient( ox, oy, ox, oy + h - 14 ); pg.addColorStop( 0, '#3a3e43' ); pg.addColorStop( 1, '#15171a' );
			rr( ctx, ox + 3, oy + 3, 24, h - 20, 5 ); ctx.fillStyle = pg; ctx.fill(); ctx.strokeStyle = '#0b0c0e'; ctx.stroke();
			ctx.fillStyle = '#080a0b'; ctx.fillRect( ox + 8, oy + 10, 14, 2 ); ctx.fillRect( ox + 8, oy + 15, 14, 2 );
			ctx.font = ARC( 8, 600 ); ctx.fillStyle = INK2; ctx.fillText( String( i + 1 ), ox - 10, y + h - 8 );
			this.pduOut.push( [ ox + 15, oy + h - 14 ] );

		}
		// the red power switch
		rr( ctx, X1 - 54, y + 7, 22, h - 14, 3 ); ctx.fillStyle = '#5a0e0c'; ctx.fill();
		rr( ctx, X1 - 51, y + 9, 16, h - 20, 2 ); ctx.fillStyle = '#d23a2c'; ctx.fill();
		ctx.fillStyle = '#ffd9d0'; ctx.fillRect( X1 - 44, y + 14, 2, 8 );

	}

	_switch( ctx ) {

		const y = yU( L.sw[ 0 ] ), h = L.sw[ 1 ] * U;
		this._face( ctx, y, h );
		// the network monitor LCD
		const lx = X0 + 24, lw = 210;
		this._glass( ctx, lx, y + 12, lw, h - 24, 4 );
		this.swLcd = { x: lx, y: y + 12, w: lw, h: h - 24 };
		ctx.fillStyle = this.k( '#05070a' ); ctx.fillRect( lx + lw + 10, y + 10, 4, h - 20 );
		// status LEDs and console
		const sx = lx + lw + 24;
		ctx.font = ARC( 8, 700 ); ctx.fillStyle = INK2; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
		[ 'PWR', 'SYS', 'ALM' ].forEach( ( t, i ) => ctx.fillText( t, sx + 10, y + 18 + i * 12 ) );
		ctx.font = ARC( 7, 600 ); ctx.fillText( '24 × 1GbE', sx, y + 60 ); ctx.fillText( 'MANAGED SWITCH', sx, y + 70 );
		rr( ctx, sx + 64, y + 22, 24, 20, 2 ); ctx.fillStyle = '#0a0c0f'; ctx.fill(); ctx.strokeStyle = '#3a4048'; ctx.stroke();
		ctx.fillText( 'CONSOLE', sx + 58, y + 52 );
		this.swLed = { x: sx + 3, y: y + 18 };
		// 24 ports, two rows of 12
		this.ports = [];
		const px0 = sx + 108;
		for ( let i = 0; i < 24; i ++ ) {

			const col = i >> 1, row = i & 1;
			const x = px0 + col * 27 + ( col >= 6 ? 6 : 0 ), yy = y + 14 + row * 34;
			rr( ctx, x, yy, 23, 22, 2 ); ctx.fillStyle = '#040507'; ctx.fill(); ctx.strokeStyle = '#2b3138'; ctx.stroke();
			ctx.fillStyle = '#c9a24a'; for ( let k = 0; k < 6; k ++ ) ctx.fillRect( x + 4 + k * 2.6, yy + 3, 1.2, 4 );
			ctx.font = ARC( 7, 600 ); ctx.fillStyle = INK2; ctx.textAlign = 'center';
			ctx.fillText( String( i + 1 ), x + 11.5, row ? yy + 28 : yy - 5 );
			this.ports.push( { x: x + 11.5, y: yy + 11, row } );

		}
		// 10G uplinks
		const ux = px0 + 12 * 27 + 18;
		ctx.font = ARC( 7, 700 ); ctx.fillStyle = INK2; ctx.textAlign = 'left'; ctx.fillText( '10G SFP+ UPLINK', ux, y + 12 );
		for ( let k = 0; k < 2; k ++ ) { rr( ctx, ux + k * 38, y + 22, 32, 22, 2 ); ctx.fillStyle = '#040507'; ctx.fill(); ctx.strokeStyle = '#3a4048'; ctx.stroke(); ctx.fillStyle = '#1b2026'; ctx.fillRect( ux + k * 38 + 5, y + 28, 22, 10 ); }

	}

	_plate( ctx, d ) {

		const y = yU( L.plate[ 0 ] ), h = U;
		this._face( ctx, y, h );
		const lx = X0 + 26;
		this._glass( ctx, lx, y + 9, 200, h - 18, 3 );
		this.plateLcd = { x: lx, y: y + 9, w: 200, h: h - 18 };
		ctx.fillStyle = LINE; ctx.fillRect( lx + 214, y + h / 2, X1 - lx - 240, 1 );

	}

	_fan( ctx, x, y, s ) {

		if ( ! this.fanSprite || this.fanSprite.width !== s ) {

			const c = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( s, s );
			c.width = c.height = s;
			const g = c.getContext( '2d' ), m = s / 2;
			rr( g, 0, 0, s, s, 6 ); g.fillStyle = '#0b0e12'; g.fill();
			g.beginPath(); g.arc( m, m, s * 0.46, 0, Math.PI * 2 ); g.fillStyle = this.k( '#080b0f' ); g.fill(); g.strokeStyle = '#424950'; g.stroke();
			g.save(); g.translate( m, m );
			for ( let i = 0; i < 7; i ++ ) {

				g.rotate( Math.PI * 2 / 7 );
				g.beginPath(); g.moveTo( s * 0.04, - s * 0.08 ); g.quadraticCurveTo( s * 0.28, - s * 0.32, s * 0.34, - s * 0.16 ); g.quadraticCurveTo( s * 0.44, s * 0.06, s * 0.16, s * 0.14 ); g.closePath();
				g.fillStyle = '#383e46'; g.fill(); g.strokeStyle = '#151a20'; g.lineWidth = 0.6; g.stroke();

			}
			g.strokeStyle = '#5d646e'; g.lineWidth = 1;
			for ( const r of [ 0.2, 0.32, 0.43 ] ) { g.beginPath(); g.arc( 0, 0, s * r, 0, Math.PI * 2 ); g.stroke(); }
			g.strokeStyle = '#555d66'; g.lineWidth = 1.2;
			g.beginPath(); g.moveTo( - s * 0.37, - s * 0.37 ); g.lineTo( s * 0.37, s * 0.37 ); g.moveTo( s * 0.37, - s * 0.37 ); g.lineTo( - s * 0.37, s * 0.37 ); g.stroke();
			g.beginPath(); g.arc( 0, 0, s * 0.12, 0, Math.PI * 2 ); g.fillStyle = '#2b3036'; g.fill(); g.strokeStyle = '#464b52'; g.stroke();
			g.restore();
			this.fanSprite = c;

		}
		ctx.drawImage( this.fanSprite, x, y );

	}

	_fans( ctx, x, y, h ) {

		const s = Math.min( 56, Math.floor( ( h - 22 ) / 2 ) ), gap = 6;
		const fy = y + ( h - 2 * s - gap ) / 2;
		for ( let i = 0; i < 2; i ++ ) for ( let j = 0; j < 2; j ++ ) this._fan( ctx, x + j * ( s + gap ), fy + i * ( s + gap ), s );
		return 2 * s + gap;

	}

	// the NIC column: ID and PWR buttons, two ports ( 1 carries the cable )
	_nic( ctx, x, y, h ) {

		ctx.font = ARC( 8, 700 ); ctx.fillStyle = INK2; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		const cx = x + 16, top = y + ( h - 118 ) / 2;
		rr( ctx, cx - 6, top, 12, 10, 2 ); ctx.fillStyle = '#1e242b'; ctx.fill(); ctx.strokeStyle = '#3a414a'; ctx.stroke();
		ctx.fillText( 'ID', cx, top + 17 );
		ctx.beginPath(); ctx.arc( cx, top + 34, 7, 0, Math.PI * 2 ); ctx.fillStyle = '#10151a'; ctx.fill(); ctx.strokeStyle = '#3a414a'; ctx.stroke();
		ctx.fillText( 'PWR', cx, top + 49 );
		const ports = [];
		for ( let k = 0; k < 2; k ++ ) {

			const py = top + 60 + k * 30;
			rr( ctx, cx - 11, py, 22, 18, 2 ); ctx.fillStyle = '#040507'; ctx.fill(); ctx.strokeStyle = '#3a4048'; ctx.stroke();
			ctx.fillStyle = '#c9a24a'; for ( let i = 0; i < 6; i ++ ) ctx.fillRect( cx - 7 + i * 2.6, py + 3, 1.2, 4 );
			ctx.fillStyle = INK2; ctx.fillText( String( k + 1 ), cx, py + 24 );
			ports.push( { x: cx, y: py + 9 } );

		}
		return { id: { x: cx, y: top + 5 }, pwr: { x: cx, y: top + 34 }, ports };

	}

	_server( ctx, s, k ) {

		const h = SRV_U * U, y = yU( L.servers[ 0 ] ) + k * h;
		this._face( ctx, y, h );
		// screenshot
		const tx = X0 + 22, ty = y + 10, tw = 196, th = h - 20;
		this._glass( ctx, tx, ty, tw, th );
		const im = this.img( s.thumb, s.thumbLocal );
		if ( im ) {

			ctx.save(); rr( ctx, tx + 1, ty + 1, tw - 2, th - 2, 4 ); ctx.clip();
			const sc = Math.max( tw / im.width, th / im.height );
			const ox = s.id === 'vi' ? ( tw - im.width * sc ) * 0.4 : s.id === 'cw' || s.id === 'gw' ? 0 : ( tw - im.width * sc ) / 2;
			ctx.globalAlpha = 0.72; ctx.drawImage( im, tx + ox, ty, im.width * sc, im.height * sc ); ctx.globalAlpha = 1;
			ctx.fillStyle = this.k( 'rgba(3,7,13,.4)' ); ctx.fillRect( tx, ty, tw, th ); // the emissive face would bloom a light screenshot
			// scan lines and a glass sheen
			ctx.fillStyle = this.k( 'rgba(2,8,18,.16)' ); for ( let yy = ty; yy < ty + th; yy += 3 ) ctx.fillRect( tx, yy, tw, 1 );
			const g = ctx.createLinearGradient( tx, ty, tx + tw * 0.5, ty + th ); g.addColorStop( 0, 'rgba(255,255,255,.1)' ); g.addColorStop( 0.34, 'rgba(255,255,255,0)' );
			ctx.fillStyle = g; ctx.fillRect( tx, ty, tw, th );
			ctx.restore();

		} else {

			ctx.font = DOTO( 18 ); ctx.fillStyle = this.k( 'rgba(115,165,221,.35)' ); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			ctx.fillText( s.name.toUpperCase(), tx + tw / 2, ty + th / 2, tw - 16 );

		}
		// the LCD: name, description, built with
		const lx = tx + tw + 12, nicX = X1 - 66, fansW = 2 * Math.min( 56, Math.floor( ( h - 22 ) / 2 ) ) + 6;
		const fx = nicX - 10 - fansW, lw = fx - 12 - lx;
		this._glass( ctx, lx, ty, lw, th );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		ctx.font = DOTO( 28 );
		let ns = 28; while ( ns > 18 && ctx.measureText( s.name ).width > lw - 100 ) { ns -= 1; ctx.font = DOTO( ns ); }
		this._glowText( ctx, s.name, lx + 14, ty + 34, DOTO( ns ), this.c.LCD1 );
		ctx.font = VT( 22 );
		const lines = wrap( ctx, s.desc, lw - 28, 2 );
		lines.forEach( ( l, i ) => this._glowText( ctx, l, lx + 14, ty + 59 + i * 20, VT( 22 ), this.c.LCD2, this.k( 'rgba(82,142,220,.45)' ), 4 ) );
		ctx.font = VT( 18 );
		const built = 'Built with ' + s.built.join( ', ' );
		this._glowText( ctx, wrap( ctx, built, lw - 110, 1 )[ 0 ], lx + 14, ty + th - 9, VT( 18 ), this.k( '#5f8fc4' ), this.k( 'rgba(82,142,220,.35)' ), 3 );
		// info / open keys
		const keys = [];
		for ( let i = 0; i < 2; i ++ ) {

			const kx = lx + lw - 74 + i * 36, ky = ty + 9;
			rr( ctx, kx, ky, 30, 30, 4 ); ctx.fillStyle = this.k( 'rgba(6,28,58,.88)' ); ctx.fill(); ctx.strokeStyle = this.k( 'rgba(140,188,242,.35)' ); ctx.lineWidth = 1; ctx.stroke();
			ctx.strokeStyle = this.k( '#8cbcf2' ); ctx.fillStyle = this.k( '#8cbcf2' ); ctx.lineWidth = 1.6;
			if ( i === 0 ) { ctx.beginPath(); ctx.arc( kx + 15, ky + 15, 9, 0, Math.PI * 2 ); ctx.stroke(); ctx.fillRect( kx + 14, ky + 13, 2.2, 8 ); ctx.fillRect( kx + 14, ky + 9, 2.2, 2.2 ); } else {

				ctx.strokeRect( kx + 7, ky + 9, 14, 14 );
				ctx.beginPath(); ctx.moveTo( kx + 14, ky + 16 ); ctx.lineTo( kx + 23, ky + 7 ); ctx.moveTo( kx + 17, ky + 7 ); ctx.lineTo( kx + 23, ky + 7 ); ctx.lineTo( kx + 23, ky + 13 ); ctx.stroke();

			}
			keys.push( { x: kx, y: ky, w: 30, h: 30 } );

		}
		this._fans( ctx, fx, y, h );
		const nic = this._nic( ctx, nicX, y, h );
		s._ui = { y, h, lcd: { x: lx, y: ty, w: lw, h: th }, nic, keys };
		// the open key goes straight to his project; the rest of the unit opens the detail panel
		this.regions.push( { x: X0, y, w: X1 - X0, h, kind: 'server', ref: s, key: 'srv:' + s.id, detail: true } );
		this.regions.push( { ...keys[ 1 ], kind: 'open', ref: s, key: 'open:' + s.id, url: s.url, detail: false } );

	}

	_vent( ctx, y, h ) {

		this._face( ctx, y, h, { ears: true } );
		ctx.fillStyle = this.k( '#05070a' );
		for ( let x = X0 + 28; x < X1 - 28; x += 5 ) ctx.fillRect( x, y + 10, 3, h - 20 );

	}

	_blank( ctx, y, h ) {

		this._face( ctx, y, h );
		ctx.fillStyle = 'rgba(150,168,190,.12)';
		for ( let x = X0 + 30; x < X1 - 30; x += 3 ) ctx.fillRect( x, y + h / 2 - 1, 1, 2 );

	}

	// the Unraid plugin NAS: the summary screen, then one sled per plugin and open bays
	_nas( ctx, d ) {

		const y = yU( L.nas[ 0 ] ), h = L.nas[ 1 ] * U;
		this._face( ctx, y, h );
		const sx = X0 + 26, sw = X1 - X0 - 52 - 82, sh = 92;
		this._glass( ctx, sx, y + 12, sw, sh );
		this.nasLcd = { x: sx, y: y + 12, w: sw, h: sh };
		// two fans at right of the screen
		const s = 38;
		for ( let j = 0; j < 2; j ++ ) this._fan( ctx, sx + sw + 4 + j * ( s + 2 ), y + 12 + ( sh - s ) / 2, s );
		const plugins = this.opt.allPlugins ? d.plugins : d.plugins.filter( ( p ) => p.app );
		const st = plugins.reduce( ( a, p ) => a + p.stars, 0 ), dl = plugins.reduce( ( a, p ) => a + p.downloads, 0 );
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		// a small sound-wave mark, then the title
		ctx.strokeStyle = this.c.LCD2; ctx.lineWidth = 2; ctx.beginPath();
		[ 6, 14, 9, 18, 7, 12 ].forEach( ( a, i ) => { ctx.moveTo( sx + 20 + i * 5, y + 58 - a / 2 ); ctx.lineTo( sx + 20 + i * 5, y + 58 + a / 2 ); } );
		ctx.stroke();
		this._glowText( ctx, this.opt.nasTitle, sx + 64, y + 52, DOTO( 26 ), this.c.LCD1 );
		this._glowText( ctx, `⚡${ plugins.length }   ${ dl ? `⤓${ dl >= 1000 ? ( dl / 1000 ).toFixed( 1 ) + "K" : dl }   ` : '' }★${ st }`, sx + 64, y + 82, VT( 24 ), this.c.LCD2, this.k( 'rgba(82,142,220,.45)' ), 4 );
		// a dot-matrix platter
		const px = sx + sw - 60, py = y + 12 + sh / 2 - 6;
		ctx.fillStyle = this.k( 'rgba(115,165,221,.35)' );
		for ( let a = 0; a < 48; a ++ ) for ( const r of [ 14, 22, 30 ] ) ctx.fillRect( px + Math.cos( a / 48 * Math.PI * 2 ) * r, py + Math.sin( a / 48 * Math.PI * 2 ) * r * 0.9, 2, 2 );
		ctx.font = VT( 14 ); ctx.fillStyle = this.c.LCD2; ctx.textAlign = 'center'; ctx.fillText( 'SEEKING', px, y + sh + 6 );
		this.platter = { x: px, y: py };
		// sleds
		const top = y + 12 + sh + 14, bh = h - ( top - y ) - 12, bays = 6, gap = 6;
		const bw = ( sw + 82 - gap * ( bays - 1 ) ) / bays;
		for ( let i = 0; i < bays; i ++ ) {

			const bx = sx + i * ( bw + gap ), p = plugins[ i ];
			rr( ctx, bx, top, bw, bh, 4 ); ctx.fillStyle = '#0f1318'; ctx.fill(); ctx.strokeStyle = '#2f3742'; ctx.lineWidth = 1; ctx.stroke();
			ctx.fillStyle = this.k( '#05070a' ); for ( let x = bx + 8; x < bx + bw - 30; x += 4 ) ctx.fillRect( x, top + 8, 2, 6 );
			if ( ! p ) {

				ctx.fillStyle = 'rgba(150,168,190,.08)'; for ( let x = bx + 6; x < bx + bw - 6; x += 3 ) ctx.fillRect( x, top + 24, 1, bh - 60 );
				ctx.font = ARC( 13, 500 ); ctx.fillStyle = INK2; ctx.textAlign = 'left'; ctx.fillText( 'Open bay', bx + 10, top + bh - 14 );
				continue;

			}
			ctx.fillStyle = OK; ctx.beginPath(); ctx.arc( bx + bw - 12, top + 11, 3, 0, Math.PI * 2 ); ctx.fill();
			ctx.fillStyle = this.c.IDB; ctx.beginPath(); ctx.arc( bx + bw - 22, top + 11, 3, 0, Math.PI * 2 ); ctx.fill();
			// icon
			const ic = this.img( p.icon, p.iconLocal ), ix = bx + bw / 2 - 22, iy = top + 30;
			ctx.save(); rr( ctx, ix, iy, 44, 44, 9 ); ctx.clip();
			if ( ic ) ctx.drawImage( ic, ix, iy, 44, 44 ); else {

				ctx.fillStyle = '#0b0d10'; ctx.fillRect( ix, iy, 44, 44 );
				ctx.strokeStyle = '#e9edf2'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc( ix + 20, iy + 20, 7, 0, Math.PI * 2 ); ctx.moveTo( ix + 25, iy + 25 ); ctx.lineTo( ix + 31, iy + 31 ); ctx.stroke();

			}
			ctx.restore();
			ctx.fillStyle = '#29313c'; ctx.fillRect( bx + 1, iy + 54, bw - 2, 1 );
			ctx.textAlign = 'left'; ctx.font = ARC( 15, 700 ); ctx.fillStyle = INK;
			const nl = wrap( ctx, p.name, bw - 16, 2 );
			nl.forEach( ( l, j ) => ctx.fillText( l, bx + 8, iy + 76 + j * 17 ) );
			ctx.font = ARC( 12, 400 ); ctx.fillStyle = INK2;
			wrap( ctx, p.desc, bw - 16, 3 ).forEach( ( l, j ) => ctx.fillText( l, bx + 8, iy + 80 + nl.length * 17 + j * 15 ) );
			ctx.font = ARC( 12, 600 );
			if ( p.downloads ) { ctx.fillStyle = INK2; ctx.fillText( '⤓ ' + p.downloads + ' downloads', bx + 8, top + bh - 30 ); }
			ctx.fillStyle = '#e8c45a'; ctx.fillText( '★', bx + 8, top + bh - 12 ); ctx.fillStyle = FG2; ctx.fillText( String( p.stars ), bx + 24, top + bh - 12 );
			this.regions.push( { x: bx, y: top, w: bw, h: bh, kind: 'plugin', ref: p, key: 'plugin:' + p.name, detail: true } );

		}
		// its NIC
		this.nasNic = { x: X1 - 50, y: y + 30 };

	}

	// his ID card, as the rack's nameplate: avatar, name, slogan, the counts and his notable contributions
	_idCard( ctx, d ) {

		const y = yU( L.id[ 0 ] ), h = L.id[ 1 ] * U, P = d.profile;
		this._face( ctx, y, h );
		const x = X0 + 26, w = X1 - X0 - 52;
		const g = ctx.createLinearGradient( 0, y + 10, 0, y + h - 10 ); g.addColorStop( 0, this.k( '#13203a' ) ); g.addColorStop( 1, this.k( '#09111f' ) );
		rr( ctx, x, y + 10, w, h - 20, 10 ); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = this.k( 'rgba(106,162,226,.35)' ); ctx.lineWidth = 1.5; ctx.stroke();
		// who
		const av = this.img( P.avatar, P.avatarLocal );
		ctx.save(); rr( ctx, x + 18, y + 26, 88, 88, 12 ); ctx.clip();
		if ( av ) ctx.drawImage( av, x + 18, y + 26, 88, 88 ); else { ctx.fillStyle = this.c.ACC; ctx.fillRect( x + 18, y + 26, 88, 88 ); }
		ctx.restore();
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		ctx.font = ARC( 46, 800 ); ctx.fillStyle = INK; ctx.fillText( P.name, x + 122, y + 66 );
		ctx.font = ARC( 17, 500 ); ctx.fillStyle = this.k( '#8fb8e8' ); ctx.fillText( P.github.replace( /^https?:\/\//, '' ), x + 124, y + 90 );
		ctx.font = ARC( 17, 600 ); ctx.fillStyle = FG2; ctx.fillText( P.slogan, x + 124, y + 113 );
		this.regions.push( { x: x + 12, y: y + 20, w: 440, h: 100, kind: 'profile', ref: P, key: 'profile', url: P.github, detail: false } );
		// the nameplate's own line: whose rack this is
		ctx.font = ARC( 12, 700 ); ctx.fillStyle = INK2; ctx.textAlign = 'right'; ctx.letterSpacing = '1.5px';
		ctx.fillText( this.opt.owner, x + w - 18, y + 36 );
		ctx.letterSpacing = '0px'; ctx.font = ARC( 12, 500 ); ctx.fillStyle = this.k( '#8fb8e8' );
		ctx.fillText( this.opt.after, x + w - 18, y + 54 );
		this.regions.push( { x: x + w - 200, y: y + 20, w: 190, h: 44, kind: 'page', ref: P, key: 'page', url: P.page, detail: false } );
		// tiles
		const ty = y + 132, tile = ( tx, tw, label, value, sub ) => {

			rr( ctx, tx, ty, tw, h - 132 - 22, 8 ); ctx.fillStyle = this.k( 'rgba(8,16,30,.55)' ); ctx.fill(); ctx.strokeStyle = this.k( 'rgba(106,162,226,.18)' ); ctx.stroke();
			ctx.textAlign = 'left'; ctx.font = ARC( 13, 600 ); ctx.fillStyle = FG2; ctx.fillText( label, tx + 12, ty + 24 );
			ctx.font = ARC( 46, 800 ); ctx.fillStyle = this.k( '#cfe2fa' ); ctx.fillText( value, tx + 12, ty + 88 );
			if ( sub ) { ctx.font = ARC( 11, 500 ); ctx.fillStyle = INK2; ctx.fillText( sub, tx + 12, ty + 112, tw - 20 ); }

		};
		const tw = 150;
		tile( x + 14, tw, 'Applications shipped', String( P.apps ), `${ P.sites } sites · ${ P.games } game${ P.games === 1 ? '' : 's' } · ${ P.apps - P.sites - P.games } ${ this.opt.pluginTip }` );
		tile( x + 14 + tw + 10, tw - 20, 'GitHub Stars', P.stars != null ? String( P.stars ) : '–', this.opt.starsSub );
		tile( x + 14 + 2 * tw, tw, 'GitHub contributions', P.contributions != null ? String( P.contributions ) : '–', this.opt.since );
		// notable project contributions
		const nx = x + 14 + 3 * tw + 10, nw = x + w - 14 - nx;
		rr( ctx, nx, ty, nw, h - 132 - 22, 8 ); ctx.fillStyle = this.k( 'rgba(8,16,30,.55)' ); ctx.fill(); ctx.strokeStyle = this.k( 'rgba(106,162,226,.18)' ); ctx.stroke();
		ctx.textAlign = 'left'; ctx.font = ARC( 13, 600 ); ctx.fillStyle = FG2; ctx.fillText( this.opt.upstreamTitle, nx + 12, ty + 24 );
		if ( ! ( d.upstream || [] ).length ) { ctx.font = ARC( 12, 500 ); ctx.fillStyle = INK2; ctx.fillText( 'None listed yet', nx + 12, ty + 48 ); }
		( d.upstream || [] ).slice( 0, 2 ).forEach( ( u, i ) => {

			const ry = ty + 38 + i * 50;
			const im = this.img( u.thumb, u.thumbLocal );
			ctx.save(); rr( ctx, nx + 12, ry, 36, 36, 6 ); ctx.clip();
			if ( im ) ctx.drawImage( im, nx + 12, ry, 36, 36 ); else { ctx.fillStyle = this.k( '#26354b' ); ctx.fillRect( nx + 12, ry, 36, 36 ); }
			ctx.restore();
			ctx.font = ARC( 15, 700 ); ctx.fillStyle = INK; ctx.fillText( u.repo.split( '/' )[ 1 ], nx + 56, ry + 16 );
			ctx.font = ARC( 12, 500 ); ctx.fillStyle = INK2; ctx.fillText( u.prs + ' merged pull request' + ( u.prs === 1 ? '' : 's' ), nx + 56, ry + 32 );
			ctx.textAlign = 'right'; ctx.font = ARC( 13, 700 ); ctx.fillStyle = FG2; ctx.fillText( '★ ' + fmtK( u.stars ), nx + nw - 12, ry + 22 ); ctx.textAlign = 'left';
			this.regions.push( { x: nx + 6, y: ry - 4, w: nw - 12, h: 44, kind: 'upstream', ref: u, key: 'up:' + u.repo, url: u.url, detail: false } );

		} );

	}

	// patch cables: from the switch, down the right-hand trunk, to port 1 of each server and the NAS
	_cables( ctx, d ) {

		// power cords: out of each PDU plug, along the bottom of the PDU to the right-hand side
		this.pduOut.forEach( ( [ px, py ], i ) => {

			const yb = yU( L.pdu[ 0 ] + 1 ) - 3 - ( 7 - i ) * 0.6, p = new Path2D();
			p.moveTo( px, py - 4 ); p.lineTo( px, yb - 6 ); p.quadraticCurveTo( px, yb, px + 8, yb ); p.lineTo( X1 - 16, yb );
			ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 6; ctx.stroke( p );
			ctx.strokeStyle = '#1b1e23'; ctx.lineWidth = 4.5; ctx.stroke( p );
			ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1; ctx.stroke( p );

		} );
		const ends = d.servers.map( ( s ) => s._ui.nic.ports[ 0 ] ).concat( [ { x: X1 - 34, y: yU( L.nas[ 0 ] ) + 98 } ] );
		const swY = yU( L.sw[ 0 ] ), swH = L.sw[ 1 ] * U;
		this.cablePaths = [];
		ends.forEach( ( e, i ) => {

			const port = this.ports[ i * 2 + 1 ] || this.ports[ i ];
			const trunk = X1 - 8 - i * 2.4;
			const bendY = swY + swH + 6 + i * 3;
			const path = new Path2D();
			path.moveTo( port.x, port.y );
			path.lineTo( port.x, bendY - 14 );
			path.quadraticCurveTo( port.x, bendY, port.x + 16, bendY );
			path.lineTo( trunk - 14, bendY );
			path.quadraticCurveTo( trunk, bendY, trunk, bendY + 14 );
			path.lineTo( trunk, e.y - 16 );
			path.quadraticCurveTo( trunk, e.y, trunk - 16, e.y );
			path.lineTo( e.x, e.y );
			this.cablePaths.push( { path, color: this.c.CABLE[ i % this.c.CABLE.length ], port, end: e } );
			this._cable( ctx, path, this.c.CABLE[ i % this.c.CABLE.length ], false );

		} );
		// boots on the plugs
		for ( const c of this.cablePaths ) for ( const p of [ c.port, c.end ] ) { rr( ctx, p.x - 7, p.y - 7, 14, 14, 2 ); ctx.fillStyle = c.color; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke(); }

	}

	_cable( ctx, path, color, hot ) {

		ctx.lineCap = 'round'; ctx.lineJoin = 'round';
		if ( hot ) { ctx.shadowColor = this.k( 'rgba(140,196,255,.8)' ); ctx.shadowBlur = 10; }
		ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 6; ctx.stroke( path );
		ctx.strokeStyle = hot ? this.k( '#8cc4ff' ) : color; ctx.lineWidth = 4; ctx.stroke( path );
		ctx.shadowBlur = 0;
		ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1.2; ctx.stroke( path );

	}

	// ---- the live layer: LEDs, readouts and the status text ----

	_led( ctx, x, y, r, color, on ) {

		ctx.beginPath(); ctx.arc( x, y, r, 0, Math.PI * 2 );
		if ( on ) { ctx.shadowColor = color; ctx.shadowBlur = 8; ctx.fillStyle = color; ctx.fill(); ctx.shadowBlur = 0; } else { ctx.fillStyle = '#1a1f25'; ctx.fill(); }

	}

	_paintLive( ctx ) {

		const d = this.data, t = this.t;
		const up = d.servers.filter( ( s ) => d.status[ s.id ] === 'up' ).length, checked = d.servers.every( ( s ) => d.status[ s.id ] );
		// OLED text
		const o = this.oledBox;
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		const line1 = checked ? `${ up } OF ${ d.servers.length } SYSTEMS ONLINE` : `${ d.servers.length } SYSTEMS UNCHECKED`;
		const when = d.checkedAt ? new Date( d.checkedAt ).toLocaleTimeString( [], { hour: 'numeric', minute: '2-digit' } ).toUpperCase() : '--:--';
		this._glowText( ctx, line1, o.x + 22, o.y + 52, DOTO( 30 ), this.c.LCD1 );
		this._glowText( ctx, 'LAST CHECK ' + when, o.x + 22, o.y + 88, DOTO( 30 ), this.c.LCD1 );
		ctx.textAlign = 'right';
		const temp = 42 + Math.round( Math.sin( t * 0.05 ) * 1.4 + 0.4 );
		this._glowText( ctx, `SYS TEMP ${ temp }°C`, o.x + o.w - 22, o.y + o.h - 20, DOTO( 26 ), this.c.LCD1 );
		ctx.textAlign = 'left';
		const src = d.source === 'snapshot' ? 'SNAPSHOT' : 'LIVE ' + new URL( d.profile.page ).host.toUpperCase();
		this._glowText( ctx, src, o.x + 22, o.y + o.h - 20, VT( 20 ), this.c.LCD2, this.k( 'rgba(82,142,220,.45)' ), 3 );
		// PDU amps
		const pdu = yU( L.pdu[ 0 ] );
		ctx.font = DOTO( 26 ); ctx.fillStyle = '#ff4d3d'; ctx.shadowColor = 'rgba(255,60,40,.7)'; ctx.shadowBlur = 6;
		ctx.fillText( ( 2.3 + 0.1 * ( ( Math.floor( t / 3 ) % 3 ) ) ).toFixed( 1 ), X0 + 36, pdu + 33 ); ctx.shadowBlur = 0;
		// switch monitor and port LEDs
		const lcd = this.swLcd, k = Math.max( 0, Math.floor( t / 4 ) % d.servers.length );
		ctx.font = ARC( 8, 700 ); ctx.fillStyle = INK2; ctx.fillText( 'NETWORK MONITOR', lcd.x + 10, lcd.y + 16 );
		this._glowText( ctx, `${ up + 1 } / 24`, lcd.x + 10, lcd.y + 44, DOTO( 24 ), this.c.LCD1 );
		this._glowText( ctx, 'LINKED', lcd.x + 104, lcd.y + 42, VT( 18 ), this.c.LCD2, this.c.GLOW, 3 );
		ctx.font = VT( 15 ); ctx.fillStyle = this.c.LCD2; ctx.fillText( `PORT ${ k * 2 + 2 } ${ d.servers[ k ].name.toUpperCase() }`, lcd.x + 10, lcd.y + 58, lcd.w - 20 );
		for ( let i = 0; i < 8; i ++ ) this._led( ctx, lcd.x + 132 + i * 9, lcd.y + 18, 2.2, OK, ( Math.floor( t * 6 ) + i * 3 ) % 7 > 1 );
		this._led( ctx, this.swLed.x, this.swLed.y, 3, OK, true );
		this._led( ctx, this.swLed.x, this.swLed.y + 12, 3, OK, Math.floor( t * 2 ) % 2 === 0 );
		this._led( ctx, this.swLed.x, this.swLed.y + 24, 3, AMBER, false );
		this.cablePaths.forEach( ( c, i ) => {

			const lit = i >= d.servers.length || d.status[ d.servers[ i ].id ] === 'up';
			this._led( ctx, c.port.x - 8, c.port.y - 13, 1.8, OK, lit && ( Math.floor( t * ( 4 + i * 0.7 ) ) % 3 ) !== 0 );

		} );
		// the plate
		const pl = this.plateLcd;
		this._glowText( ctx, 'Online servers', pl.x + 12, pl.y + 21, VT( 22 ), this.c.LCD2, this.c.GLOW, 3 );
		this._glowText( ctx, `${ up } of ${ d.servers.length }`, pl.x + 140, pl.y + 21, VT( 22 ), this.c.LCD1, this.c.GLOW, 3 );
		// servers: PWR, ID, port activity, status word
		d.servers.forEach( ( s, i ) => {

			const ui = s._ui, st = d.status[ s.id ], on = st === 'up';
			this._led( ctx, ui.nic.pwr.x, ui.nic.pwr.y, 4.5, on ? OK : st === 'down' ? BAD : AMBER, on || ! st || Math.floor( t * 2 ) % 2 === 0 );
			const idOn = this.panel && this.panel.ref === s || this.hovered && this.hovered.ref === s;
			ctx.fillStyle = idOn ? this.c.IDB : '#1e242b'; if ( idOn ) { ctx.shadowColor = this.c.IDB; ctx.shadowBlur = 8; }
			ctx.fillRect( ui.nic.id.x - 4, ui.nic.id.y - 3, 8, 6 ); ctx.shadowBlur = 0;
			const period = 1.1 + ( ( i * 0.37 ) % 0.9 );
			const p = ui.nic.ports[ 0 ];
			this._led( ctx, p.x - 8, p.y - 7, 1.8, OK, on && ( t % period ) > period * 0.35 );
			this._led( ctx, p.x + 8, p.y - 7, 1.8, AMBER, on );
			ctx.textAlign = 'right'; ctx.font = VT( 18 );
			ctx.fillStyle = on ? OK : st === 'down' ? BAD : INK2;
			ctx.fillText( on ? 'Online' : st === 'down' ? 'No response' : 'Unchecked', ui.lcd.x + ui.lcd.w - 14, ui.lcd.y + ui.lcd.h - 9 );
			ctx.textAlign = 'left';

		} );
		// the NAS's own LEDs
		this._led( ctx, this.nasNic.x, this.nasNic.y, 4, OK, true );
		const pa = t * 2.3;
		ctx.fillStyle = this.c.LCD1; ctx.fillRect( this.platter.x + Math.cos( pa ) * 22 - 2, this.platter.y + Math.sin( pa ) * 20 - 2, 4, 4 );

	}

	_paintHover( ctx, r ) {

		ctx.save();
		ctx.strokeStyle = this.c.ACC; ctx.lineWidth = 3; ctx.shadowColor = this.k( 'rgba(106,162,226,.85)' ); ctx.shadowBlur = 14;
		rr( ctx, r.x + 1.5, r.y + 2.5, r.w - 3, r.h - 5, 4 ); ctx.stroke();
		ctx.restore();
		if ( r.kind === 'server' ) {

			const s = r.ref, ui = s._ui;
			ctx.save(); rr( ctx, ui.lcd.x, ui.lcd.y, ui.lcd.w, ui.lcd.h, 5 ); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = this.k( 'rgba(60,110,180,.13)' ); ctx.fill(); ctx.restore();
			const k = ui.keys[ 0 ];
			rr( ctx, k.x, k.y, k.w, k.h, 4 ); ctx.fillStyle = this.k( 'rgba(29,91,166,.7)' ); ctx.fill(); ctx.strokeStyle = this.k( '#8cbcf2' ); ctx.lineWidth = 1.5; ctx.stroke();
			// its cable runs hot
			const c = this.cablePaths[ this.data.servers.indexOf( s ) ];
			if ( c ) this._cable( ctx, c.path, c.color, true );
			this._tip( ctx, s.host + '  ·  click for details', r );

		} else if ( r.kind === 'plugin' ) this._tip( ctx, r.ref.repo.replace( /^https:\/\//, '' ) + '  ·  click for details', r );
		else if ( r.url ) this._tip( ctx, r.url.replace( /^https:\/\//, '' ).replace( /\/pulls\?.*$/, '' ) + '  ·  click to open', r );

	}

	_tip( ctx, str, r ) {

		ctx.font = VT( 22 );
		const w = ctx.measureText( str ).width + 24, h = 30;
		const x = Math.min( X1 - w - 8, Math.max( X0 + 8, r.x + r.w / 2 - w / 2 ) );
		const y = r.y + r.h + h + 6 < GHZ_H - FOOT ? r.y + r.h + 2 : r.y - h - 2;
		rr( ctx, x, y, w, h, 5 ); ctx.fillStyle = this.k( 'rgba(4,10,20,.94)' ); ctx.fill(); ctx.strokeStyle = this.c.ACC; ctx.lineWidth = 1.5; ctx.stroke();
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		this._glowText( ctx, str, x + 12, y + 21, VT( 22 ), this.c.LCD1, this.c.GLOW, 3 );

	}

	// ---- the detail panel: over the server stack, his full text and links ----

	_paintPanel( ctx ) {

		const { kind, ref } = this.panel;
		const { x, y, w, h } = this.panelBox;
		this.buttons = [];
		ctx.save();
		ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 24;
		rr( ctx, x, y, w, h, 12 ); ctx.fillStyle = this.k( '#0b1019' ); ctx.fill(); ctx.shadowBlur = 0;
		ctx.strokeStyle = this.k( 'rgba(106,162,226,.6)' ); ctx.lineWidth = 2; ctx.stroke();
		ctx.restore();
		const pad = 30, by = y + h - pad - 52;
		ctx.save(); ctx.beginPath(); ctx.rect( x, y, w, by - 14 - y ); ctx.clip(); // the text never runs under the buttons
		let cy = y + pad;
		ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
		const thumb = kind === 'server' ? this.img( ref.thumb, ref.thumbLocal ) : kind === 'plugin' ? this.img( ref.icon, ref.iconLocal ) : null;
		const name = ref.name, sub = kind === 'server' ? ref.host : ref.repo.replace( /^https:\/\//, '' );
		const repoOnly = kind === 'server' && !! ref.repo && ref.url === ref.repo; // a repo with no site of its own: one GitHub button, not two
		if ( kind === 'server' ) {

			const tw = w - 2 * pad, th = Math.round( tw * 0.3 );
			this._glass( ctx, x + pad, cy, tw, th, 8 );
			if ( thumb ) {

				ctx.save(); rr( ctx, x + pad + 1, cy + 1, tw - 2, th - 2, 7 ); ctx.clip();
				const sc = Math.max( tw / thumb.width, th / thumb.height ); ctx.globalAlpha = 0.85; ctx.drawImage( thumb, x + pad, cy, thumb.width * sc, thumb.height * sc ); ctx.globalAlpha = 1;
				ctx.restore();

			}
			cy += th + 50;

		} else {

			if ( thumb ) { ctx.save(); rr( ctx, x + pad, cy, 72, 72, 14 ); ctx.clip(); ctx.drawImage( thumb, x + pad, cy, 72, 72 ); ctx.restore(); }
			cy += 120;

		}
		this._glowText( ctx, name, x + pad, cy, DOTO( 44 ), this.c.LCD1 );
		ctx.font = VT( 24 ); ctx.fillStyle = this.k( '#8fb8e8' ); ctx.fillText( sub + ( kind === 'server' ? '   ·   ' + ( ref.group === 'game' ? 'GAME' : repoOnly ? 'REPOSITORY' : 'LIVE SITE' ) : '   ·   ' + this.opt.pluginKind ), x + pad, cy + 32 );
		cy += 74;
		ctx.font = VT( 30 );
		for ( const l of wrap( ctx, ref.desc, w - 2 * pad, 3 ) ) { this._glowText( ctx, l, x + pad, cy, VT( 30 ), this.c.LCD1, this.c.GLOW, 3 ); cy += 30; }
		cy += 14;
		if ( kind === 'server' ) {

			ctx.font = VT( 24 );
			for ( const hl of ref.highlights.slice( 0, 4 ) ) {

				const ls = wrap( ctx, hl, w - 2 * pad - 26, 2 );
				ctx.fillStyle = this.c.ACC; ctx.fillRect( x + pad + 2, cy - 11, 8, 8 );
				ls.forEach( ( l, i ) => { ctx.fillStyle = FG2; ctx.fillText( l, x + pad + 24, cy + i * 24 ); } );
				cy += ls.length * 24 + 8;

			}
			cy += 10;
			for ( const [ k, v ] of Object.entries( ref.stack ) ) {

				ctx.font = VT( 22 ); ctx.fillStyle = INK2; ctx.fillText( k.toUpperCase(), x + pad, cy );
				let cx = x + pad + 130;
				for ( const t of [].concat( v ) ) {

					const tw = ctx.measureText( t ).width + 18;
					rr( ctx, cx, cy - 19, tw, 26, 4 ); ctx.fillStyle = this.k( 'rgba(47,111,187,.25)' ); ctx.fill(); ctx.strokeStyle = this.k( 'rgba(106,162,226,.45)' ); ctx.stroke();
					ctx.fillStyle = this.c.LCD1; ctx.fillText( t, cx + 9, cy ); cx += tw + 8;

				}
				cy += 34;

			}
			if ( ref.arch.length ) {

				cy += 8;
				ctx.font = VT( 22 ); ctx.fillStyle = INK2; ctx.fillText( 'HOW IT WORKS', x + pad, cy ); cy += 28;
				for ( const l of wrap( ctx, ref.arch.join( '  →  ' ), w - 2 * pad, 3 ) ) { ctx.fillStyle = this.c.LCD2; ctx.fillText( l, x + pad, cy ); cy += 24; }

			}

		} else {

			ctx.font = VT( 26 ); ctx.fillStyle = FG2;
			ctx.fillText( `★ ${ ref.stars } stars on GitHub`, x + pad, cy ); cy += 32;
			if ( ref.downloads ) { ctx.fillText( `⤓ ${ ref.downloads.toLocaleString() } downloads through Community Applications`, x + pad, cy ); cy += 32; }
			if ( ref.lang ) { ctx.fillStyle = INK2; ctx.fillText( 'Written in ' + ref.lang, x + pad, cy ); cy += 32; }

		}
		ctx.restore();
		// buttons along the bottom
		const links = kind === 'server' ? [ [ ref.go + ' ↗', ref.url, true ], ref.repo && ! repoOnly ? [ 'Source on GitHub ↗', ref.repo, false ] : null ] : [ [ 'Open on GitHub ↗', ref.repo, true ] ];
		let bx = x + pad;
		ctx.font = ARC( 20, 700 );
		for ( const l of links.filter( Boolean ) ) {

			const [ label, url, primary ] = l, bw = ctx.measureText( label ).width + 40;
			const hot = this.hoverKey === 'link:' + url;
			rr( ctx, bx, by, bw, 52, 8 ); ctx.fillStyle = primary ? ( hot ? this.k( '#3b80cf' ) : this.k( '#2f6fbb' ) ) : hot ? this.k( 'rgba(29,91,166,.7)' ) : this.k( 'rgba(6,28,58,.9)' ); ctx.fill();
			ctx.strokeStyle = hot ? this.k( '#cfe6ff' ) : this.k( '#8cbcf2' ); ctx.lineWidth = 1.5; ctx.stroke();
			ctx.fillStyle = this.k( '#eef5ff' ); ctx.fillText( label, bx + 20, by + 34 );
			this.buttons.push( { x: bx, y: by, w: bw, h: 52, kind: 'link', url, key: 'link:' + url } );
			bx += bw + 14;

		}
		const cw = 120, cx = x + w - pad - cw, hot = this.hoverKey === 'close';
		rr( ctx, cx, by, cw, 52, 8 ); ctx.fillStyle = hot ? this.k( 'rgba(29,91,166,.7)' ) : 'rgba(20,26,34,.95)'; ctx.fill(); ctx.strokeStyle = '#5b6878'; ctx.stroke();
		ctx.fillStyle = FG2; ctx.textAlign = 'center'; ctx.fillText( 'Close', cx + cw / 2, by + 34 ); ctx.textAlign = 'left';
		this.buttons.push( { x: cx, y: by, w: cw, h: 52, kind: 'close', key: 'close' } );

	}

}
