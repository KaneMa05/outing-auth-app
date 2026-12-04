package com.ronpark.interview;

import android.content.Context;
import android.media.*;
import android.os.*;
import java.io.File;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.webrtc.*;
import org.webrtc.audio.JavaAudioDeviceModule;
import okio.ByteString;

/** Account-scoped, no-backup device video. Reuses WebRTC mic samples; never opens a second mic. */
final class InterviewLocalVideo implements VideoSink {
    interface Failure {void failed();}
    private final HandlerThread thread=new HandlerThread("InterviewLocalVideo");private final Handler worker;
    private MediaCodec video,audio;private MediaMuxer muxer;private int videoTrack=-1,audioTrack=-1;private boolean muxing,failed;
    private volatile boolean closed,answerAudio;volatile boolean finalized;private long epoch;private int rotation=-1;private final Failure failure;final File file;private final File captureFile;
    private final AtomicInteger queuedFrames=new AtomicInteger(),queuedAudio=new AtomicInteger();
    static final class Sample {final int track;final ByteBuffer data;final MediaCodec.BufferInfo info;Sample(int t,ByteBuffer d,MediaCodec.BufferInfo i){track=t;data=d;info=i;}}
    private final List<Sample> waiting=new ArrayList<>();private int waitingBytes;
    static File directory(Context context,String account){if(account==null||account.isEmpty())throw new IllegalArgumentException();File dir=new File(context.getNoBackupFilesDir(),"interview-videos/"+ByteString.encodeUtf8(account).sha256().hex());if(!dir.isDirectory()&&!dir.mkdirs())throw new IllegalStateException();return dir;}
    static File file(Context context,String account,String run){InterviewApprovedAudio.uuid(run);return new File(directory(context,account),run.toLowerCase(Locale.ROOT)+".mp4");}
    InterviewLocalVideo(Context context,String account,String run,Failure failure)throws Exception{
        this.failure=failure;file=file(context,account,run);File dir=file.getParentFile();long used=0;for(File f:Objects.requireNonNull(dir.listFiles()))used+=f.length();if(file.exists()||dir.getUsableSpace()<512L*1024*1024||used>1536L*1024*1024)throw new IllegalStateException();
        captureFile=new File(file.getPath()+".recording");if(captureFile.exists())throw new IllegalStateException();thread.start();worker=new Handler(thread.getLooper());epoch=SystemClock.elapsedRealtimeNanos();
        try{muxer=new MediaMuxer(captureFile.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            MediaFormat format=MediaFormat.createVideoFormat("video/avc",640,480);format.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);format.setInteger(MediaFormat.KEY_BIT_RATE,1500000);format.setInteger(MediaFormat.KEY_FRAME_RATE,15);format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,2);
            video=MediaCodec.createEncoderByType("video/avc");video.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);video.start();
        }catch(Exception e){stop();throw e;}
    }
    void answerAudio(boolean allowed){answerAudio=allowed;}
    @Override public void onFrame(VideoFrame frame){if(closed)return;if(queuedFrames.incrementAndGet()>3){queuedFrames.decrementAndGet();return;}frame.retain();long pts=Math.max(0,(SystemClock.elapsedRealtimeNanos()-epoch)/1000);
        worker.post(()->{try{if(closed||failed)return;if(rotation<0){rotation=frame.getRotation();muxer.setOrientationHint(rotation);}int index=video.dequeueInputBuffer(0);if(index>=0){
            VideoFrame.Buffer scaled=frame.getBuffer().cropAndScale(0,0,frame.getBuffer().getWidth(),frame.getBuffer().getHeight(),640,480);VideoFrame.I420Buffer pixels=scaled.toI420();
            try{Image image=video.getInputImage(index);if(image==null)throw new IllegalStateException();Image.Plane[] planes=image.getPlanes();copy(pixels.getDataY(),pixels.getStrideY(),planes[0],640,480);copy(pixels.getDataU(),pixels.getStrideU(),planes[1],320,240);copy(pixels.getDataV(),pixels.getStrideV(),planes[2],320,240);video.queueInputBuffer(index,0,640*480*3/2,pts,0);}finally{pixels.release();scaled.release();}}
            drain(video,false);
        }catch(Exception e){fail();}finally{frame.release();queuedFrames.decrementAndGet();}});
    }
    private static void copy(ByteBuffer src,int stride,Image.Plane target,int width,int height){ByteBuffer dst=target.getBuffer();for(int y=0;y<height;y++)for(int x=0;x<width;x++)dst.put(y*target.getRowStride()+x*target.getPixelStride(),src.get(y*stride+x));}
    void samples(JavaAudioDeviceModule.AudioSamples samples){if(closed)return;if(queuedAudio.incrementAndGet()>100){queuedAudio.decrementAndGet();return;}byte[] data=samples.getData().clone();boolean audible=answerAudio;long pts=Math.max(0,(SystemClock.elapsedRealtimeNanos()-epoch)/1000);
        worker.post(()->{try{if(closed||failed)return;if(samples.getAudioFormat()!=AudioFormat.ENCODING_PCM_16BIT||samples.getChannelCount()!=1)throw new IllegalStateException();
            if(audio==null){MediaFormat format=MediaFormat.createAudioFormat("audio/mp4a-latm",samples.getSampleRate(),1);format.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);format.setInteger(MediaFormat.KEY_BIT_RATE,64000);format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE,8192);audio=MediaCodec.createEncoderByType("audio/mp4a-latm");audio.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);audio.start();}
            if(!audible)Arrays.fill(data,(byte)0);int index=audio.dequeueInputBuffer(10000);if(index<0)throw new IllegalStateException();ByteBuffer input=audio.getInputBuffer(index);if(input==null||input.capacity()<data.length)throw new IllegalStateException();input.clear();input.put(data);audio.queueInputBuffer(index,0,data.length,pts,0);drain(audio,true);
        }catch(Exception e){fail();}finally{queuedAudio.decrementAndGet();}});
    }
    private void drain(MediaCodec codec,boolean isAudio){MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();for(int i=0;i<30;i++){int index=codec.dequeueOutputBuffer(info,0);if(index==MediaCodec.INFO_TRY_AGAIN_LATER)return;
        if(index==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){int track=muxer.addTrack(codec.getOutputFormat());if(isAudio)audioTrack=track;else videoTrack=track;if(audioTrack>=0&&videoTrack>=0&&!muxing){muxer.start();muxing=true;for(Sample sample:waiting)muxer.writeSampleData(sample.track,sample.data,sample.info);waiting.clear();waitingBytes=0;}continue;}
        if(index<0)continue;try{if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){ByteBuffer data=codec.getOutputBuffer(index);if(data==null)throw new IllegalStateException();data.position(info.offset);data.limit(info.offset+info.size);int track=isAudio?audioTrack:videoTrack;if(muxing)muxer.writeSampleData(track,data,info);else{waitingBytes+=info.size;if(waitingBytes>8*1024*1024)throw new IllegalStateException();ByteBuffer copy=ByteBuffer.allocate(info.size);copy.put(data).flip();MediaCodec.BufferInfo saved=new MediaCodec.BufferInfo();saved.set(0,info.size,info.presentationTimeUs,info.flags);waiting.add(new Sample(track,copy,saved));}}}finally{codec.releaseOutputBuffer(index,false);}}
    }
    private void fail(){if(failed)return;failed=true;new Handler(Looper.getMainLooper()).post(failure::failed);}
    void stop(){if(closed)return;closed=true;worker.post(()->{
        for(MediaCodec codec:new MediaCodec[]{video,audio})if(codec!=null)try{int index=codec.dequeueInputBuffer(10000);if(index>=0)codec.queueInputBuffer(index,0,0,Math.max(0,(SystemClock.elapsedRealtimeNanos()-epoch)/1000),MediaCodec.BUFFER_FLAG_END_OF_STREAM);for(int i=0;i<8;i++)drain(codec,codec==audio);}catch(Exception e){failed=true;}
        try{if(muxer!=null&&muxing)muxer.stop();}catch(Exception e){failed=true;}finally{if(muxer!=null)muxer.release();}
        for(MediaCodec codec:new MediaCodec[]{video,audio})if(codec!=null){try{codec.stop();}catch(Exception ignored){}codec.release();}
        if(failed||!muxing){captureFile.renameTo(new File(file.getPath()+".incomplete"));}else if(!captureFile.renameTo(file)){failed=true;}
        finalized=true;android.util.Log.i("InterviewSafe","device_video_finalized success="+(!failed&&muxing));waiting.clear();thread.quitSafely();
    });}
}
