-- Smart Archive: recoverable search projection over existing Document Hub + client workspace files.
-- Does not copy binaries, does not create a second archive, and does not change source documents.
-- Not applied by this change.

create extension if not exists pg_trgm;

create or replace function public.smart_archive_normalize(p_text text)
returns text
language sql
immutable
parallel safe
as $$
  select trim(both from regexp_replace(
    lower(
      replace(replace(replace(replace(replace(replace(
        coalesce(p_text, ''),
        '״', ''),
        '׳', ''),
        '"', ''),
        '''', ''),
        '–', ' '),
        '—', ' ')
    ),
    '[\s.,;:!?()\[\]{}|/\\־−-]+',
    ' ',
    'g'
  ));
$$;

comment on function public.smart_archive_normalize(text) is
  'Search-only normalization. Never used to mutate source identifiers or documents.';

create table if not exists public.document_smart_archive_projection (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_kind text not null check (source_kind in ('hub', 'workspace')),
  record_id uuid not null,
  version_id uuid not null default '00000000-0000-0000-0000-000000000000',
  is_current boolean not null default true,
  client_id uuid null references public.clients(id) on delete set null,
  file_asset_id uuid null references public.file_assets(id) on delete set null,
  folder_id uuid null,
  folder_name text null,
  document_type text null,
  period_key text null,
  year_value integer null,
  title text null,
  client_name text null,
  tax_id text null,
  search_blob text not null default '',
  content_text text not null default '',
  content_status text not null default 'none'
    check (content_status in ('none', 'extracted', 'pending_ocr', 'skipped_unscanned', 'failed')),
  content_sha256 text null,
  version_number integer null,
  version_status text null,
  updated_at timestamptz not null default now()
);

alter table public.document_smart_archive_projection
  drop constraint if exists document_smart_archive_projection_unique_key;
alter table public.document_smart_archive_projection
  add constraint document_smart_archive_projection_unique_key
  unique (organization_id, source_kind, record_id, version_id);

create index if not exists document_smart_archive_projection_org_current
  on public.document_smart_archive_projection (organization_id, is_current, client_id);

create index if not exists document_smart_archive_projection_search_trgm
  on public.document_smart_archive_projection using gin (search_blob gin_trgm_ops);

create index if not exists document_smart_archive_projection_content_trgm
  on public.document_smart_archive_projection using gin (content_text gin_trgm_ops);

create index if not exists document_smart_archive_projection_content_fts
  on public.document_smart_archive_projection using gin (to_tsvector('simple', content_text));

alter table public.document_smart_archive_projection enable row level security;

create table if not exists public.document_smart_archive_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_kind text not null check (source_kind in ('hub', 'workspace')),
  record_id uuid not null,
  version_id uuid null,
  file_asset_id uuid null,
  job_kind text not null check (job_kind in ('reproject_metadata', 'extract_text', 'ocr_placeholder')),
  status text not null default 'queued'
    check (status in ('queued', 'claimed', 'done', 'failed', 'skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz null,
  last_error_code text null,
  content_sha256 text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists document_smart_archive_jobs_open_unique
  on public.document_smart_archive_jobs (organization_id, source_kind, record_id, coalesce(version_id, '00000000-0000-0000-0000-000000000000'::uuid), job_kind)
  where status in ('queued', 'claimed');


create index if not exists document_smart_archive_jobs_due
  on public.document_smart_archive_jobs (next_attempt_at, organization_id)
  where status = 'queued';

alter table public.document_smart_archive_jobs enable row level security;

create index if not exists idx_clients_display_name_trgm
  on public.clients using gin (display_name gin_trgm_ops);

create index if not exists idx_clients_tax_id_trgm
  on public.clients using gin (tax_id gin_trgm_ops);

create index if not exists idx_documents_title_trgm
  on public.documents using gin (title gin_trgm_ops);

create index if not exists idx_document_versions_filename_trgm
  on public.document_versions using gin (original_file_name gin_trgm_ops);

create or replace function public.smart_archive_enqueue_job(
  p_organization_id uuid,
  p_source_kind text,
  p_record_id uuid,
  p_version_id uuid,
  p_file_asset_id uuid,
  p_job_kind text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.document_smart_archive_jobs (
    organization_id, source_kind, record_id, version_id, file_asset_id, job_kind, status, next_attempt_at
  )
  values (
    p_organization_id, p_source_kind, p_record_id, p_version_id, p_file_asset_id, p_job_kind, 'queued', now()
  )
  on conflict do nothing;
end;
$$;

revoke all on function public.smart_archive_enqueue_job(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.smart_archive_enqueue_job(uuid, text, uuid, uuid, uuid, text) to service_role;

create or replace function public.document_smart_archive_claim_job(
  p_lock_ms integer default 120000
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
  content_sha256 text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed public.document_smart_archive_jobs%rowtype;
begin
  select j.*
    into claimed
  from public.document_smart_archive_jobs j
  where j.status = 'queued'
    and j.next_attempt_at <= now()
    and j.job_kind in ('reproject_metadata', 'extract_text')
  order by j.next_attempt_at, j.created_at
  for update skip locked
  limit 1;

  if claimed.id is null then
    return;
  end if;

  update public.document_smart_archive_jobs
     set status = 'claimed',
         claimed_at = now(),
         attempts = claimed.attempts + 1,
         next_attempt_at = now() + make_interval(secs => greatest(5, p_lock_ms / 1000)),
         updated_at = now()
   where public.document_smart_archive_jobs.id = claimed.id;

  id := claimed.id;
  organization_id := claimed.organization_id;
  source_kind := claimed.source_kind;
  record_id := claimed.record_id;
  version_id := claimed.version_id;
  file_asset_id := claimed.file_asset_id;
  job_kind := claimed.job_kind;
  attempts := claimed.attempts + 1;
  content_sha256 := claimed.content_sha256;
  return next;
end;
$$;

revoke all on function public.document_smart_archive_claim_job(integer) from public, anon, authenticated;
grant execute on function public.document_smart_archive_claim_job(integer) to service_role;

create or replace function public.smart_archive_reproject_hub(
  p_organization_id uuid,
  p_document_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.document_smart_archive_projection (
    organization_id, source_kind, record_id, version_id, is_current, client_id, file_asset_id,
    folder_id, folder_name, document_type, period_key, year_value, title, client_name, tax_id,
    search_blob, version_number, version_status, updated_at
  )
  select
    d.organization_id,
    'hub',
    d.id,
    coalesce(v.id, '00000000-0000-0000-0000-000000000000'::uuid),
    v.is_current,
    d.primary_client_id,
    v.file_asset_id,
    null,
    null,
    d.document_type_code,
    to_char(coalesce(d.document_date, d.issue_date), 'YYYY-MM'),
    extract(year from coalesce(d.document_date, d.issue_date))::integer,
    coalesce(d.title, v.original_file_name),
    c.display_name,
    c.tax_id,
    public.smart_archive_normalize(concat_ws(' ',
      c.display_name, c.legal_name, c.tax_id, regexp_replace(coalesce(c.tax_id, ''), '[^0-9]', '', 'g'),
      d.title, d.document_code, d.document_type_code, d.external_reference, v.original_file_name,
      to_char(coalesce(d.document_date, d.issue_date), 'YYYY'),
      to_char(coalesce(d.document_date, d.issue_date), 'YYYY-MM')
    )),
    v.version_number,
    case when v.is_current then 'current' else 'previous' end,
    now()
  from public.documents d
  join public.document_versions v
    on v.document_id = d.id
   and v.organization_id = d.organization_id
  left join public.clients c
    on c.id = d.primary_client_id
   and c.organization_id = d.organization_id
  where d.organization_id = p_organization_id
    and d.id = p_document_id
  on conflict (organization_id, source_kind, record_id, version_id)
  do update set
    is_current = excluded.is_current,
    client_id = excluded.client_id,
    file_asset_id = excluded.file_asset_id,
    document_type = excluded.document_type,
    period_key = excluded.period_key,
    year_value = excluded.year_value,
    title = excluded.title,
    client_name = excluded.client_name,
    tax_id = excluded.tax_id,
    search_blob = excluded.search_blob,
    version_number = excluded.version_number,
    version_status = excluded.version_status,
    updated_at = now();
end;
$$;

create or replace function public.smart_archive_reproject_workspace(
  p_organization_id uuid,
  p_client_document_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.document_smart_archive_projection (
    organization_id, source_kind, record_id, version_id, is_current, client_id, file_asset_id,
    folder_id, folder_name, document_type, period_key, year_value, title, client_name, tax_id,
    search_blob, version_number, version_status, updated_at
  )
  select
    cd.organization_id,
    'workspace',
    cd.id,
    '00000000-0000-0000-0000-000000000000'::uuid,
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
    public.smart_archive_normalize(concat_ws(' ',
      c.display_name, c.legal_name, c.tax_id, regexp_replace(coalesce(c.tax_id, ''), '[^0-9]', '', 'g'),
      cd.display_label_he, fa.file_name, f.name_he, f.system_key,
      cd.filing_kind, cd.evidence_kind, cd.reporting_period_key, cd.operational_period_key
    )),
    1,
    'current',
    now()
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
  where cd.organization_id = p_organization_id
    and cd.id = p_client_document_id
    and cd.deleted_at is null
  on conflict (organization_id, source_kind, record_id, version_id)
  do update set
    client_id = excluded.client_id,
    file_asset_id = excluded.file_asset_id,
    folder_id = excluded.folder_id,
    folder_name = excluded.folder_name,
    document_type = excluded.document_type,
    period_key = excluded.period_key,
    year_value = excluded.year_value,
    title = excluded.title,
    client_name = excluded.client_name,
    tax_id = excluded.tax_id,
    search_blob = excluded.search_blob,
    updated_at = now();
end;
$$;

revoke all on function public.smart_archive_reproject_hub(uuid, uuid) from public, anon, authenticated;
grant execute on function public.smart_archive_reproject_hub(uuid, uuid) to service_role;
revoke all on function public.smart_archive_reproject_workspace(uuid, uuid) from public, anon, authenticated;
grant execute on function public.smart_archive_reproject_workspace(uuid, uuid) to service_role;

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
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_suggestions jsonb := '[]'::jsonb;
  v_filters jsonb;
begin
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
            where length(tok) >= 2 and (live.search_blob like '%' || tok || '%' or live.content_text ilike '%' || tok || '%')
          ) then 15 else 0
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
              or live.content_text ilike '%' || tok || '%'
              or regexp_replace(coalesce(live.tax_id, ''), '[^0-9]', '', 'g') like '%' || tok || '%'
            )
        )
      )
  )
  select count(*) into v_total from filtered;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.rank_score desc, x.uploaded_at desc), '[]'::jsonb)
    into v_items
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
  ) x;

  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
    into v_suggestions
  from (
    select distinct on (title) title as label, 'title'::text as kind
    from filtered
    where title is not null
    order by title, rank_score desc
    limit 8
  ) s;

  select jsonb_build_object(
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
  ) into v_filters;

  return jsonb_build_object(
    'total', v_total,
    'items', coalesce(v_items, '[]'::jsonb),
    'suggestions', coalesce(v_suggestions, '[]'::jsonb),
    'filters', coalesce(v_filters, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.smart_archive_search(
  uuid, uuid[], boolean, text[], text[], text[], integer[], uuid, integer, text, text, uuid, boolean, integer, integer
) from public, anon, authenticated;
grant execute on function public.smart_archive_search(
  uuid, uuid[], boolean, text[], text[], text[], integer[], uuid, integer, text, text, uuid, boolean, integer, integer
) to service_role;

create or replace function public.smart_archive_enqueue_backfill_batch(
  p_organization_id uuid,
  p_limit integer default 200
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  insert into public.document_smart_archive_jobs (organization_id, source_kind, record_id, version_id, file_asset_id, job_kind)
  select d.organization_id, 'hub', d.id, v.id, v.file_asset_id, 'extract_text'
  from public.documents d
  join public.document_versions v
    on v.document_id = d.id
   and v.organization_id = d.organization_id
  where d.organization_id = p_organization_id
    and not exists (
      select 1
      from public.document_smart_archive_projection p
      where p.organization_id = d.organization_id
        and p.source_kind = 'hub'
        and p.record_id = d.id
        and p.version_id = v.id
        and p.content_status in ('extracted', 'pending_ocr', 'failed', 'skipped_unscanned')
    )
    and not exists (
      select 1
      from public.document_smart_archive_jobs j
      where j.organization_id = d.organization_id
        and j.source_kind = 'hub'
        and j.record_id = d.id
        and j.version_id is not distinct from v.id
        and j.job_kind = 'extract_text'
        and j.status in ('queued', 'claimed', 'done', 'skipped')
    )
  limit greatest(1, least(coalesce(p_limit, 200), 500))
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.smart_archive_enqueue_backfill_batch(uuid, integer) from public, anon, authenticated;
grant execute on function public.smart_archive_enqueue_backfill_batch(uuid, integer) to service_role;
