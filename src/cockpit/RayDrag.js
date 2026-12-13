import { Vector3 } from '../engine/index.js';

// Measure a controller drag in the same pixels as a mouse drag. The plane through the
// initial hit stays fixed when the head moves. Hand translation and rotation both count.
export class RayDrag {

	constructor( cockpit, origin, dir, distance ) {

		this.normal = dir.clone();
		this.point = origin.clone().addScaledVector( dir, distance );
		const up = new Vector3( 0, 1, 0 ).applyQuaternion( cockpit.headQuat );
		this.right = new Vector3().crossVectors( dir, up );
		if ( this.right.lengthSq() < 1e-6 ) this.right.set( 1, 0, 0 ).applyQuaternion( cockpit.headQuat );
		this.right.normalize();
		this.up = new Vector3().crossVectors( this.right, dir ).normalize();
		this.scale = cockpit.viewH / ( 2 * cockpit.th * Math.max( 0.1, distance ) );
		this.delta = new Vector3();
		this.x = 0; this.y = 0;

	}

	move( origin, dir ) {

		const cos = dir.dot( this.normal );
		if ( cos < 0.05 ) return false;
		const t = this.delta.subVectors( this.point, origin ).dot( this.normal ) / cos;
		this.delta.copy( origin ).addScaledVector( dir, t ).sub( this.point );
		this.x = this.delta.dot( this.right ) * this.scale;
		this.y = - this.delta.dot( this.up ) * this.scale;
		return t > 0;

	}

}
