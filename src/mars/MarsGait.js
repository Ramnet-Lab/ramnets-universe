// Mars' legs: a procedural compass gait for a robot of four rigid slabs on one hip axle ( docs/mars-locomotion.md ).
//
// Mechanics: the two outer slabs are one leg pair and the two inner slabs the other. Each pair pitches about the shared
// hip axle; each slab also slides along its own length on a short rail. A stance pair rocks over the edges of its flat
// soles ( heel edge, flat, toe edge ) so the edge it stands on never moves; the swing pair retracts up its rails, swings
// through and sets down on its heel edge exactly where the stance geometry puts it. Turning happens in place: the outer
// pair lifts and the body spins on the inner pair's joined soles. Everything here is kinematics in the floor plane of
// the eye frame ( metres, +y up ); no allocation after construction.
//
// Pose ( read every frame by MarsBody ):
//   yaw        heading; forward is ( sin yaw, 0, cos yaw ), right is ( cos yaw, 0, -sin yaw )
//   hip        { x, y, z } the axle's centre ( y over the floor level `floor` )
//   pitch[ p ] pair p's pitch about the axle, radians, + leans the top forward ( p 0: outer slabs 0 and 3, p 1: inner 1 and 2 )
//   len[ i ]   slab i's leg length, hip to the middle of its sole ( HIP when standing )
//
//   const g = new MarsGait( { hip: 0.74, depth: 0.16, floor: -1.66 } );
//   g.stand( x, z, yaw );  g.walk( dist, dir ) | g.turn( yaw );  each frame g.update( dt ); g.busy

export const PAIR_OF = [ 0, 1, 1, 0 ]; // slab -> pair
const CRUISE = 14 * Math.PI / 180, MAX_ANGLE = 16 * Math.PI / 180;
const LIFT = 0.045; // m toe clearance at mid-swing
const PUSH = 0.008; // m the stance pair extends along its rails at mid-stance
const DWELL = 0.07; // s both pairs planted at each foot strike
const TURN_LIFT = 0.03, TURN_RATE = 110 * Math.PI / 180, TURN_STEP = 60 * Math.PI / 180, TURN_UP = 0.2;
const TEMPO = { walk: 0.62, brisk: 0.48 };

const smooth = ( x ) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * ( 3 - 2 * x );
const wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );

export class MarsGait {

	constructor( { hip = 0.74, depth = 0.16, floor = 0, pitch = 0.214 } = {} ) {

		this.slabPitch = pitch; // m between neighbouring slabs' middles

		this.L = hip; // nominal leg length: the axle's height when standing
		this.hd = depth / 2; // half a sole's depth ( the heel and toe edges sit this far either side of its middle )
		this.floor = floor;
		this.yaw = 0;
		this.hip = { x: 0, y: floor + hip, z: 0 };
		this.pitch = new Float64Array( 2 );
		this.len = new Float64Array( [ hip, hip, hip, hip ] );
		this.mode = 'stand'; // stand | walk | turn
		this.pace = 'walk';
		this.onEvent = null; // ( type, pair, strength ) : 'strike', 'lift', 'spin', 'settle'

		// the current straight leg: origin, unit travel direction in the floor plane, and dir ( +1 forwards, -1 backwards )
		this.ox = 0; this.oz = 0; this.tx = 0; this.tz = 1; this.dir = 1;
		// steps: interior stance angles of the leg ( theta[ 0 ] and theta[ n ] are 0: start and end standing )
		this.theta = new Float64Array( 64 );
		this.n = 0; this.k = 0; this.u = 0; this.T = 1; this.dwell = 0;
		this.stancePair = 0;
		this.sS = 0; // along-track position of the stance pair's sole middle ( flat )
		this.h0 = 0; // along-track hip at the start of the step
		this.w0z = 0; this.w0y = 0; this.w1z = 0; this.w1y = 0; // swing sole middle: start and landing ( along track, height )
		this.h = 0; // along-track hip now
		this.stopAfter = false;

		// turning in place
		this.yaw0 = 0; this.yaw1 = 0; this.turnT = 0; this.turnDur = 0; this.turnGoal = 0;

		this.settle = 0; this.settleA = 0; // seconds since the rails took the load, and the dip's size ( m )
		this.travelled = 0; // m along the floor, for tests and sound

	}

	get busy() { return this.mode !== 'stand'; }

	// standing at ( x, z ) facing yaw, both pairs upright, every sole flat ( the docked pose )
	stand( x, z, yaw ) {

		this.mode = 'stand';
		this.yaw = yaw;
		this.hip.x = x; this.hip.z = z; this.hip.y = this.floor + this.L;
		this.pitch[ 0 ] = this.pitch[ 1 ] = 0;
		for ( let i = 0; i < 4; i ++ ) this.len[ i ] = this.L;
		this.settle = 10;

	}

	// g( theta ): how far the hip travels while a stance pair goes from upright to theta ( or from -theta to upright )
	reach( th ) { return this.L * Math.sin( th ) + this.hd * ( 1 - Math.cos( th ) ); }

	// the longest straight leg one stride covers, for planners
	get stride() { return 2 * this.reach( CRUISE ); }

	// walk dist metres straight ahead ( dir 1 ) or straight back ( dir -1 ) and stop exactly there
	walk( dist, dir = 1, pace = 'walk' ) {

		if ( ! ( dist > 0.01 ) ) return false;
		this.pace = pace;
		const m = Math.min( this.theta.length - 2, Math.max( 1, Math.ceil( dist / ( 2 * this.reach( CRUISE ) ) - 1e-9 ) ) );
		const g = dist / ( 2 * m );
		let th = Math.min( MAX_ANGLE, g / this.L ); // Newton on reach( th ) = g
		for ( let i = 0; i < 6; i ++ ) th -= ( this.reach( th ) - g ) / ( this.L * Math.cos( th ) + this.hd * Math.sin( th ) );
		th = Math.min( MAX_ANGLE, Math.max( 0, th ) );
		this.n = m + 1;
		this.theta[ 0 ] = 0;
		for ( let i = 1; i <= m; i ++ ) this.theta[ i ] = th;
		this.theta[ this.n ] = 0;
		this.dir = dir < 0 ? - 1 : 1;
		this.tx = this.dir * Math.sin( this.yaw ); this.tz = this.dir * Math.cos( this.yaw );
		this.ox = this.hip.x; this.oz = this.hip.z;
		this.h = 0; this.sS = 0;
		this.stancePair = 0; // the outer pair stands first; the inner pair ( the screen's ) makes the first swing
		this.stopAfter = false;
		this.k = 1;
		this._beginStep();
		this.mode = 'walk';
		return true;

	}

	// finish the step in progress with a stop ( a short closing step ): for holding when the way ahead is taken
	stopSoon() {

		if ( this.mode !== 'walk' || this.k >= this.n - 1 ) return;
		this.n = this.k + 1;
		this.theta[ this.n ] = 0;

	}

	// pivot in place to face yaw
	turn( yaw ) {

		const d = wrap( yaw - this.yaw );
		if ( Math.abs( d ) < 0.02 ) { this.yaw = yaw; return false; }
		this.turnGoal = this.yaw + d;
		this._beginTurnIncrement();
		this.mode = 'turn';
		return true;

	}

	_beginTurnIncrement() {

		const d = this.turnGoal - this.yaw;
		const step = Math.sign( d ) * Math.min( Math.abs( d ), TURN_STEP );
		// an increment that leaves a sliver goes halves
		const rest = Math.abs( d ) - Math.abs( step );
		const inc = rest > 0 && rest < 0.35 ? d / 2 : step;
		this.yaw0 = this.yaw; this.yaw1 = this.yaw + inc;
		this.turnT = 0;
		this.turnDur = 2 * TURN_UP + Math.abs( inc ) / TURN_RATE + 0.08;
		this.onEvent?.( 'lift', 0, 0.6 );

	}

	_beginStep() {

		const a = this.theta[ this.k - 1 ], b = this.theta[ this.k ], L = this.L, hd = this.hd;
		this.u = 0;
		this.dwell = this.k > 1 ? DWELL : 0;
		this.T = TEMPO[ this.pace ] * ( 0.42 + 0.58 * ( a + b ) / ( 2 * CRUISE ) );
		// the hip now ( stance pair at -a on its heel edge, anchored at sS )
		this.h0 = this.sS - L * Math.sin( a ) - hd * ( 1 - Math.cos( a ) );
		this.h = this.h0;
		// swing sole: where the previous stance left it ( at +a on its toe edge, nominal length ) ...
		this.w0z = this.h0 - L * Math.sin( a );
		this.w0y = hd * Math.sin( a );
		// ... to its landing at -b on its heel edge, under the hip's end of this step
		const h1 = this.sS + L * Math.sin( b ) + hd * ( 1 - Math.cos( b ) );
		this.w1z = h1 + L * Math.sin( b );
		this.w1y = hd * Math.sin( b );
		this.onEvent?.( 'lift', 1 - this.stancePair, 0.4 + 0.6 * b / CRUISE );

	}

	update( dt ) {

		dt = Math.min( Math.max( dt, 0 ), 0.1 );
		if ( this.mode === 'walk' ) this._walkFrame( dt );
		else if ( this.mode === 'turn' ) this._turnFrame( dt );
		else this._standFrame( dt );

	}

	_standFrame( dt ) {

		this.settle += dt;
		const dip = this._dip();
		for ( let i = 0; i < 4; i ++ ) this.len[ i ] = this.L + dip;
		this.pitch[ 0 ] = this.pitch[ 1 ] = 0;
		this.hip.y = this.floor + this.L + dip;

	}

	// the rails' damped dip after a foot strike or a stop ( negative: the hip sinks )
	_dip() {

		const t = this.settle;
		if ( t > 1.2 ) return 0;
		return - this.settleA * Math.sin( t * 16 ) * Math.exp( - t / 0.13 );

	}

	_walkFrame( dt ) {

		this.settle += dt;
		if ( this.dwell > 0 ) { this.dwell -= dt; this._pose( 0 ); return; }
		this.u += dt / this.T;
		if ( this.u >= 1 ) {

			this.u = 1;
			this._pose( 1 );
			// foot strike: the swing pair lands on its heel edge and takes the load
			const b = this.theta[ this.k ];
			this.settle = 0; this.settleA = 0.002 + 0.004 * Math.min( 1, b / CRUISE );
			this.onEvent?.( 'strike', 1 - this.stancePair, 0.35 + 0.65 * Math.min( 1, ( this.theta[ this.k - 1 ] + b ) / ( 2 * CRUISE ) ) );
			if ( this.k >= this.n ) {

				// standing again: re-anchor to the hip
				this.settleA = 0.006;
				this.onEvent?.( 'settle', 0, 1 );
				const x = this.hip.x, z = this.hip.z;
				this.stand( x, z, this.yaw );
				this.settle = 0;
				return;

			}

			// the new stance pair is the one that just landed, anchored where its flat sole lies
			const h1 = this.h;
			this.sS = h1 + this.L * Math.sin( b ) + this.hd * ( 1 - Math.cos( b ) );
			this.stancePair = 1 - this.stancePair;
			this.k ++;
			this._beginStep();
			return;

		}

		this._pose( this.u );

	}

	// the pose u of the way through the current step
	_pose( u ) {

		const a = this.theta[ this.k - 1 ], b = this.theta[ this.k ], L = this.L, hd = this.hd;
		const S = this.stancePair, W = 1 - S;
		// stance: the hip vaults over the planted edge, slow out of each strike, quick through the middle
		const w = u - 0.6 * Math.sin( 2 * Math.PI * u ) / ( 2 * Math.PI );
		const phi = - a + ( a + b ) * w;
		const ext = PUSH * Math.sin( Math.PI * w ) ** 2; // the push along the rails, zero at each strike
		const lS = L + ext;
		const sg = phi >= 0 ? 1 : - 1;
		this.h = this.sS + lS * Math.sin( phi ) + sg * hd * ( 1 - Math.cos( phi ) );
		const hy = lS * Math.cos( phi ) + hd * Math.abs( Math.sin( phi ) );

		// swing: lift first, travel, set straight down
		const p = smooth( ( u - 0.1 ) / 0.8 );
		const clear = LIFT * Math.sin( Math.PI * Math.min( 1, u ) ) * Math.min( 1, ( a + b ) / CRUISE + 0.25 );
		const sz = this.w0z + ( this.w1z - this.w0z ) * p;
		let psi = this.pitch[ W ] * this.dir, lW = L;
		for ( let i = 0; i < 3; i ++ ) {

			// the sole's middle sits half its depth times the slope above its lower edge, which keeps to the clearance
			const dz = sz - this.h, dy = clear + hd * Math.abs( Math.sin( psi ) ) - hy;
			lW = Math.hypot( dz, dy );
			psi = Math.atan2( - dz, - dy );

		}

		this.pitch[ S ] = phi * this.dir;
		this.pitch[ W ] = psi * this.dir;
		const dip = this._dip();
		for ( let i = 0; i < 4; i ++ ) this.len[ i ] = ( PAIR_OF[ i ] === S ? lS : lW ) + dip; // the rails give, the soles stay
		const prevX = this.hip.x, prevZ = this.hip.z;
		this.hip.x = this.ox + this.tx * this.h;
		this.hip.z = this.oz + this.tz * this.h;
		this.hip.y = this.floor + hy + dip;
		this.travelled += Math.hypot( this.hip.x - prevX, this.hip.z - prevZ );

	}

	_turnFrame( dt ) {

		this.turnT += dt;
		this.settle += dt;
		const t = this.turnT, D = this.turnDur, spin = D - 2 * TURN_UP - 0.08;
		// lift the outer pair, spin, lower; the inner pair carries the body throughout
		const up = smooth( t / TURN_UP ) * ( 1 - smooth( ( t - TURN_UP - spin - 0.04 ) / TURN_UP ) );
		const k = smooth( ( t - TURN_UP - 0.04 ) / Math.max( 0.01, spin ) );
		this.yaw = this.yaw0 + ( this.yaw1 - this.yaw0 ) * k;
		const dip = this._dip();
		this.len[ 0 ] = this.len[ 3 ] = this.L - TURN_LIFT * up + dip;
		this.len[ 1 ] = this.len[ 2 ] = this.L + dip;
		this.pitch[ 0 ] = this.pitch[ 1 ] = 0;
		this.hip.y = this.floor + this.L + dip;
		if ( t >= D ) {

			this.yaw = this.yaw1;
			this.len[ 0 ] = this.len[ 3 ] = this.len[ 1 ];
			this.settle = 0; this.settleA = 0.004;
			this.onEvent?.( 'strike', 0, 0.5 );
			if ( Math.abs( this.turnGoal - this.yaw ) > 1e-4 ) this._beginTurnIncrement();
			else { this.yaw = wrap( this.yaw ); this.mode = 'stand'; this.onEvent?.( 'settle', 0, 0.6 ); }

		}

	}

	// slab i's sole edges in the world: out[ 0..2 ] the heel edge's middle, out[ 3..5 ] the toe edge's ( for tests and sound ).
	// Returns the lower edge's height over the floor.
	edges( i, out ) {

		const p = this.pitch[ PAIR_OF[ i ] ], l = this.len[ i ], hd = this.hd;
		const s = Math.sin( p ), c = Math.cos( p );
		const fx = Math.sin( this.yaw ), fz = Math.cos( this.yaw ), rx = Math.cos( this.yaw ), rz = - Math.sin( this.yaw );
		const x0 = ( i - 1.5 ) * this.slabPitch;
		for ( let e = 0; e < 2; e ++ ) {

			// slab frame ( z forward, y up ) pitched: point ( y, z ) -> ( y c - z s, y s + z c )
			const zc = e ? hd : - hd, y = - l * c - zc * s, z = - l * s + zc * c;
			out[ e * 3 ] = this.hip.x + fx * z + rx * x0;
			out[ e * 3 + 1 ] = this.hip.y + y;
			out[ e * 3 + 2 ] = this.hip.z + fz * z + rz * x0;

		}

		return Math.min( out[ 1 ], out[ 4 ] ) - this.floor;

	}

}

