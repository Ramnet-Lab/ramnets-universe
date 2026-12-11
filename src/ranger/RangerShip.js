import { Group, Mesh, Vector3, Quaternion, Matrix4 } from '../engine/index.js';
import { LAYERS } from '../engine/render/SceneRenderer.js';
import './tarsPlace.js';
import { seatPitch } from './layout.js';
import { lampMaterial as cockpitLampMaterial } from '../cockpit/CockpitMaterials.js';
import { SHIP_SCALE } from '../ship/Ship.js';
import { buildCockpitGeometry } from './RangerCockpitBuild.js';
import { RCS_THRUSTERS, NOZZLES, EXIT_Z, THROAT_Z, COCKPIT_EYE, HULL_OFFSET, CENTER_OFFSET, HULL, plumeGeometry, exhaustGeometry, throatGeometry } from './RangerGeometry.js';
import { plumeMaterial, exhaustMaterial, throatMaterial, setTideUniforms, tideActive } from './RangerMaterials.js';
import { fetchCraft, buildCraft, windowLoops } from './craft.js';

// ghzgod's Ranger ( his src/ship/Ship.js ), flown here as a second ship beside the Asterline ( src/ship/Ship.js ). It offers the
// fields and methods the App, ShipRenderer, ShipControl and ShipCamera use of a ship, so either one can be the craft.
// The craft is modelled in metres ( 14 m long ) and drawn under a Group at the Asterline's world scale, 1 / 300.

const Z = new Vector3( 0, 0, 1 );
const _q = new Quaternion();
const _v = new Vector3();

// The Ranger: meshes, materials and the animation of plumes, RCS puffs and running lights.
// Plain fields drive it from outside (the flight model owns them): `position`, `quaternion`,
// `velocity`, `throttle`. update( dt, { throttle, rcs } ) animates; rcs = ( x pitch, y yaw, z roll )
// torque command in -1..1, each thruster fires when its torque lines up with the command.
export class RangerShip {

	// flight: the App's ShipFlight ( its tide stretches the hull past the horizon )
	constructor( { blackbody, flight = null } ) {

		this.name = 'ranger';
		this.blackbody = blackbody;
		this.flight = flight;
		// what ShipCamera reads of a ship that is not the Asterline ( metres ): the hull origin from the eye, the length that scales
		// the chase framing, and the hull box free look stays outside. The box is the design envelope until the model is in, then
		// the model's own bounds ( _attachCraft )
		this.centerOffset = CENTER_OFFSET;
		this.lengthM = EXIT_Z - HULL[ 0 ].z;
		this.seatPitch = seatPitch; // the seat's pitch at rest, which a view change into the cockpit keeps the view by
		this.hullBox = { min: new Vector3( - 3.3, - 0.1, HULL[ 0 ].z ), max: new Vector3( 3.3, 2.3, EXIT_Z ) };
		this.group = new Group();
		this.group.name = 'ship';
		this.group.scale.setScalar( SHIP_SCALE );
		this.position = this.group.position; // world units
		this.quaternion = this.group.quaternion;
		this.velocity = new Vector3(); // world units / s
		this.throttle = 0; // 0 .. 1
		this.time = 0;
		this.cockpitEye = COCKPIT_EYE; // ship space, metres ( the group origin is the pilot's eye )

		// the exterior hangs off a child group offset so the hull's own frame sits behind the eye
		this.hull = new Group();
		this.hull.name = 'ship hull';
		this.hull.position.copy( HULL_OFFSET );
		this.group.add( this.hull );

		this.parts = {};
		this.plumes = [];
		this.throats = [];
		this.puffs = [];
		this.built = false;
		this.windows = []; // the cabin's window panes, once the model is in ( _attachCraft )
		this.eyeMeshes = []; // the furniture in the pilot's frame: not stretched by the tide, so hidden while it acts
		this.stats = { buildMs: 0, craftMs: 0, craftBytes: 0, triangles: 0 };
		this.materials = {};
		this.craftReady = null; // resolves when the model and its meshes are in the hull group
		this._craftData = null;
		this._fetch = null;
		this.view = 'external';
		this.group.quaternion.set( 0, 0, 0, 1 );

	}

	// the model's network fetch and image decode ( no GPU work ). Nothing calls it until the Ranger is chosen ( shipChoice.js ):
	// the 16 MB model is never fetched for a visitor who flies the Asterline
	preload() {

		return this._fetch ??= fetchCraft().then( ( d ) => {

			this.stats.craftBytes = performance.getEntriesByType( 'resource' ).find( ( e ) => e.name.endsWith( 'craft.glb' ) )?.decodedBodySize ?? 0;
			return this._craftData = d;

		} );

	}

	// the whole craft, built the first time it is drawn or entered: the Tars and lamp meshes at once, the model from
	// public/ship/craft.glb as soon as it is decoded ( `craftReady` resolves then )
	build() {

		if ( this.built ) return;
		this.built = true;
		const t0 = performance.now();
		const blackbody = this.blackbody;
		const geo = this.geometry = { plume: plumeGeometry(), exhaust: exhaustGeometry(), throat: throatGeometry() };
		const ck = buildCockpitGeometry();
		this.cockpitQuads = ck.quads; // screen quads and Tars, ship space
		const cmat = this.cockpitMaterials = { lamps: cockpitLampMaterial() };
		this.addInterior( 'cockpit_lamps', new Mesh( ck.lamps, cmat.lamps ) );
		this.craftReady = this.preload().then( () => this._attachCraft() );
		this.craftReady.catch( ( err ) => console.error( 'ranger: the craft model did not load:', err ) );

		// engine exhaust per duct: a throat glow quad inside plus three nested violet-blue sheaths
		// ( x, y: fraction of the duct half size, lengths as a fraction of the full length, brightness )
		this.plumeLayers = [
			{ mat: exhaustMaterial( 'exhaust outer', { ef: 4.5, sharp: 1.6 } ), f: 1.25, lenF: 0.55, seed: 0, power: 0.022 },
			{ mat: exhaustMaterial( 'exhaust mid', { ef: 6, sharp: 1.3 } ), f: 0.85, lenF: 0.8, seed: 3.1, power: 0.05 },
			{ mat: exhaustMaterial( 'exhaust core', { ef: 7.4, sharp: 1.0, diamonds: 1.2 } ), f: 0.45, lenF: 1.0, seed: 7.7, power: 0.14 },
		];
		this.throatMat = throatMaterial();
		for ( const n of NOZZLES ) {

			const th = new Mesh( geo.throat, this.throatMat );
			th.position.set( n.x, n.y, THROAT_Z );
			th.scale.set( n.w * 0.45, n.h * 0.45, 1 );
			th.layers.set( LAYERS.TRANSPARENT );
			th.frustumCulled = false;
			this.hull.add( th );
			this.throats.push( th );

			for ( const L of this.plumeLayers ) {

				const m = new Mesh( geo.exhaust, L.mat );
				m.position.set( n.x, n.y, EXIT_Z - 0.1 );
				m.layers.set( LAYERS.TRANSPARENT );
				m.frustumCulled = false;
				m.visible = false;
				m.userData.layer = L;
				m.userData.ax = n.w / 2 * L.f;
				m.userData.ay = n.h / 2 * L.f;
				this.hull.add( m );
				this.plumes.push( m );

			}

		}

		// RCS puffs: a small additive cone per thruster, pointing along the exhaust
		this.puffMat = plumeMaterial( 'rcs puff', blackbody, { falloff: 1.2, sharp: 1.0, power: 7, temp: 10000 } );
		this.puffs = RCS_THRUSTERS.map( ( t ) => {

			const m = new Mesh( geo.plume, this.puffMat );
			m.position.copy( t.pos );
			m.quaternion.setFromUnitVectors( Z, t.dir );
			m.layers.set( LAYERS.TRANSPARENT );
			m.frustumCulled = false;
			m.visible = false;
			this.hull.add( m );
			return { mesh: m, level: 0, thruster: t };

		} );

		this.stats.buildMs = performance.now() - t0;

	}

	_attachCraft() {

		const t0 = performance.now();
		const built = buildCraft( this._craftData );
		for ( const { key, node, name, mesh } of built.meshes ) {

			mesh.frustumCulled = false;
			this.hull.add( mesh );
			this.parts[ key ] = mesh;
			this.stats.triangles += ( mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count ) / 3;
			void node; void name;

		}

		const m = built.materials;
		this.materials.nozzle = m.get( 'duct' );
		this.materials.port = m.get( 'light_port' );
		this.materials.starboard = m.get( 'light_starboard' );
		this.materials.strobe = m.get( 'light_strobe' );
		// the hull box from the model's exterior ( hull frame ); the engine exits stay inside it
		const box = this.hullBox;
		for ( const { key, mesh } of built.meshes ) {

			if ( key.startsWith( 'int_' ) ) continue;
			const p = mesh.geometry.attributes.position.array;
			for ( let i = 0; i < p.length; i += 3 ) { _v.set( p[ i ], p[ i + 1 ], p[ i + 2 ] ); box.min.min( _v ); box.max.max( _v ); }

		}

		// the window panes in the eye's frame ( the group's ): [ { pts: [ Vector3 ] } ], what the cockpit clips the HUD to
		this.windows = windowLoops( this._craftData ).map( ( loop ) => ( { pts: loop.map( ( q ) => new Vector3( q[ 0 ], q[ 1 ], q[ 2 ] ).add( HULL_OFFSET ) ) } ) );
		// the decoded model ( seven atlases, some 350 MB of pixels on the CPU side ) is on the GPU now: nothing here keeps it
		this._craftData = null;
		this._fetch = null;
		this.stats.craftMs = performance.now() - t0;

	}

	// the names the Asterline's Ship has for building ( ShipRenderer and the cockpit call them ): here one build makes it all
	ensureExterior() { this.build(); }
	ensureInterior() { this.build(); }

	// an eye-frame mesh ( dash, seat, screens, Tars ): never culled, no shadow, hidden while the tide stretches the hull
	addInterior( key, mesh ) {

		mesh.name = 'ship ' + key;
		mesh.castShadow = false;
		mesh.frustumCulled = false;
		this.group.add( mesh );
		this.parts[ key ] = mesh;
		this.eyeMeshes.push( mesh );
		return mesh;

	}

	// the one model is drawn in both views; entering the cockpit builds it if it is not yet
	setView( view ) {

		this.view = view;
		if ( view === 'cockpit' ) this.build();

	}

	// point the nose at a world position (keeps the current up as close to +Y as possible)
	lookAt( target ) {

		_q.setFromRotationMatrix( new Matrix4().lookAt( this.position, target, _v.set( 0, 1, 0 ) ) );
		this.quaternion.copy( _q );

	}

	update( dt, { throttle = this.throttle, rcs = null } = {} ) {

		this.time += dt;
		this.throttle = Math.min( 1, Math.max( 0, throttle ) );
		if ( ! this.built ) return;
		// past the horizon the flight's tide stretches the hull: the App writes it to the Asterline's materials ( App._tideFrame ),
		// this ship follows the same flight for its own. Back outside, one call with no argument leaves the intact hull
		const tide = this.flight && this.flight.tide, live = !! tide && tide.phase !== 'outside';
		if ( live ) setTideUniforms( tide ); else if ( this._tideLive ) setTideUniforms();
		this._tideLive = live;
		const stretched = tideActive();
		for ( const m of this.eyeMeshes ) m.visible = ! stretched;
		const th = this.throttle;
		const t = this.time;

		// ---- exhaust: nothing at zero throttle; length, brightness, flicker and throat glow all grow from zero with it
		const on = th > 0.02;
		const k = Math.min( 1, Math.max( 0, ( th - 0.02 ) / 0.1 ) ), fade = k * k * ( 3 - 2 * k );
		const flick = 1 + fade * ( 0.08 * Math.sin( t * 61 ) + 0.06 * Math.sin( t * 97 + 1.3 ) + 0.05 * Math.sin( t * 143 + 0.4 ) );
		const full = 36; // metres, about two ship lengths
		const len = full * Math.pow( th, 1.1 ) * fade * ( 0.97 + 0.03 * Math.sin( t * 37 ) );
		const bright = Math.pow( th, 0.8 ) * fade;
		for ( let i = 0; i < this.plumes.length; i ++ ) {

			const m = this.plumes[ i ], L = m.userData.layer;
			m.visible = on;
			if ( ! on ) continue;
			const g = 0.8 + 0.2 * th;
			m.scale.set( m.userData.ax * g, m.userData.ay * g, len * L.lenF );
			const u = L.mat.uniforms;
			u.power.value = L.power * bright;
			u.len.value = m.scale.z;
			u.seed.value = L.seed + ( i & 1 ) * 1.7;
			u.flick.value = flick;

		}

		for ( const th3 of this.throats ) th3.visible = on;
		this.throatMat.uniforms.power.value = ( 0.9 + 0.7 * th ) * fade;

		if ( this.materials.nozzle ) this.materials.nozzle.uniforms.heat.value += ( th - this.materials.nozzle.uniforms.heat.value ) * Math.min( 1, dt * 1.5 );

		// ---- RCS puffs
		for ( const p of this.puffs ) {

			let want = 0;
			if ( rcs ) {

				const T = p.thruster.torque;
				const along = ( T.x * rcs.x + T.y * rcs.y + T.z * rcs.z ) / ( T.length() + 1e-6 );
				want = along > 0.35 ? Math.min( 1, along ) : 0;

			}

			p.level = Math.max( want, p.level - dt * 7 );
			const lv = p.level;
			p.mesh.visible = lv > 0.04;
			p.mesh.scale.set( 0.07 + 0.06 * lv, 0.07 + 0.06 * lv, 0.25 + 0.9 * lv );
			this.puffMat.uniforms.len.value = 0.5;
			this.puffMat.uniforms.flick.value = 0.7 + 0.5 * lv;

		}

		// ---- running lights: red port, green starboard (tiny, short blinks, alternating), white strobe blinking twice every 2 s
		const bp = ( t % 1.4 ) < 0.22 ? 1 : 0.05, bs = ( ( t + 0.7 ) % 1.4 ) < 0.22 ? 1 : 0.05;
		const ph = t % 2;
		const strobe = ( ph < 0.07 || ( ph > 0.27 && ph < 0.34 ) ) ? 1 : 0;
		if ( this.materials.port ) this.materials.port.emissive.setRGB( 14 * bp, 0.2 * bp, 0.07 * bp );
		if ( this.materials.starboard ) this.materials.starboard.emissive.setRGB( 0.1 * bs, 11 * bs, 1.4 * bs );
		if ( this.materials.strobe ) this.materials.strobe.emissive.setRGB( 60 * strobe + 0.05, 60 * strobe + 0.05, 60 * strobe + 0.06 );

	}

}
