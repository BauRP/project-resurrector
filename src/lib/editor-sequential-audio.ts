import type {NativeAudioLease,NativePcmSource} from "./editor-native-audio";
import {canDecodeWaveformInMemory} from "./waveform-memory-budget";
import {stretchEditorAudio,stretchedAudioLength} from "./editor-audio-time-stretch";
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
type AudioMetadataGuard=<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>;
/** Recover metadata from the same local file without decoding whole-file PCM.
 * Never infer source duration from the selected timeline trim. */
export async function recoverSequentialAudioSource(source:SequentialAudioSource,guarded:AudioMetadataGuard,
 inspect:(blob:Blob,guard:AudioMetadataGuard)=>Promise<number>=inspectLocalAudioDuration):Promise<SequentialAudioSource>{
 if(Number.isFinite(source.duration)&&source.duration>0)return source;
 if(!/^(audio|video)\//i.test(source.blob.type)||source.blob.size<=0)throw Error("Звуковой клип недоступен.");
 const duration=await inspect(source.blob,guarded);
 if(!Number.isFinite(duration)||duration<=0||duration>86400)throw Error("Длительность звукового источника не подтверждена.");
 return {...source,duration};
}
async function inspectLocalAudioDuration(blob:Blob,guarded:AudioMetadataGuard):Promise<number>{
 // PCM WAV has a bounded, independently parseable header; avoid loading a
 // long source into a media decoder solely to discover its duration.
 if(/^audio\/(wav|wave|x-wav|vnd\.wave)(;|$)/i.test(blob.type)){
  const header=await guarded(readAudioBytes(blob.slice(0,65536)),8000,"Заголовок WAV не прочитан.");
  const wav=parsePcmWavHeader(header,blob.size);
  if(wav)return wav.frames/wav.rate;
 }
 const element=document.createElement(/^video\//i.test(blob.type)?"video":"audio");
 const url=URL.createObjectURL(blob);
 try{
  element.preload="metadata";element.muted=true;
  const metadata=new Promise<void>((resolve,reject)=>{
   element.onloadedmetadata=()=>resolve();element.onerror=()=>reject(Error("Звуковой источник не открылся."));
   try{element.src=url;element.load();}catch(error){reject(error);}
  });
  await guarded(metadata,6500,"Длительность звукового источника не получена.");
  return element.duration;
 }finally{
  element.onloadedmetadata=null;element.onerror=null;
  try{element.pause();element.removeAttribute("src");element.load();}finally{URL.revokeObjectURL(url);}
 }
}
/** Audio planning and resident PCM preparation reuse one original and its
 * confirmed metadata. A failed load is never cached. */
export function createSequentialAudioSourceCache(load:SequentialAudioLoader){
 const entries=new Map<string,SequentialAudioSource>();
 return {clear:()=>entries.clear(),load:async(id:string)=>{
  const known=entries.get(id);if(known)return known;
  const source=await load(id);entries.set(id,source);return source;
 }};
}
export interface PreparedSequentialAudio{part:SequentialAudioPart;buffer:AudioBuffer}
export const MAX_SEQUENTIAL_PCM_BYTES=24*1024*1024;
/** A single forward soundtrack covering the continuous timeline can use a
 * real streaming HTML decoder when whole-file PCM would exceed its budget. */
export function fullTimelineStreamingAudio(parts:readonly SequentialAudioPart[],duration:number):SequentialAudioPart|null{
 const part=parts[0];if(parts.length!==1||!part||part.reverse||![duration,part.start,part.in,part.out,part.speed??1].every(Number.isFinite)||duration<=0||part.start!==0||part.in<0||part.out<=part.in||(part.speed??1)<.25||(part.speed??1)>4||Math.abs(audioTimelineDuration(part)-duration)>.001)return null;
 return part;
}
/** At most one complete forward soundtrack is streamed. Other clips retain
 * exact PCM scheduling; do not choose an ambiguous second full soundtrack. */
export function mixedTimelineStreamingAudio(parts:readonly SequentialAudioPart[],duration:number):SequentialAudioPart|null{
 const candidates=parts.filter(part=>fullTimelineStreamingAudio([part],duration)!==null);
 return candidates.length===1?candidates[0]!:null;
}
/** Up to three independently clocked full forward soundtracks; the existing
 * planner already bounds simultaneous separately audible clips to three. */
export function fullTimelineStreamingAudioParts(parts:readonly SequentialAudioPart[],duration:number):SequentialAudioPart[]{
 const candidates=parts.filter(part=>fullTimelineStreamingAudio([part],duration)!==null);
 if(candidates.length>3)throw Error("Одновременно допускаются не более трёх потоковых звуковых дорожек.");
 return candidates;
}
/** Forward tracks may also occupy exact existing video intervals. Do not
 * start or stop a decoder at a mid-interval timestamp or create extra cuts. */
export function cutAlignedStreamingAudioParts(parts:readonly SequentialAudioPart[],duration:number,boundaries:readonly number[]):SequentialAudioPart[]{
 const full=fullTimelineStreamingAudioParts(parts,duration);
 const atCut=(time:number)=>boundaries.some(t=>Number.isFinite(t)&&Math.abs(t-time)<1e-6);
 return [...full,...parts.filter(p=>!full.includes(p)&&!p.reverse&&[p.start,p.in,p.out,p.speed??1].every(Number.isFinite)&&p.start>=0&&p.in>=0&&p.out>p.in&&(p.speed??1)>=.25&&(p.speed??1)<=4&&p.start+audioTimelineDuration(p)<=duration+1e-6&&atCut(p.start)&&atCut(p.start+audioTimelineDuration(p)))];
}
export function streamingAudioCoversInterval(part:SequentialAudioPart,start:number,end:number):boolean{
 return end>start&&start>=part.start-1e-6&&end<=part.start+audioTimelineDuration(part)+.001;
}
export function streamingAudioInSync(part:SequentialAudioPart,timelineTime:number,sourceTime:number,ended:boolean):boolean{
 const expected=streamingAudioSourceTime(part,timelineTime),speed=part.speed??1;
 if(![timelineTime,sourceTime,expected,speed,part.in,part.out,part.start].every(Number.isFinite)||
   speed<.25||speed>4||part.in<0||part.out<=part.in||part.start<0||part.reverse||
   Math.abs(sourceTime-expected)/speed>.25)return false;
 // End-of-file is valid only when BOTH the timeline and real source have
 // reached the selected trim, within the same timeline-relative tolerance.
 // A decoder ending early is not cured by the video reaching its final cut.
 return !ended||(Math.abs(part.out-expected)/speed<=.12&&
   Math.abs(part.out-sourceTime)/speed<=.12);
}
/** At the final cut require actual source completion even if HTML audio
 * has not fired ended yet. Intermediate video cuts retain normal drift
 * tolerance; they must not be mistaken for the soundtrack's last cut. */
export function streamingAudioCutComplete(part:SequentialAudioPart,timelineTime:number,sourceTime:number,ended:boolean):boolean{
 if(!streamingAudioInSync(part,timelineTime,sourceTime,ended))return false;
 const speed=part.speed??1,finish=part.start+audioTimelineDuration(part);
 return timelineTime<finish-1e-6||Math.abs(part.out-sourceTime)/speed<=.12;
}
export function shouldStreamSequentialAudio(source:SequentialAudioSource,sampleRate:number):boolean{
 return /^audio\/(mpeg|mp3|mp4|aac|ogg|opus|webm|flac|x-flac|x-m4a)(;|$)/i.test(source.blob.type)&&Number.isFinite(source.duration)&&source.duration>0&&source.blob.size>0&&(!canDecodeWaveformInMemory(source.blob.size,source.duration)||source.duration*sampleRate*8>MAX_SEQUENTIAL_PCM_BYTES);
}
/** Embedded audio in MP4/WebM can use the existing private Android PCM
 * decoder when whole-file Web Audio decoding would exceed the budget.
 * It never enters the HTML audio-only streaming path. */
/** Existing Android spool bounds; a browser failure cannot bypass them. */
export function nativeWindowedAudioFallbackAllowed(source:SequentialAudioSource,sampleRate:number):boolean{
 return shouldDecodeNativeWindowedAudio(source,sampleRate)&&source.blob.size<=32*1024*1024&&source.duration<=600;
}
export function shouldDecodeNativeWindowedAudio(source:SequentialAudioSource,sampleRate:number):boolean{
 return shouldStreamSequentialAudio(source,sampleRate)||
  (/^video\/(mp4|webm)(;|$)/i.test(source.blob.type)&&Number.isFinite(source.duration)&&source.duration>0&&source.blob.size>0&&
   (!canDecodeWaveformInMemory(source.blob.size,source.duration)||source.duration*sampleRate*8>MAX_SEQUENTIAL_PCM_BYTES));
}
export function streamingAudioSourceTime(part:SequentialAudioPart,timelineTime:number):number{
 return Math.min(part.out,Math.max(part.in,part.in+(timelineTime-part.start)*(part.speed??1)));
}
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
/** Choose compact PCM copies only if their allocation fits before the
 * original is released. The retained trim may be larger than half when
 * that is necessary to fit the later tempo output. */
export function shouldCompactSequentialSource(used:number,size:number,copies:number,tempoBytes:number):boolean{
 const helpsTempo=tempoBytes>0&&copies<size&&used+tempoBytes>MAX_SEQUENTIAL_PCM_BYTES&&
   used-size+copies+tempoBytes<=MAX_SEQUENTIAL_PCM_BYTES;
 return (copies<=size/2||helpsTempo)&&used+copies<=MAX_SEQUENTIAL_PCM_BYTES;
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
type PcmWav={offset:number;frames:number;channels:number;rate:number;block:number;bits?:8|24|32|64;floating?:true};
/** Parse little-endian integer and IEEE float WAV, including extensible
 * headers with an exact supported subtype and full-width valid bits.
 * No guess about compressed formats or unsupported WAV variants. */
export function parsePcmWavHeader(bytes:ArrayBuffer,fileSize:number):PcmWav|null{
 const v=new DataView(bytes);
 const tag=(i:number)=>String.fromCharCode(v.getUint8(i),v.getUint8(i+1),v.getUint8(i+2),v.getUint8(i+3));
 if(v.byteLength<12||tag(0)!=="RIFF"||tag(8)!=="WAVE")return null;
 const end=v.getUint32(4,true)+8;
 if(end>fileSize||end<12)return null;
 let format:Omit<PcmWav,"offset"|"frames">|undefined;
 for(let pos=12;pos+8<=v.byteLength&&pos+8<=end;){
  const name=tag(pos),size=v.getUint32(pos+4,true),offset=pos+8,next=offset+size+(size%2);
  if(next>end)return null;
  if(name==="fmt "){
   if(format||size<16||offset+16>v.byteLength)return null;
   let encoding=v.getUint16(offset,true);
   const channels=v.getUint16(offset+2,true),rate=v.getUint32(offset+4,true),block=v.getUint16(offset+12,true),bits=v.getUint16(offset+14,true);
   if(encoding===0xfffe){
    // WAVE_FORMAT_EXTENSIBLE: reject unknown channel layouts or reduced
    // valid-bit precision instead of interpreting the wrong sample format.
    if(size<40||offset+40>v.byteLength||v.getUint16(offset+16,true)<22||v.getUint16(offset+16,true)>size-18||v.getUint16(offset+18,true)!==bits)return null;
    const mask=v.getUint32(offset+20,true);
    if(mask!==0&&mask!==(channels===1?4:3))return null;
    const tail=[0,0,16,0,128,0,0,170,0,56,155,113];
    if(!tail.every((b,i)=>v.getUint8(offset+28+i)===b))return null;
    encoding=v.getUint32(offset+24,true);
   }
   const floating=encoding===3;
   if((encoding!==1&&!floating)||![1,2].includes(channels)||rate<8000||rate>192000||!(floating?[32,64]:[8,16,24,32]).includes(bits)||block!==channels*bits/8||v.getUint32(offset+8,true)!==rate*block)return null;
   format={channels,rate,block,...(bits===16?{}:{bits:bits as 8|24|32|64}),...(floating?{floating:true as const}:{})};
  }else if(name==="data"){
   if(!format||size===0||size%format.block)return null;
   return {...format,offset,frames:size/format.block};
  }
  if(next>v.byteLength)return null;
  pos=next;
 }
 return null;
}
function readAudioBytes(blob:Blob):Promise<ArrayBuffer>{
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Звук не прочитан"));
  reader.onerror=()=>reject(Error("Звук не прочитан"));
  reader.onabort=()=>reject(Error("Чтение звука отменено"));
  reader.readAsArrayBuffer(blob);
 });
}
/** Read only selected integer/float PCM samples, including reverse direction. The
 * compressed/other codecs retain their existing whole-file safety gate. */
export async function readPcmWavTrim(blob:Blob|NativePcmSource,wav:PcmWav,part:SequentialAudioPart,audio:AudioContext,
 available:number,guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>):Promise<PreparedSequentialAudio>{
 const bits=wav.bits??16,sampleBytes=bits/8;
 if(!(wav.floating?[32,64]:[8,16,24,32]).includes(bits)||![1,2].includes(wav.channels)||!Number.isSafeInteger(wav.rate)||wav.rate<8000||wav.rate>192000||wav.block!==wav.channels*sampleBytes||!Number.isSafeInteger(wav.offset)||wav.offset<0||!Number.isSafeInteger(wav.frames)||wav.frames<=0||wav.offset+wav.frames*wav.block>blob.size)throw Error("Неверный формат WAV.");
 const trim=reverseAudioTrimWindow(part,{length:wav.frames,sampleRate:wav.rate});
 const count=trim.end-trim.first,bytes=count*wav.block,pcm=count*wav.channels*4;
 const chunkFrames=Math.max(1,Math.floor(262144/wav.block));
 if(pcm+Math.min(bytes,chunkFrames*wav.block)>available)throw Error("Звуковой фрагмент превышает безопасный объём памяти.");
 const buffer=audio.createBuffer(wav.channels,count,wav.rate);
 for(let first=0;first<count;first+=chunkFrames){
  const end=Math.min(count,first+chunkFrames);
  const from=wav.offset+(trim.first+first)*wav.block,to=wav.offset+(trim.first+end)*wav.block;
  const raw=await guarded(blob instanceof Blob?readAudioBytes(blob.slice(from,to)):blob.read(from,to),8000,"Чтение фрагмента PCM не завершено");
  if(raw.byteLength!==(end-first)*wav.block)throw Error("Неполный звуковой фрагмент WAV.");
  const data=new DataView(raw);
  for(let c=0;c<wav.channels;c++){
   const output=buffer.getChannelData(c);
   for(let i=first;i<end;i++){
    const at=((i-first)*wav.channels+c)*sampleBytes;
    const sample=wav.floating?(bits===32?data.getFloat32(at,true):data.getFloat64(at,true)):bits===8?(data.getUint8(at)-128)/128:bits===16?data.getInt16(at,true)/32768:bits===24?((data.getUint8(at)|(data.getUint8(at+1)<<8)|(data.getInt8(at+2)<<16))/8388608):data.getInt32(at,true)/2147483648;
    if(!Number.isFinite(sample)||Math.abs(sample)>3.4028234663852886e38)throw Error("Некорректный звуковой семпл WAV.");
    output[part.reverse?count-1-i:i]=sample;
   }
  }
 }
 return {part:trim.part,buffer};
}
/** Map each output interval back to the original WAV at its chosen tempo.
 * Reverse slices descend through the original source, not just reverse
 * samples inside forward-moving windows. */
export function windowedWavPart(part:SequentialAudioPart,start:number,end:number):SequentialAudioPart|null{
 const speed=part.speed??1;
 if(![part.start,part.in,part.out,start,end,speed].every(Number.isFinite)||speed<.25||speed>4||part.start<0||part.in<0||part.out<=part.in||end<=start)return null;
 const a=Math.max(start,part.start),b=Math.min(end,part.start+(part.out-part.in)/speed);
 if(b-a<1e-9)return null;
 const offset=(a-part.start)*speed,finish=(b-part.start)*speed;
 return {...part,start:a,in:Math.max(part.in,part.reverse?part.out-finish:part.in+offset),out:Math.min(part.out,part.reverse?part.out-offset:part.in+finish)};
}
type ReadyWindowedAudio={blob:Blob|NativePcmSource;wav:PcmWav};
type DeferredWindowedAudio={resolve:()=>Promise<ReadyWindowedAudio|null>;duration:number};
type WindowedAudioEntry=ReadyWindowedAudio|DeferredWindowedAudio;
export type WindowedWavSource={part:SequentialAudioPart}&WindowedAudioEntry;
export function preparedAudioBytes(rows:readonly PreparedSequentialAudio[]):number{
 return [...new Set(rows.map(row=>row.buffer))].reduce((n,b)=>n+b.length*b.numberOfChannels*4,0);
}
/** Budget resident whole-file PCM together with the largest possible
 * four-second output block of already windowed audio. Native PCM format
 * is not yet known: use the existing accepted upper sample rate and stereo.
 * This is a conservative routing estimate, not a new memory limit. */
export function windowedPcmIntervalBytes(sources:readonly WindowedWavSource[],start:number,end:number):number{
 let output=0,scratch=0;
 // Identical PCM windows already share one decoded buffer in the mixer.
 // Count only identical source references and exact trim/format identities.
 const seen=new Map<Blob|NativePcmSource|DeferredWindowedAudio["resolve"],Set<string>>();
 for(const source of sources){
  const p=windowedWavPart(source.part,start,end);
  if(!p)continue;
  const speed=p.speed??1,seconds=audioTimelineDuration(p);
  const rate="resolve" in source?192000:source.wav.rate,channels="resolve" in source?2:source.wav.channels;
  // Tempo preparation uses one-second chunks. Include sample rounding
  // independently for every chunk, and one source trim plus read scratch.
  const chunks=speed===1?1:Math.max(1,Math.ceil(seconds-1e-9));
  let frames=Math.ceil(seconds*rate)+3*chunks;
  {
   // Use exactly the sample-aligned cache identity for already measured
   // normal-speed PCM. Fractional clip offsets remain independent mixer
   // parameters, but need not reserve a second identical sample buffer.
   // Deferred formats and tempo geometry remain conservatively estimated.
   const deferred="resolve" in source;
   const identity=deferred?source.resolve:source.blob;
   let key:string;
   if(!deferred&&speed===1){
    const wav=source.wav;
    const trim=reverseAudioTrimWindow(p,{length:wav.frames,sampleRate:wav.rate});
    frames=trim.end-trim.first;
    key=JSON.stringify([wav.offset,wav.block,wav.bits,wav.floating,wav.rate,wav.channels,trim.first,trim.end,!!p.reverse]);
   }else{
    key=JSON.stringify([p.in,p.out,!!p.reverse,speed,deferred?source.duration:source.wav,
      speed===1?null:[source.part.start,source.part.in,source.part.out]]);
   }
   const keys=seen.get(identity)??new Set<string>();
   if(keys.has(key))continue;
   keys.add(key);seen.set(identity,keys);
  }
  output+=frames*channels*4;
  const transient=speed===1?0:(Math.ceil(Math.min(1,seconds)*speed*rate)+2)*channels*4;
  scratch=Math.max(scratch,transient+262144);
 }
 return output+scratch;
}
function estimatedWindowedPcmReserve(sources:readonly WindowedWavSource[]):number{
 const starts=sources.flatMap(({part})=>[part.start,part.start+audioTimelineDuration(part)-4]);
 return starts.reduce((peak,start)=>Math.max(peak,windowedPcmIntervalBytes(sources,start,start+4)),0);
}
export async function prepareWindowedWavSources(parts:readonly SequentialAudioPart[],load:SequentialAudioLoader,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>,native?:NativeAudioLease,sampleRate=48000):Promise<{windowed:WindowedWavSource[];remaining:SequentialAudioPart[]}>{
 const windowed:WindowedWavSource[]=[],remaining:SequentialAudioPart[]=[];
 const cache=new Map<string,WindowedAudioEntry|null>();
 const pendingSources=new Map<string,SequentialAudioSource>();
 // Three private native decoder slots are a concurrent resource limit,
 // not a limit on the number of sequential source files in a project.
 // Resolve only the source intersecting a render block. Reuse hot PCM;
 // release the least recently used private file before opening a fourth.
 const resident=new Map<string,{blob:NativePcmSource;wav:PcmWav}>();
 const silentSources=new Set<string>();
 const openNative=async(id:string,source:SequentialAudioSource,lease:NativeAudioLease):Promise<ReadyWindowedAudio|null>=>{
  if(silentSources.has(id))return null;
  const existing=resident.get(id);
  if(existing){resident.delete(id);resident.set(id,existing);return existing;}
  if(resident.size>=3){
   const oldest=resident.entries().next().value;
   if(!oldest||!oldest[1].blob.release)throw Error("Не удалось освободить временный звук.");
   await guarded(oldest[1].blob.release(),8000,"Android не освободил временный звук.");
   resident.delete(oldest[0]);
  }
  const pcm=await guarded(lease.open(source.blob,source.duration),180000,"Android не подготовил временный PCM.");
  if(!pcm){
   // Only native-inspected video may have no audio. A failed audio-only
   // decode must never silently disappear from a windowed soundtrack.
   if(!/^video\/(mp4|webm)(;|$)/i.test(source.blob.type))throw Error("Звук не подтверждён.");
   silentSources.add(id);return null;
  }
  const entry={blob:pcm,wav:{offset:0,frames:pcm.frames,channels:pcm.channels,rate:pcm.rate,block:pcm.channels*2}};
  resident.set(id,entry);return entry;
 };
 for(const part of parts){
  const speed=part.speed??1;
  if(!Number.isFinite(speed)||speed<.25||speed>4){remaining.push(part);continue;}
  // Even a short trim can belong to a very long WAV. Classify each
  // source once and use its actual sample ranges instead of retaining
  // multiple compact whole-trim buffers for an entire montage.
  if(!cache.has(part.mediaId)){
   const source=await guarded(load(part.mediaId),13500,"Звуковой клип не загрузился");
   const mime=source.blob.type.split(";")[0]?.toLowerCase();
   const wav=mime&&["audio/wav","audio/wave","audio/x-wav","audio/vnd.wave"].includes(mime)?parsePcmWavHeader(await guarded(readAudioBytes(source.blob.slice(0,65536)),8000,"Заголовок WAV не прочитан"),source.blob.size):null;
   if(wav&&Number.isFinite(source.duration)&&Math.abs(wav.frames/wav.rate-source.duration)<=.25)cache.set(part.mediaId,{blob:source.blob,wav});
   else if(native&&shouldDecodeNativeWindowedAudio(source,sampleRate)){
    const lease=native,id=part.mediaId;
    cache.set(id,{duration:source.duration,resolve:()=>openNative(id,source,lease)});
   }else{
    cache.set(part.mediaId,null);
    if(native)pendingSources.set(part.mediaId,source);
   }
  }
  const entry=cache.get(part.mediaId);
  if(!entry){remaining.push(part);continue;}
  const duration="resolve" in entry?entry.duration:entry.wav.frames/entry.wav.rate;
  if(!Number.isFinite(part.in)||!Number.isFinite(part.out)||part.in<0||part.out<=part.in||part.out>duration+.001)throw Error("Звуковой клип короче выбранной обрезки.");
  windowed.push({part,...entry});
 }
 // Individually small compressed sources may still exhaust the shared
 // PCM budget together. Include one full decode per original and possible
 // reverse copies / tempo output, then use the existing bounded native
 // windows for eligible originals instead of increasing the budget.
 if(native&&pendingSources.size){
  let estimate=0;
  for(const source of pendingSources.values())estimate+=source.duration*sampleRate*8;
  const copies=new Set<string>();
  for(const part of remaining){
   if(!pendingSources.has(part.mediaId))continue;
   const speed=part.speed??1,seconds=part.out-part.in;
   if(part.reverse){
    const key=JSON.stringify([part.mediaId,part.in,part.out,"reverse"]);
    if(!copies.has(key)){estimate+=seconds*sampleRate*8;copies.add(key);}
   }
   if(speed!==1){
    const key=JSON.stringify([part.mediaId,part.in,part.out,!!part.reverse,speed]);
    if(!copies.has(key)){estimate+=seconds/speed*sampleRate*8;copies.add(key);}
   }
  }
  if(estimate+estimatedWindowedPcmReserve(windowed)>MAX_SEQUENTIAL_PCM_BYTES){
   const lease=native;
   for(const [id,source] of pendingSources){
    if(!/^(audio\/(mpeg|mp3|mp4|aac|ogg|opus|webm|flac|x-flac|x-m4a)|video\/(mp4|webm))(;|$)/i.test(source.blob.type)||
      !Number.isFinite(source.duration)||source.duration<=0||source.duration>600||source.blob.size<=0||source.blob.size>32*1024*1024)continue;
    const affected=remaining.filter(part=>part.mediaId===id);
    if(affected.some(part=>![part.in,part.out,part.speed??1].every(Number.isFinite)||part.in<0||part.out<=part.in||part.out>source.duration+.001||(part.speed??1)<.25||(part.speed??1)>4))continue;
    const entry:DeferredWindowedAudio={duration:source.duration,resolve:()=>openNative(id,source,lease)};
    for(const part of affected)windowed.push({part,...entry});
    for(let i=remaining.length-1;i>=0;i--)if(remaining[i]!.mediaId===id)remaining.splice(i,1);
   }
   // Preserve the original mixer ordering for interleaved sources.
   windowed.sort((a,b)=>parts.indexOf(a.part)-parts.indexOf(b.part));
  }
 }
 return {windowed,remaining};
}
export async function readWindowedWavAudio(sources:readonly WindowedWavSource[],start:number,end:number,audio:AudioContext,available:number,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>):Promise<PreparedSequentialAudio[]>{
 const rows:PreparedSequentialAudio[]=[];
 // Only this output block owns the cache. Identical selected samples may
 // share PCM while retaining independent timeline positions and mixer nodes.
 const decoded=new Map<Blob|NativePcmSource,Map<string,AudioBuffer>>();
 // Resolve each original once per block before moving to another source.
 // Interleaved cuts otherwise churn the three native decoder slots.
 // Preserve original mixer order separately from preparation order.
 const groups=new Map<Blob|NativePcmSource|DeferredWindowedAudio["resolve"],number[]>();
 const byIndex=new Map<number,PreparedSequentialAudio[]>();
 sources.forEach((source,index)=>{
  if(!windowedWavPart(source.part,start,end))return;
  const identity="resolve" in source?source.resolve:source.blob;
  const group=groups.get(identity)??[];group.push(index);groups.set(identity,group);
 });
 for(const indices of groups.values()){
 const first=sources[indices[0]!]!;
 const entry="resolve" in first?await first.resolve():null;
 for(const sourceIndex of indices){
  const source=sources[sourceIndex]!;
  const part=windowedWavPart(source.part,start,end);if(!part)continue;
  const resolved="resolve" in source?entry:source;
  if(!resolved)continue;
  const currentRows:PreparedSequentialAudio[]=[];
  byIndex.set(sourceIndex,currentRows);
  {const entry=resolved;
  if(part.out>entry.wav.frames/entry.wav.rate+.001)throw Error("Звуковой клип короче выбранной обрезки.");
  const speed=part.speed??1;
  if(speed===1){
   const trim=reverseAudioTrimWindow(part,{length:entry.wav.frames,sampleRate:entry.wav.rate});
   const key=JSON.stringify([entry.wav.offset,entry.wav.block,entry.wav.bits,entry.wav.floating,entry.wav.rate,entry.wav.channels,trim.first,trim.end,!!part.reverse]);
   const cache=decoded.get(entry.blob)??new Map<string,AudioBuffer>();
   let buffer=cache.get(key);
   if(!buffer){
    buffer=(await readPcmWavTrim(entry.blob,entry.wav,part,audio,available-preparedAudioBytes(rows),guarded)).buffer;
    cache.set(key,buffer);decoded.set(entry.blob,cache);
   }
   const prepared={part:trim.part,buffer};rows.push(prepared);currentRows.push(prepared);continue;
  }
  // Keep transient source + stretched output + already prepared output in
  // the same budget. One-second tempo chunks also bound CPU work at 4x.
  const finish=part.start+(part.out-part.in)/speed;
  const count=Math.ceil((finish-part.start)-1e-9);
  const yieldWork=()=>guarded(new Promise<void>(resolve=>setTimeout(resolve,0)),3500,"Изменение темпа прервано.");
  for(let index=0;index<Math.max(1,count);index++){
   const a=part.start+index,b=Math.min(finish,a+1);
   const slice=windowedWavPart(source.part,a,b);if(!slice)continue;
   const trim=reverseAudioTrimWindow(slice,{length:entry.wav.frames,sampleRate:entry.wav.rate});
   const seconds=trim.part.out-trim.part.in,duration=seconds/speed;
   // Fractional trim, geometry, direction and tempo are part of identity;
   // different timeline starts alone do not require another stretched copy.
   const key=JSON.stringify(["tempo",entry.wav.offset,entry.wav.block,entry.wav.bits,entry.wav.floating,entry.wav.rate,entry.wav.channels,trim.first,trim.end,trim.part.in,trim.part.out,!!slice.reverse,speed]);
   const cache=decoded.get(entry.blob)??new Map<string,AudioBuffer>();
   let buffer=cache.get(key);
   if(!buffer){
    const remaining=available-preparedAudioBytes(rows);
    const row=await readPcmWavTrim(entry.blob,entry.wav,slice,audio,remaining,guarded);
    const range=sequentialAudioSlice(row.part,row.part.start,row.part.start+duration,row.buffer.duration);
    if(!range)throw Error("Звуковой интервал недоступен.");
    buffer=await stretchEditorAudio(audio,row.buffer,range.offset,seconds,speed,remaining-row.buffer.length*row.buffer.numberOfChannels*4,yieldWork);
    cache.set(key,buffer);decoded.set(entry.blob,cache);
   }
   // Direction and tempo are baked into PCM; schedule at normal speed.
   const prepared={part:{mediaId:slice.mediaId,start:slice.start,in:0,out:Math.min(duration,buffer.duration)},buffer};
   rows.push(prepared);currentRows.push(prepared);
  }
  }
 }
 }
 return sources.flatMap((_,index)=>byIndex.get(index)??[]);
}
/** Decode only bounded real source files, once per unique media ID. The
 * original file stays intact, and an unsupported decoder fails the export. */
export async function prepareSequentialAudio(parts:readonly SequentialAudioPart[],load:SequentialAudioLoader,audio:AudioContext,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>,native?:NativeAudioLease):Promise<PreparedSequentialAudio[]>{
 const buffers=new Map<string,AudioBuffer>(),reversed=new Map<string,AudioBuffer>();let used=0;
 const prepared:PreparedSequentialAudio[]=[];
 // Group by source while retaining output order. A reverse-only source
 // can be released as soon as all of its trimmed copies are prepared.
 const groups=new Map<string,{part:SequentialAudioPart;index:number}[]>();
 parts.forEach((part,index)=>{const group=groups.get(part.mediaId)??[];group.push({part,index});groups.set(part.mediaId,group);});
 for(const group of groups.values()){
 const priorUsed=used;
 const compactNative=async(source:SequentialAudioSource,allowSilentVideo=true):Promise<boolean>=>{
  const video=/^video\/(mp4|webm)(;|$)/i.test(source.blob.type);
  const compressed=/^audio\/(mpeg|mp3|mp4|aac|ogg|opus|webm|flac|x-flac|x-m4a)(;|$)/i.test(source.blob.type);
  if(!native||(!video&&!compressed)||source.blob.size<=0||source.blob.size>32*1024*1024||
     !Number.isFinite(source.duration)||source.duration<=0||source.duration>600)return false;
  const pcm=await guarded(native.open(source.blob,source.duration),180000,"Android не подготовил звук.");
  // Only a native-confirmed silent video may omit its audio. For an
  // audio-only source, let the caller retain its original decoder error
  // (or memory-limit failure) rather than hiding the failure or its cause.
  if(!pcm)return video&&allowSilentVideo;
  try{
   const wav={offset:0,frames:pcm.frames,channels:pcm.channels,rate:pcm.rate,block:pcm.channels*2};
   const cached=new Map<string,AudioBuffer>();
   for(const row of group){
    const trim=reverseAudioTrimWindow(row.part,{length:wav.frames,sampleRate:wav.rate});
    const key=JSON.stringify([trim.first,trim.end,!!row.part.reverse]);
    let compact=cached.get(key);
    if(!compact){
     compact=(await readPcmWavTrim(pcm,wav,row.part,audio,MAX_SEQUENTIAL_PCM_BYTES-used,guarded)).buffer;
     used+=compact.length*compact.numberOfChannels*4;cached.set(key,compact);
    }
    prepared[row.index]={part:trim.part,buffer:compact};
   }
  }finally{if(pcm.release)await guarded(pcm.release(),8000,"Android не освободил временный звук.");}
  return true;
 };
 let trimForward=false;
 for(const {part,index} of group){
  let buffer=buffers.get(part.mediaId);
  if(!buffer){
   const source=await guarded(load(part.mediaId),13500,"Звуковой клип не загрузился");
   const estimated=source.duration*audio.sampleRate*2*4;
   if(!/^(audio|video)\//i.test(source.blob.type))throw Error("Звуковой клип недоступен.");
   // A reverse-only or mixed source can fit as whole PCM but exceed
   // the peak budget when a second reversed sample range is allocated.
   // Route directly to compact native trims rather than decode twice.
   const reverseRanges=new Map<string,number>();
   for(const row of group)if(row.part.reverse){
    const p=row.part;
    const key=JSON.stringify([p.in,p.out]);
    reverseRanges.set(key,(Math.ceil((p.out-p.in)*audio.sampleRate)+2)*8);
   }
   const reverseReserve=[...reverseRanges.values()].reduce((n,v)=>n+v,0);
   const tempoRanges=new Map<string,number>();
   for(const row of group){
    const p=row.part,speed=p.speed??1;
    if(speed!==1&&Number.isFinite(speed)&&speed>=.25&&speed<=4)
     tempoRanges.set(JSON.stringify([p.in,p.out,!!p.reverse,speed]),(Math.ceil((p.out-p.in)/speed*audio.sampleRate)+2)*8);
   }
   const peakReserve=reverseReserve+[...tempoRanges.values()].reduce((n,v)=>n+v,0);
   if(native&&peakReserve>0&&Number.isFinite(estimated)&&used+estimated<=MAX_SEQUENTIAL_PCM_BYTES&&used+estimated+peakReserve>MAX_SEQUENTIAL_PCM_BYTES&&canDecodeWaveformInMemory(source.blob.size,source.duration)&&await compactNative(source))break;
   const isWav=/^audio\/(wav|wave|x-wav|vnd\.wave)(;|$)/i.test(source.blob.type);
   const wholeFits=canDecodeWaveformInMemory(source.blob.size,source.duration)&&Number.isFinite(estimated)&&used+estimated<=MAX_SEQUENTIAL_PCM_BYTES;
   // A valid PCM WAV can use the existing bounded trim reader when whole
   // decode plus reverse/tempo copies would exceed the same memory ceiling.
   const peakWav=isWav&&wholeFits&&peakReserve>0&&used+estimated+peakReserve>MAX_SEQUENTIAL_PCM_BYTES
     ?parsePcmWavHeader(await guarded(readAudioBytes(source.blob.slice(0,65536)),8000,"Заголовок WAV не прочитан"),source.blob.size):null;
   const usePeakWav=peakWav!==null&&Math.abs(peakWav.frames/peakWav.rate-source.duration)<=.25;
   if(!wholeFits||usePeakWav){
    const wav=usePeakWav?peakWav:isWav
     ?parsePcmWavHeader(await guarded(readAudioBytes(source.blob.slice(0,65536)),8000,"Заголовок WAV не прочитан"),source.blob.size):null;
    if(!wav||!Number.isFinite(source.duration)||Math.abs(wav.frames/wav.rate-source.duration)>.25){
     if(await compactNative(source))break;
     throw Error("Звуковой клип превышает безопасный объём памяти.");
    }
    const cached=new Map<string,AudioBuffer>();
    for(const row of group){
     const trim=reverseAudioTrimWindow(row.part,{length:wav.frames,sampleRate:wav.rate});
     const key=JSON.stringify([trim.first,trim.end,!!row.part.reverse]);
     let compact=cached.get(key);
     if(!compact){
      compact=(await readPcmWavTrim(source.blob,wav,row.part,audio,MAX_SEQUENTIAL_PCM_BYTES-used,guarded)).buffer;
      used+=compact.length*compact.numberOfChannels*4;
      cached.set(key,compact);
     }
     prepared[row.index]={part:trim.part,buffer:compact};
    }
    // Every part of this source was prepared without a whole-file decode.
    break;
   }
   const bytes=await guarded(new Promise<ArrayBuffer>((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Звук не прочитан"));
    reader.onerror=()=>reject(Error("Звук не прочитан"));reader.onabort=()=>reject(Error("Чтение звука отменено"));reader.readAsArrayBuffer(source.blob);
   }),8000,"Чтение звука не завершено");
   try{buffer=await guarded(audio.decodeAudioData(bytes),12000,"Не удалось декодировать звук");}
   catch(error){
    // Web Audio does not distinguish a silent video from an unsupported
    // soundtrack. Only explicit native track inspection can make it silent.
    if(!await compactNative(source))throw error;
    break;
   }
   const size=buffer.length*buffer.numberOfChannels*4;
   if(![1,2].includes(buffer.numberOfChannels)||!Number.isSafeInteger(buffer.length)||buffer.length<=0||
      !Number.isFinite(size)||size<=0||!Number.isFinite(buffer.duration)||buffer.duration<=0||
      buffer.duration>source.duration+.25)
    throw Error("Декодированный звук превышает безопасный объём.");
   // A browser may decode at a larger actual rate/channel count than
   // planned. Do not retain this buffer or fail a legal compact trim
   // solely because the whole-file PCM does not fit the remaining budget.
   if(used+size>MAX_SEQUENTIAL_PCM_BYTES){
    buffer=undefined;
    if(await compactNative(source,false))break;
    throw Error("Декодированный звук превышает безопасный объём.");
   }
   // WebView can return a readable but prematurely shortened decoded
   // buffer. Recover the requested trim through the exact native source
   // rather than silently dropping its tail. A known audible source
   // cannot become a "silent video" during this fallback.
   if(group.some(row=>row.part.out>buffer!.duration+.001)){
    buffer=undefined;
    if(await compactNative(source,false))break;
    throw Error("Звуковой клип короче выбранной обрезки.");
   }
   used+=size;buffers.set(part.mediaId,buffer);
   // For mixed/forward-only sources, compact all parts only when every
   // unique sample range fits at peak and copies save at least half the PCM.
   const ranges=new Map<string,number>();
   for(const row of group){
    const trim=reverseAudioTrimWindow(row.part,buffer);
    ranges.set(JSON.stringify([trim.first,trim.end,!!row.part.reverse]),(trim.end-trim.first)*buffer.numberOfChannels*4);
   }
   const copies=[...ranges.values()].reduce((a,b)=>a+b,0);
   // Some forward tempo edits retain more than half of their original
   // source but still save enough PCM to fit the stretched result.
   // Use actual decoded rate/channels and keep the same peak ceiling.
   const tempoCopies=new Map<string,number>();
   for(const row of group){
    const p=row.part,speed=p.speed??1;
    if(speed!==1)tempoCopies.set(JSON.stringify([p.in,p.out,!!p.reverse,speed]),
     stretchedAudioLength(p.out-p.in,buffer.sampleRate,speed)*buffer.numberOfChannels*4);
   }
   const tempoBytes=[...tempoCopies.values()].reduce((n,v)=>n+v,0);
   trimForward=shouldCompactSequentialSource(used,size,copies,tempoBytes);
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
 // Finish this source's tempo processing before decoding another
 // source. Drop temporary references to the original and compact copies;
 // retain only prepared rows, with previous sources charged to the budget.
 buffers.clear();reversed.clear();
 const indices=group.map(row=>row.index).filter(index=>!!prepared[index]);
 const rows=indices.map(index=>prepared[index]!);
 for(const index of indices)delete prepared[index];
 const processed=await preservePreparedAudioPitch(rows,audio,guarded,priorUsed);
 for(let i=0;i<indices.length;i++)prepared[indices[i]!]=processed[i]!;
 used=priorUsed+preparedAudioBytes(processed);
 }
 return prepared.filter(Boolean);
}
/** Stretch the already trimmed/direction-correct PCM before scheduling.
 * Count unique buffers and release their references when the last user
 * is replaced; never silently fall back to pitch-changing playback. */
export async function preservePreparedAudioPitch(prepared:PreparedSequentialAudio[],audio:AudioContext,
 guarded:<T>(task:Promise<T>,ms:number,message:string)=>Promise<T>,reservedBytes=0):Promise<PreparedSequentialAudio[]>{
 const refs=new Map<AudioBuffer,number>();let used=reservedBytes;
 for(const row of prepared){
  const previous=refs.get(row.buffer)??0;
  if(!previous)used+=row.buffer.length*row.buffer.numberOfChannels*4;
  refs.set(row.buffer,previous+1);
 }
 // Reuse identical processed intervals without retaining released source PCM.
 const stretched=new WeakMap<AudioBuffer,Map<string,AudioBuffer>>();
 const yieldWork=()=>guarded(new Promise<void>(resolve=>setTimeout(resolve,0)),3500,"Изменение темпа прервано.");
 // Process all tempo users of a shared source together. Prefer jobs
 // that can release more PCM than they allocate before expanding jobs.
 // The original array indices remain the scheduling order.
 const jobs=new Map<AudioBuffer,{indices:number[];outputs:Map<string,number>}>();
 for(let i=0;i<prepared.length;i++){
  const row=prepared[i]!,speed=row.part.speed??1;
  if(speed===1)continue;
  const seconds=row.part.out-row.part.in,duration=seconds/speed;
  const slice=sequentialAudioSlice(row.part,row.part.start,row.part.start+duration,row.buffer.duration);
  if(!slice)throw Error("Звуковой интервал недоступен.");
  const job=jobs.get(row.buffer)??{indices:[],outputs:new Map<string,number>()};
  job.indices.push(i);
  job.outputs.set(JSON.stringify([slice.offset,seconds,speed]),stretchedAudioLength(seconds,row.buffer.sampleRate,speed)*row.buffer.numberOfChannels*4);
  jobs.set(row.buffer,job);
 }
 const net=(buffer:AudioBuffer,job:{indices:number[];outputs:Map<string,number>})=>
   [...job.outputs.values()].reduce((n,v)=>n+v,0)-(job.indices.length===refs.get(buffer)?buffer.length*buffer.numberOfChannels*4:0);
 const order=[...jobs.entries()].sort(([a,x],[b,y])=>net(a,x)-net(b,y)).flatMap(([,job])=>job.indices);
 jobs.clear();
 for(const i of order){
  const row=prepared[i]!,speed=row.part.speed??1;
  const seconds=row.part.out-row.part.in,duration=seconds/speed;
  const count=stretchedAudioLength(seconds,row.buffer.sampleRate,speed);
  const bytes=count*row.buffer.numberOfChannels*4;
  const slice=sequentialAudioSlice(row.part,row.part.start,row.part.start+duration,row.buffer.duration);
  if(!slice)throw Error("Звуковой интервал недоступен.");
  const key=JSON.stringify([slice.offset,seconds,speed]);
  const cache=stretched.get(row.buffer)??new Map<string,AudioBuffer>();
  let buffer=cache.get(key);
  if(!buffer){
   if(used+bytes>MAX_SEQUENTIAL_PCM_BYTES)throw Error("Изменение темпа превышает безопасный объём памяти.");
   buffer=await stretchEditorAudio(audio,row.buffer,slice.offset,seconds,speed,MAX_SEQUENTIAL_PCM_BYTES-used,yieldWork);
   cache.set(key,buffer);stretched.set(row.buffer,cache);used+=bytes;
  }
  // The original direction and speed are now baked into the output.
  // Keep the exact timeline length, excluding sample rounding padding.
  prepared[i]={part:{mediaId:row.part.mediaId,start:row.part.start,in:0,out:Math.min(duration,buffer.duration)},buffer};
  refs.set(buffer,(refs.get(buffer)??0)+1);
  const remaining=(refs.get(row.buffer)??1)-1;
  if(remaining)refs.set(row.buffer,remaining);
  else{refs.delete(row.buffer);used-=row.buffer.length*row.buffer.numberOfChannels*4;}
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
