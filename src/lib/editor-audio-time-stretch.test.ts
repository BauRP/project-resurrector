import {it,expect,vi} from "vitest";
import {stretchEditorAudio,stretchedAudioLength} from "./editor-audio-time-stretch";
function buffer(channels:number,length:number,rate:number):AudioBuffer{
 const data=Array.from({length:channels},()=>new Float32Array(length));
 return {length,numberOfChannels:channels,sampleRate:rate,duration:length/rate,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
}
it("changes duration without simply changing the pitch of a real stereo tone",async()=>{
 const rate=16000,source=buffer(2,rate*2,rate),left=source.getChannelData(0),right=source.getChannelData(1);
 for(let i=0;i<left.length;i++){left[i]=Math.sin(2*Math.PI*440*i/rate);right[i]=-left[i]!;}
 const audio={createBuffer:buffer},yieldWork=vi.fn(async()=>{});
 for(const speed of [.5,2]){
  const result=await stretchEditorAudio(audio,source,.25,1,speed,2*1024*1024,yieldWork);
  expect(result.length).toBe(rate/speed);
  const data=result.getChannelData(0),other=result.getChannelData(1);
  let crossings=0;
  for(let i=1;i<data.length;i++){
   if(data[i-1]!<=0&&data[i]!>0)crossings++;
   expect(Math.abs(data[i]!+other[i]!)).toBeLessThan(.00001);
  }
  expect(crossings/result.duration).toBeGreaterThan(400);
  expect(crossings/result.duration).toBeLessThan(480);
 }
 expect(left[1]).toBeCloseTo(Math.sin(2*Math.PI*440/rate));
 expect(yieldWork).toHaveBeenCalled();
});
it("rejects excess memory and stops the actual stretch when a guarded yield cancels",async()=>{
 const source=buffer(1,16000,16000),createBuffer=vi.fn(buffer);
 await expect(stretchEditorAudio({createBuffer},source,0,1,.25,64,async()=>{})).rejects.toThrow();
 expect(createBuffer).not.toHaveBeenCalled();
 await expect(stretchEditorAudio({createBuffer},source,0,1,.5,1024*1024,async()=>{throw Error("cancelled");})).rejects.toThrow("cancelled");
 expect(()=>stretchedAudioLength(1,16000,0)).toThrow();
});
