-- Client Operations printable reports: one-RTT raw facts for the report aggregate.
-- Does not change migrations 244, 245, 246, 247, or 248.
-- Does not compute due/overdue meaning, missing-document meaning, or sheet kind.
-- TypeScript still owns include/exclude, days remaining, checklist merge, sorting,
-- work-year membership, and localized presentation.
-- p_client_ids null = TypeScript already authorized the org-wide client set.
-- Empty p_client_ids = fail-closed empty bags.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.

create or replace function public.client_operations_printable_report_facts(
  p_organization_id uuid,
  p_client_ids uuid[]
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
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'client_id', i.client_id,
          'tax_year', i.tax_year,
          'operational_target_date', i.operational_target_date,
          'status', i.status
        ) order by i.client_id, i.tax_year)
        from public.client_annual_report_year_instances i
        where i.organization_id = p_organization_id
          and (p_client_ids is null or i.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'capital_instances', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'client_id', i.client_id,
          'tax_year', i.tax_year,
          'operational_target_date', i.operational_target_date,
          'status', i.status,
          'sequence_no', i.sequence_no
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
          'capital_declaration_instance_id', s.capital_declaration_instance_id
        ) order by s.submitted_on, s.id)
        from public.client_annual_submission_rows s
        where s.organization_id = p_organization_id
          and (p_client_ids is null or s.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'document_rows', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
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
      ), '[]'::jsonb)
    end,
    'filing_tab_events', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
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
          )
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
            or exists (
              select 1
              from public.client_annual_submission_rows s
              where s.organization_id = p_organization_id
                and s.id::text = a.entity_id
                and s.client_id = any(p_client_ids)
            )
          )
      ), '[]'::jsonb)
    end
  );
$$;

comment on function public.client_operations_printable_report_facts(uuid, uuid[]) is
  'Live org-scoped raw rows for Client Operations printable reports. Meaning stays in TypeScript.';

revoke all on function public.client_operations_printable_report_facts(uuid, uuid[]) from public;
revoke all on function public.client_operations_printable_report_facts(uuid, uuid[]) from anon, authenticated;
grant execute on function public.client_operations_printable_report_facts(uuid, uuid[]) to service_role;
