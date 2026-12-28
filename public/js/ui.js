import {optics,guns,terrain,LIMIT,ZONE_SECONDS} from './config.js'
import {signedIn,saveSettings,setting} from './network.js'
export const $=id=>document.getElementById(id)
export function modal(title,body){
  $('market').hidden=title!=='Armory'
  $('matchActions').hidden=title!=='Controls'||$('hud').hidden
  $('tuning').hidden=title!=='Graphics & sensitivity'
  $('tuneGuide').hidden=title!=='Controls'||!signedIn()
  $('phoneMenu').hidden=title!=='Controls'
  $('heading').textContent=title
  $('details').textContent=body
  $('modal').showModal()
}
export function historyPanel({user,history}){
  const rows=history.map(m=>'#'+m.placement+'   •   '+m.kills+' kills   •   '+m.survival_seconds+'s   •   '+new Date(m.played_at).toLocaleDateString())
  modal('History',user.username+'   /   '+user.matches_played+' matches\n'+user.total_kills+' kills   •   '+user.booyahs+' wins\n\n'+(rows.join('\n')||'No matches yet.'))
}
export function feed(text){
  const el=document.createElement('div')
  el.textContent=text
  $('feed').prepend(el)
  setTimeout(()=>el.remove(),4200)
}
export function damage(point,amount,head){
  const el=document.createElement('span')
  el.className='damage'
  el.textContent=(head?'✦ ':'')+amount
  el.style.left=(point.x+1)*50+'%'
  el.style.top=(1-point.y)*50+'%'
  $('hud').append(el)
  setTimeout(()=>el.remove(),810)
}
const ctx=$('map').getContext('2d')
function circle(x,y,r,color,stroke=false){
  ctx.beginPath()
  ctx.arc(x,y,r,0,Math.PI*2)
  ctx.fillStyle=ctx.strokeStyle=color
  if(stroke)ctx.stroke()
  else ctx.fill()
}
export function hud(state,p,utility){
  const {players,time,radius}=state
  ctx.setTransform(1.5,0,0,1.5,160,160)
  ctx.fillStyle='#143752'
  ctx.fillRect(-110,-110,220,220)
  circle(0,0,LIMIT,'#476457')
  for(const b of terrain){
    ctx.fillStyle=b.kind==='tree'?'#203f39':'#b3b398'
    ctx.fillRect(b.x-b.w/2,b.z-b.d/2,b.w,b.d)
  }
  ctx.lineWidth=2
  if(radius!=null)circle(0,0,radius,'#65eaff',true)
  for(const q of players)if(q.hp&&q!==p)circle(q.x,q.z,2.6,p.team&&p.team===q.team?'#41e5ff':'#ff6947')
  ctx.translate(p.x,p.z);ctx.rotate(p.yaw)
  ctx.fillStyle='#ffdf33';ctx.beginPath();ctx.moveTo(0,-9);ctx.lineTo(6,6);ctx.lineTo(-6,6);ctx.fill()
  const gun=guns[p.slot],loaded=p.loaded[p.slot]
  const reserve=state.rules.ammo?'∞':p.ammo[p.slot]-loaded
  const supply=loaded+' / '+reserve+(p.reload?'  ·  Reloading '+(p.reload*gun.reload).toFixed(1)+'s':!loaded?'  ·  Empty':'')
  const mods=p.mods[p.slot]
  const tags=[mods&1?'S':'',mods&2?'F':'',mods&4?'M+':''].filter(Boolean).join(' ')
  $('rounds').textContent=utility?(utility==='wall'?'Gloo Wall • Fire to place':'Frag • Fire to throw'):gun.name+(tags?' ['+tags+']':'')+(p.sights[p.slot]?' / '+optics[p.sights[p.slot]].name:'')+'  ·  '+supply+(p.sprint&&p.moving?'  /  Sprint':'')
  const label=(document.body.classList.contains('mobile')?'Buy':'B · Buy')+' '+p.credits
  if($('store').textContent!==label)$('store').textContent=label
  $('store').hidden=!state.rules.shop||!p.hp
  const walls=state.rules.walls?'∞':p.gloo
  const alive=players.filter(q=>q.hp)
  const allies=alive.filter(q=>q.team===p.team).length
  $('counts').textContent=(p.team?'Team '+p.team+'   '+allies+' vs '+(alive.length-allies):alive.length+' alive')+'   •   '+p.kills+' kills'
  $('hp').textContent='HP  '+p.hp+' / 100'
  $('bar').value=p.hp
  $('treatment').hidden=!p.healing
  if(p.healing){
    $('treatment').querySelector('progress').value=1-p.healing
    $('treatment').querySelector('span').textContent='Applying medkit • '+(3*p.healing).toFixed(1)+'s'
  }
  const mobile=document.body.classList.contains('mobile')
  if(mobile){
    document.querySelector('[data-action="scope"]').disabled=gun.pellets>1&&!document.body.classList.contains('editing')
    const list=p.owned
    const current=list.indexOf(p.slot)
    const choices=list.length>3?[list[(current+list.length-1)%list.length],p.slot,list[(current+1)%list.length]]:list
    let index=0
    for(const btn of $('slots').children){
      const i=choices[index++]
      const name=i===undefined?'—':guns[i].name
      if(btn.textContent!==name)btn.textContent=name
      btn.dataset.action=String(i??-1)
      btn.disabled=!document.body.classList.contains('editing')&&!p.owned.includes(i)
      btn.classList.toggle('selected',p.slot===i)
    }
    for(const [name,num] of [['heal',p.meds],['wall',walls],['grenade',p.frags]]){
      const el=document.querySelector('[data-action="'+name+'"] span')
      if(el.textContent!==String(num))el.textContent=num
    }
  }else $('gear').innerText=p.owned.map(i=>(i===p.slot?'▶ ':'')+(i+1)+' '+guns[i].name).join('   ')+'\nR  Reload    H  Medkit ×'+p.meds+'     G  Wall ×'+walls+'    F Frag ×'+p.frags
  const remaining=Math.ceil(ZONE_SECONDS-time%ZONE_SECONDS)
  $('zone').textContent=radius==null?'Zone off':Math.hypot(p.x,p.z)>radius?'Outside zone':remaining<=10?'Shrinking '+remaining+'s':'Zone in '+(remaining-10)+'s'
  $('prompt').textContent=!p.hp?'Eliminated • Waiting for results':mobile||document.pointerLockElement?'':'Click to capture mouse'
}
export function results(me,winner,rows,winningTeam){
  const p=rows.find(q=>q.username===me.username)
  $('title').textContent=(winningTeam?winningTeam===me.team:winner===me.id)?'BOOYAH!':'Placement #'+p.placement
  $('score').textContent=p.kills+' kills  •  '+p.survival_seconds+'s survived'+(winningTeam?'  •  Team '+winningTeam+' wins':winner?'  •  Winner: '+rows.find(q=>q.placement===1).username:'  •  Solo match ended')
  $('saved').textContent='Saving…'
  $('result').hidden=false
}

// Layout coordinates are relative to the safe area, with a separate profile
// for each orientation. Untouched buttons keep their responsive CSS positions.
export function mobileLayout(input,inMatch){
  const body=document.body,tools=$('layoutTools')
  const mobile=()=>body.classList.contains('mobile')
  const desktop=!mobile()
  const pad=desktop?$('hud'):$('touch')
  const items=desktop?['map','zone','health','rounds','counts','gear','hints'].map($):[...pad.children]
  const keyOf=el=>desktop?el.id:el.dataset.action||'weapons'
  const storage=()=>desktop?'desktopHUD':'wide'
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
  let editing=false,drag=null,selected
  let key=storage(),draft={},drafts={}
  function deviceLayout(){
    try{return JSON.parse(localStorage.getItem('astra.hud.'+key+'.v1'))||{}}catch{return {}}
  }
  function getLayout(){
    return signedIn()?structuredClone(setting(key)||{}):deviceLayout()
  }
  function draw(el,entry){
    el.removeAttribute('style')
    if(!entry||![entry.x,entry.y,entry.size,entry.alpha].every(Number.isFinite))return
    const scale=clamp(entry.size,75,175)/100
    const w=el.offsetWidth*scale/2,h=el.offsetHeight*scale/2
    const x=clamp(entry.x*pad.clientWidth,w,pad.clientWidth-w)
    const guide=$('guide').getBoundingClientRect()
    const rect=pad.getBoundingClientRect()
    const underGuide=x+w>guide.left-rect.left&&x-w<guide.right-rect.left
    const y=clamp(entry.y*pad.clientHeight,h+(underGuide?guide.bottom-rect.top+4:0),pad.clientHeight-h)
    Object.assign(el.style,{left:x+'px',top:y+'px',right:'auto',bottom:'auto',
      transform:'translate(-50%,-50%) scale('+scale+')',opacity:clamp(entry.alpha,30,100)/100})
  }
  function apply(){
    const layout=editing?draft:getLayout()
    for(const el of items)draw(el,layout[keyOf(el)])
  }
  function choose(el){
    selected=el
    for(const it of items)it.classList.toggle('chosen',it===el)
    const id=keyOf(el),entry=draft[id]
    $('partName').textContent=id==='move'?'Joystick':id
    $('scaleControl').value=entry?.size??100
    $('alphaControl').value=entry?.alpha??100
  }
  function update(x,y){
    const rect=pad.getBoundingClientRect(),box=selected.getBoundingClientRect()
    const entry=draft[keyOf(selected)]={
      x:clamp(((x??box.left+box.width/2)-rect.left)/rect.width,0,1),
      y:clamp(((y??box.top+box.height/2)-rect.top)/rect.height,0,1),
      size:Number($('scaleControl').value),alpha:Number($('alphaControl').value)
    }
    draw(selected,entry)
  }
  function refresh(){
    const orientation=storage()
    if(key!==orientation){
      if(editing)drafts[key]=draft
      key=orientation
      drag=null
      input.clear()
      if(editing){
        draft=drafts[key]||getLayout()
        choose(selected)
      }
    }

    if(editing)$('importLocal').hidden=!signedIn()||!Object.keys(deviceLayout()).length
    if(innerWidth<=innerHeight){
      input.clear()
      document.exitPointerLock?.()
    }
    if(!$('hud').hidden)apply()
  }
  const root=document.documentElement
  let entering=false,entered=false
  async function landscape(){
    if(entered||entering)return
    entering=true
    try{
      if(!document.fullscreenElement&&!document.webkitFullscreenElement){
        if(root.requestFullscreen)await root.requestFullscreen({navigationUI:'hide'})
        else if(root.webkitRequestFullscreen)root.webkitRequestFullscreen()
      }
      entered=!!(document.fullscreenElement||document.webkitFullscreenElement)
      if(entered&&mobile())await screen.orientation?.lock?.('landscape')
    }catch{}finally{entering=false}
  }
  // Restricted browsers grant fullscreen only during a trusted interaction.
  landscape()
  for(const event of ['click','keydown'])window.addEventListener(event,e=>{
    if(e.isTrusted&&e.key!=='Escape')landscape()
  },true)
  function open(){
    $('modal').close()
    input.clear()
    editing=true
    key=storage()
    draft=getLayout()
    drafts={}
    body.classList.add('editing')
    tools.hidden=$('hud').hidden=false
    tools.classList.remove('bottom')
    $('editTip').textContent=inMatch()?'Match is live':signedIn()?'Account HUD':'Device only'
    for(const el of $('slots').children)el.disabled=false
    if(desktop&&!inMatch()){
      $('zone').textContent='Zone in 15s'
      $('rounds').textContent='AR  ·  30 / 90'
      $('counts').textContent='12 alive  ·  0 kills'
      $('hp').textContent='HP 100 / 100'
      $('bar').value=100
      $('gear').textContent='1 AR   2 Shotgun   3 Sniper'
    }
    choose(desktop?$('health'):pad.querySelector('[data-action=fire]'))
    refresh()
  }
  async function close(save=false){
    if(!editing)return
    if(save){
      try{
        drafts[key]=draft
        $('saveLayout').disabled=true
        $('editTip').textContent='Saving…'
        if(signedIn())await saveSettings(drafts)
        else for(const [name,value] of Object.entries(drafts))localStorage.setItem('astra.hud.'+name+'.v1',JSON.stringify(value))
      }
      catch{$('editTip').textContent='Save failed • retry';return}
      finally{$('saveLayout').disabled=false}
    }
    editing=false;drag=null
    body.classList.remove('editing')
    selected.classList.remove('chosen')
    tools.hidden=true
    $('hud').hidden=!inMatch()
    input.clear()
    refresh()
  }
  for(const b of document.querySelectorAll('.customize'))b.onclick=open

  $('dock').onclick=()=>tools.classList.toggle('bottom')
  $('importLocal').onclick=()=>{draft=deviceLayout();apply();choose(selected);$('editTip').textContent='Save to sync'}
  $('defaults').onclick=()=>{draft={};apply();choose(selected);$('editTip').textContent='Defaults • save to keep'}
  $('saveLayout').onclick=()=>close(true)
  $('cancelLayout').onclick=()=>close()
  // A captured drag or range adjustment can suppress the next synthetic click.
  for(const button of tools.querySelectorAll('button')){
    button.addEventListener('touchend',event=>{
      event.preventDefault()
      const finger=event.changedTouches[0]
      if(document.elementFromPoint(finger.clientX,finger.clientY)===button)button.click()
    },{passive:false})
  }
  for(const id of ['scaleControl','alphaControl'])$(id).oninput=()=>update()
  pad.addEventListener('pointerdown',e=>{
    if(!editing||drag)return
    const el=items.find(item=>item.contains(e.target))
    if(!el)return
    e.preventDefault()
    e.stopPropagation()
    choose(el)
    const r=el.getBoundingClientRect()
    drag={id:e.pointerId,x:r.left+r.width/2-e.clientX,y:r.top+r.height/2-e.clientY}
    pad.setPointerCapture(e.pointerId)
  },true)
  pad.addEventListener('pointermove',e=>{
    if(drag?.id===e.pointerId)update(e.clientX+drag.x,e.clientY+drag.y)
  })
  pad.addEventListener('lostpointercapture',e=>{if(drag?.id===e.pointerId)drag=null})
  window.addEventListener('resize',refresh)
  window.addEventListener('keydown',e=>{if(editing&&e.key==='Escape')close()})
  refresh()
  return {refresh,close,blocked:()=>editing||innerWidth<=innerHeight}
}

// The lens is drawn only when the optic or viewport changes.
let lastLens=''
export function drawLens(id,awm){
  const el=$('lens')
  if(!id){
    if(!el.hidden){el.hidden=true;$('cross').hidden=false}
    return
  }
  const ratio=Math.min(2,devicePixelRatio)
  const width=Math.round(innerWidth*ratio),height=Math.round(innerHeight*ratio)
  const key=id+(awm?10:0)
  if(!el.hidden&&key===lastLens&&el.width===width&&el.height===height)return
  el.hidden=false
  $('cross').hidden=true
  if(key===lastLens&&el.width===width&&el.height===height)return
  lastLens=key
  el.width=width;el.height=height
  const c=el.getContext('2d'),dot=id===1,precision=id===4||awm
  const r=Math.min(width,height)*(dot?.27:.433)
  c.translate(width/2,height/2)
  c.scale(r/300,r/300)
  const ring=(radius,color,size)=>{
    c.beginPath();c.arc(0,0,radius,0,2*Math.PI)
    c.lineWidth=size;c.strokeStyle=color;c.stroke()
  }
  const line=(x,y,u,v,size=1.45,color='#101214')=>{
    c.beginPath();c.moveTo(x,y);c.lineTo(u,v)
    c.lineWidth=size;c.strokeStyle=color;c.stroke()
  }
  if(!dot){
    c.fillStyle='#040608f7'
    c.beginPath();c.rect(-width*300/r,-height*300/r,width*600/r,height*600/r)
    c.arc(0,0,300,0,2*Math.PI);c.fill('evenodd')
    ring(320,'#191c1e',34)
    ring(329,'#424647',2)
    for(let i=0;i<180;i++){
      c.rotate(Math.PI/90)
      line(0,317,0,327,4,i%5?'#262a2b':'#575b5b')
    }
    ring(308,'#070a0b',14);ring(301,'#62696a',2)
  }else{
    ring(304,'#181c20',16);ring(311,'#596268',3)
  }
  const glass=c.createRadialGradient(0,0,120,0,0,300)
  glass.addColorStop(0,'#88bdb904');glass.addColorStop(.73,'#37596116')
  glass.addColorStop(1,dot?'#0b1c2855':'#030a10cd')
  c.fillStyle=glass;c.beginPath();c.arc(0,0,300,0,2*Math.PI);c.fill()
  if(!dot){
    const weight=Math.max(1.35,300/r)
    for(let axis=0;axis<4;axis++){
      c.save();c.rotate(axis*Math.PI/2)
      line(10,0,300,0,weight)
      if(axis!==3)line(166,0,300,0,precision?7:11)
      if(id>=3)for(let j=1;j<=8;j++){
        const h=j%2?4:9
        line(j*18,-h,j*18,h,weight)
      }
      c.restore()
    }
    if(precision){
      c.font='bold 12px monospace';c.fillStyle='#101214'
      for(let i=2;i<=8;i+=2){
        c.fillText(String(i),15,i*18+4)
        for(let j=1;j<=i/2;j++)for(const sign of [-1,1])c.fillRect(sign*j*36-1.6,i*18-1.6,3.2,3.2)
      }
    }else if(id===2)ring(53,'#17191c',4)
    c.textAlign='center';c.font='bold 13px monospace';c.fillStyle='#e0e6dd'
    c.fillText((awm?'AWM   /   ':'')+optics[id].name,0,260)
  }
  c.shadowBlur=7;c.shadowColor='#fe350e';c.fillStyle='#ff3825'
  c.beginPath();c.arc(0,0,Math.max(dot?5:2.5,430/r),0,2*Math.PI);c.fill()
  if(!dot&&precision){
    line(-8,10,0,1,2.6,'#ee341d');line(0,1,8,10,2.6,'#ee341d')
  }
}
