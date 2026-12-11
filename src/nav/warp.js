// Warp stops: the time warp the situation allows. Our time warp ( src/flight/orbit/warp.js ) already steps down before the autopilot's
// burns and a predicted encounter; this adds ghzgod's stops near planets: 1x when the hole is close ( r under 3 horizon radii ), when a
// sphere-of-influence change, an impact or the strong field ( 'inner' ) is within the next few frames, or while a navigation node's burn
// is near or under way.
const FRAME = 1 / 30; // s: the longest frame the lead allows for
const LEAD_M = 6; // M of proper time of margin on top of the frames
const STOPS = new Set( [ 'soi-in', 'soi-out', 'impact', 'inner' ] );

// warp: the level about to run; events: the prediction's, with tau ( proper time, M ); burn: { start, end } of the node's burn as taus, or null
export function warpAllowed( { warp, r, rHorizon, events, tau, burn, timeRate } ) {

	if ( warp <= 1 ) return warp;
	if ( r < 3 * rHorizon ) return 1;
	const lead = 4 * FRAME * timeRate * warp + LEAD_M;
	if ( burn && burn.start - tau < lead && burn.end > tau - 1e-9 ) return 1;
	for ( const e of events || [] ) if ( STOPS.has( e.kind ) && e.tau - tau < lead && e.tau > tau - 1e-9 ) return 1;
	return warp;

}
