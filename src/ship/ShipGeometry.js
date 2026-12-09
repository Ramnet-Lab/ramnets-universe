import {
 BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, TorusGeometry, ConeGeometry,
 mergeGeometries, Vector2, Vector3, Quaternion,
} from '../engine/index.js';
import { buildCockpitGeometry } from '../cockpit/CockpitBuild.js';
import { MARS } from '../cockpit/layout.js';

// Asterline 07: an original circular observatory dish. The bridge, machinery and two recessed
// main engines share one round envelope; no propulsion pods or aft cabin project beyond it.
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
// A single circular plan contains the bridge, accommodation and propulsion.
export const DISC = { x: 0, z: 0.2, radius: 9.2, cabinRadius: 8.9, segments: 24 };
export const RING_P = Array.from({length:DISC.segments},(_,i)=>{
 const t=(i-0.5)*Math.PI*2/DISC.segments;
 return [DISC.cabinRadius*Math.sin(t),DISC.z-DISC.cabinRadius*Math.cos(t)];
});
export const CAB = { floor: -0.95, ceil: 1.65, halfW: 8.9, zFront: -8.7, zAft: 9.1 };
// EXIT_Z remains the flight model's aft hull bound. Each recessed engine has its own exit plane.
export const NOZZLE_Z = 7.4, EXIT_Z = 9.4, NOZZLE_LEN = 1.25;
export const NOZZLES = [-1,1].map(sx=>({name:sx<0?'port':'starboard',x:sx*2.3,y:0.35,r:0.65,startZ:NOZZLE_Z,exitZ:8.65,throatR:0.65*0.36}));
export const THROAT_Z = NOZZLE_Z + 0.28 * NOZZLE_LEN;
export const PLUME_SCALE = n => n.r / 0.95;
export const RCS_QUADS = [-125,-65,65,125].map((deg,i)=>{
 const t=deg*Math.PI/180;return {name:'rim attitude jets '+i,x:9.02*Math.sin(t),y:-0.32,z:DISC.z-9.02*Math.cos(t)};
});
export const RCS_THRUSTERS = [];
for ( const q of RCS_QUADS ) for ( const d of [ [0,1,0], [0,-1,0], [-(q.z-DISC.z)/9.02,0,q.x/9.02], [(q.z-DISC.z)/9.02,0,-q.x/9.02] ] ) {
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
		parts.push( clean( new LatheGeometry( pts, 28 ).rotateX( Math.PI / 2 ).translate( n.x, n.y, n.startZ ) ) );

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
const ENGINE_OPENINGS = [11,13];
const WINDOW_EDGES = RING_P.map((_,i)=>i).filter(i=>i<10||i>14);
const SILL = -0.12;
const basePoint = ( i, y ) => V3( RING_P[i][0], y, RING_P[i][1] );
const roofPoint = i => {
 const [x,z] = RING_P[i];
 return V3(x*0.80,CAB.ceil,DISC.z+(z-DISC.z)*0.80);
};
const DOME_R = DISC.cabinRadius*0.80;
const domeY = r => CAB.ceil+0.78*(1-(r/DOME_R)**2);
const polar = (r,t,y) => V3(r*Math.sin(t),y,DISC.z-r*Math.cos(t));

// Analytic normals keep the shallow circular dome smooth under grazing light.
function domeSurface(mesh,inside) {
 const count=96, rings=16;
 const point=(i,j)=>{const r=DOME_R*j/rings,t=(i/count-0.5/24)*Math.PI*2;return polar(r,t,domeY(r));};
 const normal=(i,j)=>{const r=DOME_R*j/rings,t=(i/count-0.5/24)*Math.PI*2,k=1.56*r/(DOME_R*DOME_R);return V3(k*Math.sin(t),1,-k*Math.cos(t)).normalize().multiplyScalar(inside?-1:1);};
 const tri=(a,b,c,na,nb,nc)=>{
  const n=b.clone().sub(a).cross(c.clone().sub(a));if(n.lengthSq()<1e-14)return;
  if(n.dot(na)<0){[b,c]=[c,b];[nb,nc]=[nc,nb];}
  for(const p of [a,b,c])mesh.p.push(p.x,p.y,p.z);
  for(const n of [na,nb,nc])mesh.n.push(n.x,n.y,n.z);
 };
 for(let j=0;j<rings;j++)for(let i=0;i<count;i++){
  const a=point(i,j),b=point(i+1,j),c=point(i+1,j+1),d=point(i,j+1);
  const na=normal(i,j),nb=normal(i+1,j),nc=normal(i+1,j+1),nd=normal(i,j+1);
  tri(a,b,c,na,nb,nc);tri(a,c,d,na,nc,nd);
 }
}
const panes = WINDOW_EDGES.map( i => {
 const j = ( i + 1 ) % RING_P.length;
 const a = basePoint(i,SILL), b = basePoint(j,SILL), c = roofPoint(j), d = roofPoint(i);
 // A 55 mm structural mullion, shared by adjacent panes, plus a recessed upper gasket.
 const t = 0.0275 / a.distanceTo(b);
 return { name: i === 0 ? 'front' : i < 12 ? 'starboard' : 'port', index: i,
  pts: [a.clone().lerp(b,t), b.clone().lerp(a,t), c.clone().lerp(d,t).add(V3(0,-0.06,0)), d.clone().lerp(c,t).add(V3(0,-0.06,0))] };
} );

const eyeWindows = panes.map( w => ({ ...w, pts: w.pts.map( p => p.clone().sub(SEAT) ), normal: w.pts[1].clone().sub(w.pts[0]).cross(w.pts[2].clone().sub(w.pts[0])).normalize() }) );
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
  } else if(inside || !ENGINE_OPENINGS.includes(i)) face(wall,a,b,c,d);
  // A sealed step-free deck; the exterior lower armour continues below it.
  frame.tess(a,b,V3(0,CAB.floor,DISC.z),{n:inside?Y:V3(0,-1,0)},1);
 }
 domeSurface(frame,inside);
 for(const w of panes) {
  const p=w.pts;
  face(glass,...p,5);
 }
 return {frame,wall,glass};
}

// The lighting is authored in hull metres and reused by the material's local light falloff.
// Blue bridge perimeter and amber aft task lamps keep the dark-adapted observation deck quiet.
export const CABIN_LIGHTS = [
 {a:[-8.05,-0.65,-3.3],b:[-8.05,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[8.05,-0.65,-3.3],b:[8.05,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[-1.6,1.83,3.5],b:[-1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[1.6,1.83,3.5],b:[1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[-1,2.05,-4.2],b:[1,2.05,-4.2],col:[0.45,0.7,1],k:0.6},
 {a:[0,0.2,-4.5],b:[0,0.2,-4.5],col:[0.2,0.5,1],k:0.8,glow:true},
];

const box = (x0,z0,x1,z1) => ({min:[x0-SEAT.x,CAB.floor-SEAT.y,z0-SEAT.z],max:[x1-SEAT.x,CAB.floor-SEAT.y+0.02,z1-SEAT.z]});
// Obstacles include body clearance. The pressure-shell footprint follows the facets rather than a bounding box.
export const CABIN_WALK = {
 eye:1.65, floor:CAB.floor-SEAT.y, ceiling:1.95-SEAT.y,
 seat:[-1.3,CAB.floor-SEAT.y,0.2],
 areas:[box(-8.9,-8.7,8.9,9.1)],
 // Head clearance under the inward-leaning glass, plus the normal body radius.
 boundary:RING_P.map(([x,z])=>[x*0.907-SEAT.x,DISC.z+(z-DISC.z)*0.907-SEAT.z]), radius:0.23,
 obstacles:[
  box(-1.04,-5.22,1.03,-3.86), // freestanding helm and its rounded shoulders
  box(-0.65,-3.92,0.65,-2.37), // pilot chair, arms and pedestal
  box(5.85,-4.6,6.75,-3.1), // Mars robot rack, including its rotated slab corners
  box(-2.4,3.3,-1.35,5.3), // aft lounge bench
  box(1.5,3.3,2.4,5.4), // equipment cabinets
  box(-2.66,3.25,-2.16,5.9), box(2.16,3.25,2.66,5.9), // internal aft cabin sides
  box(-2.65,5.5,2.65,5.95), // docking hatch and rear partition
  box(-9,6.0,9,10), // sealed propulsion bay inside the circular hull
 ],
};

// Thin curved armour panels follow the circular dome instead of forming separate pods.
function radialPatch(mesh,a0,a1,r0,r1,lift=0) {
 const p=(a,r)=>polar(r,a,domeY(r)+lift);
 mesh.quad(p(a0,r0),p(a1,r0),p(a1,r1),p(a0,r1),{n:Y},0.45);
}

export function buildExteriorGeometry() {
 const s=shell(false), hull=s.frame, tiles=new Mesher(), carbon=s.wall, edge=new Mesher(), metal=new Mesher(), armor=new Mesher(), practicals=new Mesher();
 const metals=[];
 const N=96, ang=i=>(i/N-0.5/24)*Math.PI*2;
 // A continuous knife rim and shallow underside. Both axes have exactly the same radius.
 const lower=[[DISC.cabinRadius,-0.12],[DISC.radius,-0.32],[DISC.radius,-0.40],[8.9,-0.95],[6.4,-1.42],[0,-1.42]];
 for(let k=0;k<lower.length-1;k++)for(let i=0;i<N;i++){
  // The aft mouth slots are cut through the rim; the engines themselves remain inside the circle.
  const sector=Math.floor(i/4);
  if(ENGINE_OPENINGS.includes(sector)&&k===0)continue;
  const [r,y]=lower[k],[rr,yy]=lower[k+1],m=k<3?armor:tiles;
  m.quad(polar(r,ang(i),y),polar(r,ang(i+1),y),polar(rr,ang(i+1),yy),polar(rr,ang(i),yy),V3(0,0,DISC.z),1.2);
  if(k===1)beam(edge,polar(r,ang(i),y),polar(r,ang(i+1),y),0.018);
 }
 // Layered circular courses: dark reveals and shallow overlapping ceramic plates.
 for(const radius of [3.1,5.6,6.8])for(let i=0;i<48;i++){
  const a=i*Math.PI/24,b=(i+1)*Math.PI/24;
  radialPatch(carbon,a,b,radius-0.09,radius+0.10,0.015);
  radialPatch(armor,a+0.007,b-0.007,radius-0.07,radius+0.07,0.045);
 }
 // Flush radiator and maintenance wells in the aft quadrants, all inside the disc.
 for(const sx of [-1,1]){
  const t=sx*135*Math.PI/180;
  radialPatch(carbon,t-0.19,t+0.19,3.9,6.8,0.04);
  for(let k=0;k<13;k++){
   const r=4.05+k*0.205;
   beam(metal,polar(r,t-0.17,domeY(r)+0.085),polar(r,t+0.17,domeY(r)+0.085),0.035);
  }
  for(const a of [t-0.2,t+0.2])beam(armor,polar(3.85,a,domeY(3.85)+0.07),polar(6.85,a,domeY(6.85)+0.07),0.055);
  beam(practicals,polar(6.95,t-0.10,domeY(6.95)+0.035),polar(6.95,t+0.10,domeY(6.95)+0.035),0.022);
  // Folded landing assemblies sit in ventral service wells.
  for(const z of [-3.6,3.6]){
   const x=sx*3.1;
   tiles.bevelBox(V3(x,-1.44,z),0.4,0.04,0.75,0.035);
   beam(metal,V3(x,-1.47,z-0.5),V3(x+sx*0.3,-1.70,z+0.35),0.06);
   beam(hull,V3(x+sx*0.3,-1.70,z+0.35),V3(x,-1.73,z-0.05),0.07);
   hull.bevelBox(V3(x,-1.78,z-0.1),0.22,0.045,0.4,0.03);
   beam(edge,V3(x,-1.49,z-0.35),V3(x+sx*0.2,-1.65,z+0.22),0.018);
  }
 }
 // Concentric sensor island and docking collar replace the long dorsal spine.
 const island=[ [2.05,2.38],[1.94,2.45],[1.5,2.62],[0.2,2.67] ];
 for(let k=0;k<island.length-1;k++)for(let i=0;i<48;i++){
  const t=i*Math.PI/24,tt=(i+1)*Math.PI/24,[r,y]=island[k],[rr,yy]=island[k+1];
  (k===0?carbon:armor).quad(polar(r,t,y),polar(r,tt,y),polar(rr,tt,yy),polar(rr,t,yy),V3(0,1,DISC.z),1.0);
 }
 armor.poly(Array.from({length:48},(_,i)=>polar(0.2,i*Math.PI/24,2.67)),{n:Y});
 metals.push(clean(new SphereGeometry(0.34,20,10).scale(1,0.55,1).translate(0,2.70,DISC.z)));
 metals.push(clean(new TorusGeometry(0.66,0.065,6,40).rotateX(Math.PI/2).translate(0,2.28,3.5)));
 metals.push(clean(new TorusGeometry(0.49,0.025,5,32).rotateX(Math.PI/2).translate(0,2.29,3.5)));
 for(let i=0;i<8;i++){const t=i*Math.PI/4;edge.box(V3(Math.sin(t)*0.66,2.34,3.5+Math.cos(t)*0.66),0.05,0.025,0.05);}
 for(const sx of [-1,1]){
  beam(metal,V3(sx*0.45,2.35,2.0),V3(sx*0.5,3.05,2.3),0.018);
  for(let k=0;k<3;k++)beam(metal,V3(sx*0.5,2.55+k*0.16,2.10+k*0.07),V3(sx*0.82,2.55+k*0.16,2.10+k*0.07),0.012);
 }
 // Recessed main engines: a dark annular bay, heat-tinted bell and illuminated inner rim.
 for(const n of NOZZLES){
  // Fill each opening with a proper bulkhead around a circular throat, then join it to
  // the circular roof and rim. No empty wedges or detached engine housings remain.
  const index=n.x>0?11:13,j=(index+1)%RING_P.length,z=n.exitZ-0.08;
  const boundary=[basePoint(index,CAB.floor),basePoint(j,CAB.floor),roofPoint(j),roofPoint(index)];
  const outer=[boundary[1],boundary[0],boundary[3],boundary[2]];
  const rim=t=>V3(n.x+Math.cos(t)*0.98,n.y+Math.sin(t)*1.13,z);
  const opening=t=>{
   const x=Math.cos(t),y=Math.sin(t),d=1/Math.max(Math.abs(x),Math.abs(y));
   const u=(x*d+1)/2,v=(y*d+1)/2;
   return outer[0].clone().lerp(outer[1],u).lerp(outer[3].clone().lerp(outer[2],u),v);
  };
  for(let i=0;i<32;i++){
   const a=i*Math.PI/16,b=(i+1)*Math.PI/16;
   armor.quad(opening(a),opening(b),rim(b),rim(a),V3(n.x,0,7.0),0.7);
   hull.quad(rim(a),rim(b),V3(n.x+Math.cos(b)*0.77,n.y+Math.sin(b)*0.77,z),V3(n.x+Math.cos(a)*0.77,n.y+Math.sin(a)*0.77,z),{n:V3(0,0,1)},1.0);
  }
  const ring=(r,t,z)=>V3(n.x+r*Math.cos(t),n.y+r*Math.sin(t),z);
  for(let i=0;i<32;i++){
   const a=i*Math.PI/16,b=(i+1)*Math.PI/16;
   carbon.quad(ring(0.94,a,n.exitZ-0.05),ring(0.94,b,n.exitZ-0.05),ring(n.r,b,n.exitZ-0.05),ring(n.r,a,n.exitZ-0.05),{n:V3(0,0,1)},2);
   carbon.quad(ring(0.94,a,n.exitZ-0.05),ring(0.94,b,n.exitZ-0.05),ring(0.8,b,n.startZ),ring(0.8,a,n.startZ),V3(n.x,n.y,n.startZ),2);
  }
  metals.push(clean(new TorusGeometry(n.r*1.02,0.035,6,32).translate(n.x,n.y,n.exitZ)));
  for(let i=0;i<12;i++){
   const a=i*Math.PI/6;
   beam(metal,ring(n.r*0.55,a,n.startZ+0.35),ring(n.r*0.96,a,n.exitZ-0.08),0.015);
  }
 }
 // Subtle warm practicals on the dome and cool illumination behind the panoramic band.
 for(const deg of [-120,-75,-30,30,75,120,180]){
  const t=deg*Math.PI/180,r=6.9;
  for(let k=0;k<4;k++)beam(practicals,polar(r,t+(k-2)*0.018,domeY(r)+0.045),polar(r,t+(k-1)*0.018,domeY(r)+0.045),0.014);
 }
 for(const w of panes){const[,,c,d]=w.pts;beam(carbon,c,d,0.035);}
 // Flush attitude jets and running lights: no outboard appendages.
 for(const q of RCS_QUADS){
  carbon.bevelBox(V3(q.x,q.y,q.z),0.08,0.12,0.08,0.025);
 }
 for(const t of RCS_THRUSTERS){
  const g=new ConeGeometry(0.055,0.11,10,1,true);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y,t.dir.clone().negate()));
  const c=t.pos.clone().addScaledVector(t.dir,-0.055);metals.push(clean(g.translate(c.x,c.y,c.z)));
 }
 const light=sx=>{
  const m=new Mesher();for(const deg of [65,110]){const p=polar(9.18,sx*deg*Math.PI/180,-0.3);m.box(p,0.025,0.035,0.08);}return m.geometry();
 };
 hull.bevelBox(V3(0,-1.45,DISC.z),0.55,0.03,0.8,0.025);
 metals.push(clean(new TorusGeometry(0.22,0.025,5,24).rotateX(Math.PI/2).translate(0,-1.49,DISC.z)));
 return {hull:hull.geometry(),armor:armor.geometry(),practicals:practicals.geometry(),tiles:tiles.geometry(),carbon:carbon.geometry(),glass:s.glass.geometry(),edge:edge.geometry(),
  metal:merge([metal.geometry(),...metals]),nozzle:buildNozzle(),
  lights:{port:light(-1),starboard:light(1),strobe:clean(new SphereGeometry(0.045,8,6).translate(0,2.91,DISC.z))},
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
 // An internal common room and sealed machinery bay; neither changes the circular hull.
 for(const sx of [-1,1])wall.box(V3(sx*2.42,0.35,4.55),0.06,1.30,1.15);
 wall.box(V3(0,0.35,5.78),2.48,1.30,0.06);
 frame.box(V3(0,1.77,4.55),2.48,0.035,1.20);
 wall.box(V3(0,0.30,6.18),6.1,1.25,0.06);
 // Bridge crown ribs and the open aft portal. The portal has no sill or step.
 for(const z of [3.4,5.1]) {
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
 // Mars service cradle, aligned to the same basis as the animated slabs and clickable display.
 const rack=MARS.base.clone().add(SEAT), back=rack.clone().addScaledVector(MARS.normal,-0.13);
 const at=(x,y)=>back.clone().addScaledVector(MARS.right,x).add(V3(0,y,0));
 beam(frame,at(-0.49,0.06),at(0.49,0.06),0.06);
 beam(frame,at(-0.49,2.08),at(0.49,2.08),0.045);
 for(const x of [-0.49,0.49])beam(frame,at(x,0.05),at(x,2.08),0.035);
 // Port lounge: upholstered bench, separated cushions, brass grips and a wall reading light.
 frame.box(V3(-1.97,-0.67,4.3),0.37,0.28,0.9);
 for(let i=0;i<3;i++) {
  wall.bevelBox(V3(-1.97,-0.34,3.7+i*0.6),0.36,0.1,0.27);
  wall.bevelBox(V3(-2.27,0.08,3.7+i*0.6),0.075,0.34,0.27);
 }
 // Starboard systems bay, layered doors, handles, vent grilles and small status lamps.
 for(let i=0;i<2;i++) {
  const z=3.85+i*1.08;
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
