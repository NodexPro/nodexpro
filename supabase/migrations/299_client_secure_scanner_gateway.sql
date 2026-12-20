-- Secure scanner gateway identity, claim fencing, heartbeat.
-- Additive. Does not change reporting, PDF, DocFlow, WhatsApp, /mail, Backup Engine, Accounting Base.
-- Do not apply automatically to production.
--
-- nx_document_scanner is a named NOLOGIN identity. It is NOT granted to authenticator.
-- PostgREST/Storage JWTs for this role are not issued to the VPS (JWT secret ≡ service_role risk).
-- The VPS talks only to the API scanner gateway; API mints a short-lived GET signed URL for the
-- single claimed quarantine object. RPCs stay service_role (API process only).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nx_document_scanner') then
    create role nx_document_scanner nologin nobypassrls;
  end if;
end
$$;

comment on role nx_document_scanner is
  'Named scanner identity. NOLOGIN, no BYPASSRLS, not granted to authenticator. VPS must not hold this role password, JWT secret, or service_role.';

alter table public.client_secure_document_intake_uploads
  add column if not exists claimed_etag text,
  add column if not exists claimed_storage_bytes bigint,
  add column if not exists claimed_storage_updated_at timestamptz,
  add column if not exists scanned_sha256 text;

create table if not exists public.client_secure_scanner_heartbeat (
  identity text primary key,
  worker_available boolean not null default false,
  clamd_ready boolean not null default false,
  signatures_ok boolean not null default false,
  signatures_version text,
  signatures_built_at timestamptz,
  last_success_scan_at timestamptz,
  last_error_code text,
  fencing_token uuid,
  heartbeat_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_secure_scanner_heartbeat_identity_chk
    check (identity = 'nx_document_scanner')
);

insert into public.client_secure_scanner_heartbeat (identity)
values ('nx_document_scanner')
on conflict (identity) do nothing;

alter table public.client_secure_scanner_heartbeat enable row level security;
alter table public.client_secure_scanner_heartbeat force row level security;
revoke all on table public.client_secure_scanner_heartbeat from public, anon, authenticated, nx_document_scanner;
grant select, insert, update on table public.client_secure_scanner_heartbeat to service_role;

comment on table public.client_secure_scanner_heartbeat is
  'Singleton scanner heartbeat. Presence is not a clean verdict. Queue depth is computed from uploads, not trusted from the worker.';

create or replace function public.client_secure_intake_stamp_scan_claim(
  p_organization_id uuid,
  p_upload_id uuid,
  p_lease uuid,
  p_etag text,
  p_storage_bytes bigint,
  p_storage_updated_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_etag is null or length(trim(p_etag)) = 0 then
    return false;
  end if;
  if p_storage_bytes is null or p_storage_bytes <= 0 or p_storage_bytes > 10485760 then
    return false;
  end if;
  update public.client_secure_document_intake_uploads
  set claimed_etag = trim(p_etag),
      claimed_storage_bytes = p_storage_bytes,
      claimed_storage_updated_at = p_storage_updated_at,
      processing_locked_at = now(),
      updated_at = now()
  where id = p_upload_id
    and organization_id = p_organization_id
    and processing_lease_token = p_lease
    and status = 'scanning';
  return found;
end;
$$;

create or replace function public.client_secure_intake_finalize_scanned(
  p_organization_id uuid,
  p_upload_id uuid,
  p_lease uuid,
  p_content_sha256 text,
  p_file_asset_id uuid,
  p_byte_size bigint,
  p_original_name text,
  p_duplicate boolean,
  p_live_etag text,
  p_live_bytes bigint,
  p_live_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.client_secure_document_intake_uploads%rowtype;
begin
  select * into v_upload
  from public.client_secure_document_intake_uploads
  where id = p_upload_id and organization_id = p_organization_id
  for update;
  if not found then
    raise exception 'intake_upload_not_found';
  end if;
  if v_upload.status in ('accepted', 'duplicate') then
    if v_upload.scanned_sha256 is not null and v_upload.scanned_sha256 = p_content_sha256 then
      return jsonb_build_object(
        'ok', true,
        'duplicate', v_upload.status = 'duplicate',
        'received_file_id', v_upload.file_asset_id,
        'idempotent', true
      );
    end if;
    raise exception 'intake_finalize_conflict';
  end if;
  if v_upload.status <> 'scanning' then
    raise exception 'intake_upload_not_pending';
  end if;
  if v_upload.processing_lease_token is null or v_upload.processing_lease_token <> p_lease then
    raise exception 'intake_lease_mismatch';
  end if;
  if v_upload.claimed_etag is null or v_upload.claimed_etag <> p_live_etag then
    raise exception 'intake_file_replaced';
  end if;
  if v_upload.claimed_storage_bytes is null
     or v_upload.claimed_storage_bytes <> p_live_bytes
     or p_byte_size <> p_live_bytes then
    raise exception 'intake_file_replaced';
  end if;
  if v_upload.claimed_storage_updated_at is not null
     and p_live_updated_at is not null
     and v_upload.claimed_storage_updated_at <> p_live_updated_at then
    raise exception 'intake_file_replaced';
  end if;

  update public.client_secure_document_intake_uploads
  set scanned_sha256 = p_content_sha256,
      updated_at = now()
  where id = v_upload.id;

  return public.client_secure_intake_finalize_upload(
    p_organization_id,
    p_upload_id,
    p_content_sha256,
    p_file_asset_id,
    p_byte_size,
    p_original_name,
    p_duplicate
  );
end;
$$;

create or replace function public.client_secure_intake_scanner_heartbeat(
  p_worker_available boolean,
  p_clamd_ready boolean,
  p_signatures_ok boolean,
  p_signatures_version text,
  p_signatures_built_at timestamptz,
  p_last_success_scan_at timestamptz,
  p_last_error_code text,
  p_fencing_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_queue_depth bigint := 0;
  v_oldest timestamptz;
  v_failed bigint := 0;
  v_row public.client_secure_scanner_heartbeat%rowtype;
begin
  select count(*)::bigint, min(created_at)
    into v_queue_depth, v_oldest
  from public.client_secure_document_intake_uploads
  where status = 'scanning';

  select count(*)::bigint into v_failed
  from public.client_secure_document_intake_uploads
  where status = 'rejected'
    and updated_at > now() - interval '24 hours';

  insert into public.client_secure_scanner_heartbeat (
    identity,
    worker_available,
    clamd_ready,
    signatures_ok,
    signatures_version,
    signatures_built_at,
    last_success_scan_at,
    last_error_code,
    fencing_token,
    heartbeat_at,
    updated_at
  ) values (
    'nx_document_scanner',
    coalesce(p_worker_available, false),
    coalesce(p_clamd_ready, false),
    coalesce(p_signatures_ok, false),
    nullif(trim(coalesce(p_signatures_version, '')), ''),
    p_signatures_built_at,
    p_last_success_scan_at,
    nullif(left(trim(coalesce(p_last_error_code, '')), 80), ''),
    p_fencing_token,
    now(),
    now()
  )
  on conflict (identity) do update
  set worker_available = excluded.worker_available,
      clamd_ready = excluded.clamd_ready,
      signatures_ok = excluded.signatures_ok,
      signatures_version = excluded.signatures_version,
      signatures_built_at = excluded.signatures_built_at,
      last_success_scan_at = coalesce(excluded.last_success_scan_at, public.client_secure_scanner_heartbeat.last_success_scan_at),
      last_error_code = excluded.last_error_code,
      fencing_token = coalesce(excluded.fencing_token, public.client_secure_scanner_heartbeat.fencing_token),
      heartbeat_at = now(),
      updated_at = now();

  select * into v_row
  from public.client_secure_scanner_heartbeat
  where identity = 'nx_document_scanner';

  return jsonb_build_object(
    'identity', v_row.identity,
    'worker_available', v_row.worker_available,
    'clamd_ready', v_row.clamd_ready,
    'signatures_ok', v_row.signatures_ok,
    'signatures_version', v_row.signatures_version,
    'signatures_built_at', v_row.signatures_built_at,
    'last_success_scan_at', v_row.last_success_scan_at,
    'heartbeat_at', v_row.heartbeat_at,
    'queue_depth', v_queue_depth,
    'oldest_pending_at', v_oldest,
    'failed_scans_24h', v_failed
  );
end;
$$;

create or replace function public.client_secure_intake_scanner_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.client_secure_scanner_heartbeat%rowtype;
  v_queue_depth bigint := 0;
  v_oldest timestamptz;
  v_failed bigint := 0;
begin
  select * into v_row
  from public.client_secure_scanner_heartbeat
  where identity = 'nx_document_scanner';

  select count(*)::bigint, min(created_at)
    into v_queue_depth, v_oldest
  from public.client_secure_document_intake_uploads
  where status = 'scanning';

  select count(*)::bigint into v_failed
  from public.client_secure_document_intake_uploads
  where status = 'rejected'
    and updated_at > now() - interval '24 hours';

  if v_row.identity is null then
    return jsonb_build_object(
      'observed', false,
      'identity', 'nx_document_scanner',
      'queue_depth', v_queue_depth,
      'oldest_pending_at', v_oldest,
      'failed_scans_24h', v_failed
    );
  end if;

  return jsonb_build_object(
    'observed', true,
    'identity', v_row.identity,
    'worker_available', v_row.worker_available,
    'clamd_ready', v_row.clamd_ready,
    'signatures_ok', v_row.signatures_ok,
    'signatures_version', v_row.signatures_version,
    'signatures_built_at', v_row.signatures_built_at,
    'last_success_scan_at', v_row.last_success_scan_at,
    'last_error_code', v_row.last_error_code,
    'heartbeat_at', v_row.heartbeat_at,
    'queue_depth', v_queue_depth,
    'oldest_pending_at', v_oldest,
    'failed_scans_24h', v_failed
  );
end;
$$;

revoke all on function public.client_secure_intake_stamp_scan_claim(uuid, uuid, uuid, text, bigint, timestamptz) from public, anon, authenticated, nx_document_scanner;
revoke all on function public.client_secure_intake_finalize_scanned(uuid, uuid, uuid, text, uuid, bigint, text, boolean, text, bigint, timestamptz) from public, anon, authenticated, nx_document_scanner;
revoke all on function public.client_secure_intake_scanner_heartbeat(boolean, boolean, boolean, text, timestamptz, timestamptz, text, uuid) from public, anon, authenticated, nx_document_scanner;
revoke all on function public.client_secure_intake_scanner_status() from public, anon, authenticated, nx_document_scanner;

grant execute on function public.client_secure_intake_stamp_scan_claim(uuid, uuid, uuid, text, bigint, timestamptz) to service_role;
grant execute on function public.client_secure_intake_finalize_scanned(uuid, uuid, uuid, text, uuid, bigint, text, boolean, text, bigint, timestamptz) to service_role;
grant execute on function public.client_secure_intake_scanner_heartbeat(boolean, boolean, boolean, text, timestamptz, timestamptz, text, uuid) to service_role;
grant execute on function public.client_secure_intake_scanner_status() to service_role;
