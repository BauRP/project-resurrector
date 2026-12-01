import {useEffect,useRef,useState} from "react";
import {readPersistedClip} from "@/lib/clip-persistence";
import {awaitEditorExportStep} from "@/lib/editor-export-deadline";
import {loadReversePreview,reversePreviewOffset} from "@/lib/editor-reverse-preview";
import {syncEditorAudioElement} from "@/lib/editor-audio-sync";
interface Props{
 clipId:string;mediaId:string;sourceKey:string;sourceDuration:number;start:number;inPoint:number;outPoint:number;speed:number;time:number;playing:boolean;
 onStatus:(id:string,message:string)=>void;
}
/** Mounted only near the playhead and bounded by the editor's three-clip
 * limit. The WAV is temporary and never replaces an original project file. */
export function ReverseAudioPreview({clipId,mediaId,sourceKey,sourceDuration,start,inPoint,outPoint,speed,time,playing,onStatus}:Props){
 const ref=useRef<HTMLAudioElement>(null);
 const [ready,setReady]=useState<{key:string;url:string;duration:number}|null>(null);
 const key=JSON.stringify([mediaId,sourceKey,sourceDuration]);
 useEffect(()=>{
  const ctrl=new AbortController();let url:string|undefined;
  setReady(null);onStatus(clipId,"Подготовка обратного звука…");
  void (async()=>{
   try{
    const source=await awaitEditorExportStep(readPersistedClip(mediaId),10000,ctrl.signal,"Исходный звук не загрузился.");
    const result=await loadReversePreview(source.blob,source.duration??sourceDuration,ctrl.signal);
    if(ctrl.signal.aborted)return;
    url=URL.createObjectURL(result.blob);
    setReady({key,url,duration:result.duration});onStatus(clipId,"Обратный звук готов к предпросмотру.");
   }catch(error){if(!ctrl.signal.aborted)onStatus(clipId,error instanceof Error?error.message:"Обратный предпросмотр недоступен.");}
  })();
  return()=>{ctrl.abort();if(url)URL.revokeObjectURL(url);};
 },[key,clipId,mediaId,sourceDuration,onStatus]);
 const current=ready?.key===key?ready:null;
 useEffect(()=>{
  const el=ref.current;if(!el||!current)return;
  el.preservesPitch=false;
  const elapsed=time-start;
  const offset=reversePreviewOffset(current.duration,outPoint,elapsed,speed);
  const inRange=elapsed>=0&&elapsed<(outPoint-inPoint)/speed;
  syncEditorAudioElement(el,offset??0,speed,playing&&inRange&&offset!==null&&!document.hidden);
 },[current,time,start,inPoint,outPoint,speed,playing]);
 useEffect(()=>{
  const el=ref.current;
  const pause=()=>{if(el)syncEditorAudioElement(el,0,1,false);};
  const hidden=()=>{if(document.hidden)pause();};
  document.addEventListener("visibilitychange",hidden);window.addEventListener("pagehide",pause);
  return()=>{pause();document.removeEventListener("visibilitychange",hidden);window.removeEventListener("pagehide",pause);};
 },[current]);
 return <audio key={key} ref={ref} src={current?.url} preload="metadata" className="hidden" onError={()=>{if(current)onStatus(clipId,"Декодер обратного предпросмотра недоступен.");}}/>;
}
