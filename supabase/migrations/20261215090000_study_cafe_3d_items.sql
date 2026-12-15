-- 입체 스터디카페 전용 꾸미기 아이템 10종. 기존 화면의 상점에는 앱(study-shop.js)에서 걸러 보이지 않는다.
-- 슬롯과 구매·착용 함수는 기존 그대로 쓴다(head·outfit·desk는 이미 허용된 슬롯).
insert into public.study_cafe_shop_items (id, name, description, slot, icon, price, sort_order, is_active)
values
  ('head_headset', '핑크 헤드셋', '마이크가 달린 폭신한 헤드셋입니다.', 'head', '🎧', 1500, 140, true),
  ('head_cat_band', '고양이 귀 머리띠', '쫑긋한 고양이 귀 머리띠입니다.', 'head', '🐱', 1200, 150, true),
  ('head_beanie', '방울 털모자', '방울이 달린 노란 털모자입니다.', 'head', '🧶', 900, 160, true),
  ('head_ribbon', '리본 머리핀', '머리 한쪽에 다는 분홍 리본입니다.', 'head', '🎀', 800, 170, true),
  ('outfit_hoodie', '회색 후드티', '편하게 입는 회색 후드티입니다.', 'outfit', '👕', 2000, 101, true),
  ('outfit_rescue_vest', '해경 구조 조끼', '반사띠가 달린 주황색 구조 조끼입니다.', 'outfit', '🦺', 3000, 102, true),
  ('desk_laptop', '노트북', '인강을 띄워 둔 작은 노트북입니다.', 'desk', '💻', 1500, 270, true),
  ('desk_cat_plush', '고양이 인형', '책상을 지켜 주는 고양이 인형입니다.', 'desk', '🐈', 900, 280, true),
  ('desk_hourglass', '모래시계', '집중 시간을 재는 모래시계입니다.', 'desk', '⏳', 700, 290, true),
  ('desk_latte', '라테 한 잔', '하트가 그려진 따뜻한 라테입니다.', 'desk', '☕', 500, 300, true)
on conflict (id) do nothing;
