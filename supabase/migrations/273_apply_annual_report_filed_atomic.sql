-- PERF-08: one plpgsql transaction for annual שודר stamps.
-- Persistence only. Command validation, year-guard, uploads, and file-link
-- upserts stay in the API. Mapping / work_item creation is not this RPC.
-- Additive. No backfill. Do not apply until owner review.
--
-- Does NOT reuse migration 264. That RPC owns document-row OCC + Work Engine
-- persist for the annual tab, not filing stamps.
--
-- Tenant isolation / RLS / RBAC:
--   Writes: named command via security-definer RPC, EXECUTE service_role only,
--   after client-operations edit + assertCanAccessClientFromContext.
--   RPC requires active organization membership and clients.organization_id match.
--   Optional file_asset_id is verified against file_assets.organization_id AND
--   this client via existing document/link model (annual storage prefix,
--   client_annual_document_rows, client_annual_submission_rows,
--   client_annual_submission_files, client_documents). No new storage model.
--
-- Atomicity:
--   SELECT FOR UPDATE on the client, then the matching annual_report submission
--   (if any), then insert or update submission (submitted_on, status,
--   file_asset_id, filed_in_operational_period_key), then complete the year
--   instance. Missing year instance is created completed (existing upsert
--   create-if-absent). ROW_COUNT is checked. Any exception rolls the whole
--   command back. No historical delete.

create or replace function public.apply_annual_report_filed_atomic(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_client_id uuid,
  p_tax_year integer,
  p_submitted_on date,
  p_operational_period_key text,
  p_file_asset_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
  v_file uuid;
  v_existing_id uuid;
  v_submission_id uuid;
  v_created boolean := false;
  v_n int;
begin
  if p_organization_id is null or p_actor_user_id is null or p_client_id is null then
    raise exception 'organization_id, actor_user_id and client_id required' using errcode = '22023';
  end if;

  if p_tax_year is null or p_tax_year < 1990 or p_tax_year > 2200 then
    raise exception 'tax_year invalid' using errcode = '22023';
  end if;

  if p_submitted_on is null then
    raise exception 'submitted_on required' using errcode = '22023';
  end if;

  v_period := nullif(trim(both from coalesce(p_operational_period_key, '')), '');
  if v_period is null or v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'operational_period_key must be YYYY-MM' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = p_actor_user_id
      and m.status = 'active'
  ) then
    raise exception 'user is not an active member of organization' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.clients c
    where c.id = p_client_id
      and c.organization_id = p_organization_id
      and coalesce(c.is_archived, false) = false
    for update
  ) then
    raise exception 'ANNUAL_FILING_TENANT_MISMATCH' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_organization_id::text || ':' || p_client_id::text || ':annual_filed:' || p_tax_year::text, 0)
  );

  v_file := p_file_asset_id;
  if v_file is not null then
    if not exists (
      select 1
      from public.file_assets f
      where f.id = v_file
        and f.organization_id = p_organization_id
        and (
          f.storage_key like (p_organization_id::text || '/annual-report/' || p_client_id::text || '/%')
          or exists (
            select 1
            from public.client_annual_document_rows r
            where r.file_asset_id = f.id
              and r.organization_id = p_organization_id
              and r.client_id = p_client_id
          )
          or exists (
            select 1
            from public.client_annual_submission_rows s
            where s.file_asset_id = f.id
              and s.organization_id = p_organization_id
              and s.client_id = p_client_id
          )
          or exists (
            select 1
            from public.client_annual_submission_files sf
            where sf.file_asset_id = f.id
              and sf.organization_id = p_organization_id
              and sf.client_id = p_client_id
          )
          or exists (
            select 1
            from public.client_documents d
            where d.file_asset_id = f.id
              and d.organization_id = p_organization_id
              and d.client_id = p_client_id
          )
        )
    ) then
      raise exception 'file_asset not for client' using errcode = '42501';
    end if;
  end if;

  select s.id
    into v_existing_id
  from public.client_annual_submission_rows s
  where s.organization_id = p_organization_id
    and s.client_id = p_client_id
    and s.tab_scope = 'annual_report'
    and s.tax_year = p_tax_year
  order by s.created_at asc
  limit 1
  for update;

  if v_existing_id is not null then
    update public.client_annual_submission_rows
       set submitted_on = p_submitted_on,
           status = 'submitted',
           file_asset_id = coalesce(v_file, file_asset_id),
           filed_in_operational_period_key = v_period
     where id = v_existing_id
       and organization_id = p_organization_id
       and client_id = p_client_id
       and tab_scope = 'annual_report';
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'update annual submission failed' using errcode = 'P0001';
    end if;
    v_submission_id := v_existing_id;
  else
    insert into public.client_annual_submission_rows (
      organization_id,
      client_id,
      tab_scope,
      tax_year,
      submitted_on,
      status,
      sort_order,
      file_asset_id,
      filed_in_operational_period_key
    ) values (
      p_organization_id,
      p_client_id,
      'annual_report',
      p_tax_year,
      p_submitted_on,
      'submitted',
      0,
      v_file,
      v_period
    )
    returning id into v_submission_id;
    if v_submission_id is null then
      raise exception 'insert annual submission failed' using errcode = 'P0001';
    end if;
    v_created := true;
  end if;

  update public.client_annual_report_year_instances
     set status = 'completed',
         updated_at = now(),
         updated_by = p_actor_user_id
   where organization_id = p_organization_id
     and client_id = p_client_id
     and tax_year = p_tax_year;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    insert into public.client_annual_report_year_instances (
      organization_id,
      client_id,
      tax_year,
      operational_target_date,
      status,
      created_by,
      updated_by
    ) values (
      p_organization_id,
      p_client_id,
      p_tax_year,
      null,
      'completed',
      p_actor_user_id,
      p_actor_user_id
    );
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'annual year instance missing' using errcode = 'P0001';
    end if;
  elsif v_n <> 1 then
    raise exception 'update annual year instance failed' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'submission_id', v_submission_id,
    'created', v_created,
    'tax_year', p_tax_year,
    'submitted_on', p_submitted_on
  );
end;
$$;

comment on function public.apply_annual_report_filed_atomic(uuid, uuid, uuid, integer, date, text, uuid) is
  'PERF-08. Atomic annual report filed stamps. service_role named-command only. Do not apply until owner review.';

revoke all on function public.apply_annual_report_filed_atomic(uuid, uuid, uuid, integer, date, text, uuid) from public;
revoke all on function public.apply_annual_report_filed_atomic(uuid, uuid, uuid, integer, date, text, uuid) from anon, authenticated;
grant execute on function public.apply_annual_report_filed_atomic(uuid, uuid, uuid, integer, date, text, uuid) to service_role;
