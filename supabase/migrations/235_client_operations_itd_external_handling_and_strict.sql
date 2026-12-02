-- Client Operations: טיפול חיצוני (office-responsibility, not a tax frequency)
-- + stricter protected working periods + revoke PostgREST SELECT on opened periods.
-- Do not edit applied 232/233. Do not apply 229–231.

-- ---------------------------------------------------------------------------
-- מס הכנסה ניכויים office-responsibility mode
-- ---------------------------------------------------------------------------
alter table public.client_tax_settings
  add column if not exists income_tax_deductions_handling text null;

alter table public.client_tax_settings
  drop constraint if exists client_tax_settings_income_tax_deductions_handling_check;

alter table public.client_tax_settings
  add constraint client_tax_settings_income_tax_deductions_handling_check
  check (
    income_tax_deductions_handling is null
    or income_tax_deductions_handling in ('office', 'external')
  );

comment on column public.client_tax_settings.income_tax_deductions_handling is
  'Office responsibility for מס הכנסה ניכויים reporting: office (default) or external. Not a tax frequency. Legal registration stays on enabled + file number.';

create index if not exists idx_client_tax_settings_itd_handling
  on public.client_tax_settings (organization_id, income_tax_deductions_handling)
  where income_tax_deductions_handling = 'external';

-- ---------------------------------------------------------------------------
-- PostgREST: opened operational periods are backend-owned (service_role only).
-- 232 granted SELECT to authenticated. Revoke here; do not edit 232.
-- ---------------------------------------------------------------------------
drop policy if exists client_operations_opened_operational_periods_select_org
  on public.client_operations_opened_operational_periods;

revoke all on table public.client_operations_opened_operational_periods from public;
revoke all on table public.client_operations_opened_operational_periods from anon, authenticated;
grant all on table public.client_operations_opened_operational_periods to service_role;

-- ---------------------------------------------------------------------------
-- Protected working periods: snapshots ∪ material facts ∪ obligations ∪
-- filing period rows ∪ manual rows ∪ custom cells ∪ filing evidence.
-- ---------------------------------------------------------------------------
create or replace function public.list_client_operations_protected_working_period_keys(
  p_organization_id uuid
)
returns table(operational_period_key text)
language sql
stable
security definer
set search_path = public
as $$
  select s.operational_period_key
  from (
    select snap.operational_period_key
    from public.client_operations_period_applicability_snapshots snap
    where snap.organization_id = p_organization_id
    union
    select facts.operational_period_key
    from public.client_operations_period_material_facts facts
    where facts.organization_id = p_organization_id
    union
    select obl.period_key
    from public.client_obligations obl
    where obl.organization_id = p_organization_id
      and obl.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    union
    select itd.period_key
    from public.client_income_tax_deductions_period itd
    where itd.organization_id = p_organization_id
      and itd.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    union
    select ni.period_key
    from public.client_ni_deductions_period ni
    where ni.organization_id = p_organization_id
      and ni.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    union
    select manual.operational_period_key
    from public.client_operations_manual_row_cell_values manual
    where manual.organization_id = p_organization_id
    union
    select custom.operational_period_key
    from public.client_operations_registry_custom_column_period_values custom
    where custom.organization_id = p_organization_id
    union
    select docs.operational_period_key
    from public.client_documents docs
    where docs.organization_id = p_organization_id
      and docs.deleted_at is null
      and docs.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  ) s
  where s.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
$$;

comment on function public.list_client_operations_protected_working_period_keys(uuid) is
  'CO-235: operational periods with any real working data. Used to refuse historical conversion. Persistence read only.';

revoke all on function public.list_client_operations_protected_working_period_keys(uuid) from public;
revoke all on function public.list_client_operations_protected_working_period_keys(uuid) from anon, authenticated;
grant execute on function public.list_client_operations_protected_working_period_keys(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Historical Excel: tenant/period isolation of cells → rows, atomic save.
-- Do not edit applied 233.
-- ---------------------------------------------------------------------------
alter table public.client_operations_historical_sheet_cells
  drop constraint if exists client_operations_historical_sheet_cells_row_id_fkey;

alter table public.client_operations_historical_sheet_cells
  drop constraint if exists client_operations_historical_sheet_cells_row_period_fkey;

alter table public.client_operations_historical_sheet_cells
  add constraint client_operations_historical_sheet_cells_row_period_fkey
  foreign key (organization_id, operational_period_key, row_id)
  references public.client_operations_historical_sheet_rows (organization_id, operational_period_key, id)
  on delete cascade;

comment on constraint client_operations_historical_sheet_cells_row_period_fkey
  on public.client_operations_historical_sheet_cells is
  'CO-235: a cell may only attach to a row of the same organization and operational period.';

create or replace function public.save_client_operations_historical_sheet(
  p_organization_id uuid,
  p_operational_period_key text,
  p_expected_revision bigint,
  p_actor_user_id uuid,
  p_mutations jsonb,
  p_inverse jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current bigint;
  v_next bigint;
  v_mutation jsonb;
  v_row_id uuid;
  v_sort integer;
  v_cells jsonb;
  v_key text;
  v_value text;
  v_row_count integer;
  v_now timestamptz := now();
begin
  if p_organization_id is null
     or p_operational_period_key is null
     or p_operational_period_key !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'HISTORICAL_SHEET_PERIOD_INVALID' using errcode = '22023';
  end if;
  if jsonb_typeof(p_mutations) is distinct from 'array' then
    raise exception 'HISTORICAL_SHEET_MUTATION_INVALID' using errcode = '22023';
  end if;

  insert into public.client_operations_historical_sheet_revisions (
    organization_id, operational_period_key, sheet_revision, updated_at, updated_by
  ) values (
    p_organization_id, p_operational_period_key, 0, v_now, p_actor_user_id
  )
  on conflict (organization_id, operational_period_key) do nothing;

  select r.sheet_revision into v_current
  from public.client_operations_historical_sheet_revisions r
  where r.organization_id = p_organization_id
    and r.operational_period_key = p_operational_period_key
  for update;

  v_current := coalesce(v_current, 0);
  if v_current is distinct from coalesce(p_expected_revision, -1) then
    raise exception 'HISTORICAL_SHEET_REVISION_CONFLICT' using errcode = 'P0001';
  end if;

  for v_mutation in select value from jsonb_array_elements(p_mutations)
  loop
    if v_mutation->>'op' = 'insert_row' then
      v_row_id := (v_mutation->>'row_id')::uuid;
      v_sort := coalesce((v_mutation->>'sort_index')::integer, 0);
      insert into public.client_operations_historical_sheet_rows (
        id, organization_id, operational_period_key, sort_index, created_at, updated_at, updated_by
      ) values (
        v_row_id, p_organization_id, p_operational_period_key, v_sort, v_now, v_now, p_actor_user_id
      );
      v_cells := coalesce(v_mutation->'cells', '{}'::jsonb);
      for v_key, v_value in select * from jsonb_each_text(v_cells)
      loop
        insert into public.client_operations_historical_sheet_cells (
          organization_id, operational_period_key, row_id, column_key, value_text, updated_at, updated_by
        ) values (
          p_organization_id, p_operational_period_key, v_row_id, v_key, coalesce(v_value, ''), v_now, p_actor_user_id
        )
        on conflict (organization_id, row_id, column_key) do update
          set value_text = excluded.value_text,
              operational_period_key = excluded.operational_period_key,
              updated_at = excluded.updated_at,
              updated_by = excluded.updated_by;
      end loop;
    elsif v_mutation->>'op' = 'delete_row' then
      v_row_id := (v_mutation->>'row_id')::uuid;
      delete from public.client_operations_historical_sheet_rows
      where organization_id = p_organization_id
        and operational_period_key = p_operational_period_key
        and id = v_row_id;
    elsif v_mutation->>'op' = 'upsert_cells' then
      v_row_id := (v_mutation->>'row_id')::uuid;
      if not exists (
        select 1
        from public.client_operations_historical_sheet_rows
        where organization_id = p_organization_id
          and operational_period_key = p_operational_period_key
          and id = v_row_id
      ) then
        raise exception 'HISTORICAL_SHEET_ROW_NOT_FOUND' using errcode = 'P0002';
      end if;
      v_cells := coalesce(v_mutation->'cells', '{}'::jsonb);
      for v_key, v_value in select * from jsonb_each_text(v_cells)
      loop
        insert into public.client_operations_historical_sheet_cells (
          organization_id, operational_period_key, row_id, column_key, value_text, updated_at, updated_by
        ) values (
          p_organization_id, p_operational_period_key, v_row_id, v_key, coalesce(v_value, ''), v_now, p_actor_user_id
        )
        on conflict (organization_id, row_id, column_key) do update
          set value_text = excluded.value_text,
              operational_period_key = excluded.operational_period_key,
              updated_at = excluded.updated_at,
              updated_by = excluded.updated_by;
      end loop;
    end if;
  end loop;

  select count(*) into v_row_count
  from public.client_operations_historical_sheet_rows
  where organization_id = p_organization_id
    and operational_period_key = p_operational_period_key;
  if v_row_count > 2000 then
    raise exception 'HISTORICAL_SHEET_ROW_LIMIT' using errcode = 'P0001';
  end if;

  v_next := v_current + 1;
  update public.client_operations_historical_sheet_revisions
  set sheet_revision = v_next,
      updated_at = v_now,
      updated_by = p_actor_user_id
  where organization_id = p_organization_id
    and operational_period_key = p_operational_period_key;

  insert into public.client_operations_historical_sheet_change_log (
    organization_id, operational_period_key, sheet_revision, actor_user_id, mutation, inverse_mutation
  ) values (
    p_organization_id, p_operational_period_key, v_next, p_actor_user_id, p_mutations, coalesce(p_inverse, '[]'::jsonb)
  );

  return v_next;
end;
$$;

comment on function public.save_client_operations_historical_sheet(uuid, text, bigint, uuid, jsonb, jsonb) is
  'CO-235: atomic historical Excel save (revision lock + mutations + undo log) in one transaction. service_role only.';

revoke all on function public.save_client_operations_historical_sheet(uuid, text, bigint, uuid, jsonb, jsonb) from public;
revoke all on function public.save_client_operations_historical_sheet(uuid, text, bigint, uuid, jsonb, jsonb) from anon, authenticated;
grant execute on function public.save_client_operations_historical_sheet(uuid, text, bigint, uuid, jsonb, jsonb) to service_role;
