export const interviewReportClosesAt=Date.parse('2026-12-21T00:00:00+09:00');

export function interviewReportClosed(now=Date.now()){
  return now>=interviewReportClosesAt;
}
