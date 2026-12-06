-- Enterprise document storage: upload sessions, reserved quota, checksums.
-- Additive only. Does not change folder assignment, tariffs, or existing file_assets rows.
-- Do not apply automatically to production.

create table if not exists public.document_upload_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  actor_user_id uuid not null,
  client_id uuid null,
  document_id uuid null,
  kind text not null check (kind in ('create', 'new_version')),
  bucket text not null,
  storage_key text not null,
  file_name text not null,
  claimed_mime text null,
  declared_size bigint not null check (declared_size > 0),
  reserved_bytes bigint not null check (reserved_bytes >= 0),
  status text not null check (
    status in (
      'pending_upload',
      'uploaded',
      'scanning',
      'completed',
      'rejected',
      'expired',
      'failed'
    )
  ),
  scan_status text null,
  checksum text null,
  file_asset_id uuid null,
  completed_document_id uuid null,
  completed_version_id uuid null,
  expires_at timestamptz not null,
  completed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, storage_key)
);

create index if not exists idx_document_upload_sessions_org_status
  on public.document_upload_sessions (organization_id, status, expires_at);

create index if not exists idx_document_upload_sessions_expires
  on public.document_upload_sessions (expires_at)
  where status in ('pending_upload', 'uploaded', 'scanning');

comment on table public.document_upload_sessions is
  'Server-owned direct-to-storage upload sessions. Object keys are never client-chosen.';

alter table public.document_upload_sessions enable row level security;
alter table public.document_upload_sessions force row level security;
revoke all on table public.document_upload_sessions from public, anon, authenticated;
grant select, insert, update on table public.document_upload_sessions to service_role;

create index if not exists idx_file_assets_org_scan_status
  on public.file_assets (organization_id, scan_status)
  where archived_at is null;

create index if not exists idx_documents_org_created_at
  on public.documents (organization_id, created_at desc);

create index if not exists idx_documents_org_primary_client
  on public.documents (organization_id, primary_client_id);

create index if not exists idx_document_versions_org_document
  on public.document_versions (organization_id, document_id, version_number desc);

create table if not exists public.office_storage_usage (
  organization_id uuid primary key references public.organizations (id),
  used_bytes bigint not null default 0,
  document_count bigint not null default 0,
  version_bytes bigint not null default 0,
  quarantine_bytes bigint not null default 0,
  reconciled_at timestamptz null,
  updated_at timestamptz not null default now()
);

comment on table public.office_storage_usage is
  'Backend-owned office storage accounting. Does not change subscription tariffs.';

alter table public.office_storage_usage enable row level security;
alter table public.office_storage_usage force row level security;
revoke all on table public.office_storage_usage from public, anon, authenticated;
grant select, insert, update on table public.office_storage_usage to service_role;

alter table public.document_upload_sessions
  add column if not exists processing_attempts integer not null default 0;

alter table public.document_upload_sessions
  add column if not exists processing_locked_at timestamptz null;

alter table public.document_upload_sessions
  add column if not exists published_storage_key text null;

create or replace function public.office_storage_usage_apply(
  p_organization_id uuid,
  p_used_bytes bigint,
  p_document_count bigint,
  p_version_bytes bigint,
  p_quarantine_bytes bigint
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.office_storage_usage as u (
    organization_id, used_bytes, document_count, version_bytes, quarantine_bytes, updated_at
  ) values (
    p_organization_id,
    greatest(0, p_used_bytes),
    greatest(0, p_document_count),
    greatest(0, p_version_bytes),
    greatest(0, p_quarantine_bytes),
    now()
  )
  on conflict (organization_id) do update set
    used_bytes = greatest(0, u.used_bytes + p_used_bytes),
    document_count = greatest(0, u.document_count + p_document_count),
    version_bytes = greatest(0, u.version_bytes + p_version_bytes),
    quarantine_bytes = greatest(0, u.quarantine_bytes + p_quarantine_bytes),
    updated_at = now();
end;
$$;

revoke all on function public.office_storage_usage_apply(uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.office_storage_usage_apply(uuid, bigint, bigint, bigint, bigint) to service_role;

alter table public.document_upload_sessions
  add column if not exists ledger_applied boolean not null default false;

alter table public.document_upload_sessions
  add column if not exists quarantine_released boolean not null default false;

alter table public.document_versions
  add column if not exists upload_session_id uuid null;

create unique index if not exists idx_document_versions_upload_session
  on public.document_versions (upload_session_id)
  where upload_session_id is not null;

create or replace function public.document_upload_session_reserve(
  p_id uuid,
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_document_id uuid,
  p_kind text,
  p_bucket text,
  p_storage_key text,
  p_file_name text,
  p_claimed_mime text,
  p_declared_size bigint,
  p_expires_at timestamptz,
  p_max_concurrent integer,
  p_max_reserved_bytes bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sessions integer;
  v_reserved bigint;
begin
  if p_declared_size is null or p_declared_size <= 0 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_FILE_SIZE');
  end if;
  perform pg_advisory_xact_lock(hashtext(p_organization_id::text));
  select count(*)::integer, coalesce(sum(reserved_bytes), 0)
    into v_sessions, v_reserved
    from public.document_upload_sessions
   where organization_id = p_organization_id
     and status in ('pending_upload', 'uploaded', 'scanning');
  if v_sessions >= p_max_concurrent then
    return jsonb_build_object('ok', false, 'code', 'UPLOAD_FLOOD');
  end if;
  if v_reserved + p_declared_size > p_max_reserved_bytes then
    return jsonb_build_object('ok', false, 'code', 'UPLOAD_RESERVATION_FULL');
  end if;
  insert into public.document_upload_sessions (
    id, organization_id, actor_user_id, client_id, document_id, kind, bucket, storage_key,
    file_name, claimed_mime, declared_size, reserved_bytes, status, expires_at
  ) values (
    p_id, p_organization_id, p_actor_user_id, p_client_id, p_document_id, p_kind, p_bucket, p_storage_key,
    p_file_name, p_claimed_mime, p_declared_size, p_declared_size, 'pending_upload', p_expires_at
  );
  return jsonb_build_object('ok', true, 'reserved_bytes', p_declared_size);
end;
$$;

revoke all on function public.document_upload_session_reserve(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, bigint, timestamptz, integer, bigint) from public, anon, authenticated;
grant execute on function public.document_upload_session_reserve(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, bigint, timestamptz, integer, bigint) to service_role;

create or replace function public.document_upload_session_attach_commit(
  p_id uuid,
  p_organization_id uuid,
  p_file_asset_id uuid,
  p_document_id uuid,
  p_version_id uuid,
  p_published_storage_key text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.document_upload_sessions
     set file_asset_id = p_file_asset_id,
         completed_document_id = p_document_id,
         completed_version_id = p_version_id,
         published_storage_key = coalesce(p_published_storage_key, published_storage_key),
         status = case when status = 'pending_upload' then 'uploaded' else status end,
         reserved_bytes = 0,
         scan_status = coalesce(scan_status, 'pending'),
         updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and (completed_document_id is null or completed_document_id = p_document_id);
  return found;
end;
$$;

revoke all on function public.document_upload_session_attach_commit(uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.document_upload_session_attach_commit(uuid, uuid, uuid, uuid, uuid, text) to service_role;

create or replace function public.document_upload_session_apply_ledger(
  p_id uuid,
  p_organization_id uuid,
  p_used_bytes bigint,
  p_document_count bigint,
  p_version_bytes bigint,
  p_quarantine_bytes bigint
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.document_upload_sessions
     set ledger_applied = true, updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and ledger_applied = false;
  if not found then
    return false;
  end if;
  perform public.office_storage_usage_apply(
    p_organization_id, p_used_bytes, p_document_count, p_version_bytes, p_quarantine_bytes
  );
  return true;
end;
$$;

revoke all on function public.document_upload_session_apply_ledger(uuid, uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.document_upload_session_apply_ledger(uuid, uuid, bigint, bigint, bigint, bigint) to service_role;

create or replace function public.document_upload_session_release_quarantine(
  p_id uuid,
  p_organization_id uuid,
  p_quarantine_bytes bigint
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.document_upload_sessions
     set quarantine_released = true, updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and quarantine_released = false;
  if not found then
    return false;
  end if;
  perform public.office_storage_usage_apply(p_organization_id, 0, 0, 0, p_quarantine_bytes);
  return true;
end;
$$;

revoke all on function public.document_upload_session_release_quarantine(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.document_upload_session_release_quarantine(uuid, uuid, bigint) to service_role;

create or replace function public.document_upload_session_claim_job(
  p_id uuid,
  p_organization_id uuid,
  p_lock_ms integer,
  p_max_attempts integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.document_upload_sessions
     set status = 'scanning',
         processing_locked_at = now(),
         processing_attempts = processing_attempts + 1,
         updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and completed_document_id is not null
     and file_asset_id is not null
     and processing_attempts < p_max_attempts
     and (
       status = 'uploaded'
       or (
         status = 'scanning'
         and (
           processing_locked_at is null
           or processing_locked_at <= now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0)
         )
       )
     );
  return found;
end;
$$;

revoke all on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) to service_role;

create or replace function public.office_storage_usage_backfill(p_apply boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_offices integer := 0;
  v_used bigint := 0;
begin
  if p_apply then
    insert into public.office_storage_usage as u (
      organization_id, used_bytes, document_count, version_bytes, quarantine_bytes, reconciled_at, updated_at
    )
    select
      o.id,
      coalesce(fa.used_bytes, 0),
      coalesce(docs.document_count, 0),
      coalesce(ver.version_bytes, 0),
      coalesce(fa.quarantine_bytes, 0),
      now(),
      now()
    from public.organizations o
    left join (
      select organization_id,
             sum(coalesce(file_size, 0)) filter (where archived_at is null) as used_bytes,
             sum(coalesce(file_size, 0)) filter (
               where archived_at is null
                 and scan_status in ('pending', 'quarantined', 'blocked', 'unavailable')
             ) as quarantine_bytes
        from public.file_assets
       group by organization_id
    ) fa on fa.organization_id = o.id
    left join (
      select organization_id, count(*)::bigint as document_count
        from public.documents
       where coalesce(is_archived, false) = false
       group by organization_id
    ) docs on docs.organization_id = o.id
    left join (
      select dv.organization_id, sum(coalesce(dv.file_size, 0)) as version_bytes
        from public.document_versions dv
       group by dv.organization_id
    ) ver on ver.organization_id = o.id
    on conflict (organization_id) do update set
      used_bytes = excluded.used_bytes,
      document_count = excluded.document_count,
      version_bytes = excluded.version_bytes,
      quarantine_bytes = excluded.quarantine_bytes,
      reconciled_at = now(),
      updated_at = now();
    get diagnostics v_offices = row_count;
  else
    select count(*)::integer, coalesce(sum(used_bytes), 0)
      into v_offices, v_used
      from (
        select coalesce(fa.used_bytes, 0) as used_bytes
          from public.organizations o
          left join (
            select organization_id, sum(coalesce(file_size, 0)) filter (where archived_at is null) as used_bytes
              from public.file_assets
             group by organization_id
          ) fa on fa.organization_id = o.id
      ) preview;
  end if;
  select coalesce(sum(used_bytes), 0) into v_used from public.office_storage_usage;
  return jsonb_build_object(
    'applied', p_apply,
    'offices', v_offices,
    'used_bytes', v_used
  );
end;
$$;

revoke all on function public.office_storage_usage_backfill(boolean) from public, anon, authenticated;
grant execute on function public.office_storage_usage_backfill(boolean) to service_role;
