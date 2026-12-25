import * as T from 'three'
import {terrain,drops} from './config.js'
import {model,colors} from './weapons.js'

export function arena(scene){
  scene.background=new T.Color(0x91d6fa)
  scene.fog=new T.FogExp2(0xb7e1f3,.006)
  const world=new T.Group()
  scene.add(world)
  const sun=new T.DirectionalLight(0xffe6bd,2.05)
  sun.position.set(-40,65,24)
  world.add(sun,new T.HemisphereLight(0xe7faff,0xcaa890,1.75))
  const solid=new T.MeshLambertMaterial({flatShading:true})
  const cube=new T.BoxGeometry(), stone=new T.DodecahedronGeometry(.55),
    pine=new T.ConeGeometry(.5,1,7),disc=new T.CylinderGeometry(.5,.5,1,80)
  const groups=new Map(), dummy=new T.Object3D()
  function put(geo,tint,x,y,z,w,h,d,angle=0){
    dummy.position.set(x,y,z)
    dummy.rotation.set(0,angle,0)
    dummy.scale.set(w,h,d)
    dummy.updateMatrix()
    if(!groups.has(geo))groups.set(geo,[])
    groups.get(geo).push([dummy.matrix.clone(),new T.Color(tint)])
  }
  put(disc,0x219ebc,0,-1.22,0,950,1,950)
  put(disc,0xf1cd89,0,-.61,0,218,1,218)
  put(disc,0x89b95a,0,-.5,0,202,1,202)
  for(let i=0;i<36;i++){
    const a=i*2.4,r=190+i%6*11
    put(pine,0x558695,r*Math.cos(a),-2,r*Math.sin(a),64,34+i%7*9,66,a)
    put(stone,0xffffff,r*Math.cos(a),38+i%4*7,r*Math.sin(a),52,7,18,a)
  }
  for(let i=0;i<6;i++)put(cube,0xc9b179,0,.006+i*.001,0,4,.01,128,i*Math.PI/6)
  for(let i=0;i<420;i++){
    const a=i*2.4,r=9+(i*47%90)
    put(pine,i%2?0x678f3b:0xb5cf55,r*Math.cos(a),.14,r*Math.sin(a),.46,.38,.5,a)
  }
  const navy=0x263e55,gold=0xfda638
  const palette={house:0xe7cf9d,roof:0x376779,crate:0xb26c39,tree:0x775037,rock:0x82909b,post:navy,tower:gold}
  for(const {kind,x,z,w,d,h,y} of terrain){
    put(kind==='rock'?stone:cube,palette[kind],x,y+h/2,z,w,h,d)
    if(kind==='house'){
      put(cube,0x42828a,x,.52,z,w+.04,1,d+.04)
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
      put(pine,0x167360,x,5,z,5,5,5,x)
      put(pine,0x339655,x,6.8,z,4,4.6,4,x)
      put(pine,0x6cb950,x,8.3,z,2.8,3.8,2.8,x)
    }
    if(kind==='tower'){
      for(const s of [-1,1]){
        put(cube,navy,x,6,z+s*1.9,4,1.1,.15)
        for(const t of [-1,1])put(cube,navy,x+t*1.8,6.9,z+s*1.8,.16,3,.16)
      }
      put(cube,0xe55931,x,8.4,z,4.7,.24,4.7)
    }
    if(y===0)put(cube,0x6b9648,x+.26,.004,z-.24,w+.45,.007,d+.44)
  }
  for(const [geo,items] of groups){
    const batch=new T.InstancedMesh(geo,solid,items.length)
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
    scene.remove(world)
    world.traverse(o=>{if(o.isInstancedMesh)o.dispose()})
    for(const res of [solid,cube,stone,pine,disc,ice,halo,...glow,dome.geometry,dome.material,ring.geometry,ring.material])res.dispose()
  }
  return {sync,update,dispose}
}
