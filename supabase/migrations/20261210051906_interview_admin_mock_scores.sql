create table public.ip_in_person_mock_roster (
  id integer primary key check (id > 0),
  name text not null check (btrim(name) <> ''),
  group_label text not null check (btrim(group_label) <> ''),
  track text not null check (btrim(track) <> ''),
  average numeric check (average between 1 and 5),
  rank integer check (rank > 0),
  score_count integer not null check (score_count >= 0),
  unique (name, group_label),
  check ((average is null) = (rank is null) and (average is null) = (score_count = 0))
);

create table public.ip_in_person_mock_reviews (
  roster_id integer not null references public.ip_in_person_mock_roster(id) on delete cascade,
  day integer not null check (day > 0),
  round_label text not null check (round_label in ('1/1', '1/2', '2/2')),
  time_slot text not null,
  interviewer text not null check (btrim(interviewer) <> ''),
  score numeric check (score between 1 and 5),
  status text not null check (status in ('scored', 'absent', 'pending')),
  feedback text not null,
  feedback_original text not null,
  notes text not null,
  needs_review boolean not null,
  primary key (roster_id, day, round_label),
  check ((score is not null) = (status = 'scored'))
);

alter table public.ip_in_person_mock_roster enable row level security;
alter table public.ip_in_person_mock_reviews enable row level security;
revoke all on table public.ip_in_person_mock_roster, public.ip_in_person_mock_reviews from public, anon, authenticated, service_role;
grant select on table public.ip_in_person_mock_roster, public.ip_in_person_mock_reviews to service_role;
