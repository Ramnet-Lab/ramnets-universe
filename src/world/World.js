import { Vector3 } from '../engine/math/index.js';
import { kerrParams, setSpin } from '../physics/kerr.js';
import * as K from '../physics/kerrCPU.js';
import { blackbodyRGB } from '../render/Blackbody.js';
import { BODY_KIND, MAX_BODIES, LIGHT_COUNT, BODY_BINS } from '../render/bodies.wgsl.js';
import { bodyParams, moonParams, planSystem, fnv1a, prologueParams, PROLOGUE_LOGIN, centerOf, orbitLayout, realOrbitLayout } from '../data/seed.js';
import { setCenterLight } from '../ship/ShipRenderer.js';

// The world of orbiting bodies: the home system's planets and forks, the focused planet's moons, and
// the wormholes to other accounts. Positions come from the circular-orbit model: every body circles
// the hole at its orbitRadius in a plane inclined by orbitTilt, at the Kerr circular-orbit rate
// Omega( r ) = 1 / ( r^1.5 + a ), driven by timeM. Moons circle their planet at a small Newtonian rate.
//
// Body order is stable: planets, forks, wormholes, then moons (so focusing a planet only rewrites the
// tail). The index of a body here is its index in the tracer's storage buffer and its pick id.
//
//   world.bodies   [ { index, kind: 'planet' | 'fork' | 'moon' | 'wormhole', position: Vector3, radius,
//                      repo | login, params, parent } ]
//   world.focus( index )     moons for that planet (-1 for none)
//   world.skySeed( login ) / hasSystem( login )
//   world.setSystem( login ) rebuild from another account: new bodies, sky and spin
//   world.update( dt, timeM ) positions, GPU buffers, broad-phase bounds, the disk light ring
//   world.setPrologue()      the opening scene's own body set ( a giant, its moons, the wormhole home ), far out
//   world.center             what sits at the origin: { kind: 'star' | 'hole', radius ( a star's, M; a hole's horizon ),
//                            lum ( light relative to the home disk ), temp ( K, a star's ), color ( linear rgb, max 1 ), diskOut,
//                            fw, dp } ( seed.js centerOf ). Every system but the home one and a stable 5 % has a star.
//   world.layout             the system's orbits ( seed.js orbitLayout ): { planets: [ r ], forks: [ r ], inner, outer, ratio,
//                            wormholes: [ rMin, rMax ] } in M; outer is the outermost planet or fork. null in the opening scene
//   world.setSpin( a )       a new spin that keeps the system's disk and lights
//
// A star system: the star is the light. The ring of disk lights becomes LIGHT_COUNT point lights spread over a sphere inside
// the star ( soft terminators ), coloured by its temperature, LIGHT_TOTAL x lum in all. The tracer marches straight rays
// ( Trace.js, starMode ). The spin is low ( STAR_SPIN ): a slowly turning star, whose exterior the ship and the planets keep
// following on Kerr orbits ( at r > 3 M that is Newtonian gravity with small corrections ).
//
// The opening scene is a separate body set, never mixed with a system's: the tracer's broad phase bins the bodies over
// bodyRMin .. bodyRMax, and one far body among the home planets would spread the bins over 1500 M. Its bodies sit still
// ( `fixed` ) apart from the moons, and are flagged `prologue` so picks and the host card leave them alone. Out there the
// disk's 1 / d^2 light would leave the giant black, so the light ring is scaled up by ( d / LIGHT_REF_R )^2 while it shows:
// the disk still lights it, from the hole's direction, as brightly as a planet at LIGHT_REF_R.

const SURFACE_KIND = {
	barren: BODY_KIND.ROCKY, gas: BODY_KIND.GAS, ice: BODY_KIND.ICE, terran: BODY_KIND.OCEAN, lava: BODY_KIND.LAVA,
	water: BODY_KIND.WATER, desert: BODY_KIND.DESERT, haze: BODY_KIND.HAZE, iceGiant: BODY_KIND.ICEGIANT,
	city: BODY_KIND.CITY, crystal: BODY_KIND.CRYSTAL, eyeball: BODY_KIND.EYEBALL
};
const HOME = 'Ramnet-Lab';
const HOME_SPIN = 0.94;
const MAX_MOONS = 7; // the graph keeps at most 7 branches a repo ( b ); its nb is the true count, for the cards
const MAX_WORMHOLES = 8;
const MAX_PLANETS = 24; // systems of other accounts: keeps planets + wormholes + moons under MAX_BODIES
const WORMHOLE_RADIUS = 3;
const MOON_RATE = 0.5; // moon omega = MOON_RATE / r^1.5 (r in world units)
const BOUND_MARGIN = 0.3; // Boyer-Lindquist r against |centre| differs by this much at most out here
const LIGHT_TOTAL = 2200; // sum of the ring's intensities: a planet at r = 20 gets daylight-like irradiance
const GOLDEN = 2.399963229728653;
const LIGHT_REF_R = 16;
const STAR_SPIN = 0.1;
const HOME_DISK_BRIGHTNESS = 9; // Trace's diskBrightness at home // the opening scene's giant is lit as a planet at this radius would be

const TAU = Math.PI * 2;
const fract = ( x ) => x - Math.floor( x );

export class World {

	constructor( { trace, starfield, home, galaxy, realScale = false } ) {

		this.trace = trace;
		this.starfield = starfield;
		this.home = home;
		this.realScale = realScale;
		this.galaxy = galaxy;
		this.bodies = [];
		this.focused = - 1;
		this.login = HOME;
		this.timeM = 0;
		this._bodyData = new Float32Array( MAX_BODIES * 8 );
		this._bins = new Uint32Array( BODY_BINS * 2 );
		this._lightPos = new Float32Array( LIGHT_COUNT * 4 );
		this._lightCol = new Float32Array( LIGHT_COUNT * 4 );
		this._lights = [];
		this._homeSeed = starfield.seed; // the sky the app booted with (?seed=), restored when coming home
		this.prologue = null; // the opening scene's parameters while its body set shows
		this._lightBoost = 1;
		this.center = centerOf( HOME, null, null );
		this._build( HOME );

	}

	// Rebuild the world from loadGalaxy().system( login ): planets from the account's starred and own
	// repos, wormholes to the accounts it follows. The home account uses the full home snapshot (real
	// planet and fork counts). Another account gets its own sky (Starfield.setSeed, a rotation of the same sky) and a spin
	// seeded from the login.
	setSystem( login ) {

		if ( ! this._build( login ) ) return false;
		this.starfield.setSeed( this.skySeed( login ) );
		return true;

	}

	// the sky seed of a system: the booted sky at home, a login-derived rotation elsewhere
	skySeed( login ) {

		return login === HOME ? this._homeSeed : ( fnv1a( login ) % 9973 ) + 2;

	}

	hasSystem( login ) {

		return login === HOME || !! this.galaxy.system( login );

	}

	// bodies, spin and lights of a system (the sky is setSystem's business)
	_build( login ) {

		const isHome = login === HOME;
		const sys = this.galaxy.system( login );
		if ( ! isHome && ! sys ) return false;
		this.login = login;
		this.focused = - 1;
		this.bodies = [];
		this.prologue = null;
		this._lightBoost = 1;

		let planets, forks;

		if ( isHome ) {

			planets = this.home.repos.filter( ( r ) => r.kind === 'planet' );
			forks = this.home.repos.filter( ( r ) => r.kind === 'fork' );

		} else {

			// galaxy.system() planets carry the long field names bodyParams reads ( planetOf ). A fork ( known only for an
			// account from the GitHub API ) orbits with the forks, as at home. At most MAX_PLANETS bodies, in the account's order.
			// Picks and cards find a planet by name, so a later repo whose short name is taken ( two starred 'dotfiles' ) goes by
			// owner/name
			const names = new Set();
			const shown = sys.planets.slice( 0, MAX_PLANETS ).map( ( p ) => {

				const name = names.has( p.name ) ? p.full || p.name : p.name;
				names.add( name );
				return name === p.name ? p : { ...p, name };

			} );
			planets = shown.filter( ( p ) => ! p.fork );
			forks = shown.filter( ( p ) => p.fork );

		}

		this.repoTotal = isHome ? planets.length + forks.length : sys.planets.length; // the account's repos, shown or not

		// one archetype and palette position per body for the whole system ( no two bodies share a look )
		const [ planPlanets, planForks ] = planSystem( planets, forks );
		const center = centerOf( login, isHome ? this.galaxy.accounts.get( login ) || this.home.account : sys.account, isHome ? null : sys.planets );
		const L = this.layout = this.realScale ? realOrbitLayout( [ planets, forks ], [ planPlanets, planForks ], center ) : orbitLayout( login, planets.length, forks.length, center );
		planets.forEach( ( repo, i ) => this._addBody( 'planet', repo, bodyParams( repo, i, 'planet', planets.length, planPlanets[ i ], L.planets[ i ] ) ) );
		forks.forEach( ( repo, i ) => this._addBody( 'fork', repo, bodyParams( repo, i, 'fork', forks.length, planForks[ i ], L.forks[ i ] ) ) );

		if ( isHome ) for ( const repo of this.home.specials || [] ) this._addBody( 'planet', repo, bodyParams( repo, 0, 'planet' ) );

		const logins = sys ? [ ...new Set( sys.wormholes ) ].filter( ( l ) => l !== login ).slice( 0, MAX_WORMHOLES ) : [];
		logins.forEach( ( name, i ) => this._addWormhole( name, i, logins.length, sys.communities ) );
		this._moonStart = this.bodies.length;

		this._setCenter( center );
		this.setSpin( isHome ? HOME_SPIN : this.center.kind === 'star' ? STAR_SPIN : 0.3 + 0.65 * ( ( fnv1a( login ) >>> 8 ) / 16777216 ) );
		this._placeAll();
		return true;

	}

	// the opening scene: home spin and sky ( it is the home spacetime, far out ), its own bodies. login becomes
	// PROLOGUE_LOGIN, so travel( 'Ramnet-Lab' ) is a jump like any other
	setPrologue() {

		const P = prologueParams();
		this.login = P.login;
		this.layout = null;
		this.focused = - 1;
		this.bodies = [];
		this.prologue = P;
		const g = P.giant;
		this.bodies.push( {
			index: 0, kind: 'prologue', name: g.name, prologue: true, fixed: new Vector3( ...g.position ),
			params: { seed: g.seed, hue: g.hue, flags: g.flags, orbitRadius: Math.hypot( ...g.position ) },
			radius: g.radius, reach: g.reach, surface: BODY_KIND.GAS, position: new Vector3(), parent: null,
		} );
		const w = P.wormhole;
		this.bodies.push( {
			index: 1, kind: 'wormhole', login: HOME, name: w.name, prologue: true, fixed: new Vector3( ...w.position ),
			params: { seed: w.seed, hue: w.hue, flags: w.flags, radius: w.radius, orbitRadius: Math.hypot( ...w.position ) },
			radius: w.radius, surface: BODY_KIND.WORMHOLE, position: new Vector3(), parent: null,
		} );
		for ( const m of P.moons ) {

			this.bodies.push( {
				index: this.bodies.length, kind: 'moon', branch: m.name, prologue: true,
				params: { seed: m.seed, radius: m.radius, orbitRadius: m.orbitRadius, phase: m.phase },
				radius: m.radius, surface: BODY_KIND.MOON, position: new Vector3(), parent: 0,
			} );

		}

		this._moonStart = this.bodies.length; // focus( -1 ) keeps the scene's own moons
		this._setCenter( centerOf( HOME, null, null ) );
		this.setSpin( HOME_SPIN );
		this.starfield.setSeed( this._homeSeed );
		this._lightBoost = ( Math.hypot( ...g.position ) / LIGHT_REF_R ) ** 2;
		this._placeAll();
		return true;

	}

	// the centre body of the system being built: the tracer's mode, the disk's size and brightness, the flight's surface
	_setCenter( c ) {

		const star = c.kind === 'star';
		c.color = star ? blackbodyRGB( c.temp ) : null;
		this.center = c;
		const P = this.trace.params;
		P.set( 'starMode', star ? 1 : 0 );
		P.set( 'star', [ star ? c.radius : 0, star ? c.lum : 0, star ? c.temp : 0, star ? c.bright : 0 ] );
		P.set( 'diskBrightness', star ? 0 : HOME_DISK_BRIGHTNESS * Math.pow( c.lum, 0.6 ) );
		// the flight and the orbit game end a path at the star's surface ( kerrCPU's parameter sets carry it, setSpinCPU keeps it )
		K.cpuParams.rSurface = star ? c.radius : 0;
		K.shipParams.rSurface = K.cpuParams.rSurface;
		setCenterLight( star ? { temp: c.temp, scale: c.lum, flat: false } : { temp: 0, scale: c.lum, flat: true } );

	}

	// a spin for the current system: a hole keeps its disk size, then the lights follow ( the disk's ISCO moves )
	setSpin( a ) {

		setSpin( a, this.center.kind === 'hole' ? this.center.diskOut : 22 );
		this._rebuildLights();

	}

	get isPrologue() {

		return !! this.prologue;

	}

	_addBody( kind, repo, params ) {

		this.bodies.push( {
			index: this.bodies.length,
			kind,
			repo,
			params,
			radius: params.radius,
			surface: SURFACE_KIND[ params.surface ] ?? BODY_KIND.ROCKY,
			reach: params.reach,
			position: new Vector3(),
			parent: null,
		} );

	}

	// communities: the home slice's own record of each wormhole's community, for accounts outside the slice
	_addWormhole( login, i, n, communities ) {

		const account = this.galaxy.accounts.get( login );
		const seed = fnv1a( login );
		// a ring beyond the outermost orbit ( orbitLayout ), alternately tilted either way so the ring is not a plane
		const [ w0, w1 ] = this.layout.wormholes;
		const r = w0 + ( w1 - w0 ) * ( i % 2 ? 1 : 0.2 );
		const phase = TAU * i / n + 0.4;
		const tilt = ( i % 2 ? - 0.3 : 0.3 ) * ( 0.6 + 0.4 * fract( seed / 977 ) );
		const known = account && account.c != null ? account.c : communities && communities[ login ] != null ? communities[ login ] : null;
		const community = known ?? seed;
		this.bodies.push( {
			index: this.bodies.length,
			kind: 'wormhole',
			login,
			account,
			params: { seed, radius: WORMHOLE_RADIUS, orbitRadius: r, orbitPhase: phase, orbitTilt: tilt, hue: fract( community * 0.61803398875 ) },
			radius: WORMHOLE_RADIUS,
			surface: BODY_KIND.WORMHOLE,
			position: new Vector3(),
			parent: null,
		} );

	}

	// Moons for the planet or fork at `index` (up to 7, from its branches); -1 clears them.
	focus( index ) {

		this.bodies.length = this._moonStart;
		this.focused = - 1;
		const planet = this.bodies[ index ];

		if ( planet && ! this.prologue && ( planet.kind === 'planet' || planet.kind === 'fork' ) ) {

			this.focused = index;
			const branches = ( planet.repo.branches || planet.repo.moons || [] ).filter( ( b ) => b != null ).slice( 0, MAX_MOONS );
			branches.forEach( ( name, i ) => {

				const m = moonParams( name, i, planet.radius, this.realScale ? planet.params.ringOuter : 0 );
				this.bodies.push( {
					index: this.bodies.length,
					kind: 'moon',
					branch: name,
					params: m,
					radius: m.radius,
					surface: BODY_KIND.MOON,
					position: new Vector3(),
					parent: index,
				} );

			} );

		}

		this._placeAll();

	}

	_placeAll() {

		this._place( this.timeM );

	}

	// planets, forks and wormholes on their orbit planes, then moons about their planet
	_place( t ) {

		const a = kerrParams.get( 'spin' );
		for ( const b of this.bodies ) {

			const p = b.params;
			if ( b.kind === 'moon' ) continue;
			if ( b.fixed ) { b.position.copy( b.fixed ); continue; }
			const omega = 1 / ( Math.pow( p.orbitRadius, 1.5 ) + a ); // wormholes too, on their ring past the planets
			// disk sense: phi_KS = atan2( Y, X ) with ( X, Y ) = ( x, - z ) grows with t
			const th = p.orbitPhase + omega * t;
			const x = p.orbitRadius * Math.cos( th ), zp = - p.orbitRadius * Math.sin( th );
			b.position.set( x, - Math.sin( p.orbitTilt ) * zp, Math.cos( p.orbitTilt ) * zp );

		}

		for ( const b of this.bodies ) {

			if ( b.kind !== 'moon' ) continue;
			const p = b.params;
			const th = p.phase + MOON_RATE * t / Math.pow( p.orbitRadius, 1.5 );
			b.position.set( p.orbitRadius * Math.cos( th ), 0.25 * p.orbitRadius * Math.sin( th ), - p.orbitRadius * Math.sin( th ) ).add( this.bodies[ b.parent ].position );

		}

	}

	// the disk's light: LIGHT_COUNT points over the bright inner annulus, log-spaced in radius, each
	// weighted by flux x annulus area, coloured by the blackbody at its temperature
	_rebuildLights() {

		const par = K.cpuParams;
		const c = this.center;
		if ( c && c.kind === 'star' ) {

			// Fibonacci points on a sphere at half the star's radius: from any planet they span the star's disc, so the terminator
			// softens as a real star's does, and they shine with the star's colour
			const lights = [];
			const rgb = c.color;
			for ( let i = 0; i < LIGHT_COUNT; i ++ ) {

				const y = 1 - 2 * ( i + 0.5 ) / LIGHT_COUNT, rr = Math.sqrt( 1 - y * y ), ph = GOLDEN * i;
				lights.push( { pos: [ 0.5 * c.radius * rr * Math.cos( ph ), 0.5 * c.radius * y, 0.5 * c.radius * rr * Math.sin( ph ) ], rgb, scale: LIGHT_TOTAL * c.lum / LIGHT_COUNT } );

			}

			this._lights = lights;
			return;

		}

		const r0 = 1.15 * par.rIsco, r1 = 10;
		const lights = [];
		let sum = 0;
		for ( let i = 0; i < LIGHT_COUNT; i ++ ) {

			const r = r0 * Math.pow( r1 / r0, ( i + 0.5 ) / LIGHT_COUNT );
			const w = K.diskFlux( r ) * r * r;
			lights.push( { r, w, rgb: blackbodyRGB( K.diskTemperature( r ) ), omega: 1 / ( Math.pow( r, 1.5 ) + par.spin ), phi: GOLDEN * i } );
			sum += w;

		}

		const lum = c ? c.lum : 1;
		for ( const l of lights ) l.scale = LIGHT_TOTAL * lum * l.w / sum;
		this._lights = lights;

	}

	_updateLights( t ) {

		const k = this._lightBoost;
		this._lights.forEach( ( l, i ) => {

			const s = l.scale * k;
			if ( l.pos ) this._lightPos.set( [ ...l.pos, 1 ], i * 4 );
			else {

				const phi = l.phi + l.omega * t;
				this._lightPos.set( [ l.r * Math.cos( phi ), 0, - l.r * Math.sin( phi ), 1 ], i * 4 );

			}
			this._lightCol.set( [ l.rgb[ 0 ] * s, l.rgb[ 1 ] * s, l.rgb[ 2 ] * s, 1 ], i * 4 );

		} );
		this.trace.params.set( 'lightPos', this._lightPos );
		this.trace.params.set( 'lightCol', this._lightCol );

	}

	update( dt, timeM ) {

		this.timeM = timeM;
		kerrParams.set( 'timeM', timeM );
		this._place( timeM );

		const data = this._bodyData;
		let rMin = Infinity, rMax = 0;
		this.bodies.forEach( ( b, i ) => {

			const o = i * 8;
			const p = b.position;
			data[ o ] = p.x; data[ o + 1 ] = p.y; data[ o + 2 ] = p.z; data[ o + 3 ] = b.radius;
			data[ o + 4 ] = b.surface;
			data[ o + 5 ] = b.params.seed & 0xffffff;
			data[ o + 6 ] = b.params.hue ?? fract( b.params.seed * 0.0001 );
			data[ o + 7 ] = b.params.flags | 0; // ring bit and radii, see bodies.wgsl.js
			const d = p.length();
			const reach = b.reach ?? b.radius; // a ring reaches farther than the sphere
			rMin = Math.min( rMin, d - reach );
			rMax = Math.max( rMax, d + reach );

		} );

		this.trace.bodyBuffer.write( data );
		const prm = this.trace.params;
		const lo = this.bodies.length ? Math.max( rMin - BOUND_MARGIN, 0 ) : 0, hi = rMax + BOUND_MARGIN;
		prm.set( 'bodyCount', this.bodies.length );
		prm.set( 'bodyRMin', lo );
		prm.set( 'bodyRMax', hi );

		// the tracer's radial bins: body i sets bit i of the masks of every bin its shell touches
		const bins = this._bins.fill( 0 );
		// even in log r ( Trace.js trBodies ): the orbits grow geometrically, so each bin holds a few of them
		const l0 = Math.max( lo, 1 ), inv = BODY_BINS / Math.max( Math.log( Math.max( hi, l0 * 1.001 ) / l0 ), 1e-3 );
		const bin = ( r ) => Math.floor( Math.log( Math.max( r, l0 ) / l0 ) * inv );
		this.bodies.forEach( ( b, i ) => {

			const d = b.position.length();
			const reach = b.reach ?? b.radius;
			const first = Math.max( bin( ( d - reach - BOUND_MARGIN ) * 0.999 ), 0 ); // ( a little slack: f32 logs on the GPU )
			const last = Math.min( bin( ( d + reach + BOUND_MARGIN ) * 1.001 ), BODY_BINS - 1 );
			for ( let k = first; k <= last; k ++ ) bins[ k * 2 + ( i >> 5 ) ] |= 1 << ( i & 31 );

		} );
		prm.set( 'binMask', bins );
		this._updateLights( timeM );

	}

}
