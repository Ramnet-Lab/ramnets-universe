// Deterministic visual parameters derived from a repo. World units: black hole mass M = 1.

const TAU = Math.PI * 2;

export function fnv1a( str ) {

	let h = 0x811c9dc5;

	for ( let i = 0; i < str.length; i ++ ) {

		h ^= str.charCodeAt( i );
		h = Math.imul( h, 0x01000193 ) >>> 0;

	}

	return h >>> 0;

}

// Uniform [0, 1) value from a seed and a salt.
function rand( seed, salt ) {

	let h = ( seed ^ Math.imul( salt + 1, 0x9e3779b1 ) ) >>> 0;
	h = Math.imul( h ^ ( h >>> 16 ), 0x85ebca6b ) >>> 0;
	h = Math.imul( h ^ ( h >>> 13 ), 0xc2b2ae35 ) >>> 0;
	h = ( h ^ ( h >>> 16 ) ) >>> 0;
	return h / 4294967296;

}

function clamp( v, lo, hi ) {

	return Math.min( hi, Math.max( lo, v ) );

}

// ---- archetypes: what a repo is decides what its planet looks like
//
// The names are the surface strings World maps to BODY_KIND ( bodies.wgsl.js ). Each rule lists keywords: a word of three
// letters or fewer must equal a word of the text ( 'os', 'ui', 'gpt' ), a longer one is a prefix of a word of the
// description / topics, or anywhere inside the repo name ( the names are slugs: 'elkcert', 'bookbot', 'vLLMForge' ).
// A keyword with a space, dot or hyphen is looked up in the lower-cased field as written.

export const ARCHETYPES = [ 'terran', 'water', 'desert', 'haze', 'iceGiant', 'city', 'crystal', 'eyeball', 'barren', 'lava', 'ice', 'gas' ];

const RULES = {
	lava: [ 'forge', 'hell', 'fire', 'burn', 'exploit', 'pentest', 'penetration', 'attack', 'offensive', 'red team', 'malware', 'rust' ],
	city: [ 'hud', 'ui', 'dashboard', 'web', 'browser', 'network', 'server', 'infra', 'docker', 'unraid', 'store', 'status', 'frontend' ],
	haze: [ 'private', 'privacy', 'secret', 'ghost', 'stealth', 'encrypt', 'vpn', 'anonymous' ],
	desert: [ 'gold', 'mineral', 'prospect', 'mining', 'terrain', 'map', 'geo', 'horizon', 'claim' ],
	gas: [ 'exchange', 'market', 'trade', 'commodit', 'finance', 'stock', 'llm', 'model', 'orchestrat', 'vllm' ],
	crystal: [ 'data', 'science', 'elastic', 'search', 'index', 'knowledge', 'semantic', 'vector', 'embed', 'router' ],
	iceGiant: [ 'stream', 'pipeline', 'audio', 'voice', 'tts', 'sound', 'speech', 'flow' ],
	ice: [ 'cert', 'archive', 'docs', 'documentation', 'backup', 'cold' ],
	eyeball: [ 'prometheus', 'archon', 'os', 'kernel', 'agent' ],
	barren: [ 'robot', 'actuator', 'hardware', '3d', 'print', 'drive', 'motor', 'cad', 'qdd' ],
	water: [ 'bot', 'book', 'chat', 'gpt', 'assistant', 'voice-bot' ],
	terran: [ 'portfolio', 'homepage', 'github.io', 'home', 'site' ]
};

// the language is only a fallback: a weak vote for the kinds of world that language tends to build
const LANG_VOTE = {
	'Rust': [ 'lava' ], 'C': [ 'lava' ], 'C++': [ 'lava' ], 'Go': [ 'lava' ],
	'Python': [ 'water', 'crystal' ], 'JavaScript': [ 'city', 'gas' ], 'TypeScript': [ 'city', 'gas' ],
	'HTML': [ 'terran', 'city' ], 'CSS': [ 'city' ], 'PHP': [ 'city' ], 'Shell': [ 'barren' ], 'Jupyter Notebook': [ 'crystal' ]
};

const LANG_WEIGHT = 0.6; // below one keyword match in a description ( 1 )
const FIELD_WEIGHT = { name: 3, topics: 2, description: 1 };

function words( text ) {

	return String( text || '' ).replace( /([a-z0-9])([A-Z])/g, '$1 $2' ).replace( /([A-Z]+)([A-Z][a-z])/g, '$1 $2' ).toLowerCase().split( /[^a-z0-9+]+/ ).filter( Boolean );

}

function matches( kw, field, text, ws ) {

	if ( /[ .-]/.test( kw ) ) return text.includes( kw );
	if ( kw.length <= 3 ) return ws.includes( kw );
	if ( field === 'name' ) return text.includes( kw );
	return ws.some( ( w ) => w.startsWith( kw ) );

}

// score per archetype from the repo's name, topics and description ( keywords ), then the language ( fallback )
export function scoreArchetypes( repo ) {

	const fields = {
		name: String( repo.name || '' ),
		topics: ( repo.topics || [] ).join( ' ' ),
		description: String( repo.description || '' )
	};
	const score = {};

	for ( const a of ARCHETYPES ) score[ a ] = 0;

	for ( const field of Object.keys( fields ) ) {

		const lower = fields[ field ].toLowerCase();
		const ws = [ ...new Set( [ ...words( fields[ field ] ), ...lower.split( /[^a-z0-9+]+/ ).filter( Boolean ) ] ) ];

		for ( const a of ARCHETYPES ) {

			for ( const kw of RULES[ a ] ) if ( matches( kw, field, lower, ws ) ) score[ a ] += FIELD_WEIGHT[ field ];

		}

	}

	for ( const a of LANG_VOTE[ repo.language || repo.lang ] || [] ) score[ a ] += LANG_WEIGHT;
	if ( repo.archived ) score.ice += FIELD_WEIGHT.topics; // an archived repo is a frozen world, as one tagged 'archive' is
	return score;

}

function repoSeed( repo ) {

	return fnv1a( repo.full || repo.name || '' );

}

function circ( a, b ) {

	const d = Math.abs( a - b ) % 1;
	return Math.min( d, 1 - d );

}

// Archetype, palette position and ring of every body of a system. groups: [ repos of the planets, repos of the forks, ... ]
// ( each in system order ). Per group at most ceil( n / 12 ) of one archetype, and one terran in the whole system: repos
// take their best scoring archetype, the strongest matches first; a repo whose choices are full takes the least used one.
// Palette position: golden-ratio steps in system order, pushed apart again between bodies of one archetype.
export function planSystem( ...groups ) {

	let terran = 0;
	const ordinal = {}; // bodies of each archetype so far in the whole system: the variant a shader reads

	return groups.map( ( repos, g ) => {

		const n = repos.length;
		const cap = Math.max( 1, Math.ceil( n / ARCHETYPES.length ) );
		const used = {};
		for ( const a of ARCHETYPES ) used[ a ] = 0;
		const scores = repos.map( scoreArchetypes );
		const tie = repos.map( ( r ) => rand( repoSeed( r ), 11 ) );
		const open = ( a ) => used[ a ] < cap && ! ( a === 'terran' && terran >= 1 );
		const out = Array.from( { length: n }, () => null );
		const cands = [];

		repos.forEach( ( r, i ) => { for ( const a of ARCHETYPES ) if ( scores[ i ][ a ] > 0 ) cands.push( { i, a, v: scores[ i ][ a ] + 0.001 * tie[ i ] } ); } );
		cands.sort( ( x, y ) => y.v - x.v );

		for ( const c of cands ) {

			if ( out[ c.i ] !== null || ! open( c.a ) ) continue;
			out[ c.i ] = c.a;
			used[ c.a ] ++;
			if ( c.a === 'terran' ) terran ++;

		}

		// the rest: the least used open archetype, ties by their own score then a hash of the repo
		repos.forEach( ( r, i ) => {

			if ( out[ i ] !== null ) return;
			let best = null, bv = Infinity;
			ARCHETYPES.forEach( ( a, k ) => {

				if ( ! open( a ) ) return;
				const v = used[ a ] * 10 - scores[ i ][ a ] + ( ( rand( repoSeed( r ), 20 + k ) ) );
				if ( v < bv ) { bv = v; best = a; }

			} );
			out[ i ] = best || ARCHETYPES[ 0 ];
			used[ out[ i ] ] ++;
			if ( out[ i ] === 'terran' ) terran ++;

		} );

		// palette positions
		const hues = out.map( ( a, i ) => ( 0.12 + 0.37 * g + i * 0.6180339887 ) % 1 );
		const seen = {};

		out.forEach( ( a, i ) => {

			const prior = seen[ a ] || ( seen[ a ] = [] );
			let h = hues[ i ];

			if ( prior.length ) {

				let bestH = h, bestD = Math.min( ...prior.map( ( o ) => circ( h, o ) ) );

				for ( const d of [ 0.5, 0.25, 0.75 ] ) {

					const c = ( h + d ) % 1;
					const m = Math.min( ...prior.map( ( o ) => circ( c, o ) ) );
					if ( bestD < 0.3 && m > bestD ) { bestD = m; bestH = c; }

				}

				h = bestH;

			}

			prior.push( h );
			hues[ i ] = h;

		} );

		return out.map( ( a, i ) => ( { surface: a, hue: hues[ i ], variant: ordinal[ a ] = ( ordinal[ a ] ?? - 1 ) + 1 } ) );

	} );

}

// the single repo's best archetype with no system around it ( no uniqueness pass )
export function surfaceFor( repo ) {

	const sc = scoreArchetypes( repo );
	let best = 'barren', bv = 0;
	for ( const a of ARCHETYPES ) if ( sc[ a ] > bv ) { bv = sc[ a ]; best = a; }
	return best;

}

// ring flags ( bodies.wgsl.js ): bit 0 ring, bits 1..4 inner radius index, bits 5..8 outer radius index
const RINGED = { gas: true, iceGiant: true };

function ringFor( repo, surface, seed ) {

	if ( ! RINGED[ surface ] ) return null;
	const stars = repo.stars || repo.sg || 0;
	const forks = repo.forks || 0;
	if ( ! ( stars >= 1 || forks >= 1 || rand( seed, 8 ) < 1 / 3 ) ) return null;
	const i = Math.floor( rand( seed, 9 ) * 16 ), j = Math.floor( rand( seed, 10 ) * 16 );
	return { inner: 1.4 + 0.4 * i / 15, outer: 2.0 + 0.6 * j / 15, flags: 1 | ( i << 1 ) | ( j << 5 ) };

}

// ---- orbit layout: where the bodies of a system orbit
//
// Planets on a geometric ( Titius-Bode-like ) ladder: each orbit ORBIT_Q times the one inside it, a per-system ratio in that range
// from a hash of the login, jittered per orbit. The innermost orbit clears the centre: R_INNER for a hole ( far outside its ISCO
// and photon orbit ), or two star radii and more for a star. The ladder's ratio is lowered where it would carry the outermost
// planet past PLANET_MAX ( only the ladders with the largest ratios; below 1.4 only for systems of more than 16 planets ). Forks orbit beyond the planets in a belt ( FORK_BELT x the
// outermost planet, evenly in log r ), and the wormholes beyond everything ( WORMHOLE_RING x the outermost orbit ).
export const ORBIT_Q = [ 1.4, 1.8 ];
export const R_INNER = 14;
const ORBIT_JITTER = 0.07; // each step's ratio varies by up to this fraction of the system's
const PLANET_MAX = 16000; // M
const FORK_BELT = [ 1.3, 2.2 ];
export const WORMHOLE_RING = [ 1.4, 1.7 ];

export function orbitLayout( login, nPlanets, nForks = 0, center = null ) {

	const seed = fnv1a( 'orbits:' + String( login ) );
	const rIn = center && center.kind === 'star' ? Math.max( R_INNER, 2 * center.radius + 2 ) : R_INNER;
	const r0 = rIn * ( 1 + 0.12 * rand( seed, 1 ) );
	const q = ORBIT_Q[ 0 ] + ( ORBIT_Q[ 1 ] - ORBIT_Q[ 0 ] ) * rand( seed, 2 );
	const steps = Array.from( { length: Math.max( 0, nPlanets - 1 ) }, ( _, i ) => Math.log( clamp( q * ( 1 + ORBIT_JITTER * ( 2 * rand( seed, 11 + i ) - 1 ) ), ORBIT_Q[ 0 ], ORBIT_Q[ 1 ] ) ) );
	// past PLANET_MAX: each step's excess over the smallest ratio shrinks by one factor; a ladder too long even at the smallest
	// ratio throughout ( more than 16 planets ) gets one even ratio below it
	const total = steps.reduce( ( a, b ) => a + b, 0 ), lo = Math.log( ORBIT_Q[ 0 ] ), room = Math.log( PLANET_MAX / r0 );
	if ( total > room ) {

		const excess = total - lo * steps.length, k = ( room - lo * steps.length ) / Math.max( excess, 1e-9 );
		for ( let i = 0; i < steps.length; i ++ ) steps[ i ] = k >= 0 ? lo + k * ( steps[ i ] - lo ) : room / steps.length;

	}

	const planets = [];
	for ( let i = 0, r = r0; i < nPlanets; i ++ ) {

		if ( i ) r *= Math.exp( steps[ i - 1 ] );
		planets.push( r );

	}

	const rP = planets.length ? planets[ planets.length - 1 ] : r0;
	const f0 = rP * FORK_BELT[ 0 ], f1 = rP * FORK_BELT[ 1 ];
	const forks = Array.from( { length: nForks }, ( _, i ) => f0 * Math.pow( f1 / f0, nForks > 1 ? i / ( nForks - 1 ) : 0 ) * ( 1 + 0.02 * ( 2 * rand( seed, 100 + i ) - 1 ) ) );
	const outer = Math.max( rP, ...forks );
	return { planets, forks, inner: r0, outer, ratio: planets.length > 1 ? Math.pow( rP / r0, 1 / ( planets.length - 1 ) ) : q, wormholes: [ outer * WORMHOLE_RING[ 0 ], outer * WORMHOLE_RING[ 1 ] ] };

}

// ---- sizes and orbits: a class per planet ( rocky, ice giant, gas giant ), real-planet proportions
//
// Radii are in Earth radii times EARTH_R ( world units ). EARTH_R is set so the median planet of the home system keeps the
// on-screen size it had when every planet was 0.45 .. 0.67 units. Rocky worlds span 0.4 .. 1.6 Earth radii ( by rank of the
// repo's size / stars score within the system ), ice giants 3.5 .. 4, gas giants 9 .. 10: the biggest repos ( the ones whose
// look is a gas or ice giant first ) become the giants. Forks stay small ( 0.25 .. 0.45 ).
// A circle about the hole at radius r and another at r' ( any tilts ) come within | r - r' | of each other, at their nodes, never
// closer: so a body whose reach ( radius, or ring edge ) is under half of every orbit gap never touches another body's orbit.
export const EARTH_R = 0.42;
export const CLASS_RANGE = { rocky: [ 0.4, 1.6 ], ice: [ 3.5, 4 ], gas: [ 9, 10 ] }; // Earth radii
const ORBIT_CLEAR = 0.35; // spare room between one body's reach and the next orbit
const ORBIT_GAP = 1.2; // the gap is this times the two reaches ( plus ORBIT_CLEAR )
const FORK_FLOOR = 54;

function rawScore( repo ) {

	const stars = repo.stars || 0, sizeKB = repo.size || 0;
	return 0.45 + 0.25 * Math.log10( 1 + stars ) + 0.15 * Math.min( 1, Math.log10( 1 + sizeKB ) / 5 );

}

// plan.cls, plan.radius, plan.orbitRadius for every planet ( group 0 ) and fork ( group 1 ); mutates the plans
export function realOrbitLayout( groups, plans, center ) {

	const start = center.kind === 'star' ? Math.max( R_INNER, 2 * center.radius + 2 ) : R_INNER;

	let prevR = - Infinity, prevReach = 0;

	groups.forEach( ( repos, g ) => {

		const n = repos.length, plan = plans[ g ], isFork = g === 1;
		if ( ! n ) return;
		const raw = repos.map( rawScore );
		const cls = repos.map( () => 'rocky' );

		if ( g === 0 ) {

			const nGas = n >= 4 ? Math.max( 1, Math.floor( n / 10 ) ) : 0, nIce = n >= 5 ? Math.floor( n / 6 ) : 0;
			// the giants: the biggest repos, those that already look like a giant first
			const pick = ( count, c, own, other ) => {

				const key = ( i ) => raw[ i ] + ( plan[ i ].surface === own ? 2 : other[ plan[ i ].surface ] || 0 ) + 1e-6 * rand( repoSeed( repos[ i ] ), 12 );
				repos.map( ( r, i ) => i ).filter( ( i ) => cls[ i ] === 'rocky' ).sort( ( x, y ) => key( y ) - key( x ) ).slice( 0, count ).forEach( ( i ) => { cls[ i ] = c; } );

			};

			pick( nGas, 'gas', 'gas', { iceGiant: 1.5, haze: 0.5 } );
			pick( nIce, 'ice', 'iceGiant', { haze: 1, ice: 1, gas: 0.5 } );

		}

		// radius by rank within the class
		const radius = Array.from( { length: n } );

		for ( const c of [ 'rocky', 'ice', 'gas' ] ) {

			const idx = repos.map( ( r, i ) => i ).filter( ( i ) => cls[ i ] === c );
			const score = ( i ) => raw[ i ] + 1e-6 * rand( repoSeed( repos[ i ] ), 11 );
			idx.sort( ( x, y ) => score( x ) - score( y ) );
			const [ lo, hi ] = CLASS_RANGE[ c ];
			idx.forEach( ( i, k ) => {

				const q = idx.length > 1 ? k / ( idx.length - 1 ) : 0.5;
				radius[ i ] = isFork ? 0.25 + 0.2 * clamp( ( raw[ i ] - 0.45 ) / 1.15, 0, 1 ) : EARTH_R * ( lo + ( hi - lo ) * ( c === 'rocky' ? Math.pow( q, 0.7 ) : q ) );

			} );

		}

		// orbit order: rocky ( by system order ), then gas, then ice giants; each orbit a gap clear of the last one's reach
		const rank = { rocky: 0, gas: 1, ice: 2 };
		const order = repos.map( ( r, i ) => i ).sort( ( x, y ) => rank[ cls[ x ] ] - rank[ cls[ y ] ] || x - y );
		order.forEach( ( i ) => {

			const ring = ringFor( repos[ i ], plan[ i ].surface, repoSeed( repos[ i ] ) );
			const reach = radius[ i ] * ( ring ? ring.outer : 1 );
			const need = ORBIT_GAP * ( prevReach + reach ) + ORBIT_CLEAR;
			const jitter = rand( repoSeed( repos[ i ] ), 1 ) * 0.15 * need;
			const floor = isFork ? Math.max( start, FORK_FLOOR ) : start;
			const r = Math.max( floor, prevR + need + jitter );
			plan[ i ].cls = cls[ i ];
			plan[ i ].radius = radius[ i ];
			plan[ i ].orbitRadius = r;
			prevR = r; prevReach = reach;

		} );

	} );

	const [ planets, forks ] = plans.map( ( group ) => group.map( ( p ) => p.orbitRadius ) );
	const outer = Math.max( start, ...planets, ...forks );
	const ring = Math.max( 90, outer + prevReach + 4.5 );
	return { planets, forks, inner: Math.min( ...planets, ...forks, outer ), outer, ratio: null, wormholes: [ ring, ring + 20 ] };

}

// a special body: look, size and orbit come from repo.fixed, not from the name and the system around it
function fixedParams( repo, seed ) {

	const f = repo.fixed, radius = f.earthRadii * EARTH_R;
	return {
		seed,
		surface: f.surface,
		archetype: f.surface,
		radius,
		cls: 'rocky',
		earthRadii: f.earthRadii,
		ring: false,
		ringInner: 0,
		ringOuter: 0,
		flags: f.variant << 9,
		reach: radius,
		orbitRadius: f.orbitRadius,
		orbitPhase: f.orbitPhase,
		orbitTilt: f.orbitTilt,
		hue: f.hue,
		variant: f.variant,
		frameCap: f.frameRadii * radius
	};

}

// count is the number of bodies of this kind (spreads the orbits); defaults match the live account.
// plan: { surface, hue } from planSystem(); without one the repo stands alone ( best archetype, hashed palette position ).
// orbit: the orbit's radius ( orbitLayout ); without one, the home ladder's
export function bodyParams( repo, index, kind, count, plan, orbit ) {

	const seed = repoSeed( repo );
	if ( repo.fixed ) return fixedParams( repo, seed );
	const isFork = kind === 'fork';
	const n = count || 15;

	const raw = rawScore( repo );
	const radius = plan?.radius ?? ( isFork ? 0.25 + 0.2 * clamp( ( raw - 0.45 ) / 1.15, 0, 1 ) : clamp( raw, 0.45, 1.6 ) );

	const orbitRadius = orbit ?? plan?.orbitRadius ?? ( isFork ? orbitLayout( HOME_LOGIN, 15, n ).forks[ index ] : orbitLayout( HOME_LOGIN, n ).planets[ index ] );

	const surface = plan ? plan.surface : surfaceFor( repo );
	const ring = ringFor( repo, surface, seed );
	const reach = radius * ( ring ? ring.outer : 1 );
	let orbitTilt;

	if ( isFork ) {

		orbitTilt = ( rand( seed, 2 ) * 2 - 1 ) * 0.6;

	} else {

		orbitTilt = ( rand( seed, 2 ) * 2 - 1 ) * 0.35;

		if ( orbitRadius < 26 || orbitRadius - reach < 24 ) {

			// Allow room above the disk for the entire body, including a giant's rings.
			const clear = Math.max( 3.2, reach + 1.6 );
			const minTilt = Math.max( 0.18, orbitRadius - reach < 22 ? Math.asin( Math.min( 1, clear / orbitRadius ) ) : 0 );
			if ( Math.abs( orbitTilt ) < minTilt ) orbitTilt = ( orbitTilt < 0 ? - 1 : 1 ) * minTilt;

		}

	}

	return {
		seed,
		surface,
		archetype: surface,
		radius,
		ring: !! ring,
		ringInner: ring ? ring.inner : 0,
		ringOuter: ring ? ring.outer : 0,
		flags: ( ring ? ring.flags : 0 ) | ( ( plan ? plan.variant : 0 ) << 9 ),
		reach,
		cls: plan?.cls ?? ( isFork ? 'fork' : 'rocky' ),
		earthRadii: radius / EARTH_R,
		orbitRadius,
		orbitPhase: rand( seed, 3 ) * TAU,
		orbitTilt,
		hue: plan ? plan.hue : rand( seed, 4 ),
		variant: plan ? plan.variant : 0
	};

}

// A moon is under a tenth of a giant's radius ( Titan is 0.04 of Saturn's ) and its orbits keep inside the planet's frame:
// the spacing stops growing with the planet past 1.5 units, and a ringed planet's moons start outside the ring.
export function moonParams( branchName, i, planetRadius, ringOuter = 0 ) {

	const seed = fnv1a( String( branchName ) );
	const u = rand( seed, 5 );
	const big = Math.min( planetRadius, 1.5 );

	return {
		seed,
		radius: Math.min( planetRadius * ( 0.12 + 0.1 * u ), 0.26 + 0.16 * u ),
		orbitRadius: Math.max( planetRadius * 2.2, planetRadius * ringOuter * 1.1 ) + 0.7 * big * i,
		phase: rand( seed, 6 ) * TAU
	};

}

// ---- the opening scene: a ringed gas giant, two small moons and a large wormhole far out in the home spacetime
//
// Seeded, not a repo. Laid out by where things sit in the first view: a local frame at the camera, right R = +x, up U = +y,
// forward F = -z ( the explore view's axis; the cockpit pitches its nose down by App's PROLOGUE_COCKPIT_PITCH so the same
// scene fills the windshield above the dashboard ). Each body is placed by its bearing ( yaw right, pitch up, in degrees )
// and distance from the camera. The giant fills the left of the view, low, seen a little above its ring plane so the ring
// sweeps across the frame; the wormhole sits right of centre, just above the ring; the hole itself, the only light out
// here, is a bright star at the upper right, beyond the giant, so the giant is backlit from the side: a fat crescent
// with its terminator facing the camera. Radii and distances in M. The whole path ( the drift, then the dive into the
// wormhole ) stays well clear of the giant, its ring and its moons.
export const PROLOGUE_LOGIN = '~opening'; // a pseudo-login: never a GitHub account ( a login cannot start with ~ )
const PROLOGUE_D = 100000; // distance of the camera's start from the hole: well beyond the home system's wormholes ( orbitLayout )
const DEG = Math.PI / 180;

// unit ( R, U, F ) vector of a bearing
function bearing( yaw, pitch ) {

	const y = yaw * DEG, p = pitch * DEG;
	return [ Math.sin( y ) * Math.cos( p ), Math.sin( p ), Math.cos( y ) * Math.cos( p ) ];

}

function ringFlags( inner, outer ) {

	const i = Math.round( ( inner - 1.4 ) / 0.4 * 15 ), j = Math.round( ( outer - 2.0 ) / 0.6 * 15 );
	return { inner: 1.4 + 0.4 * i / 15, outer: 2.0 + 0.6 * j / 15, flags: 1 | ( i << 1 ) | ( j << 5 ) };

}

export const PROLOGUE_LAYOUT = {
	hole: [ 40, 14 ], // bearing of the hole ( the light )
	giant: [ - 22, - 8, 130 ], // bearing and distance of the giant
	wormhole: [ 13, - 2, 300 ], // and of the wormhole
	look: [ - 2, 0 ] // the first view's axis
};

export function prologueParams() {

	const Lay = PROLOGUE_LAYOUT;
	// ( R, U, F ) -> world: R = +x, U = +y, F = -z; the camera sits PROLOGUE_D from the hole ( the origin ), opposite its bearing
	const world = ( r, u, f ) => [ r, u, - f ];
	const h = bearing( ...Lay.hole );
	const C = world( ... h.map( ( c ) => - PROLOGUE_D * c ) );
	const at = ( yaw, pitch, d ) => { const w = world( ... bearing( yaw, pitch ).map( ( c ) => d * c ) ); return [ C[ 0 ] + w[ 0 ], C[ 1 ] + w[ 1 ], C[ 2 ] + w[ 2 ] ]; };
	const camera = C;
	const giantR = 50;
	const ring = ringFlags( 1.5, 2.35 );
	const gSeed = fnv1a( 'opening/giant' );
	const giant = {
		name: 'Ringed giant', seed: gSeed, surface: 'gas', radius: giantR, position: at( ...Lay.giant ),
		flags: ring.flags | ( 1 << 9 ), // variant 1: the cream and gold bands
		ring: true, ringInner: ring.inner, ringOuter: ring.outer, reach: giantR * ring.outer, hue: 0.11
	};
	// moons in the planet's frame of World.focus ( offset r cos th, 0.25 r sin th, - r sin th ): small accents at either side of
	// the first view, both far off the path
	const moons = [
		{ name: 'Inner moon', seed: fnv1a( 'opening/moon-1' ), radius: 6, orbitRadius: 3.2 * giantR, phase: 2.5 }, // beyond the giant, far left
		{ name: 'Outer moon', seed: fnv1a( 'opening/moon-2' ), radius: 4, orbitRadius: 4.0 * giantR, phase: 0.3 } // right, past the wormhole
	];
	const wSeed = fnv1a( 'opening/wormhole' );
	const wormhole = { name: 'Wormhole', seed: wSeed, radius: 28, position: at( ...Lay.wormhole ), hue: 0.08, flags: 1 << 13 }; // flags bit 13: a portal to the home hole ( wider throat, disk-tinted )
	const look = at( ...Lay.look, 200 );
	return { login: PROLOGUE_LOGIN, giant, moons, wormhole, camera, look, lightRef: Math.hypot( ...giant.position ) };

}

// ---- the body at the centre of a system: a star, or for a stable 5 % of accounts ( and always the home account ) a black hole
//
// Size from the account's followers ( fw ), brightness from its deployed repos ( dp: GitHub Pages, a homepage or deployments,
// written into graph.json by the crawler; per repo `dep: 1` ). Both log-scaled. An account with no dp yet gets a modest default.
// A star's radius stays between STAR_R[ 0 ] and STAR_R[ 1 ] M: above the photon sphere ( 3 M, so the Kerr exterior the ship
// flies in stays sane down to the surface ) and well inside the nearest planet orbit ( about 12.8 M, less a planet and its ring ).
// A hole's mass is the unit of length ( M = 1 ), so its size shows in its accretion disk: the disk's outer radius follows
// fw, its brightness and light follow dp. The 5 % is a hash of the login: the same every visit and on every machine.
export const HOME_LOGIN = 'Ramnet-Lab';
export const HOLE_SHARE = 0.05;
export const STAR_R = [ 3.2, 7.5 ];
export const STAR_LUM = [ 0.45, 3.2 ]; // relative to the home disk's light ( 1 )
export const STAR_T = [ 3000, 11500 ]; // K: the dimmest red to the brightest blue-white
const LUM_DEFAULT = 1; // no deployment count known yet
const HOLE_DISK = [ 14, 30 ]; // M, outer radius of another account's disk ( home: 22 )

export function isHoleLogin( login ) {

	if ( login === HOME_LOGIN ) return true;
	return rand( fnv1a( 'centre:' + String( login ) ), 31 ) < HOLE_SHARE;

}

// deployed repos of an account: its dp, else the planets marked dep ( or with a homepage, for an account from the GitHub API ), else null
export function deployCount( account, planets ) {

	if ( account && Number.isFinite( account.dp ) ) return Math.max( 0, account.dp );
	if ( ! planets || ! planets.length ) return null;
	let known = false, n = 0;
	for ( const p of planets ) {

		if ( p.dep != null || p.homepage != null ) known = true;
		if ( p.dep || ( p.homepage && /^https?:\/\//.test( p.homepage ) ) ) n ++;

	}

	return known ? n : null;

}

// 0 .. 1 from a count on a log scale reaching 1 at `top`
const logUnit = ( n, top ) => clamp( Math.log10( 1 + Math.max( 0, n ) ) / Math.log10( 1 + top ), 0, 1 );

// { kind: 'star' | 'hole', login, fw, dp ( null when unknown ), radius ( star M; hole: its horizon ), lum, temp ( K ), diskOut, size ( 0 .. 1 ), bright ( 0 .. 1 ) }
export function centerOf( login, account, planets ) {

	const fw = account && Number.isFinite( account.fw ) ? Math.max( 0, account.fw ) : 0;
	const dp = deployCount( account, planets );
	const size = logUnit( fw, 300000 );
	const bright = dp === null ? null : logUnit( dp, 60 );
	const lum = bright === null ? LUM_DEFAULT : STAR_LUM[ 0 ] * Math.pow( STAR_LUM[ 1 ] / STAR_LUM[ 0 ], bright );
	const t = bright === null ? 0.3 : bright;
	const c = { login, fw, dp, size, bright: bright ?? 0.3, lum };

	if ( login === HOME_LOGIN ) return { ...c, kind: 'hole', home: true, lum: 1, diskOut: 22, temp: 0, radius: 0 };
	if ( isHoleLogin( login ) ) return { ...c, kind: 'hole', home: false, diskOut: HOLE_DISK[ 0 ] + ( HOLE_DISK[ 1 ] - HOLE_DISK[ 0 ] ) * size, temp: 0, radius: 0 };
	return {
		...c, kind: 'star', home: false,
		radius: STAR_R[ 0 ] + ( STAR_R[ 1 ] - STAR_R[ 0 ] ) * size,
		temp: STAR_T[ 0 ] * Math.pow( STAR_T[ 1 ] / STAR_T[ 0 ], Math.pow( t, 0.85 ) ),
		diskOut: 0
	};

}
