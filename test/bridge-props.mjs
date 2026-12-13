// Ship dressing contracts ( src/ship/BridgeProps.js ): node test/bridge-props.mjs
//   its own triangle and draw budget, finite attributes; on the bridge only the orrery, the telescope and the livery, nothing in the
//   pilot's forward view, over the console, the chart table's rectangle, the science station, the holo browser's desk or the crew
//   desk's perimeter; the rest inside the rooms aft ( lounge, systems room, engineering ), clear of their doors, aisles and seats;
//   spinning parts inside their footprint, every screen's sightline clear, then test/ship-bridge.mjs and test/ship-corridors.mjs
//   again with the props' walk boxes in.
import assert from 'node:assert/strict';
import { Vector3, Ray } from '../src/engine/index.js';
import { buildBridgeProps, PROP_OBSTACLES, PROP_PRACTICALS } from '../src/ship/BridgeProps.js';
import { CABIN_WALK, SEAT, buildShipGeometry } from '../src/ship/ShipGeometry.js';
import { TV_PICTURE } from '../src/ship/interior/quarters.js';
import { CABIN_PRACTICALS, HOLO_TABLE, scienceSeat, STATIONS, stationPose, stationQuads, paneQuad } from '../src/cockpit/layout.js';
import * as STATION_MODULES from './stations-modules.js';

export const PROP_TRIANGLES = 13000, PROP_DRAWS = 3;
const g = buildBridgeProps();
const meshes = [ g.props, g.leds, g.decals ];
assert.equal( meshes.length, PROP_DRAWS );
for ( const m of meshes ) for ( const k of [ 'position', 'normal', 'uv', 'color', 'aSpin' ] ) assert( Array.from( m.attributes[ k ].array ).every( Number.isFinite ), `finite ${ k }` );
assert( g.triangles < PROP_TRIANGLES, `the dressing stays inside its budget ( ${ g.triangles } of ${ PROP_TRIANGLES } triangles )` );
console.log( `Ship dressing: ${ g.triangles } triangles in ${ PROP_DRAWS } draws ( props ${ g.props.attributes.position.count / 3 }, leds ${ g.leds.attributes.position.count / 3 }, decals ${ g.decals.attributes.position.count / 3 } )` );

// registered once with the cabin
for ( const b of PROP_OBSTACLES ) assert( CABIN_WALK.obstacles.includes( b ), 'walk boxes registered' );
for ( const p of PROP_PRACTICALS ) assert( CABIN_PRACTICALS.includes( p ), 'practicals registered' );
assert.equal( CABIN_WALK.obstacles.filter( ( b ) => PROP_OBSTACLES.includes( b ) ).length, PROP_OBSTACLES.length, 'registered only once' );

// every vertex, eye frame
const eachVertex = ( fn ) => { for ( const m of meshes ) { const p = m.attributes.position.array; for ( let i = 0; i < p.length; i += 3 ) fn( p[ i ], p[ i + 1 ], p[ i + 2 ], m, i / 3 ); } };
const hullOf = ( x, y, z ) => [ x + SEAT.x, y + SEAT.y, z + SEAT.z ];

// where everything stands. On the bridge ( forward of the aft bulkhead ): nothing within 75 degrees of the bow, inside the perimeter,
// and nothing in the crew desk's claim ( ramnets-universe-stations ): the aft bulkhead's face out from the door frame ( |x| > 2.05,
// z > 3.4 ) and the side runs along the glass aft of z -0.6 ( r > 9.5 about the disc centre ), decals on the bulkhead above its
// screens ( y > 1.0 ) and the patches beside the door excepted. Aft of the bulkhead: inside the lounge, the systems room or
// engineering ( the whole aft spine ), under the ceiling, never in the corridor, the head, the galley, the quarters or the mess.
// The quarters' TV picture ( interior/quarters.js TV_PICTURE ) rides in the leds mesh: only leds vertices that are its own vertices
// may stand in the quarters; any other prop there still fails.
const TV_POINTS = TV_PICTURE.flatMap( t => t.p );
const tvVertex = ( hx, hy, hz ) => TV_POINTS.some( ( [ x, y, z ] ) => Math.abs( x - hx ) < 1e-4 && Math.abs( y - hy ) < 1e-4 && Math.abs( z - hz ) < 1e-4 );
const ROOMS = { lounge: [ - 4.43, 5.86, - 1.56, 13.74 ], systems: [ 1.56, 5.86, 4.43, 12.39 ], engineering: [ - 7.43, 17.66, 7.43, 23.33 ] };
const used = new Set();
const decals = g.decals.attributes.position.array;
eachVertex( ( x, y, z, m ) => {

	const [ hx, hy, hz ] = hullOf( x, y, z );
	if ( hz < 5.8 ) {

		const yaw = Math.abs( Math.atan2( x, - z ) ) * 180 / Math.PI;
		assert( yaw > 75, `a prop sits ${ yaw.toFixed( 0 ) } degrees off the bow ( forward view must stay clear )` );
		assert( hz <= 5.74 + 1e-6 && Math.hypot( hx, hz - 3.8 ) < 12.2 && hy > - 0.951 && hy < 1.8, 'bridge props stay inside the bridge' );
		const decal = m === g.decals, wallDecal = decal && hz > 5.7 && ( hy > 1.0 || Math.abs( hx ) < 1.9 ), floor = hy < - 0.94;
		if ( ! wallDecal && ! floor ) {

			assert( ! ( Math.abs( hx ) > 2.05 && hz > 3.4 ), `a prop stands in the crew desk's aft run ( ${ hx.toFixed( 2 ) }, ${ hz.toFixed( 2 ) } )` );
			assert( ! ( hz > - 0.6 && Math.hypot( hx, hz - 3.8 ) > 9.5 ), `a prop stands in the crew desk's side run ( ${ hx.toFixed( 2 ) }, ${ hz.toFixed( 2 ) } )` );

		}

		used.add( 'bridge' );
		return;

	}

	if ( m === g.leds && tvVertex( hx, hy, hz ) ) { used.add( 'quarters' ); return; }
	const room = Object.entries( ROOMS ).find( ( [ , [ x0, z0, x1, z1 ] ] ) => hx >= x0 - 1e-3 && hx <= x1 + 1e-3 && hz >= z0 - 1e-3 && hz <= z1 + 1e-3 );
	assert( room, `a prop stands outside the rooms ( ${ hx.toFixed( 2 ) }, ${ hy.toFixed( 2 ) }, ${ hz.toFixed( 2 ) } )` );
	assert( hy > - 0.961 && hy < 1.51, 'room props stand on the floor and under the ceiling' );
	used.add( room[ 0 ] );

} );
assert.deepEqual( [ ...used ].sort(), [ 'bridge', 'engineering', 'lounge', 'quarters', 'systems' ], 'the dressing is spread over the bridge, the lounge, the systems room, engineering and the quarters ( its TV picture )' );

// keep-out boxes, eye frame [ x0, z0, x1, z1 ]: the helm console ( helm-console's footprint ), the chart table's reserved rectangle,
// the seat, the aft doorway and its approach, the science station's desk and chair
const B = HOLO_TABLE.base;
const sci = CABIN_WALK.obstacles.slice( - 2 - PROP_OBSTACLES.length, - PROP_OBSTACLES.length );
const H = ( x0, z0, x1, z1 ) => [ x0 - SEAT.x, z0 - SEAT.z, x1 - SEAT.x, z1 - SEAT.z ]; // hull to eye
const keepOut = [
	[ 'helm console', [ - 1.04, - 1.82, 1.04, - 0.46 ] ],
	[ 'holo browser desk', H( - 5.0, - 4.4, - 1.8, - 1.5 ) ], // ramnets-universe-holo-browser's desk, chair and hologram
	[ 'corridor', H( - 1.44, 5.86, 1.44, 17.6 ) ],
	[ 'systems doorway', H( 1.44, 9.2, 2.2, 11.0 ) ],
	[ 'lounge film screen', H( - 2.2, 7.5, - 1.65, 10.7 ) ], // the floor in front of the wall screen ( src/cockpit/LoungeScreen.js ): the sofa's view of it
	[ 'engineering doorway', H( - 1.1, 17.5, 1.1, 18.3 ) ],
	// engineering's own machinery: the reactor at its centre and the conduits running out to the engines across its middle
	[ 'reactor', H( - 1.9, 18.6, 1.9, 22.4 ) ], [ 'port conduits', H( - 7.43, 19.4, - 1.9, 21.6 ) ], [ 'starboard conduits', H( 1.9, 19.4, 7.43, 21.6 ) ],
	[ 'quarters doorway', H( - 4.6, 12.3, - 3.9, 13.7 ) ], [ 'lounge doorway', H( - 2.2, 12.3, - 1.5, 13.7 ) ], [ 'mess archway', H( 3.9, 12.45, 4.6, 13.9 ) ],
	[ 'lounge sofa', H( - 4.27, 7.6, - 3.43, 12.4 ) ],
	[ 'ghzgod rack face', H( 2.6, 7.3, 3.35, 8.7 ) ],
	[ 'chart table aisles', [ B.x - 2.2, B.z - 1.7, B.x + 2.2, B.z + 1.7 ] ],
	[ 'pilot seat', [ - 0.65, - 0.6, 0.65, 1.1 ] ],
	[ 'aft doorway', [ - 1.3, 6.5, 1.3, 9.6 ] ],
	...sci.map( ( b, i ) => [ `science station ${ i ? 'chair' : 'desk' }`, [ b.min[ 0 ] + 0.23, b.min[ 2 ] + 0.23, b.max[ 0 ] - 0.23, b.max[ 2 ] - 0.23 ] ] ),
];
eachVertex( ( x, y, z ) => {

	if ( y + SEAT.y < - 0.94 ) return; // paint on the deck ( frame numbers, safety rings ) may run under the walkways
	for ( const [ name, [ x0, z0, x1, z1 ] ] of keepOut ) assert( ! ( x > x0 && x < x1 && z > z0 && z < z1 ), `a prop intrudes on the ${ name }` );

} );
for ( const b of PROP_OBSTACLES ) for ( const [ name, [ x0, z0, x1, z1 ] ] of keepOut ) {

	if ( name.startsWith( 'science' ) ) continue;
	const r = 0.23; // the box as drawn, without the walker's radius
	assert( b.max[ 0 ] - r <= x0 || b.min[ 0 ] + r >= x1 || b.max[ 2 ] - r <= z0 || b.min[ 2 ] + r >= z1, `a prop's walk box covers the ${ name }` );

}

// spinning parts turn inside their footprint: the swept circle stays clear of the bulkhead and inside a walk box
for ( const m of [ g.props, g.leds ] ) {

	const p = m.attributes.position.array, s = m.attributes.aSpin.array;
	for ( let i = 0; i < p.length / 3; i ++ ) {

		if ( ! s[ i * 4 + 2 ] ) continue;
		const px = s[ i * 4 ], pz = s[ i * 4 + 1 ], r = Math.hypot( p[ i * 3 ] - px, p[ i * 3 + 2 ] - pz );
		assert( pz + SEAT.z + r < 5.74 || pz + SEAT.z - r > 5.86, 'a spinning part sweeps into the bulkhead' );
		assert( CABIN_WALK.obstacles.some( ( b ) => px - r >= b.min[ 0 ] && px + r <= b.max[ 0 ] && pz - r >= b.min[ 2 ] && pz + r <= b.max[ 2 ] ), 'a spinning part sweeps outside its walk box' );

	}

}

// every screen's seat and zoom sightline, traced against the props ( as test/ship-bridge.mjs does for the cabin )
{

	const ck = buildShipGeometry().cockpit, sciEye = scienceSeat().eye;
	const ray = new Ray(), hit = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();
	// the crew stations' screens too, each from its own operator's eye ( ramnets-universe-stations )
	const crewEye = Object.fromEntries( STATIONS.list.map( ( st ) => [ 'crew_' + st.key, stationPose( st ).eye.sub( SEAT ) ] ) );
	for ( const [ k, q ] of Object.entries( { ...ck.quads, ...stationQuads() } ) ) {

		const eye = crewEye[ k ] ?? ( k.startsWith( 'sci_' ) ? sciEye : new Vector3() ), zoom = q.center.clone().addScaledVector( q.normal, 0.3 );
		for ( const t of [ 0, 0.5, 1 ] ) {

			ray.origin.lerpVectors( eye, zoom, t );
			for ( const [ x, y ] of [ [ 0, 0 ], [ - 0.42, - 0.42 ], [ 0.42, - 0.42 ], [ 0.42, 0.42 ], [ - 0.42, 0.42 ] ] ) {

				const target = q.center.clone().addScaledVector( q.right, q.w * x ).addScaledVector( q.up, q.h * y );
				const distance = target.distanceTo( ray.origin );
				ray.direction.copy( target ).sub( ray.origin ).normalize();
				for ( const m of meshes ) {

					const p = m.attributes.position.array;
					for ( let i = 0; i < p.length; i += 9 ) {

						a.fromArray( p, i ); b.fromArray( p, i + 3 ); c.fromArray( p, i + 6 );
						if ( ray.intersectTriangle( a, b, c, false, hit ) ) assert( hit.distanceTo( ray.origin ) >= distance - 0.002, `${ k } zoom ${ t }: a prop obscures the screen` );

					}

				}

			}

		}

	}

}
console.log( 'Forward view, console, chart table, seat, doorways, science station, holo browser desk and crew desk perimeter clear; room props inside their rooms; spinning parts in their footprints; screen sightlines clear' );

// the cabin's walking and clearance contracts, with the props' walk boxes in
await import( './ship-bridge.mjs' );
await import( './ship-corridors.mjs' ); // the tour of every room and the doors, with the props' walk boxes in
// the room tour of test/ship-corridors.mjs through the real doors, from the bridge's aft floor: every room's waypoint is still
// reached past the props, and each room's dressing can be walked up to
{

	const { Cockpit } = await import( '../src/cockpit/Cockpit.js' );
	const { ShipDoors } = await import( '../src/ship/ShipDoors.js' );
	const doors = new ShipDoors( SEAT ), walk = Object.create( Cockpit.prototype );
	Object.assign( walk, { _walk: CABIN_WALK, feet: new Vector3( 0, CABIN_WALK.floor, 2.5 - SEAT.z ), walking: true, walkYaw: 0, walkPitch: 0, ship: { doors } } );
	const move = ( x, z ) => {

		const target = new Vector3( x - SEAT.x, CABIN_WALK.floor, z - SEAT.z );
		for ( let i = 0; i < 2400 && walk.feet.distanceTo( target ) > 0.045; i ++ ) {

			doors.update( 1 / 60, walk.feet );
			const d = target.clone().sub( walk.feet );
			walk.walkYaw = Math.atan2( - d.x, - d.z );
			walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );

		}

		assert( walk.feet.distanceTo( target ) < 0.05, `reachable hull waypoint ${ x }, ${ z } past the dressing` );

	};
	const tour = [ [ 0, 7.5 ], [ 0, 13.0 ], [ - 2.0, 13.0 ], [ - 2.0, 6.9 ], [ - 2.6, 10.1 ], [ - 2.0, 12.7 ], [ - 2.0, 13.0 ], [ 0, 13.0 ], [ 0, 10.1 ], [ 2.6, 10.1 ], [ 2.5, 8.0 ], [ 2.6, 10.1 ], [ 2.6, 11.2 ], [ 2.6, 10.1 ], [ 0, 10.1 ],
		[ 0, 16 ], [ 0, 18.4 ], [ - 5.4, 18.4 ], [ - 5.4, 19.4 ], [ - 6.8, 20.5 ], [ - 5.4, 21.9 ], [ - 4.5, 22.0 ], [ 0, 22.8 ], [ 4.5, 22.0 ], [ 6.8, 20.5 ], [ 5.4, 19.4 ], [ 5.4, 18.4 ], [ 0, 18.4 ], [ 0, 7.5 ], [ 0, 2.5 ] ];
	for ( const p of tour ) move( ...p );
	console.log( 'Room tour past the dressing: lounge ( garden, chart, film screen ), systems room ( store, rack, instruments ), engineering ( probe, sensor, crates, lockers ), back to the bridge' );

}

// and the props are walls to the walker: every prop box blocks feet, and the aft door is still reached from the bow on both sides
{

	const { Cockpit } = await import( '../src/cockpit/Cockpit.js' );
	const walk = Object.create( Cockpit.prototype );
	Object.assign( walk, { _walk: CABIN_WALK, feet: new Vector3( ...CABIN_WALK.seat ), walking: true, walkYaw: 0, walkPitch: 0 } );
	for ( const b of PROP_OBSTACLES ) assert.equal( walk._floorAt( ( b.min[ 0 ] + b.max[ 0 ] ) / 2, ( b.min[ 2 ] + b.max[ 2 ] ) / 2 ), null, 'a prop does not block feet' );
	for ( const sx of [ - 1, 1 ] ) {

		const step = 0.1, start = [ sx * 2.5, - 3.6 ], seen = new Set(), queue = [ start ];
		let found = false;
		while ( queue.length && ! found ) {

			const [ x, z ] = queue.shift(), id = `${ Math.round( x / step ) },${ Math.round( z / step ) }`;
			if ( seen.has( id ) || ! walk._floorAt( x, z ) ) continue;
			seen.add( id );
			if ( z + SEAT.z > 7.0 && Math.abs( x ) < 0.5 ) found = true;
			for ( const [ dx, dz ] of [ [ step, 0 ], [ - step, 0 ], [ 0, step ], [ 0, - step ] ] ) queue.push( [ x + dx, z + dz ] );

		}

		assert( walk._floorAt( ...start ) && found, `the ${ sx < 0 ? 'port' : 'starboard' } bow reaches the aft door past the dressing` );

	}

	// standing room at each piece: a spot within reach of its walk box ( 0.5 m ) where feet fit
	for ( const b of PROP_OBSTACLES ) {

		let ok = false;
		for ( let t = 0; t < 64 && ! ok; t ++ ) {

			const a = t / 64 * Math.PI * 2, cx = ( b.min[ 0 ] + b.max[ 0 ] ) / 2, cz = ( b.min[ 2 ] + b.max[ 2 ] ) / 2;
			const rx = ( b.max[ 0 ] - b.min[ 0 ] ) / 2 + 0.3, rz = ( b.max[ 2 ] - b.min[ 2 ] ) / 2 + 0.3;
			ok = !! walk._floorAt( cx + Math.cos( a ) * rx, cz + Math.sin( a ) * rz );

		}

		assert( ok, 'every piece of the dressing can be walked up to' );

	}

}
console.log( 'Ship dressing passes' );

// no decal sits behind a crew station's hologram from its seat ( the additive panes would show it through ): each station's panes from
// its own config, else the nominal pane ( ramnets-universe-stations ). Behind means read through the pane within 45 degrees of face on:
// the side panes see the whole bulkhead edge on, metres off, and would rule out any livery on it
{

	const dec = g.decals.attributes.position.array, p = new Vector3(), d = new Vector3(), hit = [];
	for ( const st of STATIONS.list ) {

		const pose = stationPose( st ), cfg = STATION_MODULES[ st.key ]?.config, panes = cfg ? cfg.panes : [ { ...STATIONS.pane, ...st.pane, id: 'main' } ];
		const eye = pose.eye.clone().sub( SEAT );
		for ( const pane of panes ) {

			const q = paneQuad( pose, pane ), c = q.center.clone().sub( SEAT );
			if ( Math.abs( q.normal.z ) < Math.SQRT1_2 && st.kind === 'wall' ) continue; // a side pane: the bulkhead is edge on behind it
			for ( let i = 0; i < dec.length; i += 9 ) {

				// each decal triangle's corners and centroid
				for ( let k = 0; k < 4; k ++ ) {

					if ( k < 3 ) p.fromArray( dec, i + 3 * k ); else p.set( ( dec[ i ] + dec[ i + 3 ] + dec[ i + 6 ] ) / 3, ( dec[ i + 1 ] + dec[ i + 4 ] + dec[ i + 7 ] ) / 3, ( dec[ i + 2 ] + dec[ i + 5 ] + dec[ i + 8 ] ) / 3 );
					if ( p.z + SEAT.z > 5.75 ) continue; // aft of the bulkhead: the wall hides it
					d.copy( p ).sub( eye );
					const den = d.dot( q.normal ), t = c.clone().sub( eye ).dot( q.normal ) / den;
					if ( Math.abs( den ) < 1e-9 || t <= 0 || t >= 1 ) continue; // the pane's plane is not between the eye and the decal
					const x = eye.clone().addScaledVector( d, t ).sub( c );
					if ( Math.abs( x.dot( q.right ) ) < q.w / 2 && Math.abs( x.dot( q.up ) ) < q.h / 2 ) { hit.push( `${ st.key }_${ pane.id } ( ${ hullOf( p.x, p.y, p.z ).map( ( v ) => v.toFixed( 2 ) ).join( ', ' ) } )` ); break; }

				}

			}

		}

	}

	assert( ! hit.length, `decals behind a crew station's pane from its seat: ${ [ ...new Set( hit ) ].slice( 0, 8 ).join( '; ' ) }` );
	console.log( 'No decal sits behind a crew station\'s pane from its seat' );

}

