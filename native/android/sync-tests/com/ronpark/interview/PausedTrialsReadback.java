package com.ronpark.interview;

import android.app.Instrumentation;
import android.webkit.CookieManager;
import org.json.*;
import java.util.*;

/** Phone-side metadata only. Never fetches media or starts a run/analysis/upload. */
public final class PausedTrialsReadback {
    static JSONObject web(Instrumentation test,String path,JSONObject body)throws Exception {
        String action=body.optString("action");
        if(!(path.equals("/api/interview-practice-records")&&Arrays.asList("list","get","references").contains(action)||path.equals("/api/interview-native")&&action.equals("launch")))throw new AssertionError("Readback action forbidden");
        String[] cookie=new String[1];test.runOnMainSync(()->cookie[0]=CookieManager.getInstance().getCookie(InterviewApi.ORIGIN+path));if(cookie[0]==null||cookie[0].isEmpty())throw new AssertionError("Logged-in test session required");
        java.net.HttpURLConnection request=(java.net.HttpURLConnection)new java.net.URL(InterviewApi.ORIGIN+path).openConnection();request.setRequestMethod("POST");request.setConnectTimeout(15000);request.setReadTimeout(30000);request.setInstanceFollowRedirects(false);request.setDoOutput(true);request.setRequestProperty("Content-Type","application/json");request.setRequestProperty("Origin",InterviewApi.ORIGIN);request.setRequestProperty("X-Interview-Test-App","1");request.setRequestProperty("Cookie",cookie[0]);cookie[0]="";
        try{try(java.io.OutputStream out=request.getOutputStream()){out.write(body.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));}if(request.getResponseCode()!=200)throw new AssertionError("Metadata readback HTTP "+request.getResponseCode());java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();try(java.io.InputStream in=request.getInputStream()){byte[] block=new byte[4096];int n;while((n=in.read(block))!=-1)bytes.write(block,0,n);}JSONObject data=new JSONObject(new String(bytes.toByteArray(),java.nio.charset.StandardCharsets.UTF_8));if(!data.optBoolean("ok"))throw new AssertionError("Metadata readback unavailable");return data;}finally{request.disconnect();}
    }
    public static String job(Instrumentation test)throws Exception {
        JSONArray rows=web(test,"/api/interview-practice-records",InterviewApi.json("action","list","mode","job","page",0)).getJSONArray("runs");if(rows.length()==0)throw new AssertionError("No saved job record found");String id=rows.getJSONObject(0).getString("id");InterviewApprovedAudio.uuid(id);
        JSONObject data=web(test,"/api/interview-practice-records",InterviewApi.json("action","get","runId",id)),run=data.getJSONObject("run");JSONArray turns=data.getJSONArray("turns");
        if(!run.optString("mode").equals("job")||!run.optBoolean("completed")||!run.optBoolean("finished")||turns.length()==0)throw new AssertionError("Latest job record not complete");
        int uploaded=0,local=0;String owner=run.getString("student_id");InterviewPracticeStore store=new InterviewPracticeStore(test.getTargetContext(),owner);
        for(int i=0;i<turns.length();i++){JSONObject turn=turns.getJSONObject(i);if(turn.optBoolean("uploaded")&&turn.optLong("audio_bytes")>44)uploaded++;java.io.File file=store.audio(id,turn.getInt("number"));if(file.isFile()&&file.length()>44)local++;}
        JSONObject examples=web(test,"/api/interview-practice-records",InterviewApi.json("action","references","runId",id,"mode","job"));if(!examples.optString("accountId").equals(owner)||!examples.optString("runId").equalsIgnoreCase(id)||!examples.optString("mode").equals("job"))throw new AssertionError("Example owner/mode mismatch");
        int ready=0,missing=0,pending=0;JSONArray refs=examples.getJSONArray("references");for(int i=0;i<refs.length();i++){JSONObject row=refs.getJSONObject(i);String state=row.optString("status");if(state.equals("ready")&&!row.optString("referenceAnswer").trim().isEmpty())ready++;else if(state.equals("missing"))missing++;else pending++;}
        String facts="job completed=true turns="+turns.length()+" uploaded="+uploaded+" localWav="+local+" examplesReady="+ready+" examplesMissing="+missing+" examplesPending="+pending;
        if(uploaded!=turns.length()||local!=turns.length()||pending>0||ready==0)throw new AssertionError(facts);
        return "PASS "+facts+". Record/example content stayed on phone; no media download or AI request.\n";
    }
    public static String live(Instrumentation test)throws Exception {
        InterviewApi[] api=new InterviewApi[1];test.runOnMainSync(()->api[0]=new InterviewApi(true));try{
            String code=web(test,"/api/interview-native",InterviewApi.json("action","launch")).getString("code");CompletedLiveDeviceChecks.receive(test,reply->api[0].exchange(code,reply));
            JSONObject quota=CompletedLiveDeviceChecks.receive(test,reply->api[0].command("quota",new JSONObject(),reply));JSONObject readiness=CompletedLiveDeviceChecks.receive(test,reply->api[0].command("ready",new JSONObject(),reply));JSONArray runs=CompletedLiveDeviceChecks.receive(test,reply->api[0].command("list",InterviewApi.json("page",0),reply)).getJSONArray("runs");
            JSONArray summaries=new JSONArray();for(int i=0;i<Math.min(3,runs.length());i++){String id=runs.getJSONObject(i).getString("id");JSONObject record=CompletedLiveDeviceChecks.receive(test,reply->api[0].command("get",InterviewApi.json("runId",id),reply));JSONObject run=record.getJSONObject("run");JSONArray turns=run.optJSONArray("turns");JSONObject reasons=new JSONObject();JSONArray waits=new JSONArray(),limits=new JSONArray();int answers=0;
                if(turns!=null)for(int n=0;n<turns.length();n++){JSONObject turn=turns.getJSONObject(n);if(!turn.optString("answer").trim().isEmpty())answers++;String reason=turn.optString("completionReason");if(Arrays.asList("no_answer","answer_limit","manual","silence","questions_complete").contains(reason))reasons.put(reason,reasons.optInt(reason)+1);if(reason.equals("no_answer"))waits.put(turn.optDouble("noAnswerWaitSeconds",-1));if(reason.equals("answer_limit"))limits.put(Math.max(0,turn.optLong("audioEndBytes")-turn.optLong("audioStartBytes"))/48);
                }
                summaries.put(new JSONObject().put("ordinal",i+1).put("state",Arrays.asList("completed","interrupted","active","starting","closing","unknown").contains(run.optString("state"))?run.optString("state"):"other").put("recordingReady",run.optString("recording_state").equals("ready")).put("turns",turns==null?0:turns.length()).put("nonempty",answers).put("reasons",reasons).put("noAnswerWaitSeconds",waits).put("limitedAnswerAudioMs",limits).put("localMovie",InterviewLocalVideo.file(test.getTargetContext(),api[0].accountId,id).isFile()).put("feedbackCompleted",new InterviewPresentation.Status(record.optJSONObject("processing")).complete()));
            }
            return new JSONObject().put("testPreparationSkipAuthorized",InterviewPreparationTestAccess.available(BuildConfig.DEBUG,api[0].testApp,readiness)).put("remainingTotal",quota.optInt("remainingTotal",-1)).put("totalLimit",quota.optInt("totalLimit",-1)).put("latestOwnedRuns",summaries).toString()+"\n";
        }finally{test.runOnMainSync(()->api[0].clear());}
    }
}
