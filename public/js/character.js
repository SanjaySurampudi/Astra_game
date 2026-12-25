import * as T from 'three'
import { model,part } from './weapons.js'
import { terrain,ray,box } from './config.js'

const cloth=0x494b39, armor=0x65634e, black=0x202321, trim=0xc47134, glass=0x293d41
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
    [black,.39,.44,.17,0,.32,.23],[armor,.33,.28,.11,0,.31,.31],
    [trim,.045,.105,.025,.09,.36,.377],[black,.02,.31,.02,-.165,.57,.25],
    ...[.18,.23,.28,.33].map(h=>[cloth,.3,.028,.02,0,h,.376]),
    ...[-1,1].flatMap(s=>[[black,.045,.37,.03,s*.106,.3,.383],[armor,.11,.21,.12,s*.22,.2,.2]]),
    ...[-1,1].flatMap(s=>[[black,.07,.38,.4,s*.16,.35],[armor,.13,.14,.1,s*.11,.2,-.2]])
  ])
  const head=part(chest,'helmet',[
    [black,.34,.32,.34,0,.16],[armor,.42,.19,.42,0,.31],
    [cloth,.34,.108,.35,0,.365],[black,.39,.13,.42,0,.2,-.026],
    [glass,.32,.069,.025,0,.21,-.242],[black,.093,.11,.055,0,.33,-.212],[cloth,.22,.065,.04,0,.29,.212],
    ...[-1,1].map(s=>[armor,.062,.16,.14,s*.2,.17])
  ],0,.55)
  const limbs=[-1,1].map(side=>{
    const thigh=part(hips,'thigh',[[cloth,.206,.407,.21,0,-.2],[black,.22,.065,.22,0,-.24]],side*.128)
    const shin=part(thigh,'shin',[[cloth,.177,.38,.176,0,-.18],[armor,.19,.15,.11,0,-.045,-.09],
      [black,.204,.15,.31,0,-.378,-.055],[trim,.185,.026,.19,0,-.27]],0,-.4)
    const upper=part(chest,'upper',[[cloth,.16,.34,.17,0,-.17],[armor,.2,.16,.21,0,-.05],[trim,.19,.042,.19,0,-.145]])
    const lower=part(chest,'lower',[[armor,.144,.31,.145,0,-.15],[black,.155,.15,.157,0,-.317]])
    return {side,thigh,shin,upper,lower,shoulder:new T.Vector3(.31*side,.46,0)}
  })
  const shade=new T.Mesh(new T.CircleGeometry(.48,20),new T.MeshBasicMaterial({color:0x101510,transparent:true,opacity:.36,depthWrite:false}))
  shade.rotation.x=-Math.PI/2
  shade.scale.y=.69
  root.add(shade)
  const grip=joint(chest), weapons=[0,1,2].map(i=>model(grip,i))
  const hand=new T.Vector3(),elbow=new T.Vector3(),dir=new T.Vector3()
  let stride=0,clock=0,run=0,duck=0,ads=0,air=0,death=0,kick=0
  const damp=T.MathUtils.damp
  function update(p,dt){
    const alive=p.hp>0
    root.position.set(p.x,p.y,p.z)
    shade.position.y=.022-p.y
    root.rotation.y=-p.yaw
    clock+=dt
    run=damp(run,alive&&p.moving?1:0,15,dt)
    duck=damp(duck,p.crouch?1:0,16,dt)
    air=damp(air,p.y>.01?1:0,22,dt)
    ads=damp(ads,p.aim?1:0,16,dt)
    death=alive?0:Math.min(1,death+dt*1.7)
    kick=damp(kick,0,19,dt)
    stride+=dt*(p.sprint?14:10)*run
    const swing=Math.sin(stride)*run*(1-air)
    const fall=T.MathUtils.smoothstep(death,0,1)
    hips.position.y=.85-.51*duck+.012*Math.sin(clock*3)+.035*Math.abs(swing)-fall*(.62-.51*duck)
    hips.rotation.z=fall*1.54
    chest.rotation.x=-.12*run-.1*duck
    head.rotation.x=p.pitch*.6
    grip.position.set(.19-.065*ads,.35+.13*ads-.09*run+.03*swing,-.32+.08*kick+.07*swing)
    grip.rotation.set(p.pitch-chest.rotation.x+.14*kick-.17*run*(1-ads),.32*run*(1-ads),-.08)
    weapons.forEach((w,i)=>w.visible=i===p.slot)
    for(const {side,thigh,shin,upper,lower,shoulder} of limbs){
      const step=swing*side
      thigh.rotation.x=step*(p.sprint?.93:.55)*(1-.55*duck)+1.16*duck+air*(side===1?1:.32)+fall*.45
      shin.rotation.x=-2.27*duck-.84*air-Math.max(0,-step)*.84-.85*fall
      // Solve elbow position in chest space with the wrist fixed to the grip.
      hand.set(0,-.075,side===1?0:-.265).applyQuaternion(grip.quaternion).add(grip.position)
      dir.subVectors(hand,shoulder)
      const bend=Math.sqrt(Math.max(.004,.34**2-dir.lengthSq()/4))
      dir.normalize()
      elbow.set(.48*side,-1,.18)
      elbow.addScaledVector(dir,-elbow.dot(dir)).normalize().multiplyScalar(bend)
      elbow.addScaledVector(shoulder,.5).addScaledVector(hand,.5)
      segment(upper,shoulder,elbow,dir)
      segment(lower,elbow,hand,dir)
    }
  }
  return {root,update,shoot(){kick=1},dispose(){scene.remove(root);shade.geometry.dispose();shade.material.dispose()}}
}

export function shoulderCamera(camera){
  const eye=new T.Vector3(),offset=new T.Vector3(),forward=new T.Vector3(),target=new T.Vector3()
  let zoom=0
  return (p,view,walls,dt,players=[])=>{
    zoom=T.MathUtils.damp(zoom,view.aim?1:0,18,dt)
    const {yaw,pitch}=view
    const c=Math.cos(yaw),s=Math.sin(yaw)
    eye.set(p.x,p.y+(p.crouch?1.09:1.62),p.z)
    forward.set(s*Math.cos(pitch),Math.sin(pitch),-c*Math.cos(pitch))
    offset.set(c,.65-zoom*.47,s).multiplyScalar(.82-.36*zoom).addScaledVector(forward,-3.45+2.42*zoom)
    let dist=offset.length(),focus=160
    offset.normalize()
    function clip(b){
      dist=Math.min(dist,ray(eye,offset,b)-.16)
      focus=Math.min(focus,ray(eye,forward,b))
    }
    terrain.forEach(clip)
    for(const wall of walls)wall.parts.forEach(clip)
    for(const q of players)if(q.id!==p.id&&q.hp){
      const h=q.crouch?.88:1.41
      focus=Math.min(focus,ray(eye,forward,box(q.x,q.z,.75,.65,h,'body',q.y)),
        ray(eye,forward,box(q.x,q.z,.48,.48,.46,'head',q.y+h)))
    }
    camera.position.copy(eye).addScaledVector(offset,Math.max(0,dist))
    camera.position.y=Math.max(.16,camera.position.y)
    camera.lookAt(target.copy(eye).addScaledVector(forward,Math.max(.2,focus)))
    camera.fov=70-zoom*(p.slot===2?48:26)
    camera.updateProjectionMatrix()
    return dist>.65
  }
}
