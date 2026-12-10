package com.ronpark.interview;
import org.junit.Test;
import static org.junit.Assert.*;
public class InterviewRecordingPlaybackTest {
    @Test public void shortLeadRetainsOriginalBoundary(){assertEquals(4000,InterviewRecordingPlayback.preserveLead(4000,5200));}
    @Test public void longLeadRetainsHalfSecondBeforeFirstSound(){assertEquals(7500,InterviewRecordingPlayback.preserveLead(4000,8000));}
    @Test public void earlierSoundCannotCrossAnswerBoundary(){assertEquals(4000,InterviewRecordingPlayback.preserveLead(4000,3000));}
}
