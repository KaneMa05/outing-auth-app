-- Operational delivery receipts only; no student data or secrets.
create table public.store_release_notifications (
  release_key text primary key check (length(release_key) between 1 and 160),
  provider text not null check (provider = 'apple'),
  store_version_id uuid not null,
  event_id uuid,
  event_at timestamptz not null,
  delivery_state text not null default 'reserved'
    check (delivery_state in ('baseline', 'reserved', 'sent', 'uncertain')),
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  check (delivery_state = 'baseline' or event_id is not null)
);
alter table public.store_release_notifications enable row level security;
revoke all on public.store_release_notifications from public, anon, authenticated;
grant select, insert, update on public.store_release_notifications to service_role;
comment on table public.store_release_notifications is
  'Server-only App Store release Slack delivery receipts; reserved/uncertain deliveries require review before retry.';
