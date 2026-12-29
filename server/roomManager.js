import { randomInt } from 'node:crypto'
import { saveMatch,readRooms,persistRoom } from './db.js'
import { moveHorizontal,crawlSpace,clearLine,ZONE_SECONDS,attachments,capacity,optics,prices,rounds,HZ,guns,zoneAt,terrain,drops,panels,eyePoint,hitDistances,blocked,ray } from '../public/js/config.js'

const live=r=>r.players.filter(p=>p.hp>0)
const clamp=(n,m=1)=>Number.isFinite(n)?Math.max(-m,Math.min(n,m)):0
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
const teamSize=12
function assignTeam(members){
  const x=members.filter(m=>m.team==='X').length
  return x<=members.length-x?'X':'Y'
}
const memberships=new Map()
export const roomFor=id=>memberships.get(id)?.code
function lobby(r){
  const players=r.members.map(({id,username,team,socket})=>({id,username,team,online:!!socket?.connected}))
  r.channel.emit('lobby',{code:r.code,players,rules:r.rules,phase:r.phase})
}
function snapshot(r){
  const players=r.players.map(({input,userId,nextShot,vy,...state})=>state)
  return {players,rules:r.rules,time:r.time,radius:r.rules.zone?zoneAt(r.time):null,grenades:r.grenades,walls:r.walls,loot:r.loot.map(l=>l.id)}
}
function finish(r){
  r.phase='saving'
  const survivors=live(r)
  const winningTeam=survivors[0]?.team
  const winner=survivors.length===1?survivors[0]:null
  if(winner){
    winner.placement=1
    winner.survival_seconds=Math.floor(r.time)
  }
  if(winningTeam)for(const p of r.players){
    p.placement=p.team===winningTeam?1:2
    p.survival_seconds??=Math.floor(r.time)
  }
  const results=r.players.map(({userId,username,placement,kills,survival_seconds})=>
    ({userId,username,placement,kills,survival_seconds}))
  r.channel.emit('end',{winningTeam,winner:winner?.id,results,state:snapshot(r)})
  saveMatch(r.code,results.filter(row=>row.userId!=null)).then(()=>r.channel.emit('saved',true)).catch(err=>{
    console.error('Match save failed',r.code,err.message)
    r.channel.emit('saved',false)
  }).finally(()=>{
    if(r.phase==='saving'){r.phase='waiting';lobby(r)}
  })
}
function hurt(r,p,amount,killer,head=false,cause='zone'){
  if(killer?.team&&killer.team===p.team)return
  if(!p.hp || r.phase!=='playing')return
  const damage=Math.min(amount,p.hp)
  p.hp-=damage
  p.healing=0
  p.lastHit=r.time
  r.channel.emit('hit',{id:p.id,from:killer?.id,damage,head})
  if(p.hp)return
  p.survival_seconds=Math.floor(r.time)
  p.placement=live(r).length+1
  if(killer)killer.kills++
  r.channel.emit('kill',{victim:p.username,killer:killer?.username,cause:killer&&cause==='zone'?'gun':cause})
  if(p.team){
    if(!live(r).some(q=>q.team===p.team))finish(r)
  }else if(p.placement===2||(!p.bot&&r.players.some(q=>q.bot)))finish(r)
}
// Ammo totals include the loaded magazine. Unlimited reserve still requires a reload.
function equip(p,i){
  if(p.slot!==i)p.reload=0
  p.slot=i
}
function startReload(r,p){
  const i=p.slot,g=guns[i]
  if(p.reload||p.healing||p.loaded[i]>=capacity(p))return
  if(!r.rules.ammo&&p.ammo[i]<=p.loaded[i])return
  p.reload=1
  r.channel.emit('reload',{id:p.id,slot:i})
}
function fire(r,p){
  const g=guns[p.slot]
  if(!p.owned.includes(p.slot)||r.time<p.nextShot)return
  if(p.reload||p.healing)return
  if(!p.loaded[p.slot])return startReload(r,p)
  p.loaded[p.slot]--
  if(!r.rules.ammo)p.ammo[p.slot]--
  p.nextShot=r.time+g.interval/1000
  const origin=eyePoint(p)
  const jitter=()=>p.aim&&g.pellets===1?0:g.spread*(p.mods[p.slot]&2?.7:1)*(p.aim?.55:1)*(Math.random()*2-1)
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
      if(q===p||p.team&&q.team===p.team)continue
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
  r.channel.emit('shot',{id:p.id,slot:p.slot,mods:p.mods[p.slot],origin,ends})
  if(!p.loaded[p.slot]&&r.phase==='playing')startReload(r,p)
}
function move(r,p){
  const u=p.input
  p.yaw=clamp(u.yaw,1e6)
  p.pitch=clamp(u.pitch,1.48)
  const interrupt=u.frag||u.fire||u.jump||u.wall||u.aim||Math.hypot(clamp(u.forward),clamp(u.right))>.05
  if(interrupt)p.healing=0
  if(u.heal&&p.hp<100&&p.meds&&!p.y&&!interrupt&&!p.healing)p.healing=1
  u.heal=false
  if(p.healing){
    p.healing-=1/(3*HZ)
    if(p.healing<.0001){
      p.healing=0;p.meds--;p.hp=Math.min(100,p.hp+45)
      r.channel.emit('healed',p.id)
    }
  }
  p.aim=!!u.aim&&guns[p.slot].pellets===1
  const overlap=(x,z,b)=>b.y<1&&Math.hypot(Math.max(0,Math.abs(x-b.x)-b.w/2),Math.max(0,Math.abs(z-b.z)-b.d/2))<.95
  p.prone=!!u.prone&&!p.y&&crawlSpace(r.walls,p.x,p.z)
  p.flat=Math.max(0,Math.min(1,p.flat+(p.prone?1:-1)*3/HZ))
  p.crouch=!!u.crouch && !p.y&&!p.flat
  p.sprint=!p.healing && !!u.sprint && !p.aim && !p.crouch && !p.flat && !u.fire
  if(p.owned.includes(u.slot))equip(p,u.slot)
  if(p.healing||u.frag||u.wall){p.reload=0;u.reload=false}
  if(p.reload){
    const i=p.slot,g=guns[i]
    p.reload=Math.max(0,p.reload-1/(HZ*g.reload))
    if(p.reload<.00001){
      p.reload=0
      p.loaded[i]=r.rules.ammo?capacity(p):Math.min(capacity(p),p.ammo[i])
    }
  }
  delete u.slot
  if(u.jump&&!p.y&&!p.crouch&&!p.flat&&!p.pushOff)p.pushOff=1
  if(p.pushOff){
    if(p.crouch||p.flat||p.healing)p.pushOff=0
    else if((p.pushOff-=.25)<=0){p.pushOff=0;p.vy=6;p.takeoff=r.time}
  }
  u.jump=false
  p.vy-=17/HZ
  p.y=Math.max(0,p.y+p.vy/HZ)
  if(!p.y)p.vy=0
  moveHorizontal(p,u,r.walls)
  if(Number.isSafeInteger(u.seq))p.ack=u.seq
  if(u.frag)throwFrag(r,p)
  u.frag=false
  if(u.wall&&(p.gloo||r.rules.walls)&&r.time>=(p.wallReady||0)){
    const parts=panels(p.x,p.z,p.yaw)
    if(!live(r).some(q=>blocked(q.x,q.z,q.y,parts)||q.flat&&parts.some(b=>overlap(q.x,q.z,b))) &&
       !parts.some(b=>blocked(b.x,b.z,0,terrain))){
      if(!r.rules.walls)p.gloo--
      p.wallReady=r.time+.45
      p.lastThrow=r.time
      if(r.walls.length>=48)r.walls.shift()
      r.walls.push({id:++r.serial,hp:300,parts})
      r.channel.emit('wall',{id:p.id})
    }
  }
  u.wall=false
  for(const l of r.loot){
    if(Math.abs(p.x-l.x)>2.35||distance(p,l)>2.35||p.y>1.4)continue
    p.lastPickup=r.time
    if(l.type===3)p.meds++
    else if(l.type===4)p.gloo++
    else {
      if(!p.owned.includes(l.type))p.owned.push(l.type)
      p.ammo[l.type]+=rounds[l.type]
      equip(p,l.type)
    }
    r.loot.splice(r.loot.indexOf(l),1)
    r.channel.emit('pickup',{id:p.id,type:l.type})
    break
  }
}
// Solo opponents share the movement, cover, damage and reload simulation.
function think(r,p){
  if(r.frame%6!==1)return
  const eye=eyePoint(p)
  let target,range=Infinity,closest,near=Infinity
  for(const q of r.players){
    if(q===p||!q.hp)continue
    const d=distance(p,q)
    if(d<near){near=d;closest=q}
    if(d<range&&d<83&&clearLine(eye,eyePoint(q),r.walls)){target=q;range=d}
  }
  const retreat=r.rules.zone&&Math.hypot(p.x,p.z)>Math.max(3,zoneAt(r.time)-12)
  const goal=retreat?{x:0,z:0}:target||closest||{x:0,z:0}
  const u={yaw:Math.atan2(goal.x-p.x,p.z-goal.z),forward:1,sprint:true}
  if(target&&!retreat){
    const t=eyePoint(target)
    const err=Math.min(.064,1.25/Math.max(1,range))
    u.yaw+=(Math.random()-.5)*err*2
    u.pitch=Math.atan2(t.y-eye.y-.23,range)+(Math.random()-.5)*err
    u.aim=range<48
    u.forward=range>22?1:range<7?-.6:0
    u.right=Math.sin(r.time*1.6+p.bot)*.8
    u.fire=range<55&&r.time>4&&Math.random()<.31
    u.sprint=false
    if(range>18&&guns[p.slot].pellets>1)u.slot=0
  }else{
    if(p.input.forward&&Math.hypot(p.vx,p.vz)<.7&&r.time>.75){
      p.detour=r.time+1.1
      p.side=Math.random()>.5?1:-1
    }
    if(p.detour>r.time){u.yaw+=p.side*1.53;u.jump=!p.y}
  }
  if(!p.loaded[p.slot])u.reload=true
  p.input=u
}

function throwFrag(r,p){
  if(!p.frags||r.time<(p.wallReady||0))return
  const eye=eyePoint(p),speed=19*Math.cos(p.pitch)
  p.frags--;p.wallReady=r.time+.5;p.lastThrow=r.time
  r.grenades.push({...eye,id:++r.serial,owner:p.id,until:r.time+1.85,
    vx:speed*Math.sin(p.yaw),vz:-speed*Math.cos(p.yaw),vy:6+14*Math.sin(p.pitch)})
}
function grenades(r){
  for(let i=r.grenades.length-1;i>=0;i--){
    const g=r.grenades[i]
    const next={x:g.x+g.vx/HZ,z:g.z+g.vz/HZ,y:g.y+g.vy/HZ}
    if(!clearLine(g,next,r.walls)){
      g.vx*=-.23;g.vz*=-.23;g.vy=-1
    }else{
      Object.assign(g,next)
      g.vy-=18/HZ
      if(g.y<.12){g.y=.12;g.vy=Math.abs(g.vy)*.22;g.vx*=.48;g.vz*=.48}
    }
    if(r.time<g.until)continue
    r.grenades.splice(i,1)
    r.channel.emit('blast',{x:g.x,y:g.y,z:g.z})
    const owner=r.players.find(q=>q.id===g.owner)
    for(const q of live(r)){
      const to=eyePoint(q),d=Math.hypot(g.x-q.x,g.y-to.y,g.z-q.z)
      if(d<8&&clearLine(g,to,r.walls))hurt(r,q,Math.ceil(135*(1-d/8)),owner===q?null:owner,false,'grenade')
      if(r.phase!=='playing')return
    }
  }
}

// Use reliable updates for inventory, loot and cover. Motion packets may
// be dropped under congestion without losing purchases or wall changes.
const round3=n=>Math.round(n*1000)/1000
const round2=n=>Math.round(n*100)/100
function gearStamp(p){
  return p.slot+'|'+p.credits+'|'+p.meds+'|'+p.gloo+'|'+p.frags+'|'+p.parts+'|'+
    p.owned.join('.')+'|'+p.mods.join('.')+'|'+p.sights.join('.')+'|'+
    p.unlocks.join('.')+'|'+p.ammo.join('.')+'|'+p.loaded.join('.')
}
function broadcast(r){
  const equipment=[],players=[]
  for(const p of r.players){
    const {id,x,y,z,yaw,pitch,vx,vz,hp,slot,flat,crouch,prone,sprint,moving,aim,healing,reload,
      ack,pushOff,takeoff,lastThrow,lastHit,lastPickup,kills}=p
    players.push({id,x:round3(x),y:round3(y),z:round3(z),yaw:round3(yaw),pitch:round3(pitch),
      vx:round2(vx),vz:round2(vz),hp,slot,flat:round2(flat),crouch,prone,sprint,moving,aim,
      healing:round2(healing),reload:round2(reload),ack,pushOff,takeoff,lastThrow,lastHit,lastPickup,kills})
    const signature=gearStamp(p)
    if(r.gear.get(id)!==signature){
      const {owned,credits,mods,sights,parts,unlocks,ammo,loaded,meds,gloo,frags}=p
      equipment.push({id,owned,credits,mods,sights,parts,unlocks,ammo,loaded,meds,gloo,frags})
      r.gear.set(id,signature)
    }
  }
  const stamp=r.walls.map(w=>w.id+'-'+w.hp).join(',')+'/'+r.loot.length
  if(stamp!==r.stamp||equipment.length){
    const change={equipment}
    if(stamp!==r.stamp){change.walls=r.walls;change.loot=r.loot.map(l=>l.id);r.stamp=stamp}
    r.channel.emit('world',change)
  }
  r.channel.volatile.emit('state',{players,time:round2(r.time),radius:r.rules.zone?round2(zoneAt(r.time)):null,
    grenades:r.grenades.map(({id,x,y,z})=>({id,x:round2(x),y:round2(y),z:round2(z)}))})
}

function tick(r){
  r.time=++r.frame/HZ
  for(const p of live(r)){
    if(p.bot)think(r,p)
    move(r,p)
  }
  grenades(r)
  for(const p of live(r)){
    if(r.phase!=='playing')return
    if(!p.hp)continue
    if(r.rules.zone&&r.frame%HZ===0 && (zoneAt(r.time)===0||Math.hypot(p.x,p.z)>zoneAt(r.time)))
      hurt(r,p,5+Math.floor(r.time/ZONE_SECONDS)*3)
    if(p.hp&&p.input.fire&&r.phase==='playing')fire(r,p)
    // A trigger and reload may arrive together. Spend the shot before
    // checking whether the magazine needs refilling.
    if(p.hp&&p.input.reload&&r.phase==='playing')startReload(r,p)
    p.input.reload=false
    p.input.trigger=false
  }
  if(r.phase==='playing')broadcast(r)
}
export async function manageRooms(io){
  const rooms=new Map()
  function make(code,members=[],banned=[],rules={}){
    const assigned=members.filter(m=>m.team==='X'||m.team==='Y')
    for(const m of members)if(!assigned.includes(m)){m.team=assignTeam(assigned);assigned.push(m)}
    const room={code,members,banned,rules:{teams:true,zone:true,ammo:true,walls:false,shop:true,...rules},phase:'waiting',players:[],channel:io.to(code)}
    rooms.set(code,room)
    for(const m of members)memberships.set(m.userId,room)
    return room
  }
  for(const {code,members,banned,rules} of await readRooms())make(code,members,banned,rules)

  // Serialize roster changes, leaving the simulation independent of DB latency.
  let changes=Promise.resolve()
  io.on('connection',socket=>{
    const {id:userId,username}=socket.data.user
    const fail=error=>socket.emit('problem',error)
    const current=()=>{
      const r=memberships.get(userId)
      return r?.members.some(m=>m.socket===socket)?r:null
    }
    function command(name,fn){
      socket.on(name,arg=>{
        changes=changes.then(()=>socket.connected&&fn(arg)).catch(err=>{
          console.error('Room update failed',err.message)
          fail('Room update failed. Please retry.')
        })
      })
    }
    function attach(r,m){
      if(!socket.connected)return
      if(m.socket&&m.socket!==socket)m.socket.disconnect(true)
      m.socket=socket
      socket.join(r.code)
      socket.emit('seat',m.id)
      lobby(r)
      if(r.phase==='playing'&&r.players.some(p=>p.id===m.id))socket.emit('begin',snapshot(r))
    }
    command('join',async code=>{
      const existing=memberships.get(userId)
      if(existing){
        const m=existing.members.find(m=>m.userId===userId)
        if(m.socket?.connected&&m.socket!==socket)return fail('Already playing on another device.')
        return attach(existing,m)
      }
      if(code==='resume')return socket.emit('removed','Room membership ended.')
      const create=code===null
      if(create){
        if(rooms.size>=10000)return fail('All codes in use')
        do { code=String(randomInt(10000)).padStart(4,'0') } while(rooms.has(code))
      }
      let r=rooms.get(code)
      if(!create){
        if(!r)return fail('Room not found')
        const returning=r.players.some(p=>p.userId===userId)
        if((r.phase!=='waiting'&&!returning)||r.members.length>=2*teamSize)return fail('Match in progress or room full.')
      }
      const m={id:socket.id,userId,username,team:assignTeam(r?.members||[])}
      const members=[...(r?.members||[]),m]
      await persistRoom(code,members,r?.banned||[],r?.rules)
      if(!r)r=make(code)
      r.members=members
      memberships.set(userId,r)
      attach(r,m)
    })
    command('team',async team=>{
      const r=current()
      if(!r||r.phase!=='waiting'||!r.rules.teams||!['X','Y'].includes(team))return
      const member=r.members.find(m=>m.socket===socket)
      if(member.team===team)return
      if(r.members.filter(m=>m.team===team).length>=teamSize)return fail('That team is full.')
      await persistRoom(r.code,r.members.map(m=>m===member?{...m,team}:m),r.banned,r.rules)
      member.team=team
      lobby(r)
    })
    command('rules',async rules=>{
      const r=current()
      if(!r||r.phase!=='waiting'||r.members[0].socket!==socket)return
      if(!['walls','ammo','shop','zone'].every(k=>typeof rules?.[k]==='boolean'))return
      const next={teams:typeof rules.teams==='boolean'?rules.teams:r.rules.teams,zone:rules.zone,walls:rules.walls,ammo:rules.ammo,shop:rules.shop}
      await persistRoom(r.code,r.members,r.banned,next)
      r.rules=next
      lobby(r)
    })
    socket.on('cycleSight',()=>{
      const r=current()
      if(r?.phase!=='playing')return
      const p=r.players.find(q=>q.userId===userId)
      if(!p?.hp)return
      const slot=p.slot
      if(guns[slot].pellets>1)return fail('Shotguns use hip fire')
      for(let step=1;step<optics.length;step++){
        const id=(p.sights[slot]+step)%optics.length
        if(id===guns[slot].stock||p.unlocks.includes(id)){
          p.sights[slot]=id
          return
        }
      }
      fail('No other sight available for this gun.')
    })
    socket.on('attachment',data=>{
      const r=current()
      if(r?.phase!=='playing'||!r.rules.shop)return
      const p=r.players.find(q=>q.userId===userId)
      const id=data?.id
      if(!p?.hp||!Number.isInteger(id)||!attachments[id]||typeof data.on!=='boolean')return
      const slot=p.slot,bit=1<<id
      if(data.slot!==slot)return fail('Weapon changed. Try again.')
      if(!!(p.mods[slot]&bit)===data.on)return
      if(!(p.parts&bit)){
        const cost=attachments[id].price
        if(cost>p.credits)return fail('Insufficient credits')
        p.credits-=cost
        p.parts|=bit
      }
      p.mods[slot]^=bit
      if(id===2){
        // The total already includes loaded rounds. Excess goes back into reserve.
        p.loaded[slot]=Math.min(p.loaded[slot],capacity(p))
        if(data.on)startReload(r,p)
        else if(p.loaded[slot]>=capacity(p))p.reload=0
      }
      socket.emit('fitted',{id,on:data.on})
    })
    socket.on('optic',data=>{
      const r=current()
      if(r?.phase!=='playing'||!r.rules.shop)return
      const p=r.players.find(q=>q.userId===userId)
      const id=data?.id
      if(!p?.hp||!Number.isInteger(id)||!optics[id])return
      if(data.slot!==p.slot)return fail('Weapon changed. Reopen the armory.')
      if(guns[p.slot].pellets>1)return fail("Shotguns do not accept optics")
      const included=id===guns[p.slot].stock||p.unlocks.includes(id)
      if(!included){
        if(p.credits<optics[id].price)return fail('Insufficient credits')
        p.credits-=optics[id].price
        p.unlocks.push(id)
      }
      p.sights[p.slot]=id
      socket.emit('mounted',id)
    })
    socket.on('buy',i=>{
      const r=current()
      if(r?.phase!=='playing'||!r.rules.shop||!Number.isInteger(i)||i<0||i>=guns.length)return
      const p=r.players.find(p=>p.userId===userId)
      if(!p?.hp)return
      const owned=p.owned.includes(i)
      const cost=owned?(r.rules.ammo?0:100):prices[i]
      if(cost>p.credits)return fail('Insufficient credits')
      p.credits-=cost
      if(!owned)p.owned.push(i)
      if(cost)p.ammo[i]+=rounds[i]
      equip(p,i)
      delete p.input.slot
      p.lastPickup=r.time
      socket.emit('bought',i)
    })
    command('start',()=>{
      const r=current()
      if(!r||r.phase!=='waiting'||r.members[0].socket!==socket)return
      const online=r.members.filter(m=>m.socket?.connected)
      const teams=r.rules.teams&&online.length>1
      if(teams&&online.every(m=>m.team===online[0].team))return fail('Join both teams before starting.')
      const counts={X:0,Y:0}
      for(const m of online)counts[m.team]++
      const index={X:0,Y:0}
      if(online.length===1){
        for(let i=1;i<=3;i++)online.push({id:'bot-'+i,username:'CPU · '+['Kite','Flint','Echo'][i-1],bot:i})
      }
      Object.assign(r,{phase:'playing',time:0,frame:0,serial:0,gear:new Map(),stamp:null,grenades:[],walls:[],loot:[...drops]})
      r.players=online.map(({id,userId,username,bot,team},i)=>{
        if(!teams)team=null
        const a=teams?(team==='X'?0:Math.PI)+(index[team]++-(counts[team]-1)/2)*.052:2*Math.PI*i/online.length
        const yaw=-a
        return {id,userId,username,bot,team,frags:2,x:88*Math.sin(a),z:88*Math.cos(a),y:0,vy:0,yaw,pitch:0,
          input:{yaw},vx:0,vz:0,flat:0,hp:100,kills:0,slot:0,owned:[0],mods:guns.map(()=>0),parts:0,unlocks:[0],sights:guns.map(g=>g.stock||0),credits:1500,ammo:rounds.map((n,i)=>i?0:n),loaded:guns.map(g=>g.mag),reload:0,meds:1,gloo:2,healing:0,nextShot:0}
      })
      lobby(r)
      r.channel.emit('begin',snapshot(r))
    })
    socket.on('input',u=>{
      const r=current()
      if(r?.phase!=='playing'||!u||typeof u!=='object')return
      const player=r.players.find(p=>p.userId===userId)
      if(!player?.hp)return
      for(const key of ['jump','heal','wall','frag','trigger','reload'])u[key]=!!(u[key]||player.input[key])
      if(u.trigger)u.fire=true
      if(u.frag||u.wall){u.fire=false;u.trigger=false}
      if(u.slot===undefined)u.slot=player.input.slot
      player.input=u
    })
    async function remove(kick,id){
      const r=current()
      if(!r||kick&&r.members[0].socket!==socket)return
      const m=r.members.find(member=>kick?member.id===id:member.userId===userId)
      if(!m||kick&&m===r.members[0])return
      const members=r.members.filter(other=>other!==m)
      if(m===r.members[0]){
        const next=members.findIndex(other=>other.socket?.connected)
        if(next>0)members.unshift(...members.splice(next,1))
      }
      await persistRoom(r.code,members,[],r.rules)
      r.members=members
      memberships.delete(m.userId)
      m.socket?.leave(r.code)
      m.socket?.emit('removed',kick?'Removed by host. You can rejoin using the room code.':'You left the room.')
      const p=r.players.find(p=>p.userId===m.userId)
      if(p&&r.phase==='playing')hurt(r,p,100,null,false,kick?'kick':'left')
      if(!members.length)rooms.delete(r.code)
      else lobby(r)
    }
    command('leave',()=>remove(false))
    command('kick',id=>remove(true,id))
    command('closeRoom',async()=>{
      const r=current()
      if(!r||r.members[0].socket!==socket)return
      await persistRoom(r.code,[],[])
      r.phase='closed'
      rooms.delete(r.code)
      for(const m of r.members){
        memberships.delete(m.userId)
        m.socket?.leave(r.code)
        m.socket?.emit('removed','Room closed by the host.')
      }
    })
    socket.on('disconnect',()=>{
      const r=current()
      if(!r)return
      const m=r.members.find(m=>m.socket===socket)
      m.socket=null
      const p=r.players.find(p=>p.userId===userId)
      if(p)p.input={yaw:p.yaw,pitch:p.pitch,crouch:p.crouch,prone:p.prone}
      lobby(r)
    })
  })
  // Anchor the next tick to elapsed time so timer delays don't accumulate.
  const step=1000/HZ
  let deadline=performance.now()+step
  function simulate(){
    for(const r of rooms.values())if(r.phase==='playing')tick(r)
    const now=performance.now()
    deadline+=step
    if(deadline<now-step)deadline=now+step
    setTimeout(simulate,Math.max(1,deadline-now)).unref()
  }
  setTimeout(simulate,step).unref()
}
