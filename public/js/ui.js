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
  $('gear').innerText=[0,1,2].map(i=>(i===p.slot?'▶ ':'')+(i+1)+' '+(p.owned.includes(i)?labels[i]:'—')).join('   ')+'\nH  Medkit ×'+p.meds+'     G  Wall ×'+p.gloo
  const remaining=Math.ceil(ZONE_SECONDS-time%ZONE_SECONDS)
  $('zone').textContent=Math.hypot(p.x,p.z)>radius?'Outside zone':remaining<=10?'Shrinking '+remaining+'s':'Zone in '+(remaining-10)+'s'
  $('prompt').textContent=!p.hp?'Eliminated • Waiting for results':document.pointerLockElement?'':'Click to capture mouse'
}
export function results(me,winner,rows){
  const p=rows.find(q=>q.username===me.username)
  $('title').textContent=winner===me.id?'BOOYAH!':'Placement #'+p.placement
  $('score').textContent=p.kills+' kills  •  '+p.survival_seconds+'s survived  •  Winner: '+rows.find(q=>q.placement===1).username
  $('saved').textContent='Saving…'
  $('result').hidden=false
}

// Layered coastal skyline drawn once per resize.
export function vista(){
  const canvas=$('vista'),w=canvas.width=innerWidth,h=canvas.height=innerHeight,c=canvas.getContext('2d')
  const sky=c.createLinearGradient(0,0,0,h)
  ;['#18558a','#669bb6','#ffc08a','#ff8657','#114761','#081528'].forEach((v,i)=>sky.addColorStop([0,.33,.55,.68,.73,1][i],v))
  c.fillStyle=sky;c.fillRect(0,0,w,h)
  const x=w*.76,y=h*.41
  const glow=c.createRadialGradient(x,y,0,x,y,h*.52)
  glow.addColorStop(0,'#fff6b5');glow.addColorStop(1,'#ff873300')
  c.fillStyle=glow;c.fillRect(0,0,w,h)
  c.fillStyle='#ffefbb';c.beginPath();c.arc(x,y,h*.207,0,7);c.fill()
  let seed=13
  function rand(){seed=seed*16807%2147483647;return seed/2147483647}
  function poly(color,...points){
    c.beginPath();c.fillStyle=color
    for(const [a,b] of points)c.lineTo(a*w,b*h)
    c.closePath();c.fill()
  }
  for(let i=0;i<32;i++){
    const a=rand(),b=.1+rand()*.46
    poly('#ffe7cd55',[a,b],[a+.09,b-.013],[a+.19,b-.006],[a+.23,b])
  }
  for(let j=0;j<3;j++){
    const pts=[[0,.7]]
    for(let i=0;i<=42;i++)pts.push([i/42,.58+.052*j-rand()*.09+.045*Math.sin(i*.39+j)])
    poly(['#b87978','#795f77','#384966'][j],...pts,[1,.7])
  }
  for(let i=0;i<220;i++){
    c.fillStyle=rand()>.5?'#ffda9c55':'#ceeaff44'
    c.fillRect(rand()*w,(.7+rand()*.17)*h,rand()*65,1.6)
  }
  poly('#192d43',[0,.85],[.43,.92],[.59,.79],[.85,.82],[1,.71],[1,1],[0,1])
  for(const [a,b,s] of [[.96,.76,.27],[.91,.8,.16],[.52,.87,.15],[.47,.89,.25],[.56,.85,.1]]){
    for(let j=0;j<3;j++){
      const bottom=b-j*s*.21,d=s*(.25-j*.04)
      poly('#192d43',[a-d,bottom],[a,bottom-s*.65],[a+d,bottom])
    }
  }
  for(let i=0;i<90;i++){
    const a=rand(),b=.83+rand()*.22
    poly('#ffad48',[a,b],[a+.003,b-.01],[a+.002,b])
  }
}
