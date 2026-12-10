import {recoverSequentialAudioSource,createSequentialAudioSourceCache,windowedPcmIntervalBytes,shouldCompactSequentialSource,type WindowedWavSource} from "./editor-sequential-audio";
import {it,expect,vi} from "vitest";
import {planSequentialAudio,sequentialAudioSlice,scheduleSequentialAudio,stopSequentialAudio,reverseSequentialAudioBuffer,reverseAudioTrimWindow,prepareSequentialAudio,parsePcmWavHeader,readPcmWavTrim,preservePreparedAudioPitch,fullTimelineStreamingAudio,mixedTimelineStreamingAudio,fullTimelineStreamingAudioParts,cutAlignedStreamingAudioParts,streamingAudioCoversInterval,windowedWavPart,prepareWindowedWavSources,readWindowedWavAudio,preparedAudioBytes,streamingAudioInSync,streamingAudioCutComplete,shouldStreamSequentialAudio,nativeWindowedAudioFallbackAllowed,streamingAudioSourceTime} from "./editor-sequential-audio";
const clip={mediaId:"music",kind:"audio" as const,track:1,start:2,in:5,out:9,speed:1,reverse:false};
it("preserves actual trim, starts only intersecting audio, and rejects an unsupported edit",()=>{
 const part=planSequentialAudio([clip],{},10)[0]!;
 expect(sequentialAudioSlice(part,0,3)).toEqual({offset:5,delay:2,duration:1});
 expect(sequentialAudioSlice(part,3,8)).toEqual({offset:6,delay:0,duration:3});
 expect(sequentialAudioSlice(part,6,8)).toBeNull();
 expect(planSequentialAudio([clip],{a1:true},10)).toEqual([]);
 expect(planSequentialAudio([{...clip,speed:2}],{},10)[0]?.speed).toBe(2);
 expect(()=>planSequentialAudio([{...clip,speed:0}],{},10)).toThrow();
 expect(()=>planSequentialAudio([{...clip,speed:Infinity}],{},10)).toThrow();
 expect(planSequentialAudio([{...clip,reverse:true}],{},10)[0]?.reverse).toBe(true);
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

it("supports sixteen separate consecutive audio clips but bounds simultaneous overlap",()=>{
 const clips=Array.from({length:16},(_,i)=>({...clip,mediaId:"same",start:i,in:0,out:1}));
 expect(planSequentialAudio(clips,{},16)).toHaveLength(16);
 expect(()=>planSequentialAudio([...clips,{...clip,start:16,in:0,out:1}],{},17)).toThrow();
 expect(planSequentialAudio(clips.slice(0,3).map(c=>({...c,start:0})),{},8)).toHaveLength(3);
 expect(()=>planSequentialAudio(clips.slice(0,4).map(c=>({...c,start:0})),{},8)).toThrow();
 expect(planSequentialAudio(clips.slice(0,4).map((c,i)=>({...c,start:0,track:i===3?2:1})),{a2:true},8)).toHaveLength(3);
});

it("maps changed speed across clip boundaries to source offsets, source duration and real playback rate",()=>{
 const fast=planSequentialAudio([{...clip,speed:2}],{},10)[0]!;
 expect(sequentialAudioSlice(fast,0,3)).toEqual({offset:5,delay:2,duration:2});
 expect(sequentialAudioSlice(fast,3,7)).toEqual({offset:7,delay:0,duration:2});
 expect(sequentialAudioSlice(fast,4,7)).toBeNull();
 const slow=planSequentialAudio([{...clip,speed:.5}],{},10)[0]!;
 expect(sequentialAudioSlice(slow,4,6)).toEqual({offset:6,delay:0,duration:1});
 const node={buffer:null,playbackRate:{value:1},start:vi.fn(),stop:vi.fn(),connect:vi.fn(),disconnect:vi.fn()};
 const ctx={currentTime:20,createBufferSource:()=>node} as unknown as AudioContext;
 scheduleSequentialAudio([{part:fast,buffer:{} as AudioBuffer}],ctx,{} as AudioNode,3,4);
 expect(node.playbackRate.value).toBe(2);
 expect(node.start).toHaveBeenCalledWith(20,7,2);
 expect(()=>planSequentialAudio([{...clip,speed:.5}],{},9)).toThrow();
});
it("counts concurrent tracks by their speed-adjusted timeline ends",()=>{
 const first=Array.from({length:3},(_,i)=>({...clip,mediaId:String(i),start:0,in:0,out:4,speed:2}));
 const next={...clip,start:2,in:0,out:2};
 expect(planSequentialAudio([...first,next],{},4)).toHaveLength(4);
 expect(()=>planSequentialAudio([...first,{...next,start:1.9}],{},4)).toThrow();
});

it("reverses actual PCM channels without modifying the original and maps trimmed reverse playback",()=>{
 const left=new Float32Array([.25,.5,.75]),right=new Float32Array([1,0,-1]);
 const out=[new Float32Array(3),new Float32Array(3)];
 const source={numberOfChannels:2,length:3,sampleRate:48000,getChannelData:(c:number)=>[left,right][c]!} as AudioBuffer;
 const dest={getChannelData:(c:number)=>out[c]!} as AudioBuffer;
 const ctx={createBuffer:vi.fn(()=>dest)} as unknown as AudioContext;
 expect(reverseSequentialAudioBuffer(ctx,source)).toBe(dest);
 expect([...out[0]!]).toEqual([.75,.5,.25]);expect([...out[1]!]).toEqual([-1,0,1]);
 expect([...left]).toEqual([.25,.5,.75]);
 const part=planSequentialAudio([{...clip,reverse:true,speed:2}],{},10)[0]!;
 expect(sequentialAudioSlice(part,2,3,12)).toEqual({offset:3,delay:0,duration:2});
 expect(sequentialAudioSlice(part,3,4,12)).toEqual({offset:5,delay:0,duration:2});
 expect(()=>sequentialAudioSlice(part,2,3)).toThrow();
});


it("reverses only the trimmed PCM range, retains fractional offsets and avoids duplicating a long source",()=>{
 const original=new Float32Array([0,1,2,3,4,5,6,7,8,9]);
 const source={numberOfChannels:1,length:10,sampleRate:10,getChannelData:()=>original} as unknown as AudioBuffer;
 const dest=new Float32Array(5);
 const createBuffer=vi.fn(()=>({getChannelData:()=>dest} as unknown as AudioBuffer));
 const audio={createBuffer} as unknown as AudioContext;
 const part={mediaId:"clip",start:2,in:.21,out:.69,speed:2,reverse:true};
 const trim=reverseAudioTrimWindow(part,source);
 expect([trim.first,trim.end]).toEqual([2,7]);
 reverseSequentialAudioBuffer(audio,source,trim.first,trim.end);
 expect(createBuffer).toHaveBeenCalledWith(1,5,10);
 expect([...dest]).toEqual([6,5,4,3,2]);
 expect([...original]).toEqual([0,1,2,3,4,5,6,7,8,9]);
 const slice=sequentialAudioSlice(trim.part,2,2.1,.5)!;
 expect(slice.offset).toBeCloseTo(.01);
 expect(slice.duration).toBeCloseTo(.2);
 expect(()=>reverseAudioTrimWindow({...part,out:2},source)).toThrow();
});

it("schedules audio against the same explicit clock anchor as the video window",()=>{
 const node={buffer:null,start:vi.fn(),stop:vi.fn(),connect:vi.fn(),disconnect:vi.fn()};
 const ctx={currentTime:20.02,createBufferSource:()=>node} as unknown as AudioContext;
 const part=planSequentialAudio([clip],{},10)[0]!;
 scheduleSequentialAudio([{part,buffer:{} as AudioBuffer}],ctx,{} as AudioNode,0,3,20);
 expect(node.start).toHaveBeenCalledWith(22,5,1);
});

it("releases reverse-only full PCM sources after trimming and preserves timeline order",async()=>{
 const n=2_000_000;
 const sourceData=new Float32Array(n);
 const buffer={length:n,numberOfChannels:2,sampleRate:48000,duration:n/48000,getChannelData:()=>sourceData} as unknown as AudioBuffer;
 const decodeAudioData=vi.fn(async()=>buffer);
 const createBuffer=vi.fn((channels:number,length:number,rate:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {length,numberOfChannels:channels,sampleRate:rate,duration:length/rate,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 });
 const ctx={sampleRate:48000,decodeAudioData,createBuffer} as unknown as AudioContext;
 const parts=[{mediaId:"a",start:0,in:0,out:1,reverse:true},{mediaId:"b",start:1,in:0,out:1,reverse:true},{mediaId:"a",start:2,in:0,out:1,reverse:true}];
 const load=vi.fn(async()=>({blob:new Blob([new Uint8Array(1024)],{type:"audio/wav"}),duration:n/48000}));
 const prepared=await prepareSequentialAudio(parts,load,ctx,async task=>task);
 expect(prepared.map(p=>p.part.mediaId)).toEqual(["a","b","a"]);
 expect(load).toHaveBeenCalledTimes(2);expect(decodeAudioData).toHaveBeenCalledTimes(2);expect(createBuffer).toHaveBeenCalledTimes(2);
 expect(prepared[0]?.buffer).toBe(prepared[2]?.buffer);
 expect(prepared.every(p=>p.buffer.length===48000)).toBe(true);
});

it("compacts short forward and reverse trims of large sources with exact sample direction and offsets",async()=>{
 const length=2_000_000,rate=48000,pcm=new Float32Array(length);
 pcm[48000]=.25;pcm[95999]=.75;
 const source={length,numberOfChannels:2,sampleRate:rate,duration:length/rate,getChannelData:()=>pcm} as unknown as AudioBuffer;
 const createBuffer=vi.fn((channels:number,n:number,r:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(n));
  return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 });
 const ctx={sampleRate:rate,decodeAudioData:vi.fn(async()=>source),createBuffer} as unknown as AudioContext;
 const parts=[{mediaId:"a",start:0,in:1,out:2},{mediaId:"b",start:1,in:1,out:2},{mediaId:"a",start:2,in:1,out:2,reverse:true}];
 const result=await prepareSequentialAudio(parts,async()=>({blob:new Blob([new Uint8Array(1024)],{type:"audio/wav"}),duration:length/rate}),ctx,async task=>task);
 expect(result.map(p=>p.part.start)).toEqual([0,1,2]);
 expect(result.map(p=>p.buffer.length)).toEqual([48000,48000,48000]);
 expect(result[0]!.buffer.getChannelData(0)[0]).toBe(.25);
 expect(result[2]!.buffer.getChannelData(0)[0]).toBe(.75);
 expect(result[0]!.part.in).toBe(0);
 expect(result[0]!.part.out).toBe(1);
 expect(pcm[48000]).toBe(.25);
});

it("reads only selected PCM16 WAV samples in both directions, preserving stereo and trim",async()=>{
 const bytes=new ArrayBuffer(44+16),v=new DataView(bytes);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");
 v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);v.setUint32(24,48000,true);
 v.setUint32(28,192000,true);v.setUint16(32,4,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,16,true);
 [0,0,8192,-8192,16384,-16384,0,0].forEach((n,i)=>v.setInt16(44+i*2,n,true));
 const wav=parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)!;
 expect(wav).toEqual({offset:44,frames:4,channels:2,rate:48000,block:4});
 expect(parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength-1)).toBeNull();
 const ctx={createBuffer:(channels:number,n:number,r:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(n));
  return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 }} as unknown as AudioContext;
 const part={mediaId:"wav",start:1,in:1/48000,out:3/48000};
 const blob=new Blob([bytes],{type:"audio/wav"});
 const forward=await readPcmWavTrim(blob,wav,part,ctx,1024,async task=>task);
 const reverse=await readPcmWavTrim(blob,wav,{...part,reverse:true},ctx,1024,async task=>task);
 expect([...forward.buffer.getChannelData(0)]).toEqual([.25,.5]);
 expect([...reverse.buffer.getChannelData(1)]).toEqual([-.5,-.25]);
 expect(forward.part.in).toBe(0);
 expect(forward.part.start).toBe(1);
 await expect(readPcmWavTrim(blob,wav,part,ctx,23,async task=>task)).rejects.toThrow();
 v.setUint16(20,3,true);
 expect(parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)).toBeNull();
});

it("prepares changed-speed PCM at normal playback rate with the original timeline position",async()=>{
 const rate=16000,length=rate*2;
 const make=(channels:number,n:number,r:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(n));
  return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 };
 const original=make(1,length,rate);
 for(let i=0;i<length;i++)original.getChannelData(0)[i]=Math.sin(i*2*Math.PI*440/rate);
 const audio={createBuffer:make} as unknown as AudioContext;
 const part={mediaId:"tone",start:5,in:.25,out:1.25,speed:2};
 const result=await preservePreparedAudioPitch([{part,buffer:original}],audio,async task=>task);
 expect(result[0]!.part).toEqual({mediaId:"tone",start:5,in:0,out:.5});
 expect(result[0]!.buffer.length).toBe(8000);
 expect(sequentialAudioSlice(result[0]!.part,5.25,5.5,result[0]!.buffer.duration)).toEqual({offset:.25,delay:0,duration:.25});
 expect(original.length).toBe(length);
});
it("reads a large WAV trim in bounded chunks and reverses across chunk boundaries",async()=>{
 const count=140000,bytes=new ArrayBuffer(44+count*2),v=new DataView(bytes);
 v.setInt16(44,8192,true);v.setInt16(44+(count-1)*2,-16384,true);
 const blob=new Blob([bytes],{type:"audio/wav"});
 const slice=vi.spyOn(blob,"slice");
 const make=(channels:number,n:number,r:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(n));
  return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 };
 const audio={createBuffer:make} as unknown as AudioContext;
 const result=await readPcmWavTrim(blob,{offset:44,frames:count,channels:1,rate:48000,block:2},{mediaId:"long",start:0,in:0,out:count/48000,reverse:true},audio,count*4+262144,async task=>task);
 expect(slice).toHaveBeenCalledTimes(2);
 expect(result.buffer.getChannelData(0)[0]).toBe(-.5);
 expect(result.buffer.getChannelData(0)[count-1]).toBe(.25);
});


it("reads bounded 8, 24 and 32 bit integer WAV trims without changing source samples",async()=>{
 const make=(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const audio={createBuffer:make} as unknown as AudioContext;
 for(const bits of [8,24,32] as const){
  const block=bits/8,bytes=new ArrayBuffer(44+2*block),v=new DataView(bytes);
  const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
  tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,96000,true);v.setUint32(28,96000*block,true);v.setUint16(32,block,true);v.setUint16(34,bits,true);tag(36,"data");v.setUint32(40,2*block,true);
  if(bits===8){v.setUint8(44,64);v.setUint8(45,192);}else if(bits===24){v.setUint8(46,192);v.setUint8(49,64);}else{v.setInt32(44,-1073741824,true);v.setInt32(48,1073741824,true);}
  const wav=parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)!;expect(wav.bits).toBe(bits);
  const blob=new Blob([bytes],{type:"audio/wav"}),part={mediaId:"pcm",start:2,in:0,out:2/96000,reverse:true};
  const result=await readPcmWavTrim(blob,wav,part,audio,100,async task=>task);
  expect([...result.buffer.getChannelData(0)]).toEqual([.5,-.5]);expect(result.part.start).toBe(2);
  // IEEE float32 is now supported; float8/24 and compressed A-law are not.
  v.setUint16(20,3,true);
  if(bits===32)expect(parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)).toMatchObject({floating:true,bits:32});
  else expect(parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)).toBeNull();
  v.setUint16(20,6,true);expect(parsePcmWavHeader(bytes.slice(0,44),bytes.byteLength)).toBeNull();
 }
});
it("reuses identical pitch-preserved PCM while keeping separate timeline positions",async()=>{
 const make=vi.fn((channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;});
 const original=make(1,16000,16000);make.mockClear();
 const part={mediaId:"tone",start:1,in:0,out:.5,speed:2};
 const result=await preservePreparedAudioPitch([{part,buffer:original},{part:{...part,start:3},buffer:original},{part:{...part,start:4,in:.25,out:.75},buffer:original}],{createBuffer:make} as unknown as AudioContext,async task=>task);
 expect(make).toHaveBeenCalledTimes(2);expect(result[0]!.buffer).toBe(result[1]!.buffer);expect(result[2]!.buffer).not.toBe(result[0]!.buffer);expect(result.map(r=>r.part.start)).toEqual([1,3,4]);
});


it("selects only a complete forward compressed soundtrack for bounded streaming and maps speed-adjusted trims",()=>{
 const part={mediaId:"music",start:0,in:30,out:90,speed:2};
 expect(fullTimelineStreamingAudio([part],30)).toBe(part);
 expect(fullTimelineStreamingAudio([{...part,reverse:true}],30)).toBeNull();
 expect(fullTimelineStreamingAudio([{...part,start:1}],30)).toBeNull();
 expect(fullTimelineStreamingAudio([part,part],30)).toBeNull();
 expect(fullTimelineStreamingAudio([part],31)).toBeNull();
 expect(streamingAudioSourceTime(part,10)).toBe(50);expect(streamingAudioSourceTime(part,40)).toBe(90);
 const blob=new Blob(["audio"],{type:"audio/mpeg"});
 expect(shouldStreamSequentialAudio({blob,duration:600},48000)).toBe(true);
 expect(shouldStreamSequentialAudio({blob,duration:2},48000)).toBe(false);
 expect(shouldStreamSequentialAudio({blob:new Blob(["wav"],{type:"audio/wav"}),duration:600},48000)).toBe(false);
});


it("streams one full forward soundtrack alongside independently scheduled short audio",()=>{
 const full={mediaId:"music",start:0,in:40,out:100,speed:2},short={mediaId:"voice",start:3,in:0,out:2};
 expect(mixedTimelineStreamingAudio([short,full],30)).toBe(full);
 expect(mixedTimelineStreamingAudio([full,{...full,mediaId:"other"}],30)).toBeNull();
 expect(mixedTimelineStreamingAudio([short,{...full,reverse:true}],30)).toBeNull();
});
it("reads real IEEE float WAV and extensible float samples in reverse without a whole-file decode",async()=>{
 const make=(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const audio={createBuffer:make} as unknown as AudioContext;
 for(const extensible of [false,true])for(const bits of [32,64]){
  const offset=extensible?68:44,block=bits/8,bytes=new ArrayBuffer(offset+2*block),v=new DataView(bytes);
  const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
  tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,extensible?40:16,true);v.setUint16(20,extensible?0xfffe:3,true);v.setUint16(22,1,true);v.setUint32(24,48000,true);v.setUint32(28,48000*block,true);v.setUint16(32,block,true);v.setUint16(34,bits,true);
  if(extensible){v.setUint16(36,22,true);v.setUint16(38,bits,true);v.setUint32(40,4,true);v.setUint32(44,3,true);new Uint8Array(bytes,48,12).set([0,0,16,0,128,0,0,170,0,56,155,113]);}
  tag(offset-8,"data");v.setUint32(offset-4,block*2,true);
  if(bits===32){v.setFloat32(offset,-.25,true);v.setFloat32(offset+block,.75,true);}else{v.setFloat64(offset,-.25,true);v.setFloat64(offset+block,.75,true);}
  const wav=parsePcmWavHeader(bytes.slice(0,offset),bytes.byteLength)!;expect(wav.floating).toBe(true);
  const part={mediaId:"float",start:0,in:0,out:2/48000,reverse:true};
  const result=await readPcmWavTrim(new Blob([bytes]),wav,part,audio,128,async task=>task);
  expect([...result.buffer.getChannelData(0)]).toEqual([.75,-.25]);
  if(bits===32)v.setFloat32(offset,NaN,true);else v.setFloat64(offset,Infinity,true);
  await expect(readPcmWavTrim(new Blob([bytes]),wav,part,audio,128,async task=>task)).rejects.toThrow();
  if(extensible){v.setUint16(36,23,true);expect(parsePcmWavHeader(bytes.slice(0,offset),bytes.byteLength)).toBeNull();v.setUint16(36,22,true);v.setUint8(59,0);expect(parsePcmWavHeader(bytes.slice(0,offset),bytes.byteLength)).toBeNull();}
 }
});

it("selects three full streaming tracks with independent trims, tempo and end-of-file guards",()=>{
 const a={mediaId:"a",start:0,in:40,out:100,speed:2},b={mediaId:"b",start:0,in:5,out:35},c={mediaId:"a",start:0,in:0,out:15,speed:.5};
 expect(fullTimelineStreamingAudioParts([a,b,c,{...a,reverse:true}],30)).toEqual([a,b,c]);
 expect(()=>fullTimelineStreamingAudioParts([a,b,c,{...b,mediaId:"d"}],30)).toThrow();
 expect(streamingAudioInSync(a,10,60,false)).toBe(true);expect(streamingAudioInSync(b,10,15,false)).toBe(true);expect(streamingAudioInSync(c,10,5,false)).toBe(true);
 expect(streamingAudioInSync(c,10,5.2,false)).toBe(false);expect(streamingAudioInSync(a,10,60,true)).toBe(false);
 expect(streamingAudioInSync(a,30,100,true)).toBe(true);expect(streamingAudioInSync(b,10,NaN,false)).toBe(false);
});

it("streams forward tracks only across exact existing cut boundaries",()=>{
 const a={mediaId:"a",start:2,in:30,out:38,speed:2},b={...a,start:3},c={...a,reverse:true},d={...a,start:0,out:50};
 expect(cutAlignedStreamingAudioParts([a,b,c,d],10,[0,2,4,6,10])).toEqual([d,a]);
 expect(streamingAudioCoversInterval(a,0,2)).toBe(false);expect(streamingAudioCoversInterval(a,2,4)).toBe(true);expect(streamingAudioCoversInterval(a,4,6)).toBe(true);expect(streamingAudioCoversInterval(a,6,10)).toBe(false);
});
it("reads actual forward and reverse WAV windows in source order without decoding the whole track",async()=>{
 const rate=8000,frames=rate*10,bytes=new ArrayBuffer(44+frames*2),v=new DataView(bytes);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,frames*2,true);
 for(let i=0;i<frames;i++)v.setInt16(44+2*i,Math.floor(i/rate)*2048,true);
 const blob=new Blob([bytes],{type:"audio/wav"}),forward={mediaId:"wav",start:1,in:1,out:9},reverse={...forward,reverse:true};
 const load=vi.fn(async()=>({blob,duration:10})),guard=async<T>(task:Promise<T>)=>task;
 const sources=await prepareWindowedWavSources([forward,reverse,{...forward,speed:2}],load,guard);
 expect(load).toHaveBeenCalledTimes(1);expect(sources.windowed).toHaveLength(3);expect(sources.remaining).toHaveLength(0);
 expect(windowedWavPart(reverse,1,2)).toEqual({...reverse,in:8,out:9});expect(windowedWavPart(reverse,2,3)).toEqual({...reverse,start:2,in:7,out:8});expect(windowedWavPart(reverse,0,1)).toBeNull();
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const first=await readWindowedWavAudio(sources.windowed.slice(0,2),1,2,audio,128000,guard);
 expect(first.map(x=>x.buffer.getChannelData(0)[0])).toEqual([1/16,8/16]);expect(preparedAudioBytes(first)).toBe(64000);
 const second=await readWindowedWavAudio(sources.windowed.slice(0,2),2,3,audio,128000,guard);
 expect(second.map(x=>x.buffer.getChannelData(0)[0])).toEqual([2/16,7/16]);
 await expect(readWindowedWavAudio(sources.windowed,1,2,audio,100,guard)).rejects.toThrow();
});

it("stretches bounded WAV source ranges at four tempos in both directions without changing output pitch",async()=>{
 const rate=8000,frames=rate*12,bytes=new ArrayBuffer(44+frames*2),v=new DataView(bytes);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,frames*2,true);
 for(let i=0;i<frames;i++)v.setInt16(44+2*i,Math.round(16000*Math.sin(2*Math.PI*440*i/rate)),true);
 const blob=new Blob([bytes],{type:"audio/wav"}),guard=async<T>(task:Promise<T>)=>task;
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 for(const speed of [.25,.5,2,4])for(const reverse of [false,true]){
  const part={mediaId:"tone",start:2,in:1,out:11,speed,reverse};
  const source=await prepareWindowedWavSources([part],async()=>({blob,duration:12}),guard);
  const interval=windowedWavPart(part,2.5,3.5)!;
  expect(interval.in).toBeCloseTo(reverse?11-1.5*speed:1+.5*speed);
  expect(interval.out-interval.in).toBeCloseTo(speed);
  const rows=await readWindowedWavAudio(source.windowed,2.5,3.5,audio,1024*1024,guard);
  expect(rows).toHaveLength(1);const row=rows[0]!;
  expect(row.part).toEqual({mediaId:"tone",start:2.5,in:0,out:1});
  expect(row.buffer.length).toBe(rate);
  const data=row.buffer.getChannelData(0);let crossings=0;
  for(let i=1;i<data.length;i++)if(data[i-1]!<=0&&data[i]!>0)crossings++;
  expect(crossings).toBeGreaterThan(400);expect(crossings).toBeLessThan(480);
  await expect(readWindowedWavAudio(source.windowed,2.5,3.5,audio,100,guard)).rejects.toThrow();
 }
});

it("does not accept premature streaming EOF merely because video reached the cut",()=>{
 for(const speed of [.25,.5,1,2,4]){
  const part={mediaId:"sound",start:2,in:10,out:14,speed};
  const end=2+4/speed;
  expect(streamingAudioInSync(part,end,14,true)).toBe(true);
  expect(streamingAudioInSync(part,end,14-.20*speed,true)).toBe(false);
  expect(streamingAudioInSync(part,end-.20,14,true)).toBe(false);
  expect(streamingAudioInSync(part,end-.05,14-.05*speed,true)).toBe(true);
  expect(streamingAudioInSync(part,Infinity,14,true)).toBe(false);
 }
});

it("requires the real soundtrack to finish at its last cut even before the ended event",()=>{
 for(const speed of [.25,.5,1,2,4]){
  const part={mediaId:"track",start:2,in:10,out:14,speed};
  const finish=2+4/speed,mid=2+2/speed;
  expect(streamingAudioCutComplete(part,mid,12-.2*speed,false)).toBe(true);
  expect(streamingAudioCutComplete(part,finish,14-.2*speed,false)).toBe(false);
  expect(streamingAudioCutComplete(part,finish,14-.05*speed,false)).toBe(true);
  expect(streamingAudioCutComplete(part,finish,14,true)).toBe(true);
 }
});

it("permits browser-stream recovery only within existing native input and duration bounds",()=>{
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:100};
 expect(nativeWindowedAudioFallbackAllowed(source,48000)).toBe(true);
 expect(nativeWindowedAudioFallbackAllowed({...source,duration:601},48000)).toBe(false);
 expect(nativeWindowedAudioFallbackAllowed({...source,duration:2},48000)).toBe(false);
 expect(nativeWindowedAudioFallbackAllowed({...source,blob:new Blob([new Uint8Array(32*1024*1024+1)],{type:"audio/mpeg"})},48000)).toBe(false);
 expect(nativeWindowedAudioFallbackAllowed({...source,blob:new Blob(["x"],{type:"audio/unknown"})},48000)).toBe(false);
});

it("plans short cuts of long WAV sources as windows without a native decoder and retains reverse sample positions",async()=>{
 const rate=8000,frames=rate*10,bytes=new ArrayBuffer(44+frames*2),v=new DataView(bytes);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,frames*2,true);
 for(let i=0;i<frames;i++)v.setInt16(44+2*i,Math.floor(i/rate)*2048,true);
 const blob=new Blob([bytes],{type:"audio/wav"}),load=vi.fn(async()=>({blob,duration:10})),guard=async<T>(task:Promise<T>)=>task;
 const parts=[{mediaId:"long",start:0,in:2,out:4},{mediaId:"long",start:4,in:6,out:8,reverse:true}];
 const plan=await prepareWindowedWavSources(parts,load,guard);
 expect(plan.remaining).toEqual([]);expect(plan.windowed.map(x=>x.part)).toEqual(parts);
 expect(load).toHaveBeenCalledTimes(1);
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const first=await readWindowedWavAudio(plan.windowed,0,1,audio,50000,guard);
 const second=await readWindowedWavAudio(plan.windowed,4,5,audio,50000,guard);
 expect(first[0]?.buffer.getChannelData(0)[0]).toBe(2/16);
 expect(second[0]?.buffer.getChannelData(0)[0]).toBe(7/16);
 expect(preparedAudioBytes(first)).toBe(32000);expect(preparedAudioBytes(second)).toBe(32000);
 expect(await readWindowedWavAudio(plan.windowed,2,4,audio,50000,guard)).toEqual([]);
});


it("prepares short compressed trims through bounded native PCM when a full browser decode exceeds memory",async()=>{
 const frames=800000,rate=8000;
 const release=vi.fn(async()=>{});
 const read=vi.fn(async(start:number,end:number)=>{
  const bytes=new ArrayBuffer(end-start),view=new DataView(bytes);
  for(let i=0;i<bytes.byteLength;i+=2)view.setInt16(i,8192,true);
  return bytes;
 });
 const open=vi.fn(async()=>({size:frames*2,frames,rate,channels:1,read,release}));
 const decodeAudioData=vi.fn();
 const audio={sampleRate:48000,decodeAudioData,createBuffer:(channels:number,n:number,r:number)=>{
  const data=Array.from({length:channels},()=>new Float32Array(n));
  return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;
 }} as unknown as AudioContext;
 const blob=new Blob(["compressed"],{type:"audio/mpeg"});
 const parts=[{mediaId:"long",start:0,in:2,out:3},{mediaId:"long",start:4,in:2,out:3}];
 const result=await prepareSequentialAudio(parts,async()=>({blob,duration:100}),audio,async task=>task,{open,close:()=>{}});
 expect(open).toHaveBeenCalledTimes(1);
 expect(decodeAudioData).not.toHaveBeenCalled();
 expect(read).toHaveBeenCalledWith(32000,48000);
 expect(read).toHaveBeenCalledTimes(1);
 expect(result.map(x=>x.part.start)).toEqual([0,4]);
 expect(result[0]?.buffer).toBe(result[1]?.buffer);
 expect(result[0]?.buffer.getChannelData(0)[0]).toBe(.25);
 expect(release).toHaveBeenCalledTimes(1);
});


it("reserves actual window PCM before choosing whole compressed decodes in a mixed montage",async()=>{
 const rate=48000,frames=rate*4,bytes=new ArrayBuffer(44+frames*4),v=new DataView(bytes);
 const tag=(at:number,name:string)=>{for(let i=0;i<name.length;i++)v.setUint8(at+i,name.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");
 v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);v.setUint32(24,rate,true);
 v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,frames*4,true);
 const wav=new Blob([bytes],{type:"audio/wav"}),compressed=new Blob(["mp3"],{type:"audio/mpeg"});
 const open=vi.fn(async()=>null),native={open,close:()=>{}};
 const parts=[{mediaId:"wav",start:0,in:0,out:4},{mediaId:"a",start:0,in:0,out:4},{mediaId:"b",start:4,in:0,out:4}];
 const load=async(id:string)=>id==="wav"?{blob:wav,duration:4}:{blob:compressed,duration:31};
 const plan=await prepareWindowedWavSources(parts,load,async task=>task,native,rate);
 expect(plan.remaining).toEqual([]);
 expect(plan.windowed.map(x=>x.part.mediaId)).toEqual(["wav","a","b"]);
 expect(open).not.toHaveBeenCalled();
 const short=await prepareWindowedWavSources(parts,async id=>id==="wav"?{blob:wav,duration:4}:{blob:compressed,duration:2+4},async task=>task,native,rate);
 expect(short.remaining.map(x=>x.mediaId)).toEqual(["a","b"]);
});


it("recovers missing audio metadata from the original and reuses it across export stages",async()=>{
 const blob=new Blob(["original"],{type:"audio/mpeg"});
 const guard=async<T>(task:Promise<T>)=>task;
 const inspect=vi.fn(async()=>12.5);
 const read=vi.fn(async()=>({blob,duration:0}));
 const cache=createSequentialAudioSourceCache(async ()=>recoverSequentialAudioSource(await read(),guard,inspect));
 const first=await cache.load("music");
 expect(first).toEqual({blob,duration:12.5});
 expect(await cache.load("music")).toBe(first);
 expect(read).toHaveBeenCalledTimes(1);
 expect(inspect).toHaveBeenCalledTimes(1);
 expect(inspect).toHaveBeenCalledWith(blob,guard);
 cache.clear();
 await cache.load("music");
 expect(read).toHaveBeenCalledTimes(2);
 expect(await recoverSequentialAudioSource({blob,duration:10},guard,inspect)).toEqual({blob,duration:10});
 expect(inspect).toHaveBeenCalledTimes(2);
 await expect(recoverSequentialAudioSource({blob,duration:0},guard,async()=>Infinity)).rejects.toThrow("не подтверждена");
 const failed=createSequentialAudioSourceCache(vi.fn(async()=>{throw Error("unavailable");}));
 await expect(failed.load("x")).rejects.toThrow("unavailable");
 await expect(failed.load("x")).rejects.toThrow("unavailable");
});


it("budgets only intersecting PCM, including the temporary fast-tempo trim",()=>{
 const sources:WindowedWavSource[]=[{part:{mediaId:"a",start:0,in:0,out:16,speed:4},duration:16,resolve:async()=>null},
 {part:{mediaId:"b",start:4,in:0,out:4},blob:new Blob(),wav:{offset:44,frames:32000,rate:8000,channels:1,block:2}}];
 expect(windowedPcmIntervalBytes(sources,8,12)).toBe(0);
 expect(windowedPcmIntervalBytes(sources,0,4)).toBeGreaterThan(windowedPcmIntervalBytes(sources,0,.5));
 expect(windowedPcmIntervalBytes(sources,0,.5)).toBeGreaterThan(windowedPcmIntervalBytes(sources,4,4.5));
 expect(windowedPcmIntervalBytes(sources,4,8)).toBeLessThan(1024*1024);
});


it("uses bounded PCM WAV trims when a whole decode and reverse copy exceed the peak budget",async()=>{
 const rate=8000,frames=40*rate,bytes=new ArrayBuffer(44+frames*2),v=new DataView(bytes);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,"RIFF");v.setUint32(4,bytes.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,frames*2,true);
 v.setInt16(44+2*rate*2,8192,true);v.setInt16(44+(34*rate-1)*2,-8192,true);
 const blob=new Blob([bytes],{type:"audio/wav"}),decodeAudioData=vi.fn(async()=>{throw Error("whole decode must not run");});
 const audio={sampleRate:48000,decodeAudioData,createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const part={mediaId:"wav-peak",start:0,in:2,out:34,reverse:true};
 const rows=await prepareSequentialAudio([part,{...part,start:32}],async()=>({blob,duration:40}),audio,async task=>task);
 expect(decodeAudioData).not.toHaveBeenCalled();expect(rows).toHaveLength(2);
 expect(rows[0]?.buffer).toBe(rows[1]?.buffer);expect(rows[0]?.buffer.length).toBe(32*rate);
 expect(rows[0]?.buffer.getChannelData(0)[0]).toBe(-.25);expect(rows[0]?.buffer.getChannelData(0)[32*rate-1]).toBe(.25);
 expect(rows.map(r=>r.part.start)).toEqual([0,32]);
 const slowed=await prepareSequentialAudio([{mediaId:"wav-peak",start:0,in:2,out:10,speed:.25}],async()=>({blob,duration:40}),audio,async task=>task);
 expect(decodeAudioData).not.toHaveBeenCalled();expect(slowed).toHaveLength(1);
 expect(slowed[0]?.buffer.length).toBe(32*rate);expect(slowed[0]?.part.out).toBe(32);
});


it("compacts larger-than-half trims when actual tempo output fits only after releasing the source",()=>{
 const MiB=1024*1024;
 expect(shouldCompactSequentialSource(15*MiB,15*MiB,8*MiB,12*MiB)).toBe(true);
 expect(shouldCompactSequentialSource(15*MiB,15*MiB,8*MiB,0)).toBe(false);
 expect(shouldCompactSequentialSource(18*MiB,15*MiB,8*MiB,12*MiB)).toBe(false);
 expect(shouldCompactSequentialSource(15*MiB,15*MiB,8*MiB,17*MiB)).toBe(false);
});


it("prepares tempo for each original before loading the next and preserves interleaved timeline order",async()=>{
 const rate=8000,events:string[]=[];
 const make=(channels:number,length:number,sampleRate:number)=>{const data=Array.from({length:channels},()=>new Float32Array(length));return {length,numberOfChannels:channels,sampleRate,duration:length/sampleRate,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const audio={sampleRate:rate,decodeAudioData:vi.fn(async()=>{events.push("decode");return make(1,rate,rate);}),createBuffer:(channels:number,length:number,sampleRate:number)=>{events.push("allocate");return make(channels,length,sampleRate);}} as unknown as AudioContext;
 const part={mediaId:"a",start:0,in:0,out:1,speed:2};
 const parts=[part,{...part,mediaId:"b",start:1},{...part,start:2}];
 const rows=await prepareSequentialAudio(parts,async id=>{events.push("load:"+id);return {blob:new Blob([new Uint8Array(1024)],{type:"audio/wav"}),duration:1};},audio,async task=>task);
 expect(events).toEqual(["load:a","decode","allocate","load:b","decode","allocate"]);
 expect(rows.map(r=>r.part.start)).toEqual([0,1,2]);expect(rows.map(r=>r.part.out)).toEqual([.5,.5,.5]);expect(rows[0]?.buffer).toBe(rows[2]?.buffer);
 await expect(preservePreparedAudioPitch([{part,buffer:make(1,rate,rate)}],audio,async task=>task,24*1024*1024-32000)).rejects.toThrow("безопасный объём памяти");
});


it("releases shrinking tempo sources before expanding sources without reordering the timeline",async()=>{
 const rate=8000,allocations:number[]=[];
 const make=(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const first=make(1,rate,rate),second=make(1,rate*2,rate);
 const audio={createBuffer:(c:number,n:number,r:number)=>{allocations.push(n);return make(c,n,r);}} as unknown as AudioContext;
 const rows=await preservePreparedAudioPitch([{part:{mediaId:"slow",start:0,in:0,out:1,speed:.5},buffer:first},{part:{mediaId:"fast",start:2,in:0,out:2,speed:4},buffer:second}],audio,async task=>task,24*1024*1024-144000);
 expect(allocations).toEqual([rate/2,rate*2]);
 expect(rows.map(r=>r.part.mediaId)).toEqual(["slow","fast"]);expect(rows.map(r=>r.part.out)).toEqual([2,.5]);
});


it("reserves shared exact PCM windows only once without merging distinct sources or tempo",()=>{
 const blob=new Blob(["pcm"],{type:"audio/wav"});
 const source:WindowedWavSource={part:{mediaId:"music",start:0,in:0,out:4},blob,wav:{offset:0,frames:192000,rate:48000,channels:2,block:4}};
 const single=windowedPcmIntervalBytes([source],0,4);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,mediaId:"alias"}}],0,4)).toBe(single);
 expect(windowedPcmIntervalBytes([source,{...source,blob:new Blob(["pcm"],{type:"audio/wav"})}],0,4)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,reverse:true}}],0,4)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,speed:2}}],0,4)).toBeGreaterThan(single);
});


it("reserves identical ranges of a once-resolved native group once, without merging different sources or directions",()=>{
 const resolve=async()=>null;
 const source:WindowedWavSource={part:{mediaId:"native",start:0,in:0,out:4},duration:4,resolve};
 const single=windowedPcmIntervalBytes([source],0,4);
 expect(single).toBeGreaterThanOrEqual(4*192000*2*4);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part}}],0,4)).toBe(single);
 expect(windowedPcmIntervalBytes([source,{...source,resolve:async()=>null}],0,4)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,reverse:true}}],0,4)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,in:1,out:4}}],0,4)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,speed:2}}],0,4)).toBeGreaterThan(single);
});


it("resolves interleaved native audio sources once per window while keeping mixer order",async()=>{
 const rate=8000,frames=rate*2;
 const pcm={size:frames*2,frames,rate,channels:1,read:async(start:number,end:number)=>new ArrayBuffer(end-start),release:async()=>{}};
 const entry={blob:pcm,wav:{offset:0,frames,rate,channels:1,block:2}};
 const first=vi.fn(async()=>entry),second=vi.fn(async()=>entry);
 const sources:WindowedWavSource[]=[
  {part:{mediaId:"a",start:0,in:0,out:1},duration:2,resolve:first},
  {part:{mediaId:"b",start:0,in:0,out:1},duration:2,resolve:second},
  {part:{mediaId:"a",start:0,in:0,out:1},duration:2,resolve:first}
 ];
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const rows=await readWindowedWavAudio(sources,0,1,audio,1024*1024,async task=>task);
 expect(first).toHaveBeenCalledTimes(1);expect(second).toHaveBeenCalledTimes(1);
 expect(rows.map(row=>row.part.mediaId)).toEqual(["a","b","a"]);
 expect(rows[0]?.buffer).toBe(rows[2]?.buffer);
});


it("reserves identical tempo geometry once but keeps different fractional cuts and sources independent",()=>{
 const blob=new Blob(["pcm"],{type:"audio/wav"});
 const source:WindowedWavSource={part:{mediaId:"music",start:0,in:0,out:4,speed:2},blob,wav:{offset:0,frames:192000,rate:48000,channels:2,block:4}};
 const single=windowedPcmIntervalBytes([source],0,2);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,mediaId:"alias"}}],0,2)).toBe(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,start:.001}}],0,2)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,part:{...source.part,reverse:true}}],0,2)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...source,blob:new Blob(["pcm"],{type:"audio/wav"})}],0,2)).toBeGreaterThan(single);
});


it("reserves a shared sample-aligned WAV buffer once while keeping fractional trim offsets independent",()=>{
 const blob=new Blob(["pcm"],{type:"audio/wav"});
 const source:WindowedWavSource={part:{mediaId:"music",start:0,in:.000001,out:1.000001},blob,wav:{offset:0,frames:96000,rate:48000,channels:2,block:4}};
 const alias={...source,part:{...source.part,mediaId:"alias",in:.000002,out:1.000002}};
 const distinct={...source,part:{...source.part,in:.001,out:1.001}};
 const single=windowedPcmIntervalBytes([source],0,2);
 expect(single).toBe(48001*2*4+262144);
 expect(windowedPcmIntervalBytes([source,alias],0,2)).toBe(single);
 expect(windowedPcmIntervalBytes([source,distinct],0,2)).toBeGreaterThan(single);
 expect(windowedPcmIntervalBytes([source,{...alias,part:{...alias.part,reverse:true}}],0,2)).toBeGreaterThan(single);
});


it("recovers a prematurely shortened browser audio decode using the same native source trim",async()=>{
 const rate=8000,frames=rate*4;
 const make=(channels:number,length:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(length));return {length,numberOfChannels:channels,sampleRate:r,duration:length/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const blob=new Blob(["compressed"],{type:"audio/mpeg"});
 const audio={sampleRate:rate,decodeAudioData:vi.fn(async()=>make(1,rate,rate)),createBuffer:make} as unknown as AudioContext;
 const read=vi.fn(async(start:number,end:number)=>new ArrayBuffer(end-start)),release=vi.fn(async()=>{});
 const open=vi.fn(async()=>({size:frames*2,frames,rate,channels:1,read,release}));
 const part={mediaId:"music",start:0,in:2,out:3,reverse:true};
 const rows=await prepareSequentialAudio([part],async()=>({blob,duration:4}),audio,async task=>task,{open,close:()=>{}});
 expect(open).toHaveBeenCalledWith(blob,4);
 expect(read).toHaveBeenCalledWith(32000,48000);
 expect(rows[0]?.buffer.duration).toBe(1);expect(rows[0]?.part.reverse).toBe(true);
 expect(release).toHaveBeenCalledTimes(1);
 const video=new Blob(["video"],{type:"video/mp4"});
 await expect(prepareSequentialAudio([part],async()=>({blob:video,duration:4}),audio,async task=>task,{open:async()=>null,close:()=>{}})).rejects.toThrow("короче");
});


it("recovers an unexpectedly large browser PCM allocation through bounded native trim without retaining full PCM",async()=>{
 const rate=8000,frames=rate*4;
 const make=(channels:number,length:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(length));return {length,numberOfChannels:channels,sampleRate:r,duration:length/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;};
 const blob=new Blob(["compressed"],{type:"audio/mpeg"});
 const oversized={length:4000000,numberOfChannels:2,duration:4,sampleRate:1000000} as AudioBuffer;
 const audio={sampleRate:rate,decodeAudioData:vi.fn(async()=>oversized),createBuffer:make} as unknown as AudioContext;
 const read=vi.fn(async(start:number,end:number)=>new ArrayBuffer(end-start)),release=vi.fn(async()=>{});
 const open=vi.fn(async()=>({size:frames*2,frames,rate,channels:1,read,release}));
 const part={mediaId:"music",start:0,in:2,out:3};
 const rows=await prepareSequentialAudio([part],async()=>({blob,duration:4}),audio,async task=>task,{open,close:()=>{}});
 expect(open).toHaveBeenCalledWith(blob,4);
 expect(read).toHaveBeenCalledWith(32000,48000);
 expect(preparedAudioBytes(rows)).toBe(32000);expect(release).toHaveBeenCalledTimes(1);
 await expect(prepareSequentialAudio([part],async()=>({blob,duration:4}),audio,async task=>task)).rejects.toThrow("безопасный объём");
});
