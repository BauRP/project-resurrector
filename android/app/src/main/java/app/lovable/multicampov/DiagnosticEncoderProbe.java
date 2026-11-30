package app.lovable.multicampov;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.HashSet;
import java.util.function.BooleanSupplier;

/** A real named encoder trial with four synthetic YUV frames. No camera,
 * microphone, muxer, files or assertion of sensor/recording compatibility. */
final class DiagnosticEncoderProbe {
    private static final int FRAMES=4;
    private DiagnosticEncoderProbe(){}
    static JSObject run(String name,String mime,int width,int height,int fps,BooleanSupplier allowed)throws Exception{
        if(name==null||name.isEmpty()||name.length()>256||
           !Arrays.asList("video/avc","video/hevc","video/x-vnd.on2.vp9","video/av01").contains(mime)||
           width<160||height<120||width>3840||height>3840||(long)width*height>3840L*2160L||
           width%2!=0||height%2!=0||!(fps==24||fps==25||fps==30||fps==60)||!allowed.getAsBoolean())
            throw new IllegalArgumentException("Проба кодировщика вне безопасных пределов");
        long deadline=SystemClock.elapsedRealtime()+10000L;
        MediaCodec codec=null;boolean started=false;
        try{
            codec=MediaCodec.createByCodecName(name);
            MediaCodecInfo info=codec.getCodecInfo();
            if(!info.isEncoder())throw new IllegalArgumentException("Не кодировщик");
            MediaCodecInfo.CodecCapabilities caps=info.getCapabilitiesForType(mime);
            if(caps.getVideoCapabilities()==null||!caps.getVideoCapabilities().areSizeAndRateSupported(width,height,fps))
                throw new IllegalArgumentException("Размер/FPS не подтверждены декларацией");
            int color=0;
            for(int c:caps.colorFormats){
                if(c==MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar||
                   c==MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar){color=c;break;}
            }
            if(color==0)throw new IllegalStateException("Прямой YUV-вход не заявлен");
            if(!allowed.getAsBoolean()||SystemClock.elapsedRealtime()>=deadline)throw new IllegalStateException("Проба остановлена");
            MediaFormat format=MediaFormat.createVideoFormat(mime,width,height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT,color);
            format.setInteger(MediaFormat.KEY_BIT_RATE,(int)Math.min(40000000L,Math.max(500000L,(long)width*height*fps/8L)));
            format.setInteger(MediaFormat.KEY_FRAME_RATE,fps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
            codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();started=true;
            if(!allowed.getAsBoolean()||SystemClock.elapsedRealtime()>=deadline)throw new IllegalStateException("Проба остановлена");
            byte[] image=new byte[width*height*3/2];
            Arrays.fill(image,(byte)128);
            int submitted=0,encoded=0;long bytes=0;boolean inEnd=false,outEnd=false,formatMatches=false,invalid=false;
            HashSet<Long> pending=new HashSet<>();
            MediaCodec.BufferInfo output=new MediaCodec.BufferInfo();
            while(!outEnd&&allowed.getAsBoolean()&&SystemClock.elapsedRealtime()<deadline){
                if(!inEnd){
                    int slot=codec.dequeueInputBuffer(1000L);
                    if(slot>=0){
                        if(submitted==FRAMES){
                            codec.queueInputBuffer(slot,0,0,submitted*1000000L/fps,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inEnd=true;
                        }else{
                            ByteBuffer input=codec.getInputBuffer(slot);
                            if(input==null||input.capacity()<image.length)throw new IllegalStateException("Недостаточный YUV-буфер");
                            Arrays.fill(image,0,width*height,(byte)(48+submitted*32));
                            input.clear();input.put(image);
                            long pts=submitted*1000000L/fps;pending.add(pts);
                            codec.queueInputBuffer(slot,0,image.length,pts,0);submitted++;
                        }
                    }
                }
                int slot=codec.dequeueOutputBuffer(output,1000L);
                if(slot==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    MediaFormat actual=codec.getOutputFormat();
                    formatMatches=mime.equals(actual.getString(MediaFormat.KEY_MIME))&&actual.getInteger(MediaFormat.KEY_WIDTH)==width&&actual.getInteger(MediaFormat.KEY_HEIGHT)==height;
                }else if(slot>=0){
                    try{
                        if(output.size>0&&(output.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                            if(!pending.remove(output.presentationTimeUs))invalid=true;
                            else{encoded++;bytes+=output.size;}
                        }
                        if((output.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)outEnd=true;
                    }finally{codec.releaseOutputBuffer(slot,false);}
                    if(invalid)break;
                }
            }
            boolean complete=allowed.getAsBoolean()&&SystemClock.elapsedRealtime()<deadline&&formatMatches&&!invalid&&inEnd&&outEnd&&submitted==FRAMES&&encoded==FRAMES&&pending.isEmpty()&&bytes>0;
            JSObject result=new JSObject();
            result.put("name",name);result.put("mime",mime);result.put("width",width);result.put("height",height);result.put("fps",fps);
            result.put("submitted",submitted);result.put("encoded",encoded);result.put("bytes",bytes);result.put("complete",complete);
            result.put("inputEnded",inEnd);result.put("outputEnded",outEnd);result.put("formatMatches",formatMatches);
            return result;
        }finally{
            if(codec!=null){
                if(started)try{codec.stop();}catch(Exception ignored){}
                try{codec.release();}catch(Exception ignored){}
            }
        }
    }
}
