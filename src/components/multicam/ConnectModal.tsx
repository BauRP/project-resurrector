import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ChevronLeft, Hash, LogOut, QrCode, ScanLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mesh } from "@/lib/mesh";
import { useMulticamStore } from "@/lib/multicam-store";
import { useT } from "@/lib/i18n";
import { useMeshPeers } from "./useMesh";
import { bounded, retry } from "@/lib/async";
import { cameraController } from "@/lib/camera-controller";
import { qrScanDimensions } from "@/lib/qr-scan-frame";
import { nativeCapture } from "@/lib/native-capture";
import { acquireWebViewPreviewWithNativeGuard } from "@/lib/camera-preview-acquisition";
import { isNative } from "@/lib/native";
import { activateAccessibleDialog } from "@/lib/accessible-dialog";
import { planConnectedCaptureDeparture } from "@/lib/recording-finalization";

type Step = "choose" | "id" | "qr";

export function ConnectModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const s = useMulticamStore();
  const peers = useMeshPeers();
  const [step, setStep] = useState<Step>("choose");
  const [leaveNotice, setLeaveNotice] = useState("");
  const dialogRef=useRef<HTMLDivElement>(null);
  const latestClose=useRef(onClose);latestClose.current=onClose;
  useEffect(()=>{
    if(!dialogRef.current)return;
    return activateAccessibleDialog(dialogRef.current,()=>latestClose.current());
  },[]);
  const leave = () => {
    const action = planConnectedCaptureDeparture(s.recording, s.recordingPhase);
    if (action === "request-stop") {
      s.set({ recording: false, recordingPhase: "stopping" });
      setLeaveNotice("Останавливаю запись. Дождитесь сохранения видео, затем нажмите «Выйти» ещё раз.");
      return;
    }
    if (action === "wait") {
      setLeaveNotice("Завершение файла ещё не подтверждено. Подключение сохраняется до окончания записи.");
      return;
    }
    mesh.leave();
    s.set({ role: "solo", sessionCode: "POV-842" });
    setLeaveNotice("");
  };

  return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="connect-fold-modal fixed inset-0 z-[60] grid place-items-center overflow-y-auto overscroll-contain bg-overlay p-4" onClick={onClose}>
    <motion.div initial={{ scale: .94, y: 12 }} animate={{ scale: 1, y: 0 }} exit={{ scale: .96, opacity: 0 }} transition={{ type: "spring", damping: 26, stiffness: 320 }}
      ref={dialogRef} role="dialog" aria-modal="true" aria-label={t("howConnect")} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="glass-panel max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        {step !== "choose" ? <Button size="icon" variant="ghost" aria-label={t("back")} onClick={() => setStep("choose")}><ChevronLeft /></Button> : <span className="size-9" />}
        <h2 className="min-w-0 flex-1 text-center text-lg font-semibold">{step === "choose" ? t("howConnect") : step === "id" ? t("byId") : t("byQr")}</h2>
        <Button size="icon" variant="ghost" aria-label={t("close")} onClick={onClose}><X /></Button>
      </div>
      {step === "choose" && <div className="space-y-3">
        <Choice icon={<Hash />} title={t("byId")} sub={t("byIdHint")} onClick={() => setStep("id")} />
        <Choice icon={<QrCode />} title={t("byQr")} sub={t("byQrHint")} onClick={() => setStep("qr")} />
        {s.role !== "solo" && <div className="rounded-xl bg-card p-3 text-sm">
          <p className="mb-2 text-xs text-muted-foreground">{t("peers")} · {peers.length}</p>
          {peers.length === 0 ? <p className="text-muted-foreground">{t("noPeers")}</p> : peers.map((p) =>
            <p key={p.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{p.name}</span>
              <span className="flex items-center gap-2 text-muted-foreground">
                {s.role === "host" && p.recordStatus &&
                  <span role="status" aria-label={`Remote recording status: ${p.recordStatus}`}
                    className={p.recordStatus === "error" ? "font-semibold text-record" :
                      p.recordStatus === "recording" ? "font-semibold text-status" : ""}>
                    {p.recordStatus === "received" ? "ACK" :
                      p.recordStatus === "recording" ? t("recording") :
                      p.recordStatus === "stopping" ? "STOP…" :
                      p.recordStatus === "saved" ? t("ready") : "ERROR"}
                  </span>}
                {p.latency ?? "–"} ms
              </span>
            </p>)}
          <Button className="mt-3 w-full" variant="outline" onClick={leave}><LogOut />{t("leave")}</Button>
          {leaveNotice && <p role="status" className="mt-2 text-xs text-muted-foreground">{leaveNotice}</p>}
        </div>}
      </div>}
      {step === "id" && <IdFlow />}
      {step === "qr" && <QrFlow />}
    </motion.div>
  </motion.div>;
}

function Choice({ icon, title, sub, onClick }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void }) {
  return <motion.button whileTap={{ scale: .97 }} onClick={onClick} className="connect-choice flex w-full items-center gap-4 rounded-xl border border-border bg-card p-4 text-start transition-colors hover:bg-secondary">
    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">{icon}</span>
    <span className="min-w-0"><span className="block font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{sub}</span></span>
  </motion.button>;
}

function RoleSwitch({ host, onChange }: { host: boolean; onChange: (host: boolean) => void }) {
  const { t } = useT();
  return <div className="segmented connect-role-switch mb-4 w-full"><button type="button" aria-pressed={host} className={host ? "active" : ""} onClick={() => onChange(true)}>{t("iAmHost")}</button><button type="button" aria-pressed={!host} className={!host ? "active" : ""} onClick={() => onChange(false)}>{t("iAmCamera")}</button></div>;
}

function IdFlow() {
  const { t } = useT(); const s = useMulticamStore(); const peers = useMeshPeers();
  const [host, setHost] = useState(true); const [value, setValue] = useState("");
  const create = () => { const id = String(Math.floor(100000 + Math.random() * 900000)); mesh.joinLocal(id); s.set({ role: "host", sessionCode: id }); };
  const join = () => { if (!/^\d{3,12}$/.test(value)) return; mesh.joinLocal(value); s.set({ role: "slave", sessionCode: value }); };
  return <div>
    <RoleSwitch host={host} onChange={setHost} />
    {host ? <div className="text-center">
      {s.role === "host" && mesh.localId ? <><p className="text-xs text-muted-foreground">{t("sessionId")}</p><p className="connect-session-id my-2 font-mono text-4xl font-semibold tracking-[.2em]">{mesh.localId}</p><p className="text-sm text-muted-foreground">{peers.length ? `${t("connected")}: ${peers.length}` : t("waiting")}</p></>
        : <Button className="w-full" size="lg" onClick={create}>{t("createSession")}</Button>}
    </div> : <div className="space-y-3">
      <input inputMode="numeric" aria-label={t("enterId")} value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0,12))} placeholder={t("enterId")} className="h-12 w-full rounded-xl border border-border bg-card px-4 text-center font-mono text-xl tracking-[.2em] outline-none focus:border-primary" />
      <Button className="w-full" size="lg" disabled={value.length < 3} onClick={join}>{t("join")}</Button>
      {s.role === "slave" && mesh.localId && <p className="text-center text-sm text-status">{peers.length ? `${t("connected")} · ${mesh.localId}` : t("waiting")}</p>}
    </div>}
    <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{t("idNote")}</p>
  </div>;
}

function QrFlow() {
  const { t } = useT(); const s = useMulticamStore(); const peers = useMeshPeers();
  const [host, setHost] = useState(s.role !== "slave");
  const [qr, setQr] = useState<string | null>(null); const [code, setCode] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [phase, setPhase] = useState<"idle" | "busy" | "show" | "scan" | "done">("idle");
  const [error, setError] = useState(""); const [paste, setPaste] = useState("");

  const operation = useRef(0); const alive = useRef(true); const busy = useRef(false);
  useEffect(() => { alive.current = true; return () => {
    alive.current = false; operation.current++; mesh.cancelPairing();
  }; }, []);
  const current = (id: number) => alive.current && id === operation.current;
  const show = async (c: string, a: string[], id: number) => {
    // Compile the encoder only for an explicit QR operation, not app startup.
    const { default: QRCode } = await bounded(import("qrcode"), 4000, "QR encoder");
    if (!current(id)) return;
    const image = await retry(() => bounded(QRCode.toDataURL(c, { errorCorrectionLevel: "L", margin: 1, width: 480 }), 4000, "QR generation"));
    if (current(id)) { setCode(c); setAddresses(a); setQr(image); setPhase("show"); }
  };
  const makeOffer = async () => {
    if (busy.current) return; busy.current = true; const id = ++operation.current;
    setError(""); setPhase("busy");
    const session = s.role === "host" ? s.sessionCode : `POV-${Math.floor(100 + Math.random() * 900)}`;
    try { const r = await bounded(mesh.createOffer(session), 16000, "Connection offer"); if (!current(id)) return; s.set({ role: "host", sessionCode: session }); await show(r.code, r.addresses, id); }
    catch { if (current(id)) { setError(t("scanError")); setPhase("idle"); } }
    finally { if (current(id)) busy.current = false; }
  };
  const handleCode = async (text: string) => {
    if (busy.current) return; busy.current = true; const id = ++operation.current; setError(""); setPhase("busy");
    try {
      if (host) { await bounded(mesh.acceptAnswer(text), 12000, "Connection answer"); if (current(id)) setPhase("done"); }
      else { const r = await bounded(mesh.answerOffer(text), 16000, "Connection answer"); if (!current(id)) return; s.set({ role: "slave", sessionCode: r.session }); await show(r.code, r.addresses, id); }
    } catch { if (current(id)) { setError(t("scanError")); setPhase(host && qr ? "show" : "idle"); } }
    finally { if (current(id)) busy.current = false; }
  };
  useEffect(() => { if (!host && phase === "show" && peers.length) setPhase("done"); }, [host, phase, peers.length]);

  return <div>
    <RoleSwitch host={host} onChange={(h) => { operation.current++; mesh.cancelPairing(); busy.current = false; setHost(h); setPhase("idle"); setQr(null); }} />
    {phase === "busy" && <p className="py-10 text-center text-sm text-muted-foreground">{t("generating")}</p>}
    {phase === "idle" && (host ? <Button className="w-full" size="lg" onClick={() => void makeOffer()}><QrCode />{t("createSession")}</Button>
      : <Scanner label={t("scanHostQr")} onCode={(c) => void handleCode(c)} />)}
    {phase === "show" && qr && <div className="text-center">
      <p className="mb-2 text-xs font-medium text-muted-foreground">{host ? t("step1") : t("showToHost")}</p>
      <img src={qr} alt="QR" className="mx-auto aspect-square w-full max-w-64 rounded-xl bg-foreground p-2" />
      {addresses.length > 0 && <p className="mt-2 break-all font-mono text-[10px] text-muted-foreground">{t("address")}: {addresses.slice(0, 3).join(" · ")}</p>}
      <button className="mt-1 text-[10px] text-primary underline" onClick={() => void navigator.clipboard?.writeText(code)}>{code.length} B · copy</button>
      {host && <Button className="mt-4 w-full" onClick={() => setPhase("scan")}><ScanLine />{t("scanReply")}</Button>}
      {!host && <p className="mt-3 text-sm text-muted-foreground">{t("waiting")}</p>}
    </div>}
    {phase === "scan" && <Scanner label={t("step2")} onCode={(c) => void handleCode(c)} />}
    {phase === "done" && <div className="py-6 text-center"><p className="text-lg font-semibold text-status">{t("connected")} · {peers.length} {t("devices")}</p>{host && <Button className="mt-4 w-full" onClick={() => void makeOffer()}>{t("addCamera")}</Button>}</div>}
    {(phase === "idle" || phase === "scan") && <div className="connect-paste-row mt-3 flex gap-2"><input value={paste} onChange={(e) => setPaste(e.target.value)} aria-label={t("pasteCode")} placeholder={t("pasteCode")} className="h-9 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-xs outline-none" /><Button size="sm" variant="secondary" disabled={!paste} onClick={() => void handleCode(paste)}>{t("apply")}</Button></div>}
    {error && <p className="mt-3 text-center text-sm text-record">{error}</p>}
  </div>;
}

function Scanner({ label, onCode }: { label: string; onCode: (code: string) => void }) {
  const { t } = useT();
  const video = useRef<HTMLVideoElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  const [blocked, setBlocked] = useState(false);
  const callback = useRef(onCode); callback.current = onCode;
  useEffect(() => {
    const owner=Symbol("qr-scanner");
    let raf=0, alive=true, lastScanAt=0;
    const release=()=>{
      cancelAnimationFrame(raf);
      // This owner may have been superseded. Never release another camera.
      cameraController.release(owner);
      if(video.current)video.current.srcObject=null;
    };
    // QR pairing is an auxiliary reader: never evict a real preview/recording
    // session. The same controller handles late getUserMedia and leases.
    const acquireQr=()=>{
      // Use the SAME guarded path as the full camera UI. Check native Camera2
      // again after WebView getUserMedia resolves: the user could start
      // recording while Android is showing the QR permission dialogue.
      return acquireWebViewPreviewWithNativeGuard(owner,{
        video:{facingMode:{ideal:"environment"}},audio:false,
      },isNative()?()=>nativeCapture.status():null,
      {preempt:false,isCurrent:()=>alive});
    };
    // Load the decoder BEFORE requesting camera ownership. A closed dialog
    // or failed import must never start a late camera permission request.
    void bounded(import("jsqr"),4000,"QR decoder").then(async ({default:jsQR})=>{
      if(!alive)return;
      const st=await acquireQr();
      if(!alive){release();return;}
      if(!st.getVideoTracks().some(track=>track.readyState==="live")){
        setBlocked(true);release();return;
      }
      if(video.current){
        video.current.srcObject=st;
        void video.current.play().catch(()=>{
          if(alive){setBlocked(true);release();}
        });
      }
      const tick=()=>{
        if(!alive)return;
        const now=performance.now();
        // Decoding a full video frame at 60 Hz heats mobile CPUs and
        // competes with recording. ~6 checks/sec is adequate for QR pairing.
        if(now-lastScanAt<150 || document.visibilityState==="hidden"){
          raf=requestAnimationFrame(tick);return;
        }
        lastScanAt=now;
        const v=video.current,c=canvas.current;
        if(v&&c&&v.videoWidth&&v.videoHeight){
          const size=qrScanDimensions(v.videoWidth,v.videoHeight);
          if(!size){raf=requestAnimationFrame(tick);return;}
          // Retain aspect ratio across fold and app-window resizing.
          c.width=size.width;c.height=size.height;
          const ctx=c.getContext("2d",{willReadFrequently:true});
          if(ctx){
            try{
              ctx.drawImage(v,0,0,c.width,c.height);
              const img=ctx.getImageData(0,0,c.width,c.height);
              const hit=jsQR(img.data,img.width,img.height);
              if(hit?.data){
                alive=false;release();callback.current(hit.data);return;
              }
            }catch{
              // An OEM can invalidate the video surface during fold/resize.
              setBlocked(true);alive=false;release();return;
            }
          }
        }
        if(alive)raf=requestAnimationFrame(tick);
      };
      raf=requestAnimationFrame(tick);
    }).catch(()=>{if(alive){setBlocked(true);release();}});
    return ()=>{alive=false;release();};
  }, []);
  return <div><p className="mb-2 text-center text-xs text-muted-foreground">{label}</p>
    {blocked ? <p className="rounded-xl bg-card p-4 text-center text-sm text-warning">{t("cameraBlocked")}</p>
      : <div className="relative mx-auto aspect-square w-full max-w-72 overflow-hidden rounded-xl bg-viewfinder"><video ref={video} muted playsInline className="h-full w-full object-cover" /><div className="absolute inset-8 rounded-lg border-2 border-tracking" /></div>}
    <canvas ref={canvas} className="hidden" /></div>;
}
