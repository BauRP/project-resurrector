import {describe,it,expect} from "vitest";
import {nativeAnonymizedAuditReport} from "./native-audit-report";
import {nativeBitrateEvidence} from "./native-bitrate-evidence";
describe("anonymous camera/fold diagnostic export",()=>{
 const sample={entries:[{state:"saved_interrupted",cameraId:"private-camera-123",
    savedUri:"content://person/videos/secret.mp4",message:"private filename",
    captureId:1738181111,startedAt:1738181111,lastFoldAt:1738182222,
    width:1920,height:1080,fps:30,savedBytes:250000,
    mp4HasVideoTrack:true,mp4HasAudioTrack:false,
    mp4FoldProbes:3,mp4FoldMatched:2,foldPostureChanges:1}],omittedEarlier:0,maxEntries:24};
 it("strips identities, paths, timestamps and arbitrary messages",()=>{
  const text=nativeAnonymizedAuditReport(sample);
  for(const value of ["private-camera-123","content://","cameraId","savedUri","captureId",
     "startedAt","lastFoldAt","private filename","secret.mp4"])
    expect(text).not.toContain(value);
  expect(text).toContain("saved_interrupted");
  expect(text).toContain("foldChecks");
 });
 it("bounds to 24 entries and refuses invalid counts",()=>{
  const rows=Array.from({length:70},()=>({state:"saved",fps:-24,mp4FoldProbes:1000}));
  const json=JSON.parse(nativeAnonymizedAuditReport({entries:rows,omittedEarlier:46,maxEntries:24}));
  expect(json.entries).toHaveLength(24);
  expect(json.entries[0].mode.fps).toBeNull();
  expect(json.entries[0].fold.foldChecks).toBeNull();
  expect(json.omittedEarlier).toBe(46);
 });
});
it("retains actual late video timing evidence without exposing capture identity",()=>{
 const history={entries:[{state:"saved",cameraId:"secret",mp4VideoTimestampRollbacks:2,mp4VideoTimestampDuplicates:1,mp4TailVideoSamples:30,mp4TailNearEnd:true}],omittedEarlier:0,maxEntries:24};
 const report=JSON.parse(nativeAnonymizedAuditReport(history));
 expect(report.entries[0].media).toMatchObject({videoTimestampRollbacks:2,videoTimestampDuplicates:1,tailVideoSamples:30,tailVideoNearEnd:true});
 expect(JSON.stringify(report)).not.toContain("secret");
});

it("separates configured 4K bitrate, track header and actual container rate without claiming orphan files",()=>{
 const row={state:"saved",width:3840,height:2160,fps:30,configuredVideoBitrate:16000000,mp4VideoTrackBitrate:12500000,mp4TracksInspected:true,mp4HasVideoTrack:true,savedBytes:15000000,mp4DurationMs:10000,cameraId:"secret"};
 expect(nativeBitrateEvidence(row)).toEqual({configuredVideoBitsPerSecond:16000000,videoTrackHeaderBitsPerSecond:12500000,averageContainerBitsPerSecond:12000000});
 for(const bad of [{state:"recording"},{state:"interrupted"},{mp4TracksInspected:false},{mp4HasVideoTrack:false},{savedBytes:0}])expect(nativeBitrateEvidence({...row,...bad})).toMatchObject({videoTrackHeaderBitsPerSecond:null,averageContainerBitsPerSecond:null});
 expect(nativeBitrateEvidence({...row,mp4DurationMs:0,mp4VideoTrackBitrate:NaN}).averageContainerBitsPerSecond).toBeNull();
 const result=JSON.parse(nativeAnonymizedAuditReport({entries:[row],omittedEarlier:0,maxEntries:24}));
 expect(result.entries[0].media.bitrate.averageContainerBitsPerSecond).toBe(12000000);
 expect(JSON.stringify(result)).not.toContain("secret");
});
