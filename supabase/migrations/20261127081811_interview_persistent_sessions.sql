begin;
set local lock_timeout='1s';
set local statement_timeout='15s';

-- Keep interview logins until logout/revocation. All existing per-request
-- identity, account-active and enrollment checks remain in ip_web_session and
-- ip_portal_service; no browser grants or student-device policies change.
alter table public.ip_web_sessions
 alter column expires_at set default 'infinity'::timestamptz;

-- Preserve currently valid logins without reviving expired or deleted sessions.
-- No session writes are needed on subsequent reads/cookie renewals.
update public.ip_web_sessions
 set expires_at='infinity'::timestamptz
 where expires_at>now() and isfinite(expires_at);

commit;
