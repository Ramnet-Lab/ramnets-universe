// CPU geometry/clearance contracts. Run with node test/ship-bridge.mjs; the live GPU/zoom suites
// and review scripts cover rendering, phone framing and floating-origin precision separately.
import assert from 'node:assert/strict';
import { Vector3, Ray } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
import { buildShipGeometry, cockpitWindows, CABIN_WALK, SEAT, EXIT_Z, HULL, DISC, RING_P, NOZZLES } from '../src/ship/ShipGeometry.js';
import { shipLabelGeometry } from '../src/ship/ShipLabels.js';
import { CANVAS, screenQuads, scienceQuads, scienceSeat, SCIENCE_STATION, MARS, HOLO_TABLE } from '../src/cockpit/layout.js';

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
assert( extN < 20000 && intN < 24500, // interior: 23000 before the science station ( ~2.4k triangles )
	'geometry stays inside the review budget' );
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

// TARS docks beside the helm's starboard wing, forward of the seat: in the seated forward view, at full height ( 1.83 m ).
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
const marsYaw = Math.atan2( MARS.base.x, - MARS.base.z ) * 180 / Math.PI, marsDist = Math.hypot( MARS.base.x, MARS.base.z );
assert( marsDist > 1.4 && marsDist < 2 && marsYaw > 30 && marsYaw < 52, `TARS stands beside the helm, forward of the seat, inside the seated view ( ${ marsDist.toFixed( 2 ) } m, ${ marsYaw.toFixed( 0 ) } degrees right )` );
// his body as a box in his own frame: across his bars ( right ), front to back ( normal ), floor to top
const HALF_W = 2 * MARS.pitch, bodyAt = ( u, v, y ) => MARS.base.clone().addScaledVector( MARS.right, u ).addScaledVector( MARS.normal, v ).setY( MARS.base.y + y );
const toBody = p => { const q = p.clone().sub( MARS.base ); return [ q.dot( MARS.right ), q.y, q.dot( MARS.normal ) ]; };
const HALF = [ HALF_W, MARS.h / 2, MARS.d / 2 ], CEN = [ 0, MARS.h / 2, 0 ];
// the helm screens stay whole from the seat: no sightline from the eye to any point of them passes through his body first ( he may
// stand behind a nearer screen; that screen is then in front of him )
{
	const quads = screenQuads(), ray = new Ray(), hit = new Vector3();
	const box = { min: new Vector3( - HALF_W, 0, - MARS.d / 2 ), max: new Vector3( HALF_W, MARS.h, MARS.d / 2 ) };
	let blocked = [];
	for ( const k of [ 'clocks', 'nav', 'worlds', 'flight', 'galaxy' ] ) {
		const q = quads[ k ];
		for ( let i = 0; i <= 6; i ++ ) for ( let j = 0; j <= 6; j ++ ) {
			const pt = q.center.clone().addScaledVector( q.right, ( i / 6 - 0.5 ) * q.w ).addScaledVector( q.up, ( j / 6 - 0.5 ) * q.h );
			// the ray in his frame, against his box ( slab test )
			const o = toBody( new Vector3() ), e = toBody( pt ), d = e.map( ( x, n ) => x - o[ n ] );
			let t0 = 0, t1 = 1;
			const lo = [ box.min.x, box.min.y, box.min.z ], hi = [ box.max.x, box.max.y, box.max.z ];
			for ( let n = 0; n < 3 && t0 <= t1; n ++ ) {
				if ( Math.abs( d[ n ] ) < 1e-12 ) { if ( o[ n ] < lo[ n ] || o[ n ] > hi[ n ] ) t1 = - 1; continue; }
				let a = ( lo[ n ] - o[ n ] ) / d[ n ], b = ( hi[ n ] - o[ n ] ) / d[ n ];
				if ( a > b ) [ a, b ] = [ b, a ];
				t0 = Math.max( t0, a ); t1 = Math.min( t1, b );
			}
			if ( t0 <= t1 && t1 > 0 && t0 < 0.999 ) blocked.push( k );
		}
	}
	assert( ! blocked.length, `TARS stays out of the helm screens' sightlines from the seat ( blocked: ${ [ ...new Set( blocked ) ].join( ', ' ) || 'none' } )` );
}
// his 1.83 m clears the canopy frame, the glass and sill, the console's wing, the walls and the doors where he docks: no triangle of
// them cuts his body's box ( separating axes, the box shrunk by 2 mm )
{
	const geos = [ 'frame', 'wall', 'glass', 'dash', 'seat', 'lamps' ].map( k => ck[ k ] ).concat( Object.values( ck.cabin ), ck.doors );
	const H = HALF.map( h => h - 0.002 );
	const sub = ( a, b ) => [ a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] ];
	const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
	const dot = ( a, b ) => a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];
	const overlaps = ( v ) => {
		const e = [ sub( v[ 1 ], v[ 0 ] ), sub( v[ 2 ], v[ 1 ] ), sub( v[ 0 ], v[ 2 ] ) ];
		const axes = [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ], cross( e[ 0 ], e[ 1 ] ) ];
		for ( const u of [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ] ) for ( const ed of e ) axes.push( cross( u, ed ) );
		for ( const ax of axes ) {
			if ( dot( ax, ax ) < 1e-18 ) continue;
			const p = v.map( x => dot( x, ax ) ), r = H[ 0 ] * Math.abs( ax[ 0 ] ) + H[ 1 ] * Math.abs( ax[ 1 ] ) + H[ 2 ] * Math.abs( ax[ 2 ] );
			if ( Math.min( ...p ) > r || Math.max( ...p ) < - r ) return false;
		}
		return true;
	};
	let cut = 0, near = Infinity;
	for ( const g of geos ) {
		const p = g.attributes.position.array, idx = g.index?.array, n = idx ? idx.length : p.length / 3;
		for ( let t = 0; t < n; t += 3 ) {
			const v = [ 0, 1, 2 ].map( o => { const i = ( idx ? idx[ t + o ] : t + o ) * 3; const b = toBody( new Vector3( p[ i ], p[ i + 1 ], p[ i + 2 ] ) ); return sub( b, CEN ); } );
			if ( v.some( x => Math.abs( x[ 0 ] ) > 3 || Math.abs( x[ 2 ] ) > 3 ) ) continue;
			if ( overlaps( v ) ) cut ++;
		}
	}
	assert.equal( cut, 0, `no cabin, canopy, glass or console triangle cuts TARS' docked body ( ${ cut } do )` );
	// and his top stays under the glass above him: the window line over his dock sits above his top, seen from the eye
	const top = Math.max( ...[ - HALF_W, HALF_W ].map( u => { const p = bodyAt( u, MARS.d / 2, MARS.h ); return Math.atan2( p.y, Math.hypot( p.x, p.z ) ) - sillElevation( Math.atan2( p.x, - p.z ) ); } ) );
	console.log( `TARS docks ${ marsDist.toFixed( 2 ) } m from the seat, ${ marsYaw.toFixed( 0 ) } degrees right; clear of the helm screens' sightlines and of every cabin triangle ( top ${ ( top * 180 / Math.PI ).toFixed( 1 ) } degrees ${ top > 0 ? 'over' : 'under' } the sill line behind him )` );
}

const walk = Object.create( Cockpit.prototype );
Object.assign( walk, { _walk: CABIN_WALK, feet: new Vector3( ...CABIN_WALK.seat ), walking: true, walkYaw: 0, walkPitch: 0 } );
assert( walk._floorAt( walk.feet.x, walk.feet.z ), 'standing spawn is clear' );
for ( let i = 0; i < 220; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
for ( let i = 0; i < 56; i ++ ) walk.walkStep( 1 / 60, 0, 1, false, 0, 0 );
assert( walk.feet.z + SEAT.z < -7.0 && Math.abs( walk.feet.x ) < 0.1, 'walk from seat around the helm to the front glass' );
for ( let i = 0; i < 60; i ++ ) walk.walkStep( 0.25, 1, 0, true, 0, 0 );
assert( walk.feet.z >= Math.min(...CABIN_WALK.boundary.map(p=>p[1])) + CABIN_WALK.radius - 0.001, 'cannot tunnel through front glass' );
// From the seat out to port of the cartography table, aft along it, then across to the centre line and on through the aft portal.
const tb = CABIN_WALK.obstacles.find( ( b ) => b.min[ 0 ] < HOLO_TABLE.base.x && b.max[ 0 ] > HOLO_TABLE.base.x && b.min[ 2 ] < HOLO_TABLE.base.z && b.max[ 2 ] > HOLO_TABLE.base.z );
walk.feet.set( ...CABIN_WALK.seat ); walk.walkYaw = Math.PI;
for ( let i = 0; i < 600 && walk.feet.x > tb.min[ 0 ] - 0.05; i ++ ) walk.walkStep( 1 / 60, 0, 1, false, 0, 0 );
for ( let i = 0; i < 900 && walk.feet.z < tb.max[ 2 ] + 0.15; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
assert( walk.feet.z > tb.max[ 2 ], 'the port walkway runs past the cartography table' );
for ( let i = 0; i < 900 && walk.feet.x < 0; i ++ ) walk.walkStep( 1 / 60, 0, -1, false, 0, 0 );
for ( let i = 0; i < 900 && walk.feet.z + SEAT.z <= 3.6; i ++ ) walk.walkStep( 1 / 60, 1, 0, false, 0, 0 );
assert( walk.feet.z + SEAT.z > 3.5 && Math.abs( walk.feet.x ) < 0.1, 'aft cabin connects to the bridge without a step' );
for ( const b of CABIN_WALK.obstacles ) assert.equal( walk._floorAt( ( b.min[ 0 ] + b.max[ 0 ] ) / 2, ( b.min[ 2 ] + b.max[ 2 ] ) / 2 ), null, 'furniture blocks feet' );
assert.equal( walk.feet.y, CABIN_WALK.floor );
// Starboard aisle: a walker gets from the bow to the aft cabin around TARS, who docks beside the helm.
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
	assert( walk._floorAt( ...start ) && found, 'starboard route from the bow to the aft cabin passes TARS' );
}
// The cartography table stands on the centre line aft of the chair, pool-table sized and rectangular, its long side across the
// ship in the spot the floor plan keeps for it: it blocks feet at its rails, the chair-to-table gap stays clear, there is floor
// all round it to stand at, and a walker gets from the bow to the aft cabin round it on either side ( the same search as the
// starboard aisle ). Seated, it is behind the eye.
{
	const T = HOLO_TABLE, B = T.base, ow = T.w / 2 + T.rail, ol = T.l / 2 + T.rail;
	const c = Math.cos( T.yaw || 0 ), sn = Math.sin( T.yaw || 0 );
	const at = ( x, z ) => [ B.x + x * c + z * sn, B.z - x * sn + z * c ]; // table frame ( long axis z ) to eye space
	const ex = Math.abs( ow * c ) + Math.abs( ol * sn ), ez = Math.abs( ow * sn ) + Math.abs( ol * c ); // its footprint's half sizes
	assert( T.l >= 2.3 && T.l <= 2.7 && T.w >= 1.2 && T.w <= 1.5 && T.top >= 0.84 && T.top <= 0.92, `a pool-table sized surface ( ${ T.w } x ${ T.l } m at ${ T.top } m )` );
	assert( Math.abs( B.x ) < 0.05 && B.z - ez > CABIN_WALK.obstacles[ 1 ].max[ 2 ] + 0.6, 'table on the centre line, a walkway clear between the chair and its fore side' );
	assert( ex <= 1.6 + 1e-6 && ez <= 1.1 + 1e-6, `it fits the 3.2 x 2.2 m spot kept for it ( ${ ( ex * 2 ).toFixed( 2 ) } x ${ ( ez * 2 ).toFixed( 2 ) } m )` );
	for ( const [ dx, dz ] of [ [ 0, 0 ], [ ow - 0.01, 0 ], [ - ow + 0.01, 0 ], [ 0, ol - 0.01 ], [ 0, - ol + 0.01 ], [ ow - 0.01, ol - 0.01 ] ] ) assert.equal( walk._floorAt( ...at( dx, dz ) ), null, 'the table blocks feet out to its rails' );
	for ( const [ dx, dz ] of [ [ ow + 0.4, 0 ], [ - ow - 0.4, 0 ], [ 0, ol + 0.4 ], [ 0, - ol - 0.4 ] ] ) assert( walk._floorAt( ...at( dx, dz ) ), 'there is floor on every side of the table to stand at' );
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
	assert( B.z - ez > 0.5, 'the table stands behind the seated eye' );
	// the hologram's volume tops out 0.3 m under the cabin's ceiling over the table: the lowest of the cabin's structure over the
	// playing surface ( straight up from a grid on it, eye space ) is the ceiling layout.js records
	{
		const surf = B.y + T.top, P = [];
		for ( let x = - T.w / 2; x <= T.w / 2 + 1e-6; x += T.w / 4 ) for ( let z = - T.l / 2; z <= T.l / 2 + 1e-6; z += T.l / 6 ) P.push( at( x, z ) );
		const above = P.map( () => Infinity );
		for ( const geo of [ ck.frame, ck.wall, ck.cabin.frame, ck.cabin.wall, ck.doors ] ) {
			if ( ! geo ) continue;
			const A = geo.attributes.position.array, I = geo.index ? geo.index.array : null, n = I ? I.length : A.length / 3;
			for ( let t = 0; t < n; t += 3 ) {
				const a = ( I ? I[ t ] : t ) * 3, b = ( I ? I[ t + 1 ] : t + 1 ) * 3, d = ( I ? I[ t + 2 ] : t + 2 ) * 3;
				if ( Math.max( A[ a + 1 ], A[ b + 1 ], A[ d + 1 ] ) < surf + 0.3 ) continue;
				const den = ( A[ b + 2 ] - A[ d + 2 ] ) * ( A[ a ] - A[ d ] ) + ( A[ d ] - A[ b ] ) * ( A[ a + 2 ] - A[ d + 2 ] );
				if ( Math.abs( den ) < 1e-12 ) continue;
				P.forEach( ( [ px, pz ], k ) => {
					const l1 = ( ( A[ b + 2 ] - A[ d + 2 ] ) * ( px - A[ d ] ) + ( A[ d ] - A[ b ] ) * ( pz - A[ d + 2 ] ) ) / den;
					const l2 = ( ( A[ d + 2 ] - A[ a + 2 ] ) * ( px - A[ d ] ) + ( A[ a ] - A[ d ] ) * ( pz - A[ d + 2 ] ) ) / den;
					if ( l1 < 0 || l2 < 0 || l1 + l2 > 1 ) return;
					const y = l1 * A[ a + 1 ] + l2 * A[ b + 1 ] + ( 1 - l1 - l2 ) * A[ d + 1 ] - surf;
					if ( y > 0.3 && y < above[ k ] ) above[ k ] = y;
				} );
			}
		}
		const ceil = Math.min( ...above );
		assert( Number.isFinite( ceil ) && Math.abs( ceil - T.ceil ) < 0.05, `the ceiling over the table is ${ ceil.toFixed( 2 ) } m over its surface ( layout.js says ${ T.ceil } )` );
		assert( T.volTop <= ceil - 0.28 && T.volTop >= ceil - 0.35, `the hologram tops out about 0.3 m under it ( ${ T.volTop } of ${ ceil.toFixed( 2 ) } m )` );
	}
	// the floor plan keeps 3.2 x 2.2 m for the table and walkways round it: nothing else may stand there
	for ( const b of CABIN_WALK.obstacles ) {
		if ( B.x >= b.min[ 0 ] && B.x <= b.max[ 0 ] && B.z >= b.min[ 2 ] && B.z <= b.max[ 2 ] ) continue;
		assert( b.max[ 0 ] < B.x - 2.2 || b.min[ 0 ] > B.x + 2.2 || b.max[ 2 ] < B.z - 1.7 || b.min[ 2 ] > B.z + 1.7, 'rectangular chart table and surrounding aisles remain clear' );
	}
}
console.log( 'Walking: front promenade, aft cabin, furniture, walls, cartography table and step-free floor pass' );

// Every screen keeps its physical size and canvas contract. Trace opaque geometry from the eye
// through the whole lens-zoom move, including points near the screen corners, not only its centre.
const original = { ...screenQuads(), ...scienceQuads() }; // the science station's from its own seat
const sciEye = scienceSeat().eye, sizeOf = ( k ) => k.startsWith( 'sci_' ) ? SCIENCE_STATION.canvas[ k.slice( 4 ) ] : CANVAS[ k ];
const opaque = Object.entries( ck ).filter( ( [ k, g ] ) => g?.attributes && k !== 'glass' ).map( ( [ k, g ] ) => [ k, g ] )
	.concat( Object.entries( ck.cabin ).map( ( [ k, g ] ) => [ 'cabin_' + k, g ] ) );
const ray = new Ray(), hit = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();
for ( const [ k, q ] of Object.entries( ck.quads ) ) {
	assert.equal( q.w, original[ k ].w ); assert.equal( q.h, original[ k ].h );
	assert( Math.abs( q.w / q.h - sizeOf( k )[ 0 ] / sizeOf( k )[ 1 ] ) < 1e-8 );
	const eye = k.startsWith( 'sci_' ) ? sciEye : new Vector3(), zoom = q.center.clone().addScaledVector( q.normal, 0.3 );
	for ( const t of [ 0, 0.25, 0.5, 0.75, 1 ] ) {
		ray.origin.lerpVectors( eye, zoom, t );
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
console.log( 'All screen dimensions ( the science station\'s from its seat ) and unobstructed seat/zoom sightlines pass' );

// A walking observer sees the top of each console wing pod ( behind its screen, out along its yaw ) and of the binnacle's hood.
// Regress the old eye-facing normal heuristic, which culled these surfaces and exposed the instrument backs.
for (const [yaw,s,lo,hi] of [[-36,1.0,-0.7,-0.4],[36,1.0,-0.7,-0.4],[0,1.15,-0.4,-0.2]]) {
	const t=yaw*Math.PI/180;
	ray.origin.set(Math.sin(t)*s,0.5,-Math.cos(t)*s); ray.direction.set(0,-1,0);
	let top=-Infinity, up=0;
	const p=ck.dash.attributes.position.array, nr=ck.dash.attributes.normal.array;
	for(let i=0;i<p.length;i+=9) {
		a.fromArray(p,i);b.fromArray(p,i+3);c.fromArray(p,i+6);
		if(ray.intersectTriangle(a,b,c,false,hit)&&hit.y>top){top=hit.y;up=nr[i+1];}
	}
	assert(top>lo && top<hi && up>0.3,`closed console ( yaw ${yaw} ) has an outward upper surface ( ${top.toFixed(2)} m )`);
}
// The wing screens' inner bottom corners ( the glass, right to its edge ) are seen from the seat past the binnacle and the
// fairings that join it to the wings ( a hit within a few centimetres of the corner is the screen's own bezel ).
for(const k of ['flight','galaxy']) {
	const q=ck.quads[k], inner=-Math.sign(q.center.x);
	for(const [x,y] of [[0.5,-0.5],[0.45,-0.5],[0.5,-0.4],[0.5,-0.3]]) {
		const t=q.center.clone().addScaledVector(q.right,inner*q.w*x).addScaledVector(q.up,q.h*y), dist=t.length();
		ray.origin.set(0,0,0); ray.direction.copy(t).normalize();
		const p=ck.dash.attributes.position.array;
		for(let i=0;i<p.length;i+=9) {
			a.fromArray(p,i);b.fromArray(p,i+3);c.fromArray(p,i+6);
			if(ray.intersectTriangle(a,b,c,false,hit)) assert(hit.length()>dist-0.004||hit.distanceTo(t)<0.045,`${k}: the console hides the screen's inner bottom corner ( ${x}, ${y} )`);
		}
	}
}
// The console stays under the panoramic window band: seen from the seat, every point of it is at least 3 degrees below the
// sill line of the pane behind it.
{
	const p=ck.dash.attributes.position.array;
	let worst=Infinity;
	for(let i=0;i<p.length;i+=3) {
		const x=p[i],y=p[i+1],z=p[i+2], yaw=Math.atan2(x,-z), e=Math.atan2(y,Math.hypot(x,z));
		if(e<-0.6) continue; // far below any sill: the plinth and cabinets ( and yaws between panes need no sill there )
		// a yaw through a mullion between two panes takes the nearer pane's sill
		const sill=[0,0.01,-0.01,0.02,-0.02].map(d=>{try{return sillElevation(yaw+d);}catch{return null;}}).find(v=>v!==null);
		worst=Math.min(worst,(sill-e)*180/Math.PI);
	}
	assert(worst>3,`the console stays below the window sill line ( ${worst.toFixed(1)} degrees clear )`);
	console.log(`Console tops out ${worst.toFixed(1)} degrees under the window sill line`);
}
for(const key of ['dash','seat']) {
	const p=ck[key].attributes.position.array;
	const ys=Array.from(p).filter((_,i)=>i%3===1);
	assert(Math.min(...ys)>=CABIN_WALK.floor-0.002,`${key} terminates at the finished floor`);
}
console.log('Console upper faces, finished floor and complete chair clearance pass');
