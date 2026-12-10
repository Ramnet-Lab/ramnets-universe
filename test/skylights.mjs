// Canopy skylight contracts ( src/ship/ShipGeometry.js SKYLIGHT ): node test/skylights.mjs
//   the curved panes lie on the dome and continue the windshield's mullions; the bridge and the hull carry the same glass;
//   from the pilot's seat nothing opaque stands between the eye and any skylight pane ( straight up included ); on the hull no
//   armour, practical or fitting covers the glass; the helm's overhead lamp hangs from the middle ring; the dome stays sealed.
import assert from 'node:assert/strict';
import { Vector3 } from '../src/engine/index.js';
import { buildShipGeometry, cockpitWindows, cockpitSkylights, SKYLIGHT, SEAT, DISC, CABIN_LIGHTS, CAB } from '../src/ship/ShipGeometry.js';
import { shipLabelGeometry } from '../src/ship/ShipLabels.js';

const ship = buildShipGeometry(), ck = ship.cockpit;
const DOME_R = DISC.cabinRadius * 0.88, domeY = ( r ) => CAB.ceil + 0.78 * ( 1 - ( r / DOME_R ) ** 2 );
const hullOf = ( p ) => p.clone().add( SEAT ); // eye-local to hull metres
const radius = ( h ) => Math.hypot( h.x - DISC.x, h.z - DISC.z ), angle = ( h ) => Math.atan2( h.x - DISC.x, - ( h.z - DISC.z ) );

// ---- shape: ten curved panes, on the dome, in the five forward sectors, seams on the windshield's mullion lines
const sky = cockpitSkylights();
assert.equal( sky.length, 10, 'five sectors, two rows' );
assert.equal( cockpitWindows().length, 25, 'the windshield band is unchanged' );
const band = new Set( cockpitWindows().map( ( w ) => w.index ) );
for ( const w of sky ) {
	assert( ! band.has( w.index ), 'skylight indices stay clear of the band' );
	for ( const p of w.pts ) {
		const h = hullOf( p ), r = radius( h );
		assert( Math.abs( h.y - domeY( r ) ) < 1e-6, 'skylight glass follows the dome' );
		assert( Math.abs( angle( h ) ) < SKYLIGHT.t && r > SKYLIGHT.rows[ 0 ] && r < SKYLIGHT.rows[ 2 ], 'inside the forward skylight sector' );
	}
	assert( w.normal.y < - 0.9, 'normals face into the cabin' );
}
const seg = Math.PI * 2 / DISC.segments;
for ( let k = 0; k <= SKYLIGHT.sectors; k ++ ) {
	const t = - SKYLIGHT.t + k * 2 * SKYLIGHT.t / SKYLIGHT.sectors, f = t / seg + 0.5;
	assert( Math.abs( f - Math.round( f ) ) < 1e-9, 'each skylight seam continues a windshield mullion' );
}
console.log( `Skylights: ${ sky.length } curved panes over ${ ( 2 * SKYLIGHT.t * 180 / Math.PI ).toFixed( 1 ) } degrees, r ${ SKYLIGHT.rows[ 0 ] } to ${ SKYLIGHT.rows[ 2 ] } m, seams on the mullions` );

// ---- triangles and a ray test
const tris = ( g ) => {
	const A = g.attributes.position.array, I = g.index ? g.index.array : null, n = I ? I.length : A.length / 3, out = [];
	for ( let t = 0; t < n; t += 3 ) {
		out.push( [ 0, 1, 2 ].map( ( k ) => { const i = ( I ? I[ t + k ] : t + k ) * 3; return new Vector3( A[ i ], A[ i + 1 ], A[ i + 2 ] ); } ) );
	}
	return out;
};
const e1 = new Vector3(), e2 = new Vector3(), pv = new Vector3(), tv = new Vector3(), qv = new Vector3();
const hit = ( o, d, [ a, b, c ] ) => { // Moller-Trumbore distance, or Infinity
	e1.subVectors( b, a ); e2.subVectors( c, a ); pv.crossVectors( d, e2 );
	const det = e1.dot( pv ); if ( Math.abs( det ) < 1e-12 ) return Infinity;
	tv.subVectors( o, a ); const u = tv.dot( pv ) / det; if ( u < 0 || u > 1 ) return Infinity;
	qv.crossVectors( tv, e1 ); const v = d.dot( qv ) / det; if ( v < 0 || u + v > 1 ) return Infinity;
	const t = e2.dot( qv ) / det; return t > 1e-4 ? t : Infinity;
};
const nearest = ( o, d, list ) => list.reduce( ( m, tr ) => Math.min( m, hit( o, d, tr ) ), Infinity );

// sample points across each pane's glass, eye-local: a 5 x 5 grid over its angle and radius, inside the rib inset
const samples = ( w ) => {
	const { rows, w: rib, t: half, sectors } = SKYLIGHT, out = [];
	const t0 = - half + w.sector * 2 * half / sectors, t1 = t0 + 2 * half / sectors, r0 = rows[ w.row ] + rib, r1 = rows[ w.row + 1 ] - rib;
	for ( let i = 0; i < 5; i ++ ) for ( let j = 0; j < 5; j ++ ) {
		const r = r0 + ( r1 - r0 ) * ( 0.15 + 0.175 * j ), t = t0 + rib / r + ( t1 - t0 - 2 * rib / r ) * ( 0.15 + 0.175 * i );
		out.push( new Vector3( DISC.x + r * Math.sin( t ), domeY( r ), DISC.z - r * Math.cos( t ) ).sub( SEAT ) );
	}
	return out;
};

// ---- the bridge and the hull carry the same glass
const glassIn = tris( ck.glass ), glassOut = tris( ship.glass ), key = ( p ) => p.toArray().map( ( x ) => x.toFixed( 4 ) ).join( ',' );
const outKeys = new Set( glassOut.flat().map( key ) );
const upper = glassIn.flat().filter( ( p ) => p.y + SEAT.y > CAB.ceil + 0.05 );
assert( upper.length > 0 && upper.every( ( p ) => outKeys.has( key( hullOf( p ) ) ) ), 'interior and exterior skylight glass share every vertex' );
for ( const w of sky ) for ( const s of samples( w ) ) {
	const d = s.clone().normalize(), t = nearest( new Vector3(), d, glassIn );
	assert( Math.abs( t - s.length() ) < 0.02, 'there is glass where the HUD loops say' );
}
console.log( 'The bridge and the hull share the skylight glass; the HUD loops match it' );

// ---- from the seat: nothing opaque between the eye and the glass, straight up included
// the chair counts only ahead of the eye: behind it, its headrest hides the crown row's aft edge, as a real one would
const solid = ( list ) => list.filter( Boolean ).flatMap( ( g ) => tris( g ) );
const opaque = solid( [ ck.frame, ck.wall, ck.dash, ck.lamps, ck.mars, ck.doors, ...Object.values( ck.cabin ), shipLabelGeometry( true ) ] ), chair = solid( [ ck.seat ] );
const eye = new Vector3();
let rays = 0, clear = 0;
for ( const w of sky ) {
	let open = 0;
	for ( const s of samples( w ) ) {
		const d = s.clone().normalize(), ok = nearest( eye, d, opaque ) > s.length() - 0.01 && ( s.z > 0 || nearest( eye, d, chair ) > s.length() );
		// the forward row is wholly in view; in the crown row the deep edge ribs may hide a strip at the far corners
		assert( ok || w.row === 0, `the seated sight line to skylight ${ w.index } is clear` );
		open += ok; rays ++;
	}
	assert( open >= 22, `skylight ${ w.index }: ${ open } of 25 sight lines clear` );
	clear += open;
}
{
	const up = new Vector3( 0, 1, 0 ), g = nearest( eye, up, glassIn );
	assert( Number.isFinite( g ) && nearest( eye, up, opaque ) > g, 'straight up from the seat is skylight glass' );
	const ahead = new Vector3( 0, Math.sin( 1.15 ), - Math.cos( 1.15 ) ), ga = nearest( eye, ahead, glassIn ); // 66 degrees up, ahead
	assert( Number.isFinite( ga ) && nearest( eye, ahead, opaque ) > ga, 'high ahead of the seat is skylight glass' );
}
console.log( `From the seat: ${ clear } of ${ rays } sight lines to the skylights are clear, straight up and high ahead are glass` );

// ---- the hull: no armour, practical or fitting over the glass; the shell stays closed round it
const outside = [ 'hull', 'armor', 'practicals', 'tiles', 'carbon', 'edge', 'metal' ].flatMap( ( k ) => tris( ship[ k ] ) );
// the pane grids, plus a 5 cm radial sweep down the middle of each sector ( hull courses are only 0.2 m wide ), clear of the
// exterior frame caps, which lap 12 mm over the glass edge
const sweep = ( w ) => {
	const { rows, w: rib, t: half, sectors } = SKYLIGHT, t = - half + ( w.sector + 0.5 ) * 2 * half / sectors, out = [];
	for ( let r = rows[ w.row ] + rib + 0.02; r < rows[ w.row + 1 ] - rib - 0.02; r += 0.05 ) out.push( new Vector3( DISC.x + r * Math.sin( t ), domeY( r ), DISC.z - r * Math.cos( t ) ).sub( SEAT ) );
	return out;
};
for ( const w of sky ) for ( const s of samples( w ).concat( sweep( w ) ) ) {
	const h = hullOf( s ), r = radius( h ), t = angle( h ), k = 1.56 * r / ( DOME_R * DOME_R );
	const n = new Vector3( k * Math.sin( t ), 1, - k * Math.cos( t ) ).normalize();
	assert( nearest( h.clone().addScaledVector( n, 0.002 ), n, outside ) > 3, `nothing on the hull covers skylight ${ w.index }` );
	assert( nearest( h.clone().addScaledVector( n, - 0.002 ), n.clone().negate(), outside ) > 2.5, 'no exterior surface under the glass' );
}
// sealed: rays up from the bridge deck meet the dome or the glass, never open sky
const shellIn = tris( ck.frame ).concat( glassIn );
for ( let x = - 9; x <= 9; x += 1.5 ) for ( let z = - 6.5; z <= 5; z += 1.5 ) {
	const o = new Vector3( x, CAB.floor + 0.5, z ).sub( SEAT );
	if ( Math.hypot( x - DISC.x, z - DISC.z ) > DOME_R - 0.3 ) continue;
	assert( Number.isFinite( nearest( o, new Vector3( 0, 1, 0 ), shellIn ) ), `the canopy is sealed above ( ${ x }, ${ z } )` );
}
console.log( 'Hull armour, practicals and fittings route round the skylights; the dome and glass stay sealed' );

// ---- the helm's overhead lamp hangs under the middle ring
const lamp = CABIN_LIGHTS.find( ( L ) => ! L.glow && ! L.wall && L.a[ 2 ] < 0 );
for ( const p of [ lamp.a, lamp.b ] ) {
	const h = new Vector3( ...p ), r = radius( h );
	assert( Math.abs( r - SKYLIGHT.rows[ 1 ] ) < SKYLIGHT.w, 'the lamp runs under the middle ring' );
	const under = domeY( r ) - SKYLIGHT.d - 0.012 - h.y;
	assert( under > 0.02 && under < 0.08, `the lamp housing meets the ring's underside ( ${ under.toFixed( 3 ) } m )` );
}
console.log( 'The helm lamp hangs from the skylights\' middle ring' );

// ---- the HUD's glass clip ( Cockpit.windowPolygon ): every loop stays near the page, and their nonzero union is where a sight
// line meets glass, from the seat and on foot, looking about and up. A skylight loop cut only at the near plane once projected
// to coordinates far off the page, wound against the rest, and cancelled the panes it overlapped.
{
	const { Cockpit } = await import( '../src/cockpit/Cockpit.js' );
	const { Quaternion, Euler } = await import( '../src/engine/index.js' );
	const glassAll = tris( ck.glass );
	const winding = ( loops, x, y ) => {
		let wn = 0;
		for ( const p of loops ) for ( let i = 0, j = p.length - 2; i < p.length; j = i, i += 2 ) {
			const x0 = p[ j ], y0 = p[ j + 1 ], x1 = p[ i ], y1 = p[ i + 1 ];
			const side = ( x1 - x0 ) * ( y - y0 ) - ( x - x0 ) * ( y1 - y0 );
			if ( y0 <= y ) { if ( y1 > y && side > 0 ) wn ++; } else if ( y1 <= y && side < 0 ) wn --;
		}
		return wn;
	};
	const poses = [];
	for ( const yaw of [ - 1.2, - 0.5, 0, 0.6, 1.3 ] ) for ( const pitch of [ - 0.2, 0.4, 0.9, 1.3 ] ) poses.push( { eye: [ 0, 0, 0 ], yaw, pitch } );
	for ( const e of [ [ 0, 0.94, - 3 ], [ - 2, 0.94, 2.5 ], [ 4.5, 0.94, - 1 ], [ 0, 0.94, 1.5 ] ] ) for ( const yaw of [ 0, 1.6, 3.1 ] ) for ( const pitch of [ 0.2, 0.8 ] ) poses.push( { eye: e, yaw, pitch } );
	let px = 0, bad = 0;
	for ( const [ W, H, fov ] of [ [ 1440, 900, 60 ], [ 390, 844, 75 ] ] ) for ( const P of poses ) {
		const view = { headQuat: new Quaternion().setFromEuler( new Euler( P.pitch, P.yaw, 0, 'YXZ' ) ), eye: new Vector3( ...P.eye ), _clipPlanes: Cockpit.prototype._clipPlanes };
		const loops = Cockpit.prototype.windowPolygon.call( view, W, H, fov );
		for ( const l of loops ) for ( let i = 0; i < l.length; i ++ ) {
			const half = ( i % 2 ? H : W ) / 2;
			assert( Math.abs( l[ i ] - half ) < 1.6 * half, `a window loop stays near the page ( ${ l[ i ].toFixed( 0 ) } )` );
		}
		const f = ( H / 2 ) / Math.tan( fov * Math.PI / 360 );
		for ( let gx = 0.5; gx < 24; gx ++ ) for ( let gy = 0.5; gy < 16; gy ++ ) {
			const x = gx / 24 * W, y = gy / 16 * H;
			const d = new Vector3( ( x - W / 2 ) / f, - ( y - H / 2 ) / f, - 1 ).applyQuaternion( view.headQuat ).normalize();
			const glass = Number.isFinite( nearest( view.eye, d, glassAll ) ), clip = winding( loops, x, y ) !== 0;
			px ++; if ( glass !== clip ) bad ++;
		}
	}
	assert( bad / px < 0.01, `the HUD clip matches the glass ( ${ bad } of ${ px } samples differ )` );
	console.log( `HUD glass clip: ${ poses.length * 2 } head poses, loops near the page, union matches the glass ( ${ bad } of ${ px } samples differ, at edges )` );
}
