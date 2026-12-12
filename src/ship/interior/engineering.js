// Room furniture module ( stub; see the team contract in the lead's prompt ). Hull metres, forward -Z, port -X.
// ctx: { frame, wall, lamps, lights } Meshers ( box, bevelBox, tiltedBevelBox, quad, tess, poly ), uph( variant, tiltedBox ) for
// upholstery ( interior/seating.js format ), beam( mesher, a, b, radius ), V3( x, y, z ), CAB ( floor -0.95, ceiling 1.65 ).
export const ENGINEERING = {
 // walk obstacles: [ x0, z0, x1, z1 ] hull metres, already grown by the 0.23 m body radius
 walk: [],
 // extra cabin lights, CABIN_LIGHTS format ( { a, b, col, k } )
 lights: [],
};

export function buildEngineering( ctx ) {}
