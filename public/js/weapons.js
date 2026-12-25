import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { guns } from './config.js'

export const labels=[...guns.map(g=>g.name),'Medkit','Gloo Wall']
export const colors=[0xffba39,0xff5841,0xbf86ff,0x55ff99,0x55edff]
const cache=new Map()
const paint=new T.MeshLambertMaterial({vertexColors:true,flatShading:true})
// Bake rigid components into one vertex-colored draw per moving part.
export function part(parent,key,blocks,x=0,y=0,z=0){
  if(!cache.has(key)){
    const pieces=blocks.map(([color,w,h,d,a=0,b=0,c=0,rx=0,rz=0])=>{
      const geo=new T.BoxGeometry(w,h,d)
      const rgb=new T.Color(color)
      const data=new Float32Array(geo.attributes.position.count*3)
      for(let i=0;i<data.length;i+=3)rgb.toArray(data,i)
      geo.setAttribute('color',new T.BufferAttribute(data,3))
      return geo.rotateX(rx).rotateZ(rz).translate(a,b,c)
    })
    cache.set(key,mergeGeometries(pieces))
  }
  const mesh=new T.Mesh(cache.get(key),paint)
  mesh.position.set(x,y,z)
  parent.add(mesh)
  return mesh
}
const dark=0x152031, steel=0x48536a
export function model(parent,type){
  const accent=colors[type]
  if(type===3)return part(parent,'kit',[
    [0x087252,.58,.4,.32],[0xffffff,.09,.29,.34],[0xffffff,.3,.09,.34]])
  if(type===4)return part(parent,'grenade',[
    [dark,.27,.41,.27],[accent,.31,.24,.31],[steel,.17,.12,.17,0,.26]])
  const length=[.44,.36,.7][type]
  const pieces=[
    [dark,.096,.15,.38,0,0,-.14],[steel,.08,.11,.22,0,-.02,.14],
    [dark,.09,.2,.06,0,-.04,.27],[dark,.075,.19,.09,0,-.13,0,.25],
    [accent,.106,.06,.32,0,.03,-.18],[steel,.054,.054,length,0,.03,-.33-length/2],
    [dark,.086,.086,.13,0,.03,-.33-length],
    [accent,.09,.09,.018,0,.03,-.36-length]
  ]
  if(type===1)pieces.push([dark,.06,.06,.42,0,-.032,-.52],[accent,.1,.09,.24,0,-.066,-.37])
  else pieces.push([steel,.07,.19,.125,0,-.137,-.15,-.17])
  if(type===2)pieces.push([dark,.09,.12,.28,0,.126,-.1],[0x45ebff,.074,.08,.29,0,.132,-.1])
  return part(parent,'item'+type,pieces)
}

// One-shot actions are consumed by the next network tick.
export function controls(canvas,active){
  const held=new Set(), actions={}
  let yaw=0,pitch=0,fire=false,aim=false,crouch=false,slot
  const listeners=new AbortController()
  function listen(target,event,fn){target.addEventListener(event,fn,{signal:listeners.signal})}
  function clear(){
    held.clear()
    fire=aim=crouch=false
    slot=undefined
    for(const key in actions)delete actions[key]
  }
  listen(window,'blur',clear)
  listen(document,'pointerlockchange',clear)
  listen(canvas,'contextmenu',e=>e.preventDefault())
  listen(canvas,'mousedown',e=>{
    if(!active())return
    if(document.pointerLockElement!==canvas){canvas.requestPointerLock();return}
    if(e.button===0){fire=true;actions.trigger=true}
    if(e.button===2)aim=true
  })
  listen(window,'mouseup',e=>{
    if(e.button===0)fire=false
    if(e.button===2)aim=false
  })
  listen(window,'mousemove',e=>{
    if(!active()||document.pointerLockElement!==canvas)return
    const rate=aim?.0011:.0024
    yaw+=e.movementX*rate
    pitch=T.MathUtils.clamp(pitch-e.movementY*rate,-1.48,1.48)
  })
  listen(window,'keydown',e=>{
    if(!active()||e.repeat||document.pointerLockElement!==canvas)return
    held.add(e.code)
    if(e.code==='KeyC')crouch=!crouch
    if(e.code==='KeyH')actions.heal=true
    if(e.code==='KeyG')actions.wall=true
    if(e.code==='Space')actions.jump=true
    if(/^Digit[123]$/.test(e.code))slot=Number(e.code.at(-1))-1
  })
  listen(window,'keyup',e=>held.delete(e.code))
  return {
    reset(angle){clear();yaw=angle;pitch=0},
    view(){return {yaw,pitch,aim}},
    read(){
      const packet={yaw,pitch,aim,fire:fire||!!actions.trigger,crouch,slot,...actions,
        sprint:held.has('ShiftLeft')||held.has('ShiftRight'),
        right:held.has('KeyD')-held.has('KeyA'),forward:held.has('KeyW')-held.has('KeyS')}
      for(const key in actions)delete actions[key]
      slot=undefined
      return packet
    },
    dispose(){listeners.abort()}
  }
}

export function tracers(scene){
  const positions=new Float32Array(6*128)
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  const lines=new T.LineSegments(geometry,new T.LineBasicMaterial({color:0xffdf89}))
  lines.frustumCulled=false
  geometry.setDrawRange(0,0)
  scene.add(lines)
  let shots=[]
  return {
    add({origin,ends}){for(const end of ends)shots.push({origin,end,life:.075})},
    update(dt){
      shots=shots.filter(s=>(s.life-=dt)>0).slice(-128)
      let i=0
      for(const {origin,end} of shots)for(const p of [origin,end]){
        positions[i++]=p.x;positions[i++]=p.y;positions[i++]=p.z
      }
      geometry.attributes.position.needsUpdate=true
      geometry.setDrawRange(0,i/3)
    },
    dispose(){scene.remove(lines);geometry.dispose();lines.material.dispose()}
  }
}
