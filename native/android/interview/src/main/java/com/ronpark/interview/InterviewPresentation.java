package com.ronpark.interview;

import org.json.*;
import java.text.*;
import java.util.*;

/** Display-only iPhone mappings. Stored questions, transcripts and timestamps stay intact. */
final class InterviewPresentation {
    static String text(String value){return value.replaceAll("브이\\s*패스|(?i)\\bV[ -]?PASS\\b","V-PASS").replaceAll("에이\\s*아이\\s*에스|(?i)\\bAIS\\b","AIS");}
    static String question(JSONObject turn){
        for(String key:new String[]{"heardQuestion","spokenQuestion","question"}){
            String value=turn.optString(key).trim().replaceFirst("^(?:(?:면접을\\s*시작하겠습니다|답변이\\s*없으면\\s*다음\\s*질문으로\\s*넘어가겠습니다|(?:네|예)[\\s,，.!。]*(?:감사합니다|알겠습니다)|감사합니다|알겠습니다)(?:[\\s.!。,，:;…]+|$)|(?:네|예)\\s*[,，.!。]+\\s*)+","").trim();
            if(!value.isEmpty())return text(value);
        }return "질문 음성 자막을 확인할 수 없습니다.";
    }
    static Date date(String value){
        if(value==null||value.isEmpty())return null;
        value=value.replaceFirst("(\\.\\d{3})\\d+(?=Z|[+-])","$1");
        for(String format:new String[]{"yyyy-MM-dd'T'HH:mm:ss.SSSXXX","yyyy-MM-dd'T'HH:mm:ssXXX"}){
            SimpleDateFormat parser=new SimpleDateFormat(format,Locale.ROOT);parser.setLenient(false);ParsePosition position=new ParsePosition(0);Date result=parser.parse(value,position);if(result!=null&&position.getIndex()==value.length())return result;
        }return null;
    }
    static String dateTitle(Date date){if(date==null)return "날짜 확인 필요";SimpleDateFormat format=new SimpleDateFormat("yyyy.MM.dd HH:mm",Locale.ROOT);format.setTimeZone(TimeZone.getTimeZone("Asia/Seoul"));return format.format(date);}
    static String recordSubtitle(String state,boolean fixed,boolean server){
        if(!server)return "이 기기에 저장된 영상";
        String status=state.equals("completed")?"면접 완료":state.equals("interrupted")?"중간 종료":Arrays.asList("active","starting","closing","unknown").contains(state)?"저장 확인 중":"면접 기록";
        return (fixed?"고정 질문 테스트 · ":"실전 모의면접 · ")+status;
    }
    static final class Status {
        final JSONObject processing,report,feedback;final String state,stage;
        Status(JSONObject processing){this.processing=processing;report=processing==null?null:processing.optJSONObject("report");feedback=report==null?null:report.optJSONObject("analysis");state=processing==null?"pending":processing.optString("state","pending");stage=processing==null?"preparing":processing.optString("stage","preparing");}
        boolean complete(){return state.equals("completed")&&feedback!=null;}
        boolean poll(){return processing==null||Arrays.asList("queued","running","unknown").contains(state);}
        boolean retry(){return state.equals("unknown")&&report==null&&processing!=null&&processing.optBoolean("retryAvailable");}
        boolean attention(){return state.equals("unknown")||!poll()&&!complete();}
        String title(){if(state.equals("unknown"))return retry()?"피드백을 완료하지 못했어요":report!=null?"남은 피드백 준비가 지연되고 있어요":"피드백 준비가 지연되고 있어요";if(attention())return "피드백을 아직 불러오지 못했어요";
            switch(stage){case "analyzing":return "답변의 흐름을 살펴보고 있어요";case "transcribing":return "직무 답변의 녹음을 확인하고 있어요";case "grading":return "직무 답변의 내용을 검토하고 있어요";case "saving":return "피드백을 정리하고 있어요";default:return "피드백을 준비하고 있어요";}}
        String detail(boolean monitoring){if(retry())return "저장된 녹음과 답변으로 피드백을 다시 만들 수 있어요.";if(state.equals("unknown"))return report!=null?"먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과의 완료 상태를 자동으로 확인하고 있습니다.":monitoring?"완료 상태를 자동으로 확인하고 있어요. 녹음과 자막은 먼저 확인할 수 있습니다.":"결과가 아직 준비되지 않았어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요.";
            if(attention())return "피드백을 표시할 수 없습니다. 저장된 녹음과 자막은 확인할 수 있어요.";return monitoring?feedback!=null?"먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과도 완료되면 자동으로 표시됩니다.":"완료되면 이 화면에 자동으로 표시됩니다. 녹음과 자막은 먼저 확인할 수 있어요.":"결과가 아직 준비되지 않았어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요.";}
    }
    static JSONObject mergeProcessing(JSONObject fresh,JSONObject old){
        if(old==null)return fresh;if(fresh==null)return old;
        Date oldTime=date(old.optString("updatedAt")),newTime=date(fresh.optString("updatedAt"));boolean newer=oldTime!=null&&newTime!=null&&newTime.after(oldTime);
        if(oldTime!=null&&newTime!=null&&oldTime.after(newTime)||new Status(old).complete()&&!new Status(fresh).complete()&&!newer)return old;return fresh;
    }
    static JSONObject mergeRecord(JSONObject fresh,JSONObject old){
        if(old==null||fresh.optJSONObject("run")==null||old.optJSONObject("run")==null)return fresh;
        String id=fresh.optJSONObject("run").optString("id");if(id.isEmpty()||!id.equals(old.optJSONObject("run").optString("id")))return fresh;
        JSONObject chosen=mergeProcessing(fresh.optJSONObject("processing"),old.optJSONObject("processing"));if(chosen==fresh.optJSONObject("processing"))return fresh;
        try{JSONObject merged=new JSONObject(fresh.toString());merged.put("processing",chosen);return merged;}catch(Exception e){return fresh;}
    }
}
