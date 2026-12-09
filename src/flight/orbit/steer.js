// The autopilot's turn: rotates the craft's quaternion so the nose ( local -z ) swings toward a world direction, at a rate that grows
// with the angle still to go ( up to MAX_RATE ) and is smoothed like the pilot's own turns ( ShipControl ), so it eases in and out.
import { Vector3, Quaternion, MathUtils } from '../../engine/index.js';

const MAX_RATE = 1.4; // rad / s, the pilot's own limit ( ShipControl )
const GAIN = 3; // 1 / s per radian to go
const SMOOTH = 8; // 1 / s
const _f = new Vector3(), _aim = new Vector3(), _axis = new Vector3(), _w = new Vector3();
const _q = new Quaternion(), _qi = new Quaternion();

export class AutoSteer {

	constructor() {

		this.omega = new Vector3(); // body-frame rate, rad / s

	}

	reset() {

		this.omega.set( 0, 0, 0 );

	}

	// quaternion: the craft's ( mutated ); aim: world direction array
	update( quaternion, aim, dt ) {

		_f.set( 0, 0, - 1 ).applyQuaternion( quaternion );
		_aim.fromArray( aim ).normalize();
		const ang = Math.acos( MathUtils.clamp( _f.dot( _aim ), - 1, 1 ) );
		_axis.crossVectors( _f, _aim );
		if ( _axis.lengthSq() < 1e-12 ) _axis.set( 0, 1, 0 ).applyQuaternion( quaternion ); // dead astern: yaw round
		_qi.copy( quaternion ).invert();
		_axis.normalize().applyQuaternion( _qi ); // into the body frame
		_w.copy( _axis ).multiplyScalar( Math.min( MAX_RATE, ang * GAIN ) );
		this.omega.lerp( _w, 1 - Math.exp( - dt * SMOOTH ) );
		const w = this.omega.length();
		if ( w * dt < 1e-9 ) return ang;
		_q.setFromAxisAngle( _axis.copy( this.omega ).multiplyScalar( 1 / w ), w * dt );
		quaternion.multiply( _q ).normalize();
		return ang;

	}

}
