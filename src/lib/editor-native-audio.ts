import {Capacitor,registerPlugin} from "@capacitor/core";
import {awaitEditorExportStep} from "./editor-export-deadline";
import {readChunk} from "./native-diagnostic-download";
const CHUNK=256*1024,MAX_INPUT=32*1024*1024,MAX_PCM=96*1024*1024;
type Command={token:string;action:"begin"|"append"|"decode"|"read";allowVideo?:boolean;bytes?:number;offset?:number;size?:number;data?:string};
type Reply={accepted?:boolean;written?:number;noAudio?:boolean;videoDurationUs?:number;frames?:number;rate?:number;channels?:number;bytes?:number;offset?:number;data?:string};
export interface NativePcmSource{size:number;rate:number;channels:number;frames:number;read:(start:number,end:number)=>Promise<ArrayBuffer>;release?:()=>Promise<void>}
interface Bridge{command:(command:Command)=>Promise<Reply>;cancel:(command:{token:string})=>Promise<void>}
const bridge=registerPlugin<Bridge>("EditorAudioDecode");
export interface NativeAudioLease{open:(blob:Blob,duration:number)=>Promise<NativePcmSource|null>;close:()=>void}
export function nativeEditorAudioLease(signal:AbortSignal,api:Bridge=bridge,makeToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("")):NativeAudioLease{
 const tokens=new Set<string>();let closed=false;let opening=false;
 const active=()=>{if(closed||signal.aborted)throw Error("Экспорт звука отменён.");};
 const cancel=(token:string)=>{tokens.delete(token);void api.cancel({token}).catch(()=>undefined);};
 const close=()=>{closed=true;signal.removeEventListener("abort",close);for(const token of tokens)cancel(token);};
 signal.addEventListener("abort",close,{once:true});
 return {close,async open(blob,duration){
  active();if(opening)throw Error("Предыдущий аудиоисточник ещё загружается.");
  if(blob.size<=0||blob.size>MAX_INPUT||!Number.isFinite(duration)||duration<=0||duration>600||tokens.size>=3)throw Error("Источник превышает предел локального декодера Android.");
  const token=makeToken();if(!/^[a-f0-9]{32}$/.test(token)||tokens.has(token))throw Error("Неверный идентификатор декодера.");
  tokens.add(token);opening=true;
  const send=async(command:Omit<Command,"token">,timeout=8000)=>{active();const result=await awaitEditorExportStep(api.command({...command,token}),timeout,signal,"Android не завершил обработку звука.");active();return result;};
  try{
   const begin=await send({action:"begin",bytes:blob.size,...(/^video\/(mp4|webm)(;|$)/i.test(blob.type)?{allowVideo:true}:{})});if(begin.accepted!==true)throw Error("Android не принял звук.");
   for(let offset=0;offset<blob.size;offset+=CHUNK){
    active();const bytes=new Uint8Array(await awaitEditorExportStep(readChunk(blob.slice(offset,offset+CHUNK)),8000,signal,"Звуковой блок не прочитан."));
    if(bytes.length!==Math.min(CHUNK,blob.size-offset))throw Error("Неполный исходник.");
    let data="";for(const b of bytes)data+=String.fromCharCode(b);
    const ack=await send({action:"append",offset,data:btoa(data)});if(ack.written!==offset+bytes.length)throw Error("Неполная передача звука.");
   }
   const decoded=await send({action:"decode"},95000),{frames,rate,channels,bytes}=decoded;
   if(decoded.noAudio===true){
    const videoDuration=decoded.videoDurationUs;
    if(!/^video\/(mp4|webm)(;|$)/i.test(blob.type)||typeof videoDuration!=="number"||!Number.isSafeInteger(videoDuration)||videoDuration<=0||
     Math.abs(videoDuration/1e6-duration)>.25||frames!==undefined||rate!==undefined||channels!==undefined||bytes!==undefined)
      throw Error("Отсутствие звука не подтверждено.");
    tokens.delete(token);return null;
   }
   if(typeof frames!=="number"||!Number.isSafeInteger(frames)||frames<=0||typeof rate!=="number"||!Number.isSafeInteger(rate)||rate<8000||rate>192000||(channels!==1&&channels!==2)||bytes!==frames*channels*2||bytes>MAX_PCM||Math.abs(frames/rate-duration)>.25)throw Error("Декодированный звук не совпадает с исходником.");
   return {size:bytes,frames,rate,channels,async release(){
    if(!tokens.has(token))return;
    // Wait until Android has accepted cleanup before reusing the lease slot.
    await awaitEditorExportStep(api.cancel({token}),8000,signal,"Android не освободил временный звук.");
    tokens.delete(token);
   },async read(start,end){
    active();if(!tokens.has(token)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>bytes||end-start>CHUNK)throw Error("Неверный диапазон звука.");
    const row=await send({action:"read",offset:start,size:end-start});
    if(!tokens.has(token))throw Error("Звуковой источник освобождён.");
    if(row.offset!==start||typeof row.data!=="string"||row.data.length>Math.ceil((end-start)/3)*4)throw Error("Неверный ответ аудиодекодера.");
    const data=atob(row.data);if(data.length!==end-start)throw Error("Неполный PCM.");
    const buffer=new Uint8Array(data.length);for(let i=0;i<data.length;i++)buffer[i]=data.charCodeAt(i);
    return buffer.buffer;
   }};
  }catch(error){cancel(token);throw error;}
  finally{opening=false;}
 }};
}
export function availableNativeAudioLease(signal:AbortSignal):NativeAudioLease|undefined{
 return Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable("EditorAudioDecode")?nativeEditorAudioLease(signal):undefined;
}
