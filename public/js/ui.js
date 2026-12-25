import {terrain,LIMIT,ZONE_SECONDS} from './config.js'
import {labels} from './weapons.js'
export const $=id=>document.getElementById(id)
export function modal(title,body){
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
  $('counts').textContent=players.filter(q=>q.hp).length+' alive   •   '+p.kills+' kills'
  $('hp').textContent='HP  '+p.hp+' / 100'
  $('bar').value=p.hp
  const mobile=document.body.classList.contains('mobile')
  if(mobile){
    for(const btn of $('slots').children){
      const i=Number(btn.dataset.action)
      btn.disabled=!p.owned.includes(i)
      btn.classList.toggle('selected',p.slot===i)
    }
    for(const [name,num] of [['heal',p.meds],['wall',p.gloo]]){
      const el=document.querySelector('[data-action="'+name+'"] span')
      if(el.textContent!==String(num))el.textContent=num
    }
  }else $('gear').innerText=[0,1,2].map(i=>(i===p.slot?'▶ ':'')+(i+1)+' '+(p.owned.includes(i)?labels[i]:'—')).join('   ')+'\nH  Medkit ×'+p.meds+'     G  Wall ×'+p.gloo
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
