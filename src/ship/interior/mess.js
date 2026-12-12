// The long mess table seats eight along the bulkhead. A shorter four-place booth fits against the curving window.
const TABLES = [ { x: 5.95, z: 7.65, side: -1, pairs: 4 }, { x: 9.48, z: 6.98, side: 1, pairs: 2 } ];
const halfLength = pairs => pairs * 0.33 + 0.03;
const GALLEY = { x: 6.04, z: 10.45, hx: 1.18, hz: 0.45 };
const PENDANT_Y = 1.12;

const footprints = TABLES.map( ( { x, z, side, pairs } ) => {

	const back = x + side * 1.09, stool = x - side * 0.95;
	return [ Math.min( back, stool ), z - halfLength( pairs ), Math.max( back, stool ), z + halfLength( pairs ) ];

} );
footprints.push( [ GALLEY.x - GALLEY.hx, GALLEY.z - GALLEY.hz, GALLEY.x + GALLEY.hx, GALLEY.z + GALLEY.hz ] );

export const MESS = {
	walk: footprints.map( ( [ x0, z0, x1, z1 ] ) => [ x0 - 0.23, z0 - 0.23, x1 + 0.23, z1 + 0.23 ] ),
	lights: [
		...TABLES.map( ( { x, z } ) => ( {
			a: [ x - 0.13, PENDANT_Y, z ], b: [ x + 0.13, PENDANT_Y, z ], col: [ 1.0, 0.73, 0.46 ], k: 0.95, glow: true,
		} ) ),
		{ a: [ GALLEY.x - 1.0, 0.89, GALLEY.z + 0.20 ], b: [ GALLEY.x - 0.17, 0.89, GALLEY.z + 0.20 ],
			col: [ 1.0, 0.84, 0.66 ], k: 0.46, glow: true },
	],
};

// A turned section starts at the foot and follows the outside upwards. A lip turned back down makes a hollow cup.
function turned( mesh, V3, x, z, profile, sides = 10 ) {

	const rings = profile.map( ( [ r, y ] ) => Array.from( { length: sides }, ( _, i ) => {

		const a = i * 2 * Math.PI / sides;
		return V3( x + r * Math.cos( a ), y, z + r * Math.sin( a ) );

	} ) );
	mesh.poly( rings[ 0 ], { n: V3( 0, -1, 0 ) } );
	for ( let k = 1; k < rings.length; k ++ ) {

		const [ r0, y0 ] = profile[ k - 1 ], [ r1, y1 ] = profile[ k ];
		for ( let i = 0; i < sides; i ++ ) {

			const j = ( i + 1 ) % sides, a = ( i + 0.5 ) * 2 * Math.PI / sides;
			const n = V3( ( y1 - y0 ) * Math.cos( a ), r0 - r1, ( y1 - y0 ) * Math.sin( a ) );
			mesh.quad( rings[ k - 1 ][ i ], rings[ k - 1 ][ j ], rings[ k ][ j ], rings[ k ][ i ], { n }, 4 );

		}

	}
	mesh.poly( rings.at( -1 ), { n: V3( 0, 1, 0 ) } );

}

function cup( { frame, V3 }, x, y, z ) {

	turned( frame, V3, x, z, [ [ 0.042, y ], [ 0.051, y + 0.108 ], [ 0.044, y + 0.108 ], [ 0.036, y + 0.018 ] ] );
	for ( const dy of [ 0.033, 0.087 ] ) frame.box( V3( x + 0.06, y + dy, z ), 0.016, 0.006, 0.008 );
	frame.box( V3( x + 0.075, y + 0.06, z ), 0.006, 0.032, 0.008 );

}

function buildTable( ctx, { x, z, side, pairs } ) {

	const { frame, wall, lights, uph, beam, V3, CAB } = ctx;
	const back = x + side * 0.80, stool = x - side * 0.72, psi = side * Math.PI / 2, hz = halfLength( pairs );
	frame.box( V3( back, -0.814, z ), 0.17, 0.136, hz - 0.10 );
	frame.bevelBox( V3( back, -0.61, z ), 0.24, 0.068, hz - 0.01, 0.025 );
	uph( 5, { c: [ x + side * 1.013, -0.32, z ], h: [ 0.027, 0.29, hz - 0.02 ], r: 0.010, a: 0.14, psi } );
	for ( let i = 0; i < pairs; i ++ ) {

		const seatZ = z + ( i - ( pairs - 1 ) / 2 ) * 0.66;
		uph( 9, { c: [ x + side * 0.77, -0.50, seatZ ], h: [ 0.233, 0.068, 0.307 ], r: 0.027, a: 0.07, psi } );
		uph( 9, { c: [ x + side * 0.95, -0.29, seatZ ], h: [ 0.055, 0.225, 0.307 ], r: 0.022, a: 0.24, psi } );
		turned( frame, V3, stool, seatZ, [
			[ 0.137, CAB.floor ], [ 0.054, -0.905 ], [ 0.046, -0.60 ], [ 0.137, -0.565 ],
		], 8 );
		uph( 9, { c: [ stool, -0.51, seatZ ], h: [ 0.214, 0.055, 0.233 ], r: 0.022, a: 0, psi: 0 } );

	}

	// Clipped corners leave room to slide onto the end seats. The two deck shoes leave the footwell open.
	for ( const dz of [ -hz * 0.45, hz * 0.45 ] ) turned( frame, V3, x, z + dz, [
		[ 0.18, CAB.floor ], [ 0.062, -0.895 ], [ 0.060, -0.28 ], [ 0.13, -0.237 ],
	], 8 );
	const rim = [ [ -0.29, -hz ], [ 0.29, -hz ], [ 0.40, -hz + 0.11 ], [ 0.40, hz - 0.11 ],
		[ 0.29, hz ], [ -0.29, hz ], [ -0.40, hz - 0.11 ], [ -0.40, -hz + 0.11 ] ];
	const lower = rim.map( ( [ dx, dz ] ) => V3( x + dx, -0.237, z + dz ) );
	const upper = rim.map( ( [ dx, dz ] ) => V3( x + dx, -0.18, z + dz ) );
	const mid = V3( x, -0.21, z );
	wall.poly( upper, mid );
	frame.poly( lower, mid );
	for ( let i = 0; i < rim.length; i ++ ) {

		const j = ( i + 1 ) % rim.length;
		frame.quad( lower[ i ], lower[ j ], upper[ j ], upper[ i ], mid, 4 );

	}
	// A tray with a handled cup and a shallow bowl gives the table a place setting at crew scale.
	const trayX = x + side * 0.17, trayZ = z + side * ( pairs - 1 ) * 0.33;
	uph( 5, { c: [ trayX, -0.171, trayZ ], h: [ 0.145, 0.009, 0.22 ], r: 0, a: 0, psi: 0 } );
	cup( ctx, trayX, -0.162, trayZ - 0.12 );
	turned( frame, V3, trayX, trayZ + 0.084, [
		[ 0.05, -0.162 ], [ 0.10, -0.099 ], [ 0.093, -0.099 ], [ 0.046, -0.15 ],
	] );

	// The pendant stems meet the dome at different heights as the two tables approach the rim.
	const domeRadius = 12.45 * 0.88, radius = Math.hypot( x, z - 3.8 );
	const roof = CAB.ceil + 0.78 * ( 1 - ( radius / domeRadius ) ** 2 );
	frame.tiltedBevelBox( { c: [ x, roof - 0.010, z ], h: [ 0.065, 0.008, 0.065 ], r: 0,
		a: Math.atan( 1.56 * radius / domeRadius ** 2 ), psi: Math.atan2( x, z - 3.8 ) } );
	beam( frame, V3( x, PENDANT_Y + 0.14, z ), V3( x, roof - 0.015, z ), 0.013 );
	turned( frame, V3, x, z, [
		[ 0.235, PENDANT_Y + 0.008 ], [ 0.235, PENDANT_Y + 0.043 ], [ 0.08, PENDANT_Y + 0.14 ], [ 0.049, PENDANT_Y + 0.16 ],
	], 12 );
	turned( lights, V3, x, z, [ [ 0.203, PENDANT_Y ], [ 0.212, PENDANT_Y + 0.009 ] ], 12 );

}

export function buildMess( ctx ) {

	const { frame, wall, lights, lamps, uph, V3, CAB } = ctx;
	for ( const table of TABLES ) buildTable( ctx, table );
	const { x, z, hx, hz } = GALLEY;
	const at = ( dx, y, dz ) => V3( x + dx, y, z + dz );
	const steel = ( dx, y, dz, h, r = 0 ) => uph( 6, { c: [ x + dx, y, z + dz ], h, r, a: 0, psi: 0 } );

	frame.box( at( 0, CAB.floor + 0.065, 0 ), 1.07, 0.065, 0.30 );
	wall.bevelBox( at( 0, -0.465, -0.015 ), 1.13, 0.355, 0.355, 0.04 );
	uph( 7, { c: [ x, -0.065, z ], h: [ hx, 0.045, hz ], r: 0.018, a: 0, psi: 0 } );
	for ( const dx of [ -0.735, 0, 0.735 ] ) {

		frame.box( at( dx, -0.47, 0.35 ), 0.35, 0.31, 0.013 );
		uph( 5, { c: [ x + dx, -0.25, z + 0.366 ], h: [ 0.092, 0.018, 0.008 ], r: 0, a: 0, psi: 0 } );

	}
	// The open half of the counter faces aft towards the vestibule. Its rolled-up shutter leaves a clear pass-through.
	for ( const dx of [ -1.115, -0.105, 1.115 ] ) frame.box( at( dx, 0.455, -0.012 ), 0.035, 0.475, 0.18 );
	frame.bevelBox( at( 0, 1.01, 0 ), 1.16, 0.09, 0.23, 0.03 );
	for ( const y of [ 0.91, 0.96, 1.01 ] ) frame.box( at( -0.61, y, 0.224 ), 0.465, 0.012, 0.018 );
	lights.box( at( -0.585, 0.89, 0.20 ), 0.415, 0.009, 0.019 );
	for ( let i = 0; i < 3; i ++ ) steel( -0.84, -0.008 + i * 0.024, 0.16, [ 0.17, 0.012, 0.225 ], 0.0045 );

	// Food cassettes feed a wide, dark pickup mouth with a projecting tray. The drinks unit alongside has two taps over a drip grate.
	frame.box( at( 0.235, 0.35, -0.16 ), 0.293, 0.37, 0.12 );
	uph( 5, { c: [ x + 0.235, 0.30, z - 0.030 ], h: [ 0.24, 0.19, 0.012 ], r: 0, a: 0, psi: 0 } );
	for ( const dx of [ -0.025, 0.495 ] ) steel( dx, 0.31, 0.055, [ 0.03, 0.205, 0.13 ] );
	steel( 0.235, 0.58, 0.04, [ 0.29, 0.095, 0.19 ], 0.025 );
	steel( 0.235, 0.105, 0.115, [ 0.29, 0.025, 0.22 ], 0.010 );
	lamps.box( at( 0.235, 0.58, 0.233 ), 0.13, 0.012, 0.006 );

	uph( 5, { c: [ x + 0.815, 0.31, z - 0.15 ], h: [ 0.225, 0.33, 0.077 ], r: 0, a: 0, psi: 0 } );
	steel( 0.815, 0.51, 0.045, [ 0.236, 0.10, 0.195 ], 0.025 );
	for ( const dx of [ 0.705, 0.925 ] ) {

		turned( frame, V3, x + dx, z + 0.13, [ [ 0.025, 0.348 ], [ 0.045, 0.39 ], [ 0.045, 0.416 ] ], 8 );
		lamps.box( at( dx, 0.507, 0.245 ), 0.025, 0.018, 0.006 );

	}
	uph( 5, { c: [ x + 0.815, -0.007, z + 0.12 ], h: [ 0.23, 0.013, 0.16 ], r: 0, a: 0, psi: 0 } );
	for ( let i = 0; i < 5; i ++ ) steel( 0.815, 0.009, 0.01 + i * 0.055, [ 0.205, 0.003, 0.008 ] );
	cup( ctx, x + 0.705, 0.012, z + 0.13 );

}
