-- Client Operations: office-responsibility for מקדמות מס הכנסה + תיק במס הכנסה.
-- Do not treat טיפול חיצוני as a legal reporting frequency (Country Pack unchanged).
-- income_tax_file_number is an identifier string; do not store a duplicate of clients.tax_id.
--
-- Production compatibility:
--   Additive columns only. Existing rows keep current income_tax_advance_frequency.
--   NULL income_tax_advance_handling = office (API normalizes). No backfill UPDATE.
--   CREATE OR REPLACE of client_operations_quick_profile_facts adds tax_settings.income_tax_file_number
--   to the JSON object. Older API ignores unknown keys. New API treats a missing column as
--   a Hebrew operator error until this file is applied.
-- RLS / RBAC / tenant isolation:
--   Columns inherit existing client_tax_settings RLS. RPC stays security definer, org+client
--   scoped, service_role execute only (same grants as 247). No grant to anon/authenticated/public.
-- Backup Engine: additive schema; pg_dump includes new columns; no table rewrite, no delete.
-- This file must not be applied by the agent. Owner applies after review.

-- ---------------------------------------------------------------------------
-- 1. Columns (idempotent)
-- ---------------------------------------------------------------------------
alter table public.client_tax_settings
  add column if not exists income_tax_advance_handling text null;

alter table public.client_tax_settings
  drop constraint if exists client_tax_settings_income_tax_advance_handling_check;

alter table public.client_tax_settings
  add constraint client_tax_settings_income_tax_advance_handling_check
  check (
    income_tax_advance_handling is null
    or income_tax_advance_handling in ('office', 'external')
  );

comment on column public.client_tax_settings.income_tax_advance_handling is
  'Office responsibility for income-tax advances: office | external. Not a legal filing frequency. NULL means office.';

create index if not exists client_tax_settings_income_tax_advance_handling_external_idx
  on public.client_tax_settings (organization_id, income_tax_advance_handling)
  where income_tax_advance_handling = 'external';

alter table public.client_tax_settings
  add column if not exists income_tax_file_number text null;

comment on column public.client_tax_settings.income_tax_file_number is
  'Income-tax file identifier when different from clients.tax_id. Keep leading zeros. Null means use the client tax_id.';

-- No UPDATE of existing frequency/handling/file number. Existing clients keep legal cadence.
-- Existing clients: handling NULL → office. File number NULL → display clients.tax_id.

-- ---------------------------------------------------------------------------
-- 2. Quick-profile RPC (replace body; keep signature, grants, tenant scope)
-- ---------------------------------------------------------------------------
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
          income_tax_file_number,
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
  'Live org+client identity, tax, accounting, expense, and fleet rows for the quick-profile aggregate. Raw facts only. Tenant-scoped by p_organization_id.';

revoke all on function public.client_operations_quick_profile_facts(uuid, uuid) from public;
revoke all on function public.client_operations_quick_profile_facts(uuid, uuid) from anon, authenticated;
grant execute on function public.client_operations_quick_profile_facts(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Custom Columns settings save: one transaction (upsert + delete + prefs)
-- Does NOT write period cell values. Does NOT change BUG-001 period init.
-- ---------------------------------------------------------------------------
create or replace function public.apply_client_operations_custom_column_period_settings(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_column_id uuid,
  p_add_period_keys text[],
  p_remove_period_keys text[],
  p_auto_extend_to_future boolean,
  p_auto_extend_from_period_key text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_add text[];
  v_remove text[];
begin
  if p_organization_id is null or p_actor_user_id is null or p_column_id is null then
    raise exception 'organization_id, actor_user_id and column_id required' using errcode = '22023';
  end if;

  v_add := coalesce(p_add_period_keys, '{}'::text[]);
  v_remove := coalesce(p_remove_period_keys, '{}'::text[]);

  if cardinality(v_add) > 240 or cardinality(v_remove) > 240 then
    raise exception 'period keys bulk size invalid' using errcode = '22023';
  end if;

  if p_auto_extend_from_period_key is not null
     and p_auto_extend_from_period_key !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid auto_extend_from_period_key' using errcode = '22023';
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
    from public.client_operations_registry_custom_columns c
    where c.id = p_column_id
      and c.organization_id = p_organization_id
      and c.archived_at is null
  ) then
    raise exception 'custom column not found in organization' using errcode = '22023';
  end if;

  foreach v_key in array v_add loop
    if v_key is null or v_key !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'invalid add period key' using errcode = '22023';
    end if;
  end loop;

  foreach v_key in array v_remove loop
    if v_key is null or v_key !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'invalid remove period key' using errcode = '22023';
    end if;
  end loop;

  if cardinality(v_add) > 0 then
    insert into public.client_operations_registry_custom_column_period_visibility (
      organization_id,
      column_id,
      operational_period_key,
      created_by
    )
    select
      p_organization_id,
      p_column_id,
      unnest(v_add),
      p_actor_user_id
    on conflict (organization_id, column_id, operational_period_key) do nothing;
  end if;

  if cardinality(v_remove) > 0 then
    delete from public.client_operations_registry_custom_column_period_visibility
    where organization_id = p_organization_id
      and column_id = p_column_id
      and operational_period_key = any (v_remove);
  end if;

  update public.client_operations_registry_custom_columns
  set
    auto_extend_to_future = coalesce(p_auto_extend_to_future, false),
    auto_extend_from_period_key = p_auto_extend_from_period_key,
    updated_at = now()
  where id = p_column_id
    and organization_id = p_organization_id
    and archived_at is null;

  if not found then
    raise exception 'custom column not found in organization' using errcode = '22023';
  end if;
end;
$$;

comment on function public.apply_client_operations_custom_column_period_settings(
  uuid, uuid, uuid, text[], text[], boolean, text
) is
  'Atomic Custom Column settings: visibility upsert + delete + auto-extend prefs. Never writes period cell values.';

revoke all on function public.apply_client_operations_custom_column_period_settings(
  uuid, uuid, uuid, text[], text[], boolean, text
) from public;
revoke all on function public.apply_client_operations_custom_column_period_settings(
  uuid, uuid, uuid, text[], text[], boolean, text
) from anon, authenticated;
grant execute on function public.apply_client_operations_custom_column_period_settings(
  uuid, uuid, uuid, text[], text[], boolean, text
) to service_role;

-- ---------------------------------------------------------------------------
-- Rollback (do not run with this file; owner-only)
-- ---------------------------------------------------------------------------
-- After this migration is applied, user data may exist in
-- income_tax_advance_handling / income_tax_file_number and in Custom Column
-- visibility/prefs written through the atomic RPC.
--
-- Do NOT drop those columns, the check/index, or the RPC.
-- Do NOT recreate an older client_operations_quick_profile_facts without
-- income_tax_file_number.
--
-- Safe rollback of BUG-002–007 is API + Web only:
--   1. Deploy the previous API/Web SHA.
--   2. Leave this additive schema in place.
-- Old API ignores extra tax-settings columns and does not call the settings RPC.
-- New API without this migration: tax writes fail closed (Hebrew schema-drift);
-- Custom Column settings fall back to sequential PostgREST writes until the RPC exists.
-- Forward migration deletes no client, obligation, task, tax-frequency, visibility,
-- period-value, or backup-catalog rows.
-- ---------------------------------------------------------------------------
