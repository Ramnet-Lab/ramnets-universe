import { icon, esc } from './icons.js';
import { knownSystems } from '../data/galaxy.js';
import { centerOf, STAR_T } from '../data/seed.js';
import { blackbodyRGB } from '../render/Blackbody.js';

const fmt = ( n ) => ( n || 0 ).toLocaleString( 'en-US' );

// The galaxy overlay: every account as a point ( its centre: a star or a black hole, see _index ), home account and its wormholes drawn bright.
// Two tabs on the find panel: Accounts ( the search ) and Gravitational anomalies ( the current system's wormholes and the galaxy's
// black holes, from the app's anomalies API: setAnomalies( { list, jump, target, canJump } ), see App.anomaliesList ). An anomaly's
// Jump goes there at once ( the wormhole transit ), its Target ( a wormhole here ) selects it and lays in the course.
export class GalaxyChart {

	constructor( { el, galaxy, callbacks = {} } ) {

		this.el = el;
		this.galaxy = galaxy;
		this.cb = callbacks;
		this.root = galaxy.accounts.get( galaxy.root ) || null;
		this.active = false;
		this.selected = null;
		this.results = [];
		this.resIndex = 0;
		this.yaw = 0.5;
		this.elev = Math.asin( 0.42 );
		this.zoom = 1;
		this.pan = [ 0, 0 ];
		this.dpr = 1;
		this.w = 0;
		this.h = 0;
		this.screen = null;
		this._fontsReady = false;
		this.tab = 'accounts';
		this.anom = null; // the app's anomalies API
		this.anomSort = 'size';
		this.anomList = [];

		this._index();

		el.innerHTML = `
<canvas data-c aria-label="Galaxy chart"></canvas>
<div class="mark"><h1>Galaxy chart</h1><p>Every account in ${ esc( galaxy.root ) }'s network. Pick one to travel there.</p></div>
<div class="topright">
 <div class="reads"><div class="r"><span class="lbl">Systems</span><span class="val" data-systems>${ fmt( galaxy.total || galaxy.accounts.size ) }</span></div><div class="r"><span class="lbl">Wormholes from home</span><span class="val" data-worms>${ fmt( this.wormholes.size ) }</span></div></div>
 <div class="tools"><button type="button" class="hidebtn" data-close><span class="txt">Close chart</span><kbd>G</kbd></button></div>
</div>
<div class="panel find"><div class="tabs" role="tablist"><button type="button" role="tab" data-tab="accounts" aria-selected="true" class="on">Accounts</button><button type="button" role="tab" data-tab="anomalies" aria-selected="false">Gravitational anomalies</button></div><label class="search">${ icon( 'search' ) }<input type="text" data-q placeholder="Find an account" aria-label="Find an account" autocomplete="off" spellcheck="false"></label><div class="res" data-res></div><div class="anom" data-anom hidden><div class="anom-head"><span data-anom-n></span><button type="button" data-sort aria-label="Sort">Size ▾</button></div><div class="anom-list" data-anom-list></div></div></div>
<aside class="panel card" hidden data-card></aside>
<div class="loading" role="status" aria-live="polite" hidden data-loading></div>
<div class="legend"><span><i style="width:7px;height:7px;background:#f2f1ee;border-radius:50%"></i>Home</span><span><i style="width:22px;height:1px;background:rgba(242,241,238,.5)"></i>Wormhole</span><span><i style="width:4px;height:4px;background:rgba(242,241,238,.5);border-radius:50%"></i>Uncharted system</span><span><i style="width:5px;height:5px;background:rgba(255,205,150,.85);border-radius:50%"></i>Star</span><span><i style="width:5px;height:5px;background:#050505;border:1px solid rgba(255,190,120,.8);border-radius:50%"></i>Black hole</span></div>`;
		this.canvas = el.querySelector( '[data-c]' );
		this.ctx = this.canvas.getContext( '2d' );
		this.$q = el.querySelector( '[data-q]' );
		this.$res = el.querySelector( '[data-res]' );
		this.$card = el.querySelector( '[data-card]' );
		this.$loading = el.querySelector( '[data-loading]' );
		this.$systems = el.querySelector( '[data-systems]' );
		this.$worms = el.querySelector( '[data-worms]' );
		this.$anom = el.querySelector( '[data-anom]' );
		this.$anomList = el.querySelector( '[data-anom-list]' );
		this.$anomN = el.querySelector( '[data-anom-n]' );
		this.$sort = el.querySelector( '[data-sort]' );
		el.querySelectorAll( '[data-tab]' ).forEach( ( b ) => b.addEventListener( 'click', () => this.setTab( b.dataset.tab ) ) );
		this.$sort.addEventListener( 'click', () => { this.anomSort = this.anomSort === 'size' ? 'name' : 'size'; this._renderAnomalies(); } );
		this.$anomList.addEventListener( 'click', ( e ) => {

			const row = e.target.closest( '[data-l]' );
			if ( ! row ) return;
			const login = row.dataset.l;
			if ( e.target.closest( '[data-jump]' ) ) { this.jump( login ); return; }
			if ( e.target.closest( '[data-target]' ) ) { this.target( login ); return; }
			this.select( login );

		} );

		el.querySelector( '[data-close]' ).addEventListener( 'click', () => this.cb.onClose && this.cb.onClose() );
		this.$q.addEventListener( 'input', () => this._search() );
		this.$q.addEventListener( 'keydown', ( e ) => {

			if ( e.key === 'ArrowDown' || e.key === 'ArrowUp' ) {

				e.preventDefault();
				if ( this.results.length ) { this.resIndex = ( this.resIndex + ( e.key === 'ArrowDown' ? 1 : this.results.length - 1 ) ) % this.results.length; this._renderResults(); }

			} else if ( e.key === 'Enter' ) {

				if ( this.tab === 'anomalies' ) { if ( this.anomList[ 0 ] ) this.select( this.anomList[ 0 ].login ); } else if ( this.results[ this.resIndex ] ) this.select( this.results[ this.resIndex ].login );

			} else if ( e.key === 'Escape' ) {

				e.stopPropagation();
				this.$q.blur();

			}

		} );
		this.$res.addEventListener( 'click', ( e ) => { const b = e.target.closest( '[data-l]' ); if ( b ) this.select( b.dataset.l ); } );
		this.$card.addEventListener( 'click', ( e ) => { if ( e.target.closest( '[data-travel]' ) && this.selected && this.cb.onTravel ) this.cb.onTravel( this.selected ); } );

		// drag rotates, wheel zooms, a click without movement picks a point
		let drag = null;
		this.canvas.addEventListener( 'pointerdown', ( e ) => {

			drag = { x: e.clientX, y: e.clientY, moved: 0 };
			this.canvas.setPointerCapture( e.pointerId );
			this.canvas.classList.add( 'drag' );

		} );
		this.canvas.addEventListener( 'pointermove', ( e ) => {

			if ( ! drag ) return;
			const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
			drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs( dx ) + Math.abs( dy );
			this.yaw += dx * 0.006;
			this.elev = Math.min( 1.45, Math.max( 0.1, this.elev - dy * 0.005 ) );
			this.redraw();

		} );
		const up = ( e ) => {

			if ( ! drag ) return;
			const moved = drag.moved;
			drag = null;
			this.canvas.classList.remove( 'drag' );
			if ( moved < 4 ) this._pick( e );

		};
		this.canvas.addEventListener( 'pointerup', up );
		this.canvas.addEventListener( 'pointercancel', () => { drag = null; this.canvas.classList.remove( 'drag' ); } );
		this.canvas.addEventListener( 'wheel', ( e ) => {

			e.preventDefault();
			this.zoom = Math.min( 8, Math.max( 0.5, this.zoom * Math.exp( - e.deltaY * 0.0012 ) ) );
			this.redraw();

		}, { passive: false } );

		// every merge of a full graph ( the first, and each refresh of the site's ) rebuilds the points in place: the view,
		// the search and the selection stay
		if ( galaxy.onChange ) galaxy.onChange( () => this.refresh() );

		this._ro = new ResizeObserver( () => { if ( this.active ) { this._size(); this.redraw(); } } );
		this._ro.observe( el );
		if ( document.fonts && document.fonts.load ) {

			Promise.all( [ document.fonts.load( '600 13px Barlow' ), document.fonts.ready ] ).then( () => { this._fontsReady = true; this.redraw(); } ).catch( () => { this._fontsReady = true; } );

		} else this._fontsReady = true;

	}

	// the points and the home wormholes from the galaxy's Maps ( the home slice at boot, the whole graph after ensureFull )
	_index() {

		const galaxy = this.galaxy;
		this.root = galaxy.accounts.get( galaxy.root ) || null;
		const known = this.root ? ( this.root.follows || [] ).filter( ( l ) => galaxy.accounts.has( l ) ) : [];
		this.wormholes = new Set( known );
		this.pts = [ ...galaxy.accounts.values() ].filter( ( a ) => Number.isFinite( a.x ) && Number.isFinite( a.y ) );
		this.m = this.pts.map( ( a ) => Math.log10( ( a.fw || 0 ) + 1 ) );
		this.at = new Map( this.pts.map( ( a, i ) => [ a.login, i ] ) );
		// each system's centre ( seed.js centerOf, as World builds it ): a star tinted by its temperature and as bright as its
		// deployments, or one of the 5 % black holes, a dark dot in a warm ring. Size from the followers either way. The points are
		// grouped by drawn style ( colour step x alpha step ), so each group fills as one path: the site's 8.5k accounts are then
		// a few hundred fills at most, not 8.5k
		const groups = new Map();
		this.holes = [];
		this.pts.forEach( ( a, i ) => {

			const c = centerOf( a.login, a, null );
			if ( c.kind === 'hole' ) { this.holes.push( { i, a: Math.min( 0.95, 0.35 + 0.3 * c.lum ) } ); return; }
			const tk = Math.round( 6 * Math.log( c.temp / STAR_T[ 0 ] ) / Math.log( STAR_T[ 1 ] / STAR_T[ 0 ] ) ); // 7 colour steps
			const ak = Math.round( Math.min( 0.95, ( 0.12 + this.m[ i ] * 0.11 ) * ( 0.55 + 0.45 * c.lum ) ) * 25 );
			const k = tk * 100 + ak;
			if ( ! groups.has( k ) ) groups.set( k, [] );
			groups.get( k ).push( i );

		} );
		this.groups = [ ...groups ].map( ( [ k, idx ] ) => {

			const T = STAR_T[ 0 ] * Math.pow( STAR_T[ 1 ] / STAR_T[ 0 ], Math.floor( k / 100 ) / 6 );
			const rgb = blackbodyRGB( T ).map( ( v ) => Math.round( 255 * ( 0.55 + 0.45 * v ) ) );
			return { style: `rgba(${ rgb.join( ',' ) },${ ( ( k % 100 ) / 25 ).toFixed( 2 ) })`, idx: Int32Array.from( idx ) };

		} );
		this.screen = null;

	}

	// the whole galaxy has arrived: rebuild the points, the readouts and any open search
	refresh() {

		this._index();
		if ( this.$systems ) this.$systems.textContent = fmt( this.galaxy.total || this.galaxy.accounts.size );
		if ( this.$worms ) this.$worms.textContent = fmt( this.wormholes.size );
		this.$loading.hidden = true;
		this.$q.disabled = false;
		if ( this.$q.value.trim() || this.tab === 'anomalies' ) this._search();
		if ( this.selected ) this.select( this.selected );
		this.redraw();

	}

	// the chart needs every account: the first opening fetches the graph and shows a short loading state
	_needFull() {

		const g = this.galaxy;
		if ( g.full || this._loadingFull ) return;
		this._loadingFull = true;
		this.$loading.hidden = false;
		this.$loading.innerHTML = `<span>Charting ${ fmt( knownSystems( g ) ) } systems</span>`;
		g.ensureFull().then( () => { this._loadingFull = false; if ( ! g.onChange ) this.refresh(); } ).catch( () => {

			this._loadingFull = false;
			this.$loading.hidden = false;
			this.$loading.innerHTML = '<span>The full chart could not load.</span><button type="button" data-retry>Try again</button>';
			this.$loading.querySelector( '[data-retry]' ).addEventListener( 'click', () => this._needFull() );

		} );

	}

	destroy() {

		this._ro.disconnect();

	}

	setActive( v ) {

		this.active = v;
		if ( v ) { this._size(); this.redraw(); this._needFull(); if ( this.tab === 'anomalies' ) this._renderAnomalies(); }

	}

	_size() {

		const dpr = window.devicePixelRatio || 1;
		const w = this.el.clientWidth, h = this.el.clientHeight;
		if ( ! w || ! h ) return;
		this.dpr = dpr; this.w = w; this.h = h;
		this.canvas.width = Math.round( w * dpr );
		this.canvas.height = Math.round( h * dpr );

	}

	// 'accounts' ( the search ) or 'anomalies' ( wormholes and black holes ): the text field searches the tab's list
	setTab( id ) {

		if ( id !== 'accounts' && id !== 'anomalies' ) return;
		this.tab = id;
		this.el.querySelectorAll( '[data-tab]' ).forEach( ( b ) => { const on = b.dataset.tab === id; b.classList.toggle( 'on', on ); b.setAttribute( 'aria-selected', on ? 'true' : 'false' ); } );
		const an = id === 'anomalies';
		this.$q.placeholder = an ? 'Filter wormholes and black holes' : 'Find an account';
		this.$q.setAttribute( 'aria-label', this.$q.placeholder );
		this.$res.hidden = an;
		this.$anom.hidden = ! an;
		if ( an ) { this._needFull(); this._renderAnomalies(); } else this._search();
		this.redraw();

	}

	setAnomalies( api ) {

		this.anom = api || null;
		if ( this.tab === 'anomalies' ) this._renderAnomalies();

	}

	// the list from the app ( fresh each time: the system and the distances change ), filtered by the text and sorted
	_renderAnomalies() {

		if ( ! this.$anomList ) return;
		const all = this.anom ? this.anom.list() : [];
		const needle = this.$q.value.trim().toLowerCase();
		const pass = ( a ) => ! needle || a.login.toLowerCase().includes( needle ) || ( a.centre || '' ).toLowerCase().includes( needle );
		const by = this.anomSort === 'name' ? ( a, b ) => a.login.localeCompare( b.login ) : ( a, b ) => b.size - a.size || a.login.localeCompare( b.login );
		const worms = all.filter( ( a ) => a.kind === 'wormhole' && pass( a ) );
		if ( this.anomSort === 'name' ) worms.sort( by ); // by size they stay nearest first
		const holes = all.filter( ( a ) => a.kind === 'hole' && pass( a ) ).sort( by );
		this.anomList = worms.concat( holes );
		this.$sort.textContent = this.anomSort === 'size' ? 'Size ▾' : 'Name ▴';
		this.$anomN.textContent = `${ worms.length } wormhole${ worms.length === 1 ? '' : 's' } · ${ fmt( holes.length ) } black hole${ holes.length === 1 ? '' : 's' }`;
		const dist = ( d ) => ! Number.isFinite( d ) ? '' : d < 1000 ? `${ d.toFixed( 0 ) } M` : d < 1e6 ? `${ ( d / 1000 ).toFixed( d < 1e4 ? 1 : 0 ) }k M` : `${ ( d / 1e6 ).toFixed( 1 ) }M M`;
		const row = ( a ) => {

			const can = this.anom && this.anom.canJump ? this.anom.canJump( a.login ) : true;
			const why = a.here ? 'You are in this system' : can ? `Jump to ${ a.login } now` : 'Not during the opening or a jump';
			const meta = a.kind === 'wormhole' ? `<span class="an-m">${ dist( a.distanceM ) }</span>` : `<span class="an-bar" title="Size ${ Math.round( a.size * 100 ) } %"><i style="width:${ Math.max( 4, Math.round( a.size * 100 ) ) }%"></i></span>`;
			return `<div class="an-row${ a.login === this.selected ? ' sel' : '' }${ a.home ? ' home' : '' }" data-l="${ esc( a.login ) }" data-k="${ a.kind }"><i class="an-ic ${ a.kind }"></i><span class="an-n" title="${ esc( a.centre || '' ) }">${ esc( a.login ) }${ a.home ? '<small>home</small>' : '' }</span>${ meta }${ a.kind === 'wormhole' ? '<button type="button" data-target title="Select it and lay in a course">Target</button>' : '' }<button type="button" class="jump" data-jump${ can && ! a.here ? '' : ' disabled' } title="${ esc( why ) }">${ a.here ? 'Here' : 'Jump' }</button></div>`;

		};
		this.$anomList.innerHTML = `<div class="an-g">Wormholes from this system</div>${ worms.length ? worms.map( row ).join( '' ) : '<div class="none">None here.</div>' }<div class="an-g">Black holes</div>${ holes.length ? holes.map( row ).join( '' ) : '<div class="none">No black hole matches.</div>' }`;

	}

	// an anomaly's Jump: the chart closes and the jump starts ( nothing when it cannot start now )
	jump( login ) {

		const a = this.anom;
		if ( ! a || ( a.canJump && ! a.canJump( login ) ) ) return false;
		if ( this.cb.onClose ) this.cb.onClose();
		return a.jump( login );

	}

	// a wormhole's Target: the chart closes, the wormhole is selected and the course laid in
	target( name ) {

		const a = this.anom;
		if ( ! a ) return false;
		if ( this.cb.onClose ) this.cb.onClose();
		return a.target( name );

	}

	_search() {

		if ( this.tab === 'anomalies' ) { this._renderAnomalies(); return; }
		const q = this.$q.value;
		if ( q.trim() ) this._needFull(); // an account search covers every account
		if ( ! q.trim() ) this.results = [];
		else {

			// logins that contain the text first (by followers), then accounts matched by display name
			const needle = q.trim().toLowerCase();
			const all = this.galaxy.search( q ).filter( ( r ) => r.type === 'account' ).map( ( r ) => ( { login: r.login, fw: ( this.galaxy.accounts.get( r.login ) || {} ).fw || 0, byLogin: r.login.toLowerCase().includes( needle ) } ) );
			const byFw = ( a, b ) => b.fw - a.fw;
			this.results = [ ...all.filter( ( r ) => r.byLogin ).sort( byFw ), ...all.filter( ( r ) => ! r.byLogin ).sort( byFw ) ].slice( 0, 8 );

		}

		this.resIndex = 0;
		this._renderResults();

	}

	_renderResults() {

		if ( ! this.$q.value.trim() ) { this.$res.innerHTML = ''; return; }
		this.$res.innerHTML = this.results.length ? this.results.map( ( r, i ) =>
			`<button type="button" data-l="${ esc( r.login ) }"${ i === this.resIndex ? ' class="sel"' : '' }>${ esc( r.login ) }<span>${ fmt( r.fw ) }</span></button>` ).join( '' )
			: '<div class="none">No account matches.</div>';

	}

	select( login ) {

		const a = login ? this.galaxy.accounts.get( login ) : null;
		this.selected = a ? login : null;
		if ( ! a ) { this.$card.hidden = true; this.redraw(); return; }
		const tag = login === this.galaxy.root ? 'Home system' : this.wormholes.has( login ) ? 'Wormhole from home, 1 jump' : 'Uncharted system';
		const planets = ( a.top || [] ).length + ( a.own || [] ).length;
		const ce = centerOf( a.login, a, null );
		const centre = ce.kind === 'hole' ? 'Black hole' : `${ ce.temp < 4000 ? 'Red' : ce.temp < 5500 ? 'Orange' : ce.temp < 7500 ? 'Yellow-white' : 'Blue-white' } star`;
		this.$card.innerHTML = `
<h2>${ esc( a.login ) }</h2><div class="lang">${ tag }</div>
<div class="grid">
 <div><div class="lbl">Followers</div><div class="val">${ fmt( a.fw ) }</div></div>
 <div><div class="lbl">Planets</div><div class="val">${ fmt( planets ) }</div></div>
 <div><div class="lbl">Follows</div><div class="val">${ fmt( a.fg ?? ( a.follows || [] ).length ) }</div></div>
 <div><div class="lbl">Public repos</div><div class="val">${ fmt( a.rp ) }</div></div>
 <div><div class="lbl">Centre</div><div class="val">${ centre }</div></div>
 <div><div class="lbl">Deployed</div><div class="val">${ ce.dp == null ? 'unknown' : fmt( ce.dp ) }</div></div>
</div>
<div class="acts"><button type="button" class="btn pri" data-travel>${ icon( 'nav' ) }Travel through the wormhole</button></div>`;
		this.$card.hidden = false;
		if ( this.tab === 'anomalies' ) this.$anomList.querySelectorAll( '.an-row' ).forEach( ( r ) => r.classList.toggle( 'sel', r.dataset.l === login ) );
		this.redraw();

	}

	_project( a ) {

		const ca = Math.cos( this.yaw ), sa = Math.sin( this.yaw );
		const X = a.x * ca - a.y * sa, Y = a.x * sa + a.y * ca;
		const S = 560 * Math.min( this.w / 1440, this.h / 900 ) * this.zoom;
		const tilt = Math.sin( this.elev ), zk = 1.7 * Math.cos( this.elev );
		return [ this.w / 2 + X * S + this.pan[ 0 ], this.h * 0.5222 + Y * S * tilt - a.z * S * zk + this.pan[ 1 ] ];

	}

	redraw() {

		if ( ! this.active || ! this.w ) return;
		const c = this.ctx;
		c.setTransform( this.dpr, 0, 0, this.dpr, 0, 0 );
		c.clearRect( 0, 0, this.w, this.h );
		const n = this.pts.length;
		const sp = this.screen && this.screen.length === n * 2 ? this.screen : ( this.screen = new Float32Array( n * 2 ) );
		const ca = Math.cos( this.yaw ), sa = Math.sin( this.yaw );
		const S = 560 * Math.min( this.w / 1440, this.h / 900 ) * this.zoom;
		const tilt = Math.sin( this.elev ), zk = 1.7 * Math.cos( this.elev );
		const ox = this.w / 2 + this.pan[ 0 ], oy = this.h * 0.5222 + this.pan[ 1 ];
		for ( let i = 0; i < n; i ++ ) {

			const a = this.pts[ i ]; // as _project
			sp[ i * 2 ] = ox + ( a.x * ca - a.y * sa ) * S;
			sp[ i * 2 + 1 ] = oy + ( a.x * sa + a.y * ca ) * S * tilt - a.z * S * zk;

		}

		const w = this.w, h = this.h;
		for ( const grp of this.groups ) {

			c.fillStyle = grp.style;
			c.beginPath();
			for ( const i of grp.idx ) {

				const x = sp[ i * 2 ], y = sp[ i * 2 + 1 ], r = 0.6 + this.m[ i ] * 0.32;
				if ( x < - r || y < - r || x > w + r || y > h + r ) continue; // off the canvas when zoomed in
				c.moveTo( x + r, y );
				c.arc( x, y, r, 0, 7 );

			}

			c.fill();

		}

		// the black holes: a dark core in a warm accretion ring
		c.strokeStyle = 'rgba(255,190,120,0.75)'; c.lineWidth = 0.9;
		c.fillStyle = '#050505';
		for ( const hl of this.holes ) {

			const i = hl.i, x = sp[ i * 2 ], y = sp[ i * 2 + 1 ], r = 1.4 + this.m[ i ] * 0.45;
			if ( x < - r || y < - r || x > w + r || y > h + r ) continue;
			c.globalAlpha = hl.a;
			c.beginPath(); c.arc( x, y, r, 0, 7 ); c.fill(); c.stroke();
			if ( this.tab === 'anomalies' ) { c.globalAlpha = 0.5; c.beginPath(); c.arc( x, y, r + 4, 0, 7 ); c.stroke(); } // the tab rings every hole

		}

		c.globalAlpha = 1;
		const idx = ( l ) => this.at.has( l ) ? this.at.get( l ) : -1;
		if ( this.root ) {

			const hi = idx( this.root.login );
			if ( hi >= 0 ) {

				const hx = sp[ hi * 2 ], hy = sp[ hi * 2 + 1 ];
				c.strokeStyle = 'rgba(242,241,238,.32)'; c.lineWidth = 0.8;
				for ( const l of this.wormholes ) {

					const j = idx( l );
					if ( j < 0 ) continue;
					c.beginPath(); c.moveTo( hx, hy ); c.lineTo( sp[ j * 2 ], sp[ j * 2 + 1 ] ); c.stroke();

				}

				c.fillStyle = '#f2f1ee'; c.beginPath(); c.arc( hx, hy, 3.5, 0, 7 ); c.fill();
				if ( this._fontsReady ) { c.font = "600 13px 'Barlow', sans-serif"; c.fillText( this.root.login, hx + 10, hy + 4 ); }

			}

		}

		if ( this.selected && this.selected !== ( this.root && this.root.login ) ) {

			const k = idx( this.selected );
			if ( k >= 0 ) {

				const x = sp[ k * 2 ], y = sp[ k * 2 + 1 ];
				c.strokeStyle = '#f2f1ee'; c.lineWidth = 1; c.beginPath(); c.arc( x, y, 10, 0, 7 ); c.stroke();
				c.fillStyle = '#f2f1ee';
				if ( this._fontsReady ) { c.font = "600 13px 'Barlow', sans-serif"; c.fillText( this.selected, x + 16, y + 4 ); }

			}

		}

	}

	_pick( e ) {

		const r = this.canvas.getBoundingClientRect();
		const x = e.clientX - r.left, y = e.clientY - r.top;
		const sp = this.screen;
		if ( ! sp ) return;
		let best = -1, bd = 12 * 12;
		for ( let i = 0; i < this.pts.length; i ++ ) {

			const d = ( sp[ i * 2 ] - x ) ** 2 + ( sp[ i * 2 + 1 ] - y ) ** 2;
			if ( d < bd ) { bd = d; best = i; }

		}

		if ( best >= 0 ) this.select( this.pts[ best ].login );

	}

}
