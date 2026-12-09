import {
 BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, TorusGeometry, ConeGeometry, CylinderGeometry,
 mergeGeometries, Vector2, Vector3, Quaternion,
} from '../engine/index.js';
import { buildCockpitGeometry } from '../cockpit/CockpitBuild.js';

// Asterline 07: an original observatory launch. A wide glazed bow grows from a dark pressure keel;
// copper service bands run aft into two outboard cooling shoulders and three fusion bells.
// Hull coordinates are metres, forward -Z. Only the group transform enters world space, through
// MeshRenderer's floating origin. The bridge and exterior share the exact same pane boundaries.
const Y = new Vector3( 0, 1, 0 );
const V3 = ( x, y, z ) => new Vector3( x, y, z );
export const SHIP_NAME = 'Asterline 07';
export const SEAT = V3( 0, 0.71, -3.4 );
export const COCKPIT_EYE = V3( 0, 0, 0 );
export const HULL_OFFSET = SEAT.clone().negate();
export const CENTER_OFFSET = HULL_OFFSET.clone();
export const HULL_WIDE = 1.65;
// Keep the tidal model's physical end points at -9 and +9.4 metres.
export const HULL = [ { z: -9, w: 1.8 }, { z: -5.5, w: 3.75 }, { z: 0, w: 2.6 }, { z: 8.6, w: 2.4 } ];
export const RING_P = [ [-1.8,-8], [1.8,-8], [2.95,-7], [3.55,-5.5], [3.55,-2.8], [2.4,-0.5], [2.4,5.7], [-2.4,5.7], [-2.4,-0.5], [-3.55,-2.8], [-3.55,-5.5], [-2.95,-7] ];
export const CAB = { floor: -0.95, ceil: 2.6, halfW: 3.55, zFront: -8, zAft: 5.7 };
export const NOZZLE_Z = 8.15, EXIT_Z = 9.4, NOZZLE_LEN = EXIT_Z - NOZZLE_Z;
export const NOZZLES = [ { name: 'centre', x: 0, y: -0.1, r: 0.66 }, { name: 'port', x: -3.25, y: 0.1, r: 0.8 }, { name: 'starboard', x: 3.25, y: 0.1, r: 0.8 } ].map( n => ( { ...n, throatR: n.r * 0.36 } ) );
export const THROAT_Z = NOZZLE_Z + 0.28 * NOZZLE_LEN;
export const PLUME_SCALE = n => n.r / 0.95;
export const RCS_QUADS = [ [-3.5,0,-5.5], [3.5,0,-5.5], [-4,0.1,6.6], [4,0.1,6.6] ].map( (p,i) => ({name: 'attitude pod ' + i, x:p[0], y:p[1], z:p[2]}) );
export const RCS_THRUSTERS = [];
for ( const q of RCS_QUADS ) for ( const d of [ [0,1,0], [0,-1,0], [0,0,-1], [0,0,1] ] ) {
 const dir = V3(...d), pos = V3(q.x,q.y,q.z).addScaledVector(dir,0.3);
 RCS_THRUSTERS.push({quad:q.name,dir,pos,torque:pos.clone().cross(dir.clone().negate())});
}

class Mesher {

	constructor() { this.p = []; this.n = []; }

	tri( a, b, c, h ) {

		const n = new Vector3().crossVectors( new Vector3().subVectors( b, a ), new Vector3().subVectors( c, a ) );
		if ( n.lengthSq() < 1e-14 ) return;
		n.normalize();
		const mid = new Vector3().add( a ).add( b ).add( c ).multiplyScalar( 1 / 3 );
		const d = h.isVector3 ? n.dot( mid.clone().sub( h ) ) : n.dot( h.n );
		if ( d < 0 ) { n.negate(); [ b, c ] = [ c, b ]; }
		this.p.push( a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z );
		for ( let i = 0; i < 3; i ++ ) this.n.push( n.x, n.y, n.z );

	}

	// planar quad a b c d ( in order ), cut into cells no longer than `cell` metres
	quad( a, b, c, d, h, cell = 0.8 ) {

		const nu = Math.max( 1, Math.ceil( Math.max( a.distanceTo( b ), d.distanceTo( c ) ) / cell ) );
		const nv = Math.max( 1, Math.ceil( Math.max( a.distanceTo( d ), b.distanceTo( c ) ) / cell ) );
		const P = ( i, j ) => {

			const u = i / nu, v = j / nv;
			return a.clone().lerp( b, u ).lerp( d.clone().lerp( c, u ), v );

		};

		for ( let i = 0; i < nu; i ++ ) for ( let j = 0; j < nv; j ++ ) {

			const p00 = P( i, j ), p10 = P( i + 1, j ), p11 = P( i + 1, j + 1 ), p01 = P( i, j + 1 );
			this.tri( p00, p10, p11, h );
			this.tri( p00, p11, p01, h );

		}

	}

	poly( pts, h ) {

		for ( let i = 1; i < pts.length - 1; i ++ ) this.tri( pts[ 0 ], pts[ i ], pts[ i + 1 ], h );

	}

	// a triangle cut into 4^level cells
	tess( a, b, c, h, level = 2 ) {

		if ( level <= 0 ) { this.tri( a, b, c, h ); return; }
		const ab = a.clone().lerp( b, 0.5 ), bc = b.clone().lerp( c, 0.5 ), ca = c.clone().lerp( a, 0.5 );
		this.tess( a, ab, ca, h, level - 1 ); this.tess( ab, b, bc, h, level - 1 );
		this.tess( ca, bc, c, h, level - 1 ); this.tess( ab, bc, ca, h, level - 1 );

	}

	box( c, hx, hy, hz ) {

		const faces = [ [ 1, 0, 0 ], [ - 1, 0, 0 ], [ 0, 1, 0 ], [ 0, - 1, 0 ], [ 0, 0, 1 ], [ 0, 0, - 1 ] ];
		for ( const f of faces ) {

			const n = V3( ...f ), s = V3( f[ 1 ] || f[ 2 ] ? 1 : 0, f[ 0 ] ? 1 : 0, 0 ), t = V3( 0, 0, 0 );
			const ax = [ V3( 1, 0, 0 ), V3( 0, 1, 0 ), V3( 0, 0, 1 ) ], hs = [ hx, hy, hz ];
			const k = f.findIndex( ( v ) => v !== 0 );
			const o = ( k + 1 ) % 3, q = ( k + 2 ) % 3;
			const ctr = c.clone().addScaledVector( n, hs[ k ] );
			const e1 = ax[ o ].clone().multiplyScalar( hs[ o ] ), e2 = ax[ q ].clone().multiplyScalar( hs[ q ] );
			void s; void t;
			this.quad( ctr.clone().sub( e1 ).sub( e2 ), ctr.clone().add( e1 ).sub( e2 ), ctr.clone().add( e1 ).add( e2 ), ctr.clone().sub( e1 ).add( e2 ), { n }, 9 );

		}

	}

	bevelBox( c, hx, hy, hz, r = 0.12 ) {
		const hs=[hx,hy,hz], axes=[V3(1,0,0),V3(0,1,0),V3(0,0,1)];
		r=Math.min(r,hx*0.4,hy*0.4,hz*0.4);
		const point=(v)=>c.clone().add(V3(...v));
		for(let k=0;k<3;k++) for(const sign of [-1,1]) {
			const u=(k+1)%3,v=(k+2)%3;
			const p=(a,b)=>{const q=[0,0,0];q[k]=sign*hs[k];q[u]=a*(hs[u]-r);q[v]=b*(hs[v]-r);return point(q);};
			this.quad(p(-1,-1),p(1,-1),p(1,1),p(-1,1),{n:axes[k].clone().multiplyScalar(sign)},2);
		}
		for(let k=0;k<3;k++) {
			const u=(k+1)%3,v=(k+2)%3;
			for(const a of [-1,1]) for(const b of [-1,1]) {
				const p=(t,side)=>{const q=[0,0,0];q[k]=t*(hs[k]-r);q[u]=a*(hs[u]-(side?r:0));q[v]=b*(hs[v]-(side?0:r));return point(q);};
				this.quad(p(-1,0),p(1,0),p(1,1),p(-1,1),c,2);
			}
		}
		for(const x of [-1,1]) for(const y of [-1,1]) for(const z of [-1,1]) {
			const signs=[x,y,z], pts=hs.map((_,k)=>point(hs.map((h,j)=>signs[j]*(h-(j===k?0:r)))));
			this.tri(...pts,c);
		}
	}

	geometry( { color = null } = {} ) {

		const g = new BufferGeometry();
		g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( this.p ), 3 ) );
		g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( this.n ), 3 ) );
		const cnt = this.p.length / 3;
		g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( cnt * 2 ), 2 ) );
		if ( color ) {

			const c = new Float32Array( cnt * 3 );
			for ( let i = 0; i < cnt; i ++ ) c.set( color, i * 3 );
			g.setAttribute( 'color', new Float32BufferAttribute( c, 3 ) );
			g.userData.keepUV = true;

		}

		return g;

	}

	get empty() { return this.p.length === 0; }

}

// non-indexed position / normal / uv, from a three-style primitive
function clean( g ) {

	const n = g.index ? g.toNonIndexed() : g;
	const out = new BufferGeometry();
	out.setAttribute( 'position', new Float32BufferAttribute( n.attributes.position.array.slice(), 3 ) );
	if ( ! n.attributes.normal ) n.computeVertexNormals();
	out.setAttribute( 'normal', new Float32BufferAttribute( n.attributes.normal.array.slice(), 3 ) );
	out.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( n.attributes.position.count * 2 ), 2 ) );
	return out;

}

const merge = ( list ) => mergeGeometries( list.filter( Boolean ) );

const BELL = {
	outer: [ [ 0.4, 0 ], [ 0.33, 0.08 ], [ 0.37, 0.19 ], [ 0.5, 0.39 ], [ 0.66, 0.61 ], [ 0.84, 0.83 ], [ 1.0, 1.0 ] ],
	inner: [ [ 0.95, 1.0 ], [ 0.8, 0.83 ], [ 0.61, 0.61 ], [ 0.44, 0.39 ], [ 0.31, 0.19 ], [ 0.25, 0.08 ], [ 0.0, 0.08 ] ],
};

function buildNozzle() {

	const parts = [];
	for ( const n of NOZZLES ) {

		const pts = [ ...BELL.outer, [ 1.02, 1.008 ], ...BELL.inner ].map( ( p ) => new Vector2( p[ 0 ] * n.r, p[ 1 ] * NOZZLE_LEN ) );
		parts.push( clean( new LatheGeometry( pts, 28 ).rotateX( Math.PI / 2 ).translate( n.x, n.y, NOZZLE_Z ) ) );

	}

	return merge( parts );

}

// unit plume cone: base radius 1 at z = 0, apex at z = 1
export function plumeGeometry() {

	return clean( new ConeGeometry( 1, 1, 28, 10, true ).translate( 0, 0.5, 0 ).rotateX( Math.PI / 2 ) );

}

// unit exhaust sheath: open tube, z 0 at the nozzle to 1, radius 1 flaring to 1.5
export function exhaustGeometry() {

	const pts = [];
	for ( let i = 0; i <= 14; i ++ ) { const t = i / 14; pts.push( new Vector2( 1 + 0.5 * t, t ) ); }
	return clean( new LatheGeometry( pts, 24 ).rotateX( Math.PI / 2 ) );

}

// unit disc (radius 1, normal along z)
export function throatGeometry() {

	return clean( new LatheGeometry( [ new Vector2( 0, 0 ), new Vector2( 1, 0 ) ], 20 ).rotateX( Math.PI / 2 ) );

}

const toEye = g => g.translate( -SEAT.x, -SEAT.y, -SEAT.z );
const WINDOW_EDGES = [ 0, 1, 2, 3, 9, 10, 11 ];
const SILL = -0.12;
const basePoint = ( i, y ) => V3( RING_P[i][0], y, RING_P[i][1] );
const roofPoint = i => {
 const [x,z] = RING_P[i];
 return V3( x, z < -0.5 ? CAB.ceil : 1.95, z );
};
const panes = WINDOW_EDGES.map( i => {
 const j = ( i + 1 ) % RING_P.length;
 const a = basePoint(i,SILL), b = basePoint(j,SILL), c = roofPoint(j), d = roofPoint(i);
 // A 55 mm structural mullion, shared by adjacent panes, plus a recessed upper gasket.
 const t = 0.0275 / a.distanceTo(b);
 return { name: i === 0 ? 'front' : i < 4 ? 'starboard' : 'port', index: i,
  pts: [a.clone().lerp(b,t), b.clone().lerp(a,t), c.clone().lerp(d,t).add(V3(0,-0.06,0)), d.clone().lerp(c,t).add(V3(0,-0.06,0))] };
} );

const eyeWindows = panes.map( w => ({ ...w, pts: w.pts.map( p => p.clone().sub(SEAT) ) }) );
export function cockpitWindows() {
 return eyeWindows;
}

function beam( m, a, b, radius = 0.035 ) {
 const axis = b.clone().sub(a).normalize();
 const u = new Vector3().crossVectors(axis, Math.abs(axis.y) > 0.95 ? V3(1,0,0) : Y).normalize().multiplyScalar(radius);
 const v = new Vector3().crossVectors(axis,u).normalize().multiplyScalar(radius);
 const ring = p => [p.clone().add(u).add(v),p.clone().sub(u).add(v),p.clone().sub(u).sub(v),p.clone().add(u).sub(v)];
 const A = ring(a), B = ring(b), mid = a.clone().add(b).multiplyScalar(0.5);
 for(let i=0;i<4;i++) m.quad(A[i],A[(i+1)%4],B[(i+1)%4],B[i],mid,1.5);
 m.poly(A,mid); m.poly(B,mid);
}

// Continuous pressure shell: floor, side sills, solid aft walls and bevelled crown. Both views
// use this builder, so stepping to the glass never reveals a second, incompatible exterior wall.
function shell( inside ) {
 const frame = new Mesher(), wall = new Mesher(), glass = new Mesher();
 const ref = V3(0,0.6,-2);
 const face = ( m, a,b,c,d,cell=1.5 ) => {
  const n = new Vector3().crossVectors(b.clone().sub(a),c.clone().sub(a)).normalize();
  if(n.dot(a.clone().sub(ref)) < 0) n.negate();
  if(inside) n.negate();
  m.quad(a,b,c,d,{n},cell);
 };
 for(let i=0;i<RING_P.length;i++) {
  const j=(i+1)%RING_P.length;
  const a=basePoint(i,CAB.floor), b=basePoint(j,CAB.floor), c=roofPoint(j), d=roofPoint(i);
  if(WINDOW_EDGES.includes(i)) {
   face(frame,a,b,basePoint(j,SILL),basePoint(i,SILL));
   beam(frame,basePoint(i,SILL),d,0.0275);
   beam(frame,d,c,0.055);
   beam(frame,basePoint(i,SILL),basePoint(j,SILL),0.045);
  } else face(wall,a,b,c,d);
  const crownA=d.clone().multiply(V3(0.83,1,1)); crownA.y+=0.22;
  const crownB=c.clone().multiply(V3(0.83,1,1)); crownB.y+=0.22;
  face(frame,d,c,crownB,crownA);
  // Triangular roof fan, with deliberate folded facets at the bridge/aft transition.
  const rc=V3(0,2.4,-1);
  const rn = { n: inside ? V3(0,-1,0) : Y };
  frame.tess(crownA,crownB,rc,rn,1);
  // A sealed step-free deck; the exterior lower armour continues below it.
  frame.tess(a,b,V3(0,CAB.floor,-1),{n:inside?Y:V3(0,-1,0)},1);
 }
 for(const w of panes) {
  const p=w.pts;
  face(glass,...p,5);
 }
 return {frame,wall,glass};
}

// The lighting is authored in hull metres and reused by the material's local light falloff.
// Blue bridge perimeter and amber aft task lamps keep the dark-adapted observation deck quiet.
export const CABIN_LIGHTS = [
 {a:[-3.1,-0.65,-5.7],b:[-3.1,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[3.1,-0.65,-5.7],b:[3.1,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[-1.6,1.83,0.2],b:[-1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[1.6,1.83,0.2],b:[1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[-1,2.3,-4.2],b:[1,2.3,-4.2],col:[0.45,0.7,1],k:0.6},
 {a:[0,0.2,-4.5],b:[0,0.2,-4.5],col:[0.2,0.5,1],k:0.8,glow:true},
];

const box = (x0,z0,x1,z1) => ({min:[x0-SEAT.x,CAB.floor-SEAT.y,z0-SEAT.z],max:[x1-SEAT.x,CAB.floor-SEAT.y+0.02,z1-SEAT.z]});
// Obstacles include body clearance. The pressure-shell footprint follows the facets rather than a bounding box.
export const CABIN_WALK = {
 eye:1.65, floor:CAB.floor-SEAT.y, ceiling:1.95-SEAT.y,
 seat:[-1.3,CAB.floor-SEAT.y,0.2],
 areas:[box(-3.55,-8,3.55,5.7)],
 boundary:RING_P.map(([x,z])=>[x-SEAT.x,z-SEAT.z]), radius:0.23,
 obstacles:[
  box(-1.04,-5.22,1.03,-3.86), // freestanding helm and its rounded shoulders
  box(-0.65,-3.92,0.65,-2.37), // pilot chair, arms and pedestal
  box(1.38,-6.05,2.6,-4.85), // Mars robot rack, including its rotated slab corners
  box(-2.4,0.5,-1.35,3.7), // aft lounge bench
  box(1.5,0.1,2.4,4.7), // equipment cabinets
 ],
};

export function buildExteriorGeometry() {
 const s=shell(false), hull=s.frame, tiles=new Mesher(), carbon=s.wall, edge=new Mesher(), metal=new Mesher();
 const metals=[];
 // A thick faceted keel, with a projecting bow bumper and shoulder service bands.
 for(let i=0;i<RING_P.length;i++) {
  const j=(i+1)%RING_P.length, a=basePoint(i,CAB.floor), b=basePoint(j,CAB.floor);
  const c=b.clone().multiply(V3(0.84,1,1)), d=a.clone().multiply(V3(0.84,1,1)); c.y=d.y=-1.55;
  tiles.quad(a,b,c,d,V3(0,0,-1));
  tiles.tri(c,d,V3(0,-1.55,-1),{n:V3(0,-1,0)});
  beam(edge,a.clone().add(V3(0,-0.1,0)),b.clone().add(V3(0,-0.1,0)),0.055);
 }
 hull.bevelBox(V3(0,-0.72,-8.5),1.7,0.22,0.5);
 for(const sx of [-1,1]) {
  // Separate aft propulsion sponsons, bridged to the pressure cabin by substantial spars.
  hull.bevelBox(V3(sx*3.25,0.1,5.55),0.88,0.86,2.6);
  carbon.box(V3(sx*3.25,0.1,8.2),0.84,0.82,0.19);
  for(const z of [1.7,4.8]) beam(hull,V3(sx*2.15,0.2,z),V3(sx*3.25,0.1,z+0.9),0.24);
  // Raised tiled heat exchangers: each copper rail sits above a recessed louver bed.
  carbon.box(V3(sx*3.25,0.99,5.45),0.7,0.05,2.35);
  for(let k=0;k<19;k++) {
   const z=3.25+k*0.245;
   metal.box(V3(sx*3.25,1.06,z),0.64,0.026,0.045);
  }
  for(const dx of [-0.73,0.73]) beam(edge,V3(sx*3.25+dx,1.07,3.2),V3(sx*3.25+dx,1.07,7.85),0.045);
  for(let k=0;k<6;k++) {
   const z=0.25+k*0.82;
   hull.bevelBox(V3(sx*2.43,0.8,z),0.075,0.57,0.31);
   metal.box(V3(sx*2.52,0.85,z),0.025,0.025,0.17);
  }
  // Flush service ports and tie-downs, large enough to catch grazing light in chase view.
  for(const z of [-2,0.8,3.7]) metals.push(clean(new TorusGeometry(0.15,0.025,4,12).rotateY(Math.PI/2).translate(sx*(z<0?3.2:2.52),0.2,z)));
  beam(edge,V3(sx*1.35,2.71,-4.2),V3(sx*1.35,2.43,-0.8),0.048);
 }
 hull.bevelBox(V3(0,-0.05,6.8),1.7,0.8,1.4);
 carbon.box(V3(0,0.02,8.25),1.65,0.77,0.15);
 // Crown sensor island, paired short antennae, and recessed dorsal docking ring.
 carbon.box(V3(0,2.65,-0.7),0.6,0.16,0.52);
 for(const sx of [-1,1]) beam(metal,V3(sx*0.43,2.7,-0.8),V3(sx*0.43,3.15,-0.35),0.035);
 metals.push(clean(new TorusGeometry(0.68,0.07,6,32).rotateX(Math.PI/2).translate(0,2.28,3.25)));
 for(const q of RCS_QUADS) carbon.box(V3(q.x,q.y,q.z),0.18,0.2,0.26);
 for(const t of RCS_THRUSTERS) {
  const g=new ConeGeometry(0.085,0.18,10,1,true);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y,t.dir.clone().negate()));
  const c=t.pos.clone().addScaledVector(t.dir,-0.09);
  metals.push(clean(g.translate(c.x,c.y,c.z)));
 }
 for(const n of NOZZLES) metals.push(clean(new TorusGeometry(n.r*1.02,0.045,5,28).translate(n.x,n.y,EXIT_Z)));
 const light = (sx) => {
  const m=new Mesher();
  for(const z of [-5.4,-3.1,4,7.8]) m.box(V3(sx*(z<0?3.56:4.15),0.3,z),0.028,0.045,0.16);
  return m.geometry();
 };
 return {hull:hull.geometry(),tiles:tiles.geometry(),carbon:carbon.geometry(),glass:s.glass.geometry(),edge:edge.geometry(),
  metal:merge([metal.geometry(),...metals]),nozzle:buildNozzle(),
  lights:{port:light(-1),starboard:light(1),strobe:clean(new SphereGeometry(0.06,8,6).translate(0,2.85,-0.7))},
  plume:plumeGeometry(),exhaust:exhaustGeometry(),throat:throatGeometry(),cockpitEye:COCKPIT_EYE.clone()};
}

function colored( m, c=[0,0,0] ) { return m.geometry({color:c}); }

export function buildInteriorGeometry() {
 const s=shell(true), frame=new Mesher(), wall=new Mesher(), lamps=new Mesher(), lights=new Mesher();
 // A continuous low observation rail leaves the full panoramic upper glass clear.
 for(const w of panes) {
  const [a,b]=w.pts;
  beam(frame,a.clone().add(V3(0,-0.035,0)),b.clone().add(V3(0,-0.035,0)),0.065);
  beam(lights,a.clone().add(V3(0,-0.15,0.01)),b.clone().add(V3(0,-0.15,0.01)),0.009);
 }
 // Bridge crown ribs and the open aft portal. The portal has no sill or step.
 for(const z of [-1,0.1,4.95]) {
  for(const sx of [-1,1]) frame.box(V3(sx*2.28,0.48,z),0.075,1.43,0.075);
  frame.box(V3(0,1.91,z),2.3,0.075,0.075);
 }
 for(const L of CABIN_LIGHTS) {
  if(L.glow) continue;
  const a=V3(...L.a), b=V3(...L.b);
  beam(frame,a,b,0.065); beam(lights,a.clone().add(V3(0,-0.07,0)),b.clone().add(V3(0,-0.07,0)),0.018);
 }
 // Floor expansion joints are flush; illuminated aisle lines lead around the central helm.
 for(const sx of [-1,1]) {
  for(let z=-6.4;z<5;z+=0.85) lamps.box(V3(sx*1.12,CAB.floor+0.003,z),0.014,0.002,0.21);
  beam(frame,V3(sx*2.27,-0.81,0),V3(sx*2.27,-0.81,5.4),0.035);
 }
 // Pilot chair: one central padded command seat, exposed pedestal and slim armrests.
 frame.box(V3(0,-0.69,-3.05),0.14,0.26,0.16);
 wall.bevelBox(V3(0,-0.21,-3.05),0.36,0.1,0.36);
 wall.bevelBox(V3(0,0.29,-2.72),0.36,0.46,0.085);
 wall.bevelBox(V3(0,0.83,-2.72),0.22,0.12,0.075);
 for(const sx of [-1,1]) frame.box(V3(sx*0.43,0.07,-3.15),0.045,0.035,0.29);
 // Port lounge: upholstered bench, separated cushions, brass grips and a wall reading light.
 frame.box(V3(-1.97,-0.67,2.1),0.37,0.28,1.35);
 for(let i=0;i<3;i++) {
  wall.bevelBox(V3(-1.97,-0.34,1.2+i*0.9),0.36,0.1,0.41);
  wall.bevelBox(V3(-2.27,0.08,1.2+i*0.9),0.075,0.34,0.41);
 }
 // Starboard systems bay, layered doors, handles, vent grilles and small status lamps.
 for(let i=0;i<4;i++) {
  const z=0.65+i*1.08;
  frame.box(V3(2.07,0.26,z),0.31,1.1,0.48);
  frame.bevelBox(V3(1.747,0.47,z),0.014,0.69,0.42);
  frame.box(V3(1.71,0.47,z-0.31),0.025,0.14,0.025);
  for(let k=0;k<7;k++) frame.box(V3(1.718,-0.5+k*0.044,z),0.018,0.009,0.34);
  lamps.box(V3(1.704,1.07,z),0.006,0.015,0.13);
 }
 // Aft docking hatch: two leaves, an inset central seam, chamfer-like frame and wheel.
 for(const sx of [-1,1]) {
  frame.bevelBox(V3(sx*0.48,0.15,5.62),0.46,1.05,0.035);
  frame.box(V3(sx*1.02,0.15,5.56),0.075,1.12,0.09);
  beam(lamps,V3(sx*0.96,-0.63,5.45),V3(sx*0.96,1.05,5.45),0.012);
 }
 frame.box(V3(0,1.29,5.56),1.1,0.08,0.09);
 frame.box(V3(0,0.15,5.5),0.025,1.05,0.04);
 const wheel=clean(new TorusGeometry(0.17,0.023,5,20).translate(0.36,0.22,5.47));
 const wc=new Float32Array(wheel.attributes.position.count*3); wheel.setAttribute('color',new Float32BufferAttribute(wc,3));
 wheel.userData.keepUV=true;
 const shellGeo={frame:toEye(colored(s.frame)),wall:toEye(colored(s.wall)),glass:toEye(colored(s.glass))};
 const geo=buildCockpitGeometry(shellGeo);
 geo.cabin={frame:toEye(merge([colored(frame),wheel])),wall:toEye(colored(wall)),lamps:toEye(colored(lamps,[0.3,0,0])),lights:toEye(colored(lights,[1,0,0]))};
 return geo;
}

export function buildShipGeometry() { return {...buildExteriorGeometry(),cockpit:buildInteriorGeometry()}; }
