-- VAULT-V2-02 schema. Pull catalog only.
-- No CDC, no triggers on Client Operations tables, no archive worker, no claim queue.
-- FORCE RLS; service_role only. Migrations 304–306 remain forbidden.

-- ---------------------------------------------------------------------------
-- Platform Owner config (singleton)
-- ---------------------------------------------------------------------------
create table if not exists public.office_vault_owner_config (
  id text primary key default 'default',
  signed_url_ttl_sec integer not null default 60 check (signed_url_ttl_sec between 1 and 120),
  grant_concurrency_per_org integer not null default 4 check (grant_concurrency_per_org between 1 and 16),
  platform_hash_concurrency integer not null default 2 check (platform_hash_concurrency between 1 and 8),
  device_access_token_ttl_sec integer not null default 900 check (device_access_token_ttl_sec between 60 and 3600),
  max_devices_per_org integer not null default 5 check (max_devices_per_org between 1 and 50),
  quota_warning_ratio numeric(4,3) not null default 0.800,
  quota_critical_ratio numeric(4,3) not null default 0.900,
  pause_new_downloads_at_quota boolean not null default true,
  auto_upgrade_free_to_pro boolean not null default false,
  auto_charge_overage boolean not null default false,
  installer_free_downloads integer not null default 2,
  installer_subsequent_price_ils numeric(12,2) not null default 0,
  enabled_sources text[] not null default array[
    'client_operations.documents',
    'client_operations.annual_report',
    'client_operations.capital_declaration'
  ]::text[],
  file_grant_activation text not null default 'blocked_d5'
    check (file_grant_activation in ('blocked_d5', 'owner_authorized')),
  seal_reuse boolean not null default false,
  night_window_timezone text not null default 'Asia/Jerusalem',
  night_window_hours integer[] not null default array[2, 3, 4, 5]::integer[],
  infra_rates_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid null references public.users (id)
);

insert into public.office_vault_owner_config (id)
values ('default')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Per-organization vault state
-- ---------------------------------------------------------------------------
create table if not exists public.office_vault_org_state (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  license_purpose text not null default 'accounting_office'
    check (license_purpose in ('accounting_office', 'vault_standalone')),
  activated_at timestamptz null,
  last_successful_archive_at timestamptz null,
  last_run_status text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.office_vault_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  device_id text not null,
  display_name text null,
  attestation_hash text not null,
  refresh_salt text not null,
  refresh_hash text not null,
  previous_refresh_hash text null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz null,
  last_refresh_at timestamptz null,
  unique (organization_id, device_id)
);

create index if not exists idx_office_vault_devices_org_status
  on public.office_vault_devices (organization_id, status);

create table if not exists public.office_vault_device_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  device_row_id uuid not null references public.office_vault_devices (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  access_token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz null
);

create index if not exists idx_office_vault_device_sessions_org
  on public.office_vault_device_sessions (organization_id, expires_at);

create table if not exists public.office_vault_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  device_row_id uuid null references public.office_vault_devices (id) on delete set null,
  user_id uuid not null references public.users (id),
  history_window jsonb not null default '{"kind":"all"}'::jsonb,
  consistency_mode text not null default 'live_reconcile',
  catalog_digest_start jsonb null,
  catalog_digest_end jsonb null,
  catalog_digest_received jsonb null,
  extra_scans_used integer not null default 0,
  status text not null default 'open'
    check (status in ('open', 'successful', 'incomplete', 'error')),
  issued_at timestamptz not null default now(),
  finalized_at timestamptz null,
  stats_json jsonb not null default '{}'::jsonb
);

create index if not exists idx_office_vault_runs_org_issued
  on public.office_vault_runs (organization_id, issued_at desc);

create table if not exists public.office_vault_quota_accounts (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  period_ym text not null,
  allowance_bytes bigint not null default 0,
  used_bytes bigint not null default 0,
  reserved_bytes bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.office_vault_quota_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  grant_id uuid not null,
  logical_bytes bigint not null default 0,
  status text not null default 'reserved' check (status in ('reserved', 'confirmed', 'expired', 'released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (organization_id, grant_id)
);

create table if not exists public.office_vault_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  period_ym text not null,
  meter_family text not null check (meter_family in ('commercial', 'infrastructure')),
  meter_code text not null,
  quantity numeric(20,4) not null default 0,
  cost_basis text null check (cost_basis in ('measured', 'estimated', 'allocated')),
  grant_id uuid null,
  issue_id uuid null,
  recorded_at timestamptz not null default now()
);

create index if not exists idx_office_vault_usage_ledger_org_period
  on public.office_vault_usage_ledger (organization_id, period_ym, meter_family);

create table if not exists public.office_vault_installer_issues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.users (id),
  issue_id uuid not null,
  kind text not null default 'installer' check (kind in ('installer', 'update')),
  confirmed_at timestamptz null,
  counted boolean not null default false,
  created_at timestamptz not null default now(),
  unique (organization_id, issue_id)
);

-- Seal table exists for a future owner-authorized grant path.
-- V2-02 does not reuse seals and does not activate production file grants (D5 blocked).
create table if not exists public.office_vault_file_seals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  file_asset_id uuid not null references public.file_assets (id) on delete cascade,
  storage_key text not null,
  file_size bigint not null,
  generation_or_etag text null,
  sha256_hex text not null,
  sealed_at timestamptz not null default now(),
  unique (organization_id, file_asset_id, storage_key, file_size)
);

create table if not exists public.office_vault_file_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  grant_id uuid not null,
  device_row_id uuid null references public.office_vault_devices (id) on delete set null,
  file_asset_id uuid not null,
  source_key text not null,
  document_id uuid not null,
  expected_size bigint null,
  sha256_hex text null,
  activation_state text not null default 'blocked_d5',
  created_at timestamptz not null default now(),
  unique (organization_id, grant_id)
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'office_vault_owner_config',
    'office_vault_org_state',
    'office_vault_devices',
    'office_vault_device_sessions',
    'office_vault_runs',
    'office_vault_quota_accounts',
    'office_vault_quota_reservations',
    'office_vault_usage_ledger',
    'office_vault_installer_issues',
    'office_vault_file_seals',
    'office_vault_file_grants'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Catalog identity union (read-only; no CO save-path writes)
-- ---------------------------------------------------------------------------
create or replace function public.office_vault_catalog_identities(
  p_organization_id uuid,
  p_client_ids uuid[],
  p_enabled_sources text[],
  p_history_kind text,
  p_history_year integer,
  p_history_month integer
)
returns table (
  source_key text,
  client_id uuid,
  document_id uuid,
  file_asset_id uuid,
  version_identity text,
  parent_id uuid,
  original_name text,
  file_size bigint,
  mime_type text,
  scan_status text,
  storage_key text,
  period_year integer,
  period_month integer,
  tax_year integer,
  declaration_id uuid,
  is_permanent boolean,
  cloud_present boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with clients_ok as (
    select c.id
    from public.clients c
    where c.organization_id = p_organization_id
      and (p_client_ids is null or c.id = any (p_client_ids))
  ),
  docs as (
    select
      'client_operations.documents'::text as source_key,
      d.client_id,
      d.id as document_id,
      d.file_asset_id,
      d.id::text as version_identity,
      d.folder_id as parent_id,
      coalesce(nullif(d.display_label_he, ''), fa.file_name) as original_name,
      fa.file_size,
      fa.mime_type,
      fa.scan_status,
      fa.storage_key,
      null::integer as period_year,
      null::integer as period_month,
      null::integer as tax_year,
      null::uuid as declaration_id,
      (d.reporting_period_key is null and d.operational_period_key is null) as is_permanent,
      (fa.archived_at is null) as cloud_present
    from public.client_documents d
    join public.file_assets fa
      on fa.id = d.file_asset_id
     and fa.organization_id = p_organization_id
    join clients_ok ck on ck.id = d.client_id
    where d.organization_id = p_organization_id
      and d.deleted_at is null
      and 'client_operations.documents' = any (p_enabled_sources)
  ),
  annual_rows as (
    select
      'client_operations.annual_report'::text as source_key,
      r.client_id,
      r.id as document_id,
      r.file_asset_id,
      coalesce(r.tax_year::text, 'unscoped') as version_identity,
      r.client_id as parent_id,
      r.document_name_he as original_name,
      fa.file_size,
      fa.mime_type,
      fa.scan_status,
      fa.storage_key,
      r.tax_year as period_year,
      null::integer as period_month,
      r.tax_year,
      null::uuid as declaration_id,
      false as is_permanent,
      (fa.archived_at is null) as cloud_present
    from public.client_annual_document_rows r
    join public.file_assets fa
      on fa.id = r.file_asset_id
     and fa.organization_id = p_organization_id
    join clients_ok ck on ck.id = r.client_id
    where r.organization_id = p_organization_id
      and r.tab_scope = 'annual_report'
      and r.file_asset_id is not null
      and 'client_operations.annual_report' = any (p_enabled_sources)
  ),
  annual_submission_files as (
    select
      'client_operations.annual_report'::text as source_key,
      f.client_id,
      f.id as document_id,
      f.file_asset_id,
      s.tax_year::text as version_identity,
      f.submission_id as parent_id,
      fa.file_name as original_name,
      fa.file_size,
      fa.mime_type,
      fa.scan_status,
      fa.storage_key,
      s.tax_year as period_year,
      null::integer as period_month,
      s.tax_year,
      null::uuid as declaration_id,
      false as is_permanent,
      (fa.archived_at is null) as cloud_present
    from public.client_annual_submission_files f
    join public.client_annual_submission_rows s
      on s.id = f.submission_id
     and s.organization_id = p_organization_id
    join public.file_assets fa
      on fa.id = f.file_asset_id
     and fa.organization_id = p_organization_id
    join clients_ok ck on ck.id = f.client_id
    where f.organization_id = p_organization_id
      and s.tab_scope = 'annual_report'
      and 'client_operations.annual_report' = any (p_enabled_sources)
  ),
  capital_rows as (
    select
      'client_operations.capital_declaration'::text as source_key,
      r.client_id,
      r.id as document_id,
      r.file_asset_id,
      'shared-checklist'::text as version_identity,
      r.client_id as parent_id,
      r.document_name_he as original_name,
      fa.file_size,
      fa.mime_type,
      fa.scan_status,
      fa.storage_key,
      r.tax_year as period_year,
      null::integer as period_month,
      r.tax_year,
      null::uuid as declaration_id,
      false as is_permanent,
      (fa.archived_at is null) as cloud_present
    from public.client_annual_document_rows r
    join public.file_assets fa
      on fa.id = r.file_asset_id
     and fa.organization_id = p_organization_id
    join clients_ok ck on ck.id = r.client_id
    where r.organization_id = p_organization_id
      and r.tab_scope = 'capital_declaration'
      and r.file_asset_id is not null
      and 'client_operations.capital_declaration' = any (p_enabled_sources)
  ),
  capital_submission_files as (
    select
      'client_operations.capital_declaration'::text as source_key,
      f.client_id,
      f.id as document_id,
      f.file_asset_id,
      coalesce(s.capital_declaration_instance_id::text, s.id::text) as version_identity,
      coalesce(s.capital_declaration_instance_id, f.submission_id) as parent_id,
      fa.file_name as original_name,
      fa.file_size,
      fa.mime_type,
      fa.scan_status,
      fa.storage_key,
      s.tax_year as period_year,
      null::integer as period_month,
      s.tax_year,
      s.capital_declaration_instance_id as declaration_id,
      false as is_permanent,
      (fa.archived_at is null) as cloud_present
    from public.client_annual_submission_files f
    join public.client_annual_submission_rows s
      on s.id = f.submission_id
     and s.organization_id = p_organization_id
    join public.file_assets fa
      on fa.id = f.file_asset_id
     and fa.organization_id = p_organization_id
    join clients_ok ck on ck.id = f.client_id
    where f.organization_id = p_organization_id
      and s.tab_scope = 'capital_declaration'
      and 'client_operations.capital_declaration' = any (p_enabled_sources)
  ),
  united as (
    select * from docs
    union all
    select * from annual_rows
    union all
    select * from annual_submission_files
    union all
    select * from capital_rows
    union all
    select * from capital_submission_files
  )
  select u.*
  from united u
  where
    u.is_permanent
    or p_history_kind = 'all'
    or (
      p_history_kind = 'calendar_year'
      and (u.tax_year = p_history_year or u.period_year = p_history_year)
    )
    or (
      p_history_kind = 'period'
      and (
        u.tax_year = p_history_year
        or (u.period_year = p_history_year and (u.period_month is null or u.period_month = p_history_month))
      )
    );
$$;

-- SHA-256 fold of sorted unique identity keys, matching Desktop/API foldCatalogDigest.
-- Empty set hashes the empty string. Non-empty set hashes "key\\n" for every sorted key.
create or replace function public.office_vault_catalog_digest(
  p_organization_id uuid,
  p_client_ids uuid[],
  p_enabled_sources text[],
  p_history_kind text,
  p_history_year integer,
  p_history_month integer
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with keys as (
    select distinct
      i.source_key || '|' || i.document_id::text || '|' || i.file_asset_id::text || '|' || i.version_identity as identity_key
    from public.office_vault_catalog_identities(
      p_organization_id, p_client_ids, p_enabled_sources, p_history_kind, p_history_year, p_history_month
    ) i
  ),
  folded as (
    select
      count(*)::bigint as cnt,
      coalesce(string_agg(identity_key, E'\n' order by identity_key), '') as joined
    from keys
  )
  select jsonb_build_object(
    'count', cnt,
    'hash', encode(
      sha256(
        convert_to(
          case when cnt = 0 then '' else joined || E'\n' end,
          'UTF8'
        )
      ),
      'hex'
    )
  )
  from folded;
$$;

create or replace function public.office_vault_catalog_page(
  p_organization_id uuid,
  p_client_ids uuid[],
  p_enabled_sources text[],
  p_history_kind text,
  p_history_year integer,
  p_history_month integer,
  p_after_client_id uuid,
  p_after_source_key text,
  p_after_record_id uuid,
  p_page_size integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_page_size, 200), 1), 200);
  v_clients jsonb;
  v_folders jsonb;
  v_documents jsonb;
  v_has_more boolean := false;
  v_last_client uuid;
  v_last_source text;
  v_last_record uuid;
begin
  drop table if exists pg_temp.office_vault_catalog_ids_tmp;
  create temporary table office_vault_catalog_ids_tmp as
  select *
  from public.office_vault_catalog_identities(
    p_organization_id, p_client_ids, p_enabled_sources, p_history_kind, p_history_year, p_history_month
  );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'display_name', c.display_name,
    'status', c.status,
    'is_archived', c.is_archived,
    'lifecycle_state', c.lifecycle_state,
    'empty_binder', not exists (
      select 1
      from pg_temp.office_vault_catalog_ids_tmp i
      where i.client_id = c.id
    )
  ) order by c.id), '[]'::jsonb)
  into v_clients
  from public.clients c
  where c.organization_id = p_organization_id
    and (p_client_ids is null or c.id = any (p_client_ids));

  select coalesce(jsonb_agg(jsonb_build_object(
    'source_key', 'client_operations.documents',
    'id', f.id,
    'client_id', f.client_id,
    'parent_id', null,
    'original_name', f.name_he,
    'system_key', f.system_key
  ) order by f.client_id, f.sort_order, f.id), '[]'::jsonb)
  into v_folders
  from public.client_document_folders f
  where f.organization_id = p_organization_id
    and f.archived_at is null
    and (p_client_ids is null or f.client_id = any (p_client_ids))
    and 'client_operations.documents' = any (p_enabled_sources);

  with page as (
    select i.*
    from pg_temp.office_vault_catalog_ids_tmp i
    where
      p_after_client_id is null
      or (i.client_id, i.source_key, i.document_id) > (p_after_client_id, coalesce(p_after_source_key, ''), coalesce(p_after_record_id, '00000000-0000-0000-0000-000000000000'::uuid))
    order by i.client_id, i.source_key, i.document_id
    limit v_limit + 1
  ),
  bounded as (
    select * from page
    order by client_id, source_key, document_id
    limit v_limit
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'source_key', b.source_key,
      'client_id', b.client_id,
      'parent_id', b.parent_id,
      'original_name', b.original_name,
      'document_id', b.document_id,
      'file_asset_id', b.file_asset_id,
      'version_identity', b.version_identity,
      'file_size', b.file_size,
      'mime_type', b.mime_type,
      'scan_status', b.scan_status,
      'period_year', b.period_year,
      'period_month', b.period_month,
      'tax_year', b.tax_year,
      'declaration_id', b.declaration_id,
      'is_permanent', b.is_permanent,
      'cloud_present', b.cloud_present
    ) order by b.client_id, b.source_key, b.document_id), '[]'::jsonb),
    (select count(*) > v_limit from page),
    (select client_id from bounded order by client_id desc, source_key desc, document_id desc limit 1),
    (select source_key from bounded order by client_id desc, source_key desc, document_id desc limit 1),
    (select document_id from bounded order by client_id desc, source_key desc, document_id desc limit 1)
  into v_documents, v_has_more, v_last_client, v_last_source, v_last_record
  from bounded b;

  drop table if exists pg_temp.office_vault_catalog_ids_tmp;

  return jsonb_build_object(
    'clients', v_clients,
    'folders', v_folders,
    'documents', coalesce(v_documents, '[]'::jsonb),
    'pagination', jsonb_build_object(
      'page_size', v_limit,
      'has_more', coalesce(v_has_more, false),
      'after_client_id', v_last_client,
      'after_source_key', v_last_source,
      'after_record_id', v_last_record
    )
  );
end;
$$;

create or replace function public.office_vault_quota_reserve(
  p_organization_id uuid,
  p_grant_id uuid,
  p_logical_bytes bigint,
  p_period_ym text,
  p_allowance_bytes bigint,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account public.office_vault_quota_accounts%rowtype;
  v_existing public.office_vault_quota_reservations%rowtype;
  v_remaining bigint;
begin
  insert into public.office_vault_quota_accounts (organization_id, period_ym, allowance_bytes)
  values (p_organization_id, p_period_ym, greatest(coalesce(p_allowance_bytes, 0), 0))
  on conflict (organization_id) do update
    set period_ym = excluded.period_ym,
        allowance_bytes = excluded.allowance_bytes,
        used_bytes = case
          when public.office_vault_quota_accounts.period_ym = excluded.period_ym
            then public.office_vault_quota_accounts.used_bytes
          else 0
        end,
        reserved_bytes = case
          when public.office_vault_quota_accounts.period_ym = excluded.period_ym
            then public.office_vault_quota_accounts.reserved_bytes
          else 0
        end,
        updated_at = now();

  select * into v_existing
  from public.office_vault_quota_reservations
  where organization_id = p_organization_id
    and grant_id = p_grant_id;

  if found then
    return jsonb_build_object('ok', true, 'idempotent', true, 'reservation_id', v_existing.id);
  end if;

  select * into v_account
  from public.office_vault_quota_accounts
  where organization_id = p_organization_id
  for update;

  v_remaining := v_account.allowance_bytes - v_account.used_bytes - v_account.reserved_bytes;
  if p_logical_bytes > v_remaining then
    return jsonb_build_object('ok', false, 'code', 'quota_exhausted', 'remaining_bytes', greatest(v_remaining, 0));
  end if;

  insert into public.office_vault_quota_reservations (
    organization_id, grant_id, logical_bytes, status, expires_at
  ) values (
    p_organization_id, p_grant_id, greatest(p_logical_bytes, 0), 'reserved', p_expires_at
  );

  update public.office_vault_quota_accounts
  set reserved_bytes = reserved_bytes + greatest(p_logical_bytes, 0),
      updated_at = now()
  where organization_id = p_organization_id;

  return jsonb_build_object('ok', true, 'idempotent', false);
end;
$$;

revoke all on function public.office_vault_catalog_identities(uuid, uuid[], text[], text, integer, integer) from public, anon, authenticated;
revoke all on function public.office_vault_catalog_digest(uuid, uuid[], text[], text, integer, integer) from public, anon, authenticated;
revoke all on function public.office_vault_catalog_page(uuid, uuid[], text[], text, integer, integer, uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.office_vault_quota_reserve(uuid, uuid, bigint, text, bigint, timestamptz) from public, anon, authenticated;

grant execute on function public.office_vault_catalog_identities(uuid, uuid[], text[], text, integer, integer) to service_role;
grant execute on function public.office_vault_catalog_digest(uuid, uuid[], text[], text, integer, integer) to service_role;
grant execute on function public.office_vault_catalog_page(uuid, uuid[], text[], text, integer, integer, uuid, text, uuid, integer) to service_role;
grant execute on function public.office_vault_quota_reserve(uuid, uuid, bigint, text, bigint, timestamptz) to service_role;
