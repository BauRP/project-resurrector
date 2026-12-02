import {describe,it,expect,vi,afterEach} from "vitest";
import {readFileSync} from "node:fs";
import {encoderProbePlan,encoderProbeConfirmed,runEncoderProbe,readEncoderProbeProofs,pendingEncoderProbeModes,runEncoderProbeBatch,encoderQueryModes,encoderQueryMatches,encoderQueryKey,encoderModesFromQuery,mergeEncoderProbeModes,readEncoderCandidates,saveEncoderCandidates,replaceEncoderQueryCandidates,readEncoderAttempts,recordEncoderAttempt,clearEncoderAttempts,encoderCandidateStillDeclared,queryEncoderDeclarationsBatch,nextEncoderDeclarationQueries,readEncoderDeclarationHistory,recordEncoderDeclaration,clearEncoderDeclarationHistory,cameraEncoderQueryModes,recentEncoderDeclarations,DECLARATION_TTL,validEncoderDeclarationResponse} from "./diagnostic-encoder-probe";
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
  const uhd={...camera,codecChecks:camera.codecChecks.map(x=>({...x,width:3840,height:2160}))};
  expect(encoderProbePlan({...audit,cameras:{rear:uhd}} as unknown as CameraAuditCheckpoint)).toEqual([{...mode,width:3840,height:2160}]);
  const invalid={...camera,codecChecks:camera.codecChecks.map(x=>({...x,width:7680,height:4320}))};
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

it("continues at most three unique unfinished encoder modes and stops before unsafe work",async()=>{
 const proof={...mode,submitted:4,encoded:4,bytes:2048,complete:true,inputEnded:true,outputEnded:true,formatMatches:true,checkedAt:1} as const;
 const a={...mode,fps:24},b={...mode,fps:60},c={...mode,width:1920,height:1080},d={...mode,width:3840,height:2160};
 expect(pendingEncoderProbeModes([mode,a,a,b,c,d],[proof],99)).toEqual([a,b,c]);
 const before=vi.fn(async(m:typeof mode)=>m.fps!==60);
 const run=vi.fn(async(m:typeof mode)=>({...proof,...m}));
 const completed=vi.fn();
 expect(await runEncoderProbeBatch([a,b,c],new AbortController().signal,{before,run,completed})).toBe(1);
 expect(run).toHaveBeenCalledTimes(1);expect(completed).toHaveBeenCalledTimes(1);
});
it("keeps completed stages and never launches the following encoder after a failed probe",async()=>{
 const a={...mode,fps:24},b={...mode,fps:60},c={...mode,width:1920,height:1080};
 const proof={...a,submitted:4,encoded:4,bytes:2048,complete:true,inputEnded:true,outputEnded:true,formatMatches:true,checkedAt:1} as const;
 const run=vi.fn(async(m:typeof mode)=>{if(m.fps===60)throw Error("failed");return proof;});
 const completed=vi.fn();
 await expect(runEncoderProbeBatch([a,b,c],new AbortController().signal,{before:async()=>true,run,completed})).rejects.toThrow("failed");
 expect(run).toHaveBeenCalledTimes(2);expect(completed).toHaveBeenCalledTimes(1);
});

it("offers exact SD/HD/UHD declaration queries plus saved vendor modes and rejects stale responses",()=>{
 const custom={...mode,width:1440,height:1080,fps:25};
 const modes=encoderQueryModes([mode,custom,custom,{...mode,width:99999}]);
 expect(modes.some(m=>m.width===3840&&m.fps===60)).toBe(true);
 expect(modes.filter(m=>encoderQueryKey(m)===encoderQueryKey(custom))).toHaveLength(1);
 expect(modes.some(m=>m.width===99999)).toBe(false);
 expect(encoderQueryMatches(custom,{...custom,fps:30})).toBe(false);
 expect(encoderQueryMatches(custom,custom)).toBe(true);
});

it("turns exact fresh MediaCodec declarations into distinct practical candidates without counting them as proof",()=>{
 const request={width:1280,height:720,fps:30};
 const row={encoderName:mode.name,mime:mode.mime,declaredSizeRate:true};
 const response={...request,source:"native",encoders:[row,row,{...row,encoderName:"rejected",declaredSizeRate:false},{...row,mime:"audio/aac"}]} as import("./native").NativeEncoderSupport;
 expect(encoderModesFromQuery(request,response)).toEqual([mode]);
 expect(encoderModesFromQuery({...request,fps:60},response)).toEqual([]);
 expect(mergeEncoderProbeModes([mode],encoderModesFromQuery(request,response))).toEqual([mode]);
 expect(encoderProbeConfirmed(mode,[])).toBe(false);
});

it("restores declared candidates separately from proofs and replaces obsolete declarations only for an exact live mode",()=>{
 const storage=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value)});
 const other={...mode,fps:60},old={...mode,name:"old"};
 saveEncoderCandidates([mode,old,other,{...mode,width:99999}]);
 expect(readEncoderCandidates()).toEqual([mode,old,other]);
 expect(readEncoderProbeProofs()).toEqual([]);
 const request={width:mode.width,height:mode.height,fps:mode.fps};
 const response={...request,encoders:[{encoderName:mode.name,mime:mode.mime,declaredSizeRate:true}]} as import("./native").NativeEncoderSupport;
 expect(replaceEncoderQueryCandidates(readEncoderCandidates(),request,response)).toEqual([mode,other]);
 expect(replaceEncoderQueryCandidates([old,other],request,{...response,fps:60})).toEqual([old,other]);
 const key=[...storage.keys()][0]!;
 storage.set(key,JSON.stringify({...JSON.parse(storage.get(key)!),context:"different-device-context"}));
 expect(readEncoderCandidates()).toEqual([]);
});


it("offers exact cinematic, SD and portrait queries without turning requests into evidence",()=>{
 const queries=encoderQueryModes([]);
 for(const [width,height] of [[640,360],[640,480],[720,1280],[1080,1920],[3840,2160]])
  for(const fps of [24,25,30,60])expect(queries).toContainEqual({width,height,fps});
 expect(new Set(queries.map(encoderQueryKey)).size).toBe(queries.length);
 expect(encoderProbePlan(null)).toEqual([]);
 expect(pendingEncoderProbeModes([],[],3)).toEqual([]);
});


it("resumes different pending encoders fairly after failed attempts without changing evidence",()=>{
 const store=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)});
 const a={...mode,fps:24},b={...mode,fps:25},c={...mode,fps:60};
 recordEncoderAttempt(a);recordEncoderAttempt(a);recordEncoderAttempt(b);
 expect(pendingEncoderProbeModes([a,b,c],[],3,readEncoderAttempts())).toEqual([c,b,a]);
 expect(readEncoderProbeProofs()).toEqual([]);
 const key=[...store.keys()][0]!;
 store.set(key,JSON.stringify({...JSON.parse(store.get(key)!),context:"obsolete"}));
 expect(readEncoderAttempts().size).toBe(0);
 recordEncoderAttempt(c);clearEncoderAttempts();expect(readEncoderAttempts().size).toBe(0);
});


it("distinguishes removed encoder declarations from mismatched or incomplete metadata",()=>{
 const request={width:mode.width,height:mode.height,fps:mode.fps};
 const response={...request,encoders:[{encoderName:mode.name,mime:mode.mime,declaredSizeRate:true}]} as import("./native").NativeEncoderSupport;
 expect(encoderCandidateStillDeclared(mode,response)).toBe(true);
 expect(encoderCandidateStillDeclared(mode,{...response,encoders:[]})).toBe(false);
 expect(encoderCandidateStillDeclared(mode,{...response,fps:60})).toBeNull();
 expect(encoderCandidateStillDeclared(mode,{...response,encoders:undefined} as unknown as typeof response)).toBeNull();
});


it("queries four exact declarations sequentially, keeps empty valid replies, and never accepts a different mode",async()=>{
 const modes=encoderQueryModes([]).slice(0,5);
 const accepted=vi.fn();
 const query=vi.fn(async(m:typeof modes[number])=>({...m,source:"test",encoders:[],...(m===modes[1]?{fps:25}:{})}));
 const result=await queryEncoderDeclarationsBatch(modes,new AbortController().signal,{query,active:()=>true,accepted});
 expect(query).toHaveBeenCalledTimes(4);expect(result).toEqual({completed:3,failed:1});
 expect(accepted.mock.calls.map(c=>c[0])).toEqual([modes[0],modes[2],modes[3]]);
 const ctrl=new AbortController();
 const stopped=vi.fn(async(m:typeof modes[number])=>{ctrl.abort();return {...m,source:"test",encoders:[]};});
 accepted.mockClear();
 expect(await queryEncoderDeclarationsBatch(modes,ctrl.signal,{query:stopped,active:()=>true,accepted})).toEqual({completed:0,failed:0});
 expect(stopped).toHaveBeenCalledTimes(1);expect(accepted).not.toHaveBeenCalled();
});


it("includes actual nonstandard Camera2 sizes, excludes ambiguous lenses and advances failed declaration requests",()=>{
 const profile={cameraId:"rear",sizes:["1600x900","4096x2160"],videoOutputSizes:[{width:1600,height:900,theoreticalMaxFps:30},{width:4096,height:2160,theoreticalMaxFps:30}],fpsRanges:["15-30"]} as import("./native").NativeCameraProfile;
 const queries=encoderQueryModes([], [profile]);
 expect(queries).toContainEqual({width:1600,height:900,fps:25});
 expect(queries).not.toContainEqual({width:1600,height:900,fps:60});
 expect(queries.some(q=>q.width===4096)).toBe(false);
 expect(encoderQueryModes([], [profile,profile]).some(q=>q.width===1600)).toBe(false);
 const first=queries.slice(0,4),attempts=new Map(first.map(m=>[encoderQueryKey(m),1]));
 expect(nextEncoderDeclarationQueries(queries,new Set(),attempts)).toEqual(queries.slice(4,8));
 expect(nextEncoderDeclarationQueries(queries,new Set([encoderQueryKey(queries[4]!)]),attempts)).toEqual(queries.slice(5,9));
});


it("resumes recent exact metadata across openings without claiming proof and clears stale context",()=>{
 const storage=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 const request={width:1600,height:900,fps:25},now=1700000000000;
 recordEncoderDeclaration(request,now);
 expect(readEncoderDeclarationHistory(now+1).get(encoderQueryKey(request))).toBe(now);
 expect(readEncoderDeclarationHistory(now+86400000).size).toBe(0);
 expect(readEncoderProbeProofs()).toEqual([]);
 const key=[...storage.keys()][0]!;
 storage.set(key,JSON.stringify({...JSON.parse(storage.get(key)!),context:"different"}));
 expect(readEncoderDeclarationHistory(now+1).size).toBe(0);
 recordEncoderDeclaration(request,now);clearEncoderDeclarationHistory();
 expect(readEncoderDeclarationHistory(now).size).toBe(0);
});


it("filters exact encoder requests by a uniquely exposed camera without mixing in generic defaults",()=>{
 const a={cameraId:"rear",sizes:["1600x900"],videoOutputSizes:[{width:1600,height:900,theoreticalMaxFps:30}],fpsRanges:["15-30"]} as import("./native").NativeCameraProfile;
 const b={...a,cameraId:"front",sizes:["640x480"],videoOutputSizes:[{width:640,height:480,theoreticalMaxFps:25}]};
 expect(cameraEncoderQueryModes([a,b],"front")).toEqual([{width:640,height:480,fps:24},{width:640,height:480,fps:25}]);
 expect(cameraEncoderQueryModes([a,b],"missing")).toEqual([]);
 expect(cameraEncoderQueryModes([a,b,b],"front")).toEqual([]);
 expect(cameraEncoderQueryModes([a,b],"rear").every(m=>m.width===1600)).toBe(true);
});


it("expires declarations while diagnostics remains open and isolates malformed stored rows",()=>{
 const now=1700000000000,a=encoderQueryKey({width:640,height:360,fps:24}),b=encoderQueryKey({width:1280,height:720,fps:30});
 const rows=new Map([[a,now-DECLARATION_TTL+1],[b,now]]);
 expect([...recentEncoderDeclarations(rows,now).keys()]).toEqual([a,b]);
 expect([...recentEncoderDeclarations(rows,now+1).keys()]).toEqual([b]);
 const storage=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 recordEncoderDeclaration({width:640,height:360,fps:24},now);
 const key=[...storage.keys()][0]!,saved=JSON.parse(storage.get(key)!);
 saved.rows.unshift(["not json",now]);storage.set(key,JSON.stringify(saved));
 expect(readEncoderDeclarationHistory(now).get(a)).toBe(now);
});


it("isolates malformed Camera2 profiles from valid exact encoder queries",()=>{
 const good={cameraId:"rear",sizes:["1600x900"],videoOutputSizes:[null,{width:1600,height:900,theoreticalMaxFps:30}],fpsRanges:["15-30"]} as unknown as import("./native").NativeCameraProfile;
 const bad={...good,cameraId:"front",videoOutputSizes:{}} as unknown as import("./native").NativeCameraProfile;
 expect(cameraEncoderQueryModes([bad,good],"rear")).toEqual([24,25,30].map(fps=>({width:1600,height:900,fps})));
 expect(cameraEncoderQueryModes([bad,good],"front")).toEqual([]);
});

it("does not retire a valid encoder or mark completion on corrupt exact replies",()=>{
 const request={width:mode.width,height:mode.height,fps:mode.fps};
 const corrupt={...request,encoders:[null]} as unknown as import("./native").NativeEncoderSupport;
 expect(validEncoderDeclarationResponse(request,corrupt)).toBe(false);
 expect(encoderCandidateStillDeclared(mode,corrupt)).toBeNull();
 expect(replaceEncoderQueryCandidates([mode],request,corrupt)).toEqual([mode]);
 const empty={...request,encoders:[]} as unknown as typeof corrupt;
 expect(validEncoderDeclarationResponse(request,empty)).toBe(true);
 expect(replaceEncoderQueryCandidates([mode],request,empty)).toEqual([]);
});


it("isolates malformed saved diagnostic rows rather than blocking valid remaining candidates",()=>{
 const audit={schema:2,activeCameraIds:["bad","good"],cameras:{bad:{cameraId:"bad",state:"metadata-collected",codecState:"complete",codecCheckedAt:1,codecChecks:{}},good:{cameraId:"good",state:"metadata-collected",codecState:"complete",codecCheckedAt:1,codecChecks:[{status:"declared-compatible",encoders:{}},{status:"declared-compatible",width:mode.width,height:mode.height,fpsRequested:mode.fps,encoders:[{name:mode.name,mime:mode.mime,declaredOnly:true}]}]}}} as unknown as Parameters<typeof encoderProbePlan>[0];
 expect(encoderProbePlan(audit)).toEqual([mode]);
 expect(encoderProbePlan({...audit!,activeCameraIds:{}} as unknown as Parameters<typeof encoderProbePlan>[0])).toEqual([]);
});


it("keeps later camera modes represented even when the first camera fills the declaration cap",()=>{
 const outputs=Array.from({length:80},(_,i)=>({width:640+i*2,height:480,theoreticalMaxFps:60}));
 const a={cameraId:"rear",sizes:outputs.map(x=>x.width+"x"+x.height),videoOutputSizes:outputs,fpsRanges:["15-60"]} as import("./native").NativeCameraProfile;
 const b={...a,cameraId:"front",sizes:["1920x1080"],videoOutputSizes:[{width:1920,height:1080,theoreticalMaxFps:30}]};
 const queries=cameraEncoderQueryModes([a,b]);expect(queries).toHaveLength(256);
 expect(queries.slice(0,8).filter(q=>q.width===1920).map(q=>q.fps)).toEqual([24,25,30]);
 expect(new Set(queries.map(encoderQueryKey)).size).toBe(queries.length);
});
it("interleaves exact practical encoder candidates across lens passports",()=>{
 const cameras=Object.fromEntries(Array.from({length:5},(_,i)=>{const id="lens"+i;return [id,{...camera,cameraId:id,codecChecks:Array.from({length:24},(_,j)=>({width:640+j*2,height:480,fpsRequested:30,status:"declared-compatible",encoders:Array.from({length:4},(_,k)=>({name:id+"-"+k,mime:mode.mime,declaredOnly:true}))}))}];}));
 const plan=encoderProbePlan({schema:2,activeCameraIds:Object.keys(cameras),cameras} as unknown as CameraAuditCheckpoint);
 expect(plan).toHaveLength(256);expect(plan.slice(0,5).map(m=>m.name)).toEqual(["lens0-0","lens1-0","lens2-0","lens3-0","lens4-0"]);
});
