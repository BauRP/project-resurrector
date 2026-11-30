import {validNativeSelection} from "./native-mode-selection";
import type {NativeCameraProfile} from "./native";
type Mode={cameraId:string;size:string;fps:number};
const KEY="multicam-native-lens-preferences-v1";
const AUDIO="multicam-native-audio-preference-v1";
const TOOLS="multicam-settings-tool-v1";
type Tool="native"|"diagnostics";
function validMode(value:unknown):value is Mode{
 if(!value||typeof value!=="object")return false;
 const m=value as Mode;
 return typeof m.cameraId==="string"&&m.cameraId.length>0&&m.cameraId.length<=256&&
   typeof m.size==="string"&&/^\d{3,4}x\d{3,4}$/.test(m.size)&&[24,25,30,60].includes(m.fps);
}
function readModes():Mode[]{
 try{
  const raw=localStorage.getItem(KEY);
  if(!raw||raw.length>32768)return [];
  const rows:unknown=JSON.parse(raw);
  return Array.isArray(rows)?rows.slice(-64).filter(validMode):[];
 }catch{return [];}
}
export function rememberNativeLensMode(camera:NativeCameraProfile|undefined,size:string,fps:number):boolean{
 if(!camera)return false;
 const row={cameraId:camera.cameraId,size,fps};
 const actual=validNativeSelection(camera,size,fps);
 if(!validMode(row)||actual.size!==size||actual.fps!==fps)return false;
 try{
  localStorage.setItem(KEY,JSON.stringify([...readModes().filter(x=>x.cameraId!==row.cameraId),row].slice(-64)));
  return true;
 }catch{return false;}
}
export function restoreNativeLensMode(camera:NativeCameraProfile|undefined,fallbackSize:string,fallbackFps:number){
 const saved=camera&&readModes().find(x=>x.cameraId===camera.cameraId);
 // Revalidate current declarations; a remembered mode is not recording proof.
 return validNativeSelection(camera,saved?.size??fallbackSize,saved?.fps??fallbackFps);
}
export function readNativeAudioPreference():boolean{
 try{return localStorage.getItem(AUDIO)!=="off";}catch{return true;}
}
export function rememberNativeAudioPreference(enabled:boolean):void{
 try{localStorage.setItem(AUDIO,enabled?"on":"off");}catch{}
}
export function readSettingsTool():Tool|null{
 try{const x=localStorage.getItem(TOOLS);return x==="native"||x==="diagnostics"?x:null;}catch{return null;}
}
export function rememberSettingsTool(tool:Tool|null):void{
 try{if(tool)localStorage.setItem(TOOLS,tool);else localStorage.removeItem(TOOLS);}catch{}
}
