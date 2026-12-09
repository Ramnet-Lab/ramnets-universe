// CPU geometry/clearance contracts. Run with node test/ship-bridge.mjs; the live GPU/zoom suites
// and review scripts cover rendering, phone framing and floating-origin precision separately.
import assert from 'node:assert/strict';
import { Vector3, Ray } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
import { buildShipGeometry, cockpitWindows, CABIN_WALK, SEAT, EXIT_Z, HULL, DISC, RING_P, NOZZLES } from '../src/ship/ShipGeometry.js';
import { shipLabelGeometry } from '../src/ship/ShipLabels.js';
import { CANVAS, screenQuads } from '../src/cockpit/layout.js';

const ship = buildShipGeometry(), ck = ship.cockpit;
const triangles = g => ( g.index?.count || g.attributes.position.count ) / 3;
const exterior = [ 'hull', 'armor', 'practicals', 'tiles', 'carbon', 'glass', 'edge', 'metal', 'nozzle' ].map( k => ship[ k ] ).concat( Object.values( ship.lights ), shipLabelGeometry( false ) );
const interior = [ 'frame', 'wall', 'glass', 'dash', 'seat', 'lamps', 'mars' ].map( k => ck[ k ] ).concat( Object.values( ck.cabin ), shipLabelGeometry( true ), ck.doors );
for ( const g of [ ...exterior, ...interior ] ) {
	for ( const k of [ 'position', 'normal', 'uv' ] ) assert( Array.from( g.attributes[ k ].array ).every( Number.isFinite ), `finite ${ k }` );
}
assert.equal( EXIT_Z, 24.6 ); assert.equal( HULL[ 0 ].z, -9 );
for(const [x,z] of RING_P) assert(Math.abs(Math.hypot(x-DISC.x,z-DISC.z)-DISC.cabinRadius)<1e-8,'bridge perimeter is circular');
assert.equal(NOZZLES.length,2,'two tangent main engines');
assert.equal(NOZZLES[0].x,-NOZZLES[1].x,'engines sit on opposite sides');
for(const n of NOZZLES){
 assert(Math.abs(n.x)>DISC.radius*0.9,'engine axis follows the saucer tangent');
 assert(n.exitZ>DISC.z+DISC.radius+5,'engine exits project behind the saucer');
}
for(const g of exterior) {
 const p=g.attributes.position.array;
 for(let i=0;i<p.length;i+=3) assert(Math.abs(p[i])<14.5 && p[i+2]>=-9.1 && p[i+2]<24.8,'bounded saucer, aft hull and tangent engines');
}
console.log('Circular bridge footprint, tangent engines and aft envelope pass');

const extN = exterior.reduce( ( n, g ) => n + triangles( g ), 0 );
const intN = interior.reduce( ( n, g ) => n + triangles( g ), 0 );
assert( extN < 20000 && intN < 23000, 'geometry stays inside the review budget' );
console.log( `Static geometry: exterior ${ extN } triangles / ${ exterior.length } draws; interior ${ intN } triangles / ${ interior.length } draws` );

const windows = cockpitWindows();
assert.equal( windows.length, 25 );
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
console.log( 'Twenty-five planar windows share the hull; front glassQuad plane and panoramic wrap pass' );

const walk = Object.create( Cockpit.prototype );
Object.assign( walk, { _walk: CABIN_WALK, feet: new Vector3( ...CABIN_WALK.seat ), walking: true, walkYaw: 0, walkPitch: 0 } );
assert( walk._floorAt( walk.feet.x, walk.feet.z ), 'standing spawn is clear' );
for ( let i = 0; i < 220; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
for ( let i = 0; i < 56; i ++ ) walk.walkStep( 1 / 60, 0, 1, false, 0, 0 );
assert( walk.feet.z + SEAT.z < -7.0 && Math.abs( walk.feet.x ) < 0.1, 'walk from seat around the helm to the front glass' );
for ( let i = 0; i < 60; i ++ ) walk.walkStep( 0.25, 1, 0, true, 0, 0 );
assert( walk.feet.z >= Math.min(...CABIN_WALK.boundary.map(p=>p[1])) + CABIN_WALK.radius - 0.001, 'cannot tunnel through front glass' );
walk.feet.set( ...CABIN_WALK.seat ); walk.walkYaw = Math.PI;
for ( let i = 0; i < 70; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
for ( let i = 0; i < 56; i ++ ) walk.walkStep( 1 / 60, 0, -1, false, 0, 0 );
for ( let i = 0; i < 250; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
assert( walk.feet.z + SEAT.z > 3.5 && Math.abs( walk.feet.x ) < 0.1, 'aft cabin connects to the bridge without a step' );
for ( const b of CABIN_WALK.obstacles ) assert.equal( walk._floorAt( ( b.min[ 0 ] + b.max[ 0 ] ) / 2, ( b.min[ 2 ] + b.max[ 2 ] ) / 2 ), null, 'furniture blocks feet' );
assert.equal( walk.feet.y, CABIN_WALK.floor );
console.log( 'Walking: front promenade, aft cabin, furniture, walls and step-free floor pass' );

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
