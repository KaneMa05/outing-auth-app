create table public.ip_mock_interview_results (
  student_id text primary key references public.ip_members(student_id) on delete cascade,
  average numeric check (average between 1 and 5),
  rank integer,
  ranked_count integer not null check (ranked_count > 0),
  edition_label text not null check (char_length(btrim(edition_label)) between 1 and 80),
  check ((average is null) = (rank is null)),
  check (rank between 1 and ranked_count)
);

alter table public.ip_mock_interview_results enable row level security;
revoke all on table public.ip_mock_interview_results from public, anon, authenticated, service_role;
grant select on table public.ip_mock_interview_results to service_role;
