-- Platform-wide content-review intake (owner: antivirus off until ClamAV).
-- Idempotent with 302: source_batch_id, registry unread, live claim excludes fixture only.
-- Content-review claim: null organization_id = every non-fixture office. Never fixture org.
-- Does not drop 300/301 tables, flags, or data. Does not write a clean antivirus verdict.
-- Additive. Do not apply automatically.

alter table public.client_secure_document_received_files
  add column if not exists source_batch_id uuid null;

create index if not exists idx_client_received_files_source_batch
  on public.client_secure_document_received_files (organization_id, client_id, source_batch_id);

comment on column public.client_secure_document_received_files.source_batch_id is
  'Upload batch that produced this accepted file. Used for unread submission counters. Null on rows finalized before migration 302.';

-- Live ClamAV claim: real offices only. Does not exclude content-review clients.
-- Isolated fixture org stays on the fixture claim.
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
    select u.organization_id, u.intake_id, coalesce(sum(u.reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads u
    inner join public.client_secure_document_intakes ix
      on ix.id = u.intake_id and ix.organization_id = u.organization_id
    inner join public.organizations ox
      on ox.id = ix.organization_id and ox.owner_intake_fixture = false
    where u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and ix.owner_fixture = false
    group by u.organization_id, u.intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads u
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  from public.client_secure_document_intakes i
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and i.owner_fixture = false;

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and i.owner_fixture = false
  order by u.created_at
  for update of u skip locked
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

-- Synthetic SHA-256 allowlist: isolated fixture organization only.
create or replace function public.client_secure_intake_claim_next_fixture_scan(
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
    select u.organization_id, u.intake_id, coalesce(sum(u.reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads u
    inner join public.client_secure_document_intakes ix
      on ix.id = u.intake_id and ix.organization_id = u.organization_id
    inner join public.organizations ox
      on ox.id = ix.organization_id and ox.owner_intake_fixture = true
    where u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and ix.owner_fixture = true
    group by u.organization_id, u.intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads u
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  from public.client_secure_document_intakes i
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = true
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and i.owner_fixture = true;

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = true
  where u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and i.owner_fixture = true
  order by u.created_at
  for update of u skip locked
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

-- Content-review claim: all real offices when p_organization_id is null. Never fixture org.
create or replace function public.client_secure_intake_claim_next_content_review_scan(
  p_lock_ms integer,
  p_max_attempts integer,
  p_organization_id uuid,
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
  org_fixture boolean;
begin
  if p_organization_id is not null then
    select owner_intake_fixture into org_fixture
    from public.organizations
    where id = p_organization_id;
    if coalesce(org_fixture, true) then
      return null;
    end if;
  end if;

  update public.client_secure_document_intakes i
  set reserved_bytes = greatest(i.reserved_bytes - s.released, 0),
      updated_at = now()
  from (
    select u.organization_id, u.intake_id, coalesce(sum(u.reserved_bytes), 0) as released
    from public.client_secure_document_intake_uploads u
    inner join public.client_secure_document_intakes ix
      on ix.id = u.intake_id and ix.organization_id = u.organization_id
    inner join public.organizations ox
      on ox.id = ix.organization_id and ox.owner_intake_fixture = false
    where (p_organization_id is null or u.organization_id = p_organization_id)
      and u.status = 'scanning'
      and u.processing_attempts >= p_max_attempts
      and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
      and ix.owner_fixture = false
    group by u.organization_id, u.intake_id
  ) s
  where i.id = s.intake_id
    and i.organization_id = s.organization_id;

  update public.client_secure_document_intake_uploads u
  set status = 'rejected',
      reserved_bytes = 0,
      processing_locked_at = null,
      processing_lease_token = null,
      updated_at = now()
  from public.client_secure_document_intakes i
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  where u.intake_id = i.id
    and u.organization_id = i.organization_id
    and (p_organization_id is null or u.organization_id = p_organization_id)
    and u.status = 'scanning'
    and u.processing_attempts >= p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and i.owner_fixture = false;

  select u.*
    into claimed
  from public.client_secure_document_intake_uploads u
  inner join public.client_secure_document_intakes i
    on i.id = u.intake_id and i.organization_id = u.organization_id
  inner join public.organizations o
    on o.id = i.organization_id and o.owner_intake_fixture = false
  where (p_organization_id is null or u.organization_id = p_organization_id)
    and u.status = 'scanning'
    and u.processing_attempts < p_max_attempts
    and (u.processing_locked_at is null or u.processing_locked_at <= lock_cutoff)
    and not (u.organization_id = any(coalesce(p_exclude_orgs, '{}'::uuid[])))
    and i.owner_fixture = false
  order by u.created_at
  for update of u skip locked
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
    folder_id, organization_id, client_id, file_asset_id, content_sha256, original_name, byte_size, comment_text, source_batch_id
  ) values (
    v_folder_id,
    v_intake.organization_id,
    v_intake.client_id,
    p_file_asset_id,
    p_content_sha256,
    left(coalesce(p_original_name, 'document'), 180),
    p_byte_size,
    v_upload.comment_text,
    v_upload.batch_id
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

create or replace function public.client_secure_intake_registry_unread(
  p_organization_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce((
    select jsonb_object_agg(s.client_id::text, s.unread_batches)
    from (
      select
        rf.client_id,
        count(distinct coalesce(rf.source_batch_id, rf.id))::int as unread_batches
      from public.client_secure_document_received_files rf
      left join public.client_secure_document_read_cursors c
        on c.organization_id = rf.organization_id
        and c.folder_id = rf.folder_id
        and c.user_id = p_user_id
      where rf.organization_id = p_organization_id
        and (
          c.last_seen_received_at is null
          or c.last_seen_id is null
          or rf.received_at > c.last_seen_received_at
          or (rf.received_at = c.last_seen_received_at and rf.id > c.last_seen_id)
        )
      group by rf.client_id
    ) s
  ), '{}'::jsonb);
end;
$$;

revoke all on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) from public, anon, authenticated;
revoke all on function public.client_secure_intake_claim_next_fixture_scan(integer, integer, uuid[]) from public, anon, authenticated;
revoke all on function public.client_secure_intake_claim_next_content_review_scan(integer, integer, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) from public, anon, authenticated;
revoke all on function public.client_secure_intake_registry_unread(uuid, uuid) from public, anon, authenticated;

grant execute on function public.client_secure_intake_claim_next_scan(integer, integer, uuid[]) to service_role;
grant execute on function public.client_secure_intake_claim_next_fixture_scan(integer, integer, uuid[]) to service_role;
grant execute on function public.client_secure_intake_claim_next_content_review_scan(integer, integer, uuid, uuid[]) to service_role;
grant execute on function public.client_secure_intake_finalize_upload(uuid, uuid, text, uuid, bigint, text, boolean) to service_role;
grant execute on function public.client_secure_intake_registry_unread(uuid, uuid) to service_role;
