import { Vector3, Vector2, RoundedBoxGeometry, BoxGeometry, CylinderGeometry, SphereGeometry, LatheGeometry, Matrix4, mergeGeometries } from '../engine/index.js';
import { Soup, basisMatrix } from './Soup.js';
import { WINDOW, WIND_R, DEG, dirOf, helmQuad, HELM, HELM_KEYS, FLOOR_Y, screenQuads, MARS, LAMPS, DASH_DROP, SCIENCE_STATION, SCIENCE_KEYS, scienceFrame, scienceArc, scienceQuads } from './layout.js';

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

// ---- the helm console ---------------------------------------------------------------------------------------------------------
// Authored in final eye space ( layout HELM: the seated eye is the origin, the floor at FLOOR_Y ). The console is a set of hard-edged
// modules, each a chamfered extrusion: a closed side profile ( s: horizontal distance out from the eye along the module's facing,
// y: height ), counter-clockwise, swept across the module's width between two capped ends; the chamfer bands are satin trim, so every
// crease of the silhouette carries a bright edge. The binnacle on the centre line steps up from the worlds desk to the nav facet and
// the clocks crest, each screen on its own facet; the two wing pods, yawed in toward the seat, carry the flight and galaxy screens
// over cabinets that run to the plinth. Fairings join the pods to the binnacle, so the whole reads as one piece. Each screen sits in
// a raised, stepped bezel on its facet, a little proud of a dark backing.

const H_BODY = [ 0, 0, 0 ], H_TRIM = [ 1, 0, 0 ], H_KNOB = [ 2, 0, 0 ], H_PANEL = [ 5, 0, 0 ];
const FACET_BACK = 0.008; // a facet's surface lies this far behind its screen's plane
const DESK_FRONT = 0.200; // the half width of the binnacle desk's front ( lip and worlds facet )

// a planar polygon ( fanned from its first point ). detail: the face carries its own coordinates ( metres from its bounding corner,
// the size in colour g, b ) so the console surface puts screws and an engraved frame on it; otherwise size 0
function face( soup, pts, n, col, detail = true ) {

	const u = pts[ 1 ].clone().sub( pts[ 0 ] ).normalize(), v = new Vector3().crossVectors( n, u );
	let uv = pts.map( ( p ) => { const d = p.clone().sub( pts[ 0 ] ); return [ d.dot( u ), d.dot( v ) ]; } );
	let c = [ col[ 0 ], 0, 0 ];
	if ( soup.panel && detail ) {

		const mu = Math.min( ...uv.map( ( q ) => q[ 0 ] ) ), mv = Math.min( ...uv.map( ( q ) => q[ 1 ] ) );
		uv = uv.map( ( q ) => [ q[ 0 ] - mu, q[ 1 ] - mv ] );
		c = [ col[ 0 ], Math.max( ...uv.map( ( q ) => q[ 0 ] ) ), Math.max( ...uv.map( ( q ) => q[ 1 ] ) ) ];

	}

	for ( let i = 1; i < pts.length - 1; i ++ ) soup.tri( pts[ 0 ], pts[ i ], pts[ i + 1 ], n, n, n, uv[ 0 ], uv[ i ], uv[ i + 1 ], c, n );

}

// the outward normal of a face from its points, turned to agree with a rough outward direction
function faceNormal( pts, rough ) {

	const n = new Vector3().crossVectors( pts[ 1 ].clone().sub( pts[ 0 ] ), pts[ pts.length - 1 ].clone().sub( pts[ 0 ] ) ).normalize();
	return n.dot( rough ) < 0 ? n.negate() : n;

}

// a counter-clockwise 2D polygon with every edge moved in by c ( mitred, the mitre clamped at sharp corners )
function inset2( P, c ) {

	const n = P.length;
	return P.map( ( p, i ) => {

		const a = P[ ( i + n - 1 ) % n ], b = P[ ( i + 1 ) % n ];
		const e1 = [ p[ 0 ] - a[ 0 ], p[ 1 ] - a[ 1 ] ], e2 = [ b[ 0 ] - p[ 0 ], b[ 1 ] - p[ 1 ] ];
		const l1 = Math.hypot( ...e1 ) || 1, l2 = Math.hypot( ...e2 ) || 1;
		const n1 = [ e1[ 1 ] / l1, - e1[ 0 ] / l1 ], n2 = [ e2[ 1 ] / l2, - e2[ 0 ] / l2 ];
		const k = c / Math.max( 0.35, 1 + n1[ 0 ] * n2[ 0 ] + n1[ 1 ] * n2[ 1 ] );
		return [ p[ 0 ] - ( n1[ 0 ] + n2[ 0 ] ) * k, p[ 1 ] - ( n1[ 1 ] + n2[ 1 ] ) * k ];

	} );

}

// ear clipping of a simple counter-clockwise 2D polygon: index triples
function earcut2( P ) {

	const idx = P.map( ( _, i ) => i ), tris = [];
	const cr = ( a, b, c ) => ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] );
	const inside = ( p, a, b, c ) => cr( a, b, p ) >= - 1e-12 && cr( b, c, p ) >= - 1e-12 && cr( c, a, p ) >= - 1e-12;
	while ( idx.length > 3 ) {

		let cut = false;
		for ( let i = 0; i < idx.length && ! cut; i ++ ) {

			const ia = idx[ ( i + idx.length - 1 ) % idx.length ], ib = idx[ i ], ic = idx[ ( i + 1 ) % idx.length ];
			const a = P[ ia ], b = P[ ib ], c = P[ ic ];
			if ( cr( a, b, c ) <= 1e-12 ) continue;
			if ( idx.some( ( j ) => j !== ia && j !== ib && j !== ic && inside( P[ j ], a, b, c ) ) ) continue;
			tris.push( [ ia, ib, ic ] );
			idx.splice( i, 1 );
			cut = true;

		}

		if ( ! cut ) throw new Error( 'helm: a module profile is not a simple counter-clockwise polygon' );

	}

	tris.push( idx.slice() );
	return tris;

}

// a module's frame: s out from the eye along yaw ( degrees, + starboard ), x across it
function helmFrame( yawDeg ) {

	const t = yawDeg * DEG;
	return { s: V( Math.sin( t ), 0, - Math.cos( t ) ), x: V( Math.cos( t ), 0, Math.sin( t ) ) };

}

const fAt = ( F, s, y, x ) => V( F.s.x * s + F.x.x * x, y, F.s.z * s + F.x.z * x );
const edgeOut = ( F, a, b ) => { const ds = b[ 0 ] - a[ 0 ], dy = b[ 1 ] - a[ 1 ], l = Math.hypot( ds, dy ) || 1; return F.s.clone().multiplyScalar( dy / l ).add( V( 0, - ds / l, 0 ) ); };

// A chamfered extrusion. P: the side profile ( counter-clockwise in s, y ); hw( s, y, side ): the half width at a profile point on
// side -1 or +1 of x0 along F.x; c: the chamfer; col( i ): the face off profile edge i
function extrude( soup, F, P, hw, c, col = () => H_BODY, x0 = 0 ) {

	const n = P.length, Q = inset2( P, c );
	const ring = ( pts, side, inset ) => pts.map( ( q, i ) => fAt( F, q[ 0 ], q[ 1 ], x0 + side * ( hw( P[ i ][ 0 ], P[ i ][ 1 ], side ) - inset ) ) );
	const L0 = ring( Q, - 1, 0 ), L1 = ring( P, - 1, c ), R1 = ring( P, 1, c ), R0 = ring( Q, 1, 0 );
	for ( let i = 0; i < n; i ++ ) {

		const j = ( i + 1 ) % n;
		if ( Math.hypot( P[ j ][ 0 ] - P[ i ][ 0 ], P[ j ][ 1 ] - P[ i ][ 1 ] ) < 1e-5 ) continue;
		const out = edgeOut( F, P[ i ], P[ j ] );
		face( soup, [ L1[ i ], L1[ j ], R1[ j ], R1[ i ] ], out, col( i ) );
		for ( const [ A, B, side ] of [ [ L0, L1, - 1 ], [ R1, R0, 1 ] ] ) {

			const pts = [ A[ i ], A[ j ], B[ j ], B[ i ] ];
			face( soup, pts, faceNormal( pts, out.clone().addScaledVector( F.x, side ) ), H_TRIM, false );

		}

	}

	for ( const [ R, side ] of [ [ L0, - 1 ], [ R0, 1 ] ] ) {

		const rough = F.x.clone().multiplyScalar( side );
		for ( const [ a, b, d ] of earcut2( Q ) ) face( soup, [ R[ a ], R[ b ], R[ d ] ], faceNormal( [ R[ a ], R[ b ], R[ d ] ], rough ), H_BODY, false );

	}

}

// a plan prism ( pts [ x, z ] ) from y0 to y1, its top edge chamfered by c
function prism( soup, pts, y0, y1, c, colSide, colTop ) {

	let P = pts.map( ( [ x, z ] ) => [ x, - z ] );
	let a = 0;
	for ( let i = 0; i < P.length; i ++ ) { const q = P[ ( i + 1 ) % P.length ]; a += P[ i ][ 0 ] * q[ 1 ] - q[ 0 ] * P[ i ][ 1 ]; }
	if ( a < 0 ) P = P.reverse();
	const I = inset2( P, c ), at = ( p, y ) => V( p[ 0 ], y, - p[ 1 ] ), n = P.length;
	for ( let i = 0; i < n; i ++ ) {

		const j = ( i + 1 ) % n, du = P[ j ][ 0 ] - P[ i ][ 0 ], dw = P[ j ][ 1 ] - P[ i ][ 1 ], l = Math.hypot( du, dw );
		const out = V( dw / l, 0, du / l );
		face( soup, [ at( P[ i ], y0 ), at( P[ j ], y0 ), at( P[ j ], y1 - c ), at( P[ i ], y1 - c ) ], out, colSide );
		const ch = [ at( P[ i ], y1 - c ), at( P[ j ], y1 - c ), at( I[ j ], y1 ), at( I[ i ], y1 ) ];
		face( soup, ch, faceNormal( ch, out.clone().add( UP ) ), H_TRIM, false );

	}

	for ( const [ i, j, k ] of earcut2( I ) ) face( soup, [ at( I[ i ], y1 ), at( I[ j ], y1 ), at( I[ k ], y1 ) ], UP, colTop, false );

}

// an inset plate on the face off profile edge a -> b of a module: inset metres in from the edge's ends and from the module's sides
function plateOn( soup, F, a, b, halfW, inset, col = H_PANEL, x0 = 0, proud = 0.003 ) {

	const A = fAt( F, a[ 0 ], a[ 1 ], x0 ), B = fAt( F, b[ 0 ], b[ 1 ], x0 ), u = B.clone().sub( A ), len = u.length();
	u.normalize();
	const n = edgeOut( F, a, b ), c = A.clone().add( B ).multiplyScalar( 0.5 ).addScaledVector( n, proud / 2 );
	soup.box( c, F.x, u, n, halfW - inset, len / 2 - inset, proud / 2 + 0.001, col );

}

// a trim strip along a module's crease at profile point p ( between the faces off p's two edges ), across its width
function creaseStrip( soup, F, P, i, halfW, x0 = 0 ) {

	const n = P.length, a = P[ ( i + n - 1 ) % n ], p = P[ i ], b = P[ ( i + 1 ) % n ];
	const out = edgeOut( F, a, p ).add( edgeOut( F, p, b ) ).normalize();
	const u = new Vector3().crossVectors( out, F.x ).normalize();
	soup.box( fAt( F, p[ 0 ], p[ 1 ], x0 ).addScaledVector( out, 0.002 ), F.x, u, out, halfW, 0.006, 0.003, H_TRIM );

}

// a ruled fairing between two modules: profile PA ( counter-clockwise in frame FA's s, y ) at FA.x = xa and profile PB, of the same
// length, at FB.x = xb, joined edge for edge and capped at both ends; col( i ): the face off profile edge i
function bridge( soup, FA, PA, xa, FB, PB, xb, col ) {

	const n = PA.length, A = PA.map( ( p ) => fAt( FA, p[ 0 ], p[ 1 ], xa ) ), B = PB.map( ( p ) => fAt( FB, p[ 0 ], p[ 1 ], xb ) );
	for ( let i = 0; i < n; i ++ ) {

		const j = ( i + 1 ) % n, rough = edgeOut( FA, PA[ i ], PA[ j ] ).add( edgeOut( FB, PB[ i ], PB[ j ] ) );
		for ( const t of [ [ A[ i ], A[ j ], B[ j ] ], [ A[ i ], B[ j ], B[ i ] ] ] ) face( soup, t, faceNormal( t, rough ), col( i ) );

	}

	const toward = B[ 0 ].clone().sub( A[ 0 ] );
	for ( const [ R, P, sign ] of [ [ A, PA, - 1 ], [ B, PB, 1 ] ] ) {

		for ( const [ a, b, d ] of earcut2( P ) ) face( soup, [ R[ a ], R[ b ], R[ d ] ], faceNormal( [ R[ a ], R[ b ], R[ d ] ], toward.clone().multiplyScalar( sign ) ), H_BODY, false );

	}

}

// a screen's bezel: a stepped frame round the screen, rising from its facet to a satin top a little proud of the glass, with
// chamfered corners, and the dark backing the glass lies on
function bezel( soup, q, border = 0.016 ) {

	const steps = [ [ 0.002, - 0.003 ], [ 0.002, 0.010 ], [ border, 0.012 ], [ border + 0.008, - FACET_BACK - 0.001 ] ];
	const ring = ( o, z ) => {

		const hx = q.w / 2 + o, hy = q.h / 2 + o, k = 0.008 + o * 0.4, pts = [];
		for ( const [ sx, sy ] of [ [ 1, 1 ], [ - 1, 1 ], [ - 1, - 1 ], [ 1, - 1 ] ] ) {

			// two points per corner, counter-clockwise
			const c1 = sx * sy > 0 ? [ sx * hx, sy * ( hy - k ) ] : [ sx * ( hx - k ), sy * hy ];
			const c2 = sx * sy > 0 ? [ sx * ( hx - k ), sy * hy ] : [ sx * hx, sy * ( hy - k ) ];
			for ( const [ x, y ] of [ c1, c2 ] ) pts.push( q.center.clone().addScaledVector( q.right, x ).addScaledVector( q.up, y ).addScaledVector( q.normal, z ) );

		}

		return pts;

	};

	const R = steps.map( ( [ o, z ] ) => ring( o, z ) );
	loftRings( soup, R, ( k ) => [ H_KNOB, H_TRIM, H_TRIM ][ k ], [ false, false, false, false ], q.center.clone().addScaledVector( q.normal, 1 ) );
	const back = [ [ 1, 1 ], [ - 1, 1 ], [ - 1, - 1 ], [ 1, - 1 ] ].map( ( [ x, y ] ) => q.center.clone().addScaledVector( q.right, x * ( q.w / 2 + 0.003 ) ).addScaledVector( q.up, y * ( q.h / 2 + 0.003 ) ).addScaledVector( q.normal, - 0.003 ) );
	face( soup, back, q.normal, H_KNOB, false );

}

// the plinth's plan ( eye space x, z ): round the pedestal and the wing cabinets, open at the front between the wings for the feet
const PLINTH = [ [ - 0.27, - 0.92 ], [ - 0.33, - 0.66 ], [ - 0.66, - 0.44 ], [ - 0.98, - 0.76 ], [ - 0.66, - 1.06 ], [ - 0.34, - 1.40 ], [ 0.34, - 1.40 ], [ 0.66, - 1.06 ], [ 0.98, - 0.76 ], [ 0.66, - 0.44 ], [ 0.33, - 0.66 ], [ 0.27, - 0.92 ] ];

function buildHelm( dash ) {

	const Q = {};
	for ( const k of HELM_KEYS ) Q[ k ] = helmQuad( k );
	const FL = FLOOR_Y + 0.075; // the plinth's top
	// a point on screen q's facet, t metres along its up axis from its centre, in frame F's ( s, y )
	const fp = ( F, q, t ) => { const p = q.center.clone().addScaledVector( q.up, t ).addScaledVector( q.normal, - FACET_BACK ); return [ p.dot( F.s ), p.y ]; };
	const nrm2 = ( F, q ) => [ q.normal.dot( F.s ), q.normal.y ]; // a screen's normal in F's ( s, y )
	const plus = ( p, d, k = 1 ) => [ p[ 0 ] + d[ 0 ] * k, p[ 1 ] + d[ 1 ] * k ];

	prism( dash, PLINTH, FLOOR_Y, FL, 0.012, H_KNOB, H_BODY );

	// the pedestal under the binnacle: leaning back from the knees, a kick step at its foot
	const F0 = helmFrame( 0 );
	{

		const P = [ [ 1.0, FL ], [ 1.32, FL ], [ 1.28, - 0.79 ], [ 0.93, - 0.79 ], [ 0.965, - 1.49 ] ];
		extrude( dash, F0, P, ( s, y ) => 0.215 + 0.035 * ( y - FL ) / ( - 0.79 - FL ), 0.018 );
		plateOn( dash, F0, P[ 3 ], P[ 4 ], 0.23, 0.05 );
		for ( let i = 0; i < 6; i ++ ) {

			// vent slats low on the front plate
			const t = 0.62 + i * 0.045, a = plus( P[ 3 ], [ P[ 4 ][ 0 ] - P[ 3 ][ 0 ], P[ 4 ][ 1 ] - P[ 3 ][ 1 ] ], t ), b = plus( a, [ P[ 4 ][ 0 ] - P[ 3 ][ 0 ], P[ 4 ][ 1 ] - P[ 3 ][ 1 ] ], 0.012 );
			plateOn( dash, F0, a, b, 0.14, 0, H_KNOB, 0, 0.007 );

		}

	}

	// the binnacle: lip, worlds desk, nav facet, clocks crest under a short visor, the hood running back to the rear face
	let bin;
	{

		const W = Q.worlds, N = Q.nav, C = Q.clocks;
		const W0 = fp( F0, W, - W.h / 2 - 0.062 ), W1 = fp( F0, W, W.h / 2 + 0.03 );
		const N0 = fp( F0, N, - N.h / 2 - 0.03 ), N1 = fp( F0, N, N.h / 2 + 0.03 );
		const C0 = fp( F0, C, - C.h / 2 - 0.03 ), C1 = fp( F0, C, C.h / 2 + 0.02 );
		const V1 = plus( C1, nrm2( F0, C ), 0.018 ); // the visor's lip
		const K = [ V1[ 0 ] + 0.045, V1[ 1 ] - 0.006 ];
		const Hb = [ 1.17, K[ 1 ] - 0.03 ], R1 = [ 1.30, K[ 1 ] - 0.10 ], R2 = [ 1.33, - 0.70 ];
		const L1 = [ W0[ 0 ] - 0.022, W0[ 1 ] - 0.02 ], L2 = [ W0[ 0 ] - 0.012, W0[ 1 ] - 0.075 ];
		// the desk: lip, worlds facet, and a hood that runs back inside the head
		const D = [ [ L2[ 0 ] + 0.15, - 0.80 ], [ 1.24, - 0.80 ], R2, [ 1.30, N0[ 1 ] - 0.06 ], [ N0[ 0 ] + 0.04, N0[ 1 ] - 0.02 ], W1, W0, L1, L2 ];
		// the desk's front narrows to just past the worlds bezel, so the wing screens' inner corners are seen past it
		extrude( dash, F0, D, ( s, y ) => s < 0.75 && y > - 0.70 ? DESK_FRONT : 0.235, 0.02, ( i ) => i === 7 ? H_TRIM : H_BODY );
		creaseStrip( dash, F0, D, 7, DESK_FRONT - 0.02 );
		plateOn( dash, F0, D[ 2 ], D[ 3 ], 0.235, 0.05 ); // the rear access cover
		plateOn( dash, F0, D[ 0 ], D[ 1 ], 0.235, 0.05 ); // the underside
		// the head over it, wider: the nav facet, the clocks crest under a short visor, the hood back to the rear face
		const Hd = [ [ N0[ 0 ] + 0.02, N0[ 1 ] - 0.05 ], [ R1[ 0 ] - 0.02, N0[ 1 ] - 0.09 ], R1, Hb, K, V1, C1, C0, N1, N0 ];
		extrude( dash, F0, Hd, () => 0.30, 0.02 );
		for ( const i of [ 4, 5 ] ) creaseStrip( dash, F0, Hd, i, 0.28 );
		plateOn( dash, F0, Hd[ 1 ], Hd[ 2 ], 0.30, 0.045 );
		// the spine: a low ridge down the middle of the hood, from the crest to the rear face
		const S = [ [ K[ 0 ] + 0.03, K[ 1 ] - 0.012 ], [ R1[ 0 ] - 0.01, R1[ 1 ] - 0.01 ], [ R1[ 0 ] - 0.03, R1[ 1 ] + 0.02 ], [ Hb[ 0 ], Hb[ 1 ] + 0.012 ], [ K[ 0 ] + 0.07, K[ 1 ] - 0.002 ] ];
		extrude( dash, F0, S, () => 0.05, 0.008 );
		bin = { L1, L2, N0, R1 };

	}

	// the wing pods: a cabinet from the plinth up to the screen's facet, a visor over it, an outer cheek that wraps toward the seat
	for ( const k of [ 'flight', 'galaxy' ] ) {

		const q = Q[ k ], F = helmFrame( HELM[ k ][ 0 ] ), out = Math.sign( HELM[ k ][ 0 ] ); // the outer side along F.x
		// no visor here: Mars' screen, docked beside the starboard wing, is seen over its top edge
		const F0p = fp( F, q, - q.h / 2 - 0.065 ), F1p = fp( F, q, q.h / 2 + 0.024 ), V1 = plus( F1p, nrm2( F, q ), 0.008 );
		const K = [ V1[ 0 ] + 0.03, V1[ 1 ] - 0.006 ], Hb = [ K[ 0 ] + 0.12, K[ 1 ] - 0.075 ];
		const L1 = [ F0p[ 0 ] - 0.02, F0p[ 1 ] - 0.02 ], L2 = [ F0p[ 0 ] - 0.01, F0p[ 1 ] - 0.07 ];
		const P = [ [ 0.82, FL ], [ 1.13, FL ], [ 1.15, - 0.70 ], [ 1.13, Hb[ 1 ] - 0.08 ], Hb, K, V1, F1p, F0p, L1, L2, [ 0.75, - 0.86 ], [ 0.75, - 1.47 ], [ 0.82, - 1.51 ] ];
		const hw = ( s, y, side ) => side === out ? ( s < 0.72 ? 0.225 : 0.25 ) : ( y > - 0.82 ? 0.215 : 0.12 );
		extrude( dash, F, P, hw, 0.02, ( i ) => i === 9 ? H_TRIM : H_BODY );
		for ( const i of [ 5, 9 ] ) creaseStrip( dash, F, P, i, 0.19 );
		plateOn( dash, F, P[ 11 ], P[ 12 ], 0.17, 0.05, H_PANEL, out * 0.05 ); // the cabinet front
		plateOn( dash, F, P[ 1 ], P[ 2 ], 0.18, 0.06, H_PANEL, out * 0.035 ); // the cabinet back
		// the outer cheek: a blade standing proud of the cabinet's end, swept forward over the screen's outer edge
		const B = [ [ 0.72, - 0.86 ], [ 1.10, - 0.78 ], [ 1.08, - 0.54 ], [ K[ 0 ] + 0.02, K[ 1 ] - 0.03 ], [ V1[ 0 ] - 0.015, V1[ 1 ] - 0.03 ], [ 0.70, - 0.56 ] ];
		extrude( dash, F, B, () => 0.013, 0.005, () => H_TRIM, out * 0.262 );
		// two knobs at the ends of the lamp row under the screen
		const knob = new CylinderGeometry( 0.012, 0.013, 0.016, 12, 1 ).rotateX( Math.PI / 2 );
		for ( const x of [ - 0.16, 0.16 ] ) {

			const c = q.center.clone().addScaledVector( q.right, x ).addScaledVector( q.up, - q.h / 2 - 0.042 ).addScaledVector( q.normal, - FACET_BACK + 0.008 );
			dash.addGeometry( knob, H_KNOB, basisMatrix( q.right, q.up, q.normal, c ) );

		}

		// the fairing that joins the pod to the binnacle: its ends lie inside the two modules, its deck runs level from lip to lip
		// ( under the sight lines to the screens' inner corners ), then a shoulder rises behind the screens from the pod's crest to
		// the binnacle's head; the lip's satin band carries straight across, so the console reads as one piece. Below it a web
		// closes the back of the knee well.
		const sb = - out; // the binnacle's side toward this pod, along F0.x
		const fA = [ [ bin.L2[ 0 ] + 0.15, - 0.80 ], [ 1.22, - 0.80 ], [ 1.29, - 0.70 ], [ 1.20, bin.R1[ 1 ] - 0.04 ], [ bin.N0[ 0 ] + 0.10, bin.N0[ 1 ] + 0.01 ], [ bin.L1[ 0 ] + 0.21, bin.L1[ 1 ] ], bin.L1, bin.L2 ];
		const fB = [ [ 0.72, - 0.80 ], [ 1.10, - 0.80 ], [ 1.13, - 0.70 ], [ Hb[ 0 ], Hb[ 1 ] - 0.012 ], [ K[ 0 ], K[ 1 ] - 0.012 ], [ L1[ 0 ] + 0.12, L1[ 1 ] ], L1, L2 ];
		bridge( dash, F0, fA, sb * ( DESK_FRONT - 0.008 ), F, fB, - out * 0.20, ( i ) => i === 6 ? H_TRIM : H_BODY );
		bridge( dash, F0, [ [ 1.02, FL ], [ 1.27, FL ], [ 1.25, - 0.76 ], [ 0.96, - 0.76 ], [ 0.99, - 1.45 ] ], sb * 0.20, F, [ [ 0.85, FL ], [ 1.10, FL ], [ 1.12, - 0.76 ], [ 0.80, - 0.76 ], [ 0.80, - 1.45 ] ], - out * 0.10, () => H_BODY );

	}

	for ( const k of HELM_KEYS ) bezel( dash, Q[ k ], k === 'clocks' ? 0.014 : 0.018 );

}

function buildDash( quads ) {

	const dash = new Soup(), seat = new Soup();
	dash.panel = true; // flat faces carry their own coordinates for the console surface ( SurfCtx.panel )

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

	// the console itself ( the chair above is its own block )
	buildHelm( dash );

	dash.seat = seat;
	return dash;

}

function buildLamps() {

	const lamps = new Soup();
	let seed = 7;
	const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
	for ( const L of LAMPS ) {

		const q = helmQuad( L.on );
		for ( let r = 0; r < L.rows; r ++ ) {

			for ( let c = 0; c < L.cols; c ++ ) {

				const p = q.center.clone().addScaledVector( q.right, L.x + c * L.pitch ).addScaledVector( q.up, L.y - r * L.pitch ).addScaledVector( q.normal, - FACET_BACK + 0.002 );
				const roll = rnd();
				const bright = roll < 0.18 ? 0.06 : roll < 0.5 ? 0.45 : 1;
				const blink = rnd() < 0.15 ? 1 : 0;
				lamps.box( p, q.right, q.up, q.normal, 0.0072, 0.0036, 0.0025, [ bright, rnd() * 6.28, blink ] );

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
	// screenQuads hands the helm quads back DASH_DROP high ( its contract with the lights ); the console is built at final height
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
		dash: dash.toGeometry(),
		scienceFrame: sci.dash.toGeometry(), // the science station's body: the cabin's panel material ( ShipGeometry merges it into cabin.frame )
		seat: mergeGeometries( [ dash.seat.toGeometry(), sci.seat.toGeometry() ] ),
		lamps: mergeGeometries( [ lamps.toGeometry(), sci.lamps.toGeometry() ] ),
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

	swivelChair( seat, M, S.yaw );

	return { dash, seat, lamps, quads };

}

// the swivel chair: five-spoke base on casters, gas column, shell seat, cushions, a back with a head pad, low arms. The seat
// rakes 3 degrees about the column's plate and the back opens to 102 degrees from it ( 15 from vertical ) about the pan's
// rear, carried on a J-bar spine; the head pad follows the back on its post. Each part's tilt travels in colour g, b
// ( angle, the station's axis yaw ) for the soft surface.
// ( exported so the holo browser's desk seats its operator in the same chair ). seat: the Soup; M: the station frame's matrix; yaw: its yaw
export function swivelChair( seat, M, yaw ) {

	const PAD = [ 4, 0, 0 ], SHELL = [ 5, 0, 0 ], METAL = [ 6, 0, 0 ];
	const D = Math.PI / 180, RAKE = 3 * D, OPEN = 12 * D, PSI = - yaw;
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
