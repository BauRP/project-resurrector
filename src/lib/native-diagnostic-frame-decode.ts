import {registerPlugin} from "@capacitor/core";
import {awaitEditorExportStep} from "./editor-export-deadline";
import type {NativeCaptureStatus} from "./native-capture";
export interface DiagnosticFrameDecodeResult {
 captureId:number;bytes:number;width:number;height:number;submitted:number;decoded:number;
 inputEnded:boolean;outputEnded:boolean;complete:boolean;reason:string;
}
export interface DiagnosticFrameDecodeProof extends DiagnosticFrameDecodeResult {
 cameraId:string;fps:number;checkedAt:number;
}
const KEY="multicam-diagnostic-frame-decode-v1";
export function persistDiagnosticFrameDecodeProof(proof:DiagnosticFrameDecodeProof):void{
 if(!validDiagnosticFrameDecodeProof(proof))throw Error("Недостоверные результаты");
 const rows=readDiagnosticFrameDecodeProofs().filter(p=>p.captureId!==proof.captureId);
 localStorage.setItem(KEY,JSON.stringify([...rows,proof].slice(-64)));
}
const bridge=registerPlugin<{
 diagnosticFrameDecode(options:{captureId:number;token:string}):Promise<DiagnosticFrameDecodeResult>;
 cancelDiagnosticFrameDecode(options:{token:string}):Promise<void>;
}>("NativeCapture");
const positive=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0;
/** A complete MP4 timeline traversal is an independent count of encoded
 * samples. Missing legacy totals are not fabricated; an explicit complete
 * count must agree with the full decoder's input/output count. */
export function matchesCompleteMp4Timeline(completed:unknown,samples:unknown,submitted:number):boolean{
 return completed!==true||(typeof samples==="number"&&Number.isSafeInteger(samples)&&samples>=2&&samples===submitted);
}
export function confirmedFrameDecode(result:DiagnosticFrameDecodeResult,status:NativeCaptureStatus):boolean{
 return !!result&&status.state==="saved"&&status.diagnosticClip===true&&status.captureServiceActive===false&&
 positive(status.captureId)&&positive(status.savedBytes)&&positive(status.width)&&positive(status.height)&&
 result.captureId===status.captureId&&result.bytes===status.savedBytes&&result.width===status.width&&result.height===status.height&&
 result.complete===true&&result.inputEnded===true&&result.outputEnded===true&&result.reason==="completed"&&
 positive(result.submitted)&&result.submitted>=2&&result.submitted<=600&&result.decoded===result.submitted&&
 matchesCompleteMp4Timeline(status.mp4TimelineCompleted,status.mp4TimelineSamples,result.submitted);
}
export function validDiagnosticFrameDecodeProof(x:unknown):x is DiagnosticFrameDecodeProof{
 if(!x||typeof x!=="object")return false;
 const p=x as DiagnosticFrameDecodeProof;
 return positive(p.captureId)&&positive(p.bytes)&&p.bytes>=1024&&p.bytes<=32*1024*1024&&positive(p.width)&&positive(p.height)&&
 p.width>=160&&p.width<=3840&&p.height>=120&&p.height<=2160&&
 typeof p.cameraId==="string"&&!!p.cameraId&&positive(p.fps)&&positive(p.checkedAt)&&
 p.complete===true&&p.inputEnded===true&&p.outputEnded===true&&p.reason==="completed"&&
 positive(p.submitted)&&p.submitted>=2&&p.submitted<=600&&p.decoded===p.submitted;
}
export function readDiagnosticFrameDecodeProofs():DiagnosticFrameDecodeProof[]{
 try{
  const raw=localStorage.getItem(KEY);
  if(!raw||raw.length>65536)return [];
  const rows:unknown=JSON.parse(raw);
  return Array.isArray(rows)?rows.slice(-64).filter(validDiagnosticFrameDecodeProof):[];
 }catch{return [];}
}
export function currentDiagnosticFrameDecodeProof(status:NativeCaptureStatus|null,rows=readDiagnosticFrameDecodeProofs()):DiagnosticFrameDecodeProof|null{
 if(!status)return null;
 const matching=rows.filter(p=>p.captureId===status.captureId);
 if(matching.some(p=>!validDiagnosticFrameDecodeProof(p)||!confirmedFrameDecode(p,status)||p.cameraId!==status.cameraId||p.fps!==status.fps||p.submitted!==matching[0]?.submitted))return null;
 return matching.sort((a,b)=>b.checkedAt-a.checkedAt)[0]??null;
}
export async function runDiagnosticFrameDecode(status:NativeCaptureStatus,signal:AbortSignal,
 deps:{decode:(options:{captureId:number;token:string})=>Promise<DiagnosticFrameDecodeResult>;cancel:(options:{token:string})=>Promise<void>;token:()=>string}={
 decode:options=>bridge.diagnosticFrameDecode(options),cancel:options=>bridge.cancelDiagnosticFrameDecode(options),
 token:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")
 },acceptProof:(proof:DiagnosticFrameDecodeProof)=>boolean=()=>true):Promise<DiagnosticFrameDecodeProof>{
 if(signal.aborted||status.state!=="saved"||status.diagnosticClip!==true||status.captureServiceActive!==false||
 !positive(status.captureId)||!positive(status.savedBytes)||!positive(status.width)||!positive(status.height)||
 !status.cameraId||!positive(status.fps))throw Error("Нет готовой диагностической записи");
 const token=deps.token();if(!/^[a-f0-9]{32}$/.test(token))throw Error("Некорректный ID проверки");
 const cancel=()=>{void deps.cancel({token}).catch(()=>undefined);};
 signal.addEventListener("abort",cancel,{once:true});
 try{
  const result=await awaitEditorExportStep(deps.decode({captureId:status.captureId,token}),20000,signal,"Android не подтвердил декодирование");
  if(signal.aborted||!confirmedFrameDecode(result,status))throw Error("Полное декодирование не подтверждено");
  const proof:DiagnosticFrameDecodeProof={...result,cameraId:status.cameraId,fps:status.fps,checkedAt:Date.now()};
  if(!validDiagnosticFrameDecodeProof(proof)||!acceptProof(proof))throw Error("Полное декодирование не подтверждено сохранённым журналом");
  persistDiagnosticFrameDecodeProof(proof);
  return proof;
 }catch(error){
  // Preserve the diagnostic-specific failure contract while still
  // interrupting the native wait immediately on cancellation.
  if(signal.aborted)throw Error("Полное декодирование не подтверждено: проверка отменена");
  throw error;
 }finally{signal.removeEventListener("abort",cancel);cancel();}
}
