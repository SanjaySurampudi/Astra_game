import { Router } from 'express'
import { roomFor } from './roomManager.js'
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { profile, register, credential, recoveryUser, verifyAddress, changePassword, saveSettings } from './db.js'

const derive=promisify(scrypt)
const sessions=new Map(), attempts=new Map()
const pending=new Map()
const validPassword=p=>typeof p==='string'&&Array.from(p).length>=8&&p.length<=128
const digestPassword=(p,salt)=>derive(p,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
const random=()=>randomBytes(32).toString('hex')
const dummySalt=random()
let busy=0
export const routes=Router()

function revoke(token){
  const session=sessions.get(token)
  sessions.delete(token)
  session?.socket?.disconnect(true)
}
setInterval(()=>{
  const now=Date.now()
  for(const [key,item] of pending)if(item.until<=now)pending.delete(key)
  for(const [key,item] of attempts)if(item.until<=now)attempts.delete(key)
  for(const [key,item] of sessions)if(item.until<=now)revoke(key)
},60000).unref()

function limited(key,limit){
  let entry=attempts.get(key)
  if(!entry||entry.until<=Date.now()){
    entry={count:0,until:Date.now()+60000}
    attempts.set(key,entry)
  }
  return ++entry.count>limit
}
function sessionFor(token){
  const session=sessions.get(token)
  return session?.until>Date.now()?session:null
}
function bearer(req){
  return /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization')||'')?.[1]
}
routes.use((req,res,next)=>{
  res.set('Cache-Control','no-store')
  next()
})
routes.post(['/signup','/login'],async(req,res)=>{
  const signup=req.path==='/signup'
  const username=typeof req.body?.username==='string'?req.body.username.normalize('NFKC').trim().replace(/ +/g,' '):''
  const password=req.body?.password
  if(!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{2,31}$/u.test(username))
    return res.status(400).json({error:'Use 3–32 characters starting with a letter or number.'})
  if(!validPassword(password))
    return res.status(400).json({error:'Enter a password of 8–128 characters.'})
  const key='name:'+username.toLowerCase()
  if(limited('ip:'+req.ip,30)||limited(key,8)||busy>=3)
    return res.status(429).json({error:'Too many attempts. Try again in a minute.'})
  busy++
  try{
    const row=signup?null:await credential(username)
    const [salt,expected]=signup?[random()]:row?.hash.split(':')||[dummySalt]
    const digest=await digestPassword(password,salt)
    let id
    if(signup){
      id=await register(username,salt+':'+digest.toString('hex'))
      if(!id)return res.status(409).json({error:'Username unavailable. Log in or choose another.'})
    }else{
      if(!expected||!timingSafeEqual(digest,Buffer.from(expected,'hex')))
        return res.status(401).json({error:'Incorrect username or password.'})
      if((await credential(username))?.hash!==row.hash)return res.status(401).json({error:'Please log in again.'})
      id=row.id
    }
    attempts.delete(key)
    const data=await profile(id)
    const token=random()
    sessions.set(token,{user:data.user,until:Date.now()+12*3600000})
    res.status(signup?201:200).json({...data,token,room:roomFor(id)})
  }finally{busy--}
})
routes.get('/profile',async(req,res)=>{
  const session=sessionFor(bearer(req))
  if(!session)return res.status(401).json({error:'Please log in again.'})
  res.json({...await profile(session.user.id),room:roomFor(session.user.id)})
})
const isRecord=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const inRange=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max
function validSetting([key,value]){
  if(['desktopQuality','mobileQuality'].includes(key))return ['smooth','standard','ultra'].includes(value)
  if(key==='showFPS')return typeof value==='boolean'
  if(/^(mouse|touch)(Look|Aim|Dot|2x|4x|8x)$/.test(key))
    return inRange(value,10,250)
  if(!['wide','tall','desktopHUD'].includes(key)||!isRecord(value))return false
  return Object.entries(value).every(([name,item])=>
    (key==='desktopHUD'?['map','zone','health','rounds','counts','gear','hints']:['move','fire','aim','jump','crouch','prone','wall','heal','weapons','sprint','reload','scope','mods','grenade']).includes(name)&&
    isRecord(item)&&Object.keys(item).length===4&&inRange(item.x,0,1)&&inRange(item.y,0,1)&&
    inRange(item.size,75,175)&&inRange(item.alpha,30,100))
}
routes.post('/settings',async(req,res)=>{
  const session=sessionFor(bearer(req))
  if(!session)return res.status(401).json({error:'Please log in again.'})
  if(!isRecord(req.body)||!Object.entries(req.body).every(validSetting))
    return res.status(400).json({error:'Invalid control settings.'})
  if(limited('settings:'+session.user.id,60))return res.status(429).json({error:'Please retry in a minute.'})
  res.json({settings:await saveSettings(session.user.id,req.body)})
})
routes.post('/logout',(req,res)=>{
  revoke(bearer(req))
  res.sendStatus(204)
})

// Only this browser and the one-time Supabase email code together can
// complete the request. Supabase access and refresh tokens never reach the UI.
const cookieOptions={httpOnly:true,secure:!!process.env.RENDER,sameSite:'lax',path:'/api'}
function flowKey(req){
  return /(?:^|; *)astra_flow=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
}
async function authPost(path,body){
  const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:apikey}=process.env
  if(!url||!apikey)return null
  try{
    const response=await fetch(url+'/auth/v1/'+path,{
      method:'POST',headers:{apikey,'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(12000)
    })
    if(!response.ok)return null
    return await response.json()
  }catch{return null}
}
routes.post(['/verify-email','/forgot'],async(req,res)=>{
  const link=req.path==='/verify-email'
  const session=sessionFor(bearer(req))
  if(link&&!session)return res.status(401).json({error:'Please sign in first.'})
  const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():''
  if(!req.is('application/json')||email.length>254||!/^\S+@[^@\s]+\.\S+$/.test(email))
    return res.status(400).json({error:'Enter a valid email address.'})
  if(limited('send:'+req.ip,8)||limited('email:'+email,1))
    return res.status(429).json({error:'Wait one minute before requesting another email.'})
  const id=link?session.user.id:await recoveryUser(email)
  if(link&&(await profile(id)).user.verified)return res.status(409).json({error:'Recovery email already verified.'})
  const verifier=random(),key=random()
  const challenge=createHash('sha256').update(verifier).digest('base64url')
  const send=async()=>{
    const ok=await authPost('otp',{email,create_user:link,code_challenge:challenge,code_challenge_method:'s256'})
    if(ok)pending.set(key,{email,verifier,id,link,session,until:Date.now()+900000})
    return !!ok
  }
  if(link){
    if(!await send())return res.status(503).json({error:'Email unavailable. Check the address or sender settings and retry later.'})
  }else if(id){
    // Same public response and timing for unknown and registered addresses.
    void send()
  }
  res.cookie('astra_flow',key,{...cookieOptions,maxAge:900000}).json({sent:true})
})
const invalid=res=>res.status(400).json({error:'Invalid or expired link. Request a new email in this browser.'})
routes.post('/confirm-email',async(req,res)=>{
  const key=flowKey(req),flow=pending.get(key)
  const code=req.body?.code
  if(!flow||flow.until<Date.now()||typeof code!=='string'||code.length>256||!code)return invalid(res)
  pending.delete(key)
  const data=await authPost('token?grant_type=pkce',{auth_code:code,code_verifier:flow.verifier})
  const user=data?.user
  if(!user?.email_confirmed_at||!user.id||user.email?.toLowerCase()!==flow.email)return invalid(res)
  if(flow.link){
    if(![...sessions.values()].includes(flow.session)||flow.session.until<Date.now())return invalid(res)
    if(!await verifyAddress(flow.id,flow.email,user.id))return invalid(res)
    res.clearCookie('astra_flow',cookieOptions)
    return res.json({verified:true})
  }
  const reset=random()
  pending.set(reset,{id:flow.id,email:flow.email,uid:user.id,until:Date.now()+600000})
  res.clearCookie('astra_flow',cookieOptions).json({reset})
})
routes.post('/reset-password',async(req,res)=>{
  const {reset,password}=req.body||{}
  const flow=pending.get(reset)
  if(!flow?.uid||flow.until<Date.now())return invalid(res)
  if(!validPassword(password))return res.status(400).json({error:'Use 8–128 characters.'})
  if(busy>=3)return res.status(429).json({error:'Please retry shortly.'})
  pending.delete(reset)
  busy++
  try{
    const salt=random(),digest=await digestPassword(password,salt)
    if(!await changePassword(flow.id,flow.email,flow.uid,salt+':'+digest.toString('hex')))return invalid(res)
    for(const [key,item] of sessions)if(item.user.id===flow.id)revoke(key)
    for(const [key,item] of pending)if(item.id===flow.id)pending.delete(key)
    res.json({changed:true})
  }finally{busy--}
})

export function identify(socket,next){
  const token=socket.handshake.auth?.token
  const session=sessionFor(token)
  if(!session)return next(new Error('Please log in again.'))
  if(session.socket?.connected)return next(new Error('Already connected in another tab.'))
  socket.data.user=session.user
  session.socket=socket
  socket.once('disconnect',()=>{if(session.socket===socket)session.socket=null})
  next()
}
