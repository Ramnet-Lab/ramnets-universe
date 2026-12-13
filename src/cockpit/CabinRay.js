import { Box3, Ray, Vector3 } from '../engine/index.js';
import { DOORS } from '../ship/ShipDoors.js';

const BLOCK_VERTICES = 16 * 3, GROUP_BLOCKS = 16;

// The rendered walls are in the same ship metres as the screens. Keep neighbouring
// triangles in small boxes so most of the cabin costs only a bounds check per ray.
export class CabinRay {

	constructor( ship ) {

		this.doors = ship.doors;
		this.groups = [];
		this.ray = new Ray();
		this.point = new Vector3();
		for ( const name of [ 'cockpit_wall', 'cabin_wall', 'cockpit_frame', 'cabin_frame', 'cabin_doors' ] ) {

			const geo = ship.parts?.[ name ]?.geometry;
			if ( ! geo ) continue;
			const pos = geo.attributes.position, color = geo.attributes.color, index = geo.index;
			let group, block;
			for ( let i = 0; i < ( index?.count ?? pos.count ); i += 3 ) {

				const first = index ? index.getX( i ) : i;
				const door = name === 'cabin_doors' ? color.getX( first ) : - 1;
				const side = door >= 0 ? color.getY( first ) : 0;
				if ( ! group || door !== group.door || side !== group.side || ( group.blocks.length === GROUP_BLOCKS && block.vertices.length === BLOCK_VERTICES ) ) {

					group = { box: new Box3(), blocks: [], door, side };
					this.groups.push( group ); block = null;

				}
				if ( ! block || block.vertices.length === BLOCK_VERTICES ) {

					block = { box: new Box3(), vertices: [] };
					group.blocks.push( block );

				}
				for ( let j = i; j < i + 3; j ++ ) {

					const p = new Vector3().fromBufferAttribute( pos, index ? index.getX( j ) : j );
					block.vertices.push( p ); block.box.expandByPoint( p ); group.box.expandByPoint( p );

				}

			}

		}

	}

	distance( origin, dir ) {

		const ray = this.ray, point = this.point;
		let nearestSq = Infinity;
		ray.direction.copy( dir );
		for ( const { box, blocks, door, side } of this.groups ) {

			ray.origin.copy( origin );
			if ( door >= 0 ) {

				// Test in the moving leaf's frame, using ShipDoors' live opening and travel.
				const d = DOORS[ door ], offset = side * this.doors.open[ door ] * ( d.width / 2 + 0.06 );
				if ( d.axis === 'z' ) ray.origin.x -= offset; else ray.origin.z -= offset;

			}
			if ( ! box.containsPoint( ray.origin ) && ! ray.intersectBox( box, point ) ) continue;
			for ( const block of blocks ) {

				if ( ! block.box.containsPoint( ray.origin ) && ( ! ray.intersectBox( block.box, point ) || point.distanceToSquared( ray.origin ) >= nearestSq ) ) continue;
				const v = block.vertices;
				for ( let i = 0; i < v.length; i += 3 ) {

					if ( ray.intersectTriangle( v[ i ], v[ i + 1 ], v[ i + 2 ], false, point ) ) nearestSq = Math.min( nearestSq, point.distanceToSquared( ray.origin ) );

				}

			}

		}
		return Math.sqrt( nearestSq );

	}

}
