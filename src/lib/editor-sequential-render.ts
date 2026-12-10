/** A deliberately limited but REAL multi-clip exporter: contiguous clips,
 * optional partially overlapping second video layer, per-clip edits and original audio.
 * At most two HTMLVideoElements feed one Canvas+MediaRecorder,
 * avoiding fake JSON manifests. Android WebView codec support still varies.
 */
import {availableNativeAudioLease} from "./editor-native-audio";
import type { EditorExportConfig } from "./editor-render-bridge";
import { editorOutputContainer, verifyEditorOutputContainer } from "./editor-output-container";
import { assertExportColorBudget, exportColorSource, releaseExportColor } from "./editor-render-color";
import { webmOutputSize, webmEncodingOptions, highResolutionExportLimit, planSimpleVideoRender, configureEditorMediaPitch, LOOK_FILTER, type SimpleOverlay, type SimpleVideoSegment } from "./editor-webm-render";
import { shouldPaintExportFrame, makeExportProgressReporter } from "./editor-export-pacing";
import { isEditorDecodedFrameReady } from "./editor-export-decoded-frame";
import { awaitEditorExportStep } from "./editor-export-deadline";
import { canExportSegmentThrough, reachedExportTrimEnd, exportTrimStartAligned, exportLayersComplete } from "./editor-export-source-duration";
import {EXTRA_SEQUENTIAL_TRANSITIONS,transitionGeometry,clipTransitionGeometry} from "./editor-sequential-transition-geometry";
import {drawPerspectiveVideo} from "./editor-perspective-mesh";
import {planSequentialAudio,prepareSequentialAudio,prepareWindowedWavSources,readWindowedWavAudio,preparedAudioBytes,windowedPcmIntervalBytes,MAX_SEQUENTIAL_PCM_BYTES,scheduleSequentialAudio,stopSequentialAudio,cutAlignedStreamingAudioParts,streamingAudioCoversInterval,shouldStreamSequentialAudio,nativeWindowedAudioFallbackAllowed,streamingAudioSourceTime,streamingAudioInSync,streamingAudioCutComplete,recoverSequentialAudioSource,createSequentialAudioSourceCache,type SequentialAudioPart,type WindowedWavSource,type SequentialAudioLoader,type PreparedSequentialAudio} from "./editor-sequential-audio";

export interface SequentialPart {
  segment: SimpleVideoSegment;
  timelineStart: number;
  timelineEnd: number;
  muteSource?:boolean;
  hideSource?:boolean;
  layer?:SequentialPart;
}
export interface SequentialTransition {id:string;track:number;aId:string;bId:string;type:string;dur:number}
export interface SequentialTransitionWindow {type:string;center:number;duration:number;track?:number}
export const SEQUENTIAL_TRANSITION_TYPES=new Set<string>(["dissolve","fade","flash","white","desat","dim",...EXTRA_SEQUENTIAL_TRANSITIONS]);
export interface SequentialRenderPlan {
  parts: SequentialPart[];
  overlays: SimpleOverlay[];
  duration: number;
  transitions?: SequentialTransitionWindow[];
  audioParts?:SequentialAudioPart[];
}

/** Add internal playback cuts at an eligible streamed audio trim. The
 * original source index, existing transitions and both video layers stay
 * intact. Too-short intervals stay on the bounded PCM path. */
export function splitSequentialForAudio(plan:SequentialRenderPlan,audio:SequentialAudioPart):{plan:SequentialRenderPlan;indices:number[]}|null{
 const speed=audio.speed??1,end=audio.start+(audio.out-audio.in)/speed;
 if(audio.reverse||![audio.start,audio.in,audio.out,speed,end].every(Number.isFinite)||audio.start<0||audio.in<0||audio.out<=audio.in||speed<.25||speed>4||end>plan.duration+.001)return null;
 const parts:SequentialPart[]=[],indices:number[]=[];
 for(let index=0;index<plan.parts.length;index++){
  const part=plan.parts[index]!;
  const boundaries=[part.timelineStart,...[audio.start,end].filter(t=>t>part.timelineStart+1e-6&&t<part.timelineEnd-1e-6).sort((a,b)=>a-b),part.timelineEnd];
  if(boundaries.length===2){parts.push(part);indices.push(index);continue;}
  const slice=(source:SequentialPart,start:number,finish:number):SequentialPart=>({...source,segment:{...source.segment,start,in:source.segment.in+(start-source.timelineStart)*source.segment.speed,out:source.segment.in+(finish-source.timelineStart)*source.segment.speed},timelineStart:start,timelineEnd:finish});
  for(let j=1;j<boundaries.length;j++){
   const start=boundaries[j-1]!,finish=boundaries[j]!;
   if(finish-start<.25-1e-8)return null;
   const base=slice(part,start,finish);
   if(part.layer)base.layer=slice(part.layer,start,finish);
   parts.push(base);indices.push(index);
  }
 }
 if(parts.length>37||!parts.some(part=>streamingAudioCoversInterval(audio,part.timelineStart,part.timelineEnd)))return null;
 return {plan:{...plan,parts},indices};
}
/** Keep long PCM WAV reads bounded in the continuous renderer as well as
 * the frame-window renderer. Internal boundaries never modify the project. */
export function splitSequentialForWav(plan:SequentialRenderPlan,audio:readonly SequentialAudioPart[],fits:(start:number,end:number)=>boolean=()=>true):{plan:SequentialRenderPlan;indices:number[]}{
 const parts:SequentialPart[]=[],indices:number[]=[];
 for(let index=0;index<plan.parts.length;index++){
  const part=plan.parts[index]!,length=part.timelineEnd-part.timelineStart;
  const intersects=audio.some(a=>a.start<part.timelineEnd&&a.start+(a.out-a.in)/(a.speed??1)>part.timelineStart);
  const count=intersects?Math.max(1,Math.ceil(length/4)):1;
  if(count===1&&(!intersects||fits(part.timelineStart,part.timelineEnd))){parts.push(part);indices.push(index);continue;}
  const slice=(source:SequentialPart,start:number,end:number):SequentialPart=>({...source,segment:{...source.segment,start,in:source.segment.in+(start-source.timelineStart)*source.segment.speed,out:source.segment.in+(end-source.timelineStart)*source.segment.speed},timelineStart:start,timelineEnd:end});
  const boundary=(i:number)=>i===count?part.timelineEnd:part.timelineStart+length*i/count;
  const hasAudio=(i:number)=>audio.some(a=>a.start<boundary(i+1)&&a.start+(a.out-a.in)/(a.speed??1)>boundary(i));
  for(let i=0;i<count;){
   let next=i+1;
   // A run of blocks without windowed audio needs no repeated source
   // loading or seek. Keep only the bounded blocks that actually mix PCM.
   if(!hasAudio(i))while(next<count&&!hasAudio(next))next++;
   const start=boundary(i),end=boundary(next);
   const append=(a:number,b:number):void=>{
    // Adapt to actual remaining PCM rather than rejecting a legal mix
    // simply because the default four-second block is too large.
    const audible=audio.some(p=>p.start<b&&p.start+(p.out-p.in)/(p.speed??1)>a);
    if(audible&&!fits(a,b)){
     if(b-a<.5-1e-8)throw Error("Звуковой блок превышает безопасный объём памяти.");
     const middle=(a+b)/2;append(a,middle);append(middle,b);return;
    }
    if(parts.length>=80)throw Error("Слишком много внутренних звуковых блоков.");
    const base=slice(part,a,b);if(part.layer)base.layer=slice(part.layer,a,b);
    parts.push(base);indices.push(index);
   };
   append(start,end);i=next;
  }
 }
 if(parts.length>80)throw Error("Слишком много внутренних звуковых блоков.");
 return {plan:{...plan,parts},indices};
}
/** Older callers still pass Blob[] or a Blob-producing loader. Newer
 * IndexedDB readers may also return the real stored recording duration.
 * Fetch only the CURRENT original and never load all clips simultaneously. */
export interface SequentialSourceInfo { blob:Blob; duration?:number | undefined }
export type SequentialSource=Blob|SequentialSourceInfo;
export type SequentialSources=readonly Blob[]|((partIndex:number)=>Promise<SequentialSource>);
export async function loadSequentialSourceInfo(
  sources:SequentialSources, index:number, partCount:number, signal:AbortSignal,
):Promise<SequentialSourceInfo> {
  if(signal.aborted)throw Error("Экспорт отменён");
  if(!Number.isInteger(index)||index<0||index>=partCount||
     (typeof sources!=="function"&&sources.length!==partCount))
    throw Error("Неверная последовательность клипов");
  const value=typeof sources==="function"?await sources(index):sources[index];
  if(signal.aborted)throw Error("Экспорт отменён");
  const blob=value instanceof Blob?value:value?.blob;
  if(!(blob instanceof Blob)||blob.size<1024||!blob.type.startsWith("video/"))
    throw Error("В монтажном проекте найден пустой или неподдерживаемый клип.");
  return {blob,duration:value instanceof Blob?undefined:value?.duration};
}
/** Compatibility for existing callers that only need source bytes. */
export async function loadSequentialSource(
  sources:SequentialSources, index:number, partCount:number, signal:AbortSignal,
):Promise<Blob> {
  return (await loadSequentialSourceInfo(sources,index,partCount,signal)).blob;
}
export function planSequentialVideoRender(
  items: readonly (SimpleVideoSegment & {track:number;id?:string})[],
  overlays: readonly SimpleOverlay[],
  transitions: number|readonly SequentialTransition[],
  muted:Record<string,boolean>, hidden:Record<string,boolean>,
  preserveGaps=false,
): SequentialRenderPlan {
  const ordered=items.filter(i=>i.kind==="video").sort((a,b)=>a.start-b.start||a.track-b.track);
  if(!ordered.length||ordered.length>16||items.length>32||(typeof transitions==="number"&&transitions!==0))
    throw Error("Последовательный экспорт поддерживает до шестнадцати видеоклипов и точные данные переходов.");
  if(ordered.some(x=>!Number.isSafeInteger(x.track)||x.track<1))
    throw Error("Для объединения нужны видеодорожки с корректными номерами.");
  const detached=new Set(items.filter(i=>i.kind==="audio").map(i=>i.mediaId));
  let expected=0;
  const parts:SequentialPart[]=[];
  const originalParts:SequentialPart[]=[];
  for(const item of ordered) {
    if(!item.mediaId || !Number.isFinite(item.start)||item.start<0)
      throw Error("Неверная позиция или источник клипа.");
    // Reuse the same validated subset as the existing single-clip renderer.
    // Do not silently accept reverse or malformed color/crop settings.
    const validated=planSimpleVideoRender([{...item,start:0}],[],0,false,false);
    const duration=validated.duration;
    if((!preserveGaps&&duration<.25) || duration>120)
      throw Error("Недопустимая длина одного клипа.");
    const segment={...item,...(item.crop?{crop:{...item.crop}}:{}),...(item.color?{color:{...item.color}}:{})};
    const muteSource=!!muted[`v${item.track}`]||detached.has(item.mediaId);
    originalParts.push({segment,timelineStart:item.start,timelineEnd:item.start+duration,muteSource,...(hidden[`v${item.track}`]?{hideSource:true}:{})});
  }
  const hasOverlap=originalParts.some((p,i)=>i>0&&originalParts.slice(0,i).some(q=>q.timelineEnd>p.timelineStart+1e-6));
  if(hasOverlap){
    // Only exact interval boundaries; never stretch or duplicate a source.
    // Each interval can use the existing bounded two-decoder renderer.
    const times=originalParts.flatMap(p=>[p.timelineStart,p.timelineEnd]).sort((a,b)=>a-b);
    const boundaries=times.filter((t,i)=>i===0||t-times[i-1]!>1e-6);
    if(!preserveGaps&&boundaries[0]!==0)throw Error("Монтаж с наложением должен начинаться с нуля.");
    const track=(p:SequentialPart)=>(p.segment as SimpleVideoSegment&{track:number}).track;
    for(let i=0;i<boundaries.length-1;i++){
      const start=boundaries[i]!,end=boundaries[i+1]!;
      const active=originalParts.filter(p=>p.timelineStart<=start+1e-6&&p.timelineEnd>=end-1e-6).sort((a,b)=>track(a)-track(b));
      if(preserveGaps&&!active.length)continue;
      if((!preserveGaps&&end-start<.25)||!active.length||active.length>2||(active.length===2&&track(active[0]!)===track(active[1]!)))
        throw Error("Наложение поддерживает две разные дорожки, без пропусков и участков короче 0,25 секунды.");
      const slice=(p:SequentialPart):SequentialPart=>({
        ...p,segment:{...p.segment,start,in:p.segment.in+(start-p.timelineStart)*p.segment.speed,
          out:p.segment.in+(end-p.timelineStart)*p.segment.speed},
        timelineStart:start,timelineEnd:end,
      });
      const base=slice(active[0]!);
      if(active[1])base.layer=slice(active[1]);
      parts.push(base);
    }
    expected=boundaries[boundaries.length-1]!;
  }else{
    for(const p of originalParts){
      if(!preserveGaps&&Math.abs(p.timelineStart-expected)>.08)throw Error("На таймлайне есть пропуск.");
      const duration=p.timelineEnd-p.timelineStart;
      if(preserveGaps){parts.push(p);expected=p.timelineEnd;}
      else{parts.push({...p,timelineStart:expected,timelineEnd:expected+duration});expected+=duration;}
    }
  }
  // Windowed rendering can paint a black tail while independent audio
  // continues. The real-time contiguous path must not silently truncate it.
  if(preserveGaps){
    for(const item of items)if(item.kind==="audio"&&!muted[`a${item.track}`]&&
      [item.start,item.in,item.out,item.speed].every(Number.isFinite)&&item.start>=0&&item.in>=0&&item.out>item.in&&item.speed>=.25&&item.speed<=4)
      expected=Math.max(expected,item.start+(item.out-item.in)/item.speed);
    for(const title of overlays)if(Number.isFinite(title.start)&&Number.isFinite(title.end)&&title.start>=0&&title.end>title.start)
      expected=Math.max(expected,title.end);
  }
  if(expected>120)
    throw Error("Для этой локальной склейки максимум 120 секунд видео.");
  if(overlays.length>30 || overlays.some(o=>!Number.isFinite(o.start)||!Number.isFinite(o.end)||
     o.start<0||o.end<=o.start||o.end>expected+.15||o.text.length>1000||
     ![o.x,o.y,o.size].every(Number.isFinite)||o.text.split("\n").length>6||o.text.split("\n").some(line=>line.length>160)))
    throw Error("Некорректные титры монтажного проекта.");
  const windows:SequentialTransitionWindow[]=[];
  if(typeof transitions!=="number"){
    if(transitions.length>ordered.length-1)throw Error("Слишком много переходов для склейки.");
    const ids=new Set<string>(),boundaries=new Set<number>();
    for(const tr of transitions){
      if(!tr.id||ids.has(tr.id)||!SEQUENTIAL_TRANSITION_TYPES.has(tr.type)||
         !Number.isFinite(tr.dur)||tr.dur<.1)
        throw Error("Этот переход пока не поддерживается локальным экспортом.");
      const index=ordered.findIndex(x=>x.id===tr.aId);
      const next=hasOverlap?ordered.findIndex((x,i)=>i>index&&x.track===tr.track):index+1;
      const a=ordered[index],b=ordered[next],left=(hasOverlap?originalParts:parts)[index],right=(hasOverlap?originalParts:parts)[next];
      if(index<0||!a||!b||!left||!right||!tr.aId||!tr.bId||tr.aId===tr.bId||
         b.id!==tr.bId||a.track!==tr.track||b.track!==tr.track||
         ordered.filter(x=>x.id===tr.aId).length!==1||ordered.filter(x=>x.id===tr.bId).length!==1||
         boundaries.has(index)||tr.dur>Math.min(left.timelineEnd-left.timelineStart,right.timelineEnd-right.timelineStart)+1e-8||
         ((hasOverlap||preserveGaps)&&Math.abs(left.timelineEnd-right.timelineStart)>1e-6))
        throw Error("Переход не связан с двумя соседними клипами или имеет недопустимую длительность.");
      const window:SequentialTransitionWindow={type:tr.type,center:right.timelineStart,duration:tr.dur,...(hasOverlap?{track:tr.track}:{})};
      // A single lane cannot apply two distinct effects at once. Different
      // lanes are independent and use the existing two-decoder budget.
      if(hasOverlap&&windows.some(w=>w.track===window.track&&Math.abs(w.center-window.center)<(w.duration+window.duration)/2-1e-6))
        throw Error("Переходы на одной дорожке перекрываются.");
      ids.add(tr.id);boundaries.add(index);
      windows.push(window);
    }
  }
  return {parts,overlays:overlays.map(x=>({...x})),duration:expected,transitions:windows,audioParts:planSequentialAudio(items,muted,expected)};
}

/** Matches the existing editor's centered dip/flash/filter transition model:
 * one video source at a time, no simultaneous crossfade or extra decoder. */
export function sequentialTransitionVisual(windows:readonly SequentialTransitionWindow[],time:number):{opacity:number;filter:string}{
 for(const window of windows){
  const p=(time-(window.center-window.duration/2))/window.duration;
  if(!Number.isFinite(p)||p<0||p>1)continue;
  const k=Math.max(0,1-Math.abs(2*p-1));
  switch(window.type){
   case "dissolve":return {opacity:1-k*.7,filter:"none"};
   case "fade":return {opacity:1-k,filter:"none"};
   case "flash":return {opacity:1,filter:`brightness(${1+k*3})`};
   case "white":return {opacity:1,filter:`brightness(${1+k*2.5}) saturate(${1-k})`};
   case "desat":return {opacity:1,filter:`grayscale(${k})`};
   case "dim":return {opacity:1,filter:`brightness(${1-k*.65}) contrast(${1+k*.3})`};
  }
 }
 return {opacity:1,filter:"none"};
}

/** Paint the exact supported segment and titles on the single existing canvas.
 * Unedited hard cuts keep their previous contain-fit; edited geometry uses
 * the same cover/crop semantics as the single-clip renderer. */
export function paintSequentialFrame(ctx:CanvasRenderingContext2D,video:HTMLVideoElement,
 part:SequentialPart,overlays:readonly SimpleOverlay[],w:number,h:number,timelineTime:number,
 transitions:readonly SequentialTransitionWindow[]=[],clear=true,windowedColor=false):void{
 const item=part.segment;
 ctx.save();
 try{
  if(clear){ctx.fillStyle="#000000";ctx.fillRect(0,0,w,h);}
  if(!part.hideSource){
  const edited=!!item.crop||item.scale!==100||item.posX!==0;
  const crop=item.crop??{x:0,y:0,w:100,h:100};
  const sx=video.videoWidth*crop.x/100,sy=video.videoHeight*crop.y/100;
  const sw=video.videoWidth*crop.w/100,sh=video.videoHeight*crop.h/100;
  const scale=(edited?Math.max(w/sw,h/sh):Math.min(w/sw,h/sh))*item.scale/100;
  const dw=sw*scale,dh=sh*scale;
  const track=(part.segment as SimpleVideoSegment&{track?:number}).track;
  const laneTransitions=transitions.filter(x=>x.track===undefined||x.track===track);
  const transition=sequentialTransitionVisual(laneTransitions,timelineTime);
  const window=laneTransitions.find(x=>timelineTime>=x.center-x.duration/2&&timelineTime<=x.center+x.duration/2);
  const geometry=transitionGeometry(window?.type??"",window?(timelineTime-window.center+window.duration/2)/window.duration:-1,timelineTime);
  const filter=[LOOK_FILTER[item.look]??"none",transition.filter,geometry.filter].filter(x=>x!=="none").join(" ")||"none";
  if(filter!=="none"&&typeof ctx.filter!=="string")throw Error("Цветовой эффект Canvas недоступен");
  ctx.filter=filter;ctx.globalAlpha=item.opacity/100*transition.opacity;
  const x=(w-dw)/2+item.posX/100*w,y=(h-dh)/2;
  if(geometry.dx||geometry.dy||geometry.sx!==1||geometry.sy!==1||geometry.rotation){
    ctx.translate(x+dw/2+geometry.dx*dw,y+dh/2+geometry.dy*dh);
    if(geometry.rotation)ctx.rotate(geometry.rotation);
    ctx.scale(geometry.sx,geometry.sy);
    ctx.translate(-x-dw/2,-y-dh/2);
  }
  clipTransitionGeometry(ctx,geometry,x,y,dw,dh);
  const colored=exportColorSource(ctx,video,item.color,sx,sy,sw,sh,w,h,windowedColor);
  if(geometry.perspective)drawPerspectiveVideo(ctx,colored.source,colored.sx,colored.sy,colored.sw,colored.sh,x,y,dw,dh,geometry.perspective.axis,geometry.perspective.angle);
  else ctx.drawImage(colored.source,colored.sx,colored.sy,colored.sw,colored.sh,x,y,dw,dh);
  }
 }finally{ctx.restore();}
 for(const overlay of overlays){
  if(timelineTime<overlay.start||timelineTime>=overlay.end)continue;
  ctx.save();
  try{
   const size=Math.max(8,Math.min(70,overlay.size));
   const x=w*overlay.x/100,y=h*overlay.y/100;
   ctx.font=`600 ${size}px ${overlay.font||"sans-serif"}`;ctx.textAlign="center";
   overlay.text.split("\n").forEach((line,i)=>{
    const top=y+i*size*1.25;
    if(overlay.bg){ctx.fillStyle="rgba(0,0,0,0.7)";const width=ctx.measureText(line).width;ctx.fillRect(x-width/2-6,top-size,width+12,size*1.25);}
    ctx.fillStyle=/^#[a-fA-F0-9]{6}$/.test(overlay.color)?overlay.color:"#ffffff";
    ctx.fillText(line,x,top);
   });
  }finally{ctx.restore();}
 }
}

/** Draw lower then upper lane, and titles once above both. */
export function paintSequentialComposite(ctx:CanvasRenderingContext2D,video:HTMLVideoElement,layerVideo:HTMLVideoElement|null,
 part:SequentialPart,overlays:readonly SimpleOverlay[],w:number,h:number,time:number,transitions:readonly SequentialTransitionWindow[]=[]):void{
 if(part.layer){
  if(!layerVideo)throw Error("Второй видеослой недоступен");
  paintSequentialFrame(ctx,video,part,[],w,h,time,transitions);
  paintSequentialFrame(ctx,layerVideo,part.layer,overlays,w,h,time,transitions.filter(x=>x.track!==undefined),false);
 }else paintSequentialFrame(ctx,video,part,overlays,w,h,time,transitions);
}

/** Uses real video/audio decoders and the device WebM encoder. The pause between
 * clips prevents background loading/seek from becoming recorded black gaps.
 * This does NOT establish sample-accurate audio/video splice on any device.
 */
/** Acknowledged pause/resume keeps clip loading and decoder startup out
 * of the encoded timeline. Always remove the temporary event listener. */
export async function acknowledgeSequentialRecorderState(recorder:MediaRecorder,event:"pause"|"resume",signal:AbortSignal):Promise<void>{
 const before=event==="pause"?"recording":"paused",after=event==="pause"?"paused":"recording";
 if(signal.aborted||recorder.state!==before)throw Error("Недопустимое состояние кодировщика.");
 let listener:(()=>void)|undefined;
 try{
  await awaitEditorExportStep(new Promise<void>((resolve,reject)=>{
   listener=()=>resolve();recorder.addEventListener(event,listener,{once:true});
   try{recorder[event]();}catch(error){reject(error);}
  }),3500,signal,"Кодировщик не подтвердил "+event+".");
  if(recorder.state as string!==after)throw Error("Кодировщик не сменил состояние.");
 }finally{if(listener)recorder.removeEventListener(event,listener);}
}
export async function renderSequentialVideoWebm(
  plan:SequentialRenderPlan, sources:SequentialSources, config:EditorExportConfig,
  signal:AbortSignal, report:(percent:number)=>void, audioLoader?:SequentialAudioLoader,
):Promise<{blob:Blob;filename:string}> {
  const output=webmOutputSize(config),encoding=webmEncodingOptions(config);
  const byteLimit=highResolutionExportLimit(config,plan.duration,plan.parts.some(p=>!!p.layer));
  for(const part of plan.parts)assertExportColorBudget([part.hideSource?undefined:part.segment.color,part.layer?.hideSource?undefined:part.layer?.segment.color],output.width,output.height,encoding.fps);
  if((typeof sources!=="function"&&plan.parts.length!==sources.length)||signal.aborted)
    throw Error("Неверная последовательность клипов или экспорт отменён.");
  const mime=encoding.mime,container=editorOutputContainer(mime);
  if(typeof MediaRecorder==="undefined"||!MediaRecorder.isTypeSupported(mime)||
     typeof AudioContext==="undefined")
    throw Error("Устройство не поддерживает выбранную комбинацию кодеков.");
  const video=document.createElement("video");
  video.playsInline=true;video.preload="auto";video.muted=false;
  video.style.cssText="position:fixed;left:-9999px;top:0;width:1px;height:1px;pointer-events:none";
  const canvas=document.createElement("canvas");
  canvas.width=output.width;canvas.height=output.height;
  const ctx=canvas.getContext("2d",{alpha:false});
  if(!ctx||typeof canvas.captureStream!=="function")
    throw Error("Кодирование из Canvas недоступно.");
  const layerVideo=plan.parts.some(p=>p.layer)?document.createElement("video"):null;
  if(layerVideo){layerVideo.playsInline=true;layerVideo.preload="auto";layerVideo.muted=false;layerVideo.style.cssText=video.style.cssText;}
  let layerUrl:string|null=null,layerGain:GainNode|null=null;
  let currentUrl:string|null=null;
  const originalSources=sources,originalCount=plan.parts.length;
  let sourceIndices=plan.parts.map((_,i)=>i);
  let currentOriginal:SequentialSourceInfo|null=null,currentOriginalIndex=-1;
  let layerOriginal:{blob:Blob;duration:number}|null=null,layerOriginalIndex=-1,layerMediaId:string|null=null;
  let audio:AudioContext|null=null, stream:MediaStream|null=null, recorder:MediaRecorder|null=null;
  let sourceGain:GainNode|null=null,audioDest:MediaStreamAudioDestinationNode|null=null;
  let preparedAudio:PreparedSequentialAudio[]=[],blockAudio:PreparedSequentialAudio[]=[],scheduled:AudioBufferSourceNode[]=[];
  let wavSources:WindowedWavSource[]=[];
  const soundtracks:{element:HTMLAudioElement;part:SequentialAudioPart;url:string;node:MediaElementAudioSourceNode|null}[]=[];
  let audioClock=0,videoClock=0;
  let frame=0, watchdog:ReturnType<typeof setTimeout>|null=null;
  let stopped=false,completed=false,partIndex=0,switching=false;
  const pendingWork=new AbortController();
  const nativeAudio=availableNativeAudioLease(pendingWork.signal);
  let lastPaintMs=Number.NEGATIVE_INFINITY;
  const progressOnce=makeExportProgressReporter(report);
  let rejectFinish:((reason:Error)=>void)|null=null;
  const stop=(reason:string)=>{
    if(stopped)return;
    stopped=true;
    pendingWork.abort();
    stopSequentialAudio(scheduled);scheduled=[];
    rejectFinish?.(Error(reason));
    try { video.pause();layerVideo?.pause();for(const track of soundtracks)track.element.pause();if(recorder?.state!=="inactive")recorder?.stop(); }
    catch {/* cleanup in finally */}
  };
  const abort=()=>stop("Экспорт отменён или приложение закрыто.");
  const hidden=()=>{if(document.hidden)abort();};
  const bounded=async<T>(task:Promise<T>,ms:number,message:string):Promise<T>=>{
    const value=await awaitEditorExportStep(task,ms,pendingWork.signal,message);
    if(stopped||signal.aborted)throw Error("Экспорт отменён");
    return value;
  };
  const loadPart=async(index:number)=>{
    const current=plan.parts[index];
    if(!current)throw Error("Позиция склейки недоступна.");
    // Read only the required original from IndexedDB. The previous Blob URL
    // can be revoked as soon as its video element changes source.
    // An IndexedDB clip read can hang after an Android Activity change.
    // Abort the WAIT even when the underlying storage promise cannot cancel.
    const originalIndex=sourceIndices[index]!;
    // Only internal subdivisions of the same original plan entry may
    // reuse its live decoder. Independent entries must load their source.
    const reuse=!!currentOriginal&&!!currentUrl&&currentOriginalIndex===originalIndex&&!video.error;
    const original=reuse&&currentOriginal?currentOriginal:await bounded(loadSequentialSourceInfo(originalSources,originalIndex,originalCount,
      pendingWork.signal),13500,"Исходный клип слишком долго загружается.");
    if(stopped||signal.aborted)throw Error("Экспорт отменён");
    video.pause();
    if(!reuse){
    const nextUrl=URL.createObjectURL(original.blob);
    const previousUrl=currentUrl;
    currentUrl=nextUrl;
    // Subscribe before load(): old Chromium can emit cached metadata as soon
    // as the new object URL is assigned to the video element.
    const metadata=new Promise<void>((resolve,reject)=>{
      video.onloadedmetadata=()=>resolve();
      video.onerror=()=>reject(Error("Невозможно декодировать клип "+(index+1)));
    });
    video.src=nextUrl;video.load();
    if(previousUrl)URL.revokeObjectURL(previousUrl);
    await bounded(metadata,6500,"Истекло время открытия клипа.");
    currentOriginal=original;currentOriginalIndex=originalIndex;
    }
    if(video.videoWidth<=0||video.videoHeight<=0 ||
       !canExportSegmentThrough(video.duration,original.duration,current.segment.out))
      throw Error("Сохранённый клип слишком короткий или не содержит декодируемого видео.");
    if(video.seeking||Math.abs(video.currentTime-current.segment.in)>1e-6){
      await bounded(new Promise<void>((resolve,reject)=>{
        video.onseeked=()=>{if(!video.seeking&&exportTrimStartAligned(video.currentTime,current.segment.in,current.segment.speed))resolve();};
        video.onerror=()=>reject(Error("Ошибка перемотки клипа"));
        video.currentTime=current.segment.in;
      }),5500,"Клип не удалось перемотать.");
    }
    video.onloadedmetadata=null;video.onseeked=null;video.onerror=null;
    // A newly loaded clip must deliver a decoded frame before recorder
    // resumes. Metadata and seeked alone can leave the preceding image.
    if(!isEditorDecodedFrameReady(video)){
      await bounded(new Promise<void>((resolve,reject)=>{
        video.onloadeddata=()=>resolve();
        video.oncanplay=()=>resolve();
        video.onerror=()=>reject(Error("Кадр клипа не декодирован"));
        if(isEditorDecodedFrameReady(video))resolve();
      }),6500,"Истекло время декодирования кадра.");
    }
    video.onloadeddata=null;video.oncanplay=null;video.onerror=null;
    if(!isEditorDecodedFrameReady(video))throw Error("Кадр клипа не декодирован");
    if(!exportTrimStartAligned(video.currentTime,current.segment.in,current.segment.speed))throw Error("Начало обрезки клипа не подтверждено.");
    if(!configureEditorMediaPitch(video,current.segment.speed,!current.muteSource))throw Error("Сохранение высоты звука недоступно.");
    video.playbackRate=current.segment.speed;
    if(Math.abs(video.playbackRate-current.segment.speed)>.001)throw Error("Скорость клипа не поддерживается");
    if(sourceGain)sourceGain.gain.value=current.muteSource?0:1;
    if(layerVideo){
      layerVideo.pause();
      if(layerGain)layerGain.gain.value=0;
      const reuseLayer=!!current.layer&&!!layerOriginal&&!!layerUrl&&
        layerOriginalIndex===originalIndex&&layerMediaId===current.layer.segment.mediaId&&!layerVideo.error;
      if(!reuseLayer){
        layerVideo.removeAttribute("src");layerVideo.load();
        if(layerUrl){URL.revokeObjectURL(layerUrl);layerUrl=null;}
        layerOriginal=null;layerOriginalIndex=-1;layerMediaId=null;
      }
      if(current.layer){
        const layer=current.layer;
        if(!audioLoader)throw Error("Источник второго видеослоя недоступен.");
        const originalLayer=reuseLayer&&layerOriginal?layerOriginal:await bounded(audioLoader(layer.segment.mediaId),13500,"Второй видеослой не загрузился.");
        if(!originalLayer.blob.type.startsWith("video/")||originalLayer.blob.size<1024)throw Error("Некорректный второй видеослой.");
        if(!reuseLayer){
        layerUrl=URL.createObjectURL(originalLayer.blob);
        const metadataLayer=new Promise<void>((resolve,reject)=>{
          layerVideo.onloadedmetadata=()=>resolve();
          layerVideo.onerror=()=>reject(Error("Второй видеослой не декодирован"));
        });
        layerVideo.src=layerUrl;layerVideo.load();
        await bounded(metadataLayer,6500,"Истекло время открытия второго видеослоя.");
        layerOriginal=originalLayer;layerOriginalIndex=originalIndex;layerMediaId=layer.segment.mediaId;
        }
        if(!layerVideo.videoWidth||!layerVideo.videoHeight||layerVideo.videoWidth*layerVideo.videoHeight>1920*1080||
           video.videoWidth*video.videoHeight>1920*1080||
           !canExportSegmentThrough(layerVideo.duration,originalLayer.duration,layer.segment.out))
          throw Error("Два видеослоя поддерживаются до 1080p каждый с точной длительностью.");
        if(layerVideo.seeking||Math.abs(layerVideo.currentTime-layer.segment.in)>1e-6)await bounded(new Promise<void>((resolve,reject)=>{
          layerVideo.onseeked=()=>{if(!layerVideo.seeking&&exportTrimStartAligned(layerVideo.currentTime,layer.segment.in,layer.segment.speed))resolve();};layerVideo.onerror=()=>reject(Error("Ошибка перемотки второго слоя"));
          layerVideo.currentTime=layer.segment.in;
        }),5500,"Не удалось перемотать второй слой.");
        if(!isEditorDecodedFrameReady(layerVideo))await bounded(new Promise<void>((resolve,reject)=>{
          layerVideo.onloadeddata=()=>resolve();layerVideo.oncanplay=()=>resolve();layerVideo.onerror=()=>reject(Error("Кадр второго слоя недоступен"));
          if(isEditorDecodedFrameReady(layerVideo))resolve();
        }),6500,"Не получен кадр второго слоя.");
        layerVideo.onloadedmetadata=null;layerVideo.onseeked=null;layerVideo.onloadeddata=null;layerVideo.oncanplay=null;layerVideo.onerror=null;
        if(!isEditorDecodedFrameReady(layerVideo))throw Error("Второй видеослой не декодирован.");
        if(!exportTrimStartAligned(layerVideo.currentTime,layer.segment.in,layer.segment.speed))throw Error("Начало обрезки второго слоя не подтверждено.");
        if(!configureEditorMediaPitch(layerVideo,layer.segment.speed,!layer.muteSource))throw Error("Сохранение высоты звука второго слоя недоступно.");
        layerVideo.playbackRate=layer.segment.speed;
        if(Math.abs(layerVideo.playbackRate-layer.segment.speed)>.001)throw Error("Скорость второго слоя не поддерживается.");
        if(layerGain)layerGain.gain.value=layer.muteSource?0:1;
      }
    }
    paintSequentialComposite(ctx,video,layerVideo,current,plan.overlays,output.width,output.height,current.timelineStart,plan.transitions);
  };
  const seekSoundtrack=async(track:typeof soundtracks[number],timelineTime:number)=>{
    const {element,part}=track;
    const target=streamingAudioSourceTime(part,timelineTime);
    element.pause();
    if(Math.abs(element.currentTime-target)>.01||element.seeking){
      await bounded(new Promise<void>((resolve,reject)=>{
        const ready=()=>{if(!element.seeking&&Math.abs(element.currentTime-target)<.1)resolve();};
        element.onseeked=ready;element.onerror=()=>reject(Error("Не удалось перемотать звуковую дорожку."));
        element.currentTime=target;ready();
      }),5500,"Звуковая дорожка не перемотана.");
    }
    element.onseeked=null;
    if(element.readyState<2)await bounded(new Promise<void>((resolve,reject)=>{
      element.oncanplay=()=>resolve();element.onerror=()=>reject(Error("Звуковая дорожка не декодируется."));
      if(element.readyState>=2)resolve();
    }),6500,"Звук не подготовлен.");
    element.oncanplay=null;element.onerror=()=>stop("Ошибка декодирования звуковой дорожки.");
    if(!configureEditorMediaPitch(element,part.speed??1))throw Error("Сохранение высоты звука недоступно.");
    element.playbackRate=part.speed??1;
    if(Math.abs(element.playbackRate-(part.speed??1))>.001)throw Error("Скорость звука недоступна.");
  };
  const activeSoundtracks=(part:SequentialPart)=>soundtracks.filter(track=>streamingAudioCoversInterval(track.part,part.timelineStart,part.timelineEnd));
  const playCurrent=async(message:string)=>{
    const current=plan.parts[partIndex]!,active=activeSoundtracks(current);
    await Promise.all(active.map(track=>seekSoundtrack(track,current.timelineStart)));
    await bounded(Promise.all([video.play(),...(current.layer&&layerVideo?[layerVideo.play()]:[]),...active.map(track=>track.element.play())]),4500,message);
  };
  const prepareCurrentWav=async()=>{
    blockAudio=[];
    if(!wavSources.length||!audio)return;
    const part=plan.parts[partIndex]!;
    blockAudio=await readWindowedWavAudio(wavSources,part.timelineStart,part.timelineEnd,audio,MAX_SEQUENTIAL_PCM_BYTES-preparedAudioBytes(preparedAudio),bounded);
  };
  const scheduleCurrentAudio=()=>{
    if(!audio||!audioDest||(!preparedAudio.length&&!blockAudio.length))return;
    const part=plan.parts[partIndex]!;
    videoClock=part.timelineStart+Math.max(0,(video.currentTime-part.segment.in)/part.segment.speed);
    audioClock=audio.currentTime;
    scheduled=scheduleSequentialAudio([...preparedAudio,...blockAudio],audio,audioDest,videoClock,part.timelineEnd);
  };
  const finishCurrentPart=()=>{
    if(stopped||completed||switching)return;
    stopSequentialAudio(scheduled);scheduled=[];
    const current=plan.parts[partIndex]!;
    if(current.layer&&(!layerVideo||layerVideo.error||!exportLayersComplete(video.currentTime,current.segment.out,current.segment.speed,layerVideo.currentTime,current.layer.segment.out,current.layer.segment.speed))){stop("Второй видеослой не завершился синхронно.");return;}
    if((preparedAudio.length||blockAudio.length)&&audio&&Math.abs(audio.currentTime-audioClock-(current.timelineStart+(video.currentTime-current.segment.in)/current.segment.speed-videoClock))>.25){stop("Звук и видео потеряли синхронизацию при завершении клипа.");return;}
    for(const {element,part} of activeSoundtracks(current)){
      if(element.error||!streamingAudioCutComplete(part,current.timelineEnd,element.currentTime,element.ended)){stop("Звуковая дорожка не завершилась синхронно.");return;}
      element.pause();
    }
    if(partIndex===plan.parts.length-1){
      video.pause();layerVideo?.pause();
      completed=true;
      try {recorder!.stop();}catch{stop("Не удалось завершить запись WebM");}
      return;
    }
    switching=true;
    void (async()=>{
      try {
        video.pause();layerVideo?.pause();
        if(!recorder)throw Error("Кодировщик недоступен.");
        await acknowledgeSequentialRecorderState(recorder,"pause",pendingWork.signal);
        partIndex++;
        lastPaintMs=Number.NEGATIVE_INFINITY;
        await loadPart(partIndex);
        await prepareCurrentWav();
        if(stopped)return;
        await playCurrent("Следующий клип не запускается");
        await acknowledgeSequentialRecorderState(recorder,"resume",pendingWork.signal);
        scheduleCurrentAudio();
        switching=false;
        frame=requestAnimationFrame(draw);
      }catch(err){stop(err instanceof Error?err.message:"Ошибка соединения видеоклипов");}
    })();
  };
  const draw=(nowMs:number)=>{
    if(stopped||completed||switching)return;
    const part=plan.parts[partIndex]!;
    const position=(video.currentTime-part.segment.in)/part.segment.speed;
    if(part.layer&&layerVideo){
      const layerPosition=(layerVideo.currentTime-part.layer.segment.in)/part.layer.segment.speed;
      if(Math.abs(position-layerPosition)>.25||layerVideo.error||(layerVideo.ended&&!reachedExportTrimEnd(layerVideo.currentTime,part.layer.segment.out,part.layer.segment.speed))){stop("Видеослои потеряли синхронизацию.");return;}
    }
    if((preparedAudio.length||blockAudio.length)&&audio&&Math.abs(audio.currentTime-audioClock-(part.timelineStart+position-videoClock))>.25){
      stop("Звук и видео потеряли синхронизацию; экспорт остановлен.");return;
    }
    for(const track of activeSoundtracks(part)){
      if(track.element.error||!streamingAudioInSync(track.part,part.timelineStart+Math.max(0,position),track.element.currentTime,track.element.ended)){stop("Потоковый звук и видео потеряли синхронизацию.");return;}
    }
    // Switching and finalization are checked before render throttling.
    if(position>=part.timelineEnd-part.timelineStart){
      finishCurrentPart();
      return;
    }
    if(!shouldPaintExportFrame(nowMs,lastPaintMs,encoding.fps)){
      frame=requestAnimationFrame(draw);return;
    }
    if(!isEditorDecodedFrameReady(video)||(part.layer&&(!layerVideo||!isEditorDecodedFrameReady(layerVideo)))){
      frame=requestAnimationFrame(draw);return;
    }
    lastPaintMs=nowMs;
    const timelineTime=part.timelineStart+Math.max(0,position);
    try{paintSequentialComposite(ctx,video,layerVideo,part,plan.overlays,output.width,output.height,timelineTime,plan.transitions);}
    catch(error){stop("Декодер видео перестал отдавать кадры: "+String(error));return;}
    progressOnce(Math.max(0,Math.min(95,Math.floor(timelineTime/plan.duration*95))));
    frame=requestAnimationFrame(draw);
  };
  signal.addEventListener("abort",abort,{once:true});
  document.addEventListener("visibilitychange",hidden);
  // Fold-driven Activity replacement may dispatch pagehide without visibilitychange.
  window.addEventListener("pagehide",abort);
  try {
    if(!document.body)throw Error("Рабочее окно редактора недоступно.");
    document.body.appendChild(video);
    if(layerVideo)document.body.appendChild(layerVideo);
    await loadPart(0);
    audio=encoding.sampleRate===undefined?new AudioContext():new AudioContext({sampleRate:encoding.sampleRate});
    if(encoding.sampleRate!==undefined&&audio.sampleRate!==encoding.sampleRate)throw Error("Выбранная частота микшера недоступна.");
    const audioSource=audio.createMediaElementSource(video);
    audioDest=audio.createMediaStreamDestination();
    if(plan.parts.some(p=>p.muteSource)){
      sourceGain=audio.createGain();sourceGain.gain.value=plan.parts[0]?.muteSource?0:1;
      audioSource.connect(sourceGain);sourceGain.connect(audioDest);
    }else audioSource.connect(audioDest);
    if(layerVideo){
      layerGain=audio.createGain();layerGain.gain.value=plan.parts[0]?.layer&&!plan.parts[0].layer.muteSource?1:0;
      audio.createMediaElementSource(layerVideo).connect(layerGain);layerGain.connect(audioDest);
    }
    if(plan.audioParts?.length){
      if(!audioLoader)throw Error("Источники отдельных звуковых клипов недоступны");
      const allAudio=plan.audioParts;
      const aligned=cutAlignedStreamingAudioParts(allAudio,plan.duration,plan.parts.flatMap(p=>[p.timelineStart,p.timelineEnd]));
      const candidates=[...aligned,...allAudio.filter(p=>!aligned.includes(p)&&!p.reverse)];
      const cachedAudio=createSequentialAudioSourceCache(async id=>recoverSequentialAudioSource(
        await bounded(audioLoader(id),13500,"Звуковой клип не загрузился"),bounded));
      for(const candidate of candidates){
        if(soundtracks.length>=3)break;
        const original=await cachedAudio.load(candidate.mediaId);
        if(!shouldStreamSequentialAudio(original,audio.sampleRate))continue;
        const split=splitSequentialForAudio(plan,candidate);
        if(!split)continue;
        const element=document.createElement("audio"),url=URL.createObjectURL(original.blob);
        const track:{element:HTMLAudioElement;part:SequentialAudioPart;url:string;node:MediaElementAudioSourceNode|null}={element,part:candidate,url,node:null};
        soundtracks.push(track);
        element.preload="auto";element.style.cssText=video.style.cssText;document.body.appendChild(element);
        const metadata=new Promise<void>((resolve,reject)=>{element.onloadedmetadata=()=>resolve();element.onerror=()=>reject(Error("Длинный звук не декодируется."));});
        try{
          element.src=url;element.load();await bounded(metadata,6500,"Не получена длительность звуковой дорожки.");
          // Check tempo support before committing any internal video cuts.
          // Native bounded PCM can recover on older WebViews; speed 1
          // needs no pitch transformation and is always eligible here.
          if(!configureEditorMediaPitch(element,candidate.speed??1))throw Error("Сохранение высоты звука недоступно.");
          element.playbackRate=candidate.speed??1;
          if(Math.abs(element.playbackRate-(candidate.speed??1))>.001)throw Error("Скорость звука недоступна.");
          if(!Number.isFinite(element.duration)||element.duration+.12<candidate.out||Math.abs(element.duration-original.duration)>.25)throw Error("Длительность звука не совпадает с исходником.");
          track.node=audio.createMediaElementSource(element);track.node.connect(audioDest);
        }catch(error){
          // No timeline cut is committed yet. Retire the failed HTML decoder
          // and let the existing bounded native PCM planner handle this clip.
          if(!nativeAudio||stopped||signal.aborted||pendingWork.signal.aborted||
             !nativeWindowedAudioFallbackAllowed(original,audio.sampleRate))throw error;
          element.onloadedmetadata=null;element.onerror=null;
          track.node?.disconnect();track.node=null;
          element.pause();element.removeAttribute("src");element.load();element.remove();
          URL.revokeObjectURL(url);soundtracks.pop();
          continue;
        }
        element.onloadedmetadata=null;
        sourceIndices=split.indices.map(index=>sourceIndices[index]!);
        plan=split.plan;
      }
      const streamed=new Set(soundtracks.map(track=>track.part));
      const pcmParts=allAudio.filter(part=>!streamed.has(part));
      const cachedLoad:SequentialAudioLoader=cachedAudio.load;
      const wav=await prepareWindowedWavSources(pcmParts,cachedLoad,bounded,nativeAudio,audio.sampleRate);
      wavSources=wav.windowed;
      preparedAudio=await prepareSequentialAudio(wav.remaining,cachedLoad,audio,bounded,nativeAudio);
      cachedAudio.clear();
      if(wavSources.length){
        const remainingPcm=MAX_SEQUENTIAL_PCM_BYTES-preparedAudioBytes(preparedAudio);
        const split=splitSequentialForWav(plan,wavSources.map(row=>row.part),(start,end)=>windowedPcmIntervalBytes(wavSources,start,end)<=remainingPcm);
        sourceIndices=split.indices.map(index=>sourceIndices[index]!);plan=split.plan;
      }
      // loadPart uses the original source indices for each internal cut.
      await prepareCurrentWav();
    }
    await bounded(audio.resume(),3500,"Аудиосистема недоступна.");
    if(audio.state!=="running")throw Error("Аудиосистема недоступна.");
    stream=canvas.captureStream(encoding.fps);
    for(const t of audioDest.stream.getAudioTracks())stream.addTrack(t);
    if(!stream.getAudioTracks().length||!stream.getVideoTracks().length)
      throw Error("Энкодер не создал аудио- и видеодорожки.");
    recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:output.bitrate,...(encoding.audioBitrate!==undefined?{audioBitsPerSecond:encoding.audioBitrate}:{})});
    const blobs:Blob[]=[];let recordedBytes=0;
    const finished=new Promise<Blob>((resolve,reject)=>{
      rejectFinish=reject;
      recorder!.ondataavailable=e=>{if(stopped||!e.data.size)return;recordedBytes+=e.data.size;if(recordedBytes>byteLimit){stop("Превышен безопасный объём файла 2K/4K.");return;}blobs.push(e.data);};
      recorder!.onerror=()=>reject(Error("Ошибка MediaRecorder"));
      recorder!.onstop=()=>{
        if(stopped||!completed){reject(Error("Склейка не завершилась"));return;}
        const result=new Blob(blobs,{type:container.type});
        result.size>=1024?resolve(result):reject(Error("Видеофайл получился пустым"));
      };
    });
    // Observe early recorder errors even while video.play is pending.
    void finished.catch(()=>undefined);
    video.onended=()=>{
      if(switching||completed||stopped)return;
      const current=plan.parts[partIndex];
      if(current&&reachedExportTrimEnd(video.currentTime,current.segment.out,current.segment.speed)){
        // Old WebView may send ended BEFORE the next RAF gets scheduled.
        finishCurrentPart();
      }else stop("Клип завершился раньше выбранной точки склейки");
    };
    await playCurrent("Не удалось начать первый клип");
    recorder.start(1000);
    scheduleCurrentAudio();
    frame=requestAnimationFrame(draw);
    watchdog=setTimeout(()=>stop("Локальная склейка превысила ограничение времени"),
      plan.duration*1700+plan.parts.length*22000+plan.parts.filter(p=>p.layer).length*32000+15000);
    const blob=await finished;
    await bounded(verifyEditorOutputContainer(blob,mime,recorder.mimeType,pendingWork.signal),3500,"Проверка контейнера не завершена.");
    if(stopped||signal.aborted)throw Error("Склейка отменена");
    progressOnce(100);
    return {blob,filename:`multicam-joined-${Date.now()}.${container.extension}`};
  }finally{
    releaseExportColor(ctx);
    stopped=true;
    pendingWork.abort();
    stopSequentialAudio(scheduled);scheduled=[];preparedAudio=[];blockAudio=[];wavSources=[];nativeAudio?.close();
    if(watchdog!==null)clearTimeout(watchdog);
    cancelAnimationFrame(frame);
    signal.removeEventListener("abort",abort);
    document.removeEventListener("visibilitychange",hidden);
    window.removeEventListener("pagehide",abort);
    try{video.pause();if(recorder&&recorder.state!=="inactive")recorder.stop();}catch{/*cleanup*/}
    stream?.getTracks().forEach(t=>t.stop());
    audioDest?.stream.getTracks().forEach(t=>t.stop());
    video.onended=null;video.onloadedmetadata=null;video.onseeked=null;video.onloadeddata=null;video.oncanplay=null;video.onerror=null;
    video.removeAttribute("src");video.load();video.remove();
    if(currentUrl)URL.revokeObjectURL(currentUrl);
    currentOriginal=null;layerOriginal=null;
    if(layerVideo){layerVideo.pause();layerVideo.onloadedmetadata=null;layerVideo.onseeked=null;layerVideo.onloadeddata=null;layerVideo.oncanplay=null;layerVideo.onerror=null;layerVideo.removeAttribute("src");layerVideo.load();layerVideo.remove();}
    if(layerUrl)URL.revokeObjectURL(layerUrl);
    for(const {element,node,url} of soundtracks){
      try{element.pause();element.onloadedmetadata=null;element.onseeked=null;element.oncanplay=null;element.onerror=null;element.removeAttribute("src");element.load();element.remove();}catch{/* release all remaining tracks */}
      try{node?.disconnect();}catch{/* disconnected */}
      URL.revokeObjectURL(url);
    }
    soundtracks.length=0;
    if(audio)void audio.close().catch(()=>undefined);
  }
}
