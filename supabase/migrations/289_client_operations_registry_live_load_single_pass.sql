-- PERF-03: one-pass live registry load. Does not replace migration 288 tables.
-- Same JSON contract: as_of, rows, setup, previous_periods, outstanding_payment_periods.
-- Live rows are read once (jsonb_agg + FILTER for setup). Meta is read once.
-- Canonical JSON array order matches 288: updated_at desc, then client_id.
-- Spreadsheet sort stays in the TypeScript aggregate. ACL stays in the API.
-- SECURITY DEFINER, service_role only, search_path=public. FORCE RLS unchanged.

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
declare
  v_period text;
  v_workspace text;
  v_rows jsonb;
  v_setup jsonb;
  v_previous jsonb;
  v_outstanding jsonb;
begin
  v_period := nullif(btrim(coalesce(p_operational_period_key, '')), '');
  v_workspace := nullif(btrim(coalesce(p_workspace_key, '')), '');
  if p_organization_id is null or v_period is null or v_workspace is null then
    raise exception 'organization_id, period and workspace required' using errcode = '22023';
  end if;

  select
    coalesce(jsonb_agg(r.row_json order by r.updated_at desc, r.client_id), '[]'::jsonb),
    coalesce(jsonb_agg(r.setup_gap order by r.updated_at desc, r.client_id) filter (where r.setup_gap is not null), '[]'::jsonb)
    into v_rows, v_setup
    from public.client_operations_registry_live_rows r
   where r.organization_id = p_organization_id
     and r.operational_period_key = v_period
     and r.workspace_key = v_workspace;

  select m.previous_periods, m.outstanding_payment_periods
    into v_previous, v_outstanding
    from public.client_operations_registry_live_meta m
   where m.organization_id = p_organization_id
     and m.operational_period_key = v_period
     and m.workspace_key = v_workspace;

  return jsonb_build_object(
    'as_of', clock_timestamp(),
    'rows', v_rows,
    'setup', v_setup,
    'previous_periods', coalesce(v_previous, '{}'::jsonb),
    'outstanding_payment_periods', coalesce(v_outstanding, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.client_operations_registry_live_load(uuid, text, text) from public, anon, authenticated;
grant execute on function public.client_operations_registry_live_load(uuid, text, text) to service_role;
