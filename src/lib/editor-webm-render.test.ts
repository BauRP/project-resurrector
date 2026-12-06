import {describe,expect,it} from "vitest";
import {planSimpleVideoRender,webmOutputSize,webmEncodingOptions,highResolutionExportLimit,MAX_HIGH_RES_EXPORT_BYTES,configureEditorMediaPitch} from "./editor-webm-render";
const base={kind:"video" as const,mediaId:"clip",start:0,in:2,out:9,speed:1,reverse:false,opacity:100,scale:100,posX:0,look:"Без цвета"};
describe("real offline one-clip render planning",()=>{
 it("accepts a trimmed video with actual duration",()=>{
  expect(planSimpleVideoRender([base],[],0,false,false).duration).toBe(7);
 });
 it("rejects multi-track, hidden/muted and backwards recording rather than drop changes",()=>{
  expect(()=>planSimpleVideoRender([base,base],[],0,false,false)).toThrow();
  expect(()=>planSimpleVideoRender([base],[],1,false,false)).toThrow();
  expect(()=>planSimpleVideoRender([base],[],0,true,false)).toThrow();
  expect(()=>planSimpleVideoRender([{...base,reverse:true}],[],0,false,false)).toThrow();
 });
 it("rejects out-of-bounds crop and unlimited render workloads",()=>{
  expect(()=>planSimpleVideoRender([{...base,crop:{x:70,y:0,w:60,h:100}}],[],0,false,false)).toThrow();
  expect(()=>planSimpleVideoRender([{...base,out:1000}],[],0,false,false)).toThrow();
 });
});
describe("output settings must match actual WebM canvas and encoder",()=>{
 const config={videoCodec:"VP8",audioCodec:"Opus",resolution:"720p",fps:"30",aspect:"16:9",bitrate:4};
 it("uses real canvas pixels for selected aspect",()=>{
  expect(webmOutputSize(config)).toEqual({width:1280,height:720,bitrate:4000000});
  expect(webmOutputSize({...config,aspect:"9:16"})).toMatchObject({width:720,height:1280});
 });
 it("rejects unsupported settings rather than silently ignoring them",()=>{
  expect(()=>webmOutputSize({...config,videoCodec:"H.264"})).toThrow();
  expect(()=>webmOutputSize({...config,bitrate:50})).toThrow();
 });
});

it("renders bounded Full HD and both additional editor aspect ratios without silently ignoring settings",()=>{
 const config={videoCodec:"VP8",audioCodec:"Opus",resolution:"1080p",fps:"30",aspect:"16:9",bitrate:8};
 for(const [aspect,width,height] of [["16:9",1920,1080],["9:16",1080,1920],["1:1",1080,1080],["4:3",1440,1080],["4:5",1080,1350],["21:9",2268,972]] as const){
  expect(webmOutputSize({...config,aspect})).toEqual({width,height,bitrate:8000000});
  expect(width*height).toBeLessThan(2210000);
 }
 expect(webmOutputSize({...config,resolution:"720p",aspect:"4:5"})).toMatchObject({width:720,height:900});
 expect(()=>webmOutputSize({...config,resolution:"8K"})).toThrow();
 expect(()=>webmOutputSize({...config,aspect:"constructor"})).toThrow();
});

it("selects real VP9/Opus settings and higher frame targets within the canvas budget",()=>{
 const cfg={videoCodec:"VP9",audioCodec:"Opus",resolution:"720p",fps:"60",aspect:"16:9",bitrate:8,audioBitrate:192,sampleRate:"48kHz"};
 expect(webmEncodingOptions(cfg)).toEqual({mime:"video/webm;codecs=vp9,opus",fps:60,audioBitrate:192000,sampleRate:48000});
 expect(webmOutputSize({...cfg,resolution:"360p"})).toEqual({width:640,height:360,bitrate:8000000});
 expect(webmEncodingOptions({...cfg,resolution:"1080p",fps:"24"}).fps).toBe(24);
 expect(()=>webmOutputSize({...cfg,resolution:"1080p"})).toThrow();
 expect(()=>webmEncodingOptions({...cfg,sampleRate:"96kHz"})).toThrow();
 expect(()=>webmEncodingOptions({...cfg,audioBitrate:Infinity})).toThrow();
});

it("validates manual color edits instead of silently ignoring or rejecting valid controls",()=>{
 const color={temperature:50,brightness:-20,gamma:30};
 expect(planSimpleVideoRender([{...base,color}],[],0,false,false).segment.color).toEqual(color);
 expect(()=>planSimpleVideoRender([{...base,color:{gamma:101}}],[],0,false,false)).toThrow();
});

it("requests actual H.264/AAC MP4 without accepting mixed incompatible codecs",()=>{
 const cfg={videoCodec:"H.264",audioCodec:"AAC",resolution:"1080p",fps:"30",aspect:"16:9",bitrate:8,sampleRate:"48kHz",audioBitrate:192};
 expect(webmEncodingOptions(cfg)).toEqual({mime:"video/mp4;codecs=avc1,mp4a.40.2",fps:30,sampleRate:48000,audioBitrate:192000});
 expect(webmOutputSize(cfg)).toEqual({width:1920,height:1080,bitrate:8000000});
 expect(()=>webmEncodingOptions({...cfg,audioCodec:"Opus"})).toThrow();
 expect(()=>webmEncodingOptions({...cfg,videoCodec:"VP9"})).toThrow();
});

it("uses actual bounded 2K/UHD canvas pixels and rejects unsafe workloads before opening media",()=>{
 const config={videoCodec:"H.264",audioCodec:"AAC",resolution:"4K",fps:"30",aspect:"16:9",bitrate:24};
 expect(webmOutputSize(config)).toEqual({width:3840,height:2160,bitrate:24000000});
 expect(webmOutputSize({...config,resolution:"2K",bitrate:12})).toMatchObject({width:2560,height:1440});
 expect(webmOutputSize({...config,aspect:"9:16"})).toMatchObject({width:2160,height:3840});
 expect(webmOutputSize({...config,aspect:"21:9"})).toMatchObject({width:3840,height:1646});
 expect(highResolutionExportLimit(config,20,false)).toBe(MAX_HIGH_RES_EXPORT_BYTES);
 expect(()=>highResolutionExportLimit(config,31,false)).toThrow();
 expect(()=>highResolutionExportLimit(config,10,true)).toThrow();
 expect(()=>highResolutionExportLimit({...config,resolution:"2K",bitrate:18},60,false)).toThrow();
 expect(highResolutionExportLimit({...config,resolution:"720p"},120,true)).toBe(Infinity);
 expect(()=>webmOutputSize({...config,fps:"60"})).toThrow();
 expect(()=>webmOutputSize({...config,bitrate:25})).toThrow();
});

it("allows high-rate Full HD only for the bounded windowed renderer",()=>{
 const cfg={videoCodec:"VP8",audioCodec:"Opus",resolution:"1080p",fps:"60",aspect:"16:9",bitrate:8};
 expect(()=>webmOutputSize(cfg)).toThrow();
 expect(webmOutputSize(cfg,true)).toMatchObject({width:1920,height:1080});
 expect(webmEncodingOptions(cfg,true).fps).toBe(60);
 expect(webmEncodingOptions({...cfg,resolution:"2K"},true).fps).toBe(60);
  expect(()=>webmEncodingOptions({...cfg,resolution:"2K"})).toThrow();
 expect(()=>webmEncodingOptions({...cfg,resolution:"4K"},true)).toThrow();
});

it("permits bounded continuous two-layer 2K composition while retaining 4K and byte limits",()=>{
 const cfg={videoCodec:"H.264",audioCodec:"AAC",resolution:"2K",fps:"30",aspect:"16:9",bitrate:8};
 expect(webmOutputSize(cfg)).toMatchObject({width:2560,height:1440});
 expect(highResolutionExportLimit(cfg,45,true)).toBe(MAX_HIGH_RES_EXPORT_BYTES);
 expect(()=>highResolutionExportLimit(cfg,45.01,true)).toThrow();
 expect(()=>highResolutionExportLimit({...cfg,bitrate:18},45,true)).toThrow();
 expect(()=>highResolutionExportLimit({...cfg,resolution:"4K"},5,true)).toThrow();
});

it("requests pitch preservation for audible changed-speed media with modern and legacy property support",()=>{
 const modern={preservesPitch:false},legacy={webkitPreservesPitch:false};
 configureEditorMediaPitch(modern,.5);configureEditorMediaPitch(legacy,2);
 expect(modern.preservesPitch).toBe(true);expect(legacy.webkitPreservesPitch).toBe(true);
 const muted={preservesPitch:false};configureEditorMediaPitch(muted,2,false);expect(muted.preservesPitch).toBe(false);
 const unsupported={};expect(configureEditorMediaPitch(unsupported,2)).toBe(false);expect(unsupported).toEqual({});
 expect(configureEditorMediaPitch(unsupported,1)).toBe(true);
 expect(configureEditorMediaPitch(modern,2)).toBe(true);
 expect(configureEditorMediaPitch(legacy,.5)).toBe(true);
});
