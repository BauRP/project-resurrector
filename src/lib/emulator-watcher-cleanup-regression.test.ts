import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
describe("GitHub emulator smoke watcher does not outlive instrumentation", () => {
  const script = readFileSync("scripts/run-android-freeze-test.sh", "utf8");
  it("terminates log follow when the parent script exits", () => {
    expect(script).toContain('WATCH_PARENT_PID="$BASHPID"');
    expect(script).toContain('tail --pid="$WATCH_PARENT_PID" -n 0 -F "$LOG_FILE"');
    expect(script).toContain('kill "$LOGCAT_PID" "$STACK_WATCHER_PID"');
  });
  it("captures native MAIN stalls before the virtual device disappears", () => {
    expect(script).toContain("MultiCamUiFreeze: MULTI-CAM POV: Android UI thread blocked for");
    expect(script).toContain("memory.events");
    expect(script.indexOf("Host QEMU snapshot before slower CDP/Binder probes")).toBeLessThan(script.indexOf("capture-webview-cdp.mjs"));
    expect(script).toContain("Host process exit / OOM evidence");
  });
  it("does not treat a recorded assertion as an infrastructure-only retry", () => {
    const instrument = readFileSync("android/app/src/androidTest/java/app/lovable/multicampov/MulticamFreezeNavigationInstrumentedTest.java", "utf8");
    const primary = instrument.indexOf("MULTICAM_TEST_FAILURE: primary");
    expect(primary).toBeGreaterThan(-1);
    expect(instrument.indexOf("finishAndWait(activity);", primary)).toBeGreaterThan(primary);
    expect(instrument).toContain("MULTICAM_TEST_FAILURE: teardown");
    expect(instrument).toContain("!(primaryFailure instanceof org.junit.AssumptionViolatedException)");
    expect(script).toContain('has_app_failure "$LOG_FILE"');
    const root = mkdtempSync(join(tmpdir(), "multicam-smoke-evidence-"));
    const log = join(root, "logcat.txt");
    const xml = join(root, "TEST.xml");
    const classify = () => spawnSync("bash", ["-c", 'source scripts/android-freeze-failure-evidence.sh; has_app_failure "$@"', "test", log, xml]).status;
    try {
      writeFileSync(log, "device disconnected");
      writeFileSync(xml, '<testsuite><failure type="com.android.ddmlib.ShellCommandUnresponsiveException">device lost</failure></testsuite>');
      expect(classify()).toBe(1);
      writeFileSync(log, "E MultiCamFreezeTest: MULTICAM_TEST_FAILURE: primary");
      rmSync(xml);
      expect(classify()).toBe(0);
      writeFileSync(log, "device disconnected");
      writeFileSync(xml, '<testsuite><failure type="org.junit.ComparisonFailure">cold-start shell missing</failure></testsuite>');
      expect(classify()).toBe(0);
      writeFileSync(xml, '<testsuite><skipped/></testsuite>');
      expect(classify()).toBe(1);
    } finally { rmSync(root, {recursive: true, force: true}); }
  });
  it("keeps the background watcher off the Android runner action stdout pipe", () => {
    expect(script).toContain(') </dev/null >"$GITHUB_WORKSPACE/android-freeze-stack-watcher-${ATTEMPT}.txt" 2>&1 &');
    expect(script).toContain('exit "$result"');
    const workflow = readFileSync(".github/workflows/android_emulator_freeze_smoke.yml", "utf8");
    expect(workflow).toContain("android-freeze-stack-watcher-*.txt");
  });
});
