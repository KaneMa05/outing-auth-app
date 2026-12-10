'use strict';

// PostgREST 조회를 끝까지 읽는 도우미.
// Supabase는 한 응답을 max_rows(기본 1000)로 자르므로 limit=10000 한 번에 의존하면 행이 빠진다.
// 빠진 제출 때문에 미제출 자동 벌점이 생기지 않도록 판정·집계 조회는 모두 이 도우미를 쓴다.
const PAGE_SIZE = 500;
// in.(...) 목록이 길어 URL 한계를 넘지 않도록 값 100개씩 나눠 조회한다.
const IN_CHUNK = 100;

function chunk(values, size = IN_CHUNK) {
  const list = [...new Set(values)];
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function createPaging(store) {
  const q = encodeURIComponent;
  // path에는 limit·order를 넣지 않는다. select에는 id가 있어야 한다(id 오름차순 커서).
  async function getAll(path) {
    const rows = [];
    let cursor = null;
    for (;;) {
      const after = cursor === null ? '' : `&id=gt.${q(cursor)}`;
      const page = (await store('GET', `${path}${after}&order=id.asc&limit=${PAGE_SIZE}`)) || [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
      const last = page[page.length - 1].id;
      if (last === undefined || last === null || last === cursor) throw Object.assign(new Error('paging_cursor_missing'), { status: 500 });
      cursor = last;
    }
  }
  // build(values)는 값 목록(이미 인코딩·쉼표 연결된 문자열)을 받아 path를 만든다.
  async function getAllIn(values, build) {
    const rows = [];
    for (const part of chunk(values)) rows.push(...await getAll(build(part.map(q).join(','))));
    return rows;
  }
  return { getAll, getAllIn };
}

module.exports = { createPaging, chunk, PAGE_SIZE, IN_CHUNK };
