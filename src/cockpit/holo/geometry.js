import { Vector3, Matrix4, CylinderGeometry, BufferGeometry, Float32BufferAttribute } from '../../engine/index.js';

// Geometry for a holo station, eye space ( the cockpit's frame: metres from the pilot's eye, +x starboard, +y up, -z forward ).

const DEG = Math.PI / 180;

// a station's frame: base ( the floor point under the operator, eye space ) and yaw ( turns the station's forward from the bow,
// negative toward port ). x runs to the operator's right, y up, z back ( the operator faces -z ). at( x, y, z ) -> eye space
export function stationFrame( base, yaw ) {

	const right = new Vector3( Math.cos( yaw ), 0, Math.sin( yaw ) ), back = new Vector3( - Math.sin( yaw ), 0, Math.cos( yaw ) ), up = new Vector3( 0, 1, 0 );
	const at = ( x, y, z, out = new Vector3() ) => out.copy( base ).addScaledVector( right, x ).addScaledVector( up, y ).addScaledVector( back, z );
	return { base: base.clone(), yaw, right, up, back, at };

}

// a pane standing before the eye ( local eye: F's coordinates ), facing it: [ yaw ( deg, + right ), elevation of its centre ( deg ),
// horizontal distance, width ], keeping the canvas' aspect [ cw, ch ]. Returns a cockpit quad { center, right, up, normal, w, h }
export function paneQuad( F, eye, [ yd, ed, r, w ], [ cw, ch ] ) {

	const t = yd * DEG, h = w * ch / cw;
	const center = F.at( eye.x + r * Math.sin( t ), eye.y + r * Math.tan( ed * DEG ), eye.z - r * Math.cos( t ) );
	const normal = new Vector3().addScaledVector( F.right, - Math.sin( t ) ).addScaledVector( F.back, Math.cos( t ) ).normalize();
	const right = new Vector3().crossVectors( F.up, normal ).normalize();
	return { center, right, up: F.up.clone(), normal, w, h };

}

// a pad lying flat on the desk top at height y ( over F's floor ): [ yaw ( deg ), horizontal distance from the eye, width ], aspect
// [ cw, ch ]; its top edge away from the operator
export function deskQuad( F, eye, [ yd, r, w ], [ cw, ch ], y ) {

	const t = yd * DEG, h = w * ch / cw;
	const center = F.at( eye.x + r * Math.sin( t ), y + 0.002, eye.z - r * Math.cos( t ) );
	const away = new Vector3().addScaledVector( F.right, Math.sin( t ) ).addScaledVector( F.back, - Math.cos( t ) ).normalize();
	const right = new Vector3().crossVectors( away, F.up ).normalize();
	return { center, right, up: away, normal: F.up.clone(), w, h };

}

// a pane raked back from the desk top, its bottom edge on the desk: [ yaw ( deg ), horizontal distance of the bottom edge, width ],
// aspect, the desk top's height y, rake ( degrees up off the desk: 90 stands upright ). Faces the operator
export function rakedQuad( F, eye, [ yd, r, w ], [ cw, ch ], y, rake ) {

	const t = yd * DEG, h = w * ch / cw, k = rake * DEG;
	const away = new Vector3().addScaledVector( F.right, Math.sin( t ) ).addScaledVector( F.back, - Math.cos( t ) ).normalize();
	const right = new Vector3().crossVectors( away, F.up ).normalize();
	const up = away.clone().multiplyScalar( Math.cos( k ) ).addScaledVector( F.up, Math.sin( k ) );
	const normal = new Vector3().crossVectors( right, up ).normalize();
	const bottom = F.at( eye.x + r * Math.sin( t ), y + 0.003, eye.z - r * Math.cos( t ) );
	return { center: bottom.addScaledVector( up, h / 2 ), right, up, normal, w, h };

}

// a pad quad's spill rectangle for glassMaterial's pads, in a ring glass' frame ( across and away from the eye's point )
export function padRect( F, eye, q ) {

	const e = F.at( eye.x, 0, eye.z ), d = q.center.clone().sub( e );
	return { x: d.dot( F.right ), y: - d.dot( F.back ), hw: q.w / 2, hh: q.h / 2 };

}

// a quad sheet: a0 a1 one edge ( uv.y 0 ), b0 b1 the other ( uv.y 1 ), n its normal
export function sheet( a0, a1, b0, b1, n ) {

	const P = [ ...a0.toArray(), ...a1.toArray(), ...b1.toArray(), ...a0.toArray(), ...b1.toArray(), ...b0.toArray() ];
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	const N = []; for ( let i = 0; i < 6; i ++ ) N.push( n.x, n.y, n.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( N ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 ] ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// the beam from a projector bar ( a, b: its ends ) up to a pane quad's lower edge
export function beamGeometry( a, b, q, lift = 0.048 ) {

	const lo = ( s ) => q.center.clone().addScaledVector( q.right, s * q.w / 2 ).addScaledVector( q.up, - q.h / 2 );
	const L = new Vector3( 0, lift, 0 );
	const n = new Vector3().subVectors( lo( - 1 ), a ).cross( new Vector3().subVectors( b, a ) ).normalize();
	return sheet( a.clone().add( L ), b.clone().add( L ), lo( - 1 ), lo( 1 ), n );

}

// the scrim: the pane's own rectangle, a little behind it
export function scrimGeometry( q, behind = 0.012 ) {

	const c = q.center.clone().addScaledVector( q.normal, - behind );
	const P = ( sx, sy ) => c.clone().addScaledVector( q.right, sx * q.w / 2 ).addScaledVector( q.up, sy * q.h / 2 );
	return sheet( P( - 1, - 1 ), P( 1, - 1 ), P( - 1, 1 ), P( 1, 1 ), q.normal );

}

// projection glass over a ring desk about the eye ( glassMaterial shape 'ring' ): radii rIn..rOut, span radians either side, at
// height y over F's floor. Returns { geometry, edges } ( edges: glassMaterial's )
export function glassRing( F, eye, { rIn, rOut, span, y, inset = 0.028, segments = 24 } ) {

	const ri = rIn + inset, ro = rOut - inset, sp = span - inset / rOut, yy = y + 0.0012;
	const P = [], UV = [], NR = [];
	const at = ( t, r ) => F.at( eye.x + r * Math.sin( t ), yy, eye.z - r * Math.cos( t ) );
	for ( let i = 0; i < segments; i ++ ) {

		const a = - sp + 2 * sp * i / segments, b = - sp + 2 * sp * ( i + 1 ) / segments;
		for ( const [ t, r ] of [ [ a, ri ], [ a, ro ], [ b, ro ], [ a, ri ], [ b, ro ], [ b, ri ] ] ) { P.push( ...at( t, r ).toArray() ); UV.push( t, r ); NR.push( 0, 1, 0 ); }

	}
	return { geometry: geo( P, NR, UV ), edges: { rIn: ri, rOut: ro, span: sp } };

}

// projection glass on a straight desk ( glassMaterial shape 'rect' ): near: the middle of its near edge ( eye space, on the desk top ),
// right: unit across, away: unit away from the operator, w x d metres
export function glassRect( near, right, away, w, d ) {

	const up = new Vector3().crossVectors( right, away ).normalize();
	const lift = up.clone().multiplyScalar( 0.0012 );
	const at = ( x, y ) => near.clone().add( lift ).addScaledVector( right, x ).addScaledVector( away, y );
	const P = [], UV = [], NR = [];
	for ( const [ x, y ] of [ [ - w / 2, 0 ], [ w / 2, 0 ], [ w / 2, d ], [ - w / 2, 0 ], [ w / 2, d ], [ - w / 2, d ] ] ) { P.push( ...at( x, y ).toArray() ); UV.push( x, y ); NR.push( up.x, up.y, up.z ); }
	return { geometry: geo( P, NR, UV ), edges: { w, d } };

}

function geo( P, NR, UV ) {

	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( NR ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( UV ), 2 ) );
	g.userData.keepUV = true;
	return g;

}

// the projector bar into a Soup ( the cabin's frame material: cols.trim, cols.knob are its colour codes ): a low wedge from a to b on
// the desk top ( a, b: its ends, eye space, at the desk top's height + 0.03 ), a dark lens strip along it, an emitter pod at each end,
// and, with pad, a small lens facing the operator for the desk's projected pad. toward: unit, from the bar toward the operator
export function projectorBar( soup, a, b, toward, { trim, knob, deskY, pad = true } ) {

	const c = a.clone().add( b ).multiplyScalar( 0.5 ), len = a.distanceTo( b );
	const right = b.clone().sub( a ).normalize(), up = new Vector3( 0, 1, 0 ), fw = toward.clone().negate();
	soup.box( c.clone().setY( deskY + 0.022 ), right, up, fw, len / 2 + 0.03, 0.022, 0.05, trim );
	soup.box( c.clone().setY( deskY + 0.046 ), right, up, fw, len / 2, 0.003, 0.016, knob );
	for ( const p of [ a, b ] ) {

		soup.addGeometry( new CylinderGeometry( 0.032, 0.04, 0.07, 14 ), trim, new Matrix4().makeTranslation( p.x, deskY + 0.035, p.z ) );
		soup.addGeometry( new CylinderGeometry( 0.02, 0.02, 0.004, 12 ), knob, new Matrix4().makeTranslation( p.x, deskY + 0.072, p.z ) );

	}
	if ( pad ) soup.box( c.clone().setY( deskY + 0.03 ).addScaledVector( toward, 0.055 ), right, up, fw, 0.05, 0.014, 0.012, knob );

}
