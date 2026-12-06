// @vitest-environment jsdom
import {beforeEach,it,expect,vi} from "vitest";
import {decodeArchivedDiagnosticMp4} from "./native-diagnostic-archived-decode";
import {EDITOR_OBSERVATION_KEY} from "./diagnostic-media-observations";
import {readDiagnosticFrameDecodeProofs} from "./native-diagnostic-frame-decode";
import type {RecordedClip} from "./clip-persistence";
const row={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:4096,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:110};
const clip:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(4096)],{type:"video/mp4"})};
beforeEach(()=>{localStorage.clear();localStorage.setItem(EDITOR_OBSERVATION_KEY,JSON.stringify([row]));});
function deps(){
 const send=vi.fn(async(command:Parameters<NonNullable<Parameters<typeof decodeArchivedDiagnosticMp4>[2]>["send"]>[0])=>{
  if(command.action==="begin")return {accepted:true};
  if(command.action==="append")return {written:4096};
  if(command.action==="finish")return {captureId:7,bytes:4096,width:1280,height:720,submitted:120,decoded:120,complete:true,inputEnded:true,outputEnded:true,reason:"completed"};
  return {};
 });
 return {read:vi.fn(async()=>clip),send,cancel:vi.fn(async()=>{}),token:()=>"a".repeat(32)};
}
it("streams the existing exact archived MP4 and persists only completed native output",async()=>{
 const d=deps();
 const result=await decodeArchivedDiagnosticMp4(row,new AbortController().signal,d);
 expect(result.decoded).toBe(120);
 expect(d.send).toHaveBeenCalledWith({action:"finish",token:"a".repeat(32),captureId:7,format:"mp4"});
 expect(readDiagnosticFrameDecodeProofs()).toEqual([result]);
});
it("rejects a changed archive or incomplete transfer without saving evidence",async()=>{
 const d=deps();d.read.mockResolvedValueOnce({...clip,cameraDeviceId:"front"});
 await expect(decodeArchivedDiagnosticMp4(row,new AbortController().signal,d)).rejects.toThrow("изменена");
 expect(d.send).not.toHaveBeenCalled();
 d.send.mockResolvedValueOnce({accepted:true}).mockResolvedValueOnce({written:1});
 await expect(decodeArchivedDiagnosticMp4(row,new AbortController().signal,d)).rejects.toThrow("Неполная");
 expect(readDiagnosticFrameDecodeProofs()).toEqual([]);
});

it("cancels an outstanding native command immediately and never persists late proof",async()=>{
 const d=deps(),controller=new AbortController();
 let started!:()=>void;
 const beginning=new Promise<void>(resolve=>{started=resolve;});
 d.send.mockImplementationOnce(async()=>{started();return new Promise<{accepted:boolean}>(()=>{});});
 const pending=decodeArchivedDiagnosticMp4(row,controller.signal,d);
 await beginning;controller.abort();
 await expect(pending).rejects.toThrow("отменён");
 expect(d.cancel).toHaveBeenCalledWith({token:"a".repeat(32)});
 expect(d.send.mock.calls.some(([command])=>command.action==="append")).toBe(false);
 expect(readDiagnosticFrameDecodeProofs()).toEqual([]);
});
it("rejects a changed source duration before publishing an archived full-decode result",async()=>{
 const d=deps();
 d.send.mockResolvedValueOnce({accepted:true}).mockResolvedValueOnce({written:4096}).mockImplementationOnce(async()=>{
  localStorage.setItem(EDITOR_OBSERVATION_KEY,JSON.stringify([{...row,durationSeconds:5}]));
  return {captureId:7,bytes:4096,width:1280,height:720,submitted:120,decoded:120,complete:true,inputEnded:true,outputEnded:true,reason:"completed"};
 });
 await expect(decodeArchivedDiagnosticMp4(row,new AbortController().signal,d)).rejects.toThrow("не подтверждено");
 expect(readDiagnosticFrameDecodeProofs()).toEqual([]);
});

it("does not replace a retained proof when the independent journal rejects the full sample count",async()=>{
 const d=deps();
 const prior=await decodeArchivedDiagnosticMp4(row,new AbortController().signal,d);
 const second=deps();
 second.send.mockResolvedValueOnce({accepted:true}).mockResolvedValueOnce({written:4096}).mockResolvedValueOnce({captureId:7,bytes:4096,width:1280,height:720,submitted:119,decoded:119,complete:true,inputEnded:true,outputEnded:true,reason:"completed"});
 await expect(decodeArchivedDiagnosticMp4(row,new AbortController().signal,second,p=>p.submitted===120)).rejects.toThrow("не подтверждено");
 expect(readDiagnosticFrameDecodeProofs()).toEqual([prior]);
});
