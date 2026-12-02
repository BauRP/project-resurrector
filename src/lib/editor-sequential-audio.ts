import {canDecodeWaveformInMemory} from "./waveform-memory-budget";
export interface SequentialAudioItem{mediaId:string;kind:"video"|"audio";track:number;start:number;in:number;out:number;speed:number;reverse:boolean}
export interface SequentialAudioPart{mediaId:string;start:number;in:number;out:number;speed?:number;reverse?:boolean}
export interface SequentialAudioSlice{offset:number;delay:number;duration:number}
/** Duration passed to AudioBufferSourceNode.start is in source seconds. */
const audioTimelineDuration=(p:SequentialAudioPart)=>(p.out-p.in)/(p.speed??1);
export function planSequentialAudio(items:readonly SequentialAudioItem[],muted:Readonly<Record<string,boolean>>,duration:number):SequentialAudioPart[]{
 const audible=items.filter(i=>i.kind==="audio"&&!muted[`a${i.track}`]);
 if(audible.length>16)throw Error("Локальный экспорт поддерживает до шестнадцати отдельных звуковых клипов.");
 const parts=audible.map(i=>{
  if(!i.mediaId||![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.start<0||i.in<0||i.out<=i.in||
     i.speed<.25||i.speed>4||i.start+(i.out-i.in)/i.speed>duration+.001)
   throw Error("Звуковой клип выходит за границы видео или имеет неподдерживаемую скорость.");
  return {mediaId:i.mediaId,start:i.start,in:i.in,out:i.out,...(i.speed!==1?{speed:i.speed}:{}),...(i.reverse?{reverse:true}:{})};
 });
 // End events precede starts at a shared boundary: back-to-back clips do
 // not overlap. Bound simultaneous mix load, not the length of a playlist.
 const events=parts.flatMap(p=>[{time:p.start,delta:1},{time:p.start+audioTimelineDuration(p),delta:-1}]).sort((a,b)=>a.time-b.time||a.delta-b.delta);
 let active=0;
 for(const e of events){active+=e.delta;if(active>3)throw Error("Одновременно могут звучать не более трёх отдельных клипов.");}
 return parts;
}
/** Source-relative trim and timeline-relative delay are separate. */
export function sequentialAudioSlice(part:SequentialAudioPart,start:number,end:number,bufferDuration?:number):SequentialAudioSlice|null{
 const speed=part.speed??1;
 const a=Math.max(start,part.start),b=Math.min(end,part.start+audioTimelineDuration(part));
 if(!(b>a))return null;
 const elapsed=(a-part.start)*speed;
 if(part.reverse&&(bufferDuration===undefined||!Number.isFinite(bufferDuration)||bufferDuration+.001<part.out))throw Error("Не подготовлен обратный звуковой буфер.");
 const offset=part.reverse?Math.max(0,bufferDuration!-part.out+elapsed):part.in+elapsed;
 const duration=Math.min(part.out-part.in-elapsed,(b-a)*speed);
 return duration>0?{offset,delay:a-start,duration}:null;
}
export interface SequentialAudioSource{blob:Blob;duration:number}
export type SequentialAudioLoader=(mediaId:string)=>Promise<SequentialAudioSource>;
export interface PreparedSequentialAudio{part:SequentialAudioPart;buffer:AudioBuffer}
export const MAX_SEQUENTIAL_PCM_BYTES=24*1024*1024;
/** Reverse only the selected sample window into a COPY, never mutate the
 * original decoded buffer shared by forward clips. */
export function reverseSequentialAudioBuffer(audio:AudioContext,source:AudioBuffer,first=0,end=source.length,reverse=true):AudioBuffer{
 if(!Number.isSafeInteger(first)||!Number.isSafeInteger(end)||first<0||end>source.length||end<=first)
  throw Error("Неверные границы обратного звука.");
 const result=audio.createBuffer(source.numberOfChannels,end-first,source.sampleRate);
 for(let c=0;c<source.numberOfChannels;c++){
  const from=source.getChannelData(c),to=result.getChannelData(c);
  if(reverse){for(let i=0;i<to.length;i++)to[i]=from[end-1-i]!;}
  else to.set(from.subarray(first,end));
 }
 return result;
}
/** Preserve fractional source offsets within the sample-aligned trim. */
export function reverseAudioTrimWindow(part:SequentialAudioPart,source:Pick<AudioBuffer,"length"|"sampleRate">){
 const rate=source.sampleRate;
 if(!Number.isFinite(rate)||rate<=0||!Number.isSafeInteger(source.length)||source.length<=0||
    !Number.isFinite(part.in)||!Number.isFinite(part.out)||part.in<0||part.out<=part.in||part.out>source.length/rate+.001)
  throw Error("Неверные границы обратного звука.");
 const first=Math.floor(part.in*rate),end=Math.min(source.length,Math.ceil(part.out*rate));
 if(end<=first)throw Error("Пустой обратный звуковой фрагмент.");
 return {first,end,part:{...part,in:part.in-first/rate,out:Math.min(part.out,end/rate)-first/rate}};
}
/** Decode only bounded real source files, once per unique media ID. The
 * original file stays intact, and an unsupported decoder fails the export. */
export async function prepareSequentialAudio(parts:readonly SequentialAudioPart[],load:SequentialAudioLoader,audio:AudioContext,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>):Promise<PreparedSequentialAudio[]>{
 const buffers=new Map<string,AudioBuffer>(),reversed=new Map<string,AudioBuffer>();let used=0;
 const prepared:PreparedSequentialAudio[]=[];
 // Group by source while retaining output order. A reverse-only source
 // can be released as soon as all of its trimmed copies are prepared.
 const groups=new Map<string,{part:SequentialAudioPart;index:number}[]>();
 parts.forEach((part,index)=>{const group=groups.get(part.mediaId)??[];group.push({part,index});groups.set(part.mediaId,group);});
 for(const group of groups.values()){
 let trimForward=false;
 for(const {part,index} of group){
  let buffer=buffers.get(part.mediaId);
  if(!buffer){
   const source=await guarded(load(part.mediaId),13500,"Звуковой клип не загрузился");
   const estimated=source.duration*audio.sampleRate*2*4;
   if(!/^(audio|video)\//i.test(source.blob.type)||!canDecodeWaveformInMemory(source.blob.size,source.duration)||
      !Number.isFinite(estimated)||used+estimated>MAX_SEQUENTIAL_PCM_BYTES)
     throw Error("Звуковой клип превышает безопасный объём памяти.");
   const bytes=await guarded(new Promise<ArrayBuffer>((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Звук не прочитан"));
    reader.onerror=()=>reject(Error("Звук не прочитан"));reader.onabort=()=>reject(Error("Чтение звука отменено"));reader.readAsArrayBuffer(source.blob);
   }),8000,"Чтение звука не завершено");
   buffer=await guarded(audio.decodeAudioData(bytes),12000,"Не удалось декодировать звук");
   const size=buffer.length*buffer.numberOfChannels*4;
   if(buffer.numberOfChannels<1||buffer.numberOfChannels>2||!Number.isFinite(size)||size<=0||used+size>MAX_SEQUENTIAL_PCM_BYTES||
      !Number.isFinite(buffer.duration)||buffer.duration>source.duration+.25)
    throw Error("Декодированный звук превышает безопасный объём.");
   used+=size;buffers.set(part.mediaId,buffer);
   // For mixed/forward-only sources, compact all parts only when every
   // unique sample range fits at peak and copies save at least half the PCM.
   const ranges=new Map<string,number>();
   for(const row of group){
    const trim=reverseAudioTrimWindow(row.part,buffer);
    ranges.set(JSON.stringify([trim.first,trim.end,!!row.part.reverse]),(trim.end-trim.first)*buffer.numberOfChannels*4);
   }
   const copies=[...ranges.values()].reduce((a,b)=>a+b,0);
   trimForward=copies<=size/2&&used+copies<=MAX_SEQUENTIAL_PCM_BYTES;
  }
  if(part.out>buffer.duration+.001)throw Error("Звуковой клип короче выбранной обрезки.");
  if(part.reverse||trimForward){
   const trim=reverseAudioTrimWindow(part,buffer),key=JSON.stringify([part.mediaId,trim.first,trim.end,!!part.reverse]);
   let reversedBuffer=reversed.get(key);
   if(!reversedBuffer){
    const size=(trim.end-trim.first)*buffer.numberOfChannels*4;
    if(used+size>MAX_SEQUENTIAL_PCM_BYTES)throw Error("Обратный звук превышает безопасный объём памяти.");
    reversedBuffer=reverseSequentialAudioBuffer(audio,buffer,trim.first,trim.end,!!part.reverse);used+=size;reversed.set(key,reversedBuffer);
   }
   prepared[index]={part:trim.part,buffer:reversedBuffer};
  }else prepared[index]={part,buffer};
 }
 if(trimForward||group.every(row=>row.part.reverse)){
  const id=group[0]!.part.mediaId,decoded=buffers.get(id);
  if(decoded){used-=decoded.length*decoded.numberOfChannels*4;buffers.delete(id);}
 }
 }
 return prepared;
}
/** Re-schedule only the intersection with the current video part. Stop all
 * these nodes when the recorder pauses for a clip switch. */
export function scheduleSequentialAudio(parts:readonly PreparedSequentialAudio[],audio:AudioContext,destination:AudioNode,
 start:number,end:number,anchor=audio.currentTime):AudioBufferSourceNode[]{
 const nodes:AudioBufferSourceNode[]=[];
 try{
  for(const part of parts){
   const slice=sequentialAudioSlice(part.part,start,end,part.buffer.duration);if(!slice)continue;
   const node=audio.createBufferSource();nodes.push(node);node.buffer=part.buffer;node.connect(destination);
   const speed=part.part.speed??1;
   if(speed!==1)node.playbackRate.value=speed;
   node.start(anchor+slice.delay,slice.offset,slice.duration);
  }
  return nodes;
 }catch(error){stopSequentialAudio(nodes);throw error;}
}
export function stopSequentialAudio(nodes:readonly AudioBufferSourceNode[]):void{
 for(const node of nodes){try{node.stop();}catch{/* already ended */}try{node.disconnect();}catch{/* already disconnected */}}
}
