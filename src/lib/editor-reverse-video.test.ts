import {it,expect} from "vitest";
import {planReverseVideo,reverseVideoSampleTime,REVERSE_FRAME_BUDGET} from "./editor-reverse-video";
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
 expect(()=>planReverseVideo([item],[],0,false,false,{...cfg,resolution:"720p"})).toThrow();
 expect(()=>planReverseVideo([{...item,speed:.5}],[],0,false,false,cfg)).toThrow();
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
