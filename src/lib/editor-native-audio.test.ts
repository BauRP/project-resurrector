import {expect,it,vi} from "vitest";
import {nativeEditorAudioLease} from "./editor-native-audio";
import {prepareWindowedWavSources,readWindowedWavAudio,shouldStreamSequentialAudio,shouldDecodeNativeWindowedAudio} from "./editor-sequential-audio";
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
 expect(rows.remaining).toEqual([]);expect(rows.windowed[0]?.wav.frames).toBe(800000);
 expect(command.mock.calls[0]?.[0]).toMatchObject({action:"begin",allowVideo:true});
 lease.close();
});
