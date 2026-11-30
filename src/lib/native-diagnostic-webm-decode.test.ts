import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {confirmedWebmDecode} from "./native-diagnostic-webm-decode";
const row={captureId:7,cameraId:"rear",width:1920,height:1080,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:100,outputClipId:"native-diagnostic-export-7-100"};
const result={captureId:7,bytes:4096,width:1280,height:720,submitted:60,decoded:60,complete:true,inputEnded:true,outputEnded:true,reason:"completed"};
describe("private WebM full decode",()=>{
 it("only accepts complete exact output evidence, not source MP4 dimensions",()=>{
  expect(confirmedWebmDecode(row,result)).toBe(true);
  for(const patch of [{width:1920},{bytes:4097},{captureId:8},{decoded:59},{outputEnded:false},{complete:false}])expect(confirmedWebmDecode(row,{...result,...patch})).toBe(false);
 });
 it("uses a separate private staging instance, not public Downloads or a supplied path",()=>{
  const plugin=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCapturePlugin.java","utf8");
  const writer=readFileSync("android/app/src/main/java/app/lovable/multicampov/DiagnosticDownloadWriter.java","utf8");
  expect(plugin).toContain("diagnosticDecodeInput.dispatch(context,call,allowed");
  expect(plugin).toContain("diagnosticDecodeInput.cancelPrivate()");
  expect(writer).toContain("finish==null?publish(context):finish.finish(stage,expected)");
  expect(writer).toContain("stage.delete()");
  expect(writer).toContain("stageGeneration!=generation.get()");
 });
});
