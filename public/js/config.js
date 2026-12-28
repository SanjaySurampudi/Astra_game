export const HZ=30, SPEED=5, SPRINT=8, CROUCH=2.7, LIMIT=99, ZONE_SECONDS=25
export const attachments=[
  {name:'Silencer',price:100,detail:'Quieter shots • no muzzle flash'},
  {name:'Foregrip',price:100,detail:'30% less spread and recoil'},
  {name:'Extended magazine',price:150,detail:'50% more capacity • reload to fill'}
]
export const capacity=(p,i=p.slot)=>Math.ceil(guns[i].mag*(p.mods[i]&4?1.5:1))
export const optics=[
  {name:'Iron sights',key:'Aim',power:1,price:0},
  {name:'Red dot',key:'Dot',power:1,price:75},
  {name:'2×',key:'2x',power:2,price:125},
  {name:'4×',key:'4x',power:4,price:200},
  {name:'8×',key:'8x',power:8,price:300}
]
export const prices=[0,500,800,650,700,450,750,1100], rounds=[120,24,15,120,120,128,20,15]
export const guns=[
  {name:'AR',stock:1,mag:30,reload:2,length:.78,kick:1,damage:21,interval:110,range:145,pellets:1,spread:.009},
  {name:'Shotgun',mag:6,reload:2.6,length:.72,kick:1.6,damage:14,interval:740,range:25,pellets:8,spread:.085},
  {name:'Sniper',stock:3,mag:5,reload:2.8,length:1.03,kick:1.45,scope:true,damage:78,interval:1350,range:210,pellets:1,spread:0},
  {name:'AK47',stock:1,mag:30,reload:2.35,length:.77,kick:1.32,damage:29,interval:135,range:155,pellets:1,spread:.014},
  {name:'M4A1',stock:1,mag:30,reload:1.85,length:.74,kick:.78,damage:22,interval:95,range:165,pellets:1,spread:.006},
  {name:'MP40',mag:32,reload:1.65,length:.53,kick:.62,damage:17,interval:62,range:68,pellets:1,spread:.022},
  {name:'M1887',mag:2,reload:1.95,length:.69,kick:1.9,damage:16,interval:390,range:28,pellets:9,spread:.081},
  {name:'AWM',stock:4,mag:5,reload:3.05,length:1.13,kick:1.95,scope:true,damage:93,interval:1550,range:220,pellets:1,spread:0}
]
export const zoneAt = t => Math.max(0,100-20*Math.floor(t/ZONE_SECONDS)-2*Math.max(0,t%ZONE_SECONDS-(ZONE_SECONDS-10)))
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
  // Outdoor supply line between spawn and the outer tree belt.
  for(let j=-1;j<=1;j++){
    const angle=a+j*.056
    loot(84*Math.sin(angle),84*Math.cos(angle),j===0?1+i%2:j<0?3:4)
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
  // Slab intersection on the camera and shot hot paths. No per-box arrays.
  let near=0,far=Infinity
  for(let i=0;i<3;i++){
    const delta=i===0?b.x-origin.x:i===1?b.y+b.h*.5-origin.y:b.z-origin.z
    const v=i===0?dir.x:i===1?dir.y:dir.z
    const half=.5*(i===0?b.w:i===1?b.h:b.d)
    if(Math.abs(v)<1e-8){
      if(Math.abs(delta)>half)return Infinity
      continue
    }
    const a=(delta-half)/v,c=(delta+half)/v
    near=Math.max(near,Math.min(a,c))
    far=Math.min(far,Math.max(a,c))
    if(near>far)return Infinity
  }
  return near
}

// Shared by the shoulder camera and server hitscan. The body rotates into
// the crawl while the helmet stays lifted above the ground.
export function eyePoint(p){
  const t=p.flat||0,a=t*1.41,d=.68*Math.sin(a)
  return {x:p.x+d*Math.sin(p.yaw),z:p.z-d*Math.cos(p.yaw),
    y:p.y+(1-t)*(p.crouch?1.09:1.62)+t*.49}
}
export function hitDistances(p,origin,dir){
  const eye=eyePoint(p),t=p.flat||0
  const skull=ray(origin,dir,box(eye.x,eye.z,.43,.45,.43,'head',eye.y-.21))
  if(!t)return [ray(origin,dir,box(p.x,p.z,.7,.58,p.crouch?.88:1.41,'body',p.y)),skull]
  const s=Math.sin(p.yaw),c=Math.cos(p.yaw)
  const x=origin.x-p.x,z=origin.z-p.z
  const local={x:x*c+z*s,z:z*c-x*s,y:origin.y}
  const aim={x:dir.x*c+dir.z*s,z:dir.z*c-dir.x*s,y:dir.y}
  const body=ray(local,aim,box(0,.13*t,.67,.58+.84*t,1.41-.95*t,'body',p.y))
  return [body,skull]
}

export function clearLine(from,to,walls){
  const dir={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z}
  for(const b of terrain)if(ray(from,dir,b)<1)return false
  for(const w of walls)for(const b of w.parts)if(ray(from,dir,b)<1)return false
  return true
}

const axis=n=>Number.isFinite(n)?Math.max(-1,Math.min(n,1)):0
export function crawlSpace(walls,x,z){
  const overlap=b=>b.y<1&&Math.hypot(Math.max(0,Math.abs(x-b.x)-b.w/2),Math.max(0,Math.abs(z-b.z)-b.d/2))<.95
  return !terrain.some(overlap)&&!walls.some(w=>w.parts.some(overlap))
}
export function moveHorizontal(p,u,walls){
  const x=axis(u.right), z=axis(u.forward), length=Math.hypot(x,z)
  const speed=(p.flat?1.35:p.crouch||p.aim?CROUCH:p.sprint?SPRINT:SPEED)/Math.max(1,length)
  const s=Math.sin(p.yaw), c=Math.cos(p.yaw)
  const free=(a,b)=>Math.hypot(a,b)<LIMIT&&!blocked(a,b,p.y,terrain)&&!walls.some(w=>blocked(a,b,p.y,w.parts))
  const reversing=(x*c+z*s)*p.vx+(x*s-z*c)*p.vz<0
  const response=p.y?3.4:!length?17:reversing?11:p.sprint?7.2:10.5
  const gain=1-Math.exp(-response/HZ)
  p.vx+=((x*c+z*s)*speed-p.vx)*gain
  p.vz+=((x*s-z*c)*speed-p.vz)*gain
  const nx=p.x+p.vx/HZ,nz=p.z+p.vz/HZ
  if(free(nx,p.z)&&(!p.flat||crawlSpace(walls,nx,p.z)))p.x=nx
  else p.vx=0
  if(free(p.x,nz)&&(!p.flat||crawlSpace(walls,p.x,nz)))p.z=nz
  else p.vz=0
  p.moving=Math.hypot(p.vx,p.vz)>.1
}
