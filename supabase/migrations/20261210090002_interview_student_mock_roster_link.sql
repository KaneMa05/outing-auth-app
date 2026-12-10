alter table public.ip_mock_interview_results
  add column roster_id integer unique references public.ip_in_person_mock_roster(id) on delete set null;
