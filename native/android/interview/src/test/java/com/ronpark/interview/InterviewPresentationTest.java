package com.ronpark.interview;

import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class InterviewPresentationTest {
    JSONObject processing(String state,String time,boolean report)throws Exception {
        JSONObject value=new JSONObject().put("state",state).put("updatedAt",time);
        if(report)value.put("report",new JSONObject().put("analysis",new JSONObject().put("summary","saved")));
        return value;
    }
    @Test public void heardQuestionWinsWithoutChangingOriginal()throws Exception {
        JSONObject turn=new JSONObject().put("heardQuestion","네, 감사합니다. 실제 질문은 무엇인가요?").put("spokenQuestion","다른 문장").put("question","원문");
        assertEquals("실제 질문은 무엇인가요?",InterviewPresentation.question(turn));
        assertEquals("네, 감사합니다. 실제 질문은 무엇인가요?",turn.getString("heardQuestion"));
    }
    @Test public void emptyNarrationFallsBackButBodyIsPreserved()throws Exception {
        assertEquals("안내 중 감사합니다라는 말을 어떻게 쓰나요?",InterviewPresentation.question(new JSONObject().put("heardQuestion","면접을 시작하겠습니다.").put("spokenQuestion","안내 중 감사합니다라는 말을 어떻게 쓰나요?")));
        assertEquals("질문 음성 자막을 확인할 수 없습니다.",InterviewPresentation.question(new JSONObject()));
        assertEquals("V-PASS / AIS",InterviewPresentation.text("브이 패스 / 에이 아이 에스"));
    }
    @Test public void datesUseKoreaAndRejectInvalidOrTrailingText(){
        assertEquals("2026.12.04 09:12",InterviewPresentation.dateTitle(InterviewPresentation.date("2026-12-04T00:12:30.123456Z")));
        assertEquals(InterviewPresentation.date("2026-12-04T00:12:30Z"),InterviewPresentation.date("2026-12-04T09:12:30+09:00"));
        assertNull(InterviewPresentation.date("2026-02-30T00:00:00Z"));assertNull(InterviewPresentation.date("2026-12-04T00:00:00Ztrailing"));
        assertEquals("날짜 확인 필요",InterviewPresentation.dateTitle(null));
    }
    @Test public void stalePollCannotEraseCompletedFeedback()throws Exception {
        JSONObject saved=processing("completed","2026-12-04T00:01:00Z",true);
        assertSame(saved,InterviewPresentation.mergeProcessing(processing("running","2026-12-04T00:00:59Z",false),saved));
        assertSame(saved,InterviewPresentation.mergeProcessing(processing("running","",false),saved));
        assertSame(saved,InterviewPresentation.mergeProcessing(null,saved));
        JSONObject newer=processing("running","2026-12-04T00:01:01Z",false);assertSame(newer,InterviewPresentation.mergeProcessing(newer,saved));
    }
    @Test public void mergingOnlyPreservesProcessingForSameRun()throws Exception {
        JSONObject saved=new JSONObject().put("run",new JSONObject().put("id","same")).put("processing",processing("completed","2026-12-04T00:01:00Z",true));
        JSONObject incoming=new JSONObject().put("run",new JSONObject().put("id","same").put("state","completed"));
        JSONObject merged=InterviewPresentation.mergeRecord(incoming,saved);assertTrue(new InterviewPresentation.Status(merged.getJSONObject("processing")).complete());assertEquals("completed",merged.getJSONObject("run").getString("state"));assertFalse(incoming.has("processing"));
        incoming.getJSONObject("run").put("id","other");assertSame(incoming,InterviewPresentation.mergeRecord(incoming,saved));
    }
    @Test public void retryRequiresServerPermissionAndNoExistingReport()throws Exception {
        JSONObject unknown=processing("unknown","",false).put("retryAvailable",true);assertTrue(new InterviewPresentation.Status(unknown).retry());assertTrue(new InterviewPresentation.Status(unknown).poll());
        unknown.put("report",new JSONObject());assertFalse(new InterviewPresentation.Status(unknown).retry());
        unknown.remove("report");unknown.put("state","running");assertFalse(new InterviewPresentation.Status(unknown).retry());
        assertTrue(new InterviewPresentation.Status(processing("completed","",true)).complete());assertFalse(new InterviewPresentation.Status(processing("completed","",false)).complete());
    }
    @Test public void recordLabelsKeepInterruptedFixedAndLocalSeparate(){
        assertEquals("실전 모의면접 · 중간 종료",InterviewPresentation.recordSubtitle("interrupted",false,true));
        assertEquals("고정 질문 테스트 · 면접 완료",InterviewPresentation.recordSubtitle("completed",true,true));
        assertEquals("이 기기에 저장된 영상",InterviewPresentation.recordSubtitle("",false,false));
    }
}
