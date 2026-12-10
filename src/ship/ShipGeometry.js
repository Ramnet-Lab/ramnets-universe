import {
 BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, TorusGeometry, ConeGeometry, CylinderGeometry,
 mergeGeometries, Vector2, Vector3, Quaternion,
} from '../engine/index.js';
import { buildCockpitGeometry } from '../cockpit/CockpitBuild.js';
import { MARS, HOLO_TABLE, GHZ_RACK } from '../cockpit/layout.js';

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
const bowArc = [10,26,42,58,74,90,106,122,138].map(deg => {
 const t=deg*Math.PI/180; return [10*Math.sin(t),deg===10?-8:-1.5-6.5*Math.cos(t)];
});
export const RING_P = [ [-bowArc[0][0],-8], ...bowArc, [2.4,3.4], [2.4,5.7], [-2.4,5.7], [-2.4,3.4], ...bowArc.slice(1).reverse().map(([x,z])=>[-x,z]) ];
export const CAB = { floor: -0.95, ceil: 1.65, halfW: 10, zFront: -8, zAft: 5.7 };
export const NOZZLE_Z = 8.15, EXIT_Z = 9.4, NOZZLE_LEN = EXIT_Z - NOZZLE_Z;
export const NOZZLES = [ { name: 'centre', x: 0, y: -0.1, r: 0.66 }, { name: 'port', x: -4.4, y: 0.45, r: 0.86 }, { name: 'starboard', x: 4.4, y: 0.45, r: 0.86 } ].map( n => ( { ...n, throatR: n.r * 0.36 } ) );
export const THROAT_Z = NOZZLE_Z + 0.28 * NOZZLE_LEN;
export const PLUME_SCALE = n => n.r / 0.95;
export const RCS_QUADS = [ [-8.2,-0.38,-5.5], [8.2,-0.38,-5.5], [-5.48,0.45,6.6], [5.48,0.45,6.6] ].map( (p,i) => ({name: 'attitude pod ' + i, x:p[0], y:p[1], z:p[2]}) );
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
const WINDOW_EDGES = RING_P.map((_,i)=>i).filter(i=>![10,11,12].includes(i));
const SILL = -0.12;
const basePoint = ( i, y ) => V3( RING_P[i][0], y, RING_P[i][1] );
const roofPoint = i => {
 const [x,z] = RING_P[i];
 // The panoramic band is part of the tapered rim: its upper edge leans into the saucer.
 return i===11 || i===12 ? V3(x,1.95,z) : V3(x*0.80,CAB.ceil,-1.5+(z+1.5)*0.80);
};
const panes = WINDOW_EDGES.map( i => {
 const j = ( i + 1 ) % RING_P.length;
 const a = basePoint(i,SILL), b = basePoint(j,SILL), c = roofPoint(j), d = roofPoint(i);
 // A 55 mm structural mullion, shared by adjacent panes, plus a recessed upper gasket.
 const t = 0.0275 / a.distanceTo(b);
 return { name: i === 0 ? 'front' : i < 10 ? 'starboard' : 'port', index: i,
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
  } else face(wall,a,b,c,d);
  const crown = p => p.z < 3.4 ? V3(p.x*0.48,2.12,-1.5+(p.z+1.5)*0.48) : V3(p.x*0.83,p.y+0.22,p.z);
  const crownA=crown(d), crownB=crown(c);
  face(frame,d,c,crownB,crownA);
  // Triangular roof fan, with deliberate folded facets at the bridge/aft transition.
  const rc=V3(0,2.30,-1.5);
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
 {a:[-6.7,-0.65,-3.3],b:[-6.7,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[6.7,-0.65,-3.3],b:[6.7,-0.65,-2.8],col:[0.18,0.65,1],k:0.8,wall:true},
 {a:[-1.6,1.83,3.5],b:[-1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[1.6,1.83,3.5],b:[1.6,1.83,4.7],col:[1,0.65,0.3],k:1.2},
 {a:[-1,2.05,-4.2],b:[1,2.05,-4.2],col:[0.45,0.7,1],k:0.6},
 {a:[0,0.2,-4.5],b:[0,0.2,-4.5],col:[0.2,0.5,1],k:0.8,glow:true},
 // the cartography table's hologram: a faint cyan spill on the chair back, the deck and the crown
 {a:[HOLO_TABLE.base.x+SEAT.x,HOLO_TABLE.base.y+SEAT.y+HOLO_TABLE.top+0.3,HOLO_TABLE.base.z+SEAT.z-HOLO_TABLE.l*0.3],b:[HOLO_TABLE.base.x+SEAT.x,HOLO_TABLE.base.y+SEAT.y+HOLO_TABLE.top+0.3,HOLO_TABLE.base.z+SEAT.z+HOLO_TABLE.l*0.3],col:[0.2,0.75,1],k:0.18,glow:true},
];

const box = (x0,z0,x1,z1) => ({min:[x0-SEAT.x,CAB.floor-SEAT.y,z0-SEAT.z],max:[x1-SEAT.x,CAB.floor-SEAT.y+0.02,z1-SEAT.z]});
// Mars' rack and cradle footprint in hull metres: slab faces, cradle back and posts, grown by the body radius.
const marsBox = () => {
 const xs=[], zs=[];
 for(const u of [-0.5,0.5]) for(const v of [MARS.d/2,-0.165]) {
  const p=MARS.base.clone().add(SEAT).addScaledVector(MARS.right,u).addScaledVector(MARS.normal,v);
  xs.push(p.x); zs.push(p.z);
 }
 return box(Math.min(...xs)-0.23,Math.min(...zs)-0.23,Math.max(...xs)+0.23,Math.max(...zs)+0.23);
};
// The cartography table's outer rails, grown by the body radius ( hull metres ).
const tableBox = () => {
 const T=HOLO_TABLE, x=T.base.x+SEAT.x, z=T.base.z+SEAT.z, hx=T.w/2+T.rail+0.23, hz=T.l/2+T.rail+0.23;
 return box(x-hx,z-hz,x+hx,z+hz);
};
// Obstacles include body clearance. The pressure-shell footprint follows the facets rather than a bounding box.
export const CABIN_WALK = {
 eye:1.65, floor:CAB.floor-SEAT.y, ceiling:1.95-SEAT.y,
 seat:[-1.3,CAB.floor-SEAT.y,0.2],
 areas:[box(-10,-8,10,5.7)],
 // Head clearance under the inward-leaning glass, plus the normal body radius.
 boundary:RING_P.map(([x,z],i)=>i===11||i===12?[x-SEAT.x,z-SEAT.z]:[x*0.907-SEAT.x,-1.5+(z+1.5)*0.907-SEAT.z]), radius:0.23,
 obstacles:[
  box(-1.04,-5.22,1.03,-3.86), // freestanding helm and its rounded shoulders
  box(-0.65,-3.92,0.65,-2.37), // pilot chair, arms and pedestal
  marsBox(), // Mars, docked at the helm's starboard wing, including his rotated slab corners
  box(-2.4,3.3,-1.35,5.3), // aft lounge bench
  box(1.5,3.3,2.4,5.4), // equipment cabinets
  tableBox(), // the cartography table aft of the chair, walked around on either side
 ],
};

// Closed elliptical section lofts give the propulsion shoulders a continuous sculpted shape.
// Section coordinates remain hull-local; short cells preserve the tidal deformation silhouette.
function sectionLoft( mesh, sections, sides = 12 ) {
 const rings=sections.map(([x,y,z,rx,ry])=>Array.from({length:sides},(_,i)=>{
  const t=(i+0.5)*Math.PI*2/sides; return V3(x+rx*Math.cos(t),y+ry*Math.sin(t),z);
 }));
 for(let k=0;k<rings.length-1;k++) for(let i=0;i<sides;i++) {
  const j=(i+1)%sides, a=sections[k], b=sections[k+1];
  mesh.quad(rings[k][i],rings[k][j],rings[k+1][j],rings[k+1][i],V3((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2),0.7);
 }
 mesh.poly([...rings[0]].reverse(),{n:V3(0,0,-1)});
 mesh.poly(rings.at(-1),{n:V3(0,0,1)});
}

// A chamfered thin plate, useful for swept radiator leaves and overlapping armour scales.
function plate( mesh, points, thickness = 0.07 ) {
 const a=points.map(p=>V3(...p)), b=a.map(p=>p.clone().add(V3(0,-thickness,0)));
 mesh.poly(a,{n:Y}); mesh.poly([...b].reverse(),{n:V3(0,-1,0)});
 const center=a.reduce((v,p)=>v.add(p),V3(0,0,0)).multiplyScalar(1/a.length).add(V3(0,-thickness/2,0));
 for(let i=0;i<a.length;i++) {const j=(i+1)%a.length;mesh.quad(a[i],a[j],b[j],b[i],center,2);}
}

const keelPoint = p => p.z < 3.4 ? V3(p.x*0.65,-1.60,-1.5+(p.z+1.5)*0.76) : V3(p.x*0.78,-1.60,p.z);

export function buildExteriorGeometry() {
 const s=shell(false), hull=s.frame, tiles=new Mesher(), carbon=s.wall, edge=new Mesher(), metal=new Mesher(), armor=new Mesher(), practicals=new Mesher();
 const metals=[];
 // A tapered pressure keel undercuts the wraparound glass. The bow ends in a split chamfer,
 // not a rectangular bumper; separate armour shoes reveal the dark structure beneath.
 for(let i=0;i<RING_P.length;i++) {
  const j=(i+1)%RING_P.length, a=basePoint(i,CAB.floor), b=basePoint(j,CAB.floor);
  const c=keelPoint(b), d=keelPoint(a);
  if(!WINDOW_EDGES.includes(i)) tiles.quad(a,b,c,d,V3(0,0,-1));
  tiles.tri(c,d,V3(0,-1.60,-1.5),{n:V3(0,-1,0)});
 }
 for(const i of WINDOW_EDGES) {
  const j=(i+1)%RING_P.length, a=basePoint(i,-0.20), b=basePoint(j,-0.20);
  const outer=p=>V3(p.x*1.035,-0.32,-1.5+(p.z+1.5)*1.035);
  const inner=keelPoint;
  const aa=outer(a),bb=outer(b),cc=inner(b),dd=inner(a);
  armor.quad(a,b,bb,aa,V3(0,-0.8,-3.4));
  const lowA=aa.clone().add(V3(0,-0.07,0)),lowB=bb.clone().add(V3(0,-0.07,0));
  armor.quad(aa,bb,lowB,lowA,V3(0,-0.8,-1.5));
  armor.quad(lowA,lowB,basePoint(j,CAB.floor),basePoint(i,CAB.floor),V3(0,0,-1.5));
  tiles.quad(basePoint(i,CAB.floor),basePoint(j,CAB.floor),cc,dd,V3(0,0,-1.5));
  beam(edge,aa,bb,0.024);
 }
 for(const sx of [-1,1]) {
  // Swept pylons leave a clear negative space between pressure hull and nacelle.
  for(const z of [0.1,3.8]) {
   plate(hull,[[sx*2.2,0.25,z],[sx*2.2,0.25,z+0.8],[sx*4.4,0.35,z+2.4],[sx*4.65,0.35,z+1.65]],0.35);
   beam(metal,V3(sx*2.1,-0.45,z+0.15),V3(sx*4.4,0.05,z+1.8),0.10);
  }
  // Narrow pointed nose, broad power chamber, then pinched bell collar.
  sectionLoft(hull,[[sx*3.52,0.2,-0.1,0.12,0.18],[sx*3.85,0.3,1.25,0.55,0.61],[sx*4.4,0.45,3.1,1.02,0.92],[sx*4.4,0.45,6.4,1.09,0.96],[sx*4.4,0.45,7.65,0.77,0.72],[sx*4.4,0.45,8.2,0.55,0.53]]);
  // Three overlapping ceramic shoulder scales sit above a recessed louver channel.
  for(let k=0;k<3;k++) {
   const z=2.8+k*1.38, x=sx*4.4;
   plate(armor,[[x-sx*0.84,1.05,z],[x-sx*0.51,1.43,z-0.18],[x+sx*0.57,1.38,z+0.10],[x+sx*0.94,0.98,z+0.7],[x+sx*0.70,1.17,z+1.07],[x-sx*0.70,1.26,z+1.08]],0.11);
  }
  // Radiator fans: swept, canted leaves with daylight between them and copper heat pipes.
  for(let k=0;k<6;k++) {
   const z=2.7+k*0.64, reach=1.1+0.55*Math.sin((k+1)/7*Math.PI);
   plate(tiles,[[sx*5.05,0.72,z],[sx*(5.05+reach),1.75,z+0.95],[sx*(5.05+reach),1.75,z+1.21],[sx*5.05,0.72,z+0.32]],0.045);
   beam(edge,V3(sx*5.04,0.75,z+0.06),V3(sx*(5.05+reach),1.80,z+1.02),0.022);
  }
  // Outer service panel, intake ribs, and recessed maintenance latch.
  hull.bevelBox(V3(sx*5.46,0.45,5.25),0.05,0.28,1.05,0.04);
  for(let k=0;k<9;k++) metal.box(V3(sx*5.48,0.38,3.2+k*0.14),0.035,0.28,0.023);
  for(const z of [-2,0.8,3.7]) metals.push(clean(new TorusGeometry(0.15,0.025,4,12).rotateY(Math.PI/2).translate(sx*(z<0?3.2:2.52),0.2,z)));
  for(let k=0;k<5;k++) {
   const z=0.25+k*1.02;
   hull.bevelBox(V3(sx*2.43,0.73,z),0.075,0.53,0.41);
   metal.box(V3(sx*2.52,0.85,z),0.025,0.025,0.17);
  }
  // Folded landing gear: nested structural links, hinge pins, skid soles and actuator rods.
  for(const z of [-4.6,3.4]) {
   tiles.bevelBox(V3(sx*1.7,-1.58,z),0.42,0.06,0.9,0.04);
   beam(metal,V3(sx*1.55,-1.63,z-0.55),V3(sx*2.02,-1.93,z+0.45),0.075);
   beam(hull,V3(sx*2.02,-1.93,z+0.45),V3(sx*1.75,-1.98,z-0.1),0.09);
   beam(edge,V3(sx*1.45,-1.66,z-0.4),V3(sx*1.85,-1.88,z+0.2),0.025);
   hull.bevelBox(V3(sx*1.75,-2.06,z-0.05),0.24,0.055,0.47,0.04);
   metals.push(clean(new CylinderGeometry(0.12,0.12,0.22,12).rotateZ(Math.PI/2).translate(sx*2.02,-1.93,z+0.45)));
  }
 }
 // Layered dorsal vertebrae lead from the broad observatory crown to the centre drive.
 {
  const sections=[[5.72,2.42,1.47,0.5,0.02],[6.5,2.0,1.2,0.35,0.22],[7.35,1.2,0.83,0.05,0.28],[8.2,0.53,0.50,-0.1,0.27]];
  const rings=sections.map(([z,w,h,y,r])=>[[-w+r,-h],[w-r,-h],[w,-h+r],[w,h-r],[w-r,h],[-w+r,h],[-w,h-r],[-w,-h+r]].map(([x,yy])=>V3(x,y+yy,z)));
  for(let k=0;k<rings.length-1;k++)for(let i=0;i<8;i++)hull.quad(rings[k][i],rings[k][(i+1)%8],rings[k+1][(i+1)%8],rings[k+1][i],V3(0,0,(sections[k][0]+sections[k+1][0])/2));
 }
 for(let k=0;k<4;k++) {
  const z=2.8+k*0.85, y=2.25-k*0.04;
  plate(armor,[[-0.8,y,z-0.5],[-0.57,y+0.16,z-0.68],[0.57,y+0.16,z-0.68],[0.8,y,z-0.5],[0.63,y,z+0.58],[-0.63,y,z+0.58]],0.10);
 }
 // Raised command deck: elliptical layers with a graphite reveal, then a shallow ceramic crown.
 const deckRing=(rx,rz,y)=>Array.from({length:48},(_,i)=>{const t=i*Math.PI/24;return V3(rx*Math.cos(t),y,-1.5+rz*Math.sin(t));});
 const deck=[deckRing(3.55,2.1,2.13),deckRing(3.40,2.02,2.25),deckRing(2.5,1.48,2.48),deckRing(0.7,0.42,2.55)];
 for(let k=0;k<deck.length-1;k++)for(let i=0;i<48;i++) {
  const j=(i+1)%48;(k===0?carbon:armor).quad(deck[k][i],deck[k][j],deck[k+1][j],deck[k+1][i],V3(0,1.8,-1.5),1.2);
 }
 armor.poly(deck.at(-1),{n:Y});
 // Short amber service lights break up the curved ceramic courses without outlining every panel.
 for(const angle of [-110,-70,-30,30,70,110]) {
  const arc=(a,r,y)=>V3(10*r*Math.sin(a),y,-1.5-6.5*r*Math.cos(a));
  const t=angle*Math.PI/180;
  for(let k=0;k<3;k++) beam(practicals,arc(t+(k-1.5)*0.024,0.72,1.76),arc(t+(k-0.5)*0.024,0.72,1.76),0.018);
 }
 for(const sx of [-1,1]) {
  beam(practicals,V3(sx*3.1,2.25,-2.1),V3(sx*3.3,2.25,-1.7),0.018);
  beam(practicals,V3(sx*5.5,0.45,4.7),V3(sx*5.5,0.45,5.6),0.022);
 }
 for(const w of panes) {const [, ,c,d]=w.pts;beam(carbon,c,d,0.045);}
 // Sensor dome, offset antenna comb and dorsal docking collar with locking dogs.
 metals.push(clean(new SphereGeometry(0.48,20,10).scale(1,0.62,1).translate(0,2.69,-2.4)));
 for(const sx of [-1,1]) {
  beam(metal,V3(sx*0.55,2.3,-0.6),V3(sx*0.9,3.35,0.15),0.035);
  for(let k=0;k<4;k++) beam(metal,V3(sx*(0.6+k*0.08),2.50+k*0.2,-0.45+k*0.15),V3(sx*(1.07+k*0.08),2.50+k*0.2,-0.45+k*0.15),0.018);
 }
 carbon.box(V3(0,2.22,3.3),0.8,0.09,0.8);
 metals.push(clean(new TorusGeometry(0.68,0.095,8,32).rotateX(Math.PI/2).translate(0,2.43,3.3)));
 metals.push(clean(new TorusGeometry(0.52,0.035,5,32).rotateX(Math.PI/2).translate(0,2.44,3.3)));
 for(let i=0;i<8;i++){const t=i*Math.PI/4;edge.box(V3(Math.cos(t)*0.68,2.53,3.3+Math.sin(t)*0.68),0.06,0.045,0.06);}
 // Ventral access hatch and recessed sensor puck.
 hull.bevelBox(V3(0,-1.67,-0.4),0.62,0.06,0.9,0.05);
 metals.push(clean(new TorusGeometry(0.3,0.035,5,24).rotateX(Math.PI/2).translate(0,-1.76,-0.4)));
 for(const q of RCS_QUADS) {carbon.bevelBox(V3(q.x,q.y,q.z),0.2,0.2,0.25,0.05);edge.box(V3(q.x,q.y,q.z),0.205,0.045,0.15);}
 for(const t of RCS_THRUSTERS) {
  const g=new ConeGeometry(0.085,0.18,10,1,true);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y,t.dir.clone().negate()));
  const c=t.pos.clone().addScaledVector(t.dir,-0.09); metals.push(clean(g.translate(c.x,c.y,c.z)));
 }
 for(const n of NOZZLES) {
  metals.push(clean(new TorusGeometry(n.r*1.02,0.045,6,32).translate(n.x,n.y,EXIT_Z)));
  metals.push(clean(new TorusGeometry(n.r*0.53,0.05,6,24).translate(n.x,n.y,NOZZLE_Z+0.30)));
  for(let i=0;i<12;i++) {
   const t=i*Math.PI/6, c=Math.cos(t), si=Math.sin(t);
   beam(metal,V3(n.x+c*n.r*0.57,n.y+si*n.r*0.57,8.55),V3(n.x+c*n.r*0.96,n.y+si*n.r*0.96,9.3),0.018);
  }
 }
 const light = sx => {
  const m=new Mesher();
  for(const z of [-5.4,-3.1]) m.box(V3(sx*(z<-4?8.2:10.0),-0.28,z),0.03,0.04,0.22);
  for(const z of [4.8,6.8]) m.box(V3(sx*5.53,0.48,z),0.028,0.045,0.16);
  return m.geometry();
 };
 return {hull:hull.geometry(),armor:armor.geometry(),practicals:practicals.geometry(),tiles:tiles.geometry(),carbon:carbon.geometry(),glass:s.glass.geometry(),edge:edge.geometry(),
  metal:merge([metal.geometry(),...metals]),nozzle:buildNozzle(),
  lights:{port:light(-1),starboard:light(1),strobe:clean(new SphereGeometry(0.06,8,6).translate(0,3.01,-2.4))},
  plume:plumeGeometry(),exhaust:exhaustGeometry(),throat:throatGeometry(),cockpitEye:COCKPIT_EYE.clone()};
}

function colored( m, c=[0,0,0] ) { return m.geometry({color:c}); }

// The cartography table: a pool-table slab on a solid base. A recessed toe plinth, a body inset under a thick apron, the dark
// playing surface ( the hologram's emitter ) sunk between four rails. Lit lines: along the rails' inner edges, under the apron's
// lip and round the toe on the deck, with a small emitter node in each corner of the surface. Hull metres.
function holoTable( frame, wall, lights ) {
 const T=HOLO_TABLE, cx=T.base.x+SEAT.x, cz=T.base.z+SEAT.z, y0=CAB.floor, hw=T.w/2, hl=T.l/2, r=T.rail, ow=hw+r, ol=hl+r, top=T.top;
 const P=(x,y,z)=>V3(cx+x,y0+y,cz+z);
 wall.box(P(0,0.04,0),ow-0.22,0.04,ol-0.22); // toe plinth
 frame.bevelBox(P(0,0.4,0),ow-0.1,0.32,ol-0.1,0.05); // body
 frame.bevelBox(P(0,(0.7+top-0.005)/2,0),ow,(top-0.005-0.7)/2,ol,0.03); // apron and top slab
 wall.box(P(0,top-0.0025,0),hw,0.0025,hl); // the playing surface, dark
 const ry=top+T.railH/2;
 for(const s of [-1,1]) {
  frame.bevelBox(P(s*(hw+r/2),ry,0),r/2,T.railH/2,ol,0.012); // long rails
  frame.bevelBox(P(0,ry,s*(hl+r/2)),hw,T.railH/2,r/2,0.012); // end rails
  lights.box(P(s*(hw+0.004),top+0.012,0),0.004,0.006,hl); // inner edge light lines
  lights.box(P(0,top+0.012,s*(hl+0.004)),hw,0.006,0.004);
  lights.box(P(s*(ow+0.004),0.712,0),0.004,0.006,ol); // under the apron's lip
  lights.box(P(0,0.712,s*(ol+0.004)),ow,0.006,0.004);
  lights.box(P(s*(ow-0.21),0.003,0),0.008,0.002,ol-0.21); // round the toe, on the deck
  lights.box(P(0,0.003,s*(ol-0.21)),ow-0.21,0.002,0.008);
  for(const t of [-1,1]) lights.box(P(s*(hw-0.03),top+0.004,t*(hl-0.03)),0.016,0.004,0.016); // emitter nodes
 }
}

export function buildInteriorGeometry() {
 const s=shell(true), frame=new Mesher(), wall=new Mesher(), lamps=new Mesher(), lights=new Mesher();
 // A continuous low observation rail leaves the full panoramic upper glass clear.
 for(const w of panes) {
  const [a,b]=w.pts;
  beam(frame,a.clone().add(V3(0,-0.035,0)),b.clone().add(V3(0,-0.035,0)),0.065);
  beam(lights,a.clone().add(V3(0,-0.15,0.01)),b.clone().add(V3(0,-0.15,0.01)),0.009);
 }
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
  for(let z=-6.4;z<5;z+=0.85) {
   // The starboard aisle steps outboard around Mars, so its floor lamps stop at his dock.
   const m=CABIN_WALK.obstacles[2], ex=sx*1.12-SEAT.x, ez=z-SEAT.z;
   if(ex>m.min[0]&&ex<m.max[0]&&ez+0.105>m.min[2]&&ez-0.105<m.max[2]) continue;
   lamps.box(V3(sx*1.12,CAB.floor+0.003,z),0.014,0.002,0.21);
  }
  beam(frame,V3(sx*2.27,-0.81,0),V3(sx*2.27,-0.81,5.4),0.035);
 }
 // Mars docking cradle beside the helm, aligned to the same basis as the animated slabs and clickable display.
 const rack=MARS.base.clone().add(SEAT), back=rack.clone().addScaledVector(MARS.normal,-0.13);
 const at=(x,y)=>back.clone().addScaledVector(MARS.right,x).add(V3(0,y,0));
 beam(frame,at(-0.49,0.06),at(0.49,0.06),0.06);
 beam(frame,at(-0.49,MARS.h-0.04),at(0.49,MARS.h-0.04),0.045);
 for(const x of [-0.49,0.49])beam(frame,at(x,0.05),at(x,MARS.h-0.04),0.035);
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
  if(i===0) {
   // ghzgod's rack: an open 19-inch frame whose face is the GhzRackScreen canvas quad; posts, top and kick plate stand proud of it
   const R=GHZ_RACK, yc=R.y0+R.h/2;
   for(const sz of [-1,1]) frame.box(V3(R.x-0.012,yc,z+sz*(R.w/2+0.016)),0.014,R.h/2+0.02,0.016);
   frame.box(V3(R.x-0.012,R.y0+R.h+0.012,z),0.014,0.012,R.w/2+0.032);
   frame.box(V3(R.x-0.012,R.y0-0.012,z),0.014,0.012,R.w/2+0.032);
   continue;
  }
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
 holoTable(frame,wall,lights);
 const shellGeo={frame:toEye(colored(s.frame)),wall:toEye(colored(s.wall)),glass:toEye(colored(s.glass))};
 const geo=buildCockpitGeometry(shellGeo);
 geo.cabin={frame:toEye(merge([colored(frame),wheel])),wall:toEye(colored(wall)),lamps:toEye(colored(lamps,[0.3,0,0])),lights:toEye(colored(lights,[1,0,0]))};
 return geo;
}

export function buildShipGeometry() { return {...buildExteriorGeometry(),cockpit:buildInteriorGeometry()}; }
