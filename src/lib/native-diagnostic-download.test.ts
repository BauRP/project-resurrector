// @vitest-environment jsdom
import {it,expect,vi,beforeEach,afterEach} from "vitest";
import {publishDiagnosticDownload,latestDownloadableDiagnosticExport,downloadableDiagnosticExports,selectedDiagnosticDownload,pendingDiagnosticDownloadBatch,availableDiagnosticDownloadBatch,matchesDiagnosticDownloadClip} from "./native-diagnostic-download";
import {EXPORT_OBSERVATION_KEY,readDiagnosticExportObservations,recordDiagnosticDownloadVerification,type DiagnosticExportObservation} from "./diagnostic-media-observations";
import type {RecordedClip} from "./clip-persistence";
const token="a".repeat(32),id="native-diagnostic-export-7-100";
const row:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:2048,durationSeconds:2,checkedAt:101,outputClipId:id};
const blob=new Blob([new Uint8Array(2048)],{type:"video/webm"});
Object.defineProperty(blob,"slice",{value:()=>({arrayBuffer:async()=>new Uint8Array(2048).buffer})});
const clip:RecordedClip={id,createdAt:100,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob};
beforeEach(()=>{localStorage.clear();localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([row]));});
afterEach(()=>localStorage.clear());
it("requires native byte readback and transfers only the linked diagnostic export",async()=>{
 const send=vi.fn(async(c:{action:string})=>c.action==="begin"?{accepted:true}:c.action==="append"?{written:2048}:{verified:true,bytes:2048,filename:"MULTICAM-diagnostic-"+token+".webm"});
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([row]));
 expect(await publishDiagnosticDownload(row,new AbortController().signal,{read:async()=>clip,send,token:()=>token})).toMatchObject({bytes:2048,journalSaved:true});
 expect(readDiagnosticExportObservations()[0]?.downloadsVerifiedAt).toBeGreaterThanOrEqual(row.checkedAt);
 localStorage.clear();
 expect(send.mock.calls.map(c=>c[0].action)).toEqual(["begin","append","finish"]);
 const {outputClipId: _oldId,...legacy}=row;
 expect(latestDownloadableDiagnosticExport([legacy,row])).toEqual(row);
});
it("rejects wrong files and incomplete native confirmation",async()=>{
 const send=vi.fn(async(c:{action:string})=>c.action==="begin"?{accepted:true}:{written:1});
 await expect(publishDiagnosticDownload(row,new AbortController().signal,{read:async()=>({...clip,mode:"normal"}),send,token:()=>token})).rejects.toThrow("изменён");
 expect(send).not.toHaveBeenCalled();
 await expect(publishDiagnosticDownload(row,new AbortController().signal,{read:async()=>clip,send,token:()=>token})).rejects.toThrow("блок");
 expect(send.mock.calls.map(c=>c[0].action)).toEqual(["begin","append","abort"]);
});

it("does not attach a late Downloads acknowledgement to a different saved export",()=>{
 const replacement={...row,checkedAt:102,outputClipId:"native-diagnostic-export-7-102"};
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([replacement]));
 try{
  expect(recordDiagnosticDownloadVerification(row,103)).toBe(false);
  expect(readDiagnosticExportObservations()).toEqual([replacement]);
  expect(recordDiagnosticDownloadVerification(replacement,101)).toBe(false);
 }finally{localStorage.clear();}
});

it("offers every linked export and prioritizes unpublished clips without substituting an explicitly selected ID",()=>{
 const older={...row,captureId:6,outputClipId:"native-diagnostic-export-6-99",checkedAt:99};
 const published={...row,downloadsVerifiedAt:102};
 const {outputClipId: _oldId,...legacy}=older;
 expect(downloadableDiagnosticExports([published,legacy,older])).toEqual([older,published]);
 expect(latestDownloadableDiagnosticExport([published,older])).toEqual(older);
 expect(selectedDiagnosticDownload([published,older],id)).toEqual(published);
 expect(selectedDiagnosticDownload([older],id)).toBeNull();
 expect(selectedDiagnosticDownload([row,row],id)).toBeNull();
});

it("does not publish a superseded diagnostic export or a conflicting selection",async()=>{
 const replacement={...row,checkedAt:102,outputClipId:"native-diagnostic-export-7-102"};
 expect(downloadableDiagnosticExports([row,{...row,outputBytes:3000}])).toEqual([]);
 const send=vi.fn(async(c:{action:string})=>{
  if(c.action==="begin")return {accepted:true};
  if(c.action==="append"){localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([replacement]));return {written:2048};}
  return {};
 });
 await expect(publishDiagnosticDownload(row,new AbortController().signal,{read:async()=>clip,send,token:()=>token})).rejects.toThrow("изменён");
 expect(send.mock.calls.map(([c])=>c.action)).toEqual(["begin","append","abort"]);
 expect(readDiagnosticExportObservations()).toEqual([replacement]);
});
it("cancels a pending staging command without starting public publication",async()=>{
 const controller=new AbortController();let started!:()=>void;
 const beginning=new Promise<void>(resolve=>{started=resolve;});
 const send=vi.fn(async(c:{action:string})=>{
  if(c.action==="begin"){started();return new Promise<{accepted:boolean}>(()=>{});}
  return {};
 });
 const pending=publishDiagnosticDownload(row,controller.signal,{read:async()=>clip,send,token:()=>token});
 await beginning;controller.abort();
 await expect(pending).rejects.toThrow("отменён");
 expect(send.mock.calls.map(([c])=>c.action)).toEqual(["begin","abort"]);
 expect(readDiagnosticExportObservations()).toEqual([row]);
});

it("selects at most three unpublished distinct modes, without duplicating already published modes or ambiguous IDs",()=>{
 const make=(captureId:number,cameraId:string,fps:number)=>({...row,captureId,cameraId,fps,checkedAt:100+captureId,outputClipId:"native-diagnostic-export-"+captureId+"-"+(100+captureId)});
 const a=make(10,"rear",30),old=make(9,"rear",30),done={...make(8,"front",30),downloadsVerifiedAt:200},other=make(11,"front",30),b=make(7,"rear",60),c=make(6,"front",60),d=make(5,"other",30);
 expect(pendingDiagnosticDownloadBatch([a,old,done,other,b,c,d],99)).toEqual([a,b,c]);
 expect(pendingDiagnosticDownloadBatch([a,old,done,other,b,c,d],1)).toEqual([a]);
 expect(pendingDiagnosticDownloadBatch([a,a])).toEqual([]);
 expect(pendingDiagnosticDownloadBatch([done,other])).toEqual([]);
});

it("chooses accessible unpublished captures before consent, including an older file of the same mode",async()=>{
 const newer={...row,captureId:8,checkedAt:108,outputClipId:"native-diagnostic-export-8-108"};
 const other={...row,captureId:9,checkedAt:109,fps:60,outputClipId:"native-diagnostic-export-9-109"};
 const published={...row,captureId:10,checkedAt:110,cameraId:"front",outputClipId:"native-diagnostic-export-10-110",downloadsVerifiedAt:120};
 const duplicate={...published,captureId:11,checkedAt:111,outputClipId:"native-diagnostic-export-11-111"};
 delete (duplicate as Partial<DiagnosticExportObservation>).downloadsVerifiedAt;
 const available=vi.fn(async(x:DiagnosticExportObservation)=>x.captureId!==8);
 expect(await availableDiagnosticDownloadBatch([newer,row,other,published,duplicate],available,()=>true)).toEqual([other,row]);
 expect(available.mock.calls.map(([x])=>x.captureId)).toEqual([9,8,7]);
 expect(matchesDiagnosticDownloadClip(clip,row)).toBe(true);
 expect(matchesDiagnosticDownloadClip({...clip,profile:"other"},row)).toBe(false);
 expect(matchesDiagnosticDownloadClip(clip,newer)).toBe(false);
 let alive=true;
 await expect(availableDiagnosticDownloadBatch([newer,row],async()=>{alive=false;return true;},()=>alive)).rejects.toThrow("отменена");
});


it("keeps provisional exports available for private recovery but out of public download batches",async()=>{
 const provisional={...row,durationSeconds:null};
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([provisional]));
 expect(downloadableDiagnosticExports([provisional])).toEqual([]);
 expect(selectedDiagnosticDownload([provisional],id)).toBeNull();
 expect(pendingDiagnosticDownloadBatch([provisional])).toEqual([]);
 expect(matchesDiagnosticDownloadClip(clip,provisional)).toBe(false);
 const available=vi.fn(async()=>true);
 expect(await availableDiagnosticDownloadBatch([provisional],available,()=>true)).toEqual([]);
 expect(available).not.toHaveBeenCalled();
 const send=vi.fn(async()=>({accepted:true}));
 await expect(publishDiagnosticDownload(provisional,new AbortController().signal,{read:async()=>clip,send,token:()=>token})).rejects.toThrow("длительности");
 expect(send).not.toHaveBeenCalled();
});

it("records the exact committed public file if cancellation happens during native finish",async()=>{
 const controller=new AbortController();let enter!:()=>void,finish!:(value:{verified:boolean;bytes:number;filename:string})=>void;
 const entered=new Promise<void>(resolve=>{enter=resolve;});
 const ack=new Promise<{verified:boolean;bytes:number;filename:string}>(resolve=>{finish=resolve;});
 const send=vi.fn(async(c:{action:string})=>{
  if(c.action==="begin")return {accepted:true};
  if(c.action==="append")return {written:2048};
  if(c.action==="finish"){enter();return ack;}
  return {};
 });
 const pending=publishDiagnosticDownload(row,controller.signal,{read:async()=>clip,send,token:()=>token});
 await entered;controller.abort();finish({verified:true,bytes:2048,filename:"MULTICAM-diagnostic-"+token+".webm"});
 expect(await pending).toMatchObject({journalSaved:true,bytes:2048});
 expect(readDiagnosticExportObservations()[0]?.downloadsVerifiedAt).toBeGreaterThanOrEqual(row.checkedAt);
 expect(send.mock.calls.map(([c])=>c.action)).toEqual(["begin","append","finish"]);
});
