package com.ronpark.interview;
import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;
public class InterviewPreparationTestAccessTest {
    JSONObject response()throws Exception{return new JSONObject().put("ready",true).put("totalLimit",10).put("remainingTotal",6).put("availableTestScenarios",new JSONArray().put(new JSONObject().put("id","fixed-voice-v1").put("maximumSeconds",1200).put("minimumSeconds",0).put("completionPolicy","questions_complete")));}
    @Test public void serverCapabilityIsRequired()throws Exception{JSONObject value=response();assertTrue(InterviewPreparationTestAccess.available(true,true,value));value.remove("availableTestScenarios");assertFalse(InterviewPreparationTestAccess.available(true,true,value));}
    @Test public void releaseAndOrdinaryClientsCannotSkip()throws Exception{assertFalse(InterviewPreparationTestAccess.available(false,true,response()));assertFalse(InterviewPreparationTestAccess.available(true,false,response()));}
    @Test public void unavailableOrExhaustedAccountCannotSkip()throws Exception{assertFalse(InterviewPreparationTestAccess.available(true,true,response().put("ready",false)));assertFalse(InterviewPreparationTestAccess.available(true,true,response().put("remainingTotal",0)));assertFalse(InterviewPreparationTestAccess.available(true,true,response().put("totalLimit",20)));}
    @Test public void invalidScenarioCannotAuthorizeSkip()throws Exception{JSONObject value=response();JSONObject scenario=value.getJSONArray("availableTestScenarios").getJSONObject(0);scenario.put("id","other");assertFalse(InterviewPreparationTestAccess.available(true,true,value));scenario.put("id","fixed-voice-v1").put("maximumSeconds",600);assertFalse(InterviewPreparationTestAccess.available(true,true,value));scenario.put("maximumSeconds",1200).put("completionPolicy","other");assertFalse(InterviewPreparationTestAccess.available(true,true,value));}
    @Test public void explicitSelectionAndEveryGateMustRemainTrue(){assertTrue(InterviewPreparationTestAccess.selected(true,true,true,true,true));for(int i=0;i<5;i++){boolean[] gates={true,true,true,true,true};gates[i]=false;assertFalse(InterviewPreparationTestAccess.selected(gates[0],gates[1],gates[2],gates[3],gates[4]));}}
}
