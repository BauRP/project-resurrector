import type { StabilizationProbeResult } from "./stabilization-probe";
import { decideStabilizationForRecordedMode } from "./stabilization-policy";
import { previewSensorObservation, previewFramesConfirmed, previewPhysicalObservation, previewImageObservation } from "./preview-sensor-observation";
import { cameraPassportContext } from "./camera-passport";

const KEY = "multicam-stabilization-evidence-v1";
export const STABILIZATION_EVIDENCE_LIMIT = 512;
const LIMIT = STABILIZATION_EVIDENCE_LIMIT;
const MAX_STORAGE_CHARS=768000;
interface SavedProbe { context: string; checkedAt: number; result: StabilizationProbeResult }
function valid(value: unknown): value is SavedProbe {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<SavedProbe>;
  const r = row.result;
  if (!r || typeof r.cameraId !== "string" || !r.cameraId || r.cameraId.length > 512 ||
      typeof row.context !== "string" || row.context.length > 2048 ||
      typeof row.checkedAt !== "number" || !Number.isFinite(row.checkedAt) || row.checkedAt <= 0 ||
      !Number.isSafeInteger(r.width) || !Number.isSafeInteger(r.height) ||
      !Number.isFinite(r.fpsRequested) || r.fpsRequested <= 0) return false;
  // Only evidence validated against the actual tested mode is durable.
  return decideStabilizationForRecordedMode(r,{cameraId:r.cameraId,width:r.width,height:r.height,fps:r.fpsRequested}).systemState !== "unknown";
}
function read(): SavedProbe[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || raw.length > MAX_STORAGE_CHARS) return [];
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(valid).slice(-LIMIT) : [];
  } catch { return []; }
}
const identity = (r:StabilizationProbeResult) => JSON.stringify([r.cameraId,r.width,r.height,r.fpsRequested]);
export function loadStabilizationEvidence(): StabilizationProbeResult[] {
  const context = cameraPassportContext();
  return read().filter(row=>row.context===context).map(row=>row.result);
}
/** Failed/unknown probes do not erase earlier genuine CaptureResult evidence. */
export function saveStabilizationEvidence(result:StabilizationProbeResult, checkedAt=Date.now()): boolean {
  const row:SavedProbe={context:cameraPassportContext(),checkedAt,result};
  if (!valid(row)) return false;
  try {
    const current = read();
    const key = identity(result);
    if(current.some(p=>p.context===row.context && identity(p.result)===key &&
      (p.checkedAt>checkedAt || (previewFramesConfirmed(p.result)&&!previewFramesConfirmed(result)) ||
       ((previewImageObservation(p.result)?.matched??0)>0&&(previewImageObservation(result)?.matched??0)===0)))) return false;
    // Persist only known fields: no vendor text/path or arbitrary bridge payload.
    const {cameraId,width,height,fpsRequested,source,selected,state,eisDeclared,previewDeclared,oisDeclared,framesObserved,confirmations,captureResultEis,captureResultOis,fpsRangeApplied,fpsRangeMin,fpsRangeMax}=result;
    const sensorObservation=previewSensorObservation(result);
    const physicalObservation=previewPhysicalObservation(result);
    const imageObservation=previewImageObservation(result);
    const clean:StabilizationProbeResult={
      cameraId,width,height,fpsRequested,source,selected,state,eisDeclared,previewDeclared,oisDeclared,
      ...(framesObserved!==undefined?{framesObserved}:{}),
      ...(confirmations!==undefined?{confirmations}:{}),
      ...(captureResultEis!==undefined?{captureResultEis}:{}),
      ...(captureResultOis!==undefined?{captureResultOis}:{}),
      ...(fpsRangeApplied!==undefined?{fpsRangeApplied}:{}),
      ...(fpsRangeMin!==undefined?{fpsRangeMin}:{}),
      ...(fpsRangeMax!==undefined?{fpsRangeMax}:{}),
      ...(sensorObservation!==undefined?{sensorObservation}:{}),
      ...(physicalObservation!==undefined?{physicalObservation}:{}),
      ...(imageObservation!==undefined?{imageObservation}:{}),
      recordedFileVerified:false,message:"Сохранён результат тестовой Camera2-сессии; видеофайл не проверен."
    };
    // Keep the larger multi-mode journal within a bounded storage budget.
    // Do not write a payload that the next read would reject entirely.
    const next=[...current.filter(p=>p.context!==row.context||identity(p.result)!==key),{...row,result:clean}];
    // Evict old device contexts first, then weaker declarations, then
    // sensor-only evidence. Keep the newest exact measured images longest.
    const rank=(p:SavedProbe)=>p.context!==row.context?0:(previewImageObservation(p.result)?.matched??0)>0?3:previewFramesConfirmed(p.result)?2:1;
    const evict=()=>{
      let index=0;
      for(let i=1;i<next.length;i++)if(rank(next[i]!)<rank(next[index]!)||(rank(next[i]!)===rank(next[index]!)&&next[i]!.checkedAt<next[index]!.checkedAt))index=i;
      next.splice(index,1);
    };
    while(next.length>LIMIT)evict();
    let encoded=JSON.stringify(next);
    while(encoded.length>MAX_STORAGE_CHARS&&next.length>1){evict();encoded=JSON.stringify(next);}
    if(!next.some(p=>p.context===row.context&&identity(p.result)===key))return false;
    if(encoded.length>MAX_STORAGE_CHARS)return false;
    localStorage.setItem(KEY,encoded);
    return true;
  } catch { return false; }
}
