/** Only editor geometry/project metadata. Never serializes media blobs or
 * any device/camera permission, file system paths or active recorder.
 * Media stays independently in IndexedDB.
 */
import { scheduleAfterPaintTask } from "./after-paint-task";

const KEY="multicam-editor-project-v1";
const LEGACY_KEY="multicam-pov-project-layout";
const MAX_BYTES=220000;
type AnyRecord=Record<string,unknown>;
export interface EditorCropDraft { itemId:string; x:number; y:number; w:number; h:number }
export interface RecoverableEditorProject {
  items: AnyRecord[];
  overlays: AnyRecord[];
  transitions: AnyRecord[];
  hidden: Record<string,boolean>;
  muted: Record<string,boolean>;
  vTracks: number;
  aTracks: number;
  selectedItemId?: string;
  selectedTransitionId?: string;
  selectedOverlayId?: string;
  pinMonitor?: boolean;
  pinTimeline?: boolean;
  timelineZoom?: number;
  editorPanel?: "transitions" | "color" | "audio";
  transitionCategory?: "basic" | "motion" | "fx" | "shape" | "3d";
  cropDraft?: EditorCropDraft;
}
const plain=(v:unknown):v is AnyRecord=>!!v&&typeof v==="object"&&!Array.isArray(v);
const identifier=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128;
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
function validItem(v:unknown):v is AnyRecord {
  return plain(v)&&identifier(v["id"])&&identifier(v["mediaId"])&&
    (v["kind"]==="video"||v["kind"]==="audio")&&finite(v["track"],1,64)&&
    finite(v["start"],0,86400)&&finite(v["in"],0,86400)&&finite(v["out"],0,86400)&&
    (v["out"] as number)>(v["in"] as number)&&
    finite(v["speed"],.05,16)&&typeof v["reverse"]==="boolean"&&
    finite(v["scale"],1,800)&&finite(v["posX"],-1000,1000)&&
    finite(v["opacity"],0,100)&&typeof v["look"]==="string"&&v["look"].length<128;
}
function validOverlay(v:unknown):v is AnyRecord {
  return plain(v)&&identifier(v["id"])&&typeof v["text"]==="string"&&v["text"].length<=3000&&
    finite(v["x"],-100,200)&&finite(v["y"],-100,200)&&
    finite(v["start"],0,86400)&&finite(v["end"],0,86400)&&
    (v["end"] as number)>(v["start"] as number)&&finite(v["size"],4,300);
}
function validTransition(v:unknown):v is AnyRecord {
  return plain(v)&&identifier(v["id"])&&identifier(v["aId"])&&identifier(v["bId"])&&
    finite(v["track"],1,64)&&typeof v["type"]==="string"&&v["type"].length<64&&
    finite(v["dur"],.01,30);
}
// Explicit allowlist avoids persisting arbitrary metadata injected by
// imported projects; nested crop/color must stay bounded numeric settings.
const numericMap=(v:unknown):Record<string,number>|undefined=>{
  if(!plain(v))return undefined;
  const entries=Object.entries(v).filter(([k,x])=>/^[a-zA-Z]{1,30}$/.test(k)&&finite(x,-1000,1000)).slice(0,30);
  return Object.fromEntries(entries) as Record<string,number>;
};
/** Invalid recovered crops must never reach renderer division by width/height.
 * Preserve valid normalized legacy crops, including those smaller than the
 * current editor's interactive 10% minimum. Original media is untouched. */
function validCommittedCrop(value:unknown):Record<string,number>|undefined {
  if(!plain(value))return undefined;
  const {x,y,w,h}=value;
  if(!finite(x,0,100)||!finite(y,0,100)||!finite(w,Number.EPSILON,100)||
    !finite(h,Number.EPSILON,100)||x+w>100.000001||y+h>100.000001||
    100-x<=0||100-y<=0)return undefined;
  return {x,y,w:Math.min(w,100-x),h:Math.min(h,100-y)};
}
function cleanItem(v:AnyRecord):AnyRecord {
  const crop=validCommittedCrop(v["crop"]);
  return {id:v["id"],mediaId:v["mediaId"],kind:v["kind"],track:v["track"],start:v["start"],
    in:v["in"],out:v["out"],speed:v["speed"],reverse:v["reverse"],scale:v["scale"],
    posX:v["posX"],opacity:v["opacity"],look:v["look"],
    ...(crop?{crop}:{}),
    ...(numericMap(v["color"])?{color:numericMap(v["color"])}:{})};
}
function cleanOverlay(v:AnyRecord):AnyRecord {
  return {id:v["id"],text:v["text"],x:v["x"],y:v["y"],size:v["size"],start:v["start"],end:v["end"],
    color:typeof v["color"]==="string"&&v["color"].length<40?v["color"]:"#ffffff",
    bg:v["bg"]===true,font:typeof v["font"]==="string"&&v["font"].length<140?v["font"]:"sans-serif",
    subtitle:v["subtitle"]===true};
}
function cleanTransition(v:AnyRecord):AnyRecord {
  return {id:v["id"],track:v["track"],aId:v["aId"],bId:v["bId"],type:v["type"],dur:v["dur"]};
}
const booleans=(v:unknown):Record<string,boolean>=>{
  if(!plain(v))return {};
  return Object.fromEntries(Object.entries(v).filter(([key,val])=>/^[av][1-9]\d{0,2}$/.test(key)&&typeof val==="boolean").slice(0,128)) as Record<string,boolean>;
};
/** Drafts are not committed clip crops. Never restore an ambiguous/deleted
 * clip or invalid geometry; allow small floating point rounding at edges. */
function safeCropDraft(value:unknown,items:AnyRecord[]):EditorCropDraft|undefined {
  if(!plain(value))return undefined;
  const {itemId,x,y,w,h}=value;
  if(!identifier(itemId)||items.filter(i=>i["id"]===itemId).length!==1||
     !items.some(i=>i["id"]===itemId&&i["kind"]==="video")||
     !finite(x,0,90)||!finite(y,0,90)||!finite(w,10,100)||!finite(h,10,100)||
     x+w>100.000001||y+h>100.000001)return undefined;
  return {itemId,x,y,w:Math.min(w,100-x),h:Math.min(h,100-y)};
}
export function sanitizeEditorProject(value:unknown):RecoverableEditorProject {
  const v=plain(value)?value:{};
  const items=(Array.isArray(v["items"])?v["items"]:[]).filter(validItem).slice(0,400).map(cleanItem);
  const trackCount=(kind:string,key:"vTracks"|"aTracks") => Math.max(1,
    Number.isInteger(v[key]) && finite(v[key],1,64) ? v[key] as number : 1,
    ...items.filter(item=>item["kind"]===kind).map(item=>item["track"] as number));
  const selectedItemId = v["selectedItemId"];
  // Never select an arbitrary replacement after a clip is deleted or an
  // ambiguous imported ID is encountered. Only a surviving timeline item.
  const selection = identifier(selectedItemId) &&
    items.filter(item=>item["id"]===selectedItemId).length===1 ? selectedItemId : undefined;
  const overlays=(Array.isArray(v["overlays"])?v["overlays"]:[]).filter(validOverlay).slice(0,250).map(cleanOverlay);
  const transitions=(Array.isArray(v["transitions"])?v["transitions"]:[]).filter(validTransition).slice(0,200).map(cleanTransition);
  const unique=(id:unknown,rows:AnyRecord[])=>identifier(id)&&rows.filter(r=>r["id"]===id).length===1?id:undefined;
  const transition=unique(v["selectedTransitionId"],transitions);
  const overlay=unique(v["selectedOverlayId"],overlays);
  const cropDraft=safeCropDraft(v["cropDraft"],items);
  const category=v["transitionCategory"];
  return {
    items,
    ...(transition!==undefined&&selection===undefined?{selectedTransitionId:transition}:{}),
    ...(overlay!==undefined?{selectedOverlayId:overlay}:{}),
    ...(selection !== undefined ? {selectedItemId:selection} : {}),
    ...(finite(v["timelineZoom"],8,600)?{timelineZoom:v["timelineZoom"]}:{}),
    ...(v["editorPanel"]==="transitions"||v["editorPanel"]==="color"||v["editorPanel"]==="audio"?{editorPanel:v["editorPanel"]}:{}),
    ...(cropDraft?{cropDraft}:{}),
    ...(category==="basic"||category==="motion"||category==="fx"||category==="shape"||category==="3d"?{transitionCategory:category}:{}),
    ...(typeof v["pinMonitor"]==="boolean"?{pinMonitor:v["pinMonitor"]}:{}),
    ...(typeof v["pinTimeline"]==="boolean"?{pinTimeline:v["pinTimeline"]}:{}),
    overlays,transitions,
    hidden:booleans(v["hidden"]), muted:booleans(v["muted"]),
    vTracks:trackCount("video","vTracks"), aTracks:trackCount("audio","aTracks"),
  };
}
// A tab switch must paint the next screen before serializing large editor
// metadata. Keep the exact sanitized snapshot available for an immediate
// editor remount, and flush on pagehide for Android Activity recreation.
let pendingProject: RecoverableEditorProject | null = null;
let cancelPendingFlush: (() => void) | null = null;
let pagehideRegistered = false;
export function flushQueuedEditorProject(): boolean {
  cancelPendingFlush?.();
  cancelPendingFlush = null;
  if (!pendingProject) return true;
  const snapshot = pendingProject;
  if (!saveEditorProject(snapshot)) return false;
  if (pendingProject === snapshot) pendingProject = null;
  return true;
}
export function queueEditorProjectSave<T extends {items:readonly object[];overlays:readonly object[];transitions:readonly object[];hidden:Record<string,boolean>;muted:Record<string,boolean>;vTracks?:number;aTracks?:number;selectedItemId?:string|null;selectedTransitionId?:string|null;selectedOverlayId?:string|null;pinMonitor?:boolean;pinTimeline?:boolean;timelineZoom?:number|null;editorPanel?:string|null;transitionCategory?:string|null;cropDraft?:EditorCropDraft|null}>(project:T): void {
  pendingProject = sanitizeEditorProject(project);
  cancelPendingFlush?.();
  // A zero-delay timer runs BEFORE the new tab's first frame on some
  // WebViews. Keep instant in-memory restoration, but do disk I/O after paint.
  cancelPendingFlush = scheduleAfterPaintTask(flushQueuedEditorProject);
  if (!pagehideRegistered && typeof window !== "undefined") {
    window.addEventListener("pagehide", flushQueuedEditorProject);
    pagehideRegistered = true;
  }
}
export function loadEditorProject():RecoverableEditorProject {
  if (pendingProject) return sanitizeEditorProject(pendingProject);
  try {
    const raw=localStorage.getItem(KEY);
    if(raw) return raw.length>MAX_BYTES ? sanitizeEditorProject(null) : sanitizeEditorProject(JSON.parse(raw));
    // Read Lovable's old snapshot only if there is no newer editor project.
    // Never delete or overwrite the old data during migration.
    const legacy=localStorage.getItem(LEGACY_KEY);
    if(!legacy||legacy.length>MAX_BYTES)return sanitizeEditorProject(null);
    return sanitizeEditorProject(JSON.parse(legacy));
  }catch{return sanitizeEditorProject(null);}
}
export function saveEditorProject<T extends {items:readonly object[];overlays:readonly object[];transitions:readonly object[];hidden:Record<string,boolean>;muted:Record<string,boolean>;vTracks?:number;aTracks?:number;selectedItemId?:string|null;selectedTransitionId?:string|null;selectedOverlayId?:string|null;pinMonitor?:boolean;pinTimeline?:boolean;timelineZoom?:number|null;editorPanel?:string|null;transitionCategory?:string|null;cropDraft?:EditorCropDraft|null}>(project:T):boolean {
  try {
    const snapshot=sanitizeEditorProject(project);
    // A failed direct save must not leave an older queued project as the
    // next remount source. Retain the latest sanitized state in memory.
    pendingProject=snapshot;
    const raw=JSON.stringify(snapshot);
    if(raw.length>MAX_BYTES)return false;
    localStorage.setItem(KEY,raw);
    // A newer direct save supersedes any deferred snapshot from an older
    // editor mount. Keep pending recovery on failure, not after success.
    pendingProject=null;
    cancelPendingFlush?.();
    cancelPendingFlush=null;
    return true;
  }catch{return false;}
}
