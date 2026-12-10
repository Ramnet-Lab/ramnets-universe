import { Vector3, Vector2, RoundedBoxGeometry, BoxGeometry, CylinderGeometry, SphereGeometry, LatheGeometry, Matrix4, mergeGeometries } from '../engine/index.js';
import { Soup, basisMatrix } from './Soup.js';
import { WINDOW, WIND_R, dirOf, dashZ0, dashFaceZ, dashNormal, onDash, screenQuads, MARS, LAMPS, LIP_Y, FACE_TOP_Y, FACE_TILT, DASH_DROP, SCIENCE_STATION, SCIENCE_KEYS, scienceFrame, scienceArc, scienceQuads } from './layout.js';

// Static geometry of the cockpit, merged per material, in ship space (the eye is the origin):
//   frame  the windshield bezel, its inner lip and bolts        (painted metal)
//   wall   the padded cabin shell behind the bezel               (quilted pads)
//   dash   dash, glareshield, centre stack, bezels, floor        (soft-touch black)
//   glass  the pane itself, one additive sheen mesh              (transparent layer)
//   mars   the four brushed aluminium slabs                      (brushed metal)
//   lamps  amber indicator lamps                                 (emissive)
// Vertex colour channels carry parameters: frame / dash use r as a variant id, lamps use r brightness, g phase, b blink.

const V = ( x, y, z ) => new Vector3( x, y, z );
const UP = V( 0, 1, 0 );

// ---- windshield outline in angle space ---------------------------------------------------------

function roundedLoop( corners, segs = 10 ) {

	const n = corners.length, pts = [];
	for ( let i = 0; i < n; i ++ ) {

		const P = corners[ i ].p, A = corners[ ( i + n - 1 ) % n ].p, B = corners[ ( i + 1 ) % n ].p;
		const la = Math.hypot( A[ 0 ] - P[ 0 ], A[ 1 ] - P[ 1 ] ), lb = Math.hypot( B[ 0 ] - P[ 0 ], B[ 1 ] - P[ 1 ] );
		const d = Math.min( corners[ i ].r, 0.5 * la, 0.5 * lb );
		const t1 = [ P[ 0 ] + ( A[ 0 ] - P[ 0 ] ) / la * d, P[ 1 ] + ( A[ 1 ] - P[ 1 ] ) / la * d ];
		const t2 = [ P[ 0 ] + ( B[ 0 ] - P[ 0 ] ) / lb * d, P[ 1 ] + ( B[ 1 ] - P[ 1 ] ) / lb * d ];
		for ( let s = 0; s <= segs; s ++ ) {

			const t = s / segs, a = ( 1 - t ) * ( 1 - t ), b = 2 * ( 1 - t ) * t, c = t * t;
			pts.push( [ a * t1[ 0 ] + b * P[ 0 ] + c * t2[ 0 ], a * t1[ 1 ] + b * P[ 1 ] + c * t2[ 1 ] ] );

		}

	}

	return pts;

}

// uniform arclength resample of a closed polyline
function resample( pts, count ) {

	const n = pts.length, cum = [ 0 ];
	for ( let i = 1; i <= n; i ++ ) {

		const a = pts[ i - 1 ], b = pts[ i % n ];
		cum.push( cum[ i - 1 ] + Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] ) );

	}

	const total = cum[ n ], out = [];
	let j = 0;
	for ( let k = 0; k < count; k ++ ) {

		const s = k / count * total;
		while ( cum[ j + 1 ] < s ) j ++;
		const a = pts[ j ], b = pts[ ( j + 1 ) % n ], f = ( s - cum[ j ] ) / ( cum[ j + 1 ] - cum[ j ] || 1 );
		out.push( [ a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * f, a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * f ] );

	}

	return out;

}

const NL = 168;

// ring points: for every loop index the angle-space point offset outward by w degrees
function loopRing( loop, normals, w ) {

	return loop.map( ( p, i ) => [ p[ 0 ] + normals[ i ][ 0 ] * w, p[ 1 ] + normals[ i ][ 1 ] * w ] );

}

function loopNormals( loop ) {

	const n = loop.length, out = [];
	for ( let i = 0; i < n; i ++ ) {

		const a = loop[ ( i + n - 1 ) % n ], b = loop[ ( i + 1 ) % n ];
		const tx = b[ 0 ] - a[ 0 ], ty = b[ 1 ] - a[ 1 ], l = Math.hypot( tx, ty ) || 1;
		out.push( [ ty / l, - tx / l ] ); // counter-clockwise loop: outward is the right-hand side

	}

	return out;

}

// A lofted strip over a grid of 3D points P[ k ][ i ] (k along the profile, i around the loop, closed in i).
// Normals face the eye; per profile segment unless smooth[ k ] blends the two segments meeting at ring k.
function loftRings( soup, P, col, smooth, eye = V( 0, 0, 0 ) ) {

	const K = P.length, n = P[ 0 ].length;
	const segN = [];
	const t1 = new Vector3(), t2 = new Vector3(), nn = new Vector3();
	for ( let k = 0; k < K - 1; k ++ ) {

		const row = [];
		for ( let i = 0; i < n; i ++ ) {

			t1.subVectors( P[ k ][ ( i + 1 ) % n ], P[ k ][ ( i + n - 1 ) % n ] );
			t2.subVectors( P[ k + 1 ][ i ], P[ k ][ i ] );
			nn.crossVectors( t1, t2 ).normalize();
			if ( nn.dot( new Vector3().subVectors( eye, P[ k ][ i ] ) ) < 0 ) nn.negate();
			row.push( nn.clone() );

		}

		segN.push( row );

	}

	const vn = ( k, i, seg ) => {

		// normal at ring k for segment seg
		if ( smooth[ k ] ) {

			const a = segN[ Math.max( 0, k - 1 ) ][ i ], b = segN[ Math.min( K - 2, k ) ][ i ];
			return a.clone().add( b ).normalize();

		}

		return segN[ seg ][ i ];

	};

	for ( let k = 0; k < K - 1; k ++ ) {

		const c = typeof col === 'function' ? col( k ) : col;
		for ( let i = 0; i < n; i ++ ) {

			const j = ( i + 1 ) % n;
			const a = P[ k ][ i ], b = P[ k ][ j ], cc = P[ k + 1 ][ j ], d = P[ k + 1 ][ i ];
			const na = vn( k, i, k ), nb = vn( k, j, k ), nc = vn( k + 1, j, k ), nd = vn( k + 1, i, k );
			const face = segN[ k ][ i ];
			const u0 = i / n, u1 = ( i + 1 ) / n, v0 = k / ( K - 1 ), v1 = ( k + 1 ) / ( K - 1 );
			soup.tri( a, b, cc, na, nb, nc, [ u0, v0 ], [ u1, v0 ], [ u1, v1 ], c, face );
			soup.tri( a, cc, d, na, nc, nd, [ u0, v0 ], [ u1, v1 ], [ u0, v1 ], c, face );

		}

	}

}

// ---- windshield frame, wall, glass --------------------------------------------------------------

function buildShell() {

	const loop = resample( roundedLoop( WINDOW ), NL );
	const norms = loopNormals( loop );

	// bezel profile: offset out from the opening (degrees), radius of the surface, variant (1 inner lip, 0 paint)
	const R = WIND_R;
	const prof = [
		{ w: 0.0, r: R + 0.0, v: 1, s: false },
		{ w: 0.5, r: R - 0.26, v: 1, s: false },
		{ w: 0.6, r: R - 0.285, v: 0, s: false },
		{ w: 1.3, r: R - 0.30, v: 0, s: true },
		{ w: 2.4, r: R - 0.30, v: 0, s: true },
		{ w: 2.9, r: R - 0.285, v: 0, s: true },
		{ w: 3.3, r: R - 0.23, v: 0, s: true },
		{ w: 3.6, r: R - 0.16, v: 0, s: true },
		{ w: 3.85, r: R - 0.08, v: 0, s: false },
	];


	const frame = new Soup();
	const P = prof.map( ( q ) => loopRing( loop, norms, q.w ).map( ( a ) => dirOf( a[ 0 ], a[ 1 ] ).multiplyScalar( q.r ) ) );
	loftRings( frame, P, ( k ) => [ prof[ k + 1 ].v ? 1 : 0, 0, 0 ], prof.map( ( q ) => q.s ) );

	// bolts along the bezel
	const boltG = new SphereGeometry( 0.032, 8, 5 ).scale( 1, 1, 0.45 );
	const mid = loopRing( loop, norms, 1.85 );
	for ( let i = 3; i < NL; i += 8 ) {

		const d = dirOf( mid[ i ][ 0 ], mid[ i ][ 1 ] );
		const pos = d.clone().multiplyScalar( R - 0.30 );
		const back = d.clone();
		const right = new Vector3().crossVectors( UP, back ).normalize();
		const up = new Vector3().crossVectors( back, right ).normalize();
		frame.addGeometry( boltG, [ 2, 0, 0 ], basisMatrix( right, up, back, pos ) );

	}

	// wall: continue from the last bezel ring toward a pole behind the pilot
	const last = P[ P.length - 1 ];
	const pole = V( 0, 0, 1 );
	const ts = [ 0, 0.03, 0.07, 0.12, 0.19, 0.28, 0.4, 0.55, 0.72, 0.88, 1 ];
	const rLast = R - 0.08;
	const W = ts.map( ( t ) => last.map( ( p ) => {

		const d = p.clone().normalize().lerp( pole, t ).normalize();
		const s = t * t * ( 3 - 2 * t );
		return d.multiplyScalar( rLast + ( 3.55 - rLast ) * Math.min( 1, s * 1.6 ) );

	} ) );
	const wall = new Soup();
	loftRings( wall, W, [ 0, 0, 0 ], ts.map( () => true ) );

	// glass: the opening, shrunk toward its centre
	const glass = new Soup();
	const cen = [ 0, 14 ];
	const rings = [ 1, 0.8, 0.6, 0.4, 0.2, 0.0 ].map( ( s ) => loop.map( ( p ) => dirOf( cen[ 0 ] + ( p[ 0 ] - cen[ 0 ] ) * s, cen[ 1 ] + ( p[ 1 ] - cen[ 1 ] ) * s ).multiplyScalar( R + 0.0 ) ) );
	loftRings( glass, rings, [ 0, 0, 0 ], rings.map( () => true ) );

	return { frame, wall, glass };

}

// ---- dash -----------------------------------------------------------------------------------------

// profile points ( dz from the plan curve, y )
const FACE_Y1 = - 0.65;
const PROFILE = [
	[ - 0.20, - 0.31 ], // short freestanding helm; the promenade passes in front
	[ 0.0, LIP_Y ], // lip crest
	[ 0.022, FACE_TOP_Y + 0.013 ],
	[ 0.04, FACE_TOP_Y ], // top of the face
	[ 0.04 + ( FACE_TOP_Y - FACE_Y1 ) * FACE_TILT, FACE_Y1 ],
	[ 0.04 + ( FACE_TOP_Y + 0.72 ) * FACE_TILT, - 0.72 ],
];

function dashLoft( soup, x0, x1, col ) {

	const n = Math.max( 4, Math.round( ( x1 - x0 ) / 0.06 ) );
	const grid = PROFILE.map( ( q ) => {

		const row = [];
		for ( let i = 0; i <= n; i ++ ) {

			const x = x0 + ( x1 - x0 ) * i / n;
			row.push( V( x, q[ 1 ], dashZ0( x ) + q[ 0 ] ) );

		}

		return row;

	} );

	// open grid in i: build segments with their own normals
	const t1 = new Vector3(), t2 = new Vector3();
	for ( let k = 0; k < PROFILE.length - 1; k ++ ) {

		for ( let i = 0; i < n; i ++ ) {

			const a = grid[ k ][ i ], b = grid[ k ][ i + 1 ], c = grid[ k + 1 ][ i + 1 ], d = grid[ k + 1 ][ i ];
			t1.subVectors( b, a );
			t2.subVectors( d, a );
			const nn = new Vector3().crossVectors( t1, t2 ).normalize();
			nn.negate(); // outward normal of the closed profile, including the upper rear slope
			soup.quad( a, b, c, d, nn, col );

		}

	}

	// Close the rear and underside. The previous mockup only supplied the eye-facing skin.
	const rearBottom = i => V( grid[ 0 ][ i ].x, -0.72, grid[ 0 ][ i ].z );
	for ( let i = 0; i < n; i ++ ) {
		soup.quad( grid[ 0 ][ i ], grid[ 0 ][ i + 1 ], rearBottom( i + 1 ), rearBottom( i ), V( 0, 0, -1 ), col );
		soup.quad( rearBottom( i ), rearBottom( i + 1 ), grid.at( -1 )[ i + 1 ], grid.at( -1 )[ i ], V( 0, -1, 0 ), col );
	}
	for ( const side of [ 0, n ] ) {
		const cap = [ ...grid.map( row => row[ side ] ), rearBottom( side ) ];
		const center = cap.reduce( ( v, p ) => v.add( p ), new Vector3() ).multiplyScalar( 1 / cap.length );
		const normal = V( side === 0 ? -1 : 1, 0, 0 );
		for ( let i = 0; i < cap.length; i ++ ) soup.tri( center, cap[ i ], cap[ ( i + 1 ) % cap.length ], normal, normal, normal, [0,0], [0,0], [0,0], col, normal );
	}

}

function frameRect( soup, q, border, height, col, pad = 0.0 ) {

	const hw = q.w / 2 + pad, hh = q.h / 2 + pad;
	const half = height / 2;
	const mk = ( cx, cy, sx, sy ) => {

		const c = q.center.clone().addScaledVector( q.right, cx ).addScaledVector( q.up, cy ).addScaledVector( q.normal, half - 0.004 );
		const g = new RoundedBoxGeometry( sx * 2, sy * 2, half * 2, 1, Math.min( 0.0035, sx, sy, half ) );
		soup.addGeometry( g, col, basisMatrix( q.right, q.up, q.normal, c ) );

	};

	mk( 0, hh + border / 2, hw + border, border / 2 );
	mk( 0, - hh - border / 2, hw + border, border / 2 );
	mk( - hw - border / 2, 0, border / 2, hh );
	mk( hw + border / 2, 0, border / 2, hh );

}

function buildDash( quads ) {

	const dash = new Soup(), seat = new Soup();
	dash.panel = true; // flat faces carry their own coordinates for the console surface ( SurfCtx.panel )
	const TRIM = [ 1, 0, 0 ], BODY = [ 0, 0, 0 ], KNOB = [ 2, 0, 0 ];

	// Complete pilot chair, authored in eye space. Rounded cushions sit on an independent
	// composite shell; controls stay below the screen sightlines and all sides are closed.
	// It reclines as a real seat does: the pan rakes back about the swivel, the back opens about its
	// hinge at the pan's rear to 106 degrees from the pan ( 21 from vertical ), and the head restraint
	// follows the back on its posts, set forward so it stays the old distance behind the fixed eye. The
	// whole seat stands forward of where an upright one would so the reclined back clears the aisle.
	// Each part carries its frame's tilt in colour g ( the soft surface turns it upright again ).
	{
		const PAD = [4,0,0], SHELL = [5,0,0], METAL = [6,0,0];
		const D = Math.PI / 180, RAKE = 5 * D, OPEN = 16 * D, SHIFT = - 0.25, HEAD = 0.1;
		const T = ( x, y, z ) => new Matrix4().makeTranslation( x, y, z );
		const about = ( y, z, a ) => T( 0, y, z ).multiply( new Matrix4().makeRotationX( a ) ).multiply( T( 0, - y, - z ) );
		const BASE = { M: T( 0, 0, SHIFT ), a: 0 };
		const PAN = { M: BASE.M.clone().multiply( about( - 1.10, 0.20, RAKE ) ), a: RAKE }; // about the swivel
		const BACK = { M: PAN.M.clone().multiply( about( - 0.86, 0.40, OPEN ) ), a: RAKE + OPEN }; // the pan's rear edge
		const HEADF = { M: BACK.M.clone().multiply( T( 0, 0, - HEAD ) ), a: BACK.a };
		const at = ( F, x, y, z ) => F.M.clone().multiply( T( x, y, z ) );
		const tint = ( F, c ) => [ c[ 0 ], F.a, 0 ];
		const pad = ( F, x, y, z, w, h, d, r, color = PAD ) => seat.addGeometry( new RoundedBoxGeometry( w, h, d, 1, r ), tint( F, color ), at( F, x,y,z ) );
		const box = ( F, x,y,z,w,h,d,color=SHELL ) => seat.addGeometry( new BoxGeometry( w, h, d ), tint( F, color ), at( F, x,y,z ) );
		const cyl = ( F, g, color, x, y, z ) => seat.addGeometry( g, tint( F, color ), at( F, x, y, z ) );
		// Floor plate, telescopic pedestal, swivel collar and cushion pan.
		pad(BASE,0,-1.62,0.2,0.86,0.08,0.85,0.035,SHELL);
		cyl(BASE,new CylinderGeometry(0.13,0.18,0.43,16),METAL,0,-1.365,0.2);
		cyl(BASE,new CylinderGeometry(0.25,0.25,0.08,20),SHELL,0,-1.115,0.2);
		pad(PAN,0,-1.04,0.14,0.85,0.16,0.86,0.06,SHELL);
		pad(PAN,0,-0.92,0.08,0.66,0.16,0.72,0.065);
		for(const x of [-0.355,0.355]) pad(PAN,x,-0.83,0.1,0.15,0.24,0.72,0.06);
		// Recline hinge: a satin knuckle each side where the back's shell meets the pan's.
		for(const x of [-0.437,0.437]) cyl(PAN,new CylinderGeometry(0.04,0.04,0.025,8).rotateZ(Math.PI/2),METAL,x,-0.86,0.40);
		// Back shell and individually upholstered lumbar, thoracic and head sections; the lumbar
		// section stands proud of the thoracic one so the back's face follows the spine's curve.
		pad(BACK,0,-0.38,0.56,0.85,1.3,0.18,0.075,SHELL);
		pad(BACK,0,-0.63,0.418,0.64,0.36,0.20,0.06);
		pad(BACK,0,-0.21,0.445,0.60,0.43,0.16,0.055);
		pad(HEADF,0,0.23,0.49,0.48,0.32,0.17,0.06);
		for(const x of [-0.12,0.12]) cyl(HEADF,new CylinderGeometry(0.011,0.011,HEAD+0.03,6,1,true).rotateX(Math.PI/2),METAL,x,0.2,0.575+HEAD/2-0.015);
		for(const x of [-0.355,0.355]) pad(BACK,x,-0.27,0.43,0.16,0.7,0.24,0.055);
		// Piping and stitch channels have real relief; no large quilt texture on the seat.
		for(const x of [-0.25,0.25]) {
			box(PAN,x,-0.835,0.06,0.008,0.004,0.57,METAL);
			box(BACK,x,-0.25,0.358,0.006,0.33,0.004,METAL);
		}
		for(const z of [-0.16,0.02,0.2]) box(PAN,0,-0.837,z,0.49,0.003,0.005);
		// Two cantilevered arms, padded wrists and recessed controller wells, carried on the pan. They
		// ride 0.18 m further back on it than the seat moved forward, so the hands and grips stay about
		// where they were for the fixed eye, below its sightlines to Mars and the console.
		for(const sx of [-1,1]) {
			const ARM = { M: PAN.M.clone().multiply( T( 0, 0, 0.18 ) ), a: PAN.a };
			pad(ARM,sx*0.49,-0.77,0.33,0.075,0.48,0.13,0.02,SHELL);
			pad(ARM,sx*0.49,-0.55,-0.02,0.18,0.12,0.69,0.035,SHELL);
			pad(ARM,sx*0.49,-0.477,0.12,0.15,0.05,0.31,0.024);
			box(ARM,sx*0.49,-0.482,-0.22,0.14,0.015,0.17,METAL);
			cyl(ARM,new CylinderGeometry(0.028,0.035,0.035,12),SHELL,sx*0.49,-0.46,-0.22);
			cyl(ARM,new CylinderGeometry(0.012,0.016,0.09,10),METAL,sx*0.49,-0.405,-0.22);
			pad(ARM,sx*0.49,-0.35,-0.22,0.055,0.055,0.075,0.018,SHELL);
		}
		// Rear service cover, tension ribs, shoulder anchors and foot brace.
		pad(BACK,0,-0.41,0.665,0.56,0.68,0.035,0.025,SHELL);
		for(const x of [-0.32,0.32]) box(BACK,x,-0.38,0.67,0.026,0.86,0.025,METAL);
		for(const x of [-0.21,0.21]) box(BACK,x,0.12,0.60,0.10,0.045,0.12,METAL); // hidden behind the shell's top: plain blocks
		pad(BASE,0,-1.45,-0.37,0.62,0.055,0.14,0.02,METAL);
	}

	// the centre stack column, from the mockup box, in front of the dash plane
	const s0 = onDash( 669, 420 ), s1 = onDash( 923, 420 );
	const xl = s0.x, xr = s1.x;
	dashLoft( dash, - 0.72, xl, BODY );
	dashLoft( dash, xr, 0.72, BODY );
	// the stack: front on the dash plane, top at the mockup's top edge, deep behind
	const depth = 0.20;
	const front = [ s0, s1, V(xr,-0.79,dashFaceZ(xr,-0.79)), V(xl,-0.79,dashFaceZ(xl,-0.79)) ];
	const back = front.map( ( p ) => V( p.x, p.y, p.z - depth ) );
	// the front follows the dash surface exactly ( strips along x ), so the screens sit on it
	const yt = s0.y, yb = - 0.79, ns = 10;
	for ( let i = 0; i < ns; i ++ ) {

		const xa = xl + ( xr - xl ) * i / ns, xb = xl + ( xr - xl ) * ( i + 1 ) / ns;
		const a = V( xa, yt, dashFaceZ( xa, yt ) ), b = V( xb, yt, dashFaceZ( xb, yt ) ), cc = V( xb, yb, dashFaceZ( xb, yb ) ), d = V( xa, yb, dashFaceZ( xa, yb ) );
		const n = dashNormal( ( xa + xb ) / 2, ( yt + yb ) / 2 );
		dash.quad( a, b, cc, d, n, BODY );

	}

	dash.quad( front[ 0 ], front[ 1 ], back[ 1 ], back[ 0 ], UP, BODY ); // top
	dash.quad( front[ 0 ], back[ 0 ], back[ 3 ], front[ 3 ], V( - 1, 0, 0 ), BODY ); // left
	dash.quad( front[ 1 ], back[ 1 ], back[ 2 ], front[ 2 ], V( 1, 0, 0 ), BODY ); // right

	dash.quad( back[1],back[0],back[3],back[2],V(0,0,-1),BODY );
	dash.quad( front[3],front[2],back[2],back[3],V(0,-1,0),BODY );
	// Continuous plinth and layered access covers make the helm read as a built object from the promenade.
	const block = (x,y,z,w,h,d,col=BODY) => dash.addGeometry(new RoundedBoxGeometry(w,h,d,1,Math.min(0.025,h/4,d/4)),col,new Matrix4().makeTranslation(x,y,z));
	block(0,-1.285,-1.05,1.02,0.09,0.66,TRIM);
	block(0,-1.02,-1.05,0.46,0.48,0.36,BODY);
	block(0,-0.79,-1.05,1.4,0.07,0.24,TRIM);
	block(0,-0.41,-1.253,0.40,0.62,0.028,TRIM);
	block(0,-0.32,-1.272,0.31,0.32,0.018,BODY);
	for(let i=0;i<5;i++) block(0,-0.55-i*0.026,-1.274,0.26,0.008,0.015,KNOB);
	for(const x of [-0.49,0.49]) {
		const z=dashZ0(x)-0.214;
		block(x,-0.51,z,0.34,0.31,0.025,TRIM);
		for(let i=0;i<5;i++) block(x,-0.43-i*0.027,z-0.017,0.25,0.009,0.012,KNOB);
		block(x,-0.68,z-0.017,0.09,0.018,0.025,KNOB);
		for(const dx of [-0.14,0.14]) for(const y of [-0.38,-0.63]) dash.addGeometry(new CylinderGeometry(0.007,0.007,0.005,6).rotateX(Math.PI/2),[6,0,0],new Matrix4().makeTranslation(x+dx,y,z-0.018));
	}
	// Shoulder caps and inset service seams add thickness around the freestanding control wings.
	for(const sx of [-1,1]) {
		block(sx*0.713,-0.51,-0.99,0.025,0.39,0.26,TRIM);
		block(sx*0.731,-0.51,-0.99,0.012,0.25,0.16,KNOB);
	}

	// screen bezels
	for ( const k of [ 'clocks', 'nav', 'worlds', 'flight', 'galaxy' ] ) frameRect( dash, quads[ k ], k === 'worlds' ? 0.016 : 0.012, 0.014, TRIM, 0.004 );

	// recessed plates behind each screen, so a dead screen is a dark glass slab
	for ( const k of [ 'clocks', 'nav', 'worlds', 'flight', 'galaxy' ] ) {

		const q = quads[ k ];
		const c = q.center.clone().addScaledVector( q.normal, - 0.0055 );
		dash.box( c, q.right, q.up, q.normal, q.w / 2 + 0.004, q.h / 2 + 0.004, 0.003, KNOB );

	}

	// knobs, left panel and the stack's lower row
	const knobG = new CylinderGeometry( 0.011, 0.012, 0.016, 14, 1 ).rotateX( Math.PI / 2 );
	const knobs = [ [ 505, 640 ], [ 521, 640 ], [ 505, 657 ], [ 521, 657 ], [ 505, 675 ], [ 521, 675 ], [ 688, 674 ], [ 708, 674 ], [ 727, 674 ], [ 855, 674 ], [ 875, 674 ], [ 893, 674 ] ];
	for ( const [ px, py ] of knobs ) {

		const c = onDash( px, py );
		const n = dashNormal( c.x, c.y );
		const r = new Vector3().crossVectors( UP, n ).normalize();
		const u = new Vector3().crossVectors( n, r );
		dash.addGeometry( knobG, KNOB, basisMatrix( r, u, n, c.addScaledVector( n, 0.007 ) ) );

	}

	// a dark inset on the stack's lower panel
	{

		const a = onDash( 750, 668 ), b = onDash( 815, 695 );
		const n = dashNormal( a.x, a.y );
		const r = new Vector3().crossVectors( UP, n ).normalize();
		const u = new Vector3().crossVectors( n, r );
		const c = a.clone().add( b ).multiplyScalar( 0.5 ).addScaledVector( n, 0.002 );
		dash.box( c, r, u, n, a.distanceTo( b ) * 0.42, 0.017, 0.004, KNOB );

	}

	dash.seat = seat;
	return dash;

}

function buildLamps() {

	const lamps = new Soup();
	let seed = 7;
	const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
	for ( const L of LAMPS ) {

		for ( let r = 0; r < L.rows; r ++ ) {

			for ( let c = 0; c < L.cols; c ++ ) {

				const px = L.x + c * ( L.pitchPx || 14.5 ), py = L.y + r * 15;
				const p = onDash( px, py );
				const n = dashNormal( p.x, p.y );
				const rt = new Vector3().crossVectors( UP, n ).normalize();
				const up = new Vector3().crossVectors( n, rt );
				const roll = rnd();
				const bright = roll < 0.18 ? 0.06 : roll < 0.5 ? 0.45 : 1;
				const blink = rnd() < 0.15 ? 1 : 0;
				lamps.box( p.addScaledVector( n, 0.003 ), rt, up, n, 0.0072, 0.0036, 0.0025, [ bright, rnd() * 6.28, blink ] );

			}

		}

	}

	return lamps;

}

// ---- Mars ---------------------------------------------------------------------------------------------

function buildMars() {

	const mars = new Soup();
	const slabG = new RoundedBoxGeometry( MARS.slab, MARS.h, MARS.d, 3, 0.0035 );
	// slab local: x width, y height, z depth ( +z faces the pilot )
	for ( let i = 0; i < 4; i ++ ) {

		const pos = MARS.base.clone().addScaledVector( MARS.right, ( i - 1.5 ) * MARS.pitch );
		pos.y += MARS.h / 2;
		mars.addGeometry( slabG, [ i, 0, 0 ], basisMatrix( MARS.right, UP, MARS.normal, pos ) );

	}

	return mars;

}

// one of Mars' slabs on its own, in ship space ( the cockpit animates the outer two, a few millimetres, at idle )
export function buildMarsSlab( i ) {

	const soup = new Soup();
	const pos = MARS.base.clone().addScaledVector( MARS.right, ( i - 1.5 ) * MARS.pitch );
	pos.y += MARS.h / 2;
	soup.addGeometry( new RoundedBoxGeometry( MARS.slab, MARS.h, MARS.d, 3, 0.0035 ), [ i, 0, 0 ], basisMatrix( MARS.right, UP, MARS.normal, pos ) );
	return soup.toGeometry();

}

// Mars' cue lamp: a small amber lens near the top of the third slab; b is the brightness ( 0.2 resting, 1 lit )
export function buildMarsCue( b ) {

	const soup = new Soup();
	const c = MARS.base.clone().addScaledVector( MARS.right, 0.5 * MARS.pitch ).addScaledVector( MARS.normal, MARS.d / 2 + 0.0012 );
	c.y = MARS.base.y + MARS.h * ( 1 - 0.04 );
	soup.box( c, MARS.right, UP, MARS.normal, 0.009, 0.009, 0.0012, [ b, 0, 0 ] );
	return soup.toGeometry();

}

// canopy: { frame, wall, glass } geometries ( eye frame ) that replace the built-in windshield shell
export function buildCockpitGeometry( canopy = null ) {

	const quads = screenQuads();
	const shell = canopy ? { frame: { toGeometry: () => canopy.frame }, wall: { toGeometry: () => canopy.wall }, glass: { toGeometry: () => canopy.glass } } : buildShell();
	const dash = buildDash( quads );
	// Build the bezels in the same frame as the unshifted console, then lower both once.
	for ( const k in quads ) if ( k !== 'mars' ) quads[ k ].center.y -= DASH_DROP;
	const lamps = buildLamps();
	const mars = buildMars();
	const sci = buildScienceStation();
	Object.assign( quads, sci.quads );
	return {
		quads,
		frame: shell.frame.toGeometry(),
		wall: shell.wall.toGeometry(),
		glass: shell.glass.toGeometry(),
		dash: dash.toGeometry().translate( 0, - DASH_DROP, 0 ),
		scienceFrame: sci.dash.toGeometry(), // the science station's body: the cabin's panel material ( ShipGeometry merges it into cabin.frame )
		seat: mergeGeometries( [ dash.seat.toGeometry(), sci.seat.toGeometry() ] ),
		lamps: mergeGeometries( [ lamps.toGeometry().translate( 0, - DASH_DROP, 0 ), sci.lamps.toGeometry() ] ),
		mars: mars.toGeometry(),
	};

}

// ---- the science station ( layout SCIENCE_STATION ) ---------------------------------------------------------------------
// A curved desk on an arc round the seated eye, three monitors on stems above it ( SPECTRUM, EO/IR, RADIO ), the TARGET strip on a
// sloped riser at the back of the desk, a row of status lamps, a light bar along the monitors' top edges, the radio telescope's
// alignment model's pedestal and dial ( its dish and lit pointer turn: buildScienceDish, the cockpit animates them ), a swivel
// chair and a deck plate. Authored in the station's frame ( floor y = 0, the operator faces -z ) and returned in eye space:
// { dash, seat, lamps } Soups and the screen quads.
const SCI_BODY = [ 0, 0, 0 ], SCI_TRIM = [ 1, 0, 0 ], SCI_KNOB = [ 2, 0, 0 ], SCI_FLOOR = [ 3, 0, 0 ];

export function buildScienceStation() {

	const S = SCIENCE_STATION, F = scienceFrame();
	const M = basisMatrix( F.right, F.up, F.back, S.base );
	const dash = new Soup(), seat = new Soup(), lamps = new Soup();
	const L = ( x, y, z ) => F.at( x, y, z );
	const dirL = ( x, y, z ) => new Vector3().addScaledVector( F.right, x ).addScaledVector( F.up, y ).addScaledVector( F.back, z ).normalize();
	const block = ( soup, x, y, z, w, h, d, col, r = 0.02 ) => soup.addGeometry( new BoxGeometry( w, h, d ), col, new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( x, y, z ) ) );
	const ex = S.eye.x, ez = S.eye.z;
	const arcP = ( t, r, y ) => L( ex + r * Math.sin( t ), y, ez - r * Math.cos( t ) );
	const arcN = ( t, s ) => dirL( s * Math.sin( t ), 0, - s * Math.cos( t ) ); // s = 1 outward, -1 toward the operator

	// deck plate under desk and chair: a low bevelled step that sets the station apart from the bridge floor
	block( dash, 0, 0.011, - 0.25, 2.3, 0.022, 1.95, SCI_TRIM, 0.01 );

	// the desk: a ring segment round the eye, a satin edge band facing the operator, a dark top
	const N = 12, t0 = - S.deskSpan, t1 = S.deskSpan, top = S.deskY, th = 0.045, ri = S.deskIn, ro = S.deskOut;
	for ( let i = 0; i < N; i ++ ) {

		const a = t0 + ( t1 - t0 ) * i / N, b = t0 + ( t1 - t0 ) * ( i + 1 ) / N, m = ( a + b ) / 2;
		dash.quad( arcP( a, ri, top ), arcP( a, ro, top ), arcP( b, ro, top ), arcP( b, ri, top ), F.up, SCI_BODY );
		dash.quad( arcP( a, ri, top - th ), arcP( b, ri, top - th ), arcP( b, ro, top - th ), arcP( a, ro, top - th ), F.up.clone().negate(), SCI_BODY );
		dash.quad( arcP( a, ri, top ), arcP( b, ri, top ), arcP( b, ri, top - th ), arcP( a, ri, top - th ), arcN( m, - 1 ), SCI_TRIM );
		dash.quad( arcP( b, ro, top ), arcP( a, ro, top ), arcP( a, ro, top - th ), arcP( b, ro, top - th ), arcN( m, 1 ), SCI_BODY );
		// the modesty panel under the desk's back edge, down to the plate, and its inner face
		const rp = ro - 0.08, yb = 0.022;
		dash.quad( arcP( b, rp, top - th ), arcP( a, rp, top - th ), arcP( a, rp, yb ), arcP( b, rp, yb ), arcN( m, - 1 ), SCI_BODY );
		dash.quad( arcP( a, ro - 0.02, top - th ), arcP( b, ro - 0.02, top - th ), arcP( b, ro - 0.02, yb ), arcP( a, ro - 0.02, yb ), arcN( m, 1 ), SCI_BODY );
		// a lit strip along the edge band's underside ( the desk's own glow line, like the helm's )
		const g = 0.12;
		lamps.quad( arcP( a, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.012, top - th - 0.0005 ), arcP( b, ri + 0.012 + g * 0.03, top - th - 0.0005 ), arcP( a, ri + 0.012 + g * 0.03, top - th - 0.0005 ), F.up.clone().negate(), [ 0.35, 0, 0 ] );

	}

	// end pedestals under the desk's wings and a cable spine at the back
	for ( const s of [ - 1, 1 ] ) {

		const t = s * ( S.deskSpan - 0.06 ), r = ( ri + ro ) / 2 + 0.06, p = [ ex + r * Math.sin( t ), ez - r * Math.cos( t ) ];
		const w = new Matrix4().multiplyMatrices( M, new Matrix4().makeTranslation( p[ 0 ], ( top - th ) / 2 + 0.011, p[ 1 ] ) ).multiply( new Matrix4().makeRotationY( - t ) );
		dash.addGeometry( new BoxGeometry( 0.06, top - th - 0.022, ro - ri - 0.1 ), SCI_TRIM, w );

	}

	// the monitors: a dark glass plate, a satin bezel, a back shell and a stem down to the desk
	const quads = scienceQuads();
	for ( const k of SCIENCE_KEYS ) {

		const q = quads[ 'sci_' + k ];
		dash.box( q.center.clone().addScaledVector( q.normal, - 0.0055 ), q.right, q.up, q.normal, q.w / 2 + 0.004, q.h / 2 + 0.004, 0.003, SCI_KNOB );
		{ // the bezel: four plain bars ( frameRect's rounded bars cost ten times the triangles )

			const hw = q.w / 2 + 0.004, hh = q.h / 2 + 0.004, b = 0.006, z = 0.003, at = ( x, y ) => q.center.clone().addScaledVector( q.right, x ).addScaledVector( q.up, y ).addScaledVector( q.normal, z );
			dash.box( at( 0, hh + b ), q.right, q.up, q.normal, hw + 2 * b, b, 0.007, SCI_TRIM );
			dash.box( at( 0, - hh - b ), q.right, q.up, q.normal, hw + 2 * b, b, 0.007, SCI_TRIM );
			dash.box( at( hw + b, 0 ), q.right, q.up, q.normal, b, hh, 0.007, SCI_TRIM );
			dash.box( at( - hw - b, 0 ), q.right, q.up, q.normal, b, hh, 0.007, SCI_TRIM );

		}
		if ( k === 'target' ) continue;
		const back = q.center.clone().addScaledVector( q.normal, - 0.03 );
		dash.addGeometry( new BoxGeometry( q.w + 0.03, q.h + 0.03, 0.04 ), SCI_BODY, basisMatrix( q.right, q.up, q.normal, back ) );
		// the stem: from behind the monitor's lower middle straight down to the desk top
		const foot = back.clone().addScaledVector( q.normal, - 0.03 ).addScaledVector( q.up, - q.h * 0.2 );
		const yTop = foot.y, yDesk = S.base.y + top;
		dash.addGeometry( new CylinderGeometry( 0.018, 0.018, yTop - yDesk, 8 ), [ 6, 0, 0 ], new Matrix4().makeTranslation( foot.x, ( yTop + yDesk ) / 2, foot.z ) );
		dash.addGeometry( new CylinderGeometry( 0.06, 0.07, 0.014, 14 ), SCI_TRIM, new Matrix4().makeTranslation( foot.x, yDesk + 0.007, foot.z ) );
		// the light bar on the top edge, angled down at the desk
		const bar = q.center.clone().addScaledVector( q.up, q.h / 2 + 0.024 ).addScaledVector( q.normal, - 0.004 );
		dash.box( bar, q.right, q.up, q.normal, q.w / 2 - 0.02, 0.009, 0.026, SCI_TRIM );
		lamps.box( bar.clone().addScaledVector( q.up, - 0.0095 ).addScaledVector( q.normal, 0.012 ), q.right, q.up, q.normal, q.w / 2 - 0.04, 0.0012, 0.006, [ 0.4, 0, 0 ] );

	}

	// the TARGET strip's riser: a sloped block from the desk top up to the strip's back
	{

		const q = quads.sci_target;
		const back = q.center.clone().addScaledVector( q.normal, - 0.025 );
		dash.addGeometry( new BoxGeometry( q.w + 0.09, q.h + 0.06, 0.04 ), SCI_BODY, basisMatrix( q.right, q.up, q.normal, back ) );
		// two slim brackets from the strip's back down to the desk top
		const yDesk = S.base.y + top;
		for ( const sx of [ - 1, 1 ] ) {

			const b = back.clone().addScaledVector( q.right, sx * ( q.w / 2 - 0.06 ) ).addScaledVector( q.normal, - 0.03 );
			const hgt = b.y - yDesk;
			dash.addGeometry( new BoxGeometry( 0.03, hgt, 0.05 ), SCI_TRIM, basisMatrix( q.right, F.up, new Vector3().crossVectors( q.right, F.up ), new Vector3( b.x, yDesk + hgt / 2, b.z ) ) );

		}

		// status lamps either side of the strip: data link, cryo, receiver, tracking
		for ( const s of [ - 1, 1 ] ) for ( let i = 0; i < 4; i ++ ) {

			const p = q.center.clone().addScaledVector( q.right, s * ( q.w / 2 + 0.026 ) ).addScaledVector( q.up, ( 1.5 - i ) * 0.022 ).addScaledVector( q.normal, - 0.0035 );
			const b = s < 0 ? [ 1, 0.45, 0.06 ][ i % 3 ] : i === 3 ? 1 : 0.45;
			lamps.box( p, q.right, q.up, q.normal, 0.0072, 0.0036, 0.0025, [ b, i * 1.7 + s, s > 0 && i === 3 ? 1 : 0 ] );

		}

	}

	// keys: a low panel of hard keys on the desk's left wing, a trackball well on the right of centre
	{

		const t = - 0.62, r = 0.56, c = arcP( t, r, top + 0.006 ), n = F.up, rt = arcN( t + Math.PI / 2, 1 );
		const fw = new Vector3().crossVectors( rt, n );
		dash.box( c, rt, n, fw, 0.12, 0.006, 0.075, SCI_TRIM );
		for ( let i = 0; i < 4; i ++ ) for ( let j = 0; j < 3; j ++ ) dash.box( c.clone().addScaledVector( rt, ( i - 1.5 ) * 0.054 ).addScaledVector( fw, ( j - 1 ) * 0.044 ).addScaledVector( n, 0.009 ), rt, n, fw, 0.02, 0.004, 0.016, SCI_KNOB );
		const tb = arcP( 0.34, 0.5, top + 0.004 );
		dash.addGeometry( new CylinderGeometry( 0.055, 0.06, 0.012, 16 ), SCI_TRIM, new Matrix4().makeTranslation( tb.x, tb.y + 0.002, tb.z ) );
		dash.addGeometry( new SphereGeometry( 0.032, 10, 6 ), SCI_KNOB, new Matrix4().makeTranslation( tb.x, tb.y + 0.02, tb.z ) );

	}

	// the radio telescope's alignment model: a dial plate with twelve dim lamps round it ( a lit one turns to the dish's azimuth ) and
	// a yoke the dish swings in
	{

		const p = scienceDishPivot();
		const base = new Vector3( p.x, S.base.y + top, p.z );
		dash.addGeometry( new CylinderGeometry( 0.085, 0.09, 0.012, 20 ), SCI_TRIM, new Matrix4().makeTranslation( base.x, base.y + 0.006, base.z ) );
		dash.addGeometry( new CylinderGeometry( 0.066, 0.066, 0.003, 20 ), SCI_KNOB, new Matrix4().makeTranslation( base.x, base.y + 0.0135, base.z ) );
		for ( let i = 0; i < 12; i ++ ) {

			const a = i / 12 * Math.PI * 2, r = 0.076, d = new Vector3( Math.sin( a ), 0, - Math.cos( a ) );
			lamps.box( base.clone().addScaledVector( d, r ).setY( base.y + 0.0125 ), new Vector3().crossVectors( F.up, d ), F.up, d, 0.004, 0.0015, 0.004, [ 0.12, i, 0 ] );

		}

		dash.addGeometry( new CylinderGeometry( 0.012, 0.016, p.y - base.y - 0.015, 8 ), [ 6, 0, 0 ], new Matrix4().makeTranslation( p.x, ( p.y + base.y + 0.015 ) / 2, p.z ) );

	}

	// the swivel chair: five-spoke base on casters, gas column, shell seat, cushions, a back with a head pad, low arms. The seat
	// rakes 3 degrees about the column's plate and the back opens to 102 degrees from it ( 15 from vertical ) about the pan's
	// rear, carried on a J-bar spine; the head pad follows the back on its post. Each part's tilt travels in colour g, b
	// ( angle, the station's axis yaw ) for the soft surface.
	{

		const PAD = [ 4, 0, 0 ], SHELL = [ 5, 0, 0 ], METAL = [ 6, 0, 0 ];
		const D = Math.PI / 180, RAKE = 3 * D, OPEN = 12 * D, PSI = - S.yaw;
		const T = ( x, y, z ) => new Matrix4().makeTranslation( x, y, z );
		const about = ( y, z, a ) => T( 0, y, z ).multiply( new Matrix4().makeRotationX( a ) ).multiply( T( 0, - y, - z ) );
		const BASE = { M: M, a: 0 };
		const PAN = { M: M.clone().multiply( T( 0, 0, - 0.05 ) ).multiply( about( 0.6, 0.05, RAKE ) ), a: RAKE }; // slid forward on its plate
		const BACK = { M: PAN.M.clone().multiply( about( 0.74, 0.26, OPEN ) ), a: RAKE + OPEN };
		const HEADF = { M: BACK.M.clone().multiply( T( 0, 0, - 0.05 ) ), a: BACK.a };
		const at = ( F, x, y, z ) => F.M.clone().multiply( T( x, y, z ) );
		const tint = ( F, c ) => [ c[ 0 ], F.a, F.a ? PSI : 0 ];
		const pad = ( F, x, y, z, w, h, d, r, col = PAD ) => seat.addGeometry( col === PAD ? new RoundedBoxGeometry( w, h, d, 1, r ) : new BoxGeometry( w, h, d ), tint( F, col ), at( F, x, y, z ) );
		const geo = ( F, g, col, x, y, z ) => seat.addGeometry( g, tint( F, col ), at( F, x, y, z ) );
		for ( let i = 0; i < 5; i ++ ) {

			const a = i / 5 * Math.PI * 2 + 0.3;
			const m = new Matrix4().multiplyMatrices( at( BASE, 0, 0.075, 0 ), new Matrix4().makeRotationY( a ) );
			seat.addGeometry( new BoxGeometry( 0.05, 0.035, 0.34 ), SHELL, m.clone().multiply( new Matrix4().makeTranslation( 0, 0, 0.17 ) ) );
			seat.addGeometry( new SphereGeometry( 0.03, 6, 4 ), METAL, m.clone().multiply( new Matrix4().makeTranslation( 0, - 0.045, 0.32 ) ) );

		}

		geo( BASE, new CylinderGeometry( 0.06, 0.07, 0.07, 6 ), SHELL, 0, 0.1, 0 );
		geo( BASE, new CylinderGeometry( 0.032, 0.032, 0.44, 8 ), METAL, 0, 0.36, 0 );
		geo( BASE, new CylinderGeometry( 0.12, 0.12, 0.05, 12 ), SHELL, 0, 0.6, 0 );
		pad( PAN, 0, 0.66, 0.02, 0.58, 0.08, 0.56, 0.03, SHELL );
		pad( PAN, 0, 0.735, 0.0, 0.52, 0.09, 0.52, 0.04 );
		// the J-bar: a flat spine from under the pan's rear, up behind the back shell
		pad( PAN, 0, 0.635, 0.33, 0.09, 0.03, 0.16, 0, SHELL );
		pad( BACK, 0, 0.78, 0.39, 0.09, 0.3, 0.03, 0, SHELL );
		pad( BACK, 0, 1.0, 0.32, 0.56, 0.62, 0.1, 0.04, SHELL );
		pad( BACK, 0, 1.0, 0.27, 0.48, 0.5, 0.06, 0.035 );
		pad( HEADF, 0, 1.43, 0.33, 0.34, 0.18, 0.11, 0.045 );
		geo( BACK, new CylinderGeometry( 0.018, 0.018, 0.26, 6 ), METAL, 0, 1.3, 0.335 );
		for ( const s of [ - 1, 1 ] ) {

			geo( PAN, new CylinderGeometry( 0.016, 0.016, 0.2, 6 ), METAL, s * 0.28, 0.78, 0.05 );
			pad( PAN, s * 0.28, 0.89, 0.02, 0.07, 0.04, 0.3, 0.015, SHELL );

		}

	}

	return { dash, seat, lamps, quads };

}

// the alignment model's pivot ( eye space ): the centre of the dish's swing, 0.11 m over its dial on the desk
export function scienceDishPivot() {

	const S = SCIENCE_STATION, F = scienceFrame();
	const [ x, , z ] = scienceArc( S.dish[ 0 ], 0, S.dish[ 2 ] * Math.cos( S.dish[ 1 ] * DEG_ ) );
	return F.at( x, S.deskY + 0.11, z );

}
const DEG_ = Math.PI / 180;

// The dish of the alignment model: a 0.13 m paraboloid with a thick rim, a feed on three struts and a counterweight hub, its
// boresight along +y and its pivot at the origin ( the cockpit turns it ). And the dial's lit lamp, on +z of the pivot at the dial's
// radius, the dial's height below it ( turned about the vertical to the azimuth ).
export function buildScienceDish() {

	const soup = new Soup();
	const R = 0.065, D = 0.022, pts = [];
	for ( let i = 0; i <= 8; i ++ ) { const r = R * i / 8; pts.push( new Vector2( r, - D + D * ( r / R ) ** 2 ) ); }
	for ( let i = 8; i >= 0; i -- ) { const r = R * i / 8; pts.push( new Vector2( Math.max( 1e-4, r * 0.98 ), - D + D * ( r / R ) ** 2 - 0.006 ) ); }
	soup.addGeometry( new LatheGeometry( pts, 28 ), [ 6, 0, 0 ] ); // the chair material's light metal: a white dish
	soup.addGeometry( new CylinderGeometry( 0.018, 0.024, 0.03, 14 ), [ 5, 0, 0 ], new Matrix4().makeTranslation( 0, - D - 0.015, 0 ) );
	for ( let i = 0; i < 3; i ++ ) {

		const a = i / 3 * Math.PI * 2, p = new Vector3( Math.sin( a ) * R * 0.85, 0.0, Math.cos( a ) * R * 0.85 ), f = new Vector3( 0, 0.05, 0 );
		const mid = p.clone().add( f ).multiplyScalar( 0.5 ), len = p.distanceTo( f );
		const m = new Matrix4().lookAt( p, f, new Vector3( 0, 0, 1 ).applyAxisAngle( new Vector3( 0, 1, 0 ), a + 1.3 ) );
		soup.addGeometry( new CylinderGeometry( 0.002, 0.002, len, 6 ).rotateX( Math.PI / 2 ), [ 6, 0, 0 ], m.setPosition( mid ) );

	}

	soup.addGeometry( new CylinderGeometry( 0.008, 0.006, 0.016, 10 ), [ 5, 0, 0 ], new Matrix4().makeTranslation( 0, 0.052, 0 ) );
	// the yoke's axle across the dish's back
	soup.addGeometry( new CylinderGeometry( 0.006, 0.006, 0.07, 10 ).rotateZ( Math.PI / 2 ), [ 6, 0, 0 ], new Matrix4().makeTranslation( 0, - D - 0.01, 0 ) );
	const lit = new Soup();
	lit.box( new Vector3( 0, - 0.11 + 0.0135, 0.076 ), new Vector3( 1, 0, 0 ), UP, new Vector3( 0, 0, 1 ), 0.0045, 0.0018, 0.0045, [ 1, 0, 0 ] );
	return { dish: soup.toGeometry(), lit: lit.toGeometry() };

}
