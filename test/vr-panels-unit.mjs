// node test/vr-panels-unit.mjs
import assert from 'node:assert/strict';
import { Vector3, Quaternion } from '../src/engine/math/index.js';
import { Float32BufferAttribute } from '../src/engine/geometry/BufferAttribute.js';
import { XRPanels } from '../src/xr/XRPanels.js';

const noop = () => {};
globalThis.OffscreenCanvas = class {
	getContext() {

		const words = [];
		return new Proxy( {
			words, measureText: ( s ) => ( { width: s.length * 12 } ), fillText: ( s ) => words.push( s ),
			createLinearGradient: () => ( { addColorStop: noop } ),
		}, { get: ( o, k ) => o[ k ] ?? noop } );

	}
};

class FakeXR extends EventTarget {
	active = false;
	quality = 'medium';
	head = { position: new Vector3( 0.1, 0.04, - 0.2 ), quaternion: new Quaternion() };
	recenter() { this.recentered = true; }
	exit() { this.exited = true; this.active = false; this.dispatchEvent( new Event( 'end' ) ); }
}

const c = {
	keys: [], quads: {}, meshes: {}, tex: {}, last: {}, screens: {}, holoGroups: [], ship: { parts: {} },
	eye: new Vector3( 3, 1.6, 4 ), headQuat: new Quaternion(), feet: new Vector3(), _walk: { seat: [ 0, 0, 0 ] },
	mountHolo( prefix, screens, quads, material, hooks ) {

		const key = prefix + 'pad';
		const attr = ( n ) => new Float32BufferAttribute( new Float32Array( n * 6 ), n );
		const uv = new Float32BufferAttribute( [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ], 2 );
		this.meshes[ key ] = { geometry: { attributes: { position: attr( 3 ), normal: attr( 3 ), uv }, dispose: noop }, material: { set: noop, dispose: noop }, parent: { remove: noop } };
		this.quads[ key ] = quads[ key ]; this.screens[ key ] = screens.pad; this.tex[ key ] = { destroy: noop };
		this.keys.push( key ); this.holoGroups.push( { prefix, ...hooks } );
		return [ key ];

	},
};
const overlay = { items: [], add( item ) { this.items.push( item ); } };
const xr = new FakeXR(), actions = [];
const a = {
	mode: 'cockpit', cockpit: c, xr, labels: false, nav: { map: { active: false } }, post: { screens: overlay },
	ui: { root: { toggleAttribute: noop, removeAttribute: noop }, prompt: {}, mode: 'ship' },
	holo: { cardLinks: ( i ) => i.links || [], cardAction: ( id ) => actions.push( id ) },
	setLabels( v ) { this.labels = v; actions.push( 'setLabels' ); },
	setWalking( v ) { c.walking = v; }, _interactTarget() { return this.dot; },
	_interact() { assert.equal( c.holoGroups[ 0 ].pick(), false ); actions.push( 'interact' ); }, _holoWanted: () => true,
};
const p = new XRPanels( a, false );
assert.equal( p.active, false ); assert.equal( c.keys.length, 0 ); assert.equal( a.ui.onPanelView, undefined );
xr.active = true; xr.dispatchEvent( new Event( 'start' ) );
assert.equal( c.keys.length, 5 ); assert.equal( overlay.items.length, 5 );
const tick = () => { p.slots.prompt.screen.update( 1 / 60 ); for ( const s of Object.values( p.slots ) ) s.screen.draw(); };
const click = ( kind, id ) => {

	tick();
	const s = p.slots[ kind ].screen, b = s.buttons.find( ( x ) => x.id === id );
	assert.ok( b, id );
	const hit = s.hit( ( b.x + b.w / 2 ) / s.width, ( b.y + b.h / 2 ) / s.height );
	assert.equal( hit, id );
	const g = c.holoGroups.find( ( group ) => group.prefix + 'pad' === p.slots[ kind ].key );
	assert.ok( g.pick() ); g.act( hit );

};
assert.equal( p.toggleMenu(), true ); tick();
const menu = p.slots.menu;
const eye = c.eye.clone().add( xr.head.position );
assert.ok( Math.abs( menu.quad.center.distanceTo( eye ) - 1 ) < 0.02 );
const anchored = menu.quad.center.clone(), right = menu.quad.right.clone();
const corner = new Vector3().fromBufferAttribute( menu.mesh.geometry.attributes.position, 0 );
assert.ok( corner.distanceTo( anchored.clone().addScaledVector( right, - menu.quad.w / 2 ).addScaledVector( menu.quad.up, menu.quad.h / 2 ) ) < 1e-6 );
assert.equal( overlay.items.find( ( it ) => it.mesh === menu.mesh ).quad, menu.quad );
for ( const b of menu.screen.buttons ) {

	assert.ok( b.x >= 0 && b.x + b.w <= menu.screen.width && b.y >= 0 && b.y + b.h <= menu.screen.height );
	assert.ok( b.w / menu.screen.width * menu.quad.w > 0.05 && b.h / menu.screen.height * menu.quad.h > 0.05 );

}
c.eye.x += 0.3; xr.head.quaternion.setFromAxisAngle( new Vector3( 0, 1, 0 ), 0.7 ); tick();
assert.deepEqual( menu.quad.center, anchored ); assert.deepEqual( menu.quad.right, right );
click( 'menu', 'recenter' ); assert.ok( xr.recentered );
for ( const quality of [ 'low', 'high', 'medium' ] ) { click( 'menu', quality ); assert.equal( xr.quality, quality ); }
click( 'menu', 'labels' ); assert.equal( a.labels, true ); assert.equal( actions.pop(), 'setLabels' );
click( 'menu', 'controls' ); tick(); assert.equal( p.controls, true );
assert.ok( menu.screen.ctx.words.includes( 'Talk to MARS' ) );
click( 'menu', 'back' ); click( 'menu', 'resume' ); tick(); assert.equal( menu.shown, false );
assert.equal( p.closeMenu(), false ); assert.equal( c.holoGroups.find( ( g ) => g.prefix === 'xr_menu_' ).pick(), false );

c.walking = true;
const seat = p.promptTarget( null ); assert.deepEqual( seat, { key: 'seat', text: 'Sit down', seat: true } );
a.ui.prompt.target = seat; tick();
const prompt = p.slots.prompt;
assert.ok( prompt.shown ); assert.ok( prompt.screen.ctx.words.includes( 'A' ) && prompt.screen.ctx.words.includes( 'Sit down' ) );
const from = prompt.quad.center.clone();
c.eye.x += 0.5; tick(); assert.ok( prompt.quad.center.x > from.x && prompt.quad.center.x < from.x + 0.5 );
click( 'prompt', 'interact' ); assert.equal( c.walking, false );
c.walking = true; a.dot = { key: 'mars:body', text: 'Talk to TARS' }; a.ui.prompt.target = p.readPrompt();
click( 'prompt', 'interact' ); assert.equal( actions.pop(), 'interact' );
a.ui.prompt.target = { key: 'screen', text: 'Loading screen', loading: true }; tick();
assert.equal( prompt.screen.buttons.length, 0 ); assert.equal( c.holoGroups[ 0 ].pick(), false );
a.ui.prompt.target = null; a.orbit = { message: { text: 'Autopilot off' } }; tick();
assert.ok( p.slots.status.shown && p.slots.status.screen.ctx.words.includes( 'Autopilot off' ) );
a.orbit.message = null; tick(); assert.equal( p.slots.status.shown, false );
a.ui.resetOpen = true; a.ui.closeReset = ( confirm ) => { a.ui.resetOpen = false; actions.push( confirm ); };
click( 'status', 'cancelReset' ); assert.equal( actions.pop(), false );
a.ui.mode = 'lost'; a.ui.lostTitle = 'Past the event horizon'; a.ui.$ = { lostcount: { textContent: 'Returning in 4 s' }, lostclock: { textContent: '00:42' } };
a.ui._return = () => { a.ui.mode = 'ship'; actions.push( 'returned' ); };
click( 'status', 'return' ); assert.equal( actions.pop(), 'returned' );
a._prologue = {}; a.skipPrologue = () => { a._prologue = null; actions.push( 'skipped' ); };
click( 'status', 'skip' ); assert.equal( actions.pop(), 'skipped' );

a.holo.info = { name: 'Project', desc: 'A sailing log', links: [ { label: 'Source', href: 'https://example.test/' } ], nav: { warp: true } };
a.holo.navState = { on: null, hint: 'Pick an orbit first' }; tick();
assert.ok( p.slots.card.shown && p.slots.nav.shown );
assert.ok( p.slots.card.quad.center.clone().sub( p.slots.nav.quad.center ).dot( p.slots.card.quad.up ) > ( p.slots.card.quad.h + p.slots.nav.quad.h ) / 2 );
assert.ok( p.slots.card.screen.ctx.words.includes( 'Links open in the browser outside VR.' ) );
assert.ok( p.slots.nav.screen.ctx.words.includes( 'Pick an orbit first' ) );
click( 'nav', 'warp' ); assert.equal( actions.pop(), 'warp' );
a.holo.navState = { on: 'auto', text: 'Flying the transfer' }; tick();
assert.ok( p.slots.nav.screen.ctx.words.includes( 'Cancel autopilot' ) );
click( 'nav', 'auto' ); assert.equal( actions.pop(), 'auto' );
a.holo.info = { name: 'Restricted', classified: true, desc: 'secret', stack: [ 'secret' ] }; tick();
assert.ok( ! p.slots.nav.shown && ! p.slots.card.screen.ctx.words.includes( 'secret' ) );
a.holo.info = null; tick(); assert.equal( p.slots.card.shown, false );
p.toggleMenu(); click( 'menu', 'exit' );
assert.ok( xr.exited ); assert.equal( p.active, false ); assert.equal( c.keys.length, 0 );
assert.equal( c.holoGroups.length, 0 ); assert.equal( overlay.items.length, 0 );
xr.active = true; xr.dispatchEvent( new Event( 'start' ) ); assert.equal( c.keys.length, 5 );
xr.exit();
console.log( 'PASS panel sizes, room anchor, lazy head tracking, prompt labels, nav, cards, status, menu actions and session cleanup' );
