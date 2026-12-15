import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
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
    const mounted = code.indexOf("eventually(running, view, \"!!document.querySelector('.camera-screen')\")");
    expect(mounted).toBeGreaterThan(-1);
    expect(mounted).toBeLessThan(code.indexOf("long start = android.os.SystemClock.uptimeMillis()"));
    expect(code.slice(code.indexOf("while ("))).toContain("!!document.querySelector('.camera-screen')");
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
  it("requires boot age and a focused system window without skipping slow reachable devices", () => {
    const helper = "scripts/android-emulator-boot-readiness.sh";
    const cases: Array<[number, string, string, string]> = [
      [0, "1", "90", "mCurrentFocus=Window{launcher}"],
      [1, "0", "100", "mCurrentFocus=Window{launcher}"],
      [1, "1", "89", "mCurrentFocus=Window{launcher}"],
      [1, "1", "100", "mCurrentFocus=null"],
      [1, "1", "100", "mCurrentFocus=Window{Application Not Responding}"],
      [1, "1", "x", "mCurrentFocus=Window{launcher}"],
      [0, "1", "100", "  mCurrentFocus = Window{launcher}"],
      [0, "1", "0090", "mCurrentFocus=Window{launcher}"],
      [1, "1", "100", "mCurrentFocus=Window{ANR}"],
      [1, "1", "0089", "mCurrentFocus=Window{launcher}"],
    ];
    for (const [expected, ...args] of cases) {
      const result = spawnSync("bash", ["-c", 'source "$1"; shift; boot_sample_ready "$@"', "test", helper, ...args]);
      expect(result.status).toBe(expected);
    }
    const readiness=readFileSync(helper, "utf8");
    expect(readiness).toContain("device reachable, running unchanged tests");
    expect(readiness).toContain("shell dumpsys window 2>/dev/null");
    expect(readiness).not.toContain("shell dumpsys window windows");
    const runner = readFileSync("scripts/run-android-freeze-test.sh", "utf8");
    expect(runner.indexOf("wait_for_emulator_readiness >>")).toBeLessThan(runner.indexOf("./gradlew connectedDebugAndroidTest"));
    expect(runner).toContain('cp -a "$RESULTS" "$EVIDENCE/results"');
    expect(workflow).toContain("android-freeze-attempt-*/");
  });
  it("counts only actual unique completed emulator scenarios and rejects incomplete successes", () => {
    const output = execFileSync("python3", ["scripts/host-tests/android-freeze-result-test.py"], {encoding:"utf8", timeout:15000});
    expect(typeof output).toBe("string");
    const parser = readFileSync("scripts/android-freeze-result.py","utf8");
    const methods = [...test.matchAll(/@Test\s+public void (\w+)/g)].map(match=>match[1]);
    expect(methods).toHaveLength(11);
    for (const method of methods) expect(parser).toContain('"'+method+'"');
    const runner = readFileSync("scripts/run-android-freeze-test.sh","utf8");
    expect(runner).toContain('if [[ "$result" -eq 0 ]]; then result=1; fi');
    expect(runner).toContain('> "$EVIDENCE/summary.json"');
    const retry = workflow.slice(workflow.indexOf("Retry infrastructure-disconnected emulator once"));
    expect(workflow.slice(0,workflow.indexOf("Retry infrastructure-disconnected emulator once"))).toContain("cores: 4");
    expect(retry).toContain("cores: 4");
    expect(retry).toContain('MULTICAM_EMULATOR_CORES: "4"');
  });
  it("releases debug-only WebView GPU surface before the full app starts", () => {
    expect(baseline).toContain("retiring.stopLoading()");
    expect(baseline).toContain("((ViewGroup) parent).removeView(retiring)");
    expect(baseline).toContain("retiring.destroy()");
    expect(baseline.indexOf("removeView(retiring)")).toBeLessThan(baseline.indexOf("retiring.destroy()"));
    expect(test).toContain("activity instanceof MinimalWebViewActivity ? 1500 : 300");
  });
  it("runs only the owner-approved Android 15 phone-like profile with the complete suite", () => {
    const matrix = workflow.slice(workflow.indexOf("      matrix:"), workflow.indexOf("    steps:"));
    expect(matrix.match(/- api:/g)).toHaveLength(1);
    expect(matrix).toContain("api: 35");
    expect(matrix).toContain("gpu: swangle\n            resolution: mumu720\n            mode: full");
    expect(matrix).not.toContain("gpu: swiftshader");
    expect(matrix).not.toContain("mode: isolated");
    expect(workflow).toContain("cancel-in-progress: true");
    expect(workflow).toContain("Retry infrastructure-disconnected emulator once");
    expect(workflow).toContain("emulator-build: ${{ matrix.emulator_build || '' }}");
    expect(workflow.match(/MULTICAM_SMOKE_MODE: \$\{\{ matrix\.mode \}\}/g)).toHaveLength(2);
    expect(workflow.match(/emulator-options: -no-window -no-snapshot -noaudio -no-boot-anim -gpu \$\{\{ matrix\.gpu \}\} -feature -Vulkan -accel on/g)).toHaveLength(2);
    const runner = readFileSync("scripts/run-android-freeze-test.sh", "utf8");
    expect(runner).toContain("#a00ColdStartIdleThirtySecondsWithoutTouches");
    expect(runner).toContain('TEST_TARGET="$TEST_TARGET#a00ColdStartIdleThirtySecondsWithoutTouches"');
    expect(runner).toContain('case "$SMOKE_MODE" in');
    expect(runner).toContain("timeout 12 adb shell wm size 720x1600");
    expect(runner).toContain("timeout 12 adb shell wm density 320");
    expect(workflow.match(/ram-size: 4096M/g)).toHaveLength(2);
    expect(runner).toContain('QEMU_HEALTH_FILE=');
    expect(runner).toContain('"$QEMU_WATCHER_PID"');
  });
});
