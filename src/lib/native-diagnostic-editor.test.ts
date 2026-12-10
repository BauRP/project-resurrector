// @vitest-environment jsdom
import {describe,it,expect,vi,beforeEach} from "vitest";
import {eligibleDiagnosticEditorClip,validDiagnosticEditorSource,importDiagnosticEditorClip,readDiagnosticEditorObservations,refreshArchivedDiagnosticEditor,resumeDiagnosticEditorClip} from "./native-diagnostic-editor";
import type {NativeCaptureStatus} from "./native-capture";
import type {RecordedClip} from "./clip-persistence";
const status:NativeCaptureStatus={state:"saved",message:"",startedAt:1,captureId:7,diagnosticClip:true,captureServiceActive:false,stabilization:"unknown",stabilizationCaptureResultObserved:false,savedBytes:2048,savedUri:"",videoOnly:true,cameraId:"rear",width:1280,height:720,fps:30,mp4TracksInspected:true,mp4HasVideoTrack:true,mp4FirstFrameDecodable:true,mp4VideoWidth:1280,mp4VideoHeight:720,mp4VideoSamples:60,audioRequested:false};
const source={captureId:7,path:"/data/user/0/app/files/native-video/test.mp4",bytes:2048};
beforeEach(()=>localStorage.clear());
describe("actual diagnostic recording to editor media storage",()=>{
 it("rejects active, ordinary, mismatched and oversized files",()=>{
  expect(eligibleDiagnosticEditorClip(status)).toBe(true);
  expect(eligibleDiagnosticEditorClip({...status,captureServiceActive:true})).toBe(false);
  expect(eligibleDiagnosticEditorClip({...status,diagnosticClip:false})).toBe(false);
  expect(validDiagnosticEditorSource(status,{...source,captureId:8})).toBe(false);
  expect(validDiagnosticEditorSource(status,{...source,path:"/data/files/../native-video/test.mp4"})).toBe(false);
  expect(eligibleDiagnosticEditorClip({...status,savedBytes:33*1024*1024})).toBe(false);
 });
 it("reads the stored original, decodes its frame and persists only actual observations",async()=>{
  let stored:RecordedClip|undefined;
  const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
  const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,source:"html-video-loadeddata" as const}));
  const row=await importDiagnosticEditorClip(status,new AbortController().signal,{
   source:async()=>source,load:async()=>blob,
   save:async clip=>{stored=clip;},read:async()=>stored!,decode,
  });
  expect(stored?.id).toBe("native-diagnostic-7");
  expect(decode).toHaveBeenCalledWith(stored?.blob,expect.anything());
  expect(readDiagnosticEditorObservations()).toEqual([row]);
 });
 it("does not certify changed stored data or a cancelled operation",async()=>{
  const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
  const altered=new Blob([new Uint8Array(2048).fill(1)],{type:"video/mp4"});
  let stored:RecordedClip|undefined;
  const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,source:"html-video-loadeddata" as const}));
  const deps={source:async()=>source,load:async()=>blob,save:async(clip:RecordedClip)=>{stored=clip;},read:async()=>({...stored!,blob:altered}),decode};
  await expect(importDiagnosticEditorClip(status,new AbortController().signal,deps)).rejects.toThrow("байты");
  expect(decode).not.toHaveBeenCalled();
  const c=new AbortController();c.abort();
  await expect(importDiagnosticEditorClip(status,c.signal,deps)).rejects.toThrow("отменена");
  expect(readDiagnosticEditorObservations()).toEqual([]);
 });
});

describe("archived diagnostic editor continuation",()=>{
 const prior={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1};
 const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
 const decoded={width:1280,height:720,durationSeconds:4,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const};
 it("reopens and decodes the old MP4 without replacing it",async()=>{
  const deps={read:vi.fn(async()=>clip),decode:vi.fn(async()=>decoded)};
  const result=await refreshArchivedDiagnosticEditor(prior,new AbortController().signal,deps);
  expect(deps.read).toHaveBeenCalledWith(clip.id);
  expect(deps.decode).toHaveBeenCalledWith(clip.blob,expect.anything(),prior.durationSeconds);
  expect(result.verifiedSeekFrames).toBe(2);
  expect(result.checkedAt).toBe(prior.checkedAt);
  expect(readDiagnosticEditorObservations()).toEqual([result]);
 });
 it("does not certify foreign clips, incomplete seek results or cancellation",async()=>{
  const signal=new AbortController();
  const decode=vi.fn(async()=>decoded);
  await expect(refreshArchivedDiagnosticEditor(prior,signal.signal,{read:async()=>({...clip,cameraDeviceId:"front"}),decode})).rejects.toThrow("изменён");
  expect(decode).not.toHaveBeenCalled();
  await expect(refreshArchivedDiagnosticEditor(prior,signal.signal,{read:async()=>clip,decode:async()=>({...decoded,verifiedSeekFrames:1})})).rejects.toThrow("не подтверждены");
  await expect(refreshArchivedDiagnosticEditor(prior,signal.signal,{read:async()=>clip,decode:async()=>{signal.abort();return decoded;}})).rejects.toThrow("отменена");
  expect(readDiagnosticEditorObservations()).toEqual([]);
 });
});

it("retains the original linked import timestamp and stronger seek evidence on re-import",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 let stored:RecordedClip|undefined;
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const}));
 const deps={source:async()=>source,load:async()=>blob,save:async(clip:RecordedClip)=>{stored??=clip;},read:async()=>stored!,decode};
 const first=await importDiagnosticEditorClip(status,new AbortController().signal,deps);
 decode.mockResolvedValueOnce({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true,verifiedSeekFrames:0,source:"html-video-loadeddata"});
 const next=await importDiagnosticEditorClip(status,new AbortController().signal,deps);
 expect(next).toEqual(first);
 expect(readDiagnosticEditorObservations()).toEqual([first]);
 await expect(importDiagnosticEditorClip(status,new AbortController().signal,{...deps,read:async()=>({...stored!,mode:"normal"})})).rejects.toThrow("байты");
 expect(readDiagnosticEditorObservations()).toEqual([first]);
});

it("preserves known source duration across repeat decoding and rejects a contradictory duration",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 let stored:RecordedClip|undefined;
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const}));
 const deps={source:async()=>source,load:async()=>blob,save:async(clip:RecordedClip)=>{stored??=clip;},read:async()=>stored!,decode};
 const signal=new AbortController().signal;
 const first=await importDiagnosticEditorClip(status,signal,deps);
 decode.mockResolvedValueOnce({width:1280,height:720,durationSeconds:2.1,verifiedFirstFrame:true,verifiedSeekFrames:2,source:"html-video-loadeddata"});
 expect(await importDiagnosticEditorClip(status,signal,deps)).toEqual(first);
 decode.mockResolvedValueOnce({width:1280,height:720,durationSeconds:3,verifiedFirstFrame:true,verifiedSeekFrames:2,source:"html-video-loadeddata"});
 await expect(importDiagnosticEditorClip(status,signal,deps)).rejects.toThrow("другому исходному клипу");
 const archivedDeps={read:async()=>stored!,decode:async()=>({width:1280,height:720,durationSeconds:3,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const})};
 await expect(refreshArchivedDiagnosticEditor(first,signal,archivedDeps)).rejects.toThrow("не подтверждены");
 expect(readDiagnosticEditorObservations()).toEqual([first]);
});

it("cancels an unresolved native source lookup without saving or certifying a clip",async()=>{
 const controller=new AbortController(),blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 const deps={source:()=>new Promise<typeof source>(()=>{}),load:vi.fn(async()=>blob),save:vi.fn(async(_clip:RecordedClip)=>{}),read:async()=>{throw Error("unexpected read");},decode:vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,source:"html-video-loadeddata" as const}))};
 const pending=importDiagnosticEditorClip(status,controller.signal,deps);
 controller.abort();
 await expect(pending).rejects.toThrow("отменена");
 expect(deps.load).not.toHaveBeenCalled();expect(deps.save).not.toHaveBeenCalled();
 expect(readDiagnosticEditorObservations()).toEqual([]);
});

it("stops waiting for an in-flight add-only MP4 write and does not certify its late completion",async()=>{
 const controller=new AbortController(),blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 let entered!:()=>void;const writing=new Promise<void>(resolve=>{entered=resolve;});
 let finish!:()=>void;const saved=new Promise<void>(resolve=>{finish=resolve;});
 const deps={source:async()=>source,load:async()=>blob,save:()=>{entered();return saved;},read:vi.fn(async()=>{throw Error("unexpected read");}),decode:vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,source:"html-video-loadeddata" as const}))};
 const pending=importDiagnosticEditorClip(status,controller.signal,deps);
 await writing;controller.abort();
 await expect(pending).rejects.toThrow("отменена");
 finish();expect(deps.read).not.toHaveBeenCalled();expect(deps.decode).not.toHaveBeenCalled();
 expect(readDiagnosticEditorObservations()).toEqual([]);
});


it("recovers missing archived duration without inventing seek evidence",async()=>{
 const prior={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:null,checkedAt:1};
 const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
 const deps={read:async()=>clip,decode:async()=>({width:1280,height:720,durationSeconds:4,verifiedFirstFrame:true as const,verifiedSeekFrames:1,source:"html-video-loadeddata" as const})};
 const signal=new AbortController().signal;
 await expect(refreshArchivedDiagnosticEditor(prior,signal,deps)).rejects.toThrow("не подтверждены");
 const partial={...prior,durationSeconds:4,verifiedSeekFrames:1};
 expect(readDiagnosticEditorObservations()).toEqual([partial]);
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,sampledDurationSeconds:4,source:"html-video-loadeddata" as const}));
 const result=await refreshArchivedDiagnosticEditor(partial,signal,{read:deps.read,decode});
 expect(decode).toHaveBeenCalledWith(clip.blob,signal,4);
 expect(result).toEqual({...partial,verifiedSeekFrames:2});
 expect(readDiagnosticEditorObservations()).toEqual([result]);
});


it("resumes the exact imported original without reimporting and refreshes only missing metadata",async()=>{
 const prior={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1,verifiedSeekFrames:2};
 const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
 const deps={observations:vi.fn(()=>[prior]),read:vi.fn(async()=>clip),importClip:vi.fn(async()=>prior),refresh:vi.fn(async()=>prior)};
 const signal=new AbortController().signal;
 expect(await resumeDiagnosticEditorClip(status,signal,true,deps)).toEqual(prior);
 expect(deps.importClip).not.toHaveBeenCalled();expect(deps.refresh).not.toHaveBeenCalled();
 deps.observations.mockReturnValueOnce([{...prior,verifiedSeekFrames:1}]);
 expect(await resumeDiagnosticEditorClip(status,signal,true,deps)).toEqual(prior);
 expect(deps.refresh).toHaveBeenCalledTimes(1);
 deps.read.mockRejectedValueOnce(Error("Сохранённый видеоклип не найден"));
 await resumeDiagnosticEditorClip(status,signal,true,deps);
 expect(deps.importClip).toHaveBeenCalledTimes(1);
 deps.read.mockRejectedValueOnce(Error("Медиатека заблокирована"));
 await expect(resumeDiagnosticEditorClip(status,signal,true,deps)).rejects.toThrow("Медиатека заблокирована");
 expect(deps.importClip).toHaveBeenCalledTimes(1);
 deps.read.mockResolvedValueOnce({...clip,cameraDeviceId:"front"});
 await expect(resumeDiagnosticEditorClip(status,signal,true,deps)).rejects.toThrow("изменён");
 expect(deps.importClip).toHaveBeenCalledTimes(1);
});


it("completes missing seek positions of a newly restored import before starting the requested three-position export",async()=>{
 const prior={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1,verifiedSeekFrames:1};
 const complete={...prior,verifiedSeekFrames:2};
 const read=vi.fn(async()=>{throw Error("Сохранённый видеоклип не найден");});
 const importClip=vi.fn(async()=>prior),refresh=vi.fn(async()=>complete);
 const signal=new AbortController().signal;
 expect(await resumeDiagnosticEditorClip(status,signal,true,{observations:()=>[],read,importClip,refresh})).toEqual(complete);
 expect(refresh).toHaveBeenCalledWith(prior,signal,true);
 expect(await resumeDiagnosticEditorClip(status,signal,false,{observations:()=>[],read,importClip,refresh})).toEqual(prior);
 expect(refresh).toHaveBeenCalledTimes(1);
 expect(await resumeDiagnosticEditorClip(status,signal,true,{observations:()=>[prior],read,importClip,refresh})).toEqual(complete);
 expect(refresh).toHaveBeenCalledTimes(2);
});


it("uses measured original duration for actual archived seeks without claiming new duration metadata",async()=>{
 const prior={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1,verifiedSeekFrames:0};
 const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
 const evidence={width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const};
 const decode=vi.fn(async()=>({...evidence,sampledDurationSeconds:4}));
 const signal=new AbortController().signal;
 const result=await refreshArchivedDiagnosticEditor(prior,signal,{read:async()=>clip,decode});
 expect(decode).toHaveBeenCalledWith(clip.blob,signal,4);
 expect(result).toEqual({...prior,verifiedSeekFrames:2});
 for(const invalid of [evidence,{...evidence,sampledDurationSeconds:3},{...evidence,sampledDurationSeconds:4,durationSeconds:3}]){
  await expect(refreshArchivedDiagnosticEditor(prior,signal,{read:async()=>clip,decode:async()=>invalid})).rejects.toThrow("не подтверждены");
 }
 await expect(refreshArchivedDiagnosticEditor({...prior,durationSeconds:null},signal,{read:async()=>clip,decode})).rejects.toThrow("не подтверждены");
 expect(readDiagnosticEditorObservations()).toEqual([result]);
});


it("imports an exact Android-measured MP4 even when WebView duration metadata is unavailable",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 let stored:RecordedClip|undefined;
 const nativeStatus={...status,mp4DurationMs:2000,mp4TimelineCompleted:true,mp4TimelineSamples:60,mp4TailFrameDecodable:true};
 const signal=new AbortController().signal;
 const evidence={width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const};
 const decode=vi.fn(async()=>({...evidence,sampledDurationSeconds:2}));
 const deps={source:async()=>source,load:async()=>blob,save:async(clip:RecordedClip)=>{stored??=clip;},read:async()=>stored!,decode};
 const first=await importDiagnosticEditorClip(nativeStatus,signal,deps);
 expect(decode).toHaveBeenCalledWith(blob,signal,2);
 expect(first.durationSeconds).toBe(2);expect(first.verifiedSeekFrames).toBe(2);
 await expect(importDiagnosticEditorClip(nativeStatus,signal,{...deps,decode:async()=>({...evidence,durationSeconds:3})})).rejects.toThrow("измерению Android");
 expect(readDiagnosticEditorObservations()).toEqual([first]);
 localStorage.clear();
 const partial=await importDiagnosticEditorClip(nativeStatus,signal,{...deps,decode:async()=>evidence});
 expect(partial.durationSeconds).toBe(2);expect(partial.verifiedSeekFrames).toBe(0);
 localStorage.clear();
 const unknown=await importDiagnosticEditorClip(status,signal,{...deps,decode:async()=>evidence});
 expect(unknown.durationSeconds).toBeNull();expect(unknown.verifiedSeekFrames).toBe(0);
});


it("reuses the earlier exact import measurement when the original is restored without native duration metadata",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 let stored:RecordedClip|undefined;
 const signal=new AbortController().signal;
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:0,source:"html-video-loadeddata" as const}));
 const deps={source:async()=>source,load:async()=>blob,save:async(clip:RecordedClip)=>{stored=clip;},read:async()=>stored!,decode};
 const prior=await importDiagnosticEditorClip(status,signal,deps);
 const resumed=vi.fn(async()=>({width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,sampledDurationSeconds:2,source:"html-video-loadeddata" as const}));
 const result=await importDiagnosticEditorClip(status,signal,{...deps,decode:resumed});
 expect(resumed).toHaveBeenCalledWith(blob,signal,2);
 expect(result).toEqual({...prior,verifiedSeekFrames:2});
 expect(readDiagnosticEditorObservations()).toEqual([result]);
});


it("recovers an old unknown MP4 duration through the exact saved native original and rejects substituted completion",async()=>{
 const prior:import("./native-diagnostic-editor").DiagnosticEditorObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:null,checkedAt:1};
 const complete={...prior,durationSeconds:2,verifiedSeekFrames:2};
 const nativeStatus={...status,mp4DurationMs:2000,mp4TimelineCompleted:true,mp4TimelineSamples:60,mp4TailFrameDecodable:true};
 const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
 const importClip=vi.fn(async()=>complete),refresh=vi.fn(async()=>complete);
 const signal=new AbortController().signal;
 const deps={observations:()=>[prior],read:async()=>clip,importClip,refresh};
 expect(await resumeDiagnosticEditorClip(nativeStatus,signal,true,deps)).toEqual(complete);
 expect(importClip).toHaveBeenCalledTimes(1);expect(refresh).not.toHaveBeenCalled();
 await expect(resumeDiagnosticEditorClip(nativeStatus,signal,true,{...deps,importClip:async()=>({...complete,captureId:8})})).rejects.toThrow("другому исходному");
 await expect(resumeDiagnosticEditorClip(nativeStatus,signal,true,{...deps,importClip:async()=>({...complete,checkedAt:2})})).rejects.toThrow("другому исходному");
 await expect(resumeDiagnosticEditorClip(nativeStatus,signal,true,{...deps,importClip:async()=>({...complete,verifiedSeekFrames:1}),refresh:async()=>({...complete,verifiedSeekFrames:1})})).rejects.toThrow("не подтверждена");
 await expect(resumeDiagnosticEditorClip(nativeStatus,signal,true,{...deps,observations:()=>[{...complete,durationSeconds:4}]})).rejects.toThrow("другому исходному");
});
