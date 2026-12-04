import { selectEditorClipDuration } from "./editor-media-duration";

/** A completed WebView frame is real evidence of source availability. Older
 * Android WebM decoders can report duration=Infinity even for a finite clip;
 * use a confirmed duration saved alongside the UNCHANGED original instead.
 * Unknown duration is not silently assumed to match a requested trim.
 */
export function canExportSegmentThrough(
  webViewDuration: number,
  storedOriginalDuration: number | undefined,
  requestedSourceEnd: number,
): boolean {
  const known = selectEditorClipDuration(webViewDuration, storedOriginalDuration);
  return known !== null && Number.isFinite(requestedSourceEnd) &&
    requestedSourceEnd > 0 && known + .12 >= requestedSourceEnd;
}

/** Normal source.onended may precede the next requestAnimationFrame at a
 * trimmed source boundary. Allow normal completion only at the trim end. */
export function reachedExportTrimEnd(currentTime:number, sourceOut:number,speed=1):boolean {
  // Keep the existing source tolerance for normal/fast playback, but
  // never accept more than 120ms of missing OUTPUT time at slow speeds.
  return Number.isFinite(currentTime)&&Number.isFinite(sourceOut)&&sourceOut>0 &&
    Number.isFinite(speed)&&speed>=.25&&speed<=4&&
    currentTime+Math.min(.12,.12*speed)>=sourceOut;
}

/** Verify actual seek position in source AND output time. */
export function exportTrimStartAligned(currentTime:number,sourceIn:number,speed:number):boolean{
 return [currentTime,sourceIn,speed].every(Number.isFinite)&&currentTime>=0&&sourceIn>=0&&speed>=.25&&speed<=4&&
   Math.abs(currentTime-sourceIn)<=Math.min(.02,.02*speed)+1e-6;
}
/** Both layers must independently reach their selected ends. Similar
 * clocks alone could hide two premature endings or a truncated layer. */
export function exportLayersComplete(baseTime:number,baseOut:number,baseSpeed:number,layerTime:number,layerOut:number,layerSpeed:number):boolean{
 return reachedExportTrimEnd(baseTime,baseOut,baseSpeed)&&reachedExportTrimEnd(layerTime,layerOut,layerSpeed)&&
   Math.abs((baseTime-baseOut)/baseSpeed-(layerTime-layerOut)/layerSpeed)<=.25;
}
