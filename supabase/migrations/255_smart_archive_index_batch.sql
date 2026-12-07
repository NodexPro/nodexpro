-- Release 07+07A — named index batch for existing archive.
-- reproject_metadata does not read binaries and does not require antivirus.
-- extract_text is queued only for file_assets.scan_status = 'clean'.
-- Does not enqueue ocr_placeholder. Does not edit 252-254.
-- This migration is not applied by the release pipeline.

create or replace function public.smart_archive_enqueue_index_batch(
  p_organization_id uuid,
  p_job_kind text,
  p_limit integer default 200
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text := lower(btrim(coalesce(p_job_kind, '')));
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_count integer := 0;
begin
  if p_organization_id is null then
    raise exception 'SMART_ARCHIVE_INDEX_ORG';
  end if;
  if v_kind not in ('reproject_metadata', 'extract_text') then
    raise exception 'SMART_ARCHIVE_INDEX_KIND';
  end if;

  if v_kind = 'reproject_metadata' then
    insert into public.document_smart_archive_jobs (
      organization_id, source_kind, record_id, version_id, file_asset_id, job_kind
    )
    select src.organization_id, src.source_kind, src.record_id, src.version_id, src.file_asset_id, 'reproject_metadata'
    from (
      select d.organization_id, 'hub'::text as source_kind, d.id as record_id, null::uuid as version_id, null::uuid as file_asset_id
      from public.documents d
      where d.organization_id = p_organization_id
        and d.is_archived = false
      union all
      select c.organization_id, 'workspace'::text, c.id, null::uuid, null::uuid
      from public.client_documents c
      where c.organization_id = p_organization_id
        and c.deleted_at is null
    ) src
    where not exists (
      select 1
      from public.document_smart_archive_jobs j
      where j.organization_id = src.organization_id
        and j.source_kind = src.source_kind
        and j.record_id = src.record_id
        and j.job_kind = 'reproject_metadata'
        and j.status in ('queued', 'claimed', 'done')
    )
    limit v_limit
    on conflict do nothing;
    get diagnostics v_count = row_count;
    return v_count;
  end if;

  insert into public.document_smart_archive_jobs (
    organization_id, source_kind, record_id, version_id, file_asset_id, job_kind
  )
  select src.organization_id, src.source_kind, src.record_id, src.version_id, src.file_asset_id, 'extract_text'
  from (
    select d.organization_id, 'hub'::text as source_kind, d.id as record_id, v.id as version_id, v.file_asset_id
    from public.documents d
    join public.document_versions v
      on v.document_id = d.id
     and v.organization_id = d.organization_id
    join public.file_assets fa
      on fa.id = v.file_asset_id
     and fa.organization_id = d.organization_id
    where d.organization_id = p_organization_id
      and fa.scan_status = 'clean'
      and fa.archived_at is null
    union all
    select c.organization_id, 'workspace'::text, c.id, null::uuid, c.file_asset_id
    from public.client_documents c
    join public.file_assets fa
      on fa.id = c.file_asset_id
     and fa.organization_id = c.organization_id
    where c.organization_id = p_organization_id
      and c.deleted_at is null
      and fa.scan_status = 'clean'
      and fa.archived_at is null
  ) src
  where not exists (
    select 1
    from public.document_smart_archive_projection p
    where p.organization_id = src.organization_id
      and p.source_kind = src.source_kind
      and p.record_id = src.record_id
      and p.version_id = coalesce(src.version_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and p.content_status in ('extracted', 'pending_ocr', 'failed', 'skipped_unscanned')
  )
  and not exists (
    select 1
    from public.document_smart_archive_jobs j
    where j.organization_id = src.organization_id
      and j.source_kind = src.source_kind
      and j.record_id = src.record_id
      and j.version_id is not distinct from src.version_id
      and j.job_kind = 'extract_text'
      and j.status in ('queued', 'claimed', 'done', 'skipped')
  )
  limit v_limit
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.smart_archive_enqueue_index_batch(uuid, text, integer) is
  'Queues Smart Archive jobs for one organization. extract_text requires scan_status=clean. reproject_metadata does not read binaries.';

revoke all on function public.smart_archive_enqueue_index_batch(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.smart_archive_enqueue_index_batch(uuid, text, integer) to service_role;
