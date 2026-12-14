import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("Astra cold Android start stages heavy camera module after WindowManager and first frame", () => {
  const camera = readFileSync("src/components/multicam/CameraWorkspace.tsx","utf8");
  it("does not load AI/media CameraTab bundle during CameraWorkspace module evaluation", () => {
    expect(camera).not.toContain('import { CameraTab } from "./CameraTab"');
    expect(camera).toContain('lazy(() => import("./CameraTab")');
    expect(camera).toContain("webUiReady ? <Suspense");
    expect(camera).toContain("scheduleAfterResponsivePaint(() => {");
    expect(camera).toContain("stableFrames: 3, maxFrameGapMs: 350");
  });
  it("retains full camera and native mode controls and ownership checks", () => {
    expect(camera).toContain("<CameraTab onOpenNativeMode=");
    expect(camera).toContain("startNativeStatusRecovery(");
    expect(camera).toContain("() => nativeCapture.status(),");
    expect(camera).not.toContain('bounded(nativeCapture.status(), 2200, "Camera2 startup ownership")');
    expect(camera).toContain('bounded(nativeCapture.status(), 2200, "Camera2 mode handoff")');
    expect(camera).toContain("nativeRecorderOwnsCamera(status.state)");
    expect(camera).toContain("mayFinishCameraOwnerSwitch(");
    expect(camera).toContain("<NativeRecordingPanel />");
  });
  it("loads single and dual playback verification only after durable clip persistence", () => {
    const single = readFileSync("src/components/multicam/CameraTab.tsx", "utf8");
    const dual = readFileSync("src/lib/dual-live-recording.ts", "utf8");
    for (const source of [single, dual]) {
      const staticImports = source.split("\n").filter(line => /^import\s/.test(line)).join("\n");
      expect(staticImports).not.toMatch(/clip-playback|clip-checkpoints/);
    }
    const singleSaved = single.indexOf("void spool.clearAfterSave()");
    const singleLoad = single.indexOf('import("@/lib/clip-playback")');
    expect(singleSaved).toBeGreaterThan(-1);
    expect(singleLoad).toBeGreaterThan(singleSaved);
    expect(single.indexOf('import("@/lib/clip-checkpoints")')).toBeGreaterThan(single.indexOf("sampleStoredClipDisplayedFps(clipId)"));
    expect(single.indexOf("Видео сохранено, но декодирование не подтверждено", singleLoad)).toBeGreaterThan(singleLoad);
    const dualSaved = dual.indexOf("await saveRecordedClipsAtomically(clips)");
    const dualLoad = dual.indexOf('await import("./clip-playback")');
    expect(dualSaved).toBeGreaterThan(-1);
    expect(dualLoad).toBeGreaterThan(dualSaved);
    expect(dual.indexOf('await import("./clip-checkpoints")')).toBeGreaterThan(dual.indexOf("await verifyDecodedVideoBlob(stored.blob"));
    expect(dual).toContain("playable.push(clip)");
  });
  it("does not postpone camera UI in regular browser previews", () => {
    expect(camera).toContain("useState(() => !isNative())");
  });
});
