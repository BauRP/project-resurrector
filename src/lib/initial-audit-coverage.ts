import {matchingWebmDecodeProof,type DiagnosticWebmDecodeProof} from "./diagnostic-full-decode-evidence";
import {validDiagnosticFrameDecodeProof,matchesCompleteMp4Timeline,type DiagnosticFrameDecodeProof} from "./native-diagnostic-frame-decode";
import type {CameraAuditCheckpoint} from "./first-run-camera-audit";
import type {NativeAuditHistory} from "./native-audit-report";
import {consistentDiagnosticEditors,consistentDiagnosticExports,validExportObservation,diagnosticExpectedExportDuration,diagnosticExportDurationMatches,sameDiagnosticExportFile,type DiagnosticEditorObservation,type DiagnosticExportObservation} from "./diagnostic-media-observations";
import {confirmedInitialAuditRecordingRow,matchInitialAuditRecordings,conflictingAuditCaptureIds,plannedNormalAuditModes,type InitialAuditMode} from "./initial-audit-recording-evidence";
import {durableDiagnosticClip} from "./native-diagnostic-sequence";
export const AUDIT_EVIDENCE_CHANGED="multicam-audit-evidence-changed";
export interface AuditRecordingCoverage {total:number;recorded:number;unconfirmed:number}
/** Plan coverage, not the entire diagnosis or a declaration of current
 * device availability. No native camera is opened to compute this. */
const key=(id:string,w:number,h:number,f:number)=>JSON.stringify([id,w,h,f]);
function plannedRecordingKeys(passport:CameraAuditCheckpoint):Set<string>{
 return new Set(plannedNormalAuditModes(passport).map(mode=>key(mode.cameraId,mode.width,mode.height,mode.fps)));
}
export function auditRecordingCoverage(passport:CameraAuditCheckpoint,history:NativeAuditHistory):AuditRecordingCoverage{
 const planned=plannedRecordingKeys(passport);
 let recorded=0,unconfirmed=0;
 for(const row of matchInitialAuditRecordings(passport,history,true)){
  if(!planned.has(key(row.cameraId,row.width,row.height,row.fps)))continue;
  if(row.state==="recorded")recorded++;else unconfirmed++;
 }
 return {total:planned.size,recorded,unconfirmed};
}

export interface AuditMediaCoverage extends AuditRecordingCoverage {editor:number;exported:number}
export interface AuditSampledCoverage extends AuditMediaCoverage {editorThreePositions:number;chainThreePositions:number;downloadsPublished:number}
/** Potentially recoverable metadata is a queue hint, never coverage.
 * The actual short render contract is checked after reading the source. */
function recoverablePairDuration(editor:DiagnosticEditorObservation,output:DiagnosticExportObservation):boolean{
 if(!output.outputClipId)return false;
 if(editor.durationSeconds===null)return output.durationSeconds===null||
   (output.durationSeconds>=.15&&output.durationSeconds<=2.25);
 return output.durationSeconds===null&&diagnosticExpectedExportDuration(editor.durationSeconds)!==null;
}
/** Correlate retained historical proof by exact capture ID and mode. */
function auditMediaModeSets(passport:CameraAuditCheckpoint,history:NativeAuditHistory,
 editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[]){
 const planned=plannedRecordingKeys(passport);
 const editorModes=new Set<string>(),exportModes=new Set<string>();
 const sampledEditorModes=new Set<string>(),sampledWebmModes=new Set<string>(),sampledChainModes=new Set<string>(),downloadModes=new Set<string>(),recoverableWebmModes=new Set<string>();
 const validEditors=consistentDiagnosticEditors(editors);
 const validExports=consistentDiagnosticExports(exports);
 const editorsByCapture=new Map<number,DiagnosticEditorObservation[]>();
 const outputsByCapture=new Map<number,DiagnosticExportObservation[]>();
 for(const editor of validEditors){
  const group=editorsByCapture.get(editor.captureId);
  if(group)group.push(editor);else editorsByCapture.set(editor.captureId,[editor]);
 }
 for(const output of validExports){
  const group=outputsByCapture.get(output.captureId);
  if(group)group.push(output);else outputsByCapture.set(output.captureId,[output]);
 }
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 const conflicted=conflictingAuditCaptureIds(rows);
 for(const row of rows){
  if(typeof row?.["captureId"]==="number"&&conflicted.has(row["captureId"]))continue;
  if(!row||row["diagnosticClip"]!==true||row["state"]!=="saved"||!confirmedInitialAuditRecordingRow(row))continue;
  const k=JSON.stringify([row["cameraId"],row["width"],row["height"],row["fps"]]);
  if(!planned.has(k)||row["audioRequested"]!==false)continue;
  const same=(x:DiagnosticEditorObservation|DiagnosticExportObservation)=>x.captureId===row["captureId"]&&
    x.cameraId===row["cameraId"]&&x.width===row["width"]&&x.height===row["height"]&&x.fps===row["fps"];
  const savedAt=row["savedAt"];
  if(typeof savedAt!=="number")continue;
  const captureId=row["captureId"];
  if(typeof captureId!=="number")continue;
  const sourceRows=editorsByCapture.get(captureId)??[];
  const outputRows=outputsByCapture.get(captureId)??[];
  if(sourceRows.some(x=>!same(x)||x.bytes!==row["savedBytes"]))continue;
  const matchingEditors=sourceRows.filter(x=>x.checkedAt>=savedAt);
  if(!matchingEditors.length)continue;
  editorModes.add(k);
  if(matchingEditors.some(editor=>editor.verifiedSeekFrames===2))sampledEditorModes.add(k);
  // Export consistency already rejects all conflicting file identities.
  // Match this retained recording once before iterating its editor history.
  if(outputRows.some(x=>!same(x)))continue;
  for(const editor of matchingEditors){
   const linked=outputRows.filter(x=>x.checkedAt>=editor.checkedAt&&
     diagnosticExportDurationMatches(editor.durationSeconds,x.durationSeconds));
   if(linked.length)exportModes.add(k);
   if(outputRows.some(x=>x.checkedAt>=editor.checkedAt&&recoverablePairDuration(editor,x)))recoverableWebmModes.add(k);
   if(linked.some(x=>typeof x.downloadsVerifiedAt==="number"))downloadModes.add(k);
   if(linked.some(x=>x.verifiedSeekFrames===2)){
    sampledWebmModes.add(k);
    if(editor.verifiedSeekFrames===2)sampledChainModes.add(k);
   }
  }
 }
 return {editorModes,exportModes,sampledEditorModes,sampledWebmModes,sampledChainModes,downloadModes,recoverableWebmModes};
}
export function auditMediaCoverage(passport:CameraAuditCheckpoint,history:NativeAuditHistory,
 editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[]):AuditMediaCoverage{
 const {editorModes,exportModes}=auditMediaModeSets(passport,history,editors,exports);
 return {...auditRecordingCoverage(passport,history),editor:editorModes.size,exported:exportModes.size};
}
/** Expanded progress remains distinct from complete all-frame diagnosis. */
export function auditSampledCoverage(passport:CameraAuditCheckpoint,history:NativeAuditHistory,
 editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[]):AuditSampledCoverage{
 const {editorModes,exportModes,sampledEditorModes,sampledChainModes,downloadModes}=auditMediaModeSets(passport,history,editors,exports);
 return {...auditRecordingCoverage(passport,history),editor:editorModes.size,exported:exportModes.size,
   editorThreePositions:sampledEditorModes.size,chainThreePositions:sampledChainModes.size,downloadsPublished:downloadModes.size};
}
export function sampledPlanComplete(coverage:AuditSampledCoverage|null):boolean{
 return !!coverage&&coverage.total>0&&coverage.recorded===coverage.total&&coverage.editor===coverage.total&&
   coverage.exported===coverage.total&&coverage.editorThreePositions===coverage.total&&coverage.chainThreePositions===coverage.total;
}
export interface AuditPipelineMode extends InitialAuditMode {
 editorVerified:boolean;exportVerified:boolean;
 editorThreePositions:boolean;chainThreePositions:boolean;
 /** Independent sampled export stage; not proof that both files were sampled. */
 webmThreePositions?:boolean;
 /** Saved metadata may be recoverable; this is not proof of an export. */
 webmDurationRecoverable?:boolean;
 /** Historical publication of a linked export, not proof of current file existence. */
 downloadsPublished?:boolean;
 /** Historical full decoder evidence, independent of sampled stages. */
 fullMp4Verified?:boolean;fullWebmVerified?:boolean;fullChainVerified?:boolean;
}
/** Recorded mode is not necessarily a completed media chain. */
export function auditPipelineModes(passport:CameraAuditCheckpoint|null|undefined,history:NativeAuditHistory,
 modes:readonly InitialAuditMode[],editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[],
 full?:{mp4:readonly DiagnosticFrameDecodeProof[];webm:readonly DiagnosticWebmDecodeProof[]}):AuditPipelineMode[]{
 const sets=passport?auditMediaModeSets(passport,history,editors,exports):null;
 const fullMp4=passport&&full?fullMp4ModeKeys(passport,history,full.mp4):null;
 const pairs=passport&&full?fullDecodeCandidates(history,modes.map(m=>({...m,editorVerified:false,exportVerified:false,editorThreePositions:false,chainThreePositions:false})),editors,exports,full.mp4,full.webm):[];
 const fullWebm=new Set(pairs.filter(p=>p.webmDone).map(p=>key(p.editor.cameraId,p.editor.width,p.editor.height,p.editor.fps)));
 const fullChain=new Set(pairs.filter(p=>p.mp4Done&&p.webmDone).map(p=>key(p.editor.cameraId,p.editor.width,p.editor.height,p.editor.fps)));
 return modes.map(mode=>{
  const [w=0,h=0]=mode.size.split("x").map(Number);
  const k=key(mode.cameraId,w,h,mode.fps);
  return {...mode,editorVerified:mode.recorded&&sets?.editorModes.has(k)===true,
    exportVerified:mode.recorded&&sets?.exportModes.has(k)===true,
    editorThreePositions:mode.recorded&&sets?.sampledEditorModes.has(k)===true,
    webmThreePositions:mode.recorded&&sets?.sampledWebmModes.has(k)===true,
    ...(mode.recorded&&sets?.recoverableWebmModes.has(k)?{webmDurationRecoverable:true}:{}),
    chainThreePositions:mode.recorded&&sets?.sampledChainModes.has(k)===true,
    downloadsPublished:mode.recorded&&sets?.downloadModes.has(k)===true,
    ...(full?{fullMp4Verified:mode.recorded&&fullMp4?.has(k)===true,fullWebmVerified:mode.recorded&&fullWebm.has(k),fullChainVerified:mode.recorded&&fullChain.has(k)}:{})};
 });
}
export function pendingAuditPipelineModes(modes:readonly AuditPipelineMode[],fullPipeline:boolean,requireThreePositions=false):AuditPipelineMode[]{
 return modes.filter(mode=>fullPipeline?(requireThreePositions?!mode.chainThreePositions:!mode.exportVerified):!mode.recorded);
}

/** Resume a retained editor clip without reopening any camera. The caller
 * must still reopen the actual persisted clip and check resource ownership. */
export function archivedDiagnosticExportCandidates(history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[],requireThreePositions=false,allowEditorRefresh=false):DiagnosticEditorObservation[]{
 const pending=pendingAuditPipelineModes(modes,true,requireThreePositions).filter(m=>m.recorded);
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 const conflicts=conflictingAuditCaptureIds(rows);
 const result:DiagnosticEditorObservation[]=[];
 for(const editor of consistentDiagnosticEditors(editors)){
  if(conflicts.has(editor.captureId))continue;
  // An explicitly authorized refresh can recover missing metadata from
  // the original file. Known unsupported durations remain excluded.
  if((editor.durationSeconds===null?!allowEditorRefresh:editor.durationSeconds<.5||editor.durationSeconds>10)||
    (requireThreePositions&&!allowEditorRefresh&&editor.verifiedSeekFrames!==2))continue;
  if(!pending.some(m=>m.cameraId===editor.cameraId&&m.size===editor.width+"x"+editor.height&&m.fps===editor.fps))continue;
  const sameId=rows.filter(row=>row&&row["captureId"]===editor.captureId);
  if(!sameId.length||sameId.some(row=>row["cameraId"]!==editor.cameraId||row["width"]!==editor.width||row["height"]!==editor.height||row["fps"]!==editor.fps))continue;
  if(!sameId.some(row=>row["diagnosticClip"]===true&&row["state"]==="saved"&&row["audioRequested"]===false&&
    row["savedBytes"]===editor.bytes&&typeof row["savedAt"]==="number"&&row["savedAt"]<=editor.checkedAt&&confirmedInitialAuditRecordingRow(row)))continue;
  result.push(editor);
 }
 return result.sort((a,b)=>b.checkedAt-a.checkedAt).filter((row,i,all)=>all.findIndex(x=>x.captureId===row.captureId)===i);
}

/** A requested diagnostic mode must still exist exactly once in the current plan.
 * No silent fallback to the next camera or an adjacent FPS. */
export function selectAuditPipelineMode(modes:readonly AuditPipelineMode[],requested:Pick<InitialAuditMode,"cameraId"|"size"|"fps">):AuditPipelineMode|null{
 const matches=modes.filter(m=>m.cameraId===requested.cameraId&&m.size===requested.size&&m.fps===requested.fps);
 return matches.length===1?matches[0]!:null;
}

/** Scope a requested practical chain to exactly one eligible mode, including
 * the saved-file continuation branches. Completed modes are not repeated. */
export function auditPipelineScope(modes:readonly AuditPipelineMode[],requested:Pick<InitialAuditMode,"cameraId"|"size"|"fps">|undefined,fullPipeline:boolean,requireThreePositions:boolean):AuditPipelineMode[]{
 if(!requested)return [...modes];
 const selected=selectAuditPipelineMode(modes,requested);
 return selected?pendingAuditPipelineModes([selected],fullPipeline,requireThreePositions):[];
}

/** Keep the existing continuation priority, but take distinct modes rather
 * than repeated captures of one mode. This is a queue, not coverage proof. */
export function distinctSavedDiagnosticModes<T>(rows:readonly T[],editor:(row:T)=>DiagnosticEditorObservation,limit:number):T[]{
 const count=Math.max(0,Math.min(3,Number.isFinite(limit)?Math.floor(limit):0));
 const seen=new Set<string>(),result:T[]=[];
 for(const row of rows){
  if(result.length>=count)break;
  const x=editor(row),id=key(x.cameraId,x.width,x.height,x.fps);
  if(seen.has(id))continue;
  seen.add(id);result.push(row);
 }
 return result;
}

/** Choose an available retained original before deduplicating modes.
 * A deleted newer recording must not hide an older surviving recording.
 * Caller supplies bounded storage reads and an active cancellation guard. */
export async function availableDistinctSavedDiagnosticModes<T>(rows:readonly T[],editor:(row:T)=>DiagnosticEditorObservation,limit:number,available:(row:T)=>Promise<boolean>,active:()=>boolean):Promise<T[]>{
 const count=Math.max(0,Math.min(3,Number.isFinite(limit)?Math.floor(limit):0));
 const seen=new Set<string>(),result:T[]=[];
 for(const row of rows.slice(0,64)){
  if(result.length>=count)break;
  if(!active())throw Error("Диагностика остановлена");
  const x=editor(row),id=key(x.cameraId,x.width,x.height,x.fps);
  if(seen.has(id))continue;
  const exists=await available(row);
  if(!active())throw Error("Диагностика остановлена");
  if(exists){seen.add(id);result.push(row);}
 }
 return result;
}

/** Prefer two already saved files for the unfinished sampled chain. Exact
 * capture, mode, chronology and durable MP4 evidence must match. */
export function linkedDiagnosticRecheckCandidates(history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[],includeAlternates=false,allowDurationRecovery=false):{editor:DiagnosticEditorObservation;output:DiagnosticExportObservation}[]{
 const candidates=archivedDiagnosticExportCandidates(history,modes,editors,true,true);
 const valid=consistentDiagnosticExports(exports);
 const result:{editor:DiagnosticEditorObservation;output:DiagnosticExportObservation}[]=[];
 for(const editor of candidates){
  const matching=valid.filter(x=>x.captureId===editor.captureId);
  if(matching.some(x=>x.cameraId!==editor.cameraId||x.width!==editor.width||x.height!==editor.height||x.fps!==editor.fps))continue;
  const outputs=matching.filter(x=>!!x.outputClipId&&x.checkedAt>=editor.checkedAt&&
    (diagnosticExportDurationMatches(editor.durationSeconds,x.durationSeconds)||(allowDurationRecovery&&recoverablePairDuration(editor,x))))
   .sort((a,b)=>Number(a.durationSeconds===null)-Number(b.durationSeconds===null)||b.checkedAt-a.checkedAt);
  // Preserve the ordinary coverage selector; a storage preflight may
  // inspect alternative renders of the very same capture before consent.
  const selected=includeAlternates?[...outputs].sort((a,b)=>Number(a.durationSeconds===null)-Number(b.durationSeconds===null)||Number(b.verifiedSeekFrames===2)-Number(a.verifiedSeekFrames===2)):outputs.slice(0,1);
  for(const output of selected){
   if(matching.some(x=>x!==output&&x.outputClipId===output.outputClipId&&!sameDiagnosticExportFile(x,output)))continue;
   if(editor.durationSeconds!==null&&editor.verifiedSeekFrames===2&&output.durationSeconds!==null&&output.verifiedSeekFrames===2)continue;
   if(result.some(p=>p.editor.captureId===editor.captureId&&sameDiagnosticExportFile(p.output,output)))continue;
   result.push({editor,output});
  }
 }
 return result;
}

/** Count native full MP4 decoding only for exact planned, durable captures. */
/** Every retained finalized measurement of this capture must agree.
 * A legacy archive row lacking a timeline total cannot bypass a complete
 * independently measured count in the recent journal (or vice versa). */
function agreesWithCaptureTimeline(rows:readonly Record<string,unknown>[],id:number,submitted:number):boolean{
 return rows.every(row=>row?.["captureId"]!==id||
   (row["state"]!=="saved"&&row["state"]!=="saved_interrupted")||
   !Number.isSafeInteger(row["savedAt"])||Number(row["savedAt"])<=0||
   !Number.isSafeInteger(row["savedBytes"])||Number(row["savedBytes"])<=0||
   row["evidenceVersion"]!==2||
   matchesCompleteMp4Timeline(row["mp4TimelineCompleted"],row["mp4TimelineSamples"],submitted));
}
/** Validate decoder evidence against the same exact durable capture and
 * complete timeline used by coverage, before replacing stored proof. */
export function matchesDurableMp4Decode(history:NativeAuditHistory,proof:DiagnosticFrameDecodeProof):boolean{
 if(!validDiagnosticFrameDecodeProof(proof))return false;
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 return durableDiagnosticClip(history,proof.captureId,{cameraId:proof.cameraId,size:proof.width+"x"+proof.height,fps:proof.fps,recorded:true},proof.bytes)&&
   agreesWithCaptureTimeline(rows,proof.captureId,proof.submitted)&&
   rows.some(row=>row?.["captureId"]===proof.captureId&&row["state"]==="saved"&&
     row["savedBytes"]===proof.bytes&&typeof row["savedAt"]==="number"&&row["savedAt"]<=proof.checkedAt&&
     row["cameraId"]===proof.cameraId&&row["width"]===proof.width&&row["height"]===proof.height&&row["fps"]===proof.fps&&
     row["diagnosticClip"]===true&&row["audioRequested"]===false&&confirmedInitialAuditRecordingRow(row));
}
function fullMp4ModeKeys(passport:CameraAuditCheckpoint,history:NativeAuditHistory,proofs:readonly DiagnosticFrameDecodeProof[]):Set<string>{
 const planned=plannedRecordingKeys(passport), modes=new Set<string>();
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 const conflicts=conflictingAuditCaptureIds(rows);
 const valid=proofs.slice(-64).filter(validDiagnosticFrameDecodeProof);
 for(const row of rows){
  const k=key(String(row?.["cameraId"]),Number(row?.["width"]),Number(row?.["height"]),Number(row?.["fps"]));
  const id=row?.["captureId"];
  if(typeof id!=="number"||conflicts.has(id)||!planned.has(k)||row["diagnosticClip"]!==true||row["audioRequested"]!==false||!confirmedInitialAuditRecordingRow(row))continue;
  const matches=valid.filter(x=>x.captureId===id);
  if(matches.length&&matches.every(x=>x.cameraId===row["cameraId"]&&x.width===row["width"]&&x.height===row["height"]&&x.fps===row["fps"]&&x.bytes===row["savedBytes"]&&typeof row["savedAt"]==="number"&&x.checkedAt>=row["savedAt"]&&x.submitted===matches[0]!.submitted&&agreesWithCaptureTimeline(rows,id,x.submitted)))modes.add(k);
 }
 return modes;
}
export function auditFullMp4Modes(passport:CameraAuditCheckpoint,history:NativeAuditHistory,proofs:readonly DiagnosticFrameDecodeProof[]):number{
 return fullMp4ModeKeys(passport,history,proofs).size;
}
/** A saved MP4 can be decoded before a WebM exists. Use the same durable
 * original identity and completed-mode evidence as the full chain. */
export function archivedMp4DecodeCandidates(passport:CameraAuditCheckpoint,history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[],proofs:readonly DiagnosticFrameDecodeProof[]):DiagnosticEditorObservation[]{
 const planned=plannedRecordingKeys(passport),done=fullMp4ModeKeys(passport,history,proofs);
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 const conflicts=conflictingAuditCaptureIds(rows);
 const eligible=consistentDiagnosticEditors(editors).filter(editor=>{
  const k=key(editor.cameraId,editor.width,editor.height,editor.fps);
  if(!planned.has(k)||done.has(k)||conflicts.has(editor.captureId)||editor.bytes>32*1024*1024||
    !modes.some(m=>m.recorded&&m.cameraId===editor.cameraId&&m.size===editor.width+"x"+editor.height&&m.fps===editor.fps))return false;
  return rows.some(row=>row?.["captureId"]===editor.captureId&&row["cameraId"]===editor.cameraId&&row["width"]===editor.width&&row["height"]===editor.height&&row["fps"]===editor.fps&&row["diagnosticClip"]===true&&row["state"]==="saved"&&row["audioRequested"]===false&&row["savedBytes"]===editor.bytes&&typeof row["savedAt"]==="number"&&row["savedAt"]<=editor.checkedAt&&confirmedInitialAuditRecordingRow(row));
 });
 return eligible.sort((a,b)=>b.checkedAt-a.checkedAt).filter((row,i,all)=>all.findIndex(x=>x.captureId===row.captureId)===i);
}
/** Independent three-position editor sampling, even before a short export
 * exists. Full decoder proof is a separate stage, not editor seek evidence. */
export function archivedMp4SamplingCandidates(passport:CameraAuditCheckpoint,history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[]):DiagnosticEditorObservation[]{
 return archivedMp4DecodeCandidates(passport,history,modes.filter(m=>!m.editorThreePositions),editors,[])
  .filter(x=>x.verifiedSeekFrames!==2);
}
export function pendingArchivedMp4Modes(passport:CameraAuditCheckpoint,history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[],proofs:readonly DiagnosticFrameDecodeProof[],limit=3):DiagnosticEditorObservation[]{
 return distinctSavedDiagnosticModes(archivedMp4DecodeCandidates(passport,history,modes,editors,proofs),x=>x,limit);
}
export function archivedMp4ModeConfirmed(passport:CameraAuditCheckpoint,history:NativeAuditHistory,mode:Pick<InitialAuditMode,"cameraId"|"size"|"fps">,proofs:readonly DiagnosticFrameDecodeProof[]):boolean{
 const [w=0,h=0]=mode.size.split("x").map(Number);
 return fullMp4ModeKeys(passport,history,proofs).has(key(mode.cameraId,w,h,mode.fps));
}

/** The latest private native recording can complete its own MP4 stage
 * without a prior editor observation or WebM. Only a durable, exact,
 * unfinished planned mode may be offered for explicit consent. */
export function pendingNativeMp4Mode(history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 status:import("./native-capture").NativeCaptureStatus,sampleOnly=false):AuditPipelineMode|null{
 const id=status.captureId;
 if(status.state!=="saved"||status.diagnosticClip!==true||status.captureServiceActive!==false||
    typeof id!=="number"||!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(status.savedBytes)||
    status.savedBytes<1024||status.savedBytes>32*1024*1024)return null;
 const matches=modes.filter(m=>m.recorded&&m.cameraId===status.cameraId&&m.size===status.width+"x"+status.height&&m.fps===status.fps);
 const mode=matches.length===1?matches[0]:undefined;
 return mode&&!(sampleOnly?mode.editorThreePositions:mode.fullMp4Verified)&&durableDiagnosticClip(history,id,mode,status.savedBytes)?mode:null;
}

/** A selected retained export can recover missing metadata only from the
 * exact earlier imported original backed by a finalized native journal.
 * A known incompatible duration, conflicting capture or stale chronology
 * is not a recovery candidate. No camera operation is needed. */
export function savedDiagnosticExportSource(history:NativeAuditHistory,output:DiagnosticExportObservation,
 editors:readonly DiagnosticEditorObservation[]):DiagnosticEditorObservation|null{
 if(!validExportObservation(output)||!output.outputClipId)return null;
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 if(conflictingAuditCaptureIds(rows).has(output.captureId))return null;
 const eligible=consistentDiagnosticEditors(editors).filter(editor=>editor.captureId===output.captureId&&
   editor.cameraId===output.cameraId&&editor.width===output.width&&editor.height===output.height&&editor.fps===output.fps&&
   editor.checkedAt<=output.checkedAt&&(editor.durationSeconds===null||diagnosticExpectedExportDuration(editor.durationSeconds)!==null)&&
   (output.durationSeconds===null||editor.durationSeconds===null||diagnosticExportDurationMatches(editor.durationSeconds,output.durationSeconds))&&
   durableDiagnosticClip(history,editor.captureId,{cameraId:editor.cameraId,size:editor.width+"x"+editor.height,fps:editor.fps,recorded:true},editor.bytes)&&
   rows.some(row=>row["captureId"]===editor.captureId&&row["state"]==="saved"&&row["diagnosticClip"]===true&&
     row["audioRequested"]===false&&row["savedBytes"]===editor.bytes&&row["cameraId"]===editor.cameraId&&row["width"]===editor.width&&
     row["height"]===editor.height&&row["fps"]===editor.fps&&typeof row["savedAt"]==="number"&&row["savedAt"]<=editor.checkedAt&&confirmedInitialAuditRecordingRow(row)));
 return eligible.sort((a,b)=>Number(a.durationSeconds===null)-Number(b.durationSeconds===null)||b.checkedAt-a.checkedAt)[0]??null;
}

export interface AuditFullDecodeCandidate {editor:DiagnosticEditorObservation;output:DiagnosticExportObservation;mp4Done:boolean;webmDone:boolean}
export function fullDecodeCandidates(history:NativeAuditHistory,modes:readonly AuditPipelineMode[],
 editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[],mp4:readonly DiagnosticFrameDecodeProof[],webm:readonly DiagnosticWebmDecodeProof[],includeAlternates=false,allowDurationRecovery=false):AuditFullDecodeCandidate[]{
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 const conflicted=conflictingAuditCaptureIds(rows);
 const result:AuditFullDecodeCandidate[]=[];
 // Validate each bounded history once per refresh, not once per editor.
 // Preserve all compatible observations and their original order.
 const exportsByCapture=new Map<number,DiagnosticExportObservation[]>();
 for(const output of consistentDiagnosticExports(exports)){
  const group=exportsByCapture.get(output.captureId);
  if(group)group.push(output);else exportsByCapture.set(output.captureId,[output]);
 }
 const mp4ByCapture=new Map<number,DiagnosticFrameDecodeProof[]>();
 for(const proof of mp4.slice(-64).filter(validDiagnosticFrameDecodeProof)){
  const group=mp4ByCapture.get(proof.captureId);
  if(group)group.push(proof);else mp4ByCapture.set(proof.captureId,[proof]);
 }
 for(const editor of consistentDiagnosticEditors(editors)){
  if(conflicted.has(editor.captureId)||!modes.some(m=>m.recorded&&m.cameraId===editor.cameraId&&m.size===editor.width+"x"+editor.height&&m.fps===editor.fps))continue;
  const same=(x:{captureId:number;cameraId:string;width:number;height:number;fps:number})=>x.captureId===editor.captureId&&x.cameraId===editor.cameraId&&x.width===editor.width&&x.height===editor.height&&x.fps===editor.fps;
  const original=rows.find(row=>row?.["captureId"]===editor.captureId&&row["cameraId"]===editor.cameraId&&row["width"]===editor.width&&row["height"]===editor.height&&row["fps"]===editor.fps&&row["diagnosticClip"]===true&&row["state"]==="saved"&&row["audioRequested"]===false&&row["savedBytes"]===editor.bytes&&typeof row["savedAt"]==="number"&&row["savedAt"]<=editor.checkedAt&&confirmedInitialAuditRecordingRow(row));
  if(!original)continue;
  const related=exportsByCapture.get(editor.captureId)??[];
  if(related.some(x=>!same(x)))continue;
  const outputs=related.filter(x=>!!x.outputClipId&&x.checkedAt>=editor.checkedAt&&
    (diagnosticExportDurationMatches(editor.durationSeconds,x.durationSeconds)||(allowDurationRecovery&&recoverablePairDuration(editor,x)))).sort((a,b)=>Number(a.durationSeconds===null)-Number(b.durationSeconds===null)||b.checkedAt-a.checkedAt);
  // An independent later render must not erase the proof of an older
  // retained output of this exact capture. Prefer the already decoded
  // linked file, otherwise keep the newest valid output as before.
  const preferred=outputs.find(x=>!!matchingWebmDecodeProof(x,webm))??outputs[0];
  const selected=includeAlternates?outputs:preferred?[preferred]:[];
  const matching=mp4ByCapture.get(editor.captureId)??[];
  const mp4Done=matching.length>0&&matching.every(x=>same(x)&&x.bytes===editor.bytes&&x.checkedAt>=Number(original["savedAt"])&&x.submitted===matching[0]!.submitted&&agreesWithCaptureTimeline(rows,editor.captureId,x.submitted));
  for(const output of selected){
   if(related.some(x=>x!==output&&x.outputClipId===output.outputClipId&&!sameDiagnosticExportFile(x,output)))continue;
   result.push({editor,output,mp4Done,webmDone:diagnosticExportDurationMatches(editor.durationSeconds,output.durationSeconds)&&!!matchingWebmDecodeProof(output,webm)});
  }
 }
 // Prioritize a chain with one stage already completed: resume its
 // remaining decoder instead of starting both on another saved capture.
 // Completed pairs stay available for coverage, but are last in the queue.
 const priority=(x:AuditFullDecodeCandidate)=>x.mp4Done&&x.webmDone?2:x.mp4Done||x.webmDone?0:1;
 return result.sort((a,b)=>priority(a)-priority(b)||Number(a.output.durationSeconds===null)-Number(b.output.durationSeconds===null)||b.editor.checkedAt-a.editor.checkedAt)
  .filter((x,i,all)=>all.findIndex(y=>y.editor.captureId===x.editor.captureId&&(!includeAlternates||sameDiagnosticExportFile(y.output,x.output)))===i);
}
/** Select a bounded read-only batch of distinct unfinished modes. A mode
 * with any completed linked pair is already done; never reopen its files
 * just because an older attempt lacks a proof. Input order is the existing
 * fullDecodeCandidates priority (half-finished before entirely unfinished). */
export function unfinishedFullDecodeCandidates(candidates:readonly AuditFullDecodeCandidate[],webmOnly=false):AuditFullDecodeCandidate[]{
 const modeKey=(pair:AuditFullDecodeCandidate)=>key(pair.editor.cameraId,pair.editor.width,pair.editor.height,pair.editor.fps);
 const done=new Set(candidates.filter(p=>p.webmDone&&(webmOnly||p.mp4Done)).map(modeKey));
 return candidates.filter(p=>!done.has(modeKey(p)));
}
/** Sample only the retained export, independent of the MP4 seek or full
 * decoder stage. The caller supplies candidates for the same current plan. */
export function unfinishedWebmSamplingCandidates(candidates:readonly AuditFullDecodeCandidate[],modes:readonly AuditPipelineMode[]):AuditFullDecodeCandidate[]{
 return candidates.filter(p=>(p.editor.durationSeconds===null||p.output.durationSeconds===null||p.output.verifiedSeekFrames!==2)&&modes.some(m=>m.recorded&&(m.exportVerified||recoverablePairDuration(p.editor,p.output))&&!m.webmThreePositions&&m.cameraId===p.editor.cameraId&&m.size===p.editor.width+"x"+p.editor.height&&m.fps===p.editor.fps));
}
export function pendingFullDecodeBatch(candidates:readonly AuditFullDecodeCandidate[],limit=3):AuditFullDecodeCandidate[]{
 return distinctSavedDiagnosticModes(unfinishedFullDecodeCandidates(candidates),p=>p.editor,limit);
}
export function auditFullDecodeCoverage(passport:CameraAuditCheckpoint,history:NativeAuditHistory,editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[],mp4:readonly DiagnosticFrameDecodeProof[],webm:readonly DiagnosticWebmDecodeProof[]):{fullMp4:number;fullWebm:number;fullChain:number}{
 const modes=[...plannedRecordingKeys(passport)].map(k=>{const [cameraId,w,h,fps]=JSON.parse(k) as [string,number,number,number];return {cameraId,size:w+"x"+h,fps,recorded:true,editorVerified:false,exportVerified:false,editorThreePositions:false,chainThreePositions:false};});
 const pairs=fullDecodeCandidates(history,modes,editors,exports,mp4,webm);
 const keys=(predicate:(x:AuditFullDecodeCandidate)=>boolean)=>new Set(pairs.filter(predicate).map(x=>key(x.editor.cameraId,x.editor.width,x.editor.height,x.editor.fps))).size;
 return {fullMp4:auditFullMp4Modes(passport,history,mp4),fullWebm:keys(x=>x.webmDone),fullChain:keys(x=>x.mp4Done&&x.webmDone)};
}
