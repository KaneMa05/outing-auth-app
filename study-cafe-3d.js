// 입체 스터디카페: 좌석 배정·타이머·구매 같은 동작은 app.js·study-shop.js의 기존 함수를 그대로 쓰고 화면만 새로 그린다.
// 온라인 관리반은 모두 이 화면을 쓰고, 인터넷 수강생은 기존 화면을 쓴다.
const CAFE3D_UNIT = 62; // 확대 1배일 때 1칸의 화면 크기(px). 원본 그림은 1칸이 128px이다.
const CAFE3D_SCALE = CAFE3D_UNIT / 128;
const CAFE3D_TILT = 0.92 / Math.hypot(1, 0.92, 1);
const CAFE3D_RISE = Math.SQRT2 / Math.hypot(1, 0.92, 1);
// 대강의실 배치도 1~4열: 왼쪽 아래가 교실 앞이고, 1번은 앞을 볼 때 맨 앞줄 왼쪽 끝이다. 4석씩 세 묶음, 복도 두 개.
const CAFE3D_COLUMNS = [23.05, 21.3, 19.55, 17.8, 15.1, 13.35, 11.6, 9.85, 7.15, 5.4, 3.65, 1.9];
const CAFE3D_ROWS = [9.75, 7.55, 5.35, 3.15];
const CAFE3D_ROOM = [24.45, 15.15]; // 벽 그림이 끝나는 곳에 맞춘 교실 크기
const CAFE3D_BOUNDS = { left: -11.2, right: 17.7, top: -3, bottom: 15.8 }; // 교실 전체가 들어가는 화면 범위(칸)
const CAFE3D_PLANTS = [[23.5, 0.9]];
const CAFE3D_TEACHERS = [["teacher_ron", "론쌤", 10.2, 12.8], ["teacher_na", "나쌤", 15.2, 12.8]];
// 창문 서너 칸을 벽으로 바꾸고 쓰는 큰 문구: [벽(l 왼쪽, r 오른쪽), 문구 가운데 위치, 글]
const CAFE3D_SLOGANS = [["l", 7.9, "오늘도 합격에 가까워지는 중"], ["r", 12.85, "회독은 배신하지 않는다"]];
const CAFE3D_ASSET_VERSION = "20261215-classroom";
const CAFE3D_STILL_MS = 60 * 1000;
const CAFE3D_CALM_KEY = "ronpark-study-cafe-3d-calm";
const CAFE3D_WELCOME_KEY = "ronpark-study-cafe-3d-welcome";
const cafe3d = { root: null, world: null, seats: null, cells: new Map(), x: 0, y: 0, zoom: 1, centered: "", touches: new Map(), moved: false, pinch: null, start: null, seen: null, stillTimer: null, sheet: "", shown: false, opening: null };

function isStudyCafe3dEnabled(student = typeof getAuthedStudent === "function" ? getAuthedStudent() : null) {
  return APP_MODE === "student" && Boolean(student) && getStudentCategory(student) === "online_managed";
}

function cafe3dPoint(x, z, y = 0) {
  return [(x - z) * Math.SQRT1_2 * CAFE3D_UNIT, ((x + z) * Math.SQRT1_2 * CAFE3D_TILT - y * CAFE3D_RISE) * CAFE3D_UNIT];
}

function cafe3dSrc(name) {
  return `/study-cafe-3d/${name}.webp?v=${CAFE3D_ASSET_VERSION}`;
}

// 캐릭터 한 명: 책상 → 의자 → 몸 → 머리 → 소품 순서로 겹친다. 그림 이름은 상점 아이템 id와 같다.
function renderStudyCafe3dVisual(tone, isMine = false, options = {}) {
  const owned = isMine
    ? Object.entries(studyCafeShopState.equipment || {}).flatMap(([slot, ids]) => [].concat(ids || []).map((id) => ({ slot, id })))
    : Array.isArray(options.equipment) ? options.equipment : [];
  const pick = (slot) => owned.find((item) => item.slot === slot)?.id || "";
  const known = (name, fallback) => (window.STUDY_CAFE_3D_PARTS?.[name] ? name : fallback);
  const hair = `hair_${isMine ? studyCafePreviewState.hairStyle || "default" : options.hairStyle || "default"}`;
  const baseHair = known(hair, "hair_default");
  const names = options.empty ? ["empty"] : options.portrait ? [
    known(`bust_body_${tone}`, "bust_body_navy"),
    known(`bust_${hair}`, "bust_hair_default"),
  ] : [
    "desk",
    known(pick("chair"), "chair_default"),
    known(pick("outfit"), known(`body_${tone}`, "body_navy")),
    known(`${baseHair}-${pick("head")}`, baseHair),
    // 책상 소품은 착용한 순서대로 네 자리에 놓는다(겹치지 않게 자리마다 그림이 따로 있다).
    ...owned.filter((item) => item.slot === "desk").slice(0, 4).map((item, slot) => known(`${item.id}-s${options.deskSlot ?? slot}`, "")).filter(Boolean),
  ];
  const node = el("span", {
    className: `cafe3d-visual ${options.portrait ? "is-portrait" : ""} ${options.studying === false ? "is-idle" : ""} ${options.className || ""}`.trim(),
    ariaHidden: "true",
  }, [
    el("span", { className: "cafe3d-figure" }, names.map((name) => {
      const [left, top, width, height] = window.STUDY_CAFE_3D_PARTS[name];
      return el("img", {
        className: name.startsWith("hair_") ? "cafe3d-head" : "",
        src: cafe3dSrc(name), alt: "", draggable: false, decoding: "async",
        style: `left:calc(var(--cafe3d-unit)*${(left / 128).toFixed(4)});top:calc(var(--cafe3d-unit)*${(top / 128).toFixed(4)});width:calc(var(--cafe3d-unit)*${(width / 128).toFixed(4)});aspect-ratio:${width}/${height}`,
      });
    })),
  ]);
  if (options.portrait) {
    // 상반신은 그림이 차지하는 범위에 딱 맞춰 칸을 채운다.
    const boxes = names.map((name) => window.STUDY_CAFE_3D_PARTS[name]);
    const left = Math.min(...boxes.map((b) => b[0])), top = Math.min(...boxes.map((b) => b[1]));
    const width = Math.max(...boxes.map((b) => b[0] + b[2])) - left, height = Math.max(...boxes.map((b) => b[1] + b[3])) - top;
    node.style.aspectRatio = `${width}/${height}`;
    node.querySelectorAll("img").forEach((img, index) => {
      const [x, y, w, h] = boxes[index];
      img.style.cssText = `left:${(x - left) / width * 100}%;top:${(y - top) / height * 100}%;width:${w / width * 100}%;aspect-ratio:${w}/${h}`;
    });
  }
  if (options.fireSource || (isMine && options.showFire !== false)) {
    const stage = cafe3dFireStage(options.fireSource, isMine);
    if (stage) node.appendChild(renderStudyCafe3dFire(stage));
  }
  return node;
}

function cafe3dFireStage(source, isMine) {
  return StudyCharacterStyles.fire.getStage(getStudyCafeMemberSeconds(source, isMine));
}

function renderStudyCafe3dFire(stage) {
  return el("img", { className: `cafe3d-fire stage-${stage}`, src: cafe3dSrc(`fire-${stage}`), alt: "", draggable: false });
}

// 새 그림체에서만 보이는 아이템. 기존 화면을 쓰는 학생의 상점에는 나오지 않는다.
const CAFE3D_ONLY_ITEMS = new Set(["head_headset", "head_cat_band", "head_beanie", "head_ribbon", "outfit_hoodie", "outfit_rescue_vest", "desk_laptop", "desk_cat_plush", "desk_hourglass", "desk_latte"]);

function renderStudyCafe3dShopPreview(item, {
  tone = studyCafePreviewState.avatarTone || "navy",
  hairStyle = studyCafePreviewState.hairStyle,
} = {}) {
  const equipment = item.slot === "hair" ? [] : [{ slot: item.slot, id: item.id }];
  return renderStudyCafe3dVisual(tone, false, {
    deskSlot: 2,
    equipment,
    hairStyle: item.slot === "hair" ? item.id.replace(/^hair_/, "") : hairStyle,
    studying: false,
  });
}

function buildStudyCafe3dWorld(seats) {
  const along = (index, direction) => [direction * index * 2.9 * Math.SQRT1_2, index * 2.9 * Math.SQRT1_2 * CAFE3D_TILT];
  const walls = [
    ...[-1, 0, 1, 2].map((index) => [index < 2 ? "wall-l-plain" : "wall-l", -6.75 + along(index, -1)[0], -0.75 + along(index, -1)[1]]),
    ...[-1, 0, 1, 2, 3, 4].map((index) => [index < 3 ? "wall-r-plain" : "wall-r", 5.5 + along(index, 1)[0], 0.6 + along(index, 1)[1]]),
    ["corner", -2.75, -2.9],
  ];
  const place = (name, x, y, style = "") => {
    const [left, top, width, height] = window.STUDY_CAFE_3D_PARTS[name];
    return el("img", { src: cafe3dSrc(name), alt: "", draggable: false, style: `left:${x * CAFE3D_UNIT + left * CAFE3D_SCALE}px;top:${y * CAFE3D_UNIT + top * CAFE3D_SCALE}px;width:${width * CAFE3D_SCALE}px;height:${height * CAFE3D_SCALE}px;${style}` });
  };
  const [, , floorWidth, floorHeight] = window.STUDY_CAFE_3D_PARTS.floor;
  const unit = CAFE3D_UNIT;
  const [roomX, roomZ] = CAFE3D_ROOM;
  const floorLeft = cafe3dPoint(0, roomZ)[0], floorWide = cafe3dPoint(roomX, 0)[0] - floorLeft, floorTall = cafe3dPoint(roomX, roomZ)[1];
  const floorShape = [[0, 0], [roomX, 0], [roomX, roomZ], [0, roomZ]].map(([x, z]) => { const [left, top] = cafe3dPoint(x, z); return `${left - floorLeft}px ${top}px`; }).join(",");
  return el("div", { className: "cafe3d-world" }, [
    el("div", { className: "cafe3d-floor", style: `left:${floorLeft}px;width:${floorWide}px;height:${floorTall}px;background:url(${cafe3dSrc("floor")}) 0 0/${floorWidth * CAFE3D_SCALE}px ${floorHeight * CAFE3D_SCALE}px;clip-path:polygon(${floorShape})` }),
    ...walls.map(([name, x, y]) => place(name, x, y)),
    ...CAFE3D_SLOGANS.map(([wall, at, text]) => {
      const [left, top] = wall === "r" ? cafe3dPoint(at, 0, 1.95) : cafe3dPoint(0, at, 1.95);
      return el("p", { className: `cafe3d-slogan on-${wall}`, ariaHidden: "true", style: `left:${left}px;top:${top}px` }, text);
    }),
    // 선생님은 교실 장식이라 좌석·공부 인원에 들어가지 않는다.
    ...CAFE3D_TEACHERS.flatMap(([name, label, x, z]) => {
      const [left, top] = cafe3dPoint(x, z);
      return [place(name, left / unit - 1.5, top / unit - 2.6, `z-index:${Math.round(top)}`), el("span", { className: "cafe3d-tag teacher", style: `left:${left - 0.42 * unit}px;top:${top - 1.95 * unit}px` }, label)];
    }),
    ...CAFE3D_PLANTS.map(([x, z]) => { const [left, top] = cafe3dPoint(x, z); return place("plant", left / unit - 1.6, top / unit - 1.75, `z-index:${Math.round(top)}`); }),
    seats,
  ]);
}

function buildStudyCafe3dRoot() {
  cafe3d.seats = el("div", { className: "cafe3d-seats", "data-cafe3d-seats": "true" });
  cafe3d.world = buildStudyCafe3dWorld(cafe3d.seats);
  cafe3d.hud = el("div", { className: "cafe3d-hud" });
  cafe3d.dock = el("div", { className: "cafe3d-dock" });
  cafe3d.zoomIn = el("button", { type: "button", ariaLabel: "확대", onclick: () => stepStudyCafe3dZoom(1.5) }, "+");
  cafe3d.zoomOut = el("button", { type: "button", ariaLabel: "축소", onclick: () => stepStudyCafe3dZoom(1 / 1.5) }, "−");
  // 오래 켜두는 화면이라 공부 중에는 절전모드를 한 번에 켤 수 있게 바로 보여 준다. 자동으로 켜지지는 않는다.
  cafe3d.saver = el("button", { type: "button", className: "cafe3d-saver", ariaLabel: "절전모드 켜기, 검은 화면", hidden: true, onclick: () => setStudyCafe3dPowerSaving(true) }, [el("i", { className: "cafe3d-icon moon", ariaHidden: "true" }), "절전"]);
  cafe3d.root = el("div", { className: "student-study-cafe-page cafe3d-page" }, [
    cafe3d.world,
    cafe3d.hud,
    cafe3d.saver,
    el("div", { className: "cafe3d-zoom" }, [
      el("button", { type: "button", className: "cafe3d-home", ariaLabel: "내 자리로", onclick: () => { cafe3d.zoom = cafe3dMinZoom(1); centerStudyCafe3d(); } }, el("i", { ariaHidden: "true" })),
      cafe3d.zoomIn, cafe3d.zoomOut,
    ]),
    cafe3d.dock,
  ]);
  cafe3d.seen = new IntersectionObserver((entries) => entries.forEach((entry) => entry.target.classList.toggle("on", entry.isIntersecting)), { root: cafe3d.root });
  bindStudyCafe3dGestures();
}

function renderStudyCafe3dPage(student) {
  ensureStudyCafeRankingRoomRefresh();
  if (!cafe3d.root) buildStudyCafe3dRoot();
  const entering = !cafe3d.root.isConnected; // 서버 갱신으로 다시 그릴 때는 조작으로 치지 않는다
  if (entering) ensureOnlineManagedOverview(); // 홈을 거치지 않고 들어와도 내 목표를 읽는다
  const browsing = Boolean(studyRoomState.room && studyRoomState.browsingPublicCafe);
  updateStudyCafe3dHud(student, browsing);
  updateStudyCafe3dSeats(student, browsing);
  updateStudyCafe3dDock(student, browsing);
  // 화면에 붙은 뒤에야 크기를 알 수 있다.
  window.requestAnimationFrame(() => {
    if (!cafe3d.root.isConnected) return;
    const key = `${student.id}:${studyCafePreviewState.activeRoomIndex}:${studyCafePreviewState.selectedSeatId}`;
    layoutStudyCafe3d();
    if (cafe3d.centered !== key) { cafe3d.centered = key; centerStudyCafe3d(); }
    if (entering) { wakeStudyCafe3d(); welcomeStudyCafe3d(student); }
  });
  return cafe3d.root;
}

// 기존 화면을 쓰던 학생에게 바뀐 점을 한 번만 알린다. 다른 창이 떠 있으면 다음 입장 때 알린다.
function welcomeStudyCafe3d(student) {
  const usedBefore = hasUsedStudyCafe(student);
  if (usedBefore && document.querySelector(".info-modal")) return;
  const key = getStudyCafeUsageStorageKey(CAFE3D_WELCOME_KEY, student);
  try {
    if (localStorage.getItem(key) === "true") return;
    localStorage.setItem(key, "true");
  } catch { return; } // 기억할 수 없으면 들어올 때마다 뜨지 않게 띄우지 않는다.
  if (!usedBefore) return;
  openInfoModal({
    title: "스터디카페가 새로워졌어요",
    content: el("div", {}, [
      el("p", {}, "화면을 밀어 교실을 둘러보고, 빈자리를 눌러 앉으세요."),
    ]),
  });
}

// 간단히 보기: 메뉴·확대 버튼·목표 막대를 접고 시간과 공부 버튼만 남긴다. 기기에 기억한다.
function isStudyCafe3dCalm() {
  try { return localStorage.getItem(CAFE3D_CALM_KEY) === "true"; } catch { return false; }
}

function toggleStudyCafe3dCalm() {
  const calm = !isStudyCafe3dCalm();
  try { localStorage.setItem(CAFE3D_CALM_KEY, String(calm)); } catch { /* 이번 방문에만 적용한다. */ }
  renderStudyCafeStateUpdate();
  window.requestAnimationFrame(() => cafe3d.root.querySelector(".cafe3d-calm")?.focus({ preventScroll: true }));
}

function updateStudyCafe3dHud(student, browsing) {
  const calm = isStudyCafe3dCalm();
  cafe3d.root.classList.toggle("calm", calm);
  const count = getStudyCafeFocusedCount();
  const allowed = getAllowedStudentRoutes(getStudentCategory(student));
  const action = (label, icon, onclick) => el("button", { type: "button", onclick }, [el("i", { className: `cafe3d-icon ${icon}`, ariaHidden: "true" }), label]);
  cafe3d.hud.replaceChildren(...[
    el("div", { className: "cafe3d-title" }, [
      el("div", {}, [
        el("h2", {}, "론박 스터디카페"),
        el("p", { role: "status" }, Number.isFinite(count) ? `${count}명이 함께 공부 중` : "실시간 인원 연결 중"),
      ]),
      el("div", { className: "cafe3d-title-actions" }, [
        browsing ? button("내 스터디룸", "cafe3d-return", "button", returnToOwnStudyRoom) : renderStudyCafeShopChip(student),
        el("button", { type: "button", className: "cafe3d-calm", ariaPressed: String(calm), ariaLabel: calm ? "메뉴 다시 보기" : "메뉴 숨기기", onclick: toggleStudyCafe3dCalm }, [
          el("i", { className: `cafe3d-icon ${calm ? "eye" : "eye-off"}`, ariaHidden: "true" }), el("span", {}, calm ? "메뉴" : "숨기기"),
        ]),
      ]),
    ]),
    el("div", { className: "cafe3d-actions" }, [
      allowed.has("study-ranking") ? action("랭킹", "rank", () => navigate("study-ranking")) : null,
      allowed.has("study-timer") ? action("통계", "stats", () => renderStudyCafeStatsButton(student).click()) : null,
      action("꾸미기", "dress", () => navigate("study-character")),
      action("더보기", "more", () => openStudyCafe3dMenu(student)),
    ]),
    state.settings.studyCafeRoomTabsEnabled === true ? renderStudyCafeRoomTabs(student) : null,
  ].filter(Boolean));
}

function cafe3dSeatCell(physicalSeatNumber) {
  const index = (physicalSeatNumber - 1) % STUDY_CAFE_ROOM_SIZE;
  return [CAFE3D_COLUMNS[index % CAFE3D_COLUMNS.length], CAFE3D_ROWS[Math.floor(index / CAFE3D_COLUMNS.length)]];
}

function createStudyCafe3dSeat(physicalSeatNumber, tag = "button") {
  const [x, z] = cafe3dSeatCell(physicalSeatNumber);
  const [left, top] = cafe3dPoint(x, z);
  return el(tag, {
    ...(tag === "button" ? { type: "button" } : { ariaHidden: "true" }),
    className: "cafe3d-seat",
    style: `left:${left}px;top:${top}px;--depth:${Math.round(top)}`,
  });
}

function renderStudyCafe3dSeatContents(occupant, { mine = false, managed = false, rank = 0, fire = 0, showFreeMark = false } = {}) {
  if (!occupant) return [
    renderStudyCafe3dVisual("", false, { empty: true }),
    showFreeMark ? el("span", { className: "cafe3d-tag free", ariaHidden: "true" }, "+") : null,
  ].filter(Boolean);

  return [
    renderStudyCafe3dVisual(occupant.tone, mine, { hairStyle: occupant.hairStyle, equipment: occupant.equipment, studying: occupant.status === "studying", showFire: false }),
    managed ? el("span", { className: "cafe3d-memo", ariaHidden: "true" }, [el("i"), "관리반"]) : null,
    el("span", { className: `cafe3d-tag ${fire ? "has-fire" : ""}`, ariaHidden: "true" }, [
      fire ? renderStudyCafe3dFire(fire) : null,
      rank && rank <= 3 ? el("b", { className: `rank-${rank}` }, String(rank)) : null,
      mine ? "나" : occupant.name,
      occupant.status === "paused" ? el("em", { title: "일시정지" }, "Ⅱ") : null,
    ].filter(Boolean)),
  ].filter(Boolean);
}

// 자리는 고정하고, 내용이 바뀐 자리만 새로 만든다. 누르기는 매번 새로 만든 기존 좌석 버튼에 넘겨 최신 정보로 동작한다.
function updateStudyCafe3dSeats(student = getAuthedStudent(), browsing = Boolean(studyRoomState.room && studyRoomState.browsingPublicCafe)) {
  if (!cafe3d.root || (cafe3d.touches.size && !cafe3d.root.classList.contains("is-loading"))) return;
  const loading = !isStudyCafeLocalPreview() && !Array.isArray(studyCafeRemoteState.room);
  if (loading || (!cafe3d.shown && !cafe3d.root.querySelector(".study-cafe-seat-loading"))) showStudyCafe3dLoading();
  if (loading) { cafe3d.opening = null; return; }
  const roomIndex = studyCafePreviewState.activeRoomIndex || 0;
  const room = STUDY_CAFE_ROOMS[roomIndex];
  const ranking = roomIndex === STUDY_CAFE_RANKING_ROOM_INDEX;
  // 자리에 앉은 뒤에는 빈 좌석의 + 표시를 숨긴다. 눌러서 좌석 변경은 그대로 된다.
  const showFreeMark = !browsing && !studyCafePreviewState.selectedSeatId;
  const entries = ranking
    ? getStudyCafeRankingRoomEntries(student)
    : STUDY_CAFE_PREVIEW_SEATS.slice(room.startSeat - 1, room.endSeat).map((seat, index) => ({ seat, physicalSeatNumber: room.startSeat + index, occupant: getStudyCafeSeatOccupant(seat, room.startSeat + index, student) }));
  entries.forEach(({ seat, physicalSeatNumber, occupant, rank = 0 }) => {
    const slot = (physicalSeatNumber - 1) % STUDY_CAFE_ROOM_SIZE;
    const mine = occupant?.isMine === true;
    const source = renderStudyCafeSeat(seat, physicalSeatNumber - 1, student, { rankingRoom: ranking, rank, occupant, readOnly: browsing, handlersOnly: true });
    const label = source.getAttribute("aria-label");
    const fire = occupant ? cafe3dFireStage(occupant, mine) : 0;
    const managed = occupant && (mine ? getStudentCategory(student) === "online_managed" : occupant.managed === true);
    const key = JSON.stringify([physicalSeatNumber, occupant ? [occupant.name, occupant.tone, occupant.status, mine, managed, mine ? studyCafePreviewState.hairStyle : occupant.hairStyle, mine ? studyCafeShopState.equipment : occupant.equipment] : showFreeMark, fire, occupant && rank <= 3 ? rank : 0]);
    let cell = cafe3d.cells.get(slot);
    if (!cell) {
      const node = createStudyCafe3dSeat(physicalSeatNumber);
      cell = { node, key: "", source };
      node.addEventListener("click", () => cell.source.click());
      cafe3d.cells.set(slot, cell);
      cafe3d.seats.appendChild(node);
      cafe3d.seen.observe(node);
    }
    cell.source = source;
    cell.node.setAttribute("aria-label", label);
    cell.node.dataset.studyCafePhysicalSeatNumber = String(physicalSeatNumber);
    if (cell.key === key) return;
    cell.key = key;
    cell.node.classList.toggle("occupied", Boolean(occupant));
    cell.node.classList.toggle("mine", mine);
    cell.node.classList.toggle("studying", occupant?.status === "studying");
    cell.node.replaceChildren(...renderStudyCafe3dSeatContents(occupant, { mine, managed, rank, fire, showFreeMark }));
  });
  hideStudyCafe3dLoading();
}

// 그림이 모두 도착하거나(실패 포함) 제한 시간이 지나면 끝난다.
function waitStudyCafe3dImages(images, limit) {
  const waits = images.filter((img) => !img.complete).map((img) => new Promise((done) => { img.onload = img.onerror = done; }));
  return Promise.race([Promise.all(waits), new Promise((done) => setTimeout(done, limit))]);
}

// 불러오는 화면은 교실 전체를 덮는다. 다시 그릴 때 깜빡이지 않게 내용이 같으면 그대로 둔다.
function showStudyCafe3dLoading() {
  const old = cafe3d.root.querySelector(".study-cafe-seat-loading");
  const next = renderStudyCafeSeatLoading();
  cafe3d.root.classList.add("is-loading");
  if (old && !old.classList.contains("leaving") && old.classList.contains("has-error") === next.classList.contains("has-error")) return;
  old?.remove();
  cafe3d.root.appendChild(next);
  // 금방 끝나면 글을 띄우지 않고, 캐릭터는 조각나지 않게 한 번에 보인다.
  Promise.all([waitStudyCafe3dImages([...next.querySelectorAll("img")], 1000), new Promise((done) => setTimeout(done, 200))]).then(() => next.classList.add("ready"));
}

// 교실 그림이 다 준비된 뒤에 걷어 빈 교실이나 머리 없는 사람이 보이지 않게 한다.
function hideStudyCafe3dLoading() {
  const loading = cafe3d.root.querySelector(".study-cafe-seat-loading");
  if (!loading || cafe3d.opening === loading) return;
  cafe3d.opening = loading;
  const floor = el("img", { src: cafe3dSrc("floor") });
  waitStudyCafe3dImages([floor, ...cafe3d.world.querySelectorAll("img")], 3000).then(() => {
    if (cafe3d.opening !== loading) return;
    cafe3d.shown = true;
    cafe3d.root.classList.remove("is-loading");
    loading.classList.add("leaving");
    setTimeout(() => loading.remove(), 350);
  });
}

function updateStudyCafe3dDock(student, browsing) {
  const { selectedSeatId, subject, paused, pendingSubject } = studyCafePreviewState;
  const seated = !browsing && Boolean(selectedSeatId);
  cafe3d.saver.hidden = !seated || !subject;
  const seatNumber = getMyStudyCafeSeatNumber();
  const rank = seated ? getStudyCafeRankingRoomRank(seatNumber, student) : 0;
  const time = () => el("time", { "data-study-member-time": "mine", ariaLabel: "오늘 총 순공시간" }, formatStudyCafeMemberTime(getStudyCafeMemberSeconds(null, true)));
  cafe3d.dock.replaceChildren(...(browsing ? [
    el("div", { className: "cafe3d-run" }, [el("div", {}, [el("p", {}, "전체 카페를 둘러보는 중"), el("strong", {}, studyRoomState.room?.name || "내 스터디룸")]), button("내 방으로", "main", "button", returnToOwnStudyRoom)]),
  ] : !seated ? [
    el("div", { className: "cafe3d-run" }, [
      el("div", {}, [el("p", {}, pendingSubject ? `${pendingSubject} 공부할 자리를 고르세요` : "빈자리(+)를 눌러 앉거나"), time()]),
      button("바로 앉기", "main", "button", sitStudyCafe3dNearest),
    ]),
  ] : [
    el("div", { className: "cafe3d-run" }, [
      el("div", {}, [
        el("p", {}, [subject ? `${subject} ${studyCafeExternalVisit ? "인강·MBT 공부 중" : paused ? "잠시 멈춤" : "공부 중"}` : "공부할 과목을 선택하세요", rank ? ` · ${rank}위` : ""].join("")),
        time(),
      ]),
      button("메뉴", "", "button", () => openStudyCafe3dStudyMenu(student)),
      subject
        ? button(paused ? "이어서 하기" : "일시정지", "main", "button", toggleStudyCafePreviewTimer)
        : button("과목 선택", "main", "button", () => openStudyCafeSubjectModal(selectedSeatId, student, { showTimerPauseGuide: !hasSeenStudyCafeTimerPauseGuide(student) })),
    ]),
  ]), renderStudyCafe3dGoal());
  updateStudyCafe3dClock();
}

function renderStudyCafe3dGoal() {
  return el("div", { className: "cafe3d-goal", "data-cafe3d-goal": "true" }, [el("i", {}, el("b")), el("p", {}, [el("span"), el("span")])]);
}

// 홈의 순공 챌린지 카드와 같은 기준: 정한 목표는 매일, 아직 안 정했으면 평일만 공지 기준, 못 읽었으면(undefined) 0으로 숨긴다.
function cafe3dGoalSeconds() {
  const goal = isOnlineManagedTasksStudent() ? omState.data?.studyGoal : null;
  if (goal) return goal.dailyMinutes * 60;
  const weekday = OnlineManagedRules.kstWeekday(formatStudyBusinessDateKey(new Date())) < 5;
  return goal === null && weekday ? OnlineManagedRules.STUDY_GOAL.defaultDaily * 60 : 0;
}

// 1초마다 기존 시계(ensureStudyCafePreviewClock)가 부른다.
function updateStudyCafe3dClock() {
  if (!cafe3d.root) return;
  const seconds = getStudyCafeMemberSeconds(null, true);
  const goalSeconds = cafe3dGoalSeconds();
  const goal = cafe3d.dock.querySelector("[data-cafe3d-goal]");
  if (goal) goal.hidden = !goalSeconds;
  if (goal && goalSeconds) {
    goal.querySelector("b").style.width = `${Math.min(100, seconds / goalSeconds * 100)}%`;
    const [left, right] = goal.querySelectorAll("span");
    left.textContent = `오늘 목표 ${omStudyDuration(goalSeconds)}`;
    right.textContent = seconds < goalSeconds ? `${omStudyDuration(Math.max(60, goalSeconds - seconds))} 남음` : "목표를 채웠어요";
  }
  updateStudyCafe3dBlack();
}

function sitStudyCafe3dNearest() {
  const free = [...cafe3d.cells.values()].find((cell) => !cell.node.classList.contains("occupied"));
  if (!free) return notify("지금은 빈자리가 없습니다. 잠시 후 다시 확인해주세요.");
  free.source.click();
}

function openStudyCafe3dSheet(title, rows) {
  openInfoModal({
    title,
    className: "cafe3d-sheet",
    confirmLabel: "닫기",
    content: el("div", { className: "cafe3d-sheet-list" }, rows.filter(Boolean).map(([label, onclick]) =>
      button(label, "cafe3d-sheet-row", "button", () => { closeInfoModal(); onclick(); }))),
  });
}

// 자리 정보 창의 신고·차단은 우측 상단 메뉴에 접어 둔다.
function renderStudyCafe3dSafetyMenu(actions) {
  if (!actions) return null;
  const menu = el("details", { className: "cafe3d-safety-menu" }, [
    el("summary", { ariaLabel: "신고·차단 메뉴" }, el("span", { ariaHidden: "true" }, "⋮")),
    actions,
  ]);
  menu.addEventListener("toggle", () => {
    if (menu.open) document.addEventListener("click", (event) => { if (!menu.contains(event.target)) menu.open = false; }, { once: true });
  });
  return menu;
}

function openStudyCafe3dStudyMenu(student) {
  const { selectedSeatId, subject } = studyCafePreviewState;
  openStudyCafe3dSheet("공부 메뉴", [
    subject ? ["과목 변경", () => openStudyCafeSubjectModal(selectedSeatId, student, { preserveTimer: true })] : null,
    canStartStudyCafeExternalVisit() ? ["인강·MBT", startStudyCafeExternalVisit] : null,
    subject && getAllowedStudentRoutes(getStudentCategory(student)).has("study-timer") ? ["전체화면 타이머", openStudyTimerFullscreen] : null,
    ["내 자리 상세 보기", () => openMyStudyCafeSeatDetail(student)],
    subject ? ["과목 종료", stopStudyCafePreviewTimer] : null,
    !subject ? ["자리 비우기", () => releaseStudyCafeSeat()] : null,
  ]);
}

function openStudyCafe3dMenu() {
  openStudyCafe3dSheet("더보기", [
    ["절전모드 (검은 화면)", () => setStudyCafe3dPowerSaving(true)],
    ["공부시간별 불꽃 안내", openStudyCafeFireGuide],
    ["랭킹룸 이용 안내", openStudyCafeRankingGuideModal],
    state.settings.studyRoomListEnabled === true ? ["스터디방 목록", openStudyRoomListModal] : null,
    ["의견 보내기", openStudyCafeFeedbackPage],
  ]);
}

// ---- 화면 이동·확대 ----
function cafe3dMinZoom(zoom) {
  // 가장 작게 줄이면 좌석·선생님까지 교실 전체가 메뉴와 공부 패널 사이에 들어온다.
  const { left, right, top, bottom } = CAFE3D_BOUNDS;
  const width = cafe3d.root?.clientWidth || 390, height = cafe3d.dock?.offsetTop - cafe3d.hud?.offsetHeight || 400;
  return Math.max(Math.min(1, width / ((right - left) * CAFE3D_UNIT), Math.max(120, height) / ((bottom - top) * CAFE3D_UNIT)), zoom);
}

function layoutStudyCafe3d() {
  const footer = [...document.querySelectorAll(".student-footer-menu")].find((node) => node.getAttribute("aria-hidden") !== "true" && node.offsetHeight);
  const inset = footer ? Math.max(0, window.innerHeight - footer.getBoundingClientRect().top) : 0;
  cafe3d.root.style.setProperty("--cafe3d-bottom", `${inset + 10}px`);
  cafe3d.root.style.setProperty("--cafe3d-dock", `${cafe3d.dock.offsetHeight}px`);
  cafe3d.zoom = cafe3dMinZoom(cafe3d.zoom);
  placeStudyCafe3d();
}

function placeStudyCafe3d() {
  const unit = CAFE3D_UNIT * cafe3d.zoom;
  const width = cafe3d.root.clientWidth;
  const top = cafe3d.hud.offsetHeight;
  // 교실이 화면보다 작으면 가운데에 두고, 크면 교실 끝까지만 움직인다.
  const keep = (value, low, high, middle = 0.5) => (low > high ? low + (high - low) * middle : Math.max(low, Math.min(high, value)));
  cafe3d.x = keep(cafe3d.x, width - CAFE3D_BOUNDS.right * unit, -CAFE3D_BOUNDS.left * unit);
  cafe3d.y = keep(cafe3d.y, cafe3d.dock.offsetTop - CAFE3D_BOUNDS.bottom * unit, top - CAFE3D_BOUNDS.top * unit, 0.8); // 확대 버튼이 좌석을 가리지 않게 조금 위로 둔다
  cafe3d.world.style.setProperty("--cafe3d-zoom", String(cafe3d.zoom));
  cafe3d.world.style.transform = `translate(${cafe3d.x}px,${cafe3d.y}px) scale(${cafe3d.zoom})`;
  cafe3d.world.classList.toggle("far", cafe3d.zoom < 0.8);
  cafe3d.zoomIn.disabled = cafe3d.zoom >= 1.5;
  cafe3d.zoomOut.disabled = cafe3d.zoom <= cafe3dMinZoom(0);
}

function centerStudyCafe3d() {
  const seatNumber = getMyStudyCafeSeatNumber();
  const here = seatNumber && Math.floor((seatNumber - 1) / STUDY_CAFE_ROOM_SIZE) === (studyCafePreviewState.activeRoomIndex || 0);
  const [x, z] = here ? cafe3dSeatCell(seatNumber) : [12.8, 12.8];
  const [left, top] = cafe3dPoint(x, z);
  cafe3d.x = cafe3d.root.clientWidth / 2 - left * cafe3d.zoom;
  cafe3d.y = (cafe3d.hud.offsetHeight + cafe3d.dock.offsetTop) / 2 + 20 - top * cafe3d.zoom;
  placeStudyCafe3d();
}

function zoomStudyCafe3d(zoom, x, y) {
  const next = Math.min(1.5, cafe3dMinZoom(zoom));
  cafe3d.x = x - (x - cafe3d.x) * next / cafe3d.zoom;
  cafe3d.y = y - (y - cafe3d.y) * next / cafe3d.zoom;
  cafe3d.zoom = next;
  placeStudyCafe3d();
}

function stepStudyCafe3dZoom(factor) {
  zoomStudyCafe3d(cafe3d.zoom * factor, cafe3d.root.clientWidth / 2, (cafe3d.hud.offsetHeight + cafe3d.dock.offsetTop) / 2);
}

function wakeStudyCafe3d() {
  window.clearTimeout(cafe3d.stillTimer);
  cafe3d.root.classList.remove("still");
  cafe3d.stillTimer = window.setTimeout(() => cafe3d.root.classList.add("still"), CAFE3D_STILL_MS);
}

function bindStudyCafe3dGestures() {
  const { root, world, touches } = cafe3d;
  const point = (event) => { const box = root.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const middle = () => { const [a, b] = [...touches.values()]; return { distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };
  const overUi = (target) => Boolean(target.closest(".cafe3d-hud .cafe3d-title-actions, .cafe3d-hud .cafe3d-actions, .cafe3d-hud .study-cafe-room-tabs, .cafe3d-dock, .cafe3d-zoom, .cafe3d-saver, .study-cafe-seat-loading"));
  for (const type of ["pointerdown", "keydown", "wheel"]) root.addEventListener(type, wakeStudyCafe3d, { capture: true, passive: true });
  root.addEventListener("pointerdown", (event) => {
    if (overUi(event.target) || touches.size > 1) return;
    touches.set(event.pointerId, point(event));
    if (touches.size === 1) { cafe3d.moved = false; cafe3d.start = point(event); } else { cafe3d.moved = true; cafe3d.pinch = middle(); }
  });
  window.addEventListener("pointermove", (event) => {
    if (!touches.has(event.pointerId)) return;
    const before = touches.get(event.pointerId);
    const now = point(event);
    if (touches.size === 2) {
      touches.set(event.pointerId, now);
      const next = middle();
      cafe3d.x += next.x - cafe3d.pinch.x;
      cafe3d.y += next.y - cafe3d.pinch.y;
      zoomStudyCafe3d(cafe3d.zoom * next.distance / cafe3d.pinch.distance, next.x, next.y);
      cafe3d.pinch = next;
      return;
    }
    if (!cafe3d.moved && Math.hypot(now[0] - cafe3d.start[0], now[1] - cafe3d.start[1]) <= 6) return;
    cafe3d.moved = true;
    touches.set(event.pointerId, now);
    cafe3d.x += now[0] - before[0];
    cafe3d.y += now[1] - before[1];
    placeStudyCafe3d();
  });
  // 드래그 직후의 탭은 브라우저가 click을 생략할 수 있어 손을 뗄 때 직접 선택한다. 키보드 선택만 click(detail 0)으로 처리한다.
  window.addEventListener("pointerup", (event) => {
    if (!touches.delete(event.pointerId) || cafe3d.moved) return;
    document.elementFromPoint(event.clientX, event.clientY)?.closest(".cafe3d-seat")?.click();
  });
  window.addEventListener("pointercancel", (event) => { if (touches.delete(event.pointerId)) cafe3d.moved = true; });
  world.addEventListener("click", (event) => { if (event.detail) event.stopPropagation(); }, true);
  // 터치 뒤에 따라오는 click이 방금 열린 창의 버튼을 누르지 않게 한다.
  root.addEventListener("touchend", (event) => { if (!overUi(event.target) && event.cancelable) event.preventDefault(); }, { passive: false });
  root.addEventListener("wheel", (event) => { if (overUi(event.target)) return; event.preventDefault(); zoomStudyCafe3d(cafe3d.zoom * Math.exp(-event.deltaY * 0.0015), ...point(event)); }, { passive: false });
  world.addEventListener("focusin", (event) => {
    if (!event.target.matches(".cafe3d-seat:focus-visible")) return;
    const box = event.target.getBoundingClientRect();
    cafe3d.x += root.clientWidth / 2 - box.x - box.width / 2;
    cafe3d.y += root.clientHeight * 0.42 - box.y - box.height / 2;
    placeStudyCafe3d();
  });
  window.addEventListener("resize", () => { if (root.isConnected) layoutStudyCafe3d(); });
}

// ---- 검은 화면 절전모드 ----
function setStudyCafe3dPowerSaving(on) {
  studyCafePowerSavingPreference = on;
  try { localStorage.setItem("study-cafe-power-saving", String(on)); } catch { /* 이번 방문에만 적용한다. */ }
  studyCafePowerSavingMemberUpdatedAt = 0;
  studyCafePowerSavingFireUpdatedAt = 0;
  syncStudyCafePowerSavingMode();
}

// syncStudyCafePowerSavingMode가 부른다. 켜져 있는 동안 기존 절전 규칙(순위 60초·다른 사람 시간 30초 간격)을 그대로 따른다.
function syncStudyCafe3dBlack() {
  const show = isStudyCafe3dEnabled() && currentRoute === "study-cafe" && isStudyCafePowerSavingEnabled();
  const current = document.querySelector(".cafe3d-black");
  if (show === Boolean(current)) return;
  if (!show) { current.remove(); syncStudentThemeColor(); return; }
  let slid = 0;
  const unlock = () => setStudyCafe3dPowerSaving(false);
  const slider = el("input", { type: "range", min: "0", max: "100", value: "0", ariaLabel: "밀어서 잠금 해제" });
  // 한 번에 건너뛴 값은 잘못 누른 것으로 보고 무시한다.
  slider.addEventListener("input", () => { if (slider.value - slid > 35) slider.value = String(slid); slid = Number(slider.value); if (slid >= 95) unlock(); });
  slider.addEventListener("change", () => { if (slid < 95) { slid = 0; slider.value = "0"; } });
  slider.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === "End") { event.preventDefault(); unlock(); } });
  document.body.appendChild(el("div", { className: "cafe3d-black", role: "dialog", ariaModal: "true", ariaLabel: "절전 화면" }, [
    el("div", { className: "cafe3d-black-copy" }, [el("p", {}, "론박스터디"), el("time", { "data-study-member-time": "mine" }), el("p", { "data-cafe3d-black-subject": "true" })]),
    el("label", {}, [el("span", {}, "밀어서 잠금 해제"), slider]),
  ]));
  syncStudentThemeColor();
  updateStudyCafe3dBlack();
  slider.focus({ preventScroll: true });
}

function updateStudyCafe3dBlack() {
  const black = document.querySelector(".cafe3d-black");
  if (!black) return;
  black.querySelector("time").textContent = formatStudyCafeMemberTime(getStudyCafeMemberSeconds(null, true));
  black.querySelector("[data-cafe3d-black-subject]").textContent = studyCafePreviewState.subject
    ? `${studyCafePreviewState.subject} ${studyCafeExternalVisit ? "인강·MBT 공부 중" : studyCafePreviewState.paused ? "잠시 멈춤" : "공부 중"}` : "오늘 공부한 시간";
  // 화면에 자국이 남지 않도록 1분마다 글자 위치를 조금 옮긴다.
  const step = Math.floor(Date.now() / 60000) % 4;
  black.querySelector(".cafe3d-black-copy").style.transform = `translate(${[0, 8, 0, -8][step]}px,${[0, 10, 20, 10][step]}px)`;
}
