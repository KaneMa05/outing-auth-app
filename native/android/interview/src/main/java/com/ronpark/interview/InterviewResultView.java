package com.ronpark.interview;

import android.widget.*;
import java.util.*;
import org.json.*;

/** iPhone feedback order, collapsed transcripts/evidence and per-question recorded-answer controls. */
final class InterviewResultView extends InterviewPage {
    final LinearLayout summary,video;final TextView notice;final java.util.List<Runnable> feedbackRefreshes=new ArrayList<>();final String id;
    InterviewResultView(InterviewActivity host){super(host);id=host.runId;LinearLayout body=scroll();
        add(body,text(host.deliveryFailureNotice.isEmpty()?"면접 피드백":"면접이 중단되었어요",32,ink,true),0);
        if(!host.deliveryFailureNotice.isEmpty())add(card(body,14,14,0xfffff0ed,14),text(host.deliveryFailureNotice,14,0xffa32e24,false),0);
        JSONObject run=host.record==null?null:host.record.optJSONObject("run");if(run!=null&&run.optString("test_scenario_id").equals("fixed-voice-v1"))add(body,text("고정 질문 음성 테스트 기록 · AI 꼬리질문 생성 검증 대상 아님",12,teal,false),12);
        video=column();add(body,video,18);InterviewVideoControls.render(this,video,id,false);
        add(body,text("내 답변을 듣고, 다음 면접을 준비해요.",15,secondary,false),18);
        summary=column();add(body,summary,18);renderSummary();
        if(host.record==null)add(body,text("녹음과 답변을 정리하고 있어요.",14,secondary,false),18);
        else{if(run!=null&&run.optBoolean("recording_partial"))add(body,text("일부 음성 기록이 누락되었습니다.",12,secondary,false),12);JSONArray turns=run==null?null:run.optJSONArray("turns");if(turns!=null)for(int i=0;i<turns.length();i++){JSONObject turn=turns.optJSONObject(i);if(turn!=null)turn(body,turn,i);}}
        add(body,text("확정 성적이나 합격 판단이 아닌 학습용 피드백입니다.",12,secondary,false),18);
        action(body,"결과 새로고침",false,()->host.loadRecord(id),18);action(body,"면접 준비로",false,()->host.checkReady(),12);action(body,"내 면접 기록",false,()->host.preparationRecords(),12);
        notice=text("",12,secondary,false);notice.setPadding(dp(14),dp(14),dp(14),dp(14));notice.setBackground(background(0xffe5f0ef,16));add(body,notice,20);refreshNotice();
        LinearLayout bottom=column();bottom.setPadding(dp(24),dp(12),dp(24),dp(12));bottom.setBackgroundColor(0xf2f6f8fa);action(bottom,"모의면접 목록으로",true,host::finish,0);addView(bottom,new LayoutParams(-1,-2));
    }
    JSONObject report(){JSONObject processing=host.record==null?null:host.record.optJSONObject("processing");return processing==null?null:processing.optJSONObject("report");}
    JSONObject feedback(){JSONObject report=report();return report==null?null:report.optJSONObject("analysis");}
    void refreshNotice(){notice.setText(host.notice);notice.setVisibility(host.notice.isEmpty()?GONE:VISIBLE);}
    JSONObject job(String turnId){JSONObject report=report();JSONArray jobs=report==null?null:report.optJSONArray("jobFeedback");if(jobs!=null)for(int i=0;i<jobs.length();i++){JSONObject group=jobs.optJSONObject(i);JSONArray ids=group==null?null:group.optJSONArray("turnIds");if(ids!=null)for(int n=0;n<ids.length();n++)if(turnId.equals(ids.optString(n)))return group;}return null;}
    void refreshFeedback(){renderSummary();for(Runnable update:new ArrayList<>(feedbackRefreshes))update.run();video.removeAllViews();InterviewVideoControls.render(this,video,id,false);}
    void renderSummary(){
        summary.removeAllViews();if(host.record==null||!host.record.optBoolean("analysisEnabled"))return;
        LinearLayout box=card(summary,16,18,0xffffffff,0);add(box,text("면접 종합 피드백",17,ink,true),0);InterviewPresentation.Status status=new InterviewPresentation.Status(host.record.optJSONObject("processing"));
        if(status.feedback!=null){android.util.Log.i("InterviewSafe","feedback_available state="+status.state);add(box,text(InterviewPresentation.text(status.feedback.optString("summary")),14,ink,false),12);disclosure(box,"상세 피드백 보기","feedback.details",target->categories(target,status.feedback,null));}
        if(!status.complete()&&(status.processing!=null||host.analysisLoading)){
            add(box,text(host.analysisLoading?"피드백을 다시 준비하고 있어요":status.title(),14,ink,true),14);add(box,text(status.detail(status.poll()),14,secondary,false),8);
            action(box,"결과 다시 확인",false,()->host.loadRecord(id),12).setEnabled(!host.analysisLoading);
            if(status.retry())action(box,host.analysisLoading?"피드백 요청 중…":"피드백 다시 만들기",true,()->new android.app.AlertDialog.Builder(host).setTitle("피드백을 다시 만들까요?").setMessage("이 면접의 저장된 녹음과 답변으로 피드백을 다시 만듭니다.").setNegativeButton("취소",null).setPositiveButton("다시 만들기",(d,w)->host.requestFeedback("analysis_retry")).show(),10).setEnabled(!host.analysisLoading);
        }else if(status.processing==null&&status.feedback==null)action(box,"종합 피드백 받기",false,()->host.requestFeedback("analysis_request"),12).setEnabled(!host.analysisLoading);
    }
    void turn(LinearLayout body,JSONObject turn,int index){
        String turnId=String.valueOf(index+1);LinearLayout card=card(body,18,20,0xffffffff,18);LinearLayout heading=row();heading.addView(text("질문 "+(index+1),12,teal,true));TextView jobLabel=text("직무",12,secondary,false);LayoutParams jobLp=new LayoutParams(-2,-2);jobLp.leftMargin=dp(8);heading.addView(jobLabel,jobLp);jobLabel.setVisibility(job(turnId)!=null?VISIBLE:GONE);if(turn.optString("kind").equals("followup")){TextView label=text("꼬리질문",12,secondary,false);LayoutParams lp=new LayoutParams(-2,-2);lp.leftMargin=dp(8);heading.addView(label,lp);}add(card,heading,0);
        add(card,text(InterviewPresentation.question(turn),17,ink,true),14);
        LinearLayout answer=card(card,14,14,0xfff1f2f3,14);add(answer,text("내 답변",14,ink,true),0);add(answer,text("본인 녹음",14,ink,false),12);
        long start=turn.optLong("audioStartBytes",-1),end=turn.optLong("audioEndBytes",-1);if(start>=0&&end>start&&host.record.optJSONObject("recordings")!=null)add(answer,new InterviewAnswerPlayer(this,start/48,end/48,index),10);else add(answer,text("이 답변의 녹음 파일을 확인할 수 없습니다.",12,secondary,false),10);
        disclosure(answer,"본인 녹음 자막","transcript."+index,target->{add(target,text(InterviewPresentation.text(turn.optString("answer","인식한 자막 없음")),14,ink,false),8);add(target,text("자동 변환한 글입니다. 녹음과 함께 확인해주세요.",12,secondary,false),8);});
        disclosure(card,"AI 면접 피드백","turn.feedback."+index,target->{Runnable update=()->{target.removeAllViews();JSONObject feedback=feedback();if(feedback==null)add(target,text("피드백을 준비하고 있어요. 녹음과 자막은 먼저 확인할 수 있습니다.",14,secondary,false),8);else categories(target,feedback,turnId);JSONObject group=job(turnId);if(group!=null){JSONArray ids=group.optJSONArray("turnIds");if(ids!=null&&turnId.equals(ids.optString(0)))jobFeedback(target,group,index);else add(target,text("연결된 기본 질문의 직무 피드백에서 꼬리답변까지 함께 확인해주세요.",12,secondary,false),10);}};feedbackRefreshes.add(update);update.run();});
        feedbackRefreshes.add(()->jobLabel.setVisibility(job(turnId)!=null?VISIBLE:GONE));
    }
    void categories(LinearLayout parent,JSONObject feedback,String id){
        int count=0;String[] keys={"strengths","improvements","nextPractice"},titles={"잘한 점","보완할 점","다음 연습"};int[] colors={teal,0xffa35912,0xff5856d6},fills={0xfff2f8f6,0xfffaf5ee,0xfff6f5fb};
        for(int k=0;k<keys.length;k++){JSONArray values=feedback.optJSONArray(keys[k]);java.util.List<JSONObject> rows=new ArrayList<>();if(values!=null)for(int i=0;i<values.length();i++){JSONObject row=values.optJSONObject(i);if(row!=null&&(id==null||id.equals(row.optString("turnId"))))rows.add(row);}if(rows.isEmpty())continue;count+=rows.size();LinearLayout section=card(parent,16,16,fills[k],14);android.graphics.drawable.GradientDrawable border=background(fills[k],16);border.setStroke(dp(1),(colors[k]&0xffffff)|0x2e000000);section.setBackground(border);add(section,text(titles[k],17,colors[k],true),0);for(JSONObject row:rows)evidence(section,row.optString("quote"),row.optString("feedback"));}
        if(count==0&&id!=null)add(parent,text("이 답변은 종합 피드백과 함께 확인해주세요.",14,secondary,false),8);
        if(id==null)add(parent,text("저장된 전사에 근거한 연습 피드백이며 확정 성적이 아닙니다.",12,secondary,false),14);
    }
    void evidence(LinearLayout parent,String quote,String feedback){
        if(!quote.isEmpty()){LinearLayout box=card(parent,12,12,0xffeceff0,12);add(box,text("내 답변에서",12,secondary,true),0);add(box,text("“"+InterviewPresentation.text(quote)+"”",14,ink,false),7);}
        LinearLayout box=card(parent,12,12,0xffffffff,12);add(box,text("AI 피드백",12,teal,true),0);add(box,text(InterviewPresentation.text(feedback),16,ink,false),7);
    }
    void jobFeedback(LinearLayout parent,JSONObject group,int index){
        add(parent,text("직무 문장 검토",14,ink,true),12);add(parent,text("기본 질문과 이어진 꼬리답변을 함께 검토합니다.",12,secondary,false),8);if(!group.optString("notice").isEmpty())add(parent,text(InterviewPresentation.text(group.optString("notice")),14,ink,false),8);
        JSONArray rows=group.optJSONArray("assessment");if(rows!=null)for(int i=0;i<rows.length();i++){JSONObject row=rows.optJSONObject(i);if(row==null)continue;String state=row.optString("status"),label=state.equals("O")?"충족":state.equals("partial")?"보완 필요":state.equals("X")?"내용 확인 필요":"판정 보류";add(parent,text(row.optString("label","검토 항목")+" · "+label,14,ink,true),12);evidence(parent,row.optString("quote"),row.optString("reason"));}
        if(!group.optString("transcript").isEmpty())disclosure(parent,"직무 검토에 사용한 녹음 자막","job.transcript."+index,target->add(target,text(InterviewPresentation.text(group.optString("transcript")),12,ink,false),8));
    }
}
