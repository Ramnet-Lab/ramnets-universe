// Three two-tier bunks stand side by side against the forward bulkhead, pillow ends to the wall, with a metre's walkway between
// each pair. side: which way the ladder faces ( +1 inboard, -1 outboard ), so the ladders open onto the walkways.
const BUNKS = [ { x: -5.26, z: 6.88, side: -1 }, { x: -7.67, z: 6.88, side: 1 }, { x: -9.89, z: 6.88, side: 1 } ];
const LEVELS = [ -0.54, 0.54 ]; // Mattress centres in hull metres.
// The wardrobe and the media wall share the inboard bulkhead ( its face at x -4.67 ), forward of the door's approach.
const WALL = -4.67;
const LOCKERS = { x: WALL - 0.30, z: 11.20, hx: 0.30, hz: 0.75 };
const MEDIA = { x: WALL - 0.225, z: 9.325, hx: 0.225, hz: 1.025 };
const TV = { x: WALL - 0.085, y: 0.25, z: 9.15, hw: 0.83, hh: 0.465 }; // the picture's centre and half sizes ( 1.66 x 0.93 m, 75 in )
const CONSOLE_Z = 10.29; // the games console stands upright on the media console, clear of the screen's end and below it
const BEAN = { x: -8.35, z: 10.3 };
// The throw rug's top face ( hull metres ): the fabrics shader draws its border and pattern to this rectangle.
export const RUG = { x: -7.3, z: 10.35, hx: 1.2, hz: 0.85 };

const bunkPoint = ( { x, z, side }, length, y, width ) => [ x + side * width, y, z + length ];
const footprints = [
	...BUNKS.map( bunk => {

		const [ xa, , za ] = bunkPoint( bunk, -1.05, 0, -0.51 ), [ xb, , zb ] = bunkPoint( bunk, 1.05, 0, 0.70 );
		return [ Math.min( xa, xb ), Math.min( za, zb ), Math.max( xa, xb ), Math.max( za, zb ) ];

	} ),
	...[ LOCKERS, { ...MEDIA, hx: MEDIA.hx + 0.02 }, { x: BEAN.x, z: BEAN.z, hx: 0.56, hz: 0.53 } ].map( ( { x, z, hx, hz } ) => [ x - hx, z - hz, x + hx, z + hz ] ),
	[ WALL - 0.12, TV.z - 0.89, WALL, TV.z + 0.89 ], // the screen on its wall bracket
];

// The TV is switched on: an original sunset over a calm sea, drawn as coloured triangles in the props' emitter draw
// ( BridgeProps leds: unlit, linear colour per vertex ). Each triangle faces into the room ( -x ). Kept dim so it reads as a lit
// screen in a dark bezel; only the sun runs hot. The games console's two blue edge lights ride along.
export const TV_PICTURE = ( () => {

	const out = [];
	const at = ( u, v, d = 0 ) => [ TV.x - 0.002 - d, TV.y + v, TV.z + u ];
	// wind every triangle so its face looks along -x
	const dim = col => col.map( v => v * 0.28 ); // the picture's exposure: the emitters' gain would otherwise wash it out
	const tri = ( a, b, c, ca, cb = ca, cc = ca ) => {

		[ ca, cb, cc ] = [ ca, cb, cc ].map( dim );
		const cross = ( b[ 2 ] - a[ 2 ] ) * ( c[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( c[ 2 ] - a[ 2 ] );
		out.push( cross > 0 ? { p: [ a, b, c ], c: [ ca, cb, cc ] } : { p: [ a, c, b ], c: [ ca, cc, cb ] } );

	};
	const quad = ( u0, v0, u1, v1, bottom, top, d = 0 ) => {

		tri( at( u0, v0, d ), at( u1, v0, d ), at( u1, v1, d ), bottom, bottom, top );
		tri( at( u0, v0, d ), at( u1, v1, d ), at( u0, v1, d ), bottom, top, top );

	};
	const { hw, hh } = TV, horizon = -0.06;
	const zenith = [ 0.02, 0.03, 0.15 ], dusk = [ 0.28, 0.07, 0.20 ], glow = [ 0.80, 0.28, 0.06 ];
	quad( -hw, 0.20, hw, hh, dusk, zenith );
	quad( -hw, horizon, hw, 0.20, glow, dusk );
	quad( -hw, -hh, hw, horizon, [ 0.025, 0.03, 0.08 ], [ 0.36, 0.15, 0.08 ] );
	// the sun just clear of the horizon, and its path broken on the water
	const sun = [ 0.26, 0.05 ], r = 0.085;
	for ( let i = 0; i < 12; i ++ ) {

		const t0 = i / 12 * Math.PI * 2, t1 = ( i + 1 ) / 12 * Math.PI * 2;
		tri( at( ...sun, 0.002 ), at( sun[ 0 ] + r * Math.cos( t0 ), sun[ 1 ] + r * Math.sin( t0 ), 0.002 ),
			at( sun[ 0 ] + r * Math.cos( t1 ), sun[ 1 ] + r * Math.sin( t1 ), 0.002 ), [ 1.8, 1.3, 0.7 ], [ 1.3, 0.55, 0.12 ], [ 1.3, 0.55, 0.12 ] );

	}
	for ( const [ v, w ] of [ [ -0.09, 0.07 ], [ -0.15, 0.09 ], [ -0.23, 0.12 ], [ -0.33, 0.15 ] ] ) {

		const k = 1 - ( -0.09 - v ) * 2;
		quad( sun[ 0 ] - w, v - 0.012, sun[ 0 ] + w, v + 0.012, [ 0.9 * k, 0.4 * k, 0.12 * k ], [ 0.9 * k, 0.4 * k, 0.12 * k ], 0.002 );

	}
	// a dark headland on the left, and a further ridge in haze behind it
	const ridge = ( pts, col, d ) => {

		for ( let i = 0; i + 1 < pts.length; i ++ ) {

			const [ u0, v0 ] = pts[ i ], [ u1, v1 ] = pts[ i + 1 ];
			tri( at( u0, horizon - 0.004, d ), at( u1, horizon - 0.004, d ), at( u1, v1, d ), col );
			tri( at( u0, horizon - 0.004, d ), at( u1, v1, d ), at( u0, v0, d ), col );

		}

	};
	ridge( [ [ -0.45, horizon ], [ -0.2, 0.02 ], [ 0.0, 0.0 ], [ 0.16, horizon ] ], [ 0.16, 0.07, 0.12 ], 0.003 );
	ridge( [ [ -hw, 0.17 ], [ -0.66, 0.22 ], [ -0.52, 0.10 ], [ -0.38, 0.12 ], [ -0.16, horizon ] ], [ 0.012, 0.012, 0.03 ], 0.004 );
	for ( const [ u, v ] of [ [ -0.55, 0.40 ], [ -0.21, 0.33 ], [ 0.05, 0.42 ], [ 0.47, 0.36 ], [ 0.70, 0.43 ] ] ) {

		tri( at( u - 0.004, v - 0.004, 0.002 ), at( u + 0.004, v - 0.004, 0.002 ), at( u, v + 0.005, 0.002 ), [ 0.5, 0.5, 0.6 ] );

	}
	// the games console's light bars, down the seams between its white panels and black core
	for ( const dz of [ -0.037, 0.037 ] ) {

		const x = WALL - 0.225 - 0.123, z = CONSOLE_Z + dz;
		tri( [ x, -0.40, z - 0.002 ], [ x, -0.40, z + 0.002 ], [ x, -0.10, z + 0.002 ], [ 0.15, 0.4, 1.8 ] );
		tri( [ x, -0.40, z - 0.002 ], [ x, -0.10, z + 0.002 ], [ x, -0.10, z - 0.002 ], [ 0.15, 0.4, 1.8 ] );

	}
	return out;

} )();

export const QUARTERS = {
	// Grown by the body radius, but cut at the room's own walls ( the forward bulkhead and the inboard wall already stop a walker ).
	walk: footprints.map( ( [ x0, z0, x1, z1 ] ) => [ x0 - 0.23, Math.max( 5.8, z0 - 0.23 ), Math.min( -4.6, x1 + 0.23 ), z1 + 0.23 ] ),
	// The shades are on the headboards, so these lights only supply the spill from their lenses. The TV adds a cool wash.
	lights: [
		...BUNKS.flatMap( bunk => LEVELS.map( y => ( {
			a: bunkPoint( bunk, -0.88, y + 0.455, -0.23 ), b: bunkPoint( bunk, -0.88, y + 0.455, 0.05 ),
			col: [ 1.0, 0.77, 0.53 ], k: 0.32, glow: true,
		} ) ) ),
		{ a: [ TV.x - 0.15, TV.y, TV.z - 0.5 ], b: [ TV.x - 0.15, TV.y, TV.z + 0.5 ], col: [ 0.55, 0.45, 0.6 ], k: 0.22, glow: true },
	],
};

function buildBunks( { frame, wall, lights, lamps, uph, beam, V3, CAB }, bunk ) {

	const at = ( l, y, w ) => V3( ...bunkPoint( bunk, l, y, w ) );
	const size = ( l, h, w ) => [ w, h, l ];
	const pad = ( variant, l, y, h, r, a = 0 ) => uph( variant, {
		c: bunkPoint( bunk, l, y, 0 ), h: size( ...h ), r, a, psi: 0,
	} );
	// The headboard screens both pillows. Its clipped shoulders leave the window visible above the berth.
	const profile = [ [ -0.50, CAB.floor ], [ 0.50, CAB.floor ], [ 0.50, 1.04 ], [ 0.33, 1.24 ], [ -0.38, 1.24 ], [ -0.50, 1.12 ] ];
	const ends = [ -1.05, -0.99 ].map( dx => profile.map( ( [ dz, y ] ) => at( dx, y, dz ) ) );
	const middle = at( -1.02, 0, 0 );
	for ( const end of ends ) wall.poly( end, middle );
	for ( let i = 0; i < profile.length; i ++ ) {

		const j = ( i + 1 ) % profile.length;
		frame.quad( ends[ 0 ][ i ], ends[ 0 ][ j ], ends[ 1 ][ j ], ends[ 1 ][ i ], middle, 4 );

	}
	for ( const dz of [ -0.45, 0.45 ] ) beam( frame, at( 0.97, CAB.floor, dz ), at( 0.97, 0.83, dz ), 0.035 );
	// The lower pan sits on two kit drawers. A folded quilt leaves the shoulder end of each mattress exposed.
	frame.box( at( 0, -0.80, 0 ), ...size( 0.98, 0.15, 0.45 ) );
	for ( const dx of [ -0.49, 0.49 ] ) {

		wall.box( at( dx, -0.80, 0.46 ), ...size( 0.46, 0.117, 0.014 ) );
		frame.box( at( dx, -0.76, 0.483 ), ...size( 0.095, 0.018, 0.016 ) );

	}
	for ( const y of LEVELS ) {

		frame.bevelBox( at( 0.02, y - 0.135, 0 ), ...size( 1.03, 0.045, 0.51 ), 0.02 );
		pad( 2, 0.02, y, [ 0.99, 0.09, 0.475 ], 0.035 );
		pad( 2, -0.72, y + 0.142, [ 0.19, 0.073, 0.34 ], 0.028, -0.10 );
		pad( 1, 0.36, y + 0.111, [ 0.62, 0.034, 0.48 ], 0.013 );
		pad( 1, -0.19, y + 0.151, [ 0.07, 0.013, 0.482 ], 0 );
		frame.box( at( -0.926, y + 0.49, -0.09 ), ...size( 0.065, 0.03, 0.19 ) );
		lights.box( at( -0.88, y + 0.455, -0.09 ), ...size( 0.018, 0.006, 0.14 ) );

	}
	// The guard stops short of the ladder opening. Its raked stiles continue above the upper mattress as grab handles.
	for ( const dx of [ -0.88, 0.15 ] ) beam( frame, at( dx, 0.43, 0.48 ), at( dx, 0.90, 0.48 ), 0.023 );
	for ( const y of [ 0.77, 0.90 ] ) uph( 6, { c: bunkPoint( bunk, -0.365, y, 0.48 ),
		h: size( 0.515, 0.020, 0.020 ), r: 0, a: 0, psi: 0 } );
	const stile = y => 0.67 - 0.16 * ( y - CAB.floor ) / ( 0.92 - CAB.floor );
	for ( const dx of [ 0.46, 0.88 ] ) beam( frame, at( dx, CAB.floor + 0.004, stile( CAB.floor ) ), at( dx, 0.92, stile( 0.92 ) ), 0.024 );
	for ( const y of [ -0.64, -0.33, -0.02, 0.29, 0.60 ] ) {

		uph( 6, { c: bunkPoint( bunk, 0.67, y, stile( y ) ), h: size( 0.21, 0.019, 0.036 ), r: 0, a: 0, psi: 0 } );

	}
	lamps.box( at( 0.88, 0.87, 0.535 ), ...size( 0.015, 0.026, 0.006 ) );

}

export function buildQuarters( ctx ) {

	const { frame, wall, lamps, uph, V3, CAB } = ctx;
	for ( const bunk of BUNKS ) buildBunks( ctx, bunk );

	// The wardrobe: three tall doors facing outboard across the room.
	const bank = LOCKERS, face = bank.x - bank.hx;
	frame.bevelBox( V3( bank.x + 0.025, 0.05, bank.z ), bank.hx - 0.025, 1.0, bank.hz, 0.05 );
	for ( let i = 0; i < 3; i ++ ) {

		const z = bank.z + ( i - 1 ) * 0.49;
		uph( 6, { c: [ face + 0.035, 0.045, z ], h: [ 0.022, 0.935, 0.232 ], r: 0, a: 0, psi: 0 } );
		uph( 5, { c: [ face + 0.010, 0.08, z + 0.17 ], h: [ 0.008, 0.11, 0.027 ], r: 0, a: 0, psi: 0 } );
		for ( const y of [ 0.70, 0.74, 0.78 ] ) uph( 5, { c: [ face + 0.007, y, z ], h: [ 0.007, 0.008, 0.115 ], r: 0, a: 0, psi: 0 } );
		lamps.box( V3( face + 0.006, 0.22, z + 0.17 ), 0.006, 0.010, 0.016 );

	}

	// The media console: a low walnut sideboard on a recessed plinth, three bays with black reveals and satin pulls.
	const { x: mx, z: mz, hx: mhx, hz: mhz } = MEDIA, front = mx - mhx;
	frame.box( V3( mx + 0.03, CAB.floor + 0.035, mz ), mhx - 0.05, 0.035, mhz - 0.06 );
	uph( 3, { c: [ mx, -0.665, mz ], h: [ mhx, 0.215, mhz ], r: 0.012, a: 0, psi: 0 } );
	for ( const dz of [ -mhz / 3, mhz / 3 ] ) uph( 13, { c: [ front - 0.001, -0.665, mz + dz ], h: [ 0.004, 0.19, 0.005 ], r: 0, a: 0, psi: 0 } );
	for ( const dz of [ -2 * mhz / 3, 0, 2 * mhz / 3 ] ) uph( 6, { c: [ front - 0.008, -0.56, mz + dz ], h: [ 0.008, 0.008, 0.12 ], r: 0, a: 0, psi: 0 } );
	// a soundbar under the screen
	uph( 13, { c: [ WALL - 0.13, -0.415, TV.z ], h: [ 0.05, 0.035, 0.5 ], r: 0.02, a: 0, psi: 0 } );

	// The screen hangs on a bracket over the console: a black slab with a thin bezel round the lit picture ( TV_PICTURE ).
	frame.box( V3( WALL - 0.025, TV.y, TV.z ), 0.025, 0.16, 0.22 );
	uph( 13, { c: [ TV.x + 0.026, TV.y, TV.z ], h: [ 0.026, TV.hh + 0.018, TV.hw + 0.018 ], r: 0.008, a: 0, psi: 0 } );

	// The games console stands upright: two white panels, flared at the top, either side of a black core, on a round foot.
	const cx = mx - 0.01;
	uph( 13, { c: [ cx, -0.443, CONSOLE_Z ], h: [ 0.07, 0.007, 0.055 ], r: 0.003, a: 0, psi: 0 } );
	uph( 13, { c: [ cx, -0.255, CONSOLE_Z ], h: [ 0.115, 0.180, 0.034 ], r: 0.01, a: 0, psi: 0 } );
	for ( const s of [ -1, 1 ] ) uph( 12, { c: [ cx, -0.245, CONSOLE_Z + s * 0.043 ], h: [ 0.13, 0.198, 0.008 ], r: 0.004, a: s * 0.04, psi: 0 } );
	// its controller, left on the console top
	const kz = 8.80, kx = mx - 0.07;
	uph( 12, { c: [ kx, -0.432, kz ], h: [ 0.045, 0.017, 0.075 ], r: 0.012, a: 0, psi: 0 } );
	for ( const s of [ -1, 1 ] ) uph( 12, { c: [ kx - 0.035, -0.434, kz + s * 0.058 ], h: [ 0.038, 0.015, 0.024 ], r: 0.011, a: 0, psi: 0 } );
	uph( 13, { c: [ kx + 0.008, -0.413, kz ], h: [ 0.024, 0.003, 0.038 ], r: 0.002, a: 0, psi: 0 } );

	// The throw rug lies flat on the deck.
	uph( 10, { c: [ RUG.x, CAB.floor + 0.0045, RUG.z ], h: [ RUG.hx, 0.0045, RUG.hz ], r: 0.003, a: 0, psi: 0 } );
	// The bean bag slumps on the rug's outboard edge, facing the screen: a sack of overlapping lumps, each a near-cube with its
	// edges cut right back ( the deepest bevel uph allows ), tipped every which way so they merge into one soft, uneven blob. A ring
	// of lumps makes the low, wide body round a sunken seat; the back rises behind it to about 0.7 m and sags to one side.
	const { x: bx, z: bz } = BEAN;
	const lump = ( dx, dz, top, h, a, psi ) => {

		// rest each lump on the deck or on the lumps below it: c is set from the wanted top ( hull y ) and the tipped half height
		const reach = h[ 1 ] * Math.cos( a ) + ( h[ 0 ] + h[ 2 ] ) * Math.abs( Math.sin( a ) );
		const y = Math.max( top - reach, CAB.floor + reach + 0.003 );
		uph( 11, { c: [ bx + dx, y, bz + dz ], h, r: 0.4 * Math.min( ...h ), a, psi } );

	};
	// the body: a ring round the seat, lower at the front ( +x, toward the screen ) than at the sides
	for ( let i = 0; i < 6; i ++ ) {

		const t = i / 6 * Math.PI * 2, front = Math.cos( t ), w = 1 + 0.08 * Math.sin( 3 * t + 1 );
		lump( 0.20 * Math.cos( t ) * w, 0.20 * Math.sin( t ) * w, -0.58 - 0.05 * front + 0.02 * Math.sin( 2 * t ),
			[ 0.28 * w, 0.17, 0.27 ], 0.09 * Math.sin( 5 * t + 0.4 ), t + 0.5 );

	}
	lump( 0.05, 0.01, -0.64, [ 0.25, 0.14, 0.26 ], 0.04, 0.8 ); // the seat hollow, sunk below the ring
	// the back: a broad lump rising behind the seat and a fuller shoulder sagging to one side, leaning back toward the windows
	lump( -0.27, 0.03, -0.25, [ 0.20, 0.22, 0.30 ], -0.30, Math.PI / 2 + 0.08 );
	lump( -0.22, -0.20, -0.34, [ 0.19, 0.19, 0.19 ], -0.22, Math.PI / 2 - 0.45 );

}
