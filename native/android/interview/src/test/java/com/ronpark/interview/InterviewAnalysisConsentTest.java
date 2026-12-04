package com.ronpark.interview;
import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;
public class InterviewAnalysisConsentTest {
    @Test public void startWithoutExplicitConsentCannotClaimAgreement()throws Exception{JSONObject request=InterviewApi.requestFields("start",new JSONObject().put("aiDataConsent",true),false);assertFalse(request.has("aiDataConsent"));assertEquals("approved-pcm-v1",request.getString("playbackProtocol"));}
    @Test public void acceptedModalSuppliesConsentToPublicAndQaStart()throws Exception{JSONObject request=InterviewApi.requestFields("start",new JSONObject(),true);assertTrue(request.getBoolean("aiDataConsent"));assertEquals("focused12",request.getString("clientFormat"));}
    @Test public void otherCommandsNeverInventOrCarryStartConsent()throws Exception{for(String action:new String[]{"ready","quota","begin","heartbeat","answer_done","finish","get","analysis_request"})assertFalse(InterviewApi.requestFields(action,new JSONObject().put("aiDataConsent",true),true).has("aiDataConsent"));}
    @Test public void consentCannotEnableFixedQuestions()throws Exception{JSONObject request=InterviewApi.requestFields("start",new JSONObject().put("testScenario","fixed-voice-v1"),true);assertFalse(request.has("testScenario"));assertTrue(request.getBoolean("aiDataConsent"));}
}
