import * as T from 'three'
import {terrain,drops} from './config.js'
import {model,colors,surfaces,imageSource} from './weapons.js'

// Bake soil, worn paths and tree shadows once. No shadow maps or full-screen effects.
function landscape(world,light=false){
  const ground=document.createElement('canvas')
  const size=ground.width=ground.height=light?768:1024
  const ctx=ground.getContext('2d')
  let seed=618
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  ctx.fillStyle='#737049'
  ctx.fillRect(0,0,size,size)
  const patches=light?1400:2600
  for(let i=0;i<patches;i++){
    const x=rand()*size,y=rand()*size,r=(rand()*56+4)*(size/1536)
    const g=ctx.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,['#4a502b8c','#a0845999','#353b2699','#92955299'][i%4])
    g.addColorStop(1,'#77754300')
    ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2)
  }
  ctx.save()
  ctx.translate(size/2,size/2);ctx.scale(size/204,size/204)
  for(let i=0;i<6;i++){
    ctx.rotate(Math.PI/6)
    for(let j=0;j<650;j++){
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
  // Fast noise grain: stamp a tiny pre-built pattern instead of looping millions of pixels.
  const tile=document.createElement('canvas')
  tile.width=tile.height=64
  const tctx=tile.getContext('2d')
  const img=tctx.createImageData(64,64)
  for(let i=0;i<img.data.length;i+=4){
    const v=(rand()-.5)*42
    const tone=v>0?255:0
    img.data[i]=img.data[i+1]=img.data[i+2]=tone
    img.data[i+3]=Math.min(255,Math.abs(v)*1.1)
  }
  tctx.putImageData(img,0,0)
  ctx.globalAlpha=.45
  ctx.fillStyle=ctx.createPattern(tile,'repeat')
  ctx.fillRect(0,0,size,size)
  ctx.globalAlpha=1
  const texture=new T.CanvasTexture(ground)
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=light?1:2
  const floor=new T.Mesh(new T.CircleGeometry(102,64),new T.MeshLambertMaterial({map:texture}))
  floor.rotation.x=-Math.PI/2
  world.add(floor)
  const detail=surfaces[0]
  floor.material.onBeforeCompile=shader=>{
    shader.uniforms.soil={value:detail}
    shader.fragmentShader='uniform sampler2D soil;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec3 grass=texture2D(soil,vMapUv*52.).rgb;
      vec3 blades=texture2D(soil,vMapUv.yx*91.).rgb;
      float trail=smoothstep(.02,.09,diffuseColor.r-diffuseColor.g);
      vec3 turf=pow(mix(grass,blades,.22),vec3(1.85))*vec3(.85,1.,.76);
      diffuseColor.rgb=mix(turf*(.25+diffuseColor.g*5.4),diffuseColor.rgb*(.52+grass.r),trail);
    `)
  }
  const heavens=new T.TextureLoader().load(imageSource('horizon'))
  heavens.colorSpace=T.SRGBColorSpace
  const dome=new T.Mesh(new T.SphereGeometry(340,48,28),new T.MeshBasicMaterial({map:heavens,side:T.BackSide,fog:false,depthWrite:false}))
  dome.rotation.y=1.85
  dome.scale.y=.85
  world.add(dome)
  return ()=>{for(const mesh of [floor,dome]){mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose()}}
}
export function arena(scene,light=false){
  scene.background=new T.Color(0x91d6fa)
  scene.fog=new T.FogExp2(0xd1bca4,.010)
  const world=new T.Group()
  scene.add(world)
  const sun=new T.DirectionalLight(0xffd59a,3.1)
  sun.position.set(-65,39,26)
  world.add(sun,new T.HemisphereLight(0xe2eeff,0xb59e88,1.62))
  const solid=new T.MeshLambertMaterial({flatShading:true})
  const masonry=new T.MeshLambertMaterial({map:surfaces[1]})
  const bark=new T.MeshLambertMaterial({map:surfaces[2]})
  const concrete=new T.BoxGeometry()
  const cube=new T.BoxGeometry(), stone=new T.DodecahedronGeometry(.55),
    pine=new T.ConeGeometry(.5,1,7),disc=new T.CylinderGeometry(.5,.5,1,80)
  const trunk=new T.CylinderGeometry(.34,.5,1,9)
  const crown=new T.PlaneGeometry(1,1)
  const canopy=new T.TextureLoader().load(imageSource('canopy'))
  canopy.colorSpace=T.SRGBColorSpace
  const foliage=new T.MeshBasicMaterial({map:canopy,alphaTest:.47,side:T.DoubleSide})
  // Hide the narrow edge of each crossed foliage plane as it turns away.
  foliage.onBeforeCompile=shader=>{
    shader.vertexShader='varying float facing;\n'+shader.vertexShader.replace('#include <project_vertex>',`
      #include <project_vertex>
      vec3 axis=normalize(mat3(modelViewMatrix)*mat3(instanceMatrix)*normal);
      facing=abs(dot(axis,normalize(mvPosition.xyz)));
    `)
    shader.fragmentShader='varying float facing;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',`
      diffuseColor.a*=smoothstep(.18,.55,facing);
      #include <alphatest_fragment>
    `)
  }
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
  const clearLand=landscape(world,light)
  for(let i=0;i<15;i++){
    const a=i*2.4,r=190+i%6*11
    put(stone,0x475864,r*Math.cos(a),-15,r*Math.sin(a),90,40+i%7*7,72,a)
  }
  const blade=new T.ConeGeometry(.5,1,3)
  const grassClusters=light?300:650
  for(let i=0;i<grassClusters;i++){
    const a=i*2.4,r=9+(i*47.17%90),x=r*Math.cos(a),z=r*Math.sin(a)
    if(r<64&&Math.abs(Math.sin(a*6))*r<14)continue
    for(let j=0;j<2;j++)put(blade,[0x52552f,0x797440,0x949053][i%3],x+.18*Math.sin(j*8),.11,z+.21*Math.cos(j*8),.07,.28+j*.06,.1,a+j)
  }
  const navy=0x343837,gold=0xc67c35
  const palette={house:0xe6dfca,roof:0x42473e,crate:0x795f42,tree:0x978469,rock:0x706f67,post:navy,tower:gold}
  for(const {kind,x,z,w,d,h,y} of terrain){
    put(kind==='rock'?stone:kind==='tree'?trunk:kind==='house'?concrete:cube,palette[kind],x,y+h/2,z,w,h,d)
    if(kind==='house'){
      put(concrete,0x666955,x,.52,z,w+.04,1,d+.04)
      put(cube,navy,x,3.74,z,w+.08,.32,d+.08)
    }
    if(kind==='roof'){
      for(const sign of [-1,1]){
        const a=x+sign*3.19
        put(cube,0x242d33,a,2.12,z+4.19,1.72,1.23,.075)
        for(let k=0;k<6;k++)put(cube,0x515a53,a,1.65+k*.185,z+4.25,1.78,.12,.1)
        put(cube,navy,a,2.8,z+4.27,2,.1,.38)
        for(let i=0;i<9;i++)put(cube,navy,x+sign*4.96,1.9,z+i-4,.17,3.8,.07)
      }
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
      const height=5.4+Math.sin(x*3)*1.45
      for(let j=0;j<3;j++){
        const angle=x+j*Math.PI/3,width=7.2+Math.sin(z+j)*1.5
        const bias=width*.156
        put(crown,j===0?0xfff8e1:0xdbdfce,x+Math.cos(angle)*bias,2.8+height*.48,z-Math.sin(angle)*bias,width,height,1,angle)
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
    const batch=new T.InstancedMesh(geo,geo===crown?foliage:geo===trunk?bark:geo===concrete||geo===stone?masonry:solid,items.length)
    items.forEach(([matrix,color],i)=>{batch.setMatrixAt(i,matrix);batch.setColorAt(i,color)})
    world.add(batch)
  }
  const dome=new T.Mesh(new T.SphereGeometry(1,36,12,0,Math.PI*2,0,Math.PI/2),
    new T.MeshBasicMaterial({color:0x38baff,transparent:true,opacity:.065,side:T.DoubleSide,depthWrite:false}))
  const ring=new T.Mesh(new T.CylinderGeometry(1,1,1,48,1,true),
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
    return {group,item,present:true}
  })
  const shields=new Map()
  const ice=new T.MeshLambertMaterial({color:0x65daff,emissive:0x104684})
  function sync(state){
    const present=new Set(state.loot)
    pickups.forEach((pickup,i)=>pickup.present=present.has(i))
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
        const shade=new T.Color().setScalar(.25+.75*hp/300)
        for(let i=0;i<parts.length;i++)mesh.setColorAt(i,shade)
        mesh.instanceColor.needsUpdate=true
      }
    }
  }
  const shells=new Map(),flashes=[]
  const sphere=new T.IcosahedronGeometry(1,1),orange=new T.MeshBasicMaterial({color:0xff6810})
  function blast(point){
    const m=new T.Mesh(sphere,new T.MeshBasicMaterial({color:0xffae50,transparent:true,depthWrite:false}))
    m.position.copy(point);world.add(m);flashes.push(m)
  }
  function update(t,radius,player,range,grenades=[],dt=.016){
    for(const g of grenades){
      let m=shells.get(g.id)
      if(!m){
        m=new T.Mesh(sphere,orange);m.scale.setScalar(.16);m.position.copy(g)
        shells.set(g.id,m);world.add(m)
      }
      m.position.lerp(g,1-Math.exp(-48*dt))
    }
    for(const [id,m] of shells)if(!grenades.some(g=>g.id===id)){world.remove(m);shells.delete(id)}
    for(let i=flashes.length-1;i>=0;i--){
      const m=flashes[i]
      m.material.opacity-=dt*3
      m.scale.setScalar(1+6*(1-m.material.opacity))
      if(m.material.opacity<=0){world.remove(m);m.material.dispose();flashes.splice(i,1)}
    }
    dome.visible=ring.visible=radius!=null
    radius??=1
    dome.scale.setScalar(Math.max(.01,radius))
    ring.scale.set(radius,.68,radius)
    ring.material.opacity=.64+.25*Math.sin(5*t)
    pickups.forEach(({item,group,present},i)=>{
      const dx=group.position.x-player.x,dz=group.position.z-player.z
      group.visible=present&&dx*dx+dz*dz<range*range
      if(group.visible){item.position.y=.67+.09*Math.sin(t*3+i);item.rotation.y=t*1.4+i}
    })
  }
  function dispose(){
    sphere.dispose();orange.dispose();for(const m of flashes)m.material.dispose()
    clearLand();masonry.dispose();bark.dispose();concrete.dispose();crown.dispose();foliage.map.dispose();foliage.dispose();blade.dispose();trunk.dispose();scene.remove(world)
    world.traverse(o=>{if(o.isInstancedMesh)o.dispose()})
    for(const res of [solid,cube,stone,pine,disc,ice,halo,...glow,dome.geometry,dome.material,ring.geometry,ring.material])res.dispose()
  }
  return {sync,update,blast,dispose}
}
