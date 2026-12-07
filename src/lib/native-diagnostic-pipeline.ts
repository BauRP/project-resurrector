import {awaitEditorExportStep} from "./editor-export-deadline";
import type {NativeCaptureStatus} from "./native-capture";
import type {DiagnosticEditorObservation} from "./native-diagnostic-editor";
import type {DiagnosticExportObservation} from "./native-diagnostic-export";
import {validObservation,validExportObservation,diagnosticExportDurationMatches,consistentDiagnosticEditors,consistentDiagnosticExports} from "./diagnostic-media-observations";
export type DiagnosticPipelineStage="editor"|"export";
function sameCapture(status:NativeCaptureStatus,row:DiagnosticEditorObservation):boolean{
 return validObservation(row)&&row.captureId===status.captureId&&row.cameraId===status.cameraId&&
   row.width===status.width&&row.height===status.height&&row.fps===status.fps&&row.bytes===status.savedBytes;
}
function matchesExport(row:DiagnosticEditorObservation,result:DiagnosticExportObservation):boolean{
 return validExportObservation(result)&&result.captureId===row.captureId&&result.cameraId===row.cameraId&&
   result.width===row.width&&result.height===row.height&&result.fps===row.fps&&result.checkedAt>=row.checkedAt&&
   diagnosticExportDurationMatches(row.durationSeconds,result.durationSeconds);
}
/** A saved diagnostic clip can advance to a new mode only if the previous
 * media stages have matching evidence. This is bounded historical coverage,
 * not a claim of current file existence or complete frame verification. */
export function completedDiagnosticPipeline(status:NativeCaptureStatus,editors:readonly DiagnosticEditorObservation[],exports:readonly DiagnosticExportObservation[],requireThreePositions=false):boolean{
 if(status.state!=="saved"||status.diagnosticClip!==true||status.captureServiceActive!==false)return false;
 const sourceRows=consistentDiagnosticEditors(editors).filter(row=>row.captureId===status.captureId);
 const outputRows=consistentDiagnosticExports(exports).filter(row=>row.captureId===status.captureId);
 if(sourceRows.some(row=>!sameCapture(status,row))||outputRows.some(row=>row.cameraId!==status.cameraId||
   row.width!==status.width||row.height!==status.height||row.fps!==status.fps))return false;
 return sourceRows.some(row=>(!requireThreePositions||row.verifiedSeekFrames===2)&&outputRows.some(result=>matchesExport(row,result)&&(!requireThreePositions||result.verifiedSeekFrames===2)));
}
export async function runDiagnosticPipeline(
 status:NativeCaptureStatus,signal:AbortSignal,onStage:(stage:DiagnosticPipelineStage,progress:number)=>void,
 deps:{
  importClip:(status:NativeCaptureStatus,signal:AbortSignal)=>Promise<DiagnosticEditorObservation>;
  render:(row:DiagnosticEditorObservation,signal:AbortSignal,progress:(n:number)=>void)=>Promise<DiagnosticExportObservation>;
  canContinue:()=>boolean|Promise<boolean>;
 }
):Promise<DiagnosticExportObservation>{
 const active=()=>{if(signal.aborted)throw Error("Диагностика остановлена");};
 const check=async()=>{
  active();
  const allowed=await awaitEditorExportStep(Promise.resolve(deps.canContinue()),18000,signal,"Состояние диагностики не подтверждено").catch(error=>{active();throw error;});
  active();
  if(!allowed)throw Error("Диагностика отложена: камера или ресурсы заняты");
 };
 await check();
 if(status.state!=="saved"||status.diagnosticClip!==true||status.captureServiceActive!==false||
    !Number.isSafeInteger(status.captureId)||(status.captureId??0)<=0)throw Error("Нет завершённой видеопробы");
 onStage("editor",0);
 const row=await deps.importClip(status,signal);
 active();
 if(!sameCapture(status,row))throw Error("Результат редактора недостоверен или относится к другой записи");
 onStage("editor",100);
 await check();
 onStage("export",0);
 let rendering=true;
 const result=await (async()=>{
   try{return await deps.render(row,signal,n=>{if(rendering&&!signal.aborted&&Number.isFinite(n))onStage("export",Math.max(0,Math.min(99,n)));});}
   finally{rendering=false;}
 })();
 active();
 if(!matchesExport(row,result))throw Error("Результат экспорта недостоверен или относится к другой записи");
 onStage("export",100);
 return result;
}
