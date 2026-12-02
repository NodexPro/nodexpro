-- Client Operations historical Excel sheets + incomplete work-year identity fill.
-- 1) Org-scoped historical table storage (not tax truth, not Core clients).
-- 2) Fill already-opened incomplete subsequent years to 12 working months.
-- 3) Fill the first office year to 12 months ONLY when work-start is configured
--    (months before work-start are historical identities; existing working data stays).
-- Does not invent years the office never opened.
-- Does not write snapshots, obligations, material facts, or Work Engine tasks.
-- GET remains read-only. DO NOT APPLY until release approval.

-- ---------------------------------------------------------------------------
-- Historical sheet rows (org × period). Not Core clients.
-- ---------------------------------------------------------------------------
create table if not exists public.client_operations_historical_sheet_rows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  sort_index integer not null
    check (sort_index >= 0 and sort_index <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null,
  unique (organization_id, operational_period_key, id)
);

comment on table public.client_operations_historical_sheet_rows is
  'CO-233: historical Excel rows for Client Operations months before office work-start. Table content only — not Core clients and not tax truth. Access only via API aggregates/commands (service_role). No PostgREST grants for anon/authenticated.';

create index if not exists idx_co_historical_sheet_rows_org_period
  on public.client_operations_historical_sheet_rows (organization_id, operational_period_key, sort_index);

alter table public.client_operations_historical_sheet_rows enable row level security;
alter table public.client_operations_historical_sheet_rows force row level security;

-- FORCE RLS + org-member policy keep tenant isolation. Privileges are revoked
-- from public/anon/authenticated so PostgREST cannot read or write. Backend
-- named commands and aggregates use service_role.
drop policy if exists "co_historical_sheet_rows_select_org_member"
  on public.client_operations_historical_sheet_rows;
create policy "co_historical_sheet_rows_select_org_member"
  on public.client_operations_historical_sheet_rows for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_historical_sheet_rows from public, anon, authenticated;
grant all on table public.client_operations_historical_sheet_rows to service_role;

-- ---------------------------------------------------------------------------
-- Historical sheet cells (safe literal text).
-- ---------------------------------------------------------------------------
create table if not exists public.client_operations_historical_sheet_cells (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  row_id uuid not null references public.client_operations_historical_sheet_rows(id) on delete cascade,
  column_key text not null
    check (char_length(column_key) between 1 and 80),
  value_text text not null default ''
    check (char_length(value_text) <= 4000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null,
  primary key (organization_id, row_id, column_key)
);

comment on table public.client_operations_historical_sheet_cells is
  'CO-233: historical Excel cell text. Literal data only — never executed as formula, HTML, or script. Access only via API aggregates/commands (service_role). No PostgREST grants for anon/authenticated.';

create index if not exists idx_co_historical_sheet_cells_org_period
  on public.client_operations_historical_sheet_cells (organization_id, operational_period_key);

alter table public.client_operations_historical_sheet_cells enable row level security;
alter table public.client_operations_historical_sheet_cells force row level security;

drop policy if exists "co_historical_sheet_cells_select_org_member"
  on public.client_operations_historical_sheet_cells;
create policy "co_historical_sheet_cells_select_org_member"
  on public.client_operations_historical_sheet_cells for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_historical_sheet_cells from public, anon, authenticated;
grant all on table public.client_operations_historical_sheet_cells to service_role;

-- ---------------------------------------------------------------------------
-- Sheet revision + undo log (optimistic concurrency; no silent overwrite).
-- ---------------------------------------------------------------------------
create table if not exists public.client_operations_historical_sheet_revisions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  sheet_revision bigint not null default 0
    check (sheet_revision >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null,
  primary key (organization_id, operational_period_key)
);

comment on table public.client_operations_historical_sheet_revisions is
  'CO-233: historical Excel optimistic concurrency token per organization × operational period. Access only via API aggregates/commands (service_role). No PostgREST grants for anon/authenticated.';

alter table public.client_operations_historical_sheet_revisions enable row level security;
alter table public.client_operations_historical_sheet_revisions force row level security;

drop policy if exists "co_historical_sheet_revisions_select_org_member"
  on public.client_operations_historical_sheet_revisions;
create policy "co_historical_sheet_revisions_select_org_member"
  on public.client_operations_historical_sheet_revisions for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_historical_sheet_revisions from public, anon, authenticated;
grant all on table public.client_operations_historical_sheet_revisions to service_role;

create table if not exists public.client_operations_historical_sheet_change_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operational_period_key text not null
    check (operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  sheet_revision bigint not null,
  actor_user_id uuid references public.users(id) on delete set null,
  mutation jsonb not null,
  inverse_mutation jsonb not null,
  created_at timestamptz not null default now()
);

comment on table public.client_operations_historical_sheet_change_log is
  'CO-233: historical Excel undo log. Inverse mutations restore previously saved cells without deleting later confirmed saves on conflict. Access only via API aggregates/commands (service_role). No PostgREST grants for anon/authenticated.';

create index if not exists idx_co_historical_sheet_change_log_org_period
  on public.client_operations_historical_sheet_change_log (organization_id, operational_period_key, sheet_revision desc);

alter table public.client_operations_historical_sheet_change_log enable row level security;
alter table public.client_operations_historical_sheet_change_log force row level security;

drop policy if exists "co_historical_sheet_change_log_select_org_member"
  on public.client_operations_historical_sheet_change_log;
create policy "co_historical_sheet_change_log_select_org_member"
  on public.client_operations_historical_sheet_change_log for select to authenticated
  using (organization_id in (select public.organizations_for_current_auth_user()));

revoke all on table public.client_operations_historical_sheet_change_log from public, anon, authenticated;
grant all on table public.client_operations_historical_sheet_change_log to service_role;

-- ---------------------------------------------------------------------------
-- Protected working periods (snapshots ∪ material facts). Read-only.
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
  ) s
  where s.operational_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
$$;

comment on function public.list_client_operations_protected_working_period_keys(uuid) is
  'CO-233: operational periods with real working snapshots or material facts. Used to refuse historical conversion. Persistence read only.';

revoke all on function public.list_client_operations_protected_working_period_keys(uuid) from public;
revoke all on function public.list_client_operations_protected_working_period_keys(uuid) from anon, authenticated;
grant execute on function public.list_client_operations_protected_working_period_keys(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Identity fill for already-opened incomplete years. Identities only.
-- ---------------------------------------------------------------------------
insert into public.client_operations_opened_operational_periods (
  organization_id,
  operational_period_key,
  work_year,
  opened_by
)
select
  x.organization_id,
  x.period_key,
  x.work_year,
  null
from (
  with org_year as (
    select o.organization_id, substring(o.operational_period_key from 1 for 4)::int as work_year
    from public.client_operations_opened_operational_periods o
    union
    select s.organization_id, substring(s.operational_period_key from 1 for 4)::int
    from public.client_operations_period_applicability_snapshots s
    union
    select f.organization_id, substring(f.operational_period_key from 1 for 4)::int
    from public.client_operations_period_material_facts f
  ),
  earliest as (
    select organization_id, min(work_year) as earliest_year
    from org_year
    group by organization_id
  ),
  candidates as (
    select distinct oy.organization_id, oy.work_year
    from org_year oy
  )
  select
    c.organization_id,
    c.work_year,
    (c.work_year::text || '-' || lpad(gs.m::text, 2, '0')) as period_key
  from candidates c
  join earliest e on e.organization_id = c.organization_id
  left join public.organizations org on org.id = c.organization_id
  cross join generate_series(1, 12) as gs(m)
  where
    c.work_year > e.earliest_year
    or (
      c.work_year = e.earliest_year
      and org.client_operations_work_start_period_key is not null
      and org.client_operations_work_start_period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      and substring(org.client_operations_work_start_period_key from 1 for 4)::int = c.work_year
    )
) x
where x.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
on conflict (organization_id, operational_period_key) do nothing;
