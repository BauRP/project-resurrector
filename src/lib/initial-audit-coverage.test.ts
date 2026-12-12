import {auditFullDecodeCoverage,fullDecodeCandidates,pendingFullDecodeBatch,pendingArchivedMp4Modes,archivedMp4ModeConfirmed,archivedMp4DecodeCandidates,unfinishedFullDecodeCandidates,archivedMp4SamplingCandidates,unfinishedWebmSamplingCandidates} from "./initial-audit-coverage";
import {auditFullMp4Modes,pendingNativeMp4Mode,matchesDurableMp4Decode,savedDiagnosticExportSource} from "./initial-audit-coverage";
import type {NativeCaptureStatus} from "./native-capture";
import {describe,it,expect} from "vitest";
import {auditRecordingCoverage,auditMediaCoverage,auditPipelineModes,pendingAuditPipelineModes,archivedDiagnosticExportCandidates,auditSampledCoverage,sampledPlanComplete,selectAuditPipelineMode,auditPipelineScope,linkedDiagnosticRecheckCandidates,distinctSavedDiagnosticModes,availableDistinctSavedDiagnosticModes} from "./initial-audit-coverage";
import type {CameraAuditCheckpoint} from "./first-run-camera-audit";
const mode={key:"rear|1280|720|30",cameraId:"rear",width:1280,height:720,fps:30,encoderName:"avc",encoderMime:"video/avc",status:"not-run",verifiedRecording:false,evidence:"declared-compatible-only"} as const;
const camera:CameraAuditCheckpoint["cameras"][string]={cameraId:"rear",source:"android-camera2-metadata",state:"metadata-collected",verifiedRecording:false,planState:"complete",planVersion:2,codecCheckedAt:10,planCodecCheckedAt:10,functionalPlan:[mode,mode],codecChecks:[{width:1280,height:720,fpsRequested:30,status:"declared-compatible",recordedAndVerified:false,encoders:[{name:"avc",mime:"video/avc",declaredOnly:true}]}]};
const passport:CameraAuditCheckpoint={schema:2,state:"complete",completed:1,total:1,advancedState:"pending",activeCameraIds:["rear"],cameras:{rear:camera}};
const row={evidenceVersion:2,captureId:1,savedAt:100,state:"saved",cameraId:"rear",width:1280,height:720,fps:30,savedBytes:100000,
 mp4TracksInspected:true,mp4HasVideoTrack:true,mp4FirstFrameDecodable:true,mp4VideoWidth:1280,mp4VideoHeight:720,mp4VideoSamples:30,
 audioRequested:false,mp4TailNearEnd:true,mp4VideoTimestampRollbacks:0,mp4VideoTimestampDuplicates:0,mp4SampledFps:30,mp4TailSampledFps:30};
const h={entries:[],maxEntries:24,omittedEarlier:50};
describe("restored practical diagnostic coverage",()=>{
 it("deduplicates the saved plan and restores recorded mode coverage from the durable archive",()=>{
  expect(auditRecordingCoverage(passport,h)).toEqual({total:1,recorded:0,unconfirmed:0});
  expect(auditRecordingCoverage(passport,{...h,modeEntries:[row]})).toEqual({total:1,recorded:1,unconfirmed:0});
 });
 it("keeps failed modes incomplete and excludes disconnected or stale plans",()=>{
  expect(auditRecordingCoverage(passport,{...h,entries:[{...row,state:"error"}]})).toEqual({total:1,recorded:0,unconfirmed:1});
  expect(auditRecordingCoverage({...passport,activeCameraIds:[]},{...h,modeEntries:[row]})).toEqual({total:0,recorded:0,unconfirmed:0});
  expect(auditRecordingCoverage({...passport,cameras:{rear:{...camera,planCodecCheckedAt:9}}},h).total).toBe(0);
 });
});

it("counts editor and export only for the same actual retained capture and mode",()=>{
 const clip={...row,diagnosticClip:true};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 const history={...h,modeEntries:[clip]};
 expect(auditMediaCoverage(passport,history,[ed],[ex])).toEqual({total:1,recorded:1,unconfirmed:0,editor:1,exported:1});
 expect(auditMediaCoverage(passport,history,[ed],[{...ex,captureId:2}]).exported).toBe(0);
 expect(auditMediaCoverage(passport,history,[{...ed,bytes:2048}],[ex]).editor).toBe(0);
 expect(auditMediaCoverage(passport,history,[ed],[{...ex,checkedAt:109}]).exported).toBe(0);
 expect(auditMediaCoverage(passport,history,[{...ed,checkedAt:99}],[ex]).editor).toBe(0);
 expect(auditMediaCoverage(passport,history,[{...ed,decodedWidth:0}],[ex]).editor).toBe(0);
 expect(auditMediaCoverage(passport,history,[ed],[{...ex,outputWidth:640}]).exported).toBe(0);
 expect(auditMediaCoverage(passport,{...h,modeEntries:[{...clip,mp4TailSampledFps:-1}]},[ed],[ex])).toEqual({total:1,recorded:0,unconfirmed:1,editor:0,exported:0});
 expect(auditMediaCoverage(passport,{...h,modeEntries:[row]},[ed],[ex]).editor).toBe(0);
});


it("keeps previously recorded modes selectable until their linked export is verified",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const modes=[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}];
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 const recorded=auditPipelineModes(passport,history,modes,[],[]);
 expect(recorded[0]).toMatchObject({recorded:true,editorVerified:false,exportVerified:false});
 expect(pendingAuditPipelineModes(recorded,false)).toEqual([]);
 expect(pendingAuditPipelineModes(recorded,true)).toEqual(recorded);
 const imported=auditPipelineModes(passport,history,modes,[ed],[]);
 expect(imported[0]).toMatchObject({editorVerified:true,exportVerified:false});
 expect(pendingAuditPipelineModes(imported,true)).toEqual(imported);
 const complete=auditPipelineModes(passport,history,modes,[ed],[ex]);
 expect(complete[0]).toMatchObject({editorVerified:true,exportVerified:true});
 expect(pendingAuditPipelineModes(complete,true)).toEqual([]);
 expect(pendingAuditPipelineModes(auditPipelineModes(passport,history,modes,[ed],[{...ex,captureId:9}]),true)).toHaveLength(1);
 expect(auditPipelineModes(passport,history,[{...modes[0]!,recorded:false}],[ed],[ex])[0]).toMatchObject({editorVerified:false,exportVerified:false});
});


it("distinguishes linked three-position playback evidence from first-frame success and unrelated captures",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,diagnosticClip:true,captureId:2}]};
 const modes=[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}];
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 const read=(editors:Parameters<typeof auditPipelineModes>[3],exports:Parameters<typeof auditPipelineModes>[4])=>auditPipelineModes(passport,history,modes,editors,exports)[0];
 expect(read([ed],[ex])).toMatchObject({exportVerified:true,editorThreePositions:false,chainThreePositions:false});
 expect(read([{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:1}])).toMatchObject({editorThreePositions:true,chainThreePositions:false});
 expect(read([{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2,captureId:2}])).toMatchObject({chainThreePositions:false});
 expect(read([{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2,checkedAt:109}])).toMatchObject({chainThreePositions:false});
 expect(read([{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2}])).toMatchObject({editorThreePositions:true,chainThreePositions:true});
 const firstOnly=auditPipelineModes(passport,history,modes,[ed],[ex]);
 expect(pendingAuditPipelineModes(firstOnly,true)).toEqual([]);
 expect(pendingAuditPipelineModes(firstOnly,true,true)).toEqual(firstOnly);
 const three=auditPipelineModes(passport,history,modes,[{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2}]);
 expect(pendingAuditPipelineModes(three,true,true)).toEqual([]);
});

it("offers only retained, compatible editor clips for an unfinished archived export",()=>{
 const clip={...row,diagnosticClip:true};
 const history={...h,modeEntries:[clip]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[]);
 expect(archivedDiagnosticExportCandidates(history,modes,[ed])).toEqual([ed]);
 const unknown={...ed,durationSeconds:null};
 expect(archivedDiagnosticExportCandidates(history,modes,[unknown])).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[unknown],false,true)).toEqual([unknown]);
 expect(archivedDiagnosticExportCandidates(history,modes,[unknown],true,true)).toEqual([unknown]);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...unknown,bytes:99999}],false,true)).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...ed,durationSeconds:12}],false,true)).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[ed],true)).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[ed],true,true)).toEqual([ed]);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...ed,bytes:99999}],true,true)).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes.map(m=>({...m,chainThreePositions:true})),[ed],true,true)).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...ed,verifiedSeekFrames:2}],true)).toHaveLength(1);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...ed,checkedAt:99}])).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[{...ed,bytes:99999}])).toEqual([]);
 expect(archivedDiagnosticExportCandidates({...history,entries:[{...clip,cameraId:"foreign"}]},modes,[ed])).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes.map(m=>({...m,exportVerified:true})),[ed])).toEqual([]);
});

it("keeps extended diagnostic progress visible until both files have linked three-position evidence",()=>{
 const history={...h,modeEntries:[{...row,diagnosticClip:true}]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 const basic=auditSampledCoverage(passport,history,[ed],[ex]);
 expect(basic).toEqual({total:1,recorded:1,unconfirmed:0,editor:1,exported:1,editorThreePositions:0,chainThreePositions:0,downloadsPublished:0});
 expect(sampledPlanComplete(basic)).toBe(false);
 const extended=auditSampledCoverage(passport,history,[{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2}]);
 expect(extended.chainThreePositions).toBe(1);
 expect(sampledPlanComplete(extended)).toBe(true);
 expect(sampledPlanComplete(null)).toBe(false);
 expect(sampledPlanComplete(auditSampledCoverage({...passport,activeCameraIds:[]},history,[],[]))).toBe(false);
 expect(sampledPlanComplete(auditSampledCoverage(passport,{...history,entries:[{...row,cameraId:"foreign"}]},[{...ed,verifiedSeekFrames:2}],[{...ex,verifiedSeekFrames:2}]))).toBe(false);
});

it("credits Downloads only for a historically verified linked export of the exact planned mode",()=>{
 const history={...h,modeEntries:[{...row,diagnosticClip:true}]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120",downloadsVerifiedAt:130};
 const count=(exports:Parameters<typeof auditSampledCoverage>[3])=>auditSampledCoverage(passport,history,[ed],exports).downloadsPublished;
 expect(count([ex])).toBe(1);
 expect(count([ex,ex])).toBe(1);
 expect(count([{...ex,cameraId:"front"}])).toBe(0);
 expect(count([{...ex,checkedAt:109}])).toBe(0);
 expect(count([{...ex,downloadsVerifiedAt:119}])).toBe(0);
 expect(count([{...ex,outputClipId:"native-diagnostic-export-2-120"}])).toBe(0);
 expect(auditSampledCoverage(passport,history,[],[ex]).downloadsPublished).toBe(0);
 expect(auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[ex])[0]).toMatchObject({downloadsPublished:true,chainThreePositions:false});
});

it("does not credit or resume an ambiguous finalized capture identity across archive and journal",()=>{
 const clip={...row,diagnosticClip:true};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 const duplicate={...h,modeEntries:[clip],entries:[clip]};
 expect(auditMediaCoverage(passport,duplicate,[ed],[ex])).toMatchObject({recorded:1,editor:1,exported:1});
 const modes=auditPipelineModes(passport,duplicate,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[]);
 for(const conflicting of [{...clip,savedBytes:100001},{...clip,savedAt:101},{...clip,cameraId:"front"}]){
  const history={...duplicate,entries:[conflicting]};
  expect(auditMediaCoverage(passport,history,[ed],[ex])).toMatchObject({recorded:0,editor:0,exported:0});
  expect(archivedDiagnosticExportCandidates(history,modes,[ed])).toEqual([]);
 }
});

it("selects an exact saved diagnostic mode without substituting a missing or ambiguous camera",()=>{
 const modes=auditPipelineModes(passport,h,[{cameraId:"rear",size:"1280x720",fps:30,recorded:false}],[],[]);
 const requested={cameraId:"rear",size:"1280x720",fps:30};
 expect(selectAuditPipelineMode(modes,requested)).toEqual(modes[0]);
 expect(selectAuditPipelineMode(modes,{...requested,fps:60})).toBeNull();
 expect(selectAuditPipelineMode(modes,{...requested,cameraId:"front"})).toBeNull();
 expect(selectAuditPipelineMode([...modes,...modes],requested)).toBeNull();
});

it("scopes an explicit practical chain to one unfinished mode, including archived continuation",()=>{
 const modes=auditPipelineModes(passport,h,[{cameraId:"rear",size:"1280x720",fps:30,recorded:false},{cameraId:"front",size:"1280x720",fps:30,recorded:false}],[],[]);
 const rear=modes[0]!;
 expect(auditPipelineScope(modes,rear,true,true)).toEqual([rear]);
 expect(auditPipelineScope(modes,{...rear,fps:60},true,true)).toEqual([]);
 expect(auditPipelineScope([{...rear,chainThreePositions:true},modes[1]!],rear,true,true)).toEqual([]);
 expect(auditPipelineScope(modes,undefined,true,true)).toEqual(modes);
});

it("resumes linked saved files before another capture or render, rejecting foreign and stale evidence",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[ex]);
 const select=(exports:Parameters<typeof linkedDiagnosticRecheckCandidates>[3])=>linkedDiagnosticRecheckCandidates(history,modes,[ed],exports);
 expect(select([ex])).toEqual([{editor:ed,output:ex}]);
 expect(select([{...ex,checkedAt:109}])).toEqual([]);
 expect(select([ex,{...ex,cameraId:"front"}])).toEqual([]);
 expect(select([ex,{...ex,outputBytes:8192}])).toEqual([]);
 expect(select([{...ex,captureId:2,outputClipId:"native-diagnostic-export-2-120"}])).toEqual([]);
 expect(linkedDiagnosticRecheckCandidates(history,modes.map(m=>({...m,chainThreePositions:true})),[ed],[ex])).toEqual([]);
});

it("counts full MP4 decoding only once for the durable matching planned mode",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:110};
 expect(auditFullMp4Modes(passport,history,[proof,proof])).toBe(1);
 expect(auditFullMp4Modes(passport,history,[{...proof,bytes:99999}])).toBe(0);
 expect(auditFullMp4Modes(passport,history,[proof,{...proof,cameraId:"front"}])).toBe(0);
 expect(auditFullMp4Modes(passport,history,[{...proof,checkedAt:99}])).toBe(0);
});

it("counts a full chain only when both decoder proofs match the same durable capture and current export",()=>{
 const original={...row,diagnosticClip:true};
 const history={...h,entries:[original]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const mp4={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 const webm={output,frames:60,checkedAt:140};
 const coverage=(m:typeof mp4[],w:typeof webm[],exports=[output])=>auditFullDecodeCoverage(passport,history,[editor],exports,m,w);
 expect(coverage([mp4],[webm])).toEqual({fullMp4:1,fullWebm:1,fullChain:1});
 expect(coverage([mp4,mp4],[webm,webm]).fullChain).toBe(1);
 expect(coverage([],[webm]).fullChain).toBe(0);
 expect(coverage([mp4],[{...webm,output:{...output,outputBytes:4097}}]).fullChain).toBe(0);
 expect(coverage([mp4],[webm,{...webm,frames:59}]).fullChain).toBe(0);
 expect(coverage([mp4],[webm],[{...output,outputClipId:"native-diagnostic-export-1-121",checkedAt:121}]).fullChain).toBe(0);
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[output]);
 expect(fullDecodeCandidates(history,modes,[editor],[output],[mp4],[])[0]).toMatchObject({mp4Done:true,webmDone:false});
 expect(fullDecodeCandidates({...history,entries:[original,{...original,cameraId:"front"}]},modes,[editor],[output],[mp4],[webm])).toEqual([]);
});

it("does not count a microphone-enabled clip as completion of the silent diagnostic media chain",()=>{
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120};
 expect(auditMediaCoverage(passport,{...h,modeEntries:[{...row,diagnosticClip:true,audioRequested:true}]},[ed],[ex])).toMatchObject({editor:0,exported:0});
});

it("counts actual planned and recorded modes consistently behind stale inventory IDs",()=>{
 const current={...passport,activeCameraIds:[...Array.from({length:70},(_,i)=>"missing-"+i),"rear"]};
 expect(auditRecordingCoverage(current,{...h,modeEntries:[row]})).toEqual({total:1,recorded:1,unconfirmed:0});
});

it("counts actual small and portrait AVC modes in the same declaration plan as the recording queue",()=>{
 const small={...mode,width:96,height:96,fps:25},portrait={...mode,width:2160,height:3840};
 const hevc={...mode,width:800,height:600},oversized={...mode,width:9000,height:720};
 const modes=[small,portrait,hevc,oversized];
 const current:CameraAuditCheckpoint={...passport,cameras:{rear:{...camera,functionalPlan:modes,codecChecks:modes.map(m=>({width:m.width,height:m.height,fpsRequested:m.fps,status:"declared-compatible",recordedAndVerified:false,encoders:[{name:"encoder",mime:m===hevc?"video/hevc":"video/avc",declaredOnly:true}]}))}}};
 const saved={...row,width:96,height:96,fps:25,mp4VideoWidth:96,mp4VideoHeight:96,mp4SampledFps:25,mp4TailSampledFps:25};
 expect(auditRecordingCoverage(current,{...h,entries:[saved]})).toEqual({total:2,recorded:1,unconfirmed:0});
});

it("keeps exact normal recording evidence behind incomplete codec plans rather than losing a valid active camera",()=>{
 const stale=Object.fromEntries(Array.from({length:64},(_,i)=>{
  const id="old-"+i;
  return [id,{...camera,cameraId:id,codecChecks:[]}];
 }));
 const current:CameraAuditCheckpoint={...passport,activeCameraIds:[...Object.keys(stale),"rear"],cameras:{...stale,rear:camera}};
 // A complete declaration row with no usable normal modes must not consume
 // an evidence slot when the actionable plan contains another camera.
 expect(auditRecordingCoverage(current,{...h,entries:[row]})).toEqual({total:1,recorded:1,unconfirmed:0});
});

it("resumes the missing decoder on a retained half-completed chain before decoding another capture twice",()=>{
 const original={...row,diagnosticClip:true};
 const newer={...original,captureId:2,savedAt:200};
 const history={...h,entries:[original,newer]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[ex]);
 const candidates=fullDecodeCandidates(history,modes,[ed,{...ed,captureId:2,checkedAt:210}],[ex,{...ex,captureId:2,checkedAt:220,outputClipId:"native-diagnostic-export-2-220"}],[proof],[]);
 expect(candidates.map(x=>x.editor.captureId)).toEqual([1,2]);
 expect(candidates[0]).toMatchObject({mp4Done:true,webmDone:false});
});

it("excludes historical short output from every export coverage stage and saved-file continuation",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110,verifiedSeekFrames:2};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:1,checkedAt:120,outputClipId:"native-diagnostic-export-1-120",verifiedSeekFrames:2,downloadsVerifiedAt:130};
 expect(auditSampledCoverage(passport,history,[editor],[output])).toMatchObject({recorded:1,editor:1,exported:0,chainThreePositions:0,downloadsPublished:0});
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[output]);
 expect(linkedDiagnosticRecheckCandidates(history,modes,[editor],[output])).toEqual([]);
 expect(fullDecodeCandidates(history,modes,[editor],[output],[],[])).toEqual([]);
 expect(archivedDiagnosticExportCandidates(history,modes,[editor],true)).toEqual([editor]);
 expect(auditMediaCoverage(passport,history,[editor],[{...output,durationSeconds:2}]).exported).toBe(1);
 expect(auditMediaCoverage(passport,history,[editor,{...editor,bytes:200000}],[output]).editor).toBe(0);
});

it("cross-checks full decoder count against the complete durable MP4 timeline",()=>{
 const original={...row,diagnosticClip:true,mp4TimelineCompleted:true,mp4TimelineSamples:120,mp4TimelineSampledFps:30};
 const history={...h,entries:[original]};
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 expect(auditFullMp4Modes(passport,history,[proof])).toBe(1);
 expect(auditFullMp4Modes(passport,history,[{...proof,submitted:119,decoded:119}])).toBe(0);
 expect(auditFullMp4Modes(passport,{...history,modeEntries:[{...original,mp4TimelineSamples:119}]},[proof])).toBe(0);
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const webm={output,frames:60,checkedAt:140};
 expect(auditFullDecodeCoverage(passport,history,[editor],[output],[proof],[webm]).fullChain).toBe(1);
 expect(auditFullDecodeCoverage(passport,history,[editor],[output],[{...proof,submitted:119,decoded:119}],[webm]).fullChain).toBe(0);
 // Older partial evidence is intentionally valid as historical recording
 // evidence, but must never bypass the independently known full count.
 const partial={...row,diagnosticClip:true};
 const short={...proof,submitted:119,decoded:119};
 for(const journal of [
  {...h,modeEntries:[partial],entries:[original]},
  {...h,modeEntries:[original],entries:[partial]},
  {...h,entries:[partial,original]},
  {...h,entries:[original,partial]},
 ]){
  expect(auditFullMp4Modes(passport,journal,[proof])).toBe(1);
  expect(auditFullMp4Modes(passport,journal,[short])).toBe(0);
  expect(auditFullDecodeCoverage(passport,journal,[editor],[output],[short],[webm])).toEqual({fullMp4:0,fullWebm:1,fullChain:0});
  expect(auditFullDecodeCoverage(passport,journal,[editor],[output],[proof],[webm]).fullChain).toBe(1);
 }
});

it("does not grant export stages when one saved output ID has inconsistent measured duration",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110,verifiedSeekFrames:2};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120",verifiedSeekFrames:2,downloadsVerifiedAt:130};
 for(const changed of [1.9,1]){
  const outputs=[output,{...output,durationSeconds:changed}];
  expect(auditSampledCoverage(passport,history,[editor],outputs)).toMatchObject({recorded:1,editor:1,exported:0,chainThreePositions:0,downloadsPublished:0});
  const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],outputs);
  expect(fullDecodeCandidates(history,modes,[editor],outputs,[],[])).toEqual([]);
 }
});

it("does not resume a conflicting editor identity or hide an older output conflict behind a fresh render",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110,verifiedSeekFrames:2};
 const first={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const newer={...first,checkedAt:140,outputClipId:"native-diagnostic-export-1-140"};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[]);
 const editors=[editor,{...editor,bytes:200000}];
 expect(archivedDiagnosticExportCandidates(history,modes,editors)).toEqual([]);
 expect(linkedDiagnosticRecheckCandidates(history,modes,editors,[first])).toEqual([]);
 expect(fullDecodeCandidates(history,modes,editors,[first],[],[])).toEqual([]);
 const outputs=[first,newer,{...first,durationSeconds:1.9}];
 expect(linkedDiagnosticRecheckCandidates(history,modes,[editor],outputs)).toEqual([]);
 expect(fullDecodeCandidates(history,modes,[editor],outputs,[],[])).toEqual([]);
 expect(fullDecodeCandidates(history,modes,[editor],[first,newer],[],[])).toHaveLength(1);
});

it("queues at most three distinct unfinished retained modes and skips any mode with a completed linked pair",()=>{
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const make=(id:number,cameraId:string,fps:number,mp4Done=false,webmDone=false)=>({editor:{...editor,captureId:id,cameraId,fps},output:{...output,captureId:id,cameraId,fps,outputClipId:"native-diagnostic-export-"+id+"-120"},mp4Done,webmDone});
 const half=make(1,"rear",30,true),duplicate=make(2,"rear",30),done=make(3,"front",30,true,true),old=make(4,"front",30),second=make(5,"rear",60),third=make(6,"front",60),fourth=make(7,"other",30);
 const pairs=[half,old,duplicate,second,third,fourth,done];
 expect(pendingFullDecodeBatch(pairs,99)).toEqual([half,second,third]);
 expect(pendingFullDecodeBatch(pairs,1)).toEqual([half]);
 expect(pendingFullDecodeBatch(pairs,0)).toEqual([]);
 expect(pendingFullDecodeBatch([old,done])).toEqual([]);
});

it("limits saved continuation to distinct modes without replacing the selected capture",()=>{
 const row={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:4096,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const second={...row,captureId:3,fps:60},third={...row,captureId:4,cameraId:"front"},fourth={...row,captureId:5,width:1920};
 const candidates=[row,{...row,captureId:2},second,third,fourth];
 expect(distinctSavedDiagnosticModes(candidates,x=>x,3)).toEqual([row,second,third]);
 expect(distinctSavedDiagnosticModes(candidates,x=>x,1)).toEqual([row]);
 expect(distinctSavedDiagnosticModes(candidates,x=>x,10)).toEqual([row,second,third]);
});

it("continues full decoding of a retained MP4 before an export exists, skips completed modes and rejects inconsistent native evidence",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[]);
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 expect(pendingArchivedMp4Modes(passport,history,modes,[editor],[])).toEqual([editor]);
 expect(fullDecodeCandidates(history,modes,[editor],[],[],[])).toEqual([]);
 expect(pendingArchivedMp4Modes(passport,history,modes,[editor],[proof])).toEqual([]);
 expect(archivedMp4ModeConfirmed(passport,history,modes[0]!,[proof])).toBe(true);
 expect(pendingArchivedMp4Modes(passport,history,modes,[{...editor,bytes:2048}],[])).toEqual([]);
 expect(pendingArchivedMp4Modes(passport,{...history,entries:[...history.entries,{...history.entries[0]!,cameraId:"front"}]},modes,[editor],[])).toEqual([]);
 expect(pendingArchivedMp4Modes(passport,history,modes,[editor],[],0)).toEqual([]);
 expect(archivedMp4ModeConfirmed(passport,history,modes[0]!,[{...proof,bytes:2048}])).toBe(false);
});

it("retains older available originals before deduplicating modes and reports full decoder stages separately",async()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const newer={...ed,captureId:2,checkedAt:210};
 const other={...ed,captureId:3,fps:60};
 const visited:number[]=[];
 const queue=await availableDistinctSavedDiagnosticModes([newer,ed,other],x=>x,2,async x=>{visited.push(x.captureId);return x.captureId!==2;},()=>true);
 expect(queue).toEqual([ed,other]);expect(visited).toEqual([2,1,3]);
 await expect(availableDistinctSavedDiagnosticModes([ed],x=>x,1,async()=>true,()=>false)).rejects.toThrow("остановлена");
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[ed],[],{mp4:[proof],webm:[]});
 expect(modes[0]).toMatchObject({fullMp4Verified:true,fullWebmVerified:false,fullChainVerified:false,exportVerified:false});
});

it("keeps complete linked proof when another independent render of the same capture has not been decoded",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const later={...output,checkedAt:140,outputClipId:"native-diagnostic-export-1-140"};
 const mp4={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 const webm={output,frames:60,checkedAt:135};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[output,later]);
 const candidates=fullDecodeCandidates(history,modes,[editor],[output,later],[mp4],[webm]);
 expect(candidates).toEqual([{editor,output,mp4Done:true,webmDone:true}]);
 expect(pendingFullDecodeBatch(candidates)).toEqual([]);
 expect(auditFullDecodeCoverage(passport,history,[editor],[output,later],[mp4],[webm])).toEqual({fullMp4:1,fullWebm:1,fullChain:1});
 expect(fullDecodeCandidates(history,modes,[editor],[output,later],[mp4],[])[0]?.output).toEqual(later);
 expect(fullDecodeCandidates(history,modes,[editor],[later],[mp4],[webm])[0]?.webmDone).toBe(false);
 expect(fullDecodeCandidates(history,modes,[editor],[output,later,{...output,outputBytes:4097}],[mp4],[webm])).toEqual([]);
});

it("selects an older accessible MP4 for a recorded mode before consent without dropping its exact identity",async()=>{
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,diagnosticClip:true,captureId:2,savedAt:200}]};
 const older={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const newer={...older,captureId:2,checkedAt:210};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[older,newer],[]);
 const candidates=archivedMp4DecodeCandidates(passport,history,modes,[older,newer],[]);
 expect(candidates).toEqual([newer,older]);
 const selected=await availableDistinctSavedDiagnosticModes(candidates,x=>x,1,async x=>x.captureId===1,()=>true);
 expect(selected).toEqual([older]);
 expect(archivedMp4DecodeCandidates(passport,history,modes,[older,newer],[]).find(x=>x.captureId===selected[0]?.captureId)).toEqual(older);
 expect(pendingArchivedMp4Modes(passport,history,modes,[older,newer],[],1)).toEqual([newer]);
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 expect(archivedMp4DecodeCandidates(passport,history,modes,[older,newer],[proof])).toEqual([]);
});

it("keeps alternatives until full-decoder file availability is known and independently skips completed WebM modes",async()=>{
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,diagnosticClip:true,captureId:2,savedAt:200}]};
 const older={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const newer={...older,captureId:2,checkedAt:210};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const later={...output,captureId:2,checkedAt:220,outputClipId:"native-diagnostic-export-2-220"};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[older,newer],[output,later]);
 const candidates=fullDecodeCandidates(history,modes,[older,newer],[output,later],[],[]);
 expect(candidates.map(x=>x.editor.captureId)).toEqual([2,1]);
 const available=await availableDistinctSavedDiagnosticModes(unfinishedFullDecodeCandidates(candidates),p=>p.editor,3,async p=>p.editor.captureId===1,()=>true);
 expect(available.map(x=>x.editor.captureId)).toEqual([1]);
 const checked=fullDecodeCandidates(history,modes,[older,newer],[output,later],[],[{output,frames:60,checkedAt:130}]);
 expect(unfinishedFullDecodeCandidates(checked,true)).toEqual([]);
 expect(unfinishedFullDecodeCandidates(checked,false)).toHaveLength(2);
 expect(pendingFullDecodeBatch(checked)[0]?.editor.captureId).toBe(1);
});

it("resumes independent three-position MP4 editor sampling before any export and skips already sampled modes",async()=>{
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,diagnosticClip:true,captureId:2,savedAt:200}]};
 const older={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const newer={...older,captureId:2,checkedAt:210,durationSeconds:null};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[older,newer],[]);
 const candidates=archivedMp4SamplingCandidates(passport,history,modes,[older,newer]);
 expect(candidates).toEqual([newer,older]);
 expect(await availableDistinctSavedDiagnosticModes(candidates,x=>x,3,async x=>x.captureId===1,()=>true)).toEqual([older]);
 const sampled={...older,verifiedSeekFrames:2};
 const completed=auditPipelineModes(passport,history,modes,[sampled,newer],[]);
 expect(completed[0]?.editorThreePositions).toBe(true);
 expect(completed[0]?.exportVerified).toBe(false);
 expect(archivedMp4SamplingCandidates(passport,history,completed,[sampled,newer])).toEqual([]);
 expect(archivedMp4SamplingCandidates(passport,history,modes,[{...older,bytes:2048}])).toEqual([]);
});

it("samples a retained WebM independently of MP4 seeks and full decoding, without repeating a completed mode",async()=>{
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,diagnosticClip:true,captureId:2,savedAt:200}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const newer={...editor,captureId:2,checkedAt:210};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const later={...output,captureId:2,checkedAt:220,outputClipId:"native-diagnostic-export-2-220"};
 const modes=[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}];
 const pending=auditPipelineModes(passport,history,modes,[editor,newer],[output,later]);
 const pairs=fullDecodeCandidates(history,pending,[editor,newer],[output,later],[],[]);
 expect(pending[0]).toMatchObject({webmThreePositions:false,editorThreePositions:false,chainThreePositions:false});
 const selected=await availableDistinctSavedDiagnosticModes(unfinishedWebmSamplingCandidates(pairs,pending),p=>p.editor,1,async p=>p.editor.captureId===1,()=>true);
 expect(selected[0]?.output).toEqual(output);
 const sampled={...output,verifiedSeekFrames:2};
 const checked=auditPipelineModes(passport,history,modes,[editor,newer],[sampled,later]);
 expect(checked[0]).toMatchObject({webmThreePositions:true,editorThreePositions:false,chainThreePositions:false});
 expect(unfinishedWebmSamplingCandidates(fullDecodeCandidates(history,checked,[editor,newer],[sampled,later],[],[]),checked)).toEqual([]);
 const full=auditPipelineModes(passport,history,modes,[{...editor,verifiedSeekFrames:2},newer],[sampled,later]);
 expect(full[0]?.chainThreePositions).toBe(true);
});


it("offers a durable native-only MP4 for an independent stage before editor import or export",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[],[],{mp4:[],webm:[]});
 const status:NativeCaptureStatus={state:"saved",message:"",startedAt:1,captureId:1,diagnosticClip:true,captureServiceActive:false,
  stabilization:"unknown",stabilizationCaptureResultObserved:false,savedBytes:100000,savedUri:"",videoOnly:true,cameraId:"rear",width:1280,height:720,fps:30};
 expect(modes[0]?.editorVerified).toBe(false);
 expect(pendingNativeMp4Mode(history,modes,status)).toEqual(modes[0]);
 expect(pendingNativeMp4Mode(history,modes,status,true)).toEqual(modes[0]);
 expect(pendingNativeMp4Mode(history,modes,{...status,savedBytes:100001})).toBeNull();
 expect(pendingNativeMp4Mode(history,modes,{...status,captureId:2})).toBeNull();
 expect(pendingNativeMp4Mode(history,modes,{...status,captureServiceActive:true})).toBeNull();
 expect(pendingNativeMp4Mode(history,[{...modes[0]!,fullMp4Verified:true}],status)).toBeNull();
 expect(pendingNativeMp4Mode(history,[{...modes[0]!,editorThreePositions:true}],status,true)).toBeNull();
 expect(pendingNativeMp4Mode({...history,entries:[...history.entries,{...row,diagnosticClip:true,savedBytes:100001}]},modes,status)).toBeNull();
});

it("requires the exact durable journal and independent complete sample count before writing MP4 proof",()=>{
 const journal={...row,diagnosticClip:true,mp4TimelineCompleted:true,mp4TimelineSamples:120};
 const history={...h,entries:[journal]};
 const proof={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed",checkedAt:130};
 expect(matchesDurableMp4Decode(history,proof)).toBe(true);
 expect(matchesDurableMp4Decode(history,{...proof,submitted:119,decoded:119})).toBe(false);
 expect(matchesDurableMp4Decode(history,{...proof,checkedAt:99})).toBe(false);
 expect(matchesDurableMp4Decode(history,{...proof,bytes:100001})).toBe(false);
 expect(matchesDurableMp4Decode({...history,entries:[]},proof)).toBe(false);
 expect(matchesDurableMp4Decode({...history,entries:[journal,{...journal,mp4TimelineSamples:119}]},proof)).toBe(false);
});


it("resumes an older accessible WebM of the exact same MP4 before requesting a fresh render",async()=>{
 const journal={...row,diagnosticClip:true};
 const history={...h,entries:[journal]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const older={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const newer={...older,checkedAt:125,outputClipId:"native-diagnostic-export-1-125"};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[older,newer]);
  const samples=linkedDiagnosticRecheckCandidates(history,modes,[editor],[older,newer],true);
 expect(samples.map(p=>p.output)).toEqual([newer,older]);
 const sampled=await availableDistinctSavedDiagnosticModes(samples,p=>p.editor,1,async p=>p.output.outputClipId===older.outputClipId,()=>true);
 expect(sampled[0]?.output).toEqual(older);
 const full=fullDecodeCandidates(history,modes,[editor],[older,newer],[],[],true);
 expect(full.map(p=>p.output)).toEqual([newer,older]);
 const chosen=await availableDistinctSavedDiagnosticModes(unfinishedFullDecodeCandidates(full,true),p=>p.editor,1,async p=>p.output.outputClipId===older.outputClipId,()=>true);
 expect(chosen[0]?.output).toEqual(older);
 const checked=fullDecodeCandidates(history,modes,[editor],[older,newer],[],[{output:older,frames:60,checkedAt:130}],true);
 expect(unfinishedFullDecodeCandidates(checked,true)).toEqual([]);
 expect(fullDecodeCandidates(history,modes,[editor],[older,newer,{...older,outputBytes:8192}],[],[],true)).toEqual([]);
});


it("offers unknown-duration WebM only to an authorized recovery queue, never to completed coverage",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const unknown={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:null,checkedAt:120,outputClipId:"native-diagnostic-export-1-120",verifiedSeekFrames:2};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[unknown]);
 expect(modes[0]?.exportVerified).toBe(false);
 expect(modes[0]?.webmDurationRecoverable).toBe(true);
 const sampledEditor={...editor,verifiedSeekFrames:2};
 expect(linkedDiagnosticRecheckCandidates(history,modes,[sampledEditor],[unknown],true)).toEqual([]);
 expect(linkedDiagnosticRecheckCandidates(history,modes,[sampledEditor],[unknown],true,true)).toEqual([{editor:sampledEditor,output:unknown}]);
 const unknownSource={...sampledEditor,durationSeconds:null};
 expect(linkedDiagnosticRecheckCandidates(history,modes,[unknownSource],[unknown],true)).toEqual([]);
 expect(linkedDiagnosticRecheckCandidates(history,modes,[unknownSource],[unknown],true,true)).toEqual([{editor:unknownSource,output:unknown}]);
 expect(auditPipelineModes(passport,history,modes.map(m=>({cameraId:m.cameraId,size:m.size,fps:m.fps,recorded:m.recorded})),[editor],[{...unknown,checkedAt:99}])[0]?.webmDurationRecoverable).toBeUndefined();
 const priorProof={output:unknown,frames:60,checkedAt:130};
 expect(fullDecodeCandidates(history,modes,[editor],[unknown],[],[priorProof])).toEqual([]);
 const queue=fullDecodeCandidates(history,modes,[editor],[unknown],[],[priorProof],true,true);
 expect(queue).toHaveLength(1);expect(queue[0]?.webmDone).toBe(false);
 expect(unfinishedFullDecodeCandidates(queue,true)).toEqual(queue);
 expect(unfinishedWebmSamplingCandidates(queue,modes)).toEqual(queue);
 const recovered={...unknown,durationSeconds:2};
 expect(fullDecodeCandidates(history,modes,[editor],[recovered],[],[priorProof])[0]?.webmDone).toBe(false);
 expect(fullDecodeCandidates(history,modes,[editor],[{...unknown,durationSeconds:1}],[],[],true,true)).toEqual([]);
});


it("finds the exact earlier durable source for explicit recovery of a selected legacy WebM",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:null,checkedAt:110};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:null,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 expect(savedDiagnosticExportSource(history,output,[editor])).toEqual(editor);
 const measured={...editor,durationSeconds:4};
 expect(savedDiagnosticExportSource(history,output,[editor,measured])).toEqual(measured);
 expect(savedDiagnosticExportSource(history,output,[{...editor,checkedAt:121}])).toBeNull();
 expect(savedDiagnosticExportSource(history,output,[{...editor,checkedAt:99}])).toBeNull();
 expect(savedDiagnosticExportSource(history,output,[{...editor,bytes:100001}])).toBeNull();
 expect(savedDiagnosticExportSource(history,output,[{...editor,durationSeconds:11}])).toBeNull();
 expect(savedDiagnosticExportSource(history,output,[measured,{...measured,durationSeconds:6}])).toBeNull();
 expect(savedDiagnosticExportSource({...history,entries:[...history.entries,{...row,diagnosticClip:true,savedBytes:100001}]},output,[editor])).toBeNull();
});


it("resumes pairs with unknown original duration without awarding stored WebM proof prematurely",()=>{
 const history={...h,entries:[{...row,diagnosticClip:true}]};
 const editor={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:null,checkedAt:110,verifiedSeekFrames:2};
 const output={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120",verifiedSeekFrames:2};
 const proof={output,frames:60,checkedAt:130};
 const modes=auditPipelineModes(passport,history,[{cameraId:"rear",size:"1280x720",fps:30,recorded:true}],[editor],[output],{mp4:[],webm:[proof]});
 expect(modes[0]).toMatchObject({exportVerified:false,webmDurationRecoverable:true,fullWebmVerified:false,chainThreePositions:false});
 expect(fullDecodeCandidates(history,modes,[editor],[output],[],[proof])).toEqual([]);
 const queue=fullDecodeCandidates(history,modes,[editor],[output],[],[proof],true,true);
 expect(queue).toEqual([{editor,output,mp4Done:false,webmDone:false}]);
 expect(unfinishedWebmSamplingCandidates(queue,modes)).toEqual(queue);
 expect(linkedDiagnosticRecheckCandidates(history,modes,[editor],[output],true,true)).toEqual([{editor,output}]);
 expect(fullDecodeCandidates(history,modes,[editor],[{...output,durationSeconds:3}],[],[],true,true)).toEqual([]);
 expect(fullDecodeCandidates(history,modes,[{...editor,durationSeconds:4}],[output],[],[proof])[0]?.webmDone).toBe(true);
});


it("keeps separate full-decode capture groups and rejects only conflicted groups",()=>{
 const ed={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,bytes:100000,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
 const ex={captureId:1,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:120,outputClipId:"native-diagnostic-export-1-120"};
 const ed2={...ed,captureId:2,checkedAt:210};
 const ex2={...ex,captureId:2,checkedAt:220,outputClipId:"native-diagnostic-export-2-220"};
 const history={...h,entries:[{...row,diagnosticClip:true},{...row,captureId:2,savedAt:200,diagnosticClip:true}]};
 const planned=[{cameraId:"rear",size:"1280x720",fps:30,recorded:true,editorVerified:false,exportVerified:false,editorThreePositions:false,chainThreePositions:false}];
 expect(fullDecodeCandidates(history,planned,[ed,ed2],[ex,ex2],[],[]).map(x=>x.editor.captureId)).toEqual([2,1]);
 expect(fullDecodeCandidates(history,planned,[ed,ed2],[ex,ex2,{...ex,outputBytes:4097}],[],[]).map(x=>x.editor.captureId)).toEqual([2]);
});
