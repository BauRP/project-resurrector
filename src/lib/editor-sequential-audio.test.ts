import {it,expect,vi} from "vitest";
import {planSequentialAudio,sequentialAudioSlice,scheduleSequentialAudio,stopSequentialAudio} from "./editor-sequential-audio";
const clip={mediaId:"music",kind:"audio" as const,track:1,start:2,in:5,out:9,speed:1,reverse:false};
it("preserves actual trim, starts only intersecting audio, and rejects an unsupported edit",()=>{
 const part=planSequentialAudio([clip],{},10)[0]!;
 expect(sequentialAudioSlice(part,0,3)).toEqual({offset:5,delay:2,duration:1});
 expect(sequentialAudioSlice(part,3,8)).toEqual({offset:6,delay:0,duration:3});
 expect(sequentialAudioSlice(part,6,8)).toBeNull();
 expect(planSequentialAudio([clip],{a1:true},10)).toEqual([]);
 expect(()=>planSequentialAudio([{...clip,speed:2}],{},10)).toThrow();
 expect(()=>planSequentialAudio([{...clip,reverse:true}],{},10)).toThrow();
 expect(()=>planSequentialAudio([clip],{},5)).toThrow();
});
it("schedules real buffer sources only for the current video part and disconnects on switch",()=>{
 const node={buffer:null,start:vi.fn(),stop:vi.fn(),connect:vi.fn(),disconnect:vi.fn()};
 const ctx={currentTime:20,createBufferSource:vi.fn(()=>node)};
 const destination={} as AudioNode,buffer={} as AudioBuffer;
 const part=planSequentialAudio([clip],{},10)[0]!;
 const nodes=scheduleSequentialAudio([{part,buffer}],ctx as unknown as AudioContext,destination,0,3);
 expect(node.start).toHaveBeenCalledWith(22,5,1);
 expect(node.connect).toHaveBeenCalledWith(destination);
 stopSequentialAudio(nodes);expect(node.stop).toHaveBeenCalled();expect(node.disconnect).toHaveBeenCalled();
});

it("supports eight separate consecutive audio clips but bounds simultaneous overlap",()=>{
 const clips=Array.from({length:8},(_,i)=>({...clip,mediaId:"same",start:i,in:0,out:1}));
 expect(planSequentialAudio(clips,{},8)).toHaveLength(8);
 expect(()=>planSequentialAudio([...clips,{...clip,start:8,in:0,out:1}],{},9)).toThrow();
 expect(planSequentialAudio(clips.slice(0,3).map(c=>({...c,start:0})),{},8)).toHaveLength(3);
 expect(()=>planSequentialAudio(clips.slice(0,4).map(c=>({...c,start:0})),{},8)).toThrow();
 expect(planSequentialAudio(clips.slice(0,4).map((c,i)=>({...c,start:0,track:i===3?2:1})),{a2:true},8)).toHaveLength(3);
});
