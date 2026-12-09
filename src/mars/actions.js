// The few things Mars may do when asked. A small model is not trusted to emit commands, so the request itself is read with plain
// patterns ( the same words every time give the same result ) and only these actions exist:
//   { type: 'select', name }   select a planet of the current system ( its card, the orbit target )
//   { type: 'course', name }   select it and lay in a course
//   { type: 'deselect' }       clear the selection
//   { type: 'transfer' }       start the orbit autopilot's transfer to the selected target
//   { type: 'stop' }           autopilot off
//   { type: 'hud', on }        the holo HUD on or off ( on: null toggles )
// The model is then told what was done, so his answer can confirm it.

const norm = ( s ) => String( s || '' ).toLowerCase().replace( /[^a-z0-9]+/g, '' );

// the planet a free-text name means: exact, then ignoring case and punctuation, then a unique prefix or containment
export function matchPlanet( text, names ) {

	const t = String( text || '' ).trim().replace( /^the\s+/i, '' ).replace( /^(planet|repo|repository|project)\s+/i, '' ).replace( /\s+(planet|repo|repository|project)$/i, '' ).replace( /[.!?,]+$/, '' ).trim();
	if ( ! t ) return null;
	const n = norm( t );
	if ( ! n ) return null;
	const exact = names.find( ( x ) => x === t ) || names.find( ( x ) => norm( x ) === n );
	if ( exact ) return exact;
	const pre = names.filter( ( x ) => norm( x ).startsWith( n ) );
	if ( pre.length === 1 ) return pre[ 0 ];
	if ( n.length >= 4 ) {

		const has = names.filter( ( x ) => norm( x ).includes( n ) );
		if ( has.length === 1 ) return has[ 0 ];

	}

	return null;

}

const SELECT = /^(?:please\s+)?(?:select|target|pick|choose|show(?:\s+me)?|focus(?:\s+on)?|highlight|zoom\s+(?:in\s+)?on)\s+(.+)$/i;
const COURSE = /^(?:please\s+)?(?:fly\s+(?:us\s+)?to|go\s+to|head\s+(?:for|to)|take\s+us\s+to|(?:set|lay\s+in)\s+(?:a\s+)?course\s+(?:for|to))\s+(.+)$/i;

// the actions a request asks for ( at most one ), given the names of the planets here and whether a target is set
export function parseRequest( text, { names = [], target = '' } = {} ) {

	const t = String( text || '' ).trim().replace( /^(?:mars|hey mars|ok mars|okay mars)[,:]?\s+/i, '' ).replace( /\s*(?:,?\s*please)?[.!?]*$/i, '' );
	if ( ! t ) return [];
	let m = t.match( COURSE );
	if ( m ) { const name = matchPlanet( m[ 1 ], names ); return name ? [ { type: 'course', name } ] : []; }
	m = t.match( SELECT );
	if ( m ) {

		if ( /^(?:nothing|none)$/i.test( m[ 1 ].trim() ) ) return [ { type: 'deselect' } ];
		const name = matchPlanet( m[ 1 ], names );
		if ( name ) return [ { type: 'select', name } ]; // else it may be "show the HUD": read on

	}

	if ( /^(?:clear|drop|cancel)\s+(?:the\s+)?(?:selection|target)$|^deselect$/i.test( t ) ) return [ { type: 'deselect' } ];
	if ( /\b(?:start|begin|engage|fly|do|execute|go)\b.*\btransfer\b|\bautopilot\b.*\b(?:on|engage|transfer|take\s+us)\b|^(?:engage|transfer)$/i.test( t ) && ! /\b(?:off|stop|cancel|disengage)\b/i.test( t ) ) return target ? [ { type: 'transfer' } ] : [];
	if ( /\b(?:autopilot|transfer)\b.*\b(?:off|stop|cancel|disengage)\b|\b(?:stop|cancel|disengage)\b.*\b(?:autopilot|transfer)\b/i.test( t ) ) return [ { type: 'stop' } ];
	const hud = t.match( /\b(?:holo(?:graphic)?\s*)?hud\b/i );
	if ( hud ) {

		if ( /\b(?:off|hide|disable)\b/i.test( t ) ) return [ { type: 'hud', on: false } ];
		if ( /\b(?:on|show|enable)\b/i.test( t ) ) return [ { type: 'hud', on: true } ];
		if ( /\btoggle\b|\bswitch\b/i.test( t ) ) return [ { type: 'hud', on: null } ];

	}

	return [];

}

// one line for the model ( and the offline reply ) about what was done
export function describe( a ) {

	switch ( a && a.type ) {

		case 'select': return `Selected the planet ${ a.name }.`;
		case 'course': return `Course laid in for ${ a.name }.`;
		case 'deselect': return 'Selection cleared.';
		case 'transfer': return 'Autopilot transfer to the target started.';
		case 'stop': return 'Autopilot off.';
		case 'hud': return a.on === false ? 'Holo HUD off.' : a.on === true ? 'Holo HUD on.' : 'Holo HUD toggled.';
		default: return '';

	}

}

// what Mars says when he has done it ( ok ) or cannot do it now
export function confirm( a, ok ) {

	if ( ! ok ) {

		switch ( a && a.type ) {

			case 'transfer': return 'I cannot fly a transfer right now. I need the pilot seat, flight, and a target.';
			case 'stop': return 'The autopilot is not on. Nothing to stop.';
			default: return 'I cannot do that right now.';

		}

	}

	switch ( a && a.type ) {

		case 'select': return `${ a.name } selected. It is on the screens.`;
		case 'course': return `Course laid in for ${ a.name }.`;
		case 'deselect': return 'Selection cleared.';
		case 'transfer': return 'Transfer started. Hands off the stick, I have it.';
		case 'stop': return 'Autopilot off. Your ship.';
		case 'hud': return a.on === false ? 'Holo HUD off. Cleaner glass.' : a.on === true ? 'Holo HUD on.' : 'Holo HUD toggled.';
		default: return 'Done.';

	}

}
