import {readFileSync} from "node:fs";
import {describe,expect,it,vi} from "vitest";
import {planSequentialVideoRender, loadSequentialSource, loadSequentialSourceInfo,paintSequentialFrame,sequentialTransitionVisual,paintSequentialComposite,acknowledgeSequentialRecorderState,splitSequentialForAudio,splitSequentialForWav} from "./editor-sequential-render";
const one={kind:"video" as const,mediaId:"a",track:1,start:0,in:0,out:3,
 speed:1,reverse:false,opacity:100,scale:100,posX:0,look:"Без цвета"};
const two={...one,mediaId:"b",start:3,in:1,out:5};
describe("sequential local WebM rendering",()=>{
 it("makes a real contiguous hard-cut plan for clips on one lane",()=>{
  const plan=planSequentialVideoRender([two,one],[],0,{},{}); 
  expect(plan.parts.map(p=>[p.segment.mediaId,p.timelineStart,p.timelineEnd]))
    .toEqual([["a",0,3],["b",3,7]]);
  expect(plan.duration).toBe(7);
 });
 it("rejects gaps, overlapping clips and unspecified transitions while preserving hidden lanes",()=>{
  expect(()=>planSequentialVideoRender([one,{...two,start:4}],[],0,{},{})).toThrow();
  expect(()=>planSequentialVideoRender([one,{...two,start:2}],[],0,{},{})).toThrow();
  expect(planSequentialVideoRender([one,{...two,track:2}],[],0,{},{v2:true}).parts[1]?.hideSource).toBe(true);
  expect(()=>planSequentialVideoRender([one,two],[],1,{},{})).toThrow();
 });
 it("rejects edits that would silently disappear and excessive workload",()=>{
  expect(()=>planSequentialVideoRender([one,{...two,reverse:true}],[],0,{},{})).toThrow();
  expect(planSequentialVideoRender([one,{...two,color:{contrast:10}}],[],0,{},{}).parts[1]?.segment.color).toEqual({contrast:10});
  expect(()=>planSequentialVideoRender([one,{...two,color:{contrast:Infinity}}],[],0,{},{})).toThrow();
  expect(planSequentialVideoRender([one,two],[],0,{v1:true},{}).parts.every(p=>p.muteSource)).toBe(true);
  expect(()=>planSequentialVideoRender([one,{...two,out:180}],[],0,{},{})).toThrow();
 });
});
describe("sequential export opens only the current original, not all video Blobs",()=>{
 const valid=()=>new Blob(["x".repeat(1400)],{type:"video/webm"});
 it("requests one source at a time and supports previous Blob[] callers",async()=>{
   const controller=new AbortController();
   const fetched:number[]=[];
   const source=async(index:number)=>{fetched.push(index);return valid();};
   const first=await loadSequentialSource(source,0,3,controller.signal);
   expect(first.size).toBeGreaterThan(1024);
   expect(fetched).toEqual([0]);
   await loadSequentialSource(source,1,3,controller.signal);
   expect(fetched).toEqual([0,1]);
   expect(await loadSequentialSource([valid(),valid()],1,2,controller.signal)).toBeInstanceOf(Blob);
 });
 it("refuses missing video, invalid positions and cancelled work",async()=>{
   const ctrl=new AbortController();
   await expect(loadSequentialSource([valid()],1,1,ctrl.signal)).rejects.toThrow();
   await expect(loadSequentialSource([new Blob(["hi"],{type:"video/webm"})],0,1,ctrl.signal)).rejects.toThrow();
   await expect(loadSequentialSource([new Blob(["x".repeat(1500)],{type:"text/plain"})],0,1,ctrl.signal)).rejects.toThrow();
   ctrl.abort();
   const loader=async()=>{throw Error("must not read after cancel");};
   await expect(loadSequentialSource(loader,0,1,ctrl.signal)).rejects.toThrow("отменён");
 });
 it("preserves original video/audio and releases the previous clip URL",()=>{
   const code=readFileSync("src/lib/editor-sequential-render.ts","utf8");
   const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
   expect(editor).toContain("renderSequentialVideoWebm(plan,async index=>");
   expect(editor).not.toContain("Promise.all(plan.parts.map(part=>readPersistedClip");
   expect(code).toContain("if(previousUrl)URL.revokeObjectURL(previousUrl)");
   expect(code).toContain("if(currentUrl)URL.revokeObjectURL(currentUrl)");
   expect(code).toContain("audioSource.connect(audioDest)");
   expect(code).toContain("recorder.start(1000)");
 });
});

describe("sequential export preserves Android-recorded duration metadata",()=>{
 const valid=()=>new Blob(["x".repeat(1500)],{type:"video/webm"});
 it("fetches one source with its own verified duration without changing bytes",async()=>{
   const controller=new AbortController();
   const calls:number[]=[];
   const read=async(index:number)=>{calls.push(index);return {blob:valid(),duration:7200};};
   const info=await loadSequentialSourceInfo(read,0,3,controller.signal);
   expect(info.blob.size).toBe(1500);
   expect(info.duration).toBe(7200);
   expect(calls).toEqual([0]);
   expect((await loadSequentialSource([valid()],0,1,controller.signal)).size).toBe(1500);
 });
 it("keeps cancellation/codec rejection for metadata-bearing sources",async()=>{
   const controller=new AbortController();
   await expect(loadSequentialSourceInfo(async()=>({blob:new Blob(["x"],{type:"video/webm"}),duration:5}),
     0,1,controller.signal)).rejects.toThrow();
   controller.abort();
   await expect(loadSequentialSourceInfo(async()=>({blob:valid(),duration:15}),
     0,1,controller.signal)).rejects.toThrow("отменён");
 });
 it("uses duration saved by the Editor, without any extra decoder or more Blob URLs",()=>{
   const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
   const renderer=readFileSync("src/lib/editor-sequential-render.ts","utf8");
   expect(editor).toContain("return {blob:file.blob,duration:file.duration}");
   expect(renderer).toContain("canExportSegmentThrough(video.duration,original.duration,current.segment.out)");
   expect(renderer).toContain("const nextUrl=URL.createObjectURL(original.blob)");
   expect(renderer).toContain("const finishCurrentPart=()=>");
   expect(renderer).toContain("finishCurrentPart();");
 });
});

it("exports consecutive clips with actual speed-adjusted lengths and independent visual settings",()=>{
 const fast={...one,speed:2,look:"Кино",scale:125,crop:{x:10,y:10,w:80,h:80}};
 const slow={...two,start:1.5,speed:.5,opacity:75,posX:12};
 const plan=planSequentialVideoRender([slow,fast],[],0,{},{});
 expect(plan.duration).toBe(9.5);
 expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd])).toEqual([[0,1.5],[1.5,9.5]]);
 expect(plan.parts[0]?.segment.crop).toEqual(fast.crop);
 expect(plan.parts[0]?.segment.crop).not.toBe(fast.crop);
 expect(()=>planSequentialVideoRender([fast,two],[],0,{},{})).toThrow();
 expect(()=>planSequentialVideoRender([fast,{...slow,crop:{x:90,y:0,w:40,h:100}}],[],0,{},{})).toThrow();
});
it("paints actual cropped video, opacity, color and all validated title lines at the correct timeline position",()=>{
 const part=planSequentialVideoRender([one,{...two,crop:{x:25,y:0,w:50,h:100},opacity:50,look:"Кино",posX:10}],[],0,{},{}).parts[1]!;
 const video={videoWidth:1920,videoHeight:1080} as HTMLVideoElement;
 const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn((..._args:unknown[])=>{}),fillText:vi.fn(),measureText:vi.fn(()=>({width:80})),filter:"none",globalAlpha:1,fillStyle:"",font:"",textAlign:""};
 const title={text:"Первый\nВторой",x:50,y:50,size:20,color:"#ffffff",font:"Arial, sans-serif",bg:true,start:3,end:5};
 paintSequentialFrame(ctx as unknown as CanvasRenderingContext2D,video,part,[title],1280,720,4);
 expect(ctx.drawImage).toHaveBeenCalledTimes(1);
 const args=ctx.drawImage.mock.calls[0]!;
 expect(args.slice(0,5)).toEqual([video,480,0,960,1080]);
 [128,-360,1280,1440].forEach((value,i)=>expect(args[i+5]).toBeCloseTo(value,8));
 expect(ctx.globalAlpha).toBe(.5);
 expect(ctx.filter).toContain("contrast");
 expect(ctx.font).toContain("Arial");
 expect(ctx.fillText.mock.calls).toEqual([["Первый",640,360],["Второй",640,385]]);
 expect(ctx.save).toHaveBeenCalledTimes(2);expect(ctx.restore).toHaveBeenCalledTimes(2);
 ctx.fillText.mockClear();paintSequentialFrame(ctx as unknown as CanvasRenderingContext2D,video,part,[title],1280,720,6);
 expect(ctx.fillText).not.toHaveBeenCalled();
});
it("does not silently truncate unsupported long titles or claim an unavailable Canvas effect",()=>{
 const title={text:"x".repeat(161),x:50,y:50,size:20,color:"#ffffff",font:"Arial",bg:false,start:0,end:1};
 expect(()=>planSequentialVideoRender([one,two],[title],0,{},{})).toThrow();
 const code=readFileSync("src/lib/editor-sequential-render.ts","utf8");
 expect(code).toContain("video.playbackRate=current.segment.speed");
 expect(code).toContain("paintSequentialComposite(ctx,video,layerVideo,current");
 expect(code).toContain("video.onloadeddata=null");
 expect(code).toContain("void finished.catch");
});

it("plans exact basic transition windows without altering clip duration and rejects stale, duplicate or unsupported transitions",()=>{
 const a={...one,id:"a"},b={...two,id:"b"};
 const fade={id:"t",aId:"a",bId:"b",track:1,type:"fade",dur:1};
 const plan=planSequentialVideoRender([b,a],[],[fade],{},{});
 expect(plan.duration).toBe(7);
 expect(plan.transitions).toEqual([{type:"fade",center:3,duration:1}]);
 for(const tr of [{...fade,type:"unknown-effect"},{...fade,aId:"missing"},{...fade,bId:"a"},{...fade,track:2},{...fade,dur:4},{...fade,dur:0}]){
  expect(()=>planSequentialVideoRender([a,b],[],[tr],{},{})).toThrow();
 }
 expect(()=>planSequentialVideoRender([a,b],[],[fade,{...fade,id:"t2"}],{},{})).toThrow();
 expect(()=>planSequentialVideoRender([a,{...b,id:"a"}],[],[fade],{},{})).toThrow();
});
it("renders the six supported centered basic transition curves at the correct timeline time",()=>{
 const visual=(type:string,t:number)=>sequentialTransitionVisual([{type,center:3,duration:1}],t);
 expect(visual("fade",2)).toEqual({opacity:1,filter:"none"});
 expect(visual("fade",2.75).opacity).toBeCloseTo(.5);
 expect(visual("fade",3).opacity).toBe(0);
 expect(visual("fade",3.25).opacity).toBeCloseTo(.5);
 expect(visual("dissolve",3).opacity).toBeCloseTo(.3);
 expect(visual("flash",3).filter).toBe("brightness(4)");
 expect(visual("white",3).filter).toBe("brightness(3.5) saturate(0)");
 expect(visual("desat",3).filter).toBe("grayscale(1)");
 expect(visual("dim",3).filter).toBe("brightness(0.35) contrast(1.3)");
 expect(visual("fade",3.51)).toEqual({opacity:1,filter:"none"});
});
it("combines transition opacity and filter with clip edits while leaving titles outside the transition",()=>{
 const part=planSequentialVideoRender([one,{...two,opacity:50,look:"Кино"}],[],0,{},{}).parts[1]!;
 const video={videoWidth:1280,videoHeight:720} as HTMLVideoElement;
 const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn(),fillText:vi.fn(),filter:"none",globalAlpha:1,fillStyle:"",font:"",textAlign:""};
 paintSequentialFrame(ctx as unknown as CanvasRenderingContext2D,video,part,[],1280,720,3,[{type:"fade",center:3,duration:1}]);
 expect(ctx.globalAlpha).toBe(0);
 paintSequentialFrame(ctx as unknown as CanvasRenderingContext2D,video,part,[],1280,720,3,[{type:"flash",center:3,duration:1}]);
 expect(ctx.globalAlpha).toBe(.5);
 expect(ctx.filter).toContain("contrast(1.15)");
 expect(ctx.filter).toContain("brightness(4)");
 const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
 expect(editor).toContain("planSequentialVideoRender(renderItems,overlays,transitions,muted,hidden)");
});

it("routes detached and explicitly muted audio without silently discarding separate clips",()=>{
 const audio={...one,kind:"audio" as const,mediaId:"a",track:1,start:1,in:0,out:2};
 const plan=planSequentialVideoRender([one,two,audio],[],0,{},{});
 expect(plan.parts.map(p=>p.muteSource)).toEqual([true,false]);
 expect(plan.audioParts).toEqual([{mediaId:"a",start:1,in:0,out:2}]);
 const muted=planSequentialVideoRender([one,two,audio],[],0,{a1:true},{});
 expect(muted.parts.map(p=>p.muteSource)).toEqual([true,false]);
 expect(muted.audioParts).toEqual([]);
 expect(planSequentialVideoRender([one],[],0,{v1:true},{}).parts[0]?.muteSource).toBe(true);
 expect(()=>planSequentialVideoRender([one,two,{...audio,start:6}],[],0,{},{})).toThrow();
});

it("renders consecutive cuts on different visible lanes without changing source audio ownership",()=>{
 const a={...one,id:"a",track:2},b={...two,id:"b",track:1};
 const plan=planSequentialVideoRender([b,a],[],0,{v2:true},{});
 expect(plan.parts.map(p=>[p.segment.mediaId,p.timelineStart,p.timelineEnd,p.muteSource])).toEqual([["a",0,3,true],["b",3,7,false]]);
 expect(planSequentialVideoRender([a,{...b,start:2}],[],0,{},{}).parts.map(p=>[p.timelineStart,p.timelineEnd,!!p.layer])).toEqual([[0,2,false],[2,3,true],[3,6,false]]);
 expect(()=>planSequentialVideoRender([a,{...b,start:4}],[],0,{},{})).toThrow();
 expect(()=>planSequentialVideoRender([a,b],[],[{id:"t",track:2,aId:"a",bId:"b",type:"fade",dur:1}],{},{})).toThrow();
 expect(()=>planSequentialVideoRender([a,{...b,track:0}],[],0,{},{})).toThrow();
});

it("groups two coextensive layers in preview lane order, preserves each edit and rejects very short or triple overlap",()=>{
 const upper={...one,id:"upper",mediaId:"upper",track:2,in:4,out:10,speed:2,opacity:40,scale:80};
 const plan=planSequentialVideoRender([upper,one,two],[],0,{v2:true},{});
 expect(plan.duration).toBe(7);expect(plan.parts).toHaveLength(2);
 expect(plan.parts[0]?.segment.mediaId).toBe("a");
 expect(plan.parts[0]?.layer).toMatchObject({segment:upper,timelineStart:0,timelineEnd:3,muteSource:true});
 expect(plan.parts[1]?.layer).toBeUndefined();
 expect(()=>planSequentialVideoRender([one,{...upper,start:.1}],[],0,{},{})).toThrow();
 expect(planSequentialVideoRender([one,{...upper,out:9}],[],0,{},{}).parts.map(p=>[p.timelineStart,p.timelineEnd,!!p.layer])).toEqual([[0,2.5,true],[2.5,3,false]]);
 expect(()=>planSequentialVideoRender([one,upper,{...upper,track:3}],[],0,{},{})).toThrow();
 expect(()=>planSequentialVideoRender([one,upper,two],[],[{id:"t",track:1,aId:"a",bId:"b",type:"fade",dur:1}],{},{})).toThrow();
});
it("paints both real layers in order, clears once and renders titles above them",()=>{
 const plan=planSequentialVideoRender([one,{...one,mediaId:"upper",track:2,opacity:50}],[],0,{},{});
 const first={videoWidth:1280,videoHeight:720} as HTMLVideoElement,second={videoWidth:640,videoHeight:360} as HTMLVideoElement;
 const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn((..._args:unknown[])=>{}),fillText:vi.fn(),filter:"none",globalAlpha:1,fillStyle:"",font:"",textAlign:""};
 const title={text:"Title",x:50,y:50,size:20,color:"#ffffff",font:"Arial",bg:false,start:0,end:2};
 paintSequentialComposite(ctx as unknown as CanvasRenderingContext2D,first,second,plan.parts[0]!,[title],1280,720,1);
 expect(ctx.fillRect).toHaveBeenCalledTimes(1);
 expect(ctx.drawImage.mock.calls.map(c=>c[0])).toEqual([first,second]);
 expect(ctx.globalAlpha).toBe(.5);expect(ctx.fillText).toHaveBeenCalledTimes(1);
 expect(()=>paintSequentialComposite(ctx as unknown as CanvasRenderingContext2D,first,null,plan.parts[0]!,[],1280,720,1)).toThrow();
});

it("splits partially overlapping clips at exact timeline boundaries and maps speed-adjusted source trim",()=>{
 const lower={...one,track:1,in:2,out:8,speed:2};
 const upper={...two,track:2,start:1,in:5,out:7,speed:.5,opacity:60};
 const plan=planSequentialVideoRender([upper,lower],[],0,{v2:true},{});
 expect(plan.duration).toBe(5);
 expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd,p.segment.mediaId,p.segment.in,p.segment.out,p.muteSource])).toEqual([
  [0,1,"a",2,4,false],[1,3,"a",4,8,false],[3,5,"b",6,7,true]]);
 expect(plan.parts[1]?.layer).toMatchObject({segment:{mediaId:"b",start:1,in:5,out:6,opacity:60},muteSource:true});
 expect(plan.parts[0]?.layer).toBeUndefined();
 expect(plan.parts[2]?.layer).toBeUndefined();
 expect(()=>planSequentialVideoRender([lower,{...upper,track:1}],[],0,{},{})).toThrow();
 expect(()=>planSequentialVideoRender([lower,{...upper,start:2.9}],[],0,{},{})).toThrow();
 expect(()=>planSequentialVideoRender([lower,upper,{...upper,track:3}],[],0,{},{})).toThrow();
});

it("exports a transition at a real same-lane cut while another lane spans the cut",()=>{
 const a={...one,id:"a"},b={...two,id:"b"};
 const upper={...one,id:"upper",mediaId:"upper",track:2,start:1,in:0,out:4};
 const fade={id:"t",track:1,aId:"a",bId:"b",type:"fade",dur:1};
 const plan=planSequentialVideoRender([upper,b,a],[],[fade],{},{});
 expect(plan.transitions).toEqual([{type:"fade",center:3,duration:1,track:1}]);
 expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd,!!p.layer])).toEqual([[0,1,false],[1,3,true],[3,5,true],[5,7,false]]);
 expect(()=>planSequentialVideoRender([a,{...b,start:3.25},upper],[],[fade],{},{})).toThrow();
 expect(()=>planSequentialVideoRender([a,b,upper],[],[{...fade,track:2}],{},{})).toThrow();
 const video={videoWidth:1280,videoHeight:720} as HTMLVideoElement;
 const alpha:number[]=[];const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn(()=>{alpha.push(ctx.globalAlpha)}),filter:"none",globalAlpha:1,fillStyle:""};
 paintSequentialComposite(ctx as unknown as CanvasRenderingContext2D,video,video,plan.parts[2]!,[],1280,720,3,plan.transitions);
 expect(alpha).toEqual([0,1]);
});
it("applies a transition only to the upper lane even across a lower-layer boundary",()=>{
 const a={...one,id:"a",track:2},b={...two,id:"b",track:2};
 const base={...one,id:"base",mediaId:"base",track:1,in:0,out:7};
 const plan=planSequentialVideoRender([a,b,base],[],[{id:"t",track:2,aId:"a",bId:"b",type:"fade",dur:1}],{},{});
 const video={videoWidth:1280,videoHeight:720} as HTMLVideoElement;
 const alpha:number[]=[];const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn(()=>{alpha.push(ctx.globalAlpha)}),filter:"none",globalAlpha:1,fillStyle:""};
 paintSequentialComposite(ctx as unknown as CanvasRenderingContext2D,video,video,plan.parts[1]!,[],1280,720,3,plan.transitions);
 expect(alpha).toEqual([1,0]);
});

it("retains separate audio speed and rejects a slowed sound that extends past video",()=>{
 const sound={...one,kind:"audio" as const,mediaId:"music",track:1,start:1,in:2,out:6,speed:2};
 expect(planSequentialVideoRender([one,two,sound],[],0,{},{}).audioParts).toEqual([{mediaId:"music",start:1,in:2,out:6,speed:2}]);
 expect(()=>planSequentialVideoRender([one,two,{...sound,speed:.5}],[],0,{},{})).toThrow();
});

it("hides the actual video layer without dropping original audio or titles",()=>{
 const upper={...one,mediaId:"upper",track:2};
 const plan=planSequentialVideoRender([one,upper],[],0,{},{v2:true});
 expect(plan.parts[0]?.layer?.hideSource).toBe(true);
 expect(plan.parts[0]?.layer?.muteSource).toBe(false);
 const video={videoWidth:1280,videoHeight:720} as HTMLVideoElement;
 const ctx={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),drawImage:vi.fn(),fillText:vi.fn(),globalAlpha:1,filter:"none",font:"",textAlign:"",fillStyle:""};
 const title={text:"Title",x:50,y:50,size:20,color:"#ffffff",font:"Arial",bg:false,start:0,end:2};
 paintSequentialComposite(ctx as unknown as CanvasRenderingContext2D,video,video,plan.parts[0]!,[title],1280,720,1);
 expect(ctx.drawImage).toHaveBeenCalledTimes(1);
 expect(ctx.fillText).toHaveBeenCalledTimes(1);
 const hidden=planSequentialVideoRender([one],[],0,{},{v1:true});
 ctx.drawImage.mockClear();ctx.fillRect.mockClear();
 paintSequentialFrame(ctx as unknown as CanvasRenderingContext2D,video,hidden.parts[0]!,[],1280,720,1);
 expect(ctx.drawImage).not.toHaveBeenCalled();
 expect(ctx.fillRect).toHaveBeenCalledWith(0,0,1280,720);
});


it("supports sixteen contiguous video clips with exact positions while retaining total duration and item bounds",()=>{
 const clips=Array.from({length:16},(_,i)=>({...one,mediaId:"clip"+i,start:i,in:0,out:1}));
 const plan=planSequentialVideoRender(clips,[],0,{}, {});
 expect(plan.duration).toBe(16);expect(plan.parts.map(x=>x.timelineStart)).toEqual(clips.map(x=>x.start));
 expect(()=>planSequentialVideoRender([...clips,{...one,start:16}],[],0,{},{})).toThrow();
});

it("waits for recorder pause and resume acknowledgements before loading the next cut",async()=>{
 class Recorder extends EventTarget{state:RecordingState="recording";pause(){this.state="paused";}resume(){this.state="recording";}}
 const fake=new Recorder(),signal=new AbortController();let done=false;
 const pending=acknowledgeSequentialRecorderState(fake as unknown as MediaRecorder,"pause",signal.signal).then(()=>{done=true;});
 await Promise.resolve();expect(done).toBe(false);fake.dispatchEvent(new Event("pause"));await pending;expect(done).toBe(true);
 const resumed=acknowledgeSequentialRecorderState(fake as unknown as MediaRecorder,"resume",signal.signal);
 fake.dispatchEvent(new Event("resume"));await resumed;
 const cancelled=acknowledgeSequentialRecorderState(fake as unknown as MediaRecorder,"pause",signal.signal);
 signal.abort();await expect(cancelled).rejects.toThrow();
});

it("splits arbitrary forward audio boundaries without changing video source mapping or layer trims",()=>{
 const base={...one,out:8,speed:2},upper={...one,mediaId:"upper",track:2,start:0,in:4,out:8};
 const plan=planSequentialVideoRender([base,upper],[],0,{v2:true},{});
 const cut=splitSequentialForAudio(plan,{mediaId:"music",start:.5,in:30,out:33})!;
 expect(cut.indices).toEqual([0,0,0]);expect(cut.plan.duration).toBe(4);
 expect(cut.plan.parts.map(p=>[p.timelineStart,p.timelineEnd,p.segment.in,p.segment.out,p.layer?.segment.in,p.layer?.segment.out,p.layer?.muteSource])).toEqual([[0,.5,0,1,4,4.5,true],[.5,3.5,1,7,4.5,7.5,true],[3.5,4,7,8,7.5,8,true]]);
 expect(plan.parts).toHaveLength(1);expect(cut.plan.overlays).toBe(plan.overlays);expect(cut.plan.transitions).toBe(plan.transitions);
 const next=splitSequentialForAudio(cut.plan,{mediaId:"voice",start:1,in:0,out:2})!;
 expect(next.indices.map(i=>cut.indices[i])).toEqual([0,0,0,0,0]);
 expect(splitSequentialForAudio(plan,{mediaId:"music",start:.1,in:0,out:3})).toBeNull();
 expect(splitSequentialForAudio(plan,{mediaId:"music",start:.5,in:0,out:3,reverse:true})).toBeNull();
});

it("bounds long WAV blocks in ordinary montage while retaining video layers and original indices",()=>{
 const a={...one,out:12},b={...one,mediaId:"b",start:12,out:3},upper={...one,mediaId:"upper",track:2,out:12};
 const plan=planSequentialVideoRender([a,b,upper],[],0,{v2:true},{});
 const result=splitSequentialForWav(plan,[{mediaId:"long-wav",start:0,in:40,out:52,reverse:true}]);
 expect(result.indices).toEqual([0,0,0,1]);expect(result.plan.duration).toBe(15);
 expect(result.plan.parts.map(x=>[x.timelineStart,x.timelineEnd,x.segment.in,x.segment.out,x.layer?.segment.in,x.layer?.segment.out])).toEqual([[0,4,0,4,0,4],[4,8,4,8,4,8],[8,12,8,12,8,12],[12,15,0,3,undefined,undefined]]);
 expect(result.plan.parts.slice(0,3).every(x=>x.layer?.muteSource)).toBe(true);
 expect(plan.parts).toHaveLength(2);expect(result.plan.overlays).toBe(plan.overlays);
});

it("includes tempo-adjusted WAV intervals in internal video block planning",()=>{
 const plan=planSequentialVideoRender([{...one,out:12}],[],0,{},{});
 const r=splitSequentialForWav(plan,[{mediaId:"slow",start:0,in:0,out:8,speed:.5,reverse:true}]);
 expect(r.plan.parts.map(p=>[p.timelineStart,p.timelineEnd])).toEqual([[0,4],[4,8],[8,12]]);
 expect(r.indices).toEqual([0,0,0]);
});

it("avoids reopening long video stretches outside a short windowed soundtrack while preserving exact cuts",()=>{
 const plan=planSequentialVideoRender([{...one,out:20}],[],0,{},{});
 const split=splitSequentialForWav(plan,[{mediaId:"music",start:9.5,in:40,out:40.5}]);
 expect(split.indices).toEqual([0,0,0]);
 expect(split.plan.parts.map(p=>[p.timelineStart,p.timelineEnd,p.segment.in,p.segment.out])).toEqual([[0,8,0,8],[8,12,8,12],[12,20,12,20]]);
 expect(split.plan.duration).toBe(20);
 expect(plan.parts).toHaveLength(1);
});

it("keeps streaming metadata and audio-node failures inside the eligible native PCM fallback before committing video cuts",()=>{
 const code=readFileSync("src/lib/editor-sequential-render.ts","utf8");
 const start=code.indexOf("element.src=url;element.load();await bounded(metadata");
 const end=code.indexOf("sourceIndices=split.indices.map",start);
 expect(start).toBeGreaterThan(-1);expect(end).toBeGreaterThan(start);
 const preparation=code.slice(start,end);
 const fallback=preparation.indexOf("}catch(error){");
 expect(fallback).toBeGreaterThan(0);
 expect(preparation.indexOf("Math.abs(element.duration-original.duration)>.25")).toBeGreaterThan(0);
 expect(preparation.indexOf("Math.abs(element.duration-original.duration)>.25")).toBeLessThan(fallback);
 expect(preparation.indexOf("track.node.connect(audioDest)")).toBeLessThan(fallback);
 expect(preparation.slice(fallback)).toContain("nativeWindowedAudioFallbackAllowed(original,audio.sampleRate)");
 expect(preparation.slice(fallback)).toContain("track.node?.disconnect()");
 expect(preparation.slice(fallback)).toContain("continue;");
});


it("subdivides only PCM intervals that exceed the actual remaining budget while retaining both video layers",()=>{
 const plan=planSequentialVideoRender([{...one,out:8},{...one,mediaId:"upper",track:2,out:8}],[],0,{},{});
 const audio=[{mediaId:"music",start:0,in:0,out:4}];
 const result=splitSequentialForWav(plan,audio,(start,end)=>end-start<=1);
 expect(result.indices).toEqual([0,0,0,0,0]);
 expect(result.plan.parts.map(p=>[p.timelineStart,p.timelineEnd,p.segment.in,p.segment.out,p.layer?.segment.in,p.layer?.segment.out])).toEqual([[0,1,0,1,0,1],[1,2,1,2,1,2],[2,3,2,3,2,3],[3,4,3,4,3,4],[4,8,4,8,4,8]]);
 expect(plan.parts).toHaveLength(1);
 expect(()=>splitSequentialForWav(plan,audio,()=>false)).toThrow("безопасный объём");
});


it("reuses only the same original plan entry through internal audio cuts while retaining seek and decoder validation",()=>{
 const plan=planSequentialVideoRender([{...one,out:12},{...two,start:12,in:0,out:4}],[],0,{},{});
 const split=splitSequentialForWav(plan,[{mediaId:"music",start:0,in:0,out:16}]);
 expect(split.indices).toEqual([0,0,0,1]);
 const code=readFileSync("src/lib/editor-sequential-render.ts","utf8");
 expect(code).toContain("currentOriginalIndex===originalIndex&&!video.error");
 expect(code).toContain("layerOriginalIndex===originalIndex&&layerMediaId===current.layer.segment.mediaId&&!layerVideo.error");
 expect(code).toContain("loadSequentialSourceInfo(originalSources,originalIndex,originalCount");
 expect(code).toContain("if(video.seeking||Math.abs(video.currentTime-current.segment.in)>1e-6)");
 expect(code).toContain("if(!exportTrimStartAligned(video.currentTime,current.segment.in,current.segment.speed))");
 expect(code).toContain("currentOriginal=null;layerOriginal=null");
});
