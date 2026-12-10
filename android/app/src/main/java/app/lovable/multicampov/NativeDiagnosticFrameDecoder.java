package app.lovable.multicampov;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import java.io.File;
import java.nio.ByteBuffer;
import java.util.HashSet;
import java.util.function.BooleanSupplier;

/** Explicit short diagnostic MP4 only. Decode into codec buffers, not an
 * Activity surface. Every output frame must match a unique input timestamp.
 * This proves decoder output coverage, not visual quality or audio fidelity. */
final class NativeDiagnosticFrameDecoder {
    private static final int MAX_FRAMES = 600;
    private static final long BUDGET_MS = 12000L;
    private NativeDiagnosticFrameDecoder() {}

    static JSObject inspect(File file, long captureId, long expectedBytes, BooleanSupplier allowed) throws Exception {
        return inspect(file,captureId,expectedBytes,allowed,false);
    }
    static JSObject inspect(File file,long captureId,long expectedBytes,BooleanSupplier allowed,boolean webm) throws Exception {
        if (!allowed.getAsBoolean() || !file.isFile() || expectedBytes < 1024L ||
            expectedBytes > 32L * 1024L * 1024L || file.length() != expectedBytes)
            throw new IllegalStateException("Диагностический файл недоступен");
        final long modified = file.lastModified();
        final long deadline = SystemClock.elapsedRealtime() + BUDGET_MS;
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        boolean started = false;
        int submitted = 0, decoded = 0, width = 0, height = 0;
        long firstPts = Long.MAX_VALUE, lastPts = -1L;
        boolean inputEnded = false, outputEnded = false, invalidOutput = false;
        String reason = "decoder_incomplete";
        HashSet<Long> inputs = new HashSet<>();
        HashSet<Long> pending = new HashSet<>();
        try {
            extractor.setDataSource(file.getAbsolutePath());
            int track = -1;
            MediaFormat format = null;
            for (int i=0; i<extractor.getTrackCount(); i++) {
                MediaFormat candidate=extractor.getTrackFormat(i);
                String mime=candidate.getString(MediaFormat.KEY_MIME);
                if (mime!=null && mime.startsWith("video/")) {
                    if(track>=0) throw new IllegalStateException("Несколько видеодорожек");
                    track=i; format=candidate;
                }
            }
            if(format==null) throw new IllegalStateException("Видеодорожка отсутствует");
            if(!webm && !"video/avc".equals(format.getString(MediaFormat.KEY_MIME)))
                throw new IllegalStateException("Ожидался AVC MP4");
            if(webm && !"video/x-vnd.on2.vp8".equals(format.getString(MediaFormat.KEY_MIME)))
                throw new IllegalStateException("Ожидался VP8 WebM");
            width=format.getInteger(MediaFormat.KEY_WIDTH);
            height=format.getInteger(MediaFormat.KEY_HEIGHT);
            long duration=format.containsKey(MediaFormat.KEY_DURATION)?format.getLong(MediaFormat.KEY_DURATION):0L;
            if(width<160||height<120||width>3840||height>2160||(!webm&&duration<500000L)||duration>10000000L)
                throw new IllegalStateException("Предел короткой пробы");
            if(!allowed.getAsBoolean()||SystemClock.elapsedRealtime()>=deadline)
                throw new IllegalStateException("Проверка остановлена");
            extractor.selectTrack(track);
            codec=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format,null,null,0);
            codec.start(); started=true;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            while(!outputEnded && SystemClock.elapsedRealtime()<deadline && allowed.getAsBoolean()){
                if(!inputEnded){
                    int slot=codec.dequeueInputBuffer(1000L);
                    if(slot>=0){
                        long pts=extractor.getSampleTime();
                        if(pts<0L){
                            codec.queueInputBuffer(slot,0,0,0L,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputEnded=true;
                        }else{
                            if(submitted>=MAX_FRAMES||!inputs.add(pts)||(webm&&pts>10000000L)){
                                reason="sample_limit_or_duplicate"; break;
                            }
                            ByteBuffer buffer=codec.getInputBuffer(slot);
                            if(buffer==null)throw new IllegalStateException("Буфер недоступен");
                            buffer.clear();
                            int size=extractor.readSampleData(buffer,0);
                            if(size<=0||size>buffer.capacity())throw new IllegalStateException("Сэмпл не прочитан");
                            firstPts=Math.min(firstPts,pts); lastPts=Math.max(lastPts,pts);
                            pending.add(pts);
                            codec.queueInputBuffer(slot,0,size,pts,0);
                            submitted++;
                            extractor.advance();
                        }
                    }
                }
                int slot=codec.dequeueOutputBuffer(info,1000L);
                if(slot>=0){
                    boolean valid=true;
                    try{
                        if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                            valid=pending.remove(info.presentationTimeUs);
                            if(valid)decoded++;
                        }
                        if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)outputEnded=true;
                    }finally{codec.releaseOutputBuffer(slot,false);}
                    if(!valid){invalidOutput=true;reason="unexpected_output_timestamp";break;}
                }
            }
            boolean stillCurrent=allowed.getAsBoolean()&&file.isFile()&&file.length()==expectedBytes&&file.lastModified()==modified;
            boolean complete=stillCurrent&&!invalidOutput&&inputEnded&&outputEnded&&submitted>=2&&decoded==submitted&&pending.isEmpty()&&SystemClock.elapsedRealtime()<deadline;
            if(complete)reason="completed";
            else if(!stillCurrent)reason="cancelled_or_changed";
            else if(SystemClock.elapsedRealtime()>=deadline)reason="time_limit";
            JSObject result=new JSObject();
            result.put("captureId",captureId);result.put("bytes",expectedBytes);
            result.put("width",width);result.put("height",height);
            result.put("submitted",submitted);result.put("decoded",decoded);
            result.put("inputEnded",inputEnded);result.put("outputEnded",outputEnded);
            result.put("complete",complete);result.put("reason",reason);
            // Only expose a measured track duration, corroborated by a
            // complete traversal near both timeline boundaries. No FPS guess.
            if(webm&&complete&&duration>0L&&firstPts>=0L&&firstPts<=250000L&&
                lastPts>firstPts&&Math.abs(lastPts-duration)<=250000L){
                result.put("durationUs",duration);
                result.put("firstPtsUs",firstPts);
                result.put("lastPtsUs",lastPts);
            }
            return result;
        }finally{
            if(codec!=null){
                if(started)try{codec.stop();}catch(Exception ignored){}
                try{codec.release();}catch(Exception ignored){}
            }
            try{extractor.release();}catch(Exception ignored){}
        }
    }
}
