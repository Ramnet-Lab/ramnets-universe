// The orbital clock and the forward drive share levels. Comma and Period select a drive level, and Slash toggles orbital auto-warp.
//
// The warp a frame runs at is the one asked for, held down near what must not be skipped: an autopilot burn, its mid-course
// correction and its arrival, a planned node, a predicted encounter. Each of those caps the warp to the largest level that still
// leaves LOOK_S wall seconds before it, so the warp steps down level by level as it nears and is 1 when it comes. Auto-warp asks for
// the top level whenever the autopilot flies or a node is planned ( the caps bring it down in time ); without it the pilot's level
// is used, under the same caps. Thrust holds the warp to PHYSICS_WARP ( ShipFlight ).

import { WARP_LEVELS, PHYSICS_WARP } from '../ShipFlight.js';

export { WARP_LEVELS, PHYSICS_WARP };
export const LOOK_S = 3; // wall seconds of warned time before an event

// the largest level that keeps secs ( of world time at x1, i.e. proper M / timeRate ) at least LOOK_S wall seconds away
export function capFor( secs ) {

	if ( ! Number.isFinite( secs ) ) return Infinity;
	let best = 1;
	for ( const L of WARP_LEVELS ) if ( L * LOOK_S <= secs ) best = L;
	return best;

}

// ctx: { level ( asked ), auto, autopilot ( Autopilot ), flight, timeRate, nodeInS, encounterInS, thrusting, blocked }
// -> the warp to run at ( one of WARP_LEVELS )
export function warpFor( ctx ) {

	const f = ctx.flight;
	if ( ctx.blocked || ( f && f.state !== 'flying' ) ) return 1;
	const ap = ctx.autopilot;
	const flying = !! ( ap && ap.active );
	let w = ctx.auto && ( flying || Number.isFinite( ctx.nodeInS ) ) ? WARP_LEVELS[ WARP_LEVELS.length - 1 ] : ctx.level || 1;
	if ( flying && f ) {

		const tau = ap.nextEventTau( f );
		if ( tau != null ) w = Math.min( w, capFor( ( tau - f.s.tau ) / ctx.timeRate ) );

	}

	w = Math.min( w, capFor( ctx.nodeInS ), capFor( ctx.encounterInS ) );
	let out = 1;
	for ( const L of WARP_LEVELS ) if ( L <= w ) out = L;
	return ctx.thrusting ? Math.min( out, PHYSICS_WARP ) : out; // ( x4 under thrust is not one of the levels )

}

// A manual drive burn uses the forward key itself: the helm's minimum pulse and engine
// spool can outlast the key, but neither should keep the drive engaged after release.
export function driveLevelFor( level, held, command, nodeInS, encounterInS ) {

	if ( ! held || command.throttle <= 0 || command.afterburner ) return 1;
	return Math.min( level, capFor( nodeInS ), capFor( encounterInS ) );

}

// the next level up or down from the one asked for
export const stepLevel = ( level, dir ) => {

	const i = Math.max( 0, WARP_LEVELS.indexOf( level ) );
	return WARP_LEVELS[ Math.max( 0, Math.min( WARP_LEVELS.length - 1, i + dir ) ) ];

};
