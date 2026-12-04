package com.ronpark.interview.test;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.media.*;
import android.view.*;
import android.widget.*;
import com.ronpark.interview.InterviewPortalPracticeActivity;
import com.ronpark.interview.InterviewTestLiveActivity;
import com.ronpark.interview.InterviewBetaPracticeActivity;
import org.json.*;
import java.io.*;
import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.*;

/** Real native views and existing packaged MP3s; no microphone, answer upload or paid provider. */
final class InterviewParityChecks {
    static void screens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewPortalPracticeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Object[] store=new Object[1];String[] savedId=new String[1];
        try{
            main(test,()->{
                try{
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"notice","");set(activity,"analysisReady",true);
                    Class<?> sessions=Class.forName("com.ronpark.interview.InterviewPortalSession");Method create=method(sessions,"create",String.class),take=method(sessions,"take",String.class);set(activity,"portal",take.invoke(null,create.invoke(null,"job")));set(activity,"mode","job");set(activity,"track","공채");set(activity,"catalogLoaded",true);
                    JSONArray bank=new JSONArray();for(int i=0;i<3;i++)bank.put(new JSONObject().put("id","fixture-"+i).put("prompt","화면 검증 질문 "+(i+1)).put("category","job").put("tracks",new JSONArray().put("공채")).put("fieldIds",new JSONArray().put("criminal_law_investigation")).put("regions",new JSONArray().put("서해")));
                    set(activity,"bank",bank);set(activity,"fields",new JSONArray().put(new JSONObject().put("id","criminal_law_investigation").put("label","형사법·수사절차")));invoke(activity,"refreshQuestions");invoke(activity,"render");
                }catch(Exception error){throw new RuntimeException(error);}
            });
            test.waitForIdleSync();capture(test,"practice-preparation");
            main(test,()->{View count=find(activity.getWindow().getDecorView(),"3문항  ▾");check(count!=null,"Count selector must exist");count.performClick();});test.waitForIdleSync();
            main(test,()->{try{PopupWindow menu=(PopupWindow)get(activity,"choices");check(menu.isShowing(),"Selector must be an anchored popup");check(text(menu.getContentView()).contains("20문항"),"All iPhone count choices must exist");}catch(Exception error){throw new RuntimeException(error);}});capture(test,"practice-count-menu");
            main(test,()->{
                try{
                    ((PopupWindow)get(activity,"choices")).dismiss();set(activity,"screen","live");set(activity,"number",1);set(activity,"counting",false);set(activity,"talking",false);set(activity,"recordingReady",true);invoke(activity,"render");ImageView icon=(ImageView)get(activity,"voiceIcon");check(icon.getDrawable()!=null&&"내 답변 음성".contentEquals(icon.getContentDescription()),"A real microphone image must be visible during the answer");
                }catch(Exception error){throw new RuntimeException(error);}
            });test.waitForIdleSync();capture(test,"practice-microphone");
            main(test,()->{
                try{
                    Context isolated=new ContextWrapper(test.getTargetContext()){@Override public File getNoBackupFilesDir(){File dir=new File(getCacheDir(),"parity-fixture");dir.mkdirs();return dir;}};
                    Class<?> type=Class.forName("com.ronpark.interview.InterviewLocalStore");Constructor<?> constructor=type.getDeclaredConstructor(Context.class,String.class);constructor.setAccessible(true);store[0]=constructor.newInstance(isolated,String.join("",Collections.nCopies(64,"0")));savedId[0]=(String)method(type,"create").invoke(store[0]);set(activity,"store",store[0]);set(activity,"run",savedId[0]);
                    JSONArray turns=new JSONArray();for(int i=1;i<=3;i++){JSONObject report=new JSONObject().put("assessment",new JSONArray().put(new JSONObject().put("status",new String[]{"O","partial","X"}[i-1]).put("label","핵심 항목").put("claim","확인하고 보고한다").put("reason","화면 검증 판정 근거").put("quote","확인했습니다")));turns.put(new JSONObject().put("number",i).put("question","화면 검증 질문 "+i).put("answer","내 답변 확인용 문장").put("referenceAnswer","전체 문항 완료 후 확인하는 예시답변").put("duration_ms",2000).put("complete",true).put("analysis_state","completed").put("report",report));}
                    JSONObject record=new JSONObject().put("id",savedId[0]).put("mode","job").put("track","공채").put("created_at",System.currentTimeMillis()).put("field_label","형사법·수사절차").put("region","서해").put("run",new JSONObject().put("turns",turns).put("expected_questions",3).put("state","interrupted"));set(activity,"record",record);set(activity,"turns",turns);set(activity,"screen","review");set(activity,"number",3);invoke(activity,"render");check(!text(activity.getWindow().getDecorView()).contains("예시답변"),"Per-question review must never reveal an example");check(!text(activity.getWindow().getDecorView()).contains("AI 연습 피드백")&&!text(activity.getWindow().getDecorView()).contains("분석 중")&&!text(activity.getWindow().getDecorView()).contains("답변 점검하기"),"Job review keeps only the saved recording and next-question controls");
                    set(activity,"screen","result");invoke(activity,"render");check(!text(activity.getWindow().getDecorView()).contains("전체 문항 완료 후 확인하는 예시답변"),"Interrupted results must not reveal examples");check(!text(activity.getWindow().getDecorView()).contains("판정 근거"),"Reference verdicts must remain hidden before completion");
                    record.getJSONObject("run").put("state","completed");invoke(activity,"render");String complete=text(activity.getWindow().getDecorView());check(complete.contains("예시답변"),"Completed results must offer the examples");check(!complete.contains("판정 근거")&&!complete.contains("AI 연습 피드백")&&!complete.contains("분석 중")&&!complete.contains("나의 답변"),"Job results offer recordings/examples without feedback, grades or transcript panels");View disclosure=findPrefix(activity.getWindow().getDecorView(),"예시답변");check(disclosure!=null,"Example disclosure must exist");disclosure.performClick();check(text(activity.getWindow().getDecorView()).contains("전체 문항 완료 후 확인하는 예시답변"),"Registered cached examples remain readable");check(turns.getJSONObject(0).getJSONObject("report").getJSONArray("assessment").length()==1,"Old assessment data is preserved in storage");
                    turns.getJSONObject(0).getJSONObject("report").put("analysis",new JSONObject().put("summary","인성 피드백 유지"));set(activity,"mode","personality");invoke(activity,"render");check(text(activity.getWindow().getDecorView()).contains("AI 연습 피드백"),"Personality feedback behavior remains intact");set(activity,"mode","job");invoke(activity,"render");findPrefix(activity.getWindow().getDecorView(),"예시답변").performClick();
                    method(type,"save",String.class,JSONObject.class).invoke(store[0],savedId[0],record);
                }catch(Exception error){throw new RuntimeException(error);}
            });test.waitForIdleSync();capture(test,"practice-completed-result");
            main(test,()->{try{set(activity,"screen","records");invoke(activity,"render");String records=text(activity.getWindow().getDecorView());check(records.contains("기록 보기")&&records.contains("질문 3개")&&records.contains("서해"),"Record cards must retain track, count, field and region");}catch(Exception error){throw new RuntimeException(error);}});test.waitForIdleSync();capture(test,"practice-records");
        }finally{
            main(test,()->{try{set(activity,"screen","prep");activity.finish();if(store[0]!=null&&savedId[0]!=null)method(store[0].getClass(),"delete",String.class).invoke(store[0],savedId[0]);}catch(Exception error){throw new RuntimeException(error);}});
        }
        jobRecordingScreens(test);
        liveScreens(test);
        resultScreens(test);
        preparationScreens(test);
        preparationSkipScreens(test);
        Activity catalog=test.startActivitySync(new Intent(test.getTargetContext(),InterviewBetaPracticeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try{main(test,()->{try{set(catalog,"loading",false);set(catalog,"page","catalog");for(String mode:new String[]{"job","personality"})for(String status:new String[]{"all","completed","incomplete"}){set(catalog,"mode",mode);set(catalog,"answerStatus",status);invoke(catalog,"render");String label=status.equals("completed")?"답변 완료":status.equals("incomplete")?"답변 미완료":"답변 전체";check(text(catalog.getWindow().getDecorView()).contains(label),"Both native practice modes retain answer-status filters");}}catch(Exception e){throw new RuntimeException(e);}});}finally{test.runOnMainSync(catalog::finish);}
    }
    private static void jobRecordingScreens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewBetaPracticeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));Object[] savedStore=new Object[1],legacyStore=new Object[1];String[] legacyId=new String[1];String id="00000000-0000-4000-8000-000000000099";
        try{
            main(test,()->{try{
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setTurnScreenOn(true);activity.setShowWhenLocked(true);}
                Context isolated=new ContextWrapper(test.getTargetContext()){@Override public File getNoBackupFilesDir(){File dir=new File(getCacheDir(),"job-recording-fixture");dir.mkdirs();return dir;}};
                Class<?> storeType=Class.forName("com.ronpark.interview.InterviewPracticeStore");Constructor<?> constructor=storeType.getDeclaredConstructor(Context.class,String.class);constructor.setAccessible(true);savedStore[0]=constructor.newInstance(isolated,"synthetic-job-fixture");set(activity,"store",savedStore[0]);set(activity,"account","synthetic-job-fixture");set(activity,"runId",id);set(activity,"mode","job");set(activity,"loading",false);set(activity,"foreground",false);set(activity,"notice","");
                Class<?> audioType=Class.forName("com.ronpark.interview.NativeQuestionAudio");Constructor<?> audioConstructor=audioType.getDeclaredConstructor(Context.class);audioConstructor.setAccessible(true);set(activity,"preparedAudio",audioConstructor.newInstance(isolated));
                JSONArray turns=new JSONArray().put(new JSONObject().put("number",1).put("questionId","fixture-job").put("question","합성 직무 연습 질문").put("answer","표시하지 않는 합성 전사").put("duration",2));JSONObject record=new JSONObject().put("runId",id).put("accountId","synthetic-job-fixture").put("mode","job").put("track","공채").put("recordedAt","2026-12-04T00:00:00Z").put("questionCount",1).put("finished",true).put("completed",true).put("turns",turns);method(storeType,"save",JSONObject.class).invoke(savedStore[0],record);set(activity,"current",record);
                JSONObject response=new JSONObject().put("ok",true).put("accountId","synthetic-job-fixture").put("runId",id).put("mode","job").put("state","ready").put("references",new JSONArray().put(new JSONObject().put("number",1).put("questionId","fixture-job").put("status","ready").put("referenceAnswer","등록된 합성 예시답변")));
                Class<?> legacyType=Class.forName("com.ronpark.interview.InterviewLocalStore");Constructor<?> legacyConstructor=legacyType.getDeclaredConstructor(Context.class,String.class);legacyConstructor.setAccessible(true);String scope=(String)method(storeType,"hash",byte[].class).invoke(null,"synthetic-job-fixture".getBytes(java.nio.charset.StandardCharsets.UTF_8));legacyStore[0]=legacyConstructor.newInstance(isolated,scope);legacyId[0]=(String)method(legacyType,"create").invoke(legacyStore[0]);method(legacyType,"save",String.class,JSONObject.class).invoke(legacyStore[0],legacyId[0],new JSONObject().put("id",legacyId[0]).put("mode","job").put("fieldLabel","구형기록을새형식으로표시하면안됨").put("field_label","기존 녹음 보존 확인").put("created_at",System.currentTimeMillis()).put("run",new JSONObject().put("turns",new JSONArray()).put("state","interrupted")));
                Class<?> references=Class.forName("com.ronpark.interview.InterviewPracticeReferences");set(activity,"references",method(references,"read",JSONObject.class,String.class,String.class,String.class,JSONArray.class).invoke(null,response,"synthetic-job-fixture",id,"job",turns));set(activity,"referencesRun",id);set(activity,"page","result");invoke(activity,"render");
                View root=activity.getWindow().getDecorView();String result=text(root);check(result.contains("내 답변 듣기")&&result.contains("예시답변 보기"),"Job results retain recording and registered-example controls");check(!result.contains("녹음 자막")&&!result.contains("자막 수정")&&!result.contains("피드백")&&!result.contains("분석"),"Job result has no transcript/edit/feedback/analysis panels");check(root.findViewWithTag("practice.playback.seek.1")!=null,"Recording seek bar remains available");root.findViewWithTag("practice.example.1").performClick();check(find(root,"등록된 합성 예시답변").getVisibility()==View.VISIBLE,"Example disclosure expands independently of AI analysis");
                set(activity,"page","records");invoke(activity,"render");check(text(activity.getWindow().getDecorView()).contains("기록 보기")&&text(activity.getWindow().getDecorView()).contains("이전 테스트 녹음 기록"),"New and legacy job recording entry points remain available");check(!text(activity.getWindow().getDecorView()).contains("구형기록을새형식으로표시하면안됨"),"Modern history skips legacy schema without deleting it");
                set(activity,"page","result");invoke(activity,"render");
            }catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"job-recording-example-only-v11");
            main(test,()->{try{set(activity,"page","home");invoke(activity,"render");String settings=text(activity.getWindow().getDecorView());check(settings.contains("내용 분야")&&settings.contains("기출 지역")&&settings.contains("연습 문항 수")&&settings.contains("연습 시작"),"Practice entry shows settings directly");check(!settings.contains("질문 골라 연습")&&!settings.contains("베타"),"No extra landing card or technical badge");check(activity.getWindow().getDecorView().findViewWithTag("practice.options")!=null,"History and question filters stay in the menu");}catch(Exception e){throw new RuntimeException(e);}});test.waitForIdleSync();captureView(test,activity,"job-direct-settings-v12");
            Activity legacy=test.startActivitySync(new Intent(test.getTargetContext(),InterviewPortalPracticeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));try{main(test,()->{try{set(legacy,"store",legacyStore[0]);set(legacy,"mode","job");set(legacy,"screen","records");invoke(legacy,"render");check(text(legacy.getWindow().getDecorView()).contains("기존 녹음 보존 확인"),"Legacy history remains readable beside modern records without a schema crash");}catch(Exception e){throw new RuntimeException(e);}});}finally{test.runOnMainSync(legacy::finish);}
        }finally{main(test,()->{try{activity.finish();if(savedStore[0]!=null)method(savedStore[0].getClass(),"delete",String.class).invoke(savedStore[0],id);if(legacyStore[0]!=null&&legacyId[0]!=null)method(legacyStore[0].getClass(),"delete",String.class).invoke(legacyStore[0],legacyId[0]);}catch(Exception e){throw new RuntimeException(e);}});}
    }
    private static void liveScreens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewTestLiveActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try{
            main(test,()->{try{activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"speakerAutoStarted",true);set(activity,"screen","connecting");set(activity,"question","검증용 비공개 질문");set(activity,"transcript","검증용 비공개 답변");invoke(activity,"render");check(text(activity.getWindow().getDecorView()).contains("면접이 곧 시작됩니다"),"Connection state matches iPhone");}catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"live-connecting-v8");
            main(test,()->{try{
                View camera=(View)get(activity,"cameraBox");check(camera.getWidth()>activity.getResources().getDisplayMetrics().widthPixels*.6f,"Own camera occupies most available width");check(Math.abs(camera.getHeight()-camera.getWidth()*4f/3)<3,"Camera uses the iPhone 3:4 portrait ratio");
                event(activity,new JSONObject().put("type","interview.playback_state").put("playing",true).put("kind","question"));String live=text(activity.getWindow().getDecorView());check("live".equals(get(activity,"screen")),"First real playback opens live screen");check(!live.contains("검증용 비공개 질문")&&!live.contains("검증용 비공개 답변"),"Question and answer never enter the live widget tree");check(!live.contains("진행 질문")&&!live.contains("10:00"),"Live screen hides question counters and answer limits");check(!find(activity.getWindow().getDecorView(),"답변 마치기").isEnabled(),"Answer completion stays disabled during question playback");
            }catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"live-question-v8");
            main(test,()->{try{event(activity,new JSONObject().put("type","interview.playback_state").put("playing",false).put("kind","question"));event(activity,new JSONObject().put("type","interview.answer_state").put("phase","countdown").put("remainingSeconds",2));check(visibleText(activity.getWindow().getDecorView()).contains("다음 질문까지 2초"),"Actual answer countdown is visible: "+visibleText(activity.getWindow().getDecorView())+" rootVisibility="+activity.getWindow().getDecorView().getVisibility());}catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"live-countdown-v8");
            main(test,()->{try{event(activity,new JSONObject().put("type","interview.answer_state").put("phase","speaking"));String resumed=visibleText(activity.getWindow().getDecorView());check(!resumed.contains("다음 질문까지")&&resumed.contains("편안하게 답변해주세요."),"Resumed speech cancels countdown");event(activity,new JSONObject().put("type","interview.answer_state").put("phase","processing"));check(!findPrefix(activity.getWindow().getDecorView(),"답변 확인 중").isEnabled(),"Repeated answer completion is blocked while processing");event(activity,new JSONObject().put("type","interview.playback_state").put("playing",true).put("kind","closing"));check("closing".equals(get(activity,"screen"))&&!find(activity.getWindow().getDecorView(),"저장 중…").isEnabled(),"Closing waits with disabled controls");}catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"live-closing-v8");
        }finally{test.runOnMainSync(activity::finish);}
    }
    private static void event(Activity host,JSONObject value)throws Exception{method(host.getClass(),"applyLiveEvent",JSONObject.class).invoke(host,value);}
    private static void resultScreens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewTestLiveActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try{
            main(test,()->{try{
                activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"speakerAutoStarted",true);set(activity,"fixtureScreens",true);set(activity,"runId","00000000-0000-4000-8000-000000000088");set(activity,"screen","result");
                JSONObject evidence=new JSONObject().put("turnId","1").put("quote","합성 답변 근거").put("feedback","합성 개선 제안");JSONObject analysis=new JSONObject().put("summary","합성 면접 종합 요약").put("strengths",new JSONArray().put(evidence));
                JSONObject group=new JSONObject().put("turnIds",new JSONArray().put("1").put("2")).put("assessment",new JSONArray().put(new JSONObject().put("status","partial").put("label","확인 절차").put("quote","합성 답변 근거").put("reason","합성 판정 이유"))).put("transcript","합성 직무 녹음 자막");
                JSONObject turn=new JSONObject().put("question","원본 질문").put("heardQuestion","네, 감사합니다. 실제 재생 질문입니다.").put("answer","합성 비공개 답변 자막").put("audioStartBytes",48000).put("audioEndBytes",240000);
                JSONObject record=new JSONObject().put("analysisEnabled",true).put("run",new JSONObject().put("id",get(activity,"runId")).put("turns",new JSONArray().put(turn).put(new JSONObject().put("kind","followup").put("question","합성 꼬리질문").put("answer","합성 꼬리답변")))).put("recordings",new JSONObject()).put("processing",new JSONObject().put("state","completed").put("report",new JSONObject().put("analysis",analysis).put("jobFeedback",new JSONArray().put(group))));
                set(activity,"record",record);invoke(activity,"render");String defaults=text(activity.getWindow().getDecorView());check(defaults.contains("면접 피드백")&&defaults.contains("합성 면접 종합 요약")&&defaults.contains("실제 재생 질문입니다."),"Feedback title, summary and heard question match iPhone");check(!defaults.contains("합성 비공개 답변 자막")&&!defaults.contains("합성 개선 제안"),"Transcripts and detailed feedback start collapsed");View seek=activity.getWindow().getDecorView().findViewWithTag("interview.playback.seek.0");check(seek!=null&&!seek.isEnabled(),"Per-answer seek stays disabled before audio preparation");
            }catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"feedback-collapsed-v8");
            main(test,()->{try{
                View root=activity.getWindow().getDecorView();View transcript=find(root,"본인 녹음 자막");((View)transcript.getParent()).performClick();check(visibleText(root).contains("합성 비공개 답변 자막"),"Only explicit disclosure shows the transcript");((View)transcript.getParent()).performClick();check(!visibleText(root).contains("합성 비공개 답변 자막"),"Transcript collapses again");View feedback=find(root,"AI 면접 피드백");((View)feedback.getParent()).performClick();String expanded=visibleText(root);check(expanded.contains("합성 개선 제안")&&expanded.contains("확인 절차 · 보완 필요")&&expanded.contains("내 답변에서"),"Expanded feedback includes evidence and grouped job assessment");
                Object result=get(activity,"resultView");View originalPlayer=root.findViewWithTag("interview.playback.toggle.0");invoke(result,"refreshFeedback");check(originalPlayer==root.findViewWithTag("interview.playback.toggle.0"),"Feedback polling preserves answer-player instances");invoke(activity,"stopPlayback");java.util.Set<?> players=(java.util.Set<?>)get(activity,"answerPlayers");check(players.size()==1&&!((Boolean)get(players.iterator().next(),"closed")),"Video playback and background cleanup keep visible answer controls reusable");
            }catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"feedback-expanded-v8");
            main(test,()->{try{
                set(activity,"screen","records");invoke(activity,"render");Object list=get(activity,"recordsView");set(list,"server",new JSONArray().put(new JSONObject().put("id","00000000-0000-4000-8000-000000000088").put("created_at","2026-12-04T00:12:00Z").put("state","completed")).put(new JSONObject().put("id","00000000-0000-4000-8000-000000000089").put("created_at","2026-12-03T00:12:00Z").put("state","interrupted")));set(list,"more",true);invoke(list,"renderRows");String rows=visibleText(activity.getWindow().getDecorView());check(rows.contains("2026.12.04 09:12")&&rows.contains("실전 모의면접 · 면접 완료")&&rows.contains("실전 모의면접 · 중간 종료")&&rows.contains("다음 기록"),"Record dates, statuses and pagination match iPhone");check(rows.indexOf("2026.12.04")<rows.indexOf("2026.12.03"),"Records display newest first");
            }catch(Exception e){throw new RuntimeException(e);}});
            test.waitForIdleSync();captureView(test,activity,"records-v8");
        }finally{test.runOnMainSync(activity::finish);}
    }

    private static void preparationSkipScreens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewTestLiveActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try{main(test,()->{try{
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"speakerAutoStarted",true);set(activity,"screen","prep");set(activity,"ready",true);set(activity,"remainingTotal",6);invoke(activity,"render");check(activity.getWindow().getDecorView().findViewWithTag("interview.test.skip-preparation")==null,"Test marker without server-issued capability cannot expose bypass");
            set(activity,"testSkipAuthorized",true);invoke(activity,"render");View choice=activity.getWindow().getDecorView().findViewWithTag("interview.test.skip-preparation");check(choice!=null,"Server-authorized Debug account has explicit skip choice");choice.performClick();String skipped=text(activity.getWindow().getDecorView());check(skipped.contains("테스트 면접 시작")&&!skipped.contains("면접 준비 ·")&&!skipped.contains("상반신을 테두리에"),"Explicit skip omits staged checks without starting a run");check(get(activity,"call")==null,"Selecting skip never starts or debits a session");
            int generation=(Integer)get(activity,"testSkipGeneration");set(activity,"testSkipStarting",true);invoke(activity,"cancelTestSkipStart");method(activity.getClass(),"awaitTestSkipCamera",int.class,long.class).invoke(activity,generation,android.os.SystemClock.elapsedRealtime()+1000);check(get(activity,"call")==null&&!((Boolean)get(activity,"testSkipStarting")),"Late camera-ready callback after cancellation cannot start a session");
        }catch(Exception e){throw new RuntimeException(e);}});test.waitForIdleSync();captureView(test,activity,"qa-preparation-skipped-v13");
            main(test,()->{try{set(activity,"testSkipAuthorized",false);invoke(activity,"render");check(activity.getWindow().getDecorView().findViewWithTag("interview.test.skip-start")==null,"Revoked capability immediately removes skipped-start UI");}catch(Exception e){throw new RuntimeException(e);}});
        }finally{main(test,()->{try{String key=(String)method(activity.getClass(),"testSkipPreferenceKey").invoke(activity);activity.getSharedPreferences("interview-qa-preparation",Context.MODE_PRIVATE).edit().remove(key).apply();activity.finish();}catch(Exception e){throw new RuntimeException(e);}});}
    }
    private static void preparationScreens(Instrumentation test)throws Throwable{
        Activity activity=test.startActivitySync(new Intent(test.getTargetContext(),InterviewTestLiveActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try{
            main(test,()->{try{activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(android.os.Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}set(activity,"speakerAutoStarted",true);set(activity,"screen","prep");set(activity,"ready",true);set(activity,"remainingTotal",7);set(activity,"notice","스피커, 마이크, 카메라를 차례로 확인해주세요.");set(activity,"speakerPlayed",true);invoke(activity,"render");}catch(Exception e){throw new RuntimeException(e);}});test.waitForIdleSync();captureView(test,activity,"prep-speaker-parity-v6");
            main(test,()->{try{set(activity,"preparationStage",1);set(activity,"micDetected",true);set(activity,"preparationMicLevel",35);invoke(activity,"render");}catch(Exception e){throw new RuntimeException(e);}});test.waitForIdleSync();captureView(test,activity,"prep-microphone-parity-v6");
            main(test,()->{try{set(activity,"preparationStage",2);set(activity,"micConfirmed",true);invoke(activity,"render");}catch(Exception e){throw new RuntimeException(e);}});test.waitForIdleSync();captureView(test,activity,"prep-camera-parity-v6");
        }finally{test.runOnMainSync(activity::finish);}
    }
    private static void captureView(Instrumentation test,Activity activity,String name)throws Exception{
        test.waitForIdleSync();android.os.SystemClock.sleep(400);test.waitForIdleSync();final Bitmap[] bitmap=new Bitmap[1];test.runOnMainSync(()->{View view=activity.getWindow().getDecorView();bitmap[0]=Bitmap.createBitmap(view.getWidth(),view.getHeight(),Bitmap.Config.ARGB_8888);view.draw(new android.graphics.Canvas(bitmap[0]));});
        try(FileOutputStream out=new FileOutputStream(new File(test.getTargetContext().getCacheDir(),"parity-"+name+".png"))){bitmap[0].compress(Bitmap.CompressFormat.PNG,100,out);}finally{bitmap[0].recycle();}
    }
    static String audio(Instrumentation test)throws Throwable{
        JSONObject manifest;try(InputStream in=test.getTargetContext().getAssets().open("interview-test-question-audio.json")){manifest=new JSONObject(new String(read(in),java.nio.charset.StandardCharsets.UTF_8));}
        JSONArray rows=manifest.getJSONArray("questions");check(rows.length()==6,"All six current practice recordings must be packaged");
        AudioManager manager=(AudioManager)test.getTargetContext().getSystemService(Context.AUDIO_SERVICE);int volume=manager.getStreamVolume(AudioManager.STREAM_MUSIC);check(volume>0&&!manager.isStreamMute(AudioManager.STREAM_MUSIC),"Media volume must be audible for playback verification");
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);CountDownLatch completed=new CountDownLatch(1);Throwable[] failure=new Throwable[1];boolean[] advanced=new boolean[1],ended=new boolean[1];long[] began=new long[1];
            main(test,()->{
                try{
                    Class<?> type=Class.forName("com.ronpark.interview.InterviewQuestionAudio");Constructor<?> constructor=type.getDeclaredConstructor(Context.class);constructor.setAccessible(true);Object audio=constructor.newInstance(test.getTargetContext());Method create=method(type,"create",Context.class,String.class,String.class);
                    check(create.invoke(audio,test.getTargetContext(),row.getString("id"),"changed source prompt")==null,"A changed source question must not use an old recording");
                    MediaPlayer player=(MediaPlayer)create.invoke(audio,test.getTargetContext(),row.getString("id"),row.getString("prompt"));check(player!=null&&player.getDuration()>500,"Approved recording must decode in the installed APK");
                    player.setOnCompletionListener(p->{ended[0]=true;try{check(advanced[0]&&android.os.SystemClock.elapsedRealtime()-began[0]>400,"Playback position must advance through the question: "+row.optString("id"));}catch(Throwable error){failure[0]=error;}finally{p.release();completed.countDown();}});player.setOnErrorListener((p,a,b)->{ended[0]=true;failure[0]=new AssertionError("Question playback failed: "+a+"/"+b);p.release();completed.countDown();return true;});began[0]=android.os.SystemClock.elapsedRealtime();player.start();android.os.Handler handler=new android.os.Handler(android.os.Looper.getMainLooper());Runnable progress=new Runnable(){public void run(){if(ended[0])return;try{advanced[0]|=player.getCurrentPosition()>100;}catch(Exception ignored){}handler.postDelayed(this,100);}};handler.postDelayed(progress,100);
                }catch(Throwable error){failure[0]=error;completed.countDown();}
            });
            if(!completed.await(15,TimeUnit.SECONDS))throw new AssertionError("Question playback timed out");if(failure[0]!=null)throw failure[0];
        }
        return "PASS existing packaged question audio: "+rows.length()+" clips decoded, playback positions advanced and completed; mediaVolume="+volume+". No microphone, recordings or paid calls.\n";
    }
    private static byte[] read(InputStream in)throws IOException{ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] buffer=new byte[4096];int n;while((n=in.read(buffer))!=-1)bytes.write(buffer,0,n);return bytes.toByteArray();}
    private static void capture(Instrumentation test,String name)throws Exception{android.os.SystemClock.sleep(500);Bitmap bitmap=test.getUiAutomation().takeScreenshot();if(bitmap==null)return;try(FileOutputStream out=new FileOutputStream(new File(test.getTargetContext().getCacheDir(),"parity-"+name+".png"))){bitmap.compress(Bitmap.CompressFormat.PNG,100,out);}finally{bitmap.recycle();}}
    private static void check(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    private static void main(Instrumentation test,Runnable action)throws Throwable{Throwable[] failure=new Throwable[1];test.runOnMainSync(()->{try{action.run();}catch(Throwable error){failure[0]=error;}});if(failure[0]!=null)throw failure[0];}
    private static Field field(Object object,String name)throws Exception{Class<?> type=object.getClass();while(type!=null){try{Field field=type.getDeclaredField(name);field.setAccessible(true);return field;}catch(NoSuchFieldException absent){type=type.getSuperclass();}}throw new NoSuchFieldException(name);}
    private static Object get(Object object,String name)throws Exception{return field(object,name).get(object);}
    private static void set(Object object,String name,Object value)throws Exception{field(object,name).set(object,value);}
    private static Method method(Class<?> type,String name,Class<?>...args)throws Exception{while(type!=null){try{Method method=type.getDeclaredMethod(name,args);method.setAccessible(true);return method;}catch(NoSuchMethodException absent){type=type.getSuperclass();}}throw new NoSuchMethodException(name);}
    private static void invoke(Object object,String name)throws Exception{method(object.getClass(),name).invoke(object);}
    private static View find(View root,String value){if(root instanceof TextView&&value.contentEquals(((TextView)root).getText()))return root;if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++){View result=find(group.getChildAt(i),value);if(result!=null)return result;}}return null;}
    private static View findPrefix(View root,String value){if(root instanceof TextView&&((TextView)root).getText().toString().startsWith(value))return root;if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++){View result=findPrefix(group.getChildAt(i),value);if(result!=null)return result;}}return null;}
    private static String text(View root){StringBuilder result=new StringBuilder();if(root instanceof TextView)result.append(((TextView)root).getText()).append('\n');if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++)result.append(text(group.getChildAt(i)));}return result.toString();}
    private static String visibleText(View root){if(root.getVisibility()!=View.VISIBLE)return "";StringBuilder result=new StringBuilder();if(root instanceof TextView)result.append(((TextView)root).getText()).append('\n');if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++)result.append(visibleText(group.getChildAt(i)));}return result.toString();}
}
