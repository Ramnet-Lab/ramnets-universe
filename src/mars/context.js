// What Mars knows when he answers: a small snapshot of the live app, taken fresh for every turn, and the few lines of text it
// becomes in his system prompt. Kept short on purpose: a small model reads it on every reply, and every token costs time.
// snapshot( app ) reads the app; facts( snap ) is pure, so the tests feed it a plain object.

const MAX_REPOS = 24;
const MAX_DESC = 160;

const num = ( v ) => ( typeof v === 'number' && Number.isFinite( v ) ? v : null );
const str = ( v, max = MAX_DESC ) => ( typeof v === 'string' ? v.replace( /\s+/g, ' ' ).trim().slice( 0, max ) : '' );

// the app's live state as plain data ( no references kept ). home: the home account's login
export const DEFAULT_CRAFT = 'Asterline 07';
const CRAFT_NAMES = { asterline: DEFAULT_CRAFT, ranger: 'Ranger' };

export function snapshot( app, { home = '' } = {} ) {

	const s = { craft: DEFAULT_CRAFT, system: '', home: false, repos: [], repoInfo: {}, repoCount: 0, selected: null, ship: null, orbit: null, target: '', autopilot: '', course: '', galaxy: null, hud: null, mode: '', walking: false };
	if ( ! app ) return s;
	try {

		// the ship being flown ( src/ranger/shipChoice.js )
		s.craft = CRAFT_NAMES[ app.shipChoice && app.shipChoice.current ] || DEFAULT_CRAFT;
		const w = app.world || {};
		s.system = str( w.login, 40 );
		s.home = !! home && s.system === home && ! w.isPrologue;
		const list = typeof app._repoList === 'function' ? app._repoList() : [];
		s.repoCount = list.length;
		s.repos = list.slice( 0, MAX_REPOS ).map( ( r ) => str( r.name, 60 ) ).filter( Boolean );
		// every planet's card, for a question that names one ( not printed in the facts unless asked about )
		s.repoInfo = {};
		for ( const r of list.slice( 0, 200 ) ) {

			const p = s.home && app.projects ? app.projects.get( r.name ) : null;
			s.repoInfo[ r.name ] = p && p.classified ? { classified: true } : {
				desc: str( p && p.desc ? p.desc : r.description ), status: str( p && p.status, 40 ), language: str( r.language, 30 ), stars: num( r.stars ) || 0,
				stack: p && Array.isArray( p.stack ) ? p.stack.filter( ( x ) => typeof x === 'string' ).slice( 0, 6 ) : [],
			};

		}
		const name = app._cardName || ( app.selected >= 0 && w.bodies && w.bodies[ app.selected ] && typeof app._bodyName === 'function' ? app._bodyName( w.bodies[ app.selected ] ) : '' );
		if ( name ) {

			const p = s.home && app.projects ? app.projects.get( name ) : null;
			const r = list.find( ( x ) => x.name === name ) || {};
			if ( p && p.classified ) s.selected = { name, classified: true };
			else s.selected = {
				name: str( p && p.name ? p.name : name, 60 ),
				desc: str( p && p.desc ? p.desc : r.description ),
				status: str( p && p.status, 40 ),
				stack: p && Array.isArray( p.stack ) ? p.stack.filter( ( x ) => typeof x === 'string' ).slice( 0, 6 ) : [],
				language: str( r.language, 30 ),
				stars: num( r.stars ) || 0,
			};

		}

		const f = app.flight;
		if ( f ) s.ship = { speedC: num( f.speedC ), r: num( f.radiusM ), horizon: num( f.rHorizon ), state: str( f.state, 20 ) };
		const v = app.orbit && app.orbit.view;
		if ( v && v.orbit ) s.orbit = { pe: num( v.orbit.rPeri ), ap: num( v.orbit.rApo ), e: num( v.orbit.ecc ), fate: str( v.orbit.fate, 20 ) };
		if ( v && v.target ) s.target = str( v.target.name, 60 );
		else if ( app.orbit && app.orbit.target ) s.target = str( app.orbit.target.name, 60 );
		if ( v && v.autopilot ) s.autopilot = str( v.autopilot.text || v.autopilot.kind, 80 );
		s.course = str( app.course, 60 );
		const g = app.galaxy;
		if ( g ) s.galaxy = num( g.total ) || ( g.accounts ? g.accounts.size : null );
		s.hud = !! app.holoOn;
		s.mode = str( app.mode, 20 );
		s.walking = !! ( app.cockpit && app.cockpit.walking );

	} catch { /* a half-built app: what was read so far */ }

	return s;

}

const fx = ( v, d = 1 ) => ( v === null ? '?' : v.toFixed( d ) );

// the snapshot as short "FACTS" lines for the system prompt
export function facts( s, { about = '' } = {} ) {

	const L = [];
	if ( s.system ) L.push( `System: ${ s.system }${ s.home ? ' (home system, the owner\'s own GitHub account)' : ' (a GitHub account we visited)' }, ${ s.repoCount } repositories, shown as planets.` );
	if ( s.repos.length ) L.push( `Planets (repositories): ${ s.repos.join( ', ' ) }${ s.repoCount > s.repos.length ? `, and ${ s.repoCount - s.repos.length } more` : '' }.` );
	if ( s.selected ) {

		const p = s.selected;
		if ( p.classified ) L.push( `Selected planet: ${ p.name }. Its project file is classified.` );
		else {

			let t = `Selected planet: ${ p.name }.`;
			if ( p.desc ) t += ` About: ${ p.desc }${ /[.!?]$/.test( p.desc ) ? '' : '.' }`;
			if ( p.stack.length ) t += ` Stack: ${ p.stack.join( ', ' ) }.`;
			else if ( p.language ) t += ` Language: ${ p.language }.`;
			if ( p.status ) t += ` Status: ${ p.status }.`;
			if ( p.stars ) t += ` ${ p.stars } stars.`;
			L.push( t );

		}

	} else L.push( 'Selected planet: none.' );
	const ab = about && s.repoInfo && s.repoInfo[ about ];
	if ( ab && ! ( s.selected && s.selected.name === about ) ) L.push( ab.classified ? `Planet ${ about }: classified.` : `Planet ${ about }: ${ ab.desc || 'no description'}${ ab.language ? `, ${ ab.language }` : '' }.` );

	if ( s.ship && s.ship.speedC !== null ) L.push( `Ship: speed ${ fx( s.ship.speedC, 2 ) } c, ${ fx( s.ship.r ) } M from the black hole (horizon at ${ fx( s.ship.horizon, 2 ) } M).` );
	if ( s.orbit ) L.push( `Orbit: periapsis ${ fx( s.orbit.pe ) } M, apoapsis ${ Number.isFinite( s.orbit.ap ) ? fx( s.orbit.ap ) + ' M' : 'none (unbound)' }, eccentricity ${ fx( s.orbit.e, 2 ) }${ s.orbit.fate && s.orbit.fate !== 'bound' ? `, fate: ${ s.orbit.fate }` : '' }.` );
	L.push( `Target: ${ s.target || 'none' }. Autopilot: ${ s.autopilot || 'off' }.${ s.course ? ` Course laid in for ${ s.course }.` : '' }` );
	if ( s.galaxy ) L.push( `Galaxy: ${ s.galaxy } systems (GitHub accounts) charted.` );
	L.push( `Holo HUD: ${ s.hud ? 'on' : 'off' }.${ s.walking ? ' The pilot is out of the seat, walking the cabin.' : '' }` );
	return L.join( '\n' );

}
