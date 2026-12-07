import {afterEach,describe,expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {confirmedFrameDecode,currentDiagnosticFrameDecodeProof,runDiagnosticFrameDecode,readDiagnosticFrameDecodeProofs} from "./native-diagnostic-frame-decode";
import type {NativeCaptureStatus} from "./native-capture";
const status:NativeCaptureStatus={state:"saved",message:"",startedAt:1,captureId:7,diagnosticClip:true,captureServiceActive:false,stabilization:"unknown",stabilizationCaptureResultObserved:false,savedBytes:2048,savedUri:"",videoOnly:true,cameraId:"rear",width:1280,height:720,fps:30};
const result={captureId:7,bytes:2048,width:1280,height:720,submitted:120,decoded:120,inputEnded:true,outputEnded:true,complete:true,reason:"completed"};
function storage(){const data=new Map<string,string>();vi.stubGlobal("localStorage",{getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v)});}
afterEach(()=>vi.unstubAllGlobals());
describe("explicit native full-frame diagnostic MP4",()=>{
 it("requires the exact capture, dimensions, EOF and one output per input",()=>{
  expect(confirmedFrameDecode(result,status)).toBe(true);
  for(const patch of [{decoded:119},{submitted:601,decoded:601},{outputEnded:false},{inputEnded:false},{complete:false},{captureId:8},{bytes:2049},{width:640},{reason:"time_limit"}])
   expect(confirmedFrameDecode({...result,...patch},status)).toBe(false);
  expect(confirmedFrameDecode(result,{...status,captureServiceActive:true})).toBe(false);
 });
 it("persists only complete exact evidence; cancelled or incomplete results never replace it",async()=>{
  storage();
  const deps={decode:vi.fn(async()=>result),cancel:vi.fn(async()=>{}),token:()=>"a".repeat(32)};
  const proof=await runDiagnosticFrameDecode(status,new AbortController().signal,deps);
  expect(currentDiagnosticFrameDecodeProof(status)).toEqual(proof);
  expect(currentDiagnosticFrameDecodeProof({...status,captureId:8})).toBeNull();
  deps.decode.mockResolvedValueOnce({...result,decoded:1});
  await expect(runDiagnosticFrameDecode(status,new AbortController().signal,deps)).rejects.toThrow("не подтверждено");
  const controller=new AbortController();
  deps.decode.mockImplementationOnce(async()=>{controller.abort();return result;});
  await expect(runDiagnosticFrameDecode(status,controller.signal,deps)).rejects.toThrow("не подтверждено");
  expect(readDiagnosticFrameDecodeProofs()).toEqual([proof]);
  expect(deps.cancel).toHaveBeenCalled();
 });
 it("isolates MediaCodec work from the status worker and never opens a camera or writes a video",()=>{
  const decoder=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeDiagnosticFrameDecoder.java","utf8");
  const plugin=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCapturePlugin.java","utf8");
  expect(decoder).toContain("MediaCodec.createDecoderByType");
  expect(decoder).toContain("pending.remove(info.presentationTimeUs)");
  expect(decoder).toContain("decoded==submitted&&pending.isEmpty()");
  expect(decoder).toContain("codec.release()");
  expect(plugin).toContain("frameDecodeWorker.execute");
  expect(plugin).toContain("NativeCaptureService.diagnosticEditorSource(context,id)");
  expect(plugin).toContain("frameDecodeToken.set(null);frameDecodeWorker.shutdownNow()");
 });
});

it("matches the independently measured complete MP4 timeline, not the short sampled prefix",()=>{
 expect(confirmedFrameDecode(result,{...status,mp4VideoSamples:30,mp4TimelineCompleted:true,mp4TimelineSamples:120})).toBe(true);
 expect(confirmedFrameDecode(result,{...status,mp4TimelineCompleted:true,mp4TimelineSamples:119})).toBe(false);
 expect(confirmedFrameDecode(result,{...status,mp4TimelineCompleted:true})).toBe(false);
 const proof={...result,cameraId:"rear",fps:30,checkedAt:100};
 expect(currentDiagnosticFrameDecodeProof(status,[proof,{...proof,submitted:119,decoded:119}])).toBeNull();
});

it("interrupts an unresolved native decoder immediately and preserves previously confirmed evidence",async()=>{
 storage();
 const deps={decode:vi.fn(async()=>result),cancel:vi.fn(async()=>{}),token:()=>"a".repeat(32)};
 const proof=await runDiagnosticFrameDecode(status,new AbortController().signal,deps);
 const controller=new AbortController();
 deps.decode.mockImplementationOnce(()=>new Promise<typeof result>(()=>{}));
 const pending=runDiagnosticFrameDecode(status,controller.signal,deps);
 controller.abort();
 await expect(pending).rejects.toThrow("не подтверждено");
 expect(readDiagnosticFrameDecodeProofs()).toEqual([proof]);
 expect(deps.cancel).toHaveBeenCalled();
});


it("keeps the prior native proof when the durable journal rejects a newer decoder result",async()=>{
 storage();
 const deps={decode:vi.fn(async()=>result),cancel:vi.fn(async()=>{}),token:()=>"a".repeat(32)};
 const first=await runDiagnosticFrameDecode(status,new AbortController().signal,deps);
 const accept=vi.fn(()=>false);
 await expect(runDiagnosticFrameDecode(status,new AbortController().signal,deps,accept)).rejects.toThrow("журналом");
 expect(accept).toHaveBeenCalledTimes(1);
 expect(readDiagnosticFrameDecodeProofs()).toEqual([first]);
});
