-- 기수마다 번호가 다른 같은 학생을 묶어 관리자에게 이력을 보여준다. 기존 기록은 옮기지 않는다.
-- 휴대폰 번호와 이름이 모두 같으면 자동으로 묶고, 그 밖에는 관리자가 확인한 연결만 쓴다.
create table if not exists public.student_person_links (
  student_id text primary key references public.students(id) on delete cascade,
  person_id uuid not null,
  linked_by text not null,
  linked_at timestamptz not null default now()
);
create index if not exists student_person_links_person_idx on public.student_person_links (person_id);
alter table public.student_person_links enable row level security;
revoke all on public.student_person_links from public, anon, authenticated;
grant select, insert, update, delete on public.student_person_links to service_role;

create or replace function public.student_person_contacts()
returns table (id text, name_key text, phone text)
language sql stable security invoker set search_path = '' as $$
  select s.id, regexp_replace(s.name, '\s', '', 'g'),
    (select p.value from (values (regexp_replace(coalesce(s.phone, ''), '\D', '', 'g'), 1), (a.phone_normalized, 2)) p(value, priority)
      where p.value ~ '^01[0-9]{8,9}$' order by p.priority limit 1)
  from public.students s
  left join lateral (
    select phone_normalized from public.lecture_applications
    where approved_student_id = s.id and status = 'approved' order by created_at desc, id desc limit 1
  ) a on true
  where s.account_type = 'student' and s.class_name <> '스터디카페 운영계정';
$$;

create or replace function public.student_person_history(p_student_id text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_contacts jsonb;
  v_ids text[];
  v_next text[];
begin
  select jsonb_agg(to_jsonb(c)) into v_contacts from public.student_person_contacts() c;
  if not exists (select 1 from jsonb_to_recordset(v_contacts) c(id text) where c.id = p_student_id) then
    return jsonb_build_object('ok', false, 'error', 'student_not_found');
  end if;
  v_ids := array[p_student_id];
  loop
    select array_agg(x.id) into v_next from (
      select unnest(v_ids) as id
      union
      select b.student_id from public.student_person_links a
        join public.student_person_links b using (person_id) where a.student_id = any(v_ids)
      union
      select b.id from jsonb_to_recordset(v_contacts) a(id text, name_key text, phone text)
        join jsonb_to_recordset(v_contacts) b(id text, name_key text, phone text) using (name_key, phone)
        where a.id = any(v_ids)
    ) x;
    exit when cardinality(v_next) = cardinality(v_ids);
    v_ids := v_next;
  end loop;

  return (
    with c as (select * from jsonb_to_recordset(v_contacts) r(id text, name_key text, phone text)),
    people as (
      select s.id, s.name, s.cohort, s.student_category, s.class_name, s.is_active, s.created_at, c.phone,
        s.id = any(v_ids) as linked,
        exists (select 1 from c o where o.id <> c.id and o.phone = c.phone and o.name_key = c.name_key) as phone_matched
      from c join public.students s on s.id = c.id
      where s.id = any(v_ids) or c.name_key in (select name_key from c m where m.id = any(v_ids))
    )
    select jsonb_build_object('ok', true,
      'students', (select jsonb_agg(to_jsonb(p) - 'linked' order by p.created_at desc, p.id desc) from people p where p.linked),
      'candidates', (select coalesce(jsonb_agg(to_jsonb(p) - 'linked' - 'phone_matched' order by p.created_at desc, p.id desc), '[]') from people p where not p.linked),
      'penalties', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'student_id', t.student_id, 'points', t.points,
          'reason', t.reason, 'manager_name', t.manager_name, 'created_at', t.created_at) order by t.created_at desc, t.id), '[]')
        from public.penalties t where t.student_id = any(v_ids) and t.deleted_at is null),
      'exams', (select coalesce(jsonb_agg(distinct jsonb_build_object('student_id', u.student_id, 'exam_id', q.exam_id)), '[]')
        from public.exam_submissions u join public.exam_sections q on q.id = u.exam_section_id
        where u.student_id = any(v_ids) and u.status = 'submitted'))
  );
end;
$$;

create or replace function public.link_student_person(p_student_id text, p_other_id text, p_actor text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_person uuid := gen_random_uuid();
  v_old uuid[];
begin
  if p_student_id = p_other_id or (select count(*) from public.student_person_contacts() c where c.id in (p_student_id, p_other_id)) <> 2 then
    return jsonb_build_object('ok', false, 'error', 'student_not_found');
  end if;
  -- 두 관리자가 동시에 연결해도 묶음이 갈라지지 않게 한다.
  lock table public.student_person_links in share row exclusive mode;
  select array_agg(person_id) into v_old from public.student_person_links where student_id in (p_student_id, p_other_id);
  update public.student_person_links set person_id = v_person where person_id = any(v_old);
  insert into public.student_person_links (student_id, person_id, linked_by)
    values (p_student_id, v_person, p_actor), (p_other_id, v_person, p_actor)
    on conflict (student_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.student_person_contacts() from public, anon, authenticated;
revoke all on function public.student_person_history(text) from public, anon, authenticated;
revoke all on function public.link_student_person(text, text, text) from public, anon, authenticated;
grant execute on function public.student_person_contacts() to service_role;
grant execute on function public.student_person_history(text) to service_role;
grant execute on function public.link_student_person(text, text, text) to service_role;
