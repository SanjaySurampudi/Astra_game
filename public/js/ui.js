import {guns,terrain,LIMIT,ZONE_SECONDS} from './config.js'
import {signedIn,saveSettings,setting} from './network.js'
export const $=id=>document.getElementById(id)
export function modal(title,body){
  $('market').hidden=title!=='Armory'
  $('matchActions').hidden=title!=='Controls'||$('hud').hidden
  $('tuning').hidden=title!=='Graphics & sensitivity'
  $('tuneGuide').hidden=title!=='Controls'||!signedIn()
  $('phoneMenu').hidden=title!=='Controls'||!document.body.classList.contains('mobile')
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
export function hud(state,p){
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
  circle(0,0,radius,'#65eaff',true)
  for(const q of players)if(q.hp&&q!==p)circle(q.x,q.z,2.6,'#ff6947')
  ctx.translate(p.x,p.z);ctx.rotate(p.yaw)
  ctx.fillStyle='#ffdf33';ctx.beginPath();ctx.moveTo(0,-9);ctx.lineTo(6,6);ctx.lineTo(-6,6);ctx.fill()
  const gun=guns[p.slot],loaded=p.loaded[p.slot]
  const reserve=state.rules.ammo?'∞':p.ammo[p.slot]-loaded
  const supply=loaded+' / '+reserve+(p.reload?'  ·  Reloading '+(p.reload*gun.reload).toFixed(1)+'s':!loaded?'  ·  Empty':'')
  $('rounds').textContent=gun.name+'  ·  '+supply+(p.sprint&&p.moving?'  /  Sprint':'')
  const label=(document.body.classList.contains('mobile')?'Buy':'B · Buy')+' '+p.credits
  if($('store').textContent!==label)$('store').textContent=label
  $('store').hidden=!state.rules.shop||!p.hp
  const walls=state.rules.walls?'∞':p.gloo
  $('counts').textContent=players.filter(q=>q.hp).length+' alive   •   '+p.kills+' kills'
  $('hp').textContent='HP  '+p.hp+' / 100'
  $('bar').value=p.hp
  $('treatment').hidden=!p.healing
  if(p.healing){
    $('treatment').querySelector('progress').value=1-p.healing
    $('treatment').querySelector('span').textContent='Applying medkit • '+(3*p.healing).toFixed(1)+'s'
  }
  const mobile=document.body.classList.contains('mobile')
  if(mobile){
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
    for(const [name,num] of [['heal',p.meds],['wall',walls]]){
      const el=document.querySelector('[data-action="'+name+'"] span')
      if(el.textContent!==String(num))el.textContent=num
    }
  }else $('gear').innerText=p.owned.map(i=>(i===p.slot?'▶ ':'')+(i+1)+' '+guns[i].name).join('   ')+'\nR  Reload    H  Medkit ×'+p.meds+'     G  Wall ×'+walls
  const remaining=Math.ceil(ZONE_SECONDS-time%ZONE_SECONDS)
  $('zone').textContent=Math.hypot(p.x,p.z)>radius?'Outside zone':remaining<=10?'Shrinking '+remaining+'s':'Zone in '+(remaining-10)+'s'
  $('prompt').textContent=!p.hp?'Eliminated • Waiting for results':mobile||document.pointerLockElement?'':'Click to capture mouse'
}
export function results(me,winner,rows){
  const p=rows.find(q=>q.username===me.username)
  $('title').textContent=winner===me.id?'BOOYAH!':'Placement #'+p.placement
  $('score').textContent=p.kills+' kills  •  '+p.survival_seconds+'s survived  •  Winner: '+rows.find(q=>q.placement===1).username
  $('saved').textContent='Saving…'
  $('result').hidden=false
}

// Layout coordinates are relative to the safe area, with a separate profile
// for each orientation. Untouched buttons keep their responsive CSS positions.
export function mobileLayout(input,inMatch){
  const body=document.body,pad=$('touch'),tools=$('layoutTools')
  const mobile=()=>body.classList.contains('mobile')
  const items=[...pad.children]
  const keyOf=el=>el.dataset.action||'weapons'
  const storage=()=>innerWidth>=innerHeight?'wide':'tall'
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
  let editing=false,drag=null,selected,portraitOK=false,wideRequested=false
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
    if(innerWidth>=innerHeight)portraitOK=false
    if(editing)$('importLocal').hidden=!signedIn()||!Object.keys(deviceLayout()).length
    $('rotate').hidden=!mobile()||portraitOK||innerWidth>=innerHeight||!(editing||inMatch()||wideRequested)
    if(!$('hud').hidden&&mobile())apply()
  }
  async function landscape(){
    if(!mobile())return
    wideRequested=true
    portraitOK=false
    $('modal').close()
    input.clear()
    refresh()
    try{
      if(!document.fullscreenElement)await document.documentElement.requestFullscreen?.({navigationUI:'hide'})
    }catch{}
    try{if(wideRequested)await screen.orientation?.lock?.('landscape')}catch{}
    refresh()
  }
  function unlock(){
    wideRequested=false
    try{screen.orientation?.unlock?.()}catch{}
    $('rotate').hidden=true
  }
  $('stay').onclick=()=>{portraitOK=true;unlock()}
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
    choose(pad.querySelector('[data-action=fire]'))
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
  for(const b of document.querySelectorAll('.wideMode'))b.onclick=landscape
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
  return {refresh,landscape,close,unlock,blocked:()=>editing||!$('rotate').hidden}
}
