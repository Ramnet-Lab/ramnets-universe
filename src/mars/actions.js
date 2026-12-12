// The few things Mars may do when asked. A small model is not trusted to emit commands, so the request itself is read with plain
// patterns ( the same words every time give the same result ) and only these actions exist:
//   { type: 'select', name }   select a planet of the current system ( its card, the orbit target )
//   { type: 'course', name }   select it and lay in a course
//   { type: 'deselect' }       clear the selection
//   { type: 'transfer' }       start the orbit autopilot's transfer to the selected target
//   { type: 'stop' }           autopilot off
//   { type: 'hud', on }        the holo HUD on or off ( on: null toggles )
//   { type: 'walk', what, spot } Mars on his feet ( src/mars/MarsBody.js ): what is come | follow | stay | roam | dock | goto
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

// places on the ship Mars can walk to ( MarsBody SPOTS ), by the words people use for them
const SPOT_WORDS = [
	[ 'portWindow', /^(?:the\s+)?port\s+(?:side\s+)?window$/i ],
	[ 'window', /^(?:the\s+)?(?:starboard\s+(?:side\s+)?)?window$/i ],
	[ 'bow', /^(?:the\s+)?(?:bow|front(?:\s+window)?|nose)$/i ],
	[ 'science', /^(?:the\s+)?science(?:\s+(?:desk|station|console))?$/i ],
	[ 'browser', /^(?:the\s+)?(?:holo\s*)?browser(?:\s+desk)?$/i ],
	[ 'chart', /^(?:the\s+)?(?:chart|holo\s*table|chart\s+table|map\s+table)$/i ],
	[ 'orrery', /^(?:the\s+)?orrery$/i ],
	[ 'lounge', /^(?:the\s+)?(?:crew\s+)?lounge$/i ],
	[ 'systems', /^(?:the\s+)?systems(?:\s+room)?$/i ],
	[ 'quarters', /^(?:the\s+)?(?:crew(?:'s)?\s+)?(?:quarters|cabins?|bunks?|bunk\s*room|berths?)$/i ],
	[ 'mess', /^(?:the\s+)?(?:mess(?:\s+hall)?|galley|kitchen|canteen|dining\s+room)$/i ],
	[ 'engineering', /^(?:the\s+)?(?:engin(?:eering|e\s+room)|reactor(?:\s+room)?)$/i ],
	// "aft" is a key of its own, shared by both ships: the Ranger's aft hatch, and on the Asterline engineering, which took in the old
	// aft common room ( MarsBody maps it there )
	[ 'aft', /^(?:the\s+)?aft(?:\s+common)?(?:\s+(?:room|hatch|end))?$/i ],
];
export const spotOf = ( text ) => { const t = String( text || '' ).trim(); const e = SPOT_WORDS.find( ( [ , re ] ) => re.test( t ) ); return e ? e[ 0 ] : null; };
const SPOT_LABEL = { portWindow: 'the port window', window: 'the starboard window', bow: 'the bow', science: 'the science desk', browser: 'the browser desk', chart: 'the chart table', orrery: 'the orrery', lounge: 'the lounge', quarters: 'the crew quarters', systems: 'the systems room', mess: 'the mess', engineering: 'engineering', aft: 'the aft end' };

function walkRequest( t ) {

	if ( /^(?:come\s+(?:here|over(?:\s+here)?|to\s+me)|over\s+here|here\s+boy|get\s+over\s+here)$/i.test( t ) ) return { type: 'walk', what: 'come' };
	if ( /^(?:follow\s+me|come\s+with\s+me|walk\s+with\s+me|heel)$/i.test( t ) ) return { type: 'walk', what: 'follow' };
	if ( /^(?:stay(?:\s+(?:here|there|put))?|stop\s+(?:walking|following(?:\s+me)?)|wait(?:\s+(?:here|there))?|hold\s+(?:still|on))$/i.test( t ) ) return { type: 'walk', what: 'stay' };
	if ( /^(?:(?:go\s+)?(?:back\s+)?(?:to\s+)?(?:your\s+)?(?:dock|station|post|spot)|dock(?:\s+yourself)?|go\s+home|return\s+to\s+(?:your\s+)?(?:dock|post|station))$/i.test( t ) ) return { type: 'walk', what: 'dock' };
	if ( /^(?:wander(?:\s+(?:around|about))?|roam(?:\s+(?:around|about))?|(?:go\s+)?(?:have\s+a\s+|take\s+a\s+)?(?:look|walk)\s+around|stretch\s+your\s+legs|go\s+for\s+a\s+walk)$/i.test( t ) ) return { type: 'walk', what: 'roam' };
	const m = t.match( /^(?:go|walk|head|move)\s+(?:over\s+)?(?:to|over\s+to)\s+(.+)$/i );
	const spot = m && spotOf( m[ 1 ] );
	return spot ? { type: 'walk', what: 'goto', spot } : null;

}

// the actions a request asks for ( at most one ), given the names of the planets here and whether a target is set
export function parseRequest( text, { names = [], target = '' } = {} ) {

	const t = String( text || '' ).trim().replace( /^(?:mars|hey mars|ok mars|okay mars)[,:]?\s+/i, '' ).replace( /\s*(?:,?\s*please)?[.!?]*$/i, '' );
	if ( ! t ) return [];
	const w = walkRequest( t ); // ship places before planets: "go to the lounge" is a walk
	if ( w ) return [ w ];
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
		case 'walk': return { come: 'Walking over to the pilot.', follow: 'Following the pilot.', stay: 'Standing still.', roam: 'Wandering the ship.', dock: 'Walking back to the dock.', goto: `Walking to ${ SPOT_LABEL[ a.spot ] || a.spot }.` }[ a.what ] || '';
		default: return '';

	}

}

// what Mars says when he has done it ( ok ) or cannot do it now
export function confirm( a, ok ) {

	if ( ! ok ) {

		switch ( a && a.type ) {

			case 'transfer': return 'I cannot fly a transfer right now. I need the pilot seat, flight, and a target.';
			case 'stop': return 'The autopilot is not on. Nothing to stop.';
			case 'walk': return a.what === 'dock' ? 'Already docked.' : 'I cannot find a way there from here.';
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
		case 'walk': return { come: 'On my way.', follow: 'Right behind you.', stay: 'Staying put.', roam: 'I will have a look around.', dock: 'Heading back to my dock.', goto: `Going to ${ SPOT_LABEL[ a.spot ] || a.spot }.` }[ a.what ] || 'Done.';
		default: return 'Done.';

	}

}
