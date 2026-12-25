import { Router } from 'express'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { profile, register, credential } from './db.js'

const derive=promisify(scrypt)
const sessions=new Map(), attempts=new Map()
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
  if(typeof password!=='string'||password.length<12||password.length>128)
    return res.status(400).json({error:'Enter a password of 12–128 characters.'})
  const key='name:'+username.toLowerCase()
  if(limited('ip:'+req.ip,30)||limited(key,8)||busy>=3)
    return res.status(429).json({error:'Too many attempts. Try again in a minute.'})
  busy++
  try{
    const row=signup?null:await credential(username)
    const [salt,expected]=signup?[random()]:row?.hash.split(':')||[dummySalt]
    const digest=await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
    let id
    if(signup){
      id=await register(username,salt+':'+digest.toString('hex'))
      if(!id)return res.status(409).json({error:'Username unavailable. Log in or choose another.'})
    }else{
      if(!expected||!timingSafeEqual(digest,Buffer.from(expected,'hex')))
        return res.status(401).json({error:'Incorrect username or password.'})
      id=row.id
    }
    attempts.delete(key)
    const data=await profile(id)
    const token=random()
    sessions.set(token,{user:data.user,until:Date.now()+12*3600000})
    res.status(signup?201:200).json({...data,token})
  }finally{busy--}
})
routes.get('/profile',async(req,res)=>{
  const session=sessionFor(bearer(req))
  if(!session)return res.status(401).json({error:'Please log in again.'})
  res.json(await profile(session.user.id))
})
routes.post('/logout',(req,res)=>{
  revoke(bearer(req))
  res.sendStatus(204)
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
