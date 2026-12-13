const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export const preQuestionnaireReportType='pre_questionnaire';
export const interviewReportTypes={[preQuestionnaireReportType]:'사전질문지',job:'직무면접',personality:'인성면접'};
export const interviewReportTypeLabel=type=>interviewReportTypes[type]||'미분류';
export const interviewReportDates={
  '2026-12-14':'12.14 월',
  '2026-12-15':'12.15 화',
  '2026-12-16':'12.16 수',
  '2026-12-17':'12.17 목'
};

export function renderInterviewFollowups(followups,{expanded=false}={}){
  if(!followups?.length)return '';
  return `<details class="ip-report-followup-list"${expanded?' open':''}><summary>꼬리질문 ${followups.length}개</summary>
    <ol>${followups.map(question=>`<li>${escapeHtml(question)}</li>`).join('')}</ol></details>`;
}
