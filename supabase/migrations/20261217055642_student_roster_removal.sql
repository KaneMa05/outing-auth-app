begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table public.students add column if not exists roster_removed_at timestamptz;

-- Reactivating an existing account restores its place in the roster.
create or replace function private.clear_student_roster_removal()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.roster_removed_at := null;
  return new;
end;
$$;

revoke all on function private.clear_student_roster_removal() from public, anon, authenticated;

create trigger clear_student_roster_removal_on_activation
before update of is_active on public.students
for each row
when (new.is_active and new.roster_removed_at is not null)
execute function private.clear_student_roster_removal();

commit;
