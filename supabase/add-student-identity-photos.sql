-- Deployment prerequisite. Run only after final approval; local preview uses disk.
-- Keep separate from public student/profile records and existing outing photos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('student-identity-photos', 'student-identity-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated storage policies are added. The server verifies the active
-- student device for own-photo reads/writes and the signed admin role for other-photo reads.
-- Never add this bucket to a public bucket policy or expose a public/signed URL.
-- Restrictive policies also block this bucket if another permissive policy is broad.
drop policy if exists "student_identity_photos_server_only" on storage.objects;
create policy "student_identity_photos_server_only"
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'student-identity-photos')
with check (bucket_id <> 'student-identity-photos');

-- Only first app signups after enabling the server flag create a requirement.
-- Existing app users remain exempt, even when adding or replacing a device.
create table if not exists public.student_identity_photo_requirements (
  student_id text primary key references public.students(id) on delete cascade,
  created_at timestamptz not null default now(),
  reminder_shown_at timestamptz
);
alter table public.student_identity_photo_requirements add column if not exists reminder_shown_at timestamptz;
alter table public.student_identity_photo_requirements enable row level security;
revoke all on public.student_identity_photo_requirements from anon, authenticated;
grant select, insert, delete on public.student_identity_photo_requirements to service_role;
grant update (reminder_shown_at) on public.student_identity_photo_requirements to service_role;
