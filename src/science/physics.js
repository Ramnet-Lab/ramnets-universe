// The science station's physics: spectra, line catalogue, the signatures each kind of body carries, and the small helpers the
// instruments share. Pure functions of the game's data ( world.center, a body's params and repo, a login ), so the same account
// always gives the same spectra, images and radio sky.
//
// Units: wavelengths in nm throughout ( 0.06 nm hard X-ray to 3e8 nm = 30 cm radio ). Flux is F_lambda in arbitrary units: every
// instrument normalises what it shows. Temperatures in K. Distances in M ( the game's length unit ); TIME_RATE M of coordinate time
// pass per wall second, so a light-time of d M is d / TIME_RATE game seconds.

import { fnv1a } from '../data/seed.js';
import { langLambda, libLambda, ECO_LANG } from './RepoData.js';

export const TIME_RATE = 10;
export const LAM_MIN = 0.05, LAM_MAX = 3e8; // the spectrograph's full span ( nm )

// ---------------------------------------------------------------------------------------------------------- deterministic noise

// 0..1 from a string and a channel
export const hash01 = ( str, k = 0 ) => ( fnv1a( str + '#' + k ) >>> 0 ) / 4294967296;

export function mulberry( seed ) {

	let a = seed >>> 0;
	return () => {

		a = ( a + 0x6D2B79F5 ) >>> 0;
		let t = a;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}

// smooth 3D value noise, seeded ( an integer ): -1..1
export function noise3( x, y, z, seed = 0 ) {

	const xi = Math.floor( x ), yi = Math.floor( y ), zi = Math.floor( z );
	const xf = x - xi, yf = y - yi, zf = z - zi;
	const u = xf * xf * ( 3 - 2 * xf ), v = yf * yf * ( 3 - 2 * yf ), w = zf * zf * ( 3 - 2 * zf );
	const h = ( i, j, k ) => {

		let n = ( i * 374761393 + j * 668265263 + k * 1440662683 + seed * 2654435761 ) | 0;
		n = Math.imul( n ^ ( n >>> 13 ), 1274126177 );
		return ( ( n ^ ( n >>> 16 ) ) & 0xffff ) / 32767.5 - 1;

	};
	const l = ( a, b, t ) => a + ( b - a ) * t;
	return l(
		l( l( h( xi, yi, zi ), h( xi + 1, yi, zi ), u ), l( h( xi, yi + 1, zi ), h( xi + 1, yi + 1, zi ), u ), v ),
		l( l( h( xi, yi, zi + 1 ), h( xi + 1, yi, zi + 1 ), u ), l( h( xi, yi + 1, zi + 1 ), h( xi + 1, yi + 1, zi + 1 ), u ), v ), w );

}

export function fbm( x, y, z, seed = 0, oct = 4 ) {

	let s = 0, a = 0.5, f = 1;
	for ( let i = 0; i < oct; i ++ ) { s += a * noise3( x * f, y * f, z * f, seed + i * 17 ); f *= 2.03; a *= 0.5; }
	return s;

}

// ---------------------------------------------------------------------------------------------------------- radiation

const C2 = 1.4388e7; // h c / k_B in nm K

// Planck's law B_lambda up to a constant: lambda^-5 / ( exp( c2 / lambda T ) - 1 ), scaled so a blackbody's peak is near T^5
export function planck( lam, T ) {

	if ( T <= 0 ) return 0;
	const x = C2 / ( lam * T );
	if ( x > 700 ) return 0;
	const l = lam * 1e-3; // um: keeps the numbers in range
	return 1 / ( l ** 5 * ( x < 1e-6 ? x : Math.expm1( x ) ) );

}

// Wien's peak ( nm ) of a blackbody at T
export const wienPeak = ( T ) => 2.897771955e6 / T;

// Relativistic Doppler factor ( lambda_obs / lambda_emit ) for a radial velocity beta ( positive: receding )
export const dopplerFactor = ( beta ) => {

	const b = Math.max( - 0.995, Math.min( 0.995, beta ) );
	return Math.sqrt( ( 1 + b ) / ( 1 - b ) );

};

// Gravitational shift ( lambda_obs / lambda_emit ) from radius rEmit to radius rObs about the centre's mass ( 1 M ): Schwarzschild
// clocks, so a star's surface at a few M is strongly redshifted. Inside 2.05 M the clamp keeps the factor finite
export const gravFactor = ( rEmit, rObs ) => {

	const g = ( r ) => Math.max( 0.025, 1 - 2 / Math.max( 2.05, r ) );
	return Math.sqrt( g( rObs ) / g( rEmit ) );

};

// ---------------------------------------------------------------------------------------------------------- GitHub lines
//
// The lines in every spectrum are the software the source is built from. A language is a broad band at the wavelength of its
// GitHub ( linguist ) colour, as deep as its share of the code; each dependency is a narrow line in its ecosystem's series about
// that band ( RepoData.libLambda ), as deep as its weight ( runtime 1, dev 0.4 ). A planet absorbs ( its repo's own ); a star
// absorbs the whole account's, weighted by stars; a black hole's disk and a wormhole's throat emit theirs. Each line keeps its
// source tag ( graph, api, raw, derived, inferred ).

export const MAX_LIBS = 18; // library lines drawn per spectrum ( the heaviest ); the line IDs label fewer

// lines from languages [ { name, share, src } ] and libraries [ { name, eco, weight, src } ]; emit: emission rather than absorption
export function gitLines( languages, libs, emit = false ) {

	const out = [];
	for ( const l of languages ) {

		if ( ! l.name || l.share < 0.015 ) continue;
		out.push( { id: l.name, lam: langLambda( l.name ), w: 5 + 16 * Math.sqrt( l.share ), s: Math.min( 0.85, 0.2 + 0.75 * l.share ), abs: ! emit, kind: 'lang', src: l.src || 'graph', share: l.share } );

	}

	const top = [ ...libs ].sort( ( a, b ) => b.weight - a.weight || a.name.localeCompare( b.name ) ).slice( 0, MAX_LIBS );
	for ( const l of top ) {

		const lang = ECO_LANG[ l.eco ] || ( languages[ 0 ] && languages[ 0 ].name );
		out.push( { id: l.name, lam: libLambda( l.name, lang ), w: 0.45 + 0.35 * l.weight, s: Math.min( 0.9, 0.3 + 0.55 * l.weight ), abs: ! emit, kind: 'lib', src: l.src || 'raw', dev: !! l.dev, weight: l.weight } );

	}

	return out;

}

// a continuum with its lines: absorption multiplies it down, emission adds a peak scaled to the continuum's level there
export function compose( cont, lines, emitK = 1 ) {

	const f = ( lam ) => {

		let F = cont( lam ), add = 0;
		for ( let i = 0; i < lines.length; i ++ ) {

			const l = lines[ i ];
			const x = ( lam - l.lam ) / l.w;
			if ( x * x > 30 ) continue;
			const g = Math.exp( - x * x );
			if ( l.abs ) F *= 1 - l.s * g * 0.92; else add += l.s * g;

		}

		return add ? F + add * emitK * cont( lam ) * 1.6 + add * emitK * 1e-3 * cont( 550 ) : F;

	};
	return f;

}

// aggregate languages and libraries over several repos' infos, each weighted ( stars ): an account's or a hole's signature
export function aggregate( infos, weightOf ) {

	const langs = new Map(), libs = new Map();
	let tot = 0;
	for ( const info of infos ) {

		const w = weightOf( info );
		tot += w;
		for ( const l of info.languages ) { const e = langs.get( l.name ) || { name: l.name, share: 0, src: l.src }; e.share += w * l.share; if ( l.src === 'api' ) e.src = 'api'; langs.set( l.name, e ); }
		for ( const l of info.libs ) { const e = libs.get( l.name ) || { name: l.name, eco: l.eco, weight: 0, src: l.src, n: 0 }; e.weight += w * l.weight; e.n ++; if ( l.src === 'raw' ) e.src = 'raw'; libs.set( l.name, e ); }

	}

	const L = [ ...langs.values() ].map( ( l ) => ( { ...l, share: tot ? l.share / tot : 0 } ) ).sort( ( a, b ) => b.share - a.share ).slice( 0, 6 );
	const mx = Math.max( 1e-9, ...[ ...libs.values() ].map( ( l ) => l.weight ) );
	const B = [ ...libs.values() ].map( ( l ) => ( { ...l, weight: l.weight / mx } ) );
	return { languages: L, libs: B };

}

// ---------------------------------------------------------------------------------------------------------- bodies

// how a body looks ( EO/IR ): its archetype ( seed.js chose it from the repo's own words ) sets the albedo and colour slope
const SURFACES = {
	terran: { albedo: 0.30, slope: - 0.25, label: 'terran' }, water: { albedo: 0.24, slope: - 0.45, label: 'ocean' }, desert: { albedo: 0.36, slope: 0.7, label: 'desert' },
	haze: { albedo: 0.46, slope: 0.45, label: 'hazy' }, iceGiant: { albedo: 0.42, slope: - 0.35, label: 'ice giant' }, city: { albedo: 0.20, slope: 0.1, label: 'city world' },
	crystal: { albedo: 0.62, slope: - 0.1, label: 'crystal' }, eyeball: { albedo: 0.28, slope: - 0.1, label: 'eyeball' }, barren: { albedo: 0.12, slope: 0.35, label: 'barren' },
	lava: { albedo: 0.10, slope: 0.5, label: 'lava' }, ice: { albedo: 0.72, slope: - 0.15, label: 'ice' }, gas: { albedo: 0.50, slope: 0.15, label: 'gas giant' },
};

// Activity temperature ( K ) of a repo: its heat is its work. Recent pushes run hot ( a push today ~ 650 K, a year-old one cools
// toward 150 K ), stars and forks add a little. src 'derived' ( from the graph's pushed, stars and forks )
export const clock = { now: () => Date.now() }; // tests pin it
export function activityT( info, now = clock.now() ) {

	const days = info.pushed ? Math.max( 0, ( now - info.pushed ) / 864e5 ) : null;
	const recency = days === null ? 0.15 : Math.exp( - days / 45 );
	return 140 + 520 * recency + 55 * Math.log10( 1 + ( info.stars || 0 ) ) + 35 * Math.log10( 1 + ( info.forks || 0 ) );

}

// what the instruments know of a world body: its look ( archetype ) and its GitHub info ( RepoData.repoInfo, refreshed by the caller
// as fetches land ). kind: 'planet' | 'fork' | 'moon' | 'wormhole'
export function bodyTraits( b, name, info ) {

	const p = b.params || {};
	if ( b.kind === 'wormhole' ) return { kind: 'wormhole', name, seed: fnv1a( 'worm:' + name ) & 0xffff, label: 'throat to ' + name, radius: b.radius || 3, info: null };
	const surface = b.kind === 'moon' ? ( hash01( name, 9 ) < 0.5 ? 'barren' : 'ice' ) : ( p.surface || 'barren' );
	const s = SURFACES[ surface ] || SURFACES.barren;
	return {
		kind: b.kind, name, surface, label: s.label, albedo: clamp( s.albedo + ( hash01( name, 7 ) - 0.5 ) * 0.08, 0.05, 0.85 ), slope: s.slope,
		radius: b.radius || p.radius || 0.3, ring: !! p.ring, hue: p.hue ?? hash01( name, 8 ), seed: fnv1a( 'body:' + name ) & 0xffff,
		bands: surface === 'gas' || surface === 'iceGiant', info,
	};

}

// Equilibrium temperature ( K ) of a body at distance d ( M ) from the centre: starlight falls as ( R / 2 d )^0.5 x T, with one M of
// orbit standing for ORBIT_SCALE star radii ( the game's orbits are compact ); a hole's disk heats by its luminosity
const ORBIT_SCALE = 20;
export function equilibriumT( center, d, albedo ) {

	const a = Math.pow( 1 - clamp( albedo, 0, 0.95 ), 0.25 );
	if ( center && center.kind === 'star' ) return center.temp * Math.sqrt( center.radius / ( 2 * Math.max( d, 1 ) * ORBIT_SCALE ) ) * a;
	const lum = center ? center.lum || 1 : 1;
	return 300 * Math.pow( lum, 0.25 ) * Math.sqrt( 28 / Math.max( d, 2 ) ) * a;

}

// reflectance at lam ( nm ): the archetype's albedo and slope, dark in the UV
export function reflectance( t, lam ) {

	const lu = lam / 1000;
	let r = t.albedo * ( 1 + t.slope * ( lu - 0.55 ) );
	if ( lam < 320 ) r *= Math.max( 0.15, lam / 320 ) ** 2;
	return Math.max( 0.005, r );

}

// ---------------------------------------------------------------------------------------------------------- spectra

// A source's spectrum: { kind, f( lam ) -> F_lambda at rest, lines ( rest, with src ), T ( the temperature the readouts quote ),
// note }. The caller applies the shift ( lam_obs = lam_rest * z1 ) by evaluating f( lam / z1 ).

export function spectralClass( T ) {

	const cls = [ [ 30000, 'O' ], [ 10000, 'B' ], [ 7500, 'A' ], [ 6000, 'F' ], [ 5200, 'G' ], [ 3700, 'K' ], [ 0, 'M' ] ];
	const bounds = [ 50000, 30000, 10000, 7500, 6000, 5200, 3700, 2400 ];
	for ( let i = 0; i < cls.length; i ++ ) {

		if ( T >= cls[ i ][ 0 ] ) {

			const hi = bounds[ i ], lo = bounds[ i + 1 ];
			return cls[ i ][ 1 ] + clamp( Math.floor( 10 * ( hi - T ) / ( hi - lo ) ), 0, 9 ) + ' V';

		}

	}

	return 'M9 V';

}

// the star: a blackbody at its temperature ( seed.js: from the account's deploys ), with the account's languages and libraries in
// absorption ( sig from aggregate(): every repo weighted by its stars )
export function starSpectrum( center, sig ) {

	const T = center.temp;
	const cont = ( lam ) => planck( lam, T ) * ( lam < 91.2 ? 0.02 : 1 );
	const lines = gitLines( sig.languages, sig.libs );
	return { kind: 'star', f: compose( cont, lines ), cont, lines, T, note: `${ spectralClass( T ) } · account lines` };

}

// A black hole's accretion disk: a multi-temperature blackbody ( T ~ r^-3/4 from the ISCO out ), a coronal X-ray power law and jet
// synchrotron in the radio. Bigger holes ( more followers ) run cooler disks. Its emission lines are its most-starred repos'
export function diskContinuum( center ) {

	const size = center.size ?? 0.5;
	const Tin = 4e6 * Math.pow( 10, - 1.3 * size ) * ( center.home ? 0.8 : 1 );
	const rin = 6, rout = Math.max( 12, center.diskOut || 22 );
	const N = 24, rings = [];
	for ( let i = 0; i < N; i ++ ) {

		const r0 = rin * Math.pow( rout / rin, i / N ), r1 = rin * Math.pow( rout / rin, ( i + 1 ) / N ), r = Math.sqrt( r0 * r1 );
		rings.push( { T: Tin * Math.pow( r / rin, - 0.75 ) * Math.pow( 1 - Math.sqrt( rin / r ) * 0.9, 0.25 ), a: r1 * r1 - r0 * r0 } );

	}

	const peak = planck( wienPeak( Tin ), Tin ) * rings[ 0 ].a;
	const cont = ( lam ) => {

		let F = 0;
		for ( let i = 0; i < N; i ++ ) F += rings[ i ].a * planck( lam, rings[ i ].T );
		F += 0.07 * peak * Math.pow( lam / 0.5, - 1.2 ) * Math.exp( - 0.0124 / lam ) * Math.exp( - lam / 8 );
		F += 2e-9 * peak * Math.pow( lam / 1e7, - 2.3 ) / ( 1 + ( 3e5 / lam ) ** 3 ); // jets: synchrotron turns on past the far IR
		return F;

	};
	return { cont, Tin };

}

export function holeSpectrum( center, sig ) {

	const { cont, Tin } = diskContinuum( center );
	const lines = gitLines( sig.languages, sig.libs, true );
	return { kind: 'hole', f: compose( cont, lines, 0.6 ), cont, lines, T: Tin, note: `disk T_in ${ fmtT( Tin ) } · top repos` };

}

// A planet: the starlight it reflects ( the centre's continuum times its reflectance ) plus its own glow ( a blackbody at its day
// temperature: equilibrium with the star, raised by its activity heat ), with its repo's languages and libraries in absorption
export function planetSpectrum( t, centerCont, centerT, Teq ) {

	const info = t.info;
	const Tact = info ? activityT( info ) : 150;
	const Tday = Math.pow( Teq ** 4 + Tact ** 4, 0.25 );
	const lines = info ? gitLines( info.languages, info.libs ) : [];
	const refK = 1 / Math.max( 1e-30, centerCont( wienPeak( centerT || 5800 ) ) );
	const thK = 0.5 / planck( wienPeak( Tday ), Tday ) * Math.min( 1, ( Tday / 700 ) ** 3 );
	const cont = ( lam ) => centerCont( lam ) * refK * reflectance( t, lam ) + thK * planck( lam, Tday ) * 0.25;
	return { kind: 'planet', f: compose( cont, lines ), cont, lines, T: Tday, Tact, note: info && info.language ? `${ info.language } · ${ t.label }` : t.label };

}

// A wormhole: the far account's light through the throat, a blackbody blueshifted by the throat, with that account's languages in
// emission ( sig from its planets in the galaxy graph )
export function wormholeSpectrum( t, sig, throatT ) {

	const lines = gitLines( sig.languages, sig.libs, true );
	const base = planck( wienPeak( throatT ), throatT );
	const cont = ( lam ) => planck( lam, throatT ) / base + ( lam > 1e6 ? 1e-9 * Math.pow( lam / 1e6, - 1 ) : 0 );
	return { kind: 'wormhole', f: compose( cont, lines, 0.8 ), cont, lines, T: throatT, note: `throat to ${ t.name }` };

}

const clamp = ( x, a, b ) => Math.max( a, Math.min( b, x ) );

// ---------------------------------------------------------------------------------------------------------- formatting

export function fmtT( T ) {

	if ( ! Number.isFinite( T ) ) return '--';
	if ( T >= 1e6 ) return ( T / 1e6 ).toFixed( T >= 1e7 ? 0 : 1 ) + ' MK';
	if ( T >= 1e4 ) return ( T / 1e3 ).toFixed( 0 ) + ' kK';
	return Math.round( T ) + ' K';

}

// a wavelength ( nm ) in the unit its band is quoted in
export function fmtLam( lam, digits = 3 ) {

	const p = ( v ) => {

		const d = v >= 100 ? 0 : v >= 10 ? 1 : 2;
		return v.toFixed( Math.min( digits, d ) );

	};
	if ( lam < 10 ) return p( 1239.84 / lam ) + ' keV';
	if ( lam < 1000 ) return p( lam ) + ' nm';
	if ( lam < 1e6 ) return p( lam / 1000 ) + ' um';
	if ( lam < 1e7 ) return p( lam / 1e6 ) + ' mm';
	return p( 2.99792458e11 / lam ) + ' MHz'; // radio: frequency, as radio astronomers quote it ( c / lam with lam in nm )

}

export function fmtDist( d ) {

	if ( ! Number.isFinite( d ) ) return '--';
	if ( d < 10 ) return d.toFixed( 2 ) + ' M';
	if ( d < 1000 ) return d.toFixed( 1 ) + ' M';
	return ( d / 1000 ).toFixed( d < 1e4 ? 2 : 1 ) + ' kM';

}

export function fmtSecs( s ) {

	if ( ! Number.isFinite( s ) ) return '--';
	if ( s < 1 ) return ( s * 1000 ).toFixed( 0 ) + ' ms';
	if ( s < 60 ) return s.toFixed( 2 ) + ' s';
	if ( s < 3600 ) return Math.floor( s / 60 ) + 'm' + String( Math.floor( s % 60 ) ).padStart( 2, '0' ) + 's';
	return ( s / 3600 ).toFixed( 1 ) + ' h';

}
