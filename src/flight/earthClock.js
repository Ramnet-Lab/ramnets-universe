// Both faces start at the pilot's local time of day. Earth gains the integral of dt/dτ minus one over the ship's elapsed
// time. Keep that lead across flight resets and view changes. Time warp advances both clocks together.

export const secondsOfDay = ( date = new Date() ) => date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;

export class EarthClock {

	constructor( date = new Date() ) {

		this.day0 = date.getTime() - 1000 * secondsOfDay( date );
		this.warpLead = 0; // Extra ship seconds accumulated under time warp.
		this.lead = 0; // seconds Earth is ahead of the ship clock: grows by dt ( dtdtau - 1 ) per frame, so the two tick in step while dtdtau is 1
		this.ratio = 1;

	}

	// the ship clock as seconds since the load day's midnight ( keeps counting past 24 h like the Earth clock does, so the two compare )
	ship( date = Date.now() ) {

		return ( Number( date ) - this.day0 ) / 1000 + this.warpLead;

	}

	// Earth = the load-time reading plus every frame's wall dt x dtdtau = the ship clock plus the accumulated lead
	earth( date = Date.now() ) {

		return this.ship( date ) + this.lead;

	}

	advance( dtWall, dtdtau, warp = 1 ) {

		const k = Number.isFinite( dtdtau ) ? Math.max( 0, dtdtau ) : 1;
		this.ratio = k;
		const dt = Number.isFinite( dtWall ) ? Math.max( 0, dtWall ) : 0;
		const w = Number.isFinite( warp ) ? Math.max( 1, warp ) : 1;
		this.warpLead += dt * ( w - 1 );
		this.lead += dt * w * ( k - 1 );

	}

}

// 872 -> "00:14:32"; past a day "1d 01:01:01". The time-of-day face of both clocks ( whole seconds )
export function formatTod( seconds ) {

	const p2 = ( v ) => String( v ).padStart( 2, '0' );
	const s = Math.max( 0, Math.floor( seconds || 0 ) );
	const d = Math.floor( s / 86400 );
	return ( d > 0 ? `${ d }d ` : '' ) + `${ p2( Math.floor( s / 3600 ) % 24 ) }:${ p2( Math.floor( s / 60 ) % 60 ) }:${ p2( s % 60 ) }`;

}

// the Earth / ship rate as the label shows it: "x12.4", "x1.00", "x120"
export function formatRatio( k ) {

	const v = Number.isFinite( k ) ? Math.max( 0, k ) : 1;
	return 'x' + ( v >= 100 ? v.toFixed( 0 ) : v >= 10 ? v.toFixed( 1 ) : v.toFixed( 2 ) );

}
