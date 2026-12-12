// Standalone checks of the two outboard rooms in hull metres. Run with node test/rooms-furniture.mjs.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from '../src/engine/index.js';
import { CAB } from '../src/ship/ShipGeometry.js';
import { QUARTERS, RUG, TV_PICTURE, buildQuarters } from '../src/ship/interior/quarters.js';
import { MESS, buildMess } from '../src/ship/interior/mess.js';

const V3 = ( x, y, z ) => new Vector3( x, y, z );
const cuts = ( length, cell ) => Math.max( 1, Math.ceil( length / cell ) );
const faces = ( [ x, y, z ] ) => 4 * ( x * y + y * z + z * x );
const eps = 1e-6, radius = 11.77, shoulder = 0.23;

// Count the same cells as ShipGeometry.Mesher. The eight corners of an uncut box enclose every cut bevel vertex.
class CountingMesher {

	triangles = 0;
	points = [];

	corners( c, h, q = new Quaternion() ) {

		for ( const i of [ -1, 1 ] ) for ( const j of [ -1, 1 ] ) for ( const k of [ -1, 1 ] )
			this.points.push( V3( i * h[ 0 ], j * h[ 1 ], k * h[ 2 ] ).applyQuaternion( q ).add( c ) );

	}
	box( c, ...h ) {

		this.corners( c, h );
		this.triangles += faces( h.map( d => cuts( 2 * d, 9 ) ) );

	}
	bevelBox( c, hx, hy, hz, r = 0.12 ) {

		this.tiltedBevelBox( { c: c.toArray(), h: [ hx, hy, hz ], r, a: 0, psi: 0 } );

	}
	tiltedBevelBox( { c, h, r, a, psi } ) {

		this.corners( V3( ...c ), h, new Quaternion().setFromAxisAngle( V3( Math.cos( psi ), 0, -Math.sin( psi ) ), a ) );
		r = Math.min( r, 0.4 * Math.min( ...h ) );
		const spans = h.map( d => cuts( 2 * ( d - r ), 2 ) );
		this.triangles += faces( spans );
		if ( r > 0 ) this.triangles += 8 + 8 * cuts( Math.SQRT2 * r, 2 ) * spans.reduce( ( sum, n ) => sum + n );

	}
	quad( a, b, c, d, hint, cell = 0.8 ) {

		this.points.push( a, b, c, d );
		this.triangles += 2 * cuts( Math.max( a.distanceTo( b ), c.distanceTo( d ) ), cell )
			* cuts( Math.max( a.distanceTo( d ), b.distanceTo( c ) ), cell );

	}
	poly( points ) {

		this.points.push( ...points );
		this.triangles += points.length - 2;

	}

}

function beam( m, a, b, r ) {

	const axis = b.clone().sub( a ).normalize();
	const u = axis.clone().cross( Math.abs( axis.y ) > 0.95 ? V3( 1, 0, 0 ) : V3( 0, 1, 0 ) ).normalize().multiplyScalar( r );
	const v = axis.clone().cross( u ).normalize().multiplyScalar( r );
	const ring = p => [ p.clone().add( u ).add( v ), p.clone().sub( u ).add( v ), p.clone().sub( u ).sub( v ), p.clone().add( u ).sub( v ) ];
	const lo = ring( a ), hi = ring( b );
	m.poly( lo );
	m.poly( hi );
	for ( let i = 0; i < 4; i ++ ) m.quad( lo[ i ], lo[ ( i + 1 ) % 4 ], hi[ ( i + 1 ) % 4 ], hi[ i ], null, 4 );

}

const rooms = [
	{
		name: 'Quarters', spec: QUARTERS, build: buildQuarters, rect: [ -12.5, 5.8, -4.6, 15.4 ],
		opening: [ 12.4, 13.6 ], approach: [ -6.15, 12.2, -4.6, 13.8 ],
		route: [ [ -4.6, 13 ], [ -6.5, 13 ], [ -6.5, 8.75 ], [ -9.0, 8.75 ] ],
	},
	{
		name: 'Mess', spec: MESS, build: buildMess, rect: [ 4.6, 5.8, 12.5, 15.4 ],
		opening: [ 13.86, 14.95 ], approach: [ 4.6, 13.86, 6.15, 14.95 ],
		route: [ [ 4.6, 14.40 ], [ 4.96, 14.40 ], [ 5.35, 13.50 ], [ 6.18, 12.79 ], [ 7.96, 11.66 ],
			[ 7.96, 9.12 ], [ 7.66, 9.12 ], [ 7.66, 6.48 ] ],
	},
];

const inside = ( [ x0, z0, x1, z1 ], x, z, margin = 0 ) =>
	x >= x0 + margin - eps && x <= x1 - margin + eps && z >= z0 + margin - eps && z <= z1 - margin + eps;
const overlaps = ( a, b ) => a[ 0 ] < b[ 2 ] && b[ 0 ] < a[ 2 ] && a[ 1 ] < b[ 3 ] && b[ 1 ] < a[ 3 ];

for ( const { name, spec, build, rect, opening, approach, route } of rooms ) {

	const meshers = Object.fromEntries( [ 'frame', 'wall', 'lamps', 'lights', 'soft', 'rug' ].map( k => [ k, new CountingMesher() ] ) );
	const furnishings = [];
	const uph = ( variant, b ) => {

		// The rug is walked on: it stays in the room but needs no walk box.
		( variant === 10 ? meshers.rug : meshers.soft ).tiltedBevelBox( b );
		furnishings.push( { variant, ...b } );

	};
	// Smooth upholstery a room builds itself ( vertices and normals straight into the variant's mesh ).
	const smooth = new Map(), uphMesh = variant => smooth.get( variant ) ?? smooth.set( variant, { p: [], n: [] } ).get( variant );
	build( { ...meshers, uph, uphMesh, beam, V3, CAB } );
	for ( const [ variant, { p, n } ] of smooth ) {

		assert( p.length % 9 === 0 && p.length === n.length, `${ name } smooth mesh ${ variant } holds whole triangles with a normal per vertex` );
		meshers.soft.triangles += p.length / 9;
		for ( let i = 0; i < p.length; i += 3 ) {

			assert( Math.abs( Math.hypot( n[ i ], n[ i + 1 ], n[ i + 2 ] ) - 1 ) < 1e-6, `${ name } smooth normals are unit length` );
			// a soft sack may settle a centimetre into the deck
			meshers.soft.points.push( V3( p[ i ], Math.max( p[ i + 1 ], CAB.floor ), p[ i + 2 ] ) );
			assert( p[ i + 1 ] >= CAB.floor - 0.012, `${ name } smooth upholstery sinks no more than 1 cm into the deck` );

		}

	}
	const triangles = Object.values( meshers ).reduce( ( n, m ) => n + m.triangles, 0 );
	assert( triangles > 0 && triangles < 8000, `${ name } uses ${ triangles } triangles` );
	const inRoom = ( x, z ) => inside( rect, x, z ) && Math.hypot( x, z - 3.8 ) <= radius + eps;

	for ( const box of spec.walk ) {

		const [ x0, z0, x1, z1 ] = box;
		assert( x0 < x1 && z0 < z1, `${ name } walk box is ordered` );
		for ( const x of [ x0, x1 ] ) for ( const z of [ z0, z1 ] ) assert( inRoom( x, z ), `${ name } walk box at ${ [ x, z ] } leaves the hull or room` );
		assert( !overlaps( box, approach ), `${ name } obstructs its door approach` );

	}
	for ( const [ key, m ] of Object.entries( meshers ) ) for ( const { x, y, z } of m.points ) {

		const r = Math.hypot( x, z - 3.8 ), dome = CAB.halfW * 0.88;
		const roof = r <= dome ? CAB.ceil + 0.78 * ( 1 - ( r / dome ) ** 2 )
			: CAB.ceil - ( r - dome ) * ( CAB.ceil + 0.12 ) / ( CAB.halfW - dome );
		assert( inRoom( x, z ) && y >= CAB.floor - eps && y <= roof + eps, `${ name } furniture at ${ [ x, y, z ] } leaves the room` );
		// A walk box cut at one of the room's walls needs no shoulder clearance on that side.
		const covers = b => b.every( ( v, i ) => {

			const at = i % 2 ? z : x, wall = Math.abs( v - rect[ i ] ) < eps, m = wall ? 0 : shoulder;
			return i < 2 ? at >= v + m - eps : at <= v - m + eps;

		} );
		if ( key !== 'rug' ) assert( spec.walk.some( covers ), `${ name } walk boxes miss furniture at ${ [ x, z ] } or its shoulder clearance` );

	}
	for ( const { a, b, col, k } of spec.lights ) {

		for ( const p of [ a, b ] ) assert( p.every( Number.isFinite ) && inRoom( p[ 0 ], p[ 2 ] ), `${ name } light stays inside` );
		assert( col.length === 3 && col.every( Number.isFinite ) && k > 0, `${ name } light has colour and strength` );

	}

	// The expanded segment bounds cover the whole metre-wide aisle, including the inside of every turn.
	// The arch starts in the splice from the round deck to the vestibule. The full aisle fits the circle once it turns forward.
	assert( route[ 0 ][ 1 ] - 0.5 >= opening[ 0 ] && route[ 0 ][ 1 ] + 0.5 <= opening[ 1 ], `${ name } route fits the opening` );
	for ( const [ i, [ x, z ] ] of route.entries() ) {

		assert( inRoom( x, z ), `${ name } route leaves walkable deck` );
		if ( i === 0 ) continue;
		if ( z < 13.86 ) assert( Math.hypot( x, z - 3.8 ) + 0.5 <= radius, `${ name } aisle reaches the curved rim` );
		const [ px, pz ] = route[ i - 1 ];
		const aisle = [ Math.min( x, px ) - 0.5, Math.min( z, pz ) - 0.5, Math.max( x, px ) + 0.5, Math.max( z, pz ) + 0.5 ];
		assert( spec.walk.every( b => !overlaps( b, aisle ) ), `${ name } loses its 1 m aisle at ${ [ x, z ] }` );

	}
	const berths = furnishings.filter( ( { variant, h: [ hx, hy, hz ] } ) =>
		variant === 2 && Math.max( hx, hz ) >= 0.95 && Math.min( hx, hz ) >= 0.4 && hy >= 0.06 );
	const seats = furnishings.filter( ( { variant, h: [ hx, hy, hz ] } ) =>
		( variant === 0 || variant === 9 ) && hx >= 0.20 && hz >= 0.20 && hy >= 0.045 && hy <= 0.10 );
	const quarters = spec === QUARTERS, places = quarters ? berths : seats;
	const count = new Set( places.map( b => b.c.join() ) ).size;
	assert( count >= ( quarters ? 4 : 12 ), `${ name } has enough distinct upholstered places` );
	if ( quarters ) {

		assert( count >= 6, 'three two-tier bunks give six berths' );
		// Pillow ends to the forward bulkhead, side by side, with walkways of at least 0.8 m between the frames.
		// Their walk boxes reach the bulkhead ( cut there ), so the frames stand within a shoulder's width of it.
		const frames = spec.walk.slice( 0, 3 ).map( ( [ x0, z0, x1, z1 ] ) => [ x0 + shoulder, z0, x1 - shoulder, z1 - shoulder ] )
			.sort( ( a, b ) => a[ 0 ] - b[ 0 ] );
		for ( const [ , z0, , z1 ] of frames ) assert( z0 < 5.8 + eps && z1 - z0 > 2, 'each bunk stands end-on to the forward bulkhead' );
		for ( let i = 1; i < 3; i ++ ) assert( frames[ i ][ 0 ] - frames[ i - 1 ][ 2 ] >= 0.8, `walkway ${ i } is at least 0.8 m wide` );
		const rugs = furnishings.filter( b => b.variant === 10 );
		assert( rugs.length === 1, 'one throw rug' );
		const [ { c, h } ] = rugs;
		assert( Math.abs( c[ 0 ] - RUG.x ) < eps && Math.abs( c[ 2 ] - RUG.z ) < eps && Math.abs( h[ 0 ] - RUG.hx ) < eps && Math.abs( h[ 2 ] - RUG.hz ) < eps,
			'the rug lies on the exported RUG rectangle' );
		assert( 2 * h[ 1 ] >= 0.008 && 2 * h[ 1 ] <= 0.010 && Math.abs( c[ 1 ] - h[ 1 ] - CAB.floor ) < eps, 'the rug is 8 to 10 mm thick, on the deck' );
		const bean = smooth.get( 11 );
		assert( bean && bean.p.length / 9 >= 300, 'a bean bag, one smooth sack' );
		const top = Math.max( ...bean.p.filter( ( v, i ) => i % 3 === 1 ) );
		assert( top - CAB.floor > 0.6 && top - CAB.floor < 0.8, `the bean bag's back stands about 0.7 m tall ( ${ ( top - CAB.floor ).toFixed( 2 ) } )` );
		assert( furnishings.filter( b => b.variant === 12 ).length >= 3 && furnishings.some( b => b.variant === 13 ), 'the games console, its controller and the screen' );
		assert( TV_PICTURE.length > 20 && TV_PICTURE.every( t => t.p.flat().every( Number.isFinite ) && t.c.flat().every( v => v >= 0 && v <= 2 ) ),
			'the TV picture is a set of coloured triangles' );
		for ( const { p } of TV_PICTURE ) {

			// n is minus the x component of the face normal: positive faces -x, into the room
			const [ a, b, c ] = p, n = ( b[ 2 ] - a[ 2 ] ) * ( c[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( c[ 2 ] - a[ 2 ] );
			assert( n > 0 && p.every( q => q[ 0 ] > -5.1 && q[ 0 ] < -4.67 && inRoom( q[ 0 ], q[ 2 ] ) ), 'the picture faces into the room, on the inboard wall' );

		}

		for ( const { c: [ x, y, z ], h } of berths ) {

			assert( furnishings.some( b => b.variant === 1 && b.c[ 1 ] > y && b.c[ 1 ] < y + 0.2 &&
				Math.abs( b.c[ 0 ] - x ) < h[ 0 ] && Math.abs( b.c[ 2 ] - z ) < h[ 2 ] ), 'a blanket lies on each berth' );
			assert( spec.lights.some( l => Math.hypot( l.a[ 0 ] - x, l.a[ 2 ] - z ) < 1.15 &&
				l.a[ 1 ] > y && l.a[ 1 ] < y + 0.65 ), 'a reading lamp serves each berth' );

		}

	} else {

		assert( furnishings.some( b => b.variant === 7 && Math.max( ...b.h ) > 1 ), 'the galley has a solid-surface counter' );
		assert( spec.lights.filter( l => l.a[ 1 ] > 1 && l.col[ 0 ] > l.col[ 2 ] ).length >= 2, 'warm pendants hang over the tables' );

	}
	console.log( `${ name }: ${ count } ${ quarters ? 'berths' : 'seats' }, ${ triangles } triangles, hull, door and 1 m aisle clear` );

}
