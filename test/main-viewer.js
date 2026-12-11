// The main viewer ( src/cockpit/MainViewer.js ), run by test/run.mjs ( node test/run.mjs main-viewer ).
//   projector  the helm's overhead lamp is the one projector ( its light strip gives way to the lens ); the picture stands in the
//              windshield before the seat, faces the eye, in view at rest and clear of the header
//   tabs       every console screen on the bridge has a PASS TO MAIN VIEWER tab ( the helm, the GHz rack, the holo browser, every crew
//              station's panes, the science station ); the pads, keyboards and Mars have none
//   pass       each station's tab passes its screen ( a ray through the tab, then a real click at the helm ); the viewer samples that
//              screen's own texture ( no copy, no second render ) and captions it; the source runs with nobody near it
//   replace    passing another screen replaces the first; one source at a time
//   clear      the helm's CLEAR MAIN VIEWER tab and the G key clear it; the beam and the lens light only while projecting
import { CABIN_LIGHTS, SEAT } from '../src/ship/ShipGeometry.js';
import { VIEWER, viewerBox, passable, caption, CLEAR_KEY } from '../src/cockpit/MainViewer.js';
import { STATIONS, cockpitView } from '../src/cockpit/layout.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

async function run() {

	// ---- projector ----
	const proj = CABIN_LIGHTS.filter( ( l ) => l.projector );
	check( 'projector: one lamp is the projector, the helm\'s overhead one ( over the seat, a little forward )', proj.length === 1 && Math.abs( proj[ 0 ].a[ 0 ] + proj[ 0 ].b[ 0 ] ) < 1e-9 && proj[ 0 ].a[ 1 ] - SEAT.y > 1 && proj[ 0 ].a[ 2 ] < SEAT.z && proj[ 0 ].a[ 2 ] > SEAT.z - 1.5, JSON.stringify( proj[ 0 ] ) );
	{

		// from the helm eye at rest ( pitch 0, fov 80 at 1440 x 900 ): the share of the view's width and height the picture takes
		const { fov } = cockpitView( 1440 / 900 ), ty = Math.tan( fov / 2 * Math.PI / 180 ), tx = ty * 1440 / 900;
		const span = ( b ) => { const y0 = ( b.center.y - b.h / 2 ) / - b.center.z, y1 = ( b.center.y + b.h / 2 ) / - b.center.z; return { w: b.w / - b.center.z / ( 2 * tx ), h: ( y1 - y0 ) / ( 2 * ty ), y0, y1 }; };
		const wide = span( viewerBox( 1536 / 800 ) ), tall = span( viewerBox( 768 / 800 ) ), all = [ 4.81, 1.92, 0.42 ].map( ( a ) => span( viewerBox( a ) ) );
		check( 'projector: a wide source ( the comms feed ) takes 55 to 65% of the view\'s width from the helm, centred', wide.w > 0.55 && wide.w < 0.65 && viewerBox( 2 ).center.x === 0, `${ ( wide.w * 100 ).toFixed( 1 ) }% wide, ${ ( wide.h * 100 ).toFixed( 1 ) }% high` );
		check( 'projector: a tall source ( archive stacks ) fits the height: narrower, as tall as the widest', Math.abs( tall.h - wide.h ) < 1e-6 && tall.w < wide.w && tall.w > 0.25, `${ ( tall.w * 100 ).toFixed( 1 ) }% wide` );
		check( 'projector: every picture sits in view, its lower edge just over the console', all.every( ( b ) => b.y0 > - ty && b.y1 < ty && Math.abs( b.y0 - VIEWER.bottom ) < 1e-6 ), all.map( ( b ) => b.y0.toFixed( 2 ) + '..' + b.y1.toFixed( 2 ) ).join( ' ' ) );

	}
	check( 'projector: captions name the station and the pane', caption( 'crew_comms_feed' ) === 'COMMS · SIGNAL FEED' && caption( 'nav' ) === 'HELM · NAV PLOT' && caption( 'web_pane' ) === 'HOLO BROWSER' && caption( 'sci_radio' ).startsWith( 'SCIENCE · ' ), caption( 'crew_comms_feed' ) );

	// ---- the app ----
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.holoBrowser && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit, v = c.viewer;
	// the crew stations mount on the first stand-up, the science deck on the first approach or a few seconds in
	c.setWalking( true );
	await until( () => c.crew.deck && Object.keys( c.screens ).some( ( k ) => k.startsWith( 'crew_' ) ) && Object.keys( c.screens ).some( ( k ) => k.startsWith( 'sci_' ) ), 60000 );
	app.setWalking( false );
	await wait( 600 );

	check( 'projector: the lens hangs under the lamp\'s housing, dark while idle; the picture, beam and caption are in the hologram overlay', v.lens && v.lens.material.uniforms.on.value === 0 && [ v.screen, v.beam, v.label ].every( ( m ) => app.post.holo.meshes.includes( m ) ) && ! v.beam.material.visible && ! v.screen.material.visible );

	// ---- tabs ----
	const keys = c.keys.slice();
	const want = keys.filter( passable ), missing = want.filter( ( k ) => ! v.tabs[ k ] ), extra = Object.keys( v.tabs ).filter( ( k ) => k !== '__clear' && ! passable( k ) );
	check( 'tabs: every console screen on the bridge has its tab; pads, keyboards and Mars have none', ! missing.length && ! extra.length && ! v.tabs.mars && ! v.tabs.web_keys, `${ want.length } tabs; missing ${ missing.join( ',' ) } extra ${ extra.join( ',' ) }` );
	const groups = { helm: [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks' ], ghz: [ 'ghz' ], browser: [ 'web_pane' ], science: keys.filter( ( k ) => k.startsWith( 'sci_' ) && passable( k ) ) };
	for ( const st of STATIONS.list ) groups[ st.key + ' station' ] = keys.filter( ( k ) => k.startsWith( 'crew_' + st.key + '_' ) && passable( k ) );
	const empty = Object.entries( groups ).filter( ( [ , ks ] ) => ! ks.length || ks.some( ( k ) => ! v.tabs[ k ] ) ).map( ( [ n ] ) => n );
	check( 'tabs: the helm, the GHz rack, the holo browser, the science station and each crew station ( ' + STATIONS.list.map( ( s ) => s.key ).join( ', ' ) + ' ) carry them', ! empty.length, empty.join( ',' ) );

	// ---- pass: through each station's tab ----
	const tabRay = ( k ) => { const q = v.tabs[ k ].quad; return [ q.center.clone().addScaledVector( q.normal, 0.6 ), q.normal.clone().negate() ]; };
	const bad = [];
	for ( const [ g, ks ] of Object.entries( groups ) ) for ( const k of ks ) {

		v.tabs[ k ].vis = true; // as seen from in front of it
		const [ o, d ] = tabRay( k ), hit = v.pick( o, d );
		if ( ! hit || hit.name !== k ) { bad.push( `${ g }:${ k } pick ${ hit && hit.name }` ); continue; }
		v.act( hit.name );
		const tex = v.screenMat.bindings.hbTex.texture();
		if ( v.source !== k || tex !== c.tex[ k ] || v.captionText !== caption( k ) ) bad.push( `${ g }:${ k } source ${ v.source }` );

	}
	check( 'pass: each station\'s tab passes its own screen, and the viewer samples that screen\'s own texture ( no copy )', ! bad.length, bad.slice( 0, 6 ).join( '; ' ) || `${ Object.values( groups ).flat().length } screens` );
	v.clear();
	await wait( 900 );

	// a real click on the NAV screen's tab from the helm seat
	const view = ( p, w = 1440, h = 900 ) => {

		const d = p.clone().sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() ), th = c.th, a = w / h;
		return [ ( d.x / - d.z / ( th * a ) + 1 ) / 2 * w, ( 1 - d.y / - d.z / th ) / 2 * h ];

	};
	const click = ( p ) => { const [ x, y ] = view( p ); c.pointerDown( x, y, 1440, 900, 0 ); return c.pointerUp( x, y, 1440, 900, 0 ); };
	check( 'pass: idle, the beam is dark and the lens unlit', ! v.beam.material.visible && v.lens.material.uniforms.on.value === 0 && v.source === null );
	await wait( 300 );
	const r = click( v.tabs.nav.quad.center );
	check( 'pass: a click on the NAV screen\'s tab at the helm passes it ( the click goes no further )', r.consumed && r.viewer === 'nav' && ! r.action && v.source === 'nav', JSON.stringify( r ) );
	await wait( 200 );
	check( 'pass: the beam sweeps in first; the picture resolves after', v.beam.material.visible && v.open < 1, `open ${ v.open.toFixed( 2 ) }` );
	await wait( 1200 );
	check( 'pass: projecting, the beam shows, the lens is lit, the picture and caption are up, the NAV tab reads ON MAIN VIEWER', v.beam.material.visible && v.screen.material.visible && v.lens.material.uniforms.on.value > 0.9 && v.open === 1 && v.tabs.nav.row === 2 && v.screenMat.bindings.hbTex.texture() === c.tex.nav, `row ${ v.tabs.nav.row }` );

	// ---- the source runs with nobody near: a comms pane passed from the helm ----
	const k = 'crew_comms_feed', s = c.screens[ k ];
	let n = 0;
	const up = s.update.bind( s );
	s.update = ( dt ) => { n ++; return up( dt ); };
	await wait( 500 );
	const before = n;
	v.pass( k );
	await wait( 800 );
	check( 'replace: passing another screen replaces the first; its tab shows ON, the first\'s PASS again', v.source === k && v.tabs.nav.row === 0 && v.tabs[ k ].row === 2 && v.screenMat.bindings.hbTex.texture() === c.tex[ k ] && v.captionText === 'COMMS · SIGNAL FEED', v.captionText );
	check( 'live: the passed pane runs and uploads while the pilot sits at the helm, far from the comms station', before === 0 && n > 10 && c.crew.isNear( 'comms' ) && c.last[ k ] > c.time - 1, `${ before } then ${ n } updates` );
	v.pass( 'web_pane' );
	await wait( 300 );
	check( 'live: the holo browser passed, its pane is awake for frames from across the bridge', ! app.holoBrowser.pane.away && v.screenMat.bindings.hbTex.texture() === c.tex.web_pane );
	v.pass( 'sci_' + groups.science[ 0 ].slice( 4 ) );
	await wait( 300 );
	check( 'live: a science screen passed, the science deck runs', c.scienceNear && app._sciActive );

	// ---- clear ----
	await wait( 300 );
	check( 'clear: the CLEAR MAIN VIEWER tab shows at the helm while projecting', v.tabs.__clear.vis );
	const rc = click( v.tabs.__clear.quad.center );
	check( 'clear: a click on it clears the viewer', rc.viewer === '__clear' && v.source === null, JSON.stringify( rc ) );
	await wait( 900 );
	check( 'clear: closed, the beam is dark, the picture gone, the lens unlit, the tab hidden', ! v.beam.material.visible && ! v.screen.material.visible && v.lens.material.uniforms.on.value === 0 && ! v.tabs.__clear.vis && app.holoBrowser.pane.away );
	v.pass( 'galaxy' );
	await wait( 400 );
	W.dispatchEvent( new W.KeyboardEvent( 'keydown', { key: 'u', code: CLEAR_KEY, bubbles: true } ) );
	await wait( 100 );
	W.dispatchEvent( new W.KeyboardEvent( 'keyup', { key: 'u', code: CLEAR_KEY, bubbles: true } ) );
	await wait( 200 );
	check( 'clear: the ' + CLEAR_KEY + ' key at the helm clears it', v.source === null );
	await wait( 800 );
	check( 'clear: the beam is visible only while projecting', ! v.beam.material.visible && ! v.on );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
