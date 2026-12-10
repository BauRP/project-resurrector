import { readPersistedClip } from "./clip-persistence";

export interface DecodedVideoEvidence {
  width: number;
  height: number;
  durationSeconds: number | null;
  verifiedFirstFrame: true;
  /** Additional decoded seek positions, not encoded frame-by-frame proof. */
  verifiedSeekFrames?: number;
  /** Seek targets may use a previously measured exact file duration when
   * WebView metadata is unavailable. This is not a new duration measurement. */
  sampledDurationSeconds?: number;
  /** No actual output FPS, frame-by-frame fidelity, HDR or audio quality is inferred. */
  source: "html-video-loadeddata";
}

/** Metadata alone is insufficient. loadeddata plus HAVE_CURRENT_DATA means
 * the browser loaded the first frame of the encoded media. This does NOT prove
 * that other frames, playback FPS, synchronization or stabilization are correct.
 */
export function isDecodedFirstFrame(readyState: number, width: number, height: number): boolean {
  return readyState >= 2 && Number.isFinite(width) && width > 0 &&
    Number.isFinite(height) && height > 0;
}

/** Only short explicitly authorized diagnostic media is sampled this way. */
export function diagnosticSeekTargets(duration: number): number[] {
  // A .5s recorded diagnostic clip produces a .4s trimmed render.
  if (!Number.isFinite(duration) || duration < .4 || duration > 10) return [];
  return [duration / 2, duration - Math.min(.15, duration / 5)];
}
/** Choose actual browser metadata first. A trusted existing duration
 * may only supply bounded seek targets when metadata is unavailable. */
export function diagnosticSamplingDuration(observed:number,known?:number):number|null{
 if(Number.isFinite(observed))return observed>0&&diagnosticSeekTargets(observed).length===2?observed:null;
 return known!==undefined&&diagnosticSeekTargets(known).length===2?known:null;
}
export async function verifyDecodedVideoBlob(
  blob: Blob,
  signal?: AbortSignal,
  timeoutMs = 8500,
  sampleDiagnosticPositions = false,
  knownDiagnosticDuration?: number,
): Promise<DecodedVideoEvidence> {
  if (blob.size < 1024) throw new Error("Видеофайл пуст");
  if (signal?.aborted) throw new Error("Проверка декодирования отменена");
  if (typeof document === "undefined") throw new Error("Видеодекодер WebView недоступен");
  return new Promise<DecodedVideoEvidence>((resolve, reject) => {
    const video = document.createElement("video");
    const source = URL.createObjectURL(blob);
    let completed = false;
    let first: DecodedVideoEvidence | null = null;
    let targets: number[] = [];
    let sampledDuration: number | undefined;
    let verified = 0;
    const container = document.createElement("div");
    // On Android, detached or display:none videos can avoid decoding. Use a
    // 1px offscreen element; it never covers live camera controls.
    container.setAttribute("aria-hidden", "true");
    container.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none;opacity:0";
    video.style.cssText = "width:1px;height:1px";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    container.appendChild(video);
    const finish = (error?: Error, evidence?: DecodedVideoEvidence) => {
      if (completed) return;
      completed = true;
      window.clearTimeout(guard);
      signal?.removeEventListener("abort", aborted);
      video.onloadeddata = null;
      video.onseeked = null;
      video.ondurationchange = null;
      video.onerror = null;
      try { video.pause(); video.removeAttribute("src"); video.load(); }
      catch { /* A detached OEM decoder must not strand the result. */ }
      try { container.remove(); } catch { /* Activity teardown. */ }
      try { URL.revokeObjectURL(source); } catch { /* URL already released. */ }
      if (error) reject(error);
      else if (evidence) resolve(evidence);
      else reject(new Error("Кадр не декодирован"));
    };
    const aborted = () => finish(new Error("Проверка видеоклипа отменена"));
    const finishSamples = () => {
      if (!first) { finish(new Error("Тайм-аут декодирования первого кадра")); return; }
      const observed=video.duration;
      // A newly revealed contradictory browser duration invalidates
      // targets selected using the earlier exact measurement.
      if(Number.isFinite(observed)&&observed>0){
        if(sampledDuration!==undefined&&Math.abs(observed-sampledDuration)>.25)verified=0;
        first={...first,durationSeconds:observed};
      }
      finish(undefined, { ...first, verifiedSeekFrames: verified,
        ...(sampledDuration!==undefined?{sampledDurationSeconds:sampledDuration}:{}) });
    };
    const guard = window.setTimeout(() => {
      if (sampleDiagnosticPositions && first) finishSamples();
      else finish(new Error("Тайм-аут декодирования первого кадра"));
    }, timeoutMs);
    signal?.addEventListener("abort", aborted, { once: true });
    video.onloadeddata = () => {
      if (first || completed) return;
      if (!isDecodedFirstFrame(video.readyState, video.videoWidth, video.videoHeight)) {
        finish(new Error("Декодированный видеокадр имеет недопустимый размер"));
        return;
      }
      first = {
        width: video.videoWidth,
        height: video.videoHeight,
        durationSeconds: Number.isFinite(video.duration) && video.duration >= 0 ? video.duration : null,
        verifiedFirstFrame: true,
        source: "html-video-loadeddata",
      };
      if (!sampleDiagnosticPositions) { finish(undefined, first); return; }
      const seekNext = () => {
        const target = targets[verified];
        if (target === undefined) { finishSamples(); return; }
        try { video.currentTime = target; }
        catch { finishSamples(); }
      };
      video.onseeked = () => {
        if (completed || !first || video.seeking) return;
        const target = targets[verified];
        if (target === undefined || !Number.isFinite(video.currentTime) ||
            Math.abs(video.currentTime - target) > .1 ||
            !isDecodedFirstFrame(video.readyState, video.videoWidth, video.videoHeight) ||
            video.videoWidth !== first.width || video.videoHeight !== first.height) return;
        verified++;
        seekNext();
      };
      const startSamples = () => {
        if (completed || !first || targets.length) return;
        const observed=video.duration;
        const duration=diagnosticSamplingDuration(observed,knownDiagnosticDuration);
        if(duration===null){
          if(Number.isFinite(observed))finishSamples();
          return;
        }
        if(Number.isFinite(observed))first={...first,durationSeconds:observed};
        sampledDuration=duration;
        targets=diagnosticSeekTargets(duration);
        video.ondurationchange=null;
        if (!targets.length) { finishSamples(); return; }
        seekNext();
      };
      try {
        video.pause();
        if (Number.isFinite(video.duration)) {
          if(video.duration<=0){finishSamples();return;}
          startSamples();
        } else if (diagnosticSamplingDuration(video.duration,knownDiagnosticDuration)!==null) {
          startSamples();
        } else if (video.duration===Infinity && blob.type==="video/webm") {
          // A bounded seek may cause Chromium to discover the end of a
          // MediaRecorder WebM. Only finite decoder metadata is evidence.
          video.ondurationchange=startSamples;
          video.currentTime=11;
          startSamples();
        } else finishSamples();
      } catch { finishSamples(); }
    };
    video.onerror = () => finish(new Error("WebView не смог декодировать сохранённый видеоклип"));
    try {
      document.body.appendChild(container);
      video.src = source;
      video.load();
      // Metadata/load alone is not success; wait for an actual loaded frame.
      // Muted playback helps some WebView decoders start decoding.
      void video.play().catch(() => { /* loadeddata may still arrive without autoplay */ });
    } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
  });
}

export async function verifyStoredClipPlayback(clipId: string): Promise<DecodedVideoEvidence> {
  const clip = await readPersistedClip(clipId);
  return verifyDecodedVideoBlob(clip.blob);
}


export interface PlaybackFrameSample {
  presentationTimeMs: number;
  presentedFrames: number;
}
export interface VideoFrameRateEvidence {
  approximateFps: number | null;
  observedFrames: number;
  sampledDurationMs: number;
  status: "sampled" | "unavailable";
  limitation: string;
}
/** Video playback sampling measures presented frames, not necessarily encoded
 * frames. Browser throttling, dropped frames or playback speed can change it.
 */
export function summarizePresentedFrames(samples: readonly PlaybackFrameSample[]): VideoFrameRateEvidence {
  // Check data in callback arrival order: sorting malformed OEM timestamps
  // would hide rollback and could fabricate an apparently valid frame rate.
  const valid = samples.length >= 5 && samples.every((sample, index) =>
    Number.isFinite(sample.presentationTimeMs) && sample.presentationTimeMs >= 0 &&
    Number.isSafeInteger(sample.presentedFrames) && sample.presentedFrames >= 0 &&
    (index === 0 ||
      (sample.presentationTimeMs > samples[index - 1]!.presentationTimeMs &&
       sample.presentedFrames >= samples[index - 1]!.presentedFrames)));
  const first = samples[0], last = samples[samples.length - 1];
  const duration = valid && first && last ? last.presentationTimeMs - first.presentationTimeMs : 0;
  const frames = valid && first && last ? last.presentedFrames - first.presentedFrames : 0;
  const calculated = duration > 0 ? frames * 1000 / duration : null;
  const sufficient = valid && duration >= 350 && frames >= 3 &&
    calculated !== null && calculated >= 1 && calculated <= 240;
  return {
    approximateFps: sufficient ? Math.round(calculated! * 10) / 10 : null,
    observedFrames: Math.max(0, frames),
    sampledDurationMs: Math.max(0, Math.round(duration)),
    status: sufficient ? "sampled" : "unavailable",
    limitation: "Оценка FPS по показанным WebView кадрам; не частота кадров кодека. Пропуски/троттлинг возможны.",
  };
}
/** A decoded first frame alone is insufficient to detect a prematurely
 * truncated recording. Compare the browser-reported file duration with the
 * MONOTONIC time between actual MediaRecorder start and stop requests.
 *
 * This check is deliberately conservative. WebM duration may be unavailable,
 * short recordings have coarse timestamps, and pause/time-lapse/speed changes
 * must not be passed as ordinary real-time sessions. A matching duration does
 * NOT verify encoded FPS, every frame, audio, or fold-time continuity.
 */
export type SavedDurationStatus = "consistent" | "short" | "unknown";
export interface SavedDurationEvidence {
  status: SavedDurationStatus;
  expectedMs: number | null;
  fileMs: number | null;
  message: string;
}
export function assessSavedVideoDuration(
  expectedMs: number | null | undefined, fileSeconds: number | null | undefined,
): SavedDurationEvidence {
  const validExpected = typeof expectedMs === "number" && Number.isFinite(expectedMs) &&
    expectedMs > 0 && expectedMs <= 24 * 60 * 60 * 1000;
  const validFile = typeof fileSeconds === "number" && Number.isFinite(fileSeconds) &&
    fileSeconds > 0 && fileSeconds <= 24 * 60 * 60;
  const expected = validExpected ? expectedMs! : null;
  const file = validFile ? fileSeconds! * 1000 : null;
  if (expected === null || file === null || expected < 10000) {
    return { status: "unknown", expectedMs: expected, fileMs: file,
      message: "Сравнение длительности недоступно или запись слишком короткая; целостность кадров не подтверждена." };
  }
  const slack = Math.max(4000, Math.min(15000, expected * 0.18));
  if (expected - file > slack) {
    return { status: "short", expectedMs: expected, fileMs: file,
      message: "Длительность сохранённого видео существенно короче времени записи; возможна потеря конца файла." };
  }
  if (file - expected > Math.max(5000, expected * 0.5)) {
    return { status: "unknown", expectedMs: expected, fileMs: file,
      message: "Длительность файла не соответствует обычной скорости записи; целостность не подтверждена." };
  }
  return { status: "consistent", expectedMs: expected, fileMs: file,
    message: "Длительность видео примерно соответствует времени записи; проверка всех кадров и FPS кодека не выполнена." };
}

/** Conservative bounded measurement; never mark the encoded FPS as verified. */
export async function sampleStoredClipDisplayedFps(
  clipId: string,
  maxSamplingMs = 3500,
): Promise<VideoFrameRateEvidence> {
  const clip = await readPersistedClip(clipId);
  const video = document.createElement("video");
  if (!("requestVideoFrameCallback" in video)) return summarizePresentedFrames([]);
  const frameVideo = video as HTMLVideoElement & {
    requestVideoFrameCallback(callback: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void): number;
    cancelVideoFrameCallback(handle: number): void;
  };
  const url = URL.createObjectURL(clip.blob);
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  video.muted = true; video.playsInline = true;
  container.appendChild(video); document.body.appendChild(container);
  const observations: PlaybackFrameSample[] = [];
  let handle = 0;
  try {
    return await new Promise<VideoFrameRateEvidence>(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(timer);
        if (handle) frameVideo.cancelVideoFrameCallback(handle);
        resolve(summarizePresentedFrames(observations));
      };
      const tick = (_now: number, metadata: { mediaTime: number; presentedFrames: number }) => {
        if (done) return;
        observations.push({ presentationTimeMs: metadata.mediaTime * 1000, presentedFrames: metadata.presentedFrames });
        if (observations.length >= 110) { finish(); return; }
        handle = frameVideo.requestVideoFrameCallback(tick);
      };
      const timer = window.setTimeout(finish, Math.max(1000, Math.min(5500, maxSamplingMs)));
      video.onended = finish;
      video.onerror = finish;
      handle = frameVideo.requestVideoFrameCallback(tick);
      video.src = url;
      void video.play().catch(finish);
    });
  } finally {
    video.pause();
    video.removeAttribute("src"); video.load();
    container.remove(); URL.revokeObjectURL(url);
  }
}
