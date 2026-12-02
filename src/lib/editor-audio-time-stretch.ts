/**
 * Bounded waveform-similarity overlap-add (WSOLA) for the local editor.
 * All channels share grain positions, preserving the stereo image. Each
 * grain is read at its original sample rate instead of resampling the
 * entire clip. Pitch is approximate on complex/transient-heavy material.
 * No input buffer mutation and no large intermediate PCM arrays.
 */
export function stretchedAudioLength(seconds:number,rate:number,speed:number):number{
 if(!Number.isFinite(seconds)||seconds<=0||!Number.isFinite(rate)||rate<8000||rate>192000||
    !Number.isFinite(speed)||speed<.25||speed>4)throw Error("Недопустимые параметры изменения темпа.");
 const count=Math.ceil(seconds*rate/speed);
 if(!Number.isSafeInteger(count)||count<1)throw Error("Недопустимая длительность звука.");
 return count;
}
export async function stretchEditorAudio(
 audio:Pick<AudioContext,"createBuffer">,source:AudioBuffer,offset:number,seconds:number,speed:number,
 availableBytes:number,yieldWork:()=>Promise<void>,
):Promise<AudioBuffer>{
 const rate=source.sampleRate,channels=source.numberOfChannels;
 const count=stretchedAudioLength(seconds,rate,speed);
 if(![1,2].includes(channels)||!Number.isFinite(offset)||offset<0||
    !Number.isSafeInteger(source.length)||source.length<1||
    offset+seconds>source.length/rate+.001||
    !Number.isFinite(availableBytes)||count*channels*4>availableBytes)
  throw Error("Изменение темпа превышает безопасный объём звука.");
 const from=offset*rate,sourceCount=Math.max(1,Math.min(Math.floor(seconds*rate+1e-6),Math.ceil(source.length-from)));
 if(from>=source.length||sourceCount<1)throw Error("Нет звука в выбранном интервале.");
 const input=Array.from({length:channels},(_,c)=>source.getChannelData(c));
 const result=audio.createBuffer(channels,count,rate);
 const output=Array.from({length:channels},(_,c)=>result.getChannelData(c));
 const last=Math.min(source.length-1,Math.ceil(from+seconds*rate)-1);
 const sample=(c:number,index:number)=>{
  const t=Math.min(last,Math.max(from,from+index)),a=Math.floor(t),b=Math.min(last,a+1);
  return input[c]![a]!*(1-(t-a))+input[c]![b]!*(t-a);
 };
 const grain=Math.min(sourceCount,Math.max(2,Math.round(rate*.04)));
 const hop=Math.max(1,Math.floor(grain/2)),maxStart=Math.max(0,sourceCount-grain);
 const radius=Math.max(1,Math.round(rate*.012));
 const sampleStep=Math.max(1,Math.floor(rate/6000)),candidateStep=Math.max(1,Math.floor(rate/12000));
 for(let c=0;c<channels;c++)for(let i=0;i<Math.min(grain,count);i++)output[c]![i]=sample(c,i);
 // Yield before further work and after each small batch. The caller's
 // guarded yield enforces cancellation and the export deadline.
 await yieldWork();
 let blocks=0;
 for(let pos=hop;pos<count;pos+=hop){
  const overlap=Math.min(grain-hop,count-pos);
  const expected=Math.max(0,Math.min(maxStart,Math.round(pos*speed)));
  let best=expected,bestScore=-Infinity;
  const compare=(candidate:number)=>{
   let xy=0,xx=0,yy=0;
   for(let c=0;c<channels;c++)for(let i=0;i<overlap;i+=sampleStep){
    const a=output[c]![pos+i]!,b=sample(c,candidate+i);
    xy+=a*b;xx+=a*a;yy+=b*b;
   }
   // A small distance tie-breaker prevents drifting on silence or
   // periodic signals; use a common alignment for stereo channels.
   const score=(xx>1e-12&&yy>1e-12?xy/Math.sqrt(xx*yy):0)-Math.abs(candidate-expected)/Math.max(1,radius)*.002;
   if(score>bestScore){bestScore=score;best=candidate;}
  };
  compare(expected);
  for(let candidate=Math.max(0,expected-radius);candidate<=Math.min(maxStart,expected+radius);candidate+=candidateStep)compare(candidate);
  for(let c=0;c<channels;c++)for(let i=0;i<Math.min(grain,count-pos);i++){
   const next=sample(c,best+i);
   const mix=i<overlap?(i+1)/(overlap+1):1;
   output[c]![pos+i]=output[c]![pos+i]!*(1-mix)+next*mix;
  }
  if(++blocks%12===0)await yieldWork();
 }
 return result;
}
