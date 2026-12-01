import {awaitEditorExportStep} from "./editor-export-deadline";
export type EditorOutputContainer="video/webm"|"video/mp4";
export function editorOutputContainer(mime:string):{type:EditorOutputContainer;extension:"webm"|"mp4"}{
 const type=mime.split(";")[0]?.trim().toLowerCase();
 if(type==="video/mp4")return {type,extension:"mp4"};
 if(type==="video/webm")return {type,extension:"webm"};
 throw Error("Неизвестный контейнер экспорта.");
}
/** Check actual header bytes, not a renamed Blob. This is not a full
 * decoder or a measurement of encoded frame rate or codec profile. */
export function hasEditorContainerHeader(bytes:Uint8Array,type:EditorOutputContainer):boolean{
 if(type==="video/webm")return bytes.length>=4&&bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3;
 if(bytes.length<16)return false;
 const size=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0);
 return size>=16&&bytes[4]===102&&bytes[5]===116&&bytes[6]===121&&bytes[7]===112;
}
export async function verifyEditorOutputContainer(blob:Blob,requestedMime:string,actualMime:string,signal:AbortSignal):Promise<void>{
 const {type}=editorOutputContainer(requestedMime);
 if(signal.aborted)throw Error("Экспорт отменён");
 if(actualMime&&editorOutputContainer(actualMime).type!==type)throw Error("Кодировщик вернул другой контейнер.");
 if(blob.type!==type||blob.size<1024)throw Error("Некорректный файл экспорта.");
 const bytes=await awaitEditorExportStep(new Promise<ArrayBuffer>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>reader.result instanceof ArrayBuffer?resolve(reader.result):reject(Error("Не удалось прочитать заголовок."));
  reader.onerror=()=>reject(Error("Не удалось прочитать заголовок."));
  reader.onabort=()=>reject(Error("Чтение отменено."));
  reader.readAsArrayBuffer(blob.slice(0,32));
 }),3000,signal,"Заголовок экспорта не прочитан.");
 if(!hasEditorContainerHeader(new Uint8Array(bytes),type))throw Error("Файл не соответствует выбранному контейнеру.");
}
