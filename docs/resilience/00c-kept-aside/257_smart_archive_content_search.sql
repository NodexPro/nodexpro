-- Release 07A — Smart Archive content search and clean-scan re-extract.
-- Compact matching so "Open AI" / "OpenAI" / "openai" hit the same body text.
-- extract_text may be re-queued for scan_status=clean after skipped_unscanned.
-- Does not mark files clean, does not copy binaries, does not edit 252-256.
-- This migration is not applied by the release pipeline.

create or replace function public.smart_archive_compact(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select replace(public.smart_archive_normalize(coalesce(p_text, '')), ' ', '');
$$;

comment on function public.smart_archive_compact(text) is
  'Spaceless Smart Archive needle/haystack for OpenAI vs Open AI matching.';

revoke all on function public.smart_archive_compact(text) from public, anon, authenticated;
grant execute on function public.smart_archive_compact(text) to service_role;

create or replace function public.smart_archive_search(
  p_organization_id uuid,
  p_allowed_client_ids uuid[],
  p_include_clientless boolean,
  p_tokens text[],
  p_digit_tokens text[],
  p_period_keys text[],
  p_years integer[],
  p_client_id uuid,
  p_year integer,
  p_period_key text,
  p_document_type text,
  p_folder_id uuid,
  p_include_previous_versions boolean,
  p_limit integer,
  p_offset integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_offset integer := greatest(0, least(coalesce(p_offset, 0), 10000));
begin
  return (
    with live as (
      select
        'hub'::text as source_kind,
        d.id as record_id,
        v.id as version_id,
        v.is_current,
        d.primary_client_id as client_id,
        v.file_asset_id,
        null::uuid as folder_id,
        null::text as folder_name,
        d.document_type_code as document_type,
        to_char(coalesce(d.document_date, d.issue_date), 'YYYY-MM') as period_key,
        extract(year from coalesce(d.document_date, d.issue_date))::integer as year_value,
        coalesce(nullif(d.title, ''), v.original_file_name) as title,
        c.display_name as client_name,
        c.tax_id,
        coalesce(d.document_date, d.issue_date)::text as document_date,
        v.created_at as uploaded_at,
        v.original_file_name as file_name,
        fa.mime_type,
        fa.scan_status,
        v.version_number,
        case when v.is_current then 'current' else 'previous' end as version_status,
        public.smart_archive_normalize(concat_ws(' ',
          c.display_name, c.legal_name, c.tax_id, regexp_replace(coalesce(c.tax_id, ''), '[^0-9]', '', 'g'),
          d.title, d.document_code, d.document_type_code, d.external_reference, v.original_file_name,
          to_char(coalesce(d.document_date, d.issue_date), 'YYYY'),
          to_char(coalesce(d.document_date, d.issue_date), 'YYYY-MM')
        )) as search_blob,
        coalesce(p.content_text, '') as content_text,
        coalesce(p.content_status, 'none') as content_status
      from public.documents d
      join public.document_versions v
        on v.document_id = d.id
       and v.organization_id = d.organization_id
       and (p_include_previous_versions = true or v.is_current = true)
      join public.file_assets fa
        on fa.id = v.file_asset_id
       and fa.organization_id = d.organization_id
      left join public.clients c
        on c.id = d.primary_client_id
       and c.organization_id = d.organization_id
      left join public.document_smart_archive_projection p
        on p.organization_id = d.organization_id
       and p.source_kind = 'hub'
       and p.record_id = d.id
       and p.version_id = v.id
      where d.organization_id = p_organization_id
        and d.is_archived = false
        and coalesce(fa.scan_status, 'not_configured') not in ('blocked', 'quarantined', 'pending', 'unavailable')
        and (p_client_id is null or d.primary_client_id = p_client_id)
        and (
          p_allowed_client_ids is null
          or d.primary_client_id is null and p_include_clientless = true
          or d.primary_client_id = any (p_allowed_client_ids)
        )

      union all

      select
        'workspace'::text,
        cd.id,
        null::uuid,
        true,
        cd.client_id,
        cd.file_asset_id,
        cd.folder_id,
        coalesce(f.name_he, f.system_key),
        coalesce(cd.filing_kind, cd.evidence_kind, 'workspace'),
        coalesce(cd.reporting_period_key, cd.operational_period_key),
        nullif(substring(coalesce(cd.reporting_period_key, cd.operational_period_key, '') from '^(20\d{2}|19\d{2})'), '')::integer,
        coalesce(cd.display_label_he, fa.file_name),
        c.display_name,
        c.tax_id,
        null::text,
        cd.created_at,
        fa.file_name,
        fa.mime_type,
        fa.scan_status,
        1,
        'current',
        public.smart_archive_normalize(concat_ws(' ',
          c.display_name, c.legal_name, c.tax_id, regexp_replace(coalesce(c.tax_id, ''), '[^0-9]', '', 'g'),
          cd.display_label_he, fa.file_name, f.name_he, f.system_key,
          cd.filing_kind, cd.evidence_kind, cd.reporting_period_key, cd.operational_period_key
        )),
        coalesce(p.content_text, ''),
        coalesce(p.content_status, 'none')
      from public.client_documents cd
      join public.file_assets fa
        on fa.id = cd.file_asset_id
       and fa.organization_id = cd.organization_id
      join public.client_document_folders f
        on f.id = cd.folder_id
       and f.organization_id = cd.organization_id
      join public.clients c
        on c.id = cd.client_id
       and c.organization_id = cd.organization_id
      left join public.document_smart_archive_projection p
        on p.organization_id = cd.organization_id
       and p.source_kind = 'workspace'
       and p.record_id = cd.id
      where cd.organization_id = p_organization_id
        and cd.deleted_at is null
        and coalesce(fa.scan_status, 'not_configured') not in ('blocked', 'quarantined', 'pending', 'unavailable')
        and (p_client_id is null or cd.client_id = p_client_id)
        and (p_allowed_client_ids is null or cd.client_id = any (p_allowed_client_ids))
        and (p_include_previous_versions = true or true)
    ),
    filtered as (
      select live.*,
        (
          case
            when coalesce(array_length(p_digit_tokens, 1), 0) > 0
             and exists (
               select 1
               from unnest(p_digit_tokens) tok
               where regexp_replace(coalesce(live.tax_id, ''), '[^0-9]', '', 'g') like '%' || tok || '%'
             ) then 90
            else 0
          end
          + case
            when coalesce(array_length(p_tokens, 1), 0) > 0
             and public.smart_archive_normalize(coalesce(live.client_name, '')) like '%' || public.smart_archive_normalize(p_tokens[1]) || '%'
            then 80 else 0
          end
          + case
            when coalesce(array_length(p_tokens, 1), 0) > 0
             and public.smart_archive_normalize(coalesce(live.title, '')) like '%' || public.smart_archive_normalize(p_tokens[1]) || '%'
            then 60 else 0
          end
          + case
            when coalesce(array_length(p_period_keys, 1), 0) > 0
             and exists (
               select 1 from unnest(p_period_keys) k
               where public.smart_archive_normalize(coalesce(live.period_key, '')) like '%' || public.smart_archive_normalize(k) || '%'
                  or live.search_blob like '%' || public.smart_archive_normalize(k) || '%'
             ) then 50 else 0
          end
          + case
            when exists (
              select 1 from unnest(coalesce(p_tokens, array[]::text[])) tok
              where length(tok) >= 2 and (
                live.search_blob like '%' || tok || '%'
                or replace(live.search_blob, ' ', '') like '%' || replace(tok, ' ', '') || '%'
                or live.content_text ilike '%' || tok || '%'
                or public.smart_archive_compact(live.content_text) like '%' || public.smart_archive_compact(tok) || '%'
              )
            ) then 15 else 0
          end
          + case
            when exists (
              select 1 from unnest(coalesce(p_tokens, array[]::text[])) tok
              where length(tok) >= 2
                and public.smart_archive_compact(live.content_text) like '%' || public.smart_archive_compact(tok) || '%'
            ) then 25 else 0
          end
        ) as rank_score
      from live
      where (p_year is null or live.year_value = p_year)
        and (p_period_key is null or coalesce(live.period_key, '') = p_period_key)
        and (p_document_type is null or coalesce(live.document_type, '') = p_document_type)
        and (p_folder_id is null or live.folder_id = p_folder_id)
        and (
          coalesce(array_length(p_tokens, 1), 0) = 0
          and coalesce(array_length(p_digit_tokens, 1), 0) = 0
          or exists (
            select 1
            from unnest(coalesce(p_tokens, array[]::text[]) || coalesce(p_digit_tokens, array[]::text[])) tok
            where length(tok) >= 2
              and (
                live.search_blob like '%' || tok || '%'
                or replace(live.search_blob, ' ', '') like '%' || replace(tok, ' ', '') || '%'
                or live.content_text ilike '%' || tok || '%'
                or public.smart_archive_compact(live.content_text) like '%' || public.smart_archive_compact(tok) || '%'
                or regexp_replace(coalesce(live.tax_id, ''), '[^0-9]', '', 'g') like '%' || tok || '%'
              )
          )
        )
    )
    select jsonb_build_object(
      'total', (select count(*)::integer from filtered),
      'items', coalesce((
        select jsonb_agg(to_jsonb(x) order by x.rank_score desc, x.uploaded_at desc)
        from (
          select
            source_kind || ':' || record_id::text || ':' || coalesce(version_id::text, 'current') as result_key,
            source_kind,
            record_id,
            version_id,
            is_current,
            client_id,
            file_asset_id,
            folder_id,
            folder_name,
            document_type,
            period_key,
            year_value,
            title,
            client_name,
            document_date,
            uploaded_at,
            file_name,
            mime_type,
            version_number,
            version_status,
            content_status,
            left(content_text, 240) as content_excerpt,
            rank_score
          from filtered
          order by rank_score desc, uploaded_at desc, record_id
          limit v_limit offset v_offset
        ) x
      ), '[]'::jsonb),
      'suggestions', coalesce((
        select jsonb_agg(to_jsonb(s))
        from (
          select distinct on (title) title as label, 'title'::text as kind
          from filtered
          where title is not null
          order by title, rank_score desc
          limit 8
        ) s
      ), '[]'::jsonb),
      'filters', jsonb_build_object(
        'clients', coalesce((
          select jsonb_agg(jsonb_build_object('id', z.id, 'label', z.label) order by z.label)
          from (
            select distinct client_id as id, client_name as label
            from live
            where client_id is not null and client_name is not null
            order by client_name
            limit 200
          ) z
        ), '[]'::jsonb),
        'years', coalesce((
          select jsonb_agg(y order by y desc)
          from (select distinct year_value as y from live where year_value is not null order by year_value desc limit 30) y
        ), '[]'::jsonb),
        'periods', coalesce((
          select jsonb_agg(p order by p desc)
          from (select distinct period_key as p from live where period_key is not null and period_key <> '' order by period_key desc limit 48) p
        ), '[]'::jsonb),
        'document_types', coalesce((
          select jsonb_agg(t order by t)
          from (select distinct document_type as t from live where document_type is not null and document_type <> '' order by document_type limit 40) t
        ), '[]'::jsonb),
        'folders', coalesce((
          select jsonb_agg(jsonb_build_object('id', f.id, 'label', f.label) order by f.label)
          from (
            select distinct folder_id as id, folder_name as label
            from live
            where folder_id is not null and folder_name is not null
            order by folder_name
            limit 80
          ) f
        ), '[]'::jsonb)
      )
    )
  );
end;
$$;

comment on function public.smart_archive_search(
  uuid, uuid[], boolean, text[], text[], text[], integer[], uuid, integer, text, text, uuid, boolean, integer, integer
) is
  'Office Smart Archive search. ACL is p_allowed_client_ids from Core. Compact content matching. One WITH so live/filtered stay in scope.';

revoke all on function public.smart_archive_search(
  uuid, uuid[], boolean, text[], text[], text[], integer[], uuid, integer, text, text, uuid, boolean, integer, integer
) from public, anon, authenticated;
grant execute on function public.smart_archive_search(
  uuid, uuid[], boolean, text[], text[], text[], integer[], uuid, integer, text, text, uuid, boolean, integer, integer
) to service_role;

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
      and p.content_status in ('extracted', 'pending_ocr', 'failed')
  )
  and not exists (
    select 1
    from public.document_smart_archive_jobs j
    where j.organization_id = src.organization_id
      and j.source_kind = src.source_kind
      and j.record_id = src.record_id
      and j.version_id is not distinct from src.version_id
      and j.job_kind = 'extract_text'
      and j.status in ('queued', 'claimed', 'done')
  )
  limit v_limit
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.smart_archive_enqueue_index_batch(uuid, text, integer) is
  'Queues Smart Archive jobs. extract_text requires scan_status=clean and may retry after skipped_unscanned.';

revoke all on function public.smart_archive_enqueue_index_batch(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.smart_archive_enqueue_index_batch(uuid, text, integer) to service_role;
