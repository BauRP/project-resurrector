import { describe,expect,it } from "vitest";
import { buildAnonymousCameraReport } from "./diagnostic-export";
import type { NativeCameraProfile, NativeMp4Inspection } from "./native";
import type { ModeEvidence } from "./camera-passport";

describe("anonymous offline diagnostic passport",()=>{
  it("does not export local camera IDs, paths, error details or browser context",()=>{
    const cam={cameraId:"SENSITIVE-CAMERA-ID",facing:"back",physicalCameraIds:["SENSITIVE-PHYSICAL-ID"],highSpeed:[],sizes:[],fpsRanges:[],profiles:[],isoRange:null,manualSensor:false,toneCurve:false} as NativeCameraProfile;
    const mode={cameraId:"SENSITIVE-WEBVIEW-ID",api:"webview",requested:{width:1920,height:1080,fps:30},state:"recorded",checkedAt:1,
      message:"SENSITIVE-ERROR",context:"SENSITIVE-USER-AGENT",file:{width:1920,height:1080,bytes:2048,mimeType:"video/webm"}} as ModeEvidence;
    const mp4={path:"SENSITIVE-LOCAL-PATH",bytes:2048,width:1920,height:1080,samplesRead:20,audioTrackCount:1,
      audioMime:"SENSITIVE-STRING"} as unknown as NativeMp4Inspection;
    const result=buildAnonymousCameraReport({nativeCameras:[cam],modes:[mode],mp4,checkedAt:"2026-10-27"});
    const text=JSON.stringify(result);
    for(const secret of ["SENSITIVE-CAMERA-ID","SENSITIVE-PHYSICAL-ID","SENSITIVE-WEBVIEW-ID",
      "SENSITIVE-ERROR","SENSITIVE-USER-AGENT","SENSITIVE-LOCAL-PATH","SENSITIVE-STRING"])
      expect(text).not.toContain(secret);
    expect(result.camera2[0]?.camera).not.toEqual(result.webviewModes[0]?.camera);
    expect(result.lastNativeMp4?.audioTrackCount).toBe(1);
  });
  it("keeps high-speed declaration candidates honest and anonymous",()=>{
    const cam:NativeCameraProfile={cameraId:"SECRET-CAMERA",facing:"back",physicalCameraIds:[],
      highSpeed:[{size:"1920x1080",fps:[120,240,240,NaN]},{size:"not-video",fps:[120]}],
      sizes:[],fpsRanges:[],profiles:[],isoRange:null,manualSensor:false,toneCurve:false};
    const report=buildAnonymousCameraReport({nativeCameras:[cam],modes:[],mp4:null,checkedAt:"2026-11-22"});
    expect(report.camera2[0]?.highSpeedDeclared).toEqual([
      {size:"1920x1080",fps:120,evidence:"camera2-declared-only"},
      {size:"1920x1080",fps:240,evidence:"camera2-declared-only"},
    ]);
    expect(JSON.stringify(report)).not.toContain("SECRET-CAMERA");
    expect(report.camera2[0]?.hdrRecordedAndVerified).toBe(false);
  });
});
describe("initial audit in the anonymous passport",()=>{
 it("exports the actual declared candidate plan without disclosing native identifiers or inventing recordings",()=>{
   const firstRun={schema:2,state:"complete",completed:1,total:1,advancedState:"pending",cameras:{
    "SECRET-ID":{cameraId:"SECRET-ID",source:"android-camera2-metadata",state:"metadata-collected",verifiedRecording:false,
    codecChecks:[{width:1920,height:1080,fpsRequested:30,status:"declared-compatible",recordedAndVerified:false,encoders:[{name:"SECRET-ENCODER",mime:"video/avc",declaredOnly:true}]}],
    functionalPlan:[{key:"SECRET-ID|1920|1080|30",cameraId:"SECRET-ID",width:1920,height:1080,fps:30,encoderName:"SECRET-ENCODER",encoderMime:"video/avc",status:"not-run",verifiedRecording:false,evidence:"declared-compatible-only"}]}
   }} as const;
   const report=buildAnonymousCameraReport({nativeCameras:[],modes:[],mp4:null,checkedAt:"2026-11-25",
    firstRun:firstRun as unknown as import("./first-run-camera-audit").CameraAuditCheckpoint});
   expect(report.firstRunCamera2?.cameras[0]?.plannedModes).toEqual([{width:1920,height:1080,fps:30,evidence:"declared-compatible-only",status:"not-run",verifiedRecording:false}]);
   expect(JSON.stringify(report)).not.toContain("SECRET-");
 });
});

it("exports measured seek evidence without leaking capture identifiers or claiming all-frame verification",()=>{
 const ed={captureId:987654321,cameraId:"SECRET-CAMERA",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1,verifiedSeekFrames:2};
 const ex={captureId:ed.captureId,cameraId:ed.cameraId,width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:2,verifiedSeekFrames:1};
 const report=buildAnonymousCameraReport({nativeCameras:[],modes:[],mp4:null,checkedAt:"2026-11-30",editorObservations:[ed],exportObservations:[ex]});
 expect(report.editorDiagnosticObservations[0]).toMatchObject({verifiedSeekFrames:2,fullPipelineVerified:false});
 expect(report.exportDiagnosticObservations[0]).toMatchObject({verifiedSeekFrames:1,downloadsPublicationVerified:false,fullPipelineVerified:false});
 expect(JSON.stringify(report)).not.toContain("SECRET-CAMERA");
 expect(JSON.stringify(report)).not.toContain("987654321");
});

it("reports historical Downloads readback without revealing the linked local clip ID",()=>{
 const row={captureId:7,cameraId:"SECRET-ID",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:100,outputClipId:"native-diagnostic-export-7-100",downloadsVerifiedAt:101};
 const report=buildAnonymousCameraReport({nativeCameras:[],modes:[],mp4:null,checkedAt:"2026-11-30",exportObservations:[row]});
 expect(report.exportDiagnosticObservations[0]).toMatchObject({downloadsPublicationVerified:true,fullPipelineVerified:false});
 expect(JSON.stringify(report)).not.toContain(row.outputClipId);
 expect(JSON.stringify(report)).not.toContain("SECRET-ID");
});

it("exports high-speed practical coverage as anonymous mode status without raw keys or full-frame claims",()=>{
 const cam={cameraId:"SECRET-HIGH",facing:"back",physicalCameraIds:[],highSpeed:[{size:"1920x1080",fps:[120,240]}],sizes:[],fpsRanges:[],profiles:[],isoRange:null,manualSensor:false,toneCurve:false} as NativeCameraProfile;
 const proof:ModeEvidence={api:"camera2",cameraId:cam.cameraId,requested:{width:1920,height:1080,fps:120},state:"recorded",highSpeedTimingVerified:true,checkedAt:100,file:{width:1920,height:1080,bytes:2048,mimeType:"video/avc"}};
 const report=buildAnonymousCameraReport({nativeCameras:[cam],modes:[proof],mp4:null,checkedAt:"2026-12-01"});
 expect(report.highSpeedPracticalModes).toEqual([{camera:"camera-1",size:"1920x1080",fps:120,status:"recorded",allFramesVerified:false},{camera:"camera-1",size:"1920x1080",fps:240,status:"pending",allFramesVerified:false}]);
 expect(report.fullDecoderCoverage).toBeNull();
 expect(JSON.stringify(report)).not.toContain("SECRET-HIGH");
});

it("exports separate anonymous public and physical inventory counts and excludes ambiguous repeated profiles",()=>{
 const base={facing:"back",highSpeed:[],sizes:[],fpsRanges:[],profiles:[],isoRange:null,manualSensor:false,toneCurve:false} as const;
 const rear={...base,cameraId:"private-logical",physicalCameraIds:["private-wide","private-tele","private-wide"]} as unknown as NativeCameraProfile;
 const wide={...base,cameraId:"private-wide",physicalCameraIds:[]} as unknown as NativeCameraProfile;
 const duplicate={...wide,cameraId:"private-duplicate"};
 const report=buildAnonymousCameraReport({nativeCameras:[rear,wide,duplicate,duplicate],modes:[],mp4:null,checkedAt:"2026-12-01"});
 expect(report.camera2Catalog).toMatchObject({publicIdCount:3,unambiguousPublicCount:2,ambiguousPublicIdCount:1,declaredPhysicalIdCount:2,separatelyListedPhysicalIdCount:1,physicalOnlyIdCount:1});
 expect(report.camera2).toHaveLength(2);
 expect(report.camera2[0]).toMatchObject({physicalCameraCount:2,separatelyListedPhysicalCount:1});
 expect(JSON.stringify(report)).not.toContain("private-");
});

it("exports only anonymous observed physical member counts, not local physical IDs",()=>{
 const cam={cameraId:"private-parent",facing:"back",physicalCameraIds:["private-wide","private-tele"],highSpeed:[],sizes:[],fpsRanges:[],profiles:[],isoRange:null,manualSensor:false,toneCurve:false} as NativeCameraProfile;
 const probe={cameraId:cam.cameraId,width:1280,height:720,fpsRequested:30,source:"camera2-capture-result",selected:"eis",state:"capture-result-confirmed",eisDeclared:true,oisDeclared:false,previewDeclared:false,recordedFileVerified:false,message:"",framesObserved:3,confirmations:3,captureResultEis:1,fpsRangeApplied:true,fpsRangeMin:15,fpsRangeMax:30,physicalObservation:{members:[{id:"private-wide",frames:2},{id:"private-tele",frames:1}],unknownFrames:0}} as const;
 const report=buildAnonymousCameraReport({nativeCameras:[cam],modes:[],mp4:null,checkedAt:"2026-12-01",stabilization:[{...probe,physicalObservation:{members:[...probe.physicalObservation.members],unknownFrames:0}}]});
 expect(report.stabilizationTests[0]?.physicalObservation).toEqual({observedMemberCount:2,memberFrameCounts:[2,1],unknownFrames:0,recordingVerified:false});
 expect(JSON.stringify(report)).not.toContain("private-");
});

it("includes live encoder candidates anonymously and distinguishes declarations from measured synthetic frames",()=>{
 const mode={name:"SECRET-ENCODER-LIVE",mime:"video/avc",width:1280,height:720,fps:30};
 const report=buildAnonymousCameraReport({nativeCameras:[],modes:[],mp4:null,checkedAt:"2026-12-01",encoderCandidates:[mode,mode]});
 expect(report.encoderPracticalCoverage).toEqual([{mime:"video/avc",width:1280,height:720,fps:30,syntheticFramesConfirmed:false,cameraRecordingVerified:false}]);
 expect(JSON.stringify(report)).not.toContain("SECRET-ENCODER-LIVE");
});
