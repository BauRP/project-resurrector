import {describe,it,expect} from "vitest";
import {orderInitialAuditModes,nextInitialAuditRecordingMode,matchInitialAuditRecordings,plannedNormalAuditModes} from "./initial-audit-recording-evidence";
import type {CameraAuditCheckpoint} from "./first-run-camera-audit";
const passport:CameraAuditCheckpoint={schema:2,state:"complete",completed:1,total:1,advancedState:"pending",cameras:{
 rear:{cameraId:"rear",source:"android-camera2-metadata",state:"metadata-collected",verifiedRecording:false,codecCheckedAt:10,planCodecCheckedAt:10,planState:"complete",planVersion:2,
 functionalPlan:[{cameraId:"rear",key:"rear|1920|1080|30",width:1920,height:1080,fps:30,encoderName:"candidate",encoderMime:"video/avc",status:"not-run",verifiedRecording:false,evidence:"declared-compatible-only"}]}
}};
const row={evidenceVersion:2,captureId:1,savedAt:100,state:"saved",cameraId:"rear",width:1920,height:1080,fps:30,savedBytes:100000,
 mp4TracksInspected:true,mp4HasVideoTrack:true,mp4FirstFrameDecodable:true,mp4VideoWidth:1920,mp4VideoHeight:1080,mp4VideoSamples:30,
 audioRequested:false,mp4TailNearEnd:true,mp4VideoTimestampRollbacks:0,mp4VideoTimestampDuplicates:0,mp4SampledFps:30,mp4TailSampledFps:30};
const match=(entries:Array<Record<string,unknown>>)=>matchInitialAuditRecordings(passport,{entries,maxEntries:24,omittedEarlier:0});
describe("reuse ordinary native recording evidence without another capture",()=>{
 it("matches only the exact camera and mode and does not certify the encoder or entire pipeline",()=>{
  expect(match([row,{...row,captureId:2,cameraId:"front"},{...row,captureId:3,fps:60}])).toEqual([{cameraId:"rear",width:1920,height:1080,fps:30,state:"recorded",bytes:100000,source:"native-finalized-recording",exactEncoderVerified:false,fullPipelineVerified:false}]);
 });
 it("retains genuine evidence after a failed attempt, and treats older or corrupt history as unconfirmed",()=>{
  expect(match([row,{...row,captureId:2,state:"saved_interrupted"}])[0]?.state).toBe("recorded");
  expect(match([{...row,evidenceVersion:1}])[0]?.state).toBe("interrupted-or-unconfirmed");
  expect(match([{...row,mp4VideoTimestampDuplicates:2}])[0]?.state).toBe("interrupted-or-unconfirmed");
 });
 it("does not match a stale candidate plan after a codec inventory change",()=>{
  const stale={...passport,cameras:{rear:{...passport.cameras["rear"]!,codecCheckedAt:11}}};
  expect(matchInitialAuditRecordings(stale,{entries:[row],maxEntries:24,omittedEarlier:0})).toEqual([]);
 });
});

describe("prepare the next real native diagnostic recording",()=>{
 const profile={cameraId:"rear",sizes:["1920x1080","1280x720"],fpsRanges:["24-60"],videoOutputSizes:[
 {width:1920,height:1080,theoreticalMaxFps:30},{width:1280,height:720,theoreticalMaxFps:60}]} as import("./native").NativeCameraProfile;
 const c=passport.cameras["rear"]!;
 const plan={...passport,activeCameraIds:["rear"],cameras:{rear:{...c,
   functionalPlan:[...c.functionalPlan!,{...c.functionalPlan![0]!,width:1280,height:720,fps:60}],
   codecChecks:[{width:1920,height:1080,fpsRequested:30,status:"declared-compatible" as const,recordedAndVerified:false as const,encoders:[{name:"avc",mime:"video/avc",declaredOnly:true as const}]},
   {width:1280,height:720,fpsRequested:60,status:"declared-compatible" as const,recordedAndVerified:false as const,encoders:[{name:"avc",mime:"video/avc",declaredOnly:true as const}]}]}}};
 it("uses the saved first mode, then skips an already confirmed sample",()=>{
  expect(nextInitialAuditRecordingMode(plan,{entries:[],omittedEarlier:0,maxEntries:24},[profile],"rear")).toEqual({cameraId:"rear",size:"1920x1080",fps:30});
  expect(nextInitialAuditRecordingMode(plan,{entries:[row],omittedEarlier:0,maxEntries:24},[profile],"rear")).toEqual({cameraId:"rear",size:"1280x720",fps:60});
 });
 it("does not schedule a recording outside the selectable 60-size catalog",()=>{
  const sizes=Array.from({length:60},(_,i)=>(320+i*2)+"x240");
  const bounded={...profile,sizes:[...sizes,...profile.sizes],videoOutputSizes:[...sizes.map((_,i)=>({width:320+i*2,height:240,theoreticalMaxFps:30})),...(profile.videoOutputSizes??[])]};
  expect(nextInitialAuditRecordingMode(plan,{entries:[],omittedEarlier:0,maxEntries:24},[bounded],"rear")).toBeNull();
 });
 it("refuses stale, disconnected or non-AVC candidates",()=>{
  const h={entries:[],omittedEarlier:0,maxEntries:24};
  expect(nextInitialAuditRecordingMode(plan,h,[],"rear")).toBeNull();
  expect(nextInitialAuditRecordingMode(plan,h,[profile,{...profile,fpsRanges:["24-30"]}],"rear")).toBeNull();
  expect(nextInitialAuditRecordingMode({...plan,activeCameraIds:[]},h,[profile],"rear")).toBeNull();
  expect(nextInitialAuditRecordingMode({...plan,activeCameraIds:[...Array.from({length:70},(_,i)=>"old-"+i),"rear"]},h,[profile],"missing")).toEqual({cameraId:"rear",size:"1920x1080",fps:30});
  expect(nextInitialAuditRecordingMode({...plan,cameras:{rear:{...plan.cameras.rear,codecChecks:[]}}},h,[profile],"rear")).toBeNull();
 });
});

describe("durable practical diagnostic progress",()=>{
 it("uses archived mode evidence even after the recent capture history rotates",()=>{
  expect(matchInitialAuditRecordings(passport,{entries:[],modeEntries:[row],maxEntries:24,omittedEarlier:80})[0]?.state).toBe("recorded");
  expect(matchInitialAuditRecordings(passport,{entries:[],modeEntries:[{...row,state:"error"}],maxEntries:24,omittedEarlier:80})[0]?.state).toBe("interrupted-or-unconfirmed");
 });
});

it("prioritizes untried lenses and modes after a failed capture without claiming completion",()=>{
 const a={cameraId:"rear",size:"1920x1080",fps:30,recorded:false};
 const b={cameraId:"front",size:"1280x720",fps:30,recorded:false};
 const failed=match([{...row,state:"error"}]);
 expect(orderInitialAuditModes([a,b],failed)).toEqual([b,a]);
 expect(orderInitialAuditModes([a],failed)).toEqual([a]);
});


it("does not skip modes based on unavailable FPS or missing end-of-file evidence",()=>{
 for(const invalid of [{mp4SampledFps:-1},{mp4TailSampledFps:-1},{mp4TailNearEnd:false},{mp4SampledFps:0}])
  expect(match([{...row,...invalid}])[0]?.state).toBe("interrupted-or-unconfirmed");
});

it("rejects conflicting mode IDs rather than crediting the first matching row",()=>{
 expect(match([row,{...row,cameraId:"front"}])).toEqual([]);
 expect(match([row,{...row,fps:60}])).toEqual([]);
 expect(match([row,row])).toHaveLength(1);
});

it("does not credit archived diagnostic recordings for a removed camera in a current passport",()=>{
 const history={entries:[row],maxEntries:24,omittedEarlier:0};
 expect(matchInitialAuditRecordings({...passport,activeCameraIds:[]},history)).toEqual([]);
 expect(matchInitialAuditRecordings({...passport,activeCameraIds:["front"]},history)).toEqual([]);
 expect(matchInitialAuditRecordings({...passport,activeCameraIds:["rear"]},history)[0]?.state).toBe("recorded");
});

it("interleaves untried real recording modes across lenses before retrying failures",()=>{
 const a={cameraId:"rear",size:"1920x1080",fps:30,recorded:false},b={...a,size:"1280x720"},c={...a,cameraId:"front"},d={...c,size:"1280x720"};
 expect(orderInitialAuditModes([a,b,c,d],[])).toEqual([a,c,b,d]);
 const failed=match([{...row,state:"error"}]);expect(orderInitialAuditModes([a,b,c,d],failed)).toEqual([c,b,d,a]);
});

it("rejects contradictory audio evidence for the same finalized diagnostic capture",()=>{
 expect(match([row,{...row,audioRequested:true}])).toEqual([]);
 expect(match([row,{...row}])).toHaveLength(1);
});

it("resumes across lenses instead of exhausting a preferred lens and finds current cameras behind stale history",()=>{
 const a={cameraId:"rear",size:"1920x1080",fps:30,recorded:true},b={...a,size:"1280x720",recorded:false},c={...b,cameraId:"front"};
 expect(orderInitialAuditModes([a,b,c],match([row]))).toEqual([c,b,a]);
 const stale:CameraAuditCheckpoint["cameras"]=Object.fromEntries(Array.from({length:70},(_,i)=>["old-"+i,{...passport.cameras["rear"]!,cameraId:"old-"+i}] as const));
 const current:CameraAuditCheckpoint={...passport,activeCameraIds:["rear"],cameras:{...stale,...passport.cameras}};
 expect(matchInitialAuditRecordings(current,{entries:[row],maxEntries:24,omittedEarlier:0})[0]?.state).toBe("recorded");
});

it("does not treat missing legacy audio metadata as contradictory to a complete genuine recording",()=>{
 const {audioRequested:_,...legacy}=row;
 expect(match([{...legacy,evidenceVersion:1},row])[0]?.state).toBe("recorded");
 expect(match([row,{...legacy,evidenceVersion:1}])[0]?.state).toBe("recorded");
 expect(match([row,{...row,audioRequested:true}])).toEqual([]);
});

it("rejects contradictory inspections of the same finalized file instead of trusting an earlier good row",()=>{
 for(const invalid of [{mp4VideoWidth:1280},{mp4FirstFrameDecodable:false},{mp4TailNearEnd:false},{mp4VideoTimestampDuplicates:2}])expect(match([row,{...row,...invalid}])).toEqual([]);
 expect(match([row,{...row,captureId:2,mp4TailNearEnd:false}])[0]?.state).toBe("recorded");
});

it("keeps verified active camera evidence when obsolete incomplete IDs occupy the first inventory slots",()=>{
 const activeCameraIds=[...Array.from({length:70},(_,i)=>"missing-"+i),"rear"];
 expect(matchInitialAuditRecordings({...passport,activeCameraIds},{entries:[row],maxEntries:24,omittedEarlier:0})[0]?.state).toBe("recorded");
});

it("rejects contradictory timing and audio inspections of the same file without erasing independent captures",()=>{
 for(const conflict of [{mp4SampledFps:15},{mp4TailSampledFps:15},{mp4TailFrameDecodable:false},{mp4TimelineCompleted:false}]){
  const baseline={...row,mp4TailFrameDecodable:true,mp4TimelineCompleted:true,mp4TimelineSamples:30,mp4TimelineSampledFps:30};
  expect(match([baseline,{...baseline,...conflict}])).toEqual([]);
 }
 expect(match([row,{...row,captureId:2,mp4SampledFps:15}])[0]?.state).toBe("recorded");
});

it("deduplicates normal declared AVC modes and includes portrait and small real recording sizes",()=>{
 const c=passport.cameras["rear"]!;
 const modes=[{...c.functionalPlan![0]!,width:96,height:96,fps:25},{...c.functionalPlan![0]!,width:2160,height:3840}];
 const plan:CameraAuditCheckpoint={...passport,activeCameraIds:["rear"],cameras:{rear:{...c,functionalPlan:[...modes,...modes],codecChecks:modes.map(m=>({width:m.width,height:m.height,fpsRequested:m.fps,status:"declared-compatible",recordedAndVerified:false,encoders:[{name:"avc",mime:"video/avc",declaredOnly:true}]}))}}};
 expect(plannedNormalAuditModes(plan)).toEqual([{cameraId:"rear",width:96,height:96,fps:25},{cameraId:"rear",width:2160,height:3840,fps:30}]);
 const profile={cameraId:"rear",sizes:["96x96","2160x3840"],fpsRanges:["24-30"],videoOutputSizes:modes.map(m=>({width:m.width,height:m.height,theoreticalMaxFps:30}))} as import("./native").NativeCameraProfile;
 // Both remain in the sensor declaration plan, but neither is accepted
 // by the existing Android MediaRecorder entry point.
 expect(nextInitialAuditRecordingMode(plan,{entries:[],maxEntries:24,omittedEarlier:0},[profile],"rear")).toBeNull();
});

it("rejects contradictory final states and fold inspection of one capture but preserves independent recordings",()=>{
 const observed={...row,foldObservations:3,foldPostureChanges:1,foldGeometryOnlyChanges:0,
  foldChangesWhilePaused:0,foldCheckpointsOmitted:0,foldObserverGap:false,
  mp4CheckpointAuditCompleted:true,mp4FoldProbes:1,mp4FoldMatched:1,mp4FoldPtsSpanChecks:1};
 expect(match([observed,observed])[0]?.state).toBe("recorded");
 for(const conflict of [
  {...observed,state:"saved_interrupted"},
  {...observed,foldObserverGap:true},
  {...observed,foldCheckpointsOmitted:1},
  {...observed,mp4CheckpointAuditCompleted:false},
  {...observed,mp4FoldPtsSpanChecks:0},
  {...observed,cameraCaptureFailureEvents:1},
 ]){
  const clean={...observed,cameraCaptureFailureEvents:0};
  expect(match([clean,conflict])).toEqual([]);
  expect(match([conflict,clean])).toEqual([]);
 }
 expect(match([observed,{...observed,captureId:2,state:"saved_interrupted"}])[0]?.state).toBe("recorded");
});

it("does not let a valid duplicate hide malformed explicit finalized inspection data",()=>{
 for(const corrupt of [{mp4SampledFps:"30"},{mp4FoldProbes:"1"},{foldObserverGap:"false"},{mp4VideoSamples:NaN}]){
  expect(match([row,{...row,...corrupt}])).toEqual([]);
  expect(match([{...row,...corrupt},row])).toEqual([]);
 }
 expect(match([row,{...row,captureId:2,mp4SampledFps:"30"}])[0]?.state).toBe("recorded");
});
