package com.ronpark.interview;

import android.media.*;
import android.os.*;

/** Output only. Playback-head progress, never buffer receipt/write, owns ACKs. */
final class InterviewApprovedPlayer implements InterviewApprovedPlayback.Output {
    interface Listener {void started();void finished();void failed();}
    private final Handler main;private AudioTrack output;private int generation;
    InterviewApprovedPlayer(Handler main){this.main=main;}
    public void play(byte[] pcm,Listener listener){
        stop();final int active=generation;
        try{
            AudioTrack next=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(24000).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.length).build();
            output=next;if(next.getState()==AudioTrack.STATE_UNINITIALIZED||next.write(pcm,0,pcm.length)!=pcm.length||next.getState()!=AudioTrack.STATE_INITIALIZED)throw new IllegalStateException();
            next.setVolume(1f);next.play();long deadline=SystemClock.elapsedRealtime()+pcm.length/48+10000;
            main.post(new Runnable(){boolean started;
                public void run(){if(active!=generation||output!=next)return;
                    try{long frames=(next.getPlaybackHeadPosition() & 0xffffffffL);
                        if(frames>0&&!started){started=true;listener.started();if(active!=generation)return;}
                        if(frames>=pcm.length/2){stop();listener.finished();return;}
                        if(SystemClock.elapsedRealtime()>deadline)throw new IllegalStateException();main.postDelayed(this,20);
                    }catch(Exception e){stop();listener.failed();}
                }});
        }catch(Exception e){stop();listener.failed();}
    }
    public void stop(){generation++;AudioTrack previous=output;output=null;if(previous!=null){try{previous.pause();previous.flush();}catch(Exception ignored){}previous.release();}}
}
