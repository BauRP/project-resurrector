package app.lovable.multicampov;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Bounded, explicitly initiated transfer of one diagnostic WebM.
 * Only app-owned temporary files and newly inserted Downloads rows are touched.
 * Camera/Binder and UI threads never perform file I/O. */
final class DiagnosticDownloadWriter {
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final int CHUNK_BYTES = 128 * 1024;
    private final ScheduledThreadPoolExecutor worker = new ScheduledThreadPoolExecutor(1);
    private final AtomicBoolean inFlight = new AtomicBoolean();
    private volatile boolean closed;
    private ScheduledFuture<?> expiry;
    private File stage;
    private volatile String token;
    private int expected, written;
    // Separate instance for private decoding. Public Downloads never uses it.
    interface PrivateFinish { JSObject finish(File file,int bytes) throws Exception; }
    private final java.util.concurrent.atomic.AtomicLong generation=new java.util.concurrent.atomic.AtomicLong();
    private long stageGeneration;
    void cancelPrivate(){generation.incrementAndGet();}
    long privateGeneration(){return generation.get();}
    void cancelMatchingPrivate(String id){if(id!=null&&id.equals(token))cancelPrivate();}


    DiagnosticDownloadWriter() {
        worker.setRemoveOnCancelPolicy(true);
        worker.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }

    void dispatch(Context context, PluginCall call) { dispatch(context,call,null,null); }
    void dispatch(Context context, PluginCall call,java.util.function.BooleanSupplier allowed,PrivateFinish finish) {
        if (closed || !inFlight.compareAndSet(false, true)) {
            call.reject("Передача файла уже выполняется или закрыта"); return;
        }
        try {
            worker.execute(() -> {
                try {
                    if (closed) throw new IllegalStateException("Передача закрыта");
                    String action = call.getString("action", "");
                    String id = call.getString("token", "");
                    if (id == null || !id.matches("[a-f0-9]{32}"))
                        throw new IllegalArgumentException("Некорректный ID передачи");
                    if(stage!=null&&finish!=null&&stageGeneration!=generation.get())clear();
                    if ("begin".equals(action)) {
                        if(finish!=null&&!allowed.getAsBoolean())throw new IllegalStateException("Диагностика отложена");
                        if (finish==null && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
                            context.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                            throw new IllegalStateException("Android не разрешил сохранение в Downloads");
                        if (stage != null) throw new IllegalStateException("Предыдущая передача ещё активна");
                        int size = call.getInt("bytes", 0);
                        if (size < 1024 || size > (finish==null?MAX_BYTES:32*1024*1024)) throw new IllegalArgumentException("Недопустимый размер WebM");
                        stage = File.createTempFile("diagnostic-webm-", ".tmp", context.getCacheDir());
                        token = id; expected = size; written = 0; stageGeneration=generation.get();
                        renewExpiry();
                        JSObject result = new JSObject(); result.put("accepted", true); call.resolve(result);
                        return;
                    }
                    if (stage == null || !id.equals(token)) throw new IllegalStateException("Передача не найдена");
                    if ("abort".equals(action)) {
                        clear(); call.resolve(); return;
                    }
                    if(finish!=null&&(!allowed.getAsBoolean()||stageGeneration!=generation.get()))throw new IllegalStateException("Диагностика остановлена");
                    if ("append".equals(action)) {
                        String encoded = call.getString("data", "");
                        if (encoded == null || encoded.isEmpty() || encoded.length() > ((CHUNK_BYTES + 2) / 3) * 4 ||
                            call.getInt("offset", -1) != written)
                            throw new IllegalArgumentException("Неверный блок передачи");
                        byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
                        if (bytes.length == 0 || bytes.length > CHUNK_BYTES || written + bytes.length > expected)
                            throw new IllegalArgumentException("Неверная длина блока");
                        try (FileOutputStream out = new FileOutputStream(stage, true)) { out.write(bytes); }
                        written += bytes.length; renewExpiry();
                        JSObject result = new JSObject(); result.put("written", written); call.resolve(result);
                        return;
                    }
                    if ("finish".equals(action)) {
                        if (written != expected || stage.length() != expected)
                            throw new IllegalStateException("WebM передан не полностью");
                        JSObject result = finish==null?publish(context):finish.finish(stage,expected);
                        clear(); call.resolve(result); return;
                    }
                    throw new IllegalArgumentException("Неизвестная команда передачи");
                } catch (Exception error) {
                    // Never clear a different session on an invalid token.
                    if (token != null && token.equals(call.getString("token"))) clear();
                    call.reject("Downloads: " + error.getMessage());
                } finally { inFlight.set(false); }
            });
        } catch (java.util.concurrent.RejectedExecutionException error) {
            inFlight.set(false); call.reject("Передача закрыта");
        }
    }

    private void renewExpiry() {
        if (expiry != null) expiry.cancel(false);
        expiry = worker.schedule(this::clear, 45, TimeUnit.SECONDS);
    }
    private void clear() {
        if (expiry != null) expiry.cancel(false);
        expiry = null;
        if (stage != null) stage.delete();
        stage = null; token = null; expected = 0; written = 0;
    }
    void close() {
        closed = true;cancelPrivate();
        try { worker.execute(this::clear); } catch (java.util.concurrent.RejectedExecutionException ignored) {}
        worker.shutdown();
    }

    private JSObject publish(Context context) throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return publishLegacy(context);
        android.content.ContentResolver resolver = context.getContentResolver();
        String filename = "MULTICAM-diagnostic-" + token + ".webm";
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "video/webm");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/MULTI-CAM POV");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IllegalStateException("Android не создал файл");
        boolean confirmed = false;
        try {
            MessageDigest original = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int copied = 0;
            try (InputStream in = new FileInputStream(stage); OutputStream out = resolver.openOutputStream(uri, "w")) {
                if (out == null) throw new IllegalStateException("Запись недоступна");
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (closed || copied + n > expected) throw new IllegalStateException("Передача остановлена");
                    out.write(buffer, 0, n); original.update(buffer, 0, n); copied += n;
                }
            }
            if (closed || copied != expected) throw new IllegalStateException("Неполная запись");
            ContentValues ready = new ContentValues(); ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(uri, ready, null, null) != 1) throw new IllegalStateException("Публикация не подтверждена");
            MessageDigest reopened = MessageDigest.getInstance("SHA-256");
            int read = 0;
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) throw new IllegalStateException("Файл не читается");
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (closed || read + n > expected) throw new IllegalStateException("Неверный размер файла");
                    reopened.update(buffer, 0, n); read += n;
                }
            }
            if (closed || read != expected || !MessageDigest.isEqual(original.digest(), reopened.digest()))
                throw new IllegalStateException("Байты опубликованного WebM отличаются");
            JSObject result = new JSObject();
            result.put("verified", true); result.put("bytes", read); result.put("filename", filename);
            confirmed = true;
            return result;
        } finally {
            if (!confirmed) try { resolver.delete(uri, null, null); } catch (Exception ignored) {}
        }
    }

    /** Android 7–9: the existing legacy write permission is requested only
     * for this explicit save. Never open an existing public file for writing. */
    private JSObject publishLegacy(Context context) throws Exception {
        if (context.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED ||
            !Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState()))
            throw new IllegalStateException("Downloads недоступна или разрешение отозвано");
        File root = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).getCanonicalFile();
        File dir = new File(root, "MULTI-CAM POV");
        if ((!dir.isDirectory() && !dir.mkdirs()) || !dir.getCanonicalFile().equals(dir))
            throw new IllegalStateException("Не удалось открыть папку Downloads");
        String filename = "MULTICAM-diagnostic-" + token + ".webm";
        File target = new File(dir, filename);
        if (closed || !target.createNewFile())
            throw new IllegalStateException("Новый файл Downloads не создан; существующие файлы не изменены");
        boolean confirmed = false;
        try {
            byte[] buffer = new byte[64 * 1024];
            MessageDigest sourceDigest = MessageDigest.getInstance("SHA-256");
            int copied = 0;
            try (InputStream in = new FileInputStream(stage); FileOutputStream out = new FileOutputStream(target)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (closed || copied + n > expected) throw new IllegalStateException("Передача остановлена");
                    out.write(buffer, 0, n); sourceDigest.update(buffer, 0, n); copied += n;
                }
                out.getFD().sync();
            }
            if (closed || copied != expected || target.length() != expected)
                throw new IllegalStateException("Неполная запись");
            MessageDigest readDigest = MessageDigest.getInstance("SHA-256");
            int read = 0;
            try (InputStream in = new FileInputStream(target)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (closed || read + n > expected) throw new IllegalStateException("Неверный размер файла");
                    readDigest.update(buffer, 0, n); read += n;
                }
            }
            if (closed || read != expected || !MessageDigest.isEqual(sourceDigest.digest(), readDigest.digest()))
                throw new IllegalStateException("Байты опубликованного WebM отличаются");
            JSObject result = new JSObject();
            result.put("verified", true); result.put("bytes", read); result.put("filename", filename);
            confirmed = true;
            return result;
        } finally {
            if (!confirmed) target.delete();
        }
    }
}
