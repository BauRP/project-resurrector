import { Capacitor } from "@capacitor/core";
import { PointerGestureRegistry } from "@/lib/pointer-gesture-registry";
import { EditorVideoLayer } from "./EditorVideoLayer";
import { EditorMonitorFrame, EditorMonitorCanvas } from "./EditorMonitorFrame";
import { ReverseAudioPreview } from "./ReverseAudioPreview";
import { MAX_REVERSE_PREVIEW_CLIPS } from "@/lib/editor-reverse-preview";
import { planReverseVideo, planReverseTimeline, renderReverseVideo, hasVideoTimelineGap, hasShortVideoInterval, hasAudibleVideoTail, hasVideoTitleTail, requiresWindowedHighRate, requiresWindowedColor, requiresWindowedComposite, requiresWindowedPitch, needsWindowed2kSources } from "@/lib/editor-reverse-video";
import { planSequentialVideoRender, renderSequentialVideoWebm } from "@/lib/editor-sequential-render";
import { planSimpleVideoRender, renderSimpleVideoWebm, webmOutputSize, configureEditorMediaPitch } from "@/lib/editor-webm-render";
import { loadEditorProject, saveEditorProject, queueEditorProjectSave } from "@/lib/editor-project-recovery";
import { extractWaveformPeaks } from "@/lib/async-waveform-peaks";
import { canDecodeWaveformInMemory } from "@/lib/waveform-memory-budget";
import { editorWaveformDecision } from "@/lib/editor-waveform-retry";
import { editorSourceKey, readCurrentEditorAnalysis } from "@/lib/editor-source-cache";
import { waitForEditorResponsiveIdle } from "@/lib/editor-responsive-idle";
import { readEditorClip, readEditorClipIds } from "@/lib/editor-idb-read";
import { saveEditorImportedClip } from "@/lib/editor-import-save";
import { isCurrentEditorLibraryLoad } from "@/lib/editor-library-generation";
import { runEditorQuietMediaWork } from "@/lib/editor-cooperative-work";
import { syncEditorAudioElement } from "@/lib/editor-audio-sync";
import { sharedEditorVideoAudioIds } from "@/lib/editor-audio-routing";
import { scheduleAfterResponsivePaint } from "@/lib/after-paint-task";
import { observeEditorGeometry } from "@/lib/editor-geometry-observer";
import { traceUiAction } from "@/lib/freeze-action-trace";
import { editorMediaWorkQueue } from "@/lib/editor-media-work-queue";
import { staleEditorProxyIds, type EditorProxyHandle } from "@/lib/editor-proxy-url-lifecycle";
import { restoreViewState } from "@/lib/fold-ui-recovery";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Captions, ChevronDown, FilePlus2, ListVideo, ListMusic, Crop, Check, Minus, Pause, Play, Plus, Rewind, Scissors, SkipBack, SkipForward, Trash2, Type, Unlink, Eye, EyeOff, Volume2, VolumeX, X, ScrollText, Pin, PinOff, Blend, RectangleHorizontal } from "lucide-react";
import { useMulticamStore } from "@/lib/multicam-store";
import { HelpDot } from "./Help";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";

import { bounded, retry } from "@/lib/async";
import { registerEditorRender } from "@/lib/editor-render-bridge";
import { canExportOriginalClip } from "@/lib/editor-original-export";
import { readPersistedClip } from "@/lib/clip-persistence";
import { verifyDecodedVideoBlob } from "@/lib/clip-playback";
import { awaitEditorExportStep } from "@/lib/editor-export-deadline";
import { analysisCache, thumbCache } from "@/lib/media-cache";
import { generateProxy } from "@/lib/video-proxy";
import { shouldAutoEncodeFullProxy } from "@/lib/editor-longform-policy";
import { visibleWaveformColumns } from "@/lib/editor-visible-waveform";
import { needsEditorColorFilter, editorVideoFilter } from "@/lib/editor-video-filter";
import { editorToneTable } from "@/lib/editor-render-color";
import { selectEditorClipDuration } from "@/lib/editor-media-duration";
import { probeEditorImportDuration } from "@/lib/editor-import-duration";
import { detachedAudioMediaIds, selectedVideoItemId, transitionAfterSelected, timelineKeyboardTime, timelineNavigationItems, adjacentTimelineItem, timelineRevealClip } from "@/lib/editor-timeline-lookup";
import { timelineMinZoom, timelineTime, visibleTiles, visibleRulerTicks, resolveTimelineZoom } from "@/lib/timeline";
import { useTimelineTracks, trackLanes, timelineContentWidth, pinnedPlayhead, type TrackKind } from "@/lib/timeline-tracks";
import { readTimelineAnchor, saveTimelineAnchor, scrollForTimelineAnchor, isTimelineReflowScroll, type TimelineViewportSnapshot } from "@/lib/editor-timeline-anchor";

interface StoredClip { id: string; createdAt: number; camera: number; playbackRate?: number; duration?: number; blob: Blob; kind?: "video" | "audio"; name?: string }
interface Media { id: string; camera: number; kind: "video" | "audio"; name: string; url: string; duration: number; peaks: number[]; sourceKey: string }
interface CropBox { x: number; y: number; w: number; h: number }
const FULL_CROP: CropBox = { x: 0, y: 0, w: 100, h: 100 };
interface Item { id: string; mediaId: string; kind: "video" | "audio"; track: number; start: number; in: number; out: number; speed: number; reverse: boolean; scale: number; posX: number; opacity: number; look: string; crop?: CropBox | undefined; color?: ColorAdj }
interface Overlay { id: string; text: string; x: number; y: number; size: number; color: string; bg: boolean; font: string; start: number; end: number; subtitle: boolean }
const COLOR_KEYS = [["temperature", "Температура", "cTemperature"], ["tint", "Оттенок", "cTint"], ["vibrance", "Вибрация", "cVibrance"], ["saturation", "Насыщение", "cSaturation"], ["exposure", "Воздействие", "cExposure"], ["brightness", "Яркость", "cBrightness"], ["contrast", "Контрастность", "cContrast"], ["highlights", "Светлые участки", "cHighlights"], ["shadows", "Тень", "cShadows"], ["whites", "Белый", "cWhites"], ["blacks", "Черный", "cBlacks"], ["hue", "Тон", "cHue"], ["gamma", "Гамма", "cGamma"]] as const;
type ColorKey = typeof COLOR_KEYS[number][0];
type ColorAdj = Record<ColorKey, number>;
const ZERO_COLOR = Object.fromEntries(COLOR_KEYS.map(([k]) => [k, 0])) as ColorAdj;
interface Transition { id: string; track: number; aId: string; bId: string; type: string; dur: number }
const TRANSITION_CATS: { id: string; label: string; items: [string, string][] }[] = [
  { id: "basic", label: "Базовые", items: [["dissolve", "Растворение"], ["fade", "Затемнение"], ["flash", "Вспышка"], ["white", "В белое"], ["desat", "Обесцвечивание"], ["dim", "Приглушение"]] },
  { id: "motion", label: "Движение", items: [["slide", "Сдвиг"], ["wipe", "Шторка"], ["zoom", "Зум"], ["slideV", "Сдвиг вверх"], ["wipeV", "Шторка верт."], ["zoomOut", "Отдаление"]] },
  { id: "fx", label: "Эффекты", items: [["blur", "Размытие"], ["glitch", "Глитч"], ["spin", "Вращение"], ["shake", "Тряска"], ["invert", "Негатив"], ["rainbow", "Радуга"]] },
  { id: "shape", label: "Фигуры", items: [["iris", "Круг"], ["diamond", "Ромб"], ["doors", "Двери"], ["doorsV", "Двери верт."], ["corner", "Угол"], ["diagonal", "Диагональ"]] },
  { id: "3d", label: "Объём", items: [["flip", "Переворот"], ["flipV", "Переворот верт."], ["cube", "Куб"], ["tilt", "Наклон"], ["swing", "Качели"], ["fold", "Сгиб"]] },
];
const TR_NAME: Record<string, string> = Object.fromEntries(TRANSITION_CATS.flatMap((c) => c.items));
/** Tone curve sampled into an SVG feComponentTransfer table. */
function ColorFilterDef({ id, c }: { id: string; c: ColorAdj }) {
  const r = 1 + c.temperature * 0.003, b = 1 - c.temperature * 0.003, g = 1 - c.tint * 0.002;
  const table = editorToneTable(c).map(v=>v.toFixed(4)).join(" ");
  return <filter id={id} colorInterpolationFilters="sRGB">
    <feColorMatrix type="matrix" values={`${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`} />
    <feColorMatrix type="saturate" values={String(Math.max(0, 1 + c.saturation / 100 + c.vibrance / 160))} />
    <feColorMatrix type="hueRotate" values={String(c.hue * 1.8)} />
    <feComponentTransfer><feFuncR type="table" tableValues={table} /><feFuncG type="table" tableValues={table} /><feFuncB type="table" tableValues={table} /></feComponentTransfer>
  </filter>;
}

type Fx = Pick<Item, "speed" | "reverse" | "scale" | "posX" | "opacity" | "look">;

const LOOKS: Record<string, string> = { "Без цвета": "none", Тёплый: "sepia(.25) saturate(1.2)", Холодный: "hue-rotate(190deg) saturate(.9)", "Ч/Б": "grayscale(1) contrast(1.1)", Кино: "contrast(1.15) saturate(.85) brightness(.95)", Яркий: "saturate(1.5) contrast(1.05)", "LOG → Rec709": "contrast(1.35) saturate(1.3)" };
const FONT_NAMES = ["Montserrat","Roboto","Open Sans","Raleway","Nunito","Rubik","Manrope","Jost","Exo 2","Ubuntu","Fira Sans","IBM Plex Sans","PT Sans","PT Serif","Playfair Display","Lora","Merriweather","Cormorant Garamond","Alice","Yeseva One","Oswald","Russo One","Unbounded","Comfortaa","Philosopher","Lobster","Pacifico","Caveat","Marck Script","Press Start 2P"];
export const FONTS = FONT_NAMES.map((f) => `"${f}", sans-serif`);
const ASPECTS: [string, string, number][] = [["16:9", "YouTube", 16 / 9], ["9:16", "Reels / TikTok", 9 / 16], ["1:1", "Квадрат", 1], ["4:3", "Классика", 4 / 3], ["4:5", "Instagram", 4 / 5], ["21:9", "Кино", 21 / 9]];
const ROW = 44; const FRAME = 1 / 30; const HEAD = 104; const TILE = 64;
const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const len = (i: Item) => (i.out - i.in) / i.speed;
const fmt = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(2).padStart(5, "0")}`;

const saveClip = saveEditorImportedClip<StoredClip>;
/** Keep video Blobs out of a single giant getAll() response. */
function openClipLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("multicam-pov-media", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("clips"))
        req.result.createObjectStore("clips", { keyPath: "id" });
    };
    // Chromium may fire "blocked" and deliver success much later, after the
    // Editor has left the screen. Do not leak that obsolete database handle.
    let rejected = false;
    req.onblocked = () => {
      rejected = true;
      reject(new Error("Медиатека занята другой вкладкой"));
    };
    req.onerror = () => {
      rejected = true;
      reject(req.error);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (rejected) { db.close(); return; }
      resolve(db);
    };
  });
}

/** Extracts evenly spaced JPEG frames for the filmstrip; cached per clip id. */
async function makeThumbs(url: string, duration: number, n = 10, signal?: AbortSignal): Promise<string[]> {
  const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.playsInline = true;
  // A cancelled editor must release every decoder, including early errors.
  try {
    await new Promise<void>((res) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        v.removeEventListener("loadeddata", finish);
        v.removeEventListener("error", finish);
        signal?.removeEventListener("abort", finish);
        res();
      };
      const timer = window.setTimeout(finish, 4000);
      v.addEventListener("loadeddata", finish);
      v.addEventListener("error", finish);
      signal?.addEventListener("abort", finish, { once: true });
      v.src = url;
      v.load();
    });
    if (signal?.aborted || !v.videoWidth || !v.videoHeight) return [];
    const c = document.createElement("canvas"); c.height = 54; c.width = Math.round((54 * v.videoWidth) / v.videoHeight);
    const ctx = c.getContext("2d"); if (!ctx) return [];
    const out: string[] = [];
    for (let k = 0; k < n; k++) {
      if (signal?.aborted) return [];
      const time = Math.min(Math.max(0, duration - 0.05), ((k + 0.5) * duration) / n);
      // A timed-out seek is NOT a decoded frame. Old WebView used to reuse
      // the previous frame ten times and spend additional GPU time encoding
      // duplicates. Keep already valid thumbnails, release this decoder and
      // let the original video remain playable.
      const seeked = await new Promise<boolean>((res) => {
        let done = false;
        const finish = (ready = false) => {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          v.removeEventListener("seeked", onSeeked);
          signal?.removeEventListener("abort", onAbort);
          res(ready);
        };
        const onSeeked = () => finish(true);
        const onAbort = () => finish();
        const timer = window.setTimeout(() => finish(), 1500);
        v.addEventListener("seeked", onSeeked);
        signal?.addEventListener("abort", onAbort, { once: true });
        try { v.currentTime = time; } catch { finish(); }
      });
      if (signal?.aborted) return [];
      if (!seeked) break;
      try {
        ctx.drawImage(v, 0, 0, c.width, c.height);
        out.push(c.toDataURL("image/jpeg", 0.6));
      } catch {
        // A failed canvas compositor must not throw away earlier valid frames.
        break;
      }
      // Yield so changing tabs, recording and Android UI callbacks can paint.
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    }
    return out;
  } finally {
    v.pause();
    v.removeAttribute("src");
    v.load();
  }
}
async function analyse(clip: StoredClip, signal?: AbortSignal): Promise<Media> {
  if (signal?.aborted) throw new Error("Editor media load cancelled");
  const url = URL.createObjectURL(clip.blob);
  const sourceKey = editorSourceKey(clip);
  const cached = readCurrentEditorAnalysis(clip.id, sourceKey, analysisCache, thumbCache);
  if (cached) return { id: clip.id, camera: clip.camera ?? 1, kind: clip.kind ?? "video", name: clip.name ?? "", url, duration: cached.duration, peaks: cached.peaks, sourceKey };
  // A verified stored duration, captured on import or recording, avoids
  // creating an extra WebView metadata decoder every time the Editor opens.
  // Unknown/invalid durations still go through real metadata probing.
  const recorded = selectEditorClipDuration(Number.NaN, clip.duration);
  if (recorded !== null) {
    const peaks: number[] = [];
    analysisCache.set(clip.id, { duration: recorded, peaks, sourceKey });
    return { id: clip.id, camera: clip.camera ?? 1, kind: clip.kind ?? "video",
      name: clip.name ?? "", url, duration: recorded, peaks, sourceKey };
  }
  const v = document.createElement("video"); v.preload = "metadata";
  let duration: number;
  let abortMetadata: (() => void) | null = null;
  try {
    duration = await bounded(new Promise<number>((resolve, reject) => {
      // A rapid Editor -> Settings -> Editor switch must terminate the OLD
      // metadata decoder instead of leaving it active for six more seconds.
      const onAbort = () => reject(new Error("Editor metadata cancelled"));
      abortMetadata = onAbort;
      signal?.addEventListener("abort", onAbort, { once: true });
      const reportDuration = (allowSeekTime = false) => {
        const seekableEnd = allowSeekTime && v.seekable.length
          ? v.seekable.end(v.seekable.length - 1) : undefined;
        const duration = selectEditorClipDuration(
          v.duration, clip.duration, seekableEnd,
          allowSeekTime ? v.currentTime : undefined
        );
        if (duration !== null) resolve(duration);
      };
      v.onloadedmetadata = () => {
        // Old Chromium/Android WebView often reports Infinity for recorded
        // WebM without a SeekHead/Duration cue. A known recording duration
        // avoids an unnecessary huge seek; otherwise inspect the end of
        // seekable media after a single seek, never pretend it is zero.
        const duration = selectEditorClipDuration(v.duration, clip.duration);
        if (duration !== null) { resolve(duration); return; }
        v.onseeked = () => reportDuration(true);
        v.ontimeupdate = () => reportDuration(true);
        v.ondurationchange = () => reportDuration(true);
        reportDuration(true);
        try { v.currentTime = 1e7; }
        catch { /* WebView may reject seeking until more media is buffered */ }
      };
      v.onerror = () => reject(new Error("Не удалось прочитать видео"));
      if (signal?.aborted) { onAbort(); return; }
      try { v.src = url; v.load(); }
      catch (error) { reject(error); }
    }), 6000, "Video metadata");
  } catch (error) { URL.revokeObjectURL(url); throw error; }
  finally {
    if (abortMetadata) signal?.removeEventListener("abort", abortMetadata);
    v.onloadedmetadata = null; v.onerror = null; v.ontimeupdate = null; v.onseeked = null; v.ondurationchange = null;
    v.pause(); v.removeAttribute("src"); v.load();
  }
  if (signal?.aborted) { URL.revokeObjectURL(url); throw new Error("Editor metadata cancelled"); }
  // Library discovery needs metadata, not a full audio decode of every
  // original video. A 2 GiB MP4 previously allocated its entire ArrayBuffer
  // merely because the Editor tab was opened, even before touching the audio
  // or transition panels. Waveforms are still generated for timeline media.
  const peaks: number[] = [];
  analysisCache.set(clip.id, { duration, peaks, sourceKey });
  return { id: clip.id, camera: clip.camera ?? 1, kind: clip.kind ?? "video", name: clip.name ?? "", url, duration: duration * (clip.playbackRate && clip.playbackRate > 1 ? 1 : 1), peaks, sourceKey };
}

/** FileReader can be aborted when the editor closes. Blob.arrayBuffer()
 * cannot cancel a pending multi-gigabyte read on Android WebView. */
function readWaveformData(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    let done = false;
    const finish = (data?: ArrayBuffer, error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reader.onload = null; reader.onerror = null; reader.onabort = null;
      if (error) reject(error);
      else if (data) resolve(data);
      else reject(new Error("Waveform read was cancelled"));
    };
    const onAbort = () => {
      try { if (reader.readyState === FileReader.LOADING) reader.abort(); } catch { /* Already closed */ }
      finish(undefined, new Error("Waveform read cancelled"));
    };
    const timer = setTimeout(onAbort, 4000);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    reader.onload = () => finish(reader.result instanceof ArrayBuffer ? reader.result : undefined);
    reader.onerror = () => finish(undefined, reader.error ?? new Error("Waveform read failed"));
    reader.onabort = () => finish(undefined, new Error("Waveform read aborted"));
    try { reader.readAsArrayBuffer(blob); } catch (error) { finish(undefined, error instanceof Error ? error : new Error(String(error))); }
  });
}

async function analyseWaveformForTimeline(clip: StoredClip, duration: number, signal?: AbortSignal): Promise<number[] | null> {
  try {
    if (signal?.aborted) return null;
    // Avoid loading an entire multi-gigabyte MP4 or expanding hours of PCM
    // into WebView memory. Large original clips remain playable and editable;
    // only this optional full-file waveform cache is deferred.
    const memoryGiB = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (!canDecodeWaveformInMemory(clip.blob.size, duration, memoryGiB)) return [];
    const bytes = await readWaveformData(clip.blob, signal);
    if (signal?.aborted) return null;
    const ctx = new OfflineAudioContext(1, 44100, 44100);
    const buf = await bounded(ctx.decodeAudioData(bytes), 6000, "Audio analysis");
    if (signal?.aborted) return null;
    return await extractWaveformPeaks(buf.getChannelData(0), duration, () => Boolean(signal?.aborted));
  } catch { return null; }
}

export function EditorPro({ chroma, audio }: { chroma?: ReactNode; audio?: ReactNode }) {
  const nativeWebView = Capacitor.isNativePlatform();
  const dragRegistry = useRef<PointerGestureRegistry | null>(null);
  if (!dragRegistry.current) dragRegistry.current = new PointerGestureRegistry();
  useEffect(() => () => dragRegistry.current?.dispose(), []);
  useEffect(() => { traceUiAction("editor: React commit complete"); }, []);

  const [media, setMedia] = useState<Media[]>([]);
  // Restore and sanitize the saved project only ONCE per editor mount. Each
  // Loading it performs synchronous localStorage JSON.parse and
  // validation of hundreds of clips; running it once per separate state
  // field previously multiplied the WebView first-paint cost.
  const [initialEditorProject] = useState(() => loadEditorProject());
  const [items, setItems] = useState<Item[]>(() => initialEditorProject.items as unknown as Item[]);
  const [overlays, setOverlays] = useState<Overlay[]>(() => initialEditorProject.overlays as unknown as Overlay[]);
  const [muted, setMuted] = useState<Record<string, boolean>>(() => initialEditorProject.muted);
  const [hidden, setHidden] = useState<Record<string, boolean>>(() => initialEditorProject.hidden);
  const [pinMon,setPinMon]=useState(()=>initialEditorProject.pinMonitor??false);
  const [pinTl,setPinTl]=useState(()=>initialEditorProject.pinTimeline??false);
  const [thumbs, setThumbs] = useState<Record<string, string[]>>({});
  const [panel, setPanel] = useState<"transitions" | "color" | "audio" | null>(()=>initialEditorProject.editorPanel??null);
  const [trCat, setTrCat] = useState<string>(()=>initialEditorProject.transitionCategory??"basic");
  const [cropFor, setCropFor] = useState<string | null>(()=>initialEditorProject.cropDraft?.itemId??null);
  const [cropDraft, setCropDraft] = useState<CropBox | null>(()=>{
    const draft=initialEditorProject.cropDraft;
    return draft?{x:draft.x,y:draft.y,w:draft.w,h:draft.h}:null;
  });
  const toolsId = useId();
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const [reverseStatus,setReverseStatus]=useState<{id:string;message:string}|null>(null);
  const reportReverseStatus=useCallback((id:string,message:string)=>setReverseStatus({id,message}),[]);
  const urlsRef = useRef<Set<string>>(new Set());
  const rulerRef = useRef<HTMLDivElement>(null);
  const setStore = useMulticamStore((x) => x.set); const mediaOpen = useMulticamStore((x) => x.mediaOpen); const setMediaOpen = (mediaOpen: boolean) => setStore({ mediaOpen });
  const [preferredZoom,setPreferredZoom]=useState<number|null>(()=>initialEditorProject.timelineZoom??null);
  const [zoom, setZoom] = useState(()=>preferredZoom??8);
  const [scrollX, setScrollX] = useState(0);
  const restoredScroll = useRef(false);
  const scrollSaveTimer = useRef<number | null>(null);
  const lastTimelineView = useRef({ left: 0, zoom: 8 });
  const appliedTimelineLeft = useRef<number|null>(null);
  const timelineViewport = useRef<TimelineViewportSnapshot|null>(null);
  // Keep the zoom paired with the actual saved scroll position; changing
  // zoom in render would reinterpret the old pixels as a different time.
  const [proxies, setProxies] = useState<Record<string, string>>({});
  const proxyUrls = useRef(new Set<string>());
  const proxyHandles = useRef(new Map<string, EditorProxyHandle>());
  const [cacheRevision, setCacheRevision] = useState(0);
  // Activity recreation must restore the last safe playhead, not restart the
  // editor at zero after every fold. The view-state sanitizer rejects NaN and
  // out-of-range positions and does not restore an active recorder.
  const [t, setT] = useState(() => restoreViewState().playhead ?? 0);
  const [playing, setPlaying] = useState(false);
  const playbackActive = useRef(playing);
  playbackActive.current = playing;
  const [selected, setSelected] = useState<string | null>(() => initialEditorProject.selectedItemId ?? null);
  const [editing, setEditing] = useState<string | null>(()=>initialEditorProject.selectedOverlayId??null);
  const [subState, setSubState] = useState<"off" | "working" | "on">("off");
  const [loading, setLoading] = useState(true);
  const previewRef = useRef<HTMLDivElement>(null);

  // Media waveforms are updated with setMedia(), but their updates must not
  // restart ongoing thumbnail/proxy decoders or remount their codec surfaces.
  // Only a changed original clip URL, kind, duration or library membership
  // invalidates the optional media pipelines. Original video quality is intact.
  const mediaSourceKey = useMemo(() => JSON.stringify(
    media.map(m => [m.id, m.url, m.kind, m.duration, m.sourceKey])
  ), [media]);

  // Only clips placed on the timeline need thumbnails and 480p scrubbing
  // copies. Library-only files remain untouched until actually edited.
  const timelineVideoKey = useMemo(() => JSON.stringify(
    [...new Set(items.filter(i => i.kind === "video").map(i => i.mediaId))].sort()
  ), [items]);
  const timelineWaveformKey = useMemo(() => JSON.stringify(
    [...new Set(items.map(i => i.mediaId))].sort()
  ), [items]);
  const waveformAttempted = useRef(new Set<string>());
  const loadedProxyIds = useRef(new Set<string>());
  const loadGeneration = useRef(0);
  const activeLibraryLoad = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    activeLibraryLoad.current?.abort();
    const controller = new AbortController();
    activeLibraryLoad.current = controller;
    const generation = ++loadGeneration.current; setLoading(true);
    const results: Array<{ media: Media; createdAt: number }> = [];
    const errors: string[] = [];
    let library: IDBDatabase | null = null;
    try {
      library = await bounded(openClipLibrary(), 5000, "Media library", late => late.close());
      const ids = await readEditorClipIds(library, controller.signal);
      for (const id of ids) {
        if (generation !== loadGeneration.current || controller.signal.aborted) break;
        let clip: StoredClip | null;
        try { clip = await readEditorClip<StoredClip>(library, id, controller.signal); }
        catch { errors.push(id); continue; }
        if (!clip) continue;
        if (generation !== loadGeneration.current || controller.signal.aborted) break;
        try {
          const mediaItem = await retry(() => analyse(clip, controller.signal), 2, controller.signal);
          results.push({ media: mediaItem, createdAt: clip.createdAt });
        } catch { errors.push(clip.name || clip.id); }
        // Release the event loop between records for Settings/navigation.
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
      // A cancelled scan must not publish URLs after its Editor has unmounted.
      // Revoke every temporary URL so repeated tab changes cannot leak video blobs.
      if (!isCurrentEditorLibraryLoad(generation, loadGeneration.current, controller.signal.aborted)) {
        results.forEach(({ media: item }) => URL.revokeObjectURL(item.url));
        return;
      }
      results.sort((a, b) => a.createdAt - b.createdAt);
      setMedia(results.map(({ media: item }) => item));
      if (errors.length) setImportErr(`Не удалось открыть: ${errors.join(", ")}`);
    } catch {
      results.forEach(({ media: item }) => URL.revokeObjectURL(item.url));
      if (isCurrentEditorLibraryLoad(generation, loadGeneration.current, controller.signal.aborted))
        setImportErr("Хранилище недоступно. Повторите открытие медиатеки.");
    } finally {
      library?.close();
      if (activeLibraryLoad.current === controller) activeLibraryLoad.current = null;
      if (isCurrentEditorLibraryLoad(generation, loadGeneration.current, controller.signal.aborted)) setLoading(false);
    }
  }, []);
  useEffect(() => {
    let alive = true;
    // A clean editor restores its media library only after the first healthy
    // WebView frames. During a real Android background the scheduler suspends
    // heavy work; a false document.hidden flag must not strand the library.
    let initialPending = Capacitor.isNativePlatform();
    let cancelInitialLoad: (() => void) | null = null;
    const scheduleLoad = () => {
      if (!alive) return;
      cancelInitialLoad?.();
      cancelInitialLoad = scheduleAfterResponsivePaint(() => {
        cancelInitialLoad = null;
        if (!alive) return;
        if (initialPending) traceUiAction("editor: initial library scan");
        initialPending = false;
        void load();
      }, { stableFrames: 4, maxFrameGapMs: 350, backgroundFallbackMs: 1800, visibleOnly: true });
    };
    if (Capacitor.isNativePlatform()) scheduleLoad();
    else void load();
    const onClipsChanged = () => {
      // Do not drop the user's changed clips while the WebView says "hidden".
      // Multiple rapid notifications coalesce into the latest one load.
      if (Capacitor.isNativePlatform()) scheduleLoad();
      else if (alive) void load();
    };
    const onVisibility = () => {
      // A pre-restore hidden state is not reliable on Android emulators.
      // scheduleAfterResponsivePaint observes foreground and valid frames.
      if (initialPending && cancelInitialLoad === null) scheduleLoad();
    };
    window.addEventListener("multicam-clips-changed", onClipsChanged);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      cancelInitialLoad?.();
      loadGeneration.current++;
      activeLibraryLoad.current?.abort();
      activeLibraryLoad.current = null;
      window.removeEventListener("multicam-clips-changed", onClipsChanged);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);
  // Analyse waveform ONLY for clips actually used by the timeline. This
  // leaves library browsing and opening Transition/Audio panels responsive.
  // No track, button or audio tool is disabled; timeline waves remain.
  useEffect(() => {
    let live = true;
    const abort = new AbortController();
    let db: IDBDatabase | null = null;
    const required = new Set(JSON.parse(timelineWaveformKey) as string[]);
    void (async () => {
      for (const m of media) {
        if (!live) break;
        if (!required.has(m.id) || waveformAttempted.current.has(m.id)) continue;
        if (m.peaks.length > 0) { waveformAttempted.current.add(m.id); continue; }
        waveformAttempted.current.add(m.id);
        try {
          // Opening the Editor and its video decoders is more important than
          // decoding optional waveform PCM on that same WebView turn.
          // Preserve waveform functionality, but allow the renderer to finish
          // four stable frames before EACH CPU-heavy decode attempt.
          const responsive = await waitForEditorResponsiveIdle(abort.signal);
          if (!responsive || !live) { waveformAttempted.current.delete(m.id); break; }
          // Read the original clip once, then let the waveform decoder run
          // cooperatively. A user tap or playback START must stop ongoing
          // optional PCM scanning, not merely postpone its initial launch.
          // Preserve the full waveform density on a later quiet retry.
          db ??= await bounded(openClipLibrary(), 5000, "Waveform library", late => late.close());
          const original = await readEditorClip<StoredClip>(db, m.id, abort.signal);
          if (!original || !live || abort.signal.aborted) { waveformAttempted.current.delete(m.id); continue; }
          const peaks = await runEditorQuietMediaWork(abort.signal, () => playbackActive.current,
            attemptSignal => editorMediaWorkQueue.run(
              () => analyseWaveformForTimeline(original, m.duration, attemptSignal), attemptSignal));
          const decision = editorWaveformDecision(peaks, !live || abort.signal.aborted);
          if (decision === "cancel") { waveformAttempted.current.delete(m.id); break; }
          if (decision === "retry") {
            // Transient codec/storage failure: retry on a later timeline edit,
            // never in a tight decode loop on this WebView paint.
            waveformAttempted.current.delete(m.id);
            continue;
          }
          if (peaks && peaks.length > 0) {
            analysisCache.set(m.id, { duration: m.duration, peaks, sourceKey: m.sourceKey });
            setMedia(current => current.map(entry => entry.id === m.id ? { ...entry, peaks } : entry));
          }
        } catch {
          waveformAttempted.current.delete(m.id);
          // A failed waveform never hides the original video or audio.
        }
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
    })().finally(() => { db?.close(); });
    return () => { live = false; abort.abort(); };
  }, [mediaSourceKey, timelineWaveformKey]);
  // The original media or timeline can change without unmounting Editor.
  // Revoke only disposable proxy URLs whose clip is no longer in use or whose
  // original source changed. Never revoke original media URLs here.
  useEffect(() => {
    const needed = new Set<string>(JSON.parse(timelineVideoKey) as string[]);
    const sources = new Map(media.filter(m => m.kind === "video" && needed.has(m.id))
      .map(m => [m.id, m.url] as const));
    const stale = staleEditorProxyIds(proxyHandles.current, sources);
    if (stale.length === 0) return;
    for (const id of stale) {
      const handle = proxyHandles.current.get(id);
      if (!handle) continue;
      URL.revokeObjectURL(handle.proxyUrl);
      proxyUrls.current.delete(handle.proxyUrl);
      proxyHandles.current.delete(id);
      loadedProxyIds.current.delete(id);
      // A replaced source with the same clip id requires fresh thumbnails.
      thumbCache.delete(id);
    }
    setProxies(current => {
      const next = { ...current };
      for (const id of stale) delete next[id];
      return next;
    });
    setThumbs(current => {
      const next = { ...current };
      for (const id of stale) delete next[id];
      return next;
    });
  }, [mediaSourceKey, timelineVideoKey]);
  useEffect(() => {
    const abort = new AbortController();
    let live = true;
    const clear = () => {
      abort.abort();
      proxyUrls.current.forEach((url) => URL.revokeObjectURL(url));
      proxyUrls.current.clear();
      proxyHandles.current.clear();
      loadedProxyIds.current.clear();
      setProxies({});
      setThumbs({});
      // Start a fresh AbortController on the next render; the cleared cache
      // must regenerate thumbnails/proxies when the user keeps editing.
      setCacheRevision(n => n + 1);
    };
    window.addEventListener("multicam-preview-cache-cleared", clear);
    const neededIds = new Set<string>(JSON.parse(timelineVideoKey) as string[]);
    void (async () => {
      // One decoder pipeline at a time. Previously thumbnail seekers and
      // full-length proxy encoders ran concurrently for every clip, exhausting
      // GPU/MediaCodec capacity when Android switches between app sections.
      for (const m of media) {
        if (!live || abort.signal.aborted) return;
        if (m.kind !== "video" || !neededIds.has(m.id)) continue;
        try {
          let frames = thumbCache.get(m.id);
          if (!frames) {
            // Android 9 WebView 124 can stall when thumbnail decoder setup
            // collides with first Editor interactions or the preview renderer.
            if (!(await waitForEditorResponsiveIdle(abort.signal))) return;
            // The cooperative worker itself waits for quiet playback.
            // Do not delay another 1.5 seconds here or create a duplicate gate.
            if (!live || abort.signal.aborted) return;
            frames = await runEditorQuietMediaWork(abort.signal, () => playbackActive.current,
              attemptSignal => editorMediaWorkQueue.run(
                () => makeThumbs(m.url, m.duration, 10, attemptSignal), attemptSignal));
            if (frames?.length && !abort.signal.aborted) thumbCache.set(m.id, frames);
          }
          if (!live || abort.signal.aborted) return;
          setThumbs(cur => cur[m.id] === frames ? cur : { ...cur, [m.id]: frames ?? [] });
        } catch { /* An undecodable thumbnail never hides the original clip. */ }
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
      for (const m of media) {
        if (!live || abort.signal.aborted) return;
        if (m.kind !== "video" || !neededIds.has(m.id) || loadedProxyIds.current.has(m.id)) continue;
        // 30min/1h/2h originals stay directly editable. Do not spin another
        // full-length decoder+encoder on the UI WebView merely for scrubbing.
        // This never trims video or affects original-quality export.
        if (!shouldAutoEncodeFullProxy(m.duration)) continue;
        try {
          // A full second 24fps encoder must not initialize during Editor
          // first paint. Wait for responsive frames without removing proxies.
          if (!(await waitForEditorResponsiveIdle(abort.signal))) return;
          // The cooperative worker defers this second real-time encoder
          // until input is quiet. Do not double the idle delay on every clip.
          if (!live || abort.signal.aborted) return;
          const blob = await runEditorQuietMediaWork(abort.signal, () => playbackActive.current,
            attemptSignal => editorMediaWorkQueue.run(
              () => generateProxy(`${m.id}:${m.sourceKey}`, m.url, attemptSignal), attemptSignal));
          if (blob && live && !abort.signal.aborted) {
            const url = URL.createObjectURL(blob);
            proxyUrls.current.add(url);
            proxyHandles.current.set(m.id, { sourceUrl: m.url, proxyUrl: url });
            loadedProxyIds.current.add(m.id);
            setProxies(cur => ({ ...cur, [m.id]: url }));
          }
        } catch { /* Originals remain playable when proxy encoding fails. */ }
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
    })();
    return () => {
      live = false;
      abort.abort();
      window.removeEventListener("multicam-preview-cache-cleared", clear);
    };
  }, [mediaSourceKey, timelineVideoKey, cacheRevision]);
  useEffect(() => () => proxyUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);
  useEffect(() => {
    const now = new Set(media.map((m) => m.url));
    urlsRef.current.forEach((u) => { if (!now.has(u)) URL.revokeObjectURL(u); });
    urlsRef.current = now;
  }, [media]);
  useEffect(() => () => urlsRef.current.forEach((u) => URL.revokeObjectURL(u)), []);
  useEffect(() => { setStore({ exportMix: { excludedAudio: Object.keys(muted).filter((k) => muted[k]), hiddenVideo: Object.keys(hidden).filter((k) => hidden[k]) } }); }, [muted, hidden, setStore]);

  const mediaEnd = useMemo(() => Math.max(0, ...items.map(i => i.start + len(i))), [items]);
  const total = Math.max(10, mediaEnd);
  // A recovered playhead can outlive a deleted/trimmed clip. Clamp against
  // the restored timeline, never seek to a nonexistent media position.
  useEffect(() => { setT((current) => Math.max(0, Math.min(current, total))); }, [total]);
  const first = 0;
  const [aspOpen, setAspOpen] = useState(false); const [snap, setSnap] = useState<{ v: boolean; h: boolean }>({ v: false, h: false }); const tlRef = useRef<HTMLDivElement>(null); const [tlW, setTlW] = useState(0);
  useEffect(() => {
    const el = tlRef.current; if (!el) return;
    return observeEditorGeometry([el], () => setTlW(el.clientWidth));
  }, []);
  const { vTracks, aTracks, setVTracks, setATracks, addTrack } = useTimelineTracks({
    video: initialEditorProject.vTracks, audio: initialEditorProject.aTracks,
  });
  const [transitions, setTransitions] = useState<Transition[]>(() => initialEditorProject.transitions as unknown as Transition[]); const [selTr, setSelTr] = useState<string | null>(()=>initialEditorProject.selectedTransitionId??null);
  // Preserve the editor timeline across fold-driven Activity/WebView
  // recreation. Only local metadata; original media stays in IndexedDB.
  const latestProject = useRef({items,overlays,transitions,hidden,muted,vTracks,aTracks,selectedItemId:selected,selectedTransitionId:selTr,selectedOverlayId:editing,pinMonitor:pinMon,pinTimeline:pinTl,timelineZoom:preferredZoom,editorPanel:panel,transitionCategory:trCat,cropDraft:cropFor&&cropDraft?{itemId:cropFor,...cropDraft}:null});
  latestProject.current = {items,overlays,transitions,hidden,muted,vTracks,aTracks,selectedItemId:selected,selectedTransitionId:selTr,selectedOverlayId:editing,pinMonitor:pinMon,pinTimeline:pinTl,timelineZoom:preferredZoom,editorPanel:panel,transitionCategory:trCat,cropDraft:cropFor&&cropDraft?{itemId:cropFor,...cropDraft}:null};
  const projectWriteTimer = useRef<number | null>(null);
  const projectDirty = useRef(false);
  // A restored project is not a user edit. Avoid disk I/O on every entry,
  // including the repeated mount-effect invocation in React StrictMode.
  const projectRevision = [items,overlays,transitions,hidden,muted,vTracks,aTracks,selected,selTr,editing,pinMon,pinTl,preferredZoom,panel,trCat,cropFor,cropDraft] as const;
  const lastScheduledRevision = useRef(projectRevision);
  const flushEditorProject = useCallback(() => {
    if (projectWriteTimer.current !== null) window.clearTimeout(projectWriteTimer.current);
    projectWriteTimer.current = null;
    if (!projectDirty.current) return;
    projectDirty.current = !saveEditorProject(latestProject.current);
  }, []);
  useEffect(() => {
    // On each timeline edit, update the deadline; do not serialize the whole
    // project in an effect cleanup. React runs that cleanup on *every* edit,
    // which previously defeated the 400ms debounce and stalled WebView.
    if (projectRevision.every((value,index) => Object.is(value,lastScheduledRevision.current[index]))) return;
    lastScheduledRevision.current = projectRevision;
    projectDirty.current = true;
    if (projectWriteTimer.current !== null) window.clearTimeout(projectWriteTimer.current);
    projectWriteTimer.current = window.setTimeout(flushEditorProject, 400);
  }, [items,overlays,transitions,hidden,muted,vTracks,aTracks,selected,selTr,editing,pinMon,pinTl,preferredZoom,panel,trCat,cropFor,cropDraft,flushEditorProject]);
  useEffect(() => {
    const onHidden = () => { if (document.hidden) flushEditorProject(); };
    window.addEventListener("pagehide", flushEditorProject);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flushEditorProject);
      document.removeEventListener("visibilitychange", onHidden);
      // Unmount runs inside the React navigation commit. Defer JSON.stringify
      // and localStorage until AFTER the new tab can paint. The module-level
      // queue keeps the unsaved snapshot accessible to an immediate remount,
      // while pagehide synchronously flushes for Android process teardown.
      if (projectWriteTimer.current !== null) window.clearTimeout(projectWriteTimer.current);
      projectWriteTimer.current = null;
      if (projectDirty.current) {
        projectDirty.current = false;
        queueEditorProjectSave(latestProject.current);
      }
    };
  }, [flushEditorProject]);
  // Keep the editor's strongly typed color controls while providing the
  // renderer with an explicit plain numeric adjustment map.
  const renderItems = useMemo(() => items.map(item => {
    const {color, crop, ...source} = item;
    return {
      ...source,
      ...(crop ? {crop} : {}),
      ...(color ? {color: Object.fromEntries(Object.entries(color)) as Record<string,number>} : {}),
    };
  }), [items]);
  const [ghost, setGhost] = useState<{ type: string; x: number; y: number } | null>(null); const [dropErr, setDropErr] = useState("");
  const workspaceRef = useRef<HTMLElement>(null);
  const monRef = useRef<HTMLDivElement>(null); const timelineBlockRef = useRef<HTMLDivElement>(null);
  const pinPositions = useRef<{monitor:number|null;timeline:number|null}>({monitor:null,timeline:null});
  const laneRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [addOpen, setAddOpen] = useState(false); const [importErr, setImportErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null); const pendingRef = useRef<{ id: string; track: number } | null>(null);
  const attachRef = useRef<{ kind: TrackKind; track: number } | null>(null);
  const [attaching, setAttaching] = useState(false);
  const attachMedia = useCallback((kind: TrackKind, track: number) => {
    attachRef.current = { kind, track };
    if (fileRef.current) {
      fileRef.current.accept = kind === "video" ? "video/*" : "audio/*";
      fileRef.current.click();
    }
  }, []);
  // Both pins refer to the same real vertical scrollport. Capture the
  // on-screen position on activation, without changing either panel's box.
  // Two sticky insets keep that position on scrolling in either direction.
  useLayoutEffect(() => {
    const workspace=workspaceRef.current, m=monRef.current, tl=timelineBlockRef.current;
    const scroll=workspace?.closest<HTMLElement>(".app-scroll");
    if(!workspace||!m||!tl||!scroll)return;
    const h=scroll.querySelector<HTMLElement>(".app-header");
    const anchors=pinPositions.current;
    const clear=(element:HTMLElement)=>{
      delete element.dataset["editorPinActive"];
      element.style.removeProperty("--editor-pin-top");
      element.style.removeProperty("--editor-pin-bottom");
    };
    if(!pinMon){anchors.monitor=null;clear(m);}
    if(!pinTl){anchors.timeline=null;clear(tl);}
    if(!pinMon&&!pinTl)return;
    const measure=()=>{
      const root=document.documentElement;
      // Keep the established compact/fold safety rule: do not trap all
      // usable space behind pinned blocks on a genuinely tiny pane.
      if(root.dataset["windowHeight"]==="short"||root.dataset["foldWorkspace"]==="pane"){
        clear(m);clear(tl);return;
      }
      const origin=scroll.getBoundingClientRect().top+scroll.clientTop;
      const height=scroll.clientHeight;
      const floor=Math.max(0,h?h.getBoundingClientRect().bottom-origin:0);
      const mr=m.getBoundingClientRect(), tr=tl.getBoundingClientRect();
      const mh=mr.height, th=tr.height;
      if(height<=floor||mh<=0||th<=0)return;
      if(pinMon&&anchors.monitor===null)anchors.monitor=mr.top-origin;
      if(pinTl&&anchors.timeline===null)anchors.timeline=tr.top-origin;
      const available=height-floor;
      const keepMonitor=pinMon&&mh<=available;
      const keepTimeline=pinTl&&th<=available&&(!keepMonitor||mh+th<=available);
      const clamp=(value:number,low:number,high:number)=>Math.min(Math.max(value,low),Math.max(low,high));
      const monitorTop=clamp(anchors.monitor??floor,floor,height-mh-(keepTimeline?th:0));
      const timelineFloor=keepMonitor?monitorTop+mh:floor;
      const timelineTop=clamp(anchors.timeline??timelineFloor,timelineFloor,height-th);
      const apply=(element:HTMLElement,enabled:boolean,top:number,panelHeight:number)=>{
        if(!enabled){clear(element);return;}
        element.style.setProperty("--editor-pin-top",top+"px");
        element.style.setProperty("--editor-pin-bottom",Math.max(0,height-top-panelHeight)+"px");
        element.dataset["editorPinActive"]="true";
      };
      apply(m,keepMonitor,monitorTop,mh);
      apply(tl,keepTimeline,timelineTop,th);
    };
    measure();
    return observeEditorGeometry([h,m,tl,workspace,scroll],measure);
  }, [pinMon,pinTl]);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);

  const addMedia = (m: Media, forceTrack?: number) => setItems((cur) => {
    const max = m.kind === "audio" ? aTracks : vTracks;
    const track = Math.min(max, Math.max(1, forceTrack ?? m.camera));
    const end = Math.max(0, ...cur.filter((i) => i.kind === m.kind && i.track === track).map((i) => i.start + len(i)));
    return [...cur, { id: uid(), mediaId: m.id, kind: m.kind, track, start: end, in: 0, out: m.duration, speed: 1, reverse: false, scale: 100, posX: 0, opacity: 100, look: "Без цвета" }];
  });

  useEffect(() => {
    const p = pendingRef.current; if (!p) return;
    const m = media.find((x) => x.id === p.id); if (!m) return;
    pendingRef.current = null; addMedia(m, p.track);
  }, [media]);
  const importFile = async (file?: File) => {
    const requested = attachRef.current; attachRef.current = null;
    setAddOpen(false); setImportErr(""); if (!file) return;
    const kind = file.type.startsWith("audio") ? "audio" : file.type.startsWith("video") ? "video" : null;
    if (!kind) { setImportErr("Поддерживаются только видео и аудио файлы"); return; }
    if (requested && requested.kind !== kind) { setImportErr("Выберите файл нужного типа для этой дорожки"); return; }
    const track = requested ? requested.track : selItem && selItem.kind === kind ? selItem.track : 1;
    const id = `import-${uid()}`;
    setAttaching(true);
    try {
      // Probe ONLY metadata while the user imports, then persist it alongside
      // the untouched original. A missing/unsupported decoder never blocks
      // saving: the Editor retains its existing metadata fallback.
      const duration = await probeEditorImportDuration(file, kind);
      await saveClip({ id, createdAt: Date.now(), camera: track, blob: file, kind,
        name: file.name, ...(duration === null ? {} : {duration}) });
      pendingRef.current = { id, track };
      window.dispatchEvent(new Event("multicam-clips-changed"));
    } catch { setImportErr("Не удалось сохранить файл в хранилище"); }
    finally { setAttaching(false); }
  };

  // The indicator runs independently at display refresh rate; heavy preview state runs at 30 Hz.
  const timeRef = useRef(t); timeRef.current = t;
  useEffect(() => {
    const timer = window.setTimeout(() => setStore({ playhead: t }), 400);
    return () => window.clearTimeout(timer);
  }, [t, setStore]);
  useEffect(() => {
    const flush = () => setStore({ playhead: timeRef.current });
    const hidden = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [setStore]);
  const playheadLine = useRef<HTMLDivElement>(null); const playheadHandle = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!playing) return;
    let raf = 0; let last = performance.now(); let publish = last; let clock = timeRef.current;
    const tick = (now: number) => {
      clock = Math.min(total, clock + (now - last) / 1000); last = now;
      const left = `${HEAD + clock * zoom}px`;
      if (playheadLine.current) playheadLine.current.style.left = left;
      if (playheadHandle.current) playheadHandle.current.style.left = left;
      if (now - publish >= 33 || clock >= total) { publish = now; setT(clock); }
      if (clock >= total) { setPlaying(false); return; }
      raf = requestAnimationFrame(tick);
    };
    const hidden = () => { if (document.hidden) { setT(clock); setPlaying(false); } };
    document.addEventListener("visibilitychange", hidden);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", hidden); };
  }, [playing, total, zoom]);

  const active = useMemo(() => [...items].filter((i) => i.kind === "video" && !hidden[`v${i.track}`] && t >= i.start && t < i.start + len(i)).sort((a, b) => a.track - b.track)[0] ?? null, [items, t, hidden]);
  // Never scan the entire project INSIDE every visible-clip check (quadratic
  // work when hundreds of clips are played/scrubbed across an hour).
  const selectedVideoId = useMemo(() => selectedVideoItemId(items, selected), [items,selected]);
  const detachedAudioIds = useMemo(() => detachedAudioMediaIds(items), [items]);
  const visibleVideos = useMemo(() => items.filter((i) => i.kind === "video" && !hidden[`v${i.track}`] && t >= i.start && t < i.start + len(i) && (!selectedVideoId || i.id === selectedVideoId)).sort((a,b)=>a.track-b.track),[items,t,hidden,selectedVideoId]);
  /** Items whose sound is heard: audio clips on unmuted lanes, and video clips with attached (not detached) audio on unmuted lanes. Visibility does not affect sound. */
  const audible = useMemo(() => items.filter((i) => i.kind === "audio" ? !muted[`a${i.track}`] : !muted[`v${i.track}`] && !detachedAudioIds.has(i.mediaId)), [items, muted, detachedAudioIds]);
  // A large timeline can contain hundreds of clips, but only overlapping
  // audio requires a live decoder. Mount just the current sources (and a short
  // warm-up interval) instead of keeping every hidden <audio> open in WebView.
  // Ordinary visible video already has a usable original audio stream. Do not
  // open an extra hidden <audio> decoder for those same bytes in old WebView.
  // Silent proxies, hidden/unselected video and detached audio keep their
  // existing independent original-source audio path.
  const sharedVideoAudioIds = useMemo(() =>
    sharedEditorVideoAudioIds(visibleVideos, audible, proxies),
    [visibleVideos, audible, proxies]);
  const activeAudible = useMemo(() => audible.filter(i =>
    t >= i.start - 0.5 && t < i.start + len(i) &&
    !sharedVideoAudioIds.has(i.id)), [audible, t, sharedVideoAudioIds]);
  const reversePreviewIds=new Set(activeAudible.filter(i=>i.kind==="audio"&&i.reverse&&mediaById.has(i.mediaId)).slice(0,MAX_REVERSE_PREVIEW_CLIPS).map(i=>i.id));

  const validTr = useMemo(() => transitions.filter((tr) => { const a = items.find((i) => i.id === tr.aId); const b = items.find((i) => i.id === tr.bId); return a && b && a.kind === "video" && b.kind === "video" && a.track === tr.track && b.track === tr.track && Math.abs(a.start + len(a) - b.start) < 0.15; }), [transitions, items]);
  const trStyle = useMemo<{ filter: string; transform: string; opacity: number; clip?: string }>(() => {
    const none = { filter: "", transform: "", opacity: 1 };
    if (!active) return none;
    for (const tr of validTr) {
      if (tr.track !== active.track) continue; const b = items.find((i) => i.id === tr.bId); if (!b) continue;
      const p = (t - (b.start - tr.dur / 2)) / tr.dur; if (p < 0 || p > 1) continue;
      const k = 1 - Math.abs(2 * p - 1); const dir = p < 0.5 ? -1 : 1;
      switch (tr.type) {
        case "dissolve": return { ...none, opacity: 1 - k * 0.7 };
        case "fade": return { ...none, opacity: 1 - k };
        case "flash": return { ...none, filter: `brightness(${1 + k * 3})` };
        case "slide": return { ...none, transform: `translateX(${dir * k * 40}%)` };
        case "wipe": return { ...none, clip: p < 0.5 ? `inset(0 ${k * 100}% 0 0)` : `inset(0 0 0 ${k * 100}%)` };
        case "zoom": return { ...none, transform: `scale(${1 + k * 0.5})` };
        case "blur": return { ...none, filter: `blur(${k * 14}px)` };
        case "glitch": return { ...none, filter: `hue-rotate(${k * 180}deg) saturate(${1 + k * 2})`, transform: `translateX(${(Math.round(t * 30) % 2 ? 1 : -1) * k * 6}%)` };
        case "spin": return { ...none, transform: `rotate(${dir * k * 180}deg) scale(${1 - k * 0.3})` };
        case "white": return { ...none, filter: `brightness(${1 + k * 2.5}) saturate(${1 - k})` };
        case "desat": return { ...none, filter: `grayscale(${k})` };
        case "dim": return { ...none, filter: `brightness(${1 - k * 0.65}) contrast(${1 + k * 0.3})` };
        case "slideV": return { ...none, transform: `translateY(${dir * k * 40}%)` };
        case "wipeV": return { ...none, clip: p < 0.5 ? `inset(0 0 ${k * 100}% 0)` : `inset(${k * 100}% 0 0 0)` };
        case "zoomOut": return { ...none, transform: `scale(${1 - k * 0.45})` };
        case "shake": { const f = Math.round(t * 30); return { ...none, transform: `translate(${(f % 2 ? 1 : -1) * k * 5}%, ${(f % 3 ? 1 : -1) * k * 4}%)` }; }
        case "invert": return { ...none, filter: `invert(${k})` };
        case "rainbow": return { ...none, filter: `hue-rotate(${k * 360}deg) saturate(${1 + k})` };
        case "iris": return { ...none, clip: `circle(${(1 - k) * 75}% at 50% 50%)` };
        case "diamond": { const r = (1 - k) * 100; return { ...none, clip: `polygon(50% ${50 - r}%, ${50 + r}% 50%, 50% ${50 + r}%, ${50 - r}% 50%)` }; }
        case "doors": return { ...none, clip: `inset(0 ${k * 50}% 0 ${k * 50}%)` };
        case "doorsV": return { ...none, clip: `inset(${k * 50}% 0 ${k * 50}% 0)` };
        case "corner": return { ...none, clip: `inset(0 ${k * 100}% ${k * 100}% 0)` };
        case "diagonal": { const d = (1 - k) * 200; return { ...none, clip: `polygon(0 0, ${d}% 0, 0 ${d}%)` }; }
        case "flip": return { ...none, transform: `perspective(700px) rotateY(${dir * k * 90}deg)` };
        case "flipV": return { ...none, transform: `perspective(700px) rotateX(${dir * k * 90}deg)` };
        case "cube": return { ...none, transform: `perspective(700px) translateX(${dir * k * 30}%) rotateY(${dir * k * 60}deg)` };
        case "tilt": return { ...none, transform: `rotate(${dir * k * 15}deg) scale(${1 + k * 0.25})` };
        case "swing": return { ...none, transform: `perspective(700px) rotateY(${dir * k * 45}deg) rotateZ(${dir * k * 6}deg)` };
        case "fold": return { ...none, transform: `scaleX(${1 - k * 0.95})` };
      }
    }
    return none;
  }, [active, validTr, items, t]);

  useEffect(() => {
    // Audio belongs to the original clip, not the silent scrubbing proxy.
    // Avoid re-seeking and starting a new decoder playback promise on every
    // 30 Hz timeline render. Only seek after an actual jump or sustained drift.
    for (const i of audible) {
      const el = audioRefs.current[i.id]; if (!el) continue;
      const inRange = t >= i.start && t < i.start + len(i);
      const target = i.in + (t - i.start) * i.speed;
      // Match the pitch-preserving tempo preparation used for export.
      if(i.kind==="audio"&&"preservesPitch" in el)el.preservesPitch=true;
      syncEditorAudioElement(el, target, i.speed, playing && inRange && !i.reverse);
    }
  }, [t, playing, audible]);

  const selItem = items.find((i) => i.id === selected) ?? null;
  const fx: Fx = selItem ?? items[0] ?? { speed: 1, reverse: false, scale: 100, posX: 0, opacity: 100, look: "Без цвета" };
  const applyFx = (patch: Partial<Fx>) => { if (selected) setItems((cur) => cur.map((i) => i.id === selected ? { ...i, ...patch } : i)); };

  const split = () => setItems((cur) => cur.flatMap((i) => {
    if (!(t > i.start && t < i.start + len(i)) || (selected && i.id !== selected)) return [i];
    const offset = (t - i.start) * i.speed;
    if(i.reverse){const cut=i.out-offset;return [{...i,in:cut},{...i,id:uid(),out:cut,start:t}];}
    const cut = i.in + offset;
    return [{ ...i, out: cut }, { ...i, id: uid(), in: cut, start: t }];
  }));
  const rippleDelete = () => {
    if (!selItem) return;
    const gap = len(selItem);
    setItems((cur) => cur.filter((i) => i.id !== selItem.id).map((i) => i.kind === selItem.kind && i.track === selItem.track && i.start > selItem.start ? { ...i, start: i.start - gap } : i));
    setSelected(null);
  };
  const deleteSelection = () => { if (selTr) { setTransitions((cur) => cur.filter((x) => x.id !== selTr)); setSelTr(null); } else rippleDelete(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { const target=e.target; if(e.defaultPrevented||e.isComposing||!(target instanceof HTMLElement)||target.isContentEditable||target.closest("input,textarea,select,[role=dialog],[aria-modal=true]")) return; if (e.key === "Delete" || e.key === "Backspace") { if (selTr || selected) { e.preventDefault(); deleteSelection(); } } };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });
  const detach = () => {
    if (!selItem || selItem.kind !== "video") return;
    const s0 = selItem.start; const e0 = selItem.start + len(selItem);
    if (items.some((i) => i.kind === "audio" && i.mediaId === selItem.mediaId && Math.abs(i.start - s0) < 0.01)) return;
    const free = (n: number) => !items.some((i) => i.kind === "audio" && i.track === n && i.start < e0 && i.start + len(i) > s0);
    const order = [selItem.track, ...Array.from({ length: aTracks }, (_, k) => k + 1).filter((n) => n !== selItem.track)].filter((n) => n <= aTracks);
    let track = order.find(free);
    if (!track) { track = aTracks + 1; setATracks(track); }
    const t2 = track;
    setItems((cur) => [...cur, { ...selItem, id: uid(), kind: "audio", track: t2 }]);
  };
  const applyTransition = (type:string,a:Item,b:Item) => {
    const tr: Transition = { id: uid(), track:a.track, aId:a.id, bId:b.id, type, dur:Math.min(1,len(a),len(b)) };
    setTransitions(cur=>[...cur.filter(x=>!(x.aId===a.id&&x.bId===b.id)),tr]);
    setDropErr(""); setSelTr(tr.id); setSelected(null);
  };
  const selectedTransitionTarget = useMemo(()=>transitionAfterSelected(items,selected),[items,selected]);
  const applySelectedTransition = (type:string) => {
    const pair=transitionAfterSelected(items,selected);
    if(!pair){setDropErr("Выберите видеоклип, за которым сразу следует другой видеоклип на той же дорожке.");return;}
    applyTransition(type,pair[0],pair[1]);
  };
  const startTrDrag = (type: string) => (e: React.PointerEvent) => {
    e.preventDefault(); setDropErr(""); setGhost({ type, x: e.clientX, y: e.clientY });
    const move = (ev: PointerEvent) => setGhost({ type, x: ev.clientX, y: ev.clientY });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setGhost(null);
      const entry = Object.entries(laneRefs.current).find(([, el]) => { if (!el) return false; const r = el.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; });
      if (!entry || !entry[0].startsWith("v")) { if (entry || Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) > 10) setDropErr("Отпустите переход на стыке двух видеоклипов"); return; }
      const track = Number(entry[0].slice(1)); const r = entry[1]!.getBoundingClientRect(); const at = (ev.clientX - r.left) / zoom;
      const clips = items.filter((i) => i.kind === "video" && i.track === track).sort((a, b) => a.start - b.start);
      let best: [Item, Item, number] | null = null;
      for (let k = 0; k < clips.length - 1; k++) { const a = clips[k]!, b = clips[k + 1]!; if (Math.abs(a.start + len(a) - b.start) >= 0.15) continue; const d = Math.abs(b.start - at); if (!best || d < best[2]) best = [a, b, d]; }
      if (!best || best[2] > Math.max(1, 30 / zoom)) { setDropErr("Отпустите переход точно между двумя соседними видеоклипами"); return; }
      const [a, b] = best;
      applyTransition(type,a,b);
    };
    dragRegistry.current?.register(move, up, () => setGhost(null));
  };
  const colorOf = (i: Item | null): ColorAdj => ({ ...ZERO_COLOR, ...(i?.color ?? {}) });
  const setColor = (k: ColorKey, v: number) => { if (selItem?.kind === "video") setItems((cur) => cur.map((i) => i.id === selItem.id ? { ...i, color: { ...colorOf(i), [k]: v } } : i)); };

  const generateSubs = async () => {
    if (subState === "on") { setOverlays((o) => o.filter((x) => !x.subtitle)); setSubState("off"); return; }
    if (subState === "working") return;
    setSubState("working");
    await new Promise((r) => setTimeout(r, 30));
    const blocks: Overlay[] = [];
    for (const it of items.filter((i) => i.kind === "video")) {
      const m = mediaById.get(it.mediaId); if (!m?.peaks.length) continue;
      // Math.max(...peaks) overflows the JS argument stack on long recordings.
      // Yield every 4096 peaks so Settings taps remain serviceable, and keep
      // all detected subtitle regions. The feature and result are unchanged.
      let maximum=0;
      for(let idx=0;idx<m.peaks.length;idx++){
        maximum=Math.max(maximum,m.peaks[idx]??0);
        if(idx>0&&idx%4096===0)await new Promise<void>(r=>setTimeout(r,0));
      }
      const per=m.duration/m.peaks.length;
      const thr=Math.max(0.04,maximum*0.25);
      let startIdx=-1;
      for(let idx=0;idx<m.peaks.length;idx++){
        const p=m.peaks[idx]??0;
        const loud=p>=thr;
        if(loud&&startIdx<0)startIdx=idx;
        if((!loud||idx===m.peaks.length-1)&&startIdx>=0){
          const s=startIdx*per; const e=(idx+1)*per;startIdx=-1;
          if(e-s>=0.4&&s>=it.in&&s<=it.out){
            blocks.push({id:uid(),text:`Реплика ${blocks.length+1}`,x:50,y:84,size:18,color:"#ffffff",bg:true,font:FONTS[0]!,start:it.start+(s-it.in)/it.speed,end:it.start+(e-it.in)/it.speed,subtitle:true});
          }
        }
        if(idx>0&&idx%4096===0)await new Promise<void>(r=>setTimeout(r,0));
      }
    }
    setOverlays(o=>[...o.filter(x=>!x.subtitle),...blocks]);
    setSubState(blocks.length?"on":"off");
  };

  const dragOverlay = (id: string) => (e: React.PointerEvent) => {
    const box = previewRef.current?.getBoundingClientRect(); if (!box) return;
    e.stopPropagation(); const sx = e.clientX; const sy = e.clientY; let moved = false;
    const move = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) moved = true; if (!moved) return; setOverlays((o) => o.map((x) => x.id === id ? { ...x, x: Math.min(98, Math.max(2, ((ev.clientX - box.left) / box.width) * 100)), y: Math.min(98, Math.max(2, ((ev.clientY - box.top) / box.height) * 100)) } : x)); };
    const up = () => { setSnap({ v: false, h: false }); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (!moved) setEditing(id); };
    dragRegistry.current?.register(move, up, () => setSnap({ v: false, h: false }));
  };

  const dragItem = (it: Item) => (e: React.PointerEvent) => {
    e.stopPropagation(); const sx = e.clientX; const sy = e.clientY; const orig = { start: it.start, track: it.track }; let moved = false;
    const hold = window.setTimeout(() => { if (!moved) { setSelected(it.id); setSelTr(null); navigator.vibrate?.(30); } }, 450);
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) { moved = true; window.clearTimeout(hold); }
      if (!moved) return;
      const start = Math.max(0, orig.start + (ev.clientX - sx) / zoom);
      const track = Math.min(it.kind === "audio" ? aTracks : vTracks, Math.max(1, orig.track + Math.round((ev.clientY - sy) / ROW)));
      setItems((cur) => cur.map((x) => x.id === it.id ? { ...x, start, track } : x));
    };
    const up = () => { window.clearTimeout(hold); if (!moved) { setSelected(it.id); setSelTr(null); } window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    dragRegistry.current?.register(move, up, () => window.clearTimeout(hold));
  };

  const editOverlay = overlays.find((o) => o.id === editing) ?? null;
  const patchOverlay = (patch: Partial<Overlay>) => setOverlays((o) => o.map((x) => x.id === editing || (editOverlay?.subtitle && x.subtitle && !("text" in patch)) ? { ...x, ...patch } : x));
  const lanes = trackLanes({ video: vTracks, audio: aTracks });

  useEffect(() => {
    const token=Symbol("mounted editor");
    return registerEditorRender(token, async (config, signal, progress) => {
      const entry=items[0];
      const source=entry && mediaById.get(entry.mediaId);
      const choice=canExportOriginalClip(items,overlays.length,transitions.length,
        source?.duration ?? 0,config,{hidden:!!hidden[`v${entry?.track}`],muted:!!muted[`v${entry?.track}`]});
      if(config.outputMode==="original"&&!choice.allowed)throw Error(choice.reason);
      const renderRequested=config.outputMode==="render"||!choice.allowed;
      const videoItems=items.filter(i=>i.kind==="video");
      const reverseEntry=videoItems.length===1?videoItems[0]:undefined;
      const audioTail=hasAudibleVideoTail(renderItems,muted),titleTail=hasVideoTitleTail(renderItems,overlays);
      const pitchFallback=renderRequested&&requiresWindowedPitch(renderItems,muted,()=>{
        try{return configureEditorMediaPitch(document.createElement("video"),2);}
        catch{return false;}
      });
      const windowed=renderRequested&&(pitchFallback||videoItems.some(i=>i.reverse)||hasVideoTimelineGap(videoItems)||(hasShortVideoInterval(videoItems)&&(items.length>=2||!!muted[`v${reverseEntry?.track}`]||!!hidden[`v${reverseEntry?.track}`]))||audioTail||titleTail||requiresWindowedHighRate(config)||requiresWindowedColor(renderItems,config)||requiresWindowedComposite(videoItems,config));
      const large2kSource=renderRequested&&!windowed&&await needsWindowed2kSources(videoItems,config,async id=>{
        const original=await awaitEditorExportStep(readPersistedClip(id),13500,signal,"Исходное видео не загрузилось.");
        return verifyDecodedVideoBlob(original.blob,signal,8500);
      },signal);
      if(windowed||large2kSource){
        const plan=reverseEntry?.reverse&&reverseEntry.start===0&&!audioTail&&!titleTail?planReverseVideo(renderItems,overlays,transitions.length,!!muted[`v${reverseEntry.track}`],!!hidden[`v${reverseEntry.track}`],config,muted):planReverseTimeline(renderItems,overlays,transitions,muted,hidden,config,large2kSource,pitchFallback);
        const file=await readPersistedClip(plan.part.segment.mediaId);
        if(signal.aborted)throw Error("Экспорт отменён");
        return renderReverseVideo(plan,file.blob,file.duration??mediaById.get(plan.part.segment.mediaId)?.duration,signal,progress,async mediaId=>{
          const audioFile=await readPersistedClip(mediaId);
          if(signal.aborted)throw Error("Экспорт отменён");
          return {blob:audioFile.blob,duration:audioFile.duration??mediaById.get(mediaId)?.duration??0};
        });
      }
      if (renderRequested && (items.length>=2 || (entry?.kind==="video"&&(muted[`v${entry.track}`]||hidden[`v${entry.track}`])))) {
        webmOutputSize(config);
        const plan=planSequentialVideoRender(renderItems,overlays,transitions,muted,hidden);
        if(signal.aborted)throw Error("Экспорт отменён");
        return renderSequentialVideoWebm(plan,async index=>{
          const part=plan.parts[index];
          if(!part||signal.aborted)throw Error("Экспорт отменён");
          const file=await readPersistedClip(part.segment.mediaId);
          if(signal.aborted)throw Error("Экспорт отменён");
          return {blob:file.blob,duration:file.duration};
        },config,signal,progress,async mediaId=>{
          const source=await readPersistedClip(mediaId);
          if(signal.aborted)throw Error("Экспорт отменён");
          return {blob:source.blob,duration:source.duration??mediaById.get(mediaId)?.duration??0};
        });
      }
      if (renderRequested) {
        const plan=planSimpleVideoRender(renderItems,overlays,transitions.length,
          !!muted[`v${entry?.track}`],!!hidden[`v${entry?.track}`]);
        if(!entry)throw Error("Исходный клип не найден");
        webmOutputSize(config);
        const persisted=await readPersistedClip(entry.mediaId);
        return renderSimpleVideoWebm(plan,persisted.blob,config,signal,progress,persisted.duration);
      }
      if (!source || !entry || signal.aborted) throw new Error("Видео недоступно или экспорт отменён");
      const saved=await readPersistedClip(entry.mediaId);
      if (signal.aborted) throw new Error("Экспорт отменён");
      const mime=saved.blob.type.toLowerCase();
      if (!mime.startsWith("video/")) throw new Error("Источник не является видеофайлом");
      // This is an actual original video file with its original sound, not
      // transcoding or a video containing unapplied editing parameters.
      progress(100);
      return {blob:saved.blob,filename:`multicam-original-${Date.now()}.${mime.includes("mp4")?"mp4":"webm"}`};
    });
  },[items,overlays,transitions,mediaById,hidden,muted]);
  const aspect = useMulticamStore((x) => x.aspect);
  const ratio = ASPECTS.find((a) => a[0] === aspect)?.[2] ?? 16 / 9;
  const cropItem = items.find((i) => i.id === cropFor && i.kind === "video") ?? null;
  useEffect(()=>{if(cropFor&&!cropItem){setCropFor(null);setCropDraft(null);}},[cropFor,cropItem]);
  const startCrop = () => { if (selItem?.kind !== "video") return; setPlaying(false); setEditing(null); setCropFor(selItem.id); setCropDraft({ ...(selItem.crop ?? FULL_CROP) }); if (!(t >= selItem.start && t < selItem.start + len(selItem))) setT(selItem.start); };
  const applyCrop = () => { if (cropFor && cropDraft) { const full = cropDraft.x <= 0.01 && cropDraft.y <= 0.01 && cropDraft.w >= 99.99 && cropDraft.h >= 99.99; setItems((cur) => cur.map((i) => i.id === cropFor ? { ...i, crop: full ? undefined : { ...cropDraft } } : i)); } setCropFor(null); setCropDraft(null); };
  const cancelCrop = () => { setCropFor(null); setCropDraft(null); };
  // Equivalent normalized controls for keyboard, TalkBack and tiny panes.
  // They edit only the existing draft; Apply remains the sole commit action.
  const adjustCrop = (axis:keyof CropBox,value:number) => {
    if(!Number.isFinite(value))return;
    setCropDraft(current=>{
      if(!current)return current;
      const next={...current};
      if(axis==="w"||axis==="h"){
        const origin=axis==="w"?"x":"y";
        next[axis]=Math.min(100,Math.max(10,value));
        next[origin]=Math.max(0,Math.min(next[origin],100-next[axis]));
      }else{
        const size=axis==="x"?"w":"h";
        next[axis]=Math.max(0,Math.min(value,100-next[size]));
      }
      return next;
    });
    setSnap({v:false,h:false});
  };
    const cropDrag = (mode: string) => (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const box = previewRef.current?.getBoundingClientRect(); if (!box || !cropDraft || ![box.left,box.top,box.width,box.height].every(Number.isFinite) || box.width<=0 || box.height<=0) return;
    const start = { ...cropDraft }; const sx = e.clientX; const sy = e.clientY; const MIN = 10;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const move = (ev: PointerEvent) => {
      // A fold/rotation during the gesture invalidates its old pixel basis.
      // Keep the last valid normalized draft; a new gesture uses new bounds.
      const current=previewRef.current?.getBoundingClientRect();
      if(!current||![current.left,current.top,current.width,current.height,ev.clientX,ev.clientY].every(Number.isFinite)||Math.abs(current.left-box.left)>.5||Math.abs(current.top-box.top)>.5||Math.abs(current.width-box.width)>.5||Math.abs(current.height-box.height)>.5){dragRegistry.current?.dispose();return;}
      const dx = ((ev.clientX - sx) / box.width) * 100; const dy = ((ev.clientY - sy) / box.height) * 100;
      let { x, y, w, h } = start;
      if (mode === "move") { x = clamp(x + dx, 0, 100 - w); y = clamp(y + dy, 0, 100 - h); const SN = 2.5; const sv = Math.abs(x + w / 2 - 50) < SN, sh = Math.abs(y + h / 2 - 50) < SN; if (sv) x = 50 - w / 2; if (sh) y = 50 - h / 2; if (x < SN) x = 0; if (y < SN) y = 0; if (100 - x - w < SN) x = 100 - w; if (100 - y - h < SN) y = 100 - h; setSnap({ v: sv, h: sh }); }
      else {
        if (mode.includes("l")) { const nx = clamp(start.x + dx, 0, start.x + start.w - MIN); w = start.w + (start.x - nx); x = nx; }
        if (mode.includes("r")) w = clamp(start.w + dx, MIN, 100 - start.x);
        if (mode.includes("t")) { const ny = clamp(start.y + dy, 0, start.y + start.h - MIN); h = start.h + (start.y - ny); y = ny; }
        if (mode.includes("b")) h = clamp(start.h + dy, MIN, 100 - start.y);
      }
      setCropDraft({ x, y, w, h });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    dragRegistry.current?.register(move, up, () => setSnap({ v: false, h: false }));
  };
  const minZoom = timelineMinZoom(tlW, total);
  const rulerTicks = useMemo(() => visibleRulerTicks(total, zoom, scrollX, tlW, HEAD), [total, zoom, scrollX, tlW]);
  useEffect(() => { setZoom(resolveTimelineZoom(preferredZoom,minZoom)); }, [minZoom,preferredZoom]);
  useLayoutEffect(() => {
    if (loading || tlW <= 0 || zoom < minZoom || !items.length) return;
    const timeline = tlRef.current;
    if (!timeline) return;
    const savedTime = restoredScroll.current
      ? lastTimelineView.current.left / lastTimelineView.current.zoom
      : readTimelineAnchor();
    if (savedTime !== null) {
      timeline.scrollLeft = scrollForTimelineAnchor(savedTime,zoom,timeline.clientWidth,timeline.scrollWidth);
      // Keep the intended content anchor if a wider viewport clamps the
      // actual scroll. A genuine user scroll below replaces it.
      lastTimelineView.current = {left:savedTime*zoom,zoom};
    } else lastTimelineView.current = {left:timeline.scrollLeft,zoom};
    if(scrollSaveTimer.current!==null){window.clearTimeout(scrollSaveTimer.current);scrollSaveTimer.current=null;}
    appliedTimelineLeft.current=timeline.scrollLeft;
    timelineViewport.current={width:timeline.clientWidth,scrollWidth:timeline.scrollWidth,
      left:lastTimelineView.current.left,zoom};
    setScrollX(timeline.scrollLeft);
    restoredScroll.current=true;
  }, [tlW, zoom, minZoom, mediaEnd, items.length, loading]);
  useEffect(() => {
    const flush = () => {
      if (restoredScroll.current)
        saveTimelineAnchor(lastTimelineView.current.left, lastTimelineView.current.zoom);
    };
    const hidden = () => { if (document.hidden) flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
      flush();
    };
  }, []);
  const zoomPos = minZoom>=600 ? 0 : Math.round((Math.log(Math.max(zoom, minZoom) / minZoom) / Math.log(600 / minZoom)) * 100);
  const scrub = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault(); setPlaying(false);
    const at = (x: number) => { const r = rulerRef.current?.getBoundingClientRect(); if (r) setT(timelineTime(x - r.left, zoom, total)); };
    at(e.clientX);
    const move = (ev: PointerEvent) => at(ev.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    dragRegistry.current?.register(move, up);
  };
  const navigationItems=useMemo(()=>timelineNavigationItems(items),[items]);
  const navigateToClip=(id:string)=>{
    const clip=navigationItems.find(i=>i.id===id);if(!clip)return;
    setPlaying(false);setSelected(clip.id);setSelTr(null);setT(Math.min(total,clip.start));
    const el=tlRef.current;
    if(el&&el.clientWidth>0&&el.scrollWidth>0){
      el.scrollLeft=timelineRevealClip(clip.start,zoom,el.scrollLeft,el.clientWidth,HEAD);
      const left=el.scrollLeft;
      lastTimelineView.current={left,zoom};
      timelineViewport.current={width:el.clientWidth,scrollWidth:el.scrollWidth,left,zoom};
      appliedTimelineLeft.current=left;
      setScrollX(left);
    }
  };
  const previousClip=adjacentTimelineItem(navigationItems,selected,-1),nextClip=adjacentTimelineItem(navigationItems,selected,1);
  // Lanes do not depend on the playhead, so they are memoised and skipped during 60 fps playback re-renders.
  const laneEls = useMemo(() => lanes.map((lane) => <div key={lane.key} className="timeline-lane relative flex border-b border-border" style={{ height: ROW }}>
    <div className="timeline-header sticky left-0 z-10 flex shrink-0 items-center gap-1 bg-timeline px-1" role="group" aria-label={`Дорожка ${lane.label}`} style={{ width: HEAD }}>
      <span className="timeline-lane-title min-w-0 flex-1 text-[11px] font-semibold">{lane.label}</span>
      <button type="button" className="timeline-track-add" title={`Добавить ${lane.kind === "video" ? "видео" : "аудио"} дорожку`} aria-label={`Добавить ${lane.kind === "video" ? "видео" : "аудио"} дорожку ${lane.track}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => addTrack(lane.kind)}><Plus className="size-3" /></button>
      {lane.kind === "video" && <button title={hidden[lane.key] ? "Показать видео" : "Скрыть видео"} aria-label={`${hidden[lane.key] ? "Показать" : "Скрыть"} ${lane.label}`} aria-pressed={!!hidden[lane.key]} onPointerDown={(e) => e.stopPropagation()} onClick={() => setHidden((m) => ({ ...m, [lane.key]: !m[lane.key] }))} className={`timeline-lane-toggle ${hidden[lane.key] ? "is-off text-record" : "text-foreground"}`}>{hidden[lane.key] ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}</button>}
      <button title={muted[lane.key] ? "Включить звук" : "Выключить звук"} aria-label={`${muted[lane.key] ? "Включить" : "Выключить"} звук дорожки ${lane.label}`} aria-pressed={!!muted[lane.key]} onPointerDown={(e) => e.stopPropagation()} onClick={() => setMuted((m) => ({ ...m, [lane.key]: !m[lane.key] }))} className={`timeline-lane-toggle ${muted[lane.key] ? "is-off text-record" : "text-foreground"}`}>{muted[lane.key] ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}</button>
    </div>
    <div className="relative min-w-0 flex-1" data-lane={lane.key} ref={(el) => { laneRefs.current[lane.key] = el; }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); attachRef.current = { kind: lane.kind, track: lane.track }; void importFile(e.dataTransfer.files[0]); }}>
      {!items.some((i) => i.track === lane.track && i.kind === lane.kind) &&
        <Button variant="outline" size="sm" className="timeline-slot" disabled={attaching}
          aria-label={`Прикрепить медиа ${lane.label} ${lane.track}`}
          onPointerDown={(e) => e.stopPropagation()} onClick={() => attachMedia(lane.kind, lane.track)}>
          {lane.kind === "video" ? <ListVideo /> : <ListMusic />}<span>{attaching ? "Загрузка…" : "+ Медиа"}</span>
        </Button>}
      {items.filter((i) => i.track === lane.track && i.kind === lane.kind).map((i) => {
        const m = mediaById.get(i.mediaId); const w = Math.max(6, len(i) * zoom);
        const tiles = visibleTiles(HEAD + i.start * zoom, w, scrollX, tlW);
        const th = lane.kind === "video" ? thumbs[i.mediaId] : undefined; const n = th?.length && m ? Math.max(1, Math.ceil(w / TILE)) : 0;
        return <div key={i.id} role="button" tabIndex={0} aria-pressed={selected===i.id} aria-label={`${lane.label}: ${m?.name || i.mediaId}, ${i.start.toFixed(1)} с`} onKeyDown={(event)=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();setSelected(i.id);setSelTr(null);}}} onClick={event=>{if(event.detail===0){event.stopPropagation();setSelected(i.id);setSelTr(null);}}} onPointerDown={dragItem(i)} className={`timeline-clip absolute inset-y-1 cursor-grab overflow-hidden rounded [touch-action:none] ${lane.kind === "video" ? "bg-primary/30" : "bg-status/25"} ${selected === i.id ? "ring-2 ring-primary" : ""} ${(lane.kind === "video" ? hidden[lane.key] : muted[lane.key]) ? "opacity-40" : ""}`} style={{ left: i.start * zoom, width: w }}>
          {n > 0 && th && m && <div className="pointer-events-none absolute inset-0">{Array.from({ length: Math.max(0, tiles.end - tiles.first) }, (_, offset) => { const k = tiles.first + offset; const frac = (k + 0.5) / n; const src = i.reverse ? i.out - frac * (i.out - i.in) : i.in + frac * (i.out - i.in); const idx = Math.min(th.length - 1, Math.max(0, Math.floor((src / m.duration) * th.length))); return <img key={k} src={th[idx]} alt="" draggable={false} className="absolute h-full object-cover" style={{ left: k * TILE, width: TILE }} />; })}</div>}
          <svg className={`pointer-events-none absolute inset-x-0 bottom-0 w-full ${n > 0 ? "h-1/3 opacity-70" : "h-full"}`} preserveAspectRatio="none" viewBox="0 0 100 100">{m && m.peaks.length > 0 && visibleWaveformColumns(m.peaks, m.duration, i.in, i.out, i.reverse, i.start, w, zoom, scrollX, tlW, HEAD, TILE).map(column => <rect key={column.index} x={column.x} width={column.width} y={column.y} height={column.height} className="fill-foreground/60" />)}</svg>
          <span className="relative rounded-br bg-background px-1 text-[8px] font-semibold">{i.speed !== 1 && `${i.speed}× `}{i.reverse && "⟲"}</span>
        </div>; })}
      {lane.kind === "video" && validTr.filter((tr) => tr.track === lane.track).map((tr) => { const b = items.find((i) => i.id === tr.bId)!; return <button key={tr.id} aria-label={`Переход ${TR_NAME[tr.type]}`} title={TR_NAME[tr.type]} onPointerDown={(e) => { e.stopPropagation(); setSelTr(tr.id); setSelected(null); }} onClick={()=>{setSelTr(tr.id);setSelected(null);}} aria-pressed={selTr===tr.id} className={`absolute top-1/2 z-10 flex size-5 -translate-x-1/2 -translate-y-1/2 rotate-45 items-center justify-center rounded-sm border ${selTr === tr.id ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary" : "border-foreground/60 bg-background"}`} style={{ left: b.start * zoom }}><Blend className="size-3 -rotate-45" /></button>; })}
    </div>
  </div>),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [items, zoom, hidden, muted, selected, selTr, thumbs, mediaById, validTr, vTracks, aTracks, scrollX, tlW, addTrack, attachMedia, attaching]);

  return <section ref={workspaceRef} data-cropping={cropDraft&&cropItem?"true":undefined} className="editor-adaptive-workspace mb-2 min-w-0 space-y-2 px-3 pt-2 text-xs">
    <div ref={monRef} data-editor-pinned={pinMon?"true":undefined} className="editor-monitor-block relative">
    <EditorMonitorFrame onClick={() => { setEditing(null); setAspOpen(false); }}>
    <EditorMonitorCanvas ref={previewRef} ratio={ratio}>
      {visibleVideos.filter(i => needsEditorColorFilter(i.color)).map(i=><svg key={i.id} className="absolute size-0" aria-hidden><defs><ColorFilterDef id={`cc-${i.id}`} c={colorOf(i)} /></defs></svg>)}
      {activeAudible.map((i) => i.kind==="audio"&&i.reverse ? (reversePreviewIds.has(i.id)?<ReverseAudioPreview key={i.id} clipId={i.id} mediaId={i.mediaId} sourceKey={mediaById.get(i.mediaId)!.sourceKey} sourceDuration={mediaById.get(i.mediaId)!.duration} start={i.start} inPoint={i.in} outPoint={i.out} speed={i.speed} time={t} playing={playing} onStatus={reportReverseStatus}/>:null) : <audio key={i.id} ref={(el) => { if (el) audioRefs.current[i.id] = el; else delete audioRefs.current[i.id]; }} src={mediaById.get(i.mediaId)?.url} preload="metadata" className="hidden" />)}
      {visibleVideos.length ? visibleVideos.map((i,index)=><EditorVideoLayer key={i.id}
        source={proxies[i.mediaId] ?? mediaById.get(i.mediaId)?.url ?? ""}
        timelineTime={t} start={i.start} inPoint={i.in} outPoint={i.out}
        speed={i.speed} reverse={i.reverse} playing={playing}
        audioEnabled={sharedVideoAudioIds.has(i.id)}
        label={`Видео дорожки ${i.track}`}
        zIndex={index+1}
        style={{filter:editorVideoFilter(i.id, i.color, LOOKS[i.look], i.id === active?.id ? trStyle.filter : ""),
          opacity:(i.opacity/100)*(i.id === active?.id ? trStyle.opacity : 1),
          clipPath:i.id === active?.id ? trStyle.clip : undefined,
          transform:`translateX(${i.posX}%) scale(${i.scale/100}) ${i.id === active?.id ? trStyle.transform : ""} ${cropFor === i.id ? "" : cropTransform(i.crop)}`,
          transformOrigin:"50% 50%"}} />)
        : <div className="flex h-full items-center justify-center p-4 text-center text-muted-foreground">{loading ? "Загрузка клипов…" : "00:00.00"}</div>}
      {overlays.filter((o) => t >= o.start && t <= o.end).map((o) => <div key={o.id} onPointerDown={dragOverlay(o.id)} onClick={(e) => e.stopPropagation()} className={`absolute max-w-[90%] -translate-x-1/2 -translate-y-1/2 cursor-move select-none rounded px-2 py-0.5 text-center font-semibold [touch-action:none] ${editing === o.id ? "ring-2 ring-primary" : ""}`} style={{ left: `${o.x}%`, top: `${o.y}%`, fontSize: o.size, color: o.color, fontFamily: o.font, background: o.bg ? "rgb(0 0 0 / .55)" : "transparent" }}>{o.text}</div>)}
      {cropDraft && cropItem && <div className="absolute inset-0 z-20 [touch-action:none]" onClick={(e) => e.stopPropagation()}>
        <div className="absolute border-2 border-primary shadow-[0_0_0_9999px_oklch(0_0_0/0.6)]" style={{ left: `${cropDraft.x}%`, top: `${cropDraft.y}%`, width: `${cropDraft.w}%`, height: `${cropDraft.h}%` }}>
          <div onPointerDown={cropDrag("move")} className="absolute inset-0 cursor-move" />
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">{Array.from({ length: 9 }, (_, k) => <span key={k} className="border border-foreground/20" />)}</div>
          {(["tl", "t", "tr", "r", "br", "b", "bl", "l"] as const).map((h) => <div key={h} aria-label={`Край обрезки ${h}`} onPointerDown={cropDrag(h)} className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-primary bg-background" style={{ left: h.includes("l") ? "0%" : h.includes("r") ? "100%" : "50%", top: h.includes("t") ? "0%" : h.includes("b") ? "100%" : "50%", cursor: h === "t" || h === "b" ? "ns-resize" : h === "l" || h === "r" ? "ew-resize" : h === "tl" || h === "br" ? "nwse-resize" : "nesw-resize" }} />)}
        </div>
        {snap.v && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-warning" />}
        {snap.h && <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-warning" />}
      </div>}
    </EditorMonitorCanvas>
      <span className="studio-timecode absolute left-2 top-2 rounded bg-background px-1.5 py-0.5 font-mono text-[10px]">{fmt(t)}</span>
      <button aria-label={pinMon ? "Открепить монитор" : "Закрепить монитор"} aria-pressed={pinMon} onClick={(e) => { e.stopPropagation(); setPinMon(value=>!value); }} className={`absolute right-2 top-2 z-10 flex size-7 items-center justify-center rounded-full ${pinMon ? "bg-primary text-primary-foreground" : "bg-background text-foreground"}`}>{pinMon ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}</button>
      {!cropDraft && <button aria-label="Формат кадра" aria-expanded={aspOpen} onClick={(e) => { e.stopPropagation(); setAspOpen(!aspOpen); }} className="absolute bottom-2 right-2 z-30 flex h-7 items-center gap-1 rounded-full bg-background px-2.5 font-mono text-[10px] font-semibold"><RectangleHorizontal className="size-3.5" />{aspect}<ChevronDown className="size-3" /></button>}
      <AnimatePresence>{aspOpen && <motion.div role="menu" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: .15 }} onClick={(e) => e.stopPropagation()} className="glass-panel absolute bottom-11 right-2 z-40 grid w-44 gap-0.5 rounded-xl p-1">
        {ASPECTS.map(([id, label]) => <button key={id} role="menuitemradio" aria-checked={aspect === id} onClick={() => { setStore({ aspect: id }); setAspOpen(false); }} className={`flex items-center justify-between rounded-md px-2 py-1.5 text-start text-[11px] ${aspect === id ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><span className="font-mono font-semibold">{id}</span><span className="opacity-80">{label}</span></button>)}
      </motion.div>}</AnimatePresence>
    </EditorMonitorFrame>
    </div>

    <div className="editor-transport flex items-center justify-between gap-1">
      {cropDraft ? <Button size="icon" title="Применить обрезку" aria-label="Применить обрезку" onClick={applyCrop}><Check /></Button>
        : <Button size="icon" variant={selItem?.crop ? "default" : "secondary"} title="Обрезка" aria-label="Обрезка" disabled={selItem?.kind !== "video"} onClick={startCrop}><Crop /></Button>}
      {cropDraft ? <Button size="icon" variant="secondary" title="Отменить обрезку" aria-label="Отменить обрезку" onClick={cancelCrop}><X /></Button>
        : <Button size="icon" variant="secondary" title="В начало" aria-label="В начало" onClick={() => { setPlaying(false); setT(first); }}><Rewind /></Button>}
      <Button size="icon" variant="secondary" aria-label="Кадр назад" onClick={() => setT((v) => Math.max(first, v - FRAME))}><SkipBack /></Button>
      <Button size="icon" className="timeline-play" aria-label={playing ? "Пауза" : "Играть"} onClick={() => { if (!playing && (t >= total || t < first)) setT(first); setPlaying(!playing); }}>{playing ? <Pause /> : <Play />}</Button>
      <Button size="icon" variant="secondary" aria-label="Кадр вперёд" onClick={() => setT((v) => Math.min(total, v + FRAME))}><SkipForward /></Button>
    </div>
    {cropDraft && cropItem && <div className="editor-crop-controls rounded-lg border border-border bg-card p-2" role="group" aria-label="Точная обрезка">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">Точная обрезка</span><Button size="sm" variant="outline" onClick={()=>{setCropDraft({...FULL_CROP});setSnap({v:false,h:false});}}>Сбросить рамку</Button></div>
      <div className="editor-crop-grid">
        {([["w","Ширина обрезки",10,100],["h","Высота обрезки",10,100],["x","Смещение обрезки по горизонтали",0,Math.max(0,100-cropDraft.w)],["y","Смещение обрезки по вертикали",0,Math.max(0,100-cropDraft.h)]] as const).map(([axis,label,min,max])=>
          <label key={axis} className="editor-crop-field">
            <span>{label}: {Math.round(cropDraft[axis]*10)/10}%</span>
            <input type="range" aria-label={label} aria-valuetext={`${Math.round(cropDraft[axis]*10)/10}%`} min={min} max={max} step="any" disabled={max<=min} value={cropDraft[axis]} onChange={event=>adjustCrop(axis,Number(event.currentTarget.value))}/>
          </label>
        )}
      </div>
    </div>}
    <div className="editor-zoom-controls flex w-full min-w-0 items-center gap-2 overflow-hidden">
      <Button size="icon" variant="secondary" className="size-8 shrink-0" aria-label="Уменьшить масштаб" onClick={() => { setPreferredZoom(z => Math.max(minZoom,resolveTimelineZoom(z,minZoom) / 1.5)); }}><Minus /></Button>
      <Slider aria-label="Масштаб таймлайна" className="zoom-slider min-w-0 flex-1" value={[zoomPos]} min={0} max={100} step={1} onValueChange={([v = zoomPos]) => { setPreferredZoom(minZoom * Math.pow(600 / minZoom, v / 100)); }} />
      <Button size="icon" variant="secondary" className="size-8 shrink-0" aria-label="Увеличить масштаб" onClick={() => { setPreferredZoom(z => Math.min(600,resolveTimelineZoom(z,minZoom) * 1.5)); }}><Plus /></Button>
    </div>


    <div ref={timelineBlockRef} data-editor-pinned={pinTl?"true":undefined} className="editor-timeline-block relative">
    <div ref={tlRef} onScroll={(e) => {
      const left = e.currentTarget.scrollLeft;
      setScrollX(left);
      if (!restoredScroll.current) return;
      const nextViewport={width:e.currentTarget.clientWidth,scrollWidth:e.currentTarget.scrollWidth,left,zoom};
      if(isTimelineReflowScroll(timelineViewport.current,nextViewport))return;
      if(appliedTimelineLeft.current!==null&&Math.abs(left-appliedTimelineLeft.current)<.5)return;
      appliedTimelineLeft.current=null;
      timelineViewport.current=nextViewport;
      lastTimelineView.current = { left, zoom };
      if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
      scrollSaveTimer.current = window.setTimeout(() => {
        scrollSaveTimer.current=null;
        saveTimelineAnchor(lastTimelineView.current.left,lastTimelineView.current.zoom);
      }, 160);
    }} className={`w-full max-w-full ${items.length ? "overflow-x-auto" : "overflow-x-hidden"} overflow-y-hidden overscroll-x-contain rounded-md border border-border bg-timeline`} onPointerDown={() => { setSelected(null); setSelTr(null); }}>
      <div className="relative" style={{ width: timelineContentWidth(tlW, HEAD, mediaEnd, zoom) }}>
        <button aria-label={pinTl ? "Открепить таймлайн" : "Закрепить таймлайн"} aria-pressed={pinTl} onPointerDown={(e) => e.stopPropagation()} onClick={() => setPinTl(value=>!value)} className={`sticky left-0 z-20 float-left flex h-7 items-center justify-center bg-timeline ${pinTl ? "text-primary" : "text-muted-foreground"}`} style={{ width: HEAD }}>{pinTl ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}</button>
        <div ref={rulerRef} className="relative h-7 cursor-pointer border-b border-border [touch-action:none]" style={{ marginLeft: HEAD }} onPointerDown={scrub}>
          {rulerTicks.map((s) => <span key={s} className="absolute top-[9px] h-2.5 border-l border-foreground/80 pl-0.5 text-[9px] font-semibold leading-none text-foreground tabular-nums" style={{ left: s * zoom }}>{s}s</span>)}
        </div>
        {laneEls}
        <div ref={playheadLine} className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-record" style={{ left: pinnedPlayhead(t, zoom, scrollX, HEAD) }} />
        <div ref={playheadHandle} role="slider" aria-label="Курсор воспроизведения" aria-valuemin={0} aria-valuemax={Math.round(total * 100) / 100} aria-valuenow={Math.round(t * 100) / 100} tabIndex={0} onKeyDown={(event)=>{const next=timelineKeyboardTime(event.key,t,total,FRAME);if(next!==null){event.preventDefault();event.stopPropagation();setPlaying(false);setT(next);}}} onPointerDown={scrub} className="absolute top-0 z-30 -translate-x-1/2 cursor-ew-resize px-2 pb-2 [touch-action:none]" style={{ left: pinnedPlayhead(t, zoom, scrollX, HEAD) }}><div className="playhead-handle" /></div>
      </div>
    </div>
    </div>

    <div className="editor-clip-navigation" role="group" aria-label="Навигация по клипам">
      <select aria-label="Выбрать клип и перейти к его началу" value={navigationItems.some(i=>i.id===selected)?selected??"":""} onChange={e=>navigateToClip(e.target.value)} className="min-w-0 w-full rounded-md border border-border bg-background p-2"><option value="">Выберите клип</option>{navigationItems.map(i=><option key={i.id} value={i.id}>{i.kind==="video"?"Видео":"Аудио"} {i.track} · {mediaById.get(i.mediaId)?.name??i.mediaId} · {i.start.toFixed(2)} с</option>)}</select>
      <Button type="button" variant="outline" disabled={!previousClip} onClick={()=>{if(previousClip)navigateToClip(previousClip.id);}}>Предыдущий клип</Button>
      <Button type="button" variant="outline" disabled={!nextClip} onClick={()=>{if(nextClip)navigateToClip(nextClip.id);}}>Следующий клип</Button>
    </div>
    <div className="editor-timeline-tools grid grid-cols-5 place-items-center gap-1 px-1 pb-1" role="toolbar" aria-label="Инструменты таймлайна">
      <Button size="icon" variant={addOpen ? "default" : "outline"} title="Добавить" aria-label="Добавить" aria-expanded={addOpen} onClick={() => setAddOpen(!addOpen)}><Plus /></Button>
      <Button size="icon" variant="outline" title="Разрезать" aria-label="Разрезать" onClick={split}><Scissors /></Button>
      <Button size="icon" variant="outline" title="Удалить" aria-label="Удалить" disabled={!selItem && !selTr} onClick={deleteSelection}><Trash2 /></Button>
      <Button size="icon" variant="outline" title="Текст" aria-label="Текст" onClick={() => { const o: Overlay = { id: uid(), text: "Ваш текст", x: 50, y: 40, size: 22, color: "#ffffff", bg: false, font: FONTS[0]!, start: t, end: t + 4, subtitle: false }; setOverlays((cur) => [...cur, o]); setEditing(o.id); }}><Type /></Button>
      <Button size="icon" variant="outline" title="Отделить звук" aria-label="Отделить звук" disabled={selItem?.kind !== "video"} onClick={detach}><Unlink /></Button>
    </div>

    <input ref={fileRef} type="file" accept="video/*,audio/*" className="sr-only" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />
    <AnimatePresence>{addOpen && <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="glass-panel grid gap-1 rounded-xl p-1.5" role="menu">
      <button role="menuitem" className="flex items-center gap-2 rounded-md px-2 py-2 text-start hover:bg-secondary" onClick={() => { attachRef.current = null; if (fileRef.current) { fileRef.current.accept = "video/*,audio/*"; fileRef.current.click(); } }}><FilePlus2 className="size-4" />Добавить</button>
      <button role="menuitem" className="flex items-center gap-2 rounded-md px-2 py-2 text-start hover:bg-secondary" onClick={() => { setVTracks((n) => n + 1); setAddOpen(false); }}><ListVideo className="size-4" />Добавить видео дорожку</button>
      <button role="menuitem" className="flex items-center gap-2 rounded-md px-2 py-2 text-start hover:bg-secondary" onClick={() => { setATracks((n) => n + 1); setAddOpen(false); }}><ListMusic className="size-4" />Добавить аудио дорожку</button>
    </motion.div>}</AnimatePresence>
    {importErr && <p role="alert" className="text-[10px] text-warning">{importErr}</p>}
    <AnimatePresence>{selItem && <motion.div initial={{ opacity: 0, y: 12, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12 }} transition={{ type: "spring", stiffness: 420, damping: 34 }} className="glass-panel space-y-3 rounded-xl p-3">
      <div className="flex items-center justify-between"><b className="flex items-center gap-1"><HelpDot id="inspector" />Инспектор · {selItem.kind === "video" ? "Video" : "Audio"}</b><button aria-label="Снять выделение" onClick={() => setSelected(null)}><X className="size-4" /></button></div>
      <div className="flex flex-wrap gap-1.5">{[0.25, 0.5, 1, 1.5, 2, 4].map((sp) => <Button key={sp} size="sm" variant={fx.speed === sp ? "default" : "outline"} aria-pressed={fx.speed === sp} onClick={() => applyFx({ speed: sp })}>{sp}×</Button>)}
        <Button size="sm" variant={fx.reverse ? "default" : "outline"} aria-pressed={!!fx.reverse} onClick={() => applyFx({ reverse: !fx.reverse })}>⟲ Реверс</Button></div>
      {selItem.kind==="audio"&&selItem.reverse&&<p className="text-xs text-muted-foreground break-words">{reverseStatus?.id===selItem.id?reverseStatus.message:"Обратный звук: предпросмотр коротких клипов, до трёх одновременно. Длинные клипы проверяются при экспорте."}</p>}
      <select aria-label="Цветовой стиль клипа" value={fx.look} onChange={(e) => applyFx({ look: e.target.value })} className="w-full rounded-md border border-border bg-secondary px-2 py-1.5">{Object.keys(LOOKS).map((l) => <option key={l}>{l}</option>)}</select>
      <Fs label="Масштаб" v={fx.scale} min={50} max={200} on={(scale) => applyFx({ scale })} dis={false} />
      <Fs label="Позиция X" v={fx.posX} min={-50} max={50} on={(posX) => applyFx({ posX })} dis={false} />
      <Fs label="Прозрачность" v={fx.opacity} min={0} max={100} on={(opacity) => applyFx({ opacity })} dis={false} />
    </motion.div>}</AnimatePresence>

    <AnimatePresence>{mediaOpen && <motion.div role="menu" aria-label="Медиатека" initial={{ opacity: 0, y: -8, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8 }} transition={{ type: "spring", stiffness: 420, damping: 32 }} className="glass-panel fixed inset-x-3 top-14 z-50 max-h-[50vh] overflow-y-auto overscroll-contain rounded-2xl p-2">
      <div className="mb-1.5 flex items-center justify-between px-1"><b className="text-xs">Медиатека</b><button aria-label="Закрыть медиатеку" onClick={() => setMediaOpen(false)} className="rounded-full p-1 text-muted-foreground"><X className="size-4" /></button></div>
      {media.length === 0 ? <p className="px-1 py-3 text-[11px] text-muted-foreground">Пока нет клипов. Снимите видео или импортируйте файл через «+».</p> : <div className="grid gap-1">{media.map((m, k) => <button role="menuitem" key={m.id} onClick={() => { addMedia(m); setMediaOpen(false); }} className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-secondary px-3 py-2 text-start text-[11px] transition-colors active:bg-primary active:text-primary-foreground"><span className="truncate">{m.name || `${m.kind === "audio" ? "A" : "CAM "}${m.camera} · #${k + 1}`}</span><span className="shrink-0 font-mono text-muted-foreground">{m.duration.toFixed(1)}s</span></button>)}</div>}
    </motion.div>}</AnimatePresence>

    <AnimatePresence>{editOverlay && <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} className="glass-panel absolute inset-x-3 bottom-24 z-50 space-y-2 rounded-xl p-3">
      <div className="flex items-center justify-between"><b>{editOverlay.subtitle ? "Стиль субтитров" : "Текст"}</b><button aria-label="Закрыть" onClick={() => setEditing(null)}><X className="size-4" /></button></div>
      <input value={editOverlay.text} onChange={(e) => setOverlays((o) => o.map((x) => x.id === editOverlay.id ? { ...x, text: e.target.value } : x))} className="w-full rounded-md border border-border bg-secondary px-2 py-1.5" />
      <div className="grid max-h-36 grid-cols-3 gap-1 overflow-y-auto overscroll-contain pr-0.5" role="listbox" aria-label="Шрифт">{FONTS.map((f, k) => <button key={f} role="option" aria-selected={editOverlay.font === f} onClick={() => patchOverlay({ font: f })} className={`truncate rounded border px-1 py-1.5 text-[11px] ${editOverlay.font === f ? "border-primary bg-primary/15" : "border-border"}`} style={{ fontFamily: f }}>{FONT_NAMES[k]}</button>)}</div>
      <div className="flex items-center gap-2"><input type="color" value={editOverlay.color} onChange={(e) => patchOverlay({ color: e.target.value })} /><label className="flex items-center gap-1"><input type="checkbox" checked={editOverlay.bg} onChange={(e) => patchOverlay({ bg: e.target.checked })} />Подложка</label>
        <div className="flex-1"><Slider aria-label="Размер текста" value={[editOverlay.size]} min={10} max={48} onValueChange={([size = 18]) => patchOverlay({ size })} /></div></div>
      <Button size="sm" variant="outline" className="w-full" onClick={() => { setOverlays((o) => o.filter((x) => x.id !== editOverlay.id)); setEditing(null); }}><Trash2 />Удалить</Button>
    </motion.div>}</AnimatePresence>
    <div className="editor-side-tools -mx-1 rounded-lg bg-card p-1.5">
      <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="Инструменты редактора">{([["transitions", "Переходы"], ["color", "Цвет"], ["audio", "Звук"]] as const).map(([id, label]) => <button key={id} role="tab" id={`${toolsId}-${id}`} aria-controls={panel===id?`${toolsId}-panel`:undefined} aria-selected={panel === id} tabIndex={(panel??"transitions")===id?0:-1} onKeyDown={event=>{
        const ids=["transitions","color","audio"] as const;
        const index=ids.indexOf(id);
        const next=event.key==="Home"?ids[0]:event.key==="End"?ids[2]:event.key==="ArrowRight"?ids[(index+1)%ids.length]:event.key==="ArrowLeft"?ids[(index+ids.length-1)%ids.length]:undefined;
        if(next){event.preventDefault();event.stopPropagation();setPanel(next);document.getElementById(`${toolsId}-${next}`)?.focus();}
      }} onClick={() => setPanel((p) => p === id ? null : id)} className={`editor-tab ${panel === id ? "active" : ""}`}>{label}</button>)}</div>
      {/* Avoid overlapping decoder-heavy Audio and Transition panels inside Android
       WebView: retain the exact controls, but do not animate/remount the whole
       panel on every switch. Desktop web keeps the original transitions. */}
      <AnimatePresence initial={false}>{panel && <motion.div role="tabpanel" id={`${toolsId}-panel`} aria-labelledby={`${toolsId}-${panel}`} initial={nativeWebView ? false : { opacity: 0, y: -6 }} animate={nativeWebView ? { opacity: 1 } : { opacity: 1, y: 0 }} exit={nativeWebView ? { opacity: 1 } : { opacity: 0, y: -6 }} transition={{ duration: nativeWebView ? 0 : .18, ease: [0.32, 0.72, 0, 1] }} className="overflow-hidden"><motion.div key={nativeWebView ? "native-editor-panel" : panel} initial={nativeWebView ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: nativeWebView ? 0 : .15 }} className="min-h-56 px-1.5 pb-2 pt-3">
        {(panel !== "color" || selItem?.kind === "video") && <div className="mb-1 flex justify-end"><HelpDot id={panel} /></div>}
        {panel === "transitions" && <><div className="editor-transition-layout flex min-h-40 gap-2">
          <div className="editor-transition-categories flex w-24 shrink-0 flex-col gap-1">{TRANSITION_CATS.map((c) => <button key={c.id} aria-pressed={trCat === c.id} onClick={() => setTrCat(c.id)} className={`rounded-md px-2 py-2 text-start text-[11px] ${trCat === c.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{c.label}</button>)}</div>
          <div className="editor-transition-choices grid flex-1 grid-cols-2 content-start gap-1.5">{TRANSITION_CATS.find((c) => c.id === trCat)!.items.map(([id, label]) => <div key={id} onPointerDown={startTrDrag(id)} className="flex cursor-grab select-none flex-col items-center gap-1 rounded-md border border-border bg-secondary px-1 py-2 text-center text-[10px] [touch-action:none]"><Blend className="size-4" />{label}<button type="button" disabled={!selectedTransitionTarget} aria-label={`Применить переход ${label} после выбранного клипа`} onPointerDown={event=>event.stopPropagation()} onClick={()=>applySelectedTransition(id)} className="min-h-11 w-full rounded border border-border px-1 py-1 disabled:opacity-40">Применить</button></div>)}</div>
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground">Перетащите переход на стык двух видеоклипов или выберите первый клип и нажмите «Применить».</p>
        {dropErr && <p role="alert" className="mt-1 text-[10px] text-warning">{dropErr}</p>}
</>}
        {panel === "color" && <>{selItem?.kind === "video" ? <div className="space-y-3">
          <div className="editor-color-grid grid grid-cols-2 gap-x-3 gap-y-3">{COLOR_KEYS.map(([k, label, help]) => { const v = colorOf(selItem)[k]; return <div key={k}><div className="mb-1.5 flex items-center justify-between gap-1"><span className="editor-color-label flex items-center gap-1">{label}<HelpDot id={help} /></span><span className="font-mono text-muted-foreground">{v}</span></div><Slider aria-label={label} value={[v]} min={-100} max={100} onValueChange={([x = 0]) => setColor(k, x)} /></div>; })}</div>
          <Button size="sm" variant="outline" className="w-full" onClick={() => setItems((cur) => cur.map((i) => i.id === selItem!.id ? { ...i, color: { ...ZERO_COLOR } } : i))}>Сбросить цвет клипа</Button>
        </div> : <div className="flex items-center justify-between gap-2"><p className="text-[11px] text-muted-foreground">Нажмите на видеоклип на таймлайне, чтобы настроить его цвет.</p><HelpDot id="color" /></div>}
        {chroma && <div className="mt-2 border-t border-border/50 pt-2">{chroma}</div>}
</>}
        {panel === "audio" && audio}
      </motion.div></motion.div>}</AnimatePresence>
    </div>
    {ghost && typeof document !== "undefined" && createPortal(<div className="pointer-events-none fixed z-[300] -translate-x-1/2 -translate-y-1/2 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground shadow-lg" style={{ left: ghost.x, top: ghost.y }}>{TR_NAME[ghost.type]}</div>, document.body)}
  </section>;
}

/** Scales and recentres the frame so the confirmed crop fills the canvas edge-to-edge. */
function cropTransform(c?: CropBox) {
  if (!c) return "";
  const k = Math.max(100 / c.w, 100 / c.h); const cx = c.x + c.w / 2 - 50; const cy = c.y + c.h / 2 - 50;
  return `scale(${k}) translate(${-cx}%, ${-cy}%)`;
}
function Fs({ label, v, min, max, on, dis }: { label: string; v: number; min: number; max: number; on: (v: number) => void; dis: boolean }) {
  return <div><div className="mb-1.5 flex justify-between"><span>{label}</span><span className="text-muted-foreground">{v}</span></div><Slider aria-label={label} disabled={dis} value={[v]} min={min} max={max} onValueChange={([x = v]) => on(x)} /></div>;
}
