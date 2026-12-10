import { Mesh } from '../../engine/index.js';
import { holoMaterial, scrimMaterial, beamMaterial, glassMaterial } from './materials.js';
import { beamGeometry, scrimGeometry } from './geometry.js';
import { adapt } from './exposure.js';

// A holo station's wiring: its seat, its projected screens ( drawn by the post's hologram overlay ), the scrims, beams and glass
// that go with them, the shared exposure gain, and the real keyboard while seated. One per station.
//
//   const st = new HoloStation( app, { name: 'browser', prefix: 'web_', seat } )   seat: Cockpit.addSeat's spec ( eye space )
//   st.mount( { pane: { screen, quad }, keys: { screen, quad, desk: true } }, { act, beams: { pane: [ a, b ] }, wake } ) ( wake: a function, true when the panes must update with nobody near )
//       each screen becomes cockpit screen prefix + key on its quad, as a hologram ( desk: light on the desk top, no scan band ); a
//       pane ( not desk ) gets a scrim behind it, and a beam from a projector bar's ends [ a, b ] when beams names it. act( action,
//       key ): what a click on any of them returned ( inside the click ). Screens run only while near ( after a first picture )
//   st.glass( { geometry, edges, shape, pads } )    the desk top's projection glass ( geometry.js glassRing / glassRect / your own )
//   st.add( mesh, { adapt } )                       any other mesh of the station ( adapt: its material has a gain to track )
//   st.keyboard( { onKey, pad, paste, mods, alts } ) the real keyboard while seated: each key ( after the filters ) lights the pad's
//       key and goes to onKey( e ), e as KeyPad's ( desk: false ). Escape always unzooms, or stands up. mods: the keys taken with Ctrl
//       or Cmd held ( a RegExp on e.key, or a function of the event; default none ), alts: with Alt held ( default none ). Function keys and form fields pass
//   st.frame( dt )      each cockpit frame ( cheap when far: one distance check )
//   st.near, st.seated  the station runs ( seated, or on foot within the seat's nearR ); seated here
//   st.dispose()
// A pane screen with a `direct` field gets it set each frame: true when seated or zoomed onto it ( clicks act on it then; else a
// click zooms the view onto it, as BrowserScreen does ).

export class HoloStation {

	constructor( app, { name, prefix, seat } ) {

		this.app = app; this.name = name; this.prefix = prefix;
		this.cockpit = app.cockpit;
		this.ship = this.cockpit.ship;
		if ( seat ) this.cockpit.addSeat( name, seat );
		this.meshes = []; // every mesh of the station's ( scene and hologram )
		this.holo = []; // those drawn by the hologram overlay
		this.tracked = []; // those whose gain follows the exposure
		this.panes = [];
		this._key = null;

	}

	get near() { return this.cockpit.seatNear( this.name ); }
	get seated() { return this.app.mode === 'cockpit' && this.cockpit.seatedAt( this.name ); }

	mount( screens, { act = null, beams = {}, wake = null } = {} ) {

		const c = this.cockpit, quads = {}, mats = {};
		for ( const n in screens ) quads[ this.prefix + n ] = screens[ n ].quad;
		const keys = c.mountHolo( this.prefix, Object.fromEntries( Object.entries( screens ).map( ( [ n, s ] ) => [ n, s.screen ] ) ), quads,
			( k, tex ) => ( mats[ k ] = holoMaterial( k, tex, { desk: !! screens[ k.slice( this.prefix.length ) ].desk } ) ),
			{ near: wake ? () => this.near || wake() : () => this.near, act } );
		const holo = [];
		for ( const k of keys ) {

			const n = k.slice( this.prefix.length ), s = screens[ n ], m = c.meshes[ k ];
			holo.push( m ); this.meshes.push( m ); this.tracked.push( m );
			if ( s.desk ) continue;
			this.panes.push( { key: k, screen: s.screen } );
			this.add( new Mesh( scrimGeometry( s.quad ), scrimMaterial() ), { name: k + '_scrim' } );
			if ( beams[ n ] ) { const b = this.add( new Mesh( beamGeometry( beams[ n ][ 0 ], beams[ n ][ 1 ], s.quad ), beamMaterial() ), { name: k + '_beam' } ); holo.push( b ); }

		}
		this.holo.push( ...holo );
		const post = this.app.post;
		if ( post && post.holo && post.holo.add ) post.holo.add( holo );
		return keys;

	}

	// a mesh into the ship's interior ( holo: drawn by the hologram overlay instead, the caller adding it there unless mount did )
	add( mesh, { name = this.prefix + 'mesh' + this.meshes.length, adapt: track = true, holo = false } = {} ) {

		mesh.castShadow = false;
		this.ship.addInterior( name, mesh );
		this.meshes.push( mesh );
		if ( track && mesh.material && mesh.material.baseGain !== undefined ) this.tracked.push( mesh );
		if ( holo ) this.holo.push( mesh );
		return mesh;

	}

	glass( { geometry, edges, shape = 'ring', pads = [] } ) {

		return this.add( new Mesh( geometry, glassMaterial( { shape, edges, pads } ) ), { name: this.prefix + 'glass' } );

	}

	frame( dt = 0 ) {

		const c = this.cockpit;
		if ( ! this.near ) return;
		const seated = this.seated;
		for ( const p of this.panes ) if ( 'direct' in p.screen ) p.screen.direct = seated || ( c.zoomName === p.key && c.zoomDir > 0 );
		const g = adapt( this.app, dt );
		for ( const m of this.tracked ) m.material.set( 'gain', m.material.baseGain * g );

	}

	escape() {

		const c = this.cockpit;
		if ( c.zoomName && c.zoomDir > 0 ) { c.zoomTo( null ); return; }
		if ( this.seated && this.app.setWalking ) this.app.setWalking( true );

	}

	// a key from the desk pad or the real keyboard: Escape unzooms or stands up, the rest goes to onKey
	key( e ) {

		if ( e.key === 'Escape' ) { this.escape(); return true; }
		return this._key && this._key.onKey ? this._key.onKey( e ) : false;

	}

	keyboard( { onKey, pad = null, paste = null, mods = null, alts = null } ) {

		this._key = { onKey, pad, paste, mods, alts };
		if ( pad ) pad.onKey = ( e ) => this.key( e );
		if ( typeof window === 'undefined' || this._onKey ) return;
		this._onKey = ( e ) => this._keydown( e );
		this._onPaste = ( e ) => this._pasted( e );
		window.addEventListener( 'keydown', this._onKey, true );
		window.addEventListener( 'paste', this._onPaste, true );

	}

	_keydown( e ) {

		if ( ! this.seated ) return;
		const t = e.target, K = this._key;
		if ( t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ) ) return; // a real form field keeps its keys
		if ( /^F\d{1,2}$/.test( e.key ) ) return; // function keys stay the browser's ( reload, dev tools )
		const takes = ( f ) => !! f && ( typeof f === 'function' ? f( e ) : f.test( e.key ) );
		if ( ( e.ctrlKey || e.metaKey ) && ! takes( K.mods ) ) return; // copy, paste, the real browser's tabs pass
		if ( e.altKey && ! takes( K.alts ) ) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if ( K.pad ) K.pad.light( e.code );
		this.key( { key: e.key, code: e.code, id: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, desk: false } );

	}

	_pasted( e ) {

		if ( ! this.seated || ! this._key.paste ) return;
		const s = e.clipboardData && e.clipboardData.getData( 'text' );
		if ( ! s ) return;
		e.preventDefault();
		this._key.paste( s );

	}

	dispose() {

		if ( typeof window !== 'undefined' && this._onKey ) { window.removeEventListener( 'keydown', this._onKey, true ); window.removeEventListener( 'paste', this._onPaste, true ); }

	}

}
