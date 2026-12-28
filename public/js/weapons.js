import {setting} from './network.js'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { guns,optics } from './config.js'

export const labels=[...guns.slice(0,3).map(g=>g.name),'Medkit','Gloo Wall']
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
    const pieces=blocks.map(([color,w,h,d,a=0,b=0,c=0,rx=0,rz=0,tube=false])=>{
      const soft=!key.startsWith('item')&&Math.min(w,h,d)>.09
      const geo=tube?new T.CylinderGeometry(w/2,h/2,d,12).rotateX(Math.PI/2):soft?new T.SphereGeometry(.5,10,7).scale(w*1.16,h*1.16,d*1.16):new T.BoxGeometry(w,h,d)
      if(soft&&!tube){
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
  const mesh=new T.Mesh(cache.get(key),key.startsWith('patrol')||['vest','thigh','shin','upper','lower','helmet'].includes(key)?fabric:paint)
  mesh.position.set(x,y,z)
  parent.add(mesh)
  return mesh
}
const dark=0x152031, steel=0x48536a
export function model(parent,type,held=false){
  const accent=type<3?0x695e46:colors[type]
  if(!held&&type===3)return part(parent,'kit',[
    [0x087252,.58,.4,.32],[0xffffff,.09,.29,.34],[0xffffff,.3,.09,.34]])
  if(!held&&type===4)return part(parent,'grenade',[
    [dark,.27,.41,.27],[accent,.31,.24,.31],[steel,.17,.12,.17,0,.26]])
  const g=guns[type],wood=0x854320,gunmetal=0x32393c,rubber=0x151719
  const ak=type===3,m4=type===4,smg=type===5,lever=type===6,awm=type===7
  const stock=ak||lever?wood:awm?0x586044:m4?0x79674d:dark
  const L=g.length,shot=g.pellets>1
  const tube=(color,d,length,y,z,x=0)=>[color,d,d,length,x,y,z,0,0,true]
  const pieces=[
    [gunmetal,.081,.106,.33,0,.003,-.105],
    [steel,.084,.032,.148,0,.017,-.09],
    [rubber,.056,.156,.073,0,-.103,.011,-.26],
    tube(steel,shot?.048:.033,L-.24,.034,-(L+.24)/2),
    tube(rubber,awm?.078:.052,awm?.14:.062,.034,-L+.02),
    tube(0x070809,.026,.006,.034,-L-(awm?.053:.014)),
    [rubber,.086,.144,.032,0,-.026,.298]
  ]
  if(smg){
    for(const side of [-1,1])pieces.push([steel,.016,.018,.25,side*.036,-.04,.167])
    pieces.push(tube(gunmetal,.095,.38,.015,-.122),[rubber,.014,.068,.02,0,.076,-.46])
  }else{
    pieces.push([stock,.079,.102,.25,0,-.017,.168,.13],
      [stock,.088,.083,lever?.22:.26,0,-.003,-.368],
      [rubber,.056,.024,.24,0,.064,-.116])
    if(ak||lever)for(let j=0;j<4;j++)pieces.push([0xad6234,.082,.004,.185,0,-.05+j*.018,.177,.13])
    if(ak)pieces.push(tube(gunmetal,.036,.32,.081,-.39),[rubber,.032,.094,.02,0,.077,-.68])
    if(m4||type===0){
      for(let j=0;j<10;j++)pieces.push([gunmetal,.096,.103,.012,0,.009,-.27-j*.024])
      pieces.push([rubber,.034,.09,.018,0,.072,-.56],[steel,.046,.085,.018,0,.074,-.53,.57],
        [rubber,.09,.085,.123,0,-.046,.218])
    }
    if(shot)pieces.push(tube(gunmetal,.043,.38,-.022,-.436),[wood,.078,.052,.203,0,-.047,-.403])
    if(lever)pieces.push([steel,.022,.019,.163,0,-.135,-.047],[steel,.02,.105,.02,0,-.09,-.118])
  }
  if(g.scope){
    for(const z of [-.22,-.032])pieces.push([rubber,.063,.09,.045,0,.103,z])
    pieces.push(tube(rubber,.069,.35,.153,-.12),tube(gunmetal,.105,.123,.153,-.327),
      tube(rubber,.086,.087,.153,.065),tube(0x326780,.072,.008,.153,.111),
      [steel,.05,.06,.05,0,.194,-.147],[steel,.105,.022,.025,.058,.032,-.05])
    if(awm)pieces.push([stock,.093,.075,.315,0,-.025,-.417],[stock,.087,.046,.154,0,.041,.197])
  }
  const body=part(parent,'itemBody'+type,pieces)
  const magazine=shot?[[0xba4324,.036,.036,.079,0,0,0,0,0,true],[0xd5a451,.039,.039,.017,0,0,.04,0,0,true]]:
    ak?Array.from({length:6},(_,i)=>[gunmetal,.062,.047,.085,0,-i*.031,-.003*i*i,.12*i]):
    [[rubber,.064,smg?.252:g.scope?.095:.18,smg?.053:.092,0,-.035,0,smg?0:.12],
     [steel,.067,.014,smg?.056:.097,0,smg?-.16:g.scope?-.08:-.124]]
  const mag=part(body,'itemMag'+type,magazine,0,-.086,-.155)
  mag.visible=!shot
  if(held){
    body.userData.silencer=part(body,'itemSilencer',[
      tube(gunmetal,.076,.212,0,0),tube(rubber,.08,.03,0,.087),
      tube(rubber,.08,.012,0,-.104),tube(0x060609,.03,.006,0,-.112)
    ],0,.034,-L-.119)
    body.userData.handle=part(body,'itemForegrip',[
      [rubber,.073,.036,.095],[gunmetal,.052,.145,.058,0,-.073,0,.09],
      [rubber,.061,.022,.067,0,-.145,-.007]
    ],0,-.051,smg?-.255:-.334)
    body.userData.extension=part(body,'itemTubeExtension',[tube(gunmetal,.05,.19,0,0)],0,-.022,-.626)
  }
  body.userData.mag=mag
  body.userData.bolt=part(body,'itemBolt',[[steel,.044,.025,.044]],.05,.043,-.09)
  return body
}

// One-shot actions are consumed by the next network tick.
export function controls(canvas,active,sight,cycle,mods,scopeAllowed,assist,stock){
  function sensitivity(device){
    const optic=optics[sight()]
    return (setting(device+(aim?optic.key:'Look'))??100)/100/(aim?optic.power:1)
  }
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
  let utility='',scopeTimer=0
  function select(kind=''){
    utility=kind===utility?'':kind
    if(utility&&!stock(utility))utility=''
    if(utility){aim=false;fire=false;toggle('scope',false)}
    for(const k of ['wall','grenade'])toggle(k,k===utility)
  }
  function scope(on){
    aim=on&&scopeAllowed()&&!utility
    toggle('scope',aim)
    if(aim){
      sprint=false;toggle('sprint',false)
      const target=assist(yaw,pitch,true)
      if(target){yaw=target.yaw;pitch=target.pitch}
    }
  }
  function trigger(){
    sprint=false;toggle('sprint',false)
    if(utility){
      actions[utility==='wall'?'wall':'frag']=true
      select()
    }else{
      fire=true;actions.trigger=true
    }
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
    clearTimeout(scopeTimer);scopeTimer=0;utility=""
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
      const rate=(aim?.85:2.6)*sensitivity('touch')/Math.max(360,Math.min(innerHeight,innerWidth))
      yaw+=(e.clientX-p.x)*rate
      pitch=T.MathUtils.clamp(pitch-(e.clientY-p.y)*rate,-1.48,1.48)
    }
    p.x=e.clientX;p.y=e.clientY
  }
  function release(e){
    const p=pointers.get(e.pointerId)
    if(!p)return
    pointers.delete(e.pointerId)
    if(p.action==='scope'){
      if(scopeTimer&&e.type==='pointerup')scope(!aim)
      clearTimeout(scopeTimer);scopeTimer=0
      return
    }
    if(p.action==='move')center()
    if(p.action==='fire')fire=false
    if(Number.isInteger(Number(p.action)))return
    if(!['look','aim','sprint','crouch','prone'].includes(p.action))toggle(p.action,false)
  }
  function press(e){
    if(!active()||e.pointerType==='mouse'&&e.target===canvas)return
    const el=e.target.closest('[data-action]')||canvas
    const action=el.dataset.action||'look'
    if(el===canvas&&e.target!==canvas)return
    e.preventDefault()
    if(action==='move'){sprint=false;toggle('sprint',false)}
    if(action==='wall'||action==='grenade')return select(action)
    if(action==='mods')return mods()
    document.body.classList.add('mobile')
    if([...pointers.values()].some(p=>p.action===action))return
    el.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId,{action,x:e.clientX,y:e.clientY})
    if(action==='scope'){
      if(scopeAllowed())scopeTimer=setTimeout(()=>{scopeTimer=0;cycle()},410)
      return
    }
    if(action==='sprint'){
      const next=!sprint
      stance(null)
      scope(false)
      sprint=next;toggle(action,sprint)
    }else if(action==='crouch'||action==='prone')stance(action)
    else if(action!=='look'){
      if(action==='heal'||action==='fire'){sprint=false;toggle('sprint',false)}
      if(!Number.isInteger(Number(action)))toggle(action,true)
      if(action==='fire')trigger()
      else if(['heal','jump','reload'].includes(action))actions[action]=true
      else if(action!=='move'){select();scope(false);slot=Number(action)}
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
    if(e.button===0)trigger()
    if(e.button===2)scope(true)
  })
  listen(window,'mouseup',e=>{
    if(e.button===0)fire=false
    if(e.button===2)scope(false)
  })
  listen(window,'mousemove',e=>{
    if(!active()||document.pointerLockElement!==canvas)return
    const rate=(aim?.0011:.0024)*sensitivity('mouse')
    yaw+=e.movementX*rate
    pitch=T.MathUtils.clamp(pitch-e.movementY*rate,-1.48,1.48)
  })
  listen(window,'keydown',e=>{
    if(!active()||e.repeat||document.pointerLockElement!==canvas)return
    held.add(e.code)
    if(e.code==='KeyC')stance('crouch')
    if(e.code==='KeyZ')stance('prone')
    if(e.code==='KeyR')actions.reload=true
    if(e.code==='KeyH')actions.heal=true
    if(e.code==='KeyG')select('wall')
    if(e.code==='KeyF')select('grenade')
    if(e.code==='Space')actions.jump=true
    if(/^Digit[1-8]$/.test(e.code)){select();scope(false);slot=Number(e.code.at(-1))-1}
  })
  listen(window,'keyup',e=>held.delete(e.code))
  return {
    clear,reset(angle){clear();yaw=angle;pitch=0},
    track(){
      if(!aim||!scopeAllowed()||utility)return
      const target=assist(yaw,pitch)
      if(!target)return
      const delta=target.yaw-yaw
      yaw+=Math.atan2(Math.sin(delta),Math.cos(delta))*.36
      pitch+=(target.pitch-pitch)*.36
    },
    view(){if(aim&&!scopeAllowed())scope(false);return {yaw,pitch,aim,utility}},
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
