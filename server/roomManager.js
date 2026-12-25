import { randomInt } from 'node:crypto'
import { saveMatch } from './db.js'
import { HZ,SPEED,SPRINT,CROUCH,LIMIT,guns,zoneAt,terrain,drops,panels,box,blocked,ray } from '../public/js/config.js'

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
  const origin={x:p.x,y:p.y+(p.crouch?1.09:1.62),z:p.z}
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
      const h=q.crouch?.88:1.41
      const body=ray(origin,dir,box(q.x,q.z,.75,.65,h,'body',q.y))
      const skull=ray(origin,dir,box(q.x,q.z,.48,.48,.46,'head',q.y+h))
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
  p.crouch=!!u.crouch && !p.y
  p.sprint=!!u.sprint && !p.aim && !p.crouch && !u.fire
  p.slot=p.owned.includes(u.slot)?u.slot:p.slot
  if(u.jump&&!p.y&&!p.crouch)p.vy=6
  u.jump=false
  p.vy-=17/HZ
  p.y=Math.max(0,p.y+p.vy/HZ)
  if(!p.y)p.vy=0
  const x=clamp(u.right), z=clamp(u.forward), length=Math.hypot(x,z)
  const speed=(p.crouch||p.aim?CROUCH:p.sprint?SPRINT:SPEED)/HZ/Math.max(1,length)
  const s=Math.sin(p.yaw), c=Math.cos(p.yaw)
  const free=(a,b)=>Math.hypot(a,b)<LIMIT&&!blocked(a,b,p.y,terrain)&&!r.walls.some(w=>blocked(a,b,p.y,w.parts))
  const nx=p.x+(x*c+z*s)*speed,nz=p.z+(x*s-z*c)*speed
  if(free(nx,p.z))p.x=nx
  if(free(p.x,nz))p.z=nz
  p.moving=length>.01
  if(u.heal&&p.meds&&p.hp<100){p.meds--;p.hp=Math.min(100,p.hp+45)}
  u.heal=false
  if(u.wall&&p.gloo){
    const parts=panels(p.x,p.z,p.yaw)
    if(!live(r).some(q=>blocked(q.x,q.z,q.y,parts)) &&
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
          input:{yaw},hp:100,kills:0,slot:0,owned:[0],meds:1,gloo:2,nextShot:0})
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
