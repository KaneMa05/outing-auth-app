package com.ronpark.interview;

import android.Manifest;
import android.app.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.util.*;
import java.io.File;

/** Actual Android Views: no WebView, JavaScript renderer, or embedded HTML. */
public class InterviewActivity extends Activity implements NativeInterviewCall.Listener {
    final int ink=Color.rgb(21,44,67),teal=Color.rgb(8,125,114),sub=Color.rgb(101,119,138),paper=Color.rgb(246,248,250);
    final Handler ui=new Handler(Looper.getMainLooper());final InterviewCamera camera=new InterviewCamera();
    InterviewApi api;NativeInterviewCall call;LinearLayout column;FrameLayout cameraBox;TextView status,questionView,questionCounter,transcriptView,timerView;Button answerButton,muteButton;ProgressBar meter;
    String screen="auth",question="",transcript="",spoken="",runId="",notice="연결 상태를 확인하고 있습니다.";boolean demo=false,destroyed=false,cameraOn=false,muted=false,answering=false,ready=false,captions=true;int questionNo=0,recordPage=0;long startedAt;
    volatile AudioRecord micCheck;volatile double micNoiseDb=InterviewMicLevel.DEFAULT_NOISE_DB;MediaPlayer playback;JSONObject record;JSONArray demoTurns=new JSONArray();
    TextToSpeech questionSpeech;boolean speechReady=false;MediaPlayer questionAudio;InterviewQuestionAudio questionFiles;
    InterviewLiveView liveView;InterviewResultView resultView;InterviewRecordsView recordsView;
    final Set<InterviewAnswerPlayer> answerPlayers=new HashSet<>();final Map<String,Boolean> feedbackExpanded=new HashMap<>();final Map<String,String> feedbackRetryKeys=new HashMap<>();
    android.app.Dialog localVideoDialog;VideoView localVideoPlayer;boolean fixtureScreens,firstQuestionStarted;
    String answerPhase="listening",deliveryFailureNotice="";int answerSilenceRemaining,answerSilenceTotal=2;
    InterviewPreparationView preparationView;InterviewPreparationFraming preparationFraming;
    boolean testSkipAuthorized,testSkipSelected,testSkipStarting,testSkipPermissionPending;int testSkipGeneration;
    AlertDialog analysisConsentDialog;int analysisConsentGeneration;
    final InterviewPreparationPolicy framingPolicy=new InterviewPreparationPolicy();
    boolean speakerPlaying,speakerPlayed,speakerAutoStarted,micCalibrating,countdownSuppressed;int preparationMicLevel,preparationCountdown=-1,preparationGeneration;long preparationCountingSince;
    final InterviewRecordingPlayback recordingPlayback=new InterviewRecordingPlayback();
    volatile InterviewLocalVideo localVideo;
    int preparationStage=0;boolean micDetected=false,micConfirmed=false,analysisLoading=false;int requestGeneration=0;Integer remainingTotal;String pendingFeedback="";final Set<String> feedbackRequested=new HashSet<>();
    final InterviewVoiceLevel voiceLevel=new InterviewVoiceLevel();
    final InterviewNoiseControl micNoiseControl=new InterviewNoiseControl();
    final Set<InterviewLiveCaptions> finishingCaptions=new HashSet<>();
    InterviewLocalStore localStore;InterviewFreeApi freeApi;String practiceMode="ai",selectedTrack="";int availableQuestions;long localCreated;boolean localSaved,customPracticeQuestions,freeReady,freeConsent;
    void loadPracticeQuestions(){
        if(questionFiles==null)questionFiles=new InterviewQuestionAudio(this);
        availableQuestions=questionFiles.eligible(practiceMode,selectedTrack).size();
        sample=questionFiles.sample(practiceMode,selectedTrack,3);ready=sample.length>0;
    }
    void chooseTrack(){
        if(!demo||!screen.equals("prep"))return;
        new AlertDialog.Builder(this).setTitle("직렬 선택").setItems(InterviewQuestionPolicy.TRACKS,(dialog,index)->{
            selectedTrack=InterviewQuestionPolicy.TRACKS[index];getSharedPreferences("interview-preview",MODE_PRIVATE).edit().putString("track",selectedTrack).apply();
            loadPracticeQuestions();notice=ready?"선택한 직렬의 음성 질문으로 연습합니다.":"해당 직렬에 음성이 준비된 질문이 없습니다.";render();
        }).show();
    }
    void advancePractice(){
        if(questionNo==sample.length){end();return;}
        question=sample[questionNo++];spoken=question;transcript="";answering=false;render();speakQuestion();
    }
    void analyzePractice(){
        queuePracticeAnswer();advancePractice();
    }
    void queuePracticeAnswer(){
        final InterviewLiveCaptions captions=liveCaptions;liveCaptions=null;
        stopQuestionAudio();
        for(int i=0;i<demoTurns.length();i++)if(demoTurns.optJSONObject(i).optInt("number")==questionNo){if(captions!=null)captions.close();return;}
        captureLocalAnswer();saveLocal(false);
        final String currentRun=runId;final int currentNo=questionNo;
        final File audio=localAudio();final String prompt=question,mode=practiceMode,interim=transcript;
        final boolean analyze=freeReady&&freeConsent&&audio.exists()&&audio.length()>44;
        for(int i=0;i<demoTurns.length();i++)if(demoTurns.optJSONObject(i).optInt("number")==currentNo)try{demoTurns.optJSONObject(i).put("analysis_pending",analyze);}catch(Exception ignored){}
        saveLocal(false);
        InterviewLiveCaptions.FinalReply completed=(text,confirmed)->{
            if(captions!=null)finishingCaptions.remove(captions);
            try{
                JSONObject saved=localStore.load(currentRun);JSONArray turns=saved.getJSONObject("run").getJSONArray("turns");
                for(int i=0;i<turns.length();i++){JSONObject turn=turns.optJSONObject(i);if(turn.optInt("number")==currentNo){turn.put("answer",text);turn.put("caption_final",confirmed);}}
                localStore.save(currentRun,saved);refreshPracticeRecord(currentRun,saved);
            }catch(Exception ignored){}
            // An unfinished live transcript is re-read from the existing WAV in the analysis call.
            if(analyze&&!destroyed)analyzePracticeRecording(currentRun,currentNo,audio,prompt,mode,confirmed?text:"");
        };
        if(captions!=null){finishingCaptions.add(captions);captions.finish(completed);}else completed.done(interim,false);
    }
    void refreshPracticeRecord(String id,JSONObject saved)throws JSONException{
        if(destroyed||!runId.equals(id))return;
        demoTurns=saved.getJSONObject("run").getJSONArray("turns");record=saved;
        if(screen.equals("result")&&playback==null)render();
    }
    void analyzePracticeRecording(String currentRun,int currentNo,File audio,String prompt,String mode,String confirmedTranscript){
        freeApi.analyze(audio,prompt,mode,confirmedTranscript,(data,error)->{
            try{
                JSONObject saved=localStore.load(currentRun),run=saved.getJSONObject("run");JSONArray turns=run.getJSONArray("turns");
                JSONObject feedback=error==null?data.optJSONObject("result"):null;
                for(int i=0;i<turns.length();i++){JSONObject turn=turns.optJSONObject(i);if(turn.optInt("number")!=currentNo)continue;turn.remove("analysis_pending");
                    if(feedback!=null){turn.put("analysis",feedback);turn.put("answer",feedback.optString("transcript"));}else turn.put("analysis_error",error==null?"invalid_output":error);
                }
                localStore.save(currentRun,saved);
                if(!destroyed&&runId.equals(currentRun)){
                    refreshPracticeRecord(currentRun,saved);
                    // Audio-only preview keeps the selected, packaged question set fixed.
                }
            }catch(Exception ignored){}
        });
    }
    String modeTitle(){return practiceMode.equals("job")?"전공(직무) 시험모드":practiceMode.equals("personality")?"인성 연습모드":"실전 모의면접 (AI)";}
    File localAudio(){return localStore.audio(runId,questionNo);}
    void captureLocalAnswer(){
        if(!demo||runId.isEmpty())return;
        voiceLevel.stop();
        for(int i=0;i<demoTurns.length();i++)if(demoTurns.optJSONObject(i).optInt("number")==questionNo)return;
        File audio=localAudio();long bytes=audio.exists()?Math.max(0,audio.length()-44):0;
        if(bytes==0)return;
        demoTurns.put(InterviewApi.json("number",questionNo,"kind","initial","question",question,"complete",true,"duration_ms",bytes*1000/32000,"audio",audio.getName(),"answer",transcript));
    }
    void saveLocal(boolean completed){
        record=InterviewApi.json("id",runId,"mode",practiceMode,"track",selectedTrack,"created_at",localCreated,"run",InterviewApi.json("turns",demoTurns,"state",completed?"completed":"interrupted"));
        try{localStore.save(runId,record);localSaved=true;}catch(Exception error){notice="기록을 저장하지 못했습니다. 기기 저장 공간을 확인해주세요.";localSaved=false;}
    }
    void playLocal(int number){
        stopPlayback();try{File file=localStore.audio(runId,number);if(!file.exists()||file.length()<=44)throw new IllegalStateException();MediaPlayer p=playback=new MediaPlayer();p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());p.setDataSource(file.getAbsolutePath());p.setOnPreparedListener(v->{if(playback==v)v.start();});p.setOnCompletionListener(v->{if(playback==v)stopPlayback();});p.setOnErrorListener((v,a,b)->{stopPlayback();setNotice("음성을 재생하지 못했습니다.");return true;});p.prepareAsync();}catch(Exception error){setNotice("저장된 음성을 재생하지 못했습니다.");}
    }
    int answerGeneration=0;InterviewLiveCaptions liveCaptions;long lastCaptionAt;
    boolean questionTalking=false;TextView turnHint;Orb voiceOrb;ToneGenerator answerTone;ProgressBar silenceBar;
    void updateTurn(boolean talking){
        questionTalking=talking;
        if(turnHint!=null){turnHint.setText(talking?"질문을 듣는 중":"이제 답변해 주세요");turnHint.setTextColor(talking?sub:teal);}
        if(silenceBar!=null){silenceBar.setProgress(InterviewAnswerGate.SILENCE_MS);silenceBar.setVisibility(View.INVISIBLE);}
        if(demo&&transcriptView!=null)transcriptView.setText(talking?"질문이 끝나면 답변을 시작해 주세요.":transcript.isEmpty()?"말씀하시면 자막이 표시됩니다.":transcript);
        if(answerButton!=null){answerButton.setEnabled(screen.equals("live")&&!answering&&!talking);answerButton.setAlpha(talking?0.45f:1f);answerButton.setText(talking?"질문을 듣고 답변해 주세요":"답변 완료 →");}
        if(voiceOrb!=null){voiceOrb.setContentDescription(talking?"면접관이 질문하고 있습니다":"답변할 차례입니다");voiceOrb.invalidate();}
    }
    MediaPlayer answerCue;
    void answerTurn(){
        if(destroyed||!screen.equals("live"))return;
        final int generation=answerGeneration;
        int cue=getResources().getIdentifier("interview_answer_cue","raw",getPackageName());
        if(cue!=0)try{
            answerCue=MediaPlayer.create(this,cue,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),0);
            if(answerCue!=null){
                answerCue.setVolume(1f,1f);
                answerCue.setOnCompletionListener(p->{if(answerCue==p){answerCue.release();answerCue=null;if(generation==answerGeneration)beginAnswer();}});
                answerCue.setOnErrorListener((p,a,b)->{if(answerCue==p){answerCue.release();answerCue=null;if(generation==answerGeneration)beginAnswer();}return true;});
                answerCue.start();return;
            }
        }catch(Exception ignored){}
        beginAnswer();
    }
    void beginAnswer(){
        if(destroyed||!screen.equals("live"))return;
        updateTurn(false);
        if(demo&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED){
            final int generation=++answerGeneration;
            lastCaptionAt=0;
            if(freeReady&&freeConsent)liveCaptions=freeApi.captions(question,practiceMode,transcript,new InterviewLiveCaptions.Listener(){
                public void text(String text,boolean speech){if(destroyed||generation!=answerGeneration||questionTalking)return;if(speech)lastCaptionAt=SystemClock.elapsedRealtime();transcript=text;if(transcriptView!=null)transcriptView.setText(text);}
                public void failed(){if(!destroyed&&generation==answerGeneration&&transcriptView!=null)transcriptView.setText(transcript.isEmpty()?"실시간 자막 연결이 끊겼습니다. 녹음은 계속됩니다.":transcript);}
            });
            final InterviewLiveCaptions captions=liveCaptions;
            voiceLevel.microphone(localAudio(),captions==null?null:captions::pcm,micNoiseDb);watchAnswer(generation,new InterviewAnswerGate(SystemClock.elapsedRealtime()));
        }
    }
    void watchAnswer(int generation,InterviewAnswerGate gate){
        if(destroyed||generation!=answerGeneration||!demo||!screen.equals("live")||questionTalking||answering)return;
        long now=SystemClock.elapsedRealtime();boolean online=liveCaptions!=null&&liveCaptions.available();
        int state=gate.sample(now,online?lastCaptionAt>0&&now-lastCaptionAt<700:voiceLevel.speaking,online&&voiceLevel.speaking);
        if(state==InterviewAnswerGate.COMPLETE){answer();return;}
        long remaining=gate.remaining(SystemClock.elapsedRealtime());
        if(turnHint!=null)turnHint.setText(state==InterviewAnswerGate.SPEAKING?"답변을 듣는 중":state==InterviewAnswerGate.PAUSE?"다음 질문까지 "+((remaining+999)/1000)+"초":"이제 답변해 주세요");
        if(silenceBar!=null){silenceBar.setVisibility(state==InterviewAnswerGate.PAUSE?View.VISIBLE:View.INVISIBLE);silenceBar.setProgress((int)remaining,true);}
        ui.postDelayed(()->watchAnswer(generation,gate),100);
    }
    void stopQuestionAudio(){answerGeneration++;if(liveCaptions!=null){liveCaptions.close();liveCaptions=null;}if(answerCue!=null){answerCue.release();answerCue=null;}voiceLevel.stop();if(questionAudio!=null){questionAudio.release();questionAudio=null;}}
    void speakQuestion(){
        if(!demo||destroyed||!screen.equals("live"))return;
        updateTurn(true);
        stopQuestionAudio();
        if(questionFiles==null)questionFiles=new InterviewQuestionAudio(this);
        int audio=customPracticeQuestions||practiceMode.equals("job")?0:getResources().getIdentifier("interview_question_"+questionNo,"raw",getPackageName());
        MediaPlayer filePlayer=questionFiles.create(this,question);
        if(demo&&filePlayer==null){screen="prep";loadPracticeQuestions();notice="질문 음성 파일을 열지 못했습니다. 다시 시작해 주세요.";render();return;}
        if(filePlayer!=null||audio!=0){
            if(questionSpeech!=null)questionSpeech.stop();
            try{
                MediaPlayer player=questionAudio=filePlayer!=null?filePlayer:MediaPlayer.create(this,audio,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),0);
                if(player==null)throw new IllegalStateException();
                if(filePlayer!=null){spoken=questionFiles.spokenPrompt(question);if(questionView!=null)questionView.setText(spoken);}
                player.setOnCompletionListener(p->{if(questionAudio==p){stopQuestionAudio();answerTurn();}});
                player.setOnErrorListener((p,a,b)->{if(questionAudio==p){stopQuestionAudio();answerTurn();setNotice("질문 음성을 재생하지 못했습니다. 화면의 질문을 확인해주세요.");}return true;});
                voiceLevel.playback(player.getAudioSessionId());player.start();return;
            }catch(Exception error){stopQuestionAudio();}
        }
        if(questionSpeech==null){questionSpeech=new TextToSpeech(this,result->ui.post(()->{
            if(destroyed||questionSpeech==null)return;
            if(result!=TextToSpeech.SUCCESS){answerTurn();setNotice("질문 음성을 준비하지 못했습니다. 화면의 질문을 확인해주세요.");return;}
            int language=questionSpeech.setLanguage(Locale.KOREAN);
            speechReady=language!=TextToSpeech.LANG_MISSING_DATA&&language!=TextToSpeech.LANG_NOT_SUPPORTED;
            questionSpeech.setSpeechRate(0.95f);questionSpeech.setPitch(1.0f);
            questionSpeech.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            questionSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                public void onStart(String id){}
                public void onDone(String id){ui.post(()->{if(id.equals("question-"+questionNo))answerTurn();});}
                public void onError(String id){ui.post(()->{if(id.equals("question-"+questionNo))answerTurn();});}
            });
            if(speechReady)speakQuestion();else {answerTurn();setNotice("기기의 한국어 TTS 음성을 확인해주세요. 화면의 질문으로도 진행할 수 있습니다.");}
        }));return;}
        if(speechReady&&questionSpeech.speak(question,TextToSpeech.QUEUE_FLUSH,null,"question-"+questionNo)==TextToSpeech.ERROR){answerTurn();setNotice("질문을 읽지 못했습니다. 화면의 질문을 확인해주세요.");}
    }
    String[] sample={"협업 중 의견 차이를 해결한 경험을 말씀해주세요.","그 과정에서 본인이 직접 맡은 역할은 무엇이었나요?","그 경험에서 배운 점을 말씀해주세요."};
    @Override public void onCreate(Bundle saved){super.onCreate(saved);api=new InterviewApi(BuildConfig.DEBUG&&getIntent().getBooleanExtra("testApp",false));demo=BuildConfig.DEBUG&&getIntent().getBooleanExtra("demo",false);getWindow().setStatusBarColor(paper);getWindow().setNavigationBarColor(paper);if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,()->back());
        if(demo){localStore=new InterviewLocalStore(this);String requested=getIntent().getStringExtra("practiceMode");practiceMode="job".equals(requested)?"job":"personality".equals(requested)?"personality":"ai";
            selectedTrack=getSharedPreferences("interview-preview",MODE_PRIVATE).getString("track","공채");if(!InterviewQuestionPolicy.validTrack(selectedTrack))selectedTrack="공채";
            loadPracticeQuestions();
            freeApi=new InterviewFreeApi(this);screen=getIntent().getBooleanExtra("showRecords",false)?"records":"prep";notice="답변 음성은 이 기기에만 저장됩니다.";render();
            freeApi.status((data,error)->{if(destroyed)return;freeReady=error==null&&data.optBoolean("ready");if(screen.equals("prep")){notice=freeReady?"무료 AI 테스트 연결됨 · 테스트용 답변만 사용해주세요.":"기기 내 녹음·재생 · AI 서버 연결 대기";setNotice(notice);}});return;}
        Uri uri=getIntent().getData();String code=BuildConfig.DEBUG?getIntent().getStringExtra("launchCode"):null;getIntent().removeExtra("launchCode");boolean debugLaunch=BuildConfig.DEBUG&&code!=null;if(!debugLaunch)code=uri==null?null:uri.getQueryParameter("code");
        if(!debugLaunch&&(uri==null||!"ronpark-study".equals(uri.getScheme())||!"interview".equals(uri.getHost())||!"/start".equals(uri.getPath())||code==null||!code.matches("[A-Za-z0-9_-]{43}"))||code==null||!code.matches("[A-Za-z0-9_-]{43}")){screen="error";notice="학생앱의 모의면접 메뉴에서 다시 열어주세요.";render();return;}
        // Remove the one-time code from the retained intent before network exchange.
        getIntent().setData(null);render();api.exchange(code,(d,e)->{if(destroyed)return;if(e!=null){screen="error";notice="앱 연결이 만료되었습니다. 학생앱에서 다시 열어주세요.";render();return;}selectedTrack=d.optString("track","");if(BuildConfig.DEBUG&&getIntent().getBooleanExtra("recordsOnly",false)){screen="records";notice="";render();}else{screen="prep";checkReady();}});
    }
    void checkReady(){if(!demo){if(!screen.equals("prep"))resetPreparation();screen="prep";}if(demo){loadPracticeQuestions();screen="prep";render();return;}ready=false;notice="이용 가능 여부를 확인하고 있습니다.";render();api.command("ready",new JSONObject(),(d,e)->{if(destroyed||!screen.equals("prep"))return;ready=e==null&&d.optBoolean("ready");testSkipAuthorized=e==null&&InterviewPreparationTestAccess.available(BuildConfig.DEBUG,api.testApp,d);testSkipSelected=testSkipAuthorized&&getSharedPreferences("interview-qa-preparation",MODE_PRIVATE).getBoolean(testSkipPreferenceKey(),false);remainingTotal=e==null&&d.has("remainingTotal")?d.optInt("remainingTotal"):null;notice=ready?"스피커, 마이크, 카메라를 차례로 확인해주세요.":"면접 연결을 준비 중입니다. 수강 등록과 서버 연결 상태를 확인해주세요.";if(testSkipSelected)notice="";render();});}
    int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    GradientDrawable bg(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    TextView text(String value,int size,int color){TextView v=new TextView(this);v.setText(value);v.setTextSize(size);v.setTextColor(color);v.setLineSpacing(dp(3),1);v.setPadding(0,dp(7),0,dp(7));return v;}
    void add(String value,int size,int color){column.addView(text(value,size,color));}
    Button button(String title,boolean primary,Runnable action){Button b=new Button(this);b.setText(title);b.setTextSize(14);b.setAllCaps(false);b.setTextColor(primary?Color.WHITE:teal);b.setBackground(bg(primary?teal:Color.WHITE,16));b.setMinHeight(dp(50));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(10);b.setLayoutParams(lp);b.setOnClickListener(v->action.run());column.addView(b);return b;}
    void render(){if(destroyed)return;if(!demo&&Arrays.asList("connecting","live","closing").contains(screen)){renderLive();return;}if(!demo&&screen.equals("result")){stopPlayback();resultView=new InterviewResultView(this);setContentView(resultView);return;}if(!demo&&screen.equals("records")){stopPlayback();recordsView=new InterviewRecordsView(this);setContentView(recordsView);return;}if(!demo&&screen.equals("prep")){renderPreparation();return;}stopPlayback();ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackgroundColor(paper);column=new LinearLayout(this);column.setOrientation(LinearLayout.VERTICAL);column.setPadding(dp(24),dp(20),dp(24),dp(32));scroll.addView(column);setContentView(scroll);
        scroll.setOnApplyWindowInsetsListener((v,insets)->{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});scroll.requestApplyInsets();

        LinearLayout menuHeader=new LinearLayout(this);menuHeader.setGravity(Gravity.CENTER_VERTICAL);
        TextView menuTitle=text(demo?modeTitle():"모의면접",16,teal);menuHeader.addView(menuTitle,new LinearLayout.LayoutParams(0,-2,1));
        TextView trackLabel=text(selectedTrack.isEmpty()?"직렬 확인 중":selectedTrack+(demo&&screen.equals("prep")?" ▾":""),15,teal);trackLabel.setGravity(Gravity.CENTER);trackLabel.setMinHeight(dp(48));trackLabel.setPadding(dp(12),0,dp(8),0);trackLabel.setContentDescription("직렬 "+(selectedTrack.isEmpty()?"확인 중":selectedTrack)+(demo&&screen.equals("prep")?", 변경 가능":", 고정"));
        if(demo&&screen.equals("prep"))trackLabel.setOnClickListener(v->chooseTrack());menuHeader.addView(trackLabel);column.addView(menuHeader);
        if(screen.equals("prep"))prep();else if(screen.equals("live")||screen.equals("closing"))live();else if(screen.equals("result"))result(false);else if(screen.equals("records"))records();else add(screen.equals("auth")?"앱에 연결하고 있습니다.":"연결을 확인해주세요.",24,ink);
        status=text(notice,13,teal);if(screen.equals("live")||(screen.equals("result")&&(demo||record!=null)))status.setVisibility(View.GONE);status.setBackground(bg(Color.rgb(231,244,241),14));status.setPadding(dp(14),dp(14),dp(14),dp(14));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(16);column.addView(status,lp);
    }
    @Override public boolean prepareRecording(String id){try{if(!cameraOn||destroyed)return false;stopVideo();InterviewLocalVideo next=new InterviewLocalVideo(this,api.accountId,id,()->{if(call!=null)call.stop("device_video_unavailable");});localVideo=next;camera.recording(next);return true;}catch(Exception e){stopVideo();return false;}}
    @Override public void microphone(org.webrtc.audio.JavaAudioDeviceModule.AudioSamples samples){InterviewLocalVideo active=localVideo;if(active!=null)active.samples(samples);}
    void stopVideo(){InterviewLocalVideo active=localVideo;localVideo=null;if(active!=null){try{camera.recording(null);}catch(Exception ignored){}active.stop();}}
    void renderDeviceVideo(){try{File video=InterviewLocalVideo.file(this,api.accountId,runId);if(!video.isFile())return;add("이 기기의 면접 영상 · 본인 답변 음성",14,teal);button("기기 영상 보기",false,()->{VideoView view=new VideoView(this);MediaController controls=new MediaController(this);view.setMediaController(controls);view.setVideoPath(video.getAbsolutePath());AlertDialog dialog=new AlertDialog.Builder(this).setView(view).setNegativeButton("닫기",null).create();dialog.setOnDismissListener(d->view.stopPlayback());dialog.show();view.setOnPreparedListener(p->view.start());});button("기기 영상 삭제",false,()->new AlertDialog.Builder(this).setTitle("이 기기의 영상을 삭제할까요?").setMessage("서버의 면접 기록과 원본 음성은 보존됩니다.").setNegativeButton("취소",null).setPositiveButton("영상 삭제",(d,w)->{if(video.delete())render();else setNotice("기기 영상을 삭제하지 못했습니다.");}).show());}catch(Exception ignored){}}
    void renderLive(){
        if(liveView==null||liveView.getParent()==null){questionView=null;transcriptView=null;questionCounter=null;timerView=null;turnHint=null;silenceBar=null;answerButton=null;liveView=new InterviewLiveView(this);setContentView(liveView);}else liveView.refresh();
    }
    void resetAnswerPhase(){answerPhase="listening";answerSilenceRemaining=0;answerSilenceTotal=2;}
    void applyLiveEvent(JSONObject event){
        if(destroyed||!Arrays.asList("connecting","live","closing").contains(screen))return;String type=event.optString("type");
        if(type.equals("interview.playback_state")){
            boolean playing=event.optBoolean("playing");String kind=event.optString("kind");
            if(playing&&kind.equals("question")&&!firstQuestionStarted){firstQuestionStarted=true;screen="live";renderLive();}
            if(playing&&kind.equals("closing"))screen="closing";
            questionTalking=playing;if(playing)resetAnswerPhase();if(localVideo!=null)localVideo.answerAudio(!playing&&!kind.equals("closing"));
        }else if(type.equals("interview.voice")){questionTalking=event.optBoolean("speaking");}
        else if(type.equals("interview.answer_state")){
            String phase=event.optString("phase");boolean newCountdown=!answerPhase.equals("countdown");answerPhase=Arrays.asList("listening","speaking","countdown","processing","recognizing","continue","retry").contains(phase)?phase:"listening";
            int seconds=event.optInt("remainingSeconds");answerSilenceRemaining=phase.equals("countdown")&&seconds>=1&&seconds<=4?seconds:0;
            if(answerSilenceRemaining>0)answerSilenceTotal=newCountdown?Math.max(2,answerSilenceRemaining):Math.max(answerSilenceTotal,answerSilenceRemaining);else answerSilenceTotal=2;
            if(localVideo!=null&&(phase.equals("processing")||phase.equals("recognizing")))localVideo.answerAudio(false);
        }else if(type.equals("interview.question")){
            resetAnswerPhase();if(localVideo!=null)localVideo.answerAudio(false);String next=event.optString("question");if(!next.equals(question)){question=next;questionNo++;transcript="";spoken="";}
        }else if(type.equals("session.input_transcript.delta"))transcript=tail(transcript+event.optString("delta"),4000);
        if(liveView!=null)liveView.refresh();
    }
    void answerNative(){
        if(call==null||!screen.equals("live")||answering||muted||questionTalking||Arrays.asList("processing","recognizing").contains(answerPhase))return;
        resetAnswerPhase();answering=true;if(liveView!=null)liveView.refresh();NativeInterviewCall active=call;
        active.answer((d,e)->{if(destroyed||call!=active||!screen.equals("live"))return;answering=false;if(e!=null){answerPhase="retry";notice="답변 처리 상태를 확인하지 못했습니다. 종료 후 기록을 확인해주세요.";}if(liveView!=null)liveView.refresh();});
    }
    void stopOtherAnswerPlayers(InterviewAnswerPlayer active){for(InterviewAnswerPlayer player:new ArrayList<>(answerPlayers))if(player!=active)player.stop();recordingPlayback.cancel();if(playback!=null){playback.release();playback=null;}closeVideoPlayer();}
    void closeVideoPlayer(){VideoView player=localVideoPlayer;android.app.Dialog dialog=localVideoDialog;localVideoPlayer=null;localVideoDialog=null;if(player!=null)player.stopPlayback();if(dialog!=null)dialog.dismiss();}
    String testSkipPreferenceKey(){return "skip-"+okio.ByteString.encodeUtf8(api.accountId).sha256().hex();}
    boolean canSkipPreparationForTesting(){return !demo&&BuildConfig.DEBUG&&api.testApp&&testSkipAuthorized&&ready;}
    boolean skipPreparationChosen(){return InterviewPreparationTestAccess.selected(BuildConfig.DEBUG,api.testApp,testSkipAuthorized,ready,testSkipSelected);}
    void cancelTestSkipStart(){testSkipGeneration++;testSkipStarting=false;testSkipPermissionPending=false;}
    void selectPreparationSkipForTesting(boolean selected){if(!canSkipPreparationForTesting()||!screen.equals("prep")||call!=null)return;cancelTestSkipStart();stopPlayback();stopMic();stopPreparationFraming();camera.stop();cameraOn=false;preparationCountdown=-1;speakerPlaying=false;speakerAutoStarted=false;testSkipSelected=selected;getSharedPreferences("interview-qa-preparation",MODE_PRIVATE).edit().putBoolean(testSkipPreferenceKey(),selected).apply();notice="";preparationView=null;render();}
    void startSkippingPreparationForTesting(){if(!skipPreparationChosen()||!screen.equals("prep")||testSkipStarting||call!=null)return;if(!confirmAnalysisConsent(this::startSkippingPreparationForTesting))return;
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){testSkipPermissionPending=true;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,Manifest.permission.CAMERA},15);return;}
        stopPlayback();stopMic();stopPreparationFraming();preparationCountdown=-1;testSkipStarting=true;final int ticket=++testSkipGeneration;try{camera.start(this,cameraBox);cameraOn=true;preparationView.refresh();awaitTestSkipCamera(ticket,SystemClock.elapsedRealtime()+6000);}catch(Exception failure){camera.stop();cameraOn=false;testSkipStarting=false;setNotice("카메라를 연결하지 못했습니다. 권한과 다른 앱의 카메라 사용을 확인해주세요.");preparationView.refresh();}}
    void awaitTestSkipCamera(int ticket,long deadline){if(destroyed||ticket!=testSkipGeneration||!screen.equals("prep"))return;if(!skipPreparationChosen()){cancelTestSkipStart();camera.stop();cameraOn=false;render();return;}if(camera.hasFrame()){testSkipStarting=false;android.util.Log.i("InterviewSafe","test_preparation_skipped mode=random camera_ready=true");start();return;}if(SystemClock.elapsedRealtime()>=deadline){camera.stop();cameraOn=false;testSkipStarting=false;setNotice("카메라 영상을 확인하지 못했습니다. 다시 시작해주세요.");preparationView.refresh();return;}ui.postDelayed(()->awaitTestSkipCamera(ticket,deadline),100);}
    boolean confirmAnalysisConsent(Runnable accepted){
        if(demo||api.aiDataConsent)return true;
        if(destroyed||!screen.equals("prep")||call!=null||analysisConsentDialog!=null)return false;
        preparationCountdown=-1;countdownSuppressed=true;final int ticket=++analysisConsentGeneration;
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("AI 분석 동의")
            .setMessage("답변 음성과 자막은 녹음·피드백을 위해 서버에 저장되며, AI 분석을 위해 OpenAI에 전송됩니다. 면접 영상은 이 기기에만 저장됩니다.\n\n답변 음성·자막의 AI 분석에 동의하고 면접을 시작하시겠습니까?")
            .setNegativeButton("취소",(d,w)->{}).setPositiveButton("동의하고 시작",(d,w)->{
                if(destroyed||ticket!=analysisConsentGeneration||analysisConsentDialog!=d||!screen.equals("prep")||call!=null)return;
                analysisConsentDialog=null;api.aiDataConsent=true;countdownSuppressed=false;accepted.run();
            }).create();
        analysisConsentDialog=dialog;dialog.setCanceledOnTouchOutside(false);dialog.setOnDismissListener(d->{if(analysisConsentDialog==d){analysisConsentDialog=null;analysisConsentGeneration++;countdownSuppressed=true;if(preparationView!=null)preparationView.refresh();}});dialog.show();return false;
    }
    void cancelAnalysisConsent(){analysisConsentGeneration++;AlertDialog dialog=analysisConsentDialog;analysisConsentDialog=null;if(dialog!=null)dialog.dismiss();}
    void renderPreparation(){
        if(preparationView==null||preparationView.getParent()==null||preparationView.builtStep!=Math.min(2,preparationStage)||preparationView.builtSkipAvailable!=canSkipPreparationForTesting()||preparationView.builtSkipSelected!=skipPreparationChosen()){
            preparationView=new InterviewPreparationView(this);setContentView(preparationView);
        }else preparationView.refresh();
        if(ready&&!testSkipSelected&&!speakerAutoStarted&&preparationStage==0){speakerAutoStarted=true;ui.post(()->{if(!destroyed&&ready&&!testSkipSelected&&screen.equals("prep")&&preparationStage==0)playPreparationSpeaker();});}
    }
    void resetPreparation(){cancelTestSkipStart();stopPlayback();stopMic();stopPreparationFraming();camera.stop();cameraOn=false;preparationStage=0;micConfirmed=false;micDetected=false;speakerPlayed=speakerPlaying=speakerAutoStarted=false;countdownSuppressed=false;preparationCountdown=-1;framingPolicy.reset();preparationView=null;}
    String preparationOutput(){AudioManager manager=(AudioManager)getSystemService(AUDIO_SERVICE);return manager.isWiredHeadsetOn()?"이어폰":manager.isBluetoothA2dpOn()?"블루투스 오디오":"기기 스피커";}
    void playPreparationSpeaker(){
        if(destroyed||!screen.equals("prep")||speakerPlaying||skipPreparationChosen())return;
        stopPlayback();stopMic();stopPreparationFraming();camera.stop();cameraOn=false;framingPolicy.reset();preparationStage=0;micConfirmed=micDetected=false;speakerPlayed=false;preparationCountdown=-1;countdownSuppressed=false;
        AudioManager manager=(AudioManager)getSystemService(AUDIO_SERVICE);if(manager.getStreamVolume(AudioManager.STREAM_MUSIC)<=0){notice="기기 음량을 올린 뒤 다시 재생해주세요.";render();return;}
        try{MediaPlayer player=playback=MediaPlayer.create(this,R.raw.interview_speaker_check);if(player==null)throw new IllegalStateException();speakerPlaying=true;notice="테스트 음성이 들리면 ‘잘 들립니다’를 눌러주세요.";render();
            player.setOnCompletionListener(v->{if(playback!=v)return;stopPlayback();speakerPlaying=false;speakerPlayed=true;if(preparationView!=null&&screen.equals("prep"))preparationView.refresh();});
            player.setOnErrorListener((v,what,extra)->{if(playback==v){stopPlayback();speakerPlaying=false;speakerPlayed=false;setNotice("안내 음성을 재생하지 못했습니다. 다시 재생해주세요.");}return true;});player.start();
        }catch(Exception e){speakerPlaying=false;stopPlayback();setNotice("소리를 재생하지 못했습니다. 오디오 장치를 확인해주세요.");}
    }
    void confirmPreparationSpeaker(){if(!screen.equals("prep")||!speakerPlayed||speakerPlaying)return;preparationStage=1;preparationMicrophone();}
    void preparationMicrophone(){
        if(!screen.equals("prep")||preparationStage<1||speakerPlaying)return;stopPreparationFraming();camera.stop();cameraOn=false;framingPolicy.reset();preparationStage=1;micConfirmed=micDetected=false;preparationCountdown=-1;countdownSuppressed=false;notice="화면의 예시 문장을 끝까지 읽어주세요.";render();
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},11);else startPreparationMic();
    }
    void startPreparationMic(){
        stopMic();micDetected=false;micCalibrating=true;preparationMicLevel=0;
        try{int bytes=Math.max(4096,AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT));AudioRecord recorder=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,bytes);
            if(recorder.getState()!=AudioRecord.STATE_INITIALIZED){recorder.release();throw new IllegalStateException();}micCheck=recorder;micNoiseControl.attach(recorder.getAudioSessionId());recorder.startRecording();InterviewMicLevel signal=new InterviewMicLevel();signal.calibrate();notice="마이크를 준비하고 있습니다. 잠시 기다려주세요.";if(preparationView!=null)preparationView.refresh();
            new Thread(()->{short[] samples=new short[1024];try{while(micCheck==recorder){int n=recorder.read(samples,0,samples.length);if(n<=0)break;signal.sample(samples,n);boolean calibrating=signal.calibrating();int value=Math.round(signal.level()*100);double noise=signal.noiseDb();ui.post(()->{if(micCheck!=recorder||destroyed||!screen.equals("prep"))return;micCalibrating=calibrating;preparationMicLevel=value;micNoiseDb=noise;if(!calibrating&&value>=12)micDetected=true;if(preparationView!=null)preparationView.refresh();});}}catch(Exception ignored){}},"InterviewPreparationMic").start();
        }catch(Exception e){micCalibrating=false;stopMic();setNotice("설정에서 마이크 권한을 허용한 뒤 ‘다시 읽기’를 눌러주세요.");}
    }
    void confirmPreparationMicrophone(){if(!screen.equals("prep")||preparationStage!=1||!micDetected)return;stopMic();micConfirmed=true;preparationStage=2;notice="마이크 확인을 마쳤습니다. 얼굴과 상반신을 가이드 안에 맞춰주세요.";render();preparationCamera();}
    void preparationCamera(){
        if(!screen.equals("prep")||preparationStage<2||preparationCountdown>=0)return;
        if(cameraOn){stopPreparationFraming();camera.stop();cameraOn=false;framingPolicy.reset();preparationStage=2;render();return;}
        if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{Manifest.permission.CAMERA},12);else startCamera();
    }
    void openPreparationSettings(){startActivity(new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));}
    void preparationRecords(){stopPlayback();stopMic();stopPreparationFraming();camera.stop();cameraOn=false;requestGeneration++;recordPage=0;screen="records";render();}
    void startPreparationFraming(){
        stopPreparationFraming();framingPolicy.reset();final int generation=preparationGeneration;
        try{preparationFraming=new InterviewPreparationFraming(new InterviewPreparationFraming.Listener(){
            public void observation(int count,InterviewPreparationPolicy.Bounds face,float[] shoulders,InterviewPreparationPolicy.Bounds torso){if(destroyed||generation!=preparationGeneration||!screen.equals("prep")||!cameraOn)return;framingPolicy.observe(count,face,shoulders,torso,SystemClock.elapsedRealtime());preparationChanged();}
            public void failed(){if(generation==preparationGeneration&&screen.equals("prep")){framingPolicy.reset();framingPolicy.hint="화면을 확인하지 못했습니다. 카메라를 다시 켜주세요.";preparationChanged();}}
        });camera.framing(preparationFraming);preparationTick(generation);}catch(Exception e){framingPolicy.reset();setNotice("카메라 점검을 시작하지 못했습니다. 다시 켜주세요.");}
    }
    void stopPreparationFraming(){preparationGeneration++;try{camera.framing(null);}catch(Exception ignored){}if(preparationFraming!=null){preparationFraming.stop();preparationFraming=null;}}
    void preparationChanged(){
        if(destroyed||!screen.equals("prep"))return;long now=SystemClock.elapsedRealtime();boolean passed=cameraOn&&framingPolicy.ready(now);
        if(preparationStage>=2)preparationStage=passed?3:2;
        boolean allowed=ready&&passed&&micConfirmed;
        if(testSkipSelected||analysisConsentDialog!=null){preparationCountdown=-1;return;}if(!allowed)preparationCountdown=-1;
        else if(preparationCountdown<0&&!countdownSuppressed){preparationCountingSince=now;preparationCountdown=3;}
        if(preparationView!=null)preparationView.refresh();
    }
    void preparationTick(int generation){if(destroyed||generation!=preparationGeneration||!screen.equals("prep"))return;preparationChanged();if(preparationCountdown>=0){long elapsed=SystemClock.elapsedRealtime()-preparationCountingSince;if(elapsed>=3000){preparationCountdown=-1;start();return;}preparationCountdown=3-(int)(elapsed/1000);if(preparationView!=null)preparationView.refresh();}ui.postDelayed(()->preparationTick(generation),100);}
    void preparationStartOrCancel(){if(preparationCountdown>=0){preparationCountdown=-1;countdownSuppressed=true;}else{countdownSuppressed=false;preparationChanged();}if(preparationView!=null)preparationView.refresh();}
    void publicPreparation(){renderPreparation();}
    void prep(){if(!demo){publicPreparation();return;}add("면접 준비",25,ink);
        cameraBox=new FrameLayout(this);cameraBox.setBackground(bg(Color.rgb(220,229,233),23));LinearLayout.LayoutParams preview=new LinearLayout.LayoutParams(dp(216),dp(288));preview.gravity=Gravity.CENTER_HORIZONTAL;column.addView(cameraBox,preview);TextView hint=text("카메라 미리보기\n영상은 전송·저장하지 않습니다.",14,sub);hint.setGravity(Gravity.CENTER);cameraBox.addView(hint,new FrameLayout.LayoutParams(-1,-1));if(cameraOn)camera.attach(cameraBox);
        button("카메라 및 마이크 확인",false,()->checkMedia());
        meter=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);meter.setMax(100);column.addView(meter,new LinearLayout.LayoutParams(-1,dp(12)));
        add(demo?"음성 준비 "+availableQuestions+"개 · 회당 "+sample.length+"개 · 답변 후 7초간 말이 없으면 자동 진행":"최대 10분 · 음성·대화 기록은 수강 종료 후 30일까지 보관",12,sub);
        if(demo&&!ready)add("해당 직렬에 음성이 준비된 질문이 없습니다.",14,sub);

        button("면접 시작하기 →",true,()->{if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},10);else start();}).setEnabled(ready);
        button("내 면접 기록",false,()->{stopMic();camera.stop();cameraOn=false;recordPage=0;screen="records";render();});if(!ready)button("연결 상태 다시 확인",false,()->checkReady());
    }
    void live(){LinearLayout heading=new LinearLayout(this);heading.setGravity(Gravity.CENTER_VERTICAL);TextView title=text("실전 모의면접",19,ink);heading.addView(title,new LinearLayout.LayoutParams(0,-2,1));Button replay=new Button(this);replay.setText("다시 듣기");replay.setTextSize(12);replay.setAllCaps(false);replay.setTextColor(teal);replay.setBackgroundColor(Color.TRANSPARENT);replay.setMinWidth(0);replay.setMinimumWidth(0);replay.setMinHeight(dp(48));replay.setEnabled(demo&&screen.equals("live"));replay.setOnClickListener(v->{if(!answering)speakQuestion();});heading.addView(replay,new LinearLayout.LayoutParams(-2,-2));column.addView(heading);timerView=text("0:00 / 10:00",12,sub);column.addView(timerView);FrameLayout stage=new FrameLayout(this);column.addView(stage,new LinearLayout.LayoutParams(-1,dp(180)));voiceOrb=new Orb(this);stage.addView(voiceOrb,new FrameLayout.LayoutParams(-1,-1));turnHint=text("",20,teal);turnHint.setGravity(Gravity.CENTER);turnHint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);column.addView(turnHint);silenceBar=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);silenceBar.setMax(InterviewAnswerGate.SILENCE_MS);silenceBar.setProgressTintList(android.content.res.ColorStateList.valueOf(teal));silenceBar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(220,229,233)));silenceBar.setVisibility(View.INVISIBLE);column.addView(silenceBar,new LinearLayout.LayoutParams(-1,dp(6)));
        cameraBox=new FrameLayout(this);FrameLayout.LayoutParams cam=new FrameLayout.LayoutParams(dp(72),dp(96),Gravity.RIGHT|Gravity.TOP);stage.addView(cameraBox,cam);if(cameraOn)camera.attach(cameraBox);
        questionCounter=text("진행 질문 "+String.format(Locale.KOREA,"%02d",questionNo),11,teal);column.addView(questionCounter);questionView=text(question,22,ink);questionView.setGravity(Gravity.CENTER);column.addView(questionView);
        transcriptView=text("내 답변\n"+(demo?"실제 음성 인식은 API 연결 후 제공됩니다.":transcript),14,sub);transcriptView.setBackground(bg(Color.WHITE,18));transcriptView.setPadding(dp(16),dp(16),dp(16),dp(16));transcriptView.setVisibility(captions?View.VISIBLE:View.GONE);column.addView(transcriptView);
        answerButton=button(answering?"답변 확인 중…":"답변 완료 →",true,()->answer());answerButton.setEnabled(screen.equals("live")&&!answering);
        button(screen.equals("closing")?"종료·저장 중…":"면접 종료",false,()->confirmEnd()).setEnabled(screen.equals("live"));updateTurn(questionTalking);updateClock();
    }
    void start(){if(call!=null||screen.equals("connecting")||!demo&&!screen.equals("prep"))return;
        if(demo){loadPracticeQuestions();if(!ready){notice="해당 직렬에 음성이 준비된 질문이 없습니다.";render();return;}}
        if(!demo&&(!ready||!cameraOn||checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED||!skipPreparationChosen()&&(preparationStage<3||!micConfirmed||!framingPolicy.ready(SystemClock.elapsedRealtime())))){setNotice("스피커·마이크·카메라 점검을 완료해주세요.");return;}
        if(!demo&&!confirmAnalysisConsent(this::start))return;
        if(demo&&freeReady&&!freeConsent){new AlertDialog.Builder(this).setTitle("무료 AI 테스트").setMessage("답변 음성이 PC 서버를 거쳐 Google Gemini로 전송됩니다. 무료 서비스의 제품 개선에 이용될 수 있으므로 개인정보 없는 테스트용 답변만 사용해주세요.").setNegativeButton("기기에서만 연습",(d,w)->{freeReady=false;start();}).setPositiveButton("동의하고 테스트",(d,w)->{freeConsent=true;start();}).show();return;}
        stopPreparationFraming();preparationCountdown=-1;stopMic();answerPhase="listening";answerSilenceRemaining=0;firstQuestionStarted=false;deliveryFailureNotice="";questionNo=1;transcript="";spoken="";muted=false;answering=false;record=null;screen="connecting";notice="마이크와 AI 면접관을 연결하고 있습니다.";render();getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if(demo){demoTurns=new JSONArray();runId=localStore.create();localCreated=System.currentTimeMillis();localSaved=false;question=sample[0];screen="live";startedAt=System.currentTimeMillis();notice="말씀이 끝나면 자동으로 넘어갑니다.";saveLocal(false);render();speakQuestion();tick();return;}
        call=new NativeInterviewCall(this,api,this);call.start();
    }
    public void ready(String id,String q){if(destroyed)return;runId=id;question=q;startedAt=System.currentTimeMillis();screen="connecting";notice="첫 질문을 준비하고 있습니다.";questionTalking=false;firstQuestionStarted=false;render();}
    public void event(JSONObject event){if(!demo){applyLiveEvent(event);return;}if(destroyed||!screen.equals("live"))return;String type=event.optString("type");if(type.equals("interview.playback_state")){boolean playing=event.optBoolean("playing");updateTurn(playing);if(localVideo!=null)localVideo.answerAudio(!playing&&!event.optString("kind").equals("closing"));return;}if(type.equals("interview.answer_state")){String phase=event.optString("phase");if(localVideo!=null&&(phase.equals("processing")||phase.equals("recognizing")))localVideo.answerAudio(false);if(turnHint!=null&&!questionTalking)turnHint.setText(phase.equals("countdown")?"답변이 끝났는지 확인하고 있습니다":phase.equals("processing")||phase.equals("recognizing")?"다음 질문을 준비하고 있습니다":"답변을 듣고 있습니다");}if(type.equals("interview.question")){if(localVideo!=null)localVideo.answerAudio(false);String next=event.optString("question");if(!next.equals(question)){question=next;questionNo++;questionCounter.setText(String.format(Locale.KOREA,"%02d",questionNo));spoken="";transcript="";questionView.setText(question);}}
        if(type.equals("session.input_transcript.delta"))transcript=tail(transcript+event.optString("delta"),4000);if(type.equals("session.output_transcript.delta"))spoken=tail(spoken+event.optString("delta"),2000);
        transcriptView.setText("내 답변\n"+(demo?"실제 음성 인식은 API 연결 후 제공됩니다.":transcript));
    }
    String tail(String s,int n){return s.length()>n?s.substring(s.length()-n):s;}
    void answer(){if(!demo){answerNative();return;}if(questionTalking||answering||!screen.equals("live"))return;if(muted){setNotice("마이크를 켠 뒤 답변해주세요.");return;}answering=true;answerButton.setEnabled(false);answerButton.setText("답변 확인 중…");
        if(demo){analyzePractice();return;}
        stopQuestionAudio();
        final NativeInterviewCall current=call;call.answer((d,e)->{if(destroyed||call!=current||!screen.equals("live"))return;answering=false;answerButton.setEnabled(true);answerButton.setText("답변 완료 →");setNotice(e!=null?"답변 처리 상태를 확인하지 못했습니다. 종료 후 기록을 확인해주세요.":d.optBoolean("waiting")?"아직 인식된 답변이 없습니다. 마이크를 확인해주세요.":"다음 질문을 듣고 답해주세요.");});
    }
    void tick(){if(!screen.equals("live")||destroyed)return;updateClock();if(demo&&System.currentTimeMillis()-startedAt>=600000){end();return;}ui.postDelayed(()->tick(),1000);}
    void updateClock(){if(timerView==null)return;long seconds=Math.max(0,(System.currentTimeMillis()-startedAt)/1000);timerView.setText(String.format(Locale.KOREA,demo?"%d:%02d / 10:00":"진행 시간 %d:%02d",seconds/60,seconds%60));}
    void confirmEnd(){new AlertDialog.Builder(this).setTitle("면접을 마칠까요?").setMessage("마이크와 카메라를 끄고 지금까지의 답변을 저장합니다.").setNegativeButton("계속 면접하기",null).setPositiveButton("종료하고 기록 보기",(d,w)->end()).show();}
    void end(){if(screen.equals("closing"))return;stopVideo();if(demo)queuePracticeAnswer();else stopQuestionAudio();if(questionSpeech!=null)questionSpeech.stop();screen="closing";notice="마이크를 끄고 면접 기록을 저장하고 있습니다.";camera.stop();cameraOn=false;stopMic();render();if(demo){saveLocal(questionNo==sample.length);ended(runId,null);}else if(call!=null)call.stop(null);else ended(runId,"connection_lost");}
    public void ended(String id,String error){api.aiDataConsent=false;if("question_delivery_unavailable".equals(error)||"approved_playback_failed".equals(error)||"first_question_unavailable".equals(error))deliveryFailureNotice="질문 음성을 끝까지 전달하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.";stopVideo();call=null;camera.stop();cameraOn=false;stopMic();getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(destroyed)return;if(id.isEmpty()){screen="prep";ready=false;preparationStage=0;micConfirmed=false;notice="면접을 시작하지 못했습니다. 잠시 후 다시 시도해주세요.";render();return;}runId=id;pendingFeedback=id;screen="result";answering=false;notice=error==null?"면접을 종료했습니다. 기록을 확인해주세요.":"연결이 종료되었습니다. 저장 상태를 다시 확인해주세요.";render();if(!demo&&!runId.isEmpty())loadRecord(runId);}
    void loadRecord(String id){final int generation=++requestGeneration;api.command("get",InterviewApi.json("runId",id),(d,e)->{if(destroyed||!screen.equals("result")||!runId.equals(id)||generation!=requestGeneration)return;if(e==null){record=InterviewPresentation.mergeRecord(d,record);JSONObject savedRun=d.optJSONObject("run");JSONArray savedTurns=savedRun==null?null:savedRun.optJSONArray("turns");int recognized=0;if(savedTurns!=null)for(int i=0;i<savedTurns.length();i++){JSONObject turn=savedTurns.optJSONObject(i);if(turn!=null&&!turn.optString("answer").trim().isEmpty())recognized++;}android.util.Log.i("InterviewSafe","record_state="+(savedRun==null?"missing":savedRun.optString("state"))+" recording_state="+(savedRun==null?"missing":savedRun.optString("recording_state"))+" saved_turns="+(savedTurns==null?0:savedTurns.length())+" nonempty_answers="+recognized);if(pendingFeedback.equals(id)&&record.optBoolean("analysisEnabled")&&record.optJSONObject("processing")==null&&feedbackRequested.add(id)){pendingFeedback="";requestFeedback("analysis_request");}}else setNotice("기록을 불러오지 못했습니다. 다시 확인해주세요.");render();if(e==null)scheduleFeedbackPoll(id,generation,0);});}
    void result(boolean details){
        add("면접 결과",25,ink);
        if(record==null)add("기록을 불러오는 중…",14,sub);
        else{
            JSONObject run=record.optJSONObject("run");JSONArray turns=run==null?null:run.optJSONArray("turns");
            int count=turns==null?0:turns.length();add("질문 "+count+"개",13,teal);
            if(demo)add(localSaved?"음성은 이 기기에 저장되었습니다.":"기록을 저장하지 못했습니다.",12,sub);
            if(!demo){renderFeedback();renderDeviceVideo();}
            if(run!=null&&run.optBoolean("recording_partial"))add("일부 음성 기록이 누락되었습니다.",12,sub);
            for(int i=0;i<count;i++){
                JSONObject t=turns.optJSONObject(i);if(t==null)continue;
                add((i+1)+". "+t.optString("question"),18,ink);
                if(!demo){add(t.optString("answer","인식된 답변 없음"),14,sub);JSONObject recordings=record.optJSONObject("recordings");long first=t.optLong("audioStartBytes",-1),last=t.optLong("audioEndBytes",-1);if(recordings!=null&&first>=0&&last>first){String input=recordings.optString("input");if(!input.isEmpty())button("이 답변 듣기",false,()->playSegment(input,first/48,last/48));}}
                else {final int number=t.optInt("number",i+1);long seconds=t.optLong("duration_ms")/1000;add(seconds+"초",12,sub);button("내 답변 듣기",false,()->playLocal(number));
                    if(!t.optString("answer").isEmpty())add(t.optString("answer"),14,ink);
                    JSONObject feedback=t.optJSONObject("analysis");if(feedback!=null){add("AI 연습 피드백",12,teal);add(feedback.optString("summary"),14,ink);if(!feedback.optString("strength").isEmpty())add(feedback.optString("strength"),14,sub);if(!feedback.optString("improvement").isEmpty())add(feedback.optString("improvement"),14,sub);}
                    else add(t.optBoolean("analysis_pending")?"AI 분석 중 · 녹음은 저장되었습니다.":t.has("analysis_error")?"AI 분석을 완료하지 못했습니다. 녹음은 보관되었습니다.":"AI 평가 미연결",12,sub);
                }
            }
            JSONObject files=record.optJSONObject("recordings");
            if(files!=null){
                if(!files.optString("input").isEmpty())button("내 답변 듣기",false,()->play(files.optString("input")));
                if(!files.optString("output").isEmpty())button("질문 듣기",false,()->play(files.optString("output")));
                button("재생 중지",false,()->stopPlayback());
            }
        }
        button("다시 연습하기",true,()->{screen="prep";checkReady();});
        button("내 면접 기록",false,()->{recordPage=0;screen="records";render();});if(!demo&&record==null)button("다시 불러오기",false,()->loadRecord(runId));
        if(demo)button("모의면접 메뉴",false,()->finish());
    }
    void requestFeedback(String action){
        if(analysisLoading)return;final String id=runId;JSONObject fields=InterviewApi.json("runId",id);String retryScope="";
        if(action.equals("analysis_retry")){InterviewPresentation.Status status=new InterviewPresentation.Status(record==null?null:record.optJSONObject("processing"));if(!status.retry())return;retryScope=id+"/"+status.processing.optInt("retryCount",-1);String key=feedbackRetryKeys.get(retryScope);if(key==null){key=UUID.randomUUID().toString();feedbackRetryKeys.put(retryScope,key);}try{fields.put("requestKey",key);}catch(Exception ignored){}}
        final String scope=retryScope;analysisLoading=true;if(resultView!=null&&resultView.getParent()!=null&&resultView.id.equals(id))resultView.refreshFeedback();
        api.command(action,fields,(d,e)->{analysisLoading=false;if(e==null&&!scope.isEmpty())feedbackRetryKeys.remove(scope);if(destroyed||!screen.equals("result")||!runId.equals(id))return;if(e!=null)setNotice("피드백 요청 상태를 확인하지 못했습니다. 결과 다시 확인을 눌러주세요.");loadRecord(id);});
    }
    void scheduleFeedbackPoll(String id,int generation,int attempt){if(attempt>=120||destroyed||!screen.equals("result")||!runId.equals(id)||generation!=requestGeneration||record==null)return;JSONObject processing=record.optJSONObject("processing");if(processing==null||!new InterviewPresentation.Status(processing).poll())return;ui.postDelayed(()->{if(destroyed||!screen.equals("result")||!runId.equals(id)||generation!=requestGeneration)return;api.command("analysis_get",InterviewApi.json("runId",id),(d,e)->{if(destroyed||!screen.equals("result")||!runId.equals(id)||generation!=requestGeneration)return;if(e==null&&d.optJSONObject("processing")!=null)try{record.put("processing",InterviewPresentation.mergeProcessing(d.optJSONObject("processing"),record.optJSONObject("processing")));}catch(Exception ignored){}if(resultView!=null&&resultView.getParent()!=null)resultView.refreshFeedback();scheduleFeedbackPoll(id,generation,attempt+1);});},5000);}
    void renderFeedback(){
        add("종합 피드백",20,ink);JSONObject processing=record.optJSONObject("processing"),report=processing==null?null:processing.optJSONObject("report");JSONObject feedback=report==null?null:report.optJSONObject("analysis");
        if(feedback!=null){android.util.Log.i("InterviewSafe","feedback_available state="+processing.optString("state"));add(feedback.optString("summary"),15,ink);for(String key:new String[]{"strengths","improvements","nextPractice"}){JSONArray items=feedback.optJSONArray(key);if(items!=null)for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null){add(item.optString("quote"),13,sub);add(item.optString("feedback"),14,ink);}}}add("저장된 답변에 근거한 연습 피드백이며 확정 성적이 아닙니다.",12,sub);return;}
        add(processing!=null?"피드백 처리 상태: "+processing.optString("state"):"저장된 답변으로 종합 피드백을 요청할 수 있습니다.",14,sub);
        button("기록·피드백 상태 새로고침",false,()->loadRecord(runId));
        if(processing!=null&&processing.optBoolean("retryAvailable")&&processing.optJSONObject("report")==null&&processing.optString("state").equals("unknown"))button("저장된 답변으로 피드백 다시 만들기",false,()->new AlertDialog.Builder(this).setTitle("피드백을 다시 요청할까요?").setMessage("기존 답변을 재사용합니다. 추가 AI 처리 비용이 발생할 수 있습니다.").setNegativeButton("취소",null).setPositiveButton("다시 요청",(d,w)->requestFeedback("analysis_retry")).show()).setEnabled(!analysisLoading);
        if(record.optBoolean("analysisEnabled")&&processing==null)button(analysisLoading?"처리 상태 확인 중…":"종합 피드백 요청",false,()->{if(analysisLoading)return;analysisLoading=true;final String id=runId;api.command("analysis_request",InterviewApi.json("runId",id),(d,e)->{analysisLoading=false;if(destroyed||!screen.equals("result")||!runId.equals(id))return;if(e!=null)setNotice("피드백 상태를 확인하지 못했습니다. 기록을 다시 확인해주세요.");loadRecord(id);});}).setEnabled(!analysisLoading);
    }
    void renderResult(boolean details){render();}
    void records(){add("내 면접 기록",26,ink);button("면접 준비로",false,()->{screen="prep";checkReady();});if(demo){
        List<JSONObject> saved=localStore.list();if(saved.isEmpty())add("아직 저장된 기록이 없습니다.",14,sub);
        for(JSONObject item:saved){String id=item.optString("id"),mode=item.optString("mode");String title=mode.equals("job")?"전공 시험":mode.equals("personality")?"인성 연습":"실전 모의면접";
            String date=new java.text.SimpleDateFormat("MM.dd HH:mm",Locale.KOREA).format(new Date(item.optLong("created_at")));
            button(title+" · "+date,false,()->{stopPlayback();runId=id;practiceMode=mode;record=item;localSaved=true;screen="result";render();});
            button("기록 삭제",false,()->new AlertDialog.Builder(this).setTitle("기록을 삭제할까요?").setMessage("이 기기에 저장된 답변 음성도 삭제됩니다.").setNegativeButton("취소",null).setPositiveButton("삭제",(d,w)->{try{stopPlayback();localStore.delete(id);render();}catch(Exception error){setNotice("기록을 삭제하지 못했습니다.");}}).show());
        }button("모의면접 메뉴",false,()->finish());return;}
        final LinearLayout target=column;final int page=recordPage;api.command("list",InterviewApi.json("page",page),(d,e)->{if(destroyed||!screen.equals("records")||column!=target||page!=recordPage)return;if(e!=null){setNotice("기록을 불러오지 못했습니다.");button("다시 확인",false,()->render());return;}JSONArray runs=d.optJSONArray("runs");if(runs==null||runs.length()==0)add("저장된 면접 기록이 없습니다.",14,sub);else for(int i=0;i<runs.length();i++){JSONObject r=runs.optJSONObject(i);if(r==null)continue;button(r.optString("created_at")+" · 기록 보기",false,()->{runId=r.optString("id");record=null;screen="result";render();loadRecord(runId);});}if(page>0)button("이전 기록",false,()->{recordPage--;render();});if(d.optBoolean("hasMore"))button("다음 기록",false,()->{recordPage++;render();});});}
    void play(String url){playSegment(url,0,Long.MAX_VALUE/1000);}
    void playSegment(String url,long start,long end){stopPlayback();if(!url.startsWith("https://")){setNotice("재생 링크를 다시 확인해주세요.");return;}try{MediaPlayer p=playback=new MediaPlayer();p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());p.setDataSource(url);p.setOnPreparedListener(v->{if(playback!=v)return;long boundary=Math.min(end,v.getDuration());setNotice("답변 음성을 준비하고 있습니다.");recordingPlayback.find(url,start,boundary,offset->{if(playback!=v)return;v.setOnSeekCompleteListener(player->{if(playback!=player)return;player.start();watchPlaybackBoundary(player,boundary);});if(Build.VERSION.SDK_INT>=26)v.seekTo(offset,MediaPlayer.SEEK_CLOSEST);else v.seekTo((int)offset);});});p.setOnErrorListener((v,a,b)->{setNotice("음성을 재생하지 못했습니다. 기록을 다시 열어주세요.");stopPlayback();return true;});p.prepareAsync();}catch(Exception e){setNotice("음성을 재생하지 못했습니다.");stopPlayback();}}
    void watchPlaybackBoundary(MediaPlayer player,long end){if(playback!=player)return;try{if(player.getCurrentPosition()>=end){stopPlayback();return;}}catch(Exception e){stopPlayback();return;}ui.postDelayed(()->watchPlaybackBoundary(player,end),40);}
    void stopPlayback(){for(InterviewAnswerPlayer player:new ArrayList<>(answerPlayers))player.stop();recordingPlayback.cancel();if(playback!=null){playback.release();playback=null;}}
    void checkMedia(){if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.CAMERA,Manifest.permission.RECORD_AUDIO},14);return;}if(!cameraOn)startCamera();testMic();}
    void startCamera(){try{camera.start(this,cameraBox);cameraOn=true;render();if(!demo&&screen.equals("prep"))startPreparationFraming();}catch(Exception e){camera.stop();cameraOn=false;setNotice(demo?"카메라를 열지 못했습니다. 카메라 없이도 면접할 수 있습니다.":"카메라 권한과 설정을 확인해주세요.");}}
    void testMic(){
        stopMic();
        try{
            int size=Math.max(4096,AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT));
            AudioRecord recorder=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,size);
            if(recorder.getState()!=AudioRecord.STATE_INITIALIZED){recorder.release();throw new IllegalStateException();}
            InterviewMicLevel signal=new InterviewMicLevel();signal.calibrate();
            micDetected=false;micCheck=recorder;micNoiseControl.attach(recorder.getAudioSessionId());recorder.startRecording();render();
            setNotice("1초만 조용히 기다려 주세요. 주변 소음을 확인합니다.");
            new Thread(()->{
                short[] samples=new short[1024];
                try{
                    while(micCheck==recorder){
                        int n=recorder.read(samples,0,samples.length);if(n<=0)break;
                        boolean calibrating=signal.calibrating();signal.sample(samples,n);
                        boolean calibrated=calibrating&&!signal.calibrating();
                        if(calibrated&&micCheck==recorder)micNoiseDb=signal.noiseDb();
                        int level=Math.round(signal.level()*100);
                        ui.post(()->{
                            if(micCheck!=recorder)return;
                            if(calibrated)setNotice("평소 목소리로 말해보세요. 음성은 저장·전송하지 않습니다.");
                            if(meter!=null)meter.setProgress(level);if(!calibrating&&level>5)micDetected=true;
                        });
                    }
                }catch(Exception ignored){}
            },"InterviewMicCheck").start();
            ui.postDelayed(()->{if(micCheck==recorder){stopMic();if(screen.equals("prep")){notice=micDetected?"입력이 확인되었습니다. 마이크 확인 완료를 눌러주세요.":"입력이 감지되지 않았습니다. 다시 확인해주세요.";render();}}},10000);
        }catch(Exception e){stopMic();setNotice("마이크 권한과 연결을 확인해주세요.");}
    }
    void stopMic(){AudioRecord r=micCheck;micCheck=null;if(r!=null){try{r.stop();}catch(Exception ignored){}micNoiseControl.close();r.release();}}
    void setNotice(String value){notice=value;if(status!=null&&!destroyed)status.setText(value);if(resultView!=null&&resultView.getParent()!=null)resultView.refreshNotice();if(!demo&&screen.equals("prep")&&preparationView!=null)preparationView.refresh();}
    void back(){if(screen.equals("live")){confirmEnd();return;}if(screen.equals("connecting")||screen.equals("closing")){setNotice("연결 종료를 확인하고 있습니다.");if(call!=null)call.stop(null);return;}finish();}
    @Override public void onBackPressed(){back();}
    @Override public void onRequestPermissionsResult(int code,String[] p,int[] grants){super.onRequestPermissionsResult(code,p,grants);if(destroyed)return;if(code==15){boolean pending=testSkipPermissionPending;testSkipPermissionPending=false;if(!pending||!screen.equals("prep")||!skipPreparationChosen())return;if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED&&checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)startSkippingPreparationForTesting();else setNotice("마이크와 카메라 권한을 허용해야 테스트를 시작할 수 있습니다.");return;}if(grants.length==0||grants[0]!=PackageManager.PERMISSION_GRANTED){setNotice("권한이 허용되지 않았습니다. 기기 설정에서 변경할 수 있습니다.");return;}if(!screen.equals("prep"))return;if(code==11){if(!demo)startPreparationMic();else testMic();return;}if(code==12){startCamera();return;}if(code==14){if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)checkMedia();else setNotice("카메라와 마이크 권한을 모두 허용해주세요.");return;}if(code==10)start();if(code==11)testMic();if(code==12)startCamera();}
    @Override protected void onRestart(){super.onRestart();if(screen.equals("prep")){if(!demo){resetPreparation();}render();}}
    @Override protected void onStop(){cancelAnalysisConsent();if(api!=null&&screen.equals("prep"))api.aiDataConsent=false;cancelTestSkipStart();closeVideoPlayer();stopPreparationFraming();preparationCountdown=-1;stopVideo();super.onStop();if(demo&&screen.equals("live"))end();else stopQuestionAudio();if(questionSpeech!=null)questionSpeech.stop();camera.stop();cameraOn=false;stopMic();stopPlayback();if(call!=null)call.stop("backgrounded");}
    @Override protected void onDestroy(){cancelAnalysisConsent();cancelTestSkipStart();closeVideoPlayer();stopPreparationFraming();stopVideo();destroyed=true;for(InterviewLiveCaptions captions:finishingCaptions)captions.close();finishingCaptions.clear();if(freeApi!=null)freeApi.close();if(answerTone!=null){answerTone.release();answerTone=null;}stopQuestionAudio();if(questionSpeech!=null){questionSpeech.stop();questionSpeech.shutdown();questionSpeech=null;}ui.removeCallbacksAndMessages(null);camera.stop();stopMic();stopPlayback();if(call!=null){NativeInterviewCall c=call;c.stop("closed");ui.postDelayed(()->api.clear(),22000);}else api.clear();super.onDestroy();}
    final class Orb extends View {final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);float amplitude=0;Orb(android.content.Context c){super(c);setContentDescription("AI 면접관");}protected void onDraw(Canvas c){amplitude+=(voiceLevel.level-amplitude)*0.3f;float x=getWidth()/2f,y=getHeight()/2f,r=dp(54)+dp(18)*amplitude;paint.setShader(null);paint.setColor(0x08087d72);c.drawCircle(x,y,r+dp(30),paint);c.drawCircle(x,y,r+dp(15),paint);paint.setShader(new RadialGradient(x-r/3,y-r/3,r*1.6f,new int[]{0xffffffff,0xffdcf7ff,0xff38b8ff,0xff0866df},null,Shader.TileMode.CLAMP));c.drawCircle(x,y,r,paint);if(screen.equals("live")&&!destroyed)postInvalidateDelayed(33);}}
}
