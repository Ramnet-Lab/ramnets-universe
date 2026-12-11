import { BufferGeometry, Float32BufferAttribute, Vector3, Mesh } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';
import { ShaderModule } from '../engine/gpu/Shader.js';
import { STATIONS, stationPose, paneQuad, padQuad, GLASS_LIFT, CABIN_PRACTICALS, DEG } from './layout.js';
import { CABIN_WALK } from '../ship/ShipGeometry.js';
import { cabinMaterial } from '../ship/ShipMaterials.js';
import { propLedMaterial } from '../ship/BridgeProps.js';
import { logVisit, account, enrichWorld, fillWorld, onData } from './stations/data.js';

// The crew stations: one continuous desk round the aft half of the bridge ( layout STATIONS ), and the working positions along it.
// Each side leaves the door frame along the aft bulkhead as a standing-height workstation, turns the corner on a fillet and runs
// forward along the glass as a low console under the sill. Its cross-section is swept along that path and eased between the two
// heights through the corner, so it reads as one sculpted piece in the holo browser's idiom: a graphite body with a smoked glass band
// down its front under a faint seam, a steel nosing over a cyan keyline, a top of dark projection glass ( lit edges, a faint grid, light
// spilling round each pad ) the whole run, and a projector rail along its back with a backsplash against the bulkhead. No monitors:
// at each position the rail's lens lights over the bay, with an emitter pod at each end, and the station's panes float over the desk
// as holograms, its control pad projected on the glass in front of the operator, who sits on a stool.
//
// Each station ( src/cockpit/stations/*, its member's file ) exports a config and a class:
//   export const config = { panes: [ { id, canvas: [ w, h ], w, yaw, elev, dist, tilt? } ], pad?: { canvas, w, reach, x?, yaw? } }
//     ( degrees and metres about the seated eye: layout paneQuad and padQuad; checkConfig says what breaks the clearances )
//   station.screens = { <pane id>..., pad }   canvases with update, hover, hit, wheel, key, ( pad ) light: cockpit screens
//                                              'crew_' + key + '_' + id
//   station.setActive( on ), station.key( e ) -> bool ( the real keyboard while seated there ), station.update?( dt )
// stations/index.js gathers them as deck.stations.
//
// Static: three meshes, three draws ( the desk and stools in cabinMaterial( 'props' ); the light lines and lenses in the props'
// emitter material; the glass ). The holograms mount on the first stand-up ( one quad per pane and pad, through the post's hologram
// overlay ) and tick only near their position. The walk boxes and five task lights join CABIN_WALK and CABIN_PRACTICALS when this
// module loads.
//
//   const crew = new CrewStations( cockpit )   in the Cockpit's constructor: adds the meshes
//   crew.setApp( app )                         the stations' data source ( read-only, plus its public calls )
//   crew.frame( dt )                           per cockpit frame: mounts on the first approach, runs the near stations, adapts the
//                                              holograms' gain, logs the systems entered ( stations/data.js missionLog )
//   crew.seatNear( feet ) -> station | null    the position F sits at, on foot within STATIONS.sitR of it
//   crew.isNear( key )                         its screens run ( seated there, or on foot within STATIONS.nearR )
//   crew.act( action )                         what a click on a pane returned ( a real tab for { open } )

const S = STATIONS, F = S.floor, V = ( x, y, z ) => new Vector3( x, y, z );
const SEAT = V( ...S.seat );

// palette ids ( ShipMaterials PROP_PALETTE )
const GRAPHITE = 2, BLUE = 6, GLASS = 7, STEEL = 8, RUBBER = 11;
// emitter colours, linear ( a negative colour blinks, uv.x its phase )
const L_CYAN = [ 0.12, 0.75, 1.25 ], L_AMBER = [ 1.1, 0.42, 0.05 ];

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

// the desk's depth at mix s: deeper through the corner, so its back reaches into the angle of the bulkhead and the glass
export const deskDepth = ( s ) => S.desk.aftDepth + ( S.desk.sideDepth - S.desk.aftDepth ) * s + 0.55 * Math.sin( Math.PI * s );

// the backsplash over the desk's back edge along the bulkhead ( a solid wall: nothing to keep under the sill ), easing out through the
// corner before the glass ( never quite zero, so the profile keeps its faces )
const splash = ( s ) => 0.004 + S.desk.splash * Math.max( 0, 1 - s / 0.4 ) ** 2;

// the projector rail along the desk's back: its height over the top, its depth ( front of its lens face to its back ), and the strip
// behind it to the desk's back edge ( the backsplash stands there )
const RAIL = { h: 0.065, depth: 0.16, back: 0.07 };
const topAt = ( s ) => S.desk.aftTop + ( S.desk.sideTop - S.desk.aftTop ) * s;
// the projection glass over the desk top: from just behind the nosing to just before the rail's lens face ( d, outward )
export const GLASS_FRONT = 0.035;
export const glassBack = ( s ) => deskDepth( s ) - RAIL.back - RAIL.depth - 0.02;

function profile( s ) {

	const T = topAt( s ), B = deskDepth( s ), up = splash( s ), r0 = B - RAIL.back - RAIL.depth;
	return [
		[ 0.13, 0, RUBBER ], [ 0.13, 0.09, GRAPHITE ], [ 0.04, 0.09, GRAPHITE ], [ 0.02, 0.14, GRAPHITE ], [ 0.015, 0.2, GLASS ],
		[ 0.004, T - 0.16, GRAPHITE ], [ 0, T - 0.1, STEEL ], [ - 0.03, T - 0.075, STEEL ], [ - 0.03, T - 0.03, STEEL ], [ - 0.008, T, GRAPHITE ],
		[ r0 - 0.012, T, STEEL ], [ r0, T + 0.02, GLASS ], [ r0 + 0.04, T + RAIL.h, GRAPHITE ], [ B - RAIL.back, T + RAIL.h, GRAPHITE ],
		[ B - RAIL.back, T + RAIL.h + up, GRAPHITE ], [ B, T + RAIL.h + up, GRAPHITE ],
	];

}

// the light lines along the run: [ d, y0, y1 ] at mix s, emitters. The keyline under the nosing, the seam over the front's smoked glass
// band and the toe kick's floor wash ( nothing at eye level behind the panes )
const KEYLINE = ( s ) => { const T = topAt( s ); return [ - 0.031, T - 0.07, T - 0.058 ]; };
const SEAM = ( s ) => { const T = topAt( s ); return [ 0.002, T - 0.168, T - 0.162 ]; };
const KICK = [ 0.125, 0.01, 0.035 ];
const L_SEAM = [ 0.05, 0.32, 0.55 ];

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

		for ( const [ band, col ] of [ [ KEYLINE, L_CYAN ], [ SEAM, L_SEAM ], [ () => KICK, L_AMBER ] ] ) {

			const [ da, y0a, y1a ] = band( A.q.s ), [ db, y0b, y1b ] = band( B.q.s );
			led.pal = col;
			led.quad( at( A.q, da, y0a ), at( B.q, db, y0b ), at( B.q, db, y1b ), at( A.q, da, y1a ), { n: A.q.n.clone().negate() } );

		}

	}

	// end caps: a fan from inside the section
	for ( const i of [ 0, rows.length - 1 ] ) {

		const { q, pr } = rows[ i ], k = i ? rows.length - 2 : 1, along = rows[ k ].q.p.clone().sub( q.p ).normalize().multiplyScalar( - 1 );
		const last = pr[ pr.length - 1 ], hub = at( q, last[ 0 ] - 0.05, topAt( q.s ) * 0.5 );
		m.pal = GRAPHITE;
		for ( let j = 0; j + 1 < pr.length; j ++ ) m.tri( hub, at( q, pr[ j ][ 0 ], pr[ j ][ 1 ] ), at( q, pr[ j + 1 ][ 0 ], pr[ j + 1 ][ 1 ] ), { n: along } );
		m.tri( hub, at( q, last[ 0 ], last[ 1 ] ), at( q, last[ 0 ], 0 ), { n: along } );
		m.tri( hub, at( q, last[ 0 ], 0 ), at( q, pr[ 0 ][ 0 ], 0 ), { n: along } );

	}

}

// a crew stool: a five-star steel base on a column, a padded seat ( its top seatH over the floor ) and a low curved back, facing yaw
// ( 0: +z ) at the swivel point c
function stool( m, c, yaw, seatH = 0.7 ) {

	const fwd = V( Math.sin( yaw ), 0, Math.cos( yaw ) ), side = V( Math.cos( yaw ), 0, - Math.sin( yaw ) ), up = V( 0, 1, 0 ), dy = seatH - 0.7;
	m.pal = STEEL;
	for ( let i = 0; i < 5; i ++ ) {

		const a = i / 5 * Math.PI * 2 + 0.3, d = V( Math.cos( a ), 0, Math.sin( a ) ), q = V( - d.z, 0, d.x );
		m.obox( c.clone().addScaledVector( d, 0.15 ).setY( F + 0.045 ), d, up, q, 0.15, 0.022, 0.022 );
		m.pal = RUBBER; m.cyl( c.clone().addScaledVector( d, 0.29 ).setY( F ), 0.025, 0.025, 0.03, 8 ); m.pal = STEEL;

	}

	m.cyl( c.clone().setY( F + 0.06 ), 0.045, 0.045, 0.06, 12 );
	m.cyl( c.clone().setY( F + 0.12 ), 0.028, 0.028, 0.5 + dy, 12 );
	m.pal = GRAPHITE; m.cyl( c.clone().setY( F + 0.6 + dy ), 0.2, 0.2, 0.03, 20 );
	m.pal = BLUE; m.cyl( c.clone().setY( F + 0.63 + dy ), 0.2, 0.19, 0.07, 20 );
	m.pal = STEEL;
	const sp = c.clone().addScaledVector( fwd, - 0.19 );
	m.obox( sp.clone().setY( F + 0.78 + dy ), side, up, fwd, 0.02, 0.1, 0.012 );
	m.pal = BLUE;
	const seg = 8;
	for ( let i = 0; i < seg; i ++ ) {

		const a0 = ( i / seg - 0.5 ) * 1.6, a1 = ( ( i + 1 ) / seg - 0.5 ) * 1.6;
		const p = ( a, r, y ) => c.clone().addScaledVector( fwd, - Math.cos( a ) * r ).addScaledVector( side, Math.sin( a ) * r ).setY( F + y + dy );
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
		const p = ( r, y ) => c.clone().addScaledVector( fwd, - Math.cos( a ) * r ).addScaledVector( side, Math.sin( a ) * r ).setY( F + y + dy );
		m.quad( p( 0.2, 0.84 ), p( 0.23, 0.84 ), p( 0.23, 1.02 ), p( 0.2, 1.02 ), { n } );

	}

}

// ---- a position on the desk: its mix ( 0 bulkhead, 1 glass ), and a point on the desk at u along it ( m, + the operator's right ), d
// outward from its front edge and y over the floor ( hull metres ). Along the glass the run is an arc: u follows it
export const stationMix = ( st ) => st.kind === 'wall' ? 0 : 1;
export function deskPoint( st, u, d, y ) {

	if ( st.kind === 'wall' ) return V( st.x - u, F + y, S.desk.front + d ); // facing +z: the operator's right is -x
	const [ ox, oz ] = S.centre, r = S.desk.r + d, a = st.deg * DEG + u / r;
	return V( ox + r * Math.sin( a ), F + y, oz - r * Math.cos( a ) );

}
// the eye's distance behind the desk's front edge ( m )
export const eyeToFront = ( st ) => st.kind === 'wall' ? S.desk.front - S.stool.z : S.stool.inboard;
const LENS_HALF = 1.15, POD = 1.22; // the lens line under the whole arc of panes, the pods at its ends

// a position's projector: a lit lens line along the rail's sloped face over its bay, and an emitter pod at each end on the rail's top
function projector( m, led, st ) {

	const s = stationMix( st ), T = topAt( s ), B = deskDepth( s ), r0 = B - RAIL.back - RAIL.depth;
	led.pal = L_CYAN;
	const N = st.kind === 'wall' ? 1 : 12;
	for ( let i = 0; i < N; i ++ ) {

		const u0 = - LENS_HALF + 2 * LENS_HALF * i / N, u1 = - LENS_HALF + 2 * LENS_HALF * ( i + 1 ) / N;
		// mid-face, a millimetre proud of it
		const p = ( u, k ) => deskPoint( st, u, r0 + 0.019 + 0.002 * k - 0.001, T + 0.041 + 0.0022 * k + 0.001 );
		led.quad( p( u0, 0 ), p( u1, 0 ), p( u1, 1 ), p( u0, 1 ), { n: deskPoint( st, 0, - 1, T + 1 ).sub( deskPoint( st, 0, 0, T ) ) } );

	}

}

// the projector's emitter pods on the rail's top, one under each pane ( u: m along the desk, + the operator's right ), as the science
// station's bar has: placed once the stations' configs are known ( CrewStations._mount )
function pods( m, led, st, us ) {

	const s = stationMix( st ), T = topAt( s ), r0 = deskDepth( s ) - RAIL.back - RAIL.depth;
	for ( const u of us ) {

		const c = deskPoint( st, u, r0 + 0.1, T + RAIL.h );
		m.pal = STEEL; m.cyl( c, 0.05, 0.044, 0.036, 16 );
		m.pal = GLASS; m.cyl( c.clone().setY( c.y + 0.036 ), 0.032, 0.028, 0.008, 14 );
		led.pal = L_CYAN; const y = c.y + 0.0445, k = 0.013;
		led.quad( V( c.x - k, y, c.z - k ), V( c.x + k, y, c.z - k ), V( c.x + k, y, c.z + k ), V( c.x - k, y, c.z + k ), { n: V( 0, 1, 0 ) } );

	}

}

// the walk boxes ( eye frame, grown by the body radius like CABIN_WALK's ): the desk along its path, a stool per position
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

	for ( const st of S.list ) { const b = stationPose( st ).base, r = S.stool.r; box( b.x - r, b.z - r, b.x + r, b.z + r ); }
	return out;

}

// the task lights: each position's projector rail throws a little cyan light up and back over the desk and the operator
export function stationPracticals() {

	return S.list.map( ( st ) => {

		const s = stationMix( st ), T = topAt( s ), d = deskDepth( s ) - RAIL.back - RAIL.depth + 0.02;
		const a = deskPoint( st, - 0.7, d, T + 0.05 ), b = deskPoint( st, 0.7, d, T + 0.05 );
		const n = stationPose( st ).forward.clone().multiplyScalar( - 0.6 ).add( V( 0, 1, 0 ) ).normalize();
		return { a: a.toArray(), b: b.toArray(), col: [ 0.25, 0.75, 1.0 ], k: 0.32, n: n.toArray(), soft: 0.08, range: 2.4 };

	} );

}

// the projection glass: a band over the desk top the whole run, both sides ( eye frame ). uv: ( d from its front edge, d to its back
// edge ), aEnd: ( metres along from its door end, metres to its forward end )
export function buildGlass() {

	const P = [], UV = [], E = [], N = [];
	for ( const sx of [ - 1, 1 ] ) {

		const path = deskPath( sx ), along = [ 0 ];
		for ( let i = 1; i < path.length; i ++ ) along.push( along[ i - 1 ] + path[ i ].p.distanceTo( path[ i - 1 ].p ) );
		const total = along[ along.length - 1 ];
		const row = ( i ) => { const q = path[ i ], d1 = glassBack( q.s ), y = F + topAt( q.s ) + GLASS_LIFT; return [ [ q.p.clone().addScaledVector( q.n, GLASS_FRONT ).setY( y ), 0, d1 - GLASS_FRONT ], [ q.p.clone().addScaledVector( q.n, d1 ).setY( y ), d1 - GLASS_FRONT, 0 ] ]; };
		for ( let i = 0; i + 1 < path.length; i ++ ) {

			const [ a0, a1 ] = row( i ), [ b0, b1 ] = row( i + 1 );
			const v = ( [ p, u0, u1 ], k ) => { P.push( p.x - SEAT.x, p.y - SEAT.y, p.z - SEAT.z ); UV.push( u0, u1 ); E.push( along[ k ], total - along[ k ] ); N.push( 0, 1, 0 ); };
			for ( const [ x, k ] of [ [ a0, i ], [ b0, i + 1 ], [ b1, i + 1 ], [ a0, i ], [ b1, i + 1 ], [ a1, i ] ] ) v( x, k );

		}

	}

	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( N ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( UV ), 2 ) );
	g.setAttribute( 'aEnd', new Float32BufferAttribute( new Float32Array( E ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// dark smoked glass, its edges lit cyan, a faint 5 cm grid, and a spill of light round each pad ( the pads' rectangles, eye frame plan:
// p0..p4 ( centre x, z, half width, half depth ), q0..q4 ( the pad's right in plan x, z, on ) ). Unlit, a fixed radiance: its gain follows
// the auto exposure as the holograms' do
const MAX_PADS = 5;
const PAD_SPILL = new ShaderModule( { name: 'crewPadSpill', code: /* wgsl */`
fn padSpill( p: vec2f, r: vec4f, a: vec4f ) -> f32 {
	if ( a.z < 0.5 ) { return 0.0; }
	let d0 = p - r.xy;
	let l = vec2f( dot( d0, a.xy ), dot( d0, vec2f( a.y, - a.x ) ) );
	let q = abs( l ) - r.zw;
	let d = length( max( q, vec2f( 0.0 ) ) ) + min( max( q.x, q.y ), 0.0 );
	return select( exp( - d * 16.0 ), 1.0, d < 0.0 );
}
` } );
export function glassMaterial() {

	const uniforms = { gain: [ 'f32', 1 ] };
	for ( let i = 0; i < MAX_PADS; i ++ ) { uniforms[ 'p' + i ] = [ 'vec4f', [ 0, 0, 0, 0 ] ]; uniforms[ 'q' + i ] = [ 'vec4f', [ 1, 0, 0, 0 ] ]; }
	const pads = Array.from( { length: MAX_PADS }, ( _, i ) => `spill = max( spill, padSpill( in.vs.vL.xz, mat.p${ i }, mat.q${ i } ) );` ).join( '\n\t' );
	const m = new Material( {
		name: 'crew desk glass', lit: false, transparent: true, blending: 'normal', depthWrite: false, side: 'front', receiveShadows: false, velocityWeight: 0,
		uniforms, varyings: { vL: 'vec3f', vEnd: 'vec2f' }, attributes: { aEnd: 'vec2f' },
		vertex: 'o.vL = v.position; o.vEnd = v.aEnd;',
		modules: [ PAD_SPILL ],
		surface: /* wgsl */`
	var spill = 0.0;
	${ pads }
	let gp = abs( fract( in.vs.vL.xz / 0.05 ) - 0.5 );
	let grid = ( 1.0 - smoothstep( 0.0, 0.02, min( gp.x, gp.y ) ) ) * ( 1.0 - spill );
	let edge = min( min( in.uv.x, in.uv.y ), min( in.vs.vEnd.x, in.vs.vEnd.y ) );
	let rim = 0.4 * exp( - edge * 700.0 ) + 0.03 * exp( - edge * 60.0 );
	let glow = vec3f( 0.18, 0.62, 1.0 ) * ( 0.03 * spill + 0.004 * grid + rim );
	s.albedo = vec3f( 0.004, 0.008, 0.011 ) * mat.gain;
	s.emissive = glow * mat.gain / max( 1.0, frame.exposure );
	s.alpha = 0.92;
`,
	} );
	m.baseGain = 1;
	return m;

}

export function buildStations() {

	const m = new Mesher(), led = new Mesher();
	for ( const sx of [ - 1, 1 ] ) sweep( m, led, deskPath( sx ) );
	for ( const st of S.list ) {

		const pose = stationPose( st );
		projector( m, led, st );
		stool( m, pose.base.clone().setY( F ), Math.atan2( pose.forward.x, pose.forward.z ), st.kind === 'wall' ? 0.7 : 0.46 );

	}

	return { desk: m.geometry(), leds: led.geometry(), glass: buildGlass(), triangles: m.triangles + led.triangles, deskTris: m.triangles, ledTris: led.triangles };

}

// the pods under every station's panes: [ [ st, [ u, ... ] ], ... ] -> { desk, leds } geometries ( eye frame )
export function buildPods( list ) {

	const m = new Mesher(), led = new Mesher();
	for ( const [ st, us ] of list ) pods( m, led, st, us );
	return { desk: m.geometry(), leds: led.geometry(), triangles: m.triangles + led.triangles };

}

// ---- a station's config ( src/cockpit/stations/*: its panes and pad ) against its position: what breaks the desk's clearances ( [] when
// none ). Panes inside the bay, their lower edge over the desk top, short of the desk's back, not over each other; the pad on the glass
export function checkConfig( st, config ) {

	const pose = stationPose( st ), s = stationMix( st ), top = F + topAt( s ), bad = [];
	const fwd = ( p ) => p.clone().sub( pose.eye ).dot( pose.forward ), lat = ( p ) => p.clone().sub( pose.eye ).dot( pose.right );
	const front = eyeToFront( st ), back = front + deskDepth( s );
	const corners = ( q ) => [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ].map( ( [ a, b ] ) => q.center.clone().addScaledVector( q.right, a * q.w / 2 ).addScaledVector( q.up, b * q.h / 2 ) );
	const spans = [];
	for ( const p of config.panes || [] ) {

		const q = paneQuad( pose, p ), c = corners( q );
		if ( c.some( ( v ) => Math.abs( lat( v ) ) > S.bay ) ) bad.push( `${ p.id }: outside the bay ( +-${ S.bay } m )` );
		if ( c.some( ( v ) => v.y < top + 0.08 ) ) bad.push( `${ p.id }: lower edge ${ ( Math.min( ...c.map( ( v ) => v.y ) ) - top ).toFixed( 3 ) } m over the desk ( >= 0.08 )` );
		if ( c.some( ( v ) => fwd( v ) > back - 0.05 ) ) bad.push( `${ p.id }: past the desk's back` );
		// over the desk: its whole footprint between the desk's front edge and its back
		if ( c.some( ( v ) => fwd( v ) < front ) ) bad.push( `${ p.id }: not over the desk ( ${ Math.min( ...c.map( fwd ) ).toFixed( 2 ) } m ahead, the front is ${ front.toFixed( 2 ) } )` );
		// a shallow arc: a side pane turns at most 30 degrees from the main one ( the first ), as the browser desk's do
		const main = config.panes[ 0 ], turn = Math.abs( ( p.face ?? p.yaw ?? 0 ) - ( main.face ?? main.yaw ?? 0 ) );
		if ( turn > 30 + 1e-6 ) bad.push( `${ p.id }: turned ${ turn.toFixed( 0 ) } deg from ${ main.id } ( <= 30 )` );
		// seen from the seat, the lower edge stays clear above the rail's lit lens line ( a degree ), so the line never cuts the pane
		const lens = deskPoint( st, 0, deskDepth( s ) - RAIL.back - RAIL.depth + 0.02, topAt( s ) + 0.043 ), el = ( v ) => Math.atan2( v.y - pose.eye.y, Math.max( 1e-6, fwd( v ) ) ) / DEG;
		if ( Math.abs( q.right.dot( pose.right ) ) > 0.7 && Math.min( el( c[ 0 ] ), el( c[ 1 ] ) ) < el( lens ) + 1 ) bad.push( `${ p.id }: lower edge ( ${ Math.min( el( c[ 0 ] ), el( c[ 1 ] ) ).toFixed( 1 ) } deg ) not clear of the projector's lens line ( ${ el( lens ).toFixed( 1 ) } deg )` );
		const az = c.map( ( v ) => Math.atan2( lat( v ), fwd( v ) ) / DEG );
		spans.push( [ p.id, Math.min( ...az ), Math.max( ...az ) ] );

	}

	for ( let i = 0; i < spans.length; i ++ ) for ( let j = i + 1; j < spans.length; j ++ ) {

		const [ a, a0, a1 ] = spans[ i ], [ b, b0, b1 ] = spans[ j ];
		if ( Math.min( a1, b1 ) - Math.max( a0, b0 ) > 0.5 ) bad.push( `${ a } ( ${ a0.toFixed( 1 ) }..${ a1.toFixed( 1 ) } deg ) and ${ b } ( ${ b0.toFixed( 1 ) }..${ b1.toFixed( 1 ) } deg ) overlap` );

	}

	if ( config.pad ) {

		const q = padQuad( pose, config.pad ), c = corners( q ), f0 = front + GLASS_FRONT, f1 = front + glassBack( s );
		if ( c.some( ( v ) => fwd( v ) < f0 - 1e-6 || fwd( v ) > f1 + 1e-6 ) ) bad.push( `pad: off the glass ( ${ f0.toFixed( 2 ) } to ${ f1.toFixed( 2 ) } m ahead )` );
		if ( c.some( ( v ) => Math.abs( lat( v ) ) > S.bay ) ) bad.push( 'pad: outside the bay' );

	}

	return bad;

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
		this.holo = []; // the hologram meshes ( panes, pads ) once mounted, and the glass: their gains follow the exposure
		this.exposure = 1; this.adapt = 1;
		this.poses = {};
		for ( const st of S.list ) {

			const p = stationPose( st );
			this.poses[ st.key ] = { st, eye: p.eye.clone().sub( SEAT ), base: p.base.clone().sub( SEAT ), yaw: p.yaw, pitch: st.pitch * DEG, forward: p.forward, right: p.right };

		}

		const g = buildStations();
		this.triangles = g.triangles;
		const ship = cockpit.ship;
		ship.addInterior( 'crew_desk', new Mesh( g.desk, cabinMaterial( 'props' ) ) );
		ship.addInterior( 'crew_leds', new Mesh( g.leds, propLedMaterial() ) );
		this.glass = ship.addInterior( 'crew_glass', new Mesh( g.glass, glassMaterial() ) );
		this.glass.castShadow = false;
		this._onKey = ( e ) => this._keydown( e );
		if ( typeof window !== 'undefined' ) window.addEventListener( 'keydown', this._onKey, true );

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

	// the station's screens run: seated there, or on foot within nearR of it. key: the station, or one of its screens ( 'comms_feed' )
	isNear( key ) {

		const c = this.cockpit, k = key.split( '_' )[ 0 ];
		if ( ! c.active || ! this.poses[ k ] ) return false;
		if ( c.viewer && c.viewer.source && c.viewer.source.startsWith( 'crew_' + k + '_' ) ) return true; // one of its panes is on the main viewer
		if ( ! c.walking ) return c.station === 'crew:' + k;
		const p = this.poses[ k ].base;
		return Math.hypot( c.feet.x - p.x, c.feet.z - p.z ) < S.nearR;

	}

	get anyNear() {

		for ( const k in this.poses ) if ( this.isNear( k ) ) return true;
		return false;

	}

	// seated at a crew position: its station key, else null
	get seated() {

		const c = this.cockpit, app = this.app;
		if ( ! c.active || c.walking || ! c.station.startsWith( 'crew:' ) || ( app && app.mode !== 'cockpit' ) ) return null;
		return c.station.slice( 5 );

	}

	frame( dt = 0 ) {

		if ( ! this.deck && ! this._loading && this.app && ( this.cockpit.walking || this.anyNear ) ) this._mount(); // once anyone is up on the bridge
		let near = false;
		if ( this.deck ) for ( const k in this.poses ) {

			const on = this.isNear( k ), st = this.deck.stations[ k ];
			near ||= on;
			this.deck.setActive( k, on );
			if ( on && st && st.update ) st.update( dt ); // a station that drives its screens as one ( its screens' own updates run as well )

		}

		if ( near ) this._adapt( dt );
		this._log();

	}

	// what a click on a station's pane or pad returned ( Cockpit.pointerUp's crew, App ): a real tab when asked, inside the click
	act( a ) {

		if ( ! a || ! a.open || ! /^(https?:\/\/|mailto:)/i.test( a.open ) ) return;
		try { window.open( a.open, '_blank', 'noopener,noreferrer' ); } catch { /* blocked */ }

	}

	// the real keyboard while seated at a position: its pad lights the key, the station takes what it wants ( Esc too, when it has
	// something to clear ); the rest goes on to the app ( F stands up, Esc unzooms and stands up )
	_keydown( e ) {

		const k = this.seated, st = k && this.deck && this.deck.stations[ k ];
		if ( ! st ) return;
		const t = e.target;
		if ( t && ( t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ) ) return;
		if ( /^F\d{1,2}$/.test( e.key ) ) return;
		const pad = st.screens.pad;
		if ( pad && pad.light ) pad.light( e.code );
		const ev = { key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, repeat: e.repeat };
		let used = false;
		try { used = !! ( st.key && st.key( ev ) ); } catch ( err ) { console.error( 'crew station key:', err ); }
		if ( used ) { e.preventDefault(); e.stopImmediatePropagation(); return; }
		// Esc the station did not take: a zoomed screen backs out ( the app's own handler ), else stand up. F types at the stations
		// with a search box, so Esc is the one key that always gets the player up
		if ( e.code === 'Escape' && this.app && this.cockpit.zoomName === null ) { e.preventDefault(); e.stopImmediatePropagation(); this.app.setWalking( true ); }

	}

	// the eye adapts to the dim cabin: the holo kit's one shared exposure readback ( holo/exposure.js ), stepped while a crew position
	// is near; each hologram, scrim and the glass keep their exposed brightness
	_adapt( dt ) {

		if ( ! this.kit ) return;
		this.adapt = this.kit.adapt( this.app, dt );
		for ( const m of [ ...this.holo, this.glass ] ) if ( m && m.material.baseGain !== undefined ) m.material.set( 'gain', m.material.baseGain * this.adapt );

	}

	// the mission log ( the navigation station's ): every system the ship enters, kept across visits
	_log() {

		const app = this.app, w = app && app.world;
		if ( ! w || w.isPrologue || ! w.login || w.login === this._login || app._travel || app._prologue ) return;
		this._login = w.login;
		logVisit( w.login, { kind: w.center ? w.center.kind : null, worlds: ( w.bodies || [] ).filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).length } );
		// the account in full ( profile, every repository, what it starred lately ), charted or not: the stations read it from the cache,
		// and the worlds here take the live facts the graph does not keep ( push and creation dates, forks, topics ). Worlds that are not
		// the account's own ( the graph charts what it starred ) get their repository records one at a time, while the ship is here
		const ac = account( w.login );
		enrichWorld( w, ac.data );
		if ( ac.data ) fillWorld( w );
		if ( ! this._acSub ) {

			this._acSub = true;
			onData( ( k ) => {

				const here = this.app && this.app.world;
				if ( ! here || here.isPrologue || ( k !== 'ac:' + here.login && ! String( k ).startsWith( 'rp:' ) ) ) return;
				const data = account( here.login, { peek: true } ).data;
				enrichWorld( here, data );
				if ( data ) fillWorld( here ); // the next world still without a record, once the account's own list has answered

			} );

		}

	}

	_mount() {

		this._loading = true;
		// the stations, loaded once someone first stands up on the bridge: each one's panes over its desk and its pad on the glass, as
		// holograms ( the holo kit's, src/cockpit/holo ), drawn crisp at output resolution by the post's hologram overlay; each pane with a
		// scrim behind it ( in the scene: it darkens the bulkhead so the additive pane reads ) and a beam up from its projector
		Promise.all( [ import( './stations/index.js' ), import( './holo/index.js' ) ] ).then( ( [ mod, kit ] ) => {

			this.kit = kit;
			const deck = this.deck = new mod.StationDeck( this.app );
			const c = this.cockpit, seat = new Vector3( ...S.seat ), eyeFrame = ( q ) => ( { ...q, center: q.center.clone().sub( seat ) } );
			const added = [], pads = [], podList = [];
			for ( const st of S.list ) {

				const station = deck.stations[ st.key ];
				if ( ! station ) continue;
				const cfg = station.config, pose = stationPose( st ), bad = checkConfig( st, cfg );
				if ( bad.length ) console.warn( `crew station ${ st.key }: ${ bad.join( '; ' ) }` );
				const surfaces = ( cfg.panes || [] ).map( ( p ) => [ p.id, paneQuad( pose, p ), 0 ] );
				if ( cfg.pad && station.screens.pad ) { const q = padQuad( pose, cfg.pad ); surfaces.push( [ 'pad', q, 1 ] ); pads.push( eyeFrame( q ) ); }
				const us = [];
				podList.push( [ st, us ] );
				const lens = ( u ) => deskPoint( st, u, deskDepth( stationMix( st ) ) - RAIL.back - RAIL.depth + 0.02, topAt( stationMix( st ) ) + 0.043 ).sub( seat );
				for ( const [ id, q, kind ] of surfaces ) {

					const s = station.screens[ id ];
					if ( ! s || ! s.canvas ) continue;
					const k = 'crew_' + st.key + '_' + id;
					c.screens[ k ] = s;
					c.quads[ k ] = eyeFrame( q );
					c._addScreen( k, ( name, tex ) => kit.holoMaterial( name, tex, { desk: kind === 1, deep: kind === 1 ? 0.35 : 1 } ) );
					s.dirty = true;
					added.push( c.meshes[ k ] );
					if ( kind === 1 ) continue;
					// the scrim: near opaque at the wall positions, where the sunlit white bulkhead stands behind the panes ( the browser's has space )
					const eq = c.quads[ k ], scrim = c.ship.addInterior( k + '_scrim', new Mesh( kit.scrimGeometry( eq ), kit.scrimMaterial( { dark: st.kind === 'wall' ? 0.97 : 0.85 } ) ) );
					scrim.castShadow = false; this.holo.push( scrim );
					// the beam: from the lens line under the pane's own span ( the panes face the seat in a shallow arc )
					const lat = [ - 1, 1 ].map( ( k ) => q.center.clone().addScaledVector( q.right, k * q.w / 2 ).sub( pose.eye ).dot( pose.right ) );
					const cl = ( u ) => Math.max( - LENS_HALF, Math.min( LENS_HALF, u ) ), ab = [ lens( cl( Math.min( ...lat ) ) ), lens( cl( Math.max( ...lat ) ) ) ];
					us.push( Math.max( - POD, Math.min( POD, ( lat[ 0 ] + lat[ 1 ] ) / 2 ) ) );
					added.push( c.ship.addInterior( k + '_beam', new Mesh( kit.beamGeometry( ab[ 0 ], ab[ 1 ], eq ), kit.beamMaterial( { gain: 6 } ) ) ) );

				}

			}

			const pg = buildPods( podList );
			c.ship.addInterior( 'crew_pods', new Mesh( pg.desk, cabinMaterial( 'props' ) ) );
			c.ship.addInterior( 'crew_pod_leds', new Mesh( pg.leds, propLedMaterial() ) );
			pads.slice( 0, MAX_PADS ).forEach( ( q, i ) => {

				const g = this.glass.material;
				g.set( 'p' + i, [ q.center.x, q.center.z, q.w / 2 + 0.01, q.h / 2 + 0.01 ] );
				g.set( 'q' + i, [ q.right.x, q.right.z, 1, 0 ] );

			} );
			this.holo.push( ...added );
			const post = this.app && this.app.post;
			if ( post && post.holo && post.holo.add ) post.holo.add( added );

		} ).catch( ( e ) => console.error( 'crew stations:', e ) );

	}

	dispose() {

		if ( typeof window !== 'undefined' ) window.removeEventListener( 'keydown', this._onKey, true );

	}

}
