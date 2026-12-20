-- Secure client document intake: independent scan queue, report-context quota,
-- indexed unread count. Additive. Does not change reporting, PDF, DocFlow, WhatsApp,
-- /mail compose, Backup Engine, or Accounting Base.
-- Do not apply automatically to production.

alter table public.client_secure_document_intake_uploads
  add column if not exists processing_attempts integer not null default 0,
  add column if not exists processing_locked_at timestamptz,
  add column if not exists processing_lease_token uuid,
  add column if not exists claimed_mime text;

create index if not exists idx_client_secure_intake_uploads_scan_due
  on public.client_secure_document_intake_uploads (organization_id, created_at)
  where status = 'scanning';

create index if not exists idx_client_received_files_unread
  on public.client_secure_document_received_files (organization_id, folder_id, received_at, id);

comment on table public.client_secure_document_intakes is
  'One intake row per report context (org, client, annual year or capital instance). accepted_bytes+reserved_bytes is the 100MB report-context quota across all links and sessions.';

create or replace function public.client_secure_intake_mark_scanning(
  p_organization_id uuid,
  p_upload_id uuid,
  p_claimed_mime text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.client_secure_document_intake_uploads%rowtype;
  v_intake public.client_secure_document_intakes%rowtype;
  v_session public.client_secure_document_intake_sessions%rowtype;
  v_link public.client_secure_document_intake_links%rowtype;
begin
  select * into v_upload
  from public.client_secure_document_intake_uploads
  where id = p_upload_id and organization_id = p_organization_id
  for update;
  if not found then
    return false;
  end if;
  if v_upload.status = 'scanning' then
    return true;
  end if;
  if v_upload.status <> 'pending_upload' then
    return false;
  end if;

  select * into v_intake
  from public.client_secure_document_intakes
  where id = v_upload.intake_id and organization_id = p_organization_id
  for update;
  if not found or v_intake.status <> 'open' then
    raise exception 'intake_closed';
  end if;

  select * into v_session
  from public.client_secure_document_intake_sessions
  where id = v_upload.session_id and organization_id = p_organization_id
  for update;
  if not found or v_session.status <> 'active' or v_session.expires_at <= now() then
    raise exception 'intake_session_invalid';
  end if;

  select * into v_link
  from public.client_secure_document_intake_links
  where id = v_session.link_id and organization_id = p_organization_id;
  if not found or v_link.status <> 'active' then
    raise exception 'intake_link_revoked';
  end if;

  update public.client_secure_document_intake_uploads
  set status = 'scanning',
      claimed_mime = nullif(p_claimed_mime, ''),
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  where id = v_upload.id
    and organization_id = p_organization_id
    and status = 'pending_upload';

  return found;
end;
$$;

create or replace function public.client_secure_intake_claim_next_scan(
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
  claimed public.client_secure_document_intake_uploads%rowtype;
  lock_cutoff timestamptz := now() - make_interval(secs => greatest(p_lock_ms, 0) / 1000.0);
  new_lease uuid := gen_random_uuid();
begin
  update public.client_secure_document_intakes i
  set reserved_bytes = greatest(i.reserved_bytes - s.released, 0),
      updated_at = now()
  from (
    select organization_id, intake_id, coalesce(sum(reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads
    where status = 'scanning'
      and processing_attempts >= p_max_attempts
      and (processing_locked_at is null or processing_locked_at <= lock_cutoff)
    group by organization_id, intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  where status = 'scanning'
    and processing_attempts >= p_max_attempts
    and (processing_locked_at is null or processing_locked_at <= lock_cutoff);

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
  order by u.created_at
  for update skip locked
  limit 1;

  if claimed.id is null then
    return null;
  end if;

  update public.client_secure_document_intake_uploads
  set processing_locked_at = now(),
      processing_attempts = processing_attempts + 1,
      processing_lease_token = new_lease,
      updated_at = now()
  where id = claimed.id;

  return jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'intake_id', claimed.intake_id,
    'session_id', claimed.session_id,
    'storage_bucket', claimed.storage_bucket,
    'storage_key', claimed.storage_key,
    'file_name', claimed.file_name,
    'declared_bytes', claimed.declared_bytes,
    'claimed_mime', claimed.claimed_mime,
    'comment_text', claimed.comment_text,
    'status', 'scanning',
    'processing_attempts', claimed.processing_attempts + 1,
    'processing_lease_token', new_lease
  );
end;
$$;

create or replace function public.client_secure_intake_touch_scan_lease(
  p_organization_id uuid,
  p_upload_id uuid,
  p_lease uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.client_secure_document_intake_uploads
  set processing_locked_at = now(),
      updated_at = now()
  where id = p_upload_id
    and organization_id = p_organization_id
    and processing_lease_token = p_lease
    and status = 'scanning';
  return found;
end;
$$;

create or replace function public.client_secure_intake_unread_count(
  p_organization_id uuid,
  p_folder_id uuid,
  p_user_id uuid
)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count bigint := 0;
  v_cursor_at timestamptz;
  v_cursor_id uuid;
begin
  select last_seen_received_at, last_seen_id
    into v_cursor_at, v_cursor_id
  from public.client_secure_document_read_cursors
  where organization_id = p_organization_id
    and folder_id = p_folder_id
    and user_id = p_user_id;

  if v_cursor_at is null or v_cursor_id is null then
    select count(*) into v_count
    from public.client_secure_document_received_files
    where organization_id = p_organization_id
      and folder_id = p_folder_id;
  else
    select count(*) into v_count
    from public.client_secure_document_received_files
    where organization_id = p_organization_id
      and folder_id = p_folder_id
      and (
        received_at > v_cursor_at
        or (received_at = v_cursor_at and id > v_cursor_id)
      );
  end if;
  return coalesce(v_count, 0);
end;
$$;

create or replace function public.client_secure_intake_finalize_upload(
  p_organization_id uuid,
  p_upload_id uuid,
  p_content_sha256 text,
  p_file_asset_id uuid,
  p_byte_size bigint,
  p_original_name text,
  p_duplicate boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.client_secure_document_intake_uploads%rowtype;
  v_intake public.client_secure_document_intakes%rowtype;
  v_folder_id uuid;
  v_file_id uuid;
  v_created boolean := false;
begin
  select * into v_upload
  from public.client_secure_document_intake_uploads
  where id = p_upload_id and organization_id = p_organization_id
  for update;
  if not found or v_upload.status not in ('pending_upload', 'scanning') then
    if found and v_upload.status in ('accepted', 'duplicate') then
      return jsonb_build_object(
        'ok', true,
        'duplicate', v_upload.status = 'duplicate',
        'received_file_id', v_upload.file_asset_id,
        'idempotent', true
      );
    end if;
    raise exception 'intake_upload_not_pending';
  end if;

  select * into v_intake
  from public.client_secure_document_intakes
  where id = v_upload.intake_id and organization_id = p_organization_id
  for update;
  if not found then
    raise exception 'intake_not_found';
  end if;
  if v_intake.status <> 'open' then
    raise exception 'intake_closed';
  end if;
  if not p_duplicate and (v_intake.accepted_bytes + p_byte_size) > 104857600 then
    raise exception 'intake_link_byte_limit';
  end if;

  update public.client_secure_document_intakes
  set reserved_bytes = greatest(reserved_bytes - v_upload.reserved_bytes, 0),
      accepted_bytes = accepted_bytes + case when p_duplicate then 0 else p_byte_size end,
      updated_at = now()
  where id = v_intake.id;

  if p_duplicate then
    update public.client_secure_document_intake_uploads
    set status = 'duplicate',
        content_sha256 = p_content_sha256,
        reserved_bytes = 0,
        processing_locked_at = null,
        processing_lease_token = null,
        updated_at = now()
    where id = v_upload.id;
    return jsonb_build_object('ok', true, 'duplicate', true, 'received_file_id', null);
  end if;

  insert into public.client_secure_document_received_folders (
    organization_id, client_id, tab_scope, tax_year, capital_instance_id, system_key
  ) values (
    v_intake.organization_id,
    v_intake.client_id,
    v_intake.tab_scope,
    v_intake.tax_year,
    v_intake.capital_instance_id,
    'client_received_from_client'
  )
  on conflict do nothing;

  select id into v_folder_id
  from public.client_secure_document_received_folders
  where organization_id = v_intake.organization_id
    and client_id = v_intake.client_id
    and tab_scope = v_intake.tab_scope
    and coalesce(tax_year, -1) = coalesce(v_intake.tax_year, -1)
    and coalesce(capital_instance_id, '00000000-0000-0000-0000-000000000000'::uuid)
      = coalesce(v_intake.capital_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);

  insert into public.client_secure_document_received_files (
    folder_id, organization_id, client_id, file_asset_id, content_sha256, original_name, byte_size, comment_text
  ) values (
    v_folder_id,
    v_intake.organization_id,
    v_intake.client_id,
    p_file_asset_id,
    p_content_sha256,
    left(coalesce(p_original_name, 'document'), 180),
    p_byte_size,
    v_upload.comment_text
  )
  on conflict (folder_id, content_sha256) do nothing
  returning id into v_file_id;

  if v_file_id is null then
    select id into v_file_id
    from public.client_secure_document_received_files
    where folder_id = v_folder_id and content_sha256 = p_content_sha256;
    update public.client_secure_document_intakes
    set accepted_bytes = greatest(accepted_bytes - p_byte_size, 0),
        updated_at = now()
    where id = v_intake.id;
    update public.client_secure_document_intake_uploads
    set status = 'duplicate',
        content_sha256 = p_content_sha256,
        reserved_bytes = 0,
        processing_locked_at = null,
        processing_lease_token = null,
        updated_at = now()
    where id = v_upload.id;
    return jsonb_build_object('ok', true, 'duplicate', true, 'received_file_id', v_file_id, 'folder_id', v_folder_id);
  end if;

  v_created := true;
  update public.client_secure_document_intake_uploads
  set status = 'accepted',
      content_sha256 = p_content_sha256,
      file_asset_id = p_file_asset_id,
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  where id = v_upload.id;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'created', v_created,
    'received_file_id', v_file_id,
    'folder_id', v_folder_id
  );
end;
$$;

revoke all on function public.client_secure_intake_mark_scanning(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) from public, anon, authenticated;
revoke all on function public.client_secure_intake_touch_scan_lease(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_secure_intake_unread_count(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) from public, anon, authenticated;

grant execute on function public.client_secure_intake_mark_scanning(uuid, uuid, text) to service_role;
grant execute on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) to service_role;
grant execute on function public.client_secure_intake_touch_scan_lease(uuid, uuid, uuid) to service_role;
grant execute on function public.client_secure_intake_unread_count(uuid, uuid, uuid) to service_role;
grant execute on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) to service_role;
