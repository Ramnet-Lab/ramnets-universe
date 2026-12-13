// Controller state and the ship's real movement / pointer paths, without a browser or headset.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from '../src/engine/index.js';
import { besideHelm, Cockpit } from '../src/cockpit/Cockpit.js';
import { HoloTable } from '../src/cockpit/HoloTable.js';
import { CabinRay } from '../src/cockpit/CabinRay.js';
import { buildInteriorGeometry, SEAT } from '../src/ship/ShipGeometry.js';
import { DOORS, ShipDoors } from '../src/ship/ShipDoors.js';
import { RangerCockpit } from '../src/ranger/RangerCockpit.js';
import { CABIN_WALK, COCKPIT_EYE } from '../src/ranger/RangerGeometry.js';
import { Input } from '../src/core/Input.js';
import { RATE_LIMIT, ShipControl } from '../src/ship/ShipControl.js';
import { XRControls } from '../src/xr/XRControls.js';

const up = new Vector3( 0, 1, 0 );
const close = ( a, b ) => assert.ok( Math.abs( a - b ) < 1e-8, `${ a } != ${ b }` );
function source( side ) {

	const x = side === 'left' ? - 0.2 : 0.2;
	const pose = () => ( { position: new Vector3( x, 0, 0 ), quaternion: new Quaternion() } );
	return { handedness: side, targetRaySpace: pose(), gripSpace: pose(), pulses: [],
		gamepad: { mapping: 'xr-standard', axes: [ 1, 1, 0, 0 ], buttons: Array.from( { length: 6 }, () => ( { pressed: false } ) ) } };

}

const l = source( 'left' ), r = source( 'right' );
for ( const s of [ l, r ] ) s.gamepad.hapticActuators = [ { pulse: ( ...args ) => s.pulses.push( args ) } ];
const stick = ( s, x, y ) => { s.gamepad.axes[ 2 ] = x; s.gamepad.axes[ 3 ] = y; };
const press = ( s, i, held ) => { s.gamepad.buttons[ i ].pressed = held; };
const actions = [], wheel = [], hits = [], zoomed = [];
const ship = { group: new Group(), position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), update() {} };
const c = Object.assign( Object.create( Cockpit.prototype ), { active: true, walking: true, station: 'helm', ship,
	feet: new Vector3(), eye: new Vector3(), headQuat: new Quaternion(), seatQuat: new Quaternion(),
	aspect: 1.5, viewH: 800, walkPitch: 0.4, walkYaw: 0, pitch: 0.1, pitchT: 0.1, yaw: 0.4, yawT: 0.4, zoomK: 0, zoomName: null,
	_walk: { eye: 1.65, areas: [ { min: [ - 1, 0, - 1 ], max: [ 1, 2, 1 ] } ] },
	seatSpecs: {}, viewer: { hover() {} }, screens: { nav: { hover() {}, hit( u, v, opts ) { hits.push( [ u, v ] ); zoomed.push( opts.zoomed ); return { type: 'navFit', zoom: true }; }, zoomWheel: ( dy ) => wheel.push( dy ) }, flight: { hover() {}, wheel() {} } },
	quads: {}, holoGroups: [], pickRay( origin ) {
		const over = ( origin.x < 0 ? l : r ).over;
		return over ? { name: 'nav', t: 1, u: 0.3, v: 0.4, px: 1, ...over } : null;
	} } );
const target = new EventTarget();
for ( const type of [ 'keydown', 'keyup' ] ) target.addEventListener( type, ( e ) => actions.push( type + ' ' + e.code ) );
globalThis.document = { activeElement: target };
globalThis.KeyboardEvent = class extends Event { constructor( type, options ) { super( type, options ); this.code = options.code; } };
const input = { dom: target, enabled: true, back: Input.prototype.back, down: () => false, consumeLook: () => ( { x: 0, y: 0 } ) };
const xr = Object.assign( new EventTarget(), { active: true, frame: { getPose( space, ref ) { assert.equal( ref, xr.refSpace ); return space; } }, refSpace: {},
	head: { position: new Vector3(), quaternion: new Quaternion() }, sources: [ l, r ], inputSources() { return this.sources; },
	poseToWorld( pose, o, dir, q ) { o.copy( pose.position ); dir.set( 0, 0, - 1 ).applyQuaternion( pose.quaternion ); q?.copy( pose.quaternion ); return true; },
	recenter() { actions.push( 'recenter' ); } } );
let menu = false;
const app = { xr, input, mode: 'cockpit', shipChoice: { current: 'asterline' }, cockpit: c, nav: { map: { active: false } },
	_interact: ( sit ) => actions.push( sit ? 'interact or sit' : 'interact' ), marsTalkKey: ( key, down ) => actions.push( key + ' ' + down ),
	_cockpitResult: ( hit ) => { if ( hit.action ) actions.push( hit.action.type ); },
	xrPanels: { toggleMenu() { menu = ! menu; }, closeMenu() { if ( ! menu ) return false; menu = false; return true; } } };
const controls = new XRControls( app ), frame = () => controls.update( 1 / 72 );

stick( l, 0.12, - 0.14 ); stick( r, 0.1, 0 ); frame();
close( controls.forward, 0 ); close( controls.strafe, 0 ); close( c.walkYaw, 0 );
assert.equal( controls.flight, null );
assert.equal( controls.models.children.length, 6 );
close( c.headQuat.angleTo( new Quaternion() ), 0 );
close( c.eye.y, 1.65 );
assert.equal( controls.right.model.grip.position.x, r.gripSpace.position.x );
stick( l, 0, - 0.58 ); frame(); close( controls.forward, 0.5 );
xr.head.quaternion.setFromAxisAngle( up, Math.PI / 2 ); frame(); close( controls.forward, 0 ); close( controls.strafe, - 0.5 );
c.walkStep( 0.1, controls.forward, controls.strafe, controls.run, 200, 150 );
close( c.feet.x, - 0.07 ); close( c.feet.z, 0 ); close( c.walkYaw, 0 ); close( c.walkPitch, 0.4 );
for ( let i = 0; i < 30; i ++ ) c.walkStep( 0.1, controls.forward, controls.strafe, true, 0, 0 );
assert.ok( c.feet.x >= - 1 && c.feet.x < - 0.9 );
press( l, 3, true ); frame(); frame(); assert.equal( controls.run, true );
press( l, 3, false ); frame(); press( l, 3, true ); frame(); assert.equal( controls.run, false );
press( l, 3, false ); stick( l, 0, 0 );
stick( r, 0.85, 0 ); frame(); frame(); close( c.walkYaw, - Math.PI / 6 );
stick( r, - 1, 0 ); frame(); close( c.walkYaw, - Math.PI / 6 );
stick( r, 0, 0.9 ); frame(); stick( r, - 1, 0 ); frame(); close( c.walkYaw, - Math.PI / 6 );
stick( r, 0.08, 0 ); frame(); stick( r, - 1, 0 ); frame(); close( c.walkYaw, 0 );
console.log( 'PASS head-relative analog walking, floor collisions, level rig, run edges and 30-degree snap re-arm' );

c.walking = false; c._updateHead( 0 ); xr.head.quaternion.identity(); l.over = r.over = true;
stick( l, 0.58, - 0.79 ); stick( r, 0.37, - 0.58 ); press( l, 1, true ); frame();
const f = controls.flight;
close( f.throttle, 0.75 ); close( f.roll, 0.5 ); close( f.pitch, - 0.5 ); close( f.yaw, - 0.25 ); assert.equal( f.afterburner, true );
const sc = new ShipControl( ship, input );
sc.cmd = { throttle: f.throttle, afterburner: f.afterburner };
input.down = ( key ) => key === 'ArrowDown';
sc.update( 0.1, true, f );
close( sc._tgt.x, 0.5 * RATE_LIMIT.x ); close( sc._tgt.y, - 0.25 * RATE_LIMIT.y ); close( sc._tgt.z, - 0.5 * RATE_LIMIT.z );
assert.ok( sc.engine > 0 );
assert.equal( wheel.length, 0 );
c.station = 'science'; frame(); assert.equal( controls.flight, null ); wheel.length = 0;
c.station = 'helm'; press( l, 1, false ); stick( l, 0, 0 ); stick( r, 0, 0 );
console.log( 'PASS xr-standard flight axes, boost, concurrent keyboard steering and station gating' );

l.over = r.over = true; frame();
press( l, 0, true ); frame(); frame(); assert.equal( controls.pointer.side, 'left' ); assert.equal( hits.length, 0 );
assert.equal( c.pointerDown( 200, 150, 800, 600 ).consumed, false ); assert.ok( c.down.ray );
press( r, 4, true ); frame(); press( r, 4, false ); frame();
assert.ok( ! actions.includes( 'interact or sit' ) ); assert.equal( controls.capture, c );
l.targetRaySpace.quaternion.setFromAxisAngle( up, 2 * Math.PI / 180 );
press( l, 0, false ); frame(); assert.deepEqual( hits, [ [ 0.3, 0.4 ] ] ); assert.equal( l.pulses.length, 1 );
assert.equal( zoomed.at( - 1 ), true ); assert.equal( c.zoomName, null );
press( l, 0, true ); frame(); press( r, 0, true ); frame(); assert.equal( controls.pointer.side, 'left' );
press( l, 0, false ); frame(); assert.equal( hits.length, 2 );
press( r, 0, false ); frame(); assert.equal( hits.length, 2 ); assert.equal( r.pulses.length, 0 );
r.targetRaySpace.position.z += 0.001; frame(); assert.equal( controls.pointer.side, 'left' );
r.targetRaySpace.position.z += 0.03; frame(); assert.equal( controls.pointer.side, 'right' );
press( r, 0, true ); frame(); r.targetRaySpace.position.x += 0.08; frame(); press( r, 0, false ); frame(); assert.equal( hits.length, 2 );
c.station = 'science'; stick( l, 0, 0.78 ); frame(); assert.equal( controls.pointer.side, 'left' ); assert.equal( wheel.length, 1 ); assert.ok( wheel[ 0 ] > 0 );
r.targetRaySpace.position.z += 0.04; press( r, 0, true ); frame(); assert.equal( controls.pointer.side, 'left' ); assert.equal( c.down, null );
press( r, 0, false ); frame();
stick( l, 0, 0 ); press( l, 0, true ); frame(); xr.sources = [ r ]; frame(); assert.equal( c.down, null ); assert.equal( hits.length, 2 );
assert.equal( controls.left.model.beam.visible, false ); assert.equal( controls.left.model.grip.visible, false );
xr.sources = [ l, r ]; press( l, 4, true ); frame(); press( l, 0, false ); press( l, 4, false ); frame();
assert.equal( hits.length, 2 ); assert.ok( ! actions.some( ( action ) => action.startsWith( 'X ' ) ) );
l.over = r.over = false; frame();
assert.equal( controls.right.model.dot.visible, false );
console.log( 'PASS last-hand capture, one click per release, drag slop, haptics, scrolling and source removal' );

c.walking = true; c.walkYaw = 0; l.over = true;
stick( l, 0, - 1 ); r.over = { t: 4.8 }; stick( r, 0.9, 0.8 ); frame();
close( controls.forward, 1 ); close( c.walkYaw, 0 ); assert.equal( controls.pointer.side, 'right' ); assert.equal( wheel.length, 2 );
for ( const over of [ { t: 5.2 }, { body: true }, { scrim: true }, { name: 'flight' } ] ) {

	r.over = over; stick( r, 0, 0 ); frame(); const yaw = c.walkYaw;
	stick( r, 1, 0 ); frame(); close( c.walkYaw, yaw - Math.PI / 6 ); close( controls.forward, 1 );

}
r.over = true; stick( r, 0, 0 ); stick( l, 0, 0 ); frame();
for ( const gate of [ 'disabled', 'map' ] ) {

	press( r, 0, true ); frame(); assert.equal( controls.capture, c );
	if ( gate === 'disabled' ) input.enabled = false; else app.nav.map.active = true;
	frame(); press( r, 0, false ); frame(); press( r, 0, true ); stick( r, 0, - 1 ); frame();
	c.eye.x += 0.1; controls.afterMove(); assert.equal( c.hoverName, null ); assert.equal( c.down, null );
	input.enabled = true; app.nav.map.active = false; stick( r, 0, 0 ); frame(); press( r, 0, false ); frame();
	assert.equal( hits.length, 2 ); assert.equal( wheel.length, 2 );

}
console.log( 'PASS walking over screens, scroll reach, snap on inert hits, paused input and full-screen map' );

actions.length = 0;
for ( const [ s, i ] of [ [ r, 4 ], [ l, 4 ], [ r, 3 ] ] ) { press( s, i, true ); frame(); frame(); press( s, i, false ); frame(); }
assert.deepEqual( actions, [ 'interact or sit', 'X true', 'X false', 'recenter' ] );
press( l, 5, true ); frame(); frame(); assert.equal( menu, true ); press( l, 5, false ); frame();
const beforeBack = actions.length;
press( r, 5, true ); frame(); assert.equal( menu, false ); assert.equal( actions.length, beforeBack ); press( r, 5, false ); frame();
press( r, 5, true ); frame(); frame(); assert.deepEqual( actions.slice( - 2 ), [ 'keydown Escape', 'keyup Escape' ] );
press( l, 4, true ); frame(); xr.dispatchEvent( new Event( 'end' ) );
assert.equal( actions.at( - 1 ), 'X false' ); assert.equal( controls.models.parent, null ); assert.equal( c.xrRig, null );
console.log( 'PASS interact, Back through Escape, menu priority, MARS press/release, recenter and session cleanup' );

app.shipChoice.current = 'ranger'; actions.length = 0;
const ranger = app.cockpit = Object.assign( Object.create( RangerCockpit.prototype ), { active: true, walking: false, station: 'helm',
	ship: { cockpitEye: COCKPIT_EYE, group: new Group() }, _walk: CABIN_WALK, eye: new Vector3(), feet: new Vector3(), headQuat: new Quaternion(), seatQuat: new Quaternion(),
	aspect: 1.6, yaw: 0, yawT: 0, pitch: 0, pitchT: 0, _tarsBlocks: () => false } );
press( l, 5, true ); press( r, 4, true ); press( r, 3, true ); frame();
assert.deepEqual( actions, [] ); assert.equal( controls.models.parent, null );
for ( const s of [ l, r ] ) for ( let i = 0; i < 6; i ++ ) press( s, i, false );
frame(); assert.deepEqual( actions, [] ); close( ranger.headQuat.angleTo( new Quaternion() ), 0 );
stick( l, 0.58, - 1 ); stick( r, - 1, 0.58 ); press( l, 1, true ); frame();
for ( const [ axis, value ] of Object.entries( { throttle: 1, roll: 0.5, pitch: 0.5, yaw: 1 } ) ) close( controls.flight[ axis ], value );
assert.equal( controls.flight.afterburner, true );
for ( const [ s, i ] of [ [ l, 5 ], [ r, 4 ], [ r, 5 ], [ l, 4 ], [ r, 3 ] ] ) { press( s, i, true ); frame(); press( s, i, false ); frame(); }
assert.deepEqual( actions, [ 'interact or sit', 'keydown Escape', 'keyup Escape', 'X true', 'X false', 'recenter' ] ); assert.equal( menu, false );
ranger.setWalking( true ); assert.ok( besideHelm( ranger ) ); const feet = ranger.feet.clone();
stick( l, 0, - 1 ); stick( r, 0, 0 ); frame(); ranger.walkStep( 0.1, controls.forward, controls.strafe, false, 0, 0 );
assert.ok( feet.distanceTo( ranger.feet ) > 0.05 ); stick( r, - 1, 0 ); frame(); close( ranger.walkYaw, Math.PI / 6 );
ranger._updateHead( 0 ); controls.afterMove(); close( ranger.headQuat.angleTo( new Quaternion().setFromAxisAngle( up, ranger.walkYaw ) ), 0 );
console.log( 'PASS Ranger flight, walking, snap, helm seat, actions, quiet held inputs on entry and Asterline-only menu and lasers' );

const origin = new Vector3(), forward = new Vector3( 0, 0, - 1 );
const turn = ( degrees ) => forward.clone().applyAxisAngle( up, degrees * Math.PI / 180 );
let pans = 0;
const chart = Object.assign( Object.create( HoloTable.prototype ), { grab() { pans ++; }, press: ( id ) => id } );
for ( const [ viewH, t ] of [ [ 480, 0.6 ], [ 2160, 3 ] ] ) {

	const ck = { headQuat: new Quaternion(), viewH, th: 1 }, hit = { kind: 'button', id: 'rotR', t };
	chart.pointerDownRay( ck, origin, forward, hit );
	chart.pointerMoveRay( ck, origin, up, null, false ); // one invalid projection needn't spoil a click
	assert.deepEqual( chart.pointerUpRay( ck, origin, turn( 2 ), hit, {} ), { consumed: true, action: 'rotR', clicked: true } );
	hit.kind = 'table'; chart.pointerDownRay( ck, origin, forward, hit );
	const start = pans; chart.pointerMoveRay( ck, origin, turn( 2 ), hit, false ); assert.equal( pans, start );
	chart.pointerMoveRay( ck, origin, turn( 3 ), hit, false ); assert.equal( pans, start + 1 );
	assert.equal( chart.pointerUpRay( ck, origin, forward, hit, {} ).clicked, false );

}
console.log( 'PASS chart click and drag use the same angular threshold at different resolutions and distances' );

const geo = buildInteriorGeometry(), doors = new ShipDoors( SEAT );
const cabin = new CabinRay( { doors, parts: { cockpit_wall: { geometry: geo.wall }, cabin_wall: { geometry: geo.cabin.wall },
	cockpit_frame: { geometry: geo.frame }, cabin_frame: { geometry: geo.cabin.frame }, cabin_doors: { geometry: geo.doors } } } );
const aft = new Vector3( 0, 0, 1 ), bridge = DOORS[ 0 ], atDoor = new Vector3( bridge.x, 0.4, bridge.z - 0.8 ).sub( SEAT );
const range = ( offset ) => cabin.distance( atDoor.clone().addScaledVector( new Vector3( 1, 0, 0 ), offset ), aft );
assert.ok( range( 0.01 ) < 0.8 && range( 1.5 ) < 0.8 );
doors.open[ 0 ] = 0.4; assert.ok( range( 0.01 ) > 4 && range( 0.8 ) < 0.8 );
doors.open[ 0 ] = 1; assert.ok( range( 0.8 ) > 4 && range( 1.5 ) < 0.8 );
assert.ok( cabin.distance( new Vector3( bridge.x, 1.38, bridge.z - 0.8 ).sub( SEAT ), aft ) < 0.8 );
console.log( 'PASS authored bridge wall and closed, partly open and open door leaves clip the ray' );

// Entry and Back must agree on which fields keep the keyboard, even if another button gets focus mid-session.
for ( const [ tagName, type, editable, keepsFocus ] of [
	[ 'BUTTON', 'button', false, false ], [ 'INPUT', 'range', false, false ], [ 'SELECT', '', false, false ],
	[ 'INPUT', 'text', false, true ], [ 'TEXTAREA', '', false, true ], [ 'DIV', '', true, true ],
] ) {

	const field = Object.assign( new EventTarget(), { tagName, type, isContentEditable: editable, blur() { document.activeElement = null; } } );
	const received = [];
	for ( const kind of [ 'keydown', 'keyup' ] ) field.addEventListener( kind, e => received.push( e.type + ' ' + e.code ) );
	document.activeElement = field;
	Input.prototype.focusScene.call( input );
	assert.equal( document.activeElement, keepsFocus ? field : null, tagName + ' ' + type );
	document.activeElement = field; actions.length = 0;
	input.back();
	const escape = [ 'keydown Escape', 'keyup Escape' ];
	assert.deepEqual( received, keepsFocus ? escape : [] );
	assert.deepEqual( actions, keepsFocus ? [] : escape );

}
console.log( 'PASS VR entry releases buttons and ranges, and Back goes to the canvas or the focused text editor' );
