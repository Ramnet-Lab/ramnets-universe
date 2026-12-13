import assert from 'node:assert/strict';
import { Vector3 } from '../src/engine/index.js';
import { Cockpit } from '../src/cockpit/Cockpit.js';
import { CABIN_WALK, SEAT, roofAt } from '../src/ship/ShipGeometry.js';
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
// Every room through its real door: the lounge through its door across from the quarters door, forward up its inboard lane past
// the low table and back, then straight across to the crew quarters; the systems room; the head and the galley vestibule across
// the corridor, and through the vestibule's archway into the mess; then engineering, round its centre ( the reactor's place ) and
// out to both wings.
const LOUNGE=[[0,13.0],[-2.0,13.0],[-2.0,6.9],[-2.0,12.6]];
const QUARTERS_VIA=[[-3.9,13.0],[-5.4,13.0]];
const MESS_VIA=[[0,15.7],[3.0,15.7],[3.5,13.2],[4.6,13.2],[5.4,13.1]];
const tour=[...ROUND_TABLE,[0,2],[0,7.5],[0,10.1],
 ...LOUNGE,...QUARTERS_VIA,[-7.5,10.0],[-8.7,8.7],[-6.0,12.4],...QUARTERS_VIA.slice().reverse(),[-2.0,13.0],[0,13.0],[0,10.1],
 [2.6,10.1],[0,10.1],
 [0,15.7],[-3.0,15.7],[-2.9,16.9],[0,15.7],
 ...MESS_VIA,[7.5,10.0],[9.5,8.0],[6.0,12.4],...MESS_VIA.slice().reverse(),
 [0,17.0],[0,18.4],[-3.5,18.4],[-5.4,18.4],[-6.8,20.5],[-4.5,22.0],[0,22.8],[4.5,22.0],[6.8,20.5],[5.4,18.4],[3.5,18.4],[0,18.4],[0,17.0],
 [0,7.5],[0,2],...ROUND_TABLE.slice().reverse(),[-1.3,-3.2]];
for(const p of tour)move(...p);
// Head room everywhere a walker can stand: the roof ( the dome, the slanted rim with its glass or solid panels, or the rooms'
// flat ceilings ) stays 0.1 m above a standing eye ( hull y 0.71, the seat's ), sampled
// round the eye at the near plane's 0.12 m.
{
 const free=Object.create(Cockpit.prototype); free._walk=CABIN_WALK;
 let low=[9];
 for(let i=-125;i<=125;i++)for(let j=-90;j<=235;j++){
  const x=i/10,z=j/10;
  if(!free._floorAt(x-SEAT.x,z-SEAT.z))continue;
  const y=Math.min(...[0,1,2,3,4,5].map(k=>roofAt(x+0.12*Math.cos(k*1.047),z+0.12*Math.sin(k*1.047))));
  if(y<low[0])low=[y,x,z];
 }
 assert(low[0]>SEAT.y+0.1,`a standing eye clears the roof everywhere on foot ( lowest ${low[0].toFixed(2)} m at ${low[1]}, ${low[2]} )`);
 console.log(`Head room: the roof stays ${(low[0]-SEAT.y).toFixed(2)} m or more above a standing eye wherever a walker stands`);
}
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
