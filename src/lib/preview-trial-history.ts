import {cameraPassportContext} from "./camera-passport";
import {stabilizationTrialKey,type StabilizationTrial} from "./stabilization-trial-plan";
import type {StabilizationProbeResult} from "./stabilization-probe";
const KEY="multicam-preview-attempts-v1";
const LIMIT=2048,MAX_CHARS=384000;
export type PreviewAttemptHistory={sensor:Map<string,number>;image:Map<string,number>};
export const emptyPreviewAttempts=():PreviewAttemptHistory=>({sensor:new Map(),image:new Map()});
function validKey(key:unknown):key is string{
 if(typeof key!=="string"||key.length>1024)return false;
 try{
  const row=JSON.parse(key);
  return Array.isArray(row)&&row.length===4&&typeof row[0]==="string"&&row[0].length>0&&row[0].length<=512&&
    row.slice(1).every(v=>Number.isSafeInteger(v)&&v>0)&&JSON.stringify(row)===key;
 }catch{return false;}
}
function cleanRows(value:unknown):[string,number][]{
 if(!Array.isArray(value))return [];
 return value.slice(-LIMIT).filter((v):v is [string,number]=>Array.isArray(v)&&v.length===2&&validKey(v[0])&&Number.isSafeInteger(v[1])&&v[1]>0&&v[1]<=10000);
}
export function readPreviewAttempts():PreviewAttemptHistory{
 try{
  const raw=localStorage.getItem(KEY);if(!raw||raw.length>MAX_CHARS)return emptyPreviewAttempts();
  const obj=JSON.parse(raw);
  if(obj?.context!==cameraPassportContext())return emptyPreviewAttempts();
  return {sensor:new Map(cleanRows(obj.sensor)),image:new Map(cleanRows(obj.image))};
 }catch{return emptyPreviewAttempts();}
}
export function recordPreviewAttempt(history:PreviewAttemptHistory,trial:StabilizationTrial,requireImage:boolean):void{
 const map=requireImage?history.image:history.sensor,key=stabilizationTrialKey(trial);
 if(!validKey(key))return;
 const count=Math.min(10000,(map.get(key)??0)+1);
 map.delete(key);map.set(key,count);
 if(map.size>LIMIT){const oldest=map.keys().next().value;if(oldest!==undefined)map.delete(oldest);}
}
export function savePreviewAttempts(history:PreviewAttemptHistory):void{
 try{
  const sensor=cleanRows([...history.sensor]),image=cleanRows([...history.image]);
  const encode=()=>JSON.stringify({context:cameraPassportContext(),sensor,image});
  let raw=encode();
  while(raw.length>MAX_CHARS&&(sensor.length||image.length)){
   if(sensor.length>=image.length)sensor.shift();else image.shift();raw=encode();
  }
  if(raw.length<=MAX_CHARS)localStorage.setItem(KEY,raw);
 }catch{/* Scheduling hint only: observations remain independent. */}
}
/** Display all saved evidence without mounting hundreds of detailed rows.
 * The array is in storage order; newest rows are shown first. */
export const PREVIEW_EVIDENCE_PAGE_SIZE=6;
export function previewEvidencePage(rows:readonly StabilizationProbeResult[],requested:number){
 const pages=Math.max(1,Math.ceil(rows.length/PREVIEW_EVIDENCE_PAGE_SIZE));
 const page=Math.max(0,Math.min(pages-1,Number.isSafeInteger(requested)?requested:0));
 const end=rows.length-page*PREVIEW_EVIDENCE_PAGE_SIZE;
 return {page,pages,rows:rows.slice(Math.max(0,end-PREVIEW_EVIDENCE_PAGE_SIZE),end).reverse()};
}
