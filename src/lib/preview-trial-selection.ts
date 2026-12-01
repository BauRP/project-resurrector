import {cameraPassportContext} from "./camera-passport";
import {stabilizationTrialKey,type StabilizationTrial} from "./stabilization-trial-plan";
const KEY="multicam-preview-trial-selection-v1";
export type PreviewSelection={cameraId:string;modeKey:string};
const empty=():PreviewSelection=>({cameraId:"",modeKey:""});
export function sanitizePreviewSelection(value:unknown):PreviewSelection{
 if(!value||typeof value!=="object"||Array.isArray(value))return empty();
 const {cameraId,modeKey}=value as Partial<PreviewSelection>;
 if(typeof cameraId!=="string"||cameraId.length>512||typeof modeKey!=="string"||modeKey.length>1024)return empty();
 if(!cameraId)return empty();
 if(!modeKey)return {cameraId,modeKey:""};
 try{
  const tuple:unknown=JSON.parse(modeKey);
  if(Array.isArray(tuple)&&tuple.length===4&&tuple[0]===cameraId&&tuple.slice(1).every(v=>Number.isSafeInteger(v)&&v>0))
   return {cameraId,modeKey:JSON.stringify(tuple)};
 }catch{/* invalid mode */}
 return {cameraId,modeKey:"invalid"};
}
export function readPreviewSelection():PreviewSelection{
 try{
  const raw=localStorage.getItem(KEY);if(!raw||raw.length>4096)return empty();
  const data=JSON.parse(raw);
  return data?.context===cameraPassportContext()?sanitizePreviewSelection(data.selection):empty();
 }catch{return empty();}
}
export function savePreviewSelection(selection:PreviewSelection):void{
 try{localStorage.setItem(KEY,JSON.stringify({context:cameraPassportContext(),selection:sanitizePreviewSelection(selection)}));}catch{/* local preference only */}
}
export function previewSelectionMissing(selection:PreviewSelection,cameraIds:readonly string[],trials:readonly StabilizationTrial[]):boolean{
 return !!selection.cameraId&&(!cameraIds.includes(selection.cameraId)||(!!selection.modeKey&&!trials.some(t=>stabilizationTrialKey(t)===selection.modeKey&&t.cameraId===selection.cameraId)));
}
