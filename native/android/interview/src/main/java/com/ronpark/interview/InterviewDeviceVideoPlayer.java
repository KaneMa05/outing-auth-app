package com.ronpark.interview;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.media.MediaPlayer;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.File;
import java.util.Locale;

/** Persistent phone-only movie controls; seeking never changes the saved movie or its timeline. */
final class InterviewDeviceVideoPlayer extends LinearLayout {
    final VideoView video;final SeekBar seek;final Button toggle;final TextView current,total,message;
    final Handler ui=new Handler(Looper.getMainLooper());MediaPlayer media;
    boolean prepared,closed,dragging,seeking,resumeAfterSeek,completed;int duration;
    final Runnable failed;
    InterviewDeviceVideoPlayer(Context context,Runnable dismiss,Runnable failed){super(context);this.failed=failed;setOrientation(VERTICAL);setBackgroundColor(Color.BLACK);
        LinearLayout heading=new LinearLayout(context);heading.setGravity(Gravity.CENTER_VERTICAL);heading.setPadding(dp(16),0,dp(12),0);addView(heading,new LayoutParams(-1,dp(56)));
        TextView title=label("면접 영상",17);heading.addView(title,new LayoutParams(0,-2,1));Button close=new Button(context);close.setAllCaps(false);close.setText("닫기");close.setTextColor(Color.WHITE);close.setBackgroundColor(Color.TRANSPARENT);close.setOnClickListener(v->dismiss.run());heading.addView(close,new LayoutParams(dp(64),-1));
        FrameLayout picture=new FrameLayout(context);addView(picture,new LayoutParams(-1,0,1));video=new VideoView(context);video.setContentDescription("이 기기에 저장된 면접 영상");picture.addView(video,new FrameLayout.LayoutParams(-1,-1,Gravity.CENTER));
        LinearLayout controls=new LinearLayout(context);controls.setOrientation(VERTICAL);controls.setPadding(dp(16),dp(12),dp(16),dp(20));controls.setBackgroundColor(0xff172128);addView(controls,new LayoutParams(-1,-2));
        seek=new SeekBar(context);seek.setMax(1000);seek.setEnabled(false);seek.setProgressTintList(ColorStateList.valueOf(0xff60d2c3));seek.setThumbTintList(ColorStateList.valueOf(0xff60d2c3));seek.setContentDescription("영상 재생 위치");seek.setTag("interview.video.seek");controls.addView(seek,new LayoutParams(-1,dp(44)));
        LinearLayout times=new LinearLayout(context);current=label("0:00",12);total=label("0:00",12);times.addView(current,new LayoutParams(0,-2,1));times.addView(total);controls.addView(times,new LayoutParams(-1,-2));
        toggle=new Button(context);toggle.setAllCaps(false);toggle.setTextColor(Color.WHITE);android.graphics.drawable.GradientDrawable buttonBackground=new android.graphics.drawable.GradientDrawable();buttonBackground.setColor(0xff087d73);buttonBackground.setCornerRadius(dp(12));toggle.setBackground(buttonBackground);toggle.setText("영상 불러오는 중…");toggle.setEnabled(false);toggle.setTag("interview.video.toggle");toggle.setOnClickListener(v->toggle());LayoutParams button=new LayoutParams(-1,dp(52));button.topMargin=dp(8);controls.addView(toggle,button);
        message=label("",12);message.setVisibility(GONE);controls.addView(message,new LayoutParams(-1,-2));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar view,int value,boolean user){if(user)current.setText(time((long)duration*value/1000));}
            public void onStartTrackingTouch(SeekBar view){if(!prepared||closed)return;dragging=true;resumeAfterSeek=video.isPlaying();video.pause();ui.removeCallbacksAndMessages(null);refresh();}
            public void onStopTrackingTouch(SeekBar view){if(!prepared||closed)return;dragging=false;seekToPosition((int)((long)duration*view.getProgress()/1000),resumeAfterSeek);}
        });
        video.setOnPreparedListener(player->{if(closed)return;media=player;prepared=true;duration=Math.max(1,player.getDuration());player.setOnSeekCompleteListener(p->{if(closed||media!=p)return;seeking=false;if(resumeAfterSeek&&video.getCurrentPosition()<duration){video.start();tick();}refresh();});video.start();tick();refresh();});
        video.setOnCompletionListener(player->{if(closed)return;completed=true;current.setText(time(duration));seek.setProgress(1000);ui.removeCallbacksAndMessages(null);refresh();});
        video.setOnErrorListener((player,a,b)->{if(!closed){prepared=false;ui.removeCallbacksAndMessages(null);toggle.setText("재생할 수 없습니다");toggle.setEnabled(false);seek.setEnabled(false);message.setText("영상을 불러오지 못했습니다. 닫은 뒤 다시 확인해주세요.");message.setVisibility(VISIBLE);failed.run();}return true;});
        setOnApplyWindowInsetsListener((v,insets)->{setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});
    }
    int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    TextView label(String text,int size){TextView label=new TextView(getContext());label.setText(text);label.setTextSize(size);label.setTextColor(Color.WHITE);return label;}
    static String time(long ms){long seconds=Math.max(0,ms/1000);return String.format(Locale.ROOT,"%d:%02d",seconds/60,seconds%60);}
    void open(File file){if(!closed)video.setVideoPath(file.getPath());}
    void toggle(){if(!prepared||closed||seeking||dragging)return;if(video.isPlaying()){video.pause();ui.removeCallbacksAndMessages(null);}else if(completed||video.getCurrentPosition()>=duration-50)seekToPosition(0,true);else{video.start();tick();}refresh();}
    void seekToPosition(int position,boolean resume){if(!prepared||closed||media==null)return;video.pause();ui.removeCallbacksAndMessages(null);seeking=true;completed=false;resumeAfterSeek=resume;int target=Math.max(0,Math.min(duration,position));current.setText(time(target));seek.setProgress((int)((long)target*1000/duration));refresh();if(Build.VERSION.SDK_INT>=26)media.seekTo(target,MediaPlayer.SEEK_CLOSEST);else media.seekTo(target);}
    void tick(){if(closed||!prepared||dragging||seeking)return;ui.removeCallbacksAndMessages(null);int at=video.getCurrentPosition();current.setText(time(at));seek.setProgress((int)Math.max(0,Math.min(1000,(long)at*1000/duration)));refresh();if(video.isPlaying())ui.postDelayed(this::tick,100);}
    void refresh(){if(closed)return;total.setText(time(duration));seek.setEnabled(prepared&&!seeking);toggle.setEnabled(prepared&&!seeking&&!dragging);toggle.setAlpha(toggle.isEnabled()?1:.5f);toggle.setText(seeking?"이동 중…":video.isPlaying()?"일시정지":completed?"다시 재생":"재생");}
    void close(){if(closed)return;closed=true;prepared=false;ui.removeCallbacksAndMessages(null);media=null;video.stopPlayback();}
    @Override protected void onDetachedFromWindow(){close();super.onDetachedFromWindow();}
}
