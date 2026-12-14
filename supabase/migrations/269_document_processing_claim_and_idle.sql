-- PERF-04: atomic SKIP LOCKED claim, fencing lease, stale claimed recovery, due indexes.
-- Does not change scan/ACL/tenant/audit/Backup Engine. service_role only.
-- Old document_upload_session_claim_job(uuid, uuid, integer, integer) stays boolean.

alter table public.document_upload_sessions
  add column if not exists processing_lease_token uuid;

alter table public.document_smart_archive_jobs
  add column if not exists lease_token uuid;

create index if not exists idx_document_upload_sessions_due_created
  on public.document_upload_sessions (created_at)
  where status in ('uploaded', 'scanning')
    and file_asset_id is not null
    and completed_document_id is not null;

drop index if exists public.document_smart_archive_jobs_due;
create index document_smart_archive_jobs_due
  on public.document_smart_archive_jobs (next_attempt_at, created_at, job_kind)
  where status = 'queued';

create index if not exists document_smart_archive_jobs_claimed_at
  on public.document_smart_archive_jobs (claimed_at)
  where status = 'claimed';

create or replace function public.document_upload_session_claim_next_job(
  p_lock_ms integer,
  p_max_attempts integer,
  p_exclude_orgs uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed public.document_upload_sessions%rowtype;
  lock_cutoff timestamptz := now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0);
  new_lease uuid := gen_random_uuid();
begin
  update public.document_upload_sessions
     set status = 'failed',
         processing_locked_at = null,
         processing_lease_token = null,
         updated_at = now()
   where file_asset_id is not null
     and completed_document_id is not null
     and processing_attempts >= p_max_attempts
     and (
       status = 'uploaded'
       or (
         status = 'scanning'
         and (processing_locked_at is null or processing_locked_at <= lock_cutoff)
       )
     );

  select s.*
    into claimed
  from public.document_upload_sessions s
  where s.file_asset_id is not null
    and s.completed_document_id is not null
    and s.processing_attempts < p_max_attempts
    and (
      s.status = 'uploaded'
      or (
        s.status = 'scanning'
        and (s.processing_locked_at is null or s.processing_locked_at <= lock_cutoff)
      )
    )
    and not (s.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
  order by s.created_at
  for update skip locked
  limit 1;

  if claimed.id is null then
    return null;
  end if;

  update public.document_upload_sessions
     set status = 'scanning',
         processing_locked_at = now(),
         processing_attempts = processing_attempts + 1,
         processing_lease_token = new_lease,
         updated_at = now()
   where id = claimed.id;

  return jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'storage_key', claimed.storage_key,
    'published_storage_key', claimed.published_storage_key,
    'file_name', claimed.file_name,
    'claimed_mime', claimed.claimed_mime,
    'declared_size', claimed.declared_size,
    'status', 'scanning',
    'file_asset_id', claimed.file_asset_id,
    'completed_document_id', claimed.completed_document_id,
    'completed_version_id', claimed.completed_version_id,
    'processing_attempts', claimed.processing_attempts + 1,
    'processing_locked_at', now(),
    'processing_lease_token', new_lease
  );
end;
$$;

comment on function public.document_upload_session_claim_next_job(integer, integer, uuid[]) is
  'Atomic SKIP LOCKED claim with fencing lease. Terminal-fails exhausted scanning rows. service_role only.';

revoke all on function public.document_upload_session_claim_next_job(integer, integer, uuid[]) from public;
revoke all on function public.document_upload_session_claim_next_job(integer, integer, uuid[]) from anon, authenticated;
grant execute on function public.document_upload_session_claim_next_job(integer, integer, uuid[]) to service_role;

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
         processing_lease_token = gen_random_uuid(),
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

comment on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) is
  'Compatible per-id claim. Sets fencing lease. Returns boolean as before. service_role only.';

revoke all on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) from public;
revoke all on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) from anon, authenticated;
grant execute on function public.document_upload_session_claim_job(uuid, uuid, integer, integer) to service_role;

create or replace function public.document_upload_session_touch_lease(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_lease is null then
    return false;
  end if;
  update public.document_upload_sessions
     set processing_locked_at = now(),
         updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and processing_lease_token = p_lease
     and status = 'scanning';
  return found;
end;
$$;

comment on function public.document_upload_session_touch_lease(uuid, uuid, uuid) is
  'Heartbeat. Succeeds only for the current fencing lease. service_role only.';

revoke all on function public.document_upload_session_touch_lease(uuid, uuid, uuid) from public;
revoke all on function public.document_upload_session_touch_lease(uuid, uuid, uuid) from anon, authenticated;
grant execute on function public.document_upload_session_touch_lease(uuid, uuid, uuid) to service_role;

create or replace function public.document_upload_session_finish_job(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid,
  p_status text,
  p_patch jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_lease is null then
    return false;
  end if;
  if p_status not in ('completed', 'failed', 'rejected', 'uploaded') then
    return false;
  end if;
  update public.document_upload_sessions
     set status = p_status,
         scan_status = coalesce(p_patch->>'scan_status', scan_status),
         checksum = coalesce(p_patch->>'checksum', checksum),
         published_storage_key = coalesce(p_patch->>'published_storage_key', published_storage_key),
         reserved_bytes = case
           when p_patch ? 'reserved_bytes' then coalesce((p_patch->>'reserved_bytes')::bigint, reserved_bytes)
           else reserved_bytes
         end,
         processing_locked_at = null,
         processing_lease_token = null,
         completed_at = case
           when p_status in ('completed', 'rejected', 'failed') then now()
           else completed_at
         end,
         updated_at = now()
   where id = p_id
     and organization_id = p_organization_id
     and processing_lease_token = p_lease
     and status = 'scanning';
  return found;
end;
$$;

comment on function public.document_upload_session_finish_job(uuid, uuid, uuid, text, jsonb) is
  'Fenced finish. Stale lease cannot complete or overwrite a newer claim. service_role only.';

revoke all on function public.document_upload_session_finish_job(uuid, uuid, uuid, text, jsonb) from public;
revoke all on function public.document_upload_session_finish_job(uuid, uuid, uuid, text, jsonb) from anon, authenticated;
grant execute on function public.document_upload_session_finish_job(uuid, uuid, uuid, text, jsonb) to service_role;

drop function if exists public.document_smart_archive_claim_job(integer);
drop function if exists public.document_smart_archive_claim_job(integer, uuid[]);

create or replace function public.document_smart_archive_claim_job(
  p_lock_ms integer default 120000,
  p_exclude_orgs uuid[] default '{}',
  p_max_attempts integer default 8
)
returns table (
  id uuid,
  organization_id uuid,
  source_kind text,
  record_id uuid,
  version_id uuid,
  file_asset_id uuid,
  job_kind text,
  attempts integer,
  content_sha256 text,
  lease_token uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed public.document_smart_archive_jobs%rowtype;
  lock_cutoff timestamptz := now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0);
  new_lease uuid := gen_random_uuid();
begin
  update public.document_smart_archive_jobs as j
     set status = 'failed',
         claimed_at = null,
         lease_token = null,
         updated_at = now()
   where j.attempts >= greatest(p_max_attempts, 1)
     and j.job_kind in ('reproject_metadata', 'extract_text')
     and (
       j.status = 'queued'
       or (
         j.status = 'claimed'
         and j.claimed_at is not null
         and j.claimed_at <= lock_cutoff
       )
     );

  select j.*
    into claimed
  from public.document_smart_archive_jobs j
  where j.job_kind in ('reproject_metadata', 'extract_text')
    and not (j.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and j.attempts < greatest(p_max_attempts, 1)
    and (
      (j.status = 'queued' and j.next_attempt_at <= now())
      or (j.status = 'claimed' and j.claimed_at is not null and j.claimed_at <= lock_cutoff)
    )
  order by j.next_attempt_at, j.created_at
  for update skip locked
  limit 1;

  if claimed.id is null then
    return;
  end if;

  update public.document_smart_archive_jobs as j
     set status = 'claimed',
         claimed_at = now(),
         attempts = claimed.attempts + 1,
         lease_token = new_lease,
         next_attempt_at = now() + make_interval(secs => greatest(5, p_lock_ms / 1000)),
         updated_at = now()
   where j.id = claimed.id;

  id := claimed.id;
  organization_id := claimed.organization_id;
  source_kind := claimed.source_kind;
  record_id := claimed.record_id;
  version_id := claimed.version_id;
  file_asset_id := claimed.file_asset_id;
  job_kind := claimed.job_kind;
  attempts := claimed.attempts + 1;
  content_sha256 := claimed.content_sha256;
  lease_token := new_lease;
  return next;
end;
$$;

comment on function public.document_smart_archive_claim_job(integer, uuid[], integer) is
  'SKIP LOCKED Smart Archive claim with fencing lease and stale claimed recovery. service_role only.';

revoke all on function public.document_smart_archive_claim_job(integer, uuid[], integer) from public;
revoke all on function public.document_smart_archive_claim_job(integer, uuid[], integer) from anon, authenticated;
grant execute on function public.document_smart_archive_claim_job(integer, uuid[], integer) to service_role;

create or replace function public.document_smart_archive_finish_job(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid,
  p_status text,
  p_error_code text default null,
  p_next_attempt_at timestamptz default now()
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_lease is null then
    return false;
  end if;
  if p_status not in ('done', 'failed', 'skipped', 'queued') then
    return false;
  end if;
  update public.document_smart_archive_jobs as j
     set status = p_status,
         last_error_code = p_error_code,
         next_attempt_at = p_next_attempt_at,
         claimed_at = null,
         lease_token = null,
         updated_at = now()
   where j.id = p_id
     and j.organization_id = p_organization_id
     and j.lease_token = p_lease
     and j.status = 'claimed';
  return found;
end;
$$;

comment on function public.document_smart_archive_finish_job(uuid, uuid, uuid, text, text, timestamptz) is
  'Fenced Smart Archive finish. Stale lease cannot overwrite a newer claim. service_role only.';

revoke all on function public.document_smart_archive_finish_job(uuid, uuid, uuid, text, text, timestamptz) from public;
revoke all on function public.document_smart_archive_finish_job(uuid, uuid, uuid, text, text, timestamptz) from anon, authenticated;
grant execute on function public.document_smart_archive_finish_job(uuid, uuid, uuid, text, text, timestamptz) to service_role;

create or replace function public.document_upload_session_apply_processing_result(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid,
  p_file_asset jsonb default '{}'::jsonb,
  p_version jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  held boolean := false;
  asset_id uuid;
  version_id uuid;
begin
  if p_lease is null then
    return false;
  end if;
  select true, s.file_asset_id, s.completed_version_id
    into held, asset_id, version_id
  from public.document_upload_sessions s
  where s.id = p_id
    and s.organization_id = p_organization_id
    and s.processing_lease_token = p_lease
    and s.status = 'scanning'
  for update;
  if held is not true then
    return false;
  end if;
  if asset_id is not null and p_file_asset is not null and p_file_asset <> '{}'::jsonb then
    update public.file_assets
       set scan_status = coalesce(p_file_asset->>'scan_status', scan_status),
           storage_key = coalesce(p_file_asset->>'storage_key', storage_key),
           storage_bucket = coalesce(p_file_asset->>'storage_bucket', storage_bucket),
           mime_type = coalesce(p_file_asset->>'mime_type', mime_type),
           file_size = case
             when p_file_asset ? 'file_size' then coalesce((p_file_asset->>'file_size')::bigint, file_size)
             else file_size
           end
     where id = asset_id
       and organization_id = p_organization_id;
  end if;
  if version_id is not null and p_version is not null and p_version <> '{}'::jsonb then
    update public.document_versions
       set checksum = coalesce(p_version->>'checksum', checksum),
           mime_type = coalesce(p_version->>'mime_type', mime_type),
           file_size = case
             when p_version ? 'file_size' then coalesce((p_version->>'file_size')::bigint, file_size)
             else file_size
           end
     where id = version_id
       and organization_id = p_organization_id;
  end if;
  return true;
end;
$$;

comment on function public.document_upload_session_apply_processing_result(uuid, uuid, uuid, jsonb, jsonb) is
  'Fenced file_assets/document_versions writes. Stale lease cannot persist processing results.';

revoke all on function public.document_upload_session_apply_processing_result(uuid, uuid, uuid, jsonb, jsonb) from public;
revoke all on function public.document_upload_session_apply_processing_result(uuid, uuid, uuid, jsonb, jsonb) from anon, authenticated;
grant execute on function public.document_upload_session_apply_processing_result(uuid, uuid, uuid, jsonb, jsonb) to service_role;

create or replace function public.document_smart_archive_touch_lease(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid,
  p_lock_ms integer default 120000
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_lease is null then
    return false;
  end if;
  update public.document_smart_archive_jobs as j
     set claimed_at = now(),
         next_attempt_at = now() + make_interval(secs => greatest(5, p_lock_ms / 1000)),
         updated_at = now()
   where j.id = p_id
     and j.organization_id = p_organization_id
     and j.lease_token = p_lease
     and j.status = 'claimed';
  return found;
end;
$$;

comment on function public.document_smart_archive_touch_lease(uuid, uuid, uuid, integer) is
  'Smart Archive heartbeat. Succeeds only for the current fencing lease.';

revoke all on function public.document_smart_archive_touch_lease(uuid, uuid, uuid, integer) from public;
revoke all on function public.document_smart_archive_touch_lease(uuid, uuid, uuid, integer) from anon, authenticated;
grant execute on function public.document_smart_archive_touch_lease(uuid, uuid, uuid, integer) to service_role;

create or replace function public.document_smart_archive_apply_projection(
  p_id uuid,
  p_organization_id uuid,
  p_lease uuid,
  p_source_kind text,
  p_record_id uuid,
  p_version_id uuid,
  p_content_text text,
  p_content_status text,
  p_sha text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  held boolean := false;
  version_id uuid;
begin
  if p_lease is null then
    return false;
  end if;
  select true into held
  from public.document_smart_archive_jobs j
  where j.id = p_id
    and j.organization_id = p_organization_id
    and j.lease_token = p_lease
    and j.status = 'claimed'
  for update;
  if held is not true then
    return false;
  end if;
  version_id := coalesce(p_version_id, '00000000-0000-0000-0000-000000000000'::uuid);
  insert into public.document_smart_archive_projection (
    organization_id, source_kind, record_id, version_id,
    content_text, content_status, content_sha256, updated_at
  ) values (
    p_organization_id, p_source_kind, p_record_id, version_id,
    p_content_text, p_content_status, p_sha, now()
  )
  on conflict (organization_id, source_kind, record_id, version_id)
  do update set
    content_text = excluded.content_text,
    content_status = excluded.content_status,
    content_sha256 = excluded.content_sha256,
    updated_at = now();
  return true;
end;
$$;

comment on function public.document_smart_archive_apply_projection(uuid, uuid, uuid, text, uuid, uuid, text, text, text) is
  'Fenced Smart Archive projection write. Stale lease cannot overwrite extract results.';

revoke all on function public.document_smart_archive_apply_projection(uuid, uuid, uuid, text, uuid, uuid, text, text, text) from public;
revoke all on function public.document_smart_archive_apply_projection(uuid, uuid, uuid, text, uuid, uuid, text, text, text) from anon, authenticated;
grant execute on function public.document_smart_archive_apply_projection(uuid, uuid, uuid, text, uuid, uuid, text, text, text) to service_role;
