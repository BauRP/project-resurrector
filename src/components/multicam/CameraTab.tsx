import { nativeCapture } from "@/lib/native-capture";
import { scheduleAfterPaintTask } from "@/lib/after-paint-task";
import { waitForPhotoDelay } from "@/lib/camera-photo-delay";
import { runExposureBracket } from "@/lib/camera-photo-bracket";
import { isStaleCapture, interruptedOnCameraExit, STALE_CAPTURE_MESSAGE } from "@/lib/recording-state-recovery";
import { isRetryableCameraPreviewError, previewRetryDelay } from "@/lib/camera-availability-retry";
import { acquireWebViewPreviewWithNativeGuard, NativeCameraBusyError } from "@/lib/camera-preview-acquisition";
import { RecordingChunkSpool } from "@/lib/recording-chunk-spool";
import { recordingInputLostReason } from "@/lib/recording-finalization";
import { markUnfinishedCapture, clearUnfinishedCapture } from "@/lib/capture-interruption";
import { getActiveFoldBaseline } from "@/lib/fold-recording-evidence";
import { CaptureDurationClock } from "@/lib/recording-duration";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, ChevronDown, CircleDot, Eye, EyeOff, Focus, Lock, Maximize, Pause, Play, ScanFace, SlidersHorizontal, Video, X, Zap, Sparkles, Grid3x3, Circle, Crosshair, Palette, AudioLines, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useCameraStore, type GridMode } from "@/lib/multicam-store";
import { useT, type TipKey } from "@/lib/i18n";
import { mesh } from "@/lib/mesh";
import { LongPressLabel, ProTipPopover, useLongPress } from "./ProTip";
import { useMeshPeers } from "./useMesh";
import { HelpDot } from "./Help";
import { CaptureProPanel, codecMime, toneFilter } from "./CaptureProPanel";
import { AudioRail, ColorTuning, FalseColorOverlay, FocusRail, LensZoomBlock, ShootingModes, applyAdvanced, capRange, faceDetectorAvailable, grabFrames, kelvinFilter, savePhoto, trackCaps, tuneActive, tuneFilter, useFaceTracking } from "./CameraPro";
import { MultiCamNative, hybridAI, isNative, nativeMetering } from "@/lib/native";
import { createLimiter } from "@/lib/audio-limiter";
import { cameraController, focusPointInVideoPreview, focusSupport } from "@/lib/camera-controller";
import { assertSavedClipsReadable, saveRecordedClip, type RecordedClip } from "@/lib/clip-persistence";
import { canPublishCaptureStatus, createRecorderStartGuard, createRecordingStopGuard, planRecordingFinalization } from "@/lib/recording-finalization";
import { isCameraSwitchBlocked } from "@/lib/camera-device-switch";
import { ForegroundReturnEpoch, backgroundCaptureAction, bindCameraLifecycleEvents } from "@/lib/camera-foreground-recovery";
import { CameraHotplugGeneration, confirmSelectedCameraRemoved, verifyCameraPresence,
  confirmSelectedMicrophoneRemoved, verifyMicrophonePresence } from "@/lib/camera-hotplug-recovery";
import { captureRealDng } from "@/lib/raw-dng";
import type { NativeCameraProfile } from "@/lib/native";
import { DualCameraPreview } from "./DualCameraPreview";
import { CaptureKindSelector } from "./CaptureKindSelector";
import { REMOTE_DIRECTOR_LOST_REASON } from "@/lib/remote-record-guard";
import { diagnosticCaptureGate } from "@/lib/diagnostic-capture-gate";
import { FOLD_EVENT, appendFoldTransition, normalizeFoldTransition, type FoldTransitionEvidence } from "@/lib/fold-recording-evidence";
import { startDualRecording, independentStreamsReady, isDualEncoderStillFinishing, type DualRecordingSession } from "@/lib/dual-live-recording";

/** Schedule every intended output frame even on 60/90/120 Hz displays.
 * A phase accumulator avoids the 25->20 fps slowdown caused by resetting
 * the deadline to each rAF timestamp. */
export function advanceCaptureFrameDeadline(now: number, lastDeadline: number, fps: number): number | null {
  const interval = 1000 / Math.max(1, fps);
  if (!Number.isFinite(now)) return null;
  if (!Number.isFinite(lastDeadline)) return now;
  if (now + 0.75 < lastDeadline + interval) return null;
  return now - lastDeadline >= interval * 2 ? now : lastDeadline + interval;
}


const tools = [
  ["focusPeaking", "peak", Focus], ["zebras", "zebra", Zap], ["wbLock", "wb", Lock], ["isoLock", "iso", Lock],
] as const;
const SHUTTERS = ["1/24", "1/48", "1/60", "1/120", "1/250", "1/500"];
const GRIDS: { id: GridMode; label: string }[] = [{ id: "off", label: "Выкл" }, { id: "thirds", label: "Трети" }, { id: "cross", label: "Крест" }, { id: "golden", label: "Золотое" }, { id: "level", label: "Уровень" }];
type Hud = "shutter" | "iso" | "wb" | "grid" | null;

/** Push manual exposure / ISO / WB to the camera track when the device supports it. */
function applyManual(stream: MediaStream | null, c: Record<string, unknown>) {
  const track = stream?.getVideoTracks()[0]; if (!track?.getCapabilities) return;
  const caps = track.getCapabilities() as Record<string, unknown>;
  const adv: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) if (k in caps || k.endsWith("Mode")) adv[k] = v;
  void cameraController.apply(stream, adv);
}

/** Keep the 0.1 s recording clock precise without rendering the full
 * GPU-heavy camera preview tree ten times every second. */
export function CameraRecordingTimecode({ recording, startedAt }: { recording: boolean; startedAt: number | null }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!recording || !startedAt) { setElapsed(0); return; }
    const update = () => setElapsed((Date.now() - startedAt) / 1000);
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [recording, startedAt]);
  return <span className={`glass-panel inline-block rounded-full px-3 py-1 font-mono text-sm font-semibold tabular-nums ${recording ? "text-record" : ""}`}>{formatTime(elapsed)}</span>;
}

export function CameraTab({ onOpenNativeMode }: { onOpenNativeMode?: (() => void) | undefined } = {}) {
  const s = useCameraStore();
  // The unmount effect is registered once, but its phase must be the LAST
  // rendered phase, not an obsolete closure from the first render.
  const lastRecordingState = useRef({recording:s.recording,phase:s.recordingPhase});
  lastRecordingState.current={recording:s.recording,phase:s.recordingPhase};
  const { t } = useT();
  const peers = useMeshPeers();
  const videoRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const stopReasonRef = useRef<string>("");
  const chunksRef = useRef<Blob[]>([]);
  const activePhoto = useRef<AbortController | null>(null);
  const photoCountdown = useRef<AbortController | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  // The latest media owner, used to reject stale exposure commands after lens changes.
  const latestPhotoStream = useRef<MediaStream | null>(stream);
  latestPhotoStream.current = stream;
  const [cameraState, setCameraState] = useState<"loading" | "live" | "unavailable">("unavailable");
  const [previewRequested, setPreviewRequested] = useState(false);
  const previewFailures = useRef(0);
  const retryDeviceKey = useRef("");
  const [previewRetryPending, setPreviewRetryPending] = useState(false);
  const [nativeOwnsCamera,setNativeOwnsCamera] = useState(false);

  const facingMode = s.facing === "front" ? "user" : "environment";
  // UI selection and actual camera ownership are intentionally separate.
  // Never re-acquire getUserMedia while MediaRecorder owns a live capture.
  const cameraSwitchBlocked = isCameraSwitchBlocked(s.recording, s.recordingPhase);
  const dualPreviewEnabled = s.dualCamera && cameraState === "live";
  const [secondaryStream, setSecondaryStream] = useState<MediaStream | null>(null);
  const dualSession = useRef<DualRecordingSession | null>(null);
  const dualSessionStarting = useRef(false);
  const [appliedDevice, setAppliedDevice] = useState(() => ({
    facing: facingMode, lens: s.lensDeviceId, mic: s.capture.micId,
  }));
  const deviceSwitchQueued = cameraSwitchBlocked &&
    (appliedDevice.facing !== facingMode || appliedDevice.lens !== s.lensDeviceId || appliedDevice.mic !== s.capture.micId);
  useEffect(() => {
    if (cameraSwitchBlocked) return;
    setAppliedDevice(current =>
      current.facing === facingMode && current.lens === s.lensDeviceId && current.mic === s.capture.micId
        ? current
        : { facing: facingMode, lens: s.lensDeviceId, mic: s.capture.micId });
  }, [cameraSwitchBlocked, facingMode, s.lensDeviceId, s.capture.micId]);
  const camCaps = s.capMatrix ? s.capMatrix[s.facing] : null;
  const NS = "Не поддерживается";
  const [tipKey, setTipKey] = useState<TipKey | null>(null);
  const [hud, setHud] = useState<Hud>(null);
  const [sheet, setSheet] = useState(false);
  const clean = s.cleanFrame;
  const sheetTrigger = useRef<HTMLButtonElement>(null);
  const sheetClose = useRef<HTMLButtonElement>(null);
  const closeCameraSheet = () => {
    setSheet(false);
    sheetTrigger.current?.focus({preventScroll:true});
  };
  // This is a non-modal settings region: do not trap focus or mask the
  // recording controls. A fold/resize must not steal focus from a field.
  useEffect(() => {
    if (sheet && !clean) sheetClose.current?.focus({preventScroll:true});
  }, [sheet, clean]);

  useEffect(() => {
    // Battery and storage are ALWAYS collected, including solo mode.
    // One bounded asynchronous poll at a time: never flood WebView or
    // interrupt the user's navigation during slow Android system calls.
    let active = true;
    let running = false;
    const poll = () => {
      if (!active || running) return;
      running = true;
      // Telemetry is still sent to peers, but its unused local React state
      // must not repaint the entire camera screen on each battery update.
      void mesh.sendTelemetry().catch(() => undefined)
        .finally(() => { running = false; });
    };
    // Initial Android metrics compete with the first Chromium/GPU frame.
    // Keep every periodic poll; only schedule the first after UI paint.
    const cancelFirstPoll = scheduleAfterPaintTask(poll, 2400);
    const id = window.setInterval(poll, 5000);
    const onReturn = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      active = false;
      cancelFirstPoll();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
  useEffect(() => () => s.set({ cleanFrame: false }), []);

  const [focusWarning, setFocusWarning] = useState(false); const [focusError, setFocusError] = useState("");
  const owner = useRef(Symbol("camera"));
  const missingSelectedLens = useRef(false);
  const missingSelectedMicrophone = useRef(false);
  const [hotplugRecoveryPending, setHotplugRecoveryPending] = useState(false);
  const [hotplugRevision, setHotplugRevision] = useState(0);
  const foregroundReturn = useRef(new ForegroundReturnEpoch());
  const [foregroundRecoveryRevision, setForegroundRecoveryRevision] = useState(0);
   useEffect(() => {
    const status = {
      visible: !document.hidden,
      recording: s.recording,
      phase: s.recordingPhase,
      preview: cameraState,
      stream,
      selectedDeviceMissing: missingSelectedLens.current || missingSelectedMicrophone.current,
    };
    if (foregroundReturn.current.consumeWhenReady(status))
      setHotplugRevision(revision => revision + 1);
  }, [foregroundRecoveryRevision, s.recording, s.recordingPhase, cameraState, stream]);
  useEffect(() => {
    // Reacquire ONLY the preview, never the recorder, after the old file is
    // safely finalized. The selected physical lens must be available again.
    if (!hotplugRecoveryPending || cameraSwitchBlocked) return;
    setHotplugRecoveryPending(false);
    setHotplugRevision(revision => revision + 1);
  }, [hotplugRecoveryPending, cameraSwitchBlocked]);
  // When a diagnostic releases its camera after a fold/remount, retry the
  // preview. On acquisition the same revision invalidates a racing preview.
  const diagnosticRevision = useSyncExternalStore(
    diagnosticCaptureGate.subscribe, diagnosticCaptureGate.getSnapshot, diagnosticCaptureGate.getSnapshot);
  useEffect(() => {
    if (!previewRequested) return;
    // A refresh queued just before screen lock must not acquire a new lens.
    // The visible-return event will request the preview again when safe.
    if(document.hidden){setCameraState("unavailable");return;}
    // Each lens/fold/diagnostic refresh gets its OWN owner identity. An older
    // pending getUserMedia completion cannot release a newer camera stream.
    let alive = true; const token = Symbol("camera-preview-generation");
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const deviceKey = [appliedDevice.facing, appliedDevice.lens, appliedDevice.mic].join("|");
    if (deviceKey !== retryDeviceKey.current) {
      previewFailures.current = 0;
      retryDeviceKey.current = deviceKey;
    }
    owner.current = token;
    setPreviewRetryPending(false);
    setStream(null); setCameraState("loading"); setFocusWarning(false); setFocusError("");
    const video = appliedDevice.lens ? { deviceId: { exact: appliedDevice.lens } } : { facingMode: appliedDevice.facing };
    const audio = appliedDevice.mic ? { deviceId: { exact: appliedDevice.mic } } : true;
    // All native ownership failures must fail closed: microphone fallback
    // is allowed only *after* the Camera2 check succeeded.
    void acquireWebViewPreviewWithNativeGuard(
      token,{video,audio},isNative()?()=>nativeCapture.status():null,
      {isCurrent:()=>alive&&!document.hidden},
    ).then(next=>{
      if(alive&&!document.hidden){
        previewFailures.current = 0;
        setPreviewRetryPending(false);
        setNativeOwnsCamera(false);setStream(next);setCameraState("live");
      }else{
        cameraController.release(token);
        if(alive)setCameraState("unavailable");
      }
    }).catch(error=>{
      if(!alive)return;
      setNativeOwnsCamera(error instanceof NativeCameraBusyError);
      setCameraState("unavailable");
      // The user has already requested preview. Temporary emulator failures
      // may be rechecked, but never start concurrent getUserMedia calls:
      // CameraController quarantines an unsettled underlying request.
      // Explicit permission denial and mismatched external devices are final.
      if (!document.hidden && !cameraSwitchBlocked && isRetryableCameraPreviewError(error)) {
        const delay = previewRetryDelay(++previewFailures.current);
        if (delay !== null) {
          setPreviewRetryPending(true);
          retryTimer = setTimeout(() => {
            if (alive && !document.hidden && !lastRecordingState.current.recording &&
                !isCameraSwitchBlocked(lastRecordingState.current.recording, lastRecordingState.current.phase)) {
              setHotplugRevision(revision => revision + 1);
            }
          }, delay);
        }
      }
    });
    return () => {
      alive = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      cameraController.release(token);
    };
  }, [previewRequested, appliedDevice.facing, appliedDevice.mic, appliedDevice.lens, diagnosticRevision, hotplugRevision]);
  // WebView may keep a USB-camera track "live" briefly after unplug.
  // Confirm actual removal from two successive device enumerations before
  // interrupting an active recording; never interpret a fold or hidden IDs
  // as a camera disconnect.
  useEffect(() => {
    const deviceId = appliedDevice.lens;
    if (!deviceId || !stream || !navigator.mediaDevices?.enumerateDevices) return;
    const generation = new CameraHotplugGeneration();
    missingSelectedLens.current = false;
    const onDeviceChange = () => {
      const token = generation.next();
      void (async () => {
        try {
          const first = await navigator.mediaDevices.enumerateDevices();
          if (!generation.isCurrent(token)) return;
          if (verifyCameraPresence(deviceId, first) === "present") {
            if (missingSelectedLens.current) {
              missingSelectedLens.current = false;
              setHotplugRecoveryPending(true);
            }
            return;
          }
          if (!await confirmSelectedCameraRemoved(
            deviceId,
            () => navigator.mediaDevices.enumerateDevices(),
            () => generation.isCurrent(token),
            () => new Promise<void>(resolve => window.setTimeout(resolve, 250)),
          )) return;
          missingSelectedLens.current = true;
          setCameraState("unavailable");
          const reason = "Выбранная внешняя камера отключена. Запись прервана; проверьте сохранённый файл.";
          if (dualSession.current) {
            dualSession.current.stop(reason);
            s.set({ recording: false, recordingPhase: "stopping", captureSaveError: reason });
          } else {
            const active = recorderRef.current;
            if (active && active.state !== "inactive") {
              stopReasonRef.current ||= reason;
              s.set({ recording: false, recordingPhase: "stopping", captureSaveError: reason });
              recordingStartCancel.current?.();
              recordingStopWatch.current?.();
              try { active.stop(); } catch (error) {
                s.set({ recording: false, recordingPhase: "error",
                  captureSaveError: reason + " Остановка кодировщика: " + String(error) });
              }
            }
          }
        } catch { /* Failed enumeration cannot prove a disconnection. */ }
      })();
    };
    navigator.mediaDevices.addEventListener?.("devicechange", onDeviceChange);
    return () => {
      generation.invalidate();
      navigator.mediaDevices.removeEventListener?.("devicechange", onDeviceChange);
    };
  }, [stream, appliedDevice.lens, s.set]);
  // Some USB audio drivers do not send MediaStreamTrack.ended on unplug.
  // Confirm the exact chosen microphone twice before treating audio loss as
  // an interrupted recording. A fold alone never proves microphone removal.
  useEffect(() => {
    const micId = appliedDevice.mic;
    if (!micId || !stream || !navigator.mediaDevices?.enumerateDevices) return;
    const generation = new CameraHotplugGeneration();
    missingSelectedMicrophone.current = false;
    const onMicrophoneChange = () => {
      const token = generation.next();
      void (async () => {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (!generation.isCurrent(token)) return;
          if (verifyMicrophonePresence(micId, devices) === "present") {
            if (missingSelectedMicrophone.current) {
              missingSelectedMicrophone.current = false;
              setHotplugRecoveryPending(true);
            }
            return;
          }
          if (!await confirmSelectedMicrophoneRemoved(
            micId,
            () => navigator.mediaDevices.enumerateDevices(),
            () => generation.isCurrent(token),
            () => new Promise<void>(resolve => window.setTimeout(resolve, 250)),
          )) return;
          missingSelectedMicrophone.current = true;
          const reason = "Выбранный внешний микрофон отключён. Запись остановлена; проверьте звук в сохранённом файле.";
          if (dualSession.current) {
            dualSession.current.stop(reason);
            s.set({ recording: false, recordingPhase: "stopping", captureSaveError: reason });
          } else {
            const active = recorderRef.current;
            if (active && active.state !== "inactive") {
              stopReasonRef.current ||= reason;
              s.set({ recording: false, recordingPhase: "stopping", captureSaveError: reason });
              recordingStartCancel.current?.();
              recordingStopWatch.current?.();
              try { active.stop(); } catch (error) {
                s.set({ recording: false, recordingPhase: "error",
                  captureSaveError: reason + " Остановка кодировщика: " + String(error) });
              }
            }
          }
        } catch { /* Unknown microphone inventory is not proof of removal. */ }
      })();
    };
    navigator.mediaDevices.addEventListener?.("devicechange", onMicrophoneChange);
    return () => {
      generation.invalidate();
      navigator.mediaDevices.removeEventListener?.("devicechange", onMicrophoneChange);
    };
  }, [stream, appliedDevice.mic, s.set]);
  const tapFocus = async (event: React.PointerEvent<HTMLVideoElement>) => {
    if (s.touchLocked) return;
    const caps = trackCaps(stream); const support = focusSupport(caps);
    const pointCapable = "pointsOfInterest" in caps;
    setFocusWarning(support === "unsupported" && !pointCapable); setFocusError("");
    if (!pointCapable) {
      if (support !== "unsupported") setFocusError("Камера не сообщает поддержку фокуса по точке");
      return;
    }
    const video = event.currentTarget;
    if (!video.videoWidth || !video.videoHeight) return;
    const point = focusPointInVideoPreview(video,event.clientX,event.clientY);
    const ok = await cameraController.apply(stream, { focusMode: "continuous", pointsOfInterest: [point] });
    // The old lens may finish answering after the user switches cameras.
    if (!ok && cameraMounted.current && latestPhotoStream.current === stream)
      setFocusError("Камера не применила фокус по точке");
  };
  // Pro tools: AI engine, metering, face tracking, RAW capability, photo capture.
  const [aiEngine, setAiEngine] = useState<"native" | "web" | null>(null);
  useEffect(() => {
    if (!previewRequested) return;
    let active = true;
    if (!s.aiEnabled) {
      setAiEngine(null);
      if (isNative()) void hybridAI(false, s.focusModeAI);
      return () => { active = false; };
    }
    // Android may reply after the lens is replaced or this camera screen is
    // unmounted. Only the still-current AI selection can update UI state.
    void hybridAI(true, s.focusModeAI)
      .then(engine => { if (active) setAiEngine(engine); })
      .catch(() => { if (active) setAiEngine("web"); });
    return () => { active = false; };
  }, [previewRequested, s.aiEnabled, s.focusModeAI]);
  const [rawNative, setRawNative] = useState(false);
  const [rawCameras, setRawCameras] = useState<NativeCameraProfile[]>([]);
  const cameraMounted = useRef(true);
  const photoBusy = useRef(false);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  useEffect(() => {
    cameraMounted.current = true;
    let active = true;
    if (isNative() && previewRequested) void MultiCamNative.getCapabilities().then(n => {
      // A prior capabilities request can complete after previewRequested
      // flips off/on. The shared mounted ref alone cannot reject that old
      // reply after a new effect has already set it back to true.
      if (!active || !cameraMounted.current) return;
      const candidates = n.cameras.filter(c => c.raw);
      setRawCameras(candidates);
      setRawNative(candidates.length > 0);
    }).catch(() => { if (active && cameraMounted.current) setRawNative(false); });
    return () => { active = false; cameraMounted.current = false; };
  }, [previewRequested]);
  const [meterOk, setMeterOk] = useState(true);
  useEffect(() => {
    if (!previewRequested || !stream) return;
    let active = true;
    const caps = trackCaps(stream); const poi = "pointsOfInterest" in caps;
    void nativeMetering(s.meterMode).then((native) => {
      // Never submit an advanced constraint to a retired MediaStream just
      // because the old native meter request finished late.
      if (!active || latestPhotoStream.current !== stream) return;
      if (native) { setMeterOk(true); return; }
      if (!poi) { setMeterOk(false); return; }
      setMeterOk(true);
      void applyAdvanced(stream, s.meterMode === "matrix" ? { exposureMode: "continuous", pointsOfInterest: [] } : { exposureMode: "continuous", pointsOfInterest: [{ x: 0.5, y: 0.5 }] });
    }).catch(() => {
      if (active && latestPhotoStream.current === stream) setMeterOk(false);
    });
    return () => { active = false; };
  }, [previewRequested, s.meterMode, stream]);
  useEffect(() => { if (s.eyeAF && !s.aiEnabled) void applyAdvanced(stream, { focusMode: "continuous" }); }, [s.eyeAF, s.aiEnabled, stream]);
  const faceBox = useFaceTracking(videoRef, stream, s.eyeAF || s.aiEnabled, s.aiEnabled && s.focusModeAI === "hybrid_nearest_priority");
  const [countdown, setCountdown] = useState(0); const [flash, setFlash] = useState(0); const [photoMsg, setPhotoMsg] = useState("");
  const [lastPhoto, setLastPhoto] = useState<string | null>(null);
  const photoNoticeTimer = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null); const [intervalOn, setIntervalOn] = useState(false);
  // One object URL at a time: a closed camera must not retain image Blob memory.
  useEffect(() => () => {
    if (lastPhoto) URL.revokeObjectURL(lastPhoto);
  }, [lastPhoto]);
  useEffect(() => () => {
    if (photoNoticeTimer.current !== null) {
      window.clearTimeout(photoNoticeTimer.current);
      photoNoticeTimer.current = null;
    }
  }, []);
  useEffect(() => () => {
    if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
  }, []);
  useEffect(() => {
    // Interval callbacks capture the MediaStream of the old camera.
    // On an external camera disconnect, fold remount or lens change, stop
    // that schedule before it can keep reading the retired stream.
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
      setIntervalOn(false);
    }
  }, [stream]);
  useEffect(() => { const video = videoRef.current; if (!video) return; video.srcObject = stream; return () => { if (video.srcObject === stream) video.srcObject = null; }; }, [stream, cameraState]);
  // The WebView has no guaranteed background camera entitlement. Only react
  // to loss of actual video input; do not interpret CSS resize/folding as a camera error.
  useEffect(() => {
    const interrupt = (reason:string) => {
      // Cancel delayed photography and recording intent synchronously:
      // React may not commit its next render before a late onstart callback.
      photoCountdown.current?.abort();
      activePhoto.current?.abort();
      if(intervalRef.current!==null){
        window.clearInterval(intervalRef.current);intervalRef.current=null;setIntervalOn(false);
      }
      const active=recorderRef.current;
      const action=backgroundCaptureAction(lastRecordingState.current,
        !!active&&active.state!=="inactive",!!dualSession.current||dualSessionStarting.current);
      recordingRequested.current=false;
      // The event can be followed immediately by pagehide before React
      // updates its rendered snapshot. Preserve the latest stop intent.
      if(action==="cancel")lastRecordingState.current={recording:false,phase:"error"};
      else if(action==="stop")lastRecordingState.current={recording:false,phase:"stopping"};
      if(action==="none")return;
      if(action==="cancel"){
        recordingStartCancel.current?.();
        s.set({recording:false,recordingStartedAt:null,paused:false,recordingPhase:"error",captureSaveError:reason});
        return;
      }
      // Stop is idempotent at the recorder/session level. Do not change a
      // saving phase back to stopping on a second pagehide notification.
      if(dualSession.current){
        s.set({recording:false,recordingPhase:"stopping"});
        dualSession.current.stop(reason);
      }else if(dualSessionStarting.current&&!active){
        // The startup callback is gated inside the dual encoder; revoke
        // intent immediately even before its session handle is published.
        s.set({recording:false,recordingPhase:"stopping"});
      }
      if(active&&active.state!=="inactive"){
        stopReasonRef.current ||= reason;
        s.set({recording:false,recordingPhase:"stopping"});
        recordingStartCancel.current?.();
        recordingStopWatch.current?.();
        try{active.stop();}catch(error){
          s.set({recording:false,recordingPhase:"error",captureSaveError:"Ошибка остановки при сворачивании: "+String(error)});
        }
      }
    };
    const returned=()=>{
      foregroundReturn.current.markReturned();
      setForegroundRecoveryRevision(revision=>revision+1);
    };
    const detach=bindCameraLifecycleEvents(document,window,returned,interrupt);
    const videoTrack=stream?.getVideoTracks()[0];
    const onEnded=()=>{
      if(latestPhotoStream.current!==stream)return;
      setCameraState("unavailable");
      if(foregroundReturn.current.markTrackLost())
        setForegroundRecoveryRevision(revision=>revision+1);
      // Use the same intent revocation and first interruption reason as
      // screen lock/pagehide, including starts which have no recorder yet.
      interrupt(recordingInputLostReason("video"));
    };
    videoTrack?.addEventListener("ended",onEnded);
    return ()=>{
      detach();
      videoTrack?.removeEventListener("ended",onEnded);
    };
  }, [stream,s.set]);



  // Manual parameters from the HUD are pushed to the hardware track.
  useEffect(() => { const [n, d] = s.shutter.split("/").map(Number); if (n && d) applyManual(stream, { exposureMode: "manual", exposureTime: Math.round((n / d) * 10000) }); }, [s.shutter, stream]);
  useEffect(() => { if (s.capture.iso !== null) applyManual(stream, { exposureMode: "manual", iso: s.capture.iso }); }, [s.capture.iso, stream]);
  useEffect(() => { applyManual(stream, s.wbKelvin === null ? { whiteBalanceMode: "continuous" } : { whiteBalanceMode: "manual", colorTemperature: s.wbKelvin }); }, [s.wbKelvin, stream]);

  // Recorder is driven by the session command but only shows confirmed recording
  // after MediaRecorder has actually started. All completion paths report errors.
  const pipeRef = useRef<{ stop: () => void } | null>(null);
  const recordingAudio = useRef<ReturnType<typeof createLimiter> | null>(null);
  const recordingStopWatch = useRef<(() => void) | null>(null);
  const recordingStartCancel = useRef<(() => void) | null>(null);
  const recordingSessionGeneration = useRef(0);
  // Event handlers fire later than the render that created their recorder.
  // Read the latest user/remote STOP intent, never the captured old snapshot.
  const recordingRequested = useRef(s.recording);
  recordingRequested.current = s.recording;
  useEffect(() => { recordingAudio.current?.update(s.audioGain, s.audioCeiling); }, [s.audioGain, s.audioCeiling]);
  useEffect(() => {
    // Telemetry is real recorder state, not an unconfirmed command intent.
    mesh.selfRecording = s.recordingPhase === "recording";
    return () => { mesh.selfRecording = false; };
  }, [s.recordingPhase]);
  useEffect(() => {
    const active = recorderRef.current;
    // A separate two-encoder recording session owns both live camera streams.
    if (s.dualCamera && s.captureKind === "video") return;
    if (!s.recording) {
      if (!active && !dualSession.current && isStaleCapture(false,s.recordingPhase)) {
        s.set({recording:false,recordingPhase:"error",recordingStartedAt:null,paused:false,
          captureSaveError:STALE_CAPTURE_MESSAGE});
        return;
      }
      // A remote STOP can arrive before the first recorder exists. In that
      // case there is no onstop callback to clear the transient "stopping"
      // phase; settle it without inventing a saved video.
      if (!active && s.recordingPhase === "stopping" && !dualSession.current) {
        s.set({ recordingPhase: "idle", recordingStartedAt: null });
      }
      if (active && active.state !== "inactive") {
        if (s.captureSaveError === REMOTE_DIRECTOR_LOST_REASON)
          stopReasonRef.current ||= REMOTE_DIRECTOR_LOST_REASON;
        s.set({ recordingPhase: "stopping" });
        recordingStartCancel.current?.();
        recordingStopWatch.current?.();
        try { active.stop(); } catch (error) {
          stopReasonRef.current = "Ошибка остановки видеокодировщика: " + String(error);
          s.set({ recordingPhase: "error", captureSaveError: stopReasonRef.current });
        }
      }
      return;
    }
    if(document.hidden){
      recordingRequested.current=false;
      if(!active||active.state==="inactive")s.set({recording:false,recordingStartedAt:null,recordingPhase:"error",captureSaveError:"Запуск записи отменён: приложение скрыто"});
      return;
    }
    if (!stream?.getVideoTracks().some((t) => t.readyState === "live") || typeof MediaRecorder === "undefined") {
      s.set({ recording: false, recordingStartedAt: null, recordingPhase: "error", captureSaveError: "Камера или видеозапись недоступна" });
      return;
    }
    if (active && active.state !== "inactive") return;
    let gainCtx: AudioContext | null = null;
    let createdRecorder: MediaRecorder | null = null;
    let startGuard: ReturnType<typeof createRecorderStartGuard> | null = null;
    let stopWatch: (() => void) | null = null;
    let detachLostInputHandlers: (() => void) | null = null;
    try {
      chunksRef.current = [];
      stopReasonRef.current = "";
      s.set({ recordingPhase: "starting", captureSaveError: "" });
      const { mode, profile, codec, fps } = s.capture;
      const lapse = mode === "timelapse" ? 1000 : mode === "hyperlapse" ? 200 : 0;
      let source = stream;
      const graded = tuneActive(s) || s.wbKelvin !== null;
      if ((profile !== "standard" || lapse || graded) && videoRef.current) {
        const video = videoRef.current; const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 1280; canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Видеообработка недоступна");
        ctx.filter = [profile === "standard" ? "" : toneFilter(profile), tuneFilter(s), kelvinFilter(s.wbKelvin)].filter(Boolean).join(" ") || "none";
        const draw = () => ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const cs = canvas.captureStream(lapse ? 0 : fps);
        const vt = cs.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
        let raf = 0; let timer = 0;
        if (lapse) timer = window.setInterval(() => { draw(); vt.requestFrame?.(); }, lapse);
        else {
          let lastDeadline = Number.NEGATIVE_INFINITY;
          const loop = (now: number) => {
            if (video.readyState >= 2) {
              const due = advanceCaptureFrameDeadline(now, lastDeadline, fps);
              if (due !== null) { lastDeadline = due; draw(); }
            }
            raf = requestAnimationFrame(loop);
          };
          raf = requestAnimationFrame(loop);
        }
        source = new MediaStream([...cs.getVideoTracks(), ...(lapse ? [] : stream.getAudioTracks())]);
        pipeRef.current = { stop: () => { cancelAnimationFrame(raf); window.clearInterval(timer); cs.getTracks().forEach((t) => t.stop()); } };
      }
      if ((s.audioGain !== 1 || s.audioCeiling < 0) && source.getAudioTracks().length) {
        gainCtx = new AudioContext();
        const src = gainCtx.createMediaStreamSource(new MediaStream(source.getAudioTracks()));
        const limiter = createLimiter(gainCtx, src, s.audioGain, s.audioCeiling);
        recordingAudio.current = limiter;
        const dest = gainCtx.createMediaStreamDestination();
        limiter.output.connect(dest);
        source = new MediaStream([...source.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      }
      const preferred = codecMime(codec);
      const candidates = [preferred, "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
      const mime = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      if (!mime) throw new Error("Поддерживаемый видеокодировщик не найден");
      const recorder = new MediaRecorder(source, { mimeType: mime });
      createdRecorder = recorder;
      recorderRef.current = recorder;
      const camera = s.activeCamera; const startedAt = Date.now();
      const durationClock = new CaptureDurationClock();
      const sessionGeneration = ++recordingSessionGeneration.current;
      const updateCurrentSession = (value: Parameters<typeof s.set>[0]) => {
        if (canPublishCaptureStatus(recordingSessionGeneration.current, sessionGeneration, cameraMounted.current)) {
          // Native recorder events can precede React's next render.
          // Publish the phase to lifecycle handlers synchronously.
          lastRecordingState.current={
            recording:value.recording??lastRecordingState.current.recording,
            phase:value.recordingPhase??lastRecordingState.current.phase,
          };
          s.set(value);
        }
      };
      const spool = new RecordingChunkSpool("single-" + startedAt + "-" + Math.random().toString(36).slice(2));
      let foldTransitions: FoldTransitionEvidence[] = [];
      let foldLoggingStarted = false;
      const onFold = (event: Event) => {
        if (!foldLoggingStarted) return;
        const evidence = normalizeFoldTransition((event as CustomEvent).detail, Date.now());
        if (evidence) foldTransitions = appendFoldTransition(foldTransitions, evidence);
      };
      let recorderError = "";
      spool.onMemoryPressure(() => {
        if (recorder.state === "inactive") return;
        const message = "Хранилище видео недоступно: заполнен аварийный буфер памяти";
        recorderError ||= message;
        stopReasonRef.current ||= message;
        updateCurrentSession({ recording: false, recordingPhase: "stopping", captureSaveError: message });
        recordingStartCancel.current?.();
        recordingStopWatch.current?.();
        try { recorder.stop(); } catch { /* Stop watchdog salvages confirmed fragments. */ }
      });
      const sourceInputTracks = stream.getTracks();
      const lostInputHandlers: Array<{track: MediaStreamTrack; handler: EventListener}> = [];
      detachLostInputHandlers = () => lostInputHandlers.forEach(({track,handler}) => track.removeEventListener("ended",handler));
      const sessionPipe = pipeRef.current;
      const sessionAudio = recordingAudio.current;
      const cleanUp = () => {
        startGuard?.cancel();
        if (recordingStartCancel.current === startGuard?.cancel) recordingStartCancel.current = null;
        window.removeEventListener(FOLD_EVENT, onFold);
        detachLostInputHandlers?.();
        // Old encoder completion must never stop a newer recording's
        // canvas track or audio limiter after a quick tab/session handoff.
        sessionPipe?.stop();
        if (pipeRef.current === sessionPipe) pipeRef.current = null;
        if (recordingAudio.current === sessionAudio) recordingAudio.current = null;
        void gainCtx?.close();
        recorder.onpause = null;
        recorder.onresume = null;
        if (recorderRef.current === recorder) recorderRef.current = null;
        if (recordingStopWatch.current === stopWatch) recordingStopWatch.current = null;
      };
      recorder.onstart = () => {
        const confirmed = startGuard?.started() ?? false;
        if (!confirmed || document.hidden || !recordingRequested.current || !cameraMounted.current ||
            recordingSessionGeneration.current !== sessionGeneration) {
          // A late OEM onstart after STOP/watchdog/remount must never
          // resurrect recording=true or leave a live orphaned encoder.
          stopReasonRef.current ||= "Запуск кодировщика подтверждён после отмены записи";
          requestStop();
          if (recorder.state !== "inactive") {
            try { recorder.stop(); } catch { /* bounded onstop salvage remains armed */ }
          } else guard.finish();
          return;
        }
        markUnfinishedCapture("single", startedAt);
        durationClock.startedAt(performance.now());
        const initialFold = getActiveFoldBaseline();
        if (initialFold) foldTransitions = [initialFold];
        foldLoggingStarted = true;
        updateCurrentSession({ recording: true, recordingStartedAt: Date.now(), recordingPhase: "recording", captureSaveError: "" });
      };
      recorder.onpause = () => durationClock.pausedAtTime(performance.now());
      recorder.onresume = () => durationClock.resumedAt(performance.now());
      recorder.ondataavailable = (event) => { if (event.data.size) spool.append(event.data); };
      recorder.onerror = (event) => {
        startGuard?.cancel();
        recorderError = (event as Event & { error?: Error }).error?.message || "Ошибка кодировщика";
        updateCurrentSession({ recordingPhase: "error", captureSaveError: recorderError });
        recordingStartCancel.current?.();
        recordingStopWatch.current?.();
        if (recorder.state !== "inactive") try { recorder.stop(); } catch { /* already stopped */ }
      };
      const finalizeRecording = () => { void (async () => {
        // Stop callback time includes any delayed finalization; it is only an
        // approximate lower-confidence duration signal, never codec FPS proof.
        const elapsedMs = lapse ? null : durationClock.durationMs();
        cleanUp();
        updateCurrentSession({ recording: false, recordingStartedAt: null, paused: false });
        const stopReason = stopReasonRef.current;
        updateCurrentSession({ recordingPhase: "saving" });
        const blob = await spool.finish(mime);
        const plan = planRecordingFinalization(blob.size, recorderError, stopReason);
        if (!plan.attemptSave) {
          updateCurrentSession({ recordingPhase: "error", captureSaveError: plan.message });
          return;
        }
        updateCurrentSession({ recordingPhase: "saving", captureSaveError: plan.incomplete ? plan.message : "Проверяю сохранение записи…" });
        const clipId = `clip-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
        const clip: RecordedClip = {
          id: clipId, createdAt: startedAt, camera, mode, profile,
          playbackRate: lapse ? lapse / (1000 / 30) : 1, blob,
          foldTransitions, foldContinuityVerified: false,
        };
        void saveRecordedClip(clip).then(async () => {
          await spool.clearAfterSave();
          // Reopen after cleanup: the earlier read alone did not prove
          // independence from the temporary file.
          await assertSavedClipsReadable([clip]);
          clearUnfinishedCapture("single", startedAt);
          updateCurrentSession({ recordingPhase: plan.incomplete ? "error" : "saving",
            captureSaveError: (plan.incomplete ? plan.message + " " : "") +
              "Файл записан. Проверяю воспроизведение…" });
          window.dispatchEvent(new Event("multicam-clips-changed"));
          // Do not evaluate the video verification graph on an idle camera.
          // The clip is already durable; a failed lazy import is handled by
          // the same verification error path, never by the save-failure path.
          void import("@/lib/clip-playback").then(async ({verifyStoredClipPlayback, sampleStoredClipDisplayedFps, assessSavedVideoDuration}) => {
            const evidence = await verifyStoredClipPlayback(clipId);
            const durationEvidence = assessSavedVideoDuration(elapsedMs, evidence.durationSeconds);
            // Do not leave a materially shortened recording marked as
            // successfully verified merely because its first frame decoded.
            updateCurrentSession({ recordingPhase: plan.incomplete || durationEvidence.status === "short" ? "error" : "saved",
              captureSaveError: (plan.incomplete ? plan.message + " " : "") +
              "Видео сохранено; первый кадр декодирован: " + evidence.width + "×" + evidence.height +
              ". " + durationEvidence.message + " Измеряю отображаемые кадры…" });
            void sampleStoredClipDisplayedFps(clipId).then(sample => {
              updateCurrentSession({ captureSaveError: (plan.incomplete ? plan.message + " " : "") +
                "Клип сохранён; первый кадр декодирован. " + durationEvidence.message + " " +
                (sample.approximateFps !== null ? "Оценка показанных кадров: " + sample.approximateFps + " FPS. " : "Оценка FPS недоступна. ") +
                "Проверяю последующие участки файла…" });
              void import("@/lib/clip-checkpoints").then(({probeStoredClipCheckpoints}) =>
                probeStoredClipCheckpoints(clipId, evidence.durationSeconds)).then(checks => {
                updateCurrentSession({ captureSaveError: (plan.incomplete ? plan.message + " " : "") +
                  durationEvidence.message + " " + checks.message +
                  " FPS кодека, HDR, EIS/OIS и полная непрерывность не подтверждены." });
              }).catch(() => {
                updateCurrentSession({ captureSaveError: (plan.incomplete ? plan.message + " " : "") +
                  durationEvidence.message + " Дополнительные кадры проверить не удалось." });
              });
            }).catch(() => {
              updateCurrentSession({ captureSaveError: (plan.incomplete ? plan.message + " " : "") +
                "Клип сохранён и первый кадр декодирован. " +
                durationEvidence.message + " Оценка FPS недоступна." });
            });
          }).catch(error => {
            updateCurrentSession({ recordingPhase: "error", captureSaveError: (plan.incomplete ? plan.message + " " : "") +
              "Файл записан, но воспроизведение не подтверждено: " +
              (error instanceof Error ? error.message : String(error)) });
          });
        }).catch((error: unknown) => {
          updateCurrentSession({ recordingPhase: "error", captureSaveError: error instanceof Error ? error.message : String(error) });
        });
      })().catch((error: unknown) => {
        updateCurrentSession({ recordingPhase: "error", captureSaveError: error instanceof Error ? error.message : String(error) });
      }); };
      const guard = createRecordingStopGuard(finalizeRecording, () => {
        recorderError ||= "Видеокодировщик не подтвердил остановку за 12 секунд";
      });
      const requestStop = () => {
        foldLoggingStarted = false;
        durationClock.stopRequestedAt(performance.now());
        guard.waitForStop();
      };
      stopWatch = requestStop;
      recordingStopWatch.current = requestStop;
      recorder.onstop = guard.finish;
      startGuard = createRecorderStartGuard(() => {
        recorderError ||= "Видеокодировщик не подтвердил запуск за 8 секунд";
        stopReasonRef.current = recorderError;
        updateCurrentSession({ recording: false, recordingPhase: "stopping", captureSaveError: recorderError });
        requestStop();
        if (recorder.state !== "inactive") {
          try { recorder.stop(); } catch { /* onstop guard salvages existing chunks */ }
        } else guard.finish();
      });
      recordingStartCancel.current = startGuard.cancel;
      for (const track of sourceInputTracks) {
        const handler: EventListener = () => {
          if (recorder.state === "inactive") return;
          const reason = recordingInputLostReason(track.kind === "audio" ? "audio" : "video");
          recorderError ||= reason;
          if (!stopReasonRef.current) stopReasonRef.current = reason;
          updateCurrentSession({ recording: false, recordingPhase: "stopping", captureSaveError: reason });
          recordingStartCancel.current?.();
          recordingStopWatch.current?.();
          try { recorder.stop(); } catch { /* stop guard salvages emitted data */ }
        };
        track.addEventListener("ended",handler,{once:true});
        lostInputHandlers.push({track,handler});
      }
      recorder.start(1000);
      window.addEventListener(FOLD_EVENT, onFold);
    } catch (error) {
      // MediaRecorder.start() can throw synchronously. Cancel its 8-second
      // watchdog now, otherwise a stale timeout may later stop a NEW capture.
      startGuard?.cancel();
      detachLostInputHandlers?.();
      if (recordingStartCancel.current === startGuard?.cancel) recordingStartCancel.current = null;
      if (stopWatch && recordingStopWatch.current === stopWatch) recordingStopWatch.current = null;
      if (createdRecorder) {
        if (createdRecorder.state !== "inactive") {
          try { createdRecorder.stop(); } catch { /* existing onstop salvages data */ }
        } else {
          createdRecorder.onstart = null; createdRecorder.onerror = null;
          createdRecorder.ondataavailable = null; createdRecorder.onstop = null;
          createdRecorder.onpause = null; createdRecorder.onresume = null;
        }
      }
      if (recorderRef.current === createdRecorder) recorderRef.current = null;
      pipeRef.current?.stop(); pipeRef.current = null;
      recordingAudio.current = null;
      void gainCtx?.close();
      s.set({ recording: false, recordingStartedAt: null, recordingPhase: "error", captureSaveError: error instanceof Error ? error.message : String(error) });
    }
  }, [s.recording, stream, s.dualCamera, s.captureKind]);
  useEffect(() => {
    if (!s.dualCamera || s.captureKind !== "video") return;
    if (!s.recording) {
      if (dualSession.current) dualSession.current.stop(
        s.captureSaveError === REMOTE_DIRECTOR_LOST_REASON ? REMOTE_DIRECTOR_LOST_REASON : "");
      else if (!dualSessionStarting.current && s.recordingPhase === "stopping")
        s.set({ recordingPhase: "idle", recordingStartedAt: null });
      return;
    }
    if (dualSession.current || dualSessionStarting.current) return;
    if(document.hidden){
      recordingRequested.current=false;
      s.set({recording:false,recordingStartedAt:null,recordingPhase:"error",captureSaveError:"Запуск двухкамерной записи отменён: приложение скрыто"});
      return;
    }
    if (!independentStreamsReady(stream, secondaryStream)) {
      s.set({ recording: false, recordingPhase: "error", captureSaveError: "Dual Camera: две разные живые камеры не подтверждены. Выберите вторую камеру." });
      return;
    }
    dualSessionStarting.current = true;
    try {
      const dualGeneration = ++recordingSessionGeneration.current;
      const updateCurrentDual = (value: Parameters<typeof s.set>[0]) => {
        if (canPublishCaptureStatus(recordingSessionGeneration.current, dualGeneration, cameraMounted.current)) {
          // Native recorder events can precede React's next render.
          // Publish the phase to lifecycle handlers synchronously.
          lastRecordingState.current={
            recording:value.recording??lastRecordingState.current.recording,
            phase:value.recordingPhase??lastRecordingState.current.phase,
          };
          s.set(value);
        }
      };
      s.set({ recordingPhase: "starting", captureSaveError: "" });
      const dualStartedAt = Date.now();
      const session = startDualRecording(stream!, secondaryStream!, skew => {
        markUnfinishedCapture("dual", dualStartedAt);
        updateCurrentDual({ recording: true, recordingStartedAt: Date.now(), recordingPhase: "recording",
          captureSaveError: "Два кодировщика запущены. Разница старта " + skew + " мс; синхронизация кадров не проверена." });
      },()=>!document.hidden&&recordingRequested.current&&cameraMounted.current&&recordingSessionGeneration.current===dualGeneration);
      dualSession.current = session;
      void session.done.then(result => {
        if (result.savedIds.length) clearUnfinishedCapture("dual", dualStartedAt);
        updateCurrentDual({ recording: false, recordingStartedAt: null,
          recordingPhase: result.paired ? "saved" : "error", captureSaveError: result.message });
        // The library must refresh even if a newer camera screen is active.
        if (result.savedIds.length) window.dispatchEvent(new Event("multicam-clips-changed"));
      }).catch(error => {
        updateCurrentDual({ recording: false, recordingStartedAt: null, recordingPhase: "error",
          captureSaveError: "Dual Camera: " + String(error) });
      }).finally(() => { if (dualSession.current === session) dualSession.current = null; });
    } catch (error) {
      s.set({ recording: false, recordingStartedAt: null, recordingPhase: "error", captureSaveError: String(error) });
    } finally { dualSessionStarting.current = false; }
  }, [s.recording, s.dualCamera, s.captureKind, stream, secondaryStream]);
  useEffect(() => () => {
    // Old asynchronous recorder callbacks cannot change the new screen state.
    recordingSessionGeneration.current++;
    const recorder = recorderRef.current;
    dualSession.current?.stop("Экран камеры закрыт");
    if (recorder && recorder.state !== "inactive") {
      recordingStartCancel.current?.();
      recordingStopWatch.current?.();
      try { recorder.stop(); } catch { /* fallback finalizes available chunks */ }
    }
    // Recorder onstop owns encoder buffers until its save transaction completes.
    if (!recorder || recorder.state === "inactive") pipeRef.current?.stop();
    mesh.selfRecording = false;
    // MediaRecorder callbacks from the destroyed component are intentionally
    // invalidated. Publish an uncertainty state instead of waiting forever
    // for a "saved" callback that can no longer update shared navigation.
    const latest=lastRecordingState.current;
    if(interruptedOnCameraExit(latest.phase,Boolean(recorder||dualSession.current))){
      s.set({recording:false,recordingPhase:"error",recordingStartedAt:null,paused:false,
        captureSaveError:STALE_CAPTURE_MESSAGE});
    } else {
      s.set({recording:false,recordingStartedAt:null,paused:false});
    }
  }, [s.set]);
  useEffect(() => {
    const r = recorderRef.current; if (!r) return;
    if (s.paused && r.state === "recording") r.pause(); else if (!s.paused && r.state === "paused") r.resume();
  }, [s.paused]);

  const wbTint = s.wbKelvin === null ? "" : s.wbKelvin < 5600 ? ` sepia(${((5600 - s.wbKelvin) / 3100) * 0.35})` : ` hue-rotate(${((s.wbKelvin - 5600) / 2400) * -12}deg) saturate(.92)`;
  const previewFilter = [s.capture.profile === "standard" ? "" : toneFilter(s.capture.profile), tuneFilter(s), kelvinFilter(s.wbKelvin)].filter(Boolean).join(" ");
  const notify = (m: string) => {
    if (!cameraMounted.current) return;
    // A burst of photos or retries previously accumulated stale 2.5 s timers
    // and caused old notifications to overwrite fresh user feedback.
    if (photoNoticeTimer.current !== null) window.clearTimeout(photoNoticeTimer.current);
    setPhotoMsg(m);
    photoNoticeTimer.current = window.setTimeout(() => {
      photoNoticeTimer.current = null;
      if (cameraMounted.current) setPhotoMsg("");
    }, 2500);
  };
  // Closing/switching the camera cancels expensive photo pixel loops rather
  // than letting a stale 40-frame exposure pin the old WebView memory.
  // A user can exit Camera while the delayed shutter is counting down.
  // Cancel both delayed work and any photo pixel processing on navigation,
  // unmount, or lens change. Never wake a disposed Camera view.
  useEffect(() => () => {
    activePhoto.current?.abort();
    photoCountdown.current?.abort();
  }, [stream]);
  const shootOnce = async () => {
    if (photoBusy.current || document.hidden || !cameraMounted.current) return;
    const photoAbort = new AbortController();
    activePhoto.current = photoAbort;
    photoBusy.current = true; setPhotoProcessing(true);
    try {
    if (s.shoot.raw) {
      const target = rawCameras.find(c => c.cameraId === s.rawCameraId);
      if (!target) { notify("RAW: выберите камеру Android Camera2 в параметрах съёмки"); return; }
      if (s.recording || cameraSwitchBlocked) { notify("RAW во время видеозаписи недоступен"); return; }
      // WebView currently owns the camera. Camera2 cannot open the same sensor
      // until the active MediaStream is actually released.
      cameraController.release(owner.current);
      setStream(null); setCameraState("loading");
      try {
        const output = await captureRealDng(target.cameraId);
        if (cameraMounted.current) notify("Настоящий DNG сохранён: " + output.bytes + " байт. CAM " + output.cameraId);
      } catch (error) {
        if (cameraMounted.current) notify("RAW не сохранён: " + (error instanceof Error ? error.message : String(error)));
      } finally {
        if (cameraMounted.current) {
          // Restore the previous user-selected WebView lens; never silently
          // claim that Camera2 ID equals the WebView device ID.
          const video = appliedDevice.lens ? { deviceId: { exact: appliedDevice.lens } } : { facingMode: appliedDevice.facing };
          const audio = appliedDevice.mic ? { deviceId: { exact: appliedDevice.mic } } : true;
          try {
            const restored = await acquireWebViewPreviewWithNativeGuard(
              owner.current,{video,audio},isNative()?()=>nativeCapture.status():null,
              {isCurrent:()=>cameraMounted.current},
            );
            if (cameraMounted.current) { setStream(restored); setCameraState("live"); }
            else restored.getTracks().forEach(track => track.stop());
          } catch (error) {
            if (cameraMounted.current) {
              setCameraState("unavailable");
              notify("RAW завершён, но не удалось восстановить предпросмотр: " + String(error));
            }
          }
        }
      }
      return;
    }
    const v = videoRef.current; if (!v || cameraState !== "live" || !v.videoWidth) { notify("Камера недоступна — снимок невозможен"); return; }
    const sh = s.shoot; const shots: Blob[] = []; let mode = "single";
    if (sh.bracket) {
      mode = "bracket";
      const r = capRange(trackCaps(stream), "exposureCompensation");
      const bracket = await runExposureBracket(
        [-2, 0, 2],
        (ev) => r
          ? applyAdvanced(stream, { exposureCompensation: Math.min(r[1], Math.max(r[0], ev)) })
          : Promise.resolve(),
        () => grabFrames(v, previewFilter, 1, 0, photoAbort.signal),
        photoAbort.signal,
        () => cameraMounted.current && latestPhotoStream.current === stream,
        Boolean(r),
      );
      shots.push(...bracket);
    } else if (sh.burst) {
      mode = "burst";
      for (let k = 0; k < 5; k++) {
        if (photoAbort.signal.aborted || !cameraMounted.current) return;
        const b = await grabFrames(v, previewFilter, 1, 0, photoAbort.signal);
        if (b) shots.push(b);
        if (k < 4 && !(await waitForPhotoDelay(120, photoAbort.signal))) return;
      }
    }
    else if (sh.night) { mode = s.aiEnabled ? "night-ml" : "night"; const b = await grabFrames(v, previewFilter, s.aiEnabled ? 12 : 8, s.aiEnabled ? 900 : 600, photoAbort.signal); if (b) shots.push(b); }
    else if (sh.longExp) { mode = "long-exposure"; const b = await grabFrames(v, previewFilter, 40, 2000, photoAbort.signal); if (b) shots.push(b); }
    else { const b = await grabFrames(v, previewFilter, 1, 0, photoAbort.signal); if (b) shots.push(b); }
    if (photoAbort.signal.aborted) return;
    if (!shots.length) { notify("Не удалось получить кадр"); return; }
    for (const b of shots) {
      if (photoAbort.signal.aborted) return;
      await savePhoto(b, { mode, camera: s.activeCamera, facing: s.facing });
    }
    // IndexedDB may finish committing AFTER the user closed this camera.
    // Never show a stale flash/toast or create an orphaned object URL.
    if (photoAbort.signal.aborted || !cameraMounted.current) return;
    setFlash((f) => f + 1); setLastPhoto(URL.createObjectURL(shots[shots.length - 1]!));
    notify(shots.length > 1 ? `Сохранено ${shots.length} кадров из видеопотока` : "Кадр видеопотока сохранён");
    } catch (error) {
      if (!photoAbort.signal.aborted && cameraMounted.current)
        notify("Кадр не сохранён: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      // An older (aborted) photo or IndexedDB write may finish after a
      // replacement photo has started. Only the current request may release
      // the busy flag or reset the new request's progress indicator.
      if (activePhoto.current === photoAbort) {
        activePhoto.current = null;
        photoBusy.current = false;
        if (cameraMounted.current) setPhotoProcessing(false);
      }
    }
  };
  const capturePhoto = async () => {
    if (!cameraMounted.current || document.hidden) return;
    if (intervalRef.current) { window.clearInterval(intervalRef.current); intervalRef.current = null; setIntervalOn(false); notify("Интервальная съёмка остановлена"); return; }
    // Prevent duplicate countdowns before React disables the shutter.
    if (countdown || photoCountdown.current) return;
    const request = new AbortController();
    photoCountdown.current = request;
    try {
      if (s.shoot.timer) {
        for (let k = s.shoot.timer; k > 0; k--) {
          if (request.signal.aborted || !cameraMounted.current) return;
          setCountdown(k);
          if (!(await waitForPhotoDelay(1000, request.signal))) return;
        }
      }
      if (request.signal.aborted || !cameraMounted.current) return;
      setCountdown(0);
      await shootOnce();
      if (request.signal.aborted || !cameraMounted.current) return;
      if (s.shoot.interval) {
        intervalRef.current = window.setInterval(() => {
          if (cameraMounted.current && !document.hidden) void shootOnce();
        }, s.shoot.interval * 1000);
        setIntervalOn(true);
      }
    } finally {
      if (photoCountdown.current === request) photoCountdown.current = null;
      if (cameraMounted.current) setCountdown(0);
    }
  };
  const meterIcon = s.meterMode === "matrix" ? <Grid3x3 className="size-3.5" /> : s.meterMode === "center" ? <Circle className="size-3.5" /> : <Crosshair className="size-3.5" />;
  const meterLabel = s.meterMode === "matrix" ? "Матричный" : s.meterMode === "center" ? "Центральный" : "Точечный";
  const toggleHud = (h: Hud) => setHud((cur) => cur === h ? null : h);
  const gridName = GRIDS.find((g) => g.id === s.grid)?.label ?? "Выкл";

  return <div className={`camera-screen text-foreground ${clean ? "clean" : ""} ${cameraState !== "live" ? "camera-offline" : ""}`}>
    <section className={`camera-live-view absolute inset-0 overflow-hidden ${cameraState === "live" ? "bg-viewfinder" : "camera-preview-placeholder"} ${s.recording && !clean ? "tally-frame" : ""}`}>
      {cameraState === "live" ? <video ref={videoRef} onPointerUp={(e) => void tapFocus(e)} autoPlay muted playsInline className={`h-full w-full object-cover ${s.anamorphic === "1.33x" ? "scale-x-[1.33]" : s.anamorphic === "1.55x" ? "scale-x-[1.55]" : ""}`} style={{ filter: `${s.capture.profile === "standard" ? "" : toneFilter(s.capture.profile)} contrast(${1 + s.distortion / 300}) saturate(${s.selectedLut === "Neutral" ? 1 : 1.18})${wbTint} ${tuneFilter(s)}` }} /> : <div className="absolute inset-0 flex items-center justify-center px-5 text-center text-sm text-foreground" role="status"><div className="camera-preview-status relative z-10 w-full max-w-md rounded-2xl px-4 py-5">
        <Camera aria-hidden="true" className="camera-preview-symbol mx-auto size-8 text-primary" />
        <p>{!previewRequested ? "Проверка завершена. Камера не открывалась." : cameraState === "loading" ? "Подключение камеры…" : nativeOwnsCamera ? "Камера занята отдельной нативной записью Android. Управление записью находится в Настройках. Текущий MP4 продолжается без предпросмотра WebView." : previewRetryPending ? "Камера пока не ответила. Интерфейс работает, повторная попытка будет выполнена автоматически." : "Камера недоступна. Проверьте разрешения или занятость камеры другим приложением."}</p>
        {cameraState !== "loading" && !nativeOwnsCamera && <button type="button" className="camera-preview-retry" onClick={() => { previewFailures.current = 0; setPreviewRetryPending(false); setPreviewRequested(true); setHotplugRevision(revision => revision + 1); }}><Camera aria-hidden="true" className="size-4" />Включить камеру</button>}
       </div></div>}
      {dualPreviewEnabled && <DualCameraPreview primaryStream={stream} onSecondaryStream={setSecondaryStream} recording={s.recording || isDualEncoderStillFinishing(s.recordingPhase)} hidden={clean} />}
      {!clean && <>
        {s.dualCamera && s.recording && <div className="absolute end-3 top-10 rounded-md bg-card p-2 text-[10px] text-muted-foreground">Dual Camera · две отдельные дорожки (без покадровой синхронизации)</div>}
        {s.focusPeaking && <div className="focus-peaking pointer-events-none absolute inset-0" />}
        {s.zebras && <div className="zebra-overlay pointer-events-none absolute inset-0 opacity-30" />}
        {s.grid !== "off" && <div className={`pointer-events-none absolute inset-0 grid-overlay grid-${s.grid}`} />}
        {s.falseColor && cameraState === "live" && <FalseColorOverlay videoRef={videoRef} />}
        {faceBox && <div className="pointer-events-none absolute rounded-md border-2 border-tracking transition-all duration-100" style={{ left: `${faceBox.x * 100}%`, top: `${faceBox.y * 100}%`, width: `${faceBox.w * 100}%`, height: `${faceBox.h * 100}%` }}><span className="absolute -top-5 left-0 rounded-sm bg-tracking px-1.5 py-0.5 text-[9px] font-bold text-tracking-foreground">{s.aiEnabled ? "AI · FACE" : "EYE AF"}</span></div>}
        {s.teleprompter && s.teleprompterText.trim() && <div className="teleprompter-mask pointer-events-none absolute inset-x-6 top-[22%] h-32 overflow-hidden text-center font-medium" style={{ fontSize: `${s.teleprompterSize}px` }}><motion.p animate={{ y: [130, -180] }} transition={{ duration: Math.max(4, 60 - s.teleprompterSpeed), repeat: Infinity, ease: "linear" }}>{s.teleprompterText}</motion.p></div>}
      </>}
      {flash > 0 && <div key={flash} className="photo-flash pointer-events-none absolute inset-0 bg-foreground opacity-0" />}
      {countdown > 0 && <div className="pointer-events-none absolute inset-0 grid place-items-center text-7xl font-bold text-foreground drop-shadow-lg">{countdown}</div>}
    </section>

    {!clean && deviceSwitchQueued && <div role="status" className="absolute inset-x-3 bottom-40 z-30 rounded-md border border-border bg-card px-3 py-2 text-xs text-foreground">Смена объектива/микрофона отложена до завершения сохранения текущего видео.</div>}
    {!clean && s.captureSaveError && <div role="alert" className="absolute inset-x-3 bottom-28 z-30 rounded-md border border-warning bg-card px-3 py-2 text-xs text-foreground">{s.captureSaveError}</div>}
    {/* HUD status bar */}
    <div className="camera-hud absolute inset-x-2 top-2 z-20 flex items-start gap-1.5">
      {!clean && <div className="camera-hud-controls scrollbar-none flex min-w-0 flex-1 gap-1">
        <span className="hud-chip"><span className={`h-1.5 w-1.5 rounded-full ${cameraState === "live" ? "bg-status" : "bg-warning"}`} />{cameraState === "live" ? t("live") : !previewRequested ? "СИМ" : cameraState === "loading" ? "…" : "НЕТ КАМЕРЫ"}</span>
        <button className={`hud-chip ${hud === "shutter" ? "active" : ""}`} aria-expanded={hud === "shutter"} aria-label={`Выдержка: ${s.shutter}`} onClick={() => toggleHud("shutter")}>{s.shutter}s</button>
        <button className={`hud-chip ${hud === "iso" ? "active" : ""} ${camCaps && !camCaps.iso ? "opacity-40" : ""}`} aria-expanded={hud === "iso"} aria-label={`ISO: ${s.capture.iso ?? "Авто"}`} onClick={() => toggleHud("iso")}>ISO {s.capture.iso ?? "A"}</button>
        <button className={`hud-chip ${hud === "wb" ? "active" : ""}`} aria-expanded={hud === "wb"} aria-label={`Баланс белого: ${s.wbKelvin ?? "Авто"}`} onClick={() => toggleHud("wb")}>WB {s.wbKelvin ? `${s.wbKelvin}K` : "A"}</button>
        <button className={`hud-chip ${hud === "grid" ? "active" : ""}`} aria-expanded={hud === "grid"} aria-label={`Сетка: ${gridName}`} onClick={() => toggleHud("grid")}>#{gridName}</button>
        <button className={`hud-chip ${meterOk ? "" : "opacity-40"}`} title={meterOk ? `Замер: ${meterLabel}` : "Камера не поддерживает выбор точки замера"} aria-label={`Режим замера: ${meterLabel}`} onClick={() => s.set({ meterMode: s.meterMode === "matrix" ? "center" : s.meterMode === "center" ? "spot" : "matrix" })}>{meterIcon}</button>
      </div>}
      <div className="ms-auto flex shrink-0 items-center gap-1.5"><button aria-label="ИИ-ассистент" aria-pressed={s.aiEnabled} title={s.aiEnabled ? `ИИ включён (${aiEngine === "native" ? "ML Kit" : faceDetectorAvailable() ? "браузер: лица" : "браузер: без детектора лиц"})` : "Включить ИИ"} onClick={() => s.set({ aiEnabled: !s.aiEnabled })} className={`hud-chip shrink-0 ${s.aiEnabled ? "active" : ""}`}><Sparkles className="size-3.5" />AI</button><button aria-label={clean ? "Показать интерфейс" : "Режим чистого кадра"} title="Режим чистого кадра" onClick={() => { setHud(null); setSheet(false); s.set({ cleanFrame: !clean }); }} className={`hud-chip shrink-0 ${clean ? "opacity-60" : ""}`}>{clean ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}</button></div>
    </div>

    {!clean && <div className="absolute start-2 top-11 z-20 flex flex-col items-start gap-1">
      {photoMsg && <span className="glass-panel rounded-full px-2 py-0.5 text-[10px]">{photoMsg}</span>}
    </div>}
    {!clean && s.audioUi && <AudioRail stream={stream} />}

    <AnimatePresence>{hud && !clean && <motion.div key={hud} initial={{ opacity: 0, y: -6, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ type: "spring", stiffness: 420, damping: 32 }} className="glass-panel absolute inset-x-3 top-12 z-30 rounded-xl p-3 text-xs">
      {hud === "shutter" && <MicroSlider accessibleName={t("shutter")} label={<LongPressLabel tipKey="shutter" onOpen={setTipKey}>{t("shutter")}</LongPressLabel>} help="shutter" value={`${s.shutter}s`} v={Math.max(0, SHUTTERS.indexOf(s.shutter))} min={0} max={SHUTTERS.length - 1} on={(i) => s.set({ shutter: SHUTTERS[i] ?? "1/48" })} />}
      {hud === "iso" && camCaps && !camCaps.iso && <p className="text-muted-foreground">ISO · {NS}</p>}
      {hud === "wb" && camCaps && !camCaps.whiteBalance && !camCaps.colorTemperature && <p className="text-muted-foreground">Баланс белого · {NS} (только предпросмотр)</p>}
      {hud === "iso" && (!camCaps || camCaps.iso) && <MicroSlider accessibleName="ISO" label={<span className="flex items-center gap-1">ISO<HelpDot id="manualIso" /></span>} value={s.capture.iso ?? "Авто"} v={s.capture.iso ?? 100} min={50} max={3200} step={50} on={(iso) => s.set({ capture: { ...s.capture, iso }, isoLock: true })} onAuto={() => s.set({ capture: { ...s.capture, iso: null }, isoLock: false })} />}
      {hud === "wb" && <MicroSlider accessibleName="Баланс белого" label={<span className="flex items-center gap-1">Баланс белого<HelpDot id="wbKelvin" /></span>} value={s.wbKelvin ? `${s.wbKelvin}K` : "Авто"} v={s.wbKelvin ?? 5600} min={2500} max={8000} step={100} on={(wbKelvin) => s.set({ wbKelvin, wbLock: true })} onAuto={() => s.set({ wbKelvin: null, wbLock: false })} />}
      {hud === "grid" && <div className="flex items-center gap-1"><HelpDot id="grid" />{GRIDS.map((g) => <button key={g.id} onClick={() => s.set({ grid: g.id })} className={`flex-1 rounded-md px-1 py-1.5 text-[10px] ${s.grid === g.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{g.label}</button>)}</div>}
    </motion.div>}</AnimatePresence>

    {/* Connected secondary cameras only */}
    {!clean && peers.length > 0 && <div className="scrollbar-none absolute inset-x-3 bottom-[15rem] z-10 flex gap-1.5 overflow-x-auto">
      {peers.map((n, i) => <button key={n.id} onClick={() => s.set({ activeCamera: i + 2 })} className={`glass-panel min-w-[7rem] rounded-md px-2 py-1.5 text-start text-[10px] ${s.activeCamera === i + 2 ? "ring-1 ring-primary" : ""}`}><div className="flex items-center justify-between gap-1"><span className="truncate font-semibold">CAM {i + 2} · {n.name}</span><span className={n.recording ? "text-record" : "text-status"}>●</span></div><div className="mt-0.5 flex justify-between gap-1 text-muted-foreground"><span>{n.battery ?? "–"}%</span><span>{n.storageMB ?? "–"} MB</span><span>{n.latency ?? "–"}ms</span></div></button>)}
    </div>}

    {!clean && <div className="absolute inset-x-3 bottom-[12.25rem] z-10"><FocusRail stream={stream} />{focusWarning && <p role="alert" className="glass-panel rounded-lg px-3 py-2 text-center text-xs">Ручной фокус: камера не сообщает диапазон фокусировки</p>}{focusError && <p role="status" className="glass-panel rounded-lg px-3 py-2 text-center text-xs">{focusError}</p>}</div>}

    {/* Settings sheet with accordions */}
    <AnimatePresence>{sheet && !clean && <motion.div initial={{ y: 12 }} animate={{ y: 0 }} exit={{ y: 12 }} transition={{ type: "tween", duration: 0.16, ease: [0.2, 0.7, 0.2, 1] }} role="region" aria-label="Параметры камеры" id="camera-settings-panel" onKeyDown={event=>{if(event.key==="Escape"&&!event.defaultPrevented&&!tipKey&&event.currentTarget.contains(event.target as Node)){event.preventDefault();event.stopPropagation();closeCameraSheet();}}} className="camera-settings-sheet absolute inset-x-2 bottom-2 top-2 z-30 overflow-y-auto overscroll-contain rounded-2xl p-2 text-xs">
      <div className="camera-settings-sheet-header sticky -top-2 z-10 -mx-2 -mt-2 mb-1 flex items-center justify-between px-3 py-2"><b className="text-xs">Параметры</b><button ref={sheetClose} aria-label="Закрыть параметры" onClick={closeCameraSheet} className="rounded-full p-1 text-muted-foreground hover:text-foreground"><X className="size-4" /></button></div>
      <Accordion title="Инструменты кадра" defaultOpen>
        <div className="flex flex-wrap gap-1.5">
          {tools.map(([key, label, Icon]) => <span key={key} className="inline-flex items-center gap-0.5"><ToolButton active={s[key]} onTap={() => s.set({ [key]: !s[key] })} onLong={() => setTipKey(key)}><Icon />{t(label)}</ToolButton><HelpDot id={label} /></span>)}
          <span className="inline-flex items-center gap-0.5"><Button size="sm" variant={s.eyeAF ? "default" : "outline"} aria-pressed={s.eyeAF} title={faceDetectorAvailable() ? "Следящий автофокус по лицу/глазам" : "Следящий AF (детектор лиц в этом браузере недоступен — только AF-C)"} onClick={() => s.set({ eyeAF: !s.eyeAF })}><ScanFace />Трекинг / Глаза</Button><HelpDot id="track" /></span>
          <span className="inline-flex items-center gap-0.5"><Button size="sm" variant={s.falseColor ? "default" : "outline"} aria-pressed={s.falseColor} onClick={() => s.set({ falseColor: !s.falseColor })}><Palette />Ложные цвета</Button><HelpDot id="falseColor" /></span>
          <span className="inline-flex items-center gap-0.5"><Button size="sm" variant={s.audioUi ? "default" : "outline"} aria-pressed={s.audioUi} onClick={() => s.set({ audioUi: !s.audioUi })}><AudioLines />Звук‑метр</Button><HelpDot id="audioMeter" /></span>
          <span className="inline-flex items-center gap-0.5"><Button size="sm" variant={s.dualCamera ? "default" : "outline"} aria-pressed={s.dualCamera} disabled={cameraSwitchBlocked} onClick={() => s.set({ dualCamera: !s.dualCamera })}><Video />{t("dual")}</Button><HelpDot id="dual" /></span>
        </div>
      </Accordion>
      <Accordion title="Объектив">
        <div className="space-y-3">
          <div className="camera-setting-row flex items-center justify-between gap-2"><span className="flex items-center gap-1.5"><LongPressLabel tipKey="anamorphic" onOpen={setTipKey}>{t("anamorphic")}</LongPressLabel><HelpDot id="anamorphic" /></span><div className="flex gap-1">{["off", "1.33x", "1.55x"].map((v) => <button key={v} aria-pressed={s.anamorphic === v} onClick={() => s.set({ anamorphic: v })} className={`rounded-md px-2 py-1 ${s.anamorphic === v ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{v === "off" ? "Выкл" : v}</button>)}</div></div>
          <MicroSlider accessibleName={t("lens")} label={<LongPressLabel tipKey="distortion" onOpen={setTipKey}>{t("lens")}</LongPressLabel>} help="distortion" value={s.distortion} v={s.distortion} min={-50} max={50} on={(distortion) => s.set({ distortion })} />
          <Button size="sm" variant={s.touchLocked ? "default" : "outline"} className="w-full" onPointerDown={() => s.set({ touchLocked: true })} onPointerUp={() => s.set({ touchLocked: false })} onPointerLeave={() => s.set({ touchLocked: false })}><Maximize /> {t("holdLock")}</Button>
        </div>
      </Accordion>
      <Accordion title="Объективы и зум">
        <LensZoomBlock stream={stream} />
      </Accordion>
      <Accordion title="Цвет и баланс">
        <ColorTuning />
      </Accordion>
      <Accordion title="Режимы съёмки">
        <ShootingModes stream={stream} rawNative={rawNative} rawCameras={rawCameras} />
      </Accordion>
      {s.aiEnabled && <Accordion title="ИИ‑фокус">
        <div className="flex flex-wrap gap-1.5">{([["continuous", "AF‑C"], ["face", "Лицо"], ["hybrid_nearest_priority", "Ближайший объект"]] as const).map(([m, l]) => <Button key={m} size="sm" variant={s.focusModeAI === m ? "default" : "outline"} aria-pressed={s.focusModeAI === m} onClick={() => s.set({ focusModeAI: m })}>{l}</Button>)}</div>
        <p className="mt-2 text-[10px] text-muted-foreground">Движок: {aiEngine === "native" ? "ML Kit (Android)" : faceDetectorAvailable() ? "детектор лиц браузера" : "в этом браузере детектор лиц недоступен — работает только непрерывный AF"}</p>
      </Accordion>}
      <Accordion title={t("teleprompter")}>
        <TeleprompterControls />
      </Accordion>
      <Accordion title="Профессиональная съёмка">
        {onOpenNativeMode && <Button type="button" size="sm" variant="outline" className="mb-3 w-full" onClick={onOpenNativeMode}>Перейти в Camera2</Button>}
         <CaptureProPanel stream={stream} videoRef={videoRef} />
      </Accordion>
    </motion.div>}</AnimatePresence>

    {/* Bottom control dock */}
    <div className="camera-record-dock absolute inset-x-0 bottom-6 z-20 px-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
        <div className="mb-4 flex items-center justify-start gap-1.5">{!clean && <>
          <Button size="icon" variant="secondary" aria-label={t("switchCamera")} disabled={cameraState === "loading" || s.recording || (s.capMatrix && s.capMatrix.permissions.camera !== "not-requested" ? !s.capMatrix[s.facing === "rear" ? "front" : "rear"].available : false)} onClick={() => s.set({ facing: s.facing === "rear" ? "front" : "rear", capture: { ...s.capture, iso: null, focus: null, exposure: null }, wbKelvin: null })}><Camera /></Button>
          <Button ref={sheetTrigger} size="icon" variant={sheet ? "default" : "secondary"} aria-label="Параметры" aria-expanded={sheet} aria-controls={sheet?"camera-settings-panel":undefined} onClick={() => { setHud(null); setSheet(!sheet); }}><SlidersHorizontal /></Button>
        </>}</div>
        <div className="flex flex-col items-center gap-2">{!clean && <>
          <div className="flex flex-col items-center pt-1"><CameraRecordingTimecode recording={s.recording} startedAt={s.recordingStartedAt} /></div>
          <CaptureKindSelector kind={s.captureKind} disabled={s.recording || intervalOn} onChange={captureKind=>s.set({captureKind})} />
        </>}
          <motion.button whileTap={{ scale: .9 }} aria-label={s.captureKind === "photo" ? "Сделать фото" : s.recording ? t("stopRec") : t("startRec")} disabled={s.role === "slave" || cameraState !== "live" || countdown > 0 || photoProcessing || ["starting", "stopping", "saving"].includes(s.recordingPhase)} onClick={() => s.captureKind === "photo" ? void capturePhoto() : s.toggleRecording()} className={`record-shutter ${s.captureKind === "photo" ? "photo" : ""} ${s.recording || intervalOn ? "recording" : ""} ${s.role === "slave" ? "locked" : ""}`}>{s.role === "slave" ? <Lock className="size-6" /> : <span />}</motion.button>
        </div>
        <div className="mb-4 flex justify-end gap-1.5">{!clean && <>
          {s.captureKind === "photo" ? (lastPhoto ? <a href={lastPhoto} download={`multicam-photo-${Date.now()}.jpg`} aria-label="Скачать последнее фото" className="size-9 overflow-hidden rounded-md border border-border"><img src={lastPhoto} alt="Последнее фото" className="h-full w-full object-cover" /></a> : <Button size="icon" variant="secondary" disabled aria-label="Нет фото"><Download /></Button>) :
          <Button size="icon" variant="secondary" disabled={!s.recording || s.dualCamera} title={s.dualCamera ? "Пауза двух видеодорожек пока не поддерживается" : undefined} aria-label={s.paused ? "Продолжить" : "Пауза"} onClick={() => s.set({ paused: !s.paused })}>{s.paused ? <Play /> : <Pause />}</Button>}
          <Button size="icon" variant="secondary" aria-label={t("addMarker")} onClick={s.addMarker}><CircleDot /></Button>
        </>}</div>
      </div>
    </div>
    <ProTipPopover tipKey={tipKey} onClose={() => setTipKey(null)} />
  </div>;
}

export function TeleprompterControls() {
  const s = useCameraStore(); const { t } = useT();
  return <div className="space-y-3 text-xs">
    <label className="flex items-center justify-between"><span>{t("teleprompter")}</span> <Switch aria-label={t("teleprompter")} checked={s.teleprompter} onCheckedChange={(teleprompter) => s.set({ teleprompter })} /></label>
    <span className="flex items-center gap-1 text-muted-foreground">Текст<HelpDot id="promptText" /></span><textarea aria-label="Текст для суфлёра" value={s.teleprompterText} onChange={(e) => s.set({ teleprompterText: e.target.value })} rows={3} placeholder="Текст для суфлёра" className="w-full resize-none rounded-md border border-border bg-secondary p-2 outline-none" />
    <MicroSlider label={t("scrollSpeed")} help="promptSpeed" value={s.teleprompterSpeed} v={s.teleprompterSpeed} min={10} max={55} on={(teleprompterSpeed) => s.set({ teleprompterSpeed })} />
    <MicroSlider label={t("fontSize")} help="promptSize" value={s.teleprompterSize} v={s.teleprompterSize} min={14} max={48} on={(teleprompterSize) => s.set({ teleprompterSize })} />
  </div>;
}

export function Accordion({ title, help, defaultOpen = false, children }: { title: React.ReactNode; help?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return <div className="border-b border-border/50 last:border-b-0">
    <div className="flex items-center gap-1">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center justify-between px-1.5 py-2.5 text-xs font-semibold">
        <span className="min-w-0 text-start">{title}</span><motion.span initial={false} animate={{ rotate: open ? 180 : 0 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}><ChevronDown className="size-4 text-muted-foreground" /></motion.span>
      </button>{help && <HelpDot id={help} />}
    </div>
    <AnimatePresence initial={false}>{open && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: .22, ease: [0.32, 0.72, 0, 1] }} className="overflow-hidden"><div className="px-1.5 pb-3">{children}</div></motion.div>}</AnimatePresence>
  </div>;
}

function MicroSlider({ label, accessibleName, help, value, v, min, max, step = 1, on, onAuto }: { label: React.ReactNode; accessibleName?: string; help?: string; value: React.ReactNode; v: number; min: number; max: number; step?: number; on: (v: number) => void; onAuto?: () => void }) {
  return <div><div className="camera-setting-row mb-2 flex items-center justify-between gap-2"><span className="flex items-center gap-1">{label}{help && <HelpDot id={help} />}</span><span className="flex items-center gap-2 font-mono text-muted-foreground">{value}{onAuto && <button onClick={onAuto} className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-primary">Авто</button>}</span></div><Slider aria-label={accessibleName??(typeof label==="string"?label:undefined)} value={[v]} min={min} max={max} step={step} onValueChange={([x = v]) => on(x)} /></div>;
}
function ToolButton({ active, onTap, onLong, children }: { active: boolean; onTap: () => void; onLong: () => void; children: React.ReactNode }) {
  const handlers = useLongPress(onLong, onTap);
  return <Button size="sm" variant={active ? "default" : "outline"} aria-pressed={active} className="select-none [touch-action:manipulation]" {...handlers}>{children}</Button>;
}
function formatTime(seconds: number) { const min = Math.floor(seconds / 60).toString().padStart(2, "0"); const sec = Math.floor(seconds % 60).toString().padStart(2, "0"); const ms = Math.floor(seconds * 10) % 10; return `${min}:${sec}.${ms}`; }
