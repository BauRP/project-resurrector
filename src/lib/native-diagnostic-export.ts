import {awaitEditorExportStep} from "./editor-export-deadline";
import { MAX_DIAGNOSTIC_EXPORT_BYTES, EXPORT_OBSERVATION_KEY, validExportObservation, readDiagnosticExportObservations, consistentDiagnosticExports, recordDiagnosticExportSampling, recordRecoveredDiagnosticExportDuration, sameDiagnosticExportFile, diagnosticExpectedExportDuration, diagnosticExportDurationMatches, type DiagnosticEditorObservation, type DiagnosticExportObservation } from "./diagnostic-media-observations";
export { diagnosticExportCandidate, readDiagnosticExportObservations, type DiagnosticExportObservation } from "./diagnostic-media-observations";
import {readPersistedClip,readOptionalPersistedClip,saveRecordedClip,sampledClipBytesMatch,type RecordedClip} from "./clip-persistence";
import {verifyDecodedVideoBlob,type DecodedVideoEvidence} from "./clip-playback";
import {planSimpleVideoRender,renderSimpleVideoWebm,type SimpleRenderPlan} from "./editor-webm-render";
import type {EditorExportConfig,EditorRenderResult} from "./editor-render-bridge";

export function matchesImportedDiagnosticClip(clip:RecordedClip,row:DiagnosticEditorObservation):boolean{
 return clip.id==="native-diagnostic-"+row.captureId&&clip.mode==="diagnostic"&&clip.profile==="Camera2"&&
  clip.cameraDeviceId===row.cameraId&&clip.blob.type==="video/mp4"&&clip.blob.size===row.bytes;
}
export function diagnosticExportPlan(row:DiagnosticEditorObservation):SimpleRenderPlan{
 const duration=diagnosticExpectedExportDuration(row.durationSeconds);
 if(duration===null)throw Error("Длительность короткой пробы не подтверждена");
 // Use the actual NLE renderer, not the original-file copy branch.
 return planSimpleVideoRender([{kind:"video",mediaId:"native-diagnostic-"+row.captureId,start:0,in:0,out:duration,speed:1,reverse:false,opacity:100,scale:100,posX:0,look:"Без цвета"}],[],0,false,false);
}
const CONFIG:EditorExportConfig={resolution:"720p",fps:"30",aspect:"16:9",videoCodec:"VP8",audioCodec:"Opus",bitrate:3};
const active=(signal:AbortSignal)=>{if(signal.aborted)throw Error("Экспорт отменён");};
/** Measured duration and actual seek positions are independent evidence.
 * A contradictory/non-finite sampled target cannot certify a position. */
function diagnosticExportSeekFrames(decoded:DecodedVideoEvidence):number|undefined{
 if(decoded.durationSeconds===null)return 0;
 if(decoded.sampledDurationSeconds!==undefined&&(!Number.isFinite(decoded.sampledDurationSeconds)||
    Math.abs(decoded.sampledDurationSeconds-decoded.durationSeconds)>.25))return 0;
 return decoded.verifiedSeekFrames;
}
export async function runDiagnosticExport(row:DiagnosticEditorObservation,signal:AbortSignal,progress:(n:number)=>void,deps:{
 read:(id:string)=>Promise<RecordedClip>;
 save:(clip:RecordedClip)=>Promise<void>;
 render:(plan:SimpleRenderPlan,source:Blob,config:EditorExportConfig,signal:AbortSignal,progress:(n:number)=>void,storedOriginalDuration?:number)=>Promise<EditorRenderResult>;
 decode:(blob:Blob,signal:AbortSignal)=>Promise<DecodedVideoEvidence>;
}={read:readPersistedClip,save:saveRecordedClip,render:renderSimpleVideoWebm,decode:(blob,signal)=>verifyDecodedVideoBlob(blob,signal,8500,true)}):Promise<DiagnosticExportObservation>{
 active(signal);
 const plan=diagnosticExportPlan(row);
 const source=await awaitEditorExportStep(deps.read(plan.segment.mediaId),13500,signal,"Исходный диагностический MP4 не загрузился");
 active(signal);
 if(!matchesImportedDiagnosticClip(source,row))
  throw Error("Исходный диагностический клип изменён");
 const rendered=await deps.render(plan,source.blob,CONFIG,signal,n=>{if(!signal.aborted&&Number.isFinite(n))progress(Math.max(0,Math.min(90,Math.floor(n*.9))));},row.durationSeconds??undefined);
 active(signal);
 if(rendered.blob.type!=="video/webm"||rendered.blob.size<1024||rendered.blob.size>MAX_DIAGNOSTIC_EXPORT_BYTES)throw Error("Результат WebM не подтверждён");
 // Separate output, never replace original or existing render. Explicit
 // repeat gets its own ID. Save and re-read actual encoded bytes.
 const id="native-diagnostic-export-"+row.captureId+"-"+Date.now();
 const output:RecordedClip & {kind:"video";name:string}={id,createdAt:Date.now(),camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:rendered.blob,kind:"video",name:"Диагностика экспорта "+row.captureId+".webm"};
 // A storage write may finish after cancellation; do not certify or
 // delete it automatically. Its original and previous proof remain intact.
 // A rejected acknowledgement can follow an already committed add-only
 // transaction. Read the exact new ID rather than rerendering or retrying
 // the write. Cancellation must still terminate before any certification.
 let writeFailure:unknown;
 try{await awaitEditorExportStep(deps.save(output),13500,signal,"Сохранение WebM не подтверждено");}
 catch(error){active(signal);writeFailure=error;}
 active(signal);
 const saved=await awaitEditorExportStep(readOptionalPersistedClip(id,deps.read),13500,signal,"Сохранённый WebM не загрузился");
 active(signal);
 if(!saved)throw writeFailure??Error("Сохранённый WebM не найден");
 if(saved.id!==id||saved.mode!=="diagnostic-export"||saved.profile!=="VP8"||
    saved.blob.type!=="video/webm"||!await awaitEditorExportStep(sampledClipBytesMatch(rendered.blob,saved.blob),8000,signal,"Сохранённые байты WebM не подтверждены"))throw Error("Сохранённый результат экспорта отличается");
 active(signal);
 const decoded=await awaitEditorExportStep(deps.decode(saved.blob,signal),20000,signal,"Декодирование WebM не подтверждено");
 active(signal);
 if(decoded.verifiedFirstFrame!==true||decoded.width!==1280||decoded.height!==720)throw Error("Размер или первый кадр WebM не подтверждён");
 // Preserve a byte-verified, first-frame-readable output with unknown
 // duration for later recovery, but never complete the export stage yet.
 // A measured incompatible duration is still rejected outright.
 if(decoded.durationSeconds!==null&&!diagnosticExportDurationMatches(row.durationSeconds,decoded.durationSeconds))
   throw Error("Длительность экспортированного WebM не соответствует выбранной обрезке");
 const seekFrames=diagnosticExportSeekFrames(decoded);
 const evidence:DiagnosticExportObservation={captureId:row.captureId,cameraId:row.cameraId,width:row.width,height:row.height,fps:row.fps,outputWidth:decoded.width,outputHeight:decoded.height,outputBytes:saved.blob.size,durationSeconds:decoded.durationSeconds,checkedAt:Date.now(),outputClipId:id,
 ...(seekFrames!==undefined?{verifiedSeekFrames:seekFrames}:{})};
 if(!validExportObservation(evidence))throw Error("Некорректный результат экспорта");
 // Independent renders of the same capture remain available for resume;
 // do not erase the earlier file identity or its sampling/Downloads proof.
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([...readDiagnosticExportObservations().filter(x=>x.outputClipId!==id),evidence].slice(-64)));
 if(evidence.durationSeconds===null)throw Error("Длительность экспортированного WebM не подтверждена; сохранённый файл доступен для продолжения");
 progress(100);
 return evidence;
}

/** Only an actual insufficient decoding result is eligible for trying an
 * independent retained export. Storage, cancellation and identity failures
 * must stop the operation, not be hidden behind another render. */
class IncompleteDiagnosticExportEvidence extends Error {}
/** Re-open an already rendered diagnostic WebM and sample it without a new
 * renderer, media write, capture, or public-file publication. */
export async function refreshDiagnosticExportSampling(row:DiagnosticExportObservation,signal:AbortSignal,
 deps:{read:(id:string)=>Promise<RecordedClip>;decode:(blob:Blob,signal:AbortSignal,knownDuration?:number)=>Promise<DecodedVideoEvidence>}={
 read:readPersistedClip,decode:(blob,signal,knownDuration)=>verifyDecodedVideoBlob(blob,signal,8500,true,knownDuration),
 }):Promise<DiagnosticExportObservation>{
 active(signal);
 if(row.durationSeconds===null)throw Error("Сначала восстановите длительность сохранённого WebM");
 if(!row.outputClipId||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw Error("Сохранённый экспорт изменился");
 const clip=await awaitEditorExportStep(deps.read(row.outputClipId),13500,signal,"Сохранённый WebM не загрузился");
 active(signal);
 if(clip.id!==row.outputClipId||clip.mode!=="diagnostic-export"||clip.profile!=="VP8"||
 clip.blob.type!=="video/webm"||clip.blob.size!==row.outputBytes)throw Error("Сохранённый WebM изменён");
 const decoded=await awaitEditorExportStep(deps.decode(clip.blob,signal,row.durationSeconds),20000,signal,"Три позиции WebM не подтверждены");
 active(signal);
 const measured=decoded.durationSeconds;
 const positionsMatch=decoded.sampledDurationSeconds===undefined||
   (Number.isFinite(decoded.sampledDurationSeconds)&&Math.abs(decoded.sampledDurationSeconds-row.durationSeconds)<=.25);
 const durationMatches=measured===null?decoded.sampledDurationSeconds===row.durationSeconds:
   Number.isFinite(measured)&&measured>0&&measured<=4&&Math.abs(measured-row.durationSeconds)<=.25;
 if(decoded.verifiedFirstFrame!==true||decoded.verifiedSeekFrames!==2||decoded.width!==row.outputWidth||
 decoded.height!==row.outputHeight||!positionsMatch||!durationMatches)
   throw new IncompleteDiagnosticExportEvidence("Три позиции WebM не подтверждены");
 const updated=recordDiagnosticExportSampling(row);
 if(!updated)throw Error("Результат экспорта изменился");
 return updated;
}


/** Recover a legacy WebM's unknown duration from its actual retained
 * bytes, with the source trim as a constraint, not a guessed duration. */
export async function recoverDiagnosticExportDuration(row:DiagnosticExportObservation,source:DiagnosticEditorObservation,signal:AbortSignal,requireThreePositions=false,
 deps:{read:(id:string)=>Promise<RecordedClip>;decode:(blob:Blob,signal:AbortSignal)=>Promise<DecodedVideoEvidence>}={
 read:readPersistedClip,decode:(blob,signal)=>verifyDecodedVideoBlob(blob,signal,8500,true)
 }):Promise<DiagnosticExportObservation>{
 active(signal);
 if(row.durationSeconds!==null||!row.outputClipId||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw Error("Сохранённый экспорт изменился");
 const clip=await awaitEditorExportStep(deps.read(row.outputClipId),13500,signal,"Сохранённый WebM не загрузился");
 active(signal);
 if(clip.id!==row.outputClipId||clip.mode!=="diagnostic-export"||clip.profile!=="VP8"||clip.blob.type!=="video/webm"||clip.blob.size!==row.outputBytes)throw Error("Сохранённый WebM изменён");
 const decoded=await awaitEditorExportStep(deps.decode(clip.blob,signal),20000,signal,"Длительность WebM не подтверждена");
 active(signal);
 if(decoded.verifiedFirstFrame!==true||decoded.width!==row.outputWidth||decoded.height!==row.outputHeight||decoded.durationSeconds===null||!diagnosticExportDurationMatches(source.durationSeconds,decoded.durationSeconds))throw new IncompleteDiagnosticExportEvidence("Длительность или позиции WebM не подтверждены");
 const updated=recordRecoveredDiagnosticExportDuration(row,source,decoded.durationSeconds,diagnosticExportSeekFrames(decoded));
 if(!updated)throw Error("Результат экспорта изменился");
 // Duration and sampled positions are separate evidence. Preserve the
 // measured duration even when only one seek succeeded, and resume the
 // missing positions with the known measurement on the same file.
 if(requireThreePositions&&updated.verifiedSeekFrames!==2)
   throw new IncompleteDiagnosticExportEvidence("Три позиции WebM не подтверждены; измеренная длительность сохранена");
 return updated;
}

/** Resume an authorized chain using retained evidence and a real available
 * WebM before allocating another renderer. An explicit new-export action
 * still calls runDiagnosticExport directly. */
export async function resumeDiagnosticExport(row:DiagnosticEditorObservation,signal:AbortSignal,progress:(n:number)=>void,requireThreePositions=false,
 deps:{observations:()=>DiagnosticExportObservation[];read:(id:string)=>Promise<RecordedClip>;render:(row:DiagnosticEditorObservation,signal:AbortSignal,progress:(n:number)=>void)=>Promise<DiagnosticExportObservation>;refresh:(row:DiagnosticExportObservation,signal:AbortSignal)=>Promise<DiagnosticExportObservation>;recover?:(row:DiagnosticExportObservation,source:DiagnosticEditorObservation,signal:AbortSignal,three:boolean)=>Promise<DiagnosticExportObservation>}={
 observations:readDiagnosticExportObservations,read:readPersistedClip,render:runDiagnosticExport,refresh:refreshDiagnosticExportSampling,recover:recoverDiagnosticExportDuration
 }):Promise<DiagnosticExportObservation>{
 active(signal);
 const candidates=consistentDiagnosticExports(deps.observations()).filter(x=>x.captureId===row.captureId&&x.cameraId===row.cameraId&&x.width===row.width&&x.height===row.height&&x.fps===row.fps&&x.checkedAt>=row.checkedAt&&!!x.outputClipId&&(diagnosticExportDurationMatches(row.durationSeconds,x.durationSeconds)||(x.durationSeconds===null&&diagnosticExpectedExportDuration(row.durationSeconds)!==null)))
  .sort((a,b)=>Number(a.durationSeconds===null)-Number(b.durationSeconds===null)||Number(requireThreePositions&&b.verifiedSeekFrames===2)-Number(requireThreePositions&&a.verifiedSeekFrames===2)||b.checkedAt-a.checkedAt);
 let incomplete:IncompleteDiagnosticExportEvidence|undefined;
 for(const candidate of candidates){
  active(signal);
  const clip=await awaitEditorExportStep(readOptionalPersistedClip(candidate.outputClipId!,deps.read),13500,signal,"Сохранённый WebM не загрузился");
  active(signal);
  if(!clip||clip.id!==candidate.outputClipId||clip.mode!=="diagnostic-export"||clip.profile!=="VP8"||clip.blob.type!=="video/webm"||clip.blob.size!==candidate.outputBytes)continue;
  if(!deps.observations().some(x=>sameDiagnosticExportFile(x,candidate)))throw Error("Сохранённый экспорт изменился");
  let result:DiagnosticExportObservation;
  try{
   result=candidate.durationSeconds===null?await (deps.recover??recoverDiagnosticExportDuration)(candidate,row,signal,requireThreePositions):requireThreePositions&&candidate.verifiedSeekFrames!==2?await deps.refresh(candidate,signal):candidate;
  }catch(error){
   active(signal);
   if(!(error instanceof IncompleteDiagnosticExportEvidence))throw error;
   incomplete=error;
   continue;
  }
  active(signal);
  // Only the explicitly missing duration may change. A refresh must
  // not silently substitute any other file geometry or mode, or claim
  // a sampled chain complete without both decoded seek positions.
  const identity=candidate.durationSeconds===null?{...candidate,durationSeconds:result.durationSeconds}:candidate;
  if(!diagnosticExportDurationMatches(row.durationSeconds,result.durationSeconds)||
    !sameDiagnosticExportFile(identity,result)||(requireThreePositions&&result.verifiedSeekFrames!==2))
    throw Error("Результат экспорта изменился или не подтверждены три позиции");
  progress(100);return result;
 }
 active(signal);
 // At least one readable retained output still needs proof. Preserve it
 // for later recovery; never allocate a duplicate render on that basis.
 if(incomplete)throw incomplete;
 // A newly rendered file follows the same completion contract as a
 // retained file. The renderer's 100% is not the sampled-chain 100%.
 const rendered=await deps.render(row,signal,n=>{
   if(!signal.aborted&&Number.isFinite(n))progress(Math.max(0,Math.min(99,n)));
 });
 active(signal);
 if(!validExportObservation(rendered)||!rendered.outputClipId||
    rendered.captureId!==row.captureId||rendered.cameraId!==row.cameraId||
    rendered.width!==row.width||rendered.height!==row.height||rendered.fps!==row.fps||
    rendered.checkedAt<row.checkedAt||!diagnosticExportDurationMatches(row.durationSeconds,rendered.durationSeconds))
   throw Error("Результат экспорта не соответствует исходнику");
 const result=requireThreePositions&&rendered.verifiedSeekFrames!==2?await deps.refresh(rendered,signal):rendered;
 active(signal);
 if(!sameDiagnosticExportFile(rendered,result)||(requireThreePositions&&result.verifiedSeekFrames!==2))
   throw Error("Результат экспорта изменился или не подтверждены три позиции");
 progress(100);return result;
}
