// Mars on foot ( src/mars/MarsGait.js, MarsNav.js, MarsBody.js ): the gait never slides or sinks a sole, the docked pose is the
// layout's exactly, he reaches every room through the real doors and returns to his dock without his body touching a wall,
// a piece of furniture or the hull, and he keeps clear of the player ( who cannot walk into him either ).
//   node test/mars-walk.mjs
import assert from 'node:assert/strict';
import { Vector3, Quaternion } from '../src/engine/index.js';
import { CABIN_WALK, SEAT } from '../src/ship/ShipGeometry.js';
import '../src/ship/BridgeProps.js';
import '../src/cockpit/Stations.js';
import '../src/cockpit/HoloBrowser.js';
import { MARS, DEG } from '../src/cockpit/layout.js';
import { TarsRig } from '../src/cockpit/TarsRig.js';
import { ShipDoors } from '../src/ship/ShipDoors.js';
import { MarsGait, PAIR_OF } from '../src/mars/MarsGait.js';
import { MarsBody, SPOTS, HIP } from '../src/mars/MarsBody.js';

const DT = 1 / 60;
const FLOOR = MARS.base.y;

// ---- 1. the gait: planted edges stay put, no sole goes through the floor, the rails stay in range, he stops where asked
{

	const g = new MarsGait( { hip: HIP, depth: MARS.d, floor: FLOOR, pitch: MARS.pitch } );
	g.stand( 0.5, 2, 0.3 );
	const e = new Float64Array( 6 ), prev = [];
	let slip = 0, depth = 0, lenMin = 9, lenMax = 0, pitchMax = 0, strikes = 0, lifts = 0;
	g.onEvent = ( t ) => { if ( t === 'strike' ) strikes ++; if ( t === 'lift' ) lifts ++; };
	const run = () => {

		for ( let n = 0; n < 6000 && g.busy; n ++ ) {

			const hx = g.hip.x, hz = g.hip.z, mode = g.mode;
			g.update( DT );
			for ( let i = 0; i < 4; i ++ ) {

				g.edges( i, e );
				for ( let k = 0; k < 2; k ++ ) {

					const h = e[ k * 3 + 1 ] - FLOOR, q = prev[ i * 2 + k ];
					depth = Math.min( depth, h );
					// an edge on the floor ( within 0.5 mm ) in two frames running has not moved along it
					if ( mode === 'walk' && h < 5e-4 && q && q[ 1 ] < 5e-4 ) slip = Math.max( slip, Math.hypot( e[ k * 3 ] - q[ 0 ], e[ k * 3 + 2 ] - q[ 2 ] ) );
					prev[ i * 2 + k ] = [ e[ k * 3 ], h, e[ k * 3 + 2 ] ];

				}

				lenMin = Math.min( lenMin, g.len[ i ] ); lenMax = Math.max( lenMax, g.len[ i ] );

			}

			pitchMax = Math.max( pitchMax, Math.abs( g.pitch[ 0 ] ), Math.abs( g.pitch[ 1 ] ) );
			if ( mode === 'turn' ) {

				assert( Math.hypot( g.hip.x - hx, g.hip.z - hz ) < 1e-9, 'a turn in place keeps the hip over the same spot' );
				// the inner pair carries him through the turn: upright, soles flat on the floor
				assert.equal( g.pitch[ 1 ], 0 );
				for ( const i of [ 1, 2 ] ) assert( Math.abs( g.hip.y - g.len[ i ] - FLOOR ) < 1e-9, 'inner soles on the floor while turning' );
				for ( const i of [ 0, 3 ] ) assert( g.hip.y - g.len[ i ] - FLOOR >= - 1e-9, 'outer soles lifted while turning' );

			}

		}

		assert( ! g.busy, 'the move finishes' );

	};

	for ( const [ d, dir ] of [ [ 3.4, 1 ], [ 0.6, - 1 ], [ 0.08, 1 ], [ 1.37, 1 ], [ 7.9, 1 ] ] ) {

		const x0 = g.hip.x, z0 = g.hip.z, fx = Math.sin( g.yaw ) * dir, fz = Math.cos( g.yaw ) * dir;
		g.walk( d, dir );
		run();
		assert( Math.abs( g.hip.x - x0 - fx * d ) < 1e-6 && Math.abs( g.hip.z - z0 - fz * d ) < 1e-6, `walks exactly ${ d } m ( dir ${ dir } )` );
		g.turn( g.yaw + 1.3 * dir );
		run();

	}

	for ( let i = 0; i < 4; i ++ ) assert( Math.abs( g.len[ i ] - HIP ) < 0.007 && g.pitch[ PAIR_OF[ i ] ] === 0, 'standing square at the end' );
	assert( slip < 1e-3, `planted sole edges stay put ( worst ${ ( slip * 1000 ).toFixed( 2 ) } mm )` );
	assert( depth > - 5e-4, `no sole sinks into the floor ( worst ${ ( depth * 1000 ).toFixed( 2 ) } mm )` );
	assert( lenMin > HIP - 0.08 && lenMax < HIP + 0.02, `rails within travel ( ${ ( ( lenMin - HIP ) * 1000 ).toFixed( 0 ) } .. ${ ( ( lenMax - HIP ) * 1000 ).toFixed( 0 ) } mm )` );
	assert( pitchMax < 17 * Math.PI / 180, 'swing within 17 degrees' );
	assert( strikes > 20 && lifts > 20, 'foot strikes and lifts are reported ( sound )' );
	console.log( `PASS: gait: worst planted slip ${ ( slip * 1000 ).toFixed( 2 ) } mm, floor ${ ( depth * 1000 ).toFixed( 2 ) } mm, rails ${ ( ( lenMin - HIP ) * 1000 ).toFixed( 0 ) }..${ ( ( lenMax - HIP ) * 1000 ).toFixed( 0 ) } mm, ${ strikes } strikes` );

}

// ---- 2. docked: every part keeps the transform it was built with ( the ship's docked geometry, test/ship-bridge.mjs )
const mesh = () => ( { position: new Vector3( 9, 9, 9 ), quaternion: new Quaternion( 0.3, 0.1, 0.2, 0.9 ).normalize() } );
{

	const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS } );
	const slabs = [ 0, 1, 2, 3 ].map( mesh ), inner = [ mesh(), mesh() ];
	m.update( DT, null );
	m.applyTo( slabs, inner, null, null );
	for ( const s of [ ...slabs, ...inner ] ) {

		assert( s.position.length() < 1e-9, 'docked: no offset' );
		assert( Math.abs( Math.abs( s.quaternion.w ) - 1 ) < 1e-9, 'docked: no rotation' );

	}

	console.log( 'PASS: docked pose is the layout pose ( identity transforms )' );

}

// ---- 2b. TARS' speech motion ( src/cockpit/TarsRig.js ): the half bars hold still while he is silent, turn a few degrees and
// slide a couple of centimetres while a line plays, and settle again after it; the turns are about vertical axes only
{

	const rig = new TarsRig();
	const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS } );
	m.update( DT, null );
	const parts = [];
	for ( let i = 0; i < 4; i ++ ) for ( const sign of [ 1, - 1 ] ) parts.push( { mesh: mesh(), i, sign, phase: i * 1.3, pivot: MARS.base.clone().addScaledVector( MARS.right, ( i - 1.5 ) * MARS.pitch ), rq: new Quaternion(), off: new Vector3() } );
	rig.parts = parts;
	const worst = () => {

		m.applyParts( parts );
		let d = 0, a = 0, tilt = 0;
		for ( const p of parts ) {

			d = Math.max( d, p.mesh.position.length() );
			a = Math.max( a, 2 * Math.acos( Math.min( 1, Math.abs( p.mesh.quaternion.w ) ) ) );
			tilt = Math.max( tilt, Math.abs( p.mesh.quaternion.x ), Math.abs( p.mesh.quaternion.z ) );

		}

		return { d, a, tilt };

	};

	for ( let k = 0; k < 120; k ++ ) rig.update( DT, false, 0 );
	const still = worst();
	assert( still.d < 1e-9 && still.a < 1e-9, 'silent: the parts stay in the docked pose' );
	let peak = { d: 0, a: 0, tilt: 0 };
	for ( let k = 0; k < 240; k ++ ) { rig.update( DT, true, 0.8 ); const w = worst(); peak = { d: Math.max( peak.d, w.d ), a: Math.max( peak.a, w.a ), tilt: Math.max( peak.tilt, w.tilt ) }; }
	assert( peak.a > 1 * DEG && peak.a < 4 * DEG && peak.d > 0.005 && peak.d < 0.06 && peak.tilt < 1e-9, `speaking: a small turn and slide about the vertical ( ${ ( peak.a / DEG ).toFixed( 2 ) } degrees, ${ ( peak.d * 1000 ).toFixed( 0 ) } mm )` );
	for ( let k = 0; k < 300; k ++ ) rig.update( DT, false, 0 );
	const after = worst();
	assert( after.d < 1e-9 && after.a < 1e-9, 'after the line: back in the docked pose' );
	console.log( `PASS: speech motion: still while silent, up to ${ ( peak.a / DEG ).toFixed( 2 ) } degrees and ${ ( peak.d * 1000 ).toFixed( 0 ) } mm while speaking, settles after` );

}

// ---- the body's footprint: points over every slab ( sole to top ), projected on the floor
// The helm console's walk box is a coarse box round the whole binnacle and both wings; his dock is tucked into its corner. Within
// DOCK_ZONE of the dock the console's own triangles ( below his height, off the floor ) stand in for that box.
const DOCK_ZONE = 1.3;
const { buildCockpitGeometry } = await import( '../src/cockpit/CockpitBuild.js' );
const TRIS = [];
{

	const cg = buildCockpitGeometry();
	for ( const k of [ 'dash', 'seat' ] ) {

		const p = cg[ k ].attributes.position.array, idx = cg[ k ].index?.array;
		const n = idx ? idx.length : p.length / 3;
		for ( let t = 0; t < n; t += 3 ) {

			const v = [ 0, 1, 2 ].map( ( o ) => ( idx ? idx[ t + o ] : t + o ) * 3 );
			const ys = v.map( ( i ) => p[ i + 1 ] );
			if ( Math.min( ...ys ) > FLOOR + MARS.h + 0.05 || Math.max( ...ys ) < FLOOR + 0.02 ) continue;
			const tri = v.map( ( i ) => [ p[ i ], p[ i + 2 ] ] );
			if ( Math.min( ...tri.map( ( q ) => Math.hypot( q[ 0 ] - MARS.base.x, q[ 1 ] - MARS.base.z ) ) ) < DOCK_ZONE + 1 ) TRIS.push( tri );

		}

	}

}

const inTri = ( x, z, [ a, b, c ] ) => {

	const s1 = ( b[ 0 ] - a[ 0 ] ) * ( z - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( x - a[ 0 ] );
	const s2 = ( c[ 0 ] - b[ 0 ] ) * ( z - b[ 1 ] ) - ( c[ 1 ] - b[ 1 ] ) * ( x - b[ 0 ] );
	const s3 = ( a[ 0 ] - c[ 0 ] ) * ( z - c[ 1 ] ) - ( a[ 1 ] - c[ 1 ] ) * ( x - c[ 0 ] );
	return ( s1 > 0 && s2 > 0 && s3 > 0 ) || ( s1 < 0 && s2 < 0 && s3 < 0 );

};

// the dock's guide posts ( ShipGeometry, layout MARS.post )
const PO = MARS.post;
const POSTS = [ - PO.x, PO.x ].map( ( x ) => [ MARS.base.x + MARS.right.x * x - MARS.normal.x * PO.back, MARS.base.z + MARS.right.z * x - MARS.normal.z * PO.back ] );

const HELM = CABIN_WALK.obstacles[ 0 ];
const raw = CABIN_WALK.obstacles.filter( ( b, i ) => i !== 2 ).map( ( b ) => ( { helm: b === HELM, x0: b.min[ 0 ] + CABIN_WALK.radius, x1: b.max[ 0 ] - CABIN_WALK.radius, z0: b.min[ 2 ] + CABIN_WALK.radius, z1: b.max[ 2 ] - CABIN_WALK.radius } ) ).filter( ( b ) => b.x1 > b.x0 && b.z1 > b.z0 );
const P = CABIN_WALK.boundary, EXT = CABIN_WALK.extension;
function inHull( x, z ) {

	if ( x >= EXT.min[ 0 ] && x <= EXT.max[ 0 ] && z >= EXT.min[ 2 ] && z <= EXT.max[ 2 ] ) return true;
	let inside = false;
	for ( let i = 0; i < P.length; i ++ ) {

		const a = P[ i ], b = P[ ( i + 1 ) % P.length ];
		if ( ( a[ 1 ] > z ) !== ( b[ 1 ] > z ) && x < a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * ( z - a[ 1 ] ) / ( b[ 1 ] - a[ 1 ] ) ) inside = ! inside;

	}

	return inside;

}

const PTS = [];
function footprint( g ) {

	PTS.length = 0;
	const fx = Math.sin( g.yaw ), fz = Math.cos( g.yaw ), rx = Math.cos( g.yaw ), rz = - Math.sin( g.yaw );
	for ( let i = 0; i < 4; i ++ ) {

		const p = g.pitch[ PAIR_OF[ i ] ], s = Math.sin( p ), c = Math.cos( p ), l = g.len[ i ];
		for ( const xs of [ - 0.5, 0, 0.5 ] ) for ( const zs of [ - 0.5, 0, 0.5 ] ) for ( const y of [ - l, - l + MARS.h ] ) {

			const x = ( i - 1.5 ) * MARS.pitch + xs * MARS.slab, z = zs * MARS.d;
			const wz = y * s + z * c; // pitched about the axle
			PTS.push( [ g.hip.x + rx * x + fx * wz, g.hip.z + rz * x + fz * wz ] );

		}

	}

	return PTS;

}

function collide( g ) {

	const nearDock = Math.hypot( g.hip.x - MARS.base.x, g.hip.z - MARS.base.z ) < DOCK_ZONE;
	for ( const [ x, z ] of footprint( g ) ) {

		if ( ! inHull( x, z ) ) return `outside the hull at ${ x.toFixed( 2 ) }, ${ z.toFixed( 2 ) }`;
		if ( nearDock ) {

			for ( const t of TRIS ) if ( inTri( x, z, t ) ) return `inside the console at ${ x.toFixed( 2 ) }, ${ z.toFixed( 2 ) }`;
			for ( const [ px, pz ] of POSTS ) if ( Math.hypot( x - px, z - pz ) < PO.r * Math.SQRT2 ) return 'into a dock post';

		}

		for ( const b of raw ) if ( ! ( nearDock && b.helm ) &&  x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ) return `inside obstacle [ ${ [ b.x0, b.z0, b.x1, b.z1 ].map( ( v ) => ( v + 0 ).toFixed( 2 ) ) } ] at ${ x.toFixed( 2 ) }, ${ z.toFixed( 2 ) }`;

	}

	return null;

}

// distance from a point to Mars' footprint ( the oriented rectangle of his slabs' floor projection )
function gap( g, x, z ) {

	let d = Infinity;
	for ( const [ px, pz ] of footprint( g ) ) d = Math.min( d, Math.hypot( px - x, pz - z ) );
	return d;

}

// ---- the aft rooms on his own nav grid ( 0.5 m clearance ): from the corridor into the crew quarters, past the lounge's low table
// and through the quarters door, and into the mess through the galley vestibule and its archway; and engineering's wings
{

	const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors: new ShipDoors( SEAT ) } ), nav = m._nav();
	const E = ( x, z ) => [ x - SEAT.x, z - SEAT.z ];
	for ( const [ name, to ] of [ [ 'crew quarters', [ - 7.7, 11.9 ] ], [ 'mess', [ 7.5, 10 ] ], [ 'engineering, port wing', [ - 5.5, 22.5 ] ], [ 'engineering, starboard wing', [ 5.5, 22.5 ] ] ] ) {

		const legs = nav.path( ...E( 0, 10.1 ), ...E( ...to ) );
		assert( legs, `his nav grid finds a way from the corridor to the ${ name }` );

	}

	console.log( 'PASS: his nav grid reaches the crew quarters, the mess and both wings of engineering from the corridor' );
	// "aft" is one key for both ships: on the Asterline it takes him to engineering, in a cabin that names its own aft spot ( the
	// Ranger's aft hatch, src/ranger/RangerCockpit.js ) to that spot
	const ast = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors: new ShipDoors( SEAT ) } );
	assert( ast.command( 'goto', 'aft' ) && ast.spot === 'engineering', 'on the Asterline "aft" is engineering' );
	const hatch = { aft: { at: [ 0, 18.3 ], look: [ 0, 20.5 ], say: 'the aft hatch' }, bow: SPOTS.bow };
	const own = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors: new ShipDoors( SEAT ), spots: hatch } );
	assert( own.command( 'goto', 'aft' ) && own.spot === 'aft', 'a cabin with its own aft spot keeps it' );
	console.log( 'PASS: "aft" goes to engineering on the Asterline and to a cabin\'s own aft spot elsewhere' );

}

// ---- 3. the tour: every room and back, through the real doors
{

	const doors = new ShipDoors( SEAT );
	const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors } );
	let worst = null, t = 0, frames = 0;
	const sim = ( until, player = null, limit = 240 ) => {

		for ( let n = 0; n < limit / DT; n ++ ) {

			doors.update( DT, player, m.presence );
			m.update( DT, player );
			t += DT; frames ++;
			const c = collide( m.gait );
			if ( c && ! worst ) worst = `${ m.mode } ${ m.spot } ${ m.gait.mode } at ${ m.x.toFixed( 2 ) }, ${ m.z.toFixed( 2 ) } yaw ${ m.yaw.toFixed( 2 ) } t ${ t.toFixed( 1 ) }: ${ c }`;
			assert( ! doors.blocks( m.gait.hip.x, m.gait.hip.z, 2 * MARS.pitch ), `a door is open before he goes through it ( ${ m.gait.hip.x.toFixed( 2 ) }, ${ m.gait.hip.z.toFixed( 2 ) } )` );
			if ( until() ) return true;

		}

		return false;

	};

	const order = [ 'science', 'window', 'bow', 'chart', 'orrery', 'lounge', 'quarters', 'systems', 'mess', 'engineering', 'portWindow', 'browser' ];
	for ( const name of order ) {

		assert( m.command( 'goto', name ), `plans a way to ${ name }` );
		const p = m.spotPose( name );
		assert( sim( () => m.mode === 'stay' && ! m.moving ), `reaches ${ name }` );
		assert( Math.hypot( m.x - p.x, m.z - p.z ) < 0.01, `stands on the ${ name } spot` );
		assert( Math.abs( Math.atan2( Math.sin( m.yaw - p.yaw ), Math.cos( m.yaw - p.yaw ) ) ) < 0.05, `faces ${ SPOTS[ name ].say }` );

	}

	assert( m.command( 'dock' ) );
	assert( sim( () => m.docked ), 'returns to the dock' );
	assert( Math.hypot( m.x - MARS.base.x, m.z - MARS.base.z ) < 1e-9 && m.yaw === m.dockYaw, 'docked exactly' );
	const slabs = [ 0, 1, 2, 3 ].map( mesh );
	m.update( DT, null );
	m.applyTo( slabs, [], null, null );
	for ( const s of slabs ) assert( s.position.length() < 1e-9, 'back in the docked pose' );
	assert( ! worst, `his body stays clear of walls, furniture and hull: ${ worst }` );
	console.log( `PASS: tour of ${ order.length } spots through every room and back to the dock in ${ t.toFixed( 0 ) } s simulated, ${ ( m.gait.travelled ).toFixed( 1 ) } m walked, no contact` );

	// ---- 4. the player in the corridor: he holds, goes round or waits, and never touches them
	{

		const player = new Vector3( 0.3, CABIN_WALK.floor, 13.6 - 3.4 + 3.4 ); // eye frame: the corridor beside the crew and systems doors
		player.set( 0.2, CABIN_WALK.floor, 10.1 - SEAT.z );
		let closest = Infinity;
		m.command( 'goto', 'engineering' );
		const ok = sim( () => { closest = Math.min( closest, gap( m.gait, player.x, player.z ) ); return m.mode === 'stay' && ! m.moving; }, player, 300 );
		assert( ok, 'gets past the player to engineering' );
		assert( closest > CABIN_WALK.radius + 0.1, `keeps clear of the player ( closest ${ ( closest - CABIN_WALK.radius ).toFixed( 2 ) } m from their body )` );
		console.log( `PASS: past a player standing in the corridor, closest ${ ( closest - CABIN_WALK.radius ).toFixed( 2 ) } m from their body` );

		// called: comes to the player and faces them
		player.set( - 2.0, CABIN_WALK.floor, 4.5 );
		m.update( DT, player );
		assert( m.command( 'come' ) );
		closest = Infinity;
		assert( sim( () => { closest = Math.min( closest, gap( m.gait, player.x, player.z ) ); return m.mode === 'come' && ! m.moving; }, player, 300 ), 'comes when called' );
		const d = Math.hypot( m.x - player.x, m.z - player.z ), face = Math.atan2( player.x - m.x, player.z - m.z );
		assert( d < 1.6 && d > 1.0, `stops a little short ( ${ d.toFixed( 2 ) } m )` );
		assert( Math.abs( Math.atan2( Math.sin( face - m.yaw ), Math.cos( face - m.yaw ) ) ) < 0.05, 'and faces the player' );
		assert( closest > CABIN_WALK.radius + 0.1, 'without touching them' );

		// following: the player walks aft, Mars keeps up behind
		m.command( 'follow' );
		for ( const [ x, z ] of [ [ - 1.8, 2.5 ], [ 1.9, 4.6 ], [ 0.1, 10.0 ], [ 0.1, 14.5 ] ] ) {

			player.set( x, CABIN_WALK.floor, z );
			sim( () => ! m.moving && Math.hypot( m.x - player.x, m.z - player.z ) < 3.2, player, 120 );
			assert( Math.hypot( m.x - player.x, m.z - player.z ) < 3.2, `follows to ${ x }, ${ z }` );

		}

		m.command( 'dock' );
		assert( sim( () => m.docked, null, 300 ), 'and goes home when told' );
		assert( ! worst, `no contact on the way: ${ worst }` );
		console.log( 'PASS: comes when called, faces the player, follows them aft, returns to dock' );

	}

}

// ---- 5. the walker cannot step into him
{

	const { Cockpit } = await import( '../src/cockpit/Cockpit.js' );
	const doors = new ShipDoors( SEAT );
	const m = new MarsBody( { walk: CABIN_WALK, seat: SEAT, layout: MARS, doors } );
	m.command( 'goto', 'chart' );
	for ( let n = 0; n < 60 / DT && m.moving; n ++ ) { doors.update( DT, null, m.presence ); m.update( DT, null ); }
	const walk = Object.create( Cockpit.prototype );
	const feet = new Vector3( m.x + Math.sin( m.yaw ) * 2, CABIN_WALK.floor, m.z + Math.cos( m.yaw ) * 2 );
	Object.assign( walk, { _walk: CABIN_WALK, feet, walking: true, walkYaw: 0, walkPitch: 0, ship: { doors }, mars: m } );
	let closest = Infinity;
	for ( let n = 0; n < 300; n ++ ) {

		walk.walkYaw = Math.atan2( - ( m.x - feet.x ), - ( m.z - feet.z ) );
		walk.walkStep( DT, 1, 0, false, 0, 0 );
		closest = Math.min( closest, gap( m.gait, feet.x, feet.z ) );

	}

	assert( closest > CABIN_WALK.radius - 0.02, `the walker stops at his body ( ${ closest.toFixed( 2 ) } m )` );
	console.log( 'PASS: the walker is stopped by his body' );

}

// ---- 6. asked in the chat ( src/mars/actions.js ): walking requests come before planet names -----------------------------------
{

	const { parseRequest, describe, confirm } = await import( '../src/mars/actions.js' );
	const names = [ 'Kepler', 'lounge-bot' ];
	const cases = [
		[ 'Mars, come here', { what: 'come' } ], [ 'follow me please', { what: 'follow' } ], [ 'stay put', { what: 'stay' } ],
		[ 'go back to your dock', { what: 'dock' } ], [ 'wander around', { what: 'roam' } ], [ 'go to the lounge', { what: 'goto', spot: 'lounge' } ],
		[ 'walk to engineering', { what: 'goto', spot: 'engineering' } ], [ 'go to the science desk', { what: 'goto', spot: 'science' } ],
		[ 'head to the port window', { what: 'goto', spot: 'portWindow' } ],
		[ 'go to aft', { what: 'goto', spot: 'aft' } ], [ 'go to the mess', { what: 'goto', spot: 'mess' } ], [ 'go to the crew quarters', { what: 'goto', spot: 'quarters' } ],
	];
	for ( const [ t, want ] of cases ) {

		const [ a ] = parseRequest( t, { names } );
		assert( a && a.type === 'walk' && a.what === want.what && ( a.spot || null ) === ( want.spot || null ), `"${ t }" is a walk: ${ JSON.stringify( a ) }` );
		assert( describe( a ) && confirm( a, true ), `"${ t }" is described and confirmed` );

	}

	assert.deepEqual( parseRequest( 'go to Kepler', { names } ), [ { type: 'course', name: 'Kepler' } ], 'a planet is still a course' );
	console.log( 'PASS: walking requests in the chat: come, follow, stay, dock, roam and every room; planets stay courses' );

}
