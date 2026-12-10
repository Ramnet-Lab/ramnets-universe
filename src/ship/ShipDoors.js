// Door locations are hull-local metres. Both leaf animation and collision use this definition.
export const DOORS = [
 { name: 'BRIDGE', x: 0, z: 5.8, axis: 'z', width: 2.2 },
 { name: 'CREW', x: -1.5, z: 10.1, axis: 'x', width: 1.8 },
 { name: 'SYSTEMS', x: 1.5, z: 10.1, axis: 'x', width: 1.8 },
 { name: 'ENGINEERING', x: 0, z: 17.6, axis: 'z', width: 2.2 },
 { name: 'AFT COMMON', x: 0, z: 21.1, axis: 'z', width: 2.2 },
];

export class ShipDoors {
 constructor(seat) { this.seat=seat; this.open=DOORS.map(()=>0); this.hold=DOORS.map(()=>0); }
 local(door,feet) {
  const x=feet.x+this.seat.x-door.x,z=feet.z+this.seat.z-door.z;
  return door.axis==='z'?[x,z]:[z,x];
 }
 near(door,p) {
  if(!p)return false;
  const [across,depth]=this.local(door,p);
  return Math.abs(across)<door.width/2+0.7 && Math.abs(depth)<2.4;
 }
 // feet: the walker's feet, other: a second presence ( Mars on the move ), either may be null
 update(dt,feet,other=null) {
  dt=Math.min(Math.max(dt,0),0.1);
  DOORS.forEach((door,i)=>{
   // The presence zone covers the threshold and both approaches; doors never close on a person.
   const present=this.near(door,feet)||this.near(door,other);
   if(present)this.hold[i]=1.2;else this.hold[i]=Math.max(0,this.hold[i]-dt);
   const target=this.hold[i]>0?1:0, speed=target?1.8:0.65;
   this.open[i]+=Math.sign(target-this.open[i])*Math.min(Math.abs(target-this.open[i]),dt*speed);
  });
 }
 blocks(x,z,radius=0.23) {
  return DOORS.some((door,i)=>{
   const [across,depth]=this.local(door,{x,z});
   if(Math.abs(depth)>0.09+radius || Math.abs(across)>door.width/2+radius)return false;
   return Math.abs(across)+radius > this.open[i]*(door.width/2+0.06);
  });
 }
}
