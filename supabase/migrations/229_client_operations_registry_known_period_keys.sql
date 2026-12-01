-- Client Operations registry: unique operational period keys without loading
-- every snapshot/material-fact row. Read helper only — no tab lifecycle change.
-- Not applied in this release unless explicitly approved.

create or replace function public.list_client_operations_known_period_keys(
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
  ) s
  where s.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
$$;

comment on function public.list_client_operations_known_period_keys(uuid) is
  'CO-229: distinct Client Operations operational_period_key values for one organization. Persistence read only.';

revoke all on function public.list_client_operations_known_period_keys(uuid) from public;
revoke all on function public.list_client_operations_known_period_keys(uuid) from anon, authenticated;
grant execute on function public.list_client_operations_known_period_keys(uuid) to service_role;

create index if not exists idx_client_obligations_org_period
  on public.client_obligations (organization_id, period_key);
