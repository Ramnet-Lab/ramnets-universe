import { Mesh, Vector3, Matrix4, BoxGeometry } from '../engine/index.js';
import { Soup, basisMatrix } from './Soup.js';
import { swivelChair } from './CockpitBuild.js';
import { HOLO_BROWSER, browserFrame, browserQuads, browserSeat, CABIN_PRACTICALS } from './layout.js';
import { CABIN_WALK, SEAT } from '../ship/ShipGeometry.js';
import { BrowserScreen } from './browser/BrowserScreen.js';
import { KeyboardScreen } from './browser/KeyboardScreen.js';
import { RelayClient, relayUrl } from './browser/relay.js';
import { LinkAudio } from './browser/LinkAudio.js';
import { HoloStation, holoMaterial, projectorBar, glassRing, padRect } from './holo/index.js';

// The holo browser: a crew desk on the bridge's port side, abeam of the helm ( layout HOLO_BROWSER, the science station's mirror ). Over
// the desk's far half floats a browser pane as a hologram, fed by a projector bar along the desk's back edge; on the desk top lies a
// keyboard made of light ( legends and outlines only, no keycaps ). The browser is the Quantum Link ( src/cockpit/browser/ ): a real
// browser on the ship's relay, streamed onto the pane, with a GitHub tab on the current system's account and a CyberWatch tab.
//
// Wiring ( the App ): new HoloBrowser( app ) once the cockpit and the post are built; frame( dt ) each cockpit frame. It is built on
// the holo kit ( src/cockpit/holo/ ): a HoloStation gives the seat ( station 'browser': sit with F beside it, Esc stands up ), mounts
// the two canvases as the screens 'web_pane' and 'web_keys' drawn by the post's hologram overlay, and routes a click's action to act
// ( { open: url } opens the real page in a new tab, inside the click's event ).
//
// The link stays up while the visitor is aboard ( cockpit mode, seated anywhere or on foot ): on standby ( about 1 fps, no idle
// timeout ) away from the desk, active when seated at it or zoomed onto the pane. It is let go when the visitor leaves the cockpit ( after
// LEAVE_S, so a quick look outside does not spend one of the relay's few new sessions ), when the tab has been hidden for HIDE_S, or
// on pagehide; it comes back on return. App calls away( dt ) each frame outside the cockpit.
//
// The page's sound ( LinkAudio ) plays through the ship's audio from the desk: placed each frame by the listener's distance and
// side, toggled by the toolbar's speaker, the desk's ♪ key or Ctrl M ( off asks the relay to stop sending ), silent outside the
// cockpit, and dropped whole on every new session.

// ------------------------------------------------------------------------------------------------ walk boxes and a practical light

const FLOOR = CABIN_WALK.floor;
const B = HOLO_BROWSER;

// the desk's arc and, apart, the chair, as walk obstacles grown by the body radius ( eye space, like CABIN_WALK's boxes )
export function browserObstacles() {

	const F = browserFrame(), e = B.eye, R = CABIN_WALK.radius ?? 0.23;
	const bound = ( pts ) => ( { min: [ Math.min( ...pts.map( ( p ) => p.x ) ) - R, FLOOR, Math.min( ...pts.map( ( p ) => p.z ) ) - R ], max: [ Math.max( ...pts.map( ( p ) => p.x ) ) + R, FLOOR + 0.02, Math.max( ...pts.map( ( p ) => p.z ) ) + R ] } );
	const desk = [];
	for ( let i = 0; i <= 12; i ++ ) for ( const r of [ B.deskIn + 0.1, B.deskOut ] ) { const t = ( i / 6 - 1 ) * B.deskSpan; desk.push( F.at( e.x + r * Math.sin( t ), 0, e.z - r * Math.cos( t ) ) ); }
	const chair = [];
	for ( let i = 0; i < 8; i ++ ) { const a = i / 8 * Math.PI * 2; chair.push( F.at( 0.3 * Math.sin( a ), 0, 0.3 * Math.cos( a ) ) ); }
	return [ bound( desk ), bound( chair ) ];

}

let registered = false;
export function registerHoloBrowser() {

	if ( registered ) return;
	registered = true;
	if ( Array.isArray( CABIN_WALK.obstacles ) ) CABIN_WALK.obstacles.push( ...browserObstacles() );
	// the projector bar throws a little cyan light up and back over the desk and the operator ( hull metres )
	const F = browserFrame(), [ a, b ] = projectorEnds();
	const hull = ( p ) => [ p.x + SEAT.x, p.y + SEAT.y + 0.05, p.z + SEAT.z ];
	const n = F.back.clone().multiplyScalar( 0.6 ).add( F.up ).normalize();
	CABIN_PRACTICALS.push( { a: hull( a ), b: hull( b ), col: [ 0.25, 0.75, 1.0 ], k: 0.32, n: [ n.x, n.y, n.z ], soft: 0.08, range: 2.4 } );

}

// the projector bar's two ends, eye space, on the desk top: a straight bar under the pane, parallel to it
function projectorEnds() {

	const F = browserFrame(), e = B.eye, d = B.projector * 0.9, hw = 0.72;
	const c = F.at( e.x, B.deskY + 0.03, e.z - d );
	return [ c.clone().addScaledVector( F.right, - hw ), c.clone().addScaledVector( F.right, hw ) ];

}

// the seat for the cockpit ( Cockpit.addSeat ): eye space
function browserSeatSpec() {

	const s = browserSeat();
	return { eye: s.eye, yaw: s.yaw, pitch: B.pitch, yawLim: B.yawLim, pitchMin: B.pitchMin, pitchMax: B.pitchMax, base: B.base.clone(), sitR: B.sitR, nearR: 3.5, standAt: browserFrame().at( 0, 0, 0.95 ) };

}

registerHoloBrowser();

// ------------------------------------------------------------------------------------------------ geometry

const BODY = [ 0, 0, 0 ], TRIM = [ 1, 0, 0 ], KNOB = [ 2, 0, 0 ];

// the desk, the projector bar and the chair, eye space: { frame ( the cabin's panel material ), seat ( the chair's ), lamps }
export function buildHoloBrowserDesk() {

	const F = browserFrame(), M = basisMatrix( F.right, F.up, F.back, B.base );
	const dash = new Soup(), seat = new Soup(), lamps = new Soup();
	const L = ( x, y, z ) => F.at( x, y, z );
	const dirL = ( x, y, z ) => new Vector3().addScaledVector( F.right, x ).addScaledVector( F.up, y ).addScaledVector( F.back, z ).normalize();
	const block = ( soup, x, y, z, w, h, d, col ) => soup.addGeometry( new BoxGeometry( w, h, d ), col, new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( x, y, z ) ) );
	const ex = B.eye.x, ez = B.eye.z;
	const arcP = ( t, r, y ) => L( ex + r * Math.sin( t ), y, ez - r * Math.cos( t ) );
	const arcN = ( t, s ) => dirL( s * Math.sin( t ), 0, - s * Math.cos( t ) );

	// the deck plate under desk and chair
	block( dash, 0, 0.011, - 0.35, 2.4, 0.022, 2.05, TRIM );

	// the desk: a ring segment round the eye, deeper than the science desk's, with a dark top for the projected keys
	const N = 12, t0 = - B.deskSpan, t1 = B.deskSpan, top = B.deskY, th = 0.05, ri = B.deskIn, ro = B.deskOut;
	for ( let i = 0; i < N; i ++ ) {

		const a = t0 + ( t1 - t0 ) * i / N, b = t0 + ( t1 - t0 ) * ( i + 1 ) / N, m = ( a + b ) / 2;
		dash.quad( arcP( a, ri, top ), arcP( a, ro, top ), arcP( b, ro, top ), arcP( b, ri, top ), F.up, KNOB );
		dash.quad( arcP( a, ri, top - th ), arcP( b, ri, top - th ), arcP( b, ro, top - th ), arcP( a, ro, top - th ), F.up.clone().negate(), BODY );
		dash.quad( arcP( a, ri, top ), arcP( b, ri, top ), arcP( b, ri, top - th ), arcP( a, ri, top - th ), arcN( m, - 1 ), TRIM );
		dash.quad( arcP( b, ro, top ), arcP( a, ro, top ), arcP( a, ro, top - th ), arcP( b, ro, top - th ), arcN( m, 1 ), TRIM );
		const rp = ro - 0.1, yb = 0.022;
		dash.quad( arcP( b, rp, top - th ), arcP( a, rp, top - th ), arcP( a, rp, yb ), arcP( b, rp, yb ), arcN( m, - 1 ), BODY );
		dash.quad( arcP( a, ro - 0.03, top - th ), arcP( b, ro - 0.03, top - th ), arcP( b, ro - 0.03, yb ), arcP( a, ro - 0.03, yb ), arcN( m, 1 ), BODY );
		// the glow line under the front edge
		lamps.quad( arcP( a, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.016, top - th - 0.0005 ), arcP( a, ri + 0.016, top - th - 0.0005 ), F.up.clone().negate(), [ 0.35, 0, 0 ] );

	}

	// end pedestals under the wings
	for ( const s of [ - 1, 1 ] ) {

		const t = s * ( B.deskSpan - 0.06 ), r = ( ri + ro ) / 2 + 0.06, p = [ ex + r * Math.sin( t ), ez - r * Math.cos( t ) ];
		const w = new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( p[ 0 ], ( top - th ) / 2 + 0.011, p[ 1 ] ) ).multiply( new Matrix4().makeRotationY( - t ) );
		dash.addGeometry( new BoxGeometry( 0.06, top - th - 0.022, ro - ri - 0.12 ), TRIM, w );

	}

	// the projector bar under the pane, with the keyboard's lens facing the operator
	{

		const [ a, b ] = projectorEnds();
		projectorBar( dash, a, b, F.back, { trim: TRIM, knob: KNOB, deskY: B.base.y + top } );

	}

	// the chair, as the science station's
	swivelChair( seat, M, B.yaw );

	return { frame: dash.toGeometry(), seat: seat.toGeometry(), lamps: lamps.toGeometry() };

}

// the desk keyboard's quad's spill and the glass ( the kit's ring glass over the desk's own ring )
function deskGlass() {

	const F = browserFrame();
	const { geometry, edges } = glassRing( F, B.eye, { rIn: B.deskIn, rOut: B.deskOut, span: B.deskSpan, y: B.deskY } );
	return { geometry, edges, pads: [ padRect( F, B.eye, browserQuads().web_keys ) ] };

}

// a canvas as a hologram ( kept for the stations that prototyped on it: the kit's holoMaterial )
export const holoCanvasMaterial = ( name, texture, kind = 0 ) => holoMaterial( 'browser ' + name, texture, { desk: !! kind } );

// ------------------------------------------------------------------------------------------------ the station

export class HoloBrowser {

	// opts: relay: { url, WebSocket, decode } ( tests: a mock relay )
	constructor( app, { relay } = {} ) {

		this.app = app;
		const c = this.cockpit = app.cockpit, ship = c.ship;
		const res = typeof window !== 'undefined' && window.matchMedia && window.matchMedia( '(pointer: coarse)' ).matches ? 1.1 : 1.5;
		this.relay = new RelayClient( { url: relayUrl(), ...( relay || {} ) } );
		this.pane = new BrowserScreen( this.relay, res, { login: this.login() } );
		this.sound = new LinkAudio( () => this.app.audio );
		this.relay.onAudio = ( ms, seq, opus ) => this.sound.packet( ms, seq, opus );
		this.relay.onReset = () => this.sound.reset();
		this.pane.sound = this.sound;
		this.pane.onSound = () => this.toggleSound();
		this.leaveS = 15; this.hideS = 60; // s
		this._outT = 0; this._hidden = false; this._gone = false;
		if ( typeof document !== 'undefined' && typeof window !== 'undefined' ) {

			this._onVis = () => {

				clearTimeout( this._hideTimer );
				if ( document.hidden ) this.relay.setMode( 'standby' ); // no frames run while hidden: standby now, released after hideS
				if ( document.hidden ) this._hideTimer = setTimeout( () => { this._hidden = true; this.relay.release(); }, this.hideS * 1000 );
				else this._hidden = false;

			};
			this._onHide = () => { this._gone = true; this.relay.release(); };
			this._onShow = () => { this._gone = false; };
			document.addEventListener( 'visibilitychange', this._onVis );
			window.addEventListener( 'pagehide', this._onHide );
			window.addEventListener( 'pageshow', this._onShow );

		}
		this.keys = new KeyboardScreen( Math.min( 1.5, res ) );
		this.keys.onKey = ( e ) => this.key( e );

		// the desk, in the cabin's own materials
		const g = buildHoloBrowserDesk();
		const frameMat = ship.parts.cabin_frame?.material, seatMat = ship.parts.cockpit_seat?.material, lampMat = ship.cockpitMaterials?.lamps;
		this.meshes = [];
		if ( frameMat ) this.meshes.push( ship.addInterior( 'holo_browser_desk', new Mesh( g.frame, frameMat ) ) );
		if ( seatMat ) this.meshes.push( ship.addInterior( 'holo_browser_chair', new Mesh( g.seat, seatMat ) ) );
		if ( lampMat ) this.meshes.push( ship.addInterior( 'holo_browser_lamps', new Mesh( g.lamps, lampMat ) ) );
		this.triangles = [ g.frame, g.seat, g.lamps ].reduce( ( n, x ) => n + ( x.index ? x.index.count : x.attributes.position.count ) / 3, 0 );

		// the hologram: the pane and its scrim and beam, the keys on the desk, the projection glass, the seat and the real keyboard
		const st = this.station = new HoloStation( app, { name: 'browser', prefix: 'web_', seat: browserSeatSpec() } );
		const q = browserQuads();
		st.mount( { pane: { screen: this.pane, quad: q.web_pane }, keys: { screen: this.keys, quad: q.web_keys, desk: true } }, { act: ( a ) => this.act( a ), beams: { pane: projectorEnds() }, wake: () => this.wake } );
		st.glass( deskGlass() );
		st.keyboard( { onKey: ( e ) => this.pane.key( e ), pad: this.keys, paste: ( t ) => this.pane.paste( t ),
			mods: ( e ) => /^[lLaArRmM]$/.test( e.key ) || ( this.relay.live && ! this.pane.addr.focus && /^[cCxXzZyYfF]$/.test( e.key ) ), alts: /^Arrow(Left|Right)$/ } );
		this.holo = st.holo;
		this.meshes.push( ...st.meshes );

	}

	// the GitHub account of the system the ship is in ( the GitHub tab follows it )
	login() {

		const l = this.app.world && this.app.world.login;
		return typeof l === 'string' && /^[A-Za-z0-9-]{1,39}$/.test( l ) ? l : 'Ramnet-Lab';

	}

	// seated at the desk ( the keys are captured )
	get seated() { return this.station.seated; }

	frame( dt = 0 ) {

		const near = this.station.near, R = this.relay, P = this.pane;
		P.setLogin( this.login() ); // arrival, a galaxy jump: the GitHub tab follows
		this.station.frame( dt );
		const shown = !! this.cockpit.viewer && this.cockpit.viewer.feeds( 'web_pane' ); // on the main viewer: live frames wherever the pilot is
		P.away = ! near && ! shown;
		this._outT = 0;
		if ( this._hidden || this._gone || ! R.available ) R.release();
		else {

			const [ w, h ] = P.liveSize;
			R.hold( { w, h, first: () => P.firstUrl() } );
			R.setMode( ( near && P.direct ) || shown ? 'active' : 'standby' );

		}
		R.tick( dt );
		this._placeSound( 1 );

	}

	// the sound from the desk: the eye's distance to the pane and which side of the view it is on
	_placeSound( k ) {

		const c = this.cockpit, q = browserQuads().web_pane;
		const d = q.center.clone().sub( c.eye ), dist = d.length();
		d.applyQuaternion( c.headQuat.clone().invert() );
		this.sound.place( dist, dist > 1e-3 ? d.x / dist : 0, k );

	}

	// the speaker toggle ( toolbar, desk key, Ctrl M )
	toggleSound() {

		this.sound.setOn( ! this.sound.on );
		this.relay.setAudio( this.sound.on );
		this.pane.dirty = true;

	}

	// a frame outside the cockpit: the link is let go after LEAVE_S
	away( dt = 0 ) {

		const R = this.relay;
		this.pane.away = true;
		R.setMode( 'standby' );
		this._placeSound( 0 ); // not heard outside the ship
		this._outT += dt;
		if ( R.keep && this._outT > this.leaveS ) R.release();
		R.tick( dt );

	}

	// the pane repaints when a picture comes even with nobody near ( the cockpit's holo group asks ): standby's one a second
	get wake() { return this.pane.dirty; }

	// what a click on the pane or the keys returned ( Cockpit.pointerUp's browser ): open a real tab when asked ( inside the click )
	act( a ) {

		if ( ! a || ! a.open ) return;
		if ( ! /^(https?:\/\/|mailto:)/i.test( a.open ) ) return;
		try { window.open( a.open, '_blank', 'noopener,noreferrer' ); } catch { /* blocked: nothing to do */ }

	}

	// a key typed on the desk or the real keyboard
	key( e ) { return this.station.key( e ); }

	dispose() {

		this.relay.release();
		this.sound.dispose();
		clearTimeout( this._hideTimer );
		if ( this._onVis ) { document.removeEventListener( 'visibilitychange', this._onVis ); window.removeEventListener( 'pagehide', this._onHide ); window.removeEventListener( 'pageshow', this._onShow ); }
		this.station.dispose();

	}


}
