import { renderActiveEditor } from "@/lib/editor-render-bridge";
import { downloadBlob } from "@/lib/downloads";
import { EditorPro } from "./EditorPro";
import { HelpDot } from "./Help";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Captions, ChevronLeft, Download, Gauge, KeyRound, Layers3, Pause, Play, Scissors, SlidersHorizontal, Sparkles, Trash2, WandSparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { downloadProjectZip, downloadText } from "@/lib/downloads";
import { useMulticamStore, useProjectStore } from "@/lib/multicam-store";
import { useT } from "@/lib/i18n";
import { activateAccessibleDialog } from "@/lib/accessible-dialog";

const luts = ["Neutral", "Kodak 2383", "Fuji Eterna", "Teal & Orange", "Bleach Bypass", "Noir", "Warm Chrome", "Arctic", "Vintage 70", "Pastel", "Cinema Green", "Amber Night", "Mono Soft", "Desert", "Clean Log"];
const transitions = ["Dissolve", "Fade B/W", "Wipe", "Zoom", "Blur", "Slide", "Spin", "Glitch", "Flip", "Flash"];
const frequencies = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];

export function EditorTab() {
  // The editor shell only cares about export visibility. Subscribing to the
  // entire global snapshot re-rendered the heavy timeline on every EQ slider
  // or audio option tap, even when no video was playing.
  const exportOpen = useMulticamStore(state => state.exportOpen);
  return <div className="editor-fold-workspace pb-[calc(6.5rem+env(safe-area-inset-bottom))] text-foreground">
    <EditorPro chroma={<ChromaPanel />} audio={<AudioPanel />} />
    <AnimatePresence>{exportOpen && <ExportDrawer />}</AnimatePresence>
  </div>;
}

function ChromaPanel() {
  const s = useProjectStore(); const { t } = useT();
  return <div className="grid gap-3"><label className="flex items-center justify-between gap-3 py-1.5"><span>{t("chroma")} <input type="color" value={s.chromaColor} onChange={(e) => s.set({ chromaColor: e.target.value })} /></span><Switch checked={s.chromaEnabled} onCheckedChange={(chromaEnabled) => s.set({ chromaEnabled })} /></label><MiniSlider label={<span className="flex items-center gap-1">{t("tolerance")}<HelpDot id="chromaTol" /></span>} value={s.chromaTolerance} min={0} max={100} onChange={(chromaTolerance) => s.set({ chromaTolerance })} /><MiniSlider label={<span className="flex items-center gap-1">{t("smoothness")}<HelpDot id="chromaSmooth" /></span>} value={s.chromaSmoothness} min={0} max={100} onChange={(chromaSmoothness) => s.set({ chromaSmoothness })} /></div>;
}
function AudioPanel() {
  const s = useProjectStore(); const { t } = useT();
  return <div><div className="w-full overflow-hidden rounded-md bg-timeline"><div className="grid w-full grid-cols-10 gap-0 px-0.5 py-2">{s.eq.map((value, i) => <label key={frequencies[i]} className="flex min-w-0 flex-col items-center gap-2"><span className="text-[8px] leading-none text-muted-foreground">{frequencies[i]}</span><input aria-label={`${frequencies[i]} Hz EQ`} type="range" min={-12} max={12} value={value} onChange={(e) => s.setEqBand(i, Number(e.target.value))} className="eq-fader" /><span className="font-mono text-[8px] leading-none">{value}</span></label>)}</div></div><div className="mt-2 grid gap-1 divide-y divide-border/50"><label className="flex items-center justify-between gap-3 py-1.5"><span className="flex items-center gap-1">{t("deEsser")}<HelpDot id="deEsser" /></span> <Switch checked={s.deEsser} onCheckedChange={(deEsser) => s.set({ deEsser })} /></label><label className="flex items-center justify-between gap-3 py-1.5"><span className="flex items-center gap-1">{t("autoGain")}<HelpDot id="autoGain" /></span> <Switch checked={s.autoGain} onCheckedChange={(autoGain) => s.set({ autoGain })} /></label><MiniSlider label={t("noise")} value={s.noiseReduction} min={0} max={100} onChange={(noiseReduction) => s.set({ noiseReduction })} /></div></div>;
}

function ExportDrawer() {
  const s = useProjectStore(); const { t } = useT(); const cfg = s.exportConfig;
  const change = (patch: Partial<typeof cfg>) => s.set({ exportConfig: { ...cfg, ...patch } });
  const [renderError,setRenderError] = useState("");
  const [busy,setBusy] = useState(false);
  const activeRender = useRef<AbortController | null>(null);
  const dialogRef=useRef<HTMLDivElement>(null);
  const cancelDialog=useRef<()=>void>(()=>{});
  useEffect(()=>{
    if(!dialogRef.current)return;
    return activateAccessibleDialog(dialogRef.current,()=>cancelDialog.current());
  },[]);
  useEffect(() => () => {activeRender.current?.abort();activeRender.current=null;},[]);
  const cancelRender = () => {activeRender.current?.abort();};
  cancelDialog.current=()=>{cancelRender();s.set({exportOpen:false});};
  const render = async (outputMode:"original"|"render"="render") => {
    if (activeRender.current || busy) return;
    setBusy(true); setRenderError(""); s.set({exportProgress:0});
    const abort=new AbortController();
    activeRender.current=abort;
    try {
      const file=await renderActiveEditor({...cfg,outputMode},abort.signal,
        percent => s.set({exportProgress:percent}));
      if (file.blob.size < 1024) throw new Error("Экспортированный файл пуст");
      downloadBlob(file.blob,file.filename);
      s.set({exportProgress:100});
    } catch(e) {
      s.set({exportProgress:0});
      setRenderError(e instanceof Error?e.message:"Не удалось экспортировать видео");
    } finally { if(activeRender.current===abort)activeRender.current=null;setBusy(false); }
  };
  const snapshot = { markers: s.markers, cuts: s.cuts, subtitles: s.subtitles, lut: s.selectedLut, export: cfg };
  return <motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", damping: 30, stiffness: 280 }} ref={dialogRef} role="dialog" aria-modal="true" aria-label={t("exportProject")} tabIndex={-1} className="export-fold-overlay fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background p-4"><div className="mx-auto max-w-xl"><div className="mb-6 flex items-center justify-between"><div><p className="text-xs text-muted-foreground">{t("deliver")}</p><h2 className="text-2xl font-semibold">{t("exportProject")}</h2></div><Button size="icon" variant="ghost" aria-label={t("close")} onClick={() => {cancelRender();s.set({ exportOpen: false });}}><X /></Button></div><div className="export-action-grid mb-5 grid gap-2"><Button variant="outline" onClick={() => s.applyPreset("cinema")}>4K Cinema</Button><Button variant="outline" onClick={() => s.applyPreset("reels")}>Reels 60</Button><Button variant="outline" onClick={() => s.applyPreset("draft")}>Fast Draft</Button></div><div className="export-settings-grid grid gap-3">{[["Aspect",cfg.aspect,["16:9","9:16","1:1","4:3","4:5","21:9"]],["Resolution",cfg.resolution,["360p","720p","1080p","2K","4K"]],["FPS",cfg.fps,["24","25","30","48","50","60"]],["Video codec",cfg.videoCodec,["H.264","H.265/HEVC","VP8","VP9","AV1"]],["Audio codec",cfg.audioCodec,["AAC","MP3","Opus","FLAC","WAV"]],["Sample rate",cfg.sampleRate,["22.05kHz","44.1kHz","48kHz","96kHz"]]].map(([label,value,values]) => <div key={label as string}><p className="mb-1 text-xs text-muted-foreground">{t(({Aspect:"aspect",Resolution:"resolution",FPS:"fps","Video codec":"videoCodec","Audio codec":"audioCodec","Sample rate":"sampleRate"} as const)[label as "Aspect"])}</p><ModeSelect value={value as string} values={values as string[]} onChange={(v) => change({ [label === "Aspect" ? "aspect" : label === "Resolution" ? "resolution" : label === "FPS" ? "fps" : label === "Video codec" ? "videoCodec" : label === "Audio codec" ? "audioCodec" : "sampleRate"]: v })} /></div>)}<MiniSlider label={`${t("bitrate")} · ${cfg.bitrate} Mbps`} value={cfg.bitrate} min={1.5} max={120} step={.5} onChange={(bitrate) => change({ bitrate })} /><MiniSlider label={`${t("audioBr")} · ${cfg.audioBitrate} kbps`} value={cfg.audioBitrate} min={64} max={320} onChange={(audioBitrate) => change({ audioBitrate })} /></div>{s.exportProgress > 0 && <div className="my-5"><div className="mb-1 flex justify-between text-xs"><span>{t("localRender")}</span><span>{s.exportProgress}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary transition-all" style={{ width: `${s.exportProgress}%` }} /></div></div>}<Button className="mt-5 w-full" size="lg" disabled={busy} onClick={() => void render("render")}><Gauge />{busy?"Экспорт…":"Экспортировать видео"}</Button><Button className="mt-2 w-full" variant="outline" disabled={busy} onClick={()=>void render("original")}>Скачать оригинал без монтажа</Button><Button className="mt-2 w-full" variant="outline" disabled={busy} onClick={()=>change({resolution:"720p",fps:"30",videoCodec:"VP8",audioCodec:"Opus",bitrate:5,sampleRate:"48kHz",audioBitrate:128})}>Совместимые параметры WebM</Button><Button className="mt-2 w-full" variant="outline" disabled={busy} onClick={()=>change({resolution:"1080p",fps:"30",videoCodec:"H.264",audioCodec:"AAC",bitrate:8,sampleRate:"48kHz",audioBitrate:192})}>Параметры MP4 Full HD</Button><Button className="mt-2 w-full" variant="outline" disabled={busy} onClick={()=>change({resolution:"4K",fps:"30",videoCodec:"H.264",audioCodec:"AAC",bitrate:20,sampleRate:"48kHz",audioBitrate:192})}>Параметры MP4 4K</Button>{busy && <Button className="mt-2 w-full" variant="outline" onClick={cancelRender}>Отменить экспорт</Button>}<p className="mt-2 text-xs text-muted-foreground">Для монтажа доступны WebM VP8/VP9 + Opus и MP4 H.264 + AAC (если кодировщик устройства поддерживает эту комбинацию), 360p/720p до 60 FPS, 1080p до 30 FPS, до 120 с и двух видеослоёв с поддерживаемыми эффектами. 2K до 30 FPS: один слой до 60 с или два слоя из Full HD источников до 45 с; 4K до 30 FPS: один слой до 30 с. Ограничение объёма файла сохраняется. Битрейт и FPS задают целевые параметры кодировщика, 44.1/48 кГц — частоту микшера. Поддержка зависит от устройства. Отдельные звуковые клипы поддерживают скорость 0,25–4× с приближённым сохранением высоты тона и обратный звук при экспорте. Обратное видео и короткие проекты с пустыми промежутками, короткими наложениями, звуком или финальными титрами после видео: короткий монтаж до двух видеослоёв, чёрные промежутки сохраняются, с отдельными звуковыми дорожками и поддерживаемыми переходами, 360p/720p/1080p/2K/4K при 24–30 FPS до 120/60/30/20/10 с соответственно (4K — до двух слоёв, один кадр за блок); 48–60 FPS до 60 с в 360p, 30 с в 720p, 15 с в 1080p или 10 с в 2K (с ограничением объёма файла), блоки кадров до 48 МиБ; длинные PCM WAV-клипы читаются отдельными звуковыми блоками, включая обратное воспроизведение и скорость 0,25–4× с приближённым сохранением высоты тона в пределах бюджета PCM. Такой же блочный звук доступен в обычном прямом видеомонтаже. Длинный сжатый звук на Android может декодироваться во временный приватный PCM-файл (поддерживаемый устройством аудиоформат, до 32 МиБ исходника, 96 МиБ PCM, до 10 минут исходного звука). Реверс и темп используют только выбранные блоки. В браузере сохраняется прежний предел полного декодирования. До трёх длинных сжатых аудиодорожек на всю длительность видео или на отдельных участках (внутренние интервалы не короче 0,25 с) могут декодироваться потоками без загрузки полного PCM, вместе с короткими отдельными звуковыми клипами (не более трёх одновременно) в пределах бюджета; при потере синхронизации экспорт прекращается. Скрытые видеодорожки сохраняют звук, если он не выключен. Неизменённый клип можно скачать отдельно без перекодирования. Ручная цветокоррекция: непрерывный монтаж до 720p/30 FPS (два цветных слоя — 360p), оконный монтаж до 4K/30 FPS на двух цветных слоях, 2K/30 FPS на двух или 2K/60 FPS на одном слое в пределах бюджета.</p>{renderError && <p role="alert" className="mt-2 text-xs text-destructive">{renderError}</p>}<div className="export-action-grid mt-3 grid gap-2"><Button variant="secondary" onClick={() => downloadText("multicam.edl", s.cuts.map((c,i) => `${i+1} AX V C ${c.time.toFixed(3)} CAM${c.camera}`).join("\n"))}>EDL</Button><Button variant="secondary" onClick={() => downloadText("multicam.xml", `<project>${s.cuts.map((c) => `<cut time="${c.time}" camera="${c.camera}"/>`).join("")}</project>`, "application/xml")}>XML</Button><Button variant="secondary" onClick={() => void downloadProjectZip(snapshot)}>ZIP</Button></div></div></motion.div>;
}
function MiniSlider({ label, value, min, max, step = 1, onChange }: { label: React.ReactNode; value: number; min: number; max: number; step?: number; onChange:(v:number)=>void }) { return <div><div className="mb-2 flex justify-between text-xs"><span>{label}</span><span>{value}</span></div><Slider value={[value]} min={min} max={max} step={step} onValueChange={([v = value]) => onChange(v)} /></div>; }
function ModeSelect({ value, values, onChange }: { value:string; values:string[]; onChange:(v:string)=>void }) { return <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full rounded-md border border-border bg-secondary px-3 text-xs outline-none">{values.map((v)=><option key={v}>{v}</option>)}</select>; }
