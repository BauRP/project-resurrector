import { editorOutputContainer, verifyEditorOutputContainer } from "./editor-output-container";
import { validateExportColor, assertExportColorBudget, exportColorSource, releaseExportColor } from "./editor-render-color";
import type { EditorExportConfig } from "./editor-render-bridge";
import { shouldPaintExportFrame, makeExportProgressReporter } from "./editor-export-pacing";
import { isEditorDecodedFrameReady } from "./editor-export-decoded-frame";
import { awaitEditorExportStep } from "./editor-export-deadline";
import { canExportSegmentThrough, reachedExportTrimEnd, exportTrimStartAligned } from "./editor-export-source-duration";
/** Offline WebM video render of ONE source clip using the local Canvas/MediaRecorder
 * encoder and a real WebAudio track. Not a fake timer and not a full NLE.
 * Avoids silent loss of multi-layer video/audio, transitions and unsupported FX.
 */
export interface SimpleVideoSegment {
  kind: "video" | "audio"; mediaId: string; start: number; in: number; out: number;
  speed: number; reverse: boolean; opacity: number; scale: number; posX: number;
  look: string; crop?: {x:number;y:number;w:number;h:number}; color?: Partial<Record<string,number>>;
}
export interface SimpleOverlay {
  text:string; x:number; y:number; size:number; color:string; bg:boolean;
  font:string; start:number; end:number;
}
export interface SimpleRenderPlan {
  segment: SimpleVideoSegment;
  overlays: SimpleOverlay[];
  duration: number;
}
export function planSimpleVideoRender(
  items: readonly SimpleVideoSegment[], overlays: readonly SimpleOverlay[], transitions: number,
  muted:boolean, hidden:boolean,
): SimpleRenderPlan {
  const item=items[0];
  if(items.length!==1||!item||item.kind!=="video"||transitions!==0||muted||hidden)
    throw Error("WebM-рендер пока поддерживает одну видимую видеодорожку без переходов и отдельных аудиоклипов.");
  if(item.reverse||!Number.isFinite(item.speed)||item.speed<.25||item.speed>4)
    throw Error("Обратное воспроизведение или выбранная скорость не поддерживается WebM-рендером.");
  const duration=(item.out-item.in)/item.speed;
  if(![item.in,item.out,item.start,item.opacity,item.scale,item.posX].every(Number.isFinite)||
     item.start>.05||item.in<0||item.out<=item.in||duration<.2||duration>120||
     item.opacity<0||item.opacity>100||item.scale<1||item.scale>400)
    throw Error("Невозможно обработать выбранные границы клипа (лимит рендера 120 секунд).");
  validateExportColor(item.color);
  if(item.crop&&!([item.crop.x,item.crop.y,item.crop.w,item.crop.h].every(Number.isFinite)&&
      item.crop.w>0&&item.crop.h>0&&item.crop.x>=0&&item.crop.y>=0&&
      item.crop.x+item.crop.w<=100.01&&item.crop.y+item.crop.h<=100.01))
    throw Error("Недопустимая область обрезки кадра.");
  if(overlays.length>30||overlays.some(v=>!Number.isFinite(v.start)||!Number.isFinite(v.end)||
      v.end<=v.start||!Number.isFinite(v.x)||!Number.isFinite(v.y)||!Number.isFinite(v.size)||
      v.text.length>1000))
    throw Error("Слишком много наложений или недопустимые параметры титров.");
  if(item.look!=="Без цвета"&&!["Тёплый","Холодный","Ч/Б","Кино","Яркий","LOG → Rec709"].includes(item.look))
    throw Error("Выбранный цветовой эффект не поддерживается WebM-рендером.");
  return {segment:item,overlays:overlays.map(x=>({...x})),duration};
}
/** Actual output canvas sizes; never pretend source dimensions satisfy a
 * user's requested aspect. Limit GPU memory across fold/resume transitions.
 */
export function webmOutputSize(config: EditorExportConfig,windowed=false): {width:number;height:number;bitrate:number} {
  webmEncodingOptions(config,windowed);
  // Preserve existing SD/HD dimensions. UHD uses a bounded long edge
  // and even pixels; no automatic downgrade to a smaller canvas.
  const dims:Record<string,[number,number]>={
    "16:9":[1280,720],"9:16":[720,1280],"1:1":[720,720],"21:9":[1512,648],
    "4:3":[960,720],"4:5":[720,900],
  };
  const base=Object.prototype.hasOwnProperty.call(dims,config.aspect)?dims[config.aspect]:undefined;
  if(!base)throw Error("Неизвестное соотношение сторон для видеорендера.");
  const high=config.resolution==="2K"||config.resolution==="4K";
  const nominal=config.resolution==="4K"?3:config.resolution==="2K"?2:config.resolution==="1080p"?1.5:config.resolution==="360p"?.5:1;
  const factor=high?Math.min(nominal,(config.resolution==="4K"?3840:2560)/Math.max(...base)):nominal;
  const output=base.map(v=>Math.round(v*factor/2)*2);
  const maxBitrate=config.resolution==="4K"?24:config.resolution==="2K"?18:12;
  if(!Number.isFinite(config.bitrate) || config.bitrate<1.5 || config.bitrate>maxBitrate)
    throw Error("Выберите битрейт 1.5–"+maxBitrate+" Мбит/с для выбранного разрешения.");
  return {width:output[0]!,height:output[1]!,
    bitrate:Math.round(config.bitrate*1000000)};
}
/** Exact requested MediaRecorder/Canvas settings, no silent codec fallback.
 * The frame rate is a capture target, not a measured encoded-file FPS. */
export function webmEncodingOptions(config:EditorExportConfig,windowed=false):{mime:string;fps:number;audioBitrate?:number;sampleRate?:number}{
 const webm=["VP8","VP9"].includes(config.videoCodec)&&config.audioCodec==="Opus";
 const mp4=config.videoCodec==="H.264"&&config.audioCodec==="AAC";
 if((!webm&&!mp4)||!["360p","720p","1080p","2K","4K"].includes(config.resolution)||!["24","25","30","48","50","60"].includes(config.fps))
  throw Error("Выберите WebM VP8/VP9 + Opus либо MP4 H.264 + AAC, 360p/720p/1080p/2K/4K и 24–60 FPS.");
 const fps=Number(config.fps);
 if((config.resolution==="4K"||(!windowed&&["1080p","2K"].includes(config.resolution)))&&fps>30)throw Error("4K доступно до 30 FPS; Full HD и 2K при 48–60 FPS требуют оконного монтажа.");
 const rate=config.sampleRate===undefined?undefined:({"44.1kHz":44100,"48kHz":48000} as Record<string,number>)[config.sampleRate];
 if(config.sampleRate!==undefined&&(rate!==44100&&rate!==48000))throw Error("Для микшера WebM выберите 44.1 или 48 кГц.");
 if(config.audioBitrate!==undefined&&(!Number.isFinite(config.audioBitrate)||config.audioBitrate<64||config.audioBitrate>320))
  throw Error("Выберите аудиобитрейт 64–320 кбит/с.");
 return {mime:mp4?"video/mp4;codecs=avc1,mp4a.40.2":"video/webm;codecs="+config.videoCodec.toLowerCase()+",opus",fps,
  ...(rate!==undefined?{sampleRate:rate}:{}),
  ...(config.audioBitrate!==undefined?{audioBitrate:Math.round(config.audioBitrate*1000)}:{})};
}
export const MAX_HIGH_RES_EXPORT_BYTES=96*1024*1024;
/** Limit high-resolution jobs before acquiring decoders; actual recorder
 * chunks are independently bounded. Existing HD limits are unchanged. */
export function highResolutionExportLimit(config:EditorExportConfig,duration:number,hasOverlap:boolean):number{
 if(config.resolution!=="2K"&&config.resolution!=="4K")return Infinity;
 // The continuous 2K compositor already uses two bounded Full HD input
 // decoders. Permit their actual 2K output canvas with a shorter job cap.
 const maxSeconds=config.resolution==="4K"?30:hasOverlap?45:60;
 if((hasOverlap&&config.resolution==="4K")||!Number.isFinite(duration)||duration<=0||duration>maxSeconds||
    (config.bitrate+(config.audioBitrate??320)/1000)*1000000*duration/8>MAX_HIGH_RES_EXPORT_BYTES*.9)
  throw Error("2K: до 60 с на одном слое или 45 с на двух Full HD источниках; 4K: один слой до 30 с. Уменьшите длительность или битрейт.");
 return MAX_HIGH_RES_EXPORT_BYTES;
}
export const LOOK_FILTER:Record<string,string>={
  "Без цвета":"none","Тёплый":"sepia(.25) saturate(1.2)",
  "Холодный":"hue-rotate(190deg) saturate(.9)","Ч/Б":"grayscale(1) contrast(1.1)",
  "Кино":"contrast(1.15) saturate(.85) brightness(.95)",
  "Яркий":"saturate(1.5) contrast(1.05)",
  "LOG → Rec709":"contrast(1.35) saturate(1.3)",
};
/** Explicitly request pitch preservation for audible speed-edited video.
 * Older WebViews may expose a prefixed property or only their default
 * media behavior; do not manufacture a supported flag on those engines. */
export function configureEditorMediaPitch(media:{preservesPitch?:boolean;webkitPreservesPitch?:boolean},speed:number,audible=true):boolean{
 if(!audible||speed===1)return true;
 if("preservesPitch" in media){
  media.preservesPitch=true;
  if(media.preservesPitch!==true)throw Error("Сохранение высоты звука недоступно.");
 }else if("webkitPreservesPitch" in media){
  media.webkitPreservesPitch=true;
  if(media.webkitPreservesPitch!==true)throw Error("Сохранение высоты звука недоступно.");
 }else return false;
 return true;
}
export async function renderSimpleVideoWebm(
  plan:SimpleRenderPlan, source:Blob, config:EditorExportConfig,
  signal:AbortSignal, progress:(n:number)=>void, storedOriginalDuration?:number,
):Promise<{blob:Blob;filename:string}>{
  if(signal.aborted)throw Error("Экспорт отменён");
  const output=webmOutputSize(config),encoding=webmEncodingOptions(config);
  const container=editorOutputContainer(encoding.mime);
  const byteLimit=highResolutionExportLimit(config,plan.duration,false);
  assertExportColorBudget([plan.segment.color],output.width,output.height,encoding.fps);
  if(typeof MediaRecorder==="undefined"||typeof HTMLCanvasElement==="undefined"||
     !MediaRecorder.isTypeSupported(encoding.mime))
    throw Error("Устройство не поддерживает выбранную комбинацию кодеков.");
  if(typeof AudioContext==="undefined")
    throw Error("Устройство не поддерживает необходимый аудиомикшер.");
  const video=document.createElement("video");
  video.playsInline=true; video.preload="auto"; video.muted=false;
  video.style.cssText="position:fixed;left:-9999px;width:1px;height:1px;pointer-events:none";
  const url=URL.createObjectURL(source);video.src=url;
  let audio:AudioContext|null=null, recorder:MediaRecorder|null=null, stream:MediaStream|null=null;
  let colorOwner:CanvasRenderingContext2D|null=null;
  let raf=0, watchdog:ReturnType<typeof setTimeout>|undefined;
  let halted=false,ended=false;
  const pendingWork=new AbortController();
  const guarded=<T>(task:Promise<T>,millis:number,reason:string)=>
    awaitEditorExportStep(task,millis,pendingWork.signal,reason);
  let failRender:((error:Error)=>void)|null=null;
  const terminate=(reason:string)=>{
    if(halted)return;
    halted=true;
    pendingWork.abort();
    failRender?.(Error(reason));
    try{video.pause();if(recorder?.state!=="inactive")recorder?.stop();}
    catch{/* resources released in finally */}
  };
  const abort=()=>terminate("Экспорт отменён или приложение закрыто");
  signal.addEventListener("abort",abort,{once:true});
  const onHidden=()=>{if(document.hidden)abort();};
  document.addEventListener("visibilitychange",onHidden);
  // Android Activity recreation / WebView teardown can dispatch pagehide
  // without visibilitychange. Stop encoding before its surface is destroyed.
  window.addEventListener("pagehide",abort);
  try{
    if(!document.body)throw Error("Страница редактора недоступна");
    document.body.append(video);
    await guarded(new Promise<void>((resolve,reject)=>{
      video.onloadedmetadata=()=>resolve();
      video.onerror=()=>reject(Error("Не удалось открыть исходное видео"));
      video.load();
    }),5500,"Исходное видео не открылось");
    if(halted)throw Error("Экспорт прерван при открытии видео");
    if(!video.videoWidth||!video.videoHeight)throw Error("Видеодорожка не декодируется");
    if(!canExportSegmentThrough(video.duration,storedOriginalDuration,plan.segment.out))
      throw Error("Монтаж выходит за пределы исходного файла или длительность не подтверждена");
    if(plan.segment.in>0)
      await guarded(new Promise<void>((resolve,reject)=>{
        video.onseeked=()=>resolve();
        video.onerror=()=>reject(Error("Ошибка перемотки источника"));
        video.currentTime=plan.segment.in;
      }),4500,"Не удалось перемотать исходное видео");
    if(!exportTrimStartAligned(video.currentTime,plan.segment.in,plan.segment.speed))throw Error("Начало обрезки исходного видео не подтверждено.");
    if(!configureEditorMediaPitch(video,plan.segment.speed))throw Error("Сохранение высоты звука недоступно.");
    const w=output.width,h=output.height;
    const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext("2d",{alpha:false});
    if(!ctx||typeof canvas.captureStream!=="function")throw Error("Canvas-энкодер не поддерживается");
    colorOwner=ctx;
    audio=encoding.sampleRate===undefined?new AudioContext():new AudioContext({sampleRate:encoding.sampleRate});
    if(encoding.sampleRate!==undefined&&audio.sampleRate!==encoding.sampleRate)throw Error("Выбранная частота микшера недоступна.");
    const src=audio.createMediaElementSource(video);
    const dest=audio.createMediaStreamDestination();
    src.connect(dest); // do not connect to speakers
    await guarded(audio.resume(),3500,"Аудиокодировщик не запущен");
    if(audio.state!=="running")throw Error("Аудиокодировщик недоступен");
    stream=canvas.captureStream(encoding.fps);
    for(const track of dest.stream.getAudioTracks())stream.addTrack(track);
    if(!stream.getVideoTracks().length||!stream.getAudioTracks().length)
      throw Error("Не удалось создать видео- и звуковую дорожки");
    recorder=new MediaRecorder(stream,{mimeType:encoding.mime,
      videoBitsPerSecond:output.bitrate,...(encoding.audioBitrate!==undefined?{audioBitsPerSecond:encoding.audioBitrate}:{})});
    const pieces:Blob[]=[];let recordedBytes=0;
    const finished=new Promise<Blob>((resolve,reject)=>{
      failRender=reject;
      recorder!.ondataavailable=e=>{if(halted||!e.data.size)return;recordedBytes+=e.data.size;if(recordedBytes>byteLimit){terminate("Превышен безопасный объём файла 2K/4K.");return;}pieces.push(e.data);};
      recorder!.onerror=()=>reject(Error("Ошибка WebM-кодировщика"));
      recorder!.onstop=()=>{if(halted)reject(Error("Экспорт прерван"));
        else {const result=new Blob(pieces,{type:container.type});
          result.size>=1024?resolve(result):reject(Error("WebM-кодировщик вернул пустой файл"));}};
    });
    // MediaRecorder can reject before video.play() settles. Attach a handler
    // immediately without swallowing the later awaited rejection.
    void finished.catch(()=>undefined);
    let lastPaintMs=Number.NEGATIVE_INFINITY;
    const progressOnce=makeExportProgressReporter(progress);
    const draw=(nowMs:number)=>{
      if(halted||ended)return;
      const at=video.currentTime;
      const local=(at-plan.segment.in)/plan.segment.speed;
      // Keep the completion check outside the draw throttle: a slow emulator
      // must still stop its encoder exactly when the source trim ends.
      if(at>=plan.segment.out-.02){ended=true;try{recorder!.stop();}catch{/* onerror */}return;}
      // Bound Canvas work to the requested output cadence; the recorder
      // still determines the actual encoded frame rate.
      if(!shouldPaintExportFrame(nowMs,lastPaintMs,encoding.fps)){
        raf=requestAnimationFrame(draw);return;
      }
      if(!isEditorDecodedFrameReady(video)){
        // Media metadata is not a decoded frame. Wait for the decoder
        // without corrupting the encoder or permanently losing the RAF loop.
        raf=requestAnimationFrame(draw);return;
      }
      lastPaintMs=nowMs;
      ctx.save();
      try{
        ctx.fillStyle="#000";ctx.fillRect(0,0,w,h);
        ctx.filter=LOOK_FILTER[plan.segment.look]??"none";
        ctx.globalAlpha=plan.segment.opacity/100;
        const crop=plan.segment.crop??{x:0,y:0,w:100,h:100};
        const sx=video.videoWidth*crop.x/100,sy=video.videoHeight*crop.y/100;
        const sw=video.videoWidth*crop.w/100,sh=video.videoHeight*crop.h/100;
        const zoom=plan.segment.scale/100;
        const fill=Math.max(w/sw,h/sh)*zoom;
        const dw=sw*fill,dh=sh*fill;
        const colored=exportColorSource(ctx,video,plan.segment.color,sx,sy,sw,sh,w,h);
        ctx.drawImage(colored.source,colored.sx,colored.sy,colored.sw,colored.sh,
          (w-dw)/2+plan.segment.posX/100*w,(h-dh)/2,dw,dh);
      }catch(error){
        // Never strand the finished promise after Canvas/MediaCodec throws
        // during an animation frame (common with destroyed GPU surfaces).
        terminate("Декодер видео перестал отдавать кадры: "+String(error));
        return;
      }finally{
        ctx.restore();
      }
      for(const overlay of plan.overlays){
        if(local<overlay.start||local>=overlay.end)continue;
        ctx.save();const size=Math.max(8,Math.min(70,overlay.size));
        ctx.font=`bold ${size}px sans-serif`;ctx.textAlign="center";
        const x=w*overlay.x/100,y=h*overlay.y/100;
        const lines=overlay.text.split("\n").slice(0,6);
        lines.forEach((line,i)=>{
          const top=y+i*size*1.25;
          if(overlay.bg){ctx.fillStyle="rgba(0,0,0,0.7)";
            const width=ctx.measureText(line).width;
            ctx.fillRect(x-width/2-6,top-size,width+12,size*1.25);}
          ctx.fillStyle=/^#[\da-fA-F]{6}$/.test(overlay.color)?overlay.color:"#ffffff";
          ctx.fillText(line.slice(0,160),x,top);
        });ctx.restore();
      }
      progressOnce(Math.max(0,Math.min(95,Math.floor(local/plan.duration*95))));
      raf=requestAnimationFrame(draw);
    };
    video.onended=()=>{
      if(ended||halted)return;
      if(reachedExportTrimEnd(video.currentTime,plan.segment.out,plan.segment.speed)){
        // Do not report a false codec failure if ended beats the next RAF.
        ended=true;
        try{recorder!.stop();}
        catch{terminate("Не удалось завершить запись WebM");}
      }else terminate("Исходное видео закончилось раньше заданного конца монтажа");
    };
    recorder.start(1000);
    if(halted)throw Error("Экспорт отменён");
    video.playbackRate=plan.segment.speed;
    if(Math.abs(video.playbackRate-plan.segment.speed)>.001)throw Error("Скорость клипа не поддерживается.");
    await guarded(video.play(),4500,"WebView запретил воспроизведение для экспорта");
    raf=requestAnimationFrame(draw);
    watchdog=setTimeout(()=>terminate("Рендер превысил допустимое время и остановлен"),Math.ceil(plan.duration*1000*2+14000));
    const result=await finished;
    await guarded(verifyEditorOutputContainer(result,encoding.mime,recorder.mimeType,pendingWork.signal),3500,"Проверка контейнера не завершена.");
    if(signal.aborted)throw Error("Экспорт отменён");
    progressOnce(100);
    return {blob:result,filename:`multicam-render-${Date.now()}.${container.extension}`};
  }finally{
    halted=true;
    if(colorOwner)releaseExportColor(colorOwner);
    pendingWork.abort();
    if(watchdog!==undefined)clearTimeout(watchdog);
    cancelAnimationFrame(raf);signal.removeEventListener("abort",abort);
    document.removeEventListener("visibilitychange",onHidden);
    window.removeEventListener("pagehide",abort);
    video.onloadedmetadata=null;video.onseeked=null;video.onerror=null;
    try{if(recorder?.state!=="inactive")recorder?.stop();}catch{/* cleanup */}
    try{stream?.getTracks().forEach(t=>{try{t.stop();}catch{/* detached track */}});}catch{/* detached stream */}
    video.onended=null;
    try{video.pause();video.removeAttribute("src");video.load();}catch{/* detached decoder */}
    try{video.remove();}catch{/* Activity teardown */}
    try{URL.revokeObjectURL(url);}catch{/* released */}
    if(audio)try{void audio.close().catch(()=>undefined);}catch{/* audio already closed */}
  }
}
