// The cartography table behind the pilot chair ( src/cockpit/HoloTable.js ), run by test/run.mjs ( node test/run.mjs holotable ).
// One real app in a frame, in the cockpit:
//   table     the pedestal stands on the centre line behind the seat, its feet are blocked, the hologram's meshes are in the cabin
//   orbits    the hologram shows one orbit per planet of the system, tilted out of the plane where the system's are
//   hover     standing at the table, the pointer over a planet's dot hovers it and floats its name; off the table nothing
//   select    a click on a planet's dot selects it: the app's selection, the card, NAV and WORLDS end as selectByName leaves them
//   zoom      the wheel over the table zooms the map within its limits, away from it the wheel does not touch it; FIT frames
//             the predicted path and the target, a drag with the free pointer turns the map
//   far       at r = 40 and 1500 M the hologram's upload is origin-relative and identical, every point stays on the table
//   opening   during the opening the table only charts ( no orbits, no planets ) and answers no pointer
//   perf      the hologram's CPU cost per frame
import { Matrix4 } from '/src/engine/index.js';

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

function pointer( app, type, x, y, buttons = 0, pointerType = 'touch' ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.PointerEvent( type, { clientX: x, clientY: y, button: 0, buttons, pointerType, pointerId: 1, isPrimary: true, bubbles: true } ) );

}

function wheel( app, x, y, dy ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.WheelEvent( 'wheel', { clientX: x, clientY: y, deltaY: dy, bubbles: true, cancelable: true } ) );

}

// css px of a ship-space point for the current head pose, or null behind the eye
function project( app, p ) {

	const W = app.engine.canvas.ownerDocument.defaultView, ck = app.cockpit;
	const q = p.clone().sub( ck.eye ).applyQuaternion( ck.headQuat.clone().invert() );
	if ( q.z > - 1e-3 ) return null;
	const w = W.innerWidth, h = W.innerHeight;
	return [ ( q.x / - q.z / ( ck.th * w / h ) + 1 ) / 2 * w, ( 1 - q.y / - q.z / ck.th ) / 2 * h ];

}

// stand at the table's aft side and look at a point ( ship space )
function standAndLook( app, at, feetZ = 1.25 ) {

	const ck = app.cockpit, ht = app.holoTable;
	const C = ht.toShip( at.clone ? at.clone().set( 0, 0, 0 ) : at );
	ck.feet.set( C.x, ck._walk.floor, C.z + feetZ );
	const eye = ck.feet.clone(); eye.y += ck._walk.eye;
	const d = at.clone().sub( eye );
	ck.walkYaw = Math.atan2( - d.x, - d.z );
	ck.walkPitch = Math.asin( d.y / d.length() );

}

const planetShip = ( ht, e ) => ht.toShip( ht.mapPoint( e.p ) );

async function main() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.holoTable && a.engine.frame > 30 && a; } );
	if ( ! app ) { check( 'boot', false, 'the app did not start in the cockpit' ); return; }
	const W = fr.contentWindow, ck = app.cockpit, ht = app.holoTable, w = () => W.innerWidth, h = () => W.innerHeight;
	await frames( W, 20 );

	// ---- table
	const C = ht.toShip( new ck.eye.constructor( 0, 0, 0 ) );
	const parts = [ 'static', 'path', 'live' ].map( ( k ) => app.ship.parts[ 'holo_table_' + k ] );
	check( 'table: three hologram meshes in the cabin, visible in the cockpit', parts.every( ( m ) => m && m.visible && m.userData.interior ), parts.map( ( m ) => m && m.visible ).join( ',' ) );
	check( 'table: on the centre line behind the seat, under the standing eye', Math.abs( C.x ) < 0.01 && C.z > 1.5 && C.z < 3.5 && C.y < 0, `centre ${ C.x.toFixed( 2 ) }, ${ C.y.toFixed( 2 ) }, ${ C.z.toFixed( 2 ) }` );
	app.setWalking( true );
	await frames( W, 3 );
	check( 'table: blocks feet at its axis, the floor beside it is open', ck.walking && ck._floorAt( C.x, C.z ) === null && ck._floorAt( C.x + 1.2, C.z ) !== null && ck._floorAt( C.x - 1.2, C.z ) !== null, `walking ${ ck.walking }` );

	// ---- orbits
	const planets = app.world.bodies.filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && ! b.prologue );
	check( 'orbits: one orbit ring per planet of the system', ht.stats.orbits === planets.length && planets.length > 0, `${ ht.stats.orbits } orbits, ${ planets.length } planets` );
	const tilted = planets.filter( ( b ) => Math.abs( b.params.orbitTilt ) > 0.01 ).length;
	const ys = ht.planets.map( ( e ) => Math.abs( ht.mapPoint( e.p ).y ) );
	check( 'orbits: tilted orbits leave the map plane ( true 3D )', ! tilted || Math.max( ...ys ) > 0.002, `${ tilted } tilted, max height ${ ( Math.max( ...ys ) * 1000 ).toFixed( 1 ) } mm` );

	// ---- hover: freeze the map, stand at the table, point at a planet near the middle of the view
	ht.idle = - 1e9;
	ht.yaw = 0.3; ht.fit( null, app.world ); ht.k = ht.kT;
	standAndLook( app, C.clone().add( new C.constructor( 0, 0.02, 0 ) ) );
	await frames( W, 4 );
	const order = ht.planets.map( ( e ) => ( { e, xy: project( app, planetShip( ht, e ) ) } ) ).filter( ( o ) => o.xy );
	// the planet farthest from every other dot on screen, so the pick is unambiguous
	let pick = null, sep = 0;
	for ( const o of order ) {

		const dmin = Math.min( ...order.filter( ( q ) => q !== o ).map( ( q ) => Math.hypot( q.xy[ 0 ] - o.xy[ 0 ], q.xy[ 1 ] - o.xy[ 1 ] ) ), 1e9 );
		if ( dmin > sep && o.xy[ 0 ] > 40 && o.xy[ 0 ] < w() - 40 && o.xy[ 1 ] > 40 && o.xy[ 1 ] < h() - 40 ) { sep = dmin; pick = o; }

	}

	if ( ! pick ) { check( 'hover: a planet dot in view from the table', false, `${ order.length } dots projected` ); window.__result = { checks }; return; }
	// walking under pointer lock the centre dot points: turn the head onto the dot ( without the lock, the cursor goes there too )
	const centre = () => [ w() / 2, h() / 2 ];
	const aimAt = async ( p ) => { const ey = ck.feet.clone(); ey.y += ck._walk.eye; const d = p.clone().sub( ey ); ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() ); await frames( W, 2 ); };
	await aimAt( planetShip( ht, pick.e ) );
	pointer( app, 'pointermove', ...centre(), 0, 'mouse' );
	await frames( W, 3 );
	check( 'hover: the dot on a planet hovers it and floats its name', ht.hover === pick.e.index && ht.stats.labels.includes( pick.e.name ), `hover ${ ht.hover } want ${ pick.e.index } ( ${ pick.e.name } ), labels ${ ht.stats.labels.join( ' / ' ) }, locked ${ app.input.locked }` );

	// ---- select: a click ( tap ) on the dot, against selectByName
	app.selectByName( null );
	await aimAt( planetShip( ht, pick.e ) );
	pointer( app, 'pointerdown', ...centre(), 1 );
	await wait( 30 );
	await aimAt( planetShip( ht, pick.e ) );
	pointer( app, 'pointerup', ...centre(), 0 );
	const state = () => ( { selected: app.selected, card: app._cardName || null, nav: ck.screens.nav.selected, worlds: ck.screens.worlds.sel || null } );
	// the screens follow the selection on their own update ticks: give them time under a loaded test machine
	await until( () => state().nav === pick.e.name && state().worlds === pick.e.name, 5000 );
	const byClick = state();
	app.selectByName( null );
	await frames( W, 6 );
	app.selectByName( pick.e.name );
	await until( () => state().nav === pick.e.name && state().worlds === pick.e.name, 5000 );
	const byName = state();
	check( 'select: a click on the dot selects the planet as selectByName does ( selection, card, NAV, WORLDS )', byClick.selected === pick.e.index && JSON.stringify( byClick ) === JSON.stringify( byName ), `click ${ JSON.stringify( byClick ) } name ${ JSON.stringify( byName ) }` );
	check( 'select: the selected planet keeps its name label', ht.stats.labels.includes( pick.e.name ), ht.stats.labels.join( ' / ' ) );

	// off the table nothing is hovered ( the dot on the crown )
	await aimAt( C.clone().add( new C.constructor( 0, 3, - 1 ) ) );
	pointer( app, 'pointermove', ...centre(), 0, 'mouse' );
	await frames( W, 3 );
	check( 'hover: off the table nothing is hovered', ht.hover === - 1, `hover ${ ht.hover }` );

	// ---- zoom
	await aimAt( C );
	const k0 = ht.kT;
	wheel( app, ...centre(), - 300 );
	const zin = ht.kT > k0;
	for ( let i = 0; i < 200; i ++ ) wheel( app, ...centre(), - 500 );
	const kMax = ht.kT;
	for ( let i = 0; i < 400; i ++ ) wheel( app, ...centre(), 500 );
	const kMin = ht.kT;
	await aimAt( C.clone().add( new C.constructor( 0, 3, - 1 ) ) );
	wheel( app, ...centre(), - 500 );
	check( 'zoom: the wheel over the table zooms the map, clamped to its limits', zin && Math.abs( kMax - 0.5 ) < 1e-9 && Math.abs( kMin - 1 / 8000 ) < 1e-12, `k ${ k0.toExponential( 2 ) } -> max ${ kMax } min ${ kMin.toExponential( 3 ) }` );
	check( 'zoom: the wheel off the table leaves the map alone', ht.kT === kMin, `${ ht.kT }` );
	// FIT: frames the predicted path and the target
	const v = app.orbit.view;
	ht.fit( v, app.world );
	let far = 0;
	if ( v.path ) for ( let i = 0; i < v.path.length; i += 3 ) { const r = Math.hypot( v.path[ i ], v.path[ i + 1 ], v.path[ i + 2 ] ); if ( r < 1e5 ) far = Math.max( far, r ); }
	if ( v.target ) far = Math.max( far, Math.hypot( ...v.target.pos ) );
	far = Math.max( far, ht.shipR );
	const fFar = ht.kT * far * 0.5 / ( 1 + ht.kT * far );
	check( 'zoom: FIT puts the farthest point of the path, the target and the ship inside the table, not crowded at its rim', fFar > 0.3 && fFar < 0.4, `farthest ${ far.toFixed( 1 ) } M at ${ ( fFar * 100 ).toFixed( 1 ) } cm of 50` );
	// a drag with the free pointer ( a finger, or the mouse once Esc frees it ) turns the map
	W.document.exitPointerLock();
	await until( () => ! app.input.locked, 3000 );
	await aimAt( C );
	const y0 = ht.yaw, cx = centre();
	pointer( app, 'pointerdown', cx[ 0 ], cx[ 1 ], 1 );
	for ( let i = 1; i <= 6; i ++ ) { pointer( app, 'pointermove', cx[ 0 ] + i * 12, cx[ 1 ], 1 ); await wait( 10 ); }
	pointer( app, 'pointerup', cx[ 0 ] + 72, cx[ 1 ], 0 );
	check( 'zoom: a drag on the table turns the map, the head stays put', Math.abs( ht.yaw - y0 ) > 0.3 && ! ck.down, `yaw ${ y0.toFixed( 2 ) } -> ${ ht.yaw.toFixed( 2 ) }, locked ${ app.input.locked }` );
	// Q / E near the table turn it too
	const y1 = ht.yaw;
	ht.turn( 1, 0.5 );
	check( 'zoom: Q / E turn the map', Math.abs( ht.yaw - y1 - 0.7 ) < 1e-9, `${ ( ht.yaw - y1 ).toFixed( 3 ) }` );

	// ---- far: origin-relative uploads at 40 and 1500 M
	app.setWalking( false );
	app.flight.update = () => {};
	const samples = {};
	for ( const r of [ 40, 1500 ] ) {

		app.flight.setPose( { world: [ 0, 0, r ], observer: 'static' } );
		app.ship.quaternion.set( 0, 0, 0, 1 );
		ht.yaw = 0.5; ht.idle = - 1e9;
		await frames( W, 30 );
		const part = app.ship.parts.holo_table_live, o = part.__draw ? part.__draw.slot * 64 : - 1;
		const m = o >= 0 ? Array.from( app.engine.meshRenderer.drawData.slice( o, o + 16 ) ) : null;
		const dash = app.ship.parts.cockpit_dash, od = dash.__draw ? dash.__draw.slot * 64 : - 1;
		const md = od >= 0 ? Array.from( app.engine.meshRenderer.drawData.slice( od, od + 16 ) ) : null;
		const pts = ht.planets.map( ( e ) => ht.mapPoint( e.p ) ).concat( [ ht.mapPoint( [ app.ship.position.x, app.ship.position.y, app.ship.position.z ] ) ] );
		samples[ r ] = { m, md, onTable: pts.every( ( p ) => Number.isFinite( p.x + p.y + p.z ) && Math.hypot( p.x, p.z ) <= 0.5 + 1e-6 ), shipR: ht.shipR };

	}

	const a = samples[ 40 ], b = samples[ 1500 ];
	// the head sways a little between the two samples, so compare the hologram's upload in the console's frame: inv( dash ) * holo
	const rel = ( q ) => q.m && q.md ? new Matrix4().fromArray( q.md ).invert().multiply( new Matrix4().fromArray( q.m ) ).elements : null;
	const ra = rel( a ), rb = rel( b );
	const diff = ra && rb ? Math.max( ...ra.map( ( x, i ) => Math.abs( x - rb[ i ] ) ) ) : Infinity;
	check( 'far: the hologram upload is origin-relative and the same at 40 M and 1500 M', a.m && b.m && Math.max( ...a.m.slice( 12, 15 ).concat( b.m.slice( 12, 15 ) ).map( Math.abs ) ) < 5 && diff < 1e-5, a.m ? `translation ${ b.m.slice( 12, 15 ).map( ( x ) => x.toFixed( 3 ) ).join( ',' ) }, in the console's frame near/far ${ diff.toExponential( 1 ) }, table centre ${ ra ? ra.slice( 12, 15 ).map( ( x ) => x.toFixed( 3 ) ).join( ',' ) : '' }` : 'no draw slot' );
	check( 'far: every planet and the ship stay on the table at 1500 M', b.onTable && b.shipR > 1400, `ship r ${ b.shipR.toFixed( 0 ) }` );

	// ---- perf
	await frames( W, 60 );
	check( 'perf: the hologram costs under 0.5 ms of CPU per frame', ht.ms < 0.5, `${ ht.ms.toFixed( 3 ) } ms` );

	// ---- opening: charting only
	const fr2 = boot( '/index.html?mode=cockpit&scale=0.5' );
	const app2 = await until( () => { const a2 = fr2.contentWindow.__app; return a2 && a2.cockpit && a2.holoTable && a2._prologue && a2.engine.frame > 10 && a2; }, 60000 );
	if ( app2 ) {

		await frames( fr2.contentWindow, 10 );
		const h2 = app2.holoTable;
		check( 'opening: the table charts ( no orbits, no planets ) and answers no pointer', h2.charting && h2.stats.orbits === 0 && h2.stats.planets === 0 && h2.stats.labels.includes( 'CHARTING' ) && h2.pick( app2.cockpit, 100, 100, 800, 600 ) === null, `charting ${ h2.charting }, orbits ${ h2.stats.orbits }, labels ${ h2.stats.labels }` );

	} else check( 'opening: the opening runs in the cockpit with the table', false, 'no opening' );

}

main().catch( ( e ) => { window.__result = { checks, error: String( e && e.stack || e ) }; } ).then( () => { if ( ! window.__result ) window.__result = { checks }; } );
