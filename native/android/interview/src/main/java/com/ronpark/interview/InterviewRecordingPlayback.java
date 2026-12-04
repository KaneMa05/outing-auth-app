package com.ronpark.interview;

import android.media.*;
import android.os.*;
import java.nio.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Phone-only decoding: changes a playback offset, never files, turn boundaries or video. */
final class InterviewRecordingPlayback {
    interface Offset {void ready(long milliseconds);}
    final Handler main=new Handler(Looper.getMainLooper());final AtomicInteger generation=new AtomicInteger();
    void cancel(){generation.incrementAndGet();}
    static long preserveLead(long original,long firstSound){long candidate=Math.max(original,firstSound-500);return candidate-original>=750?candidate:original;}
    void find(String url,long start,long end,Offset reply){final int active=generation.incrementAndGet();new Thread(()->{
        long offset=start;MediaExtractor extractor=new MediaExtractor();MediaCodec decoder=null;
        try{extractor.setDataSource(url,Collections.emptyMap());MediaFormat format=null;for(int i=0;i<extractor.getTrackCount();i++){MediaFormat candidate=extractor.getTrackFormat(i);if(candidate.getString(MediaFormat.KEY_MIME).startsWith("audio/")){extractor.selectTrack(i);format=candidate;break;}}if(format==null)throw new IllegalStateException();
            decoder=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));decoder.configure(format,null,null,0);decoder.start();extractor.seekTo(start*1000,MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
            long deadline=SystemClock.elapsedRealtime()+10000;boolean inputEnded=false,done=false;int rate=format.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=format.getInteger(MediaFormat.KEY_CHANNEL_COUNT),encoding=AudioFormat.ENCODING_PCM_16BIT;MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            while(!done&&generation.get()==active&&SystemClock.elapsedRealtime()<deadline){
                if(!inputEnded){int i=decoder.dequeueInputBuffer(1000);if(i>=0){ByteBuffer input=decoder.getInputBuffer(i);int size=extractor.readSampleData(input,0);long pts=extractor.getSampleTime();if(size<0||pts>=end*1000){decoder.queueInputBuffer(i,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputEnded=true;}else{decoder.queueInputBuffer(i,0,size,pts,0);extractor.advance();}}}
                int i=decoder.dequeueOutputBuffer(info,1000);if(i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){MediaFormat output=decoder.getOutputFormat();rate=output.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=output.getInteger(MediaFormat.KEY_CHANNEL_COUNT);encoding=output.containsKey(MediaFormat.KEY_PCM_ENCODING)?output.getInteger(MediaFormat.KEY_PCM_ENCODING):AudioFormat.ENCODING_PCM_16BIT;if(rate<8000||rate>192000||channels<1||channels>8)throw new IllegalStateException();}
                else if(i>=0){try{ByteBuffer output=decoder.getOutputBuffer(i);if(output!=null&&encoding==AudioFormat.ENCODING_PCM_16BIT){output.order(ByteOrder.LITTLE_ENDIAN);int frameBytes=channels*2,frames=info.size/frameBytes,window=Math.max(1,rate/50);
                    for(int f=0;f<frames;f+=window){long ms=info.presentationTimeUs/1000+f*1000L/rate;if(ms<start)continue;if(ms>=end){done=true;break;}double energy=0;int peak=0,n=Math.min(window,frames-f)*channels;
                        for(int sample=0;sample<n;sample++){int value=output.getShort(info.offset+f*frameBytes+sample*2);energy+=(double)value*value;peak=Math.max(peak,Math.abs(value));}
                        if(n>0&&(Math.sqrt(energy/n)/32768>=0.0001||peak/32768.0>=0.0003)){offset=preserveLead(start,ms);done=true;break;}
                    }}if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)done=true;}finally{decoder.releaseOutputBuffer(i,false);}}
            }
        }catch(Exception ignored){}finally{if(decoder!=null){try{decoder.stop();}catch(Exception ignored){}decoder.release();}extractor.release();}
        final long found=offset;main.post(()->{if(generation.get()==active)reply.ready(found);});
    },"InterviewLeadingSilence").start();}
}
