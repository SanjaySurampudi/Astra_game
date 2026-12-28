import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js'
import { model,part,surfaces as textures } from './weapons.js'
import { guns,optics,terrain,ray,eyePoint,hitDistances } from './config.js'

const trim=0xd27c35
const flashGeometry=new T.OctahedronGeometry(1)
const flashPaint=new T.MeshBasicMaterial({color:0xffd077,transparent:true,opacity:.92,depthWrite:false})
const down=new T.Vector3(0,-1,0)
function joint(parent,x=0,y=0,z=0){
  const node=new T.Group()
  node.position.set(x,y,z)
  parent.add(node)
  return node
}
const V=T.Vector3, Q=T.Quaternion, tau=2*Math.PI
// Vanguard and the three performance clips are from the Mixamo soldier in
// Three.js r180. Load one shared asset; never block the socket or lobby.
const sourceURL='https://cdn.jsdelivr.net/gh/mrdoob/three.js@r180/examples/models/gltf/Soldier.glb'
const channels=[
  ['Pelvis','Hips'],['Lumbar','Spine1'],['Thorax','Spine2'],['Neck','Neck'],['Head','Head'],
  ...['Left','Right'].flatMap(side=>[
    ['Thigh','UpLeg'],['Shin','Leg'],['Foot','Foot'],['UpperArm','Arm'],['Forearm','ForeArm'],['Hand','Hand']
  ].map(([dst,src])=>[side[0]+dst,side+src]))
]
// Retargeted Mixamo performances. The packed frames contain only the game's
// 17 joint rotations, pelvis height and two grip anchors, without root travel.
// Source takes: Rifle Jump In Place, Stand To Crouch, Crouch Idle 3,
// Crouched Walking 2, Prone Idle/Forward, Crouch To Prone, Rifle Down To Aim,
// Rifle Aiming Idle, Firing Rifle 4, Fire Rifle, Prone Firing Rifle,
// Reloading 2, Reload and Prone Reloading. https://www.mixamo.com/
const frameWidth=7+4*channels.length
const motionBank={}
for(const [id,packed] of Object.entries(captureBank())){
  const bytes=atob(packed)
  const raw=new Uint8Array(bytes.length)
  for(let i=0;i<bytes.length;i++)raw[i]=bytes.charCodeAt(i)
  motionBank[id]=new Int16Array(raw.buffer)
}

function performanceLayer(bones,grip){
  const joints=channels.map(([name])=>bones.find(b=>b.name===name))
  const q=new Q(),other=new Q(),wrist=new V(),left=new V(),support=new V()
  const clamp=t=>Math.max(0,Math.min(1,t))
  const blend=T.MathUtils.lerp
  let gait=0,aimTime=0,lower=0,fireAge=1,clock=0
  // Partial-body layers keep legs moving through aim and reload. Use the
  // same interpolation for wrist anchors as the rest of each capture.
  function pose(id,t,strength,legs,arms,height,weapon){
    if(strength<.003)return
    const data=motionBank[id],last=data.length/frameWidth-1
    const f=clamp(t)*last,index=Math.min(Math.floor(f),last-1),mix=f-index
    const start=index*frameWidth,next=start+frameWidth
    for(let i=0;i<joints.length;i++){
      const arm=i>=8&&i<=10||i>=14
      const w=strength*(arm?arms:i===0||i>=5?legs:1)
      if(w<.003)continue
      const j=7+i*4
      q.fromArray(data,start+j).normalize()
      other.fromArray(data,next+j).normalize()
      joints[i].quaternion.slerp(q.slerp(other,mix),w)
    }
    if(height){
      const pos=joints[0].position
      const captured=blend(data[start],data[next],mix)/16000
      pos.y=blend(pos.y,captured+.025,height*strength)
    }
    if(weapon){
      wrist.fromArray(data,start+4).lerp(left.fromArray(data,next+4),mix).multiplyScalar(1/16000)
      wrist.y+=.053
      grip.position.lerp(wrist,strength*weapon)
      if(id.endsWith('Change')||id==='change'){
        wrist.fromArray(data,start+1).lerp(left.fromArray(data,next+1),mix).multiplyScalar(1/16000)
        support.lerp(wrist,strength)
      }
    }
  }
  function update(p,dt,time,speed,forward,duck,low,fall,load,treat,toss){
    clock+=dt
    fireAge+=dt
    const live=(1-fall)*(1-treat)*(1-toss)
    if(live<.002)return 0
    const moving=T.MathUtils.smoothstep(speed,.08,1.2)
    const step=low>.5?speed*.54:speed*.46
    gait=(gait+1+dt*step*(forward<-.12?-1:1))%1
    const one=1-low
    const grounded=one*(1-duck)
    lower=clamp(lower+(p.crouch?1:-1)*dt*4.5)
    const crouch=Math.max(lower,duck)*one*live
    if(crouch>.002){
      pose('down',lower,crouch*(1-lower)*1.75,.97,.45,.86,.4)
      pose('duck',(clock/6.7)%1,crouch*lower,.94,.55,.84,.57)
      // Preserve the low hit volume when the captured walking stride rises.
      pose('sneak',gait,crouch*moving,.76,.39,.14,.26)
    }
    if(low>.002){
      const prone=low*live
      pose('drop',low,Math.sin(low*Math.PI)*live,.66,.44,.41,.45)
      pose('low',(clock/4.93)%1,prone,.92,.60,.58,.81)
      pose('crawl',gait,prone*moving,.98,p.aim?.36:.87,.68,.81)
    }
    // Keep the captured takeoff and landing aligned with server gravity.
    const age=time-(p.takeoff??-5)
    const jumping=p.pushOff>0||age>=0&&age<.96
    if(jumping){
      const phase=p.pushOff?(.28*(1-p.pushOff)):age<.67?.28+.32*age/.67:.6+.4*(age-.67)/.29
      const impact=clamp(phase*6)*clamp((1-phase)*4)
      pose('jump',phase,live*impact*grounded,1,.52,0,.48)
    }
    const aim=p.aim&&!p.reload
    aimTime=clamp(aimTime+(aim?1:-1)*dt*5.6)
    const firePhase=fireAge/(guns[p.slot].pellets>1?.39:.265)
    const recoil=clamp((1-firePhase)*3)
    const raise=Math.max(aimTime,recoil)
    if(raise>.002){
      const factor=live*grounded*(jumping?.38:1)
      pose('raise',aimTime,factor*Math.sin(aimTime*Math.PI),.18,.53,0,.37)
      pose('aim',(clock/3.1)%1,factor*raise,.64*(1-moving),.65,0,.7)
    }
    if(recoil>0){
      pose('shot',firePhase,recoil*grounded*live,.25*(1-moving),.65,0,.76)
      pose('duckShot',firePhase,recoil*crouch,.42*(1-moving),.64,0,.71)
      pose('lowShot',firePhase,recoil*low*live,.4,.74,0,.83)
    }
    if(load>.001){
      const t=1-p.reload
      support.copy(grip.position)
      pose('change',t,load*grounded*live,.35*(1-moving),.72,0,.74)
      pose('duckChange',t,load*crouch,.37*(1-moving),.74,0,.68)
      pose('lowChange',t,load*low*live,.34*(1-moving),.72,0,.83)
    }
    return Math.max(raise,crouch,low,jumping?.85:0,load)*live
  }
  return {update,support,fire(){fireAge=0}}
}

// Constrain the blended pose in player space, including captured rifle stances.
// Preserve leg orientation so levelling the belt doesn't move planted boots.
function posture(bones){
  const trunk=channels.slice(0,5).map(([name])=>bones.find(b=>b.name===name))
  const thighs=bones.filter(b=>b.name.endsWith('Thigh'))
  const source=new Q(),parent=new Q(),local=new Q(),delta=new Q()
  const angles=new T.Euler(0,0,0,'YXZ')
  const twist=[.28,.21,.17,.085,.045]
  const pitchScale=[0,.5,1,.55]
  const stance=[-1,1].map(side=>{
    const thigh=new Q().setFromEuler(new T.Euler(.12+side*.055,0,side*.135))
    const shin=new Q().setFromEuler(new T.Euler(-.24,0,0))
    const foot=thigh.clone().multiply(shin).invert().multiply(new Q().setFromEuler(new T.Euler(0,-side*.12,0)))
    const leg=side<0?'L':'R'
    return ['Thigh','Shin','Foot'].map((name,j)=>[bones.find(b=>b.name===leg+name),[thigh,shin,foot][j]])
  })
  return (low,fall,duck,run,drive,treat,air)=>{
    const weight=1-T.MathUtils.smoothstep(Math.max(low,fall),0,.65)
    if(!weight)return
    const pitch=-.055*run-.095*drive-.19*duck-.14*treat
    source.identity();parent.identity()
    for(let i=0;i<trunk.length;i++){
      const bone=trunk[i]
      source.multiply(bone.quaternion)
      angles.setFromQuaternion(source,'YXZ')
      angles.y=T.MathUtils.clamp(angles.y,-twist[i],twist[i])*(i===0?run:1)
      if(i<4)angles.x=pitch*pitchScale[i]
      else angles.x=T.MathUtils.clamp(angles.x,-.45,.45)
      angles.z=0
      local.copy(parent).invert().multiply(delta.setFromEuler(angles))
      bone.quaternion.slerp(local,weight)
      parent.multiply(bone.quaternion)
      if(!i){
        delta.copy(parent).invert().multiply(source)
        for(const thigh of thighs)thigh.quaternion.premultiply(delta)
        bone.position.x*=1-weight
      }
    }
    const planted=weight*(1-run)*(1-air)*(1-duck)
    if(planted>0)for(const leg of stance)for(const [bone,rotation] of leg)bone.quaternion.slerp(rotation,planted)
  }
}

let human
const srcBone=(scene,name)=>scene.getObjectByName('mixamorig'+name)
function prepare({scene,animations}){
  scene.updateMatrixWorld(true)
  const joints=channels.map(([name,src])=>{
    const node=srcBone(scene,src)
    const basis=node.getWorldQuaternion(new Q())
    // Neutral arms hang down on the gameplay skeleton. The asset binds in a T.
    if(/Arm|Hand/.test(src))basis.premultiply(new Q().setFromAxisAngle(new V(0,0,1),src.startsWith('Left')?Math.PI/2:-Math.PI/2))
    return {name,node,basis,undo:basis.clone().invert()}
  })
  const parents=[-1,0,1,2,3,0,5,6,2,8,9,0,11,12,2,14,15]
  // Sample source rotations once in the common neutral frame. This avoids
  // running a mixer and interpolating finger/scale tracks per remote player.
  const clips={}
  const mixer=new T.AnimationMixer(scene)
  for(const name of ['Idle','Walk','Run']){
    const clip=T.AnimationClip.findByName(animations,name)
    const action=mixer.clipAction(clip).play()
    const count=Math.round(clip.duration*30)
    const frames=[]
    for(let i=0;i<count;i++){
      mixer.setTime(i*clip.duration/count)
      scene.updateMatrixWorld(true)
      const world=joints.map(({node,undo})=>node.getWorldQuaternion(new Q()).multiply(undo))
      const local=world.map((q,j)=>parents[j]<0?q:world[parents[j]].clone().invert().multiply(q))
      frames.push({local,pos:joints[0].node.getWorldPosition(new V())})
    }
    action.stop()
    clips[name]={frames,duration:clip.duration}
  }
  if(!clips.Run.frames.length)throw Error('No captured motion')
  mixer.stopAllAction()
  mixer.uncacheRoot(scene)
  scene.updateMatrixWorld(true)
  for(const track of T.AnimationClip.findByName(animations,'Idle').tracks){
    if(!/Hand(Thumb|Middle|Pinky|Index|Ring).*quaternion/.test(track.name))continue
    const finger=scene.getObjectByName(track.name.split('.')[0])
    if(!finger)continue
    finger.quaternion.fromArray(track.values)
    if(!track.name.includes('Thumb')){
      const tip=track.name.includes('3.')
      finger.rotation.z=(tip?.49:1.05)*(track.name.includes('Index')?.68:1)
    }
  }
  scene.traverse(o=>{
    if(!o.isSkinnedMesh)return
    o.material.metalness=0
    o.material.roughness=.78
    o.material.normalScale?.setScalar(1.03)
    o.material.map.anisotropy=2
    if(o.name.includes('visor')){
      o.material.color.set(0x94bacc)
      o.material.roughness=.25
    }
  })
  const materials=new Map()
  function finish(source,style,fast){
    const key=source.uuid+style+fast
    if(!materials.has(key)){
      const mat=fast?new T.MeshLambertMaterial({map:source.map}):source.clone()
      mat.color.copy(source.color)
      if(source.name.includes('Body')){
        mat.color.set([0xb5c4c2,0xc5bbaa,0xaebdcc,0xc5c8c6][style])
        // Desaturate the bright ochre plates and retain the original seams
        // and scuffs. Reuse the equipment fabric for close-up surface detail.
        mat.onBeforeCompile=shader=>{
          shader.uniforms.weave={value:textures[3]}
          shader.fragmentShader='uniform sampler2D weave;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
            #include <map_fragment>
            float luma=dot(diffuseColor.rgb,vec3(.299,.587,.114));
            vec3 cloth=mix(vec3(.69,.83,.87)*luma,diffuseColor.rgb,.32);
            float grain=texture2D(weave,vMapUv*7.0).g;
            diffuseColor.rgb=cloth*(.87+.62*grain);
          `)
        }
      }
      materials.set(key,mat)
    }
    return materials.get(key)
  }
  return {scene,clips,joints,parents,finish}
}
const loader=new GLTFLoader()
export const humanReady=loader.loadAsync(sourceURL)
.catch(()=>loader.loadAsync('https://threejs.org/examples/models/gltf/Soldier.glb')).then(data=>{
  human=prepare(data)
  return true
}).catch(err=>{console.warn('Using local soldier rig',err.message);return false})

function outfit(root,bones,style,grip,limbs,performance,straighten){
  const {scene,clips,joints,parents}=human
  const body=cloneRig(scene)
  const bound=new Set(),surfaces=[]
  body.traverse(o=>{
    if(!o.isSkinnedMesh)return
    o.boundingSphere=new T.Sphere(new V(0,0,80),170)
    bound.add(o.skeleton)
    surfaces.push({mesh:o,standard:human.finish(o.material,style,false),smooth:human.finish(o.material,style,true)})
  })
  const links=joints.map(({name,basis},i)=>{
    const node=srcBone(body,channels[i][1])
    const parent=node.parent.getWorldQuaternion(new Q())
    const arm=/Forearm|Hand/.test(name)
    if(arm)node.position.y*=name.endsWith('Hand')?1.12:1.24
    // A shoulder and the extra spine joint remain in the authored bind pose.
    const pre=arm?joints[parents[i]].undo:parent.invert()
    return {node,driver:bones.find(b=>b.name===name),basis,pre}
  })
  // One batched accessory, parented to the animated thorax. The harness,
  // radio, pull tabs and compression webbing share one cached geometry.
  const nylon=[0x383f40,0x524a3d,0x303d48,0x414543][style]
  const strap=0x222627,canvas=0x535951,buckle=0x84877f
  const pack=part(links[2].driver,'patrol'+style,[
    [nylon,.301,.374,.17,0,-.035,.222],
    [strap,.239,.33,.078,0,-.037,.275],
    [nylon,.25,.208,.102,0,-.075,.305],
    [canvas,.233,.082,.082,0,.068,.302],
    [strap,.111,.046,.014,0,.07,.346],
    [0xc58b4b,.063,.011,.008,0,.07,.355],
    [strap,.064,.158,.069,-.15,.008,.23],
    [0x292f2d,.011,.181,.011,-.151,.164,.232],
    [nylon,.071,.171,.085,.144,-.06,.218],
    ...[0,1,2,3].map(j=>[canvas,.222,.016,.012,0,-.141+j*.04,.356]),
    ...[-1,1].flatMap(d=>[
      [strap,.021,.286,.012,.074*d,-.033,.364],
      [buckle,.03,.033,.016,.074*d,-.022,.374],
      [strap,.019,.015,.02,.074*d,-.021,.38],
      [nylon,.043,.038,.226,.096*d,.127,.167,.12],
      [strap,.033,.112,.043,.128*d,-.06,.301]
    ])
  ])
  pack.scale.set(.88,.83,.84)
  pack.position.y=-.025
  // Loop playback is independent of the network tick.
  const idle=clips.Idle
  const hip=links[0],a=new Q(),b=new Q(),motion=new Q(),center=new V(),offset=new V()
  const aimRotation=new Q(),aimAngles=new T.Euler(),target=new V(),elbowHint=new V()
  const beforeArm=new Q(),beforeLower=new Q(),beforeHand=new Q()
  let gait=0,rest=0,weight=0,steady=0
  root.add(body)
  function sample(clip,t,index,out){
    const f=t*clip.frames.length,i=Math.floor(f)
    const u=clip.frames[i],v=clip.frames[(i+1)%clip.frames.length]
    return index<0?out.copy(u.pos).lerp(v.pos,f-i):out.slerpQuaternions(u.local[index],v.local[index],f-i)
  }
  function animate(p,dt,speed,forward,lean,duck,air,low,fall,land,load,drive,treat,handle,time,toss,mag){
    const walkRun=T.MathUtils.smoothstep(speed,2.2,4.9)
    const moving=T.MathUtils.smoothstep(speed,.05,1.45)
    const action=1-Math.max(duck,air,low,fall,land,p.pushOff||0)
    const direction=1-.87*Math.abs(lean)*moving
    weight=T.MathUtils.damp(weight,Math.max(0,action*direction),17,dt)
    const pace=T.MathUtils.lerp(1/clips.Walk.duration,1/clips.Run.duration,walkRun)
    const rate=pace*T.MathUtils.clamp(speed/(1.85+walkRun*3.25),.62,1.49)
    rest=(rest+dt/idle.duration)%1
    gait=(gait+1+dt*rate*(forward<-.1?-1:1))%1
    const base=weight*(1-fall)*(1-air)*(1-low)*(1-duck)
    for(let i=0;i<links.length;i++){
      const {driver}=links[i]
      const arm=i>=8&&i<=10||i>=14
      const influence=arm?(i<=10?drive*carry[p.slot][3]*(1-load)*(1-treat):0):i===0?.94:i<5?(p.aim?.9:.65):1
      if(!influence)continue
      sample(clips.Walk,gait,i,a).slerp(sample(clips.Run,gait,i,b),walkRun)
      motion.copy(sample(idle,rest,i,b)).slerp(a,moving)
      driver.quaternion.slerp(motion,influence*base)
    }
    sample(clips.Walk,gait,-1,center).lerp(sample(clips.Run,gait,-1,offset),walkRun)
    sample(idle,rest,-1,offset).lerp(center,moving)
    const pos=hip.driver.position
    pos.y=T.MathUtils.lerp(pos.y+.102*(1-low)*(1-fall),offset.y,base)
    // Match the longer standing leg to the boot sole, fading into gait.
    pos.y=T.MathUtils.lerp(pos.y,1.038,(1-moving)*(1-duck)*(1-fall)*(1-low)*(1-air))
    pos.z+=offset.z*base*.2
    const poseWeight=performance.update(p,dt,time,speed,forward,duck,low,fall,load,treat,toss)
    straighten(low,fall,duck,moving,drive,treat,air)
    // Cancel torso twist at the weapon. The captured elbow remains the
    // bend guide while the hands reach the actual weapon-specific grips.
    steady=T.MathUtils.damp(steady,p.aim&&!p.reload&&!treat?1:0,19,dt)
    const alignment=Math.max(steady,poseWeight)
    if(alignment>.002&&treat<.05){
      const dip=p.aim?0:.14*duck+.035*low
      aimRotation.copy(hip.driver.quaternion).multiply(links[1].driver.quaternion)
        .multiply(links[2].driver.quaternion).invert()
        .multiply(motion.setFromEuler(aimAngles.set(p.pitch-dip+.45*load,.26*load,-.04-.75*load)))
      grip.quaternion.slerp(aimRotation,alignment)
      if(load>.01){
        // During the detached interval follow the recorded support hand,
        // then seat the magazine back in this weapon's receiver.
        const progress=1-p.reload
        const free=T.MathUtils.smoothstep(progress,.13,.26)*(1-T.MathUtils.smoothstep(progress,.55,.76))
        target.copy(performance.support).sub(grip.position).applyQuaternion(motion.copy(grip.quaternion).invert())
        mag.position.lerp(target,free*load*.86)
      }
      for(const {side,upper,lower,palm,shoulder} of limbs){
        const ik=alignment*(side<0?(1-.94*load)*(1-.87*low*moving*(1-steady)):1)
        beforeArm.copy(upper.quaternion)
        beforeLower.copy(lower.quaternion)
        beforeHand.copy(palm.quaternion)
        elbowHint.copy(down).applyQuaternion(beforeArm)
        target.set(0,side<0&&handle.visible?-.046:.01,side>0?.02:handle.visible?handle.position.z:-carry[p.slot][2])
        target.applyQuaternion(grip.quaternion).add(grip.position).sub(shoulder)
        solve(upper,lower,target,elbowHint.x+.28*side,elbowHint.y-.27,elbowHint.z+.08,.287,.27)
        palm.quaternion.copy(upper.quaternion).multiply(lower.quaternion).invert().multiply(grip.quaternion)
        palm.rotateX(.24-.9*low)
        upper.quaternion.slerp(beforeArm,1-ik)
        lower.quaternion.slerp(beforeLower,1-ik)
        palm.quaternion.slerp(beforeHand,1-ik)
      }
    }
    hip.node.position.set(pos.x*100,-pos.z*100,pos.y*100)
    for(const {node,driver,basis,pre} of links)node.quaternion.copy(pre).multiply(driver.quaternion).multiply(basis)
  }
  return {animate,detail(fast,distant){
    pack.visible=!distant
    for(const entry of surfaces)entry.mesh.material=fast?entry.smooth:entry.standard
  },dispose(){for(const s of bound)s.dispose()}}
}

let uniform,material
// Sew elliptical sections into continuous weighted surfaces. Coordinates are
// in the bind pose. Each row blends the two bones meeting at that seam.
function tailor(bones,hips,spine,ribs,neck,head,limbs){
  const positions=[],colors=[],uv=[],ids=[],weights=[],indices=[]
  const pigment=new T.Color()
  function loft(base,color,rows,n=12,fabric=false,shape=1){
    const origin=base.getWorldPosition(new V())
    let v=0
    for(const [y,w,d,z=0,x=0,a=base,b=a,m=0,tint=1] of rows){
      const start=positions.length/3
      for(let i=0;i<=n;i++){
        const theta=i/n*tau,round=t=>Math.sign(t)*Math.pow(Math.abs(t),shape)
        positions.push(origin.x+x+w*round(Math.cos(theta)),origin.y+y,origin.z+z+d*round(Math.sin(theta)))
        ids.push(bones.indexOf(a),bones.indexOf(b),0,0)
        weights.push(1-m,m,0,0)
        pigment.set(color).multiplyScalar(tint)
        colors.push(pigment.r,pigment.g,pigment.b)
        uv.push(fabric?i/n*1.5:.001,fabric?y*2.5:.001)
        if(v&&i){
          const j=start+i,k=j-n-1
          indices.push(k-1,j-1,k,k,j-1,j)
        }
      }
      v++
    }
  }
  function pad(base,color,x,y,z,w,h,d){
    const a=w/2,b=h/2,c=d/2,r=Math.min(.009,b*.38)
    loft(base,color,[[y-b,0,0,z,x],[y-b,a*.88,c*.88,z,x],[y-b+r,a,c,z,x],
      [y+b-r,a,c,z,x],[y+b,a*.88,c*.88,z,x],[y+b,0,0,z,x]],8,false,.36)
  }
  const web=0x776b50,olive=0x565844,nylon=0x383e33,edge=0x151b1b,metal=0x51595a
  loft(hips,0x777965,[
    [-.078,.09,.083],[-.042,.177,.122],[.033,.178,.123],[.1,.157,.109,0,0,hips,spine,.35],
    [.2,.155,.111,0,0,spine],[.275,.181,.119,0,0,spine,ribs,.65],
    [.405,.215,.132,-.006,0,ribs],[.49,.221,.111,0,0,ribs],[.53,.14,.093,0,0,ribs],
    [.556,.071,.074,0,0,neck]],16,true)
  loft(hips,edge,[[.026,.181,.132],[.082,.176,.131]],16)
  pad(hips,metal,0,.053,-.135,.088,.05,.023)
  loft(ribs,olive,[[-.155,.169,.14],[-.12,.194,.147],[.088,.206,.158],[.149,.176,.14],[.17,.12,.115]],16,false,.63)
  pad(ribs,nylon,0,.004,-.14,.305,.217,.062)
  pad(ribs,nylon,0,.007,.147,.313,.285,.077)
  // Reinforced patrol pack with webbing, compression straps and radio.
  pad(ribs,web,0,.002,.21,.278,.321,.133)
  pad(ribs,olive,0,-.033,.278,.25,.182,.063)
  pad(ribs,nylon,0,.099,.269,.265,.066,.055)
  for(let j=0;j<4;j++)pad(ribs,web,0,-.1+j*.043,.313,.23,.019,.014)
  pad(ribs,edge,-.163,.033,.185,.06,.151,.061)
  pad(ribs,metal,-.165,.18,.187,.009,.183,.009)
  pad(ribs,trim,0,.097,.299,.058,.021,.008)
  loft(neck,nylon,[[-.065,.12,.104],[.027,.096,.092],[.079,.073,.078]],12)
  loft(head,0x272a28,[[-.017,.059,.076,-.023],[.018,.085,.102,-.022],[.083,.105,.123,-.019],
    [.17,.107,.111],[.22,.066,.085],[.239,0,0]],16)
  loft(head,0x64634e,[[.11,.124,.142],[.135,.134,.152],[.195,.125,.142],[.232,.093,.109],[.253,.048,.059],[.26,0,0]],20)
  loft(head,edge,[[.116,.132,.153],[.14,.135,.156]],20)
  pad(head,edge,0,.095,-.121,.207,.067,.065)
  pad(head,metal,0,.182,-.144,.059,.055,.019)
  pad(head,edge,0,.181,-.155,.038,.031,.013)
  pad(head,nylon,0,.178,.14,.114,.056,.027)
  for(const {side:s,thigh,shin,foot,upper,lower,palm} of limbs){
    pad(head,0x354e55,s*.051,.095,-.154,.09,.045,.012)
    pad(head,0x819799,s*.051,.109,-.161,.068,.004,.004)
    pad(head,edge,s*.117,.08,.004,.046,.098,.075)
    pad(head,olive,s*.134,.08,.004,.026,.076,.064)
    pad(head,metal,s*.121,.16,.01,.018,.026,.128)
    pad(ribs,web,s*.133,.128,0,.056,.063,.31)
    pad(ribs,nylon,s*.125,.135,.17,.04,.115,.034)
    pad(ribs,metal,s*.126,.125,.189,.044,.025,.012)
    pad(ribs,edge,s*.091,.002,.319,.021,.307,.013)
    pad(ribs,metal,s*.091,.021,.325,.034,.038,.01)
    pad(ribs,olive,s*.176,-.072,.148,.065,.129,.098)
    pad(hips,web,s*.174,.016,.03,.071,.115,.085)
    for(let j=0;j<2;j++){
      pad(ribs,web,s*(.04+.077*j),-.055,-.192,.07,.155,.064)
      pad(ribs,nylon,s*(.04+.077*j),-.022,-.223,.069,.028,.012)
    }
    loft(thigh,0x717461,[
      [-.855,.061,.061,0,0,shin],[-.784,.069,.066,0,0,shin],
      [-.746,.073,.071,0,0,shin],[-.733,.067,.065,0,0,shin,shin,0,.65],
      [-.713,.079,.074,0,0,shin],[-.597,.087,.083,.013,0,shin],
      [-.504,.074,.076,0,0,shin],[-.455,.08,.079,0,0,thigh,shin,.78],
      [-.43,.082,.085,0,0,thigh,shin,.42],[-.39,.082,.089,0,0,thigh,shin,.08],
      [-.369,.09,.093],[-.354,.085,.088,0,0,thigh,thigh,0,.68],[-.338,.092,.097],
      [-.21,.101,.108],[-.105,.106,.118],[-.03,.103,.116,0,0,thigh,hips,.32],
      [.03,.085,.102,0,0,thigh,hips,.82],[.053,.046,.067,0,0,hips]],12,true)
    pad(thigh,olive,s*.088,-.226,.018,.058,.147,.14)
    pad(thigh,nylon,s*.117,-.184,.018,.017,.045,.141)
    loft(thigh,nylon,[[-.156,.105,.114],[-.122,.109,.118]])
    pad(shin,nylon,0,-.004,-.069,.145,.152,.058)
    pad(shin,metal,0,.001,-.095,.103,.103,.033)
    loft(foot,edge,[[-.085,0,0,-.057],[-.085,.077,.155,-.057],[-.055,.076,.155,-.057],
      [-.019,.074,.146,-.055],[.005,.07,.114,-.025],[.055,.069,.082],[.13,.072,.077],[.14,.056,.06]],12,false,.69)
    pad(foot,nylon,0,-.032,-.152,.137,.049,.108)
    pad(foot,0x37332a,0,-.049,.074,.125,.05,.048)
    pad(foot,nylon,0,.075,.026,.148,.023,.123)
    for(let i=0;i<3;i++)pad(foot,metal,0,.017+i*.023,-.102+i*.012,.087,.009,.015)
    loft(upper,0x727661,[
      [-.571,.047,.047,0,0,lower],[-.507,.054,.057,0,0,lower],
      [-.402,.071,.073,0,0,lower],[-.337,.063,.063,0,0,upper,lower,.76],
      [-.311,.069,.069,0,0,upper,lower,.35],[-.278,.073,.068],
      [-.265,.067,.066,0,0,upper,upper,0,.65],[-.245,.078,.079],[-.139,.082,.083],
      [-.039,.097,.099],[.008,.095,.09,0,0,upper,ribs,.2],
      [.047,.074,.075,0,0,upper,ribs,.44],[.073,0,0,0,0,upper,ribs,.55]],12,true)
    pad(upper,nylon,s*.077,-.103,0,.03,.096,.091)
    pad(upper,trim,s*.093,-.083,0,.007,.018,.067)
    loft(lower,edge,[[-.298,.052,.05],[-.231,.054,.056]])
    loft(palm,0x292c27,[[-.086,0,0],[-.071,.038,.039],[-.028,.048,.065],[.027,.045,.058],[.058,.04,.042]])
    pad(palm,nylon,s*.033,-.018,0,.032,.058,.079)
    pad(palm,edge,-s*.044,.002,-.031,.037,.073,.035)
  }
  const geo=new T.BufferGeometry()
  geo.setIndex(indices)
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geo.computeVertexNormals()
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4))
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4))
  const tile=document.createElement('canvas')
  tile.width=tile.height=256
  const ctx=tile.getContext('2d')
  ctx.fillStyle='#e4e2d8';ctx.fillRect(0,0,256,256)
  let seed=79
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  for(let i=0;i<840;i++){
    ctx.fillStyle=['#949886','#bbb9a4','#e4e0d1','#71776c'][i%4]
    let x=rand()*256,y=rand()*256
    for(let j=0;j<5;j++)ctx.fillRect(x+=rand()*13-5,y+=rand()*9-5,3+rand()*11,4+rand()*6)
  }
  for(let i=0;i<256;i+=3){ctx.fillStyle='#11161116';ctx.fillRect(0,i,256,1)}
  for(const i of [0,250])for(const j of [0,250]){ctx.fillStyle='#fff';ctx.fillRect(i,j,6,6)}
  const map=new T.CanvasTexture(tile)
  map.wrapS=map.wrapT=T.RepeatWrapping
  material=new T.MeshLambertMaterial({map,vertexColors:true})
  return geo
}
// Analytic two-bone solve in the parent frame. The pole specifies the
// preferred bend direction, so a knee never flips when changing direction.
const axis=new V(),pole=new V(),link=new V(),inv=new Q()
function solve(a,b,target,x,y,z,l1,l2){
  const length=T.MathUtils.clamp(target.length(),Math.abs(l1-l2)+.001,l1+l2-.0001)
  axis.copy(target).normalize()
  const along=(length*length+l1*l1-l2*l2)/(2*length)
  pole.set(x,y,z)
  pole.addScaledVector(axis,-pole.dot(axis)).normalize()
  link.copy(axis).multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,l1*l1-along*along)))
  a.quaternion.setFromUnitVectors(down,pole.copy(link).normalize())
  link.negate().addScaledVector(axis,length).normalize().applyQuaternion(inv.copy(a.quaternion).invert())
  b.quaternion.setFromUnitVectors(down,link)
}
// Carry height, inward angle, support-hand reach and sprint arm release.
const carry=[
  [.32,.09,.28,.72],[.286,.19,.34,.38],[.34,.23,.35,.14],
  [.314,.17,.32,.82],[.36,.08,.295,.6],[.29,.02,.20,1],
  [.266,.25,.33,.48],[.345,.29,.36,.08]
]
export function soldier(scene,style=0){
  const root=joint(scene),bones=[]
  function bone(parent,name,x=0,y=0,z=0){
    const b=new T.Bone()
    b.name=name;b.position.set(x,y,z)
    parent.add(b);bones.push(b)
    return b
  }
  const hips=bone(root,'Pelvis',0,.915)
  const spine=bone(hips,'Lumbar',0,.175)
  const ribs=bone(spine,'Thorax',0,.145)
  const neck=bone(ribs,'Neck',0,.213)
  const head=bone(neck,'Head',0,.046)
  const chest=joint(ribs,0,-.32)
  const limbs=[-1,1].map(side=>{
    const id=side<0?'L':'R'
    const thigh=bone(hips,id+'Thigh',side*.098)
    const shin=bone(thigh,id+'Shin',0,-.44)
    const foot=bone(shin,id+'Foot',0,-.43)
    const upper=bone(ribs,id+'UpperArm',side*.218,.147)
    const lower=bone(upper,id+'Forearm',0,-.32)
    const palm=bone(lower,id+'Hand',0,-.294)
    return {side,thigh,shin,foot,upper,lower,palm,shoulder:new V(side*.218,.467,0),
      lock:false,world:new V(),toe:0}
  })
  root.updateMatrixWorld(true)
  let detailed,skin,skeleton
  if(!human){
    if(!uniform)uniform=tailor(bones,hips,spine,ribs,neck,head,limbs)
    skeleton=new T.Skeleton(bones)
    skin=new T.SkinnedMesh(uniform,material)
    root.add(skin)
    skin.bind(skeleton)
    skin.boundingSphere=new T.Sphere(new V(0,.74,0),1.58)
  }
  const ankle=new V(),local=new V(),inverseHip=new Q(),boot=new Q(),angles=new T.Euler()
  let previousYaw=null,turn=0,heading=0
  const wrapAngle=a=>Math.atan2(Math.sin(a),Math.cos(a))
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
  const grip=joint(chest), weapons=[]
  const performance=performanceLayer(bones,grip)
  const straighten=posture(bones)
  const flash=new T.Mesh(flashGeometry,flashPaint)
  grip.add(flash)
  let flashTime=0
  const hand=new V()
  let stride=0,clock=0,run=0,duck=0,ads=0,air=0,death=0,kick=0,lean=0,land=0,lastY=0
  const damp=T.MathUtils.damp
  function update(p,dt,time,fast=false,distant=false){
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
    if(slot!==p.slot){
      if(weapons[slot])weapons[slot].removeFromParent()
      if(weapons[p.slot])grip.add(weapons[p.slot])
      swap=1
    }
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
    // Build only equipped weapons, sharing all geometry between soldiers.
    if(!weapons[p.slot])weapons[p.slot]=model(grip,p.slot,true)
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
    if(lastY>.035&&p.y<=.035)land=1
    land=damp(land,0,10,dt)
    const yawDelta=previousYaw===null?0:wrapAngle(p.yaw-previousYaw)
    previousYaw=p.yaw
    turn=damp(turn,T.MathUtils.clamp(yawDelta/Math.max(dt,.001),-4,4),12,dt)
    heading=damp(heading,T.MathUtils.clamp(.078*turn-.36*lean*(forward<0?-1:1),-.53,.53),9,dt)
    const spin=Math.min(1,Math.abs(turn)*.45)*(1-run)
    const cadence=T.MathUtils.lerp(1.36+Math.min(8,speed)*.125,1.04,low)
    stride=(stride+dt*cadence*Math.min(1,run+spin))%1
    const phase=Math.cos(stride*tau)*run*(1-air)
    const drive=rush*(1-air)*(1-ads)*upright*(1-load)
    const swing=Math.sin(stride*tau)*run*(1-air)
    const fall=T.MathUtils.smoothstep(death,0,1)
    const launch=p.pushOff?1-p.pushOff+.24:0
    const breath=.006*Math.sin(clock*2.5)
    const dip=.11*land+.105*launch+.045*reach
    const bob=-.034*run+.032*(.52+.48*rush)*Math.cos((stride-.32)*2*tau)*run
    hips.position.y=T.MathUtils.lerp(.915-.485*duck-dip+bob,.213,low)+breath-fall*(.72-.485*duck)*upright
    hips.position.x=.033*phase*low
    hips.position.z=.095*duck+.053*land
    hips.rotation.set(-low*1.41,heading*upright+(.075+.064*rush)*swing,fall*1.54,'YXZ')
    inverseHip.copy(hips.quaternion).invert()
    shade.scale.y=.69+low*1.3
    const bend=-(.125*run+.215*rush+.18*treat+.24*reach+.21*launch)*upright-.16*duck-.15*land
    spine.rotation.set(.48*bend+.044*low,-.5*heading-.09*swing,0)
    ribs.rotation.set(.52*bend+.11*hit,-.5*heading-(.09+.105*rush)*swing*(1-ads)+.21*toss+.12*treat,
      .093*low*phase)
    neck.rotation.set(.42*low-.3*bend,.19*swing-.04*turn,0)
    head.rotation.y=-.55*ribs.rotation.y-.2*treat-.2*heading
    head.rotation.x=-.53*treat-.24*reach+p.pitch*.56+low*.82-bend*.37
    const [height,cant,reachZ,release]=carry[p.slot]
    const pump=Math.sin(tau*(stride+.045))*run*(1-air)
    grip.position.set(.151-.074*ads+low*(.065+.05*ads),height+(.488-height)*ads-.092*run*(1-ads)+.021*swing+low*.15,-(human?.224:.273)+.08*kick+.051*swing+low*.332)
    grip.rotation.set(p.pitch-bend+low*1.37+.14*kick-.23*run*upright*(1-ads),cant*(1-ads)+.27*drive,-.08)
    grip.position.y-=.09*rush+.18*swap+.1*toss
    grip.position.x+=.06*drive*swing+.042*drive
    grip.position.z+=.087*drive*pump
    grip.rotation.z+=drive*(.35+.15*swing)
    grip.rotation.x-=.36*rush+.63*swap
    grip.rotation.y+=.18*drive
    grip.position.x+=load*.077
    grip.position.y+=load*.074
    grip.rotation.x+=.63*load-.13*rack
    grip.rotation.y+=.39*load
    grip.rotation.z-=.94*load
    head.rotation.x-=.28*load
    ribs.rotation.x+=kick*.038
    grip.visible=treat<.32
    kit.visible=treat>.05
    kit.scale.setScalar(treat)
    kit.position.set(-.27+.16*treat,.11+.24*treat+.038*Math.sin(wind),.31-.78*treat)
    kit.rotation.z=.29*Math.cos(wind)
    wrap.visible=treat>.65&&progress>.19
    const sy=Math.sin(p.yaw),cy=Math.cos(p.yaw)
    for(const limb of limbs){
      const {side,thigh,shin,foot,upper,lower,palm,shoulder}=limb
      const step=swing*side
      const t=(stride+(side<0?.5:0))%1
      const stance=.42-.174*rush+.08*duck
      const u=Math.max(0,(t-stance)/(1-stance))
      const lift=Math.sin(Math.PI*u)*(run+spin*.35)
      const extent=Math.min(.405,speed*stance/(2*cadence))
      const offset=t<stance?1-2*t/stance:-Math.cos(Math.PI*u)-.28*rush*Math.sin(tau*u)
      const travel=extent*offset*(1-air)
      const width=side*(.129+.056*duck+.06*Math.abs(lean))
      ankle.set(width+strafe*travel,.085+lift*(.128+.187*rush)+.012*duck,
        -forward*travel+.035*side+.14*duck)
      // Hold a planted boot in world space during the supporting phase.
      const support=t<stance&&alive&&p.y<.01&&low<.015&&air<.1
      if(support&&limb.lock){
        const dx=limb.world.x-p.x,dz=limb.world.z-p.z
        if(dx*dx+dz*dz<.39)ankle.set(dx*cy+dz*sy,.085,dz*cy-dx*sy)
        else limb.lock=false
      }
      if(!support||!limb.lock){
        limb.world.set(p.x+ankle.x*cy-ankle.z*sy,0,p.z+ankle.x*sy+ankle.z*cy)
        limb.toe=p.yaw
      }
      limb.lock=support&&(run>.09||spin>.08)
      const ascending=T.MathUtils.clamp(.5+(p.y-lastY)/Math.max(.001,dt)*.12,0,1)
      ankle.lerp(local.set(width,.15+ascending*(side>0?.29:.12),side>0?-.23:.32),air)
      ankle.lerp(local.set(.73,.17,side*.16),fall)
      ankle.sub(hips.position).applyQuaternion(inverseHip).sub(thigh.position)
      const crawl=Math.max(0,step)
      ankle.lerp(local.set(side*(.097+.203*crawl),-.838+.315*crawl,.1+.086*crawl),low)
      solve(thigh,shin,ankle,side*(.17+.4*duck+2*low),.1,-1+.97*low,.44,.43)
      boot.copy(hips.quaternion).multiply(thigh.quaternion).multiply(shin.quaternion).invert()
      const roll=wrapAngle(p.yaw-limb.toe)
      foot.quaternion.setFromEuler(angles.set(-lift*(.35+.63*rush)-.48*air-.44*low,
        roll-side*(.085+.25*low),side*.67*low,'YXZ')).premultiply(boot)
      // Solve elbow position in chest space with the wrist fixed to the grip.
      if(human)shoulder.set(side*.208,.422,.05)
      const wrist=human?.085:0
      hand.set(0,wrist-(side<0&&handle.visible?.128:.075),side===1?.02:handle.visible?handle.position.z:-reachZ).applyQuaternion(grip.quaternion).add(grip.position)
      if(side<0){
        hand.lerp(anchor.set(.063,.31,-.4),treat)
        hand.lerp(anchor.set(-.24,.61,-.59),toss)
      }else{
        hand.lerp(anchor.set(-.112,.32+.059*Math.sin(wind),-.44+.055*Math.cos(wind)),treat)
        hand.lerp(anchor.set(.21,-.13,-.26),reach)
      }
      // Release the support hand and pump the arm opposite the driving knee.
      if(side<0)hand.lerp(anchor.set(-.305,.126+.15*Math.max(0,-pump),-.088+.38*pump),drive*release*(1-treat))
      if(side<0&&low)hand.lerp(anchor.set(-.24,.43-.21*step,-.17),low*run*(1-ads)*(1-treat))
      if(side<0&&load){
        anchor.copy(mag.position)
        if(rack)anchor.lerp(bolt.position,rack)
        hand.lerp(anchor.applyQuaternion(grip.quaternion).add(grip.position),load)
      }
      hand.sub(shoulder)
      solve(upper,lower,hand,side*(.43+.69*low+.62*treat+.32*rush),-1+.76*low,.18+.3*low*step,human?.287:.32,human?.27:.294)
      palm.quaternion.copy(upper.quaternion).multiply(lower.quaternion).invert().multiply(grip.quaternion)
      palm.rotateX(.24-.9*low)
    }
    if(human&&!detailed){
      detailed=outfit(root,bones,style%4,grip,limbs,performance,straighten)
      skin?.removeFromParent()
      skeleton?.dispose()
      skeleton=null
    }
    detailed?.detail(fast,distant)
    if(detailed)detailed.animate(p,dt,speed,forward,lean,duck,air,low,fall,land,load,drive,treat,handle,time,toss,mag)
    else{
      performance.update(p,dt,time,speed,forward,duck,low,fall,load,treat,toss)
      straighten(low,fall,duck,run,drive,treat,air)
    }
    lastY=p.y
  }
  return {root,update,shoot(i,mods){performance.fire();kick=guns[i].kick*(mods&2?.7:1);flashTime=mods&1?0:.052},dispose(){scene.remove(root);skeleton?.dispose();detailed?.dispose();shade.geometry.dispose();shade.material.dispose()}}
}

export function shoulderCamera(camera){
  const eye=new T.Vector3(),offset=new T.Vector3(),forward=new T.Vector3(),target=new T.Vector3()
  let zoom=0,pace=0,height=0,lastId,travel=0,impulse=0,arm=0
  return (p,view,walls,dt,players=[])=>{
    zoom=T.MathUtils.damp(zoom,view.aim&&!p.reload?1:0,18,dt)
    const {yaw,pitch}=view
    const c=Math.cos(yaw),s=Math.sin(yaw)
    eye.copy(eyePoint(p))
    if(lastId!==p.id||p.resetCamera){
      lastId=p.id;arm=4;impulse=pace=zoom=travel=0;height=eye.y
      p.resetCamera=false
    }
    height=T.MathUtils.damp(height,eye.y,p.y>0?25:16,dt)
    impulse=T.MathUtils.damp(impulse,0,16,dt)+(p.cameraKick||0)
    p.cameraKick=0
    travel+=dt*Math.hypot(p.vx||0,p.vz||0)*3.55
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
    const sway=(1-zoom)*(p.moving&&p.y<.01?1:0)
    offset.y+=T.MathUtils.clamp(height-eye.y,-.24,.24)+.016*sway*Math.cos(travel)+.046*impulse
    offset.addScaledVector(forward,-.103*impulse)
    let dist=offset.length(),focus=160
    offset.normalize()
    function clip(b){
      dist=Math.min(dist,ray(eye,offset,b)-.16)
      focus=Math.min(focus,ray(eye,forward,b))
    }
    terrain.forEach(clip)
    for(const wall of walls)wall.parts.forEach(clip)
    for(const q of players)if(q.id!==p.id&&q.hp&&(!p.team||p.team!==q.team)){
      focus=Math.min(focus,...hitDistances(q,eye,forward))
    }
    // Retract immediately at obstructions and ease back out after clearing them.
    arm=Math.max(0,Math.min(dist,T.MathUtils.damp(arm,dist,14,dt)))
    camera.position.copy(eye).addScaledVector(offset,arm)
    camera.position.y=Math.max(.16,camera.position.y)
    camera.lookAt(target.copy(eye).addScaledVector(forward,Math.max(.2,focus)))
    pace=T.MathUtils.damp(pace,p.sprint&&p.moving&&!view.aim?1:0,7,dt)
    camera.fov=70+4*pace-zoom*26+.82*impulse
    camera.updateProjectionMatrix()
    return arm>.65
  }
}

// Packed pose samples in little-endian Int16 format.
function captureBank(){
  return {
  "jump": "9Dvf7IAoGeOO+3Aghe04DnPUggN2d/Lk9/8BARl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8WQmMMt/spXOI584AmQChfTz9dwHOAux/plHICLjhZF3ERAAAAADza2/g4Gnu7lM+5fv4BRQGpH+b3Vf/7/5He00Xx+3f90N8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv5DvJ7IkoOOOH+4ggme1lDS7UGwN4d4HkHwA0Af98vO3w/9wArn6z/1kIOP+4fxsFoxgf9QZ9kAqgMlTtlXPF5n8BXQB5fZL9fAG7Au5/wFFiCeHinF0gRQAAAAC4a7Lg02kf75k+g/3uBYcGqn+33Jz/pP4Ge7AXKO6x9zt8WEN4K5wsQln4YAAAAACLU/7gBc8JFFdwyTuW7HAoeOOF+6Agt+0qDJjTgQJmd+HjTgBnAdt83e0AAN4As37g/2sIh/+3f1MFGBlU9gZ9fgzXMhPuanOP5fwC3P8yfQ/+gAGKAvJ/LlEqCqfjQl5ARgAAAAD+aq3hZ2rq7go+QAD0BR4HqH8l2yoAQP6PetMXl+7H90Z8ekNGK68sOFkuYQAAAABMU4ngbNCkEg1xmTtF7C4o0uOA+7Ig2u1VCsDSfQFFdyLjUgCdAa98Gu4KANwAu34rAI8I9f+1fxYG/xkX+O18dw8lM1jvHHPq4wAFKf/FfJv+ggEjAvV/+k8lCzDkVF8ESAAAAADQaUvjYmtj7vc8ywQXBgwIgX9X2GYBkf2pebkXl+4/90F8kEMRK+YsJVl4YQAAAAD1UjLgB9KbEO9xOjv66xEobeSO++AgFO7IB6vRAwAPd0LiRgDyAXl8ae4WAOEAxn4pAa4INACxfzwHIxsA+rt84BOPM7Pwb3IH4Y8F4/4PfKX/KQLDAfZ/pk4wDG3kX2B6SgAAAAAYaEzlZGxN7cE7bgvJBj8J934x1AADpfwueMAX7e3C9Qt8t0ONKkktFVkFYgAAAABPUkrgntM9DulyeTrM6zkoVeW9+zghcu7IBE7QfP6rdjbhewA4AjZ8v+4xAO4A0n5AA7wIIgCnfyMIEhwc/I18MBr8M9Hw+XDE2lkF1P5Wep8BaQKqAfN/g00oDVTkI2GITQAAAADXZYjnOm2Y6546cxPxB0YK130Iz6MDAvwidhUY2O039et7AESKKYktN1nxYgAAAAAxUbrgWdWjC/lzODme6zooSeby+38h1O7RAZfOIv0Gdgbg7ABNAul7GO9gAPwA3n4/BscIJACKf+kI9xwY/ld8FiFLNJHv1G5j0gcFvP56dxEFdQN0AtJ/+UsdDhPkJGLPUAAAAABCYx7q+22z6Yg5uBvxCPMKJ3xdyZEDrPucc+YY0e6j9gN8IkR+KHYtoVnpYwAAAAD/T2jhRdeyCBh1ijd4690n8uYk/IohCe94/7DMp/stddDeXgF9ApV7eu+VABAB6n4dCb0IfwBef2sKih25/xp8TCeNNG3uemwdysIE1f7+c9oJWAYuA2p/8UnADt7jh2OHUwAAAAD7YPzsnm5B6MA45CPNCdEL5XkQwusDU/vXbzocxfBS9oh71UO2J+wselqeZAAAAAAcT1viSNmcBTV2lzWv64onK+eG/IIhBO87/uHKG/pJdFzd7QHsAip74O/VADEB935PC3EIsgA2f+kLeh0VAfp71ywBNSPt3GmrwdsEPv+ub7QNRwlwA99+mkhDDufjl2TiVAAAAADMX83v8W7Q5844NSuNCtYMVHdduqEENfsva34f9/L09fZ6KkOkJtUr9ls2ZQAAAABZToXjbNvaAkR3lDNP7FEnCech/X4h2u43/ljJDPmDc1DbmwIzA416LvAfAVQBAH8KDfsHdgATf0kN6BxZAvR7rjClNWzrfmcfukAFu/8aa20R0ApxA0t+CEi5DIPkX2UiVQAAAACTX8fyH2+t6JM5zzAoC9kN+nRes38FH/tAZkEi5vSF9WB6QEIUJZkq1F3hZQAAAAB7TeLk5d2CAFl4rDHm7Lomt+ax/Vcho+7T/hjIw/jncjfZNgPCAud5Z/BiAV0BBn9MDpcHSQD3fj8OShxgA/d7TjMJNi3piGWis3YF/P+SZt8UlQuwA7F93EYwC7Plr2YxVQAAAACGXzH2g2+D6jg6yDR/C3UOInOFrTkG6PqLYbskLfau9cd5FkG7IwcqaV9zZgAAAAC5THHmWeBw/lh5DzBM7cglQuYW/vsgXO6p/wbHAPllctfX5AO/AXR5n/CcAT0BDH/zDlYHcwDnfpIOzxsmBAN8CTUDNt7mGmSfrmkFAwClYpgXWgxDBB59JEUaCkXnWGghVQAAAACUX7f4v2+B7NY6cze+C3wO13H3qMYGuPpzXcAmnfZt9j95pD8OI08qgWDCZgAAAABPTNrnsOFC/fR5+y6g7fYkt+VW/oMgCO69AA/Gn/nycYnX3AS2AFR52vDZAQgBE38hDy0HjwDkfngOqRujBAp8hDW8Nb7kcGN3qz4F9v/1X1kZEQ0LBax8IERkCQ3pe2mRVAAAAAAUYK34UG8G7h88fjgoDLoNYXH0pS4HvfqGWksoH/bM9854Gz4CI74qVGHWZgAAAAAzTI7ocuGP/Ql6sy7U7XokMOVb/hsgw+0DAkvFl/qWcVjY2QX4/455F/EMAtMAGn8FDx8HRwDofjwO9RuFBAF8SzSANQ7jvWNxqhgF7v8PXzkaYg3VBWx8E0QaCZzq3WmIUwAAAAD6YP/2k24E74g9dDecDGMM/nHfpFMHFPtxWTQpB/Wm+YN4Ej2SI+MqtmGvZgAAAABoTGTogeC4/sh5Vi+r7Rwk/eQI/uQfs+0sA5/EwftDcTPaqQZl/xl6cvEqAp4AJH+QDigHpv/2fsANoRzeA+57hTGNNRDi02TPq/sEzv9GYPsZeA2gBm18ukOPCXjrOGo1UwAAAABBYR32S24w7/M9lzTfDMAKenMHphsHw/uoWgYpJPRk+5J4AT24JFQrImFVZgAAAADhTAnohN9m/3V56zBE7dgjNeWM/fMf3O3uA+LD7/zjcP7cmAfc/t96AfJEAmMANH+pDTMHsv4Nf18MgB3xAuV7fS0ANhrifGb4r/MEYf/CYzsYtg16B7R81UKGCtPrwmodVAAAAAB5YGL2Tm4p7q49JDDyDJIJf3USqoUGiPySXvomB/Wz+k15zz3eJXwsp18CZgAAAABOTQLo991M/wd5WDMb7Q8kj+VD/UwgHO5DBA/D/v11cGTg+gh3/rF7vvJlAigASH+eDCMHkv0lfxEKJx4RAvd7OijHNnTjo2hot/gExP5KacQUTA40CDd980IbC0HstWoUVQAAAACgX2P25m2D7Oc9TSqVDBcJzXdmsYoFJ/3TZJAio/fw97B67j5BJh0u+10GZgAAAABKTSTop9uC/2F4ejY77eUk8uU8/dMgVe5DBDnC6/4DcNrjdgpA/mh8jfN5Av7/XX/8C/gGkPwxf00HZx5vARt8QyECOErmImsVw+0EWf5ycHkPkA44CPN9pkQ/C/vsvml3VQAAAABHX9T1EG1H6+I+jCIpC9wIanrMvFQDIf7dbPgcpPsv90h88j/oJekvhlwfZgAAAAAoTfbooNmXAOl3VTp07fUlVuZj/RYhYu4CBG3BqP+UbwzniwtF/v58UfR5Avf/b38mDNMG//srf/0DcB4TAUB8hBn3OGnqom0w01sF8f3Bd90Dig70Awt/80ZRC7rtVmhsVQAAAABRX3r0AGw863RAhxdnCZEIK331zs0A2/43dlgUZP+F+CR+7j+kJb8xrFsKZgAAAABFTQTrqth+A+13nz667bwmkeaP/a0gQ+6YA4jABQAXb4HqpAy2/oh9CPWfAhkAf38HDc4GPPwXf8r/Rh5eAVp8mhDyN/DuoXC75woE1f6afaHuQQ+K/+N9wkhcC+3tHWc3VQAAAACBXx3xpGoB7D9CkQuCCZsJwH745W8Bm/9PfesCf/zw6ip+Pj55JiQzuFsHZgAAAABITensM9jZCNB3REIL7n4nseZt/SsgPO4RA16/BwBvbmnuNQ47//p9wvXnAjcAjH+5DfIGUP0Jf7f77B1zAll8FA74NKnvgXJI7N0CXP9ufvzmyBCl/Fp80EpFC7XtmmW1VAAAAADzX+brlGgv7C5E5gYvCy4K6X4976AB7gDgfg/4oPND4V978zwYKKYyKlz9ZQAAAABVTXftNddgDSV32kVt7monueZo/XYfPO49A7K+RAAIbqzvtw/j/vd9EvZKAykAkH8zDeMG5v0bf6H6OB3EA3F8BA02MQruDnRF6LsCyP++fVTiag/0/Yh7kErKCm7tymVNVQAAAABtX5vpfGeq7ENFTAgPCtsIBX/U5iACsgB5fTH50+404dp6ATt7KeQwwV2HZgAAAACeTO/tk9gcD3h3XkjC7kkn3eZ8/SsfVO6yBBm/HAE2buns6w/b/Yp9nPVpA/f/hn/5C7kGlP07f/z78hw+BYB8vhDJKqjruHWf04v/oAANeHLpgQte/3Z94klECiLtSWY7VgAAAACWXpnpdmcc7WxFAw/GAwUJu37H0h0D0/6xd+345vPK4ZV78jm3KecuUF8dZwAAAADUSzzu99prDl146Und7lon/uaA/Vgfee4HBoK/9ABjbgDpgA99/e180PRdA9r/dX/iCtwGdv1Sfwj9rh0yBlB8tBinJD3se3aMwOf+TQEkbyHvwAf0AKN+20kiCgntTWadVgAAAAA8XqLpnmf27ClFIRgZAEULMX0KwEYDPP3Ibqz3PfVz4wZ8WTpRKQsuqF9lZwAAAABxS43tpttNDZh4E0u+7kInDOeK/acfj+4HBlG/fP9HblPmVA/L/W58O/RlA+f/aH8BCg4Hbf1hfwb+uB5JBwZ8YSP2IbTtzXSatV0A5/8maGTy2wNOAjB/iUlfCinth2bjVgAAAAD7XTzqDGiK7JZEwCPF/HEOAXrpsogC9/wZZkD0jvID5gx8KDurKLkuHF+BZwAAAABLS5TsGdt3DF14p0ui7kgnIOeN/RogtO6KBUW/8/1Dbpfk9g40/hx82vNiAwYAX39cCRcH6vxqf2r/oh9pCLx7Cy1RIDHvInItsIn/CAANZF7zPQGXAlZ/jEmpCr/tmWYGVwAAAADbXfnqfmhY7BREei7f+ScR23VGqysASQDvXxHva/Mn6Ph7XjzVJ10vYV6PZwAAAAA3S3PrudpLCy14x0uE7g0nE+eM/Togzu46Ba2/Wv2AbkrjVA76/eN7jPNNAwgAWH/lCAoHSvxvf7YAPiAWCYd76THmHqjwsnCnr6X9kQGXYy7zngAKBEh/EEnwCkvuAmcrVwAAAAC5XWXr2mhe7KlD/TM5+CcTHnNTqP39kwQcXfXqXPfl6QB81Tx5J28vM16yZwAAAAAIS0vqx9phChN4t0tm7mQm0+aR/ekfxO7fBOm/bP2nbm3i6g09/bh7T/NFA+j/Un+JCP8G7vtzf38BnSB8CWV7tjFZHufxGXGis0T9lwGqZgPzTQEJBi9/wUcqC9Hu/WdlVwAAAACDXSLrz2hT7KJDGTQB+PwT6XLaqEn9LgWOXYHqlPf86iB8MzypJ1Yvk17qZwAAAAC6Sj/peNoaCs53Qks+7polkeaY/XMfpe5gBLq/hf2Sbkfiyw29/K97NvNOA8n/T387CPoGxvt3f9IB4SDPCUt7Qy5ZHhjzsXKXu1r97gEgbF3yOQT5B/J+LUZ4CzHvFmm5VwAAAAA0XYDqemgT7OFDuTCq+LQTeXQ2rA79RQSeYHPt8vQY7JR8OTsUKGEv/l4baAAAAAB1Sofoo9k+CmR3Lkr47dAkdeaU/QMfje7cA1+/d/1hbtvi4w2z/M97RPNgA7//UH/uB/AGovt8f+4BCyEPCjp7wCiFHhf003SexsT8VQJXckfxlwdhCn5+W0QQDGnvQGpZWAAAAACcXETqYGjh6+hDwCtX+fYSl3basZ78XQNAZU7xjvMX7R19SzqcKLovK185aAAAAABMSkToAtlpCh93bUiM7QAkgeZ6/ZgeiO5EA/2+lP0tbtvjLw6r/AJ8avN2A7f/U3+zB+AGYft+f+QBNCFNCit72SHcH5P0tHaR0wP9DQH9dyHvawroC+N9N0INDYnvgGtKWQAAAAC0W3jqpGjK64dD5yVq+f8RvXiLucz7jwK+atL0DfPC7YZ9eDlaKVkwCV9HaAAAAAA3SjXovtiICgN3Bkbz7CcjuOZC/Twemu5tAoS+Gf7ubQrlkA44/Dd8nvOJA5v/WH+XB9MGAPt9f7MBgSGjCg97+BofI1j0hXdw3x4AmP7Ge8/rYgzfClB9vz99Dnzvy2yNWgAAAAB1WuPqH2lo68tC8x9X+YIQqHoAw//6xgFlcFj5HvJI7tJ9+jg9Ktswrl5FaAAAAAA7ShjoedggCu9240JC7HciIOf4/AYeye45AbK92/53bUjmEQ92+2R83fOfA3D/XX/DB9MGt/p3f1UB3CHsCvF6OxdTJ+vz9HbD5GIEUPzufJPq8Q0xCCV9ZT0oEPHu0m0OXAAAAADuWCDrlmla6s1BDRsa+xkONXwTzfT6agBRdSIAK/RD7jR++TgEK7gwZ15SaAAAAAApSqDnGtgICc526T6h630iweee/CIeCe/D/4C8ov69bGTntA/F+4x8FfS9A3L/YX9kCAIHAfttf4oBNiIEC9V6KBZKK/PzyHVO5ZUEKfsAfV3xRhEvB8V9ojzrES/u2m1wXQAAAAB4V1fqeWnU6DRBSBl6/h0M4Hzd1C3/a/15eAkJXfak70F+yjmSKxMw/F05aAAAAABLSnfng9fyB6Z2kTpV6y0jFehh/Jge9O6b/j28OfyCbHPnqQ/j/Z58GvTIA8//Yn/UCF0HLvxrf+sDRCLIC7J6uxyxLhnz73Jv1rwDH/vmeOgI3xB4CEd+ED68Ev3t4WxPXQAAAACcV3bqcGn26FlBzR2BA7ML4HvZ0RoEY/xCd4ATXvaz9bZ9RDuGK2Yw6VxVZwAAAACISyrpZtd/B/t26jac6xMkwOeC/Isflu4x/mO+a/mvbUHlRg5e/1l8vPOIAxoAW3/YCJQHjv1wfyMHtiGkDYJ6qSanMSjwUm6RxKABcP1RcckRCQ2rCbV9w0C1Ecvum2s9WwAAAADDWV7tdmps62ZBWijCCAQNc3h8wDYHjvvMbkceD/U495F7bD3nKcQxhlsAZgAAAABRTSjrldhjBs53UTQL7BIlhefi/NMghO6H/vjBHvirby3hXQwf/5t78fIkAxUASX8aCYUHGf5vfyYJ5CAYD256ES38MsjuB2uyunkBnf6Wa6oVugnDBpd9h0NiEJ3vO2pRWQAAAACtW6jwyGt87bVAbS6DCh0P2XV+tXMIk/mHZ0wiHPSM9l96/T8WJ40ylFpQZQAAAAA3TpDrZNrfA4942TIz7BMm8eca/QUi6u6y/uTEW/cwcRPdngrh/qx6IvLIAhUANX9xCW8H4P1pf3YKqyChD1F6BTGIM2Xu8mj+tQcCGP9naL8WuQdqA6x9okUyECDw+Wg0WQAAAADKWwTyP2yJ7UFAhjLOCZ4QAXRdr0QI7fjNYlYih/Nl9kt6q0KsJNUxDVpfZQAAAAAkTuzquNvZAOp4KTL/6/sm+uj+/P8inu8M/j/GdPbOcR7agglm/+N5k/GLAjsAJ3+eCXMHjv1kf14LEiHMDxt6zzPKM63uhGc4tH0CSf8dZ3YW6AY2AdB96EYwEefv7GfQWgAAAAAyWsTx62uF6yNA8jSbCUoR13JIrUUI6fgQYd0iVfNP9Qh6b0VkIzEwXVmvZQAAAAC8TRLq+tsZ/tR46zHi67An6+nZ/MojTvAH/a7GpfXucSTYRwkJAEZ5MvF7Al8AHH+WCWQHnv1lf4kL9yAAEBd6BTbFM3nvhWbps3oC8f7iZpMVGgdFAPZ9wkfTETrvH2dFXAAAAAC0WHry/GvC6Zc/Gjd6CUAR1nGZrAMIAPmBYPoiKPOK9QB6w0eIIhIvdFjmZQAAAABzTcfpT9zk+9J48DH/6zMoU+rQ/G8kyPAs/NrGN/Xzcd3WsAlgANB49vCKAmoAFH9NCSgH1P1vfz8LJyAtEFB6hzczM2jwJmZrtO4BQv5CZ3sU8Ae3ABd+eUhyEXXujmZ0XAAAAACEWFL1Fm3Y6UQ+ojgdCfIQKHGVrLsH1/iAYGkiG/Mv9jZ6eUmlIdsugVfnZQAAAAByTSbqsN0Z+jZ5EjIS7Kwoi+rB/OckF/Gh+/LGLvX6cTfWIgqiAI142fCYAnAAEX/eCOIG4/17f9sKaR8VEI16bTiCMvTwFWYftZUBZf3DZ2wTfwgrATh+SEkIEZDt5GUSXAAAAADpWBn4QG576tY8NjmZCGwQ/HALrV4Ht/jrYDgiTPMG91l6v0ojIeAumlbPZQAAAACSTZjqMN8N+aZ5PzID7Dgp1Oqk/DUlS/GF+yDHd/UXchnWSwrkAH94zPCXAnkAD3+ECK0G2f2Ef2IK/h6ND8R6jDgsMubwLGbftZIBzPxHaIwSTQhbAV1+Y0ofEZrs5WTBWwAAAAA8Wbb4pG4u6hk8+Dj2B+IPO3GrrQQHi/h2YUEiePPl92t6tEsdIZ0u61W9ZQAAAACqTXDqm9/x+Lt5hzLk69QpDut6/Gola/EC/KjH+/VrcmLW9wkpAZ94tPB4AoQADX9CCJEG3P2Kf+kJpx5vDgd7qTcfMoHwn2butu4Bj/wCaboRYwdWAYl+5Et6Eczri2NCWwAAAAC+WRr3UG4L6Q88tjdjB44P8HF3rtgGSfgfYi0iO/OA+HR6gUxtIdUtglWZZQAAAADZTWLp7t5d+WF59TLC604qD+tE/Igld/H//IPIrvbscgLXLQljAeV4kPA8AooACX/tB4wG7/2Qf5MJSx7tDFB74DUhMhrwgmeCuHMChPwUatEQMgZIAbp+S02+ES3rSGJvWgAAAACTWsz0xG3M5zA8WzU8B0YPHHOnr+0GJPgUYwciV/Ki+Gh6M030IawsSVVOZQAAAAA6TsTn1t2l+cd4njOq64QqwOoR/HwlXvE6/nXJgPd2c/3XNgiRAUp5bPD2AY4ABn9VB5IG+P2Zf08J5h1DC5d7VzMfMu3vxGjmuuwCe/yka6UPHgVSAex+LE6yEanqe2FMWQAAAACyW+fyaW0I5yM8+jGMB8kOqHSfsSwHQfiiZL0h7fBm+E56fE2SIrMrSVXwZAAAAACzThjm1Nzp+Sd4iDS264AqIeoG/DklEvGA/1LKXfjwc03Zdge+AcN5SvDAAZIAA399Bo4G5f2kf+cIWR2HCeZ7HDArMgjwSGpIvmgDZPy4bSMOJQR1ASJ/oE4fESbqG2HUVwAAAAAaXXfxTG3v5vg70S37ByoOZnaTtPoG0/jsZigh3O8I+E56/EwHI2UrtVWwZAAAAAAET6nk59vU+pp3pjXj61UqXOkk/MgkpPDDAB3LP/lbdMXa+gboAT96IvCfAZsA/n6eBYQGwf2vf0AImRy8Bz58PSxYMlbw6mupwgUEUPw0cEYMFgOCAVt/zE41EJnpAGFKVgAAAACIXiTwPG0n59c7DikwCJoNL3iRuJsGZPnLaSYgAO/c93J6yEtPI7QrgFadZAAAAAAdT5Pj39p8/Bh34zb26wUqoug4/DYkLvAMAuTLKfq+dD3cbgYDArZ67O99AaUA+H7OBIwGwf23f3cH0hvOBZN8wye7MqLwgW3ox3gEhvzoctgJ6gHTAZZ/pE6TDwvpGWH+VAAAAACzX6LuGG1d58Q71CMbCDIN5XlkvToGyfnwbM0eSu6X9616TkraI08sP1d9ZAAAAABGT9/iqNmV/pV2HjjP65gp8ucc/I4jsu9lA6DMHfsUdbbdmwUJAit7re9KAa8A8H7qA7kGDP6+f7sGKxugA9d82CJbM8Hw5W6yzW0EI/2TdcsGxQCuAsh/S055D5DoSGG9UwAAAADMYLfszWy059o7Sh7qB9kMcHu1wu0FFfoNcD0dne0r9+1650j9JO0spFcQZAAAAADPT3jiMtgGAQB2PDmc6zQpOOfo++ciM+/XBFXNH/xfdTHfqAQBAp17bu8OAbUA6X7zAvsGeP7CfxMGpBpLAQl9vR3fM9LwJXDA02oEvP3/d9MD1f9+A+N/Ok5uDyroP2EWUgAAAAA0Yl7qQGxQ6Es8kRjBB0oMxXwpyJYFivrocsEb5uxD9yt7vEdnJlEty1doYwAAAACfUCPiada7Az91KTqW6/0odubE+2Eiw+5iBiDORf2sdZrg2QPlAQJ8MO/XALUA4X4OAjYHt/7Ef28FKBoH/yt9vRguNNvwN3Gb2eoDbf4GesoBxv9QA/B/vk72DrbnymD3TwAAAADwY9LnbWsE6RA90RKZB3UL2n1mzToFJftZdXoaKeyz91172kaLJ1wt+1fHYgAAAABlUa7ha9R2Bkh04DrR6/8op+W/+wAiZe77ByPPh/4FdtzhKwOuAVd88u6nALEA2X5MAV8HvP7Ef+UEpBne/EN9JhQvNKjwGHLb3kYDAv+UexQADAAvA/R/4E/aDQ7n219BTQAAAAAMZmPljWr86fA9Qw1QB4EKqX4i0hQEFfxbd08ZUOzu96Z7KkZFKCUtUFhOYgAAAAD3UQ3hjNJdCTNzYTse7PUo5eTG+6chF+6MCVbQxf9ndvLidwJuAZ58te54AK8A0X6uAIYHu/7Df5gEIBnG+k99MBD2Mz3wxHIx478CeP+tfLn+QAAaA/N/2FCXDFHmBF+vSgAAAADyZ17jxmn56rU+MwjoBocJMH8l1qIC+vzjeFsY0ewS+O17e0XYKOEsulj1YQAAAABhUpDg6dAWDCZytTtq7NwoPOTI+0sh3O33Co/R6QDDds/jvQE4AdV8eO5NALIAyX5BALcHyf7Bf48EwBjT+Ep9NA2qM4rvL3Me5joC4/9UfbL9agAFA+9/g1FoC5LlZF5+SAAAAAB8aeLhOmkW7Eo/5wOLBo0Ie39J2VwBrP33ebMXN+0r+B98vER5KaksIFmxYQAAAACyUmvgv8+yDlFx4juq7MEovuPA+/Mgte0mDKXS7AENd2fkFgERAfl8O+4oALkAwH4EAO8H3f6+f7IEmRgt9zV9TgtfM53uYnOE57YBQACefSD9mQDuAu1/51FtCs/k813XRgAAAACaauzg9mg+7aA/mQBPBpQHnH9p218ANv6jekgXdO0v+D18A0QuKoQsa1l6YQAAAADzUqDgIM8YEcVw9TvV7KsoaOOv+6wgnu0TDYLTugJEd8LkiwD7AA59A+4JAMMAuH7f/yQI7f67f+EEmhjm9Rp9MAoSM8TtfXP550UBfAC2ffb83wDdAux/DlKwCfrjpV22RQAAAABYa2Dg9Gg67qY/P/4yBr8Gp3+03Ln/nf4Few4Xju0c+Ep8eEPaKmwsj1lHYQAAAAAvU/ngzM4GE2pw+zvm7JUoMeOb+38gju3CDR3UQANmd/HkJgD3ABl91+3z/80Asn64/0kI/P64fwgFoBj+9AR9jwnCMjbtl3P35/YAkgC2fQD9NAHXAut//FEoCfnidV0ERQAAAADLazHgO2nS7kI/tPwcBjoGp39s3WX/3f46ewsXoO0B+Ex8NENVK2IsjFkTYQAAAABrUzbhgM4yFCRw9Dvf7IAoGeOO+3Aghe04DnPUggN2d/Lk9/8BARl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8WQmMMt/spXOI584AmQChfTz9dwHOAux/plHICLjhZF3ERAAAAADza2/g4Gnu7lM+5fv4BRQGpH+b3Vf/7/5He00Xx+3f90N8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv",
  "down": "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",
  "duck": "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",
  "sneak": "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",
  "low": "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",
  "crawl": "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",
  "drop": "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",
  "raise": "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",
  "aim": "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",
  "shot": "8DsZ7VooBuOO+3Aghe01DnTUiwN3d/Lk9//4ABl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8mQmCMsLsoHMZ590AjQCLfT/9dQHQAux/p1HJCLfhYl2gRAAAAAAKbGbcvmSQ81xF7vv2BQ4GpX+I3Vn/7f5Ce1gXx+3d90F8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv7TsS7bEnS+On+9UfoO1kDizUigNXdxzlw/+9ACJ9y+3f/8QAsH6v/6QIZ/+zf1IEGhl69Od8TwlwMqzsqnMF5zEBeQCGfVj9dQH4Aux/AVC8CcTjV197RwAAAAAsaunbX2N68t5G0PvnBf4Fpn9m3br/Nf85e24Xwe3F9zp8fUHqK7wsWlquYQAAAAC2Ul3ii85ZFHJw7zsH7fwmcOO6+2wf0e0RDxbUbQM6d0Hlh/+DACp91+3U/7MAsn5MAKUIc/+zfygDFhmT9PN8RQhcMsPsynPA52IBcACqfen8dQEbA+l/sE7ECmLmDGGhSQAAAACyaMPa4WGC8SRIS/u6BWEGnn853REA4v4se5YXwO0Z+Dh8aEAPLFAtxVp3YgAAAADGUdjhRs4/FDRw8Dsa7csmTOPK+3cf4u2pD3fUVANLd0Tla/9XACt91u3Q/6kAsn6zAGsINv+2f9QCoxiZ9Ax9gwdQMuvs43Oy6BcBfgDZfTL8dAEPA+R/uU7bCoTnTWGCSQAAAADHaB/acGFz8WZI7PqGBZgGmn/+3OX/kP4ae7EXv+1w+Dh8j0DJK6Eto1q2YgAAAAB6UXXg6M1GFKdv7TtN7U4nAePQ+9sfwe2yDxXVWwOCdyjlg/9HACV9ze3V/6oAsX6CADII+P65f5kDIBht9B19vQdQMvvs4nMM6XwAlQDqfb37cgHeAuJ/JFDoCXbm9l9jRwAAAAA8apzaPWJh8sBHCft5BXUGnn/Q3EL/YP4Me7MXwO2b+Dp8iUFjK2YtPlpAYgAAAAAIUuTf9c2DFHlv6ztn7fgn1uLG+zsgku03D1/VdQOsdwrlsf9fAB99w+3e/7UAr375/yYI5/66f6ME9xdE9Bh9nQhcMuvsynOV6CEAogDVfeb7cgG1AuR/hFHkCFvkT141RQAAAACra57beGNl88BGd/udBSkGpH/a3MD+bf4Oe5wXw+1/+D18c0I5K+Ys51mNYQAAAADdUlrgPs61FLJv7DtO7U8o3eKt+2Ugeu2jDhzViwOmd/vk2P+bABt9vu3k/8QArn6S/z0I+f65fzAFLBhD9Ah9WAlvMs/sr3PQ50kAnACvfXz8dAGyAuh/71GGCJjicV1QRAAAAAA9bFTcX2TO8+hF0fvUBfoFp38e3cb+pf4ie3oXxe03+EB850JaK4UssVkSYQAAAABsUwvhas6yFPdv7zsm7Voo+OKV+2ogfO1IDqbUkAOGd/Xk7v/ZABp9vO3n/9AArn53/1UIDP+3fzoFeBhf9Px8nQl9MsDsoXNC564AkACTfQr9dQHGAut/vVGoCMThVl1wRAAAAAApbILcvmS083FF8fv2BfkFpn9q3SD/3P45e14Xx+3290F8EUOIK2MsjFnpYAAAAACcU1rhXc6PFA5w8DsZ7VooBuOO+3Aghe01DnTUiwN3d/Lk9//4ABl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8mQmCMsPsoHMZ590AjQCLfT/9dQHQAux/p1HJCLfhYl2gRAAAAAAKbGbcvmSQ81xF7vv2BQ4GpX+I3Vn/7f5Ce1gXx+3d90F8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv",
  "duckShot": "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",
  "lowShot": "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",
  "change": "9Dvf7IAoGeOO+3Aghe04DnPUggN2d/Lk9/8BARl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8WQmMMt/spXOI584AmQChfTv9dwHOAux/plHICLjhZF3ERAAAAADza2/g4Gnu7lM+5fv4BRQGpH+b3Vf/7/5He00Xx+3f90N8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv9Dvf7OEnmeFY+/MfBuw1DnjUdgN4dwDl3//3ABx9w+3W/80Ar36E/2wIB/+2fxoFzxiQ9PB8TAmFMuvsq3OX59AAlACkfTr9egHcAux/LVHlBRnfJF2QPgAAAACpbxLmOm3180k83Pv0BR0GpH+h3VP/7v5Je1UXyu3j90J8CEOFLEkpkVqEXQAAAABjV1zjD9JhEoNy9TsY7T4nA+FI+18fyeoxDoXUWAN+dwvlx//bAB59ye3F/7sAsH6r/4sIJf+0fzcFBRnE9Ol8PQlqMhXtv3Ot59wAhQCofTX9hgHtAut/vU/cA3Xd5F0BPQAAAACFcPbp9W6a9fc63PvrBTgGo3+f3Vj/7f5Ie2MXwe3i9z58XUIZLTgmG1zUWgAAAAAtWt3lrtVXEMt09Tvs7WMmduHz+3QeSOouDqjUIQONdxHlvf+xACB9zO29/6IAsH4iAJ0Ibv+zf3gFuBgx9f98LAk6Mmnt43PK5/MAdACtfTH9kAH2Aut/2ExmAs/cFmDVQQAAAADDbVTs/m428go75vvYBXIGoX+R3Wv/6v5Ee3kXou3X9zV8MT9HLE8kcl+WWwAAAABpWQ/ps9gODs129DsQ704l7+FL/WQdI+opDkjVzwLJdyLl4v9yACR91u3V/38Asn7RAHMI4/+2fzIGAhfu9Vp9QAn2MevtE3Tl5wsBcgCyfSH9OgHNAux/w0lJAKPccWIYRwAAAABuarPu3mxM7Uw+8vusBbsGoH903XP/1v48e54XJ+3G9xp8oTrMKXQjtGMrXgAAAACvVsbsXtpsC0Z47jsX7/UjNuL0/i8cLOorDrLWbwJKeD3lFADx/yp95u3v/y4AtX5WATMItwC4f2EHTRQM99d9mwmLMZfuVHTq5yQBbwCzff38RABrAu9/sUZx/4Xd+WR5SgAAAAAYaNvxgGIk6OFM7PthBfUGoH9A3Wj/qP4te+AXBuy09997JzWgJnYj9WdFYQAAAAAxU6Tw/tpJCTR55Tv87Z4iBuNJAC8bheo9DoPYBQLleFzlHAAS/zB99+3z/7D/t361ARMI7gG2f70HqBGb+FF++wn6MGDvpnTq504BZACzfdP8A//1Ae9/j0JEAFXfVGhpTQAAAADuZR78KkxF4mZiwfsIBSkHn38N3Wn/dP4eezEYf+qd94x7NjAdJBgkAmsZZAAAAADET1X0iNo5CI155zvz7aog5OO1ABEb2OpPDm/ZmAExeZ/lOwAU/jt9CO7s/y7/uX5GAhcIDAOuf2gGTA9n+sp+1AmiMAXw5nQY6G4BgwC7fdP8e/6wAe9/Dz0D/9rhX2zBTgAAAADlZLwNyTAt3UFwefvCBJMHmX8k3Yv/bv4le1wYuulu9157OS+IInIjL2wnZQAAAABtTn/2GNncBl957Dst73oejONxAN4b9+pJDi7ZHwEeefLlogAt/Ud9Gu7o/7v+un4cAzAI/gOhf/wD8Qxu/Dl/TQmaMHLwA3Ui6G4B2QC8fTX97P6oAfJ/VTr2+zXlqG7GTAAAAABpZtYXEyZs3HNySvueBEcIjn9Z3bj/o/40e3EYDeoa92J7CTKkIcchu2t3ZAAAAABNT2z3r9YxBbp46Tuj7/odM+MhAM4cLutCDvDYkAAMeSjmPAGY/E59LO7o/1D+vH7yAysItQSVf3UBpgqb/oh/4QiKMOTwIHXT54EBNgGsfdD9T/+cAfZ/YzpQ/RjnHG+2TAAAAAB1ZpUUtipZ5010NPuFBBMJgH9W3ef/4f40e6wYWeqt9lx7oDTWIdMhamrHYwAAAAAqUC35c9MXBqR34jva7xYfx+Kc/4kddutrDtrZBQBSeSjmiQFR/Et9Pu7p/+39vX54BBIIFAWPfyX/JQnDAKl/rggvMIbxXnWe57kBYwGhfRr+rv5aAfd/9jyF/uzkOm0kTAAAAADiZjMMCjMb8wZ01/pWBJEJdX853QQAA/8sewcZjOlT9h57rjZYI24irmj1YgAAAAAuUZz7I9GACaV23DtZ7xIhguLX/iMet+u3DlPbo/+9eQTmKgHr+0F9Ue7p/5D9vn61BE4IfwWEf9r8IgnrAph/jAihLy3yr3Wt5/UBRgGjfQz+pv0gAfN/QkFrAYfiFGq0SgAAAADuZxEAYDv9/mJxOfoEBMMJbX853RUA//4se1QZS+gq9s96Czk+JS0i1GbHYQAAAACXUmH9DdCpDPd13TvU7bYilOIG/qUe7+vqDvvbb//pefvlfABS+zt9Yu7m/zv9vn7fBOsIEQZyf4v6BAsIBU1/Tgg9L5Ty6HXt5yMCEwGvfe39Qv0tAfF/s0XXBg/i3WbyRwAAAADcaRfzM0A2DEttzPmqA/oJZn9c3ToA4P42e3QZ0+c19rJ6gzu8JlwhIWWPYAAAAAADVAj+RM/iDYV14Ts17D4j3OJ1/RcfKez/DsHbQv/VeQvmUQDz+jt9ce71/wH9v34cBW0JZgZif0X48g36Bs5+6wceL8fyAHY06EACAAG9feX9h/1fAfJ/WkgsDKDirmTjRAAAAADga9fpnUF5GZRoqvl9A0kKYH9z3WUA3f48e38ZGOg99r56cz2MJxwhumO1XwAAAAD8VFL+Kc4zDgV14jsN67oi++I+/YsfVuwyD3/bDf+6eR7msgD++j99f+4vAAX9wX5aBbQJcAZZfxz2EhGuCCp+Zgf9LuzyGnZ16HoC9wDIfd79tf2XAfJ/7Ui0D0Xj9mMsQgAAAACPbVflgELFI9ljefl0A4QKWH9m3ZcA+P45e6EZN+g69rx67D6VJ4shpmIgXwAAAACjVZ3+0Mx7Dmh02jvo6awg0eI2/fsfaOyaD0fbz/6ceU3mOgGM+019lO6NAF79xn5rBf0JYgZUfzb05BP9CX19uwaxLvvyRHaN6FIDyQDIfeD9Wf3wAe9/r0UlEvrjCmaVQQAAAADqbZPjqUW9JgdgJflyA7sKT38a3UkB5v4hewUaxudl9pV6M0AaJygizWF8XgAAAABXVg3/MsttDrFz0DsW6H0coOI//Wcgc+wTEAbbif54eYXmywFU/F19se7wAN/9zH4xBVkKWQZPf6PyYhbYCtd8/gWMLvfyXXaf6AYErgDGfeP9+/xHAut/Hz74FKrkeGrvQQAAAAC0bcjhaUxSI45bz/hfAw4LRH+x3OwBvf4Be30ahOeh9nJ6hEEkJtwhaWHYXQAAAAAJVyL/BcpKDUlzwzvG5YUWuuJb/dIgc+yZEMPaQf5QecXmYAJA/W590O5UAXf+0X68BJ0KMwZQf4HxaBgjC058LgWsLtXyVnau6C8EzQDHfeb94vyLAul/HDWcFwHly26JPwAAAAAcb8nfUFNgHCtXc/gwA3kLN3863CwCnv7devsayefV9mh62ELCJJogd2EpXQAAAADEV97+U8ljCylztTvb4zcQU+OP/TwhZuwqEYba+/0oeQvn9wI8/n198e67ARn/1n5jBL0K1wVVf+/wZxnBChN8UgTjLp7yQ3a96OQDFgHMfen9HP3EAup/VC5JGFrkf3H9OAAAAACbcnDfLFbqFR1WCPgLA9ELKX++2xcCr/66engbTujs9mh630NxI4YfmWF0XAAAAACDWPL+1sj1CQ9zpzt840ILneTK/aIhXezAEVXavv0CeVHniwMv/4l9E+8hArL/2n5ABOIKhAVXf7DwGRnpCS18dQMVL2fyMHbP6KEDUQHRfeb9Qv0AA+l/xyW9Ek/gnnTwNgAAAACacxPj01YDDzZYhvfxAgMMHH9Z2wIC5/6ceusbsejx9mJ6a0R/Iu8ev2HXWwAAAAAmWdv/AsmRCEJzmjuC5DsIE+b9/fohX+xYEjfajf3heJfnGgQAAJR9Nu+CAjUA3X58BPAKSwVWf5TwnReICI58mgL7Li3yOXba6HYEXgHLfeP9hfw9A+N/xRp7B+bZ/HYoPAAAAAD5cF/lAlXvBMZb+PaEAjYMEH8J2+UC7P6AemMcVOgr9zh6vUScIXEe/GFFWwAAAAC8WUQBxckLBsZzjjuA5uwGgOc5/kQiUOzuEjfacf3JeNrnoASVAJt9V+/dApsA337IBNMKzgRaf4bw0hWjBv18xgGBLvTxZ3bf6GYEnwHMfe/9/Px9A+R/6A+a+yjTvXZyRQAAAACEa+Ti8VA2/b1eX/bGAVIMBX/D2hADd/9qer4c4egM9zx6O0WoIPUezGGrWgAAAABXWmUCXclEBKRzhTs26bEGF+mO/osiIux/E1faa/28eBfoGgXfAKJ9du8xA80A4H51BLQKjwRif4zwOxTGBFh9GAFiLsTxb3bj6AcD1gHXfQP+Qv6+A+l/jga783nOM3X2TwAAAADxYyngCEte/qxio/UvAXUM9X622goCCQBseu0cXOrG9nF6uUXYHyIgVmE0WgAAAADOWt0CF8jFBABzgTup7JkHgevo/sYi3OsGFKzaiv3BeEzoggWrAKh9mO91A4QA437MA40KzwRpf8PweRJpA7B9kwCQLnrxVXbX6HICyAHYfRL+Lf7kA+h/0f1a8SjMFXSNWwAAAAByWVzhrkENDa9otfThAIgM33702n8BAACBegkd3+rN9oJ6FEYnH5UgKGHMWQAAAAA0W7cCZccdBplyhjsK8KEJte5M/9AihOuLFKDb2f33eHvowAV8/659we+cA9D/6H4rA2MKYAVrfz7xUBCeAhB+NACjLhDxQXbI6IwCwwHVfRj+5fy1A+N/UfU78X3LS3MDZgAAAABNTU7tuSxiHcJyWvOwADwMxn652zIB2v+9eukcUurT9nF68EVsHgQgrGGXWQAAAABoWw4C9MffBthyiDti8S0LWfGp/60iKuslFQDdy/1EebDo2gU4/rR96e+jAwb/7H7WAkIKEgZofxXyBg4EAnF+vv92LjLxV3bk6EAC1gHbfQn+//tgA99/Le5Q8bHJk3FQbQAAAACVQiDu/xcUIfh3EfJ6ACQMpn5L3N0A6P/oeuAcaOmg9kV6akXaHWQfbWKDWQAAAAB8W4YB3ciHB0BzfTsR8ZEMI/LG/44iAeuZFdbdS/1qecrorQWF/bh9BvCQA4f+734hAxIKigZkf/Pz8As3Adx+bf8YLvLxk3a/6FUB7gHXfTb+mvwmA+V/POsx9PzGE3A2cAAAAACSPeLvoRBOIWV5rvE1ALkMjX4G3AkB/P/Ueh4dwuhR9hF6OUWYHaQe32JKWQAAAAC0W58BUsmEB3hzdTsZ8U8NNvKz/3Ei/OrEFdTdyfxeeevoiAUa/b19KPBrA0T+836fA8YJuAZkf1f3NwqdAEp/L//ZLbHywXaW6MYAHQLQfX/+nv35Au1/POu49lfHfnD+cAAAAAAfPEbzoQ90Ipx58vH4/58NfX6M23UBAwCvek8dzegI9gF6MUWhHQ0eEGP+WAAAAAD+W2gCK8nlBmxzdjt88TMNNfKL/0Qi9OrSFUrdgfwyeR3pjQWc/MN9ZvAqA/P9+37gA3cJ6gZlfwP8sghvAKJ/0P63LSbz2naa6O4ATgLQfb/+Rv7YAvF/huwX+a7L+HLrcAAAAABEPH3yZhG0Jv93PfLG/3oObH5g28QBDQChekUddenI9R56CkUFHuUdGmOkWAAAAABUXKwDmcg0BihzgDt08eQM4PFX/yAi/urSFcLcg/wLeTjpkAUJ/MN9zfC+Amv9CH8lBCkJBAdnf10BcQeHAMR/fP6SLWHz7nbD6FcBUQLWfen+of7QAvN/+e0S/QHSCXaAcAAAAAAJPYntERblKNJ1QPKr//AOX36u2/IBGwC3ev4cD+qY9Ud6DEVsHvId9GJKWAAAAACrXE4FE8c9BWVynzv+74sMo+2S/uMhV+t5FTXcsPzzeNbpwgQL+999SfEuAsr8Fn9VBQ8JHQddf4QGAwd7AKJ/S/6PLanz9XZ16ckBQQL1fdT+3/66AvR/U/3GAcXZG3qCaAAAAADkSbnl+B2UKU1yM/Lx/wMPW3603NMBNAAEe0gcd+pg9X96XUUKIHEeEmIhWAAAAADSXLsG8cM3BL9wxjus7wYOwehL/WMh3+vFFF3b5fzTeBXrNAPF+RR+0fGDATb8I3/+BkUJXgdAf5oKRgfe/1h/Rf69LfHz63ZJ6l4CSwIYfsP+Hv+TAvV/Tw9gBK/ikXtNXgAAAACLVoLiETB6I0ltYfJ4AAcPYH4K3pYBTwBle1wbAOsb9cd6ckXyItwe4WBGWAAAAACvXM8GNcEMA0hv5DtY7J0TG+U9/NAgR+wWFGzaE/2oeCvszAEN+T5+ZPLmAN37Mn9NCGIJiAcof+MM2QYK/iR/Sv79LQn01XbK6uoCdAIqfuL+YP92AvZ/kSDhChDmi3i7VwAAAAAyXQLmfEw7CdpioPLwAAwPZX4i34YBdQCxe6AaiOvX9AF7NEWTJZwf01+bWAAAAABeXFMFCsEBA0Vv/DuG6MQZU+Sl+1wge+yeE/rZRv2ZeO7swADL+Ft++fJ5AL77QX83CS4Jlwcaf7IN+gST+xV/Sv46Lvnzu3ZF6zkDjQI8ftr+Uf9mAvZ/ejFwEm/oMHI9VAAAAABdYCfhdlS17m5Zj/I+AeEOaH4e4EYBiwDzew8a2uu19Cp710RRJ4wgEl/MWAAAAAAuXKUEVcHxA29vBTwM6Dkfm+SN+yQgX+xTEx7adf2yeHXtTQC7+G9+ifM4AL77UH9NCcQIogcgf7AMKwJb+St/j/5XLsHzrHZq62gDegJBfrr+2P5yAvV/cTzxEq7lEGylUQAAAACSYg/k5Fn862JUdfJaAXwOcX6W4FEBYAASfOcZbuvo9CV7ikTKJ7ggCF+WWAAAAABiXMUErsKoBCZwBDwv6TQjbeWc+/cfEOw/E2Paff3KeFTuFQC5+I9+GPQaAMP7Xn/MCF0Iwwcufz8K8P4F90N/tv5fLqDzpXaG614DVQJHfof+hf6cAvN/UUEZEGLc5ma0TgAAAADvZAbwM10T/TZWXvKJARMOeX6a4LIC6/8NfCgafelz9c16NUQ8KKUgHF+7VwAAAAAyXToHc8WhBmRx+jvX6gkkHuUl/NUfeeuYE+faX/3keH/vqADq+Ll+q/Q0ANH7bH/GBwII2wdDfwsHt/v49EB/gP4yLprztnap63IDJwJNfjz+Cf7LAu9/zD/mCcPPb2PASwAAAAArZxT2aFloCnRaDfKhAcMNeX434K4EaP/le7Maz+YY9jd6lUMaKNAgjV97VgAAAABbXgsMssh2ClJy7Tun6+sjueMW/XEffep7FFzcQ/0ueX/wxgEg+dp+M/WsAPT7eH+dBq4Hswdcf2gED/k88xd/6v3XLY7z1Xb364sD9gFZfrb9u/zNAuZ/SzywABDErV8VSQAAAAAUaeH1fVCCAABj7vCEAUYNZn703y4FQ//Oey4bz+R09rV5aELuJnchoWB7VQAAAABEXx0Nx8pMDeVy3zub7Tkke+NE/s0eVumaFQ3fP/2/eR7x1QI5+el+mPVeARz8gX+FBWAHigdwf0UDwPZ+8cp+fP1HLXXzCHcw7JADrQFjfgz9dfqcAtB/TjuZ+gTAf11wSgAAAAAfaI/zPEE6+CNtH+8hAW4MQn4T4FwEOv/ee4YbDOOr9j15u0DVJIQiNGJTVQAAAABoX1MID8weDtNzzDsg8HQkQ+TL/xweSui5FrziMP17eqbx2wNG+fN+1vUNAjv8hH9BBBsHqwd+f9kCPPQr8G5+bf14LHjzVndC7IEDVQFofkz8jfc6AqR/zTo6996/dV27TgAAAADqZED0HzJj84F0Je2LAFYLFn5V4EoDB//3e94br+D09ph4oT7zIRojYGTlVQAAAADkXgACE856DvJ0sztd8nIlxeOFAaUdiOfTFxvn8vw7ex7yzgRF+fh+3vWUAk/8g3/ZAuMG/weGfz4CyPHq7yl+zv2bKx70unc97BUBwQBzfnv7ivbpAYx/cz7b8UPAqVo7SwAAAACMZ5T44CnE76B3cOsSAPUJ8H1D4G3/u//+ew4cT+Bs9ml4hjxAHgkhgGe5VgAAAAAjXn/+fdJCDsR2lTsi9ZMnR+OyAi4doebMGGnrgfzRez3ySwUt+fV+0fX9Aln8gH/AAcUGQAiJf2oBQPBh8Ax+SP68KlH1KXho7NL9IgB3foT6mPaXAYV/LkVE7EfCAlaHRAAAAAAabLr+PSJy7et5berX/58I3n2t39j63gC8eykcjeB19V94iDuhGxcer2nlVQAAAADkXmT8UdeBDYx4djs1+Jkpw+JzA84ce+V1Ge7u6vszfAPyawXp+Op+tfUzA0v8fH8wAcoGZgiIf+AADPBp8SZ+t/7TKdb2nXjm7Hz7lf96fmH5rPY4AXl/f03z5urF108JOgAAAAAUcpUGtxwX8al7b+qb/+kH6n143lj3rQE1e1UcwuCj9E946DuEGmgd82kGUwAAAABqYc379NnlDHR5WjuF+44peeLUA2ocSOSdGSHxXPtvfJXxdQVT+NR+jvU4Awv8d38hAeYGdgiFf3UBCPHt8m5+Rf8GKV/4/3iO7WH6Kv+HfkD4xPbVAGx/HFLU4dbJIUzmMgAAAABwdQsOBxgu+b58mutE/woIGX673Kv1zwGXep4c3eA/9Dt4Gj3HGjUfrmhGTwAAAAB9ZCD5/tqWC8h5PTsa/qQnlOIUBNwbXeNeGbny+/qmfCLxVgVx97p+X/UgA6b7cH9DAfwGVwiGf6wCf/J49Lp+NwDPKIT5JHns7Rv5Gf+FflD3//ZMAGF/P1J+3jzN7UyxMgAAAACGdQoUoRLGAgF9Re0B/0IIV37x2uP0rAH+ee4c3eAc9CR4FT7kGl8gt2eoTAAAAACAZj3yGt+ZCKB6IDst/3YlGuNIBGEb7OLwGH30vvrmfMfwyAR/9qN+LPW4AkL7a39iAQIH8weMfyAEkPQU9gd/dQFpKS769njg7VD2lP9Vfpb2sveQ/2B/AVDv3fbOGVCRNgAAAADHc2wZSA4DDfJ7xu71/usHk3522bj0ngGFeU8d0uA/9A54gj4EG0AhJmezSwAAAAA1Z7bq6OU3BlR7DTvt/iok8+QhBEsbvuJ+GGD11/oSfZLw6wPe9Zh+DvUgAv76aH9KAQAHbQeUf4MGfPfN90d/ngJUKhT6nnhh7fH0CgAmfl72Vvfz/lV/HEtq4JrMRVTLQQAAAADKbeMajQ5KEu961u8U/1UHwX6c2Lf0owE/eY4dyuBq9AB4ED8hHH8iGWbaSgAAAADTZ3XnbOrlBZx7HTvF/fcj9uc5A1Ab4eLuFy3zmvsAfQPwKQMM9o9+t/SlAQj7Y3/kAEIHiAaef64JFfue+V9/OQNEK674MXi87Pn0ZQANfvT2P/gs/29/1UX85QLK9Vj+TwAAAADrY4YZLhBsEEl7WPCF/xIH1X4I2bv0pwFieTgdzOBT9BR4Wz/aHvgjnGRTSgAAAAAzaMDneuoKB557STvH+/UkS+m+AVcbaOM+FxDu1vyKfP7umwLs9oF+FPRTAVn7WH95AL8HhQWjfy0Ndv+L+zx/NwM8LGX2rXf266b1vAD9fUv4IPsaAKt/90TU7IDLNFyMVQAAAAA0XyAXUg73DUl8nPBaAF0H2X5M2sP0sQHJeXcc/+OC9A95SD9wIh4lEGPASgAAAADlZ2vpheeHCEp7dztI+f8lHOlYAFkbLORpFnbo/P3Ie7ntGQIE+Gl+RfMJAcr7SX9KADgIogSlf5gQiQSe/c9+6QJcLVX0FHdf6z34xwAUfqr5e/z4AMh/IEaC853QM1/7VQAAAADQXkETmwnWDIR9LvFiAewH4H5825X1kQE4eqwb5Ofq9B162T66JXImoGE0TAAAAADWZiTqBOPuCVV6qDto9lsmTOgz/0kbHuU+FTnjE//kek/siAEm+UZ+X/KzAEX8NX8cALIIwAOkf74TvAmn/xZ+xAKRLpzyb3Yh63r63QAofsD64/24Adt/6EbW+XbW72F0VAAAAAAtYGgQgwMWDFB+JvJfAlAI8n6y3A34AQHEet0az+mZ9bh6/T1cKKknomC4TgAAAADsZF7pd942C+l42jt886kluub7/Ysb8uXxE4PeJQDqeeTqFQFT+ht+dvFwAMr8H3/L/ykJ1AKif5YWfg5dASR9uwLKLyfxxnU660z8AAE9foD7UP9NAuR/YEZl/hXbUWQ2UQAAAADuYvgMowIjCfp+S/M/A3oICX8G3i36nABDe80ZoOsb9k17aD6PKmwngl8fUAAAAADQY3ToTdvlC793BjyD8LUkhOR9/G4c0ea1ElXaIgHheGbpwwCf++d9f/BBAGX9Bn9j/3wJnwGhf6AYeRKzAjV8yAL1MPLvInVc68P9LQFLfhT8ugCtAud/f0cZAkLf92QMSgAAAABmaBELZA7WB3V+hPQJBIkIIH9F3+X7YACre50Ya+1m9tp7iUC+LKYmZF1CUAAAAAC0Y5jo99gmDAJ3KzxR7Xck9+K5+sMd/ed9EWXWFwLBd93nSADq/Kh9ge/2/wL+6X7G/rAJBACef9kY6RXPA5J7EgP/MdzuiHQe6zv/UQFFfsn8GgLrAud/bEusB1jkWWMnQQAAAAArbhcKuigrC2d45fXBBJUIN39a4JH9LQD+e18XJe+L9ll8sENvLzUnhFkTUAAAAADZY0bpjtXODOZ1Lzzt6SIklOHP+MMeGelYEOPS+gKfdm/n//9X/ZZ9O+/H/0L+4H5w/pYJCv+ff5YW5hiMBGp7AQS5Mn7t+nPA6Y8AawEJfs79ZgNGA+N/NU+NDHfmbmBLNwAAAABvc7MC3kbKC+VpvfdLBV0IV39V4CH///8DfLgWwfC99rF8l0fcMUAmfFWLTgAAAAAPZb/oONMhDP90Njzm54IkSeGY99Mfd+p5D3/QpgPIdf3m1P/I/YF98e6s/4/+2H5//pwJf/6df/kSCxu7BJF7rgQtM5zsnHPs6DwBewHhfXj+mgR9A9p/e1L/D7fmMF2dMgAAAACPdTH0cFoOB4VZ9viSBScIa3+i4AUA7/8XfAYWI/LL9vt8ZEoBM+Ulh1IxTwAAAACOZBDnddErDPVzQDx/58Il2OFY97Yg0uv2DnzPDgRsdZHm4f8j/m19qu64/83+z37d/rQJXP6cfxwPLxxkBNt7KgV0Mz/sZ3OZ6P8AjgHSfcP+kwV7A9F/3FQsEezlllqyMgAAAACGdd/oBGXQ/x5LfvmwBeYHdX8X4WQABQA0fHUVtPK39iJ9jUvIMuImJFFGUgAAAAAMYjjkE9BPDZ1yQzwu6Pom1+L+9wAh9+ygDiXPVARQdX/mMwBX/mp9n+7z/+T+zX4T/6oJZf6df1kLthyBAyp8qwXSM/brKnNU6LsAlAHGfeP+xAViA9B/AlXTEKLkIlrMNwAAAAAwc4Xij2lo+KxBzPkBBpgHen9T4WkA9P9DfCgVsvK69i99nkpWMRYoTVJMVwAAAACaXZPg389oDnNxQTxp6T0nu+M2+b8g1u1UDv/OkQRHdYLmpQCR/mt9oe5EAPr+zn4t/5YJxf6gf4AHAR0XAmt8QAYaNKHr83Lv59wAhQGyfQD/bAVRA9V/f1KRDzPjOFzUPwAAAADxblrgJGsa8uQ8HvpdBlQHfX9Z4TcAtv9EfAcVq/LY9jd93UdbL20pM1XxXAAAAAD/V4rdctBOD7BwPTzK6h8nWOSA+mcgee4VDiXPxARddVbm/wD1/mJ9he6DADT/yn5D/2sJ2P6jfzsFvxwxAJ184AYvNF7r1HJ5590AewGcfSL/GAU4A9l/c1AADujiK14bRgAAAAAWa77fBWuK7ZA7WPqKBhUHgX9S4eT/hP9CfPkUo/Ls9jl9ykRXLY0qOVilYQAAAADAUqHbM9EeEEpwODyk6x4nVeQ5+y0giO7zDWrP5gR8dR7mQwFs/1d9Yu63AHf/xX5V/zcJ4P6nf1UEGRz8/cd8VgcyNC7rw3IS588AdgGIfUT/zAQiA91/rVDtDH/kml5fRwAAAAA/anLf32lc7A49bPqXBuIGhH9G4af/cP8/fP8UhPLv9jV98EJcLCQr2VmOYwAAAABxUITbiNHoEEdwMTxG7EEnGOSy+x8gbO7oDQHQ+QS7dfPlbwG5/059R+7WAKj/wn5k/wEJ6f6rfxAETRuv++h8wQcmNBPrvXK45swAbAF2fVn/MAQDA+N/C1F3C1rkb14XRwAAAABvaubf4Wk07Dw9VPqcBqAGhn844YT/aP88fB8V9vHv9iB9/EGyK5crqFp3ZAAAAABOT4LbmNG4ESxwKzyz7GknzuP4+yIgR+7tDfHQ2gQcdtjlVAHq/0l9Oe7IAM//wH5w/8wI8/6vfz4EdRpq+fx8GgjnM0fr3XKR5tUAVAFufUz/dAPeAul/8FDgCXDiIF6QRgAAAADJauLg+2pY7No7NPqGBoQGh38T4Wj/WP8yfFsVIPHw9v58jUFXKwUs71rYZAAAAADSTojbgdGOEgJwJjzT7JUnjOP++zMgFu70DdrRgwR7ds3lBgElAEd9Ne6ZAP//v355/5wI/f6zf6cEqhlZ9wJ9TgiCM8/rHnOn5uIAOgFzfST/+gK9Au1/IVH3COngj11/RQAAAAB7a5fh1Wv77OM6PvpeBqgGiH/K4F7/Sf8gfKMVWPDt9th8rUFmK5IsjFqMZAAAAAAzTwbc/dBaE9FvITzR7LonWuPt+0Qg6e34DXrSKwS7dsflxgBZAEZ9Ne5vACwAwH6B/3MIBf+1fwYFAhmc9f58bQg0M07sVXPJ5u8AKQF6ffj+tQKmAu9/glGdCGvgGV1yRAAAAAAnbOfhFmy47dE6avpaBsIGiX9q4Fn/Vv8IfOUVte/e9rd89kGXK0Et6FkHZAAAAADaT73cOdAQFJhvHTy47MUnOOPQ+0kgwu36DcfS8gPadsflmQBuAEZ9Oe5RAEMAwH6I/1kICv+3fyMFmhh29Ph8gQgPM5fscHPr5vkAIAGAfcv+kgKZAu9/rFGMCDPg4lysQwAAAACkbCriM2xV7u86pPptBsAGin8N4Fj/b//wexMWS+/W9qB8NULeK+UtRFl0YwAAAACSUIndcc+FFGxvGTyT7MUnKOOt+0kgpe38Dd7S2gPkdr/leQBnAEV9Ne49AEYAwH6I/1kICv+3fyMFmhh29Ph8lAgFM67sd3MF5/gAGwGGfZ3+igKXAu9/q1GwCD/g5Fw4QwAAAADsbGLiLWzP7jk75fpgBsEGjn+332X/Y//aezMWM+/u9pl8ckIkLGUusVjZYgAAAABQUVzews62FFdvEzyG7N0nJuOb+1Mgle0CDvbS1wPsdpjlbABiAD19HO40AEkAvH6I/1kICv+3fyMFmhh29Ph8tggDM6fsdHMS5+8ADwGIfWr+dwKYAu9/q1G3CDzg4lwTQwAAAAACbZDiJGwV73Q7Jvs+BrgGkn9b33X/Pv/Be1MWKO8e95V8qUIuLJAubFhfYgAAAADiURLfbc6zFGhvDTys7CEoKeOr+28gkO0SDkPT2wMHd07laQB3AC197u0wAGIAtn6I/1kICv+3fyMFmhh29Ph85AjxMqPseHMo5+4A8wCNfSP+NQKXAu9/4lFwCCTgsFwsQwAAAADzbJbiCmwZ76c7UvsoBosGl38B33v/If+pe3YW3u5P94h8zkLTK1wumFgjYgAAAAAqUqHfes6XFJ1vBzzk7GwoKuPF+4ogj+0fDrXT1wMwdwnlXACjAB59xO0oAIgAsH6I/1kICv+3fyMFmhh29Ph8GwnRMq3sg3ND5+0A0wCTfdb92wGTAu9/KVIjCDXgflxvQwAAAADKbFziwWv97gg8d/scBlMGnH+n3nX/DP+Re6IWau5793N840JiK/Ut9lj+YQAAAABXUh3go85/FNhvATz97JUoK+PI+5Igje0hDhbUywNUd+vkQADNABd9se0WAKsArX6I/1kICv+3fyMFmhh29Ph8TgnAMrXsiHNe5+EAwACYfZL9kQGSAu9/PFIeCHjghFzJQwAAAACRbPHhVWvu7o48oPseBh8GoH9V3mL///57e84WB+6f92B890I1K3wtO1m+YQAAAACjUpHguc5uFAVw/Dvz7JYoJ+Oz+4kgiO0iDkjUuQNnd+zkHADlABh9s+3+/74ArX6I/1kICv+3fyMFmhh29Ph8aAm3Mrzsi3Nw59UAsgCcfWX9cAGfAu5/G1JNCLzgtFwKRAAAAABpbHXh42rx7hk9xPsiBgIGon8O3lD/+/5ne/gW1+2591N8D0NNKwwtVllkYQAAAAANU/Hglc5mFBFw9zvf7IYoIuOZ+3kghe0sDmLUnQNwd/Hk/v/0ABh9ue3r/8oArn6I/1kICv+3fyMFmhh29Ph8ZgmiMs/smHN959AAowCefUz9cAG2Au1/21GRCBDhA11ZRAAAAAA3bP3gdmr37pw92/sQBggGpH/N3Uv/9f5VeyQXzu3N90p8JEN7K6ssYFkYYQAAAABmUyfhbc5nFA5w9Dvf7IAoGeOO+3Aghe04DnPUggN2d/Lk9/8BARl9u+3n/9QArn6I/1kICv+3fyMFmhh29Ph8WQmMMt/spXOI584AmQChfTv9dwHOAux/plHICLjhZF3ERAAAAADza2/g4Gnu7lM+5fv4BRQGpH+b3Vf/7/5He00Xx+3f90N8L0OIK2wscVnsYAAAAACZUz3hOc5+FPlv",
  "duckChange": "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",
  "lowChange": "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"
}
}
