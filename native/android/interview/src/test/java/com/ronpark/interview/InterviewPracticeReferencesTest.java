package com.ronpark.interview;

import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class InterviewPracticeReferencesTest {
    private static final String RUN="12345678-1234-1234-1234-123456789abc";
    private static JSONObject turn()throws Exception{return new JSONObject().put("number",1).put("questionId","q-a").put("question","Original question");}
    private static JSONArray turns()throws Exception{return new JSONArray().put(turn());}
    private static JSONObject response(String state,String status,Object answer)throws Exception{return new JSONObject().put("ok",true).put("accountId","owner").put("runId",RUN).put("mode","job").put("state",state).put("references",new JSONArray().put(new JSONObject().put("number",1).put("questionId","q-a").put("status",status).put("referenceAnswer",answer)));}
    private static InterviewPracticeReferences read(JSONObject response)throws Exception{return InterviewPracticeReferences.read(response,"owner",RUN,"job",turns());}
    private static void rejects(JSONObject response)throws Exception{try{read(response);fail("Unbound or invalid examples must be rejected");}catch(java.io.IOException expected){}}
    @Test public void examplesRequireACompleteFinishedRunAndEveryAnswer()throws Exception {
        JSONObject run=new JSONObject().put("completed",true).put("finished",true).put("mode","job").put("questionCount",1).put("turns",turns());
        assertTrue(InterviewPracticeReferences.completed(run));run.put("completed",false);assertFalse(InterviewPracticeReferences.completed(run));run.put("completed",true).put("finished",false);assertFalse(InterviewPracticeReferences.completed(run));run.put("finished",true).put("questionCount",2);assertFalse(InterviewPracticeReferences.completed(run));run.put("questionCount",1).put("mode","ai");assertFalse(InterviewPracticeReferences.completed(run));
    }
    @Test public void approvedExampleIsReadWithoutMutatingStoredTurns()throws Exception {
        JSONArray turns=turns();String before=turns.toString();
        InterviewPracticeReferences result=InterviewPracticeReferences.read(response("ready","ready","Approved example\nSecond line"),"owner",RUN,"job",turns);
        assertEquals("ready",result.state);assertEquals("Approved example\nSecond line",result.entry(1).answer);assertEquals(before,turns.toString());
    }
    @Test public void foreignAccountRunModeAndQuestionNeverApply()throws Exception {
        rejects(response("ready","ready","Example").put("accountId","other"));rejects(response("ready","ready","Example").put("runId","87654321-1234-1234-1234-123456789abc"));rejects(response("ready","ready","Example").put("mode","personality"));JSONObject foreign=response("ready","ready","Example");foreign.getJSONArray("references").getJSONObject(0).put("questionId","other-question");rejects(foreign);
    }
    @Test public void duplicateAndUnansweredTurnNumbersNeverApply()throws Exception {
        JSONObject duplicate=response("ready","ready","Example");duplicate.getJSONArray("references").put(new JSONObject(duplicate.getJSONArray("references").getJSONObject(0).toString()));rejects(duplicate);
        JSONObject unanswered=response("ready","ready","Example");unanswered.getJSONArray("references").getJSONObject(0).put("number",2);rejects(unanswered);
    }
    @Test public void missingPendingAndUnavailableRemainDistinct()throws Exception {
        assertEquals("missing",read(response("ready","missing",JSONObject.NULL)).entry(1).status);
        assertEquals("pending",read(response("pending","pending",JSONObject.NULL)).entry(1).status);
        assertEquals("unavailable",read(response("ready","unavailable",JSONObject.NULL)).entry(1).status);
        JSONObject incomplete=response("incomplete","pending",JSONObject.NULL).put("references",new JSONArray());assertEquals("pending",read(incomplete).entry(1).status);
    }
    @Test public void incompleteOrMalformedResponsesCannotExposeExamples()throws Exception {
        rejects(response("incomplete","ready","Example"));rejects(response("ready","ready",JSONObject.NULL));rejects(response("ready","pending","Unexpected answer"));rejects(response("ready","ready",new String(new char[20001]).replace('\0','a')));rejects(response("unknown","missing",JSONObject.NULL));
    }
}
