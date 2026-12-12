import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { CAB, SEAT, buildInteriorGeometry } from '../src/ship/ShipGeometry.js';
import { ENGINEERING } from '../src/ship/interior/engineering.js';

// Bake both versions through the ship's real meshers. Subtracting the empty room includes upholstery,
// bevel tessellation and shared light fixtures in the budget even if the meshers change.
const control = new URL( '../src/ship/ShipGeometry.js?empty-engineering', import.meta.url ).href;
const empty = 'data:text/javascript,export const ENGINEERING={walk:[],lights:[]};export function buildEngineering(){}';
const hook = registerHooks( {
 resolve( specifier, context, next ) {
  if ( context.parentURL === control && specifier === './interior/engineering.js' ) return { url: empty, shortCircuit: true };
  return next( specifier, context );
 },
} );
const { buildInteriorGeometry: buildControl } = await import( control );
hook.deregister();
const before = buildControl(), after = buildInteriorGeometry();

function addedTriangles( baseline, furnished ) {
 const a = baseline.attributes.position.array, b = furnished.attributes.position.array;
 const added = [];
 let j = 0;
 for ( let i = 0; i < b.length; i += 9 ) {
  const tri = b.subarray( i, i + 9 );
  if ( j < a.length && tri.every( ( v, k ) => v === a[ j + k ] ) ) {
   j += 9;
   continue;
  }
  added.push( [ 0, 3, 6 ].map( k => [ tri[ k ] + SEAT.x, tri[ k + 1 ] + SEAT.y, tri[ k + 2 ] + SEAT.z ] ) );
 }
 assert.equal( j, a.length, 'engineering preserves existing cabin triangles' );
 return added;
}

const triangles = addedTriangles( before.seat, after.seat );
for ( const k of [ 'frame', 'wall', 'lamps', 'lights' ] ) triangles.push( ...addedTriangles( before.cabin[ k ], after.cabin[ k ] ) );
assert( triangles.length > 0 && triangles.length < 8000, `engineering has ${ triangles.length } triangles` );

const fore = 17.6, aft = 23.4, coreZ = 20.5, eps = 1e-5;
const door = [ -1.1, fore - 0.16, 1.1, 18.3 ];
const entry = [ -0.5, fore, 0.5, coreZ - 2.1 ];
const reactor = [ -1.9, 18.6, 1.9, 22.4 ];
// These corner reservations include the turntable's deck ring and the handling stripe in front of the crates.
const cornerProps = {
 probe: [ -7.4, 17.7, -5.7, 19.39 ], tripod: [ 6.35, 17.8, 7.15, 18.6 ],
 crates: [ 4.94, 22.18, 6.93, 23.33 ], lockers: [ -7.23, 22.8, -5.31, 23.33 ],
};
const overlaps = ( [ x0, z0, x1, z1 ], b ) => x1 >= b[ 0 ] && z1 >= b[ 1 ] && x0 <= b[ 2 ] && z0 <= b[ 3 ];
const inside = ( [ x0, z0, x1, z1 ], b ) => x0 >= b[ 0 ] - eps && z0 >= b[ 1 ] - eps && x1 <= b[ 2 ] + eps && z1 <= b[ 3 ] + eps;
const room = [ -7.5, fore, 7.5, aft ];
const contains = ( [ x0, z0, x1, z1 ], x, z ) => x >= x0 - eps && x <= x1 + eps && z >= z0 - eps && z <= z1 + eps;
function clearCorners( box ) {
 for ( const [ name, reserved ] of Object.entries( cornerProps ) ) assert( !overlaps( box, reserved ), `engineering leaves the ${ name } clear at ${ box }` );
}

// The full metre spans radii 1.60 to 2.60, joined at its forward midpoint by the door lane.
// The nearest and farthest corners/edges bound every point of a box, including between sampled headings.
function clearRoute( box ) {
 const [ x0, z0, x1, z1 ] = box;
 const near = Math.hypot( Math.max( x0, -x1, 0 ), Math.max( z0 - coreZ, coreZ - z1, 0 ) );
 const far = Math.hypot( Math.max( Math.abs( x0 ), Math.abs( x1 ) ), Math.max( Math.abs( z0 - coreZ ), Math.abs( z1 - coreZ ) ) );
 assert( near > 2.6 || far < 1.6, `clear one-metre reactor loop at ${ box }` );
 assert( !overlaps( box, entry ), `clear one-metre door approach at ${ box }` );
}

for ( const box of ENGINEERING.walk ) {
 assert( box.every( Number.isFinite ) && box[ 0 ] < box[ 2 ] && box[ 1 ] < box[ 3 ] && inside( box, room ), `walk box inside engineering: ${ box }` );
 assert( !overlaps( box, door ), 'walk boxes leave the full door opening clear' );
 clearCorners( box );
 clearRoute( box );
}
assert( ENGINEERING.walk.some( b => contains( b, 0, coreZ ) ), 'the core blocks the walker' );

for ( const tri of triangles ) {
 const xs = tri.map( p => p[ 0 ] ), ys = tri.map( p => p[ 1 ] ), zs = tri.map( p => p[ 2 ] );
 const box = [ Math.min( ...xs ), Math.min( ...zs ), Math.max( ...xs ), Math.max( ...zs ) ];
 const low = Math.min( ...ys ), high = Math.max( ...ys );
 assert( inside( box, room ) && low >= CAB.floor - eps && high <= CAB.ceil + eps, `mesh inside engineering: ${ tri }` );
 assert( !overlaps( box, door ), 'the full 2.2 m doorway is free of furniture at every height' );
 clearCorners( box );
 if ( low < 0.98 && box[ 0 ] > -2.2 && box[ 2 ] < 2.2 ) {
  assert( inside( box, reactor ), 'the central machinery and its grate fit the reactor reservation' );
 }
 if ( high >= 1.15 && low < 1.40 && ( box[ 0 ] < -1.9 || box[ 2 ] > 1.9 ) ) {
  assert( box[ 1 ] >= 19.4 - eps && box[ 3 ] <= 21.6 + eps, 'the overhead distribution equipment fits the transverse service band' );
 }
 // Grate and paint lie underfoot. The route has 1.95 m of headroom beneath the transfer lines and crane.
 if ( high <= CAB.floor + 0.05 || low >= CAB.floor + 1.95 ) continue;
 clearRoute( box );
 const center = tri[ 0 ].map( ( _, i ) => ( tri[ 0 ][ i ] + tri[ 1 ][ i ] + tri[ 2 ][ i ] ) / 3 );
 for ( const [ x, y, z ] of [ ...tri, center ] ) {
  if ( y > CAB.floor + 0.05 && y < CAB.floor + 1.95 ) assert( ENGINEERING.walk.some( b => contains( b, x, z ) ), `walk collision covers hardware at ${ x }, ${ z }` );
 }
}

for ( const s of [ -1, 1 ] ) assert( triangles.some( tri => tri.some( ( [ x, y, z ] ) =>
 s * x >= 7.43 && y >= 1.0 && Math.abs( z - coreZ ) < 0.3 ) ), 'the reactor feed reaches each engine-side bulkhead' );

const fixtures = ENGINEERING.lights;
assert( fixtures.some( l => l.glow && l.col[ 0 ] > 2 * l.col[ 1 ] && l.k > 0 ), 'the reactor supplies orange spill' );
assert( fixtures.filter( l => !l.glow && l.col[ 0 ] > 0.7 && l.col[ 2 ] > l.col[ 0 ] && l.k > 0 ).length >= 2, 'two cool-white work lights serve the engine bays' );
console.log( `Engineering passes with ${ triangles.length } triangles, a clear 2.2 m door and a one-metre loop under 1.95 m of headroom.` );
