-- Client Operations stages 05/06: request-scoped Core security facts.
-- Registry facts REPLACE keeps 244 presentation bags and filters.
-- History/obligation/itd/ni bags stay unfiltered so current, previous,
-- next-month, annual, and known-working period facts remain equivalent.
-- Signature of client_operations_registry_facts(uuid, text, text, uuid[]) is unchanged.
-- Extra JSON keys remain optional. Raw tenant-scoped rows only.
-- TypeScript still owns Country Pack due dates, obligation semantics,
-- Accounting Base payments, Work Engine, DocFlow, RBAC expansion, and
-- entitlement decisions.
-- Live every request. Not a cache of rights, business data, or historical periods.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.
--
-- Rollback:
--   1. Restore client_operations_registry_facts from 244
--   2. drop function if exists public.core_request_security_facts(uuid, uuid);
--   3. drop function if exists public.core_module_gate_facts(uuid, uuid, text);
-- TypeScript falls back to existing loaders when these RPCs are absent.

create or replace function public.core_request_security_facts(
  p_auth_user_id uuid,
  p_organization_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with app_user as (
    select
      u.id,
      u.auth_user_id,
      u.email,
      u.full_name,
      u.status,
      u.ui_language,
      u.active_organization_id
    from public.users u
    where u.auth_user_id = p_auth_user_id
    limit 1
  ),
  requested_org as (
    select coalesce(
      p_organization_id,
      (select active_organization_id from app_user)
    ) as organization_id
  ),
  membership as (
    select m.id, m.organization_id, m.user_id, m.role_code, m.status
    from public.organization_memberships m
    join app_user u on u.id = m.user_id
    join requested_org r on r.organization_id is not null and r.organization_id = m.organization_id
    limit 1
  )
  select jsonb_build_object(
    'user', (select to_jsonb(app_user) from app_user),
    'membership', (select to_jsonb(membership) from membership),
    'permission_codes', coalesce((
      select jsonb_agg(p.permission_code order by p.permission_code)
      from public.rbac_role_permissions p
      join membership m on m.role_code = p.role_code
      where m.status = 'active'
    ), '[]'::jsonb)
  );
$$;

comment on function public.core_request_security_facts(uuid, uuid) is
  'Live request-scoped user + canonical membership row (any status) + active-role permission codes. Raw rows only. TypeScript denies inactive membership and must not treat it as absent for legacy OU.';

revoke all on function public.core_request_security_facts(uuid, uuid) from public;
revoke all on function public.core_request_security_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.core_request_security_facts(uuid, uuid) to service_role;

create or replace function public.core_module_gate_facts(
  p_organization_id uuid,
  p_user_id uuid,
  p_module_code text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with catalog_row as (
    select m.id, m.code, m.is_active, m.is_system
    from public.modules m
    where m.code = p_module_code
    limit 1
  ),
  org_mod as (
    select om.id
    from public.organization_modules om
    join catalog_row c on c.id = om.module_id
    where om.organization_id = p_organization_id
      and om.status = 'active'
    limit 1
  ),
  sub as (
    select s.status, s.ends_at, s.trial_ends_at
    from public.organization_module_subscriptions s
    join catalog_row c on c.id = s.module_id
    where s.organization_id = p_organization_id
    limit 1
  ),
  trial as (
    select t.id
    from public.organization_trials t
    where t.organization_id = p_organization_id
      and t.trial_scope = 'full_platform'
      and t.status = 'trialing'
      and t.ends_at > now()
    limit 1
  ),
  staff_membership as (
    select m.id, m.role_code, m.status
    from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = p_user_id
      and m.status = 'active'
    limit 1
  ),
  grants as (
    select g.module_id
    from public.organization_member_module_access g
    join staff_membership sm on sm.id = g.membership_id
    where g.organization_id = p_organization_id
      and g.enabled = true
  )
  select jsonb_build_object(
    'module', (select to_jsonb(catalog_row) from catalog_row),
    'organization_module_active', exists(select 1 from org_mod),
    'subscription', (select to_jsonb(sub) from sub),
    'trial_valid', exists(select 1 from trial),
    'membership_id', (select id from staff_membership),
    'membership_role_code', (select role_code from staff_membership),
    'granted_module_ids', coalesce((select jsonb_agg(grants.module_id) from grants), '[]'::jsonb),
    'catalog', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'code', m.code,
        'name', m.name,
        'is_active', m.is_active,
        'is_system', m.is_system,
        'nav_path', m.nav_path
      ) order by m.code)
      from public.modules m
    ), '[]'::jsonb)
  );
$$;

comment on function public.core_module_gate_facts(uuid, uuid, text) is
  'Live request-scoped module catalog + org activation + subscription/trial + staff grants. Raw rows only. No cache.';

revoke all on function public.core_module_gate_facts(uuid, uuid, text) from public;
revoke all on function public.core_module_gate_facts(uuid, uuid, text) from anon, authenticated;
grant execute on function public.core_module_gate_facts(uuid, uuid, text) to service_role;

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
