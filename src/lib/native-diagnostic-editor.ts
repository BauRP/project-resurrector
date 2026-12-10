import { Capacitor } from "@capacitor/core";
import {awaitEditorExportStep} from "./editor-export-deadline";
import { nativeCapture, type NativeCaptureStatus, type NativeDiagnosticEditorSource } from "./native-capture";
import { nativeRecordedModeEvidence } from "./native-recorded-mode-evidence";
import { saveRecordedClip, readPersistedClip, readOptionalPersistedClip, sampledClipBytesMatch, type RecordedClip } from "./clip-persistence";
import { verifyDecodedVideoBlob, type DecodedVideoEvidence } from "./clip-playback";
import { MAX_DIAGNOSTIC_EDITOR_BYTES, EDITOR_OBSERVATION_KEY, validObservation, readDiagnosticEditorObservations, compatibleDiagnosticSourceDuration, type DiagnosticEditorObservation } from "./diagnostic-media-observations";
export { MAX_DIAGNOSTIC_EDITOR_BYTES, readDiagnosticEditorObservations, type DiagnosticEditorObservation } from "./diagnostic-media-observations";
export function eligibleDiagnosticEditorClip(s:NativeCaptureStatus|null):boolean{
 return !!s&&s.state==="saved"&&s.diagnosticClip===true&&s.captureServiceActive===false&&
 Number.isSafeInteger(s.captureId)&&(s.captureId??0)>0&&Number.isSafeInteger(s.savedBytes)&&
 s.savedBytes>=1024&&s.savedBytes<=MAX_DIAGNOSTIC_EDITOR_BYTES&&
 nativeRecordedModeEvidence(s,Date.now())?.state==="recorded";
}
export function validDiagnosticEditorSource(s:NativeCaptureStatus,source:NativeDiagnosticEditorSource):boolean{
 return eligibleDiagnosticEditorClip(s)&&source.captureId===s.captureId&&source.bytes===s.savedBytes&&
 typeof source.path==="string"&&/^\/[^\r\n]+\/native-video\/[^/\r\n]+\.mp4$/.test(source.path)&&
 !source.path.split("/").some(p=>p===".."||p===".");
}
/** Duration from the actual finalized Android MP4, not the requested
 * recording length. Only an eligible completely traversed file qualifies. */
function measuredNativeDiagnosticDuration(status:NativeCaptureStatus):number|undefined{
 const seconds=(status.mp4DurationMs??0)/1000;
 return eligibleDiagnosticEditorClip(status)&&Number.isSafeInteger(status.mp4DurationMs)&&seconds>=.5&&seconds<=10&&
   status.mp4TimelineCompleted===true&&Number.isSafeInteger(status.mp4TimelineSamples)&&
   (status.mp4TimelineSamples??0)>=2?seconds:undefined;
}
function persistObservation(row:DiagnosticEditorObservation):DiagnosticEditorObservation{
 if(!validObservation(row))throw Error("Некорректные результаты редактора");
 const rows=readDiagnosticEditorObservations();
 const prior=rows.find(r=>r.captureId===row.captureId);
 if(prior&&(prior.cameraId!==row.cameraId||prior.width!==row.width||prior.height!==row.height||
   prior.fps!==row.fps||prior.bytes!==row.bytes||prior.decodedWidth!==row.decodedWidth||
   prior.decodedHeight!==row.decodedHeight||!compatibleDiagnosticSourceDuration(prior.durationSeconds,row.durationSeconds)))throw Error("Сохранённая диагностика относится к другому исходному клипу");
 // Re-import of the same confirmed original must preserve its original
 // chronology. A later first-frame check cannot erase earlier seek proof.
 const merged:DiagnosticEditorObservation=prior?{...row,
   checkedAt:Math.min(prior.checkedAt,row.checkedAt),
   durationSeconds:prior.durationSeconds??row.durationSeconds,
   ...((prior.verifiedSeekFrames!==undefined||row.verifiedSeekFrames!==undefined)?
     {verifiedSeekFrames:Math.max(prior.verifiedSeekFrames??0,row.verifiedSeekFrames??0)}:{})
 }:row;
 localStorage.setItem(EDITOR_OBSERVATION_KEY,JSON.stringify([...rows.filter(r=>r.captureId!==row.captureId),merged].slice(-64)));
 return merged;
}
const ensureActive=(signal:AbortSignal)=>{if(signal.aborted)throw Error("Проверка редактора отменена");};
export async function importDiagnosticEditorClip(
 status:NativeCaptureStatus,signal:AbortSignal,
 dependencies:{
 source:(captureId:number)=>Promise<NativeDiagnosticEditorSource>;
 load:(source:NativeDiagnosticEditorSource,signal:AbortSignal)=>Promise<Blob>;
 save:(clip:RecordedClip)=>Promise<void>;
 read:(id:string)=>Promise<RecordedClip>;
 decode:(blob:Blob,signal:AbortSignal,knownDuration?:number)=>Promise<DecodedVideoEvidence>;
 }={
 source:captureId=>nativeCapture.diagnosticEditorSource({captureId}),
 load:async(source,signal)=>{
  const response=await fetch(Capacitor.convertFileSrc(source.path),{signal});
  if(!response.ok)throw Error("Локальный MP4 не прочитан");
  const blob=await response.blob();
  return blob.type==="video/mp4"?blob:blob.slice(0,blob.size,"video/mp4");
 },
 save:saveRecordedClip,read:readPersistedClip,decode:(blob,signal,knownDuration)=>verifyDecodedVideoBlob(blob,signal,8500,true,knownDuration),
 }):Promise<DiagnosticEditorObservation>{
 if(!eligibleDiagnosticEditorClip(status))throw Error("Диагностический MP4 не подтверждён");
 ensureActive(signal);
 const captureId=status.captureId!;
 const wait=<T>(task:Promise<T>,ms:number,message:string)=>awaitEditorExportStep(task,ms,signal,message).catch(error=>{ensureActive(signal);throw error;});
 const source=await wait(dependencies.source(captureId),8000,"Android не подтвердил источник MP4");
 ensureActive(signal);
 if(!validDiagnosticEditorSource(status,source))throw Error("Источник записи изменился");
 const blob=await wait(dependencies.load(source,signal),13500,"Исходный MP4 не загрузился");
 ensureActive(signal);
 if(blob.size!==source.bytes||blob.type!=="video/mp4")throw Error("Размер или тип MP4 не совпал");
 const id="native-diagnostic-"+captureId;
 const duration=(status.mp4DurationMs??0)/1000;
 const clip:RecordedClip & {kind:"video";name:string}={
 id,createdAt:Date.now(),camera:1,cameraDeviceId:status.cameraId!,mode:"diagnostic",profile:"Camera2",
 playbackRate:1,blob,kind:"video",name:"Диагностика Camera2 "+captureId+".mp4",
 ...(Number.isFinite(duration)&&duration>0?{duration}:{})
 };
 // Add only. If an earlier write already committed, read and compare it.
 // Never overwrite an existing user clip, even after a timeout.
 try{await wait(dependencies.save(clip),13500,"Сохранение MP4 не подтверждено");}catch{ensureActive(signal);/* the read-back determines the outcome */}
 ensureActive(signal);
 const stored=await wait(dependencies.read(id),13500,"Сохранённый MP4 не загрузился");
 ensureActive(signal);
 if(stored.id!==id||stored.mode!=="diagnostic"||stored.profile!=="Camera2"||
    stored.cameraDeviceId!==status.cameraId||stored.blob.size!==blob.size||stored.blob.type!==blob.type||
    !await wait(sampledClipBytesMatch(blob,stored.blob),8000,"Медиатека не подтвердила исходные байты"))throw Error("Медиатека не подтвердила исходные байты");
 ensureActive(signal);
 // Android measured the finalized MP4 itself, not the requested capture
 // length. Use that measurement only for a fully traversed saved timeline
 // after exact source identity and byte read-back have been checked.
 const nativeDuration=measuredNativeDiagnosticDuration(status);
 const prior=readDiagnosticEditorObservations().find(row=>row.captureId===captureId);
 if(prior&&(prior.cameraId!==status.cameraId||prior.width!==status.width||prior.height!==status.height||
    prior.fps!==status.fps||prior.bytes!==source.bytes||
    (nativeDuration!==undefined&&!compatibleDiagnosticSourceDuration(prior.durationSeconds,nativeDuration))))
   throw Error("Сохранённая диагностика относится к другому исходному клипу");
 const previousDuration=prior?.durationSeconds;
 const knownDuration=nativeDuration??(previousDuration!==undefined&&previousDuration!==null&&
   previousDuration>=.5&&previousDuration<=10?previousDuration:undefined);
 const decoded=await wait(knownDuration===undefined?dependencies.decode(stored.blob,signal):
   dependencies.decode(stored.blob,signal,knownDuration),20000,"Первый кадр редактора не подтверждён");
 ensureActive(signal);
 if(decoded.verifiedFirstFrame!==true||!Number.isSafeInteger(decoded.width)||decoded.width<=0||
 !Number.isSafeInteger(decoded.height)||decoded.height<=0)throw Error("Первый кадр редактора не подтверждён");
 if(nativeDuration!==undefined&&decoded.durationSeconds!==null&&
   (!Number.isFinite(decoded.durationSeconds)||decoded.durationSeconds<=0||
    !compatibleDiagnosticSourceDuration(nativeDuration,decoded.durationSeconds)))
   throw Error("Длительность MP4 не соответствует измерению Android");
 const measured=decoded.durationSeconds??knownDuration??null;
 const seekFrames=measured===null?0:
   decoded.durationSeconds===null&&decoded.sampledDurationSeconds!==knownDuration?0:
   decoded.sampledDurationSeconds!==undefined&&(!Number.isFinite(decoded.sampledDurationSeconds)||
     Math.abs(decoded.sampledDurationSeconds-measured)>.25)?0:decoded.verifiedSeekFrames;
 const row:DiagnosticEditorObservation={captureId,cameraId:status.cameraId!,width:status.width!,height:status.height!,fps:status.fps!,bytes:source.bytes,
 decodedWidth:decoded.width,decodedHeight:decoded.height,durationSeconds:measured,checkedAt:Date.now(),
 ...(seekFrames!==undefined?{verifiedSeekFrames:seekFrames}:{})};
 return persistObservation(row);
}


/** Re-decode an already imported diagnostic original. The caller must
 * authorize this action and correlate the earlier observation with the native
 * journal. No native camera, fetch, or library write is needed here. */
/** Resume only the exact previously imported native original. An absent
 * library copy can be imported again; an existing conflicting copy is
 * never replaced. A confirmed observation needs no second full decode. */
export async function resumeDiagnosticEditorClip(status:NativeCaptureStatus,signal:AbortSignal,requireThreePositions=false,
 deps:{observations:()=>DiagnosticEditorObservation[];read:(id:string)=>Promise<RecordedClip>;importClip:(status:NativeCaptureStatus,signal:AbortSignal)=>Promise<DiagnosticEditorObservation>;refresh:(row:DiagnosticEditorObservation,signal:AbortSignal,three:boolean)=>Promise<DiagnosticEditorObservation>}={
 observations:readDiagnosticEditorObservations,read:readPersistedClip,importClip:importDiagnosticEditorClip,
 refresh:(row,signal,three)=>refreshArchivedDiagnosticEditor(row,signal,undefined,three)
 }):Promise<DiagnosticEditorObservation>{
 ensureActive(signal);
 if(!eligibleDiagnosticEditorClip(status))throw Error("Диагностический MP4 не подтверждён");
 const nativeDuration=measuredNativeDiagnosticDuration(status);
 const matchesStatus=(row:DiagnosticEditorObservation)=>validObservation(row)&&
   row.captureId===status.captureId&&row.cameraId===status.cameraId&&row.width===status.width&&
   row.height===status.height&&row.fps===status.fps&&row.bytes===status.savedBytes&&
   (nativeDuration===undefined||compatibleDiagnosticSourceDuration(row.durationSeconds,nativeDuration));
 const matchesPrior=(row:DiagnosticEditorObservation,prior:DiagnosticEditorObservation)=>
   row.checkedAt===prior.checkedAt&&row.decodedWidth===prior.decodedWidth&&row.decodedHeight===prior.decodedHeight&&
   (prior.durationSeconds===null||row.durationSeconds===prior.durationSeconds);
 const complete=async(row:DiagnosticEditorObservation,prior?:DiagnosticEditorObservation)=>{
   ensureActive(signal);
   if(!matchesStatus(row)||(prior&&!matchesPrior(row,prior)))throw Error("Сохранённая диагностика относится к другому исходному клипу");
   const result=row.durationSeconds===null||(requireThreePositions&&row.verifiedSeekFrames!==2)?
     await deps.refresh(row,signal,requireThreePositions):row;
   ensureActive(signal);
   if(!matchesStatus(result)||!matchesPrior(result,row)||result.durationSeconds===null||
      result.durationSeconds<.5||result.durationSeconds>10||(requireThreePositions&&result.verifiedSeekFrames!==2))
     throw Error("Результат редактора изменился или не подтверждена требуемая стадия MP4");
   return result;
 };
 const prior=deps.observations().find(x=>x.captureId===status.captureId);
 if(!prior)return complete(await deps.importClip(status,signal));
 if(!matchesStatus(prior))throw Error("Сохранённая диагностика относится к другому исходному клипу");
 const clip=await awaitEditorExportStep(readOptionalPersistedClip("native-diagnostic-"+prior.captureId,deps.read),13500,signal,"Сохранённый MP4 не загрузился");
 ensureActive(signal);
 if(!clip)return complete(await deps.importClip(status,signal),prior);
 if(clip.id!=="native-diagnostic-"+prior.captureId||clip.mode!=="diagnostic"||clip.profile!=="Camera2"||clip.cameraDeviceId!==prior.cameraId||clip.blob.type!=="video/mp4"||clip.blob.size!==prior.bytes)throw Error("Исходный диагностический клип изменён");
 // An old editor observation may lack duration while the exact original
 // Android journal now has a measured value. Re-open native bytes through
 // the existing add-only/readback importer, never record the camera again.
 if(prior.durationSeconds===null&&nativeDuration!==undefined)
   return complete(await deps.importClip(status,signal),prior);
 return complete(prior);
}
export async function refreshArchivedDiagnosticEditor(
 prior:DiagnosticEditorObservation,signal:AbortSignal,
 deps:{read:(id:string)=>Promise<RecordedClip>;decode:(blob:Blob,signal:AbortSignal,knownDuration?:number)=>Promise<DecodedVideoEvidence>}={
 read:readPersistedClip,decode:(blob,signal,knownDuration)=>verifyDecodedVideoBlob(blob,signal,8500,true,knownDuration),
 },requireThreePositions=true):Promise<DiagnosticEditorObservation>{
 ensureActive(signal);
 if(!validObservation(prior))throw Error("Некорректная сохранённая диагностика");
 const id="native-diagnostic-"+prior.captureId;
 const clip=await awaitEditorExportStep(deps.read(id),13500,signal,"Архивный MP4 не загрузился").catch(error=>{ensureActive(signal);throw error;});
 ensureActive(signal);
 if(clip.id!==id||clip.mode!=="diagnostic"||clip.profile!=="Camera2"||
   clip.cameraDeviceId!==prior.cameraId||clip.blob.type!=="video/mp4"||clip.blob.size!==prior.bytes)
   throw Error("Исходный диагностический клип изменён");
 const failure=requireThreePositions?"Три позиции сохранённого MP4 не подтверждены":"Длительность сохранённого MP4 не подтверждена";
 const decoded=await awaitEditorExportStep(deps.decode(clip.blob,signal,prior.durationSeconds??undefined),20000,signal,failure).catch(error=>{ensureActive(signal);throw error;});
 ensureActive(signal);
 const measured=decoded.durationSeconds;
 const duration=prior.durationSeconds??measured;
 const durationMatches=duration!==null&&Number.isFinite(duration)&&duration>=.5&&duration<=10&&
   (measured===null?prior.durationSeconds!==null&&decoded.sampledDurationSeconds===prior.durationSeconds:
    Number.isFinite(measured)&&measured>=.5&&measured<=10&&compatibleDiagnosticSourceDuration(prior.durationSeconds,measured));
 const positionsMatch=decoded.sampledDurationSeconds===undefined||
   (duration!==null&&Number.isFinite(decoded.sampledDurationSeconds)&&Math.abs(decoded.sampledDurationSeconds-duration)<=.25);
 if(decoded.verifiedFirstFrame!==true||
   decoded.width!==prior.decodedWidth||decoded.height!==prior.decodedHeight||!durationMatches||!positionsMatch)
   throw Error(failure);
 // A previously unknown duration is useful independent evidence even
 // when the requested seek pass is incomplete. For an already known
 // duration, an unsuccessful seek must not replace existing evidence.
 const incomplete=requireThreePositions&&decoded.verifiedSeekFrames!==2;
 if(incomplete&&prior.durationSeconds!==null)throw Error(failure);
 const row:DiagnosticEditorObservation={...prior,durationSeconds:duration,
   ...((decoded.verifiedSeekFrames!==undefined||prior.verifiedSeekFrames!==undefined)?
     {verifiedSeekFrames:Math.max(prior.verifiedSeekFrames??0,decoded.verifiedSeekFrames??0)}:{})};
 // checkedAt identifies the original import; sampling the same persisted
 // file must not invalidate an export linked to that earlier import.
 const updated=persistObservation(row);
 if(incomplete)throw Error(failure+"; измеренная длительность сохранена");
 return updated;
}
