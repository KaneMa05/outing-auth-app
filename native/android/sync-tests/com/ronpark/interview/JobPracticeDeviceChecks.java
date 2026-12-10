package com.ronpark.interview;

import android.app.Instrumentation;
import android.webkit.CookieManager;
import org.json.*;

/** Existing account catalog/auth only; no recording, upload, feedback, quota debit or student media. */
public final class JobPracticeDeviceChecks {
    public static String run(Instrumentation test)throws Exception {
        String[] cookie=new String[1];boolean[] blocked={false};
        test.runOnMainSync(()->{cookie[0]=CookieManager.getInstance().getCookie(InterviewApi.ORIGIN+"/api/interview-native-practice");InterviewPortalSession session=InterviewPortalSession.take(InterviewPortalSession.create("job"));int[] rejected={0};for(String action:new String[]{"status","submit","feedback"})session.analysis(action,new JSONObject(),(data,error)->{if("job_feedback_moved".equals(error))rejected[0]++;});blocked[0]=rejected[0]==3;session.close();});
        if(!blocked[0])throw new AssertionError("Legacy job session must block all AI status/submission/feedback requests");
        if(cookie[0]==null||cookie[0].isEmpty())throw new AssertionError("Existing test login required");
        java.net.HttpURLConnection request=(java.net.HttpURLConnection)new java.net.URL(InterviewApi.ORIGIN+"/api/interview-native-practice").openConnection();request.setRequestMethod("POST");request.setConnectTimeout(15000);request.setReadTimeout(30000);request.setInstanceFollowRedirects(false);request.setDoOutput(true);request.setRequestProperty("Content-Type","application/json");request.setRequestProperty("Origin",InterviewApi.ORIGIN);request.setRequestProperty("Cookie",cookie[0]);cookie[0]="";
        String code;try{try(java.io.OutputStream out=request.getOutputStream()){out.write("{\"action\":\"launch\",\"mode\":\"job\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8));}if(request.getResponseCode()!=200)throw new AssertionError("Job practice launch unavailable");java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();try(java.io.InputStream in=request.getInputStream()){byte[] block=new byte[4096];int n;while((n=in.read(block))!=-1)bytes.write(block,0,n);}JSONObject data=new JSONObject(new String(bytes.toByteArray(),java.nio.charset.StandardCharsets.UTF_8));if(!data.optBoolean("ok")||!InterviewTestPolicy.code(data.optString("code")))throw new AssertionError("Invalid practice capability");code=data.getString("code");}finally{request.disconnect();}
        InterviewPracticeApi api=new InterviewPracticeApi("job");try{JSONObject identity=api.exchange(code),catalog=api.bootstrap("job");if(!identity.optString("accountId").equals(catalog.optString("accountId"))||!"job".equals(catalog.optString("mode")))throw new AssertionError("Practice scope mismatch");JSONArray rows=catalog.getJSONArray("questions");if(rows.length()==0)throw new AssertionError("Approved job catalog must remain available");String uri=new android.net.Uri.Builder().scheme("ronpark-study").authority("interview").path("/practice").appendQueryParameter("mode","job").appendQueryParameter("code",code).build().toString();if(!NativePracticePolicy.launch(uri))throw new AssertionError("Native job URI rejected");return "PASS job recording-only route: authenticated mode/account-scoped native launch/exchange/bootstrap; questions="+rows.length()+"; legacy AI status/submit/feedback blocked. No audio captured/uploaded, no AI work or live interview started.\n";}finally{api.close();}
    }
}
