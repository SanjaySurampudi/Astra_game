export async function profile(username){
  const res=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username})})
  const data=await res.json()
  if(!res.ok)throw Error(data.error)
  return data
}
export function connect(token,code,handlers){
  const socket=window.io({auth:{token},reconnection:false,forceNew:true})
  socket.on('connect',()=>socket.emit('join',code))
  for(const [event,fn] of Object.entries(handlers))socket.on(event,fn)
  return socket
}
