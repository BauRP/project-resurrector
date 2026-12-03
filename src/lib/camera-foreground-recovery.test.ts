import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { ForegroundReturnEpoch, mayRecoverForegroundPreview, backgroundCaptureAction, bindCameraLifecycleEvents,
  type ForegroundPreviewStatus } from "./camera-foreground-recovery";

const live = {getVideoTracks: () => [{readyState:"live"} as MediaStreamTrack]};
const dead = {getVideoTracks: () => [{readyState:"ended"} as MediaStreamTrack]};
const status=(overrides:Partial<ForegroundPreviewStatus>={}) : ForegroundPreviewStatus => ({
  visible:true,recording:false,phase:"idle",preview:"unavailable",stream:dead,
  selectedDeviceMissing:false,...overrides,
});
describe("Camera foreground recovery without losing capture on Android fold",()=>{
  it("does not restart preview while either recorder is active or saving",()=>{
    const returnEpoch=new ForegroundReturnEpoch();
    returnEpoch.markReturned();
    for(const phase of ["starting","recording","stopping","saving"] as const){
      expect(returnEpoch.consumeWhenReady(status({phase}))).toBe(false);
      expect(returnEpoch.hasPending()).toBe(true);
    }
    expect(returnEpoch.consumeWhenReady(status({phase:"saved"}))).toBe(true);
    expect(returnEpoch.hasPending()).toBe(false);
    expect(returnEpoch.consumeWhenReady(status({phase:"saved"}))).toBe(false);
  });
  it("does not reacquire an already live preview or missing selected external sensor",()=>{
    expect(mayRecoverForegroundPreview(status({preview:"live",stream:live}))).toBe(false);
    expect(mayRecoverForegroundPreview(status({selectedDeviceMissing:true}))).toBe(false);
    expect(mayRecoverForegroundPreview(status({visible:false}))).toBe(false);
    expect(mayRecoverForegroundPreview(status({preview:"loading"}))).toBe(false);
  });
  it("does not lose a pending return when Activity remains hidden or preview is loading",()=>{
    const epoch=new ForegroundReturnEpoch();
    epoch.markReturned();
    expect(epoch.consumeWhenReady(status({visible:false}))).toBe(false);
    expect(epoch.consumeWhenReady(status({preview:"loading"}))).toBe(false);
    expect(epoch.consumeWhenReady(status({recording:true}))).toBe(false);
    expect(epoch.hasPending()).toBe(true);
    expect(epoch.consumeWhenReady(status())).toBe(true);
  });
  it("prevents a healthy video track from being restarted just because the layout changed",()=>{
    expect(mayRecoverForegroundPreview(status({preview:"live",stream:live}))).toBe(false);
    expect(mayRecoverForegroundPreview(status({preview:"live",stream:dead}))).toBe(true);
    expect(mayRecoverForegroundPreview(status({preview:"unavailable",stream:null}))).toBe(true);
  });
  it("wires pageshow and visibilitychange to a distinct preview revision, not recording commands",()=>{
    const source=readFileSync("src/components/multicam/CameraTab.tsx","utf8");
    expect(source).toContain("bindCameraLifecycleEvents(document,window,returned,interrupt)");
    expect(source).toContain("foregroundReturn.current.consumeWhenReady(status)");
    expect(source).toContain("selectedDeviceMissing: missingSelectedLens.current || missingSelectedMicrophone.current");
    expect(source).toContain("setHotplugRevision(revision => revision + 1)");
    expect(source).not.toContain("foregroundReturn.current.markReturned();\n      s.toggleRecording()");
  });
});

it("cancels unconfirmed background starts, stops active encoders and never overwrites saving",()=>{
 expect(backgroundCaptureAction({recording:true,phase:"starting"},false,false)).toBe("cancel");
 expect(backgroundCaptureAction({recording:true,phase:"recording"},true,false)).toBe("stop");
 expect(backgroundCaptureAction({recording:true,phase:"starting"},false,true)).toBe("stop");
 expect(backgroundCaptureAction({recording:false,phase:"saving"},false,true)).toBe("none");
 expect(backgroundCaptureAction({recording:true,phase:"stopping"},false,false)).toBe("none");
 expect(backgroundCaptureAction({recording:false,phase:"saved"},false,false)).toBe("none");
 const source=readFileSync("src/components/multicam/CameraTab.tsx","utf8");
 expect(source).toContain("bindCameraLifecycleEvents(document,window,returned,interrupt)");
 expect(source).toContain("interrupt(recordingInputLostReason(\"video\"))");
 expect(source).toContain("!confirmed || document.hidden || !recordingRequested.current");
 expect(source).toContain("const action=backgroundCaptureAction(lastRecordingState.current");
});

it("recovers one actual delayed input loss after a rotation but does not reopen a healthy stream",()=>{
 let now=100;
 const epoch=new ForegroundReturnEpoch(()=>now);
 epoch.markReturned();
 expect(epoch.consumeWhenReady(status({preview:"live",stream:live}))).toBe(false);
 now+=300;
 expect(epoch.markTrackLost()).toBe(true);
 expect(epoch.consumeWhenReady(status({recording:true,phase:"recording"}))).toBe(false);
 expect(epoch.consumeWhenReady(status({phase:"saving"}))).toBe(false);
 expect(epoch.consumeWhenReady(status({phase:"saved",preview:"unavailable",stream:dead}))).toBe(true);
 expect(epoch.markTrackLost()).toBe(false);
 expect(epoch.consumeWhenReady(status())).toBe(false);
 epoch.markReturned();
 expect(epoch.consumeWhenReady(status({preview:"live",stream:live}))).toBe(false);
 now+=2501;
 expect(epoch.markTrackLost()).toBe(false);
});
it("does not retry a missing selected device or revive a preview that already recovered",()=>{
 let now=0;
 const epoch=new ForegroundReturnEpoch(()=>now);
 expect(epoch.markTrackLost()).toBe(false);
 epoch.markReturned();
 expect(epoch.consumeWhenReady(status())).toBe(true);
 expect(epoch.markTrackLost()).toBe(false);
 epoch.markReturned();
 expect(epoch.consumeWhenReady(status({preview:"live",stream:live}))).toBe(false);
 now=10;
 expect(epoch.markTrackLost()).toBe(true);
 expect(epoch.consumeWhenReady(status({selectedDeviceMissing:true}))).toBe(false);
 expect(epoch.hasPending()).toBe(false);
});

it("runs the production lifecycle subscription through rotation, screen lock, page exit and visible return",()=>{
 const doc=Object.assign(new EventTarget(),{hidden:false});
 const win=new EventTarget();
 const epoch=new ForegroundReturnEpoch(()=>100);
 const returned=vi.fn(()=>epoch.markReturned());
 const interrupted=vi.fn();
 const detach=bindCameraLifecycleEvents(doc as unknown as Document,win as unknown as Window,returned,interrupted);
 expect(returned).not.toHaveBeenCalled();
 win.dispatchEvent(new Event("orientationchange"));
 expect(returned).toHaveBeenCalledTimes(1);
 expect(epoch.consumeWhenReady(status({preview:"live",stream:live}))).toBe(false);
 doc.hidden=true;
 doc.dispatchEvent(new Event("visibilitychange"));
 win.dispatchEvent(new Event("orientationchange"));
 win.dispatchEvent(new Event("pageshow"));
 expect(returned).toHaveBeenCalledTimes(1);
 expect(interrupted).toHaveBeenCalledTimes(1);
 win.dispatchEvent(new Event("pagehide"));
 expect(interrupted).toHaveBeenCalledTimes(2);
 doc.hidden=false;
 doc.dispatchEvent(new Event("visibilitychange"));
 expect(returned).toHaveBeenCalledTimes(2);
 expect(epoch.consumeWhenReady(status({phase:"saving"}))).toBe(false);
 expect(epoch.consumeWhenReady(status({phase:"saved"}))).toBe(true);
 expect(epoch.consumeWhenReady(status())).toBe(false);
 detach();
 win.dispatchEvent(new Event("orientationchange"));
 win.dispatchEvent(new Event("pagehide"));
 doc.dispatchEvent(new Event("visibilitychange"));
 expect(returned).toHaveBeenCalledTimes(2);
 expect(interrupted).toHaveBeenCalledTimes(2);
});
