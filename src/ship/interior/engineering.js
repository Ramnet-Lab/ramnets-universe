// The reactor sits in the aft spine. All stations and clearances are in hull metres.
const CORE_Z = 20.5, RAIL_R = 1.07, BODY = 0.23;
const HALF_WIDTH = 7.5, FORE = 17.6, AFT = 23.4;
const DESK_X = 4.35, DESK_Z = 20.35, BREAKER_X = 3.43;
const PIPE_X = 7.24, PIPE_FORE = 19.65, PIPE_AFT = 21.57;
const VALVES = [ 19.86, 21.24 ];
const TAU = Math.PI * 2;

function footprint( x0, z0, x1, z1 ) {
 return [ Math.max( -HALF_WIDTH, Math.min( x0, x1 ) - BODY ), Math.max( FORE, z0 - BODY ),
  Math.min( HALF_WIDTH, Math.max( x0, x1 ) + BODY ), Math.min( AFT, z1 + BODY ) ];
}

export const ENGINEERING = {
 walk: [
  // Overlapping rectangles follow the round guard closely enough to walk its curve.
  ...Array.from( { length: 6 }, ( _, i ) => {
   const r = RAIL_R + 0.035, x = r * Math.cos( i * Math.PI / 12 ), z = r * Math.sin( ( i + 1 ) * Math.PI / 12 );
   return footprint( -x, CORE_Z - z, x, CORE_Z + z );
  } ),
  footprint( DESK_X - 0.49, DESK_Z - 1.12, DESK_X + 0.49, DESK_Z + 1.12 ),
  ...[ -1, 1 ].flatMap( s => [
   footprint( s * ( PIPE_X - 0.15 ), PIPE_FORE, s * 7.48, PIPE_AFT ),
   ...VALVES.map( z => footprint( s * ( PIPE_X - 0.49 ), z - 0.23, s * PIPE_X, z + 0.23 ) ),
   footprint( s * BREAKER_X - 1.08, 22.81, s * BREAKER_X + 1.08, 23.34 ),
  ] ),
 ],
 lights: [
  ...[ -1, 1 ].map( s => {
   const z = s < 0 ? 19.12 : 21.09;
   return { a: [ s * 2.7, 1.47, z ], b: [ s * 5.1, 1.47, z ], col: [ 0.78, 0.9, 1 ], k: 1.65 };
  } ),
  { a: [ 0, -0.42, CORE_Z ], b: [ 0, 0.83, CORE_Z ], col: [ 1, 0.32, 0.065 ], k: 1.55, glow: true },
 ],
};

// Each station gives the axial distance, radius and optional material up to the next station.
// A square shoulder and the inside of a wheel can share the same turned profile as a pipe.
function turned( mesh, origin, axis, stations, sides ) {
 const u = Math.abs( axis.y ) > 0.9 ? axis.clone().set( 1, 0, 0 ) : axis.clone().set( 0, 1, 0 );
 const v = axis.clone().cross( u );
 const rays = Array.from( { length: sides }, ( _, j ) => {
  const a = TAU * j / sides;
  return u.clone().multiplyScalar( Math.cos( a ) ).addScaledVector( v, Math.sin( a ) );
 } );
 const rings = stations.map( ( [ t, r ] ) => rays.map( ray => origin.clone().addScaledVector( axis, t ).addScaledVector( ray, r ) ) );
 for ( let i = 1; i < stations.length; i++ ) {
  const [ t0, r0, skin = mesh ] = stations[ i - 1 ], [ t1, r1 ] = stations[ i ];
  for ( let j = 0; j < sides; j++ ) {
   const k = ( j + 1 ) % sides;
   const n = rays[ j ].clone().add( rays[ k ] ).multiplyScalar( ( t1 - t0 ) / 2 ).addScaledVector( axis, r0 - r1 );
   skin.poly( [ rings[ i - 1 ][ j ], rings[ i - 1 ][ k ], rings[ i ][ k ], rings[ i ][ j ] ], { n } );
  }
 }
}

function reactor( { frame, lights, beam, V3, CAB } ) {
 const profile = [ [ CAB.floor, 0.96 ], [ -0.83, 0.96 ], [ -0.77, 0.9 ], [ -0.64, 0.9 ], [ -0.49, 0.69 ] ];
 // Raised pole pieces shade each hot band from above and below.
 for ( const y of [ -0.34, -0.04, 0.26, 0.56 ] ) profile.push(
  [ y - 0.086, 0.75 ], [ y - 0.029, 0.65, lights ], [ y + 0.035, 0.65 ], [ y + 0.075, 0.75 ]
 );
 profile.push( [ 0.76, 0.65 ], [ 0.93, 0.91 ], [ 1.01, 0.96 ], [ 1.22, 0.96 ], [ 1.35, 0.84 ], [ CAB.ceil, 0.84 ] );
 turned( frame, V3( 0, 0, CORE_Z ), V3( 0, 1, 0 ), profile, 20 );
 for ( let i = 0; i < 6; i++ ) {
  const a = ( i + 0.5 ) * TAU / 6;
  const at = ( r, y ) => V3( r * Math.sin( a ), y, CORE_Z + r * Math.cos( a ) );
  beam( frame, at( 0.85, -0.67 ), at( 0.78, -0.39 ), 0.072 );
  beam( frame, at( 0.78, -0.4 ), at( 0.78, 0.72 ), 0.068 );
  beam( frame, at( 0.78, 0.71 ), at( 0.89, 0.99 ), 0.072 );
 }
}

function serviceDeck( { frame, wall, lamps, beam, V3, CAB } ) {
 const f = CAB.floor, up = { n: V3( 0, 1, 0 ) };
 const at = ( r, a, y ) => V3( r * Math.cos( a ), y, CORE_Z + r * Math.sin( a ) );
 const sector = ( mesh, ri, ro, a, b, y, skew = 0 ) =>
  mesh.poly( [ at( ri, a, y ), at( ri, b, y ), at( ro, b + skew, y ), at( ro, a + skew, y ) ], up );
 // The lift-out grate sits below boot height. Its inner handrail leaves the whole tread accessible from the deck.
 for ( let i = 0; i < 40; i++ ) {
  const a = i * TAU / 40, b = ( i + 1 ) * TAU / 40, end = a + ( i % 5 === 0 ? 0.052 : 0.031 );
  for ( const r of [ 1.055, 1.36, 1.66 ] ) sector( wall, r, r + 0.036, a, b, f + 0.037 );
  sector( wall, 1.055, 1.696, a, end, f + 0.042 );
  frame.poly( [ at( 1.055, a, f + 0.042 ), at( 1.696, a, f + 0.042 ), at( 1.696, a, f ), at( 1.055, a, f ) ],
   { n: V3( Math.sin( a ), 0, -Math.cos( a ) ) } );
  if ( i % 10 < 4 ) sector( lamps, 1.71, 1.81, a, a + 0.06, f + 0.008, 0.055 );
 }
 for ( let i = 0; i < 8; i++ ) {
  const a = i * TAU / 8;
  beam( frame, at( RAIL_R, a, f + 0.032 ), at( RAIL_R, a, f + 0.92 ), 0.022 );
 }
 for ( const [ h, d ] of [ [ 0.48, 0.014 ], [ 0.92, 0.025 ] ] ) {
  turned( frame, V3( 0, f + h, CORE_Z ), V3( 0, 1, 0 ), [
   [ -d, RAIL_R - d ], [ -d, RAIL_R + d ], [ d, RAIL_R + d ], [ d, RAIL_R - d ], [ -d, RAIL_R - d ],
  ], 16 );
 }
}

function distribution( { frame, lamps, beam, V3, CAB }, s ) {
 const out = V3( s, 0, 0 ), along = V3( 0, 0, 1 );
 // Both feeds leave the crown above head height. The larger pipe ends in a flanged bulkhead penetration.
 const feed = [ [ 0.78, 0.208 ], [ 1.06, 0.208 ], [ 1.10, 0.161 ] ];
 for ( const x of [ 2.18, 4.85 ] ) feed.push(
  [ x - 0.065, 0.161 ], [ x - 0.045, 0.194 ], [ x + 0.045, 0.194 ], [ x + 0.065, 0.161 ]
 );
 feed.push( [ 7.02, 0.161 ], [ 7.14, 0.23 ], [ 7.27, 0.23 ], [ 7.27, 0.29 ], [ 7.48, 0.29 ] );
 turned( frame, V3( 0, 1.23, CORE_Z ), out, feed, 10 );
 turned( frame, V3( 0, 1.28, CORE_Z + 0.41 ), out, [ [ 0.65, 0.096 ], [ 1.22, 0.096 ], [ 1.25, 0.076 ],
  [ 7.18, 0.076 ], [ 7.22, 0.135 ], [ 7.48, 0.135 ] ], 8 );
 for ( const x of [ 2.18, 4.85 ] ) {
  frame.box( V3( s * x, 1.44, CORE_Z + 0.17 ), 0.055, 0.035, 0.36 );
  beam( frame, V3( s * x, 1.45, CORE_Z + 0.17 ), V3( s * x, CAB.ceil, CORE_Z + 0.17 ), 0.025 );
 }
 // The wall manifolds fit between the survey gear in the corners. Their headers hide the ends of the three lines.
 const px = s * PIPE_X;
 for ( const [ y, r ] of [ [ -0.48, 0.115 ], [ 0.22, 0.115 ], [ 0.72, 0.067 ] ] ) {
  const pipe = [ [ PIPE_FORE + 0.035, r ], [ 20.62, r ], [ 20.68, r + 0.028 ], [ 20.74, r ], [ PIPE_AFT - 0.035, r ] ];
  turned( frame, V3( px, y, 0 ), along, pipe, 8 );
 }
 for ( const z of [ PIPE_FORE + 0.055, PIPE_AFT - 0.055 ] ) frame.box( V3( s * 7.29, 0.12, z ), 0.16, 0.78, 0.055 );
 for ( const z of VALVES ) {
  const station = V3( px, 0.22, z ), inward = V3( -s, 0, 0 );
  const stem = ( t, dy, dz ) => V3( px - s * t, 0.22 + dy, z + dz );
  turned( frame, station, inward, [ [ 0, 0.145 ], [ 0.135, 0.145 ], [ 0.21, 0.05 ], [ 0.47, 0.05 ], [ 0.47, 0 ] ], 8 );
  if ( z === VALVES[ 0 ] ) {
   turned( frame, station, inward, [ [ 0.405, 0.193 ], [ 0.405, 0.225 ], [ 0.455, 0.225 ], [ 0.455, 0.193 ], [ 0.405, 0.193 ] ], 12 );
   for ( let i = 0; i < 3; i++ ) {
    const a = i * TAU / 3;
    beam( frame, stem( 0.455, 0, 0 ), stem( 0.43, 0.205 * Math.cos( a ), 0.205 * Math.sin( a ) ), 0.016 );
   }
  } else {
   beam( frame, stem( 0.44, 0, 0 ), stem( 0.44, 0.26, 0.18 ), 0.026 );
   beam( lamps, stem( 0.44, 0.19, 0.13 ), stem( 0.44, 0.26, 0.18 ), 0.029 );
  }
  lamps.box( stem( 0.475, 0, 0 ), 0.007, 0.034, 0.012 );
 }
}

function masterConsole( { frame, lamps, lights, uph, V3, CAB } ) {
 // The operator stands outboard, looking over the sloping instrument glass directly at the reactor.
 for ( const dz of [ -0.73, 0.73 ] ) {
  frame.box( V3( DESK_X, CAB.floor + 0.051, DESK_Z + dz ), 0.36, 0.051, 0.18 );
  frame.box( V3( DESK_X - 0.055, -0.45, DESK_Z + dz ), 0.215, 0.43, 0.13 );
 }
 const a = 0.35, cs = Math.cos( a ), sn = Math.sin( a );
 const at = ( u, z, h ) => V3( DESK_X + cs * u + sn * h, 0.075 - sn * u + cs * h, DESK_Z + z );
 const slab = { c: at( 0, 0, 0 ).toArray(), h: [ 0.48, 0.087, 1.12 ], r: 0.033, a, psi: Math.PI / 2 };
 frame.tiltedBevelBox( slab );
 uph( 5, { ...slab, c: at( -0.036, 0, 0.092 ).toArray(), h: [ 0.38, 0.016, 1.035 ], r: 0.008 } );
 const face = { n: V3( sn, cs, 0 ) };
 const bar = ( mesh, u, z, du, dz ) => mesh.poly( [
  at( u, z, 0.11 ), at( u + du, z, 0.11 ), at( u + du, z + dz, 0.11 ), at( u, z + dz, 0.11 ),
 ], face );
 // The mimic diagram forks at the core and terminates in a separate load meter for each engine.
 for ( const u of [ -0.31, -0.27, -0.23 ] ) bar( lamps, u, -0.077, 0.018, 0.154 );
 bar( lights, -0.20, -0.01, 0.13, 0.02 );
 bar( lamps, -0.072, -0.64, 0.015, 1.28 );
 // Segment lettering identifies the port and starboard meters on the operator's side of the glass.
 const legend = ( z, segments ) => {
  const strokes = [ [ 0, 0, 0.012, 0.062 ], [ 0, -0.01, 0.053, 0.012 ], [ 0.052, -0.01, 0.052, 0.012 ],
   [ 0.097, 0, 0.012, 0.062 ], [ 0.052, 0.06, 0.052, 0.012 ], [ 0, 0.06, 0.053, 0.012 ], [ 0.047, 0, 0.012, 0.062 ] ];
  for ( const i of segments ) {
   const [ u, dz, du, w ] = strokes[ i ];
   bar( frame, -0.31 + u, z - dz - w, du, w );
  }
 };
 legend( 0.34, [ 0, 1, 2, 5, 6 ] );
 legend( -0.27, [ 0, 1, 3, 4, 6 ] );
 for ( const s of [ -1, 1 ] ) {
  bar( lamps, -0.16, s * 0.64 - 0.01, 0.11, 0.02 );
  for ( let i = 0; i < 5; i++ ) bar( lamps, -0.31, s * ( 0.43 + i * 0.088 ), 0.055 + i * 0.023, 0.029 );
  for ( let i = 0; i < 3; i++ ) {
   const z = s * ( 0.28 + i * 0.22 );
   bar( frame, 0.11, z - 0.058, 0.16, 0.116 );
   uph( 5, { ...slab, c: at( 0.19, z, 0.15 ).toArray(), h: [ 0.06, 0.022, 0.039 ], r: 0, a: a + ( i === 1 ? -0.36 : 0.36 ) } );
   bar( i === 1 ? frame : lamps, 0.079, z - 0.032, 0.014, 0.064 );
  }
 }
}

function breakerBank( { frame, lamps, uph, V3 }, x ) {
 frame.bevelBox( V3( x, 0.08, 23.14 ), 1.08, 1.025, 0.20, 0.055 );
 for ( const dx of [ -0.68, 0, 0.68 ] ) {
  const cx = x + dx;
  uph( 5, { c: [ cx, 0.12, 22.938 ], h: [ 0.317, 0.87, 0.019 ], r: 0, a: 0, psi: 0 } );
  frame.box( V3( cx, 0.79, 22.908 ), 0.23, 0.078, 0.019 );
  lamps.box( V3( cx - 0.08, 0.79, 22.884 ), 0.087, 0.018, 0.006 );
  for ( const y of [ -0.08, 0.35 ] ) {
   for ( const side of [ -1, 1 ] ) frame.box( V3( cx + side * 0.115, y, 22.877 ), 0.028, 0.078, 0.049 );
   frame.box( V3( cx, y + ( dx === 0 ? -0.045 : 0.045 ), 22.826 ), 0.143, 0.028, 0.011 );
  }
  for ( let i = 0; i < 3; i++ ) {
   const y = -0.39 - i * 0.086;
   frame.poly( [ V3( cx - 0.2, y + 0.023, 22.919 ), V3( cx + 0.2, y + 0.023, 22.919 ),
    V3( cx + 0.2, y, 22.882 ), V3( cx - 0.2, y, 22.882 ) ], { n: V3( 0, 1, -1 ) } );
  }
 }
}

function crane( { frame, lamps, beam, V3, CAB } ) {
 const z = 21.43, x = -7.13;
 // The lower flange carries the trolley wheels. Its hook parks over the port pipe rack.
 for ( const y of [ 1.33, 1.50 ] ) frame.box( V3( 0, y, z ), 7.46, 0.023, 0.115 );
 frame.box( V3( 0, 1.414, z ), 7.46, 0.069, 0.034 );
 for ( const sx of [ -1, 1 ] ) {
  for ( const dx of [ 2.85, 6.63 ] ) frame.box( V3( sx * dx, ( CAB.ceil + 1.51 ) / 2, z ), 0.095, ( CAB.ceil - 1.51 ) / 2, 0.084 );
 }
 frame.bevelBox( V3( x, 1.23, z ), 0.29, 0.10, 0.165, 0.03 );
 for ( const dx of [ -0.18, 0.18 ] ) {
  frame.box( V3( x + dx, 1.32, z ), 0.062, 0.095, 0.148 );
  beam( frame, V3( x + dx, 1.15, z ), V3( x, 0.84, z ), 0.015 );
 }
 frame.bevelBox( V3( x, 0.81, z ), 0.105, 0.08, 0.075, 0.02 );
 beam( frame, V3( x, 0.75, z ), V3( x + 0.02, 0.57, z ), 0.032 );
 beam( frame, V3( x + 0.02, 0.57, z ), V3( x + 0.11, 0.55, z ), 0.032 );
 beam( frame, V3( x + 0.11, 0.55, z ), V3( x + 0.15, 0.64, z ), 0.026 );
 for ( const dx of [ -0.18, -0.04, 0.1 ] ) {
  lamps.poly( [ V3( x + dx, 1.17, z - 0.167 ), V3( x + dx + 0.056, 1.17, z - 0.167 ),
   V3( x + dx + 0.12, 1.28, z - 0.167 ), V3( x + dx + 0.064, 1.28, z - 0.167 ) ], { n: V3( 0, 0, -1 ) } );
 }
}

export function buildEngineering( ctx ) {
 reactor( ctx );
 serviceDeck( ctx );
 masterConsole( ctx );
 for ( const s of [ -1, 1 ] ) {
  distribution( ctx, s );
  breakerBank( ctx, s * BREAKER_X );
 }
 crane( ctx );
}
