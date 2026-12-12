/** Read bounded persisted observations without importing the video renderer or IDB code. */
export const MAX_DIAGNOSTIC_EDITOR_BYTES=32*1024*1024;
export interface DiagnosticEditorObservation {
 captureId:number;cameraId:string;width:number;height:number;fps:number;bytes:number;
 decodedWidth:number;decodedHeight:number;durationSeconds:number|null;checkedAt:number;
 verifiedSeekFrames?:number;
}
export const EDITOR_OBSERVATION_KEY="multicam-diagnostic-editor-v1";
const positive=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0;
export function validObservation(value:unknown):value is DiagnosticEditorObservation{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const x=value as DiagnosticEditorObservation;
 return positive(x.captureId)&&typeof x.cameraId==="string"&&x.cameraId.length>0&&
 [x.width,x.height,x.fps,x.bytes,x.decodedWidth,x.decodedHeight,x.checkedAt].every(positive)&&
 // A rotated MP4 may expose display dimensions in the opposite order.
 // Arbitrarily different dimensions cannot prove this exact planned mode.
 ((x.decodedWidth===x.width&&x.decodedHeight===x.height)||
  (x.decodedWidth===x.height&&x.decodedHeight===x.width))&&
 x.bytes>=1024&&x.bytes<=MAX_DIAGNOSTIC_EDITOR_BYTES&&
 (x.verifiedSeekFrames===undefined||[0,1,2].includes(x.verifiedSeekFrames))&&
 (x.durationSeconds===null||(typeof x.durationSeconds==="number"&&Number.isFinite(x.durationSeconds)&&x.durationSeconds>0));
}
export function readDiagnosticEditorObservations():DiagnosticEditorObservation[]{
 return readUniqueRows(EDITOR_OBSERVATION_KEY,validObservation,sameEditorIdentity);
}
/** Unknown duration may be refined; conflicting known durations cannot prove the same source. */
export function compatibleDiagnosticSourceDuration(a:number|null,b:number|null):boolean{
 return a===null||b===null||(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.25);
}
function sameEditorIdentity(a:DiagnosticEditorObservation,b:DiagnosticEditorObservation):boolean{
 return a.captureId===b.captureId&&a.cameraId===b.cameraId&&a.width===b.width&&a.height===b.height&&
  a.fps===b.fps&&a.bytes===b.bytes&&a.decodedWidth===b.decodedWidth&&a.decodedHeight===b.decodedHeight&&compatibleDiagnosticSourceDuration(a.durationSeconds,b.durationSeconds);
}
/** Raw in-memory histories must obey the same identity constraints as
 * persisted histories. Keep compatible historical rows for chronology. */
export function consistentDiagnosticEditors(rows:readonly DiagnosticEditorObservation[]):DiagnosticEditorObservation[]{
 const valid=rows.slice(-64).filter(validObservation);
 // Compatibility with unknown or nearby durations is not transitive.
 // Once any pair conflicts, exclude EVERY row for the capture, including
 // individually compatible intermediate or unknown observations.
 const conflicted=new Set<number>();
 for(const row of valid){
  if(!conflicted.has(row.captureId)&&valid.some(other=>other.captureId===row.captureId&&!sameEditorIdentity(row,other)))
   conflicted.add(row.captureId);
 }
 return valid.filter(row=>!conflicted.has(row.captureId));
}
export interface DiagnosticExportObservation {
 captureId:number;cameraId:string;width:number;height:number;fps:number;
 outputWidth:number;outputHeight:number;outputBytes:number;durationSeconds:number|null;checkedAt:number;
 outputClipId?:string;
 downloadsVerifiedAt?:number;
 verifiedSeekFrames?:number;
}
/** The same short render contract is used for new exports, archived
 * coverage and the continuation queue. Unknown duration cannot complete
 * a media chain, even if a first frame was decoded. */
export function diagnosticExpectedExportDuration(duration:number|null):number|null{
 return duration!==null&&Number.isFinite(duration)&&duration>=.5&&duration<=10?Math.min(2,duration-.1):null;
}
export function diagnosticExportDurationMatches(editorDuration:number|null,outputDuration:number|null):boolean{
 const expected=diagnosticExpectedExportDuration(editorDuration);
 return expected!==null&&outputDuration!==null&&Number.isFinite(outputDuration)&&outputDuration>0&&Math.abs(outputDuration-expected)<=.25;
}
export const EXPORT_OBSERVATION_KEY="multicam-diagnostic-export-v1";
export const MAX_DIAGNOSTIC_EXPORT_BYTES=16*1024*1024;
export function validExportObservation(v:unknown):v is DiagnosticExportObservation{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const x=v as DiagnosticExportObservation;
 return typeof x.cameraId==="string"&&!!x.cameraId&&
 [x.captureId,x.width,x.height,x.fps,x.outputWidth,x.outputHeight,x.outputBytes,x.checkedAt].every(positive)&&
 x.outputWidth===1280&&x.outputHeight===720&&x.outputBytes>=1024&&x.outputBytes<=MAX_DIAGNOSTIC_EXPORT_BYTES&&
 (x.downloadsVerifiedAt===undefined||(positive(x.downloadsVerifiedAt)&&x.downloadsVerifiedAt>=x.checkedAt&&typeof x.outputClipId==="string"))&&
 (x.outputClipId===undefined||(typeof x.outputClipId==="string"&&x.outputClipId.startsWith("native-diagnostic-export-"+x.captureId+"-")&&/^\d{1,16}$/.test(x.outputClipId.slice(("native-diagnostic-export-"+x.captureId+"-").length))))&&
 (x.verifiedSeekFrames===undefined||[0,1,2].includes(x.verifiedSeekFrames))&&
 (x.durationSeconds===null||(typeof x.durationSeconds==="number"&&Number.isFinite(x.durationSeconds)&&x.durationSeconds>0));
}
export function readDiagnosticExportObservations():DiagnosticExportObservation[]{
 return readUniqueRows(EXPORT_OBSERVATION_KEY,validExportObservation,(a,b)=>
  a.captureId===b.captureId&&a.cameraId===b.cameraId&&a.width===b.width&&a.height===b.height&&a.fps===b.fps,
  ()=>true,row=>row.outputClipId?[row.outputClipId,JSON.stringify([row.outputBytes,row.outputWidth,row.outputHeight,row.checkedAt,row.durationSeconds])]:null);
}

/** Editor/legacy rows are grouped by capture, actual export files by exact
 * output ID. A conflict in any retained row excludes the entire capture.
 * Coverage consumers still count distinct modes, not the number of renders.
 */
function readUniqueRows<T extends {captureId:number;cameraId:string;width:number;height:number;fps:number;checkedAt:number}>(
 storageKey:string,validate:(value:unknown)=>value is T,sameIdentity:(a:T,b:T)=>boolean,
 eligible:(row:T)=>boolean=()=>true,
 exactFileIdentity?:(row:T)=>[string,string]|null,
):T[]{
 try{
  const raw=localStorage.getItem(storageKey);
  if(!raw||raw.length>65536)return [];
  const parsed:unknown=JSON.parse(raw);
  if(!Array.isArray(parsed))return [];
  const identities=new Map<number,T[]>(),byIdentity=new Map<number|string,T>(),conflicted=new Set<number>();
  const fileIdentities=new Map<string,string>();
  for(const value of parsed.slice(-256)){
   if(!validate(value))continue;
   if(conflicted.has(value.captureId))continue;
   const identity=identities.get(value.captureId);
   const file=exactFileIdentity?.(value);
   const conflictingFile=!!file&&fileIdentities.has(file[0])&&fileIdentities.get(file[0])!==file[1];
   if(file)fileIdentities.set(file[0],file[1]);
   if(conflictingFile||(identity&&identity.some(prior=>!sameIdentity(prior,value)))){
    identities.delete(value.captureId);conflicted.add(value.captureId);continue;
   }
   // Compare all bounded historical measurements: an unknown or intermediate
   // duration must not conceal two contradictory known measurements.
   if(identity)identity.push(value);else identities.set(value.captureId,[value]);
   // Ineligible observations still participate in identity conflict detection.
   // Filter before selecting the newest usable row, not after deduplication.
   if(!eligible(value))continue;
   const rowKey=file?.[0]??value.captureId;
   const previous=byIdentity.get(rowKey);
   if(!previous||value.checkedAt>=previous.checkedAt)byIdentity.set(rowKey,value);
  }
  return [...byIdentity.values()].filter(row=>!conflicted.has(row.captureId)).sort((a,b)=>a.checkedAt-b.checkedAt).slice(-64);
 }catch{return [];}
}
export function diagnosticExportCandidate(captureId:number|undefined,allowDurationRecovery=false):DiagnosticEditorObservation|null{
 if(!positive(captureId))return null;
 // All valid observations are checked for conflicting identity, even those
 // that cannot be exported. Keep the latest eligible row for this capture.
 const ready=readUniqueRows(EDITOR_OBSERVATION_KEY,validObservation,sameEditorIdentity,r=>
  r.captureId===captureId&&r.durationSeconds!==null&&r.durationSeconds>=.5&&r.durationSeconds<=10)[0];
 if(ready)return ready;
 // Only recover an unknown duration, never an explicitly unsupported
 // known duration. The render plan still requires actual finite metadata.
 if(!allowDurationRecovery)return null;
 const rows=readDiagnosticEditorObservations();
 return rows.find(r=>r.captureId===captureId&&r.durationSeconds===null)??null;
}

/** Exact output identity must remain current throughout a read-only recheck. */
export function sameDiagnosticExportFile(a:DiagnosticExportObservation,b:DiagnosticExportObservation):boolean{
 return validExportObservation(a)&&validExportObservation(b)&&!!a.outputClipId&&a.outputClipId===b.outputClipId&&
 a.captureId===b.captureId&&a.cameraId===b.cameraId&&a.width===b.width&&a.height===b.height&&a.fps===b.fps&&
 a.outputWidth===b.outputWidth&&a.outputHeight===b.outputHeight&&a.outputBytes===b.outputBytes&&a.checkedAt===b.checkedAt&&a.durationSeconds===b.durationSeconds;
}
/** A conflicting older output may not be hidden by a newer independent
 * render of the same capture. Compatible distinct output IDs remain valid. */
export function consistentDiagnosticExports(rows:readonly DiagnosticExportObservation[]):DiagnosticExportObservation[]{
 const valid=rows.slice(-64).filter(validExportObservation);
 const captureIdentity=new Map<number,DiagnosticExportObservation>();
 const outputIdentity=new Map<string,DiagnosticExportObservation>();
 const conflicted=new Set<number>();
 // Valid output IDs already encode their capture ID. Compare each identity
 // once, then reject the entire conflicting capture while retaining the
 // original order, duplicates and independent outputs of healthy captures.
 for(const row of valid){
  if(conflicted.has(row.captureId))continue;
  const first=captureIdentity.get(row.captureId);
  if(first&&(first.cameraId!==row.cameraId||first.width!==row.width||first.height!==row.height||first.fps!==row.fps)){
   conflicted.add(row.captureId);continue;
  }
  if(!first)captureIdentity.set(row.captureId,row);
  if(row.outputClipId){
   const prior=outputIdentity.get(row.outputClipId);
   if(prior&&!sameDiagnosticExportFile(prior,row)){
    conflicted.add(row.captureId);continue;
   }
   if(!prior)outputIdentity.set(row.outputClipId,row);
  }
 }
 return valid.filter(row=>!conflicted.has(row.captureId));
}
/** Upgrade sampled evidence for the existing output, never its original export
 * timestamp or historical Downloads receipt. Refuse a replaced observation. */
export function recordDiagnosticExportSampling(row:DiagnosticExportObservation):DiagnosticExportObservation|null{
 if(row.durationSeconds===null)return null;
 try{
  const rows=readDiagnosticExportObservations();
  const index=rows.findIndex(x=>sameDiagnosticExportFile(x,row));
  if(index<0)return null;
  const updated={...rows[index]!,verifiedSeekFrames:2};
  rows[index]=updated;
  localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify(rows));
  return updated;
 }catch{return null;}
}
/** Historical readback evidence, not proof of current public file existence. */
export function recordDiagnosticDownloadVerification(row:DiagnosticExportObservation,verifiedAt:number):boolean{
 if(!validExportObservation(row)||!row.outputClipId||!positive(verifiedAt)||verifiedAt<row.checkedAt)return false;
 try{
  const rows=readDiagnosticExportObservations();
  const index=rows.findIndex(x=>sameDiagnosticExportFile(x,row));
  if(index<0)return false;
  rows[index]={...rows[index]!,downloadsVerifiedAt:Math.max(verifiedAt,rows[index]!.downloadsVerifiedAt??0)};
  localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify(rows));
  return true;
 }catch{return false;}
}

/** Refine only an explicitly unknown output duration after decoding the
 * same saved file against its exact source trim. Do not change its ID,
 * original chronology or historical publication receipt. */
export function recordRecoveredDiagnosticExportDuration(row:DiagnosticExportObservation,source:DiagnosticEditorObservation,duration:number,seekFrames?:number):DiagnosticExportObservation|null{
 if(!validObservation(source)||!validExportObservation(row)||row.durationSeconds!==null||row.captureId!==source.captureId||row.cameraId!==source.cameraId||row.width!==source.width||row.height!==source.height||row.fps!==source.fps||row.checkedAt<source.checkedAt||!diagnosticExportDurationMatches(source.durationSeconds,duration))return null;
 try{
  const rows=readDiagnosticExportObservations();
  const index=rows.findIndex(x=>sameDiagnosticExportFile(x,row));
  if(index<0)return null;
  const updated:DiagnosticExportObservation={...rows[index]!,durationSeconds:duration,verifiedSeekFrames:seekFrames??0};
  if(!validExportObservation(updated))return null;
  rows[index]=updated;localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify(rows));return updated;
 }catch{return null;}
}
