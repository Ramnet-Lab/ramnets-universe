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
// its white side panels ( hull metres ): centre x and y, offset either side of CONSOLE_Z, half sizes, and the outward flare ( radians
// about +x ); the core between them is 0.115 deep from the same centre, so its face is 15 mm behind the panels' front edges
const PANEL = { x: MEDIA.x - 0.01, y: -0.245, dz: 0.043, h: [ 0.13, 0.198, 0.008 ], flare: 0.04 };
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
	// the games console's light bars, down the seams between its white panels and black core: each strip follows its panel's
	// inner face ( 1.5 mm inboard of it, through the panel's own flare ) and stands 8 mm behind the panel's front edge, in front of
	// the recessed core, so nothing covers it from the room
	for ( const side of [ -1, 1 ] ) {

		const a = side * PANEL.flare, x = PANEL.x - PANEL.h[ 0 ] + 0.008;
		const seam = ( ly, lz ) => [ x, PANEL.y + ly * Math.cos( a ) - lz * Math.sin( a ), CONSOLE_Z + side * PANEL.dz + ly * Math.sin( a ) + lz * Math.cos( a ) ];
		const inner = -side * PANEL.h[ 2 ], lo = -0.16, hi = 0.16, w0 = inner - side * 0.0005, w1 = inner - side * 0.0030;
		tri( seam( lo, w0 ), seam( lo, w1 ), seam( hi, w1 ), [ 0.15, 0.4, 1.8 ] );
		tri( seam( lo, w0 ), seam( hi, w1 ), seam( hi, w0 ), [ 0.15, 0.4, 1.8 ] );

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
	for ( const s of [ -1, 1 ] ) uph( 12, { c: [ PANEL.x, PANEL.y, CONSOLE_Z + s * PANEL.dz ], h: PANEL.h, r: 0.004, a: s * PANEL.flare, psi: 0 } );
	// its controller, left on the console top
	const kz = 8.80, kx = mx - 0.07;
	uph( 12, { c: [ kx, -0.432, kz ], h: [ 0.045, 0.017, 0.075 ], r: 0.012, a: 0, psi: 0 } );
	for ( const s of [ -1, 1 ] ) uph( 12, { c: [ kx - 0.035, -0.434, kz + s * 0.058 ], h: [ 0.038, 0.015, 0.024 ], r: 0.011, a: 0, psi: 0 } );
	uph( 13, { c: [ kx + 0.008, -0.413, kz ], h: [ 0.024, 0.003, 0.038 ], r: 0.002, a: 0, psi: 0 } );

	// The throw rug lies flat on the deck.
	uph( 10, { c: [ RUG.x, CAB.floor + 0.0045, RUG.z ], h: [ RUG.hx, 0.0045, RUG.hz ], r: 0.003, a: 0, psi: 0 } );
	buildBeanBag( ctx.uphMesh( 11 ), CAB );
}

// The bean bag: one smooth closed sack ( a 20 x 14 latitude-longitude grid, deformed ), facing the screen ( +x ). A wide, low base
// flattens onto the deck and settles a hair into it ( ship-bridge allows 2 mm below the floor ); the seat sags into a hollow just forward of centre; the back rises soft to
// about 0.7 m on the side away from the screen, fuller to one side; two gentle creases run down the flanks. Normals come from the
// deformed surface by finite differences, so there is no hard edge anywhere. Vertices go straight into the upholstery mesh.
function buildBeanBag( m, CAB ) {

	const { x: bx, z: bz } = BEAN, floor = CAB.floor - 0.0015, mid = CAB.floor + 0.27, U = 20, V = 14;
	const sq = v => v * v, crease = ( t, at ) => Math.exp( -sq( ( ( t - at + 3 * Math.PI ) % ( 2 * Math.PI ) - Math.PI ) / 0.16 ) );
	// t: azimuth ( 0 toward the screen, +x ), f: polar angle ( 0 top .. pi bottom )
	const P = ( t, f ) => {

		const u = Math.cos( f ), s = Math.sin( f );
		const R = 0.5 * ( 1 + 0.05 * Math.sin( t + 0.7 ) + 0.03 * Math.sin( 2 * t + 0.3 ) );
		let r, y;
		if ( u >= 0 ) {

			r = s;
			const back = Math.max( 0, -Math.cos( t - 0.18 ) ) ** 1.4 * ( 1 + 0.12 * Math.sin( t ) );
			y = mid + 0.29 * u + 0.21 * back * Math.exp( -sq( ( s - 0.72 ) / 0.28 ) ) - 0.05 * Math.max( 0, Math.cos( t ) ) * s;

		} else {

			r = s ** 0.35;
			y = mid - ( mid - floor ) * ( -u ) ** 0.45;

		}
		r *= 1 - 0.03 * ( crease( t, 1.9 ) + crease( t, -2.2 ) ) * Math.max( 0, u + 0.3 );
		const x = R * r * Math.cos( t ), z = 0.95 * R * r * Math.sin( t );
		// the seat hollow, sunk just forward of centre, and a slack fold across the seat's front
		y -= 0.17 * Math.exp( -( ( x - 0.06 ) ** 2 + z * z ) / 0.05 ) * Math.max( 0, u );
		y += 0.012 * Math.sin( 3 * t + 1 ) * s * s * Math.max( 0, u );
		return [ bx + x, y, bz + z ];

	};
	const grid = [];
	for ( let j = 0; j <= V; j ++ ) {

		const row = [];
		for ( let i = 0; i < U; i ++ ) {

			const t = i / U * 2 * Math.PI, f = j / V * Math.PI, e = 1e-3;
			const p = j === 0 || j === V ? P( 0, f ) : P( t, f ); // one position at each pole, as one normal
			let n;
			if ( j === 0 || j === V ) n = [ 0, j === 0 ? 1 : -1, 0 ];
			else {

				const pt = P( t + e, f ), pf = P( t, f + e );
				const a = pt.map( ( v, k ) => v - p[ k ] ), b = pf.map( ( v, k ) => v - p[ k ] );
				n = [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
				const l = Math.hypot( ...n ), out = ( p[ 0 ] - bx ) * n[ 0 ] + ( p[ 1 ] - mid ) * n[ 1 ] + ( p[ 2 ] - bz ) * n[ 2 ];
				n = n.map( v => v / l * Math.sign( out || 1 ) );

			}
			row.push( { p, n } );

		}
		grid.push( row );

	}
	// wind each triangle so its geometric face agrees with the vertex normals ( outward )
	const tri = ( a, b, c ) => {

		const ab = b.p.map( ( v, k ) => v - a.p[ k ] ), ac = c.p.map( ( v, k ) => v - a.p[ k ] );
		const fn = [ ab[ 1 ] * ac[ 2 ] - ab[ 2 ] * ac[ 1 ], ab[ 2 ] * ac[ 0 ] - ab[ 0 ] * ac[ 2 ], ab[ 0 ] * ac[ 1 ] - ab[ 1 ] * ac[ 0 ] ];
		if ( Math.hypot( ...fn ) < 1e-12 ) return;
		const sum = [ 0, 1, 2 ].map( k => a.n[ k ] + b.n[ k ] + c.n[ k ] );
		if ( fn[ 0 ] * sum[ 0 ] + fn[ 1 ] * sum[ 1 ] + fn[ 2 ] * sum[ 2 ] < 0 ) [ b, c ] = [ c, b ];
		for ( const v of [ a, b, c ] ) { m.p.push( ...v.p ); m.n.push( ...v.n ); }

	};
	for ( let j = 0; j < V; j ++ ) for ( let i = 0; i < U; i ++ ) {

		const k = ( i + 1 ) % U, a = grid[ j ][ i ], b = grid[ j ][ k ], c = grid[ j + 1 ][ k ], d = grid[ j + 1 ][ i ];
		if ( j > 0 ) tri( a, b, c );
		if ( j < V - 1 ) tri( a, c, d );

	}

}
