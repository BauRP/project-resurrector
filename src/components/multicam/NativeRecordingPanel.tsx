import { previewTapPoint } from "@/lib/native-preview-coordinate";
import { nativeBitrateEvidence } from "@/lib/native-bitrate-evidence";
import { nativePreviewPlacement, nativePreviewSnapshot, samePreviewPlacement, foldPreviewTopologySignature, type PreviewRect } from "@/lib/native-preview-placement";
import { nativePreviewAckIsCurrent } from "@/lib/native-preview-epoch";
import { getActiveFoldBaseline } from "@/lib/fold-recording-evidence";
import { createSerializedAsyncActions } from "@/lib/serialized-preview-operations";
import { isFreshNativeFrame } from "@/lib/native-preview-freshness";
import { validNativeSelection, declaredAvcRecordingSupport, retainNativeCameraSelection, declaredPhysicalCameraMembers, nativeCaptureSelectionIsCurrent, uniquePublicCameraProfiles, nativeRecorderModeAllowed } from "@/lib/native-mode-selection";
import { runDiagnosticPipeline, completedDiagnosticPipeline } from "@/lib/native-diagnostic-pipeline";
import { diagnosticExportCandidate, diagnosticExportDurationMatches, readDiagnosticEditorObservations, readDiagnosticExportObservations, sameDiagnosticExportFile } from "@/lib/diagnostic-media-observations";
import { eligibleDiagnosticEditorClip } from "@/lib/native-diagnostic-editor";
import { readDiagnosticWebmDecodeProofs,matchingWebmDecodeProof } from "@/lib/diagnostic-full-decode-evidence";
import { currentDiagnosticFrameDecodeProof,runDiagnosticFrameDecode,readDiagnosticFrameDecodeProofs } from "@/lib/native-diagnostic-frame-decode";
import { AUDIT_EVIDENCE_CHANGED, auditPipelineModes, pendingAuditPipelineModes, archivedDiagnosticExportCandidates, selectAuditPipelineMode, auditPipelineScope, linkedDiagnosticRecheckCandidates, availableDistinctSavedDiagnosticModes, fullDecodeCandidates, unfinishedFullDecodeCandidates, unfinishedWebmSamplingCandidates, archivedMp4DecodeCandidates, archivedMp4SamplingCandidates, archivedMp4ModeConfirmed, pendingNativeMp4Mode, matchesDurableMp4Decode, savedDiagnosticExportSource, type AuditPipelineMode } from "@/lib/initial-audit-coverage";
import { awaitEditorExportStep } from "@/lib/editor-export-deadline";
import { validDiagnosticMode, waitForDiagnosticClip, durableDiagnosticClip } from "@/lib/native-diagnostic-sequence";
import { diagnosticCaptureGate } from "@/lib/diagnostic-capture-gate";
import { checkDiagnosticSafety, nativeDiagnosticAvailability } from "@/lib/diagnostic-safety";
import { cameraAudit } from "@/lib/first-run-camera-audit";
import { initialAuditRecordingModes } from "@/lib/initial-audit-recording-evidence";
import { nativeRecordedModeEvidence } from "@/lib/native-recorded-mode-evidence";
import { recordModeEvidence } from "@/lib/camera-passport";
import { nativeAnonymizedAuditReport } from "@/lib/native-audit-report";
import { nativeCapture as bridge, nativeRecorderOwnsCamera, type NativeCaptureStatus as Status } from "@/lib/native-capture";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { isNative, MultiCamNative, type NativeCameraProfile } from "@/lib/native";
import { Button } from "@/components/ui/button";
import {NativeCaptureSettings} from "./NativeCaptureSettings";
import {createCameraDiscoveryQueue} from "@/lib/camera-discovery-epoch";
import {rememberNativeLensMode,readNativeAudioPreference,rememberNativeAudioPreference} from "@/lib/native-camera-preferences";

export function NativeRecordingPanel({ previewIntervalMs = 250 }: { previewIntervalMs?: number } = {}){
 const [cameras,setCameras]=useState<NativeCameraProfile[]>([]);
 const [camera,setCamera]=useState(()=>{
   try{return localStorage.getItem("multicam-native-last-camera-v1")??"";}catch{return "";}
 });
 const [resolution,setResolution]=useState(()=>{
   try{const saved=localStorage.getItem("multicam-native-last-size-v1");
     return saved && /^\d{2,4}x\d{2,4}$/.test(saved) ? saved : "1920x1080";
   }catch{return "1920x1080";}
 });
 const [fps,setFps]=useState(()=>{
   try{const n=Number(localStorage.getItem("multicam-native-last-fps-v1"));
     return [24,25,30,60].includes(n)?n:30;
   }catch{return 30;}
 });
 const [audio,setAudio]=useState(readNativeAudioPreference);
 const [encoderSupport,setEncoderSupport]=useState<"declared"|"unsupported"|"unknown">("unknown");
 // Save UI choices only, never recorder ownership or a fictitious resumed
 // recording. A persisted lens must match current Camera2 enumeration.
 useEffect(()=>{
   if(!camera)return;
   try{localStorage.setItem("multicam-native-last-camera-v1",camera);}catch{}
 },[camera]);
 useEffect(()=>{
   try{localStorage.setItem("multicam-native-last-size-v1",resolution);
     localStorage.setItem("multicam-native-last-fps-v1",String(fps));}catch{}
 },[resolution,fps]);
 const [status,setStatus]=useState<Status|null>(null);
 // The direct overlay effect is intentionally mounted before native Camera2
 // reaches previewing. A later Service state transition must retry it even
 // when no fold, resize or scroll event occurs.
 useEffect(()=>{
   if(status?.state==="previewing")
     window.dispatchEvent(new Event("multicam-native-preview-ready"));
 },[status?.state]);
 const savedModeKey=useRef("");
 const lastDurableNotification=useRef("");
 useEffect(()=>{
   if(status?.captureServiceActive!==false||!["saved","saved_interrupted","interrupted","error"].includes(status.state))return;
   const key=[status.captureId,status.state,status.savedBytes].join("|");
   if(lastDurableNotification.current===key)return;
   lastDurableNotification.current=key;
   window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
 },[status]);
 useEffect(()=>{
   if(!status||!["saved","saved_interrupted","interrupted","error"].includes(status.state))return;
   const evidence=nativeRecordedModeEvidence(status,Date.now());
   if(!evidence)return;
   // Polling must not repeatedly overwrite the same camera passport entry.
   // Include recording start and saved size so a subsequent new MP4 is fresh.
   const key=[status.captureId,status.cameraId,status.startedAt,status.savedBytes,status.state].join("|");
   if(savedModeKey.current===key)return;
   savedModeKey.current=key;
   recordModeEvidence(evidence);
 },[status]);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [planBusy,setPlanBusy]=useState(false);
 const [planNotice,setPlanNotice]=useState("");
 const editorTrial=useRef<AbortController|null>(null);
 const [editorTrialNotice,setEditorTrialNotice]=useState("");
 const [frameProofs,setFrameProofs]=useState(readDiagnosticFrameDecodeProofs);
 const [downloadChoice,setDownloadChoice]=useState("");
 const [planModes,setPlanModes]=useState<AuditPipelineMode[]|null>(null);
 const planRequest=useRef(false);
 const planStop=useRef(false);
 const latestProfiles=useRef(cameras);
 latestProfiles.current=cameras;
 const currentSelection=useRef({camera,resolution,fps});
 currentSelection.current={camera,resolution,fps};
 const currentStatus=useRef(status);
 currentStatus.current=status;
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;
   const visibility=()=>{if(document.hidden){planStop.current=true;editorTrial.current?.abort();}};
   document.addEventListener("visibilitychange",visibility);
   return()=>{mounted.current=false;planStop.current=true;editorTrial.current?.abort();document.removeEventListener("visibilitychange",visibility);};
 },[]);
 const [auditHistory,setAuditHistory]=useState<{entries:Array<Record<string,unknown>>;omittedEarlier:number;maxEntries:number}|null>(null);
 const [auditError,setAuditError]=useState("");
 const readAudit=async()=>{
   try{const result=await bridge.auditHistory();setAuditHistory(result);setAuditError("");}
   catch(error){setAuditError("Не удалось прочитать журнал: "+String(error));}
 };
 // Keep the interface responsive to hardware reconnects while never dropping
 // the selected camera or interrupting an active Android recording session.
 const [preview,setPreview]=useState("");
 const [directEnabled,setDirectEnabled]=useState(()=>{
   try{return localStorage.getItem("multicam-native-direct-preview-v1")==="yes";}
   catch{return false;}
 });
 useEffect(()=>{
   try{localStorage.setItem("multicam-native-direct-preview-v1",directEnabled?"yes":"no");}catch{}
 },[directEnabled]);
 const [directNotice,setDirectNotice]=useState("");
 const directTarget=useRef<HTMLDivElement|null>(null);
 const directLease=useRef("native-direct-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2));
 useEffect(()=>{
   if(!directEnabled||!isNative())return;
   let live=true;
   const ownerId=directLease.current;
   let lastPosition:PreviewRect|null=null;
   let lastViewport:{width:number;height:number}|null=null;
   let lastVisible=false;
   let foldEpoch=0,lastShownFoldEpoch=-1;
   let recoveringEpoch=-1;
   // Skip repeated failed shows during the same fold, keeping user preference.
   let failedFoldEpoch=-1;
   let invalidationHandle:{remove:()=>Promise<void>}|null=null;
   let foldSignature=foldPreviewTopologySignature(getActiveFoldBaseline());
   // Keep errors visible to callers without poisoning later cleanup.
   const enqueue=createSerializedAsyncActions();
   // Collapse scroll/resize/hinge storms to the latest geometry. Keep a
   // single in-flight check, plus at most one follow-up for any events that
   // arrived while Android was processing the preceding async command.
   let syncRunning=false,syncDirty=false;
   const hide=()=>enqueue(async()=>{
     if(!lastVisible)return;
     lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
     await bridge.setDirectPreview({ownerId,visible:false}).catch(()=>undefined);
   });
   // A direct Android surface has no role until a real preview session is
   // ready. Status is read at command execution time, not at render time.
   const safePreviewState=async()=>{
     const current=await bridge.status();
     return current.state==="previewing";
   };
   const measure=()=>{
     // Unknown measured fold topology forbids reusing the old pane for a
     // TextureView, even if its CSS rectangle still appears unchanged.
     if(document.documentElement.dataset["foldWorkspace"]==="unknown")return null;
     const snapshot=nativePreviewSnapshot(
       directTarget.current?.getBoundingClientRect(),
       {width:document.documentElement.clientWidth,height:window.innerHeight},
       getActiveFoldBaseline()?.regionGeometry,window.visualViewport);
     return snapshot;
   };
   const syncOnce=async()=>{
     if(!live)return;
     // Do not use a cached WindowManager/CSS viewport after a fold.
     if(document.hidden||!measure()){await hide();return;}
     if(failedFoldEpoch===foldEpoch)return;
     try {
       await enqueue(async()=>{
         if(!live)return;
         // The async queue may run after several folds. Take the real CURRENT
         // geometry and both scaling axes at command submission time.
         const latest=document.hidden||!(await safePreviewState())?null:measure();
         if(!latest){
           lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
           await bridge.setDirectPreview({ownerId,visible:false}).catch(()=>undefined);
           return;
         }
         const {placement,viewport}=latest;
         const submittedFoldEpoch=foldEpoch;
         if(lastVisible&&lastShownFoldEpoch===submittedFoldEpoch&&
            samePreviewPlacement(placement,lastPosition)&&
            lastViewport?.width===viewport.width&&lastViewport?.height===viewport.height)return;
         // A real fold may have caused Android to detach its TextureView even
         // if the DOM box did not move. Re-submit only for a changed topology.
         const acknowledged=await bridge.setDirectPreview({ownerId,visible:true,...placement,
           viewportWidth:viewport.width,viewportHeight:viewport.height});
         // A fold may complete while Android processes the show call. A
         // successful response for the old pane is NOT permission to display
         // the TextureView over the new screen or any user controls.
         const refreshed=measure();
         const samePane=!!refreshed&&
           samePreviewPlacement(placement,refreshed.placement)&&
           refreshed.viewport.width===viewport.width&&
           refreshed.viewport.height===viewport.height;
         if(!nativePreviewAckIsCurrent(submittedFoldEpoch,foldEpoch,live,
           !document.hidden,samePane)){
           lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
           await bridge.setDirectPreview({ownerId,visible:false}).catch(()=>undefined);
           if(live)syncDirty=true;
           return;
         }
         lastVisible=acknowledged?.visible===true;
         lastPosition=lastVisible?placement:null;
         lastViewport=lastVisible?viewport:null;
         lastShownFoldEpoch=lastVisible?submittedFoldEpoch:-1;
         if(live)setDirectNotice(lastVisible
           ?"Поверхность подготовлена. Откройте видоискатель."
           :"Прямой видоискатель временно скрыт из-за геометрии экрана; запись Camera2 не останавливается.");
       });
       if(!live)return;
     }catch{
       if(live){
         // An Activity switch is temporary, not proof of unsupported hardware.
         failedFoldEpoch=foldEpoch;
         lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
         setDirectNotice("Прямой вывод временно недоступен. JPEG работает; повторим после изменения экрана.");
       }
     }
   };
   const sync=async()=>{
     if(!live)return;
     if(syncRunning){syncDirty=true;return;}
     syncRunning=true;
     try{
       do{
         syncDirty=false;
         await syncOnce();
       }while(live&&syncDirty);
     }finally{syncRunning=false;}
   };
   // Native invalidation may happen independently of DOM resize. Avoid
   // repeated restoration attempts for the same geometry and fold epoch.
   void bridge.addListener("directPreviewInvalidated",event=>{
     if(!live||event.ownerId!==ownerId)return;
     lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
     if(recoveringEpoch===foldEpoch)return;
     recoveringEpoch=foldEpoch;
     failedFoldEpoch=-1;
     void sync();
   }).then(handle=>{if(live)invalidationHandle=handle;else void handle.remove();})
     .catch(()=>undefined);
   const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(()=>void sync()):null;
   if(directTarget.current)observer?.observe(directTarget.current);
   const resized=()=>{foldEpoch++;recoveringEpoch=-1;failedFoldEpoch=-1;void sync();};
   const visibility=()=>{if(!document.hidden){foldEpoch++;failedFoldEpoch=-1;}void sync();};
   const scrolling=()=>void sync();
   // Native Android can detach the TextureView when a hinge moves while the
   // CSS rectangle appears unchanged. Invalidate our lastVisible cache so
   // returning to a safe pane restores the preview without touching recording.
   // Native WindowManager already hides an overlay that physically crosses
   // a hinge. Here a geometry recheck is enough: identical callbacks must
   // not detach and recreate a perfectly safe Android TextureView.
   const folding=()=>{
     const next=foldPreviewTopologySignature(getActiveFoldBaseline());
     if(next!==foldSignature){foldSignature=next;foldEpoch++;recoveringEpoch=-1;failedFoldEpoch=-1;}
     void sync();
   };
   const visual=window.visualViewport;
   visual?.addEventListener("resize",resized);
   visual?.addEventListener("scroll",scrolling);
   window.addEventListener("resize",resized);
   window.addEventListener("scroll",scrolling,true);
   window.addEventListener("multicam-fold-topology",folding);
   window.addEventListener("multicam-native-preview-ready",resized);
   document.addEventListener("visibilitychange",visibility);
   void sync();
   return ()=>{live=false;observer?.disconnect();if(invalidationHandle)void invalidationHandle.remove();window.removeEventListener("resize",resized);
     visual?.removeEventListener("resize",resized);
     visual?.removeEventListener("scroll",scrolling);
     window.removeEventListener("scroll",scrolling,true);
     window.removeEventListener("multicam-fold-topology",folding);
     window.removeEventListener("multicam-native-preview-ready",resized);
     document.removeEventListener("visibilitychange",visibility);
     // Unmount cleanup must not wait behind a lost Android show callback.
     // The native hide is owner-scoped; all capture features remain enabled.
     lastVisible=false;lastPosition=null;lastViewport=null;lastShownFoldEpoch=-1;
     void bridge.setDirectPreview({ownerId,visible:false}).catch(()=>undefined);};
 },[directEnabled]);
 // Native TextureView owns direct-preview touches; the WebView placeholder
 // must not meter using a guessed uncropped rectangle during a handoff.
 // A real camera metering action reachable with TalkBack, keyboard and on
 // narrow foldable panes where a precise tap in the preview is inaccessible.
 // Submitting the request is not proof that the physical lens has focused.
 const meterCenter=async()=>{
   if(busy || !status || !["previewing","recording","paused"].includes(status.state) ||
      (!status.tapAfSupported&&!status.tapAeSupported))return;
   try{
     setStatus(await bridge.tapToMeter({x:0.5,y:0.5}));
     setError("");
   }catch(error){setError(String(error));}
 };
 const tapPreview=async(e:MouseEvent<HTMLImageElement>)=>{
  // A JPEG tap maps through object-contain margins; do not also dispatch
  // the parent direct-surface action during a preview handoff.
  e.stopPropagation();
  if(!status?.tapAfSupported&&!status?.tapAeSupported)return;
  const image=e.currentTarget;
  const point=previewTapPoint(e.clientX,e.clientY,image.getBoundingClientRect(),
    image.naturalWidth,image.naturalHeight);
  if(!point)return;
  try{setStatus(await bridge.tapToMeter(point));setError("");}
  catch(error){setError(String(error));}
 };
 const discoveryRefresh=useRef<(()=>void)|null>(null);
 const [discovering,setDiscovering]=useState(false);
 const discoveryPending=useRef(false);
 const refreshCameras=async()=>{
   try{
    const permissions=await bridge.requestPermissions({permissions:["camera"]});
    if(permissions["camera"]!=="granted")throw Error("Android не разрешил доступ к камере");
    if(mounted.current)discoveryRefresh.current?.();
   }catch(e){setError(String(e));}
 };
 useEffect(()=>{
  if(!isNative())return;
  let live=true;
  // Camera enumeration is owned by the availability effect below.
  // The Camera2 status worker can wait on a vendor CameraService lock.
  // One in-flight request per visible panel prevents an unbounded Android
  // bridge queue without pausing or disabling the 1700ms status feature.
  let statusPending=false;
  let firstStatus=true;
  const refresh=()=>{
    if (!live || statusPending || (document.hidden && !firstStatus)) return;
    firstStatus=false;
    statusPending=true;
    void bridge.status().then(x=>{
      if(live){
        setStatus(x);
        if(nativeRecorderOwnsCamera(x.state)){
          if(x.cameraId)setCamera(x.cameraId);
          if(x.width&&x.height)setResolution(`${x.width}x${x.height}`);
          if(x.fps)setFps(x.fps);
        }
      }
    }).catch(()=>undefined).finally(()=>{statusPending=false;});
  };
  const onVisible=()=>{if(!document.hidden)refresh();};
  document.addEventListener("visibilitychange",onVisible);
  refresh();const timer=window.setInterval(refresh,1700);
  return ()=>{live=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",onVisible);};
 },[]);
 useEffect(()=>{
  if(!isNative())return;
  let live=true;
  const availabilityOwner="native-availability-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
  let listener: {remove:()=>Promise<void>}|undefined;
  const discovery=createCameraDiscoveryQueue(async()=>{
    const result=await MultiCamNative.getCapabilities();
    const capture=await bridge.status().catch(()=>null);
    return {cameras:result.cameras,capture};
  },result=>{
    if(!live)return;
    latestProfiles.current=result.cameras;
    setCameras(result.cameras);
    if(!result.capture||!nativeRecorderOwnsCamera(result.capture.state))
      setCamera(previous=>retainNativeCameraSelection(previous,result.cameras));
    discoveryPending.current=false;setDiscovering(false);setError("");
  },()=>{
    if(live){discoveryPending.current=false;setDiscovering(false);setError("Не удалось обновить список камер. Повторите обновление.");}
  });
  const refresh=()=>{if(!live)return;discoveryPending.current=true;setDiscovering(true);discovery.refresh();};
  discoveryRefresh.current=refresh;
  refresh();
  const onVisibility=()=>{if(!document.hidden)void refresh();};
  document.addEventListener("visibilitychange",onVisibility);
  void MultiCamNative.addListener("cameraAvailabilityChanged",()=>void refresh()).then(handle=>{
    if(!live)void handle.remove();else listener=handle;
  }).catch(()=>undefined);
  void MultiCamNative.startCameraAvailability({ownerId:availabilityOwner}).then(()=>{
    // An old Activity can unmount while the Android registration is pending.
    // Never keep its observer lease after its new Activity takes over.
    if(!live)void MultiCamNative.stopCameraAvailability({ownerId:availabilityOwner}).catch(()=>undefined);
  }).catch(()=>undefined);
  return ()=>{
    live=false;discovery.dispose();discoveryRefresh.current=null;
    document.removeEventListener("visibilitychange",onVisibility);
    void listener?.remove();
    void MultiCamNative.stopCameraAvailability({ownerId:availabilityOwner}).catch(()=>undefined);
  };
 },[]);
 useEffect(()=>{
  if(!isNative())return;
  let live=true,inFlight=false,visible=!document.hidden,latestFrameAt=0;
  let timer=0;
  // Fast cameras keep 250 ms JPEG feedback; slow emulators automatically
  // back off after expensive bridge/decoder calls instead of piling on work.
  let adaptiveDelay=Math.max(250,Math.min(previewIntervalMs,2000));
  const schedule=()=>{
    window.clearTimeout(timer);
    if(live&&visible)timer=window.setTimeout(()=>{void read();},adaptiveDelay);
  };
  // Each mounted viewer owns its Android preview lease. A late cleanup from
  // an old fold/Activity view cannot hide the new viewer.
  const ownerId="native-preview-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
  const setVisible=(value:boolean)=>{
    void bridge.setPreviewVisible({visible:value,ownerId}).catch(()=>undefined);
  };
  const read=async()=>{
    if(!live||!visible||inFlight)return;
    inFlight=true;
    const started=performance.now();
    try {
      const frame=await bridge.previewFrame();
      if(!live||!visible)return;
      if(!frame.jpeg){
        latestFrameAt=0;
        setPreview(previous=>previous ? "" : previous);
      }else if(isFreshNativeFrame(frame,latestFrameAt)){
        latestFrameAt=typeof frame.frameAt==="number"&&frame.frameAt>0 ? frame.frameAt : 0;
        setPreview("data:image/jpeg;base64,"+frame.jpeg);
      }
    }catch{
      // Keep the last valid frame for transient native bridge failures.
      // Missing/stopped camera frames are cleared by the empty response.
    }finally{
      inFlight=false;
      const elapsed=performance.now()-started;
      adaptiveDelay=Math.max(250,Math.min(2000,Math.max(previewIntervalMs,elapsed*2)));
      schedule();
    }
  };
  const onVisibility=()=>{
    visible=!document.hidden;
    setVisible(visible);
    if(visible)void read();
    else{
      window.clearTimeout(timer);
      latestFrameAt=0;
      setPreview(previous=>previous ? "" : previous);
    }
  };
  document.addEventListener("visibilitychange",onVisibility);
  setVisible(visible);
  if(visible)void read();
  // Each successful frame schedules the next request; a slow emulator
  // cannot accumulate camera bridge operations in the background.
  return ()=>{
    live=false;window.clearTimeout(timer);
    document.removeEventListener("visibilitychange",onVisibility);
    setVisible(false);
  };
 },[previewIntervalMs]);
 const current=uniquePublicCameraProfiles(cameras).find(x=>x.cameraId===camera);
 const physicalMembers=declaredPhysicalCameraMembers(current,cameras);
 const mode=validNativeSelection(current,resolution,fps);
 const recorderModeAllowed=nativeRecorderModeAllowed(resolution,fps);
 useEffect(()=>{
   if(!isNative()||!camera||!resolution||!fps){setEncoderSupport("unknown");return;}
   const [width,height]=resolution.split("x").map(Number);
   if(!width||!height){setEncoderSupport("unknown");return;}
   let active=true;
   setEncoderSupport("unknown");
   void MultiCamNative.getEncoderSupport({width,height,fps}).then(result=>{
     if(active)setEncoderSupport(declaredAvcRecordingSupport(result.encoders));
   }).catch(()=>{if(active)setEncoderSupport("unknown");});
   return ()=>{active=false;};
 },[camera,resolution,fps]);
 // The restored UI mode may belong to an old lens. Offer the real
 // compatible fallback explicitly, never silently change capture settings.
 // All hooks must execute unconditionally, including in WebView-only builds.
 const finishDiagnosticPipeline=async(final:Status,controller:AbortController,allowed:()=>boolean,requireThreePositions=false)=>{
   const signal=controller.signal;
   const [{resumeDiagnosticEditorClip},{resumeDiagnosticExport}]=await Promise.all([
     import("@/lib/native-diagnostic-editor"),import("@/lib/native-diagnostic-export")]);
   await runDiagnosticPipeline(final,signal,(stage,n)=>{
     if(mounted.current)setEditorTrialNotice((stage==="editor"?"Медиатека редактора":"Реальный WebM-экспорт")+": "+n+"%");
   },{
     importClip:(status,signal)=>resumeDiagnosticEditorClip(status,signal,requireThreePositions),
     render:(row,signal,progress)=>resumeDiagnosticExport(row,signal,progress,requireThreePositions),
     canContinue:async()=>{
       if(!allowed()||signal.aborted)return false;
       const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,signal,"Ресурсы диагностики не подтверждены");
       if(!allowed()||signal.aborted||!safety.proceed)return false;
       const current=await awaitEditorExportStep(bridge.status(),8000,signal,"Состояние Android не подтверждено");
       return allowed()&&!signal.aborted&&current.captureId===final.captureId&&current.state==="saved"&&current.captureServiceActive===false;
     }
   });
 };
 const prepareNextDiagnosticMode=async(recordTrial=false,requestedCount=1,fullPipeline=false,requireThreePositions=false,readOnly=false,requestedMode?:Pick<AuditPipelineMode,"cameraId"|"size"|"fps">,savedOnly=false)=>{
   if(busy||planRequest.current||discoveryPending.current||nativeRecorderOwnsCamera(status?.state??""))return;
   planRequest.current=true;planStop.current=false;setPlanBusy(true);setPlanNotice("");
   const selection={...currentSelection.current};
   const lease=recordTrial?diagnosticCaptureGate.acquire("mode-scan"):null;
   if(recordTrial&&!lease){planRequest.current=false;setPlanBusy(false);setPlanNotice("Камера занята другой диагностикой.");return;}
   const selectionCurrent=()=>mounted.current&&!document.hidden&&selection.camera===currentSelection.current.camera&&selection.resolution===currentSelection.current.resolution&&selection.fps===currentSelection.current.fps;
   try{
     const [passport,history]=await Promise.all([cameraAudit.getPassport(),bridge.auditHistory()]);
     if(!mounted.current)return;
     const latest=await bridge.status();
     if(!selectionCurrent()||planStop.current||discoveryPending.current||nativeRecorderOwnsCamera(latest.state)||nativeRecorderOwnsCamera(currentStatus.current?.state??"")||
       !["idle","saved","saved_interrupted","stopped","interrupted","error"].includes(latest.state)||
       selection.camera!==currentSelection.current.camera||selection.resolution!==currentSelection.current.resolution||selection.fps!==currentSelection.current.fps)return;
     const readModes=(journal:Awaited<ReturnType<typeof bridge.auditHistory>>,preferred:string)=>auditPipelineModes(
       passport.audit,journal,initialAuditRecordingModes(passport.audit,journal,latestProfiles.current,preferred),
       readDiagnosticEditorObservations(),readDiagnosticExportObservations(),{mp4:readDiagnosticFrameDecodeProofs(),webm:readDiagnosticWebmDecodeProofs()});
     const modes=readModes(history,selection.camera);
     setPlanModes(modes);
     if(readOnly){
       setPlanNotice(modes.length?"Сохранённые режимы и результаты обновлены. Камера и настройки не изменены.":"Нет доступных режимов из сохранённого плана.");
       return;
     }
     const scopedModes=recordTrial?auditPipelineScope(modes,requestedMode,fullPipeline,requireThreePositions):modes;
     if(recordTrial&&requestedMode&&!scopedModes.length){setPlanNotice("Выбранный режим уже проверен или больше недоступен. Другой режим не запущен.");return;}
     // Before a new render or capture, complete the sampled chain from
     // both retained files if possible. The selection is explicit and scoped.
     if(recordTrial&&fullPipeline&&requireThreePositions){
       const allowed=()=>selectionCurrent()&&!planStop.current&&lease?.isCurrent()===true;
       const readPairs=()=>linkedDiagnosticRecheckCandidates(history,readModes(history,selection.camera),readDiagnosticEditorObservations(),readDiagnosticExportObservations(),true,true);
       const pairs=linkedDiagnosticRecheckCandidates(history,scopedModes,readDiagnosticEditorObservations(),readDiagnosticExportObservations(),true,true);
       const scan=new AbortController();editorTrial.current=scan;
       const scanTimer=window.setTimeout(()=>scan.abort(),45000);
       let queue:typeof pairs;
       try{
         const [{readOptionalPersistedClip},{matchesImportedDiagnosticClip}]=await Promise.all([
           import("@/lib/clip-persistence"),import("@/lib/native-diagnostic-export")]);
         const read=(id:string)=>awaitEditorExportStep(readOptionalPersistedClip(id),13500,scan.signal,"Сохранённый клип не загрузился");
         queue=await availableDistinctSavedDiagnosticModes(pairs,p=>p.editor,requestedCount,async p=>{
           // Only files whose sampled stage remains unfinished need to
           // be reopened. Retained historical proof needs no second read.
           if(p.editor.durationSeconds===null||p.editor.verifiedSeekFrames!==2){
             const original=await read("native-diagnostic-"+p.editor.captureId);
             if(!original||!matchesImportedDiagnosticClip(original,p.editor))return false;
           }
           if(p.output.durationSeconds===null||p.output.verifiedSeekFrames!==2){
             if(!p.output.outputClipId)return false;
             const output=await read(p.output.outputClipId);
             if(!output||output.id!==p.output.outputClipId||output.mode!=="diagnostic-export"||output.profile!=="VP8"||output.blob.type!=="video/webm"||output.blob.size!==p.output.outputBytes)return false;
           }
           return true;
         },()=>allowed()&&!scan.signal.aborted);
       }catch{
         if(mounted.current)setPlanNotice("Поиск сохранённых пар остановлен. Новая съёмка и рендеринг не начались.");
         return;
       }finally{window.clearTimeout(scanTimer);editorTrial.current=null;}
       if(queue.length&&allowed()){
         const description=queue.map(p=>"CAM "+p.editor.cameraId+" · "+p.editor.width+"×"+p.editor.height+" · "+p.editor.fps+" FPS").join("\n");
         if(!window.confirm("Проверить три позиции сохранённых MP4 и WebM ("+queue.length+" режимов)?\n"+description+"\nБез новой съёмки или рендеринга. Подтверждённые стадии пропускаются."))return;
         if(!allowed())return;
         const controller=new AbortController();editorTrial.current=controller;
         const check=async()=>{
           if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
           const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
           if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
           const current=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
           if(!allowed()||controller.signal.aborted||!safety.proceed||nativeDiagnosticAvailability(current.state)!=="free"||
             current.captureServiceActive!==false||current.captureId!==latest.captureId)throw Error("Диагностика отложена");
         };
         let completed=0;
         try{
           const [{refreshArchivedDiagnosticEditor},{refreshDiagnosticExportSampling,recoverDiagnosticExportDuration}]=await Promise.all([
             import("@/lib/native-diagnostic-editor"),import("@/lib/native-diagnostic-export")]);
           for(const planned of queue){
             const timer=window.setTimeout(()=>controller.abort(),planned.editor.durationSeconds===null||planned.editor.verifiedSeekFrames!==2&&(planned.output.durationSeconds===null||planned.output.verifiedSeekFrames!==2)?90000:45000);
             try{
               await check();
               const requested={cameraId:planned.editor.cameraId,size:planned.editor.width+"x"+planned.editor.height,fps:planned.editor.fps};
               if(selectAuditPipelineMode(readModes(history,selection.camera),requested)?.chainThreePositions){completed++;continue;}
               const pair=readPairs().find(p=>p.editor.captureId===planned.editor.captureId&&p.editor.checkedAt===planned.editor.checkedAt&&p.editor.bytes===planned.editor.bytes&&p.editor.durationSeconds===planned.editor.durationSeconds&&sameDiagnosticExportFile(p.output,planned.output));
               if(!pair)throw Error("Сохранённая пара изменилась");
               const prefix="Режим "+(completed+1)+"/"+queue.length+": ";
               let editor=pair.editor;
               if(pair.editor.durationSeconds===null||pair.editor.verifiedSeekFrames!==2){
                 if(mounted.current)setEditorTrialNotice(prefix+"проверяем сохранённый MP4…");
                 editor=await refreshArchivedDiagnosticEditor(pair.editor,controller.signal);
               }
               await check();
               if(pair.output.durationSeconds===null){
                 if(mounted.current)setEditorTrialNotice(prefix+"восстанавливаем длительность сохранённого WebM…");
                 await recoverDiagnosticExportDuration(pair.output,editor,controller.signal,true);
               }else{
                 if(!diagnosticExportDurationMatches(editor.durationSeconds,pair.output.durationSeconds))throw Error("Длительность сохранённого WebM не соответствует исходнику");
                 if(pair.output.verifiedSeekFrames!==2){
                   if(mounted.current)setEditorTrialNotice(prefix+"проверяем сохранённый WebM…");
                   await refreshDiagnosticExportSampling(pair.output,controller.signal);
                 }
               }
               if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
               const updated=readModes(history,selection.camera);
               if(mounted.current)setPlanModes(updated);
               if(!selectAuditPipelineMode(updated,requested)?.chainThreePositions)throw Error("Связанные результаты не подтверждены");
               completed++;
               window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
             }finally{window.clearTimeout(timer);}
           }
           if(mounted.current)setPlanNotice("Три позиции подтверждены: "+completed+"/"+queue.length+" режимов. Новая съёмка и рендеринг не потребовались.");
         }catch{if(mounted.current)setPlanNotice("Подтверждено "+completed+"/"+queue.length+" режимов. Готовые стадии сохранены. Новая съёмка и рендеринг не запускались.");}
         finally{editorTrial.current=null;window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));}
         return;
       }
     }
     // Older diagnostic recordings may already exist in the editor even
     // when Android only exposes the latest native source. Resume the missing
     // export from that verified copy before asking to record again.
     if(recordTrial&&fullPipeline){
       const allowed=()=>selectionCurrent()&&!planStop.current&&lease?.isCurrent()===true;
       const readArchived=()=>archivedDiagnosticExportCandidates(history,readModes(history,selection.camera),readDiagnosticEditorObservations(),requireThreePositions,true);
       const archived=archivedDiagnosticExportCandidates(history,scopedModes,readDiagnosticEditorObservations(),requireThreePositions,true);
       if(archived.length&&allowed()){
         const [{readOptionalPersistedClip},{matchesImportedDiagnosticClip,resumeDiagnosticExport}]=await Promise.all([
           import("@/lib/clip-persistence"),import("@/lib/native-diagnostic-export")]);
         const scan=new AbortController();editorTrial.current=scan;
         const scanTimer=window.setTimeout(()=>scan.abort(),45000);
         let queue:typeof archived;
         try{
           queue=await availableDistinctSavedDiagnosticModes(archived,row=>row,Math.max(1,requestedCount),async row=>{
             const clip=await awaitEditorExportStep(readOptionalPersistedClip("native-diagnostic-"+row.captureId),13500,scan.signal,"Архивный клип не загрузился");
             return clip!==null&&matchesImportedDiagnosticClip(clip,row);
           },()=>allowed()&&!scan.signal.aborted);
         }catch{
           if(mounted.current)setPlanNotice("Поиск сохранённых оригиналов остановлен. Новая съёмка не началась.");
           return;
         }finally{window.clearTimeout(scanTimer);editorTrial.current=null;}
         if(!allowed())return;
         if(queue.length){
           const description=queue.map(row=>"CAM "+row.cameraId+" · "+row.width+"×"+row.height+" · "+row.fps+" FPS").join("\n");
           if(!window.confirm((requireThreePositions?"Проверить три позиции и продолжить экспорт ":"Продолжить экспорт ")+queue.length+" сохранённых клипов из медиатеки?\n"+description+"\nБез новой съёмки. Оригиналы сохраняются."))return;
           if(!allowed())return;
           const controller=new AbortController();editorTrial.current=controller;
           const check=async()=>{
             if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
             const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
             if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
             const current=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
             if(!allowed()||controller.signal.aborted||!safety.proceed||nativeDiagnosticAvailability(current.state)!=="free"||current.captureServiceActive!==false||current.captureId!==latest.captureId)throw Error("Диагностика отложена");
           };
           let completed=0;
           try{
             for(const planned of queue){
               const timer=window.setTimeout(()=>controller.abort(),requireThreePositions||planned.durationSeconds===null?75000:45000);
               try{
                 await check();
                 const requested={cameraId:planned.cameraId,size:planned.width+"x"+planned.height,fps:planned.fps};
                 const mode=selectAuditPipelineMode(readModes(history,selection.camera),requested);
                 if(mode&&(requireThreePositions?mode.chainThreePositions:mode.exportVerified)){completed++;continue;}
                 const row=readArchived().find(x=>x.captureId===planned.captureId&&x.checkedAt===planned.checkedAt&&x.bytes===planned.bytes&&x.durationSeconds===planned.durationSeconds&&x.decodedWidth===planned.decodedWidth&&x.decodedHeight===planned.decodedHeight&&x.cameraId===planned.cameraId&&x.width===planned.width&&x.height===planned.height&&x.fps===planned.fps);
                 if(!row)throw Error("Сохранённый клип изменился");
                 let editor=row;
                 const prefix="Режим "+(completed+1)+"/"+queue.length+": ";
                 if(row.durationSeconds===null||(requireThreePositions&&row.verifiedSeekFrames!==2)){
                   const {refreshArchivedDiagnosticEditor}=await import("@/lib/native-diagnostic-editor");
                   if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
                   if(mounted.current)setEditorTrialNotice(prefix+"проверка сохранённого MP4…");
                   editor=await refreshArchivedDiagnosticEditor(row,controller.signal,undefined,requireThreePositions);
                   await check();
                 }
                 const proof=await resumeDiagnosticExport(editor,controller.signal,n=>{if(mounted.current)setEditorTrialNotice(prefix+"экспорт "+n+"%");},requireThreePositions);
                 if(!allowed()||controller.signal.aborted)throw Error("Диагностика остановлена");
                 const updated=readModes(history,selection.camera);
                 if(mounted.current)setPlanModes(updated);
                 const confirmed=selectAuditPipelineMode(updated,requested);
                 if(!confirmed||(requireThreePositions?(!confirmed.chainThreePositions||proof.verifiedSeekFrames!==2):!confirmed.exportVerified))throw Error("Экспорт не подтверждён полностью");
                 completed++;
                 window.dispatchEvent(new Event("multicam-clips-changed"));window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
               }finally{window.clearTimeout(timer);}
             }
             if(mounted.current)setPlanNotice("Экспорт сохранённых записей подтверждён: "+completed+"/"+queue.length+" режимов. Новая съёмка не потребовалась.");
           }catch{if(mounted.current)setPlanNotice("Подтверждено "+completed+"/"+queue.length+" режимов. Готовые стадии и исходные клипы сохранены; новой съёмки не было.");}
           finally{editorTrial.current=null;window.dispatchEvent(new Event("multicam-clips-changed"));window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));}
           return;
         }
       }
     }
     // If no accessible imported archive can advance the requested stage,
     // recover the most recent native MP4 before requesting a new recording.
     // The user explicitly authorizes this continuation; no camera opens.
     if(recordTrial&&fullPipeline&&eligibleDiagnosticEditorClip(latest)){
       const savedMode=scopedModes.find(m=>m.recorded&&m.cameraId===latest.cameraId&&m.size===latest.width+"x"+latest.height&&m.fps===latest.fps);
       if(savedMode&&durableDiagnosticClip(history,latest.captureId!,savedMode,latest.savedBytes)&&
         !completedDiagnosticPipeline(latest,readDiagnosticEditorObservations(),readDiagnosticExportObservations(),requireThreePositions)){
         const allowed=()=>selectionCurrent()&&!planStop.current&&lease?.isCurrent()===true;
         if(!allowed()||!window.confirm(requireThreePositions?"Проверить начало, середину и конец сохранённого MP4 и нового короткого WebM без повторной съёмки?":"Предыдущая видеопроба уже сохранена, но редактор или экспорт ещё не подтверждены. Продолжить проверку этого MP4 без новой съёмки?"))return;
         if(!allowed())return;
         const controller=new AbortController();editorTrial.current=controller;
         const timer=window.setTimeout(()=>controller.abort(),75000);
         try{
           await finishDiagnosticPipeline(latest,controller,allowed,requireThreePositions);
            if(mounted.current)setPlanModes(readModes(history,selection.camera));
           if(mounted.current)setPlanNotice(requireThreePositions&&!completedDiagnosticPipeline(latest,readDiagnosticEditorObservations(),readDiagnosticExportObservations(),true)?"Первый кадр подтверждён, но не все три позиции. Исходная запись сохранена, повтор автоматически не запускается.":"Предыдущая сохранённая запись прошла выбранный этап проверки. Можно продолжить со следующего режима.");
         }catch{if(mounted.current)setPlanNotice("Продолжение предыдущей цепочки не подтверждено. Новая съёмка не началась, исходный MP4 сохранён.");}
         finally{window.clearTimeout(timer);editorTrial.current=null;window.dispatchEvent(new Event("multicam-clips-changed"));window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));}
         return;
       }
     }
     // An explicit saved-only continuation never falls through to camera
     // permission requests, mode changes or new diagnostic recordings.
     if(savedOnly){
       if(mounted.current)setPlanNotice("Нет доступных незавершённых сохранённых записей для выбранного этапа. Новая съёмка не запускалась.");
       return;
     }
     const pendingModes=pendingAuditPipelineModes(scopedModes,fullPipeline&&recordTrial,requireThreePositions).filter(validDiagnosticMode);
     const candidate=requestedMode?selectAuditPipelineMode(recordTrial?pendingModes:modes,requestedMode):pendingModes[0];
     if(!candidate||!validDiagnosticMode(candidate)){setPlanNotice(requestedMode?"Выбранный режим больше недоступен. Настройки не изменены.":"Нет следующего доступного режима для выбранного этапа. Полная диагностика ещё может быть незавершена.");return;}
     if(recordTrial){
       if(!selectionCurrent()||!lease?.isCurrent())return;
       const limit=Math.min(8,Math.max(1,requestedCount));
       const pipelineLimit=fullPipeline?Math.min(3,limit):limit;
       const pending=pendingModes.slice(0,pipelineLimit);
       if(!pending.length){setPlanNotice("Нет допустимых незавершённых режимов для штатного кодировщика.");return;}
       if(!window.confirm(fullPipeline?(requireThreePositions?"Проверить три позиции каждого файла. ":"")+"Проверить до "+pending.length+" режимов последовательно: короткий MP4 без звука, медиатека и WebM-экспорт до 2 секунд для каждого. Если режим уже записан, но выбранный этап не подтверждён и прежняя запись недоступна для продолжения, будет создана новая короткая видеопроба. Оригиналы и результаты сохранятся отдельно. Можно остановить после любой стадии.":"Записать до "+pending.length+" диагностических MP4 примерно по 4 секунды без звука? Файлы сохраняются как обычные записи. Можно остановить последовательность; при выходе из камеры новые пробы не начнутся."))return;
       const permissions=await bridge.requestPermissions({permissions:["camera"]});
       if(permissions["camera"]!=="granted")throw Error("Нет разрешения на камеру");
       // Permission UI may briefly hide the Activity. Do not implicitly
       // resume after a hide/unmount; user can explicitly continue later.
       const canContinue=()=>mounted.current&&!document.hidden&&!planStop.current&&lease.isCurrent();
       if(!canContinue()||!selectionCurrent())return;
       let recorded=0,completedPipelines=0;
       let observedHistory=history;
       for(const trial of pending){
         if(!canContinue())break;
         const safety=await checkDiagnosticSafety(pending.length>3||fullPipeline);
         if(!canContinue())break;
         if(!safety.proceed){setPlanNotice(safety.reason);return;}
         if(recorded>0&&[safety.thermal,safety.battery,safety.storage].includes("unknown")){
           setPlanNotice("Подтверждено "+recorded+" видеопроб. Остальные отложены: часть показателей ресурсов неизвестна.");return;
         }
         // Device availability can change during the previous recording.
         const available=pendingAuditPipelineModes(readModes(observedHistory,trial.cameraId),fullPipeline,requireThreePositions)
           .some(m=>m.cameraId===trial.cameraId&&m.size===trial.size&&m.fps===trial.fps);
         if(!available){setPlanNotice("Состав доступных режимов изменился. Продолжите диагностику вручную.");return;}
         const current=await bridge.status();
         if(!canContinue()||discoveryPending.current||nativeDiagnosticAvailability(current.state)!=="free"||current.captureServiceActive!==false)return;
         const requested={camera:trial.cameraId,resolution:trial.size,fps:trial.fps};
         if(!nativeCaptureSelectionIsCurrent(requested,requested,latestProfiles.current,true)){setPlanNotice("Камера или режим изменились. Последовательность остановлена без новой записи.");return;}
         const [width=0,height=0]=trial.size.split("x").map(Number);
         const previousId=current.captureId??0;
         if(!Number.isSafeInteger(previousId)||previousId<0)return;
         setPlanNotice("Видеопроба "+(recorded+1)+"/"+pending.length+": "+trial.size+" / "+trial.fps+" FPS");
         const response=await bridge.start({cameraId:trial.cameraId,width,height,fps:trial.fps,audio:false,diagnosticClip:true});
         let finalized:Status=response;
         const waitController=new AbortController();editorTrial.current=waitController;
         const outcome=await (async()=>{
           try{
             return await waitForDiagnosticClip({previousId,mode:trial,initial:response,
               status:()=>bridge.status(),history:async()=>{const journal=await bridge.auditHistory();if(!waitController.signal.aborted&&canContinue())observedHistory=journal;return journal;},
               sleep:()=>new Promise<void>(resolve=>window.setTimeout(resolve,1000)),
               now:()=>performance.now(),continue:canContinue,signal:waitController.signal,onStatus:x=>{finalized=x;if(mounted.current)setStatus(x);}});
           }finally{waitController.abort();editorTrial.current=null;}
         })();
         if(!canContinue())break;
         if(outcome!=="recorded"){
           setPlanNotice("Последовательность остановлена: новая видеопроба не подтверждена. Сохранённые результаты не удалены.");return;
         }
         recorded++;
         setPlanModes(readModes(observedHistory,trial.cameraId));
         window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
         if(fullPipeline){
           const controller=new AbortController();editorTrial.current=controller;
           const timer=window.setTimeout(()=>controller.abort(),75000);
           try{
             await finishDiagnosticPipeline(finalized,controller,canContinue,requireThreePositions);
             if(requireThreePositions&&!completedDiagnosticPipeline(finalized,readDiagnosticEditorObservations(),readDiagnosticExportObservations(),true)){
               if(mounted.current){setPlanModes(readModes(observedHistory,trial.cameraId));setEditorTrialNotice("Не все три позиции подтверждены. Записи сохранены, дальнейшие пробы остановлены.");}
               return;
             }
             completedPipelines++;
              if(mounted.current)setPlanModes(readModes(observedHistory,trial.cameraId));
             if(mounted.current)setEditorTrialNotice("Подтверждено цепочек: "+completedPipelines+"/"+pending.length+". Проверка всех кадров и Downloads не выполнена.");
           }catch{if(mounted.current)setEditorTrialNotice("Запись сохранена, последующие этапы не подтверждены. Продолжите проверку сохранённой записи без повторной съёмки.");return;}
           finally{window.clearTimeout(timer);editorTrial.current=null;window.dispatchEvent(new Event("multicam-clips-changed"));window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));}
         }
       }
       if(mounted.current)setPlanNotice("В этой последовательности подтверждено "+recorded+" видеопроб"+(fullPipeline?", цепочек редактора и экспорта: "+completedPipelines:"")+". Остальные можно продолжить позже.");
       return;
     }
     if(!selectionCurrent()||planStop.current||discoveryPending.current)return;
     const exact={camera:candidate.cameraId,resolution:candidate.size,fps:candidate.fps};
     if(!nativeCaptureSelectionIsCurrent(exact,exact,latestProfiles.current,true)){setPlanNotice("Выбранный режим больше недоступен. Настройки не изменены.");return;}
     setCamera(candidate.cameraId);setResolution(candidate.size);setFps(candidate.fps);
     setPlanNotice("Подготовлен режим "+candidate.size+" / "+candidate.fps+" FPS. Запись начнётся только после вашего нажатия.");
   }catch{if(mounted.current)setPlanNotice(recordTrial?"Видеопроба не подтверждена. Проверьте состояние записи перед повтором.":"Сохранённый план временно недоступен. Настройки записи не изменены.");}
   finally{lease?.release();planRequest.current=false;if(mounted.current)setPlanBusy(false);}
 };
 const canRestoreMode=!!mode.size && (mode.size!==resolution||mode.fps!==fps);
 const applyCompatibleMode=()=>{
   if(busy||planRequest.current||nativeRecorderOwnsCamera(status?.state??""))return;
   setResolution(mode.size);
   setFps(mode.fps);
 };
 const ensureCurrentCaptureSelection=(requested:{camera:string;resolution:string;fps:number},recording:boolean)=>{
   if(!mounted.current||document.hidden||discoveryPending.current||planRequest.current||diagnosticCaptureGate.activeOperation()!==null||
      !nativeCaptureSelectionIsCurrent(requested,currentSelection.current,latestProfiles.current,recording))
     throw Error("Камера или настройки изменились. Повторите действие после проверки выбранного режима.");
 };
 const openPreview=async()=>{
  if(busy || planRequest.current || diagnosticCaptureGate.activeOperation()!==null || !camera || !current)return;
  const requested={...currentSelection.current};
  setBusy(true);setError("");
  try{
   const permission=await bridge.requestPermissions({permissions:["camera"]});
   if(permission["camera"]!=="granted")throw Error("Предоставьте доступ к камере Android");
   ensureCurrentCaptureSelection(requested,false);
   setStatus(await bridge.startPreview({cameraId:requested.camera}));
  }catch(e){setError(String(e));}finally{setBusy(false);}
 };
 const start=async()=>{
  if(busy||planRequest.current||diagnosticCaptureGate.activeOperation()!==null||!current)return;const requested={...currentSelection.current};
  if(!nativeRecorderModeAllowed(requested.resolution,requested.fps)){setError("Режим заявлен камерой, но недоступен текущему нативному рекордеру.");return;}
  setBusy(true);setError("");
  try{
   const result=await bridge.requestPermissions({permissions:audio?["camera","microphone"]:["camera"]});
   if(result["camera"]!=="granted")
    throw Error("Android не предоставил разрешение на камеру.");
   // Microphone denial must not block a genuine Camera2 video-only recording.
   // Require an explicit choice; never silently imply a soundtrack exists.
   const recordAudio=audio && result["microphone"]==="granted";
   if(audio&&!recordAudio){
     if(!window.confirm("Микрофон недоступен. Записать настоящее видео без звука?"))return;
     // Consent for this silent recording does not change the saved audio preference.
   }
   if(!window.confirm("Запустить отдельную нативную запись Camera2? Обычный предпросмотр WebView должен быть закрыт. Запись продолжается при пересоздании интерфейса, но не гарантирована при гибели процесса Android."))return;
   ensureCurrentCaptureSelection(requested,true);
   if(directEnabled){
     // The capture state gate will hide this Activity-owned TextureView
     // during MediaRecorder recording. Preserve the user's selected direct
     // preview preference so it returns on the next valid preview session.
     await bridge.setDirectPreview({ownerId:directLease.current,visible:false}).catch(()=>undefined);
   }
   ensureCurrentCaptureSelection(requested,true);
   const [width = 0,height = 0]=requested.resolution.split("x").map(Number);
   // The live snapshot was revalidated above against the latest profiles,
   // including exact size and FPS. Do not consult a stale render closure.
   if(encoderSupport==="unsupported")throw Error("H.264-кодировщик не объявляет поддержку выбранного разрешения/FPS.");
   setStatus(await bridge.start({cameraId:requested.camera,width,height,fps:requested.fps,audio:recordAudio}));
  }catch(e){setError(String(e));}
  finally{setBusy(false);}
 };
 const stop=async()=>{planStop.current=true;setBusy(true);try{setStatus(await bridge.stop());}catch(e){setError(String(e));}finally{setBusy(false);}};
 const testEditorImport=async(fullPipeline=false)=>{
   if(busy||planRequest.current||editorTrial.current||!mounted.current||document.hidden||!status||!eligibleDiagnosticEditorClip(status))return;
   if(fullPipeline&&!window.confirm("Продолжить сохранённую цепочку MP4 и WebM? Пригодные файлы будут использованы повторно. Новый экспорт создаётся только при отсутствии подходящего. Новая запись не начнётся."))return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");
   if(!lease)return;
   const controller=new AbortController();
   editorTrial.current=controller;setBusy(true);setEditorTrialNotice("Читаем сохранённый MP4…");
   const timer=window.setTimeout(()=>controller.abort(),fullPipeline?75000:30000);
   try{
     const allowed=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
     if(!allowed()||!safety.proceed)throw Error("Ресурсы диагностики недоступны");
     const current=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!allowed()||!eligibleDiagnosticEditorClip(current)||current.captureId!==status.captureId||current.cameraId!==status.cameraId||current.width!==status.width||current.height!==status.height||current.fps!==status.fps||current.savedBytes!==status.savedBytes)throw Error("Сохранённый MP4 изменился или ресурсы недоступны");
     if(fullPipeline){
       const journal=await awaitEditorExportStep(bridge.auditHistory(),8000,controller.signal,"Журнал исходной записи не получен");
       if(!allowed()||!durableDiagnosticClip(journal,current.captureId!,{cameraId:current.cameraId!,size:current.width+"x"+current.height,fps:current.fps!,recorded:true},current.savedBytes))throw Error("Исходная запись не подтверждена");
       await finishDiagnosticPipeline(current,controller,allowed);
       if(mounted.current)setEditorTrialNotice("Сохранённая запись, медиатека и короткий WebM-экспорт подтверждены по выборочным кадрам.");
       return;
     }
     const {importDiagnosticEditorClip}=await import("@/lib/native-diagnostic-editor");
     const result=await importDiagnosticEditorClip(current,controller.signal);
     if(allowed())setEditorTrialNotice("Клип в медиатеке редактора, первый кадр декодирован ("+result.decodedWidth+"×"+result.decodedHeight+"). "+(result.verifiedSeekFrames===2?"Начало, середина и конец прочитаны. ":"")+"Экспорт ещё не проверен.");
   }catch{if(mounted.current)setEditorTrialNotice("Проверка редактора не подтверждена. Исходный MP4 сохранён; проверьте медиатеку перед повтором.");}
   finally{
     window.clearTimeout(timer);
     editorTrial.current=null;lease.release();
     window.dispatchEvent(new Event("multicam-clips-changed"));
     window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
     if(mounted.current)setBusy(false);
   }
 };
 const testDiagnosticExport=async()=>{
   if(busy||planRequest.current||editorTrial.current||status?.captureServiceActive!==false)return;
   const candidate=diagnosticExportCandidate(status.captureId,true);
   if(!candidate||!window.confirm((candidate.durationSeconds===null?"Прочитать длительность сохранённого MP4 и продолжить без новой съёмки? ":"")+"Выполнить короткий реальный рендер WebM (до 2 секунд) из проверенного клипа? Результат сохранится отдельным видео в медиатеке. Исходник не изменится."))return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");
   if(!lease)return;
   const controller=new AbortController();
   editorTrial.current=controller;setBusy(true);setEditorTrialNotice("Подготовка экспорта…");
   const timer=window.setTimeout(()=>controller.abort(),candidate.durationSeconds===null?75000:45000);
   try{
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
     if(controller.signal.aborted||!mounted.current||document.hidden||!lease.isCurrent()||!safety.proceed)throw Error("Экспорт отложен: недостаточно ресурсов или приложение скрыто");
     const current=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(controller.signal.aborted||!mounted.current||document.hidden||!lease.isCurrent()||current.captureServiceActive!==false||current.state!=="saved"||current.diagnosticClip!==true||
       current.captureId!==candidate.captureId||current.cameraId!==candidate.cameraId||current.width!==candidate.width||current.height!==candidate.height||current.fps!==candidate.fps||current.savedBytes!==candidate.bytes)throw Error("Камера занята или запись изменилась");
     let editor=candidate;
     if(candidate.durationSeconds===null){
       const history=await awaitEditorExportStep(bridge.auditHistory(),8000,controller.signal,"Журнал исходной записи не получен");
       const mode={cameraId:candidate.cameraId,size:candidate.width+"x"+candidate.height,fps:candidate.fps,recorded:true};
       if(!durableDiagnosticClip(history,candidate.captureId,mode,candidate.bytes)||controller.signal.aborted||!mounted.current||document.hidden||!lease.isCurrent())throw Error("Исходная запись не подтверждена");
       const {refreshArchivedDiagnosticEditor}=await import("@/lib/native-diagnostic-editor");
       if(mounted.current)setEditorTrialNotice("Восстанавливаем длительность сохранённого MP4…");
       editor=await refreshArchivedDiagnosticEditor(candidate,controller.signal,undefined,false);
       const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
       if(controller.signal.aborted||!mounted.current||document.hidden||!lease.isCurrent()||!eligibleDiagnosticEditorClip(latest)||latest.captureId!==candidate.captureId||latest.savedBytes!==candidate.bytes)throw Error("Исходная запись изменилась");
     }
     const {runDiagnosticExport}=await import("@/lib/native-diagnostic-export");
     await runDiagnosticExport(editor,controller.signal,n=>{if(mounted.current)setEditorTrialNotice("Проверка экспорта: "+n+"%");});
     if(mounted.current)setEditorTrialNotice("WebM отрендерен, сохранён в медиатеке и первый кадр прочитан. Публикация в Downloads и полная проверка всех кадров не подтверждены.");
   }catch{if(mounted.current)setEditorTrialNotice("Экспорт не подтверждён. Исходный MP4 не изменён.");}
   finally{
     window.clearTimeout(timer);editorTrial.current=null;lease.release();
     window.dispatchEvent(new Event("multicam-clips-changed"));
     window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
     if(mounted.current)setBusy(false);
   }
 };
 const publishDiagnosticWebm=async(requestedId?:string)=>{
   if(busy||planRequest.current||editorTrial.current||status?.captureServiceActive!==false||!mounted.current||document.hidden)return;
   // Acquire before importing/reading so two rapid taps cannot start two
   // competing public transfers. Only this action owns the lease.
   const lease=diagnosticCaptureGate.acquire("mode-scan");if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const active=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
   let completed=0,total=0,files:string[]=[];
   try{
     const {selectedDiagnosticDownload,availableDiagnosticDownloadBatch,matchesDiagnosticDownloadClip,publishDiagnosticDownload}=await import("@/lib/native-diagnostic-download");
     if(!active())return;
     const rows=readDiagnosticExportObservations();
     const row=requestedId===undefined?null:selectedDiagnosticDownload(rows,requestedId);
     let queue:typeof rows;
     if(requestedId===undefined){
       const {readOptionalPersistedClip}=await import("@/lib/clip-persistence");
       const scanTimer=window.setTimeout(()=>controller.abort(),45000);
       try{
         queue=await availableDiagnosticDownloadBatch(rows,async candidate=>{
           if(!candidate.outputClipId)return false;
           const clip=await awaitEditorExportStep(readOptionalPersistedClip(candidate.outputClipId),13500,controller.signal,"Сохранённый WebM не загрузился");
           return clip!==null&&matchesDiagnosticDownloadClip(clip,candidate);
         },active);
       }finally{window.clearTimeout(scanTimer);}
     }else queue=row?[row]:[];
     if(!active())return;
     total=queue.length;
     if(!total){setEditorTrialNotice(requestedId===undefined?"Нет доступных новых режимов для публикации в Downloads.":"Выбранный экспорт больше недоступен. Выберите другой файл.");return;}
     const description=queue.map(x=>"CAM "+x.cameraId+" · "+x.width+"×"+x.height+" · "+x.fps+" FPS").join("\n");
     if(!window.confirm("Сохранить "+total+" WebM в Downloads?\n"+description+"\nФайлы будут доступны другим приложениям. Исходники не изменятся. Можно остановить передачу; уже опубликованные файлы останутся."))return;
     if(!active())return;
     for(const planned of queue){
       const timer=window.setTimeout(()=>controller.abort(),90000);
       try{
         if(!active())throw Error("Передача отменена");
         const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
         const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
         if(!active()||!safety.proceed||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Сохранение отложено");
         const fresh=selectedDiagnosticDownload(readDiagnosticExportObservations(),planned.outputClipId??"");
         if(!fresh||!sameDiagnosticExportFile(fresh,planned))throw Error("Выбранный экспорт изменился");
         if(requestedId===undefined&&fresh.downloadsVerifiedAt){completed++;continue;}
         setEditorTrialNotice("Сохранение WebM "+(completed+1)+"/"+total+" в Downloads…");
         const result=await publishDiagnosticDownload(fresh,controller.signal);
         files.push(result.filename);
         if(!result.journalSaved)throw Error("Файл опубликован, но история диагностики не обновлена. Проверьте Downloads перед повтором.");
         completed++;
         window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
       }finally{window.clearTimeout(timer);}
     }
     if(mounted.current)setEditorTrialNotice("Downloads/MULTI-CAM POV: подтверждено "+completed+"/"+total+" файлов. Android подтвердил размер и совпадение байтов."+(files.length?" "+files.join("; "):""));
   }catch(e){if(mounted.current)setEditorTrialNotice("Подтверждено "+completed+"/"+total+" файлов. "+(files.length?"Опубликованы: "+files.join("; ")+". ":"")+"Клипы в медиатеке сохранены. "+(e instanceof Error?e.message:"Проверьте Downloads перед повтором.")+" Перед повтором проверьте папку Downloads.");}
   finally{editorTrial.current=null;lease.release();window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));if(mounted.current)setBusy(false);}
 };
 // Explicit file selection can refer to legacy WebM without a measured
 // duration. Restore only the original linked source and the chosen output.
 const selectedWebmSource=async(row:ReturnType<typeof readDiagnosticExportObservations>[number],signal:AbortSignal,active:()=>boolean)=>{
   if(!active())throw Error("Диагностика остановлена");
   const history=await awaitEditorExportStep(bridge.auditHistory(),8000,signal,"Журнал исходной записи не получен");
   let source=savedDiagnosticExportSource(history,row,readDiagnosticEditorObservations());
   if(!active()||!source)throw Error("Исходная запись не подтверждена");
   const check=async()=>{
     if(!active())throw Error("Диагностика остановлена");
     const latest=await awaitEditorExportStep(bridge.status(),8000,signal,"Состояние Android не подтверждено");
     if(!active()||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Диагностика отложена");
   };
   if(source.durationSeconds===null){
     const {refreshArchivedDiagnosticEditor}=await import("@/lib/native-diagnostic-editor");
     if(!active())throw Error("Диагностика остановлена");
     source=await refreshArchivedDiagnosticEditor(source,signal,undefined,false);
     await check();
   }
   return source;
 };
 const recoverSelectedWebm=async(row:ReturnType<typeof readDiagnosticExportObservations>[number],signal:AbortSignal,active:()=>boolean,three:boolean)=>{
   if(row.durationSeconds!==null)return row;
   const source=await selectedWebmSource(row,signal,active);
   const {recoverDiagnosticExportDuration}=await import("@/lib/native-diagnostic-export");
   if(!active())throw Error("Диагностика остановлена");
   const recovered=await recoverDiagnosticExportDuration(row,source,signal,three);
   const latest=await awaitEditorExportStep(bridge.status(),8000,signal,"Состояние Android не подтверждено");
   if(!active()||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Диагностика отложена");
   return recovered;
 };
 const recheckDiagnosticWebm=async(requestedId:string)=>{
   if(busy||planRequest.current||editorTrial.current||status?.captureServiceActive!==false||!mounted.current||document.hidden)return;
   const matches=readDiagnosticExportObservations().filter(x=>x.outputClipId===requestedId);
   const row=matches.length===1?matches[0]:undefined;
   if(!row||!requestedId)return;
   if(!window.confirm("Проверить начало, середину и конец выбранного WebM без новой съёмки, рендеринга или сохранения в Downloads?"+(row.durationSeconds===null?" Неизвестная длительность восстанавливается из сохранённых файлов.":"")))return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");
   if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const timer=window.setTimeout(()=>controller.abort(),row.durationSeconds===null?90000:25000);
   const allowed=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
   try{
     setEditorTrialNotice("Читаем три позиции сохранённого WebM…");
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
     const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!mounted.current||document.hidden||controller.signal.aborted||!lease.isCurrent()||!safety.proceed||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Проверка отложена");
     const {refreshDiagnosticExportSampling}=await import("@/lib/native-diagnostic-export");
     if(!mounted.current||document.hidden||controller.signal.aborted||!lease.isCurrent())return;
     if(row.durationSeconds===null)await recoverSelectedWebm(row,controller.signal,allowed,true);
     else await refreshDiagnosticExportSampling(row,controller.signal);
     if(allowed())setEditorTrialNotice("Три позиции сохранённого WebM подтверждены. Новая запись или экспорт не создавались.");
     window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
   }catch{if(mounted.current)setEditorTrialNotice("Три позиции WebM не подтверждены. Исходные файлы и прежние результаты не изменены.");}
   finally{window.clearTimeout(timer);editorTrial.current=null;lease.release();if(mounted.current)setBusy(false);}
 };
 const decodeAllDiagnosticFrames=async()=>{
   if(busy||planRequest.current||editorTrial.current||!status||!eligibleDiagnosticEditorClip(status)||!mounted.current||document.hidden)return;
   const requested=status;
   if(!window.confirm("Декодировать все видеосэмплы последнего короткого диагностического MP4 через Android? Новая съёмка и изменение файлов не требуются."))return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");
   if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const timer=window.setTimeout(()=>controller.abort(),45000);
   try{
     setEditorTrialNotice("Android декодирует короткий MP4…");
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
     const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!mounted.current||document.hidden||controller.signal.aborted||!lease.isCurrent()||!safety.proceed||
        !eligibleDiagnosticEditorClip(latest)||latest.captureId!==requested.captureId||latest.savedBytes!==requested.savedBytes)
       throw Error("Проверка отложена");
     const history=await awaitEditorExportStep(bridge.auditHistory(),8000,controller.signal,"Журнал исходной записи не получен");
     if(!mounted.current||document.hidden||controller.signal.aborted||!lease.isCurrent())throw Error("Диагностика остановлена");
     const proof=await runDiagnosticFrameDecode(latest,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));
     if(mounted.current){
       setFrameProofs(readDiagnosticFrameDecodeProofs());
       window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
       setEditorTrialNotice("Android декодировал "+proof.decoded+"/"+proof.submitted+" видеосэмплов до конца файла. Качество изображения, звук и WebM этим не подтверждены.");
     }
   }catch{if(mounted.current)setEditorTrialNotice("Декодирование всех кадров не подтверждено. Исходная запись и предыдущие результаты сохранены.");}
   finally{window.clearTimeout(timer);editorTrial.current=null;lease.release();if(mounted.current)setBusy(false);}
 };
 const decodeAllWebmFrames=async(requestedId:string)=>{
   if(busy||planRequest.current||editorTrial.current||status?.captureServiceActive!==false||!mounted.current||document.hidden)return;
   const matches=readDiagnosticExportObservations().filter(x=>x.outputClipId===requestedId);
   const row=matches.length===1?matches[0]:undefined;
   if(!row||!requestedId||!window.confirm("Декодировать все видеосэмплы выбранного WebM через Android? Публичная копия не создаётся."+(row.durationSeconds===null?" Неизвестная длительность восстанавливается из сохранённых файлов.":"")))return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const timer=window.setTimeout(()=>controller.abort(),90000);
   try{
     setEditorTrialNotice("Проверяем сохранённый WebM через Android…");
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");
     const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!mounted.current||document.hidden||controller.signal.aborted||!lease.isCurrent()||!safety.proceed||
       latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Диагностика отложена");
     const allowed=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
     const source=row.durationSeconds===null?await selectedWebmSource(row,controller.signal,allowed):undefined;
     let output=row;
     if(source){
       const {recoverDiagnosticExportDuration}=await import("@/lib/native-diagnostic-export");
       try{output=await recoverDiagnosticExportDuration(row,source,controller.signal,false);}
       catch(error){if(!allowed()||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,row)))throw error;}
       const current=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
       if(!allowed()||current.captureServiceActive!==false||nativeDiagnosticAvailability(current.state)!=="free")throw Error("Диагностика отложена");
     }
     const {runDiagnosticWebmDecode}=await import("@/lib/native-diagnostic-webm-decode");
     if(!allowed())throw Error("Диагностика остановлена");
     const proof=await runDiagnosticWebmDecode(output,controller.signal,undefined,source);
     if(mounted.current)setEditorTrialNotice("Android декодировал все "+proof.frames+" видеосэмплов WebM. Качество изображения и звук не оценивались.");
     window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
   }catch{if(mounted.current)setEditorTrialNotice("Полное декодирование WebM не подтверждено. Исходный файл сохранён.");}
   finally{window.clearTimeout(timer);editorTrial.current=null;lease.release();if(mounted.current)setBusy(false);}
 };
 const completeSavedMp4=async(mode?:AuditPipelineMode,sampleOnly=false)=>{
   if(busy||planRequest.current||editorTrial.current||!mounted.current||document.hidden)return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const active=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
   const check=async()=>{
     if(!active())throw Error("Диагностика остановлена");
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!active()||!safety.proceed||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Диагностика отложена");
     return latest;
   };
   let completed=0,total=0;
   try{
     await check();
     const [passport,history]=await awaitEditorExportStep(Promise.all([cameraAudit.getPassport(),bridge.auditHistory()]),13500,controller.signal,"Сохранённый план диагностики не загрузился");
     if(!active())return;
     const checkpoint=passport.audit;
     if(!checkpoint)throw Error("План диагностики недоступен");
     const readModes=()=>auditPipelineModes(checkpoint,history,initialAuditRecordingModes(checkpoint,history,latestProfiles.current,mode?.cameraId??currentSelection.current.camera),readDiagnosticEditorObservations(),readDiagnosticExportObservations(),{mp4:readDiagnosticFrameDecodeProofs(),webm:readDiagnosticWebmDecodeProofs()});
     const modes=readModes(),exact=mode?selectAuditPipelineMode(modes,mode):null;
     if(mode&&!exact)throw Error("Режим больше недоступен");
     const readCandidates=(scope:readonly AuditPipelineMode[])=>sampleOnly
       ?archivedMp4SamplingCandidates(checkpoint,history,scope,readDiagnosticEditorObservations())
       :archivedMp4DecodeCandidates(checkpoint,history,scope,readDiagnosticEditorObservations(),readDiagnosticFrameDecodeProofs());
     const candidates=readCandidates(exact?[exact]:modes);
     const sourceStatus=await check();
     const nativeMatches=(latest:Status,row:typeof candidates[number])=>eligibleDiagnosticEditorClip(latest)&&latest.captureId===row.captureId&&latest.savedBytes===row.bytes&&latest.cameraId===row.cameraId&&latest.width===row.width&&latest.height===row.height&&latest.fps===row.fps;
     const scanTimer=window.setTimeout(()=>controller.abort(),45000);
     let queue:typeof candidates;
     try{
       const [{readOptionalPersistedClip},{matchesImportedDiagnosticClip}]=await Promise.all([
         import("@/lib/clip-persistence"),import("@/lib/native-diagnostic-export")]);
       queue=await availableDistinctSavedDiagnosticModes(candidates,x=>x,mode?1:3,async row=>{
         if(!sampleOnly&&nativeMatches(sourceStatus,row))return true;
         const clip=await awaitEditorExportStep(readOptionalPersistedClip("native-diagnostic-"+row.captureId),13500,controller.signal,"Архивный MP4 не загрузился");
         return clip!==null&&matchesImportedDiagnosticClip(clip,row);
       },active);
     }finally{window.clearTimeout(scanTimer);}
     // Retained editor originals keep their priority. Fill any unused
     // batch slot with the exact latest native recording, even if the
     // editor stage has never been imported or its copy is unavailable.
     const nativeMode=eligibleDiagnosticEditorClip(sourceStatus)?pendingNativeMp4Mode(history,exact?[exact]:modes,sourceStatus,sampleOnly):null;
     const nativeWork=nativeMode&&queue.length<(mode?1:3)&&!queue.some(x=>x.cameraId===nativeMode.cameraId&&x.width+"x"+x.height===nativeMode.size&&x.fps===nativeMode.fps)?nativeMode:null;
     total=queue.length+(nativeWork?1:0);
     if(!total){setEditorTrialNotice("Нет незавершённых доступных MP4. Уже подтверждённые режимы не повторяются.");return;}
     const descriptions=queue.map(x=>"CAM "+x.cameraId+" · "+x.width+"×"+x.height+" · "+x.fps+" FPS");
     if(nativeWork)descriptions.push("CAM "+nativeWork.cameraId+" · "+nativeWork.size+" · "+nativeWork.fps+" FPS · сохранённый Android MP4");
     if(!window.confirm((sampleOnly?"Проверить начало, середину и конец ":"Декодировать все видеосэмплы ")+total+" сохранённых MP4?\n"+descriptions.join("\n")+"\nБез новой съёмки, экспорта WebM или публичной копии."+(sampleOnly&&nativeWork?" Сохранённый Android MP4 будет импортирован в медиатеку для проверки.":"")))return;
     for(const planned of queue){
       const timer=window.setTimeout(()=>controller.abort(),sampleOnly?45000:90000);
       try{
         const latest=await check();
         const requested={cameraId:planned.cameraId,size:planned.width+"x"+planned.height,fps:planned.fps};
         const exact=selectAuditPipelineMode(readModes(),requested);
         if(!exact)throw Error("Выбранный режим изменился");
         const confirmed=()=>sampleOnly
           ?selectAuditPipelineMode(readModes(),requested)?.editorThreePositions===true
           :archivedMp4ModeConfirmed(checkpoint,history,exact,readDiagnosticFrameDecodeProofs());
         if(confirmed()){completed++;continue;}
         const row=readCandidates([exact]).find(x=>x.captureId===planned.captureId&&x.checkedAt===planned.checkedAt&&x.bytes===planned.bytes&&x.durationSeconds===planned.durationSeconds&&x.decodedWidth===planned.decodedWidth&&x.decodedHeight===planned.decodedHeight);
         if(!row)throw Error("Сохранённый MP4 изменился");
         if(mounted.current)setEditorTrialNotice((sampleOnly?"Три позиции MP4 ":"Полное декодирование MP4 ")+(completed+1)+"/"+total+"…");
         if(sampleOnly){
           const {refreshArchivedDiagnosticEditor}=await import("@/lib/native-diagnostic-editor");
           if(!active())throw Error("Диагностика остановлена");
           await refreshArchivedDiagnosticEditor(row,controller.signal);
         }else if(nativeMatches(latest,row))await runDiagnosticFrameDecode(latest,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));
         else{
           const {decodeArchivedDiagnosticMp4}=await import("@/lib/native-diagnostic-archived-decode");
           if(!active())throw Error("Диагностика остановлена");
           await decodeArchivedDiagnosticMp4(row,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));
         }
         if(!active()||!confirmed())throw Error("Выбранная стадия MP4 не подтверждена");
         completed++;
         if(mounted.current){setFrameProofs(readDiagnosticFrameDecodeProofs());setPlanModes(readModes());}
         window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
       }finally{window.clearTimeout(timer);}
     }
     if(nativeWork){
       const timer=window.setTimeout(()=>controller.abort(),90000);
       try{
         const latest=await check();
         const selected=selectAuditPipelineMode(readModes(),nativeWork);
         if(!selected)throw Error("Выбранный режим изменился");
         const confirmed=()=>sampleOnly
           ?selectAuditPipelineMode(readModes(),nativeWork)?.editorThreePositions===true
           :archivedMp4ModeConfirmed(checkpoint,history,nativeWork,readDiagnosticFrameDecodeProofs());
         if(!confirmed()){
           if(!active()||!eligibleDiagnosticEditorClip(latest)||latest.captureId!==sourceStatus.captureId||
              latest.savedBytes!==sourceStatus.savedBytes||!pendingNativeMp4Mode(history,[selected],latest,sampleOnly))
             throw Error("Сохранённый Android MP4 изменился");
           if(mounted.current)setEditorTrialNotice("Проверяем сохранённый Android MP4 "+(completed+1)+"/"+total+"…");
           if(sampleOnly){
             const {importDiagnosticEditorClip}=await import("@/lib/native-diagnostic-editor");
             if(!active())throw Error("Диагностика остановлена");
             await importDiagnosticEditorClip(latest,controller.signal);
             window.dispatchEvent(new Event("multicam-clips-changed"));
           }else await runDiagnosticFrameDecode(latest,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));
           if(!active()||!confirmed())throw Error("Выбранная стадия MP4 не подтверждена");
         }
         completed++;
         if(mounted.current){setFrameProofs(readDiagnosticFrameDecodeProofs());setPlanModes(readModes());}
         window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
       }finally{window.clearTimeout(timer);}
     }
     if(mounted.current)setEditorTrialNotice((sampleOnly?"Три позиции MP4 подтверждены: ":"Полный проход MP4 подтверждён: ")+completed+"/"+total+" режимов. Новая съёмка и экспорт не запускались.");
   }catch{if(mounted.current)setEditorTrialNotice((sampleOnly?"Три позиции MP4: ":"Полный проход MP4: ")+completed+"/"+total+" режимов. Готовые результаты сохранены; новой съёмки не было.");}
   finally{editorTrial.current=null;lease.release();window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));if(mounted.current)setBusy(false);}
 };
 const completeSavedFullDecode=async(mode?:AuditPipelineMode,webmOnly=false,sampleOnly=false)=>{
   if(busy||planRequest.current||editorTrial.current||!mounted.current||document.hidden)return;
   const lease=diagnosticCaptureGate.acquire("mode-scan");if(!lease)return;
   const controller=new AbortController();editorTrial.current=controller;setBusy(true);
   const timer=window.setTimeout(()=>controller.abort(),180000);
   const active=()=>mounted.current&&!document.hidden&&!controller.signal.aborted&&lease.isCurrent();
   const check=async()=>{
     if(!active())throw Error("Диагностика остановлена");
     const safety=await awaitEditorExportStep(checkDiagnosticSafety(true),8000,controller.signal,"Ресурсы диагностики не подтверждены");const latest=await awaitEditorExportStep(bridge.status(),8000,controller.signal,"Состояние Android не подтверждено");
     if(!active()||!safety.proceed||latest.captureServiceActive!==false||nativeDiagnosticAvailability(latest.state)!=="free")throw Error("Диагностика отложена");
     return latest;
   };
   let completed=0,total=0;
   try{
     await check();
     const [passport,history]=await awaitEditorExportStep(Promise.all([cameraAudit.getPassport(),bridge.auditHistory()]),13500,controller.signal,"Сохранённый план диагностики не загрузился");
     if(!active())return;
     const readModes=()=>auditPipelineModes(passport.audit,history,initialAuditRecordingModes(passport.audit,history,latestProfiles.current,mode?.cameraId??currentSelection.current.camera),readDiagnosticEditorObservations(),readDiagnosticExportObservations(),{mp4:readDiagnosticFrameDecodeProofs(),webm:readDiagnosticWebmDecodeProofs()});
     const modes=readModes();
     const exact=mode?selectAuditPipelineMode(modes,mode):null;
     if(mode&&!exact)throw Error("Режим больше недоступен");
     const readPairs=(scope:readonly AuditPipelineMode[])=>fullDecodeCandidates(history,scope,readDiagnosticEditorObservations(),readDiagnosticExportObservations(),sampleOnly?[]:readDiagnosticFrameDecodeProofs(),sampleOnly?[]:readDiagnosticWebmDecodeProofs(),true,true);
     const scope=exact?[exact]:modes;
     const candidates=readPairs(scope);
     const unfinished=sampleOnly?unfinishedWebmSamplingCandidates(candidates,scope):unfinishedFullDecodeCandidates(candidates,webmOnly);
     const sourceStatus=await check();
     const [{readOptionalPersistedClip},{matchesImportedDiagnosticClip}]=await Promise.all([
       import("@/lib/clip-persistence"),import("@/lib/native-diagnostic-export")]);
     const read=(id:string)=>awaitEditorExportStep(readOptionalPersistedClip(id),13500,controller.signal,"Сохранённый файл не загрузился");
     const nativeMatches=(latest:Status,p:typeof candidates[number])=>eligibleDiagnosticEditorClip(latest)&&latest.captureId===p.editor.captureId&&latest.savedBytes===p.editor.bytes&&latest.cameraId===p.editor.cameraId&&latest.width===p.editor.width&&latest.height===p.editor.height&&latest.fps===p.editor.fps;
     const queue=await availableDistinctSavedDiagnosticModes(unfinished,p=>p.editor,mode?1:3,async p=>{
       if(p.editor.durationSeconds===null||(!sampleOnly&&!webmOnly&&!p.mp4Done&&!nativeMatches(sourceStatus,p))){
         const original=await read("native-diagnostic-"+p.editor.captureId);
         if(!original||!matchesImportedDiagnosticClip(original,p.editor))return false;
       }
       if(sampleOnly||!p.webmDone){
         if(!p.output.outputClipId)return false;
         const output=await read(p.output.outputClipId);
         if(!output||output.id!==p.output.outputClipId||output.mode!=="diagnostic-export"||output.profile!=="VP8"||output.blob.type!=="video/webm"||output.blob.size!==p.output.outputBytes)return false;
       }
       return true;
     },active);
     total=queue.length;
     if(!total){
       setEditorTrialNotice(unfinished.length?"Незавершённые сохранённые файлы недоступны. Новая съёмка не запускалась.":candidates.length?"Полные проходы выбранных стадий ранее подтверждены.":"Нет связанной сохранённой пары MP4 и WebM.");
       return;
     }
     const description=queue.map(p=>"CAM "+p.editor.cameraId+" · "+p.editor.width+"×"+p.editor.height+" · "+p.editor.fps+" FPS").join("\n");
     if(!window.confirm((sampleOnly?"Проверить начало, середину и конец сохранённых WebM":"Завершить полное декодирование сохранённых "+(webmOnly?"WebM":"MP4 и WebM"))+" ("+total+" режимов)?\n"+description+"\nПри необходимости длительность MP4 и WebM восстанавливается из сохранённых файлов. Новая съёмка, экспорт и публичное сохранение не запускаются. Уже подтверждённые стадии пропускаются. Можно остановить проверку."))return;
     if(!active())return;
     for(const planned of queue){
       let latest=await check();
       const selected=selectAuditPipelineMode(readModes(),{cameraId:planned.editor.cameraId,size:planned.editor.width+"x"+planned.editor.height,fps:planned.editor.fps});
       if(!selected)throw Error("Выбранный режим изменился");
       const current=readPairs([selected]);
       if(sampleOnly?selected.webmThreePositions:current.some(p=>p.webmDone&&(webmOnly||p.mp4Done))){completed++;continue;}
       // Consent was given for the exact saved pair, never substitute a
       // different capture or export after the user confirms the batch.
       const pair=current.find(p=>p.editor.captureId===planned.editor.captureId&&p.editor.checkedAt===planned.editor.checkedAt&&p.editor.bytes===planned.editor.bytes&&p.editor.durationSeconds===planned.editor.durationSeconds&&p.editor.decodedWidth===planned.editor.decodedWidth&&p.editor.decodedHeight===planned.editor.decodedHeight&&sameDiagnosticExportFile(p.output,planned.output));
       if(!pair)throw Error("Сохранённая пара изменилась");
       const prefix="Режим "+(completed+1)+"/"+total+": ";
       let editor=pair.editor,output=pair.output;
       if(editor.durationSeconds===null){
         if(mounted.current)setEditorTrialNotice(prefix+"восстанавливаем длительность MP4…");
         const {refreshArchivedDiagnosticEditor}=await import("@/lib/native-diagnostic-editor");
         if(!active())throw Error("Диагностика остановлена");
         editor=await refreshArchivedDiagnosticEditor(editor,controller.signal,undefined,false);
         latest=await check();
       }
       if(output.durationSeconds===null){
         if(mounted.current)setEditorTrialNotice(prefix+"восстанавливаем длительность WebM…");
         const {recoverDiagnosticExportDuration}=await import("@/lib/native-diagnostic-export");
         if(!active())throw Error("Диагностика остановлена");
         try{output=await recoverDiagnosticExportDuration(output,editor,controller.signal,sampleOnly);}
         catch(error){if(sampleOnly||!active()||!readDiagnosticExportObservations().some(x=>sameDiagnosticExportFile(x,output)))throw error;}
         latest=await check();
       }
       if(output.durationSeconds!==null&&!diagnosticExportDurationMatches(editor.durationSeconds,output.durationSeconds))throw Error("Длительность сохранённого WebM не соответствует исходнику");
       if(!sampleOnly&&!webmOnly&&!pair.mp4Done){
         if(mounted.current)setEditorTrialNotice(prefix+"полное декодирование MP4…");
         if(nativeMatches(latest,pair))await runDiagnosticFrameDecode(latest,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));
         else{const {decodeArchivedDiagnosticMp4}=await import("@/lib/native-diagnostic-archived-decode");if(!active())throw Error("Диагностика остановлена");await decodeArchivedDiagnosticMp4(pair.editor,controller.signal,undefined,proof=>matchesDurableMp4Decode(history,proof));}
         if(mounted.current)setFrameProofs(readDiagnosticFrameDecodeProofs());
         window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
       }
       await check();
       if(sampleOnly){
         if(mounted.current)setEditorTrialNotice(prefix+"три позиции WebM…");
         const {refreshDiagnosticExportSampling}=await import("@/lib/native-diagnostic-export");
         if(!active())throw Error("Диагностика остановлена");
         if(output.verifiedSeekFrames!==2)output=await refreshDiagnosticExportSampling(output,controller.signal);
       }else if(output.durationSeconds===null||!matchingWebmDecodeProof(output,readDiagnosticWebmDecodeProofs())){
         if(mounted.current)setEditorTrialNotice(prefix+"полное декодирование WebM…");
         const {runDiagnosticWebmDecode}=await import("@/lib/native-diagnostic-webm-decode");
         if(!active())throw Error("Диагностика остановлена");
         const proof=await runDiagnosticWebmDecode(output,controller.signal,undefined,editor);
         output=proof.output;
       }
       if(!active())throw Error("Диагностика остановлена");
       if(!readPairs([selected]).some(p=>p.editor.captureId===pair.editor.captureId&&sameDiagnosticExportFile(p.output,output)&&(sampleOnly?p.output.verifiedSeekFrames===2:p.webmDone&&(webmOnly||p.mp4Done))))throw Error("Выбранная стадия WebM не подтверждена");
       completed++;
       window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));
     }
     if(mounted.current){setPlanModes(readModes());setEditorTrialNotice((sampleOnly?"Три позиции WebM подтверждены: ":"Полностью декодировано "+(webmOnly?"WebM":"связанных MP4 и WebM")+" режимов: ")+completed+"/"+total+". Новая съёмка и экспорт не запускались. Качество изображения и звука не оценивалось.");}
   }catch{if(mounted.current)setEditorTrialNotice("Завершено режимов: "+completed+"/"+total+". Последовательность остановлена или не подтверждена. Готовые стадии и исходники сохранены; новой съёмки не было.");}
   finally{window.clearTimeout(timer);editorTrial.current=null;lease.release();window.dispatchEvent(new Event(AUDIT_EVIDENCE_CHANGED));if(mounted.current)setBusy(false);}
 };
 const retryGallery=async()=>{
   if(busy)return;
   setBusy(true);setError("");
   try{setStatus(await bridge.retryGalleryPublication());}
   catch(e){setError(String(e));}
   finally{setBusy(false);}
 };
 const changePause=async()=>{
  if(busy)return;setBusy(true);setError("");
  try{setStatus(status?.state==="paused"?await bridge.resume():await bridge.pause());}
  catch(e){setError(String(e));}finally{setBusy(false);}
 };
 const adjust=async(zoom:number,exposureIndex:number)=>{
  if(busy)return;
  try{setStatus(await bridge.setControls({zoom,exposureIndex}));setError("");}
  catch(e){setError(String(e));}
 };
 const focus=async(manual:boolean,diopters:number)=>{
  if(busy)return;
  try{setStatus(await bridge.setFocus({manual,diopters}));setError("");}
  catch(e){setError(String(e));}
 };
 const active=nativeRecorderOwnsCamera(status?.state??"");
 // The direct TextureView is a pre-recording preview only. During capture
 // or an unsafe fold transition, use genuine ImageReader frames when available.
 const bitrate=status?nativeBitrateEvidence({...status}):null;
 const rateLabel=(value:number|null)=>value===null?"неизвестно":`${(value/1000000).toFixed(2)} Мбит/с`;
 const directSurfaceVisible=directEnabled&&status?.state==="previewing"&&
   status.directPreviewActive===true;
 if(!isNative())return null;
 const downloadRows=readDiagnosticExportObservations().filter(row=>!!row.outputClipId).sort((a,b)=>Number(!!a.downloadsVerifiedAt)-Number(!!b.downloadsVerifiedAt)||b.checkedAt-a.checkedAt);
 const selectedDownload=downloadRows.find(row=>row.outputClipId===downloadChoice);
 return <section className="native-recording-panel mt-4 min-w-0 space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
   <h3 className="font-semibold">Отдельная нативная запись Camera2</h3>
   <p role="status">H.264-кодировщик: {encoderSupport==="declared"
     ?"комбинация разрешения/FPS заявлена (требуется пробная запись)"
     :encoderSupport==="unsupported"
     ?"выбранная комбинация явно не поддерживается"
     :"поддержка не подтверждена; окончательная проверка при старте записи"}.</p>
   <div className="native-recording-primary">
   <div ref={directTarget} className="relative mx-auto flex aspect-video w-full max-w-[740px] items-center justify-center overflow-hidden rounded-xl bg-black" role="img" aria-label="Предпросмотр нативной камеры">
    {directSurfaceVisible
      ? <p className="px-3 text-center text-white/80">Прямой Android-предпросмотр работает поверх этой области. Если кадр не появился, проверьте состояние Camera2.</p>
      : preview
      ? <img src={preview} alt={status?.state==="paused"?"Последний полученный кадр Camera2 (запись на паузе)":"Кадр с настоящей камеры Camera2"} className="h-full w-full object-contain" onClick={e=>void tapPreview(e)} style={{cursor:status?.tapAfSupported||status?.tapAeSupported?"crosshair":"default"}} />
      : <p className="max-w-sm px-4 text-center text-sm text-white/80">{status?.state==="recording"
        ? "MP4 записывается на Android. Реальный контрольный кадр пока недоступен; это не означает остановку записи."
        : status?.state==="paused"
        ? "Нативная запись на паузе. Новые кадры не записываются."
        : nativeRecorderOwnsCamera(status?.state??"")
        ? "Ожидается настоящий кадр Camera2. Если устройство не выдаёт ImageReader-кадры, контрольный предпросмотр недоступен."
        : "Нажмите «Открыть видоискатель». Запись MP4 начнётся только после отдельного нажатия кнопки записи."}</p>}
    {["recording","paused"].includes(status?.state??"")&&<span className="absolute left-3 top-3 rounded bg-red-700 px-2 py-1 text-xs font-medium text-white">{status?.state==="paused"?"ПАУЗА":"REC"}</span>}
   </div>
   <div className="native-recording-actions flex flex-wrap gap-2">
    <Button variant="outline" disabled={busy||planBusy||active||!current} onClick={()=>void openPreview()}>Открыть видоискатель</Button>
    <Button disabled={busy||planBusy||discovering||!current||mode.size!==resolution||!mode.size||!mode.choices.includes(fps)||!recorderModeAllowed||(active && status?.state!=="previewing")} onClick={()=>void start()}>Начать нативную запись</Button>
    {!!resolution&&!!fps&&!recorderModeAllowed&&<p role="status" className="basis-full break-words text-xs">Камера заявляет этот режим, но текущий нативный рекордер его не принимает. Выберите другой режим для записи.</p>}
    <Button disabled={busy||status?.diagnosticClip===true||!["recording","paused"].includes(status?.state??"")} variant="outline" onClick={()=>void changePause()}>{status?.state==="paused"?"Продолжить":"Пауза"}</Button>
    <Button disabled={busy||!active} variant="outline" onClick={()=>void stop()}>{status?.state==="previewing"?"Закрыть камеру":"Остановить"}</Button>
   </div>
   </div>
   <label className="flex items-center gap-2"><input type="checkbox" checked={directEnabled}
     disabled={busy||["recording","paused","starting","stopping"].includes(status?.state??"")}
     onChange={e=>{setDirectEnabled(e.target.checked);setDirectNotice("");}}/>
     Экспериментальный прямой видоискатель Android (до записи)
   </label>
   {directNotice&&<p role="status">{directNotice}</p>}
   {status&&nativeRecorderOwnsCamera(status.state)&&
     <p role="status">Сенсор Camera2: {status.cameraSensorFrames??0} подтверждённых кадров,
       {status.cameraSensorFps!==undefined&&status.cameraSensorFps>0
         ?` оценка частоты сенсора ${status.cameraSensorFps.toFixed(1)} FPS.`
         :" частота пока неизвестна."}
       Это измерение сенсора, не FPS готового MP4.
     </p>}
   {directEnabled&&status?.state==="previewing"&&
     <p role="status">{status.directPreviewActive
       ?"Camera2 передаёт изображение напрямую в Android TextureView. Реальная частота кадров пока не измерена."
       :"Прямой вывод не подтверждён: Camera2 использует запасной режим или ожидает поверхность."}</p>}
   {(status?.tapAfSupported||status?.tapAeSupported)&&
     <Button type="button" variant="outline" disabled={busy||
       !["previewing","recording","paused"].includes(status?.state??"")}
       aria-label="Фокусировка и замер экспозиции в центре изображения"
       onClick={()=>void meterCenter()}>
       Фокус и экспозиция по центру кадра
     </Button>}
   {(status?.tapAfSupported||status?.tapAeSupported)&&<p className="text-muted-foreground">Коснитесь изображения, чтобы выбрать точку {status.tapAfSupported?"автофокуса и ":""}экспозамера. Чёрные поля неактивны. Подтверждение команды не означает успешное наведение.</p>}
   <p className="text-muted-foreground">Нативный Android-рекордер работает независимо от интерфейса. Запускайте через режим «Нативная запись» в разделе Камера; обычный предпросмотр должен быть закрыт. Видео сохраняется в «Фильмы / MULTI-CAM POV».</p>
   <Button type="button" variant="outline" className="min-h-11 h-auto whitespace-normal max-w-full" disabled={busy||planBusy||active||discovering} onClick={()=>void refreshCameras()}>{discovering?"Обновляем список камер…":cameras.length?"Обновить список объективов":"Разрешить камеру и показать объективы"}</Button>
   {discovering&&<p role="status" className="break-words">Проверяем актуальный список объективов Android. Запуск новой записи временно недоступен.</p>}
   <div className="grid gap-2" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,14rem),1fr))"}}>
    <NativeCaptureSettings profiles={cameras} value={{camera,resolution,fps}} disabled={active||busy||planBusy||discovering}
      onChange={next=>{setCamera(next.camera);setResolution(next.resolution);setFps(next.fps);}} />
    <label className="flex items-center gap-2"><input type="checkbox" checked={audio} disabled={active||busy||planBusy}
     onChange={e=>{setAudio(e.target.checked);rememberNativeAudioPreference(e.target.checked);}}/>Записать звук</label>
   </div>
   {camera&&!current&&<p role="status" className="break-words">Выбранная камера сейчас не обнаружена. Запись и видоискатель не переключаются на другой объектив автоматически. Выберите доступную камеру или дождитесь возвращения прежней.</p>}
   {physicalMembers.length>0&&<details className="rounded border border-border p-2 break-words">
     <summary>Физические участники логической камеры: {physicalMembers.length}</summary>
     {physicalMembers.map(member=><p key={member.id}>ID {member.id} · {member.publicId?"отдельный ID в списке Camera2":"только физический участник по метаданным"}</p>)}
     <p className="text-muted-foreground">Наличие ID не подтверждает независимое открытие или запись. Выбираются только камеры из списка Android.</p>
   </details>}
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(false,1,false,false,true)}>Обновить результаты диагностики без записи</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode()}>{planBusy?"Читаю сохранённый план…":"Подготовить следующий режим диагностики"}</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true)}>Записать следующую диагностическую пробу (4 с)</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true,8)}>Продолжить до восьми видеопроб</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true,1,true)}>Проверить запись → редактор → экспорт</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true,3,true)}>Продолжить до трёх цепочек записи и экспорта</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void prepareNextDiagnosticMode(true,3,true,false,false,undefined,true)}>Продолжить экспорт до трёх сохранённых режимов без новой съёмки</Button>
   <Button type="button" variant="outline" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true,1,true,true)}>Завершить проверку трёх позиций MP4 и WebM</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||!cameras.length} onClick={()=>void prepareNextDiagnosticMode(true,3,true,true)}>Проверить три позиции до трёх цепочек</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void prepareNextDiagnosticMode(true,3,true,true,false,undefined,true)}>Завершить три позиции сохранённых цепочек без новой съёмки</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void completeSavedFullDecode()}>Продолжить полное декодирование до трёх сохранённых режимов</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void completeSavedMp4()}>Декодировать до трёх сохранённых MP4 без экспорта</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void completeSavedMp4(undefined,true)}>Проверить три позиции до трёх сохранённых MP4 без экспорта</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void completeSavedFullDecode(undefined,true)}>Декодировать до трёх сохранённых WebM без MP4</Button>
   <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy||active||status?.captureServiceActive!==false} onClick={()=>void completeSavedFullDecode(undefined,true,true)}>Проверить три позиции до трёх сохранённых WebM без MP4</Button>
   {planBusy&&<Button type="button" variant="outline" onClick={()=>{planStop.current=true;editorTrial.current?.abort();setPlanNotice("Последовательность остановлена; текущая короткая запись завершится автоматически.");}}>Остановить последовательность</Button>}
   {status?.diagnosticClip===true&&active&&<p role="status" className="break-words">Диагностическая запись без звука. Android завершит её автоматически, либо нажмите «Остановить».</p>}
   {planNotice&&<p role="status" className="break-words">{planNotice}</p>}
   {planModes!==null&&<details className="rounded border border-border p-2">
     <summary className="cursor-pointer break-words">Последняя сверка: MP4 {planModes.filter(m=>m.recorded).length}/{planModes.length} · редактор {planModes.filter(m=>m.editorVerified).length} · экспорт {planModes.filter(m=>m.exportVerified).length} · 3 позиции MP4 {planModes.filter(m=>m.editorThreePositions).length} · 3 позиции WebM {planModes.filter(m=>m.webmThreePositions).length} · 3 позиции в обоих файлах {planModes.filter(m=>m.chainThreePositions).length} · полное MP4 {planModes.filter(m=>m.fullMp4Verified).length} · полное WebM {planModes.filter(m=>m.fullWebmVerified).length} · обе стадии {planModes.filter(m=>m.fullChainVerified).length} · Downloads {planModes.filter(m=>m.downloadsPublished).length} (обычные AVC-режимы, не вся диагностика)</summary>
     <div className="diagnostic-plan-grid">{planModes.map(m=><p key={JSON.stringify([m.cameraId,m.size,m.fps])} className="mt-1 break-words">CAM {m.cameraId} · {m.size} · {m.fps} FPS: {m.exportVerified?"MP4, редактор и короткий экспорт подтверждены":m.editorVerified?"редактор подтверждён, ожидает экспорт":m.recorded?"MP4 подтверждён, ожидает редактор и экспорт":validDiagnosticMode(m)?"ожидает видеопробы":"заявлен камерой, недоступен текущему рекордеру"}{(m.editorVerified||m.fullMp4Verified)&&<span className="block text-xs text-muted-foreground">{!m.editorVerified?"Импорт в редактор не подтверждён":m.chainThreePositions?"Начало, середина и конец обоих файлов прочитаны":m.editorThreePositions?(m.webmThreePositions?"Три позиции MP4 и WebM прочитаны на разных записях; связанная цепочка не подтверждена":"Три позиции MP4 прочитаны; три позиции экспорта не подтверждены"):m.webmThreePositions?"Три позиции WebM прочитаны; три позиции MP4 не подтверждены":"Первый кадр прочитан; три позиции MP4 не подтверждены"}.{m.editorVerified?" Это выборочная стадия. ":" "}{m.fullChainVerified?"Полный проход обоих связанных файлов подтверждён.":m.fullMp4Verified?"Полный проход MP4 подтверждён; связанная цепочка ещё не завершена.":m.fullWebmVerified?"Полный проход WebM подтверждён; связанная цепочка ещё не завершена.":"Полное декодирование не подтверждено."} {m.downloadsPublished?"Ранее опубликован в Downloads.":"Публикация в Downloads не подтверждена."}</span>}<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||!validDiagnosticMode(m)} onClick={()=>void prepareNextDiagnosticMode(false,1,false,false,false,m)}>Выбрать этот режим без записи</Button>{!m.chainThreePositions&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||(!m.recorded&&!validDiagnosticMode(m))} onClick={()=>void prepareNextDiagnosticMode(true,1,true,true,false,m)}>Завершить выборочную диагностику этого режима</Button>}{m.recorded&&!m.exportVerified&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void prepareNextDiagnosticMode(true,1,true,false,false,m,true)}>Продолжить сохранённый экспорт без новой съёмки</Button>}{m.recorded&&!m.chainThreePositions&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void prepareNextDiagnosticMode(true,1,true,true,false,m,true)}>Завершить сохранённую цепочку без новой съёмки</Button>}{m.recorded&&!m.editorThreePositions&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void completeSavedMp4(m,true)}>Проверить три позиции сохранённого MP4 без экспорта</Button>}{m.recorded&&!m.fullMp4Verified&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void completeSavedMp4(m)}>Декодировать сохранённый MP4 без экспорта</Button>}{(m.exportVerified||m.webmDurationRecoverable)&&!m.webmThreePositions&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void completeSavedFullDecode(m,true,true)}>Проверить три позиции сохранённого WebM без MP4</Button>}{(m.exportVerified||m.webmDurationRecoverable)&&!m.fullWebmVerified&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void completeSavedFullDecode(m,true)}>Декодировать сохранённый WebM без MP4</Button>}{(m.exportVerified||m.webmDurationRecoverable)&&!m.fullChainVerified&&<Button type="button" variant="outline" className="mt-1 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active} onClick={()=>void completeSavedFullDecode(m)}>Завершить полное декодирование сохранённых файлов</Button>}</p>)}</div>
   </details>}
   {canRestoreMode&&<div role="status" className="rounded-md border border-border bg-secondary p-2">
     После смены камеры или пересоздания экрана прежний режим не подтверждён.
     {mode.choices.length>0 ? <Button type="button" size="sm" variant="outline" className="ml-2"
       disabled={busy||nativeRecorderOwnsCamera(status?.state??"")}
       onClick={applyCompatibleMode}>Выбрать доступный {mode.size} / {mode.fps} FPS</Button>
       : <span> Камера не сообщает совместимый режим записи.</span>}
   </div>}
   <p role="status">Состояние: {status?.state??"неизвестно"}. {status?.message??""} {status?.recordedDurationMs!==undefined&&`Время видеозаписи: ${Math.floor(status.recordedDurationMs/1000)} сек.`}</p>
   {status&&["saved","saved_interrupted"].includes(status.state)&&
     !status.savedUri&&(status.savedBytes??0)>1024&&
     <Button type="button" variant="outline" disabled={busy} onClick={()=>void retryGallery()}>
       Повторить сохранение готового MP4 в Галерею
     </Button>}
   {eligibleDiagnosticEditorClip(status)&&<Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={busy||planBusy} onClick={()=>void decodeAllDiagnosticFrames()}>Декодировать все кадры последнего диагностического MP4</Button>}
   {currentDiagnosticFrameDecodeProof(status,frameProofs)&&<p role="status" className="break-words">Полный проход Android-декодера ранее подтверждён: {currentDiagnosticFrameDecodeProof(status,frameProofs)?.decoded} видеосэмплов. Не оценка качества изображения или звука.</p>}
   {eligibleDiagnosticEditorClip(status)&&<Button type="button" variant="outline" disabled={busy||planBusy} onClick={()=>void testEditorImport()}>Проверить запись в редакторе</Button>}
   {eligibleDiagnosticEditorClip(status)&&<Button type="button" variant="outline" disabled={busy||planBusy} onClick={()=>void testEditorImport(true)}>Продолжить цепочку сохранённой записи</Button>}
   {status?.captureServiceActive===false&&diagnosticExportCandidate(status.captureId,true)&&<Button type="button" variant="outline" disabled={busy||planBusy} onClick={()=>void testDiagnosticExport()}>Проверить реальный экспорт WebM</Button>}
   {editorTrial.current&&<Button type="button" variant="outline" onClick={()=>editorTrial.current?.abort()}>Отменить проверку видео / редактора / экспорта</Button>}
   {status?.captureServiceActive===false&&downloadRows.length>0&&<details className="min-w-0 rounded border border-border p-2">
     <summary className="min-h-11 cursor-pointer break-words">Downloads: {downloadRows.filter(row=>row.durationSeconds!==null&&!!row.downloadsVerifiedAt).length}/{downloadRows.filter(row=>row.durationSeconds!==null).length} экспортов ранее опубликованы</summary>
     <label className="block break-words" htmlFor="diagnostic-download-choice">Выберите диагностический WebM</label>
     <select id="diagnostic-download-choice" className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-border bg-background" value={selectedDownload?.outputClipId??""} disabled={busy||planBusy||active} onChange={e=>setDownloadChoice(e.target.value)}>
       <option value="">Выберите файл</option>
       {downloadRows.map(row=><option key={row.outputClipId} value={row.outputClipId}>CAM {row.cameraId} · {row.width}×{row.height} · {row.fps} FPS · {row.durationSeconds===null?"длительность не подтверждена":row.downloadsVerifiedAt?"ранее сохранён":"не опубликован"}</option>)}
     </select>
     {selectedDownload?.durationSeconds===null&&<p className="mt-1 break-words">Сначала восстановите длительность сохранённого WebM проверкой трёх позиций или полным декодированием.</p>}
     {selectedDownload&&selectedDownload.durationSeconds!==null&&matchingWebmDecodeProof(selectedDownload,readDiagnosticWebmDecodeProofs())&&<p className="mt-1 break-words">Полное декодирование этого WebM ранее подтверждено.</p>}
     <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||!selectedDownload||selectedDownload.durationSeconds===null} onClick={()=>void publishDiagnosticWebm(selectedDownload?.outputClipId??"")}>Сохранить выбранный WebM в Downloads</Button>
     <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||!downloadRows.some(row=>row.durationSeconds!==null&&!row.downloadsVerifiedAt)} onClick={()=>void publishDiagnosticWebm()}>Сохранить до трёх новых режимов в Downloads</Button>
     <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||!selectedDownload} onClick={()=>void recheckDiagnosticWebm(selectedDownload?.outputClipId??"")}>Проверить три позиции сохранённого WebM без рендеринга</Button>
     <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 w-full whitespace-normal" disabled={busy||planBusy||active||!selectedDownload} onClick={()=>void decodeAllWebmFrames(selectedDownload?.outputClipId??"")}>Декодировать все кадры выбранного WebM через Android</Button>
     <p className="mt-1 break-words text-muted-foreground">На Android 7–9 потребуется разрешение на сохранение. Подтверждение относится к прошлой публикации: файл мог быть удалён пользователем.</p>
   </details>}
   {editorTrialNotice&&<p role="status" className="break-words">{editorTrialNotice}</p>}
   {status&&["saved","saved_interrupted"].includes(status.state)&&<p role="status">
     Декодирование MP4: {status.mp4FirstFrameDecodable
       ?"начальный кадр успешно прочитан"
       :"начальный кадр не подтверждён"};
     {status.mp4DurationMs!==undefined&&status.mp4DurationMs>1500
       ?(status.mp4TailFrameDecodable?" кадр возле конца также успешно прочитан.":" кадр возле конца не подтверждён.")
       :" проверка кадра в конце недоступна для короткого файла."}
     Это две выборочные проверки, а не проверка всего видеоролика.
   </p>}
   {status&&["recording","paused","saved","saved_interrupted"].includes(status.state)&&
     <p role="status">Нативные наблюдения складного экрана во время записи:
       {status.foldObservations??0} событий WindowManager;
       {status.foldPostureChanges??0} изменений положения шарниров; {status.foldGeometryOnlyChanges??0} изменений только координат шарниров. {status.foldObserverGap?"Наблюдение за складным экраном прерывалось; непрерывность не подтверждена.":""} Во время паузы: {status.foldChangesWhilePaused??0} изменений положения; сверх восьми проверяемых точек MP4: {status.foldCheckpointsOmitted??0}.
       {status.lastFoldAt? ` Последнее изменение: ${new Date(status.lastFoldAt).toLocaleTimeString()}.`:""}
       {status.foldPostureChanges!==undefined&&status.foldPostureChanges>0&&
         ` После изменений положения обнаружено ${status.foldNearbyCallbackGaps??0} задержек callback Camera2 более 250 мс за первые 3 секунды; максимальная ${status.maxFoldNearbyCallbackGapMs??0} мс.`}
       События и задержки callback не доказывают отсутствие потерянных кадров MP4 и могут отсутствовать,
       если экран приложения не наблюдался.
     </p>}
   {status?.mp4TracksInspected&&status.audioRequested&&
     <p role="status">Синхронизация звука и видео (первые временные метки):
       {status.mp4AvStartMeasured===true&&
          status.mp4AvStartOffsetMs!==undefined&&Number.isFinite(status.mp4AvStartOffsetMs)
          ? ` звук начинается на ${status.mp4AvStartOffsetMs} мс относительно первого видеообразца.`
          : " начало звука и видео не удалось сопоставить."}
       Это только начало MP4, не проверка синхронности всего ролика.
     </p>}
   {status?.mp4TracksInspected&&<p role="status">
     Последовательная проверка временных меток MP4: {status.mp4TimelineCompleted===true?"завершена":"не завершена"},
     причина ограничения: {status.mp4TimelineLimitReason??"неизвестна"};
     просмотрено {status.mp4TimelineSamples??0} видеосэмплов; подозрительных длинных интервалов {status.mp4TimelineLargeGaps??0},
     неизвестных меток сенсора {status.sensorTimestampMissingEvents??0} (при складывании {status.foldNearbyMissingSensorTimestamps??0}); разрывов времени сенсора {status.sensorTimestampDiscontinuities??0} (откатов {status.sensorTimestampRollbacks??0}); сбоев кадров Camera2 {status.cameraCaptureFailureEvents??0} (рядом со складыванием {status.foldNearbyCaptureFailureEvents??0}); пауз отклика Camera2 {status.cameraCallbackStallEpisodes??0}, максимум {status.maxCameraCallbackSilenceMs??0} мс; окон с просадкой FPS {status.mp4LowFpsWindows??0}, откатов {status.mp4TimelineRollbacks??0}, повторов {status.mp4TimelineDuplicates??0}; самый длинный интервал {status.mp4TimelineMaxGapMs??0} мс.
     {status.mp4TimelineCompleted && status.mp4TimelineSampledFps!==undefined && status.mp4TimelineSampledFps>0 ? ` Средний измеренный FPS всей видеодорожки: ${status.mp4TimelineSampledFps.toFixed(1)}.` : " Измеренный FPS всей видеодорожки неизвестен."}
     Это проверка временных меток, а не полноценное декодирование всего видео.
   </p>}
   {status?.mp4TracksInspected && status.audioRequested && <p role="status">
     Проверка всех доступных аудиометок: {status.mp4AudioTimelineCompleted?"завершена":"не завершена"};
     причина ограничения: {status.mp4AudioTimelineLimitReason??"неизвестна"};
     найдено {status.mp4AudioTimelineSamples??0} сэмплов; подозрительных интервалов {status.mp4AudioTimelineLargeGaps??0},
     откатов {status.mp4AudioTimelineRollbacks??0}, повторов {status.mp4AudioTimelineDuplicates??0}.
     Наличие дорожки: {status.mp4AudioTimelineTrackFound?"подтверждено":"не подтверждено"}.
     {status.mp4AvDriftMeasured===true ? ` Изменение сдвига звука относительно видео от начала к концу: ${status.mp4AvDriftMs??0} мс.` : " Дрейф звука и видео неизвестен."}
     Это проверка меток, а не прослушивание звука или подтверждение синхронности всего ролика.
   </p>}
   {status?.mp4TracksInspected&&<p role="status">
     Выборочная проверка MP4 (декодирование и временные метки до 250 мс): середина {status.mp4MiddleMatched??0} из {status.mp4MiddleProbes??0},
     около наблюдавшихся изменений положения или геометрии шарниров {status.mp4FoldMatched??0} из {status.mp4FoldProbes??0}.
     Пропущено контрольных точек изменений экрана у краёв файла: {status.mp4FoldPointsSkipped??0}. Интервалы временных меток MP4 возле складок: {status.mp4FoldPtsSpanChecks??0} проверок,
     больших разрывов (свыше 250 мс): {status.mp4FoldPtsLargeGaps??0}; проверено аудиоинтервалов возле складок: {status.mp4FoldAudioPtsSpanChecks??0}, подозрительных аудиоинтервалов (свыше 500 мс): {status.mp4FoldAudioPtsLargeGaps??0},
     максимальный разрыв: {status.mp4MaxFoldPtsGapMs??0} мс.
     Ноль проверок у складок означает отсутствие пригодных отмеченных точек, а не доказательство непрерывности.
     Даже успешные точки не доказывают сохранность каждого кадра.
   </p>}
   {status?.mp4TracksInspected&&<p role="status">Проверка сохранённого MP4: видеодорожка {status.mp4HasVideoTrack?"обнаружена":"не обнаружена"}, звуковая дорожка {status.mp4HasAudioTrack?"обнаружена":"не обнаружена"}. {status.mp4VideoWidth&&status.mp4VideoHeight?`Размер видеофайла: ${status.mp4VideoWidth}×${status.mp4VideoHeight}.`:""} Это проверка дорожек, а не каждого кадра или качества звука.</p>}
   {status?.mp4TracksInspected&&<p role="status">
     Выборочная проверка сэмплов MP4: видео {status.mp4VideoSamples??0}, звук {status.mp4AudioSamples??0};
     {status.mp4SampledFps!==undefined&&status.mp4SampledFps>0
       ? ` оценка FPS ${status.mp4SampledFps.toFixed(1)} (только проверенная часть файла);`
       : " FPS не подтверждён;"}
     {((status.mp4VideoTimestampRollbacks??0)>0||(status.mp4VideoTimestampDuplicates??0)>0)
       ? ` обнаружены откаты меток ${status.mp4VideoTimestampRollbacks??0} и повторы ${status.mp4VideoTimestampDuplicates??0}.`
       : " откатов/повторов меток в проверенной части не обнаружено."}
     {status.mp4VideoSampleLimitReached&&" Остальная часть файла не проверена."}
   </p>}
   {status?.mp4TracksInspected&&<p role="status">
     Проверка конца MP4: {status.mp4TailVideoSamples??0} видеосэмплов;
     {status.mp4TailSampledFps!==undefined&&status.mp4TailSampledFps>0
       ? ` оценка FPS в конце ${status.mp4TailSampledFps.toFixed(1)};`
       : " FPS конца не подтверждён;"}
     {status.mp4DurationMs&&status.mp4DurationMs>0 ? ` длительность MP4 ${(status.mp4DurationMs/1000).toFixed(1)} с;` : " длительность неизвестна;"}
     {status.mp4TailNearEnd ? " конец видеодорожки близок к заявленной длительности." :
       " совпадение последнего кадра с длительностью не подтверждено."}
     Проверены только ограниченные участки, не вся запись.
   </p>}
   {status&&["saved","saved_interrupted"].includes(status.state)&&!status.mp4TracksInspected&&<p role="status">Проверка видеодорожек недоступна: их наличие не подтверждено.</p>}
   {status&&["recording","paused","saved","saved_interrupted"].includes(status.state)&&<p role="status">
     Наблюдения стабилизации в ходе записи: EIS — {status.recordingEisFrames??0} кадров,
     OIS — {status.recordingOisFrames??0}, выключена — {status.recordingStabilizationOffFrames??0},
     неизвестно — {status.recordingStabilizationUnknownFrames??0}.
     Это данные CaptureResult, а не оценка визуальной плавности готового MP4.
   </p>}
   {status&&<p>Ориентация MP4: {status.orientationDegrees ?? "неизвестно"}°. Стабилизация: {status.stabilization} {status.stabilizationCaptureResultObserved?"(CaptureResult получен)":"(не подтверждена)"}. Записано: {status.savedBytes} байт</p>}
   {bitrate&&(bitrate.configuredVideoBitsPerSecond!==null||bitrate.averageContainerBitsPerSecond!==null)&&<div className="min-w-0 break-words" role="status">
     <p>Заданный битрейт видео: {rateLabel(bitrate.configuredVideoBitsPerSecond)}</p>
     <p>Битрейт из заголовка видеодорожки MP4: {rateLabel(bitrate.videoTrackHeaderBitsPerSecond)}</p>
     <p>Средний битрейт готового MP4 (видео, звук, контейнер): {rateLabel(bitrate.averageContainerBitsPerSecond)}</p>
   </div>}
   {active&&status&&<div className="grid gap-3 rounded-lg border border-border p-2" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,14rem),1fr))"}}>
      <label className="space-y-1">Увеличение: {(status.zoom??1).toFixed(1)}×
        <input type="range" className="w-full" min={1} max={Math.max(1,status.maxZoom??1)}
          step={0.1} value={status.zoom??1}
          onChange={e=>void adjust(Number(e.target.value),status.exposureIndex??0)}/>
      </label>
      <label className="space-y-1">Экспозиция: {((status.exposureIndex??0)*(status.exposureStep??0)).toFixed(1)} EV
        <input type="range" className="w-full" min={status.exposureMin??0}
          max={status.exposureMax??0} step={1} value={status.exposureIndex??0}
          onChange={e=>void adjust(status.zoom??1,Number(e.target.value))}/>
      </label>
   </div>}
   {active&&status&&(status.manualFocusSupported||status.autoFocusSupported)&&
      <div className="space-y-2 rounded-lg border border-border p-2">
        <p className="font-medium">Фокусировка Camera2</p>
        <div className="flex flex-wrap gap-2">
         {status.autoFocusSupported&&<Button size="sm" variant={status.focusMode==="manual"?"outline":"default"}
           onClick={()=>void focus(false,0)}>Автофокус</Button>}
         {status.manualFocusSupported&&<Button size="sm" variant={status.focusMode==="manual"?"default":"outline"}
           onClick={()=>void focus(true,status.focusDiopters??0)}>Ручной фокус</Button>}
        </div>
        {status.manualFocusSupported&&status.focusMode==="manual"&&<label className="block space-y-1">
         Расстояние фокуса: {(status.focusDiopters??0).toFixed(2)} диоптрии
         <input type="range" className="w-full" min={0} max={status.maxFocusDiopters??0}
          step={0.05} value={status.focusDiopters??0}
          onChange={e=>void focus(true,Number(e.target.value))}/>
        </label>}
        <p className="text-muted-foreground">
         {status.reportedFocusDiopters!==undefined&&status.reportedFocusDiopters>=0
           ? `Camera2 сообщает: ${status.reportedFocusDiopters.toFixed(2)} дптр.`
           : "Фактическое положение объектива пока не подтверждено системой."}
        </p>
      </div>}
   {active&&status?.torchAvailable&&<Button variant="outline" className="w-full"
     onClick={()=>void bridge.setTorch({enabled:!status.torchEnabled}).then(setStatus).catch(e=>setError(String(e)))}>
      {status.torchEnabled?"Выключить фонарик":"Включить фонарик"}
    </Button>}
   <div className="space-y-2 rounded-lg border border-border p-3">
     <Button variant="outline" onClick={()=>void readAudit()}>Показать историю нативных записей и складываний</Button>
     {auditError&&<p role="alert" className="text-destructive">{auditError}</p>}
     {auditHistory&&<Button variant="outline" onClick={()=>{
       const text=nativeAnonymizedAuditReport(auditHistory);
       void navigator.clipboard.writeText(text).then(()=>setAuditError("Обезличенный отчёт скопирован.")).catch(()=>setAuditError("Буфер обмена недоступен; отчёт не скопирован."));
     }}>Скопировать обезличенный отчёт о записи и складывании</Button>}
     {auditHistory&&<div className="space-y-2">
       <p>Последние {auditHistory.entries.length} записей (максимум {auditHistory.maxEntries}).
          Удалено старых записей из журнала: {auditHistory.omittedEarlier}.
          Это результаты проверок, а не подтверждение полного аппаратного тестирования.</p>
       {auditHistory.entries.slice().reverse().map((item,i)=><div key={String(item["captureId"]??i)}
          className="rounded border border-border p-2 text-sm">
         <p>Камера {String(item["cameraId"]??"неизвестно")} • {String(item["width"]??"?")}×{String(item["height"]??"?")} • {String(item["fps"]??"?")} FPS</p>
         <p>Результат: {String(item["state"]??"unknown")}; MP4: {String(item["savedBytes"]??0)} байт;
            наблюдений складывания: {String(item["foldPostureChanges"]??0)};
            точек возле складывания: {String(item["mp4FoldMatched"]??0)}/{String(item["mp4FoldProbes"]??0)}</p>
       </div>)}
     </div>}
   </div>
   {error&&<p role="alert" className="text-destructive">{error}</p>}

 </section>;
}
