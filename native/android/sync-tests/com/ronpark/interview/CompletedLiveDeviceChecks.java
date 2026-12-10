package com.ronpark.interview;

import android.app.*;
import android.content.Intent;
import android.webkit.CookieManager;
import java.util.concurrent.*;
import org.json.*;

/** Existing authenticated account only. Reads quota/list/get; never starts a run or requests AI work. */
public final class CompletedLiveDeviceChecks {
    interface Operation {void send(InterviewApi.Reply reply);}
    static JSONObject receive(Instrumentation test,Operation request)throws Exception{
        CountDownLatch done=new CountDownLatch(1);JSONObject[] result=new JSONObject[1];String[] failure=new String[1];
        test.runOnMainSync(()->request.send((data,error)->{result[0]=data;failure[0]=error;done.countDown();}));
        if(!done.await(45,TimeUnit.SECONDS))throw new AssertionError("Existing-record lookup timed out");if(failure[0]!=null)throw new AssertionError("Existing-record lookup failed: "+failure[0]);return result[0];
    }
    public static String run(Instrumentation test)throws Exception{
        String[] cookie=new String[1];InterviewApi[] api=new InterviewApi[1];test.runOnMainSync(()->{cookie[0]=CookieManager.getInstance().getCookie(InterviewApi.ORIGIN+"/api/interview-native");api[0]=new InterviewApi(true);});
        if(cookie[0]==null||cookie[0].isEmpty())throw new AssertionError("Test account must remain logged in");
        InterviewActivity host=null;
        try{
            java.net.HttpURLConnection launch=(java.net.HttpURLConnection)new java.net.URL(InterviewApi.ORIGIN+"/api/interview-native").openConnection();launch.setRequestMethod("POST");launch.setConnectTimeout(15000);launch.setReadTimeout(30000);launch.setInstanceFollowRedirects(false);launch.setRequestProperty("Origin",InterviewApi.ORIGIN);launch.setRequestProperty("X-Interview-Test-App","1");launch.setRequestProperty("Cookie",cookie[0]);launch.setRequestProperty("Content-Type","application/json");launch.setDoOutput(true);cookie[0]="";
            String code;try{try(java.io.OutputStream out=launch.getOutputStream()){out.write("{\"action\":\"launch\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8));}if(launch.getResponseCode()!=200)throw new AssertionError("Logged-in launch exchange unavailable");java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();try(java.io.InputStream in=launch.getInputStream()){byte[] block=new byte[4096];int n;while((n=in.read(block))!=-1)bytes.write(block,0,n);}JSONObject data=new JSONObject(new String(bytes.toByteArray(),java.nio.charset.StandardCharsets.UTF_8));if(!data.optBoolean("ok"))throw new AssertionError("Logged-in launch exchange unavailable");code=data.getString("code");}finally{launch.disconnect();}
            host=(InterviewActivity)test.startActivitySync(new Intent(test.getTargetContext(),InterviewTestLiveActivity.class).putExtra("launchCode",code).putExtra("recordsOnly",true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));final InterviewActivity screen=host;
            boolean[] recordsReady={false};long deadline=android.os.SystemClock.elapsedRealtime()+40000;
            while(!recordsReady[0]&&android.os.SystemClock.elapsedRealtime()<deadline){test.runOnMainSync(()->recordsReady[0]=screen.screen.equals("records")&&screen.recordsView!=null&&screen.recordsView.state.getVisibility()==android.view.View.GONE);if(!recordsReady[0])Thread.sleep(100);}
            if(!recordsReady[0])throw new AssertionError("Authenticated records-only entry must load without preparation or interview start");test.runOnMainSync(()->{api[0].clear();api[0]=screen.api;});
            JSONObject quota=receive(test,reply->api[0].command("quota",new JSONObject(),reply));
            JSONObject list=receive(test,reply->api[0].command("list",InterviewApi.json("page",0),reply));JSONArray rows=list.optJSONArray("runs");if(rows==null||rows.length()==0)throw new AssertionError("Completed interview must appear in owned history");
            String id=rows.getJSONObject(0).getString("id");InterviewApprovedAudio.uuid(id);
            JSONObject record=receive(test,reply->api[0].command("get",InterviewApi.json("runId",id),reply));JSONObject run=record.getJSONObject("run");JSONArray turns=run.getJSONArray("turns");int answered=0;for(int i=0;i<turns.length();i++)if(!turns.getJSONObject(i).optString("answer").trim().isEmpty())answered++;
            boolean stored=run.optString("state").equals("completed")&&run.optString("recording_state").equals("ready")&&record.optJSONObject("recordings")!=null;
            boolean feedback=new InterviewPresentation.Status(record.optJSONObject("processing")).complete();
            if(!stored||!feedback||answered!=12||turns.length()!=12)throw new AssertionError("Latest completed interview metadata differs: saved="+stored+" feedback="+feedback+" turns="+turns.length()+" nonempty="+answered);
            boolean movie=InterviewLocalVideo.file(test.getTargetContext(),api[0].accountId,id).isFile();
            test.runOnMainSync(()->{screen.runId=id;screen.record=record;screen.notice="";screen.screen="result";screen.render();if(screen.answerPlayers.size()!=12)throw new AssertionError("All saved answers must have native playback controls");});
            int remaining=quota.optInt("remainingTotal",-1),limit=quota.optInt("totalLimit",-1);if(remaining!=6||limit!=10)throw new AssertionError("Expected approved one-attempt debit: remaining="+remaining+" total="+limit);
            return "PASS authenticated records-only entry and existing-account history/get: completed=true recordingReady=true savedTurns=12 nonemptyAnswers=12 feedbackCompleted=true localMovie="+movie+" nativeAnswerPlayers=12 remainingTotal="+remaining+" totalLimit="+limit+". No new interview, media download or AI request.\n";
        }finally{if(host!=null){final InterviewActivity closing=host;test.runOnMainSync(closing::finish);}test.runOnMainSync(()->api[0].clear());}
    }
}
