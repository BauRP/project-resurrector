import {availableNativeAudioLease} from "./editor-native-audio";
import type {EditorExportConfig} from "./editor-render-bridge";
import {planSimpleVideoRender,webmOutputSize,webmEncodingOptions,type SimpleVideoSegment,type SimpleOverlay} from "./editor-webm-render";
import {paintSequentialFrame,planSequentialVideoRender,type SequentialPart,type SequentialTransition,type SequentialTransitionWindow} from "./editor-sequential-render";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {isEditorDecodedFrameReady} from "./editor-export-decoded-frame";
import {canExportSegmentThrough} from "./editor-export-source-duration";
import {editorOutputContainer,verifyEditorOutputContainer} from "./editor-output-container";
import {planSequentialAudio,prepareSequentialAudio,prepareWindowedWavSources,readWindowedWavAudio,preparedAudioBytes,windowedPcmIntervalBytes,MAX_SEQUENTIAL_PCM_BYTES,scheduleSequentialAudio,stopSequentialAudio,windowedWavPart,recoverSequentialAudioSource,createSequentialAudioSourceCache,type SequentialAudioPart,type SequentialAudioLoader} from "./editor-sequential-audio";
import {releaseExportColor,assertExportColorBudget,validateExportColor} from "./editor-render-color";
import {makeExportProgressReporter} from "./editor-export-pacing";

export const REVERSE_FRAME_BUDGET=48*1024*1024;
export const REVERSE_FILE_BUDGET=32*1024*1024;
export interface ReverseFrameWindow {first:number;end:number;startTime:number;endTime:number}
/** One bounded frame cache plus one replacement frame during two-layer
 * compositing. A window never exceeds three seconds; the project may. */
export function reverseFrameWindows(width:number,height:number,fps:number,duration:number,reserveReplacement=true):ReverseFrameWindow[]{
 if(![width,height,fps,duration].every(Number.isFinite)||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||![24,25,30,48,50,60].includes(fps)||duration<=0||duration>120)
  throw Error("Некорректный объём обратного монтажа.");
 const count=Math.ceil(duration*fps);
 const capacity=Math.min(Math.floor(REVERSE_FRAME_BUDGET/(width*height*4))-(reserveReplacement?1:0),reserveReplacement?Math.floor(3*fps):1);
 if(capacity<1)throw Error("Кадр превышает безопасный объём памяти.");
 const windows:ReverseFrameWindow[]=[];
 for(let first=0;first<count;first+=capacity){
  const end=Math.min(count,first+capacity);
  windows.push({first,end,startTime:first/fps,endTime:Math.min(duration,end/fps)});
 }
 return windows;
}
function validateReverseWorkload(config:EditorExportConfig,output:{width:number;height:number},fps:number,duration:number):ReverseFrameWindow[]{
 const limit=config.resolution==="4K"?10:config.resolution==="2K"?20:config.resolution==="1080p"?30:config.resolution==="720p"?60:120;
 const maxDuration=fps>30?limit/2:limit;
 if(!["360p","720p","1080p","2K","4K"].includes(config.resolution)||![24,25,30,48,50,60].includes(fps)||duration>maxDuration||
    (fps>30&&!["360p","720p","1080p","2K"].includes(config.resolution)))
  throw Error("Оконный монтаж: 360p/720p/1080p до 120/60/30 с при 24–30 FPS или до 60/30/15 с при 48–60 FPS; 2K до 20 с при 24–30 FPS или до 10 с при 48–60 FPS; 4K до 10 с при 24–30 FPS.");
 // Reserve headroom for container overhead and variable-rate output before decoding.
 if((config.bitrate+(config.audioBitrate??320)/1000)*1e6*duration/8>REVERSE_FILE_BUDGET*.9)
  throw Error("Обратный монтаж превышает безопасный объём файла. Уменьшите битрейт или длительность.");
 // 4K composites one frame directly on the output canvas, avoiding the replacement-frame reserve.
 return reverseFrameWindows(output.width,output.height,fps,duration,config.resolution!=="4K");
}
function windowSourcePixelLimit(config:EditorExportConfig):number{
 return config.resolution==="4K"?3840*2160:config.resolution==="2K"?2560*1440:1920*1080;
}
export function planReverseVideo(items:readonly (SimpleVideoSegment&{track?:number})[],overlays:readonly SimpleOverlay[],transitions:number,muted:boolean,hidden:boolean,config:EditorExportConfig,mutedAudio:Readonly<Record<string,boolean>>={}){
 const videos=items.filter(i=>i.kind==="video");
 const item=videos[0];
 if(videos.length!==1||!item?.reverse||transitions!==0||items.length>32)
  throw Error("Обратный видеорендер пока доступен для одного видеоклипа без переходов, с отдельными звуковыми дорожками.");
 const separate=items.filter(i=>i.kind==="audio").map(i=>{
  if(!Number.isSafeInteger(i.track)||i.track!<1)throw Error("Неверный номер звуковой дорожки.");
  return {...i,track:i.track!};
 });
 const validated=planSimpleVideoRender([{...item,reverse:false}],overlays,0,false,false);
 const output=webmOutputSize(config,true),encoding=webmEncodingOptions(config,true);
 const count=Math.ceil(validated.duration*encoding.fps);
 const windows=validateReverseWorkload(config,output,encoding.fps,validated.duration);
 assertExportColorBudget([hidden?undefined:item.color],output.width,output.height,encoding.fps,true);
 const muteSource=muted||separate.some(a=>a.mediaId===item.mediaId);
 const part:SequentialPart={segment:{...item},timelineStart:0,timelineEnd:validated.duration,muteSource,hideSource:hidden};
 const audioParts=planSequentialAudio(separate,mutedAudio,validated.duration);
 if(!muteSource)audioParts.unshift({mediaId:item.mediaId,start:0,in:item.in,out:item.out,speed:item.speed,reverse:true});
 return {part,parts:[part],transitions:[] as SequentialTransitionWindow[],overlays:validated.overlays,duration:validated.duration,output,encoding,count,audioParts,windows,sourcePixelLimit:windowSourcePixelLimit(config)};
}
export type ReverseVideoPlan=ReturnType<typeof planReverseVideo>;
/** Detect uncovered time, including a leading gap, without treating overlap
 * on another track as empty space. Normal contiguous exports stay unchanged. */
export function hasVideoTimelineGap(items:readonly Pick<SimpleVideoSegment,"kind"|"start"|"in"|"out"|"speed">[]):boolean{
 const videos=items.filter(i=>i.kind==="video").sort((a,b)=>a.start-b.start);
 if(videos.some(i=>![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.start<0||i.in<0||i.out<=i.in||i.speed<=0))return false;
 let end=0;
 for(const clip of videos){
  if(clip.start>end+.001)return true;
  end=Math.max(end,clip.start+(clip.out-clip.in)/clip.speed);
 }
 return false;
}
/** The continuous path needs a minimum .25s clip/interval. A frame-window
 * plan can sample short valid clips and intersections without starting a
 * new real-time decoder for each tiny cut. The existing .2s single-clip
 * validation and all frame/output budgets still apply. */
export function hasShortVideoInterval(items:readonly Pick<SimpleVideoSegment,"kind"|"start"|"in"|"out"|"speed">[]):boolean{
 const video=items.filter(i=>i.kind==="video");
 if(!video.length||video.some(i=>![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.start<0||i.in<0||i.out<=i.in||i.speed<=0))return false;
 const ranges=video.map(i=>({start:i.start,end:i.start+(i.out-i.in)/i.speed}));
 if(video.some(i=>{const duration=(i.out-i.in)/i.speed;return duration>=.2&&duration<.25;}))return true;
 if(!ranges.some((a,i)=>ranges.slice(i+1).some(b=>a.start<b.end-1e-6&&b.start<a.end-1e-6)))return false;
 const times=ranges.flatMap(r=>[r.start,r.end]).sort((a,b)=>a-b);
 const boundaries=times.filter((t,i)=>i===0||t-times[i-1]!>1e-6);
 return boundaries.some((end,i)=>i>0&&end-boundaries[i-1]!<.25&&ranges.some(r=>r.start<=boundaries[i-1]!+1e-6&&r.end>=end-1e-6));
}
/** A separately audible clip beyond the last video frame needs a black
 * tail; muted audio must not extend the rendered timeline. */
export function hasAudibleVideoTail(items:readonly (Pick<SimpleVideoSegment,"kind"|"start"|"in"|"out"|"speed">&{track:number})[],muted:Readonly<Record<string,boolean>>):boolean{
 const valid=(i:typeof items[number])=>[i.start,i.in,i.out,i.speed].every(Number.isFinite)&&i.start>=0&&i.in>=0&&i.out>i.in&&i.speed>=.25&&i.speed<=4;
 const videos=items.filter(i=>i.kind==="video");
 if(!videos.length||videos.some(i=>!valid(i)))return false;
 const end=Math.max(...videos.map(i=>i.start+(i.out-i.in)/i.speed));
 return items.some(i=>i.kind==="audio"&&!muted[`a${i.track}`]&&valid(i)&&i.start+(i.out-i.in)/i.speed>end+.001);
}
/** Title cards after the last video frame must not be silently truncated. */
export function hasVideoTitleTail(items:readonly Pick<SimpleVideoSegment,"kind"|"start"|"in"|"out"|"speed">[],overlays:readonly Pick<SimpleOverlay,"start"|"end">[]):boolean{
 const videos=items.filter(i=>i.kind==="video");
 if(!videos.length||videos.some(i=>![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.start<0||i.in<0||i.out<=i.in||i.speed<.25||i.speed>4))return false;
 const end=Math.max(...videos.map(i=>i.start+(i.out-i.in)/i.speed));
 return overlays.some(o=>Number.isFinite(o.start)&&Number.isFinite(o.end)&&o.start>=0&&o.end>o.start&&o.end>end+1e-6);
}
/** Ordinary Full HD at high rates also needs the bounded path; never
 * relax the continuous renderer's independent workload limit. */
/** High-resolution manual color goes through offline tiled readback,
 * not the continuous renderer's smaller CPU budget. */
export function requiresWindowedColor(items:readonly Pick<SimpleVideoSegment,"kind"|"color">[],config:EditorExportConfig):boolean{
 return (["1080p","2K","4K"].includes(config.resolution)||Number(config.fps)>30)&&items.some(i=>i.kind==="video"&&validateExportColor(i.color));
}
/** 4K overlapping tracks cannot use two simultaneous full-size decoders.
 * Route to the single-decoder, single-frame composition path. */
export function requiresWindowedComposite(items:readonly Pick<SimpleVideoSegment,"kind"|"start"|"in"|"out"|"speed">[],config:EditorExportConfig,large2kSource=false):boolean{
 if(config.resolution!=="4K"&&!(config.resolution==="2K"&&large2kSource))return false;
 const videos=items.filter(i=>i.kind==="video");
 if(videos.some(i=>![i.start,i.in,i.out,i.speed].every(Number.isFinite)||i.speed<=0||i.out<=i.in))return false;
 return videos.some((a,i)=>videos.slice(i+1).some(b=>a.start<b.start+(b.out-b.in)/b.speed-1e-6&&b.start<a.start+(a.out-a.in)/a.speed-1e-6));
}
/** For 2K output, inspect actual originals of overlapping video tracks,
 * one at a time. Full HD originals retain the longer continuous contract. */
export async function needsWindowed2kSources(items:readonly (Pick<SimpleVideoSegment,"kind"|"mediaId"|"start"|"in"|"out"|"speed">&{track:number})[],config:EditorExportConfig,
 inspect:(id:string)=>Promise<{width:number;height:number}>,signal:AbortSignal):Promise<boolean>{
 if(config.resolution!=="2K"||!requiresWindowedComposite(items,config,true))return false;
 const video=items.filter(i=>i.kind==="video");
 const ids=new Set<string>();
 for(const [i,a] of video.entries())for(const b of video.slice(i+1)){
  if(a.track!==b.track&&a.start<b.start+(b.out-b.in)/b.speed-1e-6&&b.start<a.start+(a.out-a.in)/a.speed-1e-6){
   ids.add(a.mediaId);ids.add(b.mediaId);
  }
 }
 for(const id of ids){
  if(signal.aborted)throw Error("Экспорт отменён.");
  const {width,height}=await inspect(id);
  if(signal.aborted)throw Error("Экспорт отменён.");
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0)throw Error("Размер исходного видео не подтверждён.");
  if(width*height>1920*1080)return true;
 }
 return false;
}
export function requiresWindowedHighRate(config:EditorExportConfig):boolean{
 return ["1080p","2K"].includes(config.resolution)&&["48","50","60"].includes(config.fps);
}
/** An audible changed-speed video requires the PCM tempo path when the
 * continuous decoder cannot explicitly preserve pitch. Detached audio is
 * handled by its existing independent audio path; hidden is not muted. */
export function requiresWindowedPitch(items:readonly (Pick<SimpleVideoSegment,"kind"|"mediaId"|"speed">&{track:number})[],
 muted:Readonly<Record<string,boolean>>,supportsPitch:()=>boolean):boolean{
 const detached=new Set(items.filter(i=>i.kind==="audio").map(i=>i.mediaId));
 const affected=items.some(i=>i.kind==="video"&&Number.isFinite(i.speed)&&i.speed>=.25&&i.speed<=4&&i.speed!==1&&
   !muted[`v${i.track}`]&&!detached.has(i.mediaId));
 return affected&&!supportsPitch();
}
/** A bounded timeline with gaps, short intersections, audio/title tails or mixed directions shares the same existing
 * decoded-frame budget, transition model, and original audio ownership. */
export function planReverseTimeline(items:readonly (SimpleVideoSegment&{track:number;id?:string})[],overlays:readonly SimpleOverlay[],transitions:readonly SequentialTransition[],muted:Record<string,boolean>,hidden:Record<string,boolean>,config:EditorExportConfig,large2kSource=false,pitchFallback=false):ReverseVideoPlan{
 const ordered=items.filter(i=>i.kind==="video").sort((a,b)=>a.start-b.start||a.track-b.track);
 if(!ordered.length||(!ordered.some(i=>i.reverse)&&!hasVideoTimelineGap(ordered)&&!hasShortVideoInterval(ordered)&&!hasAudibleVideoTail(items,muted)&&!hasVideoTitleTail(items,overlays)&&!requiresWindowedHighRate(config)&&!requiresWindowedColor(items,config)&&!requiresWindowedComposite(items,config,large2kSource)&&!(pitchFallback&&requiresWindowedPitch(items,muted,()=>false))))throw Error("Для оконного монтажа нужен обратный клип, пустой промежуток, короткое наложение, звуковой хвост или финальные титры.");
 const base=planSequentialVideoRender(items.map(i=>i.kind==="video"?{...i,reverse:false}:i),overlays,transitions,muted,hidden,true);
 const output=webmOutputSize(config,true),encoding=webmEncodingOptions(config,true);
 const count=Math.ceil(base.duration*encoding.fps);
 const windows=validateReverseWorkload(config,output,encoding.fps,base.duration);
 const restore=(p:SequentialPart):SequentialPart=>{
  const track=(p.segment as SimpleVideoSegment&{track:number}).track;
  const original=ordered.find(o=>o.track===track&&o.mediaId===p.segment.mediaId&&p.timelineStart>=o.start-1e-6&&p.timelineEnd<=o.start+(o.out-o.in)/o.speed+1e-6);
  if(!original)throw Error("Не удалось сопоставить исходный видеослой.");
  const segment={...p.segment,reverse:original.reverse};
  if(original.reverse){
   segment.in=original.out-(p.timelineEnd-original.start)*original.speed;
   segment.out=original.out-(p.timelineStart-original.start)*original.speed;
   segment.in=Math.max(original.in,segment.in);segment.out=Math.min(original.out,segment.out);
  }
  return {...p,segment,...(p.layer?{layer:restore(p.layer)}:{})};
 };
 const parts=base.parts.map(restore);

 const audioParts=[...(base.audioParts??[])];
 const detached=new Set(items.filter(i=>i.kind==="audio").map(i=>i.mediaId));
 for(const p of parts)assertExportColorBudget([p.hideSource?undefined:p.segment.color,p.layer?.hideSource?undefined:p.layer?.segment.color],output.width,output.height,encoding.fps,true);
 for(const o of ordered)if(!muted[`v${o.track}`]&&!detached.has(o.mediaId))
  audioParts.push({mediaId:o.mediaId,start:o.start,in:o.in,out:o.out,speed:o.speed,...(o.reverse?{reverse:true}:{})});
 return {part:parts[0]!,parts,transitions:base.transitions??[],overlays:base.overlays,duration:base.duration,output,encoding,count,audioParts,windows,sourcePixelLimit:windowSourcePixelLimit(config)};
}
/** Sample the middle of each output interval, never the exclusive source end. */
function reverseLayerSample(part:SequentialPart,time:number):number{
 const s=part.segment,elapsed=Math.max(0,time-part.timelineStart)*s.speed;
 return Math.max(s.in,Math.min(s.out,s.reverse?s.out-elapsed:s.in+elapsed));
}
export function reverseTimelineSample(plan:ReverseVideoPlan,index:number):{part:SequentialPart;time:number;sourceTime:number;layerSourceTime?:number;gap?:true}{
 if(!Number.isInteger(index)||index<0||index>=plan.count)throw Error("Некорректный номер кадра.");
 const from=index/plan.encoding.fps,to=Math.min(plan.duration,(index+1)/plan.encoding.fps),time=(from+to)/2;
 const part=plan.parts.find(p=>time>=p.timelineStart&&time<p.timelineEnd);
 if(!part)return {part:plan.part,time,sourceTime:0,gap:true};
 return {part,time,sourceTime:reverseLayerSample(part,time),...(part.layer?{layerSourceTime:reverseLayerSample(part.layer,time)}:{})};
}
export function reverseVideoSampleTime(plan:ReverseVideoPlan,index:number):number{
 const sample=reverseTimelineSample(plan,index);
 if(sample.gap)throw Error("В этом интервале нет видеоклипа.");
 return sample.sourceTime;
}
/** One decoder lease per export. Reuse the loaded source across adjacent
 * windows, release it before opening another, and never cache a failed open.
 * Calls are sequential, as required by the window renderer. */
export function createWindowSourceLease<T>(open:(id:string)=>Promise<T>,release:()=>void){
 let loaded:{id:string;value:T}|undefined;
 const close=()=>{if(loaded){loaded=undefined;release();}};
 return {close,async select(id:string):Promise<T>{
  if(loaded?.id===id)return loaded.value;
  close();
  try{const value=await open(id);loaded={id,value};return value;}
  catch(error){release();throw error;}
 }};
}
/** In the one-frame path the lower image stays on the output canvas.
 * No second full-size ImageData may coexist with it. */
export function windowFrameStorage(direct:boolean,upper:boolean,hasLayer:boolean):{restoreLower:boolean;capture:boolean}{
 return {restoreLower:upper&&!direct,capture:!direct||upper||!hasLayer};
}
/** Longer jobs keep per-step timeouts; the overall watchdog stays finite. */
export function windowExportDeadline(duration:number):number{
 return Math.min(600000,Math.max(180000,Math.ceil(duration*5000)));
}
/** Group adjacent small video windows into one PCM preparation interval.
 * Keep the original frame boundaries and schedule only each exact slice.
 * Worst-case native PCM is stereo 192kHz; four-times tempo input plus
 * one read chunk are transient. If the reserve does not fit, use the
 * unchanged single-video-window path rather than enlarging memory. */
export function windowAudioBatchEnd(windows:readonly ReverseFrameWindow[],index:number,available:number,sources:number|readonly SequentialAudioPart[],intervalBytes?:(start:number,end:number)=>number):number{
 const first=windows[index];if(!first)throw Error("Нет монтажного блока.");
 if(!Number.isFinite(available)||available<0||
    (typeof sources==="number"?(!Number.isSafeInteger(sources)||sources<=0):sources.length===0))return index+1;
 const reserve=(finish:number)=>{
  if(intervalBytes)return intervalBytes(first.startTime,finish);
  const duration=finish-first.startTime;
  if(typeof sources==="number")return (Math.ceil(duration*192000)+2)*(sources+4)*8+262144;
  let output=0,scratch=0;
  for(const source of sources){
   const part=windowedWavPart(source,first.startTime,finish);
   if(!part)continue;
   const speed=part.speed??1,seconds=(part.out-part.in)/speed;
   output+=(Math.ceil(seconds*192000)+2)*8;
   // Only one trim is being converted at a time. All already prepared
   // output buffers remain in the budget, including sequential tracks.
   scratch=Math.max(scratch,(speed===1?0:(Math.ceil((part.out-part.in)*192000)+2)*8)+262144);
  }
  return output+scratch;
 };
 let end=index+1;
 for(;end<windows.length;end++){
  const next=windows[end]!,prev=windows[end-1]!;
  const duration=next.endTime-first.startTime;
  if(Math.abs(next.startTime-prev.endTime)>1e-7||duration>1+1e-7||reserve(next.endTime)>available)break;
 }
 return end;
}
/** Resolve missing metadata from the same local video decoder, not a
 * guessed timeline duration. A previously decoded actual duration wins. */
export async function resolveWindowAudioDuration(stored:number,decoded:number|undefined,video:boolean,inspect:()=>Promise<number>):Promise<number>{
 if(decoded!==undefined&&Number.isFinite(decoded)&&decoded>0)return decoded;
 if(Number.isFinite(stored)&&stored>0)return stored;
 if(video){
  const actual=await inspect();
  if(Number.isFinite(actual)&&actual>0)return actual;
 }
 throw Error("Длительность звукового источника не подтверждена.");
}
export async function renderReverseVideo(plan:ReverseVideoPlan,source:Blob,storedDuration:number|undefined,signal:AbortSignal,report:(n:number)=>void,audioLoader?:SequentialAudioLoader):Promise<{blob:Blob;filename:string}>{
 if(signal.aborted||document.hidden)throw Error("Экспорт отменён.");
 const {output,encoding,part}=plan,container=editorOutputContainer(encoding.mime);
 const decodedDurations=new Map<string,number>();
 if(typeof MediaRecorder==="undefined"||!MediaRecorder.isTypeSupported(encoding.mime)||typeof AudioContext==="undefined")
  throw Error("Кодировщик обратного видео недоступен.");
 if(!source.type.startsWith("video/")||source.size<1024)throw Error("Исходное видео недоступно.");
 const controller=new AbortController(),abort=()=>controller.abort(),hidden=()=>{if(document.hidden)abort();};
 const guard=<T>(p:Promise<T>,ms:number,msg:string)=>awaitEditorExportStep(p,ms,controller.signal,msg);
 const nativeAudio=availableNativeAudioLease(controller.signal);
 const video=document.createElement("video"),canvas=document.createElement("canvas");
 canvas.width=output.width;canvas.height=output.height;
 const ctx=canvas.getContext("2d",{alpha:false});
 if(!ctx||typeof canvas.captureStream!=="function")throw Error("Canvas-энкодер недоступен.");
 const frames:ImageData[]=[];let audio:AudioContext|null=null,stream:MediaStream|null=null,recorder:MediaRecorder|null=null;
 let destination:MediaStreamAudioDestinationNode|null=null;
 let scheduled:AudioBufferSourceNode[]=[],raf=0,url:string|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 const progress=makeExportProgressReporter(report);
 const releaseSource=()=>{
  video.onloadedmetadata=null;video.onseeked=null;video.onloadeddata=null;video.oncanplay=null;video.onerror=null;
  try{video.pause();video.removeAttribute("src");video.load();}finally{
   if(url){URL.revokeObjectURL(url);url=undefined;}
  }
 };
 const sourceLease=createWindowSourceLease(async mediaId=>{
  if(controller.signal.aborted)throw Error("Экспорт отменён.");
  const original=mediaId===part.segment.mediaId?{blob:source,duration:storedDuration}:
   await guard((async()=>{if(!audioLoader)throw Error("Источник видеоклипа недоступен.");return audioLoader(mediaId);})(),13500,"Исходный клип не загрузился.");
  if(!original.blob.type.startsWith("video/")||original.blob.size<1024)throw Error("Исходный клип недоступен.");
  url=URL.createObjectURL(original.blob);
  await guard(new Promise<void>((resolve,reject)=>{
   video.onloadedmetadata=()=>resolve();video.onerror=()=>reject(Error("Исходное видео не декодируется."));
   video.src=url!;video.load();
  }),6500,"Исходное видео не открылось.");
  video.onloadedmetadata=null;video.onerror=null;
  return original.duration;
 },releaseSource);
 signal.addEventListener("abort",abort,{once:true});
 window.addEventListener("pagehide",abort);document.addEventListener("visibilitychange",hidden);
 try{
  if(signal.aborted||document.hidden)abort();
  if(controller.signal.aborted)throw Error("Экспорт отменён.");
  timer=setTimeout(abort,windowExportDeadline(plan.duration));
  video.muted=true;video.playsInline=true;video.preload="auto";
  video.style.cssText="position:fixed;left:-9999px;top:0;width:1px;height:1px;pointer-events:none";
  document.body.appendChild(video);
  const totalLayers=Array.from({length:plan.count},(_,i)=>reverseTimelineSample(plan,i)).reduce((n,s)=>n+(!s.gap&&s.part.layer?2:1),0);
  let captured=0,played=0;
  const publish=()=>progress(45*captured/totalLayers+50*played/plan.duration);
  const decodeWindow=async(window:ReverseFrameWindow)=>{
   frames.length=0;
   const direct=plan.sourcePixelLimit===3840*2160;
   if(direct&&window.end-window.first!==1)throw Error("Монтаж 4K требует один кадр в блоке.");
   const samples=Array.from({length:window.end-window.first},(_,index)=>({index,...reverseTimelineSample(plan,window.first+index)}));
   const expectedLayers=samples.reduce((n,s)=>n+(!s.gap&&s.part.layer?2:1),0);
   const before=captured;
  // Empty timeline intervals are intentional black frames, with titles
  // and independently scheduled audio. No decoder is opened for a gap.
  for(const sample of samples.filter(s=>s.gap)){
   if(controller.signal.aborted)throw Error("Экспорт отменён.");
   paintSequentialFrame(ctx,video,{...plan.part,hideSource:true},plan.overlays,output.width,output.height,sample.time,[]);
   frames[sample.index]=ctx.getImageData(0,0,output.width,output.height);
   captured++;publish();
  }
  for(const interval of plan.parts)for(const current of [interval,...(interval.layer?[interval.layer]:[])]){
   const upper=current!==interval;
   const selected=samples.filter(s=>!s.gap&&s.part===interval).map(s=>({...s,sourceTime:upper?s.layerSourceTime!:s.sourceTime})).sort((a,b)=>a.sourceTime-b.sourceTime);
   if(!selected.length)continue;
   const originalDuration=await sourceLease.select(current.segment.mediaId);
   // Revalidate each trim even when the already-open decoder is reused.
   if(video.videoWidth*video.videoHeight>plan.sourcePixelLimit||!video.videoWidth||!video.videoHeight||
      !canExportSegmentThrough(video.duration,originalDuration,current.segment.out))
    throw Error("Для оконного монтажа нужен декодируемый источник с известными границами (до Full HD, 2K или 4K при соответствующем выходе).");
   decodedDurations.set(current.segment.mediaId,Number.isFinite(video.duration)&&video.duration>0?video.duration:originalDuration??0);
   for(const sample of selected){
    const target=sample.sourceTime;
    if(controller.signal.aborted)throw Error("Экспорт отменён.");
    if(video.seeking||Math.abs(video.currentTime-target)>.001||!isEditorDecodedFrameReady(video)){
     await guard(new Promise<void>((resolve,reject)=>{
      const ready=()=>{if(!video.seeking&&Math.abs(video.currentTime-target)<.08&&isEditorDecodedFrameReady(video))resolve();};
      video.onseeked=ready;video.onloadeddata=ready;video.oncanplay=ready;
      video.onerror=()=>reject(Error("Кадр обратного видео недоступен."));
      try{video.currentTime=target;ready();}catch(error){reject(error);}
     }),3500,"Не удалось получить кадр обратного видео.");
    }
    if(!isEditorDecodedFrameReady(video))throw Error("Кадр обратного видео не декодирован.");
    video.onseeked=null;video.onloadeddata=null;video.oncanplay=null;video.onerror=null;
    const storage=windowFrameStorage(direct,upper,!!interval.layer);
    if(storage.restoreLower){
     const lower=frames[sample.index];if(!lower)throw Error("Нижний видеослой не декодирован.");
     ctx.putImageData(lower,0,0);
    }
    paintSequentialFrame(ctx,video,current,upper||!interval.layer?plan.overlays:[],output.width,output.height,sample.time,plan.transitions,!upper,true);
    if(direct)releaseExportColor(ctx);
    if(storage.capture)frames[sample.index]=ctx.getImageData(0,0,output.width,output.height);
    captured++;publish();
   }
   // Keep the single paused decoder for the next adjacent source window.
   video.pause();
  }
   if(captured-before!==expectedLayers||frames.length!==samples.length||samples.some(s=>!frames[s.index]))
    throw Error("Не все кадры монтажного блока получены.");
   releaseExportColor(ctx);
  };
  const first=plan.windows[0];
  if(!first)throw Error("Нет кадров для экспорта.");
  await decodeWindow(first);
  audio=encoding.sampleRate===undefined?new AudioContext():new AudioContext({sampleRate:encoding.sampleRate});
  if(encoding.sampleRate!==undefined&&audio.sampleRate!==encoding.sampleRate)throw Error("Частота аудиомикшера недоступна.");
  destination=audio.createMediaStreamDestination();
  const cachedAudio=createSequentialAudioSourceCache(async mediaId=>{
   const original=mediaId===part.segment.mediaId?{blob:source,duration:storedDuration??0}:
     await (async()=>{if(!audioLoader)throw Error("Источник отдельного звукового клипа недоступен.");return audioLoader(mediaId);})();
   if(!original.blob.type.startsWith("video/"))return recoverSequentialAudioSource(original,guard);
   const duration=await resolveWindowAudioDuration(original.duration,decodedDurations.get(mediaId),true,async()=>{
    await sourceLease.select(mediaId);
    if(controller.signal.aborted||!video.videoWidth||!video.videoHeight||video.videoWidth*video.videoHeight>plan.sourcePixelLimit)
     throw Error("Исходное видео не подтверждено.");
    return video.duration;
   });
   decodedDurations.set(mediaId,duration);
   return {...original,duration};
  });
  const wavSources=await prepareWindowedWavSources(plan.audioParts,cachedAudio.load,guard,nativeAudio,audio.sampleRate);
  const prepared=await prepareSequentialAudio(wavSources.remaining,cachedAudio.load,audio,guard,nativeAudio);
  cachedAudio.clear();
  const availablePcm=MAX_SEQUENTIAL_PCM_BYTES-preparedAudioBytes(prepared);
  await guard(audio.resume(),3500,"Аудиомикшер не запущен.");
  if(audio.state!=="running")throw Error("Аудиомикшер недоступен.");
  ctx.putImageData(frames[0]!,0,0);
  stream=canvas.captureStream(encoding.fps);
  for(const track of destination.stream.getAudioTracks())stream.addTrack(track);
  if(!stream.getVideoTracks().length||!stream.getAudioTracks().length)throw Error("Не созданы дорожки экспорта.");
  recorder=new MediaRecorder(stream,{mimeType:encoding.mime,videoBitsPerSecond:output.bitrate,...(encoding.audioBitrate!==undefined?{audioBitsPerSecond:encoding.audioBitrate}:{})});
  const chunks:Blob[]=[];let bytes=0,completed=false;
  const finished=new Promise<Blob>((resolve,reject)=>{
   recorder!.ondataavailable=e=>{if(controller.signal.aborted||!e.data.size)return;bytes+=e.data.size;if(bytes>REVERSE_FILE_BUDGET){abort();return;}chunks.push(e.data);};
   recorder!.onerror=()=>{abort();reject(Error("Ошибка кодировщика обратного видео."));};
   recorder!.onstop=()=>completed&&!controller.signal.aborted?resolve(new Blob(chunks,{type:container.type})):reject(Error("Обратный экспорт прерван."));
  });
  void finished.catch(()=>undefined);
  const capture=recorder,mixer=audio,outputAudio=destination;
  // A pause/resume acknowledgement must precede the next operation. No
  // decoding delay should become part of the output timeline.
  async function recorderState(event:"start"|"pause"|"resume",action:()=>void){
   let listener:(()=>void)|undefined;
   try{
    await guard(new Promise<void>((resolve,reject)=>{
     listener=()=>resolve();
     capture.addEventListener(event,listener,{once:true});
     try{action();}catch(error){reject(error);}
    }),3500,"Кодировщик не подтвердил "+event+".");
   }finally{if(listener)capture.removeEventListener(event,listener);}
  }
  let preparedWindowEnd=0;
  const windowedParts=wavSources.windowed.map(row=>row.part);
  let blockAudio:Awaited<ReturnType<typeof readWindowedWavAudio>>=[];
  for(let block=0;block<plan.windows.length;block++){
   const window=plan.windows[block]!;
   if(controller.signal.aborted)throw Error("Экспорт отменён.");
   if(block>0){
    if(capture.state!=="paused")throw Error("Кодировщик не приостановлен.");
    await decodeWindow(window);
    ctx.putImageData(frames[0]!,0,0);
   }
   // Decode only this block while capture is paused; do not record I/O time.
   if(block>=preparedWindowEnd){
    blockAudio=[];
    preparedWindowEnd=windowAudioBatchEnd(plan.windows,block,availablePcm,windowedParts,
      (start,end)=>windowedPcmIntervalBytes(wavSources.windowed,start,end));
    const audioEnd=plan.windows[preparedWindowEnd-1]!.endTime;
    blockAudio=await readWindowedWavAudio(wavSources.windowed,window.startTime,audioEnd,mixer,availablePcm,guard);
   }
   if(block>0)await recorderState("resume",()=>capture.resume());
   else await recorderState("start",()=>capture.start(500));
   if(capture.state!=="recording")throw Error("Кодировщик не запущен.");
   const anchor=mixer.currentTime,duration=window.endTime-window.startTime;
   scheduled=scheduleSequentialAudio([...prepared,...blockAudio],mixer,outputAudio,window.startTime,window.endTime,anchor);
   let last=0;
   await guard(new Promise<void>((resolve,reject)=>{
    const draw=()=>{
     if(controller.signal.aborted)return;
     const elapsed=mixer.currentTime-anchor;
     if(elapsed>=duration){
      if(frames.length-1-last>3){reject(Error("Пропущены кадры монтажного блока."));return;}
      played=window.endTime;publish();resolve();return;
     }
     const index=Math.min(frames.length-1,Math.max(0,Math.floor(elapsed*encoding.fps)));
     if(index-last>3){reject(Error("Кодировщик не успевает обрабатывать кадры."));return;}
     if(index!==last){try{ctx.putImageData(frames[index]!,0,0);last=index;}catch(error){reject(error);return;}}
     played=window.startTime+elapsed;publish();raf=requestAnimationFrame(draw);
    };
    raf=requestAnimationFrame(draw);
   }),Math.ceil(duration*1000+5000),"Монтажный блок не завершён.");
   stopSequentialAudio(scheduled);scheduled=[];
   if(block+1<plan.windows.length)await recorderState("pause",()=>capture.pause());
   frames.length=0;
   if(block+1===preparedWindowEnd)blockAudio=[];
  }
  completed=true;capture.stop();
  const blob=await guard(finished,10000,"Обратный экспорт не завершён.");
  await verifyEditorOutputContainer(blob,encoding.mime,recorder.mimeType,controller.signal);
  if(controller.signal.aborted)throw Error("Экспорт отменён.");
  progress(100);return {blob,filename:`multicam-${plan.parts.some(p=>p.segment.reverse||p.layer?.segment.reverse)?"reverse":"timeline"}-${Date.now()}.${container.extension}`};
 }finally{
  abort();nativeAudio?.close();if(timer!==undefined)clearTimeout(timer);cancelAnimationFrame(raf);
  signal.removeEventListener("abort",abort);window.removeEventListener("pagehide",abort);document.removeEventListener("visibilitychange",hidden);
  stopSequentialAudio(scheduled);scheduled=[];frames.length=0;releaseExportColor(ctx);
  try{if(recorder&&recorder.state!=="inactive")recorder.stop();}catch{/* cleanup */}
  stream?.getTracks().forEach(t=>t.stop());
  destination?.stream.getTracks().forEach(t=>t.stop());
  try{sourceLease.close();}catch{/* cleanup */}
  try{video.remove();}catch{/* cleanup */}
  if(url)URL.revokeObjectURL(url);
  if(audio)try{void audio.close().catch(()=>undefined);}catch{/* cleanup */}
  canvas.width=1;canvas.height=1;
 }
}
