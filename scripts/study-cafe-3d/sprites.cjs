'use strict';
// scene.frag를 크롬 WebGL로 그려 투명 PNG로 저장한다. 외부 라이브러리·네트워크를 쓰지 않는다. 사용: node sprites.cjs [room|seats|fire|teacher|all]. 이어서 python pack.py
const fs = require('node:fs'), path = require('node:path');
const { chromium } = require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const frag = fs.readFileSync(path.join(__dirname, 'scene.frag'), 'utf8'), only = process.argv[2] || 'all', S = 128;
const hex = h => [16, 8, 0].map(s => (((h >> s) & 255) / 255) ** 2.2);
const D = 0x2c2527;
const TONES = { navy:0x2b6fc2, blue:0x6db4e6, mint:0x5fbf9f, purple:0x8e78cf, orange:0xf08a4b, rose:0xe77f93 };
const HAIR = ['default', 'sport', 'spiky', 'mushroom', 'wave', 'ponytail'], HATS = ['', 'head_navy_cap', 'head_bucket_hat', 'head_coast_guard_dress_cap', 'head_headset', 'head_cat_band', 'head_beanie', 'head_ribbon'];
const CHAIRS = { default:0x66758a, chair_navy:0x274a80, chair_mint:0x74cbb3, chair_rose:0xe78fa2, chair_premium:0x3a2d2a };
const ITEMS = ['', 'desk_sprout', 'desk_lamp', 'desk_tumbler', 'desk_clock', 'desk_coast_patrol_ship', 'desk_coast_speed_boat', 'desk_laptop', 'desk_cat_plush', 'desk_hourglass', 'desk_latte'];
const OUTFITS = { outfit_coast_guard_uniform:[1, 0x1b2644], outfit_hoodie:[2, 0xbfc8d3], outfit_rescue_vest:[3, 0x24375a] };
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-watchdog'] /* 그래픽 카드는 면접 AI 작업이 쓰므로 CPU로 그린다 */ });
  try {
    const page = await browser.newPage();
    console.log(await page.evaluate(src => {
      const cv = document.createElement('canvas'), gl = cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o; };
      // 정수 설정은 그림마다 상수로 넣어 필요한 부분만 컴파일한다(한꺼번에 넣으면 컴파일이 몇 분씩 걸리거나 멈춘다).
      const vs = sh(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'); gl.bindVertexArray(gl.createVertexArray());
      const ints = { uMode:0, uPart:0, uHair:0, uHat:0, uOutfit:0, uChairType:0, uItem:0, uSlot:0, uBust:0, uFire:0, uPerson:0, uProp:0, uPhones:0 };
      let pr; const u = n => gl.getUniformLocation(pr, n);
      const use = i => { pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, src.replace('/*INTS*/', Object.entries({ ...ints, ...i }).map(([k, v]) => `const int ${k} = ${v};`).join('\n')))); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pr)); gl.useProgram(pr); };
      window.draw = async o => {
        const out = document.createElement('canvas'); out.width = o.w; out.height = o.h; const ctx = out.getContext('2d'), T = 128; cv.width = cv.height = T; use(o.i); gl.viewport(0, 0, T, T);
        gl.uniform2f(u('uOrigin'), o.x, o.y); gl.uniform1f(u('uScale'), o.s); for (const [k, v] of Object.entries(o.c || {})) gl.uniform3fv(u(k), v); gl.uniform1f(u('uPose'), o.pose || 0); gl.uniform4fv(u('uClip'), o.clip || [0, 0, 0, 0]);
        for (let y = 0; y < o.h; y += T) for (let x = 0; x < o.w; x += T) { gl.uniform2f(u('uTile'), x, y); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); ctx.drawImage(cv, x, o.h - y - T); await new Promise(r => setTimeout(r)); }
        if (gl.isContextLost() || gl.getError()) throw Error('그래픽 오류로 그리지 못함');
        return out.toDataURL('image/png').split(',')[1];
      };
      const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'webgl2';
    }, frag));
    const save = async (name, o) => { if (process.argv[3] && !name.startsWith(process.argv[3])) return; const t = Date.now(); fs.writeFileSync(path.join(__dirname, 'sprites', name + '.png'), Buffer.from(await page.evaluate(x => draw(x), o), 'base64')); console.log(name, Date.now() - t + 'ms'); };
    // 좌석 그림의 원점(책상 중심 바닥)은 왼쪽에서 1.7, 아래에서 0.9 단위 지점이다.
    const seat = { w: Math.round(3.4 * S), h: Math.round(3.1 * S), s: S, x: -1.7, y: -.9 };
    if (only === 'all' || only === 'seats') {
      const part = (name, uPart, o = {}) => save(name, { ...seat, i: { uMode:1, uPerson:1, uHair:0, uProp:1, uPhones:0, uPart, uHat:0, uOutfit:0, uChairType:0, uItem:0, ...o.i }, c: { uShirt:hex(0x2b6fc2), uHairCol:hex(D), uChair:hex(CHAIRS.default), ...o.c } });
      await part('empty', 3, { i: { uPerson:0, uProp:0 } }); await part('desk', 1);
      for (const [i, [name, color]] of Object.entries(CHAIRS).entries()) await part(i ? name : 'chair_default', 2, { i: { uChairType:i }, c: { uChair:hex(color) } });
      for (const [tone, color] of Object.entries(TONES)) await part('body_' + tone, 4, { c: { uShirt:hex(color) } });
      for (const [name, [o, color]] of Object.entries(OUTFITS)) await part(name, 4, { i: { uOutfit:o }, c: { uShirt:hex(color) } });
      for (const [h, hair] of HAIR.entries()) for (const [k, hat] of HATS.entries()) await part('hair_' + hair + (hat && '-' + hat), 8, { i: { uHair:h, uHat:k } });
      // 책상 소품은 착용한 순서대로 네 자리(s0~s3)에 놓는다.
      for (const [i, item] of ITEMS.entries()) if (item) for (let slot = 0; slot < 4; slot++) await part(`${item}-s${slot}`, 16, { i: { uItem:i, uSlot:slot } });
      // 순공 랭킹용 상반신: 카메라를 보고 팔을 내린 모습
      for (const [tone, color] of Object.entries(TONES)) await part('bust_body_' + tone, 4, { i: { uBust:1 }, c: { uShirt:hex(color) } });
      for (const [h, hair] of HAIR.entries()) await part('bust_hair_' + hair, 8, { i: { uBust:1, uHair:h } });
    }
    if (only === 'all' || only === 'teacher') for (const [name, hair, suit] of [['teacher_ron', 6, 0x80786c], ['teacher_na', 7, 0x1f2f52]]) await save(name, { w: 3 * S, h: 3.5 * S, s: S, x: -1.5, y: -.9, i: { uMode:5, uPerson:1, uPart:12, uHair:hair, uOutfit:4 }, c: { uShirt:hex(suit), uHairCol:hex(0x1d191b), uChair:hex(0) } });
    if (only === 'all' || only === 'fire') for (let f = 1; f <= 5; f++) await save('fire-' + f, { w: 112, h: 128, s: 112, x: -.5, y: -.06, i: { uMode:4, uFire:f, uPerson:0, uHair:0, uProp:0, uPhones:0 } });
    if (only === 'all' || only === 'room') {
      const base = { uPerson:0, uHair:0, uProp:0, uPhones:0 };
      await save('floor', { w: 728, h: 397, s: S, x: 0, y: 0, i: { uMode:2, ...base } });
      await save('plant', { w: 336, h: 288, s: S, x: -1.6, y: -.5, i: { uMode:3, ...base } });
      // 아래 x·y·크기는 app.html의 PARTS와 같은 값이다(단위: 칸).
      await save('corner', { w: 8 * S, h: 6 * S, s: S, x: -2.75, y: -3.1, i: { uMode:0, ...base }, clip: [-9, 7.05, -9, 3.55] });
      await save('wall-l', { w: 3.75 * S, h: 5 * S, s: S, x: -6.75, y: -4.25, i: { uMode:0, ...base }, clip: [-9, 2, 6.45, 9.35] });
      await save('wall-l-plain', { w: 3.75 * S, h: 5 * S, s: S, x: -6.75, y: -4.25, i: { uMode:0, ...base, uProp:9 }, clip: [-9, 2, 6.45, 9.35] });
      await save('wall-r', { w: 3.75 * S, h: 5 * S, s: S, x: 5.5, y: -5.6, i: { uMode:0, ...base }, clip: [9.95, 12.85, -9, 2] });
      await save('wall-r-plain', { w: 3.75 * S, h: 5 * S, s: S, x: 5.5, y: -5.6, i: { uMode:0, ...base, uProp:9 }, clip: [9.95, 12.85, -9, 2] });
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
