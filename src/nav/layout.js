// Where things are on screen, for the HUD that has to keep clear of them.
//
//   hullRect( project, ship, out )   the craft's hull as a screen rect [ x0, y0, x1, y1 ] ( CSS px ), or null when it is behind the camera:
//                                    the ship flown's hullBox when it has one ( the Ranger ), else the Asterline's outline
//   legendRect( ui )                 the keys legend's rect, or null when it is not shown
import { Vector3 } from '../engine/math/index.js';
import { SHIP_SCALE } from '../ship/Ship.js';
import { DISC, CAB, NOZZLES, EXIT_Z, HULL } from '../ship/ShipGeometry.js';

// the Asterline's outline in hull axes ( metres, x starboard, y up, nose -z ): the disc's rim top and bottom, the nose stations and the
// nozzle exits. Projecting these points bounds the drawn craft from any chase angle.
const POINTS = [];
for ( let i = 0; i < 16; i ++ ) {

	const a = i / 16 * Math.PI * 2, x = DISC.x + DISC.radius * Math.cos( a ), z = DISC.z + DISC.radius * Math.sin( a );
	POINTS.push( [ x, CAB.floor - 0.4, z ], [ x, CAB.ceil + 0.4, z ] );

}
for ( const st of HULL ) for ( const sx of [ - 1, 1 ] ) POINTS.push( [ sx * st.w, CAB.floor, st.z ], [ sx * st.w, CAB.ceil, st.z ] );
for ( const n of NOZZLES ) for ( const sy of [ - 1, 1 ] ) POINTS.push( [ n.x + Math.sign( n.x ) * n.r, n.y + sy * n.r, EXIT_Z ] );

const MIN_W = 0.01; // the chase camera sits close to the stern: inside the default 0.05 cut the nav lines use
const PAD = 8; // px of margin on the projected box
const _v = new Vector3(), _q = [ 0, 0, 0 ];
const _box = [ 0, 1, 2, 3, 4, 5, 6, 7 ].map( () => [ 0, 0, 0 ] );

// a hull box's eight corners ( hull axes, metres )
function boxPoints( b ) {

	for ( let i = 0; i < 8; i ++ ) {

		const c = _box[ i ];
		c[ 0 ] = i & 1 ? b.max.x : b.min.x; c[ 1 ] = i & 2 ? b.max.y : b.min.y; c[ 2 ] = i & 4 ? b.max.z : b.min.z;

	}

	return _box;

}

export function hullRect( project, ship, out = [ 0, 0, 0, 0 ] ) {

	const off = ship.hull.position, pts = ship.hullBox ? boxPoints( ship.hullBox ) : POINTS; // read per call: the ship can change mid-session
	let x0 = Infinity, y0 = Infinity, x1 = - Infinity, y1 = - Infinity;
	for ( const p of pts ) {

		_v.set( p[ 0 ] + off.x, p[ 1 ] + off.y, p[ 2 ] + off.z ).applyQuaternion( ship.quaternion ).multiplyScalar( SHIP_SCALE ).add( ship.position );
		if ( ! project( _v.x, _v.y, _v.z, _q, MIN_W ) ) return null;
		x0 = Math.min( x0, _q[ 0 ] ); y0 = Math.min( y0, _q[ 1 ] ); x1 = Math.max( x1, _q[ 0 ] ); y1 = Math.max( y1, _q[ 1 ] );

	}

	out[ 0 ] = x0 - PAD; out[ 1 ] = y0 - PAD; out[ 2 ] = x1 + PAD; out[ 3 ] = y1 + PAD;
	return out;

}

export function legendRect( ui, out = [ 0, 0, 0, 0 ] ) {

	const k = ui.$ && ui.$.hotkeys;
	if ( ! k ) return null;
	const b = k.getBoundingClientRect();
	if ( b.width < 1 || b.height < 1 ) return null;
	out[ 0 ] = b.left; out[ 1 ] = b.top; out[ 2 ] = b.right; out[ 3 ] = b.bottom;
	return out;

}
