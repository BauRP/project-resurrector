import { isCameraSwitchBlocked } from "./camera-device-switch";

/** A fold or Android background event can revoke the WebView camera track
 * without remounting the React screen. Reopen preview only after the recorder
 * has finished finalization. This never authorizes starting a new recording.
 */
export interface ForegroundPreviewStatus {
  visible: boolean;
  recording: boolean;
  phase: "idle" | "starting" | "recording" | "stopping" | "saving" | "saved" | "error";
  preview: "loading" | "live" | "unavailable";
  stream: Pick<MediaStream, "getVideoTracks"> | null;
  selectedDeviceMissing: boolean;
}

export function mayRecoverForegroundPreview(status: ForegroundPreviewStatus): boolean {
  if (!status.visible || status.selectedDeviceMissing ||
      isCameraSwitchBlocked(status.recording, status.phase) ||
      status.preview === "loading") return false;
  let liveTrack = false;
  try {
    liveTrack = !!status.stream?.getVideoTracks().some(track => track.readyState === "live");
  } catch { /* lost or invalidated WebView stream */ }
  return status.preview === "unavailable" || !liveTrack;
}

/** A pending foreground intent is consumed once per actual return, never
 * repeatedly on every React render. Leave it pending through finalization.
 */
export class ForegroundReturnEpoch {
  private pending = false;
  private lateLossUntil = -1;
  // Some Android drivers invalidate a stream shortly AFTER orientation /
  // foreground callbacks. Allow one bounded recovery of that actual loss.
  // Never interpret a geometry event itself as loss of a healthy stream.
  constructor(private readonly now:()=>number = ()=>performance.now()) {}
  markReturned(): void {
    this.pending = true;
    this.lateLossUntil = this.now()+2500;
  }
  markTrackLost(): boolean {
    if(this.now()>this.lateLossUntil)return false;
    this.lateLossUntil=-1;
    this.pending=true;
    return true;
  }
  hasPending(): boolean { return this.pending; }
  consumeWhenReady(status: ForegroundPreviewStatus): boolean {
    if (!this.pending || !status.visible || status.preview === "loading" ||
        isCameraSwitchBlocked(status.recording, status.phase)) return false;
    this.pending = false;
    const recover=mayRecoverForegroundPreview(status);
    // The original event already led to a reopen. An ended callback from
    // the replaced stream must not schedule a second attempt.
    if(recover)this.lateLossUntil=-1;
    return recover;
  }
}

/** Classify a background/teardown event without reviving capture or
 * overwriting a durable save that is already in progress. */
export function backgroundCaptureAction(status:Pick<ForegroundPreviewStatus,"recording"|"phase">,
 singleActive:boolean,dualActive:boolean):"stop"|"cancel"|"none"{
 if(status.phase==="saving")return "none";
 if(singleActive||dualActive)return "stop";
 // A second lifecycle notification after stop already began must not
 // replace a finalization path with a new cancellation/error.
 if(status.phase==="stopping")return "none";
 return status.recording||status.phase==="starting"||status.phase==="recording"?"cancel":"none";
}

/** Actual browser lifecycle wiring, shared by the camera and host DOM tests.
 * Rotation/return only requests preview recovery; hidden/exit only revokes
 * capture intent. Registration never starts capture or synthesizes a return.
 */
export function bindCameraLifecycleEvents(
  doc: Pick<Document,"hidden"|"addEventListener"|"removeEventListener">,
  win: Pick<Window,"addEventListener"|"removeEventListener">,
  returned:()=>void,
  interrupted:(reason:string)=>void,
):()=>void {
  const onReturn=()=>{if(!doc.hidden)returned();};
  const onVisibility=()=>{
    if(doc.hidden)interrupted("Приложение ушло в фон; непрерывность WebView-записи не гарантирована. Завершаю текущий сегмент.");
    else onReturn();
  };
  const onExit=()=>interrupted("Страница WebView закрывается; запись могла прерваться");
  doc.addEventListener("visibilitychange",onVisibility);
  win.addEventListener("pageshow",onReturn);
  win.addEventListener("orientationchange",onReturn);
  win.addEventListener("pagehide",onExit);
  return ()=>{
    doc.removeEventListener("visibilitychange",onVisibility);
    win.removeEventListener("pageshow",onReturn);
    win.removeEventListener("orientationchange",onReturn);
    win.removeEventListener("pagehide",onExit);
  };
}
