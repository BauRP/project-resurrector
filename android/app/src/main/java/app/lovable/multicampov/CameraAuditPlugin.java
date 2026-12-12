package app.lovable.multicampov;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Fast bridge to a separate-process, read-only camera inventory.
 * The bridge never waits for CameraManager or JSON disk writes.
 */
@CapacitorPlugin(name = "CameraAudit", permissions = {
        @Permission(alias = "camera", strings = {Manifest.permission.CAMERA})
})
public final class CameraAuditPlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "multicam-audit-bridge-io");
        thread.setDaemon(true);
        return thread;
    });
    private volatile boolean destroyed;

    private boolean isClosing() {
        if (destroyed) return true;
        android.app.Activity activity = getActivity();
        return activity == null || activity.isFinishing() || activity.isDestroyed();
    }

    private void rejectClosed(PluginCall call) {
        try { call.reject("Camera audit Activity is closing"); }
        catch (RuntimeException ignored) { /* The original bridge may already be gone. */ }
    }

    /** Permission callbacks and queued work can outlive their original Activity.
     * Do not submit to a shut-down executor or launch a fresh service on behalf
     * of that closed screen. Existing independent service work is not stopped.
     */
    private void submitIo(PluginCall call, Runnable task) {
        if (isClosing()) { rejectClosed(call); return; }
        try {
            io.execute(() -> {
                if (isClosing()) { rejectClosed(call); return; }
                task.run();
            });
        } catch (RejectedExecutionException ignored) {
            rejectClosed(call);
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        submitIo(call, () -> {
            org.json.JSONObject full = CameraAuditService.readStatus(getContext());
            JSObject summary = new JSObject();
            // Never serialize a potentially large 1MB camera passport through
            // the WebView bridge on the every-two-second progress poll.
            summary.put("schema", full.optInt("schema", 2));
            summary.put("state", full.optString("state", "not-started"));
            summary.put("completed", full.optInt("completed", 0));
            summary.put("total", full.optInt("total", 0));
            summary.put("codecState", full.optString("codecState", "pending"));
            summary.put("codecIntegrityVersion", full.optInt("codecIntegrityVersion", 0));
            summary.put("metadataRowsValid", full.optBoolean("metadataRowsValid", false));
            summary.put("codecRowsValid", full.optBoolean("codecRowsValid", false));
            summary.put("planRowsValid", full.optBoolean("planRowsValid", false));
            summary.put("codecCompleted", full.optInt("codecCompleted", 0));
            summary.put("codecTotal", full.optInt("codecTotal", 0));
            summary.put("planState", full.optString("planState", "pending"));
            summary.put("planVersion", full.optInt("planVersion", 0));
            summary.put("planCompleted", full.optInt("planCompleted", 0));
            summary.put("planTotal", full.optInt("planTotal", 0));
            summary.put("planCandidateCount", full.optInt("planCandidateCount", 0));
            summary.put("planError", full.optString("planError", ""));
            summary.put("camera2EnumeratedIdCount", full.optInt("camera2EnumeratedIdCount", 0));
            summary.put("physicalIdsDisclosed", full.optInt("physicalIdsDisclosed", 0));
            summary.put("advancedState", full.optString("advancedState", "pending"));
            summary.put("cameras", new org.json.JSONObject());
            summary.put("updatedAt", full.optLong("updatedAt", 0));
            summary.put("error", full.optString("error", ""));
            summary.put("codecError", full.optString("codecError", ""));
            JSObject result = new JSObject();
            result.put("audit", summary);
            call.resolve(result);
        });
    }

    /** Full per-camera evidence is fetched only when explicitly needed. */
    @PluginMethod
    public void getPassport(PluginCall call) {
        submitIo(call, () -> {
            JSObject result = new JSObject();
            result.put("audit", CameraAuditService.read(getContext()));
            call.resolve(result);
        });
    }

    @PluginMethod
    public void startIfNeeded(PluginCall call) {
        if (isClosing()) { rejectClosed(call); return; }
        // The caller opens the app explicitly before requesting CAMERA permission.
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("camera", call, "onAuditPermission");
            return;
        }
        submitIo(call, () -> startIfReady(call));
    }

    @PermissionCallback
    private void onAuditPermission(PluginCall call) {
        if (isClosing()) { rejectClosed(call); return; }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            JSObject denied = new JSObject();
            denied.put("started", false);
            denied.put("reason", "camera-permission-denied");
            call.resolve(denied);
            return;
        }
        submitIo(call, () -> startIfReady(call));
    }

    private void startIfReady(PluginCall call) {
        if (CameraAuditService.inventoryComplete(getContext())) {
            JSObject complete = new JSObject();
            complete.put("started", false);
            complete.put("reason", "already-complete");
            call.resolve(complete);
            return;
        }
        if (isClosing()) { rejectClosed(call); return; }
        try {
            // This is a short metadata scan, not camera capture. Do not claim
            // it is an unrestricted foreground/background recording service.
            Intent intent = new Intent(getContext(), CameraAuditService.class);
            getContext().startService(intent);
            JSObject started = new JSObject();
            started.put("started", true);
            call.resolve(started);
        } catch (Exception error) {
            JSObject failed = new JSObject();
            failed.put("started", false);
            failed.put("reason", error.getClass().getSimpleName());
            call.resolve(failed);
        }
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        io.shutdown();
        super.handleOnDestroy();
    }
}
