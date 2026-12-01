import {it,expect} from "vitest";
import {reversePreviewWav,reversePreviewOffset,REVERSE_PREVIEW_BUDGET,MAX_REVERSE_PREVIEW_CLIPS} from "./editor-reverse-preview";
it("produces an actual reverse stereo WAV without changing the decoded originals",()=>{
 const a=new Float32Array([0,.5,-1]),b=new Float32Array([1,0,-.5]);
 const source={length:3,numberOfChannels:2,sampleRate:48000,getChannelData:(c:number)=>[a,b][c]!} as AudioBuffer;
 const bytes=reversePreviewWav(source),v=new DataView(bytes);
 expect(String.fromCharCode(...new Uint8Array(bytes.slice(0,4)))).toBe("RIFF");
 expect(v.getUint16(22,true)).toBe(2);expect(v.getUint32(40,true)).toBe(12);
 expect(Array.from({length:6},(_,i)=>v.getInt16(44+i*2,true))).toEqual([-32768,-16384,16384,0,0,32767]);
 expect([...a]).toEqual([0,.5,-1]);expect([...b]).toEqual([1,0,-.5]);
 expect(()=>reversePreviewWav({...source,length:REVERSE_PREVIEW_BUDGET} as AudioBuffer)).toThrow();
 expect(MAX_REVERSE_PREVIEW_CLIPS*REVERSE_PREVIEW_BUDGET).toBe(24*1024*1024);
});
it("maps a trimmed reverse preview to the real decoded duration and rejects invalid trim",()=>{
 expect(reversePreviewOffset(12,9,0,2)).toBe(3);
 expect(reversePreviewOffset(12,9,1,2)).toBe(5);
 expect(reversePreviewOffset(8,9,0,1)).toBeNull();
 expect(reversePreviewOffset(12,9,-1,1)).toBeNull();
});
