// @vitest-environment jsdom
import {beforeEach,describe,it,expect,vi} from "vitest";
import {runDiagnosticExport,diagnosticExportPlan,readDiagnosticExportObservations,matchesImportedDiagnosticClip,refreshDiagnosticExportSampling,resumeDiagnosticExport,recoverDiagnosticExportDuration} from "./native-diagnostic-export";
import type {DiagnosticEditorObservation} from "./native-diagnostic-editor";
import {EXPORT_OBSERVATION_KEY,type DiagnosticExportObservation} from "./diagnostic-media-observations";
import type {RecordedClip} from "./clip-persistence";
const row:DiagnosticEditorObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,bytes:2048,decodedWidth:1280,decodedHeight:720,durationSeconds:4,checkedAt:1};
const source:RecordedClip={id:"native-diagnostic-7",createdAt:1,camera:1,cameraDeviceId:"rear",mode:"diagnostic",profile:"Camera2",playbackRate:1,blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"})};
const webm=new Blob([new Uint8Array(4096)],{type:"video/webm"});
beforeEach(()=>localStorage.clear());
function deps(){
 let output:RecordedClip|undefined;
 return {read:vi.fn(async(id:string)=>id===source.id?source:output!),save:vi.fn(async(clip:RecordedClip)=>{output=clip;}),render:vi.fn(async()=>({blob:webm,filename:"actual.webm"})),decode:vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,source:"html-video-loadeddata" as const}))};
}
describe("diagnostic export through the real NLE render contract",()=>{
 it("uses a bounded trim, persists and reopens encoded WebM before reporting success",async()=>{
  const d=deps(),progress=vi.fn();
  const proof=await runDiagnosticExport(row,new AbortController().signal,progress,d);
  expect(diagnosticExportPlan(row).duration).toBe(2);
  expect(d.render).toHaveBeenCalledTimes(1);
  expect(d.render).toHaveBeenCalledWith(expect.anything(),source.blob,expect.anything(),expect.anything(),expect.anything(),4);
  expect(d.save.mock.calls[0]?.[0].id).not.toBe(source.id);
  expect(d.read).toHaveBeenCalledTimes(2);
  expect(d.decode).toHaveBeenCalledWith(webm,expect.anything());
  expect(readDiagnosticExportObservations()).toEqual([proof]);
  expect(progress).toHaveBeenLastCalledWith(100);
 });
 it("rejects missing input, invalid decoded output and cancellation without certifying export",async()=>{
  const d=deps();
  await expect(runDiagnosticExport({...row,bytes:1},new AbortController().signal,()=>{},d)).rejects.toThrow("изменён");
  expect(d.render).not.toHaveBeenCalled();
  d.decode.mockResolvedValueOnce({width:640,height:360,durationSeconds:2,verifiedFirstFrame:true,source:"html-video-loadeddata"});
  await expect(runDiagnosticExport(row,new AbortController().signal,()=>{},d)).rejects.toThrow("Размер");
  const c=new AbortController();c.abort();
  await expect(runDiagnosticExport(row,c.signal,()=>{},d)).rejects.toThrow("отменён");
  expect(readDiagnosticExportObservations()).toEqual([]);
 });
});

it("does not reuse an ordinary or foreign clip with a matching diagnostic file size",()=>{
 expect(matchesImportedDiagnosticClip(source,row)).toBe(true);
 expect(matchesImportedDiagnosticClip({...source,mode:"normal"},row)).toBe(false);
 expect(matchesImportedDiagnosticClip({...source,profile:"other"},row)).toBe(false);
 expect(matchesImportedDiagnosticClip({...source,cameraDeviceId:"front"},row)).toBe(false);
});

it("samples the existing WebM without rendering or saving it again",async()=>{
 const d=deps();
 const original=await runDiagnosticExport(row,new AbortController().signal,()=>{},d);
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const}));
 const checked=await refreshDiagnosticExportSampling(original,new AbortController().signal,{read:d.read,decode});
 expect(checked).toEqual({...original,verifiedSeekFrames:2});
 expect(d.render).toHaveBeenCalledTimes(1);
 expect(d.save).toHaveBeenCalledTimes(1);
 expect(readDiagnosticExportObservations()).toEqual([checked]);
 await expect(refreshDiagnosticExportSampling(original,new AbortController().signal,{read:d.read,decode:async()=>({...await decode(),verifiedSeekFrames:1})})).rejects.toThrow("не подтверждены");
 const controller=new AbortController();controller.abort();
 await expect(refreshDiagnosticExportSampling(original,controller.signal,{read:d.read,decode})).rejects.toThrow("отменён");
});

it("rejects truncated or excessive encoded duration before crediting the diagnostic export",async()=>{
 for(const duration of [.25,1.5,2.5,NaN]){
  const d=deps();
  d.decode.mockResolvedValueOnce({width:1280,height:720,durationSeconds:duration,verifiedFirstFrame:true,source:"html-video-loadeddata"});
  const progress=vi.fn();
  await expect(runDiagnosticExport(row,new AbortController().signal,progress,d)).rejects.toThrow("Длительность");
  expect(readDiagnosticExportObservations()).toEqual([]);
  expect(progress).not.toHaveBeenCalledWith(100);
 }
 const d=deps();
 const original=await runDiagnosticExport(row,new AbortController().signal,()=>{},d);
 await expect(refreshDiagnosticExportSampling(original,new AbortController().signal,{
  read:d.read,decode:async()=>({width:1280,height:720,durationSeconds:1,verifiedFirstFrame:true,verifiedSeekFrames:2,source:"html-video-loadeddata"})
 })).rejects.toThrow("не подтверждены");
 expect(readDiagnosticExportObservations()).toEqual([original]);
});

it("does not certify an ordinary clip substituted for the saved diagnostic output",async()=>{
 const d=deps(),read=d.read;
 let wrong:RecordedClip|undefined;
 const save=async(clip:RecordedClip)=>{await d.save(clip);wrong={...clip,mode:"normal"};};
 const progress=vi.fn();
 await expect(runDiagnosticExport(row,new AbortController().signal,progress,{...d,save,read:async id=>id===source.id?read(id):wrong!})).rejects.toThrow("отличается");
 expect(d.decode).not.toHaveBeenCalled();
 expect(readDiagnosticExportObservations()).toEqual([]);
 expect(progress).not.toHaveBeenCalledWith(100);
});

it("cancels a stalled diagnostic source read without rendering or replacing prior evidence",async()=>{
 const d=deps();
 const previous=await runDiagnosticExport(row,new AbortController().signal,()=>{},d);
 const controller=new AbortController();
 const progress=vi.fn();
 const pending=runDiagnosticExport(row,controller.signal,progress,{...d,read:()=>new Promise<RecordedClip>(()=>{})});
 controller.abort();
 await expect(pending).rejects.toThrow("отменён");
 expect(d.render).toHaveBeenCalledTimes(1);
 expect(d.save).toHaveBeenCalledTimes(1);
 expect(readDiagnosticExportObservations()).toEqual([previous]);
 expect(progress).not.toHaveBeenCalledWith(100);
});

it("does not certify a pending storage write after cancellation",async()=>{
 const d=deps(),controller=new AbortController(),progress=vi.fn();
 let entered!:()=>void;
 const writing=new Promise<void>(resolve=>{entered=resolve;});
 let finish!:()=>void;
 const saved=new Promise<void>(resolve=>{finish=resolve;});
 const pending=runDiagnosticExport(row,controller.signal,progress,{...d,save:()=>{entered();return saved;}});
 await writing;
 controller.abort();
 await expect(pending).rejects.toThrow("отменён");
 finish();
 expect(d.decode).not.toHaveBeenCalled();
 expect(readDiagnosticExportObservations()).toEqual([]);
 expect(progress).not.toHaveBeenCalledWith(100);
});


it("preserves the earlier exact render and its evidence when another render of the same MP4 succeeds",async()=>{
 const now=vi.spyOn(Date,"now").mockReturnValue(1000);
 try{
  const first=await runDiagnosticExport(row,new AbortController().signal,()=>{},deps());
  const checked=await refreshDiagnosticExportSampling(first,new AbortController().signal,{
   read:async()=>({id:first.outputClipId!,createdAt:1000,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:webm}),
   decode:async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const})
  });
  now.mockReturnValue(2000);
  const second=await runDiagnosticExport(row,new AbortController().signal,()=>{},deps());
  expect(first.outputClipId).not.toBe(second.outputClipId);
  expect(readDiagnosticExportObservations()).toEqual([checked,second]);
 }finally{now.mockRestore();}
});


it("resumes an accessible earlier export without rendering again and samples it only when required",async()=>{
 const first={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:10,outputClipId:"native-diagnostic-export-7-10"};
 const second={...first,checkedAt:20,outputClipId:"native-diagnostic-export-7-20"};
 const deps={observations:()=>[first,second],read:vi.fn(async(id:string):Promise<RecordedClip>=>{if(id===second.outputClipId)throw Error("Сохранённый видеоклип не найден");return {id,createdAt:10,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:webm};}),render:vi.fn(async()=>second),refresh:vi.fn(async(x:DiagnosticExportObservation)=>({...x,verifiedSeekFrames:2}))};
 const signal=new AbortController().signal,progress=vi.fn();
 expect(await resumeDiagnosticExport(row,signal,progress,false,deps)).toEqual(first);
 expect(deps.render).not.toHaveBeenCalled();expect(deps.refresh).not.toHaveBeenCalled();
 expect(await resumeDiagnosticExport(row,signal,progress,true,deps)).toEqual({...first,verifiedSeekFrames:2});
 expect(deps.refresh).toHaveBeenCalledTimes(1);
 expect(deps.render).not.toHaveBeenCalled();
 deps.read.mockRejectedValueOnce(Error("Медиатека заблокирована"));
 await expect(resumeDiagnosticExport(row,signal,progress,false,deps)).rejects.toThrow("Медиатека заблокирована");
 expect(deps.render).not.toHaveBeenCalled();
 deps.read.mockRejectedValue(Error("Сохранённый видеоклип не найден"));
 expect(await resumeDiagnosticExport(row,signal,progress,false,deps)).toEqual(second);
 expect(deps.render).toHaveBeenCalledTimes(1);
});


it("recovers an unknown WebM duration in place using the actual saved file and exact source trim",async()=>{
 const prior:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:null,checkedAt:10,outputClipId:"native-diagnostic-export-7-10",downloadsVerifiedAt:11};
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([prior]));
 const clip:RecordedClip={id:prior.outputClipId!,createdAt:10,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:webm};
 const read=vi.fn(async()=>clip);
 const decode=vi.fn(async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:1,source:"html-video-loadeddata" as const}));
 const signal=new AbortController().signal;
 decode.mockResolvedValueOnce({...await decode(),durationSeconds:1});
 await expect(recoverDiagnosticExportDuration(prior,row,signal,false,{read,decode})).rejects.toThrow("не подтверждены");
 expect(readDiagnosticExportObservations()).toEqual([prior]);
 await expect(recoverDiagnosticExportDuration(prior,row,signal,true,{read,decode})).rejects.toThrow("не подтверждены");
 const partial={...prior,durationSeconds:2,verifiedSeekFrames:1};
 expect(readDiagnosticExportObservations()).toEqual([partial]);
 const render=vi.fn(async()=>prior);
 const refresh=vi.fn(async(r:DiagnosticExportObservation,s:AbortSignal)=>refreshDiagnosticExportSampling(r,s,{read,decode:async()=>({...await decode(),durationSeconds:2,verifiedSeekFrames:2})}));
 const recover=vi.fn(async()=>prior),progress=vi.fn();
 const result=await resumeDiagnosticExport(row,signal,progress,true,{observations:readDiagnosticExportObservations,read,render,refresh,recover});
 expect(result).toEqual({...partial,verifiedSeekFrames:2});
 expect(readDiagnosticExportObservations()).toEqual([result]);
 expect(render).not.toHaveBeenCalled();expect(recover).not.toHaveBeenCalled();
 expect(refresh).toHaveBeenCalledWith(partial,signal);
 expect(progress).toHaveBeenLastCalledWith(100);
});


it("retains an unconfirmed saved WebM for duration recovery instead of rendering a duplicate",async()=>{
 const d=deps(),signal=new AbortController().signal,progress=vi.fn();
 // Use an explicit decoder returning unknown duration (the ordinary
 // fixture's inferred return type has a numeric duration).
 await expect(runDiagnosticExport(row,signal,progress,{...d,decode:async()=>({width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const})})).rejects.toThrow("Длительность");
 expect(progress).not.toHaveBeenCalledWith(100);
 const saved=readDiagnosticExportObservations();
 expect(saved).toHaveLength(1);expect(saved[0]).toMatchObject({durationSeconds:null,verifiedSeekFrames:0,captureId:7,outputBytes:4096});
 const render=vi.fn(async()=>saved[0]!),refresh=vi.fn(async()=>saved[0]!);
 const result=await resumeDiagnosticExport(row,signal,progress,true,{observations:readDiagnosticExportObservations,read:d.read,render,refresh,recover:(r,s,signal,three)=>recoverDiagnosticExportDuration(r,s,signal,three,{read:d.read,decode:async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const})})});
 expect(result).toMatchObject({outputClipId:saved[0]!.outputClipId,durationSeconds:2,verifiedSeekFrames:2});
 expect(d.render).toHaveBeenCalledTimes(1);expect(d.save).toHaveBeenCalledTimes(1);expect(render).not.toHaveBeenCalled();
 expect(readDiagnosticExportObservations()).toEqual([result]);expect(progress).toHaveBeenLastCalledWith(100);
});


it("samples an exact measured WebM using known seek targets without inventing new metadata",async()=>{
 const d=deps(),signal=new AbortController().signal;
 const original=await runDiagnosticExport(row,signal,()=>{},d);
 const decoded={width:1280,height:720,durationSeconds:null,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const};
 const decode=vi.fn(async()=>({...decoded,sampledDurationSeconds:2}));
 const checked=await refreshDiagnosticExportSampling(original,signal,{read:d.read,decode});
 expect(decode).toHaveBeenCalledWith(webm,signal,2);
 expect(checked).toEqual({...original,verifiedSeekFrames:2});
 for(const invalid of [decoded,{...decoded,sampledDurationSeconds:1},{...decoded,sampledDurationSeconds:2,durationSeconds:1}]){
  await expect(refreshDiagnosticExportSampling(original,signal,{read:d.read,decode:async()=>invalid})).rejects.toThrow("не подтверждены");
 }
 const unknown={...original,durationSeconds:null};
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([unknown]));
 await expect(refreshDiagnosticExportSampling(unknown,signal,{read:d.read,decode})).rejects.toThrow("длительность");
 expect(readDiagnosticExportObservations()).toEqual([unknown]);
});


it("does not complete a resumed chain with missing seek proof or a changed output identity",async()=>{
 const saved:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:10,outputClipId:"native-diagnostic-export-7-10"};
 const clip:RecordedClip={id:saved.outputClipId!,createdAt:10,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:webm};
 const signal=new AbortController().signal,progress=vi.fn(),render=vi.fn(async()=>saved);
 for(const result of [{...saved,verifiedSeekFrames:1},{...saved,verifiedSeekFrames:2,cameraId:"front"},{...saved,verifiedSeekFrames:2,durationSeconds:1.9}]){
  await expect(resumeDiagnosticExport(row,signal,progress,true,{observations:()=>[saved],read:async()=>clip,render,refresh:async()=>result})).rejects.toThrow("Результат экспорта");
 }
 expect(progress).not.toHaveBeenCalledWith(100);expect(render).not.toHaveBeenCalled();
});


it("completes a fresh sampled-chain export only after actual seek evidence on the same new file",async()=>{
 const fresh:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:10,outputClipId:"native-diagnostic-export-7-10",verifiedSeekFrames:1};
 const signal=new AbortController().signal,progress=vi.fn();
 const render=vi.fn(async(_source:DiagnosticEditorObservation,_signal:AbortSignal,report:(n:number)=>void)=>{report(100);return fresh;});
 const refresh=vi.fn(async(_output:DiagnosticExportObservation)=>{expect(progress).not.toHaveBeenCalledWith(100);return {...fresh,verifiedSeekFrames:2};});
 const dependencies={observations:()=>[],read:async()=>{throw Error("unexpected read");},render,refresh};
 const result=await resumeDiagnosticExport(row,signal,progress,true,dependencies);
 expect(result).toEqual({...fresh,verifiedSeekFrames:2});
 expect(render).toHaveBeenCalledTimes(1);expect(refresh).toHaveBeenCalledWith(fresh,signal);
 expect(progress.mock.calls.map(([n])=>n)).toEqual([99,100]);
 progress.mockClear();
 await expect(resumeDiagnosticExport(row,signal,progress,true,{...dependencies,refresh:async()=>fresh})).rejects.toThrow("не подтверждены три позиции");
 expect(progress).not.toHaveBeenCalledWith(100);
 progress.mockClear();
 await expect(resumeDiagnosticExport(row,signal,progress,true,{...dependencies,refresh:async()=>({...fresh,verifiedSeekFrames:2,outputBytes:8192})})).rejects.toThrow("изменился");
 expect(progress).not.toHaveBeenCalledWith(100);
 progress.mockClear();refresh.mockClear();
 expect(await resumeDiagnosticExport(row,signal,progress,false,dependencies)).toEqual(fresh);
 expect(refresh).not.toHaveBeenCalled();expect(progress).toHaveBeenLastCalledWith(100);
});

it("does not certify a new export belonging to another capture or a cancelled sampling pass",async()=>{
 const fresh:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:10,outputClipId:"native-diagnostic-export-7-10"};
 const progress=vi.fn(),controller=new AbortController();
 const base={observations:()=>[],read:async()=>{throw Error("unexpected read");},render:async()=>fresh,refresh:async()=>{controller.abort();return {...fresh,verifiedSeekFrames:2};}};
 await expect(resumeDiagnosticExport(row,controller.signal,progress,false,{...base,render:async()=>({...fresh,captureId:8,outputClipId:"native-diagnostic-export-8-10"})})).rejects.toThrow("не соответствует");
 await expect(resumeDiagnosticExport(row,controller.signal,progress,true,base)).rejects.toThrow("отменён");
 expect(progress).not.toHaveBeenCalledWith(100);
});


it("recovers an acknowledged-error write only by reopening and verifying the exact committed file",async()=>{
 const d=deps(),signal=new AbortController().signal,progress=vi.fn();
 const result=await runDiagnosticExport(row,signal,progress,{...d,save:async clip=>{await d.save(clip);throw Error("Потеря подтверждения записи");}});
 expect(d.save).toHaveBeenCalledTimes(1);expect(d.render).toHaveBeenCalledTimes(1);
 expect(readDiagnosticExportObservations()).toEqual([result]);
 expect(progress).toHaveBeenLastCalledWith(100);
});

it("never confirms a failed write without a readable exact output",async()=>{
 const d=deps(),progress=vi.fn();
 await expect(runDiagnosticExport(row,new AbortController().signal,progress,{...d,save:async()=>{throw Error("Запись не удалась");},read:async id=>{
  if(id===source.id)return source;
  throw Error("Сохранённый видеоклип не найден");
 }})).rejects.toThrow("Запись не удалась");
 expect(d.decode).not.toHaveBeenCalled();expect(progress).not.toHaveBeenCalledWith(100);
 expect(readDiagnosticExportObservations()).toEqual([]);
});


it("retains measured WebM duration but never certifies seeks sampled against inconsistent targets",async()=>{
 const signal=new AbortController().signal;
 for(const target of [1,NaN,Infinity]){
  localStorage.clear();
  const d=deps();
  const decoded={width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,sampledDurationSeconds:target,source:"html-video-loadeddata" as const};
  const result=await runDiagnosticExport(row,signal,()=>{},{...d,decode:async()=>decoded});
  expect(result.durationSeconds).toBe(2);expect(result.verifiedSeekFrames).toBe(0);
  const unknown={...result,durationSeconds:null,verifiedSeekFrames:0};
  localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([unknown]));
  await expect(recoverDiagnosticExportDuration(unknown,row,signal,true,{read:d.read,decode:async()=>decoded})).rejects.toThrow("не подтверждены");
  expect(readDiagnosticExportObservations()).toEqual([result]);
 }
});


it("tries an independent retained export after incomplete seek evidence but never hides a storage error or renders a duplicate",async()=>{
 const first:DiagnosticExportObservation={captureId:7,cameraId:"rear",width:1280,height:720,fps:30,outputWidth:1280,outputHeight:720,outputBytes:4096,durationSeconds:2,checkedAt:10,outputClipId:"native-diagnostic-export-7-10"};
 const second={...first,checkedAt:20,outputClipId:"native-diagnostic-export-7-20"};
 const signal=new AbortController().signal,progress=vi.fn(),render=vi.fn(async()=>first);
 const read=vi.fn(async(id:string):Promise<RecordedClip>=>({id,createdAt:10,camera:1,mode:"diagnostic-export",profile:"VP8",playbackRate:1,blob:webm}));
 const decode=async()=>({width:1280,height:720,durationSeconds:2,verifiedFirstFrame:true as const,verifiedSeekFrames:2,source:"html-video-loadeddata" as const});
 const refresh=vi.fn(async(r:DiagnosticExportObservation,s:AbortSignal)=>refreshDiagnosticExportSampling(r,s,{read,decode:async()=>({...await decode(),verifiedSeekFrames:r.outputClipId===second.outputClipId?1:2})}));
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([first,second]));
 const deps={observations:readDiagnosticExportObservations,read,render,refresh};
 expect(await resumeDiagnosticExport(row,signal,progress,true,deps)).toEqual({...first,verifiedSeekFrames:2});
 expect(refresh.mock.calls.map(([r])=>r.outputClipId)).toEqual([second.outputClipId,first.outputClipId]);
 expect(render).not.toHaveBeenCalled();
 expect(readDiagnosticExportObservations()).toEqual([{...first,verifiedSeekFrames:2},second]);
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([second]));
 progress.mockClear();
 await expect(resumeDiagnosticExport(row,signal,progress,true,deps)).rejects.toThrow("не подтверждены");
 expect(render).not.toHaveBeenCalled();expect(progress).not.toHaveBeenCalledWith(100);
 localStorage.setItem(EXPORT_OBSERVATION_KEY,JSON.stringify([first,second]));
 await expect(resumeDiagnosticExport(row,signal,progress,true,{...deps,refresh:async()=>{throw Error("Медиатека заблокирована");}})).rejects.toThrow("Медиатека заблокирована");
 expect(render).not.toHaveBeenCalled();
});
