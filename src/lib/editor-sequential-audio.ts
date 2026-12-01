import {canDecodeWaveformInMemory} from "./waveform-memory-budget";
export interface SequentialAudioItem{mediaId:string;kind:"video"|"audio";track:number;start:number;in:number;out:number;speed:number;reverse:boolean}
export interface SequentialAudioPart{mediaId:string;start:number;in:number;out:number;speed?:number}
export interface SequentialAudioSlice{offset:number;delay:number;duration:number}
/** Duration passed to AudioBufferSourceNode.start is in source seconds. */
const audioTimelineDuration=(p:SequentialAudioPart)=>(p.out-p.in)/(p.speed??1);
export function planSequentialAudio(items:readonly SequentialAudioItem[],muted:Readonly<Record<string,boolean>>,duration:number):SequentialAudioPart[]{
 const audible=items.filter(i=>i.kind==="audio"&&!muted[`a${i.track}`]);
 if(audible.length>8)throw Error("Локальный экспорт поддерживает до восьми отдельных звуковых клипов.");
 const parts=audible.map(i=>{
  if(!i.mediaId||![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.start<0||i.in<0||i.out<=i.in||
     i.speed<.25||i.speed>4||i.reverse||i.start+(i.out-i.in)/i.speed>duration+.001)
   throw Error("Звуковой клип выходит за границы видео или имеет неподдерживаемую скорость.");
  return {mediaId:i.mediaId,start:i.start,in:i.in,out:i.out,...(i.speed!==1?{speed:i.speed}:{})};
 });
 // End events precede starts at a shared boundary: back-to-back clips do
 // not overlap. Bound simultaneous mix load, not the length of a playlist.
 const events=parts.flatMap(p=>[{time:p.start,delta:1},{time:p.start+audioTimelineDuration(p),delta:-1}]).sort((a,b)=>a.time-b.time||a.delta-b.delta);
 let active=0;
 for(const e of events){active+=e.delta;if(active>3)throw Error("Одновременно могут звучать не более трёх отдельных клипов.");}
 return parts;
}
/** Source-relative trim and timeline-relative delay are separate. */
export function sequentialAudioSlice(part:SequentialAudioPart,start:number,end:number):SequentialAudioSlice|null{
 const speed=part.speed??1;
 const a=Math.max(start,part.start),b=Math.min(end,part.start+audioTimelineDuration(part));
 if(!(b>a))return null;
 const offset=part.in+(a-part.start)*speed;
 const duration=Math.min(part.out-offset,(b-a)*speed);
 return duration>0?{offset,delay:a-start,duration}:null;
}
export interface SequentialAudioSource{blob:Blob;duration:number}
export type SequentialAudioLoader=(mediaId:string)=>Promise<SequentialAudioSource>;
export interface PreparedSequentialAudio{part:SequentialAudioPart;buffer:AudioBuffer}
export const MAX_SEQUENTIAL_PCM_BYTES=24*1024*1024;
/** Decode only bounded real source files, once per unique media ID. The
 * original file stays intact, and an unsupported decoder fails the export. */
export async function prepareSequentialAudio(parts:readonly SequentialAudioPart[],load:SequentialAudioLoader,audio:AudioContext,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>):Promise<PreparedSequentialAudio[]>{
 const buffers=new Map<string,AudioBuffer>();let used=0;
 const prepared:PreparedSequentialAudio[]=[];
 for(const part of parts){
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
  }
  if(part.out>buffer.duration+.001)throw Error("Звуковой клип короче выбранной обрезки.");
  prepared.push({part,buffer});
 }
 return prepared;
}
/** Re-schedule only the intersection with the current video part. Stop all
 * these nodes when the recorder pauses for a clip switch. */
export function scheduleSequentialAudio(parts:readonly PreparedSequentialAudio[],audio:AudioContext,destination:AudioNode,
 start:number,end:number):AudioBufferSourceNode[]{
 const nodes:AudioBufferSourceNode[]=[];
 const anchor=audio.currentTime;
 try{
  for(const part of parts){
   const slice=sequentialAudioSlice(part.part,start,end);if(!slice)continue;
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
