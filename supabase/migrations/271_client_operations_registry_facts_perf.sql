-- PERF-06: extra raw columns on existing client_operations_registry_facts.
-- Adds income_tax_advance_handling, clients.status/ended_at, notes type/period,
-- office inactivity, deduction-file closure. Signature unchanged.
-- TypeScript still owns KPI, calendar, VAT/ITD/NI, annual/capital, custom columns,
-- client-level grants, and registry row visibility. This RPC is org-scoped raw bags only.
-- service_role only. No new indexes. No business-rule change.
--
-- Rollback: restore client_operations_registry_facts from 263.

create or replace function public.client_operations_registry_facts(
  p_organization_id uuid,
  p_period_key text,
  p_payroll_period_key text,
  p_client_ids uuid[] default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'clients', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.display_name)
      from (
        select c.id, c.display_name, c.tax_id, c.created_at, c.is_archived, c.status, c.ended_at
        from public.clients c
        where c.organization_id = p_organization_id
          and c.is_archived = false
          and (p_client_ids is null or c.id = any(p_client_ids))
      ) x
    ), '[]'::jsonb),
    'profiles', coalesce((
      select jsonb_agg(to_jsonb(p))
      from public.client_operational_profiles p
      where p.organization_id = p_organization_id
        and (p_client_ids is null or p.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'tax_settings', coalesce((
      select jsonb_agg(to_jsonb(t))
      from (
        select
          s.client_id,
          s.vat_due_type,
          s.vat_frequency,
          s.vat_type,
          s.income_tax_advance_enabled,
          s.income_tax_advance_frequency,
          s.income_tax_advance_handling,
          s.national_insurance_type,
          s.national_insurance_monthly_amount,
          s.national_insurance_standing_order_until,
          s.national_insurance_deductions_file_number,
          s.income_tax_deductions_enabled,
          s.income_tax_deductions_file_number,
          s.income_tax_deductions_frequency,
          s.income_tax_deductions_handling
        from public.client_tax_settings s
        where s.organization_id = p_organization_id
          and (p_client_ids is null or s.client_id = any(p_client_ids))
      ) t
    ), '[]'::jsonb),
    'snapshots', coalesce((
      select jsonb_agg(to_jsonb(snap))
      from public.client_operations_period_applicability_snapshots snap
      where snap.organization_id = p_organization_id
        and snap.operational_period_key = p_period_key
        and (p_client_ids is null or snap.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'material_facts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', f.client_id,
        'material_brought', f.material_brought,
        'income_tax_advance_material_brought', f.income_tax_advance_material_brought
      ))
      from public.client_operations_period_material_facts f
      where f.organization_id = p_organization_id
        and f.operational_period_key = p_period_key
        and (p_client_ids is null or f.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'payroll_state', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', w.client_id,
        'salary_data_received', w.salary_data_received,
        'sent_to_employer', w.sent_to_employer,
        'no_salaries_this_month', w.no_salaries_this_month,
        'not_relevant', w.not_relevant
      ))
      from public.client_payroll_period_state w
      where w.organization_id = p_organization_id
        and w.payroll_period_key = p_payroll_period_key
        and (p_client_ids is null or w.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'manual_statuses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', m.client_id,
        'column_key', m.column_key,
        'status', m.status
      ))
      from public.client_operations_cell_manual_statuses m
      where m.organization_id = p_organization_id
        and m.operational_period_key = p_period_key
        and (p_client_ids is null or m.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'assignees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', g.client_id,
        'user_id', g.user_id
      ))
      from public.organization_member_client_grants g
      where g.organization_id = p_organization_id
        and (p_client_ids is null or g.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'ni_month_settings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', n.client_id,
        'period_key', n.period_key,
        'handling_method', n.handling_method
      ))
      from public.client_operations_self_employed_ni_month_settings n
      where n.organization_id = p_organization_id
        and n.period_key <= p_period_key
        and (p_client_ids is null or n.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', n.client_id,
        'body', n.body,
        'reminder_at', n.reminder_at,
        'updated_at', n.updated_at,
        'type_code', n.type_code,
        'operational_period_key', n.operational_period_key
      ))
      from public.client_operational_notes n
      where n.organization_id = p_organization_id
        and (p_client_ids is null or n.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'custom_column_period_values', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', v.client_id,
        'column_id', v.column_id,
        'operational_period_key', v.operational_period_key,
        'value_text', v.value_text,
        'value_number', v.value_number,
        'value_date', v.value_date,
        'value_bool', v.value_bool
      ))
      from public.client_operations_registry_custom_column_period_values v
      where v.organization_id = p_organization_id
        and v.operational_period_key <= p_period_key
        and (p_client_ids is null or v.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'itd_period_rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', r.client_id,
        'period_key', r.period_key,
        'reported', r.reported,
        'not_relevant', r.not_relevant
      ))
      from public.client_income_tax_deductions_period r
      where r.organization_id = p_organization_id
        and (p_client_ids is null or r.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'ni_period_rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', r.client_id,
        'period_key', r.period_key,
        'reported_102', r.reported_102,
        'reported_100', r.reported_100,
        'paid', r.paid,
        'payroll_in_progress', r.payroll_in_progress,
        'reminder_suppressed', r.reminder_suppressed,
        'not_relevant', r.not_relevant,
        'auto_reminder_last_shown_at', r.auto_reminder_last_shown_at,
        'all_completed_at', r.all_completed_at
      ))
      from public.client_ni_deductions_period r
      where r.organization_id = p_organization_id
        and (p_client_ids is null or r.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'ni_126_cycles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', c.client_id,
        'reporting_year', c.reporting_year,
        'cycle_type', c.cycle_type,
        'completed', c.completed
      ))
      from public.client_ni_deductions_126_cycles c
      where c.organization_id = p_organization_id
        and (p_client_ids is null or c.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'annual_year_instances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'client_id', i.client_id,
        'tax_year', i.tax_year,
        'operational_target_date', i.operational_target_date,
        'status', i.status,
        'created_at', i.created_at,
        'updated_at', i.updated_at
      ))
      from public.client_annual_report_year_instances i
      where i.organization_id = p_organization_id
        and (p_client_ids is null or i.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'capital_instances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'client_id', i.client_id,
        'tax_year', i.tax_year,
        'operational_target_date', i.operational_target_date,
        'status', i.status,
        'label_he', i.label_he,
        'sequence_no', i.sequence_no,
        'opened_at', i.opened_at,
        'completed_at', i.completed_at
      ) order by i.opened_at)
      from public.client_capital_declaration_instances i
      where i.organization_id = p_organization_id
        and i.status in ('open', 'completed')
        and (p_client_ids is null or i.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'annual_submissions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'client_id', s.client_id,
        'tax_year', s.tax_year,
        'submitted_on', s.submitted_on,
        'created_at', s.created_at,
        'tab_scope', s.tab_scope,
        'capital_declaration_instance_id', s.capital_declaration_instance_id,
        'filed_in_operational_period_key', s.filed_in_operational_period_key
      ) order by s.created_at)
      from public.client_annual_submission_rows s
      where s.organization_id = p_organization_id
        and (p_client_ids is null or s.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'annual_submission_files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'submission_id', f.submission_id,
        'file_asset_id', f.file_asset_id,
        'source_kind', f.source_kind,
        'file_name', a.file_name
      ))
      from public.client_annual_submission_files f
      left join public.file_assets a
        on a.id = f.file_asset_id
       and a.organization_id = p_organization_id
      where f.organization_id = p_organization_id
        and exists (
          select 1
          from public.client_annual_submission_rows s
          where s.id = f.submission_id
            and s.organization_id = p_organization_id
            and (p_client_ids is null or s.client_id = any(p_client_ids))
        )
    ), '[]'::jsonb),
    'filing_evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'client_id', d.client_id,
        'file_asset_id', d.file_asset_id,
        'evidence_kind', d.evidence_kind,
        'obligation_canonical_id', d.obligation_canonical_id,
        'reporting_period_key', d.reporting_period_key,
        'created_at', d.created_at,
        'file_name', a.file_name
      ))
      from public.client_documents d
      left join public.file_assets a
        on a.id = d.file_asset_id
       and a.organization_id = p_organization_id
      where d.organization_id = p_organization_id
        and d.deleted_at is null
        and d.obligation_canonical_id is not null
        and d.evidence_kind in ('filing', 'payment')
        and (p_client_ids is null or d.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'obligations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'client_id', o.client_id,
        'obligation_type', o.obligation_type,
        'period_key', o.period_key,
        'status', o.status,
        'due_date', o.due_date,
        'last_reported_at', o.last_reported_at,
        'is_active', o.is_active
      ))
      from public.client_obligations o
      where o.organization_id = p_organization_id
        and (p_client_ids is null or o.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'snapshots_history', coalesce((
      select jsonb_agg(to_jsonb(snap))
      from public.client_operations_period_applicability_snapshots snap
      where snap.organization_id = p_organization_id
        and (p_client_ids is null or snap.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'date_revisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'instance_id', r.instance_id,
        'operational_target_date', r.operational_target_date,
        'operational_period_key', r.operational_period_key,
        'recorded_at', r.recorded_at
      ) order by r.recorded_at)
      from public.client_annual_report_year_instance_date_revisions r
      where r.organization_id = p_organization_id
        and (p_client_ids is null or r.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'office_inactivity_periods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', i.client_id,
        'from_period_key', i.from_period_key,
        'to_period_key', i.to_period_key
      ))
      from public.client_operations_office_inactivity_periods i
      where i.organization_id = p_organization_id
        and (p_client_ids is null or i.client_id = any(p_client_ids))
    ), '[]'::jsonb),
    'deduction_file_closure_periods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_id', d.client_id,
        'file_kind', d.file_kind,
        'from_period_key', d.from_period_key,
        'to_period_key', d.to_period_key
      ))
      from public.client_operations_deduction_file_closure_periods d
      where d.organization_id = p_organization_id
        and (p_client_ids is null or d.client_id = any(p_client_ids))
    ), '[]'::jsonb)
  );
$$;

comment on function public.client_operations_registry_facts(uuid, text, text, uuid[]) is
  'Read-only tenant-scoped registry facts. PERF-06 extra status/handling/notes/inactivity/closure bags. No business rules.';

revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from public;
revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from anon, authenticated;
grant execute on function public.client_operations_registry_facts(uuid, text, text, uuid[]) to service_role;
