import {describe,it,expect,vi,afterEach} from "vitest";
import {readFileSync} from "node:fs";
import {encoderProbePlan,encoderProbeConfirmed,runEncoderProbe,readEncoderProbeProofs} from "./diagnostic-encoder-probe";
import type {CameraAuditCheckpoint} from "./first-run-camera-audit";
const mode={name:"codec.test",mime:"video/hevc",width:1280,height:720,fps:30};
const result={...mode,submitted:4,encoded:4,bytes:2048,complete:true,inputEnded:true,outputEnded:true,formatMatches:true};
const camera={cameraId:"rear",state:"metadata-collected",codecState:"complete",codecCheckedAt:1,codecChecks:[{width:1280,height:720,fpsRequested:30,status:"declared-compatible",encoders:[{name:mode.name,mime:mode.mime,declaredOnly:true}]}]};
const audit={schema:2,activeCameraIds:["rear"],cameras:{rear:camera}} as unknown as CameraAuditCheckpoint;
afterEach(()=>vi.unstubAllGlobals());
describe("real bounded encoder probe",()=>{
 it("plans only exact declared candidates and deduplicates repeated checks",()=>{
  expect(encoderProbePlan(audit)).toEqual([mode]);
  expect(encoderProbePlan({...audit,activeCameraIds:[]})).toEqual([]);
  const invalid={...camera,codecChecks:camera.codecChecks.map(x=>({...x,width:3840,height:2160}))};
  expect(encoderProbePlan({...audit,cameras:{rear:invalid}} as unknown as CameraAuditCheckpoint)).toEqual([]);
 });
 it("stores only complete exact four-frame evidence and preserves it on failure",async()=>{
  const store=new Map<string,string>();vi.stubGlobal("localStorage",{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v)});
  const deps={run:vi.fn(async()=>result),cancel:vi.fn(async()=>{}),token:()=>"a".repeat(32)};
  const proof=await runEncoderProbe(mode,new AbortController().signal,deps);
  expect(encoderProbeConfirmed(mode,[proof])).toBe(true);
  expect(encoderProbeConfirmed({...mode,fps:60},[proof])).toBe(false);
  deps.run.mockResolvedValueOnce({...result,encoded:3});
  await expect(runEncoderProbe(mode,new AbortController().signal,deps)).rejects.toThrow("не подтверждена");
  deps.run.mockResolvedValueOnce({...result,name:"other"});
  await expect(runEncoderProbe(mode,new AbortController().signal,deps)).rejects.toThrow("не подтверждена");
  expect(readEncoderProbeProofs()).toEqual([proof]);
 });
 it("uses a named native encoder and verifies EOS, format and frame timestamps, not a camera",()=>{
  const source=readFileSync("android/app/src/main/java/app/lovable/multicampov/DiagnosticEncoderProbe.java","utf8");
  expect(source).toContain("MediaCodec.createByCodecName(name)");
  expect(source).toContain("pending.remove(output.presentationTimeUs)");
  expect(source).toContain("inEnd&&outEnd&&submitted==FRAMES");
  expect(source).not.toContain("MediaRecorder");
  expect(source).not.toContain("CameraManager");
 });
});
