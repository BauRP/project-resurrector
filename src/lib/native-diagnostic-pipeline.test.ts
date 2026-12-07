import {describe,it,expect,vi} from "vitest";
import {runDiagnosticPipeline,completedDiagnosticPipeline} from "./native-diagnostic-pipeline";
import type {NativeCaptureStatus} from "./native-capture";
import type {DiagnosticEditorObservation} from "./diagnostic-media-observations";
const status:NativeCaptureStatus={state:"saved",message:"",startedAt:1,captureId:7,diagnosticClip:true,captureServiceActive:false,stabilization:"unknown",stabilizationCaptureResultObserved:false,savedBytes:2048,savedUri:"",videoOnly:true,cameraId:"rear",width:1280,height:720,fps:30};
const row={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1};
const result={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:2};
const deps=()=>({importClip:vi.fn(async()=>row),render:vi.fn(async()=>result),canContinue:vi.fn(async()=>true)});
describe("one authorized diagnostic media chain",()=>{
 it("imports and renders the same finalized capture in order",async()=>{
  const d=deps(),stage=vi.fn();
  expect(await runDiagnosticPipeline(status,new AbortController().signal,stage,d)).toEqual(result);
  expect(d.importClip).toHaveBeenCalledTimes(1);expect(d.render).toHaveBeenCalledWith(row,expect.anything(),expect.anything());
  expect(d.canContinue).toHaveBeenCalledTimes(2);
  expect(stage.mock.calls).toEqual([["editor",0],["editor",100],["export",0],["export",100]]);
 });
 it("does not render after a changed capture, resource loss or cancellation",async()=>{
  const d=deps(),signal=new AbortController();
  d.importClip.mockResolvedValueOnce({...row,captureId:8});
  await expect(runDiagnosticPipeline(status,signal.signal,()=>{},d)).rejects.toThrow("другой");
  d.canContinue.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(runDiagnosticPipeline(status,signal.signal,()=>{},d)).rejects.toThrow("отложена");
  signal.abort();
  await expect(runDiagnosticPipeline(status,signal.signal,()=>{},d)).rejects.toThrow("остановлена");
  expect(d.render).not.toHaveBeenCalled();
 });
});


describe("resume a saved diagnostic chain without recording again",()=>{
 it("requires matching editor and export observations for the same saved bytes",()=>{
  expect(completedDiagnosticPipeline(status,[row],[result])).toBe(true);
  expect(completedDiagnosticPipeline(status,[row],[result],true)).toBe(false);
  expect(completedDiagnosticPipeline(status,[{...row,verifiedSeekFrames:2}],[{...result,verifiedSeekFrames:1}],true)).toBe(false);
  expect(completedDiagnosticPipeline(status,[{...row,verifiedSeekFrames:2}],[{...result,verifiedSeekFrames:2}],true)).toBe(true);
  expect(completedDiagnosticPipeline(status,[row],[])).toBe(false);
  expect(completedDiagnosticPipeline(status,[{...row,bytes:4096}],[result])).toBe(false);
  expect(completedDiagnosticPipeline(status,[row],[{...result,checkedAt:0}])).toBe(false);
  expect(completedDiagnosticPipeline(status,[row],[{...result,outputWidth:640}])).toBe(false);
  expect(completedDiagnosticPipeline({...status,captureServiceActive:true},[row],[result])).toBe(false);
 });
 it("does not report completion from malformed output or progress after renderer completion",async()=>{
  const stage=vi.fn();let late:((n:number)=>void)|undefined;
  const d={...deps(),render:vi.fn(async(_row:DiagnosticEditorObservation,_signal:AbortSignal,progress:(n:number)=>void)=>{late=progress;progress(NaN);progress(80);return result;})};
  await runDiagnosticPipeline(status,new AbortController().signal,stage,d);
  late?.(20);expect(stage.mock.calls).toEqual([["editor",0],["editor",100],["export",0],["export",80],["export",100]]);
  const bad=deps();bad.render.mockResolvedValueOnce({...result,outputBytes:0});
  await expect(runDiagnosticPipeline(status,new AbortController().signal,()=>{},bad)).rejects.toThrow("недостоверен");
 });
});

it("does not complete an archived chain with a truncated export or contradictory capture identity",async()=>{
 for(const durationSeconds of [null,.25,1,3]){
  expect(completedDiagnosticPipeline(status,[row],[{...result,durationSeconds}])).toBe(false);
 }
 expect(completedDiagnosticPipeline(status,[row,{...row,bytes:4096}],[result])).toBe(false);
 expect(completedDiagnosticPipeline(status,[row],[result,{...result,cameraId:"front"}])).toBe(false);
 const d=deps(),stage=vi.fn();d.render.mockResolvedValueOnce({...result,durationSeconds:1});
 await expect(runDiagnosticPipeline(status,new AbortController().signal,stage,d)).rejects.toThrow("недостоверен");
 expect(stage).not.toHaveBeenCalledWith("export",100);
});

it("never advances a saved capture on contradictory copies of the same output",()=>{
 const output={...result,outputClipId:"native-diagnostic-export-7-2"};
 expect(completedDiagnosticPipeline(status,[row],[output])).toBe(true);
 expect(completedDiagnosticPipeline(status,[row],[output,{...output,durationSeconds:1.9}])).toBe(false);
 expect(completedDiagnosticPipeline(status,[row],[output,{...output,durationSeconds:1}])).toBe(false);
 expect(completedDiagnosticPipeline(status,[row],[output,{...output,verifiedSeekFrames:2}])).toBe(true);
});

it("refuses contradictory decoded dimensions even if the source byte count matches",()=>{
 const rotated={...row,width:720,height:1280,decodedWidth:720,decodedHeight:1280};
 const s={...status,width:720,height:1280};
 const output={...result,width:720,height:1280};
 expect(completedDiagnosticPipeline(s,[rotated],[output])).toBe(true);
 expect(completedDiagnosticPipeline(s,[rotated,{...rotated,decodedWidth:1280,decodedHeight:720}],[output])).toBe(false);
});


it("interrupts an unresolved resource check without importing, rendering or accepting its late reply",async()=>{
 const controller=new AbortController(),stage=vi.fn(),d=deps();
 let reply!:(allowed:boolean)=>void;
 d.canContinue.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{reply=resolve;}));
 const pending=runDiagnosticPipeline(status,controller.signal,stage,d);
 controller.abort();
 await expect(pending).rejects.toThrow("остановлена");
 reply(true);
 expect(d.importClip).not.toHaveBeenCalled();
 expect(d.render).not.toHaveBeenCalled();
 expect(stage).not.toHaveBeenCalled();
});
