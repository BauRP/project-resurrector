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
  markReturned(): void { this.pending = true; }
  hasPending(): boolean { return this.pending; }
  consumeWhenReady(status: ForegroundPreviewStatus): boolean {
    if (!this.pending || !status.visible || status.preview === "loading" ||
        isCameraSwitchBlocked(status.recording, status.phase)) return false;
    this.pending = false;
    return mayRecoverForegroundPreview(status);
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
