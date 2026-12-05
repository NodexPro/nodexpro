-- Client Operations printable reports: scoped bags, date revisions, filing-month provenance.
-- Does not change migrations 244–249.
-- Does not compute due/overdue meaning, missing-document meaning, or sheet kind.
-- TypeScript still owns include/exclude, covering-date resolution, checklist merge, sorting,
-- work-year membership, and localized presentation.
-- p_client_ids null = TypeScript already authorized the org-wide client set.
-- Empty p_client_ids = fail-closed empty bags.
-- p_report_type limits unused bags (annual_to_handle | capital_to_handle | submitted).
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.

alter table public.client_annual_submission_rows
  add column if not exists filed_in_operational_period_key text;

comment on column public.client_annual_submission_rows.filed_in_operational_period_key is
  'Operational month tab (YYYY-MM) in which the user marked this filing. Provenance of the filing command, not submitted_on/created_at.';

-- Restore filing month only from audit payload operational_period_key (unambiguous).
-- Annual filing events store entity_id = submission id.
update public.client_annual_submission_rows s
set filed_in_operational_period_key = a.period
from (
  select distinct on (a.entity_id)
    a.entity_id,
    btrim(a.payload_json ->> 'operational_period_key') as period
  from public.audit_log a
  where a.action = 'client_operations.annual_report.filed'
    and nullif(btrim(a.payload_json ->> 'operational_period_key'), '') is not null
  order by a.entity_id, a.created_at desc
) a
where s.id::text = a.entity_id
  and s.filed_in_operational_period_key is null
  and a.period ~ '^\d{4}-(0[1-9]|1[0-2])$';

-- Capital filing events store entity_id = instance id and payload.submission_id.
update public.client_annual_submission_rows s
set filed_in_operational_period_key = a.period
from (
  select distinct on (sid)
    sid,
    period
  from (
    select
      nullif(btrim(a.payload_json ->> 'submission_id'), '') as sid,
      btrim(a.payload_json ->> 'operational_period_key') as period,
      a.created_at
    from public.audit_log a
    where a.action = 'client_operations.capital_declaration.filed'
      and nullif(btrim(a.payload_json ->> 'operational_period_key'), '') is not null
      and nullif(btrim(a.payload_json ->> 'submission_id'), '') is not null
  ) raw
  order by sid, created_at desc
) a
where s.id::text = a.sid
  and s.filed_in_operational_period_key is null
  and a.period ~ '^\d{4}-(0[1-9]|1[0-2])$';

update public.client_annual_submission_rows s
set filed_in_operational_period_key = a.period
from (
  select distinct on (a.entity_id)
    a.entity_id,
    btrim(a.payload_json ->> 'operational_period_key') as period
  from public.audit_log a
  where a.action = 'client_operations.capital_declaration.filed'
    and nullif(btrim(a.payload_json ->> 'operational_period_key'), '') is not null
  order by a.entity_id, a.created_at desc
) a
where s.tab_scope = 'capital_declaration'
  and s.capital_declaration_instance_id is not null
  and s.capital_declaration_instance_id::text = a.entity_id
  and s.filed_in_operational_period_key is null
  and a.period ~ '^\d{4}-(0[1-9]|1[0-2])$';

drop function if exists public.client_operations_printable_report_facts(uuid, uuid[]);

create or replace function public.client_operations_printable_report_facts(
  p_organization_id uuid,
  p_client_ids uuid[],
  p_report_type text default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'organization_name', (
      select o.name
      from public.organizations o
      where o.id = p_organization_id
    ),
    'work_start_period_key', (
      select o.client_operations_work_start_period_key
      from public.organizations o
      where o.id = p_organization_id
    ),
    'known_period_keys', coalesce((
      select jsonb_agg(k.operational_period_key order by k.operational_period_key)
      from public.list_client_operations_known_period_keys(p_organization_id) k
    ), '[]'::jsonb),
    'clients', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'display_name', c.display_name,
          'tax_id', c.tax_id
        ) order by c.display_name, c.id)
        from public.clients c
        where c.organization_id = p_organization_id
          and c.is_archived = false
          and (p_client_ids is null or c.id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'annual_year_instances', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      when p_report_type in ('capital_to_handle', 'submitted') then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'client_id', i.client_id,
          'tax_year', i.tax_year,
          'operational_target_date', i.operational_target_date,
          'status', i.status,
          'created_at', i.created_at,
          'updated_at', i.updated_at
        ) order by i.client_id, i.tax_year)
        from public.client_annual_report_year_instances i
        where i.organization_id = p_organization_id
          and (p_client_ids is null or i.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'date_revisions', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      when p_report_type in ('capital_to_handle', 'submitted') then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'instance_id', r.instance_id,
          'operational_target_date', r.operational_target_date,
          'effective_period_key', r.operational_period_key,
          'recorded_at', r.recorded_at
        ) order by r.instance_id, r.recorded_at)
        from public.client_annual_report_year_instance_date_revisions r
        where r.organization_id = p_organization_id
          and (p_client_ids is null or r.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'capital_instances', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      when p_report_type in ('annual_to_handle', 'submitted') then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'client_id', i.client_id,
          'tax_year', i.tax_year,
          'operational_target_date', i.operational_target_date,
          'status', i.status,
          'sequence_no', i.sequence_no,
          'opened_at', i.opened_at,
          'completed_at', i.completed_at
        ) order by i.client_id, i.sequence_no, i.id)
        from public.client_capital_declaration_instances i
        where i.organization_id = p_organization_id
          and i.status in ('open', 'completed')
          and (p_client_ids is null or i.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'submissions', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'client_id', s.client_id,
          'tax_year', s.tax_year,
          'submitted_on', s.submitted_on,
          'tab_scope', s.tab_scope,
          'capital_declaration_instance_id', s.capital_declaration_instance_id,
          'created_at', s.created_at,
          'filed_in_operational_period_key', s.filed_in_operational_period_key
        ) order by s.submitted_on, s.id)
        from public.client_annual_submission_rows s
        where s.organization_id = p_organization_id
          and (p_client_ids is null or s.client_id = any(p_client_ids))
          and (
            p_report_type is null
            or p_report_type = 'submitted'
            or (p_report_type = 'annual_to_handle' and coalesce(s.tab_scope, 'annual_report') = 'annual_report')
            or (p_report_type = 'capital_to_handle' and s.tab_scope = 'capital_declaration')
          )
      ), '[]'::jsonb)
    end,
    'document_rows', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      when p_report_type = 'submitted' then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'client_id', d.client_id,
          'tab_scope', d.tab_scope,
          'tax_year', d.tax_year,
          'source_type', d.source_type,
          'system_key', d.system_key,
          'document_name_he', d.document_name_he,
          'required', d.required,
          'received', d.received,
          'file_asset_id', d.file_asset_id
        ) order by d.client_id, d.tab_scope, d.sort_order, d.id)
        from public.client_annual_document_rows d
        where d.organization_id = p_organization_id
          and (p_client_ids is null or d.client_id = any(p_client_ids))
          and (
            p_report_type is null
            or (p_report_type = 'annual_to_handle' and d.tab_scope = 'annual_report')
            or (p_report_type = 'capital_to_handle' and d.tab_scope = 'capital_declaration')
          )
      ), '[]'::jsonb)
    end,
    'filing_tab_events', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      when p_report_type in ('annual_to_handle', 'capital_to_handle') then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'entity_id', a.entity_id,
          'action', a.action,
          'operational_period_key', a.payload_json ->> 'operational_period_key',
          'client_id', a.payload_json ->> 'client_id',
          'tax_year', a.payload_json ->> 'tax_year',
          'instance_id', coalesce(
            a.payload_json ->> 'instance_id',
            a.payload_json ->> 'capital_declaration_instance_id'
          ),
          'submission_id', a.payload_json ->> 'submission_id'
        ) order by a.created_at)
        from public.audit_log a
        where a.organization_id = p_organization_id
          and a.action in (
            'client_operations.annual_report.filed',
            'client_operations.capital_declaration.filed'
          )
          and nullif(btrim(a.payload_json ->> 'operational_period_key'), '') is not null
          and (
            p_client_ids is null
            or a.payload_json ->> 'client_id' in (select x::text from unnest(p_client_ids) as x)
          )
      ), '[]'::jsonb)
    end
  );
$$;

comment on function public.client_operations_printable_report_facts(uuid, uuid[], text) is
  'Live org-scoped raw rows for Client Operations printable reports. Meaning stays in TypeScript. p_report_type skips unused bags.';

revoke all on function public.client_operations_printable_report_facts(uuid, uuid[], text) from public;
revoke all on function public.client_operations_printable_report_facts(uuid, uuid[], text) from anon, authenticated;
grant execute on function public.client_operations_printable_report_facts(uuid, uuid[], text) to service_role;
