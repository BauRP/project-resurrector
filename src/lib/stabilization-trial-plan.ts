import type { NativeCameraProfile } from "./native";
import type { StabilizationProbeResult } from "./stabilization-probe";
import { previewFramesConfirmed,previewImageObservation } from "./preview-sensor-observation";
export interface StabilizationTrial {cameraId:string;width:number;height:number;fps:number}
export const stabilizationTrialKey=(t:StabilizationTrial)=>JSON.stringify([t.cameraId,t.width,t.height,t.fps]);
/** Empty selection means all pending modes. A stale exact selection must
 * never silently switch to another lens or configuration. */
export function selectStabilizationTrials(trials:readonly StabilizationTrial[],key:string):StabilizationTrial[]{
 return key?trials.filter(t=>stabilizationTrialKey(t)===key):[...trials];
}
/** Small, per-lens preview trials only. The native YUV and AE declarations
 * must still be checked before opening a session. No capture files. */
export function stabilizationTrialPlan(profiles:readonly NativeCameraProfile[], saved:readonly StabilizationProbeResult[],requireImage=false):StabilizationTrial[]{
 const trials:StabilizationTrial[]=[];
 const keys=new Set<string>();
 const confirmed=new Set(saved.filter(p=>previewFramesConfirmed(p)&&(!requireImage||(previewImageObservation(p)?.matched??0)>0)).map(p=>stabilizationTrialKey({cameraId:p.cameraId,width:p.width,height:p.height,fps:p.fpsRequested})));
 for(const c of profiles.slice(0,64)){
  if(!c?.cameraId||!Array.isArray(c.sizes)||!Array.isArray(c.fpsRanges))continue;
  const ranges=c.fpsRanges.map(r=>typeof r==="string"?r.split("-").map(Number):[]).filter(r=>r.length===2&&r.every(Number.isSafeInteger)&&r[0]!>0&&r[1]!>=r[0]!);
  const yuv=Array.isArray(c.previewYuvSizes)?c.previewYuvSizes:null;
  const sizes=yuv??c.sizes;
  const candidates:[number,number,number][]=[[1280,720,30],[1920,1080,30],[1280,720,60],[1920,1080,60]];
  // Add actual advertised cinema/PAL preview rates without inventing a mode
  // from a video encoder declaration. Legacy profiles keep the old plan.
  if(yuv)for(const [w,h] of [[1280,720],[1920,1080]] as const){
   if(sizes.includes(w+"x"+h))for(const f of [24,25,50])if(ranges.some(r=>r[1]===f))candidates.push([w,h,f]);
  }
  // Exercise common lower-resolution streams as well, even when HD is
  // advertised. Only genuine YUV declarations and bounded AE targets qualify.
  if(yuv)for(const [w,h] of [[640,480],[854,480],[960,540]] as const){
   if(sizes.includes(w+"x"+h))for(const f of [24,25,30,50,60])if(ranges.some(r=>r[1]===f))candidates.push([w,h,f]);
  }
  // Low-light AE upper limits are genuine separate preview modes. Add
  // them only for explicitly declared YUV sizes, with a small bounded list.
  if(yuv)for(const [w,h] of [[640,480],[1280,720],[1920,1080]] as const){
   if(sizes.includes(w+"x"+h))for(const f of [10,15,20])if(ranges.some(r=>r[1]===f))candidates.push([w,h,f]);
  }
  // Common 4:3, square and non-HD sensor streams: exact YUV declarations
  // only, within the existing FHD pixel budget. Do not infer from recording.
  if(yuv)for(const [w,h] of [[320,240],[800,600],[1024,768],[1280,960],[1440,1080],[1080,1080]] as const){
   if(sizes.includes(w+"x"+h))for(const f of [15,24,25,30,60])if(ranges.some(r=>r[1]===f))candidates.push([w,h,f]);
  }
  // A small/secondary lens may expose only a non-HD YUV preview. Choose
  // an actual bounded stream and an advertised AE upper limit, not a fake HD mode.
  if(yuv&&!candidates.some(([w,h,f])=>sizes.includes(w+"x"+h)&&ranges.some(r=>r[1]===f))){
   const valid=sizes.map(s=>typeof s==="string"&&/^\d{3,4}x\d{3,4}$/.test(s)?s.split("x").map(Number):[])
     .filter(a=>a.length===2&&a[0]!>=160&&a[0]!<=1920&&a[1]!>=120&&a[1]!<=1080)
     .sort((a,b)=>Math.abs(a[0]!*a[1]!-640*480)-Math.abs(b[0]!*b[1]!-640*480));
   const rate=ranges.map(r=>r[1]!).filter(f=>f<=60).sort((a,b)=>Math.abs(a-30)-Math.abs(b-30))[0];
   if(valid[0]&&rate)candidates.push([valid[0][0]!,valid[0][1]!,rate]);
  }
  // Include vendor-specific declared YUV sizes within the same FHD area
  // and bounded AE range, even when familiar formats are present. Preserve
  // original candidate order; additional entries are deterministic and capped.
  if(yuv){
   const extraSizes=[...new Set(sizes)].filter(s=>typeof s==="string"&&/^\d{3,4}x\d{3,4}$/.test(s)).map(s=>s.split("x").map(Number))
     .filter(a=>a[0]!>=160&&a[1]!>=120&&a[0]!<=1920&&a[1]!<=1080&&a[0]!*a[1]!<=1920*1080&&a.every(v=>v%2===0))
     .sort((a,b)=>a[0]!*a[1]!-b[0]!*b[1]!||a[0]!-b[0]!);
   const rates=[...new Set(ranges.map(r=>r[1]!).filter(f=>f>=10&&f<=60))].sort((a,b)=>a-b);
   const known=new Set(candidates.map(x=>x.join("x")));let added=0;
   for(const [w,h] of extraSizes)for(const rate of rates){
    const key=[w,h,rate].join("x");
    if(added>=64||known.has(key))continue;
    candidates.push([w!,h!,rate]);known.add(key);added++;
   }
  }
  for(const [width,height,fps] of candidates){
   if(!sizes.includes(width+"x"+height)||!ranges.some(r=>r[1]===fps))continue;
   // For legacy profiles, retain the former conservative video-output filter.
   // Real YUV sizes are independent of MediaRecorder dimensions.
   const output=c.videoOutputSizes?.find(m=>m.width===width&&m.height===height);
   if(!yuv&&output&&typeof output.theoreticalMaxFps==="number"&&Number.isFinite(output.theoreticalMaxFps)&&output.theoreticalMaxFps+.5<fps)continue;
   const trial={cameraId:c.cameraId,width,height,fps},key=stabilizationTrialKey(trial);
   if(keys.has(key)||confirmed.has(key))continue;
   keys.add(key);trials.push(trial);
  }
 }
 return trials;
}

/** Previously attempted modes stay pending but yield to untried modes in the
 * current mounted catalogue. A failed/unknown probe never becomes proof. */
export function prioritizePreviewTrials(trials:readonly StabilizationTrial[],attempts:ReadonlyMap<string,number>):StabilizationTrial[]{
 const ranks=new Map<string,number>();
 const rows=trials.map((trial,index)=>{
  const count=attempts.get(stabilizationTrialKey(trial))??0;
  const group=JSON.stringify([count,trial.cameraId]);
  const rank=ranks.get(group)??0;ranks.set(group,rank+1);
  return {trial,index,count,rank};
 });
 return rows.sort((a,b)=>a.count-b.count||a.rank-b.rank||a.index-b.index).map(row=>row.trial);
}

/** Availability is a live hint, not proof. Leave busy modes pending, but
 * do not spend an automatic batch opening a known unavailable lens. */
export function availablePreviewTrials(trials:readonly StabilizationTrial[],availability:Readonly<Record<string,boolean>>):StabilizationTrial[]{
 return trials.filter(t=>!Object.prototype.hasOwnProperty.call(availability,t.cameraId)||availability[t.cameraId]!==false);
}
export function previewTrialCoverage(all:readonly StabilizationTrial[],sensorPending:readonly StabilizationTrial[],imagePending:readonly StabilizationTrial[]){
 const coverage=new Map<string,{total:number;sensor:number;image:number}>();
 const sensor=new Set(sensorPending.map(stabilizationTrialKey)),image=new Set(imagePending.map(stabilizationTrialKey));
 for(const t of all){
  const row=coverage.get(t.cameraId)??{total:0,sensor:0,image:0};
  const key=stabilizationTrialKey(t);row.total++;
  if(!sensor.has(key))row.sensor++;
  if(!image.has(key))row.image++;
  coverage.set(t.cameraId,row);
 }
 return coverage;
}

export function groupPreviewTrials(trials:readonly StabilizationTrial[],pendingImages:ReadonlySet<string>){
 return [
  {label:"Ожидают изображения",trials:trials.filter(t=>pendingImages.has(stabilizationTrialKey(t)))},
  {label:"Изображение подтверждено",trials:trials.filter(t=>!pendingImages.has(stabilizationTrialKey(t)))},
 ].filter(g=>g.trials.length>0);
}

/** Quick stabilization always uses the current lens's actual plan.
 * An explicit exact choice is never substituted; otherwise prefer a
 * still-unconfirmed mode, then a previously declared mode for repeat checks. */
export function quickPreviewTrial(all:readonly StabilizationTrial[],pending:readonly StabilizationTrial[],cameraId:string,exactKey:string):StabilizationTrial|undefined{
 const modes=all.filter(t=>t.cameraId===cameraId);
 if(exactKey)return modes.find(t=>stabilizationTrialKey(t)===exactKey);
 const pendingKeys=new Set(pending.map(stabilizationTrialKey));
 return modes.find(t=>pendingKeys.has(stabilizationTrialKey(t)))??modes[0];
}
