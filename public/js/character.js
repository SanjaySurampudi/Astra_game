import * as T from 'three'
import { model,part } from './weapons.js'
import { guns,optics,terrain,ray,eyePoint,hitDistances } from './config.js'

const cloth=0x777965, armor=0x948b76, black=0x202321, trim=0xc47134, glass=0x293d41
const flashGeometry=new T.OctahedronGeometry(1)
const flashPaint=new T.MeshBasicMaterial({color:0xffd077,transparent:true,opacity:.92,depthWrite:false})
const down=new T.Vector3(0,-1,0)
function joint(parent,x=0,y=0,z=0){
  const node=new T.Group()
  node.position.set(x,y,z)
  parent.add(node)
  return node
}
function segment(mesh,a,b,dir){
  mesh.position.copy(a)
  dir.subVectors(b,a)
  mesh.scale.y=dir.length()/.34
  mesh.quaternion.setFromUnitVectors(down,dir.normalize())
}
export function soldier(scene){
  const root=joint(scene), hips=joint(root), chest=joint(hips)
  part(chest,'vest',[
    [cloth,.46,.55,.29,0,.27],[armor,.52,.32,.36,0,.36],
    [black,.47,.1,.34,0,.07],[trim,.11,.09,.36,0,.07],
    [black,.36,.43,.18,0,.32,.23],[armor,.33,.32,.11,0,.31,.31],
    [trim,.045,.105,.025,.09,.36,.377],[black,.02,.31,.02,-.165,.57,.25],
    ...[.18,.23,.28,.33].map(h=>[cloth,.3,.028,.02,0,h,.376]),
    ...[-1,1].flatMap(s=>[[black,.045,.37,.03,s*.106,.3,.383],[armor,.11,.21,.12,s*.22,.2,.2]]),
    ...[-1,1].flatMap(s=>[[black,.07,.38,.4,s*.16,.35],[armor,.13,.14,.1,s*.11,.2,-.2]])
  ])
  const head=part(chest,'helmet',[
    [black,.295,.31,.315,0,.16],[armor,.35,.245,.376,0,.29],
    [cloth,.31,.108,.32,0,.365],[black,.338,.116,.36,0,.2,-.026],
    [glass,.32,.069,.025,0,.21,-.242],[black,.093,.11,.055,0,.33,-.212],[cloth,.22,.065,.04,0,.29,.212],
    ...[-1,1].map(s=>[armor,.062,.16,.14,s*.173,.17])
  ],0,.55)
  part(head,'rails',[
    [black,.135,.055,.025,0,.29,.204],[armor,.087,.036,.028,0,.29,.22],
    ...[-1,1].flatMap(s=>[[black,.03,.04,.23,s*.182,.27],[cloth,.04,.08,.115,s*.198,.17],[black,.025,.06,.035,s*.103,.37,.135]])
  ])
  const limbs=[-1,1].map(side=>{
    const thigh=part(hips,'thigh',[[cloth,.206,.407,.21,0,-.2],[black,.22,.065,.22,0,-.24]],side*.128)
    const shin=part(thigh,'shin',[[cloth,.177,.38,.176,0,-.18],[armor,.19,.15,.11,0,-.045,-.09],
      [black,.204,.15,.31,0,-.378,-.055],[trim,.185,.026,.19,0,-.27]],0,-.4)
    const upper=part(chest,'upper',[[cloth,.16,.34,.17,0,-.17],[armor,.2,.16,.21,0,-.05],[trim,.19,.042,.19,0,-.145]])
    const lower=part(chest,'lower',[[armor,.144,.31,.145,0,-.15],[black,.155,.15,.157,0,-.317]])
    return {side,thigh,shin,upper,lower,shoulder:new T.Vector3(.31*side,.46,0)}
  })
  const kit=part(chest,'trauma-pouch',[
    [0x35453b,.19,.155,.12],[0x952e23,.16,.132,.125],
    [0xf6f4e6,.034,.104,.13],[0xf6f4e6,.106,.034,.13]
  ])
  const wrap=part(limbs[0].lower,'gauze',[
    [0xece6d2,.156,.105,.156,0,-.2],[0xc2bca8,.16,.017,.16,0,-.19]
  ])
  const anchor=new T.Vector3()
  let rush=0,treat=0,swap=0,slot
  const shade=new T.Mesh(new T.CircleGeometry(.48,20),new T.MeshBasicMaterial({color:0x101510,transparent:true,opacity:.36,depthWrite:false}))
  shade.rotation.x=-Math.PI/2
  shade.scale.y=.69
  root.add(shade)
  const grip=joint(chest), weapons=guns.map((_,i)=>model(grip,i,true))
  const flash=new T.Mesh(flashGeometry,flashPaint)
  grip.add(flash)
  let flashTime=0
  const hand=new T.Vector3(),elbow=new T.Vector3(),dir=new T.Vector3()
  let stride=0,clock=0,run=0,duck=0,ads=0,air=0,death=0,kick=0,lean=0,land=0,lastY=0
  const damp=T.MathUtils.damp
  function update(p,dt,time){
    const alive=p.hp>0
    root.position.set(p.x,p.y,p.z)
    shade.position.y=.022-p.y
    root.rotation.y=-p.yaw
    clock+=dt
    run=damp(run,alive&&p.moving?1:0,15,dt)
    rush=damp(rush,p.sprint&&p.moving&&!p.reload&&alive?1:0,8,dt)
    treat=damp(treat,p.healing&&alive?1:0,12,dt)
    const progress=1-(p.healing||0)
    const wind=progress*Math.PI*10
    const toss=Math.sin(Math.PI*Math.min(1,(time-(p.lastThrow??-1))/.45))
    const reach=Math.sin(Math.PI*Math.min(1,(time-(p.lastPickup??-1))/.46))
    const hit=Math.max(0,1-(time-(p.lastHit??-1))/.24)
    if(slot!==p.slot)swap=1
    slot=p.slot
    swap=damp(swap,0,9,dt)
    duck=damp(duck,p.crouch?1:0,16,dt)
    air=damp(air,p.y>.01?1:0,22,dt)
    ads=damp(ads,p.aim&&!p.reload?1:0,16,dt)
    death=alive?0:Math.min(1,death+dt*1.7)
    const gun=guns[p.slot]
    const cycle=alive&&p.reload?1-p.reload:0
    const load=Math.min(1,cycle*5,(1-cycle)*6)
    const pull=Math.sin(Math.PI*T.MathUtils.clamp((cycle-.16)/.56,0,1))
    const rack=Math.sin(Math.PI*T.MathUtils.clamp((cycle-.72)/.24,0,1))
    const shell=gun.pellets>1
    const insert=shell?Math.abs(Math.sin(cycle*Math.PI*(slot===6?2:3)))*load:pull
    const {mag,bolt,handle,silencer,extension}=weapons[p.slot].userData
    const fitted=p.mods[p.slot]
    silencer.visible=!!(fitted&1)
    handle.visible=!!(fitted&2)
    extension.visible=shell&&!!(fitted&4)
    mag.scale.y=!shell&&(fitted&4)?1.4:1
    mag.visible=!shell||load>.3
    mag.position.set(-.1*insert,-.086-.21*insert,-.155+.1*insert)
    mag.rotation.x=-.48*insert
    bolt.position.z=-.09+.084*Math.max(rack,kick*.5)
    flash.visible=flashTime>0
    flashTime-=dt
    flash.position.set(0,.034,-gun.length-.124)
    flash.scale.set(.071*gun.kick,.061*gun.kick,.155*gun.kick)
    flash.rotation.z+=.83
    kick=damp(kick,0,15,dt)
    const low=p.flat||0, upright=1-low
    const speed=Math.hypot(p.vx||0,p.vz||0)
    const strafe=((p.vx||0)*Math.cos(p.yaw)+(p.vz||0)*Math.sin(p.yaw))/Math.max(1,speed)
    const forward=((p.vx||0)*Math.sin(p.yaw)-(p.vz||0)*Math.cos(p.yaw))/Math.max(1,speed)
    lean=damp(lean,strafe,10,dt)
    if(lastY>0&&!p.y)land=1
    lastY=p.y
    land=damp(land,0,10,dt)
    // Match the stride rate to ground speed and compress on foot contact.
    stride+=dt*(low?4.8:5.8+speed*.98)*run
    const phase=Math.cos(stride)*run*(1-air)
    const drive=rush*(1-air)*(1-ads)*upright
    const contact=drive*Math.abs(phase)
    const swing=Math.sin(stride)*run*(1-air)
    const fall=T.MathUtils.smoothstep(death,0,1)
    const breath=.009*Math.sin(clock*2.5)
    hips.position.y=T.MathUtils.lerp(.84-.48*duck-.105*land+(.03+.035*rush)*Math.abs(swing)-.05*reach-.048*contact,.216,low)+breath-fall*(.6-.48*duck)*upright
    hips.position.x=.026*swing+.025*phase*drive
    hips.rotation.set(-low*1.41,(.09+.085*rush)*swing,fall*1.54-.055*lean-.03*swing)
    shade.scale.y=.69+low*1.3
    chest.rotation.set(-(.15*run+.17*rush+.21*treat+.3*reach)*upright+.13*hit-.12*duck+.05*low-.14*land,-(.16+.15*rush)*swing*(1-ads)+.23*toss+.12*treat,-.045*lean+.12*hit+.05*rush*swing)
    head.rotation.y=-.55*chest.rotation.y-.2*treat
    head.rotation.x=-.53*treat-.24*reach+p.pitch*.56+low*1.26-chest.rotation.x*.55
    grip.position.set(.19-.065*ads,.35+.13*ads-.09*run+.03*swing+low*.19,-.32+.08*kick+.07*swing+low*.52)
    grip.rotation.set(p.pitch-chest.rotation.x+low*1.41+.14*kick-.17*run*upright*(1-ads),.27*run*(1-ads)*upright,-.08)
    grip.position.y-=.09*rush+.18*swap+.1*toss
    grip.position.x+=.09*rush*swing-.055*drive
    grip.position.z+=.08*drive*phase
    grip.rotation.z+=drive*(.35+.15*swing)
    grip.rotation.x-=.36*rush+.63*swap
    grip.rotation.y+=.42*rush
    grip.position.x+=load*.077
    grip.position.y+=load*.074
    grip.rotation.x+=.63*load-.13*rack
    grip.rotation.y+=.39*load
    grip.rotation.z-=.94*load
    head.rotation.x-=.28*load
    chest.rotation.x+=kick*.038
    grip.visible=treat<.32
    kit.visible=treat>.05
    kit.scale.setScalar(treat)
    kit.position.set(-.27+.16*treat,.11+.24*treat+.038*Math.sin(wind),.31-.78*treat)
    kit.rotation.z=.29*Math.cos(wind)
    wrap.visible=treat>.65&&progress>.19
    weapons.forEach((w,i)=>w.visible=i===p.slot)
    for(const {side,thigh,shin,upper,lower,shoulder} of limbs){
      const step=swing*side
      const lift=Math.max(0,phase*side)
      const recovery=lift*lift*drive
      const flex=.11+lift*(.65+.37*rush)+.59*recovery+.5*land
      thigh.rotation.x=upright*(step*forward*(.57+.29*rush)*(1-.55*duck)+1.14*duck+flex*.47+.24*recovery+air*(side===1?1:.32))+low*(.17+.22*lift)+fall*.45
      thigh.rotation.z=side*(.045+low*(.2+.24*lift))+step*lean*.51
      shin.rotation.x=-2.18*duck-.84*air-flex*upright-low*(.22+.56*lift)-.85*fall
      // Solve elbow position in chest space with the wrist fixed to the grip.
      hand.set(0,side<0&&handle.visible?-.128:-.075,side===1?0:handle.visible?handle.position.z:-.265).applyQuaternion(grip.quaternion).add(grip.position)
      if(side<0){
        hand.lerp(anchor.set(.063,.31,-.4),treat)
        hand.lerp(anchor.set(-.24,.61,-.59),toss)
      }else{
        hand.lerp(anchor.set(-.112,.32+.059*Math.sin(wind),-.44+.055*Math.cos(wind)),treat)
        hand.lerp(anchor.set(.21,-.13,-.26),reach)
      }
      // Release the support hand and pump the arm opposite the driving knee.
      if(side<0)hand.lerp(anchor.set(-.36,.12+.16*swing*swing,-.18-.39*swing),drive*(1-treat))
      if(side<0&&load){
        anchor.copy(mag.position)
        if(rack)anchor.lerp(bolt.position,rack)
        hand.lerp(anchor.applyQuaternion(grip.quaternion).add(grip.position),load)
      }
      dir.subVectors(hand,shoulder)
      const bend=Math.sqrt(Math.max(.004,.34**2-dir.lengthSq()/4))
      dir.normalize()
      elbow.set(side*(.48+.65*low+.62*treat+.32*rush),-1+.76*low,.18+.3*low*step)
      elbow.addScaledVector(dir,-elbow.dot(dir)).normalize().multiplyScalar(bend)
      elbow.addScaledVector(shoulder,.5).addScaledVector(hand,.5)
      segment(upper,shoulder,elbow,dir)
      segment(lower,elbow,hand,dir)
    }
  }
  return {root,update,shoot(i,mods){kick=guns[i].kick*(mods&2?.7:1);flashTime=mods&1?0:.052},dispose(){scene.remove(root);shade.geometry.dispose();shade.material.dispose()}}
}

export function shoulderCamera(camera){
  const eye=new T.Vector3(),offset=new T.Vector3(),forward=new T.Vector3(),target=new T.Vector3()
  let zoom=0,pace=0
  return (p,view,walls,dt,players=[])=>{
    zoom=T.MathUtils.damp(zoom,view.aim&&!p.reload?1:0,18,dt)
    const {yaw,pitch}=view
    const c=Math.cos(yaw),s=Math.sin(yaw)
    eye.copy(eyePoint(p))
    forward.set(s*Math.cos(pitch),Math.sin(pitch),-c*Math.cos(pitch))
    if(view.sight){
      // Match the origin and direction of the authoritative shot ray.
      camera.position.copy(eye)
      camera.lookAt(target.copy(eye).add(forward))
      const power=optics[view.sight].power
      camera.fov=power===1?58:2*Math.atan(Math.tan(35*Math.PI/180)/power)*180/Math.PI
      camera.updateProjectionMatrix()
      return false
    }
    offset.set(c,.65-zoom*.47+(p.flat||0)*.48,s).multiplyScalar(.82-.36*zoom).addScaledVector(forward,-3.45+2.42*zoom-(p.flat||0)*.83*(1-zoom))
    let dist=offset.length(),focus=160
    offset.normalize()
    function clip(b){
      dist=Math.min(dist,ray(eye,offset,b)-.16)
      focus=Math.min(focus,ray(eye,forward,b))
    }
    terrain.forEach(clip)
    for(const wall of walls)wall.parts.forEach(clip)
    for(const q of players)if(q.id!==p.id&&q.hp){
      focus=Math.min(focus,...hitDistances(q,eye,forward))
    }
    camera.position.copy(eye).addScaledVector(offset,Math.max(0,dist))
    camera.position.y=Math.max(.16,camera.position.y)
    camera.lookAt(target.copy(eye).addScaledVector(forward,Math.max(.2,focus)))
    pace=T.MathUtils.damp(pace,p.sprint&&p.moving&&!view.aim?1:0,7,dt)
    camera.fov=70+4*pace-zoom*26
    camera.updateProjectionMatrix()
    return dist>.65
  }
}
