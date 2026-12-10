package com.ronpark.interview.test;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.os.Bundle;
import android.view.*;
import android.widget.TextView;
import com.ronpark.interview.InterviewTestLiveActivity;
import com.ronpark.interview.InterviewPortalPracticeActivity;
import org.json.*;
import java.lang.reflect.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import android.webkit.CookieManager;

/** Local in-memory UI fixtures. No valid launch code, login, audio capture, upload or paid call. */
public final class InterviewSyncInstrumentation extends Instrumentation {
    private Activity activity;
    private static int assertions;
    private boolean verifyAuthenticatedPractice;
    private boolean verifyAudio;
    private boolean verifyLive;private boolean verifyJob;private boolean verifyJobRecord,verifyExceptions;
    @Override public void onCreate(Bundle arguments){super.onCreate(arguments);verifyAuthenticatedPractice=arguments!=null&&"true".equals(arguments.getString("verifyPractice"));verifyAudio=arguments!=null&&"true".equals(arguments.getString("verifyAudio"));verifyLive=arguments!=null&&"true".equals(arguments.getString("verifyLive"));verifyJob=arguments!=null&&"true".equals(arguments.getString("verifyJob"));verifyJobRecord=arguments!=null&&"true".equals(arguments.getString("verifyJobRecord"));verifyExceptions=arguments!=null&&"true".equals(arguments.getString("verifyExceptions"));start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            if(verifyJobRecord){result.putString("stream",com.ronpark.interview.PausedTrialsReadback.job(this));finish(Activity.RESULT_OK,result);return;}
            if(verifyExceptions){result.putString("stream",com.ronpark.interview.PausedTrialsReadback.live(this));finish(Activity.RESULT_OK,result);return;}
            if(verifyJob){result.putString("stream",com.ronpark.interview.JobPracticeDeviceChecks.run(this));finish(Activity.RESULT_OK,result);return;}
            if(verifyLive){result.putString("stream",com.ronpark.interview.CompletedLiveDeviceChecks.run(this));finish(Activity.RESULT_OK,result);return;}
            if(verifyAuthenticatedPractice){verifyPractice(result);finish(Activity.RESULT_OK,result);return;}
            if(verifyAudio){result.putString("stream",InterviewParityChecks.audio(this));finish(Activity.RESULT_OK,result);return;}
            String pkg=getTargetContext().getPackageName();PackageManager pm=getTargetContext().getPackageManager();
            ActivityInfo regular=pm.getActivityInfo(new ComponentName(pkg,"com.ronpark.study.LauncherActivity"),PackageManager.MATCH_DISABLED_COMPONENTS);
            check(!regular.enabled,"Debug must use the synchronized portal launcher");
            check(pm.getPackageInfo(pkg,0).versionName.endsWith("-android-live-validation"),"Build must be identifiable as synchronized");
            Class<?> api=Class.forName("com.ronpark.interview.InterviewApi");
            onMain(()->{try{Constructor<?> ordinary=api.getDeclaredConstructor(),test=api.getDeclaredConstructor(boolean.class);ordinary.setAccessible(true);test.setAccessible(true);check(Boolean.FALSE.equals(get(ordinary.newInstance(),"testApp")),"Ordinary Android requests must not gain the test marker");check(Boolean.TRUE.equals(get(test.newInstance(true),"testApp")),"Explicit Debug API must carry the test marker");}catch(Exception e){throw new RuntimeException(e);}});

            activity=startActivitySync(new Intent(getTargetContext(),InterviewTestLiveActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            onMain(()->{
                try{
                    activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"speakerAutoStarted",true);set(activity,"screen","prep");set(activity,"ready",true);invoke(activity,"render");
                    String prep=text(activity.getWindow().getDecorView());check(prep.contains("면접 준비 · 1/3"),"Preparation must show iOS stage heading");check(!prep.contains("AI 분석 안내")&&!prep.contains("AI 분석에 동의")&&!prep.contains("내 면접 기록"),"Preparation keeps checks focused without top notices or consent controls");check(!prep.contains("고정 질문")&&!prep.contains("점검 생략"),"No QA bypass on shared random preparation");check(!prep.contains("$"),"Student preparation must hide costs");
                    set(activity,"screen","live");set(activity,"questionNo",2);set(activity,"question","Local fixture question");set(activity,"transcript","Local fixture answer");invoke(activity,"render");
                    String live=text(activity.getWindow().getDecorView());check(live.contains("AI 면접관")&&live.contains("답변 마치기"),"Camera-first live controls match iPhone");check(!live.contains("/ 10:00")&&!live.contains("진행 질문"),"No time limit or question counter in live UI");check(!live.contains("Local fixture question")&&!live.contains("Local fixture answer"),"Question and student captions must never enter the live view tree");
                    ((InterviewTestLiveActivity)activity).ended("","queue_full");String failed=text(activity.getWindow().getDecorView());check("prep".equals(get(activity,"screen")),"Startup failure must remain on preparation");check(failed.contains("잠시 후 다시 시도"),"Startup failure must explain the server reason");check(!failed.contains("INTERVIEW RECORD"),"No result may be invented before a session starts");
                    activity.finish();
                }catch(Exception e){throw new RuntimeException(e);}
            });
            waitForIdleSync();
            activity=startActivitySync(new Intent(getTargetContext(),InterviewPortalPracticeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            onMain(()->{
                try{
                    Class<?> sessions=Class.forName("com.ronpark.interview.InterviewPortalSession");Method create=sessions.getDeclaredMethod("create",String.class),take=sessions.getDeclaredMethod("take",String.class);create.setAccessible(true);take.setAccessible(true);
                    Object portal=take.invoke(null,create.invoke(null,"job"));set(activity,"portal",portal);set(activity,"mode","job");set(activity,"track","공채");
                    JSONArray bank=new JSONArray();for(int i=0;i<10;i++)bank.put(new JSONObject().put("id","fixture-"+i).put("prompt","Local fixture "+i).put("category","job").put("tracks",new JSONArray().put("공채")).put("fieldIds",new JSONArray().put(i<5?"criminal_law_investigation":"domestic_maritime_law")).put("regions",new JSONArray().put(i%2==0?"서해":"중부")));
                    invoke(activity,"render");String failure=text(activity.getWindow().getDecorView());check(failure.contains("문항 목록을 불러오지 못했습니다"),"Catalog failure must offer a retry");check(!failure.contains("선택 조건에 맞는 공개 승인 문항이 없습니다"),"A failed catalog request must never pretend to be an empty result");
                    set(activity,"catalogLoaded",true);set(activity,"bank",bank);set(activity,"fields",new JSONArray().put(new JSONObject().put("id","criminal_law_investigation").put("label","형사법·수사절차")));set(activity,"count",5);set(activity,"field","criminal_law_investigation");set(activity,"region","서해");invoke(activity,"refreshQuestions");invoke(activity,"render");
                    String prep=text(activity.getWindow().getDecorView());check(prep.contains("형사법·수사절차")&&prep.contains("기출 지역")&&prep.contains("서해"),"Practice filters must match iPhone");check(prep.contains("연습 문항 수")&&prep.contains("5문항"),"Practice must support configurable counts");check(((java.util.List<?>)get(activity,"questions")).size()==3,"Field and region must both restrict questions");activity.finish();
                }catch(Exception e){throw new RuntimeException(e);}
            });
            waitForIdleSync();InterviewParityChecks.screens(this);assertions+=com.ronpark.interview.ApprovedPlaybackDeviceChecks.run(this);result.putString("stream","PASS synchronized Android launcher, API scope, current preparation, ten-attempt policy, verified playback callbacks, startup failure and practice filters. No paid calls.\nPASS iPhone parity: anchored selections, microphone icon, intermediate review, completed/interrupted results and record cards.\n");result.putInt("passed",assertions);finish(Activity.RESULT_OK,result);
        }catch(Throwable error){if(activity!=null)runOnMainSync(()->activity.finish());result.putString("stream","FAIL "+error.toString()+"\n");finish(Activity.RESULT_CANCELED,result);}
    }
    private static void check(boolean condition,String message){assertions++;if(!condition)throw new AssertionError(message);}
    /** Read-only real-account check: returns only cookie presence and aggregate counts, never tokens or identities. */
    private void verifyPractice(Bundle result)throws Throwable{
        CountDownLatch completed=new CountDownLatch(1);Throwable[] failure=new Throwable[1];String[] summary=new String[1];
        onMain(()->{
            try{
                String origin="https://outing-auth-app.vercel.app";
                boolean rootCookie=hasSessionCookie(CookieManager.getInstance().getCookie(origin));
                boolean apiCookie=hasSessionCookie(CookieManager.getInstance().getCookie(origin+"/api/interview-prep"));
                check(apiCookie,"The logged-in API-scoped session cookie must exist");
                Class<?> sessions=Class.forName("com.ronpark.interview.InterviewPortalSession"),reply=Class.forName("com.ronpark.interview.InterviewApi$Reply");
                Method create=sessions.getDeclaredMethod("create",String.class),take=sessions.getDeclaredMethod("take",String.class),bootstrap=sessions.getDeclaredMethod("bootstrap",reply),close=sessions.getDeclaredMethod("close");
                create.setAccessible(true);take.setAccessible(true);bootstrap.setAccessible(true);close.setAccessible(true);Object portal=take.invoke(null,create.invoke(null,"job"));
                Object callback=Proxy.newProxyInstance(reply.getClassLoader(),new Class<?>[]{reply},(proxy,method,args)->{
                    if(!method.getName().equals("done"))return null;
                    try{
                        check(args[1]==null,"Authenticated catalog request failed: "+args[1]);JSONObject data=(JSONObject)args[0];JSONArray rows=data.getJSONArray("questions");String track=data.getString("track");int eligible=0;
                        for(int i=0;i<rows.length();i++){JSONObject row=rows.getJSONObject(i);JSONArray tracks=row.optJSONArray("tracks");if(!"job".equals(row.optString("category"))||tracks==null)continue;for(int j=0;j<tracks.length();j++)if(track.equals(tracks.optString(j))){eligible++;break;}}
                        check(rows.length()>0,"Real account must receive approved job questions");check(eligible>0,"Real account must retain eligible job questions");
                        Class<?> audioType=Class.forName("com.ronpark.interview.InterviewQuestionAudio");Constructor<?> audioConstructor=audioType.getDeclaredConstructor(Context.class);audioConstructor.setAccessible(true);Object audio=audioConstructor.newInstance(getTargetContext());Method createAudio=audioType.getDeclaredMethod("create",Context.class,String.class,String.class);createAudio.setAccessible(true);for(int i=0;i<rows.length();i++){JSONObject row=rows.getJSONObject(i);android.media.MediaPlayer clip=(android.media.MediaPlayer)createAudio.invoke(audio,getTargetContext(),row.getString("id"),row.getString("prompt"));check(clip!=null,"Every real approved question must retain its source-matched recording");clip.release();}
                        summary[0]="PASS authenticated practice_bootstrap; rootSessionCookie="+rootCookie+"; apiSessionCookie="+apiCookie+"; receivedQuestions="+rows.length()+"; eligibleQuestions="+eligible+". Read-only; no recording, submission or paid calls.\n";
                    }catch(Throwable error){failure[0]=error;}finally{close.invoke(portal);completed.countDown();}return null;
                });bootstrap.invoke(portal,callback);
            }catch(Throwable error){failure[0]=error;completed.countDown();}
        });
        if(!completed.await(40,TimeUnit.SECONDS))throw new AssertionError("Read-only catalog check timed out");if(failure[0]!=null)throw failure[0];
        String[] sessionId=new String[1];
        onMain(()->{try{Class<?> sessions=Class.forName("com.ronpark.interview.InterviewPortalSession");Method create=sessions.getDeclaredMethod("create",String.class);create.setAccessible(true);sessionId[0]=(String)create.invoke(null,"job");}catch(Exception error){throw new RuntimeException(error);}});
        activity=startActivitySync(new Intent(getTargetContext(),InterviewPortalPracticeActivity.class).putExtra("portalSession",sessionId[0]).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        boolean[] loaded=new boolean[1];long deadline=android.os.SystemClock.uptimeMillis()+40000;
        while(!loaded[0]&&android.os.SystemClock.uptimeMillis()<deadline){onMain(()->{try{loaded[0]=Boolean.TRUE.equals(get(activity,"catalogLoaded"));}catch(Exception error){throw new RuntimeException(error);}});if(!loaded[0])Thread.sleep(100);}
        onMain(()->{try{check(loaded[0],"Real authenticated practice screen must load its catalog");check(!((java.util.List<?>)get(activity,"questions")).isEmpty(),"Real practice screen must retain sampled questions");check(!text(activity.getWindow().getDecorView()).contains("선택 조건에 맞는 공개 승인 문항이 없습니다"),"Real populated screen must not show an empty catalog warning");activity.finish();}catch(Exception error){throw new RuntimeException(error);}});
        result.putString("stream",summary[0]+"PASS authenticated native practice preparation displays available questions.\n");result.putInt("passed",assertions);
    }
    private static boolean hasSessionCookie(String cookies){if(cookies==null)return false;for(String pair:cookies.split(";"))if(pair.trim().startsWith("ip_web_session="))return true;return false;}
    private void onMain(Runnable action)throws Throwable{Throwable[] failure=new Throwable[1];runOnMainSync(()->{try{action.run();}catch(Throwable error){failure[0]=error;}});if(failure[0]!=null)throw failure[0];}
    private static Field field(Object object,String name)throws Exception{Class<?> type=object.getClass();while(type!=null){try{Field field=type.getDeclaredField(name);field.setAccessible(true);return field;}catch(NoSuchFieldException absent){type=type.getSuperclass();}}throw new NoSuchFieldException(name);}
    private static Object get(Object object,String name)throws Exception{return field(object,name).get(object);}
    private static void set(Object object,String name,Object value)throws Exception{field(object,name).set(object,value);}
    private static void invoke(Object object,String name)throws Exception{Class<?> type=object.getClass();while(type!=null){try{Method method=type.getDeclaredMethod(name);method.setAccessible(true);method.invoke(object);return;}catch(NoSuchMethodException absent){type=type.getSuperclass();}}throw new NoSuchMethodException(name);}
    private static String text(View root){StringBuilder out=new StringBuilder();if(root instanceof TextView)out.append(((TextView)root).getText()).append('\n');if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++)out.append(text(group.getChildAt(i)));}return out.toString();}
}
