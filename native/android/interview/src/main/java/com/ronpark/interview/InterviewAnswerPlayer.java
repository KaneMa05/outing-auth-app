package com.ronpark.interview;

import android.content.res.ColorStateList;
import android.media.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import android.graphics.drawable.Drawable;

/** Per-answer iPhone controls. Signed audio is consumed only by the student's phone. */
final class InterviewAnswerPlayer extends LinearLayout {
    final InterviewActivity host;final String run;final long originalStart,originalEnd;final Handler ui=new Handler(Looper.getMainLooper());
    final InterviewRecordingPlayback trimmer=new InterviewRecordingPlayback();final Button toggle;final SeekBar seek;final TextView position,total,error;
    MediaPlayer media;int generation;long start,end;boolean closed,loading,prepared,seeking,resumeAfterSeek;
    InterviewAnswerPlayer(InterviewPage page,long start,long end,int index){super(page.host);host=page.host;run=host.runId;originalStart=this.start=start;originalEnd=this.end=end;setOrientation(VERTICAL);
        toggle=new Button(host);toggle.setAllCaps(false);toggle.setTextSize(16);toggle.setTextColor(page.teal);toggle.setBackground(page.background(0xffeaf5f3,14));toggle.setMinimumHeight(page.dp(48));toggle.setTag("interview.playback.toggle."+index);toggle.setOnClickListener(v->toggle());addView(toggle,new LayoutParams(-1,-2));
        seek=new SeekBar(host);seek.setMax(1000);seek.setProgressTintList(ColorStateList.valueOf(page.teal));seek.setThumbTintList(ColorStateList.valueOf(page.teal));seek.setContentDescription("답변 재생 위치");seek.setTag("interview.playback.seek."+index);addView(seek,new LayoutParams(-1,page.dp(44)));
        LinearLayout times=page.row();position=page.text("0:00",12,page.secondary,false);total=page.text(time(end-start),12,page.secondary,false);position.setTypeface(android.graphics.Typeface.MONOSPACE);total.setTypeface(android.graphics.Typeface.MONOSPACE);times.addView(position,new LayoutParams(0,-2,1));times.addView(total);addView(times);
        error=page.text("",12,0xffa32e24,false);error.setVisibility(GONE);addView(error);host.answerPlayers.add(this);refresh();
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onProgressChanged(SeekBar bar,int progress,boolean user){if(user&&prepared)position.setText(time((end-InterviewAnswerPlayer.this.start)*progress/1000));}public void onStartTrackingTouch(SeekBar bar){if(!prepared||media==null)return;seeking=true;resumeAfterSeek=media.isPlaying();media.pause();}public void onStopTrackingTouch(SeekBar bar){if(!prepared||media==null)return;seek(InterviewAnswerPlayer.this.start+(InterviewAnswerPlayer.this.end-InterviewAnswerPlayer.this.start)*bar.getProgress()/1000,resumeAfterSeek);}});
    }
    static String time(long ms){long s=Math.max(0,ms/1000);return String.format(java.util.Locale.ROOT,"%d:%02d",s/60,s%60);}
    void toggle(){if(closed||loading||seeking)return;
        if(prepared&&media!=null){if(media.isPlaying())media.pause();else if(media.getCurrentPosition()>=end-50)seek(start,true);else{host.stopOtherAnswerPlayers(this);media.start();tick();}refresh();return;}
        host.stopOtherAnswerPlayers(this);loading=true;error.setVisibility(GONE);refresh();final int token=++generation;
        host.api.command("get",InterviewApi.json("runId",run),(data,problem)->{if(!valid(token))return;if(problem!=null||data.optJSONObject("recordings")==null){fail();return;}String url=data.optJSONObject("recordings").optString("input");if(!url.startsWith("https://")){fail();return;}prepare(url,token);});
    }
    boolean valid(int token){return !closed&&generation==token&&!host.destroyed&&host.screen.equals("result")&&host.runId.equals(run);}
    void prepare(String url,int token){try{
        MediaPlayer player=media=new MediaPlayer();player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());player.setDataSource(url);
        player.setOnPreparedListener(v->{if(!valid(token)||media!=v)return;long boundary=Math.min(end,v.getDuration());if(boundary<=originalStart){fail();return;}end=boundary;trimmer.find(url,originalStart,boundary,offset->{if(!valid(token)||media!=v)return;start=offset;prepared=true;loading=false;seek(start,true);});});
        player.setOnErrorListener((v,a,b)->{if(valid(token))fail();return true;});player.setOnCompletionListener(v->{if(media==v){position.setText(time(end-start));seek.setProgress(1000);refresh();}});player.prepareAsync();
    }catch(Exception e){fail();}}
    void seek(long offset,boolean resume){if(media==null||!prepared)return;seeking=true;MediaPlayer player=media;player.setOnSeekCompleteListener(v->{if(media!=v||closed)return;seeking=false;if(resume){v.start();tick();}refresh();});if(Build.VERSION.SDK_INT>=26)player.seekTo(Math.max(start,Math.min(end,offset)),MediaPlayer.SEEK_CLOSEST);else player.seekTo((int)Math.max(start,Math.min(end,offset)));}
    void tick(){if(closed||media==null||!prepared)return;try{long at=media.getCurrentPosition();if(at>=end){media.pause();position.setText(time(end-start));seek.setProgress(1000);refresh();return;}if(!seeking){position.setText(time(at-start));seek.setProgress((int)Math.max(0,Math.min(1000,(at-start)*1000/Math.max(1,end-start))));}refresh();if(media.isPlaying())ui.postDelayed(this::tick,100);}catch(Exception e){fail();}}
    void refresh(){boolean playing=false;long at=0;try{playing=prepared&&media!=null&&media.isPlaying();at=prepared&&media!=null?media.getCurrentPosition():0;}catch(Exception ignored){}
        toggle.setText(loading?"음성 불러오는 중…":playing?"일시정지":prepared&&at>=end-50?"다시 듣기":prepared&&at>start?"이어 듣기":"내 답변 듣기");toggle.setEnabled(!loading&&!seeking);toggle.setContentDescription(playing?"일시정지 · 재생 중":toggle.getText());Drawable icon=host.getDrawable(playing?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play);icon.setTint(0xff087d73);icon.setBounds(0,0,host.dp(16),host.dp(16));toggle.setCompoundDrawables(icon,null,null,null);toggle.setCompoundDrawablePadding(host.dp(8));seek.setEnabled(prepared&&!loading);total.setText(time(end-start));
    }
    void fail(){stop();error.setText("녹음을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.");error.setVisibility(VISIBLE);}
    void stop(){generation++;trimmer.cancel();ui.removeCallbacksAndMessages(null);MediaPlayer player=media;media=null;prepared=loading=seeking=false;start=originalStart;end=originalEnd;if(player!=null)player.release();seek.setProgress(0);position.setText("0:00");refresh();}
    void close(){if(closed)return;stop();closed=true;host.answerPlayers.remove(this);}
    @Override protected void onDetachedFromWindow(){close();super.onDetachedFromWindow();}
}
