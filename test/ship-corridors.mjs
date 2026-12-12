import assert from 'node:assert/strict';
import { Vector3 } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
import { CABIN_WALK, SEAT } from '../src/ship/ShipGeometry.js';
import { ShipDoors, DOORS } from '../src/ship/ShipDoors.js';

const doors=new ShipDoors(SEAT);
const walk=Object.create(Cockpit.prototype);
Object.assign(walk,{_walk:CABIN_WALK,feet:new Vector3(...CABIN_WALK.seat),walking:true,walkYaw:0,walkPitch:0,ship:{doors}});
const move=(x,z)=>{
 const target=new Vector3(x-SEAT.x,CABIN_WALK.floor,z-SEAT.z);
 for(let i=0;i<2400 && walk.feet.distanceTo(target)>0.045;i++){
  doors.update(1/60,walk.feet);
  const d=target.clone().sub(walk.feet);
  walk.walkYaw=Math.atan2(-d.x,-d.z);
  walk.walkStep(1/60,1,0,false,0,0);
 }
 assert(walk.feet.distanceTo(target)<0.05,`reachable hull waypoint ${x}, ${z}: ${walk.feet.toArray()}`);
 assert.equal(walk.feet.y,CABIN_WALK.floor,'continuous floor');
};
// From the seat the route rounds the cartography table by the starboard aisle ( the table's walk box spans |x| < 1.62, so the old
// straight leg up x = -1.3 ran into it ); the port side beside the seat belongs to the holo browser desk.
const ROUND_TABLE=[[-1.3,-1.5],[1.9,-1.5],[1.9,1.4]];
// Every room through its real door: the lounge, then round the low table's inboard lane and aft of it to the crew quarters;
// the systems room; the head and the galley vestibule across the corridor, and through the vestibule's archway into the mess; then
// engineering, round its centre ( the reactor's place ) and out to both wings.
const QUARTERS_VIA=[[-2.6,10.1],[-1.98,11.0],[-1.98,13.1],[-3.9,13.1],[-5.4,13.0]];
const MESS_VIA=[[0,15.7],[3.0,15.7],[3.6,14.4],[4.6,14.4],[5.3,13.9]];
const tour=[...ROUND_TABLE,[0,2],[0,7.5],[0,10.1],
 ...QUARTERS_VIA,[-7.5,10.0],[-9.5,8.0],[-5.8,13.4],...QUARTERS_VIA.slice().reverse(),[0,10.1],
 [2.6,10.1],[0,10.1],
 [0,15.7],[-3.0,15.7],[-2.9,16.9],[0,15.7],
 ...MESS_VIA,[7.5,10.0],[9.5,8.0],[5.8,13.4],...MESS_VIA.slice().reverse(),
 [0,17.0],[0,18.4],[-3.5,18.4],[-5.4,18.4],[-6.8,20.5],[-4.5,22.0],[0,22.8],[4.5,22.0],[6.8,20.5],[5.4,18.4],[3.5,18.4],[0,18.4],[0,17.0],
 [0,7.5],[0,2],...ROUND_TABLE.slice().reverse(),[-1.3,-3.2]];
for(const p of tour)move(...p);
console.log('PASS: walk from pilot through bridge door, lounge, crew quarters, systems room, head, galley, mess and engineering; return to seat');

for(const [i,d] of DOORS.entries()){
 const controller=new ShipDoors(SEAT),at=new Vector3(d.x-SEAT.x,CABIN_WALK.floor,d.z-SEAT.z);
 assert(controller.blocks(at.x,at.z),'closed door blocks walking');
 for(let step=0;step<120;step++)controller.update(1/60,at);
 assert.equal(controller.open[i],1);assert(!controller.blocks(at.x,at.z),'open threshold is traversable');
 for(let step=0;step<300;step++)controller.update(1/60,at);
 assert.equal(controller.open[i],1,'occupant prevents closing');
 for(let step=0;step<300;step++)controller.update(1/60,null);
 assert.equal(controller.open[i],0,'door closes after departure');
 // Both approaches trigger the same door; a slow frame cannot skip the anti-crush presence check.
 for(const side of [-1,1]){
  const p=at.clone();p[d.axis]+=side*1.5;
  for(let step=0;step<15;step++)controller.update(0.25,p);
  assert.equal(controller.open[i],1);
 }
}
console.log(`PASS: all ${DOORS.length} doors open from either side, block while closed, hold for occupants, and close after departure`);
