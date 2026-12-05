-- Client Operations final 05/06: one-RTT quick-profile facts + atomic handler write+audit.
-- Does not change migrations 244, 245, or 246.
-- Quick-profile RPC is a slice of identity/tax/accounting rows only.
-- TypeScript still owns Country Pack due dates, VAT/ITD/NI display, and ACL.
-- Handler RPC upserts assigned_handler_user_id only, then inserts public.audit_log
-- in the same function (implicit transaction). Same audit table/action as writeAudit.
-- service_role only. Do not grant to anon/authenticated/public.
-- No new indexes.

create or replace function public.client_operations_quick_profile_facts(
  p_organization_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'client', (
      select to_jsonb(c)
      from (
        select id, display_name, tax_id, phone
        from public.clients
        where organization_id = p_organization_id
          and id = p_client_id
        limit 1
      ) c
    ),
    'primary_contact', (
      select to_jsonb(x)
      from (
        select phone
        from public.client_contacts
        where organization_id = p_organization_id
          and client_id = p_client_id
          and is_primary = true
        limit 1
      ) x
    ),
    'profile', (
      select to_jsonb(p)
      from (
        select business_type, payroll_flag, income_tax_advance_status
        from public.client_operational_profiles
        where organization_id = p_organization_id
          and client_id = p_client_id
        limit 1
      ) p
    ),
    'accounting_settings', (
      select to_jsonb(s)
      from (
        select income_management_system, has_vehicles
        from public.client_accounting_settings
        where organization_id = p_organization_id
          and client_id = p_client_id
        limit 1
      ) s
    ),
    'expense_items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'expense_type_code', e.expense_type_code,
          'business_percent', e.business_percent,
          'monthly_amount_ils', e.monthly_amount_ils,
          'sort_order', e.sort_order
        )
        order by e.sort_order
      )
      from public.client_accounting_expense_items e
      where e.organization_id = p_organization_id
        and e.client_id = p_client_id
    ), '[]'::jsonb),
    'tax_settings', (
      select to_jsonb(t)
      from (
        select
          vat_type,
          vat_frequency,
          vat_due_type,
          income_tax_advance_enabled,
          income_tax_advance_percent,
          income_tax_advance_frequency,
          income_tax_deductions_enabled,
          income_tax_deductions_file_number,
          income_tax_deductions_frequency,
          national_insurance_deductions_file_number
        from public.client_tax_settings
        where organization_id = p_organization_id
          and client_id = p_client_id
        limit 1
      ) t
    ),
    'fleet', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'vehicle_status', v.vehicle_status,
          'business_use_percent', v.business_use_percent,
          'license_plate', v.license_plate
        )
        order by v.sort_order, v.created_at
      )
      from public.client_accounting_vehicle_fleet v
      where v.organization_id = p_organization_id
        and v.client_id = p_client_id
    ), '[]'::jsonb)
  );
$$;

comment on function public.client_operations_quick_profile_facts(uuid, uuid) is
  'Live org+client identity, tax, accounting, expense, and fleet rows for the quick-profile aggregate. Raw facts only.';

revoke all on function public.client_operations_quick_profile_facts(uuid, uuid) from public;
revoke all on function public.client_operations_quick_profile_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_quick_profile_facts(uuid, uuid) to service_role;

create or replace function public.assign_client_operations_handlers_with_audit(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_handler_user_id uuid,
  p_write_client_ids uuid[],
  p_updated_client_ids uuid[],
  p_unchanged_client_ids uuid[],
  p_changes jsonb,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1
    from unnest(
      coalesce(p_write_client_ids, '{}'::uuid[])
      || coalesce(p_updated_client_ids, '{}'::uuid[])
      || coalesce(p_unchanged_client_ids, '{}'::uuid[])
    ) as cid
    where not exists (
      select 1
      from public.clients c
      where c.id = cid
        and c.organization_id = p_organization_id
    )
  ) then
    raise exception 'CLIENT_NOT_IN_ORGANIZATION';
  end if;

  if cardinality(coalesce(p_write_client_ids, '{}'::uuid[])) > 0 then
    insert into public.client_operational_profiles (
      organization_id,
      client_id,
      assigned_handler_user_id,
      updated_at
    )
    select p_organization_id, cid, p_handler_user_id, p_now
    from unnest(p_write_client_ids) as cid
    on conflict (organization_id, client_id) do update
      set assigned_handler_user_id = excluded.assigned_handler_user_id,
          updated_at = excluded.updated_at;
  end if;

  insert into public.audit_log (
    organization_id,
    actor_user_id,
    module_code,
    entity_type,
    entity_id,
    action,
    payload_json
  )
  values (
    p_organization_id,
    p_actor_user_id,
    'client-operations',
    'client_operational_profile',
    p_organization_id::text,
    'client_operations.client_handler.bulk_assigned',
    jsonb_build_object(
      'assigned_handler_user_id', p_handler_user_id,
      'updated_client_ids', to_jsonb(coalesce(p_updated_client_ids, '{}'::uuid[])),
      'unchanged_client_ids', to_jsonb(coalesce(p_unchanged_client_ids, '{}'::uuid[])),
      'changes', coalesce(p_changes, '[]'::jsonb)
    )
  );
end;
$$;

comment on function public.assign_client_operations_handlers_with_audit(uuid, uuid, uuid, uuid[], uuid[], uuid[], jsonb, timestamptz) is
  'Upsert assigned_handler_user_id then insert audit_log in one transaction. TypeScript still owns RBAC, ToDo ACL, and handler eligibility.';

revoke all on function public.assign_client_operations_handlers_with_audit(uuid, uuid, uuid, uuid[], uuid[], uuid[], jsonb, timestamptz) from public;
revoke all on function public.assign_client_operations_handlers_with_audit(uuid, uuid, uuid, uuid[], uuid[], uuid[], jsonb, timestamptz) from anon, authenticated;
grant execute on function public.assign_client_operations_handlers_with_audit(uuid, uuid, uuid, uuid[], uuid[], uuid[], jsonb, timestamptz) to service_role;
