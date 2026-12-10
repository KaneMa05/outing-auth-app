package com.ronpark.interview;

import org.json.*;
import android.view.Gravity;
import android.widget.*;
import java.util.*;
import java.io.File;

/** Dated server/local merged rows matching iPhone; all lookups stay account-scoped. */
final class InterviewRecordsView extends InterviewPage {
    final LinearLayout rows;final TextView state;JSONArray server=new JSONArray();boolean more;final int page;
    static final class Entry {String id,state="";Date date;boolean remote,fixed;Entry(String id){this.id=id;}}
    InterviewRecordsView(InterviewActivity host){super(host);page=host.recordPage;LinearLayout body=scroll();LinearLayout heading=row();heading.addView(text("내 면접 기록",25,ink,true),new LayoutParams(0,-2,1));TextView refresh=text("↻",24,teal,true);refresh.setContentDescription("기록 새로고침");refresh.setGravity(Gravity.CENTER);refresh.setOnClickListener(v->load());heading.addView(refresh,new LayoutParams(dp(44),dp(44)));add(body,heading,0);add(body,text("날짜를 누르면 질문·답변·피드백을 확인할 수 있습니다.",13,secondary,false),12);state=text("기록을 불러오고 있습니다.",14,secondary,false);add(body,state,16);rows=column();add(body,rows,0);load();}
    void load(){state.setVisibility(VISIBLE);state.setText("기록을 불러오고 있습니다.");if(BuildConfig.DEBUG&&host.fixtureScreens){renderRows();return;}host.api.command("list",InterviewApi.json("page",page),(data,error)->{if(host.destroyed||host.recordsView!=this||!host.screen.equals("records"))return;if(error!=null){state.setText("기록을 불러오지 못했습니다. 새로고침을 눌러주세요.");return;}server=data.optJSONArray("runs");if(server==null)server=new JSONArray();more=data.optBoolean("hasMore");renderRows();});}
    void renderRows(){
        rows.removeAllViews();state.setVisibility(GONE);Map<String,Entry> merged=new HashMap<>();
        try{File[] files=InterviewLocalVideo.directory(host,host.api.accountId).listFiles();if(files!=null)for(File file:files){String id=file.getName().replaceFirst("\\.mp4(?:\\.(?:recording|incomplete))?$","");try{InterviewApprovedAudio.uuid(id);}catch(Exception bad){continue;}Entry entry=merged.get(id);if(entry==null){entry=new Entry(id);entry.date=new Date(file.lastModified());merged.put(id,entry);}}}catch(Exception ignored){}
        for(int i=0;i<server.length();i++){JSONObject row=server.optJSONObject(i);if(row==null)continue;String id=row.optString("id").toLowerCase(Locale.ROOT);if(id.isEmpty())continue;Entry entry=merged.get(id);if(entry==null)entry=new Entry(id);entry.remote=true;entry.state=row.optString("state");entry.fixed=row.optString("test_scenario_id").equals("fixed-voice-v1");Date date=InterviewPresentation.date(row.optString("created_at"));if(date!=null)entry.date=date;merged.put(id,entry);}
        java.util.List<Entry> entries=new ArrayList<>(merged.values());entries.sort((a,b)->{long left=a.date==null?Long.MIN_VALUE:a.date.getTime(),right=b.date==null?Long.MIN_VALUE:b.date.getTime();int comparison=Long.compare(right,left);return comparison==0?a.id.compareTo(b.id):comparison;});
        if(entries.isEmpty())add(rows,text("저장된 면접 기록이 없습니다.",14,secondary,false),20);
        for(Entry entry:entries){LinearLayout box=card(rows,16,16,0xffffffff,12);LinearLayout heading=row(),titles=column();add(titles,text(InterviewPresentation.dateTitle(entry.date),17,ink,true),0);add(titles,text(InterviewPresentation.recordSubtitle(entry.state,entry.fixed,entry.remote),12,entry.fixed?teal:secondary,false),5);heading.addView(titles,new LayoutParams(0,-2,1));heading.setMinimumHeight(dp(44));if(entry.remote){heading.addView(text("›",20,secondary,true));heading.setContentDescription(InterviewPresentation.dateTitle(entry.date)+" · 기록 보기");heading.setOnClickListener(v->{host.record=null;host.deliveryFailureNotice="";host.notice="";host.runId=entry.id;host.screen="result";host.render();if(!(BuildConfig.DEBUG&&host.fixtureScreens))host.loadRecord(entry.id);});}add(box,heading,0);android.view.View divider=new android.view.View(host);divider.setBackgroundColor(0xffe5e9ec);LayoutParams line=new LayoutParams(-1,dp(1));line.topMargin=dp(8);box.addView(divider,line);InterviewVideoControls.render(this,box,entry.id,true);}
        add(rows,text("영상은 녹화한 기기에서만 볼 수 있습니다.",12,secondary,false),12);LinearLayout buttons=row();add(rows,buttons,12);
        if(page>0)action(buttons,"이전 기록",false,()->{host.recordPage--;host.render();},0).setLayoutParams(new LayoutParams(0,-2,1));if(more)action(buttons,"다음 기록",false,()->{host.recordPage++;host.render();},0).setLayoutParams(new LayoutParams(0,-2,1));action(rows,"면접 준비로",false,()->host.checkReady(),12);
    }
}
