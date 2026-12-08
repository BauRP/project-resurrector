import {registerPlugin} from "@capacitor/core";
import {bounded} from "./async";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {readPersistedClip,type RecordedClip} from "./clip-persistence";
import {MAX_DIAGNOSTIC_EXPORT_BYTES,validExportObservation,consistentDiagnosticExports,readDiagnosticExportObservations,sameDiagnosticExportFile,recordDiagnosticDownloadVerification,type DiagnosticExportObservation} from "./diagnostic-media-observations";
type Reply={accepted?:boolean;written?:number;verified?:boolean;bytes?:number;filename?:string};
type Command={action:"begin"|"append"|"finish"|"abort";token:string;bytes?:number;offset?:number;data?:string};
const bridge=registerPlugin<{diagnosticDownload(command:Command):Promise<Reply>}>("NativeCapture");
const CHUNK=128*1024;
export function readChunk(blob:Blob):Promise<ArrayBuffer>{
 if(typeof blob.arrayBuffer==="function")return blob.arrayBuffer();
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Блок недоступен"));
  reader.onerror=reader.onabort=()=>reject(Error("Блок не прочитан"));
  reader.readAsArrayBuffer(blob);
 });
}
export function latestDownloadableDiagnosticExport(rows:readonly DiagnosticExportObservation[]):DiagnosticExportObservation|null{
 return downloadableDiagnosticExports(rows)[0]??null;
}
/** Prefer unfinished publications, then the most recent confirmed export.
 * An explicit selection never silently falls back to another capture. */
export function downloadableDiagnosticExports(rows:readonly DiagnosticExportObservation[]):DiagnosticExportObservation[]{
 return consistentDiagnosticExports(rows).filter(row=>!!row.outputClipId&&row.durationSeconds!==null)
  .sort((a,b)=>Number(!!a.downloadsVerifiedAt)-Number(!!b.downloadsVerifiedAt)||b.checkedAt-a.checkedAt);
}
export function selectedDiagnosticDownload(rows:readonly DiagnosticExportObservation[],id:string):DiagnosticExportObservation|null{
 if(!id)return null;
 const matches=downloadableDiagnosticExports(rows).filter(row=>row.outputClipId===id);
 return matches.length===1?matches[0]!:null;
}
/** A batch serves mode coverage, not duplicate public copies. An explicit
 * single-file action remains available for re-publication if needed. */
export function pendingDiagnosticDownloadBatch(rows:readonly DiagnosticExportObservation[],limit=3):DiagnosticExportObservation[]{
 const candidates=downloadableDiagnosticExports(rows);
 const mode=(r:DiagnosticExportObservation)=>JSON.stringify([r.cameraId,r.width,r.height,r.fps]);
 const seen=new Set(candidates.filter(r=>!!r.downloadsVerifiedAt).map(mode));
 const result:DiagnosticExportObservation[]=[];
 const count=Math.max(0,Math.min(3,Number.isFinite(limit)?Math.floor(limit):0));
 for(const row of candidates){
  if(result.length>=count)break;
  const key=mode(row);
  if(seen.has(key)||candidates.filter(x=>x.outputClipId===row.outputClipId).length!==1)continue;
  seen.add(key);result.push(row);
 }
 return result;
}
/** Keep alternate captures until storage availability is known. The scan
 * is private/read-only, and no unavailable or already published mode
 * consumes a batch slot. Explicit single-file selection is unchanged. */
export async function availableDiagnosticDownloadBatch(rows:readonly DiagnosticExportObservation[],
 available:(row:DiagnosticExportObservation)=>Promise<boolean>,active:()=>boolean,limit=3):Promise<DiagnosticExportObservation[]>{
 const candidates=downloadableDiagnosticExports(rows);
 const mode=(r:DiagnosticExportObservation)=>JSON.stringify([r.cameraId,r.width,r.height,r.fps]);
 const seen=new Set(candidates.filter(r=>!!r.downloadsVerifiedAt).map(mode));
 const result:DiagnosticExportObservation[]=[];
 const count=Math.max(0,Math.min(3,Number.isFinite(limit)?Math.floor(limit):0));
 for(const row of candidates.slice(0,64)){
  if(result.length>=count)break;
  if(!active())throw Error("Передача отменена");
  const key=mode(row);
  if(seen.has(key)||candidates.filter(x=>x.outputClipId===row.outputClipId).length!==1)continue;
  const exists=await available(row);
  if(!active())throw Error("Передача отменена");
  if(exists){seen.add(key);result.push(row);}
 }
 return result;
}
export function matchesDiagnosticDownloadClip(clip:RecordedClip,row:DiagnosticExportObservation):boolean{
 return validExportObservation(row)&&row.durationSeconds!==null&&!!row.outputClipId&&clip.id===row.outputClipId&&clip.mode==="diagnostic-export"&&clip.profile==="VP8"&&
    clip.blob.type==="video/webm"&&clip.blob.size===row.outputBytes&&clip.blob.size<=MAX_DIAGNOSTIC_EXPORT_BYTES;
}
export async function publishDiagnosticDownload(row:DiagnosticExportObservation,signal:AbortSignal,
 deps:{read:(id:string)=>Promise<RecordedClip>;send:(command:Command)=>Promise<Reply>;token:()=>string}={
 read:readPersistedClip,send:command=>bridge.diagnosticDownload(command),
 token:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join(""),
 }):Promise<{filename:string;bytes:number;journalSaved:boolean}>{
 const active=()=>{if(signal.aborted)throw Error("Передача отменена");};
 active();
 if(!validExportObservation(row)||!row.outputClipId||row.durationSeconds===null)throw Error("Нет подтверждённой длительности файла экспорта");
 const current=()=>readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row));
 if(!current())throw Error("Сохранённый экспорт изменён");
 const clip=await awaitEditorExportStep(deps.read(row.outputClipId),13500,signal,"Сохранённый WebM не загружен");
 active();
 if(!matchesDiagnosticDownloadClip(clip,row)||!current())
   throw Error("Сохранённый WebM изменён");
 const token=deps.token();
 if(!/^[a-f0-9]{32}$/.test(token))throw Error("Некорректный ID передачи");
 const send=(command:Command)=>{
  active();
  return awaitEditorExportStep(deps.send(command),command.action==="begin"?30000:8000,signal,"Android не подтвердил передачу");
 };
 let started=false,finished=false;
 try{
   started=true;
   const begin=await send({action:"begin",token,bytes:clip.blob.size});
   active();
   if(begin.accepted!==true)throw Error("Android не принял файл");
   for(let offset=0;offset<clip.blob.size;offset+=CHUNK){
     active();
     const bytes=new Uint8Array(await awaitEditorExportStep(readChunk(clip.blob.slice(offset,offset+CHUNK)),8000,signal,"Чтение блока"));
     active();
     if(bytes.length!==Math.min(CHUNK,clip.blob.size-offset))throw Error("Неполное чтение блока");
     let text="";
     for(let i=0;i<bytes.length;i++)text+=String.fromCharCode(bytes[i]!);
     const ack=await send({action:"append",token,offset,data:btoa(text)});
     active();
     if(ack.written!==offset+bytes.length)throw Error("Android не подтвердил блок");
   }
   // The public write is a commit boundary: don't start it for an obsolete
   // selection. Once issued, await its native acknowledgement as before.
   active();
   if(!current())throw Error("Сохранённый экспорт изменён");
   const result=await bounded(deps.send({action:"finish",token}),30000,"Android не подтвердил передачу");
   // Cancellation stops subsequent transfers, not a public commit already
   // acknowledged by Android. Persist this exact receipt to avoid duplicates.
   if(result.verified!==true||result.bytes!==clip.blob.size||result.filename!=="MULTICAM-diagnostic-"+token+".webm")
      throw Error("Downloads не подтвердил файл");
   finished=true;
   return {filename:result.filename,bytes:result.bytes,journalSaved:recordDiagnosticDownloadVerification(row,Date.now())};
 }finally{
   if(started&&!finished)void bounded(deps.send({action:"abort",token}),8000,"Освобождение передачи").catch(()=>undefined);
 }
}
