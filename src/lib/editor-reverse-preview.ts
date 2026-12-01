import {awaitEditorExportStep} from "./editor-export-deadline";
import {canDecodeWaveformInMemory} from "./waveform-memory-budget";
export const REVERSE_PREVIEW_BUDGET=8*1024*1024;
export const MAX_REVERSE_PREVIEW_CLIPS=3;
export function reversePreviewOffset(duration:number,out:number,elapsed:number,speed:number):number|null{
 if(![duration,out,elapsed,speed].every(Number.isFinite)||duration<=0||out<=0||out>duration+.001||elapsed<0||speed<.25||speed>4)return null;
 return Math.max(0,duration-out+elapsed*speed);
}
/** Real reverse PCM16 preview only. Export continues to use Float32 PCM.
 * Interleave channels without modifying the source or allocating reversed
 * Float32 copies. The caller bounds the original+WAV allocation. */
export function reversePreviewWav(source:AudioBuffer):ArrayBuffer{
 const {length,numberOfChannels:channels,sampleRate:rate}=source;
 if(!Number.isSafeInteger(length)||length<=0||![1,2].includes(channels)||!Number.isSafeInteger(rate)||rate<8000||rate>48000||
    length*channels*6+44>REVERSE_PREVIEW_BUDGET)throw Error("Обратный звук превышает лимит предпросмотра.");
 const dataBytes=length*channels*2;
 const bytes=new ArrayBuffer(44+dataBytes),v=new DataView(bytes);
 const word=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 word(0,"RIFF");v.setUint32(4,36+dataBytes,true);word(8,"WAVE");word(12,"fmt ");
 v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);
 v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);
 word(36,"data");v.setUint32(40,dataBytes,true);
 const pcm=Array.from({length:channels},(_,c)=>source.getChannelData(c));
 for(let i=0;i<length;i++)for(let c=0;c<channels;c++){
  const sample=pcm[c]![length-1-i]!;
  const s=Number.isFinite(sample)?Math.max(-1,Math.min(1,sample)):0;
  v.setInt16(44+(i*channels+c)*2,Math.round(s<0?s*32768:s*32767),true);
 }
 return bytes;
}
export async function loadReversePreview(blob:Blob,duration:number,signal:AbortSignal):Promise<{blob:Blob;duration:number}>{
 if(signal.aborted)throw Error("Предпросмотр отменён.");
 if(!/^(audio|video)\//i.test(blob.type)||!canDecodeWaveformInMemory(blob.size,duration)||
    blob.size+duration*48000*2*6+44>REVERSE_PREVIEW_BUDGET)throw Error("Клип слишком большой для обратного предпросмотра.");
 if(typeof AudioContext==="undefined")throw Error("Декодер звука недоступен.");
 const audio=new AudioContext({sampleRate:48000});
 try{
  const bytes=await awaitEditorExportStep(new Promise<ArrayBuffer>((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Звук не прочитан."));
   reader.onerror=()=>reject(Error("Звук не прочитан."));reader.onabort=()=>reject(Error("Чтение отменено."));
   reader.readAsArrayBuffer(blob);
  }),8000,signal,"Звук не прочитан.");
  const decoded=await awaitEditorExportStep(audio.decodeAudioData(bytes),12000,signal,"Не удалось декодировать обратный звук.");
  if(signal.aborted||!Number.isFinite(decoded.duration)||decoded.duration>duration+.25||
     blob.size+decoded.length*decoded.numberOfChannels*6+44>REVERSE_PREVIEW_BUDGET)throw Error("Обратный звук превышает лимит предпросмотра.");
  return {blob:new Blob([reversePreviewWav(decoded)],{type:"audio/wav"}),duration:decoded.duration};
 }finally{try{void audio.close().catch(()=>undefined);}catch{/* already closed */}}
}
