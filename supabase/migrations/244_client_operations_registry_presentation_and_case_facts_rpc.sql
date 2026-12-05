-- Client Operations stage 04: extend registry facts (239) + case/tab facts (240).
-- Compatible extra JSON keys and new sibling RPCs. Signature of
-- client_operations_registry_facts(uuid, text, text, uuid[]) is unchanged.
-- Raw tenant-scoped rows only. TypeScript still owns Country Pack due dates,
-- obligation semantics, Accounting Base payments, Work Engine, and DocFlow.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes: 236 covering indexes already serve these filters.
--
-- Rollback:
--   1. Restore function body from 239_client_operations_registry_facts_rpc.sql
--   2. drop function if exists public.client_operations_case_workspace_facts(uuid, uuid);
--   3. drop function if exists public.client_operations_annual_capital_tab_facts(uuid, uuid);
--   4. drop function if exists public.client_operations_documents_tab_facts(uuid, uuid);
--   5. drop function if exists public.client_operations_business_profile_facts(uuid, uuid);
--   6. drop function if exists public.client_operations_obligations_tab_facts(uuid, uuid);
--   7. drop function if exists public.client_operations_tasks_tab_facts(uuid, uuid);
-- TypeScript falls back to existing loaders when extra keys / new RPCs are absent.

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
        select c.id, c.display_name, c.tax_id, c.created_at, c.is_archived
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
        'updated_at', n.updated_at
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
        'capital_declaration_instance_id', s.capital_declaration_instance_id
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
    ), '[]'::jsonb)
  );
$$;

comment on function public.client_operations_registry_facts(uuid, text, text, uuid[]) is
  'Read-only tenant-scoped registry facts for Client Operations GET aggregate. Extra presentation bags are raw rows. No business rules.';

revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from public;
revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from anon, authenticated;
grant execute on function public.client_operations_registry_facts(uuid, text, text, uuid[]) to service_role;

create or replace function public.client_operations_annual_capital_tab_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'profiles', coalesce((
        select jsonb_agg(to_jsonb(p))
        from public.client_annual_report_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      ), '[]'::jsonb),
      'documents', coalesce((
        select jsonb_agg(to_jsonb(d) order by d.sort_order, d.id)
        from public.client_annual_document_rows d
        where d.organization_id = p_organization_id
          and d.client_id = p_client_id
      ), '[]'::jsonb),
      'submissions', coalesce((
        select jsonb_agg(to_jsonb(s) order by s.sort_order, s.tax_year desc)
        from public.client_annual_submission_rows s
        where s.organization_id = p_organization_id
          and s.client_id = p_client_id
      ), '[]'::jsonb),
      'file_assets', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', a.id,
          'file_name', a.file_name,
          'mime_type', a.mime_type,
          'created_at', a.created_at
        ))
        from public.file_assets a
        where a.organization_id = p_organization_id
          and a.id in (
            select d.file_asset_id
            from public.client_annual_document_rows d
            where d.organization_id = p_organization_id
              and d.client_id = p_client_id
              and d.file_asset_id is not null
            union
            select s.file_asset_id
            from public.client_annual_submission_rows s
            where s.organization_id = p_organization_id
              and s.client_id = p_client_id
              and s.file_asset_id is not null
          )
      ), '[]'::jsonb)
    )
  end;
$$;

comment on function public.client_operations_annual_capital_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped annual + capital tab raw rows. TypeScript still builds both aggregates.';

revoke all on function public.client_operations_annual_capital_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_annual_capital_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_annual_capital_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_documents_tab_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'profile', (
        select jsonb_build_object(
          'read_model_version', p.read_model_version,
          'open_folder_id', p.open_folder_id
        )
        from public.client_document_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      ),
      'folders', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', f.id,
          'system_key', f.system_key,
          'name_he', f.name_he,
          'sort_order', f.sort_order,
          'updated_at', f.updated_at,
          'archived_at', f.archived_at
        ) order by f.sort_order, f.id)
        from public.client_document_folders f
        where f.organization_id = p_organization_id
          and f.client_id = p_client_id
          and f.archived_at is null
      ), '[]'::jsonb),
      'documents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', d.id,
          'folder_id', d.folder_id,
          'file_asset_id', d.file_asset_id,
          'display_label_he', d.display_label_he,
          'created_at', d.created_at,
          'updated_at', d.updated_at,
          'evidence_kind', d.evidence_kind,
          'reporting_period_key', d.reporting_period_key,
          'file_name', a.file_name
        ) order by d.created_at desc)
        from public.client_documents d
        left join public.file_assets a
          on a.id = d.file_asset_id
         and a.organization_id = p_organization_id
        where d.organization_id = p_organization_id
          and d.client_id = p_client_id
          and d.deleted_at is null
      ), '[]'::jsonb)
    )
  end;
$$;

comment on function public.client_operations_documents_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped documents tab raw rows. Delivery attempts stay in the Delivery domain.';

revoke all on function public.client_operations_documents_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_documents_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_documents_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_business_profile_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'accounting', (
        select jsonb_build_object(
          'business_domain', a.business_domain,
          'business_activity_description', a.business_activity_description,
          'business_address', a.business_address,
          'private_address', a.private_address,
          'business_operation_mode', a.business_operation_mode,
          'primary_customer_type', a.primary_customer_type,
          'is_seasonal_business', a.is_seasonal_business,
          'peak_months', a.peak_months,
          'business_close_date', a.business_close_date,
          'has_business_vehicles', a.has_business_vehicles,
          'version', a.version
        )
        from public.client_accounting_settings a
        where a.organization_id = p_organization_id
          and a.client_id = p_client_id
      ),
      'client', (
        select jsonb_build_object(
          'business_opened_on', c.business_opened_on,
          'ended_at', c.ended_at
        )
        from public.clients c
        where c.organization_id = p_organization_id
          and c.id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_business_profile_facts(uuid, uuid) is
  'Read-only tenant-scoped business profile raw rows. Canonical dates stay TypeScript-owned.';

revoke all on function public.client_operations_business_profile_facts(uuid, uuid) from public;
revoke all on function public.client_operations_business_profile_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_business_profile_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_obligations_tab_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'obligations', coalesce((
        select jsonb_agg(to_jsonb(o) order by o.due_date)
        from public.client_obligations o
        where o.organization_id = p_organization_id
          and o.client_id = p_client_id
          and o.is_active = true
      ), '[]'::jsonb),
      'tax', (
        select jsonb_build_object(
          'national_insurance_type', t.national_insurance_type,
          'national_insurance_monthly_amount', t.national_insurance_monthly_amount,
          'national_insurance_deductions_file_number', t.national_insurance_deductions_file_number,
          'income_tax_deductions_enabled', t.income_tax_deductions_enabled,
          'income_tax_deductions_file_number', t.income_tax_deductions_file_number,
          'income_tax_deductions_frequency', t.income_tax_deductions_frequency,
          'income_tax_deductions_handling', t.income_tax_deductions_handling,
          'vat_frequency', t.vat_frequency,
          'income_tax_advance_enabled', t.income_tax_advance_enabled,
          'national_insurance_standing_order_until', t.national_insurance_standing_order_until
        )
        from public.client_tax_settings t
        where t.organization_id = p_organization_id
          and t.client_id = p_client_id
      ),
      'profile', (
        select jsonb_build_object(
          'material_brought_flag', p.material_brought_flag,
          'salary_data_received_flag', p.salary_data_received_flag,
          'income_data_received_flag', p.income_data_received_flag
        )
        from public.client_operational_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      ),
      'payroll_period_state', coalesce((
        select jsonb_agg(to_jsonb(w))
        from public.client_payroll_period_state w
        where w.organization_id = p_organization_id
          and w.client_id = p_client_id
      ), '[]'::jsonb),
      'ni_deductions_period', coalesce((
        select jsonb_agg(to_jsonb(n))
        from public.client_ni_deductions_period n
        where n.organization_id = p_organization_id
          and n.client_id = p_client_id
      ), '[]'::jsonb)
    )
  end;
$$;

comment on function public.client_operations_obligations_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped obligations tab raw rows. Status meaning and Country Pack due stay in TypeScript.';

revoke all on function public.client_operations_obligations_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_obligations_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_obligations_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_tasks_tab_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'tasks', coalesce((
        select jsonb_agg(to_jsonb(t) order by t.priority_score desc, t.due_at)
        from public.client_tasks t
        where t.organization_id = p_organization_id
          and t.client_id = p_client_id
      ), '[]'::jsonb),
      'client', (
        select jsonb_build_object('display_name', c.display_name)
        from public.clients c
        where c.organization_id = p_organization_id
          and c.id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_tasks_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped tasks tab raw rows. Priority labels stay in TypeScript.';

revoke all on function public.client_operations_tasks_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_tasks_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_tasks_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_case_workspace_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1
      from public.clients c
      where c.organization_id = p_organization_id
        and c.id = p_client_id
    ) then null
    else jsonb_build_object(
      'client', (
        select jsonb_build_object(
          'id', c.id,
          'display_name', c.display_name,
          'tax_id', c.tax_id,
          'status', c.status,
          'email', c.email,
          'phone', c.phone,
          'address', c.address,
          'city', c.city,
          'notes', c.notes,
          'treatment_started_on', c.treatment_started_on,
          'business_opened_on', c.business_opened_on,
          'ended_at', c.ended_at
        )
        from public.clients c
        where c.organization_id = p_organization_id
          and c.id = p_client_id
      ),
      'primary_contact', (
        select jsonb_build_object(
          'full_name', x.full_name,
          'email', x.email,
          'phone', x.phone,
          'title', x.title
        )
        from public.client_contacts x
        where x.organization_id = p_organization_id
          and x.client_id = p_client_id
          and x.is_primary = true
        limit 1
      ),
      'profile', (
        select jsonb_build_object(
          'client_id', p.client_id,
          'business_type', p.business_type,
          'payroll_flag', p.payroll_flag,
          'material_brought_flag', p.material_brought_flag,
          'vat_status', p.vat_status,
          'income_tax_advance_status', p.income_tax_advance_status,
          'national_insurance_status', p.national_insurance_status,
          'national_insurance_deductions_status', p.national_insurance_deductions_status,
          'income_tax_deductions_status', p.income_tax_deductions_status,
          'assigned_handler_user_id', p.assigned_handler_user_id,
          'notes_summary', p.notes_summary,
          'salary_data_received_flag', p.salary_data_received_flag,
          'income_data_received_flag', p.income_data_received_flag
        )
        from public.client_operational_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      ),
      'tax', public.client_operations_tax_settings_facts(p_organization_id, p_client_id),
      'accounting', public.client_operations_accounting_workspace_facts(p_organization_id, p_client_id),
      'payroll', public.client_operations_payroll_tab_facts(p_organization_id, p_client_id),
      'fees', public.client_operations_fees_tab_facts(p_organization_id, p_client_id),
      'annual_capital', public.client_operations_annual_capital_tab_facts(p_organization_id, p_client_id),
      'documents', public.client_operations_documents_tab_facts(p_organization_id, p_client_id),
      'business_profile', public.client_operations_business_profile_facts(p_organization_id, p_client_id),
      'obligations', public.client_operations_obligations_tab_facts(p_organization_id, p_client_id),
      'tasks', public.client_operations_tasks_tab_facts(p_organization_id, p_client_id)
    )
  end;
$$;

comment on function public.client_operations_case_workspace_facts(uuid, uuid) is
  'Read-only tenant-scoped Client Operations case raw bags. Composes 240-family facts. No business rules, no payment-card decrypt, no Country Pack, no Work Engine, no DocFlow.';

revoke all on function public.client_operations_case_workspace_facts(uuid, uuid) from public;
revoke all on function public.client_operations_case_workspace_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_case_workspace_facts(uuid, uuid) to service_role;
