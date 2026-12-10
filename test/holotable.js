// The cartography table behind the pilot chair ( src/cockpit/HoloTable.js ), run by test/run.mjs ( node test/run.mjs holotable ).
// One real app in a frame, in the cockpit:
//   table     pool-table sized and rectangular, on the centre line behind the seat; its rails block feet, the walkways beside it
//             and at both ends are open; the hologram fills the rectangle
//   buttons   standing at the rail, each button under the centre dot is hit, a click presses it and it does its job: zoom,
//             FIT, CENTER, turn, reset, target, plot, warp, cancel, the layer toggle, BACK; a button that does not apply is dimmed
//             and a click on it does nothing
//   hover     the dot on a planet hovers it and floats its name; a click picks it on the table and centres the view on it
//   center    the picked planet stays at the view's centre across zoom steps and while it orbits; centring is a pure
//             translation, so another planet's orbit keeps its shape ( aspect and eccentricity within 1% ); CENTER off leaves the
//             view where it was, RESET brings it back to the star
//   volume    the content rises through the volume over the table, which tops out 0.3 m under the cabin's ceiling, and spans
//             most of its height in both layers
//   grab      a drag pans, Shift or the right button lifts, Alt turns and tilts, the wheel zooms about the pointer; a let-go drag
//             glides; the view centre can't leave the volume; GRAB lights while held; Z held under the locked pointer moves
//             the hologram instead of the head; the galaxy's view the same
//   course    on the galaxy layer COURSE lays the app's galaxy course to the picked system and the table draws its route ( and a
//             tag on the destination ); NEXT JUMP applies with it; CLEAR clears it
//   galaxy    the GALAXY layer loads the whole graph and shows every system; a click picks one; JUMP travels there ( the galaxy
//             chart's travel ) and the table drills back into the system it arrives at
//   anomalies the button is dimmed while app.anomalies is missing; with it, the list's JUMP calls app.anomalies.jump
//   engage    ENGAGE leaves the pilot standing and the orbit game's autopilot flies the transfer; walking away from the table
//             it flies on ( the HUD's autopilot pill says so ); CANCEL turns it off
//   nav       standing, never seated: the orbit game is live and the table draws the ship's own path ( and SHIP frames it ); the
//             flight-plan strip's NODE, + and BURN work the orbit game's node as the NAV screen's buttons do, and the NAV screen
//             shows the same node; a click on the path places the node there
//   far       at r = 40 and 1500 M the hologram's upload is origin-relative and identical
//   opening   during the opening the table only charts and answers no pointer
//   perf      the hologram's CPU cost per frame
import { Matrix4 } from '/src/engine/index.js';
import { HOLO_TABLE } from '/src/cockpit/layout.js';
import { HOLO_HW, HOLO_HL, HOLO_Y0, HOLO_Y1 } from '/src/cockpit/HoloTableMaterial.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };
const frames = async ( W, n ) => { for ( let i = 0; i < n; i ++ ) await new Promise( ( r ) => W.requestAnimationFrame( r ) ); };

function boot( src ) {

	const fr = document.createElement( 'iframe' );
	fr.src = src;
	document.body.appendChild( fr );
	return fr;

}

function pointer( app, type, x, y, buttons = 0, pointerType = 'touch', { button = 0, shiftKey = false, altKey = false } = {} ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.PointerEvent( type, { clientX: x, clientY: y, button, buttons, pointerType, pointerId: 1, isPrimary: true, bubbles: true, shiftKey, altKey } ) );

}

// a shape's spread: the eigenvalues of its points' covariance, largest first ( Jacobi )
function spread( pts ) {

	const n = pts.length, m = [ 0, 0, 0 ];
	for ( const p of pts ) for ( let i = 0; i < 3; i ++ ) m[ i ] += p[ i ] / n;
	const A = [ [ 0, 0, 0 ], [ 0, 0, 0 ], [ 0, 0, 0 ] ];
	for ( const p of pts ) for ( let i = 0; i < 3; i ++ ) for ( let j = 0; j < 3; j ++ ) A[ i ][ j ] += ( p[ i ] - m[ i ] ) * ( p[ j ] - m[ j ] ) / n;
	for ( let it = 0; it < 50; it ++ ) for ( const [ p, q ] of [ [ 0, 1 ], [ 0, 2 ], [ 1, 2 ] ] ) {

		if ( Math.abs( A[ p ][ q ] ) < 1e-15 ) continue;
		const th = 0.5 * Math.atan2( 2 * A[ p ][ q ], A[ q ][ q ] - A[ p ][ p ] ), c = Math.cos( th ), s = Math.sin( th );
		for ( let k = 0; k < 3; k ++ ) { const a = A[ k ][ p ], b = A[ k ][ q ]; A[ k ][ p ] = c * a - s * b; A[ k ][ q ] = s * a + c * b; }
		for ( let k = 0; k < 3; k ++ ) { const a = A[ p ][ k ], b = A[ q ][ k ]; A[ p ][ k ] = c * a - s * b; A[ q ][ k ] = s * a + c * b; }

	}

	return [ A[ 0 ][ 0 ], A[ 1 ][ 1 ], A[ 2 ][ 2 ] ].sort( ( a, b ) => b - a );

}

// an orbit's shape on the table: its aspect ( minor / major ) and eccentricity, from its ring as the table draws it
function orbitShape( ht, e ) {

	const pts = [];
	for ( let i = 0; i < 96; i ++ ) {

		const th = i / 96 * Math.PI * 2, zp = - e.r * Math.sin( th );
		const h = ht.mapPoint( [ e.r * Math.cos( th ), - Math.sin( e.tilt ) * zp, Math.cos( e.tilt ) * zp ] );
		pts.push( [ h.x, h.y, h.z ] );

	}

	const [ a, b ] = spread( pts ), aspect = Math.sqrt( b / a );
	return { aspect, ecc: Math.sqrt( Math.max( 0, 1 - aspect * aspect ) ), size: Math.sqrt( a ) };

}

function wheel( app, x, y, dy ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.WheelEvent( 'wheel', { clientX: x, clientY: y, deltaY: dy, bubbles: true, cancelable: true } ) );

}

async function main() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.holoTable && a.engine.frame > 30 && a; } );
	if ( ! app ) { check( 'boot', false, 'the app did not start in the cockpit' ); return; }
	const W = fr.contentWindow, ck = app.cockpit, ht = app.holoTable, w = () => W.innerWidth, h = () => W.innerHeight;
	const V = ck.eye.constructor;
	await frames( W, 20 );
	const centre = () => [ w() / 2, h() / 2 ];

	// stand at a rail ( side 1 starboard, -1 port ) or the aft end ( 0 ) and look at the table's centre
	const T = HOLO_TABLE, C = ht.tableToShip( new V( 0, 0, 0 ) );
	const stand = async ( side = 1, back = 0.35 ) => {

		if ( ! ck.walking ) app.setWalking( true );
		const f = ht.tableToShip( side ? new V( side * ( T.w / 2 + T.rail + back ), 0, 0 ) : new V( 0, 0, T.l / 2 + T.rail + back ) );
		ck.feet.set( f.x, ck._walk.floor, f.z );
		await aimAt( C );

	};
	// turn the head so the centre dot lies on a ship-space point
	const aimAt = async ( p ) => { const ey = ck.feet.clone(); ey.y += ck._walk.eye; const d = p.clone().sub( ey ); ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() ); await frames( W, 2 ); };
	const click = async ( p ) => { await aimAt( p ); pointer( app, 'pointerdown', ...centre(), 1 ); await wait( 20 ); await aimAt( p ); pointer( app, 'pointerup', ...centre(), 0 ); await frames( W, 3 ); };
	// a button: aimed at, hit-tested, clicked; whether the click pressed it
	const button = async ( id, side = 1 ) => {

		const p = ht.buttonShip( id, side );
		if ( ! p ) return { hit: false, fired: false };
		await aimAt( p );
		const hit = ht.pick( ck, ...centre(), w(), h() );
		ht.fired.length = 0; // the list keeps the last 40: empty it so a press shows as a new entry
		const n = ht.fired.length;
		await click( p );
		return { hit: !! hit && hit.kind === 'button' && hit.id === id && hit.side === side, fired: ht.fired.length > n && ht.fired[ ht.fired.length - 1 ] === id };

	};

	// ---- table
	const ow = T.w / 2 + T.rail, ol = T.l / 2 + T.rail;
	check( 'table: rectangular and pool-table sized, at standing height', T.l > T.w * 1.5 && T.l >= 2.3 && T.l <= 2.7 && T.w >= 1.2 && T.w <= 1.5 && T.top >= 0.84 && T.top <= 0.92, `${ T.w } x ${ T.l } m surface, top ${ T.top } m` );
	check( 'table: the hologram fills the table\'s rectangle', HOLO_HW > T.w / 2 - 0.05 && HOLO_HL > T.l / 2 - 0.05, `projection ${ ( HOLO_HW * 2 ).toFixed( 2 ) } x ${ ( HOLO_HL * 2 ).toFixed( 2 ) } m` );
	const parts = [ 'static', 'path', 'live', 'gcloud', 'gover', 'glive', 'ui' ].map( ( k ) => app.ship.parts[ 'holo_table_' + k ] );
	check( 'table: the hologram meshes are in the cabin', parts.every( ( m ) => m && m.userData.interior ), parts.map( ( m ) => !! m ).join( ',' ) );
	check( 'table: on the centre line behind the seat, under the standing eye', Math.abs( C.x ) < 0.01 && C.z > 1.5 && C.z < 4.5 && C.y < 0, `centre ${ C.x.toFixed( 2 ) }, ${ C.y.toFixed( 2 ) }, ${ C.z.toFixed( 2 ) }` );
	app.setWalking( true );
	await frames( W, 3 );
	const fl = ( dx, dz ) => { const p = ht.tableToShip( new V( dx, 0, dz ) ); return ck._floorAt( p.x, p.z ); };
	const blocked = [ [ 0, 0 ], [ ow - 0.02, 0 ], [ - ow + 0.02, 0 ], [ 0, ol - 0.02 ], [ 0, - ol + 0.02 ] ].every( ( [ dx, dz ] ) => fl( dx, dz ) === null );
	const open = [ [ ow + 0.4, 0 ], [ - ow - 0.4, 0 ], [ 0, ol + 0.4 ], [ 0, - ol - 0.4 ] ].every( ( [ dx, dz ] ) => fl( dx, dz ) !== null );
	check( 'table: blocks feet out to its rails, the walkways on both sides and at both ends are open', ck.walking && blocked && open, `blocked ${ blocked }, open ${ open }` );

	// ---- the buttons ( system layer ), standing at the starboard rail
	ht.idle = - 1e9;
	await stand( 1 );
	const res = {};
	const VS = ht.views.system;
	const z0 = VS.zT;
	res.zoomIn = await button( 'zoomIn' ); const zIn = VS.zT;
	res.zoomOut = await button( 'zoomOut' ); const zOut = VS.zT;
	VS.zT = 6; ht.kT = 1e-4;
	res.fit = await button( 'fit' ); const zFit = VS.zT, kFit = ht.kT;
	const yw = VS.yawT;
	res.rotL = await button( 'rotL' ); const yL = VS.yawT;
	res.rotR = await button( 'rotR' ); res.rotR2 = await button( 'rotR' ); const yR = VS.yawT;
	res.reset = await button( 'reset' ); const yReset = VS.yawT;
	const ok = ( r ) => r.hit && r.fired;
	check( 'buttons: ZOOM + / - zoom the view one step each', ok( res.zoomIn ) && ok( res.zoomOut ) && zIn > z0 * 1.5 && zOut < zIn / 1.5, `${ JSON.stringify( [ res.zoomIn, res.zoomOut ] ) } zoom ${ z0.toFixed( 2 ) } -> ${ zIn.toFixed( 2 ) } -> ${ zOut.toFixed( 2 ) }` );
	check( 'buttons: FIT frames the system again', ok( res.fit ) && kFit > 2e-4 && Math.abs( zFit - 1 ) < 1e-9, `${ JSON.stringify( res.fit ) } k ${ kFit.toExponential( 2 ) } zoom ${ zFit }` );
	check( 'buttons: ROT L / R turn the view, RESET squares it', ok( res.rotL ) && ok( res.rotR ) && ok( res.reset ) && yL < yw - 0.4 && yR > yL + 0.8 && Math.abs( yReset / ( Math.PI * 2 ) - Math.round( yReset / ( Math.PI * 2 ) ) ) < 1e-9, `yaw ${ yw.toFixed( 2 ) } L ${ yL.toFixed( 2 ) } R ${ yR.toFixed( 2 ) } reset ${ yReset.toFixed( 2 ) }` );
	// GRAB: a hold, lit while held
	{

		const p = ht.buttonShip( 'grab', 1 );
		await aimAt( p );
		const hit = ht.pick( ck, ...centre(), w(), h() );
		pointer( app, 'pointerdown', ...centre(), 1 );
		await frames( W, 3 );
		const lit = ht.btn.get( 'grab' ).lit && ht.holding();
		pointer( app, 'pointerup', ...centre(), 0 );
		await frames( W, 3 );
		check( 'buttons: GRAB lights while held and lets go on release', hit && hit.id === 'grab' && lit && ! ht.btn.get( 'grab' ).lit && ht.fired.at( - 1 ) === 'grab', `hit ${ hit && hit.id }, lit while held ${ lit }, after ${ ht.btn.get( 'grab' ).lit }` );

	}

	// nothing picked: the planet actions are dimmed and a click on one does nothing
	app.selectByName( null ); ht.sel = - 1;
	await frames( W, 3 );
	const dimT = ht.btn.get( 'target' ), dimRes = await button( 'target' );
	check( 'buttons: with no planet picked TARGET is dimmed and a click on it does nothing', dimT && ! dimT.on && dimRes.hit && ! dimRes.fired, `on ${ dimT && dimT.on }, ${ JSON.stringify( dimRes ) }` );

	// ---- the volume: the content rises through the space over the table
	ht.press( 'reset', app );
	ht.k = ht.kT; VS.z = VS.zT;
	await stand( 1 );
	await frames( W, 60 );
	const vSpan = () => { let lo = Infinity, hi = - Infinity; for ( const e of ht.planets ) { for ( let i = 0; i < 48; i ++ ) { const th = i / 48 * Math.PI * 2, zp = - e.r * Math.sin( th ); const q = ht.mapPoint( [ e.r * Math.cos( th ), - Math.sin( e.tilt ) * zp, Math.cos( e.tilt ) * zp ] ); if ( ! ht.inside( q ) ) continue; lo = Math.min( lo, q.y ); hi = Math.max( hi, q.y ); } } return ( hi - lo ) / ( HOLO_Y1 - HOLO_Y0 ); };
	const sysSpan = vSpan();
	check( 'volume: it rises to 0.3 m under the cabin\'s ceiling over the table', Math.abs( T.ceil - 0.3 - T.volTop ) < 0.02 && T.volTop > 1.6, `volume ${ T.volBot } .. ${ T.volTop } m over the surface, ceiling ${ T.ceil } m` );
	check( 'volume: the system\'s orbits span most of the volume\'s height', sysSpan > 0.6, `${ ( sysSpan * 100 ).toFixed( 0 ) }% of ${ ( HOLO_Y1 - HOLO_Y0 ).toFixed( 2 ) } m` );

	// ---- hover at any orbital phase: at five phases of every orbit, the dot on each body inside the volume hovers it ( or,
	// where two overlap from the eye, one of them ), whatever its place: near the edge, behind a label, over the rails
	{

		const eye = () => ( () => { const ey = ck.feet.clone(); ey.y += ck._walk.eye; return ey; } )(), ship = ( e ) => ht.toShip( ht.mapPoint( e.p ) );
		const phases = ht.planets.map( ( e ) => app.world.bodies[ e.index ].params.orbitPhase );
		let tried = 0, wrong = [], skipped = 0;
		for ( let f = 0; f < 5; f ++ ) {

			ht.planets.forEach( ( e, i ) => { app.world.bodies[ e.index ].params.orbitPhase = phases[ i ] + f * Math.PI * 2 / 5; } );
			await frames( W, 2 );
			for ( const e of ht.planets.slice() ) {

				if ( ! ht.inside( ht.mapPoint( e.p ) ) ) continue;
				const o = eye(), d = ship( e ).sub( o ).normalize();
				// a body behind a rail button from here is the button's, not the planet's
				const hit = ht.pick( ck, ...( await ( async () => { await aimAt( ship( e ) ); return centre(); } )() ), w(), h() );
				if ( hit && hit.kind === 'button' ) { skipped ++; continue; }
				// the bodies as close to the ray as this one ( an overlap from the eye ): any of them may hover
				const near = ht.planets.filter( ( q ) => ht.inside( ht.mapPoint( q.p ) ) && ship( q ).sub( o ).normalize().angleTo( d ) < 0.012 ).map( ( q ) => q.index );
				pointer( app, 'pointermove', ...centre(), 0, 'mouse' );
				await frames( W, 1 );
				tried ++;
				if ( ! near.includes( ht.hover ) ) wrong.push( `${ e.name }@${ f }: hover ${ ht.hover }` );

			}

		}

		ht.planets.forEach( ( e, i ) => { app.world.bodies[ e.index ].params.orbitPhase = phases[ i ]; } );
		await frames( W, 2 );
		check( 'hover: at five phases of every orbit, the dot on any body in the volume hovers it', tried > ht.planets.length && wrong.length === 0, `${ tried } tried, ${ skipped } behind buttons, wrong: ${ wrong.slice( 0, 6 ).join( ', ' ) || 'none' }` );

	}

	// the wormholes orbit like planets ( anomalies ): the table lists them with the planets, on their orbits, in amber
	{

		const W8 = app.world.bodies.map( ( b, i ) => [ b, i ] ).filter( ( [ b ] ) => b.kind === 'wormhole' && ! b.prologue && ! b.fixed && b.params.orbitRadius > 0 );
		const listed = W8.filter( ( [ , i ] ) => ht.planets.some( ( e ) => e.index === i && e.worm ) );
		check( 'wormholes: each orbiting wormhole is drawn and picked like a planet', listed.length === W8.length, `${ listed.length } of ${ W8.length } listed` );

	}

	// ---- hover and pick a planet, chosen from the live layout: inside the volume, not behind a button, clear of the others
	// from the eye, nearest the middle orbit
	const byR = ht.planets.filter( ( e ) => ! e.worm ).sort( ( p, q ) => p.r - q.r );
	const clear = ( e ) => {

		const o = ( () => { const ey = ck.feet.clone(); ey.y += ck._walk.eye; return ey; } )(), d = ht.toShip( ht.mapPoint( e.p ) ).sub( o ).normalize();
		return ht.inside( ht.mapPoint( e.p ) ) && ht.planets.every( ( q ) => q === e || ht.toShip( ht.mapPoint( q.p ) ).sub( o ).normalize().angleTo( d ) > 0.06 );

	};
	const mid = Math.floor( byR.length / 2 );
	const pe = byR.map( ( e, i ) => [ e, Math.abs( i - mid ) ] ).filter( ( [ e ] ) => clear( e ) ).sort( ( a, b ) => a[ 1 ] - b[ 1 ] ).map( ( [ e ] ) => e )[ 0 ] || byR[ mid ];
	const ref = byR.find( ( q ) => q !== pe && q.tilt !== 0 ) || byR.find( ( q ) => q !== pe );
	await aimAt( ht.toShip( ht.mapPoint( pe.p ) ) );
	pointer( app, 'pointermove', ...centre(), 0, 'mouse' );
	await frames( W, 3 );
	check( 'hover: the dot on a planet hovers it and floats its name', ht.hover === pe.index && ht.stats.labels.includes( pe.name ), `hover ${ ht.hover } want ${ pe.index } ( ${ pe.name } ), labels ${ ht.stats.labels.join( ' / ' ) }` );
	const shape0 = orbitShape( ht, ref ), own0 = orbitShape( ht, pe );
	await click( ht.toShip( ht.mapPoint( pe.p ) ) );
	check( 'hover: a click on the planet picks it on the table and turns CENTER on', ht.sel === pe.index && ht.lock.system && ht.btn.get( 'center' ).lit, `sel ${ ht.sel } want ${ pe.index }, lock ${ ht.lock.system }` );

	// ---- center: a pure translation; the planet stays at the view's centre while it orbits and across zoom steps
	await until( () => ht._cU >= 1, 3000 );
	await frames( W, 2 );
	const shape1 = orbitShape( ht, ref ), own1 = orbitShape( ht, pe );
	const same = ( a, b ) => Math.abs( a.aspect - b.aspect ) / a.aspect < 0.01 && Math.abs( a.ecc - b.ecc ) < 0.01 && Math.abs( a.size - b.size ) / a.size < 0.01;
	check( 'center: centring keeps the orbits\' shapes ( aspect, eccentricity, size within 1% )', same( shape0, shape1 ) && same( own0, own1 ), `${ ref.name }: aspect ${ shape0.aspect.toFixed( 4 ) } -> ${ shape1.aspect.toFixed( 4 ) }, ecc ${ shape0.ecc.toFixed( 4 ) } -> ${ shape1.ecc.toFixed( 4 ) }; ${ pe.name }: aspect ${ own0.aspect.toFixed( 4 ) } -> ${ own1.aspect.toFixed( 4 ) }` );
	const off = () => { const e = ht.planets.find( ( q ) => q.index === pe.index ); const m = ht.mapPoint( e.p ), o = VS.off; return Math.hypot( m.x - o[ 0 ], m.y - o[ 1 ], m.z - o[ 2 ] ); };
	let worst = 0;
	const p0 = pe.p.slice();
	const tw = app.timeWarp;
	if ( tw ) tw.set( 1000 );
	for ( let i = 0; i < 30; i ++ ) { await frames( W, 2 ); worst = Math.max( worst, off() ); }
	const moved = Math.hypot( pe.p[ 0 ] - p0[ 0 ], pe.p[ 1 ] - p0[ 1 ], pe.p[ 2 ] - p0[ 2 ] );
	if ( tw ) tw.set( 1 );
	await stand( 1 );
	for ( const id of [ 'zoomIn', 'zoomIn', 'zoomOut', 'zoomOut', 'zoomOut', 'fit' ] ) { await button( id ); for ( let i = 0; i < 4; i ++ ) { await frames( W, 3 ); worst = Math.max( worst, off() ); } }
	await aimAt( C );
	for ( let i = 0; i < 3; i ++ ) { wheel( app, ...centre(), - 400 ); await frames( W, 4 ); worst = Math.max( worst, off() ); }
	check( 'center: the picked planet stays at the view\'s centre while it orbits and across ZOOM, FIT and the wheel', worst < 0.005 && moved > 0, `worst ${ ( worst * 1000 ).toFixed( 2 ) } mm off centre, the planet moved ${ moved.toFixed( 2 ) } M` );
	// zoomed right in on it, its neighbourhood is drawn to a straight scale: the orbit through it is still a circle
	VS.zT = 40;
	await frames( W, 60 );
	const lam = ht.P.system.lam, own2 = orbitShape( ht, pe );
	check( 'center: zoomed in on the target the log map blends to a straight scale, shapes kept', lam > 0.9 && Math.abs( own2.aspect - own1.aspect ) / own1.aspect < 0.01 && worst < 0.005 && off() < 0.005, `blend ${ lam.toFixed( 2 ) }, aspect ${ own1.aspect.toFixed( 4 ) } -> ${ own2.aspect.toFixed( 4 ) }, off ${ ( off() * 1000 ).toFixed( 2 ) } mm` );
	await stand( 1 );
	res.fit2 = await button( 'fit' );
	await frames( W, 30 );
	res.center = await button( 'center' );
	const scLet = ht.sc.slice();
	if ( tw ) tw.set( 1000 );
	await frames( W, 40 );
	if ( tw ) tw.set( 1 );
	const offOff = off();
	check( 'center: CENTER lets go and the view stays where it was', ok( res.center ) && ! ht.lock.system && Math.hypot( ht.sc[ 0 ] - scLet[ 0 ], ht.sc[ 1 ] - scLet[ 1 ], ht.sc[ 2 ] - scLet[ 2 ] ) < 1e-9 && Math.hypot( ...scLet ) > 1 && offOff > 0.001, `${ JSON.stringify( res.center ) } lock ${ ht.lock.system }, centre held at ${ ht.sc.map( ( x ) => x.toFixed( 1 ) ) }, the planet ${ ( offOff * 1000 ).toFixed( 0 ) } mm off it` );
	res.reset2 = await button( 'reset' );
	await frames( W, 60 );
	check( 'center: RESET brings the view back onto the star', ok( res.reset2 ) && Math.hypot( ...ht.sc ) < 1e-6 && Math.abs( VS.off[ 1 ] - ( HOLO_Y0 + HOLO_Y1 ) / 2 ) < 0.01, `centre ${ ht.sc.map( ( x ) => x.toFixed( 2 ) ) }, view centre ${ VS.off.map( ( x ) => x.toFixed( 2 ) ) }` );
	res.center2 = await button( 'center' );
	const relock = ht.lock.system;

	// ---- grab: with the free pointer, a drag pans, Shift lifts, the right button lifts, Alt turns and tilts, the wheel zooms
	W.document.exitPointerLock();
	await until( () => ! app.input.locked, 3000 );
	await aimAt( C );
	const cx = centre();
	const drag = async ( dx, dy, opt = {}, steps = 6 ) => {

		pointer( app, 'pointerdown', cx[ 0 ], cx[ 1 ], opt.button === 2 ? 2 : 1, 'touch', opt );
		for ( let i = 1; i <= steps; i ++ ) { pointer( app, 'pointermove', cx[ 0 ] + dx * i / steps, cx[ 1 ] + dy * i / steps, 1, 'touch', opt ); await wait( 16 ); }
		pointer( app, 'pointerup', cx[ 0 ] + dx, cx[ 1 ] + dy, 0, 'touch', opt );

	};
	const o0 = VS.offT.slice();
	await drag( 90, 0 );
	const o1 = VS.offT.slice();
	await frames( W, 4 );
	const o1b = VS.offT.slice();
	check( 'grab: a drag pans the content in the table\'s plane and lets go of CENTER', relock && ! ht.lock.system && Math.hypot( o1[ 0 ] - o0[ 0 ], o1[ 2 ] - o0[ 2 ] ) > 0.05 && Math.abs( o1[ 1 ] - o0[ 1 ] ) < 1e-9 && ! ck.down, `relock ${ relock }, view centre ${ o0.map( ( x ) => x.toFixed( 2 ) ) } -> ${ o1.map( ( x ) => x.toFixed( 2 ) ) }, lock ${ ht.lock.system }` );
	check( 'grab: a let-go drag glides on', Math.hypot( o1b[ 0 ] - o1[ 0 ], o1b[ 2 ] - o1[ 2 ] ) > 0.002, `${ ( Math.hypot( o1b[ 0 ] - o1[ 0 ], o1b[ 2 ] - o1[ 2 ] ) * 1000 ).toFixed( 1 ) } mm after release` );
	await frames( W, 60 );
	const y1 = VS.offT[ 1 ];
	await drag( 0, - 60, { shiftKey: true } );
	const y2 = VS.offT[ 1 ];
	await frames( W, 60 );
	const y2b = VS.offT[ 1 ];
	await drag( 0, 60, { button: 2 } );
	const y3 = VS.offT[ 1 ];
	check( 'grab: Shift-drag lifts the content, a right-drag lowers it', y2 > y1 + 0.05 && y3 < y2b - 0.05, `height ${ y1.toFixed( 2 ) } -> ${ y2.toFixed( 2 ) } ( glides to ${ y2b.toFixed( 2 ) } ) -> ${ y3.toFixed( 2 ) }` );
	await frames( W, 30 );
	const ya = VS.yaw, ta = VS.tiltT;
	await drag( 80, 40, { altKey: true } );
	check( 'grab: Alt-drag turns the content and tilts it', Math.abs( VS.yaw - ya ) > 0.3 && Math.abs( VS.tiltT - ta ) > 0.1, `yaw ${ ya.toFixed( 2 ) } -> ${ VS.yaw.toFixed( 2 ) }, tilt ${ ta.toFixed( 2 ) } -> ${ VS.tiltT.toFixed( 2 ) }` );
	await frames( W, 30 );
	await drag( 4000, 0 ); await frames( W, 30 ); await drag( 0, - 4000, { shiftKey: true } ); await frames( W, 60 );
	const inVol = ( o ) => Math.abs( o[ 0 ] ) <= HOLO_HW + 1e-9 && Math.abs( o[ 2 ] ) <= HOLO_HL + 1e-9 && o[ 1 ] <= HOLO_Y1 && o[ 1 ] >= HOLO_Y0;
	check( 'grab: the content can\'t be pushed out of the volume', inVol( VS.off ) && inVol( VS.offT ) && VS.off[ 1 ] > HOLO_Y1 - 0.1, `view centre ${ VS.off.map( ( x ) => x.toFixed( 2 ) ) }` );
	// the wheel zooms about the pointer: the point under it stays put
	ht.press( 'reset', app );
	await frames( W, 60 );
	const aim = [ cx[ 0 ] + w() * 0.12, cx[ 1 ] ];
	const q0 = ht._rayNearCentre( ck, ...aim, w(), h() ), oz0 = VS.off.slice(), zw = VS.z;
	wheel( app, ...aim, - 300 );
	await frames( W, 60 );
	// the view centre moved so that the point under the pointer stayed put: off' = q + ( off - q ) * zoom' / zoom
	const f = VS.z / zw, exp = [ 0, 1, 2 ].map( ( i ) => q0.getComponent( i ) + ( oz0[ i ] - q0.getComponent( i ) ) * f );
	const err = Math.hypot( ...exp.map( ( x, i ) => x - VS.off[ i ] ) );
	check( 'grab: the wheel zooms about the pointer', f > 1.3 && err < 0.01 && Math.abs( VS.off[ 0 ] ) + Math.abs( VS.off[ 2 ] ) > 0.01, `zoom x${ f.toFixed( 2 ) }, view centre ${ VS.off.map( ( x ) => x.toFixed( 3 ) ) } want ${ exp.map( ( x ) => x.toFixed( 3 ) ) }` );
	// Z held under the locked pointer: the mouse moves the hologram, not the head
	{

		ht.press( 'reset', app );
		await frames( W, 40 );
		const inp = app.input, was = inp.locked;
		inp.locked = true; inp.keys.add( 'KeyZ' );
		await frames( W, 2 );
		const oa = VS.offT.slice(), yawH = ck.walkYaw;
		inp.look.x += 120;
		await frames( W, 3 );
		const ob = VS.offT.slice(), lit = ht.btn.get( 'grab' ).lit;
		inp.keys.delete( 'KeyZ' ); inp.locked = was;
		check( 'grab: Z held with the centre dot moves the hologram, not the head', Math.hypot( ob[ 0 ] - oa[ 0 ], ob[ 2 ] - oa[ 2 ] ) > 0.05 && Math.abs( ck.walkYaw - yawH ) < 1e-6 && lit, `view centre moved ${ ( Math.hypot( ob[ 0 ] - oa[ 0 ], ob[ 2 ] - oa[ 2 ] ) * 1000 ).toFixed( 0 ) } mm, head yaw ${ yawH.toFixed( 3 ) } -> ${ ck.walkYaw.toFixed( 3 ) }, GRAB lit ${ lit }` );
		await frames( W, 30 );

	}

	ht.press( 'reset', app );
	await frames( W, 30 );

	// ---- the planet's actions
	await stand( 1 );
	res.target = await button( 'target' );
	await frames( W, 3 );
	check( 'buttons: TARGET makes the picked planet the app\'s selection', ok( res.target ) && app.selected === pe.index, `${ JSON.stringify( res.target ) } selected ${ app.selected }` );
	res.plot = await button( 'plot' );
	await frames( W, 3 );
	check( 'buttons: PLOT sets the course to it', ok( res.plot ) && app.course === pe.name, `${ JSON.stringify( res.plot ) } course ${ app.course }` );
	const wl = tw ? tw.level : null;
	res.warp = await button( 'warp' );
	check( 'buttons: WARP steps the time warp', ! tw || ( ok( res.warp ) && tw.level > wl ), tw ? `${ JSON.stringify( res.warp ) } warp ${ wl } -> ${ tw.level }` : 'no app.timeWarp' );
	if ( tw ) tw.set( 1 );
	res.cancel = await button( 'cancel' );
	await frames( W, 3 );
	check( 'buttons: CANCEL clears the course', ok( res.cancel ) && ! app.course, `${ JSON.stringify( res.cancel ) } course ${ app.course }` );

	// ---- the anomalies button: dimmed while app.anomalies is missing
	const hadAnom = !! app.anomalies;
	if ( ! hadAnom ) {

		const a = ht.btn.get( 'anom' ), r = await button( 'anom' );
		check( 'anomalies: the button is dimmed while app.anomalies is missing and a click does nothing', a && ! a.on && ! r.fired && ! ht.anom, `on ${ a && a.on }, ${ JSON.stringify( r ) }` );

	}

	// ---- the galaxy layer
	res.layer = await button( 'layer' );
	await frames( W, 3 );
	check( 'galaxy: the layer button turns the table to the galaxy', ok( res.layer ) && ht.layer === 'galaxy', `${ JSON.stringify( res.layer ) } layer ${ ht.layer }` );
	const full = await until( () => app.galaxy.full && ht.g && ht.stats.galaxy > 0 && ht.gKey && ht.gKey.includes( '|true|' ), 240000 );
	await frames( W, 5 );
	const want = [ ...app.galaxy.accounts.values() ].filter( ( a ) => Number.isFinite( a.x ) && Number.isFinite( a.y ) ).length;
	check( 'galaxy: once the whole graph is in, the table shows every system', full && ht.stats.galaxy === want && want > 0, `full ${ app.galaxy.full } ( ${ app.galaxy.source || 'source not given' } ), ${ ht.stats.galaxy } of ${ want } systems` );
	check( 'galaxy: the system\'s wormholes are drawn as links from it', ht.stats.wormLinks === ht.worms.length, `${ ht.stats.wormLinks } links, ${ ht.worms.length } wormholes` );
	// pick a bright system other than this one: zoomed in on it, the dot on it picks it
	const g = ht.g, A = app.galaxy.accounts;
	let dest = null, fw = - 1;
	for ( const l of g.logins ) { const a = A.get( l ); if ( l !== app.world.login && a.fw > fw && ! g.holes.includes( g.at.get( l ) ) ) { fw = a.fw; dest = l; } }
	const di = g.at.get( dest );
	const VG = ht.views.galaxy;
	ht.press( 'reset', app );
	await stand( 1 );
	await frames( W, 60 );
	// the cloud fills the volume; centring on a system is a pure translation ( the cloud's spread is the same )
	const cloud = () => { const pts = []; let lo = Infinity, hi = - Infinity; for ( let i = 0; i < g.n; i += 7 ) { const q = ht.galPoint( i ); pts.push( [ q.x, q.y, q.z ] ); if ( ht.inside( q ) ) { lo = Math.min( lo, q.y ); hi = Math.max( hi, q.y ); } } return { sp: spread( pts ), span: ( hi - lo ) / ( HOLO_Y1 - HOLO_Y0 ) }; };
	const c0 = cloud();
	check( 'galaxy: the cloud spans most of the volume\'s height', c0.span > 0.6, `${ ( c0.span * 100 ).toFixed( 0 ) }% of ${ ( HOLO_Y1 - HOLO_Y0 ).toFixed( 2 ) } m` );
	ht.gSel = dest; ht.setCenter( true, 'galaxy' );
	await frames( W, 90 );
	const c1 = cloud(), gOff0 = ht.galPoint( di ).distanceTo( new V( ...VG.off ) );
	check( 'galaxy: CENTER on a system is a pure translation: the cloud keeps its shape, the system comes to the view centre', c0.sp.every( ( x, i ) => Math.abs( x - c1.sp[ i ] ) / c0.sp[ 0 ] < 0.01 ) && gOff0 < 0.005, `spread ${ c0.sp.map( ( x ) => x.toFixed( 4 ) ) } -> ${ c1.sp.map( ( x ) => x.toFixed( 4 ) ) }, ${ ( gOff0 * 1000 ).toFixed( 2 ) } mm off centre` );
	// zoomed in on it, the dot on it picks it
	ht.setCenter( false, 'galaxy' ); ht.gSel = null;
	ht.gc = ht.gcT = [ g.P[ di * 3 ], g.P[ di * 3 + 1 ], g.P[ di * 3 + 2 ] ]; VG.z = VG.zT = 40;
	await frames( W, 3 );
	await stand( 1 );
	await click( ht.toShip( ht.galPoint( di ) ) );
	check( 'galaxy: a click on a system picks it and centres on it', ht.gSel === dest && ht.lock.galaxy, `picked ${ ht.gSel } want ${ dest }, lock ${ ht.lock.galaxy }` );
	const gz0 = VG.zT;
	await button( 'zoomOut' ); await button( 'zoomOut' );
	await frames( W, 40 );
	const gOff = ht.galPoint( di ).distanceTo( new V( ...VG.off ) );
	check( 'galaxy: zooming keeps the picked system at the view centre', VG.zT < gz0 && gOff < 0.005, `zoom ${ gz0.toFixed( 1 ) } -> ${ VG.zT.toFixed( 1 ) }, ${ ( gOff * 1000 ).toFixed( 2 ) } mm off centre` );
	// the same grab: a drag pans the galaxy, Shift lifts it, and it stays in the volume
	{

		W.document.exitPointerLock();
		await until( () => ! app.input.locked, 3000 );
		await aimAt( C );
		const cx = centre(), go = VG.offT.slice();
		const gdrag = async ( dx, dy, opt = {} ) => { pointer( app, 'pointerdown', cx[ 0 ], cx[ 1 ], 1, 'touch', opt ); for ( let i = 1; i <= 6; i ++ ) { pointer( app, 'pointermove', cx[ 0 ] + dx * i / 6, cx[ 1 ] + dy * i / 6, 1, 'touch', opt ); await wait( 16 ); } pointer( app, 'pointerup', cx[ 0 ] + dx, cx[ 1 ] + dy, 0, 'touch', opt ); };
		await gdrag( 90, 0 );
		const g1 = VG.offT.slice();
		await frames( W, 40 );
		await gdrag( 0, - 60, { shiftKey: true } );
		const g2 = VG.offT.slice();
		await frames( W, 40 );
		await gdrag( - 5000, 0 ); await frames( W, 60 );
		const inV = Math.abs( VG.off[ 0 ] ) <= HOLO_HW + 1e-9 && Math.abs( VG.off[ 2 ] ) <= HOLO_HL + 1e-9;
		check( 'galaxy: the same grab pans and lifts the galaxy and keeps it in the volume', Math.hypot( g1[ 0 ] - go[ 0 ], g1[ 2 ] - go[ 2 ] ) > 0.05 && g2[ 1 ] > g1[ 1 ] + 0.05 && ! ht.lock.galaxy && inV, `view centre ${ go.map( ( x ) => x.toFixed( 2 ) ) } -> ${ g1.map( ( x ) => x.toFixed( 2 ) ) } -> ${ g2.map( ( x ) => x.toFixed( 2 ) ) } -> ${ VG.off.map( ( x ) => x.toFixed( 2 ) ) }` );
		ht.press( 'reset', app );
		await frames( W, 30 );

	}

	// BACK and the layer toggle return to the system
	res.back = await button( 'back' );
	check( 'galaxy: BACK returns to the system layer', ok( res.back ) && ht.layer === 'system', `${ JSON.stringify( res.back ) } layer ${ ht.layer }` );

	// ---- anomalies: with a stand-in app.anomalies, the list's JUMP calls it
	const calls = [];
	app.anomalies = { list: () => [ { kind: 'hole', login: dest, name: dest, size: 1 } ], jump: ( l ) => calls.push( [ 'jump', l ] ), target: ( n ) => calls.push( [ 'target', n ] ) };
	await frames( W, 3 );
	res.anom = await button( 'anom' );
	await frames( W, 3 );
	const bill = ht.bills.find( ( b ) => b.op === 'JUMP' );
	let billHit = null;
	if ( bill ) {

		// the row faces the eye: aim at the middle of its JUMP box in the camera's right / up
		// ( the row turns with the head, so aim a few times )
		const at = () => { const r = new V( 1, 0, 0 ).applyQuaternion( ck.headQuat ), u = new V( 0, 1, 0 ).applyQuaternion( ck.headQuat ); return ht.tableToShip( new V( ...bill.A ) ).addScaledVector( r, ( bill.x0 + bill.x1 ) / 2 ).addScaledVector( u, ( bill.y0 + bill.y1 ) / 2 ); };
		for ( let i = 0; i < 5; i ++ ) await aimAt( at() );
		billHit = ht.pick( ck, ...centre(), w(), h() );
		pointer( app, 'pointerdown', ...centre(), 1 ); await wait( 20 ); pointer( app, 'pointerup', ...centre(), 0 ); await frames( W, 3 );

	}

	check( 'anomalies: with app.anomalies the button lights the list, whose JUMP calls app.anomalies.jump', ok( res.anom ) && ht.anom && bill && calls.some( ( c ) => c[ 0 ] === 'jump' && c[ 1 ] === dest ), `${ JSON.stringify( res.anom ) } list ${ ht.bills.length }, hit ${ billHit && billHit.kind }, calls ${ JSON.stringify( calls ) }` );
	await button( 'anom' );
	if ( ! hadAnom ) delete app.anomalies;

	// ---- engage: the pilot stays on foot and the autopilot flies the transfer; it flies on away from the table; CANCEL turns it off
	await stand( 1 );
	ht.sel = pe.index;
	await frames( W, 3 );
	const engOn = ht.btn.get( 'engage' ).on;
	res.engage = await button( 'engage' );
	const ap = await until( () => app.orbit && app.orbit.autopilot && app.orbit.autopilot.active && app.orbit.autopilot.kind === 'transfer', 8000 );
	check( 'engage: ENGAGE leaves the pilot standing and the autopilot flies the transfer', engOn && ok( res.engage ) && ck.walking && ap, `on ${ engOn }, ${ JSON.stringify( res.engage ) }, walking ${ ck.walking }, autopilot ${ app.orbit && app.orbit.autopilot && app.orbit.autopilot.kind }` );
	ck.feet.set( ck.feet.x - 2, ck.feet.y, ck.feet.z - 1.5 );
	await wait( 1500 );
	const pill = W.document.querySelector( '.apnote' );
	check( 'engage: walking away from the table, the autopilot flies on and the HUD says so', ck.walking && app.orbit.autopilot.active && app.orbit.autopilot.kind === 'transfer' && pill && ! pill.hidden, `walking ${ ck.walking }, ap ${ app.orbit.autopilot.phase } ${ app.orbit.autopilot.text }, pill ${ pill ? pill.hidden ? 'hidden' : pill.textContent : 'none' }` );
	await stand( 1 );
	app._holoTableAct( ht.press( 'cancel', app ) );
	await frames( W, 3 );
	check( 'engage: CANCEL turns the autopilot off', ! ( app.orbit.autopilot && app.orbit.autopilot.active ), `active ${ app.orbit.autopilot && app.orbit.autopilot.active }` );

	// ---- nav: the flight-plan strip and the ship's own path, standing
	const o = app.orbit;
	o.node = null; o.message = null;
	await stand( 1 );
	await until( () => o.active && o.prediction && ht.stats.path > 20, 8000 );
	check( 'nav: on foot the orbit game is live and the table draws the ship\'s own path', ck.walking && o.active && ht.stats.path > 20 && ht.stats.labels.some( ( l ) => /^SHIP/.test( l ) ), `walking ${ ck.walking }, live ${ o.active }, path segments ${ ht.stats.path }, labels ${ ht.stats.labels.join( ',' ) }` );
	await button( 'sShip' );
	await frames( W, 40 );
	const shipH = ht.mapPoint( ht._shipP ), vo = ht.views.system.off;
	check( 'nav: SHIP centres the view on the ship and zooms onto its orbit', ht.lockShip && ht.lock.system && Math.hypot( shipH.x - vo[ 0 ], shipH.y - vo[ 1 ], shipH.z - vo[ 2 ] ) < 0.05 && ht.views.system.zT > 1.2, `lock ${ ht.lockShip }, ship ${ ( Math.hypot( shipH.x - vo[ 0 ], shipH.y - vo[ 1 ], shipH.z - vo[ 2 ] ) * 1000 ).toFixed( 0 ) } mm from the view centre, zoom ${ ht.views.system.zT.toFixed( 2 ) }` );
	res.sNode = await button( 'sNode' );
	await until( () => o.node, 3000 );
	res.sPlus = await button( 'sP0' );
	await button( 'sP0' );
	await until( () => o.view.node && o.view.node.total > 0, 4000 );
	await frames( W, 20 );
	const navO = app.cockpit.screens.nav.orbit;
	check( 'nav: the strip\'s NODE and PRO + place a node and give it prograde delta-v, the same node the NAV screen shows', ok( res.sNode ) && ok( res.sPlus ) && o.node && o.node.dv[ 0 ] > 0 && navO && navO.node, `${ JSON.stringify( [ res.sNode, res.sPlus ] ) } node ${ o.node && o.node.dv.join( ',' ) }, NAV node ${ !! ( navO && navO.node ) }` );
	check( 'nav: the strip shows the node\'s delta-v on its axis button', /^PRO \+0\.0/.test( ht.btn.get( 'sA0' ).label ), ht.btn.get( 'sA0' ).label );
	res.sBurn = await button( 'sBurn' );
	const burning = await until( () => o.autopilot.active && o.autopilot.kind === 'node', 4000 );
	check( 'nav: BURN flies the node with the pilot standing', ok( res.sBurn ) && !! burning && ck.walking, `${ JSON.stringify( res.sBurn ) } ap ${ o.autopilot.kind } ${ o.autopilot.phase }, walking ${ ck.walking }` );
	await button( 'sBurn' );
	await frames( W, 3 );
	await button( 'sDel' );
	await frames( W, 3 );
	check( 'nav: BURN again stops it, DEL deletes the node', ! o.autopilot.active && ! o.node, `ap ${ o.autopilot.active } node ${ !! o.node }` );
	// a click on the path: the node goes there
	await until( () => ht._pathPts && o.prediction, 4000 );
	const P = ht._pathPts, n = P.length / 3;
	let pick = - 1, tauAt = NaN;
	for ( let i = Math.floor( n * 0.3 ); i < n * 0.9 && pick < 0; i += 7 ) {

		const q = ht.toShip( ht.mapPoint( [ P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ] ) );
		await aimAt( q );
		const hit = ht.pick( ck, ...centre(), w(), h() );
		if ( hit && hit.kind === 'path' ) { pick = hit.index; tauAt = o.prediction.base.tau[ pick ]; await click( q ); }

	}

	await until( () => o.node, 3000 );
	check( 'nav: a click on the ship\'s path places the node there', pick >= 0 && o.node && Math.abs( o.node.tau - tauAt ) < Math.max( 50, Math.abs( tauAt ) * 0.1 ), `pick ${ pick }, node tau ${ o.node && o.node.tau.toFixed( 0 ) } vs ${ tauAt.toFixed ? tauAt.toFixed( 0 ) : tauAt }` );
	o.node = null;
	ht.centreShip( false, o.view, app.world );

	// ---- jump from the table: the galaxy chart's travel, then back in the system it arrived at
	await stand( 1 );
	await button( 'layer' );
	ht.gSel = dest;
	await frames( W, 3 );
	// the galaxy course: COURSE lays it to the picked system ( the app's one course, which the galaxy screen shows too ), the table
	// draws its route with a tag on the destination, NEXT JUMP applies; COURSE again ( now CLEAR ) clears it
	res.course = await button( 'course' );
	await until( () => app.courseSystem === dest && ! app.courseLoading, 15000 );
	await frames( W, 6 );
	const cLabel = ht.stats.labels.find( ( l ) => l.startsWith( 'COURSE  ' + dest ) );
	check( 'course: COURSE lays the galaxy course to the picked system and the table draws its route', ok( res.course ) && app.courseSystem === dest && app.galaxyState().course === dest && ht.stats.courseHops >= 1 && !! cLabel && ht.btn.get( 'course' ).label === 'CLEAR', `${ JSON.stringify( res.course ) } course ${ app.courseSystem }, route ${ JSON.stringify( app.courseRoute ) }, hops drawn ${ ht.stats.courseHops }, tag ${ cLabel }, button ${ ht.btn.get( 'course' ).label }` );
	check( 'course: NEXT JUMP applies while the course is laid', ht.btn.get( 'courseNext' ).on === app.galaxyState().canJump, `on ${ ht.btn.get( 'courseNext' ).on }, can jump ${ app.galaxyState().canJump }` );
	res.clear = await button( 'course' );
	await frames( W, 4 );
	check( 'course: CLEAR clears it and the route goes', ok( res.clear ) && ! app.courseSystem && ht.stats.courseHops === 0 && ! ht.stats.labels.some( ( l ) => l.startsWith( 'COURSE  ' ) ), `course ${ app.courseSystem }, hops ${ ht.stats.courseHops }` );
	res.jump = await button( 'jump' );
	const arrived = await until( () => app.world.login === dest && ! app._travel && ht.layer === 'system' && ! ht.charting, 120000 );
	check( 'galaxy: JUMP travels to the picked system and the table drills back into it', ok( res.jump ) && arrived, `${ JSON.stringify( res.jump ) } world ${ app.world.login } want ${ dest }, layer ${ ht.layer }, travelling ${ !! app._travel }` );

	// ---- far: origin-relative uploads at 40 and 1500 M
	app.setWalking( false );
	await frames( W, 5 );
	app.flight.update = () => {};
	const samples = {};
	for ( const r of [ 40, 1500 ] ) {

		app.flight.setPose( { world: [ 0, 0, r ], observer: 'static' } );
		app.ship.quaternion.set( 0, 0, 0, 1 );
		ht.views.system.yaw = ht.views.system.yawT = 0.5; ht.idle = - 1e9;
		await frames( W, 30 );
		const part = app.ship.parts.holo_table_live, o = part.__draw ? part.__draw.slot * 64 : - 1;
		const m = o >= 0 ? Array.from( app.engine.meshRenderer.drawData.slice( o, o + 16 ) ) : null;
		const dash = app.ship.parts.cockpit_dash, od = dash.__draw ? dash.__draw.slot * 64 : - 1;
		const md = od >= 0 ? Array.from( app.engine.meshRenderer.drawData.slice( od, od + 16 ) ) : null;
		samples[ r ] = { m, md };

	}

	const a = samples[ 40 ], b = samples[ 1500 ];
	const rel = ( q ) => q.m && q.md ? new Matrix4().fromArray( q.md ).invert().multiply( new Matrix4().fromArray( q.m ) ).elements : null;
	const ra = rel( a ), rb = rel( b );
	const diff = ra && rb ? Math.max( ...ra.map( ( x, i ) => Math.abs( x - rb[ i ] ) ) ) : Infinity;
	check( 'far: the hologram upload is origin-relative and the same at 40 M and 1500 M', a.m && b.m && Math.max( ...a.m.slice( 12, 15 ).concat( b.m.slice( 12, 15 ) ).map( Math.abs ) ) < 8 && diff < 1e-5, a.m ? `translation ${ b.m.slice( 12, 15 ).map( ( x ) => x.toFixed( 3 ) ).join( ',' ) }, near/far ${ diff.toExponential( 1 ) }` : 'no draw slot' );

	// ---- perf: the system layer, then the galaxy's full cloud
	await frames( W, 60 );
	const msSys = ht.ms;
	ht.setLayer( 'galaxy', app );
	await frames( W, 90 );
	const msGal = ht.ms;
	ht.setLayer( 'system', app );
	check( 'perf: the hologram costs under 0.5 ms of CPU per frame in either layer', msSys < 0.5 && msGal < 0.5, `system ${ msSys.toFixed( 3 ) } ms, galaxy ${ msGal.toFixed( 3 ) } ms` );

	// ---- opening: charting only
	const fr2 = boot( '/index.html?mode=cockpit&scale=0.5' );
	const app2 = await until( () => { const a2 = fr2.contentWindow.__app; return a2 && a2.cockpit && a2.holoTable && a2._prologue && a2.engine.frame > 10 && a2; }, 60000 );
	if ( app2 ) {

		await frames( fr2.contentWindow, 10 );
		const h2 = app2.holoTable;
		check( 'opening: the table charts ( no orbits, no planets ), the map buttons are dimmed and it answers no pointer', h2.charting && h2.stats.orbits === 0 && h2.stats.planets === 0 && h2.stats.labels.includes( 'CHARTING' ) && ! h2.btn.get( 'zoomIn' ).on && ! h2.btn.get( 'layer' ).on && h2.pick( app2.cockpit, 100, 100, 800, 600 ) === null, `charting ${ h2.charting }, orbits ${ h2.stats.orbits }, labels ${ h2.stats.labels }` );

	} else check( 'opening: the opening runs in the cockpit with the table', false, 'no opening' );

}

main().catch( ( e ) => { window.__result = { checks, error: String( e && e.stack || e ) }; } ).then( () => { if ( ! window.__result ) window.__result = { checks }; } );
