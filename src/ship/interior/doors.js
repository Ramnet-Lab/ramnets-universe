// The automatic doors' fixed portals and moving leaves, in hull metres. ShipGeometry calls buildDoors once.
// ctx: { frame, lights } Meshers for the portal and its lit strips, newLeaf() returns a fresh Mesher,
// beam( mesher, a, b, radius ), V3( x, y, z ), CAB ( floor and ceiling heights ).
// Returns one { mesher, color } per leaf, color [ door index, side -1|1, axis 0 for 'z' | 1 for 'x' ]: the vertex
// shader in ShipMaterials slides each leaf by its door's open fraction using that colour, and the door material draws
// the leaf's face ( chevrons, seal, vision strip, status lamp ) in the leaf's own frame from the same colour.
//
// The portal is a chunky recessed frame standing 10 cm proud of the wall on both faces: two posts and a deep lintel,
// chamfered across the top corners, a lit strip down each post's reveal, a downlight under the lintel over the threshold and
// a lamp bar on each face of the lintel. The posts also cover the pockets the leaves slide into. Nothing crosses the floor.
// Every leaf part stays within 5 cm of the wall's centre plane, so an open leaf hides inside the 12 cm partition.
import { DOORS } from '../ShipDoors.js';

const LEAF_TOP = 1.33, LINTEL = 1.36, POST = 0.18, DEPTH = 0.16;

export function buildDoors( { frame, lights, newLeaf, V3, CAB } ) {

	for ( const door of DOORS ) {

		// u along the opening, y up, v through the wall
		const zAxis = door.axis === 'z';
		const at = ( u, y, v = 0 ) => zAxis ? V3( door.x + u, y, door.z + v ) : V3( door.x + v, y, door.z + u );
		const box = ( m, f, u, y, v, hu, hy, hv, ...r ) => m[ f ]( at( u, y, v ), zAxis ? hu : hv, hy, zAxis ? hv : hu, ...r );
		const W2 = door.width / 2, yMid = ( CAB.floor + LINTEL ) / 2, yHalf = ( LINTEL - CAB.floor ) / 2;
		for ( const s of [ - 1, 1 ] ) {

			box( frame, 'bevelBox', s * ( W2 + POST / 2 ), yMid, 0, POST / 2, yHalf, DEPTH, 0.025 );
			// the top corner chamfer: a bar laid at 45 degrees across the corner, its inner face cutting the corner by 8 cm
			const c = at( s * W2, LINTEL, 0 );
			frame.tiltedBevelBox( zAxis
				? { c: [ c.x, c.y, c.z ], h: [ 0.17, 0.055, DEPTH - 0.005 ], r: 0.015, a: - s * Math.PI / 4, psi: - Math.PI / 2 }
				: { c: [ c.x, c.y, c.z ], h: [ DEPTH - 0.005, 0.055, 0.17 ], r: 0.015, a: s * Math.PI / 4, psi: 0 } );
			// lit strips down the reveal, either side of the leaves' plane
			for ( const v of [ - 1, 1 ] ) box( lights, 'box', s * ( W2 - 0.004 ), 0.2, v * 0.105, 0.004, 0.88, 0.009 );
			// a lamp bar along the foot of each lintel face ( the room label, ShipLabels, sits above it )
			box( lights, 'box', 0, LINTEL + 0.022, s * ( DEPTH + 0.014 ), Math.min( 0.32, W2 * 0.35 ), 0.008, 0.004 );

		}

		box( frame, 'bevelBox', 0, ( LINTEL + 1.53 ) / 2, 0, W2 + POST, ( 1.53 - LINTEL ) / 2, DEPTH + 0.01, 0.03 );
		// the threshold downlight under the lintel
		box( lights, 'box', 0, LINTEL - 0.003, 0, W2 - 0.12, 0.003, 0.022 );

	}

	const leaves = [];
	DOORS.forEach( ( door, i ) => {

		const zAxis = door.axis === 'z', W2 = door.width / 2;
		for ( const side of [ - 1, 1 ] ) {

			// e: metres in from the meeting edge, toward the pocket
			const leaf = newLeaf(), at = ( e, y ) => zAxis ? V3( door.x + side * e, y, door.z ) : V3( door.x, y, door.z + side * e );
			const box = ( f, e0, e1, y0, y1, hv, ...r ) => leaf[ f ]( at( ( e0 + e1 ) / 2, ( y0 + y1 ) / 2 ), zAxis ? ( e1 - e0 ) / 2 : hv, ( y1 - y0 ) / 2, zAxis ? hv : ( e1 - e0 ) / 2, ...r );
			const bottom = CAB.floor + 0.012;
			box( 'bevelBox', 0.004, W2 - 0.004, bottom, LEAF_TOP, 0.032, 0.012 ); // the skin
			box( 'box', 0.14, W2 - 0.012, bottom, CAB.floor + 0.62, 0.042 ); // raised kick panel
			box( 'box', 0.14, W2 - 0.012, CAB.floor + 1.98, LEAF_TOP, 0.042 ); // raised top band
			box( 'box', 0.0, 0.035, bottom, LEAF_TOP, 0.046 ); // the rubber seal on the meeting edge
			leaves.push( { mesher: leaf, color: [ i, side, zAxis ? 0 : 1 ] } );

		}

	} );
	return leaves;

}
