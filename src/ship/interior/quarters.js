// The forward stack runs athwartships. The second turns along the port windows where the rim cuts into the room.
const BUNKS = [ { x: -9.79, z: 6.62, athwart: true }, { x: -8.52, z: 9.68, athwart: false } ];
const LEVELS = [ -0.54, 0.54 ]; // Mattress centres in hull metres.
const LOCKERS = { x: -6.70, z: 6.38, hx: 1.03, hz: 0.27 };
const DESK = { x: -5.28, z: 9.26, hx: 0.36, hz: 0.72 };
const CHAIR_X = -5.81;

const bunkPoint = ( { x, z, athwart }, length, y, width ) => [ x + ( athwart ? length : width ), y, z + ( athwart ? width : length ) ];
const footprints = [
	...BUNKS.map( bunk => {

		const [ x0, , z0 ] = bunkPoint( bunk, -1.05, 0, -0.51 ), [ x1, , z1 ] = bunkPoint( bunk, 1.05, 0, 0.70 );
		return [ x0, z0, x1, z1 ];

	} ),
	...[ LOCKERS, DESK ].map( ( { x, z, hx, hz } ) => [ x - hx, z - hz, x + hx, z + hz ] ),
	[ CHAIR_X - 0.25, DESK.z - 0.24, CHAIR_X + 0.25, DESK.z + 0.24 ],
];

export const QUARTERS = {
	walk: footprints.map( ( [ x0, z0, x1, z1 ] ) => [ x0 - 0.23, z0 - 0.23, x1 + 0.23, z1 + 0.23 ] ),
	// The shades are on the headboards, so these lights only supply the spill from their lenses.
	lights: BUNKS.flatMap( bunk => LEVELS.map( y => ( {
		a: bunkPoint( bunk, -0.88, y + 0.455, -0.23 ), b: bunkPoint( bunk, -0.88, y + 0.455, 0.05 ),
		col: [ 1.0, 0.77, 0.53 ], k: 0.32, glow: true,
	} ) ) ),
};

function buildBunks( { frame, wall, lights, lamps, uph, beam, V3, CAB }, bunk ) {

	const at = ( l, y, w ) => V3( ...bunkPoint( bunk, l, y, w ) );
	const size = ( l, h, w ) => bunk.athwart ? [ l, h, w ] : [ w, h, l ];
	const pad = ( variant, l, y, h, r, a = 0 ) => uph( variant, {
		c: bunkPoint( bunk, l, y, 0 ), h: size( ...h ), r, a, psi: bunk.athwart ? Math.PI / 2 : 0,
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

	const bank = LOCKERS;
	frame.bevelBox( V3( bank.x, -0.01, bank.z - 0.025 ), bank.hx, 0.94, bank.hz - 0.025, 0.05 );
	for ( let i = 0; i < 4; i ++ ) {

		const x = bank.x + ( i - 1.5 ) * 0.49, face = bank.z + bank.hz;
		uph( 6, { c: [ x, -0.015, face - 0.035 ], h: [ 0.232, 0.875, 0.022 ], r: 0, a: 0, psi: 0 } );
		uph( 5, { c: [ x + 0.14, 0.02, face - 0.010 ], h: [ 0.027, 0.095, 0.008 ], r: 0, a: 0, psi: 0 } );
		for ( const y of [ 0.55, 0.59, 0.63 ] ) uph( 5, { c: [ x, y, face - 0.007 ], h: [ 0.115, 0.008, 0.007 ], r: 0, a: 0, psi: 0 } );
		lamps.box( V3( x + 0.14, 0.16, face - 0.006 ), 0.016, 0.010, 0.006 );

	}

	const { x, z, hx, hz } = DESK;
	// One pedestal holds the desk drawers. The open end leaves knee room under the writing surface.
	uph( 3, { c: [ x, -0.19, z ], h: [ hx, 0.035, hz ], r: 0.014, a: 0, psi: 0 } );
	frame.box( V3( x + 0.035, -0.585, z + 0.47 ), 0.26, 0.365, 0.19 );
	frame.box( V3( x, -0.585, z - 0.61 ), 0.25, 0.365, 0.028 );
	for ( const y of [ -0.37, -0.56 ] ) wall.box( V3( x - 0.235, y, z + 0.47 ), 0.022, 0.014, 0.10 );
	// A slate rests in its inclined cradle at the back of the desk.
	frame.box( V3( x + 0.17, -0.13, z - 0.12 ), 0.075, 0.025, 0.21 );
	uph( 5, { c: [ x + 0.18, -0.005, z - 0.12 ], h: [ 0.018, 0.139, 0.20 ], r: 0.007, a: 0.20, psi: Math.PI / 2 } );
	frame.box( V3( CHAIR_X, CAB.floor + 0.017, z ), 0.18, 0.017, 0.17 );
	frame.box( V3( CHAIR_X, -0.73, z ), 0.055, 0.20, 0.055 );
	uph( 9, { c: [ CHAIR_X, -0.53, z ], h: [ 0.22, 0.055, 0.23 ], r: 0.022, a: 0.06, psi: -Math.PI / 2 } );
	uph( 9, { c: [ CHAIR_X - 0.18, -0.32, z ], h: [ 0.035, 0.21, 0.22 ], r: 0.014, a: 0.15, psi: -Math.PI / 2 } );

}
