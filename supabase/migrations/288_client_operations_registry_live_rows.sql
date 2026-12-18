-- BUG-016 — tenant-scoped live registry rows for single-client command refresh.
-- Not a process snapshot: shared across API instances, per-client upsert so
-- concurrent staff cannot clobber each other. GET is read-only (no persist).
-- Commands write: CAS replace on cold command refresh (preserve concurrent upserts
-- newer than the rematerialize snapshot); per-client CAS upsert (observed_at from
-- live load) so a slower rematerialize cannot overwrite a newer same-client save.
-- KPI stays on built rows (full aggregate). service_role only.

create table if not exists public.client_operations_registry_live_rows (
  organization_id uuid not null,
  operational_period_key text not null,
  workspace_key text not null,
  client_id uuid not null,
  row_json jsonb not null,
  setup_gap jsonb,
  updated_at timestamptz not null default now(),
  primary key (organization_id, operational_period_key, workspace_key, client_id)
);

create table if not exists public.client_operations_registry_live_meta (
  organization_id uuid not null,
  operational_period_key text not null,
  workspace_key text not null,
  previous_periods jsonb not null default '{}'::jsonb,
  outstanding_payment_periods jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (organization_id, operational_period_key, workspace_key)
);

alter table public.client_operations_registry_live_rows enable row level security;
alter table public.client_operations_registry_live_rows force row level security;
revoke all on table public.client_operations_registry_live_rows from public, anon, authenticated;
grant all on table public.client_operations_registry_live_rows to service_role;

alter table public.client_operations_registry_live_meta enable row level security;
alter table public.client_operations_registry_live_meta force row level security;
revoke all on table public.client_operations_registry_live_meta from public, anon, authenticated;
grant all on table public.client_operations_registry_live_meta to service_role;

create or replace function public.client_operations_registry_live_load(
  p_organization_id uuid,
  p_operational_period_key text,
  p_workspace_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if p_organization_id is null or p_operational_period_key is null or btrim(p_operational_period_key) = ''
     or p_workspace_key is null or btrim(p_workspace_key) = '' then
    raise exception 'organization_id, period and workspace required' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'as_of', clock_timestamp(),
    'rows', coalesce((
      select jsonb_agg(r.row_json order by r.updated_at desc)
        from public.client_operations_registry_live_rows r
       where r.organization_id = p_organization_id
         and r.operational_period_key = btrim(p_operational_period_key)
         and r.workspace_key = btrim(p_workspace_key)
    ), '[]'::jsonb),
    'setup', coalesce((
      select jsonb_agg(r.setup_gap)
        from public.client_operations_registry_live_rows r
       where r.organization_id = p_organization_id
         and r.operational_period_key = btrim(p_operational_period_key)
         and r.workspace_key = btrim(p_workspace_key)
         and r.setup_gap is not null
    ), '[]'::jsonb),
    'previous_periods', coalesce((
      select m.previous_periods
        from public.client_operations_registry_live_meta m
       where m.organization_id = p_organization_id
         and m.operational_period_key = btrim(p_operational_period_key)
         and m.workspace_key = btrim(p_workspace_key)
    ), '{}'::jsonb),
    'outstanding_payment_periods', coalesce((
      select m.outstanding_payment_periods
        from public.client_operations_registry_live_meta m
       where m.organization_id = p_organization_id
         and m.operational_period_key = btrim(p_operational_period_key)
         and m.workspace_key = btrim(p_workspace_key)
    ), '[]'::jsonb)
  );
end;
$$;

drop function if exists public.client_operations_registry_live_replace(uuid, text, text, jsonb, jsonb, jsonb);

create or replace function public.client_operations_registry_live_replace(
  p_organization_id uuid,
  p_operational_period_key text,
  p_workspace_key text,
  p_rows jsonb,
  p_previous_periods jsonb default '{}'::jsonb,
  p_outstanding_payment_periods jsonb default '[]'::jsonb,
  p_snapshot_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_snapshot timestamptz;
begin
  if p_organization_id is null or p_operational_period_key is null or btrim(p_operational_period_key) = ''
     or p_workspace_key is null or btrim(p_workspace_key) = '' then
    raise exception 'organization_id, period and workspace required' using errcode = '22023';
  end if;

  v_snapshot := coalesce(p_snapshot_at, clock_timestamp());

  -- Cold replace must not clobber concurrent per-client upserts that committed
  -- after the rematerialize snapshot. Keep rows with updated_at >= snapshot.
  delete from public.client_operations_registry_live_rows
   where organization_id = p_organization_id
     and operational_period_key = btrim(p_operational_period_key)
     and workspace_key = btrim(p_workspace_key)
     and updated_at < v_snapshot
     and client_id not in (
       select (item->>'client_id')::uuid
         from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as item
        where nullif(item->>'client_id', '') is not null
     );

  insert into public.client_operations_registry_live_rows (
    organization_id, operational_period_key, workspace_key, client_id, row_json, setup_gap, updated_at
  )
  select p_organization_id,
         btrim(p_operational_period_key),
         btrim(p_workspace_key),
         (item->>'client_id')::uuid,
         coalesce(item->'row', item),
         item->'setup_gap',
         clock_timestamp()
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as item
   where nullif(item->>'client_id', '') is not null
  on conflict (organization_id, operational_period_key, workspace_key, client_id) do update
    set row_json = excluded.row_json,
        setup_gap = excluded.setup_gap,
        updated_at = excluded.updated_at
    where public.client_operations_registry_live_rows.updated_at < v_snapshot;

  get diagnostics v_count = row_count;

  insert into public.client_operations_registry_live_meta (
    organization_id, operational_period_key, workspace_key, previous_periods, outstanding_payment_periods, updated_at
  ) values (
    p_organization_id,
    btrim(p_operational_period_key),
    btrim(p_workspace_key),
    coalesce(p_previous_periods, '{}'::jsonb),
    coalesce(p_outstanding_payment_periods, '[]'::jsonb),
    clock_timestamp()
  )
  on conflict (organization_id, operational_period_key, workspace_key) do update
    set previous_periods = excluded.previous_periods,
        outstanding_payment_periods = excluded.outstanding_payment_periods,
        updated_at = excluded.updated_at;

  return jsonb_build_object('replaced', v_count);
end;
$$;

drop function if exists public.client_operations_registry_live_upsert_one(uuid, text, text, uuid, jsonb, jsonb);

create or replace function public.client_operations_registry_live_upsert_one(
  p_organization_id uuid,
  p_operational_period_key text,
  p_workspace_key text,
  p_client_id uuid,
  p_row jsonb,
  p_setup_gap jsonb default null,
  p_observed_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_observed timestamptz;
  v_removed integer := 0;
begin
  if p_organization_id is null or p_client_id is null
     or p_operational_period_key is null or btrim(p_operational_period_key) = ''
     or p_workspace_key is null or btrim(p_workspace_key) = '' then
    raise exception 'organization_id, client_id, period and workspace required' using errcode = '22023';
  end if;

  v_observed := coalesce(p_observed_at, clock_timestamp());

  if p_row is null then
    delete from public.client_operations_registry_live_rows
     where organization_id = p_organization_id
       and operational_period_key = btrim(p_operational_period_key)
       and workspace_key = btrim(p_workspace_key)
       and client_id = p_client_id
       and updated_at < v_observed;
    get diagnostics v_removed = row_count;
    return jsonb_build_object('upserted', false, 'removed', v_removed > 0);
  end if;

  insert into public.client_operations_registry_live_rows (
    organization_id, operational_period_key, workspace_key, client_id, row_json, setup_gap, updated_at
  ) values (
    p_organization_id,
    btrim(p_operational_period_key),
    btrim(p_workspace_key),
    p_client_id,
    p_row,
    p_setup_gap,
    clock_timestamp()
  )
  on conflict (organization_id, operational_period_key, workspace_key, client_id) do update
    set row_json = excluded.row_json,
        setup_gap = excluded.setup_gap,
        updated_at = excluded.updated_at
    where public.client_operations_registry_live_rows.updated_at < v_observed;

  return jsonb_build_object('upserted', true, 'removed', false);
end;
$$;

revoke all on function public.client_operations_registry_live_load(uuid, text, text) from public, anon, authenticated;
grant execute on function public.client_operations_registry_live_load(uuid, text, text) to service_role;
revoke all on function public.client_operations_registry_live_replace(uuid, text, text, jsonb, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.client_operations_registry_live_replace(uuid, text, text, jsonb, jsonb, jsonb, timestamptz) to service_role;
revoke all on function public.client_operations_registry_live_upsert_one(uuid, text, text, uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.client_operations_registry_live_upsert_one(uuid, text, text, uuid, jsonb, jsonb, timestamptz) to service_role;
