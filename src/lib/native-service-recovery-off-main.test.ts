import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const service = readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCaptureService.java","utf8");

describe("NativeCaptureService never recovers persisted files on Android MAIN", () => {
  it("starts the worker before enqueueing old recording recovery", () => {
    const onCreate = service.slice(service.indexOf("@Override public void onCreate()"), service.indexOf("private Notification notification()"));
    expect(onCreate).toContain('new HandlerThread("Native-Camera2-Record")');
    expect(onCreate).toContain("worker.post(() -> {");
    expect(onCreate).toContain("recoverAbandonedRecording(this, this)");
    expect(onCreate).not.toContain("recoverAbandonedRecording(this);");
    expect(onCreate.indexOf("workerThread.start()")).toBeLessThan(onCreate.indexOf("recoverAbandonedRecording(this, this)"));
    expect(onCreate).toContain("post(()->completeInitialRecovery(recoverySucceeded))");
  });

  it("promotes before recovery finishes, then replays only the uncancelled explicit start on MAIN", () => {
    const start = service.slice(service.indexOf("@Override public int onStartCommand("), service.indexOf("private void startPreview(Intent intent)"));
    const deferred=start.slice(0,start.indexOf('if (intent != null && ACTION_STOP.equals(intent.getAction()))'));
    expect(deferred).toContain("if (!recoveryReady)");
    expect(deferred).toContain("startForeground(NOTIFICATION,notification(true),type)");
    expect(deferred.indexOf("startForeground(NOTIFICATION,notification(true),type)")).toBeLessThan(deferred.indexOf("recoveryGate.offer(new Intent(intent))"));
    expect(deferred).toContain("recoveryGate.cancel();");
    expect(deferred).toContain("!recoveryGate.canOffer()");
    expect(deferred).not.toContain("open(session,");
    const replay=service.slice(service.indexOf("private void completeInitialRecovery(boolean recovered)"),service.indexOf("@Override public int onStartCommand("));
    expect(replay).toContain("recoveryReady = true");
    expect(replay).toContain("recoveryGate.complete(recovered)");
    expect(replay.indexOf("if(recoveryGate.isCancelled())")).toBeLessThan(replay.indexOf("onStartCommand(pending,pendingRecoveryFlags,pendingRecoveryStartId)"));
    expect(start).not.toContain("await()");
    expect(start).not.toContain("CountDownLatch");
    const plugin=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCapturePlugin.java","utf8");
    const stop=plugin.slice(plugin.indexOf("@PluginMethod public void stop("));
    expect(stop).toContain("!NativeCaptureService.hasActiveInstance()");
  });

  it("never holds the shared camera state lock around slow recovery SharedPreferences commits", () => {
    const start = service.indexOf("private static void recoverAbandonedRecording(Context context, NativeCaptureService permittedOwner)");
    const end = service.indexOf("public static void observeFoldObserverActive(", start);
    const block = service.slice(start, end);
    expect(block).toContain("synchronized (RECOVERY_LOCK)");
    expect(block).toContain("if (runningInstance != null && runningInstance != permittedOwner) return;");
    expect(block).toContain(".commit()");
    expect(block).toContain("if(!NativeCaptureAuditStore.appendChecked(context,recovered))");
    expect(block).toContain("throw new IllegalStateException");
    expect(block.indexOf("appendChecked(context,recovered)")).toBeLessThan(block.indexOf('putString("state","interrupted")'));
    expect(block.indexOf("synchronized (STATE_LOCK)")).toBeLessThan(block.indexOf("context.getSharedPreferences(STORE, MODE_PRIVATE)"));
    const preIO = block.slice(0, block.indexOf("context.getSharedPreferences(STORE, MODE_PRIVATE)"));
    expect(preIO).toContain("synchronized (STATE_LOCK)");
    expect(preIO).toContain("if (permittedOwner != null && permittedOwner.serviceDestroyed) return;");
  });
});
