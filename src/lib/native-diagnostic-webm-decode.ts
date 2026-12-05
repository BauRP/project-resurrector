import {registerPlugin} from "@capacitor/core";
import {bounded} from "./async";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {readPersistedClip,type RecordedClip} from "./clip-persistence";
import {readChunk} from "./native-diagnostic-download";
import {validExportObservation,readDiagnosticExportObservations,sameDiagnosticExportFile,type DiagnosticExportObservation} from "./diagnostic-media-observations";
import type {DiagnosticFrameDecodeResult} from "./native-diagnostic-frame-decode";
type Command={action:"begin"|"append"|"finish"|"abort";token:string;captureId?:number;bytes?:number;offset?:number;data?:string};
type Reply=Partial<DiagnosticFrameDecodeResult>&{accepted?:boolean;written?:number};
import {WEBM_DECODE_KEY,readDiagnosticWebmDecodeProofs,type DiagnosticWebmDecodeProof} from "./diagnostic-full-decode-evidence";
export {readDiagnosticWebmDecodeProofs,type DiagnosticWebmDecodeProof} from "./diagnostic-full-decode-evidence";
const bridge=registerPlugin<{diagnosticWebmDecode(command:Command):Promise<Reply>;cancelDiagnosticWebmDecode(command:{token:string}):Promise<void>}>("NativeCapture");
export function confirmedWebmDecode(row:DiagnosticExportObservation,result:Reply):boolean{
 return validExportObservation(row)&&!!row.outputClipId&&result.captureId===row.captureId&&result.bytes===row.outputBytes&&
 result.width===row.outputWidth&&result.height===row.outputHeight&&result.complete===true&&result.inputEnded===true&&
 result.outputEnded===true&&result.reason==="completed"&&typeof result.submitted==="number"&&Number.isSafeInteger(result.submitted)&&
 result.submitted>=2&&result.submitted<=600&&result.decoded===result.submitted;
}
export async function runDiagnosticWebmDecode(row:DiagnosticExportObservation,signal:AbortSignal,
 deps:{read:(id:string)=>Promise<RecordedClip>;send:(command:Command)=>Promise<Reply>;cancel:(command:{token:string})=>Promise<void>;token:()=>string}={
 read:readPersistedClip,send:command=>bridge.diagnosticWebmDecode(command),cancel:command=>bridge.cancelDiagnosticWebmDecode(command),
 token:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")
 }):Promise<DiagnosticWebmDecodeProof>{
 const active=()=>{if(signal.aborted)throw Error("Проверка отменена");};
 active();
 if(!row.outputClipId||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw Error("Экспорт изменился");
 const clip=await awaitEditorExportStep(deps.read(row.outputClipId),13500,signal,"Архивный WebM не загружен");
 active();
 if(clip.id!==row.outputClipId||clip.mode!=="diagnostic-export"||clip.profile!=="VP8"||clip.blob.type!=="video/webm"||clip.blob.size!==row.outputBytes||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw Error("WebM изменён");
 const token=deps.token();if(!/^[a-f0-9]{32}$/.test(token))throw Error("Некорректная проверка");
 const cancel=()=>{void deps.cancel({token}).catch(()=>undefined);};
 const send=(command:Command)=>{
  active();
  return awaitEditorExportStep(deps.send(command),command.action==="finish"?20000:8000,signal,"Android не подтвердил проверку");
 };
 signal.addEventListener("abort",cancel,{once:true});
 try{
  const begin=await send({action:"begin",token,bytes:clip.blob.size});active();
  if(begin.accepted!==true)throw Error("Android не принял файл");
  for(let offset=0;offset<clip.blob.size;offset+=128*1024){
   active();const bytes=new Uint8Array(await awaitEditorExportStep(readChunk(clip.blob.slice(offset,offset+128*1024)),8000,signal,"Чтение WebM"));active();
   if(bytes.length!==Math.min(128*1024,clip.blob.size-offset))throw Error("Неполное чтение файла");
   let data="";for(let i=0;i<bytes.length;i++)data+=String.fromCharCode(bytes[i]!);
   const ack=await send({action:"append",token,offset,data:btoa(data)});active();
   if(ack.written!==offset+bytes.length)throw Error("Неполная передача");
  }
  const result=await send({action:"finish",token,captureId:row.captureId});active();
  if(!confirmedWebmDecode(row,result)||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw Error("Полное декодирование WebM не подтверждено");
  const proof={output:row,frames:result.decoded!,checkedAt:Date.now()};
  localStorage.setItem(WEBM_DECODE_KEY,JSON.stringify([...readDiagnosticWebmDecodeProofs().filter(x=>x.output.outputClipId!==row.outputClipId),proof].slice(-64)));
  return proof;
 }finally{
  signal.removeEventListener("abort",cancel);cancel();
  void bounded(deps.send({action:"abort",token}),8000,"Освобождение декодера").catch(()=>undefined);
 }
}
