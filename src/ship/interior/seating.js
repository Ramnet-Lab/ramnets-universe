// The upholstered boxes of the crew lounge, hull metres, shared by the geometry
// ( ShipGeometry buildInteriorGeometry ) and the soft surface ( soft.js finds the box a shaded point lies on ).
//
// Each box: c centre, h half extents ( in its own frame ), r bevel, and a recline: tilt a ( radians ) about the horizontal
// axis k = ( cos psi, 0, -sin psi ). The seat's backward direction is ( sin psi, 0, cos psi ); a positive tilt tips the top of
// a box backward and lifts the front of a seat pan, so one sign covers the pan's rake and the back's recline.
// SEATING_TILT ( a, psi ) of a mesh's vertices travels in its colour g, b; the soft shader turns normals and positions back
// into the box frame with it, so the piping, the welts and the crowns land on the tilted faces exactly.

const DEG = Math.PI / 180;

// ( f forward, y up ) in a seat's side plane, turned by a: the top tips backward ( -f )
const rot2 = ( f, y, a ) => [ f * Math.cos( a ) - y * Math.sin( a ), f * Math.sin( a ) + y * Math.cos( a ) ];

// a seat facing +x ( fwd = 1 ) or -x ( fwd = -1 ), whose rear edge stands at hull x = x0, at hull z = z, half length hz.
// pan: rear-bottom pivot ( f, y ), half depth / height, rake. back: bottom-front corner ( f, y ), half thickness / height, recline.
function seat( { x0, fwd, z, hz, pan, back, shell } ) {

	const psi = fwd > 0 ? - 90 * DEG : 90 * DEG;
	const hull = ( f, y ) => [ x0 + fwd * f, y, z ];
	const out = { cushions: [], shells: [] };
	{

		const { f, y, hd, hh, rake, r } = pan;
		const [ df, dy ] = rot2( hd, hh, rake );
		out.cushions.push( { c: hull( f + df, y + dy ), h: [ hd, hh, hz ], r, a: rake, psi } );

	}
	{

		const { f, y, ht, hh, tilt, r } = back;
		const [ df, dy ] = rot2( - ht, hh, tilt );
		const cf = f + df, cy = y + dy;
		out.cushions.push( { c: hull( cf, cy ), h: [ ht, hh, hz ], r, a: tilt, psi } );
		if ( shell ) {

			// a moulded back shell behind the cushion, a little taller and reaching down to the plinth
			const [ sf, sy ] = rot2( - ht - shell.t, shell.dy, tilt );
			out.shells.push( { c: hull( cf + sf, cy + sy ), h: [ shell.t, hh + shell.grow, hz + 0.01 ], r: 0, a: tilt, psi } ); // r 0: a plain slab

		}

	}
	return out;

}

// x for a box in its own frame: the half extent along the seat's depth goes to hull x, so swap nothing ( the frames' x is
// the seat's depth because k runs along z ).
export const SEATING_CUSHIONS = [], SEATING_SHELLS = [];
const add = ( s ) => { SEATING_CUSHIONS.push( ...s.cushions ); SEATING_SHELLS.push( ...s.shells ); };

// Port crew lounge: five separate seats facing +x across the room toward its film screen ( LOUNGE_SCREEN, src/cockpit/layout.js ),
// their backs leaning on the quilted bulkhead ( inner face x = -4.43 ). Pan raked 4 degrees, back 104 degrees from the pan ( 18 from
// vertical ). LOUNGE_SEAT_Z: each seat's centre along the room, hull z ( the cockpit's seats there, loungeSeats )
export const LOUNGE_SEAT_Z = [ 0, 1, 2, 3, 4 ].map( ( i ) => 8.05 + i * 0.94 );
for ( const z of LOUNGE_SEAT_Z ) add( seat( {
	x0: - 4.2, fwd: 1, z, hz: 0.43,
	pan: { f: 0, y: - 0.42, hd: 0.45, hh: 0.10, rake: 4 * DEG, r: 0.06 },
	back: { f: 0.18, y: - 0.24, ht: 0.09, hh: 0.38, tilt: 18 * DEG, r: 0.07 },
} ) );

// the bevel the Mesher actually cuts ( bevelBox clamps it to 0.4 x the smallest half extent )
export const seatingBevel = ( b ) => Math.min( b.r, 0.4 * Math.min( ...b.h ) );
