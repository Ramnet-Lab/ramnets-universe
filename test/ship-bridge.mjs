// CPU geometry/clearance contracts. Run with node test/ship-bridge.mjs; the live GPU/zoom suites
// and review scripts cover rendering, phone framing and floating-origin precision separately.
import assert from 'node:assert/strict';
import { Vector3, Ray } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
import { buildShipGeometry, cockpitWindows, CABIN_WALK, SEAT, EXIT_Z, HULL } from '../src/ship/ShipGeometry.js';
import { shipLabelGeometry } from '../src/ship/ShipLabels.js';
import { CANVAS, screenQuads, MARS, HOLO_TABLE } from '../src/cockpit/layout.js';

const ship = buildShipGeometry(), ck = ship.cockpit;
const triangles = g => ( g.index?.count || g.attributes.position.count ) / 3;
const exterior = [ 'hull', 'armor', 'practicals', 'tiles', 'carbon', 'glass', 'edge', 'metal', 'nozzle' ].map( k => ship[ k ] ).concat( Object.values( ship.lights ), shipLabelGeometry( false ) );
const interior = [ 'frame', 'wall', 'glass', 'dash', 'seat', 'lamps', 'mars' ].map( k => ck[ k ] ).concat( Object.values( ck.cabin ), shipLabelGeometry( true ) );
for ( const g of [ ...exterior, ...interior ] ) {
	for ( const k of [ 'position', 'normal', 'uv' ] ) assert( Array.from( g.attributes[ k ].array ).every( Number.isFinite ), `finite ${ k }` );
}
assert.equal( EXIT_Z, 9.4 ); assert.equal( HULL[ 0 ].z, -9 );
const extN = exterior.reduce( ( n, g ) => n + triangles( g ), 0 );
const intN = interior.reduce( ( n, g ) => n + triangles( g ), 0 );
assert( extN < 20000 && intN < 20000, 'geometry stays inside the review budget' );
console.log( `Static geometry: exterior ${ extN } triangles / ${ exterior.length } draws; interior ${ intN } triangles / ${ interior.length } draws` );

const windows = cockpitWindows();
assert.equal( windows.length, 19 );
for ( const w of windows ) {
	const [ a, b, c, d ] = w.pts;
	const n = b.clone().sub( a ).cross( c.clone().sub( a ) ).normalize();
	assert( Math.abs( d.clone().sub( a ).dot( n ) ) < 1e-8, `${ w.name } pane is planar` );
}
assert(windows[0].normal.length()>0.99 && Math.abs(windows[0].normal.y)>0.1,'glassQuad supplies the tilted front pane normal');
const eye = new Vector3( 0, CABIN_WALK.floor + CABIN_WALK.eye, -7.65 - SEAT.z );
const rays = windows.flatMap( w => w.pts.map( p => p.clone().sub( eye ) ) );
assert( Math.max( ...rays.map( d => Math.atan2( d.x, -d.z ) ) ) > Math.PI / 2, 'starboard glazing wraps past 90 degrees at the bow' );
assert( Math.min( ...rays.map( d => Math.atan2( d.x, -d.z ) ) ) < -Math.PI / 2, 'port glazing wraps past 90 degrees at the bow' );
console.log( 'Nineteen planar windows share the hull; front glassQuad plane and panoramic wrap pass' );

// Mars docks beside the helm, inside the seated view, without covering the window band: every top corner of his
// rack and cradle sits below the sill edge of the pane behind it, seen from the seated eye.
const sillElevation = yaw => {
	const dx = Math.sin( yaw ), dz = - Math.cos( yaw );
	let best = null;
	for ( const w of windows ) {
		const [ p, q ] = w.pts, ex = q.x - p.x, ez = q.z - p.z, det = - dx * ez + dz * ex;
		if ( Math.abs( det ) < 1e-9 ) continue;
		const t = ( - p.x * ez + p.z * ex ) / det, s = ( dx * p.z - dz * p.x ) / det;
		if ( t > 0 && s >= 0 && s <= 1 && ( ! best || t < best.t ) ) best = { t, e: Math.atan2( p.y + s * ( q.y - p.y ), t ) };
	}
	return best.e;
};
const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) * 180 / Math.PI;
assert( Math.hypot( MARS.base.x, MARS.base.z ) < 2 && marsYaw > 30 && marsYaw < 52, 'Mars stands beside the helm, inside the seated view' );
for ( const u of [ - 0.49, 0, 0.49 ] ) for ( const [ v, top ] of [ [ MARS.d / 2, MARS.h ], [ - 0.13, MARS.h + 0.005 ] ] ) {
	const p = MARS.base.clone().addScaledVector( MARS.right, u ).addScaledVector( MARS.normal, v );
	const yaw = Math.atan2( p.x, - p.z ), e = Math.atan2( MARS.base.y + top, Math.hypot( p.x, p.z ) );
	assert( e < sillElevation( yaw ), `Mars top (${ u }, ${ v }) stays below the window sill line` );
}
console.log( `Mars docks ${ Math.hypot( MARS.base.x, MARS.base.z ).toFixed( 2 ) } m from the seat, ${ marsYaw.toFixed( 0 )} degrees right, below the window sill line` );

const walk = Object.create( Cockpit.prototype );
Object.assign( walk, { _walk: CABIN_WALK, feet: new Vector3( ...CABIN_WALK.seat ), walking: true, walkYaw: 0, walkPitch: 0 } );
assert( walk._floorAt( walk.feet.x, walk.feet.z ), 'standing spawn is clear' );
for ( let i = 0; i < 220; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
for ( let i = 0; i < 56; i ++ ) walk.walkStep( 1 / 60, 0, 1, false, 0, 0 );
assert( walk.feet.z + SEAT.z < -7.0 && Math.abs( walk.feet.x ) < 0.1, 'walk from seat around the helm to the front glass' );
for ( let i = 0; i < 60; i ++ ) walk.walkStep( 0.25, 1, 0, true, 0, 0 );
assert( walk.feet.z >= Math.min(...CABIN_WALK.boundary.map(p=>p[1])) + CABIN_WALK.radius - 0.001, 'cannot tunnel through front glass' );
// From the seat aft down the port side of the cartography table, then across to the centre line and on through the aft portal.
walk.feet.set( ...CABIN_WALK.seat ); walk.walkYaw = Math.PI;
const tableAft = CABIN_WALK.obstacles[ 5 ].max[ 2 ];
for ( let i = 0; i < 600 && walk.feet.z < tableAft + 0.15; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
assert( walk.feet.z > tableAft, 'the port aisle runs the length of the cartography table' );
for ( let i = 0; i < 56; i ++ ) walk.walkStep( 1 / 60, 0, -1, false, 0, 0 );
for ( let i = 0; i < 160; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
assert( walk.feet.z + SEAT.z > 3.5 && Math.abs( walk.feet.x ) < 0.1, 'aft cabin connects to the bridge without a step' );
for ( const b of CABIN_WALK.obstacles ) assert.equal( walk._floorAt( ( b.min[ 0 ] + b.max[ 0 ] ) / 2, ( b.min[ 2 ] + b.max[ 2 ] ) / 2 ), null, 'furniture blocks feet' );
assert.equal( walk.feet.y, CABIN_WALK.floor );
// Starboard aisle: a walker gets from the bow to the aft cabin around Mars, who docks beside the helm.
{
	const step = 0.1, start = [ 1.5, - 3.0 ], goal = z => z + SEAT.z > 3.5, seen = new Set(), queue = [ start ];
	let found = false;
	while ( queue.length && ! found ) {
		const [ x, z ] = queue.shift(), id = `${ Math.round( x / step ) },${ Math.round( z / step ) }`;
		if ( seen.has( id ) || x < 0.3 || ! walk._floorAt( x, z ) ) continue;
		seen.add( id );
		if ( goal( z ) ) found = true;
		for ( const [ dx, dz ] of [ [ step, 0 ], [ - step, 0 ], [ 0, step ], [ 0, - step ] ] ) queue.push( [ x + dx, z + dz ] );
	}
	assert( walk._floorAt( ...start ) && found, 'starboard route from the bow to the aft cabin passes Mars' );
}
// The cartography table stands on the centre line aft of the chair, pool-table sized and rectangular: it blocks feet at its rails,
// the chair-to-table gap stays clear of it, and a walker gets from the bow to the aft cabin round it on either side ( the same
// search as the starboard aisle ). Seated, it is behind the eye.
{
	const T = HOLO_TABLE, B = T.base, ow = T.w / 2 + T.rail, ol = T.l / 2 + T.rail;
	assert( T.l >= 2.3 && T.l <= 2.7 && T.w >= 1.2 && T.w <= 1.5 && T.top >= 0.84 && T.top <= 0.92, `a pool-table sized surface ( ${ T.w } x ${ T.l } m at ${ T.top } m )` );
	assert( Math.abs( B.x ) < 0.05 && B.z - ol > CABIN_WALK.obstacles[ 1 ].max[ 2 ] + 0.6, 'table on the centre line, a walkway clear between the chair and its fore end' );
	assert( B.z + SEAT.z + ol < 3.3 - 1.2, 'a walkway clear between its aft end and the aft lounge' );
	for ( const [ dx, dz ] of [ [ 0, 0 ], [ ow - 0.01, 0 ], [ - ow + 0.01, 0 ], [ 0, ol - 0.01 ], [ 0, - ol + 0.01 ], [ ow - 0.01, ol - 0.01 ] ] ) assert.equal( walk._floorAt( B.x + dx, B.z + dz ), null, 'the table blocks feet out to its rails' );
	for ( const side of [ -1, 1 ] ) assert( walk._floorAt( B.x + side * ( ow + 0.35 ), B.z ), `the ${ side < 0 ? 'port' : 'starboard' } walkway beside the table is open` );
	assert( walk._floorAt( B.x, B.z + ol + 0.4 ) && walk._floorAt( B.x, B.z - ol - 0.35 ), 'there is floor at both ends to stand at' );
	for ( const side of [ -1, 1 ] ) {
		const step = 0.1, start = [ side * 1.5, - 3.0 ], seen = new Set(), queue = [ start ];
		let found = false;
		while ( queue.length && ! found ) {
			const [ x, z ] = queue.shift(), id = `${ Math.round( x / step ) },${ Math.round( z / step ) }`;
			if ( seen.has( id ) || x * side < 0.3 || ! walk._floorAt( x, z ) ) continue;
			seen.add( id );
			if ( z + SEAT.z > 3.5 ) found = true;
			for ( const [ dx, dz ] of [ [ step, 0 ], [ - step, 0 ], [ 0, step ], [ 0, - step ] ] ) queue.push( [ x + dx, z + dz ] );
		}
		assert( found, `${ side < 0 ? 'port' : 'starboard' } route from the bow to the aft cabin passes the table` );
	}
	// seated, the table is behind the eye: it covers no part of the forward view
	assert( B.z - ol > 0.5, 'the table stands behind the seated eye' );
}
console.log( 'Walking: front promenade, aft cabin, furniture, walls, cartography table and step-free floor pass' );

// Every screen keeps its physical size and canvas contract. Trace opaque geometry from the eye
// through the whole lens-zoom move, including points near the screen corners, not only its centre.
const original = screenQuads();
const opaque = Object.entries( ck ).filter( ( [ k, g ] ) => g?.attributes && k !== 'glass' ).map( ( [ k, g ] ) => [ k, g ] )
	.concat( Object.entries( ck.cabin ).map( ( [ k, g ] ) => [ 'cabin_' + k, g ] ) );
const ray = new Ray(), hit = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();
for ( const [ k, q ] of Object.entries( ck.quads ) ) {
	assert.equal( q.w, original[ k ].w ); assert.equal( q.h, original[ k ].h );
	assert( Math.abs( q.w / q.h - CANVAS[ k ][ 0 ] / CANVAS[ k ][ 1 ] ) < 1e-8 );
	const zoom = q.center.clone().addScaledVector( q.normal, 0.3 );
	for ( const t of [ 0, 0.25, 0.5, 0.75, 1 ] ) {
		ray.origin.copy( zoom ).multiplyScalar( t );
		for ( const [ x, y ] of [ [ 0, 0 ], [ -0.42, -0.42 ], [ 0.42, -0.42 ], [ 0.42, 0.42 ], [ -0.42, 0.42 ] ] ) {
			const target = q.center.clone().addScaledVector( q.right, q.w * x ).addScaledVector( q.up, q.h * y );
			const distance = target.distanceTo( ray.origin );
			ray.direction.copy( target ).sub( ray.origin ).normalize();
			for ( const [ name, g ] of opaque ) {
				const p = g.attributes.position.array;
				for ( let i = 0; i < p.length; i += 9 ) {
					a.fromArray( p, i ); b.fromArray( p, i + 3 ); c.fromArray( p, i + 6 );
					if ( ray.intersectTriangle( a, b, c, true, hit ) ) assert( hit.distanceTo( ray.origin ) >= distance - 0.002, `${ k } zoom ${ t }: ${ name } obscures screen (${ x }, ${ y })` );
				}
			}
		}
	}
}
console.log( 'All six screen dimensions and unobstructed seat/zoom sightlines pass' );

// A walking observer sees the top of each console wing. Regress the old eye-facing
// normal heuristic, which culled these surfaces and exposed the instrument backs.
for (const x of [-0.5,0.5]) {
	ray.origin.set(x,0.5,-1.08); ray.direction.set(0,-1,0);
	let top=-Infinity;
	const p=ck.dash.attributes.position.array;
	for(let i=0;i<p.length;i+=9) {
		a.fromArray(p,i);b.fromArray(p,i+3);c.fromArray(p,i+6);
		if(ray.intersectTriangle(a,b,c,true,hit))top=Math.max(top,hit.y);
	}
	assert(top>-0.8 && top<-0.5,'closed console wing has an outward upper surface');
}
for(const key of ['dash','seat']) {
	const p=ck[key].attributes.position.array;
	const ys=Array.from(p).filter((_,i)=>i%3===1);
	assert(Math.min(...ys)>=CABIN_WALK.floor-0.002,`${key} terminates at the finished floor`);
}
console.log('Console upper faces, finished floor and complete chair clearance pass');
