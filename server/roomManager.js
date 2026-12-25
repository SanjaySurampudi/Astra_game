import { randomInt } from 'node:crypto'
import { saveMatch } from './db.js'
import { HZ,SPEED,SPRINT,CROUCH,LIMIT,guns,zoneAt,terrain,drops,panels,eyePoint,hitDistances,blocked,ray } from '../public/js/config.js'

const live=r=>r.players.filter(p=>p.hp>0)
const clamp=(n,m=1)=>Number.isFinite(n)?Math.max(-m,Math.min(n,m)):0
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
const roster=r=>r.players.map(({id,username})=>({id,username}))
const lobby=r=>r.channel.emit('lobby',{code:r.code,players:roster(r)})
function snapshot(r){
  const players=r.players.map(({input,userId,nextShot,vy,...state})=>state)
  return {players,time:r.time,radius:zoneAt(r.time),walls:r.walls,loot:r.loot.map(l=>l.id)}
}
function finish(r){
  r.phase='ended'
  const winner=live(r)[0]
  winner.placement=1
  winner.survival_seconds=Math.floor(r.time)
  const results=r.players.map(({userId,username,placement,kills,survival_seconds})=>
    ({userId,username,placement,kills,survival_seconds}))
  r.channel.emit('end',{winner:winner.id,results,state:snapshot(r)})
  saveMatch(r.code,results).then(()=>r.channel.emit('saved',true)).catch(err=>{
    console.error('Match save failed',r.code,err.message)
    r.channel.emit('saved',false)
  })
}
function hurt(r,p,amount,killer,head=false,cause='zone'){
  if(!p.hp || r.phase!=='playing')return
  const damage=Math.min(amount,p.hp)
  p.hp-=damage
  r.channel.emit('hit',{id:p.id,from:killer?.id,damage,head})
  if(p.hp)return
  p.survival_seconds=Math.floor(r.time)
  p.placement=live(r).length+1
  if(killer)killer.kills++
  r.channel.emit('kill',{victim:p.username,killer:killer?.username,cause:killer?'gun':cause})
  if(p.placement===2)finish(r)
}
function fire(r,p){
  const g=guns[p.slot]
  if(!p.owned.includes(p.slot)||r.time<p.nextShot)return
  p.nextShot=r.time+g.interval/1000
  const origin=eyePoint(p)
  const jitter=()=>g.spread*(p.aim?.55:1)*(Math.random()*2-1)
  const ends=[]
  for(let i=0;i<g.pellets&&r.phase==='playing';i++){
    const a=p.yaw+jitter(), b=p.pitch+jitter()
    const dir={x:Math.sin(a)*Math.cos(b),y:Math.sin(b),z:-Math.cos(a)*Math.cos(b)}
    let range=g.range, target, wall, head
    for(const obstacle of terrain)range=Math.min(range,ray(origin,dir,obstacle))
    for(const w of r.walls)for(const panel of w.parts){
      const d=ray(origin,dir,panel)
      if(d<range){range=d;wall=w}
    }
    for(const q of live(r)){
      if(q===p)continue
      const [body,skull]=hitDistances(q,origin,dir)
      if(Math.min(body,skull)<range){
        range=Math.min(body,skull)
        target=q
        head=skull<body
      }
    }
    ends.push({x:origin.x+dir.x*range,y:origin.y+dir.y*range,z:origin.z+dir.z*range})
    if(target)hurt(r,target,g.damage*(head?2:1),p,head)
    else if(wall && (wall.hp-=g.damage)<=0)r.walls.splice(r.walls.indexOf(wall),1)
  }
  r.channel.emit('shot',{id:p.id,slot:p.slot,origin,ends})
}
function move(r,p){
  const u=p.input
  p.yaw=clamp(u.yaw,1e6)
  p.pitch=clamp(u.pitch,1.48)
  p.aim=!!u.aim
  const space=(x,z)=>!terrain.some(b=>overlap(x,z,b))&&!r.walls.some(w=>w.parts.some(b=>overlap(x,z,b)))
  const overlap=(x,z,b)=>b.y<1&&Math.hypot(Math.max(0,Math.abs(x-b.x)-b.w/2),Math.max(0,Math.abs(z-b.z)-b.d/2))<.95
  p.prone=!!u.prone&&!p.y&&space(p.x,p.z)
  p.flat=Math.max(0,Math.min(1,p.flat+(p.prone?1:-1)*3/HZ))
  p.crouch=!!u.crouch && !p.y&&!p.flat
  p.sprint=!!u.sprint && !p.aim && !p.crouch && !p.flat && !u.fire
  p.slot=p.owned.includes(u.slot)?u.slot:p.slot
  if(u.jump&&!p.y&&!p.crouch&&!p.flat)p.vy=6
  u.jump=false
  p.vy-=17/HZ
  p.y=Math.max(0,p.y+p.vy/HZ)
  if(!p.y)p.vy=0
  const x=clamp(u.right), z=clamp(u.forward), length=Math.hypot(x,z)
  const speed=(p.flat?1.35:p.crouch||p.aim?CROUCH:p.sprint?SPRINT:SPEED)/Math.max(1,length)
  const s=Math.sin(p.yaw), c=Math.cos(p.yaw)
  const free=(a,b)=>Math.hypot(a,b)<LIMIT&&!blocked(a,b,p.y,terrain)&&!r.walls.some(w=>blocked(a,b,p.y,w.parts))
  const gain=1-Math.exp(-(p.y?4:length?14:23)/HZ)
  p.vx+=((x*c+z*s)*speed-p.vx)*gain
  p.vz+=((x*s-z*c)*speed-p.vz)*gain
  const nx=p.x+p.vx/HZ,nz=p.z+p.vz/HZ
  if(free(nx,p.z)&&(!p.flat||space(nx,p.z)))p.x=nx
  else p.vx=0
  if(free(p.x,nz)&&(!p.flat||space(p.x,nz)))p.z=nz
  else p.vz=0
  p.moving=Math.hypot(p.vx,p.vz)>.1
  if(u.heal&&p.meds&&p.hp<100){p.meds--;p.hp=Math.min(100,p.hp+45)}
  u.heal=false
  if(u.wall&&p.gloo){
    const parts=panels(p.x,p.z,p.yaw)
    if(!live(r).some(q=>blocked(q.x,q.z,q.y,parts)||q.flat&&parts.some(b=>overlap(q.x,q.z,b))) &&
       !parts.some(b=>blocked(b.x,b.z,0,terrain))){
      p.gloo--
      r.walls.push({id:++r.serial,hp:300,parts})
      r.channel.emit('wall',{id:p.id})
    }
  }
  u.wall=false
  for(const l of r.loot){
    if(distance(p,l)>1.65||p.owned.includes(l.type))continue
    if(l.type===3)p.meds++
    else if(l.type===4)p.gloo++
    else {p.owned.push(l.type);p.slot=l.type}
    r.loot.splice(r.loot.indexOf(l),1)
    r.channel.emit('pickup',{id:p.id,type:l.type})
    break
  }
}
function tick(r){
  r.time=++r.frame/HZ
  for(const p of live(r))move(r,p)
  for(const p of live(r)){
    if(r.phase!=='playing')return
    if(!p.hp)continue
    if(r.frame%HZ===0 && (zoneAt(r.time)===0||Math.hypot(p.x,p.z)>zoneAt(r.time)))
      hurt(r,p,5+Math.floor(r.time/45)*3)
    if(p.hp&&p.input.fire&&r.phase==='playing')fire(r,p)
    p.input.trigger=false
  }
  if(r.phase==='playing')r.channel.volatile.emit('state',snapshot(r))
}
export function manageRooms(io){
  const rooms=new Map()
  io.on('connection',socket=>{
    const {id:userId,username}=socket.data.user
    let room,player
    const fail=error=>socket.emit('problem',error)
    socket.on('join',code=>{
      if(room)return fail('Leave your current room first')
      if(code===null){
        if(rooms.size>=10000)return fail('All codes in use')
        do { code=String(randomInt(10000)).padStart(4,'0') } while(rooms.has(code))
        rooms.set(code,{code,phase:'waiting',players:[],channel:io.to(code)})
      }
      const r=rooms.get(code)
      if(!r)return fail('Room not found')
      if(r.phase!=='waiting'||r.players.length>=24)return fail('Room closed or full')
      if(r.players.some(p=>p.userId===userId))return fail('Name already in room')
      room=r
      player={id:socket.id,userId,username}
      room.players.push(player)
      socket.join(code)
      lobby(room)
    })
    socket.on('start',()=>{
      if(room?.phase!=='waiting'||room.players[0]!==player)return
      if(room.players.length<2)return fail('Waiting for another player')
      Object.assign(room,{phase:'playing',time:0,frame:0,serial:0,walls:[],loot:[...drops]})
      room.players.forEach((p,i)=>{
        const a=2*Math.PI*i/room.players.length
        const yaw=-a
        Object.assign(p,{x:88*Math.sin(a),z:88*Math.cos(a),y:0,vy:0,yaw,pitch:0,
          input:{yaw},vx:0,vz:0,flat:0,hp:100,kills:0,slot:0,owned:[0],meds:1,gloo:2,nextShot:0})
      })
      room.channel.emit('begin',snapshot(room))
    })
    socket.on('input',u=>{
      if(room?.phase!=='playing'||!player.hp||!u||typeof u!=='object')return
      for(const key of ['jump','heal','wall','trigger'])u[key]=!!(u[key]||player.input[key])
      if(u.trigger)u.fire=true
      if(u.slot===undefined)u.slot=player.input.slot
      player.input=u
    })
    function leave(){
      if(!room)return
      const r=room
      socket.leave(r.code)
      if(r.phase==='waiting'){
        r.players.splice(r.players.indexOf(player),1)
        lobby(r)
      }else if(r.phase==='playing')hurt(r,player,100,null,false,'disconnect')
      if(!io.sockets.adapter.rooms.has(r.code))rooms.delete(r.code)
      room=player=null
    }
    socket.on('leave',leave)
    socket.on('disconnect',leave)
  })
  setInterval(()=>{
    for(const r of rooms.values())if(r.phase==='playing')tick(r)
  },1000/HZ).unref()
}
