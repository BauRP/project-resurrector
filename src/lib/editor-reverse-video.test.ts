import {it,expect,vi} from "vitest";
import {planSequentialVideoRender} from "./editor-sequential-render";
import {planReverseVideo,planReverseTimeline,reverseTimelineSample,reverseVideoSampleTime,reverseFrameWindows,REVERSE_FRAME_BUDGET,hasVideoTimelineGap,hasShortVideoInterval,hasAudibleVideoTail,hasVideoTitleTail,createWindowSourceLease,requiresWindowedColor,requiresWindowedComposite,requiresWindowedPitch,needsWindowed2kSources,windowFrameStorage,windowExportDeadline,windowAudioBatchEnd,resolveWindowAudioDuration} from "./editor-reverse-video";
const item={kind:"video" as const,mediaId:"a",start:0,in:2,out:4,speed:2,reverse:true,opacity:100,scale:100,posX:0,look:"Без цвета"};
const cfg={videoCodec:"VP8",audioCodec:"Opus",resolution:"360p",fps:"24",aspect:"16:9",bitrate:4};
it("plans actual descending source samples at the selected speed and preserves trim, mute and titles",()=>{
 const plan=planReverseVideo([item],[],0,true,false,cfg);
 expect(plan.duration).toBe(1);expect(plan.count).toBe(24);
 expect(plan.part.muteSource).toBe(true);
 expect(reverseVideoSampleTime(plan,0)).toBeCloseTo(4-1/24);
 expect(reverseVideoSampleTime(plan,23)).toBeCloseTo(2+1/24);
 expect(()=>reverseVideoSampleTime(plan,24)).toThrow();
 expect(plan.count*plan.output.width*plan.output.height*4).toBeLessThan(REVERSE_FRAME_BUDGET);
});
it("refuses unsupported workload before decoding instead of silently downgrading or dropping sound",()=>{
 expect(()=>planReverseVideo([item],[],0,false,false,{...cfg,resolution:"4K",fps:"60"})).toThrow();
 expect(()=>planReverseVideo([{...item,out:65,speed:.5}],[],0,false,false,cfg)).toThrow();
 expect(()=>planReverseVideo([{...item,out:65,speed:1}],[],0,false,false,{...cfg,resolution:"720p"})).toThrow();
 expect(()=>planReverseVideo([item,item],[],0,false,false,cfg)).toThrow();
 expect(()=>planReverseVideo([item],[],1,false,false,cfg)).toThrow();
 expect(planReverseVideo([item],[],0,false,false,cfg).part.muteSource).toBe(false);
});

it("supports HD reverse within the original memory budget and samples the final partial frame",()=>{
 const short={...item,out:2.9};
 const plan=planReverseVideo([short],[],0,true,false,{...cfg,resolution:"720p"});
 expect(plan.output.width).toBe(1280);expect(plan.count).toBe(11);
 expect(reverseVideoSampleTime(plan,10)).toBeGreaterThan(short.in);
 expect(reverseVideoSampleTime(plan,10)).toBeLessThan(reverseVideoSampleTime(plan,9));
 expect(plan.count*plan.output.width*plan.output.height*4).toBeLessThan(REVERSE_FRAME_BUDGET);
});

it("mixes original and independent audio for reverse video without duplicating detached sound",()=>{
 const music={...item,kind:"audio" as const,mediaId:"music",track:1,in:0,out:.5,speed:1,reverse:false};
 const mixed=planReverseVideo([music,item],[],0,false,false,cfg);
 expect(mixed.audioParts).toEqual([{mediaId:"a",start:0,in:2,out:4,speed:2,reverse:true},{mediaId:"music",start:0,in:0,out:.5}]);
 const detached={...music,mediaId:"a",track:2,in:2,out:4,speed:2,reverse:true};
 const single=planReverseVideo([item,detached],[],0,false,false,cfg);
 expect(single.part.muteSource).toBe(true);expect(single.audioParts).toEqual([{mediaId:"a",start:0,in:2,out:4,speed:2,reverse:true}]);
 expect(planReverseVideo([item,detached],[],0,false,false,cfg,{a2:true}).audioParts).toEqual([]);
 expect(()=>planReverseVideo([item,{...music,out:2}],[],0,false,false,cfg)).toThrow();
 expect(()=>planReverseVideo([item,{...music,track:0}],[],0,false,false,cfg)).toThrow();
});

it("renders a mixed-direction contiguous timeline with exact cuts, audio ownership and supported transitions",()=>{
 const a={...item,id:"a",track:1},b={...item,id:"b",mediaId:"b",track:1,start:1,in:1,out:2,speed:1,reverse:false};
 const plan=planReverseTimeline([b,a],[],[{id:"t",track:1,aId:"a",bId:"b",type:"fade",dur:.5}],{}, {},cfg);
 expect(plan.count).toBe(48);
 expect(reverseTimelineSample(plan,23).part.segment.mediaId).toBe("a");
 expect(reverseTimelineSample(plan,24).part.segment.mediaId).toBe("b");
 expect(reverseVideoSampleTime(plan,24)).toBeCloseTo(1+1/48);
 expect(plan.transitions[0]?.center).toBe(1);
 expect(plan.audioParts.map(p=>[p.mediaId,p.start,!!p.reverse])).toEqual([["a",0,true],["b",1,false]]);
 const withGap=planReverseTimeline([a,{...b,start:1.2}],[],[],{}, {},cfg);
 expect(reverseTimelineSample(withGap,25).gap).toBe(true);
 expect(()=>reverseVideoSampleTime(withGap,25)).toThrow();
 expect(withGap.duration).toBeCloseTo(2.2);
 expect(()=>planReverseTimeline([a,{...b,start:.9}],[],[],{}, {},cfg)).toThrow();
 expect(planReverseTimeline([a,b],[],[],{}, {},{...cfg,resolution:"720p"}).windows.length).toBeGreaterThan(1);
});

it("composites mixed reverse/forward layers with correct sliced source time and unsplit audio",()=>{
 const a={...item,id:"a",track:1,in:2,out:4,speed:1},b={...item,id:"b",mediaId:"b",track:2,start:.5,in:5,out:6,speed:1,reverse:false};
 const plan=planReverseTimeline([a,b],[],[],{}, {},cfg);
 expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd,!!p.layer])).toEqual([[0,.5,false],[.5,1.5,true],[1.5,2,false]]);
 const overlap=reverseTimelineSample(plan,12);
 expect(overlap.sourceTime).toBeCloseTo(3.5-1/48);
 expect(overlap.layerSourceTime).toBeCloseTo(5+1/48);
 expect(reverseVideoSampleTime(plan,47)).toBeCloseTo(2+1/48);
 expect(plan.audioParts.map(p=>[p.mediaId,p.start,p.in,p.out,!!p.reverse])).toEqual([["a",0,2,4,true],["b",.5,5,6,false]]);
 expect(()=>planReverseTimeline([a,b,{...b,id:"c",mediaId:"c",track:3}],[],[],{}, {},cfg)).toThrow();
 const hidden=planReverseTimeline([a,b],[],[],{v2:true},{v2:true},cfg);
 expect(hidden.parts[1]?.layer?.hideSource).toBe(true);expect(hidden.audioParts).toHaveLength(1);
});

it("keeps leading and interior black intervals at their exact timeline positions without shifting audio or permitting a transition across a gap",()=>{
 const a={...item,id:"a",track:1,start:.25,in:2,out:3,speed:2};
 const b={...item,id:"b",mediaId:"b",track:1,start:1,in:0,out:.5,speed:1,reverse:false};
 const plan=planReverseTimeline([a,b],[],[],{}, {},cfg);
 expect(plan.duration).toBe(1.5);expect(plan.count).toBe(36);
 expect(reverseTimelineSample(plan,0).gap).toBe(true);
 expect(reverseTimelineSample(plan,6).sourceTime).toBeCloseTo(3-1/24);
 expect(reverseTimelineSample(plan,20).gap).toBe(true);
 expect(reverseTimelineSample(plan,24).sourceTime).toBeCloseTo(1/48);
 expect(plan.audioParts.map(p=>p.start)).toEqual([.25,1]);
 expect(()=>planReverseTimeline([a,b],[],[{id:"t",track:1,aId:"a",bId:"b",type:"fade",dur:.2}],{}, {},cfg)).toThrow();
 expect(planReverseTimeline([a],[],[],{}, {},cfg).duration).toBe(.75);
});

it("partitions long reverse timelines into bounded contiguous frame windows without changing selected resolution",()=>{
 const plan=planReverseVideo([{...item,in:0,out:12,speed:1}],[],0,true,false,cfg);
 expect(plan.count).toBe(288);
 expect(plan.windows.length).toBeGreaterThan(1);
 expect(plan.windows[0]?.first).toBe(0);
 expect(plan.windows[plan.windows.length-1]?.end).toBe(plan.count);
 expect(plan.windows[plan.windows.length-1]?.endTime).toBe(12);
 for(const [i,w] of plan.windows.entries()){
  expect((w.end-w.first+1)*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
  if(i>0){expect(w.first).toBe(plan.windows[i-1]?.end);expect(w.startTime).toBe(plan.windows[i-1]?.endTime);}
 }
 const hd=planReverseVideo([{...item,in:0,out:6,speed:1}],[],0,true,false,{...cfg,resolution:"720p"});
 expect(hd.output).toMatchObject({width:1280,height:720});
 expect(hd.windows.length).toBeGreaterThan(plan.windows.length);
 expect(()=>reverseFrameWindows(8192,8192,30,1)).toThrow();
 const fractional=reverseFrameWindows(640,360,24,5.01);
 expect(fractional[fractional.length-1]?.endTime).toBe(5.01);
});


it("renders a bounded Full HD reverse plan without silently lowering resolution or increasing the frame budget",()=>{
 const full=planReverseVideo([{...item,in:0,out:3,speed:1}],[],0,true,false,{...cfg,resolution:"1080p",fps:"30"});
 expect(full.output).toMatchObject({width:1920,height:1080});
 expect(full.count).toBe(90);
 expect(full.windows[0]?.first).toBe(0);
 expect(full.windows[full.windows.length-1]?.end).toBe(90);
 for(const w of full.windows)expect((w.end-w.first+1)*full.output.width*full.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 expect(()=>planReverseVideo([{...item,in:0,out:30.01,speed:1}],[],0,true,false,{...cfg,resolution:"1080p"})).toThrow();
 const portrait=planReverseTimeline([{...item,in:0,out:2,speed:1,track:1}],[],[],{}, {},{...cfg,resolution:"1080p",aspect:"9:16"});
 expect(portrait.output).toMatchObject({width:1080,height:1920});
 expect(portrait.windows[portrait.windows.length-1]?.end).toBe(portrait.count);
});


it("extends reverse timelines using bounded windows while rejecting excess predicted output bytes",()=>{
 for(const [resolution,duration] of [["360p",24],["720p",12],["1080p",6]] as const){
  const plan=planReverseVideo([{...item,in:0,out:duration,speed:1}],[],0,true,false,{...cfg,resolution,fps:"30"});
  expect(plan.count).toBe(duration*30);
  expect(plan.windows[plan.windows.length-1]?.end).toBe(plan.count);
  for(const w of plan.windows)expect((w.end-w.first+1)*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 }
 expect(()=>planReverseVideo([{...item,in:0,out:24,speed:1}],[],0,true,false,{...cfg,bitrate:12})).toThrow("объём файла");
 expect(()=>reverseFrameWindows(640,360,24,120.01)).toThrow();
});


it("exports forward-only timelines with real leading/interior black intervals and retains their exact audio positions",()=>{
 const a={...item,reverse:false,track:1,start:.5,in:0,out:1,speed:1};
 const b={...a,mediaId:"b",start:2};
 expect(hasVideoTimelineGap([b,a])).toBe(true);
 expect(hasVideoTimelineGap([{...a,start:0},{...b,start:1}])).toBe(false);
 expect(hasVideoTimelineGap([{...a,start:0,out:3},{...b,start:1}])).toBe(false);
 const plan=planReverseTimeline([b,a],[],[],{}, {},cfg);
 expect(plan.duration).toBe(3);
 expect(reverseTimelineSample(plan,0).gap).toBe(true);
 expect(reverseTimelineSample(plan,40).gap).toBe(true);
 expect(reverseTimelineSample(plan,48).sourceTime).toBeCloseTo(1/48);
 expect(plan.audioParts.map(x=>[x.start,!!x.reverse])).toEqual([[.5,false],[2,false]]);
 expect(()=>planReverseTimeline([{...a,start:0}],[],[],{}, {},cfg)).toThrow();
});


it("renders short intersections of two different forward or reverse layers without shifting cuts or audio",()=>{
 const a={...item,id:"a",track:1,start:0,in:0,out:1,speed:1,reverse:false};
 const b={...a,id:"b",mediaId:"b",track:2,start:.875,in:2,out:3};
 expect(hasShortVideoInterval([a,b])).toBe(true);
 expect(hasShortVideoInterval([a,{...b,start:.5}])).toBe(false);
 expect(hasShortVideoInterval([a,{...b,start:1}])).toBe(false);
 const plan=planReverseTimeline([a,b],[],[],{}, {},cfg);
 expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd,!!p.layer])).toEqual([[0,.875,false],[.875,1,true],[1,1.875,false]]);
 expect(reverseTimelineSample(plan,21).layerSourceTime).toBeCloseTo(2+1/48);
 expect(plan.audioParts.map(p=>p.start)).toEqual([0,.875]);
 const reversed=planReverseTimeline([a,{...b,reverse:true}],[],[],{}, {},cfg);
 expect(reverseTimelineSample(reversed,21).layerSourceTime).toBeCloseTo(3-1/48);
 expect(()=>planReverseTimeline([a,{...b,track:1}],[],[],{}, {},cfg)).toThrow();
 expect(()=>planReverseTimeline([a,b,{...b,id:"c",track:3}],[],[],{}, {},cfg)).toThrow();
});


it("supports exact 2K and high-rate SD/HD window plans while retaining memory and duration limits",()=>{
 const clip={...item,in:0,out:3,speed:1};
 const uhd=planReverseVideo([clip],[],0,true,false,{...cfg,resolution:"2K",fps:"30"});
 expect(uhd.output).toMatchObject({width:2560,height:1440});
 expect(uhd.count).toBe(90);
 for(const w of uhd.windows)expect((w.end-w.first+1)*uhd.output.width*uhd.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 expect(()=>planReverseVideo([{...clip,out:20.01}],[],0,true,false,{...cfg,resolution:"2K"})).toThrow();
 for(const fps of ["48","50","60"]){
  const plan=planReverseVideo([{...clip,out:6}],[],0,true,false,{...cfg,resolution:"720p",fps});
  expect(plan.count).toBe(6*Number(fps));
  expect(plan.windows[plan.windows.length-1]?.end).toBe(plan.count);
  for(const w of plan.windows)expect((w.end-w.first+1)*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
  expect(()=>planReverseVideo([{...clip,out:30.01}],[],0,true,false,{...cfg,resolution:"720p",fps})).toThrow();
  expect(planReverseVideo([clip],[],0,true,false,{...cfg,resolution:"1080p",fps}).count).toBe(3*Number(fps));
  expect(()=>planReverseVideo([{...clip,out:15.01}],[],0,true,false,{...cfg,resolution:"1080p",fps})).toThrow();
 }
 const composite=planReverseTimeline([{...clip,track:1},{...clip,track:2,mediaId:"b",reverse:false}],[],[],{v1:true,v2:true}, {},{...cfg,resolution:"2K"});
 expect(composite.parts.some(p=>!!p.layer)).toBe(true);
 expect(composite.output).toMatchObject({width:2560,height:1440});
 expect(composite.count).toBe(72);
 for(const w of composite.windows)expect((w.end-w.first+1)*composite.output.width*composite.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
});


it("preserves an audible tail with black video and titles, without extending muted clips",()=>{
 const a={...item,track:1,start:0,in:0,out:1,speed:1,reverse:false};
 const music={...a,kind:"audio" as const,mediaId:"music",track:2,start:.5,in:0,out:2,speed:1};
 const title={text:"End",x:50,y:50,size:20,color:"#ffffff",font:"Arial",bg:false,start:1.5,end:2.5};
 expect(hasAudibleVideoTail([a,music],{})).toBe(true);
 expect(hasAudibleVideoTail([a,music],{a2:true})).toBe(false);
 const plan=planReverseTimeline([a,music],[title],[],{}, {},cfg);
 expect(plan.duration).toBe(2.5);expect(plan.count).toBe(60);
 expect(reverseTimelineSample(plan,24).gap).toBe(true);
 expect(reverseTimelineSample(plan,59).gap).toBe(true);
 expect(plan.overlays).toEqual([title]);
 expect(plan.audioParts).toContainEqual({mediaId:"music",start:.5,in:0,out:2});
 const reversed=planReverseTimeline([{...a,reverse:true},music],[],[],{}, {},cfg);
 expect(reversed.duration).toBe(2.5);
 expect(()=>planReverseTimeline([a,{...music,out:121}],[],[],{}, {},cfg)).toThrow();
});


it("renders final title cards after the last video without inventing extra audio",()=>{
 const a={...item,track:1,start:0,in:0,out:1,speed:1,reverse:false};
 const title={text:"Credits",x:50,y:50,size:20,color:"#ffffff",font:"Arial",bg:false,start:1,end:3};
 expect(hasVideoTitleTail([a],[title])).toBe(true);
 expect(hasVideoTitleTail([a],[{...title,start:0,end:1}])).toBe(false);
 const plan=planReverseTimeline([a],[title],[],{v1:true},{},cfg);
 expect(plan.duration).toBe(3);expect(plan.audioParts).toEqual([]);
 expect(reverseTimelineSample(plan,24).gap).toBe(true);
 expect(reverseTimelineSample(plan,71).gap).toBe(true);
 expect(plan.overlays).toEqual([title]);
 expect(()=>planReverseTimeline([a],[{...title,end:121}],[],{}, {},cfg)).toThrow();
});


it("plans exact single-layer 4K without allocating a replacement frame or dropping source resolution",()=>{
 const clip={...item,in:0,out:1,speed:1};
 const plan=planReverseVideo([clip],[],0,true,false,{...cfg,resolution:"4K",fps:"30"});
 expect(plan.output).toMatchObject({width:3840,height:2160});
 expect(plan.sourcePixelLimit).toBe(3840*2160);
 expect(plan.count).toBe(30);
 expect(plan.windows).toHaveLength(30);
 for(const w of plan.windows)expect((w.end-w.first)*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 expect(()=>reverseFrameWindows(3840,2160,30,1)).toThrow();
 expect(()=>planReverseVideo([{...clip,out:10.01}],[],0,true,false,{...cfg,resolution:"4K"})).toThrow();
 const composite=planReverseTimeline([{...clip,track:1},{...clip,track:2,mediaId:"b",reverse:false}],[],[],{v1:true,v2:true}, {},{...cfg,resolution:"4K"});
 expect(composite.parts[0]?.layer?.segment.mediaId).toBe("b");
 expect(composite.windows.every(w=>w.end-w.first===1)).toBe(true);
 const portrait=planReverseTimeline([{...clip,track:1}],[],[],{}, {},{...cfg,resolution:"4K",aspect:"9:16"});
 expect(portrait.output).toMatchObject({width:2160,height:3840});
 expect(portrait.sourcePixelLimit).toBe(3840*2160);
});

it("exports short forward Full HD at 60 FPS via the bounded path",()=>{
 const clip={...item,track:1,in:0,out:3,speed:1,reverse:false};
 const plan=planReverseTimeline([clip],[],[],{v1:true},{},{...cfg,resolution:"1080p",fps:"60"});
 expect(plan.count).toBe(180);
 expect(plan.output).toMatchObject({width:1920,height:1080});
 expect(reverseTimelineSample(plan,0).sourceTime).toBeCloseTo(1/120);
 expect(()=>planReverseTimeline([{...clip,out:15.01}],[],[],{}, {},{...cfg,resolution:"1080p",fps:"60"})).toThrow();
});

it("keeps one decoder open across windows and releases on source switch, failure and cleanup",async()=>{
 const calls:string[]=[];
 const open=vi.fn(async(id:string)=>{calls.push("open:"+id);if(id==="bad")throw Error("bad");return id;});
 const release=vi.fn(()=>{calls.push("release");});
 const lease=createWindowSourceLease(open,release);
 expect(await lease.select("a")).toBe("a");
 expect(await lease.select("a")).toBe("a");
 expect(await lease.select("b")).toBe("b");
 await expect(lease.select("bad")).rejects.toThrow("bad");
 expect(await lease.select("a")).toBe("a");
 lease.close();lease.close();
 expect(calls).toEqual(["open:a","release","open:b","release","open:bad","release","open:a","release"]);
});
it("supports extended window plans within the unchanged frame and output budgets",()=>{
 for(const [resolution,duration] of [["360p",48],["720p",24],["1080p",12],["2K",6],["4K",3]] as const){
  const plan=planReverseVideo([{...item,in:0,out:duration,speed:1}],[],0,true,false,{...cfg,resolution,fps:"30",bitrate:1.5});
  expect(plan.count).toBe(duration*30);
  expect(plan.windows[plan.windows.length-1]?.end).toBe(plan.count);
  for(const w of plan.windows)expect((w.end-w.first+(resolution==="4K"?0:1))*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 }
});

it("routes forward color-edited Full HD and 2K timelines to bounded tiled processing",()=>{
 const clip={...item,track:1,in:0,out:2,speed:1,reverse:false,color:{brightness:20}};
 const config={...cfg,resolution:"2K",fps:"30"};
 expect(requiresWindowedColor([clip],config)).toBe(true);
 const plan=planReverseTimeline([clip],[],[],{v1:true},{},config);
 expect(plan.output).toMatchObject({width:2560,height:1440});
 expect(plan.parts[0]?.segment.color).toEqual({brightness:20});
 expect(planReverseVideo([{...clip,reverse:true}],[],0,true,false,{...cfg,resolution:"1080p",fps:"60"}).count).toBe(120);
 expect(planReverseVideo([{...clip,reverse:true}],[],0,true,false,{...cfg,resolution:"4K"}).output.width).toBe(3840);
});

it("uses one final frame readback for 4K composition, with distinct forward and reverse samples",()=>{
 const lower={...item,track:1,in:0,out:2,speed:1,reverse:false,color:{brightness:10}};
 const upper={...lower,track:2,mediaId:"b",reverse:true,color:{}};
 const config={...cfg,resolution:"4K",fps:"30"};
 expect(requiresWindowedComposite([lower,upper],config)).toBe(true);
 expect(requiresWindowedComposite([lower,{...upper,start:2}],config)).toBe(false);
 const plan=planReverseTimeline([lower,upper],[],[],{v1:true,v2:true},{},config);
 expect(plan.windows).toHaveLength(60);
 const sample=reverseTimelineSample(plan,0);
 expect(sample.sourceTime).toBeCloseTo(1/60);
 expect(sample.layerSourceTime).toBeCloseTo(2-1/60);
 expect(windowFrameStorage(true,false,true)).toEqual({restoreLower:false,capture:false});
 expect(windowFrameStorage(true,true,true)).toEqual({restoreLower:false,capture:true});
 expect(windowFrameStorage(false,false,true)).toEqual({restoreLower:false,capture:true});
 expect(windowFrameStorage(false,true,true)).toEqual({restoreLower:true,capture:true});
 const corrected=planReverseTimeline([lower,{...upper,color:{tint:10}}],[],[],{v1:true,v2:true},{},config);
 expect(corrected.parts[0]?.layer?.segment.color).toEqual({tint:10});
 expect(()=>planReverseTimeline([lower,upper,{...upper,track:3,mediaId:"c"}],[],[],{}, {},config)).toThrow();
});

it("plans longer bounded projects with exact 4K frames and a finite watchdog",()=>{
 for(const [resolution,duration] of [["360p",120],["720p",60],["1080p",30],["2K",20],["4K",10]] as const){
  const plan=planReverseVideo([{...item,in:0,out:duration,speed:1}],[],0,true,false,{...cfg,resolution,fps:"30",bitrate:1.5,audioBitrate:64});
  expect(plan.count).toBe(duration*30);
  expect(plan.windows[plan.windows.length-1]?.endTime).toBe(duration);
  expect(plan.windows.every(w=>(w.end-w.first+(resolution==="4K"?0:1))*plan.output.width*plan.output.height*4<=REVERSE_FRAME_BUDGET)).toBe(true);
 }
 expect(windowExportDeadline(6)).toBe(180000);
 expect(windowExportDeadline(120)).toBe(600000);
 expect(()=>planReverseVideo([{...item,in:0,out:120,speed:1}],[],0,true,false,{...cfg,bitrate:12})).toThrow("объём файла");
});


it("routes forward and reverse 2K at 48–60 FPS to the bounded frame path",()=>{
 const clip={...item,track:1,in:0,out:10,speed:1,reverse:false};
 for(const fps of ["48","50","60"]){
  const config={...cfg,resolution:"2K",fps,bitrate:4};
  const plan=planReverseTimeline([clip],[],[],{v1:true},{},config);
  expect(plan.output).toMatchObject({width:2560,height:1440});expect(plan.count).toBe(10*Number(fps));
  expect(reverseTimelineSample(plan,0).sourceTime).toBeCloseTo(1/(2*Number(fps)));
  expect(plan.windows.every(w=>(w.end-w.first+1)*plan.output.width*plan.output.height*4<=REVERSE_FRAME_BUDGET)).toBe(true);
  expect(planReverseVideo([{...clip,reverse:true}],[],0,true,false,config).count).toBe(plan.count);
  expect(()=>planReverseVideo([{...clip,reverse:true,out:10.01}],[],0,true,false,config)).toThrow();
 }
});

it("routes only overlapping large originals to bounded 2K composition and retains ordinary longer Full HD export",async()=>{
 const lower={...item,track:1,in:0,out:2,speed:1,reverse:false};
 const upper={...lower,track:2,mediaId:"b"};
 const config={...cfg,resolution:"2K",fps:"30"};
 const signal=new AbortController().signal;
 const inspect=vi.fn(async(id:string)=>id==="a"?{width:1920,height:1080}:{width:2560,height:1440});
 expect(await needsWindowed2kSources([lower,upper],config,inspect,signal)).toBe(true);
 expect(inspect.mock.calls).toEqual([["a"],["b"]]);
 const plan=planReverseTimeline([lower,upper],[],[],{v1:true,v2:true},{},config,true);
 expect(plan.sourcePixelLimit).toBe(2560*1440);
 expect(plan.parts[0]?.layer?.segment.mediaId).toBe("b");
 expect(plan.windows.every(w=>(w.end-w.first+1)*plan.output.width*plan.output.height*4<=REVERSE_FRAME_BUDGET)).toBe(true);
 expect(await needsWindowed2kSources([lower,{...upper,start:2}],config,inspect,signal)).toBe(false);
 expect(await needsWindowed2kSources([lower,upper],config,async()=>({width:1920,height:1080}),signal)).toBe(false);
 expect(()=>planReverseTimeline([{...lower,out:21},{...upper,out:21}],[],[],{v1:true,v2:true},{},config,true)).toThrow();
 const controller=new AbortController();controller.abort();
 await expect(needsWindowed2kSources([lower,upper],config,inspect,controller.signal)).rejects.toThrow("отменён");
});

it("exports valid sub-quarter-second cuts in 2K and 4K without changing the continuous path or frame budgets",()=>{
 const a={...item,id:"a",track:1,start:0,in:0,out:.21875,speed:1,reverse:false};
 const b={...a,id:"b",mediaId:"b",start:.21875,in:1,out:2};
 expect(hasShortVideoInterval([a,b])).toBe(true);
 expect(hasShortVideoInterval([b])).toBe(false);
 expect(()=>planSequentialVideoRender([a,b],[],[],{},{})).toThrow();
 for(const resolution of ["2K","4K"]){
  const plan=planReverseTimeline([a,b],[],[],{}, {},{...cfg,resolution});
  expect(plan.output.width).toBe(resolution==="2K"?2560:3840);
  expect(plan.duration).toBe(1.21875);
  expect(plan.parts.map(p=>[p.timelineStart,p.timelineEnd])).toEqual([[0,.21875],[.21875,1.21875]]);
  expect(reverseTimelineSample(plan,4).part.segment.mediaId).toBe("a");
  expect(reverseTimelineSample(plan,5).part.segment.mediaId).toBe("b");
  expect(plan.audioParts.map(p=>[p.mediaId,p.start,p.in,p.out])).toEqual([["a",0,0,.21875],["b",.21875,1,2]]);
  for(const w of plan.windows)expect((w.end-w.first+(resolution==="4K"?0:1))*plan.output.width*plan.output.height*4).toBeLessThanOrEqual(REVERSE_FRAME_BUDGET);
 }
 expect(()=>planReverseTimeline([{...a,out:.1},b],[],[],{}, {},cfg)).toThrow();
});

it("renders an individually valid short clip with independent audio or disabled original audio in the bounded path",()=>{
 const a={...item,id:"a",track:1,start:0,in:0,out:.21875,speed:1,reverse:false};
 const music={...a,id:"m",mediaId:"music",kind:"audio" as const,in:0,out:.21875};
 expect(hasShortVideoInterval([a])).toBe(true);
 const plan=planReverseTimeline([a,music],[],[],{v1:true},{},cfg);
 expect(plan.duration).toBe(.21875);
 expect(plan.audioParts).toEqual([{mediaId:"music",start:0,in:0,out:.21875}]);
 expect(plan.part.muteSource).toBe(true);
 const hidden=planReverseTimeline([a],[],[],{}, {v1:true},cfg);
 expect(hidden.part.hideSource).toBe(true);
 expect(hidden.audioParts[0]?.mediaId).toBe("a");
});

it("shares bounded PCM preparation across tiny 4K windows without moving frame boundaries",()=>{
 const windows=reverseFrameWindows(3840,2160,30,2.05,false);
 const budget=24*1024*1024;
 expect(windowAudioBatchEnd(windows,0,budget,3)).toBe(30);
 expect(windowAudioBatchEnd(windows,30,budget,3)).toBe(60);
 expect(windowAudioBatchEnd(windows,60,budget,3)).toBe(windows.length);
 expect(windowAudioBatchEnd(windows,0,1,3)).toBe(1);
 expect(windowAudioBatchEnd(windows,0,budget,0)).toBe(1);
 const chosen=windowAudioBatchEnd(windows,0,budget,3);
 expect(windows[chosen-1]?.endTime).toBe(1);
 expect(windows[chosen]?.startTime).toBe(1);
});

it("recovers an audible later video source with missing stored duration from the actual decoder",async()=>{
 const inspect=vi.fn(async()=>12.5);
 expect(await resolveWindowAudioDuration(0,undefined,true,inspect)).toBe(12.5);
 expect(inspect).toHaveBeenCalledTimes(1);
 expect(await resolveWindowAudioDuration(8,12.5,true,inspect)).toBe(12.5);
 expect(await resolveWindowAudioDuration(8,undefined,true,inspect)).toBe(8);
 expect(inspect).toHaveBeenCalledTimes(1);
 await expect(resolveWindowAudioDuration(0,undefined,false,inspect)).rejects.toThrow("не подтверждена");
 await expect(resolveWindowAudioDuration(0,undefined,true,async()=>Infinity)).rejects.toThrow("не подтверждена");
});


it("batches only the intersecting audio ranges rather than charging the entire playlist for every 4K frame",()=>{
 const windows=reverseFrameWindows(3840,2160,30,10,false);
 const playlist=Array.from({length:20},(_,i)=>({mediaId:"a"+i,start:i*.5,in:0,out:.5}));
 const budget=4*1024*1024;
 expect(windowAudioBatchEnd(windows,0,budget,playlist)).toBe(30);
 expect(windowAudioBatchEnd(windows,30,budget,playlist)).toBe(60);
 expect(windowAudioBatchEnd(windows,0,budget,playlist.length)).toBeLessThan(30);
 const overlap=Array.from({length:3},(_,i)=>({mediaId:"b"+i,start:0,in:0,out:4,speed:4}));
 expect(windowAudioBatchEnd(windows,0,budget,overlap)).toBeLessThan(30);
 expect(windowAudioBatchEnd(windows,0,0,[{mediaId:"later",start:5,in:0,out:1}])).toBe(30);
});


it("groups small 4K windows using the actual WAV format without increasing PCM budget",()=>{
 const windows=reverseFrameWindows(3840,2160,30,2,false);
 const part={mediaId:"mono",start:0,in:0,out:2};
 const budget=512*1024;
 const conservative=windowAudioBatchEnd(windows,0,budget,[part]);
 const actual=windowAudioBatchEnd(windows,0,budget,[part],(a,b)=>Math.ceil((b-a)*8000)*4+262144);
 expect(conservative).toBeLessThan(30);
 expect(actual).toBe(30);
 expect(windowAudioBatchEnd(windows,30,budget,[part],(a,b)=>Math.ceil((b-a)*8000)*4+262144)).toBe(60);
});


it("routes audible forward speed edits to the existing bounded PCM renderer when media pitch support is unavailable",()=>{
 const clip={...item,reverse:false,track:1};
 const supports=vi.fn(()=>false);
 expect(requiresWindowedPitch([clip],{},supports)).toBe(true);
 expect(requiresWindowedPitch([clip],{},()=>true)).toBe(false);
 expect(requiresWindowedPitch([clip],{v1:true},supports)).toBe(false);
 expect(requiresWindowedPitch([{...clip,speed:1}],{},supports)).toBe(false);
 const detached={...clip,kind:"audio" as const,track:1};
 expect(requiresWindowedPitch([clip,detached],{},supports)).toBe(false);
 expect(supports).toHaveBeenCalledTimes(1);
 const plan=planReverseTimeline([clip],[],[],{}, {},cfg,false,true);
 expect(plan.duration).toBe(1);
 expect(plan.audioParts).toEqual([{mediaId:"a",start:0,in:2,out:4,speed:2}]);
 expect(plan.part.segment.reverse).toBe(false);
 expect(()=>planReverseTimeline([clip],[],[],{}, {},cfg)).toThrow();
 expect(()=>planReverseTimeline([{...clip,out:65,speed:.5}],[],[],{}, {},cfg,false,true)).toThrow();
});
