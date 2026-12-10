package com.ronpark.interview;
import org.junit.Test;
import static org.junit.Assert.*;
public class InterviewPreparationPolicyTest {
    final InterviewPreparationPolicy policy=new InterviewPreparationPolicy();
    final InterviewPreparationPolicy.Bounds face=new InterviewPreparationPolicy.Bounds(.38f,.12f,.62f,.34f),torso=new InterviewPreparationPolicy.Bounds(.15f,.45f,.85f,.9f);
    final float[] shoulders={.2f,.45f,.8f,.45f};
    void good(long now){policy.observe(1,face,shoulders,torso,now);}
    @Test public void twoSecondHoldRequiresFreshFrames(){for(int time=0;time<=2000;time+=200)good(time);assertTrue(policy.ready(2000));assertEquals(1f,policy.progress(2000),0);assertFalse(policy.ready(2750));}
    @Test public void staleFrameGapRestartsHold(){good(0);good(800);good(1400);good(2000);assertFalse(policy.ready(2000));}
    @Test public void secondPersonCancelsCountdownEligibility(){for(int time=0;time<=2000;time+=200)good(time);policy.observe(2,face,shoulders,torso,2100);assertFalse(policy.ready(2100));assertTrue(policy.hint.contains("한 명"));}
    @Test public void missingShouldersNeverPasses(){for(int time=0;time<4000;time+=200)policy.observe(1,face,null,torso,time);assertFalse(policy.ready(3800));assertEquals(0f,policy.progress(3800),0);}
    @Test public void clippedWaistNeverPasses(){policy.observe(1,face,shoulders,new InterviewPreparationPolicy.Bounds(.15f,.45f,.85f,1.1f),0);assertTrue(policy.hint.contains("허리"));assertFalse(policy.ready(4000));}
    @Test public void faceOutsideHeadGuideDoesNotConfirm(){policy.observe(1,new InterviewPreparationPolicy.Bounds(.01f,.12f,.25f,.34f),shoulders,torso,0);assertTrue(policy.hint.contains("머리"));}
    @Test public void disappearanceAndReentryRequireNewHold(){for(int time=0;time<=2000;time+=200)good(time);policy.observe(0,null,null,null,2100);good(2200);assertFalse(policy.ready(2200));assertEquals(0f,policy.progress(2200),0);}
}
