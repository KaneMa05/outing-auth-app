-- Footer visibility is independent of round admission and existing exam records.
begin;
alter table public.ip_settings
 add column aptitude_menu_starts_on date,
 add column aptitude_menu_ends_on date,
 add column aptitude_menu_revision integer not null default 0,
 add constraint ip_settings_aptitude_menu_period check (
  (aptitude_menu_starts_on is null and aptitude_menu_ends_on is null) or
  (aptitude_menu_starts_on is not null and aptitude_menu_ends_on is not null
   and aptitude_menu_starts_on >= date '2000-01-01'
   and aptitude_menu_ends_on <= date '9999-12-31'
   and aptitude_menu_ends_on >= aptitude_menu_starts_on)
 );

create function public.ip_aptitude_menu_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 settings public.ip_settings;
 starts_on date;
 ends_on date;
 today date := (now() at time zone 'Asia/Seoul')::date;
begin
 if coalesce(p_actor->>'id','')='' then raise exception 'unauthorized'; end if;
 if p_action in ('admin_menu_get','admin_menu_save') then
  if p_actor->>'type' is distinct from 'admin' then raise exception 'forbidden'; end if;
 elsif p_action <> 'menu_status' then
  raise exception 'invalid_request';
 elsif p_actor->>'type' is distinct from 'student' then
  raise exception 'forbidden';
 end if;

 if p_action='admin_menu_save' then
  if not (p_body ?& array['startsOn','endsOn','revision'])
   or jsonb_typeof(p_body->'revision') is distinct from 'number'
   or (p_body->>'revision') !~ '^[0-9]+$' then raise exception 'invalid_request'; end if;
  if not (p_body->'startsOn'='null'::jsonb and p_body->'endsOn'='null'::jsonb) then
   if jsonb_typeof(p_body->'startsOn') is distinct from 'string'
    or jsonb_typeof(p_body->'endsOn') is distinct from 'string'
    or (p_body->>'startsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p_body->>'endsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid_request'; end if;
   begin
    starts_on := (p_body->>'startsOn')::date;
    ends_on := (p_body->>'endsOn')::date;
   exception when datetime_field_overflow or invalid_datetime_format then raise exception 'invalid_request';
   end;
   if starts_on < date '2000-01-01' or ends_on > date '9999-12-31' or ends_on < starts_on then raise exception 'invalid_request'; end if;
  end if;
  update public.ip_settings set aptitude_menu_starts_on=starts_on,aptitude_menu_ends_on=ends_on,
   aptitude_menu_revision=aptitude_menu_revision+1
   where id and aptitude_menu_revision=(p_body->>'revision')::numeric returning * into settings;
  if not found then raise exception 'revision_conflict'; end if;
 else
  select * into settings from public.ip_settings where id;
 end if;
 return jsonb_build_object('ok',true,'startsOn',settings.aptitude_menu_starts_on,'endsOn',settings.aptitude_menu_ends_on,
  'revision',settings.aptitude_menu_revision,'visible',coalesce(today between settings.aptitude_menu_starts_on and settings.aptitude_menu_ends_on,false),
  'serverNow',now());
end
$$;
revoke all on function public.ip_aptitude_menu_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_aptitude_menu_service(text,jsonb,jsonb) to service_role;
commit;
