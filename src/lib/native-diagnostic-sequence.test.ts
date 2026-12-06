import {describe,it,expect,vi} from "vitest";
import {diagnosticClipDisposition,waitForDiagnosticClip,validDiagnosticMode,durableDiagnosticClip} from "./native-diagnostic-sequence";
import type {NativeCaptureStatus} from "./native-capture";
const mode={cameraId:"rear",size:"1280x720",fps:30,recorded:false};
const make=(extra:Partial<NativeCaptureStatus>={}):NativeCaptureStatus=>({state:"saved",message:"",startedAt:1,captureId:11,stabilization:"unknown",stabilizationCaptureResultObserved:false,savedBytes:0,savedUri:"",videoOnly:true,cameraId:"rear",width:1280,height:720,fps:30,diagnosticClip:true,captureServiceActive:false,...extra});
describe("diagnostic video sequence",()=>{
 it("waits for the new exact recording and complete service shutdown",()=>{
  expect(diagnosticClipDisposition(make({captureId:10}),10,mode)).toBe("wait");
  expect(diagnosticClipDisposition(make({captureServiceActive:true}),10,mode)).toBe("wait");
  expect(diagnosticClipDisposition(make({diagnosticClip:false}),10,mode)).toBe("foreign");
  expect(diagnosticClipDisposition(make({captureId:12}),10,mode,11)).toBe("foreign");
  expect(diagnosticClipDisposition(make({state:"saved_interrupted"}),10,mode)).toBe("failed");
  expect(diagnosticClipDisposition(make(),10,mode)).toBe("finished");
 });
 it("rejects invalid recorder modes and never trusts an old journal entry",async()=>{
  expect(validDiagnosticMode(mode)).toBe(true);
  expect(validDiagnosticMode({...mode,size:"99999x720"})).toBe(false);
  const history=vi.fn(async()=>({entries:[{captureId:10}],omittedEarlier:0,maxEntries:24}));
  const result=await waitForDiagnosticClip({previousId:10,mode,initial:make(),status:async()=>make(),history,sleep:async()=>{},now:()=>0,continue:()=>true,onStatus:()=>{}});
  expect(result).toBe("failed");expect(history).toHaveBeenCalledTimes(1);
 });
 it("does not query again after cancellation and bounds unresolved start",async()=>{
  let alive=true,clock=0;
  const status=vi.fn(async()=>make({captureId:10}));
  const base={previousId:10,mode,initial:make({captureId:10}),status,history:async()=>({entries:[],omittedEarlier:0,maxEntries:24}),now:()=>clock,continue:()=>alive,onStatus:()=>{}};
  expect(await waitForDiagnosticClip({...base,sleep:async()=>{alive=false;}})).toBe("cancelled");
  expect(status).not.toHaveBeenCalled();
  alive=true;
  expect(await waitForDiagnosticClip({...base,sleep:async()=>{clock+=1500;}})).toBe("unknown");
  expect(status.mock.calls.length).toBeLessThan(31);
 });
});


it("rejects malformed mode identifiers and unverified saved timing",()=>{
 for(const size of ["1280x720x1","1280.0x720"," 1280x720","1280x0720"])expect(validDiagnosticMode({...mode,size})).toBe(false);
 const saved={evidenceVersion:2,captureId:11,diagnosticClip:true,savedAt:100,state:"saved",cameraId:"rear",width:1280,height:720,fps:30,savedBytes:4096,audioRequested:false,mp4TracksInspected:true,mp4HasVideoTrack:true,mp4FirstFrameDecodable:true,mp4VideoWidth:1280,mp4VideoHeight:720,mp4VideoSamples:30,mp4TailNearEnd:true,mp4VideoTimestampRollbacks:0,mp4VideoTimestampDuplicates:0,mp4SampledFps:30,mp4TailSampledFps:30};
 const history=(row:Record<string,unknown>)=>({entries:[row],maxEntries:24,omittedEarlier:0});
 expect(durableDiagnosticClip(history(saved),11,mode)).toBe(true);
 expect(durableDiagnosticClip({...history(saved),modeEntries:[{...saved,savedBytes:8192}]},11,mode)).toBe(false);
 expect(durableDiagnosticClip({...history(saved),modeEntries:[{...saved,cameraId:"front"}]},11,mode)).toBe(false);
 expect(durableDiagnosticClip({...history(saved),entries:[],modeEntries:[saved]},11,mode)).toBe(true);
 expect(durableDiagnosticClip(history({...saved,mp4TailSampledFps:undefined}),11,mode)).toBe(false);
});
it("does not certify a journal reply received beyond the diagnostic deadline",async()=>{
 let clock=0;const outcome=await waitForDiagnosticClip({previousId:10,mode,initial:make(),status:async()=>make(),history:async()=>{clock=46000;return {entries:[],maxEntries:24,omittedEarlier:0};},sleep:async()=>{},now:()=>clock,continue:()=>true,onStatus:()=>{}});
 expect(outcome).toBe("unknown");
});

it("resumes complete durable evidence behind a partial archive row and binds final status bytes",async()=>{
 const saved={evidenceVersion:2,captureId:11,diagnosticClip:true,savedAt:100,state:"saved",cameraId:"rear",width:1280,height:720,fps:30,savedBytes:4096,audioRequested:false,mp4TracksInspected:true,mp4HasVideoTrack:true,mp4FirstFrameDecodable:true,mp4VideoWidth:1280,mp4VideoHeight:720,mp4VideoSamples:30,mp4TailNearEnd:true,mp4VideoTimestampRollbacks:0,mp4VideoTimestampDuplicates:0,mp4SampledFps:30,mp4TailSampledFps:30};
 const history={entries:[saved],modeEntries:[{...saved,mp4TailSampledFps:undefined}],maxEntries:24,omittedEarlier:0};
 expect(durableDiagnosticClip(history,11,mode,4096)).toBe(true);
 expect(durableDiagnosticClip(history,11,mode,8192)).toBe(false);
 const final=make({savedBytes:4096});
 const base={previousId:10,mode,initial:final,status:async()=>final,history:async()=>history,sleep:async()=>{},now:()=>0,continue:()=>true,onStatus:()=>{}};
 expect(await waitForDiagnosticClip(base)).toBe("recorded");
 expect(await waitForDiagnosticClip({...base,initial:make({savedBytes:8192})})).toBe("failed");
});


it("cancels an unanswered Android status without publishing a late result or starting another probe",async()=>{
 const controller=new AbortController();
 const onStatus=vi.fn();
 let finish!:(value:NativeCaptureStatus)=>void;
 const status=vi.fn(()=>new Promise<NativeCaptureStatus>(resolve=>{finish=resolve;}));
 const history=vi.fn(async()=>({entries:[],maxEntries:24,omittedEarlier:0}));
 const result=waitForDiagnosticClip({previousId:10,mode,initial:make({captureId:10}),status,history,sleep:async()=>{},now:()=>0,continue:()=>true,onStatus,signal:controller.signal});
 await vi.waitFor(()=>expect(status).toHaveBeenCalledTimes(1));
 controller.abort();
 expect(await result).toBe("cancelled");
 finish(make());
 await Promise.resolve();
 expect(onStatus).toHaveBeenCalledTimes(1);
 expect(history).not.toHaveBeenCalled();
});

it("bounds an unanswered final journal by the original 45 second deadline",async()=>{
 vi.useFakeTimers();
 try{
  const history=vi.fn(()=>new Promise<{entries:Record<string,unknown>[];maxEntries:number;omittedEarlier:number}>(()=>{}));
  const result=waitForDiagnosticClip({previousId:10,mode,initial:make(),status:async()=>make(),history,sleep:async()=>{},now:()=>0,continue:()=>true,onStatus:()=>{}});
  await vi.advanceTimersByTimeAsync(45000);
  expect(await result).toBe("unknown");
  expect(history).toHaveBeenCalledTimes(1);
 }finally{vi.useRealTimers();}
});
