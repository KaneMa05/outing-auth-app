package com.ronpark.interview;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.*;
import org.json.JSONObject;

public class InterviewApprovedPlaybackTest {
    static class Output implements InterviewApprovedPlayback.Output {InterviewApprovedPlayer.Listener listener;int plays,stops;public void play(byte[] pcm,InterviewApprovedPlayer.Listener listener){this.listener=listener;plays++;}public void stop(){stops++;}}
    static class Control implements InterviewApprovedPlayback.Control {final List<String> actions=new ArrayList<>();final List<InterviewApi.Reply> replies=new ArrayList<>();int starts,finishes,failures;public void send(String action,String id,InterviewApi.Reply cb){actions.add(action);replies.add(cb);}public void idle(Runnable play){play.run();}public void started(InterviewApprovedAudio.Clip clip){starts++;}public void finished(InterviewApprovedAudio.Clip clip){finishes++;}public void failed(){failures++;}}
    final InterviewApprovedAudioTest fixture=new InterviewApprovedAudioTest();final Output output=new Output();final Control control=new Control();final List<Runnable> later=new ArrayList<>();long now;
    final InterviewApprovedPlayback playback=new InterviewApprovedPlayback(fixture.run,output,control,(body,delay)->later.add(body),()->now);
    void clip()throws Exception{playback.receive(fixture.begin());playback.receive(fixture.chunk());playback.receive(fixture.event("commit"));}
    JSONObject ok()throws Exception{return new JSONObject().put("ok",true);}
    @Test public void commitDoesNotAcknowledgeOrFinish()throws Exception{playback.enable();clip();assertEquals(1,output.plays);assertTrue(control.actions.isEmpty());assertEquals(0,control.finishes);}
    @Test public void beginBarrierAndRealCompletionOwnSeparateAcks()throws Exception{clip();assertEquals(0,output.plays);playback.enable();output.listener.started();assertEquals(Arrays.asList("playback_started"),control.actions);control.replies.get(0).done(ok(),null);assertEquals(0,control.finishes);output.listener.finished();assertEquals(Arrays.asList("playback_started","playback_finished"),control.actions);assertEquals(0,control.finishes);control.replies.get(1).done(ok(),null);assertEquals(1,control.finishes);assertNull(playback.current);}
    @Test public void cancelledLateOutputCannotAck()throws Exception{playback.enable();clip();InterviewApprovedPlayer.Listener old=output.listener;playback.receive(fixture.event("cancel"));old.started();old.finished();assertTrue(control.actions.isEmpty());assertEquals(0,control.finishes);}
    @Test public void rejectedPhysicallyEarlyAckRetriesWithoutReplaying()throws Exception{playback.enable();clip();output.listener.started();control.replies.get(0).done(ok(),null);output.listener.finished();control.replies.get(1).done(ok().put("ignored",true).put("retryAfterMs",200),null);assertEquals(0,control.finishes);now=200;later.remove(0).run();assertEquals(Arrays.asList("playback_started","playback_finished","playback_finished"),control.actions);assertEquals(1,output.plays);control.replies.get(2).done(ok(),null);assertEquals(1,control.finishes);}
    @Test public void invalidRetryDoesNotOpenAnswer()throws Exception{playback.enable();clip();output.listener.started();control.replies.get(0).done(ok(),null);output.listener.finished();control.replies.get(1).done(ok().put("ignored",true).put("retryAfterMs",true),null);assertTrue(playback.stopped);assertEquals(0,control.finishes);assertEquals("playback_failed",control.actions.get(2));}
    @Test public void lateStartAckAfterStopCannotFailNewLifecycle()throws Exception{playback.enable();clip();output.listener.started();playback.stop();control.replies.get(0).done(null,"connection_lost");assertEquals(0,control.failures);assertEquals(0,control.finishes);}
    @Test public void completionBeforeStartFailsClosed()throws Exception{playback.enable();clip();output.listener.finished();assertTrue(playback.stopped);assertEquals(Arrays.asList("playback_failed"),control.actions);assertEquals(0,control.finishes);}
    @Test public void cancelledWaitingClipNeverPlays()throws Exception{clip();playback.receive(fixture.event("cancel"));playback.enable();assertEquals(0,output.plays);assertTrue(control.actions.isEmpty());}
}
