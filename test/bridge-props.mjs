// Bridge dressing contracts ( src/ship/BridgeProps.js ): node test/bridge-props.mjs
//   its own triangle and draw budget, finite attributes, nothing in the pilot's forward view, nothing over the console, the chart
//   table's reserved rectangle, the science station or the doors, spinning parts that stay inside their footprint, every screen's
//   seat and zoom sightline clear of the props, and then the whole of test/ship-bridge.mjs again with the props' walk boxes in.
import assert from 'node:assert/strict';
import { Vector3, Ray } from '../src/engine/index.js';
import { buildBridgeProps, PROP_OBSTACLES, PROP_PRACTICALS } from '../src/ship/BridgeProps.js';
import { CABIN_WALK, SEAT, buildShipGeometry } from '../src/ship/ShipGeometry.js';
import { CABIN_PRACTICALS, HOLO_TABLE, scienceSeat } from '../src/cockpit/layout.js';

export const PROP_TRIANGLES = 15000, PROP_DRAWS = 3;
const g = buildBridgeProps();
const meshes = [ g.props, g.leds, g.decals ];
assert.equal( meshes.length, PROP_DRAWS );
for ( const m of meshes ) for ( const k of [ 'position', 'normal', 'uv', 'color', 'aSpin' ] ) assert( Array.from( m.attributes[ k ].array ).every( Number.isFinite ), `finite ${ k }` );
assert( g.triangles < PROP_TRIANGLES, `the dressing stays inside its budget ( ${ g.triangles } of ${ PROP_TRIANGLES } triangles )` );
console.log( `Bridge dressing: ${ g.triangles } triangles in ${ PROP_DRAWS } draws ( props ${ g.props.attributes.position.count / 3 }, leds ${ g.leds.attributes.position.count / 3 }, decals ${ g.decals.attributes.position.count / 3 } )` );

// registered once with the cabin
for ( const b of PROP_OBSTACLES ) assert( CABIN_WALK.obstacles.includes( b ), 'walk boxes registered' );
for ( const p of PROP_PRACTICALS ) assert( CABIN_PRACTICALS.includes( p ), 'practicals registered' );
assert.equal( CABIN_WALK.obstacles.filter( ( b ) => PROP_OBSTACLES.includes( b ) ).length, PROP_OBSTACLES.length, 'registered only once' );

// every vertex, eye frame
const eachVertex = ( fn ) => { for ( const m of meshes ) { const p = m.attributes.position.array; for ( let i = 0; i < p.length; i += 3 ) fn( p[ i ], p[ i + 1 ], p[ i + 2 ], m, i / 3 ); } };
const hullOf = ( x, y, z ) => [ x + SEAT.x, y + SEAT.y, z + SEAT.z ];

// the pilot's forward view: nothing within 75 degrees of the bow, at any height; all of it stays on the bridge ( aft of the bow,
// forward of the aft bulkhead, inside the circular perimeter )
eachVertex( ( x, y, z ) => {

	const yaw = Math.abs( Math.atan2( x, - z ) ) * 180 / Math.PI;
	assert( yaw > 75, `a prop sits ${ yaw.toFixed( 0 ) } degrees off the bow ( forward view must stay clear )` );
	const [ hx, hy, hz ] = hullOf( x, y, z );
	assert( hz <= 5.74 + 1e-6, 'props stay forward of the aft bulkhead' );
	assert( Math.hypot( hx, hz - 3.8 ) < 12.2 && hy > - 0.951 && hy < 1.8, 'props stay inside the bridge' );

} );

// keep-out boxes, eye frame [ x0, z0, x1, z1 ]: the helm console ( helm-console's footprint ), the chart table's reserved rectangle,
// the seat, the aft doorway and its approach, the science station's desk and chair
const B = HOLO_TABLE.base;
const sci = CABIN_WALK.obstacles.slice( - 2 - PROP_OBSTACLES.length, - PROP_OBSTACLES.length );
const keepOut = [
	[ 'helm console', [ - 1.04, - 1.82, 1.04, - 0.46 ] ],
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
	assert( b.max[ 0 ] <= x0 || b.min[ 0 ] >= x1 || b.max[ 2 ] <= z0 || b.min[ 2 ] >= z1, `a prop's walk box covers the ${ name }` );

}

// spinning parts turn inside their footprint: the swept circle stays forward of the bulkhead and inside a walk box
for ( const m of [ g.props, g.leds ] ) {

	const p = m.attributes.position.array, s = m.attributes.aSpin.array;
	for ( let i = 0; i < p.length / 3; i ++ ) {

		if ( ! s[ i * 4 + 2 ] ) continue;
		const px = s[ i * 4 ], pz = s[ i * 4 + 1 ], r = Math.hypot( p[ i * 3 ] - px, p[ i * 3 + 2 ] - pz );
		assert( pz + SEAT.z + r < 5.74, 'a spinning part sweeps into the bulkhead' );
		assert( PROP_OBSTACLES.some( ( b ) => px - r >= b.min[ 0 ] && px + r <= b.max[ 0 ] && pz - r >= b.min[ 2 ] && pz + r <= b.max[ 2 ] ), 'a spinning part sweeps outside its walk box' );

	}

}

// every screen's seat and zoom sightline, traced against the props ( as test/ship-bridge.mjs does for the cabin )
{

	const ck = buildShipGeometry().cockpit, sciEye = scienceSeat().eye;
	const ray = new Ray(), hit = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();
	for ( const [ k, q ] of Object.entries( ck.quads ) ) {

		const eye = k.startsWith( 'sci_' ) ? sciEye : new Vector3(), zoom = q.center.clone().addScaledVector( q.normal, 0.3 );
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
console.log( 'Forward view, console, chart table, seat, doorway and science station clear; spinning parts in their footprints; screen sightlines clear of the props' );

// the cabin's walking and clearance contracts, with the props' walk boxes in
await import( './ship-bridge.mjs' );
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
console.log( 'Bridge dressing passes' );
