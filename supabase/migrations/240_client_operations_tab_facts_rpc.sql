-- Client Operations tab/modal facts RPCs (read-only).
-- Related tenant-scoped rows for one screen/block in a single SQL round-trip.
-- TypeScript still builds aggregates, Country Pack, Accounting Base, and Work Engine truth.
-- service_role only. Do not grant to anon/authenticated/public.

create or replace function public.client_operations_accounting_workspace_facts(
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
      'parent', (
        select to_jsonb(s)
        from public.client_accounting_settings s
        where s.organization_id = p_organization_id
          and s.client_id = p_client_id
      ),
      'expenses', coalesce((
        select jsonb_agg(to_jsonb(e) order by e.sort_order)
        from public.client_accounting_expense_items e
        where e.organization_id = p_organization_id
          and e.client_id = p_client_id
      ), '[]'::jsonb),
      'income_sources', coalesce((
        select jsonb_agg(to_jsonb(i) order by i.sort_order)
        from public.client_accounting_income_sources i
        where i.organization_id = p_organization_id
          and i.client_id = p_client_id
      ), '[]'::jsonb),
      'vehicles', coalesce((
        select jsonb_agg(
          to_jsonb(v) || jsonb_build_object(
            'license_file_name', lic.file_name,
            'comprehensive_insurance_file_name', comp.file_name,
            'compulsory_insurance_file_name', mand.file_name
          )
          order by v.sort_order
        )
        from public.client_accounting_vehicle_fleet v
        left join public.file_assets lic
          on lic.id = v.license_file_asset_id
         and lic.organization_id = p_organization_id
        left join public.file_assets comp
          on comp.id = v.comprehensive_insurance_file_asset_id
         and comp.organization_id = p_organization_id
        left join public.file_assets mand
          on mand.id = v.compulsory_insurance_file_asset_id
         and mand.organization_id = p_organization_id
        where v.organization_id = p_organization_id
          and v.client_id = p_client_id
      ), '[]'::jsonb),
      'em_custom_fields', coalesce((
        select jsonb_agg(to_jsonb(f) order by f.sort_order)
        from public.client_accounting_expense_mgmt_custom_fields f
        where f.organization_id = p_organization_id
          and f.client_id = p_client_id
      ), '[]'::jsonb),
      'main_business_type', (
        select p.business_type
        from public.client_operational_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_accounting_workspace_facts(uuid, uuid) is
  'Read-only tenant-scoped accounting workspace facts. No secrets decrypted. No business rules.';

revoke all on function public.client_operations_accounting_workspace_facts(uuid, uuid) from public;
revoke all on function public.client_operations_accounting_workspace_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_accounting_workspace_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_payroll_tab_facts(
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
          'display_name', c.display_name,
          'created_at', c.created_at,
          'city', c.city,
          'address', c.address,
          'postal_code', c.postal_code,
          'phone', c.phone,
          'email', c.email
        )
        from public.clients c
        where c.organization_id = p_organization_id
          and c.id = p_client_id
      ),
      'tax', (
        select jsonb_build_object(
          'income_tax_deductions_file_number', t.income_tax_deductions_file_number
        )
        from public.client_tax_settings t
        where t.organization_id = p_organization_id
          and t.client_id = p_client_id
      ),
      'accounting', (
        select jsonb_build_object(
          'occupation_field', a.occupation_field
        )
        from public.client_accounting_settings a
        where a.organization_id = p_organization_id
          and a.client_id = p_client_id
      ),
      'payroll', (
        select to_jsonb(p)
        from public.client_payroll_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_payroll_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped payroll tab facts. TypeScript still builds the aggregate.';

revoke all on function public.client_operations_payroll_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_payroll_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_payroll_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_fees_tab_facts(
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
      'agreement', (
        select to_jsonb(a)
        from public.client_fee_agreements a
        where a.organization_id = p_organization_id
          and a.client_id = p_client_id
      ),
      'history', coalesce((
        select jsonb_agg(to_jsonb(h) order by h.changed_at desc)
        from (
          select *
          from public.client_fee_price_history h
          where h.organization_id = p_organization_id
            and h.client_id = p_client_id
          order by h.changed_at desc
          limit 400
        ) h
      ), '[]'::jsonb),
      'lines', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.sort_order)
        from public.client_fee_service_lines l
        join public.client_fee_agreements a
          on a.id = l.agreement_id
         and a.organization_id = p_organization_id
         and a.client_id = p_client_id
      ), '[]'::jsonb)
    )
  end;
$$;

comment on function public.client_operations_fees_tab_facts(uuid, uuid) is
  'Read-only tenant-scoped fees tab facts. User display names stay a Core lookup.';

revoke all on function public.client_operations_fees_tab_facts(uuid, uuid) from public;
revoke all on function public.client_operations_fees_tab_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_fees_tab_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_tax_settings_facts(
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
          'business_type', p.business_type,
          'income_tax_advance_status', p.income_tax_advance_status,
          'income_tax_deductions_status', p.income_tax_deductions_status
        )
        from public.client_operational_profiles p
        where p.organization_id = p_organization_id
          and p.client_id = p_client_id
      ),
      'tax', (
        select to_jsonb(t)
        from public.client_tax_settings t
        where t.organization_id = p_organization_id
          and t.client_id = p_client_id
      ),
      'client', (
        select jsonb_build_object(
          'tax_id', c.tax_id,
          'display_name', c.display_name
        )
        from public.clients c
        where c.organization_id = p_organization_id
          and c.id = p_client_id
      )
    )
  end;
$$;

comment on function public.client_operations_tax_settings_facts(uuid, uuid) is
  'Read-only tenant-scoped tax settings facts. Payment-card sessions stay in the payment-access domain.';

revoke all on function public.client_operations_tax_settings_facts(uuid, uuid) from public;
revoke all on function public.client_operations_tax_settings_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_tax_settings_facts(uuid, uuid) to service_role;

create or replace function public.client_operations_user_columns_period_facts(
  p_organization_id uuid,
  p_period_key text,
  p_column_ids uuid[] default '{}'::uuid[],
  p_unbaselined_column_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'visibility_column_ids', coalesce((
      select jsonb_agg(v.column_id)
      from public.client_operations_registry_custom_column_period_visibility v
      where v.organization_id = p_organization_id
        and v.operational_period_key = p_period_key
    ), '[]'::jsonb),
    'visibility_rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'column_id', v.column_id,
        'operational_period_key', v.operational_period_key
      ))
      from public.client_operations_registry_custom_column_period_visibility v
      where v.organization_id = p_organization_id
    ), '[]'::jsonb),
    'setup_complete', exists (
      select 1
      from public.client_operations_user_columns_period_setup s
      where s.organization_id = p_organization_id
        and s.operational_period_key = p_period_key
    ),
    'unbaselined_legacy_meaningful', coalesce((
      select jsonb_agg(distinct x.column_id)
      from public.client_operations_registry_custom_column_values x
      where x.organization_id = p_organization_id
        and x.column_id = any (p_unbaselined_column_ids)
        and (
          coalesce(btrim(x.value_text), '') <> ''
          or x.value_number is not null
          or coalesce(btrim(x.value_date::text), '') <> ''
          or x.value_bool is not null
        )
    ), '[]'::jsonb),
    'period_meaningful', coalesce((
      select jsonb_agg(distinct x.column_id)
      from public.client_operations_registry_custom_column_period_values x
      where x.organization_id = p_organization_id
        and x.column_id = any (p_column_ids)
        and (
          coalesce(btrim(x.value_text), '') <> ''
          or x.value_number is not null
          or coalesce(btrim(x.value_date::text), '') <> ''
          or x.value_bool is not null
        )
    ), '[]'::jsonb),
    'legacy_meaningful', coalesce((
      select jsonb_agg(distinct x.column_id)
      from public.client_operations_registry_custom_column_values x
      where x.organization_id = p_organization_id
        and x.column_id = any (p_column_ids)
        and x.column_id <> all (p_unbaselined_column_ids)
        and (
          coalesce(btrim(x.value_text), '') <> ''
          or x.value_number is not null
          or coalesce(btrim(x.value_date::text), '') <> ''
          or x.value_bool is not null
        )
    ), '[]'::jsonb)
  );
$$;

comment on function public.client_operations_user_columns_period_facts(uuid, text, uuid[], uuid[]) is
  'Read-only tenant-scoped custom-column period visibility/setup/value-signal facts.';

revoke all on function public.client_operations_user_columns_period_facts(uuid, text, uuid[], uuid[]) from public;
revoke all on function public.client_operations_user_columns_period_facts(uuid, text, uuid[], uuid[]) from anon, authenticated;
grant execute on function public.client_operations_user_columns_period_facts(uuid, text, uuid[], uuid[]) to service_role;
