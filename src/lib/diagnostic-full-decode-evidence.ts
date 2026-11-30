import {validExportObservation,sameDiagnosticExportFile,type DiagnosticExportObservation} from "./diagnostic-media-observations";
export interface DiagnosticWebmDecodeProof {output:DiagnosticExportObservation;frames:number;checkedAt:number}
export const WEBM_DECODE_KEY="multicam-diagnostic-webm-decode-v1";
export function validWebmDecodeProof(value:unknown):value is DiagnosticWebmDecodeProof{
 if(!value||typeof value!=="object")return false;
 const x=value as DiagnosticWebmDecodeProof;
 return validExportObservation(x.output)&&!!x.output.outputClipId&&Number.isSafeInteger(x.frames)&&x.frames>=2&&x.frames<=600&&Number.isSafeInteger(x.checkedAt)&&x.checkedAt>=x.output.checkedAt;
}
export function readDiagnosticWebmDecodeProofs():DiagnosticWebmDecodeProof[]{
 try{
  const raw=localStorage.getItem(WEBM_DECODE_KEY);if(!raw||raw.length>65536)return [];
  const rows:unknown=JSON.parse(raw);
  return Array.isArray(rows)?rows.slice(-64).filter(validWebmDecodeProof):[];
 }catch{return [];}
}
export function matchingWebmDecodeProof(row:DiagnosticExportObservation,proofs:readonly DiagnosticWebmDecodeProof[]):DiagnosticWebmDecodeProof|null{
 if(!row.outputClipId)return null;
 const matches=proofs.slice(-64).filter(validWebmDecodeProof).filter(x=>x.output.outputClipId===row.outputClipId);
 if(!matches.length||matches.some(x=>!sameDiagnosticExportFile(x.output,row)||x.frames!==matches[0]!.frames))return null;
 return matches.sort((a,b)=>b.checkedAt-a.checkedAt)[0]??null;
}
