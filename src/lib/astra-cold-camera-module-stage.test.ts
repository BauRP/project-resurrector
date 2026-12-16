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
    const singleSaved = single.indexOf("void saveRecordedClip(clip).then(async () =>");
    const singleCleanup = single.indexOf("await spool.clearAfterSave()", singleSaved);
    const singleReadBack = single.indexOf("await assertSavedClipsReadable([clip])", singleCleanup);
    const singleLoad = single.indexOf('import("@/lib/clip-playback")');
    expect(singleSaved).toBeGreaterThan(-1);
    expect(singleCleanup).toBeGreaterThan(singleSaved);
    expect(singleReadBack).toBeGreaterThan(singleCleanup);
    expect(singleLoad).toBeGreaterThan(singleReadBack);
    expect(single.indexOf('import("@/lib/clip-checkpoints")')).toBeGreaterThan(single.indexOf("sampleStoredClipDisplayedFps(clipId)"));
    expect(single.indexOf("Файл записан, но воспроизведение не подтверждено", singleLoad)).toBeGreaterThan(singleLoad);
    expect(single.slice(singleLoad)).toContain('updateCurrentSession({ recordingPhase: "error"');
    const dualSaved = dual.indexOf("await saveRecordedClipsAtomically(clips)");
    const dualCleanup = dual.indexOf("await Promise.all(clips.map(clip => spools[clip.camera - 1]!.clearAfterSave()))", dualSaved);
    const dualReadBack = dual.indexOf("await assertSavedClipsReadable([clip])", dualCleanup);
    const dualLoad = dual.indexOf('await import("./clip-playback")');
    expect(dualSaved).toBeGreaterThan(-1);
    expect(dualCleanup).toBeGreaterThan(dualSaved);
    expect(dualReadBack).toBeGreaterThan(dualCleanup);
    expect(dualLoad).toBeGreaterThan(dualReadBack);
    expect(dual.indexOf('await import("./clip-checkpoints")')).toBeGreaterThan(dual.indexOf("await verifyDecodedVideoBlob(stored.blob"));
    expect(dual).toContain("playable.push(clip)");
  });
  it("keeps native heavy tabs behind the cached capability restore, not a GPU callback", () => {
    const app = readFileSync("src/components/multicam/MulticamApp.tsx","utf8");
    const splash = readFileSync("src/components/multicam/SplashScreen.tsx","utf8");
    expect(app).toContain("nativeWebView && !ready ? null : tab");
    expect(app).toContain("!ready && <SplashScreen onDone={onProbed}");
    expect(app).toContain("<AndroidFreezeNotice />");
    expect(splash).toContain("loadMatrix() ?? emptyCapabilityMatrix(");
    expect(splash).not.toContain("probeDeviceSafe(");
  });
  it("does not compile QR libraries at startup or acquire camera after decoder cancellation", () => {
    const modal = readFileSync("src/components/multicam/ConnectModal.tsx","utf8");
    expect(modal.split("\n").filter(line => /^import\s/.test(line)).join("\n")).not.toMatch(/from "(qrcode|jsqr)"/);
    const encoder = modal.indexOf('bounded(import("qrcode"), 4000');
    const scanner = modal.slice(modal.indexOf("function Scanner("));
    const decoder = scanner.indexOf('bounded(import("jsqr"),4000');
    expect(encoder).toBeGreaterThan(-1);
    expect(modal.indexOf("if (!current(id)) return;",encoder)).toBeLessThan(modal.indexOf("QRCode.toDataURL",encoder));
    expect(decoder).toBeGreaterThan(-1);
    expect(scanner.slice(decoder)).toContain("if(!alive)return;\n      const st=await acquireQr();");
    expect(scanner).toContain("{preempt:false,isCurrent:()=>alive}");
    expect(scanner).toContain("return ()=>{alive=false;release();};");
  });
  it("does not postpone camera UI in regular browser previews", () => {
    expect(camera).toContain("useState(() => !isNative())");
  });
});
