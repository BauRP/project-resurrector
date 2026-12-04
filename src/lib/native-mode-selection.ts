import type { NativeCameraProfile } from "./native";

type Profile = Pick<NativeCameraProfile,"sizes"|"fpsRanges"|"videoOutputSizes">;

/** Candidate sensor FPS only; neither recording nor codec operation is proved. */
export function nativeFpsCandidates(camera:Profile|null|undefined,size:string):number[]{
 if(!camera||!Array.isArray(camera.sizes)||!Array.isArray(camera.videoOutputSizes)||!Array.isArray(camera.fpsRanges))return [];
 const outputs=camera.videoOutputSizes.filter(x=>x&&Number.isSafeInteger(x.width)&&Number.isSafeInteger(x.height)&&x.width>=80&&x.height>=80&&x.width<=8192&&x.height<=8192&&x.width+"x"+x.height===size);
 if(!outputs.length||!camera.sizes.includes(size))return [];
 // When the OEM repeats an output size with conflicting timing, intersect
 // its restrictions. An invalid explicit bound cannot authorize a mode.
 if(outputs.some(x=>x.theoreticalMaxFps!==undefined&&(!Number.isFinite(x.theoreticalMaxFps)||x.theoreticalMaxFps<=0)))return [];
 const ranges=camera.fpsRanges.filter(text=>typeof text==="string"&&/^\d{1,4}-\d{1,4}$/.test(text)).map(text=>text.split("-").map(Number))
  .filter(pair=>pair.length===2&&pair.every(Number.isSafeInteger)&&pair[0]!>0&&pair[0]!<=pair[1]!);
 if(!ranges.length)return [];
 return [24,25,30,60].filter(fps=>
  outputs.every(output=>output.theoreticalMaxFps===undefined||fps<=output.theoreticalMaxFps+.5) &&
  ranges.some(pair=>fps>=pair[0]!&&fps<=pair[1]!));
}
/** All selectable normal recording sizes must have a real sensor FPS candidate.
 * Same catalog for the UI, saved choices and the pre-recording guard. */
export function nativeResolutionCandidates(camera:Profile|null|undefined):string[]{
 if(!camera||!Array.isArray(camera.sizes))return [];
 // Stop once the actual selectable limit is reached; do not rescan the
 // remaining vendor sizes on every UI render or diagnostic queue refresh.
 const result:string[]=[],seen=new Set<string>();
 for(const size of camera.sizes){
  if(typeof size!=="string"||seen.has(size))continue;
  seen.add(size);
  if(!nativeFpsCandidates(camera,size).length)continue;
  result.push(size);
  if(result.length===60)break;
 }
 return result;
}
export function validNativeSelection(camera:Profile|null|undefined,size:string,fps:number){
 if(!camera||!Array.isArray(camera.sizes))return {size:"",fps:0,choices:[] as number[]};
 const sizes=nativeResolutionCandidates(camera);
 // A persisted mode can refer to a disconnected lens or an OEM may
 // advertise a size but not report any matching AE range. Choose the first
 // ACTUAL candidate rather than leaving the user stranded at FPS=0.
 const ordered=[size,"1920x1080",...sizes].filter((s,i,all)=>
   sizes.includes(s)&&all.indexOf(s)===i);
 for(const selected of ordered){
   const choices=nativeFpsCandidates(camera,selected);
   if(!choices.length)continue;
   const chosen=choices.includes(fps)?fps:choices.includes(30)?30:choices[0]!;
   return {size:selected,fps:chosen,choices};
 }
 return {size:"",fps:0,choices:[] as number[]};
}

/** Encoder declarations cannot confirm a recording, but an explicit AVC
 * rejection must not be offered as a usable Camera2 record mode. Missing or
 * broken vendor metadata stays UNKNOWN rather than being fabricated.
 */
export function declaredAvcRecordingSupport(
 encoders:{mime:string;declaredSizeRate:boolean}[]|null|undefined,
):"declared"|"unsupported"|"unknown" {
 if(!Array.isArray(encoders))return "unknown";
 const avc=encoders.filter(item=>typeof item?.mime==="string"&&item.mime.toLowerCase()==="video/avc");
 if(avc.length===0)return "unknown";
 if(avc.some(item=>item.declaredSizeRate===true))return "declared";
 return avc.every(item=>item.declaredSizeRate===false)?"unsupported":"unknown";
}

/** High-speed Camera2 sessions use a separate constrained capture path.
 * This is a declaration-only, bounded list, not a supported recording
 * claim. Never merge it into normal 24/30/60-fps selections.
 */
export function declaredHighSpeedCandidates(
  camera: Pick<NativeCameraProfile,"highSpeed"> | null | undefined,
): {size:string;fps:number;evidence:"camera2-declared-only"}[] {
  const result:{size:string;fps:number;evidence:"camera2-declared-only"}[]=[];
  const seen=new Set<string>();
  const groups=Array.isArray(camera?.highSpeed)?camera.highSpeed.slice(0,128):[];
  for(const group of groups){
    if(!group || typeof group.size!=="string" || !Array.isArray(group.fps))continue;
    const m=/^(\d{2,5})x(\d{2,5})$/.exec(group.size);
    if(!m)continue;
    const width=Number(m[1]),height=Number(m[2]);
    if(width<80||width>8192||height<80||height>8192||group.size!==width+"x"+height)continue;
    for(const fps of group.fps.slice(0,32)){
      if(!Number.isSafeInteger(fps)||fps<60||fps>960)continue;
      const key=group.size+"|"+fps;
      if(seen.has(key))continue;
      seen.add(key);result.push({size:group.size,fps,evidence:"camera2-declared-only"});
      if(result.length>=32)return result;
    }
  }
  return result;
}

export interface HighSpeedRecordingOption {key:string;cameraId:string;size:string;fps:number}
/** Snapshot the actual declared Camera2 mode independently of later lens removal. */
export function highSpeedRecordingOptions(profiles:readonly Pick<NativeCameraProfile,"cameraId"|"highSpeed">[]):HighSpeedRecordingOption[]{
 const result:HighSpeedRecordingOption[]=[],seen=new Set<string>();
 for(const camera of uniquePublicCameraProfiles(profiles)){
  if(!camera?.cameraId)continue;
  for(const mode of declaredHighSpeedCandidates(camera)){
   if(mode.fps<120)continue;
   const key=JSON.stringify([camera.cameraId,mode.size,mode.fps]);
   if(seen.has(key))continue;
   seen.add(key);result.push({key,cameraId:camera.cameraId,size:mode.size,fps:mode.fps});
  }
 }
 return result;
}


/** Never silently substitute another lens after a saved selection disappears.
 * Only a genuinely empty initial selection may choose the first public ID. */
export function retainNativeCameraSelection(previous:string,profiles:readonly Pick<NativeCameraProfile,"cameraId">[]):string{
 return previous || uniquePublicCameraProfiles(profiles)[0]?.cameraId || "";
}
/** Physical members are metadata, not automatically openable Camera2 IDs. */
export function declaredPhysicalCameraMembers(profile:CameraCatalogEntry|undefined,
 profiles:readonly Pick<NativeCameraProfile,"cameraId">[]):{id:string;publicId:boolean}[]{
 if(!Array.isArray(profile?.physicalCameraIds))return [];
 const publicIds=new Set(uniquePublicCameraProfiles(profiles).map(p=>p.cameraId));
 return [...new Set(profile.physicalCameraIds.filter(id=>typeof id==="string"&&id.length>0&&id.length<=512&&id!==profile.cameraId))].slice(0,64)
   .map(id=>({id,publicId:publicIds.has(id)}));
}

export interface NativeSelectionSnapshot {camera:string;resolution:string;fps:number}
/** Revalidate after permission/confirmation UI and asynchronous surface changes.
 * Never replace a disappeared camera or silently pick another recording mode. */
/** Current Android MediaRecorder entry-point bounds, separate from
 * Camera2 sensor declarations. Never hide the declared modes or imply
 * that the recorder supports every advertised resolution. */
export function nativeRecorderModeAllowed(size:string,fps:number):boolean{
 if(!/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size)||![24,25,30,60].includes(fps))return false;
 const [w=0,h=0]=size.split("x").map(Number);
 return w>=160&&h>=120&&w<=3840&&h<=2160;
}
export function nativeCaptureSelectionIsCurrent(
 requested:NativeSelectionSnapshot,current:NativeSelectionSnapshot,
 profiles:readonly (Profile & {cameraId:string})[],recording:boolean,
):boolean{
 if(typeof requested.camera!=="string"||!requested.camera||requested.camera.length>512||requested.camera!==current.camera||requested.resolution!==current.resolution||requested.fps!==current.fps)return false;
 const selected=uniquePublicCameraProfiles(profiles).find(p=>p.cameraId===requested.camera);
 if(!selected)return false;
 return !recording||(nativeRecorderModeAllowed(requested.resolution,requested.fps)&&nativeResolutionCandidates(selected).includes(requested.resolution)&&nativeFpsCandidates(selected,requested.resolution).includes(requested.fps));
}

export interface CameraCatalogEntry {
 cameraId:string;
 physicalCameraIds?:readonly string[];
}
export function uniquePublicCameraProfiles<T extends {cameraId:string}>(profiles:readonly T[]):T[]{
 const counts=new Map<string,number>();
 for(const p of profiles){
  if(typeof p?.cameraId==="string"&&p.cameraId.length>0&&p.cameraId.length<=512)
   counts.set(p.cameraId,(counts.get(p.cameraId)??0)+1);
 }
 return profiles.filter(p=>counts.get(p?.cameraId)===1).slice(0,64);
}
export function cameraCatalogSummary(profiles:readonly CameraCatalogEntry[]){
 const counts=new Map<string,number>();
 for(const p of profiles){
  if(typeof p?.cameraId==="string"&&p.cameraId.length>0&&p.cameraId.length<=512)
   counts.set(p.cameraId,(counts.get(p.cameraId)??0)+1);
 }
 const publicIds=new Set(counts.keys()),unique=uniquePublicCameraProfiles(profiles);
 const physical=new Set<string>(),publicMembers=new Set<string>();
 let groups=0;
 for(const p of unique){
  const members=declaredPhysicalCameraMembers(p,profiles).map(member=>member.id);
  if(members.length)groups++;
  for(const id of members){physical.add(id);if(publicIds.has(id))publicMembers.add(id);}
 }
 return {publicIdCount:publicIds.size,unambiguousPublicCount:unique.length,
  ambiguousPublicIdCount:[...counts.values()].filter(n=>n>1).length,
  logicalGroupsWithMembers:groups,declaredPhysicalIdCount:physical.size,
  separatelyListedPhysicalIdCount:publicMembers.size,physicalOnlyIdCount:physical.size-publicMembers.size};
}
