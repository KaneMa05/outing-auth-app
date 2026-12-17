'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const context = { window: {} }; vm.runInNewContext(read('study-cafe-3d-parts.js'), context); const parts = context.window.STUDY_CAFE_3D_PARTS;

test('판매 중인 모든 꾸미기 아이템과 머리·모자 조합에 새 그림이 있다', () => {
  const ids = [...read('study-shop.js').matchAll(/^ {2}\["((?:hair|outfit|head|desk|chair)_[a-z_]+)"/gm)].map((match) => match[1]);
  assert.equal(ids.length, 29);
  const hairs = ['hair_default', ...ids.filter((id) => id.startsWith('hair_'))], hats = ids.filter((id) => id.startsWith('head_'));
  const needed = [...ids.filter((id) => !/^(head|desk)_/.test(id)), ...ids.filter((id) => id.startsWith('desk_')).flatMap((id) => [0, 1, 2, 3].map((slot) => `${id}-s${slot}`)), ...hairs.map((hair) => `bust_${hair}`), ...['navy', 'blue', 'mint', 'purple', 'orange', 'rose'].map((tone) => `bust_body_${tone}`), ...hairs, ...hairs.flatMap((hair) => hats.map((hat) => `${hair}-${hat}`)),
    ...['navy', 'blue', 'mint', 'purple', 'orange', 'rose'].map((tone) => `body_${tone}`), 'desk', 'empty', 'chair_default', 'floor', 'corner', 'wall-l', 'wall-r', 'wall-l-plain', 'wall-r-plain', 'plant', 'teacher_ron', 'teacher_na', ...[1, 2, 3, 4, 5].map((stage) => `fire-${stage}`)];
  for (const name of needed) { assert(parts[name], name); assert(fs.statSync(path.join(root, 'study-cafe-3d', `${name}.webp`)).size > 200, name); }
});

test('관리자도 3D 파일을 로드하고 이를 로드하지 않는 화면은 기존 경로를 유지한다', () => {
  assert.match(read('teacher.html'), /study-cafe-3d\.css/);
  assert.match(read('teacher.html'), /study-cafe-3d-parts\.js[\s\S]*study-cafe-3d\.js[\s\S]*study-cafe-bot-admin\.js/);
  for (const file of ['app.js', 'study-shop.js']) for (const line of read(file).split('\n').filter((row) => /isStudyCafe3dEnabled|syncStudyCafe3dBlack|updateStudyCafe3dClock/.test(row))) assert.match(line, /typeof \w+ === "function"/, line);
});

test('새 아이템은 새 화면을 켠 학생의 상점에만 나온다', () => {
  const shop = read('study-shop.js'), ui = read('study-cafe-3d.js');
  const only = [...ui.match(/CAFE3D_ONLY_ITEMS = new Set\(\[([^\]]+)\]/)[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  assert.equal(only.length, 10); for (const id of only) assert.match(shop, new RegExp(`\\["${id}"`));
  assert.match(shop, /new3d \|\| typeof CAFE3D_ONLY_ITEMS === "undefined" \|\| !CAFE3D_ONLY_ITEMS\.has\(item\.id\)/);
  const sql = read(fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f.includes('study_cafe_3d_items')).map((f) => 'supabase/migrations/' + f)[0]);
  for (const id of only) assert.match(sql, new RegExp(`'${id}'`));
});
