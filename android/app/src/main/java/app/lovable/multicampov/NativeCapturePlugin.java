package app.lovable.multicampov;

import android.Manifest;
import android.content.Intent;
import android.graphics.SurfaceTexture;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.view.View;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import java.lang.ref.WeakReference;
import android.view.TextureView;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.webkit.WebView;
import android.content.pm.PackageManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

@CapacitorPlugin(name="NativeCapture", permissions={
 @Permission(alias="camera",strings={Manifest.permission.CAMERA}),
 @Permission(alias="microphone",strings={Manifest.permission.RECORD_AUDIO}),
 @Permission(alias="legacyDownloads",strings={Manifest.permission.WRITE_EXTERNAL_STORAGE})
})
public class NativeCapturePlugin extends Plugin {
 private final DiagnosticDownloadWriter diagnosticDownloads = new DiagnosticDownloadWriter();
 private final DiagnosticDownloadWriter diagnosticDecodeInput = new DiagnosticDownloadWriter();
 private final java.util.concurrent.ExecutorService frameDecodeWorker=
     java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
       Thread t=new Thread(r,"multicam-diagnostic-frame-decode");t.setDaemon(true);return t;
     });
 private final java.util.concurrent.atomic.AtomicReference<String> frameDecodeToken=
     new java.util.concurrent.atomic.AtomicReference<>();
 private final java.util.concurrent.atomic.AtomicBoolean frameDecodeRunning=
     new java.util.concurrent.atomic.AtomicBoolean(false);
 private volatile boolean frameDecodeForeground=true;
 @Override protected void handleOnPause(){
   frameDecodeForeground=false;frameDecodeToken.set(null);diagnosticDecodeInput.cancelPrivate();super.handleOnPause();
 }
 @Override protected void handleOnResume(){
   frameDecodeForeground=true;super.handleOnResume();
 }
 @PluginMethod public void cancelDiagnosticFrameDecode(PluginCall call){
   String token=call.getString("token");
   if(token!=null&&token.equals(frameDecodeToken.get()))frameDecodeToken.compareAndSet(token,null);
   call.resolve();
 }
 @PluginMethod public void diagnosticEncoderProbe(PluginCall call){
   final String token=call.getString("token"),name=call.getString("name"),mime=call.getString("mime");
   final int width=call.getInt("width",0),height=call.getInt("height",0),fps=call.getInt("fps",0);
   if(token==null||!token.matches("[a-f0-9]{32}")||!frameDecodeForeground||!frameDecodeRunning.compareAndSet(false,true)){
     call.reject("Кодировщик занят или проба недоступна");return;
   }
   frameDecodeToken.set(token);
   final android.content.Context context=getContext().getApplicationContext();
   try{
     frameDecodeWorker.execute(()->{
       try{
         final long[] lastSafety={-1000L};final boolean[] safe={true};
         java.util.function.BooleanSupplier allowed=()->{
           if(!frameDecodeForeground||!token.equals(frameDecodeToken.get())||Thread.currentThread().isInterrupted()||NativeCaptureService.hasActiveInstance())return false;
           long now=android.os.SystemClock.elapsedRealtime();
           if(now-lastSafety[0]>=500L){lastSafety[0]=now;safe[0]=CameraAuditResourceGuard.pauseReason(context)==null;}
           return safe[0];
         };
         JSObject result=DiagnosticEncoderProbe.run(name,mime,width,height,fps,allowed);
         if(!allowed.getAsBoolean())throw new IllegalStateException("Проба остановлена");
         call.resolve(result);
       }catch(Exception error){call.reject("Практическая проба кодировщика не подтверждена");}
       finally{frameDecodeToken.compareAndSet(token,null);frameDecodeRunning.set(false);}
     });
   }catch(java.util.concurrent.RejectedExecutionException error){
     frameDecodeToken.compareAndSet(token,null);frameDecodeRunning.set(false);call.reject("Activity закрыта");
   }
 }
 @PluginMethod public void diagnosticFrameDecode(PluginCall call){
   Long id=call.getLong("captureId");String token=call.getString("token");
   if(id==null||id<=0||token==null||!token.matches("[a-f0-9]{32}")||!frameDecodeForeground||
      !frameDecodeRunning.compareAndSet(false,true)){call.reject("Проверка кадров недоступна или уже выполняется");return;}
   frameDecodeToken.set(token);
   final android.content.Context context=getContext().getApplicationContext();
   try{
     frameDecodeWorker.execute(()->{
       try{
         final JSObject source=NativeCaptureService.diagnosticEditorSource(context,id);
         final java.io.File file=new java.io.File(source.getString("path",""));
         final long bytes=file.length();
         final long[] lastSafety={-1000L};final boolean[] safe={true};
         java.util.function.BooleanSupplier allowed=()->{
           if(!frameDecodeForeground||!token.equals(frameDecodeToken.get())||Thread.currentThread().isInterrupted()||
              NativeCaptureService.hasActiveInstance())return false;
           long now=android.os.SystemClock.elapsedRealtime();
           if(now-lastSafety[0]>=500L){lastSafety[0]=now;safe[0]=CameraAuditResourceGuard.pauseReason(context)==null;}
           return safe[0];
         };
         JSObject result=NativeDiagnosticFrameDecoder.inspect(file,id,bytes,allowed);
         JSObject latest=NativeCaptureService.diagnosticEditorSource(context,id);
         if(!allowed.getAsBoolean()||!source.getString("path","").equals(latest.getString("path",""))||file.length()!=bytes)
           throw new IllegalStateException("Источник изменился или проверка остановлена");
         call.resolve(result);
       }catch(Exception error){call.reject("Проверка кадров не подтверждена: "+error.getMessage());}
       finally{frameDecodeToken.compareAndSet(token,null);frameDecodeRunning.set(false);}
     });
   }catch(java.util.concurrent.RejectedExecutionException error){
     frameDecodeToken.compareAndSet(token,null);frameDecodeRunning.set(false);call.reject("Activity закрыта");
   }
 }
 @PluginMethod public void diagnosticWebmDecode(PluginCall call){
   final android.content.Context context=getContext().getApplicationContext();
   final long generation=diagnosticDecodeInput.privateGeneration();
   final long[] lastSafety={-1000L};final boolean[] safe={true};
   java.util.function.BooleanSupplier allowed=()->{
     if(!frameDecodeForeground||NativeCaptureService.hasActiveInstance()||
        generation!=diagnosticDecodeInput.privateGeneration()||Thread.currentThread().isInterrupted())return false;
     long now=android.os.SystemClock.elapsedRealtime();
     if(now-lastSafety[0]>=500L){lastSafety[0]=now;safe[0]=CameraAuditResourceGuard.pauseReason(context)==null;}
     return safe[0];
   };
   diagnosticDecodeInput.dispatch(context,call,allowed,(file,bytes)->{
     Long id=call.getLong("captureId");
     if(id==null||id<=0||!allowed.getAsBoolean()||!frameDecodeRunning.compareAndSet(false,true))
       throw new IllegalStateException("Декодер занят или запись недоступна");
     try{
       boolean mp4="mp4".equals(call.getString("format"));
       if(!mp4 && bytes>16*1024*1024)throw new IllegalStateException("Предел WebM");
       return NativeDiagnosticFrameDecoder.inspect(file,id,bytes,allowed,!mp4);
     }
     finally{frameDecodeRunning.set(false);}
   });
 }
 @PluginMethod public void cancelDiagnosticWebmDecode(PluginCall call){
   // Only the matching private transfer may be cancelled by a late JS call.
   diagnosticDecodeInput.cancelMatchingPrivate(call.getString("token"));call.resolve();
 }
 @PluginMethod public void diagnosticDownload(PluginCall call) {
   if ("begin".equals(call.getString("action")) &&
       android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.Q &&
       getPermissionState("legacyDownloads") != com.getcapacitor.PermissionState.GRANTED) {
     requestPermissionForAlias("legacyDownloads",call,"diagnosticDownloadPermission");
     return;
   }
   diagnosticDownloads.dispatch(getContext().getApplicationContext(),call);
 }
 @com.getcapacitor.annotation.PermissionCallback
 private void diagnosticDownloadPermission(PluginCall call) {
   if (getPermissionState("legacyDownloads") != com.getcapacitor.PermissionState.GRANTED) {
     call.reject("Разрешение на сохранение в Downloads не предоставлено"); return;
   }
   diagnosticDownloads.dispatch(getContext().getApplicationContext(),call);
 }
 private TextureView directView;
 private String directOwner;
 private SurfaceTexture directBufferTexture;
 private int directBufferWidth,directBufferHeight;
 // Main-thread only; never take Camera2's STATE_LOCK for geometry.
 private DirectPreviewGeometry directGeometry;
 private void clearDirectBuffer(){
   directBufferTexture=null;directBufferWidth=0;directBufferHeight=0;directGeometry=null;
 }
 private void applyDirectPreviewTransform(){
   TextureView view=directView;
   if(view==null||directBufferTexture==null||view.getSurfaceTexture()!=directBufferTexture){directGeometry=null;return;}
   DirectPreviewGeometry next=DirectPreviewGeometry.cover(view.getWidth(),view.getHeight(),directBufferWidth,directBufferHeight);
   if(next==null){directGeometry=null;return;}
   Matrix matrix=new Matrix();
   matrix.setScale(next.scaleX,next.scaleY,view.getWidth()/2f,view.getHeight()/2f);
   view.setTransform(matrix);
   directGeometry=next;
 }
 /** Camera2 reports its actual chosen buffer, not the requested recording size. */
 static void onDirectPreviewBufferSize(SurfaceTexture texture,int width,int height){
   NativeCapturePlugin plugin=visiblePreview.get();
   if(plugin==null||texture==null||width<=0||height<=0)return;
   final android.app.Activity host=plugin.getActivity();
   if(host==null||host.isDestroyed())return;
   host.runOnUiThread(()->{
     TextureView view=plugin.directView;
     if(plugin.getActivity()!=host||host.isDestroyed()||visiblePreview.get()!=plugin||view==null||view.getSurfaceTexture()!=texture)return;
     plugin.directBufferTexture=texture;plugin.directBufferWidth=width;plugin.directBufferHeight=height;
     plugin.applyDirectPreviewTransform();
   });
 }
 // Weak owner prevents a destroyed Activity from retaining a camera overlay.
 private static volatile WeakReference<NativeCapturePlugin> visiblePreview =
     new WeakReference<>(null);
 static void onFoldGeometryChanged() {
   NativeCapturePlugin plugin=visiblePreview.get();
   if(plugin==null)return;
   final android.app.Activity host=plugin.getActivity();
   if(host==null||host.isDestroyed())return;
   host.runOnUiThread(()->{
     if(plugin.getActivity()==host && !host.isDestroyed())
       plugin.hidePreviewCrossingCurrentFold();
   });
 }
 // Activity/WebView may resize without a new FoldingFeature.
 // Observe both native containers; never leave a TextureView over controls.
 private View directWatchWeb,directWatchRoot;
 private View.OnLayoutChangeListener directBoundsListener;
 private void clearPreviewBoundsWatch() {
   if(directBoundsListener!=null){
     if(directWatchWeb!=null)directWatchWeb.removeOnLayoutChangeListener(directBoundsListener);
     if(directWatchRoot!=null)directWatchRoot.removeOnLayoutChangeListener(directBoundsListener);
   }
   directBoundsListener=null;directWatchWeb=null;directWatchRoot=null;
 }
 private void ensurePreviewBoundsWatch(WebView web,FrameLayout root) {
   if(directBoundsListener!=null && directWatchWeb==web && directWatchRoot==root)return;
   clearPreviewBoundsWatch();
   directBoundsListener=(view,left,top,right,bottom,oldLeft,oldTop,oldRight,oldBottom)->{
     if(left!=oldLeft||top!=oldTop||right!=oldRight||bottom!=oldBottom)
       hidePreviewCrossingCurrentFold();
   };
   directWatchWeb=web;directWatchRoot=root;
   web.addOnLayoutChangeListener(directBoundsListener);
   root.addOnLayoutChangeListener(directBoundsListener);
 }
 private void hidePreviewCrossingCurrentFold() {
   TextureView view=directView;
   if(view==null||view.getParent()==null)return;
   WebView web=getBridge()==null?null:getBridge().getWebView();
   View root=getActivity()==null?null:getActivity().findViewById(android.R.id.content);
   if(web==null||root==null){invalidatePreviewForLayout("window_unavailable");return;}
   View decor=getActivity().getWindow().getDecorView();
   int[] pos=new int[2],decorPos=new int[2],webPos=new int[2],rootPos=new int[2];
   view.getLocationInWindow(pos);
   decor.getLocationInWindow(decorPos);
   web.getLocationInWindow(webPos);
   root.getLocationInWindow(rootPos);
   int width=view.getWidth(),height=view.getHeight();
   if(width<=0||height<=0){
     FrameLayout.LayoutParams params=(FrameLayout.LayoutParams)view.getLayoutParams();
     width=params.width;height=params.height;
   }
   Rect viewWindow=new Rect(pos[0],pos[1],pos[0]+width,pos[1]+height);
   Rect webWindow=new Rect(webPos[0],webPos[1],
       webPos[0]+web.getWidth(),webPos[1]+web.getHeight());
   Rect rootWindow=new Rect(rootPos[0],rootPos[1],
       rootPos[0]+root.getWidth(),rootPos[1]+root.getHeight());
   boolean inside=width>0&&height>0&&web.getWidth()>0&&web.getHeight()>0&&
       root.getWidth()>0&&root.getHeight()>0&&
       webWindow.contains(viewWindow)&&rootWindow.contains(viewWindow);
   Rect relativeToDecor=new Rect(viewWindow);
   relativeToDecor.offset(-decorPos[0],-decorPos[1]);
   if(!inside||DisplayTopologyPlugin.isUnsafeDirectPreviewWindowRect(relativeToDecor))
     invalidatePreviewForLayout(!inside?"window_bounds":"fold_hinge");
 }
 // Android may detach the direct TextureView independently of the JS
 // command queue (WindowManager hinge, keyboard, split-screen, Activity).
 // Notify only on NATIVE safety invalidation, not intentional UI hide.
 private void invalidatePreviewForLayout(String reason) {
   String invalidatedOwner=directOwner;
   if(invalidatedOwner==null || directView==null)return;
   detachDirectView();
   JSObject event=new JSObject();
   event.put("ownerId",invalidatedOwner);
   event.put("reason",reason);
   notifyListeners("directPreviewInvalidated",event);
 }
 private void detachDirectView() {
   clearPreviewBoundsWatch();
   String old=directOwner;
   directOwner=null;
   clearDirectBuffer();
   if(visiblePreview.get()==this)visiblePreview.clear();
   if(old!=null)NativeCaptureService.setDirectPreviewTexture(old,null);
   if(directView!=null){
     ViewGroup parent=(ViewGroup)directView.getParent();
     if(parent!=null)parent.removeView(directView);
     directView=null;
   }
 }
 @PluginMethod public void setDirectPreview(PluginCall call) {
   String owner=call.getString("ownerId");
   Boolean enabled=call.getBoolean("visible",false);
   if(owner==null||owner.isEmpty()||owner.length()>128){call.reject("Invalid native preview owner");return;}
   final android.app.Activity host=getActivity();
   if(host==null||host.isDestroyed()||host.isFinishing()){
     call.reject("Native preview Activity unavailable");return;
   }
   host.runOnUiThread(()->{
     if(getActivity()!=host||host.isDestroyed()||host.isFinishing()){
       call.reject("Native preview Activity changed");return;
     }
     if(!Boolean.TRUE.equals(enabled)){
       if(owner.equals(directOwner))detachDirectView();
       JSObject ack=new JSObject();ack.put("visible",false);
       call.resolve(ack);return;
     }
     // The native TextureView is meaningful ONLY while Camera2 really owns
     // an active preview. A speculative overlay before camera open obscures
     // controls; an overlay during MediaRecorder capture obscures REC controls.
     // Returning a non-visible result is not a permanent feature failure.
     if(!NativeCaptureService.isPreviewingForUi()){
       if(owner.equals(directOwner))detachDirectView();
       JSObject ack=new JSObject();
       ack.put("visible",false);
       ack.put("reason","camera_not_previewing");
       call.resolve(ack);
       return;
     }
     Double x=call.getDouble("left"),y=call.getDouble("top"),
       w=call.getDouble("width"),h=call.getDouble("height");
     if(x==null||y==null||w==null||h==null||
       !Double.isFinite(x)||!Double.isFinite(y)||!Double.isFinite(w)||!Double.isFinite(h)||
       w<80||h<80||w>5000||h>5000||x<0||y<0){
       call.reject("Invalid preview viewport");return;
     }
     WebView web=getBridge().getWebView();
     if(web==null){call.reject("WebView not available");return;}
     // Client coordinates are relative to the actual measured WebView,
     // rather than full device pixels on a foldable or split-screen window.
     Double viewportWidth=call.getDouble("viewportWidth");
     Double viewportHeight=call.getDouble("viewportHeight");
     if(viewportWidth==null||viewportHeight==null||
        !Double.isFinite(viewportWidth)||!Double.isFinite(viewportHeight)||
        viewportWidth<=0||viewportHeight<=0){
       call.reject("Invalid WebView viewport size");return;
     }
     // Reject stale CSS geometry during a fold before Java float-to-int rounding.
     if(x+w>viewportWidth+2.0 || y+h>viewportHeight+2.0){
       call.reject("Native preview exceeds current WebView viewport");return;
     }
     // WebView CSS X/Y are independent scales in multi-window, rotated
     // foldable, keyboard and letterboxed layouts. Scaling Y with the X
     // ratio can position the native TextureView over controls or a hinge.
     float cssScaleX=web.getWidth()/viewportWidth.floatValue();
     float cssScaleY=web.getHeight()/viewportHeight.floatValue();
     if(!Float.isFinite(cssScaleX)||!Float.isFinite(cssScaleY)||
         cssScaleX<=0||cssScaleY<=0){
       call.reject("Invalid WebView viewport scale");return;
     }
     FrameLayout root=(FrameLayout)getActivity().findViewById(android.R.id.content);
     if(root==null){call.reject("Root view unavailable");return;}
     // getLeft()/getTop() are relative to the *immediate* parent, which may
     // not be the Activity root in a foldable/resizable Capacitor layout.
     // Both locations must use the SAME window coordinate system.
     int[] webLocation=new int[2],rootLocation=new int[2];
     web.getLocationInWindow(webLocation);
     root.getLocationInWindow(rootLocation);
     int webX=webLocation[0]-rootLocation[0];
     int webY=webLocation[1]-rootLocation[1];
     int px=Math.round(x.floatValue()*cssScaleX)+webX;
     int py=Math.round(y.floatValue()*cssScaleY)+webY;
     int pw=Math.round(w.floatValue()*cssScaleX),ph=Math.round(h.floatValue()*cssScaleY);
     if(pw<1||ph<1||px<webX||py<webY||
        px+pw>webX+web.getWidth()+2||
        py+ph>webY+web.getHeight()+2||
        px<0||py<0||px+pw>root.getWidth()+2||py+ph>root.getHeight()+2){
       call.reject("Native preview outside measured WebView/Activity bounds");return;
     }
     int[] decorLocation=new int[2];
     getActivity().getWindow().getDecorView().getLocationInWindow(decorLocation);
     int originX=rootLocation[0]-decorLocation[0],originY=rootLocation[1]-decorLocation[1];
     Rect requestedWindowRect=new Rect(px+originX,py+originY,
       px+originX+pw,py+originY+ph);
     if(DisplayTopologyPlugin.isUnsafeDirectPreviewWindowRect(requestedWindowRect)){
       // A cover/hinge transition is expected while the Activity is moving.
       // Keep direct preview enabled, but never promise a visible overlay.
       // A later real fold/resize event can retry this *without* reopening
       // or stopping Camera2.
       if(owner.equals(directOwner))invalidatePreviewForLayout("fold_hinge");
       JSObject ack=new JSObject();
       ack.put("visible",false);
       ack.put("reason","topology_pending_or_hinge");
       call.resolve(ack);
       return;
     }
     if(directView!=null&&!owner.equals(directOwner))detachDirectView();
     if(directView==null){
       directOwner=owner;
       directView=new TextureView(getContext());
       // Capture the exact native view, not only its owner ID. The same
       // owner may receive a replacement TextureView after a fold. Late
       // callbacks from its former view must not clear the new surface.
       final TextureView createdView=directView;
       directView.setOpaque(true);
       // Recompute the transform after native layout, even if the surface
       // dimensions callback precedes the final measured view bounds.
       directView.addOnLayoutChangeListener((view,left,top,right,bottom,oldLeft,oldTop,oldRight,oldBottom)->{
         if(view==directView && (right-left!=oldRight-oldLeft||bottom-top!=oldBottom-oldTop))applyDirectPreviewTransform();
       });
       // TextureView lives ABOVE the WebView; JS clicks below it never arrive.
       // Route touches from the real Android surface to the same Camera2
       // controller used by JPEG preview, never opening another camera.
       directView.setOnTouchListener((view,event)->{
         // An old TextureView can deliver its last ACTION_UP after a fold.
         if(view!=createdView || directView!=createdView ||
            !owner.equals(directOwner))return true;
         if(event.getActionMasked()!=MotionEvent.ACTION_UP)return true;
         if(directGeometry==null||view.getWidth()<=0||view.getHeight()<=0)return true;
         final float[] point=directGeometry.mapTap(event.getX(),event.getY(),view.getWidth(),view.getHeight());
         if(point!=null)NativeCaptureService.tapToMeter(point[0],point[1],accepted->{});
         return true;
       });
       directView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener(){
         @Override public void onSurfaceTextureAvailable(SurfaceTexture texture,int width,int height){
           if(owner.equals(directOwner) && directView==createdView){
             clearDirectBuffer();
             NativeCaptureService.setDirectPreviewTexture(owner,texture);
           }
         }
         @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture,int width,int height){
           if(width>0&&height>0&&owner.equals(directOwner)&&directView==createdView){
             applyDirectPreviewTransform();
             NativeCaptureService.onDirectPreviewTextureResized(owner,texture);
           }
         }
         @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture){
           if(owner.equals(directOwner) && directView==createdView){
             clearDirectBuffer();
             NativeCaptureService.setDirectPreviewTexture(owner,null);
           }
           // The OS may destroy a surface without a WindowManager posture
           // callback (display handoff, GPU loss, Activity resize). Only
           // invalidate this owner's actual TextureView and let the JS
           // bounded recovery decide whether a safe pane remains available.
           // Posting on an already-detached TextureView can silently drop
           // the Runnable. Use the Activity main Looper instead, and reject
           // callbacks belonging to an old/replaced same-owner view.
           final TextureView lostView=createdView;
           if(owner.equals(directOwner) && directView==lostView)
             new Handler(Looper.getMainLooper()).post(()->{
               if(owner.equals(directOwner) && directView==lostView &&
                   !lostView.isAvailable())
                 invalidatePreviewForLayout("surface_destroyed");
             });
           return true;
         }
         @Override public void onSurfaceTextureUpdated(SurfaceTexture texture){}
       });
       FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(pw,ph);
       lp.leftMargin=px;lp.topMargin=py;
       // Publish owner before attaching; SurfaceTexture availability may
       // immediately schedule a buffer-size report from the camera worker.
       visiblePreview=new WeakReference<>(this);
       root.addView(directView,lp);
     }else{
       FrameLayout.LayoutParams lp=(FrameLayout.LayoutParams)directView.getLayoutParams();
       lp.width=pw;lp.height=ph;lp.leftMargin=px;lp.topMargin=py;
       directView.setLayoutParams(lp);
     }
     // The overlay is a native Activity view: a fold can move across it
     // without any new JS show request. Recheck on EVERY native fold event.
     visiblePreview=new WeakReference<>(this);
     ensurePreviewBoundsWatch(web,root);
     hidePreviewCrossingCurrentFold();
     // Native geometry can become unsafe between JS measurement and
     // UI-thread show; never acknowledge a detached surface as visible.
     JSObject ack=new JSObject();
     ack.put("visible",owner.equals(directOwner)&&directView!=null&&
         directView.getParent()!=null);
     call.resolve(ack);
   });
 }
 @Override protected void handleOnDestroy(){
   // Capacitor may have already detached its Activity at teardown.
   diagnosticDownloads.close();diagnosticDecodeInput.close();
   frameDecodeForeground=false;frameDecodeToken.set(null);frameDecodeWorker.shutdownNow();
   cameraCommandWorker.shutdownNow();
   statusWorker.shutdownNow();
   new Handler(Looper.getMainLooper()).post(this::detachDirectView);
   super.handleOnDestroy();
 }
 @PluginMethod public void setPreviewVisible(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  String ownerId=call.getString("ownerId");
  if(ownerId==null || ownerId.isEmpty()){
   call.reject("Требуется идентификатор текущего видоискателя");return;
  }
  NativeCaptureService.setPreviewConsumerVisible(
   Boolean.TRUE.equals(call.getBoolean("visible",false)),ownerId);
  call.resolve();
 
  });
 }
 private final java.util.concurrent.atomic.AtomicBoolean previewFramePending =
     new java.util.concurrent.atomic.AtomicBoolean(false);
 @PluginMethod public void previewFrame(PluginCall call) {
   if(!previewFramePending.compareAndSet(false,true)){
     call.reject("Предыдущий кадр Camera2 ещё обрабатывается");return;
   }
   // A JPEG may be encoded while Camera2's shared state lock is held.
   // Waiting for it on Capacitor's main thread freezes every screen.
   try {
     statusWorker.execute(() -> {
       try { call.resolve(NativeCaptureService.previewFrame()); }
       catch (Exception error) { call.reject("Кадр Camera2 недоступен: " + error.getMessage()); }
       finally { previewFramePending.set(false); }
     });
   } catch (java.util.concurrent.RejectedExecutionException error) {
     previewFramePending.set(false);
     call.reject("Android закрывает предпросмотр Camera2");
   }
 }
 @PluginMethod public void setControls(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  Double zoom=call.getDouble("zoom");
  Integer exposure=call.getInt("exposureIndex");
  if(zoom==null||exposure==null ||
    !NativeCaptureService.updateControls(zoom.floatValue(),exposure,
       applied->{
        if(applied)resolveStatusAsync(call);
        else call.reject("Camera2 отклонил увеличение или экспозицию");
       })){
    call.reject("Увеличение или экспозиция недоступны для этого Camera2 режима");
  }
 
  });
 }
 @PluginMethod public void setTorch(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  Boolean enabled=call.getBoolean("enabled");
  if(enabled==null || !NativeCaptureService.updateTorch(enabled,
     applied->{
      if(applied)resolveStatusAsync(call);
      else call.reject("Camera2 не подтвердил включение фонарика");
     })){
    call.reject("Фонарик недоступен для выбранной Camera2 камеры");
  }
 
  });
 }
 @PluginMethod public void setFocus(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  Boolean manual=call.getBoolean("manual");
  Double distance=call.getDouble("diopters",0.0);
  if(manual==null||distance==null ||
      !NativeCaptureService.setFocus(manual,distance.floatValue(),applied->{
        if(applied)resolveStatusAsync(call);
        else call.reject("Camera2 не принял выбранную фокусировку");
      })){
    call.reject("Ручной или автоматический фокус не поддерживается объективом");
  }
 
  });
 }
 @PluginMethod public void tapToMeter(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  Double x=call.getDouble("x"), y=call.getDouble("y");
  if(x==null||y==null||!NativeCaptureService.tapToMeter(x.floatValue(),y.floatValue(),
     applied->{
      if(applied)resolveStatusAsync(call);
      else call.reject("Camera2 не принял точку фокусировки/экспозамера");
     })){
    call.reject("Фокусировка или экспозамер по касанию недоступны для текущей камеры");
  }
 
  });
 }
 @PluginMethod public void retryGalleryPublication(PluginCall call){
   new Thread(()->{
     boolean success=NativeCaptureService.retryGalleryPublication(getContext());
     if(success)resolveStatusAsync(call);
     else call.reject("Повторная публикация недоступна или файл не подтверждён");
   },"Gallery-Publish-Retry").start();
 }
 private final java.util.concurrent.ExecutorService cameraCommandWorker =
     java.util.concurrent.Executors.newSingleThreadExecutor(task -> {
       Thread thread = new Thread(task, "multicam-capture-commands");
       thread.setDaemon(true);
       return thread;
     });
 private void dispatchCameraCommand(PluginCall call, Runnable command) {
   try {
     cameraCommandWorker.execute(() -> {
       try { command.run(); }
       catch (Exception error) {
         call.reject("Команда Camera2 не выполнена: " + error.getMessage());
       }
     });
   } catch (java.util.concurrent.RejectedExecutionException error) {
     call.reject("Android завершает работу камеры");
   }
 }
 private final java.util.concurrent.ExecutorService statusWorker =
     java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
       Thread thread = new Thread(r, "multicam-capture-status");
       thread.setDaemon(true);
       return thread;
     });
 /**
  * Android's Camera2 service lock may be owned by an encoder callback.
  * Never synchronously build a full status JSON on Capacitor's UI thread.
  * Deliver the same fields and errors through the existing status worker.
  */
 private final java.util.concurrent.atomic.AtomicInteger pendingStatusAcks =
     new java.util.concurrent.atomic.AtomicInteger(0);
 private static final int MAX_STATUS_ACKS = 16;
 private void resolveStatusAsync(PluginCall call) {
   // All accepted camera-control operations still receive their authoritative
   // response. A stuck vendor CameraService cannot queue unlimited replies.
   if(pendingStatusAcks.incrementAndGet() > MAX_STATUS_ACKS){
     pendingStatusAcks.decrementAndGet();
     call.reject("Camera2: очередь подтверждений переполнена");return;
   }
   final android.content.Context context = getContext().getApplicationContext();
   try {
     statusWorker.execute(() -> {
       try { call.resolve(NativeCaptureService.status(context)); }
       catch (Exception error) { call.reject("Статус Camera2 недоступен: " + error.getMessage()); }
       finally { pendingStatusAcks.decrementAndGet(); }
     });
   } catch (java.util.concurrent.RejectedExecutionException error) {
     pendingStatusAcks.decrementAndGet();
     call.reject("Android закрывает Camera2");
   }
 }

 private final java.util.concurrent.atomic.AtomicBoolean historyPending =
     new java.util.concurrent.atomic.AtomicBoolean(false);
 private final java.util.concurrent.atomic.AtomicBoolean diagnosticSourcePending =
     new java.util.concurrent.atomic.AtomicBoolean(false);
 @PluginMethod public void diagnosticEditorSource(PluginCall call){
   Long id=call.getLong("captureId");
   if(id==null||id<=0){call.reject("Не указан ID диагностической записи");return;}
   if(!diagnosticSourcePending.compareAndSet(false,true)){call.reject("Чтение уже выполняется");return;}
   final android.content.Context context=getContext().getApplicationContext();
   try{
     statusWorker.execute(()->{
       try{call.resolve(NativeCaptureService.diagnosticEditorSource(context,id));}
       catch(Exception error){call.reject("Диагностический MP4 недоступен: "+error.getMessage());}
       finally{diagnosticSourcePending.set(false);}
     });
   }catch(java.util.concurrent.RejectedExecutionException error){
     diagnosticSourcePending.set(false);call.reject("Camera2 Activity закрыта");
   }
 }
 @PluginMethod public void auditHistory(PluginCall call){
   if(!historyPending.compareAndSet(false,true)){
     call.reject("Camera2: предыдущая проверка истории ещё выполняется");return;
   }
   final android.content.Context context=getContext().getApplicationContext();
   try {
     statusWorker.execute(()->{
       try {
         NativeCaptureService.recoverAbandonedRecording(context);
         call.resolve(NativeCaptureAuditStore.history(context));
       } catch (Exception error) { call.reject("История Camera2 недоступна: "+error.getMessage()); }
       finally { historyPending.set(false); }
     });
   } catch (java.util.concurrent.RejectedExecutionException error) {
     historyPending.set(false);
     call.reject("Camera2 Activity закрыта");
   }
 }
 private final java.util.concurrent.atomic.AtomicBoolean statusCallInFlight =
     new java.util.concurrent.atomic.AtomicBoolean(false);
 @PluginMethod public void status(PluginCall call){
   // A stuck emulator Camera2 worker must not accumulate unbounded status()
   // requests in the executor queue. Reject duplicates immediately; the
   // WebView's read-only retry loop waits before querying again.
   if(!statusCallInFlight.compareAndSet(false,true)){
     call.reject("Camera2: предыдущая проверка состояния ещё выполняется");
     return;
   }
   final android.content.Context context=getContext().getApplicationContext();
   try {
     statusWorker.execute(()->{
       try {
         NativeCaptureService.recoverAbandonedRecording(context);
         call.resolve(NativeCaptureService.status(context));
       } catch (Exception error) {
         call.reject("Статус Camera2 недоступен: "+error.getMessage());
       } finally {
         statusCallInFlight.set(false);
       }
     });
   } catch (java.util.concurrent.RejectedExecutionException error) {
     statusCallInFlight.set(false);
     call.reject("Camera2 Activity закрыта");
   }
 }
 @PluginMethod public void startPreview(PluginCall call) {
  frameDecodeToken.set(null);diagnosticDecodeInput.cancelPrivate();
  dispatchCameraCommand(call, () -> {
  if(getPermissionState("camera")!=com.getcapacitor.PermissionState.GRANTED){
   call.reject("Разрешите камеру для предпросмотра");return;
  }
  if(NativeCaptureService.isRunning()){
   call.reject("Камера уже занята нативной сессией");return;
  }
  String id=call.getString("cameraId");
  if(id==null||id.isEmpty()){call.reject("Выберите объектив");return;}
  Intent intent=new Intent(getContext(),NativeCaptureService.class);
  intent.setAction(NativeCaptureService.ACTION_PREVIEW);
  intent.putExtra("cameraId",id);
  try{ContextCompat.startForegroundService(getContext(),intent);
   resolveStatusAsync(call);
  }catch(Exception error){call.reject("Не удалось открыть предпросмотр: "+error.getMessage());}
 
  });
 }
 @PluginMethod public void start(PluginCall call){
  frameDecodeToken.set(null);diagnosticDecodeInput.cancelPrivate();
  dispatchCameraCommand(call, () -> {
  boolean diagnosticClip=Boolean.TRUE.equals(call.getBoolean("diagnosticClip",false));
  boolean audio= !diagnosticClip && Boolean.TRUE.equals(call.getBoolean("audio",false));
  if(getPermissionState("camera")!=com.getcapacitor.PermissionState.GRANTED ||
    (audio && getPermissionState("microphone")!=com.getcapacitor.PermissionState.GRANTED)){
   call.reject("Разрешите камеру и, если нужен звук, микрофон в Android.");return;
  }
  String currentState=NativeCaptureService.status(getContext()).getString("state");
  if((diagnosticClip && NativeCaptureService.hasActiveInstance()) ||
      (NativeCaptureService.isRunning() && !"previewing".equals(currentState))){
   call.reject("Нативная запись уже работает");return;
  }
  String id=call.getString("cameraId");
  int width=call.getInt("width",1920),height=call.getInt("height",1080),fps=call.getInt("fps",30);
  if(id==null||id.isEmpty()||width<160||height<120||width>3840||height>2160||fps<15||fps>60){
   call.reject("Недопустимый нативный режим");return;
  }
  Intent intent=new Intent(getContext(),NativeCaptureService.class);
  intent.setAction(NativeCaptureService.ACTION_START);
  intent.putExtra("cameraId",id);intent.putExtra("width",width);
  intent.putExtra("height",height);intent.putExtra("fps",fps);intent.putExtra("audio",audio);
  intent.putExtra("diagnosticClip",diagnosticClip);
  try{
   ContextCompat.startForegroundService(getContext(),intent);
   resolveStatusAsync(call);
  }catch(Exception error){call.reject("Служба записи недоступна: "+error.getMessage());}
 
  });
 }
 @PluginMethod public void pause(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  if (!NativeCaptureService.isRunning()) {call.reject("Нативная запись не активна");return;}
  Intent intent=new Intent(getContext(),NativeCaptureService.class);
  intent.setAction(NativeCaptureService.ACTION_PAUSE);
  try {getContext().startService(intent);resolveStatusAsync(call);}
  catch(Exception error){call.reject("Пауза недоступна: "+error.getMessage());}
 
  });
 }
 @PluginMethod public void resume(PluginCall call) {
  dispatchCameraCommand(call, () -> {
  if (!NativeCaptureService.isRunning()) {call.reject("Нативная запись не активна");return;}
  Intent intent=new Intent(getContext(),NativeCaptureService.class);
  intent.setAction(NativeCaptureService.ACTION_RESUME);
  try {getContext().startService(intent);resolveStatusAsync(call);}
  catch(Exception error){call.reject("Продолжение недоступно: "+error.getMessage());}
 
  });
 }
 @PluginMethod public void stop(PluginCall call){
  dispatchCameraCommand(call, () -> {
  // STOP also cancels a queued explicit start while old-file recovery
  // is running, before the current recording state becomes "starting".
  if(!NativeCaptureService.hasActiveInstance()){resolveStatusAsync(call);return;}
  Intent intent=new Intent(getContext(),NativeCaptureService.class);
  intent.setAction(NativeCaptureService.ACTION_STOP);
  try{getContext().startService(intent);resolveStatusAsync(call);}
  catch(Exception error){call.reject("Не удалось остановить запись: "+error.getMessage());}
 
  });
 }
}
