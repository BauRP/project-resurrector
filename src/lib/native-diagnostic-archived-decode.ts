import {registerPlugin} from "@capacitor/core";
import {bounded} from "./async";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {readChunk} from "./native-diagnostic-download";
import {readPersistedClip,type RecordedClip} from "./clip-persistence";
import {matchesImportedDiagnosticClip} from "./native-diagnostic-export";
import {validObservation,readDiagnosticEditorObservations,type DiagnosticEditorObservation} from "./diagnostic-media-observations";
import {validDiagnosticFrameDecodeProof,persistDiagnosticFrameDecodeProof,type DiagnosticFrameDecodeProof,type DiagnosticFrameDecodeResult} from "./native-diagnostic-frame-decode";
type Command={action:"begin"|"append"|"finish"|"abort";token:string;captureId?:number;format?:"mp4";bytes?:number;offset?:number;data?:string};
type Reply=Partial<DiagnosticFrameDecodeResult>&{accepted?:boolean;written?:number};
const bridge=registerPlugin<{diagnosticWebmDecode(command:Command):Promise<Reply>;cancelDiagnosticWebmDecode(command:{token:string}):Promise<void>}>("NativeCapture");
function stillCurrent(row:DiagnosticEditorObservation){
 return readDiagnosticEditorObservations().some(x=>x.captureId===row.captureId&&x.cameraId===row.cameraId&&x.width===row.width&&x.height===row.height&&x.fps===row.fps&&x.bytes===row.bytes&&x.checkedAt===row.checkedAt&&x.decodedWidth===row.decodedWidth&&x.decodedHeight===row.decodedHeight&&x.durationSeconds===row.durationSeconds);
}
/** The caller has already linked this retained editor import to the durable
 * native journal and requested an explicit, foreground read-only check. */
export async function decodeArchivedDiagnosticMp4(row:DiagnosticEditorObservation,signal:AbortSignal,
 deps:{read:(id:string)=>Promise<RecordedClip>;send:(command:Command)=>Promise<Reply>;cancel:(command:{token:string})=>Promise<void>;token:()=>string}={
 read:readPersistedClip,send:command=>bridge.diagnosticWebmDecode(command),cancel:command=>bridge.cancelDiagnosticWebmDecode(command),
 token:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")
 },acceptProof:(proof:DiagnosticFrameDecodeProof)=>boolean=()=>true):Promise<DiagnosticFrameDecodeProof>{
 const active=()=>{if(signal.aborted)throw Error("Проверка отменена");};
 active();
 if(!validObservation(row)||!stillCurrent(row)||row.bytes>32*1024*1024)throw Error("Архивная запись изменена");
 const clip=await awaitEditorExportStep(deps.read("native-diagnostic-"+row.captureId),13500,signal,"Архивный MP4 не загружен");active();
 if(!matchesImportedDiagnosticClip(clip,row)||!stillCurrent(row))throw Error("Архивная запись изменена");
 const token=deps.token();if(!/^[a-f0-9]{32}$/.test(token))throw Error("Некорректный ID");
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
   active();const bytes=new Uint8Array(await awaitEditorExportStep(readChunk(clip.blob.slice(offset,offset+128*1024)),8000,signal,"Чтение MP4"));active();
   if(bytes.length!==Math.min(128*1024,clip.blob.size-offset))throw Error("Неполное чтение файла");
   let data="";for(let i=0;i<bytes.length;i++)data+=String.fromCharCode(bytes[i]!);
   const ack=await send({action:"append",token,offset,data:btoa(data)});active();
   if(ack.written!==offset+bytes.length)throw Error("Неполная передача");
  }
  const result=await send({action:"finish",token,captureId:row.captureId,format:"mp4"});active();
  const proof={...result,cameraId:row.cameraId,fps:row.fps,checkedAt:Date.now()};
  if(!validDiagnosticFrameDecodeProof(proof)||proof.captureId!==row.captureId||proof.bytes!==row.bytes||proof.width!==row.width||proof.height!==row.height||!stillCurrent(row)||!acceptProof(proof))throw Error("Полное декодирование MP4 не подтверждено");
  persistDiagnosticFrameDecodeProof(proof);return proof;
 }finally{signal.removeEventListener("abort",cancel);cancel();void bounded(deps.send({action:"abort",token}),8000,"Освобождение декодера").catch(()=>undefined);}
}
