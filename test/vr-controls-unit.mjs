// Controller state and the ship's real movement / pointer paths, without a browser or headset.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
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
const actions = [], wheel = [], hits = [];
const ship = { group: new Group(), position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), update() {} };
const c = Object.assign( Object.create( Cockpit.prototype ), { active: true, walking: true, station: 'helm', ship,
	feet: new Vector3(), eye: new Vector3(), headQuat: new Quaternion(), seatQuat: new Quaternion(),
	aspect: 1.5, viewH: 800, walkPitch: 0.4, walkYaw: 0, pitch: 0.1, pitchT: 0.1, yaw: 0.4, yawT: 0.4, zoomK: 0, zoomName: null,
	_walk: { eye: 1.65, areas: [ { min: [ - 1, 0, - 1 ], max: [ 1, 2, 1 ] } ] },
	seatSpecs: {}, viewer: { hover() {} }, screens: { nav: { hover() {}, hit( u, v ) { hits.push( [ u, v ] ); return { type: 'navFit' }; }, zoomWheel: ( dy ) => wheel.push( dy ) } },
	quads: {}, holoGroups: [], pickRay( origin ) { return ( origin.x < 0 ? l : r ).over ? { name: 'nav', t: 1, u: 0.3, v: 0.4, px: 1 } : null; } } );
const target = new EventTarget();
for ( const type of [ 'keydown', 'keyup' ] ) target.addEventListener( type, ( e ) => actions.push( type + ' ' + e.code ) );
globalThis.document = { activeElement: target };
globalThis.KeyboardEvent = class extends Event { constructor( type, options ) { super( type, options ); this.code = options.code; } };
const input = { enabled: true, back: Input.prototype.back, down: () => false, consumeLook: () => ( { x: 0, y: 0 } ) };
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

c.walking = false; c._updateHead( 0 ); xr.head.quaternion.identity();
stick( l, 0.58, - 0.79 ); stick( r, 0.37, - 0.58 ); press( l, 1, true ); frame();
const f = controls.flight;
close( f.throttle, 0.75 ); close( f.roll, 0.5 ); close( f.pitch, - 0.5 ); close( f.yaw, - 0.25 ); assert.equal( f.afterburner, true );
const sc = new ShipControl( ship, input );
sc.cmd = { throttle: f.throttle, afterburner: f.afterburner };
input.down = ( key ) => key === 'ArrowDown';
sc.update( 0.1, true, f );
close( sc._tgt.x, 0.5 * RATE_LIMIT.x ); close( sc._tgt.y, - 0.25 * RATE_LIMIT.y ); close( sc._tgt.z, - 0.5 * RATE_LIMIT.z );
assert.ok( sc.engine > 0 );
c.station = 'science'; frame(); assert.equal( controls.flight, null );
c.station = 'helm'; press( l, 1, false ); stick( l, 0, 0 ); stick( r, 0, 0 );
console.log( 'PASS xr-standard flight axes, boost, concurrent keyboard steering and station gating' );

l.over = r.over = true; frame();
press( l, 0, true ); frame(); frame(); assert.equal( controls.pointer.side, 'left' ); assert.equal( hits.length, 0 );
press( l, 0, false ); frame(); assert.deepEqual( hits, [ [ 0.3, 0.4 ] ] ); assert.equal( l.pulses.length, 1 );
press( l, 0, true ); frame(); press( r, 0, true ); frame(); assert.equal( controls.pointer.side, 'right' );
press( l, 0, false ); frame(); assert.equal( hits.length, 1 );
press( r, 0, false ); frame(); assert.equal( hits.length, 2 ); assert.equal( r.pulses.length, 1 );
l.targetRaySpace.position.z += 0.001; frame(); assert.equal( controls.pointer.side, 'right' );
l.targetRaySpace.position.z += 0.03; frame(); assert.equal( controls.pointer.side, 'left' );
press( r, 0, true ); frame(); r.targetRaySpace.position.x += 0.08; frame(); press( r, 0, false ); frame(); assert.equal( hits.length, 2 );
stick( l, 0, 0.78 ); frame(); assert.equal( controls.pointer.side, 'left' ); assert.equal( wheel.length, 1 ); assert.ok( wheel[ 0 ] > 0 ); close( controls.flight.throttle, 0 );
stick( l, 0, 0 ); press( l, 0, true ); frame(); xr.sources = [ r ]; frame(); assert.equal( c.down, null ); assert.equal( hits.length, 2 );
assert.equal( controls.left.model.beam.visible, false ); assert.equal( controls.left.model.grip.visible, false );
xr.sources = [ l, r ]; press( l, 0, false ); l.over = r.over = false; frame();
assert.equal( controls.right.model.dot.visible, false );
console.log( 'PASS last-hand capture, one click per release, drag slop, haptics, scrolling and source removal' );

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

app.shipChoice.current = 'ranger'; actions.length = 0; frame();
assert.deepEqual( actions, [] ); assert.equal( controls.models.parent, null ); assert.equal( controls.flight, null );
console.log( 'PASS controller input stays with the Asterline' );
