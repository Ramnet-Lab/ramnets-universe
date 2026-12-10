// What the science station can see: every source in this system ( the centre, planets, forks, moons, wormholes ), the galaxy's other
// black holes far beyond, and the current target, with their geometry from the craft ( range, direction in the ship's frame, radial
// velocity, light-time ) and their signatures ( physics.js ). Reads the app read-only; refresh( dt ) once per instrument tick.
//
//   sky.sources   [ { key, kind, name, pos: [ x, y, z ] | null, dist, dir: [ x, y, z ] ( unit, ship frame: +x right, +y up, -z the
//                     nose ), az, el ( radians, az right positive, 0 the nose ), betaR ( radial velocity, c, + receding ), traits, radio
//                     ( Jy-like flux at the craft ), select ( the name selectByName takes, or null ) } ]
//   sky.target    the source the instruments study: the app's selection when it has one, else the station's own pick, else the centre
//   sky.pick( key ) the station picks a source ( a planet, fork or wormhole is selected in the app too )
//   sky.spectrum( src )  its spectrum as observed ( physics.js shape plus z1, the total shift factor, and its parts )

import { bodyTraits, starSpectrum, holeSpectrum, planetSpectrum, wormholeSpectrum, diskContinuum, planck, equilibriumT, hash01, gravFactor, dopplerFactor, aggregate, clock, TIME_RATE } from './physics.js';
import { repoInfo, requestDetail, onDetail } from './RepoData.js';

const len = ( v ) => Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] );
const FAR = 1e7; // M: the galaxy's other holes ( their light-time is not quoted )

// rotate v by the conjugate of the unit quaternion q ( world to ship frame )
function toShip( v, q ) {

	const qx = - q.x, qy = - q.y, qz = - q.z, w = q.w;
	// t = 2 ( q x v ); v' = v + w t + q x t
	const tx = 2 * ( qy * v[ 2 ] - qz * v[ 1 ] ), ty = 2 * ( qz * v[ 0 ] - qx * v[ 2 ] ), tz = 2 * ( qx * v[ 1 ] - qy * v[ 0 ] );
	return [ v[ 0 ] + w * tx + qy * tz - qz * ty, v[ 1 ] + w * ty + qz * tx - qx * tz, v[ 2 ] + w * tz + qx * ty - qy * tx ];

}

export { toShip };

export function bodyName( b ) {

	return b.kind === 'moon' ? b.branch : b.kind === 'wormhole' ? b.login : b.kind === 'prologue' ? b.name : b.repo ? b.repo.name : String( b.index );

}

export class Sky {

	constructor( app ) {

		this.app = app;
		this.sources = [];
		this.byKey = new Map();
		this.target = null;
		this.pickKey = null; // the station's own pick ( used while the app has no selection )
		this.ship = { pos: [ 0, 0, 0 ], vel: [ 0, 0, 0 ], speedC: 0, r: 30, q: { x: 0, y: 0, z: 0, w: 1 } };
		this._prevShip = null;
		this._prev = new Map(); // key -> last position, for the bodies' velocity direction
		this._traits = new Map(); // name -> traits ( deterministic, cached per system )
		this._specs = new Map();
		this._system = null;
		this._farKey = '';
		this._far = [];
		this.version = 0; // bumps when the target or the system changes ( instruments reset their state )
		this.dataVersion = 0; // bumps when fetched GitHub detail lands ( spectra and readouts rebuild, the integration goes on )
		onDetail( () => { this._traits.clear(); this._specs.clear(); this._sigs = null; this.dataVersion ++; } );

	}

	get world() { return this.app.world; }
	get system() { return this.app.world ? this.app.world.login : ''; }

	refresh( dt ) {

		const app = this.app, w = app.world;
		if ( ! w ) return;
		if ( w.login !== this._system || ( w.isPrologue ? 1 : 0 ) !== this._prologue ) {

			this._system = w.login;
			this._prologue = w.isPrologue ? 1 : 0;
			this._farList = null;
			this._traits.clear();
			this._specs.clear();
			this._sigs = null;
			this._prev.clear();
			this.pickKey = null;
			this.version ++;

		}

		// the craft: where it is, which way it moves ( speedC from the flight model, direction from its motion ), which way it faces
		const sp = app.ship && app.ship.position, sq = app.ship && app.ship.quaternion;
		const pos = sp ? [ sp.x, sp.y, sp.z ] : [ 0, 0, 30 ];
		const S = this.ship;
		if ( this._prevShip && dt > 0 ) {

			const d = [ pos[ 0 ] - this._prevShip[ 0 ], pos[ 1 ] - this._prevShip[ 1 ], pos[ 2 ] - this._prevShip[ 2 ] ];
			const l = len( d );
			const speed = app.flight && Number.isFinite( app.flight.speedC ) ? app.flight.speedC : Math.min( 0.9, l / ( dt * TIME_RATE ) );
			S.vel = l > 1e-7 ? d.map( ( c ) => c / l * speed ) : [ 0, 0, 0 ];

		}

		this._prevShip = pos;
		S.pos = pos;
		S.speedC = len( S.vel );
		S.r = Math.max( 2.05, len( pos ) );
		if ( sq ) S.q = { x: sq.x, y: sq.y, z: sq.z, w: sq.w };

		const list = [];
		const c = w.center || { kind: 'hole', lum: 1, home: true };
		list.push( this._src( { key: 'centre', kind: c.kind === 'star' ? 'star' : 'hole', name: c.kind === 'star' ? `${ w.login || '' } star` : `${ w.login || '' } hole`, pos: [ 0, 0, 0 ], vel: [ 0, 0, 0 ], select: null, center: c } ) );
		for ( const b of w.bodies || [] ) {

			const name = bodyName( b );
			const key = b.kind + ':' + name;
			const p = b.position ? [ b.position.x, b.position.y, b.position.z ] : [ 0, 0, 0 ];
			// circular orbit speed ~ r^-1/2 along the direction it moved since the last tick ( moons ride their planet )
			const prev = this._prev.get( key );
			let vel = [ 0, 0, 0 ];
			if ( prev ) {

				const d = [ p[ 0 ] - prev[ 0 ], p[ 1 ] - prev[ 1 ], p[ 2 ] - prev[ 2 ] ], l = len( d );
				const v = 1 / Math.sqrt( Math.max( 3, len( p ) ) );
				if ( l > 1e-9 ) vel = d.map( ( x ) => x / l * v );

			}

			this._prev.set( key, p );
			const sel = ( b.kind === 'planet' || b.kind === 'fork' || ( b.kind === 'wormhole' && ! b.prologue ) ) ? name : null;
			list.push( this._src( { key, kind: b.kind === 'prologue' ? 'planet' : b.kind, name, pos: p, vel, select: sel, body: b } ) );

		}

		for ( const f of this._farHoles() ) list.push( f );
		this.sources = list;
		this.byKey = new Map( list.map( ( s ) => [ s.key, s ] ) );

		// the target: the app's selection, else the station's pick, else the centre
		const i = app.selected ?? - 1;
		const ab = i >= 0 && w.bodies ? w.bodies[ i ] : null;
		const key = ab ? ab.kind + ':' + bodyName( ab ) : this.pickKey && this.byKey.has( this.pickKey ) ? this.pickKey : 'centre';
		const t = this.byKey.get( key ) || list[ 0 ];
		if ( ! this.target || this.target.key !== t.key ) { this.version ++; this._request( t ); }
		this.target = t;

	}

	_src( o ) {

		const S = this.ship;
		const rel = [ o.pos[ 0 ] - S.pos[ 0 ], o.pos[ 1 ] - S.pos[ 1 ], o.pos[ 2 ] - S.pos[ 2 ] ];
		const dist = Math.max( 1e-6, len( rel ) );
		const u = rel.map( ( x ) => x / dist );
		// radial velocity: the source's velocity minus the craft's, along the line of sight ( + receding )
		const betaR = ( o.vel[ 0 ] - S.vel[ 0 ] ) * u[ 0 ] + ( o.vel[ 1 ] - S.vel[ 1 ] ) * u[ 1 ] + ( o.vel[ 2 ] - S.vel[ 2 ] ) * u[ 2 ];
		const vRel = Math.hypot( o.vel[ 0 ] - S.vel[ 0 ], o.vel[ 1 ] - S.vel[ 1 ], o.vel[ 2 ] - S.vel[ 2 ] );
		const dir = toShip( u, S.q );
		const traits = o.center ? null : this._traitsOf( o );
		const s = { ...o, rel, dist, dir, az: Math.atan2( dir[ 0 ], - dir[ 2 ] ), el: Math.asin( Math.max( - 1, Math.min( 1, dir[ 1 ] ) ) ), betaR, vRel, traits, lightS: dist / TIME_RATE };
		s.radio = this._radio( s );
		return s;

	}

	_traitsOf( o ) {

		if ( o.far ) return o.traits;
		let t = this._traits.get( o.key );
		if ( ! t ) {

			const b = o.body, w = this.app.world;
			// a moon is a branch: it carries its planet's code
			const host = b.kind === 'moon' && w.bodies[ b.parent ] ? w.bodies[ b.parent ] : b;
			t = bodyTraits( b, o.name, host.repo ? repoInfo( host.repo ) : null );
			if ( b.kind === 'moon' && host.repo ) t.branchOf = host.repo.name;
			this._traits.set( o.key, t );

		}

		return t;

	}

	// the galaxy's other black holes: fixed directions in the world ( from their logins ), flux from their size
	_farHoles() {

		const an = this.app.anomalies;
		const list = an && an.list ? ( this._farList && this._farT > 0 ? this._farList : ( this._farList = an.list() ) ) : [];
		this._farT = ( this._farT || 0 ) + 1;
		if ( this._farT > 30 ) this._farT = 0; // re-read the list every 30 ticks
		const out = [];
		for ( const h of list ) {

			if ( h.kind !== 'hole' || h.here ) continue;
			const zt = 2 * hash01( h.login, 21 ) - 1, ph = 6.2831853 * hash01( h.login, 22 ), rr = Math.sqrt( 1 - zt * zt );
			const p = [ rr * Math.cos( ph ) * FAR, zt * FAR * 0.35, rr * Math.sin( ph ) * FAR ];
			out.push( this._src( { key: 'far:' + h.login, kind: 'far', name: h.login, pos: p, vel: [ 0, 0, 0 ], select: null, far: true, size: h.size || 0.3,
				traits: { kind: 'far', name: h.login, size: h.size || 0.3, home: !! h.home } } ) );

		}

		return out;

	}

	// fetch GitHub detail for what the instruments now study ( only the target: a planet's repo, or the few repos a centre's
	// signature leans on most )
	_request( t ) {

		const w = this.app.world;
		if ( t.kind === 'planet' || t.kind === 'fork' ) { if ( t.body.repo ) requestDetail( t.body.repo ); return; }
		if ( t.kind === 'moon' ) { const h = w.bodies[ t.body.parent ]; if ( h && h.repo ) requestDetail( h.repo ); return; }
		if ( t.kind === 'star' || t.kind === 'hole' ) for ( const r of this._systemRepos().slice( 0, 3 ) ) requestDetail( r );

	}

	// this system's repos, most starred first
	_systemRepos() {

		const w = this.app.world;
		return ( w.bodies || [] ).filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && b.repo ).map( ( b ) => b.repo ).sort( ( a, b ) => ( b.stars || b.sg || 0 ) - ( a.stars || a.sg || 0 ) );

	}

	// another account's repos from the galaxy graph ( a wormhole's far side, a far hole )
	_accountRepos( login ) {

		const g = this.app.galaxy;
		let sys = null;
		try { sys = g && g.system ? g.system( login ) : null; } catch { sys = null; }
		return sys && sys.planets ? [ ...sys.planets ].sort( ( a, b ) => ( b.stars || 0 ) - ( a.stars || 0 ) ) : [];

	}

	_account( login ) {

		const g = this.app.galaxy;
		return g && g.accounts && g.accounts.get ? g.accounts.get( login ) || null : null;

	}

	// the signatures: { languages, libs } aggregated over repos, weighted by stars
	signature( which, login ) {

		const key = which + ':' + ( login || '' );
		if ( ! this._sigs ) this._sigs = new Map();
		let s = this._sigs.get( key );
		if ( s ) return s;
		const wt = ( i ) => 1 + ( i.stars || 0 );
		if ( which === 'account' ) s = aggregate( this._systemRepos().map( repoInfo ), wt );
		else if ( which === 'top' ) s = aggregate( this._systemRepos().slice( 0, 3 ).map( repoInfo ), wt );
		else if ( which === 'far' ) s = aggregate( this._accountRepos( login ).slice( 0, 3 ).map( repoInfo ), wt );
		else s = aggregate( this._accountRepos( login ).slice( 0, 12 ).map( repoInfo ), wt );
		this._sigs.set( key, s );
		return s;

	}

	// radio flux at the craft ( arbitrary units, a strong source ~100 ), every one from GitHub numbers: a planet's stars and forks and
	// how lately it was pushed, the centre's followers and deploys, a wormhole's far account's followers, a far hole's size
	_radio( s ) {

		const d2 = Math.max( 4, s.dist * s.dist );
		const w = this.app.world, c = w && w.center;
		switch ( s.kind ) {

			case 'star': return 25 * ( 1 + ( c.dp || 0 ) ) * ( c.lum || 1 ) / d2 * 30;
			case 'hole': return 3e3 * ( 2 + Math.log10( 1 + ( c.fw || 0 ) ) ) * ( c.lum || 1 ) / d2;
			case 'wormhole': { const a = this._account( s.name ); return 900 * ( 1 + Math.log10( 1 + ( a ? a.fw || 0 : 0 ) ) ) / d2; }
			case 'far': return 3 + 18 * s.traits.size;
			default: {

				const i = s.traits.info;
				const act = i ? Math.log10( 2 + ( i.stars || 0 ) ) * ( 1 + 0.5 * Math.log10( 1 + ( i.forks || 0 ) ) ) * ( i.pushed ? 0.4 + Math.exp( - Math.max( 0, ( clock.now() - i.pushed ) / 864e5 ) / 60 ) : 0.6 ) : 0.3;
				return 60 * act * s.traits.radius / d2 + 0.02;

			}

		}

	}

	// the station picks a source: selectable bodies go through the app ( card, focus ); the others stay the station's own
	pick( key ) {

		const s = this.byKey.get( key );
		if ( ! s ) return false;
		const app = this.app;
		this.pickKey = key;
		if ( s.select && app.selectByName ) app.selectByName( s.select );
		else if ( app.selected >= 0 && app.selectByName ) app.selectByName( null );
		if ( ! this.target || this.target.key !== key ) { this.version ++; this._request( s ); }
		this.target = s;
		return true;

	}

	// the observed spectrum of a source: its rest spectrum and the shift its light picks up on the way here ( gravity: from where it
	// was emitted to where the craft sits; Doppler: the radial velocity )
	spectrum( s ) {

		const w = this.app.world, c = w.center;
		let spec = this._specs.get( s.key );
		if ( ! spec ) {

			if ( s.kind === 'star' ) spec = starSpectrum( c, this.signature( 'account' ) );
			else if ( s.kind === 'hole' ) spec = holeSpectrum( c, this.signature( 'top' ) );
			else if ( s.kind === 'far' ) spec = holeSpectrum( { size: s.traits.size, diskOut: 30, home: s.traits.home }, this.signature( 'far', s.name ) );
			else if ( s.kind === 'wormhole' ) {

				const a = this._account( s.name );
				spec = wormholeSpectrum( s.traits, this.signature( 'worm', s.name ), 3000 + 2500 * Math.log10( 1 + ( a ? a.fw || 0 : 0 ) ) );

			} else {

				const cc = c.kind === 'star' ? { cont: ( l ) => planck( l, c.temp ), T: c.temp } : ( () => { const d = diskContinuum( c ); return { cont: d.cont, T: 9000 }; } )();
				const d = s.pos ? len( s.pos ) : 30;
				spec = planetSpectrum( s.traits, cc.cont, cc.T, equilibriumT( c, d, s.traits.albedo ) );

			}

			this._specs.set( s.key, spec );

		}

		const rEmit = s.kind === 'star' ? Math.max( 2.1, c.radius || 5 ) : s.kind === 'hole' ? 9 : s.kind === 'far' ? 1e9 : Math.max( 2.1, s.pos ? len( s.pos ) : 30 );
		const zg = s.kind === 'far' ? 1 : gravFactor( rEmit, this.ship.r );
		const zd = dopplerFactor( s.betaR );
		// the far holes recede with the galaxy's expansion: a small cosmological shift from their login
		const zc = s.kind === 'far' ? 1 + 0.002 + 0.03 * hash01( s.name, 23 ) : 1;
		return { ...spec, rest: spec, z1: zg * zd * zc, zg, zd, zc };

	}

}
