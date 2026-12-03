import {declaredPhysicalCameraMembers,uniquePublicCameraProfiles} from "@/lib/native-mode-selection";
import type {NativeCameraProfile} from "@/lib/native";
export function NativeLensSelect({profiles,value,disabled,onSelect}:{profiles:readonly NativeCameraProfile[];value:string;disabled:boolean;onSelect:(profile:NativeCameraProfile)=>void}){
 const available=uniquePublicCameraProfiles(profiles),selected=available.find(p=>p.cameraId===value);
 return <label>Камера<select className="w-full min-w-0 min-h-11 bg-background p-2" value={value} disabled={disabled}
 onChange={e=>{const next=available.find(p=>p.cameraId===e.target.value);if(next&&!disabled)onSelect(next);}}>
 {value&&!selected&&<option value={value} disabled>{value} · сейчас не обнаружена</option>}
 {!value&&<option value="" disabled>Выберите камеру</option>}
 {available.map(p=><option key={p.cameraId} value={p.cameraId}>{p.cameraId} · {p.facing}{declaredPhysicalCameraMembers(p,profiles).length?" · логическая группа":""}</option>)}
 </select></label>;
}
