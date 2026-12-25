export const HZ=30, SPEED=5, SPRINT=8, CROUCH=2.7, LIMIT=99, ZONE_SECONDS=45
export const guns=[
  {name:'AR',damage:21,interval:110,range:145,pellets:1,spread:.009},
  {name:'Shotgun',damage:14,interval:740,range:25,pellets:8,spread:.085},
  {name:'Sniper',damage:78,interval:1350,range:210,pellets:1,spread:0}
]
export const zoneAt = t => Math.max(0,100-20*Math.floor(t/ZONE_SECONDS)-2*Math.max(0,t%ZONE_SECONDS-35))
export const box=(x,z,w,d,h,kind,y=0)=>({x,z,w,d,h,kind,y})
export const terrain=[], drops=[]
const add=(...args)=>terrain.push(box(...args))
const loot=(x,z,type)=>drops.push({x,z,type,id:drops.length})
for(let i=0;i<12;i++){
  const a=i*Math.PI/6
  const x=Math.round(48*Math.sin(a)), z=Math.round(48*Math.cos(a))
  add(x,z-4,10,.35,4,'house')
  for(const side of [-1,1]){
    add(x+side*4.83,z,.35,8,4,'house')
    add(x+side*3.25,z+4,3.5,.35,4,'house')
  }
  add(x,z,10.6,8.6,.4,'roof',4)
  loot(x,z,i%3)
  loot(x+2,z,3)
  loot(x-2,z,4)
  add(x+8,z+6,2,2,1.6,'crate')
  add(x-9,z-7,3,3,2.4,'rock')
  if(i%3===0){
    add(x+11,z-8,4,4,.45,'tower',5)
    for(const u of [-1,1])for(const v of [-1,1])
      add(x+11+u*1.65,z-8+v*1.65,.32,.32,5,'post')
  }
  loot(24*Math.sin(a),24*Math.cos(a),i%5)
  add(18*Math.sin(a),18*Math.cos(a),2,2,1.5,'crate')
}
for(let i=0;i<90;i++){
  const r=68+i%5*3, a=i*2.4
  add(Math.sin(a)*r,Math.cos(a)*r,.85,.85,5,'tree')
}
export function panels(x,z,yaw){
  return Array.from({length:9},(_,i)=>{
    const angle=yaw+(i-4)*.22
    return box(x+Math.sin(angle)*3,z-Math.cos(angle)*3,.78,.78,2.65,'ice')
  })
}
export function blocked(x,z,y,boxes){
  return boxes.some(b=>y<b.y+b.h && y+1.8>b.y &&
    Math.abs(x-b.x)<b.w/2+.36 && Math.abs(z-b.z)<b.d/2+.36)
}
export function ray(origin,dir,b){
  let near=0,far=Infinity
  for(const [axis,size,center] of [['x',b.w,b.x],['y',b.h,b.y+b.h/2],['z',b.d,b.z]]){
    const delta=center-origin[axis], v=dir[axis]
    if(Math.abs(v)<1e-8){
      if(Math.abs(delta)>size/2)return Infinity
      continue
    }
    const a=(delta-size/2)/v, c=(delta+size/2)/v
    near=Math.max(near,Math.min(a,c))
    far=Math.min(far,Math.max(a,c))
    if(near>far)return Infinity
  }
  return near
}
