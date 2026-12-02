import {registerPlugin} from "@capacitor/core";
import {bounded} from "./async";
import {cameraPassportContext} from "./camera-passport";
import type {CameraAuditCheckpoint} from "./first-run-camera-audit";
import {nativeFpsCandidates,uniquePublicCameraProfiles} from "./native-mode-selection";
import type {NativeCameraProfile} from "./native";
export interface EncoderProbeMode {name:string;mime:string;width:number;height:number;fps:number}
export interface EncoderProbeProof extends EncoderProbeMode {submitted:4;encoded:4;bytes:number;complete:true;inputEnded:true;outputEnded:true;formatMatches:true;checkedAt:number}
const KEY="multicam-encoder-probe-v1";
const mimes=["video/avc","video/hevc","video/x-vnd.on2.vp9","video/av01"];
export const encoderProbeKey=(m:EncoderProbeMode)=>JSON.stringify([m.name,m.mime,m.width,m.height,m.fps]);
function validMode(m:EncoderProbeMode):boolean{
 return !!m&&typeof m.name==="string"&&m.name.length>0&&m.name.length<=256&&mimes.includes(m.mime)&&
 Number.isSafeInteger(m.width)&&Number.isSafeInteger(m.height)&&m.width>=160&&m.height>=120&&m.width<=3840&&m.height<=3840&&m.width*m.height<=3840*2160&&m.width%2===0&&m.height%2===0&&[24,25,30,60].includes(m.fps);
}
/** Round-robin unique candidates so one large lens catalogue cannot exhaust the shared cap. */
function fairEncoderRows<T>(groups:readonly (readonly T[])[],key:(row:T)=>string):T[]{
 const seen=new Set<string>(),result:T[]=[];
 const max=Math.max(0,...groups.map(group=>group.length));
 for(let i=0;i<max&&result.length<256;i++)for(const group of groups){
  const row=group[i];if(row===undefined)continue;
  const id=key(row);if(seen.has(id))continue;
  seen.add(id);result.push(row);if(result.length===256)return result;
 }
 return result;
}
export function encoderProbePlan(audit:CameraAuditCheckpoint|null):EncoderProbeMode[]{
 const groups:EncoderProbeMode[][]=[];
 if(!audit||audit.schema!==2||!Array.isArray(audit.activeCameraIds))return [];
 for(const id of [...new Set(audit.activeCameraIds.filter(id=>typeof id==="string"&&id.length>0&&id.length<=512))].slice(0,64)){
  const camera=audit.cameras?.[id];
  if(!camera||camera.cameraId!==id||camera.state!=="metadata-collected"||camera.codecState!=="complete"||!camera.codecCheckedAt)continue;
  const modes=new Map<string,EncoderProbeMode>();
  for(const check of (Array.isArray(camera.codecChecks)?camera.codecChecks:[]).slice(0,24)){
   if(check?.status!=="declared-compatible")continue;
   for(const encoder of (Array.isArray(check.encoders)?check.encoders:[]).slice(0,4)){
    if(encoder?.declaredOnly!==true)continue;
    const mode={name:encoder.name,mime:encoder.mime,width:check.width,height:check.height,fps:check.fpsRequested};
    if(validMode(mode))modes.set(encoderProbeKey(mode),mode);
   }
  }
  groups.push([...modes.values()]);
 }
 return fairEncoderRows(groups,encoderProbeKey);
}
export function validEncoderProbeProof(value:unknown):value is EncoderProbeProof{
 if(!value||typeof value!=="object")return false;
 const p=value as EncoderProbeProof;
 return validMode(p)&&p.complete===true&&p.inputEnded===true&&p.outputEnded===true&&p.formatMatches===true&&p.submitted===4&&p.encoded===4&&Number.isSafeInteger(p.bytes)&&p.bytes>0&&Number.isSafeInteger(p.checkedAt)&&p.checkedAt>0;
}
export function readEncoderProbeProofs():EncoderProbeProof[]{
 try{const raw=localStorage.getItem(KEY);if(!raw||raw.length>262144)return [];const rows:unknown=JSON.parse(raw);return Array.isArray(rows)?rows.slice(-256).filter(validEncoderProbeProof):[];}catch{return [];}
}
export function encoderProbeConfirmed(mode:EncoderProbeMode,proofs:readonly EncoderProbeProof[]):boolean{
 return proofs.some(p=>validEncoderProbeProof(p)&&encoderProbeKey(p)===encoderProbeKey(mode));
}
const bridge=registerPlugin<{diagnosticEncoderProbe(options:EncoderProbeMode&{token:string}):Promise<unknown>;cancelDiagnosticFrameDecode(options:{token:string}):Promise<void>}>("NativeCapture");
export async function runEncoderProbe(mode:EncoderProbeMode,signal:AbortSignal,
 deps:{run:(options:EncoderProbeMode&{token:string})=>Promise<unknown>;cancel:(options:{token:string})=>Promise<void>;token:()=>string}={
 run:options=>bridge.diagnosticEncoderProbe(options),cancel:options=>bridge.cancelDiagnosticFrameDecode(options),
 token:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")
 }):Promise<EncoderProbeProof>{
 if(!validMode(mode)||signal.aborted)throw Error("Проба недоступна");
 const token=deps.token();if(!/^[a-f0-9]{32}$/.test(token))throw Error("Некорректный ID");
 const cancel=()=>{void deps.cancel({token}).catch(()=>undefined);};
 signal.addEventListener("abort",cancel,{once:true});
 try{
  const reply=await bounded(deps.run({...mode,token}),18000,"Кодировщик не ответил");
  const proof={...(reply&&typeof reply==="object"?reply:{}),checkedAt:Date.now()};
  if(signal.aborted||!validEncoderProbeProof(proof)||encoderProbeKey(proof)!==encoderProbeKey(mode))throw Error("Проба не подтверждена");
  const rows=readEncoderProbeProofs().filter(p=>encoderProbeKey(p)!==encoderProbeKey(mode));
  localStorage.setItem(KEY,JSON.stringify([...rows,proof].slice(-256)));return proof;
 }finally{signal.removeEventListener("abort",cancel);cancel();}
}

/** Select at most three distinct unfinished exact modes. A fresh safety
 * check happens before each native trial, and failure stops the batch. */
export function pendingEncoderProbeModes(modes:readonly EncoderProbeMode[],proofs:readonly EncoderProbeProof[],limit:number,attempts:ReadonlyMap<string,number>=new Map()):EncoderProbeMode[]{
 if(!Number.isSafeInteger(limit)||limit<=0)return [];
 const seen=new Set<string>();
 return modes.filter(m=>{
  if(!validMode(m))return false;
  const key=encoderProbeKey(m);
  if(seen.has(key)||encoderProbeConfirmed(m,proofs))return false;
  seen.add(key);return true;
 }).sort((a,b)=>(attempts.get(encoderProbeKey(a))??0)-(attempts.get(encoderProbeKey(b))??0)).slice(0,Math.min(3,limit));
}
export async function runEncoderProbeBatch(modes:readonly EncoderProbeMode[],signal:AbortSignal,deps:{
 before:(mode:EncoderProbeMode)=>Promise<boolean>;
 run:(mode:EncoderProbeMode,signal:AbortSignal)=>Promise<EncoderProbeProof>;
 completed:(proof:EncoderProbeProof)=>void;
}):Promise<number>{
 let done=0;
 for(const mode of pendingEncoderProbeModes(modes,[],3)){
  if(signal.aborted||!await deps.before(mode)||signal.aborted)break;
  const proof=await deps.run(mode,signal);
  if(signal.aborted||!validEncoderProbeProof(proof)||encoderProbeKey(mode)!==encoderProbeKey(proof))throw Error("Проба не подтверждена");
  done++;deps.completed(proof);
 }
 return done;
}

export type EncoderQueryMode={width:number;height:number;fps:number};
export const encoderQueryKey=(m:EncoderQueryMode)=>JSON.stringify([m.width,m.height,m.fps]);
export function encoderQueryModes(modes:readonly EncoderProbeMode[],profiles:readonly NativeCameraProfile[]=[]):EncoderQueryMode[]{
 const defaults:EncoderQueryMode[]=[{width:1920,height:1080,fps:30},{width:1280,height:720,fps:30},{width:1920,height:1080,fps:60},{width:2560,height:1440,fps:30},{width:3840,height:2160,fps:30},{width:3840,height:2160,fps:60}];
 // Queries are requests, not declarations or measured support. Include exact
 // cinematic rates and common portrait/SD sizes without inferring compatibility.
 for(const [width,height] of [[640,360],[640,480],[1280,720],[720,1280],[1920,1080],[1080,1920],[2560,1440],[3840,2160]] as const)
  for(const fps of [24,25,30,60])defaults.push({width,height,fps});
 const rows=new Map(defaults.map(m=>[encoderQueryKey(m),m]));
 for(const mode of modes)if(validMode(mode)){
  const {width,height,fps}=mode;const row={width,height,fps};rows.set(encoderQueryKey(row),row);
 }
 // Real public Camera2 output sizes add exact candidates; no sensor/codec
 // support is asserted by a query. Exclude ambiguous IDs and unsafe sizes.
 for(const row of cameraEncoderQueryModes(profiles))rows.set(encoderQueryKey(row),row);
 return [...rows.values()].slice(0,256);
}
/** Exact sensor-declared requests for one public camera or all public cameras.
 * A missing/ambiguous camera ID is not permission to use another lens. */
export function cameraEncoderQueryModes(profiles:readonly NativeCameraProfile[],cameraId?:string):EncoderQueryMode[]{
 const groups:EncoderQueryMode[][]=[];
 for(const profile of uniquePublicCameraProfiles(profiles)){
  if(cameraId!==undefined&&profile.cameraId!==cameraId)continue;
  const rows=new Map<string,EncoderQueryMode>();
  for(const size of (Array.isArray(profile.videoOutputSizes)?profile.videoOutputSizes:[]).slice(0,128)){
   if(!size||typeof size!=="object")continue;
   const {width,height}=size;
   if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<160||height<120||width>3840||height>3840||width*height>3840*2160||width%2||height%2)continue;
   for(const fps of nativeFpsCandidates(profile,width+"x"+height)){
    const row={width,height,fps};rows.set(encoderQueryKey(row),row);
   }
   if(rows.size>=256)break;
  }
  groups.push([...rows.values()].slice(0,256));
 }
 return fairEncoderRows(groups,encoderQueryKey);
}
export function nextEncoderDeclarationQueries(modes:readonly EncoderQueryMode[],completed:ReadonlySet<string>,attempts:ReadonlyMap<string,number>):EncoderQueryMode[]{
 return modes.filter(m=>!completed.has(encoderQueryKey(m))).sort((a,b)=>(attempts.get(encoderQueryKey(a))??0)-(attempts.get(encoderQueryKey(b))??0)).slice(0,4);
}
export function encoderQueryMatches(request:EncoderQueryMode,response:EncoderQueryMode):boolean{
 return !!response&&request.width===response.width&&request.height===response.height&&request.fps===response.fps;
}

/** An exact empty declaration is valid; malformed rows must not erase
 * a previously valid declaration or count as a completed query. */
export function validEncoderDeclarationResponse(request:EncoderQueryMode,response:import("./native").NativeEncoderSupport):boolean{
 return encoderQueryMatches(request,response)&&Array.isArray(response.encoders)&&response.encoders.every(e=>
  !!e&&typeof e.encoderName==="string"&&e.encoderName.length>0&&e.encoderName.length<=256&&typeof e.mime==="string"&&e.mime.length>0&&typeof e.declaredSizeRate==="boolean");
}
export function mergeEncoderProbeModes(...groups:readonly (readonly EncoderProbeMode[])[]):EncoderProbeMode[]{
 const modes=new Map<string,EncoderProbeMode>();
 for(const group of groups)for(const mode of group)if(validMode(mode))modes.set(encoderProbeKey(mode),mode);
 return [...modes.values()].slice(0,256);
}
export function encoderModesFromQuery(request:EncoderQueryMode,response:import("./native").NativeEncoderSupport):EncoderProbeMode[]{
 if(!encoderQueryMatches(request,response)||!Array.isArray(response.encoders))return [];
 return mergeEncoderProbeModes(response.encoders.slice(0,256).filter(e=>e?.declaredSizeRate===true).map(e=>({name:e.encoderName,mime:e.mime,width:request.width,height:request.height,fps:request.fps})));
}

const CANDIDATE_KEY="multicam-encoder-candidates-v1";
export function readEncoderCandidates():EncoderProbeMode[]{
 try{
  const raw=localStorage.getItem(CANDIDATE_KEY);
  if(!raw||raw.length>262144)return [];
  const value=JSON.parse(raw);
  return value?.context===cameraPassportContext()&&Array.isArray(value.modes)?mergeEncoderProbeModes(value.modes.slice(0,256)):[];
 }catch{return [];}
}
export function saveEncoderCandidates(modes:readonly EncoderProbeMode[]):void{
 try{
  const safe=mergeEncoderProbeModes(modes).map(({name,mime,width,height,fps})=>({name,mime,width,height,fps}));
  localStorage.setItem(CANDIDATE_KEY,JSON.stringify({context:cameraPassportContext(),modes:safe}));
 }catch{/* Candidate cache only; measured evidence stays independent. */}
}
export function replaceEncoderQueryCandidates(previous:readonly EncoderProbeMode[],request:EncoderQueryMode,response:import("./native").NativeEncoderSupport):EncoderProbeMode[]{
 if(!validEncoderDeclarationResponse(request,response))return mergeEncoderProbeModes(previous);
 const key=encoderQueryKey(request);
 return mergeEncoderProbeModes(encoderModesFromQuery(request,response),previous.filter(m=>encoderQueryKey(m)!==key));
}


const ENCODER_ATTEMPTS_KEY="multicam-encoder-attempts-v1";
const ENCODER_ATTEMPTS_LIMIT=256;
/** Scheduling history only. Failed/cancelled attempts never become proof. */
export function readEncoderAttempts():Map<string,number>{
 try{
  const raw=localStorage.getItem(ENCODER_ATTEMPTS_KEY);if(!raw||raw.length>262144)return new Map();
  const parsed=JSON.parse(raw);
  if(parsed?.context!==cameraPassportContext()||!Array.isArray(parsed.rows))return new Map();
  const rows=new Map<string,number>();
  for(const row of parsed.rows.slice(-ENCODER_ATTEMPTS_LIMIT)){
   if(!Array.isArray(row)||row.length!==2||typeof row[0]!=="string"||row[0].length>1024||!Number.isSafeInteger(row[1])||row[1]<1||row[1]>10000)continue;
   rows.set(row[0],row[1]);
  }
  return rows;
 }catch{return new Map();}
}
export function recordEncoderAttempt(mode:EncoderProbeMode):void{
 if(!validMode(mode))return;
 try{
  const rows=readEncoderAttempts(),key=encoderProbeKey(mode),count=Math.min(10000,(rows.get(key)??0)+1);
  rows.delete(key);rows.set(key,count);
  localStorage.setItem(ENCODER_ATTEMPTS_KEY,JSON.stringify({context:cameraPassportContext(),rows:[...rows].slice(-ENCODER_ATTEMPTS_LIMIT)}));
 }catch{/* History is not evidence and must not block an actual probe. */}
}
export function clearEncoderAttempts():void{
 try{localStorage.removeItem(ENCODER_ATTEMPTS_KEY);}catch{/* no stored history */}
}


/** Fresh exact declarations can retire a candidate without deleting historical proof. */
export function encoderCandidateStillDeclared(mode:EncoderProbeMode,response:import("./native").NativeEncoderSupport):boolean|null{
 const request={width:mode.width,height:mode.height,fps:mode.fps};
 if(!validEncoderDeclarationResponse(request,response))return null;
 return encoderModesFromQuery(request,response).some(m=>encoderProbeKey(m)===encoderProbeKey(mode));
}


/** Metadata-only scan. A successful exact empty response is a completed
 * query, never evidence that a camera/encoder recording works. */
export async function queryEncoderDeclarationsBatch(
 modes:readonly EncoderQueryMode[],signal:AbortSignal,
 deps:{query:(mode:EncoderQueryMode)=>Promise<import("./native").NativeEncoderSupport>;active:()=>boolean;accepted:(mode:EncoderQueryMode,response:import("./native").NativeEncoderSupport)=>void}
):Promise<{completed:number;failed:number}>{
 let completed=0,failed=0;const seen=new Set<string>();
 for(const mode of modes.slice(0,4)){
  if(signal.aborted||!deps.active())break;
  const key=encoderQueryKey(mode);
  if(seen.has(key))continue;seen.add(key);
  try{
   const response=await bounded(deps.query(mode),5000,"MediaCodec declaration");
   if(signal.aborted||!deps.active())break;
   if(!validEncoderDeclarationResponse(mode,response)){failed++;continue;}
   deps.accepted(mode,response);completed++;
  }catch{if(signal.aborted||!deps.active())break;failed++;}
 }
 return {completed,failed};
}


// A completed declaration is only recent metadata, not a practical proof.
// Keep a small context-bound timestamped history, including empty replies.
const DECLARATION_HISTORY_KEY="multicam-encoder-declarations-v1";
export const DECLARATION_TTL=24*60*60*1000;
export function recentEncoderDeclarations(rows:ReadonlyMap<string,number>,now=Date.now()):Map<string,number>{
 return new Map([...rows].filter(([,time])=>Number.isSafeInteger(time)&&time>0&&time<=now&&now-time<DECLARATION_TTL));
}
export function readEncoderDeclarationHistory(now=Date.now()):Map<string,number>{
 try{
  const raw=localStorage.getItem(DECLARATION_HISTORY_KEY);
  if(!raw||raw.length>32768)return new Map();
  const value=JSON.parse(raw);
  if(value?.context!==cameraPassportContext()||!Array.isArray(value.rows))return new Map();
  const result=new Map<string,number>();
  for(const row of value.rows.slice(-256)){
   if(!Array.isArray(row)||row.length!==2||typeof row[0]!=="string"||row[0].length>64||!Number.isSafeInteger(row[1])||row[1]>now||now-row[1]>=DECLARATION_TTL)continue;
   let parts:unknown;try{parts=JSON.parse(row[0]);}catch{continue;}
   if(!Array.isArray(parts)||parts.length!==3||!parts.every(Number.isSafeInteger))continue;
   const [width,height,fps]=parts;
   if(width<160||height<120||width>3840||height>3840||width*height>3840*2160||width%2||height%2||![24,25,30,60].includes(fps))continue;
   result.set(encoderQueryKey({width,height,fps}),row[1]);
  }
  return result;
 }catch{return new Map();}
}
export function recordEncoderDeclaration(mode:EncoderQueryMode,now=Date.now()):void{
 try{
  const rows=readEncoderDeclarationHistory(now),key=encoderQueryKey(mode);
  rows.delete(key);rows.set(key,now);
  localStorage.setItem(DECLARATION_HISTORY_KEY,JSON.stringify({context:cameraPassportContext(),rows:[...rows].slice(-256)}));
 }catch{/* no persistent metadata; current session still works */}
}
export function clearEncoderDeclarationHistory():void{
 try{localStorage.removeItem(DECLARATION_HISTORY_KEY);}catch{/* no stored metadata */}
}
