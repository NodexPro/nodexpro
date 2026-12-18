-- 09A Secure Login Assistant — one-time grants. NOT a password store.
-- Passwords remain in client_accounting_settings *_encrypted columns.
-- Do not apply without explicit approval.
--
-- Rollback:
--   drop function if exists public.load_secure_login_assistant_platform_management();
--   drop function if exists public.load_secure_login_assistant_install_gate(uuid, text);
--   drop function if exists public.load_secure_login_assistant_management(uuid, uuid);
--   drop function if exists public.upsert_secure_login_assistant_install(uuid, uuid, text, text, text);
--   drop function if exists public.deny_secure_login_assistant_install(text, uuid, uuid, text);
--   drop function if exists public.purge_expired_secure_login_assistant_grants(integer);
--   drop function if exists public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text, text);
--   drop function if exists public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text);
--   drop function if exists public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text, text, text);
--   drop function if exists public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text);
--   drop table if exists public.secure_login_assistant_installs;
--   drop table if exists public.secure_login_assistant_denied_installs;
--   drop table if exists public.secure_login_assistant_platform_policy;
--   drop table if exists public.secure_login_assistant_org_policy;
--   drop table if exists public.secure_login_assistant_grants;

create table if not exists public.secure_login_assistant_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  actor_user_id uuid not null,
  actor_session_id text not null,
  client_id uuid not null,
  credential_record_id uuid not null,
  credential_field text not null
    check (credential_field in ('income_password', 'expense_software_password')),
  credential_fingerprint text not null,
  target_origin text not null,
  login_path text,
  extension_instance_id text not null,
  extension_install_id text not null,
  jti text not null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint secure_login_assistant_grants_jti_unique unique (jti),
  constraint secure_login_assistant_grants_origin_https check (target_origin like 'https://%'),
  constraint secure_login_assistant_grants_no_userinfo check (target_origin not like '%@%'),
  constraint secure_login_assistant_grants_session_len check (char_length(actor_session_id) between 8 and 128),
  constraint secure_login_assistant_grants_install_len check (char_length(extension_install_id) between 8 and 128),
  constraint secure_login_assistant_grants_fingerprint_len check (char_length(credential_fingerprint) = 64)
);

alter table public.secure_login_assistant_grants
  add column if not exists extension_bind_public_key text;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'secure_login_assistant_grants_bind_key_len'
  ) then
    alter table public.secure_login_assistant_grants
      add constraint secure_login_assistant_grants_bind_key_len
      check (extension_bind_public_key is null or char_length(extension_bind_public_key) between 80 and 256);
  end if;
end $$;

create unique index if not exists secure_login_assistant_grants_org_jti
  on public.secure_login_assistant_grants (organization_id, jti);

create index if not exists secure_login_assistant_grants_actor_created
  on public.secure_login_assistant_grants (organization_id, actor_user_id, created_at desc);

create index if not exists secure_login_assistant_grants_session_open
  on public.secure_login_assistant_grants (actor_user_id, actor_session_id)
  where redeemed_at is null and revoked_at is null;

create index if not exists secure_login_assistant_grants_purge
  on public.secure_login_assistant_grants (expires_at);

alter table public.secure_login_assistant_grants enable row level security;
alter table public.secure_login_assistant_grants force row level security;
revoke all on table public.secure_login_assistant_grants from public, anon, authenticated;
grant select, insert, update, delete on table public.secure_login_assistant_grants to service_role;

comment on table public.secure_login_assistant_grants is
  '09A one-time short-lived login grants. No passwords. Bound to auth session + extension instance. service_role only.';

create table if not exists public.secure_login_assistant_org_policy (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.secure_login_assistant_org_policy enable row level security;
alter table public.secure_login_assistant_org_policy force row level security;
revoke all on table public.secure_login_assistant_org_policy from public, anon, authenticated;
grant select, insert, update on table public.secure_login_assistant_org_policy to service_role;

comment on table public.secure_login_assistant_org_policy is
  '09A org switch for Secure Login Assistant. Missing row means enabled. service_role only.';

drop function if exists public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text);

create or replace function public.redeem_secure_login_assistant_grant(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_actor_session_id text,
  p_jti text,
  p_extension_instance_id text,
  p_extension_install_id text,
  p_target_origin text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.secure_login_assistant_grants%rowtype;
begin
  if p_organization_id is null or p_actor_user_id is null then
    raise exception 'secure_login_assistant_grant: organization_id and actor_user_id are required'
      using errcode = '23514';
  end if;
  if p_actor_session_id is null or char_length(btrim(p_actor_session_id)) < 8 then
    raise exception 'secure_login_assistant_grant: actor_session_id is required'
      using errcode = '23514';
  end if;
  if p_jti is null or btrim(p_jti) = '' then
    raise exception 'secure_login_assistant_grant: jti is required'
      using errcode = '23514';
  end if;
  if p_extension_instance_id is null or btrim(p_extension_instance_id) = '' then
    raise exception 'secure_login_assistant_grant: extension_instance_id is required'
      using errcode = '23514';
  end if;
  if p_extension_install_id is null or char_length(btrim(p_extension_install_id)) < 8 then
    raise exception 'secure_login_assistant_grant: extension_install_id is required'
      using errcode = '23514';
  end if;
  if p_target_origin is null or p_target_origin not like 'https://%' or p_target_origin like '%@%' then
    raise exception 'secure_login_assistant_grant: target_origin must be https without userinfo'
      using errcode = '23514';
  end if;

  update public.secure_login_assistant_grants g
     set redeemed_at = now()
   where g.organization_id = p_organization_id
     and g.actor_user_id = p_actor_user_id
     and g.actor_session_id = p_actor_session_id
     and g.jti = p_jti
     and g.extension_instance_id = p_extension_instance_id
     and g.extension_install_id = p_extension_install_id
     and g.target_origin = p_target_origin
     and g.redeemed_at is null
     and g.revoked_at is null
     and g.expires_at > now()
  returning * into v_row;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'organization_id', v_row.organization_id,
    'actor_user_id', v_row.actor_user_id,
    'actor_session_id', v_row.actor_session_id,
    'client_id', v_row.client_id,
    'credential_record_id', v_row.credential_record_id,
    'credential_field', v_row.credential_field,
    'credential_fingerprint', v_row.credential_fingerprint,
    'target_origin', v_row.target_origin,
    'login_path', v_row.login_path,
    'extension_instance_id', v_row.extension_instance_id,
    'extension_install_id', v_row.extension_install_id,
    'extension_bind_public_key', v_row.extension_bind_public_key,
    'jti', v_row.jti,
    'expires_at', v_row.expires_at,
    'redeemed_at', v_row.redeemed_at
  );
end;
$$;

comment on function public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text, text, text) is
  'Atomic one-time redeem of a 09A grant. Session + extension instance bound. Returns metadata without passwords. service_role only.';

revoke all on function public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text, text, text) from public;
revoke all on function public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text, text, text) from anon, authenticated;
grant execute on function public.redeem_secure_login_assistant_grant(uuid, uuid, text, text, text, text, text) to service_role;

create or replace function public.revoke_outstanding_secure_login_assistant_grants(
  p_organization_id uuid default null,
  p_actor_user_id uuid default null,
  p_actor_session_id text default null,
  p_client_id uuid default null,
  p_credential_field text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.secure_login_assistant_grants g
     set revoked_at = now()
   where g.redeemed_at is null
     and g.revoked_at is null
     and (p_organization_id is null or g.organization_id = p_organization_id)
     and (p_actor_user_id is null or g.actor_user_id = p_actor_user_id)
     and (p_actor_session_id is null or g.actor_session_id = p_actor_session_id)
     and (p_client_id is null or g.client_id = p_client_id)
     and (p_credential_field is null or g.credential_field = p_credential_field);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text) is
  'Revoke unused 09A grants (logout, staff lock, credential change, org disable). No passwords. service_role only.';

revoke all on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text) from public;
revoke all on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text) from anon, authenticated;
grant execute on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text) to service_role;

create or replace function public.purge_expired_secure_login_assistant_grants(
  p_retention_hours integer default 24
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_hours integer := greatest(coalesce(p_retention_hours, 24), 1);
begin
  delete from public.secure_login_assistant_grants g
   where g.expires_at < now() - make_interval(hours => v_hours)
      or (
        (g.redeemed_at is not null or g.revoked_at is not null)
        and g.created_at < now() - make_interval(hours => v_hours)
      );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.purge_expired_secure_login_assistant_grants(integer) is
  'Delete expired/consumed 09A grant rows. Table never stores passwords. service_role only.';

revoke all on function public.purge_expired_secure_login_assistant_grants(integer) from public;
revoke all on function public.purge_expired_secure_login_assistant_grants(integer) from anon, authenticated;
grant execute on function public.purge_expired_secure_login_assistant_grants(integer) to service_role;

-- Commercial management (same migration: not applied). Empty allowlist means store IDs
-- are not pinned yet. Production must refuse unpacked / unknown install IDs.

create table if not exists public.secure_login_assistant_platform_policy (
  id boolean primary key default true check (id),
  globally_enabled boolean not null default true,
  min_extension_version text not null default '1.0.0',
  allowed_extension_install_ids text[] not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.secure_login_assistant_platform_policy (id)
values (true)
on conflict (id) do nothing;

alter table public.secure_login_assistant_platform_policy enable row level security;
alter table public.secure_login_assistant_platform_policy force row level security;
revoke all on table public.secure_login_assistant_platform_policy from public, anon, authenticated;
grant select, insert, update on table public.secure_login_assistant_platform_policy to service_role;

comment on table public.secure_login_assistant_platform_policy is
  '09A platform kill switch, min extension version, and pinned store install IDs. Empty allowlist is unpublished. service_role only.';

create table if not exists public.secure_login_assistant_denied_installs (
  id uuid primary key default gen_random_uuid(),
  extension_install_id text not null,
  organization_id uuid references public.organizations (id) on delete cascade,
  reason text,
  denied_at timestamptz not null default now(),
  denied_by uuid,
  constraint secure_login_assistant_denied_installs_id_len check (char_length(extension_install_id) between 8 and 128)
);

create unique index if not exists secure_login_assistant_denied_installs_platform
  on public.secure_login_assistant_denied_installs (extension_install_id)
  where organization_id is null;

create unique index if not exists secure_login_assistant_denied_installs_org
  on public.secure_login_assistant_denied_installs (organization_id, extension_install_id)
  where organization_id is not null;

alter table public.secure_login_assistant_denied_installs enable row level security;
alter table public.secure_login_assistant_denied_installs force row level security;
revoke all on table public.secure_login_assistant_denied_installs from public, anon, authenticated;
grant select, insert, update, delete on table public.secure_login_assistant_denied_installs to service_role;

comment on table public.secure_login_assistant_denied_installs is
  '09A compromised-install denylist. Null organization_id is platform-wide. service_role only.';

create table if not exists public.secure_login_assistant_installs (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  actor_user_id uuid not null,
  extension_install_id text not null,
  last_instance_id text,
  last_extension_version text,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint secure_login_assistant_installs_pk
    primary key (organization_id, actor_user_id, extension_install_id),
  constraint secure_login_assistant_installs_id_len check (char_length(extension_install_id) between 8 and 128)
);

create index if not exists secure_login_assistant_installs_seen
  on public.secure_login_assistant_installs (organization_id, actor_user_id, last_seen_at desc);

alter table public.secure_login_assistant_installs enable row level security;
alter table public.secure_login_assistant_installs force row level security;
revoke all on table public.secure_login_assistant_installs from public, anon, authenticated;
grant select, insert, update, delete on table public.secure_login_assistant_installs to service_role;

comment on table public.secure_login_assistant_installs is
  '09A last-seen extension installs per user. No passwords. service_role only.';

drop function if exists public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text);

create or replace function public.revoke_outstanding_secure_login_assistant_grants(
  p_organization_id uuid default null,
  p_actor_user_id uuid default null,
  p_actor_session_id text default null,
  p_client_id uuid default null,
  p_credential_field text default null,
  p_extension_install_id text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.secure_login_assistant_grants g
     set revoked_at = now()
   where g.redeemed_at is null
     and g.revoked_at is null
     and (p_organization_id is null or g.organization_id = p_organization_id)
     and (p_actor_user_id is null or g.actor_user_id = p_actor_user_id)
     and (p_actor_session_id is null or g.actor_session_id = p_actor_session_id)
     and (p_client_id is null or g.client_id = p_client_id)
     and (p_credential_field is null or g.credential_field = p_credential_field)
     and (p_extension_install_id is null or g.extension_install_id = p_extension_install_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text, text) is
  'Revoke unused 09A grants (logout, staff lock, credential change, org disable, compromised install). No passwords. service_role only.';

revoke all on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text, text) from public;
revoke all on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text, text) from anon, authenticated;
grant execute on function public.revoke_outstanding_secure_login_assistant_grants(uuid, uuid, text, uuid, text, text) to service_role;

create or replace function public.upsert_secure_login_assistant_install(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_extension_install_id text,
  p_last_instance_id text,
  p_last_extension_version text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_organization_id is null or p_actor_user_id is null then
    raise exception 'secure_login_assistant_install: organization_id and actor_user_id are required'
      using errcode = '23514';
  end if;
  if p_extension_install_id is null or char_length(btrim(p_extension_install_id)) < 8 then
    raise exception 'secure_login_assistant_install: extension_install_id is required'
      using errcode = '23514';
  end if;

  insert into public.secure_login_assistant_installs (
    organization_id,
    actor_user_id,
    extension_install_id,
    last_instance_id,
    last_extension_version,
    last_seen_at,
    revoked_at
  )
  values (
    p_organization_id,
    p_actor_user_id,
    btrim(p_extension_install_id),
    nullif(btrim(coalesce(p_last_instance_id, '')), ''),
    nullif(btrim(coalesce(p_last_extension_version, '')), ''),
    now(),
    null
  )
  on conflict (organization_id, actor_user_id, extension_install_id)
  do update set
    last_instance_id = excluded.last_instance_id,
    last_extension_version = excluded.last_extension_version,
    last_seen_at = now(),
    revoked_at = null;
end;
$$;

comment on function public.upsert_secure_login_assistant_install(uuid, uuid, text, text, text) is
  'Last-seen 09A extension install for the accountant. No passwords. service_role only.';

revoke all on function public.upsert_secure_login_assistant_install(uuid, uuid, text, text, text) from public;
revoke all on function public.upsert_secure_login_assistant_install(uuid, uuid, text, text, text) from anon, authenticated;
grant execute on function public.upsert_secure_login_assistant_install(uuid, uuid, text, text, text) to service_role;

create or replace function public.deny_secure_login_assistant_install(
  p_extension_install_id text,
  p_organization_id uuid,
  p_denied_by uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_revoked integer := 0;
begin
  if p_extension_install_id is null or char_length(btrim(p_extension_install_id)) < 8 then
    raise exception 'secure_login_assistant_deny: extension_install_id is required'
      using errcode = '23514';
  end if;

  insert into public.secure_login_assistant_denied_installs (
    extension_install_id, organization_id, reason, denied_by
  )
  values (
    btrim(p_extension_install_id), p_organization_id, nullif(btrim(coalesce(p_reason, '')), ''), p_denied_by
  )
  on conflict do nothing;

  update public.secure_login_assistant_grants g
     set revoked_at = now()
   where g.redeemed_at is null
     and g.revoked_at is null
     and g.extension_install_id = btrim(p_extension_install_id)
     and (p_organization_id is null or g.organization_id = p_organization_id);
  get diagnostics v_revoked = row_count;

  if p_organization_id is null then
    update public.secure_login_assistant_installs i
       set revoked_at = now()
     where i.extension_install_id = btrim(p_extension_install_id)
       and i.revoked_at is null;
  else
    update public.secure_login_assistant_installs i
       set revoked_at = now()
     where i.organization_id = p_organization_id
       and i.extension_install_id = btrim(p_extension_install_id)
       and i.revoked_at is null;
  end if;

  return jsonb_build_object('revoked_grants', v_revoked);
end;
$$;

comment on function public.deny_secure_login_assistant_install(text, uuid, uuid, text) is
  'Deny a compromised 09A install and revoke its unused grants. No passwords. service_role only.';

revoke all on function public.deny_secure_login_assistant_install(text, uuid, uuid, text) from public;
revoke all on function public.deny_secure_login_assistant_install(text, uuid, uuid, text) from anon, authenticated;
grant execute on function public.deny_secure_login_assistant_install(text, uuid, uuid, text) to service_role;

create or replace function public.load_secure_login_assistant_install_gate(
  p_organization_id uuid,
  p_extension_install_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_platform public.secure_login_assistant_platform_policy%rowtype;
  v_org_enabled boolean := true;
  v_denied boolean := false;
begin
  select * into v_platform from public.secure_login_assistant_platform_policy where id = true;
  if p_organization_id is not null then
    select coalesce(p.enabled, true) into v_org_enabled
      from public.secure_login_assistant_org_policy p
     where p.organization_id = p_organization_id;
    if not found then
      v_org_enabled := true;
    end if;
  end if;
  if p_extension_install_id is not null and char_length(btrim(p_extension_install_id)) >= 8 then
    select exists (
      select 1
        from public.secure_login_assistant_denied_installs d
       where d.extension_install_id = btrim(p_extension_install_id)
         and (d.organization_id is null or d.organization_id = p_organization_id)
    ) into v_denied;
  end if;
  return jsonb_build_object(
    'globally_enabled', coalesce(v_platform.globally_enabled, true),
    'org_enabled', v_org_enabled,
    'denied', coalesce(v_denied, false),
    'min_extension_version', coalesce(v_platform.min_extension_version, '1.0.0'),
    'allowed_extension_install_ids', coalesce(v_platform.allowed_extension_install_ids, '{}'::text[])
  );
end;
$$;

comment on function public.load_secure_login_assistant_install_gate(uuid, text) is
  'Single-roundtrip 09A issue/redeem policy gate. No passwords. service_role only.';

revoke all on function public.load_secure_login_assistant_install_gate(uuid, text) from public;
revoke all on function public.load_secure_login_assistant_install_gate(uuid, text) from anon, authenticated;
grant execute on function public.load_secure_login_assistant_install_gate(uuid, text) to service_role;

create or replace function public.load_secure_login_assistant_management(
  p_organization_id uuid,
  p_actor_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_platform public.secure_login_assistant_platform_policy%rowtype;
  v_org_enabled boolean := true;
begin
  select * into v_platform from public.secure_login_assistant_platform_policy where id = true;
  if p_organization_id is not null then
    select coalesce(p.enabled, true) into v_org_enabled
      from public.secure_login_assistant_org_policy p
     where p.organization_id = p_organization_id;
    if not found then
      v_org_enabled := true;
    end if;
  end if;

  return jsonb_build_object(
    'api_protocol', 1,
    'org_enabled', v_org_enabled,
    'platform', jsonb_build_object(
      'globally_enabled', coalesce(v_platform.globally_enabled, true),
      'min_extension_version', coalesce(v_platform.min_extension_version, '1.0.0'),
      'allowed_extension_install_ids', coalesce(v_platform.allowed_extension_install_ids, '{}'::text[]),
      'store_ids_pinned', coalesce(cardinality(v_platform.allowed_extension_install_ids), 0) > 0
    ),
    'installs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'extension_install_id', i.extension_install_id,
        'last_extension_version', i.last_extension_version,
        'last_seen_at', i.last_seen_at,
        'revoked_at', i.revoked_at,
        'denied', exists (
          select 1
            from public.secure_login_assistant_denied_installs d
           where d.extension_install_id = i.extension_install_id
             and (d.organization_id is null or d.organization_id = p_organization_id)
        )
      ) order by i.last_seen_at desc)
        from public.secure_login_assistant_installs i
       where i.organization_id = p_organization_id
         and i.actor_user_id = p_actor_user_id
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.load_secure_login_assistant_management(uuid, uuid) is
  'Single-roundtrip 09A management chrome for Account Security / accounting tab. No passwords. service_role only.';

revoke all on function public.load_secure_login_assistant_management(uuid, uuid) from public;
revoke all on function public.load_secure_login_assistant_management(uuid, uuid) from anon, authenticated;
grant execute on function public.load_secure_login_assistant_management(uuid, uuid) to service_role;

create or replace function public.load_secure_login_assistant_platform_management()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_platform public.secure_login_assistant_platform_policy%rowtype;
begin
  select * into v_platform from public.secure_login_assistant_platform_policy where id = true;
  return jsonb_build_object(
    'api_protocol', 1,
    'platform', jsonb_build_object(
      'globally_enabled', coalesce(v_platform.globally_enabled, true),
      'min_extension_version', coalesce(v_platform.min_extension_version, '1.0.0'),
      'allowed_extension_install_ids', coalesce(v_platform.allowed_extension_install_ids, '{}'::text[]),
      'store_ids_pinned', coalesce(cardinality(v_platform.allowed_extension_install_ids), 0) > 0,
      'updated_at', v_platform.updated_at
    ),
    'denied_installs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'extension_install_id', d.extension_install_id,
        'organization_id', d.organization_id,
        'reason', d.reason,
        'denied_at', d.denied_at
      ) order by d.denied_at desc)
        from (
          select * from public.secure_login_assistant_denied_installs
          order by denied_at desc
          limit 50
        ) d
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.load_secure_login_assistant_platform_management() is
  'Platform Owner 09A kill-switch and denied-install chrome. No passwords. service_role only.';

revoke all on function public.load_secure_login_assistant_platform_management() from public;
revoke all on function public.load_secure_login_assistant_platform_management() from anon, authenticated;
grant execute on function public.load_secure_login_assistant_platform_management() to service_role;
