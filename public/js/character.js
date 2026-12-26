import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js'
import { model,part } from './weapons.js'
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
    o.material.normalScale?.setScalar(.76)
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
      if(source.name.includes('Body'))mat.color.multiply(new T.Color([0xbacebd,0xffe1be,0x97b6d5,0xd5d2ce][style]))
      materials.set(key,mat)
    }
    return materials.get(key)
  }
  return {scene,clips,joints,parents,finish}
}
export const humanReady=new GLTFLoader().loadAsync(sourceURL).then(data=>{
  human=prepare(data)
  return true
}).catch(err=>{console.warn('Using local soldier rig',err.message);return false})

function outfit(root,bones,style,grip,limbs){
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
  const nylon=[0x484c33,0x72583d,0x38404b,0x4a4942][style]
  const strap=0x252723,canvas=0x68644e,buckle=0x989477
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
  // Loop playback is independent of the network tick.
  const idle=clips.Idle
  const hip=links[0],a=new Q(),b=new Q(),motion=new Q(),center=new V(),offset=new V()
  const aimRotation=new Q(),aimAngles=new T.Euler(),target=new V()
  let gait=0,rest=0,weight=0,steady=0
  root.add(body)
  function sample(clip,t,index,out){
    const f=t*clip.frames.length,i=Math.floor(f)
    const u=clip.frames[i],v=clip.frames[(i+1)%clip.frames.length]
    return index<0?out.copy(u.pos).lerp(v.pos,f-i):out.slerpQuaternions(u.local[index],v.local[index],f-i)
  }
  function animate(p,dt,speed,forward,lean,duck,air,low,fall,land,load,drive,treat,handle){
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
    pos.x=T.MathUtils.lerp(pos.x,offset.x,base)
    pos.z+=offset.z*base
    // Cancel the captured torso twist at the aiming shoulder, then reach
    // for both grips again so the muzzle follows the sight line.
    steady=T.MathUtils.damp(steady,p.aim&&!p.reload&&!treat?1:0,19,dt)
    if(steady>.002&&!p.reload&&treat<.05){
      aimRotation.copy(hip.driver.quaternion).multiply(links[1].driver.quaternion)
        .multiply(links[2].driver.quaternion).invert()
        .multiply(motion.setFromEuler(aimAngles.set(p.pitch,0,-.04)))
      grip.quaternion.slerp(aimRotation,steady)
      for(const {side,upper,lower,palm,shoulder} of limbs){
        target.set(0,side<0&&handle.visible?-.046:.01,side>0?.02:handle.visible?handle.position.z:-carry[p.slot][2])
        target.applyQuaternion(grip.quaternion).add(grip.position).sub(shoulder)
        solve(upper,lower,target,side*.67,-1+.76*low,.18,.287,.27)
        palm.quaternion.copy(upper.quaternion).multiply(lower.quaternion).invert().multiply(grip.quaternion)
        palm.rotateX(.24-.9*low)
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
    hips.position.x=.022*swing+.033*phase*low
    hips.position.z=.095*duck+.053*land
    hips.rotation.set(-low*1.41,heading*upright+(.075+.064*rush)*swing,fall*1.54-.045*lean-.03*swing,'YXZ')
    inverseHip.copy(hips.quaternion).invert()
    shade.scale.y=.69+low*1.3
    const bend=-(.125*run+.215*rush+.18*treat+.24*reach+.21*launch)*upright-.16*duck-.15*land
    spine.rotation.set(.48*bend+.044*low,-.5*heading-.09*swing,-.055*lean+.025*turn)
    ribs.rotation.set(.52*bend+.11*hit,-.5*heading-(.09+.105*rush)*swing*(1-ads)+.21*toss+.12*treat,
      .12*hit+.036*rush*swing+.093*low*phase)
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
      detailed=outfit(root,bones,style%4,grip,limbs)
      skin?.removeFromParent()
      skeleton?.dispose()
      skeleton=null
    }
    detailed?.detail(fast,distant)
    detailed?.animate(p,dt,speed,forward,lean,duck,air,low,fall,land,load,drive,treat,handle)
    lastY=p.y
  }
  return {root,update,shoot(i,mods){kick=guns[i].kick*(mods&2?.7:1);flashTime=mods&1?0:.052},dispose(){scene.remove(root);skeleton?.dispose();detailed?.dispose();shade.geometry.dispose();shade.material.dispose()}}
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
    for(const q of players)if(q.id!==p.id&&q.hp){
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
