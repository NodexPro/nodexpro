-- Client Operations registry facts RPC (read-only).
-- Returns raw tenant-scoped rows for the backend aggregate. TypeScript still owns
-- Country Pack due dates, obligation semantics, sheet_kind, and Work Engine.
-- service_role only. Do not grant to anon/authenticated/public.
-- Also: custom column width may shrink below content length (Excel-like, min 48px).

alter table public.client_operations_registry_custom_columns
  drop constraint if exists client_operations_registry_custom_columns_width_px_check;

alter table public.client_operations_registry_custom_columns
  add constraint client_operations_registry_custom_columns_width_px_check
  check (width_px >= 48 and width_px <= 480);

create index if not exists idx_clients_org_unarchived_display_name
  on public.clients (organization_id, display_name)
  where is_archived = false;

create index if not exists idx_client_operational_profiles_org_client
  on public.client_operational_profiles (organization_id, client_id);

create index if not exists idx_client_tax_settings_org_client
  on public.client_tax_settings (organization_id, client_id);

create index if not exists idx_org_member_client_grants_org_client
  on public.organization_member_client_grants (organization_id, client_id);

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
    ), '[]'::jsonb)
  );
$$;

comment on function public.client_operations_registry_facts(uuid, text, text, uuid[]) is
  'Read-only tenant-scoped registry facts for Client Operations GET aggregate. No business rules.';

revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from public;
revoke all on function public.client_operations_registry_facts(uuid, text, text, uuid[]) from anon, authenticated;
grant execute on function public.client_operations_registry_facts(uuid, text, text, uuid[]) to service_role;
