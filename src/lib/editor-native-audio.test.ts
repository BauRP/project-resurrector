import {expect,it,vi} from "vitest";
import {nativeEditorAudioLease} from "./editor-native-audio";
import {prepareWindowedWavSources,readWindowedWavAudio,shouldStreamSequentialAudio,shouldDecodeNativeWindowedAudio,prepareSequentialAudio} from "./editor-sequential-audio";
it("uploads only bounded source chunks and reads actual selected PCM bytes through the native lease",async()=>{
 const rate=8000,frames=rate*100,raw=new Uint8Array(frames*2),view=new DataView(raw.buffer);
 for(let i=0;i<frames;i++)view.setInt16(i*2,Math.floor(i/rate)*128,true);
 const command=vi.fn(async (c:Parameters<NonNullable<Parameters<typeof nativeEditorAudioLease>[1]>["command"]>[0])=>{
  if(c.action==="begin")return {accepted:true};
  if(c.action==="append")return {written:c.offset!+atob(c.data!).length};
  if(c.action==="decode")return {frames,rate,channels:1,bytes:raw.length};
  const data=raw.slice(c.offset!,c.offset!+c.size!);let text="";for(const b of data)text+=String.fromCharCode(b);
  return {offset:c.offset!,data:btoa(text)};
 });
 const cancel=vi.fn(async()=>{}),controller=new AbortController();
 const lease=nativeEditorAudioLease(controller.signal,{command,cancel},()=>"a".repeat(32));
 const blob=new Blob([new Uint8Array(300000)],{type:"audio/mpeg"});
 const part={mediaId:"mp3",start:0,in:20,out:60,reverse:true};
 const guard=async<T>(task:Promise<T>)=>task;
 const sources=await prepareWindowedWavSources([part],async()=>({blob,duration:100}),guard,lease,48000);
 expect(sources.remaining).toEqual([]);expect(sources.windowed).toHaveLength(1);
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const rows=await readWindowedWavAudio(sources.windowed,0,1,audio,1024*1024,guard);
 expect(rows[0]?.buffer.getChannelData(0)[0]).toBe(59/256);
 expect(command.mock.calls.filter(([c])=>c.action==="append")).toHaveLength(2);
 expect(command.mock.calls.find(([c])=>c.action==="read")?.[0]).toMatchObject({offset:59*rate*2,size:rate*2});
 controller.abort();expect(cancel).toHaveBeenCalledWith({token:"a".repeat(32)});
 await expect(readWindowedWavAudio(sources.windowed,1,2,audio,1024*1024,guard)).rejects.toThrow();
});
it("cancels a partial native transfer instead of accepting inconsistent decoded metadata",async()=>{
 const command=vi.fn(async(c:Parameters<NonNullable<Parameters<typeof nativeEditorAudioLease>[1]>["command"]>[0])=>c.action==="begin"?{accepted:true}:{written:0});
 const cancel=vi.fn(async()=>{}),lease=nativeEditorAudioLease(new AbortController().signal,{command,cancel},()=>"b".repeat(32));
 await expect(lease.open(new Blob(["abcd"],{type:"audio/mpeg"}),100)).rejects.toThrow();
 expect(cancel).toHaveBeenCalledTimes(1);lease.close();
});

it("uses private native audio decoding for a long video original without treating it as an audio-only stream",async()=>{
 const command=vi.fn(async(c:Parameters<NonNullable<Parameters<typeof nativeEditorAudioLease>[1]>["command"]>[0])=>{
  if(c.action==="begin")return {accepted:true};
  if(c.action==="append")return {written:c.offset!+atob(c.data!).length};
  if(c.action==="decode")return {frames:800000,rate:8000,channels:1,bytes:1600000};
  return {};
 });
 const lease=nativeEditorAudioLease(new AbortController().signal,{command,cancel:async()=>{}},()=>"c".repeat(32));
 const source={blob:new Blob([new Uint8Array(2048)],{type:"video/mp4"}),duration:100};
 expect(shouldStreamSequentialAudio(source,48000)).toBe(false);
 expect(shouldDecodeNativeWindowedAudio(source,48000)).toBe(true);
 const part={mediaId:"video",start:0,in:10,out:20,reverse:true};
 const rows=await prepareWindowedWavSources([part],async()=>source,async<T>(task:Promise<T>)=>task,lease,48000);
 expect(rows.remaining).toEqual([]);expect(rows.windowed).toHaveLength(1);
 expect(command).not.toHaveBeenCalled();
 const deferred=rows.windowed[0]!;
 if(!("resolve" in deferred))throw Error("Native source must be deferred");
 const resolved=await deferred.resolve();
 expect(resolved?.wav.frames).toBe(800000);
 expect(command.mock.calls[0]?.[0]).toMatchObject({action:"begin",allowVideo:true});
 lease.close();
});

it("renders four sequential long sources using three private slots, reusing adjacent windows and releasing on close",async()=>{
 const active=new Set<string>();let peak=0,token=0;
 const command=vi.fn(async(c:Parameters<NonNullable<Parameters<typeof nativeEditorAudioLease>[1]>["command"]>[0])=>{
  if(c.action==="begin"){active.add(c.token);peak=Math.max(peak,active.size);if(active.size>3)throw Error("too many native files");return {accepted:true};}
  if(!active.has(c.token))throw Error("released token");
  if(c.action==="append")return {written:c.offset!+atob(c.data!).length};
  if(c.action==="decode")return {frames:800000,rate:8000,channels:1,bytes:1600000};
  if(c.action!=="read"||c.offset===undefined||c.size===undefined)throw Error("invalid PCM read command");
  return {offset:c.offset,data:btoa("\0".repeat(c.size))};
 });
 const cancel=vi.fn(async({token}:{token:string})=>{active.delete(token);});
 const lease=nativeEditorAudioLease(new AbortController().signal,{command,cancel},()=>String(++token).padStart(32,"0"));
 const parts=Array.from({length:4},(_,i)=>({mediaId:"long-"+i,start:i*2,in:10,out:12}));
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:100};
 const guard=async<T>(task:Promise<T>)=>task;
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const plan=await prepareWindowedWavSources(parts,async()=>source,guard,lease);
 expect(command).not.toHaveBeenCalled();
 for(let i=0;i<8;i++){
  const rows=await readWindowedWavAudio(plan.windowed,i,i+1,audio,1024*1024,guard);
  expect(rows).toHaveLength(1);expect(rows[0]?.part.mediaId).toBe("long-"+Math.floor(i/2));
  expect(rows[0]?.buffer.length).toBe(8000);
 }
 expect(command.mock.calls.filter(([c])=>c.action==="decode")).toHaveLength(4);
 expect(peak).toBe(3);expect(cancel).toHaveBeenCalledTimes(1);
 lease.close();expect(active.size).toBe(0);
});

it("accepts only explicit inspected silent video and avoids PCM allocation across repeated windows",async()=>{
 const command=vi.fn(async(c:Parameters<NonNullable<Parameters<typeof nativeEditorAudioLease>[1]>["command"]>[0])=>{
  if(c.action==="begin")return {accepted:true};
  if(c.action==="append")return {written:c.offset!+atob(c.data!).length};
  if(c.action==="decode")return {noAudio:true,videoDurationUs:100000000};
  throw Error("unexpected PCM read");
 });
 const cancel=vi.fn(async()=>{}),lease=nativeEditorAudioLease(new AbortController().signal,{command,cancel},()=>"d".repeat(32));
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"}),guard=async<T>(task:Promise<T>)=>task;
 const plan=await prepareWindowedWavSources([{mediaId:"silent",start:0,in:10,out:14,reverse:true}],async()=>({blob,duration:100}),guard,lease);
 const createBuffer=vi.fn(),audio={createBuffer} as unknown as AudioContext;
 for(let i=0;i<4;i++)expect(await readWindowedWavAudio(plan.windowed,i,i+1,audio,1024*1024,guard)).toEqual([]);
 expect(command.mock.calls.filter(([c])=>c.action==="decode")).toHaveLength(1);
 expect(createBuffer).not.toHaveBeenCalled();
 await expect(lease.open(new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),100)).rejects.toThrow("не подтверждено");
 await expect(lease.open(blob,99)).rejects.toThrow("не подтверждено");
 lease.close();
});
it("recovers a short silent video after WebAudio rejects it but does not hide a corrupt soundtrack",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 const load=async()=>({blob,duration:2}),guard=async<T>(task:Promise<T>)=>task;
 const part={mediaId:"video",start:0,in:0,out:2,reverse:true};
 const audio={sampleRate:48000,decodeAudioData:vi.fn(async()=>{throw Error("unsupported audio");})} as unknown as AudioContext;
 const open=vi.fn(async()=>null);
 expect(await prepareSequentialAudio([part],load,audio,guard,{open,close:()=>{}})).toEqual([]);
 expect(open).toHaveBeenCalledWith(blob,2);
 await expect(prepareSequentialAudio([part],load,audio,guard,{open:async()=>{throw Error("damaged audio");},close:()=>{}})).rejects.toThrow("damaged audio");
 await expect(prepareSequentialAudio([part],async()=>({blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:2}),audio,guard,{open,close:()=>{}})).rejects.toThrow("unsupported audio");
});

it("uses bounded PCM windows when individually small compressed originals exceed the aggregate budget",async()=>{
 const parts=Array.from({length:6},(_,i)=>({mediaId:"medium-"+i,start:i*2,in:4,out:6}));
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:12};
 const guard=async<T>(task:Promise<T>)=>task;
 const release=vi.fn(async()=>{}),open=vi.fn(async()=>({
  size:192000,frames:96000,rate:8000,channels:1,release,
  read:async(start:number,end:number)=>{const bytes=new ArrayBuffer(end-start),v=new DataView(bytes);for(let i=0;i<bytes.byteLength;i+=2)v.setInt16(i,8192,true);return bytes;},
 }));
 const lease={open,close:()=>{}},load=vi.fn(async()=>source);
 expect(shouldDecodeNativeWindowedAudio(source,48000)).toBe(false);
 const small=await prepareWindowedWavSources(parts.slice(0,2),load,guard,lease);
 expect(small.remaining).toEqual(parts.slice(0,2));
 expect(small.windowed).toEqual([]);
 const plan=await prepareWindowedWavSources(parts,load,guard,lease);
 expect(plan.remaining).toEqual([]);expect(plan.windowed.map(row=>row.part)).toEqual(parts);
 expect(open).not.toHaveBeenCalled();
 const audio={createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 for(let i=0;i<12;i++){
  const rows=await readWindowedWavAudio(plan.windowed,i,i+1,audio,1024*1024,guard);
  expect(rows).toHaveLength(1);expect(rows[0]?.part.mediaId).toBe("medium-"+Math.floor(i/2));
  expect(rows[0]?.buffer.getChannelData(0)[0]).toBe(.25);
 }
 expect(open).toHaveBeenCalledTimes(6);expect(release).toHaveBeenCalledTimes(3);
});

it("recovers short compressed audio through bounded native PCM without treating failure as silence",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"audio/mpeg"});
 const guard=async<T>(task:Promise<T>)=>task;
 const audio={sampleRate:48000,decodeAudioData:vi.fn(async()=>{throw Error("browser decoder unavailable");}),
  createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const release=vi.fn(async()=>{}),read=vi.fn(async(start:number,end:number)=>{
  const bytes=new ArrayBuffer(end-start),view=new DataView(bytes);
  for(let i=0;i<bytes.byteLength;i+=2)view.setInt16(i,8192,true);
  return bytes;
 });
 const open=vi.fn(async()=>({size:32000,frames:16000,rate:8000,channels:1,read,release}));
 const part={mediaId:"audio",start:0,in:.5,out:1.5,reverse:true};
 const rows=await prepareSequentialAudio([part],async()=>({blob,duration:2}),audio,guard,{open,close:()=>{}});
 expect(open).toHaveBeenCalledWith(blob,2);
 expect(read).toHaveBeenCalledWith(8000,24000);
 expect(rows).toHaveLength(1);expect(rows[0]?.buffer.length).toBe(8000);
 expect(rows[0]?.buffer.getChannelData(0)[0]).toBe(.25);
 expect(release).toHaveBeenCalledTimes(1);
 await expect(prepareSequentialAudio([part],async()=>({blob,duration:2}),audio,guard,{open:async()=>null,close:()=>{}})).rejects.toThrow("browser decoder unavailable");
});

it("shares identical native PCM ranges within a render block but retains separate timeline positions",async()=>{
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:100};
 const guard=async<T>(task:Promise<T>)=>task;
 const read=vi.fn(async(start:number,end:number)=>{
  const bytes=new ArrayBuffer(end-start),view=new DataView(bytes);
  for(let i=0;i<bytes.byteLength;i+=2)view.setInt16(i,8192,true);
  return bytes;
 });
 const open=vi.fn(async()=>({size:1600000,frames:800000,rate:8000,channels:1,read,release:async()=>{}}));
 const createBuffer=vi.fn((channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;});
 const audio={createBuffer} as unknown as AudioContext;
 const part={mediaId:"music",start:0,in:10,out:12};
 const plan=await prepareWindowedWavSources([part,{...part,start:.25}],async()=>source,guard,{open,close:()=>{}});
 const rows=await readWindowedWavAudio(plan.windowed,0,2.25,audio,100000,guard);
 expect(rows).toHaveLength(2);expect(rows.map(r=>r.part.start)).toEqual([0,.25]);
 expect(rows[0]?.buffer).toBe(rows[1]?.buffer);
 expect(rows[0]?.buffer.getChannelData(0)[0]).toBe(.25);
 expect(createBuffer).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);
 const reverse=await prepareWindowedWavSources([part,{...part,reverse:true}],async()=>source,guard,{open,close:()=>{}});
 const distinct=await readWindowedWavAudio(reverse.windowed,0,2,audio,200000,guard);
 expect(distinct[0]?.buffer).not.toBe(distinct[1]?.buffer);
});

it("reuses identical tempo-adjusted native windows without allocating a second stretched copy",async()=>{
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:100};
 const guard=async<T>(task:Promise<T>)=>task;
 const read=vi.fn(async(start:number,end:number)=>{
  const bytes=new ArrayBuffer(end-start),view=new DataView(bytes);
  for(let i=0;i<bytes.byteLength;i+=2)view.setInt16(i,Math.round(16000*Math.sin(2*Math.PI*440*(start+i)/16000)),true);
  return bytes;
 });
 const open=vi.fn(async()=>({size:1600000,frames:800000,rate:8000,channels:1,read,release:async()=>{}}));
 const createBuffer=vi.fn((channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;});
 const audio={createBuffer} as unknown as AudioContext;
 const part={mediaId:"music",start:0,in:10,out:12,speed:2,reverse:true};
 const plan=await prepareWindowedWavSources([part,{...part,start:.25}],async()=>source,guard,{open,close:()=>{}});
 const rows=await readWindowedWavAudio(plan.windowed,0,1.25,audio,100000,guard);
 expect(rows).toHaveLength(2);expect(rows.map(r=>r.part.start)).toEqual([0,.25]);
 expect(rows[0]?.buffer).toBe(rows[1]?.buffer);
 expect(rows[0]?.buffer.length).toBe(8000);
 expect(rows[0]?.part.out).toBe(1);
 expect(createBuffer).toHaveBeenCalledTimes(2);expect(read).toHaveBeenCalledTimes(1);
});


it("never omits an audio-only window when the native decoder returns no PCM",async()=>{
 const guard=async<T>(task:Promise<T>)=>task;
 const source={blob:new Blob([new Uint8Array(2048)],{type:"audio/mpeg"}),duration:100};
 const plan=await prepareWindowedWavSources([{mediaId:"music",start:0,in:10,out:12}],async()=>source,guard,{open:async()=>null,close:()=>{}});
 expect(plan.remaining).toEqual([]);
 const createBuffer=vi.fn(),audio={createBuffer} as unknown as AudioContext;
 await expect(readWindowedWavAudio(plan.windowed,0,1,audio,1024*1024,guard)).rejects.toThrow("Звук не подтверждён");
 expect(createBuffer).not.toHaveBeenCalled();
});


it("routes a large reversed trim directly to compact native PCM when a whole decode plus reverse copy cannot fit",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"audio/mpeg"});
 const guard=async<T>(task:Promise<T>)=>task;
 const decodeAudioData=vi.fn(async()=>{throw Error("whole decode must not run");});
 const audio={sampleRate:48000,decodeAudioData,createBuffer:(channels:number,n:number,r:number)=>{const data=Array.from({length:channels},()=>new Float32Array(n));return {length:n,numberOfChannels:channels,sampleRate:r,duration:n/r,getChannelData:(c:number)=>data[c]!} as unknown as AudioBuffer;}} as unknown as AudioContext;
 const read=vi.fn(async(a:number,b:number)=>new ArrayBuffer(b-a));
 const release=vi.fn(async()=>{}),open=vi.fn(async()=>({size:640000,frames:320000,rate:8000,channels:1,read,release}));
 const part={mediaId:"long-reverse",start:0,in:2,out:34,reverse:true};
 const rows=await prepareSequentialAudio([part],async()=>({blob,duration:40}),audio,guard,{open,close:()=>{}});
 expect(decodeAudioData).not.toHaveBeenCalled();expect(open).toHaveBeenCalledTimes(1);
 expect(rows[0]?.buffer.length).toBe(256000);expect(rows[0]?.part.out).toBe(32);
 expect(release).toHaveBeenCalledTimes(1);
});
