-- BUG-017: optional מזהה עסק for income and expense software logins.
-- Opaque text string (letters, digits, special chars, leading zeros).
-- Independent of clients.tax_id / מספר עוסק. Not a parallel credential store.
-- Standalone: does not depend on extension grants or overlay tables.
-- Replaces save_client_accounting_income_block (from 277) so the income command
-- persists income_software_business_identifier atomically with the rest of the block.
-- If p_settings omits income_software_business_identifier, keep the stored value
-- (old API / 277-shaped payload). Explicit key sets or clears the column.
-- Expense identifier is persisted by the named expense_management command (Node UPDATE)
-- with the same omit-key-keeps-value / explicit-key-sets-or-clears contract.
-- service_role only. No anon/authenticated execute.

alter table public.client_accounting_settings
  add column if not exists income_software_business_identifier text null,
  add column if not exists expense_software_business_identifier text null;

alter table public.client_accounting_settings
  drop constraint if exists client_accounting_settings_income_software_business_identifier_len,
  drop constraint if exists client_accounting_settings_expense_software_business_identifier_len;

alter table public.client_accounting_settings
  add constraint client_accounting_settings_income_software_business_identifier_len
    check (
      income_software_business_identifier is null
      or char_length(income_software_business_identifier) <= 200
    ),
  add constraint client_accounting_settings_expense_software_business_identifier_len
    check (
      expense_software_business_identifier is null
      or char_length(expense_software_business_identifier) <= 200
    );

comment on column public.client_accounting_settings.income_software_business_identifier is
  'Optional third-party income software business identifier (מזהה עסק). Opaque string. Not tax_id.';

comment on column public.client_accounting_settings.expense_software_business_identifier is
  'Optional third-party expense software business identifier (מזהה עסק). Opaque string. Not tax_id.';

create or replace function public.save_client_accounting_income_block(
  p_organization_id uuid,
  p_client_id uuid,
  p_updated_by uuid,
  p_expected_income_version integer,
  p_sources jsonb,
  p_settings jsonb,
  p_custom_field_values jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_org uuid;
  v_current_version int;
  v_sources jsonb;
  v_settings jsonb;
  v_password_mode text;
  v_notes_mode text;
  v_apply jsonb := jsonb_build_object('updated', 0);
  v_updated int := 0;
begin
  if p_organization_id is null or p_client_id is null then
    raise exception 'client_accounting_income_block: organization_id and client_id are required'
      using errcode = '23514';
  end if;

  select c.organization_id
    into v_client_org
    from public.clients c
   where c.id = p_client_id;

  if v_client_org is null then
    raise exception 'client_accounting_income_block: client not found'
      using errcode = '23503';
  end if;

  if v_client_org is distinct from p_organization_id then
    raise exception 'client_accounting_income_block: organization_id must match clients.organization_id'
      using errcode = '23514';
  end if;

  select s.income_version
    into v_current_version
    from public.client_accounting_settings s
   where s.organization_id = p_organization_id
     and s.client_id = p_client_id
   for update;

  if not found then
    raise exception 'client_accounting_income_block: parent client_accounting_settings row required'
      using errcode = '23503';
  end if;

  if v_current_version is distinct from p_expected_income_version then
    raise exception 'INCOME_BLOCK_VERSION_CONFLICT'
      using errcode = 'P0001';
  end if;

  v_sources := coalesce(p_sources, '[]'::jsonb);
  if jsonb_typeof(v_sources) <> 'array' then
    raise exception 'client_accounting_income_block: sources must be a JSON array'
      using errcode = '22023';
  end if;

  v_settings := coalesce(p_settings, '{}'::jsonb);
  if jsonb_typeof(v_settings) <> 'object' then
    raise exception 'client_accounting_income_block: settings must be a JSON object'
      using errcode = '22023';
  end if;

  v_password_mode := coalesce(nullif(btrim(v_settings->>'password_mode'), ''), 'keep');
  if v_password_mode not in ('keep', 'set', 'clear') then
    raise exception 'client_accounting_income_block: invalid password_mode'
      using errcode = '22023';
  end if;

  v_notes_mode := coalesce(nullif(btrim(v_settings->>'notes_mode'), ''), 'set');
  if v_notes_mode not in ('keep', 'set') then
    raise exception 'client_accounting_income_block: invalid notes_mode'
      using errcode = '22023';
  end if;

  delete from public.client_accounting_income_sources
   where organization_id = p_organization_id
     and client_id = p_client_id;

  insert into public.client_accounting_income_sources (
    organization_id,
    client_id,
    source_code,
    monthly_amount,
    workplace_name,
    employment_scope,
    source_details,
    sort_order
  )
  select
    p_organization_id,
    p_client_id,
    s.source_code,
    s.monthly_amount,
    s.workplace_name,
    s.employment_scope,
    s.source_details,
    coalesce(s.sort_order, 0)
  from jsonb_to_recordset(v_sources) as s(
    source_code text,
    monthly_amount numeric,
    workplace_name text,
    employment_scope text,
    source_details text,
    sort_order int
  )
  where s.source_code is not null and btrim(s.source_code) <> '';

  update public.client_accounting_settings s
     set has_additional_income = false,
         number_of_workplaces = nullif(v_settings->>'number_of_workplaces', '')::int,
         estimated_monthly_income = null,
         estimated_income_source_code = null,
         other_income_details = nullif(btrim(v_settings->>'other_income_details'), ''),
         additional_business_type = nullif(btrim(v_settings->>'additional_business_type'), ''),
         additional_business_tax_id = nullif(btrim(v_settings->>'additional_business_tax_id'), ''),
         income_management_system = nullif(btrim(v_settings->>'income_management_system'), ''),
         income_software_business_identifier = case
           when v_settings ? 'income_software_business_identifier' then
             nullif(btrim(v_settings->>'income_software_business_identifier'), '')
           else s.income_software_business_identifier
         end,
         income_user_code = nullif(btrim(v_settings->>'income_user_code'), ''),
         income_software_open_link = nullif(btrim(v_settings->>'income_software_open_link'), ''),
         income_management_notes = case
           when v_notes_mode = 'keep' then s.income_management_notes
           else nullif(btrim(v_settings->>'income_management_notes'), '')
         end,
         income_password_encrypted = case
           when v_password_mode = 'clear' then null
           when v_password_mode = 'set' then v_settings->>'income_password_encrypted'
           else s.income_password_encrypted
         end,
         income_version = p_expected_income_version + 1,
         updated_by = p_updated_by
   where s.organization_id = p_organization_id
     and s.client_id = p_client_id
     and s.income_version = p_expected_income_version;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'INCOME_BLOCK_VERSION_CONFLICT'
      using errcode = 'P0001';
  end if;

  if p_custom_field_values is not null
     and jsonb_typeof(p_custom_field_values) = 'object'
     and p_custom_field_values <> '{}'::jsonb then
    v_apply := public.apply_client_accounting_income_custom_field_values(
      p_organization_id,
      p_client_id,
      p_updated_by,
      p_custom_field_values
    );
  end if;

  return jsonb_build_object(
    'income_version', p_expected_income_version + 1,
    'custom_fields_updated', coalesce((v_apply->>'updated')::int, 0)
  );
end;
$$;

comment on function public.save_client_accounting_income_block(uuid, uuid, uuid, integer, jsonb, jsonb, jsonb) is
  'Atomic tenant-scoped persist of income sources, settings, notes, custom field values, optional מזהה עסק and income_version. Locks parent then writes. service_role only.';

revoke all on function public.save_client_accounting_income_block(uuid, uuid, uuid, integer, jsonb, jsonb, jsonb) from public;
revoke all on function public.save_client_accounting_income_block(uuid, uuid, uuid, integer, jsonb, jsonb, jsonb) from anon, authenticated;
grant execute on function public.save_client_accounting_income_block(uuid, uuid, uuid, integer, jsonb, jsonb, jsonb) to service_role;
