// The cartography table behind the pilot chair ( src/cockpit/HoloTable.js ), run by test/run.mjs ( node test/run.mjs holotable ).
// One real app in a frame, in the cockpit:
//   table     pool-table sized and rectangular, on the centre line behind the seat; its rails block feet, the walkways beside it
//             and at both ends are open; the hologram fills the rectangle
//   buttons   standing at the rail, each button under the centre dot is hit, a click presses it and it does its job: zoom,
//             FIT, CENTER, turn, reset, target, plot, warp, cancel, the layer toggle, BACK; a button that does not apply is dimmed
//             and a click on it does nothing
//   hover     the dot on a planet hovers it and floats its name; a click picks it on the table and centres the view on it
//   center    the picked planet stays at the table's centre across zoom steps and while it orbits; a drag lets go
//   galaxy    the GALAXY layer loads the whole graph and shows every system; a click picks one; JUMP travels there ( the galaxy
//             chart's travel ) and the table drills back into the system it arrives at
//   anomalies the button is dimmed while app.anomalies is missing; with it, the list's JUMP calls app.anomalies.jump
//   engage    ENGAGE seats the pilot and the orbit game's autopilot starts the transfer; CANCEL turns it off
//   far       at r = 40 and 1500 M the hologram's upload is origin-relative and identical
//   opening   during the opening the table only charts and answers no pointer
//   perf      the hologram's CPU cost per frame
import { Matrix4 } from '/src/engine/index.js';
import { HOLO_TABLE } from '/src/cockpit/layout.js';
import { HOLO_HW, HOLO_HL } from '/src/cockpit/HoloTableMaterial.js';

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
	const k0 = ht.kT;
	res.zoomIn = await button( 'zoomIn' ); const kIn = ht.kT;
	res.zoomOut = await button( 'zoomOut' ); const kOut = ht.kT;
	ht.kT = 1e-4;
	res.fit = await button( 'fit' ); const kFit = ht.kT;
	const yw = ht.yawT;
	res.rotL = await button( 'rotL' ); const yL = ht.yawT;
	res.rotR = await button( 'rotR' ); res.rotR2 = await button( 'rotR' ); const yR = ht.yawT;
	res.reset = await button( 'reset' ); const yReset = ht.yawT;
	const ok = ( r ) => r.hit && r.fired;
	check( 'buttons: ZOOM + / - zoom the map one step each', ok( res.zoomIn ) && ok( res.zoomOut ) && kIn > k0 * 1.5 && kOut < kIn / 1.5, `${ JSON.stringify( [ res.zoomIn, res.zoomOut ] ) } k ${ k0.toExponential( 2 ) } -> ${ kIn.toExponential( 2 ) } -> ${ kOut.toExponential( 2 ) }` );
	check( 'buttons: FIT frames the system again', ok( res.fit ) && kFit > 2e-4, `${ JSON.stringify( res.fit ) } k ${ kFit.toExponential( 2 ) }` );
	check( 'buttons: ROT L / R turn the map, RESET squares it', ok( res.rotL ) && ok( res.rotR ) && ok( res.reset ) && yL < yw - 0.4 && yR > yL + 0.8 && Math.abs( yReset / ( Math.PI * 2 ) - Math.round( yReset / ( Math.PI * 2 ) ) ) < 1e-9, `yaw ${ yw.toFixed( 2 ) } L ${ yL.toFixed( 2 ) } R ${ yR.toFixed( 2 ) } reset ${ yReset.toFixed( 2 ) }` );

	// nothing picked: the planet actions are dimmed and a click on one does nothing
	app.selectByName( null ); ht.sel = - 1;
	await frames( W, 3 );
	const dimT = ht.btn.get( 'target' ), dimRes = await button( 'target' );
	check( 'buttons: with no planet picked TARGET is dimmed and a click on it does nothing', dimT && ! dimT.on && dimRes.hit && ! dimRes.fired, `on ${ dimT && dimT.on }, ${ JSON.stringify( dimRes ) }` );

	// ---- hover and pick a planet: the one in the middle orbit, framed
	ht.press( 'fit', app );
	ht.k = ht.kT;
	await stand( 1 );
	await frames( W, 4 );
	const byR = ht.planets.slice().sort( ( p, q ) => p.r - q.r );
	const pe = byR[ Math.floor( byR.length / 2 ) ];
	await aimAt( ht.toShip( ht.mapPoint( pe.p ) ) );
	pointer( app, 'pointermove', ...centre(), 0, 'mouse' );
	await frames( W, 3 );
	check( 'hover: the dot on a planet hovers it and floats its name', ht.hover === pe.index && ht.stats.labels.includes( pe.name ), `hover ${ ht.hover } want ${ pe.index } ( ${ pe.name } ), labels ${ ht.stats.labels.join( ' / ' ) }` );
	await click( ht.toShip( ht.mapPoint( pe.p ) ) );
	check( 'hover: a click on the planet picks it on the table and turns CENTER on', ht.sel === pe.index && ht.lock.system && ht.btn.get( 'center' ).lit, `sel ${ ht.sel } want ${ pe.index }, lock ${ ht.lock.system }` );

	// ---- center: the planet stays at the table's centre while it orbits and across zoom steps
	await until( () => ht._cU >= 1, 3000 );
	await frames( W, 2 );
	const off = () => { const e = ht.planets.find( ( q ) => q.index === pe.index ); const m = ht.mapPoint( e.p ); return Math.hypot( m.x, m.y, m.z ); };
	let worst = 0;
	const p0 = pe.p.slice();
	const tw = app.timeWarp;
	if ( tw ) tw.set( 1000 );
	for ( let i = 0; i < 30; i ++ ) { await frames( W, 2 ); worst = Math.max( worst, off() ); }
	const moved = Math.hypot( pe.p[ 0 ] - p0[ 0 ], pe.p[ 1 ] - p0[ 1 ], pe.p[ 2 ] - p0[ 2 ] );
	if ( tw ) tw.set( 1 );
	await stand( 1 );
	for ( const id of [ 'zoomIn', 'zoomIn', 'zoomOut', 'zoomOut', 'zoomOut', 'fit' ] ) { await button( id ); for ( let i = 0; i < 4; i ++ ) { await frames( W, 3 ); worst = Math.max( worst, off() ); } }
	for ( let i = 0; i < 3; i ++ ) { wheel( app, ...centre(), - 400 ); await frames( W, 4 ); worst = Math.max( worst, off() ); }
	check( 'center: the picked planet stays at the table\'s centre while it orbits and across ZOOM, FIT and the wheel', worst < 0.005 && moved > 0, `worst ${ ( worst * 1000 ).toFixed( 2 ) } mm off centre, the planet moved ${ moved.toFixed( 2 ) } M` );
	res.center = await button( 'center' );
	await frames( W, 40 );
	const offOff = off();
	check( 'center: CENTER lets go and the map eases back onto the star', ok( res.center ) && ! ht.lock.system && Math.hypot( ...ht.sc ) < 1e-6 && offOff > 0.01, `${ JSON.stringify( res.center ) } lock ${ ht.lock.system }, centre ${ ht.sc.map( ( x ) => x.toFixed( 2 ) ) }` );
	res.center2 = await button( 'center' );
	const relock = ht.lock.system;
	// a drag with the free pointer turns the map and lets go of the lock
	W.document.exitPointerLock();
	await until( () => ! app.input.locked, 3000 );
	await aimAt( C );
	const y0 = ht.yaw, cx = centre();
	pointer( app, 'pointerdown', cx[ 0 ], cx[ 1 ], 1 );
	for ( let i = 1; i <= 6; i ++ ) { pointer( app, 'pointermove', cx[ 0 ] + i * 12, cx[ 1 ], 1 ); await wait( 10 ); }
	pointer( app, 'pointerup', cx[ 0 ] + 72, cx[ 1 ], 0 );
	check( 'center: CENTER locks again; a drag on the table turns the map and lets go', relock && Math.abs( ht.yaw - y0 ) > 0.3 && ! ht.lock.system && ! ck.down, `relock ${ relock }, yaw ${ y0.toFixed( 2 ) } -> ${ ht.yaw.toFixed( 2 ) }, lock ${ ht.lock.system }` );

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
	ht.gc = ht.gcT = [ g.P[ di * 3 ], g.P[ di * 3 + 1 ], g.P[ di * 3 + 2 ] ]; ht.gs = ht.gsT = T.w / 2 * 40;
	await frames( W, 3 );
	await stand( 1 );
	await click( ht.toShip( ht.galPoint( di ) ) );
	check( 'galaxy: a click on a system picks it and centres on it', ht.gSel === dest && ht.lock.galaxy, `picked ${ ht.gSel } want ${ dest }, lock ${ ht.lock.galaxy }` );
	const gs0 = ht.gsT;
	await button( 'zoomOut' ); await button( 'zoomOut' );
	await frames( W, 40 );
	const gOff = ht.galPoint( di ).length();
	check( 'galaxy: zooming keeps the picked system at the centre', ht.gsT < gs0 && gOff < 0.005, `scale ${ gs0.toFixed( 1 ) } -> ${ ht.gsT.toFixed( 1 ) }, ${ ( gOff * 1000 ).toFixed( 2 ) } mm off centre` );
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

	// ---- engage: the pilot sits and the autopilot flies the transfer; CANCEL turns it off
	await stand( 1 );
	ht.sel = pe.index;
	await frames( W, 3 );
	const engOn = ht.btn.get( 'engage' ).on;
	res.engage = await button( 'engage' );
	const ap = await until( () => app.orbit && app.orbit.autopilot && app.orbit.autopilot.active && app.orbit.autopilot.kind === 'transfer', 8000 );
	check( 'engage: ENGAGE seats the pilot and the autopilot flies the transfer', engOn && ok( res.engage ) && ! ck.walking && ap, `on ${ engOn }, ${ JSON.stringify( res.engage ) }, walking ${ ck.walking }, autopilot ${ app.orbit && app.orbit.autopilot && app.orbit.autopilot.kind }` );
	ht.press( 'cancel', app ) && app._holoTableAct( { type: 'cancel' } );
	await frames( W, 3 );
	check( 'engage: CANCEL turns the autopilot off', ! ( app.orbit.autopilot && app.orbit.autopilot.active ), `active ${ app.orbit.autopilot && app.orbit.autopilot.active }` );

	// ---- jump from the table: the galaxy chart's travel, then back in the system it arrived at
	await stand( 1 );
	await button( 'layer' );
	ht.gSel = dest;
	await frames( W, 3 );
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
		ht.yaw = ht.yawT = 0.5; ht.idle = - 1e9;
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
