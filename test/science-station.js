// The science station on the bridge ( layout SCIENCE_STATION ), run by test/run.mjs ( node test/run.mjs science-station ).
//   layout    three upright panes facing the seated eye, the target strip raked off the desk, the pad flat on it, each the aspect of its
//             canvas; the EO/IR pane whole from the seat at rest, each side pane whole with the head turned to it, the strip and pad
//             with a glance down; the panes read from the seat ( canvas px per degree no finer than the holo browser's ); the panes do
//             not overlap, the projector bars sit on the desk under their panes, the strip stands in front of its bar and under the
//             panes' sight lines, the pad lies inside the glass; from the pilot's eye the station stands abeam ( clear of the forward
//             panes and of Mars ); its walk boxes keep off Mars, the chart table and the helm; the cabin lights carry its holograms
//             and its projector glow
//   app       the deck sleeps until someone comes near ( built idle, a first picture only ); its five screens are holograms in the
//             hologram overlay with the beams; F beside the station sits there ( F elsewhere still sits at the helm ), facing its
//             panes with the head limited; the screens repaint; a click works the screen under it and zooms the lens; the wheel goes
//             to the screen; every pad key works its instrument, by a tap and by the real keyboard while seated ( and the keyboard
//             is left alone when not ); the flight keys are off there but the orbit game stays live for the autopilot; the note and
//             the legend say so; F stands up behind the chair on open floor; a walker gets there from the helm
import { SCIENCE_STATION, SCIENCE_KEYS, scienceQuads, scienceSeat, scienceBar, scienceFrame, MARS, DEG, HOLO_BROWSER } from '../src/cockpit/layout.js';
import { KEYMAP } from '../src/science/ScienceDeck.js';
import { PAD_KEYS } from '../src/science/PadScreen.js';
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
	const S = SCIENCE_STATION, F = scienceFrame(), E = seat.eye;
	const corners = ( q ) => [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ].map( ( [ sx, sy ] ) => q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 ) );
	// a point seen from the seated eye with the head at yaw ( + left ), pitch about the seat's rest: [ x / -z, y / -z, z ]
	const view = ( p, yaw, pitch ) => {

		const d = p.clone().sub( E ), y = seat.yaw + yaw, th = - ( S.pitch + pitch ); // th: how far the head looks down
		const x = d.x * Math.cos( y ) - d.z * Math.sin( y ), z = d.x * Math.sin( y ) + d.z * Math.cos( y ), h = d.y;
		const fwd = - h * Math.sin( th ) - z * Math.cos( th ), upc = h * Math.cos( th ) - z * Math.sin( th );
		return [ x / fwd, upc / fwd, - fwd ];

	};
	const inView = ( k, yaw, pitch ) => corners( Q[ 'sci_' + k ] ).every( ( p ) => { const [ x, y, z ] = view( p, yaw, pitch ); return z < 0 && Math.abs( x ) < Math.tan( 40 * DEG ) * 16 / 9 * 0.98 && Math.abs( y ) < Math.tan( 40 * DEG ) * 0.98; } );
	{

		const bad = [], horiz = ( v ) => v.clone().setY( 0 ).normalize();
		for ( const k of SCIENCE_KEYS ) {

			const q = Q[ 'sci_' + k ], [ cw, ch ] = S.canvas[ k ], to = E.clone().sub( q.center ).normalize();
			if ( Math.abs( q.w / q.h - cw / ch ) > 1e-6 || Math.abs( q.right.dot( q.normal ) ) > 1e-9 || Math.abs( q.up.dot( q.normal ) ) > 1e-9 ) bad.push( k + ':shape' );
			if ( S.panes.includes( k ) && ( Math.abs( q.up.y - 1 ) > 1e-9 || horiz( to ).dot( q.normal ) < 0.999 ) ) bad.push( k + ':upright' );
			if ( k === 'pad' && ( q.normal.y < 0.999 || Math.abs( q.center.y - ( S.base.y + S.deskY ) ) > 0.005 ) ) bad.push( k + ':flat' );
			if ( k === 'target' ) {

				const lo = q.center.clone().addScaledVector( q.up, - q.h / 2 ), rake = Math.asin( q.up.y ) / DEG;
				if ( Math.abs( lo.y - ( S.base.y + S.deskY ) ) > 0.006 || to.dot( q.normal ) < 0.5 || Math.abs( rake - S.screens.target[ 1 ] ) > 0.01 ) bad.push( k + ':raked' );

			}

		}
		check( 'layout: five holograms, each its canvas aspect: the panes upright facing the eye, the strip raked off the desk, the pad flat on it', ! bad.length && Object.keys( Q ).length === 5, bad.join( ',' ) || Object.keys( Q ).join( ',' ) );
		const pose = { eoir: [ 0, 0 ], spectrum: [ S.screens.spectrum[ 0 ] * - DEG, 0 ], radio: [ S.screens.radio[ 0 ] * - DEG, 0 ], target: [ 0, - 40 * DEG ], pad: [ 0, - 40 * DEG ] };
		const out = Object.entries( pose ).filter( ( [ k, [ y, p ] ] ) => ! inView( k, y, p ) ).map( ( [ k ] ) => k );
		check( 'layout: the EO/IR pane whole from the seat at rest, each side pane with the head turned to it, the strip and pad a glance down', ! out.length && inView( 'eoir', 0, 0 ), out.join( ',' ) );
		// read from the seat: canvas px per degree of view no finer than the holo browser's pane ( its text the yardstick )
		const B = HOLO_BROWSER, bpd = B.canvas.pane[ 0 ] / ( 2 * Math.atan( B.pane[ 3 ] / 2 / B.pane[ 2 ] ) / DEG );
		const kr = B.keys[ 2 ], kdist = Math.hypot( kr, B.eye.y - B.deskY ), kpd = B.canvas.keys[ 0 ] / ( 2 * Math.atan( B.keys[ 3 ] / 2 / kdist ) / DEG );
		const fine = [ `keys ${ kpd.toFixed( 1 ) }` ], coarse = [];
		for ( const k of SCIENCE_KEYS ) {

			const q = Q[ 'sci_' + k ], a = q.center.clone().addScaledVector( q.right, - q.w / 2 ), b = q.center.clone().addScaledVector( q.right, q.w / 2 );
			const deg = a.clone().sub( E ).angleTo( b.clone().sub( E ) ) / DEG, ppd = S.canvas[ k ][ 0 ] / deg;
			fine.push( `${ k } ${ ppd.toFixed( 1 ) }` );
			if ( ppd > ( k === 'pad' ? kpd : bpd ) * 1.15 ) coarse.push( k ); // the pad against the browser's keyboard, as both letter their keys large

		}
		check( 'layout: every hologram reads from the seat ( canvas px per degree near or under the holo browser pane\'s )', ! coarse.length, `browser ${ bpd.toFixed( 1 ) }; ` + fine.join( ', ' ) );
		// the panes' angular extents round the eye do not overlap
		const ext = S.panes.map( ( k ) => { const [ yd, , r, w ] = S.screens[ k ], h = Math.atan( w / 2 / r ) / DEG; return [ yd - h, yd + h ]; } );
		const gaps = [ ext[ 1 ][ 0 ] - ext[ 0 ][ 1 ], ext[ 2 ][ 0 ] - ext[ 1 ][ 1 ] ];
		check( 'layout: the three panes stand apart, a gap between each', gaps.every( ( g ) => g > 1 ), gaps.map( ( g ) => g.toFixed( 1 ) + ' deg' ).join( ', ' ) );
		// in the station's frame about the eye: ( across, away ) on the desk
		const loc = ( p ) => { const d = p.clone().sub( F.at( S.eye.x, 0, S.eye.z ) ); return [ d.dot( F.right ), - d.dot( F.back ) ]; };
		const onDesk = ( p, m = 0 ) => { const [ x, z ] = loc( p ), r = Math.hypot( x, z ), t = Math.atan2( x, z ); return r > S.deskIn + m && r < S.deskOut - m && Math.abs( t ) < S.deskSpan - m / r; };
		const deskBad = [];
		for ( const k of S.panes ) {

			const [ a, b ] = scienceBar( k ), q = Q[ 'sci_' + k ];
			if ( ! onDesk( a, 0.04 ) || ! onDesk( b, 0.04 ) ) deskBad.push( k + ' bar off the desk' );
			const bottom = q.center.y - q.h / 2;
			if ( bottom - a.y < 0.25 ) deskBad.push( k + ' pane low over its bar' );

		}
		for ( const p of corners( Q.sci_pad ) ) if ( ! onDesk( p, 0.03 ) ) { deskBad.push( 'pad off the glass' ); break; }
		{

			const q = Q.sci_target, top = q.center.clone().addScaledVector( q.up, q.h / 2 ), lo = q.center.clone().addScaledVector( q.up, - q.h / 2 );
			for ( const p of corners( q ) ) if ( ! onDesk( p.clone().setY( 0 ), 0.03 ) ) { deskBad.push( 'strip off the desk' ); break; }
			if ( Math.hypot( ...loc( top ) ) > S.projector - 0.08 ) deskBad.push( 'strip into its bar' );
			// the strip's top stays under the line from the eye to the EO/IR pane's lower edge
			const pe = Q.sci_eoir, pb = pe.center.clone().addScaledVector( pe.up, - pe.h / 2 );
			const dn = ( p ) => Math.atan2( E.y - p.y, Math.hypot( ...loc( p ) ) - 0 ) / DEG;
			if ( dn( top ) < dn( pb ) + 5 ) deskBad.push( 'strip over the pane' );
			// the pad's far edge short of the strip's foot
			const padFar = Q.sci_pad.center.clone().addScaledVector( Q.sci_pad.up, Q.sci_pad.h / 2 );
			if ( Math.hypot( ...loc( padFar ) ) > Math.hypot( ...loc( lo ) ) - 0.005 ) deskBad.push( 'pad under the strip' );

		}
		check( 'layout: bars on the desk under their panes, the strip in front of its bar and under the panes, the pad on the glass short of the strip', ! deskBad.length, deskBad.join( ', ' ) || 'clear' );

	}
	{

		// from the pilot's eye ( the origin ): the whole station well off the bow, below the top of the glass, and not over Mars
		let minYaw = 180, maxEl = - 90;
		for ( const q of Object.values( Q ) ) for ( const [ sx, sy ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) {

			const p = q.center.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
			minYaw = Math.min( minYaw, Math.atan2( p.x, - p.z ) / DEG ); maxEl = Math.max( maxEl, Math.atan2( p.y, Math.hypot( p.x, p.z ) ) / DEG );

		}
		const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) / DEG;
		check( 'layout: from the helm the station is abeam ( over 70 degrees off the bow, past Mars ), its top under the glass\' head', minYaw > 70 && minYaw > marsYaw + 20 && maxEl < 8, `nearest ${ minYaw.toFixed( 1 ) } deg ( Mars ${ marsYaw.toFixed( 1 ) } ), top ${ maxEl.toFixed( 1 ) } deg` );
		// walk boxes: the last two obstacles; they keep clear of Mars' box ( 2 ), the table ( 3 ) and the helm ( 0, 1 )
		const ob = CABIN_WALK.obstacles, mine = ob.slice( - 2 ), hit = ( a, b ) => a.min[ 0 ] < b.max[ 0 ] && a.max[ 0 ] > b.min[ 0 ] && a.min[ 2 ] < b.max[ 2 ] && a.max[ 2 ] > b.min[ 2 ];
		check( 'layout: the station\'s walk boxes keep off the helm, Mars and the chart table', mine.every( ( m ) => ! [ 0, 1, 2, 3 ].some( ( i ) => hit( m, ob[ i ] ) ) ), mine.map( ( b ) => [ b.min[ 0 ], b.min[ 2 ], b.max[ 0 ], b.max[ 2 ] ].map( ( x ) => x.toFixed( 2 ) ).join( ' ' ) ).join( ' | ' ) );
		const L = cabinLightList();
		const scr = L.filter( ( l ) => l.kind === 'screen' && l.screen >= SCREEN_INDEX.sci_spectrum && l.screen <= SCREEN_INDEX.sci_target );
		const task = L.find( ( l ) => l.kind === 'practical' && Math.abs( l.mid[ 0 ] - seat.eye.x ) < 1.2 && Math.abs( l.mid[ 2 ] - seat.eye.z ) < 1.2 );
		check( 'layout: the cabin lights carry the panes and the strip ( not the pad ) and the projectors\' glow', scr.length === 4 && task, `${ scr.length } screens, task ${ !! task }, ${ L.length } lights` );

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
	await until( () => c.science, 20000 );
	await wait( 1500 );
	check( 'app: the deck comes up idle a few seconds in, its holograms show a first picture and sleep', c.science && ! c.science.active && ! c.scienceNear && SCIENCE_KEYS.every( ( k ) => c.last[ 'sci_' + k ] >= 0 ),
		`${ !! c.science } active ${ c.science && c.science.active } pictures ${ SCIENCE_KEYS.map( ( k ) => c.last[ 'sci_' + k ] >= 0 ).join( ',' ) }` );
	{

		const s = c.screens.sci_spectrum, paint = s.paint.bind( s );
		let n = 0;
		s.paint = ( ctx ) => { n ++; paint( ctx ); };
		await wait( 1000 );
		s.paint = paint;
		check( 'app: asleep, the station does not repaint', n === 0, n + ' paints' );

	}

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
	{

		const holo = app.post.holo.meshes, desk = c.science.desk;
		const mine = SCIENCE_KEYS.every( ( k ) => c.meshes[ 'sci_' + k ] && c.tex[ 'sci_' + k ] && holo.includes( c.meshes[ 'sci_' + k ] ) && c.meshes[ 'sci_' + k ].material.blending === 'additive' );
		const opaque = app.post.screens.items.some( ( it ) => SCIENCE_KEYS.some( ( k ) => it.mesh === c.meshes[ 'sci_' + k ] ) );
		check( 'app: its five screens are holograms in the hologram overlay with three beams, none on the opaque screen overlay', ! c.science.standby && mine && ! opaque && desk && desk.holo.filter( ( m ) => /beam/.test( m.name ) ).length === 3 && desk.glass,
			`${ c.science.standby ? 'standby' : 'ScienceDeck' } holo ${ mine } opaque ${ opaque } beams ${ desk && desk.holo.length }` );

	}
	await wait( 400 );
	check( 'app: on foot near the station its screens run', c.scienceNear && ( c.science.active === true || app._sciActive ), String( c.scienceNear ) );

	// F beside the station sits there
	app.setWalking( false );
	await wait( 400 );
	check( 'app: F beside the station sits in its chair', c.station === 'science' && ! c.walking && c.eye.distanceTo( seat.eye ) < 1e-6 && app.atScience, `${ c.station } eye ${ f3( c.eye ) }` );
	{

		const d = c.quads.sci_eoir.center.clone().sub( c.eye ).normalize();
		const q = c.headQuat, v = d.clone().applyQuaternion( q.clone().invert() );
		check( 'app: seated, the view faces the EO/IR pane', v.z < - 0.95, `${ v.x.toFixed( 2 ) } ${ v.y.toFixed( 2 ) } ${ v.z.toFixed( 2 ) }` );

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
		await until( () => c.zoomK >= 1, 8000 );
		check( 'app: and the lens zooms onto it', c.zoomName === 'sci_eoir' && c.zoomK >= 1 && ui.dataset.zoom === 'on', `${ c.zoomName } ${ c.zoomK.toFixed( 2 ) }` );
		s.hit = hit; if ( wheel ) s.wheel = wheel; else delete s.wheel;
		c.escape();
		await until( () => c.zoomName === null, 4000 );

	}

	// the pad: every key works its instrument, by a tap and by the real keyboard while seated
	{

		const d = c.science, sc = d.screens, pad = sc.pad;
		const snap = () => ( { sb: sc.spectrum.band, ids: sc.spectrum.ids, log: sc.spectrum.log, hold: !! sc.spectrum.ref, eb: sc.eoir.band, pal: sc.eoir.pal, ez: sc.eoir.zoom,
			rm: sc.radio.mode, lab: sc.radio.labels, az: sc.radio.beam.az.toFixed( 3 ), el: sc.radio.beam.el.toFixed( 3 ), t: d.sky.target && d.sky.target.key, course: app.course, zoom: c.zoomName && c.zoomDir > 0 ? c.zoomName : null } );
		// each key's effect on the snapshot ( before a, after b )
		const expect = ( id, a, b ) => {

			const [ inst, ...r ] = id.split( ':' ), arg = r.join( ':' );
			if ( inst === 'spectrum' ) return arg.startsWith( 'band:' ) ? b.sb === arg.slice( 5 ) : arg === 'ids' ? b.ids !== a.ids : arg === 'log' ? b.log !== a.log : b.hold !== a.hold;
			if ( inst === 'eoir' ) return arg.startsWith( 'band:' ) ? b.eb === arg.slice( 5 ) : arg === 'pal' ? b.pal !== a.pal : arg === 'zin' ? b.ez === Math.min( 8, a.ez * 2 ) : b.ez === Math.max( 1, a.ez / 2 );
			if ( inst === 'radio' ) return arg === 'scan' ? b.rm === 'SCAN' : arg === 'track' ? b.rm === 'TRACK' : arg === 'labels' ? b.lab !== a.lab : b.rm === 'POINT' && ( b.az !== a.az || b.el !== a.el );
			if ( inst === 'target' ) return arg === 'nav' ? !! b.course && b.course === ( d.sky.target && d.sky.target.select ) : arg === 'centre' ? b.t === 'centre' : b.t !== a.t;
			if ( inst === 'view' ) return arg === 'zoom' ? b.zoom !== a.zoom : b.zoom === 'sci_' + arg;
			return false;

		};
		// the state each key needs to show its effect
		const prep = async ( id ) => {

			if ( c.zoomName ) { c.zoomTo( null ); await until( () => ! c.zoomName, 4000 ); }
			if ( id === 'eoir:pal' ) d.act( 'eoir:band:TIR' );
			if ( id === 'eoir:zout' ) d.act( 'eoir:zin' );
			if ( id === 'radio:scan' ) sc.radio.mode = 'TRACK';
			if ( id === 'radio:track' ) sc.radio.mode = 'SCAN';
			if ( id === 'radio:slew:el+' || id === 'radio:slew:el-' ) sc.radio.beam.el = 0;
			if ( id === 'target:nav' ) { app.course = null; for ( let i = 0; i < 6 && ! ( d.sky.target && d.sky.target.select && d.sky.target.key !== 'centre' ); i ++ ) sc.target.press( { id: 'next' } ); }
			if ( id === 'target:centre' ) sc.target.press( { id: 'next' } );
			if ( id === 'spectrum:band:VIS' ) d.act( 'spectrum:band:UV' );
			if ( id === 'eoir:band:VIS' ) d.act( 'eoir:band:NIR' );
			await wait( 60 );

		};
		const tapBad = [], keyBad = [];
		for ( const k of pad.keys ) {

			await prep( k.id );
			const a = snap();
			const r = pad.hit( ( k.x + k.w / 2 ) / pad.width, ( k.y + k.h / 2 ) / pad.height );
			await wait( 80 );
			if ( ! r || ! expect( k.id, a, snap() ) ) tapBad.push( k.id );

		}
		check( 'app: a tap on each pad key works its instrument ( ' + pad.keys.length + ' keys )', ! tapBad.length, tapBad.join( ',' ) || pad.keys.map( ( k ) => k.id ).join( ' ' ) );
		const codes = Object.entries( KEYMAP );
		for ( const [ code, id ] of codes ) {

			await prep( id );
			const a = snap(), shift = code.startsWith( 'Shift' );
			const e = new W.KeyboardEvent( 'keydown', { code: shift ? code.slice( 5 ) : code, key: code, shiftKey: shift, bubbles: true, cancelable: true } );
			W.document.body.dispatchEvent( e ); // as a real key: at the page, through the window's capture
			W.document.body.dispatchEvent( new W.KeyboardEvent( 'keyup', { code: shift ? code.slice( 5 ) : code, key: code, bubbles: true } ) );
			await wait( 80 );
			if ( ! e.defaultPrevented || ! expect( id, a, snap() ) ) keyBad.push( code );

		}
		check( 'app: seated, each mapped key on the real keyboard works the same ( ' + codes.length + ' keys )', ! keyBad.length, keyBad.join( ',' ) || 'ok' );
		const shown = PAD_KEYS.filter( ( k ) => ! k.code.startsWith( 'View' ) ).every( ( k ) => KEYMAP[ k.code ] === k.id );
		check( 'app: every pad key with a hotkey has it on the real keyboard', shown, PAD_KEYS.map( ( k ) => k.code ).join( ',' ) );
		pad.press( 'radio:labels' );
		check( 'app: a pressed key flares on the pad', pad.lit.has( 'radio:labels' ), [ ...pad.lit.keys() ].join( ',' ) );
		// the app's own keys pass through: M, G, H, K, L, O are not taken
		const passed = [ 'KeyM', 'KeyG', 'KeyH', 'KeyK', 'KeyL', 'KeyO' ].filter( ( k ) => { const e = new W.KeyboardEvent( 'keydown', { code: k, key: k, bubbles: true, cancelable: true } ); let seen = false; const f = () => { seen = true; }; W.addEventListener( 'keydown', f ); W.dispatchEvent( e ); W.removeEventListener( 'keydown', f ); W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code: k, key: k, bubbles: true } ) ); return seen; } );
		check( 'app: the app\'s own keys pass through the station', passed.length === 6, passed.join( ',' ) );
		await wait( 300 );
		if ( ! app.atScience ) { app.setWalking( true ); app.setWalking( false ); }
		if ( c.zoomName ) { c.zoomTo( null ); await until( () => ! c.zoomName, 4000 ); }
		const r = pad.hit( 0.002, 0.5 );
		await wait( 100 );
		check( 'app: a tap off the keys does not zoom onto the pad', r && ! r.zoom && ! c.zoomName, JSON.stringify( r ) );

	}

	// the dish model points along the deck's beam ( deck.telescope: ship frame, az + to starboard, el up )
	{

		const had = Object.getOwnPropertyDescriptor( c.science, 'telescope' );
		Object.defineProperty( c.science, 'telescope', { configurable: true, get: () => ( { az: 0.6, el: 0.4 } ) } );
		await until( () => { const b = new c.dish.up.constructor( 0, 1, 0 ).applyQuaternion( c.dish.quaternion ); return Math.hypot( b.x - Math.cos( 0.4 ) * Math.sin( 0.6 ), b.y - Math.sin( 0.4 ), b.z + Math.cos( 0.4 ) * Math.cos( 0.6 ) ) < 0.03; }, 10000 );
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
	{

		const band = c.science.screens.spectrum.band, e = new W.KeyboardEvent( 'keydown', { code: 'Digit5', key: '5', bubbles: true, cancelable: true } );
		W.document.body.dispatchEvent( e ); W.document.body.dispatchEvent( new W.KeyboardEvent( 'keyup', { code: 'Digit5', key: '5', bubbles: true } ) );
		check( 'app: away from the seat the keyboard is the app\'s', ! e.defaultPrevented && c.science.screens.spectrum.band === band, band );

	}
	app.setWalking( false, 'helm' );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
