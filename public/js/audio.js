import {ZONE_SECONDS} from './config.js'
export function gameAudio(){
  let ctx,output,noise,nextStep=0,nextAlarm=0
  async function unlock(){
    if(!ctx){
      ctx=new AudioContext()
      output=ctx.createGain()
      output.gain.value=.36
      const limiter=ctx.createDynamicsCompressor()
      output.connect(limiter).connect(ctx.destination)
      noise=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate)
      const samples=noise.getChannelData(0)
      for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1
    }
    if(ctx.state==='suspended')await ctx.resume()
  }
  function sound(type,start,end,duration,level,delay=0){
    if(ctx?.state!=='running')return
    const time=ctx.currentTime+delay
    const env=ctx.createGain()
    let source,frequency
    if(type==='noise'){
      source=ctx.createBufferSource()
      source.buffer=noise
      const filter=ctx.createBiquadFilter()
      filter.type='lowpass'
      source.connect(filter).connect(env)
      frequency=filter.frequency
    }else{
      source=ctx.createOscillator()
      source.type=type
      frequency=source.frequency
      source.connect(env)
    }
    frequency.setValueAtTime(start,time)
    frequency.exponentialRampToValueAtTime(end,time+duration)
    env.gain.setValueAtTime(.0001,time)
    env.gain.linearRampToValueAtTime(level,time+.004)
    env.gain.exponentialRampToValueAtTime(.0001,time+duration)
    env.connect(output)
    source.start(time)
    source.stop(time+duration+.01)
  }
  function shot(slot,distance=0,quiet=false){
    const gain=(quiet?.26:1)/(1+distance*(quiet?.24:.095))
    const length=[.24,.46,.72,.34,.22,.16,.53,.82][slot]
    sound('noise',[7000,4000,10000,5400,7800,6200,3600,9200][slot],240,length,1.7*gain)
    sound('triangle',[190,128,240,155,210,250,118,146][slot],38,length*.84,gain)
    sound('noise',2600,1100,.08,.38*gain,length*.42)
  }
  function wall(distance=0){
    const level=.65/(1+.08*distance)
    sound('noise',240,5100,.38,level)
    sound('sine',160,52,.41,level)
    for(let i=0;i<4;i++)sound('triangle',720+i*260,1500+i*240,.18,level*.33,i*.038)
  }
  function hit(head){
    sound('noise',8000,1800,.063,.47)
    sound('sine',head?1710:970,620,.093,.42)
  }
  function update(p,radius,time){
    if(!ctx||!p?.hp)return
    const now=ctx.currentTime
    if(p.moving&&!p.y&&now>=nextStep){
      sound('noise',850,135,.15,p.prone?.06:p.crouch?.12:.38)
      sound('sine',105,55,.1,.14)
      nextStep=now+(p.prone?.72:p.crouch?.5:p.sprint?.235:.34)
    }
    if(radius!==null&&(Math.hypot(p.x,p.z)>radius||time%ZONE_SECONDS>=ZONE_SECONDS-10)&&now>=nextAlarm){
      sound('triangle',550,380,.28,.24)
      sound('triangle',550,380,.28,.24,.32)
      nextAlarm=now+2
    }
  }
  return {unlock,shot,blast(distance){const level=1/(1+.07*distance);sound("noise",3000,90,.8,level);sound("sine",115,27,.58,level)},reload(){sound("noise",4700,900,.1,.42);sound("triangle",520,145,.08,.12,.12)},wall,hit,update,mute(on){if(output)output.gain.value=on?0:.36},
    dispose(){return ctx?.close()}}
}
