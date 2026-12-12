import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("Astra Android 15 freeze smoke must distinguish renderer stalls from test overhead", () => {
  const test = readFileSync("android/app/src/androidTest/java/app/lovable/multicampov/MulticamFreezeNavigationInstrumentedTest.java", "utf8");
  const baseline = readFileSync("android/app/src/debug/java/app/lovable/multicampov/MinimalWebViewActivity.java", "utf8");
  const workflow = readFileSync(".github/workflows/android_emulator_freeze_smoke.yml", "utf8");
  it("requires real 30-second idle time, repeated DOM and JS replies, and callback deadlines", () => {
    const code = test.slice(test.indexOf("public void a00ColdStartIdleThirtySecondsWithoutTouches()"),
      test.indexOf("public void a0IdleLaunchRendererRespondsWithoutUserMedia()"));
    expect(code).toContain("start < 30000L");
    expect(code).toContain("elapsed >= 30000L");
    expect(code).toContain("checks >= 3");
    expect(code).not.toContain("checks >= 15");
    expect(code).toContain('eval(running, view, "1+1===2")');
    expect(code).toContain("!!document.querySelector('.bottom-nav button:nth-child(3)')");
    expect(test).toContain("reply.await(12, TimeUnit.SECONDS)");
  });
  it("bounds Android MAIN test dispatch without hiding assertions or late queued work", () => {
    expect(test).not.toContain(".runOnMainSync(");
    expect(test).toContain("BoundedInstrumentationTask.run(handler::post, handler::removeCallbacks, task, 12000L)");
    expect(test).toContain("MULTICAM_TEST_FAILURE: MAIN task timed out");
    const out = mkdtempSync(join(tmpdir(), "multicam-bounded-main-"));
    try {
      execFileSync("javac", ["-d", out,
        "android/app/src/androidTest/java/app/lovable/multicampov/BoundedInstrumentationTask.java",
        "scripts/host-tests/BoundedInstrumentationTaskHostTest.java"], {timeout: 15000});
      const result = execFileSync("java", ["-cp", out, "app.lovable.multicampov.BoundedInstrumentationTaskHostTest"],
        {encoding: "utf8", timeout: 10000});
      expect(result).toContain("four scenarios passed");
    } finally { rmSync(out, {recursive: true, force: true}); }
  }, 30000);
  it("preassembles both test APKs before boot and keeps the real connected test", () => {
    const pre = workflow.indexOf(":app:assembleDebug :app:assembleDebugAndroidTest");
    expect(pre).toBeGreaterThan(-1);
    expect(pre).toBeLessThan(workflow.indexOf("Run navigation tests in real emulator WebView"));
    const runner = readFileSync("scripts/run-android-freeze-test.sh", "utf8");
    expect(runner).toContain("connectedDebugAndroidTest --no-daemon --max-workers=2 --stacktrace");
  });
  it("releases debug-only WebView GPU surface before the full app starts", () => {
    expect(baseline).toContain("retiring.stopLoading()");
    expect(baseline).toContain("((ViewGroup) parent).removeView(retiring)");
    expect(baseline).toContain("retiring.destroy()");
    expect(baseline.indexOf("removeView(retiring)")).toBeLessThan(baseline.indexOf("retiring.destroy()"));
    expect(test).toContain("activity instanceof MinimalWebViewActivity ? 1500 : 300");
  });
  it("checks a smaller SwiftShader surface in addition to the original full Android 15 test", () => {
    expect(workflow).toContain("gpu: swiftshader\n            resolution: full");
    expect(workflow).toContain("gpu: swiftshader\n            resolution: compact");
    expect(workflow).toContain("gpu: swangle\n            resolution: full");
    expect(workflow).toContain("cancel-in-progress: true");
    expect(workflow).toContain("Retry infrastructure-disconnected emulator once");
    expect(workflow).toContain("api: 28");
    expect(workflow).toContain("gpu: swangle");
    expect(workflow).toContain("mode: isolated");
    expect(workflow).toContain("emulator_build: '15917651'");
    expect(workflow).toContain("emulator-build: ${{ matrix.emulator_build || '' }}");
    expect(workflow).toContain("mode: full");
    expect(workflow).toContain("MULTICAM_SMOKE_MODE: ${{ matrix.mode }}");
    const runner = readFileSync("scripts/run-android-freeze-test.sh", "utf8");
    expect(runner).toContain("#a00ColdStartIdleThirtySecondsWithoutTouches");
    expect(runner).toContain('TEST_TARGET="$TEST_TARGET#a00ColdStartIdleThirtySecondsWithoutTouches"');
    expect(runner).toContain('case "$SMOKE_MODE" in');
    expect(runner).toContain('QEMU_HEALTH_FILE=');
    expect(runner).toContain('"$QEMU_WATCHER_PID"');
  });
});
