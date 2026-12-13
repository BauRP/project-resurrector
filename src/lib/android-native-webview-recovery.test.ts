import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("Android native recovery for unresponsive or dead WebView renderer", () => {
  const activity = readFileSync("android/app/src/main/java/app/lovable/multicampov/MainActivity.java", "utf8");
  const monitor = readFileSync("android/app/src/main/java/app/lovable/multicampov/UiFreezeMonitor.java", "utf8");
  const capture = readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCaptureService.java", "utf8");

  it("handles terminated Chromium renderer using the Capacitor-aware WebViewClient", () => {
    expect(activity).toContain("new BridgeWebViewClient(bridge)");
    expect(activity).toContain("onRenderProcessGone(WebView view, RenderProcessGoneDetail detail)");
    expect(activity).toContain("if (Build.VERSION.SDK_INT >= 26) webView.setWebViewClient");
    expect(activity).toContain("UiFreezeMonitor.start(getApplicationContext(),");
    expect(activity).toContain("((ViewGroup) parent).removeView(view)");
    expect(activity).toContain("view.destroy()");
    expect(activity).toContain("return true;");
    expect(activity).toContain("UiFreezeMonitor.recordRendererGone(detail.didCrash())");
  });

  it("provides a native dialog when Android MAIN runs but JavaScript heartbeat does not", () => {
    expect(activity).toContain("UiFreezeMonitor.setWebViewRecoveryListener(webViewRecovery)");
    expect(monitor).toContain("MAIN.post(() -> { if (foreground && epoch == monitorEpoch.get()) recovery.run(); })");
    expect(activity).toContain("UiFreezeMonitor.isCurrentEpoch(freezeMonitorEpoch)");
    expect(activity).toContain('setPositiveButton("Перезапустить интерфейс"');
    expect(activity).toContain('"Подождать"');
    expect(activity).toContain("UiFreezeMonitor.setWebViewRecoveryListener(null)");
    expect(activity).not.toContain("System.exit");
    expect(activity).not.toContain("android.os.Process.killProcess");
    expect(activity).not.toContain("stopService(");
  });

  it("requires a sustained foreground stall before creating native recovery surface", () => {
    expect(activity).toContain("!rendererTerminated && UiFreezeMonitor.hasSustainedWebViewStall()");
    expect(monitor).toContain("WebViewRecoveryPolicy.shouldPrompt(foreground, webViewHeartbeat.get(),");
    expect(monitor).toContain("SystemClock.uptimeMillis(), WEBVIEW_THRESHOLD_MS)");
    const out = mkdtempSync(join(tmpdir(), "multicam-webview-policy-"));
    try {
      execFileSync("javac", ["-d", out,
        "android/app/src/main/java/app/lovable/multicampov/WebViewRecoveryPolicy.java",
        "android/app/src/test/java/app/lovable/multicampov/WebViewRecoveryPolicyHostTest.java"], {timeout: 15000});
      const result = execFileSync("java", ["-cp", out, "app.lovable.multicampov.WebViewRecoveryPolicyHostTest"],
        {encoding: "utf8", timeout: 10000});
      expect(result).toContain("seven scenarios passed");
    } finally { rmSync(out, {recursive: true, force: true}); }
  }, 30000);

  it("does not overwrite the diagnostic evidence or discard recording during restart", () => {
    expect(monitor).toContain("Manual recovery requested; previous report retained");
    expect(monitor).toContain("worker.shutdown();");
    expect(activity).not.toContain("deleteDatabase(");
    expect(activity).not.toContain("clearData(");
    expect(activity).toContain("Intent.FLAG_ACTIVITY_CLEAR_TASK");
  });

  it("measures available Android RAM and WebView version without accessing user content", () => {
    expect(monitor).toContain("getMemoryInfo(memory)");
    expect(monitor).toContain("WebView.getCurrentWebViewPackage()");
    expect(monitor).toContain("environmentEvidence(Context app)");
    expect(monitor).not.toContain("getExternalStorageDirectory(");
  });

  it("keeps freeze report I/O and system-service sampling off the watchdog scheduler", () => {
    const check = monitor.slice(monitor.indexOf("private static void check(long epoch)"), monitor.indexOf("public static synchronized void stop()"));
    expect(check).not.toContain("environmentEvidence(");
    expect(check).not.toContain(".commit()");
    expect(check).toContain("persistReport(details.toString(), true)");
    const report=monitor.slice(monitor.indexOf("private static synchronized void persistReport(String report, boolean"),monitor.indexOf("private static void checkRendererIndependently"));
    expect(report.indexOf('Log.e("MultiCamUiFreeze", report)')).toBeLessThan(report.indexOf("REPORT_WRITER.execute"));
    expect(report.indexOf("writeReport(ctx, report, recordedAt)")).toBeLessThan(report.indexOf("environmentEvidence(ctx)"));
    expect(report).toContain("ENVIRONMENT_WORKER.execute");
    expect(report).toContain("if (sequence != reportSequence.get()) return;");
    expect(report).toContain("prefs.getLong(RECORDED_AT, -1L) != recordedAt");
    expect(report.split("synchronized (REPORT_STORAGE_LOCK)").length).toBe(3);
    const clear=monitor.slice(monitor.indexOf("static void clearSavedReport"),monitor.indexOf("private static synchronized void persistReport"));
    expect(clear).toContain("synchronized (REPORT_STORAGE_LOCK)");
    expect(clear.indexOf("reportSequence.incrementAndGet()")).toBeLessThan(clear.indexOf(".remove(REPORT)"));
    expect(readFileSync("android/app/src/main/java/app/lovable/multicampov/UiFreezePlugin.java","utf8")).toContain("UiFreezeMonitor.clearSavedReport(app)");
    expect(monitor).toContain('reportExecutor("multicam-freeze-report-writer", 2)');
    expect(monitor).toContain('reportExecutor("multicam-freeze-environment", 1)');
    expect(monitor).toContain("new java.util.concurrent.ArrayBlockingQueue<Runnable>(capacity)");
    expect(monitor).toContain("new java.util.concurrent.ThreadPoolExecutor.DiscardOldestPolicy()");
  });
  it("does not synchronously persist native capture failure audit from Service MAIN", () => {
    expect(capture).toContain("NativeCaptureAuditStore.append(auditContext, status(auditContext))");
    const start = capture.indexOf('Android отказал в запуске службы камеры');
    const end = capture.indexOf('stopSelf(); return START_NOT_STICKY;', start);
    expect(start).toBeGreaterThan(-1);
    expect(capture.slice(start, end)).not.toContain('NativeCaptureAuditStore.append(this,status(this))');
  });
});
