import type { CameraAuditCheckpoint } from "./first-run-camera-audit";
import type { NativeCaptureStatus } from "./native-capture";
import { nativeRecordedModeEvidence } from "./native-recorded-mode-evidence";
import type { NativeAuditHistory } from "./native-audit-report";
import type { NativeCameraProfile } from "./native";
import { nativeFpsCandidates,nativeResolutionCandidates,uniquePublicCameraProfiles,nativeRecorderModeAllowed } from "./native-mode-selection";

export interface InitialAuditRecordingObservation {
  cameraId:string; width:number; height:number; fps:number;
  state:"recorded"|"interrupted-or-unconfirmed";
  bytes:number|null;
  source:"native-finalized-recording";
  /** The plan names a MediaCodec candidate, but MediaRecorder may select
   * another encoder. Ordinary recording does NOT prove that exact encoder. */
  exactEncoderVerified:false;
  fullPipelineVerified:false;
}
const key=(id:string,w:number,h:number,fps:number)=>JSON.stringify([id,w,h,fps]);
const positiveInt=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0;
/** Only versioned, real finalized recording evidence, never a declaration. */
export function confirmedInitialAuditRecordingRow(row:Record<string,unknown>):boolean{
  if(!row||!positiveInt(row["captureId"])||!positiveInt(row["savedAt"]))return false;
    const complete=row["evidenceVersion"]===2&&row["mp4TracksInspected"]===true&&
      typeof row["audioRequested"]==="boolean"&&row["mp4TailNearEnd"]===true&&
      typeof row["mp4VideoTimestampRollbacks"]==="number"&&typeof row["mp4VideoTimestampDuplicates"]==="number"&&
      typeof row["mp4SampledFps"]==="number"&&Number.isFinite(row["mp4SampledFps"])&&row["mp4SampledFps"]>0&&
      typeof row["mp4TailSampledFps"]==="number"&&Number.isFinite(row["mp4TailSampledFps"])&&row["mp4TailSampledFps"]>0;
    const evidence=complete?nativeRecordedModeEvidence(row as unknown as NativeCaptureStatus,row["savedAt"] as number):null;
    return evidence?.state==="recorded";
}
/** Reused by all diagnostic stages; one capture ID must identify one mode and
 * one finalized file. Exact duplicate archive/journal rows are harmless. */
export function conflictingAuditCaptureIds(rows:readonly Record<string,unknown>[]):Set<number>{
 const identities=new Map<number,string>(),finalized=new Map<number,string>(),audioFlags=new Map<number,boolean>(),measurements=new Map<number,Map<string,number|boolean>>(),conflicts=new Set<number>();
 const terminalStates=new Map<number,string>();
 for(const row of rows){
  if(!row||!positiveInt(row["captureId"]))continue;
  const id=row["captureId"], mode=JSON.stringify([row["cameraId"],row["width"],row["height"],row["fps"]]);
  const old=identities.get(id); if(old!==undefined&&old!==mode)conflicts.add(id);
  identities.set(id,mode);
  // A retained successful row cannot override an explicit interrupted
  // finalization for the SAME capture. Independent failed attempts keep
  // their own IDs and do not invalidate earlier genuine recordings.
  const state=row["state"];
  if((state==="saved"||state==="saved_interrupted")&&positiveInt(row["savedAt"])&&positiveInt(row["savedBytes"])){
   const priorState=terminalStates.get(id);
   if(priorState!==undefined&&priorState!==state)conflicts.add(id);
   terminalStates.set(id,state);
   const file=JSON.stringify([row["savedAt"],row["savedBytes"],row["diagnosticClip"]===true]);
   // Legacy rows without a microphone flag cannot prove or contradict it.
   const audio=row["audioRequested"];
   if(typeof audio==="boolean"){const previous=audioFlags.get(id);if(previous!==undefined&&previous!==audio)conflicts.add(id);audioFlags.set(id,audio);}
   // Conflicting explicit inspections of the very same finalized file
   // cannot prove it valid. Missing legacy fields remain unknown.
   if(row["evidenceVersion"]===2){
    const known=measurements.get(id)??new Map<string,number|boolean>();
    for(const field of ["mp4TracksInspected","mp4HasVideoTrack","mp4FirstFrameDecodable","mp4TailNearEnd","mp4VideoWidth","mp4VideoHeight","mp4VideoSamples","mp4VideoTimestampRollbacks","mp4VideoTimestampDuplicates","mp4SampledFps","mp4TailSampledFps","mp4TailFrameDecodable","mp4TimelineCompleted","mp4TimelineSamples","mp4TimelineRollbacks","mp4TimelineDuplicates","mp4TimelineLargeGaps","mp4TimelineMaxGapMs","mp4TimelineSampledFps","mp4AudioTimelineCompleted","mp4AudioTimelineSamples","mp4AudioTimelineRollbacks","mp4AudioTimelineDuplicates","mp4AudioTimelineLargeGaps","mp4AudioTimelineMaxGapMs","mp4AudioPtsAnomalies","mp4HasAudioTrack","mp4TailAudioNearEnd","mp4AvDriftMeasured","mp4AvDriftMs",
     "mp4CheckpointAuditCompleted","mp4MiddleProbes","mp4MiddleMatched","mp4FoldProbes","mp4FoldMatched",
     "mp4FoldPointsSkipped","mp4FoldPtsSpanChecks","mp4FoldPtsLargeGaps","mp4MaxFoldPtsGapMs",
     "mp4FoldAudioPtsSpanChecks","mp4FoldAudioPtsLargeGaps","mp4MaxFoldAudioPtsGapMs",
     "foldObservations","foldPostureChanges","foldGeometryOnlyChanges","foldChangesWhilePaused",
     "foldCheckpointsOmitted","foldObserverGap","sensorTimestampMissingEvents",
     "sensorTimestampDiscontinuities","cameraCaptureFailureEvents","cameraCallbackStallEpisodes"]){
     const value=row[field];
     if(value===undefined||value===null)continue; // missing historical evidence
     // Explicit malformed evidence in a versioned finalized row is not
     // equivalent to a missing legacy field. Reject this capture identity.
     if(typeof value!=="boolean"&&(typeof value!=="number"||!Number.isFinite(value))){
      conflicts.add(id);continue;
     }
     if(known.has(field)&&known.get(field)!==value)conflicts.add(id);known.set(field,value);
    }
    measurements.set(id,known);
   }
   const prior=finalized.get(id); if(prior!==undefined&&prior!==file)conflicts.add(id);
   finalized.set(id,file);
  }
 }
 return conflicts;
}
export function matchInitialAuditRecordings(
  passport:CameraAuditCheckpoint|null|undefined, history:NativeAuditHistory|null|undefined,
  normalOnly=false,
):InitialAuditRecordingObservation[]{
  if(!passport||!Array.isArray(history?.entries))return [];
  const candidates=new Set<string>();
  if(normalOnly){
    for(const mode of plannedNormalAuditModes(passport))candidates.add(key(mode.cameraId,mode.width,mode.height,mode.fps));
  }else{
  // Current public cameras take precedence over obsolete retained rows.
  const ids=(Array.isArray(passport.activeCameraIds)?[...new Set(passport.activeCameraIds.filter(id=>typeof id==="string"&&id.length>0&&id.length<=512))]:Object.keys(passport.cameras??{})).filter(id=>{const c=passport.cameras?.[id];return c?.cameraId===id&&c.planState==="complete"&&c.planVersion===2&&positiveInt(c.codecCheckedAt)&&c.planCodecCheckedAt===c.codecCheckedAt&&Array.isArray(c.functionalPlan);}).slice(0,64);
  for(const id of ids){
    const camera=passport.cameras?.[id];
    if(!id||!camera||camera.cameraId!==id||(Array.isArray(passport.activeCameraIds)&&!passport.activeCameraIds.includes(id))||camera.planState!=="complete"||
       camera.planVersion!==2||camera.planCodecCheckedAt!==camera.codecCheckedAt||
       !positiveInt(camera.codecCheckedAt)||!Array.isArray(camera.functionalPlan))continue;
    for(const mode of camera.functionalPlan.slice(0,8)){
      if(!mode||mode.cameraId!==id||mode.evidence!=="declared-compatible-only"||
         mode.status!=="not-run"||mode.verifiedRecording!==false||
         !positiveInt(mode.width)||!positiveInt(mode.height)||!positiveInt(mode.fps))continue;
      candidates.add(key(id,mode.width,mode.height,mode.fps));
    }
  }
  }
  const result=new Map<string,InitialAuditRecordingObservation>();
  // The journal is chronological. Prefer a genuine earlier recording to a
  // subsequent failed attempt, but retain the latest successful observation.
  const archived=Array.isArray(history.modeEntries)?history.modeEntries.slice(-128):[];
  const rows=[...archived,...history.entries.slice(-24)];
  const conflicts=conflictingAuditCaptureIds(rows);
  for(const row of rows){
    if(!row||typeof row!=="object"||Array.isArray(row)||
       typeof row["cameraId"]!=="string"||!positiveInt(row["width"])||
       !positiveInt(row["height"])||!positiveInt(row["fps"])||
       !positiveInt(row["captureId"])||!positiveInt(row["savedAt"]))continue;
    if(conflicts.has(row["captureId"]))continue;
    const id=key(row["cameraId"],row["width"],row["height"],row["fps"]);
    if(!candidates.has(id))continue;
    if(!["saved","saved_interrupted","interrupted","error"].includes(typeof row["state"]==="string"?row["state"]:""))continue;
    // Older history lacks complete timing fields; it cannot silently be
    // reclassified as a new, valid recording. No additional camera is opened.
    const recorded=confirmedInitialAuditRecordingRow(row);
    if(!recorded&&result.get(id)?.state==="recorded")continue;
    result.set(id,{cameraId:row["cameraId"],width:row["width"],height:row["height"],fps:row["fps"],
      state:recorded?"recorded":"interrupted-or-unconfirmed",bytes:positiveInt(row["savedBytes"])?row["savedBytes"]:null,
      source:"native-finalized-recording",exactEncoderVerified:false,fullPipelineVerified:false});
  }
  return [...result.values()];
}

/** Shared declaration-only AVC plan for the queue and its progress
 * denominator. Keep every size the normal Camera2 recorder can actually
 * select (including small, portrait and UHD modes). No capture claim. */
export function plannedNormalAuditModes(passport:CameraAuditCheckpoint|null|undefined):{cameraId:string;width:number;height:number;fps:number}[]{
 if(!passport||passport.schema!==2||!Array.isArray(passport.activeCameraIds))return [];
 const result:{cameraId:string;width:number;height:number;fps:number}[]=[],seen=new Set<string>();
 const ids=[...new Set(passport.activeCameraIds)].filter(id=>{
  const camera=passport.cameras?.[id];
  return typeof id==="string"&&id.length>0&&id.length<=512&&camera?.cameraId===id&&camera.state==="metadata-collected"&&
    camera.planState==="complete"&&camera.planVersion===2&&positiveInt(camera.codecCheckedAt)&&camera.planCodecCheckedAt===camera.codecCheckedAt&&
    Array.isArray(camera.functionalPlan)&&Array.isArray(camera.codecChecks);
 });
 let contributingCameras=0;
 for(const id of ids){
  const before=result.length;
  const camera=passport.cameras[id]!;
  for(const mode of camera.functionalPlan!.slice(0,8)){
   if(!mode||mode.cameraId!==id||mode.status!=="not-run"||mode.verifiedRecording!==false||
      mode.evidence!=="declared-compatible-only"||!positiveInt(mode.width)||!positiveInt(mode.height)||
      mode.width<80||mode.height<80||mode.width>8192||mode.height>8192||![24,25,30,60].includes(mode.fps))continue;
   if(!camera.codecChecks!.some(check=>check&&check.width===mode.width&&check.height===mode.height&&
     check.fpsRequested===mode.fps&&check.status==="declared-compatible"&&Array.isArray(check.encoders)&&
     check.encoders.some(encoder=>encoder&&encoder.mime==="video/avc"&&encoder.declaredOnly===true)))continue;
   const modeKey=key(id,mode.width,mode.height,mode.fps);
   if(seen.has(modeKey))continue;
   seen.add(modeKey);result.push({cameraId:id,width:mode.width,height:mode.height,fps:mode.fps});
  }
  if(result.length>before&&++contributingCameras===64)break;
 }
 return result;
}

/** Bridge the saved plan to the existing real AVC recording controls.
 * Never change the active recording, never run a second camera, never
 * treat a planned HEVC/high-speed mode as an ordinary AVC candidate. */
export interface InitialAuditMode {
  cameraId:string;size:string;fps:number;recorded:boolean;
}
export function initialAuditRecordingModes(
  passport:CameraAuditCheckpoint|null|undefined,
  history:NativeAuditHistory,
  profiles:readonly NativeCameraProfile[],
  preferredCameraId:string,
):InitialAuditMode[] {
  if(!passport||passport.schema!==2||!Array.isArray(passport.activeCameraIds))return [];
  const result:InitialAuditMode[]=[];
  const observations=matchInitialAuditRecordings(passport,history,true);
  const confirmed=new Set(observations
    .filter(row=>row.state==="recorded").map(row=>key(row.cameraId,row.width,row.height,row.fps)));
  const availableProfiles=new Map(uniquePublicCameraProfiles(profiles).map(profile=>[profile.cameraId,profile]));
  const sizesByCamera=new Map<string,Set<string>>();
  const planned=plannedNormalAuditModes(passport);
  // Preserve preferred-lens ordering before fair interleaving.
  planned.sort((a,b)=>Number(b.cameraId===preferredCameraId)-Number(a.cameraId===preferredCameraId));
  for(const mode of planned){
    const profile=availableProfiles.get(mode.cameraId);
    if(!profile)continue;
    let selectableSizes=sizesByCamera.get(mode.cameraId);
    if(!selectableSizes){selectableSizes=new Set(nativeResolutionCandidates(profile));sizesByCamera.set(mode.cameraId,selectableSizes);}
    const size=mode.width+"x"+mode.height;
    if(!selectableSizes.has(size)||!nativeFpsCandidates(profile,size).includes(mode.fps))continue;
    result.push({cameraId:mode.cameraId,size,fps:mode.fps,recorded:confirmed.has(key(mode.cameraId,mode.width,mode.height,mode.fps))});
  }
  return orderInitialAuditModes(result,observations);
}

/** Prioritize untried modes over unsuccessful ones, without marking a failure
 * as completed. The user can retry those modes after other lenses. */
export function orderInitialAuditModes(modes:readonly InitialAuditMode[],observations:readonly InitialAuditRecordingObservation[]):InitialAuditMode[]{
 const failed=new Set(observations.filter(o=>o.state==="interrupted-or-unconfirmed")
   .map(o=>JSON.stringify([o.cameraId,o.width+"x"+o.height,o.fps])));
 const rank=(m:InitialAuditMode)=>m.recorded?2:failed.has(JSON.stringify([m.cameraId,m.size,m.fps]))?1:0;
 // Rebuilding the queue after each capture must not repeatedly start at
 // the preferred lens. Give untried lenses priority over sampled ones.
 const attempted=new Map<string,Set<string>>();
 for(const row of observations){const keys=attempted.get(row.cameraId)??new Set<string>();keys.add(JSON.stringify([row.width,row.height,row.fps]));attempted.set(row.cameraId,keys);}
 const attempts=(id:string)=>attempted.get(id)?.size??0;
 // Within each evidence rank, interleave lenses instead of exhausting
 // all modes on the preferred camera before another camera is tried.
 const result:InitialAuditMode[]=[];
 for(const r of [0,1,2]){
  const groups=new Map<string,InitialAuditMode[]>();
  for(const m of modes)if(rank(m)===r){const group=groups.get(m.cameraId)??[];group.push(m);groups.set(m.cameraId,group);}
  const rows=[...groups.values()].sort((a,b)=>attempts(a[0]!.cameraId)-attempts(b[0]!.cameraId)),max=rows.reduce((n,g)=>Math.max(n,g.length),0);
  for(let i=0;i<max;i++)for(const group of rows){const mode=group[i];if(mode)result.push(mode);}
 }
 return result;
}

export function nextInitialAuditRecordingMode(
  passport:CameraAuditCheckpoint|null|undefined,history:NativeAuditHistory,
  profiles:readonly NativeCameraProfile[],preferredCameraId:string,
):{cameraId:string;size:string;fps:number}|null {
  const next=initialAuditRecordingModes(passport,history,profiles,preferredCameraId).find(m=>!m.recorded&&nativeRecorderModeAllowed(m.size,m.fps));
  return next?{cameraId:next.cameraId,size:next.size,fps:next.fps}:null;
}
