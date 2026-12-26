import {setting} from './network.js'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { guns } from './config.js'

export const labels=[...guns.map(g=>g.name),'Medkit','Gloo Wall']
export const colors=[0xffba39,0xff5841,0xbf86ff,0x55ff99,0x55edff]
const cache=new Map()
// Decode the embedded material atlas once and reuse each tile across matches.
export function imageSource(name){
  return getComputedStyle(document.documentElement).getPropertyValue('--'+name).trim().slice(4,-1).replaceAll('"','')
}
const atlas=new Image()
export const surfaces=Array.from({length:4},(_,i)=>{
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#bbb';ctx.fillRect(0,0,512,512)
  const surface=new T.CanvasTexture(canvas)
  surface.wrapS=surface.wrapT=T.MirroredRepeatWrapping
  surface.anisotropy=4
  atlas.addEventListener('load',()=>{
    const w=atlas.width/2,h=atlas.height/2
    ctx.drawImage(atlas,i%2*w+5,Math.floor(i/2)*h+5,w-10,h-10,0,0,512,512)
    surface.needsUpdate=true
  })
  return surface
})
atlas.src=imageSource('materials')
const fabric=new T.MeshLambertMaterial({vertexColors:true,map:surfaces[3],color:new T.Color(1.9,1.9,1.9)})
const paint=new T.MeshLambertMaterial({vertexColors:true,flatShading:false})
// Bake rigid components into one vertex-colored draw per moving part.
export function part(parent,key,blocks,x=0,y=0,z=0){
  if(!cache.has(key)){
    const pieces=blocks.map(([color,w,h,d,a=0,b=0,c=0,rx=0,rz=0])=>{
      const soft=!key.startsWith('item')&&Math.min(w,h,d)>.09
      const geo=soft?new T.SphereGeometry(.5,10,7).scale(w*1.16,h*1.16,d*1.16):new T.BoxGeometry(w,h,d)
      if(soft){
        const pos=geo.attributes.position
        const round=v=>Math.sign(v)*Math.abs(v)**.78
        for(let i=0;i<pos.count;i++)pos.setXYZ(i,w*.54*round(pos.getX(i)*2/w),h*.54*round(pos.getY(i)*2/h),d*.54*round(pos.getZ(i)*2/d))
      }
      const rgb=new T.Color(color)
      const data=new Float32Array(geo.attributes.position.count*3)
      for(let i=0;i<data.length;i+=3)rgb.toArray(data,i)
      geo.setAttribute('color',new T.BufferAttribute(data,3))
      return geo.rotateX(rx).rotateZ(rz).translate(a,b,c)
    })
    cache.set(key,mergeGeometries(pieces))
  }
  const mesh=new T.Mesh(cache.get(key),['vest','thigh','shin','upper','lower','helmet'].includes(key)?fabric:paint)
  mesh.position.set(x,y,z)
  parent.add(mesh)
  return mesh
}
const dark=0x152031, steel=0x48536a
export function model(parent,type){
  const accent=type<3?0x695e46:colors[type]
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
  let yaw=0,pitch=0,fire=false,aim=false,crouch=false,prone=false,sprint=false,slot
  const listeners=new AbortController()
  function listen(target,event,fn){target.addEventListener(event,fn,{signal:listeners.signal})}
  const stick=document.getElementById('stick'), pointers=new Map()
  const pad=document.getElementById('touch')
  let dx=0,dz=0
  function toggle(name,value){
    pad.querySelector('[data-action="'+name+'"]').classList.toggle('on',value)
  }
  function stance(kind){
    sprint=false;toggle('sprint',false)
    prone=kind==='prone'&&!prone
    crouch=kind==='crouch'&&!crouch
    toggle('prone',prone);toggle('crouch',crouch)
  }
  function center(){
    dx=dz=0
    stick.firstElementChild.style.transform=''
  }
  function clear(){
    center()
    pointers.clear()
    for(const el of pad.querySelectorAll('.on'))el.classList.remove('on')
    held.clear()
    fire=aim=crouch=prone=sprint=false
    slot=undefined
    for(const key in actions)delete actions[key]
  }
  function drag(e){
    const p=pointers.get(e.pointerId)
    if(!p)return
    if(p.action==='move'){
      const r=stick.getBoundingClientRect(), radius=r.width*.35
      const x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2
      const length=Math.max(radius,Math.hypot(x,y))
      dx=x/length;dz=-y/length
      stick.firstElementChild.style.transform='translate('+dx*radius+'px,'+(-dz*radius)+'px)'
    }else if(p.action==='look'||p.action==='fire'){
      const rate=(aim?.85:2.6)*(setting(aim?'touchAim':'touchLook')??100)/100/Math.max(360,Math.min(innerHeight,innerWidth))
      yaw+=(e.clientX-p.x)*rate
      pitch=T.MathUtils.clamp(pitch-(e.clientY-p.y)*rate,-1.48,1.48)
    }
    p.x=e.clientX;p.y=e.clientY
  }
  function release(e){
    const p=pointers.get(e.pointerId)
    if(!p)return
    pointers.delete(e.pointerId)
    if(p.action==='move')center()
    if(p.action==='fire')fire=false
    if(!['look','aim','sprint','crouch','prone'].includes(p.action))toggle(p.action,false)
  }
  function press(e){
    if(!active()||e.pointerType==='mouse'&&e.target===canvas)return
    const el=e.target.closest('[data-action]')||canvas
    const action=el.dataset.action||'look'
    if(el===canvas&&e.target!==canvas)return
    e.preventDefault()
    document.body.classList.add('mobile')
    if([...pointers.values()].some(p=>p.action===action))return
    el.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId,{action,x:e.clientX,y:e.clientY})
    if(action==='sprint'){
      const next=!sprint
      stance(null)
      aim=false;toggle('aim',false)
      sprint=next;toggle(action,sprint)
    }else if(action==='aim'){
      sprint=false;toggle('sprint',false)
      aim=!aim;toggle(action,aim)
    }
    else if(action==='crouch'||action==='prone')stance(action)
    else if(action!=='look'){
      if(action==='heal'||action==='fire'){sprint=false;toggle('sprint',false)}
      toggle(action,true)
      if(action==='fire'){fire=true;actions.trigger=true}
      else if(['wall','heal','jump'].includes(action))actions[action]=true
      else if(action!=='move')slot=Number(action)
    }
    drag(e)
  }
  for(const target of [pad,canvas]){
    listen(target,'pointerdown',press)
    listen(target,'pointermove',drag)
    for(const event of ['pointerup','pointercancel','lostpointercapture'])listen(target,event,release)
  }
  listen(document,'visibilitychange',clear)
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
    const rate=(aim?.0011:.0024)*(setting(aim?'mouseAim':'mouseLook')??100)/100
    yaw+=e.movementX*rate
    pitch=T.MathUtils.clamp(pitch-e.movementY*rate,-1.48,1.48)
  })
  listen(window,'keydown',e=>{
    if(!active()||e.repeat||document.pointerLockElement!==canvas)return
    held.add(e.code)
    if(e.code==='KeyC')stance('crouch')
    if(e.code==='KeyZ')stance('prone')
    if(e.code==='KeyH')actions.heal=true
    if(e.code==='KeyG')actions.wall=true
    if(e.code==='Space')actions.jump=true
    if(/^Digit[123]$/.test(e.code))slot=Number(e.code.at(-1))-1
  })
  listen(window,'keyup',e=>held.delete(e.code))
  return {
    clear,reset(angle){clear();yaw=angle;pitch=0},
    view(){return {yaw,pitch,aim}},
    read(){
      const packet={yaw,pitch,aim,fire:fire||!!actions.trigger,crouch,prone,slot,...actions,
        sprint:sprint||held.has('ShiftLeft')||held.has('ShiftRight'),
        right:dx+held.has('KeyD')-held.has('KeyA'),forward:(sprint&&Math.hypot(dx,dz)<.1?1:dz)+held.has('KeyW')-held.has('KeyS')}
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
