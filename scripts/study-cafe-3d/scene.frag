#version 300 es
precision highp float;
// 입체 스터디카페: 벽 조각(uMode 0), 좌석(1), 이어 붙는 바닥(2), 화분(3), 공부시간 불꽃(4), 교탁에 선 선생님(5)을 같은 조명·각도로 그린다.
uniform vec4 uClip; // 벽 조각이 차지하는 범위: x최소, x최대, z최소, z최대
uniform vec2 uOrigin; uniform float uScale; // uPart: 그릴 부위(1 책상, 2 의자, 4 몸, 8 머리·모자, 16 책상 소품). 앞을 가리는 책상은 투명하게 비워 겹쳐 쓸 수 있게 한다.
/*INTS*/
int gMask = 31;
uniform vec3 uShirt, uHairCol, uChair; uniform float uPose;
out vec4 outColor;
const vec3 CAM = uBust == 1 ? normalize(vec3(1., .30, 1.)) : normalize(vec3(1., .92, 1.)), RT = normalize(vec3(1., 0., -1.)); // 랭킹 상반신은 눈높이에 가깝게 본다
const vec3 SUN = normalize(vec3(.62, 1.25, .30));
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float ell(vec3 p, vec3 r) { float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.) / k1; }
float cap(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)) - r; }
float cyl(vec3 p, float r, float h, float e) { vec2 d = vec2(length(p.xz) - r, abs(p.y) - h) + e; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - e; }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void add(inout vec2 r, float d, float m) { if (d < r.x) r = vec2(d, m); }
vec3 bustSpace(vec3 p) { p.xz -= vec2(0, -.6); p.xz = rot(-.785) * p.xz; p.xz += vec2(0, -.6); return p; }
vec3 gShift = vec3(0); // 책상 소품: 고른 자리(슬롯)로 옮기는 양
vec3 headSpace(vec3 p) { if (uBust == 1) { p -= vec3(0, 1.36, -.50); p.yz = rot(-.06) * p.yz; return p; } p -= vec3(.02, 1.36, -.50); p.yz = rot(uMode == 5 ? .0 : -.20 - uPose * .05) * p.yz; p.xz = rot(uMode == 5 ? .60 : -.50 + uPose * .12) * p.xz; return p; }
// 선생님: 몸과 교탁은 학생(-z)을 마주 보고, 고개만 조금 돌려 옆얼굴이 보이게 한다.
vec3 teacherSpace(vec3 p) { return vec3(-p.x, p.y - .50, -p.z); }

float hairSdf(vec3 h) {
  float shell = ell(h - vec3(0, .045, -.035), vec3(.375, .365, .365));
  float face = ell(h - vec3(0, -.145, .33), vec3(.285, .30, .30));
  float d;
  if (uHair == 0) { // 기본: 앞머리를 넘긴 머리
    d = smax(shell, -face, .03); d = smax(d, -(h.y + .12 + .2 * max(h.z, 0.)), .05);
    if (uHat == 0) d = smin(d, cap(h, vec3(.15, .28, .20), vec3(-.22, .20, .22), .085), .06);
  } else if (uHair == 1) { // 스포츠 컷
    shell = ell(h - vec3(0, .04, -.03), vec3(.352, .345, .350));
    d = smax(shell, -ell(h - vec3(0, -.09, .34), vec3(.31, .30, .30)), .03); d = smax(d, -(h.y + .04 + .25 * max(h.z, 0.)), .04);
    if (uHat == 0) d = smin(d, box(h - vec3(0, .31, .10), vec3(.20, .055, .15), .05), .08);
  } else if (uHair == 2) { // 삐죽 숏컷
    d = smax(shell, -face, .03); d = smax(d, -(h.y + .13), .05);
    if (uHat == 0) for (int i = 0; i < 8; i++) { float a = float(i) * 2.4 + .9, t = .10 + .95 * fract(float(i) * .618 + .2); vec3 n = normalize(vec3(cos(a) * t, .72, sin(a) * t - .12)); vec3 c = vec3(0, .05, -.04); float u = clamp(dot(h - c, n) / .49, 0., 1.); d = smin(d, (length(h - c - n * u * .49) - .235 * (1. - u * .86)) * .7, .05); }
    for (int i = 0; i < 4; i++) { float x = -.225 + .15 * float(i); vec3 a = vec3(x, .19, .255), b = vec3(x + .055, .025, .325); float u = clamp(dot(h - a, b - a) / dot(b - a, b - a), 0., 1.); d = smin(d, (length(h - mix(a, b, u)) - .088 * (1. - u * .80)) * .8, .03); }
  } else if (uHair == 3) { // 버섯 머리
    shell = smin(shell, ell(h - vec3(0, -.03, -.03), vec3(.425, .25, .40)), .10);
    d = smax(shell, -ell(h - vec3(0, -.20, .36), vec3(.275, .27, .34)), .03); d = smax(d, -(h.y + .14), .07);
  } else if (uHair == 4) { // 내추럴 웨이브
    float w = .028 * (sin(h.x * 24.) * sin(h.y * 24. + 1.) * sin(h.z * 24.));
    d = smax(ell(h - vec3(0, .075, -.03), vec3(.41, .385, .385)) + w, -ell(h - vec3(0, -.15, .36), vec3(.29, .29, .31)), .04); d = smax(d, -(h.y + .13), .06);
  } else if (uHair == 6) { // 론쌤: 가르마를 타서 양쪽으로 넘긴 머리
    d = smax(shell, -ell(h - vec3(.02, -.11, .34), vec3(.285, .31, .30)), .03); d = smax(d, -(h.y + .10 + .2 * max(h.z, 0.)), .05);
    d = smin(d, cap(h, vec3(.04, .31, .17), vec3(-.17, .235, .22), .085), .05); d = smin(d, cap(h, vec3(-.17, .235, .22), vec3(-.285, .06, .17), .062), .05);
    d = smin(d, cap(h, vec3(.10, .30, .17), vec3(.21, .22, .20), .075), .03); d = smin(d, cap(h, vec3(.21, .22, .20), vec3(.295, .06, .15), .058), .05);
  } else if (uHair == 7) { // 나쌤: 옆을 짧게 자르고 앞머리를 내린 머리
    shell = ell(h - vec3(0, .05, -.03), vec3(.360, .350, .355));
    d = smax(shell, -ell(h - vec3(0, -.21, .34), vec3(.30, .30, .30)), .02); d = smax(d, -(h.y + .03 + .25 * max(h.z, 0.)), .03);
    for (int i = 0; i < 6; i++) { float x = -.215 + .083 * float(i); vec3 a = vec3(x, .25, .20), b = vec3(x + .03, .075 + .018 * float(i % 2), .315); float u = clamp(dot(h - a, b - a) / dot(b - a, b - a), 0., 1.); d = smin(d, (length(h - mix(a, b, u)) - .070 * (1. - u * .55)) * .8, .025); }
  } else { // 하이 포니테일
    d = smax(shell, -ell(h - vec3(.04, -.125, .34), vec3(.29, .30, .31)), .03); d = smax(d, -(h.y + .12), .05);
    float y = uHat == 0 ? 0. : -.22; d = min(d, smin(ell(h - vec3(.27, .34 + y, -.22), vec3(.13, .12, .12)), cap(h, vec3(.36, .28 + y, -.24), vec3(.43, -.10 + y, -.20), .085), .10));
  }
  return uHat == 0 || (uHat >= 4 && uHat != 6) ? d : smax(d, h.y - (uHat == 2 || uHat == 6 ? .13 : .17), .02);
}
// 모자: 1 네이비 캡, 2 버킷햇, 3 해경 정모
vec2 hatSdf(vec3 h) {
  vec2 r = vec2(1e5, 0.); if (uHat == 0) return r; h.yz = rot(-.10) * h.yz;
  if (uHat == 1) { add(r, smax(ell(h - vec3(0, .08, -.03), vec3(.415, .365, .415)), -(h.y - .10), .02), 70.); vec3 q = h - vec3(0, .115, .40); q.y += .35 * q.z * q.z + .25 * q.x * q.x; add(r, smax(ell(q, vec3(.29, .034, .27)), -(h.z - .22), .02) * .8, 71.); add(r, ell(h - vec3(0, .447, -.03), vec3(.035, .02, .035)), 71.); }
  if (uHat == 2) { add(r, smax(smin(ell(h - vec3(0, .12, -.03), vec3(.405, .33, .405)), 1e3, .01), -(h.y - .10), .02), 72.); float rr = length(h.xz - vec2(0, -.03)), t = clamp((rr - .36) / .20, 0., 1.); add(r, max(abs(h.y - mix(.165, .075, t)) - .022, max(rr - .555, .33 - rr)) * .85, 72.); add(r, max(abs(h.y - .20) - .03, abs(rr - .395) - .018) * .8, 73.); }
  if (uHat == 3) { add(r, smax(ell(h - vec3(0, .335, -.03), vec3(.50, .115, .49)), -(h.y - .25), .05), 74.); add(r, cyl(h - vec3(0, .20, -.03), .392, .085, .02), 75.); vec3 q = h - vec3(0, .135, .36); q.y += .45 * q.z + .25 * q.x * q.x; add(r, smax(ell(q, vec3(.27, .030, .20)), -(h.z - .24), .02) * .8, 76.); add(r, ell(h - vec3(0, .255, .375), vec3(.055, .065, .03)), 77.); add(r, max(abs(h.y - .135) - .014, abs(length(h.xz - vec2(0, -.03)) - .40) - .012) * .8, 77.); }
  if (uHat == 4) { // 헤드셋
    vec3 q = h - vec3(0, .03, -.02); add(r, max(abs(length(q.xy) - .445) - .028, max(abs(q.z) - .045, -q.y - .02)) * .9, 91.);
    vec3 e = vec3(abs(h.x), h.yz) - vec3(.415, -.06, -.02); add(r, smin(ell(e, vec3(.085, .135, .125)), ell(e - vec3(-.04, 0, 0), vec3(.05, .11, .1)), .02), 90.);
    add(r, cap(h, vec3(.42, -.12, .06), vec3(.24, -.26, .28), .018), 90.); add(r, ell(h - vec3(.23, -.27, .29), vec3(.035, .03, .035)), 91.); }
  if (uHat == 5) { // 고양이 귀 머리띠
    vec3 q = h - vec3(0, .02, .04); add(r, max(abs(length(q.xy) - .415) - .022, max(abs(q.z) - .03, -q.y - .05)) * .9, 92.);
    vec3 e = vec3(abs(h.x), h.yz) - vec3(.21, .36, .05); e.xy = rot(.38) * e.xy; float t = clamp((e.y + .02) / .2, 0., 1.); float ear = max(max(abs(e.x) - .12 * (1. - t), abs(e.z) - .035), max(-e.y - .02, e.y - .18)) * .8;
    add(r, ear, 92.); vec3 f = e - vec3(0, .02, .03); add(r, max(max(abs(f.x) - .07 * (1. - clamp((f.y + .01) / .14, 0., 1.)), abs(f.z) - .01), max(-f.y, f.y - .12)) * .8, 93.); }
  if (uHat == 6) { // 털모자
    add(r, smax(ell(h - vec3(0, .08, -.03), vec3(.415, .37, .415)), -(h.y - .05), .02), 94.); add(r, cyl(h - vec3(0, .075, -.03), .425, .05, .04), 95.); add(r, length(h - vec3(0, .45, -.04)) - .095, 95.); }
  if (uHat == 7) { // 리본 머리핀
    vec3 q = h - vec3(.21, .27, .14); q.xy = rot(-.5) * q.xy; vec3 w = vec3(abs(q.x), q.yz); w.xy = rot(.35) * w.xy;
    add(r, ell(w - vec3(.08, 0, 0), vec3(.085, .055, .028)), 96.); add(r, ell(q, vec3(.032, .036, .034)), 97.);
    vec3 t = vec3(abs(q.x), q.yz) - vec3(.035, -.07, -.005); t.xy = rot(-.35) * t.xy; add(r, box(t, vec3(.022, .055, .012), .01), 96.); }
  return r;
}
// 책상 소품: 1 새싹 2 스탠드 3 책 더미 4 응원 오리 5 경비함 6 고속단정
const vec3 SLOT0 = vec3(-.42, 0, -.20), SLOT1 = vec3(.44, 0, -.17), SLOT2 = vec3(.44, 0, .27), SLOT3 = vec3(-.40, 0, .32);
vec3 itemHome() { return uItem == 1 ? vec3(-.56, 0, -.20) : uItem == 2 ? vec3(-.58, 0, .20) : uItem == 3 ? vec3(.50, 0, -.17) : uItem == 4 ? vec3(-.36, 0, .33) : uItem == 5 ? vec3(.46, 0, .27) : uItem == 6 ? vec3(.02, 0, .375) : vec3(0); }
void deskItem(inout vec2 r, vec3 p) {
  p -= gShift;
  if (uItem == 7) { add(r, box(p - vec3(0, .768, -.02), vec3(.19, .012, .13), .01), 98.); add(r, box(p - vec3(0, .781, -.05), vec3(.15, .002, .07), .002), 105.);
    vec3 q = p - vec3(0, .89, .14); q.yz = rot(-.28) * q.yz; add(r, box(q, vec3(.19, .125, .008), .008), 98.); add(r, box(q + vec3(0, 0, .007), vec3(.17, .105, .003), .002), 99.); add(r, cyl(vec3(q.x, -q.z, q.y) - vec3(0, .009, .01), .03, .002, .001), 106.); }
  if (uItem == 8) { vec3 q = p - vec3(0, .755, 0); add(r, smin(ell(q - vec3(0, .075, 0), vec3(.10, .08, .09)), ell(q - vec3(0, .19, .02), vec3(.09, .082, .08)), .04), 100.); vec3 e = vec3(abs(q.x), q.yz) - vec3(.05, .265, .02); add(r, max(max(abs(e.x) - .035 * (1. - clamp(e.y / .06 + .5, 0., 1.)), abs(e.z) - .015), abs(e.y) - .035), 100.); add(r, cap(q, vec3(-.07, .04, -.07), vec3(-.13, .14, -.10), .02), 100.); }
  if (uItem == 9) { vec3 q = p - vec3(0, .755, 0); add(r, cyl(q - vec3(0, .012, 0), .075, .012, .006), 14.); add(r, cyl(q - vec3(0, .238, 0), .075, .012, .006), 14.); for (int i = 0; i < 3; i++) { float a = float(i) * 2.094; add(r, cap(q, vec3(cos(a) * .06, .02, sin(a) * .06), vec3(cos(a) * .06, .23, sin(a) * .06), .008), 14.); }
    add(r, smin(ell(q - vec3(0, .075, 0), vec3(.05, .06, .05)), ell(q - vec3(0, .175, 0), vec3(.05, .06, .05)), .03), 101.); }
  if (uItem == 10) { vec3 q = p - vec3(0, .755, 0); add(r, smax(cyl(q - vec3(0, .07, 0), .072, .07, .015), -cyl(q - vec3(0, .14, 0), .06, .015, .0), .01), 103.); add(r, cyl(q - vec3(0, .125, 0), .062, .004, .002), 104.); vec3 h = q - vec3(.085, .075, 0); add(r, max(abs(length(h.xy) - .035) - .011, abs(h.z) - .011), 103.); }
  if (uItem == 1) { vec3 q = p - vec3(-.56, .755, -.20); add(r, cyl(q - vec3(0, .07, 0), .085, .07, .02), 80.); add(r, cyl(q - vec3(0, .138, 0), .07, .008, .004), 14.); add(r, cap(q, vec3(0, .13, 0), vec3(.01, .25, .01), .012), 39.); vec3 a = q - vec3(.075, .29, .02); a.xy = rot(-.55) * a.xy; add(r, ell(a, vec3(.085, .028, .05)) * .8, 39.); a = q - vec3(-.065, .275, .02); a.xy = rot(.6) * a.xy; add(r, ell(a, vec3(.075, .026, .045)) * .8, 39.); }
  if (uItem == 2) { add(r, cyl(p - vec3(-.58, .77, .20), .095, .018, .012), 4.); add(r, cap(p, vec3(-.60, .77, .20), vec3(-.60, 1.14, .20), .016), 4.); add(r, cap(p, vec3(-.60, 1.14, .20), vec3(-.46, 1.21, .16), .016), 4.); add(r, ell(p - vec3(-.42, 1.18, .15), vec3(.14, .065, .115)), 5.); }
  if (uItem == 3) { add(r, box(p - vec3(.50, .79, -.17), vec3(.16, .035, .20), .012), 11.); add(r, box(p - vec3(.51, .86, -.16), vec3(.15, .033, .18), .012), 12.); vec3 q = p - vec3(.50, .925, -.17); q.xz = rot(.25) * q.xz; add(r, box(q, vec3(.13, .03, .165), .012), 81.); }
  if (uItem == 4) { vec3 q = p - vec3(-.36, .755, .33); add(r, smin(ell(q - vec3(0, .075, 0), vec3(.10, .078, .115)), ell(q - vec3(0, .10, -.10), vec3(.04, .035, .05)), .04), 82.); add(r, ell(q - vec3(.01, .185, .045), vec3(.068, .066, .066)), 83.); add(r, ell(q - vec3(.02, .172, .118), vec3(.034, .016, .032)), 84.); }
  if (uItem == 5) { vec3 q = p - vec3(.46, .755, .27); q.xz = rot(.0) * q.xz; float tp = 1. - smoothstep(.10, .31, q.x) * .92; add(r, max(box(q - vec3(0, .05, 0), vec3(.30, .05, .085 * tp), .012), -q.y) * .7, 85.); add(r, box(q - vec3(-.05, .135, 0), vec3(.13, .045, .055), .015), 86.); add(r, box(q - vec3(-.01, .20, 0), vec3(.065, .03, .045), .012), 87.); add(r, cap(q, vec3(-.06, .20, 0), vec3(-.06, .32, 0), .008), 4.); add(r, ell(q - vec3(-.01, .245, 0), vec3(.03, .018, .035)), 88.); add(r, cap(q, vec3(.15, .125, 0), vec3(.215, .135, 0), .012), 4.); }
  if (uItem == 6) { vec3 q = p - vec3(.02, .755, .375); float tp = 1. - smoothstep(.07, .22, q.x) * .85; add(r, box(q - vec3(0, .035, 0), vec3(.20, .03, .055 * tp), .012) * .7, 4.); float side = cap(vec3(q.x, q.y, abs(q.z)), vec3(-.19, .062, .062), vec3(.10, .062, .062), .028); side = smin(side, cap(vec3(q.x, q.y, abs(q.z)), vec3(.10, .062, .062), vec3(.215, .07, .0), .028), .02); add(r, side, 89.); add(r, box(q - vec3(-.05, .10, 0), vec3(.045, .04, .03), .01), 86.); add(r, box(q - vec3(-.22, .07, 0), vec3(.022, .05, .025), .01), 4.); }
}

bool primary = false; // 카메라 광선만 사람 경계구에서 멈춘다(그림자·음영 계산에는 쓰지 않는다)
vec2 station(vec3 p) {
  vec2 r = vec2(1e5, 0.);
  if ((gMask & 1) != 0) {
    add(r, box(p - vec3(0, .72, .05), vec3(.80, .035, .42), .03), 1.);
    add(r, box(p - vec3(.72, .35, .05), vec3(.035, .35, .36), .02), 2.); add(r, box(p - vec3(-.72, .35, .05), vec3(.035, .35, .36), .02), 2.);
    add(r, box(p - vec3(0, .47, .32), vec3(.70, .20, .02), .015), 2.); add(r, box(p - vec3(-.80, .88, .02), vec3(.03, .32, .47), .03), 3.);
    if (uProp == 1) { vec3 b = p - vec3(.02, .775, .06); b.y -= .05 * abs(b.x); add(r, box(b, vec3(.27, .022, .18), .012) * .9, 8.); }
  }
  if ((gMask & 2) != 0) {
    vec3 c = p - vec3(0, 0, uPerson == 1 ? 0. : .40); bool lux = uChairType == 4;
    add(r, box(c - vec3(0, .46, -.70), vec3(.27, .055, .25), .05), 6.); add(r, box(c - vec3(0, lux ? .90 : .82, -1.00), vec3(.28, lux ? .36 : .27, .045), .045), 6.);
    if (lux) { add(r, box(c - vec3(0, 1.33, -.985), vec3(.17, .075, .05), .05), 6.); add(r, box(vec3(abs(c.x), c.yz) - vec3(.335, .66, -.72), vec3(.035, .025, .20), .02), 78.); add(r, cap(vec3(abs(c.x), c.yz), vec3(.335, .48, -.82), vec3(.335, .65, -.82), .02), 78.); }
    add(r, cap(c, vec3(0, .10, -.70), vec3(0, .44, -.70), .035), 7.); add(r, box(c - vec3(0, .08, -.70), vec3(.26, .028, .035), .02), 7.); add(r, box(c - vec3(0, .08, -.70), vec3(.035, .028, .26), .02), 7.);
  }
  if ((gMask & 16) != 0) deskItem(r, p);
  if (uBust == 1) p = bustSpace(p);
  if ((gMask & 12) == 0) return r;
  float bound = length(p - vec3(0, 1.05, -.5)) - 1.3;
  if (bound > 0.) { if (primary) r.x = min(r.x, bound + .05); return r; }
  if ((gMask & 4) != 0) {
    float body = smin(ell(p - vec3(0, .72, -.66), vec3(.245, .30, .20)), ell(p - vec3(0, .93, -.61), vec3(.215, .16, .165)), .10);
    float arm = uBust == 1 ? min(cap(p, vec3(.215, .95, -.60), vec3(.265, .71, -.55), .075), cap(p, vec3(-.215, .95, -.60), vec3(-.265, .71, -.55), .075)) : min(smin(cap(p, vec3(.205, .95, -.59), vec3(.30, .79, -.36), .078), cap(p, vec3(.30, .79, -.36), vec3(.15, .815, -.08), .068), .05), smin(cap(p, vec3(-.205, .95, -.59), vec3(-.30, .79, -.36), .078), cap(p, vec3(-.30, .79, -.36), vec3(-.14, .815, -.06), .068), .05));
    add(r, smin(body, arm, .05), 15.);
    if (uOutfit == 2) { add(r, ell(p - vec3(0, 1.02, -.80), vec3(.25, .13, .15)), 15.); add(r, min(cap(p, vec3(.06, 1.0, -.47), vec3(.07, .86, -.45), .012), cap(p, vec3(-.06, 1.0, -.47), vec3(-.07, .86, -.45), .012)), 20.); }
    if (uBust == 1) { add(r, ell(vec3(abs(p.x), p.yz) - vec3(.27, .655, -.54), vec3(.058, .05, .062)), 16.); } else {
    add(r, ell(p - vec3(.145, .82, -.02), vec3(.06, .048, .07)), 16.); add(r, ell(p - vec3(-.13, .82, 0.), vec3(.06, .048, .07)), 16.); add(r, cap(p, vec3(0, 1.02, -.58), vec3(0, 1.14, -.55), .075), 16.);
    if (uOutfit == 1) add(r, box(vec3(abs(p.x), p.yz) - vec3(.19, 1.055, -.60), vec3(.075, .016, .05), .014), 79.);
    if (uMode == 1 && uBust == 0) add(r, min(cap(p, vec3(.12, .55, -.60), vec3(.13, .52, -.22), .095), cap(p, vec3(-.12, .55, -.60), vec3(-.13, .52, -.22), .095)), 18.);
    if (uMode == 1 && uBust == 0) add(r, min(cap(p, vec3(.13, .52, -.22), vec3(.13, .12, -.20), .08), cap(p, vec3(-.13, .52, -.22), vec3(-.13, .12, -.20), .08)), 18.);
    if (uMode == 1) add(r, cap(p, vec3(.15, .80, .04), vec3(.20, .98, -.04), .011), 21.); }
  }
  if ((gMask & 8) != 0) {
    vec3 h = headSpace(p);
    float head = smin(ell(h, vec3(.335, .315, .315)), ell(h - vec3(0, -.11, .05), vec3(.265, .215, .235)), .08);
    head = min(head, ell(vec3(abs(h.x), h.yz) - vec3(.335, -.055, -.005), vec3(.05, .07, .045)));
    if (uHair == 6) { // 얇은 금색 둥근 안경
      vec3 g = vec3(abs(h.x), h.yz); float z = g.z - .345 + .33 * g.x;
      add(r, length(vec2(length(g.xy - vec2(.130, -.055)) - .090, z)) - .0085, 104.); add(r, cap(g, vec3(0, -.045, .345), vec3(.034, -.045, .334), .0095), 104.); add(r, cap(g, vec3(.226, -.05, .270), vec3(.345, -.035, .0), .0095), 104.);
    }
    add(r, head, 17.); add(r, hairSdf(h) * .85, 19.); vec2 hat = hatSdf(h); add(r, hat.x * .85, hat.y);
  }
  return r;
}

float plant(vec3 p, float s) { p /= s; float d = 1e5; for (int i = 0; i < 9; i++) { float a = float(i) * 2.4, l = .42 + .22 * fract(float(i) * .618); vec3 e = vec3(cos(a) * l * .75, .55 + l * 1.05, sin(a) * l * .75); vec3 m = mix(vec3(0, .4, 0), e, .68);
    vec3 q = p - m; q.xz = rot(a) * q.xz; q.xy = rot(.85) * q.xy; d = min(d, ell(q, vec3(.30, .045, .12))); d = min(d, cap(p, vec3(0, .35, 0), m, .014)); } return d * s * .7; }
vec2 room(vec3 p) {
  vec2 r = vec2(1e5, 0.);
  // 벽과 창문
  float wx = box(p - vec3(-.12, 1.6, 15.), vec3(.12, 1.6, 15.24), .02), wz = box(p - vec3(15., 1.6, -.12), vec3(15.24, 1.6, .12), .02);
  vec3 a = p; a.z = p.z - clamp(round((p.z - 2.1) / 2.9), 0., 8.) * 2.9 - 2.1; wx = max(wx, -box(a - vec3(0, 1.80, 0), vec3(.5, .92, 1.18), .05));
  vec3 b = p; b.x = p.x - 1.0 * 0. - clamp(round((p.x - 5.6) / 2.9), 0., 7.) * 2.9 - 5.6; wz = max(wz, -box(b - vec3(0, 1.80, 0), vec3(1.18, .92, .5), .05));
  if (uProp == 9) { // 큰 문구를 쓰는 창문 없는 벽
    a.y = b.y = 100.; wx = box(p - vec3(-.12, 1.6, 15.), vec3(.12, 1.6, 15.24), .02); wz = box(p - vec3(15., 1.6, -.12), vec3(15.24, 1.6, .12), .02); }
  add(r, wx, 31.); add(r, wz, 31.);
  add(r, box(a - vec3(-.20, 1.80, 0), vec3(.02, .95, 1.2), .0), 32.); add(r, box(b - vec3(0, 1.80, -.20), vec3(1.2, .95, .02), .0), 33.);
  add(r, min(box(a - vec3(-.10, 1.8, 0), vec3(.03, .92, .03), .01), box(a - vec3(-.02, .87, 0), vec3(.15, .035, 1.26), .02)), 34.);
  add(r, min(box(b - vec3(0, 1.8, -.10), vec3(.03, .92, .03), .01), box(b - vec3(0, .87, -.02), vec3(1.26, .035, .15), .02)), 34.);
  add(r, box(p - vec3(.02, .10, 15.), vec3(.03, .10, 15.), .01), 34.); add(r, box(p - vec3(15., .10, .02), vec3(15., .10, .03), .01), 34.);
  // 음료 바
  add(r, box(p - vec3(2.25, .48, .55), vec3(1.55, .48, .40), .03), 35.); add(r, box(p - vec3(2.25, .99, .57), vec3(1.62, .035, .46), .025), 1.);
  add(r, box(p - vec3(1.45, 1.29, .48), vec3(.30, .27, .24), .05), 36.); add(r, box(p - vec3(1.45, 1.23, .72), vec3(.20, .13, .03), .02), 37.);
  for (int i = 0; i < 4; i++) add(r, cyl(p - vec3(2.15 + float(i) * .20, 1.12, .60), .065, .09, .02), 13.);
  add(r, cyl(p - vec3(3.35, 1.15, .52), .13, .13, .03), 38.); add(r, plant(p - vec3(3.35, 1.10, .52), .42), 39.);
  // 선반과 책
  add(r, box(p - vec3(2.25, 1.95, .16), vec3(1.35, .03, .16), .015), 1.); add(r, box(p - vec3(2.25, 2.55, .16), vec3(1.35, .03, .16), .015), 1.);
  { vec3 q = p - vec3(2.25, 2.13, .16); float id = clamp(round(q.x / .105), -10., 3.); float hh = .13 + .04 * hash(vec2(id, 1.)); q.x -= id * .105; q.y += .15 - hh; add(r, box(q, vec3(.043, hh, .11), .008) * .8, 50. + mod(id + 12., 5.)); }
  { vec3 q = p - vec3(2.25, 2.73, .16); float id = clamp(round(q.x / .105), -3., 10.); float hh = .12 + .05 * hash(vec2(id, 5.)); q.x -= id * .105; q.y += .15 - hh; add(r, box(q, vec3(.043, hh, .11), .008) * .8, 50. + mod(id * 2. + 12., 5.)); }
  // 화분
  add(r, cyl(p - vec3(.75, .26, 1.35), .25, .26, .05), 38.); add(r, plant(p - vec3(.75, .28, 1.35), 1.0), 39.);
  add(r, cyl(p - vec3(4.65, .26, .62), .23, .26, .05), 38.); add(r, plant(p - vec3(4.65, .28, .62), .95), 39.);
  return r;
}
// 이름표에 붙는 작은 불꽃: 아래가 둥글고 끝이 휘는 물방울을 겹친다. 화면 평면 좌표(x 오른쪽, y 위, z 앞)를 쓴다.
float drop(vec3 q, float h, float r, float lean) {
  float t = clamp(q.y / h, 0., 1.); q.x -= lean * t * t - .05 * sin(t * 4.5) * h;
  float w = t < .32 ? sqrt(max(0., 1. - pow(1. - t / .32, 2.))) : pow(1. - (t - .32) / .68, .85) * (1. + .35 * (t - .32)); return max(length(vec2(q.x, q.z * 1.15)) - r * w, abs(q.y - h * .5) - h * .5) * .42;
}
vec3 plane(vec3 p) { vec3 up = cross(CAM, RT); if (up.y < 0.) up = -up; return vec3(dot(p, RT), dot(p, up), dot(p, CAM)); }
float flameQ(vec3 q) {
  float d = drop(q, 1.0, .33, .10);
  if (uFire > 1) d = smin(d, drop(q - vec3(.19, .03, 0), .60, .19, .15), .07);
  if (uFire > 2) d = smin(d, drop(q - vec3(-.20, .03, 0), .68, .19, -.13), .07);
  return d;
}
vec2 teacher(vec3 w) {
  gMask = 12; vec3 p = teacherSpace(w); vec2 r = station(p);
  add(r, min(cap(p, vec3(.12, .55, -.62), vec3(.12, -.42, -.62), .10), cap(p, vec3(-.12, .55, -.62), vec3(-.12, -.42, -.62), .10)), 106.);
  add(r, box(vec3(abs(p.x), p.yz) - vec3(.12, -.45, -.56), vec3(.09, .05, .16), .04), 4.);
  vec3 q = p - vec3(0, .11, .10);
  add(r, box(q, vec3(.52, .60, .27), .035), 101.); add(r, box(q - vec3(0, .62, 0), vec3(.60, .035, .35), .025), 102.); add(r, box(q - vec3(0, -.57, 0), vec3(.56, .04, .31), .02), 102.); add(r, box(q - vec3(0, .06, .275), vec3(.36, .36, .015), .012), 103.);
  q = p - vec3(0, .785, .05); q.y -= .05 * abs(q.x); add(r, box(q, vec3(.25, .02, .16), .012) * .9, 13.);
  add(r, cap(p, vec3(.42, .76, .20), vec3(.36, 1., .08), .012), 4.); add(r, ell(p - vec3(.35, 1.03, .06), vec3(.035, .045, .035)), 4.);
  return r;
}
vec2 map(vec3 p) {
  if (uMode == 5) return teacher(p);
  if (uMode == 4) return vec2(flameQ(plane(p)), 60.);
  if (uMode == 0) return room(p); if (uMode == 1) return station(p); if (uMode == 2) return vec2(p.y, 30.);
  vec2 r = vec2(cyl(p - vec3(0, .26, 0), .25, .26, .05), 38.); add(r, plant(p - vec3(0, .28, 0), 1.0), 39.); return r;
}
vec3 nrm(vec3 p) { vec2 e = vec2(.0012, -.0012); return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x + e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x); }
float shadow(vec3 o, vec3 d) { float r = 1., t = .05; for (int i = 0; i < 44; i++) { float h = map(o + d * t).x; r = min(r, 9. * h / t); t += clamp(h, .02, .25); if (r < .01 || t > 5.) break; } r = clamp(r, 0., 1.); return r * r * (3. - 2. * r); }
float ao(vec3 p, vec3 n) { float o = 0., s = 1.; for (int i = 1; i < 6; i++) { float h = .055 * float(i); o += (h - map(p + n * h).x) * s; s *= .72; } return clamp(1. - 1.6 * o, 0., 1.); }
vec3 C(int h) { vec3 c = vec3(float((h >> 16) & 255), float((h >> 8) & 255), float(h & 255)) / 255.; return pow(c, vec3(2.2)); }

vec3 sea(float u, float y) {
  vec3 c = mix(C(0xd9f0fb), C(0x7cc3ea), smoothstep(1.7, 2.8, y));
  float isl = 1.70 + .24 * exp(-pow((u - 3.1) * .9, 2.)) + .17 * exp(-pow((u - 4.6) * .8, 2.)) + .20 * exp(-pow((u - 9.6) * .8, 2.));
  if (y < isl) c = C(0x7fb3ae);
  if (y < 1.70) c = mix(C(0x2f7fb6), C(0x66b4da), smoothstep(.9, 1.7, y)) ;
  float cl = min(length((vec2(u, y) - vec2(1.6, 2.35)) * vec2(1., 2.2)), length((vec2(u, y) - vec2(7.5, 2.45)) * vec2(.9, 2.2))); c = mix(vec3(1.), c, smoothstep(.36, .40, cl));
  return c;
}
vec3 albedo(float m, vec3 p, out float em) {
  em = 0.;
  if (uMode == 5) { p = teacherSpace(p); if (m > 100.5) return m < 101.5 ? C(0xd9a56c) : m < 102.5 ? C(0xe8bd85) : m < 103.5 ? C(0x2f6f9f) : m < 105.5 ? C(0xc9a45c) : uShirt; }
  if (uBust == 1 && m > 14.5 && m < 97.5) p = bustSpace(p); if (m > 79.5) p -= gShift;
  if (m < 1.5) return mix(C(0xe2b98a), C(0xd6a876), .5 + .5 * sin(p.x * 3. + sin(p.z * 22.) * .8));
  if (m < 2.5) return C(0xf1ece4); if (m < 3.5) return C(0x2f6f9f) ; if (m < 4.5) return C(0x3a4250);
  if (m < 5.5) { em = .9; return C(0xffe3a3); } if (m < 6.5) return uChair; if (m < 7.5) return C(0x59616e);
  if (m < 8.5) { float l = step(.5, fract(p.z * 22.)) * step(.04, abs(p.x - .02)) * step(abs(abs(p.x - .02) - .14), .10) * step(abs(p.z - .08), .14); return abs(p.x - .02) < .006 ? C(0xbdb6a8) : mix(C(0xfffdf6), C(0xc7cede), l * .75); }
  if (m < 9.5) return C(0xc9d0d9);
  if (m < 10.5) return mix(C(0xffffff), C(0xb9c9de), step(.5, fract(p.z * 20.)) * step(abs(p.x), .12));
  if (m < 11.5) return C(0xe06a4c); if (m < 12.5) return C(0x3f8f7c); if (m < 13.5) return C(0xfdfcfa); if (m < 14.5) return C(0x6a4027);
  if (m < 15.5) {
    if (uOutfit == 3) { bool sleeve = abs(p.x) > .2 || p.z > -.45; if (sleeve || p.y > 1.02) return C(0x24375a); float s = min(abs(p.y - .80), abs(p.y - .70)); return s < .014 ? C(0xf2f4f0) : C(0xf4731c); }
    if (uOutfit == 4) { // 선생님 정장: 흰 셔츠, 넥타이, 깃, 소매 끝
      if (p.z > -.12) return C(0xf7f8fa); float v = .125 - (1.06 - p.y) * .48; if (p.z < -.56 || p.y < .78) return uShirt;
      if (abs(p.x) < v) return abs(p.x) > .032 ? C(0xf7f8fa) : uHair == 6 ? C(0x6e1f2c) : fract((p.x + p.y) * 14.) < .18 ? C(0xe9e4e4) : C(0x24345f);
      return abs(p.x) < v + .012 ? uShirt * .45 : uShirt; }
    if (uOutfit != 1) return uShirt; // 해경 정복: 깃 사이 흰 셔츠와 넥타이, 금색 단추, 소매 금줄
    vec3 c = C(0x1b2644); float v = .115 - (1.06 - p.y) * .62; if (p.z > -.52 && p.y > .86 && abs(p.x) < v) c = abs(p.x) < .026 ? C(0x10131c) : C(0xf7f8fa);
    if (p.z > -.56) { float b = min(length(vec2(abs(p.x) - .075, p.y - .845)), length(vec2(abs(p.x) - .075, p.y - .775))); c = mix(C(0xf0bf3f), c, smoothstep(.015, .020, b)); }
    float cuff = min(abs(p.z + .155), abs(p.z + .195)); if (p.z > -.24 && cuff < .011) c = C(0xf0bf3f); return c; } if (m < 16.5) return C(0xf7c9a6);
  if (m < 17.5) { // 얼굴
    vec3 h = headSpace(p), c = C(0xf9cfae); if (h.z < .05) return c; float ax = abs(h.x);
    c = mix(c, C(0xf3a08c), .55 * (1. - smoothstep(.02, .085, length((vec2(ax, h.y) - vec2(.205, -.135)) * vec2(1., 1.35)))));
    float eye = length((vec2(ax, h.y) - vec2(.128, -.062)) * vec2(1.35, 1.)); c = mix(C(0x2b2228), c, smoothstep(.054, .062, eye));
    c = mix(vec3(1.2), c, smoothstep(.013, .019, length(vec2(h.x - sign(h.x) * .128 - .012, h.y + .040))));
    float br = abs(h.y - .052 + 2.2 * (ax - .118) * (ax - .118)); if (ax > .085 && ax < .175) c = mix(mix(uHairCol, c, .35), c, smoothstep(.006, .013, br));
    float mo = abs(h.y + .172 - .9 * h.x * h.x * 4.); if (ax < .052) c = mix(C(0xa6503f), c, smoothstep(.006, .012, mo)); return c; }
  if (m < 18.5) return C(0x3d4a63); if (m < 19.5) return uHairCol; if (m < 20.5) return C(0xf4f5f7); if (m < 21.5) return C(0xf2b632);
  if (m < 30.5) { const float PL = 4.0217 / 12., LN = 4.0217 / 2.; float w = mod(floor(p.x / PL), 12.); float o = p.z + hash(vec2(w, 3.)) * LN; float id = hash(vec2(w, mod(floor(o / LN), 2.))); vec3 c = mix(C(0xcfae8a), C(0xc19c76), id); c *= .97 + .03 * sin(p.x * 6.2831853 / PL * 2. + sin(p.z * 6.2831853 / LN) * 1.5); float g = min(abs(fract(p.x / PL) - .5), 1.); float e = min(.5 - g, 1.) * PL; e = min(e, min(fract(o / LN), 1. - fract(o / LN)) * LN); return c * mix(.80, 1., smoothstep(.0, .016, e)); }
  if (m < 31.5) return p.y < .84 ? C(0x3e7ba8) : C(0xf6f1e7);
  if (m < 32.5) { em = 1.; return sea(p.z, p.y) * 1.3; } if (m < 33.5) { em = 1.; return sea(p.x + 3.2, p.y) * 1.3; }
  if (m < 34.5) return C(0xffffff); if (m < 35.5) return mix(C(0x2f6690), C(0x28597e), step(.94, fract(p.x / .52)));
  if (m < 36.5) return C(0xe9ebee); if (m < 37.5) return C(0x343b47); if (m < 38.5) return C(0xf4efe6); if (m < 39.5) return C(0x4f9a63);
  if (m > 89.5) {
    if (m < 90.5) return C(0xfbfbfb); if (m < 91.5) return C(0xf59ab7); if (m < 92.5) return C(0x3b3234); if (m < 93.5) return C(0xf6a8b8);
    if (m < 94.5) { vec3 h = headSpace(p); return C(0xf2b632) * (.9 + .1 * step(.5, fract(atan(h.x, h.z) * 9.))); } if (m < 95.5) return C(0xfff3d6);
    if (m < 96.5) return C(0xff6f8e); if (m < 97.5) return C(0xff4f74); if (m < 98.5) return C(0xd8dde4);
    if (m < 99.5) { em = .55; return mix(C(0x2a74c9), C(0xbfe2ff), step(.6, fract(p.y * 40.)) * .35); }
    if (m < 100.5) { vec3 q = p - vec3(0, .945, .10); float e = length(vec2(abs(q.x) - .033, q.y)); return e < .012 ? C(0x2b2228) : length(vec2(q.x, q.y + .025)) < .012 ? C(0xf38aa0) : C(0xf4e3cb); }
    if (m < 101.5) return p.y < .83 ? C(0xf2c55c) : C(0xcfe8f2); if (m < 102.5) return C(0xfbfaf6); if (m < 103.5) return C(0xfbfaf6);
    if (m > 104.5 && m < 105.5) return C(0x4a525e); if (m > 105.5 && m < 106.5) return C(0xf59ab7);
    if (length(p.xz) < .022) return C(0xfffaf0); return mix(C(0xc98f5a), C(0xfff3df), smoothstep(.02, .03, abs(length(p.xz) - .035)));
  }
  if (m > 69.5) {
    if (m < 70.5) { vec3 h = headSpace(p); return abs(h.x) < .006 && h.z > 0. ? C(0x16294a) : C(0x21406f); } if (m < 71.5) return C(0x1a3159);
    if (m < 72.5) return C(0xd9c39a); if (m < 73.5) return C(0x6f8f7a);
    if (m < 74.5) return C(0xfbfbf9); if (m < 75.5) return C(0x17213c); if (m < 76.5) return C(0x12151d); if (m < 77.5) return C(0xf0bf3f);
    if (m < 78.5) return C(0xc9a24d); if (m < 79.5) return C(0xf0bf3f); if (m < 80.5) return C(0xe8875f); if (m < 81.5) return C(0x3b74b0);
    if (m < 82.5) return C(0xffcf3a); if (m < 83.5) { vec3 q = p - vec3(-.35, .945, .375); return length(vec2(abs(q.x) - .034, q.y - .008)) < .012 && q.z > 0. ? C(0x2b2228) : C(0xffcf3a); } if (m < 84.5) return C(0xf08a2c);
    if (m < 85.5) { vec3 q = p - vec3(.46, .755, .27); if (q.y < .022) return C(0xb23a33); float g = q.x - q.y * .6; return g > .07 && g < .10 ? C(0xf0bf3f) : g > .10 && g < .16 ? C(0x1f5fa8) : C(0xfafbfc); }
    if (m < 86.5) return C(0xf7f9fb); if (m < 87.5) return p.y > .955 && p.y < .975 ? C(0x2a3a4d) : C(0xf7f9fb); if (m < 88.5) { em = .35; return C(0x2f7fe0); } return C(0xf27a22);
  }
  if (m < 50.5) return C(0x2f6f9f); if (m < 51.5) return C(0xe2674a); if (m < 52.5) return C(0xf1c04d); if (m < 53.5) return C(0xf4efe6); return C(0x4b9a80);
}
vec4 shade(vec2 px) {
  vec3 up = cross(CAM, RT); if (up.y < 0.) up = -up;
  vec2 uv = uOrigin + vec2(px.x, px.y) / uScale; vec3 ro = RT * uv.x + up * uv.y + CAM * 22., rd = -CAM; float t = 0.; vec2 h; bool hit = false; primary = true; if (uMode == 1) gMask = uBust == 1 ? uPart : uPart | 1;
  for (int i = 0; i < 190; i++) { h = map(ro + rd * t); if (h.x < .0007) { hit = true; break; } t += h.x * .9; if (t > 48.) break; }
  primary = false;
  bool layer = uMode == 1; int shadeMask = uPart | 1 | ((uPart & 12) != 0 ? 14 : 0) | ((uPart & 2) != 0 ? 2 : 0);
  if (!hit) {
    if (uMode == 4) return vec4(0.);
    if (uMode == 1 && (uPart == 8 || uBust == 1)) return vec4(0.); // 머리와 랭킹 상반신은 바닥 그림자를 남기지 않는다
    if (layer) gMask = uPart;
    float tf = ro.y / CAM.y; vec3 p = ro + rd * tf + vec3(0, .001, 0); if (uMode == 0 && (p.x < max(uClip.x, 0.) || p.x > uClip.y || p.z < max(uClip.z, 0.) || p.z > uClip.w)) return vec4(0.); float s = shadow(p, SUN), o = ao(p, vec3(0, 1, 0)); float k = 1. - mix(.62, 1., s) * mix(.60, 1., o); return vec4(vec3(.20, .11, .06) * k, k);
  }
  vec3 p = ro + rd * t; if (uMode == 0 && (p.x < uClip.x - .02 || p.x > uClip.y + .02 || p.z < uClip.z - .02 || p.z > uClip.w + .02)) return vec4(0.);
  if (layer && (uPart & 1) == 0) { // 책상에 가려진 곳: 이 부위가 책상에 드리우는 그림자만 남긴다
    gMask = 1; float own = map(p).x; if (own < .003) { if (uPart == 8) return vec4(0.); vec3 m = nrm(p); gMask = uPart; float s = dot(m, SUN) > 0. ? shadow(p + m * .004, SUN) : 1., o = ao(p, m); float k = 1. - mix(.62, 1., s) * mix(.60, 1., o); return vec4(vec3(.20, .11, .06) * k, k); }
  }
  if (uBust == 1 && p.y < .62) return vec4(0.); // 랭킹 상반신은 가슴께에서 자른다
  if (layer) gMask = uBust == 1 ? uPart : uPart | 1;
  vec3 n = nrm(p); if (layer) gMask = uBust == 1 ? 12 : shadeMask; float em;
  if (uMode == 4) {
    vec3 q = plane(p), nq = plane(n), f = vec3(q.xy, 0.), outer = uFire == 1 ? C(0xff9d2e) : uFire == 2 ? C(0xff8420) : uFire == 3 ? C(0xfb6a22) : uFire == 4 ? C(0xee4a30) : C(0xf59a00);
    float m = drop(f - vec3(.0, .05, 0), .60, .205, .05), w = drop(f - vec3(.0, .07, 0), .33, .12, .02);
    vec3 col = outer * (.80 + .34 * clamp(dot(nq, normalize(vec3(-.4, .75, .6))), 0., 1.)); col = mix(outer * .62, col, smoothstep(.10, .45, nq.z));
    col = mix(uFire == 5 ? C(0xffe45c) : C(0xffc83d), col, smoothstep(-.004, .010, m)); col = mix(C(0xfff6cf), col, smoothstep(-.004, .010, w));
    col += .28 * pow(max(dot(nq, normalize(vec3(-.55, .45, .75))), 0.), 40.); return vec4(col * 1.2, 1.);
  }
  vec3 c = albedo(h.y, p, em); if (em > .95) return vec4(c, 1.);
  float dif = clamp(dot(n, SUN), 0., 1.) * shadow(p + n * .004, SUN), o = ao(p, n); float sky = .5 + .5 * n.y, frontal = clamp(dot(n, normalize(vec3(.35, .25, 1.))), 0., 1.);
  vec3 l = dif * vec3(1.62, 1.46, 1.22) + o * (sky * vec3(.50, .56, .66) + frontal * vec3(.40, .36, .33) + vec3(.16, .14, .13));
  if (uMode == 1 && uItem == 2) { vec3 d = vec3(-.40, 1.10, .15) + gShift - p; l += vec3(1., .72, .34) * .16 * max(dot(n, normalize(d)), 0.) / (.12 + dot(d, d)) * o; }
  vec3 col = c * l; if (h.y > 18.5 && h.y < 19.5) col += .10 * pow(max(dot(n, normalize(SUN + CAM)), 0.), 22.);
  col += c * em + c * .16 * pow(1. - max(dot(n, CAM), 0.), 3.); return vec4(col, 1.);
}
vec3 tone(vec3 c) { c *= .84; return pow(clamp(c * (1. + c * .12) / (1. + c * .30), 0., 1.), vec3(1. / 2.2)); }
uniform vec2 uTile;
void main() {
  { vec3 slot = uSlot == 0 ? SLOT0 : uSlot == 1 ? SLOT1 : uSlot == 2 ? SLOT2 : SLOT3; gShift = uItem > 0 ? slot - itemHome() : vec3(0); }
  vec4 s = vec4(0.);
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) { vec4 c = shade(gl_FragCoord.xy + uTile + (vec2(i, j) + .5) / 3. - .5); s += vec4(c.a > .999 ? tone(c.rgb) : c.rgb, c.a); }
  outColor = s / 9.;
}
