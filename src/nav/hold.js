// Attitude holds: the direction the nose is kept on. The hold names a world direction each frame ( from the velocity basis, or the node's
// burn ); the turn itself is the autopilot's ( flight/orbit/steer.js AutoSteer, rate limited and smoothed like the pilot's own turns ),
// through Nav.steer( dt ), the attitude-command entry point the app calls after ShipControl. The pilot's own steering keys always win:
// stability takes the heading they leave the nose on, the others wait until they let go.
//
//   hold.mode            'off' | 'stability' | 'prograde' | 'retrograde' | 'normal' | 'antinormal' | 'radialin' | 'radialout' | 'maneuver'
//   hold.desired( basis, nodeDir )           the world direction a mode points at ( null: none / stability )
import { Vector3, Quaternion } from '../engine/math/index.js';

// keys ( event codes ): 4 stability, 5 prograde, 6 normal, 7 radial out, 8 maneuver; with Shift the opposite of 5, 6 and 7. Digits 1 to 3
// pick the view and 0 goes home, so the holds take the rest of the row.
export const HOLDS = [
	{ id: 'stability', label: 'Stability', short: 'Stab', title: 'Stability: hold the current heading', key: 'Digit4', glyph: '4' },
	{ id: 'prograde', label: 'Prograde', short: 'Pro', title: 'Prograde', key: 'Digit5', glyph: '5' },
	{ id: 'retrograde', label: 'Retrograde', short: 'Retro', title: 'Retrograde', key: 'Digit5', shift: true, glyph: 'Shift 5' },
	{ id: 'normal', label: 'Normal', short: 'Norm', title: 'Normal', key: 'Digit6', glyph: '6' },
	{ id: 'antinormal', label: 'Anti-normal', short: 'Anti', title: 'Anti-normal', key: 'Digit6', shift: true, glyph: 'Shift 6' },
	{ id: 'radialin', label: 'Radial in', short: 'In', title: 'Radial in', key: 'Digit7', shift: true, glyph: 'Shift 7' },
	{ id: 'radialout', label: 'Radial out', short: 'Out', title: 'Radial out', key: 'Digit7', glyph: '7' },
	{ id: 'maneuver', label: 'Maneuver', short: 'Node', title: 'Maneuver: point at the node, burn throttled', key: 'Digit8', glyph: '8' },
];

const _q = new Vector3(), _qi = new Quaternion();

// the world direction ( x, y, z ) in the ship's own axes ( the nose is -z, x right, y up ), written into out ( a Vector3 )
export const toShipAxes = ( quat, x, y, z, out ) => out.set( x, y, z ).applyQuaternion( _qi.copy( quat ).invert() );

export class Hold {

	constructor() {

		this.mode = 'off';
		this.target = new Vector3( 0, 0, - 1 ); // the world heading kept by stability
		this.error = Math.PI; // rad between the nose and the held direction ( the burn gate reads it )
		this._want = null; // world direction of the current mode, set each frame by the controller
		this._capture = false;

	}

	set( mode ) {

		this.mode = this.mode === mode ? 'off' : mode; // the same button again releases it
		this._capture = this.mode === 'stability'; // stability keeps the heading the nose has when it is engaged
		this.error = Math.PI;

	}

	// the direction a mode wants, from the velocity basis ( orbitBasis ) and the node's burn direction
	desired( basis, nodeDir ) {

		const m = this.mode;
		if ( m === 'prograde' ) return basis.pro;
		if ( m === 'retrograde' ) return basis.pro.map( ( c ) => - c );
		if ( m === 'normal' ) return basis.nrm;
		if ( m === 'antinormal' ) return basis.nrm.map( ( c ) => - c );
		if ( m === 'radialout' ) return basis.rad;
		if ( m === 'radialin' ) return basis.rad.map( ( c ) => - c );
		if ( m === 'maneuver' ) return nodeDir;
		return null;

	}

	setWant( dir ) {

		this._want = dir;

	}

	// the world direction to turn the nose to this frame, or null ( off, the pilot steering, or nothing to point at ). quat: the craft's
	aim( steering, quat ) {

		if ( this.mode === 'off' ) return null;
		const f = _q.set( 0, 0, - 1 ).applyQuaternion( quat );
		let d;
		if ( this.mode === 'stability' ) {

			if ( steering || this._capture ) { this._capture = false; this.target.copy( f ); return null; } // the pilot's last heading becomes the one held
			d = this.target.toArray();

		} else {

			if ( steering || ! this._want ) { this.error = Math.PI; return null; } // not on the way to a direction: the burn gate must not keep an old angle
			d = this._want;

		}

		const l = Math.hypot( d[ 0 ], d[ 1 ], d[ 2 ] ) || 1;
		this.error = Math.acos( Math.min( 1, Math.max( - 1, ( f.x * d[ 0 ] + f.y * d[ 1 ] + f.z * d[ 2 ] ) / l ) ) );
		return d;

	}

}
