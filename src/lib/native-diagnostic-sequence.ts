import type {NativeCaptureStatus} from "./native-capture";
import type {NativeAuditHistory} from "./native-audit-report";
import type {InitialAuditMode} from "./initial-audit-recording-evidence";
import {confirmedInitialAuditRecordingRow,conflictingAuditCaptureIds} from "./initial-audit-recording-evidence";

export function validDiagnosticMode(mode:InitialAuditMode):boolean{
 if(!/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(mode.size))return false;
 const [w,h]=mode.size.split("x").map(Number);
 return typeof mode.cameraId==="string" && !!mode.cameraId && w!==undefined && h!==undefined &&
 Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>=160&&h>=120&&w<=3840&&h<=2160&&
 [24,25,30,60].includes(mode.fps);
}
export function diagnosticClipDisposition(status:NativeCaptureStatus,previousId:number,mode:InitialAuditMode,expectedId?:number):
 "wait"|"foreign"|"failed"|"finished" {
 const id=status.captureId;
 if(!Number.isSafeInteger(id)||id===undefined||id<=previousId)return "wait";
 if((expectedId!==undefined&&id!==expectedId)||status.diagnosticClip!==true||
 status.cameraId!==mode.cameraId||status.width+"x"+status.height!==mode.size||status.fps!==mode.fps)return "foreign";
 if(status.captureServiceActive!==false)return "wait";
 return status.state==="saved"?"finished":
 ["error","interrupted","saved_interrupted","idle","stopped"].includes(status.state)?"failed":"wait";
}
export function durableDiagnosticClip(history:NativeAuditHistory,id:number,mode:InitialAuditMode,expectedBytes?:number):boolean{
 if(!Array.isArray(history.entries))return false;
 const rows=[...(Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[]),...history.entries.slice(-24)];
 if(conflictingAuditCaptureIds(rows).has(id))return false;
 // A partially populated old archive row must not hide a complete
 // journal row for the same capture. Explicit conflicts were rejected above.
 return rows.some(r=>r&&r["captureId"]===id&&r["diagnosticClip"]===true&&r["state"]==="saved"&&
 r["cameraId"]===mode.cameraId&&r["width"]+"x"+r["height"]===mode.size&&r["fps"]===mode.fps&&
 r["evidenceVersion"]===2&&r["audioRequested"]===false&&
 (expectedBytes===undefined||r["savedBytes"]===expectedBytes)&&confirmedInitialAuditRecordingRow(r));
}
/** Foreground-only bounded wait. Never start the next clip on an old ack,
 * another session, a failed result, or before Android service destruction. */
export async function waitForDiagnosticClip(input:{
 previousId:number;mode:InitialAuditMode;initial:NativeCaptureStatus;
 status:()=>Promise<NativeCaptureStatus>;history:()=>Promise<NativeAuditHistory>;
 sleep:()=>Promise<void>;now:()=>number;continue:()=>boolean;
 onStatus:(s:NativeCaptureStatus)=>void;
}):Promise<"recorded"|"failed"|"cancelled"|"unknown">{
 if(!validDiagnosticMode(input.mode)||!Number.isSafeInteger(input.previousId)||input.previousId<0)return "unknown";
 const deadline=input.now()+45000;
 let current=input.initial;
 let expectedId:number|undefined;
 for(let n=0;n<60&&input.now()<deadline;n++){
  if(!input.continue())return "cancelled";
  const disposition=diagnosticClipDisposition(current,input.previousId,input.mode,expectedId);
  if(disposition==="foreign")return "unknown";
  const id=current.captureId;
  if(id!==undefined&&Number.isSafeInteger(id)&&id>input.previousId)expectedId=id;
  // Do not publish an old service acknowledgement over the new capture.
  if(expectedId===undefined||id===expectedId)input.onStatus(current);
  if(disposition==="failed")return "failed";
  if(disposition==="finished"&&expectedId!==undefined){
    const journal=await input.history();
    if(!input.continue())return "cancelled";
    if(input.now()>=deadline)return "unknown";
    return Number.isSafeInteger(current.savedBytes)&&current.savedBytes>0&&
      durableDiagnosticClip(journal,expectedId,input.mode,current.savedBytes)?"recorded":"failed";
  }
  await input.sleep();
  if(!input.continue()||input.now()>=deadline)return input.continue()?"unknown":"cancelled";
  current=await input.status();
 }
 return "unknown";
}
