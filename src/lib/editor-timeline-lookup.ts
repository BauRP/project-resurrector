/** Indexed once when the timeline changes, not repeatedly at every
 * 30Hz playhead tick. This preserves selection and detached-audio routing.
 */
export interface EditorMediaLookupItem {
  id:string;
  mediaId:string;
  kind:"video"|"audio";
}
export function selectedVideoItemId(
  items:readonly EditorMediaLookupItem[], selected:string|null,
):string|null {
  return selected && items.some(i=>i.id===selected&&i.kind==="video")
    ? selected : null;
}
export function detachedAudioMediaIds(
  items:readonly EditorMediaLookupItem[],
):ReadonlySet<string> {
  const result=new Set<string>();
  for(const item of items)if(item.kind==="audio")result.add(item.mediaId);
  return result;
}

/** Explicit transition target: only the next adjacent video on the selected lane.
 * Never silently choose another track, overlapping clip or a gap. */
export interface TransitionTargetItem extends EditorMediaLookupItem {
  track:number; start:number; in:number; out:number; speed:number;
}
export function transitionAfterSelected<T extends TransitionTargetItem>(items:readonly T[], selected:string|null):[T,T]|null {
  if(!selected)return null;
  const matches=items.filter(i=>i.id===selected);
  const a=matches.length===1?matches[0]:undefined;
  if(!a||a.kind!=="video")return null;
  const duration=(i:T)=>(i.out-i.in)/i.speed;
  const valid=(i:T)=>Number.isFinite(i.start)&&i.start>=0&&Number.isFinite(i.speed)&&i.speed>0&&Number.isFinite(duration(i))&&duration(i)>0;
  if(!valid(a))return null;
  const lane=items.filter(i=>i.kind==="video"&&i.track===a.track);
  if(lane.some(i=>!valid(i)))return null;
  const ordered=[...lane].sort((x,y)=>x.start-y.start);
  const index=ordered.indexOf(a), b=ordered[index+1];
  if(!b||b.start<=a.start||items.filter(i=>i.id===b.id).length!==1||Math.abs(a.start+duration(a)-b.start)>=.15)return null;
  if(ordered.some((i,k)=>i!==a&&i!==b&&((k<index&&i.start+duration(i)>a.start+.15)||(k>index+1&&i.start<b.start+duration(b)-.15))))return null;
  return [a,b];
}

/** Native range controls and the custom timeline share bounded keyboard seeking. */
export function timelineKeyboardTime(key:string,current:number,total:number,frame:number):number|null {
  if(!Number.isFinite(total)||total<0||!Number.isFinite(current)||!Number.isFinite(frame)||frame<=0)return null;
  const next=key==="Home"?0:key==="End"?total:key==="ArrowLeft"||key==="ArrowDown"?current-frame:key==="ArrowRight"||key==="ArrowUp"?current+frame:key==="PageDown"?current-1:key==="PageUp"?current+1:null;
  return next===null?null:Math.max(0,Math.min(total,next));
}

/** Stable, chronological list of actual clips, independent of lane rendering.
 * Duplicate IDs are ambiguous and never offered as a navigation target. */
export function timelineNavigationItems<T extends Pick<TransitionTargetItem,"id"|"kind"|"track"|"start">>(items:readonly T[]):T[]{
 const counts=new Map<string,number>();
 for(const i of items)counts.set(i.id,(counts.get(i.id)??0)+1);
 return items.filter(i=>!!i.id&&counts.get(i.id)===1&&Number.isFinite(i.start)&&i.start>=0&&Number.isSafeInteger(i.track)&&i.track>0)
  .sort((a,b)=>a.start-b.start||(a.kind===b.kind?0:a.kind==="video"?-1:1)||a.track-b.track||a.id.localeCompare(b.id));
}
export function adjacentTimelineItem<T extends {id:string}>(ordered:readonly T[],selected:string|null,direction:-1|1):T|null{
 const index=ordered.findIndex(i=>i.id===selected);
 return ordered[index<0?(direction===1?0:ordered.length-1):index+direction]??null;
}
/** Scroll only the timeline, without moving the surrounding editor pane. */
export function timelineRevealClip(start:number,zoom:number,left:number,viewport:number,header:number):number{
 if(![start,zoom,left,viewport,header].every(Number.isFinite)||start<0||zoom<=0||viewport<=header||header<0)return Math.max(0,Number.isFinite(left)?left:0);
 const x=start*zoom;
 if(x<left)return x;
 if(x>=left+viewport-header)return Math.max(0,x-(viewport-header)/2);
 return Math.max(0,left);
}
