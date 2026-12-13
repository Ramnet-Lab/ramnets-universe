// Mars on his feet: where he is going and why ( behaviour ), getting there ( straight legs from MarsNav, walked by MarsGait,
// with doors and the player in the way ), and where his slabs are ( the meshes' transforms ). Eye-frame metres.
//
// Behaviours ( `mode` ):
//   docked   standing in his dock at the pilot's shoulder ( the layout's MARS pose: every slab exactly where the ship builds it )
//   roam     touring purposeful spots ( a window, the science desk, the chart table, the lounge, systems, engineering ... ),
//            idling at each, then back to the dock to rest; the default while the cockpit is open
//   come     to the player, stopping a little short and turning to face them
//   follow   keeping a couple of metres behind the player until told otherwise
//   goto     to a named spot, and staying there
//   stay     standing where he is
//   return   back to the dock
//
//   const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors } );
//   each frame: m.update( dt, playerFeet | null );  m.applyTo( meshes, quads.mars )
//   m.command( 'come' | 'follow' | 'dock' | 'stay' | 'roam' | 'goto', name )
//
// Per frame: the gait's kinematics, two checks along the way ahead ( the player, a closed door ) and eight mesh transforms;
// no allocation. Paths ( A* on the grid, 1 to 5 ms ) are planned only when a leg list runs out or is blocked.

import { Vector3, Quaternion } from '../engine/index.js';
import { MarsGait, PAIR_OF } from './MarsGait.js';
import { MarsNav } from './MarsNav.js';

export const HIP = 0.8235; // m: the hip axle's height, at the hinge of his bars ( layout MARS.hinge, docs/mars-locomotion.md )
const CLEAR = 0.5; // m: nav clearance from his centre ( half his width, 0.455, and a margin )
const PLAYER_R = 0.23; // the walker's body radius ( CABIN_WALK.radius )
const KEEP = 0.75; // m he keeps between his footprint and the player's body
const COME_DIST = 1.3, FOLLOW_DIST = 1.9;
const PORCH = 0.95; // m behind the dock
const DOCK_REST = [ 70, 120 ], SPOT_REST = [ 14, 30 ], TOUR = [ 2, 4 ];

const _q = new Quaternion(), _q2 = new Quaternion(), _qd = new Quaternion(), _v = new Vector3();
const _Y = new Vector3( 0, 1, 0 ), _X = new Vector3( 1, 0, 0 );
const wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );
const rand = ( [ a, b ] ) => a + Math.random() * ( b - a );

// Purposeful spots, hull metres ( SEAT is subtracted ): where he stands ( snapped to the nearest free floor ) and what he looks at
export const SPOTS = {
	window: { at: [ 9.3, 1.0 ], look: [ 14, 1.0 ], say: 'the starboard windows' },
	portWindow: { at: [ - 9.3, 1.0 ], look: [ - 14, 1.0 ], say: 'the port windows' },
	bow: { at: [ - 2.6, - 6.9 ], look: [ - 3.2, - 12 ], say: 'the bow' },
	science: { at: [ 2.6, - 1.8 ], look: [ 3.35, - 2.85 ], say: 'the science station' },
	browser: { at: [ - 2.6, - 1.8 ], look: [ - 3.35, - 2.85 ], say: 'the holo browser' },
	chart: { at: [ 1.9, - 0.1 ], look: [ 0, - 0.1 ], say: 'the chart table' },
	orrery: { at: [ - 4.2, 3.4 ], look: [ - 4.2, 2.0 ], say: 'the orrery' },
	lounge: { at: [ - 2.35, 6.95 ], look: [ - 1.5, 9.1 ], say: 'the crew lounge' }, // by the garden, out of the sofa's view of the film screen
	systems: { at: [ 2.5, 8.0 ], look: [ 3.4, 8.0 ], say: 'the systems room' },
	// the aft rooms: the quarters and the mess fill the saucer's aft quadrants, engineering the aft spine ( he stands inside its door,
	// clear of the reactor at the room's centre )
	quarters: { at: [ - 7.7, 11.9 ], look: [ - 10.5, 12.8 ], say: 'the crew quarters' }, // aft of the bean bag, off the rug, at the window
	mess: { at: [ 7.5, 10.0 ], look: [ 11, 9.0 ], say: 'the mess' },
	engineering: { at: [ 0, 18.3 ], look: [ 0, 20.5 ], say: 'engineering' },
};
// spot keys other cabins use that name an Asterline room: the shared "aft" ( the Ranger's aft hatch ) is engineering here
const ALIAS = { aft: 'engineering' };
const ROAM = [ 'window', 'portWindow', 'bow', 'science', 'chart', 'orrery', 'lounge', 'quarters', 'systems', 'mess', 'engineering', 'browser' ];

export class MarsBody {

	// spots: another cabin's places ( the same form as SPOTS, in that hull's metres ); he tours all of them
	constructor( { walk, seat, layout, doors = null, spots = SPOTS } ) {

		this.walk = walk;
		this.spots = spots;
		this.tourOf = spots === SPOTS ? ROAM : Object.keys( spots );
		this.seat = seat;
		this.M = layout;
		this.doors = doors; // ShipDoors ( open[], blocks() ), read only: Mars opens doors by walking up to them like anyone
		this.dockX = layout.base.x; this.dockZ = layout.base.z;
		this.dockYaw = Math.atan2( layout.normal.x, layout.normal.z );
		this.hipH = layout.hinge ?? HIP;
		this.halfW = 2 * layout.pitch; // half his width, to the outer bars' edges ( and half a seam )
		this.gait = new MarsGait( { hip: this.hipH, depth: layout.d, floor: layout.base.y, pitch: layout.pitch } );
		this.gait.stand( this.dockX, this.dockZ, this.dockYaw );
		this.gait.onEvent = ( type, pair, k ) => this.onStep?.( type, pair, k, this.gait.hip );
		this.nav = null; // built on the first departure ( about 10 ms )
		this.mode = 'docked';
		this.pinned = false; // stays docked ( tests and ?mars=dock )
		this.hold = false; // stands still where he is ( his screen is being read )
		this.rest = rand( DOCK_REST ); // s until the next tour leaves
		this.tour = 0; // spots left in this tour
		this.spot = null; // the spot name he is going to / standing at
		this.legs = null; this.leg = 0; // the plan: [ [ x, z ], ... ] and the index of the point being walked to
		this.face = null; // yaw to turn to on arrival ( null: keep )
		this.wait = 0; // s blocked ( by the player or a door )
		this.replans = 0;
		this.goal = null; // [ x, z ] of the current plan's end
		this.onStep = null; // ( type, pair, strength, hip ): footfalls and servos ( MarsSound )
		this.onArrive = null; // ( mode, spot )
		this.player = null; // the player's feet ( eye frame ) or null while seated
		this.idleY = new Float64Array( 4 ); // the cockpit's idle slide of the outer slabs ( m, along the slab ), while standing
		this.presence = { x: 0, z: 0 }; // where the doors see him ( ShipDoors ), null while docked
		this.dockHip = new Vector3( this.dockX, layout.base.y + this.hipH, this.dockZ );
		_qd.setFromAxisAngle( _Y, this.dockYaw ); this.dockQ = _qd.clone().invert();

	}

	get docked() { return this.mode === 'docked'; }
	get moving() { return this.gait.busy || !! this.legs; }
	get x() { return this.gait.hip.x; }
	get z() { return this.gait.hip.z; }
	get yaw() { return this.gait.yaw; }

	_nav() {

		// obstacles[ 2 ] is his own dock box; obstacles[ 0 ] the helm console's, whose wings reach past it at his side of the binnacle
		// and the dock's two guide posts stand in for the dock box ( layout MARS.post )
		// A cabin with no dock posts ( the Ranger's ) gives the floor his centre may stand on as its walk areas: nothing to grow or skip
		if ( ! this.nav && ! this.M.post ) this.nav = new MarsNav( this.walk, { seat: this.seat, radius: this.walk.radius ?? CLEAR } );
		if ( ! this.nav ) {

			const M = this.M, r = ( this.walk.radius ?? 0.23 ) + M.post.r;
			const posts = [ - M.post.x, M.post.x ].map( ( k ) => {

				const x = M.base.x + M.right.x * k - M.normal.x * M.post.back, z = M.base.z + M.right.z * k - M.normal.z * M.post.back;
				return { min: [ x - r, 0, z - r ], max: [ x + r, 0, z + r ] };

			} );
			this.nav = new MarsNav( this.walk, { seat: this.seat, radius: CLEAR, skip: [ this.walk.obstacles[ 2 ] ], extra: new Map( [ [ this.walk.obstacles[ 0 ], 0.18 ] ] ), boxes: posts } );

		}
		return this.nav;

	}

	spotPose( name ) {

		const s = this.spots[ name ];
		if ( ! s ) return null;
		const x = s.at[ 0 ] - this.seat.x, z = s.at[ 1 ] - this.seat.z;
		const p = this._nav().nearestFree( x, z, 2.5 ) || [ x, z ];
		return { x: p[ 0 ], z: p[ 1 ], yaw: Math.atan2( s.look[ 0 ] - this.seat.x - p[ 0 ], s.look[ 1 ] - this.seat.z - p[ 1 ] ) };

	}

	// a request from the chat, a key or the App. Returns false when it cannot be done ( an unknown spot, no way there )
	command( what, name ) {

		if ( this.pinned && what !== 'dock' ) return false;
		switch ( what ) {

			case 'come': this.mode = 'come'; return this._planToPlayer( COME_DIST ) || !! this.player;
			case 'follow': this.mode = 'follow'; this._planToPlayer( FOLLOW_DIST ); return true;
			case 'stay': this.mode = 'stay'; this._halt(); return true;
			case 'roam': this.mode = 'roam'; this.tour = Math.round( rand( TOUR ) ); this._nextSpot(); return true;
			case 'dock': if ( this.mode === 'docked' ) return true; this.mode = 'return'; return this._planDock();
			case 'goto': {

				if ( ! this.spots[ name ] && this.spots === SPOTS ) name = ALIAS[ name ] ?? name;
				if ( ! this.spots[ name ] ) return false;
				this.mode = 'goto'; this.spot = name;
				const p = this.spotPose( name );
				return this._plan( p.x, p.z, p.yaw );

			}
			default: return false;

		}

	}

	// stop at the next foot strike and drop the plan
	_halt() {

		this.legs = null; this.face = null;
		this.gait.stopSoon();

	}

	// the dock's porch: straight behind the dock, between the posts and out. He backs out to it and walks in from it.
	// A layout whose dock opens to the front gives a negative porch ( metres behind ): he walks out forwards and backs in
	get porch() { const d = this.M.porch ?? PORCH; return [ this.dockX - this.M.normal.x * d, this.dockZ - this.M.normal.z * d ]; }

	_atDock() { return Math.hypot( this.gait.hip.x - this.dockX, this.gait.hip.z - this.dockZ ) < 0.02; }

	_plan( x, z, faceYaw = null, avoid = null ) {

		const g = this.gait.hip, nav = this._nav(), P = this.porch;
		const out = this._atDock(), home = Math.hypot( x - this.dockX, z - this.dockZ ) < 0.02;
		if ( out && home ) return false;
		const from = out ? P : [ g.x, g.z ], to = home ? P : [ x, z ];
		const legs = nav.path( from[ 0 ], from[ 1 ], to[ 0 ], to[ 1 ], avoid );
		if ( ! legs ) return false;
		if ( out ) legs.unshift( [ g.x, g.z ] ); // backwards out between the posts ( a short leg behind him: see _standing )
		if ( home ) legs.push( [ this.dockX, this.dockZ ] ); // forwards in
		this.legs = legs; this.leg = 1; this.face = faceYaw; this.goal = legs[ legs.length - 1 ]; this.wait = 0;
		this.backIn = home && this.M.porch < 0; // the last leg, from a porch in front of the dock, is walked backwards
		return true;

	}

	_planDock() {

		return this._plan( this.dockX, this.dockZ, this.dockYaw );

	}

	_planToPlayer( dist ) {

		const p = this.player;
		if ( ! p ) return false;
		const g = this.gait.hip, nav = this._nav();
		// the free floor dist from the player, on the side Mars comes from
		let dx = g.x - p.x, dz = g.z - p.z;
		const l = Math.hypot( dx, dz ) || 1;
		dx /= l; dz /= l;
		let best = null;
		for ( let k = 0; k < 12 && ! best; k ++ ) {

			const a = ( k % 2 ? 1 : - 1 ) * Math.ceil( k / 2 ) * 0.45, c = Math.cos( a ), s = Math.sin( a );
			const tx = p.x + ( dx * c - dz * s ) * dist, tz = p.z + ( dx * s + dz * c ) * dist;
			if ( nav.free( tx, tz ) ) best = [ tx, tz ];

		}

		if ( ! best ) best = nav.nearestFree( p.x, p.z, 2.5, { x: p.x, z: p.z, r: dist * 0.8 } );
		if ( ! best ) return false;
		if ( Math.hypot( best[ 0 ] - g.x, best[ 1 ] - g.z ) < 0.25 ) { this.legs = [ [ g.x, g.z ] ]; this.leg = 1; this.face = Math.atan2( p.x - g.x, p.z - g.z ); this.goal = best; return true; }
		return this._plan( best[ 0 ], best[ 1 ], Math.atan2( p.x - best[ 0 ], p.z - best[ 1 ] ), { x: p.x, z: p.z, r: CLEAR + PLAYER_R + 0.1 } );

	}

	_nextSpot() {

		if ( this.tour <= 0 ) { this.mode = 'return'; if ( ! this._planDock() ) this.mode = 'stay'; return; }
		this.tour --;
		const options = this.tourOf.filter( ( n ) => n !== this.spot );
		for ( let k = 0; k < 6; k ++ ) {

			const n = options[ Math.floor( Math.random() * options.length ) ];
			const p = this.spotPose( n );
			if ( p && this._plan( p.x, p.z, p.yaw ) ) { this.spot = n; return; }

		}

		this.mode = 'return'; this._planDock();

	}

	// each frame. player: the walker's feet ( eye frame ) or null while seated
	update( dt, player = null ) {

		this.player = player;
		const g = this.gait;
		if ( this.mode === 'docked' ) {

			this.presence = null;
			if ( ! this.pinned && ! this.hold ) {

				this.rest -= dt;
				if ( this.rest <= 0 ) { this.mode = 'roam'; this.tour = Math.round( rand( TOUR ) ); this.spot = null; this._nextSpot(); if ( ! this.legs ) { this.mode = 'docked'; this.rest = rand( DOCK_REST ); } }

			}

		} else this.presence = g.hip;

		if ( g.busy ) {

			if ( g.mode === 'walk' ) {

				// the way ahead, as far as this leg goes: the player or a closed door on it stops him at the next foot strike
				const t = this.legs && this.legs[ this.leg ];
				const ahead = t ? Math.min( 1.15, Math.hypot( t[ 0 ] - g.hip.x, t[ 1 ] - g.hip.z ) ) : 1.15;
				if ( this._blockedAhead( ahead ) ) g.stopSoon();

			}
			g.update( dt );
			return;

		}

		g.update( dt ); // standing: the rails settle
		if ( this.hold ) return;
		this._standing( dt );

	}

	_standing( dt ) {

		const g = this.gait, h = g.hip;
		if ( this.legs ) {

			// the next leg ( or the arrival )
			while ( this.leg < this.legs.length && Math.hypot( this.legs[ this.leg ][ 0 ] - h.x, this.legs[ this.leg ][ 1 ] - h.z ) < 0.03 ) this.leg ++;
			if ( this.leg >= this.legs.length ) {

				if ( this.face !== null && Math.abs( wrap( this.face - g.yaw ) ) > 0.04 ) { g.turn( this.face ); return; }
				this.legs = null;
				this._arrived();
				return;

			}

			const [ tx, tz ] = this.legs[ this.leg ];
			const dx = tx - h.x, dz = tz - h.z, d = Math.hypot( dx, dz ), head = Math.atan2( dx, dz );
			// a short leg against the way he faces is walked backwards ( into the dock, a step back from the player )
			const back = ( d < 1.0 && Math.abs( wrap( head - g.yaw ) ) > 2.2 ) || ( this.backIn && this.leg === this.legs.length - 1 );
			const yaw = back ? wrap( head + Math.PI ) : head;
			if ( Math.abs( wrap( yaw - g.yaw ) ) > 0.035 ) { g.turn( yaw ); return; }
			let go = d;
			// a door on the leg that is not open: walk up to a metre short of it, then wait there for it
			const door = this.doors && this._nav().doorOn( h.x, h.z, tx, tz );
			if ( door && this.doors.open[ door.i ] < 0.95 ) go = Math.min( go, door.at - 1.0 );
			if ( go > 0.05 && this._blockedAhead( Math.min( go, 1.2 ), back ? - 1 : 1 ) ) go = 0;
			if ( go > 0.05 ) {

				this.wait = 0;
				g.walk( go, back ? - 1 : 1, d > 4 && this.mode !== 'come' ? 'brisk' : 'walk' );
				return;

			}

			// blocked: wait, then go round the player, then give up
			this.wait += dt;
			if ( this.wait > 2.5 && this.player && this.replans < 3 ) {

				this.replans ++;
				const goal = this.goal, face = this.face;
				if ( ! this._plan( goal[ 0 ], goal[ 1 ], face, { x: this.player.x, z: this.player.z, r: CLEAR + PLAYER_R + KEEP - 0.3 } ) ) this.wait = 0;

			} else if ( this.wait > 12 ) { this.legs = null; this.mode = this.mode === 'return' ? 'return' : 'stay'; this.wait = 0; }
			return;

		}

		this.replans = 0;
		const p = this.player;
		switch ( this.mode ) {

			case 'roam':
				this.rest -= dt;
				if ( this.rest <= 0 ) this._nextSpot();
				break;
			case 'follow':
				if ( p && Math.hypot( p.x - h.x, p.z - h.z ) > FOLLOW_DIST + 1.0 ) this._planToPlayer( FOLLOW_DIST );
				else if ( p ) this._faceToward( p, dt );
				break;
			case 'come':
				if ( p && Math.hypot( p.x - h.x, p.z - h.z ) > COME_DIST + 1.5 ) this._planToPlayer( COME_DIST );
				else if ( p ) this._faceToward( p, dt );
				break;
			case 'return':
				if ( Math.hypot( h.x - this.dockX, h.z - this.dockZ ) < 0.04 && Math.abs( wrap( g.yaw - this.dockYaw ) ) < 0.04 ) {

					g.stand( this.dockX, this.dockZ, this.dockYaw ); g.settle = 0; g.settleA = 0.004;
					this.mode = 'docked'; this.rest = rand( DOCK_REST );
					this.onArrive?.( 'docked', null );

				} else if ( ! this._planDock() ) this.mode = 'stay';
				break;

		}

	}

	// turn to someone who walked round him, when they are well off to one side
	_faceToward( p, dt ) {

		const g = this.gait, want = Math.atan2( p.x - g.hip.x, p.z - g.hip.z );
		if ( Math.abs( wrap( want - g.yaw ) ) > 0.7 ) g.turn( want );

	}

	_arrived() {

		switch ( this.mode ) {

			case 'roam': this.rest = rand( SPOT_REST ); this.onArrive?.( 'spot', this.spot ); break;
			case 'goto': this.mode = 'stay'; this.onArrive?.( 'spot', this.spot ); break;
			case 'come': this.onArrive?.( 'player', null ); break;
			case 'follow': break;
			case 'return': break; // _standing() docks him

		}

	}

	// the player or a closed door within `ahead` metres of the way he is walking ( dir: +1 forwards, -1 backwards )
	_blockedAhead( ahead, dir = this.gait.dir ) {

		const g = this.gait, h = g.hip;
		const fx = dir * Math.sin( g.yaw ), fz = dir * Math.cos( g.yaw );
		const p = this.player;
		if ( p ) {

			const rx = p.x - h.x, rz = p.z - h.z, a = rx * fx + rz * fz, l = Math.abs( rx * fz - rz * fx );
			// the player's body within his width plus the keep-out, ahead of his front edge
			if ( a > - 0.2 && a < ahead + 0.08 + PLAYER_R + KEEP && l < this.halfW + PLAYER_R + 0.25 ) return true;

		}

		const d = this.doors;
		if ( d ) {

			// a door threshold within reach that is not fully open
			const nav = this._nav();
			for ( let i = 0; i < nav.doors.length; i ++ ) {

				if ( d.open[ i ] >= 0.95 ) continue;
				const D = nav.doors[ i ];
				const ax = D.axis === 'z' ? h.z - D.z : h.x - D.x, across = D.axis === 'z' ? h.x - D.x : h.z - D.z;
				const v = D.axis === 'z' ? fz : fx;
				if ( Math.abs( across ) > D.width / 2 + 0.5 || Math.abs( v ) < 0.2 ) continue;
				const t = - ax / v; // metres along the walk to the threshold
				if ( t > 0 && t < ahead + 0.6 ) return true;

			}

		}

		return false;

	}

	// the walker's feet at ( x, z ) would stand inside Mars' footprint ( grown by the walker's radius r )
	blocksWalker( x, z, r = PLAYER_R ) {

		if ( this.mode === 'docked' ) return false; // the dock's own walk box covers him there
		const g = this.gait, dx = x - g.hip.x, dz = z - g.hip.z;
		if ( dx * dx + dz * dz > 1.2 ) return false;
		const s = Math.sin( g.yaw ), c = Math.cos( g.yaw );
		const lz = dx * s + dz * c, lx = dx * c - dz * s;
		return Math.abs( lx ) < 2 * this.M.pitch + r && Math.abs( lz ) < 0.3 + r;

	}

	// ---- the meshes: every part was built in the docked pose ( ship space ), so each frame each gets the transform that
	// carries the docked pose to the current one: current pair frame * docked pair frame^-1

	// pair p's current frame ( rotation q, origin o at the hip ) for slab i's rail offset
	_frame( i, q, o ) {

		const g = this.gait;
		q.setFromAxisAngle( _Y, g.yaw ).multiply( _q2.setFromAxisAngle( _X, g.pitch[ PAIR_OF[ i ] ] ) );
		const along = this.hipH - g.len[ i ] + ( g.busy ? 0 : this.idleY[ i ] ); // the bar slides down its rail when its leg lengthens
		o.set( 0, along, 0 ).applyQuaternion( q ).add( g.hip );

	}

	// set a mesh to the transform of slab i's frame
	_place( mesh, i ) {

		this._frame( i, _q, _v );
		mesh.quaternion.copy( _q ).multiply( this.dockQ );
		mesh.position.copy( this.dockHip ).applyQuaternion( mesh.quaternion ).negate().add( _v );

	}

	// TARS' model ( src/cockpit/TarsRig.js ): each part rides its bar, with its speech motion ( a turn rq and an offset off in the
	// docked frame ) applied first
	applyParts( parts ) {

		for ( const p of parts ) {

			const m = p.mesh;
			this._place( m, p.i );
			m.position.add( _v.copy( p.off ).applyQuaternion( m.quaternion ) );
			m.quaternion.multiply( p.rq );

		}

	}

	// slabs[ 4 ], inner: the meshes riding the inner pair ( the screen: slab 1 ), quad: the screen's quad, kept current
	applyTo( slabs, inner, quad, quad0 ) {

		for ( let i = 0; i < slabs.length; i ++ ) this._place( slabs[ i ], i );
		for ( const m of inner ) if ( m ) this._place( m, 1 );
		if ( quad && quad0 ) {

			const m = slabs[ 1 ] || inner[ 0 ];
			quad.center.copy( quad0.center ).applyQuaternion( m.quaternion ).add( m.position );
			quad.right.copy( quad0.right ).applyQuaternion( m.quaternion );
			quad.up.copy( quad0.up ).applyQuaternion( m.quaternion );
			quad.normal.copy( quad0.normal ).applyQuaternion( m.quaternion );

		}

	}

}
