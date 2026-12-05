-- Dashboard office reporting: one tenant-scoped raw-facts RPC.
-- Does not change migrations 244–250.
-- Does not compute due/overdue/applicability/VAT meaning, covering dates, or display labels.
-- TypeScript still owns Reporting Calendar resolution, Client Operations applicability,
-- unique-client grouping, and localized presentation.
-- p_client_ids null = TypeScript already authorized the org-wide client set.
-- Empty p_client_ids = fail-closed empty bags.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.

create or replace function public.dashboard_office_reporting_facts(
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
          'is_archived', c.is_archived,
          'created_at', c.created_at,
          'ended_at', c.ended_at
        ) order by c.display_name, c.id)
        from public.clients c
        where c.organization_id = p_organization_id
          and c.is_archived = false
          and (p_client_ids is null or c.id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'tax_settings', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'client_id', t.client_id,
          'vat_type', t.vat_type,
          'vat_due_type', t.vat_due_type,
          'vat_frequency', t.vat_frequency,
          'income_tax_advance_enabled', t.income_tax_advance_enabled,
          'income_tax_advance_frequency', t.income_tax_advance_frequency,
          'income_tax_deductions_enabled', t.income_tax_deductions_enabled,
          'income_tax_deductions_frequency', t.income_tax_deductions_frequency,
          'income_tax_deductions_file_number', t.income_tax_deductions_file_number,
          'income_tax_deductions_handling', t.income_tax_deductions_handling,
          'national_insurance_deductions_file_number', t.national_insurance_deductions_file_number
        ) order by t.client_id)
        from public.client_tax_settings t
        where t.organization_id = p_organization_id
          and (p_client_ids is null or t.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'obligations', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'client_id', o.client_id,
          'obligation_type', o.obligation_type,
          'period_key', o.period_key,
          'last_reported_at', o.last_reported_at,
          'status', o.status
        ) order by o.client_id, o.obligation_type, o.period_key)
        from public.client_obligations o
        where o.organization_id = p_organization_id
          and o.obligation_type in (
            'vat_report',
            'income_tax_advance',
            'income_tax_deductions',
            'national_insurance_deductions'
          )
          and (p_client_ids is null or o.client_id = any(p_client_ids))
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
          'status', i.status,
          'created_at', i.created_at,
          'updated_at', i.updated_at
        ) order by i.client_id, i.tax_year)
        from public.client_annual_report_year_instances i
        where i.organization_id = p_organization_id
          and i.status in ('open', 'completed')
          and (p_client_ids is null or i.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end,
    'date_revisions', case
      when p_client_ids is not null and cardinality(p_client_ids) = 0 then '[]'::jsonb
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
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'client_id', i.client_id,
          'tax_year', i.tax_year,
          'operational_target_date', i.operational_target_date,
          'status', i.status
        ) order by i.client_id, i.id)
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
          'client_id', s.client_id,
          'tax_year', s.tax_year,
          'submitted_on', s.submitted_on,
          'tab_scope', s.tab_scope,
          'capital_declaration_instance_id', s.capital_declaration_instance_id
        ) order by s.client_id, s.submitted_on)
        from public.client_annual_submission_rows s
        where s.organization_id = p_organization_id
          and s.tab_scope in ('annual_report', 'capital_declaration')
          and (p_client_ids is null or s.client_id = any(p_client_ids))
      ), '[]'::jsonb)
    end
  );
$$;

comment on function public.dashboard_office_reporting_facts(uuid, uuid[]) is
  'Live org-scoped raw rows for Dashboard office reporting. Due/overdue meaning stays in TypeScript.';

revoke all on function public.dashboard_office_reporting_facts(uuid, uuid[]) from public;
revoke all on function public.dashboard_office_reporting_facts(uuid, uuid[]) from anon, authenticated;
grant execute on function public.dashboard_office_reporting_facts(uuid, uuid[]) to service_role;
