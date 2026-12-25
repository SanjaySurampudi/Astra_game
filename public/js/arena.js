import * as T from 'three'
import {terrain,drops} from './config.js'
import {model,colors} from './weapons.js'

// Bake soil, worn paths and tree shadows once. No shadow maps or full-screen effects.
function landscape(world){
  const ground=document.createElement('canvas')
  const size=ground.width=ground.height=1536
  const ctx=ground.getContext('2d')
  let seed=618
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  ctx.fillStyle='#737049'
  ctx.fillRect(0,0,size,size)
  for(let i=0;i<8500;i++){
    const x=rand()*size,y=rand()*size,r=rand()*56+4
    const g=ctx.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,['#4a502b8c','#a0845999','#353b2699','#92955299'][i%4])
    g.addColorStop(1,'#77754300')
    ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2)
  }
  ctx.save()
  ctx.translate(size/2,size/2);ctx.scale(size/204,size/204)
  for(let i=0;i<6;i++){
    ctx.rotate(Math.PI/6)
    for(let j=0;j<2000;j++){
      ctx.fillStyle=j%2?'#a48b6825':'#b89e7222'
      ctx.fillRect(rand()*4-2.4,rand()*130-65,.2+rand(),rand()*3)
    }
    ctx.fillStyle='#493e302e'
    for(const sign of [-1,1])ctx.fillRect(sign*1.05,-65,.32,130)
  }
  for(const b of terrain){
    if(b.y)continue
    ctx.fillStyle='#141b18a0'
    ctx.fillRect(-b.x-b.w/2-1,-b.z-b.d/2+.25,b.w+1,b.d)
    if(b.kind==='tree'){
      ctx.save();ctx.translate(-b.x-3,-b.z+2)
      ctx.rotate(-.55);ctx.scale(1.6,1)
      const g=ctx.createRadialGradient(0,0,0,0,0,3)
      g.addColorStop(0,'#101a17aa');g.addColorStop(1,'#15201a00')
      ctx.fillStyle=g;ctx.fillRect(-3,-3,6,6);ctx.restore()
    }
  }
  ctx.restore()
  const pixels=ctx.getImageData(0,0,size,size)
  for(let i=0;i<pixels.data.length;i+=4){
    const grain=(rand()-.5)*42
    for(let j=0;j<3;j++)pixels.data[i+j]+=grain
  }
  ctx.putImageData(pixels,0,0)
  const texture=new T.CanvasTexture(ground)
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=4
  const floor=new T.Mesh(new T.CircleGeometry(102,96),new T.MeshLambertMaterial({map:texture}))
  floor.rotation.x=-Math.PI/2
  world.add(floor)
  const soil=document.createElement('canvas')
  soil.width=soil.height=512
  const grain=soil.getContext('2d')
  grain.fillStyle='#bcb9ad';grain.fillRect(0,0,512,512)
  for(let i=0;i<34000;i++){
    grain.fillStyle=['#524c3f99','#ffffebcc','#25292288','#a4a06f99'][i%4]
    grain.fillRect(rand()*512,rand()*512,1+rand()*3,1+rand()*2)
  }
  const detail=new T.CanvasTexture(soil)
  detail.wrapS=detail.wrapT=T.RepeatWrapping
  detail.repeat.set(42,42)
  detail.anisotropy=4
  floor.material.onBeforeCompile=shader=>{
    shader.uniforms.soil={value:detail}
    shader.fragmentShader='uniform sampler2D soil;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      diffuseColor.rgb *= 0.33 + 1.12 * texture2D(soil,vMapUv*42.).rgb;
    `)
  }
  const sky=document.createElement('canvas')
  sky.width=8;sky.height=256
  const c=sky.getContext('2d'),gradient=c.createLinearGradient(0,0,0,256)
  for(const [t,color] of [[0,'#1d374d'],[.32,'#68859a'],[.46,'#d0c4b0'],[.5,'#f2c394'],[1,'#75848d']])gradient.addColorStop(t,color)
  c.fillStyle=gradient;c.fillRect(0,0,8,256)
  const heavens=new T.CanvasTexture(sky)
  heavens.colorSpace=T.SRGBColorSpace
  const dome=new T.Mesh(new T.SphereGeometry(340,48,28),new T.MeshBasicMaterial({map:heavens,side:T.BackSide,fog:false,depthWrite:false}))
  world.add(dome)
  return ()=>{detail.dispose();for(const mesh of [floor,dome]){mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose()}}
}
export function arena(scene){
  scene.background=new T.Color(0x91d6fa)
  scene.fog=new T.FogExp2(0xc6bfaf,.009)
  const world=new T.Group()
  scene.add(world)
  const sun=new T.DirectionalLight(0xffdfad,2.6)
  sun.position.set(-40,65,24)
  world.add(sun,new T.HemisphereLight(0xdfeaff,0xa29a80,1.32))
  const solid=new T.MeshLambertMaterial({flatShading:true})
  const cube=new T.BoxGeometry(), stone=new T.DodecahedronGeometry(.55),
    pine=new T.ConeGeometry(.5,1,7),disc=new T.CylinderGeometry(.5,.5,1,80)
  const trunk=new T.CylinderGeometry(.34,.5,1,9)
  const crown=new T.PlaneGeometry(1,1)
  const leaves=document.createElement('canvas')
  leaves.width=leaves.height=256
  const ink=leaves.getContext('2d')
  let seed=31
  const roll=()=>((seed=seed*16807%2147483647)/2147483647)
  for(let j=0;j<128;j++){
    const a=roll()*6.283,r=Math.sqrt(roll())*101,cx=128+Math.cos(a)*r,cy=128+Math.sin(a)*r
    for(let i=0;i<90;i++){
      const angle=roll()*6.283,d=roll()*27
      const tint=64+Math.floor(roll()*116+(256-cy)*.28)
      ink.fillStyle='rgb('+tint+','+tint+','+tint+')'
      ink.beginPath()
      ink.ellipse(cx+Math.cos(angle)*d,cy+Math.sin(angle)*d,2+roll()*5,1+roll()*2,angle,0,6.284)
      ink.fill()
    }
  }
  const foliage=new T.MeshLambertMaterial({map:new T.CanvasTexture(leaves),alphaTest:.42,side:T.DoubleSide})
  const groups=new Map(), dummy=new T.Object3D()
  function put(geo,tint,x,y,z,w,h,d,angle=0){
    dummy.position.set(x,y,z)
    dummy.rotation.set(0,angle,geo===trunk&&w<.3?-.92:0,'YXZ')
    dummy.scale.set(w,h,d)
    dummy.updateMatrix()
    if(!groups.has(geo))groups.set(geo,[])
    groups.get(geo).push([dummy.matrix.clone(),new T.Color(tint)])
  }
  put(disc,0x365663,0,-1.22,0,950,1,950)
  put(disc,0xb99f73,0,-.61,0,218,1,218)
  const clearLand=landscape(world)
  for(let i=0;i<36;i++){
    const a=i*2.4,r=190+i%6*11
    put(stone,0x475864,r*Math.cos(a),-15,r*Math.sin(a),110,70+i%7*12,86,a)
  }
  const blade=new T.ConeGeometry(.5,1,3)
  for(let i=0;i<2600;i++){
    const a=i*2.4,r=9+(i*47.17%90),x=r*Math.cos(a),z=r*Math.sin(a)
    if(r<64&&Math.abs(Math.sin(a*6))*r<14)continue
    for(let j=0;j<5;j++)put(blade,[0x52552f,0x797440,0x949053][i%3],x+.18*Math.sin(j*8),.11,z+.21*Math.cos(j*8),.065,.26+j*.055,.09,a+j)
  }
  const navy=0x343837,gold=0xc67c35
  const palette={house:0xb2ab94,roof:0x42473e,crate:0x795f42,tree:0x524333,rock:0x706f67,post:navy,tower:gold}
  for(const {kind,x,z,w,d,h,y} of terrain){
    put(kind==='rock'?stone:kind==='tree'?trunk:cube,palette[kind],x,y+h/2,z,w,h,d)
    if(kind==='house'){
      put(cube,0x666955,x,.52,z,w+.04,1,d+.04)
      put(cube,navy,x,3.74,z,w+.08,.32,d+.08)
    }
    if(kind==='roof'){
      put(cube,navy,x,3.5,z+4,3.1,1,.36)
      put(cube,gold,x,3.36,z+4.2,2.25,.085,.07)
      for(const s of [-1,1])put(cube,navy,x+s*4.86,2,z+4,.37,4,.42)
    }
    if(kind==='crate'){
      for(const s of [-1,1]){
        put(cube,navy,x+s*.69,h/2,z,.14,h+.04,d+.04)
        put(cube,navy,x,h/2,z+s*.69,w+.04,h+.04,.14)
      }
      put(cube,gold,x,h*.7,z,w+.03,.12,d+.03)
    }
    if(kind==='tree'){
      const height=6+Math.sin(x*3)*1.45
      for(let j=0;j<9;j++){
        const angle=x+j*2.4,extent=j*.26
        const cx=x+Math.cos(angle)*extent,cz=z+Math.sin(angle)*extent
        const cy=height-j*.26+.35
        const tint=[0x788446,0x72804c,0x596e39,0x445a33][Math.floor(j/3)]
        for(let k=0;k<2;k++)put(crown,tint,cx,cy,cz,4.1-j*.09,3.5-j*.08,1,angle+k*1.57)
        if(j>4)put(trunk,0x514831,x+Math.cos(angle)*extent*.48,cy-.85,z+Math.sin(angle)*extent*.48,.24,2.6,.24,-angle)
      }
    }
    if(kind==='tower'){
      for(const s of [-1,1]){
        put(cube,navy,x,6,z+s*1.9,4,1.1,.15)
        for(const t of [-1,1])put(cube,navy,x+t*1.8,6.9,z+s*1.8,.16,3,.16)
      }
      put(cube,0x693e2b,x,8.4,z,4.7,.24,4.7)
    }

  }
  for(const [geo,items] of groups){
    const batch=new T.InstancedMesh(geo,geo===crown?foliage:solid,items.length)
    items.forEach(([matrix,color],i)=>{batch.setMatrixAt(i,matrix);batch.setColorAt(i,color)})
    world.add(batch)
  }
  const dome=new T.Mesh(new T.SphereGeometry(1,72,20,0,Math.PI*2,0,Math.PI/2),
    new T.MeshBasicMaterial({color:0x38baff,transparent:true,opacity:.14,side:T.DoubleSide,depthWrite:false}))
  const ring=new T.Mesh(new T.CylinderGeometry(1,1,1,96,1,true),
    new T.MeshBasicMaterial({color:0x85ffff,side:T.DoubleSide,transparent:true,depthWrite:false}))
  ring.position.y=.32
  world.add(dome,ring)
  const halo=new T.CylinderGeometry(.48,.63,1.25,10,1,true)
  const glow=colors.map(color=>new T.MeshBasicMaterial({color,transparent:true,opacity:.32,
    blending:T.AdditiveBlending,depthWrite:false}))
  const pickups=drops.map(({x,z,type})=>{
    const group=new T.Group()
    group.position.set(x,0,z)
    const item=model(group,type),light=new T.Mesh(halo,glow[type])
    light.position.y=.63
    group.add(light)
    world.add(group)
    return {group,item}
  })
  const shields=new Map()
  const ice=new T.MeshLambertMaterial({color:0x65daff,emissive:0x104684})
  function sync(state){
    const present=new Set(state.loot)
    pickups.forEach(({group},i)=>group.visible=present.has(i))
    for(const [id,mesh] of shields)if(!state.walls.some(w=>w.id===id)){
      world.remove(mesh);mesh.dispose();shields.delete(id)
    }
    for(const {id,parts,hp} of state.walls){
      if(!shields.has(id)){
        const mesh=new T.InstancedMesh(cube,ice,parts.length)
        parts.forEach(({x,z,w,d,h},i)=>{
          dummy.position.set(x,h/2,z)
          dummy.rotation.set(0,0,0)
          dummy.scale.set(w,h,d)
          dummy.updateMatrix()
          mesh.setMatrixAt(i,dummy.matrix)
        })
        world.add(mesh)
        shields.set(id,mesh)
      }
      const mesh=shields.get(id)
      if(mesh.userData.hp!==hp){
        mesh.userData.hp=hp
        for(let i=0;i<parts.length;i++)mesh.setColorAt(i,new T.Color().setScalar(.25+.75*hp/300))
        mesh.instanceColor.needsUpdate=true
      }
    }
  }
  function update(t,radius){
    dome.scale.setScalar(Math.max(.01,radius))
    ring.scale.set(radius,.68,radius)
    ring.material.opacity=.64+.25*Math.sin(5*t)
    pickups.forEach(({item,group},i)=>{
      if(group.visible){item.position.y=.67+.09*Math.sin(t*3+i);item.rotation.y=t*1.4+i}
    })
  }
  function dispose(){
    clearLand();crown.dispose();foliage.map.dispose();foliage.dispose();blade.dispose();trunk.dispose();scene.remove(world)
    world.traverse(o=>{if(o.isInstancedMesh)o.dispose()})
    for(const res of [solid,cube,stone,pine,disc,ice,halo,...glow,dome.geometry,dome.material,ring.geometry,ring.material])res.dispose()
  }
  return {sync,update,dispose}
}
