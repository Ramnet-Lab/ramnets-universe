import { Vector3, Quaternion, MathUtils } from '../engine/index.js';

const _turn = new Quaternion();
const _f = new Vector3();

const ACCEL = 0.5; // world units / s^2 at full throttle (placeholder Newtonian motion, replaced by the flight model in ship modes)
const D2R = Math.PI / 180;

// ---- the craft as a rigid body: a 14 x 6 x 2.5 m box ( length along the nose, width across the wings, height ) of 10 t.
// Principal moments of a solid box: I = m ( a^2 + b^2 ) / 12 about the axis perpendicular to the two sides a and b.
export const MASS = 10000; // kg
export const BOX = { length: 14, width: 6, height: 2.5 }; // m
export const INERTIA = {
	x: MASS * ( BOX.length ** 2 + BOX.height ** 2 ) / 12, // pitch: about the wing axis
	y: MASS * ( BOX.length ** 2 + BOX.width ** 2 ) / 12, // yaw: about the vertical axis
	z: MASS * ( BOX.width ** 2 + BOX.height ** 2 ) / 12, // roll: about the nose axis
};
// RCS: a couplet of jets, force F each, lever arm L from the centre of mass: torque = 2 F L. Pitch and yaw jets sit at the nose and tail
// ( 7 m ), roll jets at the wingtips ( 2.1 m: the thrusters sit inboard of the 3 m half width ).
export const RCS_FORCE = 850; // N per jet
export const RCS_ARM = { x: 7, y: 7, z: 2.1 }; // m
export const TORQUE = { x: 2 * RCS_FORCE * RCS_ARM.x, y: 2 * RCS_FORCE * RCS_ARM.y, z: 2 * RCS_FORCE * RCS_ARM.z }; // N m
// angular acceleration, rad / s^2: about 4 deg/s^2 pitch and yaw, 6 deg/s^2 roll
export const ALPHA = { x: TORQUE.x / INERTIA.x, y: TORQUE.y / INERTIA.y, z: TORQUE.z / INERTIA.z };
// commanded rate limits, rad / s
export const RATE_LIMIT = { x: 15 * D2R, y: 15 * D2R, z: 15 * D2R };
export const MAX_RATE = RATE_LIMIT.x; // pitch / yaw limit, the one holds use

const STICK_PER_PX = 0.005; // virtual stick deflection per pixel of mouse
const STICK_TAU = 0.35; // s: the stick springs back to centre with this time constant
const ASSIST_DEADBAND = 0.03; // rad / s of pilot steering that releases a hold's steering
export const SPOOL_UP = 2; // s: main engine, 0 to full
export const SPOOL_DOWN = 1; // s: main engine, full to 0

// the main engine level ( -1 .. 1, S reverses ): rises over SPOOL_UP seconds, falls over SPOOL_DOWN, goes through zero to reverse
export function spoolEngine( level, cmd, dt ) {

	const goal = level * cmd < 0 ? 0 : cmd;
	const rate = Math.abs( goal ) > Math.abs( level ) ? 1 / SPOOL_UP : 1 / SPOOL_DOWN;
	const d = goal - level, step = rate * dt;
	return Math.abs( d ) <= step ? goal : level + Math.sign( d ) * step;

}

// Flight model of the craft's attitude and main engine. W / S throttle forward / back, the mouse moves a virtual stick, arrow keys
// deflect it fully, A / D roll. The stick commands a rate ( deflection x limit ); the RCS jets accelerate the craft at a fixed torque
// toward it, and counter-fire at the same torque when the stick returns to centre. Angular momentum persists between jet firings.
// A general-relativistic model replaces the translation by writing the same Ship fields ( position, quaternion, velocity, throttle ).
export class ShipControl {

	constructor( ship, input ) {

		this.ship = ship;
		this.input = input;
		this.omega = new Vector3(); // local angular rate (rad/s): x pitch, y yaw, z roll
		this.rcs = new Vector3(); // jet firing, -1 .. 1 of full torque per axis: what the plume and the sound follow
		this.accel = new Vector3(); // the angular acceleration actually applied this step ( rad / s^2 )
		this.stick = new Vector3(); // virtual stick, -1 .. 1: x pitch, y yaw ( the mouse ); roll comes from the keys
		this.engine = 0; // main engine level -1 .. 1 ( spooled )
		this.forced = null; // tests: { throttle, rcs: [ x, y, z ] }
		this.cmd = null; // The helm supplies the throttle setting, fine burns and pulse duration.
		this.assist = null; // ( dt, steering, tgt ) => void: an attitude hold; writes tgt.x / tgt.y ( rad / s ) when the pilot is not steering
		this.mouseSteer = true; // false: the mouse does not steer (the cockpit moves the pilot's head with it); keys still work
		this._tgt = new Vector3();

	}

	update( dt, active, axes = null ) {

		const s = this.ship, inp = this.input;
		let cmd = 0, ab = false;
		const tgt = this._tgt.set( 0, 0, 0 );
		const st = this.stick;
		// the stick springs to centre whether or not it is live
		st.multiplyScalar( Math.exp( - dt / STICK_TAU ) );
		if ( active ) {

			const look = inp.consumeLook();
			if ( ! this.mouseSteer ) { look.x = 0; look.y = 0; st.set( 0, 0, 0 ); }
			cmd = this.cmd ? this.cmd.throttle : ( inp.down( 'KeyW' ) ? 1 : 0 ) - ( inp.down( 'KeyS' ) ? 1 : 0 );
			let roll = ( inp.down( 'KeyD' ) ? 1 : 0 ) - ( inp.down( 'KeyA' ) ? 1 : 0 );
			ab = this.cmd ? this.cmd.afterburner : inp.down( 'ShiftLeft' ) || inp.down( 'ShiftRight' );
			// mouse deltas move the stick; arrow keys hold it at full deflection
			st.x = MathUtils.clamp( st.x - look.y * STICK_PER_PX, - 1, 1 );
			st.y = MathUtils.clamp( st.y - look.x * STICK_PER_PX, - 1, 1 );
			let kx = ( inp.down( 'ArrowDown' ) ? 1 : 0 ) - ( inp.down( 'ArrowUp' ) ? 1 : 0 ); // flight-stick convention: Up pushes the nose down
			let ky = ( inp.down( 'ArrowLeft' ) ? 1 : 0 ) - ( inp.down( 'ArrowRight' ) ? 1 : 0 );
			if ( axes ) {

				kx += axes.pitch;
				ky += axes.yaw;
				roll = MathUtils.clamp( roll + axes.roll, - 1, 1 );

			}
			tgt.x = MathUtils.clamp( st.x + kx, - 1, 1 ) * RATE_LIMIT.x;
			tgt.y = MathUtils.clamp( st.y + ky, - 1, 1 ) * RATE_LIMIT.y;
			tgt.z = - roll * RATE_LIMIT.z;

			// an attitude hold ( nav/hold.js ) writes the pitch and yaw rate target while the pilot is not steering
			if ( this.assist ) this.assist( dt, Math.abs( tgt.x ) + Math.abs( tgt.y ) > ASSIST_DEADBAND, tgt );
			tgt.clampLength( 0, MAX_RATE );

		}

		// Slew toward the commanded body rate along a straight line. The slowest jet pair sets
		// the time to target, so switching axes respects both torque and the total rate limit.
		const w = this.omega;
		const delta = this.accel.subVectors( tgt, w );
		const seconds = Math.max( Math.abs( delta.x ) / ALPHA.x, Math.abs( delta.y ) / ALPHA.y, Math.abs( delta.z ) / ALPHA.z );
		if ( seconds > 0 && dt > 0 ) {

			delta.divideScalar( Math.max( seconds, dt ) );
			if ( seconds <= dt ) w.copy( tgt );
			else w.addScaledVector( delta, dt );

		} else delta.set( 0, 0, 0 );
		this.rcs.copy( delta ).divide( ALPHA );

		if ( this.forced ) {

			cmd = this.forced.throttle;
			this.engine = cmd;
			if ( this.forced.rcs ) this.rcs.set( ...this.forced.rcs );

		} else this.engine = spoolEngine( this.engine, cmd, dt );

		const rate = w.length();
		if ( rate > 0 ) s.quaternion.multiply( _turn.setFromAxisAngle( _f.copy( w ).divideScalar( rate ), rate * dt ) ).normalize();

		// thrust along the nose; the plume follows the spooled forward level only
		_f.set( 0, 0, - 1 ).applyQuaternion( s.quaternion );
		s.velocity.addScaledVector( _f, ( this.forced ? 0 : this.engine ) * ACCEL * ( ab ? 2 : 1 ) * dt );
		s.position.addScaledVector( s.velocity, dt );
		const throttle = this.forced ? this.forced.throttle : Math.max( this.engine, 0 ) * ( ab ? 1 : 0.55 );
		s.update( dt, { throttle, rcs: this.rcs } );

	}

}
