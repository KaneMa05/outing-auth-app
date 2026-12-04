package com.ronpark.interview;

import android.app.*;
import android.graphics.Color;
import android.view.*;
import android.widget.*;
import java.io.File;

/** Only current-account local paths; no video URL is uploaded or exported. */
final class InterviewVideoControls {
    static File file(InterviewActivity host,String id){try{return InterviewLocalVideo.file(host,host.api.accountId,id);}catch(Exception e){return null;}}
    static boolean exists(InterviewActivity host,String id){File f=file(host,id);return f!=null&&(f.isFile()||new File(f+".recording").isFile()||new File(f+".incomplete").isFile());}
    static void render(InterviewPage page,LinearLayout parent,String id,boolean compact){
        File file=file(page.host,id);boolean ready=file!=null&&file.isFile(),pending=file!=null&&new File(file+".recording").isFile();
        if(!compact&&!exists(page.host,id))return;
        LinearLayout box=compact?page.row():page.card(parent,16,16,0xffffffff,0);
        if(compact)page.add(parent,box,0);else{page.add(box,page.text("면접 영상 · 본인 답변 음성",15,page.ink,true),0);page.add(box,page.text("이 기기에만 저장됩니다.",12,page.secondary,false),6);}
        if(ready){if(compact){TextView play=page.text("영상 보기",14,page.teal,true);play.setMinHeight(page.dp(44));play.setGravity(Gravity.CENTER_VERTICAL);play.setOnClickListener(v->play(page.host,file));box.addView(play,new LinearLayout.LayoutParams(0,-2,1));}else page.action(box,"영상 보기",false,()->play(page.host,file),10);}
        else{TextView notice=page.text(pending?"영상 저장 중":exists(page.host,id)?"녹화 원본 보관 중":"이 기기에 저장된 영상 없음",12,page.secondary,false);notice.setMinHeight(page.dp(44));notice.setGravity(Gravity.CENTER_VERTICAL);box.addView(notice,new LinearLayout.LayoutParams(0,-2,compact?1:0));if(!compact)notice.setLayoutParams(new LinearLayout.LayoutParams(-1,-2));}
        if(exists(page.host,id)){if(compact){TextView menu=page.text("⋯",22,page.teal,true);menu.setGravity(Gravity.CENTER);menu.setContentDescription("영상 관리");box.addView(menu,new LinearLayout.LayoutParams(page.dp(44),page.dp(44)));menu.setOnClickListener(v->{PopupMenu options=new PopupMenu(page.host,menu);options.getMenu().add("영상 삭제").setEnabled(!pending).setOnMenuItemClickListener(item->{delete(page,file,id);return true;});options.show();});}else{TextView remove=page.text("영상 삭제",12,0xffc83232,false);remove.setMinHeight(page.dp(44));remove.setGravity(Gravity.CENTER_VERTICAL);remove.setEnabled(!pending);remove.setOnClickListener(v->delete(page,file,id));page.add(box,remove,4);}}
    }
    static void delete(InterviewPage page,File file,String id){new AlertDialog.Builder(page.host).setTitle("저장된 영상을 삭제할까요?").setMessage("이 기기의 영상만 삭제합니다. 서버의 녹음과 피드백은 유지됩니다.").setNegativeButton("취소",null).setPositiveButton("영상 삭제",(d,w)->{page.host.closeVideoPlayer();boolean removed=file.delete();File partial=new File(file+".incomplete");if(partial.isFile())removed=partial.delete()||removed;if(removed){if(page.host.screen.equals("records")&&page.host.recordsView!=null)page.host.recordsView.renderRows();else page.host.render();}else page.host.setNotice("기기 영상을 삭제하지 못했습니다.");}).show();}
    static void play(InterviewActivity host,File file){
        host.stopPlayback();host.closeVideoPlayer();Dialog dialog=new Dialog(host,android.R.style.Theme_Material_Light_NoActionBar);FrameLayout root=new FrameLayout(host);root.setBackgroundColor(Color.BLACK);VideoView view=new VideoView(host);root.addView(view,new FrameLayout.LayoutParams(-1,-1,Gravity.CENTER));MediaController controls=new MediaController(host);view.setMediaController(controls);Button close=new Button(host);close.setAllCaps(false);close.setText("닫기");FrameLayout.LayoutParams button=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.RIGHT);button.topMargin=host.dp(24);root.addView(close,button);close.setOnClickListener(v->dialog.dismiss());dialog.setContentView(root);host.localVideoDialog=dialog;host.localVideoPlayer=view;dialog.setOnDismissListener(d->{view.stopPlayback();if(host.localVideoDialog==dialog){host.localVideoDialog=null;host.localVideoPlayer=null;}});dialog.show();dialog.getWindow().setLayout(-1,-1);view.setVideoPath(file.getPath());view.setOnPreparedListener(p->view.start());view.setOnErrorListener((v,a,b)->{host.setNotice("영상 재생 상태를 확인하지 못했습니다.");dialog.dismiss();return true;});
    }
}
