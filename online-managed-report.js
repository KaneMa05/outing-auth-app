// 학생과 관리자에게 같은 형식으로 월간 리포트를 표시한다.
function omReportMonthInput(report, onChange) {
  const input = el("input", {
    type: "month", ariaLabel: "리포트 월", min: report.firstMonth,
    max: report.lastMonth, value: report.month,
  });
  input.addEventListener("change", () => { if (input.value && input.checkValidity()) onChange(input.value); });
  return input;
}

function renderOmMonthlyReport(report) {
  const { progress, records, rankHistory, penalties } = report;
  const labels = {
    upcoming: "예정", open: "진행 중", missing: "미제출", submitted: "제출",
    returned: "재제출 필요", late: "기한 후 제출", excused: "면제",
    unlinked: "시험 미연결",
  };
  const completed = records.filter(({ status }) => ["submitted", "late"].includes(status)).length;
  const missed = records.filter(({ status }) => status === "missing").length;
  const monthPoints = penalties.reduce((total, { points }) => total + (Number(points) || 0), 0);
  return el("div", { className: "om-report" }, [
    el("div", { className: "om-report-totals" }, [
      el("span", {}, "과제 제출 " + completed + "건"),
      el("span", {}, "미제출 " + missed + "건"),
      el("span", {}, "공부 체크 " + progress.completed + "/" + progress.planned),
      el("span", {}, "이달 벌점 " + monthPoints + "점 · 누적 " + report.penaltyTotal + "점"),
    ]),
    el("section", {}, [
      el("h3", {}, "주간평가 전체 석차"),
      rankHistory.length ? el("ul", { className: "om-report-items" }, rankHistory.map((row) => {
        const position = row.total > 1 ? (1 - (row.rank - 1) / (row.total - 1)) * 100 : 100;
        const barWidth = Math.max(4, Math.min(100, position));
        return el("li", { className: "om-report-rank" }, [
          el("strong", {}, row.title),
          el("span", { className: "om-report-rank-bar", ariaHidden: "true" }, el("i", { style: "width:" + barWidth + "%" })),
          el("span", {}, row.rank + "위 / " + row.total + "명 · " + row.score + "점"),
        ]);
      })) : el("p", { className: "om-muted" }, "저장된 전체 석차가 아직 없어요."),
    ]),
    el("section", {}, [
      el("h3", {}, "과제 기록"),
      records.length ? el("ul", { className: "om-report-items" }, records.map((row) =>
        el("li", {}, [
          row.kind === "daily_fitness" ? null : el("time", { dateTime: row.date }, row.date.slice(5).replace("-", "/") + " · "),
          row.title + " · " + labels[row.status],
        ])))
        : el("p", { className: "om-muted" }, "이달 과제가 없어요."),
    ]),
    el("section", {}, [
      el("h3", {}, "이달 벌점 기록"),
      penalties.length ? el("ul", { className: "om-report-items" }, penalties.map((row) =>
        el("li", {}, "+" + row.points + "점 · " + row.reason + " · " + OnlineManagedRules.formatKstDateTime(row.created_at))))
        : el("p", { className: "om-muted" }, "기록된 벌점이 없어요."),
    ]),
  ]);
}
