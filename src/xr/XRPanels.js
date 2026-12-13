import { Euler, Vector3, Quaternion } from '../engine/math/index.js';
import { PanelScreen, PANELS } from './panels/PanelScreen.js';

const _point = new Vector3(), _offset = new Vector3();
const _up = new Vector3( 0, 1, 0 ), _angles = new Euler( 0, 0, 0, 'YXZ' );
const pose = () => ( { position: new Vector3(), quaternion: new Quaternion() } );
const SIT = { key: 'seat', text: 'Sit down', seat: true };

// The cockpit picker, screen vertices and crisp overlay all read this same ship-space rectangle.
function place( slot, anchor, y, distance ) {

	const { quad: q, mesh } = slot, rot = anchor.quaternion;
	_point.set( 0, y, - distance ).applyQuaternion( rot ).add( anchor.position );
	if ( q.center.equals( _point ) && rot.equals( slot.rotation ) ) return;
	slot.rotation.copy( rot );
	q.center.copy( _point ); q.right.set( 1, 0, 0 ).applyQuaternion( rot ); q.up.set( 0, 1, 0 ).applyQuaternion( rot ); q.normal.set( 0, 0, 1 ).applyQuaternion( rot );
	const { position, normal, uv } = mesh.geometry.attributes;
	for ( let i = 0; i < position.count; i ++ ) {

		_point.copy( q.center ).addScaledVector( q.right, ( uv.getX( i ) - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - uv.getY( i ) ) * q.h );
		position.setXYZ( i, _point.x, _point.y, _point.z );
		normal.setXYZ( i, q.normal.x, q.normal.y, q.normal.z );

	}
	position.needsUpdate = normal.needsUpdate = true;

}

function remove( array, item ) {

	const i = array.indexOf( item );
	if ( i >= 0 ) array.splice( i, 1 );

}

export class XRPanels {

	constructor( app, debug = new URLSearchParams( location.search ).get( 'vrpanels' ) === '1' ) {

		this.app = app;
		this.debug = debug;
		this.active = false;
		this.menuOpen = false;
		this.controls = false;
		this.cockpit = null;
		this.cache = new WeakMap();
		this.slots = {};
		this.links = [];
		this.debugQuality = 'medium';
		app.xr?.addEventListener( 'start', () => this.start() );
		app.xr?.addEventListener( 'end', () => { this.stop(); if ( debug ) this.start(); } );
		if ( debug ) {

			// The debug flag alone opens the cockpit. Keyboard Y and B stand in for the controller buttons.
			if ( app.shipChoice.current === 'asterline' && app.mode !== 'cockpit' ) app.setMode( 'cockpit' );
			window.addEventListener( 'keydown', ( e ) => {

				if ( ! this.cockpit || app.xr?.active || e.altKey || e.ctrlKey || e.metaKey || e.target?.closest?.( 'input, textarea, select, [contenteditable=true]' ) ) return;
				if ( e.code !== 'KeyY' && ! ( e.code === 'KeyB' && this.menuOpen ) ) return;
				e.preventDefault(); e.stopImmediatePropagation();
				if ( ! e.repeat ) { if ( e.code === 'KeyY' ) this.toggleMenu(); else this.closeMenu(); }

			}, true );

		}
		if ( debug || app.xr?.active ) this.start();
		if ( debug ) this.toggleMenu();

	}

	get quality() { return this.app.xr?.quality || this.debugQuality; }

	start() {

		if ( this.active ) return;
		this.active = true;
		this.head = pose(); this.lazy = pose(); this.menuAnchor = pose(); this.cardAnchor = pose();
		this.app.ui.onPanelView = () => this.mount();
		this.mount();

	}

	stop() {

		this.active = false;
		this.menuOpen = this.controls = false;
		this.app.ui.onPanelView = null;
		this.unmount();

	}

	mount() {

		const a = this.app, c = a.mode === 'cockpit' && a.shipChoice.current === 'asterline' ? a.cockpit : null;
		if ( this.cockpit === c ) return;
		this.unmount();
		if ( ! c ) return;
		this.cockpit = c;
		const cached = this.cache.get( c );
		if ( cached ) {

			this.slots = cached;
			for ( const { key, group, screen, quad, mesh, texture, overlay } of Object.values( cached ) ) {

				c.keys.push( key ); c.holoGroups.push( group );
				c.quads[ key ] = quad; c.screens[ key ] = screen; c.meshes[ key ] = mesh; c.tex[ key ] = texture; c.last[ key ] = - 1;
				c.ship.addInterior( 'cockpit_screen_' + key, mesh ).visible = false;
				a.post.screens.items.push( overlay );

			}
			// The headset may have prepared its output format while these screens were put away.
			if ( a.xr?.active && a.xr.format !== a.post.outputFormat ) a.post.screens.addFormat( a.xr.format );

		} else this.build( c );
		a.ui.root.toggleAttribute( 'data-xr-panels', true );
		this.following = false;

	}

	// Allocate textures, overlay pipelines and their uniform blocks once per cockpit.
	build( c ) {

		const overlay = this.app.post.screens;
		for ( const [ kind, [ w, h, metres ] ] of Object.entries( PANELS ) ) {

			const prefix = 'xr_' + kind + '_', key = prefix + 'pad'; // pads do not get a main viewer tab
			const quad = { center: new Vector3(), right: new Vector3( 1, 0, 0 ), up: new Vector3( 0, 1, 0 ), normal: new Vector3( 0, 0, 1 ), w: metres, h: metres * h / w };
			const screen = new PanelScreen( kind, this );
			const slot = { key, quad, screen, shown: false, rotation: new Quaternion() };
			c.mountHolo( prefix, { pad: screen }, { [ key ]: quad }, null, {
				near: () => kind === 'prompt' || slot.wanted,
				pick: () => slot.shown && ( kind !== 'status' || !! this.statusAction ) && ( kind !== 'prompt' || ( ! this.target?.loading && ! this.throughPrompt ) ),
				act: ( id ) => this.act( id ),
			} );
			slot.group = c.holoGroups.find( ( g ) => g.prefix === prefix );
			slot.mesh = c.meshes[ key ];
			slot.mesh.material.set( 'gain', 0.38 ); // keep the dark panel and its type clear through the ship's bloom
			slot.mesh.visible = false;
			this.slots[ kind ] = slot;
			slot.texture = c.tex[ key ];
			overlay.add( { mesh: slot.mesh, quad, texture: slot.texture } );
			slot.overlay = overlay.items.at( - 1 );
			screen.onPaint = () => { slot.mesh.visible = slot.shown = !! slot.wanted; };

		}
		// The first screen updates after the rig pose and before any screen uploads or either eye draws.
		this.slots.prompt.screen.update = ( dt ) => this.frame( dt );
		this.cache.set( c, this.slots );

	}

	unmount() {

		const c = this.cockpit, a = this.app;
		if ( ! c ) return;
		// Release a held pointer before its hovered screen leaves the picker's tables.
		c.down = null;
		c.pointerLeave();
		for ( const slot of Object.values( this.slots ) ) {

			const { key, mesh, screen, group, overlay } = slot;
			slot.wanted = slot.shown = mesh.visible = false;
			screen.changed();
			remove( c.holoGroups, group );
			remove( c.keys, key );
			remove( a.post.screens.items, overlay );
			mesh.parent.remove( mesh );
			delete c.ship.parts[ 'cockpit_screen_' + key ];
			for ( const table of [ c.meshes, c.quads, c.screens, c.tex, c.last ] ) delete table[ key ];

		}
		a.ui.root.removeAttribute( 'data-xr-panels' );
		this.cockpit = null; this.slots = {};
		this.target = this.info = null;
		this.menuOpen = this.controls = this.anchorMenu = false;
		this.recenterFrame = null; this.linkAddress = '';

	}

	readHead( out ) {

		const c = this.cockpit, xr = this.app.xr;
		if ( xr?.active && xr.rigShip( out.position, out.quaternion ) ) {

			out.position.add( _offset.copy( xr.head.position ).applyQuaternion( out.quaternion ) );
			out.quaternion.multiply( xr.head.quaternion );

		} else { out.position.copy( c.eye ); out.quaternion.copy( c.headQuat ); }
		return out;

	}

	readAnchor( out ) {

		this.readHead( out );
		out.quaternion.setFromAxisAngle( _up, _angles.setFromQuaternion( out.quaternion ).y );

	}

	toggleMenu() {

		if ( this.menuOpen ) return this.closeMenu();
		if ( ! this.active || ! this.slots.menu ) return false;
		this.menuOpen = true;
		this.controls = false;
		this.readAnchor( this.menuAnchor ); this.anchorMenu = false;
		this.slots.menu.screen.changed();
		return true;

	}

	closeMenu() {

		if ( ! this.menuOpen ) return false;
		this.menuOpen = this.controls = false;
		this.anchorMenu = false; this.recenterFrame = null;
		this.slots.menu?.screen.changed();
		return true;

	}

	// The A prompt follows the same target as E. Off a target, a nearby seat offers the other A action.
	readPrompt( use = false ) {

		// A gaze or laser crossing the label must still reach what the label names.
		this.throughPrompt = true;
		try {

			const t = this.promptTarget( this.app._interactTarget() );
			if ( use && t && ! t.loading ) { if ( t.seat ) this.app.setWalking( false ); else this.app._interact(); }
			return t;

		} finally { this.throughPrompt = false; }

	}

	promptTarget( t ) {

		const c = this.cockpit, a = this.app;
		if ( ! c?.walking || this.menuOpen || a.ui.mode !== 'ship' || a.nav.map.active || t?.key?.startsWith( 'xr_' ) ) return null;
		if ( t ) return t;
		const seat = c._walk?.seat;
		if ( c.atScienceSeat || c._seatBeside?.() || c.crew?.seatNear( c.feet ) || ( seat && Math.hypot( c.feet.x - seat[ 0 ], c.feet.z - seat[ 2 ] ) < 1.2 ) ) return SIT;
		return null;

	}

	show( kind, on, anchor, y, distance ) {

		const slot = this.slots[ kind ];
		on = !! on;
		if ( on && ! slot.wanted ) {

			// Cockpit sampled near() before our frame. Paint and upload the new picture before exposing it.
			slot.group.on = true;
			this.cockpit.last[ slot.key ] = - 1;
			slot.screen.changed();

		}
		slot.wanted = on;
		slot.mesh.visible = slot.shown = on && slot.shown;
		if ( on ) place( slot, anchor, y, distance );
		else slot.quad.center.copy( this.cockpit.eye ); // a hidden quad must not reserve its old rectangle for planet labels

	}

	frame( dt ) {

		const a = this.app, c = this.cockpit, slots = this.slots;
		this.readHead( this.head );
		const mix = this.following ? 1 - Math.exp( - 7 * dt ) : 1;
		this.lazy.position.lerp( this.head.position, mix ); this.lazy.quaternion.slerp( this.head.quaternion, mix );
		this.following = true;
		if ( this.anchorMenu && ( ! this.recenterFrame || a.xr.frame !== this.recenterFrame ) ) {

			this.readAnchor( this.menuAnchor );
			this.anchorMenu = false; this.recenterFrame = null;

		}
		const info = a.holo.info;
		if ( info !== this.info ) {

			if ( info && ( ! this.info || this.info.name !== info.name ) ) this.readAnchor( this.cardAnchor );
			this.info = info;
			this.linkAddress = '';
			this.links = info ? a.holo.cardLinks( info ) : [];
			slots.card.screen.page = 0;
			slots.card.screen.changed(); slots.nav.screen.changed();

		}
		if ( this.navState !== a.holo.navState ) { this.navState = a.holo.navState; slots.nav.screen.dirty = true; }
		if ( this.labels !== a.labels || this.lastQuality !== this.quality ) {

			this.labels = a.labels; this.lastQuality = this.quality; slots.menu.screen.dirty = true;

		}
		const t = c.walking ? a.ui.prompt.target : null;
		if ( this.target?.text !== t?.text || this.target?.key !== t?.key || this.target?.loading !== t?.loading ) slots.prompt.screen.changed();
		this.target = t;
		const card = ! this.menuOpen && info && a._holoWanted();
		const nav = card && info.nav;
		this.show( 'menu', this.menuOpen, this.menuAnchor, 0.12, 1.00 );
		this.show( 'card', card, this.cardAnchor, nav ? 0.26 : 0.08, 1.03 );
		this.show( 'nav', nav, this.cardAnchor, - 0.115, 1.03 );
		this.show( 'prompt', ! this.menuOpen && ! card && t, this.lazy, - 0.22, 1.18 );

		let title = '', message = '', action = '';
		const chat = a.marsChat?.box;
		if ( a.ui.resetOpen ) {

			title = 'Reset to the start?'; message = 'Return the ship to its starting orbit and opening pose.'; action = 'reset';

		} else if ( a.ui.mode === 'lost' ) {

			title = a.ui.lostTitle; message = 'Ship clock ' + a.ui.$.lostclock.textContent + '. ' + a.ui.$.lostcount.textContent; action = 'return';

		} else if ( a.ui.$?.verr && ! a.ui.$.verr.hidden ) {

			title = 'Travel'; message = a.ui.$.verr.textContent;

		} else if ( chat && ( chat.isOpen || chat.el.classList.contains( 'caps' ) ) ) {

			title = 'MARS';
			const caption = chat.el.classList.contains( 'caps' ) && ( chat.$mars.textContent || chat.$you.textContent );
			message = chat.$mic.dataset.state === 'rec' ? 'Listening. Release X to send.' : caption || chat.$status.textContent;

		} else if ( a.orbit?.message ) {

			title = 'Flight status'; message = a.orbit.message.text;

		} else if ( a.ui._apText ) {

			title = 'Autopilot'; message = a.ui._apText;

		} else if ( a.ui._science ) {

			title = a.ui._sciKind === 'browser' ? 'Holo browser' : a.ui._sciKind === 'lounge' ? 'Crew lounge' : 'Science station';
			message = 'Flight controls off here. B to stand up.';

		} else if ( a._prologue ) {

			title = 'Opening flight'; message = 'Jump to the home system.'; action = 'skip';

		}
		if ( this.statusTitle !== title || this.statusText !== message || this.statusAction !== action ) {

			this.statusTitle = title; this.statusText = message; this.statusAction = action; slots.status.screen.changed();

		}
		this.show( 'status', ! this.menuOpen && message, this.lazy, card ? 0.68 : 0.25, 1.12 );

	}

	act( id ) {

		const a = this.app, xr = a.xr;
		if ( id === 'surface' || ! this.active ) return;
		if ( this.menuOpen ) {

			switch ( id ) {

				case 'resume': this.closeMenu(); break;
				case 'recenter': xr?.recenter(); this.recenterFrame = xr?.frame; this.anchorMenu = true; break;
				case 'low': case 'medium': case 'high': if ( xr ) xr.quality = id; else this.debugQuality = id; break;
				case 'labels': a.setLabels( ! a.labels ); break;
				case 'controls': case 'back': this.controls = id === 'controls'; this.slots.menu.screen.changed(); break;
				case 'exit': this.closeMenu(); if ( xr ) xr.exit(); break;

			}
			return;

		}
		if ( id === 'interact' ) { this.readPrompt( true ); return; }
		if ( id === 'reset' || id === 'cancelReset' ) { if ( a.ui.resetOpen ) a.ui.closeReset( id === 'reset' ); return; }
		if ( id === 'return' && a.ui.mode === 'lost' ) { a.ui._return(); return; }
		if ( id === 'skip' && a._prologue ) { a.skipPrologue(); return; }
		if ( ! this.info || a.holo.info !== this.info ) return;
		const card = this.slots.card.screen;
		if ( id === 'previous' || id === 'next' ) card.turn( id === 'next' ? 1 : - 1 );
		else if ( id === 'linkBack' ) { this.linkAddress = ''; card.page = 0; card.changed(); }
		else if ( id.startsWith( 'link:' ) ) {

			const l = this.links[ Number( id.slice( 5 ) ) ];
			if ( ! l ) return;
			if ( l.href[ 0 ] === '#' ) { a.holo.cb.onNav( l.href ); return; }
			if ( /^https?:\/\//i.test( l.href ) && URL.canParse( l.href ) ) {

				// With the noopener feature even a successful open returns null. Sever the opener before navigation.
				const tab = window.open( l.href, '_blank' );
				if ( tab ) tab.opener = null;
				else { this.linkAddress = new URL( l.href ).href; card.page = 0; card.changed(); }

			}

		} else a.holo.cardAction( id, a._cardName ); // the orbit computer uses the body name even when the project has a display title

	}

}
