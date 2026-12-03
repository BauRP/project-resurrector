import {NativeLensSelect} from "./NativeLensSelect";
import {uniquePublicCameraProfiles,nativeResolutionCandidates,nativeFpsCandidates,validNativeSelection,type NativeSelectionSnapshot} from "@/lib/native-mode-selection";
import {rememberNativeLensMode,restoreNativeLensMode} from "@/lib/native-camera-preferences";
import type {NativeCameraProfile} from "@/lib/native";
export function NativeCaptureSettings({profiles,value,disabled,onChange}:{profiles:readonly NativeCameraProfile[];value:NativeSelectionSnapshot;disabled:boolean;onChange:(value:NativeSelectionSnapshot)=>void}){
 const current=uniquePublicCameraProfiles(profiles).find(x=>x.cameraId===value.camera);
 const sizes=nativeResolutionCandidates(current);
 const fps=sizes.includes(value.resolution)?nativeFpsCandidates(current,value.resolution):[];
 return <>
  <NativeLensSelect profiles={profiles} value={value.camera} disabled={disabled}
   onSelect={profile=>{
    if(disabled)return;
    const selected=restoreNativeLensMode(profile,value.resolution,value.fps);
    onChange({camera:profile.cameraId,resolution:selected.size,fps:selected.fps});
   }}/>
  <label>Разрешение<select className="w-full min-w-0 min-h-11 bg-background p-2" value={value.resolution} disabled={disabled||!sizes.length}
   onChange={e=>{
    const next=e.target.value;if(disabled||!sizes.includes(next))return;
    const selected=validNativeSelection(current,next,value.fps);
    rememberNativeLensMode(current,selected.size,selected.fps);
    onChange({camera:value.camera,resolution:selected.size,fps:selected.fps});
   }}>
   {!sizes.includes(value.resolution)&&<option value={value.resolution} disabled>{value.resolution||"Выберите разрешение"} · недоступно</option>}
   {sizes.map(size=><option key={size} value={size}>{size}</option>)}
  </select></label>
  <label>FPS<select className="w-full min-w-0 min-h-11 bg-background p-2" value={fps.includes(value.fps)?value.fps:0} disabled={disabled||!fps.length}
   onChange={e=>{
    const next=Number(e.target.value);if(disabled||!fps.includes(next))return;
    rememberNativeLensMode(current,value.resolution,next);
    onChange({...value,fps:next});
   }}>
   {!fps.includes(value.fps)&&<option value={0}>Выберите поддерживаемый FPS</option>}
   {fps.map(rate=><option key={rate} value={rate}>{rate}</option>)}
  </select></label>
 </>;
}
