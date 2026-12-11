// Which ship the visitor flies: the Asterline ( the default, src/ship ) or ghzgod's Ranger ( src/ranger ).
//
//   ?ship=asterline | ranger                                     the ship the page opens with
//   { type: 'ramnet:ship', ship: 'asterline' | 'ranger' }        from the parent page ( embed mode ): change to that ship
//   { type: 'ramnet:ship', ship, state: 'loading' | 'ready' }    to the parent page: what is flown, or being fetched
//
// Nothing of the Ranger is fetched until it is chosen: its code is a separate chunk ( ./index.js ) and its model ( 16 MB,
// public/ship/craft.glb ) loads with it. A change of ship is made in place, without a reload: each ship keeps its own kit ( the
// craft, its cockpit, and what the App builds only for the Asterline ), the craft out of use is hidden, and the flight, the course,
// the screens' content and the view carry over.

export const SHIPS = [ 'asterline', 'ranger' ];
const valid = ( s ) => typeof s === 'string' && SHIPS.includes( s );

// a host message that arrives before the App exists ( the page is still loading ) is kept and honoured at start
let early = null, live = null;
if ( typeof window !== 'undefined' ) {

	window.addEventListener( 'message', ( e ) => {

		if ( window.parent === window || e.source !== window.parent || e.origin !== location.origin ) return;
		const d = e.data || {};
		// only a request ( no state ): the parent's own page may echo what this view posts
		if ( d.type !== 'ramnet:ship' || ! valid( d.ship ) || d.state ) return;
		if ( live ) live.set( d.ship ); else early = d.ship;

	} );

}

// what the App keeps per ship beside the craft itself: the cockpit and the Asterline's own systems
const KIT = [ 'cockpit', 'holoTable', 'holoBrowser', 'cabinLights' ];

export class ShipChoice {

	constructor( app, { query = null, embed = false } = {} ) {

		this.app = app;
		this.embed = embed;
		this.current = 'asterline';
		this.wanted = 'asterline';
		this.kits = { asterline: { ship: app.ship } };
		this.ranger = null; // the Ranger's module, once loaded
		this._busy = null;
		this.swaps = 0; // changes of craft made ( a request withdrawn while its model loads makes none )
		this.start = early || ( valid( query ) ? query : 'asterline' ); // the ship to open with ( a host message beats the address )
		live = this;

	}

	// the first choice, before the craft is first shown ( App.init awaits it ): the Ranger arrives whole, model included
	begin() {

		return this.start === 'asterline' ? ( this._post( 'ready' ), Promise.resolve() ) : this.set( this.start );

	}

	// fly `name`. Resolves once it is the craft in the scene ( the Ranger: once its model is in ). A second request while one
	// loads waits its turn; the last one asked for wins
	set( name ) {

		if ( ! valid( name ) ) return Promise.resolve();
		this.wanted = name;
		if ( ! this._busy ) this._busy = this._run().finally( () => { this._busy = null; } );
		return this._busy;

	}

	async _run() {

		while ( this.wanted !== this.current ) {

			const name = this.wanted;
			this._post( 'loading', name );
			try {

				if ( name === 'ranger' ) await this._loadRanger();
				// the visitor changed their mind while the model loaded: nothing is swapped for a ship no longer wanted
				if ( this.wanted !== name ) continue;
				this._swap( name );

			} catch ( err ) {

				// the Ranger did not load ( offline, a blocked fetch ): the craft in the scene stays, and the parent is told which
				console.error( 'ship choice: ' + name + ' did not load:', err );
				this.wanted = this.current;

			}

		}

		this._post( 'ready' );

	}

	async _loadRanger() {

		if ( ! this.ranger ) this.ranger = await import( './index.js' );
		let kit = this.kits.ranger;
		if ( ! kit ) {

			const app = this.app;
			const ship = new this.ranger.RangerShip( { blackbody: app.blackbody, flight: app.flight } );
			ship.group.visible = false;
			kit = this.kits.ranger = { ship };

		}

		kit.ship.build();
		// a model that did not load leaves a craft that never will ( its one fetch has failed ): it is dropped, and the next request
		// for the Ranger starts over with a new one
		try { await kit.ship.craftReady; } catch ( err ) { if ( this.kits.ranger === kit ) delete this.kits.ranger; throw err; }

	}

	// the Ranger's cockpit for the App ( App._ensureCockpit ): `screens` are the screen painters both cockpits show
	makeCockpit( screens ) {

		return new this.ranger.RangerCockpit( { ship: this.kits.ranger.ship, camera: this.app.camera, screens } );

	}

	// put `name` in the place of the craft now flown: same position, attitude, speed and view
	_swap( name ) {

		const app = this.app, from = this.kits[ this.current ], to = this.kits[ name ], old = from.ship, ship = to.ship;
		if ( app.cockpit ) {

			if ( app.cockpit.walking ) app.setWalking( false ); // back in the seat: the other cabin has its own floor
			app.cockpit.setActive( false );

		}

		for ( const k of KIT ) { from[ k ] = app[ k ]; app[ k ] = to[ k ] || null; }
		// what the Asterline leaves running is put to rest: its cabin lights no longer light the shared shaders ( the Ranger's hull
		// would take them ), and its holo browser goes to standby ( frame() then runs its release timer, as the App does out of the cockpit )
		if ( from.cabinLights ) from.cabinLights.update( 0, { ship: null } );
		if ( from.holoBrowser ) from.holoBrowser.away( 0 );
		ship.position.copy( old.position );
		ship.quaternion.copy( old.quaternion );
		ship.velocity.copy( old.velocity );
		ship.throttle = old.throttle;
		// the craft out of use stays built ( a change back is instant ) and is not drawn: its screens and holograms go with it
		old.group.visible = false;
		ship.group.visible = true;
		const r = app.shipRenderer;
		r.scene.remove( old.group );
		r.ship = ship;
		ship.ensureExterior();
		r.scene.add( ship.group );
		app.ship = ship;
		app.shipControl.ship = ship;
		app.shipCamera.ship = ship;
		app.shipCamera.cockpit = app.cockpit;
		this.current = name;
		this.swaps ++;
		// a cockpit was in use: the new craft's is made now, so the screens' content keeps a place to show
		if ( app._screens ) app._ensureCockpit();
		if ( app.ui ) { app.ui.setShip( name ); app.ui.setWalking( false ); app.ui.setScience( false, 'science' ); }
		app.shipCamera.snapNext = true;
		app.setMode( app.mode );
		if ( name === 'asterline' && app._sciPending ) app._sciPending(); // a science deck that finished loading while the Ranger was flown ( App._ensureScience )

	}

	// per frame ( App ): the Asterline's holo browser, put away with its ship, lets its link go after a while as it does out of the cockpit
	frame( dt ) {

		const b = this.current === 'ranger' && this.kits.asterline.holoBrowser;
		if ( b ) b.away( dt );

	}

	_post( state, ship = this.current ) {

		if ( ! this.embed ) return;
		try { window.parent.postMessage( { type: 'ramnet:ship', ship, state }, location.origin ); } catch { /* the parent went away */ }

	}

}
