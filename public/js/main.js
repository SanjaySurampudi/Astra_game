import * as T from 'three'
import {moveHorizontal,clearLine,eyePoint,hitDistances,attachments,optics,HZ,prices,guns,rounds} from './config.js'
import {arena} from './arena.js'
import {soldier,shoulderCamera} from './character.js'
import {controls,tracers,labels} from './weapons.js'
import {gameAudio} from './audio.js'
import {connect,request,signedIn,forget,setting,saveSettings,loadSettings} from './network.js'
import {drawLens,$,modal,historyPanel,feed,damage,hud,results,mobileLayout} from './ui.js'

const mobile=matchMedia('(pointer:coarse)').matches||navigator.maxTouchPoints>0&&innerWidth<1024
document.body.classList.toggle('mobile',mobile)
const canvas=$('game'),renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:"high-performance"})
const scene=new T.Scene(),camera=new T.PerspectiveCamera(70,1,.055,500)
const qualityKey=mobile?'mobileQuality':'desktopQuality'
const defaultQuality=mobile?'smooth':'standard'
const presets={
  smooth:{pixels:mobile?390000:800000,range:34,dpr:1},
  standard:{pixels:mobile?720000:1350000,range:58,dpr:1.35},
  ultra:{pixels:mobile?1600000:3100000,range:105,dpr:2}
}
let quality=presets[defaultQuality],scale=1,frames=0,sample=0,slow=0,fast=0
function applyVideo(){
  quality=presets[setting(qualityKey)||defaultQuality]
  $('fps').hidden=setting('showFPS')===false
  scale=1;frames=sample=slow=fast=0
  resize()
}
function measure(now){
  if(!sample){sample=now;return}
  frames++
  if(now-sample<1000)return
  const fps=Math.round(1000*frames/(now-sample))
  $('fps').textContent=fps+' FPS'
  frames=0;sample=now
  slow=fps<48?slow+1:0
  fast=fps>=57?fast+1:0
  if(slow>=1&&scale>.55||fast>=6&&scale<1){
    scale=Math.max(.55,Math.min(1,scale+(slow?-.11:.08)))
    slow=fast=0
    resize()
  }
}
function resize(){
  renderer.setPixelRatio(scale*Math.min(devicePixelRatio,quality.dpr,Math.sqrt(quality.pixels/(innerWidth*innerHeight))))
  renderer.setSize(innerWidth,innerHeight,false)
  camera.aspect=innerWidth/innerHeight
  camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize',resize)
const sound=gameAudio(),units=new Map(),follow=shoulderCamera(camera)
let seat,roomInfo,socket,state,me,map,effects,ended=false,muted=false,code,noticeTimer
const active=()=>!!me?.hp&&!ended&&!$('modal').open&&!layout.blocked()
function assist(yaw,pitch,opening=false){
  if(!active()||me.healing||me.reload)return
  const power=optics[currentSight()].power
  const from=eyePoint(me),c=Math.cos(pitch)
  const dir={x:Math.sin(yaw)*c,y:Math.sin(pitch),z:-Math.cos(yaw)*c}
  let best=Math.cos(opening ? .105 : .075/power),target
  for(const q of state.players){
    if(q===me||!q.hp||me.team&&q.team===me.team)continue
    const to=eyePoint(q)
    to.y-=q.flat>.5?.08:q.crouch?.28:.38
    const x=to.x-from.x,y=to.y-from.y,z=to.z-from.z,d=Math.hypot(x,y,z)
    if(!d||d>guns[me.slot].range)continue
    const score=(dir.x*x+dir.y*y+dir.z*z)/d
    if(score<=best||!clearLine(from,to,state.walls))continue
    best=score
    target={yaw:Math.atan2(x,-z),pitch:Math.atan2(y,Math.hypot(x,z))}
  }
  if(target&&state.players.some(q=>q!==me&&q.hp&&(!me.team||q.team!==me.team)&&Math.min(...hitDistances(q,from,dir))<guns[me.slot].range))return
  return target
}
const scopeAllowed=()=>!!me&&guns[me.slot].pellets===1
const stock=kind=>kind==='wall'?me.gloo||state.rules.walls:me.frags
const currentSight=()=>scopeAllowed()&&me.hp&&!me.reload&&!me.healing?me.sights[me.slot]:0
const input=controls(canvas,active,currentSight,cycleSight,()=>shop(true),scopeAllowed,assist,stock)
const layout=mobileLayout(input,()=>!!state&&!ended)
function message(text){$('message').textContent=text}
function notice(text){
  clearTimeout(noticeTimer)
  $('notice').textContent=text
  noticeTimer=setTimeout(()=>$('notice').textContent='',1700)
}
function reset(error='',stay=false){
  drawLens(0,false)
  layout.close()
  $('modal').close()
  if(!stay){
    socket?.removeAllListeners().disconnect()
    socket=null;roomInfo=null;seat=null
  }
  document.exitPointerLock?.()
  for(const {unit} of units.values())unit.dispose()
  units.clear()
  map?.dispose();effects?.dispose()
  map=effects=state=me=null
  ended=false
  for(const key of ['waiting','hud','result'])$(key).hidden=true
  canvas.hidden=true
  $('home').hidden=false
  $('entry').hidden=!signedIn()
  $('account').hidden=signedIn()
  $('tune').hidden=$('history').hidden=!signedIn()
  $('create').disabled=$('join').disabled=false
  $('feed').replaceChildren()
  message(error)
  if(stay&&roomInfo)renderRoom(roomInfo)
}
let nextHud=0
// Replay only control samples that the server hasn't processed yet.
const pending=[],predicted={}
let seq=0
function predict(u){
  predicted.yaw=u.yaw
  predicted.aim=u.aim
  predicted.crouch=u.crouch&&!predicted.y&&!predicted.flat
  predicted.sprint=u.sprint&&!u.aim&&!u.fire&&!predicted.crouch&&!predicted.flat&&!predicted.healing
  moveHorizontal(predicted,u,state.walls)
}
function sync(s){
  if(!state)nextHud=0
  if(s.rules){
    pending.length=0
    state=s
    me=s.players.find(p=>p.id===seat)
    seq=Math.max(seq,me?.ack||0)
    map.sync(s)
  }else{
    for(let i=0;i<s.players.length;i++)Object.assign(state.players[i],s.players[i])
    state.time=s.time;state.radius=s.radius;state.grenades=s.grenades
    s=state
  }
  if(me){
    Object.assign(predicted,me)
    while(pending.length&&pending[0].seq<=(me.ack||0))pending.shift()
    if(me.hp&&!ended)for(const u of pending)predict(u)
  }
  // Redraw the radar and HUD at 15 Hz while retaining 30 Hz world snapshots.
  if(me&&(ended||s.time>=nextHud)){
    hud(s,me,input.view().utility)
    nextHud=s.time+1/15-.001
  }
}
function distance(id){
  const p=state.players.find(q=>q.id===id)
  return Math.hypot(p.x-me.x,p.z-me.z)
}
function renderRoom(data){
  const host=data.players[0]?.id===seat
  $('entry').hidden=true
  $('waiting').hidden=false
  $('pin').textContent=data.code
  const roster=$('roster'),online=data.players.filter(p=>p.online)
  const teams=data.rules.teams,columns={}
  roster.replaceChildren()
  roster.classList.toggle('sides',teams)
  $('teams').checked=teams
  $('capacity').textContent=online.length+' online   •   '+data.players.length+' / 24 seats'+(teams?'   •   12 per side':'   •   Free-for-all')
  if(teams)for(const team of ['X','Y']){
    const col=document.createElement('section'),button=document.createElement('button')
    const members=data.players.filter(p=>p.team===team)
    const mine=members.some(p=>p.id===seat)
    button.textContent=(mine?'Your team ': 'Join ')+team+' · '+members.length+'/12'
    button.disabled=mine||members.length>=12||data.phase!=='waiting'
    button.onclick=()=>socket.emit('team',team)
    col.append(button);columns[team]=col;roster.append(col)
  }
  for(const [i,p] of data.players.entries()){
    const row=document.createElement('div')
    const name=document.createElement('span')
    name.textContent=p.username+(i===0?' • Host':'')+(!p.online?' • Offline':'')
    row.append(name)
    if(host&&i){
      const removeButton=document.createElement('button')
      removeButton.textContent='Remove'
      removeButton.onclick=()=>{if(confirm('Remove '+p.username+'? They can rejoin with the code.'))socket.emit('kick',p.id)}
      row.append(removeButton)
    }
    row.className='member'
    if(p.id===seat)name.textContent+=' • You'
    const parent=teams?columns[p.team]:roster
    parent.append(row)
  }
  $('rules').disabled=!host||data.phase!=='waiting'
  for(const key of ['walls','ammo','shop'])$(key).checked=data.rules[key]
  $('closeRoom').hidden=!host
  const missing=teams&&online.length>1&&online.every(p=>p.team===online[0].team)
  $('start').disabled=!host||data.phase!=='waiting'||missing
  $('safeZone').checked=data.rules.zone
  $('start').textContent=data.players.filter(p=>p.online).length===1?'Play vs 3 bots':'Start match'
  message(data.phase==='playing'?'Round in progress. You’re in the next round.':data.phase==='saving'?'Recording results…':
    missing?'Each team needs an online player.':!host?'Waiting for the host…':$('start').disabled?'Waiting for another player…':'')
}
const handlers={
  world({equipment,walls,loot}){
    if(!me||ended)return
    for(const gear of equipment){
      const p=state.players.find(q=>q.id===gear.id)
      if(p)Object.assign(p,gear)
    }
    if(walls){state.walls=walls;state.loot=loot;map.sync(state)}
  },
  blast(e){
    if(!me||ended)return
    map.blast(e);sound.blast(Math.hypot(e.x-me.x,e.z-me.z))
  },
  seat:id=>{seat=id},
  removed:reason=>reset(reason),
  connect_error:e=>{
    if(seat&&e.message==='Already connected in another tab.'){
      const pending=socket
      setTimeout(()=>{if(socket===pending&&!pending.connected)pending.connect()},1800)
      return
    }
    if(socket?.active){message('Reconnecting…');return}
    if(e.message==='Please log in again.')forget()
    reset(e.message)
  },
  disconnect:reason=>{
    if(reason==='io server disconnect'){forget();reset('Please log in again.');return}
    input.clear()
    if(state)notice('Reconnecting…')
    else message('Reconnecting…')
  },
  problem:error=>{
    if($('modal').open&&!$('market').hidden){$('modal').close();notice(error);return}
    if(!seat)reset(error)
    else if(state)notice(error)
    else message(error)
  },
  lobby(data){
    code=data.code
    roomInfo=data
    $('endRoom').hidden=data.players[0]?.id!==seat
    if(state&&!ended&&data.phase==='waiting')reset('',true)
    else if(!state)renderRoom(data)
  },
  begin(s){
    if(state)reset('',true)
    layout.close()
    $('modal').close()
    canvas.hidden=false
    $('home').hidden=true
    $('hud').hidden=false
    applyVideo();$('fps').textContent='… FPS'
    map=arena(scene,quality===presets.smooth);effects=tracers(scene)
    for(const [i,p] of s.players.entries())units.set(p.id,{unit:soldier(scene,i),pose:{...p,resetCamera:true}})
    sync(s);input.reset(me.yaw)
    layout.refresh()
    notice(me.team?'Team '+me.team+' • Cyan markers are allies':'Last player standing wins')
  },
  state:s=>{if(me&&!ended)sync(s)},
  reload:e=>{if(e.id===me?.id)sound.reload()},
  shot(e){if(!me)return
    const actor=units.get(e.id)
    if(e.id===me.id)actor.pose.cameraKick=guns[e.slot].kick*(e.mods&2?.7:1)
    actor.unit.shoot(e.slot,e.mods);effects.add(e);sound.shot(e.slot,distance(e.id),e.mods&1)},
  wall:e=>me&&sound.wall(distance(e.id)),
  hit(e){
    if(!me)return
    if(e.from===me.id){
      sound.hit(e.head)
      const p=units.get(e.id).pose
      damage(new T.Vector3(p.x,p.y+(p.prone?.78:p.crouch?1.35:1.9),p.z).project(camera),e.damage,e.head)
    }
    if(e.id===me.id)$('hud').animate([{boxShadow:'inset 0 0 90px #ff3022aa'},{boxShadow:'none'}],260)
  },
  fitted:({id,on})=>{$('modal').close();notice(attachments[id].name+(on?' fitted':' removed'))},
  mounted:id=>{$('modal').close();notice(optics[id].name+' equipped')},
  bought:i=>{$('modal').close();notice(guns[i].name+' equipped')},
  healed:id=>{if(id===me?.id)notice('Medkit applied')},
  pickup:e=>{if(e.id===me?.id)notice('+ '+labels[e.type])},
  kill:e=>{
    if(!me)return
    feed((e.killer||e.cause)+'  ×  '+e.victim)
    if(e.victim===me.username)document.exitPointerLock?.()
  },
  end(e){
    if(!me)return
    layout.close()
    $('modal').close()
    ended=true;sync(e.state)
    document.exitPointerLock?.()
    $('hud').hidden=true
    results(me,e.winner,e.results,e.winningTeam)
  },
  saved:ok=>$('saved').textContent=ok?'Match recorded':'Could not save results'
}
async function enter(create){
  const pin=$('code').value
  if(!create&&!/^\d{4}$/.test(pin))return message('Enter a four-digit code or create a room.')
  sound.unlock()
  $('create').disabled=$('join').disabled=true
  message('Connecting…')
  try{
    loadSettings((await request('profile')).settings)
    socket=connect(create?null:pin,handlers)
  }catch(e){reset(e.message)}
}
let screen='login',resetToken
function reveal(visible){
  $('password').type=visible?'text':'password'
  $('show').textContent=visible?'Hide':'Show'
  $('show').setAttribute('aria-label',$('show').textContent+' password')
}
$('show').onclick=()=>reveal($('password').type==='password')
function mode(next='login'){
  screen=next
  const emailOnly=['forgot','verify-email'].includes(next)
  const username=['login','signup'].includes(next)
  $('usernameField').hidden=$('name').disabled=!username
  $('emailField').hidden=$('email').disabled=!(emailOnly||next==='signup')
  $('email').required=emailOnly
  $('email').placeholder=emailOnly?'you@example.com':'Optional • project team only'
  $('passField').hidden=$('password').disabled=emailOnly
  $('passLabel').textContent=next==='reset-password'?'New password':'Password'
  $('forgot').hidden=next!=='login'
  $('submitAccount').textContent=({login:'Log in →',signup:'Sign up →',forgot:'Send link','verify-email':'Verify email','reset-password':'Set password'})[next]
  $('switch').textContent=next==='login'?'Sign up':next==='verify-email'?'Cancel':'Log in'
  $('password').autocomplete=next==='login'?'current-password':'new-password'
  reveal(false)
  $('password').value=''
  $('account').hidden=false
  $('entry').hidden=true
  message(emailOnly?'Email delivery is limited to the Supabase project team. Open the link in this browser within 15 minutes.':next==='reset-password'?'Email verified. Choose a new password.':'')
}
function showRooms({user,settings,room}){
  loadSettings(settings)
  $('player').textContent=user.username
  $('name').value=user.username
  $('linkEmail').hidden=!!user.verified
  mode()
  reset()
  if(room){
    $('entry').hidden=true
    message('Returning to room '+room+'…')
    socket=connect('resume',handlers)
  }
}
$('switch').onclick=()=>screen==='verify-email'?reset():mode(screen==='login'?'signup':'login')
$('forgot').onclick=()=>mode('forgot')
$('linkEmail').onclick=()=>mode('verify-email')
async function sendVerification(email){
  await request('verify-email',{email})
  reset('Open the verification email here within 15 minutes. Keep this account signed in.')
}
$('account').onsubmit=async e=>{
  e.preventDefault()
  $('submitAccount').disabled=$('switch').disabled=$('forgot').disabled=true
  const email=$('email').value.trim(), password=$('password').value
  message('Please wait…')
  try{
    if(screen==='forgot'){
      await request('forgot',{email})
      message('If this email is verified, check your inbox and spam. Open the link here within 15 minutes.')
    }else if(screen==='verify-email'){
      await sendVerification(email)
    }else if(screen==='reset-password'){
      await request(screen,{reset:resetToken,password})
      resetToken=null
      forget();mode();reset('Password changed. Log in with your new password.')
    }else{
      const verify=screen==='signup'&&email
      showRooms(await request(screen,{username:$('name').value,password}))
      if(verify){
        try{await sendVerification(email)}
        catch{message('Account created. Email could not be sent. Use Add recovery email to retry.')}
      }
    }
  }catch(err){message(err.message)}
  finally{$('submitAccount').disabled=$('switch').disabled=$('forgot').disabled=false}
}
$('logout').onclick=async()=>{
  try{await request('logout',{})}
  catch(err){message('Logout failed. Check your connection and retry.');return}
  forget()
  mode()
  $('email').value=''
  reset('Logged out.')
}
const invite=new URLSearchParams(location.search).get('room')
if(/^\d{4}$/.test(invite))$('code').value=invite
$('entry').onsubmit=e=>{e.preventDefault();enter(false)}
$('create').onclick=()=>enter(true)
$('start').onclick=()=>socket.emit('start')
$('leave').onclick=()=>socket.emit('leave')
$('quitRound').onclick=()=>{
  if(confirm('Leave this room and forfeit your current round?'))socket.emit('leave')
}
$('closeRoom').onclick=$('endRoom').onclick=()=>{
  if(confirm('Close the room for everyone? Any unfinished round will be cancelled.'))socket.emit('closeRoom')
}
$('back').onclick=()=>reset('',true)
$('copy').onclick=async()=>{
  const link=location.origin+'/?room='+code
  try{await navigator.clipboard.writeText(link);message('Room link copied')}catch{message(link)}
}
$('sound').onclick=()=>{
  sound.unlock();muted=!muted;sound.mute(muted)
  $('waves').setAttribute('opacity',muted?0:1)
}
$('history').onclick=async()=>{
  try{historyPanel(await request('profile'))}catch(e){if(!signedIn())reset(e.message);else message(e.message)}
}
$('close').onclick=()=>$('modal').close()
function guide(){
  if($('modal').open){$('modal').close();return}
  input.clear()
  document.exitPointerLock?.()
  const touch=document.body.classList.contains('mobile')
  const tips=touch?
    'Left stick   Move • Sprint starts or stops auto-run\nDrag the scene   Look around\nHold Fire   Shoot • drag to track\nCrouch / Prone   Tap to toggle\nJump   Leap over low obstacles\nHeal   Stay still for 3s • Wall / Frag   Select then Fire\nScope   Tap to zoom, hold to cycle • Mods   Attachments\nWeapon bar   Tap to equip • Reload   Refill magazine':
    'Click the scene to capture your mouse.\nEsc releases it. Press ? for this guide.\n\nWASD   Move      Shift   Sprint\nSpace   Jump      C   Crouch      Z   Prone\nLeft click   Shoot      Right click   Aim\nQ   Cycle sights      T   Attachments\n1–8   Select weapon      R   Reload\nH   Heal (stay still 3s)      G Wall / F Frag, then click'
  modal('Controls',tips+'\n\nStay still for 3 seconds to heal. Walk near loot to equip it. Buy or B opens the armory. Equip optics on your current weapon, then use Scope or right-click. Stay inside the zone.'+(state?'\nThe match continues while this guide is open.':''))
}
const sliders={mouseLook:'Mouse camera',touchLook:'Touch camera'}
for(const optic of optics){
  const name=optic.key==='Aim'?'aim':optic.name
  sliders['mouse'+optic.key]='Mouse '+name
  sliders['touch'+optic.key]='Touch '+name
}
for(const [id,name] of Object.entries(sliders)){
  const row=document.createElement('label')
  row.innerHTML=name+'<output></output><input type="range" id="'+id+'" min="10" max="250" step="5">'
  $('sliders').append(row)
  $(id).oninput=()=>row.querySelector('output').value=$(id).value+'%'
}
$('rules').onchange=()=>socket.emit('rules',{teams:$('teams').checked,zone:$('safeZone').checked,walls:$('walls').checked,ammo:$('ammo').checked,shop:$('shop').checked})
function cycleSight(){
  if(active()&&scopeAllowed())socket.emit('cycleSight')
}
function shop(modsOnly=false){
  if(!active())return
  if(!state.rules.shop)return notice('Shop disabled by host')
  input.clear()
  document.exitPointerLock?.()
  modal('Armory',me.credits+' credits left this round • Match continues')
  const slot=me.slot
  const title=document.createElement('strong')
  title.textContent='Optics  /  '+guns[slot].name+'  ·  '+me.credits+' CR'
  $('market').replaceChildren(title)
  if(modsOnly)title.textContent=guns[slot].name+'  /  '+me.credits+' CR'
  if(!scopeAllowed())title.textContent=guns[slot].name+" • Hip fire only"
  if(!modsOnly&&scopeAllowed())for(const [id,optic] of optics.entries()){
    const button=document.createElement('button')
    const mounted=me.sights[slot]===id
    const stock=guns[slot].stock===id
    const cost=stock||me.unlocks.includes(id)?0:optic.price
    button.dataset.optic=id
    button.classList.toggle('mounted',mounted)
    button.textContent=optic.name
    const status=document.createElement('small')
    status.textContent=mounted?'Equipped':cost?cost+' CR':stock?'Included · Equip':'Equip'
    button.append(status)
    button.disabled=mounted||cost>me.credits
    button.onclick=()=>{button.disabled=true;socket.emit('optic',{slot,id})}
    $('market').append(button)
  }
  const group=document.createElement('strong')
  group.textContent='Attachments  /  Unlock once per round • Fit per gun'
  $('market').append(group)
  attachments.forEach(({name,price,detail},id)=>{
    const bit=1<<id,on=!!(me.mods[slot]&bit)
    const cost=me.parts&bit?0:price
    const button=document.createElement('button')
    button.dataset.mod=id
    button.classList.toggle('mounted',on)
    button.textContent=name+' · '+(on?'Remove':cost?cost+' CR':'Fit')
    const info=document.createElement('small')
    info.textContent=detail
    button.append(info)
    button.disabled=cost>me.credits
    button.onclick=()=>{button.disabled=true;socket.emit('attachment',{slot,id,on:!on})}
    $('market').append(button)
  })
  if(modsOnly){$('heading').textContent='Attachments';return}
  const heading=document.createElement('strong')
  heading.textContent='Weapons  /  Purchased optics work across guns this round'
  $('market').append(heading)
  guns.forEach(({name,mag,damage,pellets},i)=>{
    const owned=me.owned.includes(i)
    const cost=owned?(state.rules.ammo?0:100):prices[i]
    const button=document.createElement('button')
    button.dataset.gun=i
    button.textContent=name+'  /  '+(owned?cost?'Refill +'+rounds[i]:'Equip':'Buy')+(cost?'  ·  '+cost+' CR':'')
    const stats=document.createElement('small')
    stats.textContent=mag+' rounds   ·   '+damage+(pellets>1?' × '+pellets:'')+' damage'+(guns[i].stock?' · '+optics[guns[i].stock].name+' included':'')
    button.append(stats)
    button.disabled=cost>me.credits
    button.onclick=()=>{button.disabled=true;socket.emit('buy',i)}
    $('market').append(button)
  })
}
$('store').onclick=()=>shop()
function setSliders(defaults){
  $('quality').value=defaults?defaultQuality:setting(qualityKey)||defaultQuality
  $('showFPS').checked=defaults||setting('showFPS')!==false
  for(const id of Object.keys(sliders)){
    $(id).value=defaults?100:setting(id)??100
    $(id).oninput()
  }
}
$('tune').onclick=$('tuneGuide').onclick=()=>{
  setSliders(false)
  $('tuneStatus').textContent='Smooth reduces GPU load. Ultra increases resolution and loot visibility. Settings follow your account.'
  modal('Graphics & sensitivity','')
}
$('standard').onclick=()=>setSliders(true)
$('tuning').onsubmit=async e=>{
  e.preventDefault()
  $('saveTune').disabled=true
  $('tuneStatus').textContent='Saving…'
  try{
    const changes={[qualityKey]:$('quality').value,showFPS:$('showFPS').checked}
    for(const id of Object.keys(sliders))if(Number($(id).value)!==(setting(id)??100))changes[id]=Number($(id).value)
    await saveSettings(changes)
    applyVideo()
    $('tuneStatus').textContent='Saved to your account.'
    layout.refresh()
  }catch(err){$('tuneStatus').textContent=err.message}
  finally{$('saveTune').disabled=false}
}
$('keys').onclick=$('guide').onclick=guide
window.addEventListener('keydown',e=>{
  if(e.code==='KeyQ'&&!e.repeat)cycleSight()
  if(e.code==='KeyT'&&!e.repeat)shop(true)
  if(e.code==='KeyB'&&!e.repeat)shop()
  if(state&&!ended&&!layout.blocked()&&!e.repeat&&(e.code==='Slash'||e.key==='?')){
    e.preventDefault()
    guide()
  }
})
$('connection').textContent='Online  /  '+(window.io?'Private rooms':'Offline')
const callback=new URLSearchParams(location.search)
if(callback.has('code')||callback.has('error')||location.hash.includes('error=')){
  history.replaceState(null,'','/')
  $('account').hidden=true
  message('Checking email link…')
  request('confirm-email',{code:callback.get('code')}).then(async data=>{
    if(data.reset){
      resetToken=data.reset
      mode('reset-password')
    }else{
      if(signedIn())showRooms(await request('profile'))
      else mode()
      message('Recovery email verified. You can now reset your password.')
    }
  }).catch(err=>reset(err.message))
}else if(signedIn()){
  $('account').hidden=true
  request('profile').then(showRooms).catch(e=>{forget();reset(e.message)})
}else mode()
setInterval(()=>{
  if(!me?.hp||ended||!socket?.connected)return
  input.track()
  const u=input.read()
  u.seq=++seq
  pending.push(u)
  if(pending.length>6){
    pending.shift()
    Object.assign(predicted,me)
    for(const sample of pending)predict(sample)
  }else predict(u)
  const action=u.trigger||u.wall||u.frag||u.jump||u.reload||u.heal||u.slot!==undefined
  const channel=action?socket:socket.volatile
  channel.emit('input',u)
},1000/HZ)

const allyShape=new T.OctahedronGeometry(.12)
const allyColor=new T.MeshBasicMaterial({color:0x42efff})
let last=performance.now()
function frame(now){
  requestAnimationFrame(frame)
  const dt=Math.min(.09,(now-last)/1000)
  last=now
  if(!state||document.hidden||innerWidth<=innerHeight)return
  const view=input.view()
  view.sight=view.aim&&active()?currentSight():0
  drawLens(view.sight,me.slot===7)
  for(const p of state.players){
    const actor=units.get(p.id)
    const {pose,unit}=actor
    if(me.team&&p!==me&&p.team===me.team){
      if(!actor.marker){
        actor.marker=new T.Mesh(allyShape,allyColor)
        unit.root.add(actor.marker)
      }
      actor.marker.visible=p.hp>0
      actor.marker.position.y=p.prone?.95:p.crouch?1.67:2.18
    }
    // Keep nearby animations at display rate. Distant rigs update at 15 or 24 Hz.
    const distance2=(p.x-me.x)**2+(p.z-me.z)**2
    actor.elapsed=(actor.elapsed||0)+dt
    if(distance2>400&&actor.elapsed<(distance2>1600?1/15:1/24))continue
    const elapsed=actor.elapsed
    actor.elapsed=0
    const {x,y,z,yaw,flat}=pose
    const source=p===me&&p.hp&&!ended?predicted:p
    Object.assign(pose,source)
    const rate=p===me?34:22
    pose.flat=T.MathUtils.damp(flat||0,p.flat||0,28,elapsed)
    pose.x=T.MathUtils.damp(x,source.x,rate,elapsed)
    pose.y=T.MathUtils.damp(y,p.y,rate,elapsed)
    pose.z=T.MathUtils.damp(z,source.z,rate,elapsed)
    pose.yaw=yaw+Math.atan2(Math.sin(p.yaw-yaw),Math.cos(p.yaw-yaw))*(1-Math.exp(-rate*elapsed))
    if(p===me)Object.assign(pose,view)
    unit.update(pose,elapsed,state.time,quality===presets.smooth||distance2>1600,distance2>2500)
  }
  const local=units.get(me.id)
  local.unit.root.visible=follow(local.pose,view,state.walls,dt,state.players)
  effects.update(dt)
  map.update(state.time,state.radius,me,quality.range,state.grenades,dt)
  if(!ended)measure(now)
  if(!ended)sound.update(me,state.radius,state.time)
  renderer.render(scene,camera)
}
requestAnimationFrame(frame)
