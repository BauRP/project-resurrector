import { bounded } from "@/lib/async";
import { readPreviewAttempts, recordPreviewAttempt, savePreviewAttempts, previewEvidencePage } from "@/lib/preview-trial-history";
import { readPreviewSelection, savePreviewSelection, previewSelectionMissing } from "@/lib/preview-trial-selection";
import { recordModeEvidence } from "@/lib/camera-passport";
import { highSpeedRecordingOptions,uniquePublicCameraProfiles,cameraCatalogSummary,declaredPhysicalCameraMembers,type HighSpeedRecordingOption } from "@/lib/native-mode-selection";
import { highSpeedRecordedModeEvidence,highSpeedDiagnosticPlan,nextHighSpeedDiagnosticMode } from "@/lib/native-video-evidence";
import { buildAnonymousCameraReport } from "@/lib/diagnostic-export";
import { loadStabilizationEvidence, saveStabilizationEvidence } from "@/lib/stabilization-evidence-store";
import { previewSensorObservation, previewSensorSampleFps, previewFramesConfirmed, currentPreviewPhysicalObservation, previewImageObservation, physicalPreviewCoverage } from "@/lib/preview-sensor-observation";
import { STABILIZATION_EVIDENCE_LIMIT } from "@/lib/stabilization-evidence-store";
import { stabilizationTrialPlan, stabilizationTrialKey, selectStabilizationTrials, prioritizePreviewTrials, availablePreviewTrials, previewTrialCoverage, groupPreviewTrials, quickPreviewTrial } from "@/lib/stabilization-trial-plan";
import { decideStabilizationForRecordedMode } from "@/lib/stabilization-policy";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMulticamStore } from "@/lib/multicam-store";
import { isNative, MultiCamNative, type NativeCameraProfile, type NativeEncoderSupport } from "@/lib/native";
import { loadModeEvidence, type ModeEvidence } from "@/lib/camera-passport";
import { verifyMode, TEST_MODES, discoverWebViewModeCandidates, type TestMode } from "@/lib/mode-verification";
import { resumeSavedCameraTasks, prepareCameraTestQueue, prepareCameraTestQueueByDevice, quickCameraCandidatePlans, preserveUnavailableCameraHistory, loadCameraTestQueue, persistCameraTestQueue, updateCameraTestTask, queueSummary, selectQuickCameraTasks, type CameraTestTask } from "@/lib/camera-test-queue";
import { Button } from "@/components/ui/button";
import { captureRealDng } from "@/lib/raw-dng";
import { probeStabilization, type StabilizationProbeResult } from "@/lib/stabilization-probe";
import { verifyDualCameraRecording, type DualCameraEvidence } from "@/lib/dual-camera-verification";
import { diagnosticProbeLimit, checkDiagnosticSafety } from "@/lib/diagnostic-safety";
import { diagnosticCaptureGate, type DiagnosticLease } from "@/lib/diagnostic-capture-gate";
import { createCameraDiscoveryQueue, uniqueWebViewVideoDevices } from "@/lib/camera-discovery-epoch";
import { cameraAudit, type CameraAuditCheckpoint } from "@/lib/first-run-camera-audit";
import { nativeCapture } from "@/lib/native-capture";
import {encoderProbePlan,encoderProbeKey,encoderProbeConfirmed,readEncoderProbeProofs,runEncoderProbe,pendingEncoderProbeModes,runEncoderProbeBatch,encoderQueryModes,encoderQueryKey,encoderQueryMatches,encoderModesFromQuery,mergeEncoderProbeModes,readEncoderCandidates,saveEncoderCandidates,replaceEncoderQueryCandidates,readEncoderAttempts,recordEncoderAttempt,clearEncoderAttempts,encoderCandidateStillDeclared,queryEncoderDeclarationsBatch,nextEncoderDeclarationQueries,readEncoderDeclarationHistory,recordEncoderDeclaration,clearEncoderDeclarationHistory,cameraEncoderQueryModes,recentEncoderDeclarations,DECLARATION_TTL,validEncoderDeclarationResponse,type EncoderProbeMode} from "@/lib/diagnostic-encoder-probe";
import { matchInitialAuditRecordings, type InitialAuditRecordingObservation } from "@/lib/initial-audit-recording-evidence";

export function CameraDiagnostics() {
  const recording = useMulticamStore(s => s.recording);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [nativeCameras, setNativeCameras] = useState<NativeCameraProfile[]>([]);
  const [tests, setTests] = useState<ModeEvidence[]>(() => loadModeEvidence());
  const [testQueue, setTestQueue] = useState<CameraTestTask[]>(() => loadCameraTestQueue());
  // Actual candidate plans are per WebView deviceId, never inherited by a
  // front/tele lens from a different camera's hardware characteristics.
  const [cameraModePlans,setCameraModePlans]=useState<Record<string,TestMode[]>>({});
  const [running, setRunning] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [observedModes,setObservedModes] = useState<InitialAuditRecordingObservation[] | null>(null);
  const exportInFlight = useRef(false);
  const [progress, setProgress] = useState("");
  const [safetyNotice, setSafetyNotice] = useState("");
  const [error, setError] = useState("");
  const [dualBusy, setDualBusy] = useState(false);
  const [dualMessage, setDualMessage] = useState("");
  const [dualFirst, setDualFirst] = useState("");
  const [dualSecond, setDualSecond] = useState("");
  const [dualEvidence, setDualEvidence] = useState<DualCameraEvidence[]>([]);
  const [encoder, setEncoder] = useState<NativeEncoderSupport | null>(null);
  const [encoderBusy, setEncoderBusy] = useState(false);
  const [encoderDeclarationTimes,setEncoderDeclarationTimes]=useState<ReadonlyMap<string,number>>(()=>readEncoderDeclarationHistory());
  const encoderQueried=useMemo(()=>new Set(encoderDeclarationTimes.keys()),[encoderDeclarationTimes]);
  useEffect(()=>{
    if(!encoderDeclarationTimes.size)return;
    const expire=()=>setEncoderDeclarationTimes(old=>{
      const current=recentEncoderDeclarations(old);
      return current.size===old.size?old:current;
    });
    const next=Math.min(...encoderDeclarationTimes.values())+DECLARATION_TTL;
    const timer=window.setTimeout(expire,Math.max(0,next-Date.now()));
    document.addEventListener("visibilitychange",expire);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",expire);};
  },[encoderDeclarationTimes]);
  const [encoderModes,setEncoderModes]=useState<EncoderProbeMode[]>(readEncoderCandidates);
  const encoderCatalogueRevision=useRef(0);
  useEffect(()=>saveEncoderCandidates(encoderModes),[encoderModes]);
  const [encoderCamera,setEncoderCamera]=useState("");
  const encoderQueries=useMemo(()=>encoderCamera?cameraEncoderQueryModes(nativeCameras,encoderCamera):encoderQueryModes(encoderModes,nativeCameras),[encoderModes,nativeCameras,encoderCamera]);
  const encoderDeclarationAttempts=useRef(new Map<string,number>());
  const visibleEncoderModes=useMemo(()=>encoderCamera?encoderModes.filter(m=>encoderQueries.some(q=>encoderQueryKey(q)===encoderQueryKey(m))):encoderModes,[encoderCamera,encoderModes,encoderQueries]);
  const [encoderQuery,setEncoderQuery]=useState(encoderQueryKey({width:1920,height:1080,fps:30}));
  useEffect(()=>{if(!encoderQueries.some(m=>encoderQueryKey(m)===encoderQuery)){setEncoderQuery(encoderQueries[0]?encoderQueryKey(encoderQueries[0]):"");setEncoder(null);}},[encoderQueries,encoderQuery]);
  const encoderCameraSelect=useRef<HTMLSelectElement|null>(null);
  const [encoderChoice,setEncoderChoice]=useState("");
  const [encoderProofs,setEncoderProofs]=useState(readEncoderProbeProofs);
  const [encoderNotice,setEncoderNotice]=useState("");
  const encoderJob=useRef<AbortController|null>(null);
  const [highSpeedState, setHighSpeedState] = useState<"idle" | "starting" | "recording" | "stopping">("idle");
  const [highSpeedMessage, setHighSpeedMessage] = useState("");
  const [lastMp4Inspection, setLastMp4Inspection] = useState<import("@/lib/native").NativeMp4Inspection | null>(null);
  const highSpeedSession = useRef(false);
  const activeHighSpeedMode=useRef<HighSpeedRecordingOption|null>(null);
  const [highSpeedCamera, setHighSpeedCamera] = useState("");
  const [highSpeedMode, setHighSpeedMode] = useState("");
  const [availability, setAvailability] = useState<Record<string, boolean>>({});
  const liveAvailability=useRef<Record<string,boolean>>({});
  const [rawBusy, setRawBusy] = useState(false);
  const [rawMessage, setRawMessage] = useState("");
  const [stabilizationBusy, setStabilizationBusy] = useState(false);
  const stabilizationStop = useRef(false);
  const [previewAttempts]=useState(readPreviewAttempts);
  const [evidencePages,setEvidencePages]=useState<Record<string,number>>({});
  const [previewSelection,setPreviewSelection]=useState(readPreviewSelection);
  const previewTrialCamera=previewSelection.cameraId,previewTrialMode=previewSelection.modeKey;
  const previewCameraSelect=useRef<HTMLSelectElement|null>(null);
  const choosePreview=(cameraId:string,modeKey:string)=>{const choice={cameraId,modeKey};setPreviewSelection(choice);savePreviewSelection(choice);};
  const [stabilizationResults, setStabilizationResults] = useState<StabilizationProbeResult[]>(() => loadStabilizationEvidence());
  const [stabilizationMessage, setStabilizationMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  const dualJob = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const gate = useRef(diagnosticCaptureGate);
  const highSpeedLease = useRef<DiagnosticLease | null>(null);
  const latestRecording = useRef(recording);
  latestRecording.current = recording;
  useEffect(() => { if (recording) { job.current?.abort(); dualJob.current?.abort(); encoderJob.current?.abort(); } }, [recording]);
  const safeToProbe = async (lease: DiagnosticLease, extended: boolean): Promise<boolean> => {
    const safety = await checkDiagnosticSafety(extended);
    if (!lease.isCurrent() || !mounted.current || document.hidden || latestRecording.current) return false;
    if (!safety.proceed) {
      setSafetyNotice("Диагностика отложена: " + safety.reason);
      return false;
    }
    if (safety.thermal === "unknown" || safety.battery === "unknown" || safety.storage === "unknown")
      setSafetyNotice(safety.reason);
    return true;
  };
  useEffect(() => {
    mounted.current = true;
    // Independent serialized queues prevent an Android availability burst
    // from creating many simultaneous enumeration calls or blocking WebView.
    const webDiscovery = createCameraDiscoveryQueue(
      async()=>{if(!navigator.mediaDevices?.enumerateDevices)throw Error("WebView camera catalogue unavailable");return navigator.mediaDevices.enumerateDevices();},
      all=>{if(mounted.current)setDevices(uniqueWebViewVideoDevices(all));},
      ()=>{if(mounted.current){setDevices([]);setError("Камеры WebView недоступны");}},
      5000,
    );
    const nativeDiscovery = createCameraDiscoveryQueue(
      ()=>MultiCamNative.getCapabilities(),
      result=>{if(mounted.current)setNativeCameras(result.cameras);},
      ()=>{if(mounted.current){setNativeCameras([]);setError("Информация Camera2 недоступна");}},
      5000,
    );
    const refresh = () => {webDiscovery.refresh();if(isNative())nativeDiscovery.refresh();};
    refresh();
    const deviceChanged=()=>{
      // A camera hotplug or WebView identity change invalidates old mode plans,
      // and an in-progress scan must not finish for a disconnected lens.
      job.current?.abort();
      dualJob.current?.abort();
      encoderJob.current?.abort();
      encoderCatalogueRevision.current++;
      stabilizationStop.current=true;
      if (mounted.current) {
        // The old UI must not offer a lens that was just unplugged while
        // Android/WebView enumerateDevices is still pending.
        setDevices([]);
        setNativeCameras([]);
        liveAvailability.current={};setAvailability({});
        // Revalidate the explicit selection against the new catalogue; do not widen it.
        previewAttempts.sensor.clear();previewAttempts.image.clear();savePreviewAttempts(previewAttempts);
        setEvidencePages({});
        setCameraModePlans({});
        setEncoder(null);setEncoderModes([]);setEncoderChoice("");setEncoderDeclarationTimes(new Map());encoderDeclarationAttempts.current.clear();clearEncoderDeclarationHistory();saveEncoderCandidates([]);clearEncoderAttempts();
      }
      refresh();
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", deviceChanged);
    let removeAvailability: (() => void) | undefined;
    const availabilityOwner = "diagnostics-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    if (isNative()) {
      void MultiCamNative.addListener("cameraAvailabilityChanged", event => {
        if (mounted.current) {
          liveAvailability.current={...liveAvailability.current,[event.cameraId]:event.available};
          setAvailability(liveAvailability.current);
          refresh();
        }
      }).then(listener => {
        if (!mounted.current) { void listener.remove(); return; }
        removeAvailability = () => { void listener.remove(); };
        void MultiCamNative.startCameraAvailability({ownerId:availabilityOwner}).then(() => {
          if (!mounted.current) void MultiCamNative.stopCameraAvailability({ownerId:availabilityOwner}).catch(() => undefined);
        }).catch(() => { if (mounted.current) setError("События доступности Camera2 недоступны"); });
      }).catch(() => { if (mounted.current) setError("События доступности Camera2 недоступны"); });
    }
    return () => {
      mounted.current = false; webDiscovery.dispose(); nativeDiscovery.dispose(); stabilizationStop.current=true;encoderJob.current?.abort();encoderCatalogueRevision.current++;
      job.current?.abort(); dualJob.current?.abort();
      // If a stop is already in flight, its own finally must release the
      // lease. Clearing it here would leak the shared gate indefinitely.
      // If capture is still running, this cleanup owns the stop and release.
      if (highSpeedSession.current) {
        const nativeLease = highSpeedLease.current;
        highSpeedLease.current = null;
        highSpeedSession.current = false;
        void MultiCamNative.stopHighSpeedRecording()
          .catch(() => undefined)
          .finally(() => nativeLease?.release());
      }
      removeAvailability?.();
      if (isNative()) void MultiCamNative.stopCameraAvailability({ownerId:availabilityOwner}).catch(() => undefined);
      navigator.mediaDevices?.removeEventListener?.("devicechange", deviceChanged);
    };
  }, []);
  const queueIds = useMemo(() => devices.map(d => d.deviceId), [devices]);
  const planned = useMemo(() => prepareCameraTestQueueByDevice(
    Object.fromEntries(queueIds.map(id=>[id,cameraModePlans[id]??TEST_MODES])),
    testQueue,tests),[queueIds,cameraModePlans,testQueue,tests]);
  const savedTrials = useMemo(() => resumeSavedCameraTasks(testQueue,queueIds,tests),[testQueue,queueIds,tests]);
  const summary = queueSummary(savedTrials.some(t=>queueIds.includes(t.cameraId)) ? savedTrials : planned, queueIds);
  const canResume = savedTrials.some(t=>queueIds.includes(t.cameraId) &&
    ["pending","retry","deferred","error"].includes(t.status));
  const run = async (full: boolean, resume = false) => {
    if (job.current || running || recording || dualBusy || rawBusy || stabilizationBusy || highSpeedState !== "idle" || !devices.length) return;
    if (full && !window.confirm(resume ? "Продолжить сохранённые видеопробы? Возможны нагрев и расход заряда." : "Продолжить незавершённые испытания всех камер? Возможны нагрев и расход заряда.")) return;
    const lease = gate.current.acquire("mode-scan");
    if (!lease) return;
    const current = new AbortController();
    job.current = current;
    setRunning(true); setError(""); setSafetyNotice(""); setProgress("");
    let finished = false;
    // Full discovery must not overwrite the saved queue with generic modes
    // before the actual camera capabilities were read. A cancelled scan
    // leaves the previous diagnostic records untouched.
    let queue = resume ? resumeSavedCameraTasks(loadCameraTestQueue(),queueIds,loadModeEvidence()) : full ? loadCameraTestQueue()
      : prepareCameraTestQueueByDevice(
          quickCameraCandidatePlans(queueIds,cameraModePlans,TEST_MODES),
          loadCameraTestQueue(),loadModeEvidence());
    const persist = (next: CameraTestTask[]) => {
      queue = next;
      if (!persistCameraTestQueue(queue)) {
        current.abort();
        if (mounted.current) setError("Не удалось сохранить очередь испытаний. Проверка остановлена, чтобы не потерять прогресс.");
        return;
      }
      if (mounted.current) setTestQueue(queue);
    };
    if(!full || resume)persist(queue);
    try {
      const unavailableIds=new Set<string>();
      if(full && !resume){
        const perCamera:Record<string,TestMode[]>={};
        // Full discovery is explicit user action and sequential: never take
        // over a recording camera or probe a Cartesian product blindly.
        for(const id of queueIds){
          if(current.signal.aborted||document.hidden||latestRecording.current)return;
          const safe=await checkDiagnosticSafety(true);
          if(current.signal.aborted||document.hidden||latestRecording.current||!lease.isCurrent())return;
          if(!safe.proceed){setSafetyNotice("Диагностика отложена: "+safe.reason);return;}
          setProgress("Читаю допустимые кандидаты объектива: "+
            (devices.find(d=>d.deviceId===id)?.label||"Камера"));
          const found=await discoverWebViewModeCandidates(id,current.signal);
          if(current.signal.aborted)return;
          perCamera[id]=found.modes;
          if(!found.modes.length){
            unavailableIds.add(id);
            setSafetyNotice("Объектив временно недоступен: "+
              (devices.find(d=>d.deviceId===id)?.label||"Камера")+
              ". Предыдущий паспорт сохранён.");
          }
        }
        if(mounted.current)setCameraModePlans(perCamera);
        const oldQueue=loadCameraTestQueue();
        const activeQueue=prepareCameraTestQueueByDevice(perCamera,oldQueue,loadModeEvidence());
        persist(preserveUnavailableCameraHistory(activeQueue,oldQueue,unavailableIds,loadModeEvidence()));
      }
      const candidates = queue.filter(task => !unavailableIds.has(task.cameraId) &&
        queueIds.includes(task.cameraId) &&
        (["pending","retry","deferred"].includes(task.status) ||
          (full && (task.status === "error" || (!resume && task.status === "recorded")))));
      const eligible = full ? candidates : selectQuickCameraTasks(candidates,2,queue);
      let count = 0;
      for (const task of eligible) {
        if (current.signal.aborted) return;
        if (document.hidden || latestRecording.current) {
          persist(updateCameraTestTask(queue, task.key, "deferred", "Проверка отложена: запись или приложение в фоне"));
          setProgress("Диагностика приостановлена: приложение неактивно или началась запись");
          return;
        }
        const safe = await checkDiagnosticSafety(full);
        if (current.signal.aborted || document.hidden || latestRecording.current || !lease.isCurrent()) return;
        if (!safe.proceed) {
          persist(updateCameraTestTask(queue, task.key, "deferred", safe.reason));
          setSafetyNotice("Диагностика отложена: " + safe.reason);
          return;
        }
        if (safe.thermal === "unknown" || safe.battery === "unknown" || safe.storage === "unknown") setSafetyNotice(safe.reason);
        if (count >= diagnosticProbeLimit(safe, eligible.length)) {
          setProgress("Оставшиеся режимы отложены: состояние устройства не полностью известно");
          return;
        }
         const name = devices.find(d => d.deviceId === task.cameraId)?.label || "Камера";
        setProgress("Испытание " + (++count) + "/" + eligible.length + " · " + name + " · " +
          task.mode.width + "×" + task.mode.height + " " + task.mode.fps + " FPS");
        persist(updateCameraTestTask(queue, task.key, "running", "Идёт реальная видеопроба"));
        if (current.signal.aborted) return;
        const evidence = await verifyMode(task.cameraId, task.mode, current.signal);
        if (current.signal.aborted) {
          persist(updateCameraTestTask(queue, task.key, "deferred", "Прервано пользователем"));
          return;
        }
        const status = evidence.state === "verified" ? "verified" :
          evidence.state === "recorded" ? "recorded" :
          evidence.state === "unknown" || evidence.state === "applied" ? "deferred" : "error";
        persist(updateCameraTestTask(queue, task.key, status, evidence.message || "Проверка завершена"));
        if (mounted.current) setTests(loadModeEvidence());
      }
      finished = true;
    } catch (error) {
      if (mounted.current) setError("Ошибка очереди диагностики: " + String(error));
    } finally {
      if (mounted.current) {
        setRunning(false);
        if (current.signal.aborted) setProgress("Проверка приостановлена");
        else if (finished) setProgress("Выбранные видеопробы обработаны");
      }
      if (job.current === current) job.current = null;
      lease.release();
    }
  };
  const catalogSummary=useMemo(()=>cameraCatalogSummary(nativeCameras),[nativeCameras]);
  const publicProfiles=useMemo(()=>uniquePublicCameraProfiles(nativeCameras),[nativeCameras]);
  const highSpeedOptions = useMemo(()=>highSpeedRecordingOptions(nativeCameras),[nativeCameras]);
  const highSpeedPlan=useMemo(()=>highSpeedDiagnosticPlan(highSpeedOptions,tests),[highSpeedOptions,tests]);
  const nextHighSpeed=nextHighSpeedDiagnosticMode(highSpeedOptions,tests);
  const highSpeedOptionsRef=useRef(highSpeedOptions);highSpeedOptionsRef.current=highSpeedOptions;
  const beginHighSpeed = async () => {
    const option = highSpeedOptions.find(x => x.key === highSpeedMode);
    if (!option || running || recording || highSpeedState !== "idle") return;
    if (!window.confirm("Открыть настоящую Camera2 high-speed запись " + option.size + "@" + option.fps + " на камере " + option.cameraId + "? Экран предпросмотра WebView отключён в этой сессии. Устройство может ограничивать такой режим.")) return;
    const [width, height] = option.size.split("x").map(Number);
    if (!width || !height) { setError("Некорректный размер native high-speed"); return; }
    const lease = gate.current.acquire("high-speed");
    if (!lease) return;
    highSpeedLease.current = lease;
    setHighSpeedState("starting"); setHighSpeedMessage("Запуск Camera2 high-speed…");
    try {
      if (!await safeToProbe(lease, true)) {
        if (mounted.current) setHighSpeedMessage("Проверка безопасности не разрешила запуск high-speed.");
        return;
      }
      if(!highSpeedOptionsRef.current.some(x=>x.key===option.key&&x.cameraId===option.cameraId&&x.size===option.size&&x.fps===option.fps)){
        if(mounted.current)setHighSpeedMessage("Выбранный режим больше недоступен. Другая камера не запущена.");return;
      }
      await MultiCamNative.startHighSpeedRecording({ cameraId: option.cameraId, width, height, fps: option.fps });
      activeHighSpeedMode.current={...option};
      highSpeedSession.current = true;
      if (mounted.current) { setHighSpeedCamera(option.cameraId); setHighSpeedState("recording"); setHighSpeedMessage("Запись началась, остановите её вручную"); }
      else {
        highSpeedSession.current = false;
        activeHighSpeedMode.current=null;
        await MultiCamNative.stopHighSpeedRecording().catch(() => undefined);
      }
    } catch (e) {
      if (mounted.current) setHighSpeedMessage("Ошибка запуска: " + String(e));
    } finally {
      if (!highSpeedSession.current) {
        lease.release();
        if (highSpeedLease.current === lease) highSpeedLease.current = null;
        if (mounted.current) setHighSpeedState("idle");
      }
    }
  };
  const finishHighSpeed = async () => {
    if (highSpeedState !== "recording" || !highSpeedSession.current) return;
    setHighSpeedState("stopping");
    highSpeedSession.current = false;
    try {
      const file = await MultiCamNative.stopHighSpeedRecording();
      if (mounted.current) setLastMp4Inspection(file.inspection ?? null);
      const selectedMode = activeHighSpeedMode.current;
      if (selectedMode) {
        const [requestedWidth,requestedHeight] = selectedMode.size.split("x").map(Number);
        const evidence = highSpeedRecordedModeEvidence(selectedMode.cameraId,
          { width:requestedWidth ?? 0, height:requestedHeight ?? 0, fps:selectedMode.fps },
          {bytes:file.bytes,...(file.inspection ? {inspection:file.inspection} : {}),
            ...(file.inspectionError ? {inspectionError:file.inspectionError} : {})},Date.now());
        recordModeEvidence(evidence);
        if (mounted.current) setTests(loadModeEvidence());
      }
      if (mounted.current) {
        const parsed = file.inspection;
        setHighSpeedMessage("Сохранён Camera2 MP4: " + file.bytes + " байт. " +
          (parsed ? "Видеодорожка: " + (parsed.width ?? "?") + "×" + (parsed.height ?? "?") +
            ", " + parsed.samplesRead + " сэмплов, " +
            (parsed.estimatedSampleFps ?? "не удалось оценить") + " FPS по начальным меткам MP4. " +
            "К концу файла прочитано " + (parsed.tailSamplesRead ?? 0) + " сэмплов; FPS в конце: " +
            (parsed.tailEstimatedSampleFps ?? "неизвестно") + ". " +
            "Близость к заявленному концу: " + (parsed.tailSampleNearDeclaredEnd === true ? "есть выборка" : "не подтверждена") +
            ". Поворот MP4: " + (parsed.rotationDegrees ?? "неизвестно") + "°. " :
            "Анализ видеодорожки не прошёл: " + (file.inspectionError ?? "неизвестно") + ". ") +
          "Это не подтверждает FPS сенсора, HDR, стабилизацию или все кадры. Путь: " + file.path);
      }
    } catch (e) {
      if (mounted.current) setHighSpeedMessage("Ошибка сохранения: " + String(e));
    } finally {
      activeHighSpeedMode.current=null;
      highSpeedLease.current?.release();
      highSpeedLease.current = null;
      if (mounted.current) { setHighSpeedState("idle"); setHighSpeedCamera(""); }
    }
  };
  const checkEncoder = async () => {
    if (!isNative() || encoderBusy) return;
    setEncoderBusy(true); setError("");
    const revision=encoderCatalogueRevision.current;
    try {
      const mode=encoderQueries.find(m=>encoderQueryKey(m)===encoderQuery);
      if(!mode)throw Error("Выберите точный режим кодировщика.");
      setEncoder(null);
      const result = await bounded(MultiCamNative.getEncoderSupport(mode),5000,"MediaCodec declaration");
      if(!validEncoderDeclarationResponse(mode,result))throw Error("Получен неполный ответ или ответ другого режима.");
      if (mounted.current&&revision===encoderCatalogueRevision.current){
        setEncoder(result);
        recordEncoderDeclaration(mode);
        setEncoderDeclarationTimes(old=>new Map([...recentEncoderDeclarations(old),[encoderQueryKey(mode),Date.now()]]));
        const candidates=encoderModesFromQuery(mode,result);
        setEncoderModes(old=>replaceEncoderQueryCandidates(old,mode,result));
        setEncoderNotice("Заявлено кандидатов для практической пробы: "+candidates.length+". Реальные кадры ещё не проверены.");
      }
    } catch (e) {
      if (mounted.current) setError("Не удалось запросить кодировщики: " + String(e));
    } finally { if (mounted.current) setEncoderBusy(false); }
  };
  const queryEncoderBatch=async()=>{
    if(!isNative()||encoderBusy||encoderJob.current||recording||running||document.hidden)return;
    const pending=nextEncoderDeclarationQueries(encoderQueries,new Set(recentEncoderDeclarations(encoderDeclarationTimes).keys()),encoderDeclarationAttempts.current);
    if(!pending.length)return;
    const controller=new AbortController(),revision=encoderCatalogueRevision.current;
    encoderJob.current=controller;setEncoderBusy(true);setError("");
    const active=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&!latestRecording.current&&revision===encoderCatalogueRevision.current;
    const hidden=()=>{if(document.hidden)controller.abort();};
    document.addEventListener("visibilitychange",hidden);
    try{
      const result=await queryEncoderDeclarationsBatch(pending,controller.signal,{
        active,query:mode=>{const key=encoderQueryKey(mode);const attempts=encoderDeclarationAttempts.current;attempts.set(key,(attempts.get(key)??0)+1);return MultiCamNative.getEncoderSupport(mode);},
        accepted:(mode,response)=>{
          setEncoderModes(old=>replaceEncoderQueryCandidates(old,mode,response));
          recordEncoderDeclaration(mode);
          setEncoderDeclarationTimes(old=>new Map([...recentEncoderDeclarations(old),[encoderQueryKey(mode),Date.now()]]));
        },
      });
      if(mounted.current&&revision===encoderCatalogueRevision.current)setEncoderNotice("Запросы деклараций: "+result.completed+"/"+pending.length+". Ошибки ответа: "+result.failed+". Практическая запись не проверялась.");
    }finally{
      document.removeEventListener("visibilitychange",hidden);
      if(encoderJob.current===controller){encoderJob.current=null;if(mounted.current)setEncoderBusy(false);}
    }
  };
  const loadEncoderPlan=async()=>{
    if(encoderBusy||recording||encoderJob.current)return;
    setEncoderBusy(true);
    const revision=encoderCatalogueRevision.current;
    try{
      const {audit}=await cameraAudit.getPassport();
      if(mounted.current&&revision===encoderCatalogueRevision.current){setEncoderModes(old=>mergeEncoderProbeModes(encoderProbePlan(audit),old));setEncoderProofs(readEncoderProbeProofs());setEncoderNotice("План доступных прямых YUV-проб загружен. Камера не открывалась.");}
    }catch{if(mounted.current)setEncoderNotice("Сохранённый план кодировщиков недоступен.");}
    finally{if(mounted.current)setEncoderBusy(false);}
  };
  const testEncoderMode=async(batch=false)=>{
    const selected=visibleEncoderModes.find(m=>encoderProbeKey(m)===encoderChoice);
    if((!batch&&!selected)||encoderBusy||encoderJob.current||recording||running||document.hidden)return;
    const requested=batch?pendingEncoderProbeModes(visibleEncoderModes,readEncoderProbeProofs(),3,readEncoderAttempts()):selected?[selected]:[];
    if(!requested.length)return;
    if(!window.confirm(batch?"Последовательно проверить до трёх ещё не подтверждённых кодировщиков? Камера и микрофон не открываются.":"Проверить выбранный кодировщик на четырёх искусственных YUV-кадрах? Камера и микрофон не открываются."))return;
    const lease=gate.current.acquire("mode-scan");if(!lease)return;
    const controller=new AbortController();encoderJob.current=controller;setEncoderBusy(true);
    const timer=window.setTimeout(()=>controller.abort(),batch?90000:23000);
    const onHidden=()=>{if(document.hidden)controller.abort();};
    document.addEventListener("visibilitychange",onHidden);
    let count=0;
    const active=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent()&&!latestRecording.current;
    try{
      const safety=await checkDiagnosticSafety(true);
      if(!active()||!safety.proceed)throw Error("Проверка отложена");
      const candidates=requested.slice(0,diagnosticProbeLimit(safety,requested.length));
      const done=await runEncoderProbeBatch(candidates,controller.signal,{
        before:async(mode)=>{
          if(!active())return false;
          const current=await checkDiagnosticSafety(true);
          if(!active()||!current.proceed)return false;
          const large=mode.width*mode.height>1920*1080;
          const uncertain=current.thermal==="unknown"||current.storage==="unknown"||current.battery==="unknown";
          if((large||count>0)&&uncertain)return false;
          const request={width:mode.width,height:mode.height,fps:mode.fps};
          const live=await bounded(MultiCamNative.getEncoderSupport(request),5000,"MediaCodec declaration");
          if(!active())return false;
          const declared=encoderCandidateStillDeclared(mode,live);
          if(declared===false){setEncoderModes(old=>replaceEncoderQueryCandidates(old,request,live));setEncoderChoice("");}
          if(declared!==true)return false;
          setEncoderChoice(encoderProbeKey(mode));
          setEncoderNotice("Кодировщик обрабатывает четыре кадра: "+mode.width+"×"+mode.height+" / "+mode.fps+" FPS…");
          return true;
        },
        run:(mode,signal)=>{recordEncoderAttempt(mode);return runEncoderProbe(mode,signal);},
        completed:()=>{count++;if(mounted.current)setEncoderProofs(readEncoderProbeProofs());},
      });
      if(mounted.current)setEncoderNotice("Подтверждено проб: "+done+"/"+requested.length+". Это не проверка реальной записи камеры или HDR. "+(done<requested.length?"Остальные отложены.":""));
    }catch{if(mounted.current)setEncoderNotice("Подтверждено проб: "+count+". Следующая не подтверждена; прежние результаты сохранены.");}
    finally{document.removeEventListener("visibilitychange",onHidden);window.clearTimeout(timer);encoderJob.current=null;lease.release();if(mounted.current)setEncoderBusy(false);}
  };
  const testRaw = async (cameraId: string) => {
    if (rawBusy || recording || running || highSpeedState !== "idle") return;
    if (!window.confirm("Сделать настоящий RAW/DNG кадр через Camera2? Камера должна быть свободна; пробный файл сохранится во внутренней папке Android.")) return;
    const lease = gate.current.acquire("raw");
    if (!lease) return;
    setRawBusy(true); setRawMessage("Открывается Camera2 RAW_SENSOR…");
    try {
      if (!await safeToProbe(lease, false)) {
        if (mounted.current) setRawMessage("RAW отложен: камера или ресурсы заняты.");
        return;
      }
      const result = await captureRealDng(cameraId);
      if (mounted.current) setRawMessage("Настоящий DNG сохранён: " + result.width + "×" + result.height + ", " + result.bytes + " байт. Путь: " + result.path);
    } catch (e) {
      if (mounted.current) setRawMessage("RAW не подтверждён: " + String(e));
    } finally {
      lease.release();
      if (mounted.current) setRawBusy(false);
    }
  };
  const checkStabilization = async (cameraId: string) => {
    if (stabilizationBusy || rawBusy || recording || running || highSpeedState !== "idle") return;
    const modes=stabilizationTrialPlan(publicProfiles,[]);
    const pending=stabilizationTrialPlan(publicProfiles,loadStabilizationEvidence());
    const trial=quickPreviewTrial(modes,pending,cameraId,previewTrialCamera===cameraId?previewTrialMode:"");
    const unavailable=()=>liveAvailability.current[cameraId]===false;
    if(!trial||unavailable()){setStabilizationMessage("Для этой камеры нет доступного выбранного режима. Выберите заявленный режим вручную.");return;}
    if (!window.confirm("Проверить реальную EIS/OIS через Camera2 CaptureResult на " + cameraId + " в YUV "+trial.width+"×"+trial.height+" / "+trial.fps+" FPS? Файл не записывается, WebView-камера должна быть свободна.")) return;
    const lease = gate.current.acquire("stabilization");
    if (!lease) return;
    stabilizationStop.current=false;
    setStabilizationBusy(true);
    setStabilizationMessage("Открытие Camera2 для проверки стабилизации…");
    try {
      if (!await safeToProbe(lease, false)) {
        if (mounted.current) setStabilizationMessage("Проверка EIS/OIS отложена: камера или ресурсы заняты.");
        return;
      }
      if(stabilizationStop.current||!mounted.current||document.hidden||latestRecording.current||!lease.isCurrent()||unavailable())return;
      recordPreviewAttempt(previewAttempts,trial,false);savePreviewAttempts(previewAttempts);
      const result = await probeStabilization(cameraId, trial.width, trial.height, trial.fps);
      const saved = result.cameraId === cameraId && result.width === trial.width &&
        result.height === trial.height && result.fpsRequested === trial.fps &&
        saveStabilizationEvidence(result);
      if (mounted.current) {
        if (saved) setStabilizationResults(loadStabilizationEvidence());
        setStabilizationMessage("CAM " + cameraId + ": " + result.message +
          (saved ? " Результат сохранён в паспорте." : " Новое подтверждение не сохранено; предыдущие результаты не удалены."));
      }
    } catch (e) {
      if (mounted.current) setStabilizationMessage("Camera2 стабилизация не подтверждена: " + String(e));
    } finally {
      lease.release();
      if (mounted.current) setStabilizationBusy(false);
    }
  };
  const allPreviewTrials=useMemo(()=>stabilizationTrialPlan(publicProfiles,[]),[publicProfiles]);
  const sensorPendingTrials=useMemo(()=>stabilizationTrialPlan(publicProfiles,stabilizationResults),[publicProfiles,stabilizationResults]);
  const imagePendingTrials=useMemo(()=>stabilizationTrialPlan(publicProfiles,stabilizationResults,true),[publicProfiles,stabilizationResults]);
  const evidenceByCamera=useMemo(()=>{
    const result=new Map<string,StabilizationProbeResult[]>();
    for(const row of stabilizationResults){const list=result.get(row.cameraId)??[];list.push(row);result.set(row.cameraId,list);}
    return result;
  },[stabilizationResults]);
  const coverageByCamera=useMemo(()=>previewTrialCoverage(allPreviewTrials,sensorPendingTrials,imagePendingTrials),[allPreviewTrials,sensorPendingTrials,imagePendingTrials]);
  const imagePendingKeys=useMemo(()=>new Set(imagePendingTrials.map(stabilizationTrialKey)),[imagePendingTrials]);
  const previewTrialTotal=allPreviewTrials.length,previewTrialRemaining=sensorPendingTrials.length,previewImageRemaining=imagePendingTrials.length;
  const selectedPreviewProfiles=useMemo(()=>previewTrialCamera?publicProfiles.filter(c=>c.cameraId===previewTrialCamera):publicProfiles,[publicProfiles,previewTrialCamera]);
  const selectedPreviewModes=useMemo(()=>stabilizationTrialPlan(selectedPreviewProfiles,[]),[selectedPreviewProfiles]);
  const previewModeGroups=useMemo(()=>groupPreviewTrials(selectedPreviewModes,imagePendingKeys),[selectedPreviewModes,imagePendingKeys]);
  const previewSelectionUnavailable=previewSelectionMissing(previewSelection,publicProfiles.map(c=>c.cameraId),selectedPreviewModes);
  const selectedSensorPending=useMemo(()=>selectStabilizationTrials(sensorPendingTrials.filter(t=>!previewTrialCamera||t.cameraId===previewTrialCamera),previewTrialMode),[sensorPendingTrials,previewTrialCamera,previewTrialMode]);
  const selectedPreviewRemaining=availablePreviewTrials(selectedSensorPending,availability).length;
  const selectedImagePending=useMemo(()=>selectStabilizationTrials(imagePendingTrials.filter(t=>!previewTrialCamera||t.cameraId===previewTrialCamera),previewTrialMode),[imagePendingTrials,previewTrialCamera,previewTrialMode]);
  const selectedImageRemaining=availablePreviewTrials(selectedImagePending,availability).length;
  const runStabilizationPlan = async (requireImage=false) => {
    if(stabilizationBusy||rawBusy||recording||running||highSpeedState!=="idle")return;
    const pending=selectStabilizationTrials(stabilizationTrialPlan(selectedPreviewProfiles,loadStabilizationEvidence(),requireImage),previewTrialMode);
    const planned=prioritizePreviewTrials(availablePreviewTrials(pending,liveAvailability.current),requireImage?previewAttempts.image:previewAttempts.sensor);
    if(!planned.length){setStabilizationMessage(pending.length?"Выбранные камеры сейчас недоступны; режимы остаются непроверенными.":"Нет новых заявленных режимов для этой проверки.");return;}
    if(!window.confirm(requireImage?"Продолжить проверку получения изображения в режимах без совпавших YUV-кадров? До четырёх коротких сессий, без записи файлов.":"Продолжить проверку стабилизации доступных режимов Camera2? До четырёх коротких YUV-сессий за запуск, без записи файлов. Камеры проверяются по очереди, готовые результаты пропускаются."))return;
    const lease=gate.current.acquire("stabilization");
    if(!lease)return;
    stabilizationStop.current=false;setStabilizationBusy(true);
    let attempted=0,savedCount=0,imageCount=0;
    try {
      for(const trial of planned){
        if(attempted>=4)break;
        if(stabilizationStop.current||!mounted.current||document.hidden||latestRecording.current||!lease.isCurrent())break;
        if(liveAvailability.current[trial.cameraId]===false)continue;
        const safety=await checkDiagnosticSafety(false);
        if(stabilizationStop.current||!mounted.current||document.hidden||latestRecording.current||!lease.isCurrent())break;
        if(liveAvailability.current[trial.cameraId]===false)continue;
        if(!safety.proceed){setSafetyNotice(safety.reason);break;}
        if(attempted>=diagnosticProbeLimit(safety,4))break;
        attempted++;
        recordPreviewAttempt(previewAttempts,trial,requireImage);
        savePreviewAttempts(previewAttempts);
        setStabilizationMessage("CAM "+trial.cameraId+" · "+trial.width+"×"+trial.height+" / "+trial.fps+" FPS");
        try{
          const r=await probeStabilization(trial.cameraId,trial.width,trial.height,trial.fps);
          if(r.cameraId===trial.cameraId&&r.width===trial.width&&r.height===trial.height&&r.fpsRequested===trial.fps&&saveStabilizationEvidence(r)){
            savedCount++;if((previewImageObservation(r)?.matched??0)>0)imageCount++;if(mounted.current)setStabilizationResults(loadStabilizationEvidence());
          }
          // An unknown timeout may still own native resources: never open
          // the next camera merely because the JS callback returned.
          if(r.state==="unknown"&&r.preflightUnavailable!==true)break;
        }catch{break;}
        await new Promise<void>(resolve=>window.setTimeout(resolve,150));
      }
      if(mounted.current)setStabilizationMessage("Испытано "+attempted+" режимов, сохранено "+savedCount+", подтверждено изображение "+imageCount+". Остальные можно продолжить позднее. Видео не записывалось.");
    }finally{lease.release();if(mounted.current)setStabilizationBusy(false);}
  };
  const testDual = async () => {
    if (dualBusy || recording || running || rawBusy || stabilizationBusy || highSpeedState !== "idle") return;
    if (!dualFirst || !dualSecond || dualFirst === dualSecond) {
      setDualMessage("Выберите две разные камеры WebView"); return;
    }
    if (!window.confirm("Проверить одновременную короткую запись ДВУХ камер и двух кодировщиков? Тест может нагреть телефон. Оба файла сохраняются в медиатеку только при общем успехе.")) return;
    const lease = gate.current.acquire("dual");
    if (!lease) return;
    const test = new AbortController(); dualJob.current = test;
    setDualBusy(true); setDualMessage("Проверяю две независимые камеры и два видеокодировщика…");
    try {
      if (!await safeToProbe(lease, false) || test.signal.aborted) {
        if (mounted.current) setDualMessage("Проверка двух камер отложена: камера или ресурсы заняты.");
        return;
      }
      const result = await verifyDualCameraRecording(dualFirst, dualSecond, test.signal);
      if (mounted.current) {
        setDualEvidence(prev => [...prev, result]);
        setDualMessage("Два видео сохранены: " + result.first.bytes + " и " + result.second.bytes +
          " байт. Разница старта: " + result.startedSkewMs + " мс. Синхронизация кадров не подтверждена.");
        window.dispatchEvent(new Event("multicam-clips-changed"));
      }
    } catch (error) {
      if (mounted.current) setDualMessage("Двухкамерная запись не подтверждена: " + String(error));
    } finally {
      if (mounted.current) setDualBusy(false);
      if (dualJob.current === test) dualJob.current = null;
      lease.release();
    }
  };
  const download = async () => {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    setExportBusy(true);
    try {
      let firstRun: CameraAuditCheckpoint | null = null;
      let nativeHistory: Awaited<ReturnType<typeof nativeCapture.auditHistory>> | null = null;
      if (isNative()) {
        // Fetch the already durable history, not another camera/codec probe.
        const [passport,history] = await Promise.all([
          cameraAudit.getPassport().catch(()=>null),
          nativeCapture.auditHistory().catch(()=>null),
        ]);
        firstRun = passport?.audit ?? null;
        nativeHistory = history;
        if(mounted.current) setObservedModes(firstRun && nativeHistory ? matchInitialAuditRecordings(firstRun,nativeHistory) : null);
      }
      if (!mounted.current) return;
      const report = buildAnonymousCameraReport({
        checkedAt: new Date().toISOString(),
        nativeCameras, modes: loadModeEvidence(), mp4: lastMp4Inspection, firstRun, nativeHistory, stabilization: loadStabilizationEvidence(),
        editorObservations:(await import("@/lib/diagnostic-media-observations")).readDiagnosticEditorObservations(),
        exportObservations:(await import("@/lib/diagnostic-media-observations")).readDiagnosticExportObservations(),
        fullMp4Proofs:(await import("@/lib/native-diagnostic-frame-decode")).readDiagnosticFrameDecodeProofs(),
        fullWebmProofs:(await import("@/lib/diagnostic-full-decode-evidence")).readDiagnosticWebmDecodeProofs(),
        encoderProofs:readEncoderProbeProofs(),
        encoderCandidates:encoderModes,
      });
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = "multicam-camera-passport-anonymous.json"; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      exportInFlight.current = false;
      if (mounted.current) setExportBusy(false);
    }
  };
  return <section className="camera-diagnostics-panel min-w-0 rounded-lg border border-border bg-card p-4">
    <h2 className="mb-2 text-sm font-semibold">Диагностика всех доступных камер</h2>
    <p className="mb-3 text-xs text-muted-foreground">Камеры испытываются по очереди. «Записано» означает настоящий непустой видеообразец, но не проверенный FPS готового файла. EIS/OIS показываются как заявленные или неизвестные.</p>
    <p className="mb-2 text-xs text-muted-foreground">Очередь режимов: полностью подтверждено {summary.verified}/{summary.total}, файлы без проверки FPS {summary.recorded}, ожидают {summary.pending}, ошибки {summary.failed}, отложено {summary.deferred}. Успешный запуск интерфейса не равен полной диагностике.</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={running || recording || !devices.length} onClick={() => void run(false)}>Быстрая проверка</Button>
      <Button size="sm" variant="secondary" disabled={running || recording || !devices.length} onClick={() => void run(true)}>Расширенная проверка</Button>
      <Button size="sm" variant="secondary" disabled={running || recording || !canResume} onClick={() => void run(true,true)}>Продолжить сохранённые испытания</Button>
      <Button size="sm" variant="outline" disabled={!running} onClick={() => job.current?.abort()}>Остановить</Button>
      <Button size="sm" variant="outline" disabled={exportBusy || (!isNative() && !nativeCameras.length && !tests.length && !encoder)} onClick={() => void download()}>{exportBusy ? "Подготовка паспорта…" : "Скачать паспорт"}</Button>
      {isNative() && <Button size="sm" variant="secondary" disabled={encoderBusy || running || recording} onClick={() => void checkEncoder()}>{encoderBusy ? "Проверяю…" : "Запросить кодировщики выбранного режима"}</Button>}
    </div>
    {isNative()&&<details className="mt-3 min-w-0 rounded-md border border-border p-2 text-xs">
      <summary className="min-h-11 cursor-pointer break-words">Практическая диагностика кодировщиков</summary>
      <p className="break-words text-muted-foreground">Четыре искусственных кадра, прямой YUV-вход, до 4K/60 FPS при подтверждённых безопасных ресурсах. Проверка не доказывает запись с камеры, реальный FPS или HDR. Прежние результаты сохраняются. При продолжении сначала выбираются режимы с меньшим числом попыток.</p>
      <div className="encoder-declaration-grid"><label className="encoder-query-choice">Камера для выбора заявленных режимов<select ref={encoderCameraSelect} aria-label="Камера для запросов кодировщиков" disabled={encoderBusy||running||recording} value={encoderCamera} onChange={e=>{setEncoderCamera(e.target.value);setEncoder(null);}} className="w-full min-w-0 rounded-md border border-border bg-secondary p-2"><option value="">Все режимы и общие запросы</option>{encoderCamera&&!publicProfiles.some(c=>c.cameraId===encoderCamera)&&<option value={encoderCamera} disabled>Камера недоступна</option>}{publicProfiles.map(c=><option key={c.cameraId} value={c.cameraId}>CAM {c.cameraId} · {c.facing}</option>)}</select></label><label className="encoder-query-choice">Разрешение и FPS для запроса MediaCodec<select aria-label="Режим запроса MediaCodec" disabled={encoderBusy||running||recording} value={encoderQuery} onChange={e=>{setEncoderQuery(e.target.value);setEncoder(null);}} className="w-full min-w-0 rounded-md border border-border bg-secondary p-2">{!encoderQueries.length&&<option value="">Нет заявленных режимов</option>}{encoderQueries.map(m=><option key={encoderQueryKey(m)} value={encoderQueryKey(m)}>{m.width}×{m.height} · {m.fps} FPS</option>)}</select></label><Button type="button" variant="outline" disabled={encoderBusy||running||recording||!encoderQueries.some(m=>encoderQueryKey(m)===encoderQuery)} onClick={()=>void checkEncoder()}>Запросить заявленные возможности</Button>
      <p role="status" className="break-words">Недавние декларации режимов (до 24 ч): {encoderQueries.filter(m=>encoderQueried.has(encoderQueryKey(m))).length}/{encoderQueries.length}. Практически подтверждено: {visibleEncoderModes.filter(m=>encoderProbeConfirmed(m,encoderProofs)).length}/{visibleEncoderModes.length} (кодировщик, не запись камеры)</p>
      <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal break-words" disabled={encoderBusy||running||recording||!encoderQueries.some(m=>!encoderQueried.has(encoderQueryKey(m)))} onClick={()=>void queryEncoderBatch()}>Запросить следующие четыре режима без записи</Button>
      <Button type="button" variant="outline" className="encoder-refresh-button" disabled={encoderBusy||running||recording} onClick={()=>{clearEncoderDeclarationHistory();encoderDeclarationAttempts.current.clear();setEncoderDeclarationTimes(new Map());setEncoder(null);setEncoderNotice("План запросов сброшен. Результаты практических проб сохранены.");}}>Начать запросы заново</Button></div>
      <div className="mt-2 flex flex-wrap gap-2 high-speed-diagnostic-actions">
        <Button type="button" variant="outline" disabled={encoderBusy||recording||running} onClick={()=>void loadEncoderPlan()}>Загрузить сохранённый план</Button>
        <select aria-label="Кодировщик и режим" className="min-w-0 max-w-full rounded-md border border-border bg-secondary p-2" value={encoderChoice} disabled={encoderBusy} onChange={e=>setEncoderChoice(e.target.value)}><option value="">Выберите кодировщик</option>{visibleEncoderModes.map(m=><option key={encoderProbeKey(m)} value={encoderProbeKey(m)}>{m.name} · {m.mime} · {m.width}×{m.height} · {m.fps} FPS · {encoderProbeConfirmed(m,encoderProofs)?"подтверждён":"не проверен"}</option>)}</select>
        <Button type="button" variant="outline" disabled={encoderBusy||recording||!visibleEncoderModes.some(m=>!encoderProbeConfirmed(m,encoderProofs))} onClick={()=>{const next=pendingEncoderProbeModes(visibleEncoderModes,encoderProofs,1,readEncoderAttempts())[0];if(next)setEncoderChoice(encoderProbeKey(next));}}>Выбрать следующий непроверенный</Button>
        <Button type="button" disabled={encoderBusy||recording||running||!visibleEncoderModes.some(m=>encoderProbeKey(m)===encoderChoice)} onClick={()=>void testEncoderMode()}>Проверить кодировщик</Button>
        <Button type="button" variant="outline" disabled={encoderBusy||recording||running||!visibleEncoderModes.some(m=>!encoderProbeConfirmed(m,encoderProofs))} onClick={()=>void testEncoderMode(true)}>Продолжить до трёх непроверенных кодировщиков</Button>
        <Button type="button" variant="outline" disabled={!encoderBusy} onClick={()=>encoderJob.current?.abort()}>Отменить пробу</Button>
      </div>
      {encoderNotice&&<p role="status" className="mt-1 break-words">{encoderNotice}</p>}
    </details>}
    {observedModes !== null && <p role="status" className="mt-2 break-words text-xs text-muted-foreground">Сохранённые записи Camera2: {observedModes.filter(x=>x.state==="recorded").length} режимов с подтверждённым видеофайлом; {observedModes.filter(x=>x.state!=="recorded").length} неполных. Конкретный кодировщик и вся цепочка не подтверждены.</p>}
    {isNative() && <div className="mt-3 rounded-md border border-border p-2 text-xs">
      <p className="font-semibold">Нативная Camera2 Slow-mo · реальные FPS</p>
      <p className="mt-1 text-muted-foreground">Доступны только заявленные постоянные высокоскоростные режимы. Проверка запускает настоящий MediaRecorder Camera2. Аудио и предпросмотр могут быть недоступны; результат записывается во внутреннюю папку приложения.</p>
      <p className="mt-2 break-words" role="status">Подтверждённые выборки MP4 Slow-mo: {highSpeedPlan.filter(x=>x.status==="recorded").length}/{highSpeedPlan.length}. Это не проверка всех кадров.</p>
      <div className="mt-2 flex flex-wrap gap-2 high-speed-diagnostic-actions">
        <select className="min-w-0 max-w-full rounded-md border border-border bg-secondary p-2" aria-label="Выбрать Camera2 high-speed режим" value={highSpeedMode} onChange={e => setHighSpeedMode(e.target.value)} disabled={highSpeedState !== "idle"}>
          <option value="">Выберите камеру, разрешение и FPS</option>
          {highSpeedPlan.map(x => <option key={x.key} value={x.key}>CAM {x.cameraId} · {x.size} · {x.fps} FPS · {x.status==="recorded"?"выборки подтверждены":x.status==="retry"?"повторить":"не проверен"}</option>)}
        </select>
        <Button size="sm" variant="outline" disabled={!nextHighSpeed||running||recording||highSpeedState!=="idle"} onClick={()=>{if(nextHighSpeed)setHighSpeedMode(nextHighSpeed.key);}}>Выбрать следующий непроверенный режим</Button>
        <Button size="sm" disabled={!highSpeedOptions.some(x=>x.key===highSpeedMode) || running || recording || highSpeedState !== "idle"} onClick={() => void beginHighSpeed()}>Начать Slow-mo</Button>
        <Button size="sm" variant="secondary" disabled={highSpeedState !== "recording"} onClick={() => void finishHighSpeed()}>Остановить Slow-mo</Button>
      </div>
      {highSpeedState !== "idle" && <p className="mt-1">Состояние: {highSpeedState} · CAM {highSpeedCamera || "…"}</p>}
      {highSpeedMessage && <p role="status" className="mt-1 break-words text-muted-foreground">{highSpeedMessage}</p>}
    </div>}
    <div className="mt-3 rounded-md border border-border p-2 text-xs">
      <p className="font-semibold">Две камеры одновременно · пробная запись</p>
      <p className="mt-1 text-muted-foreground">Выберите два разных устройства WebView. Проверка открывает два реальных потока, записывает два коротких видео и сохраняет их вместе. Это НЕ подтверждает постоянную синхронизацию или работу Camera2-мультикамеры.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <select aria-label="Первая камера" value={dualFirst} onChange={e => setDualFirst(e.target.value)} disabled={dualBusy} className="min-w-0 rounded-md border border-border bg-secondary p-2">
          <option value="">Камера №1</option>{devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Камера " + (i+1)}</option>)}
        </select>
        <select aria-label="Вторая камера" value={dualSecond} onChange={e => setDualSecond(e.target.value)} disabled={dualBusy} className="min-w-0 rounded-md border border-border bg-secondary p-2">
          <option value="">Камера №2</option>{devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Камера " + (i+1)}</option>)}
        </select>
        <Button size="sm" disabled={dualBusy || devices.length < 2 || recording || running || rawBusy || stabilizationBusy || highSpeedState !== "idle"} onClick={() => void testDual()}>Проверить две записи</Button>
        <Button size="sm" variant="outline" disabled={!dualBusy} onClick={() => dualJob.current?.abort()}>Остановить</Button>
      </div>
      {dualMessage && <p role="status" className="mt-2 break-words">{dualMessage}</p>}
    </div>
    {recording && <p className="mt-2 text-xs text-warning">Во время записи диагностика недоступна</p>}
    {!!safetyNotice && <p className="mt-2 text-xs text-warning" role="status">{safetyNotice}</p>}
    {!!progress && <p className="mt-2 text-xs" role="status">{progress}</p>}
    {!!error && <p className="mt-2 text-xs text-warning" role="alert">{error}</p>}
    <div className="mt-3 space-y-2">
      <p className="text-xs font-semibold">WebView: {devices.length} камер</p>
      {devices.map((d, i) => <div key={d.deviceId} className="rounded-md border border-border p-2 text-xs">
        <span>{d.label || "Камера " + (i + 1)}</span>
        <span className="ms-2 text-muted-foreground">{tests.filter(t => t.api === "webview" && t.cameraId === d.deviceId && t.state === "verified").length} подтверждённых режимов · {tests.filter(t => t.api === "webview" && t.cameraId === d.deviceId && t.state === "recorded").length} файлов без полного подтверждения</span>
      </div>)}
      <p className="pt-2 text-xs font-semibold break-words">Camera2: {catalogSummary.publicIdCount} отдельных системных ID; логических групп с раскрытыми физическими участниками: {catalogSummary.logicalGroupsWithMembers}.</p>
      <p className="text-xs break-words text-muted-foreground">Раскрыто уникальных физических ID: {catalogSummary.declaredPhysicalIdCount}; из них отдельно перечислены: {catalogSummary.separatelyListedPhysicalIdCount}, только внутри групп: {catalogSummary.physicalOnlyIdCount}. Эти числа не являются количеством объективов телефона.</p>
      {catalogSummary.ambiguousPublicIdCount>0&&<p role="status" className="text-xs break-words text-muted-foreground">Повторяющиеся системные ID: {catalogSummary.ambiguousPublicIdCount}. Их отдельные пробы недоступны до обновления списка.</p>}
      {isNative()&&<div className="preview-diagnostic-actions flex flex-wrap gap-2"><label className="preview-diagnostic-camera-choice text-xs">Камера для практической проверки<select ref={previewCameraSelect} aria-label="Камера для практической проверки" value={previewTrialCamera} disabled={stabilizationBusy||recording||running||rawBusy||highSpeedState!=="idle"} onChange={e=>choosePreview(e.target.value,"")} className="w-full min-w-0 rounded-md border border-border bg-background p-2"><option value="">Все доступные камеры (по очереди)</option>{previewTrialCamera&&!publicProfiles.some(c=>c.cameraId===previewTrialCamera)&&<option value={previewTrialCamera} disabled>Сохранённая камера недоступна</option>}{publicProfiles.map(c=><option key={c.cameraId} value={c.cameraId}>CAM {c.cameraId} · {c.facing}{availability[c.cameraId]===false?" · недоступна":""}</option>)}</select></label>{previewTrialCamera&&<label className="preview-diagnostic-mode-choice text-xs">Режим предпросмотра<select aria-label="Режим предпросмотра" value={previewTrialMode} disabled={stabilizationBusy||recording||running||rawBusy||highSpeedState!=="idle"} onChange={e=>choosePreview(previewTrialCamera,e.target.value)} className="w-full min-w-0 rounded-md border border-border bg-background p-2"><option value="">Все заявленные режимы камеры</option>{previewTrialMode&&!selectedPreviewModes.some(m=>stabilizationTrialKey(m)===previewTrialMode)&&<option value={previewTrialMode} disabled>Сохранённый режим недоступен</option>}{previewModeGroups.map(g=><optgroup key={g.label} label={g.label}>{g.trials.map(m=><option key={stabilizationTrialKey(m)} value={stabilizationTrialKey(m)}>{m.width}×{m.height} · {m.fps} FPS</option>)}</optgroup>)}</select></label>}<Button size="sm" disabled={!selectedPreviewRemaining||stabilizationBusy||recording||running||rawBusy||highSpeedState!=="idle"} onClick={()=>void runStabilizationPlan()}>Продолжить проверку стабилизации ({selectedPreviewRemaining})</Button><Button size="sm" variant="outline" disabled={!selectedImageRemaining||stabilizationBusy||recording||running||rawBusy||highSpeedState!=="idle"} onClick={()=>void runStabilizationPlan(true)}>Продолжить проверку изображения ({selectedImageRemaining})</Button><Button size="sm" variant="outline" disabled={!stabilizationBusy} onClick={()=>{stabilizationStop.current=true;}}>Остановить после текущей пробы</Button></div>}
      {(selectedSensorPending.length>selectedPreviewRemaining||selectedImagePending.length>selectedImageRemaining)&&<p role="status" className="preview-unavailable-notice text-xs text-muted-foreground break-words">Часть выбранных режимов сейчас недоступна. Они остаются в списке непроверенных и станут доступны при освобождении камеры.</p>}
      {previewSelectionUnavailable&&<p role="status" className="preview-unavailable-notice text-xs text-muted-foreground">Сохранённый выбор пока отсутствует в каталоге. Выберите другую камеру или режим вручную; автоматической подмены не будет.</p>}
      {previewTrialTotal>STABILIZATION_EVIDENCE_LIMIT&&<p className="preview-unavailable-notice text-xs text-muted-foreground">Каталог содержит больше режимов, чем журнал хранит одновременно ({STABILIZATION_EVIDENCE_LIMIT}). Подтверждённые изображения сохраняются приоритетно; при заполнении журнала старые результаты могут быть вытеснены.</p>}
      {previewTrialTotal>0&&<p role="status" className="text-xs break-words">Практический предпросмотр: ответы сенсора {previewTrialTotal-previewTrialRemaining}/{previewTrialTotal}; реальные совпавшие YUV-изображения {previewTrialTotal-previewImageRemaining}/{previewTrialTotal}. Это не проверка готовых видеофайлов.</p>}
      <div className="camera-diagnostic-catalog-grid">{publicProfiles.map(c => {
        const evidence=evidenceByCamera.get(c.cameraId)??[];
        const view=previewEvidencePage(evidence,evidencePages[c.cameraId]??0);
        const members=physicalPreviewCoverage(c.cameraId,c.physicalCameraIds,evidence);
        const movePage=(page:number)=>setEvidencePages(old=>({...old,[c.cameraId]:page}));
        return <div key={c.cameraId} className="min-w-0 break-words rounded-md border border-border p-2 text-xs">
        <p className="font-medium">ID {c.cameraId} · {c.facing} · {availability[c.cameraId] === true ? "сейчас доступна" : availability[c.cameraId] === false ? "сейчас занята или недоступна" : "текущая доступность неизвестна"}</p>
        <p className="text-muted-foreground">Физические участники: {declaredPhysicalCameraMembers(c,nativeCameras).length===0?"не раскрыты":declaredPhysicalCameraMembers(c,nativeCameras).map(m=>`${m.id} (${m.publicId?"есть отдельный системный ID":"только участник группы"})`).join("; ")}</p>
        {members.length>0&&<div className="physical-member-observation rounded-md border border-border p-2"><p className="font-medium">Наблюдалось {members.filter(m=>m.observedModes>0).length}/{members.length} заявленных физических участников</p>{members.map(m=><p key={m.id} className="break-words">ID {m.id}: {m.observedModes?m.observedModes+" подтверждённых режимов сенсора":"ещё не наблюдался"}</p>)}<p className="text-muted-foreground">Это наблюдения логической камеры, не отдельная проверка записи каждого объектива.</p></div>}
        <p className="text-muted-foreground">EIS: {c.eisDeclared ? "заявлена" : "состояние неизвестно"} · OIS: {c.oisDeclared ? "заявлена" : "состояние неизвестно"}</p>
        <p className="text-muted-foreground break-words">Разрешения: {c.sizes.length}; заявленные высокоскоростные режимы: {c.highSpeed.length}</p><p className="preview-mode-coverage text-muted-foreground">Практические режимы: {coverageByCamera.get(c.cameraId)?.sensor??0}/{coverageByCamera.get(c.cameraId)?.total??0} · изображения: {coverageByCamera.get(c.cameraId)?.image??0}/{coverageByCamera.get(c.cameraId)?.total??0}</p>
        <p className="text-muted-foreground">HDR Camera2: {c.dynamicRangeApiAvailable ? (c.dynamicRangeProfiles?.map(p => p.name).join(", ") || "нет раскрытых профилей") : "API недоступен"} · 10-бит: {c.tenBitOutputDeclared ? "заявлено" : "не подтверждено"}</p>
        <p className="text-muted-foreground">HDR-файл, редактор и экспорт не проверены. Цветовые фильтры не считаются аппаратным HDR/LOG.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {c.raw && <Button size="sm" variant="outline" disabled={rawBusy || stabilizationBusy || recording || running || highSpeedState !== "idle"} onClick={() => void testRaw(c.cameraId)}>Снять настоящий DNG · CAM {c.cameraId}</Button>}
          <Button size="sm" variant="outline" disabled={stabilizationBusy || rawBusy || recording || running || highSpeedState !== "idle"||availability[c.cameraId]===false||!quickPreviewTrial(allPreviewTrials,sensorPendingTrials,c.cameraId,previewTrialCamera===c.cameraId?previewTrialMode:"")} onClick={() => void checkStabilization(c.cameraId)}>Проверить OIS/EIS · CAM {c.cameraId}</Button>
          <Button size="sm" variant="outline" disabled={stabilizationBusy||rawBusy||recording||running||highSpeedState!=="idle"} onClick={()=>{choosePreview(c.cameraId,"");previewCameraSelect.current?.focus({preventScroll:true});previewCameraSelect.current?.scrollIntoView({block:"nearest"});}}>Выбрать режимы CAM {c.cameraId}</Button>
          <Button size="sm" variant="outline" disabled={encoderBusy||running||recording} onClick={()=>{setEncoderCamera(c.cameraId);setEncoder(null);encoderCameraSelect.current?.focus({preventScroll:true});encoderCameraSelect.current?.scrollIntoView({block:"nearest"});}}>Кодировщики CAM {c.cameraId}</Button>
        </div>
        {evidence.length>0&&<div className="preview-evidence-navigation" aria-label={"Результаты камеры "+c.cameraId}>
          <p className="font-medium">Сохранённые пробы: {evidence.length} · страница {view.page+1}/{view.pages}</p>
          {view.pages>1&&<div className="preview-evidence-buttons"><Button size="sm" variant="outline" disabled={view.page===0} onClick={()=>movePage(view.page-1)}>Новее</Button><Button size="sm" variant="outline" disabled={view.page+1>=view.pages} onClick={()=>movePage(view.page+1)}>Старее</Button></div>}
        </div>}
        {view.rows.map(x => {
          const sensor=previewSensorObservation(x);
          const sampleFps=previewSensorSampleFps(x);
          const physical=currentPreviewPhysicalObservation(x,c.physicalCameraIds);
          const images=previewImageObservation(x);
          return <div key={x.cameraId+"|"+x.width+"|"+x.height+"|"+x.fpsRequested} className="min-w-0 break-words"><p className="mt-1 text-muted-foreground">{x.selected}: {x.state === "capture-result-confirmed" ? "подтверждено CaptureResult тестовой сессии" : x.state === "declared-unavailable" ? (previewFramesConfirmed(x) ? "стабилизация не объявлена; кадры сенсора получены" : "не объявлено Camera2") : "состояние неизвестно / не подтверждено"} · {x.framesObserved ?? 0} кадров · сохранённая проба {x.width}×{x.height}/{x.fpsRequested} FPS · файл не проверялся. {decideStabilizationForRecordedMode(x,{cameraId:c.cameraId,width:x.width,height:x.height,fps:x.fpsRequested}).message}</p>
          {images&&<p className="preview-image-evidence mt-1 break-words text-muted-foreground" role="status">Получено YUV-буферов: {images.received}; совпали с ответами сенсора: {images.matched}. {images.matched>0?"Изображение получено, качество не проверялось.":"Получение изображения этого режима не подтверждено."}</p>}
          {physical&&<div className="physical-member-observation mt-1 rounded-md border border-border p-2"><p className="font-medium">Фактически наблюдались физические участники Camera2</p>{physical.members.map(m=><p key={m.id} className="break-words">ID {m.id}: {m.frames} кадров</p>)}<p className="text-muted-foreground">Не раскрыты системой: {physical.unknownFrames} кадров. Это короткая проба текущего режима, не проверка всех объективов или их переключения.</p></div>}
          {sensor&&<p className="mt-1 text-muted-foreground">Наблюдение сенсора в тестовой сессии: ISO {sensor.iso??"—"}, выдержка {sensor.exposureNs===undefined?"—":(sensor.exposureNs/1000000).toFixed(2)+" мс"}, фокус {sensor.focusDiopters??"—"} дптр. {sampleFps!==null&&<> Измеренный темп сенсора: {sampleFps} FPS ({sensor.sensorIntervals} интервалов).</>} Это фактический снимок параметров, не проверка ручного управления или FPS видеофайла.</p>}</div>;
        })}
      </div>;})}</div>
      {stabilizationMessage && <p role="status" className="break-words rounded-md border border-border p-2 text-xs">{stabilizationMessage}</p>}
      {rawMessage && <p role="status" className="break-words rounded-md border border-border p-2 text-xs">{rawMessage}</p>}
      {encoder && <div className="rounded-md border border-border p-2 text-xs">
        <p className="font-semibold">MediaCodec {encoder.width}×{encoder.height}/{encoder.fps} FPS (заявленные ограничения)</p>
        {encoder.encoders.map((item, i) => <p key={i} className="mt-1 text-muted-foreground">
          {item.encoderName} · {item.mime} · {item.declaredSizeRate ? "размер и частота заявлены" : "не заявлены"} · аппаратный: {item.hardwareAccelerated} · HEVC 10-bit: {item.hevcTenBitCandidate ? "профиль заявлен" : "не заявлен"} · HDR10: {item.hdr10ProfileDeclared ? "профиль заявлен" : "не заявлен"}
        </p>)}
      </div>}
      {!!tests.length && <div className="max-h-56 overflow-y-auto rounded-md border border-border p-2">
        {tests.slice(-25).reverse().map((t,i) => <p key={i} className="border-b border-border py-1 text-[11px]">
          {t.requested.width}×{t.requested.height} · {t.requested.fps} FPS · <strong>{t.state === "verified" ? "видеофайл читается" : t.state === "recorded" ? "файл есть, режим не подтверждён" : t.state === "rejected" ? "не удалось" : t.state}</strong>
          {t.message ? " · " + t.message : ""}
        </p>)}
      </div>}
    </div>
  </section>;
}
