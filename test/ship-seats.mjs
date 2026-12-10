// Seat recline contracts. Run with node test/ship-seats.mjs.
// Every chair and bench reclines like a real seat: pan raked back 3..6 degrees, back 100..110 degrees from the pan ( the pilot
// seat the most ), the head restraint following the back. The tilt each part carries in its vertex colour ( g angle, b axis
// yaw: the soft surface's SurfCtx.tilt ) must turn its flat faces exactly upright again, and the lounge and bench boxes the
// soft shader looks up must lie on the mesh. The seated eyes stay clear of their headrests.
import assert from 'node:assert/strict';
import { Vector3, Quaternion } from '../src/engine/index.js';
import { buildShipGeometry, SEAT, CABIN_WALK } from '../src/ship/ShipGeometry.js';
import { SEATING_CUSHIONS, SEATING_SHELLS } from '../src/ship/interior/seating.js';
import { scienceSeat, SCIENCE_STATION } from '../src/cockpit/layout.js';

const DEG = 180 / Math.PI;
const g = buildShipGeometry().cockpit.seat;
const P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array;
const count = P.length / 3;
const untilt = ( v, a, psi ) => v.clone().applyQuaternion( new Quaternion().setFromAxisAngle( new Vector3( Math.cos( psi ), 0, - Math.sin( psi ) ), - a ) );

// the distinct tilts of each variant and where their vertices are
const groups = new Map();
for ( let i = 0; i < count; i ++ ) {

	const k = `${ Math.round( C[ i * 3 ] ) }|${ C[ i * 3 + 1 ].toFixed( 4 ) }|${ C[ i * 3 + 2 ].toFixed( 4 ) }`;
	if ( ! groups.has( k ) ) groups.set( k, [] );
	groups.get( k ).push( i );

}

// 1. every tilted group's flat faces come back axis aligned in the part's own frame ( what soft.js's soft_edge needs )
let tiltedGroups = 0;
for ( const [ k, idx ] of groups ) {

	const [ , a, psi ] = k.split( '|' ).map( Number );
	if ( ! a ) continue;
	tiltedGroups ++;
	let flat = 0, flatWorld = 0;
	for ( const i of idx ) {

		const n = new Vector3( N[ i * 3 ], N[ i * 3 + 1 ], N[ i * 3 + 2 ] );
		const l = untilt( n, a, psi );
		if ( Math.max( Math.abs( l.x ), Math.abs( l.y ), Math.abs( l.z ) ) > 0.9999 ) flat ++;
		if ( Math.max( Math.abs( n.x ), Math.abs( n.y ), Math.abs( n.z ) ) > 0.9999 ) flatWorld ++;

	}
	assert( flat > idx.length * 0.12 && flat > flatWorld * 2, `tilt ${ k }: the colour's tilt turns its flat faces upright ( ${ flat } / ${ idx.length } )` );

}
assert( tiltedGroups >= 8, 'pilot pan, back and head, science pan and back, lounge and bench pans and backs carry their tilt' );
console.log( `${ tiltedGroups } reclined part groups: flat faces come back axis aligned in their own frames` );

// 2. recline angles, from the colours themselves
const tiltsOf = ( variant, pred ) => [ ...new Set( [ ...groups.keys() ].filter( ( k ) => k.startsWith( variant + '|' ) ).filter( ( k ) => groups.get( k ).some( ( i ) => pred( P[ i * 3 ], P[ i * 3 + 2 ] ) ) ).map( ( k ) => Number( k.split( '|' )[ 1 ] ) ) ) ].sort( ( a, b ) => a - b );
const pilotAt = ( x, z ) => Math.abs( x ) < 0.7 && z > - 0.9 && z < 1.1;
const sci = SCIENCE_STATION.base, sciAt = ( x, z ) => Math.hypot( x - sci.x, z - sci.z ) < 0.8;
for ( const [ name, pred, lo, hi ] of [ [ 'pilot', pilotAt, 104, 110 ], [ 'science', sciAt, 100, 105 ] ] ) {

	const t = tiltsOf( 4, pred ).filter( ( a ) => a > 0 );
	assert( t.length >= 2, `${ name }: a raked pan and a reclined back` );
	const rake = t[ 0 ] * DEG, back = 90 + ( t[ t.length - 1 ] - t[ 0 ] ) * DEG;
	assert( rake >= 3 && rake <= 6, `${ name } pan rake ${ rake.toFixed( 1 ) } degrees` );
	assert( back >= lo && back <= hi, `${ name } back ${ back.toFixed( 1 ) } degrees from the pan` );
	console.log( `${ name } chair: pan raked ${ rake.toFixed( 1 ) } degrees, back ${ back.toFixed( 1 ) } degrees from the pan ( ${ ( t[ t.length - 1 ] * DEG ).toFixed( 1 ) } from vertical )` );

}
for ( let i = 0; i < SEATING_CUSHIONS.length; i += 2 ) {

	const pan = SEATING_CUSHIONS[ i ], back = SEATING_CUSHIONS[ i + 1 ];
	const rake = pan.a * DEG, angle = 90 + ( back.a - pan.a ) * DEG;
	assert( rake >= 3 && rake <= 6 && angle >= 100 && angle <= 110 && pan.psi === back.psi, `cushion pair ${ i / 2 }: rake ${ rake }, back ${ angle }` );

}
console.log( `${ SEATING_CUSHIONS.length / 2 } lounge and bench seats: pans raked, backs 100..110 degrees from them` );

// 3. the soft shader's cushion lookup ( soft_cushion ): every upholstery vertex lies on a box of its own tilt, in that box's frame
const sdBox = ( q, h ) => { const d = [ Math.abs( q.x ) - h[ 0 ], Math.abs( q.y ) - h[ 1 ], Math.abs( q.z ) - h[ 2 ] ]; return Math.hypot( ...d.map( ( v ) => Math.max( v, 0 ) ) ) + Math.min( Math.max( ...d ), 0 ); };
let lounge = 0;
for ( let i = 0; i < count; i ++ ) {

	if ( Math.round( C[ i * 3 ] ) !== 0 ) continue;
	lounge ++;
	const a = C[ i * 3 + 1 ], psi = C[ i * 3 + 2 ];
	const hull = new Vector3( P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ).add( SEAT );
	let best = Infinity;
	for ( const b of SEATING_CUSHIONS ) {

		if ( Math.abs( b.a - a ) > 0.002 || Math.abs( b.psi - psi ) > 0.002 ) continue;
		best = Math.min( best, Math.abs( sdBox( untilt( hull.clone().sub( new Vector3( ...b.c ) ), a, psi ), b.h ) ) );

	}
	assert( best < 0.01, `upholstery vertex ${ hull.toArray().map( ( v ) => v.toFixed( 3 ) ) } lies on its cushion box` );

}
assert( lounge > 0 );
console.log( `${ lounge } lounge and bench vertices sit on the cushion boxes soft_cushion looks up` );

// 4. nothing goes through the walls: lounge backs lean on the quilted bulkhead ( inner face x = -4.43 ), bench backs stay inboard
for ( const b of [ ...SEATING_CUSHIONS, ...SEATING_SHELLS ] ) {

	const q = new Quaternion().setFromAxisAngle( new Vector3( Math.cos( b.psi ), 0, - Math.sin( b.psi ) ), b.a );
	for ( const sx of [ - 1, 1 ] ) for ( const sy of [ - 1, 1 ] ) for ( const sz of [ - 1, 1 ] ) {

		const p = new Vector3( sx * b.h[ 0 ], sy * b.h[ 1 ], sz * b.h[ 2 ] ).applyQuaternion( q ).add( new Vector3( ...b.c ) );
		assert( Math.abs( p.x ) <= 4.435, `seat box corner ${ p.toArray() } stays inside the bulkhead` );
		assert( p.y >= - 0.95, 'and above the deck' );

	}

}
console.log( 'Lounge backs lean on the bulkhead without passing it; bench backs stand on their plinths' );

// 5. the seated eyes stay clear of their chairs: nothing of the seat mesh within 0.3 m of either eye
for ( const [ name, eye ] of [ [ 'pilot', new Vector3() ], [ 'science', scienceSeat().eye ] ] ) {

	let near = Infinity;
	for ( let i = 0; i < count; i ++ ) near = Math.min( near, eye.distanceTo( new Vector3( P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] ) ) );
	assert( near > 0.3, `${ name } eye clear of the seat ( ${ near.toFixed( 3 ) } m )` );
	console.log( `${ name } eye: nearest seat vertex ${ near.toFixed( 3 ) } m` );

}

// 6. the pilot chair stays inside its walking obstacle above the foot brace ( which runs under the console's own obstacle ) ( less the body radius ) and the helm's knee space ( z > -0.62 above
// y -0.85, behind -0.85 below it, eye space )
const ob = CABIN_WALK.obstacles[ 1 ], R = CABIN_WALK.radius; // the chair's box, grown by the body radius
for ( let i = 0; i < count; i ++ ) {

	const x = P[ i * 3 ], y = P[ i * 3 + 1 ], z = P[ i * 3 + 2 ];
	if ( ! pilotAt( x, z ) || y > 0.6 ) continue;
	if ( y > - 1.3 ) assert( x >= ob.min[ 0 ] && x <= ob.max[ 0 ] && z >= ob.min[ 2 ] - 0.02 && z <= ob.max[ 2 ] - R + 0.05, `pilot chair point ${ [ x, y, z ] } inside its obstacle ( the reclined back keeps the aisle behind it )` );
	assert( y > - 0.85 ? z > - 0.62 : z > - 0.85, `pilot chair point ${ [ x, y, z ] } clear of the console's knee space` );

}
console.log( 'Pilot chair stays inside its walk obstacle and clear of the helm knee space' );
