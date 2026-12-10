// The science station on the bridge ( layout SCIENCE_STATION ), run by test/run.mjs ( node test/run.mjs science-station ).
//   layout    four quads on the operator's arc, each the aspect of its canvas and facing the seated eye; all of them in view from the
//             seat at rest; from the pilot's eye the station stands abeam ( clear of the forward panes and of Mars ); its walk boxes
//             keep off Mars, the chart table and the helm; the cabin lights carry its screens and its task light
//   app       the deck is built only on the first approach; F beside the station sits there ( F elsewhere still sits at the helm ),
//             facing its screens with the head limited; the screens repaint; a click works the screen under it and zooms the lens;
//             the wheel goes to the screen; the flight keys are off there ( W, Shift, the orbit keys ) but the orbit game stays live
//             for the autopilot; the note and the legend say so; F stands up behind the chair on open floor; a walker gets there
//             from the helm
import { SCIENCE_STATION, SCIENCE_KEYS, scienceQuads, scienceSeat, MARS, DEG } from '../src/cockpit/layout.js';
import { CABIN_WALK, SEAT } from '../src/ship/ShipGeometry.js';
import { cabinLightList, SCREEN_INDEX } from '../src/cockpit/CabinLights.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const f3 = ( v ) => v.toArray().map( ( x ) => x.toFixed( 2 ) ).join( ', ' );

async function run() {

	// ---- layout ----
	const Q = scienceQuads(), seat = scienceSeat();
	{

		const bad = [];
		for ( const k of SCIENCE_KEYS ) {

			const q = Q[ 'sci_' + k ], [ cw, ch ] = SCIENCE_STATION.canvas[ k ];
			const to = seat.eye.clone().sub( q.center ).normalize();
			if ( Math.abs( q.w / q.h - cw / ch ) > 1e-6 || to.dot( q.normal ) < 0.999 || Math.abs( q.right.dot( q.normal ) ) > 1e-9 ) bad.push( k );

		}
		check( 'layout: four quads, each its canvas aspect, facing the seated eye', ! bad.length && Object.keys( Q ).length === 4, bad.join( ',' ) || Object.keys( Q ).join( ',' ) );
		// seen from the seat at rest ( 16:9, 80 degrees vertical ): every corner in view
		const th = Math.tan( 40 * DEG ), a = 16 / 9, out = [];
		const yaw = seat.yaw;
		for ( const [ k, q ] of Object.entries( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ).sub( seat.eye );
			const x = p.x * Math.cos( yaw ) - p.z * Math.sin( yaw ), z = p.x * Math.sin( yaw ) + p.z * Math.cos( yaw ); // undo the seat's yaw
			if ( z >= 0 || Math.abs( x / - z ) > th * a * 0.98 || Math.abs( p.y / - z ) > th * 0.98 ) out.push( k );

		}
		check( 'layout: every screen in view from the seat at rest', ! out.length, out.join( ',' ) );
		// from the pilot's eye ( the origin ): the whole station well off the bow, below the top of the glass, and not over Mars
		let minYaw = 180, maxEl = - 90;
		for ( const q of Object.values( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			minYaw = Math.min( minYaw, Math.atan2( p.x, - p.z ) / DEG ); maxEl = Math.max( maxEl, Math.atan2( p.y, Math.hypot( p.x, p.z ) ) / DEG );

		}
		const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) / DEG;
		check( 'layout: from the helm the station is abeam ( over 70 degrees off the bow, past Mars ), its top near eye level', minYaw > 70 && minYaw > marsYaw + 20 && maxEl < 2, `nearest ${ minYaw.toFixed( 1 ) } deg ( Mars ${ marsYaw.toFixed( 1 ) } ), top ${ maxEl.toFixed( 1 ) } deg` );
		// walk boxes: the last two obstacles; they keep clear of Mars' box ( 2 ), the table ( 3 ) and the helm ( 0, 1 )
		const ob = CABIN_WALK.obstacles, mine = ob.slice( - 2 ), hit = ( a, b ) => a.min[ 0 ] < b.max[ 0 ] && a.max[ 0 ] > b.min[ 0 ] && a.min[ 2 ] < b.max[ 2 ] && a.max[ 2 ] > b.min[ 2 ];
		check( 'layout: the station\'s walk boxes keep off the helm, Mars and the chart table', mine.every( ( m ) => ! [ 0, 1, 2, 3 ].some( ( i ) => hit( m, ob[ i ] ) ) ), mine.map( ( b ) => [ b.min[ 0 ], b.min[ 2 ], b.max[ 0 ], b.max[ 2 ] ].map( ( x ) => x.toFixed( 2 ) ).join( ' ' ) ).join( ' | ' ) );
		const L = cabinLightList();
		const scr = L.filter( ( l ) => l.kind === 'screen' && l.screen >= SCREEN_INDEX.sci_spectrum );
		const task = L.find( ( l ) => l.kind === 'practical' && Math.abs( l.mid[ 0 ] - seat.eye.x ) < 1.2 && Math.abs( l.mid[ 2 ] - seat.eye.z ) < 1.2 );
		check( 'layout: the cabin lights carry the four science screens and the station\'s task light', scr.length === 4 && task, `${ scr.length } screens, task ${ !! task }, ${ L.length } lights` );

	}

	// ---- app ----
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit, ui = app.ui.el;
	app.setHolo( false );
	const key = ( code, down ) => W.dispatchEvent( new W.KeyboardEvent( down ? 'keydown' : 'keyup', { code, bubbles: true } ) );
	const items0 = app.post.screens.items.length;
	await wait( 1000 );
	check( 'app: no deck until someone comes near the station', ! c.science && ! app.science && ! c.keys.some( ( k ) => k.startsWith( 'sci_' ) ), c.keys.join( ',' ) );

	// F away from the station sits at the helm
	app.setWalking( true );
	app.setWalking( false );
	check( 'app: F away from the station still sits at the helm', c.station === 'helm' && c.eye.distanceTo( c.sci.eye ) > 2, c.station );

	// a walker gets from the helm's stand-up spot to the station's ( behind its chair )
	app.setWalking( true );
	const stand = c.sci.eye.clone(); // placeholder until measured below
	{

		const S = SCIENCE_STATION, back = [ - Math.sin( S.yaw ), Math.cos( S.yaw ) ];
		const goal = [ S.base.x + back[ 0 ] * 0.95, S.base.z + back[ 1 ] * 0.95 ];
		let reached = true;
		for ( const [ x, z ] of [ [ - 1.3, 1.4 ], [ 1.9, 1.4 ], goal ] ) {

			for ( let i = 0; i < 2400 && Math.hypot( c.feet.x - x, c.feet.z - z ) > 0.045; i ++ ) { c.walkYaw = Math.atan2( c.feet.x - x, c.feet.z - z ); c.walkStep( 1 / 60, 1, 0, false, 0, 0 ); }
			reached &&= Math.hypot( c.feet.x - x, c.feet.z - z ) < 0.05;

		}
		check( 'app: a walker reaches the station from the helm', reached, f3( c.feet ) );
		stand.copy( c.feet );

	}
	await until( () => c.science, 20000 );
	check( 'app: approaching the station builds the deck and mounts its four screens', c.science && SCIENCE_KEYS.every( ( k ) => c.meshes[ 'sci_' + k ] && c.tex[ 'sci_' + k ] ) && app.post.screens.items.length === items0 + 4 + c.keys.filter( ( k ) => k.startsWith( 'crew_' ) ).length, // ( the crew stations' screens mount on the first stand-up too )
		`${ c.science && ( c.science.standby ? 'standby deck' : 'ScienceDeck' ) }, overlay ${ items0 } -> ${ app.post.screens.items.length }` );
	check( 'app: on foot near the station its screens run', c.scienceNear && ( c.science.active === true || app._sciActive ), String( c.scienceNear ) );

	// F beside the station sits there
	app.setWalking( false );
	await wait( 400 );
	check( 'app: F beside the station sits in its chair', c.station === 'science' && ! c.walking && c.eye.distanceTo( seat.eye ) < 1e-6 && app.atScience, `${ c.station } eye ${ f3( c.eye ) }` );
	{

		const d = c.quads.sci_eoir.center.clone().sub( c.eye ).normalize();
		const q = c.headQuat, v = d.clone().applyQuaternion( q.clone().invert() );
		check( 'app: seated, the view faces the EO/IR screen', v.z < - 0.95, `${ v.x.toFixed( 2 ) } ${ v.y.toFixed( 2 ) } ${ v.z.toFixed( 2 ) }` );

	}
	check( 'app: the note and the legend say the flight controls are off', ui.dataset.sci === 'on' && getComputedStyle( ui.querySelector( '.scinote' ) ).display !== 'none' && /autopilot keeps flying/.test( ui.querySelector( '.scinote' ).textContent ) && /science screen/.test( ui.querySelector( '.hotkeys' ).textContent ),
		ui.dataset.sci + ' ' + ui.querySelector( '.scinote' ).textContent );
	// the screens repaint while seated
	{

		const s = c.screens.sci_spectrum, paint = s.paint.bind( s );
		let n = 0;
		s.paint = ( ctx ) => { n ++; paint( ctx ); };
		s.dirty = true;
		await wait( 1500 );
		s.paint = paint;
		check( 'app: the station\'s screens repaint while seated', n > 0, n + ' paints' );

	}

	// flight keys off, the orbit game on
	{

		const lvl = app.throttleLevel;
		key( 'KeyW', true ); key( 'ShiftLeft', true );
		await wait( 500 );
		const thr = app.thrustCmd.throttle, ab = app.thrustCmd.afterburner, inp = app._orbitCtx.input;
		key( 'KeyW', false ); key( 'ShiftLeft', false );
		check( 'app: W and Shift do not fire the engines at the station', thr === 0 && ! ab && app.throttleLevel === lvl, `throttle ${ thr }, afterburner ${ ab }` );
		check( 'app: the orbit keys are off there, the orbit game stays live for the autopilot', inp !== app.input && inp.down( 'KeyT' ) === false && app._orbitCtx.active === ( app.flight.state === 'flying' || app._orbitCtx.active ) && ! app._orbitCtx.reason,
			`active ${ app._orbitCtx.active } reason ${ app._orbitCtx.reason } flight ${ app.flight.state }` );

	}

	// the head's turn is limited
	{

		const w = W.innerWidth, h = W.innerHeight;
		c.pointerDown( w / 2, h / 2, w, h );
		for ( let i = 1; i <= 40; i ++ ) c.pointerMove( w / 2 - i * 60, h / 2 - i * 30, w, h );
		c.pointerUp( w / 2 - 2400, h / 2 - 1200, w, h );
		check( 'app: the seated head turns at most 72 degrees each way', Math.abs( c.yawT - SCIENCE_STATION.yawLim ) < 1e-9 && Math.abs( c.pitchT - SCIENCE_STATION.pitchMin ) < 1e-9, `yaw ${ ( c.yawT / DEG ).toFixed( 1 ) } pitch ${ ( c.pitchT / DEG ).toFixed( 1 ) }` );
		c.yawT = c.yaw = 0; c.pitchT = c.pitch = 0;
		await wait( 300 );

	}

	// a click on a screen goes to that screen and zooms the lens onto it; the wheel goes to it too
	const centreOf = ( k ) => {

		const v = c.quads[ k ].center.clone().sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() );
		const f = W.innerHeight / 2 / c.th;
		return [ W.innerWidth / 2 + v.x / - v.z * f, W.innerHeight / 2 - v.y / - v.z * f ];

	};
	{

		const s = c.screens.sci_eoir, hit = s.hit.bind( s ), wheel = s.wheel ? s.wheel.bind( s ) : null;
		const got = [];
		s.hit = ( u, v, o ) => { got.push( [ u, v, o ] ); return hit( u, v, o ); };
		let wheels = 0;
		s.wheel = ( dy ) => { wheels ++; if ( wheel ) wheel( dy ); };
		const [ x, y ] = centreOf( 'sci_eoir' ), w = W.innerWidth, h = W.innerHeight;
		c.pointerMove( x, y, w, h );
		check( 'app: the pointer over a science screen hovers it', c.hoverName === 'sci_eoir', c.hoverName );
		const used = c.wheel( x, y, 120, w, h, { px: 120 } );
		check( 'app: the wheel over it goes to that screen', used && wheels === 1, `${ used } ${ wheels }` );
		c.pointerDown( x, y, w, h );
		const r = c.pointerUp( x, y, w, h );
		check( 'app: a click works the screen under it ( u, v at its middle )', got.length === 1 && Math.abs( got[ 0 ][ 0 ] - 0.5 ) < 0.02 && Math.abs( got[ 0 ][ 1 ] - 0.5 ) < 0.02 && r.action === null, JSON.stringify( got[ 0 ] && got[ 0 ].slice( 0, 2 ) ) );
		await until( () => c.zoomK >= 1, 4000 );
		check( 'app: and the lens zooms onto it', c.zoomName === 'sci_eoir' && c.zoomK >= 1 && ui.dataset.zoom === 'on', `${ c.zoomName } ${ c.zoomK.toFixed( 2 ) }` );
		s.hit = hit; if ( wheel ) s.wheel = wheel; else delete s.wheel;
		c.escape();
		await until( () => c.zoomName === null, 4000 );

	}

	// the dish model points along the deck's beam ( deck.telescope: ship frame, az + to starboard, el up )
	{

		const had = Object.getOwnPropertyDescriptor( c.science, 'telescope' );
		Object.defineProperty( c.science, 'telescope', { configurable: true, get: () => ( { az: 0.6, el: 0.4 } ) } );
		await wait( 3000 );
		const b = new c.dish.up.constructor( 0, 1, 0 ).applyQuaternion( c.dish.quaternion );
		const want = [ Math.cos( 0.4 ) * Math.sin( 0.6 ), Math.sin( 0.4 ), - Math.cos( 0.4 ) * Math.cos( 0.6 ) ];
		if ( had ) Object.defineProperty( c.science, 'telescope', had ); else delete c.science.telescope;
		check( 'app: the dish model points along the deck\'s telescope beam', Math.hypot( b.x - want[ 0 ], b.y - want[ 1 ], b.z - want[ 2 ] ) < 0.03, f3( b ) );

	}

	// F stands up behind the chair, on open floor
	app.setWalking( true );
	check( 'app: F stands up behind the station\'s chair on open floor, the note goes', c.walking && c._floorAt( c.feet.x, c.feet.z ) && c.feet.distanceTo( stand ) < 0.1 && ui.dataset.sci === 'off', `${ f3( c.feet ) } note ${ ui.dataset.sci }` );
	// walking off: the deck stops
	for ( let i = 0; i < 400 && c.scienceNear; i ++ ) { c.walkYaw = Math.atan2( c.feet.x + 1.3, c.feet.z - 1.4 ); c.walkStep( 1 / 30, 1, 0, true, 0, 0 ); }
	await wait( 200 );
	check( 'app: walking away puts the deck to sleep', ! c.scienceNear && app._sciActive === false, f3( c.feet ) );
	app.setWalking( false, 'helm' );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
