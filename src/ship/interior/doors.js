// The automatic doors' fixed frames and moving leaves, in hull metres. ShipGeometry calls buildDoors once.
// ctx: { frame, lights } Meshers for the jambs and lit strips, newLeaf() returns a fresh Mesher,
// beam( mesher, a, b, radius ), V3( x, y, z ), CAB ( floor and ceiling heights ).
// Returns one { mesher, color } per leaf, color [ door index, side -1|1, axis 0 for 'z' | 1 for 'x' ]: the vertex
// shader in ShipMaterials slides each leaf by its door's open fraction using that colour.
import { DOORS } from '../ShipDoors.js';

export function buildDoors( { frame, lights, newLeaf, beam, V3, CAB } ) {
 // Rounded jambs and recessed sliding pockets, with no sill across the walking route.
 for(const door of DOORS){
  const at=(u,y,v=0)=>door.axis==='z'?V3(door.x+u,y,door.z+v):V3(door.x+v,y,door.z+u);
  for(const sx of [-1,1]){
   beam(frame,at(sx*(door.width/2+0.07),CAB.floor),at(sx*(door.width/2+0.07),1.4),0.07);
   beam(lights,at(sx*(door.width/2+0.02),-0.6,-0.085),at(sx*(door.width/2+0.02),1.1,-0.085),0.008);
  }
  beam(frame,at(-door.width/2-0.1,1.42),at(door.width/2+0.1,1.42),0.08);
 }
 const leaves=[];
 DOORS.forEach((door,i)=>{
  for(const side of [-1,1]){
   const leaf=newLeaf(),c=door.axis==='z'?V3(door.x+side*door.width/4,0.20,door.z):V3(door.x,0.20,door.z+side*door.width/4);
   leaf.bevelBox(c,door.axis==='z'?door.width/4-0.008:0.065,1.14,door.axis==='z'?0.065:door.width/4-0.008,0.025);
   leaves.push({mesher:leaf,color:[i,side,door.axis==='z'?0:1]});
  }
 });
 return leaves;
}
