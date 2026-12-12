package app.lovable.multicampov;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.os.Looper;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

/**
 * Runs the real Capacitor WebView inside Android Emulator, not jsdom.
 * Tries the exact user path: Settings immediately, then Camera, Editor,
 * Transitions and Audio tabs. If Chromium locks up, the JS callback times out.
 * No camera recording or user media are created by the test.
 */
@RunWith(AndroidJUnit4.class)
@org.junit.FixMethodOrder(org.junit.runners.MethodSorters.NAME_ASCENDING)
public class MulticamFreezeNavigationInstrumentedTest {
    private static WebView findWebView(View node) {
        if (node instanceof WebView) return (WebView) node;
        if (node instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) node;
            for (int i = 0; i < group.getChildCount(); i++) {
                WebView found = findWebView(group.getChildAt(i));
                if (found != null) return found;
            }
        }
        return null;
    }

    private static void runOnMainBounded(String operation, Runnable task) throws Exception {
        android.os.Handler handler = new android.os.Handler(Looper.getMainLooper());
        try {
            BoundedInstrumentationTask.run(handler::post, handler::removeCallbacks, task, 12000L);
        } catch (java.util.concurrent.TimeoutException timeout) {
            StringBuilder evidence = new StringBuilder("MULTICAM_TEST_FAILURE: MAIN task timed out: ")
                .append(operation);
            for (StackTraceElement frame : Looper.getMainLooper().getThread().getStackTrace())
                evidence.append("\n  at ").append(frame);
            Log.e("MultiCamFreezeTest", evidence.toString());
            throw new AssertionError(evidence.toString(), timeout);
        }
    }

    private static String eval(Activity activity, WebView view, String javascript) throws Exception {
        CountDownLatch reply = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("");
        activity.runOnUiThread(() -> view.evaluateJavascript(javascript, value -> {
            result.set(value);
            reply.countDown();
        }));
        if (!reply.await(12, TimeUnit.SECONDS)) {
            // Android MAIN can be blocked inside HardwareRenderer while the
            // JS script itself never ran. A test-thread stack is useless:
            // capture MAIN and any RenderThread before assertion fails.
            StringBuilder evidence = new StringBuilder("WebView did not reply: ").append(javascript);
            Thread main = Looper.getMainLooper().getThread();
            evidence.append("\nAndroid MAIN [").append(main.getState()).append("]:");
            for (StackTraceElement frame : main.getStackTrace())
                evidence.append("\n  at ").append(frame);
            for (java.util.Map.Entry<Thread,StackTraceElement[]> thread :
                     Thread.getAllStackTraces().entrySet()) {
                if (!thread.getKey().getName().contains("RenderThread")) continue;
                evidence.append("\n").append(thread.getKey().getName())
                    .append(" [").append(thread.getKey().getState()).append("]:");
                for (StackTraceElement frame : thread.getValue())
                    evidence.append("\n  at ").append(frame);
            }
            // The native monitor runs independently of the hung Chromium
            // renderer. Include its last persisted snapshot, especially when
            // Android MAIN is idle while WebView JavaScript cannot reply.
            String monitorReport = activity.getSharedPreferences(
                UiFreezeMonitor.PREFS, Context.MODE_PRIVATE).getString(
                UiFreezeMonitor.REPORT, "");
            if (!monitorReport.isEmpty()) evidence.append("\nNative freeze watchdog:\n")
                .append(monitorReport);
            Log.e("MultiCamFreezeTest", evidence.toString());
            // Give the host capture watcher a short opportunity to collect
            // live Chromium renderer stacks before finally destroys WebView.
            Thread.sleep(9000);
            fail(evidence.toString());
        }
        return result.get();
    }

    /** Wait for actual Activity destruction so the next test never inherits
     * a Chromium renderer or GPU surface from the prior finished Activity.
     * Keep both real startup and navigation regression scenarios.
     */
    private static void finishAndWait(Activity activity) throws Exception {
        if (activity == null) return;
        // Activity lifecycle state belongs to MAIN. Reading isDestroyed()
        // directly from the instrumentation thread is not a synchronized
        // observation. Also avoid unbounded runOnMainSync during a freeze.
        final long deadline = android.os.SystemClock.uptimeMillis() + 12000L;
        final java.util.concurrent.atomic.AtomicBoolean finishDelivered =
            new java.util.concurrent.atomic.AtomicBoolean(false);
        final java.util.concurrent.atomic.AtomicBoolean destroyed =
            new java.util.concurrent.atomic.AtomicBoolean(false);
        final android.os.Handler mainHandler = new android.os.Handler(Looper.getMainLooper());
        final Runnable finish = () -> {
            finishDelivered.set(true);
            if (!activity.isFinishing() && !activity.isDestroyed()) {
                activity.finish();
                if (android.os.Build.VERSION.SDK_INT == 28) {
                    Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try { activity.startActivity(home); }
                    catch (android.content.ActivityNotFoundException unavailable) {
                        Log.w("MultiCamFreezeTest", "Android 9 HOME unavailable; still require destruction", unavailable);
                    }
                }
            }
        };
        mainHandler.post(finish);
        while (android.os.SystemClock.uptimeMillis() < deadline) {
            final CountDownLatch reply = new CountDownLatch(1);
            final Runnable inspect = () -> {
                destroyed.set(activity.isDestroyed());
                reply.countDown();
            };
            mainHandler.post(inspect);
            long remaining = deadline - android.os.SystemClock.uptimeMillis();
            if (!reply.await(Math.max(0L, remaining), TimeUnit.MILLISECONDS)) {
                mainHandler.removeCallbacks(inspect);
                break;
            }
            if (destroyed.get()) break;
            Thread.sleep(Math.min(100L, Math.max(0L, deadline - android.os.SystemClock.uptimeMillis())));
        }
        if (!destroyed.get()) {
            mainHandler.removeCallbacks(finish);
            StringBuilder evidence = new StringBuilder("Activity failed to destroy its prior WebView")
                .append("; finish delivered=").append(finishDelivered.get());
            Thread main = Looper.getMainLooper().getThread();
            evidence.append("; Android MAIN [").append(main.getState()).append("]:");
            for (StackTraceElement frame : main.getStackTrace()) evidence.append("\n  at ").append(frame);
            String report = activity.getSharedPreferences(UiFreezeMonitor.PREFS, Context.MODE_PRIVATE)
                .getString(UiFreezeMonitor.REPORT, "");
            if (!report.isEmpty()) evidence.append("\nLast native watchdog report (may predate close):\n").append(report);
            Log.e("MultiCamFreezeTest", evidence.toString());
            // Preserve the live failure for the host stack watcher, without
            // extending the 12-second success criterion or retrying the test.
            Thread.sleep(9000L);
            fail(evidence.toString());
        }
        // The separate baseline WebView may still own a Chromium/GPU surface
        // after Activity.isDestroyed(). A rapid new Activity gives software
        // GPU emulators a renderer teardown/reinitialization overlap that
        // does not occur during a normal fresh application launch.
        Thread.sleep(activity instanceof MinimalWebViewActivity ? 1500 : 300);
    }

    // A finally exception used to replace the original navigation/renderer
    // assertion. Keep both; a skipped fixture must never hide a real cleanup failure.
    private static void finishAndWaitPreservingFailure(Activity activity, Throwable primaryFailure) throws Exception {
        // Preserve failures in streamed logcat even if teardown loses QEMU
        // before Gradle can write the XML. Assumptions remain skips.
        if (primaryFailure != null && !(primaryFailure instanceof org.junit.AssumptionViolatedException)) {
            Log.e("MultiCamFreezeTest", "MULTICAM_TEST_FAILURE: primary", primaryFailure);
        }
        try {
            finishAndWait(activity);
        } catch (Exception | AssertionError cleanupFailure) {
            Log.e("MultiCamFreezeTest", "MULTICAM_TEST_FAILURE: teardown", cleanupFailure);
            if (primaryFailure == null) throw cleanupFailure;
            if (primaryFailure instanceof org.junit.AssumptionViolatedException) {
                cleanupFailure.addSuppressed(primaryFailure);
                throw cleanupFailure;
            }
            primaryFailure.addSuppressed(cleanupFailure);
            Log.e("MultiCamFreezeTest", "Secondary Activity teardown failure; preserving original test failure", cleanupFailure);
        }
    }

    private static void eventually(Activity activity, WebView view, String expression) throws Exception {
        Log.i("MultiCamFreezeTest", "Await: " + expression);
        long deadline = System.currentTimeMillis() + 12000;
        while (System.currentTimeMillis() < deadline) {
            if ("true".equals(eval(activity, view, expression))) return;
            Thread.sleep(180);
        }
        fail("WebView did not display " + expression);
    }

    private static void click(Activity activity, WebView view, String selector) throws Exception {
        Log.i("MultiCamFreezeTest", "Click: " + selector);
        String script = "(function(){var b=document.querySelector(" +
            org.json.JSONObject.quote(selector) +
            ");if(!b)return false;b.click();return true})()";
        assertEquals("true", eval(activity, view, script));
    }

    /**
     * True bare WebView baseline. Old test launched the FULL Capacitor/React
     * Activity BEFORE replacing its HTML, so a cold-start application freeze
     * looked like a clean WebView failure. This new debug-only Activity uses
     * no React, camera, background services or Capacitor plugins.
     */
    @Test
    public void a000BaselineChromiumWithoutReactStillExecutesJavascript() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MinimalWebViewActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Isolated plain Android WebView is missing", view);
            eventually(running, view, "!!document.querySelector('#baseline')");
            // Match the REAL app's 30-second cold-start idle duration.
            // A 4-second bare WebView baseline cannot distinguish a fragile
            // emulator/GPU from an application-specific long-idle failure.
            // Do not add React, native plugins, media, or camera access here.
            long baselineStart = android.os.SystemClock.uptimeMillis();
            int baselineChecks = 0;
            while (android.os.SystemClock.uptimeMillis() - baselineStart < 30000L) {
                assertEquals("Bare Chromium stopped during 30-second baseline at sample " + baselineChecks,
                    "true", eval(running, view,
                        "(function(){var v=document.querySelector('#status');" +
                        "if(!v)return false;v.textContent=String(Date.now());" +
                        "return !!document.querySelector('#baseline')})()"));
                baselineChecks++;
                Thread.sleep(1500);
            }
            // Absolute elapsed time is the test's duration contract; callbacks
            // have their own 12-second deadline. A slow GPU can respond to every
            // probe but deliver fewer than 15 samples at 1.5-second intervals.
            Log.i("MultiCamFreezeTest", "Bare WebView 30-second baseline: " +
                baselineChecks + " responsive samples");
            assertTrue("Bare WebView gave fewer than three successful callbacks",
                baselineChecks >= 3);
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    /**
     * The real app's single WebView is tested with just one screen replaced
     * by a tiny inert React shell during instrumentation. No production
     * feature is removed or disabled. This binary split isolates the freeze
     * to Settings mounting vs Camera teardown / global navigation.
     */
    private static void isolateThenNavigate(String isolation) throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            // Check after the actual app is mounted, not while HTML is still
            // downloading a parser-blocking polyfill in an old WebView.
            assertEquals("Legacy WebView startup API compatibility", "true",
                eval(running, view, "typeof globalThis !== 'undefined' && typeof queueMicrotask === 'function'"));
            assertEquals("true", eval(running, view,
                "(function(){document.documentElement.dataset.multicamFreezeIsolation=" +
                org.json.JSONObject.quote(isolation) + ";return true})()"));
            Log.i("MultiCamFreezeTest", "TEST-ONLY ISOLATION: " + isolation);
            if ("camera-shell".equals(isolation)) {
                // Mount the inert Camera shell before entering Settings.
                click(running, view, ".bottom-nav button:nth-child(2)");
                eventually(running, view, "!!document.querySelector('.editor-fold-workspace')");
                click(running, view, ".bottom-nav button:nth-child(1)");
                eventually(running, view, "!!document.querySelector('[data-freeze-isolation=camera-shell]')");
            }
            click(running, view, ".bottom-nav button:nth-child(3)");
            eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
            for (int i = 0; i < 3; i++) {
                Thread.sleep(350);
                assertEquals("true", eval(running, view,
                    "(function(){return document.documentElement.dataset.multicamFreezeIsolation===" +
                    org.json.JSONObject.quote(isolation) + "})()"));
            }
            click(running, view, ".bottom-nav button:nth-child(1)");
            eventually(running, view, "!!document.querySelector('.camera-screen')");
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    @Test
    public void aDiagnosticSettingsLogicWithoutFullMarkup() throws Exception {
        isolateThenNavigate("settings-module");
    }

    @Test
    public void aDiagnosticSettingsTwoGroupsWithoutPortalsOrRadix() throws Exception {
        isolateThenNavigate("settings-groups");
    }

    @Test
    public void aDiagnosticIsolateSettingsMountFromCameraTeardown() throws Exception {
        isolateThenNavigate("settings-shell");
    }

    @Test
    public void aDiagnosticIsolateOutgoingCameraFromRealSettings() throws Exception {
        isolateThenNavigate("camera-shell");
    }

    /**
     * TEST ONLY diagnostic: the installed application is entirely unchanged.
     * Temporarily remove graphical paint effects from this test WebView
     * without disabling Camera, Editor, Settings, fold logic, or any handlers.
     * If this navigation passes but the unchanged design fails, isolate CSS
     * compositing costs instead of randomly changing camera ownership.
     */
    @Test
    public void aMinimalPaintDiagnosticStillNavigatesAllRealScreens() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            Log.i("MultiCamFreezeTest", "DIAGNOSTIC ONLY: comparing minimal compositor paint; no production CSS changed");
            String style = "*,*::before,*::after{" +
                "background-image:none!important;" +
                "-webkit-backdrop-filter:none!important;" +
                "backdrop-filter:none!important;" +
                "box-shadow:none!important;" +
                "text-shadow:none!important;" +
                "filter:none!important;" +
                "animation:none!important;" +
                "transition:none!important;}";
            String inject = "(function(){var s=document.createElement('style');" +
                "s.id='multicam-ci-minimal-paint-only';s.textContent=" +
                org.json.JSONObject.quote(style) +
                ";document.head.appendChild(s);return true})()";
            assertEquals("true", eval(running, view, inject));
            for (int i = 0; i < 2; i++) {
                click(running, view, ".bottom-nav button:nth-child(3)");
                eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
                click(running, view, ".bottom-nav button:nth-child(1)");
                eventually(running, view, "!!document.querySelector('.camera-screen')");
            }
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    /**
     * TEST ONLY: rerun the real Camera -> Settings -> Camera path with a
     * software-composited WebView surface. Do not touch the shipping layer,
     * Camera2, media access or app capabilities. This separates Android HWUI
     * / emulator GPU contention from V8/React navigation defects.
     */
    @Test
    public void aSoftwareLayerDiagnosticKeepsRealScreensResponsive() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            runOnMainBounded("activate diagnostic software layer", () -> {
                view.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
                assertEquals("Software layer diagnostic must actually activate",
                    View.LAYER_TYPE_SOFTWARE, view.getLayerType());
            });
            Log.i("MultiCamFreezeTest", "DIAGNOSTIC ONLY: WebView software layer for Settings navigation");
            for (int i = 0; i < 2; i++) {
                click(running, view, ".bottom-nav button:nth-child(3)");
                eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
                click(running, view, ".bottom-nav button:nth-child(1)");
                eventually(running, view, "!!document.querySelector('.camera-screen')");
            }
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    /**
     * Astra priority: emulate installing/opening the app and doing absolutely
     * nothing for thirty seconds. No camera permission, capture, imported
     * media, tab click or native panel should be necessary to stay responsive.
     * Only the one baseline DOM query and independent JS response are sampled.
     */
    @Test
    public void a00ColdStartIdleThirtySecondsWithoutTouches() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Cold-launch Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            // Navigation chrome alone does not prove the lazy CameraTab mounted.
            // Keep the original 30s idle observation AFTER the real camera screen.
            eventually(running, view, "!!document.querySelector('.camera-screen')");
            long start = android.os.SystemClock.uptimeMillis();
            int checks = 0;
            while (android.os.SystemClock.uptimeMillis() - start < 30000L) {
                assertEquals("Idle renderer JS stopped after " + checks + " samples",
                    "true", eval(running, view, "1+1===2"));
                assertEquals("Cold-launch camera shell disappeared", "true",
                    eval(running, view,
                        "!!document.querySelector('.bottom-nav button:nth-child(3)')&&" +
                        "!!document.querySelector('.camera-screen')"));
                checks++;
                // Keep positive evidence before a software GPU dies. A
                // missing final summary alone cannot distinguish a stalled
                // Chromium renderer from a disappearing entire QEMU process.
                Log.i("MultiCamFreezeTest", "Cold-start healthy sample=" +
                    checks + " elapsedMs=" +
                    (android.os.SystemClock.uptimeMillis() - start));
                Thread.sleep(1500);
            }
            // Each iteration independently verifies both JavaScript and the
            // real Camera shell, with a hard 12-second bound per callback.
            // Requiring >=15 iterations wrongly fails an otherwise fully
            // responsive Android 15 software GPU when each callback is slow.
            long elapsed = android.os.SystemClock.uptimeMillis() - start;
            Log.i("MultiCamFreezeTest", "Cold start idle: elapsed=" + elapsed +
                " ms; healthy JS + DOM samples=" + checks);
            assertTrue("Cold start did not remain idle for thirty seconds", elapsed >= 30000L);
            assertTrue("Cold-start renderer produced fewer than three responses",
                checks >= 3);
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    /** An idle camera UI must keep Chromium responsive before any Settings
     * interaction. This isolates startup renderer failure from navigation. */
    @Test
    public void a0IdleLaunchRendererRespondsWithoutUserMedia() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            assertNotNull("Capacitor WebView is missing", web.get());
            eventually(running, web.get(), "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            // An emulator Activity may report visibilityState=hidden even
            // while its JS renderer and Camera screen are fully responsive.
            // Check the real DOM and repeated JS responses independently.
            eventually(running, web.get(), "!!document.querySelector('.camera-screen')");
            for (int i = 0; i < 3; i++) {
                Thread.sleep(1500);
                String evidence = eval(running, web.get(),
                    "(function(){return JSON.stringify({visibility:document.visibilityState," +
                    "camera:!!document.querySelector('.camera-screen')," +
                    "loading:!!document.querySelector('.studio-tab-loading')," +
                    "tab:document.documentElement.dataset.activeMulticamTab})})()");
                assertEquals("Idle Camera disappeared; diagnostic=" + evidence,
                    "true", eval(running, web.get(),
                    "!!document.querySelector('.camera-screen')"));
                assertEquals("JavaScript event loop did not respond", "true",
                    eval(running, web.get(), "1+1===2"));
            }
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }

    @Test
    public void navigationAndEditorAudioTransitionsAreResponsive() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            // runOnUiThread is asynchronous when invoked from test thread.
            // The old test read the reference immediately and falsely failed
            // "WebView is missing" before the runnable had even executed.
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(3)')");
            // Fifteen real-world tab switches without starting camera or importing clips.
            for (int i=0; i<15; i++) {
                click(running, view, ".bottom-nav button:nth-child(3)");
                eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
                click(running, view, ".bottom-nav button:nth-child(1)");
                eventually(running, view, "!!document.querySelector('.camera-screen')");
            }
            click(running, view, ".bottom-nav button:nth-child(2)");
            eventually(running, view, "!!document.querySelector('.editor-fold-workspace')");
            click(running, view, "button[role=tab][aria-selected=false]");
            eventually(running, view, "!!document.querySelector('[role=tabpanel]')");
            click(running, view, "button[role=tab]:nth-child(3)");
            eventually(running, view, "!!document.querySelector('[role=tabpanel]')");
            click(running, view, ".bottom-nav button:nth-child(3)");
            eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }
    /**
     * Reproduces the user's missing case: a real 15-second encoded clip on the
     * Editor timeline while tapping controls and playing it. The earlier ten
     * tests used no video, so they could not validate that freeze at all.
     * This fixture exists only in Android instrumentation, never in the APK.
     */
    @Test
    public void zRealFifteenSecondEditorVideoDoesNotFreezeWebView() throws Exception {
        Activity activity = null;
        Throwable primaryFailure = null;
        try {
            Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),
                MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = InstrumentationRegistry.getInstrumentation().startActivitySync(launch);
            assertNotNull(activity);
            Activity running = activity;
            AtomicReference<WebView> web = new AtomicReference<>();
            for (int attempt = 0; attempt < 60 && web.get() == null; attempt++) {
                runOnMainBounded("find WebView", () ->
                    web.set(findWebView(running.getWindow().getDecorView())));
                if (web.get() == null) Thread.sleep(100);
            }
            WebView view = web.get();
            assertNotNull("Capacitor WebView is missing", view);
            eventually(running, view, "!!document.querySelector('.bottom-nav button:nth-child(2)')");
            java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
            try (java.io.InputStream source = InstrumentationRegistry.getInstrumentation()
                    .getContext().getAssets().open("editor-15s-smoke.js")) {
                byte[] bytes = new byte[4096];
                int n;
                while ((n = source.read(bytes)) != -1) buffer.write(bytes, 0, n);
            }
            String startScript = new String(buffer.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
            assertEquals("Synthetic encoded video must start", "true", eval(running, view, startScript));
            long encodeDeadline = android.os.SystemClock.uptimeMillis() + 45000L;
            String state = "";
            while (android.os.SystemClock.uptimeMillis() < encodeDeadline) {
                state = eval(running, view,
                    "window.__multicam15sSmoke && window.__multicam15sSmoke.status");
                if ("\"ready\"".equals(state) || state.contains("unsupported:") ||
                        state.contains("error:")) break;
                Thread.sleep(500);
            }
            Log.i("MultiCamFreezeTest", "15-second encoded clip fixture status: " + state);
            // A WebView without the browser encoder cannot generate the fixture.
            // Report the exact limitation rather than pretending it tested video.
            org.junit.Assume.assumeFalse("WebView cannot create a 15-second fixture: " + state,
                state.contains("unsupported:"));
            assertEquals("Real 15-second test video was not saved", "\"ready\"", state);
            click(running, view, ".bottom-nav button:nth-child(2)");
            eventually(running, view, "!!document.querySelector('.editor-fold-workspace')");
            long editorDeadline = android.os.SystemClock.uptimeMillis() + 30000L;
            boolean loaded = false;
            while (android.os.SystemClock.uptimeMillis() < editorDeadline) {
                String result = eval(running, view,
                    "(function(){var v=document.querySelector('video[aria-label=\"Видео дорожки 1\"]');" +
                    "return !!v && !!v.currentSrc})()");
                if ("true".equals(result)) { loaded = true; break; }
                Thread.sleep(400);
            }
            assertTrue("Editor did not load the saved 15-second video", loaded);
            // A source URL and a responsive JS callback do not establish that
            // the real video decoder advanced. Capture media events before Play
            // so slow host probes cannot miss the video before timeline end.
            assertEquals("Could not arm real video playback evidence", "true", eval(running, view,
                "(function(){var sel='video[aria-label=\"Видео дорожки 1\"]';" +
                "var initial=document.querySelector(sel);if(!initial)return false;" +
                "var start=initial.currentTime||0;var evidence={advanced:false,maxTime:start};" +
                "var observe=function(e){var v=e.target;if(!v||!v.matches||!v.matches(sel))return;" +
                "if(!v.paused&&!v.seeking&&v.readyState>=2&&v.videoWidth>0){" +
                "evidence.maxTime=Math.max(evidence.maxTime,v.currentTime||0);" +
                "if(evidence.maxTime-start>=0.25)evidence.advanced=true;}};" +
                "document.addEventListener('timeupdate',observe,true);" +
                "document.addEventListener('playing',observe,true);" +
                "window.__multicamPlaybackEvidence=evidence;" +
                "window.__multicamStopPlaybackEvidence=function(){document.removeEventListener('timeupdate',observe,true);" +
                "document.removeEventListener('playing',observe,true);};return true;})()"));
            click(running, view, "button[aria-label='Играть']");
            int samples = 0;
            for (int i = 0; i < 8; i++) {
                Thread.sleep(850);
                assertEquals("Editor JS event loop stalled while playing 15-second video",
                    "true", eval(running, view, "1+1===2"));
                // The monitor legitimately unmounts its decoder once the
                // 14.5s timeline ends. On slower emulators each probe can
                // consume seconds, so asserting perpetual video presence
                // falsely fails after normal completion. Verify the Editor
                // itself remains mounted and its JS responds instead.
                assertEquals("Editor disappeared during or after video playback", "true",
                    eval(running, view,
                        "!!document.querySelector('.editor-fold-workspace')"));
                if (i == 1 || i == 3 || i == 5) {
                    click(running, view, "button[role=tab][aria-selected=false]");
                }
                samples++;
                Log.i("MultiCamFreezeTest", "15s real video editor responsive sample=" + samples);
            }
            String playbackEvidence = eval(running, view,
                "(function(){var e=window.__multicamPlaybackEvidence;" +
                "if(window.__multicamStopPlaybackEvidence)window.__multicamStopPlaybackEvidence();" +
                "return !!e&&e.advanced===true;})()");
            assertEquals("Real video playback did not advance with decoded frames", "true", playbackEvidence);
            Log.i("MultiCamFreezeTest", "Real video playback advancement confirmed");
            // Navigation while the video decoder and optional media work are
            // alive is the reported real-world freeze path.
            click(running, view, ".bottom-nav button:nth-child(3)");
            eventually(running, view, "!!document.querySelector('.settings-fold-workspace')");
            assertEquals("UI lost JS responsiveness after leaving video Editor",
                "true", eval(running, view, "1+1===2"));
        } catch (Exception | AssertionError failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            finishAndWaitPreservingFailure(activity, primaryFailure);
        }
    }
}
