// node test/vr-panels-unit.mjs
import assert from 'node:assert/strict';
import { Euler, Vector3, Quaternion } from '../src/engine/math/index.js';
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
	rigShip( p, q ) { p.copy( c.eye ); q.identity(); return true; }
	recenter() { this.recentered = true; }
	exit() { this.exited = true; this.active = false; this.dispatchEvent( new Event( 'end' ) ); }
}

const c = {
	keys: [], quads: {}, meshes: {}, tex: {}, last: {}, screens: {}, holoGroups: [],
	ship: { parts: {}, addInterior( name, mesh ) { this.parts[ name ] = mesh; return mesh; } },
	pointerLeave() { if ( ! this.down && this.hoverName ) { this.screens[ this.hoverName ].hover( - 1, - 1 ); this.hoverName = null; } },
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
	mode: 'cockpit', cockpit: c, shipChoice: { current: 'asterline' }, xr, labels: false, nav: { map: { active: false } }, post: { screens: overlay },
	ui: { root: { toggleAttribute: noop, removeAttribute: noop }, prompt: {}, mode: 'ship' },
	holo: { cb: { onNav: ( hash ) => actions.push( hash ) }, cardLinks: ( i ) => i.links || [], cardAction: ( id ) => actions.push( id ) },
	setLabels( v ) { this.labels = v; actions.push( 'setLabels' ); },
	setWalking( v ) { c.walking = v; }, _interactTarget() { return this.dot; },
	_interact() { assert.equal( c.holoGroups[ 0 ].pick(), false ); actions.push( 'interact' ); }, _holoWanted: () => true,
};
const p = new XRPanels( a, false );
assert.equal( p.active, false ); assert.equal( c.keys.length, 0 ); assert.equal( a.ui.onPanelView, undefined );
c.headQuat.setFromEuler( new Euler( - 0.25, 0, 0 ) ); // a science seat tilts the desktop camera down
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
xr.head.quaternion.setFromEuler( new Euler( - 1, 0.5, 0.2, 'YXZ' ) );
assert.equal( p.toggleMenu(), true );
const menu = p.slots.menu;
menu.group.on = false; c.last[ menu.key ] = 123;
p.frame( 1 / 60 );
assert.ok( menu.group.on && menu.wanted && ! menu.shown && ! menu.mesh.visible && ! menu.group.pick() );
assert.equal( c.last[ menu.key ], - 1 );
menu.screen.draw(); assert.ok( menu.shown && menu.mesh.visible && menu.group.pick() );
assert.ok( menu.quad.up.distanceTo( new Vector3( 0, 1, 0 ) ) < 1e-9 );
const eye = c.eye.clone().add( xr.head.position );
assert.ok( p.head.position.distanceTo( eye ) < 1e-9 && p.head.quaternion.angleTo( xr.head.quaternion ) < 1e-6 );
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
xr.frame = {}; click( 'menu', 'recenter' ); assert.ok( xr.recentered );
tick(); assert.deepEqual( menu.quad.center, anchored ); // still the XR frame that requested recentering
xr.frame = {}; xr.head.position.set( 0, 0, 0 ); xr.head.quaternion.identity(); tick();
assert.ok( menu.quad.center.distanceTo( c.eye.clone().add( new Vector3( 0, 0.12, - 1 ) ) ) < 1e-9 );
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

const longUrl = 'https://example.test/' + 'w'.repeat( 480 );
a.holo.info = { name: 'Project', desc: 'A sailing log', links: [ { label: 'Source', href: longUrl }, { label: 'Projects', href: '#projects' } ], nav: { warp: true } };
xr.head.quaternion.setFromEuler( new Euler( - 0.9, 0.1, 0.4, 'YXZ' ) );
a.holo.navState = { on: null, hint: 'Pick an orbit first' }; tick();
assert.ok( p.slots.card.shown && p.slots.nav.shown );
assert.ok( p.slots.card.quad.center.clone().sub( p.slots.nav.quad.center ).dot( p.slots.card.quad.up ) > ( p.slots.card.quad.h + p.slots.nav.quad.h ) / 2 );
const card = p.slots.card.screen;
assert.ok( p.slots.card.quad.up.distanceTo( new Vector3( 0, 1, 0 ) ) < 1e-9 );
assert.ok( card.ctx.words.includes( 'External links may open outside VR.' ) );
const attempted = [];
globalThis.window = { open: ( url ) => { attempted.push( url ); return null; } };
click( 'card', 'link:1' ); assert.equal( actions.pop(), '#projects' ); assert.deepEqual( attempted, [] );
click( 'card', 'link:0' ); assert.deepEqual( attempted, [ longUrl ] );
let address = '';
for ( let page = 0; ; page ++ ) {

	card.ctx.words.length = 0; tick();
	assert.ok( card.ctx.words.includes( 'Open this link after leaving VR' ) );
	address += card.ctx.words.filter( ( s ) => s.startsWith( 'https://' ) || /^w+$/.test( s ) ).join( '' );
	if ( page === card.pages - 1 ) break;
	click( 'card', 'next' );

}
assert.equal( address, longUrl );
click( 'card', 'linkBack' ); assert.equal( p.linkAddress, '' );
assert.ok( p.slots.nav.screen.ctx.words.includes( 'Pick an orbit first' ) );
click( 'nav', 'warp' ); assert.equal( actions.pop(), 'warp' );
a.holo.navState = { on: 'auto', text: 'Flying the transfer' }; tick();
assert.ok( p.slots.nav.screen.ctx.words.includes( 'Cancel autopilot' ) );
click( 'nav', 'auto' ); assert.equal( actions.pop(), 'auto' );
a.holo.info = { name: 'Restricted', classified: true, desc: 'secret', stack: [ 'secret' ] }; tick();
assert.ok( ! p.slots.nav.shown && ! p.slots.card.screen.ctx.words.includes( 'secret' ) );
a.holo.info = null; tick(); assert.equal( p.slots.card.shown, false );
const cachedItems = [ ...overlay.items ];
p.toggleMenu(); c.down = {}; c.hoverName = menu.key; click( 'menu', 'exit' );
assert.ok( xr.exited ); assert.equal( p.active, false ); assert.equal( c.keys.length, 0 );
assert.equal( c.down, null ); assert.equal( c.hoverName, null );
assert.equal( c.holoGroups.length, 0 ); assert.equal( overlay.items.length, 0 );
xr.active = true; xr.dispatchEvent( new Event( 'start' ) ); assert.equal( c.keys.length, 5 );
assert.equal( p.slots.menu, menu );
assert.ok( cachedItems.every( ( it, j ) => it === overlay.items[ j ] ) );
a.mode = 'chase'; a.ui.onPanelView(); assert.equal( c.keys.length, 0 ); assert.equal( p.toggleMenu(), false );
a.mode = 'cockpit'; a.ui.onPanelView(); assert.equal( p.slots.menu, menu );
a.shipChoice.current = 'ranger'; a.ui.onPanelView(); assert.equal( p.cockpit, null ); assert.equal( c.keys.length, 0 );
xr.exit();
console.log( 'PASS panel sizes, room anchor, lazy head tracking, prompt labels, nav, cards, status, menu actions and session cleanup' );
