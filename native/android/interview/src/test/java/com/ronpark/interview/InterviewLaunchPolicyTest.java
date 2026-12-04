package com.ronpark.interview;
import org.junit.Test;
import static org.junit.Assert.*;
public class InterviewLaunchPolicyTest {
    final String base="ronpark-study://interview/start?code=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    @Test public void ordinaryConsentAndRecordLinksAreDistinct(){assertTrue(InterviewLaunchPolicy.valid(base));assertTrue(InterviewLaunchPolicy.valid(base+"&aiDataConsent=true"));assertTrue(InterviewLaunchPolicy.valid(base+"&entry=records"));}
    @Test public void untrustedOrAmbiguousLinksAreRejected(){for(String value:new String[]{base+"&aiDataConsent=false",base+"&aiDataConsent=true&entry=records",base+"&code=other",base+"&skipPreparation=true",base+"#fragment",base.replace("//interview","//user@interview"),base.replace("/start?","/practice?"),base.replace("code=aaa","code=")})assertFalse(value,InterviewLaunchPolicy.valid(value));}
}
