import type {EditorExportConfig} from "./editor-render-bridge";
import {planSimpleVideoRender,webmOutputSize,webmEncodingOptions,type SimpleVideoSegment,type SimpleOverlay} from "./editor-webm-render";
import {paintSequentialFrame,planSequentialVideoRender,type SequentialPart,type SequentialTransition,type SequentialTransitionWindow} from "./editor-sequential-render";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {isEditorDecodedFrameReady} from "./editor-export-decoded-frame";
import {canExportSegmentThrough} from "./editor-export-source-duration";
import {editorOutputContainer,verifyEditorOutputContainer} from "./editor-output-container";
import {planSequentialAudio,prepareSequentialAudio,scheduleSequentialAudio,stopSequentialAudio,type SequentialAudioLoader} from "./editor-sequential-audio";
import {releaseExportColor,assertExportColorBudget} from "./editor-render-color";
import {makeExportProgressReporter} from "./editor-export-pacing";

export const REVERSE_FRAME_BUDGET=48*1024*1024;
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
 const output=webmOutputSize(config),encoding=webmEncodingOptions(config);
 const count=Math.ceil(validated.duration*encoding.fps);
 if(!["360p","720p"].includes(config.resolution)||encoding.fps>30||validated.duration>3||count*output.width*output.height*4>REVERSE_FRAME_BUDGET)
  throw Error("Для обратного видео выберите 360p или 720p, 24–30 FPS и короткий клип (до 3 с, в пределах 48 МиБ кадров).");
 assertExportColorBudget([hidden?undefined:item.color],output.width,output.height,encoding.fps);
 const muteSource=muted||separate.some(a=>a.mediaId===item.mediaId);
 const part:SequentialPart={segment:{...item},timelineStart:0,timelineEnd:validated.duration,muteSource,hideSource:hidden};
 const audioParts=planSequentialAudio(separate,mutedAudio,validated.duration);
 if(!muteSource)audioParts.unshift({mediaId:item.mediaId,start:0,in:item.in,out:item.out,speed:item.speed,reverse:true});
 return {part,parts:[part],transitions:[] as SequentialTransitionWindow[],overlays:validated.overlays,duration:validated.duration,output,encoding,count,audioParts};
}
export type ReverseVideoPlan=ReturnType<typeof planReverseVideo>;
/** A short contiguous mixed-direction timeline shares the same existing
 * decoded-frame budget, transition model, and original audio ownership. */
export function planReverseTimeline(items:readonly (SimpleVideoSegment&{track:number;id?:string})[],overlays:readonly SimpleOverlay[],transitions:readonly SequentialTransition[],muted:Record<string,boolean>,hidden:Record<string,boolean>,config:EditorExportConfig):ReverseVideoPlan{
 const ordered=items.filter(i=>i.kind==="video").sort((a,b)=>a.start-b.start||a.track-b.track);
 if(!ordered.length||!ordered.some(i=>i.reverse))throw Error("Нужен хотя бы один обратный видеоклип.");
 const base=planSequentialVideoRender(items.map(i=>i.kind==="video"?{...i,reverse:false}:i),overlays,transitions,muted,hidden,true);
 const output=webmOutputSize(config),encoding=webmEncodingOptions(config);
 const count=Math.ceil(base.duration*encoding.fps);
 if(!["360p","720p"].includes(config.resolution)||encoding.fps>30||base.duration>3||count*output.width*output.height*4>REVERSE_FRAME_BUDGET)
  throw Error("Обратный монтаж: 360p/720p, 24–30 FPS, до 3 с в пределах 48 МиБ кадров.");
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
 for(const p of parts)assertExportColorBudget([p.hideSource?undefined:p.segment.color,p.layer?.hideSource?undefined:p.layer?.segment.color],output.width,output.height,encoding.fps);
 for(const o of ordered)if(!muted[`v${o.track}`]&&!detached.has(o.mediaId))
  audioParts.push({mediaId:o.mediaId,start:o.start,in:o.in,out:o.out,speed:o.speed,...(o.reverse?{reverse:true}:{})});
 return {part:parts[0]!,parts,transitions:base.transitions??[],overlays:base.overlays,duration:base.duration,output,encoding,count,audioParts};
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
export async function renderReverseVideo(plan:ReverseVideoPlan,source:Blob,storedDuration:number|undefined,signal:AbortSignal,report:(n:number)=>void,audioLoader?:SequentialAudioLoader):Promise<{blob:Blob;filename:string}>{
 if(signal.aborted||document.hidden)throw Error("Экспорт отменён.");
 const {output,encoding,part}=plan,container=editorOutputContainer(encoding.mime);
 const decodedDurations=new Map<string,number>();
 if(typeof MediaRecorder==="undefined"||!MediaRecorder.isTypeSupported(encoding.mime)||typeof AudioContext==="undefined")
  throw Error("Кодировщик обратного видео недоступен.");
 if(!source.type.startsWith("video/")||source.size<1024)throw Error("Исходное видео недоступно.");
 const controller=new AbortController(),abort=()=>controller.abort(),hidden=()=>{if(document.hidden)abort();};
 const guard=<T>(p:Promise<T>,ms:number,msg:string)=>awaitEditorExportStep(p,ms,controller.signal,msg);
 const video=document.createElement("video"),canvas=document.createElement("canvas");
 canvas.width=output.width;canvas.height=output.height;
 const ctx=canvas.getContext("2d",{alpha:false});
 if(!ctx||typeof canvas.captureStream!=="function")throw Error("Canvas-энкодер недоступен.");
 const frames:ImageData[]=[];let audio:AudioContext|null=null,stream:MediaStream|null=null,recorder:MediaRecorder|null=null;
 let destination:MediaStreamAudioDestinationNode|null=null;
 let scheduled:AudioBufferSourceNode[]=[],raf=0,url:string|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 const progress=makeExportProgressReporter(report);
 signal.addEventListener("abort",abort,{once:true});
 window.addEventListener("pagehide",abort);document.addEventListener("visibilitychange",hidden);
 try{
  if(signal.aborted||document.hidden)abort();
  if(controller.signal.aborted)throw Error("Экспорт отменён.");
  timer=setTimeout(abort,65000);
  video.muted=true;video.playsInline=true;video.preload="auto";
  video.style.cssText="position:fixed;left:-9999px;top:0;width:1px;height:1px;pointer-events:none";
  document.body.appendChild(video);
  const samples=Array.from({length:plan.count},(_,index)=>({index,...reverseTimelineSample(plan,index)}));
  let captured=0;
  const totalLayers=samples.reduce((n,s)=>n+(!s.gap&&s.part.layer?2:1),0);
  // Empty timeline intervals are intentional black frames, with titles
  // and independently scheduled audio. No decoder is opened for a gap.
  for(const sample of samples.filter(s=>s.gap)){
   if(controller.signal.aborted)throw Error("Экспорт отменён.");
   paintSequentialFrame(ctx,video,{...plan.part,hideSource:true},plan.overlays,output.width,output.height,sample.time,[]);
   frames[sample.index]=ctx.getImageData(0,0,output.width,output.height);
   progress(45*++captured/totalLayers);
  }
  for(const interval of plan.parts)for(const current of [interval,...(interval.layer?[interval.layer]:[])]){
   const upper=current!==interval;
   const selected=samples.filter(s=>!s.gap&&s.part===interval).map(s=>({...s,sourceTime:upper?s.layerSourceTime!:s.sourceTime})).sort((a,b)=>a.sourceTime-b.sourceTime);
   if(!selected.length)continue;
   const original=current.segment.mediaId===part.segment.mediaId?{blob:source,duration:storedDuration}:
    await guard((async()=>{if(!audioLoader)throw Error("Источник видеоклипа недоступен.");return audioLoader(current.segment.mediaId);})(),13500,"Исходный клип не загрузился.");
   if(!original.blob.type.startsWith("video/")||original.blob.size<1024)throw Error("Исходный клип недоступен.");
   url=URL.createObjectURL(original.blob);
   await guard(new Promise<void>((resolve,reject)=>{
    video.onloadedmetadata=()=>resolve();video.onerror=()=>reject(Error("Исходное видео не декодируется."));
    video.src=url!;video.load();
   }),6500,"Исходное видео не открылось.");
   if(video.videoWidth*video.videoHeight>1920*1080||!video.videoWidth||!video.videoHeight||
      !canExportSegmentThrough(video.duration,original.duration,current.segment.out))
    throw Error("Для обратного видео нужен декодируемый источник до Full HD с известными границами.");
   decodedDurations.set(current.segment.mediaId,Number.isFinite(video.duration)&&video.duration>0?video.duration:original.duration??0);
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
    if(upper){
     const lower=frames[sample.index];if(!lower)throw Error("Нижний видеослой не декодирован.");
     ctx.putImageData(lower,0,0);
    }
    paintSequentialFrame(ctx,video,current,upper||!interval.layer?plan.overlays:[],output.width,output.height,sample.time,plan.transitions,!upper);
    frames[sample.index]=ctx.getImageData(0,0,output.width,output.height);
    progress(45*++captured/totalLayers);
   }
   video.onloadedmetadata=null;video.pause();video.removeAttribute("src");video.load();
   URL.revokeObjectURL(url);url=undefined;
  }
  if(captured!==totalLayers||frames.length!==plan.count)throw Error("Не все кадры монтажного проекта получены.");
  video.remove();
  releaseExportColor(ctx);
  audio=encoding.sampleRate===undefined?new AudioContext():new AudioContext({sampleRate:encoding.sampleRate});
  if(encoding.sampleRate!==undefined&&audio.sampleRate!==encoding.sampleRate)throw Error("Частота аудиомикшера недоступна.");
  destination=audio.createMediaStreamDestination();
  const sourceDuration=decodedDurations.get(part.segment.mediaId)??storedDuration??0;
  const prepared=await prepareSequentialAudio(plan.audioParts,async mediaId=>{
   if(mediaId===part.segment.mediaId)return {blob:source,duration:sourceDuration};
   if(!audioLoader)throw Error("Источник отдельного звукового клипа недоступен.");
   const original=await audioLoader(mediaId);
   return {...original,duration:decodedDurations.get(mediaId)??original.duration};
  },audio,guard);
  await guard(audio.resume(),3500,"Аудиомикшер не запущен.");
  if(audio.state!=="running")throw Error("Аудиомикшер недоступен.");
  ctx.putImageData(frames[0]!,0,0);
  stream=canvas.captureStream(encoding.fps);
  for(const track of destination.stream.getAudioTracks())stream.addTrack(track);
  if(!stream.getVideoTracks().length||!stream.getAudioTracks().length)throw Error("Не созданы дорожки экспорта.");
  recorder=new MediaRecorder(stream,{mimeType:encoding.mime,videoBitsPerSecond:output.bitrate,...(encoding.audioBitrate!==undefined?{audioBitsPerSecond:encoding.audioBitrate}:{})});
  const chunks:Blob[]=[];let bytes=0,completed=false;
  const finished=new Promise<Blob>((resolve,reject)=>{
   recorder!.ondataavailable=e=>{if(controller.signal.aborted||!e.data.size)return;bytes+=e.data.size;if(bytes>32*1024*1024){abort();return;}chunks.push(e.data);};
   recorder!.onerror=()=>reject(Error("Ошибка кодировщика обратного видео."));
   recorder!.onstop=()=>completed&&!controller.signal.aborted?resolve(new Blob(chunks,{type:container.type})):reject(Error("Обратный экспорт прерван."));
  });
  void finished.catch(()=>undefined);
  recorder.start(500);
  const anchor=audio.currentTime;
  scheduled=scheduleSequentialAudio(prepared,audio,destination,0,plan.duration);
  let last=0;
  const draw=()=>{
   if(controller.signal.aborted)return;
   const elapsed=audio!.currentTime-anchor;
   if(elapsed>=plan.duration){completed=true;try{recorder!.stop();}catch{abort();}return;}
   const index=Math.min(plan.count-1,Math.max(0,Math.floor(elapsed*encoding.fps)));
   if(index-last>3){abort();return;}
   if(index!==last){try{ctx.putImageData(frames[index]!,0,0);last=index;}catch{abort();return;}}
   progress(45+50*elapsed/plan.duration);raf=requestAnimationFrame(draw);
  };
  raf=requestAnimationFrame(draw);
  const blob=await guard(finished,Math.ceil(plan.duration*1000+10000),"Обратный экспорт не завершён.");
  await verifyEditorOutputContainer(blob,encoding.mime,recorder.mimeType,controller.signal);
  if(controller.signal.aborted)throw Error("Экспорт отменён.");
  progress(100);return {blob,filename:`multicam-reverse-${Date.now()}.${container.extension}`};
 }finally{
  abort();if(timer!==undefined)clearTimeout(timer);cancelAnimationFrame(raf);
  signal.removeEventListener("abort",abort);window.removeEventListener("pagehide",abort);document.removeEventListener("visibilitychange",hidden);
  stopSequentialAudio(scheduled);scheduled=[];frames.length=0;releaseExportColor(ctx);
  try{if(recorder&&recorder.state!=="inactive")recorder.stop();}catch{/* cleanup */}
  stream?.getTracks().forEach(t=>t.stop());
  destination?.stream.getTracks().forEach(t=>t.stop());
  video.onloadedmetadata=null;video.onseeked=null;video.onloadeddata=null;video.oncanplay=null;video.onerror=null;
  try{video.pause();video.removeAttribute("src");video.load();video.remove();}catch{/* cleanup */}
  if(url)URL.revokeObjectURL(url);
  if(audio)try{void audio.close().catch(()=>undefined);}catch{/* cleanup */}
  canvas.width=1;canvas.height=1;
 }
}
