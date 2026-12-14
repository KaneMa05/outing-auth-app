'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const context = { window: {} }; vm.runInNewContext(read('study-cafe-3d-parts.js'), context); const parts = context.window.STUDY_CAFE_3D_PARTS;

test('판매 중인 모든 꾸미기 아이템과 머리·모자 조합에 새 그림이 있다', () => {
  const ids = [...read('study-shop.js').matchAll(/^ {2}\["((?:hair|outfit|head|desk|chair)_[a-z_]+)"/gm)].map((match) => match[1]);
  assert.equal(ids.length, 19);
  const hairs = ['hair_default', ...ids.filter((id) => id.startsWith('hair_'))], hats = ids.filter((id) => id.startsWith('head_'));
  const needed = [...ids.filter((id) => !id.startsWith('head_')), ...hairs, ...hairs.flatMap((hair) => hats.map((hat) => `${hair}-${hat}`)),
    ...['navy', 'blue', 'mint', 'purple', 'orange', 'rose'].map((tone) => `body_${tone}`), 'desk', 'empty', 'chair_default', 'floor', 'corner', 'wall-l', 'wall-r', 'plant', ...[1, 2, 3, 4, 5].map((stage) => `fire-${stage}`)];
  for (const name of needed) { assert(parts[name], name); assert(fs.statSync(path.join(root, 'study-cafe-3d', `${name}.webp`)).size > 200, name); }
});

test('교사 화면처럼 새 파일이 없는 곳에서는 기존 화면 코드만 쓴다', () => {
  assert.doesNotMatch(read('teacher.html'), /study-cafe-3d/);
  for (const file of ['app.js', 'study-shop.js']) for (const line of read(file).split('\n').filter((row) => /isStudyCafe3dEnabled|syncStudyCafe3dBlack|updateStudyCafe3dClock/.test(row))) assert.match(line, /typeof \w+ === "function"/, line);
});
