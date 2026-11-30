import {it,expect,vi} from "vitest";
import {rememberNativeLensMode,restoreNativeLensMode,readNativeAudioPreference,rememberNativeAudioPreference,readSettingsTool,rememberSettingsTool} from "./native-camera-preferences";
import type {NativeCameraProfile} from "./native";
const camera=(cameraId:string)=>({cameraId,sizes:["1920x1080","1280x720"],fpsRanges:["24-60"],videoOutputSizes:[{width:1920,height:1080,theoreticalMaxFps:30},{width:1280,height:720,theoreticalMaxFps:60}]}) as NativeCameraProfile;
function storage(){
 const map=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)});
 return map;
}
it("recovers the explicit mode of each lens independently and revalidates it against changed Android declarations",()=>{
 storage();
 try{
  expect(rememberNativeLensMode(camera("rear"),"1920x1080",30)).toBe(true);
  expect(rememberNativeLensMode(camera("front"),"1280x720",60)).toBe(true);
  expect(restoreNativeLensMode(camera("rear"),"1280x720",60)).toMatchObject({size:"1920x1080",fps:30});
  expect(restoreNativeLensMode(camera("front"),"1920x1080",30)).toMatchObject({size:"1280x720",fps:60});
  const changed={...camera("front"),fpsRanges:["24-30"]};
  expect(restoreNativeLensMode(changed,"1920x1080",30)).toMatchObject({size:"1280x720",fps:30});
  expect(rememberNativeLensMode(changed,"1280x720",60)).toBe(false);
  expect(restoreNativeLensMode(undefined,"1920x1080",30)).toMatchObject({size:"",fps:0});
 }finally{vi.unstubAllGlobals();}
});
it("retains explicit audio and tools choices without restoring capture ownership",()=>{
 const map=storage();
 try{
  expect(readNativeAudioPreference()).toBe(true);
  rememberNativeAudioPreference(false);expect(readNativeAudioPreference()).toBe(false);
  rememberNativeAudioPreference(true);expect(readNativeAudioPreference()).toBe(true);
  rememberSettingsTool("diagnostics");expect(readSettingsTool()).toBe("diagnostics");
  rememberSettingsTool(null);expect(readSettingsTool()).toBeNull();
  map.set("multicam-settings-tool-v1","recording");expect(readSettingsTool()).toBeNull();
 }finally{vi.unstubAllGlobals();}
});
