import type { StabilizationProbeResult } from "./stabilization-probe";
import { decideStabilizationForRecordedMode } from "./stabilization-policy";

/** Snapshot of one actual matching CaptureResult. Not a manual-control range,
 * autofocus speed, recording, or successful exposure adjustment. */
export function previewFramesConfirmed(result:StabilizationProbeResult):boolean {
 const decision=decideStabilizationForRecordedMode(result,{cameraId:result.cameraId,width:result.width,height:result.height,fps:result.fpsRequested});
 if(decision.systemState==="test-confirmed")return true;
 // A baseline session without declared stabilization can still prove that
 // preview frames arrived. Legacy declaration-only results cannot.
 return decision.systemState==="explicitly-unavailable" &&
   result.fpsRangeApplied===true && Number.isSafeInteger(result.fpsRangeMin) &&
   (result.fpsRangeMin??0)>0 && (result.fpsRangeMin??0)<=result.fpsRequested &&
   result.fpsRangeMax===result.fpsRequested &&
   Number.isSafeInteger(result.framesObserved) && Number.isSafeInteger(result.confirmations) &&
   (result.confirmations??0)>=3 && (result.framesObserved??0)>=(result.confirmations??0);
}
export function previewSensorObservation(result:StabilizationProbeResult):NonNullable<StabilizationProbeResult["sensorObservation"]>|undefined {
 if(!previewFramesConfirmed(result))return undefined;
 const s=result.sensorObservation;
 if(!s||typeof s!=="object"||Array.isArray(s))return undefined;
 const out:NonNullable<StabilizationProbeResult["sensorObservation"]>={};
 const integer=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
 if(integer(s.iso,1,10000000))out.iso=s.iso;
 if(integer(s.exposureNs,1,60000000000))out.exposureNs=s.exposureNs;
 if(typeof s.focusDiopters==="number"&&Number.isFinite(s.focusDiopters)&&s.focusDiopters>=0)out.focusDiopters=s.focusDiopters;
 if(integer(s.afState,0,6))out.afState=s.afState;
 if(integer(s.aeState,0,5))out.aeState=s.aeState;
 if(integer(s.awbState,0,3))out.awbState=s.awbState;
 if(integer(s.frameDurationNs,1,60000000000))out.frameDurationNs=s.frameDurationNs;
 if(integer(s.sensorIntervals,2,11)&&integer(s.sensorSpanNs,1,22000000000)&&s.sensorIntervals*1000000000/s.sensorSpanNs<=1000){
  out.sensorIntervals=s.sensorIntervals;out.sensorSpanNs=s.sensorSpanNs;
 }
 return Object.keys(out).length?out:undefined;
}

/** Sensor timestamp cadence, not encoded-file FPS or a full duration test. */
export function previewSensorSampleFps(result:StabilizationProbeResult):number|null {
 const s=previewSensorObservation(result);
 return s?.sensorIntervals!==undefined&&s.sensorSpanNs!==undefined
  ? Math.round(s.sensorIntervals*10000000000/s.sensorSpanNs)/10 : null;
}

/** Actual active physical members observed during the short logical-camera
 * probe. Never infer an ID from characteristics or missing vendor keys. */
export function previewPhysicalObservation(result:StabilizationProbeResult):NonNullable<StabilizationProbeResult["physicalObservation"]>|undefined{
 if(!previewFramesConfirmed(result))return undefined;
 const p=result.physicalObservation,confirmed=result.confirmations;
 if(!p||!Array.isArray(p.members)||p.members.length>12||!Number.isSafeInteger(confirmed)||confirmed===undefined||confirmed<3||confirmed>12||
 !Number.isSafeInteger(p.unknownFrames)||p.unknownFrames<0||p.unknownFrames>confirmed)return undefined;
 const ids=new Set<string>(),members:{id:string;frames:number}[]=[];let total=p.unknownFrames;
 for(const m of p.members){
  if(!m||typeof m.id!=="string"||!m.id||m.id.length>512||m.id===result.cameraId||ids.has(m.id)||
     !Number.isSafeInteger(m.frames)||m.frames<1||m.frames>confirmed)return undefined;
  ids.add(m.id);total+=m.frames;members.push({id:m.id,frames:m.frames});
 }
 return total===confirmed?{members,unknownFrames:p.unknownFrames}:undefined;
}
/** Reconcile old observations with current declarations without inventing
 * a member when the catalogue has changed. Missing/removed IDs count unknown. */
export function currentPreviewPhysicalObservation(result:StabilizationProbeResult,declared:readonly string[]|undefined){
 const p=previewPhysicalObservation(result);
 if(!p||!Array.isArray(declared)||!declared.length)return undefined;
 const current=new Set(declared),members=p.members.filter(m=>current.has(m.id));
 return {members,unknownFrames:p.unknownFrames+p.members.filter(m=>!current.has(m.id)).reduce((n,m)=>n+m.frames,0)};
}

/** A CaptureResult alone is not proof of an actual ImageReader buffer. */
export function previewImageObservation(result:StabilizationProbeResult):NonNullable<StabilizationProbeResult["imageObservation"]>|undefined{
 if(!previewFramesConfirmed(result))return undefined;
 const image=result.imageObservation;
 if(!image||!Number.isSafeInteger(image.received)||image.received<0||image.received>24||
    !Number.isSafeInteger(image.matched)||image.matched<0||image.matched>image.received||
    image.matched>(result.confirmations??0))return undefined;
 return {received:image.received,matched:image.matched};
}

export function physicalPreviewCoverage(cameraId:string,declared:readonly string[]|undefined,results:readonly StabilizationProbeResult[]){
 const members=[...new Set((declared??[]).filter(id=>typeof id==="string"&&id.length>0&&id.length<=512&&id!==cameraId))].slice(0,64);
 const observations=new Map(members.map(id=>[id,new Set<string>()]));
 for(const row of results){
  if(row.cameraId!==cameraId)continue;
  const actual=currentPreviewPhysicalObservation(row,members);
  if(!actual)continue;
  const mode=JSON.stringify([row.width,row.height,row.fpsRequested]);
  for(const member of actual.members)observations.get(member.id)?.add(mode);
 }
 return members.map(id=>({id,observedModes:observations.get(id)!.size}));
}
