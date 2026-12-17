const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");

async function run() {
  const server = spawn(process.execPath, ["scripts/student-photo-album-preview.cjs"], {
    windowsHide: true,
    env: { ...process.env, PORT: "0", LOCAL_STUDENT_PHOTO_PREVIEW_NAME: `history-toggle-qa-${process.pid}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let browser;
  let finishOlderRequest;
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Preview did not start")), 10000);
      server.once("error", reject);
      server.stdout.on("data", (data) => {
        const match = /http:\/\/localhost:\d+/.exec(String(data));
        if (!match) return;
        clearTimeout(timer);
        resolve(match[0]);
      });
    });
    browser = await chromium.launch({ headless: true, executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1100, height: 850 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const students = [
      { id: "18001", name: "첫째 가상학생", cohort: 18, class_name: "오프라인 A반", student_category: "offline", is_active: true },
      { id: "19001", name: "둘째 가상학생", cohort: 19, class_name: "오프라인 B반", student_category: "offline", is_active: false },
    ];
    const requests = [];
    let phoneSet = false;
    await context.route("**/*", (route) => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.route("**/api/students*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has("history_search")) return route.fulfill({ json: { ok: true, students } });
      if (route.request().method() === "POST") {
        assert.deepEqual(route.request().postDataJSON(), {
          action: "set_phones", phones: [{ id: "19001", phone: "01012345678" }],
        });
        phoneSet = true;
        return route.fulfill({ json: { ok: true } });
      }
      const id = params.get("history");
      if (!id) return route.fallback();
      requests.push(id);
      if (id === "18001" && requests.length === 1) {
        await new Promise((resolve) => { finishOlderRequest = resolve; });
      }
      const student = students.find((row) => row.id === id);
      return route.fulfill({ json: {
        ok: true, students: [{ ...student, phone: phoneSet ? "01012345678" : "" }], candidates: [], exams: [],
        penalties: [{ student_id: id, reason: `${student.cohort}기 가상 벌점`, points: 3 }],
      } });
    });
    await page.goto(`${base}/_local/admin-preview?route=students`);
    await page.waitForFunction(() => state.students.length === 12);
    const search = page.getByLabel("이름 또는 등록번호");
    await search.fill("가상학생");
    await page.getByRole("button", { name: "이력 검색", exact: true }).click();
    const first = page.locator("#student-person-history-18001-toggle");
    const second = page.locator("#student-person-history-19001-toggle");
    await first.press("Enter");
    await page.getByLabel("이름 또는 등록번호").waitFor();
    await page.getByText("학생 이력을 불러오는 중입니다.").waitFor();
    const finished = page.waitForResponse((response) => new URL(response.url()).searchParams.get("history") === "18001");
    await second.press("Enter");
    const detail = page.locator("#student-person-history-19001");
    await detail.getByText("19기 가상 벌점").waitFor();
    assert.equal(await second.getAttribute("aria-expanded"), "true");
    assert.equal(await second.getAttribute("aria-controls"), await detail.getAttribute("id"));
    assert.equal(await second.evaluate((node) => node.closest("tr").nextElementSibling.contains(document.getElementById(node.getAttribute("aria-controls")))), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), "student-person-history-19001-toggle");
    finishOlderRequest();
    await finished;
    assert.equal(await page.locator(".student-person-search-detail").count(), 1);
    assert.equal(await page.getByText("18기 가상 벌점").count(), 0);

    await detail.getByRole("button", { name: "번호 입력", exact: true }).click();
    await page.locator('input[name="phone"]').fill("010-1234-5678");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await detail.getByText("010-1234-5678", { exact: true }).waitFor();
    assert.equal(await search.inputValue(), "가상학생");

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = await page.evaluate(async () => {
      window.scrollTo({ left: 0, top: window.scrollY, behavior: "instant" });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { right } = document.querySelector(".student-person-search-detail").getBoundingClientRect();
      const results = document.querySelector(".student-person-search-results");
      return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, detailRight: Math.ceil(right),
        resultsWidth: results.clientWidth, resultsContentWidth: results.scrollWidth };
    });
    await second.press("Enter");
    await detail.waitFor({ state: "detached" });
    const collapsedWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(mobileLayout.detailRight <= mobileLayout.viewport && mobileLayout.resultsContentWidth === mobileLayout.resultsWidth && mobileLayout.pageWidth <= collapsedWidth,
      `The inline layout fits on mobile: ${JSON.stringify({ ...mobileLayout, collapsedWidth })}`);
    assert.equal(await second.getAttribute("aria-expanded"), "false");
    assert.deepEqual(requests, ["18001", "19001", "19001"]);
    await page.getByLabel("등록 학생 기수 선택").selectOption("18");
    await page.locator(".student-admin-table-wrap tr").filter({ hasText: "18001" }).getByText("관리", { exact: true }).click();
    await page.getByRole("button", { name: "통합 이력", exact: true }).click();
    await page.getByRole("heading", { name: "첫째 가상학생 통합 이력" }).waitFor();
    assert.equal(await search.count(), 0);
    console.log("Passed: inline history opens under its row, preserves the search, ignores stale responses, refreshes after editing, and closes without affecting the full view.");
  } finally {
    finishOlderRequest?.();
    await browser?.close();
    server.kill();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
