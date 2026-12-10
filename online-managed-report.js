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

// ===== 발급형 월간 리포트(시안: Report). 학생 발행본과 관리자 미리보기가 같은 화면을 쓴다 =====
// row: online_managed_reports 행(data 스냅샷, comment, edition, published_at). options.preview면 발행 전 미리보기 표시.
function omIssuedReportView(row) {
  const data = row.data || {};
  const period = data.period || { index: row.period_index, weekFrom: row.week_from, weekTo: row.week_to, from: row.period_from, to: row.period_to };
  const series = (data.exams?.series || []).slice().sort((a, b) => a.week - b.week);
  const inPeriod = series.filter((item) => item.week >= period.weekFrom && item.week <= period.weekTo);
  const before = series.filter((item) => item.week >= period.weekFrom - 4 && item.week < period.weekFrom);
  const avg = (list, key) => { const v = list.map((item) => item[key]).filter(Number.isFinite); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  return {
    data, period, series,
    wrongNow: avg(inPeriod, "wrongCount"), wrongBefore: avg(before, "wrongCount"),
    rankNow: inPeriod.length ? inPeriod[inPeriod.length - 1].rank : null, rankBefore: before.length ? before[before.length - 1].rank : null,
  };
}

// 1주차부터의 꺾은선. 이번 회차 구간은 바탕색과 실선, 이전은 점선. invert면 숫자가 작을수록(석차) 위로 그린다.
function omReportChartSvg(series, key, period, { invert = false, suffix = "" } = {}) {
  const points = series.filter((item) => Number.isFinite(item[key]));
  if (!points.length) return "";
  const W = 320, top = 18, bottom = 86, left = 22, right = 298;
  const values = points.map((item) => item[key]);
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const x = (index) => points.length === 1 ? (left + right) / 2 : left + (index * (right - left)) / (points.length - 1);
  const y = (value) => invert ? top + 8 + ((value - min) / span) * (bottom - top - 22) : bottom - 14 - ((value - min) / span) * (bottom - top - 22);
  const firstCur = points.findIndex((item) => item.week >= period.weekFrom);
  const rectX = firstCur < 0 ? null : Math.max(4, x(firstCur) - 14);
  const pts = points.map((item, index) => ({ item, index, cx: x(index), cy: y(item[key]), cur: item.week >= period.weekFrom && item.week <= period.weekTo }));
  const line = (list, attrs) => list.length > 1 ? `<polyline points="${list.map((p) => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(" ")}" fill="none" ${attrs}/>` : "";
  const prev = pts.filter((p) => !p.cur);
  const cur = pts.filter((p) => p.cur);
  const dashed = prev.length && cur.length ? [...prev, cur[0]] : prev;
  const lastCur = cur[cur.length - 1];
  return `<svg viewBox="0 0 ${W} 106" width="100%" height="104" role="img" aria-label="${points.map((p) => `${p.week}주 ${p[key]}${suffix}`).join(", ")}">`
    // 이전 회차 점이 있을 때만 '이번 회차' 글자를 쓴다(1회차처럼 전부 이번 회차면 바탕색만).
    + (rectX !== null ? `<rect x="${rectX.toFixed(1)}" y="2" width="${(W - 4 - rectX).toFixed(1)}" height="86" rx="8" fill="#eef5fd"/>${firstCur > 0 ? `<text x="${(rectX + 8).toFixed(1)}" y="82" font-size="9.5" fill="#075da4" font-weight="700">이번 회차</text>` : ""}` : "")
    + `<line x1="8" y1="86" x2="312" y2="86" stroke="#e2e8f0"/>`
    + line(dashed, 'stroke="#9fb7d2" stroke-width="2" stroke-dasharray="4 3"')
    + line(cur, 'stroke="#075da4" stroke-width="2.5"')
    + pts.map((p) => `<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${p === lastCur ? 4.5 : 3.2}" fill="${p.cur ? "#075da4" : "#9fb7d2"}"/>`
      + `<text x="${p.cx.toFixed(1)}" y="${(p.cy - 8).toFixed(1)}" font-size="10" text-anchor="middle" fill="${p === lastCur ? "#06386f" : p.cur ? "#334155" : "#94a3b8"}" font-weight="${p === lastCur ? 700 : 400}">${p.item[key]}${suffix}</text>`
      + `<text x="${p.cx.toFixed(1)}" y="100" font-size="9.5" text-anchor="middle" fill="#94a3b8">${p.item.week}주</text>`).join("")
    + `</svg>`;
}

function renderOmIssuedReport(row, options = {}) {
  const R = OnlineManagedRules;
  const view = omIssuedReportView(row);
  const { data, period, series } = view;
  const tasks = data.tasks || {};
  const study = data.study || {};
  const comment = options.preview ? (row.comment || row.comment_draft || "") : (row.comment || "");
  const publishedAt = row.published_at ? R.formatKstDateTime(row.published_at).split(" ")[0] : "";
  const chart = (svg) => { const box = el("div", { className: "om-issued-chart" }); box.innerHTML = svg; return box; };
  const block = (label, beforeText, value, svg) => el("div", { className: "om-issued-block" }, [
    el("div", { className: "om-issued-block-head" }, [el("span", {}, label), beforeText ? el("small", {}, beforeText) : null, el("strong", {}, value)]),
    svg ? chart(svg) : null,
  ]);
  const metric = (label, value, sub) => el("div", { className: "om-issued-metric" }, [el("span", {}, label), sub ? el("small", {}, sub) : null, el("strong", {}, value)]);
  const hours = Number.isFinite(study.seconds) && study.seconds > 0 ? `${Math.round(study.seconds / 3600)}시간` : null;
  const node = el("div", { className: "om-issued" }, [
    options.preview ? el("p", { className: "om-issued-preview", role: "status" }, row.status === "published" ? `발행본 미리보기 · ${row.edition}판` : "미리보기 · 아직 학생에게 보이지 않아요") : null,
    el("section", { className: "om-card om-issued-head", ariaLabel: "리포트 정보" }, [
      el("span", { className: "om-issued-kicker" }, "론박 온관반 월간 개인 리포트"),
      el("div", { className: "om-issued-name" }, [
        el("strong", {}, data.student?.name || options.studentName || ""),
        el("span", {}, `${data.student?.group || ""}${data.student?.group ? " · " : ""}${period.weekFrom}~${period.weekTo}주차`),
      ]),
      publishedAt || row.status === "published" ? el("small", { className: "om-issued-issued" }, `제${period.index}회 · ${publishedAt} 발행${row.edition > 1 ? ` · ${row.edition}판` : ""}`) : null,
      row.status === "published" ? el("span", { className: "om-issued-stamp", ariaHidden: "true" }, "발행") : null,
    ]),
    el("section", { className: "om-card om-issued-section", ariaLabel: "성적 · 1주차부터" }, [
      el("span", { className: "om-eyebrow" }, "성적 · 1주차부터"),
      series.length ? block("주간평가 틀린 개수", view.wrongBefore !== null ? `지난 회차 ${view.wrongBefore}개` : "",
        view.wrongNow !== null ? `평균 ${view.wrongNow}개` : "–", omReportChartSvg(series, "wrongCount", period)) : null,
      series.length ? el("div", { className: "om-issued-divider" }) : null,
      series.length ? block("전체 석차 (온·오프 통합)", view.rankBefore ? `지난 회차 ${view.rankBefore}위` : "",
        view.rankNow ? `${view.rankNow}위` : "–", omReportChartSvg(series, "rank", period, { invert: true, suffix: "위" })) : null,
      series.length ? el("small", { className: "om-issued-note" }, "주차는 주간평가 범위 기준 · 석차는 위로 갈수록 높은 등수")
        : el("p", { className: "om-muted" }, "저장된 주간평가 기록이 아직 없어요."),
    ]),
    el("section", { className: "om-card om-issued-section", ariaLabel: "학습" }, [
      el("span", { className: "om-eyebrow" }, "학습"),
      hours ? metric("순공시간 누적", hours) : null,
      metric("과제 제출률", Number.isFinite(tasks.rate) ? `${tasks.rate}%` : "–", tasks.missing ? `미제출 ${tasks.missing}건` : ""),
      study.planned ? metric("오늘의 공부 체크", `${Math.round((study.completed / study.planned) * 100)}%`, `${study.completed} / ${study.planned}`) : null,
    ]),
    data.fitness ? el("section", { className: "om-card om-issued-section", ariaLabel: "체력" }, [
      el("span", { className: "om-eyebrow" }, `체력 · ${data.fitness.week}주차`),
      ...data.fitness.items.map((item) => metric(item.label, item.count === null ? "–" : item.target ? `${item.count} / ${item.target}` : String(item.count))),
    ]) : null,
    el("section", { className: "om-card om-issued-comment", ariaLabel: "담당 코멘트" }, [
      el("span", { className: "om-eyebrow" }, "담당 코멘트"),
      el("p", {}, comment || "코멘트가 아직 없어요."),
    ]),
  ]);
  if (!options.preview && row.status === "published") {
    node.appendChild(button("이미지로 저장", "om-issued-save", "button", () => omSaveIssuedReportImage(row)));
  }
  return node;
}

// 이미지로 저장: 리포트 숫자로 직접 그린다(기기·브라우저마다 다른 화면 캡처 제약을 피한다).
async function omSaveIssuedReportImage(row) {
  const view = omIssuedReportView(row);
  const { data, period, series } = view;
  const scale = 2, W = 390, pad = 20;
  const canvas = document.createElement("canvas");
  const lines = [];
  const ctx = canvas.getContext("2d");
  const font = (size, weight = 400) => `${weight} ${size}px 'Gong Gothic Light','Apple SD Gothic Neo','Malgun Gothic',sans-serif`;
  const wrap = (text, width, size) => {
    ctx.font = font(size);
    const out = []; let line = "";
    for (const ch of String(text)) { if (ctx.measureText(line + ch).width > width) { out.push(line); line = ch; } else line += ch; }
    if (line) out.push(line);
    return out;
  };
  const comment = row.comment || "";
  const commentLines = wrap(comment, W - pad * 2 - 24, 14);
  const fitnessRows = data.fitness?.items?.length || 0;
  const H = 120 + (series.length ? 300 : 40) + 140 + (fitnessRows ? 50 + fitnessRows * 30 : 0) + 70 + commentLines.length * 22 + 40;
  canvas.width = W * scale; canvas.height = H * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = "#f3f7fb"; ctx.fillRect(0, 0, W, H);
  let y = pad;
  const card = (h) => { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(pad, y, W - pad * 2, h, 16) : ctx.rect(pad, y, W - pad * 2, h); ctx.fill(); };
  const text = (value, x, ty, size, color = "#132238", weight = 400, align = "left") => { ctx.font = font(size, weight); ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(value, x, ty); };
  card(84);
  text("론박 온관반 월간 개인 리포트", pad + 16, y + 24, 12.5, "#64748b", 700);
  text(data.student?.name || "", pad + 16, y + 52, 18, "#132238", 800);
  text(`${data.student?.group || ""} · ${period.weekFrom}~${period.weekTo}주차`, W - pad - 16, y + 52, 13, "#64748b", 400, "right");
  text(`제${period.index}회 · ${OnlineManagedRules.formatKstDateTime(row.published_at).split(" ")[0]} 발행`, pad + 16, y + 72, 11.5, "#94a3b8");
  y += 96;
  const drawChart = (key, invert, suffix, label, value, beforeText) => {
    text(label, pad + 16, y + 20, 14); text(value, W - pad - 16, y + 20, 16, "#132238", 800, "right");
    if (beforeText) { ctx.font = font(16, 800); const w = ctx.measureText(value).width; text(beforeText, W - pad - 24 - w, y + 20, 12, "#64748b", 400, "right"); }
    const img = new Image();
    const svg = omReportChartSvg(series, key, period, { invert, suffix }).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
    return new Promise((resolve) => {
      img.onload = () => { ctx.drawImage(img, pad + 10, y + 30, W - pad * 2 - 20, 104); resolve(); };
      img.onerror = resolve;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  };
  if (series.length) {
    card(290);
    text("성적 · 1주차부터", pad + 16, y + 22, 13, "#64748b", 800);
    y += 28;
    await drawChart("wrongCount", false, "", "주간평가 틀린 개수", view.wrongNow !== null ? `평균 ${view.wrongNow}개` : "–", view.wrongBefore !== null ? `지난 회차 ${view.wrongBefore}개` : "");
    y += 132;
    await drawChart("rank", true, "위", "전체 석차 (온·오프 통합)", view.rankNow ? `${view.rankNow}위` : "–", view.rankBefore ? `지난 회차 ${view.rankBefore}위` : "");
    y += 142;
  }
  const rows = [];
  if (data.study?.seconds) rows.push(["순공시간 누적", `${Math.round(data.study.seconds / 3600)}시간`]);
  rows.push(["과제 제출률", Number.isFinite(data.tasks?.rate) ? `${data.tasks.rate}%` : "–"]);
  if (data.study?.planned) rows.push(["오늘의 공부 체크", `${Math.round((data.study.completed / data.study.planned) * 100)}%`]);
  card(40 + rows.length * 30);
  text("학습", pad + 16, y + 22, 13, "#64748b", 800);
  rows.forEach(([label, value], index) => { text(label, pad + 16, y + 50 + index * 30, 14); text(value, W - pad - 16, y + 50 + index * 30, 16, "#132238", 800, "right"); });
  y += 52 + rows.length * 30;
  if (fitnessRows) {
    card(40 + fitnessRows * 30);
    text(`체력 · ${data.fitness.week}주차`, pad + 16, y + 22, 13, "#64748b", 800);
    data.fitness.items.forEach((item, index) => { text(item.label, pad + 16, y + 50 + index * 30, 14); text(item.count === null ? "–" : item.target ? `${item.count} / ${item.target}` : String(item.count), W - pad - 16, y + 50 + index * 30, 16, "#132238", 800, "right"); });
    y += 52 + fitnessRows * 30;
  }
  card(44 + commentLines.length * 22);
  text("담당 코멘트", pad + 16, y + 22, 13, "#64748b", 800);
  commentLines.forEach((line, index) => text(line, pad + 16, y + 48 + index * 22, 14));
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return notify("이미지를 만들지 못했어요.");
  const name = `론박_월간리포트_${period.index}회.png`;
  const file = typeof File === "function" ? new File([blob], name, { type: "image/png" }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "월간 리포트" }); return; } catch { /* 공유를 닫으면 내려받기로 넘어간다 */ }
  }
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: name });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
