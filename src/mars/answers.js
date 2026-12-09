// Questions about the ship's live numbers get an exact answer from the snapshot, without the language model: a model this small
// misreads units ( "12 M" became "12 million kilometers" in testing ) and makes up the rest. Anything else goes to the model.
// quickAnswer( question, snap ) returns the answer, or null.
import { matchPlanet } from './actions.js';

const f1 = ( v ) => ( Number.isFinite( v ) ? ( Math.abs( v ) >= 100 ? v.toFixed( 0 ) : v.toFixed( 1 ) ) : '?' );
const f2 = ( v ) => ( Number.isFinite( v ) ? v.toFixed( 2 ) : '?' );
const pick = ( arr, seed ) => arr[ Math.abs( seed ) % arr.length ];

// a planet named in the question, if any ( "tell me about kerr-notes", "what is dotfiles" )
export function planetIn( q, names ) {

	const words = String( q ).toLowerCase().replace( /[?!.,]/g, ' ' ).split( /\s+/ ).filter( Boolean );
	// the longest run of words that names a planet
	for ( let n = Math.min( 4, words.length ); n >= 1; n -- ) {

		for ( let i = 0; i + n <= words.length; i ++ ) {

			const run = words.slice( i, i + n ).join( ' ' );
			if ( run.length < 3 || /^(the|this|that|what|about|planet|project|repo|selected|our|ship|mars)$/.test( run ) ) continue;
			const hit = matchPlanet( run, names );
			if ( hit ) return hit;

		}

	}

	return null;

}

function describePlanet( name, info, selected ) {

	if ( ! info ) return null;
	if ( info.classified ) return `${ name }? Classified. Even I am not cleared for that one.`;
	const bits = [];
	if ( info.desc ) bits.push( `${ name }: ${ info.desc.replace( /[.!?]?$/, '.' ) }` );
	else bits.push( `${ name } has no description on file.` );
	if ( info.stack && info.stack.length ) bits.push( `Built with ${ info.stack.slice( 0, 4 ).join( ', ' ) }.` );
	else if ( info.language ) bits.push( `Written in ${ info.language }.` );
	if ( info.status ) bits.push( `Status: ${ info.status }.` );
	else if ( ! selected && info.stars ) bits.push( `${ info.stars } stars.` );
	return bits.slice( 0, 3 ).join( ' ' );

}

export function quickAnswer( question, s ) {

	const q = String( question || '' ).toLowerCase().replace( /\s+/g, ' ' ).trim();
	if ( ! q || ! s ) return null;
	const seed = q.length;
	const ship = s.ship || {}, o = s.orbit;
	const ask = /\?$|^(what|where|how|which|who|is|are|do|does|did|can|tell|give|list|name|show me what)\b/.test( q );
	if ( ! ask ) return null;

	// a named planet: its card
	const names = s.repos || [];
	const named = planetIn( q, names );
	if ( named && /\b(about|what is|what's|tell me|describe|info|do(es)?)\b/.test( q ) ) {

		const info = ( s.repoInfo && s.repoInfo[ named ] ) || ( s.selected && s.selected.name === named ? s.selected : null );
		const a = describePlanet( named, info, s.selected && s.selected.name === named );
		if ( a ) return a;

	}

	if ( /\bwho (wrote|made|built|created|owns|coded|started)\b/.test( q ) && s.system ) return `${ named ? named + ' lives' : 'Everything here lives' } in the ${ s.system } GitHub account. Who typed which line, my records do not say.`;

	if ( /\b(selected|this|current) (planet|project|repo|repository)\b|\bwhat (is|am i) (selected|looking at)\b/.test( q ) ) {

		if ( ! s.selected ) return 'Nothing selected. Click a planet, or pick one on the WORLDS screen.';
		return describePlanet( s.selected.name, s.selected, true );

	}

	if ( /\b(how fast|speed|velocity)\b/.test( q ) && Number.isFinite( ship.speedC ) ) {

		const v = ship.speedC;
		return `${ f2( v ) } c. ${ v < 0.05 ? 'Practically parked.' : v < 0.3 ? pick( [ 'Comfortable.', 'Brisk, not reckless.' ], seed ) : v < 0.7 ? pick( [ 'Quick. I approve, cautiously.', 'Fast enough to matter.' ], seed ) : 'Very fast. Relativity is paying attention.' }`;

	}

	if ( /\bperiapsis|\bperiapse|\blowest point|\bclosest (point|approach to the (black )?hole)/.test( q ) && o ) return `Periapsis ${ f1( o.pe ) } M${ Number.isFinite( ship.horizon ) ? `, the horizon is at ${ f2( ship.horizon ) } M` : '' }. ${ o.pe < 6 ? 'Closer than I like.' : 'Comfortable margin.' }`;
	if ( /\bapoapsis|\bapoapse|\bhighest point|\bfarthest point/.test( q ) && o ) return Number.isFinite( o.ap ) ? `Apoapsis ${ f1( o.ap ) } M.` : 'No apoapsis. This orbit is unbound: we are leaving.';
	if ( /\beccentric/.test( q ) && o ) return `Eccentricity ${ f2( o.e ) }. ${ o.e < 0.1 ? 'Nearly circular.' : o.e < 0.6 ? 'An honest ellipse.' : o.e < 1 ? 'A long, thin ellipse.' : 'Not an ellipse at all.' }`;
	if ( /\b(our|the) orbit\b|\borbit (like|look)/.test( q ) && o ) return Number.isFinite( o.ap ) ? `Periapsis ${ f1( o.pe ) } M, apoapsis ${ f1( o.ap ) } M, eccentricity ${ f2( o.e ) }.${ o.fate && o.fate !== 'bound' ? ` Fate: ${ o.fate }.` : '' }` : `Periapsis ${ f1( o.pe ) } M and no apoapsis: unbound${ o.fate ? `, ${ o.fate }` : '' }.`;
	if ( /\b(how far|distance|radius|how close)\b/.test( q ) && Number.isFinite( ship.r ) ) return `${ f1( ship.r ) } M from the black hole${ Number.isFinite( ship.horizon ) ? `; the horizon is at ${ f2( ship.horizon ) } M` : '' }.`;
	if ( /\bautopilot\b/.test( q ) ) return s.autopilot ? `Autopilot is on: ${ s.autopilot.replace( /[.!?]?$/, '.' ) }` : `Autopilot is off.${ s.target ? ` Say "start the transfer" and I will fly us to ${ s.target }.` : '' }`;
	if ( /\btarget\b/.test( q ) ) return s.target ? `Target: ${ s.target }.` : 'No target. Select a planet first.';
	if ( /\bhow many\b.*\b(systems|accounts|galax)|\bgalaxy\b.*\b(big|size|large)|\bsize of the galaxy\b/.test( q ) ) return s.galaxy ? `${ s.galaxy } systems charted, one per GitHub account.` : 'The galaxy chart has not loaded yet.';
	if ( /\bhow many\b.*\b(planets|repos|repositories|projects)\b/.test( q ) ) return `${ s.repoCount } planets in ${ s.system || 'this system' }, one per repository.`;
	if ( /\b(list|which|what|name)\b.*\b(planets|repos|repositories)\b/.test( q ) && names.length ) return `${ names.slice( 0, 8 ).join( ', ' ) }${ s.repoCount > 8 ? `, and ${ s.repoCount - 8 } more` : '' }.`;
	if ( /\bwhere are we\b|\bwhat system\b|\bwhich system\b|\bwhere am i\b/.test( q ) && s.system ) return `${ s.system }${ s.home ? ', the home system' : '' }. ${ Number.isFinite( ship.r ) ? `${ f1( ship.r ) } M from the black hole.` : '' }`.trim();
	return null;

}
