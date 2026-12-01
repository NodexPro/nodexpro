-- Client Operations annual workspace: opened operational-period identities.
-- Tab identity only. Does not freeze tax settings, snapshots, material facts,
-- obligations, or legal dues. Does not backfill skipped historical months.
-- DO NOT APPLY until release approval.

create table if not exists public.client_operations_opened_operational_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  work_year integer not null
    check (work_year >= 2000 and work_year <= 2100),
  opened_at timestamptz not null default now(),
  opened_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, operational_period_key)
);

comment on table public.client_operations_opened_operational_periods is
  'CO-232: opened Client Operations work-year tab identities (YYYY-MM). Not applicability snapshots and not legal dues.';

create index if not exists idx_co_opened_periods_org_year
  on public.client_operations_opened_operational_periods (organization_id, work_year);

alter table public.client_operations_opened_operational_periods enable row level security;
alter table public.client_operations_opened_operational_periods force row level security;

create policy "co_opened_periods_select_org_member"
  on public.client_operations_opened_operational_periods for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

create policy "co_opened_periods_insert_org_member"
  on public.client_operations_opened_operational_periods for insert to authenticated
  with check (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_opened_operational_periods from anon, authenticated;
grant select, insert on table public.client_operations_opened_operational_periods to authenticated;
grant all on table public.client_operations_opened_operational_periods to service_role;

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
    union
    select opened.operational_period_key
    from public.client_operations_opened_operational_periods opened
    where opened.organization_id = p_organization_id
  ) s
  where s.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
$$;

comment on function public.list_client_operations_known_period_keys(uuid) is
  'CO-232: distinct Client Operations operational_period_key values (snapshots, material facts, opened work-year identities). Persistence read only.';

revoke all on function public.list_client_operations_known_period_keys(uuid) from public;
revoke all on function public.list_client_operations_known_period_keys(uuid) from anon, authenticated;
grant execute on function public.list_client_operations_known_period_keys(uuid) to service_role;
