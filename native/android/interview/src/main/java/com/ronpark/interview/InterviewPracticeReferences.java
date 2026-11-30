package com.ronpark.interview;

import java.io.IOException;
import java.util.*;
import org.json.*;

/** Read-only examples for answered turns in the current account's completed run. */
final class InterviewPracticeReferences {
    static final class Entry {
        final String status,answer;
        Entry(String status,String answer){this.status=status;this.answer=answer;}
    }
    final String state;
    final Map<Integer,Entry> entries;
    private InterviewPracticeReferences(String state,Map<Integer,Entry> entries){this.state=state;this.entries=entries;}
    static InterviewPracticeReferences pending(){return new InterviewPracticeReferences("pending",Collections.emptyMap());}
    static boolean completed(JSONObject run){
        if(run==null||!run.optBoolean("completed")||!run.optBoolean("finished")||!Arrays.asList("job","personality").contains(run.optString("mode")))return false;
        JSONArray turns=run.optJSONArray("turns");return turns!=null&&turns.length()>0&&turns.length()==run.optInt("questionCount");
    }
    static InterviewPracticeReferences read(JSONObject response,String account,String run,String mode,JSONArray turns)throws Exception {
        if(!response.optBoolean("ok")||!account.equals(response.optString("accountId"))||!run.equalsIgnoreCase(response.optString("runId"))||!mode.equals(response.optString("mode")))throw new IOException("invalid_references");
        String state=response.optString("state");if(!Arrays.asList("ready","pending","incomplete").contains(state))throw new IOException("invalid_references");
        Map<Integer,String> expected=new HashMap<>();for(int i=0;i<turns.length();i++){JSONObject turn=turns.getJSONObject(i);expected.put(turn.getInt("number"),turn.getString("questionId"));}
        Map<Integer,Entry> entries=new HashMap<>();JSONArray rows=response.getJSONArray("references");
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);int number=row.getInt("number");String status=row.optString("status");
            if(!expected.containsKey(number)||!expected.get(number).equals(row.optString("questionId"))||entries.containsKey(number)||!Arrays.asList("ready","missing","pending","unavailable").contains(status))throw new IOException("invalid_references");
            String answer=row.isNull("referenceAnswer")?"":row.getString("referenceAnswer");
            if(answer.length()>20000||status.equals("ready")&&answer.trim().isEmpty()||!status.equals("ready")&&!answer.isEmpty()||state.equals("incomplete")&&status.equals("ready"))throw new IOException("invalid_references");
            entries.put(number,new Entry(status,answer));
        }
        return new InterviewPracticeReferences(state,Collections.unmodifiableMap(entries));
    }
    Entry entry(int number){Entry found=entries.get(number);return found==null?new Entry(state.equals("ready")?"unavailable":"pending",""):found;}
}
