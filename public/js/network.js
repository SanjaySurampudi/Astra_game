let token=sessionStorage.getItem('astraSession')
let preferences={}
export function loadSettings(data){preferences=data||{}}
export function setting(name){return preferences[name]}
export async function saveSettings(values){
  const session=token
  const result=await request('settings',values)
  if(token===session)loadSettings(result.settings)
}
export function forget(){
  loadSettings()
  token=null
  sessionStorage.removeItem('astraSession')
}
export async function request(path,body){
  const headers={'Content-Type':'application/json'}
  if(token)headers.Authorization='Bearer '+token
  const res=await fetch('/api/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)})
  if(res.status===204)return
  const data=await res.json()
  if(!res.ok){
    if(res.status===401)forget()
    throw Error(data.error)
  }
  if(data.token){
    token=data.token
    sessionStorage.setItem('astraSession',token)
  }
  return data
}
export function signedIn(){return !!token}
export function connect(code,handlers){
  const socket=window.io({auth:{token},reconnection:true,forceNew:true})
  let seated=false
  socket.on('seat',()=>{seated=true})
  socket.on('connect',()=>socket.emit('join',seated?'resume':code))
  for(const [event,fn] of Object.entries(handlers))socket.on(event,fn)
  return socket
}
