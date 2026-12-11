import {
 BufferGeometry, Float32BufferAttribute, LatheGeometry, SphereGeometry, TorusGeometry, ConeGeometry,
 mergeGeometries, Vector2, Vector3, Quaternion,
} from '../engine/index.js';
import { buildCockpitGeometry } from '../cockpit/CockpitBuild.js';
import { MARS, HOLO_TABLE, GHZ_RACK, SCIENCE_STATION, scienceFrame, scienceArc } from '../cockpit/layout.js';
import { DOORS } from './ShipDoors.js';
import { SEATING_CUSHIONS, SEATING_SHELLS } from './interior/seating.js';

// Asterline 07: a circular observation saucer with tangent engine bodies and an inhabited aft spine.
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
// The original flight model retains its reference stations; the visible aft hull extends to EXIT_Z.
export const HULL = [ { z: -9, w: 1.8 }, { z: -5.5, w: 3.75 }, { z: 0, w: 2.6 }, { z: 8.6, w: 2.4 } ];
// A single circular plan contains the bridge, accommodation and propulsion.
export const DISC = { x: 0, z: 3.8, radius: 12.8, cabinRadius: 12.45, segments: 32 };
export const RING_P = Array.from({length:DISC.segments},(_,i)=>{
 const t=(i-0.5)*Math.PI*2/DISC.segments;
 return [DISC.cabinRadius*Math.sin(t),DISC.z-DISC.cabinRadius*Math.cos(t)];
});
export const CAB = { floor: -0.95, ceil: 1.65, halfW: 12.45, zFront: -8.65, zAft: 23.4 };
// Physical engine extent, in hull metres. The two axes are tangent to the circular saucer shoulders.
export const NOZZLE_Z = 21.6, EXIT_Z = 24.6, NOZZLE_LEN = 3.0;
export const NOZZLES = [-1,1].map(sx=>({name:sx<0?'port':'starboard',x:sx*12.35,y:0.15,r:1.55,startZ:NOZZLE_Z,exitZ:EXIT_Z,throatR:1.55*0.36}));
export const THROAT_Z = NOZZLE_Z + 0.28 * NOZZLE_LEN;
export const PLUME_SCALE = n => n.r / 0.95;
export const RCS_QUADS = [-125,-65,65,125].map((deg,i)=>{
 const t=deg*Math.PI/180;return {name:'rim attitude jets '+i,x:12.62*Math.sin(t),y:-0.32,z:DISC.z-12.62*Math.cos(t)};
});
export const RCS_THRUSTERS = [];
for ( const q of RCS_QUADS ) for ( const d of [ [0,1,0], [0,-1,0], [-(q.z-DISC.z)/12.62,0,q.x/12.62], [(q.z-DISC.z)/12.62,0,-q.x/12.62] ] ) {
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

	// a bevelled box in its own frame ( interior/seating.js: centre c, half extents h, bevel r ), tilted by a about
	// k = ( cos psi, 0, -sin psi )
	tiltedBevelBox( { c, h, r, a, psi } ) {

		const t = new Mesher();
		t.bevelBox( V3( 0, 0, 0 ), h[ 0 ], h[ 1 ], h[ 2 ], r );
		const q = new Quaternion().setFromAxisAngle( V3( Math.cos( psi ), 0, - Math.sin( psi ) ), a ), v = new Vector3();
		for ( let i = 0; i < t.p.length; i += 3 ) {

			v.set( t.p[ i ], t.p[ i + 1 ], t.p[ i + 2 ] ).applyQuaternion( q );
			this.p.push( v.x + c[ 0 ], v.y + c[ 1 ], v.z + c[ 2 ] );
			v.set( t.n[ i ], t.n[ i + 1 ], t.n[ i + 2 ] ).applyQuaternion( q );
			this.n.push( v.x, v.y, v.z );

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
const ENGINE_OPENINGS = [15,16];
const WINDOW_EDGES = RING_P.map((_,i)=>i).filter(i=>i<13||i>19);
const SILL = -0.12;
const basePoint = ( i, y ) => V3( RING_P[i][0], y, RING_P[i][1] );
const roofPoint = i => {
 const [x,z] = RING_P[i];
 return V3(x*0.88,CAB.ceil,DISC.z+(z-DISC.z)*0.88);
};
const DOME_R = DISC.cabinRadius*0.88;
const domeY = r => CAB.ceil+0.78*(1-(r/DOME_R)**2);
const polar = (r,t,y) => V3(r*Math.sin(t),y,DISC.z-r*Math.cos(t));

// Canopy skylights: the five forward panes' sectors ( 30, 31, 0, 1, 2 ) continue up the dome as curved glass, two rows deep,
// between a header ring just inside the roof edge and a crown ring forward of the chart table ( whose hologram is sized to the
// solid dome over it, layout HOLO_TABLE.ceil ). Glass lies on the dome itself; ribs run
// along every sector seam ( continuing the windshield mullions ) and round three rings, the middle one carrying the helm's
// ceiling lamp. Both views build them here, so the hull's skylights and the bridge's are the same openings.
// t: half the sector span ( radians, t = 0 straight ahead ), rows: ring radii from the dome axis, w: rib half width,
// d: inner rib depth ( the rings run deeper, primary frame ), cap: the exterior raised frame.
export const SKYLIGHT = { t: 2.5*Math.PI*2/DISC.segments, sectors: 5, rows: [5.0,8.0,10.45], w: 0.06, d: 0.1, cap: 0.03 };
const domeN = (t,r,s=1) => { const k=1.56*r/(DOME_R*DOME_R); return V3(k*Math.sin(t),1,-k*Math.cos(t)).normalize().multiplyScalar(s); };
const domeP = (t,r,lift=0) => { const p=polar(r,t,domeY(r)); return lift ? p.addScaledVector(domeN(t,r),lift) : p; };
const skyT = k => -SKYLIGHT.t + k*2*SKYLIGHT.t/SKYLIGHT.sectors;
const wrap = t => Math.atan2(Math.sin(t),Math.cos(t));
const inSkyAngle = t => Math.abs(wrap(t)) < SKYLIGHT.t - 1e-6;
// a triangle with per-vertex normals, wound to face along them
function smoothTri(mesh,a,b,c,na,nb,nc) {
 const n=b.clone().sub(a).cross(c.clone().sub(a));if(n.lengthSq()<1e-14)return;
 if(n.dot(na.clone().add(nb).add(nc))<0){[b,c]=[c,b];[nb,nc]=[nc,nb];}
 for(const p of [a,b,c])mesh.p.push(p.x,p.y,p.z);
 for(const q of [na,nb,nc])mesh.n.push(q.x,q.y,q.z);
}
// Analytic normals keep the shallow circular dome smooth under grazing light. Rings land on the skylight rows; the crown,
// where the surface is nearly flat, uses half the segments ( one fan ring stitches the two, so no T-junction opens ).
const DOME_RINGS = [0,1,2,3,4].map(j=>DOME_R*j/12).concat([5.0,6.0,7.0,8.0,8.8,9.6,10.45,DOME_R]);
function domeSurface(mesh,inside) {
 const count=96, s=inside?-1:1;
 const T=i=>(i/count-0.5/DISC.segments)*Math.PI*2;
 const at=(i,j)=>[domeP(T(i),DOME_RINGS[j]),domeN(T(i),DOME_RINGS[j],s)];
 const quad=(i0,i1,j)=>{const [a,na]=at(i0,j),[b,nb]=at(i1,j),[c,nc]=at(i1,j+1),[d,nd]=at(i0,j+1);smoothTri(mesh,a,b,c,na,nb,nc);smoothTri(mesh,a,c,d,na,nc,nd);};
 for(let j=0;j<DOME_RINGS.length-1;j++){
  const r0=DOME_RINGS[j],r1=DOME_RINGS[j+1];
  if(r1<=DOME_RINGS[4]+1e-9){for(let i=0;i<count;i+=2)quad(i,i+2,j);continue;}
  if(r0<DOME_RINGS[4]+1e-9){
   for(let i=0;i<count;i+=2){const [a,na]=at(i,j),[b,nb]=at(i+2,j),[o0,n0]=at(i,j+1),[o1,n1]=at(i+1,j+1),[o2,n2]=at(i+2,j+1);
    smoothTri(mesh,a,o1,o0,na,n1,n0);smoothTri(mesh,a,b,o1,na,nb,n1);smoothTri(mesh,b,o2,o1,nb,n2,n1);}
   continue;
  }
  const sky=r0>=SKYLIGHT.rows[0]-1e-9&&r1<=SKYLIGHT.rows[2]+1e-9;
  for(let i=0;i<count;i++){if(sky&&inSkyAngle((T(i)+T(i+1))/2))continue;quad(i,i+1,j);}
 }
}
// Curved glass in each sector and row, inset by the rib half width; ribs fill the seams. Inside, each rib is a deep box
// section under the glass; outside, a low raised frame over the glass edge.
function skylights(frame,glass,inside) {
 const {rows,w,d,cap,sectors}=SKYLIGHT, s=inside?-1:1, NU=2, NV=2;
 for(let k=0;k<sectors;k++)for(let q=0;q<2;q++){
  const r0=rows[q]+w,r1=rows[q+1]-w;
  const at=(u,v)=>{const r=r0+(r1-r0)*v,t=skyT(k)+w/r+(skyT(k+1)-skyT(k)-2*w/r)*u;return [domeP(t,r),domeN(t,r,s)];};
  for(let i=0;i<NU;i++)for(let j=0;j<NV;j++){
   const [a,na]=at(i/NU,j/NV),[b,nb]=at((i+1)/NU,j/NV),[c,nc]=at((i+1)/NU,(j+1)/NV),[e,ne]=at(i/NU,(j+1)/NV);
   smoothTri(glass,a,b,c,na,nb,nc);smoothTri(glass,a,c,e,na,nc,ne);
  }
 }
 // rib( path ( u ) -> [ t, r ], lateral ( u, side ) -> [ t, r ], segments, depth, half width, end caps )
 const rib=(lat,n,depth,ww,caps)=>{
  const P=(u,side,h)=>{const [t,r]=lat(u,side*ww);return domeP(t,r,h);};
  const lo=inside?-depth:cap, sides=[];
  for(let i=0;i<n;i++){
   const u0=i/n,u1=(i+1)/n,mid=P((u0+u1)/2,0,lo/2);
   for(const side of [-1,1])frame.quad(P(u0,side,0),P(u1,side,0),P(u1,side,lo),P(u0,side,lo),mid,99);
   const [t,r]=lat((u0+u1)/2,0);
   frame.quad(P(u0,-1,lo),P(u1,-1,lo),P(u1,1,lo),P(u0,1,lo),{n:domeN(t,r,s)},99);
   if(i===0)sides.push(0);if(i===n-1)sides.push(1);
  }
  // a closed end faces away along the rib
  if(caps)for(const u of sides)frame.quad(P(u,-1,0),P(u,1,0),P(u,1,lo),P(u,-1,lo),P(u===0?0.5:0.5,0,lo/2),99);
 };
 const ww=inside?w:w+0.012;
 // seams: radial ribs, two segments a row, ending inside the deeper rings
 for(let k=0;k<=sectors;k++){
  const t=skyT(k),ra=rows[0]-w,rb=rows[2]+w;
  rib((u,o)=>{const r=ra+(rb-ra)*u;return [t+o/r,r];},4,d,ww,false);
 }
 // rings: two segments a sector, a little deeper, closed at both ends
 for(const R of rows){
  const ta=-SKYLIGHT.t-w/R,tb=SKYLIGHT.t+w/R;
  rib((u,o)=>[ta+(tb-ta)*u,R+o],sectors*2,d+0.012,ww,true);
 }
}
const panes = WINDOW_EDGES.map( i => {
 const j = ( i + 1 ) % RING_P.length;
 const a = basePoint(i,SILL), b = basePoint(j,SILL), c = roofPoint(j), d = roofPoint(i);
 // A 55 mm structural mullion, shared by adjacent panes, plus a recessed upper gasket.
 const t = 0.0275 / a.distanceTo(b);
 return { name: i === 0 ? 'front' : i < DISC.segments/2 ? 'starboard' : 'port', index: i,
  pts: [a.clone().lerp(b,t), b.clone().lerp(a,t), c.clone().lerp(d,t).add(V3(0,-0.06,0)), d.clone().lerp(c,t).add(V3(0,-0.06,0))] };
} );

const eyeWindows = panes.map( w => ({ ...w, pts: w.pts.map( p => p.clone().sub(SEAT) ), normal: w.pts[1].clone().sub(w.pts[0]).cross(w.pts[2].clone().sub(w.pts[0])).normalize() }) );
export function cockpitWindows() {
 return eyeWindows;
}
// The skylight glass as eye-local loops ( each curved pane's outline, sampled along its arcs ), for the HUD's glass clip.
// Indices start at 100, clear of the band's ring indices.
const eyeSkylights = [];
for(let k=0;k<SKYLIGHT.sectors;k++)for(let q=0;q<2;q++){
 const {rows,w}=SKYLIGHT, r0=rows[q]+w, r1=rows[q+1]-w, ta=r=>skyT(k)+w/r, tb=r=>skyT(k+1)-w/r, pts=[];
 for(let i=0;i<=4;i++)pts.push(domeP(ta(r0)+(tb(r0)-ta(r0))*i/4,r0));
 for(let i=1;i<4;i++){const r=r0+(r1-r0)*i/4;pts.push(domeP(tb(r),r));}
 for(let i=4;i>=0;i--)pts.push(domeP(ta(r1)+(tb(r1)-ta(r1))*i/4,r1));
 for(let i=3;i>0;i--){const r=r0+(r1-r0)*i/4;pts.push(domeP(ta(r),r));}
 const tm=(skyT(k)+skyT(k+1))/2, rm=(r0+r1)/2;
 eyeSkylights.push({name:'skylight',index:100+k*2+q,sector:k,row:q,pts:pts.map(p=>p.sub(SEAT)),normal:domeN(tm,rm,-1)});
}
export function cockpitSkylights() {
 return eyeSkylights;
}

function beam( m, a, b, radius = 0.035 ) {
 const axis = b.clone().sub(a).normalize();
 const u = new Vector3().crossVectors(axis, Math.abs(axis.y) > 0.95 ? V3(1,0,0) : Y).normalize().multiplyScalar(radius);
 const v = new Vector3().crossVectors(axis,u).normalize().multiplyScalar(radius);
 const ring = p => [p.clone().add(u).add(v),p.clone().sub(u).add(v),p.clone().sub(u).sub(v),p.clone().add(u).sub(v)];
 const A = ring(a), B = ring(b), mid = a.clone().add(b).multiplyScalar(0.5);
 for(let i=0;i<4;i++) m.quad(A[i],A[(i+1)%4],B[(i+1)%4],B[i],mid,4);
 m.poly(A,mid); m.poly(B,mid);
}

// Continuous pressure shell: floor, side sills, solid aft walls and bevelled crown. Both views
// use this builder, so stepping to the glass never reveals a second, incompatible exterior wall.
function shell( inside ) {
 const frame = new Mesher(), wall = new Mesher(), glass = new Mesher(), ribs = new Mesher();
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
  } else if(!ENGINE_OPENINGS.includes(i) && !(inside && i>=14 && i<=18)) face(wall,a,b,c,d);
  // A sealed step-free deck; the exterior lower armour continues below it.
  frame.tess(a,b,V3(0,CAB.floor,DISC.z),{n:inside?Y:V3(0,-1,0)},1);
 }
 domeSurface(frame,inside);
 skylights(ribs,glass,inside);
 for(const w of panes) {
  const p=w.pts;
  face(glass,...p,5);
 }
 return {frame,wall,glass,ribs};
}

// The lighting is authored in hull metres and reused by the material's local light falloff.
// Blue bridge perimeter and amber aft task lamps keep the dark-adapted observation deck quiet.
export const CABIN_LIGHTS = [
 {a:[-5.8,-0.65,-7.2],b:[-5.2,-0.65,-7.5],col:[0.18,0.65,1],k:0.5,wall:true},
 {a:[5.8,-0.65,-7.2],b:[5.2,-0.65,-7.5],col:[0.18,0.65,1],k:0.5,wall:true},
 // the helm's overhead lamp hangs from the skylights' middle ring ( SKYLIGHT.rows[1] ). It is also the main viewer's projector:
 // its lens ( src/cockpit/MainViewer.js ) takes the place of the light strip under the housing
 {a:[-0.9,1.863,-4.17],b:[0.9,1.863,-4.17],col:[0.45,0.7,1],k:0.6,projector:true},
 {a:[0,0.2,-4.5],b:[0,0.2,-4.5],col:[0.2,0.5,1],k:0.6,glow:true},
 ...[7.5,13.5,19.5,22.5].map(z=>({a:[-0.8,1.48,z],b:[0.8,1.48,z],col:[1,0.7,0.42],k:1.1})),
 ...[-1,1].map(sx=>({a:[sx*3.0,1.4,8.5],b:[sx*3.0,1.4,12.0],col:sx<0?[1,0.65,0.35]:[0.4,0.7,1],k:1.0})),
 // the cartography table's hologram: a faint cyan spill on the chair back, the deck and the crown
 ((T,e)=>({a:[T.base.x+SEAT.x-e[0],T.base.y+SEAT.y+T.top+0.3,T.base.z+SEAT.z-e[1]],b:[T.base.x+SEAT.x+e[0],T.base.y+SEAT.y+T.top+0.3,T.base.z+SEAT.z+e[1]],col:[0.2,0.75,1],k:0.18,glow:true}))(HOLO_TABLE,[HOLO_TABLE.l*0.3*Math.sin(HOLO_TABLE.yaw||0),HOLO_TABLE.l*0.3*Math.cos(HOLO_TABLE.yaw||0)]),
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
 const T=HOLO_TABLE, x=T.base.x+SEAT.x, z=T.base.z+SEAT.z, q=Math.abs(Math.sin(T.yaw||0))>0.5, a=T.w/2+T.rail+0.23, b=T.l/2+T.rail+0.23, hx=q?b:a, hz=q?a:b;
 return box(x-hx,z-hz,x+hx,z+hz);
};
// The science station ( layout SCIENCE_STATION ), hull metres grown by the body radius: its desk's arc and, apart, its chair ( so the
// aisle behind the chair, where the operator stands up, stays open ).
const scienceBoxes = () => {
 const S=SCIENCE_STATION, F=scienceFrame(), hull=(x,z)=>F.at(x,0,z).add(SEAT);
 const bound=(pts)=>box(Math.min(...pts.map(p=>p.x))-0.23,Math.min(...pts.map(p=>p.z))-0.23,Math.max(...pts.map(p=>p.x))+0.23,Math.max(...pts.map(p=>p.z))+0.23);
 const desk=[];
 for(let i=0;i<=12;i++) for(const r of [S.deskIn+0.1,S.deskOut]) { const [x,,z]=scienceArc((i/6-1)*S.deskSpan/DEG,0,r); desk.push(hull(x,z)); }
 const chair=[]; for(let i=0;i<8;i++){const a=i/8*Math.PI*2; chair.push(hull(0.3*Math.sin(a),0.3*Math.cos(a)));}
 return [bound(desk),bound(chair)];
};
const DEG=Math.PI/180;
// Obstacles include body clearance. The pressure-shell footprint follows the facets rather than a bounding box.
export const CABIN_WALK = {
 eye:1.65, floor:CAB.floor-SEAT.y, ceiling:1.95-SEAT.y,
 seat:[-1.3,CAB.floor-SEAT.y,0.2],
 areas:[box(-12.45,-8.65,12.45,16.25),box(-4.3,5.5,4.3,23.1)],
 boundary:RING_P.map(([x,z])=>[x*0.945-SEAT.x,DISC.z+(z-DISC.z)*0.945-SEAT.z]), radius:0.23,
 extension:box(-4.3,6.1,4.3,23.1),
 obstacles:[
  box(-1.04,-5.22,1.03,-3.86), box(-0.65,-3.92,0.65,-2.37),
  marsBox(), tableBox(),
  box(-13,5.48,-0.87,6.12),box(0.87,5.48,13,6.12),
  // Corridor partitions, with openings into the two side rooms.
  ...[-1,1].flatMap(sx=>[box(sx*1.5-0.3,6.12,sx*1.5+0.3,9.43),box(sx*1.5-0.3,10.77,sx*1.5+0.3,17.3)]),
  box(-4.6,6.1,-4.25,23.4),box(4.25,6.1,4.6,23.4),
  box(-4.6,13.5,-1.5,14.1),box(1.5,13.5,4.6,14.1),
  box(-4.6,17.3,-0.87,17.9),box(0.87,17.3,4.6,17.9),
  box(-4.6,20.8,-0.87,21.4),box(0.87,20.8,4.6,21.4),
  box(-4.6,23.1,4.6,23.6),
  box(-4.25,7.2,-3.25,12.6),box(3.2,7.2,4.25,12.6),
  box(-3.85,18.3,-2.2,20.4),box(2.2,18.3,3.85,20.4),
  box(-3.48,11.8,-2.12,13.2),box(-4.13,21.37,-2.67,23.1),box(2.67,21.37,4.13,23.1),
  ...scienceBoxes(),
 ],
};

// Thin curved armour panels follow the circular dome instead of forming separate pods.
function radialPatch(mesh,a0,a1,r0,r1,lift=0) {
 const p=(a,r)=>polar(r,a,domeY(r)+lift);
 mesh.quad(p(a0,r0),p(a1,r0),p(a1,r1),p(a0,r1),{n:Y},1.2);
}

export function buildExteriorGeometry() {
 const s=shell(false), hull=s.frame, tiles=new Mesher(), carbon=s.wall, edge=new Mesher(), metal=new Mesher(), armor=s.ribs, practicals=new Mesher();
 const metals=[];
 const N=96, ang=i=>(i/N-0.5/DISC.segments)*Math.PI*2;
 // A continuous knife rim and shallow underside. Both axes have exactly the same radius.
 const lower=[[DISC.cabinRadius,-0.12],[DISC.radius,-0.32],[DISC.radius,-0.40],[12.45,-0.95],[8.8,-1.42],[0,-1.42]];
 for(let k=0;k<lower.length-1;k++)for(let i=0;i<N;i++){
  // The aft mouth slots are cut through the rim; the engines themselves remain inside the circle.

  const [r,y]=lower[k],[rr,yy]=lower[k+1],m=k<3?armor:tiles;
  m.quad(polar(r,ang(i),y),polar(r,ang(i+1),y),polar(rr,ang(i+1),yy),polar(rr,ang(i),yy),V3(0,0,DISC.z),1.2);
  if(k===1)beam(edge,polar(r,ang(i),y),polar(r,ang(i+1),y),0.018);
 }
 // Layered circular courses: dark reveals and shallow overlapping ceramic plates.
 // Courses that cross the skylights stop at their edge ribs ( the 10.45 m course becomes the skylights' header frame ).
 for(const radius of [4.4,7.7,10.45])for(let i=0;i<48;i++){
  let a=wrap(i*Math.PI/24),b=a+Math.PI/24;
  if(radius>SKYLIGHT.rows[0]-0.2&&radius<SKYLIGHT.rows[2]+0.2){
   const e=SKYLIGHT.t+(SKYLIGHT.w+0.02)/radius;
   if(a>=-e&&b<=e)continue;
   if(a<e&&b>e)a=e; else if(a<-e&&b>-e)b=-e;
  }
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
 metals.push(clean(new TorusGeometry(0.66,0.065,6,40).rotateX(Math.PI/2).translate(0,2.28,DISC.z+3.5)));
 metals.push(clean(new TorusGeometry(0.49,0.025,5,32).rotateX(Math.PI/2).translate(0,2.29,DISC.z+3.5)));
 for(let i=0;i<8;i++){const t=i*Math.PI/4;edge.box(V3(Math.sin(t)*0.66,2.34,DISC.z+3.5+Math.cos(t)*0.66),0.05,0.025,0.05);}
 for(const sx of [-1,1]){
  beam(metal,V3(sx*0.45,2.35,2.0),V3(sx*0.5,3.05,2.3),0.018);
  for(let k=0;k<3;k++)beam(metal,V3(sx*0.5,2.55+k*0.16,2.10+k*0.07),V3(sx*0.82,2.55+k*0.16,2.10+k*0.07),0.012);
 }
 // Long tangential engine bodies meet the saucer shoulders and project aft.
 for(const n of NOZZLES){
  const sections=[[3.0,0.05,0.06],[5.8,1.2,0.72],[9,1.82,1.05],[15.2,1.9,1.15],[20.3,1.78,1.3],[23.6,1.63,1.5],[24.6,1.56,1.55]];
  const ring=(row,i)=>{const [z,rx,ry]=row,t=i*Math.PI/16;return V3(n.x+rx*Math.cos(t),n.y+ry*Math.sin(t),z);};
  for(let k=0;k<sections.length-1;k++)for(let i=0;i<32;i++){
   const m=i<17?armor:carbon;
   const normal=(k,i)=>{const a=sections[Math.max(0,k-1)],b=sections[Math.min(sections.length-1,k+1)],r=sections[k],t=i*Math.PI/16;
    return V3(Math.cos(t)/r[1],Math.sin(t)/r[2],-((b[1]-a[1])*Math.cos(t)**2/r[1]+(b[2]-a[2])*Math.sin(t)**2/r[2])/(b[0]-a[0])).normalize();};
   const pts=[ring(sections[k],i),ring(sections[k],i+1),ring(sections[k+1],i+1),ring(sections[k+1],i)];
   const ns=[normal(k,i),normal(k,i+1),normal(k+1,i+1),normal(k+1,i)];
   for(const indices of [[0,1,2],[0,2,3]]){
    const [a,b,c]=indices.map(j=>pts[j]);
    if(b.clone().sub(a).cross(c.clone().sub(a)).dot(ns[indices[0]])<0)indices.reverse();
    for(const j of indices){m.p.push(...pts[j].toArray());m.n.push(...ns[j].toArray());}
   }
  }
  carbon.poly(Array.from({length:32},(_,i)=>ring(sections[0],i)),{n:V3(0,0,-1)});
  // Swept root blends the engine shoulder into the inhabited aft spine.
  const sx=Math.sign(n.x);
  const root=[V3(sx*4.4,1.55,9),V3(sx*11.8,1.0,8),V3(sx*12.6,1.2,19),V3(sx*4.4,1.55,18.5)];
  armor.poly(root,{n:Y});
  const bottom=root.map(p=>V3(p.x,-1.05,p.z));tiles.poly(bottom,{n:V3(0,-1,0)});
  for(let i=0;i<4;i++)hull.quad(root[i],root[(i+1)%4],bottom[(i+1)%4],bottom[i],V3(sx*8,0,15),2.5);
  // Recessed swept radiator slots break up the engine root; each has a metallic lip and vanes.
  const vent=[V3(sx*6.2,1.58,12.0),V3(sx*10.4,1.36,11.1),V3(sx*10.7,1.40,17.4),V3(sx*6.2,1.58,16.3)];
  carbon.poly(vent,{n:Y});
  for(let j=0;j<12;j++){
   const u=(j+0.5)/12;
   beam(carbon,vent[0].clone().lerp(vent[3],u).add(V3(0,0.07,0)),vent[1].clone().lerp(vent[2],u).add(V3(0,0.07,0)),0.045);
  }
  for(let j=0;j<4;j++)beam(edge,vent[j],vent[(j+1)%4],0.045);
  // Narrow overlapping longitudinal cowling plates, recessed grille and orange edge light.
  for(let j=0;j<5;j++){
   const x=n.x+sx*(j-2)*0.42;
   beam(carbon,V3(x,1.25,11+j*0.25),V3(x,1.5,19.8),0.10);
   beam(armor,V3(x,1.35,11+j*0.25),V3(x,1.60,19.8),0.065);
  }
  for(let j=0;j<10;j++)beam(metal,V3(n.x-sx*1.85,-0.35,13+j*0.45),V3(n.x-sx*1.85,0.7,13.3+j*0.45),0.045);
  beam(practicals,V3(n.x+sx*1.8,0.25,11),V3(n.x+sx*1.78,0.35,19.5),0.025);
  metals.push(clean(new TorusGeometry(n.r*1.025,0.045,6,48).translate(n.x,n.y,n.exitZ)));
  for(let i=0;i<20;i++){
   const a=i*Math.PI/10;
   beam(metal,V3(n.x+Math.cos(a)*n.r*0.5,n.y+Math.sin(a)*n.r*0.5,n.startZ+0.6),V3(n.x+Math.cos(a)*n.r,n.y+Math.sin(a)*n.r,n.exitZ-0.08),0.022);
  }
 }
 // A low, chamfered aft hull contains the actual corridor deck.
 const spine=[[7.5,4.7,1.8],[14,4.9,2.0],[21.5,4.8,1.8],[23.6,4.5,1.4]];
 const cross=([z,w,y])=>[V3(-w,-1.15,z),V3(-w,1.1,z),V3(-w+0.5,y,z),V3(w-0.5,y,z),V3(w,1.1,z),V3(w,-1.15,z)];
 for(let k=0;k<spine.length-1;k++){
  const a=cross(spine[k]),b=cross(spine[k+1]);
  for(let i=0;i<6;i++)hull.quad(a[i],a[(i+1)%6],b[(i+1)%6],b[i],V3(0,0,15),2);
 }
 hull.poly(cross(spine.at(-1)),{n:V3(0,0,1)});
 // Recessed docking collar and service latches finish the aft pressure bulkhead.
 carbon.bevelBox(V3(0,0.18,23.615),1.25,1.05,0.025,0.02);
 metals.push(clean(new TorusGeometry(0.78,0.065,6,32).translate(0,0.18,23.66)));
 metals.push(clean(new TorusGeometry(0.62,0.025,4,32).translate(0,0.18,23.68)));
 for(const sx of [-1,1]){
  beam(practicals,V3(sx*1.35,-0.6,23.65),V3(sx*1.35,0.95,23.65),0.018);
  for(let j=0;j<3;j++)metal.box(V3(sx*2.9,-0.5+j*0.55,23.65),0.27,0.06,0.035,0.02);
 }
 for(const sx of [-1,1]){
  beam(practicals,V3(sx*4.6,0.95,15),V3(sx*4.45,0.9,22.8),0.023);
  for(let i=0;i<6;i++)armor.bevelBox(V3(sx*2.9,2.01,15+i*0.65),0.55,0.035,0.19,0.03);
 }
 // The shallow command spine grows out of the sensor island and flows into the aft roof.
 const dorsal=[[2.0,0.35,2.9],[4.5,1.1,3.05],[8.0,1.8,2.9],[13.0,2.6,2.4],[19.8,2.2,2.12]];
 for(let k=0;k<dorsal.length-1;k++){
  const strip=([z,w,y])=>[V3(-w,2.02,z),V3(-w*0.7,y,z),V3(w*0.7,y,z),V3(w,2.02,z)];
  const a=strip(dorsal[k]),b=strip(dorsal[k+1]);
  for(let i=0;i<3;i++)armor.quad(a[i],a[i+1],b[i+1],b[i],{n:i===1?Y:V3(i===0?-1:1,0.5,0)},2);
 }
 for(const sx of [-1,1]){
  beam(carbon,V3(sx*0.9,2.7,6),V3(sx*2.35,2.15,16),0.065);
  beam(practicals,V3(sx*1.7,2.4,10.5),V3(sx*2.1,2.2,13.2),0.022);
 }
 beam(metal,V3(0,3.0,6.1),V3(0,4.0,7.0),0.022);
 // Subtle warm practicals on the dome and cool illumination behind the panoramic band.
 for(const deg of [-120,-75,-30,30,75,120,180]){
  const t=deg*Math.PI/180,r=10.6;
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
  const m=new Mesher();for(const deg of [65,110]){const p=polar(12.78,sx*deg*Math.PI/180,-0.3);m.box(p,0.025,0.035,0.08);}return m.geometry();
 };
 hull.bevelBox(V3(0,-1.45,DISC.z),0.55,0.03,0.8,0.025);
 metals.push(clean(new TorusGeometry(0.22,0.025,5,24).rotateX(Math.PI/2).translate(0,-1.49,DISC.z)));
 return {hull:hull.geometry(),armor:armor.geometry(),practicals:practicals.geometry(),tiles:tiles.geometry(),carbon:carbon.geometry(),glass:s.glass.geometry(),edge:edge.geometry(),
  metal:merge([metal.geometry(),...metals]),nozzle:buildNozzle(),
  lights:{port:light(-1),starboard:light(1),strobe:clean(new SphereGeometry(0.045,8,6).translate(0,2.91,DISC.z))},
  plume:plumeGeometry(),exhaust:exhaustGeometry(),throat:throatGeometry(),cockpitEye:COCKPIT_EYE.clone()};
}

function colored( m, c=[0,0,0] ) { return m.geometry({color:c}); }

// The cartography table: a pool-table slab on a solid base. A recessed toe plinth, a body inset under a thick apron, the dark
// playing surface ( the hologram's emitter ) sunk between four rails. Lit lines: along the rails' inner edges, under the apron's
// lip and round the toe on the deck, with a small emitter node in each corner of the surface. Hull metres.
function holoTable( frame, wall, lights ) {
 const T=HOLO_TABLE, cx=T.base.x+SEAT.x, cz=T.base.z+SEAT.z, y0=CAB.floor, hw=T.w/2, hl=T.l/2, r=T.rail, ow=hw+r, ol=hl+r, top=T.top;
 // authored in the table's frame ( long axis z ) and turned by T.yaw: a quarter turn swaps the boxes' x and z half sizes
 const c=Math.cos(T.yaw||0), sn=Math.sin(T.yaw||0), q=Math.abs(sn)>0.5;
 const P=(x,y,z)=>V3(cx+x*c+z*sn,y0+y,cz-x*sn+z*c);
 const B=(m,f,p,a,b,d,...rest)=>m[f](p,q?d:a,b,q?a:d,...rest);
 B(wall,'box',P(0,0.04,0),ow-0.22,0.04,ol-0.22); // toe plinth
 B(frame,'bevelBox',P(0,0.4,0),ow-0.1,0.32,ol-0.1,0.05); // body
 B(frame,'bevelBox',P(0,(0.7+top-0.005)/2,0),ow,(top-0.005-0.7)/2,ol,0.03); // apron and top slab
 B(wall,'box',P(0,top-0.0025,0),hw,0.0025,hl); // the playing surface, dark
 const ry=top+T.railH/2;
 for(const s of [-1,1]) {
  B(frame,'bevelBox',P(s*(hw+r/2),ry,0),r/2,T.railH/2,ol,0.012); // long rails
  B(frame,'bevelBox',P(0,ry,s*(hl+r/2)),hw,T.railH/2,r/2,0.012); // end rails
  B(lights,'box',P(s*(hw+0.004),top+0.012,0),0.004,0.006,hl); // inner edge light lines
  B(lights,'box',P(0,top+0.012,s*(hl+0.004)),hw,0.006,0.004);
  B(lights,'box',P(s*(ow+0.004),0.712,0),0.004,0.006,ol); // under the apron's lip
  B(lights,'box',P(0,0.712,s*(ol+0.004)),ow,0.006,0.004);
  B(lights,'box',P(s*(ow-0.21),0.003,0),0.008,0.002,ol-0.21); // round the toe, on the deck
  B(lights,'box',P(0,0.003,s*(ol-0.21)),ow-0.21,0.002,0.008);
  for(const t of [-1,1]) B(lights,'box',P(s*(hw-0.03),top+0.004,t*(hl-0.03)),0.016,0.004,0.016); // emitter nodes
 }
}

export function buildInteriorGeometry() {
 const s=shell(true), frame=new Mesher(), ribs=new Mesher(), wall=new Mesher(), lamps=new Mesher(), lights=new Mesher();
 // Upholstery: one mesh per recline, its tilt ( a, psi ) in colour g, b for the soft surface ( interior/seating.js ).
 const upholstery=new Map(), uph=(variant,b)=>{const k=[variant,b.a,b.psi].join();if(!upholstery.has(k))upholstery.set(k,{m:new Mesher(),col:[variant,b.a,b.psi]});upholstery.get(k).m.tiltedBevelBox(b);};
 // A continuous low observation rail leaves the full panoramic upper glass clear.
 for(const w of panes) {
  const [a,b]=w.pts;
  beam(frame,a.clone().add(V3(0,-0.035,0)),b.clone().add(V3(0,-0.035,0)),0.065);
  beam(lights,a.clone().add(V3(0,-0.15,0.01)),b.clone().add(V3(0,-0.15,0.01)),0.009);
 }
 // The inhabited aft spine: central corridor, two side rooms and an engineering vestibule.
 // Floors overlap the circular deck slightly below its top to avoid coplanar surfaces.
 frame.box(V3(0,CAB.floor-0.045,14.7),4.5,0.035,8.7);
 frame.box(V3(0,1.56,14.7),4.5,0.04,8.7);
 for(const sx of [-1,1])wall.box(V3(sx*4.5,0.3,14.7),0.07,1.25,8.7);
 wall.box(V3(0,0.3,23.4),4.5,1.25,0.07);
 const partition=(axis,pos,lo,hi)=>{
  const mid=(lo+hi)/2,half=(hi-lo)/2;
  if(axis==='z')wall.box(V3(mid,0.3,pos),half,1.25,0.06);
  else wall.box(V3(pos,0.3,mid),0.06,1.25,half);
 };
 partition('z',5.8,-12.1,-1.1);partition('z',5.8,1.1,12.1);
 for(const sx of [-1,1]){
  partition('x',sx*1.5,5.8,9.2);partition('x',sx*1.5,11,17.6);
  partition('z',13.8,sx<0?-4.5:1.5,sx<0?-1.5:4.5);
 }
 for(const z of [17.6,21.1]){partition('z',z,-4.5,-1.1);partition('z',z,1.1,4.5);}
 // Rounded jambs and recessed sliding pockets, with no sill across the walking route.
 for(const door of DOORS){
  const at=(u,y,v=0)=>door.axis==='z'?V3(door.x+u,y,door.z+v):V3(door.x+v,y,door.z+u);
  for(const sx of [-1,1]){
   beam(frame,at(sx*(door.width/2+0.07),CAB.floor),at(sx*(door.width/2+0.07),1.4),0.07);
   beam(lights,at(sx*(door.width/2+0.02),-0.6,-0.085),at(sx*(door.width/2+0.02),1.1,-0.085),0.008);
  }
  beam(frame,at(-door.width/2-0.1,1.42),at(door.width/2+0.1,1.42),0.08);
 }
 for(const L of CABIN_LIGHTS) {
  if(L.glow) continue;
  const a=V3(...L.a), b=V3(...L.b);
  beam(frame,a,b,0.04); if(!L.projector) beam(lights,a.clone().add(V3(0,-0.045,0)),b.clone().add(V3(0,-0.045,0)),0.009);
 }
 // Floor tracks lead from the helm down the entire spine. Repeating wall ribs provide human scale.
 for(const sx of [-1,1]) {
  for(let z=-6.4;z<23;z+=0.85) {
   // The starboard aisle steps outboard around Mars, so its floor lamps stop at his dock.
   const m=CABIN_WALK.obstacles[2], ex=sx*1.12-SEAT.x, ez=z-SEAT.z;
   if(ex>m.min[0]&&ex<m.max[0]&&ez+0.105>m.min[2]&&ez-0.105<m.max[2]) continue;
   const tb=CABIN_WALK.obstacles[3]; // and pass under the cartography table's ends
   if(ex>tb.min[0]&&ex<tb.max[0]&&ez+0.105>tb.min[2]&&ez-0.105<tb.max[2]) continue;
   lamps.box(V3(sx*1.12,CAB.floor+0.003,z),0.014,0.002,0.21);
  }
  for(let z=6.7;z<23;z+=2.2){
   ribs.bevelBox(V3(sx*1.4,0.15,z),0.035,1.04,0.035,0.02); // vertex colour r = 2: structural frame ( src/ship/interior/surface.js )
   ribs.box(V3(sx*1.39,-0.7,z),0.018,0.05,0.5);
  }
 }
 // Mars' dock beside the helm: two guide posts either side of him, aligned to the same basis as the animated slabs and the
 // clickable display. Nothing spans between them: he backs out between the posts and walks in forwards ( src/mars/MarsBody.js ).
 const rack=MARS.base.clone().add(SEAT), back=rack.clone().addScaledVector(MARS.normal,-MARS.post.back);
 const at=(x,y)=>back.clone().addScaledVector(MARS.right,x).add(V3(0,y,0));
 for(const x of [-MARS.post.x,MARS.post.x])beam(frame,at(x,0),at(x,MARS.h-0.04),MARS.post.r);
 // Port crew lounge: separate leather cushions, low table, cabinetry and reading lamps.
 frame.bevelBox(V3(-3.85,-0.65,10.0),0.42,0.3,2.4,0.09);
 // Seats and the aft benches: raked pans and reclined backs ( interior/seating.js ), cognac leather ( 0 ) on composite shells ( 5 ).
 for(const b of SEATING_CUSHIONS) uph(0,b);
 for(const b of SEATING_SHELLS) uph(5,b);
 frame.bevelBox(V3(-2.8,-0.25,12.5),0.45,0.045,0.45,0.08);
 frame.box(V3(-2.8,-0.6,12.5),0.07,0.35,0.07);
 // Starboard systems workbench: layered service drawers and vertical equipment bays.
 for(let i=0;i<4;i++){
  const z=8.0+i*1.05;
  if(i===0) {
   const R=GHZ_RACK, yc=R.y0+R.h/2;
   frame.box(V3(R.x+0.32,yc,R.z),0.31,R.h/2,0.48);
   for(const sz of [-1,1]) frame.box(V3(R.x-0.012,yc,R.z+sz*(R.w/2+0.016)),0.014,R.h/2+0.02,0.016);
   for(const y of [R.y0-0.012,R.y0+R.h+0.012]) frame.box(V3(R.x-0.012,y,R.z),0.014,0.012,R.w/2+0.032);
   continue;
  }
  frame.bevelBox(V3(3.8,-0.34,z),0.42,0.6,0.45,0.055);
  frame.bevelBox(V3(3.75,0.30,z),0.48,0.035,0.48,0.03);
  frame.box(V3(4.22,0.8,z),0.08,0.45,0.45);
  for(let k=0;k<6;k++)frame.box(V3(3.36,-0.5+k*0.08,z),0.018,0.018,0.35);
  lamps.box(V3(3.33,0.02,z),0.006,0.012,0.14);
 }
 // Engineering cabinets leave a broad route around the centre; an aft bench faces back down the spine.
 for(const sx of [-1,1])for(let i=0;i<2;i++){
  frame.bevelBox(V3(sx*3.1,0,18.75+i*0.9),0.55,0.95,0.38,0.07);
  for(let j=0;j<7;j++)frame.box(V3(sx*2.52,0.2+j*0.1,18.75+i*0.9),0.02,0.018,0.28);
  lamps.box(V3(sx*2.50,0.9,18.75+i*0.9),0.008,0.02,0.11);
 }
 for(const sx of [-1,1]){
  frame.bevelBox(V3(sx*3.4,-0.68,22.3),0.5,0.25,0.7,0.07);
 }
 const leaves=[];
 DOORS.forEach((door,i)=>{
  for(const side of [-1,1]){
   const leaf=new Mesher(),c=door.axis==='z'?V3(door.x+side*door.width/4,0.20,door.z):V3(door.x,0.20,door.z+side*door.width/4);
   leaf.bevelBox(c,door.axis==='z'?door.width/4-0.008:0.065,1.14,door.axis==='z'?0.065:door.width/4-0.008,0.025);
   leaves.push(colored(leaf,[i,side,door.axis==='z'?0:1]));
  }
 });
 holoTable(frame,wall,lights);
 // the skylight ribs are structural frame ( surface kind 2 ), not ceiling plate
 const shellGeo={frame:merge([toEye(colored(s.frame)),toEye(colored(s.ribs,[2,0,0]))]),wall:toEye(colored(s.wall)),glass:toEye(colored(s.glass))};
 const geo=buildCockpitGeometry(shellGeo);
 geo.cabin={frame:merge([toEye(colored(frame)),toEye(colored(ribs,[2,0,0])),geo.scienceFrame]),wall:toEye(colored(wall)),lamps:toEye(colored(lamps,[0.3,0,0])),lights:toEye(colored(lights,[1,0,0]))};
 geo.seat=merge([geo.seat,...[...upholstery.values()].map(u=>toEye(colored(u.m,u.col)))]);
 geo.doors=toEye(merge(leaves));
 return geo;
}

export function buildShipGeometry() { return {...buildExteriorGeometry(),cockpit:buildInteriorGeometry()}; }
