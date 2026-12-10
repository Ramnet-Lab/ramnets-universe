import { BufferGeometry, Float32BufferAttribute, Vector3, Mesh } from '../engine/index.js';
import { STATIONS, stationPose, stationQuads, CABIN_PRACTICALS, DEG } from './layout.js';
import { CABIN_WALK } from '../ship/ShipGeometry.js';
import { cabinMaterial } from '../ship/ShipMaterials.js';
import { propLedMaterial } from '../ship/BridgeProps.js';
import { logVisit } from './stations/data.js';

// The crew stations: one continuous desk round the aft half of the bridge ( layout STATIONS ), and the working positions along it.
// Each side leaves the door frame along the aft bulkhead as a standing-height workstation, turns the corner on a fillet and runs
// forward along the glass as a low console under the sill. Its cross-section is swept along that path and eased between the two
// heights through the corner, so it reads as one sculpted piece: a toe kick with an amber floor wash, a white ceramic front, a steel
// nosing over a cyan keyline that runs the whole length, a graphite work top and a raised cable spine at the back.
// Along it: four bulkhead positions ( a crew stool, a monitor on the bulkhead, a lit control pad inlaid in the desk ) and a standing
// position at the starboard glass with its screen laid back into the desk.
//
// Two static meshes, two draws ( the desk, stools and housings in cabinMaterial( 'props' ); the keylines, pads and light bars in the
// props' emitter material ), plus one screen quad per position once someone comes near ( src/cockpit/stations: the screens'
// painters ). The walk boxes and four task lights join CABIN_WALK and CABIN_PRACTICALS when this module loads.
//
//   const crew = new CrewStations( cockpit )   in the Cockpit's constructor: adds the meshes
//   crew.setApp( app )                         the screens' data source ( read-only, plus its public course / select calls )
//   crew.frame( dt )                           per cockpit frame: mounts the screens on the first approach, runs the near ones, logs
//                                              the systems entered ( stations/data.js missionLog )
//   crew.seatNear( feet ) -> station | null    the position F sits at, on foot within STATIONS.sitR of it
//   crew.isNear( key )                         its screen runs ( seated there, or on foot within STATIONS.nearR )

const S = STATIONS, F = S.floor, V = ( x, y, z ) => new Vector3( x, y, z );
const SEAT = V( ...S.seat );

// palette ids ( ShipMaterials PROP_PALETTE )
const ORANGE = 1, GRAPHITE = 2, WHITE = 5, BLUE = 6, GLASS = 7, STEEL = 8, RUBBER = 11, TEAL = 12;
// emitter colours, linear ( a negative colour blinks, uv.x its phase )
const L_CYAN = [ 0.12, 0.75, 1.25 ], L_AMBER = [ 1.1, 0.42, 0.05 ], L_WARM = [ 1.6, 1.25, 0.9 ], L_PAD = [ 0.1, 0.55, 0.9 ], L_GREEN = [ 0.2, 1.3, 0.4 ];

class Mesher {

	constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; this.pal = 0; this.phase = 0; }

	vert( p, n ) {

		this.p.push( p.x, p.y, p.z ); this.n.push( n.x, n.y, n.z );
		if ( Array.isArray( this.pal ) ) this.c.push( ...this.pal ); else this.c.push( 0, this.pal, 0 );
		this.uv.push( this.phase, 0 );

	}

	// flat triangle facing away from h ( a point inside ) or along h.n
	tri( a, b, c, h ) {

		const n = new Vector3().crossVectors( b.clone().sub( a ), c.clone().sub( a ) );
		if ( n.lengthSq() < 1e-16 ) return;
		n.normalize();
		const mid = a.clone().add( b ).add( c ).multiplyScalar( 1 / 3 );
		if ( ( h.isVector3 ? n.dot( mid.sub( h ) ) : n.dot( h.n ) ) < 0 ) { n.negate(); [ b, c ] = [ c, b ]; }
		this.vert( a, n ); this.vert( b, n ); this.vert( c, n );

	}

	quad( a, b, c, d, h ) { this.tri( a, b, c, h ); this.tri( a, c, d, h ); }

	// smooth triangle, wound to face its normals
	stri( a, b, c, na, nb, nc ) {

		const n = new Vector3().crossVectors( b.clone().sub( a ), c.clone().sub( a ) );
		if ( n.lengthSq() < 1e-16 ) return;
		if ( n.dot( na.clone().add( nb ).add( nc ) ) < 0 ) { [ b, c ] = [ c, b ]; [ nb, nc ] = [ nc, nb ]; }
		this.vert( a, na ); this.vert( b, nb ); this.vert( c, nc );

	}

	// a box in a frame: centre c, axes ax ay az ( unit ), half sizes
	obox( c, ax, ay, az, hx, hy, hz ) {

		const P = ( x, y, z ) => c.clone().addScaledVector( ax, x * hx ).addScaledVector( ay, y * hy ).addScaledVector( az, z * hz );
		const faces = [ [ 0, 1, 2 ], [ 1, 2, 0 ], [ 2, 0, 1 ] ];
		for ( const [ k, i, j ] of faces ) for ( const s of [ - 1, 1 ] ) {

			const q = ( a, b ) => { const t = [ 0, 0, 0 ]; t[ k ] = s; t[ i ] = a; t[ j ] = b; return P( ...t ); };
			this.quad( q( - 1, - 1 ), q( 1, - 1 ), q( 1, 1 ), q( - 1, 1 ), c );

		}

	}

	box( c, hx, hy, hz ) { this.obox( c, V( 1, 0, 0 ), V( 0, 1, 0 ), V( 0, 0, 1 ), hx, hy, hz ); }

	// a vertical frustum: centre of its base c, radii r0 ( bottom ) r1 ( top ), height h, smooth sides, flat caps
	cyl( c, r0, r1, h, seg = 16, caps = true ) {

		const slope = ( r0 - r1 ) / h;
		for ( let i = 0; i < seg; i ++ ) {

			const a0 = i / seg * Math.PI * 2, a1 = ( i + 1 ) / seg * Math.PI * 2;
			const d0 = V( Math.cos( a0 ), 0, Math.sin( a0 ) ), d1 = V( Math.cos( a1 ), 0, Math.sin( a1 ) );
			const n0 = d0.clone().setY( slope ).normalize(), n1 = d1.clone().setY( slope ).normalize();
			const b0 = c.clone().addScaledVector( d0, r0 ), b1 = c.clone().addScaledVector( d1, r0 );
			const t0 = c.clone().addScaledVector( d0, r1 ).setY( c.y + h ), t1 = c.clone().addScaledVector( d1, r1 ).setY( c.y + h );
			this.stri( b0, b1, t1, n0, n1, n1 ); this.stri( b0, t1, t0, n0, n1, n0 );
			if ( caps ) {

				this.tri( c.clone().setY( c.y + h ), t0, t1, { n: V( 0, 1, 0 ) } );
				if ( r0 > 0.001 ) this.tri( c.clone(), b0, b1, { n: V( 0, - 1, 0 ) } );

			}

		}

	}

	get triangles() { return this.p.length / 9; }

	// hull metres to the eye frame
	geometry() {

		const g = new BufferGeometry(), p = new Float32Array( this.p );
		for ( let i = 0; i < p.length; i += 3 ) { p[ i ] -= SEAT.x; p[ i + 1 ] -= SEAT.y; p[ i + 2 ] -= SEAT.z; }
		g.setAttribute( 'position', new Float32BufferAttribute( p, 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( this.n ), 3 ) );
		g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( this.uv ), 2 ) );
		g.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( this.c ), 3 ) );
		g.setAttribute( 'aSpin', new Float32BufferAttribute( new Float32Array( this.p.length / 3 * 4 ), 4 ) );
		g.userData.keepUV = true;
		return g;

	}

}

// ---- the desk's path: per side ( sx ), points along the front edge from the door end forward, each with its outward normal ( toward
// the bulkhead or the glass, unit, plan ) and its mix between the bulkhead section ( 0 ) and the glass section ( 1 )
export function deskPath( sx ) {

	const D = S.desk, [ ox, oz ] = S.centre, z0 = D.front, rho = D.fillet, R = D.r;
	const cz = z0 - rho, cx = Math.sqrt( ( R - rho ) ** 2 - ( cz - oz ) ** 2 ); // the fillet's centre ( starboard ), internally tangent
	const out = [];
	const push = ( x, z, nx, nz, s ) => out.push( { p: V( sx * x, F, z ), n: V( sx * nx, 0, nz ), s } );
	// along the bulkhead, a point every ~1.2 m ( the light's falloff reads better with a few )
	const nLine = Math.max( 2, Math.ceil( ( cx - D.x0 ) / 1.2 ) );
	for ( let i = 0; i < nLine; i ++ ) push( D.x0 + ( cx - D.x0 ) * i / nLine, z0, 0, 1, 0 );
	// the fillet: the normal turns from +z to the circle's radial
	const a0 = Math.PI / 2, a1 = Math.atan2( cz - oz, cx - ox ), nF = 12;
	for ( let i = 0; i <= nF; i ++ ) {

		const k = i / nF, a = a0 + ( a1 - a0 ) * k, nx = Math.cos( a ), nz = Math.sin( a );
		push( cx + rho * nx, cz + rho * nz, nx, nz, k * k * ( 3 - 2 * k ) );

	}

	// along the glass: ring angle t ( from the bow, + starboard ), from the fillet's tangent point forward to endDeg
	const t1 = Math.atan2( cx - ox, - ( cz - oz ) ), t2 = D.endDeg * DEG, nA = Math.max( 2, Math.ceil( ( t1 - t2 ) / ( 2 * DEG ) ) );
	for ( let i = 1; i <= nA; i ++ ) {

		const t = t1 + ( t2 - t1 ) * i / nA;
		push( ox + R * Math.sin( t ), oz - R * Math.cos( t ), Math.sin( t ), - Math.cos( t ), 1 );

	}

	return out;

}

// the desk's cross-section at mix s: [ d ( outward from the front edge ), y ( over the floor ), palette ] from the floor at the toe kick,
// up the front, over the nosing and the top, to the spine at the back. A segment takes the palette of its first point.
// the desk's depth at mix s: deeper through the corner, so its back reaches into the angle of the bulkhead and the glass
export const deskDepth = ( s ) => S.desk.aftDepth + ( S.desk.sideDepth - S.desk.aftDepth ) * s + 0.55 * Math.sin( Math.PI * s );

// the backsplash over the desk's back edge along the bulkhead ( a solid wall: nothing to keep under the sill ), easing out through the
// corner before the glass ( never quite zero, so the profile keeps its faces )
const splash = ( s ) => 0.004 + S.desk.splash * Math.max( 0, 1 - s / 0.4 ) ** 2;

function profile( s ) {

	const D = S.desk, T = D.aftTop + ( D.sideTop - D.aftTop ) * s, B = deskDepth( s );
	const spine = 0.1 - 0.04 * s, up = splash( s );
	return [
		[ 0.13, 0, RUBBER ], [ 0.13, 0.09, GRAPHITE ], [ 0.04, 0.09, GRAPHITE ], [ 0, 0.14, WHITE ], [ 0, T - 0.1, STEEL ],
		[ - 0.03, T - 0.075, STEEL ], [ - 0.03, T - 0.03, STEEL ], [ - 0.008, T, GRAPHITE ], [ B - 0.2, T, GRAPHITE ],
		[ B - 0.15, T + spine, TEAL ], [ B - 0.07, T + spine, GRAPHITE ], [ B - 0.07, T + spine + up, WHITE ], [ B, T + spine + up, GRAPHITE ],
	];

}

// the keyline under the nosing and the toe kick wash: [ d, y0, y1 ] at mix s, emitters
const KEYLINE = ( s ) => { const T = S.desk.aftTop + ( S.desk.sideTop - S.desk.aftTop ) * s; return [ - 0.031, T - 0.07, T - 0.058 ]; };
const KICK = [ 0.125, 0.01, 0.035 ];
const SPLASH = ( s ) => { const D = S.desk, T = D.aftTop + ( D.sideTop - D.aftTop ) * s, y = T + 0.1 - 0.04 * s + splash( s ); return [ deskDepth( s ) - 0.071, y - 0.035, y - 0.02 ]; };

function sweep( m, led, path ) {

	const up = V( 0, 1, 0 );
	const rows = path.map( ( q ) => ( { q, pr: profile( q.s ) } ) );
	const at = ( q, d, y ) => q.p.clone().addScaledVector( q.n, d ).setY( F + y );
	for ( let i = 0; i + 1 < rows.length; i ++ ) {

		const A = rows[ i ], B = rows[ i + 1 ];
		for ( let j = 0; j + 1 < A.pr.length; j ++ ) {

			const [ da0, ya0, pal ] = A.pr[ j ], [ da1, ya1 ] = A.pr[ j + 1 ], [ db0, yb0 ] = B.pr[ j ], [ db1, yb1 ] = B.pr[ j + 1 ];
			// the segment's normal in each row's ( n, up ) plane: ( -dy, dd )
			const nA = A.q.n.clone().multiplyScalar( - ( ya1 - ya0 ) ).addScaledVector( up, da1 - da0 ).normalize();
			const nB = B.q.n.clone().multiplyScalar( - ( yb1 - yb0 ) ).addScaledVector( up, db1 - db0 ).normalize();
			m.pal = pal;
			const a0 = at( A.q, da0, ya0 ), a1 = at( A.q, da1, ya1 ), b0 = at( B.q, db0, yb0 ), b1 = at( B.q, db1, yb1 );
			m.stri( a0, b0, b1, nA, nB, nB ); m.stri( a0, b1, a1, nA, nB, nA );

		}

		// the emitters: the keyline faces the room and a little down, the wash faces the room at the floor
		for ( const [ band, col ] of [ [ KEYLINE, L_CYAN ], [ () => KICK, L_AMBER ], [ SPLASH, L_CYAN ] ] ) {

			const [ da, y0a, y1a ] = band( A.q.s ), [ db, y0b, y1b ] = band( B.q.s );
			if ( band === SPLASH && A.q.s >= 0.4 ) continue; // the backsplash's strip ends with it
			led.pal = col;
			led.quad( at( A.q, da, y0a ), at( B.q, db, y0b ), at( B.q, db, y1b ), at( A.q, da, y1a ), { n: A.q.n.clone().negate() } );

		}

	}

	// end caps: a fan from inside the section
	for ( const i of [ 0, rows.length - 1 ] ) {

		const { q, pr } = rows[ i ], k = i ? rows.length - 2 : 1, along = rows[ k ].q.p.clone().sub( q.p ).normalize().multiplyScalar( - 1 );
		const last = pr[ pr.length - 1 ], hub = at( q, last[ 0 ] - 0.05, ( pr[ 8 ][ 1 ] ) * 0.5 );
		m.pal = WHITE;
		for ( let j = 0; j + 1 < pr.length; j ++ ) m.tri( hub, at( q, pr[ j ][ 0 ], pr[ j ][ 1 ] ), at( q, pr[ j + 1 ][ 0 ], pr[ j + 1 ][ 1 ] ), { n: along } );
		m.tri( hub, at( q, last[ 0 ], last[ 1 ] ), at( q, last[ 0 ], 0 ), { n: along } );
		m.tri( hub, at( q, last[ 0 ], 0 ), at( q, pr[ 0 ][ 0 ], 0 ), { n: along } );

	}

}

// a crew stool: a five-star steel base on a column, a padded seat and a low curved back ( facing +z, at the swivel point c )
function stool( m, c, yaw ) {

	const fwd = V( Math.sin( yaw ), 0, Math.cos( yaw ) ), side = V( Math.cos( yaw ), 0, - Math.sin( yaw ) ), up = V( 0, 1, 0 );
	m.pal = STEEL;
	for ( let i = 0; i < 5; i ++ ) {

		const a = i / 5 * Math.PI * 2 + 0.3, d = V( Math.cos( a ), 0, Math.sin( a ) ), q = V( - d.z, 0, d.x );
		m.obox( c.clone().addScaledVector( d, 0.15 ).setY( F + 0.045 ), d, up, q, 0.15, 0.022, 0.022 );
		m.pal = RUBBER; m.cyl( c.clone().addScaledVector( d, 0.29 ).setY( F ), 0.025, 0.025, 0.03, 8 ); m.pal = STEEL;

	}

	m.cyl( c.clone().setY( F + 0.06 ), 0.045, 0.045, 0.06, 12 );
	m.cyl( c.clone().setY( F + 0.12 ), 0.028, 0.028, 0.5, 12 );
	m.pal = GRAPHITE; m.cyl( c.clone().setY( F + 0.6 ), 0.2, 0.2, 0.03, 20 );
	m.pal = BLUE; m.cyl( c.clone().setY( F + 0.63 ), 0.2, 0.19, 0.07, 20 );
	// the back: a curved shell behind the seat, on a steel spine
	m.pal = STEEL;
	const sp = c.clone().addScaledVector( fwd, - 0.19 );
	m.obox( sp.clone().setY( F + 0.78 ), side, up, fwd, 0.02, 0.1, 0.012 );
	m.pal = BLUE;
	const seg = 8;
	for ( let i = 0; i < seg; i ++ ) {

		const a0 = ( i / seg - 0.5 ) * 1.6, a1 = ( ( i + 1 ) / seg - 0.5 ) * 1.6;
		const p = ( a, r, y ) => c.clone().addScaledVector( fwd, - Math.cos( a ) * r ).addScaledVector( side, Math.sin( a ) * r ).setY( F + y );
		const n = ( a ) => fwd.clone().multiplyScalar( Math.cos( a ) ).addScaledVector( side, - Math.sin( a ) );
		for ( const [ r, y0, y1, s ] of [ [ 0.2, 0.84, 1.02, 1 ], [ 0.23, 0.84, 1.02, - 1 ] ] ) {

			const na = n( a0 ).multiplyScalar( s ), nb = n( a1 ).multiplyScalar( s );
			m.stri( p( a0, r, y0 ), p( a1, r, y0 ), p( a1, r, y1 ), na, nb, nb ); m.stri( p( a0, r, y0 ), p( a1, r, y1 ), p( a0, r, y1 ), na, nb, na );

		}

		m.quad( p( a0, 0.2, 1.02 ), p( a1, 0.2, 1.02 ), p( a1, 0.23, 1.02 ), p( a0, 0.23, 1.02 ), { n: up } );
		m.quad( p( a0, 0.2, 0.84 ), p( a1, 0.2, 0.84 ), p( a1, 0.23, 0.84 ), p( a0, 0.23, 0.84 ), { n: up.clone().negate() } );

	}

	for ( const s of [ - 1, 1 ] ) {

		const a = s * 0.8, n = side.clone().multiplyScalar( s );
		const p = ( r, y ) => c.clone().addScaledVector( fwd, - Math.cos( a ) * r ).addScaledVector( side, Math.sin( a ) * r ).setY( F + y );
		m.quad( p( 0.2, 0.84 ), p( 0.23, 0.84 ), p( 0.23, 1.02 ), p( 0.2, 1.02 ), { n } );

	}

}

// a monitor on its quad: a graphite housing behind the glass with a bevelled lip, a light bar on its top edge ( a wall one hangs from
// two steel arms off the bulkhead; a glass one sits in a wedge plinth on the desk )
function housing( m, led, st, pose ) {

	const q = pose.quad, back = q.normal.clone().negate();
	const c = q.center.clone().addScaledVector( back, 0.03 );
	m.pal = GRAPHITE;
	m.obox( c, q.right, q.up, back, q.w / 2 + 0.03, q.h / 2 + 0.03, 0.028 );
	m.pal = STEEL;
	m.obox( q.center.clone().addScaledVector( q.up, - q.h / 2 - 0.022 ).addScaledVector( back, 0.002 ), q.right, q.up, back, q.w / 2 + 0.032, 0.008, 0.032 );
	// the light bar along the top edge, facing down and out
	led.pal = L_WARM;
	const top = q.center.clone().addScaledVector( q.up, q.h / 2 + 0.03 ).addScaledVector( q.normal, 0.004 );
	led.quad( top.clone().addScaledVector( q.right, - q.w * 0.4 ), top.clone().addScaledVector( q.right, q.w * 0.4 ), top.clone().addScaledVector( q.right, q.w * 0.4 ).addScaledVector( q.up, - 0.012 ), top.clone().addScaledVector( q.right, - q.w * 0.4 ).addScaledVector( q.up, - 0.012 ), { n: q.normal } );
	if ( st.kind === 'wall' ) {

		// the position's console tower: a graphite panel on the bulkhead framing the screen, steel-edged, lit up both sides
		const tw = q.w / 2 + 0.16, tc = V( st.x, q.center.y + 0.02, S.wall - 0.02 ), th = Math.min( q.h / 2 + 0.11, F + 1.92 - tc.y ), tb = F + S.desk.aftTop + 0.1;
		const t0 = Math.min( tc.y - th, tb ), tcy = ( tc.y + th + t0 ) / 2, thh = ( tc.y + th - t0 ) / 2;
		m.pal = GRAPHITE;
		m.obox( V( st.x, tcy, S.wall - 0.02 ), V( 1, 0, 0 ), V( 0, 1, 0 ), V( 0, 0, 1 ), tw, thh, 0.02 );
		m.pal = STEEL;
		for ( const s of [ - 1, 1 ] ) m.obox( V( st.x + s * ( tw + 0.012 ), tcy, S.wall - 0.03 ), V( 1, 0, 0 ), V( 0, 1, 0 ), V( 0, 0, 1 ), 0.014, thh + 0.012, 0.03 );
		m.obox( V( st.x, tcy + thh + 0.008, S.wall - 0.03 ), V( 1, 0, 0 ), V( 0, 1, 0 ), V( 0, 0, 1 ), tw + 0.026, 0.008, 0.03 );
		led.pal = L_CYAN;
		for ( const s of [ - 1, 1 ] ) {

			const x = st.x + s * ( tw - 0.03 ), z = S.wall - 0.041;
			led.quad( V( x - 0.006, t0 + 0.06, z ), V( x + 0.006, t0 + 0.06, z ), V( x + 0.006, tcy + thh - 0.04, z ), V( x - 0.006, tcy + thh - 0.04, z ), { n: V( 0, 0, - 1 ) } );

		}

		m.pal = STEEL;
		for ( const s of [ - 1, 1 ] ) {

			const a = c.clone().addScaledVector( q.right, s * q.w * 0.3 ).addScaledVector( back, 0.02 ), b = a.clone().setZ( S.wall );
			m.obox( a.clone().add( b ).multiplyScalar( 0.5 ), V( 1, 0, 0 ), V( 0, 1, 0 ), V( 0, 0, 1 ), 0.025, 0.05, Math.abs( b.z - a.z ) / 2 + 0.005 );

		}

		return;

	}

	// the glass position's plinth: a wedge from the desk top up under the laid-back screen
	const T = S.desk.sideTop, lo = q.center.clone().addScaledVector( q.up, - q.h / 2 - 0.03 ), hi = q.center.clone().addScaledVector( q.up, q.h / 2 + 0.03 );
	m.pal = GRAPHITE;
	for ( const s of [ - 1, 1 ] ) {

		const w = q.right.clone().multiplyScalar( s * ( q.w / 2 + 0.03 ) ), b = back.clone().multiplyScalar( 0.058 );
		const pts = [ lo.clone().add( w ).add( b ), hi.clone().add( w ).add( b ), hi.clone().add( w ).setY( F + T ), lo.clone().add( w ).setY( F + T ) ];
		m.quad( ...pts, { n: q.right.clone().multiplyScalar( s ) } );

	}

	const w = q.right.clone().multiplyScalar( q.w / 2 + 0.03 ), b = back.clone().multiplyScalar( 0.058 );
	m.quad( hi.clone().sub( w ).add( b ), hi.clone().add( w ).add( b ), hi.clone().add( w ).setY( F + T ), hi.clone().sub( w ).setY( F + T ), { n: pose.forward } );

}

// the control pad inlaid in the desk top in front of a wall position's screen: a lit grid of keys, a slider track and a status row
function pad( m, led, st, pose ) {

	const T = S.desk.aftTop, y = F + T + 0.004, z0 = S.desk.front + 0.16, cx = st.x;
	m.pal = GLASS;
	m.quad( V( cx - 0.36, y - 0.002, z0 ), V( cx + 0.36, y - 0.002, z0 ), V( cx + 0.36, y - 0.002, z0 + 0.22 ), V( cx - 0.36, y - 0.002, z0 + 0.22 ), { n: V( 0, 1, 0 ) } );
	const key = ( x, z, w, d, col, ph = 0 ) => { led.pal = col; led.phase = ph; led.quad( V( x - w, y, z - d ), V( x + w, y, z - d ), V( x + w, y, z + d ), V( x - w, y, z + d ), { n: V( 0, 1, 0 ) } ); };
	let seed = Math.abs( st.x * 7.3 ) % 1;
	const rnd = () => ( seed = ( seed * 9301 + 0.49297 ) % 1 );
	for ( let r = 0; r < 3; r ++ ) for ( let k = 0; k < 9; k ++ ) {

		const lit = rnd();
		key( cx - 0.32 + k * 0.05, z0 + 0.035 + r * 0.04, 0.019, 0.014, lit > 0.82 ? L_AMBER.map( ( v ) => v * 0.6 ) : L_PAD.map( ( v ) => v * ( 0.25 + 0.35 * lit ) ) );

	}

	key( cx + 0.22, z0 + 0.075, 0.1, 0.006, L_PAD.map( ( v ) => v * 0.3 ) ); // the slider's track
	key( cx + 0.17, z0 + 0.075, 0.012, 0.018, L_CYAN );
	for ( let k = 0; k < 6; k ++ ) key( cx + 0.15 + k * 0.03, z0 + 0.165, 0.008, 0.008, k === 0 ? L_GREEN.map( ( v ) => - v ) : L_GREEN.map( ( v ) => v * 0.4 ), rnd() );
	led.phase = 0;

}

// the walk boxes ( eye frame, grown by the body radius like CABIN_WALK's ): the desk along its path, a stool per wall position
export function stationObstacles() {

	const R = 0.23, out = [];
	const box = ( x0, z0, x1, z1 ) => out.push( { min: [ x0 - R - SEAT.x, F - SEAT.y, z0 - R - SEAT.z ], max: [ x1 + R - SEAT.x, F - SEAT.y + 0.02, z1 + R - SEAT.z ] } );
	for ( const sx of [ - 1, 1 ] ) {

		const path = deskPath( sx ), D = S.desk;
		// the bulkhead run as one box, then a box per ~0.7 m of the corner and the glass run
		const cx = path.find( ( q ) => q.s > 0 ) ? path[ path.findIndex( ( q ) => q.s > 0 ) - 1 ].p.x : path[ 1 ].p.x;
		box( Math.min( sx * D.x0, cx ), D.front, Math.max( sx * D.x0, cx ), S.wall );
		let a = path.findIndex( ( q ) => q.s > 0 ) - 1;
		while ( a < path.length - 1 ) {

			let b = a + 1;
			while ( b < path.length - 1 && path[ b ].p.distanceTo( path[ a ].p ) < 0.7 ) b ++;
			const pts = [];
			for ( const i of [ a, b ] ) { const q = path[ i ], dep = deskDepth( q.s ); pts.push( q.p, q.p.clone().addScaledVector( q.n, dep ) ); }
			box( Math.min( ...pts.map( ( p ) => p.x ) ), Math.min( ...pts.map( ( p ) => p.z ) ), Math.max( ...pts.map( ( p ) => p.x ) ), Math.min( S.wall, Math.max( ...pts.map( ( p ) => p.z ) ) ) );
			a = b;

		}

	}

	for ( const st of S.list ) if ( st.kind === 'wall' ) { const r = S.stool.r; box( st.x - r, S.stool.z - r, st.x + r, S.stool.z + r ); }
	return out;

}

// the task lights: a warm bar over each wall position's desk ( from its monitor's top edge ), a cool lamp over the glass position
export function stationPracticals() {

	return S.list.map( ( st ) => {

		const q = stationPose( st ).quad, top = q.center.clone().addScaledVector( q.up, q.h / 2 + 0.03 ).addScaledVector( q.normal, 0.03 );
		const a = top.clone().addScaledVector( q.right, - q.w * 0.4 ), b = top.clone().addScaledVector( q.right, q.w * 0.4 );
		const n = q.normal.clone().setY( 0 ).normalize().setY( st.kind === 'wall' ? - 1.2 : 0.4 ).normalize();
		return { a: a.toArray(), b: b.toArray(), col: st.kind === 'wall' ? [ 1, 0.8, 0.56 ] : [ 0.55, 0.8, 1 ], k: 0.3, n: n.toArray(), soft: 0.05, range: 2.0 };

	} );

}

export function buildStations() {

	const m = new Mesher(), led = new Mesher();
	for ( const sx of [ - 1, 1 ] ) sweep( m, led, deskPath( sx ) );
	for ( const st of S.list ) {

		const pose = stationPose( st );
		housing( m, led, st, pose );
		if ( st.kind === 'wall' ) { stool( m, pose.base.clone().setY( F ), 0 ); pad( m, led, st, pose ); }

	}

	return { desk: m.geometry(), leds: led.geometry(), triangles: m.triangles + led.triangles, deskTris: m.triangles, ledTris: led.triangles };

}

// ---- the walk boxes and task lights, registered once when the module loads
let registered = false;
export function registerStations() {

	if ( registered ) return;
	registered = true;
	CABIN_WALK.obstacles.push( ...stationObstacles() );
	CABIN_PRACTICALS.push( ...stationPracticals() );

}
registerStations();

export class CrewStations {

	constructor( cockpit ) {

		this.cockpit = cockpit;
		this.app = null;
		this.deck = null;
		this._loading = false;
		this.quads = stationQuads();
		this.poses = {};
		for ( const st of S.list ) {

			const p = stationPose( st );
			this.poses[ st.key ] = { st, eye: p.eye.clone().sub( SEAT ), base: p.base.clone().sub( SEAT ), yaw: p.yaw, pitch: st.pitch * DEG, forward: p.forward };

		}

		const g = buildStations();
		this.triangles = g.triangles;
		const ship = cockpit.ship;
		ship.addInterior( 'crew_desk', new Mesh( g.desk, cabinMaterial( 'props' ) ) );
		ship.addInterior( 'crew_leds', new Mesh( g.leds, propLedMaterial() ) );
		Object.assign( cockpit.quads, this.quads );

	}

	setApp( app ) { this.app = app; }

	// on foot within sitR of a position ( eye frame feet ): its key, the nearest
	seatNear( feet ) {

		let best = null, bd = S.sitR;
		for ( const k in this.poses ) {

			const p = this.poses[ k ].base, d = Math.hypot( feet.x - p.x, feet.z - p.z );
			if ( d < bd ) { bd = d; best = k; }

		}

		return best;

	}

	// the station's screen runs: seated or standing there, or on foot within nearR of it
	isNear( key ) {

		const c = this.cockpit;
		if ( ! c.active ) return false;
		if ( ! c.walking ) return c.station === 'crew:' + key;
		const p = this.poses[ key ].base;
		return Math.hypot( c.feet.x - p.x, c.feet.z - p.z ) < S.nearR;

	}

	get anyNear() {

		for ( const k in this.poses ) if ( this.isNear( k ) ) return true;
		return false;

	}

	frame() {

		if ( ! this.deck && ! this._loading && this.app && ( this.cockpit.walking || this.anyNear ) ) this._mount(); // once anyone is up on the bridge
		if ( this.deck ) for ( const k in this.poses ) this.deck.setActive( k, this.isNear( k ) );
		this._log();

	}

	// the mission log ( the navigation station's ): every system the ship enters, kept across visits
	_log() {

		const app = this.app, w = app && app.world;
		if ( ! w || w.isPrologue || ! w.login || w.login === this._login || app._travel || app._prologue ) return;
		this._login = w.login;
		logVisit( w.login, { kind: w.center ? w.center.kind : null, worlds: ( w.bodies || [] ).filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).length } );

	}

	_mount() {

		this._loading = true;
		// the screens' painters, loaded once someone first stands up on the bridge ( each paints one picture, then runs while near )
		import( './stations/index.js' ).then( ( mod ) => {

			const deck = this.deck = new mod.StationDeck( this.app );
			const c = this.cockpit;
			for ( const st of S.list ) {

				const k = 'crew_' + st.key, s = deck.screens[ st.key ];
				if ( ! s ) continue;
				c.screens[ k ] = s;
				c._addScreen( k );
				s.dirty = true;
				const post = this.app && this.app.post;
				if ( post && post.screens ) post.screens.add( { mesh: c.meshes[ k ], quad: c.quads[ k ], texture: c.tex[ k ] } );

			}

		} ).catch( ( e ) => console.error( 'crew stations:', e ) );

	}

}
