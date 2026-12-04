package com.ronpark.interview;

import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;

/** Android rendering of iOS InterviewEnvironmentPanel; no web renderer or media upload. */
final class InterviewPreparationView extends LinearLayout {
    final InterviewActivity host;
    final int builtStep;final boolean builtSkipAvailable,builtSkipSelected;
    final int teal=0xff087d73,ink=0xff152c43,secondary=0xff65778a,tint=0xffedf6f5;
    TextView title,instruction,footer,connection,cameraHint,cameraBadge,countdown;
    Button repeat,confirm,start,cameraToggle;ProgressBar micMeter,framingMeter;
    Guide guide;TextView permissionSettings;Button skipStart;TextView skipStatus;

    InterviewPreparationView(InterviewActivity host){
        super(host);this.host=host;builtStep=Math.min(2,host.preparationStage);builtSkipAvailable=host.canSkipPreparationForTesting();builtSkipSelected=host.skipPreparationChosen();setOrientation(VERTICAL);setBackgroundColor(0xfff6f8fa);
        LinearLayout navigation=row();navigation.setGravity(Gravity.CENTER_VERTICAL);navigation.setPadding(dp(12),0,dp(12),0);addView(navigation,new LayoutParams(-1,dp(48)));
        TextView back=label("돌아가기",15,teal,false);back.setGravity(Gravity.CENTER_VERTICAL);back.setMinHeight(dp(44));back.setOnClickListener(v->host.back());navigation.addView(back,new LayoutParams(dp(76),-1));
        TextView name=label("모의면접",17,ink,true);name.setGravity(Gravity.CENTER);navigation.addView(name,new LayoutParams(0,-1,1));
        TextView menu=label("⋯",28,teal,false);menu.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);menu.setContentDescription("면접 안내와 기록");menu.setOnClickListener(v->{PopupMenu popup=new PopupMenu(host,menu);popup.getMenu().add("면접 안내").setOnMenuItemClickListener(item->{showInfo();return true;});popup.getMenu().add("내 면접 기록").setOnMenuItemClickListener(item->{host.preparationRecords();return true;});if(!host.ready)popup.getMenu().add("연결 다시 확인").setOnMenuItemClickListener(item->{host.checkReady();return true;});popup.show();});navigation.addView(menu,new LayoutParams(dp(76),-1));
        if(builtSkipAvailable){CheckBox skip=new CheckBox(host);skip.setText("테스트 계정 · 준비 점검 생략");skip.setTextSize(14);skip.setTextColor(teal);skip.setChecked(builtSkipSelected);skip.setPadding(dp(20),dp(8),dp(16),dp(8));skip.setTag("interview.test.skip-preparation");skip.setOnCheckedChangeListener((button,checked)->host.selectPreparationSkipForTesting(checked));addView(skip,new LayoutParams(-1,-2));}
        if(builtSkipSelected){LinearLayout body=column();body.setPadding(dp(24),dp(32),dp(24),dp(24));addView(body,new LayoutParams(-1,0,1));TextView title=label("실전 모의면접",27,ink,true);add(body,title,0);add(body,label("테스트용 준비 점검 생략이 선택되었습니다.",15,teal,true),16);add(body,label("스피커·마이크 입력·자세 점검을 생략합니다. 마이크와 카메라 권한·연결을 확인한 뒤 랜덤 면접을 시작합니다.",14,secondary,false),14);add(body,label("총 10회 · 가능 "+(host.remainingTotal==null?"확인 중":host.remainingTotal)+"회",14,ink,false),18);host.cameraBox=new FrameLayout(host);host.cameraBox.setVisibility(GONE);body.addView(host.cameraBox,new LayoutParams(1,1));skipStatus=label("",13,secondary,false);add(body,skipStatus,16);skipStart=button("테스트 면접 시작",true,host::startSkippingPreparationForTesting);skipStart.setTag("interview.test.skip-start");add(body,skipStart,20,52);setOnApplyWindowInsetsListener((v,insets)->{setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});requestApplyInsets();refresh();return;}
        ScrollView scroll=new ScrollView(host);scroll.setFillViewport(true);scroll.setClipToPadding(false);addView(scroll,new LayoutParams(-1,0,1));
        LinearLayout body=column();body.setPadding(dp(16),dp(8),dp(16),dp(16));scroll.addView(body,new ScrollView.LayoutParams(-1,-1));
        TextView local=label("면접 영상과 본인 답변 음성을 이 기기에 저장합니다.",11,secondary,false);local.setGravity(Gravity.CENTER);add(body,local,5);
        TextView heading=label("면접 준비 · "+(step()+1)+"/3",17,ink,true);heading.setGravity(Gravity.CENTER);add(body,heading,10);
        LinearLayout steps=row();add(body,steps,8);String[] labels={"스피커","마이크","카메라"};String[] icons={"◖","♩","▱"};
        for(int i=0;i<3;i++){final int index=i;boolean passed=i==0?host.preparationStage>0:i==1?host.micConfirmed:host.framingPolicy.ready(SystemClock.elapsedRealtime());Button pill=button((passed?"✓  ":"")+labels[i],false,()->{if(index==0)host.playPreparationSpeaker();else if(index==1)host.preparationMicrophone();else host.preparationCamera();});if(!passed){android.graphics.drawable.Drawable icon=host.getDrawable(i==0?R.drawable.interview_speaker:i==1?R.drawable.interview_mic:R.drawable.interview_camera);icon.setTint(i==step()?teal:secondary);icon.setBounds(0,0,dp(14),dp(14));pill.setCompoundDrawables(icon,null,null,null);pill.setCompoundDrawablePadding(dp(4));}pill.setTextSize(13);pill.setTypeface(null,i==step()?Typeface.BOLD:Typeface.NORMAL);pill.setBackground(shape(passed||i==step()?0xffe4f2ef:0xfffdfefe,24));pill.setTextColor(passed||i==step()?teal:secondary);pill.setEnabled(!host.speakerPlaying&&(i==0||i==1&&host.preparationStage>0||i==2&&step()==2)&&host.preparationCountdown<0);pill.setContentDescription(labels[i]+(passed?" · 완료":" · 확인 필요"));LayoutParams lp=new LayoutParams(0,dp(40),1);if(i>0)lp.leftMargin=dp(8);steps.addView(pill,lp);}
        if(step()<2)audioCard(body);else cameraCard(body);
        connection=label("",12,secondary,false);connection.setGravity(Gravity.CENTER);connection.setPadding(dp(10),dp(8),dp(10),dp(8));connection.setBackground(shape(0xfffff3e5,12));add(body,connection,8);connection.setOnClickListener(v->host.checkReady());
        if(step()==2){start=button("면접 시작하기  →",true,()->host.preparationStartOrCancel());add(body,start,8,46);footer=label("점검 영상은 저장·전송되지 않습니다.",11,secondary,false);}else footer=label(step()==0?"소리를 확인하면 마이크 점검으로 이어집니다.":"문장을 읽고 ‘마이크 확인’을 누르면 카메라 점검으로 이어집니다.",12,secondary,false);
        footer.setGravity(Gravity.CENTER);footer.setPadding(0,dp(8),0,dp(8));add(body,footer,3);refresh();
        setOnApplyWindowInsetsListener((v,insets)->{setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});requestApplyInsets();
    }
    int step(){return builtStep;}
    void audioCard(LinearLayout body){
        LinearLayout card=column();card.setGravity(Gravity.CENTER);card.setPadding(dp(20),dp(26),dp(20),dp(24));card.setBackground(shape(0xffffffff,24));LayoutParams cardLp=new LayoutParams(-1,0,1);cardLp.topMargin=dp(10);body.addView(card,cardLp);
        FrameLayout circle=new FrameLayout(host);circle.setBackground(shape(0xffeaf5f3,64));ImageView icon=new ImageView(host);icon.setImageResource(step()==0?R.drawable.interview_speaker:R.drawable.interview_mic);icon.setImageTintList(ColorStateList.valueOf(teal));FrameLayout.LayoutParams imageLp=new FrameLayout.LayoutParams(dp(60),dp(60),Gravity.CENTER);circle.addView(icon,imageLp);card.addView(circle,new LayoutParams(dp(128),dp(128)));
        title=label(step()==0?"스피커 소리를 확인해주세요":"목소리를 확인해주세요",22,ink,true);title.setGravity(Gravity.CENTER);add(card,title,24);
        instruction=label("",14,secondary,false);instruction.setGravity(Gravity.CENTER);instruction.setLineSpacing(dp(3),1);instruction.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(card,instruction,8);
        if(step()==1){micMeter=new ProgressBar(host,null,android.R.attr.progressBarStyleHorizontal);micMeter.setMax(100);micMeter.setProgressTintList(ColorStateList.valueOf(teal));micMeter.setProgressBackgroundTintList(ColorStateList.valueOf(0xffe4eceb));micMeter.setContentDescription("마이크 입력 크기");add(card,micMeter,12,5);
            TextView example=label("“안녕하세요. 차분하고 또렷한 목소리로 면접에 참여하겠습니다.”",18,ink,true);example.setGravity(Gravity.CENTER);example.setLineSpacing(dp(4),1);example.setPadding(dp(12),dp(12),dp(12),dp(12));example.setBackground(shape(0xfff0f8f6,12));add(card,example,12);
        }
        LinearLayout buttons=row();add(card,buttons,12);repeat=button(step()==0?"▶  다시 듣기":"다시 읽기",false,()->{if(step()==0)host.playPreparationSpeaker();else host.preparationMicrophone();});confirm=button(step()==0?"✓  잘 들립니다":"✓  마이크 확인",false,()->{if(step()==0)host.confirmPreparationSpeaker();else host.confirmPreparationMicrophone();});LayoutParams a=new LayoutParams(0,dp(40),1),b=new LayoutParams(0,dp(40),1);b.leftMargin=dp(8);buttons.addView(repeat,a);buttons.addView(confirm,b);
        if(step()==1&&host.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){TextView settings=permissionSettings=label("설정에서 권한 허용",14,teal,true);settings.setMinHeight(dp(44));settings.setGravity(Gravity.CENTER);settings.setOnClickListener(v->host.openPreparationSettings());add(card,settings,6);}
    }
    void cameraCard(LinearLayout body){
        int height=240;FrameLayout preview=host.cameraBox=new FrameLayout(host);preview.setBackground(shape(0xff21333d,22));preview.setClipToOutline(true);LayoutParams lp=new LayoutParams(dp(height*.75f),dp(height));lp.gravity=Gravity.CENTER_HORIZONTAL;lp.topMargin=dp(10);body.addView(preview,lp);if(host.cameraOn)host.camera.attach(preview);
        guide=new Guide();preview.addView(guide,new FrameLayout.LayoutParams(-1,-1));
        cameraBadge=label("●  얼굴 · 어깨 · 상반신",11,0xffffffff,false);cameraBadge.setGravity(Gravity.CENTER);cameraBadge.setPadding(dp(10),dp(5),dp(10),dp(5));cameraBadge.setBackground(shape(0x55000000,18));FrameLayout.LayoutParams badge=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.CENTER_HORIZONTAL);badge.topMargin=dp(10);preview.addView(cameraBadge,badge);
        LinearLayout feedback=column();feedback.setPadding(dp(10),dp(7),dp(10),dp(7));feedback.setBackground(shape(0xaa000000,8));cameraHint=label("",11,0xffffffff,true);cameraHint.setGravity(Gravity.CENTER);feedback.addView(cameraHint);framingMeter=new ProgressBar(host,null,android.R.attr.progressBarStyleHorizontal);framingMeter.setMax(100);framingMeter.setProgressTintList(ColorStateList.valueOf(0xff43d27f));add(feedback,framingMeter,4,3);FrameLayout.LayoutParams hint=new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM);hint.setMargins(dp(8),0,dp(8),dp(8));preview.addView(feedback,hint);
        countdown=label("",60,0xffffffff,true);countdown.setGravity(Gravity.CENTER);countdown.setBackground(shape(0x66000000,64));FrameLayout.LayoutParams count=new FrameLayout.LayoutParams(dp(104),dp(104),Gravity.CENTER);preview.addView(countdown,count);
        title=label("상반신을 테두리에 맞춰주세요",15,ink,true);title.setGravity(Gravity.CENTER);add(body,title,12);instruction=label("자세 확인이 끝나면 3초 뒤 면접이 시작됩니다.",12,secondary,false);instruction.setGravity(Gravity.CENTER);add(body,instruction,6);cameraToggle=button(host.cameraOn?"카메라 끄기":"카메라 켜기",false,()->host.preparationCamera());add(body,cameraToggle,8,40);
        if(host.checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){Button settings=button("설정에서 권한 허용",false,()->host.openPreparationSettings());permissionSettings=settings;add(body,settings,6,40);}
    }
    void refresh(){if(builtSkipSelected){skipStart.setText(host.testSkipStarting?"카메라·마이크 연결 중…":"테스트 면접 시작");skipStart.setEnabled(host.skipPreparationChosen()&&!host.testSkipStarting&&!host.testSkipPermissionPending);skipStatus.setText(host.testSkipStarting?"카메라를 연결하고 있습니다.":host.notice);return;}
        if(step()==0){instruction.setText(host.speakerPlaying?"AI 안내 음성이 자동으로 재생됩니다. 끝까지 듣고 ‘잘 들립니다’를 눌러주세요.":host.speakerPlayed?"출력: "+host.preparationOutput()+" · 음량 버튼으로 소리를 조절하세요.":host.notice);repeat.setText(host.speakerPlaying?"자동 재생 중…":"▶  다시 듣기");repeat.setEnabled(!host.speakerPlaying);confirm.setEnabled(host.speakerPlayed&&!host.speakerPlaying);}
        else if(step()==1){instruction.setText(host.micDetected?"마이크 입력이 확인됐습니다. 다 읽으셨으면 ‘마이크 확인’을 눌러주세요.":host.micCalibrating?"마이크를 준비하고 있습니다. 잠시 기다려주세요.":host.micCheck!=null?"아래 문장을 읽으며 입력 표시가 움직이는지 확인해주세요.":host.notice);micMeter.setProgress(host.preparationMicLevel);confirm.setEnabled(host.micDetected);}
        else {boolean passed=host.framingPolicy.ready(SystemClock.elapsedRealtime());title.setText(passed?"준비가 끝났어요":"상반신을 테두리에 맞춰주세요");cameraHint.setText(host.cameraOn?(passed?"자세 확인 완료 · 잠시 그대로 있어주세요.":host.framingPolicy.hint):"내 모습 미리보기");cameraBadge.setText(passed?"●  자세 확인 완료":"●  얼굴 · 어깨 · 상반신");float progress=host.framingPolicy.progress(SystemClock.elapsedRealtime());framingMeter.setVisibility(progress>0?VISIBLE:GONE);framingMeter.setProgress(Math.round(progress*100));guide.ready=passed;guide.invalidate();boolean counting=host.preparationCountdown>=0;countdown.setVisibility(counting?VISIBLE:GONE);countdown.setText(counting?String.valueOf(host.preparationCountdown):"");cameraToggle.setText(host.cameraOn?"카메라 끄기":"카메라 켜기");cameraToggle.setEnabled(!counting);start.setText(counting?"시작 취소 · "+host.preparationCountdown:"면접 시작하기  →");start.setEnabled(counting||host.ready&&passed);start.setAlpha(start.isEnabled()?1:.4f);instruction.setText(counting?"얼굴·어깨·상반신 위치를 유지해주세요. 잠시 후 면접이 시작됩니다.":"자세 확인이 끝나면 3초 뒤 면접이 시작됩니다.");}
        if(permissionSettings!=null)permissionSettings.setVisibility(host.checkSelfPermission(step()==1?Manifest.permission.RECORD_AUDIO:Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED?GONE:VISIBLE);
        connection.setVisibility(!host.ready?VISIBLE:GONE);connection.setText(host.notice+"  다시 확인");
    }
    void showInfo(){new android.app.AlertDialog.Builder(host).setTitle("면접 안내").setMessage("직무 3개 → 인성 2개\n직무 꼬리질문 최대 1개 · 인성 최대 2개\n\n예정된 질문을 마치면 마지막 답변을 듣고 ‘수고하셨습니다’라는 인사와 함께 종료합니다.\n\n총 10회 · 가능 "+(host.remainingTotal==null?"확인 중":host.remainingTotal)+"회\n시작 후 중단한 면접도 이용 횟수에 포함됩니다.\n\n이어폰 사용을 권장합니다. 음성과 대화 기록은 수강 종료 후 30일까지 보관합니다. 확정 점수는 부여하지 않습니다.").setPositiveButton("닫기",null).show();}
    int dp(float value){return host.dp(value);}
    LinearLayout column(){LinearLayout l=new LinearLayout(host);l.setOrientation(VERTICAL);return l;}
    LinearLayout row(){LinearLayout l=new LinearLayout(host);l.setOrientation(HORIZONTAL);return l;}
    TextView label(String value,int size,int color,boolean bold){TextView t=new TextView(host);t.setText(value);t.setTextSize(size);t.setTextColor(color);t.setIncludeFontPadding(false);if(bold)t.setTypeface(null,Typeface.BOLD);return t;}
    GradientDrawable shape(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    Button button(String title,boolean primary,Runnable action){Button b=new Button(host);b.setText(title);b.setAllCaps(false);b.setTextSize(14);b.setTypeface(null,Typeface.NORMAL);b.setTextColor(primary?0xffffffff:teal);b.setBackground(shape(primary?teal:tint,primary?16:12));b.setMinHeight(0);b.setMinimumHeight(0);b.setPadding(dp(6),0,dp(6),0);b.setOnClickListener(v->action.run());return b;}
    void add(LinearLayout parent,View view,int top){add(parent,view,top,-2);}
    void add(LinearLayout parent,View view,int top,int height){LayoutParams lp=new LayoutParams(-1,height<0?height:dp(height));lp.topMargin=dp(top);parent.addView(view,lp);}
    final class Guide extends View {
        final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);final Path path=new Path();boolean ready;
        Guide(){super(host);setContentDescription("얼굴·어깨·상반신 카메라 가이드");}
        float x(float n){return n*getWidth();}float y(float n){return n*getHeight();}
        @Override protected void onDraw(Canvas canvas){path.reset();path.moveTo(x(.5f),y(.1f));path.cubicTo(x(.63f),y(.1f),x(.67f),y(.14f),x(.67f),y(.23f));path.cubicTo(x(.67f),y(.3f),x(.66f),y(.33f),x(.61f),y(.36f));path.lineTo(x(.61f),y(.39f));path.cubicTo(x(.72f),y(.4f),x(.84f),y(.42f),x(.85f),y(.48f));path.lineTo(x(.89f),y(.91f));path.lineTo(x(.11f),y(.91f));path.lineTo(x(.15f),y(.48f));path.cubicTo(x(.16f),y(.42f),x(.28f),y(.4f),x(.39f),y(.39f));path.lineTo(x(.39f),y(.36f));path.cubicTo(x(.34f),y(.33f),x(.33f),y(.3f),x(.33f),y(.23f));path.cubicTo(x(.33f),y(.14f),x(.37f),y(.1f),x(.5f),y(.1f));path.close();paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(dp(2));paint.setColor(ready?0xee43d27f:0xaaffffff);paint.setPathEffect(new DashPathEffect(new float[]{dp(7),dp(5)},0));canvas.drawPath(path,paint);}
    }
}
