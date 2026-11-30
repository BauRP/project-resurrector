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
