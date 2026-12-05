package app.lovable.multicampov;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

/** App-private, bounded audio-track decode (no video decoder). Never modifies the imported source,
 * opens a camera, or publishes PCM to shared storage. One serialized worker. */
@CapacitorPlugin(name="EditorAudioDecode")
public class EditorAudioDecodePlugin extends Plugin {
 private static final long INPUT_MAX=32L*1024*1024, PCM_MAX=96L*1024*1024;
 private static final int CHUNK=256*1024;
 private final ExecutorService worker=Executors.newSingleThreadExecutor();
 private final Map<String,Session> sessions=new HashMap<>();
 private final java.util.Set<String> cancelled=java.util.concurrent.ConcurrentHashMap.newKeySet();
 private final AtomicBoolean pending=new AtomicBoolean();
 private volatile boolean foreground=true, destroyed=false;
 private volatile long generation=0;
 private static final class Session {
  final File input,pcm; final long expected; final boolean allowVideo; long written,frames; int rate,channels;
  Session(File input,File pcm,long expected,boolean allowVideo){this.input=input;this.pcm=pcm;this.expected=expected;this.allowVideo=allowVideo;}
  void close(){input.delete();pcm.delete();}
 }
 @Override public void load(){
  // Process-death leftovers, never use caller-provided paths.
  File dir=new File(getContext().getCacheDir(),"editor-audio-decode");
  File[] files=dir.listFiles();if(files!=null)for(File file:files)if(file.isFile()&&file.getName().startsWith("pcm-"))file.delete();
 }
 private void clear(){for(Session s:sessions.values())s.close();sessions.clear();}
 private void invalidate(){
  generation++;foreground=false;
  try{worker.execute(()->{clear();cancelled.clear();});}catch(RejectedExecutionException ignored){}
 }
 @Override protected void handleOnPause(){invalidate();super.handleOnPause();}
 @Override protected void handleOnResume(){if(!destroyed)foreground=true;super.handleOnResume();}
 @Override protected void handleOnDestroy(){destroyed=true;invalidate();worker.shutdown();super.handleOnDestroy();}
 private boolean active(String token,long epoch){
  return foreground&&!destroyed&&generation==epoch&&!cancelled.contains(token)&&!Thread.currentThread().isInterrupted()&&!NativeCaptureService.hasActiveInstance();
 }
 private static void require(boolean condition,String reason){if(!condition)throw new IllegalStateException(reason);}
 @PluginMethod public void cancel(PluginCall call){
  String token=call.getString("token");
  if(token==null||!token.matches("[a-f0-9]{32}")){call.reject("Неверный идентификатор");return;}
  cancelled.add(token);
  try{worker.execute(()->{Session s=sessions.remove(token);if(s!=null)s.close();cancelled.remove(token);});}catch(RejectedExecutionException ignored){cancelled.remove(token);}
  call.resolve();
 }
 @PluginMethod public void command(PluginCall call){
  final String token=call.getString("token"),action=call.getString("action");
  final long epoch=generation;
  if(token==null||!token.matches("[a-f0-9]{32}")||action==null||!active(token,epoch)||!pending.compareAndSet(false,true)){call.reject("Аудиодекодер недоступен или занят");return;}
  try{worker.execute(()->{
   try{
    require(active(token,epoch),"Декодирование отменено");
    Session s=sessions.get(token);JSObject reply=new JSObject();
    switch(action){
     case "begin":{
      long bytes=call.getLong("bytes",0L);
      require(s==null&&sessions.size()<3&&bytes>0&&bytes<=INPUT_MAX,"Предел временного аудиофайла");
      File dir=new File(getContext().getCacheDir(),"editor-audio-decode");
      require(dir.isDirectory()||dir.mkdirs(),"Временная папка недоступна");
      require(dir.getUsableSpace()>bytes+PCM_MAX+16L*1024*1024,"Недостаточно места для временного звука");
      File input=File.createTempFile("pcm-input-",".tmp",dir);
      try{s=new Session(input,File.createTempFile("pcm-output-",".tmp",dir),bytes,Boolean.TRUE.equals(call.getBoolean("allowVideo",false)));}
      catch(Exception e){input.delete();throw e;}
      sessions.put(token,s);reply.put("accepted",true);break;
     }
     case "append":{
      long offset=call.getLong("offset",-1L);String data=call.getString("data");
      require(s!=null&&s.frames==0&&offset==s.written&&data!=null&&data.length()<=((CHUNK+2)/3)*4,"Неверный блок аудио");
      byte[] bytes=Base64.decode(data,Base64.NO_WRAP);
      require(bytes.length>0&&bytes.length<=CHUNK&&s.written+bytes.length<=s.expected,"Неверный размер блока");
      try(RandomAccessFile file=new RandomAccessFile(s.input,"rw")){require(file.length()==offset,"Файл изменился");file.seek(offset);file.write(bytes);}
      s.written+=bytes.length;reply.put("written",s.written);break;
     }
     case "decode":{
      require(s!=null&&s.frames==0&&s.written==s.expected&&s.input.length()==s.expected,"Неполный исходник");
      long silentDuration=decode(s,token,epoch);
      if(silentDuration>0){
       // No audio is a distinct inspected result, not a decode failure.
       sessions.remove(token);s.close();
       reply.put("noAudio",true);reply.put("videoDurationUs",silentDuration);
      }else{
       s.input.delete();
       reply.put("frames",s.frames);reply.put("rate",s.rate);reply.put("channels",s.channels);reply.put("bytes",s.pcm.length());
      }break;
     }
     case "read":{
      long offset=call.getLong("offset",-1L);int size=call.getInt("size",0);
      require(s!=null&&s.frames>0&&offset>=0&&size>0&&size<=CHUNK&&offset<=s.pcm.length()-size,"Неверный диапазон PCM");
      byte[] bytes=new byte[size];try(RandomAccessFile file=new RandomAccessFile(s.pcm,"r")){file.seek(offset);file.readFully(bytes);}
      reply.put("data",Base64.encodeToString(bytes,Base64.NO_WRAP));reply.put("offset",offset);break;
     }
     default:throw new IllegalStateException("Неизвестная команда");
    }
    require(active(token,epoch),"Декодирование отменено");
    pending.set(false);call.resolve(reply);
   }catch(Exception e){
    Session failed=sessions.remove(token);if(failed!=null)failed.close();
    pending.set(false);call.reject("Локальный аудиодекодер: "+e.getMessage());
   }
  });}catch(RejectedExecutionException e){pending.set(false);call.reject("Activity закрыта");}
 }
 private long decode(Session s,String token,long epoch) throws Exception {
  MediaExtractor extractor=new MediaExtractor();MediaCodec codec=null;boolean started=false;
  final long deadline=SystemClock.elapsedRealtime()+90000L;
  try(RandomAccessFile output=new RandomAccessFile(s.pcm,"rw")){
   extractor.setDataSource(s.input.getAbsolutePath());
   int track=-1,videoTracks=0,videoTrack=-1;MediaFormat format=null,videoFormat=null;
   for(int i=0;i<extractor.getTrackCount();i++){
    MediaFormat f=extractor.getTrackFormat(i);String mime=f.getString(MediaFormat.KEY_MIME);
    if(mime!=null&&mime.startsWith("audio/")){require(track<0,"Несколько звуковых дорожек");track=i;format=f;}
    else if(mime!=null&&mime.startsWith("video/")){require(s.allowVideo&&++videoTracks==1,"Неоднозначный видеоконтейнер");videoTrack=i;videoFormat=f;}
    else require(mime!=null&&!mime.isEmpty(),"Неизвестный тип дорожки");
   }
   require(!s.allowVideo||videoTracks==1,"Видеодорожка не подтверждена");
   if(format==null&&s.allowVideo&&videoFormat!=null){
    long duration=videoFormat.containsKey(MediaFormat.KEY_DURATION)?videoFormat.getLong(MediaFormat.KEY_DURATION):0L;
    require(duration>0&&duration<=600000000L&&videoFormat.containsKey(MediaFormat.KEY_WIDTH)&&videoFormat.getInteger(MediaFormat.KEY_WIDTH)>0&&videoFormat.containsKey(MediaFormat.KEY_HEIGHT)&&videoFormat.getInteger(MediaFormat.KEY_HEIGHT)>0,"Пустой видеоконтейнер");
    extractor.selectTrack(videoTrack);
    require(extractor.getSampleTrackIndex()==videoTrack&&extractor.getSampleTime()>=0&&active(token,epoch),"Нет видеопакетов");
    return duration;
   }
   require(format!=null,"Нет звуковой дорожки");
   long declared=format.containsKey(MediaFormat.KEY_DURATION)?format.getLong(MediaFormat.KEY_DURATION):0L;
   require(declared>0&&declared<=600000000L,"Длительность исходника вне предела");
   extractor.selectTrack(track);codec=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
   format.setInteger(MediaFormat.KEY_PCM_ENCODING,AudioFormat.ENCODING_PCM_16BIT);
   codec.configure(format,null,null,0);codec.start();started=true;
   MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
   boolean inEnd=false,outEnd=false;long firstPts=Long.MIN_VALUE,lastSafety=0L;
   byte[] chunk=new byte[CHUNK];
   while(!outEnd){
    long now=SystemClock.elapsedRealtime();
    require(now<deadline&&active(token,epoch),"Декодирование прервано");
    if(now-lastSafety>=500L){require(CameraAuditResourceGuard.pauseReason(getContext())==null,"Недостаточно ресурсов");lastSafety=now;}
    if(!inEnd){
     int slot=codec.dequeueInputBuffer(1000);
     if(slot>=0){
      long pts=extractor.getSampleTime();
      if(pts<0){codec.queueInputBuffer(slot,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inEnd=true;}
      else{
       ByteBuffer buffer=codec.getInputBuffer(slot);require(buffer!=null,"Нет буфера декодера");buffer.clear();
       int bytes=extractor.readSampleData(buffer,0);require(bytes>0&&bytes<=buffer.capacity(),"Повреждённый аудиопакет");
       codec.queueInputBuffer(slot,0,bytes,pts,0);extractor.advance();
      }
     }
    }
    int slot=codec.dequeueOutputBuffer(info,1000);
    if(slot==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
     MediaFormat out=codec.getOutputFormat();
     int rate=out.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=out.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
     int pcm=out.containsKey(MediaFormat.KEY_PCM_ENCODING)?out.getInteger(MediaFormat.KEY_PCM_ENCODING):AudioFormat.ENCODING_PCM_16BIT;
     require(rate>=8000&&rate<=192000&&(channels==1||channels==2)&&pcm==AudioFormat.ENCODING_PCM_16BIT,"Неподдерживаемый PCM");
     require(s.rate==0||(s.rate==rate&&s.channels==channels),"Формат звука изменился");
     s.rate=rate;s.channels=channels;
    }else if(slot>=0){
     try{
      if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
       require(s.rate>0&&s.channels>0&&info.size%(s.channels*2)==0&&output.length()+info.size<=PCM_MAX,"Предел PCM");
       if(firstPts==Long.MIN_VALUE){firstPts=info.presentationTimeUs;require(Math.abs(firstPts)<=(s.allowVideo?25000L:250000L),"Начало звука не совпадает");}
       double expected=firstPts+s.frames*1000000.0/s.rate;
       require(Math.abs(info.presentationTimeUs-expected)<=25000.0,"Разрыв временной шкалы звука");
       ByteBuffer b=codec.getOutputBuffer(slot);require(b!=null&&info.offset>=0&&info.size<=b.capacity()-info.offset,"Неверный PCM буфер");
       b.position(info.offset);b.limit(info.offset+info.size);
       while(b.hasRemaining()){int n=Math.min(b.remaining(),chunk.length);b.get(chunk,0,n);output.write(chunk,0,n);}
       s.frames+=info.size/(s.channels*2);
      }
      outEnd=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
     }finally{codec.releaseOutputBuffer(slot,false);}
    }
   }
   require(inEnd&&s.frames>0&&s.rate>0&&Math.abs(s.frames*1000000.0/s.rate-declared)<=250000.0&&output.length()==s.frames*s.channels*2L&&active(token,epoch),"Неполный или несогласованный звук");
   return 0L;
  }finally{
   if(codec!=null){if(started)try{codec.stop();}catch(Exception ignored){}try{codec.release();}catch(Exception ignored){}}
   extractor.release();
  }
 }
}
