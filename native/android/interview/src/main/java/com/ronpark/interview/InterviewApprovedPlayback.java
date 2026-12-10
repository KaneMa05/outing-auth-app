package com.ronpark.interview;

import android.os.*;
import org.json.JSONObject;

/** Main-thread lifecycle; stale callbacks cannot acknowledge a newer clip. */
final class InterviewApprovedPlayback {
    interface Control {void send(String action,String id,InterviewApi.Reply reply);void idle(Runnable play);void started(InterviewApprovedAudio.Clip clip);void finished(InterviewApprovedAudio.Clip clip);void failed();}
    interface Output {void play(byte[] pcm,InterviewApprovedPlayer.Listener listener);void stop();}
    interface Schedule {void later(Runnable body,long delay);}
    interface Clock {long now();}
    final InterviewApprovedAudio assembler;final Output player;final Schedule schedule;final Clock clock;final Control control;
    InterviewApprovedAudio.Clip current,waiting;boolean enabled,stopped,started,finishing;int generation,attempts;long deadline;
    InterviewApprovedPlayback(String run,Handler main,Control control){this(run,new InterviewApprovedPlayer(main),control,(body,delay)->main.postDelayed(body,delay),SystemClock::elapsedRealtime);}
    InterviewApprovedPlayback(String run,Output player,Control control,Schedule schedule,Clock clock){assembler=new InterviewApprovedAudio(run);this.player=player;this.control=control;this.schedule=schedule;this.clock=clock;}
    void enable(){enabled=true;if(waiting!=null){InterviewApprovedAudio.Clip clip=waiting;waiting=null;play(clip);}}
    void receive(JSONObject e){if(stopped)return;try{
        String id=e.optString("utteranceId");if(e.optString("type").endsWith("cancel")){
            // Run identity is validated before canceling local output.
            assembler.accept(e);if(current!=null&&current.id.equals(id))cancel();if(waiting!=null&&waiting.id.equals(id))waiting=null;return;
        }
        InterviewApprovedAudio.Clip clip=assembler.accept(e);
        if(e.optString("type").endsWith("begin")&&id.equals(assembler.current())&&(current!=null||waiting!=null))throw new IllegalArgumentException();
        if(clip!=null){if(current!=null||waiting!=null)throw new IllegalArgumentException();if(enabled)play(clip);else waiting=clip;}
    }catch(Exception ex){fail();}}
    void play(InterviewApprovedAudio.Clip clip){if(stopped)return;current=clip;started=false;finishing=false;attempts=0;final int active=++generation;
        control.idle(()->{if(!valid(active,clip))return;player.play(clip.pcm,new InterviewApprovedPlayer.Listener(){
            public void started(){if(!valid(active,clip)||started)return;started=true;control.send("playback_started",clip.id,(d,e)->{if(valid(active,clip)&&(e!=null||d.optBoolean("ignored")))fail();});if(valid(active,clip))control.started(clip);}
            public void finished(){if(!valid(active,clip))return;if(!started){fail();return;}finishing=true;deadline=clock.now()+10000;ack(clip,active);}
            public void failed(){if(valid(active,clip))fail();}
        });});
    }
    boolean valid(int active,InterviewApprovedAudio.Clip clip){return !stopped&&generation==active&&current==clip;}
    void ack(InterviewApprovedAudio.Clip clip,int active){if(!valid(active,clip))return;if(++attempts>4||clock.now()>deadline){fail();return;}
        control.send("playback_finished",clip.id,(d,e)->{if(!valid(active,clip))return;if(e!=null){fail();return;}
            if(d.optBoolean("ignored")){try{int ms=InterviewApprovedAudio.integer(d,"retryAfterMs",1,10000);if(attempts>=4||clock.now()+ms>deadline)throw new IllegalArgumentException();schedule.later(()->ack(clip,active),ms);}catch(Exception ex){fail();}return;}
            cancel();control.finished(clip);
        });
    }
    void cancel(){generation++;current=null;started=false;finishing=false;player.stop();}
    void fail(){if(stopped)return;String id=current!=null?current.id:waiting!=null?waiting.id:assembler.current();stop();if(id!=null){control.send("playback_failed",id,(d,e)->control.failed());schedule.later(control::failed,2000);}else control.failed();}
    void stop(){stopped=true;waiting=null;cancel();}
}
